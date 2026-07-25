# F-2: 노트 러너 정책 웹 제어 + 야간 스케줄 등록 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.

**Goal:** "언제 깨우나"(OS 스케줄=고정 틱)와 "깨어나서 뭘 하나"(정책=DB)를 분리해, **웹에서 노트 배치를 제어**할 수 있게 한다. 그리고 백로그 97편을 소진할 야간 스케줄을 등록한다.

**Why 이 방식인가(보안):** OS 스케줄러를 웹에서 직접 수정하면 **인증 없는 앱**(플랜 5 Auth 미구현)에 OS 권한을 주는 셈이다. 로드맵이 *"Auth가 Tunnel보다 반드시 먼저 — 무인증 mutating API 공개 차단"*을 명문화한 것과 같은 종류의 위험이고, 권한 상승도 필요할 수 있다. 대신 **정책을 DB 한 행에 두고 러너가 읽어 판단**하면 OS 권한이 전혀 필요 없고, 시간 창을 바꿔도 OS 작업을 안 건드린다.

**부수 효과 — 스펙 §4 "트리거 3종" 완성**: 이벤트(파생 큐 `selectNoteTargets`)·기간(틱+시간 창)·**수동(웹 `runNow` 플래그)**. H-5에서 *"노트 러너는 CLI라 웹에서 실행 버튼을 못 붙인다"*(`src/app/status/page.tsx:107` 주석)며 미채택했던 수동 트리거가, **웹이 프로세스를 띄우는 게 아니라 플래그만 세우는 방식**으로 살아난다.

**Tech Stack:** Drizzle(단일 행 테이블)·Vitest 순수 함수·PGlite·Next.js API route·PowerShell 스케줄러. 커밋 BOM-safe(**Write 도구로** `.git/CM`·printf hex escape 금지), 트레일러 `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.

---

## Task 1: 정책 스키마 + 판단 순수 함수
**Files:** `src/db/schema.ts` · `src/notes/run-policy.ts`(신규) · `tests/notes/run-policy.test.ts`(신규) · 마이그레이션

- [ ] **Step 1 — 스키마.** 단일 행 테이블(고정 키로 싱글턴 보장):
```typescript
// 노트 러너 정책(F-2) — OS 스케줄은 고정 틱, "무엇을 할지"는 이 한 행이 정한다(웹에서 편집).
// 단일 행: id는 항상 'default'(싱글턴 — upsert로만 갱신).
export const noteRunPolicy = pgTable("note_run_policy", {
  id: text("id").primaryKey().default("default"),
  enabled: boolean("enabled").notNull().default(true),
  limitPerRun: integer("limit_per_run").notNull().default(10), // 회당 편수(구독 한도 1차 방어·§4b)
  windowStartHour: integer("window_start_hour").notNull().default(0), // 로컬 시(포함)
  windowEndHour: integer("window_end_hour").notNull().default(8),     // 로컬 시(제외). start>end면 자정 넘김
  model: text("model"), // null = claude CLI 기본(Opus). 한도 압박 시 'sonnet'
  runNowRequested: boolean("run_now_requested").notNull().default(false), // 웹 "지금 실행" — 창 무시 1회
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
```
`db:generate` → 새 테이블이므로 **마이그레이션 파일이 생긴다**. `.sql`+`_journal.json`+snapshot 3개 함께 커밋. `npm run db:migrate` 적용 후 psql로 확인.

- [ ] **Step 2 — 판단 순수 함수 실패 테스트.** `tests/notes/run-policy.test.ts`:
```typescript
import { shouldRunNow, DEFAULT_POLICY } from "@/notes/run-policy";
const at = (h: number) => new Date(2026, 6, 25, h, 0, 0); // 로컬 시각

it("창 안이면 실행", () => {
  expect(shouldRunNow({ ...DEFAULT_POLICY, windowStartHour: 0, windowEndHour: 8 }, at(3)).run).toBe(true);
});
it("창 밖이면 실행하지 않고 이유를 준다", () => {
  const r = shouldRunNow({ ...DEFAULT_POLICY, windowStartHour: 0, windowEndHour: 8 }, at(14));
  expect(r.run).toBe(false);
  expect(r.reason).toContain("시간 창");
});
it("자정을 넘는 창(22~6)도 처리", () => {
  const p = { ...DEFAULT_POLICY, windowStartHour: 22, windowEndHour: 6 };
  expect(shouldRunNow(p, at(23)).run).toBe(true);
  expect(shouldRunNow(p, at(2)).run).toBe(true);
  expect(shouldRunNow(p, at(12)).run).toBe(false);
});
it("24시간 창(0~0 또는 start==end)은 항상 실행", () => {
  expect(shouldRunNow({ ...DEFAULT_POLICY, windowStartHour: 0, windowEndHour: 0 }, at(14)).run).toBe(true);
});
it("enabled=false면 창과 무관하게 미실행", () => {
  expect(shouldRunNow({ ...DEFAULT_POLICY, enabled: false }, at(3)).run).toBe(false);
});
it("runNowRequested면 창 밖·비활성이어도 실행(수동 트리거)", () => {
  expect(shouldRunNow({ ...DEFAULT_POLICY, enabled: false, runNowRequested: true }, at(14)).run).toBe(true);
});
```
- [ ] **Step 3 — 구현.** `src/notes/run-policy.ts`: `DEFAULT_POLICY` 상수 + `shouldRunNow(policy, now): { run: boolean; reason?: string; ignoreWindow: boolean }`. 우선순위: `runNowRequested` → 무조건 실행 / `!enabled` → 미실행 / 창 판정(start<end면 포함-제외, start>end면 자정 넘김, start==end면 24시간). **DB 접근 없는 순수 함수.**
- [ ] **Step 4 — 통과 + Commit** `feat: F-2 노트 러너 정책 스키마·창 판단 순수 함수(자정 넘김·24시간·수동 우회)`

---

## Task 2: 러너 배선 (조용한 종료 + runNow 소비)
**Files:** `scripts/note-run.ts`

- [ ] **Step 1 — 구현.** 현재 순서(동시 실행 가드 → `recordRun` 래핑 → selectNoteTargets)를 다음으로:
  1. 정책 로드(없으면 `DEFAULT_POLICY`로 upsert 후 사용 — 최초 실행 자동 초기화).
  2. `shouldRunNow(policy, new Date())` → `run=false`면 **`job_runs` 기록 없이** 로그 후 `process.exit(0)`(빈 이력 방지·구독 소모 0).
  3. `runNowRequested`가 true였다면 **즉시 false로 갱신**(1회성 — 실행 실패해도 재소비 방지).
  4. 동시 실행 가드(기존 `isNoteRunLocked`) — 그대로.
  5. `limit`은 **정책값 우선**, `--limit` 인자가 있으면 인자 우선(수동 디버깅 존중). `--model`도 동일(정책 model이 기본).
  6. `selectNoteTargets` 결과가 **0편이면 `job_runs` 기록 없이** 종료(백로그 소진 후 35분마다 빈 이력이 쌓이는 것 방지).
  7. 그 외는 기존대로 `recordRun(db, "notes", …)`.
- [ ] **Step 2 — 검증.** 정책을 창 밖으로 두고 실행 → "시간 창 밖" 로그·**job_runs 행 증가 없음** 확인(psql). `runNowRequested=true`로 두고 실행 → 실행되고 플래그가 false로 내려감 확인. **claude -p가 실제로 도는 실행은 1편(`--limit 1`)만** 확인용으로 돌릴 것(구독 절약).
- [ ] **Step 3 — Commit** `feat: F-2 러너가 정책을 읽어 판단 — 창 밖·0편은 조용히 종료·runNow 1회 소비`

---

## Task 3: API + /status 정책 폼
**Files:** `src/app/api/notes/policy/route.ts`(신규) · `src/ops/status-data.ts`(정책 로드) · `src/app/status/page.tsx` · 정책 폼 클라 컴포넌트

- [ ] **Step 1 — API.** `GET`(현재 정책) · `POST`(부분 갱신). 검증: `limitPerRun` 1~50(상한으로 구독 폭주 차단)·`windowStartHour`/`EndHour` 0~23·`model`은 null|"sonnet"|"opus" 화이트리스트·`runNowRequested`는 true만 세울 수 있게(false로 내리는 건 러너 몫). 잘못된 값은 400. 얇은 어댑터로 두고 로직은 순수 함수/모듈에.
- [ ] **Step 2 — /status 표시·편집.** 기존 "④ 수동 실행" 섹션 옆(또는 대기열 근처)에 **"노트 배치 정책"** 블록:
  - 현재 상태 한 줄: `활성 · 회당 10편 · 00~08시 · 다음 틱에서 실행 예정/창 밖 대기`
  - 편집: 활성 토글·회당 편수(number)·시간 창(start·end select)·모델(select) → 저장 버튼(POST)
  - **"지금 실행"** 버튼 → `runNowRequested=true` POST. 누른 뒤 안내: *"다음 틱(최대 35분)에서 창을 무시하고 실행합니다"* — 즉시 실행이 아님을 정직하게 표기.
  - **`page.tsx:107`의 낡은 주석**("웹에서 실행 버튼을 못 붙인다") 갱신 — 이제 플래그 방식으로 가능해졌음을 기록.
- [ ] **Step 3 — 검증.** 브라우저에서 정책 변경·저장·재조회 확인(값이 DB에 반영). "지금 실행" 클릭 시 플래그가 true가 되는지 psql로 확인(러너는 돌리지 않음). 에러 0.
- [ ] **Step 4 — Commit** `feat: F-2 /status 노트 배치 정책 편집·지금 실행(플래그 방식·트리거 3종 완성)`

---

## Task 4: 야간 스케줄 등록(35분 틱)
**Files:** `scripts/register-task.ps1`

- [ ] **Step 1 — 반복 간격 트리거 추가.** `-Job notes`에 `-IntervalMinutes`(기본 35) 파라미터:
  - 트리거를 `New-ScheduledTaskTrigger -Once -At <오늘 자정> -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes)`로. **24시간 내내 틱**을 돌리고 **시간 창은 앱 정책이 결정**한다(창 변경이 OS 무접촉이 되는 핵심).
  - ⚠️ PS 5.1에서 `-RepetitionDuration` 무한 지정이 까다롭다 — 생략해서 무한 반복이 되는지 확인하고, 안 되면 충분히 긴 기간(예: `New-TimeSpan -Days 3650`)으로. **등록 후 `Get-ScheduledTask | Select -ExpandProperty Triggers`로 실제 반복 설정을 출력해 확인**할 것.
  - `-Argument`에서 `--limit`은 **넣지 않는다**(정책이 결정 — 인자를 넣으면 정책을 덮어써 웹 제어가 무력화된다). `run notes:run`만.
  - `weekly` 경로는 **기존과 100% 동일** 유지.
  - 상단 사용법 주석 갱신.
- [ ] **Step 2 — 문법·로직 검증.** 파서 검증 + 모의 cmdlet 드라이런(이전 H-5 Task 3에서 쓴 방식)으로 `-Job notes -IntervalMinutes 35`가 올바른 Action/Trigger를 만드는지 확인. **실제 등록은 하지 말 것**(코디네이터가 사용자 확인 후 실행).
- [ ] **Step 3 — Commit** `feat: F-2 스케줄 35분 반복 틱(-IntervalMinutes)·창은 앱 정책이 결정`

---

## Task 5: 통합 + 병합
- [ ] `npm test` + `npx tsc --noEmit` 클린.
- [ ] master 병합(--no-ff)·브랜치 삭제. 스펙 §9 기록(정책 분리 근거·트리거 3종 완성·§5 "허브 버튼 미채택" 정정).

## Self-Review 메모
- **보안 핵심**: OS 스케줄러는 웹이 못 건드린다. 웹이 바꾸는 것은 DB 한 행뿐이고, 러너(CLI·사용자 권한)가 그것을 읽어 판단한다. 무인증 앱에 OS 권한을 주지 않는다.
- **정직성**: 창 밖·0편이면 `job_runs`를 남기지 않아 이력이 의미를 유지한다. "지금 실행"은 즉시가 아니라 "다음 틱"임을 UI가 명시한다.
- **정책이 인자보다 약한 곳**: 수동 CLI 실행 시 `--limit`·`--model` 인자가 정책을 덮는다(디버깅 존중). 스케줄 Argument에는 인자를 넣지 않아 웹 제어가 유효하다.
- **구독 폭주 차단**: `limitPerRun` 상한 50·동시 실행 가드·창 제한 3중.
- 잔여: 허브 논문별 "이 논문 노트 지금" 버튼(그 논문을 pinned로 올리거나 runNow — 후속 후보), 정책 변경 이력(감사 — 지금은 updatedAt만).
