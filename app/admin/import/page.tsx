'use client';

import { useState } from 'react';
import Link from 'next/link';

interface Candidate {
  member_id: string;
  real_name: string;
  nickname: string | null;
  grade: number;
}

interface ParseResult {
  schema_version: string;
  session_id: string;
  exists: boolean;
  persona_names: string[];
  candidates: Record<string, Candidate[]>;
}

interface FileEntry {
  file: File;
  document: unknown;
  parsed: ParseResult | null;
  // persona_name → 매칭된 member_id (사용자 선택)
  mapping: Record<string, string>;
  status: 'pending' | 'parsed' | 'imported' | 'error';
  error?: string;
  log?: string;
}

export default function ImportPage() {
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [processing, setProcessing] = useState(false);

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setProcessing(true);
    const newEntries: FileEntry[] = [];
    for (const file of Array.from(files)) {
      try {
        const text = await file.text();
        const doc = JSON.parse(text);
        const parseRes = await fetch('/api/admin/import?action=parse', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: text,
        });
        const parseData = await parseRes.json();
        if (!parseRes.ok) {
          newEntries.push({
            file,
            document: doc,
            parsed: null,
            mapping: {},
            status: 'error',
            error: parseData.error ?? '파싱 실패',
          });
          continue;
        }
        const initialMapping: Record<string, string> = {};
        // 자동 매칭 — 후보가 1개면 자동 선택 (사용자 명시 클릭 정책상 자동 선택은 X, 'pending'으로 두기)
        for (const name of parseData.persona_names) {
          initialMapping[name] = ''; // 비워둠 — 사용자가 직접 선택
        }
        newEntries.push({
          file,
          document: doc,
          parsed: parseData,
          mapping: initialMapping,
          status: 'parsed',
        });
      } catch (err) {
        newEntries.push({
          file,
          document: null,
          parsed: null,
          mapping: {},
          status: 'error',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    setEntries((prev) => [...prev, ...newEntries]);
    setProcessing(false);
  }

  function updateMapping(idx: number, name: string, memberId: string) {
    setEntries((prev) =>
      prev.map((e, i) =>
        i === idx ? { ...e, mapping: { ...e.mapping, [name]: memberId } } : e
      )
    );
  }

  async function importOne(idx: number) {
    const entry = entries[idx];
    if (!entry.parsed) return;
    const ownerMemberId = entry.mapping[entry.parsed.persona_names[0]];
    if (!ownerMemberId) {
      alert('주 작성자를 선택해주세요');
      return;
    }
    setEntries((prev) =>
      prev.map((e, i) => (i === idx ? { ...e, status: 'pending' } : e))
    );
    try {
      const res = await fetch('/api/admin/import?action=commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ document: entry.document, ownerMemberId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setEntries((prev) =>
          prev.map((e, i) =>
            i === idx ? { ...e, status: 'error', error: data.error } : e
          )
        );
        return;
      }
      setEntries((prev) =>
        prev.map((e, i) =>
          i === idx
            ? {
                ...e,
                status: 'imported',
                log: `work_session ${data.workSessionId} (slots: ${data.slotCount})`,
              }
            : e
        )
      );
    } catch (err) {
      setEntries((prev) =>
        prev.map((e, i) =>
          i === idx
            ? {
                ...e,
                status: 'error',
                error: err instanceof Error ? err.message : String(err),
              }
            : e
        )
      );
    }
  }

  async function importAll() {
    for (let i = 0; i < entries.length; i++) {
      if (entries[i].status === 'parsed') {
        await importOne(i);
      }
    }
  }

  return (
    <div className="min-h-screen bg-stone-50">
      <header className="bg-white border-b-2 border-stone-200 px-6 py-4 shadow-sm">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-stone-800">JSON 임포트</h1>
            <p className="text-xs text-stone-500 mt-0.5">v2/v3 세션 JSON 일괄 등록</p>
          </div>
          <div className="flex gap-3">
            <Link
              href="/admin"
              className="text-sm text-stone-500 hover:text-stone-800"
            >
              ← 세션 목록
            </Link>
            <Link
              href="/admin/members"
              className="text-sm text-stone-500 hover:text-stone-800"
            >
              회원 관리
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-6">
        {/* 업로드 영역 */}
        <div className="bg-white rounded-2xl border-2 border-dashed border-amber-300 p-8 text-center mb-6">
          <input
            type="file"
            multiple
            accept="application/json"
            onChange={(e) => handleFiles(e.target.files)}
            disabled={processing}
            className="block mx-auto"
          />
          <p className="text-sm text-stone-500 mt-3">
            JSON 파일을 선택해주세요. (여러 개 가능)
          </p>
        </div>

        {entries.length > 0 && (
          <div className="mb-4 flex items-center justify-between">
            <span className="text-sm text-stone-600">
              {entries.length}개 파일 ·{' '}
              {entries.filter((e) => e.status === 'imported').length}개 완료
            </span>
            <button
              onClick={importAll}
              disabled={!entries.some((e) => e.status === 'parsed' && Object.values(e.mapping).every((v) => v))}
              className="rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:bg-stone-300 text-white font-bold px-4 py-2 text-sm"
            >
              매칭된 파일 모두 임포트
            </button>
          </div>
        )}

        <div className="space-y-4">
          {entries.map((entry, idx) => (
            <FileCard
              key={`${entry.file.name}-${idx}`}
              entry={entry}
              onMappingChange={(name, mid) => updateMapping(idx, name, mid)}
              onImport={() => importOne(idx)}
            />
          ))}
        </div>
      </main>
    </div>
  );
}

function FileCard({
  entry,
  onMappingChange,
  onImport,
}: {
  entry: FileEntry;
  onMappingChange: (name: string, memberId: string) => void;
  onImport: () => void;
}) {
  return (
    <div className="bg-white rounded-2xl border-2 border-stone-200 p-5 shadow-sm">
      <div className="flex items-start justify-between mb-3">
        <div>
          <div className="font-bold text-stone-800 text-base">{entry.file.name}</div>
          {entry.parsed && (
            <div className="text-xs text-stone-500 mt-0.5">
              schema {entry.parsed.schema_version} · session{' '}
              <span className="font-mono">{entry.parsed.session_id}</span>
              {entry.parsed.exists && (
                <span className="ml-2 px-2 py-0.5 rounded bg-rose-100 text-rose-700 font-bold">
                  이미 임포트됨
                </span>
              )}
            </div>
          )}
        </div>
        <StatusBadge status={entry.status} />
      </div>

      {entry.error && (
        <div className="text-sm text-rose-600 bg-rose-50 rounded-xl p-3 mb-3">
          ⚠️ {entry.error}
        </div>
      )}

      {entry.parsed && !entry.parsed.exists && entry.status !== 'imported' && (
        <>
          <div className="space-y-2 mb-3">
            {entry.parsed.persona_names.map((name) => (
              <div key={name} className="flex items-center gap-3">
                <span className="font-bold text-stone-700 w-24">{name}</span>
                <span className="text-stone-400">→</span>
                <select
                  value={entry.mapping[name] ?? ''}
                  onChange={(e) => onMappingChange(name, e.target.value)}
                  className="flex-1 rounded-xl border-2 border-stone-200 px-3 py-2 text-sm"
                >
                  <option value="">선택해주세요</option>
                  {entry.parsed!.candidates[name]?.map((c) => (
                    <option key={c.member_id} value={c.member_id}>
                      {c.real_name}
                      {c.nickname ? ` (${c.nickname})` : ''} · {c.grade}학년 · {c.member_id}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
          <button
            onClick={onImport}
            disabled={!Object.values(entry.mapping).every((v) => v)}
            className="rounded-xl bg-amber-500 hover:bg-amber-600 disabled:bg-stone-300 text-white font-bold px-4 py-2 text-sm"
          >
            임포트 실행
          </button>
        </>
      )}

      {entry.status === 'imported' && entry.log && (
        <div className="text-sm text-emerald-700 bg-emerald-50 rounded-xl p-3">
          ✅ {entry.log}
        </div>
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: FileEntry['status'] }) {
  const styles = {
    pending: 'bg-amber-100 text-amber-700',
    parsed: 'bg-sky-100 text-sky-700',
    imported: 'bg-emerald-100 text-emerald-700',
    error: 'bg-rose-100 text-rose-700',
  };
  const labels = {
    pending: '처리 중',
    parsed: '매칭 대기',
    imported: '완료',
    error: '오류',
  };
  return (
    <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${styles[status]}`}>
      {labels[status]}
    </span>
  );
}
