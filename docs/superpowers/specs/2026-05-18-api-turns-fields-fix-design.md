# API turns enrichment fix — Design

**Date:** 2026-05-18
**Status:** Approved (awaiting plan)
**Related:** `docs/superpowers/specs/2026-05-15-pedagogy-enhancement-design.md`, `qa/QA-QC-REPORT-DIAGNOSTIC-KIM.html`

## 배경

Pedagogy Enhancement(2026-05-15)로 `/result/[sessionId]`에 두 신규 카드를 추가했다:

- **📝 내가 쓴 글쓰기 방법** — 본론 문단별 `argument_method_label` 표시 (`ArgumentMethodCard`)
- **💬 친구가 짚어준 부분** — `weakest_violation_label` 페어링으로 짚음↔대응 추적 (`RebuttalChainCard`)

운영 DB 상 두 컬럼은 96% / 77% 비율로 채워져 있고, 같은 데이터를 사용하는 `/admin/sessions/[id]/report`는 정상 표시된다. 그러나 `/result/[sessionId]`·`/result/[sessionId]/details`에서는 카드가 각각 "분류 불가" / hidden 상태로 노출되어, 학생·관리자 입장에서 데이터가 비어 있는 것처럼 느껴졌다.

원인을 추적한 결과 — `/api/sessions/[id]/route.ts:73-92`의 turns 매핑이 두 컬럼 (`curriculum_signals_json`, `weakest_violation_label`)을 응답에서 빠뜨리는 직렬화 누락. 같은 응답의 `calibrations` 배열(라인 95-113)에는 두 필드가 이미 포함되어 있어, 데이터 자체는 클라이언트 코앞까지 도달하지만 `/result` 페이지가 잘못된 위치(`data.turns`)를 본다.

진단 근거: `qa/QA-QC-REPORT-DIAGNOSTIC-KIM.html` (김경수 세션 `i6O_WTwJbnUT` 기반 스크린샷 5장 + DOM 텍스트 비교).

## 목표

`/result/[sessionId]`와 `/result/[sessionId]/details`가 운영 DB에 이미 존재하는 두 컬럼을 정상 소비하도록 API 응답을 보강한다.

## 비목표

- 카드 텍스트의 내러티브 보강 ("어떻게 사용했는지" 인용·LLM 한 줄 추가) — 별도 design 사이클.
- closure의 `learner_summary` / `parent_summary` 일괄 backfill — 별도.
- v2-shape 응답 구조를 v3 표현으로 정리하는 리팩터링 — 별도.
- 클라이언트(`/result`·`/details`) 코드 변경 — 이번 사이클에서는 불변.

## 변경 범위

| 종류 | 경로 | 내용 |
|---|---|---|
| 수정 | `app/api/sessions/[id]/route.ts:73-92` | turns 매핑에 `curriculum_signals_json`, `weakest_violation_label` 추가. 위 매핑 블록 직전에 한 줄 주석으로 calibrations와의 의도된 중복을 명시. |
| 수정 (필요 시) | `lib/types.ts` `TurnRow` | 두 필드가 optional로 빠져 있으면 추가. 이미 있으면 무변경. |
| 신규 | `tests/api_sessions_turns_fields.test.mjs` | route 핸들러 직접 호출 회귀 테스트. |
| 검증 산출물 (plan에서 실행) | `qa/screenshots-kim-after/` | 동일 진단 크롤러 재실행, before/after 비교 스크린샷. |

`/result`·`/details` 페이지의 기존 캐스팅 코드(`(t as unknown as { curriculum_signals_json?: string \| null })`)는 그대로 유지한다 — 이번 사이클에서 타입 좁히기는 비목표.

## 데이터 흐름

**변경 전:**
```
DB.turn.curriculum_signals_json  ──┐
                                   ├─ /api/sessions/[id] turns map ──→ X (drop)
DB.turn.weakest_violation_label  ──┘                                    ↓
                                                          /result page reads undefined
                                                              → "분류 불가" / hidden
```

**변경 후:**
```
DB.turn.curriculum_signals_json  ──┐
                                   ├─ /api/sessions/[id] turns map ──→ pass through
DB.turn.weakest_violation_label  ──┘                                    ↓
                                                          /result page reads value
                                                              → 인과/부연/인과 + 반박 카드 표시
```

## 호환성·리스크

- **응답 형태**: 두 필드 추가만 (제거·이름 변경 없음). v2-shaped 응답을 기대하는 기존 import 경로는 추가 필드를 무시한다.
- **`calibrations`와의 중복**: 동일 row에서 같은 두 필드가 `turns`·`calibrations` 양쪽에 노출된다. 데이터 무결성·페이로드 크기 모두 무영향(같은 row, 같은 값). route 안에 의도를 명시하는 주석 한 줄로 후임 혼동을 차단한다.
- **성능**: 동일 row에서 fetched된 필드를 한 번 더 매핑할 뿐. 측정 가능한 영향 없음.
- **타입 안정성**: `TurnRow`에 두 필드가 optional로 존재하지 않으면 추가 (간단한 추가). 클라이언트 캐스팅은 유지.

## 테스트 전략

**필수**

1. `tests/api_sessions_turns_fields.test.mjs` — 신규 회귀 테스트
   - given: 본론 페이즈 assistant 턴에 `curriculum_signals_json`·`weakest_violation_label`이 채워진 픽스처 세션 1건이 DB에 존재. (fixture 구성 방식은 plan에서 결정 — 기존 import 경로 재사용 또는 SQL 직접 삽입)
   - when: route 핸들러 (`GET` 함수)를 직접 import해 `Request` 객체로 호출
   - then: response JSON의 `turns` 중 `phase==='body' && role==='assistant' && triggered_by==='submit'` 항목들이 두 필드 키를 보유하고 값이 DB와 일치
2. `npm test` — 기존 44개 회귀 무파괴 확인.

**선택 (plan 단계 검증 step)**

3. `qa/scripts/diagnostic-crawl-kim.mjs` 재실행 → `qa/screenshots-kim-after/` 산출. 카드 텍스트가 `1문단 · 인과 / 2문단 · 부연 / 3문단 · 인과`로 바뀌고 RebuttalChainCard가 표시되는지 시각 확인.

## 검증 기준 (Definition of Done)

- 신규 회귀 테스트가 PASS.
- 기존 44개 회귀가 모두 PASS.
- 김경수 세션 (`i6O_WTwJbnUT`)을 `/result`로 열었을 때 `📝 내가 쓴 글쓰기 방법` 카드에 "분류 불가"가 사라지고 실제 라벨(인과/부연/인과)이 표시된다.
- 같은 세션의 `💬 친구가 짚어준 부분` 카드가 표시되고, 페어링 결과 2개 항목이 나온다.
- `/admin/sessions/[id]/report` 표시는 변경 전후 동일 (회귀 없음).
