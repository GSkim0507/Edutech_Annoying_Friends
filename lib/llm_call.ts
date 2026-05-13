// LLM 호출 wrapper — 5xx/transient 에러 자동 재시도 (exponential backoff).
//
// 사용처:
//  - turn route (evaluateDraft, callClaude)
//  - closure route (callClaude)
//  - 신규 LLM 호출 전반
//
// 일반적인 user error(401/400 등)는 재시도 안 함 — 빠르게 실패.

import { callClaude } from './claude';

interface RetryOptions {
  maxRetries?: number; // 기본 2 (총 3회 시도)
  baseDelayMs?: number; // 기본 1000 (1s → 2s → 4s ...)
  /** 추가로 재시도할 패턴 — message regex. 기본은 5xx/transient. */
  retryPattern?: RegExp;
}

const DEFAULT_RETRY_PATTERN =
  /5\d\d|internal server error|overloaded|timeout|network|fetch failed|econnreset|enotfound|enetunreach/i;

/**
 * callClaude를 재시도와 함께 호출. transient 5xx는 자동 재시도, 그 외는 즉시 throw.
 */
export async function callClaudeWithRetry(
  args: Parameters<typeof callClaude>[0],
  opts: RetryOptions = {}
): Promise<string> {
  const maxRetries = opts.maxRetries ?? 2;
  const baseDelay = opts.baseDelayMs ?? 1000;
  const retryPattern = opts.retryPattern ?? DEFAULT_RETRY_PATTERN;

  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await callClaude(args);
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = retryPattern.test(msg);
      if (!isTransient || attempt === maxRetries) {
        throw err;
      }
      const delay = baseDelay * Math.pow(2, attempt);
      // 로그 — 추적용 (request_id가 있으면 message에 포함됨)
      console.warn(
        `[llm_call] transient error on attempt ${attempt + 1}, retrying in ${delay}ms: ${msg.slice(0, 200)}`
      );
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}
