import type { ReportSlots } from './aggregator';

export function ReportTemplate({ slots }: { slots: ReportSlots }) {
  return (
    <>
      <style>{`
        @page { size: A4; margin: 18mm; }
        body { font-family: 'Noto Sans KR', system-ui, sans-serif; color: #1c1917; }
        .report-page { width: 100%; min-height: calc(297mm - 36mm); page-break-after: always; font-size: 11px; line-height: 1.6; }
        .report-page:last-child { page-break-after: auto; }
        .rb-section { margin-bottom: 14px; }
        .rb-h1 { font-size: 18px; font-weight: 700; }
        .rb-h2 { font-size: 11px; font-weight: 700; border-left: 4px solid #292524; padding-left: 6px; margin-bottom: 6px; }
        .rb-card { background: #fff; border: 1px solid #d6d3d1; border-radius: 6px; padding: 10px; }
        .rb-bar { background: #e7e5e4; height: 5px; border-radius: 3px; margin: 4px 0; overflow: hidden; }
        .rb-bar > div { height: 100%; border-radius: 3px; }
        .rb-grid-4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; font-size: 9px; }
        .rb-grid-3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px; font-size: 9px; }
        .rb-table { width: 100%; font-size: 9px; border-collapse: collapse; }
        .rb-table th, .rb-table td { padding: 4px 6px; border-top: 1px solid #e7e5e4; text-align: left; }
        .rb-footer { border-top: 1px solid #d6d3d1; margin-top: 14px; padding-top: 6px; font-size: 8px; color: #a8a29e; text-align: center; }
        .rb-screen-only { display: block; }
        @media print { .rb-screen-only { display: none; } }
      `}</style>

      <div className="report-page">
        <div className="rb-section" style={{ borderBottom: '2px solid #292524', paddingBottom: 10 }}>
          <div style={{ fontSize: 9, color: '#78716c', letterSpacing: 1 }}>CLASSMATES · 글쓰기 학습 분석</div>
          <div className="rb-h1">주장글쓰기 학습 보고서</div>
        </div>

        <div className="rb-grid-4 rb-section" style={{ fontSize: 10 }}>
          <div><div style={{ fontSize: 8, color: '#78716c' }}>학생</div><b>{slots.studentName}</b></div>
          <div><div style={{ fontSize: 8, color: '#78716c' }}>학년</div>{slots.grade}학년</div>
          <div><div style={{ fontSize: 8, color: '#78716c' }}>작성일</div>{slots.startedAt.slice(0, 10)}</div>
          <div><div style={{ fontSize: 8, color: '#78716c' }}>소요 시간</div>{slots.totalTimeMinutes}분</div>
        </div>

        <div className="rb-section" style={{ background: '#fef3c7', borderLeft: '3px solid #ca8a04', padding: '8px 10px' }}>
          <div style={{ fontSize: 8, color: '#92400e' }}>주제</div>
          <b>{slots.topic}</b>
        </div>

        <div className="rb-section">
          <div className="rb-h2">📝 학습 요약</div>
          <p>{slots.learnerSummary || '(요약이 생성되지 않았습니다.)'}</p>
        </div>

        <div className="rb-section">
          <div className="rb-h2">📊 평가 영역별 결과</div>
          <div className="rb-grid-3">
            <ScoreCard label="글의 짜임" score={slots.structureScore} color="#0369a1" comment={slots.structureComment} />
            <ScoreCard label="아이디어·내용" score={slots.contentScore} color="#047857" comment={slots.contentComment} />
            <ScoreCard label="피드백 수용" score={slots.feedbackScore} color="#a16207" comment={slots.feedbackComment} />
          </div>
          <div style={{ fontSize: 9, color: '#57534e', marginTop: 6, padding: '6px 8px', background: '#f5f5f4', borderRadius: 4 }}>
            <b>AI 친구의 최종 코멘트</b> · {slots.agentMessage || '(코멘트 없음)'}
          </div>
        </div>

        <div className="rb-section">
          <div className="rb-h2">📜 학생이 쓴 글</div>
          <div className="rb-card" style={{ fontSize: 9, lineHeight: 1.7 }}>
            {slots.draft.title && <div style={{ textAlign: 'center', fontWeight: 700, fontSize: 11, marginBottom: 6 }}>{slots.draft.title}</div>}
            <div style={{ color: '#78716c', fontSize: 8 }}>서론</div>
            <div style={{ marginBottom: 4, whiteSpace: 'pre-wrap' }}>{slots.draft.intro}</div>
            <div style={{ color: '#78716c', fontSize: 8 }}>본론</div>
            <div style={{ marginBottom: 4, whiteSpace: 'pre-wrap' }}>{slots.draft.body}</div>
            <div style={{ color: '#78716c', fontSize: 8 }}>결론</div>
            <div style={{ whiteSpace: 'pre-wrap' }}>{slots.draft.conclusion}</div>
          </div>
        </div>

        <div className="rb-footer">Page 1{slots.canRenderPage2 ? ' / 2' : ''} · 본 보고서는 AI 평가 결과를 바탕으로 자동 생성되었습니다.</div>
      </div>

      {slots.canRenderPage2 && (
        <div className="report-page">
          <div className="rb-section" style={{ borderBottom: '1px solid #d6d3d1', paddingBottom: 6 }}>
            <div style={{ fontSize: 9, color: '#78716c' }}>CLASSMATES · 학습 보고서 — 세부 분석</div>
            <div style={{ fontSize: 14, fontWeight: 700 }}>{slots.studentName} · {slots.topic}</div>
          </div>

          <div className="rb-section">
            <div className="rb-h2">🚶 글쓰기 여정</div>
            <div className="rb-grid-4">
              <Kpi label="총 작성 시간" value={`${slots.totalTimeMinutes}분`} />
              <Kpi label="수정 횟수" value={`${slots.revisionCount}회`} />
              <Kpi label="도움 요청" value={`${slots.helpRequestCount}회`} />
              <Kpi label="본론 문단" value={`${slots.bodyParagraphCount}문단`} />
            </div>
          </div>

          <div className="rb-section">
            <div className="rb-h2">📝 본론에서 쓴 논증 방법</div>
            <div className="rb-card">
              {(['부연','예증','비유','방법 제시','인과'] as const).map((label) => {
                const count = slots.bodyParagraphArgumentCounts[label] ?? 0;
                const used = count > 0;
                const pct = used ? Math.max(20, count * 30) : 0;
                return (
                  <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 9, opacity: used ? 1 : 0.5, marginBottom: 4 }}>
                    <div style={{ width: 60 }}>{label}</div>
                    <div className="rb-bar" style={{ flex: 1 }}>
                      <div style={{ background: '#0284c7', width: `${pct}%` }} />
                    </div>
                    <div style={{ width: 30, textAlign: 'right' }}>{used ? `${count}회` : '—'}</div>
                  </div>
                );
              })}
              {slots.argumentMethodsUnused.length > 0 && (
                <div style={{ fontSize: 8, color: '#57534e', marginTop: 8, paddingTop: 6, borderTop: '1px dashed #e7e5e4' }}>
                  다음 글쓰기에서 시도해볼 만한 방법: <b>{slots.argumentMethodsUnused.join(', ')}</b>
                </div>
              )}
            </div>
          </div>

          <div className="rb-section">
            <div className="rb-h2">💬 AI 친구의 짚음과 학생의 대응</div>
            <table className="rb-table">
              <thead style={{ background: '#f5f5f4' }}>
                <tr><th>친구가 짚어준 부분</th><th>학생의 대응</th></tr>
              </thead>
              <tbody>
                {slots.rebuttalChain.map((r, i) => (
                  <tr key={i}>
                    <td>{r.challenge}</td>
                    <td style={{ color: r.resolved === true ? '#047857' : r.resolved === false ? '#9f1239' : '#a8a29e' }}>
                      {r.resolved === true ? '✓ 받아들임' : r.resolved === false ? '· 미반영' : '— 분류 불가'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rb-section" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <div style={{ background: '#ecfeff', border: '1px solid #67e8f9', borderRadius: 6, padding: 10 }}>
              <div style={{ fontSize: 9, fontWeight: 700, color: '#155e75' }}>🎯 친구의 최종 한 마디</div>
              <div style={{ fontSize: 9, color: '#164e63', marginTop: 4 }}>{slots.persuasionHook || slots.agentMessage || '(없음)'}</div>
            </div>
            <div style={{ background: '#fef3c7', border: '1px solid #fde047', borderRadius: 6, padding: 10 }}>
              <div style={{ fontSize: 9, fontWeight: 700, color: '#713f12' }}>👨‍👩‍👧 보호자께</div>
              <div style={{ fontSize: 9, color: '#713f12', marginTop: 4 }}>{slots.parentSummary || '(요약 없음)'}</div>
            </div>
          </div>

          <div className="rb-footer">Page 2 / 2 · 본 보고서는 학생 학습 자료입니다.</div>
        </div>
      )}
    </>
  );
}

function ScoreCard({ label, score, color, comment }: { label: string; score: number | null; color: string; comment: string }) {
  return (
    <div className="rb-card">
      <div style={{ fontWeight: 700 }}>{label}</div>
      <div className="rb-bar"><div style={{ background: color, width: `${score ?? 0}%` }} /></div>
      <div style={{ fontSize: 8, color: '#57534e' }}>{comment || '—'}</div>
    </div>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rb-card">
      <div style={{ color: '#78716c', fontSize: 7 }}>{label}</div>
      <b style={{ fontSize: 13 }}>{value}</b>
    </div>
  );
}
