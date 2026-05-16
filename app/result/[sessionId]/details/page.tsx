'use client';

import { use, useEffect, useState } from 'react';
import type { TurnRow } from '@/lib/types';

interface SessionResponse {
  session: { id: string; topic: string; persona_name?: string; grade?: number };
  turns: TurnRow[];
  closure: { rationale_json: string; agent_message: string; persuasion_pct: number | null } | null;
}

export default function DetailsPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = use(params);
  const [data, setData] = useState<SessionResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/sessions/${sessionId}`);
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? '세션 로드 실패');
        if (!cancelled) setData(body);
      } catch (e) {
        if (!cancelled) setErr(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => { cancelled = true; };
  }, [sessionId]);

  if (err) return <main className="p-8 text-rose-600 text-sm">{err}</main>;
  if (!data) return <main className="p-8 text-stone-500 text-sm">불러오는 중…</main>;

  const bodyAssistant = data.turns.filter(
    (t) => t.phase === 'body' && t.role === 'assistant' && t.triggered_by === 'submit'
  );

  return (
    <main className="p-6 max-w-4xl mx-auto bg-stone-50 min-h-screen">
      <h1 className="font-display text-2xl text-stone-800 mb-4">🔍 자세한 분석</h1>
      <p className="text-sm text-stone-600 mb-6">
        세션 ID <code className="font-mono">{sessionId}</code> · 관리자/교사 전용
      </p>

      <section className="bg-white rounded-2xl border border-stone-200 p-5 mb-6">
        <h2 className="font-bold text-stone-800 mb-3">본론 문단별 논증 분석</h2>
        <table className="w-full text-sm">
          <thead className="text-xs text-stone-500">
            <tr><th className="text-left py-1">문단</th><th className="text-left py-1">논증 방법</th><th className="text-left py-1">정합성(주제)</th><th className="text-left py-1">정합성(앞 문단)</th></tr>
          </thead>
          <tbody>
            {bodyAssistant.map((t, i) => {
              let label = '—', a = '—', b = '—';
              const raw = (t as unknown as { curriculum_signals_json?: string | null }).curriculum_signals_json;
              if (raw) {
                try {
                  const cur = JSON.parse(raw);
                  if (cur?.phase === 'body') {
                    label = cur.argument_method_label ?? '분류 불가';
                    a = typeof cur.appropriateness_to_thesis === 'number' ? cur.appropriateness_to_thesis.toFixed(2) : '—';
                    b = typeof cur.appropriateness_to_preceding === 'number' ? cur.appropriateness_to_preceding.toFixed(2) : '—';
                  }
                } catch { /* ignore */ }
              }
              return (
                <tr key={t.id ?? i} className="border-t border-stone-100">
                  <td className="py-1">{(t.paragraph_idx ?? 0) + 1}문단</td>
                  <td className="py-1">{label}</td>
                  <td className="py-1 tabular-nums">{a}</td>
                  <td className="py-1 tabular-nums">{b}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className="bg-white rounded-2xl border border-stone-200 p-5 mb-6">
        <h2 className="font-bold text-stone-800 mb-3">친구 짚음 ↔ 학생 대응 (turn chain)</h2>
        <ol className="text-sm space-y-2">
          {data.turns
            .filter((t) => t.phase === 'body')
            .map((t) => (
              <li key={t.id} className="border-l-4 border-stone-200 pl-3">
                <div className="text-xs text-stone-500">
                  #{t.idx} · {t.role} · {t.triggered_by ?? '—'}
                  {(t as unknown as { weakest_violation_label?: string | null }).weakest_violation_label
                    ? ` · 약점: ${(t as unknown as { weakest_violation_label: string }).weakest_violation_label}`
                    : ''}
                </div>
                <div className="text-stone-700 whitespace-pre-wrap">{t.content}</div>
              </li>
            ))}
        </ol>
      </section>

      <section className="bg-white rounded-2xl border border-stone-200 p-5 mb-6">
        <h2 className="font-bold text-stone-800 mb-3">Closure rationale (raw)</h2>
        <pre className="bg-stone-100 p-3 rounded text-xs overflow-x-auto whitespace-pre-wrap">
{data.closure ? (() => {
  try { return JSON.stringify(JSON.parse(data.closure!.rationale_json), null, 2); }
  catch { return data.closure!.rationale_json; }
})() : '(없음)'}
        </pre>
      </section>
    </main>
  );
}
