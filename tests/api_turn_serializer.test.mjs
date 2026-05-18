import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mapTurnRowForApi } from '../lib/serializers/turn_for_api.ts';

describe('mapTurnRowForApi', () => {
  test('body assistant turn — curriculum_signals_json과 weakest_violation_label 두 필드를 보존한다', () => {
    const row = {
      id: 100,
      slot_id: 17,
      idx_in_session: 3,
      role: 'assistant',
      content: 'feedback text',
      triggered_by: 'submit',
      help_domain: null,
      related_draft_id: 15,
      signals_json: '{"claim_clarity":0.8}',
      curriculum_signals_json: '{"phase":"body","argument_method_label":"인과","argument_method_identifiable":true}',
      weakest_violation_label: '연결어 사용',
      tone: 'less-annoying',
      domain: 'writing',
      timestamp: '2026-05-13T06:28:00Z',
    };
    const slotMeta = new Map([[17, { phase: 'body', paragraph_idx: 0 }]]);
    const out = mapTurnRowForApi(row, slotMeta, 'sess-A');

    assert.equal(out.curriculum_signals_json, row.curriculum_signals_json);
    assert.equal(out.weakest_violation_label, '연결어 사용');
    assert.equal(out.phase, 'body');
    assert.equal(out.paragraph_idx, 0);
    assert.equal(out.role, 'assistant');
    assert.equal(out.triggered_by, 'submit');
    assert.equal(out.calibration_id, 100); // assistant + signals_json present → turn.id
    assert.equal(out.session_id, 'sess-A');
    assert.equal(out.idx, 3);
  });

  test('NULL 값도 그대로 직렬화한다 (위반 없는 정상 케이스)', () => {
    const row = {
      id: 101,
      slot_id: 18,
      idx_in_session: 7,
      role: 'assistant',
      content: 'feedback',
      triggered_by: 'submit',
      help_domain: null,
      related_draft_id: 16,
      signals_json: '{}',
      curriculum_signals_json: null,
      weakest_violation_label: null,
      tone: 'annoying',
      domain: 'idea',
      timestamp: '2026-05-13T06:30:00Z',
    };
    const slotMeta = new Map([[18, { phase: 'body', paragraph_idx: 2 }]]);
    const out = mapTurnRowForApi(row, slotMeta, 'sess-A');

    assert.equal(out.curriculum_signals_json, null);
    assert.equal(out.weakest_violation_label, null);
    assert.equal(out.phase, 'body');
    assert.equal(out.paragraph_idx, 2);
  });

  test('student turn — signals_json 없을 때 calibration_id가 null이다', () => {
    const row = {
      id: 99,
      slot_id: 17,
      idx_in_session: 2,
      role: 'student',
      content: 'student text',
      triggered_by: 'submit',
      help_domain: null,
      related_draft_id: null,
      signals_json: null,
      curriculum_signals_json: null,
      weakest_violation_label: null,
      tone: null,
      domain: null,
      timestamp: '2026-05-13T06:27:00Z',
    };
    const slotMeta = new Map([[17, { phase: 'body', paragraph_idx: 0 }]]);
    const out = mapTurnRowForApi(row, slotMeta, 'sess-A');

    assert.equal(out.calibration_id, null);
    assert.equal(out.role, 'student');
  });
});
