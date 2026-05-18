'use client';

export function DetailsEntryCard({ sessionId }: { sessionId: string }) {
  return (
    <section className="rounded-3xl border-2 border-sky-200 bg-sky-50 px-5 py-4 mb-6 fade-in">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h3 className="font-display text-lg text-sky-900">🔍 자세한 분석</h3>
          <p className="text-sm text-sky-800 mt-0.5">
            평가 기준별 세부 내용 보기 · 인쇄용 카드
          </p>
          <p className="text-xs text-stone-500 mt-1">
            관리자/교사가 열 경우 추가 정보가 보입니다.
          </p>
        </div>
        <a
          href={`/result/${sessionId}/details`}
          className="rounded-2xl bg-sky-600 hover:bg-sky-700 text-white px-4 py-2 text-sm font-bold whitespace-nowrap"
        >
          자세히 보기 →
        </a>
      </div>
    </section>
  );
}
