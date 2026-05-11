'use client';

import { useEffect, useState } from 'react';
import FriendFace from './FriendFace';

interface ClosureLoadingProps {
  /** 메시지 위에 보여줄 헤드라인. 솔로면 "친구가 평가 중...", 팀이면 다른 문구 등 */
  headline?: string;
}

// 친구 페르소나 — 잘난척 까칠하지만 재미있게. 3초마다 회전.
const MESSAGES = [
  { emoji: '🤔', text: '흠... 한 번 차근차근 읽어볼게' },
  { emoji: '📖', text: '잠깐, 끝까지 다 읽고 알려줄게' },
  { emoji: '✏️', text: '어떻게 썼는지 따져보는 중...' },
  { emoji: '🤨', text: '음... 이 부분 깐깐하게 봐줄게' },
  { emoji: '💭', text: '생각 중... 진짜로 인정할까 말까' },
  { emoji: '📚', text: '책처럼 꼼꼼히 읽고 있어' },
  { emoji: '⏳', text: '거의 다 됐어! 조금만 기다려' },
  { emoji: '🎯', text: '곧 평가가 나와!' },
];

const REASSURE = [
  '글이 길수록 조금 더 걸려',
  '평가 끝나면 자동으로 다음 화면으로 넘어가',
  '평가 중에는 아무것도 안 눌러도 돼',
  '잘 썼는지 안 썼는지 솔직히 말해줄게',
];

export default function ClosureLoading({ headline }: ClosureLoadingProps) {
  const [msgIdx, setMsgIdx] = useState(0);
  const [reassureIdx, setReassureIdx] = useState(0);

  useEffect(() => {
    const t1 = setInterval(() => {
      setMsgIdx((n) => (n + 1) % MESSAGES.length);
    }, 3000);
    const t2 = setInterval(() => {
      setReassureIdx((n) => (n + 1) % REASSURE.length);
    }, 5000);
    return () => {
      clearInterval(t1);
      clearInterval(t2);
    };
  }, []);

  const msg = MESSAGES[msgIdx];
  const reassure = REASSURE[reassureIdx];

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center px-6 py-10 fade-in"
      style={{
        background:
          'radial-gradient(ellipse at top, rgba(254,243,199,0.95), rgba(255,237,213,0.95) 40%, rgba(254,205,211,0.95))',
        backdropFilter: 'blur(8px)',
      }}
      // 키보드/클릭 모두 차단
      onClick={(e) => e.stopPropagation()}
    >
      <div className="w-full max-w-md text-center">
        {/* 마스코트 — wiggle 애니메이션 (전역 CSS의 wiggle 키프레임 사용) */}
        <div className="flex justify-center mb-4 wiggle">
          <FriendFace mood="sharp" size={160} />
        </div>

        <h2 className="font-display text-3xl text-stone-800 mb-1">
          {headline ?? '친구가 평가 중!'}
        </h2>
        <p className="text-sm text-stone-500 mb-8">
          잠깐만 기다려줘. 곧 결과가 나와 ✨
        </p>

        {/* 회전 메시지 카드 */}
        <div
          key={msgIdx}
          className="rounded-3xl bg-white/90 border-2 border-amber-200 shadow-lg px-6 py-7 pop-in"
        >
          <div className="text-5xl mb-3">{msg.emoji}</div>
          <p className="font-display text-2xl text-amber-700">{msg.text}</p>
        </div>

        {/* 점 3개 로딩 인디케이터 */}
        <div className="flex justify-center gap-2 mt-6">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="w-3 h-3 rounded-full bg-amber-400"
              style={{
                animation: 'closureDot 1.2s ease-in-out infinite',
                animationDelay: `${i * 0.18}s`,
              }}
            />
          ))}
        </div>

        {/* 안심 멘트 (천천히 회전) */}
        <p className="text-xs text-stone-500 mt-6 transition-opacity duration-500">
          💡 {reassure}
        </p>

        {/* 키프레임 정의 */}
        <style jsx>{`
          @keyframes closureDot {
            0%,
            80%,
            100% {
              transform: scale(0.7);
              opacity: 0.5;
            }
            40% {
              transform: scale(1.2);
              opacity: 1;
            }
          }
        `}</style>
      </div>
    </div>
  );
}
