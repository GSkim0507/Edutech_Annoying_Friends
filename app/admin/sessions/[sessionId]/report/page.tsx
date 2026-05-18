import { aggregateSessionReport } from '@/lib/reports/aggregator';
import { ReportTemplate } from '@/lib/reports/template';
import { notFound } from 'next/navigation';

export default async function ReportPage({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  const { sessionId } = await params;
  const slots = await aggregateSessionReport(sessionId);
  if (!slots) notFound();

  return (
    <main className="bg-white">
      <div className="rb-screen-only" style={{ padding: 24, borderBottom: '1px solid #e7e5e4', background: '#f5f5f4' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', maxWidth: 800, margin: '0 auto' }}>
          <div>
            <h1 style={{ fontWeight: 700 }}>A4 학습 보고서 미리보기</h1>
            <p style={{ fontSize: 12, color: '#57534e' }}>"🖨 인쇄·PDF로 저장" 버튼을 누르면 인쇄 대화상자가 열립니다.</p>
          </div>
          <button
            type="button"
            id="rb-print-btn"
            style={{ background: '#2563eb', color: '#fff', padding: '8px 16px', borderRadius: 8, fontSize: 14, fontWeight: 700 }}
          >
            🖨 인쇄·PDF로 저장
          </button>
        </div>
      </div>
      <div style={{ maxWidth: '210mm', margin: '0 auto', padding: 24 }}>
        <ReportTemplate slots={slots} />
      </div>
      <script dangerouslySetInnerHTML={{ __html: `
        document.addEventListener('DOMContentLoaded', () => {
          const btn = document.getElementById('rb-print-btn');
          if (btn) btn.addEventListener('click', () => window.print());
        });
      `}} />
    </main>
  );
}
