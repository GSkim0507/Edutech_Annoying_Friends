import type { RecognizedArgument } from '../argument_method_recognizer';

export function buildArgumentHintLine(rec: RecognizedArgument | null): string {
  if (!rec) return '';
  if (rec.hint === 'reinforce') {
    return `\n## 논증 방법 인지 (단순 인정)
학생이 이 문단에서 **${rec.label}** 방법을 적절히 사용했다.
친구 어투로 그 방법을 한 번 명명하며 인정해라. 예: "오, 사례를 가져왔네? 이런 게 '${rec.label}'이야." 또는 "${rec.label} 썼구나?".
새로운 도전·반박은 이번 응답에서는 자제. 이미 잘 한 부분의 인정 + 다음 단계 권유 정도면 충분.`;
  }
  return `\n## 논증 방법 인지 (보완 + 대안 추가)
학생이 이 문단에서 **${rec.label}** 방법을 시도했으나 주장과의 정합성이 약하다.
"방식을 갈아치우라"는 인상이 들지 않게 *두 가지 길*을 함께 제시해라:
1) 지금 쓴 **${rec.label}**을 보완하는 길 (예: 사례를 더 구체적으로 / 까닭을 더 또렷이)
2) 다른 방법을 *추가*하는 길 (부연·예증·비유·방법 제시·인과 중 학생 글에 어울리는 1개)
어느 쪽이 좋겠냐고 친구 어투로 되묻는다. 정답을 주지 마라.`;
}
