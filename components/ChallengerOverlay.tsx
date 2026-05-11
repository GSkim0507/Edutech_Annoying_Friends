'use client';

/**
 * 팀모드 — 슬롯에 owner가 없을 때 textarea 자리에 띄우는 음영 카드 + "도전자 입장!" 버튼.
 * solo 모드에선 사용되지 않음.
 */
export default function ChallengerOverlay({
  phaseLabel,
  onChallenge,
}: {
  phaseLabel: string;
  onChallenge: () => void;
}) {
  return (
    <div className="rounded-2xl border-2 border-dashed border-stone-300 bg-stone-100/60 px-5 py-12 flex flex-col items-center gap-3 min-h-[400px] justify-center">
      <div className="text-6xl opacity-60">🛡️</div>
      <p className="text-stone-500 text-base">
        이 <span className="font-bold">{phaseLabel}</span>은 아직 비어있어
      </p>
      <button
        type="button"
        onClick={onChallenge}
        className="mt-2 rounded-2xl bg-amber-500 hover:bg-amber-600 text-white font-bold px-8 py-3.5 text-lg shadow-lg hover:shadow-xl transition hover:scale-[1.04]"
      >
        ✋ 도전자 입장!
      </button>
      <p className="text-sm text-stone-400">
        누르면 자기 이름 고르고 시작
      </p>
    </div>
  );
}
