import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { importV2Json } from '@/lib/import_v2';

interface ParseResponse {
  schema_version: string;
  session_id: string;
  exists: boolean;
  persona_names: string[];
  candidates: Record<string, Array<{ member_id: string; real_name: string; nickname: string | null; grade: number }>>;
}

// POST /api/admin/import (multipart/form-data): JSON 파일 업로드 → 파싱 + 매칭 후보 반환
//   ?action=parse  → 파싱만 (matching 단계용)
//   ?action=commit → JSON + matching 결과로 import 실행
export async function POST(request: Request) {
  const url = new URL(request.url);
  const action = url.searchParams.get('action') ?? 'parse';

  if (action === 'parse') {
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }
    const doc = raw as {
      schema_version?: string;
      session?: { id?: string; persona_name?: string; grade?: number };
      slots?: Array<{ owner_persona_name?: string | null }>;
    };
    if (!doc?.session?.id) {
      return NextResponse.json({ error: 'JSON 형식 오류 — session.id 없음' }, { status: 400 });
    }

    // 중복 체크
    const exists = await db.execute({
      sql: 'SELECT id FROM work_session WHERE id = ?',
      args: [doc.session.id],
    });

    // persona_name 추출
    const names = new Set<string>();
    if (doc.session.persona_name) names.add(doc.session.persona_name);
    if (Array.isArray(doc.slots)) {
      for (const s of doc.slots) {
        if (s.owner_persona_name) names.add(s.owner_persona_name);
      }
    }

    // 각 이름에 대해 후보 회원 찾기
    const candidates: ParseResponse['candidates'] = {};
    for (const name of names) {
      const r = await db.execute({
        sql: `SELECT member_id, real_name, nickname, grade FROM members
              WHERE status IN ('active', 'pending') AND (nickname = ? OR real_name = ?)
              ORDER BY status DESC, member_id LIMIT 10`,
        args: [name, name],
      });
      candidates[name] = r.rows.map((row) => ({
        member_id: String(row.member_id),
        real_name: String(row.real_name),
        nickname: row.nickname ? String(row.nickname) : null,
        grade: Number(row.grade),
      }));
    }

    const resp: ParseResponse = {
      schema_version: doc.schema_version ?? 'unknown',
      session_id: doc.session.id,
      exists: exists.rows.length > 0,
      persona_names: [...names],
      candidates,
    };
    return NextResponse.json(resp);
  }

  if (action === 'commit') {
    let body: { document: unknown; ownerMemberId: string };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }
    if (!body.document || !body.ownerMemberId) {
      return NextResponse.json(
        { error: 'document + ownerMemberId 필수' },
        { status: 400 }
      );
    }
    try {
      const result = await importV2Json(db, body.document as Parameters<typeof importV2Json>[1], {
        ownerMemberId: body.ownerMemberId,
      });
      return NextResponse.json(result);
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : String(e) },
        { status: 500 }
      );
    }
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
