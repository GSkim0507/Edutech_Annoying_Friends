// API 라우트 공통 응답 헬퍼.
//   errorJson('메시지', 409, { extra: 'data' })
//   notFound('Session not found')
//   ok({ id: '...' })
//
// NextResponse.json({ error: ... }, { status: ... }) 패턴 반복 제거 + 일관 형식.

import { NextResponse } from 'next/server';

export function errorJson(
  message: string,
  status = 400,
  extra: Record<string, unknown> = {}
): NextResponse {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export const notFound = (message = 'Not found') => errorJson(message, 404);
export const badRequest = (message = 'Bad request') => errorJson(message, 400);
export const conflict = (message = 'Conflict') => errorJson(message, 409);
export const unauthorized = (message = 'Unauthorized') => errorJson(message, 401);

export function ok<T>(data: T, status = 200): NextResponse {
  return NextResponse.json(data, { status });
}
