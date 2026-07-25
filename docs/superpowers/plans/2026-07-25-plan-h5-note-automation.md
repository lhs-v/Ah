# H-5: 노트 자동화 (트리거·한도·관측) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.

**Goal:** 정리 노트 생성을 사람이 매번 `npm run notes:run` 치지 않아도 **야간에 자동 실행**되게 하고, **관측(이력·큐·신선도)**과 **한도 가드**를 붙인다.

**Architecture — 이미 있는 것을 쓰고 없는 것만 만든다(중복 금지):**
- **큐 = 무저장 파생(이미 있음)**: `selectNoteTargets`(src/notes/select-targets.ts)가 `ready`+`active`+fullText 논문 중 **노트 없음 ∨ sourceHash 변경 ∨ promptVersion 변경**을 대상으로 계산하고 pinned 우선 정렬. → **별도 큐 테이블·needsNote 컬럼을 만들지 않는다**(가드레일 ④). 새 업로드는 파이프라인 완료 후 자동으로 이 파생 큐에 들어오므로 **"이벤트 트리거"는 파생 큐 + 주기 드레인으로 충족**(별도 이벤트 배선 불요).
- **한도(이미 있음)**: 러너 `--limit`(기본 3)·`--paper`·`--model`.
- **없는 것 = ①실행 이력(job_runs) ②동시 실행 가드 ③/status 가시성 ④스케줄 등록.** 이 4개만 만든다.
- `claude -p` CLI는 웹 워커에서 못 돌리므로(장시간 블로킹) **CLI 러너 + 작업 스케줄러**가 정답 — weekly(`weekly-run.ts`+`register-task.ps1`) 전례와 동형.

**Tech Stack:** tsx CLI · Drizzle · PGlite 테스트(`createTestDb`) · PowerShell 스케줄러. 커밋 BOM-safe(.git/CM+첫바이트+`git commit -F`), 트레일러 `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.

---

## Task 1: 실행 이력(job_runs) + 동시 실행 가드
**Files:** `src/db/schema.ts`(jobRuns.job enum) · `src/ops/job-runs.ts`(JobName) · `scripts/note-run.ts` · `src/notes/note-run-guard.ts`(신규 순수 로직) · `tests/notes/note-run-guard.test.ts`.

- [ ] **Step 1: enum 확장.** `src/db/schema.ts:507` jobRuns.job enum에 `"notes"` 추가(맨 뒤). `src/ops/job-runs.ts`의 `JobName` 타입이 enum에서 파생되지 않고 별도 선언이면 거기도 추가. **text-enum은 TS-only라 마이그레이션 SQL이 안 생기는 게 정상**(B-1 전례) — 안 생기면 schema.ts만 커밋.

- [ ] **Step 2: 동시 실행 가드 순수 함수 — 실패 테스트 먼저.** `tests/notes/note-run-guard.test.ts`:
```typescript
import { describe, it, expect } from "vitest";
import { isNoteRunLocked } from "@/notes/note-run-guard";

describe("note-run-guard/isNoteRunLocked", () => {
  const now = new Date("2026-07-25T12:00:00Z");
  it("미완 실행이 2시간 내면 잠김(중복 실행 방지·구독 한도 보호)", () => {
    expect(isNoteRunLocked({ startedAt: new Date("2026-07-25T11:00:00Z"), finishedAt: null }, now)).toBe(true);
  });
  it("미완이지만 2시간 초과면 좌초로 보고 통과(크래시 복구)", () => {
    expect(isNoteRunLocked({ startedAt: new Date("2026-07-25T09:00:00Z"), finishedAt: null }, now)).toBe(false);
  });
  it("완료된 실행은 잠그지 않는다", () => {
    expect(isNoteRunLocked({ startedAt: new Date("2026-07-25T11:59:00Z"), finishedAt: new Date("2026-07-25T11:59:30Z") }, now)).toBe(false);
  });
  it("이력 없음(null)이면 통과", () => {
    expect(isNoteRunLocked(null, now)).toBe(false);
  });
});
```
- [ ] **Step 3: 실패 확인** → **구현** `src/notes/note-run-guard.ts`:
```typescript
// 노트 러너 동시 실행 가드(H-5) — claude -p 구독 한도를 이중 실행으로 태우지 않도록.
// 미완(finishedAt null) 실행이 STALE_MS 내면 잠금, 초과면 좌초(크래시)로 보고 통과.
export const NOTE_RUN_STALE_MS = 2 * 60 * 60 * 1000; // 2h — 편당 ~2분·회당 기본 3편이라 충분한 여유
export function isNoteRunLocked(last: { startedAt: Date; finishedAt: Date | null } | null, now: Date): boolean {
  if (!last || last.finishedAt) return false;
  return now.getTime() - last.startedAt.getTime() < NOTE_RUN_STALE_MS;
}
```
- [ ] **Step 4: 러너 배선.** `scripts/note-run.ts`:
  - 시작 시 최근 `notes` job_run 1건 조회 → `isNoteRunLocked`면 `"이미 실행 중(미완 N분 경과) — 중단"` 로그 후 `process.exit(0)`(정상 종료·스케줄러 재시도 유발 안 함). `--force` 인자로 우회 허용.
  - 본 실행을 `recordRun(db, "notes", async () => {...})`로 감싸 요약 반환: `{ targets, done, failed, deposited, autoApplied, skippedRejected, skippedUnknown, model }`(러너가 이미 세는 값 집계).
  - `recordRun` import는 `@/ops/job-runs`.
- [ ] **Step 5: 통과 + `npx vitest run tests/notes/` + `npx tsc --noEmit`.**
- [ ] **Step 6: Commit** `feat: H-5 노트 러너 이력(job_runs notes)·동시 실행 가드`.

---

## Task 2: /status 노트 큐 가시성
**Files:** `src/ops/status-data.ts` · `src/app/status/*`(표시) · `tests/ops/status-data.test.ts`.

- [ ] **Step 1: 실패 테스트.** status 데이터에 노트 큐가 담기는지: ready+active+fullText 논문 2편(하나는 노트 있음·sourceHash 일치, 하나는 노트 없음) 시드 → `loadStatusData`(또는 해당 로더)의 노트 큐 값이 **1**(대상 1편). 기존 status 테스트 관례(createTestDb) 따름.
- [ ] **Step 2: 실패 확인 → 구현.** `status-data.ts`에 노트 큐 카운트 추가. **`selectNoteTargets`를 재사용**해 계산(중복 술어 금지 — 큰 limit(예: 9999)으로 호출해 length를 세거나, 함수를 카운트 전용으로 감싼다). 대기열 섹션에 `노트 생성 대기: N편` 노출 + 잡 이력/신선도에 `notes`가 자연히 등장(Task 1의 job_runs 기록 덕).
- [ ] **Step 3: 표시.** `/status` 대기열 목록에 항목 추가(기존 5종 옆). 딥링크는 불필요(러너가 CLI라 화면 액션 없음 — 대신 안내 문구 `npm run notes:run`).
- [ ] **Step 4: 통과 + `npm test` + tsc.**
- [ ] **Step 5: Commit** `feat: H-5 /status 노트 생성 대기 가시성(selectNoteTargets 재사용)`.

---

## Task 3: 스케줄 등록(야간 자동 실행)
**Files:** `scripts/register-task.ps1`.
현재 `-Execute npm -Argument "run ops:weekly"` 하드코딩 + 일요일 3시·로그온 트리거. 이걸 **파라미터화**해 노트 작업도 등록할 수 있게(기존 weekly 동작·기본값은 절대 불변).

- [ ] **Step 1: 파라미터 추가.** `-Job` 파라미터(`"weekly"`|`"notes"`, 기본 `"weekly"`):
  - `weekly` → 기존과 100% 동일(TaskName 기본 `Ah-WeeklyRunner`·`run ops:weekly`·일요일 3am+AtLogOn).
  - `notes` → TaskName 기본 `Ah-NotesRunner`·`run notes:run -- --limit 3`·**매일 새벽 2시**(야간 배치·§4 한도 완화)·AtLogOn 트리거는 제외(로그온마다 구독 소모 방지).
  - `-Limit` 파라미터(기본 3)로 편수 조절 가능하게(`notes`일 때만 의미).
  - 등록 후 출력에 실제 등록된 Action/Trigger를 찍어 사용자가 확인 가능하게.
- [ ] **Step 2: 문법 검증.** `powershell -NoProfile -Command "& { . <경로>\register-task.ps1 -WhatIf }"`류로 실제 등록 없이 파싱/로직 확인이 가능하면 그걸로, 아니면 `-Remove` 경로만 드라이런. **실제 스케줄 등록은 하지 말 것**(사용자 권한·환경 소관 — 등록 명령만 안내).
- [ ] **Step 3: 문서.** 스크립트 상단 주석에 사용법 3줄 추가:
```
#   .\scripts\register-task.ps1                      # weekly(기존)
#   .\scripts\register-task.ps1 -Job notes            # 노트 야간 배치(매일 02:00·3편)
#   .\scripts\register-task.ps1 -Job notes -Limit 5   # 편수 조절
```
- [ ] **Step 4: Commit** `feat: H-5 스케줄 등록 파라미터화(-Job notes 야간 배치·한도 인자)`.

---

## Task 4: 통합 + 병합
- [ ] `npm test` + `npx tsc --noEmit` 클린.
- [ ] master 병합(--no-ff)·브랜치 삭제.
- [ ] 스펙 §9에 H-5 완료 기록: 트리거(파생 큐+야간 스케줄)·한도(limit 3·동시 가드)·관측(job_runs notes·/status 대기). **미구현 잔여 명기: §4-4 검증 데이터 수확(앵커 맞음/틀림 기록 UI)·허브 수동 생성 버튼(웹에서 CLI 불가 — 파생 큐로 대체됨).**

## Self-Review 메모
- **중복 방지**: 큐는 selectNoteTargets 재사용(새 컬럼·테이블 0), 이력은 기존 recordRun/job_runs 재사용, 스케줄은 register-task.ps1 확장(새 스크립트 0).
- **트리거 3종 매핑**: 이벤트=파생 큐(업로드 후 자동 대상화)·기간=야간 스케줄·수동=`npm run notes:run`. 스펙 §4의 "허브 버튼"은 웹→CLI 호출 불가라 미채택(스펙 기록에 명시).
- 한도: 기본 3편/회 + 동시 실행 가드로 구독 소모 이중 방어(§4b 1차 방어=야간·회당 제한).
- 위험: `--force`가 가드를 우회하니 스케줄 등록에는 절대 넣지 않는다(수동 디버깅 전용).
