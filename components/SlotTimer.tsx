'use client';

import { useEffect, useState } from 'react';

interface SlotTimerProps {
  sessionId: string;
  phase: 'intro' | 'body' | 'conclusion' | 'title';
  paragraphIdx: number;
  /** 슬롯이 active 상태가 아닐 때 타이머를 표시하지 않음 (committed/submitted) */
  disabled?: boolean;
  /** 외부 일시정지 신호 (예: 친구 설득하기 진행 중). true면 timer가 pause 처리 */
  paused?: boolean;
}

interface TimerState {
  startedAt: string | null;
  usedSec: number;
}

const BUDGET_SEC = 420; // 7분

/**
 * 슬롯 타이머 (문단별, wall-clock 기반, 일시정지/재개 지원).
 *
 * 동작:
 *   - mount: POST {action:'start'} → 누적 usedSec + 시작 시각
 *   - unmount(or key 변경): POST {action:'pause'} → elapsed 누적 후 멈춤
 *   - paused prop true가 되면 즉시 pause
 *   - paused prop false로 돌아오면 resume(start 호출)
 *
 * 표시: elapsed = usedSec + (now - startedAt if running else 0)
 * 7분 초과 시 +N분 표시 (작성 계속 가능).
 */
export default function SlotTimer({
  sessionId,
  phase,
  paragraphIdx,
  disabled = false,
  paused = false,
}: SlotTimerProps) {
  const [state, setState] = useState<TimerState | null>(null);
  const [tick, setTick] = useState(0);

  // 시작/재개
  async function postStart() {
    try {
      const res = await fetch(`/api/sessions/${sessionId}/slot-timer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phase, paragraphIdx, action: 'start' }),
      });
      const data = await res.json();
      if (data.skipped) {
        setState(null);
        return;
      }
      setState({
        startedAt: data.timerStartedAt ?? null,
        usedSec: data.timeUsedSec ?? 0,
      });
    } catch {
      setState(null);
    }
  }
  async function postPause() {
    try {
      const res = await fetch(`/api/sessions/${sessionId}/slot-timer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phase, paragraphIdx, action: 'pause' }),
      });
      const data = await res.json();
      if (data.skipped) return;
      setState({
        startedAt: null,
        usedSec: data.timeUsedSec ?? 0,
      });
    } catch {
      // ignore
    }
  }

  // mount + key 변경 시 start; unmount 시 pause
  useEffect(() => {
    if (disabled || phase === 'title') {
      setState(null);
      return;
    }
    if (paused) {
      // 초기 mount인데 paused면 일단 상태만 조회
      (async () => {
        try {
          const r = await fetch(
            `/api/sessions/${sessionId}/slot-timer?phase=${phase}&paragraph_idx=${paragraphIdx}`
          );
          const data = await r.json();
          if (data.skipped) return setState(null);
          setState({ startedAt: data.timerStartedAt ?? null, usedSec: data.timeUsedSec ?? 0 });
        } catch {
          // ignore
        }
      })();
    } else {
      postStart();
    }

    // cleanup: 다른 paragraph로 이동 또는 unmount 시 pause
    return () => {
      // fire-and-forget — 응답 안 기다림
      fetch(`/api/sessions/${sessionId}/slot-timer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phase, paragraphIdx, action: 'pause' }),
      }).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, phase, paragraphIdx, disabled]);

  // paused prop 변화 감지 — running ↔ paused 전환
  useEffect(() => {
    if (!state) return;
    if (paused && state.startedAt) {
      postPause();
    } else if (!paused && !state.startedAt && !disabled && phase !== 'title') {
      postStart();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused]);

  // 1초마다 tick
  useEffect(() => {
    if (!state?.startedAt) return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [state?.startedAt]);

  if (!state || phase === 'title') return null;
  if (state.usedSec === 0 && state.startedAt === null) return null;

  let elapsedSec = state.usedSec;
  if (state.startedAt) {
    elapsedSec += Math.max(
      0,
      Math.floor((Date.now() - new Date(state.startedAt).getTime()) / 1000)
    );
  }

  const overrun = elapsedSec > BUDGET_SEC;
  const remaining = overrun ? 0 : BUDGET_SEC - elapsedSec;
  const overrunSec = overrun ? elapsedSec - BUDGET_SEC : 0;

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

  const isPaused = !state.startedAt;
  const color = overrun
    ? 'text-rose-600 bg-rose-50 border-rose-200'
    : isPaused
      ? 'text-stone-500 bg-stone-100 border-stone-200'
      : remaining < 60
        ? 'text-amber-700 bg-amber-50 border-amber-200'
        : 'text-emerald-700 bg-emerald-50 border-emerald-200';

  void tick;

  return (
    <div
      className={`inline-flex items-center gap-2 rounded-2xl border-2 px-3 py-1.5 text-sm font-mono font-bold ${color}`}
      title={
        isPaused
          ? '잠시 멈춤 — 다시 글 쓰기 시작하면 흘러가'
          : overrun
            ? '시간을 넘었지만 계속 써도 돼'
            : '문단 작성 시간'
      }
    >
      <span>{isPaused ? '⏸' : '⏱'}</span>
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
