'use client';

import { useEffect, useState } from 'react';

interface RosterMember {
  memberId: string;
  name: string;
}

interface SlotEntryConfirmProps {
  sessionId: string;
  /** 현재 phase/paragraphIdx (변경 감지용 키) */
  phase: 'intro' | 'body' | 'conclusion' | 'title';
  paragraphIdx: number;
  /** 'team'일 때만 모달 표시. 'solo'면 자동 패스 */
  teamKind: 'solo' | 'team';
  /** 현재 슬롯 owner (DB에서 읽음) — 모달 디폴트 선택 */
  currentOwnerMemberId: string | null;
  /** 같은 (phase, paragraphIdx)에 대해 이미 확인했으면 다시 띄우지 않음 */
  onConfirmed: (memberId: string) => void;
}

const TEAM_ROSTER_STORAGE = 'annoying-classmate:team-roster';
const CONFIRMED_SLOTS_STORAGE = 'annoying-classmate:confirmed-slots';

function getRoster(sessionId: string): string[] {
  try {
    const map = JSON.parse(localStorage.getItem(TEAM_ROSTER_STORAGE) ?? '{}');
    return Array.isArray(map[sessionId]) ? map[sessionId] : [];
  } catch {
    return [];
  }
}

function isConfirmed(sessionId: string, phase: string, paragraphIdx: number): boolean {
  try {
    const map = JSON.parse(localStorage.getItem(CONFIRMED_SLOTS_STORAGE) ?? '{}');
    const key = `${sessionId}/${phase}/${paragraphIdx}`;
    return !!map[key];
  } catch {
    return false;
  }
}

function markConfirmed(sessionId: string, phase: string, paragraphIdx: number) {
  try {
    const map = JSON.parse(localStorage.getItem(CONFIRMED_SLOTS_STORAGE) ?? '{}');
    map[`${sessionId}/${phase}/${paragraphIdx}`] = true;
    localStorage.setItem(CONFIRMED_SLOTS_STORAGE, JSON.stringify(map));
  } catch {
    // ignore
  }
}

/**
 * 슬롯 진입 확인 (C1).
 * - solo: 모달 안 띄움 (자동 onConfirmed)
 * - team: 처음 진입한 슬롯이면 큰 글자 모달 → 팀원 중 owner 선택 → POST slot-owner
 * - 이미 확인한 슬롯은 다시 안 띄움 (localStorage 기록)
 */
export default function SlotEntryConfirm({
  sessionId,
  phase,
  paragraphIdx,
  teamKind,
  currentOwnerMemberId,
  onConfirmed,
}: SlotEntryConfirmProps) {
  const [open, setOpen] = useState(false);
  const [roster, setRoster] = useState<RosterMember[]>([]);
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(currentOwnerMemberId);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (phase === 'title') {
      // title은 타이머 없음 + 작성자 확인 생략
      onConfirmed(currentOwnerMemberId ?? '');
      return;
    }
    if (teamKind === 'solo') {
      onConfirmed(currentOwnerMemberId ?? '');
      return;
    }
    if (isConfirmed(sessionId, phase, paragraphIdx)) {
      onConfirmed(currentOwnerMemberId ?? '');
      return;
    }
    // team + 미확인 — roster 로드 + 모달 open
    const memberIds = getRoster(sessionId);
    if (memberIds.length === 0) {
      // roster 없음 — 모달 생략
      onConfirmed(currentOwnerMemberId ?? '');
      return;
    }
    // member 이름 조회
    (async () => {
      try {
        const res = await fetch(`/api/sessions/${sessionId}/members?ids=${memberIds.join(',')}`);
        if (res.ok) {
          const data = await res.json();
          setRoster(data.members ?? []);
        } else {
          // fallback: ID만 표시
          setRoster(memberIds.map((id) => ({ memberId: id, name: id })));
        }
      } catch {
        setRoster(memberIds.map((id) => ({ memberId: id, name: id })));
      }
      setSelectedMemberId(currentOwnerMemberId);
      setOpen(true);
    })();
  }, [sessionId, phase, paragraphIdx, teamKind, currentOwnerMemberId, onConfirmed]);

  async function confirm() {
    if (!selectedMemberId) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/sessions/${sessionId}/slot-owner`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phase,
          paragraphIdx,
          memberId: selectedMemberId,
        }),
      });
      if (!res.ok) {
        const data = await res.json();
        alert(data.error ?? 'owner 설정 실패');
        setSubmitting(false);
        return;
      }
      markConfirmed(sessionId, phase, paragraphIdx);
      setOpen(false);
      onConfirmed(selectedMemberId);
    } catch (err) {
      alert('owner 설정 실패: ' + (err instanceof Error ? err.message : String(err)));
      setSubmitting(false);
    }
  }

  if (!open) return null;

  const selectedName = roster.find((m) => m.memberId === selectedMemberId)?.name ?? '?';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4 fade-in">
      <div className="absolute inset-0 bg-stone-900/50 backdrop-blur-sm" />
      <div className="relative bg-white rounded-3xl shadow-2xl border-4 border-amber-100 max-w-md w-full p-6 pop-in">
        <div className="text-5xl text-center mb-3">🪄</div>
        <h2 className="font-display text-3xl text-center text-amber-700 mb-3">
          지금은 누가 쓸 거야?
        </h2>
        <p className="text-center text-stone-600 text-sm mb-5">
          한 명만 골라줘. 잘못 누르면 기록이 그 친구한테 가니까 조심!
        </p>
        <div className="space-y-2 mb-6">
          {roster.map((m) => (
            <button
              key={m.memberId}
              type="button"
              onClick={() => setSelectedMemberId(m.memberId)}
              className={`w-full rounded-2xl py-4 text-xl font-bold border-2 transition ${
                selectedMemberId === m.memberId
                  ? 'bg-amber-400 border-amber-500 text-white shadow-md scale-[1.02]'
                  : 'bg-white border-stone-200 text-stone-700 hover:border-amber-300'
              }`}
            >
              {m.name}
            </button>
          ))}
        </div>
        {selectedMemberId && (
          <div className="text-center text-sm text-stone-600 mb-4">
            🎯 <span className="font-bold text-amber-700">{selectedName}</span> 차례!
          </div>
        )}
        <button
          type="button"
          onClick={confirm}
          disabled={!selectedMemberId || submitting}
          className="w-full py-3 rounded-2xl bg-amber-500 hover:bg-amber-600 disabled:bg-stone-300 text-white font-bold text-base shadow-lg hover:scale-[1.02] transition"
        >
          {submitting ? '확인 중...' : '✨ 시작하기'}
        </button>
      </div>
    </div>
  );
}
