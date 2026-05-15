import type { BodyCurriculumSignals, CurriculumSignals } from './types';

export type ArgumentMethodLabel = '부연' | '예증' | '비유' | '방법 제시' | '인과';

export interface RecognizedArgument {
  label: ArgumentMethodLabel;
  /** appropriateness_to_thesis ≥ 0.7 이면 true */
  appropriate: boolean;
  /** 친구가 발화할 두 분기: 'reinforce' = 단순 인정 / 'two_option' = 현재 보완 + 대안 추가 */
  hint: 'reinforce' | 'two_option';
}

const VALID_LABELS: readonly ArgumentMethodLabel[] = [
  '부연', '예증', '비유', '방법 제시', '인과',
];

export function recognizeArgumentMethod(
  cur: CurriculumSignals | null
): RecognizedArgument | null {
  if (!cur || cur.phase !== 'body') return null;
  const body = cur as BodyCurriculumSignals;
  if (!body.argument_method_identifiable) return null;
  const label = body.argument_method_label;
  if (!label || !VALID_LABELS.includes(label as ArgumentMethodLabel)) return null;
  const appropriate = body.appropriateness_to_thesis >= 0.7;
  return {
    label: label as ArgumentMethodLabel,
    appropriate,
    hint: appropriate ? 'reinforce' : 'two_option',
  };
}
