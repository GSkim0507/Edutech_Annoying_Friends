import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

describe('lib/reports/aggregator', () => {
  test('함수 export 존재', async () => {
    const mod = await import('../lib/reports/aggregator.ts');
    assert.equal(typeof mod.aggregateSessionReport, 'function');
    assert.equal(typeof mod.computeReportSlots, 'function');
  });

  test('빈 turns/closure에서도 안전한 기본값 반환', async () => {
    const { computeReportSlots } = await import('../lib/reports/aggregator.ts');
    const out = computeReportSlots({
      session: { id: 's1', topic: 'T', started_at: '2026-05-15T00:00:00Z', last_updated: '2026-05-15T00:00:00Z' },
      member: { real_name: '테스트', nickname: null, grade: 5 },
      turns: [],
      drafts: [],
      slots: [],
      closure: null,
    });
    assert.equal(out.helpRequestCount, 0);
    assert.equal(out.revisionCount, 0);
    assert.equal(out.bodyParagraphArgumentCounts['예증'] ?? 0, 0);
    assert.equal(out.rebuttalChain.length, 0);
    assert.equal(out.learnerSummary, '');
    assert.equal(out.parentSummary, '');
    assert.equal(out.canRenderPage2, false);
  });

  test('본론 2문단 + 도움 1회면 canRenderPage2=true', async () => {
    const { computeReportSlots } = await import('../lib/reports/aggregator.ts');
    const out = computeReportSlots({
      session: { id: 's1', topic: 'T', started_at: '2026-05-15T00:00:00Z', last_updated: '2026-05-15T00:30:00Z' },
      member: { real_name: '테스트', nickname: null, grade: 5 },
      turns: [
        { phase: 'body', paragraph_idx: 0, role: 'student', triggered_by: 'help', id: 1, slot_id: 1, idx_in_session: 0, content: '', timestamp: '' },
      ],
      drafts: [],
      slots: [
        { phase: 'body', paragraph_idx: 0, status: 'committed' },
        { phase: 'body', paragraph_idx: 1, status: 'committed' },
      ],
      closure: null,
    });
    assert.equal(out.bodyParagraphCount, 2);
    assert.equal(out.helpRequestCount, 1);
    assert.equal(out.canRenderPage2, true);
  });
});
