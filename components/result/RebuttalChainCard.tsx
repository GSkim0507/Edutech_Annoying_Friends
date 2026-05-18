'use client';

export interface RebuttalItem {
  /** 친구가 짚어준 한 줄 요약 (assistant turn 직전의 weakest_violation_label 기반) */
  challenge: string;
  /** 받아들였는지 여부 — true: ✓, false: · (미반영), null: 분류 불가 */
  resolved: boolean | null;
}

export function RebuttalChainCard({ items }: { items: RebuttalItem[] }) {
  if (items.length === 0) return null;
  const total = items.filter((i) => i.resolved !== null).length;
  const accepted = items.filter((i) => i.resolved === true).length;

  return (
    <section className="rounded-3xl border-2 border-amber-200 bg-amber-50 px-5 py-4 mb-6 fade-in">
      <h3 className="font-display text-lg text-amber-800 mb-3">💬 친구가 짚어준 부분 · 내가 다듬은 것</h3>
      <ul className="space-y-2">
        {items.map((it, i) => (
          <li
            key={i}
            className="bg-white border border-amber-200 rounded-xl px-3 py-2 text-sm"
          >
            <span
              className={
                it.resolved === true
                  ? 'text-emerald-700 font-bold mr-2'
                  : it.resolved === false
                    ? 'text-rose-700 font-bold mr-2'
                    : 'text-stone-400 mr-2'
              }
            >
              {it.resolved === true ? '✓' : it.resolved === false ? '·' : '?'}
            </span>
            {it.challenge}
          </li>
        ))}
      </ul>
      {total > 0 && (
        <p className="text-xs text-stone-600 mt-3 pt-2 border-t border-dashed border-amber-200">
          친구가 {total}번 짚어줬고, 그중 {accepted}번을 받아들여서 글이 좋아졌어.
        </p>
      )}
    </section>
  );
}
