import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildArgumentHintLine } from '../lib/persona/argument_hints.ts';

describe('buildArgumentHintLine', () => {
  test('null 입력 시 빈 문자열', () => {
    assert.equal(buildArgumentHintLine(null), '');
  });

  test('reinforce 분기 — 인정 + 명명 키워드 포함', () => {
    const out = buildArgumentHintLine({ label: '예증', appropriate: true, hint: 'reinforce' });
    assert.match(out, /예증/);
    assert.match(out, /인정/);
    assert.match(out, /다음 단계 권유/);
    assert.doesNotMatch(out, /두 가지 길/);
  });

  test('two_option 분기 — 보완 + 대안 추가 키워드 포함', () => {
    const out = buildArgumentHintLine({ label: '인과', appropriate: false, hint: 'two_option' });
    assert.match(out, /인과/);
    assert.match(out, /두 가지 길/);
    assert.match(out, /보완/);
    assert.match(out, /추가/);
  });
});
