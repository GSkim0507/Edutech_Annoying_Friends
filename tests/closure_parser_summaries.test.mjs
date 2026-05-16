import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseClosureResponse } from '../lib/closure.ts';

describe('parseClosureResponse — learner_summary, parent_summary', () => {
  test('두 필드 모두 있는 경우 보존', () => {
    const raw = '```json\n' + JSON.stringify({
      closure_type: 'partial',
      persuasion_pct: 70,
      agent_message: '대충 인정.',
      rationale: {
        structure_assessment: { score: 70, comment: 'ok' },
        content_assessment:   { score: 75, comment: 'ok' },
        feedback_acceptance:  { score: 65, comment: 'ok' },
        persuasion_hook: '결론적으로 나는 네 주장에 70% 확신이 들었어.',
        learner_summary: '주장은 또렷했고 본론 근거도 잘 들었어. 결론을 조금만 다듬자.',
        parent_summary: '철수가 자기 글을 여러 번 다듬는 모습이 보였습니다. 가정에서 짧게 "왜 그렇게 썼니"를 물어봐 주세요.',
        reasoning: 'partial',
      },
    }) + '\n```';
    const out = parseClosureResponse(raw);
    assert.match(out.rationale.learner_summary ?? '', /주장은 또렷/);
    assert.match(out.rationale.parent_summary ?? '', /철수가/);
  });

  test('두 필드 누락 시 빈 문자열 폴백', () => {
    const raw = '```json\n' + JSON.stringify({
      closure_type: 'partial', persuasion_pct: 60, agent_message: 'x',
      rationale: { reasoning: 'r' },
    }) + '\n```';
    const out = parseClosureResponse(raw);
    assert.equal(out.rationale.learner_summary, '');
    assert.equal(out.rationale.parent_summary, '');
  });
});
