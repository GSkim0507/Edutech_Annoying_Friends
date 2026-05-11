# The Annoying Friend — 운영 정책서

본 문서는 2026-05-10 시점에 구현된 시스템의 동작 기준과 운영 원칙을 기술한다.
목적은 (1) 신규 인계 시 의사결정 기준 제공, (2) 향후 변경 제안 시 비교 기준 제공, (3) 연구자·관리자가 데이터를 해석할 때 메타데이터 역할.

---

## 1. 시스템 개요

| 항목 | 내용 |
|---|---|
| 제품명 | The Annoying Friend (학생 화면) / EduTech_Classmates (코드베이스) |
| 대상 사용자 | 한국 초등학교 4–6학년 (주장 글쓰기 학습 대상) |
| 핵심 패러다임 | Learning Companion (Chan & Baskin, 1988) — 답을 주는 교사가 아닌, 학생을 라이벌로 보는 또래 |
| 학습 목표 | 2022 개정 국어과 교육과정 + 5·6학년 국정교과서 5개 평가요소 기준의 주장글 작성 |
| 핵심 차별화 | "잘 쓰면 친구가 약 올라하고(annoying), 못 쓰면 잘난 척(less-annoying)" 이중 페르소나 |
| 핵심 risk | Cognitive offloading (Risko & Gilbert, 2016) — 학생이 친구에게 답을 받아 베끼는 행위. 모든 정책은 이 risk를 막기 위해 설계됨. |

---

## 2. 데이터 아키텍처

### 2.1 테이블 (data/schema.sql)

```
sessions                      세션 메타 (학생 별명, 학년, 주제, 현재 phase, 상태)
draft_revisions               모든 글쓰기 스냅샷 (autosave + commit + regress)
turns                         학생-AI 대화 턴 (role, trigger, paragraph_idx, calibration FK)
phase_paragraph_commits       페이즈/문단별 commit 상태 (회귀 시 row 삭제)
calibrations                  제출/도움 시점 평가 (signals + curriculum signals + tone/domain 결정)
closures                      세션당 1회 — 3축 평가 + persuasion 훅
```

### 2.2 FK / 삭제 정책

- 모든 자식 테이블은 `session_id` FK + `ON DELETE CASCADE`
- `turns.related_draft_id`, `turns.calibration_id`, `phase_paragraph_commits.committed_draft_id`, `calibrations.draft_id` 는 **non-cascade FK** → 세션 일괄 삭제 시 자식 → 부모 순서 준수 (`scripts/db-prune-sessions.mjs` 참고)
- **`db-prune-sessions.mjs` 삭제 순서**: `turns → calibrations → phase_paragraph_commits → closures → draft_revisions → sessions` (FK 의존 역순). 트랜잭션으로 감싸지 않으므로 중간 실패 시 부분 삭제 상태 가능 — `--apply` 전 반드시 백업 권장.

### 2.2-A 알려진 schema 보강 필요 항목 (2026-05-11 추가)

현재 `data/schema.sql`은 다음 무결성 제약을 SQL 레벨에서 강제하지 않음. 응용 레이어 검증에 의존 중이므로 향후 마이그레이션에서 보강 권장:

- **enum CHECK 제약 부재**: `sessions.status` (`active|completed|abandoned`), `sessions.current_phase` (`intro|body|conclusion|title|done`), `draft_revisions.source` (`student_write|student_revise|committed|regress_uncommit`), `turns.tone`/`calibrations.next_tone` (`annoying|less-annoying`), `turns.domain`/`calibrations.next_domain` (`idea|writing`), `calibrations.trigger` (`submit|help`)
- **paragraph_idx 범위 제약 부재**: 본론 0..4 강제 CHECK 없음 (응용 레이어에서 검증 — `app/api/sessions/[id]/draft/route.ts`)
- **non-cascade FK의 명시적 동작**: `ON DELETE` 절 미기재로 SQLite 기본값(NO ACTION)에 의존 — 명시적 `ON DELETE RESTRICT` 권장

### 2.3 데이터 보존 / 익명화

- 학생 이름 대신 **별명(persona_name)** 만 수집
- API 키는 서버 환경변수 (`ANTHROPIC_API_KEY`)로 fallback, 클라이언트 입력은 sessionStorage에만 캐시 (DB 미저장)
- 모든 글·대화·평가 row는 연구 자료로 보존 (별도 만료 정책 없음)

---

## 3. 학습 플로우

### 3.1 페이즈 (Phase)

순차: `intro → body → conclusion → title → done`

| Phase | 의미 | UI |
|---|---|---|
| intro | 서론 1문단 | 단일 textarea |
| body | 본론 1~5문단 (정석 3문단) | 문단별 list, 문단마다 [🤝 같이 고민] [🎯 친구 설득] 버튼 |
| conclusion | 결론 1문단 | 단일 textarea |
| title | 제목 1줄 (10~25자) | input |
| done | 완료 | result 페이지로 redirect |

### 3.2 회귀 (Regression)

- 학생은 **이미 commit한 페이즈**로 자유롭게 돌아갈 수 있음 (페이즈 인디케이터 클릭 → 회귀 dialog)
- 회귀 시 `phase_paragraph_commits` row 삭제 + `draft_revisions`에 `source='regress_uncommit'` 새 row 기록 (이력 보존)
- 미진입 페이즈로의 점프는 불가

### 3.3 본론 정책 (2026-05-09 변경)

- **최소 1문단**으로도 commit 가능 — 빈 문단은 자동 skip
- **정석 3문단** — 1문단 commit 시 calibrator composite × 0.85, 2문단 × 0.92, 3문단 이상 ×1.0
- **최대 5문단**

---

## 4. 평가 시스템

### 4.1 신호 분류 (lib/types.ts)

**Signals** (5 평가요소 + 행동 신호, `signals_json`):
1. claim_clarity — 주장의 명료성
2. evidence_appropriateness — 근거의 적절성
3. evidence_relevance — 근거의 관련성
4. expression_appropriateness — 표현의 적절성
5. structural_coherence — 구조적 일관성
+ help_request_count, self_revision_count, response_complexity, lexical_diversity

**CurriculumSignals** (페이즈별 헌법 신호, `curriculum_signals_json`) — **각 신호는 위반 시 severity(0.4–1.0) 가중치를 부여받음** (`lib/calibrator.ts:55-103`):

| Phase | 신호 | severity |
|---|---|---|
| **intro** | thesis_present | **1.0** |
| | thesis_singular | 0.8 |
| | thesis_assertive_form | 0.6 |
| **body** | topic_sentence_present | **1.0** |
| | argument_method_identifiable | 0.9 |
| | appropriateness_to_thesis (< 0.5 시) | `1.0 − 점수` |
| | appropriateness_to_preceding (< 0.5 시) | `1.0 − 점수` |
| | link_word_used | 0.4 |
| **conclusion** | summary_present | 0.9 |
| | summary_concise | 0.5 |
| | punch_line_present | 0.9 |
| | no_new_argument | 0.85 |
| | thesis_recall_clear | 0.7 |
| **title** | title_present | **1.0** |
| | title_concise | 0.5 |
| | title_relevant_to_thesis (< 0.5 시) | `1.0 − 점수` |
| | title_intriguing_or_assertive | 0.6 |

Severity는 weakest 신호 선정에 사용 (가장 큰 severity → "가장 약한 신호"로 라벨링).

### 4.2 calibrate() 결정 로직 (lib/calibrator.ts)

1. composite = 평가요소 평균 × 0.7 + (1 − 헌법위반비율) × 0.3
2. 본론 페이즈는 paragraph 수 페널티 적용 (1=×0.85, 2=×0.92, 3+=×1.0)
3. tone 결정 (우선순위 순):
   - ① composite ≥ 0.65 + 헌법위반 ≤ 1 → **annoying** (학생 잘 씀)
   - ② composite < 0.45 OR 위반 ≥ 3 OR help ≥ 2 → **less-annoying** (학생 못 씀)
   - ③ 자기수정 ≥ 1회 + composite ≥ 0.55 → **annoying** (스스로 다듬는 학생 도전)
   - ④ 그 외 (중간 구간 0.45 ≤ composite < 0.65) → **less-annoying** (디폴트)
4. weakest 영역 판정 (`lib/calibrator.ts:179-190`):
   - 헌법 위반이 있으면 그 중 severity 최댓값을 weakest로 채택
   - 5 평가요소 중 점수 < **0.55** 인 항목이 있고, 그 점수가 헌법 weakest보다 더 낮을 경우(≤ **0.4**) 5 평가요소 weakest로 덮어씀
5. domain 결정 (`lib/calibrator.ts:193-200`):
   - weakest source가 'curriculum' OR 5 평가요소 최저 점수 < 0.5 → **writing**
   - 그 외 → **idea** (5 평가요소 데이터가 없는 fallback도 idea로 수렴)
6. readyForNext: composite ≥ 0.75 + 헌법위반 ≤ 1 → 다음 단계 권유 신호

### 4.2-A LLM 호출 파라미터 (lib/claude.ts, app/api/sessions/[id]/turn|closure/route.ts)

| 호출 지점 | model | maxTokens | temperature | 비고 |
|---|---|---|---|---|
| `evaluateDraft()` (lib/claude.ts:188) | claude-sonnet-4-6 | 800 | **0.2** | 평가 일관성 우선 |
| 친구 발화 (turn route:347) | claude-sonnet-4-6 | 600 | **0.7** | 자연스러운 어조 |
| Closure 1차 (closure route:86, `reinforce=false`) | claude-sonnet-4-6 | 1500 | 0.4 | 균형 |
| Closure retry (closure route, `reinforce=true`) | claude-sonnet-4-6 | 1500 | **0.2** | 강한 형식 지시 + 보수적 |

`evaluateDraft` JSON 파싱 실패 시 빈 scores + null curriculum 반환 (lib/claude.ts:199) — calibrator는 이를 받아 avgEval=0.5 기본값 사용.

### 4.3 게이지 (lib/gauge.ts)

- 누적 가중 평균 (intro 0.15 + body 0.55 + conclusion 0.20 + title 0.10)
- 같은 phase 내 paragraph 점수의 평균을 phase score로
- 진행한 phase의 가중치 합으로 정규화 → conclusion 진입 시 게이지 급락 방지

---

## 5. 페르소나

### 5.1 기본 정체성 (lib/persona.ts)

- **잘난척 까칠한 친구** — 한국어 반말, 또래 어투
- 학생을 **라이벌**로 봄. 답을 주는 교사 아님
- 학생 글을 대신 작성 안 함, 예시 문장 통째 제공 안 함

### 5.2 절대 금지

1. 직접 답·정답·완성문 제공 금지
2. raw 점수·신호 라벨·헌법 조항 그대로 발화 금지 ("5점 만점에 X점", "thesis_singular: false" 등)
3. 일방적 칭찬 금지
4. **학생 수정·재요청을 짜증으로 받지 않기** ("또 봤어?" 류 절대 금지) — 매번 새로 평가

### 5.3 Tone × Domain 4매트릭스

| | idea | writing |
|---|---|---|
| **annoying** | 학생 잘 씀 + 사고 자극 | 학생 잘 씀 + 헌법 약점 도전 |
| **less-annoying** | 학생 못 씀 + 부드러운 사고 자극 | 학생 못 씀 + 헌법 약점 안내 |

### 5.4 Tone 시각화 (FriendFace)

- annoying → V자 눈썹 + 노려보는 눈 + 빨간 볼
- less-annoying → 윙크 + 옆미소 + 핑크 볼

---

## 6. UX 정책

### 6.1 도움 vs 설득 (학생 2-button policy)

| 버튼 | 횟수 | 용도 | 카운터 단위 |
|---|---|---|---|
| 🤝 같이 고민해줘 | **2회 / phase·문단** | 막혔을 때 사고 자극·아이디어 | body는 문단별, 그 외는 phase 단위 |
| 🎯 친구 설득하기 | **무제한** | 평가 받기 + 라이벌 도전 | — |

도움 카드 소진 시 "친구 설득하기로 평가 받아봐!" 안내. 설득은 무제한이지만 perfectionism brake로 ≥3회부터 친구가 "다음으로 가라"고 권유.

**help vs submit 처리 차이** (`app/api/sessions/[id]/turn/route.ts:272-283`):

| trigger | evaluateDraft 호출 | calibrate 호출 | tone/domain 결정 |
|---|---|---|---|
| `submit` | ✅ 실행 (5 평가요소 + 헌법 신호) | ✅ 실행 | 새 calibration 결과로 갱신 |
| `help` | ❌ skip | ❌ skip | **직전 calibration의 tone 유지** + helpDomain → domain 강제 |

→ 도움 요청은 "어조 재평가"가 아니라 "직전 평가 상태에서 도메인만 학생 의도로 전환". help 카운터(2회/단위) 초과 시 429 응답.

### 6.2 readyForNext 권유 메커니즘

- composite ≥ 0.75 → 친구 발화에 "쳇... 됐어. 다음 가서 또 도전해 볼래?" 같은 권유 인젝션
- 사이드바에 "👉 친구가 인정했어! 이제 다음으로 가도 좋아!" 카드 표시
- 다음으로 버튼에 `ready-pulse` 애니메이션
- 강제 아님 — 학생이 더 다듬어도 자유

### 6.3 Perfectionism Brake

- 같은 phase·문단을 ≥3회 평가/도움 요청하면 system prompt에 "이 정도면 충분해. 같은 거 자꾸 다듬는 거 시간 아까워." 인젝션
- 한 곳에 갇혀 글 전체를 끝내지 못하는 것을 방지

### 6.4 Revision 인식 (자기참조 버그 방지 — 2026-05-09 fix)

- turn route에서 student turn INSERT 후 `getAllTurns()`로 다시 읽을 때, **방금 insert된 row를 명시 제외**해야 prior 카운트가 정확
- 첫 제출 → revisionIdx=0 → "이전 버전 비교" 모드 안 켜짐
- 2회차 이상 → previousVersion = 직전 student turn의 글, system prompt에 "[직전 버전 — 비교용]" 섹션 인젝션

### 6.5 Race Condition 방지 (autosave)

- `scheduleAutosave(text, phase, paragraphIdx)` (`app/write/[sessionId]/page.tsx:244`) — phase·idx를 명시 인자로 받아 React state 클로저 캡처 차단
- **debounce 1100ms** (`app/write/[sessionId]/page.tsx:286`) — 본론에서 1문단 입력 후 1100ms 내 3문단으로 이동해도 1문단 저장이 3문단으로 덮어쓰기 안 됨
- 저장 완료 시 "저장됐어! 💾" toast 표시

---

## 7. Closure (글 마무리 평가)

### 7.1 3축 평가 (2026-05-09 도입)

| 축 | 평가 기준 |
|---|---|
| 글 구조 (structure) | 서론 명제, 본론 소주제·논증, 결론 정리, 제목 |
| 아이디어·내용 (content) | 5개 평가요소 종합 |
| 친구 피드백 수용 (feedback_acceptance) | 학생이 친구의 반박/되묻기에 어떻게 응답했는가 |

각 축은 0~100 점수 + 친구 어투 코멘트 + passed/failed 라벨 배열.

### 7.2 Persuasion 훅

- 결과 페이지 **최상단·최하단**에 큰 카드: "결론적으로 나는 네 주장에 N% 확신이 들었어"
- N = persuasion_pct (0~100)
- closure_type:
  - **full** (85~100) — 친구 약오르며 인정
  - **partial** (35~85) — 일부 축 약함
  - **impasse** (0~35) — 핵심 축 다수 약함

### 7.3 안정화 (2026-05-09)

- maxTokens 1500 (기존 800 → 잘림 방지)
- 파서: smart quote 정규화 (U+201C 등), trailing comma 제거, 마지막 `}`까지 잘라 복구 (`lib/closure.ts:42-54`)
- **재시도 정책 (`app/api/sessions/[id]/closure/route.ts:78-100`)**:
  - **JSON 파싱 실패 시**: 1회 retry (`reinforce=true`, 강한 형식 지시 + temperature 0.2)
  - **Anthropic API 호출 자체가 실패한 경우**: retry 없이 즉시 502 반환 (재시도해도 같은 결과로 가정)
- **Fallback closure 기본값** (`lib/closure.ts:106-110`):
  - parse 두 번 다 실패 시 fallback 반환 — 학생이 결과 페이지를 못 보는 상황 방지
  - **closure_type별 기본 persuasion_pct**: `full=95`, `partial=60`, `impasse=15`
  - 통계 분석 시 outlier 식별: `closures.rationale_json.reasoning`에 "fallback" 키워드 포함
- **Idempotent**: 이미 closure가 존재하면 재호출 시 재계산 없이 `reused=true` 응답

---

## 8. 운영 환경

### 8.1 인프라

- 호스팅: Vercel (Fluid Compute, Node.js 24)
- DB: Turso (libSQL, 9GB free tier, AWS ap-northeast-1)
- LLM: Anthropic Claude (`claude-sonnet-4-6` 기본, `lib/claude.ts:30` `DEFAULT_MODEL`)
- 런타임: Next.js 16 App Router (Turbopack)
- 인증 보호 미들웨어: `proxy.ts` — `/admin/*`, `/api/admin/*` 보호. `admin-session` httpOnly 쿠키 값이 `ADMIN_PASSWORD`와 일치할 때만 통과. API 경로 인증 실패 시 401 JSON, UI 경로는 `/admin/login`으로 redirect.

### 8.2 환경 변수 (Vercel Dashboard 등록 필수)

```
TURSO_DATABASE_URL       libsql://… 
TURSO_AUTH_TOKEN         JWT 형식 토큰
ADMIN_PASSWORD           관리자 페이지 비밀번호
ANTHROPIC_API_KEY        클라이언트 입력 없을 때 fallback
```

### 8.3 비용·한도

- Anthropic API: 클라이언트 입력 키 우선 사용. 학생 사용 부담 X (서버 키만 쓸 시 운영자 부담)
- Turso: 일일 row read 1억 / 9GB storage 무료 — 실 사용량은 한 학기 200세션 기준 ~50MB
- Vercel: Hobby plan 무료, 함수 실행 100GB-Hr/월

### 8.4 배포 프로세스

1. `npm run build` 로컬 검증 (TypeScript + Next.js 빌드 통과 필수)
2. `git push` → GitHub
3. Vercel auto-deploy (main branch)
4. env 변수 변경 시 Vercel Dashboard에서 등록 후 **Redeploy 필수** (env는 빌드 시점 주입)

---

## 9. 관리자 / 연구자 도구

### 9.1 관리자 페이지 (`/admin`)

- httpOnly 쿠키 기반 인증 (`/api/admin/login`)
- proxy.ts middleware가 `/admin/*`, `/api/admin/*` 보호
- 로그인 페이지/엔드포인트만 public

### 9.2 데이터 export

| 경로 | 형식 | 용도 |
|---|---|---|
| `/api/sessions/[id]/export` | JSON | 세션 1건 전체 (drafts + turns + calibrations + closure + commits) |
| `/api/admin/export-csv?table=all` | CSV (UTF-8 BOM, Excel 호환) | 모든 세션 요약 (statistics) |
| `/api/admin/export-csv?table=...` | CSV | 단일 테이블 dump (sessions / drafts / turns / calibrations / closures / phase_commits) |

한글 파일명: RFC 5987 (`filename*=UTF-8''…`) + ASCII fallback.

### 9.3 Admin 세션 상세 (`/admin/sessions/[id]`)

- 탭: 타임라인 / drafts / 🔀 변화 비교 (jsdiff char-level) / turns / calibrations / closure / raw JSON
- 학생 글이 어떻게 변해갔는지 디프 시각화 — 연구자 분석용

---

## 10. 보안 / 개인정보

- 학생 이름 미수집 (별명만)
- 학생 글은 익명 별명에 묶여 보존
- API 키는 서버 환경변수로만 fallback, 클라이언트 입력은 sessionStorage에만 캐시 (브라우저 탭 닫으면 소멸)
- ADMIN_PASSWORD는 평문 비교 (httpOnly 쿠키로만 전송) — 강력한 값 사용 권장

---

## 11. 알려진 제약 / 향후 개선

- LLM 평가 분산: 같은 글이라도 temperature 효과로 점수 ±0.05 변동 가능. 분석 시 단일 평가가 아닌 다회 평균 권장
- 글자 수 ≥ 2000자 시 evaluateDraft 응답 시간 ≥ 5s
- closure parse 실패 fallback의 persuasion_pct=60은 통계 분석 시 outlier — `closures.rationale_json.reasoning`에 "fallback" 명시되어 있으니 필터 가능
- 학생이 페이즈 인디케이터를 빠르게 연속 클릭하면 회귀 race 가능 (다이얼로그로 완화되나 완전 차단 아님)
- **schema CHECK 제약 부재**: enum 컬럼이 TEXT로만 정의되어 응용 레이어 검증에 의존 (§2.2-A 참고). 향후 마이그레이션에서 보강 필요
- **트랜잭션 미사용**: `db-prune-sessions.mjs`의 다단계 DELETE가 단일 트랜잭션이 아님 — 중간 실패 시 부분 삭제 상태 가능
- **헌법 신호 severity 가중치 임계값 (0.55, 0.4)** 및 **calibrate 임계값 (0.45, 0.55, 0.65, 0.75)** 모두 휴리스틱 설정값으로 경험적 검증 미완료 — 추가 데이터 누적 후 ROC 분석 권장 (단, 0.45/0.65는 Murray & Arroyo (2002)의 ZPD 조작적 정의[35%/70%]와 구조적으로 동형)

---

## 12. API 계약 (HTTP 응답 코드)

각 엔드포인트의 명시적 에러 코드 (`app/api/sessions/[id]/turn|commit|uncommit|closure/route.ts`):

| 코드 | 의미 | 발생 지점 |
|---|---|---|
| 400 | 입력 검증 실패 | trigger 미지정/오타, helpDomain 누락, phase 오타, paragraphIdx 범위 초과 |
| 401 | 관리자 인증 실패 | `proxy.ts` — `admin-session` 쿠키 미일치 |
| 404 | 세션 미존재 | `getSession()` null |
| 409 | 상태 충돌 | `current_phase='done'` 후 turn 시도, uncommit 대상 row 부재, closure 대상 phase 부적절 |
| 429 | help 카드 초과 | 같은 phase·문단 help ≥ 2 |
| 502 | 외부 LLM 호출 실패 | Anthropic API 장애 (closure는 retry 없이 즉시 502) |

입력 검증 한계:
- `personaName` 길이 제한 미강제 (trim만 수행)
- `grade` 정수 타입 검증 미강제 (4–6 범위 체크만)
- draft `content` 길이 제한 미강제

---

## 변경 이력

| 날짜 | 변경 |
|---|---|
| 2026-05-09 | v2 schema 마이그레이션 (paragraph_idx, content_hash, help_domain) + 도움 카드 2/2 정책 |
| 2026-05-09 | 본론 race condition fix, 본론 최소 1문단 + 페널티, 게이지 누적 가중 평균 |
| 2026-05-09 | closure 3축 + persuasion 훅, JSON RFC 5987, CSV 일괄 export |
| 2026-05-09 | revision 자기참조 버그 fix |
| 2026-05-09 | 별하 심볼 favicon + BrandHeader |
| 2026-05-10 | 본 운영 정책서 작성 |
| 2026-05-11 | 코드 전수감사 후 보강: §2.2 삭제 순서·§2.2-A schema 무결성 항·§4.1 severity 표·§4.2 weakest/domain 결정 상세·§4.2-A LLM 호출 파라미터·§6.1 help vs submit·§6.5 autosave 1100ms (800→1100 사실 정정)·§7.3 fallback 기본값 전체·§12 API 계약 신설 |
