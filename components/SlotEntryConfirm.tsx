'use client';

import { useEffect, useState } from 'react';

interface RosterMember {
  memberId: string;
  name: string;
}

interface SlotEntryConfirmProps {
  /** 모달 표시 여부 (부모가 제어) */
  open: boolean;
  sessionId: string;
  phase: 'intro' | 'body' | 'conclusion' | 'title';
  paragraphIdx: number;
  /** 모달이 닫힐 때 호출 (취소 또는 확인 후 자동 닫힘) */
  onClose: () => void;
  /** 학생 선택 + slot owner 설정 완료 시 호출 */
  onConfirmed: (memberId: string) => void;
}

const TEAM_ROSTER_STORAGE = 'annoying-classmate:team-roster';

function getRoster(sessionId: string): string[] {
  try {
    const map = JSON.parse(localStorage.getItem(TEAM_ROSTER_STORAGE) ?? '{}');
    return Array.isArray(map[sessionId]) ? map[sessionId] : [];
  } catch {
    return [];
  }
}

/**
 * 슬롯 작성자 선택 모달 (controlled).
 * - 팀모드에서 음영 처리된 문단의 "도전자 입장!" 버튼이 부모를 통해 open=true 설정
 * - 학생 카드 클릭 → POST slot-owner → onConfirmed
 * - 취소 또는 확인 시 onClose
 */
export default function SlotEntryConfirm({
  open,
  sessionId,
  phase,
  paragraphIdx,
  onClose,
  onConfirmed,
}: SlotEntryConfirmProps) {
  const [roster, setRoster] = useState<RosterMember[]>([]);
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSelectedMemberId(null);
    const memberIds = getRoster(sessionId);
    if (memberIds.length === 0) {
      setRoster([]);
      return;
    }
    (async () => {
      try {
        const res = await fetch(
          `/api/sessions/${sessionId}/members?ids=${memberIds.join(',')}`
        );
        if (res.ok) {
          const data = await res.json();
          setRoster(data.members ?? []);
        } else {
          setRoster(memberIds.map((id) => ({ memberId: id, name: id })));
        }
      } catch {
        setRoster(memberIds.map((id) => ({ memberId: id, name: id })));
      }
    })();
  }, [open, sessionId]);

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
      onConfirmed(selectedMemberId);
      setSubmitting(false);
    } catch (err) {
      alert('owner 설정 실패: ' + (err instanceof Error ? err.message : String(err)));
      setSubmitting(false);
    }
  }

  if (!open) return null;

  const selectedName = roster.find((m) => m.memberId === selectedMemberId)?.name ?? '?';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4 fade-in">
      <button
        type="button"
        onClick={onClose}
        aria-label="닫기"
        className="absolute inset-0 bg-stone-900/50 backdrop-blur-sm"
      />
      <div className="relative bg-white rounded-3xl shadow-2xl border-4 border-amber-100 max-w-md w-full p-7 pop-in">
        <div className="text-6xl text-center mb-3">✋</div>
        <h2 className="font-display text-3xl text-center text-amber-700 mb-2">
          누가 도전할 거야?
        </h2>
        <p className="text-center text-stone-600 text-sm mb-5">
          자기 이름 누르고 시작! <br />
          <span className="text-rose-600 font-bold">잘못 누르면 그 친구 기록이 돼!</span>
        </p>
        {roster.length === 0 ? (
          <div className="text-center text-stone-400 py-4">팀원 명단이 없어요.</div>
        ) : (
          <div className="space-y-2 mb-5">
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
        )}
        {selectedMemberId && (
          <div className="text-center text-sm text-stone-600 mb-4">
            🎯 <span className="font-bold text-amber-700">{selectedName}</span> 차례!
          </div>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-3 rounded-2xl border-2 border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700 font-bold text-sm"
          >
            취소
          </button>
          <button
            type="button"
            onClick={confirm}
            disabled={!selectedMemberId || submitting}
            className="flex-[2] py-3 rounded-2xl bg-amber-500 hover:bg-amber-600 disabled:bg-stone-300 text-white font-bold text-base shadow-lg hover:scale-[1.02] transition"
          >
            {submitting ? '시작 중...' : '✨ 시작하기'}
          </button>
        </div>
      </div>
    </div>
  );
}
