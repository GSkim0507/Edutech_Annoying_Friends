'use client';

interface BodyParagraphArgument {
  paragraphIdx: number;     // 0-based
  label: string | null;     // '예증' | '부연' | '비유' | '방법 제시' | '인과' | null
}

const LABEL_GLOSS: Record<string, string> = {
  '예증': '사례 들기',
  '부연': '풀어쓰기',
  '비유': '빗대기',
  '방법 제시': '방법 보이기',
  '인과': '까닭 쓰기',
};

const ALL_LABELS = ['부연', '예증', '비유', '방법 제시', '인과'] as const;

export function ArgumentMethodCard({
  paragraphs,
}: {
  paragraphs: BodyParagraphArgument[];
}) {
  const used = new Set(paragraphs.map((p) => p.label).filter(Boolean));
  const unused = ALL_LABELS.filter((l) => !used.has(l));
  if (paragraphs.length === 0) return null;

  return (
    <section className="rounded-3xl border-2 border-amber-200 bg-amber-50 px-5 py-4 mb-6 fade-in">
      <h3 className="font-display text-lg text-amber-800 mb-3">📝 내가 쓴 글쓰기 방법</h3>
      <p className="text-sm text-stone-700 mb-2">본론에서 이런 논증 방법을 썼어:</p>
      <div className="flex flex-wrap gap-2">
        {paragraphs.map((p) => (
          <div
            key={p.paragraphIdx}
            className="rounded-xl bg-white border border-amber-200 px-3 py-1.5 text-sm"
          >
            {p.paragraphIdx + 1}문단 · <b>{p.label ?? '분류 불가'}</b>
            {p.label && LABEL_GLOSS[p.label] ? (
              <span className="text-stone-500 ml-1">({LABEL_GLOSS[p.label]})</span>
            ) : null}
          </div>
        ))}
      </div>
      {unused.length > 0 && (
        <p className="text-xs text-stone-500 mt-3 pt-2 border-t border-dashed border-amber-200">
          다음번에 써볼 만한 방법: {unused.join(', ')}
        </p>
      )}
    </section>
  );
}
