import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { calibrate } from '../lib/calibrator.ts';

describe('calibrate — recognizedArgumentMethod', () => {
  test('본론·식별 가능·적합 → reinforce', () => {
    const out = calibrate({
      phase: 'body',
      paragraphIdx: 0,
      signals: { claim_clarity: 0.8, evidence_appropriateness: 0.8 },
      curriculumSignals: {
        phase: 'body', paragraph_idx: 0,
        topic_sentence_present: true,
        argument_method_identifiable: true,
        argument_method_label: '예증',
        appropriateness_to_thesis: 0.85,
        appropriateness_to_preceding: 0.8,
        link_word_used: true,
      },
    });
    assert.deepEqual(out.recognizedArgumentMethod, { label: '예증', appropriate: true, hint: 'reinforce' });
  });

  test('본론·식별 가능·정합성 약함 → two_option', () => {
    const out = calibrate({
      phase: 'body',
      paragraphIdx: 0,
      signals: { claim_clarity: 0.5 },
      curriculumSignals: {
        phase: 'body', paragraph_idx: 0,
        topic_sentence_present: true,
        argument_method_identifiable: true,
        argument_method_label: '인과',
        appropriateness_to_thesis: 0.5,
        appropriateness_to_preceding: 0.6,
        link_word_used: false,
      },
    });
    assert.deepEqual(out.recognizedArgumentMethod, { label: '인과', appropriate: false, hint: 'two_option' });
  });

  test('서론 페이즈 → null', () => {
    const out = calibrate({
      phase: 'intro',
      signals: { claim_clarity: 0.7 },
      curriculumSignals: {
        phase: 'intro', thesis_present: true, thesis_singular: true, thesis_assertive_form: true, intro_method_label: '문제상황',
      },
    });
    assert.equal(out.recognizedArgumentMethod, null);
  });
});
