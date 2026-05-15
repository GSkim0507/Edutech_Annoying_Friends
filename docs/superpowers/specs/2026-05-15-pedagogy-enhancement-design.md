# Pedagogy Enhancement — 시스템 설계 명세서

- **작성일**: 2026-05-15
- **상태**: Draft for review
- **선행 버전**: v3.0 (`2026-05-11-annoying-classmate-v3-design.md`)
- **범위**: 학생 글쓰기 페이지 · 결과 페이지 · 관리자 페이지 · 백엔드 데이터 모델
- **설계 원칙**: 기존 v3 모델·UI 톤을 보존하고 *추가*만 한다. 게임화 어휘는 사용하지 않으며 학습체 어휘를 유지한다.

---

## 0. 무엇을 강화하는가 (요구사항 → 매핑)

| 강화 주제 | 구현 방식 |
|---|---|
| **(A1) 논증 방식 실시간 인지 피드백** | 본론 평가 turn에서 친구가 "예증 썼구나" 식으로 명명. 적합 시 인정, 부적합 시 *현재 방식 보완 + 대안 추가* two-option. |
| **(A2) 메타인지 회고 — 결과 페이지** | 기존 `/result/[sessionId]` 위에 두 카드 추가: "내가 쓴 글쓰기 방법" / "친구가 짚어준 부분 · 내가 다듬은 것". |
| **(A3) 반박–재반박 추적** | `turn.responds_to_turn_id` 한 컬럼 추가. 학생 turn이 직전 assistant challenge에 응답할 때 자동 링크. Toulmin 명명은 도입하지 않는다. |
| **(B1) 자세한 분석 라우트** | `/result/[sessionId]/details` — 관리자 진입 시 추가 정보. admin 회원 상세에서 버튼으로 진입. |
| **(B2) 보호자·교사용 A4 리포트** | HTML 템플릿(틀 고정) + 데이터 슬롯. closure 시점에 학습 요약·보호자 단락 LLM 1회 생성·저장. admin이 회원 상세 → "보고서 PDF 다운로드" 버튼으로 발급. 세션 단위만(누적은 별도 사이클). |

---

## 1. UX 라이팅 헌법 (이 사이클부터 강제)

- 결과 페이지·리포트의 *내레이션 카피*는 차분한 학습체. 게임화 어휘("무기/도전/응수/인장" 등) 금지.
- 친구 페르소나의 *채팅 발화*는 기존대로 까칠한 반말 유지 (이 사이클에서 변경 없음).
- 리포트는 자연어 80% · 수치 20%. 또래/과거자기 **비교 일체 금지**.
- 점수 라벨·헌법 조항 번호·신호 필드명은 학생·보호자·교사 화면에 노출하지 않는다 (`lib/persona.ts` 기존 룰 확장 적용).

---

## 2. 데이터 모델 변경 (최소)

### 2.1 스키마 변경 1건

```sql
-- 마이그레이션: turn에 응답 페어링 컬럼
ALTER TABLE turn ADD COLUMN responds_to_turn_id INTEGER NULL REFERENCES turn(id);
CREATE INDEX idx_turn_responds_to ON turn(responds_to_turn_id);
```

**의미**: 학생 turn 중 직전 assistant challenge에 대한 응답인 경우 그 assistant turn의 id를 가리킨다. 대상 분류:
- 학생이 같은 슬롯의 직전 assistant turn(가장 가까운 `role='assistant'`) 다음에 submit/help를 트리거하면 자동 링크.
- 학생이 첫 글을 쓰는 경우(직전 assistant turn 없음)는 NULL.

이 컬럼이 있으면 `/details` 라우트와 리포트의 "친구 짚음 → 학생 대응" 표가 단순 SQL 조인으로 구성된다.

### 2.2 closure.rationale_json 확장 (스키마 변경 없음)

기존 JSON에 두 자연어 단락 추가:

```jsonc
{
  "structure_assessment": { ... },           // 기존
  "content_assessment":   { ... },           // 기존
  "feedback_acceptance":  { ... },           // 기존
  "persuasion_hook":      "...",             // 기존
  "reasoning":            "...",             // 기존
  "learner_summary":      "(신규) 학생용 학습 요약 자연어 한 단락 (3-5문장)",
  "parent_summary":       "(신규) 보호자께 자연어 한 단락 (2-3문장)"
}
```

closure 시점에 LLM이 함께 산출. 리포트 다운로드 시 LLM 재호출 없음.

### 2.3 신규 신호 없음

논증 방법 인지 분기는 기존 `BodyCurriculumSignals.argument_method_label` + `argument_method_identifiable` + `appropriateness_to_thesis`만 사용한다. 신규 LLM 신호 추가 없음.

---

## 3. 모듈 변경

### 3.1 신규 파일

| 경로 | 역할 |
|---|---|
| `lib/argument_method_recognizer.ts` | body curriculum signal → `{ label, appropriate, hint }` 도출. calibrator는 호출만. |
| `lib/persona/system_prompt.ts` | 기존 `lib/persona.ts`의 `buildSystemPrompt` 분리. |
| `lib/persona/closure_prompt.ts` | 기존 `buildClosurePrompt` 분리 + `learner_summary`/`parent_summary` 산출 지시 추가. |
| `lib/persona/argument_hints.ts` | 친구가 발화할 인정/two-option 멘트 *지시 라인*만 빌드 (실제 문장은 LLM이 생성). |
| `lib/reports/template.tsx` | A4 1-2장 HTML 템플릿 (인쇄용 CSS). 서버 컴포넌트. |
| `lib/reports/aggregator.ts` | 세션 한 건의 데이터를 리포트 슬롯 구조로 모은다 (DB 쿼리 + 형식화). LLM 호출 없음. |
| `app/result/[sessionId]/details/page.tsx` | 관리자 진입용 상세 분석 페이지. admin 게이트. |
| `app/admin/sessions/[id]/report/page.tsx` | 인쇄용 A4 리포트 페이지. `window.print()` 트리거 버튼 + PDF 저장 안내. admin 게이트. |

### 3.2 변경 파일

| 경로 | 변경 |
|---|---|
| `lib/persona.ts` | 분리 후 re-export shim만 남김(호환). 신규 코드는 분할된 파일을 직접 import. |
| `lib/calibrator.ts` | `CalibrationOutput`에 `recognizedArgumentMethod?: { label: string; appropriate: boolean; hint: 'reinforce' \| 'two_option' }` 한 필드 추가. 본론 페이즈에서만 채워짐. |
| `app/api/sessions/[id]/turn/route.ts` | 호출 시 `argumentMethodRecognizer`를 거쳐 `persona`에 `argumentMethodHint` 한 줄 전달. 새 turn 저장 시 `responds_to_turn_id` 자동 추론. |
| `app/api/sessions/[id]/closure/route.ts` | closure LLM 응답에서 `learner_summary`/`parent_summary` 파싱 후 `rationale_json`에 함께 저장. |
| `lib/closure.ts` | 신규 두 자연어 필드 파싱 추가. 누락 시 빈 문자열로 폴백 (리포트 측에서 graceful degrade). |
| `app/result/[sessionId]/page.tsx` | 두 신규 카드 + "자세한 분석" 진입 카드 삽입. 기존 섹션 변경 없음. |
| `app/admin/members/[memberId]/page.tsx` | 세션 항목 옆에 "상세 분석" / "보고서 PDF" 두 버튼 추가. |
| `data/schema.sql` | `ALTER TABLE turn` 미러링. 신규 환경에는 `CREATE TABLE`에 컬럼 포함. |
| `scripts/db-migrate-*.mjs` | 신규 마이그레이션 1건 추가. |

### 3.3 모듈 경계 (개발자 관점 D3·D5 반영)

- `lib/argument_method_recognizer.ts`는 *룰 함수*. LLM 호출 안 함. 입력은 `BodyCurriculumSignals`만.
- `lib/persona/argument_hints.ts`는 *지시 라인 빌더*. 출력은 시스템 프롬프트에 끼는 1-3줄 문자열. 실제 발화 문장은 LLM 자유.
- 리포트는 `aggregator`(데이터)와 `template`(표현)을 분리. 둘 다 LLM 호출 없음.
- 결과 페이지의 신규 카드 3개는 각각 독립 컴포넌트(`<ArgumentMethodCard>`, `<RebuttalChainCard>`, `<DetailsEntryCard>`). props만 받는 dumb 컴포넌트.

---

## 4. 핵심 로직

### 4.1 논증 방식 인지 분기 (A1)

```ts
// lib/argument_method_recognizer.ts
export type RecognizedArgument = {
  label: '부연' | '예증' | '비유' | '방법 제시' | '인과';
  appropriate: boolean;
  hint: 'reinforce' | 'two_option';
};

export function recognizeArgumentMethod(
  cur: BodyCurriculumSignals | null
): RecognizedArgument | null {
  if (!cur || cur.phase !== 'body') return null;
  if (!cur.argument_method_identifiable || !cur.argument_method_label) return null;

  const appropriate = cur.appropriateness_to_thesis >= 0.7;
  return {
    label: cur.argument_method_label as RecognizedArgument['label'],
    appropriate,
    hint: appropriate ? 'reinforce' : 'two_option',
  };
}
```

`calibrator`는 이 함수를 호출해 출력에 그대로 실음. 별도 LLM 호출 없음.

### 4.2 persona 지시 라인 (A1)

```ts
// lib/persona/argument_hints.ts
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
```

이 문자열은 `buildSystemPrompt`의 `weakestNote` 뒤에 그대로 이어붙인다.

### 4.3 responds_to_turn_id 자동 추론 (A3)

`POST /api/sessions/[id]/turn` 라우트에서 새 student turn 저장 직전:

```ts
const lastAssistantTurn = await db.execute({
  sql: `SELECT id FROM turn
        WHERE slot_id = ? AND role = 'assistant'
        ORDER BY idx_in_session DESC LIMIT 1`,
  args: [slotId],
});
const respondsToTurnId = lastAssistantTurn.rows[0]?.id ?? null;
// insert student turn with responds_to_turn_id = respondsToTurnId
```

이 컬럼이 있으면 "친구 짚음 ↔ 학생 대응"이 단순 self-join.

**대응 성공/미흡 판정 (휴리스틱)**: 학생 turn의 다음 assistant turn의 `weakest_violation_label`이 직전 assistant turn의 `weakest_violation_label`과 *같으면* "미흡", *바뀌었으면* "받아들임"으로 본다. 별도 LLM 분류 호출 없음. 양쪽 라벨이 모두 NULL인 경우는 "분류 불가"로 두고 카운트에서 제외.

### 4.4 closure LLM 프롬프트 확장 (B2)

`buildClosurePrompt`에 두 필드 산출 지시 추가:

```diff
"rationale": {
  "structure_assessment": { ... },
  "content_assessment":   { ... },
  "feedback_acceptance":  { ... },
  "persuasion_hook":      "...",
+ "learner_summary":      "학생용 학습 요약 3-5문장. 강점·보강점 종합. 학습체. 점수 라벨 노출 금지.",
+ "parent_summary":       "보호자께 드리는 2-3문장. 가정에서의 짧은 대화 제안 1개 포함. 비교/등급 표현 금지.",
  "reasoning":            "..."
}
```

세 closure scope(`individual` / `team_aggregate` / `team_per_member`) 모두에 적용.

### 4.5 결과 페이지 신규 카드 위치 (A2)

기존 `app/result/[sessionId]/page.tsx`의 흐름을 보존하고 다음 위치에 삽입:

| 위치 | 삽입 |
|---|---|
| 3축 평가 카드 *바로 다음* | `<ArgumentMethodCard />` |
| 그 다음 | `<RebuttalChainCard />` |
| "네가 쓴 글" 다음, JSON 다운로드 *바로 앞* | `<DetailsEntryCard />` (→ `/result/[sessionId]/details`) |

기존 섹션의 컬러·테두리·라운드 컨벤션 따른다.

### 4.6 `/result/[sessionId]/details` 페이지 (B1)

- admin 인증 게이트(기존 admin proxy 패턴 따름).
- 표시 내용:
  - 전 슬롯의 turn 시퀀스 (학생↔친구) 시간 순.
  - 각 assistant turn의 `weakest_violation_label`, `tone`, `domain`, `signals_json` 일부.
  - 본론 문단별 `argument_method_label` + `appropriateness_to_thesis`.
  - 응답 페어링(`responds_to_turn_id`) 기반 challenge↔response 표.
- LLM 호출 없음. 모두 기존 데이터의 *표시*.

### 4.7 `/admin/sessions/[id]/report` 페이지 (B2)

- admin 인증 게이트.
- `lib/reports/aggregator.ts`가 세션 한 건을 슬롯 구조로 모은다:
  - 기본 정보(학생·주제·일시·소요시간)
  - 글 본문(서론·본론·결론·제목 commit본)
  - 글쓰기 여정 4지표(총 시간·수정 횟수·도움 요청 수·본론 문단 수)
  - 논증 방법 분포(`argument_method_label` 카운트, 안 쓴 방법 포함)
  - 친구 짚음↔학생 대응 표(`responds_to_turn_id` self-join)
  - closure 3축 + `learner_summary` + `parent_summary` + `persuasion_hook`
- `lib/reports/template.tsx`가 위 슬롯을 A4 1-2장 HTML로 렌더.
- Page 2는 데이터 부족 시 자동 생략. 생략 조건: 본론 문단 ≤ 1 *AND* 도움 요청 = 0 *AND* 친구의 challenge(`responds_to_turn_id` 참조 횟수) = 0 — 세 조건 모두 충족 시 1장으로 마감.
- "🖨 인쇄·PDF로 저장" 버튼 → `window.print()`. 인쇄 CSS는 `@page { size: A4; margin: 18mm; }` + 화면 전용 요소 `display:none`.

---

## 5. 화면별 라이팅 (확정 카피)

### 5.1 결과 페이지 신규 카드

- **헤딩 1**: 📝 내가 쓴 글쓰기 방법
- **본문 1**: "본론에서 이런 논증 방법을 썼어:" + 방법 칩들(1문단 · 예증(사례 들기) 형식, 첫 등장에서만 풀이)
- **하단 1**: "다음번에 써볼 만한 방법:" + 안 쓴 방법 1-2개
- **헤딩 2**: 💬 친구가 짚어준 부분 · 내가 다듬은 것
- **본문 2**: `✓` (받아들임) / `·` (미반영) 표시 + 한 줄 요약
- **하단 2**: "친구가 N번 짚어줬고, 그중 M번을 받아들여서 글이 좋아졌어." (N = 본론 페이즈의 submit assistant turn 중 `weakest_violation_label` 비어있지 않은 것. M = 그중 다음 assistant turn에서 라벨이 변한 횟수. §4.3 기준)
- **헤딩 3**: 🔍 자세한 분석
- **본문 3**: "평가 기준별 세부 내용 보기 · 인쇄용 카드"
- **버튼 3**: "자세히 보기 →"
- **각주 3**: "관리자/교사가 열 경우 추가 정보가 보입니다."

### 5.2 리포트 헤딩

- **Page 1**: 📝 학습 요약 / 📊 평가 영역별 결과 / 📜 학생이 쓴 글
- **Page 2**: 🚶 글쓰기 여정 / 📝 본론에서 쓴 논증 방법 / 💬 AI 친구의 짚음과 학생의 대응 / 🎯 다음 글쓰기 제안 / 👨‍👩‍👧 보호자께

라이팅 톤은 §1 헌법 그대로.

---

## 6. 발급·인증 흐름

- 학생: 글 종료 시 자동으로 `/result/[sessionId]`에 도달. 신규 카드 3개를 본다. "자세히 보기 →"는 **학생에게도 노출**하되, 진입 시 관리자 로그인 필요.
- 관리자: `/admin/members/[memberId]`에서 세션 행마다 *상세 분석* / *보고서 PDF* 버튼을 본다.
  - *상세 분석* → `/result/[sessionId]/details`
  - *보고서 PDF* → `/admin/sessions/[id]/report` 새 탭 열림 + 자동 인쇄 다이얼로그
- 외부 공유: 관리자가 PDF로 저장한 뒤 수동 전달(이번 사이클 범위).

---

## 7. 테스트

- 단위
  - `recognizeArgumentMethod`: 5개 분기(label×appropriate) 매핑 정확성, null 입력 처리.
  - `buildArgumentHintLine`: reinforce/two_option 두 변형이 키워드("인정 + 다음 단계 권유" / "두 가지 길")를 포함하는지.
  - `closure.ts` 파서: `learner_summary` / `parent_summary` 누락 시 빈 문자열 폴백.
  - `aggregator`: 본론 문단 0개·도움 0회 등 엣지 데이터에서 슬롯 구조가 깨지지 않는지.
- 통합
  - `/api/sessions/[id]/turn` 본론 submit 한 번에 `responds_to_turn_id`가 직전 assistant turn을 정확히 가리키는지.
  - closure 라우트가 두 신규 필드를 저장하는지.
  - `/admin/sessions/[id]/report` 인쇄 시 `@page` CSS가 적용되는지(시각 점검).
- 회귀
  - 기존 `/result/[sessionId]` 페이지 레이아웃·접근성·테마(amber 계열) 변경 없음을 시각·DOM diff로 확인.

---

## 8. 마이그레이션·배포

1. `data/schema.sql` 수정(신규 컬럼) + `scripts/db-migrate-2026-05-15-responds-to.mjs` 작성.
2. 기존 turn 행은 `responds_to_turn_id = NULL`. 백필 없음(이전 세션의 인과는 추정에 불과).
3. 신규 모듈 단위 테스트 통과 후 결과 페이지·closure·admin 버튼 순차 머지.
4. 첫 사용 세션에서 closure가 두 자연어 필드를 채우는지 수동 1회 확인.

---

## 9. 범위 외 (Out of Scope)

- 학생 self-signup/login, 권한 분리(super/admin/teacher) — `future-improvements.md` A 항목.
- 주간·학기 누적 리포트 — `future-improvements.md` E-3.
- Toulmin 모델(claim/data/warrant/backing/qualifier/rebuttal) 명명 노출. 내부 분류로도 사용하지 않는다.
- 또래/과거자기 비교 지표.
- 학부모 직접 로그인 / 이메일 자동 전송.

---

## 10. 합의된 결정 사항 (기록)

| Q | 결정 |
|---|---|
| Q1 — 부적합 시 멘트 | 현재 방식 보완 + 대안 추가 *two-option* 멘트 |
| Q2 — 결과 페이지 구성 | 학생 메인 + `/details` 별도 라우트(admin 진입) |
| Q3 — 반박–재반박 모델 | `turn.responds_to_turn_id` 컬럼 + 내부 분류만 |
| Q4 — 리포트 인증/배포 | admin이 PDF 다운받아 수동 전달 |
| Q5 — 이번 사이클 범위 | Phase A + Phase B 모두 |
| Q6 — closure 자연어 단락 시점 | closure 호출 시 LLM 1회 생성, DB 저장 |
| Q7 — 리포트 발급 위치 | admin → 회원 상세 → "보고서 PDF" 버튼 |
| Q8 — 누적 리포트 | 이번 사이클 제외 |
