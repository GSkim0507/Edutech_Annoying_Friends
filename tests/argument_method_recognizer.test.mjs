import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { recognizeArgumentMethod } from '../lib/argument_method_recognizer.ts';

describe('recognizeArgumentMethod', () => {
  test('null curriculum 시 null', () => {
    assert.equal(recognizeArgumentMethod(null), null);
  });

  test('body 페이즈 아닐 때 null', () => {
    const r = recognizeArgumentMethod({
      phase: 'intro', thesis_present: true, thesis_singular: true, thesis_assertive_form: true, intro_method_label: '문제상황',
    });
    assert.equal(r, null);
  });

  test('argument_method_identifiable=false 시 null', () => {
    const r = recognizeArgumentMethod({
      phase: 'body', paragraph_idx: 0,
      topic_sentence_present: true,
      argument_method_identifiable: false,
      argument_method_label: null,
      appropriateness_to_thesis: 0.8,
      appropriateness_to_preceding: 0.8,
      link_word_used: true,
    });
    assert.equal(r, null);
  });

  test('appropriateness_to_thesis >= 0.7 → reinforce', () => {
    const r = recognizeArgumentMethod({
      phase: 'body', paragraph_idx: 0,
      topic_sentence_present: true,
      argument_method_identifiable: true,
      argument_method_label: '예증',
      appropriateness_to_thesis: 0.7,
      appropriateness_to_preceding: 0.8,
      link_word_used: true,
    });
    assert.deepEqual(r, { label: '예증', appropriate: true, hint: 'reinforce' });
  });

  test('appropriateness_to_thesis < 0.7 → two_option', () => {
    const r = recognizeArgumentMethod({
      phase: 'body', paragraph_idx: 0,
      topic_sentence_present: true,
      argument_method_identifiable: true,
      argument_method_label: '인과',
      appropriateness_to_thesis: 0.55,
      appropriateness_to_preceding: 0.8,
      link_word_used: true,
    });
    assert.deepEqual(r, { label: '인과', appropriate: false, hint: 'two_option' });
  });

  test('VALID_LABELS에 없는 label → null (LLM 오라벨 방어)', () => {
    const r = recognizeArgumentMethod({
      phase: 'body', paragraph_idx: 0,
      topic_sentence_present: true,
      argument_method_identifiable: true,
      argument_method_label: '통계',
      appropriateness_to_thesis: 0.9,
      appropriateness_to_preceding: 0.8,
      link_word_used: true,
    });
    assert.equal(r, null);
  });
});
