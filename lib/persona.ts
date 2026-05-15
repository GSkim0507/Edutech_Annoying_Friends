// Re-export shim. 실제 구현은 lib/persona/* 에 있다.
// 신규 코드는 분할된 경로를 직접 import 하되, 기존 import는 호환 유지.
export {
  buildSystemPrompt,
  type PersonaContext,
} from './persona/system_prompt';

export {
  buildClosurePrompt,
} from './persona/closure_prompt';
