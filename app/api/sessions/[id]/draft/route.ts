import { NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import {
  getWorkSession,
  findOrCreateSlot,
  findSlot,
  getLatestDraft,
  insertDraft,
  touchWorkSession,
} from '@/lib/queries_v3';
import { getSessionOwner } from '@/lib/v3_helpers';
import type { V3SlotPhase, V3DraftSource } from '@/lib/types_v3';

const VALID_PHASES: V3SlotPhase[] = ['intro', 'body', 'conclusion', 'title'];
const VALID_SOURCES: V3DraftSource[] = [
  'student_write',
  'student_revise',
  'committed',
  'regress_uncommit',
];

interface DraftRequestInput {
  phase: V3SlotPhase;
  paragraphIdx: number;
  content: string;
  source: V3DraftSource;
  precedingTurnId?: number | null;
}

function hashContent(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

// POST /api/sessions/[id]/draft — v3 (slot lazy create + dedup by hash)
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getWorkSession(id);
  if (!session) return NextResponse.json({ error: 'Session not found' }, { status: 404 });

  let body: DraftRequestInput;
  try {
    body = (await request.json()) as DraftRequestInput;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!VALID_PHASES.includes(body.phase) || !VALID_SOURCES.includes(body.source)) {
    return NextResponse.json({ error: 'Invalid phase or source' }, { status: 400 });
  }

  const paragraphIdx = Number(body.paragraphIdx ?? 0);
  if (!Number.isInteger(paragraphIdx) || paragraphIdx < 0 || paragraphIdx > 99) {
    return NextResponse.json({ error: 'Invalid paragraphIdx (0~99)' }, { status: 400 });
  }

  // 팀모드: owner 없는 슬롯에 저장 금지 — 도전자 입장 강제
  if ((session as { team_kind?: string }).team_kind === 'team') {
    const existing = await findSlot(id, body.phase, paragraphIdx);
    if (!existing || !existing.owner_member_id) {
      return NextResponse.json(
        { error: '아직 도전자 입장 안 했어. 먼저 누가 쓸지 골라줘!' },
        { status: 409 }
      );
    }
  }

  // slot 해상도 (solo는 lazy 생성으로 owner 매칭, team은 위에서 이미 owner 보장)
  const ownerMemberId = await getSessionOwner(id);
  const slot = await findOrCreateSlot(id, body.phase, paragraphIdx, ownerMemberId);

  const content = body.content ?? '';
  const contentHash = hashContent(content);

  // 중복 체크 — 같은 슬롯의 직전 draft hash와 동일하면 skip
  const latest = await getLatestDraft(slot.id);
  if (latest && latest.content_hash === contentHash) {
    await touchWorkSession(id);
    return NextResponse.json({ draftId: latest.id, deduped: true });
  }

  const draft = await insertDraft(
    slot.id,
    content,
    contentHash,
    body.source,
    body.precedingTurnId ?? null
  );
  await touchWorkSession(id);
  return NextResponse.json({ draftId: draft.id, deduped: false });
}
