'use client';

import { useEffect, useState, useRef } from 'react';

interface SlotTimerProps {
  sessionId: string;
  phase: 'intro' | 'body' | 'conclusion' | 'title';
  paragraphIdx: number;
  /** 슬롯이 active 상태가 아닐 때 타이머를 표시하지 않음 (committed/submitted) */
  disabled?: boolean;
}

interface TimerState {
  timerStartedAt: string | null;
  status: string;
  timeBudgetSec: number | null;
}

const BUDGET_SEC = 420; // 7분

/**
 * 슬롯 진입 시 timer를 시작하고, 1초마다 카운트다운 갱신.
 * - title phase는 표시하지 않음.
 * - 7분 이내: 정상 카운트다운
 * - 7분 초과: +N분 NN초 표시 (작성 계속 가능)
 * - 새로고침 시 wall-clock 기반 복원 (서버의 timer_started_at)
 */
export default function SlotTimer({
  sessionId,
  phase,
  paragraphIdx,
  disabled = false,
}: SlotTimerProps) {
  const [state, setState] = useState<TimerState | null>(null);
  const [tick, setTick] = useState(0);
  const startedRef = useRef<string | null>(null);

  // 슬롯 변경 시 timer 시작/조회
  useEffect(() => {
    if (disabled || phase === 'title') {
      setState(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/sessions/${sessionId}/slot-timer`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phase, paragraphIdx }),
        });
        const data = await res.json();
        if (cancelled) return;
        if (data.skipped || !data.timerStartedAt) {
          setState(null);
          return;
        }
        startedRef.current = data.timerStartedAt;
        setState({
          timerStartedAt: data.timerStartedAt,
          status: 'active',
          timeBudgetSec: BUDGET_SEC,
        });
      } catch {
        setState(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [sessionId, phase, paragraphIdx, disabled]);

  // 1초마다 tick
  useEffect(() => {
    if (!state?.timerStartedAt) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [state?.timerStartedAt]);

  if (!state?.timerStartedAt || phase === 'title') return null;

  const startedMs = new Date(state.timerStartedAt).getTime();
  const elapsedSec = Math.max(0, Math.floor((Date.now() - startedMs) / 1000));
  const budget = state.timeBudgetSec ?? BUDGET_SEC;
  const overrun = elapsedSec > budget;
  const remaining = overrun ? 0 : budget - elapsedSec;
  const overrunSec = overrun ? elapsedSec - budget : 0;

  function fmt(sec: number): string {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }
  function fmtOverrun(sec: number): string {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    if (m === 0) return `+${s}초`;
    return `+${m}분 ${s}초`;
  }

  // 색상 — 정상→경고→초과
  const color = overrun
    ? 'text-rose-600 bg-rose-50 border-rose-200'
    : remaining < 60
      ? 'text-amber-700 bg-amber-50 border-amber-200'
      : 'text-emerald-700 bg-emerald-50 border-emerald-200';

  // 키 보존을 위한 tick 의존성 사용 (useState 갱신이 렌더 트리거)
  void tick;

  return (
    <div
      className={`inline-flex items-center gap-2 rounded-2xl border-2 px-3 py-1.5 text-sm font-mono font-bold ${color}`}
      title={overrun ? '시간을 넘었지만 계속 써도 돼' : '문단 작성 시간'}
    >
      <span>⏱</span>
      {overrun ? (
        <>
          <span>0:00</span>
          <span className="text-xs">·</span>
          <span>{fmtOverrun(overrunSec)}</span>
        </>
      ) : (
        <span>{fmt(remaining)}</span>
      )}
    </div>
  );
}
