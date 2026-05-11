# v3 마이그레이션 운영 메모

본 메모는 `feat/v3-db-foundation` 브랜치(Plan A)에서 만든 v3 DB 토대를 실 운영 DB에 적용할 때의 순서·주의사항을 기록한다.

## 사전 점검

1. **운영 DB이면 백업 먼저.** Turso는 `turso db shell <name> ".backup local.db"` 또는 dump 명령으로 백업 가능.
2. 기존 v2 운영 데이터를 JSON으로 export한 파일을 모아둔다 (이미 운영 중인 `GET /api/sessions/[id]/export` endpoint 활용).
3. `tests/fixtures/v2-sample.json`이 본인 운영 데이터 한 건과 형식이 일치하는지 확인.

## 실행 순서

### 1. 개발 DB부터

```bash
npm test                          # Plan A 테스트 전부 PASS 확인
npm run db:migrate-v3             # v2 DROP + v3 CREATE
```

### 2. 회원 마스터 시드 (선택)

학기 명단을 미리 등록해두면 이후 임포트가 깔끔하다. 직접 INSERT하거나 Plan B 이후의 admin UI로 추가.

```sql
-- 예: 박재현 (6학년)
INSERT INTO members(member_id, real_name, grade, status, created_at)
VALUES ('20260001', '박재현', 6, 'active', datetime('now'));
```

`member_id`는 `YYYY` + 4자리. 자동 시퀀스는 `lib/queries_v3.ts`의 `nextMemberId()` 함수가 처리.

### 3. v2 JSON 일괄 임포트

각 세션 JSON마다 owner를 명시해야 한다 (closure가 `member_id` NOT NULL 요구).

```bash
# 한 건 임포트
npm run db:import-v2-json -- tests/fixtures/v2-sample.json 20260001

# 여러 건 (member 매핑 파일이 있다고 가정)
# Plan B 이후의 admin UI 사용 권장
```

### 4. 검증

```bash
# 임포트 결과 확인
sqlite3 db.sqlite "SELECT id, mode, team_kind, status FROM work_session"
sqlite3 db.sqlite "SELECT COUNT(*) FROM slot WHERE owner_member_id IS NOT NULL"
sqlite3 db.sqlite "SELECT scope, COUNT(*) FROM closure GROUP BY scope"
```

## 알려진 제약

- **closure는 member_id 필수**: scope='individual' / 'team_per_member' 둘 다 CHECK 제약 적용. 익명 임포트 불가.
- **API 라우트 일시 비호환**: `app/api/sessions/*`는 v2 테이블을 참조하므로 마이그레이션 직후 런타임 실패. Plan B(API 마이그레이션)에서 해소.
- **v2 JSON에 없는 정보**: `team_members`, `slots`, `closures` 배열은 자동으로 mode='full', team_kind='solo', single closure로 변환.
- **타이머 데이터 없음**: v2에는 타이머가 없으므로 `slot.time_used_sec`, `overrun_sec`는 NULL로 들어감.

## 롤백

스키마 롤백:
1. 백업된 v2 DB로 복원
2. 또는 `git checkout main`(또는 v2 마지막 commit) 후 `npm run db:migrate-v2`

## 다음 단계 (Plan B+)

- Plan B: API 라우트 v3 surface 전환 (lib/queries.ts → lib/queries_v3.ts)
- Plan C: 학생 앱 모드/팀 UX (lobby 재설계)
- Plan D: 타이머 + 슬롯 진입 확인 UX
- Plan E: Admin JSON 임포트 매칭 화면
- Plan F: 주차별 대시보드
- Plan G: Admin Danger Zone (kks0507 비밀번호)
