import { NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import { db, now } from '@/lib/db';
import {
  getWorkSession,
  findOrCreateSlot,
  getLatestDraftAtCoord,
  insertDraft,
  commitSlot,
  updateWorkSessionTitle,
  touchWorkSession,
} from '@/lib/queries_v3';
import { getSessionOwner } from '@/lib/v3_helpers';
import type { V3SlotPhase } from '@/lib/types_v3';

const PHASE_ORDER: V3SlotPhase[] = ['intro', 'body', 'conclusion', 'title'];

interface CommitRequestInput {
  phase: V3SlotPhase;
  paragraphIdx?: number | null;
  bodyParagraphCount?: number;
}

function hashContent(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

// POST /api/sessions/[id]/commit — v3
// (v2 contract 보존: paragraphIdx null=본론 전체 commit)
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getWorkSession(id);
  if (!session) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 });
  }

  let body: CommitRequestInput;
  try {
    body = (await request.json()) as CommitRequestInput;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const phase = body.phase;
  if (!PHASE_ORDER.includes(phase)) {
    return NextResponse.json({ error: 'Invalid phase' }, { status: 400 });
  }

  const isBodyAllCommit =
    phase === 'body' && (body.paragraphIdx === null || body.paragraphIdx === undefined);
  const owner = await getSessionOwner(id);

  let lastCommittedDraftId = 0;
  let paragraphIdx = Number(body.paragraphIdx ?? 0);

  if (isBodyAllCommit) {
    const totalBody = body.bodyParagraphCount ?? 3;
    let committedCount = 0;
    for (let i = 0; i < totalBody; i++) {
      const latest = await getLatestDraftAtCoord(id, 'body', i);
      if (!latest?.content?.trim()) continue;
      const slot = await findOrCreateSlot(id, 'body', i, owner);
      const committedDraft = await insertDraft(
        slot.id,
        latest.content,
        hashContent(latest.content),
        'committed',
        null
      );
      await commitSlot(slot.id, committedDraft.id);
      lastCommittedDraftId = committedDraft.id;
      paragraphIdx = i;
      committedCount += 1;
    }
    if (committedCount === 0) {
      return NextResponse.json(
        { error: '본론을 적어도 한 문단은 써야 결론으로 갈 수 있어.' },
        { status: 400 }
      );
    }
  } else {
    if (!Number.isInteger(paragraphIdx) || paragraphIdx < 0 || paragraphIdx > 99) {
      return NextResponse.json({ error: 'Invalid paragraphIdx (0~99)' }, { status: 400 });
    }
    const latest = await getLatestDraftAtCoord(id, phase, paragraphIdx);
    if (!latest || !latest.content.trim()) {
      return NextResponse.json(
        { error: '확정할 글이 비어있어요. 먼저 작성해 주세요.' },
        { status: 400 }
      );
    }
    const slot = await findOrCreateSlot(id, phase, paragraphIdx, owner);
    const committedDraft = await insertDraft(
      slot.id,
      latest.content,
      hashContent(latest.content),
      'committed',
      null
    );
    await commitSlot(slot.id, committedDraft.id);
    lastCommittedDraftId = committedDraft.id;

    // title commit이면 work_session.title 갱신
    if (phase === 'title') {
      await updateWorkSessionTitle(id, latest.content);
    }
  }

  // 다음 phase 결정 (v2 동작 보존)
  let nextPhase: V3SlotPhase | 'done' = phase;
  let nextParagraphIdx: number = paragraphIdx;

  // focused 모드: focus_part 완료 시 즉시 done (다른 phase는 skipped라 건너뜀)
  if (session.mode === 'focused' && session.focus_part) {
    if (phase === 'body') {
      if (isBodyAllCommit) {
        nextPhase = 'done';
        nextParagraphIdx = 0;
      } else {
        const totalBody = body.bodyParagraphCount ?? 3;
        if (paragraphIdx < totalBody - 1) {
          nextPhase = 'body';
          nextParagraphIdx = paragraphIdx + 1;
        } else {
          nextPhase = 'done';
          nextParagraphIdx = 0;
        }
      }
    } else {
      // intro / conclusion focused — 단일 슬롯 commit 후 즉시 done
      nextPhase = 'done';
      nextParagraphIdx = 0;
    }
  } else {
    // full 모드 — 기존 흐름
    if (phase === 'intro') {
      nextPhase = 'body';
      nextParagraphIdx = 0;
    } else if (phase === 'body') {
      if (isBodyAllCommit) {
        nextPhase = 'conclusion';
        nextParagraphIdx = 0;
      } else {
        const totalBody = body.bodyParagraphCount ?? 3;
        if (paragraphIdx < totalBody - 1) {
          nextPhase = 'body';
          nextParagraphIdx = paragraphIdx + 1;
        } else {
          nextPhase = 'conclusion';
          nextParagraphIdx = 0;
        }
      }
    } else if (phase === 'conclusion') {
      nextPhase = 'title';
      nextParagraphIdx = 0;
    } else if (phase === 'title') {
      nextPhase = 'done';
      nextParagraphIdx = 0;
    }
  }

  // work_session.current_phase 갱신
  await db.execute({
    sql: 'UPDATE work_session SET current_phase = ?, last_updated = ? WHERE id = ?',
    args: [nextPhase, now(), id],
  });
  await touchWorkSession(id);

  return NextResponse.json({
    committedDraftId: lastCommittedDraftId,
    nextPhase,
    nextParagraphIdx,
  });
}
