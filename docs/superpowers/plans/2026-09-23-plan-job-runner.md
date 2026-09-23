# 실행 구조 리뉴얼 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 모든 실행 단위(LLM 큐 8 + 수확 잡 6)를 잡 레지스트리 한 벌로 선언하고, 데몬 하나가 라운드로빈·시간당 상한·공급자별 한도 정지로 돌리며, 정책은 전역+잡별 두 표, 관리는 `/status/jobs` 한 페이지로 한다. 주간 배치·`note_run_policy`·evolution은 은퇴한다.

**Architecture:** `src/jobs/registry-meta.ts`(순수 상수: id·라벨·설명 3줄·기본값·모드) + `src/jobs/registry.ts`(서버: hasWork/runOne/runRound 배선) + `src/jobs/scheduler.ts`(순수 판정 pickNextJob·링버퍼·백오프·정지) + `src/jobs/policy.ts`(llm_policy/job_policy 로더·유효 정책 해석) + `scripts/note-run.ts`(현행 잠금·LISTEN·틱 골격 유지, 루프 본체 교체) + `/status/jobs` + API 4종.

**Tech Stack:** Next.js 16 App Router · Drizzle + Postgres 17(PGlite 테스트) · Vitest `--maxWorkers=4` · claude/codex CLI(러너만) · Ollama(judge·임베딩).

**Spec:** docs/superpowers/specs/2026-09-23-job-runner-design.md

## Global Constraints
- `claude -p`·codex·데몬 실행·`register-task`·dev 서버 재시작·실 네트워크·실DB 쓰기 금지 — PGlite(`tests/helpers/db.ts` `createTestDb`) + 주입 목. 마이그레이션은 `npm run db:generate -- --name job_runner`로 **생성만**(적용은 코디네이터), 백필·DROP만 손편집.
- 커밋: `git add` 경로 열거(`.claude/`·`storage/`·`output/`·`.superpowers/` 금지), `git commit -F <file>`(BOM 금지), 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`.
- `docs/ARCHITECTURE.md`는 Edit 단일 줄 치환만(CRLF). PowerShell `Get/Set-Content` 소스 편집 금지.
- 전량 검증 `npx vitest run --maxWorkers=4` + `npx tsc --noEmit`. 기준선 2873/294 유지(은퇴 테스트는 삭제·갱신).
- 잡 id 정본 `JOB_IDS = ["note","suggest","enrich","verify.benchmark","verify.author","verify.institution","curate","judge","cwc","github","conferences","s2","authors","rebuild"] as const`(`src/jobs/ids.ts`, 순수). 기본값: note·suggest perHour 20 / enrich 10 / verify.* 5 / judge 60 / curate intervalDays 7 / cwc·github·s2·authors·rebuild 7 / conferences 14. 상태 어휘 `["ok","partial","failed","blocked","aborted"]`. 신호 어휘 `paper_ready:<uuid>` · `run:<jobId>` · `resume:<provider>` · `tick`.
- 예산: 시간당 상한은 메모리 링버퍼(완료 시각), 일일 총량은 `usesProvider` 잡 합(자정 리셋). 백오프 1h×2ⁿ ≤24h(`src/notes/failure-cooldown.ts` `failureWaitMs` 재사용). blocked ≠ failed. 공급자 정지는 `llm_policy.paused_<provider>_until`(reset_at 있으면 자동 재개).
- 클라 번들 규율: `"use client"`가 import하는 것은 `registry-meta.ts`·`status-vocab.ts` 같은 순수 상수 모듈만.
- 트립와이어(`tests/jobs/retired-names.test.ts`): src·scripts에 `note_run_policy`·`noteRunPolicy`·`runNowRequested`·`weekly-run`·`runWeekly`·`evolution`·`--stage`·`drain_notes`·`drain_batch`·`drain_curate`·`STAGE_MODES` 0건(역사 주석 제외 규칙은 stage-names.test.ts 관례).

## File Structure(요약)
- 순수: `src/jobs/{ids,registry-meta,status-vocab,scheduler,rate-window,backoff,signals}.ts`
- 서버: `src/jobs/{registry,policy,state,summary,run-record}.ts`, `src/jobs/runners/{note,enrich,verify,curate,judge,harvest}.ts`(기존 함수 배선)
- 데몬: `scripts/note-run.ts`(루프 교체), `src/notes/{llm-provider,llm-fallback,claude-args}.ts`(호출 결과 형상)
- API: `src/app/api/jobs/{policy,state,resume}/route.ts`, `src/app/api/jobs/[id]/{policy,run}/route.ts`
- 화면: `src/app/status/jobs/{page.tsx,jobs-table.tsx,llm-policy-card.tsx,job-row.tsx,history-table.tsx,status-strip.tsx}`, `src/app/status/page.tsx` 축소
- 은퇴: `scripts/weekly-run.ts`, `src/ops/{weekly-steps,weekly-handler,run-weekly}.ts`(스텝 함수는 runners/harvest.ts로 이사), `src/notes/{run-policy,policy-store,policy-client,run-opts,stage-mode,drain-notes,note-runner-loop,daemon-startup?}.ts`(살릴 부분은 이사), `src/app/status/{note-policy,run-controls}.tsx`, `src/app/api/notes/{policy,curate-now}`, `src/app/api/ops/run`, `note_run_policy` 표, evolution 전부
- 문서: `docs/ARCHITECTURE.md` §5 "L — 실행 구조 사이클" 배너 · §2 체크리스트 · 러너 절

## Interfaces(태스크 간 계약 — 이름·시그니처 정본)
- **T1 스키마·마이그레이션 0051** (`src/db/schema.ts`, `src/jobs/ids.ts`, `drizzle/0051_job_runner.sql`): `JOB_IDS`·`type JobId` · `llmPolicy` 표 `llm_policy`(id text pk 'default', provider enum claude|codex default claude, fallback bool default true, claudeModel text null, claudeEffort text null, codexModel text null, codexEffort text null, windowStartHour int default 0, windowEndHour int default 0, dailyCap int null, pausedClaudeUntil timestamp null, pausedCodexUntil timestamp null, updatedAt) · `jobPolicy` 표 `job_policy`(jobId text pk enum JOB_IDS, enabled bool default true, perHour int null, intervalDays int null, provider text null, model text null, effort text null, manualRequestedAt timestamp null, updatedAt) · `jobRuns.job` 어휘 = JOB_IDS ∪ 구 값 `["weekly","cwc","github","conferences","s2","authors","rebuild","judge","evolution","notes","curate"]`(과거 행 존치; 타입은 `JobId | LegacyJobName`) · `jobRuns.status` + `"partial"` · `jobRuns.unitCount int default 0` · `jobRuns.provider text null` · `jobRuns.model text null` · 백필 SQL: note_run_policy → llm_policy 1행(model→claude_model, effort→claude_effort, paused_reason 'limit:claude'→paused_claude_until = coalesce(reset_at, now()+interval '1 hour')…) → `DROP TABLE note_run_policy`. `JOB_STATUSES` const export.
- **T2 레지스트리 메타·상태 어휘·정책 로더** (`src/jobs/registry-meta.ts`, `status-vocab.ts`, `policy.ts`): `export type JobMode = "immediate"|"batch"|"periodic"; export type JobGroup = "llm"|"harvest"; export type JobMeta = { id: JobId; group; mode; label; describe: {what; when; why}; defaults: {enabled: boolean; perHour?: number; intervalDays?: number}; usesProvider: boolean; usesWindow: boolean; unit: string }` · `export const JOB_META: Record<JobId, JobMeta>` · `export const JOB_ORDER: readonly JobId[]`(화면 순서, 그룹별) · `STATUS_VOCAB: Record<JobRunStatus, {label; tone: "ok"|"warn"|"bad"|"muted"}>` · `policy.ts`: `export type LlmPolicy`(= llm_policy 행) · `export type JobPolicyRow` · `export type EffectiveJobPolicy = { jobId; enabled; perHour: number|null; intervalDays: number|null; provider: "claude"|"codex"; fallback: boolean; model: string|null; effort: string|null; manualRequestedAt: Date|null }` · `loadLlmPolicy(db)`(없으면 기본 행 생성) · `loadJobPolicies(db): Promise<Record<JobId, EffectiveJobPolicy>>`(행 없으면 메타 기본값, 덮어쓰기 null이면 전역 상속; provider별 model/effort는 llm_policy의 해당 공급자 칸) · `saveLlmPolicy(db, patch)` · `saveJobPolicy(db, jobId, patch)` · `pauseProvider(db, provider, until: Date|null)` · `resumeProvider(db, provider)` · `requestManual(db, jobId)`/`clearManual(db, jobId)` · 입력 검증 `validateLlmPolicyPatch`·`validateJobPolicyPatch`(허용 어휘 표 = `src/notes/llm-provider.ts`의 CLAUDE_MODELS/EFFORTS·CODEX_MODELS/CODEX_EFFORTS 한 벌 — codex effort 어휘는 그 파일에 상수로 확정).
- **T3 순수 스케줄러** (`src/jobs/{scheduler,rate-window,backoff,signals}.ts`): `RateWindow`(perHour, `record(now)`, `remaining(now)`, 60분 링) · `dailyCounter` · `parseSignal(payload): Signal | null`(`{kind:"paper_ready", paperId}|{kind:"run", jobId}|{kind:"resume", provider}|{kind:"tick"}`) · `backoffUntil(lastFailures: RunFailure|null): Date|null`(기존 `failureStreakOf` 재사용) · `export type JobState = { id: JobId; policy: EffectiveJobPolicy; meta: JobMeta; hasWork: number; lastRunAt: Date|null; lastOkAt: Date|null; backoffUntil: Date|null; rateRemaining: number; manual: boolean }` · `export type SchedulerInput = { jobs: JobState[]; now: Date; inWindow: boolean; paused: { claude: Date|null; codex: Date|null }; dailyRemaining: number|null; signals: Signal[] }` · `export function pickNextJob(s: SchedulerInput): { jobId: JobId; manual: boolean } | null`(규칙: 수동 요청 최우선(조건 무시, 정지 공급자만 존중) → 후보 = enabled ∧ backoffUntil 지남 ∧ (usesProvider → 그 잡의 유효 provider 미정지 ∧ dailyRemaining≠0) ∧ 모드 조건(immediate: hasWork>0 / batch: (!usesWindow ∨ inWindow) ∧ rateRemaining>0 ∧ hasWork>0 / periodic: lastOkAt+intervalDays ≤ now ∧ hasWork>0) → lastRunAt asc(null 먼저), 동률 JOB_ORDER).
- **T4 LLM 잡 러너 배선** (`src/jobs/runners/{note,enrich,verify,curate,judge}.ts`, `src/jobs/registry.ts`): `export type JobCtx = { db: Db; policy: EffectiveJobPolicy; llm: LlmPolicy; callLlm: CallLlm; embed; log; shouldStop: () => boolean; manual: boolean }` · `export type UnitResult = { status: "ok"|"failed"|"blocked"; unitId: string; counters: Record<string, number>; provider?: string; model?: string; error?: string }` · `export type RoundResult = { status: JobRunStatus; unitCount: number; counters: Record<string, number>; provider?; model?; error? }` · `export type JobDef = JobMeta & { hasWork(ctx): Promise<number>; runOne?(ctx): Promise<UnitResult>; runRound?(ctx): Promise<RoundResult> }` · `export const JOB_REGISTRY: Record<JobId, JobDef>` · `CallLlm = (prompt: string, opts: { allowedTools?: string[] }) => Promise<LlmReply>` · `LlmReply = { text: string; provider: "claude"|"codex"; model: string|null; effort: string|null; fellBack: boolean }` (T5가 생산). note 러너는 현행 `drainNotesRound`의 논문 1편 처리(note→suggest 이어 붙임·억제·LimitError → blocked)를 `runOne`으로, verify.* 는 `VERIFIER_FACTORIES`에서 kind별로 하나씩 `runOne`(1종=1단위), enrich는 `selectEnrichTargetsWithStats(db,1)`+`runEnrich`, curate `runRound`=`runCurate`, judge `runRound`=`judgeBatch(db, perHour 단위 상한)`.
- **T5 공급자 호출 형상·수확 러너** (`src/notes/{llm-provider,llm-fallback}.ts`, `src/jobs/runners/harvest.ts`): `callProvider(prompt, opts): Promise<LlmReply>`(폴백 시 실제 답한 공급자·모델·effort), `LimitError`는 `provider`를 실어 던짐 · harvest.ts: cwc·github·conferences·s2·authors·rebuild 각 `runRound`(현행 weekly-steps 스텝 본문 이사; S2 429 등 부분 실패는 `status:"partial"` + `error`에 사유, 나머지는 ok) · `hasWork`: cwc·github·conferences·rebuild 1(주기만), s2 = 폴백 논문 ∨ s2FetchedAt 낡은 논문 수, authors = 프로필 대상 수.
- **T6 데몬 통합** (`scripts/note-run.ts`, `src/jobs/{state,run-record}.ts`): 잠금·reserve·LISTEN·30초 안전망·60분 틱·aborted 종결·lockHealth·정상 종료 유지 · 루프: 신호 수신 → `buildSchedulerInput(db, mem)` → `pickNextJob` → 실행(immediate/batch는 `runOne` 1단위, periodic은 `runRound`) → `recordUnit/recordRound`(틱 단위 묶음 행: 같은 잡의 같은 60분 버킷은 한 job_runs 행에 unitCount·counters 누적, provider/model 최신값) → 재판정(가능한 잡 없으면 대기) · blocked → `pauseProvider` · `--once`(가능한 잡 없을 때까지 1패스) · `--job <id>` · 기동 만회 = 첫 판정이 자연히 처리 · 로그 문구 `잡 <label> — <요약>`.
- **T7 요약·이력·상태 API** (`src/jobs/summary.ts`, `src/ops/job-runs.ts` 축소, `src/app/api/jobs/{state,policy,resume}/route.ts`, `[id]/{policy,run}`): `summarizeRun(job, summary, unitCount): string` 한 벌(잡의 `unit`·counters 어휘) · `GET /api/jobs/state` → `{ daemon: {alive, lastTickAt, lockHeld}; providers: {claude: {pausedUntil}, codex}; today: {calls, cap}; jobs: JobRowView[]; recent: RunView[] }` · `JobRowView = { id; label; group; mode; describe; status: "idle"|"running"|"blocked"|"off"|"backoff"; cadence: string; last: {at; summary; status}|null; next: {at?: Date; backlog?: number}; policy: EffectiveJobPolicy; overrides: boolean }` · `POST /api/jobs/policy`(validate → save) · `POST /api/jobs/[id]/policy` · `POST /api/jobs/[id]/run`(requestManual + NOTIFY `run:<id>` → 202) · `POST /api/jobs/resume {provider}`.
- **T8 화면** (`src/app/status/jobs/*`, `src/app/status/page.tsx`): 상단 띠·전역 정책 카드(공급자별 접힘·폴백용 칸)·잡 표(그룹 2·열 5·ⓘ 호버 3줄·스위치·[지금 실행]·펼침: 설명·"다르게" 덮어쓰기·최근 5)·큐레이터 제안 카드 이동·이력 표(최근 50·잡 필터)·30초 새로고침 · /status 축소 + "잡 관리 →".
- **T9 은퇴·호출부 교체·트립와이어**: weekly-run.ts·weekly-steps/handler/run-weekly·evolution·note-policy.tsx·run-controls.tsx·api/notes/policy·curate-now·api/ops/run·run-policy/policy-store/policy-client/run-opts/stage-mode/drain-notes/note-runner-loop·`--stage` 삭제(살릴 부분은 T4~T6이 이미 이사) · 저자/기관 [갱신]·[재검증] API → `requestManual("verify.author"|"verify.institution")` + NOTIFY · `schedule.ts` JOB_INTERVAL_DAYS → 메타 기본값에서 파생(신선도 카드 유지) · `retired-names.test.ts`.
- **T10 문서**: ARCHITECTURE §5 "L — 실행 구조 사이클" 배너·§2 체크리스트(잡 추가 자리 수)·러너 절·"OS 60분 틱"·"주간 03:00" 잔여 현행화 · 운영 절차(§7) 기록 자리.

## 코디네이터 판정(초안 뒤 — 검사관·수정자 기준)
- R1 `note_run_policy` DROP은 0051이 아니라 **0052(T9)** — 0051은 표 신설·백필만, `noteRunPolicy` export는 T9까지 deprecated 존치(PGlite가 전 마이그레이션을 적용하므로 중간 태스크 테스트가 살아야 한다).
- R2 `paused_<p>_until` null = 정지 아님. reset_at을 못 읽은 한도는 `until = now()+1h`(탐침 재개 — blocked는 실패가 아니라 비용이 호출 1회)로 두고 화면은 "재개 예정(추정)"으로 표시. `pauseProvider(db, provider, until: Date|null)`의 null은 "지금+1h"로 해석.
- R3 백필: `note_run_policy.enabled=false`였으면 `job_policy`에 JOB_IDS 전부 `enabled=false` 행을 넣는다(꺼 둔 러너가 병합으로 켜지지 않게).
- R4 `isJobId` 가드·`LEGACY_JOB_NAMES`·`JOB_RUN_STATUSES` 별칭·schema→`../jobs/ids` 상대 import 수용.
- R5 T9 트립와이어 허용 목록에 `src/jobs/ids.ts`(LEGACY_JOB_NAMES의 evolution·weekly·notes)와 화면 라벨 표.
- R6 공급자 호출 입구는 `createLlmCaller(deps).forPolicy(policy: EffectiveJobPolicy, llm: LlmPolicy): CallLlm`(`src/jobs/llm-call.ts`, T5) — `callProvider` 이름 폐기. `deps.onLimit(provider, resetAt)` 콜백으로 주 공급자 한도가 폴백 성공 뒤에도 보고된다. T4 러너·T6 데몬은 이것을 쓴다. `LimitError.provider`는 이미 존재(`src/notes/llm-limit.ts`).
- R7 `CODEX_EFFORTS = ["minimal","low","medium","high","xhigh"]`(codex CLI `model_reasoning_effort` 문서 어휘; 실측 확정은 §7). 허용 밖 값은 검증에서 거부(저장 불가) — 조용한 드롭 없음. T2·T5 동일 표.
- R8 `hasWork`는 **비싸다** — `buildSchedulerInput`(T6)은 periodic 잡은 주기 도래(lastOkAt+interval ≤ now ∨ 수동)일 때만, batch 잡은 (창 ∧ rateRemaining>0)일 때만 `hasWork`를 호출하고 그 밖은 0으로 둔다(authors hasWork가 6표 전량 로드).
- R9 수확 partial = 429·5xx·네트워크만; 영구 실패(S2 id 없음 등)는 ok + 실패 카운터 — 수용. `authorProfileTargets` 리팩터 수용.
- R10 즉시 잡도 시간당 상한을 지킨다(창만 무시) — 계약 T3 문구 정정. 수용.
- R11 공급자 라우팅: 주 공급자가 정지여도 `fallback=true`이고 보조가 살아 있으면 잡은 돈다 — `routeProvider(policy, paused): "claude"|"codex"|null`(T3 순수)이 답한 공급자를 T6가 `forPolicy`에 넘긴다(R6). 둘 다 정지면 null → 후보 제외.
- R12 partial은 백오프 없이 **다음 틱(1h) 대기**(`jobBackoffUntil`; 실패 연속수는 안 늘림). 수용.
- R13 창 적용은 mode가 아니라 `usesWindow`(curate는 periodic이지만 usesWindow=true). 수용.
- R14 T3 추가 산출(`jobVerdict`·`routeProvider`·`isPaused`·`formatSignal`·`RateWindow.resize`·`src/jobs/daemon-guards.ts`(startSafetyPoll·lockHealth 이사)·`inWindow` 이사) 수용. **T6 규칙**: 수동 요청은 선택 즉시 `clearManual`(안 하면 hasWork=0 잡이 영원히 최우선).
- R7' codex effort 어휘는 리포 근거가 갈린다(2026-09-17 codex 스펙: low|medium|high|xhigh|max / R7: minimal…xhigh). 플랜은 R7 목록을 쓰되 상수 주석에 두 근거를 적고, §7 실측에서 코디네이터가 값별 1회 호출로 확정·정리한다(구현자는 실측 금지).
- R5' 트립와이어 허용 목록에 `src/jobs/registry-meta.ts`(옛 잡 라벨 표) 추가. 잡별 `model`·`effort` 덮어쓰기는 같은 요청에 `provider`가 있을 때만(provider만 바꾸면 둘은 null) — 수용. `clearManual(db, jobId, seenAt?)` 수용. 메타 기본값 전부 enabled=true(enrich·verify 포함) — 수용(시간당 상한이 예산 방어).
- R15 `UnitResult`·`RoundResult`에 `resetAt?: Date|null` 추가(한도 재개 시각 전달), `CallLlm.allowedTools: readonly string[]` — 수용. 단위 실패 억제는 잡별 메모리(`src/jobs/runners/cooldown.ts`); T6 규칙: 수동 `run:<id>`에 `clearUnitCooldowns(id)`, `resume`에 `clearUnitCooldowns()`. `unitId === ""`는 "한 일 없음"(시간당 상한에 안 셈). T5는 `HARVEST_RUNNERS: Record<HarvestJobId, JobRunners>` export. 실행 순서: T4 Step 1(types) → T5 → T4 Step 8(registry) — 플랜 조립 시 T4를 "4a 타입·러너"와 "4b 레지스트리(T5 뒤)"로 분할.
- R16 `hasWork` 캐시/지연 평가는 R8대로 T6 몫 — 즉시 잡(note·suggest)은 `countPaperQueue`(SQL) 상시, batch는 창∧상한 여유일 때만, periodic은 주기 도래일 때만. enrich hasWork(전수 스캔)는 배치 조건 통과 시에만.
- R17 `JobRowView.next.at`·`last.at`은 ISO 문자열(API·서버 렌더 동형). 표 로더는 `src/jobs/view.ts`(웹 서버는 데몬 메모리가 없다 — T6 `state.ts`와 별도). 데몬 alive = pg_locks 7101 보유, lastTickAt = job_runs 최신 활동 — 수용(heartbeat는 이월). T9 트립와이어 허용 목록에 `src/jobs/summary.ts` 추가. 요약 counters 키는 현행 `NoteRunSummary`·`CurateRunSummary` 어휘 재사용(T4·T5 러너 준수).
- R18 T7↔T8 이름 통일: 표 로더는 `loadJobsState(db, now): Promise<JobsStateView>`(`src/jobs/view.ts`), 행 형상 `JobRowView`, 이력 행 `RunView = { id; job; label; startedAt: string; finishedAt: string|null; durationMs: number|null; status: JobRunStatus; summary: string; provider: string|null; model: string|null }` — T7이 이 이름으로 export, T8의 `RunLine`은 폐기하고 `RunView`를 쓴다. `providers.<p>.estimated: boolean`(R2 추정 표시)을 `JobsStateView`에 포함(T7). 30초 새로고침은 `auto-refresh.tsx`(가시 탭에서 router.refresh) — 수용. T9 트립와이어 허용 목록에 `src/app/status/jobs/labels.ts` 추가. 클라 import 허용: `@/jobs/{ids,registry-meta,status-vocab}`·`@/app/format-time`.
- R19 **옛 잡 이름 라벨 표는 한 벌**: `src/jobs/registry-meta.ts`의 `LEGACY_JOB_LABELS`(weekly·notes·evolution)만. T7 `summary.ts`·T8 `labels.ts`·T9 `job-label.ts`의 자체 표는 폐기하고 import(T9의 `job-label.ts` 신설 취소). 트립와이어 허용 목록 = `src/jobs/ids.ts`·`src/jobs/registry-meta.ts`만.
- R20 수동 실행 입구도 한 벌: `src/jobs/manual-request.ts`의 `requestJobRun(db, jobId): Promise<{ queued: true; providerPaused?: "claude"|"codex" }>`(= `requestManual` + `NOTIFY note_runner,'run:<id>'`, 정지 공급자 경고) — **T7이 만들고** `/api/jobs/[id]/run`이 쓰며, T9의 저자/기관 [갱신]·[재검증]·T8의 [지금 실행]·[지금 큐레이션]도 이것만 부른다. T9는 새 파일을 만들지 않는다.
- R21 T9 추가 금지어(`JOB_INTERVAL_DAYS`·`RUNNER_GUARD_DAYS`·`runnerShouldSkip`)·`.ps1` 스캔·커밋 순서(weekly-run 분리) 수용. 저자/기관 갱신 응답 `{ ok, warning? }` 수용.
- R22 정지 판정 한 벌: T7 `src/jobs/manual-request.ts`가 `providerPausedFor(db, jobId): Promise<"claude"|"codex"|null>`도 export(잡의 유효 공급자·폴백을 고려한 라우팅 결과가 null이면 그 공급자) — `requestJobRun` 내부와 T9의 저자/기관 상세 페이지(`verifyProviderPaused` 대신 이것을 호출)가 같이 쓴다.
- R23 job_runs 행 → `RunView` 변환은 T7 `src/jobs/view.ts`의 `toRunView(row): RunView` 한 벌 export; T8 `run-lines.ts`(잡별 최근 5)는 그것을 import하고 자체 변환을 두지 않는다. `loadRecentRunsByJob(db, jobId, 5)`도 T7 view.ts에 둔다.
- R24 시간 버킷 행 status: blocked 있음→blocked, 전부 failed→failed, 일부 failed→partial, 아니면 ok. 버킷 실패 사유는 `lastError`(`error`는 행 전체 실패 전용). judge는 round 잡으로 취급(회차 행·잡 백오프·시간당 상한은 판정 건수). `unitId===""` 잡은 그 패스 나머지에서 제외. 수용.
- R25 `onLimit` 시그니처 통일: `(e: LimitError) => void`(T5) — `LimitError`가 `provider`·`resetAt`을 실으므로 T6는 `e.provider`·`e.resetAt`을 읽는다. T6 Step 0 확인 제거.
- R26 T6는 blocked 단위를 기록할 때 버킷 행 summary에 `{ blockedReason, resetAt }`(resetAt null 허용)을 실어 T7의 `estimated`(resetAt null → true)가 성립하게 한다.

## 판정 2차(검사관 A 반영 — 수정자 기준)
- R27 (A1) T2 `registry-meta.ts`가 `export const LEGACY_JOB_LABELS: Record<LegacyJobName, string>`와 `export function jobLabelOf(job: JobId | LegacyJobName): string`을 낸다 — 리포의 잡 라벨 함수는 이것 **하나**(T7 `jobLabel`·T8 `runJobLabel`·T9 /status `jobLabel` 폐기). 톤 색은 T2 `status-vocab.ts` `TONE_COLOR` 한 벌(T8 자체 표 폐기).
- R28 (A2·A21·A22·A23) `LlmReply`·`CallLlm`(readonly allowedTools)·`HarvestJobId`·`JobRunners`·provenance 헬퍼(`replyLabel`·`replyModel`·`replyEffort`·`trackLlm`·`LlmCounters`)는 **T4a `src/jobs/runners/types.ts`(및 common.ts) 한 벌** — T5 `llm-call.ts`·`harvest.ts`는 import만(자체 선언·`replyProvenance`·`tallyReply`·`LlmTally` 폐기). T4 문구 `callProvider` → `createLlmCaller().forPolicy`.
- R29 (A3·A18) 태스크 분할 확정: **T4a**(runners/types.ts·common.ts·note·enrich·verify·curate·judge 러너·select-targets 큐 헬퍼) → **T5**(llm-call.ts·harvest.ts — `@/jobs/registry` import 금지, 타입은 `@/jobs/runners/types`) → **T4b**(`src/jobs/registry.ts` JOB_REGISTRY 14 배선 + 레지스트리 전수 테스트). 플랜 번호: T4a=Task 4, T5=Task 5, T4b=Task 6, 이후 데몬=Task 7 … 문서=Task 11(총 11).
- R30 (A4) T4a의 `select-targets.ts` 큐 헬퍼 블록은 파일 **머리**(import 직후, 마커 주석 `// ── 잡 레지스트리 큐 술어(T4a) ──`)에 두고, T9는 그 마커 아래를 건드리지 않고 옛 함수만 심볼 앵커로 지운다.
- R31 (A5) `src/notes/daemon-startup.ts`는 T6(데몬)이 존치·재작성 — T9 삭제·gone 목록에서 제외.
- R32 (A6) T8은 R17대로 ISO 문자열을 받아 `fmtWhen(new Date(iso), now)`처럼 포맷 헬퍼 입구에서만 Date로 바꾼다(Consumes 형상·코드 전부 string).
- R33 (A7) T9는 T7 형상 그대로: `requestJobRun → { queued: true; providerPaused?: "claude"|"codex" }`, 상세 페이지는 `providerPausedFor(db, jobId)`; `verifyProviderPaused` 신설 취소, Step 5 테스트는 fallback=true 기본에서 "보조가 살아 있으면 정지 아님"을 단언.
- R34 (A8) T1 백필은 R3을 구현(enabled=false → job_policy 14행 enabled=false; 테스트 반전).
- R35 (A9·A14) LLM 호출 집계는 **러너 counters 한 곳**(llmClaude·llmCodex·llmFallbacks) — T6는 `extra.calls`로 더하지 않는다. "오늘 호출" = usesProvider 잡 버킷/회차 행 summary의 llmClaude+llmCodex 합(자정 이후) — 함수 `todayLlmCalls(db, now)`는 T6 `run-record.ts`가 export하고 데몬 시드·T7 화면이 같이 쓴다.
- R36 (A10·A26) T7 요약 표는 러너 실제 키를 따른다(counters는 전부 숫자: curate `called` 0/1·`calls`·`unreadable`, judge `skipped` 숫자, s2 `filled`·`harvested`, authors `updated` — T4a·T5가 Produces에 키 표를 명시하고 T7이 그대로 읽는다). 버킷 실패 사유 `lastError`도 요약 끝에 붙인다.
- R37 (A11·R26) blocked 단위의 버킷 summary는 `{ blockedReason: "limit:<provider>", resetAt: ISO|null }` 고정 형상(T6) — T7 `estimated` = resetAt null.
- R38 (A12) 즉시·배치 단위는 **시작 시** 버킷 행을 열고(`finished_at` null) 끝날 때 닫는다(`recordUnitStart`/`recordUnitEnd`, T6) — 화면 "진행 중"·저자/기관 running 판정(T9)은 `finished_at IS NULL ∧ job = …`으로 통일. 버킷 행은 시간당 1행이지만 단위 진행 중엔 열려 있다.
- R39 (A13) 화면 백오프 판정은 데몬과 같은 함수·같은 범위: round 잡만 `jobBackoffUntil`(T3), 버킷 잡은 "억제 N단위"(T6가 `job_policy` 대신 메모리라 화면은 표시 안 함 → "—"). T7은 `failureStreakOf` 직접 호출 금지.
- R40 (A17) 웹 표의 backlog는 싼 잡만: `JobMeta.cheapBacklog: boolean`(note·suggest·verify.*·judge = true) — T7은 true인 잡만 `hasWork(webCtx)`, 나머지 "—". T4a/T2가 표시.
- R41 (A16·A30) 트립와이어는 **코드 토큰만**(따옴표 문자열·식별자·속성 접근), 주석 줄(`//`·`*`로 시작)은 제외 — T9 정규식에 명시. "OS 60분 틱" 잔여 주석 3곳(`schema.ts`·`failure-cooldown.ts`·그 테스트)은 T9 주석 현행화 표에 추가.
- R42 (A19·A20·A25·A27·A28·A29) 수용: T5 `CODEX_EFFORTS`를 R7 값·T2 재수출 방식으로 · T3 grep에서 ids/registry-meta 제외 · 신호 송신은 `formatSignal` · [지금 실행] 202의 `providerPaused`를 행 메시지로 표시 · T8 Consumes 출처 T2 · T10 문구 `requestJobRun`.
- R43 (B) T8 테스트 픽스처 `RunView.job` 타입은 `JobId | LegacyJobName`(string 금지). 
- R44 (B) 주간 스케줄러 해제는 `schtasks /Delete /TN Ah-WeeklyRunner /F`(코디네이터) — `register-task.ps1 -Remove`는 데몬 작업을 지우므로 T10 운영 절차에서 삭제.


---

### Task 1: 스키마·마이그레이션 0051·잡 id 정본 (커널)

스펙 §2(잡 id 표)·§4(정책 두 표·job_runs 확장·백필)·§5(상태 5어휘)와 skeleton Interfaces T1을 옮긴 태스크. 이 사이클의 **커널**이다: `JOB_IDS`가 없으면 T2(메타·정책 로더)·T3(스케줄러)·T8(API `[id]` 검증)이 설 자리가 없고, `llm_policy`·`job_policy`·`job_runs.unit_count/provider/model/partial`이 없으면 T2~T9의 어떤 저장도 존재하지 않는다.

> **구현자 제약(Global Constraints 재기재):** `claude -p`·codex·데몬(`scripts/note-run.ts`)·`register-task`·dev 서버 재시작·실 네트워크·실DB 쓰기 금지 — 테스트는 PGlite뿐. 마이그레이션은 `npm run db:generate -- --name job_runner`로 **생성만**(적용은 코디네이터), 손편집은 백필 문장 덧대기뿐. `git add`는 경로 열거(`.claude/`·`storage/`·`output/`·`.superpowers/` 금지), 메시지는 `git commit -F <파일>`(BOM 금지 — Write 도구로 만든다), 끝에 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`. PowerShell `Get/Set-Content`로 소스 편집 금지. 전량 vitest는 `--maxWorkers=4`.
>
> **완료 조건:** `npx tsc --noEmit` 0 오류 · Step 9의 관련 파일 vitest 전량 초록 · 전량 vitest가 기준선 + 16 tests / + 2 files · `npm run db:generate`가 "No schema changes, nothing to migrate"(= 0051 스냅숏이 schema.ts와 정확히 일치) · 커밋 3개 · 0051은 **생성만**.

#### ⚑ 결정: `noteRunPolicy` export와 `note_run_policy` 표는 **T1에서 지우지 않는다** — DROP은 T10의 `0052`로 옮긴다

코디네이터 지시는 "schema에서 삭제 → drizzle-kit이 DROP 생성(0051)"이었고 판단 조건은 "tsc 전량 통과"였다. 실측 결과 **tsc가 아니라 런타임이 막는다**:

- 심볼 소비처(grep `noteRunPolicy`, src·scripts): `src/notes/policy-store.ts` 1파일(12회) + schema 1. tsc만 보면 policy-store 하나를 옮기면 끝나 보인다.
- 그러나 `createTestDb`(`tests/helpers/db.ts:7-17`)는 `drizzle/*.sql`을 **전량** PGlite에 적용한다. 0051에 `DROP TABLE "note_run_policy"`가 들어가는 순간 표가 없는 DB로 모든 테스트가 돈다. `policy-store`를 import하는 런타임 경로는 src·scripts 12파일(`scripts/note-run.ts`·`src/notes/drain-notes.ts`·`src/app/api/{authors/[id]/{author-identity,refresh/logic,reverify/logic},institutions/[id]/refresh/logic,notes/policy/{logic,route}}.ts`·`src/app/{authors,institutions}/[slug]/page.tsx`·`src/classify/section-write.ts`·`src/notes/policy-client.ts`)이고, 표를 직접 읽는 테스트가 6파일(`tests/notes/{policy-store,drain-notes}.test.ts`·`tests/api/{author-refresh,author-reverify,institution-refresh}.test.ts`·`tests/db/journey-schema.test.ts`) + 간접 1(`tests/api/notes-policy-run-now.test.ts`) — 전부 `relation "note_run_policy" does not exist`로 빨개진다. 이 소비처를 걷어내는 것은 T10의 범위(스펙 §2 은퇴 목록)다.
- 게다가 같은 generate에서 표 하나가 사라지고 표 둘이 생기면 drizzle-kit이 **"llm_policy는 note_run_policy의 rename인가?"를 대화형으로 묻는다** — 비대화형 실행자가 멈춘다. 추가만 하는 0051은 이 질문이 안 나온다.

그래서: **0051 = 새 표 2 + job_runs 컬럼 3 + 백필(note_run_policy → llm_policy · enabled=false → job_policy 14행, R3)**, `noteRunPolicy` export는 `@deprecated` 주석과 함께 존치. **T10 인계**(이 태스크 끝 "T10 인계" 절)에서 소비처 삭제 → export 삭제 → `npm run db:generate -- --name drop_note_run_policy` → `0052`(DROP 한 문장). 백필은 0051에 있으므로 "백필이 DROP 앞"이라는 순서 계약은 파일 순서(0051 < 0052)로 지켜진다. 실DB는 코디네이터가 사이클 끝에 0051·0052를 **함께** 적용하므로 백필이 읽는 행은 적용 시점의 최신값이다.

#### ⚑ 결정: 검사관 A8/B9(R34→R3) — 0051 백필은 `note_run_policy.enabled=false`를 `job_policy` 14행으로도 옮긴다

원안 Step 8은 "enabled은 옮기지 않는다"고 적었고 Step 7 테스트는 그 반대(job_policy 무행)를 핀했다. 그런데 skeleton 판정 R3(코디네이터)는 "꺼 둔 러너가 병합으로 켜지지 않게" enabled=false일 때 `job_policy`에 JOB_IDS 14개 전부 `enabled=false` 행을 넣으라고 못박는다 — T2(정책 로더)가 이미 이 모양을 읽는 테스트를 전제한다. 회차 예산 3종(limit_per_run·enrich_limit_per_run·verify_limit_per_run)은 여전히 옮기지 않는다(단위가 달라 시간당 칸에 넣으면 뜻이 바뀐다) — **바뀌는 것은 enabled 한 칸뿐**이다. 아래 Step 7·8을 이 절대로 뒤집는다(원래 "무행"을 핀하던 자리를 "14행 enabled=false"로 교체 — 새 `it`을 늘리지 않는다, 완료 조건의 +16 tests/+2 files는 그대로).

**Files:**
- Create:
  - `src/jobs/ids.ts` — 잡 id·과거 잡 이름·상태 어휘 정본(순수, import 0개)
  - `drizzle/0051_job_runner.sql`(+ drizzle-kit 산출 `drizzle/meta/0051_snapshot.json` · `drizzle/meta/_journal.json` idx 51 항목)
  - `tests/jobs/ids.test.ts` — 어휘 핀 + 순수성 트립와이어
  - `tests/db/job-runner-schema.test.ts` — 0051 실증(표 왕복·기본값·job_runs 확장·백필 4계약 — "값 이관" 계약에 job_policy 14행 R3 포함)
- Modify(소스):
  - `src/db/schema.ts`
    - `:1043-1046` `NOTE_RUNNER_FAIL_COOLDOWN_MS` 머리주석(앵커 문구 "종전엔 OS 60분 틱이 그 간격을 대신 줬다") — "OS 60분 틱" 잔여 주석 현행화(스펙 §1 죽은 것 목록·R41). 이 파일은 이미 T1 소유라 여기서 고친다(T10 주석 현행화 표에는 올리지 않는다) — 같은 R41의 `src/notes/failure-cooldown.ts:5`·그 테스트 `:4`는 T1 소관이 아니라 손대지 않는다(T10 몫으로 남는다).
    - `:2` import 줄 뒤(앵커 `import { pgTable, text, timestamp, integer, uuid, jsonb, primaryKey, check, boolean, doublePrecision, unique, index, type AnyPgColumn } from "drizzle-orm/pg-core";`) — `../jobs/ids` import 1줄 추가
    - `:1054-1055` noteRunPolicy 머리주석(앵커 `// ── F-2 노트 러너 정책 — OS 스케줄은 고정 틱, "무엇을 할지"는 이 한 행이 정한다(웹에서 편집) ──`) 뒤에 은퇴 예고 주석 3줄
    - `:1089-1090` noteRunPolicy 닫는 줄(앵커 `  resetAt: timestamp("reset_at"),` 바로 다음 `});`) 뒤에 `llmPolicy`·`jobPolicy` 블록 삽입
    - `:1092-1120` §10 블록 전체(앵커 시작 `// ── §10 운영 자동화 — 잡 실행 이력` · 끝 `  index("job_runs_job_started_idx").on(t.job, t.startedAt),\n]);`) — `JOB_RUN_STATUSES` 별칭화 + `jobRuns.job`·`status` enum 교체 + 컬럼 3 추가
    - (줄 번호는 초안 시점 실측값이고 **앵커 문자열이 정본**이다.)
- Modify(테스트 — 기존 핀 갱신):
  - `tests/db/journey-schema.test.ts` — `:25`(앵커 `expect([...JOB_RUN_STATUSES]).toEqual(["ok", "failed", "blocked", "aborted"]);`) 5어휘로
- Delete: 없음.
- **무접촉(의도된 제외):**
  - `tests/db/schema.test.ts` — 이 파일은 초기 표(papers·highlights·CWC) 왕복만 핀하고 job_runs·정책 표를 전혀 보지 않는다(실측 `:3` import 목록). 마이그레이션별 실증은 `tests/db/<사이클>-schema.test.ts`가 관례(journey-schema·concept-layer-schema)라 0051도 새 파일에 둔다. 컴파일 체크(`const _dbCheck: Db = …`)는 스키마가 늘어도 그대로 통과한다.
  - `tests/db/journey-schema.test.ts:72-86` "note_run_policy — paused_reason…" 케이스 — 표가 T10까지 존치하므로 그대로 초록. T10이 지운다.
  - `tests/db/concept-layer-schema.test.ts:30`(`expect(jobRuns.job.enumValues).toContain("curate")`) — `curate`는 JOB_IDS에 있으므로 그대로 초록.
  - `src/ops/schedule.ts` `JOB_INTERVAL_DAYS`·`JobName` — 키 11개(weekly·cwc·github·conferences·s2·authors·rebuild·judge·evolution·curate·notes)가 전부 새 `JOB_RUN_NAMES`에 들어 있어 `recordRun(db, job: JobName)`의 insert가 그대로 타입 통과(실측 `src/ops/job-runs.ts:50`·`src/ops/run-weekly.ts:26`). 파생 교체는 T10.
  - `src/ops/job-runs.ts` `failureStreakOf` — `partial`을 어떻게 셀지는 생산자(T7)가 생길 때 정한다. 이 태스크는 어휘만 연다(`partial` 행을 쓰는 코드 0).
  - `src/db/schema.ts:989-993` paperNotes.effort 주석의 `note_run_policy.effort` 언급 — 역사 주석 정리는 T10/T11.

**Interfaces:**
- Consumes: 없음(사이클 첫 태스크). 기존 실물만 읽는다 — `createTestDb`(`tests/helpers/db.ts:7`) · `LLM_PROVIDERS`·`LlmProvider`(`src/db/schema.ts:1027-1028`) · 구 표 `note_run_policy` 컬럼(`provider`·`fallback`·`model`·`effort`·`codex_model`·`window_start_hour`·`window_end_hour`·`paused_reason`('limit:<provider>' — 생산자 `src/notes/drain-notes.ts:95`)·`reset_at`).
- Produces(skeleton Interfaces T1 그대로 + 표시한 보강):
  - `src/jobs/ids.ts`: `JOB_IDS`(14, 계약 순서) · `type JobId` · `JOB_STATUSES = ["ok","partial","failed","blocked","aborted"]` · `type JobRunStatus` · `LEGACY_JOB_NAMES = ["weekly","evolution","notes"]` · `type LegacyJobName` · `JOB_RUN_NAMES`(= JOB_IDS ∪ LEGACY, job_runs.job enum) · `type JobRunName = JobId | LegacyJobName` · **보강** `isJobId(x: unknown): x is JobId`(T3 `parseSignal`의 `run:<jobId>`·T8 `[id]` 라우트 검증이 같은 가드를 쓰게 — 두 벌 방지).
  - `src/db/schema.ts`:
    - `llmPolicy`(표 `llm_policy`): `id` text pk default 'default' · `provider` enum LLM_PROVIDERS default claude · `fallback` bool default true · `claudeModel`·`claudeEffort`·`codexModel`·`codexEffort` text null · `windowStartHour`·`windowEndHour` int default 0 · `dailyCap` int null · `pausedClaudeUntil`·`pausedCodexUntil` timestamp null(**null = 정지 아님**) · `updatedAt`.
    - `jobPolicy`(표 `job_policy`): `jobId` text pk enum JOB_IDS · `enabled` bool default true · `perHour`·`intervalDays` int null · `provider`(enum LLM_PROVIDERS — DDL은 text, 타입만 좁힘)·`model`·`effort` text null · `manualRequestedAt` timestamp null · `updatedAt`.
    - `jobRuns.job` enum = `JOB_RUN_NAMES` · `jobRuns.status` enum = `JOB_STATUSES`(+partial) · `jobRuns.unitCount` int not null default 0 · `jobRuns.provider`·`jobRuns.model` text null(provider는 enum 없음 — judge가 `ollama`를 기록할 수 있게).
    - `JOB_RUN_STATUSES`(= `JOB_STATUSES` 같은 배열 별칭) · `JobRunStatus`(ids.ts 재수출) — 기존 이름 유지.
    - `noteRunPolicy` — **존치(@deprecated, T10 삭제)**.
  - `drizzle/0051_job_runner.sql` — CREATE TABLE 2 + ADD COLUMN 3 + `backfill(0051)` INSERT 2(llm_policy 1행 + R3의 job_policy 최대 14행).

---

- [ ] **Step 0: 기준선 실측(브랜치·tsc·스위트·저널)**

```bash
git branch --show-current          # master면 → git switch -c job-runner (이 사이클 전체가 한 브랜치)
git status --short                 # 기대: "?? .claude/" "?? output/" 둘뿐(둘 다 커밋 금지 대상)
npx tsc --noEmit                   # 기대: 출력 없음(오류 0)
npx vitest run --maxWorkers=4 2>&1 | tail -6   # "Tests  N0 passed"·"Test Files  F0 passed" 기록(기대 2873 / 294)
tail -c 200 drizzle/meta/_journal.json         # 기대: 마지막 idx 50 · tag "0050_curate_buckets"
ls src/jobs 2>&1                               # 기대: No such file or directory(이 태스크가 연다)
grep -rn "noteRunPolicy" src scripts | wc -l   # 기대: 13(schema 1 + policy-store 12) — 위 ⚑ 결정의 재료
```

- [ ] **Step 1: 실패 테스트 — 잡 id·상태 어휘 핀**

`tests/jobs/ids.test.ts` 신설(`tests/jobs/` 디렉터리도 이 태스크가 연다 — T3·T10의 `tests/jobs/*`가 뒤따른다).

```ts
/**
 * 잡 id 정본(실행 구조 리뉴얼 §2·§5) — src/jobs/ids.ts의 값·순서 핀 + 순수성 트립와이어.
 *
 * 왜 핀하나: 이 배열이 job_policy.job_id·job_runs.job의 TS enum이고, 신호 `run:<jobId>`·API `[id]`·
 * 레지스트리 키가 전부 이 한 벌을 본다. 이름 하나가 바뀌면 과거 job_runs 행과 job_policy 행이 조용히
 * 고아가 된다(text 컬럼이라 DB는 막지 않는다).
 *
 * 왜 순수성까지 보나: schema.ts(drizzle-kit이 경로 별칭 없이 읽는다)와 "use client" 컴포넌트(레지스트리
 * 메타 경유)가 둘 다 이 파일을 import한다. 여기에 import가 하나라도 생기면 drizzle-kit generate가
 * `@/` 해석 실패로 멈추거나, 클라 번들이 서버 모듈을 끌고 간다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import {
  JOB_IDS, JOB_STATUSES, LEGACY_JOB_NAMES, JOB_RUN_NAMES, isJobId,
} from "@/jobs/ids";

describe("잡 id 정본", () => {
  it("JOB_IDS 14개 — 계약 순서 그대로, 중복 없음", () => {
    expect([...JOB_IDS]).toEqual([
      "note", "suggest", "enrich", "verify.benchmark", "verify.author", "verify.institution",
      "curate", "judge", "cwc", "github", "conferences", "s2", "authors", "rebuild",
    ]);
    expect(new Set(JOB_IDS).size).toBe(JOB_IDS.length);
  });

  it("상태 5어휘 — partial은 blocked·failed와 다른 칸이다(부분 실패는 백오프 없이 다음 틱)", () => {
    expect([...JOB_STATUSES]).toEqual(["ok", "partial", "failed", "blocked", "aborted"]);
  });

  it("job_runs 이름 = JOB_IDS ∪ 과거 이름 3(weekly·evolution·notes) — 둘은 겹치지 않는다", () => {
    expect([...LEGACY_JOB_NAMES]).toEqual(["weekly", "evolution", "notes"]);
    for (const legacy of LEGACY_JOB_NAMES) expect((JOB_IDS as readonly string[]).includes(legacy)).toBe(false);
    expect([...JOB_RUN_NAMES]).toEqual([...JOB_IDS, ...LEGACY_JOB_NAMES]);
    // 0051 이전 job_runs enum 11값이 전부 남아 있어야 과거 행이 타입 밖으로 떨어지지 않는다.
    for (const old of ["weekly", "cwc", "github", "conferences", "s2", "authors", "rebuild", "judge", "evolution", "notes", "curate"])
      expect(JOB_RUN_NAMES as readonly string[]).toContain(old);
  });

  it("isJobId — 현행 id만 참(과거 이름·대소문자 변형·비문자열은 거짓)", () => {
    for (const id of JOB_IDS) expect(isJobId(id)).toBe(true);
    expect(isJobId("weekly")).toBe(false);
    expect(isJobId("notes")).toBe(false);
    expect(isJobId("Verify.Author")).toBe(false);
    expect(isJobId("")).toBe(false);
    expect(isJobId(undefined)).toBe(false);
    expect(isJobId(7)).toBe(false);
  });

  it("ids.ts는 import가 0개다(drizzle-kit·클라 번들 양쪽이 읽는 순수 상수 모듈)", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src", "jobs", "ids.ts"), "utf8");
    expect(src).not.toMatch(/^\s*import\s/m);
    expect(src).not.toMatch(/\brequire\(/);
  });
});
```

- [ ] **Step 2: 실행 → 빨강 확인**

```bash
npx vitest run --maxWorkers=4 tests/jobs/ids.test.ts
# 기대: FAIL — "Failed to resolve import "@/jobs/ids"" (모듈 없음)
```

- [ ] **Step 3: 최소 구현 — `src/jobs/ids.ts` → 초록 → 커밋 #1**

```ts
/**
 * 잡 id 정본(실행 구조 리뉴얼 스펙 §2·§5) — **순수 상수 모듈, import 0개**.
 *
 * 왜 여기 따로 두나: 이 배열 한 벌을 schema.ts(job_policy.job_id·job_runs.job enum), 레지스트리 메타
 * (클라 번들), 순수 스케줄러, 신호 파서(`run:<jobId>`), API `[id]` 검증이 모두 읽는다.
 *   - schema.ts에 두면 "use client" 화면이 id 하나 얻으려고 drizzle pg-core까지 끌고 간다.
 *   - registry-meta.ts(화면 문구)에 두면 schema.ts가 화면 문구 모듈을 import하는 역방향이 된다.
 * drizzle-kit은 schema.ts를 따라 이 파일도 번들해 읽는데 경로 별칭(`@/`)을 풀지 못한다 — 그래서 이
 * 파일은 아무것도 import하지 않는다(tests/jobs/ids.test.ts가 핀).
 */

/** 현행 잡 14개(스펙 §2 표 순서 — LLM 8 → 수확 6). 화면 순서는 registry-meta의 JOB_ORDER가 따로 정한다. */
export const JOB_IDS = [
  "note", "suggest", "enrich", "verify.benchmark", "verify.author", "verify.institution",
  "curate", "judge", "cwc", "github", "conferences", "s2", "authors", "rebuild",
] as const;
export type JobId = (typeof JOB_IDS)[number];

/** 신호 `run:<jobId>`·API 경로 `[id]`처럼 **밖에서 온 문자열**을 잡 id로 받을 때의 유일한 가드. */
export function isJobId(x: unknown): x is JobId {
  return typeof x === "string" && (JOB_IDS as readonly string[]).includes(x);
}

/**
 * job_runs.job에만 남는 과거 이름 — 과거 행을 읽기 위해서만 존치한다(새 행은 T7 데몬 교체 이후 JOB_IDS만 쓴다).
 *   weekly = 은퇴한 주간 묶음 회차 · evolution = 은퇴한 진화 제안 잡 · notes = 구 노트 러너 회차(→ note).
 * 나머지 구 이름(cwc·github·conferences·s2·authors·rebuild·judge·curate)은 현행 id와 철자가 같아 JOB_IDS가 받는다.
 */
export const LEGACY_JOB_NAMES = ["weekly", "evolution", "notes"] as const;
export type LegacyJobName = (typeof LEGACY_JOB_NAMES)[number];

/** job_runs.job의 값 집합(text enum — DDL 없음, TS 타입만 좁힌다). */
export const JOB_RUN_NAMES = [...JOB_IDS, ...LEGACY_JOB_NAMES] as const;
export type JobRunName = JobId | LegacyJobName;

/**
 * 잡 회차 종결 어휘(스펙 §5) — ok=성공 · partial=일부 단위 실패/한도 전 중단(백오프 없이 다음 틱)
 * · failed=회차 실패(백오프 대상) · blocked=공급자 한도(실패 아님) · aborted=기동 시 좌초 종결.
 * 화면 라벨·색은 src/jobs/status-vocab.ts(T2) 한 벌.
 */
export const JOB_STATUSES = ["ok", "partial", "failed", "blocked", "aborted"] as const;
export type JobRunStatus = (typeof JOB_STATUSES)[number];
```

```bash
npx vitest run --maxWorkers=4 tests/jobs/ids.test.ts   # 기대: 5 passed
npx tsc --noEmit                                       # 기대: 출력 없음
```

커밋 메시지 파일 `.superpowers/sdd/2026-09-23-job-runner/cm-T1-1.txt`(Write 도구 — BOM 없음):

```
feat(jobs): 잡 id 정본 — JOB_IDS 14·과거 이름 3·상태 5어휘(partial 신설)

schema·레지스트리 메타(클라)·스케줄러·신호 파서·API가 같은 한 벌을 읽어야 해서 import 0개의
순수 모듈로 뺐다 — schema.ts에 두면 클라가 drizzle를 끌고 가고, drizzle-kit은 @/ 별칭을 못 푼다.
과거 이름(weekly·evolution·notes)은 job_runs 과거 행을 읽기 위해서만 남긴다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/jobs/ids.ts tests/jobs/ids.test.ts
git commit -F .superpowers/sdd/2026-09-23-job-runner/cm-T1-1.txt
```

- [ ] **Step 4: 실패 테스트 — 0051 표·컬럼 실증 + 기존 상태 어휘 핀 갱신**

(a) `tests/db/journey-schema.test.ts:25` 한 줄 교체(앵커 `expect([...JOB_RUN_STATUSES]).toEqual(["ok", "failed", "blocked", "aborted"]);`):

```ts
    // 실행 구조 리뉴얼 0051 — partial 신설(정본 src/jobs/ids.ts JOB_STATUSES; 이 이름은 같은 배열의 별칭).
    expect([...JOB_RUN_STATUSES]).toEqual(["ok", "partial", "failed", "blocked", "aborted"]);
```

(b) `tests/db/job-runner-schema.test.ts` 신설(선례: `tests/db/concept-layer-schema.test.ts` — 0049의 실증과 같은 층). 백필 describe는 Step 7에서 덧붙인다.

```ts
/**
 * 실행 구조 리뉴얼 0051(스펙 §4) — llm_policy·job_policy 두 표와 job_runs 확장(unit_count·provider·
 * model·status partial)이 실제 DDL로 PGlite에 먹히는가 + note_run_policy → llm_policy 백필이 값을
 * 옮기는가. createTestDb가 drizzle/*.sql을 파일명 정렬로 전량 돌리므로(tests/helpers/db.ts:7-17)
 * 여기가 0051의 실증이다.
 *
 * job_policy를 따로 못박는 이유: T2 로더는 "행이 없으면 메타 기본값, 저장 시 upsert"라서 pk 충돌
 * 동작(onConflictDoUpdate)이 곧 저장 계약이다. llm_policy 기본값을 못박는 이유: 창 0·0(=하루 종일)과
 * 정지 칸 null(=정지 아님)이 T3 판정의 전제다 — 구 표의 기본 창 0·8(밤에만)과 다르다.
 */
import { describe, it, expect } from "vitest";
import { eq, sql } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import {
  llmPolicy, jobPolicy, jobRuns, LLM_PROVIDERS, JOB_RUN_STATUSES,
} from "@/db/schema";
import { JOB_IDS, JOB_STATUSES, JOB_RUN_NAMES } from "@/jobs/ids";

describe("잡 러너 어휘(0051 — 전부 text enum, DDL 불변)", () => {
  it("job_runs.job = JOB_RUN_NAMES · status = JOB_STATUSES(별칭 JOB_RUN_STATUSES는 같은 배열)", () => {
    expect([...jobRuns.job.enumValues]).toEqual([...JOB_RUN_NAMES]);
    expect([...jobRuns.status.enumValues]).toEqual([...JOB_STATUSES]);
    expect(JOB_RUN_STATUSES).toBe(JOB_STATUSES); // 값 두 벌 금지 — 참조가 같아야 한다
  });

  it("job_policy.job_id = JOB_IDS(과거 이름은 정책을 못 가진다) · provider 칸은 공급자 어휘", () => {
    expect([...jobPolicy.jobId.enumValues]).toEqual([...JOB_IDS]);
    expect([...llmPolicy.provider.enumValues]).toEqual([...LLM_PROVIDERS]);
    expect([...jobPolicy.provider.enumValues]).toEqual([...LLM_PROVIDERS]);
  });
});

describe("llm_policy(0051)", () => {
  it("빈 insert = 기본 행 — claude·폴백 켜짐·모델/effort 전부 CLI 기본(null)·창 0·0·상한 없음·정지 아님", async () => {
    const db = await createTestDb();
    expect(await db.select().from(llmPolicy)).toEqual([]); // 빈 DB에는 행이 없다(로더가 만든다 — T2)
    const [row] = await db.insert(llmPolicy).values({}).returning();
    expect(row).toMatchObject({
      id: "default", provider: "claude", fallback: true,
      claudeModel: null, claudeEffort: null, codexModel: null, codexEffort: null,
      windowStartHour: 0, windowEndHour: 0, dailyCap: null,
      pausedClaudeUntil: null, pausedCodexUntil: null,
    });
    expect(row.updatedAt).toBeInstanceOf(Date);
    // 싱글턴 — 같은 id 두 번째 insert는 pk가 거절한다.
    await expect(db.insert(llmPolicy).values({})).rejects.toThrow();
  });
});

describe("job_policy(0051)", () => {
  it("잡 id 하나 = 한 행 — 켜짐·나머지 null(= 메타 기본·전역 상속) · pk 중복 거절", async () => {
    const db = await createTestDb();
    const [row] = await db.insert(jobPolicy).values({ jobId: "verify.author" }).returning();
    expect(row).toMatchObject({
      jobId: "verify.author", enabled: true, perHour: null, intervalDays: null,
      provider: null, model: null, effort: null, manualRequestedAt: null,
    });
    expect(row.updatedAt).toBeInstanceOf(Date);
    await expect(db.insert(jobPolicy).values({ jobId: "verify.author" })).rejects.toThrow();
  });

  it("저장 = upsert(onConflictDoUpdate) — T2 saveJobPolicy·requestManual이 기대는 동작", async () => {
    const db = await createTestDb();
    const at = new Date("2026-09-23T05:00:00Z");
    for (const perHour of [3, 8]) {
      await db.insert(jobPolicy).values({ jobId: "enrich", perHour, manualRequestedAt: at })
        .onConflictDoUpdate({ target: jobPolicy.jobId, set: { perHour, manualRequestedAt: at, updatedAt: new Date() } });
    }
    const rows = await db.select().from(jobPolicy).where(eq(jobPolicy.jobId, "enrich"));
    expect(rows).toHaveLength(1);
    expect(rows[0].perHour).toBe(8);
    expect(rows[0].manualRequestedAt?.toISOString()).toBe(at.toISOString());
  });
});

describe("job_runs 확장(0051)", () => {
  it("unit_count 기본 0 · provider/model 기본 null — 과거 이름(weekly·notes) 행도 그대로 들어간다", async () => {
    const db = await createTestDb();
    const [legacy] = await db.insert(jobRuns).values({ job: "weekly" }).returning();
    expect(legacy.unitCount).toBe(0);
    expect(legacy.provider).toBeNull();
    expect(legacy.model).toBeNull();
    const [notes] = await db.insert(jobRuns).values({ job: "notes", status: "blocked" }).returning();
    expect(notes.status).toBe("blocked");
    const cols = await db.execute<{ column_name: string }>(
      sql`select column_name from information_schema.columns where table_name = 'job_runs'`,
    );
    const names = cols.rows.map((r) => r.column_name);
    for (const c of ["unit_count", "provider", "model"]) expect(names).toContain(c);
  });

  it("새 잡 id·partial·단위 수·실제 답한 공급자/모델 왕복(provider는 enum 없음 — judge의 ollama도 받는다)", async () => {
    const db = await createTestDb();
    const [run] = await db.insert(jobRuns).values({
      job: "verify.author", status: "partial", ok: false, unitCount: 3,
      provider: "codex", model: "gpt-6-astra", summary: { verified: 2, failed: 1 },
    }).returning();
    expect(run).toMatchObject({
      job: "verify.author", status: "partial", unitCount: 3, provider: "codex", model: "gpt-6-astra",
    });
    const [judge] = await db.insert(jobRuns).values({ job: "judge", provider: "ollama", model: "qwen3:14b" }).returning();
    expect(judge.provider).toBe("ollama");
  });
});
```

```bash
npx vitest run --maxWorkers=4 tests/db/job-runner-schema.test.ts tests/db/journey-schema.test.ts
# 기대: FAIL — job-runner-schema: "Cannot read properties of undefined (reading 'enumValues')"(llmPolicy·jobPolicy 없음)
#        · jobRuns 케이스는 unitCount가 undefined(drizzle가 모르는 키를 버린다)·information_schema에 unit_count 없음 · journey-schema :25는
#        "expected [ 'ok', 'failed', 'blocked', 'aborted' ] to deeply equal [ 'ok', 'partial', … ]"
```

- [ ] **Step 5: 최소 구현 — `src/db/schema.ts`**

(a) `:2` import 줄(앵커 `import { pgTable, text, timestamp, integer, uuid, jsonb, primaryKey, check, boolean, doublePrecision, unique, index, type AnyPgColumn } from "drizzle-orm/pg-core";`) **바로 다음 줄**에 추가. 상대 경로인 이유는 파일 머리주석 그대로 — drizzle-kit은 `@/`를 못 푼다(schema.ts의 첫 로컬 import다).

```ts
// 잡 id·상태 어휘 정본(실행 구조 리뉴얼 §2·§5). 상대 경로인 이유: drizzle-kit이 이 파일을 번들할 때 `@/` 별칭을 풀지 못한다.
import { JOB_IDS, JOB_RUN_NAMES, JOB_STATUSES } from "../jobs/ids";
```

(a2) "OS 60분 틱" 잔여 주석 현행화(스펙 §1 죽은 것 목록·R41 — 4곳 중 T7이 `scripts/note-run.ts:350`을 이미 갈아 치운다; 나머지 셋 중 `src/db/schema.ts`는 이 태스크가 이미 소유한 파일이라 여기서 고친다. `src/notes/failure-cooldown.ts:5`·그 테스트 `:4`는 T1 소관이 아니다 — 손대지 않고 T10으로 넘긴다). 앵커(`NOTE_RUNNER_FAIL_COOLDOWN_MS` 머리주석, 현재 `:1043-1046`) 문장 전체를 아래로 치환 — "OS 60분 틱"이 이 사이클이 되살리는 잡 러너 자체의 "틱"(R38·§10 §10 머리주석의 "틱 단위(60분) 묶음")과 같은 말로 읽혀 헷갈리는 것을 막는다:

old(앵커, 4줄):
```ts
/** 논문 하나가 실패한 뒤 그 논문을 다시 시도하기까지의 억제 시간(프로세스 내 기억 — DB 컬럼 아님).
 *  실패한 논문은 노트가 안 생겨 **다음 선별에도 또 뽑히므로**, 억제가 없으면 결정적으로 실패하는
 *  1편이 백오프 없는 연속 LLM 호출을 만든다(종전엔 OS 60분 틱이 그 간격을 대신 줬다 — 같은 리듬을
 *  프로세스 안으로 옮긴 값이다). run_now·resume은 "사람이 지금 다시 해 보라 했다"라 억제를 비운다. */
```

new:
```ts
/** 논문 하나가 실패한 뒤 그 논문을 다시 시도하기까지의 억제 시간(프로세스 내 기억 — DB 컬럼 아님).
 *  실패한 논문은 노트가 안 생겨 **다음 선별에도 또 뽑히므로**, 억제가 없으면 결정적으로 실패하는
 *  1편이 백오프 없는 연속 LLM 호출을 만든다(종전엔 OS 스케줄러가 60분마다 새 프로세스를 띄워 그
 *  간격을 대신 줬다 — 실행 구조 리뉴얼의 잡 러너 "틱"과는 다른, 이미 사라진 기동 방식이다).
 *  run_now·resume은 "사람이 지금 다시 해 보라 했다"라 억제를 비운다. */
```

(b) `:1054-1055`(앵커 `// 단일 행: id는 항상 'default'(싱글턴 — upsert로만 갱신).` — noteRunPolicy 바로 위 두 번째 주석 줄) 다음에 3줄 추가:

```ts
// @deprecated 실행 구조 리뉴얼(2026-09-23): llm_policy·job_policy(아래)가 대체한다. 0051이 이 행을 llm_policy로
//   백필하고, T10이 소비처(src/notes/policy-store.ts 등)를 걷어낸 뒤 이 export를 지워 0052가 DROP한다.
//   **새 코드는 이 표를 읽지도 쓰지도 않는다**(PGlite 테스트가 전 마이그레이션을 돌려 T10 전까지 표가 살아 있어야 한다).
```

(c) noteRunPolicy 닫는 줄(앵커 `  resetAt: timestamp("reset_at"),` 다음 줄 `});`) **뒤**, `// ── §10 운영 자동화 — 잡 실행 이력` **앞**에 삽입:

```ts

// ── 실행 구조 리뉴얼(2026-09-23 · 스펙 §4) — 공급자 정책 1행 + 잡별 정책 ─────────────────
// note_run_policy(위)를 대체한다. 두 표로 가르는 이유: "어느 공급자·모델로 부르나 · 언제 조용히 하나 ·
// 하루 몇 번까지"는 LLM 잡 전부가 공유하는 한 벌이고(J3 전역), "켜짐 · 시간당 상한 · 주기 · 덮어쓰기"는
// 잡마다 다르다. 구 표는 잡별 예산을 컬럼으로 늘어놓아(limit·enrich·verify) 잡이 늘 때마다 컬럼이 늘었고,
// 검증 3종이 예산 하나를 앞에서부터 소진하는 기아를 만들었다(스펙 §1 — 저자 검증 0/113).

/** 공급자 정책(한 행 'default'). 읽기·쓰기·검증은 src/jobs/policy.ts(T2) 한 곳 — 행이 없으면 로더가 기본 행을 만든다. */
export const llmPolicy = pgTable("llm_policy", {
  id: text("id").primaryKey().default("default"),
  provider: text("provider", { enum: LLM_PROVIDERS }).notNull().default("claude"), // 주 공급자
  fallback: boolean("fallback").notNull().default(true), // 주 호출이 죽거나 한도면 보조 공급자로 1회
  // 공급자별 모델·effort 칸을 **따로** 둔다 — 구 표는 effort 한 칸을 두 공급자가 공유해 claude 어휘가 codex
  // 호출로 그대로 샜다(스펙 §1). null = 그 CLI 기본. 허용 어휘는 src/notes/llm-provider.ts 한 벌(T2 검증기)
  // — DB는 text만 안다.
  claudeModel: text("claude_model"),   // null | sonnet | opus
  claudeEffort: text("claude_effort"), // null | low | medium | high | xhigh | max
  codexModel: text("codex_model"),     // null = CODEX_DEFAULT_MODEL
  codexEffort: text("codex_effort"),   // null | codex 허용 어휘(T2가 llm-provider.ts에 확정)
  // 조용한 시간 창(로컬 시, start 포함·end 제외). **start == end = 하루 종일**(새 기본 0·0 — 구 표 기본
  // 0·8은 "밤에만"이었다). start > end면 자정을 넘긴다. usesWindow 잡(배치·주기)만 지킨다.
  windowStartHour: integer("window_start_hour").notNull().default(0),
  windowEndHour: integer("window_end_hour").notNull().default(0),
  dailyCap: integer("daily_cap"), // usesProvider 잡 호출 합의 일일 상한(자정 리셋). null = 상한 없음
  // 공급자별 한도 정지(blocked ≠ failed). **null = 정지 아님**, 값 = 그 시각까지 정지 — 지나면 판정이 스스로
  // 통과한다(자동 재개). 칸이 둘인 이유: claude가 막혀도 codex 잡·Ollama(judge)·수확은 계속 돈다(스펙 §3).
  pausedClaudeUntil: timestamp("paused_claude_until"),
  pausedCodexUntil: timestamp("paused_codex_until"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/** 잡별 정책(pk = 잡 id). 행이 없으면 레지스트리 기본값(src/jobs/registry-meta.ts)으로 읽고 저장 시 upsert한다
 *  — 회차 예산 3종(구 표)은 "회당 편수"라 "시간당"으로 옮기면 뜻이 바뀌어 0051이 백필하지 않는다(스펙 §4).
 *  유일한 예외는 enabled: 구 행이 꺼져 있었으면(enabled=false) 0051이 JOB_IDS 14개 전부에 enabled=false
 *  행을 심는다(R3 — 검사관 A8/B9, 꺼 둔 러너가 이 병합으로 조용히 켜지지 않게). */
export const jobPolicy = pgTable("job_policy", {
  jobId: text("job_id", { enum: JOB_IDS }).primaryKey(),
  enabled: boolean("enabled").notNull().default(true),
  perHour: integer("per_hour"),           // 즉시·배치 잡의 시간당 상한. null = 메타 기본
  intervalDays: integer("interval_days"), // 주기 잡 간격(일). null = 메타 기본
  // 덮어쓰기(J3 "다르게"). null = 전역(llm_policy) 상속. model·effort는 **유효 provider(이 칸, 없으면 전역)**의
  // 어휘로 읽는다 — 해석은 T2 loadJobPolicies 한 곳.
  provider: text("provider", { enum: LLM_PROVIDERS }),
  model: text("model"),
  effort: text("effort"),
  // 수동 실행 대기 표지 — [지금 실행]이 찍고 데몬이 소비하며 지운다. NOTIFY `run:<id>`가 유실돼도 30초
  // 안전망이 이 칸을 보고 집어 간다(구 run_now_requested의 잡별 판).
  manualRequestedAt: timestamp("manual_requested_at"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
```

(d) §10 블록 교체 — 앵커 `// ── §10 운영 자동화 — 잡 실행 이력 ────────────────────────────────────────────`부터 `  index("job_runs_job_started_idx").on(t.job, t.startedAt),` 다음 `]);`까지(현 `:1092-1120`)를 아래로 통째 교체. `ok`·`summary`·`startedAt`·`finishedAt`·인덱스는 **바이트 그대로** 두고(스냅숏 무변), 바뀌는 것은 머리주석·어휘 두 줄·enum 두 곳·컬럼 3 추가뿐이다.

```ts
// ── §10 운영 자동화 — 잡 실행 이력 ────────────────────────────────────────────
// 잡 회차의 실행 사실 기록(§6.5 ④ 예외 아님 — 재계산 불가한 사실). 상태 탭 신선도 판정(잡별 마지막 성공)과
// 이력 표의 단일 원천. 실행 구조 리뉴얼(0051)부터 즉시·배치 잡은 단위마다가 아니라 **60분 묶음 행** 하나에
// 누적하고(unit_count), 주기 잡은 회차 1행이다(스펙 §5 — 행 폭증 방지).
/** 잡 회차 종결 어휘 — 정본은 src/jobs/ids.ts `JOB_STATUSES`(ok·partial·failed·blocked·aborted). 이 이름은 기존
 *  소비자를 위한 **같은 배열의 별칭**이다 — 값을 두 벌 두지 않는다(tests/db/job-runner-schema.test.ts가 참조 동일성 핀). */
export const JOB_RUN_STATUSES = JOB_STATUSES;
export type { JobRunStatus } from "../jobs/ids";

export const jobRuns = pgTable("job_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  // 잡 이름 = JOB_IDS ∪ LEGACY_JOB_NAMES(weekly·evolution·notes — 과거 행 존치, 새 행은 T7 이후 JOB_IDS만).
  // text enum이라 DDL이 없다 — 값 집합은 TS 타입만 좁힌다. 신선도 간격은 schema가 아니라 잡 메타가 답한다.
  job: text("job", { enum: JOB_RUN_NAMES }).notNull(),
  startedAt: timestamp("started_at").notNull().defaultNow(),
  finishedAt: timestamp("finished_at"), // 미완(진행 중·크래시)이면 null
  ok: boolean("ok").notNull().default(false), // 무예외 완료 = true. 신선도는 ok=true만 센다.
  summary: jsonb("summary").$type<Record<string, unknown>>().notNull().default({}), // 수확 카운트·에러 메시지
  // 회차 종결 상태(§3.2·§8). 기존 `ok` boolean과 **동기**로 기록한다 — 생산 지점은 recordRun 한 곳
  // (ok→'ok', throw→'failed')이고 blocked(한도 일시정지·T9)·aborted(기동 시 좌초 종결·T10)는 러너가 쓴다.
  // 기본 'ok'인 이유는 과거 행 백필이다(신규 행은 recordRun이 종료 시 덮어쓴다 — 진행 중 행은
  // status가 아니라 finished_at null로 식별한다). `ok`는 소비자가 다 옮길 때까지 유지(§13 이월).
  // 0051: + partial(일부 단위 실패·한도 전 중단 — 백오프 없이 다음 틱. 생산자는 실행 구조 리뉴얼 T7).
  status: text("status", { enum: JOB_STATUSES }).notNull().default("ok"),
  // 이 행이 처리한 단위 수(논문·개념·제안·저자·기관·인용 — 잡 메타의 unit). 주기 잡은 회차가 센 수,
  // 즉시·배치 잡은 60분 묶음에 누적한 수. 과거 행은 0(세지 않았다 — 지어내지 않는다).
  unitCount: integer("unit_count").notNull().default(0),
  // **실제 답한** 공급자·모델(폴백이 답했으면 보조 쪽 — 스펙 §1 provenance 오류의 교정). enum을 걸지 않는
  // 이유: judge(Ollama)도 같은 칸에 'ollama'를 적는다. 수확 잡·과거 행은 null.
  provider: text("provider"),
  model: text("model"),
}, (t) => [
  // 신선도/이력 조회는 (job, startedAt desc) — 잡별 최근 성공을 빠르게.
  index("job_runs_job_started_idx").on(t.job, t.startedAt),
]);
```

```bash
npx tsc --noEmit   # 기대: 출력 없음 — JobName(schedule.ts) 11키가 전부 JOB_RUN_NAMES 안이라 recordRun insert 통과
```

- [ ] **Step 6: 0051 마이그레이션 생성·검증 → 초록 → 커밋 #2**

```bash
npm run db:generate -- --name job_runner
# 기대: "Your SQL migration file ➜ drizzle\0051_job_runner.sql 🚀"
# ⚠ drizzle-kit이 rename 여부를 **물으면** 답하지 말고 Ctrl-C로 중단할 것 — 이 태스크의 변경은 추가뿐이라
#   질문이 나오면 schema.ts 편집이 잘못된 것이다(noteRunPolicy를 지웠거나 컬럼 이름 오타). 확인 후 다시 돌린다.
```

산출 검증(바이트가 아니라 **문장 집합**을 확인한다 — 표 사이 순서는 drizzle-kit 산출 그대로 둔다):

```bash
ls drizzle/meta/0051_snapshot.json                         # 존재해야 한다
tail -c 200 drizzle/meta/_journal.json                     # idx 51 · tag "0051_job_runner"
grep -c "statement-breakpoint" drizzle/0051_job_runner.sql # 기대: 4(문장 5개 — CREATE TABLE 2 + ADD COLUMN 3)
grep -n "CREATE TABLE" drizzle/0051_job_runner.sql         # job_policy · llm_policy 2줄
grep -n "ADD COLUMN" drizzle/0051_job_runner.sql           # job_runs 3줄(unit_count·provider·model)
grep -n "DROP\|RENAME\|note_run_policy" drizzle/0051_job_runner.sql   # 기대: 0줄(⚑ 결정 — DROP은 T10의 0052)
```

기대 내용 5문장(생성물이 이와 다르면 schema.ts를 고쳐 **다시 생성**한다 — drizzle-kit이 낸 DDL을 손으로 고쳐 맞추지 않는다. 생성물을 되돌릴 때는 `drizzle/0051_job_runner.sql`·`drizzle/meta/0051_snapshot.json`을 지우고 `_journal.json`의 idx 51 항목을 걷어낸 뒤 재생성):

```sql
CREATE TABLE "job_policy" (
	"job_id" text PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"per_hour" integer,
	"interval_days" integer,
	"provider" text,
	"model" text,
	"effort" text,
	"manual_requested_at" timestamp,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "llm_policy" (
	"id" text PRIMARY KEY DEFAULT 'default' NOT NULL,
	"provider" text DEFAULT 'claude' NOT NULL,
	"fallback" boolean DEFAULT true NOT NULL,
	"claude_model" text,
	"claude_effort" text,
	"codex_model" text,
	"codex_effort" text,
	"window_start_hour" integer DEFAULT 0 NOT NULL,
	"window_end_hour" integer DEFAULT 0 NOT NULL,
	"daily_cap" integer,
	"paused_claude_until" timestamp,
	"paused_codex_until" timestamp,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "job_runs" ADD COLUMN "unit_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "job_runs" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "job_runs" ADD COLUMN "model" text;
```

```bash
npx vitest run --maxWorkers=4 tests/db/job-runner-schema.test.ts tests/db/journey-schema.test.ts tests/db/concept-layer-schema.test.ts tests/jobs/ids.test.ts
# 기대: 전부 passed(job-runner-schema 7 · ids 5 · journey·concept-layer 기존 수 그대로)
npx tsc --noEmit        # 기대: 출력 없음
npm run db:generate     # 기대: No schema changes, nothing to migrate
```

커밋 메시지 `.superpowers/sdd/2026-09-23-job-runner/cm-T1-2.txt`:

```
feat(schema): 0051 실행 구조 — llm_policy·job_policy 신설 · job_runs +unit_count·provider·model·partial

정책을 "공급자 한 벌(전역)"과 "잡별 행"으로 가른다. 구 표는 잡별 회차 예산을 컬럼으로 늘어놓아
검증 3종이 예산 하나를 앞에서부터 소진했고(저자 0/113), effort 한 칸을 두 공급자가 공유해 claude
어휘가 codex로 샜다. 공급자 정지도 칸을 둘로 — claude가 막혀도 codex·Ollama·수확은 돈다.

job_runs.provider는 "실제 답한" 공급자라 폴백의 provenance 오류를 고친다(enum 없음 — judge의
ollama도 받는다). note_run_policy는 아직 지우지 않는다: PGlite 테스트가 전 마이그레이션을 돌려
소비처 12파일이 T10까지 표를 필요로 한다 — DROP은 T10의 0052. 적용은 코디네이터(생성만).

곁들여 NOTE_RUNNER_FAIL_COOLDOWN_MS 머리주석의 "OS 60분 틱" 잔여 문구도 현행화(스펙 §1·R41) —
이 사이클이 되살리는 잡 러너 자체의 "틱"과 헷갈리지 않게 "OS 스케줄러가 60분마다 새 프로세스를
띄우던(이미 사라진) 기동 방식"으로 못박는다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/db/schema.ts drizzle/0051_job_runner.sql drizzle/meta/0051_snapshot.json drizzle/meta/_journal.json tests/db/job-runner-schema.test.ts tests/db/journey-schema.test.ts
git commit -F .superpowers/sdd/2026-09-23-job-runner/cm-T1-2.txt
```

- [ ] **Step 7: 실패 테스트 — 백필 4계약(값 이관 + job_policy 14행 R3 · 정지 사유 → 공급자별 until · 무행 무해)**

`tests/db/job-runner-schema.test.ts` 맨 아래에 덧붙이고, 파일 머리 import 블록에 아래 4줄을 추가한다(`import { describe, it, expect } from "vitest";` 앞):

```ts
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@/db/schema";
```

(`schema` 네임스페이스 import는 `drizzle(pg, { schema })`용 — 기존 named import와 공존한다. journey-schema.test.ts:11이 같은 공존 선례.)

덧붙일 본문:

```ts
/**
 * 백필은 **0051을 적용하는 순간 한 번** 도는 문장이라, createTestDb(빈 DB에 전량 적용) 경로에서는 옮길
 * 행이 없다. 그래서 **0050까지만 적용한 DB**(= 0051 직전 실DB의 모양)에 구 표 행을 심고 0051 파일을 통째로
 * 적용한다 — 문장을 테스트에 복사하지 않고 파일을 그대로 돌리는 것이 핵심이다(복사하면 SQL을 고쳐도
 * 테스트는 옛 문장을 계속 통과시킨다).
 *
 * createTestDb를 쓰지 않는 둘째 이유: T10의 0052가 note_run_policy를 DROP한 뒤에도 이 테스트는 살아
 * 있어야 한다 — 0051에서 멈추므로 뒤 마이그레이션에 영향받지 않는다. 시드도 같은 이유로 drizzle 심볼
 * (noteRunPolicy — T10이 지운다)이 아니라 raw SQL이다.
 */
const MIGRATIONS_DIR = path.join(process.cwd(), "drizzle");
const THIS_MIGRATION = "0051_job_runner.sql";
const BACKFILL_MARK = "backfill(0051)";

async function applyFile(pg: PGlite, file: string): Promise<void> {
  const text = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
  for (const stmt of text.split("--> statement-breakpoint")) await pg.exec(stmt);
}

/** 0050까지 적용한 PGlite — createTestDb(tests/helpers/db.ts:7-17)와 같은 적용 규칙(파일명 정렬·breakpoint 분할)을 0051 앞에서 멈춘다. */
async function dbBefore0051() {
  const pg = new PGlite();
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    if (f >= THIS_MIGRATION) break;
    await applyFile(pg, f);
  }
  return { pg, db: drizzle(pg, { schema }) };
}

describe("0051 백필 — note_run_policy 1행 → llm_policy 1행", () => {
  it("마커 문장은 정확히 1개(INSERT … SELECT) — 사라지거나 늘면 여기서 먼저 깨진다", () => {
    const text = fs.readFileSync(path.join(MIGRATIONS_DIR, THIS_MIGRATION), "utf8");
    const marked = text.split("--> statement-breakpoint").filter((s) => s.includes(BACKFILL_MARK));
    expect(marked).toHaveLength(1);
    expect(marked[0]).toMatch(/INSERT INTO "llm_policy"/);
    expect(text).not.toMatch(/DROP TABLE/); // DROP은 T10의 0052(⚑ 결정)
  });

  it("값 이관 — provider·fallback·model→claude_model·effort→claude_effort·codex_model·창 2칸, limit:claude → paused_claude_until = reset_at", async () => {
    const { pg, db } = await dbBefore0051();
    await pg.exec(`
      INSERT INTO "note_run_policy"
        ("id", "enabled", "limit_per_run", "enrich_limit_per_run", "verify_limit_per_run",
         "window_start_hour", "window_end_hour", "model", "effort", "provider", "fallback", "codex_model",
         "paused_reason", "paused_at", "reset_at")
      VALUES ('default', false, 7, 3, 2, 1, 7, 'sonnet', 'high', 'codex', false, 'gpt-5.5',
              'limit:claude', '2026-09-23 10:00:00', '2026-09-24 03:00:00')`);
    await applyFile(pg, THIS_MIGRATION);
    const rows = await db.select().from(llmPolicy);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: "default", provider: "codex", fallback: false,
      claudeModel: "sonnet", claudeEffort: "high", codexModel: "gpt-5.5",
      codexEffort: null,  // 구 effort는 claude 어휘였다 — codex 칸으로 복제하지 않는다(스펙 §1 누수의 교정)
      windowStartHour: 1, windowEndHour: 7,  // 사람이 고른 창은 그대로(새 기본 0·0으로 덮지 않는다)
      dailyCap: null, pausedCodexUntil: null,
    });
    expect(rows[0].pausedClaudeUntil?.toISOString()).toBe("2026-09-24T03:00:00.000Z");
    // job_policy — 회차 예산 3종(7·3·2)은 단위가 달라 옮기지 않지만(메타 기본값), enabled=false는 예외다
    // (R3 — ⚑ 결정 A8/B9): 꺼 둔 러너가 병합으로 조용히 켜지지 않도록 JOB_IDS 14개 전부에 enabled=false
    // 행을 심는다. 나머지 칸(perHour·intervalDays·provider·model·effort·manualRequestedAt)은 null(= 전역 상속).
    const jobRows = await db.select().from(jobPolicy);
    expect(jobRows).toHaveLength(JOB_IDS.length);
    expect(jobRows.map((r) => r.jobId).sort()).toEqual([...JOB_IDS].sort());
    for (const r of jobRows) {
      expect(r).toMatchObject({
        enabled: false, perHour: null, intervalDays: null, provider: null, model: null, effort: null,
        manualRequestedAt: null,
      });
    }
  });

  it("limit:codex에 reset_at 없음 → paused_codex_until = 적용 시각 + 1시간(수동 재개 칸이 없어 보수적 1시간) · enabled 미지정(기본 true)이면 job_policy는 비어 있다(R3 조건 미충족)", async () => {
    const { pg, db } = await dbBefore0051();
    await pg.exec(`
      INSERT INTO "note_run_policy" ("id", "paused_reason", "paused_at", "reset_at")
      VALUES ('default', 'limit:codex', '2026-09-23 10:00:00', NULL)`);
    await applyFile(pg, THIS_MIGRATION);
    // 세션 시간대와 무관하게 재기 위해 DB 안에서 localtimestamp와의 차를 잰다(now()가 timestamp 칸에 들어갈
    // 때와 같은 변환 규칙 — tests/db/pg-options.test.ts의 시간대 경고 참조).
    const res = await pg.query<{ secs: number; claude: string | null }>(`
      SELECT extract(epoch FROM ("paused_codex_until" - localtimestamp))::float8 AS secs,
             "paused_claude_until" AS claude
      FROM "llm_policy"`);
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].secs).toBeGreaterThan(3500);
    expect(res.rows[0].secs).toBeLessThanOrEqual(3600);
    expect(res.rows[0].claude).toBeNull();
    expect(await db.select().from(jobPolicy)).toEqual([]); // enabled 컬럼 미지정 → note_run_policy 기본 true → R3 불발동
  });

  it("구 표에 행이 없으면 llm_policy도 비어 있다(로더가 기본 행을 만든다 — T2) · 정지 아님 행은 두 칸 다 null · 두 경우 다 job_policy도 비어 있다", async () => {
    const empty = await dbBefore0051();
    await applyFile(empty.pg, THIS_MIGRATION);
    expect(await empty.db.select().from(llmPolicy)).toEqual([]);
    expect(await empty.db.select().from(jobPolicy)).toEqual([]); // 구 행 자체가 없다 — R3는 "옮길 값"이 있을 때만

    const plain = await dbBefore0051();
    // 구 기본 행(창 0·8) + 낡은 reset_at 잔재(사유는 null) — 사유가 없으면 정지로 읽지 않는다.
    await plain.pg.exec(`INSERT INTO "note_run_policy" ("id", "reset_at") VALUES ('default', '2026-09-01 00:00:00')`);
    await applyFile(plain.pg, THIS_MIGRATION);
    const [row] = await plain.db.select().from(llmPolicy);
    expect(row).toMatchObject({
      provider: "claude", fallback: true, claudeModel: null, claudeEffort: null, codexModel: null,
      windowStartHour: 0, windowEndHour: 8, pausedClaudeUntil: null, pausedCodexUntil: null,
    });
    expect(await plain.db.select().from(jobPolicy)).toEqual([]); // enabled 미지정 → 기본 true → R3 불발동
  });
});
```

```bash
npx vitest run --maxWorkers=4 tests/db/job-runner-schema.test.ts
# 기대: FAIL 4 — 마커 케이스 "expected [] to have a length of 1 but got +0",
#        값 이관 케이스 "expected [] to have a length of 1"(llm_policy 비어 있음) — job_policy 14행 단언까지
#        가지도 못한다(그 앞 toHaveLength(1)에서 이미 빨강),
#        limit:codex 케이스도 같은 이유로 llm_policy 단언에서 먼저 빨강,
#        무행 케이스는 첫 단언(llm_policy 빈 배열)은 통과하나 plain 쪽 row가 undefined라 toMatchObject 실패
```

- [ ] **Step 8: 최소 구현 — 백필 문장 덧대기 → 초록 → 커밋 #3**

`drizzle/0051_job_runner.sql` **맨 끝**(마지막 생성 문장 `ALTER TABLE "job_runs" ADD COLUMN "model" text;` 뒤)에 아래를 덧붙인다. 생성물 DDL은 한 글자도 바꾸지 않는다 — 데이터 문장이라 스냅숏과 무관하다(그래서 Step 8 끝의 `npm run db:generate`가 계속 "No schema changes"를 낸다).

```sql
--> statement-breakpoint
-- backfill(0051) note_run_policy 한 행 → llm_policy 한 행(스펙 §4). 규칙:
--   (1) provider·fallback·codex_model·창 2칸은 그대로. 창을 새 기본 0·0으로 덮지 않는다 — 사람이 고른 값이다.
--   (2) model → claude_model, effort → claude_effort. 구 표의 model은 claude 전용이었고 effort는 claude 어휘였다.
--       codex_effort는 NULL(= codex CLI 기본) — 구 effort를 복제하면 스펙 §1의 어휘 누수를 새 표로 옮긴다.
--   (3) paused_reason 'limit:<p>' → paused_<p>_until = COALESCE(reset_at, now() + 1시간). 새 표에는 "수동 재개까지"
--       칸이 없어(null = 정지 아님) 재설정 시각을 모르면 보수적으로 1시간 뒤 자동 재개한다 — 여전히 막혀 있으면
--       첫 호출이 다시 정지시킨다. 사유가 NULL이거나 형식이 다르면 정지로 읽지 않는다.
--   (4) limit_per_run·enrich_limit_per_run·verify_limit_per_run(회차 단위 예산 3종)은 옮기지 않는다 — job_policy의
--       per_hour/interval_days는 시간당·일 단위라 회차 숫자를 그대로 넣으면 뜻이 바뀐다(메타 기본값을 쓴다).
--       enabled만 예외(R3 — 검사관 A8/B9, 아래 둘째 INSERT): note_run_policy.enabled=false였으면 꺼 둔 러너가
--       이 병합만으로 조용히 켜지지 않도록 JOB_IDS 14개 전부에 enabled=false 행을 심는다. enabled=true(또는
--       구 행 없음)면 그 INSERT도 0행 — job_policy는 그대로 비어 있다(로더가 필요할 때 기본값을 읽는다).
--   (5) 구 행이 없으면 아무것도 넣지 않는다(로더가 기본 행을 만든다). 이미 행이 있으면 건드리지 않는다(재실행 안전).
--   note_run_policy DROP은 여기 없다 — 소비처가 걷히는 T10의 0052가 한다(파일 순서가 곧 "백필 → DROP" 순서).
INSERT INTO "llm_policy" (
	"id", "provider", "fallback", "claude_model", "claude_effort", "codex_model", "codex_effort",
	"window_start_hour", "window_end_hour", "daily_cap", "paused_claude_until", "paused_codex_until", "updated_at"
)
SELECT
	'default', n."provider", n."fallback", n."model", n."effort", n."codex_model", NULL,
	n."window_start_hour", n."window_end_hour", NULL,
	CASE WHEN n."paused_reason" = 'limit:claude' THEN COALESCE(n."reset_at", now() + interval '1 hour') END,
	CASE WHEN n."paused_reason" = 'limit:codex' THEN COALESCE(n."reset_at", now() + interval '1 hour') END,
	now()
FROM "note_run_policy" n
WHERE n."id" = 'default'
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
-- backfill(0051) note_run_policy.enabled=false → job_policy 14행 enabled=false(R3 — 검사관 A8/B9·규칙 (4) 참조).
--   JOB_IDS(src/jobs/ids.ts) 계약 순서 그대로 나열 — 과거 이름(weekly·evolution·notes)은 job_policy가 받지
--   않는다(정책은 현행 id만 가진다). 조건이 거짓이면(enabled=true 또는 구 행 없음) 0행 — job_policy는
--   그대로 비어 있고, 그건 "메타 기본값을 쓴다"는 뜻이라 옮기지 않은 것과 같은 결과다.
INSERT INTO "job_policy" ("job_id", "enabled")
SELECT unnest(ARRAY['note','suggest','enrich','verify.benchmark','verify.author','verify.institution',
                     'curate','judge','cwc','github','conferences','s2','authors','rebuild']), false
FROM "note_run_policy" n
WHERE n."id" = 'default' AND n."enabled" = false
ON CONFLICT ("job_id") DO NOTHING;
```

```bash
npx vitest run --maxWorkers=4 tests/db/job-runner-schema.test.ts   # 기대: 11 passed
npm run db:generate                                                 # 기대: No schema changes, nothing to migrate
grep -c "statement-breakpoint" drizzle/0051_job_runner.sql          # 기대: 6(문장 7개 — DDL 5 + 백필 2)
```

커밋 메시지 `.superpowers/sdd/2026-09-23-job-runner/cm-T1-3.txt`:

```
feat(schema): 0051 백필 — note_run_policy → llm_policy(공급자별 모델·effort·정지 칸으로) + job_policy(R3)

구 model·effort는 claude 전용 어휘였으므로 claude 칸으로만 옮기고 codex_effort는 CLI 기본(null)으로
둔다. limit:<p> 정지는 공급자별 until로 — 재설정 시각을 모르면 새 표에 "수동까지" 칸이 없어 1시간 뒤
자동 재개(여전히 막혀 있으면 첫 호출이 다시 세운다). 회차 예산 3종은 시간당 칸과 단위가 달라 옮기지
않는다(메타 기본값). enabled=false만 예외(R3 — 검사관 A8/B9): 꺼 둔 러너가 병합으로 조용히 켜지지
않도록 job_policy에 JOB_IDS 14개 enabled=false 행을 심는다. 테스트는 0050까지 적용한 DB에 구 행을
심고 0051 파일을 통째로 돌린다 — 문장 복사 없음, T10의 0052 DROP 뒤에도 유효.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add drizzle/0051_job_runner.sql tests/db/job-runner-schema.test.ts
git commit -F .superpowers/sdd/2026-09-23-job-runner/cm-T1-3.txt
```

- [ ] **Step 9: 관련 스위트 + 전량 + tsc**

```bash
npx vitest run --maxWorkers=4 tests/jobs/ids.test.ts tests/db/ tests/ops/job-runs.test.ts tests/ops/status-data.test.ts tests/notes/policy-store.test.ts tests/notes/drain-notes.test.ts tests/api/author-refresh.test.ts tests/api/author-reverify.test.ts tests/api/institution-refresh.test.ts tests/api/notes-policy-run-now.test.ts tests/notes/stage-names.test.ts
# 기대: 전부 passed — note_run_policy 소비 테스트 6+1파일이 초록인 것이 ⚑ 결정(DROP 연기)의 실증
npx vitest run --maxWorkers=4 2>&1 | tail -6
# 기대: Tests N0+16 passed · Test Files F0+2 passed (기준선 2873/294면 2889/296)
npx tsc --noEmit   # 기대: 출력 없음
git status --short # 기대: "?? .claude/" "?? output/"뿐
```

---

#### T2·T3 인계(계약 해석 — 이 태스크가 정한 것)
- `llm_policy.paused_<p>_until`: **null = 정지 아님**, 값 = 그 시각까지 정지(과거면 이미 풀림). 스펙 §3의 "reset_at 없으면 null=수동"은 칸 하나로 "정지 아님"과 "수동 재개까지"를 동시에 표현할 수 없어 성립하지 않는다 — T2 `pauseProvider(db, provider, until: Date|null)`의 `null` 인자 의미(예: 먼 미래 센티널 vs 보수적 now+1h)를 T2가 확정해야 한다(백필은 now+1h를 택했다).
- 창 `start == end` = 하루 종일(새 기본). 구 `run-policy.ts`의 창 판정이 start==end를 어떻게 읽는지와 무관하게 T3 `inWindow`는 이 규칙을 따른다.
- `job_policy.provider`는 TS enum(`LlmProvider | null`) — T2 `validateJobPolicyPatch`는 그 위에서 model/effort를 유효 provider 어휘로 검사한다.
- `isJobId`(ids.ts)가 외부 문자열 → JobId의 유일한 가드다(T3 `parseSignal`·T8 `[id]` 라우트).

#### T10 인계(이 태스크가 미룬 것)
1. `noteRunPolicy` 소비처 삭제(policy-store·run-policy·policy-client 등 은퇴 목록) → `src/db/schema.ts`의 `noteRunPolicy` 블록과 그 위 `@deprecated` 주석 3줄 삭제 → `npm run db:generate -- --name drop_note_run_policy` → 기대 산출 `DROP TABLE "note_run_policy" CASCADE;` 한 문장(새 표가 같이 생기지 않으므로 rename 질문 없음) → `drizzle/0052_drop_note_run_policy.sql`·`meta/0052_snapshot.json`·journal idx 52 커밋.
2. `tests/db/journey-schema.test.ts`의 "note_run_policy — paused_reason…" 케이스와 import의 `noteRunPolicy` 삭제. `tests/db/job-runner-schema.test.ts`의 백필 describe는 0051에서 멈추는 헬퍼라 **손대지 않아도 초록**이다.
3. 트립와이어(`tests/jobs/retired-names.test.ts`)의 `evolution` 금지어는 `src/jobs/ids.ts`의 `LEGACY_JOB_NAMES`(과거 job_runs 행 읽기용 값)와 충돌한다 — 이 파일(및 T2/T9의 "구" 라벨 표)을 허용 목록에 넣어야 한다.
4. "OS 60분 틱" 잔여 주석 현행화(스펙 §1·R41, 4곳) 중 **`src/db/schema.ts`는 이 태스크(T1)가 Step 5(a2)에서 이미 고쳤다** — T10 Step 15 주석 현행화 표에 `schema.ts` 줄을 넣지 않는다(넣으면 T1이 이미 바꾼 문장을 앵커로 잡아 매치 실패). 나머지 둘(`src/notes/failure-cooldown.ts:5`·그 테스트 `:4`)은 T1 소관 밖이라 손대지 않았다 — T10이 표에 그 둘만 추가한다.


---

### Task 2: 레지스트리 메타·상태 어휘·정책 로더

**목표:** 화면·데몬·API가 함께 읽는 **순수 상수 두 모듈**(`registry-meta.ts` 14잡 메타·ⓘ 세 줄 전문, `status-vocab.ts` 5어휘 라벨·색)과 **정책 두 표의 I/O 한 벌**(`policy.ts`: 로더·유효 정책 해석·저장·공급자 정지·수동 표지·입력 검증)을 만든다. 허용 어휘 표(모델·effort)는 `src/notes/llm-provider.ts` 한 곳에 확정한다.

**Files:**
- Create: `src/jobs/registry-meta.ts`
- Create: `src/jobs/status-vocab.ts`
- Create: `src/jobs/policy.ts`
- Modify: `src/notes/llm-provider.ts` — 머리 import 줄(`import { CODEX_DEFAULT_MODEL, LLM_PROVIDERS, type LlmProvider } from "@/db/schema";`, 7행) · `export const CODEX_PROMPT_PREFIX =` 문장(18~19행) 바로 뒤, `export type ProviderCommand = {` 앞에 어휘 표 삽입
- Modify: `src/app/api/notes/policy/logic.ts` — `export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;`(13행)을 `CLAUDE_EFFORTS` 재수출로(T9 은퇴 전까지 두 벌 금지)
- Test (Create): `tests/jobs/registry-meta.test.ts`, `tests/jobs/status-vocab.test.ts`, `tests/jobs/policy.test.ts`
- Test (Modify): `tests/notes/llm-provider.test.ts`(머리 import 블록 + 파일 끝 describe 1개), `tests/api/notes-policy-validate.test.ts`(import 줄 + 파일 끝 describe 1개)
- Delete: 없음

**Interfaces:**
- Consumes(T1): `JOB_IDS`·`type JobId`·`LEGACY_JOB_NAMES`·`type LegacyJobName`(`@/jobs/ids` — 순수) · `llmPolicy`·`jobPolicy` 표(`@/db/schema` — 컬럼명은 skeleton T1 그대로: `id, provider, fallback, claudeModel, claudeEffort, codexModel, codexEffort, windowStartHour, windowEndHour, dailyCap, pausedClaudeUntil, pausedCodexUntil, updatedAt` / `jobId, enabled, perHour, intervalDays, provider, model, effort, manualRequestedAt, updatedAt`) · `type JobRunStatus`(`@/db/schema`, `"partial"` 포함 5값 — R4 별칭 수용) · 기존 `LLM_PROVIDERS`·`type LlmProvider`·`CODEX_MODELS`(`@/db/schema`).
- Produces:
  - `src/notes/llm-provider.ts`: `CLAUDE_MODELS = ["sonnet","opus"] as const` · `CLAUDE_EFFORTS = ["low","medium","high","xhigh","max"] as const` · `CODEX_MODELS`(스키마 상수 **재수출** — 재선언 아님) · `CODEX_EFFORTS = ["minimal","low","medium","high","xhigh"] as const`(R7 — T5와 같은 표) · `PROVIDER_VOCAB: Record<LlmProvider, { models: readonly string[]; efforts: readonly string[] }>`.
  - `src/jobs/registry-meta.ts`: `type JobMode`·`type JobGroup`·`type JobMeta`(skeleton T2 형상 그대로, `cheapBacklog: boolean` 포함 — R40) · `JOB_META: Record<JobId, JobMeta>` · `JOB_ORDER: readonly JobId[]` · `export const LEGACY_JOB_LABELS: Record<LegacyJobName, string>`(weekly·evolution·notes — 판정 R19·R27, 리포의 옛 잡 라벨 표는 이 한 벌뿐) · `jobLabelOf(job: JobId | LegacyJobName): string`(판정 R27 — 리포의 잡 라벨 함수는 이것 하나, T7 `jobLabel`·T8 `runJobLabel`·T9 `/status jobLabel`은 이것을 import만 한다).
  - `src/jobs/status-vocab.ts`: `type StatusTone = "ok"|"warn"|"bad"|"muted"` · `STATUS_VOCAB: Record<JobRunStatus, { label: string; tone: StatusTone }>` · `IN_PROGRESS_VOCAB`(finished_at null 행) · `TONE_COLOR: Record<StatusTone, string>`(CSS 변수 — 판정 R27, 리포의 톤 색 표는 이것 한 벌뿐이라 T8 `labels.ts`는 자체 표 없이 이것을 import한다).
  - `src/jobs/policy.ts`: `type LlmPolicy` · `type JobPolicyRow` · `type EffectiveJobPolicy`(skeleton 그대로) · `type LlmPolicyPatch` · `type JobPolicyPatch` · `resolveJobPolicy(meta, row, llm)`(순수) · `loadLlmPolicy(db)` · `loadJobPolicyRows(db)` · `loadJobPolicies(db, llm?)` · `saveLlmPolicy(db, patch)` · `saveJobPolicy(db, jobId, patch)` · `pauseProvider(db, provider, until: Date|null, now = new Date())` · `resumeProvider(db, provider)` · `requestManual(db, jobId, now = new Date())` · `clearManual(db, jobId, seenAt?: Date)` · `validateLlmPolicyPatch(body)` · `validateJobPolicyPatch(jobId: string, body)` · `PROVIDER_PAUSE_UNKNOWN_RESET_MS` · `POLICY_BOUNDS`.

**결정 기록(이 태스크가 확정):**
- **codex effort 어휘 = `minimal|low|medium|high|xhigh`**(코디네이터 판정 R7 — codex CLI `model_reasoning_effort` 문서 어휘, 실측 확정은 스펙 §7). ⚠ 리포 안의 기존 근거와 **다르다**: `docs/superpowers/specs/2026-09-17-llm-provider-codex-design.md` §1(공식 문서 2026-09: low·medium(기본)·high·xhigh·max·ultra)·§3(화이트리스트 low|medium|high|xhigh|max, ultra 제외). R7이 계약이므로 R7을 따르고, 상수 주석에 이 차이를 남긴다(§7 실측이 뒤집으면 이 상수 한 줄 + 테스트 한 줄).
- 스킬레톤이 가리킨 "`llm-provider.ts`의 CLAUDE_MODELS/EFFORTS"는 **현재 그 파일에 없다**(claude 모델은 `logic.ts` 인라인 `"sonnet"|"opus"`, effort는 `logic.ts` `EFFORT_LEVELS`, codex 모델은 `schema.ts` `CODEX_MODELS`). 그래서 이 태스크가 `llm-provider.ts`에 표를 **신설**하고, 스키마 `CODEX_MODELS`는 재수출, `logic.ts` `EFFORT_LEVELS`는 새 상수를 가리키게 한다.
- 잡별 덮어쓰기는 **공급자 단위 묶음**: `model`·`effort`는 같은 patch에 `provider`가 있을 때만 받는다. `provider`가 오면 `model`·`effort`를 늘 함께 쓴다(안 오면 null = 그 공급자의 전역값). `provider: null`은 셋 다 지운다. (provider 없이 model만 두면 전역 공급자가 바뀌는 순간 "codex에 sonnet"이 조용히 생긴다.)
- `pauseProvider(…, until=null)`은 **now + 1시간**(R2 — null 컬럼 = 정지 아님, 탐침 재개). 공급자별 덮어쓰기.
- 정지 칸(`paused*`)·수동 표지(`manualRequestedAt`)는 저장 폼 필드가 아니다(검증이 거부). `updatedAt`은 **사람의 저장**(save* 두 함수)만 갱신한다. NOTIFY는 이 모듈이 보내지 않는다(DB I/O만 — 깨우기는 T7 라우트).
- 메타 기본 `enabled`는 14잡 전부 `true`(Global Constraints 기본값 표). `saveJobPolicy`·`requestManual`의 **insert 경로는 DB 기본값이 아니라 `JOB_META[jobId].defaults.enabled`를 명시**한다(기본 꺼짐 잡이 생겨도 저장 한 번이 잡을 조용히 켜지 않게). R3 백필 행(enabled=false)은 로더가 그대로 존중한다.
- 은퇴 이름 `evolution`·`weekly`·`notes`가 `registry-meta.ts`의 구 라벨 표(`export const LEGACY_JOB_LABELS`, 판정 R19·R27 — 리포에서 이 표는 이것 한 벌이고 `jobLabelOf`도 이것 하나)에 문자열로 남는다 — R5의 "화면 라벨 표" 허용 목록에 `src/jobs/registry-meta.ts`를 T9가 올려야 한다.
- `JobMeta.cheapBacklog: boolean`(판정 R40) — 웹 표의 backlog 계산은 싼 잡만 `hasWork(webCtx)`를 부른다: `note`·`suggest`·`verify.benchmark`·`verify.author`·`verify.institution`·`judge` = `true`, 나머지(`enrich`·`curate`·수확 6종) = `false`(T7이 false인 잡은 "—"로 그린다).

---

- [ ] **Step 0: T1 전제 확인(없으면 멈추고 보고)**

```bash
grep -n "export const llmPolicy\|export const jobPolicy\|pausedCodexUntil\|manualRequestedAt" src/db/schema.ts
grep -n "JOB_IDS\|export type JobId\|LEGACY_JOB_NAMES\|export type LegacyJobName" src/jobs/ids.ts
grep -n "JOB_RUN_STATUSES\|JOB_STATUSES\|export type JobRunStatus" src/db/schema.ts
```
Expected: `llmPolicy`·`jobPolicy`·두 컬럼·`JOB_IDS`·`JobId`·`LEGACY_JOB_NAMES`·`LegacyJobName`·`JobRunStatus`가 보이고, 상태 상수에 `"partial"`이 들어 있다. `JobRunStatus` 타입명이 다르면 아래 `status-vocab.ts`의 `import type { JobRunStatus }`만 실제 이름으로 바꾼다(값·계약 무변).

- [ ] **Step 1: 어휘 표 실패 테스트**

`tests/notes/llm-provider.test.ts` 머리 import 블록

```ts
import {
  buildProviderCommand, providerLabel, resolveCodexExecutable, readProviderFlags, otherProvider, CODEX_PROMPT_PREFIX,
} from "@/notes/llm-provider";
```
을 다음으로 교체:

```ts
import {
  buildProviderCommand, providerLabel, resolveCodexExecutable, readProviderFlags, otherProvider, CODEX_PROMPT_PREFIX,
  CLAUDE_MODELS, CLAUDE_EFFORTS, CODEX_MODELS, CODEX_EFFORTS, PROVIDER_VOCAB,
} from "@/notes/llm-provider";
import { CODEX_MODELS as SCHEMA_CODEX_MODELS, LLM_PROVIDERS } from "@/db/schema";
```

같은 파일 끝에 추가:

```ts
// 실행 구조 리뉴얼 T2 — 정책 검증(src/jobs/policy.ts)·화면이 읽는 허용 어휘 표 한 벌.
describe("llm-provider/허용 어휘 표", () => {
  it("claude 모델·effort(claude -p --model/--effort가 받는 값)", () => {
    expect([...CLAUDE_MODELS]).toEqual(["sonnet", "opus"]);
    expect([...CLAUDE_EFFORTS]).toEqual(["low", "medium", "high", "xhigh", "max"]);
  });
  it("codex 모델은 스키마 화이트리스트 그 자체(재선언 아님)", () => {
    expect(CODEX_MODELS).toBe(SCHEMA_CODEX_MODELS);
  });
  it("codex effort는 코디네이터 판정 R7 어휘 — max·ultra는 codex 칸 밖", () => {
    expect([...CODEX_EFFORTS]).toEqual(["minimal", "low", "medium", "high", "xhigh"]);
    expect(CODEX_EFFORTS as readonly string[]).not.toContain("max");
    expect(CODEX_EFFORTS as readonly string[]).not.toContain("ultra");
  });
  it("PROVIDER_VOCAB는 공급자마다 위 상수를 가리킨다(키 = LLM_PROVIDERS)", () => {
    expect(Object.keys(PROVIDER_VOCAB).sort()).toEqual([...LLM_PROVIDERS].sort());
    expect(PROVIDER_VOCAB.claude.models).toBe(CLAUDE_MODELS);
    expect(PROVIDER_VOCAB.claude.efforts).toBe(CLAUDE_EFFORTS);
    expect(PROVIDER_VOCAB.codex.models).toBe(CODEX_MODELS);
    expect(PROVIDER_VOCAB.codex.efforts).toBe(CODEX_EFFORTS);
  });
});
```

`tests/api/notes-policy-validate.test.ts` — import 줄 `import { validatePolicyPatch, isResumeRequest } from "@/app/api/notes/policy/logic";`을 다음으로 교체:

```ts
import { validatePolicyPatch, isResumeRequest, EFFORT_LEVELS } from "@/app/api/notes/policy/logic";
import { CLAUDE_EFFORTS } from "@/notes/llm-provider";
```

같은 파일 끝에 추가:

```ts
// 실행 구조 리뉴얼 T2 — 이 파일이 T9에서 은퇴할 때까지 effort 어휘는 llm-provider.ts 한 벌이다.
describe("EFFORT_LEVELS 원천", () => {
  it("구 정책 API의 EFFORT_LEVELS는 CLAUDE_EFFORTS 그 자체다", () => {
    expect(EFFORT_LEVELS).toBe(CLAUDE_EFFORTS);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/notes/llm-provider.test.ts tests/api/notes-policy-validate.test.ts`
Expected: FAIL — 새 export가 없어 `TypeError: CLAUDE_MODELS is not iterable` 류(또는 `expected undefined to be …`), `EFFORT_LEVELS` `toBe` 불일치(`Object.is` 실패). 기존 케이스는 초록.

- [ ] **Step 3: 어휘 표 구현**

`src/notes/llm-provider.ts` 7행 `import { CODEX_DEFAULT_MODEL, LLM_PROVIDERS, type LlmProvider } from "@/db/schema";` →

```ts
import { CODEX_DEFAULT_MODEL, CODEX_MODELS, LLM_PROVIDERS, type LlmProvider } from "@/db/schema";
```

`export const CODEX_PROMPT_PREFIX =\n  "텍스트로 바로 답하세요. …";` 문장 바로 뒤(`export type ProviderCommand = {` 앞)에 삽입:

```ts
// ── 허용 어휘 표(실행 구조 리뉴얼 §4 — 정책 검증·화면이 읽는 한 벌) ─────────────────────────
// 왜 여기인가: 이 값들은 곧 이 모듈이 조립하는 CLI 인자(`--model`·`--effort`·`-m`·`-c model_reasoning_effort=`)의
// 허용 범위다 — 명령을 만드는 곳과 "무엇을 넣어도 되는가"가 갈라지면 한쪽만 고쳐져 CLI가 거부하는 값이 저장된다.
// 종전엔 claude 모델이 정책 API에 인라인("sonnet"|"opus"), effort가 같은 파일 EFFORT_LEVELS, codex 모델이 스키마에
// 흩어져 있었다. codex 모델은 스키마가 원천(구 화면 옵션 테스트가 그 값을 핀)이라 재수출만 한다.

/** `claude -p --model <m>` 허용값. null(미전달) = CLI 기본(Opus). */
export const CLAUDE_MODELS = ["sonnet", "opus"] as const;
/** `claude -p --effort <e>` 허용값(claude --help 확인 — 구 정책 API EFFORT_LEVELS와 같은 값). null = 플래그 미전달. */
export const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
/** codex `-m <model>` 허용값 — 스키마 화이트리스트 재수출(값 한 벌). null = CODEX_DEFAULT_MODEL. */
export { CODEX_MODELS };
/**
 * codex `-c model_reasoning_effort="<e>"` 허용값 — 실행 구조 리뉴얼 코디네이터 판정 R7(codex CLI 문서 어휘,
 * 실측 확정은 스펙 §7 운영 절차). ⚠ 공급자 이중화 설계(2026-09-17) §1·§3은 low|medium|high|xhigh|max(ultra 제외)를
 * 적었다 — 두 근거가 갈리는 값은 `minimal`(여기만)·`max`(설계 문서만)다. 실측이 뒤집으면 이 한 줄과
 * tests/notes/llm-provider.test.ts 한 줄만 고친다(검증·화면은 PROVIDER_VOCAB를 거쳐 따라온다).
 * claude와 상수를 따로 두는 이유: 두 CLI의 어휘는 각자 바뀐다 — 공유하면 한쪽 값이 다른 CLI로 샌다.
 */
export const CODEX_EFFORTS = ["minimal", "low", "medium", "high", "xhigh"] as const;
/** 공급자 → 허용 모델·effort. 정책 검증(src/jobs/policy.ts)이 "그 공급자의 칸에 그 공급자의 값만"을 이 표로 판정한다. */
export const PROVIDER_VOCAB: Record<LlmProvider, { models: readonly string[]; efforts: readonly string[] }> = {
  claude: { models: CLAUDE_MODELS, efforts: CLAUDE_EFFORTS },
  codex: { models: CODEX_MODELS, efforts: CODEX_EFFORTS },
};
```

`src/app/api/notes/policy/logic.ts` — 8행 `import { notifyNoteRunner } from "@/notes/notify";` 뒤에 한 줄 추가:

```ts
import { CLAUDE_EFFORTS } from "@/notes/llm-provider";
```

12~13행

```ts
/** `claude -p --effort <level>`가 받는 값(claude --help 확인). null이면 플래그를 아예 넘기지 않는다. */
export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
```
→
```ts
/** `claude -p --effort <level>`가 받는 값 — 원천은 llm-provider.ts CLAUDE_EFFORTS(실행 구조 리뉴얼 T2). null이면 플래그 미전달. */
export const EFFORT_LEVELS = CLAUDE_EFFORTS;
```

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run tests/notes/llm-provider.test.ts tests/api/notes-policy-validate.test.ts tests/home/note-policy-options.test.ts`
Expected: PASS(기존 "effort 5단계 허용"·"ultra 거부" 케이스 포함 전부 초록 — 구 정책 API의 값 집합은 무변).

- [ ] **Step 5: 메타 실패 테스트 — `tests/jobs/registry-meta.test.ts` 생성**

```ts
/**
 * 잡 레지스트리 메타 전수 핀(실행 구조 리뉴얼 §2·§9 "레지스트리 전수 핀") + 클라 번들 트립와이어.
 *
 * 왜 표로 못박나: 이 표를 화면(ⓘ 세 줄·표 순서)·데몬(모드·창·공급자 판정)·이력(라벨)이 함께 읽는다.
 * mode와 defaults 형상이 어긋나면(주기 잡에 perHour) 판정이 조용히 "할 일 없음"으로 떨어지고 tsc는 못 잡는다.
 * describe 문장의 주기·창·즉시 여부가 메타 값과 갈라지는 것도 여기서 잡는다(화면이 거짓말을 하게 되는 경로).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { JOB_IDS, LEGACY_JOB_NAMES } from "@/jobs/ids";
import { JOB_META, JOB_ORDER, LEGACY_JOB_LABELS, jobLabelOf } from "@/jobs/registry-meta";
import { FRESHNESS_SOURCES, SOURCE_LABEL } from "@/ops/schedule";

describe("JOB_META 전수", () => {
  it("키 = JOB_IDS, 각 행의 id = 키", () => {
    expect(Object.keys(JOB_META).sort()).toEqual([...JOB_IDS].sort());
    for (const id of JOB_IDS) expect(JOB_META[id].id).toBe(id);
  });

  it("라벨·단위·describe 세 줄이 비어 있지 않고 라벨은 겹치지 않는다", () => {
    const labels = JOB_IDS.map((id) => JOB_META[id].label);
    expect(new Set(labels).size).toBe(labels.length);
    for (const id of JOB_IDS) {
      const m = JOB_META[id];
      expect(m.label.trim()).not.toBe("");
      expect(m.unit.trim()).not.toBe("");
      for (const k of ["what", "when", "why"] as const) {
        expect(m.describe[k].trim().length, `${id}.${k}`).toBeGreaterThan(10);
      }
    }
  });

  it("그룹·모드 표(스펙 §2)", () => {
    expect(Object.fromEntries(JOB_IDS.map((id) => [id, `${JOB_META[id].group}·${JOB_META[id].mode}`]))).toEqual({
      note: "llm·immediate", suggest: "llm·immediate", enrich: "llm·batch",
      "verify.benchmark": "llm·batch", "verify.author": "llm·batch", "verify.institution": "llm·batch",
      curate: "llm·periodic", judge: "llm·batch",
      cwc: "harvest·periodic", github: "harvest·periodic", conferences: "harvest·periodic",
      s2: "harvest·periodic", authors: "harvest·periodic", rebuild: "harvest·periodic",
    });
  });

  it("기본값 표(Global Constraints) — mode별 형상: periodic은 intervalDays만, 나머지는 perHour만", () => {
    expect(Object.fromEntries(JOB_IDS.map((id) => [id, JOB_META[id].defaults]))).toEqual({
      note: { enabled: true, perHour: 20 }, suggest: { enabled: true, perHour: 20 }, enrich: { enabled: true, perHour: 10 },
      "verify.benchmark": { enabled: true, perHour: 5 }, "verify.author": { enabled: true, perHour: 5 },
      "verify.institution": { enabled: true, perHour: 5 },
      curate: { enabled: true, intervalDays: 7 }, judge: { enabled: true, perHour: 60 },
      cwc: { enabled: true, intervalDays: 7 }, github: { enabled: true, intervalDays: 7 },
      conferences: { enabled: true, intervalDays: 14 }, s2: { enabled: true, intervalDays: 7 },
      authors: { enabled: true, intervalDays: 7 }, rebuild: { enabled: true, intervalDays: 7 },
    });
    for (const id of JOB_IDS) {
      const { mode, defaults } = JOB_META[id];
      if (mode === "periodic") {
        expect(Number.isInteger(defaults.intervalDays) && defaults.intervalDays! > 0, id).toBe(true);
        expect(defaults.perHour, id).toBeUndefined();
      } else {
        expect(Number.isInteger(defaults.perHour) && defaults.perHour! > 0, id).toBe(true);
        expect(defaults.intervalDays, id).toBeUndefined();
      }
    }
  });

  it("usesProvider 규칙 — 수확·judge(Ollama)만 false", () => {
    for (const id of JOB_IDS) {
      const m = JOB_META[id];
      expect(m.usesProvider, id).toBe(m.group === "llm" && id !== "judge");
    }
  });

  it("usesWindow 규칙 — 즉시 잡·수확·judge는 창을 안 지킨다", () => {
    for (const id of JOB_IDS) {
      const m = JOB_META[id];
      expect(m.usesWindow, id).toBe(m.group === "llm" && m.mode !== "immediate" && id !== "judge");
    }
  });

  it("cheapBacklog(판정 R40) — 웹 표 backlog 계산 대상(즉시·검증 잡+judge)만 true, 나머지는 T7이 '—'로 그린다", () => {
    expect(Object.fromEntries(JOB_IDS.map((id) => [id, JOB_META[id].cheapBacklog]))).toEqual({
      note: true, suggest: true, enrich: false,
      "verify.benchmark": true, "verify.author": true, "verify.institution": true,
      curate: false, judge: true,
      cwc: false, github: false, conferences: false, s2: false, authors: false, rebuild: false,
    });
  });

  it("단위 표 — 주기 잡은 회차", () => {
    expect(Object.fromEntries(JOB_IDS.map((id) => [id, JOB_META[id].unit]))).toEqual({
      note: "논문", suggest: "논문", enrich: "개념",
      "verify.benchmark": "제안", "verify.author": "저자", "verify.institution": "기관",
      curate: "회차", judge: "인용",
      cwc: "회차", github: "회차", conferences: "회차", s2: "회차", authors: "회차", rebuild: "회차",
    });
  });

  it("describe.when이 기본 주기·창·모드와 같은 말을 한다", () => {
    for (const id of JOB_IDS) {
      const m = JOB_META[id];
      if (m.mode === "periodic") expect(m.describe.when, id).toContain(`${m.defaults.intervalDays}일`);
      else expect(m.describe.when, id).toContain("시간당 상한");
      if (m.mode === "immediate") expect(m.describe.when, id).toContain("즉시");
      if (m.usesWindow) expect(m.describe.when, id).toContain("조용한 시간 창 안에서");
      else expect(m.describe.when, id).not.toContain("조용한 시간 창 안에서");
    }
  });
});

describe("JOB_ORDER", () => {
  it("JOB_IDS의 순열이고 LLM 그룹이 수확 그룹보다 앞에 모여 있다", () => {
    expect([...JOB_ORDER].sort()).toEqual([...JOB_IDS].sort());
    expect(new Set(JOB_ORDER).size).toBe(JOB_ORDER.length);
    const groups = JOB_ORDER.map((id) => JOB_META[id].group);
    expect(groups.indexOf("harvest")).toBe(groups.lastIndexOf("llm") + 1);
  });
});

describe("LEGACY_JOB_LABELS — 옛 잡 라벨 표 한 벌(판정 R19·R27)", () => {
  it("LEGACY_JOB_NAMES 전부를 키로 가지고, 리포에 이 표가 유일하다(T7·T8·T9는 이것을 import만 한다)", () => {
    expect(Object.keys(LEGACY_JOB_LABELS).sort()).toEqual([...LEGACY_JOB_NAMES].sort());
    expect(LEGACY_JOB_LABELS).toEqual({
      weekly: "주간 전체(구)", evolution: "진화 제안(구)", notes: "노트 러너(구)",
    });
  });
});

describe("jobLabelOf — 이력 표 라벨(구 값 포함, 판정 R27 — 리포의 잡 라벨 함수는 이것 하나)", () => {
  it("현행 잡은 메타 라벨, 구 값은 LEGACY_JOB_LABELS", () => {
    expect(jobLabelOf("note")).toBe(JOB_META.note.label);
    expect(jobLabelOf("verify.author")).toBe(JOB_META["verify.author"].label);
    expect(jobLabelOf("weekly")).toBe(LEGACY_JOB_LABELS.weekly);
    expect(jobLabelOf("evolution")).toBe(LEGACY_JOB_LABELS.evolution);
    expect(jobLabelOf("notes")).toBe(LEGACY_JOB_LABELS.notes);
  });

  it("계약 밖 값(부패 데이터·프로토타입 키)도 조용히 지우지 않고 그대로 돌려준다", () => {
    // 타입은 JobId | LegacyJobName이지만, job_runs.job은 사람이 만든 텍스트 컬럼이라 실행 시 오염될 수 있다 —
    // 아래 두 값은 계약 밖이라 as never로 강제해 그 방어를 확인한다(다른 초안의 "weekly" as never와 같은 관례).
    expect(jobLabelOf("zzz" as never)).toBe("zzz");
    expect(jobLabelOf("toString" as never)).toBe("toString"); // 프로토타입 키가 라벨로 새지 않는다
  });

  it("신선도 카드 라벨(SOURCE_LABEL)과 같은 이름을 쓴다", () => {
    for (const s of FRESHNESS_SOURCES) expect(JOB_META[s].label).toBe(SOURCE_LABEL[s]);
  });
});

describe("클라 번들 규율", () => {
  it("registry-meta·status-vocab·ids는 drizzle·@/db를 값으로 import하지 않는다(\"use client\"가 이 파일들만 본다)", () => {
    for (const rel of ["src/jobs/registry-meta.ts", "src/jobs/status-vocab.ts", "src/jobs/ids.ts"]) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
      const valueImports = [...src.matchAll(/^\s*import\s+(?!type\s)[^;]*?from\s+"([^"]+)"/gm)].map((m) => m[1]);
      expect(valueImports.filter((m) => m.includes("drizzle") || m.startsWith("@/db")), rel).toEqual([]);
    }
  });
});
```

- [ ] **Step 6: 실패 확인**

Run: `npx vitest run tests/jobs/registry-meta.test.ts`
Expected: FAIL — `Failed to resolve import "@/jobs/registry-meta" from "tests/jobs/registry-meta.test.ts". Does the file exist?`

- [ ] **Step 7: 메타 구현 — `src/jobs/registry-meta.ts` 생성**

```ts
/**
 * 잡 레지스트리의 **순수 상수 절반**(실행 구조 리뉴얼 설계 §2 · §6 "클라 번들 규율").
 *
 * 왜 둘로 쪼개나: /status/jobs 화면(클라 컴포넌트)이 잡 이름·ⓘ 세 줄·기본값을 그려야 하는데, 실행 절반
 * (src/jobs/registry.ts — hasWork·runOne·runRound)은 drizzle·러너 모듈을 끌고 와 브라우저 번들에 실을 수 없다.
 * 그래서 "무엇이 있고 어떻게 설명하나"는 여기, "어떻게 돌리나"는 registry.ts가 `JobDef = JobMeta & {…}`로
 * 이 표를 덮는다. 잡 추가 = ids.ts 1값 + 여기 1행 + registry.ts 1행(kind 디스패치 관례).
 *
 * ⚠ 값 import 금지(drizzle·@/db) — tests/jobs/registry-meta.test.ts가 소스를 읽어 핀한다.
 * describe 세 줄은 화면 ⓘ의 **전문**이다. 문장의 근거는 각 잡이 부르는 함수의 머리주석(행마다 출처 표기).
 * 사람이 바꾸는 숫자(시간당 상한)는 문장에 적지 않고, 주기(N일)는 적되 defaults와 같아야 한다(테스트가 대조).
 */
import type { JobId, LegacyJobName } from "./ids";

export type JobMode = "immediate" | "batch" | "periodic";
export type JobGroup = "llm" | "harvest";
export type JobMeta = {
  id: JobId;
  group: JobGroup;
  mode: JobMode;
  /** 표 이름(이력·신선도 카드와 같은 말). */
  label: string;
  /** ⓘ 세 줄(J6) — 무엇을 · 언제 · 왜. */
  describe: { what: string; when: string; why: string };
  /** 정책 행이 없을 때의 값. immediate·batch는 perHour만, periodic은 intervalDays만 갖는다. */
  defaults: { enabled: boolean; perHour?: number; intervalDays?: number };
  /** 공급자(claude/codex) 정책·한도 정지·일일 총량의 영향을 받는가(Ollama·수확은 false). */
  usesProvider: boolean;
  /** 조용한 시간 창을 지키는가(즉시 잡·judge·수확은 false). */
  usesWindow: boolean;
  /** 웹 표의 backlog 칸이 이 잡의 `hasWork(webCtx)`를 불러도 될 만큼 싼가(판정 R40). 즉시·검증 잡과
   *  judge만 true — 나머지(enrich·curate·수확)는 전수 스캔·외부 호출이 껴 있어 화면 요청마다 돌리면 비싸다.
   *  false인 잡은 T7이 backlog 칸을 "—"로 그린다. */
  cheapBacklog: boolean;
  /** 요약 문장의 단위(summarizeRun — T7). */
  unit: string;
};

/** 수확 잡의 실패 재시도 문장 — 주기 잡 백오프(스펙 §3: 1h×2ⁿ ≤24h)를 여러 행이 같은 말로 적는다. */
const HARVEST_RETRY = "실패하면 1시간부터 두 배씩(최대 24시간) 물러났다 다시 한다.";

export const JOB_META: Record<JobId, JobMeta> = {
  // 출처: scripts/note-run.ts 머리말(note→suggest 연속) · src/notes/select-targets.ts(A 대상·noPendingIngestJob) · prompts.ts 버전 주석
  note: {
    id: "note", group: "llm", mode: "immediate", label: "정리 노트", unit: "논문",
    describe: {
      what: "준비된 논문 한 편의 본문 전체를 LLM에 넣어 정리 노트(요약·절·근거 앵커·신호)를 만들고, 성공하면 같은 논문의 연결 제안을 곧바로 이어 붙인다.",
      when: "논문이 준비되는 즉시(도착 신호)와 백로그가 남아 있는 동안, 조용한 시간과 무관하게 시간당 상한까지. 노트가 없거나 원문·노트 프롬프트 버전이 바뀐 논문이 대상이고, 인제스트 스텝이 아직 도는 논문은 기다린다.",
      why: "정리 노트가 개념·벤치마크 연결과 절 보강의 재료다. 본문 전량을 넣는 가장 비싼 호출이라 시간당 상한으로 구독 한도를 지킨다.",
    },
    defaults: { enabled: true, perHour: 20 }, usesProvider: true, usesWindow: false, cheapBacklog: true,
  },
  // 출처: src/notes/select-targets.ts(B 대상 = 노트 있음 ∧ suggestVersion 불일치) · note-run.ts 머리말 "suggest가 필요한 이유"
  suggest: {
    id: "suggest", group: "llm", mode: "immediate", label: "연결 제안", unit: "논문",
    describe: {
      what: "이미 저장된 정리 노트(절·신호)만 LLM에 넣어 개념·태스크·벤치마크 연결 제안을 다시 뽑는다. 기존 어휘는 자동 연결, 새 이름은 인박스 카드가 된다.",
      when: "노트는 있는데 연결 제안 프롬프트 버전이 현행과 다른 논문이 있으면 즉시, 조용한 시간과 무관하게 시간당 상한까지.",
      why: "제안 프롬프트만 고쳤을 때 비싼 정리 노트까지 재생성하면 검증을 통과한 앵커를 버리게 된다. 저장된 노트로 싼 호출만 다시 한다.",
    },
    defaults: { enabled: true, perHour: 20 }, usesProvider: true, usesWindow: false, cheapBacklog: true,
  },
  // 출처: src/classify/enrich-targets.ts 머리주석(후보 = 새 논문 ∨ 프롬프트 버전) · src/notes/run-enrich.ts(한 종)
  enrich: {
    id: "enrich", group: "llm", mode: "batch", label: "절 보강", unit: "개념",
    describe: {
      what: "개념·분야·벤치마크 페이지의 절(정의·역사·쓰임·관련)을 연결 논문의 노트 발췌로 LLM이 보강한다. 한 번 호출에 한 종이다.",
      when: "마지막 검토 뒤 새 논문이 붙었거나 보강 프롬프트 버전이 바뀐 대상이 있을 때, 조용한 시간 창 안에서 시간당 상한까지.",
      why: "새 논문이 들어와도 페이지가 낡은 채 남지 않게 하되, 논문이 많은 개념이 매번 구독을 태우지 않도록 새 재료가 있을 때만 다시 묻는다.",
    },
    defaults: { enabled: true, perHour: 10 }, usesProvider: true, usesWindow: true, cheapBacklog: false,
  },
  // 출처: src/verify/benchmark/select.ts(카드 최초 created_at asc · auto 2버킷) · src/verify/verifier.ts(목록 순서 = 예산 우선) · 스펙 §1 굶김
  "verify.benchmark": {
    id: "verify.benchmark", group: "llm", mode: "batch", label: "벤치마크 검증", unit: "제안",
    describe: {
      what: "정리 노트가 제안한 새 벤치마크(인박스 카드)를 웹 검색으로 확인해 생성·기존 벤치마크로 접기·거절한다. 어휘 일치·거절 명부 일치는 LLM 없이 먼저 처리한다.",
      when: "대기 중인 새 벤치마크 제안이 있을 때, 조용한 시간 창 안에서 시간당 상한까지. 카드가 먼저 온 순서로 처리한다.",
      why: "사람 검수 없이 벤치마크 어휘를 넓히되 같은 벤치마크가 이름만 달리 여러 행으로 갈라지지 않게 한다. 검증기 셋이 예산 하나를 앞에서부터 나눠 쓰던 굶김을 끊으려 잡을 따로 둔다.",
    },
    defaults: { enabled: true, perHour: 5 }, usesProvider: true, usesWindow: true, cheapBacklog: true,
  },
  // 출처: src/verify/author/select.ts(서재 ≥ AUTHOR_ENTITY_MIN_PAPERS(3) ∧ s2 ∧ snapshot · 갱신 요청 · attempts<3) · 스펙 §1(0/113)
  "verify.author": {
    id: "verify.author", group: "llm", mode: "batch", label: "저자 검증", unit: "저자",
    describe: {
      what: "서재 논문 3편 이상 저자의 신원을 S2와 웹 검색으로 확인해 프로필(누구인가)을 쓰고, 교정·모호 판정을 남긴다.",
      when: "최초 검증 전이거나 [갱신]이 요청된 저자(자동 시도 3회 미만)가 있을 때, 조용한 시간 창 안에서 시간당 상한까지.",
      why: "이름이 같은 다른 사람을 한 페이지에 섞지 않게 하는 확인이다. 벤치마크 검증이 예산을 먼저 먹어 저자 검증이 한 건도 돌지 못하던 굶김(113명 중 0)을 끊는다.",
    },
    defaults: { enabled: true, perHour: 5 }, usesProvider: true, usesWindow: true, cheapBacklog: true,
  },
  // 출처: src/verify/institution/select.ts(승격 INSTITUTION_PROMOTE_BATCH(20)씩 · 서재 ≥ INSTITUTION_ENTITY_MIN_PAPERS(3) · attempts<3)
  "verify.institution": {
    id: "verify.institution", group: "llm", mode: "batch", label: "기관 검증", unit: "기관",
    describe: {
      what: "소속 표기 원문을 20개씩 묶어 기관으로 승격하고, 서재 논문 3편 이상 기관의 프로필(어떤 곳인가)을 웹 검색으로 쓴다.",
      when: "승격 대기 소속 표기나 최초 검증 전·[갱신] 요청 기관(자동 시도 3회 미만)이 있을 때, 조용한 시간 창 안에서 시간당 상한까지.",
      why: "흔들리는 소속 표기를 기관 하나로 모아 서재를 기관 축으로 읽게 한다. 저자·벤치마크 검증과 예산을 나눠 쓰지 않도록 잡을 따로 둔다.",
    },
    defaults: { enabled: true, perHour: 5 }, usesProvider: true, usesWindow: true, cheapBacklog: true,
  },
  // 출처: src/curate/run.ts 머리주석(묶음당 호출 ≤3) · src/curate/candidates.ts(fresh·single·pairs) · schedule.ts 구 간격 표(curate 7일)
  curate: {
    id: "curate", group: "llm", mode: "periodic", label: "개념 큐레이션", unit: "회차",
    describe: {
      what: "개념 목록을 규칙으로 추린 세 묶음(아직 안 보인 개념·논문 1편짜리 개념·임베딩이 가까운 쌍)을 LLM에 보여 병합·개명·제안을 적용한다. 묶음마다 호출 1회(최대 3회)다.",
      when: "마지막 성공에서 7일이 지났고 후보가 있을 때, 조용한 시간 창 안에서 한 회차. [지금 실행]은 주기를 무시한다.",
      why: "자동 승인이 만든 거친 개념·파편·이름만 다른 같은 개념을 주기적으로 정리해 개념 층을 깨끗하게 유지한다.",
    },
    defaults: { enabled: true, intervalDays: 7 }, usesProvider: true, usesWindow: true, cheapBacklog: false,
  },
  // 출처: src/citations/llm-judge.ts 머리주석(needsLlm · JUDGE_MODEL qwen3:14b · JUDGE_APPLY_CONFIDENCE 0.7 · Ollama 미가동 skip) · 스펙 §1(지도 엣지 누락)
  judge: {
    id: "judge", group: "llm", mode: "batch", label: "인용 판정", unit: "인용",
    describe: {
      what: "규칙으로 판정하지 못한 회색지대 인용(needsLlm)을 로컬 Ollama(qwen3:14b)로 하중/명목 재판정한다. 확신 0.7 이상은 적용하고, 미만은 사람 검토로 올린다.",
      when: "판정 대기 인용이 있으면 틱마다(조용한 시간과 무관) 시간당 상한까지. Ollama가 꺼져 있으면 건너뛴다.",
      why: "판정 대기 인용은 지도 엣지에서 빠져 있다. 구독이 아니라 로컬 모델이라 공급자 한도·정지와 상관없이 돈다.",
    },
    defaults: { enabled: true, perHour: 60 }, usesProvider: false, usesWindow: false, cheapBacklog: true,
  },
  // 출처: src/ops/weekly-steps.ts cwc 스텝(harvestCwcBatch 30 + seedCwcBenchmarks) · src/ingest/harvest-cwc.ts(cwcFetchedAt 오래된 순·arXiv 보유만)
  cwc: {
    id: "cwc", group: "harvest", mode: "periodic", label: "CWC 리더보드", unit: "회차",
    describe: {
      what: "CWC에서 arXiv 논문 30편(가장 오래 안 본 순)의 태스크·메서드·평가·코드 저장소를 받아 오고, 실려 온 벤치마크 문자열을 엔티티·링크로 승격한다.",
      when: `마지막 성공에서 7일마다 한 회차. ${HARVEST_RETRY}`,
      why: "리더보드·평가·저장소가 벤치마크 어휘와 GitHub 수확의 재료다. 커서 없이 오래된 순 재호출만으로 서재 전체를 돈다.",
    },
    defaults: { enabled: true, intervalDays: 7 }, usesProvider: false, usesWindow: false, cheapBacklog: false,
  },
  // 출처: src/ingest/github.ts githubTargets(공식 ∪ 논문별 최다 스타) · harvestGithubStats(stale-first·레이트 임계 조기 중단)
  github: {
    id: "github", group: "harvest", mode: "periodic", label: "GitHub 속도", unit: "회차",
    describe: {
      what: "공식 저장소와 논문별 최다 스타 저장소의 GitHub 지표를 측정이 가장 오래된 것부터 정해진 수만큼 갱신한다. 레이트 잔량이 임계 아래면 일찍 멈춘다.",
      when: `마지막 성공에서 7일마다 한 회차. ${HARVEST_RETRY}`,
      why: "논문 주변 코드가 얼마나 빨리 크는지(스타·활동)를 신선하게 유지한다.",
    },
    defaults: { enabled: true, intervalDays: 7 }, usesProvider: false, usesWindow: false, cheapBacklog: false,
  },
  // 출처: src/ingest/conferences.ts harvestConferences 머리주석(sha 비교 · 성공 시에만 sha 기록) · schedule.ts(conferences 14)
  conferences: {
    id: "conferences", group: "harvest", mode: "periodic", label: "학회 라벨", unit: "회차",
    describe: {
      what: "학회 목록을 최신화하고 데이터셋 sha가 바뀐 학회만 전량 스캔해 서재 논문에 학회 라벨을 붙인다.",
      when: `마지막 성공에서 14일마다 한 회차. ${HARVEST_RETRY}`,
      why: "학회 발표 여부는 드물게 바뀐다. sha가 같으면 스캔을 건너뛰고, 스캔이 성공했을 때만 sha를 적어 중간 실패는 다음 회차가 다시 잡는다.",
    },
    defaults: { enabled: true, intervalDays: 14 }, usesProvider: false, usesWindow: false, cheapBacklog: false,
  },
  // 출처: src/ops/weekly-steps.ts s2 스텝(fillS2ForFallbackPapers 10 → harvestBatch 10 → applySeedAliases) · harvest.ts 머리주석 · 판정 R9(partial = 429·5xx·네트워크)
  s2: {
    id: "s2", group: "harvest", mode: "periodic", label: "S2 계량", unit: "회차",
    describe: {
      what: "S2 id가 없는 폴백 논문 10편에 arXiv ID로 S2를 한 번씩 두드린 뒤, 가장 오래 안 본 10편의 계량·저자·참고문헌·인용 맥락을 갱신하고 새 소속 표기를 기관 승격 대기열에 들인다.",
      when: "마지막 성공에서 7일마다 한 회차. S2가 일부를 거절하면(429·5xx·네트워크) 부분으로 남기고 다음 틱에 이어 간다.",
      why: "인용 수·venue·참고문헌이 지도와 인용 재구축의 재료다. S2가 나중에 색인한 폴백 논문도 계량이 영영 비지 않게 한다.",
    },
    defaults: { enabled: true, intervalDays: 7 }, usesProvider: false, usesWindow: false, cheapBacklog: false,
  },
  // 출처: src/ingest/harvest.ts harvestAuthorProfiles 머리주석(Top ∪ 서재 3편+ · 저자당 2호출 · 둘 다 성공해야 기록 · 전 저자 크롤 금지)
  authors: {
    id: "authors", group: "harvest", mode: "periodic", label: "저자 프로필", unit: "회차",
    describe: {
      what: "Top 저자와 서재 논문 3편 이상 저자(S2 id 보유)의 상세·논문 목록 스냅숏을 S2에서 받는다. 저자당 2호출이고 둘 다 성공해야 기록한다.",
      when: `마지막 성공에서 7일마다 한 회차, 대상 저자가 없으면 돌지 않는다. ${HARVEST_RETRY}`,
      why: "지표·소속·프로필 스냅숏이 저자 검증과 저자 페이지의 재료다. 전 저자 크롤은 금지라 대상을 좁혀 둔다.",
    },
    defaults: { enabled: true, intervalDays: 7 }, usesProvider: false, usesWindow: false, cheapBacklog: false,
  },
  // 출처: src/citations/build.ts buildCitationsForCorpus 머리주석(LLM 0콜·S2 0콜 · approved/rejected 신원 불변) · llm-judge.ts(needsLlm은 build가 싣는다)
  rebuild: {
    id: "rebuild", group: "harvest", mode: "periodic", label: "인용 재구축", unit: "회차",
    describe: {
      what: "코퍼스 전 쌍의 인용을 저장된 본문·신호로 다시 파생한다(LLM·S2 호출 0). 사람이 승인·거절한 쌍은 건드리지 않는다.",
      when: `마지막 성공에서 7일마다 한 회차. ${HARVEST_RETRY}`,
      why: "규칙이 바뀌거나 새 논문이 들어와도 지도의 인용 엣지가 한 원천에서 일관되게 나오게 한다. 판정 대기(needsLlm) 인용도 여기서 생긴다.",
    },
    defaults: { enabled: true, intervalDays: 7 }, usesProvider: false, usesWindow: false, cheapBacklog: false,
  },
};

/** 화면 표 순서 — LLM 그룹(호출 흐름 순) → 수확 그룹(구 주간 스텝 순). 판정 동률 타이브레이크(T3)도 이 순서. */
export const JOB_ORDER: readonly JobId[] = [
  "note", "suggest", "enrich", "verify.benchmark", "verify.author", "verify.institution", "curate", "judge",
  "cwc", "github", "conferences", "s2", "authors", "rebuild",
];

/**
 * job_runs.job에 남아 있는 **은퇴한 값**의 라벨(스펙 §4 — 과거 행 존치, 화면 라벨 표에 "구" 항목).
 * cwc·curate처럼 이름이 이어진 값은 JOB_META가 답한다. T9 트립와이어 허용 목록 대상(판정 R5).
 *
 * 판정 R19·R27 — 리포의 옛 잡 라벨 표는 이것 **한 벌**이다: T7 `summary.ts`·T8 `labels.ts`·T9 `/status`의
 * 자체 표는 폐기하고 이것을 import한다(T9의 `job-label.ts` 신설도 취소). `jobLabelOf`도 마찬가지로 리포의
 * 잡 라벨 조회 함수는 이것 하나다(T7 `jobLabel`·T8 `runJobLabel`·T9 `/status jobLabel`은 이것을 부른다).
 */
export const LEGACY_JOB_LABELS: Record<LegacyJobName, string> = {
  weekly: "주간 전체(구)",
  evolution: "진화 제안(구)",
  notes: "노트 러너(구)",
};

/**
 * 이력 행의 job 값(현행 JobId 또는 은퇴한 LegacyJobName) → 표 라벨. 타입 계약은 `JobId | LegacyJobName`(R27)
 * 이지만, job_runs.job은 사람이 만든 텍스트 컬럼이라 실행 시 오염될 수 있다 — 계약 밖 값이 와도 조용히 지우지
 * 않고 그 값을 그대로 돌려준다(`Object.hasOwn`이라 프로토타입 키도 새지 않는다).
 */
export function jobLabelOf(job: JobId | LegacyJobName): string {
  if (Object.hasOwn(JOB_META, job)) return JOB_META[job as JobId].label;
  if (Object.hasOwn(LEGACY_JOB_LABELS, job)) return LEGACY_JOB_LABELS[job as LegacyJobName];
  return job;
}
```

- [ ] **Step 8: 통과 확인**

Run: `npx vitest run tests/jobs/registry-meta.test.ts`
Expected: "클라 번들 규율" 1건만 FAIL(`ENOENT … src/jobs/status-vocab.ts` — Step 11에서 생긴다), 나머지 전부 PASS.

- [ ] **Step 9: 상태 어휘 실패 테스트 — `tests/jobs/status-vocab.test.ts` 생성**

```ts
// 실행 구조 리뉴얼 §5 — 상태 5어휘의 화면 라벨·색 한 벌. 종전 이력 화면은 ok 불리언만 보고 blocked·aborted를
// "실패"로 칠했다(스펙 §1) — 여기서 "막힘·중단·부분은 실패가 아니다"를 표로 못박는다.
import { describe, it, expect } from "vitest";
import { STATUS_VOCAB, IN_PROGRESS_VOCAB, TONE_COLOR } from "@/jobs/status-vocab";

describe("STATUS_VOCAB", () => {
  it("5어휘 전부(ok·partial·failed·blocked·aborted)", () => {
    expect(Object.keys(STATUS_VOCAB).sort()).toEqual(["aborted", "blocked", "failed", "ok", "partial"]);
  });

  it("실패 색(bad)은 failed 하나뿐 — blocked(한도)·aborted(좌초)·partial은 실패로 칠하지 않는다", () => {
    const bad = Object.entries(STATUS_VOCAB).filter(([, v]) => v.tone === "bad").map(([k]) => k);
    expect(bad).toEqual(["failed"]);
    expect(STATUS_VOCAB.blocked.label).not.toContain("실패");
    expect(STATUS_VOCAB.aborted.label).not.toContain("실패");
  });

  it("라벨 표", () => {
    expect(Object.fromEntries(Object.entries(STATUS_VOCAB).map(([k, v]) => [k, `${v.label}/${v.tone}`]))).toEqual({
      ok: "성공/ok", partial: "부분/warn", failed: "실패/bad", blocked: "막힘(한도)/warn", aborted: "중단/muted",
    });
  });

  it("진행 중 행(finished_at null)과 톤 색 표", () => {
    expect(IN_PROGRESS_VOCAB).toEqual({ label: "진행 중", tone: "warn" });
    expect(TONE_COLOR).toEqual({ ok: "var(--ok)", warn: "var(--accent-gold)", bad: "var(--err)", muted: "var(--muted)" });
  });
});
```

- [ ] **Step 10: 실패 확인**

Run: `npx vitest run tests/jobs/status-vocab.test.ts`
Expected: FAIL — `Failed to resolve import "@/jobs/status-vocab"`.

- [ ] **Step 11: 상태 어휘 구현 — `src/jobs/status-vocab.ts` 생성**

```ts
/**
 * 잡 회차 상태 5어휘의 화면 라벨·색 한 벌(실행 구조 리뉴얼 §5 · J7 BullMQ/Actions 관례).
 *
 * 왜 따로 두나: 이력 표·잡 표 "마지막" 칸·상단 띠가 같은 상태를 각자 칠하면 갈라진다 — 종전 /status 이력은
 * `ok` 불리언만 보고 blocked(한도)·aborted(기동 시 좌초)를 "실패"로 칠했다. 순수 상수라 "use client"가 import한다
 * (타입 import만 — drizzle 값이 번들에 실리지 않는다; tests/jobs/registry-meta.test.ts 트립와이어).
 * 색은 기존 /status가 쓰던 CSS 변수 그대로다(--ok·--accent-gold·--err·--muted).
 * 판정 R27 — `TONE_COLOR`도 리포에 한 벌뿐이다(T8 `labels.ts`의 자체 톤 색 표는 폐기하고 이것을 import한다).
 */
import type { JobRunStatus } from "@/db/schema";

export type StatusTone = "ok" | "warn" | "bad" | "muted";

export const STATUS_VOCAB: Record<JobRunStatus, { label: string; tone: StatusTone }> = {
  ok: { label: "성공", tone: "ok" },
  // 일부 단위 실패·한도 전 중단 — 다음 틱이 이어 가므로 실패색이 아니다.
  partial: { label: "부분", tone: "warn" },
  failed: { label: "실패", tone: "bad" },
  // 한도(blocked ≠ failed) — 공급자가 재개되면 스스로 풀린다. 주의색이되 실패색은 아니다.
  blocked: { label: "막힘(한도)", tone: "warn" },
  // 데몬 재시작이 닫은 좌초 행 — 사람이 할 일이 없는 기록이라 흐리게.
  aborted: { label: "중단", tone: "muted" },
};

/** finished_at null 행(진행 중) — 상태 어휘 밖이라 따로 둔다(진행 중 행은 status가 아니라 finished_at으로 식별 — schema jobRuns 주석). */
export const IN_PROGRESS_VOCAB: { label: string; tone: StatusTone } = { label: "진행 중", tone: "warn" };

/** 톤 → CSS 변수. 판정 R27 — 리포의 톤 색 표는 이것 **한 벌**이다(T8 `labels.ts`는 자체 `TONE_COLOR`를 두지 않고 이것을 import한다). */
export const TONE_COLOR: Record<StatusTone, string> = {
  ok: "var(--ok)",
  warn: "var(--accent-gold)",
  bad: "var(--err)",
  muted: "var(--muted)",
};
```

- [ ] **Step 12: 통과 확인**

Run: `npx vitest run tests/jobs/status-vocab.test.ts tests/jobs/registry-meta.test.ts`
Expected: PASS(둘 다 — 클라 번들 규율 포함).

- [ ] **Step 13: 정책 실패 테스트 — `tests/jobs/policy.test.ts` 생성**

```ts
/**
 * 실행 구조 리뉴얼 T2 — 정책 두 표(llm_policy·job_policy)의 로더·저장·공급자 정지·수동 표지(PGlite)와
 * 입력 검증 표(순수). 한 파일인 이유: 검증이 거르는 조합(provider 없는 model 등)과 로더의 상속 규칙이 같은
 * "덮어쓰기는 공급자 단위 묶음" 규약의 앞뒤다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { jobPolicy, llmPolicy } from "@/db/schema";
import { JOB_IDS } from "@/jobs/ids";
import { JOB_META } from "@/jobs/registry-meta";
import {
  loadLlmPolicy, loadJobPolicies, loadJobPolicyRows, resolveJobPolicy, saveLlmPolicy, saveJobPolicy,
  pauseProvider, resumeProvider, requestManual, clearManual,
  validateLlmPolicyPatch, validateJobPolicyPatch, PROVIDER_PAUSE_UNKNOWN_RESET_MS,
} from "@/jobs/policy";

/** 0051 백필은 note_run_policy 행이 있을 때만 두 표를 채운다(빈 DB는 0행) — 그래도 그 가정에 기대지 않는다. */
async function freshDb() {
  const db = await createTestDb();
  await db.delete(jobPolicy);
  await db.delete(llmPolicy);
  return db;
}

describe("loadLlmPolicy", () => {
  it("행이 없으면 기본 행을 만들어 돌려주고, 두 번째 호출은 재초기화하지 않는다", async () => {
    const db = await freshDb();
    const p = await loadLlmPolicy(db);
    expect(p).toMatchObject({
      id: "default", provider: "claude", fallback: true,
      claudeModel: null, claudeEffort: null, codexModel: null, codexEffort: null,
      windowStartHour: 0, windowEndHour: 0, dailyCap: null,
      pausedClaudeUntil: null, pausedCodexUntil: null,
    });
    await loadLlmPolicy(db);
    expect(await db.select().from(llmPolicy)).toHaveLength(1);
  });

  it("있는 행은 그대로 읽는다", async () => {
    const db = await freshDb();
    await db.insert(llmPolicy).values({ id: "default", provider: "codex", dailyCap: 40 });
    const p = await loadLlmPolicy(db);
    expect(p.provider).toBe("codex");
    expect(p.dailyCap).toBe(40);
  });
});

describe("loadJobPolicies — 행 없음 → 메타 기본값", () => {
  it("14개 잡 전부 기본값으로 읽고, 읽기는 행을 만들지 않는다", async () => {
    const db = await freshDb();
    const all = await loadJobPolicies(db);
    expect(Object.keys(all).sort()).toEqual([...JOB_IDS].sort());
    for (const id of JOB_IDS) {
      const m = JOB_META[id];
      expect(all[id], id).toEqual({
        jobId: id,
        enabled: m.defaults.enabled,
        perHour: m.defaults.perHour ?? null,
        intervalDays: m.defaults.intervalDays ?? null,
        provider: "claude",
        fallback: m.usesProvider, // 공급자를 안 쓰는 잡은 폴백도 없다
        model: null,
        effort: null,
        manualRequestedAt: null,
      });
    }
    expect(await db.select().from(jobPolicy)).toHaveLength(0);
  });

  it("job_policy의 은퇴·모르는 job_id 행은 무시한다", async () => {
    const db = await freshDb();
    await db.insert(jobPolicy).values({ jobId: "weekly" as never, enabled: false });
    expect(Object.keys(await loadJobPolicyRows(db))).toEqual([]);
    expect(Object.keys(await loadJobPolicies(db)).sort()).toEqual([...JOB_IDS].sort());
  });

  it("R3 백필 모양(전 잡 enabled=false 행)은 그대로 꺼진 채 읽힌다", async () => {
    const db = await freshDb();
    await db.insert(jobPolicy).values(JOB_IDS.map((jobId) => ({ jobId, enabled: false })));
    const all = await loadJobPolicies(db);
    expect(JOB_IDS.filter((id) => all[id].enabled)).toEqual([]);
    expect(all.enrich.perHour).toBe(10); // 나머지 칸은 null → 기본값
  });
});

describe("loadJobPolicies — 덮어쓰기 상속", () => {
  it("provider 덮어쓰기는 그 공급자의 전역 모델·effort를, 명시 model·effort는 그 값을 쓴다", async () => {
    const db = await freshDb();
    await saveLlmPolicy(db, { provider: "claude", claudeModel: "opus", claudeEffort: "high", codexModel: "gpt-5.5", codexEffort: "low" });
    await saveJobPolicy(db, "note", { provider: "codex", model: null, effort: null });
    await saveJobPolicy(db, "enrich", { provider: "codex", model: "gpt-5.6-sol", effort: "xhigh" });
    await saveJobPolicy(db, "verify.author", { enabled: false, perHour: 2 });
    await saveJobPolicy(db, "curate", { intervalDays: 14 });
    const all = await loadJobPolicies(db);
    expect(all.note).toMatchObject({ provider: "codex", model: "gpt-5.5", effort: "low", perHour: 20 });
    expect(all.suggest).toMatchObject({ provider: "claude", model: "opus", effort: "high", perHour: 20 });
    expect(all.enrich).toMatchObject({ provider: "codex", model: "gpt-5.6-sol", effort: "xhigh", perHour: 10 });
    expect(all["verify.author"]).toMatchObject({ enabled: false, perHour: 2, provider: "claude", model: "opus" });
    expect(all.curate).toMatchObject({ intervalDays: 14, perHour: null, provider: "claude", model: "opus" });
    // 공급자를 쓰지 않는 잡(Ollama·수확)은 모델·effort·폴백을 싣지 않는다(호출하지 않는 값)
    expect(all.judge).toMatchObject({ model: null, effort: null, fallback: false, perHour: 60 });
    expect(all.cwc).toMatchObject({ model: null, effort: null, fallback: false, intervalDays: 7, perHour: null });
  });

  it("전역 공급자를 바꾸면 덮어쓰기 없는 잡만 따라간다", async () => {
    const db = await freshDb();
    await saveLlmPolicy(db, { claudeModel: "sonnet", codexModel: "gpt-6-astra", codexEffort: "minimal" });
    await saveJobPolicy(db, "note", { provider: "claude", model: null, effort: null });
    await saveLlmPolicy(db, { provider: "codex" });
    const all = await loadJobPolicies(db);
    expect(all.suggest).toMatchObject({ provider: "codex", model: "gpt-6-astra", effort: "minimal" });
    expect(all.note).toMatchObject({ provider: "claude", model: "sonnet", effort: null });
  });

  it("검증을 우회한 행도 안전하게 읽는다 — 모드에 안 맞는 칸·공급자 안 쓰는 잡의 덮어쓰기·어휘 밖 provider는 무시", async () => {
    const db = await freshDb();
    await db.insert(jobPolicy).values({ jobId: "curate", perHour: 9 });
    await db.insert(jobPolicy).values({ jobId: "enrich", intervalDays: 3, perHour: null });
    await db.insert(jobPolicy).values({ jobId: "judge", provider: "codex", model: "gpt-5.5" });
    await db.insert(jobPolicy).values({ jobId: "suggest", provider: "gemini" as never });
    const all = await loadJobPolicies(db);
    expect(all.curate).toMatchObject({ perHour: null, intervalDays: 7 });
    expect(all.enrich).toMatchObject({ perHour: 10, intervalDays: null });
    expect(all.judge).toMatchObject({ provider: "claude", model: null });
    expect(all.suggest).toMatchObject({ provider: "claude" });
  });

  it("resolveJobPolicy — 메타 기본 enabled=false면 행 없는 잡은 꺼진 채 읽힌다", async () => {
    const db = await freshDb();
    const llm = await loadLlmPolicy(db);
    const meta = { ...JOB_META.enrich, defaults: { ...JOB_META.enrich.defaults, enabled: false } };
    expect(resolveJobPolicy(meta, undefined, llm).enabled).toBe(false);
  });
});

describe("saveJobPolicy / saveLlmPolicy", () => {
  it("saveJobPolicy — 행이 없으면 만들고, 있으면 준 칸만 바꾼다", async () => {
    const db = await freshDb();
    const a = await saveJobPolicy(db, "enrich", { enabled: false });
    expect(a).toMatchObject({ jobId: "enrich", enabled: false, perHour: null });
    const b = await saveJobPolicy(db, "enrich", { perHour: 4 });
    expect(b).toMatchObject({ jobId: "enrich", enabled: false, perHour: 4 });
    expect(await db.select().from(jobPolicy).where(eq(jobPolicy.jobId, "enrich"))).toHaveLength(1);
  });

  it("saveLlmPolicy — 저장 폼 경로는 공급자 정지를 건드리지 않는다", async () => {
    const db = await freshDb();
    const until = new Date("2026-09-23T10:00:00Z");
    await pauseProvider(db, "claude", until);
    const p = await saveLlmPolicy(db, { dailyCap: 30 });
    expect(p.dailyCap).toBe(30);
    expect(p.pausedClaudeUntil?.toISOString()).toBe(until.toISOString());
  });
});

describe("pauseProvider / resumeProvider", () => {
  it("until을 주면 그 시각, null이면 now+1시간(R2) — 공급자마다 따로", async () => {
    const db = await freshDb();
    const reset = new Date("2026-09-23T10:00:00Z");
    const now = new Date("2026-09-23T08:00:00Z");
    await pauseProvider(db, "claude", reset);
    const p = await pauseProvider(db, "codex", null, now);
    expect(p.pausedClaudeUntil?.toISOString()).toBe(reset.toISOString());
    expect(p.pausedCodexUntil?.getTime()).toBe(now.getTime() + PROVIDER_PAUSE_UNKNOWN_RESET_MS);
    const r = await resumeProvider(db, "claude");
    expect(r.pausedClaudeUntil).toBeNull();
    expect(r.pausedCodexUntil).not.toBeNull();
  });

  it("행이 없어도 정지할 수 있다(첫 호출이 한도일 수 있다)", async () => {
    const db = await freshDb();
    const p = await pauseProvider(db, "claude", new Date("2026-09-23T10:00:00Z"));
    expect(p.pausedClaudeUntil).not.toBeNull();
    expect(await db.select().from(llmPolicy)).toHaveLength(1);
  });
});

describe("requestManual / clearManual", () => {
  it("요청은 행을 만들어 표지를 세우고(enabled는 메타 기본), 로더가 그대로 싣는다", async () => {
    const db = await freshDb();
    const at = new Date("2026-09-23T09:00:00Z");
    await requestManual(db, "verify.author", at);
    const p = (await loadJobPolicies(db))["verify.author"];
    expect(p.manualRequestedAt?.toISOString()).toBe(at.toISOString());
    expect(p.enabled).toBe(JOB_META["verify.author"].defaults.enabled);
  });

  it("seenAt 뒤에 온 새 요청은 지우지 않는다(실행 중에 다시 누른 [지금 실행] 보존)", async () => {
    const db = await freshDb();
    await requestManual(db, "curate", new Date("2026-09-23T09:00:00Z"));
    const seen = (await loadJobPolicies(db)).curate.manualRequestedAt!;
    const t2 = new Date("2026-09-23T09:05:00Z");
    await requestManual(db, "curate", t2);
    await clearManual(db, "curate", seen);
    expect((await loadJobPolicies(db)).curate.manualRequestedAt?.toISOString()).toBe(t2.toISOString());
    await clearManual(db, "curate");
    expect((await loadJobPolicies(db)).curate.manualRequestedAt).toBeNull();
  });

  it("행이 없는 잡의 clearManual은 아무것도 만들지 않는다", async () => {
    const db = await freshDb();
    await clearManual(db, "s2");
    expect(await db.select().from(jobPolicy)).toHaveLength(0);
  });
});

describe("validateLlmPolicyPatch", () => {
  it("허용 조합은 그대로 통과", () => {
    const body = {
      provider: "codex", fallback: false, claudeModel: null, claudeEffort: "max",
      codexModel: "gpt-5.5", codexEffort: "minimal", windowStartHour: 22, windowEndHour: 6, dailyCap: null,
    };
    expect(validateLlmPolicyPatch(body)).toEqual({ ok: true, patch: body });
    expect(validateLlmPolicyPatch({ dailyCap: 50 })).toEqual({ ok: true, patch: { dailyCap: 50 } });
  });

  const rejects: [string, unknown][] = [
    ["본문 null", null],
    ["배열", []],
    ["빈 본문", {}],
    ["provider 어휘 밖", { provider: "gemini" }],
    ["provider null(전역 공급자는 비울 수 없다)", { provider: null }],
    ["fallback 비불리언", { fallback: "yes" }],
    ["claude 모델 어휘 밖", { claudeModel: "haiku" }],
    ["codex 모델을 claude 칸에", { claudeModel: "gpt-5.5" }],
    ["claude 모델을 codex 칸에", { codexModel: "opus" }],
    ["claude effort 어휘 밖(ultra)", { claudeEffort: "ultra" }],
    ["claude 칸에 codex 전용 effort(minimal)", { claudeEffort: "minimal" }],
    ["codex 칸에 claude 전용 effort(max — R7)", { codexEffort: "max" }],
    ["codex effort ultra", { codexEffort: "ultra" }],
    ["창 시각 범위 밖", { windowStartHour: 24 }],
    ["창 시각 소수", { windowEndHour: 1.5 }],
    ["dailyCap 0(끄려면 잡을 끈다)", { dailyCap: 0 }],
    ["dailyCap 상한 초과", { dailyCap: 1001 }],
    ["dailyCap 문자열", { dailyCap: "10" }],
    ["정지 칸은 저장 폼 필드가 아니다", { pausedClaudeUntil: null }],
    ["구 정책 필드", { limitPerRun: 5 }],
  ];
  it.each(rejects)("거부: %s", (_, body) => {
    const r = validateLlmPolicyPatch(body);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
  });
});

describe("validateJobPolicyPatch", () => {
  it("배치 잡: enabled·perHour, 공급자 묶음", () => {
    expect(validateJobPolicyPatch("enrich", { enabled: false, perHour: 3 }))
      .toEqual({ ok: true, jobId: "enrich", patch: { enabled: false, perHour: 3 } });
    expect(validateJobPolicyPatch("enrich", { provider: "codex", model: "gpt-5.5", effort: "minimal" }))
      .toEqual({ ok: true, jobId: "enrich", patch: { provider: "codex", model: "gpt-5.5", effort: "minimal" } });
    expect(validateJobPolicyPatch("note", { perHour: null }))
      .toEqual({ ok: true, jobId: "note", patch: { perHour: null } });
  });

  it("provider만 보내면 model·effort를 null로 함께 쓴다(그 공급자의 전역값 상속)", () => {
    expect(validateJobPolicyPatch("note", { provider: "codex" }))
      .toEqual({ ok: true, jobId: "note", patch: { provider: "codex", model: null, effort: null } });
  });

  it("provider null(전역으로 되돌리기)은 model·effort도 지운다", () => {
    expect(validateJobPolicyPatch("note", { provider: null }))
      .toEqual({ ok: true, jobId: "note", patch: { provider: null, model: null, effort: null } });
  });

  it("주기 잡: intervalDays, null은 기본값 복귀", () => {
    expect(validateJobPolicyPatch("conferences", { intervalDays: null }))
      .toEqual({ ok: true, jobId: "conferences", patch: { intervalDays: null } });
    expect(validateJobPolicyPatch("curate", { intervalDays: 3, provider: "claude", model: "sonnet" }))
      .toEqual({ ok: true, jobId: "curate", patch: { intervalDays: 3, provider: "claude", model: "sonnet", effort: null } });
  });

  const rejects: [string, string, unknown][] = [
    ["모르는 잡", "weekly", { enabled: true }],
    ["본문 null", "note", null],
    ["빈 본문", "note", {}],
    ["enabled 비불리언", "note", { enabled: 1 }],
    ["주기 잡에 perHour", "curate", { perHour: 5 }],
    ["즉시·배치 잡에 intervalDays", "enrich", { intervalDays: 7 }],
    ["perHour 0(끄려면 enabled)", "enrich", { perHour: 0 }],
    ["perHour 상한 초과", "judge", { perHour: 121 }],
    ["perHour 소수", "note", { perHour: 2.5 }],
    ["intervalDays 0", "cwc", { intervalDays: 0 }],
    ["intervalDays 상한 초과", "cwc", { intervalDays: 61 }],
    ["공급자 안 쓰는 잡(Ollama)에 provider", "judge", { provider: "claude" }],
    ["공급자 안 쓰는 잡(수확)에 model", "s2", { provider: "codex", model: "gpt-5.5" }],
    ["provider 없이 model", "note", { model: "sonnet" }],
    ["provider 없이 effort", "note", { effort: "high" }],
    ["provider null인데 model", "note", { provider: null, model: "sonnet" }],
    ["공급자와 안 맞는 model", "note", { provider: "codex", model: "sonnet" }],
    ["공급자와 안 맞는 effort(claude에 minimal)", "note", { provider: "claude", effort: "minimal" }],
    ["공급자와 안 맞는 effort(codex에 max)", "note", { provider: "codex", effort: "max" }],
    ["provider 어휘 밖", "note", { provider: "ollama" }],
    ["수동 표지는 실행 요청 경로로만", "note", { manualRequestedAt: "2026-09-23T00:00:00Z" }],
    ["구 정책 필드", "note", { limitPerRun: 3 }],
  ];
  it.each(rejects)("거부: %s", (_, jobId, body) => {
    const r = validateJobPolicyPatch(jobId, body);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 14: 실패 확인**

Run: `npx vitest run tests/jobs/policy.test.ts`
Expected: FAIL — `Failed to resolve import "@/jobs/policy" from "tests/jobs/policy.test.ts"`.

- [ ] **Step 15: 정책 구현 — `src/jobs/policy.ts` 생성**

```ts
/**
 * 실행 정책 두 표의 읽기·쓰기·검증(실행 구조 리뉴얼 설계 §4 · J3 "전역 한 벌 + 잡별 덮어쓰기(선택)").
 *
 * - llm_policy(한 행 'default'): 공급자·폴백·공급자별 모델/effort·조용한 시간·일일 총량·공급자 정지.
 * - job_policy(잡별 행): 켜짐·시간당 상한/주기·공급자 덮어쓰기·수동 실행 표지. **행이 없는 것이 정상**이다 —
 *   없으면 레지스트리 메타 기본값으로 읽고, 사람이 무언가 바꾸는 순간 upsert로 생긴다(읽기는 행을 만들지 않는다).
 *
 * 유효 정책 해석(resolveJobPolicy)을 순수 함수로 따로 두는 이유: "덮어쓰기 null = 전역" 상속을 데몬 판정(T3·T6)과
 * 화면(T7·T8)이 각자 다시 적으면 갈라진다 — 여기서 한 번 풀고 둘 다 결과만 읽는다.
 *
 * 덮어쓰기는 **공급자 단위 묶음**이다: job_policy.model·effort는 같은 행의 provider가 있을 때만 뜻이 있다.
 * provider 없이 model만 두면 전역 공급자가 바뀌는 순간 "codex에 sonnet" 같은 조합이 조용히 생긴다 — 검증이
 * 그 조합을 거부하고(provider 동반 필수), provider가 오면 model·effort를 늘 함께 쓴다(null = 그 공급자의 전역값).
 *
 * 공급자 정지(paused_<p>_until)와 수동 표지(manual_requested_at)는 저장 폼 필드가 아니다 — 값 편집이 정지를 조용히
 * 풀거나 실행을 걸면 안 된다(구 policy-store PolicyPause와 같은 규율). 전용 함수로만 바뀐다. `updatedAt`은 사람의
 * 저장(save* 두 함수)만 갱신한다. NOTIFY는 여기서 보내지 않는다 — 이 모듈은 DB I/O만이고 깨우기는 API 라우트(T7) 몫이다.
 */
import { and, eq, lte } from "drizzle-orm";
import type { Db } from "@/db/client";
import { jobPolicy, llmPolicy, LLM_PROVIDERS, type LlmProvider } from "@/db/schema";
import { PROVIDER_VOCAB } from "@/notes/llm-provider";
import { JOB_IDS, type JobId } from "./ids";
import { JOB_META, type JobMeta } from "./registry-meta";

export type LlmPolicy = typeof llmPolicy.$inferSelect;
export type JobPolicyRow = typeof jobPolicy.$inferSelect;

/** 한 잡이 지금 따라야 할 값 — 행·메타 기본값·전역 정책을 합친 결과(판정·화면·러너가 읽는 형상). */
export type EffectiveJobPolicy = {
  jobId: JobId;
  enabled: boolean;
  /** immediate·batch만. periodic은 null. */
  perHour: number | null;
  /** periodic만. immediate·batch는 null. */
  intervalDays: number | null;
  /** usesProvider=false인 잡(Ollama·수확)은 전역 공급자를 그대로 싣지만 쓰이지 않는다. */
  provider: LlmProvider;
  /** usesProvider=false면 false. */
  fallback: boolean;
  /** null = 그 공급자의 CLI 기본. usesProvider=false면 null. */
  model: string | null;
  effort: string | null;
  manualRequestedAt: Date | null;
};

export type LlmPolicyPatch = Partial<Pick<LlmPolicy,
  "provider" | "fallback" | "claudeModel" | "claudeEffort" | "codexModel" | "codexEffort"
  | "windowStartHour" | "windowEndHour" | "dailyCap">>;
export type JobPolicyPatch = Partial<Pick<JobPolicyRow,
  "enabled" | "perHour" | "intervalDays" | "provider" | "model" | "effort">>;

/** reset_at을 모르는 한도 정지의 길이(판정 R2). `paused_<p>_until` null은 "정지 아님"이라 무기한을 표현할 칸이
 *  없다 — 1시간 뒤 판정이 탐침처럼 다시 시도하고, 또 막히면 다시 1시간(비용은 막힌 호출 1회). 0051 백필과 같은 값. */
export const PROVIDER_PAUSE_UNKNOWN_RESET_MS = 60 * 60_000;

/** 숫자 입력 경계. 0은 받지 않는다 — "끔"은 enabled 한 길이다(상한 0이 사실상 끔이 되면 화면이 두 스위치를 갖는다). */
export const POLICY_BOUNDS = {
  perHour: { min: 1, max: 120 },
  intervalDays: { min: 1, max: 60 },
  dailyCap: { min: 1, max: 1000 },
  hour: { min: 0, max: 23 },
} as const;

function isProvider(v: unknown): v is LlmProvider {
  return typeof v === "string" && (LLM_PROVIDERS as readonly string[]).includes(v);
}

// ─── 해석(순수) ──────────────────────────────────────────────────────────────

/**
 * 메타 + 잡 행(없으면 undefined) + 전역 → 유효 정책. 검증을 우회한 행(모드에 안 맞는 칸·어휘 밖 provider·
 * 공급자 안 쓰는 잡의 덮어쓰기)도 여기서 무시돼 판정이 엉뚱한 값을 보지 않는다.
 */
export function resolveJobPolicy(meta: JobMeta, row: JobPolicyRow | undefined, llm: LlmPolicy): EffectiveJobPolicy {
  const periodic = meta.mode === "periodic";
  const override = meta.usesProvider && row != null && isProvider(row.provider) ? row : null;
  const provider: LlmProvider = override ? (override.provider as LlmProvider) : llm.provider;
  const globalModel = provider === "claude" ? llm.claudeModel : llm.codexModel;
  const globalEffort = provider === "claude" ? llm.claudeEffort : llm.codexEffort;
  return {
    jobId: meta.id,
    enabled: row?.enabled ?? meta.defaults.enabled,
    perHour: periodic ? null : (row?.perHour ?? meta.defaults.perHour ?? null),
    intervalDays: periodic ? (row?.intervalDays ?? meta.defaults.intervalDays ?? null) : null,
    provider,
    fallback: meta.usesProvider ? llm.fallback : false,
    model: !meta.usesProvider ? null : (override?.model ?? globalModel),
    effort: !meta.usesProvider ? null : (override?.effort ?? globalEffort),
    manualRequestedAt: row?.manualRequestedAt ?? null,
  };
}

// ─── 읽기 ────────────────────────────────────────────────────────────────────

/** 전역 정책 행. 없으면 기본 행을 만들어 돌려준다(최초 실행 자동 초기화 — 동시 초기화 레이스는 재조회로 흡수). */
export async function loadLlmPolicy(db: Db): Promise<LlmPolicy> {
  const [row] = await db.select().from(llmPolicy).where(eq(llmPolicy.id, "default"));
  if (row) return row;
  await db.insert(llmPolicy).values({ id: "default" }).onConflictDoNothing({ target: llmPolicy.id });
  const [created] = await db.select().from(llmPolicy).where(eq(llmPolicy.id, "default"));
  return created;
}

/** 잡 행 원본(덮어쓰기 여부 표시 — T7 JobRowView.overrides의 재료). 현행 JOB_IDS 밖의 행은 버린다. */
export async function loadJobPolicyRows(db: Db): Promise<Partial<Record<JobId, JobPolicyRow>>> {
  const rows = await db.select().from(jobPolicy);
  const out: Partial<Record<JobId, JobPolicyRow>> = {};
  for (const r of rows) {
    if ((JOB_IDS as readonly string[]).includes(r.jobId)) out[r.jobId as JobId] = r;
  }
  return out;
}

/** 14잡 전부의 유효 정책. llm을 이미 읽었으면 넘겨 한 번 덜 읽는다(데몬 틱마다 부른다). */
export async function loadJobPolicies(db: Db, llm?: LlmPolicy): Promise<Record<JobId, EffectiveJobPolicy>> {
  const global = llm ?? (await loadLlmPolicy(db));
  const rows = await loadJobPolicyRows(db);
  return Object.fromEntries(
    JOB_IDS.map((id) => [id, resolveJobPolicy(JOB_META[id], rows[id], global)]),
  ) as Record<JobId, EffectiveJobPolicy>;
}

// ─── 쓰기 ────────────────────────────────────────────────────────────────────

/** 전역 부분 갱신(검증 통과한 patch만). 정지 칸은 patch 타입에 없다 — 저장이 정지를 풀지 못한다. */
export async function saveLlmPolicy(db: Db, patch: LlmPolicyPatch): Promise<LlmPolicy> {
  await loadLlmPolicy(db); // 행 존재 보장
  const [row] = await db
    .update(llmPolicy)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(llmPolicy.id, "default"))
    .returning();
  return row;
}

/** 잡 부분 갱신(upsert). insert 경로의 enabled는 DB 기본값이 아니라 **메타 기본값**이다 — 기본 꺼짐 잡이
 *  생겨도 perHour 한 칸 저장이 그 잡을 조용히 켜지 않게. */
export async function saveJobPolicy(db: Db, jobId: JobId, patch: JobPolicyPatch): Promise<JobPolicyRow> {
  const now = new Date();
  const [row] = await db
    .insert(jobPolicy)
    .values({ jobId, enabled: JOB_META[jobId].defaults.enabled, ...patch, updatedAt: now })
    .onConflictDoUpdate({ target: jobPolicy.jobId, set: { ...patch, updatedAt: now } })
    .returning();
  return row;
}

/** 한도 감지 시 그 공급자를 정지한다(스펙 §3). until = CLI가 알려준 reset_at, 모르면 now + 1시간(R2).
 *  덮어쓴다 — 가장 최근 한도 응답이 가장 정확한 재설정 시각이다. */
export async function pauseProvider(
  db: Db, provider: LlmProvider, until: Date | null, now: Date = new Date(),
): Promise<LlmPolicy> {
  const at = until ?? new Date(now.getTime() + PROVIDER_PAUSE_UNKNOWN_RESET_MS);
  await loadLlmPolicy(db); // 첫 호출이 한도일 수 있다
  const [row] = await db
    .update(llmPolicy)
    .set(provider === "claude" ? { pausedClaudeUntil: at } : { pausedCodexUntil: at })
    .where(eq(llmPolicy.id, "default"))
    .returning();
  return row;
}

/** 수동 재개(멱등). 데몬 깨우기(`resume:<provider>` NOTIFY)는 호출자(T7 라우트)가 한다. */
export async function resumeProvider(db: Db, provider: LlmProvider): Promise<LlmPolicy> {
  await loadLlmPolicy(db);
  const [row] = await db
    .update(llmPolicy)
    .set(provider === "claude" ? { pausedClaudeUntil: null } : { pausedCodexUntil: null })
    .where(eq(llmPolicy.id, "default"))
    .returning();
  return row;
}

/** [지금 실행] 표지 — NOTIFY(`run:<jobId>`)가 유실돼도 30초 안전망이 이 칸으로 요청을 본다(스펙 §4). */
export async function requestManual(db: Db, jobId: JobId, now: Date = new Date()): Promise<void> {
  await db
    .insert(jobPolicy)
    .values({ jobId, enabled: JOB_META[jobId].defaults.enabled, manualRequestedAt: now })
    .onConflictDoUpdate({ target: jobPolicy.jobId, set: { manualRequestedAt: now } });
}

/**
 * 수동 표지 소비. `seenAt`(데몬이 실행을 시작할 때 읽은 표지 값)을 주면 **그 시각 이하일 때만** 지운다 —
 * 실행 중에 사람이 [지금 실행]을 또 누르면 그 새 요청은 남아 다음 판정이 한 번 더 돈다. 행이 없으면 무동작.
 */
export async function clearManual(db: Db, jobId: JobId, seenAt?: Date): Promise<void> {
  const where = seenAt
    ? and(eq(jobPolicy.jobId, jobId), lte(jobPolicy.manualRequestedAt, seenAt))
    : eq(jobPolicy.jobId, jobId);
  await db.update(jobPolicy).set({ manualRequestedAt: null }).where(where);
}

// ─── 입력 검증(순수 — API 라우트 T7이 부른다) ─────────────────────────────────

type Rejected = { ok: false; error: string };
const reject = (error: string): Rejected => ({ ok: false, error });

function plainObject(b: unknown): b is Record<string, unknown> {
  return b != null && typeof b === "object" && !Array.isArray(b);
}
function intIn(v: unknown, r: { min: number; max: number }): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= r.min && v <= r.max;
}
function inVocab(v: unknown, vocab: readonly string[]): v is string {
  return typeof v === "string" && vocab.includes(v);
}

const LLM_PATCH_KEYS: readonly string[] = [
  "provider", "fallback", "claudeModel", "claudeEffort", "codexModel", "codexEffort",
  "windowStartHour", "windowEndHour", "dailyCap",
];
const JOB_PATCH_KEYS: readonly string[] = ["enabled", "perHour", "intervalDays", "provider", "model", "effort"];

/** 모르는 키는 거부한다 — 정지·수동 표지·구 정책 필드가 저장 폼에 섞여 들어오면 조용히 버리지 않고 알린다. */
function unknownKeyError(b: Record<string, unknown>, allowed: readonly string[]): string | null {
  const extra = Object.keys(b).filter((k) => !allowed.includes(k));
  if (extra.length === 0) return null;
  if (extra.some((k) => k.startsWith("paused"))) return "공급자 정지는 저장 폼으로 바꾸지 않습니다(재개 버튼 한 길)";
  if (extra.includes("manualRequestedAt")) return "수동 실행은 [지금 실행] 경로로만 요청합니다";
  return `알 수 없는 필드: ${extra.join(", ")}`;
}

export function validateLlmPolicyPatch(body: unknown): { ok: true; patch: LlmPolicyPatch } | Rejected {
  if (!plainObject(body)) return reject("잘못된 요청 본문");
  const keyErr = unknownKeyError(body, LLM_PATCH_KEYS);
  if (keyErr) return reject(keyErr);
  const patch: LlmPolicyPatch = {};

  if ("provider" in body) {
    if (!isProvider(body.provider)) return reject(`provider는 ${LLM_PROVIDERS.join("|")}만 허용됩니다`);
    patch.provider = body.provider;
  }
  if ("fallback" in body) {
    if (typeof body.fallback !== "boolean") return reject("fallback은 boolean이어야 합니다");
    patch.fallback = body.fallback;
  }
  // 공급자별 칸 — 그 공급자의 어휘만(codex 모델을 claude 칸에 넣지 못한다). null = 그 CLI 기본.
  const vocabFields = [
    ["claudeModel", PROVIDER_VOCAB.claude.models],
    ["claudeEffort", PROVIDER_VOCAB.claude.efforts],
    ["codexModel", PROVIDER_VOCAB.codex.models],
    ["codexEffort", PROVIDER_VOCAB.codex.efforts],
  ] as const;
  for (const [key, vocab] of vocabFields) {
    if (!(key in body)) continue;
    const v = body[key];
    if (v !== null && !inVocab(v, vocab)) return reject(`${key}는 null|${vocab.join("|")}만 허용됩니다`);
    patch[key] = v as string | null;
  }
  for (const key of ["windowStartHour", "windowEndHour"] as const) {
    if (!(key in body)) continue;
    const v = body[key];
    if (!intIn(v, POLICY_BOUNDS.hour)) return reject(`${key}는 0~23 사이 정수여야 합니다`);
    patch[key] = v;
  }
  if ("dailyCap" in body) {
    const n = body.dailyCap;
    if (n !== null && !intIn(n, POLICY_BOUNDS.dailyCap)) {
      return reject(`dailyCap은 null(무제한) 또는 ${POLICY_BOUNDS.dailyCap.min}~${POLICY_BOUNDS.dailyCap.max} 정수여야 합니다`);
    }
    patch.dailyCap = n as number | null;
  }

  if (Object.keys(patch).length === 0) return reject("갱신할 필드가 없습니다");
  return { ok: true, patch };
}

export function validateJobPolicyPatch(
  jobId: string,
  body: unknown,
): { ok: true; jobId: JobId; patch: JobPolicyPatch } | Rejected {
  if (!Object.hasOwn(JOB_META, jobId)) return reject(`알 수 없는 잡: ${jobId}`);
  const meta = JOB_META[jobId as JobId];
  if (!plainObject(body)) return reject("잘못된 요청 본문");
  const keyErr = unknownKeyError(body, JOB_PATCH_KEYS);
  if (keyErr) return reject(keyErr);
  const patch: JobPolicyPatch = {};

  if ("enabled" in body) {
    if (typeof body.enabled !== "boolean") return reject("enabled는 boolean이어야 합니다");
    patch.enabled = body.enabled;
  }
  // 주기·상한은 모드가 정한다 — 모드에 없는 칸을 받으면 판정이 안 읽는 값이 저장된다.
  if ("perHour" in body) {
    if (meta.mode === "periodic") return reject(`${meta.label}은(는) 주기 잡이라 perHour가 없습니다(intervalDays)`);
    const n = body.perHour;
    if (n !== null && !intIn(n, POLICY_BOUNDS.perHour)) {
      return reject(`perHour는 null(기본값) 또는 ${POLICY_BOUNDS.perHour.min}~${POLICY_BOUNDS.perHour.max} 정수여야 합니다`);
    }
    patch.perHour = n as number | null;
  }
  if ("intervalDays" in body) {
    if (meta.mode !== "periodic") return reject(`${meta.label}은(는) 주기 잡이 아니라 intervalDays가 없습니다(perHour)`);
    const n = body.intervalDays;
    if (n !== null && !intIn(n, POLICY_BOUNDS.intervalDays)) {
      return reject(`intervalDays는 null(기본값) 또는 ${POLICY_BOUNDS.intervalDays.min}~${POLICY_BOUNDS.intervalDays.max} 정수여야 합니다`);
    }
    patch.intervalDays = n as number | null;
  }

  // 공급자 덮어쓰기 묶음(머리주석) — provider가 오면 model·effort를 늘 함께 쓴다.
  if ("provider" in body || "model" in body || "effort" in body) {
    if (!meta.usesProvider) return reject(`${meta.label}은(는) claude/codex 공급자를 쓰지 않습니다`);
    if (!("provider" in body)) return reject("model·effort는 provider와 함께 보냅니다(덮어쓰기는 공급자 단위)");
    const p = body.provider;
    const m = body.model ?? null;
    const e = body.effort ?? null;
    if (p === null) {
      if (m !== null || e !== null) return reject("provider를 비우면(전역 상속) model·effort도 비워야 합니다");
      patch.provider = null;
      patch.model = null;
      patch.effort = null;
    } else {
      if (!isProvider(p)) return reject(`provider는 null|${LLM_PROVIDERS.join("|")}만 허용됩니다`);
      const vocab = PROVIDER_VOCAB[p];
      if (m !== null && !inVocab(m, vocab.models)) return reject(`${p} model은 null|${vocab.models.join("|")}만 허용됩니다`);
      if (e !== null && !inVocab(e, vocab.efforts)) return reject(`${p} effort는 null|${vocab.efforts.join("|")}만 허용됩니다`);
      patch.provider = p;
      patch.model = m as string | null;
      patch.effort = e as string | null;
    }
  }

  if (Object.keys(patch).length === 0) return reject("갱신할 필드가 없습니다");
  return { ok: true, jobId: meta.id, patch };
}
```

- [ ] **Step 16: 통과 확인**

Run: `npx vitest run tests/jobs/policy.test.ts`
Expected: PASS(전 케이스 — `it.each` 거부 표 20+22행 포함).
주의(T1 형상 차이 대응, 의미 무변): `jobPolicy.provider`가 T1에서 `text("provider", { enum: LLM_PROVIDERS })`면 테스트의 `provider: "gemini" as never`는 그대로 통과하고, `JobPolicyPatch.provider`가 `LlmProvider | null`이 되어 `patch.provider = p`도 그대로 맞는다. `jobPolicy.jobId`가 enum 없는 text면 `"weekly" as never` 캐스트는 불필요하지만 무해하다.

- [ ] **Step 17: 관련 스위트 + 타입 검사 + 커밋**

```bash
npx vitest run tests/jobs tests/notes/llm-provider.test.ts tests/api/notes-policy-validate.test.ts tests/api/notes-policy-run-now.test.ts tests/home/note-policy-options.test.ts tests/notes/stage-names.test.ts --maxWorkers=4
npx tsc --noEmit
npx vitest run --maxWorkers=4
```
Expected: 전부 PASS, tsc 출력 없음(exit 0). 전량은 T1 뒤 기준선 + 이 태스크의 신규 테스트만큼 증가(삭제 0).

커밋(`.superpowers/`는 스테이징 금지 — 아래 목록만):
```bash
git add src/jobs/registry-meta.ts src/jobs/status-vocab.ts src/jobs/policy.ts src/notes/llm-provider.ts src/app/api/notes/policy/logic.ts tests/jobs/registry-meta.test.ts tests/jobs/status-vocab.test.ts tests/jobs/policy.test.ts tests/notes/llm-provider.test.ts tests/api/notes-policy-validate.test.ts
cat > .git/T2_COMMIT_MSG <<'EOF'
feat(jobs): 레지스트리 메타·상태 어휘·정책 로더 (실행 구조 리뉴얼 T2)

- registry-meta: 14잡 메타(그룹·모드·기본값·공급자/창 사용·단위)와 ⓘ 세 줄 전문, JOB_ORDER, 이력 라벨(구 값 포함)
- status-vocab: 상태 5어휘 라벨·색 한 벌 — blocked·aborted·partial은 실패색이 아니다
- policy: llm_policy/job_policy 로더·유효 정책 해석(덮어쓰기 null=전역, 공급자 단위 묶음)·저장·공급자 정지(reset 모르면 1시간)·수동 표지(seenAt 보존)·입력 검증
- llm-provider: 허용 어휘 표 한 벌(CLAUDE_MODELS/EFFORTS 신설·CODEX_MODELS 재수출·CODEX_EFFORTS minimal~xhigh — 판정 R7)
- 구 정책 API EFFORT_LEVELS는 CLAUDE_EFFORTS를 가리킨다(T9 은퇴 전까지 두 벌 금지)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .git/T2_COMMIT_MSG
rm .git/T2_COMMIT_MSG
```


---

### Task 3: 순수 스케줄러 — 신호 파서 · 시간당 링 · 일일 총량 · 잡 백오프 · `pickNextJob` (+ 데몬 골격 조각 이사)

스펙 §3(판정·시간당 상한·일일 총량·실패·한도·신호 어휘)·§9(판정 표·라운드로빈·링버퍼)와 skeleton Interfaces T3을 옮긴 태스크. 데몬(T6)이 매 깨움마다 묻는 "지금 어느 잡의 한 단위를 돌릴까"를 **DB·타이머 없는 순수 함수**로 세운다. 현행 `planNextWork`(우선순위 사다리 — 백로그가 틱을 가져가 배치·큐레이션이 굶는 §1 경로)를 대체하는 것이 요점이고, 그 파일(`src/notes/note-runner-loop.ts`)에서 새 데몬도 계속 쓸 두 조각(`lockHealth`·`startSafetyPoll` — 스펙 §3 "유지" 목록)은 여기서 `src/jobs/daemon-guards.ts`로 **이사**한다(원본 파일 삭제는 T9). `src/notes/run-policy.ts`의 `inWindow`(창 판정)도 같은 이유로 `src/jobs/scheduler.ts`로 이사한다(T9가 run-policy.ts를 지우면 T6이 창 판정을 잃는다).

> **구현자 제약(Global Constraints 재기재):** `claude -p`·codex·데몬 실행·`register-task`·dev 서버 재시작·실 네트워크·실DB 쓰기 금지 — 이 태스크는 DB도 안 켠다(전부 순수). `git add`는 경로 열거(`.claude/`·`storage/`·`output/`·`.superpowers/` 금지), 메시지는 `git commit -F <파일>`(BOM 금지), 끝에 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`. PowerShell `Get/Set-Content`로 소스 편집 금지 — 기존 파일(`src/notes/note-runner-loop.ts`·`src/notes/run-policy.ts`, 둘 다 **CRLF**)은 Edit 도구로만. 전량 vitest는 `--maxWorkers=4`.
>
> **완료 조건:** `npx tsc --noEmit` 0 오류 · 새 테스트 5파일 174건 초록 · 기존 `tests/notes/note-runner-loop.test.ts`·`tests/notes/run-policy.test.ts`가 **무수정**으로 초록(재내보내기) · 전량 = 기준선 + 174 · 커밋 5개 · `src/jobs/`에 트립와이어 금지어 0건.

**Files:**
- Create:
  - `src/jobs/signals.ts` — `Signal`·`parseSignal`·`formatSignal`
  - `src/jobs/rate-window.ts` — `RateWindow`(60분 링)·`dailyCounter`·`DailyCounter`
  - `src/jobs/backoff.ts` — `backoffUntil`·`jobBackoffUntil`·`RunRowLite`
  - `src/jobs/daemon-guards.ts` — `lockHealth`·`LockHealth`·`startSafetyPoll`·`SafetyPoll`(note-runner-loop.ts에서 이사)
  - `src/jobs/scheduler.ts` — `JobState`·`SchedulerInput`·`ProviderPause`·`JobVerdict`·`inWindow`(run-policy.ts에서 이사)·`isPaused`·`routeProvider`·`jobVerdict`·`pickNextJob`
  - `tests/jobs/signals.test.ts`(50) · `tests/jobs/rate-window.test.ts`(14) · `tests/jobs/backoff.test.ts`(21) · `tests/jobs/daemon-guards.test.ts`(7) · `tests/jobs/scheduler.test.ts`(82)
- Modify(소스):
  - `src/notes/note-runner-loop.ts` — `:79`(앵커 ``/** 안전망 폴링 손잡이 — 종료 경로에서 `stop()`을 부른다. */``)부터 파일 끝 `:111`(앵커 `return { stop: () => { clearInterval(id); } };`)까지를 재내보내기 3줄로 교체(Step 17). `planNextWork`·`mergeSignal`·`parseNotifyPayload`(`:27-77`)는 **무접촉** — 현행 데몬이 T6까지 계속 쓴다.
  - `src/notes/run-policy.ts` — `:6` import 뒤(앵커 `import type { LlmProvider } from "@/db/schema";`)에 import 1줄 · `:92-99` `inWindow` 도크+본문(앵커 `/** 시간 창 안인지(로컬 시 기준, start 포함·end 제외).` ~ `return hour >= startHour || hour < endHour; // 자정 넘김(예: 22~6)`)을 재내보내기로 교체(Step 23). `inPolicyWindow`(`:103`)·`shouldRunNow`(`:108`)는 무접촉 — 같은 이름을 import로 받으므로 본문이 그대로 돈다.
  - (줄 번호는 초안 시점 실측값이고 **앵커 문자열이 정본**이다.)
- Modify(테스트): 없음. `tests/notes/note-runner-loop.test.ts`(19건)·`tests/notes/run-policy.test.ts`(16건)는 재내보내기 덕에 **무수정 통과**가 이 태스크의 회귀 핀이다(두 파일의 삭제·갱신은 T9).
- Delete: 없음(원본 삭제는 T9 — `note-runner-loop.ts`·`run-policy.ts` 통째).
- **무접촉(의도):** `src/ops/job-runs.ts` `failureStreakOf`(재사용만 — 축소는 T7) · `src/notes/failure-cooldown.ts` `failureWaitMs`(재사용만 — 그 파일 `:5`의 "OS 60분 틱" 잔여 주석은 여기서 손대지 않는다: T3는 이 파일을 import만 하고 한 줄도 편집하지 않으므로 현행화는 이 태스크 몫이 아니다 — T9 Step 15 주석 현행화 표에 이미 이 파일 줄이 있어야 한다, 스펙 §1/R41) · `src/ops/schedule.ts` `RunFailure`·`curateDue`(`curateDue`의 은퇴는 T6/T9 — 규칙은 `jobBackoffUntil`가 일반화) · `scripts/note-run.ts`(배선은 T6) · `src/notes/notify.ts`(송신자를 `formatSignal`로 바꾸는 것은 T7·T9).
- **무접촉(통과만 확인 — 트립와이어):** `tests/notes/stage-names.test.ts`(src·scripts·tests 전역 스캔). 새 파일에 `--pass`·`PASS_*` 류가 없으므로 초록이어야 한다. T9가 세울 `tests/jobs/retired-names.test.ts`의 금지어(`note_run_policy`·`noteRunPolicy`·`runNowRequested`·`weekly-run`·`runWeekly`·`evolution`·`--stage`·`drain_notes`·`drain_batch`·`drain_curate`·`STAGE_MODES`, 스펙 §9는 `run_now`도)는 T3가 이 태스크에서 **새로 쓰는** 다섯 파일(`signals.ts`·`rate-window.ts`·`backoff.ts`·`daemon-guards.ts`·`scheduler.ts`)에 **주석으로도 쓰지 않는다** — 거부 표에 구 어휘를 적는 곳은 `tests/`뿐이다(retired-names의 스캔 범위는 src·scripts). `src/jobs/ids.ts`(T1 `LEGACY_JOB_NAMES`)·`src/jobs/registry-meta.ts`(T2 구 라벨 `evolution`)는 같은 `src/jobs/` 아래지만 R5 허용 목록이라 예외다 — 이 둘엔 이미 `evolution`이 있다(inspect-A #20·inspect-B #18). Step 26 grep은 이 둘을 제외하고 돈다.

**Interfaces:**
- Consumes:
  - T1: `JOB_IDS`·`type JobId`·`isJobId(x: unknown): x is JobId`(`src/jobs/ids.ts` — 코디네이터 R4 보강) · `jobRuns.status` 어휘에 `"partial"`(`src/db/schema.ts` — `JobRunRow["status"]`로만 닿는다).
  - T2: `JOB_META: Record<JobId, JobMeta>`·`JOB_ORDER: readonly JobId[]`·`type JobMeta`(`mode`·`usesProvider`·`usesWindow`·`defaults.{perHour?,intervalDays?}`)(`src/jobs/registry-meta.ts`) · `type EffectiveJobPolicy`(`{ jobId; enabled; perHour; intervalDays; provider; fallback; model; effort; manualRequestedAt }`)(`src/jobs/policy.ts` — **type import만**: policy.ts는 DB 모듈이라 런타임으로 끌어오지 않는다).
  - 기존 실물: `failureStreakOf`·`type JobRunRow`(`src/ops/job-runs.ts:293`) · `type RunFailure`(`src/ops/schedule.ts:32`) · `failureWaitMs`(`src/notes/failure-cooldown.ts:41`) · `NOTE_RUNNER_FAIL_COOLDOWN_MS`·`NOTE_RUNNER_FAIL_COOLDOWN_MAX_MS`·`NOTE_RUNNER_SAFETY_POLL_MS`·`LLM_PROVIDERS`·`type LlmProvider`(`src/db/schema.ts:1031-1052`).
- Produces(skeleton Interfaces T3 그대로 + 보강 표시 ⁺):
  - `src/jobs/signals.ts`: `type Signal = {kind:"paper_ready"; paperId: string} | {kind:"run"; jobId: JobId} | {kind:"resume"; provider: LlmProvider} | {kind:"tick"}` · `parseSignal(payload: string): Signal | null` · ⁺`formatSignal(s: Signal): string`(송신 한 벌 — T7 `/api/jobs/[id]/run`·`/api/jobs/resume`, T9 ingest 큐가 쓴다). **T3는 함수와 왕복 테스트만 낸다** — 송신 자리가 실제로 이 함수를 거치는지는 이 태스크의 완료 조건이 아니다: T7 `manual-request.ts`(`` `run:${jobId}` ``)·`resume/logic.ts`(`` `resume:${provider}` ``)가 리터럴로 짓고 있다면 `formatSignal({...})` 호출로 갈아타는 것은 그쪽(T7·T8) 몫이다(inspect-A #25/R42 — 소비처를 고치는 커밋은 T3 범위 밖, 여기서는 계약만 정본으로 둔다).
  - `src/jobs/rate-window.ts`: `class RateWindow { constructor(perHour: number); get perHour(): number; record(now: Date): void; remaining(now: Date): number; ⁺resize(perHour: number): void }` · `dailyCounter(): DailyCounter` · `type DailyCounter = { add(now: Date, n?: number): void; count(now: Date): number; remaining(now: Date, cap: number | null): number | null }`.
  - `src/jobs/backoff.ts`: `backoffUntil(lastFailures: RunFailure | null): Date | null` · ⁺`jobBackoffUntil(rows: readonly RunRowLite[]): Date | null`(job_runs 최근 행 → `failureStreakOf` → `backoffUntil`, partial 규칙 포함) · ⁺`type RunRowLite = Pick<JobRunRow, "startedAt" | "ok" | "status">`. **호출 범위 — 주기(periodic) 잡에만 건다.** 즉시·배치 잡의 실패는 단위(논문·엔티티 id) 문제라 failure-cooldown이 단위 id 키로 받으므로, 그 잡들의 job_runs 버킷 행(회차가 아니라 한 시간 묶음)에 이 함수를 걸면 안 된다 — T6 `runFactsOf`는 `registry[id].runRound != null`(= 주기 잡)일 때만 부르고, T7 화면(`view.ts jobRow`)도 14잡 전부가 아니라 같은 문턱으로 T6 판정을 재사용해야 한다(inspect-B #13: 무조건 걸면 note·enrich 버킷이 한 번 실패해도 화면은 "백오프"인데 데몬은 계속 도는 괴리가 생긴다 — 그 수정은 T7 쪽 몫).
  - `src/jobs/scheduler.ts`: `type JobState`(skeleton 칸 그대로) · `type SchedulerInput`(skeleton 칸 그대로; `paused`는 ⁺`ProviderPause` 별칭 = `{ claude: Date|null; codex: Date|null }`) · `pickNextJob(s: SchedulerInput): { jobId: JobId; manual: boolean } | null` · ⁺`type JobVerdict = "ready"|"off"|"paused"|"daily_cap"|"backoff"|"window"|"rate"|"not_due"|"no_work"` · ⁺`jobVerdict(job: JobState, s: SchedulerInput): JobVerdict`(T7 `JobRowView.status`가 "왜 안 도나"를 이것으로 판다) · ⁺`routeProvider(policy: Pick<EffectiveJobPolicy,"provider"|"fallback">, paused: ProviderPause, now: Date): LlmProvider | null`(T6이 호출 공급자를 고를 때 같은 답을 쓴다) · ⁺`isPaused(until: Date | null, now: Date): boolean` · ⁺`inWindow(startHour: number, endHour: number, hour: number): boolean`(run-policy.ts에서 이사 — T6 `buildSchedulerInput`이 `SchedulerInput.inWindow`를 이것으로 만든다).
  - `src/jobs/daemon-guards.ts`: `lockHealth(count: number, reacquired: boolean): LockHealth` · `type LockHealth = "held"|"reacquired"|"lost"` · `startSafetyPoll(fn, ms, onError?): SafetyPoll` · `type SafetyPoll = { stop: () => void }` — 시그니처·본문은 note-runner-loop.ts 그대로(T6이 import 경로만 바꾼다).

> **계약 해석·보강(구현자가 임의로 되돌리지 말 것 — 테스트가 핀으로 박는다):**
> 1. **즉시 잡도 시간당 상한을 지킨다.** skeleton의 "immediate: hasWork>0"을 문자 그대로 읽으면 Global Constraints의 "note·suggest perHour 20"이 어디에도 쓰이지 않고, 백로그 100편이 시간당 200호출을 낸다(J4 위반). 즉시 잡이 무시하는 것은 **창**(D9)이지 예산이 아니다 → `jobVerdict`에서 immediate·batch 모두 `rateRemaining>0`을 본다. periodic만 rate를 무시한다(주기가 예산).
> 2. **창은 모드가 아니라 `meta.usesWindow`로 건다.** curate는 periodic이면서 `usesWindow ✓`(스펙 §2 표 — 현행도 창 안 틱에서만 큐레이션)라, skeleton의 periodic 조건에 창을 덧붙인 것과 같다. note·suggest·judge·수확은 `usesWindow ✗`라 영향이 없다.
> 3. **공급자 정지는 폴백 경로까지 본다.** 유효 공급자가 정지돼도 `fallback ∧ 반대편 미정지`면 그 잡은 돈다(`routeProvider`가 반대편을 답한다). 문자 그대로("유효 provider 미정지")면 claude가 막히는 순간 codex가 살아 있어도 모든 LLM 잡이 선다 — 스펙 §3 "폴백 켜짐이면 보조 공급자로… 보조도 막히면 둘 다 정지"의 뜻과 반대다. T6은 정지된 주 공급자를 부르지 말고 `routeProvider`의 답을 주 공급자로 삼아야 한다.
> 4. **partial은 "다음 틱"까지 1단계 대기.** 스펙 §3 "partial은 백오프 없이 다음 틱"을 그대로 두면 lastOkAt이 안 움직여(partial ≠ ok) 30초 안전망이 곧바로 같은 회차를 다시 연다. 그래서 가장 최근 회차가 partial이면 `failureWaitMs(1)` = 1시간(= 60분 틱 리듬)을 주고, 몇 번 이어져도 늘리지 않는다. partial은 연속 실패를 **끊는다**(한 걸음은 나아갔다). partial 행의 `ok` 값(T1 파생 규칙)이 무엇이든 답이 같다 — 테스트가 두 값을 다 넣는다.
> 5. **수동은 일감 0도 무시한다**(skeleton "조건 무시, 정지 공급자만 존중"을 문자 그대로). 그래서 T6은 수동으로 뽑힌 잡을 실행한 **직후 반드시** `clearManual(db, jobId)` + 모인 `run:` 신호 소비를 해야 한다(안 하면 같은 잡이 영원히 최우선이다). 이 의무는 `pickNextJob` 도크에 적는다.
> 6. **코디네이터 판정과의 정합:** R2(`paused_<p>_until` null = 정지 아님, 한도 reset 미상은 now+1h 탐침) — `isPaused`가 null을 "정지 아님", `until ≤ now`를 자동 재개로 읽는다(경계 테스트 있음). R6(`createLlmCaller(deps).forPolicy(policy, llm)`) — T6은 `routeProvider`가 반대편을 답하면 `forPolicy({ ...policy, provider: 그 답 }, llm)`처럼 **정지된 주 공급자를 건너뛴 정책**을 넘겨야 한다(정지 공급자를 매 단위 한 번씩 두드리지 않게). R8(`hasWork`는 비싸 창 밖·상한 소진·주기 전엔 0 자리표시) — `jobVerdict`가 window·rate·not_due를 no_work보다 먼저 보므로 자리표시 0이 "일감 없음"으로 오독되지 않는다(판정 표 R8 3행이 핀). 수동은 hasWork를 보지 않으므로 R8의 "∨ 수동" 호출은 화면 표시용일 뿐 판정에는 필요 없다.

---

- [ ] **Step 0: 기준선 실측(T1·T2 산출물 존재 확인)**

```bash
git branch --show-current          # 기대: 이 사이클 브랜치(master면 중단하고 코디네이터에게)
git status --short                 # 기대: "?? .claude/" "?? output/"(+ 코디네이터 임시 파일)뿐
npx tsc --noEmit                   # 기대: 출력 없음
npx vitest run --maxWorkers=4 2>&1 | tail -6   # "Tests  N0 passed"의 N0·파일 수 F0 기록(T2 완료 시점 값)
grep -n "export const JOB_IDS\|export function isJobId" src/jobs/ids.ts         # 기대: 2줄
grep -n "export const JOB_META\|export const JOB_ORDER\|export type JobMeta" src/jobs/registry-meta.ts   # 기대: 3줄
grep -n "export type EffectiveJobPolicy" src/jobs/policy.ts                     # 기대: 1줄
grep -n '"partial"' src/db/schema.ts                                            # 기대: jobRuns status enum 안 1줄 이상
mkdir -p .superpowers/sdd/2026-09-23-job-runner tests/jobs
```

하나라도 없으면 T1·T2가 덜 끝난 것이다 — 이 태스크를 시작하지 않는다.

---

#### 3-A. 신호 어휘(`src/jobs/signals.ts`)

- [ ] **Step 1: 실패 테스트 — 받아들이는 표·거부 표·왕복**

`tests/jobs/signals.test.ts` 신설:

```ts
/**
 * 데몬 채널 신호 어휘(실행 구조 리뉴얼 스펙 §3). 송신자(도착 알림·[지금 실행]·[재개])와 수신자(데몬)는
 * 서로 다른 프로세스라 철자가 어긋나도 tsc가 못 잡는다 — 신호가 조용히 버려질 뿐이다. 그래서 받아들이는
 * 표·거부하는 표·송신 문자열 왕복을 여기서 못박는다. 거부 표에 구 어휘를 적는 곳은 이 테스트뿐이다
 * (src에는 주석으로도 쓰지 않는다 — T9 트립와이어).
 */
import { describe, it, expect } from "vitest";
import { JOB_IDS } from "@/jobs/ids";
import { parseSignal, formatSignal, type Signal } from "@/jobs/signals";

const UUID = "0f3b1f6a-0000-4000-8000-000000000000";

describe("parseSignal — 받아들이는 표", () => {
  const table: Array<[string, Signal]> = [
    ["tick", { kind: "tick" }],
    [`paper_ready:${UUID}`, { kind: "paper_ready", paperId: UUID }],
    // 대문자 uuid도 uuid다(Postgres는 소문자로 내지만 형식 검사는 뜻만 본다). id는 그대로 싣는다.
    [`paper_ready:${UUID.toUpperCase()}`, { kind: "paper_ready", paperId: UUID.toUpperCase() }],
    ["run:note", { kind: "run", jobId: "note" }],
    ["run:verify.author", { kind: "run", jobId: "verify.author" }],
    ["run:conferences", { kind: "run", jobId: "conferences" }],
    ["resume:claude", { kind: "resume", provider: "claude" }],
    ["resume:codex", { kind: "resume", provider: "codex" }],
  ];
  for (const [payload, expected] of table) {
    it(payload, () => { expect(parseSignal(payload)).toEqual(expected); });
  }

  it("JOB_IDS 전부가 run:<id>로 읽힌다(잡을 추가하면 [지금 실행]이 따로 손대지 않아도 통한다)", () => {
    for (const id of JOB_IDS) expect(parseSignal(`run:${id}`)).toEqual({ kind: "run", jobId: id });
  });
});

describe("parseSignal — 거부 표(null → 호출부가 로그만 남기고 무시)", () => {
  const table: Array<[string, string]> = [
    ["", "빈 문자열"],
    ["TICK", "대소문자를 관대하게 받지 않는다(송신자는 formatSignal 한 곳)"],
    [" tick", "앞 공백"],
    ["tick ", "뒤 공백"],
    ["run_now", "구 어휘 — run:note로 갈아탔다"],
    ["curate", "구 어휘 — run:curate로 갈아탔다"],
    ["resume", "구 어휘 — 공급자 없는 재개는 이제 뜻이 없다(정지가 공급자별이다)"],
    ["resume:", "공급자 빈칸"],
    ["resume:ollama", "공급자 어휘 밖(Ollama는 정지 대상이 아니다)"],
    ["resume:CLAUDE", "공급자 대소문자"],
    ["run:", "잡 빈칸"],
    ["run:weekly", "은퇴한 묶음 잡"],
    ["run:evolution", "은퇴한 잡"],
    ["run:notes", "구 job_runs 이름(잡 id는 note)"],
    ["run:verify", "검증은 잡 3개로 갈렸다(verify.benchmark·verify.author·verify.institution)"],
    ["run:Note", "잡 id 대소문자"],
    ["run:note:extra", "꼬리 붙은 잡 id"],
    ["paper_ready", "id 없는 도착"],
    ["paper_ready:", "id 빈칸"],
    ["paper_ready:not-a-uuid", "uuid 형식 아님"],
    [`paper_ready:${UUID} `, "uuid 뒤 공백"],
    [`paper_ready:${UUID}x`, "uuid 뒤 꼬리"],
  ];
  for (const [payload, why] of table) {
    it(`${JSON.stringify(payload)} — ${why}`, () => { expect(parseSignal(payload)).toBeNull(); });
  }
});

describe("formatSignal — 송신 문자열 한 벌(parseSignal과 왕복)", () => {
  const all: Signal[] = [
    { kind: "tick" },
    { kind: "paper_ready", paperId: UUID },
    { kind: "resume", provider: "claude" },
    { kind: "resume", provider: "codex" },
    ...JOB_IDS.map((jobId): Signal => ({ kind: "run", jobId })),
  ];
  for (const s of all) {
    it(`${formatSignal(s)} 왕복`, () => { expect(parseSignal(formatSignal(s))).toEqual(s); });
  }

  it("모양 핀 — 채널에 실리는 문자열은 스펙 §3 어휘 그대로", () => {
    expect(formatSignal({ kind: "run", jobId: "verify.author" })).toBe("run:verify.author");
    expect(formatSignal({ kind: "resume", provider: "codex" })).toBe("resume:codex");
    expect(formatSignal({ kind: "paper_ready", paperId: UUID })).toBe(`paper_ready:${UUID}`);
    expect(formatSignal({ kind: "tick" })).toBe("tick");
  });
});
```

- [ ] **Step 2: 실행 → 실패 확인**

```bash
npx vitest run --maxWorkers=4 tests/jobs/signals.test.ts
```

기대: FAIL — `Failed to resolve import "@/jobs/signals" from "tests/jobs/signals.test.ts"`.

- [ ] **Step 3: 최소 구현 — `src/jobs/signals.ts`**

```ts
/**
 * 데몬 채널(note_runner) 신호 어휘 — 파서와 조립기 한 벌(실행 구조 리뉴얼 스펙 §3).
 *
 * 왜 따로 두나: 신호 문자열은 **프로세스 경계를 넘는 계약**이다. 보내는 쪽(ingest 큐의 도착 알림,
 * /api/jobs의 [지금 실행]·[재개])과 듣는 쪽(데몬)이 서로 다른 프로세스라, 한쪽에서 철자를 바꾸면
 * tsc도 테스트도 모른 채 신호가 조용히 버려진다. 그래서 문자열을 만드는 곳(formatSignal)과 읽는 곳
 * (parseSignal)을 한 파일에 두고 왕복 테스트로 묶는다.
 *
 * 어휘 넷:
 *   paper_ready:<uuid>  논문 도착. id는 판정에 쓰지 않는다 — 무엇을 할지는 note 잡의 hasWork가 DB로
 *                       다시 센다(페이로드 id만 믿으면 같은 창에 준비된 다른 논문이 밀린다). 그래도
 *                       형식은 검사한다: 오타 페이로드를 신호로 삼지 않는다.
 *   run:<jobId>         사람의 [지금 실행]. jobId는 JOB_IDS 정본에 있어야 한다 — 은퇴한 잡 이름이
 *                       들어오면 거부한다(구버전 송신자가 조용히 먹히지 않게).
 *   resume:<provider>   공급자 수동 재개. 정지가 공급자별이라 재개도 공급자별이다.
 *   tick                내부 60분 타이머의 깨우기. 채널로 와도 해가 없다(재판정 한 번일 뿐).
 * 그 밖(접두 없는 구 어휘 포함)은 null — 호출부가 로그만 남기고 무시한다. 대소문자·공백을 관대하게
 * 받지 않는 이유도 같다: 송신자는 formatSignal 한 곳이라 다르게 생긴 문자열은 곧 고장 신호다.
 */
import { isJobId, type JobId } from "@/jobs/ids";
import { LLM_PROVIDERS, type LlmProvider } from "@/db/schema";

export type Signal =
  | { kind: "paper_ready"; paperId: string }
  | { kind: "run"; jobId: JobId }
  | { kind: "resume"; provider: LlmProvider }
  | { kind: "tick" };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 잡 id 가드는 T1의 isJobId 한 벌(T7 [id] 라우트 검증과 같은 함수 — 두 벌 방지, 코디네이터 R4).
const isProvider = (v: string): v is LlmProvider => (LLM_PROVIDERS as readonly string[]).includes(v);

/** 접두 뒤 나머지. 접두가 아니면 null(빈 문자열 ≠ null — "접두는 맞고 값이 비었다"를 가른다). */
function after(payload: string, prefix: string): string | null {
  return payload.startsWith(prefix) ? payload.slice(prefix.length) : null;
}

export function parseSignal(payload: string): Signal | null {
  if (payload === "tick") return { kind: "tick" };
  const paperId = after(payload, "paper_ready:");
  if (paperId != null) return UUID_RE.test(paperId) ? { kind: "paper_ready", paperId } : null;
  const jobId = after(payload, "run:");
  if (jobId != null) return isJobId(jobId) ? { kind: "run", jobId } : null;
  const provider = after(payload, "resume:");
  if (provider != null) return isProvider(provider) ? { kind: "resume", provider } : null;
  return null;
}

/** 채널에 싣는 문자열 — 송신자는 전부 이 함수를 거친다(리터럴을 흩지 않는다). */
export function formatSignal(s: Signal): string {
  switch (s.kind) {
    case "paper_ready": return `paper_ready:${s.paperId}`;
    case "run": return `run:${s.jobId}`;
    case "resume": return `resume:${s.provider}`;
    case "tick": return "tick";
  }
}
```

- [ ] **Step 4: 통과 확인**

```bash
npx vitest run --maxWorkers=4 tests/jobs/signals.test.ts   # 기대: Tests  50 passed (50)
npx tsc --noEmit                                           # 기대: 출력 없음
```

- [ ] **Step 5: 커밋**

`.superpowers/sdd/2026-09-23-job-runner/cm-T3-1.txt`를 Write로 작성(첫 바이트 BOM 금지 — `head -c1 <파일> | od -An -tu1`이 239면 재작성):

```
feat(jobs): 데몬 신호 어휘 한 벌 — parseSignal·formatSignal (paper_ready·run·resume·tick)

채널 문자열은 프로세스 경계를 넘는 계약이라 철자 표류를 tsc가 못 잡는다. 파서와 조립기를
한 파일에 두고 왕복 테스트로 묶는다. run:<id>는 JOB_IDS 정본만, resume:<provider>는
claude|codex만 받고 접두 없는 구 어휘는 거부한다(구버전 송신자가 조용히 먹히지 않게).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/jobs/signals.ts tests/jobs/signals.test.ts
git commit -F .superpowers/sdd/2026-09-23-job-runner/cm-T3-1.txt
```

---

#### 3-B. 시간당 링·일일 총량(`src/jobs/rate-window.ts`)

- [ ] **Step 6: 실패 테스트 — 링 경계·덮어쓰기·정규화·resize·자정 리셋**

`tests/jobs/rate-window.test.ts` 신설:

```ts
/**
 * 예산 두 가지(스펙 §3·J4) — 잡별 시간당 상한(60분 링)과 전역 일일 총량(로컬 자정 리셋).
 * 시각을 주입받는 순수 조각이라 진짜 한 시간을 기다리지 않는다. 링의 요점은 "가장 최근 N개만 들고 있어도
 * 창 안 건수의 답이 같다"이므로, 넘쳐 덮어쓴 뒤의 답을 따로 핀으로 박는다.
 */
import { describe, it, expect } from "vitest";
import { RateWindow, dailyCounter } from "@/jobs/rate-window";

const T0 = new Date("2026-09-23T03:00:00Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const at = (ms: number) => new Date(T0.getTime() + ms);

describe("RateWindow — 잡별 시간당 상한(60분 링)", () => {
  it("새 창은 상한 전부가 남아 있다", () => {
    const w = new RateWindow(3);
    expect(w.perHour).toBe(3);
    expect(w.remaining(T0)).toBe(3);
  });

  it("기록할 때마다 하나씩 줄고, 상한을 넘겨 기록해도(수동 실행) 0 아래로 내려가지 않는다", () => {
    const w = new RateWindow(3);
    w.record(at(0)); w.record(at(MIN)); w.record(at(2 * MIN));
    expect(w.remaining(at(3 * MIN))).toBe(0);
    w.record(at(4 * MIN)); // [지금 실행]은 상한을 무시하지만 기록은 한다
    expect(w.remaining(at(5 * MIN))).toBe(0);
  });

  it("경계: 정확히 60분 전 기록은 창 밖이다(60분-1ms까지는 창 안)", () => {
    const w = new RateWindow(3);
    w.record(at(0));
    expect(w.remaining(at(HOUR - 1))).toBe(2);
    expect(w.remaining(at(HOUR))).toBe(3);
  });

  it("링이 넘쳐 가장 오래된 기록을 덮어써도 창 안 건수가 정확하다", () => {
    const w = new RateWindow(2);
    w.record(at(0)); w.record(at(10 * MIN)); w.record(at(20 * MIN)); // 셋째가 0분 기록을 덮는다
    expect(w.remaining(at(HOUR + MIN))).toBe(0);      // 10분·20분 기록이 아직 창 안
    expect(w.remaining(at(HOUR + 10 * MIN))).toBe(1); // 10분 기록이 빠졌다
    expect(w.remaining(at(HOUR + 20 * MIN))).toBe(2);
  });

  it("여러 바퀴를 돌아도 최근 N개만 센다(며칠 사는 프로세스에서 배열이 자라지 않는다)", () => {
    const w = new RateWindow(3);
    for (let i = 0; i < 10; i++) w.record(at(i * MIN)); // 0..9분 — 링에는 7·8·9분만 남는다
    expect(w.remaining(at(9 * MIN))).toBe(0);
    expect(w.remaining(at(HOUR + 7 * MIN))).toBe(1); // 7분 만료 → 8·9분만 창 안
    expect(w.remaining(at(HOUR + 9 * MIN))).toBe(3);
  });

  it("상한 0은 끔 — 늘 0이고 기록해도 던지지 않는다", () => {
    const w = new RateWindow(0);
    expect(w.remaining(T0)).toBe(0);
    expect(() => w.record(T0)).not.toThrow();
    expect(w.remaining(at(2 * HOUR))).toBe(0);
  });

  it("상한 정규화 — 음수·NaN·Infinity는 0(끔), 소수는 내림", () => {
    expect(new RateWindow(-3).perHour).toBe(0);
    expect(new RateWindow(Number.NaN).perHour).toBe(0);
    expect(new RateWindow(Number.POSITIVE_INFINITY).perHour).toBe(0);
    expect(new RateWindow(2.7).perHour).toBe(2);
  });

  it("resize(줄임) — 가장 최근 기록을 새 길이만큼 보존한다", () => {
    const w = new RateWindow(3);
    w.record(at(0)); w.record(at(10 * MIN)); w.record(at(20 * MIN));
    w.resize(1);
    expect(w.perHour).toBe(1);
    expect(w.remaining(at(25 * MIN))).toBe(0);         // 20분 기록이 남았다
    expect(w.remaining(at(20 * MIN + HOUR))).toBe(1);
  });

  it("resize(늘림) — 기존 기록을 잃지 않는다(정책 저장 한 번으로 한 시간치 상한을 새로 얻지 않게)", () => {
    const w = new RateWindow(2);
    w.record(at(0)); w.record(at(10 * MIN));
    w.resize(5);
    expect(w.perHour).toBe(5);
    expect(w.remaining(at(15 * MIN))).toBe(3);
  });
});

describe("dailyCounter — 전역 일일 총량(로컬 자정 리셋)", () => {
  // 로컬 시각 생성자 — vitest는 TZ=UTC로 돌지만 이 생성자는 시간대와 무관하게 "그 날 그 시각"이다.
  const day = (d: number, h: number, m = 0, s = 0, ms = 0) => new Date(2026, 8, d, h, m, s, ms);

  it("처음엔 0 · 총량 null이면 남은 양도 null(상한 없음)", () => {
    const c = dailyCounter();
    expect(c.count(day(23, 9))).toBe(0);
    expect(c.remaining(day(23, 9), null)).toBeNull();
    expect(c.remaining(day(23, 9), 10)).toBe(10);
  });

  it("add는 1씩, n을 주면 n만큼(기동 시 오늘치 이력으로 시드하는 입구)", () => {
    const c = dailyCounter();
    c.add(day(23, 9));
    c.add(day(23, 9), 4);
    expect(c.count(day(23, 9))).toBe(5);
    expect(c.remaining(day(23, 9), 8)).toBe(3);
  });

  it("남은 양은 0 아래로 내려가지 않는다(수동 실행이 총량을 넘겨도)", () => {
    const c = dailyCounter();
    c.add(day(23, 9), 7);
    expect(c.remaining(day(23, 9), 5)).toBe(0);
  });

  it("로컬 자정에 0으로 돌아간다(23:59:59.999 → 00:00)", () => {
    const c = dailyCounter();
    c.add(day(23, 23, 59, 59, 999), 5);
    expect(c.count(day(23, 23, 59, 59, 999))).toBe(5);
    expect(c.count(day(24, 0))).toBe(0);
    expect(c.remaining(day(24, 0), 3)).toBe(3);
    c.add(day(24, 0));
    expect(c.count(day(24, 0))).toBe(1);
  });

  it("같은 날 안에서는 시각이 바뀌어도 누적된다", () => {
    const c = dailyCounter();
    c.add(day(23, 0, 0, 0, 1));
    c.add(day(23, 12));
    c.add(day(23, 23, 59));
    expect(c.count(day(23, 23, 59, 59))).toBe(3);
  });
});
```

- [ ] **Step 7: 실행 → 실패 확인**

```bash
npx vitest run --maxWorkers=4 tests/jobs/rate-window.test.ts
```

기대: FAIL — `Failed to resolve import "@/jobs/rate-window"`.

- [ ] **Step 8: 최소 구현 — `src/jobs/rate-window.ts`**

```ts
/**
 * 시간당 상한(잡별)과 일일 총량(전역) — 데몬의 예산 두 가지(실행 구조 리뉴얼 스펙 §3·J4). 순수·시각 주입.
 *
 * 왜 "회차 예산"이 아니라 시간 창인가(J4): 회차(한 번 깨어나 N편) 단위는 깨우는 리듬이 바뀌면 호출 수가
 * 같이 바뀐다 — 30초 안전망이 있는 데몬에서 "회당 10편"이 시간당 몇 편인지 아무도 모른다. "지난 60분
 * 동안 몇 단위를 끝냈나"는 깨우는 방식과 무관하게 같은 뜻이다.
 *
 * 왜 메모리인가: 이력(job_runs)은 틱 단위 묶음 행이라(§5) 60분 창의 경계를 행에서 다시 읽을 수 없고,
 * 60분짜리 기억을 DB에 두면 판정마다 질의가 는다. 재시작하면 창이 비는 대가는 최대 한 시간치 상한 1회분이고
 * 그 바깥 울타리가 일일 총량이다(기동 시 오늘치 이력으로 `add(now, n)` 시드 — T6).
 *
 * 링인 이유: 상한이 N이면 "창 안 기록 수"를 N까지만 셀 수 있으면 된다. 가장 최근 N개만 들고 있어도 답이
 * 같다 — 창 안 실제 건수가 N 이상이면 최근 N개가 전부 창 안이라 N으로 세고, N 미만이면 창 안 기록이 전부
 * 최근 N개 안에 있다. 그래서 수동 실행(상한 무시)이 링을 넘쳐도 답이 틀리지 않고, 며칠 사는 프로세스에서
 * 배열이 자라지 않는다(failure-cooldown이 Map 상한을 두는 것과 같은 걱정).
 */

const HOUR_MS = 60 * 60_000;

/** 상한 정규화 — 비유한값·음수는 0(= 끔), 소수는 내림. 링 길이가 곧 상한이라 정수여야 한다. */
function normLimit(perHour: number): number {
  return Number.isFinite(perHour) ? Math.max(0, Math.floor(perHour)) : 0;
}

export class RateWindow {
  /** 완료 시각(ms). 길이 = 상한. */
  private ring: number[];
  /** 다음 기록이 들어갈 자리 = 링이 찼을 때 가장 오래된 기록의 자리. */
  private head = 0;
  /** 채워진 칸 수(≤ 길이). 안 찬 동안은 0..filled-1이 기록이다. */
  private filled = 0;

  constructor(perHour: number) {
    this.ring = new Array<number>(normLimit(perHour)).fill(0);
  }

  get perHour(): number {
    return this.ring.length;
  }

  /** 한 단위를 끝냈다(완료 시각). 상한 0이면 기억할 자리가 없다 — 그 잡은 어차피 안 뽑힌다. */
  record(now: Date): void {
    const cap = this.ring.length;
    if (cap === 0) return;
    this.ring[this.head] = now.getTime();
    this.head = (this.head + 1) % cap;
    this.filled = Math.min(this.filled + 1, cap);
  }

  /** 지금 더 할 수 있는 단위 수. 창은 (now-60분, now] — 정확히 60분 전 기록은 이미 빠졌다
   *  (failure-cooldown의 "경계에서 풀린다"와 같은 규칙). */
  remaining(now: Date): number {
    const t = now.getTime();
    let used = 0;
    for (let i = 0; i < this.filled; i++) if (t - this.ring[i] < HOUR_MS) used += 1;
    return this.ring.length - used;
  }

  /** 정책에서 상한이 바뀌었다 — 가장 최근 기록을 새 길이만큼 보존해 링을 다시 만든다. 링을 새로
   *  만들기만 하면 [저장] 한 번으로 한 시간치 상한을 새로 얻는 구멍이 생긴다. */
  resize(perHour: number): void {
    const cap = normLimit(perHour);
    if (cap === this.ring.length) return;
    const chrono = this.chronological();
    const keep = chrono.slice(Math.max(0, chrono.length - cap));
    this.ring = new Array<number>(cap).fill(0);
    this.head = 0;
    this.filled = 0;
    for (const t of keep) this.record(new Date(t));
  }

  /** 기록을 오래된 것부터. 안 찬 동안 head = filled라 0..filled-1, 찬 뒤엔 head부터 한 바퀴다. */
  private chronological(): number[] {
    const cap = this.ring.length;
    const out: number[] = [];
    for (let i = 0; i < this.filled; i++) out.push(this.ring[(this.head - this.filled + i + cap) % cap]);
    return out;
  }
}

/** 로컬 날짜 열쇠 — 창 판정(inWindow가 now.getHours())과 같은 시계를 쓴다: 데몬 프로세스의 로컬 시간대. */
function dayKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

export type DailyCounter = {
  /** 호출(단위) n개를 셌다. 기동 시엔 오늘치 이력 합으로 한 번 시드한다. */
  add(now: Date, n?: number): void;
  /** 오늘(로컬) 센 수. 날짜가 바뀌었으면 0부터. */
  count(now: Date): number;
  /** 총량까지 남은 양. cap null = 총량 없음(null). 0 아래로 내려가지 않는다. */
  remaining(now: Date, cap: number | null): number | null;
};

/**
 * 전역 일일 총량 카운터(usesProvider 잡 합 — 무엇을 1로 셀지는 호출부 T6이 정한다). 자정 리셋은
 * 타이머가 아니라 **읽을 때** 날짜 열쇠를 비교해서 한다 — 데몬이 자정에 잠들어 있어도 어긋나지 않는다.
 */
export function dailyCounter(): DailyCounter {
  let key = "";
  let n = 0;
  const roll = (now: Date) => {
    const k = dayKey(now);
    if (k !== key) { key = k; n = 0; }
  };
  return {
    add(now, k = 1) { roll(now); n += k; },
    count(now) { roll(now); return n; },
    remaining(now, cap) {
      if (cap == null) return null;
      roll(now);
      return Math.max(0, cap - n);
    },
  };
}
```

- [ ] **Step 9: 통과 확인**

```bash
npx vitest run --maxWorkers=4 tests/jobs/rate-window.test.ts   # 기대: Tests  14 passed (14)
npx tsc --noEmit                                               # 기대: 출력 없음
```

- [ ] **Step 10: 커밋**

`cm-T3-2.txt`(BOM 금지):

```
feat(jobs): 시간당 상한 60분 링 · 일일 총량 카운터(자정 리셋)

"회차 예산"은 깨우는 리듬이 바뀌면 호출 수가 같이 바뀐다(J4). 잡별로 지난 60분의 완료 시각을
링(길이 = 상한)에 들고, 최근 N개만으로 창 안 건수의 답이 같음을 넘침·여러 바퀴 테스트로 핀한다.
resize는 최근 기록을 보존한다(저장 한 번으로 상한을 새로 얻지 않게). 일일 총량은 읽을 때 로컬
날짜 열쇠로 리셋한다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/jobs/rate-window.ts tests/jobs/rate-window.test.ts
git commit -F .superpowers/sdd/2026-09-23-job-runner/cm-T3-2.txt
```

---

#### 3-C. 잡 백오프(`src/jobs/backoff.ts`)

- [ ] **Step 11: 실패 테스트 — 산식 재사용·partial 규칙**

`tests/jobs/backoff.test.ts` 신설:

```ts
/**
 * 잡 백오프(스펙 §3 "실패") — 주기 잡 회차 실패 → 1h×2ⁿ⁻¹(상한 24h). 산식은 failureWaitMs, 연속 실패는
 * failureStreakOf와 **같은 함수**여야 한다(규칙 두 벌 금지). partial은 연속을 끊고 1단계(1시간)만 기다린다.
 * 입력 행은 startedAt 내림차순(T6의 질의가 그렇게 준다 — runFailureStreak와 같은 모양).
 */
import { describe, it, expect } from "vitest";
import { NOTE_RUNNER_FAIL_COOLDOWN_MS, NOTE_RUNNER_FAIL_COOLDOWN_MAX_MS } from "@/db/schema";
import { failureWaitMs } from "@/notes/failure-cooldown";
import { backoffUntil, jobBackoffUntil, type RunRowLite } from "@/jobs/backoff";

const HOUR = 3_600_000;
const at = (h: number) => new Date(`2026-09-20T${String(h).padStart(2, "0")}:00:00Z`);
const plus = (d: Date, hours: number) => new Date(d.getTime() + hours * HOUR);
const run = (h: number, status: RunRowLite["status"], ok: boolean = status === "ok"): RunRowLite =>
  ({ startedAt: at(h), ok, status });

describe("backoffUntil — 마지막 실패 + 1h×2ⁿ⁻¹(상한 24h)", () => {
  it("실패가 없으면 null(백오프 없음)", () => {
    expect(backoffUntil(null)).toBeNull();
  });

  const rows: Array<[n: number, hours: number]> = [[1, 1], [2, 2], [3, 4], [5, 16], [6, 24], [12, 24]];
  for (const [n, hours] of rows) {
    it(`연속 ${n}회 → 마지막 실패 + ${hours}시간`, () => {
      expect(backoffUntil({ at: at(0), n })).toEqual(plus(at(0), hours));
    });
  }

  it("산식은 failureWaitMs 한 벌이다(논문 실패 억제·큐레이션 백오프와 같은 규칙)", () => {
    for (const n of [1, 2, 3, 4, 7, 30]) {
      expect(backoffUntil({ at: at(0), n })!.getTime() - at(0).getTime())
        .toBe(failureWaitMs(n, NOTE_RUNNER_FAIL_COOLDOWN_MS, NOTE_RUNNER_FAIL_COOLDOWN_MAX_MS));
    }
  });
});

describe("jobBackoffUntil — job_runs 최근 행(내림차순) → 백오프 만료", () => {
  const table: Array<[string, RunRowLite[], Date | null]> = [
    ["이력 없음 → null", [], null],
    ["최신이 성공 → null(그 앞 실패는 갚은 빚)", [run(9, "ok"), run(8, "failed")], null],
    ["실패 1회 → +1h", [run(9, "failed"), run(8, "ok")], plus(at(9), 1)],
    ["실패 2회 연속 → 가장 최근 실패 +2h", [run(9, "failed"), run(8, "failed"), run(7, "ok")], plus(at(9), 2)],
    ["blocked는 세지도 끊지도 않는다(한도는 잡의 고장이 아니다)", [run(9, "blocked"), run(8, "failed")], plus(at(8), 1)],
    ["blocked만 → null", [run(9, "blocked")], null],
    ["aborted는 센다(재기동 증폭 방지)", [run(9, "aborted"), run(8, "aborted"), run(7, "ok")], plus(at(9), 2)],
    ["최신이 partial → 다음 틱(+1h)까지만", [run(9, "partial"), run(8, "failed"), run(7, "failed")], plus(at(9), 1)],
    ["partial이 이어져도 대기는 늘지 않는다", [run(9, "partial"), run(8, "partial"), run(7, "partial")], plus(at(9), 1)],
    ["blocked 뒤의 partial도 partial 규칙", [run(9, "blocked"), run(8, "partial")], plus(at(8), 1)],
    ["partial이 연속 실패를 끊는다(한 걸음은 나아갔다)", [run(9, "failed"), run(8, "partial"), run(7, "failed"), run(6, "failed")], plus(at(9), 1)],
    ["성공 뒤의 과거 partial은 무관", [run(9, "ok"), run(8, "partial")], null],
  ];
  for (const [name, rows, expected] of table) {
    it(name, () => { expect(jobBackoffUntil(rows)).toEqual(expected); });
  }

  it("partial 행의 ok 값(T1 파생 규칙)이 무엇이든 같은 답이다", () => {
    for (const ok of [true, false]) {
      expect(jobBackoffUntil([run(9, "partial", ok), run(8, "failed")])).toEqual(plus(at(9), 1));
      expect(jobBackoffUntil([run(9, "failed"), run(8, "partial", ok), run(7, "failed")])).toEqual(plus(at(9), 1));
    }
  });
});
```

- [ ] **Step 12: 실행 → 실패 확인**

```bash
npx vitest run --maxWorkers=4 tests/jobs/backoff.test.ts
```

기대: FAIL — `Failed to resolve import "@/jobs/backoff"`.

- [ ] **Step 13: 최소 구현 — `src/jobs/backoff.ts`**

```ts
/**
 * 잡 백오프(실행 구조 리뉴얼 스펙 §3 "실패") — 주기 잡의 회차가 실패하면 그 잡을 1h×2ⁿ⁻¹(상한 24h) 동안
 * 열지 않는다. 현행 큐레이션 전용 규칙(schedule.ts curateDue의 2단)을 전 주기 잡으로 일반화한 것이다.
 *
 * 규칙을 새로 적지 않는 이유: 대기 산식은 논문 실패 억제(failure-cooldown `failureWaitMs`)와, 연속 실패
 * 계산은 큐레이션 백오프(job-runs `failureStreakOf` — blocked는 세지도 끊지도 않고 aborted는 센다)와
 * **같은 함수**다. 백오프 규칙이 두 벌이면 한쪽만 고쳐지는 날이 온다 — 이 파일은 둘을 잇는 이음매뿐이다.
 *
 * 왜 job_runs(DB)에서 읽나(메모리 억제와 다른 점): 주기 잡의 회차는 며칠에 한 번이라 재시작을 건너
 * 기억해야 한다. 좌초(aborted)도 실패로 세므로 재기동이 반복되면 대기가 배로 는다.
 *
 * 즉시·배치 잡은 여기 오지 않는다: 그 잡들의 실패는 **단위**(논문·엔티티 id)의 문제라 failure-cooldown이
 * 단위 id 키로 받는다. 잡 전체를 멈추면 고장 난 1편 때문에 멀쩡한 99편이 기다린다.
 *
 * partial(부분 실패 — S2 429 등): 스펙은 "백오프 없이 다음 틱". 그런데 partial은 ok가 아니라 주기가
 * 계속 도래한 채라, 대기가 0이면 30초 안전망이 곧바로 같은 회차를 다시 연다. 그래서 가장 최근 회차가
 * partial이면 **첫 실패와 같은 1단계 대기**(1시간 = 60분 틱 리듬)만 주고, 이어져도 늘리지 않는다.
 * partial은 연속 실패를 끊는다 — 한 걸음은 나아갔다.
 */
import { NOTE_RUNNER_FAIL_COOLDOWN_MS, NOTE_RUNNER_FAIL_COOLDOWN_MAX_MS } from "@/db/schema";
import { failureWaitMs } from "@/notes/failure-cooldown";
import { failureStreakOf, type JobRunRow } from "@/ops/job-runs";
import type { RunFailure } from "@/ops/schedule";

/** 백오프 판정이 읽는 칸만 — T6 질의가 이 셋만 고른다(runFailureStreak와 같은 모양). */
export type RunRowLite = Pick<JobRunRow, "startedAt" | "ok" | "status">;

/** 마지막 실패 + failureWaitMs(n). 실패가 없으면 null. */
export function backoffUntil(lastFailures: RunFailure | null): Date | null {
  if (lastFailures == null) return null;
  const wait = failureWaitMs(lastFailures.n, NOTE_RUNNER_FAIL_COOLDOWN_MS, NOTE_RUNNER_FAIL_COOLDOWN_MAX_MS);
  return new Date(lastFailures.at.getTime() + wait);
}

/**
 * 한 잡의 최근 회차(startedAt 내림차순) → 백오프 만료 시각(없으면 null).
 * 가장 최근 partial 앞(더 최근)만 연속 실패로 센다 — partial이 연속을 끊는다. 그 구간에 실패가 없고
 * (blocked만 있거나 비었고) partial이 있으면 partial 시각 + 1단계.
 */
export function jobBackoffUntil(rows: readonly RunRowLite[]): Date | null {
  const cut = rows.findIndex((r) => r.status === "partial");
  const head = cut < 0 ? rows : rows.slice(0, cut);
  const streak = failureStreakOf(head);
  if (streak != null) return backoffUntil(streak);
  if (cut >= 0 && head.every((r) => r.status === "blocked")) {
    return backoffUntil({ at: rows[cut].startedAt, n: 1 });
  }
  return null;
}
```

- [ ] **Step 14: 통과 확인**

```bash
npx vitest run --maxWorkers=4 tests/jobs/backoff.test.ts tests/ops/job-runs.test.ts
# 기대: backoff 21 passed · job-runs는 기존 수 그대로(failureStreakOf 무접촉)
npx tsc --noEmit                                               # 기대: 출력 없음
```

- [ ] **Step 15: 커밋**

`cm-T3-3.txt`(BOM 금지):

```
feat(jobs): 잡 백오프 — failureStreakOf·failureWaitMs 재사용, partial은 다음 틱(1단계)까지

큐레이션 전용이던 실패 백오프(1h×2ⁿ⁻¹, ≤24h)를 전 주기 잡으로 일반화한다. 산식·연속 계산은
기존 함수 그대로라 규칙이 두 벌이 되지 않는다. partial은 연속 실패를 끊되, 대기 0이면 안전망이
같은 회차를 곧바로 다시 여므로 1시간(첫 실패와 같은 리듬)만 기다린다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/jobs/backoff.ts tests/jobs/backoff.test.ts
git commit -F .superpowers/sdd/2026-09-23-job-runner/cm-T3-3.txt
```

---

#### 3-D. 데몬 골격 조각 이사(`src/jobs/daemon-guards.ts`)

- [ ] **Step 16: 실패 테스트 — 이사한 자리에서 같은 핀**

`tests/jobs/daemon-guards.test.ts` 신설(본문은 `tests/notes/note-runner-loop.test.ts`의 `startSafetyPoll`·`lockHealth` describe 두 개를 import 경로만 바꿔 옮긴 것 — 원본 테스트는 T9가 파일째 지운다):

```ts
/**
 * 데몬 골격 조각 둘(스펙 §3 "유지" — 30초 안전망·잠금 건강 확인). note-runner-loop.ts에서 이사했다
 * (그 파일의 판정 본체는 잡 스케줄러로 대체돼 T9가 지운다). 배선(잠금·LISTEN·타이머)은 코디네이터 실측이고
 * 여기는 판정·타이머 손잡이만 가짜 타이머로 못박는다.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NOTE_RUNNER_SAFETY_POLL_MS } from "@/db/schema";
import { startSafetyPoll, lockHealth } from "@/jobs/daemon-guards";

describe("startSafetyPoll — NOTIFY 유실을 덮는 30초 그물", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("주기는 NOTE_RUNNER_SAFETY_POLL_MS 한 원천이다(러너에 리터럴 30_000을 적지 않는다)", () => {
    expect(NOTE_RUNNER_SAFETY_POLL_MS).toBe(30_000);
  });

  it("신호가 하나도 안 와도 주기마다 한 번씩 깨운다", () => {
    const fn = vi.fn();
    const poll = startSafetyPoll(fn, NOTE_RUNNER_SAFETY_POLL_MS);
    // 시작하자마자 부르지 않는다 — 기동 직후 첫 판정은 호출부가 이미 한 번 했다.
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(NOTE_RUNNER_SAFETY_POLL_MS - 1);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(NOTE_RUNNER_SAFETY_POLL_MS * 3);
    expect(fn).toHaveBeenCalledTimes(4);
    poll.stop();
  });

  it("stop 뒤에는 더 깨우지 않는다(종료 경로에서 타이머가 프로세스를 붙잡지 않게)", () => {
    const fn = vi.fn();
    const poll = startSafetyPoll(fn, NOTE_RUNNER_SAFETY_POLL_MS);
    vi.advanceTimersByTime(NOTE_RUNNER_SAFETY_POLL_MS);
    poll.stop();
    vi.advanceTimersByTime(NOTE_RUNNER_SAFETY_POLL_MS * 5);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("콜백이 던져도 다음 주기가 죽지 않는다(DB 일시 장애가 그물을 걷어 가면 안 된다)", () => {
    const errors: unknown[] = [];
    const fn = vi.fn(() => { throw new Error("db down"); });
    const poll = startSafetyPoll(fn, NOTE_RUNNER_SAFETY_POLL_MS, (e) => errors.push(e));
    vi.advanceTimersByTime(NOTE_RUNNER_SAFETY_POLL_MS * 3);
    expect(fn).toHaveBeenCalledTimes(3);
    expect(errors).toHaveLength(3);
    poll.stop();
  });
});

describe("lockHealth — 잠금이 아직 내 것인가", () => {
  it("행이 있으면 그대로 쥐고 있다(재획득 값이 와도 행 유무가 이긴다 — 사실이 먼저다)", () => {
    expect(lockHealth(1, false)).toBe("held");
    expect(lockHealth(1, true)).toBe("held");
  });
  it("행이 없는데 다시 잡혔으면 재획득(연결이 끊겼다 붙은 것 — 계속 진행)", () => {
    expect(lockHealth(0, true)).toBe("reacquired");
  });
  it("행이 없고 다시 못 잡으면 상실 — 다른 러너가 그 잠금을 쥐었다는 뜻이다", () => {
    expect(lockHealth(0, false)).toBe("lost");
  });
});
```

```bash
npx vitest run --maxWorkers=4 tests/jobs/daemon-guards.test.ts
```

기대: FAIL — `Failed to resolve import "@/jobs/daemon-guards"`.

- [ ] **Step 17: 구현 — 새 파일 + 원본을 재내보내기로**

(a) `src/jobs/daemon-guards.ts` 신설(본문은 `src/notes/note-runner-loop.ts:79-111`을 그대로 옮기되, 원본에서 `startSafetyPoll` 도크가 `LockHealth` 위로 떨어져 있던 배치를 바로잡는다):

```ts
/**
 * 데몬 골격 조각 둘 — 잠금 건강 판정(lockHealth)과 30초 안전망(startSafetyPoll).
 *
 * 실행 구조 리뉴얼 T3에서 src/notes/note-runner-loop.ts로부터 **이사**했다. 그 파일의 판정 본체(우선순위
 * 사다리·신호 병합·페이로드 파서)는 잡 스케줄러(scheduler.ts·signals.ts)로 대체돼 T9가 파일째 지우지만,
 * 이 둘은 스펙 §3 "유지" 목록(잠금 건강 확인·30초 안전망)이라 새 데몬도 그대로 쓴다.
 * scheduler.ts와 따로 둔 이유: startSafetyPoll은 타이머를 쥐는 조각이라, "DB·타이머를 건드리지 않는다"는
 * 스케줄러의 약속을 깨지 않게 한다. 둘 다 상주 러너(import하면 프로세스가 도는 파일) 밖에 있어야
 * 테스트가 닿는다.
 */

/** 잠금 상태 — `held`(그대로 쥐고 있다) · `reacquired`(끊겼다 다시 잡았다) · `lost`(남이 쥐었다). */
export type LockHealth = "held" | "reacquired" | "lost";

/**
 * advisory lock이 아직 내 세션의 것인가. 잠금은 **세션**에 붙으므로 잠금 커넥션이 조용히 끊겼다
 * 다시 붙으면 프로세스는 살아 있는데 잠금만 사라진다 — 그 창에 둘째 러너가 들어오면 같은 단위를
 * 동시에 돈다.
 *
 * 입력은 "내 백엔드가 그 잠금 행을 몇 개 쥐고 있나"(pg_locks 조회 결과)와 "0이었을 때 다시 잡아
 * 봤더니 잡혔나"뿐이다. 행이 있으면 재획득 값은 보지 않는다 — 사실이 시도보다 먼저다.
 */
export function lockHealth(count: number, reacquired: boolean): LockHealth {
  if (count > 0) return "held";
  return reacquired ? "reacquired" : "lost";
}

/** 안전망 폴링 손잡이 — 종료 경로에서 `stop()`을 부른다. */
export type SafetyPoll = { stop: () => void };

/**
 * NOTIFY 유실을 덮는 주기 깨우기. `setInterval` 한 줄을 굳이 감싸는 이유는 둘이다.
 *   1. 주기가 상수 한 원천(NOTE_RUNNER_SAFETY_POLL_MS)에서만 오게 한다 — 러너에 리터럴을 적으면
 *      화면 문구·주석과 조용히 갈린다.
 *   2. 콜백이 던져도 타이머가 죽지 않게 한다. DB 일시 장애로 이 그물이 걷히면 데몬은 살아 있는데
 *      일감만 쌓이는, 로그에도 안 남는 고장이 된다(LISTEN은 이미 끊겼을 수 있다).
 * 시작 직후에는 부르지 않는다 — 기동 직후 첫 판정은 호출부가 이미 한 번 했다.
 */
export function startSafetyPoll(fn: () => void, ms: number, onError?: (e: unknown) => void): SafetyPoll {
  const id = setInterval(() => {
    try { fn(); } catch (e) { onError?.(e); }
  }, ms);
  return { stop: () => { clearInterval(id); } };
}
```

(b) `src/notes/note-runner-loop.ts`(CRLF — Edit 도구로): `:79`의 앵커 줄 ``/** 안전망 폴링 손잡이 — 종료 경로에서 `stop()`을 부른다. */``부터 파일 끝 `:111`(앵커 `  return { stop: () => { clearInterval(id); } };` 다음 줄 `}`)까지 — 즉 `SafetyPoll` 타입, 떨어져 있던 `startSafetyPoll` 도크, `LockHealth` 타입, `lockHealth` 도크+함수, `startSafetyPoll` 함수 — 를 통째로 아래 3줄로 교체한다(`:1-77`의 `planNextWork`·`mergeSignal`·`parseNotifyPayload`와 머리주석은 한 글자도 안 바꾼다):

```ts
// 데몬 골격 조각 둘(lockHealth·startSafetyPoll)은 실행 구조 리뉴얼 T3에서 src/jobs/daemon-guards.ts로
// 이사했다 — 이 파일은 T9가 통째로 지우므로, 그때까지 기존 import(scripts/note-run.ts·테스트)가 깨지지 않게 다시 내보내기만 한다.
export { lockHealth, startSafetyPoll, type LockHealth, type SafetyPoll } from "@/jobs/daemon-guards";
```

- [ ] **Step 18: 통과 확인 — 새 자리 + 원본 무수정 테스트**

```bash
npx vitest run --maxWorkers=4 tests/jobs/daemon-guards.test.ts tests/notes/note-runner-loop.test.ts
# 기대: daemon-guards 7 passed · note-runner-loop 19 passed(무수정 — 재내보내기로 같은 함수가 온다)
npx tsc --noEmit        # 기대: 출력 없음(scripts/note-run.ts:109의 import가 재내보내기로 그대로 풀린다)
```

- [ ] **Step 19: 커밋**

`cm-T3-4.txt`(BOM 금지):

```
refactor(jobs): 데몬 골격 조각(lockHealth·startSafetyPoll)을 src/jobs/daemon-guards.ts로 이사

잠금 건강 확인·30초 안전망은 새 실행기도 그대로 쓰는 "유지" 목록이다. 판정 본체와 함께 지워질
note-runner-loop.ts에서 빼 두고, 그 파일은 T9 삭제까지 재내보내기만 한다(기존 러너·테스트 무수정).
떨어져 있던 startSafetyPoll 도크를 함수 바로 위로 되돌렸다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/jobs/daemon-guards.ts src/notes/note-runner-loop.ts tests/jobs/daemon-guards.test.ts
git commit -F .superpowers/sdd/2026-09-23-job-runner/cm-T3-4.txt
```

---

#### 3-E. 판정(`src/jobs/scheduler.ts`)

- [ ] **Step 20: 실패 테스트 — 판정 표 · 수동 · 라운드로빈 · 창**

`tests/jobs/scheduler.test.ts` 신설:

```ts
/**
 * 잡 스케줄러 판정(실행 구조 리뉴얼 스펙 §3·§9). 데몬은 테스트가 못 들어가는 자리라 판정만 순수 함수로
 * 뽑아 표로 못박는다 — 모드 3종(즉시·배치·주기) × 조건(켜짐·창·상한·백오프·정지·수동·일일 총량·일감)과
 * 라운드로빈(백로그 큰 즉시 잡이 있어도 배치·주기 잡의 차례가 돌아온다 — §1 굶김 경로의 반례).
 */
import { describe, it, expect } from "vitest";
import { JOB_IDS, type JobId } from "@/jobs/ids";
import { JOB_META, JOB_ORDER } from "@/jobs/registry-meta";
import type { EffectiveJobPolicy } from "@/jobs/policy";
import type { Signal } from "@/jobs/signals";
import {
  pickNextJob, jobVerdict, routeProvider, isPaused, inWindow,
  type JobState, type SchedulerInput, type JobVerdict,
} from "@/jobs/scheduler";

const NOW = new Date("2026-09-23T12:00:00Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const later = (ms: number) => new Date(NOW.getTime() + ms);

type JobPatch = Partial<Omit<JobState, "id" | "meta" | "policy">> & { policy?: Partial<EffectiveJobPolicy> };

/** 기본 = 켜짐·claude·폴백 끔·일감 1·상한 여유 5·한 번도 안 돎·백오프 없음·수동 아님. */
function job(id: JobId, p: JobPatch = {}): JobState {
  const { policy, ...rest } = p;
  const d = JOB_META[id].defaults;
  return {
    id,
    meta: JOB_META[id],
    policy: {
      jobId: id, enabled: true, perHour: d.perHour ?? null, intervalDays: d.intervalDays ?? null,
      provider: "claude", fallback: false, model: null, effort: null, manualRequestedAt: null,
      ...policy,
    },
    hasWork: 1, lastRunAt: null, lastOkAt: null, backoffUntil: null, rateRemaining: 5, manual: false,
    ...rest,
  };
}

type InputPatch = Partial<Omit<SchedulerInput, "jobs">>;

/** 기본 = 지금·창 안·정지 없음·총량 없음·신호 없음. */
function input(jobs: JobState[], p: InputPatch = {}): SchedulerInput {
  return {
    jobs, now: NOW, inWindow: true, paused: { claude: null, codex: null }, dailyRemaining: null, signals: [],
    ...p,
  };
}

const P = (claude: Date | null, codex: Date | null = null): InputPatch => ({ paused: { claude, codex } });

describe("전제 — 표가 기대는 메타 사실(T2 registry-meta)", () => {
  it("모드·공급자·창 표지가 스펙 §2 표 그대로다", () => {
    expect(JOB_META.note).toMatchObject({ mode: "immediate", usesProvider: true, usesWindow: false });
    expect(JOB_META.enrich).toMatchObject({ mode: "batch", usesProvider: true, usesWindow: true });
    expect(JOB_META["verify.author"]).toMatchObject({ mode: "batch", usesProvider: true, usesWindow: true });
    expect(JOB_META.judge).toMatchObject({ mode: "batch", usesProvider: false, usesWindow: false });
    expect(JOB_META.curate).toMatchObject({ mode: "periodic", usesProvider: true, usesWindow: true });
    expect(JOB_META.cwc).toMatchObject({ mode: "periodic", usesProvider: false, usesWindow: false });
    expect(JOB_META.conferences).toMatchObject({ mode: "periodic", usesProvider: false, usesWindow: false });
    expect(JOB_META.curate.defaults.intervalDays).toBe(7);
    expect(JOB_META.conferences.defaults.intervalDays).toBe(14);
  });
  it("JOB_ORDER는 잡 14개 전부를 한 번씩 담는다(동률 판정이 빠지는 잡이 없게)", () => {
    expect([...JOB_ORDER].sort()).toEqual([...JOB_IDS].sort());
  });
});

describe("jobVerdict — 판정 표(처음 걸린 사유가 답)", () => {
  const table: Array<[string, JobState, InputPatch, JobVerdict]> = [
    // ── 즉시(note) — 창은 안 보고(D9) 예산·정지·총량은 본다
    ["즉시: 일감 있으면 ready", job("note", { hasWork: 3 }), {}, "ready"],
    ["즉시: 창 밖이어도 ready(도착 즉시 처리)", job("note"), { inWindow: false }, "ready"],
    ["즉시: 일감 0이면 no_work", job("note", { hasWork: 0 }), {}, "no_work"],
    ["즉시: 시간당 상한 소진이면 rate(즉시 잡도 perHour 20을 지킨다)", job("note", { rateRemaining: 0 }), {}, "rate"],
    ["즉시: 꺼짐", job("note", { policy: { enabled: false } }), {}, "off"],
    ["즉시: 꺼짐이 정지보다 먼저 보인다", job("note", { policy: { enabled: false } }), P(later(HOUR)), "off"],
    ["즉시: claude 정지 중이면 paused", job("note"), P(later(HOUR)), "paused"],
    ["즉시: 정지 until이 정확히 지금이면 자동 재개(경계)", job("note"), P(NOW), "ready"],
    ["즉시: 정지 until이 지났으면 자동 재개", job("note"), P(ago(MIN)), "ready"],
    ["즉시: 폴백 켜짐 ∧ codex 살아 있음 → 돈다", job("note", { policy: { fallback: true } }), P(later(HOUR)), "ready"],
    ["즉시: 폴백 켜짐이어도 둘 다 정지면 paused", job("note", { policy: { fallback: true } }), P(later(HOUR), later(HOUR)), "paused"],
    ["즉시: 유효 공급자가 codex면 claude 정지와 무관", job("note", { policy: { provider: "codex" } }), P(later(HOUR)), "ready"],
    ["즉시: codex 공급자 ∧ codex 정지 ∧ 폴백 끔 → paused", job("note", { policy: { provider: "codex" } }), P(null, later(HOUR)), "paused"],
    ["즉시: 일일 총량 0이면 daily_cap", job("note"), { dailyRemaining: 0 }, "daily_cap"],
    ["즉시: 일일 총량 1 남음이면 ready", job("note"), { dailyRemaining: 1 }, "ready"],
    ["즉시: 백오프 중", job("note", { backoffUntil: later(MIN) }), {}, "backoff"],
    ["즉시: 백오프가 정확히 지금 끝나면 ready(경계)", job("note", { backoffUntil: NOW }), {}, "ready"],
    ["즉시: 수동 표지는 jobVerdict가 보지 않는다(pickNextJob의 몫)", job("note", { manual: true, hasWork: 0 }), {}, "no_work"],
    // ── 배치(enrich·verify.*) — 창·상한·일감
    ["배치: 창 안 ∧ 여유 ∧ 일감 → ready", job("enrich"), {}, "ready"],
    ["배치: 창 밖이면 window", job("enrich"), { inWindow: false }, "window"],
    ["배치: 상한 소진이면 rate", job("enrich", { rateRemaining: 0 }), {}, "rate"],
    ["배치: 일감 0이면 no_work", job("enrich", { hasWork: 0 }), {}, "no_work"],
    ["배치: 창 밖 ∧ 상한 소진이면 window가 먼저 보인다", job("enrich", { rateRemaining: 0 }), { inWindow: false }, "window"],
    ["배치: 꺼짐", job("enrich", { policy: { enabled: false } }), {}, "off"],
    ["배치: 정지", job("enrich"), P(later(HOUR)), "paused"],
    ["배치: 일일 총량 소진", job("enrich"), { dailyRemaining: 0 }, "daily_cap"],
    ["배치: 백오프", job("enrich", { backoffUntil: later(HOUR) }), {}, "backoff"],
    ["배치: verify.author도 같은 규칙(검증기 3종 = 잡 3개)", job("verify.author"), { inWindow: false }, "window"],
    // R8 — T6은 비싼 hasWork를 창 밖·상한 소진·주기 전에는 부르지 않고 0을 싣는다. 그 자리표시 0이
    // "일감 없음"으로 잘못 읽히지 않게 창·상한·주기 사유가 no_work보다 먼저 보여야 한다.
    ["R8: 창 밖 ∧ hasWork 자리표시 0 → window(no_work 아님)", job("enrich", { hasWork: 0 }), { inWindow: false }, "window"],
    ["R8: 상한 소진 ∧ hasWork 자리표시 0 → rate(no_work 아님)", job("enrich", { hasWork: 0, rateRemaining: 0 }), {}, "rate"],
    // ── 배치 비공급자(judge — Ollama) — 창·정지·총량 무관, 상한은 지킨다
    ["judge: 창 밖이어도 ready(usesWindow=false)", job("judge"), { inWindow: false }, "ready"],
    ["judge: 두 공급자 다 정지여도 ready(Ollama는 한도 정지의 영향 밖)", job("judge"), P(later(HOUR), later(HOUR)), "ready"],
    ["judge: 일일 총량 0이어도 ready(총량은 usesProvider 잡 합)", job("judge"), { dailyRemaining: 0 }, "ready"],
    ["judge: 시간당 상한은 지킨다", job("judge", { rateRemaining: 0 }), {}, "rate"],
    ["judge: 꺼짐", job("judge", { policy: { enabled: false } }), {}, "off"],
    // ── 주기(curate) — 주기·창·일감, 상한 무관
    ["curate: 한 번도 성공 없음 → ready", job("curate"), {}, "ready"],
    ["curate: 마지막 성공 + 7일 = 지금 → ready(경계 포함 — '이제 돌릴까')", job("curate", { lastOkAt: ago(7 * DAY) }), {}, "ready"],
    ["curate: 7일에 1ms 모자라면 not_due", job("curate", { lastOkAt: ago(7 * DAY - 1) }), {}, "not_due"],
    ["curate: 잡별 덮어쓰기 intervalDays 1이 메타 기본 7을 이긴다", job("curate", { lastOkAt: ago(DAY), policy: { intervalDays: 1 } }), {}, "ready"],
    ["curate: 창 밖이면 window(주기 잡이어도 usesWindow면 창을 지킨다)", job("curate"), { inWindow: false }, "window"],
    ["curate: 시간당 상한 0이어도 주기 잡은 무관", job("curate", { rateRemaining: 0 }), {}, "ready"],
    ["curate: 일감 0이면 no_work", job("curate", { hasWork: 0 }), {}, "no_work"],
    ["R8: 주기 전 ∧ hasWork 자리표시 0 → not_due(no_work 아님)", job("curate", { hasWork: 0, lastOkAt: ago(DAY) }), {}, "not_due"],
    ["curate: 주기가 됐어도 백오프 중이면 backoff", job("curate", { backoffUntil: later(HOUR) }), {}, "backoff"],
    ["curate: 정지", job("curate"), P(later(HOUR)), "paused"],
    ["curate: 일일 총량 소진", job("curate"), { dailyRemaining: 0 }, "daily_cap"],
    // ── 주기 수확(conferences·cwc) — 공급자·창·총량 무관
    ["conferences: 7일 전 성공 → not_due(14일 주기)", job("conferences", { lastOkAt: ago(7 * DAY) }), {}, "not_due"],
    ["conferences: 14일 전 성공 → ready", job("conferences", { lastOkAt: ago(14 * DAY) }), {}, "ready"],
    ["cwc: 창 밖·두 공급자 정지·총량 소진이어도 ready", job("cwc"),
      { inWindow: false, dailyRemaining: 0, paused: { claude: later(HOUR), codex: later(HOUR) } }, "ready"],
    ["cwc: 꺼짐", job("cwc", { policy: { enabled: false } }), {}, "off"],
    ["cwc: 백오프", job("cwc", { backoffUntil: later(HOUR) }), {}, "backoff"],
  ];
  for (const [name, j, patch, expected] of table) {
    it(name, () => { expect(jobVerdict(j, input([j], patch))).toBe(expected); });
  }
});

describe("pickNextJob — 후보 중 가장 오래 기다린 잡", () => {
  it("잡이 없거나 후보가 없으면 null", () => {
    expect(pickNextJob(input([]))).toBeNull();
    expect(pickNextJob(input([job("note", { hasWork: 0 }), job("enrich")], { inWindow: false }))).toBeNull();
  });

  it("후보가 하나면 그 잡(수동 아님)", () => {
    expect(pickNextJob(input([job("note")]))).toEqual({ jobId: "note", manual: false });
  });

  it("lastRunAt 오름차순 — 더 오래 기다린 잡이 먼저", () => {
    const jobs = [job("note", { lastRunAt: ago(MIN) }), job("enrich", { lastRunAt: ago(10 * MIN) })];
    expect(pickNextJob(input(jobs))?.jobId).toBe("enrich");
  });

  it("한 번도 안 돈 잡(lastRunAt null)이 먼저", () => {
    const jobs = [job("note", { lastRunAt: ago(DAY) }), job("judge", { lastRunAt: null })];
    expect(pickNextJob(input(jobs))?.jobId).toBe("judge");
  });

  it("동률(둘 다 null·같은 시각)은 JOB_ORDER가 가른다 — 입력 배열 순서와 무관", () => {
    const pairs: Array<[JobId, JobId]> = [
      ["note", "enrich"], ["enrich", "judge"], ["verify.benchmark", "verify.institution"], ["cwc", "rebuild"],
    ];
    for (const [a, b] of pairs) {
      const first = JOB_ORDER.indexOf(a) < JOB_ORDER.indexOf(b) ? a : b;
      for (const lastRunAt of [null, ago(HOUR)]) {
        const jobs = [job(a, { lastRunAt }), job(b, { lastRunAt })];
        expect(pickNextJob(input(jobs))?.jobId).toBe(first);
        expect(pickNextJob(input([...jobs].reverse()))?.jobId).toBe(first);
      }
    }
  });

  it("후보가 아닌 잡은 아무리 오래 기다렸어도 안 뽑힌다", () => {
    const jobs = [job("enrich", { lastRunAt: null }), job("note", { lastRunAt: ago(MIN) })];
    expect(pickNextJob(input(jobs, { inWindow: false }))).toEqual({ jobId: "note", manual: false });
  });

  it("수동(job.manual) — 꺼짐·일감 0·창 밖·상한·주기 전·백오프·총량 소진을 전부 무시하고 최우선", () => {
    const curate = job("curate", {
      manual: true, hasWork: 0, lastRunAt: ago(MIN), lastOkAt: ago(MIN), rateRemaining: 0,
      backoffUntil: later(HOUR), policy: { enabled: false },
    });
    const note = job("note", { lastRunAt: null });
    expect(pickNextJob(input([note, curate], { inWindow: false, dailyRemaining: 0 })))
      .toEqual({ jobId: "curate", manual: true });
  });

  it("run:<id> 신호도 같은 수동이다(NOTIFY가 표지보다 먼저 닿아도)", () => {
    const jobs = [job("note"), job("enrich", { lastRunAt: ago(MIN) })];
    const signals: Signal[] = [{ kind: "run", jobId: "enrich" }];
    expect(pickNextJob(input(jobs, { inWindow: false, signals }))).toEqual({ jobId: "enrich", manual: true });
  });

  it("수동도 공급자 정지는 못 넘는다 — 그 요청은 남겨 두고 일반 후보로 내려간다", () => {
    const jobs = [job("curate", { manual: true }), job("judge")];
    expect(pickNextJob(input(jobs, P(later(HOUR))))).toEqual({ jobId: "judge", manual: false });
  });

  it("수동 + 주 공급자 정지여도 폴백 경로가 살아 있으면 간다", () => {
    const jobs = [job("curate", { manual: true, policy: { fallback: true } }), job("judge")];
    expect(pickNextJob(input(jobs, P(later(HOUR))))).toEqual({ jobId: "curate", manual: true });
  });

  it("Ollama·수확 잡의 수동은 두 공급자 정지 중에도 간다", () => {
    const jobs = [job("cwc", { manual: true, lastOkAt: ago(MIN) }), job("note")];
    expect(pickNextJob(input(jobs, P(later(HOUR), later(HOUR))))).toEqual({ jobId: "cwc", manual: true });
  });

  it("수동이 여럿이면 그 안에서도 가장 오래 기다린 쪽", () => {
    const jobs = [job("enrich", { manual: true, lastRunAt: ago(MIN) }), job("cwc", { manual: true, lastRunAt: ago(HOUR) })];
    expect(pickNextJob(input(jobs))).toEqual({ jobId: "cwc", manual: true });
  });

  it("목록에 없는 잡의 run: 신호는 무시한다(--job 필터로 잡을 좁힌 경우)", () => {
    const signals: Signal[] = [{ kind: "run", jobId: "curate" }];
    expect(pickNextJob(input([job("note")], { signals }))).toEqual({ jobId: "note", manual: false });
  });

  it("run: 밖의 신호(paper_ready·resume·tick)는 판정을 바꾸지 않는다 — 깨우기일 뿐", () => {
    const jobs = [job("note", { lastRunAt: ago(MIN) }), job("enrich", { lastRunAt: ago(HOUR) })];
    const base = pickNextJob(input(jobs));
    expect(base).toEqual({ jobId: "enrich", manual: false });
    const others: Signal[] = [
      { kind: "tick" },
      { kind: "paper_ready", paperId: "0f3b1f6a-0000-4000-8000-000000000000" },
      { kind: "resume", provider: "claude" },
    ];
    for (const sig of others) expect(pickNextJob(input(jobs, { signals: [sig] }))).toEqual(base);
  });

  it("입력을 바꾸지 않는다(순수)", () => {
    const s = input([job("note", { manual: true }), job("enrich")], { signals: [{ kind: "run", jobId: "enrich" }] });
    const snapshot = JSON.stringify(s);
    pickNextJob(s);
    expect(JSON.stringify(s)).toBe(snapshot);
  });
});

/**
 * 라운드로빈(스펙 §3·§9) — 데몬 루프 흉내. 뽑힌 잡의 한 단위를 끝냈다고 치고(일감-1·상한-1·lastRunAt=지금,
 * 주기 잡은 lastOkAt도) 1분 뒤 다시 묻는다. 종전 사다리에서는 백로그가 있는 한 배치가 한 번도 못 돌았다.
 */
function simulate(jobs: JobState[], steps: number, p: Omit<InputPatch, "now"> = {}): JobId[] {
  let cur = jobs;
  const picks: JobId[] = [];
  for (let i = 0; i < steps; i++) {
    const now = new Date(NOW.getTime() + i * MIN);
    const got = pickNextJob(input(cur, { ...p, now }));
    if (got == null) break;
    picks.push(got.jobId);
    cur = cur.map((j) => j.id !== got.jobId ? j : {
      ...j,
      hasWork: j.hasWork - 1,
      rateRemaining: j.rateRemaining - 1,
      lastRunAt: now,
      lastOkAt: j.meta.mode === "periodic" ? now : j.lastOkAt,
    });
  }
  return picks;
}

describe("라운드로빈 — 한 단위마다 재판정", () => {
  it("백로그 100인 즉시 잡과 배치 잡이 교대하고, 배치가 비면 즉시 잡이 상한까지 돈다", () => {
    const picks = simulate([
      job("note", { hasWork: 100, rateRemaining: 20, lastRunAt: null }),
      job("enrich", { hasWork: 3, rateRemaining: 10, lastRunAt: ago(HOUR) }),
    ], 40);
    expect(picks).toEqual([
      "note", "enrich", "note", "enrich", "note", "enrich",
      ...Array<JobId>(17).fill("note"), // note 상한 20 중 3을 교대 중에 썼다
    ]);
  });

  it("즉시·배치·Ollama·주기 넷이 첫 네 번에 한 번씩 돌고, 주기 잡은 한 번 뒤 주기 전으로 빠진다", () => {
    const picks = simulate([
      job("note", { hasWork: 100, rateRemaining: 20 }),
      job("enrich", { hasWork: 5, rateRemaining: 10 }),
      job("judge", { hasWork: 5, rateRemaining: 60 }),
      job("curate", { hasWork: 1 }),
    ], 13);
    expect(new Set(picks.slice(0, 4))).toEqual(new Set<JobId>(["note", "enrich", "judge", "curate"]));
    expect(new Set(picks.slice(4, 7))).toEqual(new Set<JobId>(["note", "enrich", "judge"]));
    expect(picks.filter((id) => id === "curate")).toHaveLength(1);
  });

  it("창 밖에서는 즉시 잡만 돈다(배치는 창을 기다린다)", () => {
    const picks = simulate([job("note", { hasWork: 5 }), job("enrich", { hasWork: 5 })], 20, { inWindow: false });
    expect(picks).toEqual(Array<JobId>(5).fill("note"));
  });

  it("두 공급자가 다 정지여도 judge·수확은 교대로 돈다(LLM 잡만 선다)", () => {
    const picks = simulate(
      [job("note", { hasWork: 5 }), job("judge", { hasWork: 2 }), job("cwc", { hasWork: 1 })],
      20,
      P(later(DAY), later(DAY)),
    );
    expect([...picks].sort()).toEqual(["cwc", "judge", "judge"]);
    expect(picks).not.toContain("note");
  });
});

describe("inWindow — 조용한 시간 창(로컬 시, start 포함·end 제외)", () => {
  const table: Array<[number, number, number, boolean, string]> = [
    [0, 0, 13, true, "0·0 = 하루 종일(스펙 §4 기본)"],
    [5, 5, 4, true, "start==end면 어느 값이든 하루 종일"],
    [0, 8, 0, true, "start 포함"],
    [0, 8, 7, true, "창 안"],
    [0, 8, 8, false, "end 제외"],
    [22, 6, 23, true, "자정 넘김 — 밤"],
    [22, 6, 5, true, "자정 넘김 — 새벽"],
    [22, 6, 12, false, "자정 넘김 — 낮은 창 밖"],
  ];
  for (const [start, end, hour, expected, why] of table) {
    it(`${start}~${end}시, ${hour}시 → ${expected} (${why})`, () => {
      expect(inWindow(start, end, hour)).toBe(expected);
    });
  }
});

describe("isPaused · routeProvider — 정지와 폴백 경로", () => {
  it("isPaused: null = 정지 아님, 미래 = 정지, 정확히 지금·과거 = 자동 재개", () => {
    expect(isPaused(null, NOW)).toBe(false);
    expect(isPaused(later(1), NOW)).toBe(true);
    expect(isPaused(NOW, NOW)).toBe(false);
    expect(isPaused(ago(HOUR), NOW)).toBe(false);
  });

  it("routeProvider: 주 공급자가 살아 있으면 주, 막히면 폴백일 때만 반대편, 둘 다 막히면 null", () => {
    const free = { claude: null, codex: null };
    const claudeOut = { claude: later(HOUR), codex: null };
    const codexOut = { claude: null, codex: later(HOUR) };
    const bothOut = { claude: later(HOUR), codex: later(HOUR) };
    expect(routeProvider({ provider: "claude", fallback: false }, free, NOW)).toBe("claude");
    expect(routeProvider({ provider: "claude", fallback: false }, claudeOut, NOW)).toBeNull();
    expect(routeProvider({ provider: "claude", fallback: true }, claudeOut, NOW)).toBe("codex");
    expect(routeProvider({ provider: "claude", fallback: true }, bothOut, NOW)).toBeNull();
    expect(routeProvider({ provider: "codex", fallback: false }, claudeOut, NOW)).toBe("codex");
    expect(routeProvider({ provider: "codex", fallback: true }, codexOut, NOW)).toBe("claude");
  });
});
```

(건수: 전제 2 · 판정 표 51 · pickNextJob 15 · 라운드로빈 4 · inWindow 8 · 정지/경로 2 = **82**.)

- [ ] **Step 21: 실행 → 실패 확인**

```bash
npx vitest run --maxWorkers=4 tests/jobs/scheduler.test.ts
```

기대: FAIL — `Failed to resolve import "@/jobs/scheduler"`.

- [ ] **Step 22: 최소 구현 — `src/jobs/scheduler.ts`**

```ts
/**
 * 잡 스케줄러 판정(순수) — "지금 어느 잡의 한 단위를 돌릴까"(실행 구조 리뉴얼 스펙 §3).
 *
 * 종전 판정은 우선순위 사다리였다: 백로그가 있으면 틱을 노트가 가져가 그 시간의 배치·큐레이션이 통째로
 * 건너뛰어졌다(§1 굶김 경로). 여기서는 사다리 대신 **후보 집합 + 가장 오래 기다린 잡**이다. 데몬은 한 번에
 * 한 단위만 돌리고 다시 묻는다 — 그래서 백로그 100편이 있어도 배치 잡의 차례가 한 단위마다 돌아온다.
 *
 * pickNextJob 규칙:
 *   1. 수동 요청(`run:<id>` 신호 또는 job_policy.manual_requested_at 표지)은 조건을 무시하고 최우선이다 —
 *      꺼짐·창·상한·주기·백오프·일일 총량·일감 0 모두 무시. 존중하는 것은 **공급자 정지** 하나다: 한도는
 *      "지금은 아무도 못 답한다"라 버튼도 못 넘는다. 호출부(T6) 의무: 수동으로 뽑힌 잡을 돌린 **직후**
 *      clearManual + 모인 run: 신호 소비 — 안 하면 같은 잡이 영원히 최우선이다(일감 0이어도 뽑히므로).
 *   2. 그 밖의 후보 = jobVerdict가 "ready"인 잡. 판정 순서(처음 걸린 사유가 답):
 *      꺼짐 → 공급자 정지 → 일일 총량 → 백오프 → 창 → 시간당 상한(즉시·배치)/주기(주기) → 일감.
 *   3. 후보 중 lastRunAt 오름차순(null = 한 번도 안 돈 잡이 먼저), 동률은 JOB_ORDER(화면 순서).
 *
 * 공급자 정지와 폴백: 잡의 유효 공급자가 정지돼도 폴백이 켜져 있고 반대편이 살아 있으면 그 잡은 돈다
 * (routeProvider가 답할 공급자를 고른다 — T6은 이 답을 그 호출의 주 공급자로 삼는다). 폴백의 목적이
 * "주 공급자가 막혀도 큐가 서지 않게"이기 때문이다. 둘 다 정지면 usesProvider 잡만 서고 Ollama(judge)·
 * 수확 잡은 계속 돈다. 정지 시각이 지나면 판정이 스스로 통과한다(자동 재개 — 경계 포함).
 *
 * 창은 모드가 아니라 메타의 usesWindow로 건다 — 큐레이션(주기·창 준수)과 배치 잡이 같은 규칙을 쓴다.
 * 시간당 상한은 즉시·배치 잡 모두에 건다: 즉시 잡이 무시하는 것은 창(D9)이지 예산이 아니다
 * (note·suggest의 perHour 20이 그 자리). 주기 잡은 주기가 곧 예산이라 상한을 보지 않는다.
 *
 * 순수인 이유: 상주 데몬(scripts/note-run.ts)은 import하면 프로세스가 도는 파일이라 테스트가 못 닿는다.
 * 입력(JobState)을 DB·메모리에서 긁어 오는 일은 T6 buildSchedulerInput의 몫이고, 여기엔 시각 읽기·타이머·
 * DB가 없다(now도 주입). 런타임 import는 순수 상수 모듈(registry-meta) 하나뿐이라 클라 번들에 실려도 된다.
 */
import type { LlmProvider } from "@/db/schema";
import type { JobId } from "@/jobs/ids";
import { JOB_ORDER, type JobMeta } from "@/jobs/registry-meta";
import type { EffectiveJobPolicy } from "@/jobs/policy";
import type { Signal } from "@/jobs/signals";

const DAY_MS = 86_400_000;

export type JobState = {
  id: JobId;
  policy: EffectiveJobPolicy;
  meta: JobMeta;
  /** 지금 처리 가능한 단위 수(JobDef.hasWork). 0이면 돌리지 않는다 — 잡 사이 순서 의존의 대체(§2). */
  hasWork: number;
  /** 마지막으로 한 단위(주기 잡은 한 회차)를 **끝낸** 시각 — 성공·실패·blocked 무관. 라운드로빈의 열쇠라
   *  데몬 메모리 값이 정본이다(기동 직후엔 job_runs 최신 행으로 시드 — T6). */
  lastRunAt: Date | null;
  /** 마지막 status='ok' 회차의 시각 — 주기 판정용. partial은 ok가 아니다(다음 틱에 이어가야 한다). */
  lastOkAt: Date | null;
  /** 잡 백오프 만료(backoff.ts jobBackoffUntil) — 주기 잡만 채운다. 즉시·배치 잡의 단위 실패는
   *  failure-cooldown(단위 id 키)이 받으므로 여기는 null이다. */
  backoffUntil: Date | null;
  /** RateWindow.remaining(now) — 즉시·배치 잡에만 쓴다(주기 잡은 무시). */
  rateRemaining: number;
  /** job_policy.manual_requested_at이 서 있다(NOTIFY 유실 대비 표지). */
  manual: boolean;
};

/** llm_policy.paused_<provider>_until. null = 정지 아님 · 미래 = 정지 중 · 지금/과거 = 자동 재개. */
export type ProviderPause = { claude: Date | null; codex: Date | null };

export type SchedulerInput = {
  jobs: JobState[];
  now: Date;
  /** 전역 조용한 시간 창 안인가 = inWindow(window_start_hour, window_end_hour, now.getHours()). */
  inWindow: boolean;
  paused: ProviderPause;
  /** 일일 총량 남은 양(dailyCounter.remaining). null = 총량 없음. usesProvider 잡에만 적용한다. */
  dailyRemaining: number | null;
  /** 지난 판정 이후 모인 신호. 판정에 쓰는 것은 run:<id>뿐 — 나머지는 "다시 판정하라"는 깨우기다. */
  signals: Signal[];
};

/** 잡이 지금 왜 안 도는가(또는 돌 수 있는가) — 화면 상태 열(T7)이 같은 답을 쓴다. */
export type JobVerdict =
  | "ready" | "off" | "paused" | "daily_cap" | "backoff" | "window" | "rate" | "not_due" | "no_work";

/** 시간 창 안인지(로컬 시, start 포함·end 제외). start==end면 하루 종일(스펙 §4 기본 0·0).
 *  run-policy.ts에서 이사했다(규칙 한 벌 — 그 파일은 재내보내기만 하다 T9에 지워진다). */
export function inWindow(startHour: number, endHour: number, hour: number): boolean {
  if (startHour === endHour) return true; // 하루 종일
  if (startHour < endHour) return hour >= startHour && hour < endHour;
  return hour >= startHour || hour < endHour; // 자정 넘김(예: 22~6)
}

/** 정지 중인가 — until이 **지금보다 뒤**일 때만. 정확히 그 시각이면 재개(자동 재개의 경계). */
export function isPaused(until: Date | null, now: Date): boolean {
  return until != null && until.getTime() > now.getTime();
}

/**
 * 이 잡의 LLM 호출을 받을 공급자 — 주 공급자가 살아 있으면 주, 막혔으면 폴백일 때만 반대편, 둘 다
 * 막혔으면 null(= 정지). 반대편 계산은 llm-provider.ts otherProvider와 같은 뜻이다(그 모듈은 schema
 * 런타임을 끌어오므로 순수 판정 모듈에서는 한 줄로 적는다).
 */
export function routeProvider(
  policy: Pick<EffectiveJobPolicy, "provider" | "fallback">,
  paused: ProviderPause,
  now: Date,
): LlmProvider | null {
  if (!isPaused(paused[policy.provider], now)) return policy.provider;
  if (!policy.fallback) return null;
  const other: LlmProvider = policy.provider === "claude" ? "codex" : "claude";
  return isPaused(paused[other], now) ? null : other;
}

/** 주기 도래 — 마지막 성공 + 간격 ≤ now(경계 포함: "이제 돌릴까"는 제때여야 한다). 간격은 잡별 덮어쓰기
 *  → 메타 기본값 순. 둘 다 없으면(주기 잡 선언 누락) 돌리지 않는다 — 무한 반복보다 멈춤이 안전하다. */
function periodicDue(job: JobState, now: Date): boolean {
  const days = job.policy.intervalDays ?? job.meta.defaults.intervalDays ?? null;
  if (days == null) return false;
  if (job.lastOkAt == null) return true;
  return job.lastOkAt.getTime() + days * DAY_MS <= now.getTime();
}

export function jobVerdict(job: JobState, s: SchedulerInput): JobVerdict {
  if (!job.policy.enabled) return "off";
  if (job.meta.usesProvider) {
    if (routeProvider(job.policy, s.paused, s.now) == null) return "paused";
    if (s.dailyRemaining != null && s.dailyRemaining <= 0) return "daily_cap";
  }
  if (job.backoffUntil != null && job.backoffUntil.getTime() > s.now.getTime()) return "backoff";
  if (job.meta.usesWindow && !s.inWindow) return "window";
  if (job.meta.mode === "periodic") {
    if (!periodicDue(job, s.now)) return "not_due";
  } else if (job.rateRemaining <= 0) {
    return "rate";
  }
  return job.hasWork > 0 ? "ready" : "no_work";
}

/** JOB_ORDER 안 자리. 목록에 없는 id는 맨 뒤(레지스트리 누락이 판정을 죽이지 않게 — 전수는 테스트가 핀). */
function orderIndex(id: JobId): number {
  const i = JOB_ORDER.indexOf(id);
  return i < 0 ? Number.MAX_SAFE_INTEGER : i;
}

/** a가 b보다 오래 기다렸나 — lastRunAt 오름차순(null 먼저), 동률은 JOB_ORDER. */
function waitsLonger(a: JobState, b: JobState): boolean {
  const ta = a.lastRunAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  const tb = b.lastRunAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  if (ta !== tb) return ta < tb;
  return orderIndex(a.id) < orderIndex(b.id);
}

function longestWaiting(jobs: readonly JobState[]): JobState | null {
  let best: JobState | null = null;
  for (const j of jobs) if (best == null || waitsLonger(j, best)) best = j;
  return best;
}

/** 수동이 넘지 못하는 유일한 벽 — 공급자 정지(폴백 경로까지 막힌 경우). */
function manualAllowed(job: JobState, s: SchedulerInput): boolean {
  return !job.meta.usesProvider || routeProvider(job.policy, s.paused, s.now) != null;
}

export function pickNextJob(s: SchedulerInput): { jobId: JobId; manual: boolean } | null {
  const asked = new Set<JobId>();
  for (const sig of s.signals) if (sig.kind === "run") asked.add(sig.jobId);
  const manual = longestWaiting(s.jobs.filter((j) => (j.manual || asked.has(j.id)) && manualAllowed(j, s)));
  if (manual != null) return { jobId: manual.id, manual: true };
  const ready = longestWaiting(s.jobs.filter((j) => jobVerdict(j, s) === "ready"));
  return ready == null ? null : { jobId: ready.id, manual: false };
}
```

- [ ] **Step 23: `inWindow` 원본을 재내보내기로 — `src/notes/run-policy.ts`(CRLF — Edit 도구로)**

(a) `:6` 앵커 `import type { LlmProvider } from "@/db/schema";` 바로 다음 줄에 추가:

```ts
import { inWindow } from "@/jobs/scheduler";
```

(b) `:92-99`의 `inWindow` 도크 3줄 + 함수 5줄(앵커 시작 `/** 시간 창 안인지(로컬 시 기준, start 포함·end 제외). start==end면 24시간 창(항상 true).`, 끝 `  return hour >= startHour || hour < endHour; // 자정 넘김(예: 22~6)` 다음 줄 `}`)을 아래로 교체:

```ts
/** 시간 창 판정은 실행 구조 리뉴얼 T3에서 src/jobs/scheduler.ts로 이사했다(규칙 한 벌 — 이 파일은 T9가
 *  지운다). 기존 소비자(inPolicyWindow·shouldRunNow·테스트)가 깨지지 않게 다시 내보낸다. */
export { inWindow };
```

`inPolicyWindow`(`:103-105`)·`shouldRunNow`(`:108-124`)의 `inWindow(...)` 호출은 (a)의 import로 그대로 풀린다 — 무접촉. 이 파일은 `"use client"` 컴포넌트(`src/app/status/note-policy.tsx:5`)가 import하지만, scheduler.ts의 런타임 import는 순수 상수 모듈 `registry-meta` 하나뿐이라 클라 번들 규율에 맞는다.

- [ ] **Step 24: 통과 확인**

```bash
npx vitest run --maxWorkers=4 tests/jobs/scheduler.test.ts tests/notes/run-policy.test.ts
# 기대: scheduler 82 passed · run-policy 16 passed(무수정 — 재내보내기)
npx tsc --noEmit                                               # 기대: 출력 없음
```

- [ ] **Step 25: 커밋**

`cm-T3-5.txt`(BOM 금지):

```
feat(jobs): 순수 스케줄러 pickNextJob — 후보 집합 + 가장 오래 기다린 잡(라운드로빈)

우선순위 사다리(백로그가 틱을 가져가 배치·큐레이션이 굶던 경로)를 대체한다. 후보 = 켜짐 ∧ 공급자
경로 있음 ∧ 일일 총량 ∧ 백오프 밖 ∧ 창(usesWindow) ∧ 상한(즉시·배치)/주기(주기) ∧ 일감,
그중 lastRunAt 오름차순·동률 JOB_ORDER. 수동은 공급자 정지만 존중한다. 폴백 경로가 살아 있으면
주 공급자 정지 중에도 돈다(routeProvider). jobVerdict는 화면 상태 열이 같은 답을 쓰도록 내보낸다.
창 판정 inWindow를 run-policy.ts에서 이사하고 원본은 재내보내기만 한다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/jobs/scheduler.ts src/notes/run-policy.ts tests/jobs/scheduler.test.ts
git commit -F .superpowers/sdd/2026-09-23-job-runner/cm-T3-5.txt
```

---

- [ ] **Step 26: 관련 스위트 + 트립와이어 + tsc + 전량**

```bash
npx vitest run --maxWorkers=4 tests/jobs/signals.test.ts tests/jobs/rate-window.test.ts tests/jobs/backoff.test.ts tests/jobs/daemon-guards.test.ts tests/jobs/scheduler.test.ts tests/notes/note-runner-loop.test.ts tests/notes/run-policy.test.ts tests/notes/failure-cooldown.test.ts tests/ops/job-runs.test.ts tests/notes/stage-names.test.ts tests/api/curate-now.test.ts
# 기대: 전부 초록 — 새 5파일 174건(50+14+21+7+82) + 기존 파일은 Step 0 기준 수 그대로

grep -rnE "note_run_policy|noteRunPolicy|runNowRequested|weekly-run|runWeekly|evolution|--stage|drain_notes|drain_batch|drain_curate|STAGE_MODES|run_now" src/jobs/ --exclude=ids.ts --exclude=registry-meta.ts
# 기대: 출력 없음. src/jobs/ids.ts(T1 LEGACY_JOB_NAMES)·registry-meta.ts(T2 구 라벨 evolution)는 R5 허용
# 목록이라 예외로 뺀다 — 그대로 훑으면 이 둘에 이미 evolution이 있어 "출력 없음"이 거짓이 된다
# (inspect-A #20·inspect-B #18). 이 grep은 T3가 이번 태스크에서 새로 쓴 다섯 파일만 본다.

npx tsc --noEmit
# 기대: 출력 없음

npx vitest run --maxWorkers=4 2>&1 | tail -6
# 기대: Tests  N0+174 passed · Test Files F0+5 passed(Step 0 기록값 기준)

git status --short
# 기대: 커밋 대상 없음("?? .claude/" "?? output/" 등 커밋 금지 대상만)
git log --oneline -5
# 기대: cm-T3-1..5의 제목 5줄
```


---

### Task 4 (T4a): 러너 타입·러너 5종·큐 술어

**목적:** LLM 큐 8잡(note·suggest·enrich·verify.benchmark·verify.author·verify.institution·curate·judge)의 `hasWork`·`runOne`/`runRound`를 기존 함수 위에 배선한다. 러너 계약 타입(`runners/types.ts`)과 LLM 호출 추적·provenance 헬퍼(`runners/common.ts`)는 **리포 한 벌**이다 — Task 5(`llm-call.ts`·`harvest.ts`)는 이것을 import만 한다. 레지스트리(`JOB_REGISTRY`) 배선은 Task 5의 `HARVEST_RUNNERS`가 있어야 해서 **Task 6(T4b)**로 나뉜다(이 파일 아래쪽). 데몬(Task 7)은 그 표만 보고 "한 단위 실행 → 재판정"을 돈다(설계 §2·§3 — 라운드로빈의 재료).

**실행 순서(R29):** Task 4(이 태스크) → Task 5 → Task 6. 이 태스크는 `src/jobs/registry.ts`·`@/jobs/runners/harvest`를 만들지도 import하지도 않는다.

**Files:**
- Create: `src/jobs/runners/types.ts` — 러너 계약 타입 한 벌(`LlmReply`·`CallLlm`·`JobCtx`·`UnitResult`·`RoundResult`·`JobRunners`·`JobDef`·`HarvestJobId`) — Task 5·6·7이 여기서 import
- Create: `src/jobs/runners/common.ts` — LLM 호출 추적(`trackLlm`·`LlmCounters`·`LlmTracker`)·provenance(`replyLabel`·`replyModel`·`replyEffort`)·단위 결과 조각(`blockedUnit`·`limitReason`·`emptyUnit`·`isEmptyUnit`) — 리포 한 벌(Task 5에 `replyProvenance`·`tallyReply`·`LlmTally`를 따로 두지 않는다)
- Create: `src/jobs/runners/cooldown.ts` — 잡별 단위 억제 기억(`unitCooldown`·`clearUnitCooldowns`)
- Create: `src/jobs/runners/note.ts` — `noteRunners`·`suggestRunners`
- Create: `src/jobs/runners/enrich.ts` — `enrichRunners`
- Create: `src/jobs/runners/verify.ts` — `createVerifyRunners(kind, opts)`·`VERIFY_COUNT_PEEK`
- Create: `src/jobs/runners/curate.ts` — `curateRunners`·`curateCounters`
- Create: `src/jobs/runners/judge.ts` — `createJudgeRunners(deps)`·`OLLAMA_PROBE_TTL_MS`
- Modify: `src/notes/select-targets.ts` — import 줄(`import { and, count, desc, eq, isNotNull, isNull, ne, notInArray, or, sql } from "drizzle-orm";`) · import 블록 **바로 뒤**(`export type NoteTarget` 앞)에 머리 마커 `// ── 잡 레지스트리 큐 술어(T4a) ──` · `noPendingIngestJob` 상수 뒤에 술어 상수 2개 + 큐 단위 SQL판(`PaperQueue`·`QUEUE_SQL`·`paperQueueWhere`·`countPaperQueue`·`nextPaperTarget`) + 끝 마커 `// ── 잡 레지스트리 큐 술어 끝 ──` · `countBacklog`의 `or(` 블록. **파일 끝에는 아무것도 붙이지 않는다**(R30 — Task 10이 옛 함수를 심볼 앵커로 지울 때 이 블록을 건드리지 않게)
- Modify: `src/notes/run-enrich.ts` — `EnrichDeps.callLlm` 반환형(`=> string;` → `=> string | Promise<string>;`) · `runEnrich` 본문 `const raw = deps.callLlm(` → `const raw = await deps.callLlm(`
- Modify: `src/verify/run-verify.ts` — `function closeVerifierDeps(` → `export function closeVerifierDeps(` (+ 도크 한 줄)
- Modify: `src/citations/llm-judge.ts` — `judgeBatch`의 대상 조회·JS 필터 블록을 SQL 술어 상수 `judgeCandidateWhere` 한 벌로 바꾸고 `countJudgeCandidates`(SQL count) 추가
- Delete: 없음(`scripts/note-run.ts`·`src/notes/drain-notes.ts`는 Task 7·Task 10 몫 — 이 태스크는 건드리지 않는다)
- Test(Create): `tests/jobs/runners/ctx-fixture.ts`(테스트 헬퍼 — `.test.ts` 아님) · `tests/jobs/runners/common.test.ts` · `tests/notes/select-targets-queue.test.ts` · `tests/jobs/runners/note.test.ts` · `tests/jobs/runners/enrich.test.ts` · `tests/jobs/runners/verify.test.ts` · `tests/jobs/runners/curate.test.ts` · `tests/jobs/runners/judge.test.ts`
- Test(기존 — 무수정 통과 확인): `tests/notes/select-targets.test.ts`(countBacklog 리팩터 핀) · `tests/notes/run-enrich.test.ts`(동기 stub이 await로도 동작) · `tests/citations/llm-judge.test.ts`·`tests/citations/build.test.ts`(대상 술어 SQL화 — 동작 불변) · `tests/verify/**` · `tests/notes/stage-names.test.ts`(새 파일에 구 단계 이름 0건)

**Interfaces:**
- Consumes:
  - Task 1: `JOB_IDS`·`type JobId`(`@/jobs/ids`) · `type JobRunStatus`(`@/db/schema` — Task 1이 `"partial"`을 더한 어휘; R4대로 schema가 `../jobs/ids`를 재수출해도 이 import 경로는 산다) · `type LlmProvider`·`CODEX_DEFAULT_MODEL`·`NOTE_RUNNER_FAIL_COOLDOWN_MS`(`@/db/schema`, 기존)
  - Task 2: `type JobMeta`(`cheapBacklog: boolean` 포함 — R40)·`JOB_META`(`@/jobs/registry-meta`) · `type EffectiveJobPolicy`·`type LlmPolicy`(`@/jobs/policy`)
  - 기존: `selectNoteTargets`·`selectSuggestTargets`·`countBacklog`(select-targets) · `selectEnrichTargetsWithStats`·`EnrichTarget`(classify/enrich-targets) · `runEnrich`·`emptyEnrichTally`·`addEnrichResult`·`addEnrichFailure`·`enrichDoneLine`(notes/run-enrich) · `VERIFIER_FACTORIES`·`Verifier`·`VerifierFactory`·`VerifierSelection`·`VerifyOutcome`(verify/verifier) · `emptyPassVTally`·`addPassVResult`·`addPassVFailure`·`addPassVUnparsed`·`passVTargetLine`·`PassVTally`·`RunVerifyDeps`(verify/run-verify) · `runCurate`·`CurateRunSummary`(curate/run) · `judgeBatch`·`JUDGE_MODEL`·`JUDGE_BATCH_LIMIT`(citations/llm-judge) · `ollamaAvailable`(llm/ollama) · `LlmProvider`(llm/types — Ollama 쪽) · `LimitError`·`asLimitError`(notes/llm-limit) · `createFailureCooldown`·`FailureCooldown`(notes/failure-cooldown) · `providerLabel`(notes/llm-provider) · `CLI_DEFAULT`(notes/claude-args) · `formatRunError`(ops/job-runs) · `buildFactPackage`·`buildSystemPackage`(notes/context-package) · `buildPaperContext`(papers/context) · `buildNotePrompt`·`buildSuggestPrompt`·`buildSectionsDigest`(notes/prompts) · `ingestNote`·`ingestSuggestions`·`IngestSuggestionsResult`(notes/ingest-note) · `parseNoteOutput`(notes/types) · `loadSuggestInput`·`SuggestInput`(notes/suggest-input)
  - `CallLlm`의 실전 생산자는 Task 5 `createLlmCaller(deps).forPolicy(policy, llm)`(`src/jobs/llm-call.ts`, R6)다 — 그 반환형이 곧 이 태스크의 `CallLlm`이다(Task 5는 `import type { CallLlm, LlmReply } from "@/jobs/runners/types"`로 받고 재선언·재수출하지 않는다). 이 태스크의 러너 테스트는 목(`scriptedLlm`)으로 대신한다.
- Produces (**리포 한 벌** — R28: Task 5·6·7·8은 import만 하고 같은 이름을 다시 선언하지 않는다):
  - `src/jobs/runners/types.ts`: `LlmReply = { text: string; provider: LlmProvider; model: string | null; effort: string | null; fellBack: boolean }` · `CallLlm = (prompt: string, opts: { allowedTools?: readonly string[] }) => Promise<LlmReply>` · `JobCtx = { db: Db; policy: EffectiveJobPolicy; llm: LlmPolicy; callLlm: CallLlm; embed: (text: string) => Promise<number[]>; log: (msg: string) => void; shouldStop: () => boolean; manual: boolean }` · `UnitResult = { status: "ok"|"failed"|"blocked"; unitId: string; counters: Record<string, number>; provider?: string; model?: string; error?: string; resetAt?: Date | null }` · `RoundResult = { status: JobRunStatus; unitCount: number; counters: Record<string, number>; provider?: string; model?: string; error?: string; resetAt?: Date | null }` · `JobRunners = { hasWork(ctx): Promise<number>; runOne?(ctx): Promise<UnitResult>; runRound?(ctx): Promise<RoundResult> }` · `JobDef = JobMeta & JobRunners` · `HarvestJobId = Extract<JobId, "cwc"|"github"|"conferences"|"s2"|"authors"|"rebuild">` — Task 5 `HARVEST_RUNNERS`는 `satisfies Record<HarvestJobId, JobRunners>`로 이 두 타입을 만족시킨다(자체 `HarvestRunner`·`HarvestJobId` 선언 없음)
  - `src/jobs/runners/common.ts`: `trackLlm(ctx): LlmTracker`·`type LlmTracker`·`type LlmCounters = { llmClaude; llmCodex; llmFallbacks }` · provenance `replyLabel(r)`("claude:sonnet"·"codex:gpt-x" — null 모델은 각 CLI 센티널, 형식 정본 `providerLabel`)·`replyModel(r)`(job_runs.model 칸)·`replyEffort(r)`(null → `CLI_DEFAULT`) · `blockedUnit`·`limitReason`·`emptyUnit`·`isEmptyUnit`
  - `src/jobs/runners/cooldown.ts`: `unitCooldown(job: JobId): FailureCooldown` · `clearUnitCooldowns(job?: JobId): void` — **Task 7 소비**: `run:<id>` 수동 신호에 `clearUnitCooldowns(id)`, `resume:<provider>`에 `clearUnitCooldowns()`
  - 러너(전부 `JobRunners`): `noteRunners`·`suggestRunners`(`runners/note.ts`) · `enrichRunners` · `createVerifyRunners(kind: "benchmark"|"author"|"institution", opts?)` · `curateRunners`·`curateCounters(s)` · `createJudgeRunners(deps?)` — Task 6이 레지스트리에 싣는다
  - `src/notes/select-targets.ts`: `type PaperQueue = "note" | "suggest"` · `countPaperQueue(db, queue, excludeIds?)` · `nextPaperTarget(db, queue, excludeIds?)` — 머리 마커 블록 안(R30)
  - `src/citations/llm-judge.ts`: `countJudgeCandidates(db): Promise<number>`(SQL count — judgeBatch와 같은 술어 상수)
  - `src/verify/run-verify.ts`: `closeVerifierDeps` export
- **러너 counters 키 표(R36 — 값은 전부 숫자, 없는 키 = 0으로 읽는다. Task 8 `summarizeRun`은 이 키를 그대로 읽는다):**

  | 잡 | 입구 | counters 키 |
  |---|---|---|
  | note | runOne | `doneA`(1) · `deposited` · `autoApplied` · `skippedRejected` · `skippedUnknown` · `failed`(실패 시 1) + LLM 3키. 종료 요청으로 suggest를 건너뛴 단위는 `doneA` + LLM 3키뿐 |
  | suggest | runOne | `doneB`(1) · `deposited` · `autoApplied` · `skippedRejected` · `skippedUnknown` · `failed`(실패 시 1) + LLM 3키. `doneA`는 없다(note 단위 전용) |
  | enrich | runOne | `EnrichTally` 전 칸: `targetsD` · `doneD` · `failedD` · `dCreated` · `dUpdated` · `dNoChange` · `dUnparsed` · `dIdentical` · `dSkippedLocked` · `dSectionSumMismatch` + LLM 3키 |
  | verify.* | runOne | `PassVTally` 전 칸: `targetsV` · `doneV` · `failedV` · `vCreated` · `vFolded` · `vOriginPaper` · `vRejected` · `vAutoApproved` · `vListRejected` · `vUnparsed` · `vProfiled` · `vCorrected` · `vAmbiguous` · `vPromoted` + LLM 3키(verify 1종을 부른 단위만 — auto 버킷만 처리한 단위·선별 실패는 LLM 키 없음 = 호출 0) |
  | curate | runRound | `candidates` · `called`(**숫자 0/1** — boolean 아님) · `calls` · `unreadable` · `merged` · `renamed` · `proposed` · `skipped` + LLM 3키 |
  | judge | runRound | `candidates` · `judged` · `applied` · `promoted` · `parseFailed`. Ollama 미가동 회차는 `{ skipped: 1 }`(**숫자** — boolean 아님). LLM 키 없음(usesProvider=false — Ollama) |

  LLM 3키 = `llmClaude` · `llmCodex` · `llmFallbacks`(`trackLlm`이 **실제로 답한** 공급자로 센다).
- **Task 7(데몬)·Task 8(요약·상태)에 넘기는 규약(이 태스크가 정한다):**
  1. 디스패치: `def.runRound`가 있으면 회차(`runRound`), 없으면 한 단위(`runOne`). judge는 mode `batch`지만 `runRound`다. Task 6 레지스트리 테스트가 짝을 전수로 핀.
  2. `UnitResult.unitId === ""`(= `isEmptyUnit`)는 **빈손**(대상 없음 — 경합·억제) — 시간당 상한 링·이력 누적에 세지 않는다.
  3. `status: "blocked"`면 `provider`(한도 난 공급자)·`resetAt`(LimitError.resetAt, 못 읽었으면 null)을 싣는다 → Task 7이 `pauseProvider(db, provider, resetAt)`(R2: null = 지금+1h)를 부르고, 버킷 summary의 `{ blockedReason: "limit:<provider>", resetAt: ISO|null }`(R37 고정 형상)을 **이 두 칸으로 Task 7이 조립**한다. 러너의 `error`(= `limitReason`, "한도(claude · 재설정 …)")는 사람이 읽는 문장이라 `lastError`/`error` 칸 몫이지 `blockedReason` 재료가 아니다.
  4. **LLM 호출 집계의 원천은 러너 counters 한 곳이다(R35)** — 위 표의 LLM 3키. Task 7은 호출을 따로 세어(`countCalls`·`extra.calls` 따위) counters에 **더하지 않는다**. "오늘 호출"·일일 총량 = usesProvider 잡 행 summary의 `llmClaude + llmCodex` 합(`todayLlmCalls(db, now)`, Task 7 `run-record.ts`). `RoundResult.unitCount`는 시간당 링·이력의 단위 수다(curate = `calls`, judge = `judged` — R24 "judge 시간당 상한은 판정 건수").
  5. 러너는 `pausePolicy`·`recordRun`·`BlockedSignal`을 **부르지 않는다**(정지·이력은 Task 7). 예외로 던지는 것도 없다 — 한도는 `blocked` 값, 그 밖은 `failed` 값으로 돌려준다(hasWork 안의 DB 예외만 그대로 올라간다; verify는 검증기 격리로 0).
  6. `hasWork` 비용(R8·R16·R40): **`cheapBacklog` 잡(note·suggest·verify.*·judge)의 hasWork는 싼 SQL count다** — note·suggest = `countPaperQueue` 1문장 · verify.* = 검증기 `select` 1회(순수 읽기 SQL 3~4문장·네트워크 0) · judge = `countJudgeCandidates` 1문장 + 대기>0일 때만 Ollama 프로브(`OLLAMA_PROBE_TTL_MS` 60초 기억). 그래서 Task 8 웹 표는 이 잡들만 `hasWork(webCtx)`를 부른다. 비싼 쪽: enrich = `llmBaselines` 전량 스캔(배치 조건 통과 시에만 부르기 — Task 7 몫) · curate = 상수 1(주기는 스케줄러).

**`scripts/note-run.ts`에서 무엇을 옮기고 무엇을 버리나(Task 7이 사본을 지울 때의 대조표):**

| 현행 자리 | 이 태스크 | 근거 |
|---|---|---|
| `runNote`·`runSuggest`(파일 내 함수) | **이사** → `note.ts` `writeNote`·`writeSuggest`. 파일 내 공급자 직접 호출 → `ctx.callLlm`(Task 5 `createLlmCaller().forPolicy`가 닫은 호출), 노트 provenance `providerLabel(opts.provider, opts)` → `replyLabel(reply)`(실제 답한 공급자 — 설계 §1 provenance 오류 해소), effort `opts.effort ?? CLI_DEFAULT` → `replyEffort(reply)` | 설계 §3 끝줄 |
| `drainNotesRound`의 논문 1편 몸통(fullText 가드·note→suggest·완료 줄·억제·LimitError) | **이사** → `runPaperUnit` 한 단위 | 계약(러너 배선) |
| `drainNotes`의 라운드 캡(`limitPerRun`)·`selectTargetsForMode(db,"all",cap,0)`·A/B 겹침 제외 | **버림** → 한 단위씩 `nextPaperTarget`; 겹침은 suggest 큐 술어가 `¬note대기`로 흡수 | 라운드 폐지(J4) |
| 논문마다 `readPolicy` 재독·`stop`(비활성·일시정지) 게이트 | **버림** → 스케줄러(Task 3)가 단위마다 판정 | §3 판정 |
| `suppressNoticeAt` 억제 안내 줄 스로틀 | **버림** → `hasWork`가 억제 중 id를 빼므로 헛판정 자체가 없다 | — |
| `failCooldown`(프로세스 한 벌, 논문 전용) | **일반화** → `cooldown.ts` 잡별 기억(note·suggest = 논문 id, enrich = `kind:id`, verify = `name/label`) | §3 "단위 실패 → 그 단위 억제" |
| `llmCounters`·`resetLlmCounters`(모듈 상태) | **버림** → 단위마다 `trackLlm` 지역 집계(같은 키 `llmClaude`·`llmCodex`·`llmFallbacks`). 데몬 쪽 호출 세기도 두지 않는다(R35) | — |
| `blockLimit`/`blockOnLimit`(pausePolicy + BlockedSignal) | **버림** → `blockedUnit` 값 반환, 정지는 Task 7 `pauseProvider` | §3 한도 |
| `recordRun(db,"notes"/"curate",…)`·`NoteRunSummary` 조립·`pass`·`model`·`effort` 칸 | **버림** → Task 7 버킷·회차 기록 · Task 8 `summarizeRun` | §5 |
| `drainBatch`의 `runVerify(db, verifyLimit)` 예산 목록 순서 소진 | **버림** → 검증기마다 잡 1개(`createVerifyRunners`) | §2 예산 기아 해소 |
| `drainBatch`의 "runVerify는 LimitError를 삼킨다" 한계 | **해소** → verify 단위가 `asLimitError`로 blocked | drainBatch 말미 주석 |
| `drainBatch` enrich 루프 몸통(runEnrich·addEnrichResult·enrichDoneLine·절 불일치 경고·한도) | **이사** → `enrich.ts` 한 단위 | — |
| `drainBatch`의 "0건이면 이력 안 남김" | **버림** → `hasWork` 0이면 판정 제외 | §2 |
| `drainCurate` 몸통(runCurate 배선·완료 줄·한도 시 0칸 요약) | **이사** → `curate.ts` `runRound` | — |
| `curateDueNow`(주기·연속 실패) | **버림** → Task 3 `jobBackoffUntil`·periodic 조건 | §3 실패 |
| 주간 judge 스텝(`judgeBatch(db)` 20건) | **이사** → `judge.ts` `runRound`(회차 크기 = 잡의 perHour) | J5 |

---

- [ ] **Step 1: 러너 계약 타입 · 공용 조각 · 단위 억제 — 실패 테스트**

`tests/jobs/runners/ctx-fixture.ts` (Create — 러너 테스트 공용 헬퍼):

```ts
/**
 * 잡 러너 테스트 공용 조립 — JobCtx 한 벌과 callLlm 목.
 *
 * 왜 따로 두나: 러너 여섯 파일의 테스트가 전부 같은 ctx를 만든다. 각자 복제하면 T1·T2가 정책 행 형상을
 * 바꿀 때 여섯 곳이 따로 깨진다 — 여기 한 곳만 tsc가 잡으면 된다(정책 값 자체는 러너가 거의 안 읽는다:
 * 공급자·모델은 callLlm이 이미 닫혀 있다는 것이 계약이라, ctx.policy를 읽는 러너는 judge의 perHour뿐이다).
 */
import type { Db } from "@/db/client";
import type { JobId } from "@/jobs/ids";
import type { EffectiveJobPolicy, LlmPolicy } from "@/jobs/policy";
import type { CallLlm, JobCtx, LlmReply } from "@/jobs/runners/types";

export const LLM_POLICY: LlmPolicy = {
  id: "default", provider: "claude", fallback: true,
  claudeModel: null, claudeEffort: null, codexModel: null, codexEffort: null,
  windowStartHour: 0, windowEndHour: 0, dailyCap: null,
  pausedClaudeUntil: null, pausedCodexUntil: null, updatedAt: new Date("2026-09-23T00:00:00Z"),
};

export function jobPolicy(jobId: JobId, over: Partial<EffectiveJobPolicy> = {}): EffectiveJobPolicy {
  return {
    jobId, enabled: true, perHour: null, intervalDays: null,
    provider: "claude", fallback: true, model: null, effort: null, manualRequestedAt: null,
    ...over,
  };
}

/** 실제 답한 값 — 기본은 claude:sonnet·high(폴백 아님). */
export const reply = (text: string, over: Partial<LlmReply> = {}): LlmReply =>
  ({ text, provider: "claude", model: "sonnet", effort: "high", fellBack: false, ...over });

type Step = LlmReply | (() => LlmReply | Promise<LlmReply>);

/** 답을 차례로 내주는 callLlm 목(마지막 답은 반복). 함수 스텝은 던질 수 있다(LimitError·고장 주입).
 *  프롬프트와 도구 인자를 기록한다 — "무엇이 몇 번 나갔나"가 러너 테스트의 관측 창이다. */
export function scriptedLlm(...steps: Step[]) {
  const calls: { prompt: string; allowedTools?: readonly string[] }[] = [];
  const fn: CallLlm = async (prompt, opts) => {
    calls.push({ prompt, allowedTools: opts.allowedTools });
    const step = steps[Math.min(calls.length - 1, steps.length - 1)];
    return typeof step === "function" ? step() : step;
  };
  return { fn, calls };
}

/** JobCtx — callLlm 기본값은 "불리면 안 되는 경로"(빈손·억제 테스트가 호출 0을 이걸로 증명한다). */
export function mkCtx(db: unknown, jobId: JobId, over: Partial<JobCtx> = {}): JobCtx & { logs: string[] } {
  const logs: string[] = [];
  return {
    db: db as Db,
    policy: jobPolicy(jobId),
    llm: LLM_POLICY,
    callLlm: async () => { throw new Error("callLlm이 불리면 안 되는 경로"); },
    embed: async () => [1, 0, 0],
    log: (m) => { logs.push(m); },
    shouldStop: () => false,
    manual: false,
    ...over,
    logs,
  };
}
```

`tests/jobs/runners/common.test.ts` (Create):

```ts
/**
 * 러너 공용 조각 — 실제 답한 공급자 집계(provenance §3)·한도 단위 결과·잡별 단위 억제.
 * 러너 다섯이 전부 이 조각을 거치므로 여기서 한 번 핀하면 각 러너 테스트는 배선만 본다.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { CODEX_DEFAULT_MODEL } from "@/db/schema";
import { CLI_DEFAULT } from "@/notes/claude-args";
import { LimitError } from "@/notes/llm-limit";
import {
  trackLlm, replyLabel, replyModel, replyEffort, blockedUnit, limitReason, emptyUnit, isEmptyUnit,
} from "@/jobs/runners/common";
import { unitCooldown, clearUnitCooldowns } from "@/jobs/runners/cooldown";
import { reply, scriptedLlm } from "./ctx-fixture";

beforeEach(() => { clearUnitCooldowns(); });

describe("trackLlm — 실제 답한 공급자를 센다", () => {
  it("공급자별 호출 수·폴백 수 · 도장은 마지막 답의 공급자·모델 · 도구 인자는 그대로 통과", async () => {
    const llm = scriptedLlm(reply("a"), reply("b", { provider: "codex", model: null, fellBack: true }));
    const t = trackLlm({ callLlm: llm.fn });
    expect(t.stamp()).toEqual({}); // 호출 전엔 도장이 없다(blocked·빈손 단위가 공급자를 지어내지 않는다)
    expect(await t.text("p1", ["WebSearch"])).toBe("a");
    expect((await t.call("p2")).provider).toBe("codex");
    expect(t.counters()).toEqual({ llmClaude: 1, llmCodex: 1, llmFallbacks: 1 });
    expect(t.stamp()).toEqual({ provider: "codex", model: CODEX_DEFAULT_MODEL });
    expect(llm.calls).toEqual([
      { prompt: "p1", allowedTools: ["WebSearch"] },
      { prompt: "p2", allowedTools: undefined },
    ]);
  });

  it("라벨은 providerLabel 형식 — null 모델·effort는 각 CLI 센티널", () => {
    expect(replyLabel(reply("", { model: "sonnet" }))).toBe("claude:sonnet");
    expect(replyLabel(reply("", { model: null }))).toBe(`claude:${CLI_DEFAULT}`);
    expect(replyLabel(reply("", { provider: "codex", model: "gpt-x" }))).toBe("codex:gpt-x");
    expect(replyModel(reply("", { provider: "codex", model: null }))).toBe(CODEX_DEFAULT_MODEL);
    expect(replyEffort(reply("", { effort: null }))).toBe(CLI_DEFAULT);
  });
});

describe("단위 결과 조각", () => {
  it("blockedUnit은 한도 난 공급자·재설정 시각을 싣는다(데몬 pauseProvider 재료)", () => {
    const at = new Date("2026-09-23T05:00:00Z");
    const r = blockedUnit("p1", new LimitError("codex", at, "usage limit"), { doneA: 1 });
    expect(r).toEqual({
      status: "blocked", unitId: "p1", counters: { doneA: 1 },
      provider: "codex", resetAt: at, error: "한도(codex · 재설정 2026-09-23T05:00:00.000Z)",
    });
    expect(limitReason(new LimitError("claude", null, "x"))).toBe("한도(claude · 재설정 미상)");
  });

  it("빈손 단위는 unitId가 빈 문자열이다", () => {
    expect(emptyUnit()).toEqual({ status: "ok", unitId: "", counters: {} });
    expect(isEmptyUnit(emptyUnit())).toBe(true);
    expect(isEmptyUnit({ status: "ok", unitId: "x", counters: {} })).toBe(false);
  });
});

describe("단위 억제 — 잡별 기억", () => {
  it("잡마다 따로 · clearUnitCooldowns(job)은 그 잡만 · 인자 없으면 전부", () => {
    const now = new Date();
    unitCooldown("note").add("p1", now);
    unitCooldown("enrich").add("method:m1", now);
    expect(unitCooldown("note").activeIds(now)).toEqual(["p1"]);
    expect(unitCooldown("suggest").activeIds(now)).toEqual([]);
    clearUnitCooldowns("note");
    expect(unitCooldown("note").size()).toBe(0);
    expect(unitCooldown("enrich").size()).toBe(1);
    clearUnitCooldowns();
    expect(unitCooldown("enrich").size()).toBe(0);
  });
});
```

- [ ] **Step 1.1: 실행 — 실패 확인**

Run: `npx vitest run tests/jobs/runners/common.test.ts`
Expected: FAIL — `Failed to resolve import "@/jobs/runners/common"`(파일 없음).

- [ ] **Step 1.2: 최소 구현**

`src/jobs/runners/types.ts` (Create):

```ts
/**
 * 잡 러너 계약(실행 구조 리뉴얼 · 설계 §2·§3) — 레지스트리(registry.ts)·데몬(scripts/note-run.ts)·공급자 호출
 * (jobs/llm-call.ts)·수확 러너(runners/harvest.ts)가 함께 무는 타입 **한 벌**. 같은 이름을 다른 파일에 다시
 * 선언하지 않는다 — 두 벌이면 readonly 한 글자(allowedTools)만 갈려도 strictFunctionTypes가 대입을 막는다.
 * 값이 없다(import type만) — 화면은 registry-meta.ts만 보고 이 파일은 서버(러너·데몬) 전용이다.
 *
 * 왜 단위(UnitResult)와 회차(RoundResult)를 가르나: 즉시·배치 잡은 스케줄러가 **한 단위마다** 재판정해야
 * 라운드로빈이 성립한다(설계 §1 — 노트 백로그가 틱을 가져가 배치·큐레이션을 굶기던 자리). 주기 잡·큐레이션·
 * judge는 회차 자체가 의미 단위라(묶음별 호출 ≤3 · Ollama 배치) 쪼개면 계약이 깨진다.
 * 디스패치 규칙: **runRound가 있으면 회차, 없으면 runOne** — judge는 mode batch지만 runRound다.
 *
 * 러너는 예외로 말하지 않는다: 한도는 `status:"blocked"` 값(공급자·재설정 시각을 싣고), 그 밖의 실패는
 * `status:"failed"` 값이다. 정지(pauseProvider)·이력(job_runs)은 데몬이 이 값을 보고 한다 — 러너가
 * 정책 표를 직접 쓰면 "정지는 한 자리"라는 규율이 러너 수만큼 갈린다(구 blockOnLimit이 네 입구를 하나로
 * 모았던 이유와 같다).
 */
import type { Db } from "@/db/client";
import type { JobRunStatus, LlmProvider } from "@/db/schema";
import type { JobId } from "@/jobs/ids";
import type { JobMeta } from "@/jobs/registry-meta";
import type { EffectiveJobPolicy, LlmPolicy } from "@/jobs/policy";

/** LLM 호출 1회의 결과 — **실제로 답한** 공급자·모델·effort(폴백이면 보조 쪽 값).
 *  실전 생산자는 jobs/llm-call.ts의 `createLlmCaller(deps).forPolicy(policy, llm)`가 돌려주는 CallLlm이다.
 *  model·effort null = 각 CLI 기본(플래그 미전달) — 라벨은 common.ts replyLabel이 센티널로 채운다. */
export type LlmReply = {
  text: string;
  provider: LlmProvider;
  model: string | null;
  effort: string | null;
  fellBack: boolean;
};

/** 정책 공급자·모델·effort·폴백을 이미 닫은 호출. allowedTools는 검증기·enrich의 도구 선언이 그대로 흐른다
 *  (undefined = 도구 플래그 없음). readonly인 이유: 선언처(Verifier.allowedTools·ENRICH_ALLOWED_TOOLS)가
 *  readonly 배열이고, 공급자 조립(ProviderOpts.allowedTools)도 readonly를 받는다. */
export type CallLlm = (prompt: string, opts: { allowedTools?: readonly string[] }) => Promise<LlmReply>;

export type JobCtx = {
  db: Db;
  /** 이 잡의 유효 정책(전역 상속 해석 뒤) — 러너가 읽는 칸은 judge의 perHour뿐이다. */
  policy: EffectiveJobPolicy;
  llm: LlmPolicy;
  callLlm: CallLlm;
  /** mxbai 임베딩(Ollama) — 큐레이션 전용. */
  embed: (text: string) => Promise<number[]>;
  log: (msg: string) => void;
  /** 종료 신호(SIGINT/SIGTERM) — 진행 중 호출은 마치고 남은 일은 다음 기동이 잇는다. */
  shouldStop: () => boolean;
  /** 수동 `run:<jobId>` — 단위 억제를 무시하고 지금 다시 해 본다("지금 다시"는 사람의 명시다). */
  manual: boolean;
};

export type UnitResult = {
  status: "ok" | "failed" | "blocked";
  /** 처리한 단위의 식별자(논문 id·`kind/slug`·`name/label`). **빈 문자열 = 빈손**(대상 없음) — 상한·이력에 세지 않는다. */
  unitId: string;
  /** 요약 재료 — **전부 숫자**, 키 어휘는 잡마다 현행 요약 칸 그대로(doneA·deposited·targetsD·vCreated…).
   *  LLM 호출 수(llmClaude·llmCodex·llmFallbacks)도 여기 한 곳에만 싣는다 — 데몬은 따로 세어 더하지 않는다
   *  (두 원천이면 요약·일일 총량이 2배가 된다). */
  counters: Record<string, number>;
  /** 실제 답한 공급자(blocked면 한도 난 공급자 — 데몬이 `limit:<provider>`와 정지를 여기서 만든다). */
  provider?: string;
  model?: string;
  error?: string;
  /** blocked 전용 — LimitError.resetAt(못 읽었으면 null). 데몬 pauseProvider의 until 재료. */
  resetAt?: Date | null;
};

export type RoundResult = {
  status: JobRunStatus;
  /** 그 회차의 단위 수(curate = calls · judge = judged) — 시간당 링·이력 재료. 일일 총량은 counters의 LLM 키다. */
  unitCount: number;
  counters: Record<string, number>;
  provider?: string;
  model?: string;
  error?: string;
  resetAt?: Date | null;
};

/** 러너 쪽 절반 — 레지스트리가 JobMeta와 합쳐 JobDef가 된다. 수확 러너(runners/harvest.ts)도
 *  `satisfies Record<HarvestJobId, JobRunners>`로 이 형상을 만족시킨다. */
export type JobRunners = {
  /** 지금 처리 가능한 단위 수(0이면 판정에서 빠진다 — 순서 의존의 대체). 읽기 전용이어야 한다.
   *  JobMeta.cheapBacklog=true인 잡은 싼 SQL count여야 한다 — 웹 상태 표가 렌더마다 부른다. */
  hasWork(ctx: JobCtx): Promise<number>;
  runOne?(ctx: JobCtx): Promise<UnitResult>;
  runRound?(ctx: JobCtx): Promise<RoundResult>;
};

export type JobDef = JobMeta & JobRunners;

export type HarvestJobId = Extract<JobId, "cwc" | "github" | "conferences" | "s2" | "authors" | "rebuild">;
```

`src/jobs/runners/common.ts` (Create):

```ts
/**
 * 러너 공용 조각 — LLM 호출 추적과 단위 결과 조립.
 *
 * 왜 호출을 감싸 세나: 구 러너는 공급자별 호출 수를 **모듈 상태**(llmCounters)에 쌓고 회차마다 0으로
 * 되돌렸다. 한 단위씩 도는 라운드로빈엔 회차가 없으니 단위마다 지역 집계를 만든다 — 키 이름
 * (llmClaude·llmCodex·llmFallbacks)은 기존 요약 칸 그대로라 이력 요약(summarizeRun)이 어휘를 새로 배울 필요가 없다.
 * 도장(stamp)은 **마지막으로 답한** 공급자·모델이다(설계 §1 — 폴백이 답해도 주 공급자 라벨이 남던 오류).
 *
 * provenance(replyLabel·replyModel·replyEffort)와 호출 집계(trackLlm·LlmCounters)는 **리포 한 벌**이다 —
 * 공급자 호출 모듈(jobs/llm-call.ts)·수확 러너·데몬은 이것을 import하고 같은 일을 하는 함수를 따로 두지
 * 않는다(두 벌이면 codex null 모델의 센티널 같은 작은 규칙이 조용히 갈린다).
 */
import { CODEX_DEFAULT_MODEL } from "@/db/schema";
import { CLI_DEFAULT } from "@/notes/claude-args";
import { providerLabel } from "@/notes/llm-provider";
import type { LimitError } from "@/notes/llm-limit";
import type { JobCtx, LlmReply, UnitResult } from "./types";

export type LlmCounters = { llmClaude: number; llmCodex: number; llmFallbacks: number };

/** 모델 칸(job_runs.model·UnitResult.model) — null은 각 CLI 기본 센티널(providerLabel과 같은 규칙). */
export function replyModel(r: LlmReply): string {
  return r.model ?? (r.provider === "claude" ? CLI_DEFAULT : CODEX_DEFAULT_MODEL);
}

/** 노트 provenance 라벨("claude:sonnet"·"codex:gpt-6-astra") — 형식의 정본은 providerLabel 한 벌. */
export function replyLabel(r: LlmReply): string {
  return r.provider === "claude"
    ? providerLabel("claude", { model: r.model, codexModel: null })
    : providerLabel("codex", { model: null, codexModel: r.model });
}

/** effort 칸 — null(플래그 미전달)도 "그때의 선택"으로 남긴다(ingestNote meta.effort 계약). */
export function replyEffort(r: LlmReply): string {
  return r.effort ?? CLI_DEFAULT;
}

export type LlmTracker = {
  call(prompt: string, allowedTools?: readonly string[]): Promise<LlmReply>;
  text(prompt: string, allowedTools?: readonly string[]): Promise<string>;
  counters(): LlmCounters;
  /** 마지막으로 답한 공급자·모델 — 호출 전이면 빈 객체(지어내지 않는다). */
  stamp(): { provider?: string; model?: string };
};

export function trackLlm(ctx: Pick<JobCtx, "callLlm">): LlmTracker {
  const counts: LlmCounters = { llmClaude: 0, llmCodex: 0, llmFallbacks: 0 };
  let last: LlmReply | null = null;
  const call = async (prompt: string, allowedTools?: readonly string[]): Promise<LlmReply> => {
    const r = await ctx.callLlm(prompt, { allowedTools });
    last = r;
    if (r.provider === "claude") counts.llmClaude++; else counts.llmCodex++;
    if (r.fellBack) counts.llmFallbacks++;
    return r;
  };
  return {
    call,
    text: async (prompt, allowedTools) => (await call(prompt, allowedTools)).text,
    counters: () => ({ ...counts }),
    stamp: () => {
      const l = last;
      return l == null ? {} : { provider: l.provider, model: replyModel(l) };
    },
  };
}

/** 한도 사유 한 줄 — 폴백 로그의 "한도(…)" 어휘와 같은 형식. */
export function limitReason(limit: LimitError): string {
  return `한도(${limit.provider}${limit.resetAt ? ` · 재설정 ${limit.resetAt.toISOString()}` : " · 재설정 미상"})`;
}

/** 한도 단위 — 실패가 아니라 blocked(대상 억제 없음 · 공급자 정지는 데몬). 그 시점 집계를 싣는다.
 *  error는 사람이 읽는 문장(limitReason)이다 — 데몬은 기계용 `limit:<provider>`를 provider 칸으로 만든다. */
export function blockedUnit(unitId: string, limit: LimitError, counters: Record<string, number>): UnitResult {
  return {
    status: "blocked", unitId, counters,
    provider: limit.provider, resetAt: limit.resetAt, error: limitReason(limit),
  };
}

/** 빈손 — 대상이 없었다(억제·경합). unitId ""가 표지다(types.ts UnitResult 도크). */
export function emptyUnit(): UnitResult {
  return { status: "ok", unitId: "", counters: {} };
}

export function isEmptyUnit(r: UnitResult): boolean {
  return r.unitId === "";
}
```

`src/jobs/runners/cooldown.ts` (Create):

```ts
/**
 * 단위 억제 기억 — 잡마다 한 벌(설계 §3 "단위 실패 → 그 단위 억제").
 *
 * 왜 필요한가: 한 단위씩 도는 러너는 선별이 결정론이라, 결정적으로 실패하는 top-1이 매 판정마다 다시
 * 뽑힌다(구 run-verify의 R2 논증 — "예산을 1씩 쪼개면 실패한 top-1이 매 호출 다시 뽑힌다"). 그래서
 * 실패한 단위를 지수 백오프로 잠시 빼 둔다. 규칙·만료는 notes/failure-cooldown.ts(순수) 그대로다.
 *
 * 왜 모듈 상태인가: JobCtx(데몬이 조립)에 칸을 늘리지 않고, 데몬 프로세스 한 벌의 "예의"로 둔다 — 재시작하면
 * 한 번 더 해 보는 것이 맞다(failure-cooldown 헤더와 같은 판단). 잡마다 따로 두는 이유는 키 공간이 달라서다
 * (note·suggest = 논문 id · enrich = `kind:id` · verify = `name/label`) — 같은 논문이 note에서 실패해도
 * suggest 큐의 그 논문은 굶기지 않는다.
 * 비우는 자리(데몬): `run:<id>` 수동 신호 → clearUnitCooldowns(id) · `resume:<provider>` → clearUnitCooldowns().
 * 한도(blocked)는 여기 오지 않는다 — 대상 탓이 아니라 공급자의 벽이다.
 */
import { NOTE_RUNNER_FAIL_COOLDOWN_MS } from "@/db/schema";
import { createFailureCooldown, type FailureCooldown } from "@/notes/failure-cooldown";
import type { JobId } from "@/jobs/ids";

const books = new Map<JobId, FailureCooldown>();

export function unitCooldown(job: JobId): FailureCooldown {
  let book = books.get(job);
  if (book === undefined) {
    book = createFailureCooldown(NOTE_RUNNER_FAIL_COOLDOWN_MS);
    books.set(job, book);
  }
  return book;
}

/** job을 주면 그 잡만, 없으면 전부 — 실패 횟수도 0으로(사람이 "지금 다시"라고 했다). */
export function clearUnitCooldowns(job?: JobId): void {
  if (job === undefined) {
    for (const book of books.values()) book.clear();
    return;
  }
  books.get(job)?.clear();
}
```

- [ ] **Step 1.3: 실행 — 통과 확인**

Run: `npx vitest run tests/jobs/runners/common.test.ts`
Expected: PASS(5 tests).

- [ ] **Step 1.4: 커밋**

```bash
cat > .git/COMMIT_TASK4.txt <<'EOF'
feat(jobs): 러너 계약 타입·LLM 호출 추적·잡별 단위 억제 (Task 4-1)

- runners/types.ts: LlmReply·CallLlm·JobCtx·UnitResult·RoundResult·JobRunners·JobDef·HarvestJobId 리포 한 벌 — blocked는 provider·resetAt을 싣는다
- runners/common.ts: trackLlm(실제 답한 공급자 집계 — LLM 호출 수의 유일한 원천)·replyLabel·replyModel·replyEffort·blockedUnit·emptyUnit
- runners/cooldown.ts: 잡별 FailureCooldown — 한 단위 러너의 결정론 top-1 재선정 방지

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git add src/jobs/runners/types.ts src/jobs/runners/common.ts src/jobs/runners/cooldown.ts tests/jobs/runners/ctx-fixture.ts tests/jobs/runners/common.test.ts
git commit -F .git/COMMIT_TASK4.txt
```

---

- [ ] **Step 2: 논문 큐 술어의 SQL판(note·suggest 분리) — 실패 테스트**

왜: 구 러너는 회차마다 `selectTargetsForMode`로 논문 전량의 `full_text`를 끌어와 해시를 돌렸다(라운드당 1번). 한 단위씩 도는 러너는 **단위마다** 다음 대상을 묻고 스케줄러는 판정마다 `hasWork`를 묻는다 — 같은 경로면 판정마다 전량 스캔이다. `countBacklog`가 이미 해시를 SQL로 계산하므로, 그 술어를 note·suggest 두 큐로 갈라 "수"와 "다음 1편"을 SQL로 답한다. suggest 큐는 **note 대기 논문을 뺀다**(두 버전이 동시에 오르면 note 잡이 note→suggest를 이어 붙인다 — 구 A/B 겹침 제외의 SQL판).

`tests/notes/select-targets-queue.test.ts` (Create):

```ts
/**
 * 논문 큐 SQL판(countPaperQueue·nextPaperTarget) — 잡 러너(runners/note.ts)의 hasWork·runOne 재료.
 * 계약은 셋이다: ① 선별(selectNoteTargets·selectSuggestTargets)과 **같은 답**(pinned 우선·최신순·한글 본문
 * 해시 동일성) ② suggest 큐는 note 대기 논문을 뺀다(note 잡이 이어 붙인다) ③ 큐 술어는 파일 머리 마커
 * 블록 안에 산다(옛 선별을 심볼 단위로 지울 때 새 러너 재료가 같이 잘려 나가지 않게). countBacklog 리팩터
 * (술어 상수 공유)의 동작 불변도 여기서 한 줄로 핀한다.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, paperNotes } from "@/db/schema";
import {
  selectNoteTargets, selectSuggestTargets, countBacklog, countPaperQueue, nextPaperTarget,
} from "@/notes/select-targets";
import { sourceHashOf } from "@/notes/ingest-note";
import { NOTE_PROMPT_VERSION, SUGGEST_PROMPT_VERSION } from "@/notes/prompts";

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => { db = await createTestDb(); });

const day = (d: number) => new Date(`2026-09-${String(d).padStart(2, "0")}T00:00:00Z`);

const insertNote = (paperId: string, extra: Partial<{ promptVersion: string; suggestVersion: string | null; sourceHash: string }> = {}) =>
  db.insert(paperNotes).values({
    paperId, sections: {}, signals: {}, contextSnapshot: {}, model: "m",
    promptVersion: NOTE_PROMPT_VERSION, sourceHash: sourceHashOf("x"), suggestVersion: SUGGEST_PROMPT_VERSION, ...extra,
  });

/** createdAt을 명시한다 — 동률이면 JS 정렬(선별)과 SQL 정렬(이 판)의 타이브레이크가 갈릴 수 있다. */
const mkPaper = async (title: string, createdAt: Date, extra: object = {}) =>
  (await db.insert(papers).values({ title, status: "ready", mapStatus: "active", fullText: "x", createdAt, ...extra }).returning())[0];

describe("note 큐", () => {
  it("선별과 같은 답 — pinned 우선·최신순·한글 본문 해시·excludeIds", async () => {
    const plain = await mkPaper("plain", day(1));
    const pinned = await mkPaper("pinned", day(2), { queueState: "pinned" });
    const changed = await mkPaper("changed", day(3), { fullText: "새 본문 — 한글" });
    await insertNote(changed.id, { sourceHash: sourceHashOf("옛 본문") }); // 원문 변경 → 대상
    const fresh = await mkPaper("fresh", day(4), { fullText: "한글 본문" });
    await insertNote(fresh.id, { sourceHash: sourceHashOf("한글 본문") }); // 최신 노트 → 제외(SQL 해시 동일성)

    const all = await selectNoteTargets(db, 100);
    expect(all.map((t) => t.id)).toEqual([pinned.id, changed.id, plain.id]);
    expect(await countPaperQueue(db, "note")).toBe(3);
    expect(await nextPaperTarget(db, "note")).toEqual(all[0]);
    // 억제 창(excludeIds) — 러너가 실패 억제 중인 논문을 빼는 자리
    expect(await countPaperQueue(db, "note", [pinned.id])).toBe(2);
    expect(await nextPaperTarget(db, "note", [pinned.id])).toEqual(all[1]);
    expect(await nextPaperTarget(db, "note", [pinned.id, changed.id, plain.id])).toBeNull();
  });
});

describe("suggest 큐", () => {
  it("노트 있음 ∧ suggestVersion 낡음 — note 대기 논문은 빠진다(note 잡이 이어 붙인다)", async () => {
    const onlySuggest = await mkPaper("onlySuggest", day(1));
    await insertNote(onlySuggest.id, { suggestVersion: null });
    const both = await mkPaper("both", day(2));
    await insertNote(both.id, { suggestVersion: null, promptVersion: "old" });
    const done = await mkPaper("done", day(3));
    await insertNote(done.id);

    // 구 선별은 both도 준다(겹침 제외는 selectTargetsForMode가 따로 했다) — 새 큐는 술어로 흡수
    expect((await selectSuggestTargets(db, 10)).map((t) => t.id).sort()).toEqual([onlySuggest.id, both.id].sort());
    expect(await countPaperQueue(db, "suggest")).toBe(1);
    expect(await nextPaperTarget(db, "suggest")).toEqual({ id: onlySuggest.id, title: "onlySuggest" });
    expect(await countPaperQueue(db, "note")).toBe(1); // both는 note 큐
    // 구 합계 술어(countBacklog) 무변 — 두 상수를 공유하도록 리팩터했다(done은 어느 큐에도 없다)
    expect(await countBacklog(db)).toBe(2);
    expect(done.id).toBeDefined();
  });
});

describe("파일 배치(③)", () => {
  it("큐 술어·큐 단위 판은 전부 머리 마커와 끝 마커 사이", () => {
    const src = readFileSync(path.join(process.cwd(), "src/notes/select-targets.ts"), "utf8"); // stage-names.test.ts와 같은 루트 규칙
    const head = src.indexOf("// ── 잡 레지스트리 큐 술어(T4a) ──");
    const end = src.indexOf("// ── 잡 레지스트리 큐 술어 끝 ──");
    expect(head).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(head);
    for (const sym of [
      "const noPendingIngestJob", "const notePendingSql", "const suggestStaleSql", "const QUEUE_SQL",
      "export async function countPaperQueue", "export async function nextPaperTarget",
    ]) {
      const at = src.indexOf(sym);
      expect(at, sym).toBeGreaterThan(head);
      expect(at, sym).toBeLessThan(end);
    }
  });
});
```

- [ ] **Step 2.1: 실행 — 실패 확인**

Run: `npx vitest run tests/notes/select-targets-queue.test.ts`
Expected: FAIL — `countPaperQueue is not a function`(export 없음 — TypeError) · 파일 배치 테스트는 머리 마커 없음(`head` = -1).

- [ ] **Step 2.2: 최소 구현 — `src/notes/select-targets.ts`**

(1) import 줄(15행) 교체:

```ts
import { and, count, desc, eq, isNotNull, isNull, ne, notInArray, or, sql } from "drizzle-orm";
```
→
```ts
import { and, asc, count, desc, eq, isNotNull, isNull, ne, not, notInArray, or, sql, type SQL } from "drizzle-orm";
```

(2) import 블록 끝(`import { NOTE_PROMPT_VERSION, SUGGEST_PROMPT_VERSION } from "./prompts";`, 21행)과 `export type NoteTarget = { id: string; title: string };`(23행) **사이**에 머리 마커 삽입 — 앵커 두 줄:

```ts
import { NOTE_PROMPT_VERSION, SUGGEST_PROMPT_VERSION } from "./prompts";

export type NoteTarget = { id: string; title: string };
```
→
```ts
import { NOTE_PROMPT_VERSION, SUGGEST_PROMPT_VERSION } from "./prompts";

// ── 잡 레지스트리 큐 술어(T4a) ──────────────────────────────────────────────────────────────
// 여기부터 "잡 레지스트리 큐 술어 끝" 마커까지는 잡 러너(src/jobs/runners/note.ts)의 hasWork·runOne 재료다.
// 파일 **머리**에 두는 이유: 아래 옛 선별(candidates·selectNoteTargets·selectSuggestTargets·selectTargetsForMode)은
// 구 러너 은퇴 때 심볼 단위로 지워진다 — 새 러너가 쓰는 것은 전부 이 블록 안에 있어야 그 삭제가 이 블록을 안 건드린다.
// 이 블록이 쓰는 import: and·asc·count·desc·eq·isNotNull·isNull·ne·not·notInArray·or·sql·SQL(drizzle-orm) ·
// papers·paperNotes·ingestJobs(@/db/schema) · Db · NOTE_PROMPT_VERSION·SUGGEST_PROMPT_VERSION.

export type NoteTarget = { id: string; title: string };
```

`NoteTarget`와 그 아래 `noPendingIngestJob` 상수(도크 포함, 25~42행)는 **자리 그대로** 둔다 — 마커 바로 아래라 이미 블록 안이다.

(3) `noPendingIngestJob` 상수(앵커: `const noPendingIngestJob = sql\`not exists (` … `)\`;`, 39~42행) **바로 뒤**, `type CandidateRow = {` **앞**에 삽입(술어 상수 → 큐 단위 판 → 끝 마커 순서. `QUEUE_SQL`은 모듈 적재 시 평가되므로 `notePendingSql`·`suggestStaleSql`이 반드시 그보다 **위**에 있어야 한다 — TDZ):

```ts

/**
 * note 대상 술어의 SQL판 — selectNoteTargets의 JS 필터(노트 없음 ∨ A 버전 불일치 ∨ 원문 해시 불일치)와
 * **한 글자도 어긋나면 안 된다**(countBacklog 도크의 해시 순서 경고 그대로: convert_to → sha256 → hex → left 32).
 * countBacklog와 큐 단위 판(countPaperQueue·nextPaperTarget)이 이 상수 하나를 쓴다.
 */
const notePendingSql: SQL = or(
  isNull(paperNotes.paperId),
  ne(paperNotes.promptVersion, NOTE_PROMPT_VERSION),
  sql`${paperNotes.sourceHash} <> left(encode(sha256(convert_to(${papers.fullText}, 'UTF8')), 'hex'), 32)`,
)!;

/** suggest 버전 낡음 — suggest_version은 nullable이라 `is distinct from`이다(`<>`면 NULL이 조용히 빠져
 *  신규 노트가 큐에서 사라진다 — 가장 흔한 대상이다). */
const suggestStaleSql: SQL = sql`${paperNotes.suggestVersion} is distinct from ${SUGGEST_PROMPT_VERSION}`;

// 한 단위씩 도는 러너는 **단위마다** 다음 대상을 묻고, 스케줄러는 판정마다 hasWork(수)를 묻는다. 아래 옛
// 선별(candidates → JS 해시)을 쓰면 그때마다 full_text 전량을 끌어온다 — 그래서 수·다음 1편을 SQL로 답한다.
// 순위는 옛 rank()와 같다: pinned 먼저 → createdAt desc(동률은 id asc로 결정론).

/** 논문 큐 둘 — 값이 잡 id(note·suggest)와 같다(러너가 억제 기억 키로 그대로 쓴다). */
export type PaperQueue = "note" | "suggest";

/**
 * suggest 큐 = 노트 있음 ∧ suggest 낡음 ∧ **note 대기 아님**. 마지막 조건이 옛 selectTargetsForMode의
 * A/B 겹침 제외의 SQL판이다 — 두 프롬프트 버전이 함께 오르면 같은 논문이 양쪽에 뜨는데, note 잡이
 * note→suggest를 이어 붙이므로 suggest 잡이 먼저 집으면 낡은 노트로 제안을 한 번 더 태운다.
 * `not(notePendingSql)`이 안전한 이유: 노트가 있는 행이면 세 갈래가 전부 확정값이다(prompt_version·
 * source_hash는 not null, full_text는 바깥 술어가 not null로 거른다) — NULL이 not()을 삼킬 자리가 없다.
 */
const QUEUE_SQL: Record<PaperQueue, SQL> = {
  note: notePendingSql,
  suggest: and(isNotNull(paperNotes.paperId), suggestStaleSql, not(notePendingSql))!,
};

/** 두 큐 공통의 바깥 술어 — candidates()·countBacklog와 같은 조건(+ 호출부 억제 창). */
function paperQueueWhere(queue: PaperQueue, excludeIds: readonly string[]): SQL {
  return and(
    eq(papers.status, "ready"),
    ne(papers.mapStatus, "shelved"),
    isNotNull(papers.fullText),
    noPendingIngestJob,
    excludeIds.length > 0 ? notInArray(papers.id, [...excludeIds]) : undefined,
    QUEUE_SQL[queue],
  )!;
}

/** 큐의 대기 논문 수 — 잡의 hasWork(웹 상태 표도 부르는 싼 count 1문장). excludeIds = 억제 중인 논문. */
export async function countPaperQueue(db: Db, queue: PaperQueue, excludeIds: readonly string[] = []): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(papers)
    .leftJoin(paperNotes, eq(paperNotes.paperId, papers.id))
    .where(paperQueueWhere(queue, excludeIds));
  return Number(row?.n ?? 0);
}

/** 큐의 다음 1편(pinned → 최신순) — 잡의 runOne이 처리할 단위. 없으면 null. */
export async function nextPaperTarget(
  db: Db, queue: PaperQueue, excludeIds: readonly string[] = [],
): Promise<NoteTarget | null> {
  const [row] = await db
    .select({ id: papers.id, title: papers.title })
    .from(papers)
    .leftJoin(paperNotes, eq(paperNotes.paperId, papers.id))
    .where(paperQueueWhere(queue, excludeIds))
    .orderBy(sql`case when ${papers.queueState} = 'pinned' then 0 else 1 end`, desc(papers.createdAt), asc(papers.id))
    .limit(1);
  return row ? { id: row.id, title: row.title ?? "(무제)" } : null;
}

// ── 잡 레지스트리 큐 술어 끝 ────────────────────────────────────────────────────────────────
```

(4) `countBacklog`의 `or(` 블록(123~131행) 교체 — 앵커:

```ts
        or(
          // note 대상 세 갈래(selectNoteTargets와 같은 술어)
          isNull(paperNotes.paperId),
          ne(paperNotes.promptVersion, NOTE_PROMPT_VERSION),
          sql`${paperNotes.sourceHash} <> left(encode(sha256(convert_to(${papers.fullText}, 'UTF8')), 'hex'), 32)`,
          // suggest 대상(selectSuggestTargets) — suggest_version은 nullable이라 `is distinct from`이다.
          // `<>`로 적으면 NULL이 조용히 빠져 신규 노트가 백로그에서 사라진다(가장 흔한 대상이다).
          sql`${paperNotes.suggestVersion} is distinct from ${SUGGEST_PROMPT_VERSION}`,
        ),
```
→
```ts
        // note 대상 세 갈래 ∨ suggest 대상 — 술어의 정본은 파일 머리 큐 술어 블록의 상수(큐 단위 판과 한 벌).
        or(notePendingSql, suggestStaleSql),
```

`selectTargetsForMode`(파일 끝)와 그 뒤에는 아무것도 붙이지 않는다.

- [ ] **Step 2.3: 실행 — 통과 확인(기존 선별 테스트 포함)**

Run: `npx vitest run tests/notes/select-targets-queue.test.ts tests/notes/select-targets.test.ts`
Expected: PASS — 신규 3 tests + 기존 select-targets 전량(countBacklog 한글 해시 핀 포함) 무변.

- [ ] **Step 2.4: 커밋**

```bash
cat > .git/COMMIT_TASK4.txt <<'EOF'
feat(notes): 논문 큐 술어 SQL판 — note·suggest 분리 수·다음 1편 (Task 4-2)

- countPaperQueue·nextPaperTarget: 한 단위 러너가 판정마다 full_text 전량을 끌어오지 않게
- suggest 큐는 note 대기 논문을 뺀다(구 A/B 겹침 제외의 SQL판)
- 큐 술어는 파일 머리 마커 블록 안 — 옛 선별 은퇴 때 심볼 삭제가 새 러너 재료를 안 건드리게
- countBacklog는 같은 술어 상수를 쓰도록 리팩터(동작 무변)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git add src/notes/select-targets.ts tests/notes/select-targets-queue.test.ts
git commit -F .git/COMMIT_TASK4.txt
```

---

- [ ] **Step 3: note·suggest 러너 — 실패 테스트**

`tests/jobs/runners/note.test.ts` (Create):

```ts
/**
 * note·suggest 잡 러너 — 구 drain-notes 논문 1편 몸통의 이사처. 핀하는 것:
 *   ① hasWork = 큐 대기 수 · runOne = 1편(note는 suggest를 이어 붙인다 — 유일한 진짜 의존)
 *   ② provenance = **실제 답한** 공급자·모델(폴백이면 보조 쪽 — 설계 §1 오류 해소)
 *   ③ 한도 → blocked(공급자·재설정 시각) · 억제하지 않는다
 *   ④ 일반 실패 → failed + 억제(hasWork에서 빠짐) · manual은 억제를 건너 다시 시도
 *   ⑤ 종료 요청이면 note만 하고 suggest는 suggest 잡에 남긴다
 */
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../../helpers/db";
import { papers, paperNotes } from "@/db/schema";
import { SUGGEST_PROMPT_VERSION } from "@/notes/prompts";
import { ingestNote } from "@/notes/ingest-note";
import { LimitError } from "@/notes/llm-limit";
import { noteRunners, suggestRunners } from "@/jobs/runners/note";
import { clearUnitCooldowns } from "@/jobs/runners/cooldown";
import { mkCtx, reply, scriptedLlm } from "./ctx-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); clearUnitCooldowns(); });

const RAW_NOTE = JSON.stringify({
  summary: { md: "scaling law를 실증한 논문.", anchors: [{ quote: "scaling laws" }] },
  sections: { background: { md: "**scaling law** 연구.", anchors: [{ quote: "scaling laws" }], status: "ok" } },
  signals: { concepts: ["scaling law"], methods: [], problems: [] },
});
const RAW_SUGGEST = JSON.stringify({ taskLinks: [], conceptLinks: [], benchmarkLinks: [] });

const mkPaper = async (title: string) =>
  (await db.insert(papers).values({ title, status: "ready", mapStatus: "active", fullText: "we study scaling laws." }).returning())[0];
const noteOf = async (paperId: string) =>
  (await db.select().from(paperNotes).where(eq(paperNotes.paperId, paperId)))[0];

describe("note 잡 — 정상 경로(①②)", () => {
  it("hasWork = note 대기 수 · runOne은 note→suggest를 이어 붙이고 실제 답한 모델을 노트에 남긴다", async () => {
    const p = await mkPaper("P");
    const llm = scriptedLlm(reply(RAW_NOTE), reply(RAW_SUGGEST));
    const ctx = mkCtx(db, "note", { callLlm: llm.fn });
    expect(await noteRunners.hasWork(ctx)).toBe(1);
    expect(await suggestRunners.hasWork(ctx)).toBe(0); // note 대기 논문은 suggest 큐에 안 뜬다

    const r = await noteRunners.runOne!(ctx);
    expect(r).toMatchObject({
      status: "ok", unitId: p.id, provider: "claude", model: "sonnet",
      counters: { doneA: 1, deposited: 0, autoApplied: 0, llmClaude: 2, llmCodex: 0, llmFallbacks: 0 },
    });
    expect(llm.calls).toHaveLength(2);
    const note = await noteOf(p.id);
    expect(note.model).toBe("claude:sonnet");
    expect(note.effort).toBe("high");
    expect(note.suggestVersion).toBe(SUGGEST_PROMPT_VERSION); // suggest까지 이어 붙었다
    expect(await noteRunners.hasWork(ctx)).toBe(0);
    expect(await suggestRunners.hasWork(ctx)).toBe(0);
  });

  it("폴백이 답하면 노트·단위 도장이 보조 공급자다(provenance)", async () => {
    const p = await mkPaper("P");
    const codex = { provider: "codex" as const, model: "gpt-x", fellBack: true };
    const llm = scriptedLlm(reply(RAW_NOTE, codex), reply(RAW_SUGGEST, codex));
    const r = await noteRunners.runOne!(mkCtx(db, "note", { callLlm: llm.fn }));
    expect(r).toMatchObject({ status: "ok", provider: "codex", model: "gpt-x", counters: { llmCodex: 2, llmFallbacks: 2 } });
    expect((await noteOf(p.id)).model).toBe("codex:gpt-x");
  });
});

describe("note 잡 — 한도(③)", () => {
  it("LimitError → blocked(공급자·재설정 시각) · 노트 없음 · 억제하지 않는다", async () => {
    const p = await mkPaper("P");
    const at = new Date("2026-09-23T05:00:00Z");
    const llm = scriptedLlm(() => { throw new LimitError("claude", at, "usage limit reached"); });
    const ctx = mkCtx(db, "note", { callLlm: llm.fn });
    const r = await noteRunners.runOne!(ctx);
    expect(r).toMatchObject({ status: "blocked", unitId: p.id, provider: "claude", resetAt: at });
    expect(await noteOf(p.id)).toBeUndefined();
    expect(await noteRunners.hasWork(ctx)).toBe(1); // 한도는 논문 탓이 아니다
  });
});

describe("note 잡 — 일반 실패(④)", () => {
  it("failed + 억제 → hasWork 0·다음 runOne은 빈손 · manual이면 억제를 건너 다시 시도", async () => {
    const p = await mkPaper("P");
    const bad = scriptedLlm(reply("JSON 아님"));
    const r1 = await noteRunners.runOne!(mkCtx(db, "note", { callLlm: bad.fn }));
    expect(r1).toMatchObject({ status: "failed", unitId: p.id, counters: { failed: 1, llmClaude: 1 } });
    expect(r1.error).toContain("JSON");

    expect(await noteRunners.hasWork(mkCtx(db, "note"))).toBe(0);
    expect(await noteRunners.runOne!(mkCtx(db, "note", { callLlm: bad.fn }))).toEqual({ status: "ok", unitId: "", counters: {} });
    expect(bad.calls).toHaveLength(1); // 억제 중엔 호출 0

    const good = scriptedLlm(reply(RAW_NOTE), reply(RAW_SUGGEST));
    const r2 = await noteRunners.runOne!(mkCtx(db, "note", { callLlm: good.fn, manual: true }));
    expect(r2).toMatchObject({ status: "ok", unitId: p.id, counters: { doneA: 1 } });
  });
});

describe("suggest 잡 · 종료 요청(⑤)", () => {
  it("suggest 잡은 저장된 노트로 제안만 — 호출 1회·doneB", async () => {
    const p = await mkPaper("P");
    await ingestNote(db, p.id, RAW_NOTE, { model: "claude:opus", effort: "cli-default", contextSnapshot: {} }); // suggestVersion null
    const llm = scriptedLlm(reply(RAW_SUGGEST));
    const ctx = mkCtx(db, "suggest", { callLlm: llm.fn });
    expect(await noteRunners.hasWork(ctx)).toBe(0);
    expect(await suggestRunners.hasWork(ctx)).toBe(1);
    const r = await suggestRunners.runOne!(ctx);
    expect(r).toMatchObject({ status: "ok", unitId: p.id, counters: { doneB: 1, llmClaude: 1 } });
    expect(llm.calls).toHaveLength(1);
    expect((await noteOf(p.id)).model).toBe("claude:opus"); // suggest는 노트를 다시 쓰지 않는다
    expect(await suggestRunners.hasWork(ctx)).toBe(0);
  });

  it("종료 요청이면 note만 하고 suggest는 suggest 잡에 남긴다", async () => {
    const p = await mkPaper("P");
    const llm = scriptedLlm(reply(RAW_NOTE));
    const ctx = mkCtx(db, "note", { callLlm: llm.fn, shouldStop: () => true });
    const r = await noteRunners.runOne!(ctx);
    expect(r).toMatchObject({ status: "ok", unitId: p.id, counters: { doneA: 1, llmClaude: 1 } });
    expect(llm.calls).toHaveLength(1);
    expect(await suggestRunners.hasWork(ctx)).toBe(1);
  });
});
```

- [ ] **Step 3.1: 실행 — 실패 확인**

Run: `npx vitest run tests/jobs/runners/note.test.ts`
Expected: FAIL — `Failed to resolve import "@/jobs/runners/note"`.

- [ ] **Step 3.2: 최소 구현 — `src/jobs/runners/note.ts`** (Create)

```ts
/**
 * note·suggest 잡 러너(실행 구조 리뉴얼) — 논문 **한 편**이 한 단위다.
 *
 * 무엇을 옮겼나: 구 러너(scripts/note-run.ts)의 runNote·runSuggest 본문과 drain-notes.ts의 논문 1편 몸통
 * (fullText 가드 → note → suggest 이어 붙임 → 완료 줄 → 실패 억제 · 한도는 격리하지 않음)이다.
 * 무엇을 버렸나: 라운드 캡·논문마다 정책 재독·비활성/일시정지 중단 게이트(스케줄러가 단위마다 판정한다) ·
 * 정책 일시정지·BlockedSignal·회차 요약 조립(데몬·이력 요약 몫) · 모듈 상태 호출 집계(단위 지역 trackLlm으로 —
 * counters의 LLM 3키가 호출 수의 유일한 원천이다).
 *
 * note 잡이 suggest를 이어 붙이는 이유(설계 §2): note→suggest는 **유일한 진짜 의존**이다. 노트가 막 생긴
 * 논문을 suggest 큐에 넘기면 라운드로빈이 그 사이에 다른 잡을 끼워 넣어 한 편의 여정이 쪼개진다. 그래서
 * note 단위 = note+suggest(호출 2), suggest 단위 = 저장된 노트로 제안만(호출 1)이다.
 *
 * provenance: 노트의 model·effort는 **실제로 답한** 공급자의 값이다(replyLabel — 폴백이면 보조 쪽).
 * 구 러너는 정책 공급자 라벨을 적어 폴백 노트가 거짓 출처를 달았다(설계 §1).
 */
import { eq } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { buildPaperContext } from "@/papers/context";
import { buildFactPackage, buildSystemPackage } from "@/notes/context-package";
import { buildNotePrompt, buildSuggestPrompt, buildSectionsDigest } from "@/notes/prompts";
import { ingestNote, ingestSuggestions, type IngestSuggestionsResult } from "@/notes/ingest-note";
import { parseNoteOutput } from "@/notes/types";
import { loadSuggestInput, type SuggestInput } from "@/notes/suggest-input";
import { countPaperQueue, nextPaperTarget, type PaperQueue } from "@/notes/select-targets";
import { asLimitError } from "@/notes/llm-limit";
import { formatRunError } from "@/ops/job-runs";
import { unitCooldown } from "./cooldown";
import {
  trackLlm, replyLabel, replyEffort, blockedUnit, emptyUnit, type LlmTracker,
} from "./common";
import type { JobCtx, JobRunners, UnitResult } from "./types";

/** 논문 한 편의 최소 형상(구 DrainPaper와 같은 칸). */
type PaperRow = { id: string; title: string | null; pages: string[] | null; fullText: string | null };

/** 정리 노트 — 본문 전량 투입 → 노트 저장. 반환값이 곧 제안 입력(suggest 단독 경로의 loadSuggestInput과 같은 digest 함수). */
async function writeNote(db: Db, p: PaperRow, llm: LlmTracker, log: (m: string) => void): Promise<SuggestInput> {
  const fact = await buildFactPackage(db, p.id);
  const context = buildPaperContext({ pages: p.pages, fullText: p.fullText });
  log(`정리 노트: ${p.title}`);
  const r = await llm.call(buildNotePrompt({ title: p.title ?? "(무제)", context, fact }));
  const system = await buildSystemPackage(db, p.id);
  await ingestNote(db, p.id, r.text, {
    model: replyLabel(r),
    effort: replyEffort(r),
    contextSnapshot: { taskCount: system.taskSlugs.length, conceptCount: system.conceptSlugs.length },
  });
  const a = parseNoteOutput(r.text);
  return { signals: a.signals, sectionsDigest: buildSectionsDigest(a.sections) };
}

/** 연결 제안 — 체계 목록은 여기서 다시 읽는다(suggest 단독 경로엔 정리 노트 단계가 없다). */
async function writeSuggest(
  db: Db, p: PaperRow, input: SuggestInput, llm: LlmTracker, log: (m: string) => void,
): Promise<IngestSuggestionsResult> {
  const system = await buildSystemPackage(db, p.id);
  log(`연결 제안: ${p.title}`);
  const raw = await llm.text(buildSuggestPrompt({
    title: p.title ?? "(무제)", signals: input.signals, sectionsDigest: input.sectionsDigest, system,
  }));
  return ingestSuggestions(db, p.id, raw); // 성공 시 suggestVersion 기록도 여기서(ingest-note.ts)
}

/** 완료 줄 — 꼬리 셋은 조건부(평소엔 안 보이고, 보이면 LLM이 흘린 slug·거절 스킵·상한 드롭을 말한다). */
function suggestDoneLine(title: string | null, r: IngestSuggestionsResult): string {
  return `완료 ${title} — 적립 ${r.deposited}건·자동연결 ${r.autoApplied}건`
    + `${r.skippedUnknown > 0 ? `·미존재 slug 드롭 ${r.skippedUnknown}건` : ""}`
    + `${r.skippedRejected > 0 ? `·거절/pending 스킵 ${r.skippedRejected}건` : ""}`
    + `${r.droppedOverCap > 0 ? `·상한 초과 드롭 ${r.droppedOverCap}건` : ""}`;
}

async function runPaperUnit(ctx: JobCtx, queue: PaperQueue): Promise<UnitResult> {
  const cd = unitCooldown(queue);
  const t = await nextPaperTarget(ctx.db, queue, ctx.manual ? [] : cd.activeIds(new Date()));
  if (t == null) { ctx.log(`${queue} — 대상 없음`); return emptyUnit(); }

  const llm = trackLlm(ctx);
  const counters: Record<string, number> = {};
  const finish = (status: UnitResult["status"], error?: string): UnitResult => ({
    status, unitId: t.id, counters: { ...counters, ...llm.counters() }, ...llm.stamp(),
    ...(error === undefined ? {} : { error }),
  });
  try {
    const [p] = await ctx.db
      .select({ id: papers.id, title: papers.title, pages: papers.pages, fullText: papers.fullText })
      .from(papers)
      .where(eq(papers.id, t.id));
    // 큐 술어가 fullText not null이라 여기 오는 것은 선별과 읽기 사이의 경합(삭제 등)뿐이다.
    if (!p?.fullText) { ctx.log(`skip ${t.id} — fullText 없음`); return emptyUnit(); }

    let input: SuggestInput;
    if (queue === "note") {
      input = await writeNote(ctx.db, p, llm, ctx.log);
      counters.doneA = 1;
      if (ctx.shouldStop()) {
        ctx.log(`완료(정리 노트만) ${p.title} — 종료 요청, 연결 제안은 suggest 잡이 잇는다`);
        return finish("ok");
      }
    } else {
      const loaded = await loadSuggestInput(ctx.db, p.id);
      // 큐 술어가 노트 있음을 요구하므로 여기도 경합뿐이다.
      if (loaded == null) { ctx.log(`skip ${t.id} — 노트 없음`); return emptyUnit(); }
      input = loaded;
    }
    const r = await writeSuggest(ctx.db, p, input, llm, ctx.log);
    if (queue === "suggest") counters.doneB = 1;
    counters.deposited = r.deposited;
    counters.autoApplied = r.autoApplied;
    counters.skippedRejected = r.skippedRejected;
    counters.skippedUnknown = r.skippedUnknown;
    ctx.log(suggestDoneLine(p.title, r));
    return finish("ok");
  } catch (e) {
    // 한도는 논문 단위 격리 대상이 아니다 — 억제에 넣으면 재개 뒤 그 논문만 더 굶는다.
    const limit = asLimitError(e);
    if (limit) return blockedUnit(t.id, limit, { ...counters, ...llm.counters() });
    counters.failed = 1;
    cd.add(t.id, new Date());
    const error = formatRunError(e);
    ctx.log(`실패 ${t.id}: ${error} · 이 논문은 잠시 건너뛴다(실패가 반복될수록 간격이 2배씩 — [지금 실행]을 누르면 즉시)`);
    return finish("failed", error);
  }
}

// hasWork = countPaperQueue 1문장 — note·suggest는 cheapBacklog 잡(웹 상태 표가 렌더마다 부른다).
export const noteRunners: JobRunners = {
  hasWork: (ctx) => countPaperQueue(ctx.db, "note", unitCooldown("note").activeIds(new Date())),
  runOne: (ctx) => runPaperUnit(ctx, "note"),
};

export const suggestRunners: JobRunners = {
  hasWork: (ctx) => countPaperQueue(ctx.db, "suggest", unitCooldown("suggest").activeIds(new Date())),
  runOne: (ctx) => runPaperUnit(ctx, "suggest"),
};
```

- [ ] **Step 3.3: 실행 — 통과 확인**

Run: `npx vitest run tests/jobs/runners/note.test.ts`
Expected: PASS(6 tests).

- [ ] **Step 3.4: 커밋**

```bash
cat > .git/COMMIT_TASK4.txt <<'EOF'
feat(jobs): note·suggest 잡 러너 — 논문 1편 단위·실제 답한 공급자 provenance (Task 4-3)

- note 단위 = note→suggest 이어 붙임(유일한 진짜 의존) · suggest 단위 = 저장된 노트로 제안만
- 한도 → blocked(공급자·재설정 시각, 억제 없음) · 일반 실패 → failed + 논문 억제 · manual은 억제 무시
- 노트 model·effort는 폴백이면 보조 공급자 값(설계 §1 provenance 오류 해소)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git add src/jobs/runners/note.ts tests/jobs/runners/note.test.ts
git commit -F .git/COMMIT_TASK4.txt
```

---

- [ ] **Step 4: enrich 러너(+ runEnrich 비동기 callLlm) — 실패 테스트**

`tests/jobs/runners/enrich.test.ts` (Create):

```ts
/**
 * enrich 잡 러너 — 개념·분야·벤치마크 **1종**이 한 단위. 선별은 selectEnrichTargetsWithStats 그대로,
 * 배선은 runEnrich 그대로(상한·기준선 계약은 tests/notes/run-enrich.test.ts가 지킨다). 여기서 보는 것은
 * 한 단위 계약·EnrichTally 칸 카운터·한도 blocked·실패 억제뿐이다.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, type TestDb } from "../../helpers/db";
import { papers, paperNotes, methods, paperMethods } from "@/db/schema";
import { ENRICH_SECTION_KEYS } from "@/classify/entity-kind-tables";
import { NOTE_PROMPT_VERSION, SUGGEST_PROMPT_VERSION } from "@/notes/prompts";
import { sourceHashOf } from "@/notes/ingest-note";
import { LimitError } from "@/notes/llm-limit";
import { enrichRunners } from "@/jobs/runners/enrich";
import { clearUnitCooldowns } from "@/jobs/runners/cooldown";
import { mkCtx, reply, scriptedLlm } from "./ctx-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); clearUnitCooldowns(); });

/** 개념 1종 + 노트 있는 논문 1편(재료 = 링크 ∧ 노트 — enrich-targets linkedEntities 도크). */
async function seedConcept(slug: string) {
  const [m] = await db.insert(methods).values({ name: slug, slug }).returning();
  const [p] = await db.insert(papers).values({ title: `${slug} 논문`, status: "ready", mapStatus: "active", fullText: "x" }).returning();
  await db.insert(paperNotes).values({
    paperId: p.id, signals: {}, contextSnapshot: {}, model: "m",
    promptVersion: NOTE_PROMPT_VERSION, suggestVersion: SUGGEST_PROMPT_VERSION, sourceHash: sourceHashOf("x"),
    sections: { background: { md: `이 논문은 ${slug}를 배경으로 쓴다.`, anchors: [], status: "ok" } },
  });
  await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id });
  return m;
}

const PROPOSE = JSON.stringify(
  Object.fromEntries(ENRICH_SECTION_KEYS.map((k) => [k, { text: `${k} 본문`, reason: "새 논문 반영" }])),
);

describe("enrich 잡", () => {
  it("hasWork = 보강 대상 수 · runOne은 1종을 보강하고 EnrichTally 칸을 카운터로 싣는다", async () => {
    await seedConcept("softmax");
    const llm = scriptedLlm(reply(PROPOSE));
    const ctx = mkCtx(db, "enrich", { callLlm: llm.fn });
    expect(await enrichRunners.hasWork(ctx)).toBe(1);
    const r = await enrichRunners.runOne!(ctx);
    expect(r).toMatchObject({
      status: "ok", unitId: "method/softmax", provider: "claude", model: "sonnet",
      counters: { targetsD: 1, doneD: 1, failedD: 0, dSectionSumMismatch: 0, llmClaude: 1 },
    });
    expect(llm.calls).toHaveLength(1);
    expect(await enrichRunners.hasWork(ctx)).toBe(0); // 기준선이 전진했다
  });

  it("LimitError → blocked · 억제하지 않는다(hasWork 그대로)", async () => {
    await seedConcept("softmax");
    const llm = scriptedLlm(() => { throw new LimitError("codex", null, "rate limit"); });
    const ctx = mkCtx(db, "enrich", { callLlm: llm.fn });
    const r = await enrichRunners.runOne!(ctx);
    expect(r).toMatchObject({ status: "blocked", unitId: "method/softmax", provider: "codex", resetAt: null });
    expect(await enrichRunners.hasWork(ctx)).toBe(1);
  });

  it("일반 실패 → failed + 억제(hasWork 0·빈손) · manual은 억제를 건너 다시 시도", async () => {
    await seedConcept("softmax");
    const bad = scriptedLlm(() => { throw new Error("CLI 고장"); });
    const r = await enrichRunners.runOne!(mkCtx(db, "enrich", { callLlm: bad.fn }));
    expect(r).toMatchObject({ status: "failed", unitId: "method/softmax", counters: { failedD: 1, doneD: 0 } });
    expect(r.error).toContain("CLI 고장");
    expect(await enrichRunners.hasWork(mkCtx(db, "enrich"))).toBe(0);
    // callLlm 기본값은 던지는 목 — 빈손(unitId "")이 나왔다 = 호출 0
    expect((await enrichRunners.runOne!(mkCtx(db, "enrich"))).unitId).toBe("");

    const good = scriptedLlm(reply(PROPOSE));
    const again = await enrichRunners.runOne!(mkCtx(db, "enrich", { callLlm: good.fn, manual: true }));
    expect(again).toMatchObject({ status: "ok", unitId: "method/softmax" });
  });
});
```

- [ ] **Step 4.1: 실행 — 실패 확인**

Run: `npx vitest run tests/jobs/runners/enrich.test.ts`
Expected: FAIL — `Failed to resolve import "@/jobs/runners/enrich"`.

- [ ] **Step 4.2: 최소 구현**

(1) `src/notes/run-enrich.ts` — `EnrichDeps`의 callLlm 필드(137행) 교체:

```ts
  callLlm: (prompt: string, allowedTools?: readonly string[]) => string;
```
→
```ts
  // 잡 러너(src/jobs/runners/enrich.ts)의 CallLlm은 비동기다(LlmReply) — 동기 stub(기존 테스트)도 await로 그대로 산다.
  callLlm: (prompt: string, allowedTools?: readonly string[]) => string | Promise<string>;
```

(2) 같은 파일 `runEnrich` 본문(157행) 교체:

```ts
  const raw = deps.callLlm(
```
→
```ts
  const raw = await deps.callLlm(
```

(3) `src/jobs/runners/enrich.ts` (Create):

```ts
/**
 * enrich 잡 러너(실행 구조 리뉴얼) — 개념·분야·벤치마크 **1종**이 한 단위(호출 1회).
 *
 * 무엇을 옮겼나: 구 drainBatch의 enrich 루프 몸통(runEnrich → addEnrichResult → enrichDoneLine → 절 집계
 * 불일치 경고 · 한도는 격리하지 않음)이다. 선별은 selectEnrichTargetsWithStats(순위 = 신선/버전 교대)
 * 그대로이고, 회차 예산(enrichLimitPerRun)은 시간당 상한(스케줄러)으로 대체됐다.
 *
 * 억제 키가 `kind:id`인 이유: 선별 순위가 결정론이라 결정적으로 실패하는 1종이 매 판정 top-1로 다시
 * 뽑힌다(cooldown.ts 헤더). 억제 중 k종을 빼도 대상을 찾으려면 top-(k+1)만 보면 충분하다 — 억제된 것은
 * 최대 k개이므로 그 안에 적어도 1종은 살아 있다(전체가 k+1 이상이면).
 */
import { selectEnrichTargetsWithStats, type EnrichTarget } from "@/classify/enrich-targets";
import {
  runEnrich, emptyEnrichTally, addEnrichResult, addEnrichFailure, enrichDoneLine,
} from "@/notes/run-enrich";
import { asLimitError } from "@/notes/llm-limit";
import { formatRunError } from "@/ops/job-runs";
import { unitCooldown } from "./cooldown";
import { trackLlm, blockedUnit, emptyUnit } from "./common";
import type { JobRunners } from "./types";

const JOB = "enrich" as const;

/** hasWork가 셀 때 쓰는 "전부" — rankEnrichTargets는 두 큐가 빌 때 멈추므로 상한이 곧 전량이다. */
const COUNT_ALL = Number.MAX_SAFE_INTEGER;

const keyOf = (t: Pick<EnrichTarget, "kind" | "id">) => `${t.kind}:${t.id}`;

export const enrichRunners: JobRunners = {
  async hasWork(ctx) {
    const skip = new Set(unitCooldown(JOB).activeIds(new Date()));
    const { targets } = await selectEnrichTargetsWithStats(ctx.db, COUNT_ALL);
    return targets.filter((t) => !skip.has(keyOf(t))).length;
  },

  async runOne(ctx) {
    const cd = unitCooldown(JOB);
    const skip = new Set(ctx.manual ? [] : cd.activeIds(new Date()));
    const { targets } = await selectEnrichTargetsWithStats(ctx.db, skip.size + 1);
    const target = targets.find((t) => !skip.has(keyOf(t)));
    if (target === undefined) { ctx.log("enrich — 대상 없음"); return emptyUnit(); }

    const unitId = `${target.kind}/${target.slug}`;
    const llm = trackLlm(ctx);
    try {
      const r = await runEnrich(ctx.db, target, {
        callLlm: (prompt, allowedTools) => llm.text(prompt, allowedTools),
        log: ctx.log,
      });
      const tally = addEnrichResult(emptyEnrichTally(1), r);
      ctx.log(enrichDoneLine(target, r));
      if (tally.dSectionSumMismatch > 0) ctx.log(`⚠ 절 집계 불일치 ${unitId}`);
      return { status: "ok", unitId, counters: { ...tally, ...llm.counters() }, ...llm.stamp() };
    } catch (e) {
      const limit = asLimitError(e); // 개념 단위 격리 대상이 아니다 — 다음 종도 같은 벽을 맞는다
      if (limit) return blockedUnit(unitId, limit, { ...emptyEnrichTally(1), ...llm.counters() });
      cd.add(keyOf(target), new Date());
      const error = formatRunError(e);
      ctx.log(`실패 ${unitId}: ${error} · 이 종은 잠시 건너뛴다`);
      return {
        status: "failed", unitId,
        counters: { ...addEnrichFailure(emptyEnrichTally(1)), ...llm.counters() },
        ...llm.stamp(), error,
      };
    }
  },
};
```

- [ ] **Step 4.3: 실행 — 통과 확인(기존 run-enrich 포함)**

Run: `npx vitest run tests/jobs/runners/enrich.test.ts tests/notes/run-enrich.test.ts`
Expected: PASS — 신규 3 tests + 기존 run-enrich 전량(동기 `recorder().call` stub이 `await`로 그대로 동작).

- [ ] **Step 4.4: 커밋**

```bash
cat > .git/COMMIT_TASK4.txt <<'EOF'
feat(jobs): enrich 잡 러너 — 1종 단위·kind:id 억제 · runEnrich는 비동기 callLlm 수용 (Task 4-4)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git add src/notes/run-enrich.ts src/jobs/runners/enrich.ts tests/jobs/runners/enrich.test.ts
git commit -F .git/COMMIT_TASK4.txt
```

---

- [ ] **Step 5: verify.* 러너(검증기 1종 = 잡 1개) — 실패 테스트**

`tests/jobs/runners/verify.test.ts` (Create):

```ts
/**
 * verify.<kind> 잡 러너 — 검증기마다 잡 하나(설계 §2 예산 기아 해소: 벤치마크가 verify 예산을 다 써
 * 저자 113명이 0/113이던 자리). 검증기 의미는 각자 테스트가 지키므로 여기는 스텁 팩토리(db 무접촉)로
 * 러너 계약만 본다: kind 선택·auto 버킷 선처리(호출 0)·verify 1종(호출 1)·한도 blocked(구 runVerify가
 * 삼키던 LimitError)·파싱 실패/예외의 억제·noteAttempt·선별 격리.
 */
import { describe, it, expect, beforeEach } from "vitest";
import type { Db } from "@/db/client";
import type { Verifier, VerifierFactory, VerifierSelection } from "@/verify/verifier";
import { LimitError } from "@/notes/llm-limit";
import { createVerifyRunners } from "@/jobs/runners/verify";
import { clearUnitCooldowns } from "@/jobs/runners/cooldown";
import { mkCtx, reply, scriptedLlm } from "./ctx-fixture";

beforeEach(() => { clearUnitCooldowns(); });

const dummyDb = {};

type Stub = {
  name: string;
  sel: VerifierSelection<string>;
  parseNull?: boolean;
  failSelect?: boolean;
  attempts?: string[];
};

/** 실물 select 계약 동형: verify 버킷만 limit으로 자른다(auto는 무제한). noteAttempt는 기록만. */
function stub(spec: Stub): VerifierFactory {
  return () => ({
    name: spec.name,
    allowedTools: ["WebSearch"],
    async select(_db, limit) {
      if (spec.failSelect) throw new Error("선별 폭발");
      return { ...spec.sel, verify: spec.sel.verify.slice(0, Math.max(0, limit)) };
    },
    buildPrompt: async (_db, target) => `p-${String(target)}`,
    parse: (raw) => (spec.parseNull ? null : raw),
    apply: async (_db, target) => ({ outcome: "created" as const, slug: String(target), cards: 1 }),
    applyAutoApprove: async (_db, target) => ({ outcome: "autoApproved" as const, slug: String(target), cards: 1 }),
    applyAutoReject: async (_db, target) => ({ outcome: "autoRejected" as const, slug: String(target), cards: 1 }),
    targetLabel: (target) => String(target),
    cardCount: () => 1,
    resultLogParts: () => [],
    noteAttempt: async (_db: Db, target: unknown, cause: "unparsed" | "failed") => {
      spec.attempts?.push(`${String(target)}:${cause}`);
    },
  } satisfies Verifier<unknown, unknown>);
}

describe("verify.<kind> — 선택·단위", () => {
  it("kind별로 자기 검증기만 본다 — hasWork = auto + verify 대상 수 · 목록에 없는 kind는 0", async () => {
    const factories = [
      stub({ name: "benchmark", sel: { autoApprove: ["b-auto"], autoReject: [], verify: ["b1", "b2"] } }),
      stub({ name: "author", sel: { autoApprove: [], autoReject: [], verify: ["a1"] } }),
    ];
    const ctx = mkCtx(dummyDb, "verify.benchmark");
    expect(await createVerifyRunners("benchmark", { factories }).hasWork(ctx)).toBe(3);
    expect(await createVerifyRunners("author", { factories }).hasWork(ctx)).toBe(1);
    expect(await createVerifyRunners("institution", { factories }).hasWork(ctx)).toBe(0);
  });

  it("runOne = auto 버킷 전부(호출 0) + verify 1종(호출 1) · PassVTally 칸 · 도구 선언 통과", async () => {
    const factories = [stub({ name: "benchmark", sel: { autoApprove: ["b-auto"], autoReject: ["b-list"], verify: ["b1", "b2"] } })];
    const llm = scriptedLlm(reply("ok"));
    const r = await createVerifyRunners("benchmark", { factories }).runOne!(mkCtx(dummyDb, "verify.benchmark", { callLlm: llm.fn }));
    expect(llm.calls).toEqual([{ prompt: "p-b1", allowedTools: ["WebSearch"] }]);
    expect(r).toMatchObject({
      status: "ok", unitId: "benchmark/b1", provider: "claude", model: "sonnet",
      counters: { targetsV: 3, doneV: 3, vAutoApproved: 1, vListRejected: 1, vCreated: 1, failedV: 0, llmClaude: 1 },
    });
  });

  it("verify 대상이 없고 auto만 있으면 호출 0 · unitId는 <kind>/auto", async () => {
    const factories = [stub({ name: "benchmark", sel: { autoApprove: ["b-auto"], autoReject: [], verify: [] } })];
    const r = await createVerifyRunners("benchmark", { factories }).runOne!(mkCtx(dummyDb, "verify.benchmark"));
    expect(r).toMatchObject({ status: "ok", unitId: "benchmark/auto", counters: { vAutoApproved: 1, targetsV: 1 } });
  });
});

describe("verify.<kind> — 실패 갈래", () => {
  it("LimitError → blocked · noteAttempt·억제 없음(한도는 대상 탓이 아니다)", async () => {
    const attempts: string[] = [];
    const factories = [stub({ name: "author", sel: { autoApprove: [], autoReject: [], verify: ["a1"] }, attempts })];
    const runners = createVerifyRunners("author", { factories });
    const llm = scriptedLlm(() => { throw new LimitError("claude", null, "rate limit"); });
    const ctx = mkCtx(dummyDb, "verify.author", { callLlm: llm.fn });
    expect(await runners.runOne!(ctx)).toMatchObject({ status: "blocked", unitId: "author/a1", provider: "claude", resetAt: null });
    expect(attempts).toEqual([]);
    expect(await runners.hasWork(ctx)).toBe(1);
  });

  it("파싱 실패 → vUnparsed + noteAttempt('unparsed') + 억제 — 다음 단위는 뒤 대상 · hasWork에서 빠진다", async () => {
    const attempts: string[] = [];
    const factories = [stub({ name: "benchmark", sel: { autoApprove: [], autoReject: [], verify: ["b1", "b2"] }, parseNull: true, attempts })];
    const runners = createVerifyRunners("benchmark", { factories });
    const llm = scriptedLlm(reply("??"));
    const ctx = mkCtx(dummyDb, "verify.benchmark", { callLlm: llm.fn });
    expect(await runners.runOne!(ctx)).toMatchObject({ status: "ok", unitId: "benchmark/b1", counters: { vUnparsed: 1 } });
    expect(attempts).toEqual(["b1:unparsed"]);
    expect(await runners.hasWork(ctx)).toBe(1);
    await runners.runOne!(ctx);
    expect(llm.calls.map((c) => c.prompt)).toEqual(["p-b1", "p-b2"]);
  });

  it("일반 예외 → failed + noteAttempt('failed') + 억제 · manual은 억제를 건너 다시 시도", async () => {
    const attempts: string[] = [];
    const factories = [stub({ name: "institution", sel: { autoApprove: [], autoReject: [], verify: ["i1"] }, attempts })];
    const runners = createVerifyRunners("institution", { factories });
    const bad = scriptedLlm(() => { throw new Error("CLI 고장"); });
    const r = await runners.runOne!(mkCtx(dummyDb, "verify.institution", { callLlm: bad.fn }));
    expect(r).toMatchObject({ status: "failed", unitId: "institution/i1", counters: { failedV: 1 } });
    expect(r.error).toContain("CLI 고장");
    expect(attempts).toEqual(["i1:failed"]);
    expect(await runners.hasWork(mkCtx(dummyDb, "verify.institution"))).toBe(0);
    expect((await runners.runOne!(mkCtx(dummyDb, "verify.institution"))).unitId).toBe("");

    const good = scriptedLlm(reply("ok"));
    const again = await runners.runOne!(mkCtx(dummyDb, "verify.institution", { callLlm: good.fn, manual: true }));
    expect(again).toMatchObject({ status: "ok", unitId: "institution/i1", counters: { vCreated: 1 } });
  });

  it("선별이 던지면 hasWork 0(검증기 격리) · runOne은 failed", async () => {
    const factories = [stub({ name: "benchmark", sel: { autoApprove: [], autoReject: [], verify: [] }, failSelect: true })];
    const runners = createVerifyRunners("benchmark", { factories });
    const ctx = mkCtx(dummyDb, "verify.benchmark");
    expect(await runners.hasWork(ctx)).toBe(0);
    expect(await runners.runOne!(ctx)).toMatchObject({ status: "failed", unitId: "benchmark/?" });
    expect(ctx.logs.some((l) => l.includes("선별 폭발"))).toBe(true);
  });
});
```

- [ ] **Step 5.1: 실행 — 실패 확인**

Run: `npx vitest run tests/jobs/runners/verify.test.ts`
Expected: FAIL — `Failed to resolve import "@/jobs/runners/verify"`.

- [ ] **Step 5.2: 최소 구현**

(1) `src/verify/run-verify.ts` — `closeVerifierDeps` 도크와 선언(68~70행) 교체 — 앵커:

```ts
/** 러너 의존 → 검증기 의존 닫기. runVerify·countVerifyTargets가 **같은 함수**로 닫는다 — 두 자리가 다른
 *  기본값을 닫으면 "대상 0건" 셈(note-run 게이트)과 본 실행의 조립이 어긋날 수 있다. */
function closeVerifierDeps(deps: Pick<RunVerifyDeps, "httpCheck" | "s2AuthorExists">): VerifierDeps {
```
→
```ts
/** 러너 의존 → 검증기 의존 닫기. runVerify·countVerifyTargets가 **같은 함수**로 닫는다 — 두 자리가 다른
 *  기본값을 닫으면 "대상 0건" 셈(note-run 게이트)과 본 실행의 조립이 어긋날 수 있다.
 *  잡 러너(src/jobs/runners/verify.ts)도 이 함수로 닫는다(export 이유 — 실전 기본값의 자리는 여기 하나). */
export function closeVerifierDeps(deps: Pick<RunVerifyDeps, "httpCheck" | "s2AuthorExists">): VerifierDeps {
```

(2) `src/jobs/runners/verify.ts` (Create):

```ts
/**
 * verify.<kind> 잡 러너(실행 구조 리뉴얼) — 검증기 **하나가 잡 하나**, 대상 1종이 한 단위(호출 1회).
 *
 * 왜 갈랐나(설계 §1·§2): 구 runVerify는 verify 예산 하나를 목록 순서(벤치마크 → 저자 → 기관)대로 소진해
 * 뒤 검증기가 굶었다(저자 113명 검증 0/113). 잡을 나누면 각자 시간당 상한을 갖고 라운드로빈이 교대시킨다.
 *
 * 무엇을 옮겼나: runVerify의 검증기 1개 몸통 — auto 버킷 선처리(호출 0 · 예산 무소비) → verify 순차 1종
 * (buildPrompt → callLlm → parse → apply) · 로그 어휘(passVTargetLine·"Pass V: ref — 카드 N장") ·
 * noteAttempt 두 경로(unparsed·failed, 훅 예외는 삼킴) · 검증기 격리(조립·선별 실패는 이 잡만).
 * 달라진 것 둘:
 *   ① 한도: runVerify는 종 단위 try가 LimitError까지 삼켜 "verify만 도는 회차"가 한도를 못 봤다(구 drainBatch
 *      말미의 알려진 한계). 여기서는 asLimitError → blocked다(noteAttempt·억제 없음 — 대상 탓이 아니다).
 *   ② 억제: runVerify는 "파싱 실패 → **다음 회차** 재선정"을 예산 일괄 지급으로 지켰다(R2). 한 단위씩 도는
 *      러너엔 회차가 없으니, 파싱 실패·예외·던지지 않는 failed 착지 모두 그 대상을 잠시 억제한다(키 `name/label`).
 *      벤치마크는 noteAttempt가 없어 카드가 pending 그대로라, 억제가 없으면 같은 카드가 매 판정 top-1이다.
 * runVerify 회차 루프 자체는 구 러너 경로가 남아 있는 동안 존치한다(은퇴는 데몬 교체·구 러너 은퇴 태스크 몫).
 */
import {
  VERIFIER_FACTORIES,
  type Verifier, type VerifierFactory, type VerifierSelection, type VerifyOutcome,
} from "@/verify/verifier";
import {
  closeVerifierDeps, emptyPassVTally, addPassVResult, addPassVFailure, addPassVUnparsed, passVTargetLine,
  type PassVTally, type RunVerifyDeps,
} from "@/verify/run-verify";
import type { JobId } from "@/jobs/ids";
import { asLimitError } from "@/notes/llm-limit";
import { formatRunError } from "@/ops/job-runs";
import { unitCooldown } from "./cooldown";
import { trackLlm, blockedUnit, emptyUnit } from "./common";
import type { JobCtx, JobRunners, UnitResult } from "./types";

export type VerifyKind = "benchmark" | "author" | "institution";

/** hasWork가 보는 verify 버킷 상한 — 선별은 순수 읽기 SQL 3~4문장(네트워크 0)이라 크게 둔다(표시 "백로그 N"의 재료).
 *  verify.*는 cheapBacklog 잡이다 — 웹 상태 표가 렌더마다 이 hasWork를 부르므로 select에 네트워크·LLM을 넣으면 안 된다. */
export const VERIFY_COUNT_PEEK = 500;

export type VerifyRunnerOpts = Pick<RunVerifyDeps, "httpCheck" | "s2AuthorExists"> & {
  /** 테스트 전용 주입(스텁 팩토리) — 실전은 VERIFIER_FACTORIES. */
  factories?: readonly VerifierFactory[];
};

type AnyVerifier = Verifier<unknown, unknown>;

/** 대상 참조 `name/label` — 라벨 훅이 던지면 `name/?`(무던짐 계약 위반 검증기도 로그·억제 키는 남는다). */
function refOf(v: AnyVerifier, target: unknown): string {
  try { return `${v.name}/${v.targetLabel(target)}`; } catch { return `${v.name}/?`; }
}

/** 재시도 기록 훅 — 예외는 여기서 끝난다(훅이 단위를 죽이거나 실패를 두 번 세면 안 된다 · runVerify와 같은 규율). */
async function noteAttemptSafe(
  ctx: JobCtx, v: AnyVerifier, target: unknown, cause: "unparsed" | "failed", ref: string,
): Promise<void> {
  try {
    await v.noteAttempt?.(ctx.db, target, cause);
  } catch (e) {
    ctx.log(`재시도 기록 실패 ${ref}: ${formatRunError(e)}`);
  }
}

async function runVerifyUnit(
  ctx: JobCtx, job: JobId, kind: VerifyKind, build: () => AnyVerifier,
): Promise<UnitResult> {
  const cd = unitCooldown(job);
  const skip = new Set(ctx.manual ? [] : cd.activeIds(new Date()));

  let v: AnyVerifier;
  let sel: VerifierSelection<unknown>;
  try {
    v = build();
    // 억제 중 k종을 빼도 1종을 찾으려면 verify 버킷 top-(k+1)이면 충분하다(auto 버킷은 limit 무관).
    sel = await v.select(ctx.db, skip.size + 1);
  } catch (e) {
    const error = formatRunError(e);
    ctx.log(`실패 V 큐 선별(${kind}): ${error} — 이 검증기만 건너뛴다`);
    return { status: "failed", unitId: `${kind}/?`, counters: addPassVFailure(emptyPassVTally(0)), error };
  }
  const verifier = v;

  // 1. auto 버킷 — 호출 0이라 이 단위에서 전부 비운다(select는 순수 읽기라 실행은 여기서).
  let tally: PassVTally = emptyPassVTally(sel.autoApprove.length + sel.autoReject.length);
  const autos: { target: unknown; run: () => Promise<VerifyOutcome> }[] = [
    ...sel.autoApprove.map((target) => ({ target, run: () => verifier.applyAutoApprove(ctx.db, target) })),
    ...sel.autoReject.map((target) => ({ target, run: () => verifier.applyAutoReject(ctx.db, target) })),
  ];
  for (const { target, run } of autos) {
    const ref = refOf(verifier, target);
    try {
      const r = await run();
      tally = addPassVResult(tally, r);
      ctx.log(passVTargetLine(ref, r, verifier.resultLogParts(r)));
    } catch (e) {
      tally = addPassVFailure(tally);
      ctx.log(`실패 ${ref}: ${formatRunError(e)}`);
    }
  }

  // 2. verify 1종 — 억제 중이 아닌 첫 대상.
  const target = sel.verify.find((t) => !skip.has(refOf(verifier, t)));
  if (target === undefined) {
    if (autos.length === 0) return emptyUnit();
    return { status: tally.failedV > 0 ? "failed" : "ok", unitId: `${kind}/auto`, counters: tally };
  }
  tally = { ...tally, targetsV: tally.targetsV + 1 };
  const ref = refOf(verifier, target);
  const llm = trackLlm(ctx);
  const finish = (status: UnitResult["status"], error?: string): UnitResult => ({
    status, unitId: ref, counters: { ...tally, ...llm.counters() }, ...llm.stamp(),
    ...(error === undefined ? {} : { error }),
  });
  try {
    const note = verifier.targetNote ? verifier.targetNote(target) : `카드 ${verifier.cardCount(target)}장`;
    ctx.log(`Pass V: ${ref} — ${note}`);
    const prompt = await verifier.buildPrompt(ctx.db, target);
    const reply = await llm.call(prompt, verifier.allowedTools);
    const verdict = verifier.parse(reply.text);
    if (verdict == null) {
      tally = addPassVUnparsed(tally);
      ctx.log(`파싱 실패 ${ref} — 대상 유지 · 잠시 건너뛴다`);
      await noteAttemptSafe(ctx, verifier, target, "unparsed", ref);
      cd.add(ref, new Date());
      return finish("ok"); // 판정 없음 ≠ 실패(vUnparsed 칸이 말한다)
    }
    const r = await verifier.apply(ctx.db, target, verdict);
    tally = addPassVResult(tally, r);
    ctx.log(passVTargetLine(ref, r, verifier.resultLogParts(r)));
    if (r.outcome === "failed") { // 던지지 않는 착지(전이 가드 0행 = 사람 우선) — noteAttempt는 부르지 않는다
      cd.add(ref, new Date());
      return finish("failed", r.failReason ?? "사유 미상");
    }
    return finish("ok");
  } catch (e) {
    const limit = asLimitError(e);
    if (limit) return blockedUnit(ref, limit, { ...tally, ...llm.counters() });
    tally = addPassVFailure(tally);
    const error = formatRunError(e);
    ctx.log(`실패 ${ref}: ${error}`);
    await noteAttemptSafe(ctx, verifier, target, "failed", ref);
    cd.add(ref, new Date());
    return finish("failed", error);
  }
}

export function createVerifyRunners(kind: VerifyKind, opts: VerifyRunnerOpts = {}): JobRunners {
  const job: JobId = `verify.${kind}`;
  const factories = opts.factories ?? VERIFIER_FACTORIES;
  const build = (): AnyVerifier => {
    const deps = closeVerifierDeps(opts);
    for (const factory of factories) {
      const v = factory(deps);
      if (v.name === kind) return v;
    }
    throw new Error(`검증기 없음: ${kind}(VERIFIER_FACTORIES에 그 이름이 없다)`);
  };
  return {
    async hasWork(ctx) {
      try {
        const v = build();
        const skip = new Set(unitCooldown(job).activeIds(new Date()));
        const sel = await v.select(ctx.db, VERIFY_COUNT_PEEK);
        return sel.autoApprove.length + sel.autoReject.length
          + sel.verify.filter((t) => !skip.has(refOf(v, t))).length;
      } catch (e) {
        // 검증기 격리 — 한 검증기의 조립·선별 고장이 스케줄러 판정 전체를 죽이지 않는다.
        ctx.log(`검증(${kind}) 대기 집계 실패: ${formatRunError(e)} — 이 잡은 0으로 본다`);
        return 0;
      }
    },
    runOne: (ctx) => runVerifyUnit(ctx, job, kind, build),
  };
}
```

- [ ] **Step 5.3: 실행 — 통과 확인(기존 검증 테스트 포함)**

Run: `npx vitest run tests/jobs/runners/verify.test.ts tests/verify`
Expected: PASS — 신규 7 tests + 기존 `tests/verify/**` 전량(`closeVerifierDeps` export는 동작 무변).

- [ ] **Step 5.4: 커밋**

```bash
cat > .git/COMMIT_TASK4.txt <<'EOF'
feat(jobs): verify.<kind> 잡 러너 — 검증기 1개 = 잡 1개·대상 1종 단위 (Task 4-5)

- 예산 목록 순서 소진(저자 0/113 기아)을 잡 분리로 해소
- 한도는 blocked(구 runVerify가 삼키던 LimitError) · 파싱 실패·예외는 name/label 억제 + noteAttempt
- run-verify closeVerifierDeps export(실전 기본값의 자리 한 곳)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git add src/verify/run-verify.ts src/jobs/runners/verify.ts tests/jobs/runners/verify.test.ts
git commit -F .git/COMMIT_TASK4.txt
```

---

- [ ] **Step 6: curate 러너 — 실패 테스트**

`tests/jobs/runners/curate.test.ts` (Create):

```ts
/**
 * curate 잡 러너 — runCurate 한 회차가 곧 runRound. 회차의 의미(후보·묶음·적용)는
 * tests/curate/run.test.ts가 지키므로 runCurate를 목으로 바꾸고 배선만 본다: 주입(embed·callLlm·shouldStop)·
 * 요약 → 카운터(called 0/1)·unitCount=호출 수·도장·한도 blocked·그 밖 failed.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { runCurate } from "@/curate/run";
import { LimitError } from "@/notes/llm-limit";
import { curateRunners } from "@/jobs/runners/curate";
import { mkCtx, reply, scriptedLlm } from "./ctx-fixture";

vi.mock("@/curate/run", async (orig) => ({
  ...(await orig<typeof import("@/curate/run")>()),
  runCurate: vi.fn(),
}));

const dummyDb = {};
// 이 리포는 clearMocks를 켜지 않는다(vitest.config.ts) — 회차 단위로 비운다(tests/curate/run.test.ts와 같은 규율).
beforeEach(() => { vi.clearAllMocks(); });

describe("curate 잡", () => {
  it("hasWork는 1 — 주기 판정은 스케줄러 몫", async () => {
    expect(await curateRunners.hasWork(mkCtx(dummyDb, "curate"))).toBe(1);
  });

  it("runRound = runCurate 한 회차 — 주입 통과·요약 칸이 카운터·unitCount=호출 수·실제 답한 공급자 도장", async () => {
    vi.mocked(runCurate).mockImplementation(async (_db, deps) => {
      await deps.callLlm("P1");
      return { candidates: 3, called: true, calls: 1, unreadable: 0, merged: 1, renamed: 0, proposed: 0, skipped: 0 };
    });
    const llm = scriptedLlm(reply("{}", { provider: "codex", model: "gpt-x" }));
    const ctx = mkCtx(dummyDb, "curate", { callLlm: llm.fn });
    const r = await curateRunners.runRound!(ctx);
    expect(r).toEqual({
      status: "ok", unitCount: 1,
      counters: {
        candidates: 3, called: 1, calls: 1, unreadable: 0, merged: 1, renamed: 0, proposed: 0, skipped: 0,
        llmClaude: 0, llmCodex: 1, llmFallbacks: 0,
      },
      provider: "codex", model: "gpt-x",
    });
    expect(llm.calls).toEqual([{ prompt: "P1", allowedTools: undefined }]);
    const deps = vi.mocked(runCurate).mock.calls[0][1];
    expect(deps.embed).toBe(ctx.embed);
    expect(deps.shouldStop).toBe(ctx.shouldStop);
  });

  it("후보 0이면 called 0·unitCount 0·도장 없음", async () => {
    vi.mocked(runCurate).mockResolvedValue({ candidates: 0, called: false, calls: 0, unreadable: 0, merged: 0, renamed: 0, proposed: 0, skipped: 0 });
    const r = await curateRunners.runRound!(mkCtx(dummyDb, "curate"));
    expect(r).toMatchObject({ status: "ok", unitCount: 0, counters: { called: 0, candidates: 0 } });
    expect(r.provider).toBeUndefined();
  });

  it("LimitError → blocked(0 칸·called 1 — 부르다 막힌 것)·공급자·재설정 시각", async () => {
    const at = new Date("2026-09-23T05:00:00Z");
    vi.mocked(runCurate).mockRejectedValue(new LimitError("claude", at, "usage limit"));
    const r = await curateRunners.runRound!(mkCtx(dummyDb, "curate"));
    expect(r).toMatchObject({ status: "blocked", unitCount: 0, provider: "claude", resetAt: at, counters: { called: 1, calls: 0, candidates: 0 } });
  });

  it("그 밖의 예외 → failed + error", async () => {
    vi.mocked(runCurate).mockRejectedValue(new Error("임베딩 고장"));
    const r = await curateRunners.runRound!(mkCtx(dummyDb, "curate"));
    expect(r).toMatchObject({ status: "failed", unitCount: 0 });
    expect(r.error).toContain("임베딩 고장");
  });
});
```

- [ ] **Step 6.1: 실행 — 실패 확인**

Run: `npx vitest run tests/jobs/runners/curate.test.ts`
Expected: FAIL — `Failed to resolve import "@/jobs/runners/curate"`.

- [ ] **Step 6.2: 최소 구현 — `src/jobs/runners/curate.ts`** (Create)

```ts
/**
 * curate 잡 러너(실행 구조 리뉴얼) — 큐레이터 한 회차 = runRound(묶음별 호출 ≤3은 runCurate 소관).
 *
 * 무엇을 옮겼나: 구 drainCurate 몸통 — runCurate 배선(embed·callLlm·shouldStop)·완료 줄·한도 시 0칸 요약
 * (called=true: 부르다 막힌 것이지 안 부른 게 아니다 — CurateRunSummary.calls 도크).
 * 무엇을 버렸나: curateDueNow(주기·연속 실패 백오프 → 스케줄러) · "0건이어도 이력" 규율(주기 잡은 데몬이
 * 회차마다 기록한다) · recordRun·정책 일시정지(데몬).
 * hasWork가 1인 이유: 후보 수집은 임베딩 최신화(Ollama)를 동반해 판정마다 부를 수 없고, 주기(intervalDays)가
 * 이미 "언제 또 돌까"를 답한다 — 후보 0이면 회차가 호출 0으로 곧 끝난다(§3.1 일감이 호출 수를 정한다).
 */
import { runCurate, type CurateRunSummary } from "@/curate/run";
import { asLimitError } from "@/notes/llm-limit";
import { formatRunError } from "@/ops/job-runs";
import { trackLlm, limitReason } from "./common";
import type { JobRunners } from "./types";

/** 요약 → 카운터(Record<string, number>) — called는 **숫자 0/1**(counters는 전부 숫자 — 이력 요약이 boolean을
 *  기대하지 않는다). 키는 CurateRunSummary 그대로(이력 요약 어휘). */
export function curateCounters(s: CurateRunSummary): Record<string, number> {
  return {
    candidates: s.candidates, called: s.called ? 1 : 0, calls: s.calls, unreadable: s.unreadable,
    merged: s.merged, renamed: s.renamed, proposed: s.proposed, skipped: s.skipped,
  };
}

/** 한도로 막힌 회차의 칸 — 후보 수·몇 번째 묶음인지는 예외에 실려 오지 않는다(구 drainCurate와 같은 규율). */
const BLOCKED_SUMMARY: CurateRunSummary = {
  candidates: 0, called: true, calls: 0, unreadable: 0, merged: 0, renamed: 0, proposed: 0, skipped: 0,
};

export const curateRunners: JobRunners = {
  hasWork: async () => 1,

  async runRound(ctx) {
    const llm = trackLlm(ctx);
    ctx.log("큐레이션 — 후보 수집 → 묶음별 호출(≤3) → 적용");
    try {
      const s = await runCurate(ctx.db, {
        embed: ctx.embed,
        callLlm: (prompt) => llm.text(prompt),
        shouldStop: ctx.shouldStop,
      });
      ctx.log(s.called
        ? `큐레이션 완료 — 후보 ${s.candidates}·호출 ${s.calls}·병합 ${s.merged}·개명 ${s.renamed}`
          + `·제안 ${s.proposed}·건너뜀 ${s.skipped}`
        : "큐레이션 — 후보 0건(호출 없음)");
      return { status: "ok", unitCount: s.calls, counters: { ...curateCounters(s), ...llm.counters() }, ...llm.stamp() };
    } catch (e) {
      const limit = asLimitError(e);
      if (limit) {
        return {
          status: "blocked", unitCount: 0,
          counters: { ...curateCounters(BLOCKED_SUMMARY), ...llm.counters() },
          provider: limit.provider, resetAt: limit.resetAt, error: limitReason(limit),
        };
      }
      const error = formatRunError(e);
      ctx.log(`실패 큐레이션: ${error}`);
      return { status: "failed", unitCount: 0, counters: llm.counters(), ...llm.stamp(), error };
    }
  },
};
```

- [ ] **Step 6.3: 실행 — 통과 확인**

Run: `npx vitest run tests/jobs/runners/curate.test.ts tests/curate/run.test.ts`
Expected: PASS — 신규 5 tests + 기존 curate/run 무변.

- [ ] **Step 6.4: 커밋**

```bash
cat > .git/COMMIT_TASK4.txt <<'EOF'
feat(jobs): curate 잡 러너 — runCurate 한 회차 = runRound · unitCount=호출 수 (Task 4-6)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git add src/jobs/runners/curate.ts tests/jobs/runners/curate.test.ts
git commit -F .git/COMMIT_TASK4.txt
```

---

- [ ] **Step 7: judge 러너(+ 대상 술어 SQL화) — 실패 테스트**

왜 술어를 SQL로 옮기나(R40): judge는 `cheapBacklog` 잡이라 웹 상태 표가 렌더(30초)마다 `hasWork`를 부른다. 현행 `judgeBatch`는 citations의 auto/pending 전량을 끌어와 JS로 `signals.needsLlm`을 거른다 — 같은 경로를 hasWork가 쓰면 렌더마다 전량 전송이다. JSONB 술어 한 줄로 count 1문장이 되고, `judgeBatch`도 **같은 상수**로 대상을 뽑아 "hasWork는 있다는데 배치는 0건" 헛회차를 원천 차단한다.

`tests/jobs/runners/judge.test.ts` (Create):

```ts
/**
 * judge 잡 러너 — needsLlm 인용의 Ollama 판정을 배치 잡으로(J5). 판정 의미는 tests/citations/llm-judge.test.ts가
 * 지키고 여기는: 대상 술어 SQL판(countJudgeCandidates = judgeBatch.candidates — 한 상수) · hasWork = 대기 수
 * (Ollama 미가동이면 0 — 매 판정 헛회차 방지 · 프로브는 60초 기억) · runRound = judgeBatch(시간당 상한만큼) ·
 * 상태 어휘(파싱 실패 섞임 partial·전부 failed) · counters는 전부 숫자 · ollama 도장.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { createTestDb, type TestDb } from "../../helpers/db";
import { papers, citations, citationMentions } from "@/db/schema";
import { JUDGE_MODEL, judgeBatch, countJudgeCandidates } from "@/citations/llm-judge";
import type { LlmProvider } from "@/llm/types";
import { createJudgeRunners, OLLAMA_PROBE_TTL_MS } from "@/jobs/runners/judge";
import { jobPolicy, mkCtx } from "./ctx-fixture";

// 실 Ollama 프로브 차단 — provider를 주입하지 않은 judgeBatch(미가동 회차 테스트)만 이 목을 본다(실 네트워크 0).
// hasWork 쪽 프로브는 createJudgeRunners({ available })로 따로 주입한다.
vi.mock("@/llm/ollama", async (orig) => ({
  ...(await orig<typeof import("@/llm/ollama")>()),
  ollamaAvailable: vi.fn(async () => false),
}));

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });

type Seed = { status?: "auto" | "pending" | "approved" | "rejected"; signals?: Record<string, unknown> };

/** 인용 1건(쌍마다 논문 2편) — 기본은 회색지대(needsLlm=true·auto). */
async function seedCitation(i: number, over: Seed = {}) {
  const [a] = await db.insert(papers).values({ title: `Citing ${i}`, publicationDate: "2020-06" }).returning();
  const [b] = await db.insert(papers).values({ title: `Cited ${i}`, publicationDate: "2016-06" }).returning();
  await db.insert(citations).values({
    citingId: a.id, citedId: b.id, tier: "nominal", grade: 0, origin: "local", status: over.status ?? "auto",
    signals: over.signals ?? { needsLlm: true, intents: ["background"], mentionCount: 1, sections: ["related"] },
  });
  await db.insert(citationMentions).values({ citingId: a.id, citedId: b.id, ord: 0, sentence: "We follow prior work.", section: "related" });
}

async function seedGray(n: number) {
  for (let i = 0; i < n; i++) await seedCitation(i);
}

/** 답을 차례로 내주는 Ollama 목(마지막 답 반복). */
function scriptedProvider(...texts: string[]): LlmProvider {
  let n = 0;
  return async () => {
    const text = texts[Math.min(n, texts.length - 1)];
    n++;
    return { text, provider: "mock", model: "mock" };
  };
}

const LOAD = JSON.stringify({ tier: "load", confidence: 0.9 });

describe("대상 술어 SQL판", () => {
  it("countJudgeCandidates = judgeBatch.candidates — needsLlm은 JSON true만·llmJudged true 제외·사람 판정 제외", async () => {
    await seedCitation(0);                                                        // 대상
    await seedCitation(1, { status: "pending" });                                 // 대상(pending도 본다)
    await seedCitation(2, { signals: { needsLlm: "true" } });                     // 문자열 "true"는 아니다(JS === true와 같게)
    await seedCitation(3, { signals: { needsLlm: true, llmJudged: true } });      // 1회 판정 끝
    await seedCitation(4, { signals: { needsLlm: true, llmJudged: false } });     // 대상(false는 판정 안 함)
    await seedCitation(5, { status: "rejected" });                                // 사람 판정 존중
    await seedCitation(6, { signals: {} });                                       // 신호 없음
    expect(await countJudgeCandidates(db)).toBe(3);
    const r = await judgeBatch(db, 1, scriptedProvider(LOAD)); // 같은 술어로 뽑는다 — 대상 수가 같아야 한다
    expect(r.candidates).toBe(3);
    expect(r.applied).toBe(1);
    expect(await countJudgeCandidates(db)).toBe(2); // 판정 적용(llmJudged=true)은 대상에서 빠진다
  });
});

describe("judge 잡", () => {
  it("hasWork = needsLlm 대기 수 · Ollama 미가동이면 0 · 대기 0이면 프로브도 안 한다", async () => {
    const available = vi.fn(async () => true);
    const ctx = mkCtx(db, "judge");
    expect(await createJudgeRunners({ available }).hasWork(ctx)).toBe(0);
    expect(available).not.toHaveBeenCalled();
    await seedGray(2);
    expect(await createJudgeRunners({ available }).hasWork(ctx)).toBe(2);
    expect(await createJudgeRunners({ available: async () => false }).hasWork(ctx)).toBe(0);
  });

  it("Ollama 프로브는 OLLAMA_PROBE_TTL_MS 동안 기억한다(웹 표가 렌더마다 불러도 HTTP 1회)", async () => {
    await seedGray(1);
    let t = 1_000_000;
    const available = vi.fn(async () => false);
    const runners = createJudgeRunners({ available, now: () => t });
    const ctx = mkCtx(db, "judge");
    expect(await runners.hasWork(ctx)).toBe(0);
    t += OLLAMA_PROBE_TTL_MS - 1;
    expect(await runners.hasWork(ctx)).toBe(0);
    expect(available).toHaveBeenCalledTimes(1);
    available.mockResolvedValue(true);
    t += 1; // 기억 만료
    expect(await runners.hasWork(ctx)).toBe(1);
    expect(available).toHaveBeenCalledTimes(2);
  });

  it("runRound = judgeBatch(시간당 상한만큼) · unitCount=판정 수 · ollama 도장", async () => {
    await seedGray(2);
    const ctx = mkCtx(db, "judge", { policy: jobPolicy("judge", { perHour: 1 }) });
    const r = await createJudgeRunners({ available: async () => true, provider: scriptedProvider(LOAD) }).runRound!(ctx);
    expect(r).toEqual({
      status: "ok", unitCount: 1,
      counters: { candidates: 2, judged: 1, applied: 1, promoted: 0, parseFailed: 0 },
      provider: "ollama", model: JUDGE_MODEL,
    });
    expect(await createJudgeRunners({ available: async () => true }).hasWork(ctx)).toBe(1);
  });

  it("파싱 실패가 섞이면 partial · 전부 파싱 실패면 failed", async () => {
    await seedGray(2);
    const ctx = mkCtx(db, "judge", { policy: jobPolicy("judge", { perHour: 2 }) });
    const mixed = await createJudgeRunners({ provider: scriptedProvider(LOAD, "not json") }).runRound!(ctx);
    expect(mixed).toMatchObject({ status: "partial", unitCount: 2, counters: { applied: 1, parseFailed: 1 } });
    const allBad = await createJudgeRunners({ provider: scriptedProvider("not json") }).runRound!(ctx);
    expect(allBad).toMatchObject({ status: "failed", unitCount: 1, counters: { parseFailed: 1 } });
  });

  it("counters는 전부 숫자 — Ollama 미가동 회차의 skipped도 1(요약이 boolean을 기대하지 않게) · 다음 hasWork는 0", async () => {
    await seedGray(1);
    // provider 미주입 → judgeBatch가 가동 프로브(파일 머리 vi.mock — 미가동)를 부른다
    const runners = createJudgeRunners({ available: async () => true });
    const ctx = mkCtx(db, "judge");
    const r = await runners.runRound!(ctx);
    expect(r).toEqual({ status: "ok", unitCount: 0, counters: { skipped: 1 }, provider: "ollama", model: JUDGE_MODEL });
    expect(Object.values(r.counters).every((v) => typeof v === "number")).toBe(true);
    expect(await runners.hasWork(ctx)).toBe(0); // 배치가 본 미가동을 기억 — 헛회차를 다시 고르지 않는다
  });
});
```

- [ ] **Step 7.1: 실행 — 실패 확인**

Run: `npx vitest run tests/jobs/runners/judge.test.ts`
Expected: FAIL — `Failed to resolve import "@/jobs/runners/judge"`.

- [ ] **Step 7.2: 최소 구현**

(1) `src/citations/llm-judge.ts` — import 줄 교체:

```ts
import { and, eq, or, inArray } from "drizzle-orm";
```
→
```ts
import { and, count, eq, or, inArray, sql } from "drizzle-orm";
```

(2) 같은 파일 `export type JudgeBatchResult = {` **바로 앞**에 삽입:

```ts
/**
 * judge 대상 술어 — auto/pending(사용자 판정 존중) ∧ signals.needsLlm = JSON true ∧ signals.llmJudged ≠ JSON true.
 * judgeBatch(판정)와 countJudgeCandidates(잡 러너의 hasWork)가 **이 상수 하나**를 쓴다: 술어가 갈리면 데몬이
 * "할 일이 있다"고 보고도 배치가 0건을 집는 헛회차가 돈다.
 * JS 필터(`sig.needsLlm === true && sig.llmJudged !== true`)와 같은 뜻의 SQL판이다: `-> 'k' = 'true'::jsonb`는
 * JSON 불리언 true만 참(문자열 "true"·키 없음은 거짓), `is distinct from`은 키 없음(NULL)을 "판정 안 함"으로 본다.
 * llmJudged=true 제외(07-18 운영 결함 수리): 승격 행은 needsLlm을 유지(사람 해소)하는데, 이를 재판정 후보에
 * 계속 넣으면 매 배치가 같은 쌍을 반복 판정한다(실측: 회차 4+부터 동일 20쌍 무한 재판정). 판정은 1회,
 * 해소는 사람 또는 재산정(G3)의 몫.
 */
const judgeCandidateWhere = and(
  or(eq(citations.status, "auto"), eq(citations.status, "pending")),
  sql`(${citations.signals} -> 'needsLlm') = 'true'::jsonb`,
  sql`(${citations.signals} -> 'llmJudged') is distinct from 'true'::jsonb`,
);

/** judge 대기 수 — 잡 러너(src/jobs/runners/judge.ts)의 hasWork. count 1문장(웹 상태 표가 렌더마다 부른다). */
export async function countJudgeCandidates(db: Db): Promise<number> {
  const [row] = await db.select({ n: count() }).from(citations).where(judgeCandidateWhere);
  return Number(row?.n ?? 0);
}

```

(3) 같은 파일 `judgeBatch` 본문의 조회·필터 블록(163~176행) 교체 — 앵커:

```ts
  // needsLlm은 컬럼이 아니라 signals JSONB에 담긴다(citations.build 참조). auto/pending만 조회(사용자
  // 판정 존중) 후 앱 레벨에서 signals.needsLlm=true 필터 — 코퍼스 규모(수백)라 전량 스캔이 저렴하다.
  const rows = await db
    .select({ citingId: citations.citingId, citedId: citations.citedId, signals: citations.signals, status: citations.status })
    .from(citations)
    .where(or(eq(citations.status, "auto"), eq(citations.status, "pending")));

  const candidates = rows.filter((r: { signals: Record<string, unknown> | null }) => {
    const sig = (r.signals ?? {}) as Record<string, unknown>;
    // llmJudged=true 제외(07-18 운영 결함 수리): 승격 행은 needsLlm을 유지(사람 해소)하는데,
    // 이를 재판정 후보에 계속 넣으면 매 배치가 같은 쌍을 반복 판정한다(실측: 회차 4+부터 동일
    // 20쌍 무한 재판정 — weekly도 매주 같은 낭비). 판정은 1회, 해소는 사람 또는 재산정(G3)의 몫.
    return sig.needsLlm === true && sig.llmJudged !== true;
  });
```
→
```ts
  // needsLlm은 컬럼이 아니라 signals JSONB에 담긴다(citations.build 참조). 대상 술어는 judgeCandidateWhere
  // 한 벌(countJudgeCandidates와 공유 — 위 도크). 순서는 종전처럼 지정하지 않는다(판정 결과는 순서 무관).
  const candidates = await db
    .select({ citingId: citations.citingId, citedId: citations.citedId, signals: citations.signals, status: citations.status })
    .from(citations)
    .where(judgeCandidateWhere);
```

(아래 `candidates.length`·`candidates.slice(0, limit)`·`c.signals` 소비는 그대로 — 행 형상이 같다.)

(4) `src/jobs/runners/judge.ts` (Create):

```ts
/**
 * judge 잡 러너(실행 구조 리뉴얼 · J5) — 규칙 실패분(needsLlm) 인용의 Ollama 판정 배치.
 *
 * 왜 runRound인가(mode는 batch): judgeBatch가 이미 "대상 조회 → 제목·초록 일괄 로드 → 순차 판정"을 한 덩어리로
 * 하고, 파싱 실패 인용은 needsLlm을 그대로 둬 다음 배치에 다시 뽑힌다 — 1건씩 쪼개면 그 1건이 매 판정 top-1이다.
 * 회차 크기 = 잡의 시간당 상한(perHour, 기본 60) — 주 1회 20건 배치를 매 틱 배치로 바꾼 것(설계 §2 표).
 *
 * hasWork가 Ollama 가동을 묻는 이유: 미가동이면 judgeBatch는 {skipped}로 즉시 돌아오는데, 대기가 남아 있으면
 * 스케줄러가 매 판정 이 잡을 다시 고른다(단위 0짜리 헛회차 루프). "지금 처리 가능한 단위 수"는 Ollama가 없으면
 * 0이 맞다. 비용: 대기 수는 SQL count 1문장(countJudgeCandidates)이고, 대기 0이면 프로브도 안 한다. 프로브
 * 결과는 OLLAMA_PROBE_TTL_MS 동안 기억한다 — judge는 cheapBacklog 잡이라 웹 상태 표가 렌더(30초)마다 hasWork를
 * 부르는데, Ollama가 꺼져 있으면 매번 로컬 HTTP(최대 2초 타임아웃)를 기다리게 된다.
 * usesProvider=false(claude/codex 정지와 무관 — Ollama)라 callLlm을 쓰지 않고, counters에 LLM 3키도 없다.
 */
import { judgeBatch, countJudgeCandidates, JUDGE_MODEL, JUDGE_BATCH_LIMIT } from "@/citations/llm-judge";
import { ollamaAvailable } from "@/llm/ollama";
import type { LlmProvider } from "@/llm/types";
import { JOB_META } from "@/jobs/registry-meta";
import { formatRunError } from "@/ops/job-runs";
import type { JobRunners, RoundResult } from "./types";

/** Ollama 가동 프로브 기억 시간 — 웹 표 새로고침(30초)의 두 배. */
export const OLLAMA_PROBE_TTL_MS = 60_000;

export type JudgeRunnerDeps = {
  /** Ollama 가동 프로브 — 테스트 스텁 자리(실전 ollamaAvailable). */
  available?: () => Promise<boolean>;
  /** 판정 provider — 주입하면 judgeBatch가 프로브를 생략한다(테스트 목). 실전은 미주입(ollamaProvider(JUDGE_MODEL)). */
  provider?: LlmProvider;
  /** 시계(ms) — 프로브 기억 만료 테스트 자리(실전 Date.now). */
  now?: () => number;
};

const STAMP = { provider: "ollama", model: JUDGE_MODEL } as const;

export function createJudgeRunners(deps: JudgeRunnerDeps = {}): JobRunners {
  const available = deps.available ?? (() => ollamaAvailable());
  const now = deps.now ?? (() => Date.now());
  let probe: { at: number; ok: boolean } | null = null;
  const isUp = async (): Promise<boolean> => {
    const t = now();
    if (probe != null && t - probe.at < OLLAMA_PROBE_TTL_MS) return probe.ok;
    const ok = await available();
    probe = { at: t, ok };
    return ok;
  };
  return {
    async hasWork(ctx) {
      const n = await countJudgeCandidates(ctx.db);
      if (n === 0) return 0;
      return (await isUp()) ? n : 0;
    },

    async runRound(ctx): Promise<RoundResult> {
      const limit = ctx.policy.perHour ?? JOB_META.judge.defaults.perHour ?? JUDGE_BATCH_LIMIT;
      try {
        const r = await judgeBatch(ctx.db, limit, deps.provider);
        if (r.skipped) {
          probe = { at: now(), ok: false }; // 배치가 본 사실을 기억에 반영 — 다음 hasWork가 헛회차를 다시 고르지 않게
          ctx.log("judge — Ollama 미가동, 건너뜀");
          return { status: "ok", unitCount: 0, counters: { skipped: 1 }, ...STAMP };
        }
        ctx.log(`judge — 판정 ${r.judged}건: 적용 ${r.applied}·승격 ${r.promoted}·파싱실패 ${r.parseFailed}(대기 ${r.candidates})`);
        // 부분 실패 어휘(§5): 파싱 실패가 섞이면 partial, 판정 전부가 파싱 실패면 failed.
        const status: RoundResult["status"] =
          r.parseFailed === 0 ? "ok" : r.parseFailed < r.judged ? "partial" : "failed";
        return {
          status, unitCount: r.judged,
          counters: { candidates: r.candidates, judged: r.judged, applied: r.applied, promoted: r.promoted, parseFailed: r.parseFailed },
          ...STAMP,
        };
      } catch (e) {
        const error = formatRunError(e);
        ctx.log(`실패 judge: ${error}`);
        return { status: "failed", unitCount: 0, counters: {}, ...STAMP, error };
      }
    },
  };
}
```

- [ ] **Step 7.3: 실행 — 통과 확인(기존 llm-judge·build 포함)**

Run: `npx vitest run tests/jobs/runners/judge.test.ts tests/citations/llm-judge.test.ts tests/citations/build.test.ts`
Expected: PASS — 신규 6 tests + 기존 llm-judge·build 전량(대상 술어 SQL화는 동작 무변 — llmJudged 재판정 제외 테스트 포함).

- [ ] **Step 7.4: 커밋**

```bash
cat > .git/COMMIT_TASK4.txt <<'EOF'
feat(jobs): judge 잡 러너 — judgeBatch(시간당 상한) 회차·Ollama 미가동이면 hasWork 0 (Task 4-7)

- llm-judge: 대상 술어를 JSONB SQL 상수 한 벌로(judgeBatch·countJudgeCandidates 공유) — hasWork는 count 1문장
- Ollama 프로브 60초 기억(웹 상태 표가 렌더마다 hasWork를 부른다)
- 파싱 실패 섞임 partial · 전부 failed · counters 전부 숫자(skipped 1)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git add src/citations/llm-judge.ts src/jobs/runners/judge.ts tests/jobs/runners/judge.test.ts
git commit -F .git/COMMIT_TASK4.txt
```

---

- [ ] **Step 8: 관련 스위트 + 타입 검사(레지스트리 제외 — Task 6 몫)**

Run: `npx vitest run --maxWorkers=4 tests/jobs/runners tests/notes tests/verify tests/curate tests/citations`
Expected: PASS — 신규(common 5 · select-targets-queue 3 · note 6 · enrich 3 · verify 7 · curate 5 · judge 6 = 35) + 기존 notes·verify·curate·citations 전량 무변. `tests/notes/stage-names.test.ts`(구 단계 이름 0건)도 초록. `tests/jobs/registry.test.ts`는 아직 없다(Task 6).

Run: `npx tsc --noEmit`
Expected: 오류 0. `tests/jobs/runners/ctx-fixture.ts`의 `LLM_POLICY`·`jobPolicy`가 Task 1·Task 2 행 형상과 한 칸이라도 어긋나면 여기서 잡힌다 — 그 경우 필드를 Task 1 스키마(`llmPolicy.$inferSelect`)·Task 2 `EffectiveJobPolicy`에 맞춘다(러너 코드는 그 칸을 읽지 않는다).

Run: `npx vitest run --maxWorkers=4`
Expected: 전량 PASS — 기준선 대비 +35(은퇴 테스트 삭제는 Task 10 몫이라 이 태스크에선 감소 없음).

---



---

### Task 5: 공급자 호출 한 벌(llm-call) + 수확 러너

**왜:** 스펙 §1 실측 — 폴백이 답해도 노트·요약의 model이 주 공급자 라벨로 기록되고(provenance 오류), claude effort 어휘가 codex에 그대로 간다. §3 "호출 결과 `{ text, provider, model, effort, fellBack }`"와 §4 공급자별 칸(claude_model/effort·codex_model/effort)을 호출 한 벌(`src/jobs/llm-call.ts`의 `createLlmCaller(deps).forPolicy(...)` — 판정 R6)로 만든다. 결과 형상 `LlmReply`·`CallLlm`은 Task 4 (T4a)가 이미 `src/jobs/runners/types.ts`에 정해 두었다 — 이 태스크는 그 형상을 **구현**만 한다(판정 R28 — 두 벌 금지). 수확은 일요일 한 줄 배치(8스텝 순차·실패는 다음 주)에서 잡 6개(각자 주기·백오프·이력)로 옮기며, 부분 실패는 `partial`로 말한다(§2 표 마지막 줄).

**실행 순서(판정 R29):** Task 4 (T4a: `runners/types.ts`·`common.ts`·LLM 러너) → **이 태스크** → Task 6 (T4b: `src/jobs/registry.ts` `JOB_REGISTRY` 14 배선 + 레지스트리 전수 테스트). 이 태스크 시점엔 `src/jobs/registry.ts`가 **없다** — `@/jobs/registry`를 import하지 않고, 레지스트리 배선·수확 6항목 전수 핀은 Task 6이 `...HARVEST_RUNNERS`로 한다.

**Files:**
- Create: `src/jobs/llm-call.ts` — 구 `scripts/note-run.ts:243` `function callProvider(prompt: string, opts: RunOpts, allowedTools?: readonly string[]): string`의 이사판. 이름은 `createLlmCaller(deps)`(`call`·`forPolicy`)로 바뀐다(R6 — `callProvider` 이름 폐기). 순수 조립 + 명령 실행(`exec`)은 주입. `LlmReply`·`CallLlm`은 `@/jobs/runners/types`에서 `import type`만(자체 선언·재수출 없음)
- Create: `src/jobs/runners/harvest.ts` — 수확 6잡 `hasWork`·`runRound` + deps 조립(구 `src/ops/weekly-steps.ts` 본문 **복사**). 타입은 `@/jobs/runners/types`(`JobCtx`·`RoundResult`·`JobRunners`·`HarvestJobId`)
- Create: `tests/jobs/llm-call.test.ts`, `tests/jobs/harvest-runner.test.ts`
- Modify: `src/ingest/harvest.ts` — `harvestAuthorProfiles` 첫 13줄(대상 수집)을 `authorProfileTargets(db)`로 추출(hasWork와 같은 술어 한 벌)
- **무접촉(의도):**
  - `src/notes/llm-provider.ts`·`tests/notes/llm-provider.test.ts` — 공급자별 허용 어휘 4상수는 **Task 2가 이미 넣었다**(R7 값 `CODEX_EFFORTS = ["minimal","low","medium","high","xhigh"]`, `CODEX_MODELS`는 스키마 상수 재수출). 이 태스크는 소비만 한다(Step 1이 확인).
  - `src/jobs/runners/types.ts`·`src/jobs/runners/common.ts` — Task 4 (T4a) 정본. provenance·집계 헬퍼(`replyLabel`·`replyModel`·`replyEffort`·`trackLlm`·`LlmCounters`)도 거기 한 벌이다 — 이 태스크는 같은 일을 하는 헬퍼를 만들지 않는다(R28).
  - `src/jobs/registry.ts` — 아직 없다. Task 6 (T4b)이 만들고 `HARVEST_RUNNERS`를 펼친다.
  - `scripts/note-run.ts` — 구 `callProvider`·`llmCounters`·`secondaryBuildWarned`·`primaryFailureReason`은 Task 7(데몬)이 삭제하고 `createLlmCaller`로 교체.
  - `src/notes/llm-fallback.ts`·`src/notes/claude-args.ts` — 규칙·바이트 동일 계약 그대로 재사용.
  - `src/notes/llm-limit.ts` — **`LimitError`는 이미 `readonly provider: LlmProvider`·`readonly resetAt: Date | null`을 싣는다**(`llm-limit.ts:27-36`). 새 코드는 필드 추가 없이 그 값이 "실제로 호출한 명령의 공급자"임을 테스트로 핀.
  - `src/ops/weekly-steps.ts`·`src/ops/weekly-handler.ts`·`src/ops/run-weekly.ts`·`scripts/weekly-run.ts` — Task 10이 삭제(그때까지 중복 공존 허용). `src/app/api/harvest/route.ts` — deps import를 `@/jobs/runners/harvest`로 바꾸는 것은 Task 10.
- Delete: 없음

**Interfaces:**
- Consumes:
  - Task 1: `type JobId`(`@/jobs/ids`), `JobRunStatus`에 `"partial"` 포함(`@/db/schema`)
  - Task 2: `type EffectiveJobPolicy`·`type LlmPolicy`(`@/jobs/policy`) — 필드 `provider·fallback·model·effort·intervalDays` / `claudeModel·claudeEffort·codexModel·codexEffort` · 허용 어휘(`@/notes/llm-provider`): `CLAUDE_MODELS = ["sonnet","opus"]` · `CLAUDE_EFFORTS = ["low","medium","high","xhigh","max"]` · `CODEX_MODELS`(스키마 `["gpt-6-astra","gpt-5.6-sol","gpt-5.5"]` 재수출) · `CODEX_EFFORTS = ["minimal","low","medium","high","xhigh"]`(판정 R7·R42 — Task 2와 같은 표 한 벌; 실측 확정은 §7 코디네이터 몫)
  - Task 4 (T4a) `src/jobs/runners/types.ts`(`import type`만): `LlmReply = { text; provider: LlmProvider; model: string | null; effort: string | null; fellBack: boolean }` · `CallLlm = (prompt: string, opts: { allowedTools?: readonly string[] }) => Promise<LlmReply>` · `JobCtx` · `RoundResult` · `JobRunners = { hasWork(ctx); runOne?(ctx); runRound?(ctx) }` · `HarvestJobId = Extract<JobId, "cwc"|"github"|"conferences"|"s2"|"authors"|"rebuild">`
  - 기존: `buildProviderCommand`·`otherProvider`·`type ProviderCommand`(`@/notes/llm-provider`), `runWithFallback`(`@/notes/llm-fallback`), `asLimitError`·`LimitError`(`@/notes/llm-limit`), `formatRunError`(`@/ops/job-runs`), `CODEX_DEFAULT_MODEL`·`type LlmProvider`(`@/db/schema`)
- Produces:
  - `src/jobs/llm-call.ts`:
    - `export type ProviderSlot = { provider: LlmProvider; model: string | null; effort: string | null }` · `export type LlmCallSpec = { primary: ProviderSlot; secondary: ProviderSlot | null }`
    - `slotFor(provider, model, effort): ProviderSlot`(어휘 밖 값은 null로 떨굼, codex 모델 null → `CODEX_DEFAULT_MODEL` = 실제로 넘긴 값)
    - `llmCallSpec(p: Pick<EffectiveJobPolicy,"provider"|"fallback"|"model"|"effort">, llm: Pick<LlmPolicy,"claudeModel"|"claudeEffort"|"codexModel"|"codexEffort">): LlmCallSpec` — 주 칸 = 유효 정책(잡 덮어쓰기 반영), 폴백 칸 = **보조 공급자의 전역 칸**
    - `export type LlmRunEnv = { cwd; isWin; codexExecutable: string | null; env: NodeJS.ProcessEnv; outputFile: () => string }` · `buildSlotCommand(slot, prompt, allowedTools: readonly string[] | undefined, run): ProviderCommand`
    - `export type LlmCallDeps = { exec: (cmd: ProviderCommand) => string; run: LlmRunEnv; log: (msg: string) => void; onLimit: (e: LimitError) => void }` — `onLimit` 시그니처는 판정 R25 정본(필수 칸; 받는 쪽은 `e.provider`·`e.resetAt`을 읽는다)
    - `export type LlmCaller = { call(spec, prompt, allowedTools?: readonly string[]): LlmReply; forPolicy(p, llm): CallLlm }` · `createLlmCaller(deps): LlmCaller`
    - **내지 않는 것(R28):** `LlmReply`·`CallLlm` 선언·재수출, `replyProvenance`, `tallyReply`, `LlmTally` — provenance는 Task 4 (T4a) `replyLabel`·`replyModel`·`replyEffort`, 호출 집계는 `trackLlm`이 러너 counters(`llmClaude`·`llmCodex`·`llmFallbacks`)로 싣는다(R35 — 집계는 러너 counters 한 곳). 소비자(Task 7)는 두 타입을 `@/jobs/runners/types`에서 import한다.
  - `src/ingest/harvest.ts`: `authorProfileTargets(db): Promise<Map<string, string>>`
  - `src/jobs/runners/harvest.ts`: `type HarvestFns` · `REAL_HARVEST_FNS` · `createHarvestRunners(fns?): Record<HarvestJobId, Required<Pick<JobRunners, "hasWork" | "runRound">>>` · `HARVEST_RUNNERS = createHarvestRunners() satisfies Record<HarvestJobId, JobRunners>`(판정 R15·R28 — runOne 없음, 키 순서 cwc·github·conferences·s2·authors·rebuild) · `isTransientHarvestError(msg)` · `partialReason(errors)` · `s2Backlog(db, intervalDays, now?)` · deps 복사본 `s2HarvestDeps`·`s2FillDeps`·`authorHarvestDeps`·`cwcHarvestDeps`·`confHarvestDeps`·`githubHarvestDeps`·`runCwcSync`(Task 10이 `/api/harvest` import를 여기로 옮긴다)
  - **수확 러너 counters 키 표(판정 R36 — 값은 전부 숫자; Task 8 요약 표가 이 키를 그대로 읽는다).** 공통: 스텝 전체 예외 → `{ status: "failed", unitCount: 0, counters: {}, error }` · 일시 실패(429·5xx·네트워크)가 있으면 `status: "partial"` + `error` = `partialReason`(`"일시 실패 N건 — <첫 사유>"`, ≤300자) · 수확 잡은 LLM을 부르지 않으므로 `llm*` 키·`provider`·`model`·`resetAt` 없음.

    | 잡 | counters 키 | unitCount | partial 조건 |
    |---|---|---|---|
    | `cwc` | `done`·`skipped`·`failed`(건수)·`remaining`·`benchmarks`·`links` | `done` | `failed` 중 일시 실패 |
    | `github` | `targets`·`done`·`skipped`·`rateStopped`(0/1) | `done` | `rateStopped = 1`(error `"GitHub 한도 근접(남은 N) — 나머지는 다음 틱"`) |
    | `conferences` | `conferences`·`scanned`(건수)·`deferred`·`matched`·`labeled`·`unlabeled`·`retried`·`errors`(건수) | `scanned + retried` | `errors` 중 일시 실패 |
    | `s2` | `filled`·`done`·`skipped`·`failed`(건수)·`remaining` | `filled + done` | `failed` 중 일시 실패 |
    | `authors` | `updated`·`failed`(가로챈 deps 예외 건수) | `updated` | 가로챈 예외 중 일시 실패 |
    | `rebuild` | `auto`·`pending`·`skippedSameMonth`·`s2Only`·`removedStale`·`tierChanged`·`gradeChanged`·`zeroMentionPairs`·`unrecognizedStyle`(건수) | `1` | 없음(ok 또는 failed) |

**Task 4 (T4a)·Task 7(데몬)에 넘기는 사용 규약(이 태스크가 코드로 만들지는 않음):**
- Task 4 (T4a) 러너는 이미 `ctx.callLlm`(= 이 태스크의 `forPolicy` 산출)을 `trackLlm(ctx)`로 감싸 부르고, provenance는 `replyLabel(reply)`·`replyEffort(reply)`, 도장 모델은 `replyModel(reply)`로 쓴다. `forPolicy`가 돌려주는 `LlmReply`의 provider·model·effort는 **실제로 답한 칸**이라 그 헬퍼들이 폴백 provenance를 바르게 적는다. codex 칸의 `model`은 늘 비-null(slotFor가 `CODEX_DEFAULT_MODEL`로 채움).
- Task 7(데몬): 프로세스당 `createLlmCaller({ exec: execCommand, run: { cwd: process.cwd(), isWin: process.platform === "win32", codexExecutable, env: process.env, outputFile: () => path.join(os.tmpdir(), \`ah-llm-${process.pid}-${Date.now()}.md\`) }, log, onLimit })` 1개. 단위마다 라우팅된 정책(R11 — `routeProvider`가 답한 공급자를 `provider`에 넣은 유효 정책)으로 `caller.forPolicy(policy, llm)`을 `ctx.callLlm`에. `onLimit: (e: LimitError) => void`(R25)는 **폴백이 답해 호출이 성공해도** 주 공급자의 한도를 알린다(→ `pauseProvider(db, e.provider, e.resetAt)`); 호출이 던진 `LimitError`는 러너가 blocked로 돌려준다. LLM 호출 수는 러너 counters가 이미 싣는다 — 데몬이 호출기를 감싸 따로 세어 기록에 더하지 않는다(R35; 이 파일은 집계 헬퍼를 내지 않는다). 구 `callProvider`·`llmCounters`·`secondaryBuildWarned`·`primaryFailureReason` 삭제(`execCommand`·`quoteForShell`·`resolveCodexExecutable` 배선은 note-run.ts에 남김). 수확 `hasWork`는 주기 도래 후에만 부른다(R8 — authors는 `topAuthors`가 표 6개를 전량 로드).

---

- [ ] **Step 1: 선행 확인 — Task 2·Task 4 (T4a)가 만든 자리**

Run:
```bash
cd /c/Claude/Ah && grep -nE "export const (CLAUDE_MODELS|CLAUDE_EFFORTS|CODEX_EFFORTS) |export \{ CODEX_MODELS" src/notes/llm-provider.ts; grep -nE "export type (LlmReply|CallLlm|JobCtx|RoundResult|JobRunners|HarvestJobId)\b" src/jobs/runners/types.ts; grep -n "allowedTools?: readonly string\[\]" src/jobs/runners/types.ts; ls src/jobs/registry.ts 2>&1
```
Expected:
- 첫 grep 4줄(`CLAUDE_MODELS`·`CLAUDE_EFFORTS`·`CODEX_EFFORTS`·`export { CODEX_MODELS }`), `CODEX_EFFORTS` 줄에 `"minimal"`이 보인다(R7).
- 둘째 grep 6줄, 셋째 grep 1줄(`CallLlm`의 readonly 칸).
- 넷째는 `No such file or directory`(Task 6 전 — 정상. 있어도 이 태스크는 건드리지 않는다).

첫째~셋째 grep 중 하나라도 모자라면 **BLOCKED**(Task 2 또는 Task 4 (T4a) 미완) — 이 태스크가 상수·타입을 대신 만들지 않는다(두 벌 금지, R28).

- [ ] **Step 2: llm-call 실패 테스트**

Create `tests/jobs/llm-call.test.ts`:
```ts
/**
 * 공급자 호출 한 벌(실행 구조 리뉴얼 §3·§4 · Task 5) — 조립·폴백·기록값을 exec 주입으로 핀한다.
 * 실 CLI는 구독을 소모해 부를 수 없다: exec 목이 명령(label·args)을 받아 문자열을 돌려주거나 던진다.
 * 핵심 계약 셋: ① 주 칸 = 유효 정책, 폴백 칸 = 보조 공급자의 전역 칸 ② 답의 provider·model·effort =
 * **실제로 답한** 명령의 값(§1 provenance 결함) ③ 한도는 공급자를 실어 올라오고, 폴백이 답해도 관찰된다.
 * 결과 형상(LlmReply·CallLlm)은 Task 4 (T4a) runners/types.ts 한 벌이다 — 여기서는 그 형상을 구현하는지만 본다.
 */
import { describe, it, expect } from "vitest";
import {
  llmCallSpec, slotFor, buildSlotCommand, createLlmCaller,
  type LlmCallSpec, type LlmRunEnv, type ProviderSlot,
} from "@/jobs/llm-call";
import type { CallLlm, LlmReply } from "@/jobs/runners/types";
import { LimitError } from "@/notes/llm-limit";
import type { ProviderCommand } from "@/notes/llm-provider";
import type { EffectiveJobPolicy } from "@/jobs/policy";

const RUN: LlmRunEnv = {
  cwd: "C:\\Claude\\Ah", isWin: true, codexExecutable: "C:\\x\\codex.exe",
  env: { USERPROFILE: "C:\\Users\\u" } as unknown as NodeJS.ProcessEnv, outputFile: () => "C:\\tmp\\out.md",
};
const LLM = { claudeModel: "opus", claudeEffort: "max", codexModel: "gpt-5.5", codexEffort: "medium" };
const NULL_LLM = { claudeModel: null, claudeEffort: null, codexModel: null, codexEffort: null };
function pol(over: Partial<EffectiveJobPolicy> = {}): EffectiveJobPolicy {
  return {
    jobId: "note", enabled: true, perHour: 20, intervalDays: null,
    provider: "claude", fallback: true, model: "sonnet", effort: "high", manualRequestedAt: null, ...over,
  };
}

describe("llm-call/llmCallSpec — 주 칸은 유효 정책, 폴백 칸은 보조 공급자의 전역 칸", () => {
  const cases: [string, Partial<EffectiveJobPolicy>, LlmCallSpec][] = [
    ["claude 주 + 폴백 codex(전역 codex 칸)", {},
      { primary: { provider: "claude", model: "sonnet", effort: "high" }, secondary: { provider: "codex", model: "gpt-5.5", effort: "medium" } }],
    ["codex 주 + 폴백 claude(전역 claude 칸 — 잡 덮어쓰기는 주 칸에만)", { provider: "codex", model: "gpt-5.6-sol", effort: "low" },
      { primary: { provider: "codex", model: "gpt-5.6-sol", effort: "low" }, secondary: { provider: "claude", model: "opus", effort: "max" } }],
    ["폴백 꺼짐 → 보조 없음", { fallback: false },
      { primary: { provider: "claude", model: "sonnet", effort: "high" }, secondary: null }],
    ["codex 모델 null → 실제로 넘기는 기본 모델", { provider: "codex", model: null, effort: null, fallback: false },
      { primary: { provider: "codex", model: "gpt-6-astra", effort: null }, secondary: null }],
    ["claude null·null → 플래그 미전달", { model: null, effort: null, fallback: false },
      { primary: { provider: "claude", model: null, effort: null }, secondary: null }],
    ["어휘 밖 값은 떨군다(claude 어휘가 codex로 새지 않는다)", { provider: "codex", model: "sonnet", effort: "max", fallback: false },
      { primary: { provider: "codex", model: "gpt-6-astra", effort: null }, secondary: null }],
  ];
  it.each(cases)("%s", (_name, over, spec) => {
    expect(llmCallSpec(pol(over), LLM)).toEqual(spec);
  });
  it("전역 칸이 비어 있으면 폴백 칸도 비어 있다(claude = CLI 기본, codex = 기본 모델)", () => {
    expect(llmCallSpec(pol({ provider: "codex", model: null }), NULL_LLM).secondary).toEqual({ provider: "claude", model: null, effort: null });
    expect(llmCallSpec(pol(), NULL_LLM).secondary).toEqual({ provider: "codex", model: "gpt-6-astra", effort: null });
  });
  it("slotFor — claude 모델에 codex 이름이 오면 null", () => {
    expect(slotFor("claude", "gpt-5.5", "xhigh")).toEqual({ provider: "claude", model: null, effort: "xhigh" });
  });
  it("slotFor — codex effort는 Task 2 표(R7): minimal은 통과, claude 전용 max는 떨군다", () => {
    expect(slotFor("codex", "gpt-5.5", "minimal")).toEqual({ provider: "codex", model: "gpt-5.5", effort: "minimal" });
    expect(slotFor("codex", "gpt-5.5", "max").effort).toBeNull();
    // claude 쪽에 minimal은 없다 — 공급자별 표가 섞이지 않는다.
    expect(slotFor("claude", "sonnet", "minimal").effort).toBeNull();
  });
});

describe("llm-call/buildSlotCommand — 공급자 × 모델 × effort 인자", () => {
  it.each<[ProviderSlot, string[] | undefined, string[]]>([
    [{ provider: "claude", model: "sonnet", effort: "high" }, undefined, ["-p", "--output-format", "json", "--model", "sonnet", "--effort", "high"]],
    [{ provider: "claude", model: null, effort: null }, undefined, ["-p", "--output-format", "json"]],
    [{ provider: "claude", model: "opus", effort: null }, ["WebSearch"], ["-p", "--output-format", "json", "--model", "opus", "--allowedTools", "WebSearch"]],
  ])("claude %j tools=%j", (slot, tools, args) => {
    expect(buildSlotCommand(slot, "P", tools, RUN).args).toEqual(args);
  });
  it("codex: -m <모델> · effort 있을 때만 -c model_reasoning_effort=\"<e>\" · WebSearch → --search", () => {
    const a = buildSlotCommand({ provider: "codex", model: "gpt-5.5", effort: "high" }, "P", undefined, RUN).args;
    expect(a[a.indexOf("-m") + 1]).toBe("gpt-5.5");
    expect(a[a.indexOf("-c") + 1]).toBe('model_reasoning_effort="high"');
    const b = buildSlotCommand({ provider: "codex", model: "gpt-6-astra", effort: null }, "P", undefined, RUN).args;
    expect(b[b.indexOf("-m") + 1]).toBe("gpt-6-astra");
    expect(b).not.toContain("-c");
    expect(buildSlotCommand({ provider: "codex", model: "gpt-6-astra", effort: null }, "P", ["WebSearch"], RUN).args).toContain("--search");
  });
  it("칸이 섞이지 않는다 — claude 칸은 -m이 없고, codex 칸은 --model이 없다", () => {
    expect(buildSlotCommand({ provider: "claude", model: "sonnet", effort: null }, "P", undefined, RUN).args).not.toContain("-m");
    expect(buildSlotCommand({ provider: "codex", model: "gpt-5.5", effort: null }, "P", undefined, RUN).args).not.toContain("--model");
  });
});

function harness(execImpl: (cmd: ProviderCommand) => string, run: LlmRunEnv = RUN) {
  const logs: string[] = [];
  const limits: LimitError[] = [];
  const calls: string[] = [];
  const caller = createLlmCaller({
    exec: (cmd) => { calls.push(cmd.label); return execImpl(cmd); },
    run, log: (m) => logs.push(m), onLimit: (e) => limits.push(e),
  });
  return { caller, logs, limits, calls };
}
const SPEC = llmCallSpec(pol(), LLM); // claude:sonnet/high → 폴백 codex:gpt-5.5/medium

describe("llm-call/createLlmCaller.call — 답의 provider·model·effort는 실제로 답한 명령의 값", () => {
  it("주 성공 → 주 칸 그대로, 보조는 부르지 않는다", () => {
    const h = harness(() => "A");
    expect(h.caller.call(SPEC, "P")).toEqual({ text: "A", provider: "claude", model: "sonnet", effort: "high", fellBack: false });
    expect(h.calls).toEqual(["claude:sonnet"]);
    expect(h.logs).toEqual([]);
  });
  it("주 throw → 보조 응답 → 보조 칸으로 기록(§1 provenance 결함의 핀) + 폴백 로그에 stderr 사유", () => {
    const h = harness((cmd) => {
      if (cmd.provider === "claude") throw Object.assign(new Error("Command failed"), { stderr: "auth expired\nline2" });
      return "B";
    });
    expect(h.caller.call(SPEC, "P")).toEqual({ text: "B", provider: "codex", model: "gpt-5.5", effort: "medium", fellBack: true });
    expect(h.calls).toEqual(["claude:sonnet", "codex:gpt-5.5"]);
    expect(h.logs[0]).toContain("폴백: claude:sonnet 실패(auth expired | line2) → codex:gpt-5.5 응답");
  });
  it("주 빈 응답도 폴백 사유 — 로그 사유는 '빈 응답'", () => {
    const h = harness((cmd) => (cmd.provider === "claude" ? "  " : "B"));
    expect(h.caller.call(SPEC, "P").provider).toBe("codex");
    expect(h.logs[0]).toContain("실패(빈 응답)");
  });
  it("주 한도 → 보조 응답: 호출은 성공하지만 onLimit이 주 공급자 한도를 알린다(정지 기록용 — R25)", () => {
    const h = harness((cmd) => {
      if (cmd.provider === "claude") throw new LimitError("claude", null, "usage limit");
      return "B";
    });
    const r = h.caller.call(SPEC, "P");
    expect([r.provider, r.fellBack]).toEqual(["codex", true]);
    expect(h.limits.map((e) => [e.provider, e.resetAt])).toEqual([["claude", null]]);
    expect(h.logs[0]).toContain("한도(claude · 재설정 미상)");
  });
  it("둘 다 한도 → 보조의 LimitError(provider=codex)가 올라오고 onLimit은 두 공급자 모두", () => {
    const h = harness((cmd) => { throw new LimitError(cmd.provider, null, "rate limit"); });
    let thrown: unknown;
    try { h.caller.call(SPEC, "P"); } catch (e) { thrown = e; }
    expect(thrown).toBeInstanceOf(LimitError);
    expect((thrown as LimitError).provider).toBe("codex");
    expect(h.limits.map((e) => e.provider)).toEqual(["claude", "codex"]);
  });
  it("폴백 꺼짐 + 한도 → 주의 LimitError(provider=claude) 그대로, 호출 1회 · onLimit도 resetAt을 싣는다", () => {
    const h = harness(() => { throw new LimitError("claude", new Date("2026-09-23T10:00:00Z"), "usage limit"); });
    let thrown: unknown;
    try { h.caller.call(llmCallSpec(pol({ fallback: false }), LLM), "P"); } catch (e) { thrown = e; }
    expect((thrown as LimitError).provider).toBe("claude");
    expect((thrown as LimitError).resetAt?.toISOString()).toBe("2026-09-23T10:00:00.000Z");
    expect(h.limits.map((e) => e.resetAt?.toISOString())).toEqual(["2026-09-23T10:00:00.000Z"]);
    expect(h.calls).toHaveLength(1);
  });
  it("보조 조립 불가(codex 미설치)는 주 공급자만으로 진행 — 경고는 caller당 1회", () => {
    const h = harness(() => "A", { ...RUN, codexExecutable: null });
    h.caller.call(SPEC, "P");
    const r = h.caller.call(SPEC, "Q");
    expect(r).toEqual({ text: "A", provider: "claude", model: "sonnet", effort: "high", fellBack: false });
    expect(h.logs.filter((l) => l.includes("폴백 공급자 조립 불가(codex)"))).toHaveLength(1);
  });
});

describe("llm-call/forPolicy — 잡 정책을 닫은 CallLlm(Task 4 (T4a) runners/types 형상)", () => {
  it("allowedTools(readonly)를 통과시키고 LlmReply를 돌려준다", async () => {
    const seen: string[][] = [];
    const h = harness((cmd) => { seen.push(cmd.args); return "C"; });
    // 타입 핀: forPolicy의 반환은 runners/types의 CallLlm 자리에 그대로 들어간다(readonly allowedTools).
    const callLlm: CallLlm = h.caller.forPolicy(pol({ provider: "codex", model: null, effort: "low", fallback: false }), LLM);
    const tools: readonly string[] = ["WebSearch"];
    const r: LlmReply = await callLlm("P", { allowedTools: tools });
    expect(r).toEqual({ text: "C", provider: "codex", model: "gpt-6-astra", effort: "low", fellBack: false });
    expect(seen[0]).toContain("--search");
  });
});
```

- [ ] **Step 3: 실행 — 실패 확인**

Run: `npx vitest run tests/jobs/llm-call.test.ts --maxWorkers=4`
Expected: FAIL — `@/jobs/llm-call` 모듈 해석 실패(`Failed to resolve import "@/jobs/llm-call"` / `Cannot find module`).

- [ ] **Step 4: 최소 구현 — `src/jobs/llm-call.ts`**

```ts
/**
 * 공급자 호출 한 벌(실행 구조 리뉴얼 §3·§4 · Task 5) — 데몬 스크립트에 살던 callProvider의 이사판.
 * 이름은 createLlmCaller(deps).forPolicy(...)다(판정 R6 — callProvider 이름 폐기).
 *
 * 왜 옮기나: 스크립트 안의 호출은 테스트가 못 닿는다. 그 사이에 결함 둘이 숨어 있었다(§1 실측) —
 * ① 폴백이 답해도 노트·요약의 model이 **주 공급자 라벨**로 기록됐다(누가 썼는지 거짓말).
 * ② effort 칸이 공용이라 claude 어휘("max")가 codex `model_reasoning_effort`로 그대로 갔다.
 * 그래서 호출 결과를 문자열이 아니라 LlmReply {text, provider, model, effort, fellBack}로 돌려주고,
 * 칸은 공급자별(ProviderSlot)로 조립한다: 주 칸 = 잡의 유효 정책, 폴백 칸 = 보조 공급자의 **전역** 칸.
 *
 * 형상의 정본은 여기가 아니다: LlmReply·CallLlm은 Task 4 (T4a) runners/types.ts 한 벌이고(판정 R28),
 * provenance 라벨(replyLabel·replyEffort)·호출 집계(trackLlm)도 runners/common.ts 한 벌이다 — 이 파일은
 * 그 형상을 **구현**만 한다. 두 벌이면 readonly 칸 하나로 타입이 갈라지고 집계가 두 번 더해진다.
 *
 * 순수 조립 + 실행 주입: 명령 1회 실행(execFileSync·임시 파일·한도 판정 입구)은 데몬이 exec로 넘긴다.
 * 폴백 규칙은 llm-fallback.ts, 인자 조립은 llm-provider.ts/claude-args.ts 그대로다(바이트 동일 계약 유지).
 * 허용 어휘 표(CLAUDE_MODELS·CLAUDE_EFFORTS·CODEX_MODELS·CODEX_EFFORTS)는 Task 2가 llm-provider.ts에 둔 한 벌.
 */
import { CODEX_DEFAULT_MODEL, type LlmProvider } from "@/db/schema";
import {
  buildProviderCommand, otherProvider, CLAUDE_MODELS, CLAUDE_EFFORTS, CODEX_MODELS, CODEX_EFFORTS,
  type ProviderCommand,
} from "@/notes/llm-provider";
import { runWithFallback } from "@/notes/llm-fallback";
import { asLimitError, type LimitError } from "@/notes/llm-limit";
import { formatRunError } from "@/ops/job-runs";
import type { EffectiveJobPolicy, LlmPolicy } from "@/jobs/policy";
import type { CallLlm, LlmReply } from "@/jobs/runners/types";

/** 한 공급자에게 넘길 칸. 값은 이미 그 공급자의 어휘 안에 있다(slotFor가 보증). */
export type ProviderSlot = { provider: LlmProvider; model: string | null; effort: string | null };
export type LlmCallSpec = { primary: ProviderSlot; secondary: ProviderSlot | null };

function inVocab(v: string | null, vocab: readonly string[]): string | null {
  return v != null && vocab.includes(v) ? v : null;
}

/** 공급자별 칸 조립. 어휘 밖 값은 **떨군다**(null = 플래그 미전달) — 정책 검증(Task 2 validate*)이 1차
 *  관문이고(허용 밖 값은 저장 거부 — R7) 여기는 2차 방어다: 저장 경로 밖에서 들어온 값 하나가 그 공급자의
 *  **모든** 호출을 CLI 인자 오류로 죽이는 것보다 CLI 기본으로 답하고 기록(reply.effort=null)이 그 사실을
 *  말하는 편이 낫다. codex 모델 null → CODEX_DEFAULT_MODEL: buildProviderCommand가 어차피 그 값을 -m으로
 *  넘긴다 — 기록도 "실제로 넘긴 값"이어야 한다. */
export function slotFor(provider: LlmProvider, model: string | null, effort: string | null): ProviderSlot {
  if (provider === "claude") {
    return { provider, model: inVocab(model, CLAUDE_MODELS), effort: inVocab(effort, CLAUDE_EFFORTS) };
  }
  return { provider, model: inVocab(model, CODEX_MODELS) ?? CODEX_DEFAULT_MODEL, effort: inVocab(effort, CODEX_EFFORTS) };
}

/** 잡의 유효 정책 + 전역 정책 → 주/폴백 칸. 잡 덮어쓰기(model·effort)는 주 칸에만 먹는다 —
 *  덮어쓰기는 "이 잡의 공급자"에 대한 선택이지 보조 공급자에 대한 선택이 아니다(§4 J3). */
export function llmCallSpec(
  p: Pick<EffectiveJobPolicy, "provider" | "fallback" | "model" | "effort">,
  llm: Pick<LlmPolicy, "claudeModel" | "claudeEffort" | "codexModel" | "codexEffort">,
): LlmCallSpec {
  const primary = slotFor(p.provider, p.model, p.effort);
  if (!p.fallback) return { primary, secondary: null };
  const other = otherProvider(p.provider);
  const secondary = other === "claude"
    ? slotFor("claude", llm.claudeModel, llm.claudeEffort)
    : slotFor("codex", llm.codexModel, llm.codexEffort);
  return { primary, secondary };
}

/** 실행 환경(데몬이 채운다). outputFile은 명령마다 새 경로(codex -o 임시 파일). */
export type LlmRunEnv = {
  cwd: string; isWin: boolean; codexExecutable: string | null; env: NodeJS.ProcessEnv; outputFile: () => string;
};

/** 칸 하나 → 명령. buildProviderCommand의 model(claude 전용)·codexModel(codex 전용) 두 칸에 공급자별로
 *  나눠 넣는다 — 한 칸 값이 다른 CLI로 새지 않는다. */
export function buildSlotCommand(
  slot: ProviderSlot, prompt: string, allowedTools: readonly string[] | undefined, run: LlmRunEnv,
): ProviderCommand {
  return buildProviderCommand(slot.provider, prompt, {
    model: slot.provider === "claude" ? slot.model : null,
    codexModel: slot.provider === "codex" ? slot.model : null,
    effort: slot.effort, allowedTools, cwd: run.cwd, outputFile: run.outputFile(),
    isWin: run.isWin, codexExecutable: run.codexExecutable, env: run.env,
  });
}

export type LlmCallDeps = {
  /** 명령 1회 실행 — 텍스트 반환, 실패는 throw(한도면 LimitError, provider = cmd.provider). */
  exec: (cmd: ProviderCommand) => string;
  run: LlmRunEnv;
  log: (msg: string) => void;
  /** 관찰한 한도 전부(판정 R25 — 시그니처 정본). **폴백이 답해 호출이 성공해도** 주 공급자의 한도는
   *  여기로 온다 — 안 그러면 다음 호출도 막힌 주 공급자를 먼저 두드린다. 호출이 던지는 LimitError
   *  (러너의 blocked 판정)와는 별개 통로. 받는 쪽은 e.provider·e.resetAt(null = 재설정 미상)을 읽는다. */
  onLimit: (e: LimitError) => void;
};

/** 폴백 로그에 실을 주 공급자 실패 사유 — stderr 우선, **뒤** 300자, 한 줄(구 러너 규칙 그대로:
 *  codex는 결정적 `Error:` 줄 앞에 배너를 찍고, execFileSync message는 긴 명령줄로 300자를 채운다). */
function primaryFailureReason(e: unknown): string {
  const stderr = (e as { stderr?: unknown } | null)?.stderr;
  const detail = stderr == null ? "" : String(stderr).trim().replace(/\s*\r?\n\s*/g, " | ");
  return detail !== "" ? detail.slice(-300) : formatRunError(e);
}

export type LlmCaller = {
  call(spec: LlmCallSpec, prompt: string, allowedTools?: readonly string[]): LlmReply;
  forPolicy(
    p: Pick<EffectiveJobPolicy, "provider" | "fallback" | "model" | "effort">,
    llm: Pick<LlmPolicy, "claudeModel" | "claudeEffort" | "codexModel" | "codexEffort">,
  ): CallLlm;
};

/** 프로세스당 1개. 상태는 "보조 조립 불가 경고 1회" 빗장뿐이다(원인이 환경 사실이라 호출마다 같은 줄). */
export function createLlmCaller(deps: LlmCallDeps): LlmCaller {
  let secondaryBuildWarned = false;

  function call(spec: LlmCallSpec, prompt: string, allowedTools?: readonly string[]): LlmReply {
    const primary = buildSlotCommand(spec.primary, prompt, allowedTools, deps.run);
    let secondary: ProviderCommand | null = null;
    if (spec.secondary) {
      // 보조 조립 실패(codex CLI 미설치 등)는 이 호출을 죽일 사유가 아니다 — 주 공급자만으로 간다.
      try { secondary = buildSlotCommand(spec.secondary, prompt, allowedTools, deps.run); }
      catch (e) {
        if (!secondaryBuildWarned) {
          secondaryBuildWarned = true;
          deps.log(`폴백 공급자 조립 불가(${spec.secondary.provider}): ${formatRunError(e)} — 주 공급자만(1회만 알림)`);
        }
      }
    }
    // 폴백 로그에 "주가 왜 죽었나"를 싣기 위한 관찰. 판정은 runWithFallback·llm-limit에 두고 여기는 적기만 한다.
    let primaryFailure: string | null = null;
    const exec = (cmd: ProviderCommand): string => {
      try {
        const out = deps.exec(cmd);
        if (cmd === primary && out.trim() === "") primaryFailure = "빈 응답";
        return out;
      } catch (e) {
        const limit = asLimitError(e);
        if (limit) deps.onLimit(limit);
        if (cmd === primary) {
          primaryFailure = limit
            ? `한도(${limit.provider}${limit.resetAt ? ` · 재설정 ${limit.resetAt.toISOString()}` : " · 재설정 미상"})`
            : primaryFailureReason(e);
        }
        throw e;
      }
    };
    const r = runWithFallback(primary, secondary, exec);
    // 어느 칸이 답했는지는 명령 동일성으로 안다(라벨 문자열을 파싱하지 않는다).
    const slot = r.used === primary || spec.secondary == null ? spec.primary : spec.secondary;
    if (r.fellBack) {
      // "성공"이 아니라 "응답" — 보조의 빈 문자열도 그대로 반환하는 계약(llm-fallback §5).
      deps.log(`폴백: ${primary.label} 실패(${primaryFailure ?? "사유 미상"}) → ${r.used.label} 응답`);
    }
    return { text: r.text, provider: slot.provider, model: slot.model, effort: slot.effort, fellBack: r.fellBack };
  }

  return {
    call,
    forPolicy(p, llm) {
      const spec = llmCallSpec(p, llm);
      return async (prompt, opts) => call(spec, prompt, opts.allowedTools);
    },
  };
}
```

- [ ] **Step 5: 실행 — 통과 확인**

Run: `npx vitest run tests/jobs/llm-call.test.ts tests/notes/llm-provider.test.ts tests/notes/llm-fallback.test.ts tests/notes/llm-limit.test.ts tests/notes/claude-args.test.ts tests/jobs/runners/common.test.ts --maxWorkers=4`
Expected: PASS(llm-call 신규 전부 + 기존 5파일 무변 — `common.test.ts`는 Task 4 (T4a)의 replyLabel·trackLlm 핀으로, 이 태스크가 그 헬퍼를 건드리지 않았다는 확인).

- [ ] **Step 6: 커밋**

```bash
cd /c/Claude/Ah && git add src/jobs/llm-call.ts tests/jobs/llm-call.test.ts && cat > .git/T5A_MSG.txt <<'EOF'
feat(jobs): 공급자 호출 한 벌 llm-call — 실제 답한 공급자·모델·effort·공급자별 칸 조립

- 데몬 스크립트의 callProvider를 src/jobs/llm-call.ts의 createLlmCaller(deps).forPolicy로 이사
  (순수 조립 + exec 주입). 주 칸 = 잡 유효 정책, 폴백 칸 = 보조 공급자의 전역 칸.
  claude --model/--effort · codex -m/-c model_reasoning_effort
- 답의 provider·model·effort는 실제로 답한 명령의 값(폴백 provenance 결함 수리)
- 결과 형상 LlmReply·CallLlm은 runners/types.ts 한 벌을 구현만 한다(자체 선언·집계 헬퍼 없음)
- 허용 어휘는 llm-provider.ts 한 벌(Task 2) — 어휘 밖 값은 2차 방어로 떨군다(codex effort에 max 없음)
- onLimit(e: LimitError): 폴백이 답해도 주 공급자 한도를 알린다(정지 기록용) · LimitError.provider 핀
- 데몬 스크립트의 구 callProvider는 Task 7이 교체(이 커밋은 무접촉)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .git/T5A_MSG.txt && rm .git/T5A_MSG.txt
```

- [ ] **Step 7: 수확 러너 실패 테스트**

Create `tests/jobs/harvest-runner.test.ts`:
```ts
/**
 * 수확 잡 6종 러너(실행 구조 리뉴얼 §2 · Task 5) — 외부 API는 HarvestFns 목으로 막고 판정만 본다.
 * ok/partial/failed: 격리된 실패 중 **일시적인 것**(429·5xx·네트워크)만 partial(백오프 없이 다음 틱),
 * 결정적 실패는 counters.failed로만 남기고 ok, 스텝 전체가 던지면 failed(runRound는 던지지 않는다).
 * hasWork: cwc·github·conferences·rebuild는 1(주기만), s2 = 폴백 논문 + 낡은 논문 수, authors = 대상 수(PGlite).
 * counters 키는 판정 R36 표(Task 8 요약이 그대로 읽는다) — ok 케이스가 잡마다 키 전부를 toEqual로 핀한다.
 * 레지스트리(src/jobs/registry.ts)는 이 태스크 시점에 없다 — 배선 핀은 Task 6 registry.test ④ 몫(R29).
 */
import { describe, it, expect, vi } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, authors, paperAuthors } from "@/db/schema";
import type { Db } from "@/db/client";
import {
  createHarvestRunners, HARVEST_RUNNERS, isTransientHarvestError, partialReason,
  type HarvestFns,
} from "@/jobs/runners/harvest";
import { authorProfileTargets, type AuthorHarvestDeps } from "@/ingest/harvest";
import type { HarvestJobId, JobCtx, JobRunners } from "@/jobs/runners/types";
import type { EffectiveJobPolicy } from "@/jobs/policy";

const POLICY: EffectiveJobPolicy = {
  jobId: "s2", enabled: true, perHour: null, intervalDays: 7,
  provider: "claude", fallback: true, model: null, effort: null, manualRequestedAt: null,
};
function ctxOf(db: unknown, over: Partial<EffectiveJobPolicy> = {}): JobCtx {
  return { db, policy: { ...POLICY, ...over }, log: () => {}, shouldStop: () => false, manual: false } as unknown as JobCtx;
}
const NODB = {} as Db;
const DAY = 86_400_000;

function fns(over: Partial<HarvestFns> = {}): HarvestFns {
  return {
    cwcBatch: vi.fn(async () => ({ done: 3, skipped: 0, failed: [], remaining: 5 })),
    seedBenchmarks: vi.fn(async () => ({ benchmarks: 1, links: 2 })),
    github: vi.fn(async () => ({ targets: 10, done: 10, skipped: 0, rateStopped: false, rateRemaining: 40 })),
    conferences: vi.fn(async () => ({ conferences: 4, scanned: ["iclr-2026"], deferred: 0, matched: 7, labeled: 5, unlabeled: 2, retried: 1, errors: [] })),
    s2Fill: vi.fn(async () => 2),
    s2Batch: vi.fn(async () => ({ done: 8, skipped: 0, failed: [], remaining: 0 })),
    seedAliases: vi.fn(async () => ({})),
    authorDeps: { details: vi.fn(async () => null), papers: vi.fn(async () => ({ items: [], truncated: false })) },
    authors: vi.fn(async () => 4),
    rebuild: vi.fn(async () => ({
      auto: 10, pending: 2, skippedSameMonth: 0, s2Only: 1, removedStale: 0,
      tierChanged: 0, gradeChanged: 0, zeroMentionPairs: 3, unrecognizedStyle: ["x"],
    })),
    ...over,
  };
}

describe("harvest runRound — 전부 성공이면 ok", () => {
  it("6잡 모두 ok · 카운터·단위 수는 현행 리포트에서(counters 키 표 R36 — 값은 전부 숫자)", async () => {
    const f = fns();
    const r = createHarvestRunners(f);
    const ctx = ctxOf(NODB);
    expect(await r.cwc.runRound(ctx)).toEqual({ status: "ok", unitCount: 3, counters: { done: 3, skipped: 0, failed: 0, remaining: 5, benchmarks: 1, links: 2 } });
    expect(await r.github.runRound(ctx)).toEqual({ status: "ok", unitCount: 10, counters: { targets: 10, done: 10, skipped: 0, rateStopped: 0 } });
    expect(await r.conferences.runRound(ctx)).toEqual({
      status: "ok", unitCount: 2,
      counters: { conferences: 4, scanned: 1, deferred: 0, matched: 7, labeled: 5, unlabeled: 2, retried: 1, errors: 0 },
    });
    expect(await r.s2.runRound(ctx)).toEqual({ status: "ok", unitCount: 10, counters: { filled: 2, done: 8, skipped: 0, failed: 0, remaining: 0 } });
    expect(await r.authors.runRound(ctx)).toEqual({ status: "ok", unitCount: 4, counters: { updated: 4, failed: 0 } });
    expect(await r.rebuild.runRound(ctx)).toEqual({
      status: "ok", unitCount: 1,
      counters: {
        auto: 10, pending: 2, skippedSameMonth: 0, s2Only: 1, removedStale: 0,
        tierChanged: 0, gradeChanged: 0, zeroMentionPairs: 3, unrecognizedStyle: 1,
      },
    });
  });
  it("순서 의존은 잡 안에서 유지 — cwc는 수확 뒤 벤치마크 시드, s2는 폴백 채움 → 재수확 → 기관 별칭", async () => {
    const f = fns();
    const r = createHarvestRunners(f);
    await r.cwc.runRound(ctxOf(NODB));
    await r.s2.runRound(ctxOf(NODB));
    const order = (fn: unknown) => vi.mocked(fn as () => unknown).mock.invocationCallOrder[0];
    expect(order(f.cwcBatch)).toBeLessThan(order(f.seedBenchmarks));
    expect(order(f.s2Fill)).toBeLessThan(order(f.s2Batch));
    expect(order(f.s2Batch)).toBeLessThan(order(f.seedAliases));
  });
});

describe("harvest runRound — 부분 실패는 partial(일시적인 것만)", () => {
  it("s2 429 → partial + 사유", async () => {
    const r = createHarvestRunners(fns({ s2Batch: vi.fn(async () => ({ done: 7, skipped: 0, failed: [{ id: "p1", error: "Error: Semantic Scholar 429: slow down" }], remaining: 0 })) }));
    const out = await r.s2.runRound(ctxOf(NODB));
    expect(out.status).toBe("partial");
    expect(out.error).toContain("일시 실패 1건");
    expect(out.error).toContain("429");
    expect(out.counters.failed).toBe(1);
  });
  it("s2 결정적 실패(no s2Id)는 ok — 매 틱 같은 실패로 외부 API를 두드리지 않는다", async () => {
    const r = createHarvestRunners(fns({ s2Batch: vi.fn(async () => ({ done: 7, skipped: 0, failed: [{ id: "p1", error: "Error: no s2Id" }], remaining: 0 })) }));
    const out = await r.s2.runRound(ctxOf(NODB));
    expect([out.status, out.counters.failed, out.error]).toEqual(["ok", 1, undefined]);
  });
  it("cwc 네트워크(fetch failed) → partial", async () => {
    const r = createHarvestRunners(fns({ cwcBatch: vi.fn(async () => ({ done: 2, skipped: 0, failed: [{ id: "p", error: "TypeError: fetch failed" }], remaining: 1 })) }));
    expect((await r.cwc.runRound(ctxOf(NODB))).status).toBe("partial");
  });
  it("conferences 5xx → partial", async () => {
    const r = createHarvestRunners(fns({ conferences: vi.fn(async () => ({ conferences: 4, scanned: [], deferred: 0, matched: 0, labeled: 0, unlabeled: 0, retried: 0, errors: ["iclr-2026 sha: Error: HF 503 unavailable"] })) }));
    const out = await r.conferences.runRound(ctxOf(NODB));
    expect([out.status, out.counters.errors]).toEqual(["partial", 1]);
  });
  it("github 한도 근접 중단(rateStopped) → partial", async () => {
    const r = createHarvestRunners(fns({ github: vi.fn(async () => ({ targets: 105, done: 45, skipped: 0, rateStopped: true, rateRemaining: 4 })) }));
    const out = await r.github.runRound(ctxOf(NODB));
    expect([out.status, out.counters.rateStopped]).toEqual(["partial", 1]);
    expect(out.error).toContain("GitHub 한도");
  });
  it("authors — deps 예외를 가로채 센다: 429는 partial, 그 밖은 ok(failed 카운트만)", async () => {
    const throwing = (msg: string) => fns({
      authorDeps: { details: vi.fn(async () => { throw new Error(msg); }), papers: vi.fn(async () => ({ items: [], truncated: false })) },
      // 실물 harvestAuthorProfiles처럼 개별 실패를 삼키는 목 — 러너가 deps 감싸기로 실패를 봐야 한다.
      authors: vi.fn(async (_db: Db, deps: AuthorHarvestDeps) => { await deps.details("s2-a").catch(() => null); return 0; }),
    });
    const a = await createHarvestRunners(throwing("Semantic Scholar 429: x")).authors.runRound(ctxOf(NODB));
    expect([a.status, a.counters]).toEqual(["partial", { updated: 0, failed: 1 }]);
    const b = await createHarvestRunners(throwing("bad json")).authors.runRound(ctxOf(NODB));
    expect([b.status, b.counters]).toEqual(["ok", { updated: 0, failed: 1 }]);
  });
  it("스텝 전체가 던지면 failed — runRound는 던지지 않는다", async () => {
    const r = createHarvestRunners(fns({ cwcBatch: vi.fn(async () => { throw new Error("CWC 403: UA"); }) }));
    await expect(r.cwc.runRound(ctxOf(NODB))).resolves.toEqual({ status: "failed", unitCount: 0, counters: {}, error: "CWC 403: UA" });
  });
  it.each([
    ["Error: Semantic Scholar 429: x", true], ["TypeError: fetch failed", true], ["Error: HF 503", true],
    ["ETIMEDOUT", true], ["The operation timed out", true], ["Error: no s2Id", false], ["CWC 404: gone", false],
  ])("isTransientHarvestError(%s) = %s", (msg, want) => {
    expect(isTransientHarvestError(msg)).toBe(want);
  });
  it("partialReason — 일시적인 것이 없으면 null", () => {
    expect(partialReason(["Error: no s2Id"])).toBeNull();
    expect(partialReason(["Error: no s2Id", "TypeError: fetch failed"])).toBe("일시 실패 1건 — TypeError: fetch failed");
  });
});

describe("harvest hasWork", () => {
  it("cwc·github·conferences·rebuild는 1(주기만 본다)", async () => {
    for (const id of ["cwc", "github", "conferences", "rebuild"] as const) {
      expect(await HARVEST_RUNNERS[id].hasWork(ctxOf(NODB))).toBe(1);
    }
  });
  it("s2 = 폴백 논문(s2Id null ∧ arxivId) + s2Id 있고 s2FetchedAt이 null이거나 intervalDays보다 낡은 논문", async () => {
    const db = await createTestDb();
    const now = Date.now();
    await db.insert(papers).values([
      { title: "A 폴백", arxivId: "2401.00001" },
      { title: "F 폴백(최근 시도)", arxivId: "2401.00002", s2FetchedAt: new Date(now) },
      { title: "B 미수확", s2Id: "s2-b" },
      { title: "C 신선", s2Id: "s2-c", s2FetchedAt: new Date(now) },
      { title: "D 10일 전", s2Id: "s2-d", s2FetchedAt: new Date(now - 10 * DAY) },
      { title: "E 식별자 없음" },
    ]);
    expect(await HARVEST_RUNNERS.s2.hasWork(ctxOf(db))).toBe(4);                     // A·F·B·D
    expect(await HARVEST_RUNNERS.s2.hasWork(ctxOf(db, { intervalDays: 14 }))).toBe(3); // D 빠짐
  });
  it("authors = 프로필 대상 수(authorProfileTargets와 같은 술어) — 비면 0", async () => {
    const db = await createTestDb();
    expect(await HARVEST_RUNNERS.authors.hasWork(ctxOf(db))).toBe(0);
    const ps = await db.insert(papers).values([{ title: "P0" }, { title: "P1" }, { title: "P2" }]).returning();
    const [a] = await db.insert(authors).values({ name: "one", slug: "one", s2AuthorId: "s2-one" }).returning();
    for (const [i, p] of ps.entries()) await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: i });
    expect(await HARVEST_RUNNERS.authors.hasWork(ctxOf(db))).toBe(1);
    expect((await authorProfileTargets(db)).get(a.id)).toBe("s2-one");
  });
});

describe("HARVEST_RUNNERS 형상 — Task 6 레지스트리가 그대로 펼친다(R15·R28)", () => {
  it("수확 6잡 · hasWork + runRound만(runOne 없음 — 회차 잡)", () => {
    // 타입 핀: runners/types.ts의 JobRunners 한 벌을 만족한다(자체 형상 없음).
    const typed: Record<HarvestJobId, JobRunners> = HARVEST_RUNNERS;
    expect(Object.keys(typed)).toEqual(["cwc", "github", "conferences", "s2", "authors", "rebuild"]);
    for (const [id, r] of Object.entries(typed)) {
      expect(typeof r.hasWork, id).toBe("function");
      expect(typeof r.runRound, id).toBe("function");
      expect("runOne" in r, id).toBe(false);
    }
  });
});
```

- [ ] **Step 8: 실행 — 실패 확인**

Run: `npx vitest run tests/jobs/harvest-runner.test.ts --maxWorkers=4`
Expected: FAIL — `@/jobs/runners/harvest` 모듈 해석 실패(`Failed to resolve import` / `Cannot find module`).

- [ ] **Step 9: `authorProfileTargets` 추출(`src/ingest/harvest.ts`)**

(1) 문서 주석 `/** 저자 상세·프로필 스냅샷 수확(저자 스펙 §8.2) — 대상은 **Top(전역+내 Area별 합집합) ∪ 서재 3편+`(현 106행) **바로 앞**에 삽입:
```ts
/** 저자 프로필 수확 대상 — Top(전역+내 Area별) ∪ 서재 3편+(s2 보유), authors.id → s2AuthorId(삽입 순서 = Top 먼저).
 *  harvestAuthorProfiles와 수확 잡 hasWork(실행 구조 리뉴얼 Task 5)가 **같은 술어**를 쓰도록 분리했다 —
 *  두 벌이면 "할 일 0"인데 수확은 도는(또는 그 반대) 표류가 난다. */
export async function authorProfileTargets(db: Db): Promise<Map<string, string>> {
  const targets = new Map<string, string>(); // authors.id → s2AuthorId (합집합·중복 제거)
  const top = await topAuthors(db);
  for (const row of [top.global, ...Object.values(top.byMyArea)].flat()) {
    if (row.s2AuthorId) targets.set(row.authorId, row.s2AuthorId);
  }
  const shelf = await db
    .select({ id: authors.id, s2AuthorId: authors.s2AuthorId })
    .from(authors)
    .innerJoin(paperAuthors, eq(paperAuthors.authorId, authors.id))
    .where(isNotNull(authors.s2AuthorId))
    .groupBy(authors.id, authors.s2AuthorId, authors.slug)
    .having(dsql`count(*) >= ${AUTHOR_ENTITY_MIN_PAPERS}`)
    .orderBy(authors.slug);
  for (const r of shelf) targets.set(r.id, r.s2AuthorId!);
  return targets;
}

```
(2) `export async function harvestAuthorProfiles(db: Db, deps: AuthorHarvestDeps, paceMs: number): Promise<number> {` 본문 첫 줄 `  const targets = new Map<string, string>(); // authors.id → s2AuthorId (합집합·중복 제거)`부터 `  for (const r of shelf) targets.set(r.id, r.s2AuthorId!);`까지(현 113~125행, 13줄)를 한 줄로 치환:
```ts
  const targets = await authorProfileTargets(db);
```
(뒤따르는 `let updated = 0;` 이하 무변.)

- [ ] **Step 10: `src/jobs/runners/harvest.ts` 작성**

```ts
/**
 * 수확 잡 6종(cwc·github·conferences·s2·authors·rebuild)의 회차 러너(실행 구조 리뉴얼 §2 · Task 5).
 *
 * 왜 여기로 옮기나: 수확은 일요일 03:00 한 줄 배치(8스텝 순차·실패 스텝은 다음 주)였다. 잡 레지스트리로
 * 들어오며 스텝마다 **독립 잡**(자기 주기·자기 백오프·자기 이력 행)이 된다 — 한 스텝의 실패가 뒤 스텝을
 * 한 주 미루지 않는다. 순서 의존은 잡 안에 남긴다(cwc → 벤치마크 시드, s2 폴백 채움 → 재수확 → 기관 별칭).
 * 본문(어떤 함수를 어떤 deps·회차 크기로)은 구 주간 스텝 조립(src/ops/weekly-steps.ts)을 **그대로 복사**했다.
 * 원본은 Task 10이 지운다 — 그 사이 두 벌 공존은 계획된 중복이다(deps 상수도 복사본; /api/harvest는 Task 10이 이쪽으로).
 *
 * 판정(스펙 §3·§5): 대상 단위로 격리된 실패 중 **일시적인 것**(429·5xx·네트워크)이 있으면 partial —
 * 스케줄러가 백오프 없이 다음 틱에 이어 간다. 결정적 실패(404·식별자 없음)는 counters.failed로만 남기고
 * ok — 매 틱 같은 실패로 외부 API를 두드리지 않는다(다음 주기에 회전 순서대로 다시 집힌다).
 * 스텝 전체가 던지면 failed(잡 백오프 1h×2ⁿ). runRound는 던지지 않는다 — 실패도 RoundResult로 말한다.
 *
 * 주입 경계(HarvestFns): 외부 API를 부르는 함수 묶음. 테스트는 목, 실전은 REAL_HARVEST_FNS.
 *
 * 형상: 러너 계약 타입(JobCtx·RoundResult·JobRunners·HarvestJobId)은 runners/types.ts 한 벌이다(판정 R28) —
 * 이 파일은 레지스트리(src/jobs/registry.ts, Task 6)를 import하지 않는다. 레지스트리가 이쪽을 `...HARVEST_RUNNERS`로
 * 펼칠 뿐이다(의존 방향 한 쪽 — 순환 없음).
 * counters 키(판정 R36): 요약(Task 8)이 그대로 읽는 계약이다 — 이름을 바꾸면 이력 요약 문구가 비는 곳이 생긴다.
 */
import { and, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers } from "@/db/schema";
import {
  harvestBatch, harvestAuthorProfiles, fillS2ForFallbackPapers, authorProfileTargets,
  type HarvestDeps, type HarvestReport, type AuthorHarvestDeps, type S2FillDeps,
} from "@/ingest/harvest";
import { applySeedAliases } from "@/institutions/seed";
import { s2ById, s2ByArxivId, s2References, s2CitationContexts, s2AuthorDetails, s2AuthorPapers } from "@/ingest/semantic-scholar";
import {
  harvestCwcBatch, seedCwcBenchmarks, syncCwcTaxonomy, seedCwcMethods, logCwcDescriptionChanges,
  type CwcHarvestDeps, type CwcHarvestReport,
} from "@/ingest/harvest-cwc";
import { cwcPaperByArxiv, cwcEvalsByPaper, cwcLeaderboardCount, cwcAreasWithTasks, cwcMethodsPage } from "@/ingest/cwc";
import { harvestGithubStats, ghFetchRepo, githubBatchLimit, type GithubDeps, type GithubReport } from "@/ingest/github";
import {
  harvestConferences, cwcConferenceList, hfDatasetSha, hfRowsPage, hfFilterArxiv, type ConfDeps, type ConfReport,
} from "@/ingest/conferences";
import { buildCitationsForCorpus, type BuildReport } from "@/citations/build";
import { formatRunError } from "@/ops/job-runs";
import type { HarvestJobId, JobCtx, JobRunners, RoundResult } from "@/jobs/runners/types";

// ─── 수확 deps 조립(구 주간 스텝 조립의 복사본 — 진입점에서 다시 조립하지 말 것, S-Task B1 규율) ───
/** S2 호출 간격(ms) — s2Gate 1rps 위에 얹는 예의 간격(구 주간 값 그대로). */
const S2_PACE_MS = 1100;
export function s2HarvestDeps(paceMs: number): HarvestDeps {
  return { paper: s2ById, references: s2References, reception: s2CitationContexts, paceMs };
}
export function s2FillDeps(paceMs: number): S2FillDeps {
  return { byArxivId: s2ByArxivId, paceMs };
}
export const authorHarvestDeps: AuthorHarvestDeps = { details: s2AuthorDetails, papers: s2AuthorPapers };
export const cwcHarvestDeps: CwcHarvestDeps = { paper: cwcPaperByArxiv, evalsByPaper: cwcEvalsByPaper, leaderboardCount: cwcLeaderboardCount };
export const confHarvestDeps: ConfDeps = { list: cwcConferenceList, sha: hfDatasetSha, rowsPage: hfRowsPage, filter: hfFilterArxiv };
export const githubHarvestDeps: GithubDeps = { fetchRepo: ghFetchRepo };

/** CWC 분류·메서드·벤치마크 수동 전체 재시드(/api/harvest cwcSync 분기 전용 — 잡 아님). 반환이 곧 응답 JSON. */
export async function runCwcSync(db: Db) {
  const taxonomy = await syncCwcTaxonomy(db, cwcAreasWithTasks);
  const seed = await seedCwcMethods(db, cwcMethodsPage);
  const bench = await seedCwcBenchmarks(db);
  await logCwcDescriptionChanges(db, { methods: seed.descriptionChanges, tasks: taxonomy.descriptionChanges });
  return {
    areas: taxonomy.areas,
    tasks: taxonomy.tasks,
    methodsSeeded: seed.methods,
    benchmarksSeeded: bench.benchmarks,
    benchmarkLinks: bench.links,
    descriptionChanges: { methods: seed.descriptionChanges, tasks: taxonomy.descriptionChanges },
  };
}

// ─── 주입 경계 ─────────────────────────────────────────────────────────────
export type HarvestFns = {
  cwcBatch: (db: Db) => Promise<CwcHarvestReport>;
  seedBenchmarks: (db: Db) => Promise<{ benchmarks: number; links: number }>;
  github: (db: Db) => Promise<GithubReport>;
  conferences: (db: Db) => Promise<ConfReport>;
  s2Fill: (db: Db) => Promise<number>;
  s2Batch: (db: Db) => Promise<HarvestReport>;
  seedAliases: (db: Db) => Promise<unknown>;
  /** authors는 deps를 러너가 감싸 실패를 센다(harvestAuthorProfiles는 개별 실패를 삼키고 number만 돌려준다). */
  authorDeps: AuthorHarvestDeps;
  authors: (db: Db, deps: AuthorHarvestDeps) => Promise<number>;
  rebuild: (db: Db) => Promise<BuildReport>;
};

/** 실전 조립 — 회차 크기는 구 주간 스텝 그대로(cwc 30 · s2 폴백 10 + 재수확 10 · github 토큰 유무별). */
export const REAL_HARVEST_FNS: HarvestFns = {
  cwcBatch: (db) => harvestCwcBatch(db, cwcHarvestDeps, 30),
  seedBenchmarks: (db) => seedCwcBenchmarks(db),
  github: (db) => harvestGithubStats(db, githubHarvestDeps, githubBatchLimit()),
  conferences: (db) => harvestConferences(db, confHarvestDeps),
  s2Fill: (db) => fillS2ForFallbackPapers(db, s2FillDeps(S2_PACE_MS), 10),
  s2Batch: (db) => harvestBatch(db, s2HarvestDeps(S2_PACE_MS), 10),
  seedAliases: (db) => applySeedAliases(db),
  authorDeps: authorHarvestDeps,
  authors: (db, deps) => harvestAuthorProfiles(db, deps, S2_PACE_MS),
  rebuild: (db) => buildCitationsForCorpus(db),
};

// ─── 판정 ──────────────────────────────────────────────────────────────────
/** 일시적 실패 어휘 — S2/CWC 클라이언트는 `<이름> <status>: <body>`로, fetch는 "fetch failed"로 던진다. */
const TRANSIENT = /\b(?:429|50[0-4])\b|too many requests|rate limit|fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|timed? ?out/i;
export function isTransientHarvestError(msg: string): boolean {
  return TRANSIENT.test(msg);
}
/** 격리된 실패 목록 → partial 사유(일시적인 것이 없으면 null). */
export function partialReason(errors: readonly string[]): string | null {
  const t = errors.filter(isTransientHarvestError);
  return t.length === 0 ? null : `일시 실패 ${t.length}건 — ${t[0]}`.slice(0, 300);
}
function settle(unitCount: number, counters: Record<string, number>, errors: readonly string[]): RoundResult {
  const reason = partialReason(errors);
  return reason ? { status: "partial", unitCount, counters, error: reason } : { status: "ok", unitCount, counters };
}
function guarded(fn: (ctx: JobCtx) => Promise<RoundResult>): (ctx: JobCtx) => Promise<RoundResult> {
  return async (ctx) => {
    try { return await fn(ctx); }
    catch (e) { return { status: "failed", unitCount: 0, counters: {}, error: formatRunError(e) }; }
  };
}

// ─── hasWork ───────────────────────────────────────────────────────────────
/** s2 할 일 = 폴백 논문(s2Id null ∧ arxivId — fill이 회전하며 두드린다) + s2Id 있고 s2FetchedAt이
 *  null이거나 intervalDays보다 낡은 논문. 0이면 주기가 와도 돌지 않는다(순서 의존 대체, §2). */
export async function s2Backlog(db: Db, intervalDays: number, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - intervalDays * 86_400_000);
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(papers)
    .where(or(
      and(isNull(papers.s2Id), isNotNull(papers.arxivId)),
      and(isNotNull(papers.s2Id), or(isNull(papers.s2FetchedAt), lt(papers.s2FetchedAt, cutoff))),
    ));
  return n;
}
/** 주기만 보는 잡 — 대상이 외부(CWC·GitHub·HF) 목록이거나 전량 재구축이라 로컬에서 셀 수 없다. */
const always = async (): Promise<number> => 1;

// ─── 러너 ──────────────────────────────────────────────────────────────────
/** 수확 잡은 회차 잡이다 — hasWork + runRound만(runOne 없음). 형상은 runners/types.ts JobRunners에서 파생한다
 *  (자체 형상을 두면 레지스트리가 펼칠 때 두 벌이 갈라진다 — 판정 R28). runRound를 필수로 좁힌 것은
 *  테스트·호출부가 `!` 없이 부르게 하려는 것뿐이다. */
type HarvestRunners = Record<HarvestJobId, Required<Pick<JobRunners, "hasWork" | "runRound">>>;

export function createHarvestRunners(fns: HarvestFns = REAL_HARVEST_FNS): HarvestRunners {
  return {
    cwc: {
      hasWork: always,
      runRound: guarded(async ({ db }) => {
        const r = await fns.cwcBatch(db);
        // 방금 수확이 papers.benchmark_dataset에 실은 문자열을 엔티티+링크로 승격(멱등·로컬 DB만).
        const seed = await fns.seedBenchmarks(db);
        return settle(r.done, {
          done: r.done, skipped: r.skipped, failed: r.failed.length, remaining: r.remaining,
          benchmarks: seed.benchmarks, links: seed.links,
        }, r.failed.map((f) => f.error));
      }),
    },
    github: {
      hasWork: always,
      runRound: guarded(async ({ db }) => {
        const r = await fns.github(db);
        const counters = { targets: r.targets, done: r.done, skipped: r.skipped, rateStopped: r.rateStopped ? 1 : 0 };
        // 한도 근접 중단 = "한도 전 중단"(§5 partial) — GitHub 창은 1시간이라 다음 틱이 나머지를 잇는다.
        return r.rateStopped
          ? { status: "partial", unitCount: r.done, counters, error: `GitHub 한도 근접(남은 ${r.rateRemaining ?? "?"}) — 나머지는 다음 틱` }
          : { status: "ok", unitCount: r.done, counters };
      }),
    },
    conferences: {
      hasWork: always,
      runRound: guarded(async ({ db }) => {
        const r = await fns.conferences(db);
        return settle(r.scanned.length + r.retried, {
          conferences: r.conferences, scanned: r.scanned.length, deferred: r.deferred, matched: r.matched,
          labeled: r.labeled, unlabeled: r.unlabeled, retried: r.retried, errors: r.errors.length,
        }, r.errors);
      }),
    },
    s2: {
      hasWork: ({ db, policy }) => s2Backlog(db, policy.intervalDays ?? 7),
      runRound: guarded(async ({ db }) => {
        // 폴백 논문을 먼저 두드린다 — 성공하면 s2Id가 생겨 바로 아래 재수확 대상으로 합류한다.
        const filled = await fns.s2Fill(db);
        const r = await fns.s2Batch(db);
        // 재수확이 paper_authors.affiliation을 다시 쓰므로 새 raw를 pending으로 들이고 링크를 재구축한다.
        await fns.seedAliases(db);
        return settle(filled + r.done, {
          filled, done: r.done, skipped: r.skipped, failed: r.failed.length, remaining: r.remaining,
        }, r.failed.map((f) => f.error));
      }),
    },
    authors: {
      hasWork: async ({ db }) => (await authorProfileTargets(db)).size,
      runRound: guarded(async ({ db }) => {
        const errors: string[] = [];
        const watch = <A extends unknown[], R>(f: (...a: A) => Promise<R>) =>
          async (...a: A): Promise<R> => {
            try { return await f(...a); } catch (e) { errors.push(String(e).slice(0, 200)); throw e; }
          };
        const updated = await fns.authors(db, { details: watch(fns.authorDeps.details), papers: watch(fns.authorDeps.papers) });
        return settle(updated, { updated, failed: errors.length }, errors);
      }),
    },
    rebuild: {
      hasWork: always,
      runRound: guarded(async ({ db }) => {
        const r = await fns.rebuild(db);
        return {
          status: "ok", unitCount: 1,
          counters: {
            auto: r.auto, pending: r.pending, skippedSameMonth: r.skippedSameMonth, s2Only: r.s2Only,
            removedStale: r.removedStale, tierChanged: r.tierChanged, gradeChanged: r.gradeChanged,
            zeroMentionPairs: r.zeroMentionPairs, unrecognizedStyle: r.unrecognizedStyle.length,
          },
        };
      }),
    },
  };
}

/** 레지스트리(Task 6)가 `...HARVEST_RUNNERS`로 펼치는 실전 러너. satisfies — 계약 타입 한 벌을 만족하는지
 *  컴파일러가 본다(키 누락·형상 어긋남은 여기서 빨개진다). */
export const HARVEST_RUNNERS = createHarvestRunners() satisfies Record<HarvestJobId, JobRunners>;
```

- [ ] **Step 11: 실행 — 통과 확인**

Run: `npx vitest run tests/jobs/harvest-runner.test.ts tests/ingest/harvest.test.ts --maxWorkers=4`
Expected: PASS(harvest-runner 신규 전부 + harvest.test.ts의 `harvestAuthorProfiles` 대상 술어 케이스 무변 — 추출이 동작을 바꾸지 않았다는 핀).

- [ ] **Step 12: 커밋**

```bash
cd /c/Claude/Ah && git add src/jobs/runners/harvest.ts tests/jobs/harvest-runner.test.ts src/ingest/harvest.ts && cat > .git/T5B_MSG.txt <<'EOF'
feat(jobs): 수확 잡 6종 러너 — runRound(ok/partial/failed)·hasWork

- cwc·github·conferences·s2·authors·rebuild 스텝 본문과 deps 조립을 src/jobs/runners/harvest.ts로
  복사(구 주간 조립은 Task 10이 삭제 — 그때까지 계획된 중복). 잡 안 순서 의존은 유지
- 타입은 runners/types.ts 한 벌(HARVEST_RUNNERS satisfies Record<HarvestJobId, JobRunners>) —
  레지스트리 배선은 Task 6
- counters 키 표 고정(전부 숫자): s2 filled·done·failed… · authors updated·failed · github rateStopped 0/1
- 일시적 실패(429·5xx·네트워크)·GitHub 한도 근접 중단은 partial(다음 틱), 결정적 실패는
  counters.failed만 남기고 ok, 스텝 전체 예외는 failed — runRound는 던지지 않는다
- authors는 deps를 감싸 삼켜지던 개별 실패를 센다
- hasWork: 주기형 4종 1 · s2 = 폴백 + 낡은 논문 · authors = 대상 수(authorProfileTargets 추출로
  수확과 같은 술어 한 벌)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .git/T5B_MSG.txt && rm .git/T5B_MSG.txt
```

- [ ] **Step 13: 관련 스위트 + 타입 검사**

Run:
```bash
cd /c/Claude/Ah && npx vitest run tests/jobs tests/notes/llm-provider.test.ts tests/notes/llm-fallback.test.ts tests/notes/llm-limit.test.ts tests/notes/claude-args.test.ts tests/ingest/harvest.test.ts tests/ops/weekly-steps.test.ts tests/api/harvest-route.test.ts --maxWorkers=4 && npx tsc --noEmit
```
Expected: 전부 PASS(`tests/jobs`는 Task 3·Task 4 (T4a) 테스트 포함 — 레지스트리 테스트는 아직 없다(Task 6). `tests/ops/weekly-steps.test.ts`·`tests/api/harvest-route.test.ts`는 원본 무접촉이라 무변 — 중복 공존 확인), `tsc` 출력 없음(exit 0 — `llm-call.ts`의 `forPolicy` 반환이 runners/types `CallLlm`(readonly allowedTools)에, `HARVEST_RUNNERS`가 `Record<HarvestJobId, JobRunners>`에 맞는지 여기서 확정). 실패하면 이 태스크 범위 안에서 고치고 Step 12 커밋에 `git commit --amend` 없이 새 fix 커밋을 얹는다.


---

### Task 6 (T4b): 레지스트리 배선

**목적:** Task 4의 LLM 러너 8잡과 Task 5의 수확 6잡(`HARVEST_RUNNERS`)을 `JOB_META`와 합쳐 `JOB_REGISTRY` 한 벌을 세운다. 데몬(Task 7)·상태 API(Task 8)는 이 표 하나만 읽는다(설계 §2 — 잡 추가 = id 1줄 + 메타 1항 + 러너 1항).

**선행:** Task 4(러너·`runners/types.ts`) · Task 5(`src/jobs/runners/harvest.ts`의 `HARVEST_RUNNERS`). Task 5가 `@/jobs/runners/types`만 보고 레지스트리를 import하지 않으므로 순서는 Task 4 → Task 5 → Task 6 한 방향이다(R29).

**Files:**
- Create: `src/jobs/registry.ts` — `JOB_REGISTRY: Record<JobId, JobDef>` + 러너 계약 타입 재수출(선언은 `runners/types.ts` 한 벌 — 여기는 `export type { … } from` 통로만)
- Test(Create): `tests/jobs/registry.test.ts`

**Interfaces:**
- Consumes:
  - Task 1: `JOB_IDS`·`type JobId`(`@/jobs/ids`)
  - Task 2: `JOB_META`·`type JobMeta`(`cheapBacklog` 포함)(`@/jobs/registry-meta`)
  - Task 4: `noteRunners`·`suggestRunners`·`enrichRunners`·`createVerifyRunners`·`curateRunners`·`createJudgeRunners` · `type JobDef`·`type JobRunners`·`type JobCtx`·`type UnitResult`·`type RoundResult`·`type CallLlm`·`type LlmReply`·`type HarvestJobId`(`@/jobs/runners/types`)
  - Task 5: `HARVEST_RUNNERS`(`@/jobs/runners/harvest` — `satisfies Record<HarvestJobId, JobRunners>`; 수확 6잡은 전부 `hasWork`+`runRound`, runOne 없음)
  - 기존: `VERIFIER_FACTORIES`(`@/verify/verifier` — 테스트 ③)
- Produces:
  - `src/jobs/registry.ts`: `JOB_REGISTRY: Record<JobId, JobDef>` · 타입 재수출 `JobCtx`·`JobDef`·`JobRunners`·`UnitResult`·`RoundResult`·`CallLlm`·`LlmReply`·`HarvestJobId`(Task 7·8은 `@/jobs/registry` 또는 `@/jobs/runners/types` 어느 쪽으로 받아도 같은 선언이다 — 새 선언 금지)
  - 디스패치 규약(테스트 ②가 전수 핀): `runRound`가 있으면 회차(periodic 7 = 수확 6 + curate, 그리고 judge), 없으면 `runOne`(note·suggest·enrich·verify.*) — Task 7 루프가 이 규칙 하나로 가른다.

- [ ] **Step 1: 레지스트리 — 실패 테스트**

`tests/jobs/registry.test.ts` (Create):

```ts
/**
 * 잡 레지스트리 전수 핀(설계 §2·§9) — 화면·데몬·이력·API가 전부 이 표를 읽는다.
 *   ① 14 id 전수 = JOB_IDS, 메타는 JOB_META 그대로(레지스트리가 메타를 바꾸지 않는다)
 *   ② 실행 입구 짝: runRound가 있으면 회차(주기 잡 — 수확 6·curate — + judge), 없으면 runOne(즉시·배치) — 데몬 디스패치 규칙
 *   ③ VERIFIER_FACTORIES 이름 ↔ verify.* 잡 1:1(검증기를 꽂고 잡을 빠뜨리면 빨강)
 *   ④ 수확 6잡은 HARVEST_RUNNERS를 그대로 싣는다
 *   ⑤ cheapBacklog 잡(웹 상태 표가 렌더마다 hasWork를 부르는 잡) = note·suggest·verify.*·judge — 전부 단위 잡이거나
 *      judge(싼 SQL count 러너)다. 비싼 hasWork(enrich 전수 스캔·authors 6표 로드)를 가진 잡이 여기 끼면 빨강.
 */
import { describe, it, expect } from "vitest";
import { JOB_IDS } from "@/jobs/ids";
import { JOB_META, type JobMeta } from "@/jobs/registry-meta";
import { JOB_REGISTRY } from "@/jobs/registry";
import { HARVEST_RUNNERS } from "@/jobs/runners/harvest";
import { VERIFIER_FACTORIES } from "@/verify/verifier";

describe("JOB_REGISTRY", () => {
  it("① 14 id 전수 · 메타는 JOB_META 그대로 · hasWork는 전부 함수", () => {
    expect(JOB_IDS).toHaveLength(14);
    expect(Object.keys(JOB_REGISTRY).sort()).toEqual([...JOB_IDS].sort());
    for (const id of JOB_IDS) {
      const def = JOB_REGISTRY[id];
      for (const k of Object.keys(JOB_META[id]) as (keyof JobMeta)[]) {
        expect(def[k], `${id}.${String(k)}`).toEqual(JOB_META[id][k]);
      }
      expect(typeof def.hasWork, id).toBe("function");
    }
  });

  it("② runRound가 있으면 회차(periodic + judge), 없으면 runOne(immediate·batch) — 둘 다 있거나 둘 다 없는 잡은 없다", () => {
    for (const id of JOB_IDS) {
      const def = JOB_REGISTRY[id];
      const round = def.mode === "periodic" || id === "judge";
      expect(typeof def.runRound, id).toBe(round ? "function" : "undefined");
      expect(typeof def.runOne, id).toBe(round ? "undefined" : "function");
    }
  });

  it("③ 검증기 목록의 이름마다 verify.<name> 잡이 있고, 그 밖의 verify.* 잡은 없다", () => {
    const names = VERIFIER_FACTORIES.map((f) => f({ httpCheck: async () => true }).name);
    expect(names.map((n) => `verify.${n}`).sort())
      .toEqual(JOB_IDS.filter((id) => id.startsWith("verify.")).sort());
  });

  it("④ 수확 6잡은 HARVEST_RUNNERS를 그대로 싣는다", () => {
    const harvest = JOB_IDS.filter((id) => JOB_META[id].group === "harvest");
    expect([...harvest].sort()).toEqual(Object.keys(HARVEST_RUNNERS).sort());
    for (const id of harvest) {
      const runners = HARVEST_RUNNERS[id as keyof typeof HARVEST_RUNNERS];
      expect(JOB_REGISTRY[id].runRound).toBe(runners.runRound);
      expect(JOB_REGISTRY[id].hasWork).toBe(runners.hasWork);
    }
  });

  it("⑤ cheapBacklog = note·suggest·verify.*·judge(R40)", () => {
    const cheap = JOB_IDS.filter((id) => JOB_REGISTRY[id].cheapBacklog);
    expect([...cheap].sort()).toEqual(
      ["note", "suggest", "verify.benchmark", "verify.author", "verify.institution", "judge"].sort(),
    );
  });
});
```

- [ ] **Step 2: 실행 — 실패 확인**

Run: `npx vitest run tests/jobs/registry.test.ts`
Expected: FAIL — `Failed to resolve import "@/jobs/registry"`.

- [ ] **Step 3: 최소 구현 — `src/jobs/registry.ts`** (Create)

```ts
/**
 * 잡 레지스트리(실행 구조 리뉴얼 설계 §2) — 메타(registry-meta.ts, 순수 상수) + 러너(runners/*) = JobDef.
 * 데몬(scripts/note-run.ts)·상태 API(src/jobs/view.ts 등)가 이 표 하나를 읽는다. 잡 추가 = JOB_IDS 1줄 +
 * JOB_META 1항 + 아래 RUNNERS 1항(tsc가 Record<JobId, …> 누락을 잡고, tests/jobs/registry.test.ts가 실행 입구
 * 짝·검증기 1:1·cheapBacklog 표를 잡는다).
 *
 * 서버 전용이다 — 러너가 DB·CLI 배선을 import하므로 "use client" 파일은 registry-meta.ts만 본다(클라 번들 규율).
 * 의존은 선언하지 않는다: hasWork가 데이터 조건으로 대체한다(judge는 needsLlm 0이면 0 · note→suggest는 note 단위 안).
 * 타입은 runners/types.ts 한 벌을 재수출만 한다 — 여기서 새로 선언하지 않는다.
 */
import { JOB_IDS, type JobId } from "@/jobs/ids";
import { JOB_META } from "@/jobs/registry-meta";
import { noteRunners, suggestRunners } from "./runners/note";
import { enrichRunners } from "./runners/enrich";
import { createVerifyRunners } from "./runners/verify";
import { curateRunners } from "./runners/curate";
import { createJudgeRunners } from "./runners/judge";
import { HARVEST_RUNNERS } from "./runners/harvest";
import type { JobDef, JobRunners } from "./runners/types";

export type {
  JobCtx, JobDef, JobRunners, UnitResult, RoundResult, CallLlm, LlmReply, HarvestJobId,
} from "./runners/types";

const RUNNERS: Record<JobId, JobRunners> = {
  note: noteRunners,
  suggest: suggestRunners,
  enrich: enrichRunners,
  "verify.benchmark": createVerifyRunners("benchmark"),
  "verify.author": createVerifyRunners("author"),
  "verify.institution": createVerifyRunners("institution"),
  curate: curateRunners,
  judge: createJudgeRunners(),
  ...HARVEST_RUNNERS,
};

export const JOB_REGISTRY: Record<JobId, JobDef> = Object.fromEntries(
  JOB_IDS.map((id) => [id, { ...JOB_META[id], ...RUNNERS[id] }]),
) as Record<JobId, JobDef>;
```

- [ ] **Step 4: 실행 — 통과 확인**

Run: `npx vitest run tests/jobs/registry.test.ts`
Expected: PASS(5 tests). ⑤가 빨강이면 Task 2 `JOB_META`의 `cheapBacklog` 값이 R40과 다른 것이다 — 러너를 고치지 말고 메타 표를 R40에 맞춘다.

- [ ] **Step 5: 커밋**

```bash
cat > .git/COMMIT_TASK6.txt <<'EOF'
feat(jobs): JOB_REGISTRY — 14잡 메타+러너 한 벌 · 실행 입구 짝·검증기 1:1·cheapBacklog 전수 핀 (Task 6)

- LLM 러너 8(Task 4) + 수확 러너 6(Task 5 HARVEST_RUNNERS)을 JOB_META와 합친다
- 러너 계약 타입은 runners/types.ts 한 벌을 재수출만 한다

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git add src/jobs/registry.ts tests/jobs/registry.test.ts
git commit -F .git/COMMIT_TASK6.txt
```

- [ ] **Step 6: 관련 스위트 + 타입 검사**

Run: `npx vitest run --maxWorkers=4 tests/jobs tests/notes tests/verify tests/curate tests/citations`
Expected: PASS — registry 5 + Task 4 러너 35 + Task 5 수확 러너 테스트 + 기존 전량 무변.

Run: `npx tsc --noEmit`
Expected: 오류 0 — `...HARVEST_RUNNERS`가 `Record<JobId, JobRunners>` 칸을 채우고(수확 6 id), `LlmReply`·`CallLlm`이 `runners/types.ts` 한 벌이라 Task 5 `llm-call.ts`의 반환형이 `JobCtx.callLlm`에 그대로 대입된다.

Run: `npx vitest run --maxWorkers=4`
Expected: 전량 PASS — 기준선 대비 +5(이 태스크분).


---

### Task 7: 데몬 통합 — 입력 조립(state) · 묶음 기록(run-record) · 한 걸음(loop) · `scripts/note-run.ts` 본체 교체

스펙 §3(실행기 유지 목록·판정·한 번에 한 단위·한도·`--once`/`--job`)·§5(틱 단위 묶음 행·상태 5어휘)와 skeleton Interfaces T6(= 이 Task 7)·코디네이터 판정 R2·R6·R8·R11·R12·R14·R24·R25·R31·R35·R37·R38·R39를 옮긴 태스크. 데몬의 **골격**(reserve 커넥션·advisory lock 7101·`LISTEN note_runner`·30초 안전망·60분 틱·기동 시 aborted 종결·잠금 건강 → exit 1·SIGINT/SIGTERM 정상 종료·run-hidden.vbs 로그·`--once`)은 그대로 두고, **본체**(pump·drainNotes·drainBatch·drainCurate·curateDueNow·구 runOnce·정책 한 행 읽기·run_now 소비·모듈 카운터·callProvider)를 "신호 → 입력 → `pickNextJob` → 1단위/1회차 실행 → 기록 → 재판정" 한 걸음의 반복으로 바꾼다. 판정·기록·집행은 전부 테스트가 닿는 `src/jobs/*`에 두고, 러너 파일은 연결·타이머·프로세스 신호만 쥔다(import하면 main()이 도는 파일이라 테스트가 못 닿는다 — 종전 note-runner-loop.ts·daemon-startup.ts 관례).

> **구현자 제약(Global Constraints 재기재):** `claude -p`·codex·**데몬 실행**(`npm run notes:run` — `--once` 포함 금지)·`register-task`·dev 서버 재시작·실 네트워크·실DB 쓰기 금지 — PGlite(`createTestDb`) + 주입 목만. `git add`는 경로 열거(`.claude/`·`storage/`·`output/`·`.superpowers/` 금지), `git commit -F <파일>`(BOM 금지), 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`. PowerShell `Get/Set-Content`로 소스 편집 금지 — 기존 파일은 Edit 도구로만, 줄바꿈 보존(`scripts/note-run.ts`는 LF, `src/notes/daemon-startup.ts`·`tests/notes/daemon-startup.test.ts`는 CRLF). 전량 vitest는 `--maxWorkers=4`.
>
> **완료 조건:** `npx tsc --noEmit` 0 오류 · 새 테스트 3파일 초록(`tests/jobs/run-record.test.ts` 20 · `tests/jobs/state.test.ts` 19 · `tests/jobs/loop.test.ts` 31) · `tests/notes/daemon-startup.test.ts` 5건 교체 초록 · 전량 = Task 6 완료 시점 기준선 + 70(파일 +3) · 커밋 4개 · 새/수정 파일에 Task 10 트립와이어 금지어 0건 · `scripts/note-run.ts`에 구 본체 심볼 0건(Step 16 grep).

**Files:**
- Create:
  - `src/jobs/run-record.ts` — `BUCKET_MS`·`bucketStart`·`UnitTally`·`BlockedReason`·`BucketRunSummary`·`bucketStatus`·`addCounters`·`LimitHit`·`RecordExtra`·`llmCallsOf`·`todayLlmCalls`·`OpenUnit`·`recordUnitStart`·`recordUnitEnd`·`openRound`·`closeRound`
  - `src/jobs/state.ts` — `JOB_TICK_MS`·`DaemonMemory`·`createDaemonMemory`·`rateWindowOf`·`pausedProviders`·`isRoundJob`·`RunFactRow`·`RunFacts`·`runFactsOf`·`loadRunFacts`·`InputRegistry`·`BuildInputOpts`·`buildSchedulerInput`·`consumeManual`·`noteStep`·`seedDailyCounter`
  - `src/jobs/loop.ts` — `PUMP_STEP_CAP`·`ONCE_STEP_CAP`·`routedPolicy`·`StepOutcome`·`executeJob`·`formatStepLine`·`LoopDeps`·`StepResult`·`runLoopStep`·`drainSteps`·`RunnerArgs`·`parseRunnerArgs`
  - `tests/jobs/run-record.test.ts`(20) · `tests/jobs/state.test.ts`(19) · `tests/jobs/loop.test.ts`(31)
- Modify(소스):
  - `src/notes/daemon-startup.ts` — **존치·재작성**(판정 R31 — 이 파일과 그 테스트는 Task 10 은퇴의 삭제·`gone` 목록 대상이 아니다; 새 러너가 `import { runDaemonStartup } from "@/notes/daemon-startup"`로 계속 쓴다). 파일 전체(34줄) 교체: `notifyRunNow` → `wake`, `loadPaused: () => Promise<boolean>` → `Promise<LlmProvider[]>`, 결과 `paused: LlmProvider[]`, 로그 3줄 현행화(구 정책 표 이름 제거)
  - `scripts/note-run.ts` — 5군데(앵커가 정본, 줄 번호는 2026-09-23 실측 — 파일 958줄, LF):
    1. `:1-70` 머리주석 전체(첫 줄 `/**` + 둘째 줄 ` * H-1 노트 러너 — dev 서버 없이 tsx로 직접 실행. 2026-09-19부터 **상주 데몬**이다(인박스 여정 §7).` ~ `import postgres from "postgres";` 바로 위 ` */`) → 새 머리주석
    2. `:71-128` import 블록 전체(`import postgres from "postgres";` ~ `import type { LlmProvider } from "@/db/schema";`) → 새 import 블록
    3. `:132-144` 삭제(`// 예산 플래그(--limit·--enrich-limit·--paper)는 resolveRunBudget이 직접 읽는다 — 이름이 여기` ~ `let secondaryBuildWarned = false;`) — `arg`·`llmCounters`·`secondaryBuildWarned`(빗장은 Task 5 `createLlmCaller` 안으로 갔다)
    4. `:189` `execCommand` 안 주석 한 줄(`      // primaryFailureReason의 사유는 그대로 살아 있다(claude -p는 성공 시 stderr가 비어 차이가 없다).`) → 사라지는 함수 이름을 빼고 새 자리를 가리키게(Step 16 (4)). 이 줄을 안 고치면 Step 16의 구 심볼 grep이 걸린다.
    5. `:225`(`/** 폴백 로그에 실을 주 공급자 실패 사유 — **stderr 우선, 뒤 300자, 한 줄**.`)부터 **파일 끝**(`:958` `main().catch((e) => { console.error(e); process.exit(1); });`)까지 → 새 본체. 사라지는 것: `primaryFailureReason`·`callProvider`(Task 5 `src/jobs/llm-call.ts`로 이사 — 판정 R6)·`PaperRow`·`runNote`·`runSuggest`·`blockLimit`(Task 4 `src/jobs/runners/*`로 이사)·`DRAIN_DEFAULT_CAP`·`BATCH_TICK_MS`·`signal`·`failCooldown`·`suppressNoticeAt`·`resetLlmCounters`·`drainNotes`·`drainBatch`·`drainCurate`·`curateDueNow`·구 `pump`·구 `runDaemon`·구 `runOnce`·구 `main`
    - **유지(바이트 그대로, 위 4의 주석 한 줄만 예외):** `:130` `function log(msg: string)` · `:146-171` `/** codex 실행 파일은 회차당 한 번만 찾는다` ~ `const codexExecutable = resolveCodexExecutable({` … `});` 블록 · `:173-215` `/** 조립된 명령 1회 실행` ~ `function execCommand(cmd: ProviderCommand): string` … `}` · `:217-223` `/** win32 셸 경유 전용 인용` ~ `function quoteForShell(token: string): string` … `}` — 명령 1회 실행은 OS 결합이라 러너에 남는다(Task 5의 데몬 규약). 새 `runDaemon`은 구 `runDaemon`의 잠금·LISTEN·안전망·틱·종료 골격을 **줄 그대로** 옮기고 pump 호출부·기동 배선만 바꾼다(아래 코드).
- Modify(테스트):
  - `tests/notes/daemon-startup.test.ts` — **존치**(R31), 파일 전체(61줄) 교체(`wake`·`LlmProvider[]` 계약)
- Delete: 없음. 이 태스크로 러너 쪽 소비가 0이 되는 파일(`src/notes/note-runner-loop.ts`·`drain-notes.ts`·`policy-store.ts`·`run-policy.ts`·`run-opts.ts`·`stage-mode.ts`·`run-budget.ts`, `src/ops/schedule.ts`의 `curateDue`)의 삭제는 Task 10. `src/notes/daemon-startup.ts`는 그 목록에 **없다**(R31 — 존치).
- **무접촉(의도):** `src/notes/note-runner-loop.ts`(Task 3이 `lockHealth`·`startSafetyPoll`을 `src/jobs/daemon-guards.ts`로 이사하고 재내보내기를 남겼다 — 러너는 새 경로를 import한다) · `src/ops/job-runs.ts`(`abortUnfinishedRuns`·`formatRunError` 재사용만; 축소는 Task 8. 좌초 종결이 요약을 사유 한 칸으로 덮는 동작도 그대로 둔다 — 계약 해석 13) · `scripts/run-hidden.vbs`·`scripts/register-task.ps1`(로그 경로·등록 인자 `run notes:run` 무변 — 설명 문자열 현행화는 Task 10 은퇴와 함께) · `package.json`(`notes:run` 그대로).
- **무접촉(통과만 확인):** `tests/notes/note-runner-loop.test.ts`(재내보내기 경유 — Task 3 핀) · `tests/api/curate-now.test.ts` · `tests/notes/stage-names.test.ts`(전역 스캔) · `tests/ops/job-runs.test.ts`.

**Interfaces:**
- Consumes:
  - Task 1: `JOB_IDS`·`type JobId`·`isJobId`·`type JobRunStatus`(`@/jobs/ids`) · `jobRuns.unitCount`(int not null default 0)·`jobRuns.provider`·`jobRuns.model`(text null)·`jobRuns.status`에 `"partial"`(`@/db/schema`).
  - Task 2: `JOB_META`(`label`·`mode`·`unit`·`usesProvider`·`usesWindow`·`defaults.perHour`)(`@/jobs/registry-meta`) · `STATUS_VOCAB[status].label`(`@/jobs/status-vocab`) · `loadLlmPolicy(db)`·`loadJobPolicies(db)`·`pauseProvider(db, provider, until: Date|null, now?)`·`requestManual(db, jobId)`·`clearManual(db, jobId)`·`saveLlmPolicy`·`saveJobPolicy`(테스트)·`PROVIDER_PAUSE_UNKNOWN_RESET_MS`(재설정 미상 정지 길이 한 원천 — R2)·`type LlmPolicy`·`type EffectiveJobPolicy`(`@/jobs/policy`).
  - Task 3: `pickNextJob`·`type SchedulerInput`·`type JobState`·`inWindow(start, end, hour)`·`isPaused(until, now)`·`routeProvider(policy, paused, now)`(`@/jobs/scheduler`) · `class RateWindow { perHour; record(now); remaining(now); resize(perHour) }`·`dailyCounter()`·`type DailyCounter { add(now, n?); count(now); remaining(now, cap) }`(`@/jobs/rate-window`) · `jobBackoffUntil(rows)`·`type RunRowLite`(`@/jobs/backoff` — partial·blocked 규칙 한 벌, R12) · `parseSignal`·`formatSignal`·`type Signal`(`@/jobs/signals`) · `lockHealth`·`startSafetyPoll`·`type SafetyPoll`(`@/jobs/daemon-guards`).
  - Task 4(T4a): 러너 계약 타입 `JobCtx`·`JobDef`·`UnitResult`(`resetAt?` 포함)·`RoundResult`(`resetAt?` 포함)·`CallLlm`(`allowedTools?: readonly string[]`)·`LlmReply` — 정본은 `src/jobs/runners/types.ts` 한 벌(판정 R28). 이 태스크의 소스·테스트는 타입을 **`@/jobs/runners/types`에서 직접** 받는다(`@/jobs/llm-call`은 `CallLlm`·`LlmReply`·`tallyReply`·`LlmTally`를 export하지 않는다 — Task 5 수정 결과; `@/jobs/registry`의 재수출은 쓰지 않아 타입 import가 러너 모듈 그래프를 끌어오지 않게 한다) · `clearUnitCooldowns(job?)`·`unitCooldown(job)`(`@/jobs/runners/cooldown`) · **러너 counters의 `llmClaude`·`llmCodex`·`llmFallbacks`(Task 4 `trackLlm`) = LLM 호출 수의 유일 원천**(판정 R35 — 이 태스크는 따로 세지도 더하지도 않는다) · **Task 4 규약 그대로 따른다:** ① 디스패치 = `runRound`가 있으면 회차, 없으면 `runOne`(judge는 mode batch지만 runRound) ② `unitId === ""` = 빈손(링·이력에 세지 않는다) ③ blocked 결과는 `provider`·`resetAt`을 싣는다 ④ 러너는 정지·이력을 안 한다(이 태스크 몫).
  - Task 5: `createLlmCaller(deps)`·`type LlmCaller`·`LlmCaller.forPolicy(policy, llm): CallLlm`(`@/jobs/llm-call` — `CallLlm`은 Task 4 타입 그대로, R28) · `deps.onLimit: (e: LimitError) => void`(**필수** — 판정 R25; `e.provider`·`e.resetAt`을 읽는다). `tallyReply`·`LlmTally`는 R28로 폐기 — 데몬 쪽 호출 집계(`countCalls`)도 두지 않는다(R35).
  - Task 6(T4b): `JOB_REGISTRY: Record<JobId, JobDef>`(`@/jobs/registry` — 러너 파일 `scripts/note-run.ts`만 값으로 import하고, `state.ts`는 지연 import).
  - 기존: `abortUnfinishedRuns`·`formatRunError`(`@/ops/job-runs`) · `notifyNoteRunner`(`@/notes/notify`) · `asLimitError`·`LimitError`·`limitFromExecError`·`readProviderOutput`(`@/notes/llm-limit`) · `resolveCodexExecutable`·`CLAUDE_CALL_TIMEOUT_MS`·`type ProviderCommand`(`@/notes/llm-provider`) · `embed`(`@/embeddings/model`) · `NOTE_RUNNER_LOCK_KEY`·`NOTE_RUNNER_CHANNEL`·`NOTE_RUNNER_SAFETY_POLL_MS`·`LLM_PROVIDERS`·`type LlmProvider`(`@/db/schema`).
- Produces(뒤 태스크):
  - `src/jobs/run-record.ts`:
    - 버킷 행(즉시·배치 잡) = **단위 시작 때 열고 끝날 때 닫는다**(판정 R38): `recordUnitStart(db, jobId, now?) → OpenUnit`(그 시간 버킷 행을 새로 열거나 다시 열어 `finished_at` null) · `recordUnitEnd(db, open, u, extra, now?)`(집계 누적·닫기; 빈손이면 흔적 되돌리기). 회차 행(runRound 잡) = `openRound`(시작 전 열기)·`closeRound`. → **"진행 중" 술어는 회차·버킷 공통 `finished_at IS NULL ∧ job = <id>`** — Task 8 화면 "진행 중"·Task 10 저자/기관 상세의 러너 실행 중 판정이 이것을 쓴다.
    - 버킷 summary = `BucketRunSummary`(`unitsOk`·`unitsFailed`·`unitsBlocked`·`lastUnitId`·`lastError?`·`blockedReason?`·`resetAt?`) + 러너 counters 합산 칸(`llmClaude`·`llmCodex`·`llmFallbacks` 포함 — 러너가 낸 그대로, 따로 더하지 않음 · R35) · 회차 summary = `RoundResult.counters` + (`error` | `blockedReason`·`resetAt`) — **Task 8 `summarizeRun(job, summary, unitCount)`가 이 키를 읽는다**(버킷 실패 사유는 `lastError`).
    - **blocked 고정 형상(판정 R37):** `{ blockedReason: "limit:<provider>", resetAt: ISO | null }`(`type BlockedReason = \`limit:${LlmProvider}\``) — Task 8 `estimated` = 그 공급자의 최신 blocked 행 `resetAt` null. 한도 문장(`limitReason` "한도(claude · 재설정 …)")은 싣지 않는다(공급자·시각에서 다시 만든다).
    - `llmCallsOf(counters)`(= llmClaude+llmCodex) · **`todayLlmCalls(db, now)`**(로컬 자정 이후 시작한 usesProvider 잡 행 summary의 llmCallsOf 합 — "오늘 호출"의 한 정의, 판정 R35) — 데몬 기동 시드(`seedDailyCounter`)와 **Task 8 `view.ts` `today.calls`가 같이 쓴다**(`unit_count` 합으로 세지 않는다).
    - `unit_count`: 버킷 = 단위 수, 회차 = `RoundResult.unitCount`. `provider`·`model` 칸 = 실제 답한 값(최신). 회차 행은 판정 R24의 "주기 잡 + judge"(= `runRound` 가진 잡)가 만든다.
  - `src/jobs/state.ts`: `JOB_TICK_MS`(60분 한 원천 — Task 8 `daemon.lastTickAt`·Task 11 문서) · `pausedProviders(llm, now)`(Task 8 상단 띠 재사용 가능) · **`isRoundJob(def)`·`runFactsOf(rows, roundJob)`·`loadRunFacts(db, jobId, roundJob)`** — 백오프 판정 한 벌(판정 R39): round 잡만 Task 3 `jobBackoffUntil`, 버킷 잡은 `backoffUntil: null`. **Task 8 화면은 `loadRunFacts(db, id, isRoundJob(JOB_REGISTRY[id]))`를 그대로 부른다**(`failureStreakOf` 직접 호출 금지 — 버킷 잡의 백오프 칸은 "—") · `buildSchedulerInput(db, mem, opts?)`(Task 8 `GET /api/jobs/state`가 `jobVerdict` 입력으로 재사용 가능 — 빈 `createDaemonMemory()`를 넘기면 링·일일 카운터가 0인 근사).
  - `src/jobs/loop.ts`: `routedPolicy`(Task 8 화면의 "지금 실제로 부를 공급자" 표시에 재사용 가능) · 로그 한 줄 규칙 `formatStepLine`.
  - 러너가 **보내는** 신호: `tick`(기동 잠금 실패) · `run:<jobId>`(`--once --job` 잠금 실패, `requestManual` 표지와 함께) — 둘 다 Task 3 `formatSignal`.

**계약 해석·보강(구현자가 임의로 되돌리지 말 것 — 테스트가 핀으로 박는다):**
1. **버킷 status에 `failed`를 둔다**(판정 R24와 같다). "단위 하나라도 failed → partial"을 문자 그대로 쓰면 한 시간 동안 **전부** 실패한 버킷도 partial("부분")로 남아 §5 어휘(`failed` = 실패)와 어긋난다. 규칙: 하나라도 blocked → blocked · ok 0 ∧ failed>0 → failed · 일부 failed → partial · 그 밖 ok. blocked가 이기는 이유: 그 시간의 가장 중요한 사실이 "공급자가 막혔다"이고, 재개 뒤 성공 단위가 이어져도 이력에서 지워지면 안 된다.
2. **버킷의 실패 사유 키는 `lastError`다(`error` 아님).** `error`는 종전 `ErrorRunSummary`("행 전체가 예외로 끝났다")의 키라 버킷에 쓰면 성공 단위가 섞인 행이 "오류:"로 읽힌다. 회차 행의 `failed`·`partial` 사유는 스펙 §2·Task 5대로 `error`. **blocked는 버킷·회차 모두 고정 형상 `{ blockedReason: "limit:<provider>", resetAt }`만**(판정 R37) — blocked 기록에 한도 사실(`extra.limit`)이 없으면 배선 고장으로 던진다(추정 표시 재료가 조용히 비지 않게).
3. **잡 백오프는 회차 행을 만드는 잡만**(주기 잡 + judge = `runRound` 보유 — 판정 R39). 즉시·배치 잡의 버킷 failed·partial에 `jobBackoffUntil`을 걸면 잡 전체가 1h+ 멈춘다 — 스펙 §3: 단위 실패는 그 단위 억제(Task 4 cooldown), 회차 실패만 잡 백오프. judge를 넣는 이유: 회차 실패(DB 오류 등)면 시간당 링을 한 칸도 안 써(unitCount 0) 매 걸음 다시 뽑힌다. 화면(Task 8)도 같은 함수(`loadRunFacts`/`runFactsOf`)를 부르므로 "화면은 백오프인데 데몬은 돈다"가 생기지 않는다.
4. **hasWork 지연 평가(판정 R8·코디네이터 추가 4):** 꺼짐∧¬수동 → 0 · periodic은 (lastOkAt+interval ≤ now ∨ 수동) · batch는 ((¬usesWindow ∨ 창 안) ∧ rateRemaining>0 ∨ 수동) · immediate는 상시(SQL count — 화면 "백로그 N"의 재료). 판정을 두 벌 적는 것이 아니라 **비싼 셈을 건너뛰는 문턱**이다 — Task 3 `jobVerdict`는 창·상한·주기를 no_work보다 먼저 보므로 자리표시 0이 오독되지 않는다. hasWork가 던지면 그 잡만 0 + 로그.
5. **공급자 라우팅은 실행 직전 `routedPolicy`로**(판정 R11·R6): `routeProvider`가 반대편을 답하면 주 칸을 그 공급자의 **전역** 칸(모델·effort)으로 바꾸고 폴백을 끈다 — 잡 덮어쓰기는 원래 공급자에 대한 선택이고, 정지 중인 원래 공급자로 되폴백해 매 단위 두드릴 이유가 없다. `usesProvider=false` 잡은 라우팅하지 않는다.
6. **한도 정지 두 통로.** ① `createLlmCaller`의 `onLimit(e)`(`e.provider`·`e.resetAt` — R25) — 폴백이 답해 호출이 성공해도 주 공급자의 한도를 알린다(동기 콜백이라 `pauseProvider`를 흘려보내고 실패만 로그). ② 걸음 결과가 blocked(반환 `status:"blocked"` + `resetAt`, 또는 던진 `LimitError`)면 `runLoopStep`이 `pause(provider, resetAt ?? now + PROVIDER_PAUSE_UNKNOWN_RESET_MS)`를 **기다려서** 건다 — 다음 걸음의 입력이 정지를 봐야 한다. 재설정 미상 = now+1h(R2 — null은 "정지 아님"). 두 번 걸려도 무해(같은 칸 덮어쓰기). `usesProvider=false` 잡은 정지를 걸지 않는다.
7. **수동 요청은 선택 즉시·실행 전에 소비**(판정 R14·코디네이터 추가 3): DB 표지(`clearManual`) + 메모리 표지(`run:` 신호) + 그 잡의 단위 억제(`clearUnitCooldowns(id)`)를 함께 내린다. `resume:<provider>` 신호는 `clearUnitCooldowns()`(전 잡) — 종전 run_now·resume의 "사람이 지금 다시 해 보라 했다" 규율. 실행이 실패해도 같은 요청이 다시 최우선이 되지 않는다.
8. **빈손 단위(`unitId === ""`)** 는 기록·링에 세지 않고 로그도 없다(Task 4 규약 ②·코디네이터 추가 6). 단위 시작 때 이미 버킷 행을 열었으므로(13) `recordUnitEnd`가 흔적을 되돌린다 — 이 걸음이 새로 만든 행이면 지우고, 다시 연 행이면 앞 종료 시각으로 되돌린다. 대신 **그 판의 나머지에서 그 잡을 뺀다**(`drainSteps`의 exclude) — 기록이 없으니 lastRunAt이 안 움직여 라운드로빈이 같은 잡을 곧바로 또 고르고, 셈(hasWork)과 선별이 어긋난 잡 하나가 한 판을 통째로 붙잡는다. 다음 판(30초 안전망)에서 다시 후보가 된다.
9. **시간당 링 집행:** 단위 = ok·failed면 1(blocked·빈손 0), 회차 = `unitCount`(judge의 판정 수 — Task 4 "일일 총량·시간당 링 재료"; 주기 잡은 perHour가 없어 링이 없다 → 무동작). 일일 카운터 = 결과 counters의 `llmCallsOf`(llmClaude+llmCodex, usesProvider 잡만) — 기동 시드 `todayLlmCalls`와 **같은 정의**라 재시작 전후가 이어진다(판정 R35).
10. **`--once --job <id>`의 첫 걸음은 수동이다.** `--job`만으로는 조건(창·주기·상한)을 존중하므로 디버깅 손잡이가 안 된다 — 첫 1단위/1회차는 수동(정지 공급자만 존중), 이어서 그 잡을 조건대로 소진한 뒤 끝난다. 데몬 모드 `--job <id>`는 수동을 걸지 않는다(그 잡만 도는 데몬).
11. **걸음 상한(안전판):** pump 한 판 50걸음(`PUMP_STEP_CAP`), `--once` 500걸음(`ONCE_STEP_CAP`). 판정이 옳으면 닿지 않는다 — 진척 없이 ok만 내는 배선 고장이 30초 안전망 사이를 뜨겁게 돌지 않게. 닿으면 한 줄 로그.
12. **구 신호의 과도기:** Task 8·Task 10이 웹 송신자를 바꾸기 전까지 구 페이로드(`run_now`·`curate`·`resume`)는 Task 3 `parseSignal`이 null → "알 수 없는 신호 무시" 로그(데몬은 30초 안전망으로 어차피 판정한다 — 구 버튼만 Task 10까지 먹통). 코디네이터 재기동은 Task 10 이후(§7)라 운영 영향 없음.
13. **버킷 행은 단위가 도는 동안 열려 있다**(판정 R38). 걸음 순서: (수동 소비) → 행 열기(회차 = `openRound`, 버킷 = `recordUnitStart` — 둘 다 `finished_at` null) → 실행 → 닫기(`closeRound` | `recordUnitEnd`). 그래서 "진행 중"은 회차·버킷 모두 `finished_at IS NULL ∧ job = <id>` 한 술어다. 실행 배선(`run` — 정책 재독 등 DB)이 던져도 연 행은 **failed로 닫는다**(열린 채 두면 다음 기동까지 "진행 중"이 거짓으로 남는다). 대가: 단위 도중 프로세스가 죽으면 기동 복구(`abortUnfinishedRuns` — 무접촉)가 그 시간의 버킷 행을 aborted로 닫고 요약을 사유 한 칸으로 덮어, 그 시간 앞 단위들의 집계(호출 수 포함)가 사라진다. 죽음은 드물고 손실은 한 시간치(≤ perHour 단위)라 받는다; 같은 시간의 다음 단위는 aborted를 건너뛰고 새 행을 연다. 버킷 행 식별은 `summary ->> 'unitsOk' is not null`(0051 이전 행·회차 행과 가른다 — 열린 새 행은 unit_count 0이라 `unit_count > 0`으로는 못 가른다).
14. **LLM 호출 수는 러너 counters 한 곳**(판정 R35). 러너(Task 4 `trackLlm`)가 `llmClaude`·`llmCodex`·`llmFallbacks`를 결과 counters에 싣고, 기록은 counters를 합산할 뿐 따로 더하지 않는다(`RecordExtra`에 호출 칸이 없다). 데몬 쪽 호출기 감싸기(구 `countCalls`)는 두지 않는다 — 두 원천을 더하면 요약·일일 시드가 2배가 된다. 결과 공급자 칸(provenance)도 러너가 채운 값만 쓴다(Task 4 `stamp()`).

**로그 문구 규칙(이 태스크가 정본 — `tests/jobs/loop.test.ts`·`tests/notes/daemon-startup.test.ts`가 핀):**
- 걸음 한 줄: `잡 <label> — <상태 라벨> · <unit> <unitId>`(단위) 또는 `… · 처리 <unitCount>`(회차) `[· <카운터 k v·…>] [· <provider>[:<model>]] [· 사유 <error 앞 160자>] [· 수동] [· → <provider> 정지 ~<ISO>]`. 상태 라벨은 `STATUS_VOCAB[status].label` 한 벌(화면과 같은 말).
- 수동 소비: `수동 요청 소비 — <label>(창·주기·상한 무시 1단위|1회차)`.
- 한도 관찰(onLimit): `한도 관찰 — <provider> · 재설정 <ISO>` 또는 `· 재설정 미상(1시간 뒤 탐침)`.
- hasWork 실패: `잡 <label> — 할 일 세기 실패(이번 판정은 0으로 본다): <formatRunError>`.
- 기동: `데몬 시작 — 잠금 7101·채널 note_runner·안전망 30000ms·틱 60분·잡 14종 라운드로빈`(또는 `·잡 <id>만`) · `오늘 LLM 호출 N회를 일일 총량에 되살렸다(…)` · 잠금 실패·좌초·공급자 정지 3줄은 daemon-startup.ts. `--once` 끝: `--once 끝 — N걸음(더 돌 잡 없음|종료 요청|걸음 상한 — …)`.
- 유지(바이트 그대로): `신호 <payload>` · `알 수 없는 신호 무시: <payload>` · `루프 오류(대기로 복귀): …` · 잠금 상실/재획득/확인 실패 3줄 · 안전망 폴링 오류 · SIGINT/SIGTERM 2줄 · `종료`.
- 고를 잡이 없을 때(idle)·빈손 걸음은 **아무것도 찍지 않는다**(30초마다 한 줄이면 시간당 120줄 — 종전 억제 안내를 주기 1회로 줄인 것과 같은 규율).

---

- [ ] **Step 0: 선행 산출물 확인(Task 1~6)**

```bash
cd /c/Claude/Ah
git status --short                 # 기대: "?? .claude/" "?? output/"(+ 코디네이터 임시 파일)뿐
npx tsc --noEmit                   # 기대: 출력 없음
npx vitest run --maxWorkers=4 2>&1 | tail -6   # "Tests  N0 passed"·파일 수 F0 기록(Task 6 완료 시점)
grep -n "export const JOB_IDS\|export function isJobId\|export type JobRunStatus" src/jobs/ids.ts                  # 3줄
grep -n "export const JOB_META" src/jobs/registry-meta.ts; grep -n "export const STATUS_VOCAB" src/jobs/status-vocab.ts   # 각 1줄
grep -n "export async function \(loadLlmPolicy\|loadJobPolicies\|pauseProvider\|requestManual\|clearManual\|saveLlmPolicy\|saveJobPolicy\)\|export const PROVIDER_PAUSE_UNKNOWN_RESET_MS" src/jobs/policy.ts   # 8줄
grep -n "export function \(pickNextJob\|inWindow\|isPaused\|routeProvider\)" src/jobs/scheduler.ts                 # 4줄
grep -n "export class RateWindow\|resize(perHour\|export function dailyCounter" src/jobs/rate-window.ts           # 3줄
grep -n "export function jobBackoffUntil\|export type RunRowLite" src/jobs/backoff.ts                             # 2줄
grep -n "export function parseSignal\|export function formatSignal\|export type Signal" src/jobs/signals.ts      # 3줄
grep -n "export function lockHealth\|export function startSafetyPoll" src/jobs/daemon-guards.ts                  # 2줄
grep -n "export const JOB_REGISTRY" src/jobs/registry.ts                                                          # 1줄(Task 6)
grep -n "export type \(JobCtx\|JobDef\|UnitResult\|RoundResult\|CallLlm\|LlmReply\)" src/jobs/runners/types.ts   # 6줄(Task 4 — 타입 정본)
grep -n "allowedTools?: readonly string\[\]" src/jobs/runners/types.ts                                           # 1줄(CallLlm readonly — R28)
grep -n "resetAt" src/jobs/runners/types.ts                                                                       # UnitResult·RoundResult 둘 다
grep -n "llmClaude" src/jobs/runners/common.ts | head -2                                                          # trackLlm 카운터 — 호출 수 원천(R35)
grep -n "export function clearUnitCooldowns\|export function unitCooldown" src/jobs/runners/cooldown.ts          # 2줄
grep -n "export function createLlmCaller\|export type LlmCaller\|onLimit" src/jobs/llm-call.ts                   # 3줄+
grep -cE "export (type (CallLlm|LlmReply|LlmTally)|function tallyReply)" src/jobs/llm-call.ts                    # 0(R28 — 자체 선언 폐기)
```
- 하나라도 기대와 다르면(마지막 줄만 0이 기대값) 멈추고 코디네이터에게 보고(선행 태스크 미완).

- [ ] **Step 1: 실패 테스트 — `tests/jobs/run-record.test.ts`**

```ts
/**
 * 잡 실행 기록(실행 구조 리뉴얼 Task 7 · 스펙 §5) — 즉시·배치 잡은 같은 60분 버킷을 한 행에 누적하되 단위가
 * 도는 동안은 그 행을 열어 둔다(finished_at null = "진행 중" — 판정 R38). 회차 잡(주기 + judge)은 회차마다
 * 행을 **먼저** 연다(좌초 추적). LLM 호출 수는 러너 counters 한 곳(R35), blocked 요약은 고정 형상(R37).
 * PGlite로 SQL까지 본다. vitest env TZ=UTC라 로컬 자정 = UTC 자정이다(todayLlmCalls).
 */
import { describe, it, expect } from "vitest";
import { and, desc, eq, isNull } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { jobRuns } from "@/db/schema";
import { JOB_IDS, type JobId } from "@/jobs/ids";
import { JOB_META } from "@/jobs/registry-meta";
import type { UnitResult } from "@/jobs/runners/types";
import { abortUnfinishedRuns } from "@/ops/job-runs";
import {
  recordUnitStart, recordUnitEnd, openRound, closeRound, bucketStart, bucketStatus, llmCallsOf, todayLlmCalls,
  BUCKET_MS, type LimitHit,
} from "@/jobs/run-record";

const T = (hhmm: string) => new Date(`2026-09-23T${hhmm}:00Z`);
const unit = (over: Partial<UnitResult> = {}): UnitResult => ({ status: "ok", unitId: "p1", counters: {}, ...over });
const rowsOf = (db: TestDb, job: JobId) =>
  db.select().from(jobRuns).where(eq(jobRuns.job, job)).orderBy(desc(jobRuns.startedAt));
/** 단위 하나를 시작→끝까지 기록한다(데몬 걸음과 같은 두 박자). */
async function recordOne(db: TestDb, job: JobId, u: UnitResult, at: Date, limit: LimitHit | null = null) {
  const open = await recordUnitStart(db, job, at);
  return recordUnitEnd(db, open, u, { limit }, at);
}

describe("bucketStart · bucketStatus (순수)", () => {
  it("버킷은 정시 60분 — 경계는 다음 버킷", () => {
    expect(BUCKET_MS).toBe(3_600_000);
    expect(bucketStart(T("03:59"))).toEqual(T("03:00"));
    expect(bucketStart(T("04:00"))).toEqual(T("04:00"));
  });
  it.each([
    [{ unitsOk: 3, unitsFailed: 0, unitsBlocked: 0 }, "ok"],
    [{ unitsOk: 2, unitsFailed: 1, unitsBlocked: 0 }, "partial"],
    [{ unitsOk: 0, unitsFailed: 2, unitsBlocked: 0 }, "failed"],
    [{ unitsOk: 5, unitsFailed: 1, unitsBlocked: 1 }, "blocked"],
    [{ unitsOk: 0, unitsFailed: 0, unitsBlocked: 1 }, "blocked"],
  ] as const)("%o → %s (blocked > 전부 실패 > 일부 실패 > ok)", (t, want) => {
    expect(bucketStatus(t)).toBe(want);
  });
});

describe("recordUnitStart · recordUnitEnd — 단위가 도는 동안 버킷 행은 열려 있다(판정 R38)", () => {
  it("첫 단위: 시작이 행을 연다(finished_at null = 진행 중) → 끝이 집계하고 닫는다", async () => {
    const db = await createTestDb();
    const open = await recordUnitStart(db, "note", T("03:10"));
    expect(open).toMatchObject({ created: true, prevFinishedAt: null });
    // "진행 중" 술어는 회차·버킷 공통 — finished_at IS NULL ∧ job
    const running = await db.select().from(jobRuns).where(and(eq(jobRuns.job, "note"), isNull(jobRuns.finishedAt)));
    expect(running).toHaveLength(1);
    expect(running[0]).toMatchObject({ id: open.runId, startedAt: T("03:10"), unitCount: 0 });
    const r = await recordUnitEnd(db, open,
      unit({ counters: { deposited: 2, llmClaude: 2, llmCodex: 0, llmFallbacks: 0 }, provider: "claude", model: "opus" }),
      { limit: null }, T("03:12"));
    expect(r).toEqual({ runId: open.runId, status: "ok", unitCount: 1 });
    const [row] = await rowsOf(db, "note");
    expect(row).toMatchObject({
      startedAt: T("03:10"), finishedAt: T("03:12"), unitCount: 1, status: "ok", ok: true, provider: "claude", model: "opus",
    });
    expect(row.summary).toMatchObject({ deposited: 2, llmClaude: 2, unitsOk: 1, unitsFailed: 0, unitsBlocked: 0, lastUnitId: "p1" });
    expect(await abortUnfinishedRuns(db)).toBe(0); // 닫힌 뒤에는 좌초 종결 대상이 아니다
  });

  it("같은 버킷의 다음 단위 — 같은 행을 다시 열었다(진행 중) 닫는다 · unit_count +1 · counters 합산(llm 칸도 러너 값 그대로) · 공급자/모델은 최신", async () => {
    const db = await createTestDb();
    const a = await recordOne(db, "note",
      unit({ counters: { deposited: 2, llmClaude: 2 }, provider: "claude", model: "opus" }), T("03:10"));
    const open = await recordUnitStart(db, "note", T("03:40"));
    expect(open).toEqual({ runId: a!.runId, created: false, prevFinishedAt: T("03:10") });
    expect((await rowsOf(db, "note"))[0].finishedAt).toBeNull(); // 다시 열림 = 진행 중
    const b = await recordUnitEnd(db, open,
      unit({ unitId: "p2", counters: { deposited: 1, autoApplied: 1, llmCodex: 1, llmFallbacks: 1 }, provider: "codex", model: "gpt-6-astra" }),
      { limit: null }, T("03:41"));
    expect(b).toMatchObject({ runId: a!.runId, unitCount: 2 });
    const rows = await rowsOf(db, "note");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      startedAt: T("03:10"), finishedAt: T("03:41"), unitCount: 2, provider: "codex", model: "gpt-6-astra",
    });
    expect(rows[0].summary).toMatchObject({
      deposited: 3, autoApplied: 1, llmClaude: 2, llmCodex: 1, llmFallbacks: 1, unitsOk: 2, lastUnitId: "p2",
    });
  });

  it("공급자를 싣지 않은 단위는 앞선 공급자 칸을 지우지 않는다", async () => {
    const db = await createTestDb();
    await recordOne(db, "enrich", unit({ provider: "claude", model: "sonnet" }), T("03:10"));
    await recordOne(db, "enrich", unit({ unitId: "c2" }), T("03:20"));
    const [row] = await rowsOf(db, "enrich");
    expect(row).toMatchObject({ unitCount: 2, provider: "claude", model: "sonnet" });
  });

  it("다음 버킷·다른 잡은 다른 행", async () => {
    const db = await createTestDb();
    await recordOne(db, "note", unit(), T("03:10"));
    await recordOne(db, "note", unit(), T("04:05"));
    await recordOne(db, "enrich", unit(), T("03:20"));
    expect(await rowsOf(db, "note")).toHaveLength(2);
    expect(await rowsOf(db, "enrich")).toHaveLength(1);
  });

  it("status — 일부 실패 partial(사유 lastError) · 전부 실패 failed · 한도 하나라도 blocked(재개 뒤 성공해도 남는다)", async () => {
    const db = await createTestDb();
    await recordOne(db, "note", unit(), T("03:00"));
    await recordOne(db, "note", unit({ status: "failed", unitId: "p2", error: "parse" }), T("03:05"));
    const [n] = await rowsOf(db, "note");
    expect(n).toMatchObject({ status: "partial", ok: false });
    expect(n.summary).toMatchObject({ unitsOk: 1, unitsFailed: 1, lastError: "parse" });
    expect(n.summary).not.toHaveProperty("error"); // 버킷은 "행 전체 예외" 키를 쓰지 않는다(계약 해석 2)

    await recordOne(db, "enrich", unit({ status: "failed", error: "x" }), T("03:00"));
    expect((await rowsOf(db, "enrich"))[0]).toMatchObject({ status: "failed", ok: false });

    const reset = T("08:00");
    await recordOne(db, "suggest", unit(), T("03:00"));
    await recordOne(db, "suggest",
      unit({ status: "blocked", error: "한도(claude · 재설정 …)", provider: "claude", resetAt: reset }), T("03:10"),
      { provider: "claude", resetAt: reset });
    await recordOne(db, "suggest", unit(), T("03:20"));
    const [s] = await rowsOf(db, "suggest");
    expect(s).toMatchObject({ status: "blocked", ok: false, unitCount: 3 });
    expect(s.summary).toMatchObject({ unitsOk: 2, unitsBlocked: 1, blockedReason: "limit:claude", resetAt: reset.toISOString() });
  });

  it("blocked 요약은 고정 형상 { blockedReason: \"limit:<provider>\", resetAt: ISO|null }(판정 R37) — 한도 문장은 싣지 않고, 한도 사실 없는 blocked는 배선 고장", async () => {
    const db = await createTestDb();
    await recordOne(db, "enrich",
      unit({ status: "blocked", error: "한도(codex · 재설정 미상)", provider: "codex" }), T("03:00"),
      { provider: "codex", resetAt: null });
    const [row] = await rowsOf(db, "enrich");
    expect(row.summary).toMatchObject({ blockedReason: "limit:codex", resetAt: null }); // resetAt null = 화면 "재개 예정(추정)"
    expect(JSON.stringify(row.summary)).not.toContain("한도(");
    const open = await recordUnitStart(db, "enrich", T("03:05"));
    await expect(recordUnitEnd(db, open, unit({ status: "blocked" }), { limit: null }, T("03:05"))).rejects.toThrow(/limit/);
  });

  it("빈손 단위(unitId \"\")는 흔적을 남기지 않는다 — 새로 연 행은 지우고, 다시 연 행은 앞 종료 시각으로 되돌린다", async () => {
    const db = await createTestDb();
    const first = await recordUnitStart(db, "note", T("03:00"));
    await expect(recordUnitEnd(db, first, unit({ unitId: "" }), { limit: null }, T("03:00"))).resolves.toBeNull();
    expect(await rowsOf(db, "note")).toHaveLength(0);
    await recordOne(db, "note", unit(), T("03:10"));
    const again = await recordUnitStart(db, "note", T("03:20"));
    await recordUnitEnd(db, again, unit({ unitId: "" }), { limit: null }, T("03:20"));
    const rows = await rowsOf(db, "note");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ finishedAt: T("03:10"), unitCount: 1 });
  });

  it("버킷 행이 아닌 행(summary에 unitsOk 없음 — 0051 이전·회차 모양)과 aborted 행에는 얹지 않는다", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      { job: "note", startedAt: T("03:00"), finishedAt: T("03:01"), ok: true, status: "ok" as const, summary: { deposited: 5 } },
      { job: "enrich", startedAt: T("03:00"), finishedAt: T("03:02"), ok: false, status: "aborted" as const, unitCount: 1,
        summary: { reason: "runner restarted" } },
    ]);
    await recordOne(db, "note", unit(), T("03:30"));
    await recordOne(db, "enrich", unit(), T("03:30"));
    expect(await rowsOf(db, "note")).toHaveLength(2);
    expect(await rowsOf(db, "enrich")).toHaveLength(2);
  });

  it("단위 도중 죽으면 기동 복구가 열린 버킷 행을 aborted로 닫고, 같은 시간의 다음 단위는 새 행을 연다", async () => {
    const db = await createTestDb();
    await recordOne(db, "note", unit(), T("03:10"));
    await recordUnitStart(db, "note", T("03:20")); // 여기서 프로세스가 죽었다
    expect(await abortUnfinishedRuns(db)).toBe(1);
    await recordOne(db, "note", unit({ unitId: "p2" }), T("03:40"));
    const rows = await rowsOf(db, "note");
    expect(rows.map((r) => r.status)).toEqual(["ok", "aborted"]);
    expect(rows[0]).toMatchObject({ startedAt: T("03:40"), unitCount: 1 });
  });
});

describe("openRound · closeRound — 회차 잡(주기 + judge)은 1회차 = 1행", () => {
  it("열린 회차는 finished_at null — 그 사이 죽으면 기동 복구가 aborted로 닫는다(백오프 재료)", async () => {
    const db = await createTestDb();
    const id = await openRound(db, "curate", T("03:00"));
    const [row] = await rowsOf(db, "curate");
    expect(row).toMatchObject({ id, startedAt: T("03:00"), finishedAt: null, ok: false, unitCount: 0 });
    expect(await abortUnfinishedRuns(db)).toBe(1);
  });

  it("닫기 — status·unit_count·counters(llm 칸은 러너 값 그대로 — 따로 더하지 않는다, R35)·공급자/모델", async () => {
    const db = await createTestDb();
    const id = await openRound(db, "curate", T("03:00"));
    await closeRound(db, id,
      { status: "ok", unitCount: 3, counters: { merged: 1, calls: 2, llmClaude: 2, llmCodex: 0, llmFallbacks: 0 }, provider: "claude", model: "opus" },
      { limit: null }, T("03:05"));
    const [row] = await rowsOf(db, "curate");
    expect(row).toMatchObject({ finishedAt: T("03:05"), status: "ok", ok: true, unitCount: 3, provider: "claude", model: "opus" });
    expect(row.summary).toEqual({ merged: 1, calls: 2, llmClaude: 2, llmCodex: 0, llmFallbacks: 0 });
  });

  it("partial·failed는 error를, blocked는 고정 형상 blockedReason·resetAt만(판정 R37)", async () => {
    const db = await createTestDb();
    const reset = T("09:00");
    const s2 = await openRound(db, "s2", T("03:00"));
    await closeRound(db, s2, { status: "partial", unitCount: 40, counters: { done: 40 }, error: "S2 429" }, { limit: null }, T("03:30"));
    const cwc = await openRound(db, "cwc", T("03:00"));
    await closeRound(db, cwc, { status: "failed", unitCount: 0, counters: {}, error: "boom" }, { limit: null }, T("03:01"));
    const cur = await openRound(db, "curate", T("03:00"));
    await closeRound(db, cur,
      { status: "blocked", unitCount: 0, counters: {}, provider: "claude", error: "한도(claude · 재설정 …)" },
      { limit: { provider: "claude", resetAt: reset } }, T("03:02"));
    expect((await rowsOf(db, "s2"))[0]).toMatchObject({ status: "partial", ok: false, unitCount: 40, summary: { done: 40, error: "S2 429" } });
    expect((await rowsOf(db, "cwc"))[0]).toMatchObject({ status: "failed", ok: false, summary: { error: "boom" } });
    const [c] = await rowsOf(db, "curate");
    expect(c).toMatchObject({ status: "blocked", ok: false, provider: "claude" });
    expect(c.summary).toEqual({ blockedReason: "limit:claude", resetAt: reset.toISOString() });
  });
});

describe("llmCallsOf · todayLlmCalls — '오늘 호출'의 한 정의(판정 R35 — 데몬 시드·화면 공용)", () => {
  it("llmCallsOf — llmClaude+llmCodex(숫자 칸만 · 폴백 수는 답한 공급자 칸의 부분집합이라 안 더한다)", () => {
    expect(llmCallsOf({ llmClaude: 2, llmCodex: 1, llmFallbacks: 1, deposited: 9 })).toBe(3);
    expect(llmCallsOf({ llmClaude: "2", reason: "runner restarted" })).toBe(0);
    expect(llmCallsOf({})).toBe(0);
  });

  it("로컬 자정 이후 시작한 공급자 잡 행만 — 어제 행·공급자를 안 쓰는 잡 행은 빼고, 열린 행도 센다", async () => {
    const db = await createTestDb();
    const NON_PROVIDER = JOB_IDS.find((id) => !JOB_META[id].usesProvider)!;
    await db.insert(jobRuns).values([
      { job: "note", startedAt: T("02:00"), finishedAt: T("02:10"), ok: true, status: "ok" as const, unitCount: 2,
        summary: { llmClaude: 2, llmCodex: 1, llmFallbacks: 1, unitsOk: 2 } },
      { job: "curate", startedAt: T("01:00"), summary: { llmClaude: 1 } }, // 열린 회차
      { job: "note", startedAt: new Date("2026-09-22T22:00:00Z"), finishedAt: new Date("2026-09-22T22:10:00Z"),
        ok: true, status: "ok" as const, unitCount: 1, summary: { llmClaude: 9 } }, // 어제 22시
      { job: NON_PROVIDER, startedAt: T("02:30"), finishedAt: T("02:31"), ok: true, status: "ok" as const,
        summary: { llmClaude: 5 } }, // 방어 — 공급자 잡이 아니면 칸이 있어도 안 센다
    ]);
    expect(await todayLlmCalls(db, T("03:00"))).toBe(4);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run --maxWorkers=4 tests/jobs/run-record.test.ts`
Expected: FAIL — `Error: Failed to resolve import "@/jobs/run-record" from "tests/jobs/run-record.test.ts". Does the file exist?`

- [ ] **Step 3: 최소 구현 — `src/jobs/run-record.ts`**

```ts
/**
 * 잡 실행 기록(실행 구조 리뉴얼 §5 · Task 7) — job_runs에 "무엇을 어떻게" 남기나의 한 자리.
 *
 * 왜 두 갈래인가:
 *   · 한 단위 잡(note·suggest·enrich·verify.*)은 라운드로빈으로 **1단위씩** 돈다. 단위마다 행을 만들면
 *     노트 백로그 100편이 이력 100행이 되어 표가 그 한 잡으로 덮인다(§5 "행 폭증 방지"). 그래서 같은 잡의
 *     같은 60분 버킷은 **한 행**에 누적한다 — unit_count +1, 카운터 합산, provider/model은 최신값(실제로
 *     답한 값 — §3).
 *   · 회차 잡(주기 잡 curate·수확 6종 + judge — 레지스트리에서 runRound를 가진 잡)은 1회차 = 1행이다. 회차는
 *     수 분을 돌 수 있어 **시작 전에** 행을 연다(finished_at null). 그 사이 프로세스가 죽으면 다음 기동의
 *     abortUnfinishedRuns가 aborted로 닫고, 그 aborted가 연속 실패로 세어져 백오프가 선다(재기동 증폭
 *     방지 — 종전 curateDue 규율 그대로).
 *
 * 버킷 행도 단위가 **도는 동안은 열려 있다**(판정 R38): recordUnitStart가 그 시간의 버킷 행을 새로 열거나
 * 다시 열고(finished_at null), recordUnitEnd가 집계를 더해 닫는다. 그래야 화면의 "진행 중"과 저자/기관 상세의
 * "러너 실행 중"이 회차·버킷을 가리지 않고 `finished_at IS NULL ∧ job = …` 한 술어로 선다(끝난 뒤에만 쓰면
 * 버킷 잡은 "진행 중"이 영영 안 뜬다). 대가: 단위 도중 프로세스가 죽으면 기동 복구가 그 시간의 버킷 행을
 * 통째로 aborted로 닫고 요약을 사유 한 칸으로 덮는다 — 그 시간 앞 단위들의 집계가 사라진다. 죽음은 드물고
 * 손실은 한 시간치라 받는다; 같은 시간의 다음 단위는 aborted를 건너뛰고 새 행을 연다.
 *
 * LLM 호출 수(판정 R35): 원천은 **러너 counters 한 곳**(llmClaude·llmCodex·llmFallbacks — Task 4 trackLlm).
 * 여기는 counters를 합산할 뿐 따로 더하지 않는다(두 원천을 더하면 요약과 일일 시드가 2배가 된다). "오늘 호출"
 * = todayLlmCalls 한 정의 — 데몬 기동 시드(state.ts seedDailyCounter)와 화면(Task 8 view.ts)이 같이 쓴다.
 *
 * blocked 요약(판정 R37): `{ blockedReason: "limit:<provider>", resetAt: ISO | null }` 고정 형상. 화면의
 * "재개 예정(추정)"은 resetAt null로 판정한다. 사람이 읽는 한도 문장(Task 4 limitReason)은 공급자·시각에서
 * 다시 만들어지므로 싣지 않는다.
 *
 * 버킷 status(§5 어휘): 하나라도 blocked → blocked(그 시간의 가장 중요한 사실은 "공급자가 막혔다") ·
 * ok 0 ∧ 실패 → failed · 일부 실패 → partial · 그 밖 ok. `ok` boolean은 status==="ok"에서 파생해 동기
 * 기록한다(§4 — 컬럼 삭제는 이월).
 */
import { and, desc, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { jobRuns, type LlmProvider } from "@/db/schema";
import { JOB_IDS, type JobId, type JobRunStatus } from "@/jobs/ids";
import { JOB_META } from "@/jobs/registry-meta";
import type { RoundResult, UnitResult } from "@/jobs/runners/types";

/** 묶음 버킷 = 시계 기준 60분(UTC epoch 정시 — KST는 정수 시간 차라 로컬 정시와도 맞는다). */
export const BUCKET_MS = 60 * 60_000;

export function bucketStart(now: Date): Date {
  return new Date(Math.floor(now.getTime() / BUCKET_MS) * BUCKET_MS);
}

/** 버킷 행의 단위 집계 칸. */
export type UnitTally = { unitsOk: number; unitsFailed: number; unitsBlocked: number };

/** blocked 사유 고정 어휘(판정 R37) — 화면이 이 값으로 공급자별 최신 정지 행을 찾는다. */
export type BlockedReason = `limit:${LlmProvider}`;

/** 버킷 행 summary의 고정 칸 — 여기에 잡마다 다른 러너 counters 합산 칸(llmClaude·llmCodex·llmFallbacks
 *  포함)이 더해진다. 소비자는 Task 8 summarizeRun. */
export type BucketRunSummary = UnitTally & {
  lastUnitId: string;
  /** 가장 최근에 실패한 단위의 사유. `error`가 아닌 이유: `error`는 "행 전체가 예외로 끝났다"는 키다. */
  lastError?: string;
  /** blocked 단위가 있었으면 — 고정 형상(R37). */
  blockedReason?: BlockedReason;
  resetAt?: string | null;
};

/** 카운터 합산이 건드리지 않는 고정 칸 — 러너 카운터가 우연히 같은 이름을 내도 집계가 오염되지 않게. */
const RESERVED = new Set<string>([
  "unitsOk", "unitsFailed", "unitsBlocked", "lastUnitId", "lastError", "blockedReason", "resetAt", "error",
]);

export function bucketStatus(t: UnitTally): JobRunStatus {
  if (t.unitsBlocked > 0) return "blocked";
  if (t.unitsFailed > 0 && t.unitsOk === 0) return "failed";
  if (t.unitsFailed > 0) return "partial";
  return "ok";
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** 숫자 카운터 합산. prev는 DB jsonb(과거 행 포함)라 방어적으로 읽고, 고정 칸·비숫자는 더하지 않는다. */
export function addCounters(
  prev: Record<string, unknown>,
  ...adds: Record<string, number>[]
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...prev };
  for (const add of adds) {
    for (const [k, v] of Object.entries(add)) {
      if (RESERVED.has(k) || typeof v !== "number" || !Number.isFinite(v)) continue;
      out[k] = num(out[k]) + v;
    }
  }
  return out;
}

/** 한도 사실 — 어느 공급자가 언제 풀리나(resetAt null = 미상: 정지는 now+1h 탐침, 요약은 resetAt null). */
export type LimitHit = { provider: LlmProvider; resetAt: Date | null };

/** 기록 부가 정보 — 이 단위/회차가 한도로 막혔으면 그 사실(blocked면 필수). 호출 수 칸은 없다(R35). */
export type RecordExtra = { limit: LimitHit | null };

/** blocked 고정 형상(R37). 한도 사실 없이 blocked를 기록하려 하면 배선 고장 — 추정 표시 재료가 조용히 비지 않게 던진다. */
function blockedFields(limit: LimitHit | null): { blockedReason: BlockedReason; resetAt: string | null } {
  if (!limit) throw new Error("blocked 기록에는 limit(공급자·재설정 시각)이 필요하다 — 걸음 배선 고장");
  return { blockedReason: `limit:${limit.provider}`, resetAt: limit.resetAt ? limit.resetAt.toISOString() : null };
}

/** LLM 호출 수 한 정의 — llmClaude+llmCodex(숫자 칸만). llmFallbacks는 더하지 않는다: 폴백 호출은 이미
 *  답한 공급자 칸에 세어져 있다(부분집합). 러너 결과 counters와 job_runs summary 양쪽에 쓴다. */
export function llmCallsOf(counters: Record<string, unknown>): number {
  return num(counters.llmClaude) + num(counters.llmCodex);
}

/** 오늘(로컬 자정 이후 시작한 행) usesProvider 잡들의 LLM 호출 수 합 — 일일 총량의 "오늘 쓴 양"(R35).
 *  열린 행(진행 중 회차)도 센다. 자정은 Task 3 dailyCounter와 같은 프로세스 로컬 시계다. */
export async function todayLlmCalls(db: Db, now: Date = new Date()): Promise<number> {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const providerJobs = JOB_IDS.filter((id) => JOB_META[id].usesProvider);
  const rows = await db.select({ summary: jobRuns.summary }).from(jobRuns)
    .where(and(gte(jobRuns.startedAt, midnight), inArray(jobRuns.job, providerJobs)));
  return rows.reduce((n, r) => n + llmCallsOf(r.summary ?? {}), 0);
}

/** 버킷 행 표지 — summary에 unitsOk 칸이 있는 행만 버킷 행이다. 0051 이전 행·회차 행과 가른다(열린 새
 *  버킷 행은 unit_count 0이라 unit_count로는 못 가른다). */
const IS_BUCKET_ROW = sql`${jobRuns.summary} ->> 'unitsOk' is not null`;
const EMPTY_BUCKET: BucketRunSummary = { unitsOk: 0, unitsFailed: 0, unitsBlocked: 0, lastUnitId: "" };

/** 진행 중 단위의 손잡이 — recordUnitEnd가 받는다. created·prevFinishedAt은 빈손 단위의 되돌리기 재료. */
export type OpenUnit = { runId: string; created: boolean; prevFinishedAt: Date | null };

/** 단위 시작 — 그 잡의 현재 60분 버킷 행을 다시 열거나(finished_at null) 없으면 연다(R38). */
export async function recordUnitStart(db: Db, jobId: JobId, now: Date = new Date()): Promise<OpenUnit> {
  const from = bucketStart(now);
  // aborted 제외: 좌초로 닫힌 행을 되살려 쓰면 "그 시간에 프로세스가 죽었다"는 사실이 지워진다.
  const [row] = await db.select({ id: jobRuns.id, finishedAt: jobRuns.finishedAt }).from(jobRuns)
    .where(and(
      eq(jobRuns.job, jobId),
      gte(jobRuns.startedAt, from),
      lt(jobRuns.startedAt, new Date(from.getTime() + BUCKET_MS)),
      IS_BUCKET_ROW,
      ne(jobRuns.status, "aborted"),
    ))
    .orderBy(desc(jobRuns.startedAt))
    .limit(1);
  if (row) {
    await db.update(jobRuns).set({ finishedAt: null }).where(eq(jobRuns.id, row.id));
    return { runId: row.id, created: false, prevFinishedAt: row.finishedAt };
  }
  const [ins] = await db.insert(jobRuns).values({
    job: jobId, startedAt: now, finishedAt: null, unitCount: 0, status: "ok", ok: false, summary: { ...EMPTY_BUCKET },
  }).returning({ id: jobRuns.id });
  return { runId: ins.id, created: true, prevFinishedAt: null };
}

/** 단위 끝 — 결과를 버킷 행에 누적하고 닫는다. 빈손(unitId "")이면 흔적을 되돌리고 null(Task 4 규약 ②). */
export async function recordUnitEnd(
  db: Db, open: OpenUnit, u: UnitResult, extra: RecordExtra, now: Date = new Date(),
): Promise<{ runId: string; status: JobRunStatus; unitCount: number } | null> {
  if (u.unitId === "") {
    // 이 걸음이 만든 행이면 지우고, 다시 연 행이면 앞 종료 시각으로 되돌린다 — 빈손은 이력·"진행 중"에 남지 않는다.
    if (open.created) await db.delete(jobRuns).where(eq(jobRuns.id, open.runId));
    else await db.update(jobRuns).set({ finishedAt: open.prevFinishedAt }).where(eq(jobRuns.id, open.runId));
    return null;
  }
  const [row] = await db.select().from(jobRuns).where(eq(jobRuns.id, open.runId)).limit(1);
  if (!row) throw new Error(`버킷 행 ${open.runId}이 없다 — 단위 시작 기록이 사라졌다`);
  const prev: Record<string, unknown> = row.summary ?? {};
  const tally: UnitTally = {
    unitsOk: num(prev.unitsOk) + (u.status === "ok" ? 1 : 0),
    unitsFailed: num(prev.unitsFailed) + (u.status === "failed" ? 1 : 0),
    unitsBlocked: num(prev.unitsBlocked) + (u.status === "blocked" ? 1 : 0),
  };
  const status = bucketStatus(tally);
  const summary: Record<string, unknown> = { ...addCounters(prev, u.counters), ...tally, lastUnitId: u.unitId };
  if (u.status === "failed") summary.lastError = (u.error ?? "사유 미상").slice(0, 300);
  if (u.status === "blocked") Object.assign(summary, blockedFields(extra.limit));
  // 공급자 칸은 "마지막으로 답한 값" — 공급자를 싣지 않은 단위는 앞 값을 지우지 않는다.
  const provider = u.provider ?? row.provider ?? null;
  const model = u.provider != null ? (u.model ?? null) : (row.model ?? null);
  const unitCount = row.unitCount + 1;
  await db.update(jobRuns)
    .set({ finishedAt: now, unitCount, status, ok: status === "ok", summary, provider, model })
    .where(eq(jobRuns.id, row.id));
  return { runId: row.id, status, unitCount };
}

/** 회차 행을 연다(finished_at null — 좌초 추적). status 기본 'ok'·ok false는 종전 recordRun과 같다. */
export async function openRound(db: Db, jobId: JobId, now: Date = new Date()): Promise<string> {
  const [ins] = await db.insert(jobRuns).values({ job: jobId, startedAt: now }).returning({ id: jobRuns.id });
  return ins.id;
}

/** 회차 행을 결과로 닫는다. partial·failed 사유는 `error`(스펙 §2·Task 5), blocked는 고정 형상(R37)만. */
export async function closeRound(
  db: Db, runId: string, r: RoundResult, extra: RecordExtra, now: Date = new Date(),
): Promise<void> {
  const summary: Record<string, unknown> = addCounters({}, r.counters);
  if (r.status === "blocked") Object.assign(summary, blockedFields(extra.limit));
  else if (r.error) summary.error = r.error.slice(0, 300);
  await db.update(jobRuns).set({
    finishedAt: now, status: r.status, ok: r.status === "ok", unitCount: r.unitCount, summary,
    provider: r.provider ?? null, model: r.model ?? null,
  }).where(eq(jobRuns.id, runId));
}
```

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run --maxWorkers=4 tests/jobs/run-record.test.ts`
Expected: PASS — `Tests  20 passed (20)`

- [ ] **Step 5: 커밋**

```bash
cat > .git/T7-MSG <<'EOF'
feat(jobs): 잡 실행 기록 run-record — 버킷 행은 단위 동안 열고 60분 한 행에 누적, 회차 잡은 회차 행을 먼저 연다

- recordUnitStart/recordUnitEnd: 단위 시작에 그 시간 버킷 행을 열고(finished_at null = 진행 중) 끝에 누적·닫기
  빈손 단위는 흔적 되돌림 · 좌초(aborted) 행·버킷 아닌 행에는 얹지 않는다
- 버킷 status: blocked > 전부 실패 failed > 일부 실패 partial > ok (사유 키는 lastError — error는 행 전체 예외)
- blocked 요약은 고정 형상 { blockedReason: "limit:<provider>", resetAt: ISO|null } — 화면 추정 표시의 재료
- LLM 호출 수는 러너 counters 한 곳 — llmCallsOf·todayLlmCalls(데몬 시드·화면 공용 "오늘 호출")
- openRound/closeRound: 회차 잡(주기 + judge)은 시작 전에 행을 열어 좌초(aborted)가 백오프 재료로 남는다

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git add src/jobs/run-record.ts tests/jobs/run-record.test.ts
git commit -F .git/T7-MSG
```

- [ ] **Step 6: 실패 테스트 — `tests/jobs/state.test.ts`**

```ts
/**
 * 스케줄러 입력 조립(실행 구조 리뉴얼 Task 7) — 정책 두 표·job_runs·hasWork·메모리가 SchedulerInput으로
 * 모이는 자리(PGlite). 판정(pickNextJob)은 Task 3 표 테스트가 본다 — 여기는 "판정이 보는 값이 사실인가".
 * vitest env TZ=UTC라 로컬 시 = UTC 시다(창·자정 판정).
 */
import { beforeEach, describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { jobRuns } from "@/db/schema";
import { JOB_IDS, type JobId, type JobRunStatus } from "@/jobs/ids";
import { JOB_META } from "@/jobs/registry-meta";
import { requestManual, saveJobPolicy, saveLlmPolicy, pauseProvider, loadJobPolicies } from "@/jobs/policy";
import { jobBackoffUntil } from "@/jobs/backoff";
import { unitCooldown, clearUnitCooldowns } from "@/jobs/runners/cooldown";
import { todayLlmCalls } from "@/jobs/run-record";
import {
  buildSchedulerInput, createDaemonMemory, consumeManual, noteStep, seedDailyCounter, runFactsOf,
  pausedProviders, JOB_TICK_MS, type RunFactRow, type InputRegistry,
} from "@/jobs/state";

const NOW = new Date("2026-09-23T03:00:00Z");
const H = 3_600_000;
const ago = (h: number) => new Date(NOW.getTime() - h * H);
/** usesProvider=false 비주기 잡(judge — Ollama). 이름을 박지 않고 메타에서 찾는다. */
const OLLAMA_JOB = JOB_IDS.find((id) => !JOB_META[id].usesProvider && JOB_META[id].mode !== "periodic")!;
/** 회차 잡 = 레지스트리에서 runRound를 가진 잡(주기 잡 + judge — Task 4 디스패치 규약). */
const ROUND = (id: JobId) => JOB_META[id].mode === "periodic" || id === "judge";

function fakeRegistry(work: Partial<Record<JobId, number>> = {}, seen: JobId[] = []): InputRegistry {
  return Object.fromEntries(JOB_IDS.map((id) => [id, {
    hasWork: async () => { seen.push(id); return work[id] ?? 0; },
    ...(ROUND(id) ? { runRound: async () => { throw new Error("입력 조립은 실행하지 않는다"); } } : {}),
  }])) as InputRegistry;
}
const byId = <T extends { id: JobId }>(jobs: T[], id: JobId): T => jobs.find((j) => j.id === id)!;

beforeEach(() => { clearUnitCooldowns(); });

describe("buildSchedulerInput", () => {
  it("빈 DB — 14잡 전부 · 메타 기본 정책 · 이력 없음 · 창 종일 · 정지 없음 · 총량 없음", async () => {
    const db = await createTestDb();
    const s = await buildSchedulerInput(db, createDaemonMemory(), { now: NOW, registry: fakeRegistry() });
    expect(s.jobs.map((j) => j.id)).toEqual([...JOB_IDS]);
    const note = byId(s.jobs, "note");
    expect(note).toMatchObject({ lastRunAt: null, lastOkAt: null, backoffUntil: null, manual: false, hasWork: 0 });
    expect(note.rateRemaining).toBe(JOB_META.note.defaults.perHour);
    expect(byId(s.jobs, "curate").rateRemaining).toBe(Number.POSITIVE_INFINITY);
    expect(s).toMatchObject({ now: NOW, inWindow: true, paused: { claude: null, codex: null }, dailyRemaining: null, signals: [] });
  });

  it("hasWork — 셈이 그대로 실린다 · 꺼진 잡은 세지 않는다(수동 요청이면 센다)", async () => {
    const db = await createTestDb();
    await saveJobPolicy(db, "enrich", { enabled: false });
    await saveJobPolicy(db, "suggest", { enabled: false });
    await requestManual(db, "suggest");
    const seen: JobId[] = [];
    const s = await buildSchedulerInput(db, createDaemonMemory(),
      { now: NOW, registry: fakeRegistry({ note: 7, enrich: 4, suggest: 2 }, seen) });
    expect(byId(s.jobs, "note").hasWork).toBe(7);
    expect(byId(s.jobs, "enrich").hasWork).toBe(0);
    expect(seen).not.toContain("enrich");
    expect(byId(s.jobs, "suggest")).toMatchObject({ hasWork: 2, manual: true });
  });

  it("판정 R8 — 주기 잡은 도래 전이면 세지 않는다(수동이면 센다) · 이력 없음 = 도래", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      { job: "authors", startedAt: ago(24), finishedAt: ago(23), ok: true, status: "ok" as const },
      { job: "cwc", startedAt: ago(24), finishedAt: ago(23), ok: true, status: "ok" as const },
    ]);
    await requestManual(db, "cwc");
    const seen: JobId[] = [];
    const s = await buildSchedulerInput(db, createDaemonMemory(),
      { now: NOW, registry: fakeRegistry({ authors: 5, cwc: 1, github: 1 }, seen) });
    expect(seen).not.toContain("authors"); // 어제 성공 — 7일 주기 미도래(authors hasWork는 표 6개 전량 로드)
    expect(byId(s.jobs, "authors").hasWork).toBe(0);
    expect(byId(s.jobs, "cwc").hasWork).toBe(1);    // 미도래지만 수동
    expect(byId(s.jobs, "github").hasWork).toBe(1); // 이력 없음 = 도래
  });

  it("판정 R8 — 배치 잡은 창 밖이면 세지 않는다(창을 안 보는 잡은 센다)", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { windowStartHour: 1, windowEndHour: 5 });
    const seen: JobId[] = [];
    const s = await buildSchedulerInput(db, createDaemonMemory(),
      { now: new Date("2026-09-23T06:00:00Z"), registry: fakeRegistry({ enrich: 3, [OLLAMA_JOB]: 2 }, seen) });
    expect(s.inWindow).toBe(false);
    expect(JOB_META.enrich.usesWindow).toBe(true);
    expect(byId(s.jobs, "enrich").hasWork).toBe(0);
    expect(seen).not.toContain("enrich");
    expect(JOB_META[OLLAMA_JOB].usesWindow).toBe(false);
    expect(byId(s.jobs, OLLAMA_JOB).hasWork).toBe(2);
  });

  it("판정 R8 — 배치 잡은 시간당 상한을 다 쓰면 세지 않는다", async () => {
    const db = await createTestDb();
    await saveJobPolicy(db, "enrich", { perHour: 1 });
    const mem = createDaemonMemory();
    const seen: JobId[] = [];
    await buildSchedulerInput(db, mem, { now: NOW, registry: fakeRegistry({ enrich: 3 }) }); // 링 생성
    noteStep(mem, "enrich", { units: 1, calls: 1 }, NOW);
    const s = await buildSchedulerInput(db, mem, { now: NOW, registry: fakeRegistry({ enrich: 3 }, seen) });
    expect(byId(s.jobs, "enrich")).toMatchObject({ rateRemaining: 0, hasWork: 0 });
    expect(seen).not.toContain("enrich");
  });

  it("hasWork가 던지면 그 잡만 0 + 로그 — 한 잡의 질의 고장이 판정 전체를 멈추지 않는다", async () => {
    const db = await createTestDb();
    const reg = fakeRegistry({ note: 3 });
    reg.suggest = { hasWork: async () => { throw new Error("boom"); } };
    const logs: string[] = [];
    const s = await buildSchedulerInput(db, createDaemonMemory(), { now: NOW, registry: reg, log: (m) => { logs.push(m); } });
    expect(byId(s.jobs, "suggest").hasWork).toBe(0);
    expect(byId(s.jobs, "note").hasWork).toBe(3);
    expect(logs.some((l) => l.includes(JOB_META.suggest.label) && l.includes("boom"))).toBe(true);
  });

  it("신호는 꺼내며 비우고, run:<id>는 소비될 때까지 수동 표지로 남긴다", async () => {
    const db = await createTestDb();
    const mem = createDaemonMemory();
    mem.signals.push({ kind: "run", jobId: "curate" }, { kind: "tick" });
    const s = await buildSchedulerInput(db, mem, { now: NOW, registry: fakeRegistry() });
    expect(s.signals).toEqual([{ kind: "run", jobId: "curate" }, { kind: "tick" }]);
    expect(mem.signals).toEqual([]);
    expect(byId(s.jobs, "curate").manual).toBe(true);
    const again = await buildSchedulerInput(db, mem, { now: NOW, registry: fakeRegistry() });
    expect(again.signals).toEqual([]);
    expect(byId(again.jobs, "curate").manual).toBe(true); // NOTIFY는 한 번뿐이어도 요청은 소비 전까지 산다
  });

  it("resume:<provider> 신호는 모든 잡의 단위 억제를 비운다(사람이 '지금 다시'라고 했다)", async () => {
    const db = await createTestDb();
    const mem = createDaemonMemory();
    unitCooldown("note").add("p1", NOW);
    unitCooldown("enrich").add("concept:x", NOW);
    mem.signals.push({ kind: "resume", provider: "claude" });
    await buildSchedulerInput(db, mem, { now: NOW, registry: fakeRegistry() });
    expect(unitCooldown("note").shouldSkip("p1", NOW)).toBe(false);
    expect(unitCooldown("enrich").shouldSkip("concept:x", NOW)).toBe(false);
  });

  it("수동 소비 — DB 표지·메모리 표지·그 잡의 단위 억제를 함께 내린다(판정 R14)", async () => {
    const db = await createTestDb();
    const mem = createDaemonMemory();
    await requestManual(db, "note");
    mem.manual.add("note");
    unitCooldown("note").add("p1", NOW);
    unitCooldown("enrich").add("concept:x", NOW);
    const before = await buildSchedulerInput(db, mem, { now: NOW, registry: fakeRegistry() });
    expect(byId(before.jobs, "note").manual).toBe(true);
    await consumeManual(db, mem, "note");
    expect(mem.manual.has("note")).toBe(false);
    expect((await loadJobPolicies(db)).note.manualRequestedAt).toBeNull();
    expect(unitCooldown("note").shouldSkip("p1", NOW)).toBe(false);
    expect(unitCooldown("enrich").shouldSkip("concept:x", NOW)).toBe(true); // 다른 잡의 억제는 그대로
    const after = await buildSchedulerInput(db, mem, { now: NOW, registry: fakeRegistry() });
    expect(byId(after.jobs, "note").manual).toBe(false);
  });

  it("이력 사실 — 마지막 실행 = 최신 행의 종료 · 마지막 성공 = ok 행의 시작 · 백오프는 회차 잡만(주기 + judge)", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      { job: "cwc", startedAt: ago(30), finishedAt: ago(29), ok: true, status: "ok" as const },
      { job: "cwc", startedAt: ago(5), finishedAt: ago(5), ok: false, status: "failed" as const },
      { job: "cwc", startedAt: ago(2), finishedAt: ago(1.5), ok: false, status: "failed" as const },
      { job: "judge", startedAt: ago(1), finishedAt: ago(1), ok: false, status: "failed" as const },
      { job: "enrich", startedAt: ago(3), finishedAt: ago(2.5), ok: false, status: "failed" as const, unitCount: 2 },
    ]);
    const s = await buildSchedulerInput(db, createDaemonMemory(), { now: NOW, registry: fakeRegistry() });
    const cwc = byId(s.jobs, "cwc");
    expect(cwc).toMatchObject({ lastRunAt: ago(1.5), lastOkAt: ago(30) });
    expect(cwc.backoffUntil).not.toBeNull();
    expect(cwc.backoffUntil).toEqual(jobBackoffUntil([
      { startedAt: ago(2), ok: false, status: "failed" }, { startedAt: ago(5), ok: false, status: "failed" },
      { startedAt: ago(30), ok: true, status: "ok" },
    ]));
    expect(byId(s.jobs, "judge").backoffUntil).not.toBeNull(); // batch지만 회차 잡 — 회차 실패는 백오프
    // 단위 실패는 러너의 단위 억제 몫이다(스펙 §3) — 버킷 행의 failed가 잡 전체를 멈추면 안 된다.
    expect(byId(s.jobs, "enrich")).toMatchObject({ lastRunAt: ago(2.5), backoffUntil: null });
  });

  it("시간당 링 — 끝낸 단위만큼 줄고 · 상한을 바꾸면 최근 기록을 보존해 늘이거나 줄인다", async () => {
    const db = await createTestDb();
    const mem = createDaemonMemory();
    const reg = fakeRegistry();
    await buildSchedulerInput(db, mem, { now: NOW, registry: reg }); // 링 생성
    for (let i = 0; i < 3; i++) noteStep(mem, "enrich", { units: 1, calls: 1 }, NOW);
    noteStep(mem, "enrich", { units: 0, calls: 0 }, NOW); // blocked·빈손 단위는 링을 쓰지 않는다
    const s = await buildSchedulerInput(db, mem, { now: NOW, registry: reg });
    expect(byId(s.jobs, "enrich").rateRemaining).toBe(JOB_META.enrich.defaults.perHour! - 3);
    await saveJobPolicy(db, "enrich", { perHour: 4 });
    const s2 = await buildSchedulerInput(db, mem, { now: NOW, registry: reg });
    expect(byId(s2.jobs, "enrich").rateRemaining).toBe(1); // [저장] 한 번으로 한 시간치 상한을 새로 얻지 않는다
  });

  it("일일 총량 — 공급자 잡의 호출 수만 센다(Ollama 잡 제외)", async () => {
    const db = await createTestDb();
    const mem = createDaemonMemory();
    await saveLlmPolicy(db, { dailyCap: 5 });
    noteStep(mem, "note", { units: 1, calls: 2 }, NOW);
    noteStep(mem, OLLAMA_JOB, { units: 7, calls: 4 }, NOW);
    const s = await buildSchedulerInput(db, mem, { now: NOW, registry: fakeRegistry() });
    expect(s.dailyRemaining).toBe(3);
  });

  it("조용한 시간 창·공급자 정지는 llm_policy에서 읽는다", async () => {
    const db = await createTestDb();
    const until = new Date(NOW.getTime() + 2 * H);
    await saveLlmPolicy(db, { windowStartHour: 1, windowEndHour: 5 });
    await pauseProvider(db, "claude", until);
    const s = await buildSchedulerInput(db, createDaemonMemory(), { now: NOW, registry: fakeRegistry() });
    expect(s.inWindow).toBe(true);
    expect(s.paused).toEqual({ claude: until, codex: null });
  });

  it("only(--job) — 그 잡 하나만 싣는다", async () => {
    const db = await createTestDb();
    const s = await buildSchedulerInput(db, createDaemonMemory(), { now: NOW, only: "verify.author", registry: fakeRegistry() });
    expect(s.jobs.map((j) => j.id)).toEqual(["verify.author"]);
  });
});

describe("seedDailyCounter — 재시작이 일일 총량을 새로 채우지 않게", () => {
  it("오늘(로컬 자정 이후) 행의 llmClaude+llmCodex를 되살린다 — 화면과 같은 todayLlmCalls 한 정의(판정 R35)", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { dailyCap: 10 });
    await db.insert(jobRuns).values([
      { job: "note", startedAt: ago(2), finishedAt: ago(2), ok: true, status: "ok" as const, unitCount: 2,
        summary: { llmClaude: 2, llmCodex: 1, llmFallbacks: 1 } },
      { job: "curate", startedAt: ago(1), finishedAt: ago(1), ok: true, status: "ok" as const, summary: { llmClaude: 1 } },
      { job: "note", startedAt: ago(5), finishedAt: ago(5), ok: true, status: "ok" as const, unitCount: 1,
        summary: { llmClaude: 9 } }, // 어제 22시
    ]);
    const mem = createDaemonMemory();
    expect(await seedDailyCounter(db, mem, NOW)).toBe(4);
    expect(await todayLlmCalls(db, NOW)).toBe(4); // 화면 "오늘 호출"과 같은 수
    const s = await buildSchedulerInput(db, mem, { now: NOW, registry: fakeRegistry() });
    expect(s.dailyRemaining).toBe(6);
  });
});

describe("runFactsOf · pausedProviders (순수)", () => {
  const row = (h: number, status: JobRunStatus, fin: number = h): RunFactRow =>
    ({ startedAt: ago(h), finishedAt: ago(fin), ok: status === "ok", status });

  it("이력이 없으면 전부 null", () => {
    expect(runFactsOf([], true)).toEqual({ lastRunAt: null, lastOkAt: null, backoffUntil: null });
  });
  it("회차 잡의 백오프는 Task 3 jobBackoffUntil 한 벌(partial = 다음 틱 — 판정 R12)", () => {
    const rows = [row(1, "partial", 0.5), row(30, "ok")];
    const f = runFactsOf(rows, true);
    expect(f.backoffUntil).toEqual(jobBackoffUntil(rows));
    expect(f.backoffUntil!.getTime()).toBeLessThanOrEqual(ago(1).getTime() + JOB_TICK_MS);
    expect(f.lastRunAt).toEqual(ago(0.5));
    expect(f.lastOkAt).toEqual(ago(30));
  });
  it("한 단위 잡은 백오프가 없다", () => {
    expect(runFactsOf([row(1, "failed"), row(2, "failed")], false).backoffUntil).toBeNull();
  });
  it("pausedProviders — until이 미래인 공급자만(지난 until = 자동 재개 · null = 정지 아님)", () => {
    expect(pausedProviders({ pausedClaudeUntil: new Date(NOW.getTime() + H), pausedCodexUntil: null }, NOW)).toEqual(["claude"]);
    expect(pausedProviders({ pausedClaudeUntil: ago(1), pausedCodexUntil: new Date(NOW.getTime() + H) }, NOW)).toEqual(["codex"]);
    expect(pausedProviders({ pausedClaudeUntil: null, pausedCodexUntil: null }, NOW)).toEqual([]);
  });
});
```

- [ ] **Step 7: 실패 확인**

Run: `npx vitest run --maxWorkers=4 tests/jobs/state.test.ts`
Expected: FAIL — `Error: Failed to resolve import "@/jobs/state" from "tests/jobs/state.test.ts". Does the file exist?`

- [ ] **Step 8: 최소 구현 — `src/jobs/state.ts`**

```ts
/**
 * 스케줄러 입력 조립(실행 구조 리뉴얼 §3 · Task 7) — 판정(pickNextJob)은 순수라 DB·메모리를 모른다. 그 입력
 * SchedulerInput을 **한 자리에서** 긁어 오는 것이 이 모듈이다: 정책 두 표(llm_policy·job_policy) ·
 * job_runs 최근(마지막 실행·마지막 성공·백오프) · 잡별 hasWork · 메모리(시간당 링·일일 카운터·받은 신호·
 * 수동 요청).
 *
 * 왜 러너 파일이 아니라 여기인가: scripts/note-run.ts는 import하면 프로세스가 도는 파일이라 테스트가
 * 못 닿는다. 입력 조립이 틀리면 판정이 맞아도 데몬은 틀린 잡을 고른다 — PGlite로 못박는 자리에 둔다.
 *
 * 메모리(DaemonMemory)가 DB가 아닌 이유: 시간당 상한·일일 총량은 **이 프로세스의 예산 집행**이다(스펙 §3).
 * 일일 카운터만 기동 때 job_runs의 오늘 호출 수로 되살린다(seedDailyCounter → run-record todayLlmCalls — 화면의
 * "오늘 호출"과 같은 한 정의, 판정 R35) — 재시작으로 총량이 새로 차면 상한이 무의미해진다. 링은 되살리지
 * 않는다(재시작은 드물고, 버킷 행에는 단위별 시각이 없어 재료도 없다).
 *
 * 백오프 판정(판정 R39)도 여기 한 벌이다: runFactsOf/loadRunFacts — 회차 잡(isRoundJob)만 Task 3 jobBackoffUntil.
 * 화면(Task 8 view.ts)도 이 함수를 불러 "화면은 백오프인데 데몬은 돈다"가 생기지 않게 한다.
 */
import { desc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { jobRuns, type LlmProvider } from "@/db/schema";
import { JOB_IDS, type JobId } from "@/jobs/ids";
import { JOB_META } from "@/jobs/registry-meta";
import { loadLlmPolicy, loadJobPolicies, clearManual, type LlmPolicy } from "@/jobs/policy";
import { RateWindow, dailyCounter, type DailyCounter } from "@/jobs/rate-window";
import { jobBackoffUntil, type RunRowLite } from "@/jobs/backoff";
import { inWindow, isPaused, type JobState, type SchedulerInput } from "@/jobs/scheduler";
import type { Signal } from "@/jobs/signals";
import type { CallLlm, JobCtx, JobDef } from "@/jobs/runners/types";
import { clearUnitCooldowns } from "@/jobs/runners/cooldown";
import { todayLlmCalls } from "@/jobs/run-record";
import { formatRunError } from "@/ops/job-runs";

/** 60분 틱 — 데몬의 정시 깨우기 주기(partial 회차의 "다음 틱"과 같은 단위 — 한 원천). */
export const JOB_TICK_MS = 60 * 60_000;
const DAY_MS = 86_400_000;
/** 잡별로 읽는 최근 행 수 — 백오프 대기에 24h 상한이 있어 연속 실패가 더 길어도 답이 같다. */
const RUN_FACT_ROWS = 20;

export type DaemonMemory = {
  /** 잡별 시간당 링(perHour가 있는 잡만 — 주기 잡은 주기가 예산이다). */
  rate: Map<JobId, RateWindow>;
  /** 일일 총량 카운터(usesProvider 잡의 LLM 호출 수 합, 로컬 자정 리셋). */
  daily: DailyCounter;
  /** LISTEN으로 받아 아직 판정에 안 넘긴 신호. */
  signals: Signal[];
  /** `run:<id>`로 받은 수동 요청 — DB 표지(manual_requested_at)와 합집합. 소비는 consumeManual. */
  manual: Set<JobId>;
};

export function createDaemonMemory(): DaemonMemory {
  return { rate: new Map(), daily: dailyCounter(), signals: [], manual: new Set() };
}

/** 그 잡의 링 — 없으면 만들고, 정책 상한이 바뀌었으면 최근 기록을 보존해 늘이거나 줄인다(Task 3 resize). */
export function rateWindowOf(mem: DaemonMemory, jobId: JobId, perHour: number): RateWindow {
  const cur = mem.rate.get(jobId);
  if (cur) {
    if (cur.perHour !== perHour) cur.resize(perHour);
    return cur;
  }
  const next = new RateWindow(perHour);
  mem.rate.set(jobId, next);
  return next;
}

/** 지금 한도로 정지 중인 공급자(until이 미래). null = 정지 아님, 지난 until = 자동 재개(판정 R2). */
export function pausedProviders(
  llm: Pick<LlmPolicy, "pausedClaudeUntil" | "pausedCodexUntil">, now: Date,
): LlmProvider[] {
  const out: LlmProvider[] = [];
  if (isPaused(llm.pausedClaudeUntil, now)) out.push("claude");
  if (isPaused(llm.pausedCodexUntil, now)) out.push("codex");
  return out;
}

/** 회차 잡인가 — 레지스트리에서 runRound를 가진 잡(주기 잡 + judge — Task 4 디스패치 규약). 데몬(note-run)·
 *  입력 조립·화면(Task 8)이 같은 답을 쓴다. */
export function isRoundJob(def: Pick<JobDef, "runRound">): boolean {
  return def.runRound != null;
}

export type RunFactRow = RunRowLite & { finishedAt: Date | null };
export type RunFacts = { lastRunAt: Date | null; lastOkAt: Date | null; backoffUntil: Date | null };

/**
 * 최근 회차(startedAt 내림차순) → 판정 입력 세 칸(순수).
 *   lastRunAt    = 최신 행의 종료 시각(버킷 행은 단위마다 finished_at이 전진한다 — 라운드로빈의 "가장 오래 기다린").
 *   lastOkAt     = 가장 최근 ok 행의 **시작** 시각(주기 판정 기준 — 종전 curateDue와 같다).
 *   backoffUntil = 회차 잡만 Task 3 jobBackoffUntil(partial·blocked 규칙 한 벌). 한 단위 잡은 null —
 *                  단위 실패는 러너의 단위 억제 몫이고(§3), 버킷 행의 failed가 잡 전체를 멈추면 안 된다.
 */
export function runFactsOf(rows: readonly RunFactRow[], roundRows: boolean): RunFacts {
  const newest = rows[0];
  const lastRunAt = newest ? (newest.finishedAt ?? newest.startedAt) : null;
  const lastOkAt = rows.find((r) => r.ok)?.startedAt ?? null;
  return { lastRunAt, lastOkAt, backoffUntil: roundRows ? jobBackoffUntil(rows) : null };
}

async function loadRunRows(db: Db, jobId: JobId): Promise<RunFactRow[]> {
  return db
    .select({ startedAt: jobRuns.startedAt, finishedAt: jobRuns.finishedAt, ok: jobRuns.ok, status: jobRuns.status })
    .from(jobRuns)
    .where(eq(jobRuns.job, jobId))
    .orderBy(desc(jobRuns.startedAt))
    .limit(RUN_FACT_ROWS);
}

/** 그 잡의 판정 입력 세 칸을 DB에서(판정 R39 — 화면도 이것을 부른다: `loadRunFacts(db, id, isRoundJob(JOB_REGISTRY[id]))`).
 *  버킷 잡은 backoffUntil이 늘 null이다 — 화면의 백오프 칸은 "—"(단위 억제는 데몬 메모리라 화면이 모른다). */
export async function loadRunFacts(db: Db, jobId: JobId, roundJob: boolean): Promise<RunFacts> {
  return runFactsOf(await loadRunRows(db, jobId), roundJob);
}

/** hasWork 전용 ctx의 손잡이 — 셈은 DB만 본다. 부르면 크게 죽어 배선 고장이 드러나게 한다. */
const NO_LLM: CallLlm = async () => { throw new Error("hasWork는 LLM을 부르지 않는다(판정 입력은 DB 셈뿐)"); };
const NO_EMBED: JobCtx["embed"] = async () => { throw new Error("hasWork는 임베딩을 부르지 않는다"); };

/** 입력 조립이 레지스트리에서 쓰는 것 — hasWork와 "회차 잡인가"(runRound 유무 — Task 4 디스패치 규약). */
export type InputRegistry = Record<JobId, Pick<JobDef, "hasWork" | "runRound">>;

export type BuildInputOpts = {
  now?: Date;
  /** `--job <id>` — 그 잡 하나만 싣는다. */
  only?: JobId | null;
  /** 테스트 주입용. 생략하면 JOB_REGISTRY를 **지연 import**한다(러너 모듈 그래프를 끌어오지 않는 소비자를 위해). */
  registry?: InputRegistry;
  log?: (msg: string) => void;
};

/**
 * 판정 R8 문턱 — 비싼 hasWork를 부를 가치가 있나. 판정을 두 벌 적는 것이 아니라 **셈을 건너뛰는** 자리다:
 * 여기서 0을 줘도 Task 3 jobVerdict는 창·상한·주기를 no_work보다 먼저 보므로 오독이 없다.
 * immediate는 늘 센다(SQL count라 싸고 화면 "백로그 N"의 재료다).
 */
function worthCounting(
  j: Pick<JobState, "meta" | "policy" | "manual" | "lastOkAt" | "rateRemaining">, inWin: boolean, now: Date,
): boolean {
  if (j.manual) return true;
  if (!j.policy.enabled) return false;
  if (j.meta.mode === "periodic") {
    return j.lastOkAt == null || j.policy.intervalDays == null
      || j.lastOkAt.getTime() + j.policy.intervalDays * DAY_MS <= now.getTime();
  }
  if (j.meta.mode === "batch") return (!j.meta.usesWindow || inWin) && j.rateRemaining > 0;
  return true;
}

export async function buildSchedulerInput(
  db: Db, mem: DaemonMemory, opts: BuildInputOpts = {},
): Promise<SchedulerInput> {
  const now = opts.now ?? new Date();
  const log = opts.log ?? (() => {});
  const registry: InputRegistry = opts.registry ?? (await import("@/jobs/registry")).JOB_REGISTRY;
  // 신호는 꺼내며 비운다. run:<id>는 수동 표지로 옮겨 **소비될 때까지** 산다(NOTIFY는 한 번뿐이다).
  const signals = mem.signals.splice(0);
  for (const s of signals) {
    if (s.kind === "run") mem.manual.add(s.jobId);
    // 사람이 [재개]를 눌렀다 = "지금 다시 해 보라" — 모든 잡의 단위 억제를 비운다(종전 resume 규율 · Task 4 규약).
    if (s.kind === "resume") clearUnitCooldowns();
  }
  const [llm, policies] = await Promise.all([loadLlmPolicy(db), loadJobPolicies(db)]);
  const inWin = inWindow(llm.windowStartHour, llm.windowEndHour, now.getHours());
  const ids: readonly JobId[] = opts.only ? [opts.only] : JOB_IDS;
  const jobs = await Promise.all(ids.map(async (id): Promise<JobState> => {
    const meta = JOB_META[id];
    const policy = policies[id];
    const manual = policy.manualRequestedAt != null || mem.manual.has(id);
    const facts = await loadRunFacts(db, id, isRoundJob(registry[id]));
    const rateRemaining = policy.perHour == null
      ? Number.POSITIVE_INFINITY
      : rateWindowOf(mem, id, policy.perHour).remaining(now);
    const base = { id, policy, meta, manual, rateRemaining, ...facts };
    let hasWork = 0;
    if (worthCounting(base, inWin, now)) {
      try {
        const n = await registry[id].hasWork({
          db, policy, llm, callLlm: NO_LLM, embed: NO_EMBED, log, shouldStop: () => false, manual,
        });
        hasWork = Number.isFinite(n) && n > 0 ? n : 0;
      } catch (e) {
        log(`잡 ${meta.label} — 할 일 세기 실패(이번 판정은 0으로 본다): ${formatRunError(e)}`);
      }
    }
    return { ...base, hasWork };
  }));
  return {
    jobs, now, inWindow: inWin,
    paused: { claude: llm.pausedClaudeUntil, codex: llm.pausedCodexUntil },
    dailyRemaining: mem.daily.remaining(now, llm.dailyCap),
    signals,
  };
}

/** 수동 요청 소비(판정 R14) — 선택 즉시·실행 전에 DB·메모리 표지와 그 잡의 단위 억제를 함께 내린다
 *  (실행이 실패해도 재소비 없음. 실행 중에 새로 눌린 요청은 이 뒤의 표지라 살아남는다). */
export async function consumeManual(db: Db, mem: DaemonMemory, jobId: JobId): Promise<void> {
  mem.manual.delete(jobId);
  clearUnitCooldowns(jobId);
  await clearManual(db, jobId);
}

/** 걸음 하나의 집행 — 끝낸 단위 수만큼 그 잡의 링에(링이 없으면 무동작), 공급자 잡의 LLM 호출 수(결과 counters의
 *  llmCallsOf — loop.ts가 계산)는 일일 카운터에. */
export function noteStep(
  mem: DaemonMemory, jobId: JobId, step: { units: number; calls: number }, now: Date,
): void {
  const ring = mem.rate.get(jobId);
  if (ring) {
    const n = Math.min(Math.max(step.units, 0), ring.perHour); // 링 길이를 넘는 기록은 어차피 덮어쓴다
    for (let i = 0; i < n; i++) ring.record(now);
  }
  if (JOB_META[jobId].usesProvider && step.calls > 0) mem.daily.add(now, step.calls);
}

/** 기동 때 오늘의 LLM 호출 수를 일일 카운터에 되살린다. 반환 = 되살린 수. 셈은 run-record todayLlmCalls 한 벌
 *  (usesProvider 잡 행의 llmClaude+llmCodex — 화면의 "오늘 호출"과 같은 정의, 판정 R35). */
export async function seedDailyCounter(db: Db, mem: DaemonMemory, now: Date = new Date()): Promise<number> {
  const n = await todayLlmCalls(db, now);
  if (n > 0) mem.daily.add(now, n);
  return n;
}
```

- [ ] **Step 9: 통과 확인 + 커밋**

Run: `npx vitest run --maxWorkers=4 tests/jobs/state.test.ts`
Expected: PASS — `Tests  19 passed (19)`

```bash
cat > .git/T7-MSG <<'EOF'
feat(jobs): 스케줄러 입력 조립 state — 정책 두 표·이력·hasWork·링·정지·일일 총량 → SchedulerInput

- buildSchedulerInput(db, mem): 신호는 꺼내며 비우고 run:<id>는 소비 전까지 수동 표지, resume은 단위 억제 전부 비움
- 판정 R8 문턱: 주기 잡은 도래(∨수동), 배치 잡은 (창∧상한 여유)(∨수동)일 때만 hasWork를 센다
- 잡 백오프는 회차 잡만(주기 + judge — jobBackoffUntil) — isRoundJob·loadRunFacts를 화면도 같이 쓴다
- consumeManual(R14: DB·메모리 표지 + 그 잡 단위 억제)·noteStep(링·일일 집행)
- seedDailyCounter = todayLlmCalls(화면 "오늘 호출"과 같은 한 정의)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git add src/jobs/state.ts tests/jobs/state.test.ts
git commit -F .git/T7-MSG
```

- [ ] **Step 10: 실패 테스트 — `tests/jobs/loop.test.ts`**

```ts
/**
 * 데몬 한 걸음(실행 구조 리뉴얼 Task 7) — 신호 → 입력 → 선택 → 행 열기 → 실행 → 닫기 → (한도면 정지)의
 * **순서**를 목으로 못박는다. 판정(pickNextJob)·기록 SQL(run-record)·입력 조립(state)은 각자 테스트가 있고,
 * 여기는 그 셋을 잇는 배선이 틀리지 않는지만 본다(러너 파일은 import하면 프로세스가 돌아 못 닿는다).
 */
import { describe, it, expect, vi } from "vitest";
import type { LlmProvider } from "@/db/schema";
import { JOB_IDS, type JobId } from "@/jobs/ids";
import { JOB_META } from "@/jobs/registry-meta";
import { STATUS_VOCAB } from "@/jobs/status-vocab";
import type { SchedulerInput } from "@/jobs/scheduler";
import { PROVIDER_PAUSE_UNKNOWN_RESET_MS, type EffectiveJobPolicy, type LlmPolicy } from "@/jobs/policy";
import type { JobCtx, JobDef, RoundResult, UnitResult } from "@/jobs/runners/types";
import type { OpenUnit } from "@/jobs/run-record";
import { LimitError } from "@/notes/llm-limit";
import {
  runLoopStep, drainSteps, executeJob, formatStepLine, parseRunnerArgs, routedPolicy,
  type LoopDeps, type StepOutcome,
} from "@/jobs/loop";

const NOW = new Date("2026-09-23T03:00:00Z");
const INPUT = {
  jobs: [], now: NOW, inWindow: true, paused: { claude: null, codex: null }, dailyRemaining: null, signals: [],
} as SchedulerInput;
const unit = (over: Partial<UnitResult> = {}): UnitResult => ({ status: "ok", unitId: "p1", counters: { deposited: 2 }, ...over });
const round = (over: Partial<RoundResult> = {}): RoundResult => ({ status: "ok", unitCount: 3, counters: { merged: 1 }, ...over });
/** 회차 잡 = runRound를 가진 잡(주기 잡 + judge — Task 4 디스패치 규약, 레지스트리 테스트가 전수 핀). */
const ROUND = (id: JobId) => JOB_META[id].mode === "periodic" || id === "judge";
/** usesProvider=false 비주기 잡(judge — Ollama). 이름을 박지 않고 메타에서 찾는다. */
const OLLAMA_JOB = JOB_IDS.find((id) => !JOB_META[id].usesProvider && JOB_META[id].mode !== "periodic")!;
const OPEN: OpenUnit = { runId: "u-1", created: true, prevFinishedAt: null };

function mkDeps(o: { pick?: { jobId: JobId; manual: boolean } | null; run?: LoopDeps["run"] } = {}) {
  const calls: string[] = [];
  const logs: string[] = [];
  const defaultRun: LoopDeps["run"] = async (id) => {
    calls.push(`run:${id}`);
    return ROUND(id) ? { kind: "round", result: round(), limit: null } : { kind: "unit", result: unit(), limit: null };
  };
  const d: LoopDeps = {
    now: () => NOW,
    buildInput: vi.fn(async () => { calls.push("build"); return INPUT; }),
    pick: vi.fn(() => { calls.push("pick"); return o.pick ?? null; }),
    roundJob: ROUND,
    consumeManual: vi.fn(async (id: JobId) => { calls.push(`consume:${id}`); }),
    openRound: vi.fn(async (id: JobId) => { calls.push(`open:${id}`); return "run-1"; }),
    recordUnitStart: vi.fn(async (id: JobId) => { calls.push(`start:${id}`); return OPEN; }),
    run: vi.fn(o.run ?? defaultRun),
    recordUnitEnd: vi.fn(async (open: OpenUnit) => { calls.push(`end:${open.runId}`); }),
    closeRound: vi.fn(async (runId: string) => { calls.push(`close:${runId}`); }),
    afterStep: vi.fn((id: JobId) => { calls.push(`after:${id}`); }),
    pause: vi.fn(async (p: LlmProvider) => { calls.push(`pause:${p}`); }),
    log: (m: string) => { logs.push(m); },
  };
  return { d, calls, logs };
}

describe("runLoopStep — 한 걸음의 순서", () => {
  it("고를 잡이 없으면 idle — 행·실행·기록·집행·로그 없음(대기로 간다)", async () => {
    const { d, calls, logs } = mkDeps({ pick: null });
    await expect(runLoopStep(d)).resolves.toEqual({ kind: "idle" });
    expect(calls).toEqual(["build", "pick"]);
    expect(logs).toEqual([]);
  });

  it("한 단위 잡: 입력 → 선택 → 버킷 행 열기(진행 중 — R38) → 실행 → 닫기 → 링·일일 집행 → 한 줄 로그", async () => {
    const { d, calls, logs } = mkDeps({ pick: { jobId: "note", manual: false } });
    await expect(runLoopStep(d)).resolves.toEqual({ kind: "ran", jobId: "note", manual: false, status: "ok" });
    expect(calls).toEqual(["build", "pick", "start:note", "run:note", "end:u-1", "after:note"]);
    expect(d.recordUnitEnd).toHaveBeenCalledWith(OPEN, unit(), { limit: null });
    expect(d.afterStep).toHaveBeenCalledWith("note", { units: 1, calls: 0 }, NOW);
    expect(logs).toHaveLength(1);
    expect(logs[0].startsWith(`잡 ${JOB_META.note.label} — ${STATUS_VOCAB.ok.label}`)).toBe(true);
  });

  it("수동 요청은 선택 즉시·행을 열기 **전에** 소비한다(판정 R14 — 실패해도 같은 요청이 다시 최우선이 되지 않게)", async () => {
    const { d, calls, logs } = mkDeps({ pick: { jobId: "note", manual: true } });
    await expect(runLoopStep(d)).resolves.toMatchObject({ kind: "ran", manual: true });
    expect(calls).toEqual(["build", "pick", "consume:note", "start:note", "run:note", "end:u-1", "after:note"]);
    expect(logs[0]).toContain(`수동 요청 소비 — ${JOB_META.note.label}`);
    expect(d.run).toHaveBeenCalledWith("note", true);
  });

  it("주기 잡은 회차 행을 **먼저** 열고(좌초 추적) 결과로 닫는다 — 버킷 기록은 안 탄다", async () => {
    const { d, calls } = mkDeps({ pick: { jobId: "curate", manual: false } });
    await runLoopStep(d);
    expect(calls).toEqual(["build", "pick", "open:curate", "run:curate", "close:run-1", "after:curate"]);
    expect(d.closeRound).toHaveBeenCalledWith("run-1", round(), { limit: null });
    expect(d.recordUnitStart).not.toHaveBeenCalled();
    expect(d.afterStep).toHaveBeenCalledWith("curate", { units: 3, calls: 0 }, NOW);
  });

  it("batch인데 회차인 잡(judge)은 회차 행으로 돌고, 회차가 처리한 수만큼 시간당 링을 쓴다", async () => {
    const { d, calls } = mkDeps({ pick: { jobId: "judge", manual: false } });
    await runLoopStep(d);
    expect(calls).toEqual(["build", "pick", "open:judge", "run:judge", "close:run-1", "after:judge"]);
    expect(d.afterStep).toHaveBeenCalledWith("judge", { units: 3, calls: 0 }, NOW);
  });

  it("호출 수는 러너 counters(llmClaude+llmCodex) 한 곳 — 기록엔 결과를 그대로 넘기고 일일 집행도 같은 수(판정 R35)", async () => {
    const counters = { deposited: 1, llmClaude: 1, llmCodex: 1, llmFallbacks: 1 };
    const { d } = mkDeps({
      pick: { jobId: "note", manual: false },
      run: async () => ({ kind: "unit", result: unit({ counters, provider: "codex", model: "gpt-6-astra" }), limit: null }),
    });
    await runLoopStep(d);
    expect(d.recordUnitEnd).toHaveBeenCalledWith(OPEN, unit({ counters, provider: "codex", model: "gpt-6-astra" }), { limit: null });
    expect(d.afterStep).toHaveBeenCalledWith("note", { units: 1, calls: 2 }, NOW);
  });

  it("한도(재설정 시각 있음) → 닫은 뒤 그 시각까지 그 공급자 정지 · 한도 사실을 기록에 넘김 · 단위는 링을 쓰지 않는다 · 로그에 정지 시각", async () => {
    const reset = new Date("2026-09-23T08:00:00Z");
    const { d, calls, logs } = mkDeps({
      pick: { jobId: "note", manual: false },
      run: async () => ({ kind: "unit", result: unit({ status: "blocked", error: "usage limit", provider: "codex", resetAt: reset }),
        limit: { provider: "codex", resetAt: reset } }),
    });
    await expect(runLoopStep(d)).resolves.toMatchObject({ status: "blocked" });
    expect(d.pause).toHaveBeenCalledWith("codex", reset);
    expect(calls.indexOf("pause:codex")).toBeGreaterThan(calls.indexOf("end:u-1"));
    expect(d.recordUnitEnd).toHaveBeenCalledWith(OPEN, expect.anything(), { limit: { provider: "codex", resetAt: reset } });
    expect(d.afterStep).toHaveBeenCalledWith("note", { units: 0, calls: 0 }, NOW);
    expect(logs.at(-1)).toContain(`codex 정지 ~${reset.toISOString()}`);
  });

  it("한도(재설정 미상) → 지금+1h 탐침(판정 R2 — null은 '정지 아님'이라 쓰지 않는다)", async () => {
    const { d } = mkDeps({
      pick: { jobId: "note", manual: false },
      run: async () => ({ kind: "unit", result: unit({ status: "blocked" }), limit: { provider: "claude", resetAt: null } }),
    });
    await runLoopStep(d);
    expect(d.pause).toHaveBeenCalledWith("claude", new Date(NOW.getTime() + PROVIDER_PAUSE_UNKNOWN_RESET_MS));
  });

  it("공급자를 안 쓰는 잡(Ollama)은 한도 결과가 와도 공급자를 정지하지 않는다", async () => {
    const { d } = mkDeps({
      pick: { jobId: OLLAMA_JOB, manual: false },
      run: async () => ({ kind: "round", result: round({ status: "blocked" }), limit: { provider: "claude", resetAt: null } }),
    });
    await runLoopStep(d);
    expect(d.pause).not.toHaveBeenCalled();
  });

  it("빈손 단위(unitId \"\")는 로그·링 없이 empty — 연 행은 recordUnitEnd가 되돌린다(Task 4 규약)", async () => {
    const { d, calls, logs } = mkDeps({
      pick: { jobId: "note", manual: false },
      run: async (id) => { calls.push(`run:${id}`); return { kind: "unit", result: unit({ unitId: "" }), limit: null }; },
    });
    await expect(runLoopStep(d)).resolves.toEqual({ kind: "empty", jobId: "note" });
    expect(calls).toEqual(["build", "pick", "start:note", "run:note", "end:u-1", "after:note"]);
    expect(d.recordUnitEnd).toHaveBeenCalledWith(OPEN, unit({ unitId: "" }), { limit: null });
    expect(d.afterStep).toHaveBeenCalledWith("note", { units: 0, calls: 0 }, NOW);
    expect(logs).toEqual([]);
  });

  it("실행 배선이 던지면(정책 재독 DB 오류 등) 연 행을 failed로 닫는다 — '진행 중'이 거짓으로 남지 않게(R38)", async () => {
    const { d, calls } = mkDeps({
      pick: { jobId: "note", manual: false },
      run: async () => { throw new Error("db down"); },
    });
    await expect(runLoopStep(d)).resolves.toMatchObject({ kind: "ran", status: "failed" });
    expect(calls).toEqual(["build", "pick", "start:note", "end:u-1", "after:note"]);
    expect(d.recordUnitEnd).toHaveBeenCalledWith(OPEN, expect.objectContaining({ status: "failed", error: "db down" }), { limit: null });
  });

  it("회차 잡인데 단위 결과(또는 그 반대)는 배선 고장 — 연 행을 failed로 닫고 크게 죽는다", async () => {
    const { d } = mkDeps({
      pick: { jobId: "curate", manual: false },
      run: async () => ({ kind: "unit", result: unit(), limit: null }),
    });
    await expect(runLoopStep(d)).rejects.toThrow(/배선/);
    expect(d.closeRound).toHaveBeenCalledWith("run-1", expect.objectContaining({ status: "failed" }), { limit: null });
  });
});

describe("drainSteps — 걸음 반복(데몬 pump·--once 공용)", () => {
  const seqDeps = (n: number) => {
    const { d } = mkDeps();
    let left = n;
    d.pick = () => (left-- > 0 ? { jobId: "note" as JobId, manual: false } : null);
    return d;
  };
  it("idle까지 돈다", async () => {
    await expect(drainSteps(seqDeps(2), { cap: 10, shouldStop: () => false })).resolves.toEqual({ steps: 2, reason: "idle" });
  });
  it("걸음 상한에서 멈춘다(한 판이 루프를 붙잡지 않게)", async () => {
    await expect(drainSteps(seqDeps(99), { cap: 3, shouldStop: () => false })).resolves.toEqual({ steps: 3, reason: "cap" });
  });
  it("종료 요청이면 다음 걸음을 시작하지 않는다", async () => {
    let stop = false;
    const d = seqDeps(99);
    const orig = d.afterStep;
    d.afterStep = (id, step, now) => { orig(id, step, now); stop = true; };
    await expect(drainSteps(d, { cap: 10, shouldStop: () => stop })).resolves.toEqual({ steps: 1, reason: "stop" });
  });
  it("빈손 잡은 그 판의 나머지에서 뺀다(셈과 선별이 어긋난 잡 하나가 한 판을 붙잡지 않게)", async () => {
    const { d } = mkDeps({ run: async () => ({ kind: "unit", result: unit({ unitId: "" }), limit: null }) });
    const jobs = [{ id: "note" }, { id: "enrich" }] as unknown as SchedulerInput["jobs"];
    d.buildInput = async () => ({ ...INPUT, jobs });
    const seen: JobId[][] = [];
    d.pick = (s) => { seen.push(s.jobs.map((j) => j.id)); return s.jobs[0] ? { jobId: s.jobs[0].id, manual: false } : null; };
    await expect(drainSteps(d, { cap: 10, shouldStop: () => false })).resolves.toEqual({ steps: 2, reason: "idle" });
    expect(seen).toEqual([["note", "enrich"], ["enrich"], []]);
  });
});

describe("executeJob — 레지스트리 호출과 한도·실패 정규화(디스패치 = runRound 유무)", () => {
  const ctx = { policy: { provider: "claude" } } as unknown as JobCtx;
  const def = (over: Partial<Pick<JobDef, "runOne" | "runRound">>) => over as Pick<JobDef, "runOne" | "runRound">;
  const reset = new Date("2026-09-23T09:00:00Z");

  it("runOne 결과는 그대로(한도 없음)", async () => {
    await expect(executeJob(def({ runOne: async () => unit() }), ctx))
      .resolves.toEqual({ kind: "unit", result: unit(), limit: null });
  });
  it("runOne이 LimitError를 던지면 blocked + 그 공급자·재설정 시각", async () => {
    const o = await executeJob(def({ runOne: async () => { throw new LimitError("codex", reset, "usage limit reached"); } }), ctx);
    expect(o).toEqual({
      kind: "unit",
      result: { status: "blocked", unitId: "-", counters: {}, provider: "codex", error: "usage limit reached", resetAt: reset },
      limit: { provider: "codex", resetAt: reset },
    });
  });
  it("그 밖의 예외는 failed(사유 보존) — 데몬을 죽이지 않는다", async () => {
    const o = await executeJob(def({ runOne: async () => { throw new Error("db down"); } }), ctx);
    expect(o).toMatchObject({ kind: "unit", result: { status: "failed", error: "db down" }, limit: null });
  });
  it("blocked를 돌려주면 공급자·재설정 시각은 결과의 것, 공급자가 없으면 잡의 유효 공급자", async () => {
    const a = await executeJob(def({ runOne: async () => unit({ status: "blocked", provider: "codex", resetAt: reset }) }), ctx);
    expect(a.limit).toEqual({ provider: "codex", resetAt: reset });
    const b = await executeJob(def({ runOne: async () => unit({ status: "blocked" }) }), ctx);
    expect(b.limit).toEqual({ provider: "claude", resetAt: null });
  });
  it("runRound가 있으면 회차 — 예외는 회차 failed, 한도는 회차 blocked", async () => {
    const f = await executeJob(def({ runRound: async () => { throw new Error("boom"); } }), ctx);
    expect(f).toMatchObject({ kind: "round", result: { status: "failed", unitCount: 0, error: "boom" }, limit: null });
    const b = await executeJob(def({ runRound: async () => { throw new LimitError("claude", null, "limit"); } }), ctx);
    expect(b).toMatchObject({ kind: "round", result: { status: "blocked", provider: "claude" }, limit: { provider: "claude", resetAt: null } });
  });
  it("배선 누락(둘 다 없음)은 failed로 남긴다", async () => {
    await expect(executeJob(def({}), ctx)).resolves.toMatchObject({ kind: "unit", result: { status: "failed" }, limit: null });
  });
});

describe("routedPolicy — 주 공급자 정지 시 반대편 전역 칸(판정 R11)", () => {
  const policy = {
    jobId: "note", enabled: true, perHour: 20, intervalDays: null, provider: "claude", fallback: true,
    model: "opus", effort: "max", manualRequestedAt: null,
  } as EffectiveJobPolicy;
  const llm = { claudeModel: "sonnet", claudeEffort: "high", codexModel: "gpt-5.5", codexEffort: "low" } as LlmPolicy;

  it("라우팅이 같은 공급자(또는 null)면 정책 그대로", () => {
    expect(routedPolicy(policy, llm, "claude")).toBe(policy);
    expect(routedPolicy(policy, llm, null)).toBe(policy);
  });
  it("반대편으로 바꿔 타면 그 공급자의 **전역** 칸 + 폴백 끔", () => {
    expect(routedPolicy(policy, llm, "codex")).toEqual({ ...policy, provider: "codex", fallback: false, model: "gpt-5.5", effort: "low" });
    const codexFirst = { ...policy, provider: "codex" } as EffectiveJobPolicy;
    expect(routedPolicy(codexFirst, llm, "claude")).toMatchObject({ provider: "claude", fallback: false, model: "sonnet", effort: "high" });
  });
});

describe("formatStepLine — 로그 한 줄 규칙", () => {
  it("상태 라벨·단위·카운터·공급자", () => {
    const o: StepOutcome = { kind: "unit", result: unit({ unitId: "p9", provider: "claude", model: "opus" }), limit: null };
    expect(formatStepLine("note", o, false, null))
      .toBe(`잡 ${JOB_META.note.label} — ${STATUS_VOCAB.ok.label} · ${JOB_META.note.unit} p9 · deposited 2 · claude:opus`);
  });
  it("회차는 처리 수 · 실패는 사유 · 수동 표시", () => {
    const o: StepOutcome = { kind: "round", result: round({ status: "failed", unitCount: 0, counters: {}, error: "boom" }), limit: null };
    expect(formatStepLine("cwc", o, true, null))
      .toBe(`잡 ${JOB_META.cwc.label} — ${STATUS_VOCAB.failed.label} · 처리 0 · 사유 boom · 수동`);
  });
  it("한도는 정지 공급자·시각", () => {
    const until = new Date("2026-09-23T04:00:00Z");
    const o: StepOutcome = { kind: "unit", result: unit({ status: "blocked", counters: {} }), limit: { provider: "claude", resetAt: null } };
    expect(formatStepLine("note", o, false, until)).toContain("→ claude 정지 ~2026-09-23T04:00:00.000Z");
  });
});

describe("parseRunnerArgs — 러너 인자는 --once·--job 둘뿐", () => {
  const argv = (...a: string[]) => ["node", "scripts/note-run.ts", ...a];
  it("인자 없음 = 데몬", () => { expect(parseRunnerArgs(argv())).toEqual({ once: false, job: null }); });
  it("--once · --job <id> · --job=<id>", () => {
    expect(parseRunnerArgs(argv("--once"))).toEqual({ once: true, job: null });
    expect(parseRunnerArgs(argv("--once", "--job", "verify.author"))).toEqual({ once: true, job: "verify.author" });
    expect(parseRunnerArgs(argv("--job=curate"))).toEqual({ once: false, job: "curate" });
  });
  it("모르는 잡 id·값 누락은 거부", () => {
    expect(() => parseRunnerArgs(argv("--job", "notes"))).toThrow(/--job 값/);
    expect(() => parseRunnerArgs(argv("--job"))).toThrow(/--job 값/);
  });
  it("그 밖의 인자는 거부 — 예산·모델·공급자는 정책이 정한다(오타가 조용히 무시되지 않게)", () => {
    expect(() => parseRunnerArgs(argv("--limit", "5"))).toThrow(/알 수 없는 인자/);
    expect(() => parseRunnerArgs(argv("--provider", "codex"))).toThrow(/알 수 없는 인자/);
  });
});
```

- [ ] **Step 11: 실패 확인**

Run: `npx vitest run --maxWorkers=4 tests/jobs/loop.test.ts`
Expected: FAIL — `Error: Failed to resolve import "@/jobs/loop" from "tests/jobs/loop.test.ts". Does the file exist?`

- [ ] **Step 12: 최소 구현 — `src/jobs/loop.ts`**

```ts
/**
 * 데몬 한 걸음(실행 구조 리뉴얼 §3 · Task 7) — 입력 조립 → pickNextJob → 행 열기 → 실행(runOne 1단위 |
 * runRound 1회차) → 행 닫기 → 한도면 그 공급자 정지. 데몬(pump)과 `--once`가 같은 걸음을 반복한다(drainSteps).
 *
 * 왜 "한 번에 한 단위"인가: 종전 데몬은 신호를 꺼내며 비운 뒤 우선순위 사다리로 판정해, 노트 백로그가
 * 있는 동안 틱을 노트가 가져가 배치·큐레이션이 그 시간 통째로 굶었다(§1 실측). 한 단위마다 다시 판정하면
 * "가장 오래 기다린 잡"이 차례를 얻는다(라운드로빈 — 규칙은 Task 3 pickNextJob 한 벌).
 *
 * 왜 행을 실행 **전에** 여나(판정 R38): 회차는 좌초 추적(열린 채 죽으면 기동 복구가 aborted → 백오프 재료),
 * 버킷은 "진행 중" 표시(`finished_at IS NULL ∧ job` — 화면·저자/기관 상세가 같은 술어를 쓴다). 그래서 실행
 * 배선이 던져도 연 행은 failed로 닫는다 — 열린 채 두면 다음 기동까지 "진행 중"이 거짓으로 남는다.
 *
 * 호출 수(판정 R35): 러너 결과 counters의 llmClaude+llmCodex(run-record llmCallsOf)가 유일 원천이다. 여기서
 * 호출기를 감싸 따로 세지 않는다 — 두 원천을 기록에 더하면 요약·일일 시드가 2배가 된다.
 *
 * 순수에 가깝게 둔 이유: 걸음의 **순서**(수동 소비는 행 열기 전, 행은 실행 전, 정지는 기록 뒤·다음 입력
 * 전)는 틀리면 조용히 망가진다. DB·호출기·타이머는 전부 LoopDeps로 주입받아 목으로 순서를 못박는다
 * (scripts/note-run.ts는 import하면 프로세스가 도는 파일이라 테스트가 못 닿는다).
 */
import { LLM_PROVIDERS, type LlmProvider } from "@/db/schema";
import { isJobId, JOB_IDS, type JobId, type JobRunStatus } from "@/jobs/ids";
import { JOB_META } from "@/jobs/registry-meta";
import { STATUS_VOCAB } from "@/jobs/status-vocab";
import type { SchedulerInput } from "@/jobs/scheduler";
import { PROVIDER_PAUSE_UNKNOWN_RESET_MS, type EffectiveJobPolicy, type LlmPolicy } from "@/jobs/policy";
import type { JobCtx, JobDef, RoundResult, UnitResult } from "@/jobs/runners/types";
import { llmCallsOf, type LimitHit, type OpenUnit, type RecordExtra } from "@/jobs/run-record";
import { asLimitError } from "@/notes/llm-limit";
import { formatRunError } from "@/ops/job-runs";

/** 걸음 상한(안전판) — 판정이 옳으면 닿지 않는다. 진척 없이 ok만 내는 배선 고장이 뜨겁게 돌지 않게. */
export const PUMP_STEP_CAP = 50;
export const ONCE_STEP_CAP = 500;
/** 러너가 예외로 끝나 단위 id를 모를 때의 자리표시("" = 빈손과 구별해야 기록에 남는다). */
const UNKNOWN_UNIT = "-";

/**
 * 공급자 라우팅(판정 R11·R6) — Task 3 routeProvider가 반대편을 답하면(주 공급자 정지 ∧ 폴백 ∧ 반대편 생존)
 * 주 칸을 그 공급자의 **전역** 칸(모델·effort)으로 바꾸고 폴백을 끈다. 잡 덮어쓰기는 원래 공급자에 대한
 * 선택이고, 정지 중인 원래 공급자로 되폴백해 매 단위 한 번씩 두드릴 이유가 없다. 같거나 null이면 그대로.
 */
export function routedPolicy(
  policy: EffectiveJobPolicy,
  llm: Pick<LlmPolicy, "claudeModel" | "claudeEffort" | "codexModel" | "codexEffort">,
  routed: LlmProvider | null,
): EffectiveJobPolicy {
  if (routed == null || routed === policy.provider) return policy;
  return {
    ...policy, provider: routed, fallback: false,
    model: routed === "claude" ? llm.claudeModel : llm.codexModel,
    effort: routed === "claude" ? llm.claudeEffort : llm.codexEffort,
  };
}

export type StepOutcome =
  | { kind: "unit"; result: UnitResult; limit: LimitHit | null }
  | { kind: "round"; result: RoundResult; limit: LimitHit | null };

function asProvider(p: string | undefined, fallback: LlmProvider): LlmProvider {
  return p != null && (LLM_PROVIDERS as readonly string[]).includes(p) ? (p as LlmProvider) : fallback;
}

/** 값을 못 돌려받은 실행의 결과 — 연 행의 모양(회차/단위)에 맞춰 failed로 닫을 수 있게 한다. */
function failedOutcome(round: boolean, e: unknown): StepOutcome {
  const error = formatRunError(e);
  return round
    ? { kind: "round", result: { status: "failed", unitCount: 0, counters: {}, error }, limit: null }
    : { kind: "unit", result: { status: "failed", unitId: UNKNOWN_UNIT, counters: {}, error }, limit: null };
}

/**
 * 레지스트리 한 번 호출 → 결과 정규화. 디스패치는 Task 4 규약: runRound가 있으면 회차(주기 잡 + judge), 없으면
 * runOne. 러너는 한도·실패를 값으로 돌려주는 계약이지만(Task 4 규약 ⑤) 여기서 한 번 더 받는다 — 한 잡의 예외가
 * 데몬 루프를 죽이면 30초 안전망에 기대게 되고 그 사이 모든 잡이 선다. LimitError는 blocked(실패 아님 — §3).
 */
export async function executeJob(def: Pick<JobDef, "runOne" | "runRound">, ctx: JobCtx): Promise<StepOutcome> {
  const primary = ctx.policy.provider;
  const limitOf = (r: { status: string; provider?: string; resetAt?: Date | null }): LimitHit | null =>
    r.status === "blocked" ? { provider: asProvider(r.provider, primary), resetAt: r.resetAt ?? null } : null;
  if (def.runRound) {
    try {
      const r = await def.runRound(ctx);
      return { kind: "round", result: r, limit: limitOf(r) };
    } catch (e) {
      const lim = asLimitError(e);
      if (lim) {
        return {
          kind: "round",
          result: { status: "blocked", unitCount: 0, counters: {}, provider: lim.provider, error: lim.message, resetAt: lim.resetAt },
          limit: { provider: lim.provider, resetAt: lim.resetAt },
        };
      }
      return failedOutcome(true, e);
    }
  }
  if (def.runOne) {
    try {
      const r = await def.runOne(ctx);
      return { kind: "unit", result: r, limit: limitOf(r) };
    } catch (e) {
      const lim = asLimitError(e);
      if (lim) {
        return {
          kind: "unit",
          result: { status: "blocked", unitId: UNKNOWN_UNIT, counters: {}, provider: lim.provider, error: lim.message, resetAt: lim.resetAt },
          limit: { provider: lim.provider, resetAt: lim.resetAt },
        };
      }
      return failedOutcome(false, e);
    }
  }
  return failedOutcome(false, new Error("레지스트리 배선 누락 — runOne·runRound 없음"));
}

/** 걸음 한 줄 로그 — `잡 <label> — <상태> · …`(Task 7 로그 문구 규칙). 상태 말은 화면과 같은 STATUS_VOCAB. */
export function formatStepLine(jobId: JobId, o: StepOutcome, manual: boolean, pausedUntil: Date | null): string {
  const meta = JOB_META[jobId];
  const r = o.result;
  const parts: string[] = [STATUS_VOCAB[r.status].label];
  parts.push(o.kind === "unit" ? `${meta.unit} ${o.result.unitId}` : `처리 ${o.result.unitCount}`);
  const counters = Object.entries(r.counters)
    .filter(([, v]) => typeof v === "number" && v > 0)
    .map(([k, v]) => `${k} ${v}`);
  if (counters.length > 0) parts.push(counters.join("·"));
  if (r.provider) parts.push(r.model ? `${r.provider}:${r.model}` : r.provider);
  if (r.error && r.status !== "ok") parts.push(`사유 ${r.error.slice(0, 160)}`);
  if (manual) parts.push("수동");
  if (pausedUntil && o.limit) parts.push(`→ ${o.limit.provider} 정지 ~${pausedUntil.toISOString()}`);
  return `잡 ${meta.label} — ${parts.join(" · ")}`;
}

export type LoopDeps = {
  now: () => Date;
  buildInput: () => Promise<SchedulerInput>;
  pick: (s: SchedulerInput) => { jobId: JobId; manual: boolean } | null;
  /** 회차 잡인가(state.ts isRoundJob — Task 4 디스패치 규약과 같은 답이어야 한다). */
  roundJob: (jobId: JobId) => boolean;
  consumeManual: (jobId: JobId) => Promise<void>;
  /** 회차 행을 연다(좌초 추적) — 행 id. */
  openRound: (jobId: JobId) => Promise<string>;
  /** 버킷 행을 열거나 다시 연다(finished_at null — 진행 중, 판정 R38). */
  recordUnitStart: (jobId: JobId) => Promise<OpenUnit>;
  /** 1단위/1회차 실행. 호출기는 이 안에서 정책으로 닫는다 — 호출 수는 결과 counters가 싣는다(R35). */
  run: (jobId: JobId, manual: boolean) => Promise<StepOutcome>;
  /** 버킷 행에 누적하고 닫는다(빈손이면 되돌린다). */
  recordUnitEnd: (open: OpenUnit, u: UnitResult, extra: RecordExtra) => Promise<void>;
  closeRound: (runId: string, r: RoundResult, extra: RecordExtra) => Promise<void>;
  /** 링·일일 카운터 집행(state.ts noteStep). */
  afterStep: (jobId: JobId, step: { units: number; calls: number }, now: Date) => void;
  pause: (provider: LlmProvider, until: Date) => Promise<void>;
  log: (msg: string) => void;
};

export type StepResult =
  | { kind: "idle" }
  | { kind: "empty"; jobId: JobId }
  | { kind: "ran"; jobId: JobId; manual: boolean; status: JobRunStatus };

/** 한 걸음. exclude = 이 판에서 빈손을 낸 잡(drainSteps가 채운다) — 판정 전에 후보에서 뺀다. */
export async function runLoopStep(d: LoopDeps, exclude: ReadonlySet<JobId> = new Set()): Promise<StepResult> {
  const input = await d.buildInput();
  const view = exclude.size === 0 ? input : { ...input, jobs: input.jobs.filter((j) => !exclude.has(j.id)) };
  const choice = d.pick(view);
  if (!choice) return { kind: "idle" };
  const { jobId, manual } = choice;
  const meta = JOB_META[jobId];
  const round = d.roundJob(jobId);
  if (manual) {
    // 판정 R14 — 선택 즉시·실행 전에 내린다. pickNextJob의 수동은 조건(일감 0 포함)을 무시하므로
    // 안 내리면 같은 잡이 영원히 최우선이다.
    await d.consumeManual(jobId);
    d.log(`수동 요청 소비 — ${meta.label}(창·주기·상한 무시 1${round ? "회차" : "단위"})`);
  }
  // 행은 실행 **전에** 연다(R38) — 회차 = 좌초 추적, 버킷 = "진행 중". 둘 다 finished_at null.
  const runId = round ? await d.openRound(jobId) : null;
  const open = round ? null : await d.recordUnitStart(jobId);
  const close = async (o: StepOutcome): Promise<void> => {
    const extra: RecordExtra = { limit: o.limit };
    if (o.kind === "round" && runId != null) await d.closeRound(runId, o.result, extra);
    else if (o.kind === "unit" && open != null) await d.recordUnitEnd(open, o.result, extra);
  };
  let outcome: StepOutcome;
  try {
    outcome = await d.run(jobId, manual);
  } catch (e) {
    // executeJob은 던지지 않지만 run 배선(정책 재독 등 DB)은 던질 수 있다 — 연 행을 failed로 닫는다.
    outcome = failedOutcome(round, e);
  }
  if (round !== (outcome.kind === "round")) {
    const msg = `잡 ${jobId}: 회차 잡=${round}인데 결과가 ${outcome.kind} — 레지스트리 배선 고장`;
    await close(failedOutcome(round, new Error(msg))); // 연 행은 닫고 죽는다(거짓 "진행 중" 방지)
    throw new Error(msg);
  }
  await close(outcome);
  const now = d.now();
  const calls = llmCallsOf(outcome.result.counters);
  if (outcome.kind === "unit" && outcome.result.unitId === "") {
    // 빈손(대상 없음 — 경합·억제, Task 4 규약 ②): 행은 recordUnitEnd가 되돌렸다. 링·로그 없음.
    d.afterStep(jobId, { units: 0, calls }, now);
    return { kind: "empty", jobId };
  }
  const status = outcome.result.status;
  // 링 집행: 단위 = ok·failed면 1(blocked는 호출이 안 끝났다), 회차 = 처리한 수(judge의 판정 수 — Task 4).
  const units = outcome.kind === "unit" ? (status === "blocked" ? 0 : 1) : outcome.result.unitCount;
  d.afterStep(jobId, { units, calls }, now);
  let pausedUntil: Date | null = null;
  if (outcome.limit && meta.usesProvider) {
    // 기다려서 건다 — 다음 걸음의 입력(llm_policy)이 이 정지를 봐야 같은 벽을 다시 두드리지 않는다.
    pausedUntil = outcome.limit.resetAt ?? new Date(now.getTime() + PROVIDER_PAUSE_UNKNOWN_RESET_MS);
    await d.pause(outcome.limit.provider, pausedUntil);
  }
  d.log(formatStepLine(jobId, outcome, manual, pausedUntil));
  return { kind: "ran", jobId, manual, status };
}

/** 걸음 반복 — idle(고를 잡 없음)·종료 요청·걸음 상한 중 먼저 오는 것에서 멈춘다. 빈손 잡은 이 판의
 *  나머지에서 뺀다(기록이 없어 lastRunAt이 안 움직이면 라운드로빈이 같은 잡을 곧바로 또 고른다). */
export async function drainSteps(
  d: LoopDeps, o: { cap: number; shouldStop: () => boolean },
): Promise<{ steps: number; reason: "idle" | "stop" | "cap" }> {
  const exclude = new Set<JobId>();
  let steps = 0;
  for (;;) {
    if (o.shouldStop()) return { steps, reason: "stop" };
    if (steps >= o.cap) return { steps, reason: "cap" };
    const r = await runLoopStep(d, exclude);
    if (r.kind === "idle") return { steps, reason: "idle" };
    if (r.kind === "empty") exclude.add(r.jobId);
    steps += 1;
  }
}

export type RunnerArgs = { once: boolean; job: JobId | null };

/** 러너 인자 — `--once`·`--job <id>`(또는 `--job=<id>`)뿐. 그 밖은 거부한다: 예산·모델·공급자·창은 정책
 *  두 표(/status/jobs)가 정하고, 모르는 인자를 조용히 무시하면 오타가 "정책대로 돌았다"로 둔갑한다. */
export function parseRunnerArgs(argv: readonly string[]): RunnerArgs {
  const args = argv.slice(2);
  let once = false;
  let job: JobId | null = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--once") { once = true; continue; }
    if (a === "--job" || a.startsWith("--job=")) {
      const v = a === "--job" ? args[++i] : a.slice("--job=".length);
      if (!isJobId(v)) throw new Error(`--job 값이 잘못됐다: "${v ?? ""}" (${JOB_IDS.join("|")})`);
      job = v;
      continue;
    }
    throw new Error(`알 수 없는 인자 "${a}" — 러너는 --once·--job <id>만 받는다(예산·모델·공급자·창은 /status/jobs 정책이 정한다)`);
  }
  return { once, job };
}
```

- [ ] **Step 13: 통과 확인 + 커밋**

Run: `npx vitest run --maxWorkers=4 tests/jobs/loop.test.ts`
Expected: PASS — `Tests  31 passed (31)`

```bash
cat > .git/T7-MSG <<'EOF'
feat(jobs): 데몬 한 걸음 loop — 입력→pickNextJob→행 열기→1단위/1회차 실행→닫기→한도면 공급자 정지

- runLoopStep(deps): 수동 소비는 행 열기 전(판정 R14), 행(회차·버킷)은 실행 전에 열어 "진행 중"을 남긴다(R38)
  실행 배선이 던져도 연 행은 failed로 닫는다 · 정지는 기록 뒤·다음 입력 전
- executeJob: 디스패치 = runRound 유무(judge는 batch지만 회차), LimitError → blocked, 그 밖 예외 → failed
- 호출 수는 러너 counters 한 곳(llmCallsOf) — 데몬 쪽 호출 집계 없음(R35)
- 빈손 단위(unitId "")는 링·로그 없음 + 그 판에서 제외 · 회차 잡은 처리 수만큼 시간당 링을 쓴다
- routedPolicy: 주 공급자 정지 시 반대편 전역 칸(R11) · 재설정 미상 한도는 now+1h 탐침(R2)
- 로그 한 줄 규칙 formatStepLine · 인자는 --once·--job뿐

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git add src/jobs/loop.ts tests/jobs/loop.test.ts
git commit -F .git/T7-MSG
```

- [ ] **Step 14: 실패 테스트 — `tests/notes/daemon-startup.test.ts` 전체 교체**

이 파일과 `src/notes/daemon-startup.ts`는 **존치**한다(판정 R31 — Task 10 은퇴의 삭제·`gone` 목록에서 제외; 새 러너가 계속 import한다). 파일 전체(61줄, CRLF)를 다음으로 바꾼다(Edit 도구 — 첫 줄 `/**`부터 끝 `});`까지 한 덩어리 치환).

```ts
/**
 * 데몬 기동 순서(스펙 §7.3 · 실행 구조 리뉴얼 Task 7): 잠금 → 좌초 회차 종결 → 공급자 정지 안내.
 * I/O를 전부 주입받는 조각이라 실제 연결·LISTEN 없이 순서와 분기를 못박을 수 있다
 * (실 LISTEN·advisory lock은 테스트하지 않는다 — 코디네이터 실측).
 */
import { describe, it, expect, vi } from "vitest";
import type { LlmProvider } from "@/db/schema";
import { runDaemonStartup, type DaemonStartupDeps } from "@/notes/daemon-startup";

const deps = (over: Partial<DaemonStartupDeps> = {}) => {
  const calls: string[] = [];
  const d: DaemonStartupDeps = {
    tryLock: vi.fn(async () => { calls.push("tryLock"); return true; }),
    wake: vi.fn(async () => { calls.push("wake"); }),
    abortUnfinishedRuns: vi.fn(async () => { calls.push("abort"); return 0; }),
    loadPaused: vi.fn(async (): Promise<LlmProvider[]> => { calls.push("loadPaused"); return []; }),
    log: vi.fn(),
    ...over,
  };
  return { d, calls };
};
const lines = (d: DaemonStartupDeps) =>
  (d.log as unknown as { mock: { calls: string[][] } }).mock.calls.map((c) => c[0]);

describe("runDaemonStartup", () => {
  it("잠금 성공 → 좌초 종결 → 정지 공급자 조회 순서로 진행한다", async () => {
    const { d, calls } = deps({ abortUnfinishedRuns: vi.fn(async () => 3) });
    const r = await runDaemonStartup(d);
    expect(r).toEqual({ ok: true, aborted: 3, paused: [] });
    expect(calls).toEqual(["tryLock", "loadPaused"]); // abort는 override라 calls에 안 실린다
    expect(d.abortUnfinishedRuns).toHaveBeenCalledOnce();
    expect(d.wake).not.toHaveBeenCalled();
  });

  it("잠금 실패 → 살아 있는 데몬을 깨우고 끝난다(§7.2 — 무엇을 보낼지는 호출부: tick 또는 run:<id>)", async () => {
    const { d } = deps({ tryLock: vi.fn(async () => false) });
    const r = await runDaemonStartup(d);
    expect(r).toEqual({ ok: false, reason: "locked" });
    expect(d.wake).toHaveBeenCalledOnce();
    // 잠금을 못 쥐었으면 남의 회차를 닫지 않는다 — 살아 있는 데몬의 진행 중 행을 aborted로 덮으면 거짓 이력.
    expect(d.abortUnfinishedRuns).not.toHaveBeenCalled();
    expect(d.loadPaused).not.toHaveBeenCalled();
    expect(lines(d).some((l) => l.includes("깨우기 신호만 보내고 종료"))).toBe(true);
  });

  it("잠금 실패 + 깨우기 실패여도 종료 결과는 같다(최선 노력 — 30초 안전망이 덮는다)", async () => {
    const { d } = deps({
      tryLock: vi.fn(async () => false),
      wake: vi.fn(async () => { throw new Error("connection lost"); }),
    });
    await expect(runDaemonStartup(d)).resolves.toEqual({ ok: false, reason: "locked" });
    expect(lines(d).some((l) => l.includes("connection lost"))).toBe(true);
  });

  it("공급자가 정지 중이면 그 목록을 올려 보내고, 멈추는 것은 그 공급자 잡뿐이라고 안내한다", async () => {
    const { d } = deps({ loadPaused: vi.fn(async (): Promise<LlmProvider[]> => ["claude"]) });
    await expect(runDaemonStartup(d)).resolves.toEqual({ ok: true, aborted: 0, paused: ["claude"] });
    const l = lines(d).find((x) => x.includes("한도 정지 중"));
    expect(l).toContain("claude");
    expect(l).toContain("Ollama·수확 잡은 계속");
  });

  it("좌초 0건·정지 없음이면 조용히 기동한다", async () => {
    const { d } = deps();
    await runDaemonStartup(d);
    expect(lines(d)).toEqual([]);
  });
});
```

Run: `npx vitest run --maxWorkers=4 tests/notes/daemon-startup.test.ts`
Expected: FAIL — `3 failed | 2 passed` — 잠금 실패 두 건은 `TypeError: d.notifyRunNow is not a function`(구 구현이 옛 이름을 부른다), 정지 안내 건은 `expected undefined to contain 'claude'`(구 로그 문구).

- [ ] **Step 15: 최소 구현 — `src/notes/daemon-startup.ts` 전체 교체**

파일 전체(34줄, CRLF)를 다음으로 바꾼다(Edit 도구 — 첫 줄 `/**`부터 끝 `}`까지). 존치 파일이다(R31) — 경로를 `src/jobs/`로 옮기지 않는다(Task 10이 구 경로 파일로 지우지 않도록 판정이 여기로 고정했다).

```ts
/**
 * 데몬 기동 순서(스펙 §7.3) — 인박스 여정 T9에서 세우고 실행 구조 리뉴얼 Task 7에서 현행화. 잠금 → 좌초 회차
 * 종결 → 공급자 정지 안내의 **순서와 분기**만 담고 연결·LISTEN·타이머는 호출부(scripts/note-run.ts)에
 * 남긴다: 그 셋은 프로세스 수명에 묶여 테스트가 못 닿지만, 순서는 틀리면 조용히 망가지는 자리다(잠금을
 * 못 쥐고도 남의 회차를 닫는다든지). `--once`도 같은 순서를 탄다 — 잠금을 쥐었으면 살아 있는 데몬이
 * 없다는 뜻이라 미완 행은 좌초가 확실하다.
 *
 * Task 7에서 달라진 것: 정지는 "러너 전체"가 아니라 **공급자별**이다(llm_policy.paused_<provider>_until).
 * 기동 시 정지는 안내일 뿐이고 판정은 매 걸음 pickNextJob이 한다(until이 지나면 스스로 풀린다).
 */
import type { LlmProvider } from "@/db/schema";

export type DaemonStartupDeps = {
  /** pg_try_advisory_lock(NOTE_RUNNER_LOCK_KEY) — 전용 연결에서. false면 다른 러너가 살아 있다. */
  tryLock: () => Promise<boolean>;
  /** 잠금 실패 시의 손잡이: 살아 있는 데몬을 깨우고 끝난다(§7.2). 데몬 기동은 `tick`, `--once --job <id>`는
   *  수동 요청 표지(job_policy.manual_requested_at) + `run:<id>` — 무엇을 보낼지는 호출부가 정한다. */
  wake: () => Promise<void>;
  abortUnfinishedRuns: () => Promise<number>;
  /** 지금 한도로 정지 중인 공급자(until이 미래) — 안내용. */
  loadPaused: () => Promise<LlmProvider[]>;
  log: (msg: string) => void;
};

export type DaemonStartupResult =
  | { ok: false; reason: "locked" }
  | { ok: true; aborted: number; paused: LlmProvider[] };

export async function runDaemonStartup(d: DaemonStartupDeps): Promise<DaemonStartupResult> {
  if (!(await d.tryLock())) {
    d.log("이미 러너가 살아 있다(advisory lock 획득 실패) — 깨우기 신호만 보내고 종료");
    // 알림 실패는 종료 사유가 아니다: 데몬의 30초 안전망이 어차피 다시 판정한다(§7.4).
    try { await d.wake(); } catch (e) { d.log(`깨우기 알림 실패(무시): ${e instanceof Error ? e.message : String(e)}`); }
    return { ok: false, reason: "locked" };
  }
  // 잠금을 쥔 **뒤에만** 남의 행을 닫는다 — 순서가 뒤집히면 살아 있는 데몬의 진행 중 회차를 지운다.
  const aborted = await d.abortUnfinishedRuns();
  if (aborted > 0) d.log(`좌초 회차 ${aborted}건을 aborted로 종결(이전 프로세스가 강제 종료됐다)`);
  const paused = await d.loadPaused();
  if (paused.length > 0) {
    d.log(`공급자 ${paused.join("·")} 한도 정지 중 — 그 공급자를 쓰는 잡만 재개(예정 시각 자동 · /status/jobs [재개])까지`
      + " 건너뛴다(폴백이 살아 있으면 그쪽으로 돈다 · Ollama·수확 잡은 계속)");
  }
  return { ok: true, aborted, paused };
}
```

Run: `npx vitest run --maxWorkers=4 tests/notes/daemon-startup.test.ts`
Expected: PASS — `Tests  5 passed (5)`
(이 시점 `npx tsc --noEmit`은 `scripts/note-run.ts`의 구 `notifyRunNow`·`loadPaused` 배선에서 빨강이다 — Step 16에서 해소. 커밋은 Step 17에서 함께.)

- [ ] **Step 16: `scripts/note-run.ts` 본체 교체(5군데 — Edit 도구, LF 보존. 줄 번호는 2026-09-23 실측, 앵커 문자열이 정본)**

**(1) 머리주석** — `:1-70`(첫 줄 `/**` + 둘째 줄 ` * H-1 노트 러너 — dev 서버 없이 tsx로 직접 실행. 2026-09-19부터 **상주 데몬**이다(인박스 여정 §7).` ~ `import postgres from "postgres";` 바로 위 ` */`) 전체를:

```ts
/**
 * 잡 러너 데몬 — dev 서버 없이 tsx로 직접 실행하는 **상주 프로세스 하나**(실행 구조 리뉴얼 §3).
 * 잡 레지스트리(src/jobs/registry.ts)의 14잡(LLM 8 + 수확 6)을 라운드로빈으로 한 단위씩 돌린다.
 *
 * 실행 모드(인자는 이 넷뿐 — parseRunnerArgs가 그 밖을 거부한다. 예산·모델·공급자·창은 /status/jobs 정책):
 *   `npm run notes:run`                        = 데몬.
 *   `npm run notes:run -- --once`              = 돌 수 있는 잡이 없을 때까지 1패스 돌고 종료(창·주기·상한 준수).
 *   `npm run notes:run -- --job <id>`          = 그 잡만 도는 데몬(디버깅).
 *   `npm run notes:run -- --once --job <id>`   = 그 잡의 첫 1단위/1회차는 수동(창·주기·상한 무시 — 정지
 *                                                공급자만 존중), 이어서 조건대로 소진한 뒤 종료.
 *
 * 뼈대(유지 — 인박스 여정 §7):
 *   1. 잠금  `pg_try_advisory_lock(NOTE_RUNNER_LOCK_KEY)`를 reserve()로 쥔 **전용 연결**에서. 세션에 붙는
 *            잠금이라 프로세스가 죽으면 커널이 푼다. 실패하면 살아 있는 데몬을 깨우고 끝난다(`tick`,
 *            `--once --job`이면 수동 요청 표지 + `run:<id>` — 수동 실행이 데몬을 깨우는 손잡이다).
 *   2. 복구  job_runs의 미완 행을 aborted로 종결(좌초 회차 — 회차 잡 백오프의 재료가 된다).
 *   3. 대기  `LISTEN note_runner`(paper_ready:<id>·run:<jobId>·resume:<provider>·tick) + 30초 안전망
 *            (NOTIFY 유실 대비 + 잠금 건강 확인 → 상실이면 exit 1) + 60분 틱.
 *   SIGINT/SIGTERM은 진행 중 단위를 마치고 멈춘다(두 번째 신호는 즉시 종료). stdout은 run-hidden.vbs가
 *   logs/notes-run.log로 남긴다(창 숨김 실행).
 *
 * 본체(교체 — §3): 깨어날 때마다 걸음(runLoopStep, src/jobs/loop.ts)을 반복한다 — 입력 조립
 * (buildSchedulerInput: 정책·이력·hasWork·링·정지·일일 총량) → pickNextJob(순수) → 행 열기(run-record: 한
 * 단위 잡은 60분 버킷 행, 회차 잡은 회차 행 — 실행 동안 finished_at null = 진행 중) → 실행(runOne 1단위 |
 * runRound 1회차) → 행 닫기 → 한도면 그 공급자 정지 → 다시 입력 조립. 고를 잡이 없으면 대기. 한 번에 한 단위만 돌고 재판정하는 이유: 종전 판정은
 * 노트 백로그가 있는 동안 틱을 노트가 가져가 배치·큐레이션이 굶었다(§1 실측). 판정·기록·집행은 전부
 * 테스트가 닿는 src/jobs/*에 있고 이 파일은 연결·타이머·프로세스 신호만 쥔다(import하면 main()이 도는
 * 파일이라 테스트가 못 닿는다).
 *
 * LLM 호출은 프로세스당 하나의 createLlmCaller(src/jobs/llm-call.ts)다 — 명령 1회 실행(execCommand)만
 * 여기 남는다(execFileSync·임시 파일·한도 판정 입구는 OS 결합이라). 기동 만회(꺼져 있던 동안 도래한 주기
 * 잡·밀린 배치·백로그)는 별도 코드가 없다: 기동 직후 첫 판정이 자연히 그것들을 고른다.
 */
```

**(2) import 블록** — `:71-128`(`import postgres from "postgres";` ~ `import type { LlmProvider } from "@/db/schema";`) 전체를:

```ts
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as schema from "@/db/schema";
import { NOTE_RUNNER_LOCK_KEY, NOTE_RUNNER_CHANNEL, NOTE_RUNNER_SAFETY_POLL_MS } from "@/db/schema";
import type { Db } from "@/db/client";
// 세션 tz 고정(I-2) — 이 프로세스가 쓰는 시각이 웹 풀과 같은 뜻이어야 한다(pg-options.ts 도크).
import { PG_CONNECTION } from "@/db/pg-options";
import { formatRunError, abortUnfinishedRuns } from "@/ops/job-runs";
import { embed } from "@/embeddings/model";
import { notifyNoteRunner } from "@/notes/notify";
import { runDaemonStartup } from "@/notes/daemon-startup";
import { limitFromExecError, readProviderOutput, LimitError } from "@/notes/llm-limit";
import { resolveCodexExecutable, CLAUDE_CALL_TIMEOUT_MS, type ProviderCommand } from "@/notes/llm-provider";
import { JOB_IDS, type JobId } from "@/jobs/ids";
import { JOB_META } from "@/jobs/registry-meta";
import { JOB_REGISTRY } from "@/jobs/registry";
import type { JobCtx } from "@/jobs/runners/types";
import { createLlmCaller, type LlmCaller } from "@/jobs/llm-call";
import { loadLlmPolicy, loadJobPolicies, pauseProvider, requestManual } from "@/jobs/policy";
import { pickNextJob, routeProvider } from "@/jobs/scheduler";
import { parseSignal, formatSignal } from "@/jobs/signals";
import { lockHealth, startSafetyPoll, type SafetyPoll } from "@/jobs/daemon-guards";
import {
  createDaemonMemory, buildSchedulerInput, consumeManual, noteStep, seedDailyCounter, pausedProviders, isRoundJob,
  JOB_TICK_MS,
} from "@/jobs/state";
import { openRound, closeRound, recordUnitStart, recordUnitEnd } from "@/jobs/run-record";
import {
  drainSteps, executeJob, routedPolicy, parseRunnerArgs, PUMP_STEP_CAP, ONCE_STEP_CAP,
  type LoopDeps,
} from "@/jobs/loop";
```

**(3) 삭제** — `:132-144`(`// 예산 플래그(--limit·--enrich-limit·--paper)는 resolveRunBudget이 직접 읽는다 — 이름이 여기` ~ `let secondaryBuildWarned = false;`) 13줄을 지운다(`function log` 다음 빈 줄 하나만 남긴다). 이어지는 `/** codex 실행 파일은 회차당 한 번만 찾는다` 블록·`quoteForShell`은 **손대지 않는다**. `execCommand`는 아래 (4)의 주석 한 줄만 바꾼다.

**(4) `execCommand` 주석 한 줄** — `:189`(원래 줄 번호; (3) 삭제 뒤엔 `:176`) 한 줄

```ts
      // primaryFailureReason의 사유는 그대로 살아 있다(claude -p는 성공 시 stderr가 비어 차이가 없다).
```

을 다음으로(들여쓰기 6칸 그대로 — 사라지는 함수 이름이 남으면 아래 구 심볼 grep이 걸린다):

```ts
      // llm-call(Task 5) 폴백 로그의 사유(stderr 우선)는 그대로 살아 있다(claude -p는 성공 시 stderr가 비어 차이가 없다).
```

**(5) 본체** — `:225`(`/** 폴백 로그에 실을 주 공급자 실패 사유 — **stderr 우선, 뒤 300자, 한 줄**.`)부터 파일 끝(`:958` `main().catch((e) => { console.error(e); process.exit(1); });`)까지 전체를:

```ts
// ── 데몬 상태(프로세스 한 벌) ────────────────────────────────────────────────
let running = false;                    // 직렬 보장 — 걸음은 한 번에 하나
let stopping = false;                   // SIGINT/SIGTERM
let idleResolve: (() => void) | null = null;
/** 판정 입력의 메모리 몫 — 시간당 링·일일 카운터·받은 신호·수동 요청(state.ts DaemonMemory). */
const mem = createDaemonMemory();

/**
 * 프로세스당 LLM 호출기 하나(Task 5 · 판정 R6). 명령 1회 실행은 위 execCommand(OS 결합)를 넘긴다.
 * onLimit: 폴백이 답해 호출이 **성공해도** 주 공급자의 한도는 여기로 온다 — 정지를 걸어 두지 않으면 다음
 * 단위가 막힌 주 공급자를 또 먼저 두드린다. 콜백이 동기라 저장은 흘려보내고 실패만 로그로 남긴다
 * (resetAt null = "지금+1h 탐침"은 pauseProvider가 해석 — 판정 R2). 호출이 **던진** 한도·blocked 결과는
 * 걸음이 기다려서 다시 건다(loop.ts) — 같은 칸 두 번은 무해하다.
 */
function makeCaller(db: Db): LlmCaller {
  return createLlmCaller({
    exec: execCommand,
    run: {
      cwd: process.cwd(), isWin: process.platform === "win32", codexExecutable, env: process.env,
      outputFile: () => path.join(os.tmpdir(), `ah-llm-${process.pid}-${Date.now()}.md`),
    },
    log,
    onLimit: (e) => {
      log(`한도 관찰 — ${e.provider}${e.resetAt ? ` · 재설정 ${e.resetAt.toISOString()}` : " · 재설정 미상(1시간 뒤 탐침)"}`);
      void pauseProvider(db, e.provider, e.resetAt).catch((err) => log(`공급자 정지 기록 실패: ${formatRunError(err)}`));
    },
  });
}

/** 걸음 하나의 배선 — 판정·기록·집행은 전부 src/jobs/*에 있고 여기는 DB·호출기·프로세스 상태를 닫아 넘길 뿐이다. */
function loopDeps(db: Db, caller: LlmCaller, only: JobId | null): LoopDeps {
  return {
    now: () => new Date(),
    buildInput: () => buildSchedulerInput(db, mem, { only, log, registry: JOB_REGISTRY }),
    pick: pickNextJob,
    roundJob: (jobId) => isRoundJob(JOB_REGISTRY[jobId]),
    consumeManual: (jobId) => consumeManual(db, mem, jobId),
    openRound: (jobId) => openRound(db, jobId),
    recordUnitStart: (jobId) => recordUnitStart(db, jobId),
    run: async (jobId, manual) => {
      // 정책은 실행 직전에 다시 읽는다 — 판정과 실행 사이에 사람이 공급자·모델을 바꿨으면 새 값으로 돈다
      // (1단위 = 1스냅샷: 한 논문의 note·suggest가 같은 칸으로 만들어진다 — 종전 §7.7 규율).
      const [llm, policies] = await Promise.all([loadLlmPolicy(db), loadJobPolicies(db)]);
      const base = policies[jobId];
      // 주 공급자가 정지면 폴백 쪽 전역 칸으로 바꿔 탄다(판정 R11) — 정지 공급자를 매 단위 두드리지 않게.
      const policy = JOB_META[jobId].usesProvider
        ? routedPolicy(base, llm, routeProvider(base, { claude: llm.pausedClaudeUntil, codex: llm.pausedCodexUntil }, new Date()))
        : base;
      // 호출 수는 러너가 결과 counters에 싣는다(Task 4 trackLlm — R35) — 여기서 호출기를 감싸 따로 세지 않는다.
      const ctx: JobCtx = {
        db, policy, llm, embed, log, manual,
        callLlm: caller.forPolicy(policy, llm),
        shouldStop: () => stopping,
      };
      return executeJob(JOB_REGISTRY[jobId], ctx);
    },
    recordUnitEnd: async (open, u, extra) => { await recordUnitEnd(db, open, u, extra); },
    closeRound: (runId, r, extra) => closeRound(db, runId, r, extra),
    afterStep: (jobId, step, now) => noteStep(mem, jobId, step, now),
    pause: async (provider, until) => { await pauseProvider(db, provider, until); },
    log,
  };
}

/**
 * 처리 루프 — 직렬. 진행 중이면 신호만 mem.signals에 쌓이고 즉시 돌아가며(running), 진행 중인 판이 다음
 * 걸음의 입력으로 그 신호를 가져간다. 판이 idle로 끝난 **바로 그 사이**에 온 신호는 finally가 한 판 더 연다
 * (안 그러면 30초 안전망까지 기다린다 — 수동 요청은 표지가 남아 어차피 잡히지만 늦다).
 */
async function pump(db: Db, caller: LlmCaller, only: JobId | null): Promise<void> {
  if (running) return;
  running = true;
  try {
    const r = await drainSteps(loopDeps(db, caller, only), { cap: PUMP_STEP_CAP, shouldStop: () => stopping });
    if (r.reason === "cap") {
      log(`한 판 ${r.steps}걸음 — 다음 안전망(${NOTE_RUNNER_SAFETY_POLL_MS / 1000}초)이 잇는다(한 판이 루프를 붙잡지 않게)`);
    }
  } catch (e) {
    // 루프를 죽이지 않는다 — 30초 안전망이 다음 판정을 다시 부른다(DB 일시 장애가 데몬을 끝내면
    // 스케줄러 재시작에 기대게 되고, 그 사이 백로그가 쌓인다). 열린 회차 행은 다음 기동이 aborted로 닫는다.
    log(`루프 오류(대기로 복귀): ${formatRunError(e)}`);
  } finally {
    running = false;
    if (stopping && idleResolve) { idleResolve(); idleResolve = null; }
    else if (!stopping && mem.signals.length > 0) void pump(db, caller, only);
  }
}

/** SIGINT/SIGTERM — 진행 중 단위를 마치고 멈춘다. 두 번째 신호는 즉시 종료(데몬·--once 공용). */
function installStopHandlers(): void {
  let stopRequests = 0;
  const onStop = (name: string) => {
    stopRequests++;
    if (stopRequests >= 2) { log(`${name} 재수신 — 즉시 종료(진행 중 호출은 버린다)`); process.exit(130); }
    stopping = true;
    log(`${name} — 진행 중 호출을 마치고 종료한다(최대 ${CLAUDE_CALL_TIMEOUT_MS / 60_000}분. 다시 누르면 즉시)`);
    if (!running && idleResolve) { idleResolve(); idleResolve = null; }
  };
  process.on("SIGINT", () => onStop("SIGINT"));
  process.on("SIGTERM", () => onStop("SIGTERM"));
}

async function runDaemon(url: string, only: JobId | null): Promise<void> {
  const workSql = postgres(url, { max: 2, idle_timeout: 10, connection: PG_CONNECTION });
  const db = drizzle(workSql, { schema }) as unknown as Db;
  // 잠금·LISTEN 전용 연결 — Drizzle 풀과 **별개**다. advisory lock은 세션에 붙으므로 풀이 돌려쓰는
  // 커넥션에 걸면 그 커넥션이 반환·재사용되는 순간 조용히 풀린다. reserve()로 한 커넥션을 프로세스
  // 수명 내내 쥔다(postgres.js의 listen은 그와 별개로 자기 연결을 쓴다 — 끊기면 자동 재-LISTEN).
  const ctl = postgres(url, { max: 1, connection: { ...PG_CONNECTION, application_name: "ah-note-runner" } });
  const caller = makeCaller(db);
  let lock: Awaited<ReturnType<typeof ctl.reserve>> | null = null;
  let listener: { unlisten: () => Promise<void> } | null = null;
  let poll: SafetyPoll | null = null;
  let tick: ReturnType<typeof setInterval> | null = null;
  installStopHandlers();

  try {
    lock = await ctl.reserve();
    const held = lock;
    const startup = await runDaemonStartup({
      tryLock: async () => {
        const [row] = await held<{ locked: boolean }[]>`select pg_try_advisory_lock(${NOTE_RUNNER_LOCK_KEY}) as locked`;
        return row?.locked === true;
      },
      wake: () => notifyNoteRunner(db, formatSignal({ kind: "tick" })),
      abortUnfinishedRuns: () => abortUnfinishedRuns(db),
      loadPaused: async () => pausedProviders(await loadLlmPolicy(db), new Date()),
      log,
    });
    if (!startup.ok) return; // 잠금 실패 — 신호는 보냈다. exit 0으로 조용히 끝난다.
    const seeded = await seedDailyCounter(db, mem);
    if (seeded > 0) log(`오늘 LLM 호출 ${seeded}회를 일일 총량에 되살렸다(재시작이 총량을 새로 채우지 않게 — 화면의 오늘 호출과 같은 수)`);

    log(`데몬 시작 — 잠금 ${NOTE_RUNNER_LOCK_KEY}·채널 ${NOTE_RUNNER_CHANNEL}`
      + `·안전망 ${NOTE_RUNNER_SAFETY_POLL_MS}ms·틱 ${JOB_TICK_MS / 60_000}분`
      + `·${only ? `잡 ${only}만` : `잡 ${JOB_IDS.length}종 라운드로빈`}`);
    // 깨우기를 첫 판정보다 **먼저** 건다(09-20 실측 — 기동 직후 긴 회차 동안 온 신호가 유실됐다). pump는
    // running 가드로 직렬이라 먼저 걸어도 신호는 mem.signals에 쌓이고 다음 걸음의 입력이 된다.
    listener = await ctl.listen(NOTE_RUNNER_CHANNEL, (payload) => {
      const s = parseSignal(payload);
      if (!s) { log(`알 수 없는 신호 무시: ${payload}`); return; }
      log(`신호 ${payload}`);
      mem.signals.push(s);
      void pump(db, caller, only);
    });
    // 기동 만회: 꺼져 있던 동안 도래한 주기 잡·밀린 배치·백로그는 첫 판정이 자연히 고른다(별도 코드 없음).
    mem.signals.push({ kind: "tick" });
    await pump(db, caller, only);
    /**
     * 안전망 틱 1회 — **잠금 점검 먼저, 그다음 판정**(리뉴얼 전과 같은 규율).
     * advisory lock은 세션에 붙으므로 이 커넥션이 조용히 끊겼다 다시 붙으면 잠금만 사라진다:
     * 프로세스는 멀쩡한데 둘째 러너가 들어와 같은 단위를 동시에 돈다. 상실이면 **이 프로세스가 물러난다**
     * — 스케줄러가 1분 뒤 되살리고, 그때 잠금을 쥔 쪽이 하나로 남는다(먼저 죽는 쪽이 늘 안전한 쪽이다).
     * 점검 자체가 실패하면(DB 일시 장애) 판단을 미룬다.
     */
    const safetyTick = async (): Promise<void> => {
      try {
        const [row] = await held<{ n: number }[]>`
          select count(*)::int as n from pg_locks
          where locktype = 'advisory' and objid = ${NOTE_RUNNER_LOCK_KEY} and pid = pg_backend_pid()`;
        let reacquired = false;
        if (Number(row?.n ?? 0) === 0) {
          const [r] = await held<{ locked: boolean }[]>`select pg_try_advisory_lock(${NOTE_RUNNER_LOCK_KEY}) as locked`;
          reacquired = r?.locked === true;
        }
        const health = lockHealth(Number(row?.n ?? 0), reacquired);
        if (health === "lost") {
          log("잠금 상실 — 다른 러너가 있음. 이 프로세스는 물러난다(스케줄러가 1분 뒤 재시작)");
          process.exit(1);
        }
        if (health === "reacquired") log("잠금이 끊겼다 다시 잡혔다(연결 재수립) — 계속 진행");
      } catch (e) {
        log(`잠금 확인 실패(다음 주기에 다시 본다): ${formatRunError(e)}`);
      }
      await pump(db, caller, only);
    };
    // 안전망은 startSafetyPoll(가짜 타이머로 못박은 조각)에 맡긴다. 여기서 setInterval을 직접 부르면
    // 주기 리터럴과 예외 삼킴이 테스트 밖으로 새어 나간다.
    poll = startSafetyPoll(() => { void safetyTick(); }, NOTE_RUNNER_SAFETY_POLL_MS,
      (e) => log(`안전망 폴링 오류(다음 주기에 다시 본다): ${formatRunError(e)}`));
    // 60분 틱 — 판정은 신호 종류를 가리지 않으므로 이 틱은 "로그에 남는 정시 깨우기"다(안전망이 같은
    // 판정을 더 자주 부른다). partial 회차의 "다음 틱"도 같은 60분 단위다(JOB_TICK_MS 한 원천).
    tick = setInterval(() => { mem.signals.push({ kind: "tick" }); void pump(db, caller, only); }, JOB_TICK_MS);

    await new Promise<void>((resolve) => {
      if (stopping && !running) { resolve(); return; }
      idleResolve = resolve;
    });
    log("종료");
  } finally {
    if (poll) poll.stop();
    if (tick) clearInterval(tick);
    if (listener) { try { await listener.unlisten(); } catch { /* 종료 경로 — 무시 */ } }
    if (lock) {
      // 연결을 닫기만 해도 커널이 풀지만, 명시 해제가 있으면 다음 기동이 곧바로 잠금을 잡는다.
      try { await lock`select pg_advisory_unlock(${NOTE_RUNNER_LOCK_KEY})`; } catch { /* 무시 */ }
      lock.release();
    }
    await ctl.end({ timeout: 5 });
    await workSql.end({ timeout: 5 });
  }
}

/**
 * `--once` — 잠금을 쥐고 돌 수 있는 잡이 없을 때까지 걸음을 반복한 뒤 끝난다(창·주기·상한 준수).
 * `--job <id>`가 있으면 그 잡만 싣고 첫 걸음을 수동으로 연다(계약 해석 10). `process.exit(0)`이 아니라
 * `return`인 이유: finally가 잠금을 풀고 연결을 닫는다(중간 exit는 그 정리를 건너뛴다).
 */
async function runOnce(url: string, job: JobId | null): Promise<void> {
  const workSql = postgres(url, { max: 2, idle_timeout: 10, connection: PG_CONNECTION });
  const db = drizzle(workSql, { schema }) as unknown as Db;
  const ctl = postgres(url, { max: 1, connection: { ...PG_CONNECTION, application_name: "ah-note-run-once" } });
  const caller = makeCaller(db);
  let lock: Awaited<ReturnType<typeof ctl.reserve>> | null = null;
  installStopHandlers();
  try {
    lock = await ctl.reserve();
    const held = lock;
    const startup = await runDaemonStartup({
      tryLock: async () => {
        const [row] = await held<{ locked: boolean }[]>`select pg_try_advisory_lock(${NOTE_RUNNER_LOCK_KEY}) as locked`;
        return row?.locked === true;
      },
      // 데몬이 살아 있다 — --job이면 수동 요청 표지(NOTIFY 유실 대비)를 남기고 그 잡을 깨운다. 아니면 판정만 깨운다.
      wake: async () => {
        if (job) {
          await requestManual(db, job);
          await notifyNoteRunner(db, formatSignal({ kind: "run", jobId: job }));
        } else {
          await notifyNoteRunner(db, formatSignal({ kind: "tick" }));
        }
      },
      abortUnfinishedRuns: () => abortUnfinishedRuns(db),
      loadPaused: async () => pausedProviders(await loadLlmPolicy(db), new Date()),
      log,
    });
    if (!startup.ok) return;
    await seedDailyCounter(db, mem);
    if (job) mem.manual.add(job);
    const r = await drainSteps(loopDeps(db, caller, job), { cap: ONCE_STEP_CAP, shouldStop: () => stopping });
    log(`--once 끝 — ${r.steps}걸음(${r.reason === "idle" ? "더 돌 잡 없음"
      : r.reason === "stop" ? "종료 요청" : "걸음 상한 — 남은 일은 데몬이 잇는다"})`);
  } finally {
    if (lock) {
      try { await lock`select pg_advisory_unlock(${NOTE_RUNNER_LOCK_KEY})`; } catch { /* 무시 */ }
      lock.release();
    }
    await ctl.end({ timeout: 5 });
    await workSql.end({ timeout: 5 });
  }
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL 없음 — --env-file=.env.local 확인");
  const args = parseRunnerArgs(process.argv); // 잘못된 인자면 throw — 아무 잡도 돌지 않는다
  if (args.once) await runOnce(url, args.job);
  else await runDaemon(url, args.job);
}

main().catch((e) => { console.error(e); process.exit(1); });
```

검사(데몬은 **실행하지 않는다** — 형 검사와 grep만):

```bash
npx tsc --noEmit
# 기대: 출력 없음
grep -nE "drainNotes|drainBatch|drainCurate|curateDueNow|planNextWork|mergeSignal|parseNotifyPayload|loadOrInitPolicy|consumeRunNow|runOptsFromPolicy|llmCounters|secondaryBuildWarned|primaryFailureReason|callProvider|resolveRunBudget|readProviderFlags|failCooldown|BATCH_TICK_MS|DRAIN_DEFAULT_CAP|recordRun|BlockedSignal" scripts/note-run.ts
# 기대: 출력 없음(구 본체 심볼 0 — (4)의 주석 한 줄까지 고쳤으면)
grep -nE "tallyReply|LlmTally|countCalls|StepTally|extra\.calls" scripts/note-run.ts src/jobs/state.ts src/jobs/run-record.ts src/jobs/loop.ts
# 기대: 출력 없음(판정 R35 — 호출 수는 러너 counters 한 곳, R28 — llm-call 집계 헬퍼 폐기)
grep -nE "note_run_policy|noteRunPolicy|runNowRequested|weekly-run|runWeekly|evolution|--stage|drain_notes|drain_batch|drain_curate|STAGE_MODES" scripts/note-run.ts src/jobs/state.ts src/jobs/run-record.ts src/jobs/loop.ts src/notes/daemon-startup.ts
# 기대: 출력 없음(Task 10 트립와이어 금지어 0 — 주석 포함)
grep -c "function execCommand\|function quoteForShell\|const codexExecutable = resolveCodexExecutable" scripts/note-run.ts
# 기대: 3(유지 블록이 살아 있다)
```

- [ ] **Step 17: 커밋**

```bash
cat > .git/T7-MSG <<'EOF'
feat(runner): 데몬 본체를 잡 레지스트리 걸음 반복으로 교체 — 골격(잠금·LISTEN·안전망·틱·종료) 유지

- scripts/note-run.ts: pump = drainSteps(runLoopStep) — 신호→입력→pickNextJob→행 열기→1단위/1회차→닫기→재판정
  구 drainNotes·drainBatch·drainCurate·curateDueNow·구 runOnce·정책 한 행 읽기·run_now 소비·모듈 카운터 삭제
- LLM 호출은 프로세스당 createLlmCaller 하나(onLimit → 공급자 정지) · 주 공급자 정지 시 폴백 쪽 전역 칸으로(R11)
- --once(돌 잡 없을 때까지 1패스)·--job <id>(그 잡만, --once면 첫 걸음 수동) · 그 밖 인자는 거부
- 기동: 잠금 실패 시 tick(또는 수동 표지 + run:<id>)으로 깨우기 · 오늘 호출 수(todayLlmCalls)를 일일 총량에 되살림
- 호출 수는 러너 counters 한 곳 — 데몬 쪽 호출 집계 없음 · execCommand 주석의 구 함수 이름 정리
- daemon-startup(존치): notifyRunNow → wake, 정지는 공급자별 목록(안내만 — 판정은 매 걸음)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git add scripts/note-run.ts src/notes/daemon-startup.ts tests/notes/daemon-startup.test.ts
git commit -F .git/T7-MSG
```

- [ ] **Step 18: 관련 스위트 + 전량 + 형 검사**

```bash
npx vitest run --maxWorkers=4 tests/jobs tests/notes/daemon-startup.test.ts tests/notes/note-runner-loop.test.ts tests/notes/stage-names.test.ts tests/ops/job-runs.test.ts tests/api/curate-now.test.ts
# 기대: 전부 PASS(tests/jobs는 Task 1~6 파일 + 이 태스크 3파일)
npx vitest run --maxWorkers=4 2>&1 | tail -6
# 기대: Tests = N0 + 70 passed, 실패 0 (Step 0 기준선 대비 · 파일 수 F0 + 3)
npx tsc --noEmit
# 기대: 출력 없음
git status --short
# 기대: "?? .claude/" "?? output/"(+ 코디네이터 임시 파일)뿐 — 추적 파일 미커밋 0
```
데몬·`--once`는 **실행하지 않는다**(Global Constraints). 실측(기동 만회·라운드로빈·verify.author 진행·judge 소진·한도 정지/재개)은 코디네이터 §7 운영 절차의 몫이다.


---

### Task 8: 요약 한 벌 · 이력 · 상태 API 4종

스펙 §5(상태 5어휘·요약 한 벌·이력 표)·§6(API 목록·/status/jobs 표 데이터)과 skeleton Interfaces "T7"(= 이 Task 8 — R29 재번호)을 옮긴 태스크. Task 1(어휘·표)·Task 2(메타·`LEGACY_JOB_LABELS`·`jobLabelOf`·`cheapBacklog`·정책 로더)·Task 3(`jobBackoffUntil`·`routeProvider`·`formatSignal`)·Task 4/5(러너 counters 키 표 — R36)·Task 6(`JOB_REGISTRY`)·Task 7(데몬이 쓰는 행 형상·`todayLlmCalls`) 위에 **읽는 쪽 한 벌**을 세운다: 요약 문장(`summarizeRun`) · 표 데이터(`loadJobsState`) · 수동 입구(`requestJobRun`) · 쓰기 라우트 4종. 화면(Task 9)은 이 태스크가 만든 것만 import하고, 구 라우트 셋(`/api/notes/policy`·`/api/ops/run`·`/api/notes/curate-now`)의 삭제는 Task 10이다.

> **구현자 제약(Global Constraints 재기재):** `claude -p`·codex·데몬(`scripts/note-run.ts`)·`register-task`·dev 서버 재시작·실 네트워크·실DB 쓰기 금지 — 테스트는 PGlite(`tests/helpers/db.ts` `createTestDb`)뿐. 이 태스크는 마이그레이션이 **없다**(0051은 Task 1). `git add`는 경로 열거(`.claude/`·`storage/`·`output/`·`.superpowers/` 금지), 메시지는 `git commit -F <파일>`(BOM 금지), 끝에 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`. PowerShell `Get/Set-Content`로 소스 편집 금지. 전량 vitest는 `--maxWorkers=4`.
>
> **완료 조건:** `npx tsc --noEmit` 0 오류 · Step 8의 관련 파일 vitest 전량 초록 · 전량 = 기준선 + 32(신규 51 − 옮겨 지운 19)·실패 0 · 커밋 3개.

#### ⚑ 결정(이 태스크가 정한다 — R17·R18·R27·R35~R40 반영)

1. **`src/ops/job-runs.ts`에서 살릴 것 / 옮길 것 / 지울 것.**
   - 살림(그대로): `recordRun`(Task 10이 weekly-steps를 지울 때까지 소비자 존재 — 그 뒤 존폐는 Task 10) · `BlockedSignal` · `abortUnfinishedRuns`·`ABORTED_RUN_SUMMARY`(Task 7 데몬 기동 종결) · `lastOkRunOf`·`lastOkOf` · `failureStreakOf`·`runFailureStreak`(Task 3 `jobBackoffUntil`의 입력 — 이 태스크는 **직접 부르지 않는다**, R39) · `lastOkBySource`(신선도 카드) · `formatRunError` · summary shape 타입 7종(`NoteRunSummary`·`WeeklyRunSummary`·`RebuildRunSummary`·`JudgeRunSummary`·`ValueRunSummary`·`ErrorRunSummary`·`BlockedRunSummary` — 생산자(weekly-steps·drain-notes·note-run·run-verify 테스트)가 아직 import하고, 새 라벨 표가 `keyof`로 묶어 **과거 행 판독**에 계속 쓴다).
   - 넓힘: `recentRuns(db, limit, job?)` — 셋째 인자 `job`(이력 표 잡 필터 §5 · 잡별 최근 N). 질의 인자 타입 `JobName`(schedule.ts 구 간격 표에서 파생 — `verify.author` 같은 새 id를 모른다) → `JobRunName`(Task 1 `src/jobs/ids.ts`).
   - 옮김: `summarizeRun` → `src/jobs/summary.ts`(시그니처 `summarizeRun(job, summary, unitCount)`).
   - 지움: `SummarizableKey` · `import type { CurateRunSummary }`(summarizeRun 전용이었다) · `JobName` import.
   - 파일 통째 이사(`src/jobs/`로)는 하지 않는다 — 소비처 9곳의 import 경로 교체가 이 태스크의 뜻(요약 한 벌)과 무관한 소음이다.
2. **요약 = 잡별 라벨 표, 키는 러너 실제 키(R36).** 구 `summarizeRun`은 잡 id를 받지 않아 **키 모양으로 생산자를 추측**했다(노트 러너 칸 · 주간 계열 칸 · 큐레이션 `called` 입구 — 3벌 분기가 한 함수에 얽혀, judge의 `candidates`·s2의 `skipped`와 curate 칸이 충돌하지 않게 입구 술어로 피해 다녔다). 행이 `job`을 들고 있으므로 이제 **잡의 표를 고르고 그 표만 읽는다**: 충돌이 사라지고(judge `promoted`="승격" vs 기관 `vPromoted`="기관 승격"), 기관 검증의 프로필이 "저자 프로필"로 찍히던 오표기가 닫히고, 수확 4잡이 "완료" 한 단어로 남던 구멍이 표 한 줄씩으로 메워진다.
   - **새 행의 counters는 전부 숫자다**(Task 7 `addCounters`가 비숫자를 버린다). 표는 Task 4·Task 5 Produces의 키 표를 **그대로** 읽는다: note `doneA`·`failed`(note 단위는 `doneB`를 안 싣는다) / suggest `doneB`·`failed` / enrich `EnrichTally` / verify.* `PassVTally` / curate `candidates`·`called`(0/1)·`calls`·`unreadable`·`merged`·`renamed`·`proposed`·`skipped` / judge `candidates`·`judged`·`applied`·`promoted`·`parseFailed`, 미가동 회차는 `skipped: 1` / cwc `done`·`skipped`·`failed`(수)·`remaining`·`benchmarks`·`links` / github `targets`·`done`·`skipped`·`rateStopped`(0/1) / conferences `conferences`·`scanned`(수)·`deferred`·`matched`·`labeled`·`unlabeled`·`retried`·`errors`(수) / s2 `filled`·`done`·`skipped`·`failed`·`remaining` / authors `updated`·`failed` / rebuild `BuildReport` 숫자 칸 + `unrecognizedStyle`(수).
   - **과거 행도 같은 표로 읽는다**: 0051 이전 행은 같은 잡 이름에 옛 형상을 남겼다(curate `called` 불리언 · judge `skipped: true` · s2 `s2Filled` · authors `{value}` · 수확 `failed`·`errors` 배열 · rebuild `unrecognizedStyle` 배열). 머리 함수가 불리언·숫자를 둘 다 받고, `countOf`가 배열은 길이로 세며, 옛 키는 새 키와 같은 라벨로 한 줄씩 둔다(한 행에 둘이 같이 온 적은 없다).
   - 표 키는 **생산자 타입의 `keyof`에 묶는다**(`Vocab<T>`) — 구 `SummarizableKey` 규율의 계승. 생산자 타입이 없는 새 키(s2 `filled`·authors `updated`·cwc `benchmarks` 등 — 러너 counters는 `Record<string, number>`)는 summary.ts의 로컬 형상 타입으로 적고, 킬 스위치는 러너 Produces 모양 그대로 심은 `tests/jobs/summary.test.ts` 픽스처다.
   - **버킷 행(Task 7)**: 고정 칸(`unitsOk`·`unitsFailed`·`unitsBlocked`·`lastUnitId`)은 요약에 싣지 않고(실패 수는 잡 counters의 `failed`·`failedD`·`failedV`가 이미 센다), 실패 사유 `lastError`는 끝에 "마지막 실패: …"(80자)로 붙인다(R36·A26 — `error`는 행 전체 예외 전용이라 "오류: …"와 말을 가른다). LLM 호출 칸(`llmClaude`·`llmCodex`·`llmFallbacks`)도 새 잡 표에는 없다 — 공급자·모델은 이력 표의 별 열이다(구 `notes` 표만 옛 순서대로 읽는다).
   - 구 잡(`weekly`·`notes`·`evolution`)은 과거 행 판독용 요약 표를 둔다. 즉시·배치 잡은 앞에 단위 머리(`${meta.unit} ${unitCount}` — "논문 3")가 선다(60분 묶음 행의 크기).
   - **잡 이름 라벨은 이 파일에 없다(R27)** — 리포의 잡 라벨 함수는 Task 2 `registry-meta.ts`의 `jobLabelOf` 하나다(초안의 자체 `jobLabel`은 폐기). 이력 행 라벨은 `view.ts toRunView`가 `jobLabelOf`로 채운다.
3. **데몬 가동·마지막 활동.** `alive` = `lockHeld` = `pg_locks`에 advisory `NOTE_RUNNER_LOCK_KEY`(7101) **granted 행이 있나**(데몬 프로세스가 죽으면 세션이 끊겨 커널이 잠금을 푼다 — 가장 싼 살아 있음의 사실. PGlite에서 `pg_try_advisory_lock(7101)`→`pg_locks` 1행→unlock→0행을 초안 시점에 실측 완료). 두 칸이 오늘 같은 사실인 것은 의도다(하트비트가 생기면 갈라질 자리). `lastTickAt` = **job_runs 전 행의 `max(coalesce(finished_at, started_at))`** — 버킷 행은 시작 뒤 한 시간 동안 `finished_at`이 전진하므로 "최신 시작 행"이 아니라 최신 활동을 고른다. 별도 하트비트는 **두지 않는다**: 스키마 칸(0051 밖)과 30초마다의 쓰기를 부르는데 살아 있음은 잠금이 이미 답한다. 뜻은 "마지막 활동"이고(한가한 데몬은 가동 중이어도 오래된 값) Task 9 화면도 그렇게 부른다.
4. **뷰 시각은 ISO 문자열(R17) · 진행 중 = `finished_at` null(R38).** `next.at`·`last.at`·`RunView.startedAt/finishedAt`은 **`string`(ISO)** — `GET /api/jobs/state`의 JSON과 서버 첫 렌더가 같은 형상이어야 Task 9 클라가 30초 새로고침 뒤 타입을 속이지 않는다(`policy: EffectiveJobPolicy`만 Task 2 타입 그대로 — `manualRequestedAt`은 JSON에서 문자열이 된다는 것을 Task 9가 안다). 표 로더는 Task 7의 `src/jobs/state.ts`(데몬 메모리를 먹는 판정 입력)와 섞지 않고 새 파일 `src/jobs/view.ts`에 둔다. 이름·형상은 R18 정본: `loadJobsState(db, now)`(셋째 인자 `deps`는 선택 — hasWork 주입·이력 필터) · `RunView.status: JobRunStatus`. **진행 중은 status 칸이 아니라 `finishedAt === null`로 가른다** — Task 7은 즉시·배치 단위를 시작할 때 그 시간 버킷 행을 열고(`finished_at` null) 끝날 때 닫으며, 회차 행도 열린 채 돈다(R38). 미완 행의 status 컬럼은 기본값·직전 집계라 화면은 `finishedAt`을 먼저 보고, 요약 문장은 "진행 중"이다. `RunView`에 `unitCount` 칸 없음(단위 수는 요약 문장 머리에 이미 있다). 잡 행의 `last`는 마지막 **종결** 행이다(단위가 도는 동안 다시 열린 이번 시간 버킷은 `status: "running"`이 말하고, `last`는 그 직전 종결 행을 보인다).
5. **정지 시각의 출처(`providers.<p>.estimated` — R2·R18·R37).** `paused_<p>_until` 칸에는 출처가 없다(0051 컬럼 밖 — Task 2 `pauseProvider(db, p, null)`이 now+1h를 **값으로** 저장한다). Task 7은 blocked 단위·회차를 기록할 때 summary에 고정 형상 `{ blockedReason: "limit:<provider>", resetAt: ISO | null }`을 싣는다(R37). 그래서 그 공급자의 **가장 최근 한도 기록**(최신 활동 순)의 `resetAt`이 정지 시각과 **같은 순간**일 때만 `estimated: false`(CLI가 알려 준 재설정)이고, `resetAt` null(= R2의 +1h 추정 경로) · 기록 없음(0051 백필분·폴백이 받아 blocked 행이 안 생긴 한도) · 다른 시각은 `true`다. 모르면 추정이라 말한다. 정지가 아니면 `false`.
6. **백로그는 싼 잡만(R40).** 웹 표는 30초마다 다시 그려지는데 `hasWork`는 비싸다(enrich 전수 스캔 · authors 6표 전량 로드 · s2 논문 스캔). 그래서 `JOB_META[id].cheapBacklog === true`인 잡(note·suggest·verify.*·judge — Task 2 메타)만 `hasWork(webCtx)`를 부르고, 나머지는 `next.backlog`를 비운다(화면 "—"). 데몬의 판정 문턱(Task 7 `worthCounting`)을 웹에 흉내 내지 않는다 — 웹에는 링버퍼가 없다.
7. **백오프 표시는 데몬과 같은 함수·같은 범위(R39).** 백오프 만료·마지막 성공 시각은 Task 7 `src/jobs/state.ts`의 `loadRunFacts(db, id, isRoundJob(JOB_REGISTRY[id]))`를 **그대로** 부른다 — 회차 잡(`runRound` 보유 — 주기 잡 + judge, R24)만 Task 3 `jobBackoffUntil`(partial = 다음 틱 1단계 규칙 포함), 버킷 잡(즉시·배치 단위)은 늘 null이다. 버킷 잡의 실패는 Task 7의 **메모리** 단위 억제라 웹이 볼 수 없으므로 백오프 상태를 표시하지 않는다(버킷 행이 failed여도 `idle`). `failureStreakOf`·`backoffUntil`을 직접 부르지 않는다. 판정 입력에는 열린 회차 행도 들어가 실패로 세어진다(데몬과 같은 규율 — 좌초 행은 다음 기동의 `abortUnfinishedRuns`가 aborted로 닫고 연속 실패로 센다). 그래서 데몬이 **없을 때** 남은 미완 회차 행은 "백오프"로 보이고(데몬이 기동하면 그대로 그렇게 판정한다), 데몬이 그 회차를 **돌리는 중**에는 상태가 `running`이고 백오프 시각을 싣지 않는다.
8. **오늘 호출 = 데몬과 같은 함수(R35).** `today.calls`는 Task 7 `src/jobs/run-record.ts`의 `todayLlmCalls(db, now)`(usesProvider 잡 행 summary의 `llmClaude`+`llmCodex` 합, 로컬 자정 이후 — 데몬 기동 시드와 같은 함수)를 그대로 부른다. `unit_count` 합은 쓰지 않는다(note 1단위 = 호출 2, verify auto 단위 = 호출 0이라 상한 도달 시점을 틀리게 말한다).

**Files:**
- Create:
  - `src/jobs/summary.ts` — `summarizeRun` · `SUMMARY_RULES` · `type SummaryRule`(순수 — 값 import는 `ids`·`registry-meta`뿐. 잡 이름 라벨 함수는 두지 않는다 — Task 2 `jobLabelOf` 한 벌, R27)
  - `src/jobs/manual-request.ts` — `requestJobRun` · `providerPausedFor` · `type RequestJobRunDeps`(수동 실행 입구 한 벌 — R20: `/api/jobs/[id]/run`·Task 9 [지금 실행]·[지금 큐레이션]·Task 10 저자/기관 [갱신]·[재검증]이 모두 이것만 부른다)
  - `src/jobs/view.ts` — `loadJobsState` · `toRunView` · `loadRecentRunsByJob` · `cadenceOf` · `daemonLockHeld` · `pausedUntilOf` · `pauseEstimated` · 타입 `JobRowView`·`JobRowStatus`·`RunView`·`JobsStateView`·`LoadJobsStateDeps` · 상수 `RECENT_RUNS_LIMIT`(서버 — `JOB_REGISTRY`를 import하므로 클라 금지)
  - `src/app/api/jobs/shared.ts` — `type ApiFail` · `isJobRunName` · `unknownJob`
  - `src/app/api/jobs/state/route.ts`
  - `src/app/api/jobs/policy/route.ts` · `src/app/api/jobs/policy/logic.ts`
  - `src/app/api/jobs/[id]/policy/route.ts` · `src/app/api/jobs/[id]/policy/logic.ts`
  - `src/app/api/jobs/[id]/run/route.ts`(logic 파일 없음 — 본체가 `src/jobs/manual-request.ts`라 route는 id 가드 + 호출뿐)
  - `src/app/api/jobs/resume/route.ts` · `src/app/api/jobs/resume/logic.ts`
  - `tests/jobs/summary.test.ts` · `tests/jobs/view.test.ts` · `tests/jobs/manual-request.test.ts` · `tests/api/jobs-routes.test.ts`
- Modify(소스):
  - `src/ops/job-runs.ts` — `:15-16` import 2줄(앵커 `import type { JobName, RunFailure } from "./schedule";`) · `:49`·`:284`·`:295`·`:323` 질의 인자(앵커 `job: JobName`, replace_all) · `:83-87` NoteRunSummary 머리주석 소비자 문단(앵커 `` * 소비자는 아래 `summarizeRun`이다. ``) · `:106` 트립와이어 경로(앵커 `(tests/ops/job-runs.test.ts summarizeRun V 칸)`) · `:131-135` WeeklyRunSummary 머리주석 끝 문단(앵커 `소비자(SummarizableKey 또는 Partial 캐스트 참조)`) · `:143-152` `SummarizableKey` 블록 삭제(앵커 `` /** `summarizeRun`의 `pick`이 읽는 숫자 키 ``) · `:167-255` `summarizeRun` 삭제(앵커 `/**\n * job_run.summary 한 줄 요약` ~ `/** 최근 실행 이력(startedAt 내림)` 직전) · `:257-260` `recentRuns`(앵커 `export async function recentRuns(db: Db, limit: number = 20)`) · `:263-272` `lastOkBySource`의 `JobName` 3곳(앵커 `Partial<Record<JobName, Date>>` replace_all + `map[r.job as JobName]`)
  - `src/app/status/page.tsx` — `:8` import(앵커 `import { summarizeRun, type JobRunRow } from "@/ops/job-runs";`) · `:70` `runRow` 첫 줄(앵커 `const summaryText = summarizeRun((r.summary ?? {}) as Record<string, unknown>);`) · `:202-203` 큐레이션 카드 요약(앵커 `summary: summarizeRun((lastCurate.summary ?? {}) as Record<string, unknown>),`) — Task 9가 이 페이지를 축소하기 전까지 tsc를 살리는 최소 치환만
  - `src/app/status/curate-proposals.tsx` — `:36` 주석(앵커 `(요약 문법은 job-runs.summarizeRun 한 원천)`)
  - (줄 번호는 초안 시점(`60c29b5`) 실측이고 **앵커 문자열이 정본**이다 — Task 1~7이 같은 파일을 건드려 밀렸으면 앵커로 찾는다.)
- Modify(테스트):
  - `tests/ops/job-runs.test.ts` — `:4-7` import(summarizeRun·summary 타입 4·생산자 타입 3 제거) · `:193-339` `/status 이력 한 줄 요약` 머리주석 + `describe("summarizeRun")` 블록 삭제(19 it — `tests/jobs/summary.test.ts`로 옮겨 잡별로 다시 씀) · `describe("recentRuns")` 끝에 job 필터 it 1개 추가
- Delete: 없음(구 라우트 셋은 Task 10).
- **무접촉(의도):** `src/ops/status-data.ts`(`recentRuns(db, 20)`·`lastOkBySource` 호출 형상 불변 — 반환 타입만 넓어진다) · `src/ingest/harvest.ts:111`·`src/curate/run.ts:24`·`src/notes/drain-notes.ts:81`의 "summarizeRun" 서술 주석(뜻이 여전히 맞거나 Task 10이 파일째 지운다) · `src/app/api/notes/policy/*`·`src/app/api/ops/run`·`src/app/api/notes/curate-now`(Task 10 삭제) · `src/jobs/state.ts`·`src/jobs/run-record.ts`(Task 7 — 결정 4·8, 이 태스크는 import만).

**Interfaces:**
- Consumes:
  - Task 1 `src/jobs/ids.ts`: `JOB_IDS` · `type JobId` · `isJobId(x: unknown): x is JobId` · `LEGACY_JOB_NAMES` · `type LegacyJobName` · `JOB_RUN_NAMES` · `type JobRunName`(= `JobId | LegacyJobName`) · `type JobRunStatus` · `src/db/schema.ts`: `jobRuns`(+`unitCount` int not null default 0 · `provider` text null · `model` text null · status `"partial"`) · `llmPolicy`(`pausedClaudeUntil`·`pausedCodexUntil`·`dailyCap`·`windowStartHour`·`windowEndHour`) · `jobPolicy`(`jobId`·`enabled`·`provider`·`model`·`effort`·`manualRequestedAt`) · 기존 `NOTE_RUNNER_LOCK_KEY`·`LLM_PROVIDERS`·`type LlmProvider`.
  - Task 2 `src/jobs/registry-meta.ts`: `JOB_META`(각 `JobMeta`에 `cheapBacklog: boolean` — R40: note·suggest·verify.*·judge = true) · `JOB_ORDER` · `type JobMeta`·`type JobMode`·`type JobGroup` · `LEGACY_JOB_LABELS: Record<LegacyJobName, string>` · `jobLabelOf(job: JobId | LegacyJobName): string`(R27 — 리포의 잡 라벨 함수 하나) · `src/jobs/policy.ts`: `loadLlmPolicy(db)` · `loadJobPolicies(db)` · `saveLlmPolicy(db, patch)` · `saveJobPolicy(db, jobId, patch)` · `pauseProvider(db, provider, until)` · `resumeProvider(db, provider)` · `requestManual(db, jobId)` · `validateLlmPolicyPatch(body): { ok: true; patch } | { ok: false; error }` · `validateJobPolicyPatch(jobId: string, body): { ok: true; jobId; patch } | { ok: false; error }`(Task 2 초안 실측 — **모드에 안 맞는 칸(주기 잡 perHour / 즉시·배치 잡 intervalDays)·공급자 안 쓰는 잡의 덮어쓰기·모르는 키를 이미 거절한다** → 이 태스크는 모드 검사를 다시 적지 않는다) · `type LlmPolicy` · `type EffectiveJobPolicy`. **가정 ①:** 위 두 검증기 시그니처(Step 0에서 확인).
  - Task 3 `src/jobs/backoff.ts` `jobBackoffUntil(rows: readonly RunRowLite[]): Date | null`(R39 — 회차 잡만) · `src/jobs/scheduler.ts` `isPaused(until: Date | null, now: Date): boolean` · `routeProvider(policy: Pick<EffectiveJobPolicy, "provider"|"fallback">, paused: { claude: Date|null; codex: Date|null }, now: Date): LlmProvider | null`(R11 — 표의 `blocked`·`providerPausedFor`가 데몬과 같은 답을 쓴다) · `src/jobs/signals.ts` `formatSignal(s: Signal): string`(R42 — 송신 한 벌: `run:<id>`·`resume:<p>`) · `parseSignal(payload)`(테스트에서 페이로드 되읽기).
  - Task 4 `src/jobs/runners/types.ts` `type JobCtx`(R28). **가정 ②:** 칸은 skeleton 그대로 `{ db; policy; llm; callLlm; embed; log; shouldStop; manual }`. Task 4·Task 5 Produces의 **counters 키 표**(R36 — 결정 2에 옮겨 적은 목록).
  - Task 6 `src/jobs/registry.ts` `JOB_REGISTRY[id].hasWork(ctx)` · `JOB_REGISTRY[id].runRound`(있으면 회차 잡 — R39 백오프 표시 범위).
  - Task 7 `src/jobs/run-record.ts`: `todayLlmCalls(db: Db, now: Date): Promise<number>`(R35) · `type BucketRunSummary`(`lastError?`·`blockedReason?`·`resetAt?` — 요약이 읽는 버킷 칸) · `type BlockedReason`(= `` `limit:${LlmProvider}` ``) · `src/jobs/state.ts`: `isRoundJob(def: Pick<JobDef, "runRound">): boolean` · `loadRunFacts(db, jobId, roundJob): Promise<{ lastRunAt; lastOkAt; backoffUntil }>`(R39 — 백오프 판정 한 벌; Task 7 Produces가 "화면은 이것을 그대로 부른다"로 연 자리). 행 형상 **가정 ③(R38):** 즉시·배치 단위는 시작 때 그 시간 버킷 행을 열고(`finished_at` null) 끝날 때 닫는다(`recordUnitStart`/`recordUnitEnd`), 회차 행도 도는 동안 `finished_at` null — **미완 행 = 지금 도는 단위·회차뿐**. 표의 `running`과 이력의 "진행 중"이 이 가정 위에 선다. **가정 ③'(R37):** blocked 단위·회차의 행 summary에 `{ blockedReason: "limit:<provider>", resetAt: ISO | null }`(사람이 읽는 사유 문장은 `lastError`·`error` 쪽)을 싣는다 — `summarizeRun`의 "⏸ 한도 일시정지"와 `estimated` 판정이 이 두 칸을 읽는다.
  - 기존: `notifyNoteRunner(db, payload)`(`src/notes/notify.ts:17`) · `recentRuns`·`ABORTED_RUN_SUMMARY`·summary shape 타입(`src/ops/job-runs.ts`) · 생산자 타입 `EnrichTally`(`src/notes/run-enrich.ts:171`)·`PassVTally`(`src/verify/run-verify.ts:88`)·`CurateRunSummary`(`src/curate/run.ts:25`)·`JudgeBatchResult`(`src/citations/llm-judge.ts:132`)·`BuildReport`(`src/citations/build.ts:11`)·`HarvestReport`(`src/ingest/harvest.ts:19`)·`CwcHarvestReport`(`src/ingest/harvest-cwc.ts:173`)·`GithubReport`(`src/ingest/github.ts:19`)·`ConfReport`(`src/ingest/conferences.ts:26`).
- Produces:
  - `src/jobs/summary.ts`: `summarizeRun(job: JobRunName, summary: Record<string, unknown>, unitCount: number): string`(구 잡 이름 weekly·notes·evolution도 받는다) · `SUMMARY_RULES: Record<JobRunName, SummaryRule>` · `type SummaryRule = { counters: readonly (readonly [string, string])[]; head?: (s: Record<string, unknown>) => string[] }`. 잡 이름 라벨은 여기 없다(`jobLabelOf` — Task 2). **counters 키 어휘(Task 4·5·7 계약):** 결정 2의 표 — 러너가 새 키를 만들면 이 파일의 표에 한 줄을 얹는 것이 같은 커밋의 일이다.
  - `src/jobs/manual-request.ts`(R20·R22): `type RequestJobRunDeps = { notify?: (db: Db, payload: string) => Promise<void>; now?: Date }` · `providerPausedFor(db: Db, jobId: JobId, now: Date = new Date()): Promise<"claude" | "codex" | null>` — usesProvider 잡의 유효 정책(덮어쓰기 ∨ 전역)으로 Task 3 `routeProvider`가 null(받을 공급자 없음)을 주면 **그 잡의 주 공급자**, 그 밖(살아 있음·폴백이 받음·공급자 안 쓰는 잡)은 null(Task 10 저자/기관 상세 페이지도 이것을 부른다) · `requestJobRun(db: Db, jobId: JobId, deps?: RequestJobRunDeps): Promise<{ queued: true; providerPaused?: "claude" | "codex" }>` — `requestManual` + NOTIFY `formatSignal({ kind: "run", jobId })`(실패 삼킴 — 표지가 남는다) + `providerPausedFor`가 값을 주면 `providerPaused`. 트랜잭션 핸들(`tx`)을 넘겨도 된다(NOTIFY는 커밋 때 나간다 — Task 10 저자/기관 경로).
  - `src/jobs/view.ts`(R18 정본): `loadJobsState(db: Db, now: Date = new Date(), deps?: { hasWork?: (id, policy, llm) => Promise<number>; job?: JobRunName }): Promise<JobsStateView>` · `JobsStateView = { daemon: { alive: boolean; lastTickAt: string | null; lockHeld: boolean }; providers: Record<LlmProvider, { pausedUntil: string | null; estimated: boolean }>; today: { calls: number; cap: number | null }; jobs: JobRowView[]; recent: RunView[] }` · `JobRowView = { id: JobId; label; group; mode; describe; status: "idle"|"running"|"blocked"|"off"|"backoff"; cadence: string; last: { at: string; summary: string; status: JobRunStatus } | null; next: { at?: string; backlog?: number }; policy: EffectiveJobPolicy; overrides: boolean }`(`next.backlog`는 `cheapBacklog` 잡만 — 없으면 화면 "—") · `RunView = { id: string; job: JobRunName; label: string; startedAt: string; finishedAt: string | null; durationMs: number | null; status: JobRunStatus; summary: string; provider: string | null; model: string | null }`(진행 중 = `finishedAt === null` · `label` = `jobLabelOf(job)`) · `toRunView(r: JobRunRow): RunView` · `loadRecentRunsByJob(db, jobId: JobRunName, limit = 5): Promise<RunView[]>`(R23 — 잡 행 펼침 "최근 5") · `cadenceOf(meta, policy, llm): string` · `pauseEstimated(db, provider, until): Promise<boolean>` · `RECENT_RUNS_LIMIT = 50`. `JobRowView.status`의 `blocked` = usesProvider ∧ Task 3 `routeProvider(policy, paused, now) == null`(R11 — 폴백이 받으면 막힘 아님), `backoff` = 회차 잡 ∧ `jobBackoffUntil` 미래(R39). Task 9는 이 모듈을 **서버 컴포넌트에서만** import한다(클라는 JSON을 받는다).
  - `src/ops/job-runs.ts`: `recentRuns(db, limit = 20, job?: JobRunName)` · 질의 인자 타입 `JobRunName`.
  - HTTP(오류 형상은 전부 `{ error: string }` + status — authors/[id]/refresh 관례):
    - `GET /api/jobs/state[?job=<JobRunName>]` → 200 `JobsStateView` · 어휘 밖 `job` 400.
    - `GET /api/jobs/policy` → 200 `LlmPolicy` · `POST /api/jobs/policy` → 200 `LlmPolicy`(저장 뒤 재로드) · 검증 실패 400.
    - `POST /api/jobs/[id]/policy` → 200 `EffectiveJobPolicy` · 잡 아님 404(검증기보다 먼저 — 검증기의 "알 수 없는 잡"은 400이라 자원 부재를 404로 가르려고) · 검증 실패(모드 불일치 포함 — Task 2 검증기) 400.
    - `POST /api/jobs/[id]/run` → **202** `{ ok: true, queued: true, providerPaused? }`(`requestJobRun` 한 벌 — 표지 + NOTIFY, NOTIFY 실패는 삼킨다: 표지가 남고 30초 안전망이 집는다) · 잡 아님 404.
    - `POST /api/jobs/resume` `{ provider }` → 200 `LlmPolicy`(그 공급자의 정지 칸 해제 + NOTIFY `formatSignal({ kind: "resume", provider })` — 실패 삼킴, 같은 근거) · 공급자 어휘 밖 400.
---

- [ ] **Step 0: 전제 실측(Task 1~7 착지 · 가정 ①~③')**

```bash
git branch --show-current            # 기대: 이 사이클 브랜치(master 아님)
git status --short                   # 기대: "?? .claude/" "?? output/" 둘뿐
ls src/jobs src/jobs/runners         # 기대: ids·registry-meta·status-vocab·policy·scheduler·rate-window·backoff·signals·registry·state·run-record·llm-call + runners(types·common·note·enrich·verify·curate·judge·harvest·cooldown)
grep -n "export function isJobId\|export const JOB_RUN_NAMES\|export type JobRunName\|export type LegacyJobName\|export const LEGACY_JOB_NAMES" src/jobs/ids.ts   # 기대: 5줄
grep -n "export async function \(loadLlmPolicy\|loadJobPolicies\|saveLlmPolicy\|saveJobPolicy\|pauseProvider\|resumeProvider\|requestManual\)\|export function validate" src/jobs/policy.ts   # 기대: 9줄
grep -n -A3 "export function validateLlmPolicyPatch\|export function validateJobPolicyPatch" src/jobs/policy.ts   # 가정 ①: (body) · (jobId, body)
grep -n "export const LEGACY_JOB_LABELS\|export function jobLabelOf\|cheapBacklog" src/jobs/registry-meta.ts   # 기대: LEGACY_JOB_LABELS·jobLabelOf 각 1줄(R27) + cheapBacklog 타입 칸·14잡 값(R40)
grep -n -A10 "export type JobCtx" src/jobs/runners/types.ts   # 가정 ②(R28 — 타입 정본은 runners/types.ts)
grep -n "export const JOB_REGISTRY" src/jobs/registry.ts      # 기대: 1줄(Task 6)
grep -n "export async function todayLlmCalls\|export type BucketRunSummary\|export async function recordUnitStart\|export async function recordUnitEnd\|limit:" src/jobs/run-record.ts   # R35·R38·R37: todayLlmCalls · 단위 시작/끝 · blockedReason "limit:<provider>"
grep -n "export function jobBackoffUntil\|export function parseSignal\|export function formatSignal\|export function routeProvider\|export function isPaused" src/jobs/backoff.ts src/jobs/signals.ts src/jobs/scheduler.ts   # 기대: 5줄
grep -n "JobName\b" src/ops/job-runs.ts                   # 기대: 8줄(:15·:49·:263·:269·:272·:284·:295·:323 — 앞 태스크가 이미 JobRunName으로 바꿨다면 0 — 그 경우 Step 3의 (a)(b)(i)는 건너뛴다)
npx tsc --noEmit                                          # 기대: 출력 없음
npx vitest run --maxWorkers=4 2>&1 | tail -6              # "Tests N0 passed (F0 files)" 기록
```

가정 ①·②·③·③' 또는 위 export(`jobLabelOf`·`cheapBacklog`·`todayLlmCalls`·`jobBackoffUntil`·`formatSignal`) 중 하나라도 어긋나면 **멈추고 코디네이터에 보고**한다. ①·②는 아래 코드의 몇 줄만 맞추면 되고(①: logic 두 곳의 validate 호출 · ②: `webCtx` 객체 리터럴), ③'이 없으면 `estimated`가 늘 `true`일 뿐이지만(안전한 쪽), ③이 틀리면(단위가 끝난 뒤에만 행을 쓴다) `running`·"진행 중"이 영영 안 뜨거나(열림 없음) 묶음 60분 내내 참이 된다(닫힘 없음) — Task 7을 R38대로 고칠지는 코디네이터 몫.

- [ ] **Step 1: 실패 테스트 — 요약 한 벌(잡×상태 표)**

Create `tests/jobs/summary.test.ts`:

```ts
/**
 * 요약 한 벌(실행 구조 리뉴얼 §5 · Task 8) — summarizeRun(job, summary, unitCount)의 잡×상태 표.
 *
 * 구 summarizeRun(src/ops/job-runs.ts)의 트립와이어를 옮겨 온 자리다: 라벨 한 줄을 지우는 무력화는 tsc가
 * 못 잡으므로(키 개명만 잡는다 — 표가 keyof로 묶여 있어서) 여기 단언이 킬 스위치다.
 * 픽스처 두 갈래: **새 행**은 러너 Produces 모양 그대로(Task 4·5 counters — 전부 숫자, R36 · 버킷 행은 Task 7
 * 고정 칸 동반), **과거 행**(0051 이전 recordRun)은 생산자 타입으로 묶는다(satisfies · 타입 주석 — 무타입
 * 리터럴이면 생산자·표 동반 개명 때도 초록이라 헛돈다). 같은 잡 이름에 두 형상이 섞여 쌓이므로 둘 다 읽혀야 한다.
 * 단위 머리("논문 3")의 단위 문자열은 메타(Task 2)가 정본이라 여기서 다시 적지 않는다(lead 헬퍼).
 * 잡 이름 라벨은 여기서 보지 않는다 — Task 2 registry-meta의 jobLabelOf 한 벌(R27)이고 그 테스트는 Task 2 몫이다.
 */
import { describe, it, expect } from "vitest";
import { summarizeRun, SUMMARY_RULES } from "@/jobs/summary";
import { JOB_META } from "@/jobs/registry-meta";
import { JOB_IDS, JOB_RUN_NAMES, LEGACY_JOB_NAMES, type JobId } from "@/jobs/ids";
import {
  ABORTED_RUN_SUMMARY,
  type BlockedRunSummary, type ErrorRunSummary, type NoteRunSummary, type ValueRunSummary, type WeeklyRunSummary,
} from "@/ops/job-runs";
import type { BucketRunSummary } from "@/jobs/run-record";
import type { EnrichTally } from "@/notes/run-enrich";
import type { PassVTally } from "@/verify/run-verify";
import type { CurateRunSummary } from "@/curate/run";
import type { JudgeBatchResult } from "@/citations/llm-judge";
import type { BuildReport } from "@/citations/build";
import type { HarvestReport } from "@/ingest/harvest";
import type { CwcHarvestReport } from "@/ingest/harvest-cwc";
import type { ConfReport } from "@/ingest/conferences";

const lead = (job: JobId, n: number) => `${JOB_META[job].unit} ${n}`;

describe("summarizeRun — 잡별 라벨 표", () => {
  it("note·suggest: 단위 머리 + 논문 큐 칸 — note 단위는 doneA, suggest 단위는 doneB(Task 4 러너 counters)", () => {
    // 버킷 행 모양 그대로 — 인입 칸(deposited…)·호출 칸(llm*)·버킷 고정 칸(units*·lastUnitId)은 표 밖이라 안 보인다
    const bucket = {
      doneA: 2, deposited: 5, autoApplied: 1, skippedRejected: 0, skippedUnknown: 0,
      llmClaude: 4, llmCodex: 0, llmFallbacks: 0, unitsOk: 2, unitsFailed: 0, unitsBlocked: 0, lastUnitId: "p2",
    };
    expect(summarizeRun("note", bucket, 2)).toBe(`${lead("note", 2)} · 정리 노트 2`);
    // 부분 실패 묶음 — 실패가 머리 뒤에 따로 선다(합치지 않는다)
    expect(summarizeRun("note", { doneA: 1, failed: 1 } satisfies Partial<NoteRunSummary>, 2))
      .toBe(`${lead("note", 2)} · 정리 노트 1 · 실패 1`);
    expect(summarizeRun("suggest", { doneB: 3, deposited: 7 } satisfies Partial<NoteRunSummary>, 3))
      .toBe(`${lead("suggest", 3)} · 연결 제안 3`);
  });

  it("enrich: 절 보강·실패·절 집계 불일치(도달 불가여야 정상이지만 뜨면 반드시 보인다)", () => {
    expect(summarizeRun("enrich", { doneD: 1, failedD: 1, dSectionSumMismatch: 1, dCreated: 4 } satisfies Partial<EnrichTally>, 2))
      .toBe(`${lead("enrich", 2)} · 절 보강 1 · 절 보강 실패 1 · ⚠ 절 집계 불일치 1`);
  });

  it("verify 3종은 잡이 갈려 표도 갈린다 — 저자 칸·기관 칸이 서로의 줄에 안 섞인다", () => {
    expect(summarizeRun("verify.benchmark", { doneV: 2, failedV: 1, vUnparsed: 1, vCreated: 1 } satisfies Partial<PassVTally>, 4))
      .toBe(`${lead("verify.benchmark", 4)} · 검증 2 · 검증 실패 1 · 검증 파싱실패 1`);
    expect(summarizeRun("verify.author", { doneV: 3, vProfiled: 2, vCorrected: 1, vAmbiguous: 0 } satisfies Partial<PassVTally>, 3))
      .toBe(`${lead("verify.author", 3)} · 검증 3 · 저자 프로필 2 · 저자 교정 1`);
    // 기관의 프로필은 구 요약에서 "저자 프로필"로 떴다(vProfiled 공용) — 잡별 표가 그 오표기를 닫는다
    expect(summarizeRun("verify.institution", { doneV: 2, vPromoted: 1, vProfiled: 1 } satisfies Partial<PassVTally>, 2))
      .toBe(`${lead("verify.institution", 2)} · 검증 2 · 기관 승격 1 · 기관 프로필 1`);
    // 전량 파싱 실패 묶음이 '완료'로 남으면 재선정 루프가 숨는다
    expect(summarizeRun("verify.benchmark", { vUnparsed: 2 } satisfies Partial<PassVTally>, 0)).toBe("검증 파싱실패 2");
  });

  it("curate: 후보·호출·병합·개명·제안·건너뜀·못 읽음 — 새 행 called는 0/1(Task 4 curateCounters), 과거 행은 불리언 · 주기 잡이라 단위 머리가 없다", () => {
    const round = {
      candidates: 7, called: 1, calls: 3, unreadable: 0, merged: 2, renamed: 1, proposed: 1, skipped: 3,
      llmClaude: 3, llmCodex: 0, llmFallbacks: 0,
    };
    expect(summarizeRun("curate", round, 3)).toBe("큐레이션 후보 7 · 호출 3 · 병합 2 · 개명 1 · 제안 1 · 건너뜀 3");
    expect(summarizeRun("curate", { ...round, merged: 0, renamed: 0, proposed: 0, skipped: 0, unreadable: 1 }, 3))
      .toBe("큐레이션 후보 7 · 호출 3 · 출력 못 읽음 1");
    // 안 부른 것과 부르고 빈손인 것은 다르다
    expect(summarizeRun("curate", { candidates: 0, called: 0, calls: 0, unreadable: 0, merged: 0, renamed: 0, proposed: 0, skipped: 0 }, 0))
      .toBe("큐레이션 후보 0 · 호출 없음");
    // 과거 행(0051 이전 recordRun — called 불리언) · 0050 이전 행(calls 없음) — 옛 이력 줄이 한 글자도 안 바뀐다
    expect(summarizeRun("curate", { candidates: 7, called: true, calls: 3, unreadable: 0, merged: 2, renamed: 1, proposed: 1, skipped: 3 } satisfies CurateRunSummary, 0))
      .toBe("큐레이션 후보 7 · 호출 3 · 병합 2 · 개명 1 · 제안 1 · 건너뜀 3");
    expect(summarizeRun("curate", { candidates: 7, called: true, merged: 2, renamed: 1, proposed: 1, skipped: 3 }, 0))
      .toBe("큐레이션 후보 7 · 병합 2 · 개명 1 · 제안 1 · 건너뜀 3");
    expect(summarizeRun("curate", { candidates: 0, called: false, calls: 0, unreadable: 0, merged: 0, renamed: 0, proposed: 0, skipped: 0 } satisfies CurateRunSummary, 0))
      .toBe("큐레이션 후보 0 · 호출 없음");
  });

  it("judge: 승격·판정·파싱 실패 + Ollama 미가동 회차는 '건너뜀'(새 행 skipped: 1 · 과거 행 skipped: true — J5 실측의 재료)", () => {
    expect(summarizeRun("judge", { candidates: 9, judged: 5, applied: 4, promoted: 2, parseFailed: 1 }, 5))
      .toBe(`${lead("judge", 5)} · 승격 2 · 판정 5 · 파싱 실패 1`);
    expect(summarizeRun("judge", { skipped: 1 }, 0)).toBe("Ollama 미가동 — 건너뜀");
    const old: JudgeBatchResult = { skipped: true, candidates: 0, judged: 0, applied: 0, promoted: 0, parseFailed: 0, samples: [] };
    expect(summarizeRun("judge", old, 0)).toBe("Ollama 미가동 — 건너뜀");
    const oldOk: JudgeBatchResult = { candidates: 9, judged: 5, applied: 4, promoted: 2, parseFailed: 0, samples: [] };
    expect(summarizeRun("judge", oldOk, 0)).toBe("승격 2 · 판정 5");
  });

  it("rebuild: 확정·대기·형식 미인식 — 새 행은 수(Task 5), 과거 행은 배열(길이)", () => {
    expect(summarizeRun("rebuild", {
      auto: 3, pending: 1, skippedSameMonth: 0, s2Only: 0, removedStale: 0,
      tierChanged: 0, gradeChanged: 0, zeroMentionPairs: 0, unrecognizedStyle: 1,
    }, 1)).toBe("확정 3 · 대기 1 · 형식 미인식 1");
    const old: BuildReport = {
      auto: 3, pending: 1, skippedSameMonth: 0, s2Only: 0, removedStale: 0,
      tierChanged: 0, gradeChanged: 0, zeroMentionPairs: 0, unrecognizedStyle: ["superscript"],
    };
    expect(summarizeRun("rebuild", old, 0)).toBe("확정 3 · 대기 1 · 형식 미인식 1");
  });

  it("수확 4잡이 더는 '완료' 한 단어가 아니다 — 새 행(Task 5 harvest.ts counters)과 과거 행(리포트 원형·배열) 둘 다", () => {
    // 새 행 — 전부 숫자
    expect(summarizeRun("cwc", { done: 5, skipped: 0, failed: 1, remaining: 2, benchmarks: 1, links: 2 }, 5)).toBe("수확 5 · 실패 1 · 남음 2");
    expect(summarizeRun("s2", { filled: 2, done: 3, skipped: 1, failed: 0, remaining: 0 }, 5)).toBe("수확 3 · 폴백 채움 2");
    expect(summarizeRun("github", { targets: 4, done: 3, skipped: 1, rateStopped: 0 }, 3)).toBe("갱신 3 · 건너뜀 1");
    expect(summarizeRun("conferences", { conferences: 2, scanned: 0, deferred: 0, matched: 5, labeled: 4, unlabeled: 1, retried: 0, errors: 1 }, 0))
      .toBe("라벨 4 · 매칭 5 · 스캔 오류 1");
    // 과거 행 — weekly-steps가 리포트를 그대로 남겼다(failed·errors는 배열, s2 채움은 s2Filled)
    const cwc: CwcHarvestReport = { done: 5, skipped: 0, failed: [{ id: "p1", error: "x" }], remaining: 2 };
    expect(summarizeRun("cwc", cwc, 0)).toBe("수확 5 · 실패 1 · 남음 2");
    const s2: HarvestReport & { s2Filled: number } = { done: 3, skipped: 1, failed: [], remaining: 0, s2Filled: 2 };
    expect(summarizeRun("s2", s2, 0)).toBe("수확 3 · 폴백 채움 2");
    const conf: ConfReport = { conferences: 2, scanned: [], deferred: 0, matched: 5, labeled: 4, unlabeled: 1, retried: 0, errors: ["timeout"] };
    expect(summarizeRun("conferences", conf, 0)).toBe("라벨 4 · 매칭 5 · 스캔 오류 1");
  });

  it("authors: 프로필 갱신 수 — 새 행 {updated, failed}(Task 5), 과거 행은 숫자 원반환 {value}", () => {
    expect(summarizeRun("authors", { updated: 12, failed: 1 }, 12)).toBe("프로필 12 · 실패 1");
    expect(summarizeRun("authors", { value: 12 } satisfies ValueRunSummary, 0)).toBe("프로필 12");
  });

  it("구 notes 행: 네 큐·공급자 칸을 구 순서 그대로 읽는다(과거 행 판독)", () => {
    expect(summarizeRun("notes", { doneA: 1, doneB: 1, doneD: 3 } satisfies Partial<NoteRunSummary>, 0))
      .toBe("정리 노트 1 · 연결 제안 1 · 절 보강 3");
    expect(summarizeRun("notes", { llmClaude: 3, llmCodex: 1, llmFallbacks: 1, doneV: 4, vProfiled: 2, failedD: 2 } satisfies Partial<NoteRunSummary>, 0))
      .toBe("claude 3 · codex 1 · 폴백 1 · 검증 4 · 저자 프로필 2 · 절 보강 실패 2");
  });

  it("구 weekly·제안 행", () => {
    expect(summarizeRun("weekly", { ok: true, steps: 8, ranAt: "2026-08-22T00:00:00Z" } satisfies WeeklyRunSummary, 0)).toBe("스텝 8");
    expect(summarizeRun("evolution", { value: 3 } satisfies ValueRunSummary, 0)).toBe("결과 3");
  });
});

describe("summarizeRun — 상태별 공통 규칙", () => {
  it("failed: 오류만 있으면 '오류: …'(80자) — 생산자 recordRun catch의 ErrorRunSummary · 회차 행 error(Task 7 closeRound)", () => {
    expect(summarizeRun("note", { error: "boom" } satisfies ErrorRunSummary, 0)).toBe("오류: boom");
    expect(summarizeRun("s2", { error: "x".repeat(200) }, 0)).toBe(`오류: ${"x".repeat(80)}`);
  });

  it("partial: 집계 뒤에 사유가 붙는다 — 오류 한 줄이 그 회차가 해낸 일을 덮지 않는다", () => {
    expect(summarizeRun("s2", { filled: 0, done: 3, failed: 1, error: "일시 실패 1건 — S2 429" }, 3))
      .toBe("수확 3 · 실패 1 · 오류: 일시 실패 1건 — S2 429");
  });

  it("버킷 행의 실패 사유 lastError는 끝에 '마지막 실패: …'(80자) — 행 전체 예외 error('오류:')와 말을 가른다(Task 7 · R36)", () => {
    const bucket: Partial<BucketRunSummary> & Record<string, unknown> = {
      doneA: 1, failed: 1, unitsOk: 1, unitsFailed: 1, unitsBlocked: 0, lastUnitId: "p9", lastError: "parse",
    };
    expect(summarizeRun("note", bucket, 2)).toBe(`${lead("note", 2)} · 정리 노트 1 · 실패 1 · 마지막 실패: parse`);
    expect(summarizeRun("enrich", { failedD: 1, lastError: "y".repeat(200) }, 1))
      .toBe(`${lead("enrich", 1)} · 절 보강 실패 1 · 마지막 실패: ${"y".repeat(80)}`);
  });

  it("blocked: '한도 일시정지'가 맨 앞 — 고정 형상 limit:<provider>(R37), 재설정을 알면 싣고 모르면 사유만, 막히기 전 집계도 남는다", () => {
    expect(summarizeRun("note", { blockedReason: "limit:claude", resetAt: null } satisfies BlockedRunSummary, 0))
      .toBe("⏸ 한도 일시정지(limit:claude)");
    expect(summarizeRun("note", { blockedReason: "limit:codex", resetAt: "2026-09-20T03:00:00.000Z", doneA: 2, unitsOk: 2, unitsBlocked: 1 }, 3))
      .toBe(`⏸ 한도 일시정지(limit:codex · 재설정 2026-09-20T03:00:00.000Z) · ${lead("note", 3)} · 정리 노트 2`);
    expect(summarizeRun("notes", { blockedReason: "limit:claude", resetAt: null, doneA: 2, failed: 1 }, 0)).toContain("실패 1");
  });

  it("aborted: 좌초 종결 행은 '중단 — 러너 재시작'(구 요약은 '완료'로 그렸다)", () => {
    expect(summarizeRun("curate", { ...ABORTED_RUN_SUMMARY }, 0)).toBe("중단 — 러너 재시작");
  });

  it("ok인데 셀 것이 없으면 '완료' · 0 칸은 싣지 않는다 · 단위 0이면 머리도 없다", () => {
    expect(summarizeRun("note", {}, 0)).toBe("완료");
    expect(summarizeRun("note", { doneA: 0, failed: 0 }, 0)).toBe("완료");
    expect(summarizeRun("enrich", { doneD: 2, failedD: 0 }, 0)).toBe("절 보강 2");
  });

  it("단위 머리는 즉시·배치 잡만 — 주기 잡(회차)과 구 잡(메타 없음)은 unitCount가 있어도 없다", () => {
    expect(summarizeRun("cwc", { done: 1 }, 7)).toBe("수확 1");
    expect(summarizeRun("notes", { doneA: 1 }, 7)).toBe("정리 노트 1");
  });

  it("키 격리 — 잡의 표만 읽으므로 같은 이름 키가 남의 줄에 새지 않는다(구 입구 술어의 존재 이유가 사라졌다)", () => {
    expect(summarizeRun("verify.institution", { promoted: 1 }, 0)).toBe("완료");  // judge 키
    expect(summarizeRun("judge", { vPromoted: 1 }, 0)).toBe("완료");              // 기관 키
    expect(summarizeRun("s2", { candidates: 7, called: 1 }, 0)).toBe("완료");    // curate 입구
    expect(summarizeRun("rebuild", { done: 3, remaining: 2 }, 0)).toBe("완료");  // 수확 키
    expect(summarizeRun("note", { doneB: 2 }, 0)).toBe("완료");                   // suggest 키(note 단위는 doneB를 안 싣는다)
  });
});

describe("표 전수", () => {
  it("SUMMARY_RULES는 job_runs.job 어휘 전부(현행 14 + 구 3)를 정확히 덮는다 — 구 표는 LEGACY_JOB_NAMES로 펼쳤다", () => {
    expect(Object.keys(SUMMARY_RULES).sort()).toEqual([...JOB_RUN_NAMES].sort());
    for (const name of LEGACY_JOB_NAMES) expect(SUMMARY_RULES[name].counters.length).toBeGreaterThan(0);
    expect(JOB_RUN_NAMES.length).toBe(JOB_IDS.length + LEGACY_JOB_NAMES.length);
  });
});
```

```bash
npx vitest run --maxWorkers=4 tests/jobs/summary.test.ts
# 기대: FAIL — Failed to resolve import "@/jobs/summary"
```

- [ ] **Step 2: `src/jobs/summary.ts` 구현 → 초록**

Create `src/jobs/summary.ts`:

```ts
/**
 * 잡 회차 요약 한 줄(실행 구조 리뉴얼 스펙 §5) — job_runs 행(job · summary jsonb · unit_count) → 사람이 읽는 문장.
 *
 * 왜 한 벌인가: 구 summarizeRun(src/ops/job-runs.ts)은 잡 id를 받지 않아 **키 모양으로 생산자를 추측**했다.
 * 노트 러너 칸 · 주간 계열(weekly·rebuild·judge·{value}) 칸 · 큐레이션(`called` 입구) 칸의 세 갈래가 한
 * 함수에 얽혀, 같은 이름 키(judge의 candidates · s2의 skipped vs curate)가 충돌하지 않게 입구 술어로 피해
 * 다녔고, 기관 검증의 프로필이 "저자 프로필"로 찍혔고, 수확 4잡은 "완료" 한 단어였다. 행이 job을 들고 있으니
 * 이제 **잡의 라벨 표를 고르고 그 표만 읽는다** — 충돌이 구조적으로 사라진다.
 *
 * 키 어휘 = 러너 실제 키(판정 R36): 새 행의 counters는 Task 4·Task 5 러너가 낸 숫자 칸 그대로다(Task 7
 * addCounters가 비숫자를 버리므로 불리언·배열은 오지 않는다 — curate called 0/1 · judge skipped 1 · 수확
 * failed·errors 수). 0051 이전 행은 같은 잡 이름에 옛 형상(불리언·배열·s2Filled·{value})을 남겼으므로 머리
 * 함수는 둘 다 받고, countOf는 배열을 길이로 세며, 옛 키는 새 키와 같은 라벨로 한 줄씩 둔다.
 * 표 키는 생산자 타입의 keyof에 묶는다(Vocab<T>) — 생산자가 키를 개명하면 여기서 tsc가 터진다(구
 * SummarizableKey 규율의 계승). 생산자 타입이 없는 새 키(러너 counters는 Record<string, number>)는 아래
 * 로컬 형상 타입에 적는다. 라벨 한 줄을 지우는 무력화는 tsc가 못 잡으므로 tests/jobs/summary.test.ts가 킬
 * 스위치다. 러너가 새 키를 만들면 이 표에 한 줄을 얹는 것이 같은 커밋의 일이다.
 *
 * 버킷 행(Task 7 — 즉시·배치 잡의 60분 묶음)의 고정 칸(units*·lastUnitId)은 싣지 않는다(실패 수는 잡
 * counters가 센다). 실패 사유 lastError는 끝에 "마지막 실패: …"로 — error("오류: …")는 행 전체 예외 전용이다.
 *
 * 구 잡 셋(ids.ts LEGACY_JOB_NAMES)은 과거 행 판독용 요약 표를 둔다(새 행은 안 생긴다). 은퇴 이름 중
 * 트립와이어 금지어는 이 파일에 적지 않는다 — 구 표는 LEGACY_JOB_NAMES로 펼친다. 잡 **이름 라벨**은 여기 두지
 * 않는다 — registry-meta.ts의 jobLabelOf 한 벌(R27)이다.
 * 순수 모듈 — 값 import는 순수 상수 모듈 둘(ids·registry-meta)뿐이고 나머지는 타입이다(서버·화면 공용).
 */
import { isJobId, LEGACY_JOB_NAMES, type JobRunName, type LegacyJobName } from "./ids";
import { JOB_META } from "./registry-meta";
import type { BucketRunSummary } from "./run-record";
import type {
  ABORTED_RUN_SUMMARY, BlockedRunSummary, ErrorRunSummary, NoteRunSummary,
  RebuildRunSummary, ValueRunSummary, WeeklyRunSummary,
} from "@/ops/job-runs";
import type { EnrichTally } from "@/notes/run-enrich";
import type { PassVTally } from "@/verify/run-verify";
import type { CurateRunSummary } from "@/curate/run";
import type { JudgeBatchResult } from "@/citations/llm-judge";
import type { HarvestReport } from "@/ingest/harvest";
import type { CwcHarvestReport } from "@/ingest/harvest-cwc";
import type { GithubReport } from "@/ingest/github";
import type { ConfReport } from "@/ingest/conferences";

/** 라벨 표 한 줄 = [생산자 키, 화면 라벨]. 키를 생산자 타입의 keyof로 묶는다(개명하면 여기가 tsc 빨강). */
type Vocab<T> = readonly (readonly [key: keyof T & string, label: string])[];

/** 한 칸을 런타임에 다시 확인하려고 읽을 때의 형상 — 키는 생산자 타입에 묶고 값은 모른다(DB jsonb). */
type Loose<T> = { [K in keyof T]?: unknown };

/** 좌초 종결 행의 요약 형상 — 생산자는 abortUnfinishedRuns 한 곳(타입만 빌린다: 이 모듈을 순수로 두려고). */
type AbortedRunSummary = typeof ABORTED_RUN_SUMMARY;

// ── 생산자 타입이 없는 새 counters 키(R36) — 이름은 Task 5 runners/harvest.ts의 counters 리터럴 그대로 ──
/** s2 회차: 새 행 = { filled, done, skipped, failed, remaining } · 0051 이전 weekly-steps 행 = 리포트 + s2Filled. */
type S2Counters = HarvestReport & { filled: number; s2Filled: number };
/** authors 회차: 새 행 = { updated, failed } · 0051 이전 행 = 숫자 원반환 {value}(recordRun toSummary). */
type AuthorsCounters = ValueRunSummary & { updated: number; failed: number };

export type SummaryRule = {
  /** 순서대로 `라벨 N` — 숫자는 그대로, 배열은 길이(과거 수확 리포트의 failed·errors 목록). 0·빈 값은 싣지 않는다. */
  counters: Vocab<Record<string, unknown>>;
  /** 표로 못 적는 칸(입구 여부 등) — counters 앞에 선다. */
  head?: (s: Record<string, unknown>) => string[];
};

// note 단위는 doneA만, suggest 단위는 doneB만 싣는다(Task 4 — note→suggest를 이어 붙여도 제안 적립은 deposited 칸).
const NOTE: Vocab<NoteRunSummary> = [["doneA", "정리 노트"], ["failed", "실패"]];
const SUGGEST: Vocab<NoteRunSummary> = [["doneB", "연결 제안"], ["failed", "실패"]];
const ENRICH: Vocab<EnrichTally> = [
  ["doneD", "절 보강"], ["failedD", "절 보강 실패"],
  ["dSectionSumMismatch", "⚠ 절 집계 불일치"], // 도달 불가여야 정상 — 보이면 인입이 절을 흘린 것
];
// 파싱 실패(vUnparsed)는 실패(failedV)와 뜻이 다르지만(카드 pending 유지·재선정) 이력에는 떠야 한다 —
// 전량 파싱 실패 묶음이 '완료'로 남으면 재선정 루프가 숨는다.
const VERIFY_FAIL: Vocab<PassVTally> = [["failedV", "검증 실패"], ["vUnparsed", "검증 파싱실패"]];
const VERIFY_BENCHMARK: Vocab<PassVTally> = [["doneV", "검증"], ...VERIFY_FAIL];
const VERIFY_AUTHOR: Vocab<PassVTally> = [
  ["doneV", "검증"], ["vProfiled", "저자 프로필"], ["vCorrected", "저자 교정"], ["vAmbiguous", "저자 모호"], ...VERIFY_FAIL,
];
const VERIFY_INSTITUTION: Vocab<PassVTally> = [
  ["doneV", "검증"], ["vPromoted", "기관 승격"], ["vProfiled", "기관 프로필"], ...VERIFY_FAIL,
];
// 라벨 "건너뜀"(최종 리뷰 m6): 안전장치 강등분은 `제안`이 세고, 이 칸은 회차가 손대지 않은 항목(중복·부재·실패)이다.
// "출력 못 읽음"(수정 라운드 1 C): 그 묶음은 노출 도장도 "다르다" 기억도 안 남겨 다음 회차가 같은 후보를 다시 본다.
const CURATE: Vocab<CurateRunSummary> = [
  ["merged", "병합"], ["renamed", "개명"], ["proposed", "제안"], ["skipped", "건너뜀"], ["unreadable", "출력 못 읽음"],
];
const JUDGE: Vocab<JudgeBatchResult> = [["promoted", "승격"], ["judged", "판정"], ["parseFailed", "파싱 실패"]];
const REBUILD: Vocab<RebuildRunSummary> = [["auto", "확정"], ["pending", "대기"], ["unrecognizedStyle", "형식 미인식"]];
const CWC: Vocab<CwcHarvestReport> = [["done", "수확"], ["failed", "실패"], ["remaining", "남음"]];
/** s2 회차 = 폴백 논문 S2 채움 → 재수확(Task 5 runners/harvest.ts). filled·s2Filled는 한 행에 같이 오지 않는다. */
const S2: Vocab<S2Counters> = [
  ["done", "수확"], ["filled", "폴백 채움"], ["s2Filled", "폴백 채움"], ["failed", "실패"], ["remaining", "남음"],
];
const GITHUB: Vocab<GithubReport> = [["done", "갱신"], ["skipped", "건너뜀"]];
const CONFERENCES: Vocab<ConfReport> = [["labeled", "라벨"], ["matched", "매칭"], ["errors", "스캔 오류"]];
/** updated(새 행)·value(과거 행)는 한 행에 같이 오지 않는다. */
const AUTHORS: Vocab<AuthorsCounters> = [["updated", "프로필"], ["value", "프로필"], ["failed", "실패"]];
// ── 구 잡(과거 행만) ──
// 구 노트 러너는 한 회차에 네 큐를 돌았다 — 나열은 구 요약의 순서(note→suggest→공급자→verify→enrich→실패들) 그대로.
const LEGACY_NOTES: Vocab<NoteRunSummary> = [
  ["doneA", "정리 노트"], ["doneB", "연결 제안"],
  ["llmClaude", "claude"], ["llmCodex", "codex"], ["llmFallbacks", "폴백"],
  ["doneV", "검증"], ["vProfiled", "저자 프로필"], ["vCorrected", "저자 교정"], ["vAmbiguous", "저자 모호"], ["vPromoted", "기관 승격"],
  ["doneD", "절 보강"],
  ["failed", "실패"], ["failedV", "검증 실패"], ["vUnparsed", "검증 파싱실패"], ["failedD", "절 보강 실패"],
  ["dSectionSumMismatch", "⚠ 절 집계 불일치"],
];
// 구 주간 묶음 행은 {steps}, 나머지 구 회차 행은 {value}만 남겼다 — 두 칸이 한 행에 같이 온 적이 없어 한 표로 읽는다.
const LEGACY_BATCH: Vocab<WeeklyRunSummary & ValueRunSummary> = [["steps", "스텝"], ["value", "결과"]];

/** 구 잡 셋의 요약 규칙 — 이름 리터럴 없이 LEGACY_JOB_NAMES로 펼친다(머리주석). */
const LEGACY_RULES = Object.fromEntries(
  LEGACY_JOB_NAMES.map((name) => [name, { counters: name === "notes" ? LEGACY_NOTES : LEGACY_BATCH }]),
) as Record<LegacyJobName, SummaryRule>;

/** 큐레이션 입구 — 후보 수와 호출 유무는 0이어도 싣는다(안 부른 회차와 부르고 빈손인 회차를 가르려고).
 *  called: 새 행은 0/1(Task 4 curateCounters), 과거 행은 불리언 — 둘 다 아니면 입구 없음. */
function curateHead(s: Record<string, unknown>): string[] {
  const c = s as Loose<CurateRunSummary>;
  const called = typeof c.called === "boolean" ? c.called : typeof c.called === "number" ? c.called > 0 : null;
  if (called == null) return [];
  const parts = [`큐레이션 후보 ${typeof c.candidates === "number" ? c.candidates : 0}`];
  if (!called) parts.push("호출 없음");
  // 묶음별 호출(0050) — 0050 이전 행에는 calls가 없어 줄이 한 글자도 안 바뀐다.
  else if (typeof c.calls === "number") parts.push(`호출 ${c.calls}`);
  return parts;
}

/** Ollama 미가동 회차 — 새 행은 counters { skipped: 1 }(Task 4 judge 러너), 과거 행은 judgeBatch의 { skipped: true }.
 *  '완료'로 남으면 J5 실측이 헛돈다. */
function judgeHead(s: Record<string, unknown>): string[] {
  const k = (s as Loose<JudgeBatchResult>).skipped;
  return k === true || (typeof k === "number" && k > 0) ? ["Ollama 미가동 — 건너뜀"] : [];
}

/** job_runs.job 어휘 전부의 요약 규칙(현행 14 + 구 3 — Record라 하나라도 빠지면 tsc 빨강). */
export const SUMMARY_RULES: Record<JobRunName, SummaryRule> = {
  note: { counters: NOTE },
  suggest: { counters: SUGGEST },
  enrich: { counters: ENRICH },
  "verify.benchmark": { counters: VERIFY_BENCHMARK },
  "verify.author": { counters: VERIFY_AUTHOR },
  "verify.institution": { counters: VERIFY_INSTITUTION },
  curate: { counters: CURATE, head: curateHead },
  judge: { counters: JUDGE, head: judgeHead },
  cwc: { counters: CWC },
  github: { counters: GITHUB },
  conferences: { counters: CONFERENCES },
  s2: { counters: S2 },
  authors: { counters: AUTHORS },
  rebuild: { counters: REBUILD },
  ...LEGACY_RULES,
};

function countOf(v: unknown): number {
  if (typeof v === "number") return v;
  if (Array.isArray(v)) return v.length;
  return 0;
}

/**
 * 한 행의 요약 한 줄. 조각 순서: ⏸ 한도 → 단위 머리 → 잡 입구(head) → 라벨 표 → 마지막 실패 → 오류 사유.
 * summary는 DB jsonb(과거 행 포함)라 모든 칸을 런타임에 다시 확인한다(typeof·isArray) — 타입 캐스트는
 * 참조를 생산자 타입에 묶는 용도일 뿐이다.
 */
export function summarizeRun(job: JobRunName, summary: Record<string, unknown>, unitCount: number): string {
  // 좌초 종결(abortUnfinishedRuns)은 요약을 사유 한 칸으로 덮는다 — 그 전 집계는 이미 없다.
  if (typeof (summary as Loose<AbortedRunSummary>).reason === "string") return "중단 — 러너 재시작";
  const parts: string[] = [];
  // blocked는 맨 앞 — 뒤에 묻히면 "실패 1" 옆에서 고장처럼 읽힌다. 사유는 고정 형상 "limit:<provider>"(R37),
  // 재설정 시각은 알 때만(지어내지 않는다).
  const blocked = summary as Loose<BlockedRunSummary>;
  if (typeof blocked.blockedReason === "string") {
    const reset = typeof blocked.resetAt === "string" ? ` · 재설정 ${blocked.resetAt}` : "";
    parts.push(`⏸ 한도 일시정지(${blocked.blockedReason}${reset})`);
  }
  // 단위 머리 — 즉시·배치 잡은 60분 묶음 행에 단위를 누적하므로 "논문 3"이 그 행의 크기다(스펙 §5).
  // 주기 잡은 단위가 "회차"라 머리가 뜻이 없고, 구 잡은 메타가 없다.
  if (isJobId(job) && JOB_META[job].mode !== "periodic" && unitCount > 0) {
    parts.push(`${JOB_META[job].unit} ${unitCount}`);
  }
  // job은 DB text라 표 밖 값이 올 수 있다(enum은 TS만 좁힌다) — 그때는 머리·사유만 남는다.
  const rule: SummaryRule = SUMMARY_RULES[job] ?? { counters: [] };
  if (rule.head) parts.push(...rule.head(summary));
  for (const [key, label] of rule.counters) {
    const n = countOf(summary[key]);
    if (n > 0) parts.push(`${label} ${n}`);
  }
  // 버킷 행의 가장 최근 단위 실패 사유(Task 7) — 행 전체가 예외로 끝난 것이 아니라 "오류:"와 말을 가른다.
  const lastError = (summary as Loose<BucketRunSummary>).lastError;
  if (typeof lastError === "string") parts.push(`마지막 실패: ${lastError.slice(0, 80)}`);
  // 오류는 끝에 — partial 회차(S2 429 등)는 해낸 일과 멈춘 사유가 한 줄에 같이 선다.
  const err = (summary as Loose<ErrorRunSummary>).error;
  if (typeof err === "string") parts.push(`오류: ${err.slice(0, 80)}`);
  return parts.length > 0 ? parts.join(" · ") : "완료";
}
```

```bash
npx vitest run --maxWorkers=4 tests/jobs/summary.test.ts   # 기대: 19 passed
npx tsc --noEmit                                           # 기대: 출력 없음(구 summarizeRun은 아직 살아 있어 소비처 무변)
```

- [ ] **Step 3: 구 `summarizeRun` 철거 · `job-runs.ts` 축소·넓힘 · 소비처 2곳 · 옮긴 테스트 정리 → 초록 → 커밋 #1**

**(a) `src/ops/job-runs.ts` import** — 앵커 두 줄

```ts
import type { JobName, RunFailure } from "./schedule";
import type { CurateRunSummary } from "@/curate/run";
```
→
```ts
import type { RunFailure } from "./schedule";
// 질의 인자 = job_runs.job 어휘(현행 JobId ∪ 구 이름 — 실행 구조 Task 1). 구 JobName(schedule.ts의 구 간격 표에서
// 파생)은 verify.author 같은 새 잡 id를 몰라 실행 구조 Task 8에서 갈아탔다.
import type { JobRunName } from "@/jobs/ids";
```

**(b) 질의 인자** — Edit `replace_all`: `job: JobName` → `job: JobRunName`(recordRun·lastOkRunOf·lastOkOf·runFailureStreak 4곳).

**(c) NoteRunSummary 머리주석** — 앵커 블록

```ts
 * 생산자는 `scripts/note-run.ts`(import하면 main()이 도는 파일이라 테스트가 못 닿는다)이고
 * 소비자는 아래 `summarizeRun`이다. 둘을 사람 눈으로만 잇던 동안, 러너에 큐가 하나 늘었는데
 * 화면이 그 카운트를 통째로 못 읽는 일이 실제로 났다. 이제 러너의 반환이
 * `satisfies NoteRunSummary`이고 `summarizeRun`의 `pick`이 이 타입의 `keyof`를 받으므로
 * **한쪽에서 키 이름을 바꾸면 반대쪽에서 tsc가 터진다.**
```
→
```ts
 * 생산자는 `scripts/note-run.ts`(import하면 main()이 도는 파일이라 테스트가 못 닿는다)이고
 * 소비자는 `src/jobs/summary.ts`의 라벨 표(note·suggest + 구 `notes` 표)다. 둘을 사람 눈으로만 잇던
 * 동안, 러너에 큐가 하나 늘었는데 화면이 그 카운트를 통째로 못 읽는 일이 실제로 났다. 이제 러너의
 * 반환이 `satisfies NoteRunSummary`이고 라벨 표가 `Vocab<NoteRunSummary>`(= 이 타입의 `keyof`)로
 * 묶이므로 **한쪽에서 키 이름을 바꾸면 반대쪽에서 tsc가 터진다.**
```

**(d)** 앵커 `   *  (tests/ops/job-runs.test.ts summarizeRun V 칸)를 같은 커밋에서 갱신했다(V-Task 5 → 저자 T3). */` →
`   *  (tests/jobs/summary.test.ts verify.* 칸 — 실행 구조 Task 8이 옮김)를 같은 커밋에서 갱신한다(V-Task 5 → 저자 T3). */`

**(e) WeeklyRunSummary 머리주석 끝** — 앵커 블록

```ts
 * 키를 여기 선언하고 생산자가 satisfies, 소비자(SummarizableKey 또는 Partial 캐스트 참조)가
 * 같은 타입을 물면 **한쪽에서 키가 바뀔 때 tsc가 터진다**(bare 문자열이던 시절엔 무신호 표류).
 * (cwc·s2·github·conferences 요약(done·remaining류)은 summarizeRun이 현재 아무 키도 읽지 않아
 *  "완료"로 남는다 — 표시 확장은 이 표에 타입을 얹는 의식적 계약 변경으로만.)
 */
```
→
```ts
 * 키를 여기 선언하고 생산자가 satisfies, 소비자(src/jobs/summary.ts 잡별 라벨 표 `Vocab<shape>`)가
 * 같은 타입을 물면 **한쪽에서 키가 바뀔 때 tsc가 터진다**(bare 문자열이던 시절엔 무신호 표류).
 * (cwc·s2·github·conferences 요약은 실행 구조 Task 8부터 수확 리포트 타입(CwcHarvestReport·HarvestReport·
 *  GithubReport·ConfReport)과 새 러너 counters 키 표에 묶인 라벨 표가 읽는다 — 이 파일에 shape를 더 얹지 않는다.)
 */
```

**(f) `SummarizableKey` 블록 삭제** — 아래 11줄(끝의 빈 줄 포함)을 통째로 지운다(다음 `/**\n * 실패 로그 한 줄`이 바로 이어지게):

```ts
/** `summarizeRun`의 `pick`이 읽는 숫자 키 — 노트 러너 shape + 주간 계열 shape의 keyof(전부 타입
 *  연결·bare 문자열 0). 비숫자 키(error·unrecognizedStyle)는 pick 밖 — 본문에서 Partial<shape>
 *  캐스트 참조로 같은 타입에 묶는다(S-Task C 리뷰: bare 접근은 동반 개명 때 무신호 소실).
 *  (구 "updated"는 S-Task C2 실측에서 생산자 0 — recordRun 경로 어느 잡도 그 키를 안 남긴다 — 이라 제거.) */
type SummarizableKey =
  | keyof NoteRunSummary
  | keyof WeeklyRunSummary
  | keyof RebuildRunSummary
  | keyof JudgeRunSummary
  | keyof ValueRunSummary;

```

**(g) 구 `summarizeRun` 삭제** — 90줄 블록이라 Edit 대신 앵커 두 개 사이를 잘라 낸다(앵커가 없으면 던진다):

```bash
node -e "const fs=require('fs');const p='src/ops/job-runs.ts';const s=fs.readFileSync(p,'utf8');const a=s.indexOf('/**\n * job_run.summary 한 줄 요약');const b=s.indexOf('/** 최근 실행 이력(startedAt 내림)');if(a<0||b<0||b<a)throw new Error('앵커 없음');fs.writeFileSync(p,s.slice(0,a)+s.slice(b));"
grep -n "summarizeRun\|SummarizableKey\|CurateRunSummary" src/ops/job-runs.ts   # 기대: (c)(e)의 주석 속 "summary.ts"류만 — 코드 참조 0
```

**(h) `recentRuns`** — 앵커 함수

```ts
/** 최근 실행 이력(startedAt 내림) — 상태 탭 ②. */
export async function recentRuns(db: Db, limit: number = 20): Promise<JobRunRow[]> {
  return db.select().from(jobRuns).orderBy(desc(jobRuns.startedAt)).limit(limit);
}
```
→
```ts
/** 최근 실행 이력(startedAt 내림) — /status 이력 · /status/jobs 이력 표(§5 최근 50). job을 주면 그 잡만
 *  (이력 표 잡 필터 · 표 로더의 잡별 최근 N — 둘이 같은 질의를 쓰게 인자로 연다). 인덱스 (job, startedAt). */
export async function recentRuns(db: Db, limit: number = 20, job?: JobRunName): Promise<JobRunRow[]> {
  return db
    .select()
    .from(jobRuns)
    .where(job == null ? undefined : eq(jobRuns.job, job))
    .orderBy(desc(jobRuns.startedAt))
    .limit(limit);
}
```

**(i) `lastOkBySource`** — Edit `replace_all` `Partial<Record<JobName, Date>>` → `Partial<Record<JobRunName, Date>>`(2곳), 그리고 `    if (!(r.job in map)) map[r.job as JobName] = r.startedAt;` → `    if (!(r.job in map)) map[r.job] = r.startedAt;`.

```bash
grep -n "JobName\b" src/ops/job-runs.ts   # 기대: 0건(JobRunName만 남는다)
```

**(j) `src/app/status/page.tsx`** — 세 곳:
- 앵커 `import { summarizeRun, type JobRunRow } from "@/ops/job-runs";` →
  ```ts
  import type { JobRunRow } from "@/ops/job-runs";
  import { summarizeRun } from "@/jobs/summary";
  ```
- 앵커 `  const summaryText = summarizeRun((r.summary ?? {}) as Record<string, unknown>);` →
  `  const summaryText = summarizeRun(r.job, (r.summary ?? {}) as Record<string, unknown>, r.unitCount);`
- 앵커 두 줄
  ```tsx
            // 요약 문법은 job-runs 한 원천 — 클라로 내리는 것은 **결과 문자열**뿐이다(이력 행과 같은 말).
            summary: summarizeRun((lastCurate.summary ?? {}) as Record<string, unknown>),
  ```
  →
  ```tsx
            // 요약 문법은 jobs/summary 한 원천 — 클라로 내리는 것은 **결과 문자열**뿐이다(이력 행과 같은 말).
            summary: summarizeRun("curate", (lastCurate.summary ?? {}) as Record<string, unknown>, lastCurate.unitCount),
  ```

**(k) `src/app/status/curate-proposals.tsx`** — 앵커 `(요약 문법은 job-runs.summarizeRun 한 원천)` → `(요약 문법은 jobs/summary.summarizeRun 한 원천)`.

**(l) `tests/ops/job-runs.test.ts`**
- `:4-7` 네 줄

  ```ts
  import { recordRun, recentRuns, lastOkBySource, lastOkRunOf, failureStreakOf, runFailureStreak, summarizeRun, formatRunError, BlockedSignal, abortUnfinishedRuns, ABORTED_RUN_SUMMARY, type WeeklyRunSummary, type ValueRunSummary, type ErrorRunSummary, type BlockedRunSummary } from "@/ops/job-runs";
  import type { BuildReport } from "@/citations/build";
  import type { JudgeBatchResult } from "@/citations/llm-judge";
  import type { CurateRunSummary } from "@/curate/run";
  ```
  →
  ```ts
  // summarizeRun 트립와이어는 실행 구조 Task 8에서 tests/jobs/summary.test.ts로 옮겼다(잡별 표로 다시 씀).
  import { recordRun, recentRuns, lastOkBySource, lastOkRunOf, failureStreakOf, runFailureStreak, formatRunError, BlockedSignal, abortUnfinishedRuns, ABORTED_RUN_SUMMARY } from "@/ops/job-runs";
  ```
- `describe("summarizeRun")`와 그 머리주석(19 it) 삭제:
  ```bash
  node -e "const fs=require('fs');const p='tests/ops/job-runs.test.ts';const s=fs.readFileSync(p,'utf8');const a=s.indexOf('/**\n * /status 이력 한 줄 요약.');const b=s.indexOf('describe(\"formatRunError\"');if(a<0||b<0||b<a)throw new Error('앵커 없음');fs.writeFileSync(p,s.slice(0,a)+s.slice(b));"
  grep -n "summarizeRun" tests/ops/job-runs.test.ts   # 기대: 1건(위 import 위 주석)
  ```
- `describe("recentRuns")` 끝 — 앵커

  ```ts
      expect(rows[1].job).toBe("s2");
    });
  });
  ```
  →
  ```ts
      expect(rows[1].job).toBe("s2");
    });

    it("job을 주면 그 잡의 회차만(이력 표 잡 필터 · 표 로더의 잡별 최근 N — 실행 구조 Task 8)", async () => {
      const db = await createTestDb();
      await db.insert(jobRuns).values([
        { job: "verify.author", startedAt: new Date("2026-09-23T00:00:00Z"), ok: true, unitCount: 2 },
        { job: "cwc", startedAt: new Date("2026-09-23T01:00:00Z"), ok: true },
        { job: "verify.author", startedAt: new Date("2026-09-23T02:00:00Z"), ok: false, status: "failed" },
      ]);
      const rows = await recentRuns(db, 10, "verify.author");
      expect(rows.map((r) => r.startedAt.toISOString())).toEqual(["2026-09-23T02:00:00.000Z", "2026-09-23T00:00:00.000Z"]);
      expect((await recentRuns(db, 10)).length).toBe(3); // 필터 없음 = 전 잡(기존 동작)
    });
  });
  ```

```bash
grep -rn "summarizeRun(" src --include=*.ts --include=*.tsx | grep -v "^src/jobs/summary.ts"
# 기대: src/app/status/page.tsx 2건(새 3-인자 시그니처)뿐
npx vitest run --maxWorkers=4 tests/jobs/summary.test.ts tests/ops/job-runs.test.ts tests/ops/status-data.test.ts tests/verify/run-verify.test.ts tests/notes/drain-notes.test.ts
# 기대: 전부 초록(job-runs 파일은 기존 − 19 + 1)
npx tsc --noEmit   # 기대: 출력 없음
```

커밋: `.superpowers/sdd/2026-09-23-job-runner/cm-task8-1.txt`를 Write로 작성(첫 바이트 BOM 금지 — `head -c1 <파일> | od -An -tu1`이 239면 재작성) 후

```bash
git add src/jobs/summary.ts src/ops/job-runs.ts src/app/status/page.tsx src/app/status/curate-proposals.tsx tests/jobs/summary.test.ts tests/ops/job-runs.test.ts
git commit -F .superpowers/sdd/2026-09-23-job-runner/cm-task8-1.txt
```

메시지 본문:

```
refactor(jobs): 요약 한 벌 — summarizeRun(job, summary, unitCount)를 잡별 라벨 표로

구 summarizeRun은 잡 id를 몰라 키 모양으로 생산자를 추측했다(노트·주간·큐레이션 3갈래와
입구 술어). 행이 job을 들고 있으니 잡의 표만 읽는다 — 키 충돌이 사라지고, 기관 프로필이
"저자 프로필"로 찍히던 오표기와 수확 4잡의 "완료" 한 단어가 닫힌다. 키는 러너 실제 counters
(전부 숫자 — curate called 0/1·judge skipped 1·s2 filled·authors updated)를 읽고, 같은 잡 이름에
남은 0051 이전 형상(불리언·배열·s2Filled·{value})도 같은 표로 읽는다. 버킷 행의 실패 사유
lastError는 "마지막 실패:"로 붙는다. 표 키는 생산자 타입의 keyof에 묶었다(개명 시 tsc 빨강).
구 잡 셋은 과거 행 판독용 요약 표를 두고, 잡 이름 라벨은 registry-meta의 jobLabelOf 한 벌에
맡긴다(자체 라벨 함수 없음). job-runs.ts는 기록·질의만 남기고 recentRuns에 job 필터를 연다
(질의 인자 JobName → JobRunName).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

- [ ] **Step 4: 실패 테스트 — 표 로더(PGlite)**

Create `tests/jobs/view.test.ts`:

```ts
/**
 * /status/jobs 표 로더(실행 구조 리뉴얼 Task 8 · 스펙 §5·§6) — PGlite에 사실을 심고 JobRowView·RunView·상단 띠를 읽는다.
 * hasWork는 주입한다: 레지스트리 hasWork의 술어는 Task 4·5 테스트 몫이고, 여기서는 "싼 잡만 묻나(R40)·숫자가
 * 표에 실리나·던지면 그 행만 비나"를 본다(기본 경로 스모크는 tests/api/jobs-routes.test.ts의 GET이 탄다).
 * 행 픽스처는 Task 7이 쓰는 모양 그대로다 — 버킷 행(summary에 units*·lastUnitId, 단위가 도는 동안 finished_at
 * null — R38) · 회차 행(열린 채 시작) · blocked 고정 형상 { blockedReason: "limit:<p>", resetAt }(R37).
 * 시계는 로컬 시각으로 고정한다 — "오늘 호출"의 자정이 로컬 기준(Task 7 todayLlmCalls)이라 같은 시계로 심어야 한다.
 */
import { describe, it, expect } from "vitest";
import { sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { jobPolicy, jobRuns, llmPolicy, NOTE_RUNNER_LOCK_KEY } from "@/db/schema";
import {
  loadJobsState, loadRecentRunsByJob, cadenceOf, toRunView, RECENT_RUNS_LIMIT,
  type JobsStateView, type LoadJobsStateDeps,
} from "@/jobs/view";
import { summarizeRun } from "@/jobs/summary";
import { JOB_META, JOB_ORDER, jobLabelOf } from "@/jobs/registry-meta";
import type { JobId } from "@/jobs/ids";
import { loadJobPolicies, loadLlmPolicy, pauseProvider } from "@/jobs/policy";
import { jobBackoffUntil } from "@/jobs/backoff";
import { todayLlmCalls } from "@/jobs/run-record";
import { JOB_REGISTRY } from "@/jobs/registry";

const NOW = new Date(2026, 8, 23, 15, 0, 0); // 로컬 2026-09-23 15:00
const min = (n: number) => new Date(NOW.getTime() + n * 60_000);
const DAY = 86_400_000;
/** Task 7 버킷 행 summary 고정 칸(러너 counters와 합쳐 싣는다). */
const bucket = (ok: number, failed = 0, blocked = 0) =>
  ({ unitsOk: ok, unitsFailed: failed, unitsBlocked: blocked, lastUnitId: "p" });

const load = (db: TestDb, deps: LoadJobsStateDeps = {}) =>
  loadJobsState(db, NOW, { hasWork: async () => 0, ...deps });
const job = (s: JobsStateView, id: JobId) => s.jobs.find((j) => j.id === id)!;
const lock = (db: TestDb) => db.execute(sql`select pg_try_advisory_lock(${sql.raw(String(NOTE_RUNNER_LOCK_KEY))})`);
const unlock = (db: TestDb) => db.execute(sql`select pg_advisory_unlock(${sql.raw(String(NOTE_RUNNER_LOCK_KEY))})`);

describe("loadJobsState — 표 데이터", () => {
  it("빈 DB: 14행이 JOB_ORDER 순서 · 전부 idle · 이력 없음 · 데몬 없음 · 주기 잡은 '지금 도래' · 백로그는 싼 잡만", async () => {
    const db = await createTestDb();
    const s = await load(db);
    expect(s.jobs.map((j) => j.id)).toEqual([...JOB_ORDER]);
    for (const j of s.jobs) {
      expect(j.status).toBe("idle");
      expect(j.last).toBeNull();
      expect(j.overrides).toBe(false);
      expect(j.label).toBe(JOB_META[j.id].label);
      expect(j.describe).toEqual(JOB_META[j.id].describe);
      const backlog = JOB_META[j.id].cheapBacklog ? { backlog: 0 } : {};
      if (j.mode === "periodic") expect(j.next).toEqual({ ...backlog, at: NOW.toISOString() });
      else expect(j.next).toEqual(backlog);
    }
    expect(s.daemon).toEqual({ alive: false, lockHeld: false, lastTickAt: null });
    expect(s.today).toEqual({ calls: 0, cap: null });
    expect(s.providers).toEqual({
      claude: { pausedUntil: null, estimated: false }, codex: { pausedUntil: null, estimated: false },
    });
    expect(s.recent).toEqual([]);
  });

  it("데몬 가동 = advisory lock 7101을 누가 쥐고 있나(pg_locks) — 풀면 곧바로 꺼짐", async () => {
    const db = await createTestDb();
    await lock(db);
    expect((await load(db)).daemon).toMatchObject({ alive: true, lockHeld: true });
    await unlock(db);
    expect((await load(db)).daemon).toMatchObject({ alive: false, lockHeld: false });
  });

  it("off · blocked · 덮어쓰기 — 정지는 그 잡의 **유효** 공급자만 막고, 공급자를 안 쓰는 잡은 안 막는다(폴백 끔)", async () => {
    const db = await createTestDb();
    await loadLlmPolicy(db);
    await db.update(llmPolicy).set({ fallback: false }); // 폴백이 켜져 있으면 반대편이 받는다(다음 it)
    await db.insert(jobPolicy).values([
      { jobId: "curate", enabled: false },
      { jobId: "enrich", provider: "codex" }, // "다르게" — 이 잡만 codex
    ]);
    await pauseProvider(db, "claude", min(60));
    const s = await load(db);
    expect(job(s, "curate").status).toBe("off");
    expect(job(s, "note").status).toBe("blocked");  // 전역 claude
    expect(job(s, "enrich").status).toBe("idle");   // 덮어쓴 codex는 정지 아님
    expect(job(s, "enrich").overrides).toBe(true);
    expect(job(s, "enrich").policy.provider).toBe("codex");
    expect(job(s, "judge").status).toBe("idle");    // Ollama — usesProvider false
    expect(job(s, "cwc").status).toBe("idle");      // 수확
    expect(job(s, "note").overrides).toBe(false);
    expect(s.providers.claude.pausedUntil).toBe(min(60).toISOString());
  });

  it("지난 정지 시각은 정지가 아니다 · 폴백이 켜져 있으면 주 공급자 정지에도 잡은 막히지 않는다(R11 routeProvider)", async () => {
    const db = await createTestDb();
    await pauseProvider(db, "codex", min(-1));
    const s = await load(db);
    expect(s.providers.codex).toEqual({ pausedUntil: null, estimated: false });
    expect(job(s, "note").status).toBe("idle");
    await pauseProvider(db, "claude", min(60)); // 기본 fallback=true · codex 살아 있음
    const f = await load(db);
    expect(job(f, "note").status).toBe("idle");
    await pauseProvider(db, "codex", min(60)); // 둘 다 정지 → 막힘
    expect(job(await load(db), "note").status).toBe("blocked");
  });

  it("estimated(R2·R37): 그 공급자의 **최신 활동** 한도 기록의 resetAt이 정지 시각과 같으면 확정 — resetAt null(+1h 경로)·기록 없음이면 추정", async () => {
    const db = await createTestDb();
    const reset = min(90);
    await db.insert(jobRuns).values([
      // 버킷 행 — 시작은 이르지만 마지막 활동(finished_at)이 가장 늦다: 이 행이 최신 한도 기록이다
      { job: "note", startedAt: min(-50), finishedAt: min(-9), ok: false, status: "blocked", provider: "claude", unitCount: 3,
        summary: { doneA: 2, ...bucket(2, 0, 1), blockedReason: "limit:claude", resetAt: reset.toISOString() } },
      // 더 늦게 시작했지만 먼저 끝난 다른 잡의 한도 기록(resetAt 미상) — 시작 순으로 고르면 이것이 뽑혀 틀린다
      { job: "enrich", startedAt: min(-20), finishedAt: min(-19), ok: false, status: "blocked", provider: "claude", unitCount: 1,
        summary: { ...bucket(0, 0, 1), blockedReason: "limit:claude", resetAt: null } },
      { job: "curate", startedAt: min(-5), finishedAt: min(-4), ok: false, status: "blocked", provider: "codex",
        summary: { called: 1, calls: 0, candidates: 0, blockedReason: "limit:codex", resetAt: null } },
    ]);
    await pauseProvider(db, "claude", reset);
    await pauseProvider(db, "codex", null, NOW); // R2: now + 1h
    const s = await load(db);
    expect(s.providers.claude).toEqual({ pausedUntil: reset.toISOString(), estimated: false });
    expect(s.providers.codex).toEqual({ pausedUntil: min(60).toISOString(), estimated: true });
    // 기록이 전혀 없는 정지(0051 백필분·폴백이 받아 blocked 행이 안 생긴 한도)도 추정 — 모르면 추정이라 말한다
    const bare = await createTestDb();
    await pauseProvider(bare, "claude", min(30));
    expect((await load(bare)).providers.claude.estimated).toBe(true);
  });

  it("backoff(R39): 회차 잡만 데몬과 같은 판정(jobBackoffUntil — partial은 다음 틱 1단계) · 버킷 잡의 failed는 백오프가 아니다", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      { job: "github", startedAt: min(-30), finishedAt: min(-29), ok: false, status: "failed", summary: { error: "boom" } },
      { job: "cwc", startedAt: min(-20), finishedAt: min(-19), ok: false, status: "partial", summary: { done: 2, failed: 1, error: "일시 실패 1건" } },
      // 한 시간 버킷이 전부 실패 — 단위 억제는 데몬 메모리 몫이라 표는 백오프를 모른다(데몬도 잡을 멈추지 않는다)
      { job: "note", startedAt: min(-40), finishedAt: min(-10), ok: false, status: "failed", unitCount: 2,
        summary: { failed: 2, ...bucket(0, 2), lastError: "parse" } },
    ]);
    const s = await load(db);
    const gh = jobBackoffUntil([{ startedAt: min(-30), ok: false, status: "failed" }])!;
    expect(gh.getTime()).toBeGreaterThan(NOW.getTime()); // 전제: 1단계 대기 안
    expect(job(s, "github").status).toBe("backoff");
    expect(job(s, "github").next.at).toBe(gh.toISOString());
    expect(job(s, "github").last).toEqual({ at: min(-30).toISOString(), summary: "오류: boom", status: "failed" });
    const cwc = jobBackoffUntil([{ startedAt: min(-20), ok: false, status: "partial" }])!;
    expect(job(s, "cwc").status).toBe("backoff");
    expect(job(s, "cwc").next.at).toBe(cwc.toISOString());
    expect(JOB_REGISTRY.note.runRound).toBeUndefined(); // 전제: note는 단위(버킷) 잡
    expect(job(s, "note").status).toBe("idle");
    expect(job(s, "note").next.at).toBeUndefined();
    expect(job(s, "note").last?.summary).toBe(`${JOB_META.note.unit} 2 · 실패 2 · 마지막 실패: parse`);
  });

  it("running(R38): 미완 행(열린 회차 · 단위가 도는 동안 다시 열린 버킷) ∧ 데몬 가동 — 데몬이 없으면 좌초일 뿐 '진행 중'이 아니다", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      { job: "rebuild", startedAt: min(-5) }, // 열린 회차 행(finishedAt null)
      { job: "note", startedAt: min(-40), unitCount: 2, summary: { doneA: 2, ...bucket(2) } }, // 다시 열린 버킷
    ]);
    const dead = await load(db);
    expect(job(dead, "note").status).toBe("idle");
    // 회차 잡의 좌초 행은 데몬 판정 그대로 실패로 센다(다음 기동의 abortUnfinishedRuns가 aborted로 닫는다 — 재기동 증폭 방지)
    expect(job(dead, "rebuild").status).toBe("backoff");
    await lock(db);
    const live = await load(db);
    expect(job(live, "rebuild").status).toBe("running");
    expect(job(live, "rebuild").next.at).toBe(NOW.toISOString()); // 도는 회차에는 백오프 시각을 싣지 않는다(성공 이력 없음 → 지금 도래)
    expect(job(live, "note").status).toBe("running");
    await unlock(db);
  });

  it("last: 마지막 **종결** 행의 시각·요약(summarizeRun 한 벌)·상태 — 미완 행은 last가 아니다", async () => {
    const db = await createTestDb();
    const summary = { doneV: 2, vProfiled: 2, ...bucket(2) };
    await db.insert(jobRuns).values([
      { job: "verify.author", startedAt: min(-120), finishedAt: min(-119), ok: true, status: "ok", summary: { doneV: 1, ...bucket(1) }, unitCount: 1 },
      { job: "verify.author", startedAt: min(-60), finishedAt: min(-10), ok: true, status: "ok", summary, unitCount: 2 },
      { job: "verify.author", startedAt: min(-2), summary: bucket(0) }, // 이번 시간 버킷 — 첫 단위가 도는 중
    ]);
    const last = job(await load(db), "verify.author").last!;
    expect(last.at).toBe(min(-60).toISOString());
    expect(last.status).toBe("ok");
    expect(last.summary).toBe(summarizeRun("verify.author", summary, 2));
    expect(last.summary).toContain("저자 프로필 2");
  });

  it("주기 잡의 다음 = 마지막 성공 + intervalDays(정책 값)", async () => {
    const db = await createTestDb();
    const okAt = new Date(NOW.getTime() - 2 * DAY);
    await db.insert(jobRuns).values({ job: "cwc", startedAt: okAt, finishedAt: okAt, ok: true, status: "ok" });
    const days = (await loadJobPolicies(db)).cwc.intervalDays!;
    expect(job(await load(db), "cwc").next.at).toBe(new Date(okAt.getTime() + days * DAY).toISOString());
  });

  it("hasWork는 싼 잡만 묻는다(R40 cheapBacklog) · 행마다 — 던진 잡은 backlog만 비고 표는 산다", async () => {
    const db = await createTestDb();
    const asked: JobId[] = [];
    const s = await load(db, {
      hasWork: async (id) => {
        asked.push(id);
        if (id === "judge") throw new Error("ollama down");
        return id === "note" ? 3 : 0;
      },
    });
    expect(new Set(asked)).toEqual(new Set(JOB_ORDER.filter((id) => JOB_META[id].cheapBacklog)));
    expect(JOB_META.enrich.cheapBacklog).toBe(false); // 전제: 전수 스캔 잡
    expect(job(s, "note").next.backlog).toBe(3);
    expect(job(s, "judge").next.backlog).toBeUndefined(); // 던짐
    expect(job(s, "verify.author").next.backlog).toBe(0);
    expect(job(s, "enrich").next).not.toHaveProperty("backlog"); // 비싼 잡 — 화면 "—"
    expect(job(s, "authors").next).not.toHaveProperty("backlog");
  });

  it("오늘 호출 = Task 7 todayLlmCalls 한 벌(llmClaude+llmCodex · 로컬 자정 이후 — R35) · 상한 = llm_policy.daily_cap", async () => {
    const db = await createTestDb();
    await loadLlmPolicy(db); // 기본 행
    await db.update(llmPolicy).set({ dailyCap: 100 });
    await db.insert(jobRuns).values([
      { job: "note", startedAt: min(-60), finishedAt: min(-59), ok: true, unitCount: 1,
        summary: { doneA: 1, llmClaude: 2, llmCodex: 0, llmFallbacks: 0, ...bucket(1) } }, // note 1단위 = 호출 2
      { job: "curate", startedAt: min(-30), finishedAt: min(-29), ok: true, unitCount: 1,
        summary: { called: 1, calls: 1, llmClaude: 0, llmCodex: 1, llmFallbacks: 1 } }, // 폴백은 답한 쪽 칸에 이미 있다
      { job: "verify.author", startedAt: min(-20), finishedAt: min(-19), ok: true, unitCount: 3,
        summary: { doneV: 3, ...bucket(3) } }, // auto 단위 — 호출 0
      { job: "note", startedAt: new Date(2026, 8, 22, 23, 0), finishedAt: new Date(2026, 8, 22, 23, 30), ok: true, unitCount: 1,
        summary: { doneA: 1, llmClaude: 7, ...bucket(1) } }, // 어제
    ]);
    const s = await load(db);
    expect(s.today).toEqual({ calls: 3, cap: 100 }); // unit_count 합(5)이 아니다
    expect(s.today.calls).toBe(await todayLlmCalls(db, NOW)); // 데몬 시드와 같은 함수
  });

  it("recent: RunView 형상 · 구 행 라벨(jobLabelOf) · 미완 행 = finishedAt null + '진행 중' · 잡 필터 · lastTickAt = 최신 활동", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      { job: "notes", startedAt: min(-300), finishedAt: min(-290), ok: true, summary: { doneA: 1 } },
      { job: "note", startedAt: min(-60), finishedAt: min(-58), ok: true, summary: { doneA: 2, ...bucket(2) }, unitCount: 2, provider: "codex", model: "gpt-6-astra" },
      { job: "curate", startedAt: min(-3) },
      // 가장 이르게 시작했지만 가장 늦게 활동한 버킷 행 — lastTickAt은 이 행의 finished_at이다
      { job: "enrich", startedAt: min(-400), finishedAt: min(-1), ok: true, summary: { doneD: 1, ...bucket(1) }, unitCount: 1 },
    ]);
    const s = await load(db);
    expect(s.recent.map((r) => r.job)).toEqual(["curate", "note", "notes", "enrich"]);
    expect(s.recent[0]).toMatchObject({ summary: "진행 중", finishedAt: null, durationMs: null });
    expect(s.recent[1]).toMatchObject({
      status: "ok", provider: "codex", model: "gpt-6-astra",
      durationMs: 2 * 60_000, summary: summarizeRun("note", { doneA: 2 }, 2),
    });
    expect(s.recent[1]).not.toHaveProperty("unitCount"); // R18 형상 — 단위 수는 요약 머리에
    expect(s.recent[2]).toMatchObject({ label: jobLabelOf("notes"), summary: "정리 노트 1", provider: null });
    expect(s.daemon.lastTickAt).toBe(min(-1).toISOString());
    const only = await load(db, { job: "notes" });
    expect(only.recent.map((r) => r.job)).toEqual(["notes"]);
    expect(only.daemon.lastTickAt).toBe(min(-1).toISOString()); // 필터와 무관하게 전 잡 기준
  });

  it(`recent는 최근 ${RECENT_RUNS_LIMIT}행까지(§5)`, async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values(
      Array.from({ length: RECENT_RUNS_LIMIT + 5 }, (_, i) => ({
        job: "cwc" as const, startedAt: min(-1000 + i), finishedAt: min(-1000 + i), ok: true,
      })),
    );
    const s = await load(db);
    expect(s.recent.length).toBe(RECENT_RUNS_LIMIT);
    expect(s.recent[0].startedAt).toBe(min(-1000 + RECENT_RUNS_LIMIT + 4).toISOString());
  });
});

describe("loadRecentRunsByJob — 잡 행 펼침 '최근 5'(R23)", () => {
  it("그 잡만 · 최신 먼저 · 기본 5행 · RunView 형상(toRunView 한 벌)", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      ...Array.from({ length: 7 }, (_, i) => ({
        job: "enrich" as const, startedAt: min(-100 + i), finishedAt: min(-100 + i), ok: true, summary: { doneD: 1 }, unitCount: 1,
      })),
      { job: "note" as const, startedAt: min(-1), finishedAt: min(-1), ok: true },
    ]);
    const rows = await loadRecentRunsByJob(db, "enrich");
    expect(rows.length).toBe(5);
    expect(rows.every((r) => r.job === "enrich")).toBe(true);
    expect(rows[0].startedAt).toBe(min(-94).toISOString());
    expect(rows[0].summary).toBe(summarizeRun("enrich", { doneD: 1 }, 1));
    expect(await loadRecentRunsByJob(db, "enrich", 2)).toHaveLength(2);
  });
});

describe("cadenceOf · toRunView", () => {
  it("주기 = N일마다 · 즉시·배치 = 시간당 상한 · 창은 usesWindow 잡에만, 하루 종일(0·0)이면 안 적는다", async () => {
    const db = await createTestDb();
    const llm0 = await loadLlmPolicy(db);
    const p = await loadJobPolicies(db);
    expect(cadenceOf(JOB_META.cwc, p.cwc, llm0)).toBe(`${p.cwc.intervalDays}일마다`);
    expect(cadenceOf(JOB_META.conferences, p.conferences, llm0)).toBe(`${p.conferences.intervalDays}일마다`);
    expect(cadenceOf(JOB_META.note, p.note, llm0)).toBe(`도착 즉시 · 시간당 ≤${p.note.perHour}`);
    expect(cadenceOf(JOB_META.enrich, p.enrich, llm0)).toBe(`배치 · 시간당 ≤${p.enrich.perHour}`);
    await db.update(llmPolicy).set({ windowStartHour: 22, windowEndHour: 6 });
    const llm = await loadLlmPolicy(db);
    expect(cadenceOf(JOB_META.enrich, p.enrich, llm)).toBe(`배치 · 시간당 ≤${p.enrich.perHour} · 22~6시`);
    expect(cadenceOf(JOB_META.note, p.note, llm)).toBe(`도착 즉시 · 시간당 ≤${p.note.perHour}`); // 즉시 잡은 창 밖
  });

  it("toRunView: 라벨 = jobLabelOf(R27) · 소요 = 종결 − 시작 · 요약 = summarizeRun(job, summary, unitCount)", async () => {
    const db = await createTestDb();
    const [r] = await db.insert(jobRuns).values({
      job: "judge", startedAt: min(-10), finishedAt: min(-7), ok: true, status: "ok",
      summary: { judged: 5, promoted: 1 }, unitCount: 5, provider: "ollama", model: "qwen3:14b",
    }).returning();
    expect(toRunView(r)).toEqual({
      id: r.id, job: "judge", label: jobLabelOf("judge"),
      startedAt: min(-10).toISOString(), finishedAt: min(-7).toISOString(), durationMs: 3 * 60_000,
      status: "ok", summary: summarizeRun("judge", { judged: 5, promoted: 1 }, 5),
      provider: "ollama", model: "qwen3:14b",
    });
  });
});
```

```bash
npx vitest run --maxWorkers=4 tests/jobs/view.test.ts
# 기대: FAIL — Failed to resolve import "@/jobs/view"
```

- [ ] **Step 5: `src/jobs/view.ts` 구현 → 초록 → 커밋 #2**

Create `src/jobs/view.ts`:

```ts
/**
 * /status/jobs 표 데이터 한 벌(실행 구조 리뉴얼 스펙 §5·§6) — GET /api/jobs/state와 화면 첫 렌더(Task 9)가 같은
 * 함수를 부른다(두 벌이면 30초 새로고침 뒤 표가 첫 렌더와 달라진다). 서버 모듈이다(JOB_REGISTRY import).
 *
 * 데몬의 판정 입력(state.ts buildSchedulerInput)과 따로 사는 이유: 그쪽은 **데몬 메모리**(시간당 링버퍼·일일
 * 카운터·신호·단위 억제)를 먹는데 웹 서버에는 그 메모리가 없다. 여기서는 DB로 재구성 가능한 사실만 보이고,
 * DB로 되는 판정은 **데몬과 같은 함수**를 부른다(두 벌이면 화면은 "백오프"인데 데몬은 도는 날이 온다):
 *   · 막힘 = Task 3 routeProvider == null(R11 — 폴백이 받으면 막힘 아님)
 *   · 백오프·마지막 성공 = Task 7 loadRunFacts(db, id, isRoundJob(def))(R39 — 회차 잡만 jobBackoffUntil)
 *   · 오늘 호출 = Task 7 todayLlmCalls(R35 — 데몬 기동 시드와 같은 정의)
 * 다음 "시각"은 주기 잡·백오프만, 즉시·배치 잡은 "백로그 N"이다(싼 잡만 — R40).
 *
 * Task 8 결정:
 *  ① 데몬 가동 = advisory lock NOTE_RUNNER_LOCK_KEY를 **누가 쥐고 있나**(pg_locks granted). 잠금은 세션에 붙어
 *     데몬 프로세스가 죽으면 커널이 푼다 — 가장 싼 "살아 있음"의 사실이다. alive와 lockHeld가 오늘 같은
 *     사실인 것은 의도다(계약이 두 칸인 것은 하트비트가 생기면 갈라질 자리).
 *  ② lastTickAt = job_runs 전 행 중 coalesce(finished_at, started_at)가 가장 늦은 값. 버킷 행은 시작 뒤 한
 *     시간 동안 finished_at이 전진하므로 "최신 시작 행"이 아니라 최신 활동을 고른다. **별도 하트비트를 두지
 *     않는다** — 스키마 칸(0051 밖)과 30초마다의 쓰기를 부르는데 살아 있음은 ①이 이미 답한다. 그래서 뜻은
 *     "마지막 활동"이다(한가한 데몬은 가동 중이어도 오래된 값을 보인다 — 화면이 그렇게 부른다).
 *  ③ 진행 중 = finished_at null(R38 — Task 7은 단위 시작 때 버킷 행을, 회차 시작 전에 회차 행을 연다).
 *     데몬이 없으면 미완 행은 좌초일 뿐 "진행 중"이 아니다.
 *  ④ 정지 시각의 출처(estimated — R2·R37)는 pauseEstimated 도크.
 * 시각은 전부 ISO 문자열로 내린다 — JSON 응답과 서버 렌더가 같은 형상이어야 클라가 타입을 속이지 않는다(R17).
 * 이름·형상은 skeleton R18 정본(Task 9가 그대로 import한다).
 */
import { desc, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { jobPolicy, jobRuns, NOTE_RUNNER_LOCK_KEY, type LlmProvider } from "@/db/schema";
import { recentRuns, type BlockedRunSummary, type JobRunRow } from "@/ops/job-runs";
import type { JobId, JobRunName, JobRunStatus } from "./ids";
import { JOB_META, JOB_ORDER, jobLabelOf, type JobGroup, type JobMeta, type JobMode } from "./registry-meta";
import { loadJobPolicies, loadLlmPolicy, type EffectiveJobPolicy, type LlmPolicy } from "./policy";
import { isPaused, routeProvider } from "./scheduler";
import { JOB_REGISTRY } from "./registry";
import type { JobCtx } from "./runners/types";
import { isRoundJob, loadRunFacts } from "./state";
import { todayLlmCalls, type BlockedReason } from "./run-record";
import { summarizeRun } from "./summary";

export type JobRowStatus = "idle" | "running" | "blocked" | "off" | "backoff";

/** 이력 표 한 줄(§5 열 = 잡·시각·소요·상태·요약·공급자/모델 — R18 정본).
 *  **진행 중 = finishedAt === null**이다(R38) — 미완 행의 status 컬럼은 기본값·직전 집계라 화면은 finishedAt을
 *  먼저 본다(요약 문장은 "진행 중"). 단위 수는 요약 문장 머리("논문 3")에 이미 있어 칸을 따로 두지 않는다.
 *  label = registry-meta jobLabelOf(R27 — 잡 라벨 함수 한 벌, 구 이름 포함). */
export type RunView = {
  id: string;
  job: JobRunName;
  label: string;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  status: JobRunStatus;
  summary: string;
  provider: string | null;
  model: string | null;
};

/** 잡 표 한 행(§6-3 — 열: 잡(+ⓘ)·상태·주기/상한·마지막·다음). */
export type JobRowView = {
  id: JobId;
  label: string;
  group: JobGroup;
  mode: JobMode;
  describe: JobMeta["describe"];
  status: JobRowStatus;
  cadence: string;
  last: { at: string; summary: string; status: JobRunStatus } | null;
  /** at = 주기 잡의 다음 도래(또는 백오프 끝), backlog = 지금 처리 가능한 단위 수 — cheapBacklog 잡만(R40),
   *  hasWork가 던지면 비움. backlog가 없으면 화면은 "—". */
  next: { at?: string; backlog?: number };
  policy: EffectiveJobPolicy;
  /** job_policy 행에 공급자·모델·effort 덮어쓰기가 하나라도 있나("다르게" 표시). */
  overrides: boolean;
};

export type JobsStateView = {
  daemon: { alive: boolean; lastTickAt: string | null; lockHeld: boolean };
  /** pausedUntil = 지금 유효한 정지 시각(지난 값·null은 null) · estimated = 그 시각이 +1h 추정인가(R2 "재개 예정(추정)"). */
  providers: Record<LlmProvider, { pausedUntil: string | null; estimated: boolean }>;
  today: { calls: number; cap: number | null };
  jobs: JobRowView[];
  recent: RunView[];
};

/** loadJobsState 셋째 인자(선택) — 계약 시그니처 (db, now)는 그대로 두고 테스트 주입·이력 필터만 여기로. */
export type LoadJobsStateDeps = {
  /** 잡별 지금 처리 가능한 단위 수 — 기본은 레지스트리 hasWork(웹 컨텍스트). cheapBacklog 잡에만 불린다. 테스트가 주입한다. */
  hasWork?: (id: JobId, policy: EffectiveJobPolicy, llm: LlmPolicy) => Promise<number>;
  /** 이력 표 필터(§5 잡 필터) — 구 값도 받는다(과거 행을 거르는 필터라서). */
  job?: JobRunName;
};

/** 이력 표 길이(§5 "최근 50"). */
export const RECENT_RUNS_LIMIT = 50;
/** 잡 행이 읽는 최근 행 수 — 미완 행(도는 중인 단위·회차 — 잡마다 하나)과 마지막 종결 행만 보면 된다. */
const ROW_RUNS = 5;
const DAY = 86_400_000;

/** postgres-js는 배열, PGlite 드라이버는 { rows }를 돌려준다 — db.execute 결과를 한 자리에서 편다. */
function rowsOf<T>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[];
  return (res as { rows?: T[] } | null)?.rows ?? [];
}

/** 결정 ① — 키는 코드 상수라 raw로 박는다(oid 비교의 파라미터 타입 추론에 맡기지 않는다). 술어는 데몬의
 *  잠금 건강 질의(Task 3 daemon-guards lockHealth)와 같고, pid를 거르지 않는 것만 다르다(웹은 잠금 주인이 아니다). */
export async function daemonLockHeld(db: Db): Promise<boolean> {
  const res = await db.execute(
    sql`select count(*)::int as n from pg_locks where locktype = 'advisory' and objid = ${sql.raw(String(NOTE_RUNNER_LOCK_KEY))} and granted`,
  );
  return Number(rowsOf<{ n: number }>(res)[0]?.n ?? 0) > 0;
}

/** 공급자 정지 시각 — **지난 값은 정지가 아니다**(자동 재개: 판정이 스스로 통과하는 것과 같은 술어, R2 null = 정지 아님). */
export function pausedUntilOf(llm: LlmPolicy, provider: LlmProvider, now: Date): Date | null {
  const until = provider === "claude" ? llm.pausedClaudeUntil : llm.pausedCodexUntil;
  return isPaused(until, now) ? until : null;
}

/**
 * 결정 ④ — 정지 시각이 CLI가 알려 준 재설정 시각인가, 모르는 한도의 +1h 추정인가(R2 · 화면 "재개 예정(추정)").
 * paused_<p>_until 칸에는 출처가 없다(0051 컬럼 밖 — pauseProvider(db, p, null)이 now+1h를 **값으로** 저장한다).
 * Task 7은 blocked 기록에 고정 형상 { blockedReason: "limit:<p>", resetAt: ISO | null }을 싣는다(R37). 그래서 그
 * 공급자의 **최신 활동** 한도 기록(버킷 행은 시작 뒤에도 finished_at이 전진하므로 coalesce(finished_at, started_at)
 * 순)의 resetAt이 정지 시각과 **같은 순간**일 때만 확정(false)이다. resetAt null(= +1h 경로)·기록 없음(0051
 * 백필분·폴백이 받아 blocked 행이 안 생긴 한도)·다른 시각은 추정(true) — 모르면 추정이라 말한다(반대로 틀리면
 * 사람이 없는 재설정 시각을 믿는다).
 */
export async function pauseEstimated(db: Db, provider: LlmProvider, until: Date): Promise<boolean> {
  const reason: BlockedReason = `limit:${provider}`;
  const [row] = await db
    .select({ summary: jobRuns.summary })
    .from(jobRuns)
    .where(sql`${jobRuns.summary}->>'blockedReason' = ${reason}`)
    .orderBy(desc(sql`coalesce(${jobRuns.finishedAt}, ${jobRuns.startedAt})`))
    .limit(1);
  const reset = (row?.summary as Partial<BlockedRunSummary> | undefined)?.resetAt;
  return !(typeof reset === "string" && new Date(reset).getTime() === until.getTime());
}

/** 주기/상한 칸 한 줄. 창은 usesWindow 잡만 지키고, start == end(하루 종일 — 0051 기본 0·0)면 적지 않는다. */
export function cadenceOf(meta: JobMeta, policy: EffectiveJobPolicy, llm: LlmPolicy): string {
  if (meta.mode === "periodic") return `${policy.intervalDays ?? meta.defaults.intervalDays ?? 7}일마다`;
  const head = meta.mode === "immediate" ? "도착 즉시" : "배치";
  const cap = policy.perHour == null ? "상한 없음" : `시간당 ≤${policy.perHour}`;
  const win = meta.usesWindow && llm.windowStartHour !== llm.windowEndHour
    ? ` · ${llm.windowStartHour}~${llm.windowEndHour}시`
    : "";
  return `${head} · ${cap}${win}`;
}

export function toRunView(r: JobRunRow): RunView {
  const done = r.finishedAt != null;
  return {
    id: r.id,
    job: r.job,
    label: jobLabelOf(r.job),
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt?.toISOString() ?? null,
    durationMs: r.finishedAt == null ? null : r.finishedAt.getTime() - r.startedAt.getTime(),
    status: r.status,
    summary: done ? summarizeRun(r.job, (r.summary ?? {}) as Record<string, unknown>, r.unitCount) : "진행 중",
    provider: r.provider ?? null,
    model: r.model ?? null,
  };
}

/** 잡 한 개의 최근 회차(Task 9 잡 행 펼침 "최근 5" — R23). 질의는 recentRuns 한 벌(인덱스 (job, startedAt)). */
export async function loadRecentRunsByJob(db: Db, jobId: JobRunName, limit: number = 5): Promise<RunView[]> {
  return (await recentRuns(db, limit, jobId)).map(toRunView);
}

/** hasWork 전용 컨텍스트 — 웹 서버는 LLM·임베딩을 부르지 않는다(§7.8). 부르면 던지고, 그 행의 backlog만 빈다. */
function webCtx(db: Db, policy: EffectiveJobPolicy, llm: LlmPolicy): JobCtx {
  const refuse = async (): Promise<never> => {
    throw new Error("웹 서버는 LLM·임베딩을 부르지 않는다(hasWork 전용 컨텍스트)");
  };
  return { db, policy, llm, callLlm: refuse, embed: refuse, log: () => {}, shouldStop: () => true, manual: false };
}

async function jobRow(
  db: Db, id: JobId, now: Date, llm: LlmPolicy, policy: EffectiveJobPolicy,
  lockHeld: boolean, overridden: ReadonlySet<string>,
  hasWork: NonNullable<LoadJobsStateDeps["hasWork"]>,
): Promise<JobRowView> {
  const meta = JOB_META[id];
  const runs = await recentRuns(db, ROW_RUNS, id);
  // 미완 행은 "도는 중"이지 회차 결과가 아니다 — 마지막 회차는 종결 행만으로 고른다.
  const lastRow = runs.find((r) => r.finishedAt != null) ?? null;
  // 진행 중(결정 ③) — 미완 행이 있어도 데몬이 없으면 좌초일 뿐이다(다음 기동의 abortUnfinishedRuns가 닫는다).
  const running = lockHeld && runs.some((r) => r.finishedAt == null);
  // 백오프·마지막 성공은 데몬과 같은 함수·같은 범위(R39): 회차 잡만 jobBackoffUntil, 버킷 잡은 null
  // (단위 억제는 데몬 메모리라 웹이 모른다 — 화면 "—"). failureStreakOf를 여기서 직접 부르지 않는다.
  const facts = await loadRunFacts(db, id, isRoundJob(JOB_REGISTRY[id]));
  // 도는 회차의 열린 행은 판정 입력에서 실패로 세어진다(좌초 대비 규율) — 도는 동안에는 백오프를 싣지 않는다.
  const boMs = !running && facts.backoffUntil != null && facts.backoffUntil.getTime() > now.getTime()
    ? facts.backoffUntil.getTime()
    : null;
  // 막힘 = 호출을 받을 공급자가 없다(R11) — 주 공급자가 정지여도 폴백 ∧ 반대편이 살아 있으면 잡은 돈다.
  const blocked = meta.usesProvider
    && routeProvider(policy, { claude: llm.pausedClaudeUntil, codex: llm.pausedCodexUntil }, now) == null;
  const status: JobRowStatus =
    running ? "running" : !policy.enabled ? "off" : blocked ? "blocked" : boMs != null ? "backoff" : "idle";

  // 백로그는 싼 잡만(R40) — 30초마다 비싼 전수 스캔을 돌리지 않는다. 나머지는 칸을 비운다(화면 "—").
  let backlog: number | undefined;
  if (meta.cheapBacklog) {
    try {
      backlog = await hasWork(id, policy, llm);
    } catch (e) {
      console.error(`[jobs] hasWork(${id}) 실패 — 이 행의 백로그만 비운다`, e);
    }
  }
  const next: JobRowView["next"] = backlog === undefined ? {} : { backlog };
  if (meta.mode === "periodic") {
    const interval = policy.intervalDays ?? meta.defaults.intervalDays ?? 7;
    const due = facts.lastOkAt == null ? now.getTime() : facts.lastOkAt.getTime() + interval * DAY;
    next.at = new Date(Math.max(due, boMs ?? 0)).toISOString();
  } else if (boMs != null) {
    next.at = new Date(boMs).toISOString();
  }

  return {
    id, label: meta.label, group: meta.group, mode: meta.mode, describe: meta.describe,
    status,
    cadence: cadenceOf(meta, policy, llm),
    last: lastRow == null ? null : {
      at: lastRow.startedAt.toISOString(),
      summary: summarizeRun(lastRow.job, (lastRow.summary ?? {}) as Record<string, unknown>, lastRow.unitCount),
      status: lastRow.status,
    },
    next,
    policy,
    overrides: overridden.has(id),
  };
}

export async function loadJobsState(
  db: Db, now: Date = new Date(), deps: LoadJobsStateDeps = {},
): Promise<JobsStateView> {
  // 순서대로 — loadLlmPolicy는 행이 없으면 만든다(동시에 두 번 만들면 pk가 부딪힌다).
  const llm = await loadLlmPolicy(db);
  const policies = await loadJobPolicies(db);
  const lockHeld = await daemonLockHeld(db);
  const overrideRows = await db
    .select({ jobId: jobPolicy.jobId, provider: jobPolicy.provider, model: jobPolicy.model, effort: jobPolicy.effort })
    .from(jobPolicy);
  const overridden = new Set<string>(
    overrideRows.filter((r) => r.provider != null || r.model != null || r.effort != null).map((r) => r.jobId),
  );
  const hasWork = deps.hasWork ?? ((id, policy, l) => JOB_REGISTRY[id].hasWork(webCtx(db, policy, l)));

  // 잡 14개를 순서대로 — 행마다 인덱스 질의 2개(+ 싼 잡은 hasWork 1개). 병렬로 풀지 않는 것은 웹 풀(max 8)을
  // 표 하나가 다 먹지 않게 하려는 것이다(30초 새로고침이라 지연보다 풀 점유가 비싸다).
  const jobs: JobRowView[] = [];
  for (const id of JOB_ORDER) {
    jobs.push(await jobRow(db, id, now, llm, policies[id], lockHeld, overridden, hasWork));
  }

  // 결정 ② — 필터와 무관하게 전 잡의 최신 활동. job_runs는 하루 수백 행 규모라 coalesce 정렬의 전 표 훑기를 받는다.
  const [latest] = await db
    .select({ startedAt: jobRuns.startedAt, finishedAt: jobRuns.finishedAt })
    .from(jobRuns)
    .orderBy(desc(sql`coalesce(${jobRuns.finishedAt}, ${jobRuns.startedAt})`))
    .limit(1);
  const recent = (await recentRuns(db, RECENT_RUNS_LIMIT, deps.job)).map(toRunView);
  const providerView = async (p: LlmProvider) => {
    const until = pausedUntilOf(llm, p, now);
    return until == null
      ? { pausedUntil: null, estimated: false }
      : { pausedUntil: until.toISOString(), estimated: await pauseEstimated(db, p, until) };
  };

  return {
    daemon: {
      alive: lockHeld,
      lockHeld,
      lastTickAt: latest == null ? null : (latest.finishedAt ?? latest.startedAt).toISOString(),
    },
    providers: { claude: await providerView("claude"), codex: await providerView("codex") },
    // 오늘 호출 = 데몬 기동 시드와 같은 함수(R35) — unit_count 합이 아니라 LLM 호출 수다.
    today: { calls: await todayLlmCalls(db, now), cap: llm.dailyCap ?? null },
    jobs,
    recent,
  };
}
```

```bash
npx vitest run --maxWorkers=4 tests/jobs/view.test.ts   # 기대: 16 passed
npx tsc --noEmit                                        # 기대: 출력 없음
```

(`JobCtx` 칸이 Step 0 가정 ②와 다르면 `webCtx`의 객체 리터럴만 그 칸에 맞춘다 — LLM·임베딩 칸은 전부 `refuse`, 멈춤 훅은 `() => true`.)

커밋: `.superpowers/sdd/2026-09-23-job-runner/cm-task8-2.txt`(BOM 금지) 작성 후

```bash
git add src/jobs/view.ts tests/jobs/view.test.ts
git commit -F .superpowers/sdd/2026-09-23-job-runner/cm-task8-2.txt
```

메시지 본문:

```
feat(jobs): /status/jobs 표 로더 loadJobsState — 잡 행·이력·데몬·공급자·오늘 호출

화면 첫 렌더와 GET /api/jobs/state가 같은 함수를 부른다. 데몬 메모리(링버퍼·일일 카운터·
단위 억제)를 흉내 내지 않고, DB로 되는 판정은 데몬과 같은 함수를 부른다: 막힘은 routeProvider
(폴백이 받으면 막힘 아님), 백오프·마지막 성공은 loadRunFacts(회차 잡만 jobBackoffUntil — 버킷
잡은 백오프 표시 없음), 오늘 호출은 todayLlmCalls(llmClaude+llmCodex). 데몬 가동은 advisory
lock 7101 보유 여부(pg_locks), 마지막 활동은 job_runs의 최신 coalesce(finished_at, started_at)
— 하트비트 칸은 두지 않는다. 진행 중은 finished_at null. 정지 시각의 추정 여부(estimated)는
그 공급자의 최신 한도 기록(limit:<p>)의 resetAt과 같은 순간인가로 가른다(모르면 추정).
백로그는 cheapBacklog 잡만 hasWork로 세고, 던진 잡은 백로그만 비운다. 이력 라벨은 jobLabelOf.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

- [ ] **Step 6: 실패 테스트 — 라우트 5개(상태 1 + 쓰기 4)**

Create `tests/api/jobs-routes.test.ts`:

```ts
/**
 * /api/jobs/* — 상태 GET + 쓰기 4종(실행 구조 리뉴얼 Task 8 · 스펙 §6). 입력 검증·상태 코드·오류 형상 { error }.
 *
 * 라우트는 @/db/client 싱글턴을 쓰므로 curate-now.test.ts와 같은 기법으로 PGlite를 끼운다(파일 하나 = DB 하나 —
 * 테스트끼리 서로 다른 잡·공급자를 만져 순서 의존을 피한다). NOTIFY 페이로드는 데몬의 parseSignal과 맞아야
 * 뜻이 통하므로(한쪽만 바뀌면 조용히 무시된다 — 송신은 Task 3 formatSignal 한 벌, R42) logic 단위에서 주입한
 * notify의 인자를 파서로 되읽어 못박는다.
 * 202(받았다)와 200(끝났다)의 구분도 여기서 고정한다 — [지금 실행]은 데몬이 하는 일이라 끝났다고 쓰면 거짓말이다.
 */
import { describe, it, expect, vi } from "vitest";
import type { Db } from "@/db/client";
import { createTestDb } from "../helpers/db";
import { parseSignal } from "@/jobs/signals";
import { JOB_ORDER } from "@/jobs/registry-meta";
import { loadJobPolicies, loadLlmPolicy, pauseProvider } from "@/jobs/policy";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { GET as getState } from "@/app/api/jobs/state/route";
import { GET as getLlmPolicy, POST as postLlmPolicy } from "@/app/api/jobs/policy/route";
import { POST as postJobPolicy } from "@/app/api/jobs/[id]/policy/route";
import { POST as postRun } from "@/app/api/jobs/[id]/run/route";
import { POST as postResume } from "@/app/api/jobs/resume/route";
import { resumeProviderBody } from "@/app/api/jobs/resume/logic";

const post = (url: string, body: unknown) =>
  new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
// 인자를 타입까지 적는 이유: 빈 vi.fn(async () => {})은 0-인자로 추론돼 mock.calls[0][1]이 tsc 빨강이 된다(curate-now 관례).
const notifySpy = () => vi.fn(async (_db: Db, _payload: string) => {});

describe("GET /api/jobs/state", () => {
  it("200 — 잡 14행(JOB_ORDER) · 상단 띠 · 이력(레지스트리 hasWork 기본 경로 스모크)", async () => {
    const res = await getState(new Request("http://localhost/api/jobs/state"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.jobs.map((j: { id: string }) => j.id)).toEqual([...JOB_ORDER]);
    expect(body.daemon).toEqual({ alive: false, lockHeld: false, lastTickAt: null });
    expect(body.today.calls).toBe(0);
    expect(Array.isArray(body.recent)).toBe(true);
  });

  it("?job= 이력 필터 — 현행·구 값은 200, 어휘 밖은 400 { error }", async () => {
    expect((await getState(new Request("http://localhost/api/jobs/state?job=verify.author"))).status).toBe(200);
    expect((await getState(new Request("http://localhost/api/jobs/state?job=notes"))).status).toBe(200);
    const bad = await getState(new Request("http://localhost/api/jobs/state?job=nope"));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "알 수 없는 잡: nope" });
  });
});

describe("GET·POST /api/jobs/policy — 전역 정책", () => {
  it("GET 200 — 없으면 기본 행을 만들어 준다", async () => {
    const res = await getLlmPolicy();
    expect(res.status).toBe(200);
    expect((await res.json()).provider).toBe("claude");
  });

  it("400 — 깨진 JSON · 비객체 · 허용 밖 공급자(오류 형상 { error: string })", async () => {
    for (const body of ["{", "null", [1], { provider: "gemini" }]) {
      const res = await postLlmPolicy(post("http://localhost/api/jobs/policy", body));
      expect(res.status).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
  });

  it("200 — 저장 뒤 다시 읽은 행을 돌려준다", async () => {
    const res = await postLlmPolicy(post("http://localhost/api/jobs/policy", { fallback: false }));
    expect(res.status).toBe(200);
    expect((await res.json()).fallback).toBe(false);
    expect((await loadLlmPolicy(await dbPromise)).fallback).toBe(false);
  });
});

describe("POST /api/jobs/[id]/policy — 잡별 정책", () => {
  it("404 — 잡이 아니다(은퇴한 구 이름 포함)", async () => {
    const res = await postJobPolicy(post("http://localhost/api/jobs/evolution/policy", { enabled: false }), idParams("evolution"));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "알 수 없는 잡: evolution" });
  });

  it("400 — 본문 검증 실패 · 모드에 안 맞는 칸(주기 잡 perHour / 즉시·배치 잡 intervalDays — Task 2 검증기가 거절, 라우트가 400으로 편다)", async () => {
    expect((await postJobPolicy(post("http://localhost/api/jobs/github/policy", "null"), idParams("github"))).status).toBe(400);
    const periodic = await postJobPolicy(post("http://localhost/api/jobs/cwc/policy", { perHour: 5 }), idParams("cwc"));
    expect(periodic.status).toBe(400);
    expect((await periodic.json()).error).toContain("intervalDays");
    const immediate = await postJobPolicy(post("http://localhost/api/jobs/note/policy", { intervalDays: 3 }), idParams("note"));
    expect(immediate.status).toBe(400);
    expect((await immediate.json()).error).toContain("perHour");
  });

  it("200 — 저장 뒤 유효 정책(EffectiveJobPolicy)을 돌려준다", async () => {
    const off = await postJobPolicy(post("http://localhost/api/jobs/github/policy", { enabled: false }), idParams("github"));
    expect(off.status).toBe(200);
    expect(await off.json()).toMatchObject({ jobId: "github", enabled: false });
    const cap = await postJobPolicy(post("http://localhost/api/jobs/enrich/policy", { perHour: 3 }), idParams("enrich"));
    expect(cap.status).toBe(200);
    expect((await cap.json()).perHour).toBe(3);
    const p = await loadJobPolicies(await dbPromise);
    expect(p.github.enabled).toBe(false);
    expect(p.enrich.perHour).toBe(3);
  });
});

describe("POST /api/jobs/[id]/run — [지금 실행]", () => {
  it("404 — 잡이 아니다", async () => {
    const res = await postRun(post("http://localhost/api/jobs/weekly/run", {}), idParams("weekly"));
    expect(res.status).toBe(404);
  });

  it("202 { ok, queued } — 받았다(끝났다가 아니다) · 표지 manual_requested_at이 선다(본체 requestJobRun은 tests/jobs/manual-request.test.ts)", async () => {
    const res = await postRun(post("http://localhost/api/jobs/verify.author/run", {}), idParams("verify.author"));
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ ok: true, queued: true }); // 공급자 정상 — providerPaused 없음
    expect((await loadJobPolicies(await dbPromise))["verify.author"].manualRequestedAt).toBeInstanceOf(Date);
  });
});

describe("POST /api/jobs/resume — 공급자 수동 재개", () => {
  it("400 — 공급자 없음·어휘 밖·깨진 JSON", async () => {
    for (const body of [{}, { provider: "gemini" }, "{", "null"]) {
      const res = await postResume(post("http://localhost/api/jobs/resume", body));
      expect(res.status).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
  });

  it("200 — 그 공급자의 정지 칸이 풀린 전역 정책을 돌려준다", async () => {
    const db = await dbPromise;
    await pauseProvider(db, "codex", new Date(Date.now() + 3_600_000));
    const res = await postResume(post("http://localhost/api/jobs/resume", { provider: "codex" }));
    expect(res.status).toBe(200);
    expect((await res.json()).pausedCodexUntil).toBeNull();
  });

  it("NOTIFY 'resume:<provider>' · 다른 공급자의 정지는 건드리지 않는다", async () => {
    const db = await createTestDb();
    const until = new Date(Date.now() + 3_600_000);
    await pauseProvider(db, "claude", until);
    await pauseProvider(db, "codex", until);
    const notify = notifySpy();
    const r = await resumeProviderBody(db, { provider: "claude" }, { notify });
    expect(r.ok).toBe(true);
    expect(parseSignal(notify.mock.calls[0][1])).toEqual({ kind: "resume", provider: "claude" });
    const llm = await loadLlmPolicy(db);
    expect(llm.pausedClaudeUntil).toBeNull();
    expect(llm.pausedCodexUntil).toEqual(until);
  });
});
```

Create `tests/jobs/manual-request.test.ts`:

```ts
/**
 * 수동 실행 입구 한 벌(R20) — requestJobRun = 표지(job_policy.manual_requested_at) + NOTIFY `run:<id>` + 정지 공급자 경고.
 * 표지와 신호를 **둘 다** 남기는 이유: 신호만이면 데몬이 없던 사이의 요청이 사라지고, 표지만이면 30초 안전망까지 모른다.
 * 페이로드는 데몬의 parseSignal로 되읽어 못박는다(송신은 formatSignal 한 벌 — 한쪽만 바뀌면 조용히 무시된다). 경고는
 * 막지 않는다 — 표지는 그대로 서고 공급자가 풀리는 첫 판정에 돈다(수동 요청은 정지 공급자만 존중 — Task 3).
 */
import { describe, it, expect, vi } from "vitest";
import type { Db } from "@/db/client";
import { createTestDb } from "../helpers/db";
import { jobPolicy, llmPolicy } from "@/db/schema";
import { requestJobRun, providerPausedFor } from "@/jobs/manual-request";
import { parseSignal } from "@/jobs/signals";
import { loadJobPolicies, loadLlmPolicy, pauseProvider } from "@/jobs/policy";

const NOW = new Date("2026-09-23T06:00:00Z");

describe("requestJobRun", () => {
  it("표지 + NOTIFY 'run:<id>'(parseSignal이 그 잡으로 읽는다) · 공급자 정상이면 경고 없음", async () => {
    const db = await createTestDb();
    const notify = vi.fn(async (_db: Db, _payload: string) => {});
    expect(await requestJobRun(db, "verify.institution", { notify, now: NOW })).toEqual({ queued: true });
    expect(notify).toHaveBeenCalledOnce();
    expect(parseSignal(notify.mock.calls[0][1])).toEqual({ kind: "run", jobId: "verify.institution" });
    expect((await loadJobPolicies(db))["verify.institution"].manualRequestedAt).toBeInstanceOf(Date);
  });

  it("providerPausedFor(R22) = 받을 공급자가 없을 때만 주 공급자 · 폴백이 받으면 null · requestJobRun이 같은 답을 싣는다 · NOTIFY 실패해도 queued", async () => {
    const db = await createTestDb();
    const failing = vi.fn(async (_db: Db, _payload: string) => { throw new Error("connection lost"); });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await pauseProvider(db, "claude", new Date(NOW.getTime() + 3_600_000));
    await db.insert(jobPolicy).values({ jobId: "enrich", provider: "codex" }); // 이 잡만 codex — 정지 아님
    // 기본 fallback=true — claude가 막혀도 codex가 받는다(R11)
    expect(await providerPausedFor(db, "note", NOW)).toBeNull();
    await loadLlmPolicy(db);
    await db.update(llmPolicy).set({ fallback: false });
    expect(await providerPausedFor(db, "note", NOW)).toBe("claude");
    expect(await providerPausedFor(db, "enrich", NOW)).toBeNull();
    expect(await providerPausedFor(db, "judge", NOW)).toBeNull(); // Ollama — usesProvider false
    expect(await requestJobRun(db, "note", { notify: failing, now: NOW })).toEqual({ queued: true, providerPaused: "claude" });
    expect(await requestJobRun(db, "judge", { notify: failing, now: NOW })).toEqual({ queued: true });
    expect((await loadJobPolicies(db)).note.manualRequestedAt).toBeInstanceOf(Date); // 경고는 막지 않는다
    errSpy.mockRestore();
  });
});
```

```bash
npx vitest run --maxWorkers=4 tests/api/jobs-routes.test.ts tests/jobs/manual-request.test.ts
# 기대: FAIL — Failed to resolve import "@/app/api/jobs/state/route" · "@/jobs/manual-request"
```

- [ ] **Step 7: 수동 입구 · 공용 판정 · logic 3 · route 5 구현 → 초록 → 커밋 #3**

Create `src/jobs/manual-request.ts`:

```ts
/**
 * 수동 실행 입구 한 벌(실행 구조 리뉴얼 §3·§6 · 판정 R20·R22) — [지금 실행]·[지금 큐레이션]·저자/기관 [갱신]·[재검증]이
 * 모두 이 함수만 부른다. 입구가 여럿이면 한쪽만 표지를 빠뜨리거나 신호 문자열이 갈라진다(구 run_now·curate의 비대칭).
 *
 * 표지 + 신호 **둘 다**: 신호(NOTIFY `run:<id>`)만 보내면 데몬이 없던 사이의 요청이 사라지고, 표지
 * (job_policy.manual_requested_at)만 세우면 데몬이 30초 안전망까지 모른다. 데몬은 둘을 같은 뜻으로 소비하고
 * 표지를 지운다(Task 7). 수동 실행은 창·주기·상한·꺼짐을 무시하고 1단위/1회차를 돈다 — **정지된 공급자만
 * 존중**한다(Task 3). 그래서 정지면 막지 않고 경고만 싣는다: 표지는 서 있고, 공급자가 풀리는 첫 판정에 돈다.
 * 신호 문자열은 Task 3 formatSignal 한 벌로 만든다(R42 — 데몬 parseSignal과 어긋나면 조용히 무시된다).
 * 트랜잭션 핸들(tx)을 넘겨도 된다 — NOTIFY는 커밋 때 나간다(Task 10 저자/기관 경로). 웹은 LLM을 부르지 않는다(§7.8).
 */
import type { Db } from "@/db/client";
import type { LlmProvider } from "@/db/schema";
import type { JobId } from "./ids";
import { JOB_META } from "./registry-meta";
import { loadJobPolicies, loadLlmPolicy, requestManual } from "./policy";
import { routeProvider } from "./scheduler";
import { formatSignal } from "./signals";
import { notifyNoteRunner } from "@/notes/notify";

export type RequestJobRunDeps = {
  /** 테스트 주입 — 실 NOTIFY는 테스트에 수신자가 없다. */
  notify?: (db: Db, payload: string) => Promise<void>;
  now?: Date;
};

/**
 * 이 잡이 지금 공급자 정지로 못 도나(R22) — 받을 공급자가 없으면(Task 3 routeProvider null: 주 공급자 정지 ∧
 * (폴백 끔 ∨ 반대편도 정지)) **그 잡의 주 공급자**를, 그 밖(살아 있음·폴백이 받음·공급자 안 쓰는 잡)은 null.
 * 판정은 데몬과 같은 routeProvider 한 벌이다(두 벌이면 경고는 뜨는데 데몬은 도는 날이 온다).
 */
export async function providerPausedFor(db: Db, jobId: JobId, now: Date = new Date()): Promise<LlmProvider | null> {
  if (!JOB_META[jobId].usesProvider) return null;
  const llm = await loadLlmPolicy(db);
  const policy = (await loadJobPolicies(db))[jobId];
  const route = routeProvider(policy, { claude: llm.pausedClaudeUntil, codex: llm.pausedCodexUntil }, now);
  return route == null ? policy.provider : null;
}

export async function requestJobRun(
  db: Db, jobId: JobId, deps: RequestJobRunDeps = {},
): Promise<{ queued: true; providerPaused?: LlmProvider }> {
  const now = deps.now ?? new Date();
  await requestManual(db, jobId, now);
  try {
    await (deps.notify ?? notifyNoteRunner)(db, formatSignal({ kind: "run", jobId }));
  } catch (e) {
    // 삼키는 근거: 표지는 이미 DB에 남았고 데몬은 30초 안전망에서 그것도 읽는다(구 run_now와 같은 규율).
    console.error(`[jobs] run:${jobId} NOTIFY 실패(표지는 남는다)`, e);
  }
  const paused = await providerPausedFor(db, jobId, now);
  return paused == null ? { queued: true } : { queued: true, providerPaused: paused };
}
```

Create `src/app/api/jobs/shared.ts`:

```ts
/**
 * /api/jobs/* 공용 — 실패 형상 한 벌과 이력 필터 어휘 가드(실행 구조 리뉴얼 §6).
 *
 * 잡 id 가드는 여기 다시 적지 않는다 — src/jobs/ids.ts `isJobId`가 신호 파서(`run:<jobId>`)와 공유하는 유일한
 * 가드다(Task 1). 실패 형상 `{ ok: false, status, error }`는 route가 `{ error }` + status로 편다(authors/[id]/refresh
 * 관례 — logic은 Next 런타임을 모른다).
 */
import { JOB_RUN_NAMES, type JobRunName } from "@/jobs/ids";

export type ApiFail = { ok: false; status: 400 | 404; error: string };

/** 이력 필터(?job=)는 구 값(ids.ts LEGACY_JOB_NAMES)도 받는다 — 과거 행을 거르는 필터라서다. 실행·정책은 isJobId만. */
export function isJobRunName(x: unknown): x is JobRunName {
  return typeof x === "string" && (JOB_RUN_NAMES as readonly string[]).includes(x);
}

export function unknownJob(id: string): ApiFail {
  return { ok: false, status: 404, error: `알 수 없는 잡: ${id}` };
}
```

Create `src/app/api/jobs/state/route.ts`:

```ts
/**
 * GET /api/jobs/state — /status/jobs 표 데이터(실행 구조 리뉴얼 §6 · 화면 30초 새로고침).
 * 얇은 어댑터: 조립은 @/jobs/view loadJobsState 한 벌(서버 첫 렌더와 같은 함수 — 두 벌이면 새로고침 뒤 표가 달라진다).
 * ?job=<잡> → 이력 표 필터(§5). 어휘 밖이면 400(구 값(LEGACY_JOB_NAMES)은 과거 행 조회라 허용).
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadJobsState } from "@/jobs/view";
import { isJobRunName } from "../shared";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const job = new URL(req.url).searchParams.get("job");
  if (job != null && !isJobRunName(job)) {
    return NextResponse.json({ error: `알 수 없는 잡: ${job}` }, { status: 400 });
  }
  return NextResponse.json(await loadJobsState(db, new Date(), { job: job ?? undefined }));
}
```

Create `src/app/api/jobs/policy/logic.ts`:

```ts
/**
 * POST /api/jobs/policy 본체 — 전역 LLM 정책(llm_policy 한 행) 부분 갱신(실행 구조 리뉴얼 §4·§6 · Task 8).
 * 검증 어휘(공급자·모델·effort·창·일일 총량)는 src/jobs/policy.ts validateLlmPolicyPatch 한 벌이다(Task 2) — 여기서
 * 다시 적지 않는다. route는 import만으로 Next 런타임을 끌고 오는 파일이라 테스트가 못 닿는다(구 notes/policy
 * logic 분리와 같은 이유). 정책 변경은 데몬을 깨우지 않는다 — 데몬은 판정마다 정책을 다시 읽는다.
 * 정지 해제는 이 경로가 아니다(POST /api/jobs/resume 한 길 — 저장 폼이 정지를 조용히 풀지 않게).
 */
import type { Db } from "@/db/client";
import { loadLlmPolicy, saveLlmPolicy, validateLlmPolicyPatch, type LlmPolicy } from "@/jobs/policy";
import type { ApiFail } from "../shared";

export async function applyLlmPolicyBody(db: Db, body: unknown): Promise<{ ok: true; policy: LlmPolicy } | ApiFail> {
  const r = validateLlmPolicyPatch(body);
  if (!r.ok) return { ok: false, status: 400, error: r.error };
  await saveLlmPolicy(db, r.patch);
  // 저장 함수의 반환 형상에 기대지 않고 다시 읽는다 — 응답이 곧 다음 GET과 같은 행이어야 화면이 흔들리지 않는다.
  return { ok: true, policy: await loadLlmPolicy(db) };
}
```

Create `src/app/api/jobs/policy/route.ts`:

```ts
/**
 * GET·POST /api/jobs/policy — 전역 LLM 정책(실행 구조 리뉴얼 §6 · 구 /api/notes/policy의 후계, 구 라우트 삭제는 Task 10).
 * GET  → 현재 행(없으면 기본 행 생성 후) · POST → 부분 갱신(검증·저장은 ./logic.ts) → 저장된 행.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadLlmPolicy } from "@/jobs/policy";
import { applyLlmPolicyBody } from "./logic";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(await loadLlmPolicy(db));
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const r = await applyLlmPolicyBody(db, body);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json(r.policy);
}
```

Create `src/app/api/jobs/[id]/policy/logic.ts`:

```ts
/**
 * POST /api/jobs/[id]/policy 본체 — 잡별 정책(job_policy upsert: 켜짐·시간당 상한·주기·"다르게" 덮어쓰기).
 * 순서: 잡 id(404) → 본문 검증(400) → 저장 → 유효 정책 재로드.
 *
 * 404를 검증기보다 먼저 가르는 이유: Task 2 validateJobPolicyPatch(jobId, body)도 모르는 잡을 거절하지만 그 답은
 * 400이다 — 경로의 자원이 없는 것(404)과 본문이 틀린 것(400)을 화면이 갈라 말하게 한다. 모드에 안 맞는 칸
 * (주기 잡 perHour · 즉시·배치 잡 intervalDays)·공급자 안 쓰는 잡의 덮어쓰기는 검증기가 거절한다 — 여기서
 * 다시 적지 않는다(검증 어휘 한 벌).
 */
import type { Db } from "@/db/client";
import { isJobId } from "@/jobs/ids";
import {
  loadJobPolicies, saveJobPolicy, validateJobPolicyPatch, type EffectiveJobPolicy,
} from "@/jobs/policy";
import { unknownJob, type ApiFail } from "../../shared";

export async function applyJobPolicyBody(
  db: Db, rawId: string, body: unknown,
): Promise<{ ok: true; policy: EffectiveJobPolicy } | ApiFail> {
  if (!isJobId(rawId)) return unknownJob(rawId);
  const r = validateJobPolicyPatch(rawId, body);
  if (!r.ok) return { ok: false, status: 400, error: r.error };
  await saveJobPolicy(db, rawId, r.patch);
  // 유효 정책(상속 해석 뒤)을 돌려준다 — 화면의 "다르게" 칸이 저장 결과를 그대로 그린다.
  return { ok: true, policy: (await loadJobPolicies(db))[rawId] };
}
```

Create `src/app/api/jobs/[id]/policy/route.ts`:

```ts
/**
 * POST /api/jobs/[id]/policy — 잡별 정책 부분 갱신(실행 구조 리뉴얼 §6). 얇은 어댑터: ./logic.ts.
 * 200 → 유효 정책(EffectiveJobPolicy) · 404 잡 아님 · 400 검증 실패(모드 불일치 포함 — Task 2 검증기).
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { applyJobPolicyBody } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = await req.json().catch(() => null);
  const r = await applyJobPolicyBody(db, id, body);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json(r.policy);
}
```

Create `src/app/api/jobs/[id]/run/route.ts`:

```ts
/**
 * POST /api/jobs/[id]/run — [지금 실행](실행 구조 리뉴얼 §6 · 구 /api/ops/run·/api/notes/curate-now의 후계, 구 삭제는 Task 10).
 * 본체는 수동 입구 한 벌 src/jobs/manual-request.ts requestJobRun(R20) — 이 라우트는 id 가드와 상태 코드뿐이다.
 * 202 { ok, queued, providerPaused? } — 받았다는 뜻이지 끝났다는 뜻이 아니다(실행은 상주 데몬). 꺼진 잡도 받는다
 * (수동은 꺼짐·창·주기·상한을 무시 — 정지 공급자만 존중하고 그때는 providerPaused로 알린다). 404 잡 아님.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { isJobId } from "@/jobs/ids";
import { requestJobRun } from "@/jobs/manual-request";
import { unknownJob } from "../../shared";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!isJobId(id)) {
    const f = unknownJob(id);
    return NextResponse.json({ error: f.error }, { status: f.status });
  }
  return NextResponse.json({ ok: true, ...(await requestJobRun(db, id)) }, { status: 202 });
}
```

Create `src/app/api/jobs/resume/logic.ts`:

```ts
/**
 * POST /api/jobs/resume 본체 — 공급자 한도 정지의 **수동** 재개(실행 구조 리뉴얼 §3 "수동 = resume:<provider>").
 * 자동 재개(paused_<p>_until 도래)는 판정이 스스로 하므로 이 경로는 "추정 시각보다 먼저 풀고 싶다"는 사람의 몫이다.
 * 그 공급자의 칸만 내린다(claude 재개가 codex 정지를 풀면 안 된다 — 칸이 둘인 이유). 신호는 formatSignal 한 벌(R42),
 * 신호 실패는 삼킨다:
 * 칸이 이미 비었으므로 데몬의 다음 판정(늦어도 30초 안전망)이 스스로 통과시킨다. notify 주입은 테스트용.
 */
import type { Db } from "@/db/client";
import { LLM_PROVIDERS, type LlmProvider } from "@/db/schema";
import { loadLlmPolicy, resumeProvider, type LlmPolicy } from "@/jobs/policy";
import { formatSignal } from "@/jobs/signals";
import { notifyNoteRunner } from "@/notes/notify";
import type { ApiFail } from "../shared";
import type { RequestJobRunDeps } from "@/jobs/manual-request";

type NotifyDeps = Pick<RequestJobRunDeps, "notify">;

export async function resumeProviderBody(
  db: Db, body: unknown, deps: NotifyDeps = {},
): Promise<{ ok: true; policy: LlmPolicy } | ApiFail> {
  const p = body != null && typeof body === "object" && !Array.isArray(body)
    ? (body as { provider?: unknown }).provider
    : undefined;
  if (typeof p !== "string" || !(LLM_PROVIDERS as readonly string[]).includes(p)) {
    return { ok: false, status: 400, error: `provider는 ${LLM_PROVIDERS.join("|")}만 허용됩니다` };
  }
  const provider = p as LlmProvider;
  await resumeProvider(db, provider);
  try {
    await (deps.notify ?? notifyNoteRunner)(db, formatSignal({ kind: "resume", provider }));
  } catch (e) {
    console.error(`[jobs] resume:${provider} NOTIFY 실패(정지 칸은 이미 비었다)`, e);
  }
  return { ok: true, policy: await loadLlmPolicy(db) };
}
```

Create `src/app/api/jobs/resume/route.ts`:

```ts
/**
 * POST /api/jobs/resume { provider } — 공급자 수동 재개(실행 구조 리뉴얼 §6 · 구 /api/notes/policy {resume:true}의 후계).
 * 200 → 전역 정책(그 공급자의 정지 칸이 풀린 행) · 400 공급자 어휘 밖. 본체는 ./logic.ts.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { resumeProviderBody } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const r = await resumeProviderBody(db, body);
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json(r.policy);
}
```

```bash
npx vitest run --maxWorkers=4 tests/api/jobs-routes.test.ts tests/jobs/manual-request.test.ts   # 기대: 13 + 2 passed
grep -rnF -e '`run:${' -e '`resume:${' src/jobs/manual-request.ts src/app/api/jobs   # 기대: 출력 없음(신호 템플릿 리터럴 0 — formatSignal 한 벌, R42)
npx tsc --noEmit                                              # 기대: 출력 없음
```

(Step 0 가정 ①이 어긋났다면 — 예: 검증기가 `{ ok, value }`를 돌려준다 — `applyLlmPolicyBody`·`applyJobPolicyBody`의 `r.patch`/`r.error` 두 곳만 그 이름으로 맞춘다. 검증 어휘를 이 파일들에 다시 적지 않는다.)

커밋: `.superpowers/sdd/2026-09-23-job-runner/cm-task8-3.txt`(BOM 금지) 작성 후

```bash
git add src/jobs/manual-request.ts src/app/api/jobs/shared.ts src/app/api/jobs/state/route.ts src/app/api/jobs/policy/route.ts src/app/api/jobs/policy/logic.ts "src/app/api/jobs/[id]/policy/route.ts" "src/app/api/jobs/[id]/policy/logic.ts" "src/app/api/jobs/[id]/run/route.ts" src/app/api/jobs/resume/route.ts src/app/api/jobs/resume/logic.ts tests/jobs/manual-request.test.ts tests/api/jobs-routes.test.ts
git commit -F .superpowers/sdd/2026-09-23-job-runner/cm-task8-3.txt
```

메시지 본문:

```
feat(api): 수동 입구 requestJobRun + /api/jobs — state · policy · [id]/policy · [id]/run(202) · resume

수동 실행 입구를 src/jobs/manual-request.ts 한 벌로 세운다(R20): 표지(manual_requested_at) +
NOTIFY run:<id>(formatSignal 한 벌 · 실패는 삼킨다 — 표지를 30초 안전망이 집는다) + 받을 공급자가
없으면 providerPaused 경고(providerPausedFor — 데몬과 같은 routeProvider, 폴백이 받으면 경고 없음).
상태 GET은 표 로더 한 벌의 얇은 어댑터이고 ?job= 이력 필터는 구 값도 받는다. 쓰기는 오류 형상
{ error } + 400/404 — 잡이 아니면 404, 본문·모드 불일치는 Task 2 검증기의 400. 재개는 그 공급자의
칸만 내리고 resume:<provider>를 보낸다. 구 라우트 셋의 삭제는 Task 10.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

- [ ] **Step 8: 관련 스위트 · 전량 · tsc**

```bash
npx vitest run --maxWorkers=4 tests/jobs tests/api/jobs-routes.test.ts tests/ops/job-runs.test.ts tests/ops/status-data.test.ts tests/verify/run-verify.test.ts tests/notes/drain-notes.test.ts tests/api/curate-now.test.ts tests/api/notes-policy-run-now.test.ts tests/notes/stage-names.test.ts
# 기대: 전부 초록
npx vitest run --maxWorkers=4 2>&1 | tail -6
# 기대: Step 0의 N0 + 32(신규 summary 19 · view 16 · manual-request 2 · jobs-routes 13 · recentRuns 1 = 51, 옮겨 지운 summarizeRun 19) · 파일 F0 + 4 · 실패 0
grep -rn "failureStreakOf(\|backoffUntil(" src/jobs/view.ts src/jobs/summary.ts   # 기대: 출력 없음(백오프는 loadRunFacts 한 벌 — R39; 대소문자 구분이라 jobBackoffUntil은 안 걸린다)
grep -rn "export function jobLabel\b\|LEGACY_JOB_LABELS" src/jobs/summary.ts src/jobs/view.ts   # 기대: 출력 없음(라벨은 jobLabelOf 한 벌 — R27)
npx tsc --noEmit   # 기대: 출력 없음
git status --short # 기대: "?? .claude/" "?? output/" 둘뿐(커밋 3개로 작업 트리 깨끗)
git log --oneline -3
```

인계 메모(보고에 포함):
- **Task 4·5·7 계약(counters 어휘 — R36):** 요약 표는 러너 Produces의 키 표를 그대로 읽는다(결정 2 — 전부 숫자: curate `called` 0/1 · judge `skipped` 1 · s2 `filled` · authors `updated`·`failed` · 수확 `failed`·`errors`는 수). 표에 없는 키는 이력에 **안 보인다** — 러너가 새 키를 만들면 같은 커밋에서 `src/jobs/summary.ts` 표에 한 줄. 회차 행의 부분 실패 사유는 `summary.error`(→ "오류: …"), 버킷 행의 단위 실패 사유는 `lastError`(→ "마지막 실패: …"). 좌초 행은 `abortUnfinishedRuns`가 쓰는 `{reason}` 그대로.
- **Task 7 가정(R35·R37·R38):** 단위 시작 때 버킷 행을 열고(`finished_at` null) 끝날 때 닫는다 — 표의 `running`·이력 "진행 중"이 이 위에 선다. blocked 기록 summary = `{ blockedReason: "limit:<provider>", resetAt: ISO|null }` 고정 — `providers.<p>.estimated`는 그 공급자의 최신 활동 한도 기록의 `resetAt`이 정지 시각과 같을 때만 false. `todayLlmCalls(db, now)`·`isRoundJob`·`loadRunFacts`를 이 태스크가 import한다(오늘 호출·백오프를 데몬과 같은 함수로).
- **Task 9:** `loadJobsState(db, now)`·`loadRecentRunsByJob(db, jobId, 5)`·`toRunView`·`JobsStateView`·`JobRowView`·`RunView`·`cadenceOf`는 `src/jobs/view.ts`(서버 전용 — `"use client"`에서 import 금지, 클라는 `GET /api/jobs/state` JSON). 시각 칸은 전부 ISO 문자열이고(R17·R32 — 포맷 헬퍼 입구에서만 `new Date(iso)`) `policy.manualRequestedAt`만 Task 2 타입(Date)이 JSON에서 문자열이 된다. **진행 중 행은 `RunView.finishedAt === null`로 가른다**(R38 — status 칸은 미완 행에서 기본값·직전 집계). `next.backlog`가 없으면 "—"(R40 — 비싼 잡). 버킷 잡은 `backoff` 상태가 오지 않는다(R39). `daemon.lastTickAt`의 뜻은 "마지막 활동"(하트비트 아님). `providers.<p>.estimated`면 "재개 예정(추정)". [지금 실행] 응답(202)의 `providerPaused?: "claude"|"codex"`는 행 메시지의 정지 경고 재료다(요청은 받아졌다 — R42). 잡 id의 점(`verify.author`)은 URL 경로에 그대로 쓴다. 이력 행 라벨은 `RunView.label`(= `jobLabelOf` — R27; 화면이 다시 조회할 때도 `jobLabelOf`만).
- **Task 10:** 저자/기관 [갱신]·[재검증]은 `requestJobRun(tx, "verify.author"|"verify.institution")`, 상세 페이지 경고는 `providerPausedFor(db, jobId)`(둘 다 `src/jobs/manual-request.ts` — Task 10은 새 파일을 만들지 않는다, R20·R22·R33). 반환은 `{ queued: true; providerPaused?: "claude"|"codex" }`다(판정은 `!= null`). 러너 실행 중 판정은 `finished_at IS NULL ∧ job = "verify.<kind>"`(R38). `src/jobs/summary.ts`의 구 표는 `LEGACY_JOB_NAMES`로 펼쳐 트립와이어 금지어가 코드 토큰으로 없다(R41 — 주석도 "구 간격 표"·"구 회차 행"으로 적어 두었다). `src/ops/job-runs.ts` import 주석도 금지어 없이 적었다. 구 라우트 셋 삭제 시 `tests/api/curate-now.test.ts`·`notes-policy-*.test.ts`도 함께. `recordRun`은 weekly-steps 삭제 뒤 소비자 0이면 Task 10이 존폐를 정한다.


---

### Task 9: `/status/jobs` 화면 + /status 축소

**왜:** 스펙 §6 — 관리 화면을 한 페이지로 모은다. 구 /status는 한 화면에 여러 문제를 겹쳐 두었다.
- "노트 배치 정책" 카드: claude 모델·codex 모델·공용 effort를 한 줄에 다 펼쳤다. 그래서 codex를 골라도 claude 칸이 남았고, claude effort 어휘가 codex에 그대로 갔다(§1).
- "수동 실행" 버튼 8개: evolution의 400을 "완료"로 표시했다.
- 큐레이터 제안 카드.
- 이력 표: blocked·aborted를 "실패"로 적었다(§1).

이 태스크는 T8의 상태 로더·라우트 4종 위에 `/status/jobs`를 세운다(상단 띠 · 전역 정책 카드 · 잡 표 · 큐레이터 제안 · 이력 표). /status는 "잘 돌고 있나"(대기열·신선도·이력 요약)만 남기고 "잡 관리 →"로 넘긴다. 이력 상태는 5어휘(`STATUS_VOCAB`) 한 벌이라 두 화면이 같은 말을 쓴다.

**30초 새로고침 — 실제 코드 확인 결과:** 현행 /status(`src/app/status/page.tsx`)에는 **주기 새로고침이 없다.** `export const dynamic = "force-dynamic"` 서버 컴포넌트이고, 갱신은 클라 조작 뒤의 `router.refresh()`(run-controls.tsx:180 · curate-proposals.tsx:69 · note-policy.tsx:149)뿐이다.
- 그래서 "현행 방식 그대로"를 **서버 로더 한 벌 + `router.refresh()`**로 읽고, 그 위에 30초 주기만 얹는다(`auto-refresh.tsx` — 탭이 보일 때만).
- 클라가 `GET /api/jobs/state`를 fetch해 상태를 따로 갖지 않는 이유: 데이터 경로가 둘(서버 props + JSON)이 되고, JSON의 Date가 문자열로 와서 화면 타입이 갈라진다. `GET /api/jobs/state`는 외부·CLI 조회용으로 T8 그대로 남는다.
- `router.refresh()`는 클라 상태(편집 중인 정책 폼·펼친 행·이력 필터)를 보존한다(graph3-client.tsx:613 주석과 같은 성질).

**Files:**
- Create: `src/app/status/jobs/labels.ts` — 화면 어휘 **조립용** 순수 헬퍼(행 상태 5어휘 표·그룹 라벨·ⓘ 세 줄·정책 폼 패치 조립·`JOB_GRID` 등). 옛 잡 라벨 표·조회 함수, 톤 색 표는 두지 않는다 — 그것들은 `@/jobs/registry-meta`의 `LEGACY_JOB_LABELS`·`jobLabelOf`, `@/jobs/status-vocab`의 `TONE_COLOR` 한 벌뿐이다(R19·R27). 이력 행 타입도 두지 않는다 — T8 `RunView`(R18). 클라·서버 공용(값 import는 순수 모듈만)
- Create: `src/app/status/jobs/status-strip.tsx` — "use client": 데몬·공급자 배지(+[재개])·오늘 호출/일일 총량
- Create: `src/app/status/jobs/llm-policy-card.tsx` — "use client": 전역 정책 카드(`ProviderFields` 하위 컴포넌트 export)
- Create: `src/app/status/jobs/job-row.tsx` — "use client": 잡 1행(ⓘ·상태·스위치·[지금 실행]·`<details>` 펼침: 설명 전문·주기/상한·"다르게"(`OverrideFields` export)·최근 5)
- Create: `src/app/status/jobs/jobs-table.tsx` — 서버 컴포넌트(지시어 없음): 열 머리 5 + 그룹 2(LLM → 수확)
- Create: `src/app/status/jobs/history-table.tsx` — "use client": 최근 50 · 잡 필터 · 열 6(잡·시각·소요·상태·요약·공급자/모델)
- Create: `src/app/status/jobs/auto-refresh.tsx` — "use client": 30초 `router.refresh()`
- Create: `src/app/status/jobs/page.tsx` — 서버: T8 상태 로더·T2 `loadLlmPolicy`·`listProposals`·T8 `loadRecentRunsByJob`(잡마다 호출해 조립 — R23)를 직접 호출해 5절을 조립
- Move: `src/app/status/curate-proposals.tsx` → `src/app/status/jobs/curate-proposals.tsx`(`git mv` + [지금 큐레이션]을 `POST /api/jobs/curate/run`으로)
- Modify: `src/app/status/page.tsx`
  - import 블록(`:7-13`) · 머리 주석(`:19`)
  - `JOB_LABEL`(`:30-42`) 삭제 · `fmtDuration`(`:57-62`) 삭제
  - `runRow`(`:69-87`) · `loadStatusData` 분해(`:91`) · 대기열 hint(`:98-145`) · 머리말(`:149-157`)
  - 큐레이터 제안 절(`:187-206`) 삭제 · 수동 실행·노트 배치 정책 절(`:254-265`) 삭제
  - 이력 열 머리 폭(`:322`)·빈 문구(`:315`)
- Modify: `src/ops/status-data.ts` — `proposals`·`lastCurate` 필드 제거(`:14` import · `:20` import · `:119-126` 타입 · `:228-231` · `:253-254`). 소비처(/status 제안 카드)가 사라졌다
- Modify: `src/app/concepts/concept-list-body.tsx:21-23` — 제안 배지 목적지 `/status` → `/status/jobs`
- Test(Create):
  - `tests/home/jobs-labels.test.ts`
  - `tests/home/jobs-status-strip-render.test.tsx`
  - `tests/home/jobs-policy-card-render.test.tsx`
  - `tests/home/jobs-table-render.test.tsx`
  - `tests/home/jobs-history-render.test.tsx`
  - `tests/home/status-jobs-structure.test.ts`(클라 번들 규율·/status 축소·이사 트립와이어)
- Test(Modify):
  - `tests/home/curate-proposals-render.test.tsx:1-2,13`(import 경로·도크)
  - `tests/home/concept-list-render.test.tsx:39-41`(href)
  - `tests/ops/status-data.test.ts:9,351-366`(제안 케이스 삭제·import 정리)
- **무접촉(의도):**
  - `src/app/status/note-policy.tsx`·`run-controls.tsx`: 이 태스크 뒤 소비처 0 — 삭제는 T10. 파일이 남아 있으므로 `tests/home/note-policy-*.test.ts(x)`는 계속 초록.
  - `src/app/api/notes/curate-now`: 화면 호출 0 — 삭제는 T10.
  - `src/ops/schedule.ts`: `RUNNER_GUARD_DAYS`는 /status에서 소비만 뺀다 — 상수 정리는 T10.
  - `docs/ARCHITECTURE.md`: T11.
- Delete: 없음(이동 1건)

**Interfaces:**
- Consumes:
  - T1(`@/jobs/ids`, 순수): `JOB_IDS` · `isJobId` · `type JobId` · `type JobRunStatus`(5어휘) · `type LegacyJobName`. `@/db/schema`: `jobRuns`(+`status` partial · `unitCount` · `provider` · `model`).
  - T2:
    - `@/jobs/registry-meta`(순수): `JOB_META` · `JOB_ORDER` · `type JobGroup` · `type JobMode`. 잡 라벨 조회(`jobLabelOf`)·옛 잡 라벨 표(`LEGACY_JOB_LABELS`)는 T2 한 벌(R19·R27)이지만 이 태스크는 직접 소비하지 않는다 — 화면은 T8 `RunView.label`(toRunView가 이미 채운 값)을 그대로 쓴다.
    - `@/jobs/status-vocab`(순수): `STATUS_VOCAB` — `Record<JobRunStatus, {label; tone: StatusTone}>` · `TONE_COLOR: Record<StatusTone, string>`(R27 — 리포의 톤 색 표는 이 한 벌, `labels.ts` 자체 표는 폐기)
    - `@/jobs/policy`(서버 — page.tsx만): `loadLlmPolicy(db)` · `type LlmPolicy`
    - `CLAUDE_MODELS` · `CLAUDE_EFFORTS` · `CODEX_MODELS` · `CODEX_EFFORTS`(`@/notes/llm-provider` — T2가 신설·재수출한다, 서버 — page.tsx만 값으로 읽어 props로 내린다. A28 — Consumes 출처는 T2다).
  - T8:
    - `summarizeRun(job, summary, unitCount): string`(`@/jobs/summary`)
    - **상태 로더 `loadJobsState(db, now: Date): Promise<JobsStateView>` · `type JobsStateView` · `type JobRowView` · `type RunView`(`@/jobs/view`)** — 코디네이터 R18로 확정.
    - `JobsStateView` 형상(R32 — 시각은 전부 ISO 문자열, R17):
      ```ts
      {
        daemon: { alive: boolean; lastTickAt: string | null; lockHeld: boolean };
        providers: Record<"claude" | "codex", { pausedUntil: string | null; estimated: boolean }>;
        today: { calls: number; cap: number | null };
        jobs: JobRowView[];
        recent: RunView[];
      }
      ```
    - `JobRowView`(스켈레톤 그대로, R32 — `last.at`·`next.at`도 ISO 문자열):
      ```ts
      {
        id; label; group; mode;
        describe: { what; when; why };
        status: "idle" | "running" | "blocked" | "off" | "backoff";
        cadence: string;
        last: { at: string; summary: string; status: JobRunStatus } | null;
        next: { at?: string; backlog?: number };
        policy: EffectiveJobPolicy;
        overrides: boolean;
      }
      ```
    - `RunView`(R18 — 이력 행 타입 한 벌, 화면이 자체 타입을 두지 않는다):
      ```ts
      { id: string; job: JobId | LegacyJobName; label: string; startedAt: string; finishedAt: string | null;
        durationMs: number | null; status: JobRunStatus; summary: string; provider: string | null; model: string | null }
      ```
      시각은 ISO 문자열이다 — 클라는 `new Date(r.startedAt)`로 `fmtWhen`·`fmtAbs`에 넘긴다. 잡 라벨은 `r.label`을 그대로 쓴다(화면이 다시 풀지 않는다). `job`은 `string`이 아니다(R43) — 테스트 픽스처도 이 타입을 좁혀 쓴다.
    - `toRunView(row): RunView` · `loadRecentRunsByJob(db, jobId, limit = 5): Promise<RunView[]>`(`@/jobs/view`, R23) — job_runs 행 → `RunView` 변환과 잡별 최근 N회 로더는 이 한 벌이다. 이 태스크는 자체 변환·자체 맵 로더(`run-lines.ts`)를 두지 않는다 — `page.tsx`가 `JOB_IDS`마다 호출해 `Record<JobId, RunView[]>`로 조립한다.
  - T8 라우트:
    - `POST /api/jobs/policy` — 본문 = `LlmPolicyForm` 9필드 camelCase, 실패 4xx `{error}`
    - `POST /api/jobs/[id]/policy` — 본문 부분 패치 `{enabled?; perHour?; intervalDays?; provider?; model?; effort?}`(null = 기본값/전역 상속)
    - `POST /api/jobs/[id]/run` — 202(T8 `requestJobRun` 경유). **수동 실행의 유일한 입구**(R20): 잡 행 [지금 실행]과 큐레이터 카드 [지금 큐레이션](`/api/jobs/curate/run`)이 모두 이 라우트를 부른다
    - `POST /api/jobs/resume` — `{provider}`
    - 화면은 202 본문의 `providerPaused`(`"claude"|"codex"` — 있으면 그 공급자가 정지 상태)가 있을 때만 그것을 행 메시지에 덧붙이고, 그 외 응답 형상에는 의존하지 않는다(성공하면 이어서 `router.refresh()`만 한다 — R42·A27).
  - 기존:
    - `listProposals`·`type ProposalRow`(`@/curate/proposals`)
    - `fmtAbs`·`fmtWhen`(`@/app/format-time` — 도크가 "서버·클라 공용 순수 모듈")
    - `backLabel`(`@/app/nav-back`)
    - `loadStatusData`(`@/ops/status-data`)
- Produces:
  - `src/app/status/jobs/labels.ts`:
    - 상수: `JOBS_REFRESH_MS = 30_000` · `HISTORY_LIMIT = 50` · `RECENT_PER_JOB = 5` · `JOB_GRID` · `JOB_HEADERS`
    - 공급자: `type Provider` · `PROVIDERS` · `otherOf` · `type LlmOptions`
    - 상태: `ROW_STATUS_VIEW` · `GROUP_ORDER` · `GROUP_LABEL` · `describeLines(d)` — 잡 라벨(`jobLabelOf`)과 톤 색(`TONE_COLOR`)은 각각 `@/jobs/registry-meta`·`@/jobs/status-vocab`에서 import만 한다(R27 — 리포의 잡 라벨 함수·톤 색 표는 그 한 벌뿐, 이 파일은 자체 `type Tone`·`TONE_COLOR`·`runJobLabel`을 두지 않는다).
    - 이력(`RunView` 소비): `runStatusView(status, finishedAt: string|null)` · `fmtRunDuration(durationMs, finishedAt)` · `providerModelText(r)` · `groupRows(rows)` · `filterRuns(runs, job)` · `historyJobOptions(runs)` · `nextText(next, now)` · `providerState(p, now)`
    - 정책 폼: `type LlmPolicyForm` · `llmPatchOf(f)` · `providerField(f, p, field)` · `withProviderField(f, p, field, v)` · `type OverrideDraft` · `initialDraft(row)` · `rateOf(row)` · `jobPolicyPatchOf(meta, rate, draft)`
  - 컴포넌트: `StatusStrip`(default) · `LlmPolicyCard`(default)·`ProviderFields` · `JobRow`(default)·`OverrideFields` · `JobsTable`(default) · `HistoryTable`(default) · `AutoRefresh`(default) · `CurateProposals`(경로 이동)
  - 라우트 `/status/jobs`
  - **T10 인계:**
    1. `note-policy.tsx`·`run-controls.tsx`·`api/notes/curate-now`는 이 태스크 뒤 화면 소비처가 0이다 — 삭제만 하면 된다.
    2. 옛 잡 라벨은 `@/jobs/registry-meta`의 `LEGACY_JOB_LABELS`·`jobLabelOf` 한 벌(R19·R27)이라 T9 파일에는 `weekly`·`evolution`·`notes` 문자열이 없다. T10 트립와이어 허용 목록에 T9 파일을 넣을 필요가 없다.
    3. /status page.tsx의 `--stage` 안내문은 이 태스크가 이미 걷어냈다.

**코디네이터 판정 반영(R18~R20, R23, R27, R32, R42~R43):**
- R18: 이력 행 타입은 T8 `RunView` 한 벌이다(시각 ISO 문자열 · `label` · `durationMs` 포함). 초안의 자체 `RunLine`은 폐기했다. 로더는 `loadJobsState(db, now)`(`@/jobs/view`), `providers.<p>.estimated: boolean`은 필수 필드다.
- R19·R27: 옛 잡 라벨은 `@/jobs/registry-meta`의 `LEGACY_JOB_LABELS`·`jobLabelOf` 한 벌이다. 톤 색도 `@/jobs/status-vocab`의 `TONE_COLOR` 한 벌 — `labels.ts`는 둘 다 import만 하고(옛 초안의 `runJobLabel`·자체 `TONE_COLOR`는 폐기), 자체 표·함수를 두지 않는다.
- R20: 수동 실행 입구는 `POST /api/jobs/[id]/run`(T8 `requestJobRun` 경유) 하나다. [지금 실행]과 [지금 큐레이션]이 둘 다 이 라우트를 부른다.
- R23: job_runs 행 → `RunView` 변환·잡별 최근 N회 로더는 T8 `src/jobs/view.ts`의 `toRunView`·`loadRecentRunsByJob(db, jobId, limit=5)` 한 벌이다. 이 태스크는 `run-lines.ts`를 두지 않는다 — `page.tsx`가 `JOB_IDS`마다 그것을 호출해 맵으로 조립한다.
- R32: `JobsStateView`·`JobRowView`의 시각(`daemon.lastTickAt`·`providers.<p>.pausedUntil`·`last.at`·`next.at`)은 전부 ISO 문자열(R17)이다 — 소비 코드는 포맷 헬퍼 입구에서만 `new Date(iso)`로 바꾼다(Consumes 형상·코드 전부 string).
- R42: [지금 실행]·[지금 큐레이션] 202 본문의 `providerPaused`가 있으면 행 메시지에 정지 경고를 덧붙인다(A27). 모델·effort 선택지(`CLAUDE_MODELS` 등)의 Consumes 출처는 T2다(A28).
- R43: 테스트 픽스처의 `RunView.job` 타입은 `JobId | LegacyJobName`이다(`string` 금지).

---

- [ ] **Step 1: 실패 테스트 — 화면 어휘(labels)**

`tests/home/jobs-labels.test.ts`:

```ts
/**
 * /status/jobs 화면 어휘 한 벌(src/app/status/jobs/labels.ts) — 순수 헬퍼 전수.
 *
 * 왜 여기서 못박나: 잡 표·이력 표·상단 띠·/status 이력 요약이 이 파일 하나로 같은 말을 한다. 구 /status가
 * blocked(한도)·aborted(좌초)를 "실패"로 적던 것(스펙 §1)은 라벨이 화면마다 따로 있던 결과였다 — 그
 * 회귀를 여기서 막는다(partial·blocked·aborted의 라벨은 failed의 라벨과 달라야 한다).
 */
import { describe, it, expect } from "vitest";
import {
  JOBS_REFRESH_MS, HISTORY_LIMIT, RECENT_PER_JOB, ROW_STATUS_VIEW, GROUP_ORDER, GROUP_LABEL,
  describeLines, runStatusView, fmtRunDuration, providerModelText, groupRows, filterRuns,
  historyJobOptions, nextText, providerState, llmPatchOf, providerField, withProviderField, jobPolicyPatchOf,
  otherOf, type LlmPolicyForm,
} from "@/app/status/jobs/labels";
import { JOB_META, JOB_ORDER } from "@/jobs/registry-meta";
import { STATUS_VOCAB, TONE_COLOR } from "@/jobs/status-vocab";
import { JOB_STATUSES, type JobId, type LegacyJobName } from "@/jobs/ids";
import type { RunView } from "@/jobs/view";

const NOW = Date.parse("2026-09-23T12:00:00Z");
const line = (id: string, job: JobId | LegacyJobName, over: Partial<RunView> = {}): RunView => ({
  id, job, label: `라벨-${job}`, startedAt: "2026-09-23T10:00:00.000Z", finishedAt: "2026-09-23T10:01:00.000Z",
  durationMs: 60_000, status: "ok", summary: `요약-${id}`, provider: null, model: null, ...over,
});

describe("상수", () => {
  it("새로고침 30초 · 이력 50 · 잡별 최근 5(스펙 §5·§6)", () => {
    expect(JOBS_REFRESH_MS).toBe(30_000);
    expect(HISTORY_LIMIT).toBe(50);
    expect(RECENT_PER_JOB).toBe(5);
  });
  it("행 상태 어휘 5종 — 대기·진행 중·막힘·꺼짐·백오프(스펙 §6-3)", () => {
    expect(Object.keys(ROW_STATUS_VIEW)).toEqual(["idle", "running", "blocked", "off", "backoff"]);
    expect(Object.values(ROW_STATUS_VIEW).map((v) => v.label)).toEqual(["대기", "진행 중", "막힘", "꺼짐", "백오프"]);
  });
  it("막힘(한도)은 오류 색이 아니다 — blocked ≠ failed", () => {
    expect(ROW_STATUS_VIEW.blocked.color).not.toBe("var(--err)");
  });
  it("그룹 2 — LLM → 수확 순", () => {
    expect(GROUP_ORDER).toEqual(["llm", "harvest"]);
    expect(GROUP_LABEL).toEqual({ llm: "LLM 잡", harvest: "수확 잡" });
  });
});

describe("describeLines(ⓘ 세 줄 — J6)", () => {
  it("무엇·언제·왜 순서의 세 줄", () => {
    expect(describeLines({ what: "A", when: "B", why: "C" })).toEqual(["무엇 — A", "언제 — B", "왜 — C"]);
  });
  it("레지스트리 전 잡이 비지 않은 세 줄을 낸다", () => {
    for (const id of JOB_ORDER) {
      const lines = describeLines(JOB_META[id].describe);
      expect(lines).toHaveLength(3);
      for (const l of lines) expect(l.split(" — ")[1]?.trim().length ?? 0).toBeGreaterThan(0);
    }
  });
});

describe("runStatusView — 5어휘 + 진행 중", () => {
  it("finishedAt이 없으면 '진행 중'(status 기본값 ok에 속지 않는다)", () => {
    expect(runStatusView("ok", null).label).toBe("진행 중");
  });
  it("끝난 회차는 STATUS_VOCAB 라벨·톤 색 그대로", () => {
    for (const s of JOB_STATUSES) {
      const v = runStatusView(s, "2026-09-23T10:00:00.000Z");
      expect(v.label).toBe(STATUS_VOCAB[s].label);
      expect(v.color).toBe(TONE_COLOR[STATUS_VOCAB[s].tone]);
    }
  });
  it("partial·blocked·aborted는 '실패'로 읽히지 않는다(§1 회귀)", () => {
    const failed = STATUS_VOCAB.failed.label;
    for (const s of ["partial", "blocked", "aborted"] as const) expect(STATUS_VOCAB[s].label).not.toBe(failed);
  });
});

describe("시간·텍스트 헬퍼", () => {
  it("fmtRunDuration(RunView.durationMs) — 진행 중 / 초 / 분 초", () => {
    const done = "2026-09-23T10:02:05.000Z";
    expect(fmtRunDuration(null, null)).toBe("진행 중");
    expect(fmtRunDuration(45_000, done)).toBe("45초");
    expect(fmtRunDuration(125_000, done)).toBe("2분 5초");
    expect(fmtRunDuration(null, done)).toBe("—"); // 끝났는데 소요를 모르면 지어내지 않는다
  });
  it("providerModelText — 실제 답한 공급자·모델", () => {
    expect(providerModelText({ provider: "codex", model: "gpt-5.5" })).toBe("codex · gpt-5.5");
    expect(providerModelText({ provider: "ollama", model: null })).toBe("ollama");
    expect(providerModelText({ provider: null, model: null })).toBe("—");
  });
  it("nextText — 백로그가 우선, 없으면 예정 시각, 둘 다 없으면 —(next.at은 ISO 문자열 — R32)", () => {
    expect(nextText({ backlog: 12, at: "2026-09-24T00:00:00Z" }, NOW)).toBe("백로그 12");
    expect(nextText({ at: "2026-09-23T15:30:00Z" }, NOW)).toBe("09-23 15:30 예정");
    expect(nextText({ at: "2026-09-23T11:00:00Z" }, NOW)).toBe("지금 가능");
    expect(nextText({ backlog: 0 }, NOW)).toBe("—");
    expect(nextText({}, NOW)).toBe("—");
  });
  it("providerState — until이 미래면 막힘+재개 예정(estimated면 '(추정)'), 과거·null이면 정상(pausedUntil은 ISO 문자열 — R32)", () => {
    const p = providerState({ pausedUntil: "2026-09-23T15:30:00Z", estimated: false }, NOW);
    expect(p.paused).toBe(true);
    expect(p.label).toBe("막힘 · 재개 예정 09-23 15:30");
    expect(providerState({ pausedUntil: "2026-09-23T15:30:00Z", estimated: true }, NOW).label)
      .toBe("막힘 · 재개 예정(추정) 09-23 15:30");
    expect(providerState({ pausedUntil: "2026-09-23T11:00:00Z", estimated: false }, NOW).paused).toBe(false);
    expect(providerState({ pausedUntil: null, estimated: false }, NOW)).toMatchObject({ paused: false, label: "정상" });
  });
});

describe("groupRows · filterRuns · historyJobOptions", () => {
  it("입력 순서와 무관하게 그룹(LLM → 수확) 안에서 JOB_ORDER 순", () => {
    const rows = [...JOB_ORDER].reverse().map((id) => ({ id, group: JOB_META[id].group }));
    const groups = groupRows(rows);
    expect(groups.map((g) => g.group)).toEqual(["llm", "harvest"]);
    const expected = GROUP_ORDER.flatMap((g) => JOB_ORDER.filter((id) => JOB_META[id].group === g));
    expect(groups.flatMap((g) => g.rows.map((r) => r.id))).toEqual(expected);
  });
  it("빈 그룹은 내지 않는다", () => {
    expect(groupRows([{ id: "note" as JobId, group: "llm" as const }]).map((g) => g.group)).toEqual(["llm"]);
  });
  it("filterRuns — ''는 전체, 아니면 그 잡만", () => {
    const runs = [line("1", "note"), line("2", "cwc"), line("3", "note")];
    expect(filterRuns(runs, "").map((r) => r.id)).toEqual(["1", "2", "3"]);
    expect(filterRuns(runs, "note").map((r) => r.id)).toEqual(["1", "3"]);
  });
  it("historyJobOptions — 현행 잡 전부(JOB_ORDER) + 이력에 있는 구 이름만 뒤에(라벨은 RunView.label 그대로)", () => {
    const opts = historyJobOptions([line("1", "weekly"), line("2", "note"), line("3", "weekly")]);
    expect(opts.slice(0, JOB_ORDER.length).map((o) => o.value)).toEqual([...JOB_ORDER]);
    expect(opts.slice(JOB_ORDER.length)).toEqual([{ value: "weekly", label: "라벨-weekly" }]);
  });
});

describe("정책 폼 패치", () => {
  const form: LlmPolicyForm = {
    provider: "claude", fallback: true, claudeModel: "opus", claudeEffort: "high", codexModel: null, codexEffort: null,
    windowStartHour: 1, windowEndHour: 7, dailyCap: null,
  };
  it("llmPatchOf — 9필드만(LlmPolicy 행의 id·paused·updatedAt을 흘리지 않는다)", () => {
    const withExtra = { ...form, id: "default", pausedClaudeUntil: new Date(), updatedAt: new Date() };
    expect(Object.keys(llmPatchOf(withExtra)).sort()).toEqual(
      ["claudeEffort", "claudeModel", "codexEffort", "codexModel", "dailyCap", "fallback", "provider", "windowEndHour", "windowStartHour"],
    );
  });
  it("providerField·withProviderField — 공급자별 칸을 가른다", () => {
    expect(providerField(form, "claude", "model")).toBe("opus");
    expect(providerField(form, "codex", "effort")).toBeNull();
    const next = withProviderField(form, "codex", "model", "gpt-5.5");
    expect(next.codexModel).toBe("gpt-5.5");
    expect(next.claudeModel).toBe("opus");
    expect(otherOf("claude")).toBe("codex");
  });
  it("jobPolicyPatchOf — 주기 잡은 intervalDays, 나머지는 perHour", () => {
    const off = { on: false, provider: "claude" as const, model: null, effort: null };
    expect(jobPolicyPatchOf({ mode: "periodic", usesProvider: false }, 14, off)).toEqual({ intervalDays: 14 });
    expect(jobPolicyPatchOf({ mode: "batch", usesProvider: false }, 60, off)).toEqual({ perHour: 60 });
  });
  it("jobPolicyPatchOf — '다르게' 끄면 덮어쓰기 셋을 null(전역 상속)로, 켜면 그 값으로", () => {
    const off = { on: false, provider: "codex" as const, model: "gpt-5.5", effort: "low" };
    expect(jobPolicyPatchOf({ mode: "batch", usesProvider: true }, 5, off))
      .toEqual({ perHour: 5, provider: null, model: null, effort: null });
    expect(jobPolicyPatchOf({ mode: "immediate", usesProvider: true }, null, { ...off, on: true }))
      .toEqual({ perHour: null, provider: "codex", model: "gpt-5.5", effort: "low" });
  });
});
```

- [ ] **Step 2: 실행 — 실패 확인**

Run: `npx vitest run tests/home/jobs-labels.test.ts`
Expected: FAIL — `Failed to resolve import "@/app/status/jobs/labels" from "tests/home/jobs-labels.test.ts". Does the file exist?`

- [ ] **Step 3: 최소 구현 — `labels.ts`**

`src/app/status/jobs/labels.ts`:

```ts
/**
 * /status/jobs 화면 어휘·순수 헬퍼 한 벌(실행 구조 리뉴얼 §5·§6 · T9).
 *
 * 왜 한 파일인가: 잡 표·이력 표·상단 띠와 /status 이력 요약이 **같은 상태를 같은 말**로 불러야 한다
 * (entity-labels.ts·format-time.ts와 같은 판단 — 라벨이 두 벌이면 같은 회차가 화면마다 다르게 읽힌다.
 * 구 /status가 blocked·aborted를 "실패"로 적던 것(스펙 §1)이 바로 그 두 벌의 결과였다).
 *
 * 이 파일은 **조립만** 한다(R18·R19·R27): 잡 라벨 조회 함수·옛 잡 라벨 표는 두지 않는다 — 그 표
 * (LEGACY_JOB_LABELS)와 조회 함수(jobLabelOf)는 @/jobs/registry-meta 한 벌이고, 화면은 T8 RunView.label
 * (toRunView가 이미 채운 값)을 그대로 쓴다(옛 초안의 runJobLabel은 폐기). 톤 색도 @/jobs/status-vocab의
 * TONE_COLOR 한 벌을 import만 한다(자체 표 폐기). 이력 행 타입은 T8 RunView 한 벌 — 여기도 사본을 두지 않는다.
 *
 * 클라 번들 규율(§6 끝): 클라 컴포넌트가 이 파일을 import하므로 **값 import는 순수 모듈**
 * (registry-meta·status-vocab·ids·format-time)뿐이다. 서버 모듈(@/jobs/view)은 `import type`만 —
 * 번들에서 지워진다. tests/home/status-jobs-structure.test.ts가 이 규율을 지킨다.
 *
 * 서버 컴포넌트(jobs-table·/status page)도 여기서 값을 가져간다 — "use client" 파일의 비컴포넌트 export는
 * 서버에서 클라 참조로 바뀌어 값으로 못 쓰므로, 공용 상수(JOB_GRID 등)는 반드시 이 중립 모듈에 둔다.
 */
import { JOB_META, JOB_ORDER, type JobGroup, type JobMode } from "@/jobs/registry-meta";
import { STATUS_VOCAB, TONE_COLOR } from "@/jobs/status-vocab";
import { isJobId, type JobId, type JobRunStatus } from "@/jobs/ids";
import { fmtAbs } from "@/app/format-time";
import type { JobRowView } from "@/jobs/view";

/** 화면 새로 고침 주기 — 현행 /status처럼 서버 컴포넌트를 router.refresh()로 다시 읽는다(auto-refresh.tsx). */
export const JOBS_REFRESH_MS = 30_000;
/** 이력 표 행 수(스펙 §5 "최근 50"). */
export const HISTORY_LIMIT = 50;
/** 잡 행 펼침의 최근 회차 수(스펙 §6-3 "최근 5회차"). */
export const RECENT_PER_JOB = 5;

/** 잡 표 격자 — 열 5(잡·상태·주기/상한·마지막·다음) + 행 끝 조작 칸. 머리와 행이 같은 값을 써야 칸이 맞는다. */
export const JOB_GRID = "minmax(150px, 1.3fr) 64px 88px minmax(170px, 2fr) 104px 184px";
export const JOB_HEADERS = ["잡", "상태", "주기/상한", "마지막", "다음"] as const;

export type Provider = "claude" | "codex";
export const PROVIDERS: readonly Provider[] = ["claude", "codex"];
export function otherOf(p: Provider): Provider {
  return p === "claude" ? "codex" : "claude";
}

/** 모델·effort 선택지. 값은 서버(page.tsx)가 @/notes/llm-provider의 허용 어휘 한 벌에서 만들어 props로 내린다.
 *  클라가 그 모듈을 직접 import하면 drizzle(@/db/schema)이 번들에 실린다 — 구 note-policy.tsx가 옵션을
 *  손으로 적고 집합 비교 테스트로 묶어야 했던 이유다. props로 받으면 사본 자체가 없다. */
export type LlmOptions = Record<Provider, { models: readonly string[]; efforts: readonly string[] }>;

/** 잡 행의 현재 상태(스펙 §6-3 "대기·진행 중·막힘·꺼짐·백오프"). 회차 결과(STATUS_VOCAB)와 다른 축이다 —
 *  "지금 무엇을 하고 있나". 막힘은 한도(고장 아님)라 오류색을 쓰지 않는다(blocked ≠ failed). */
export const ROW_STATUS_VIEW: Record<JobRowView["status"], { label: string; color: string }> = {
  idle: { label: "대기", color: "var(--muted)" },
  running: { label: "진행 중", color: "var(--accent-teal)" },
  blocked: { label: "막힘", color: "var(--accent-gold)" },
  off: { label: "꺼짐", color: "var(--muted)" },
  backoff: { label: "백오프", color: "var(--warn-soft)" },
};

export const GROUP_ORDER: readonly JobGroup[] = ["llm", "harvest"];
export const GROUP_LABEL: Record<JobGroup, string> = { llm: "LLM 잡", harvest: "수확 잡" };

/** ⓘ 호버 세 줄(J6) — 무엇·언제·왜. title 속성에 "\n"으로 이어 붙이면 브라우저 툴팁이 세 줄로 선다. */
export function describeLines(d: { what: string; when: string; why: string }): [string, string, string] {
  return [`무엇 — ${d.what}`, `언제 — ${d.when}`, `왜 — ${d.why}`];
}

/** 회차 상태 → 라벨·색. 진행 중 행은 status가 기본값(ok)이라 finishedAt null로 먼저 가른다.
 *  finishedAt은 RunView의 ISO 문자열 그대로(null 여부만 본다). */
export function runStatusView(status: JobRunStatus, finishedAt: string | null): { label: string; color: string } {
  if (finishedAt == null) return { label: "진행 중", color: "var(--accent-gold)" };
  const v = STATUS_VOCAB[status];
  return { label: v.label, color: TONE_COLOR[v.tone] };
}

/** 소요 — RunView.durationMs를 사람 말로(구 /status page.tsx fmtDuration의 표기를 이었다 — 두 화면이 한 벌).
 *  미완(finishedAt null)은 "진행 중", 끝났는데 소요를 모르면 "—"(지어내지 않는다). */
export function fmtRunDuration(durationMs: number | null, finishedAt: string | null): string {
  if (finishedAt == null) return "진행 중";
  if (durationMs == null) return "—";
  const s = Math.round(durationMs / 1000);
  if (s < 60) return `${s}초`;
  return `${Math.floor(s / 60)}분 ${s % 60}초`;
}

export function providerModelText(r: { provider: string | null; model: string | null }): string {
  if (!r.provider) return "—";
  return r.model ? `${r.provider} · ${r.model}` : r.provider;
}

/** 잡 행을 그룹(LLM → 수확)으로 나누고 그룹 안은 JOB_ORDER 순. 입력 순서를 믿지 않는다(로더가 바뀌어도 화면 순서 고정). */
export function groupRows<T extends { id: JobId; group: JobGroup }>(
  rows: readonly T[],
): { group: JobGroup; label: string; rows: T[] }[] {
  const rank = (id: JobId) => {
    const i = JOB_ORDER.indexOf(id);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  return GROUP_ORDER
    .map((group) => ({
      group,
      label: GROUP_LABEL[group],
      rows: rows.filter((r) => r.group === group).sort((a, b) => rank(a.id) - rank(b.id)),
    }))
    .filter((g) => g.rows.length > 0);
}

/** 이력 잡 필터 — ""는 전체. */
export function filterRuns<T extends { job: string }>(runs: readonly T[], job: string): T[] {
  return job === "" ? [...runs] : runs.filter((r) => r.job === job);
}

/** 이력 필터 선택지 — 현행 잡 전부(JOB_ORDER) + 이력에 실제로 있는 구 이름만(라벨은 RunView.label 그대로). */
export function historyJobOptions(runs: readonly { job: string; label: string }[]): { value: string; label: string }[] {
  const legacy = new Map<string, string>();
  for (const r of runs) if (!isJobId(r.job) && !legacy.has(r.job)) legacy.set(r.job, r.label);
  return [
    ...JOB_ORDER.map((id) => ({ value: id as string, label: JOB_META[id].label })),
    ...[...legacy].map(([value, label]) => ({ value, label })),
  ];
}

/** "다음" 칸 — 백로그가 있으면 그 수(즉시·배치 잡), 없으면 예정 시각(주기 잡·백오프), 둘 다 없으면 —.
 *  next.at은 R17·R32대로 ISO 문자열이다 — 여기서만 Date로 바꿔 비교·포맷한다. */
export function nextText(next: JobRowView["next"], now: number): string {
  if (next.backlog != null && next.backlog > 0) return `백로그 ${next.backlog}`;
  if (next.at) {
    const at = new Date(next.at);
    return at.getTime() <= now ? "지금 가능" : `${fmtAbs(at)} 예정`;
  }
  return "—";
}

/** 공급자 배지(스펙 §6-1). until null = 정지 아님(R2). reset_at을 못 읽은 정지는 until = 지금+1h(추정) —
 *  JobsStateView.providers.<p>.estimated(R18)가 참이면 "(추정)"을 붙인다. pausedUntil은 R17·R32대로 ISO
 *  문자열이다 — 여기서만 Date로 바꿔 비교·포맷한다. */
export function providerState(
  p: { pausedUntil: string | null; estimated: boolean },
  now: number,
): { paused: boolean; label: string; color: string } {
  if (p.pausedUntil) {
    const until = new Date(p.pausedUntil);
    if (until.getTime() > now) {
      return {
        paused: true,
        label: `막힘 · 재개 예정${p.estimated ? "(추정)" : ""} ${fmtAbs(until)}`,
        color: "var(--accent-gold)",
      };
    }
  }
  return { paused: false, label: "정상", color: "var(--ok)" };
}

/** 전역 정책 카드 폼 = llm_policy의 편집 가능한 9칸(스펙 §4). paused_*·updated_at은 폼이 아니다. */
export type LlmPolicyForm = {
  provider: Provider;
  fallback: boolean;
  claudeModel: string | null;
  claudeEffort: string | null;
  codexModel: string | null;
  codexEffort: string | null;
  windowStartHour: number;
  windowEndHour: number;
  dailyCap: number | null;
};

/** 저장 본문 — 9칸을 **이름으로 나열**한다. LlmPolicy 행 전체를 넘겨받아도 id·paused·updatedAt이 새지 않는다. */
export function llmPatchOf(f: LlmPolicyForm): LlmPolicyForm {
  return {
    provider: f.provider,
    fallback: f.fallback,
    claudeModel: f.claudeModel,
    claudeEffort: f.claudeEffort,
    codexModel: f.codexModel,
    codexEffort: f.codexEffort,
    windowStartHour: f.windowStartHour,
    windowEndHour: f.windowEndHour,
    dailyCap: f.dailyCap,
  };
}

/** 공급자별 칸 읽기 — claude_model/effort · codex_model/effort가 따로다(구 공용 effort 폐지 — §1). */
export function providerField(f: LlmPolicyForm, p: Provider, field: "model" | "effort"): string | null {
  if (p === "claude") return field === "model" ? f.claudeModel : f.claudeEffort;
  return field === "model" ? f.codexModel : f.codexEffort;
}

export function withProviderField(
  f: LlmPolicyForm, p: Provider, field: "model" | "effort", v: string | null,
): LlmPolicyForm {
  if (p === "claude") return field === "model" ? { ...f, claudeModel: v } : { ...f, claudeEffort: v };
  return field === "model" ? { ...f, codexModel: v } : { ...f, codexEffort: v };
}

/** 잡별 "다르게"(J3 덮어쓰기) 초안 — 공급자·모델·effort 세 칸을 한 묶음으로 켜고 끈다. */
export type OverrideDraft = { on: boolean; provider: Provider; model: string | null; effort: string | null };

/** 초안 시작값 = 유효 정책(덮어쓰기가 없으면 전역에서 상속된 값) — "다르게"를 켜는 순간 지금 값에서 출발한다. */
export function initialDraft(row: JobRowView): OverrideDraft {
  return { on: row.overrides, provider: row.policy.provider, model: row.policy.model, effort: row.policy.effort };
}

/** 주기 잡은 intervalDays, 나머지는 perHour — 잡 행 펼침의 숫자 칸 하나가 모드별로 뜻을 바꾼다. */
export function rateOf(row: JobRowView): number | null {
  return row.mode === "periodic" ? row.policy.intervalDays : row.policy.perHour;
}

/** POST /api/jobs/[id]/policy 본문. rate null = 레지스트리 기본값으로. usesProvider가 아닌 잡(판정·수확)은
 *  덮어쓰기 칸을 아예 보내지 않는다. "다르게"를 끄면 세 칸을 null(= 전역 상속)로 보낸다. */
export function jobPolicyPatchOf(
  meta: { mode: JobMode; usesProvider: boolean },
  rate: number | null,
  draft: OverrideDraft,
): Record<string, unknown> {
  const base: Record<string, unknown> = meta.mode === "periodic" ? { intervalDays: rate } : { perHour: rate };
  if (!meta.usesProvider) return base;
  return draft.on
    ? { ...base, provider: draft.provider, model: draft.model, effort: draft.effort }
    : { ...base, provider: null, model: null, effort: null };
}
```

- [ ] **Step 4: 실행 — 통과 확인**

Run: `npx vitest run tests/home/jobs-labels.test.ts`
Expected: PASS.

- [ ] **Step 5: 커밋**

```bash
cd /c/Claude/Ah
git add src/app/status/jobs/labels.ts tests/home/jobs-labels.test.ts
cat > .git/T9_MSG <<'EOF'
feat(status/jobs): 화면 어휘 한 벌(labels)

- labels.ts: 행 상태 5어휘(대기·진행 중·막힘·꺼짐·백오프) · 회차 상태는 STATUS_VOCAB 톤 색(TONE_COLOR —
  T2 한 벌, 자체 표 없음) · ⓘ 세 줄 · 정책 폼/잡 패치 조립 — 잡 표·이력 표·/status가 같은 말을 쓴다
  (구 /status가 blocked·aborted를 "실패"로 적던 두 벌 라벨 회귀 방지 — 스펙 §1).
  잡 라벨 조회 함수는 두지 않는다(R27) — 화면은 T8 RunView.label(toRunView가 이미 채운 값)을 그대로 쓴다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .git/T9_MSG
```

---

- [ ] **Step 6: 실패 테스트 — 상단 띠·전역 정책 카드**

`tests/home/jobs-status-strip-render.test.tsx`:

```tsx
/**
 * /status/jobs 상단 띠(스펙 §6-1) 정적 렌더 — 데몬(가동·마지막 틱·잠금) · 공급자 배지(정상/막힘·재개 예정 +
 * [재개]) · 오늘 호출/일일 총량. useRouter를 쓰므로 AppRouterContext 스텁(curate-proposals-render 관례).
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import StatusStrip from "@/app/status/jobs/status-strip";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const NOW = Date.parse("2026-09-23T12:00:00Z");
type Props = React.ComponentProps<typeof StatusStrip>;
const base: Props = {
  daemon: { alive: true, lastTickAt: new Date(NOW - 5 * 60_000).toISOString(), lockHeld: true },
  providers: { claude: { pausedUntil: null, estimated: false }, codex: { pausedUntil: null, estimated: false } },
  today: { calls: 12, cap: 40 },
  now: NOW,
};
const render = (over: Partial<Props> = {}) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <StatusStrip {...base} {...over} />
    </AppRouterContext.Provider>,
  );
const segment = (html: string, provider: string) => {
  const i = html.indexOf(`data-provider="${provider}"`);
  const j = html.indexOf("data-provider=", i + 1);
  return html.slice(i, j < 0 ? undefined : j);
};

describe("StatusStrip", () => {
  it("데몬 가동 · 마지막 틱 상대 시각 · 잠금 보유", () => {
    const html = render();
    expect(html).toContain("데몬 가동");
    expect(html).toContain("마지막 틱 5분 전");
    expect(html).toContain("잠금 보유");
  });

  it("데몬이 죽었으면 '멈춤'을 오류색으로, 틱 기록이 없으면 그렇게 말한다", () => {
    const html = render({ daemon: { alive: false, lastTickAt: null, lockHeld: false } });
    expect(html).toContain("데몬 멈춤");
    expect(html).toContain("var(--err)");
    expect(html).toContain("기록 없음");
    expect(html).toContain("잠금 없음");
  });

  it("정지된 공급자만 막힘 + 재개 예정 + [재개] — 다른 공급자는 정상, [재개] 없음", () => {
    const html = render({
      providers: {
        claude: { pausedUntil: "2026-09-23T15:30:00Z", estimated: true },
        codex: { pausedUntil: null, estimated: false },
      },
    });
    const claude = segment(html, "claude");
    expect(claude).toContain("막힘 · 재개 예정(추정) 09-23 15:30");
    expect(claude).toContain(">재개<");
    const codex = segment(html, "codex");
    expect(codex).toContain("정상");
    expect(codex).not.toContain(">재개<");
    expect(html.match(/>재개</g) ?? []).toHaveLength(1);
  });

  it("오늘 호출 / 일일 총량 — 총량이 없으면 '없음'", () => {
    expect(render()).toContain("오늘 호출 12 / 총량 40");
    expect(render({ today: { calls: 3, cap: null } })).toContain("오늘 호출 3 · 일일 총량 없음");
  });
});
```

`tests/home/jobs-policy-card-render.test.tsx`:

```tsx
/**
 * /status/jobs 전역 LLM 정책 카드(스펙 §4 llm_policy · §6-2 · J3) 정적 렌더.
 * 계약: ① 고른 공급자의 모델·effort 칸만 펼친다(다른 쪽은 DOM에 없다) ② 폴백을 켜면 보조 공급자 칸이
 * "폴백용"으로 따라 선다 ③ 선택지는 props(서버가 llm-provider 어휘에서 만든다)에서만 온다
 * ④ 조용한 시간(창)·일일 총량·[저장]이 한 카드에 있다.
 * 폼 상태는 useState(initial)라 정적 렌더가 initial 그대로를 보여 준다(클릭 없이 분기를 본다).
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import LlmPolicyCard, { ProviderFields } from "@/app/status/jobs/llm-policy-card";
import type { LlmOptions, LlmPolicyForm } from "@/app/status/jobs/labels";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const OPTIONS: LlmOptions = {
  claude: { models: ["sonnet", "opus"], efforts: ["low", "high", "max"] },
  codex: { models: ["gpt-6-astra", "gpt-5.5"], efforts: ["low", "xhigh"] },
};
const FORM: LlmPolicyForm = {
  provider: "claude", fallback: false, claudeModel: "opus", claudeEffort: null, codexModel: null, codexEffort: null,
  windowStartHour: 1, windowEndHour: 7, dailyCap: null,
};
const render = (over: Partial<LlmPolicyForm> = {}) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <LlmPolicyCard initial={{ ...FORM, ...over }} options={OPTIONS} />
    </AppRouterContext.Provider>,
  );

describe("LlmPolicyCard — 공급자별 칸 접힘", () => {
  it("claude·폴백 끔 → claude 칸만(codex 칸·'폴백용' 없음)", () => {
    const html = render();
    expect(html).toContain('data-provider="claude" data-role="primary"');
    expect(html).toContain('name="claude-model"');
    expect(html).not.toContain('data-provider="codex"');
    expect(html).not.toContain('name="codex-model"');
    expect(html).not.toContain("폴백용");
  });

  it("폴백 켬 → 보조(codex) 칸이 '폴백용'으로 펼친다", () => {
    const html = render({ fallback: true });
    expect(html).toContain('data-provider="claude" data-role="primary"');
    expect(html).toContain('data-provider="codex" data-role="fallback"');
    expect(html).toContain("codex — 폴백용");
  });

  it("codex 주 공급자 → codex가 주, 폴백이면 claude가 '폴백용'", () => {
    const html = render({ provider: "codex", fallback: true });
    expect(html).toContain('data-provider="codex" data-role="primary"');
    expect(html).toContain('data-provider="claude" data-role="fallback"');
    expect(html).toContain("claude — 폴백용");
    expect(render({ provider: "codex" })).not.toContain('data-provider="claude"');
  });

  it("저장된 값이 선택돼 있고, 선택지는 props 그대로 + '기본(CLI)'", () => {
    const html = render();
    expect(html).toContain('<option value="opus" selected="">opus</option>');
    expect(html).toContain('<option value="max">max</option>');
    expect(html).toContain('<option value="" selected="">기본(CLI)</option>'); // claudeEffort null
  });

  it("조용한 시간(창)·일일 총량(비면 '없음')·[저장]", () => {
    const html = render();
    expect(html).toContain("조용한 시간");
    expect(html).toContain('name="window-start"');
    expect(html).toContain('name="window-end"');
    expect(html).toMatch(/name="daily-cap"[^>]*placeholder="없음"/);
    expect(html).toContain(">저장<");
  });
});

describe("ProviderFields", () => {
  it("폴백 역할이면 legend에 '폴백용'", () => {
    const html = renderToStaticMarkup(
      <ProviderFields provider="codex" role="fallback" model="gpt-5.5" effort={null} options={OPTIONS} onChange={() => {}} />,
    );
    expect(html).toContain("codex — 폴백용");
    expect(html).toContain('<option value="gpt-5.5" selected="">gpt-5.5</option>');
  });
});
```

- [ ] **Step 7: 실행 — 실패 확인**

Run: `npx vitest run tests/home/jobs-status-strip-render.test.tsx tests/home/jobs-policy-card-render.test.tsx`
Expected: FAIL — `Failed to resolve import "@/app/status/jobs/status-strip"` / `"@/app/status/jobs/llm-policy-card"`.

- [ ] **Step 8: 최소 구현 — `status-strip.tsx`**

`src/app/status/jobs/status-strip.tsx`:

```tsx
"use client";

/**
 * /status/jobs 상단 띠(스펙 §6-1) — "지금 돌고 있나"를 한 줄에: 데몬(가동·마지막 틱·잠금) · 공급자 배지 ·
 * 오늘 호출/일일 총량.
 *
 * 공급자 배지가 [재개]를 같은 자리에 두는 이유는 구 note-policy.tsx PausedNotice와 같다: "고장이 아니라
 * 한도다"와 "누르면 이어진다"가 한 자리에 있어야 사람이 러너 로그를 뒤지지 않는다. 달라진 점은 정지가
 * **공급자별**이라는 것(§3 — claude가 막혀도 codex·Ollama·수확 잡은 계속 돈다). until이 오면 데몬이 스스로
 * 재개하므로(R2) [재개]는 "기다리지 않고 지금"일 뿐이다.
 * lastTickAt·pausedUntil은 R17·R32대로 ISO 문자열 — fmtWhen·providerState 입구에서만 Date로 바꾼다.
 * 클라 컴포넌트 — 값 import는 labels·format-time(순수)뿐, 상태 형상은 @/jobs/view 타입만.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { fmtWhen } from "@/app/format-time";
import type { JobsStateView } from "@/jobs/view";
import { PROVIDERS, providerState, type Provider } from "./labels";

export default function StatusStrip(props: {
  daemon: JobsStateView["daemon"];
  providers: JobsStateView["providers"];
  today: JobsStateView["today"];
  now: number;
}) {
  const { daemon, providers, today, now } = props;
  const router = useRouter();
  const [busy, setBusy] = useState<Provider | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function resume(p: Provider) {
    if (busy) return;
    setBusy(p);
    setMsg(null);
    try {
      const res = await fetch("/api/jobs/resume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: p }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg(`재개 실패: ${String((data as { error?: unknown }).error ?? res.status).slice(0, 160)}`);
      } else {
        setMsg(`${p} 재개했습니다 — 데몬이 막혔던 잡부터 이어갑니다.`);
        router.refresh();
      }
    } catch (e) {
      setMsg(`오류: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  }

  const capHit = today.cap != null && today.calls >= today.cap;
  return (
    <div style={{
      display: "flex", flexWrap: "wrap", gap: "6px 18px", alignItems: "center", fontSize: 12,
      background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, padding: "0.55rem 0.8rem",
    }}>
      <span data-part="daemon" style={{ color: "var(--text)" }}>
        <span style={{ color: daemon.alive ? "var(--ok)" : "var(--err)" }}>●</span>
        {" "}데몬 {daemon.alive ? "가동" : "멈춤"}
        <span style={{ color: "var(--muted)" }}>
          {" · "}마지막 틱 {daemon.lastTickAt ? fmtWhen(new Date(daemon.lastTickAt), now) : "기록 없음"}
          {" · "}잠금 {daemon.lockHeld ? "보유" : "없음"}
        </span>
      </span>
      {PROVIDERS.map((p) => {
        const s = providerState(providers[p], now);
        return (
          <span key={p} data-provider={p} style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--text)" }}>
            <span style={{ color: s.color }}>●</span>
            {p} {s.label}
            {s.paused && (
              <button
                onClick={() => resume(p)}
                disabled={busy != null}
                title="정지를 풀고 데몬을 깨웁니다(재개 예정 시각을 기다리지 않음)"
                style={{
                  fontSize: 11, padding: "0.15rem 0.6rem", borderRadius: 6, fontWeight: 600,
                  border: "1px solid var(--accent-teal)", background: "var(--surface)", color: "var(--accent-teal)",
                  cursor: busy ? "default" : "pointer",
                }}
              >
                재개
              </button>
            )}
          </span>
        );
      })}
      <span data-part="today" style={{ color: capHit ? "var(--accent-gold)" : "var(--muted)" }}>
        오늘 호출 {today.calls}{today.cap != null ? ` / 총량 ${today.cap}` : " · 일일 총량 없음"}
      </span>
      {msg && <span style={{ flexBasis: "100%", color: "var(--muted)" }}>{msg}</span>}
    </div>
  );
}
```

- [ ] **Step 9: 최소 구현 — `llm-policy-card.tsx`**

`src/app/status/jobs/llm-policy-card.tsx`:

```tsx
"use client";

/**
 * /status/jobs 전역 LLM 정책 카드(스펙 §4 llm_policy · §6-2 · J3 "전역 한 벌 + 잡별 덮어쓰기").
 *
 * 왜 이 모양인가: 구 note-policy.tsx는 claude 모델·codex 모델·공용 effort를 한 줄에 다 펼쳐, codex를
 * 골라도 claude 모델 칸이 남았고 claude 어휘의 effort가 codex에 그대로 갔다(§1 실측). 새 표는 공급자별
 * 칸이 따로라(claude_model/effort · codex_model/effort) **고른 공급자의 두 칸만** 펼친다. 폴백을 켜면
 * 보조 공급자 칸이 "폴백용"으로 따라 펼친다 — 폴백 호출이 쓸 값을 숨기지 않는다(실제 답한 공급자·모델은
 * 이력에 남는다 — §3 끝).
 *
 * 조용한 시간 = 창(window_start~end) 밖. 창은 usesWindow 잡(배치·주기 LLM)만 지킨다 — 즉시 잡(노트·연결
 * 제안)·판정·수확은 창과 무관하다(레지스트리 usesWindow).
 *
 * 폼·fetch·오류 표시는 구 note-policy.tsx 관례 그대로(저장 중 비활성 · "저장 실패: {error}" · 성공 시
 * router.refresh()). 선택지는 props로 받는다(labels.ts LlmOptions 도크 — 클라 번들에 drizzle을 싣지 않는다).
 * ProviderFields를 export하는 이유는 테스트다(PausedNotice와 같은 props-only 하위 컴포넌트 관례).
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  PROVIDERS, llmPatchOf, otherOf, providerField, withProviderField,
  type LlmOptions, type LlmPolicyForm, type Provider,
} from "./labels";

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const inputStyle: React.CSSProperties = {
  padding: "0.25rem 0.4rem", fontSize: 13, background: "var(--bg, #0d1220)",
  border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)",
};
const labelStyle: React.CSSProperties = { fontSize: 12, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 3 };

export function ProviderFields(props: {
  provider: Provider;
  role: "primary" | "fallback";
  model: string | null;
  effort: string | null;
  options: LlmOptions;
  onChange: (field: "model" | "effort", value: string | null) => void;
}) {
  const o = props.options[props.provider];
  const pick = (field: "model" | "effort") => (e: React.ChangeEvent<HTMLSelectElement>) =>
    props.onChange(field, e.target.value === "" ? null : e.target.value);
  return (
    <fieldset
      data-provider={props.provider}
      data-role={props.role}
      style={{
        border: "1px solid var(--border)", borderRadius: 6, padding: "0.35rem 0.6rem 0.5rem", margin: 0,
        display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end",
      }}
    >
      <legend style={{ fontSize: 12, padding: "0 4px", color: props.role === "fallback" ? "var(--muted)" : "var(--text)" }}>
        {props.provider}{props.role === "fallback" ? " — 폴백용" : ""}
      </legend>
      <label style={labelStyle}>
        모델
        <select name={`${props.provider}-model`} value={props.model ?? ""} onChange={pick("model")} style={inputStyle}>
          <option value="">기본(CLI)</option>
          {o.models.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </label>
      <label style={labelStyle}>
        effort
        <select name={`${props.provider}-effort`} value={props.effort ?? ""} onChange={pick("effort")} style={inputStyle}>
          <option value="">기본(CLI)</option>
          {o.efforts.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
      </label>
    </fieldset>
  );
}

export default function LlmPolicyCard(props: { initial: LlmPolicyForm; options: LlmOptions }) {
  const router = useRouter();
  const [form, setForm] = useState<LlmPolicyForm>(props.initial);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function save() {
    if (saving) return;
    setSaving(true);
    setMsg(null);
    try {
      // 본문은 llmPatchOf 한 곳이 9칸을 이름으로 나열한다 — 여기서 form을 통째로 직렬화하지 않는다.
      const res = await fetch("/api/jobs/policy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(llmPatchOf(form)),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg(`저장 실패: ${String((data as { error?: unknown }).error ?? res.status).slice(0, 160)}`);
      } else {
        setMsg("저장했습니다 — 데몬이 다음 판정부터 따릅니다.");
        router.refresh();
      }
    } catch (e) {
      setMsg(`오류: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  }

  const fields = (p: Provider, role: "primary" | "fallback") => (
    <ProviderFields
      provider={p}
      role={role}
      model={providerField(form, p, "model")}
      effort={providerField(form, p, "effort")}
      options={props.options}
      onChange={(field, v) => setForm((f) => withProviderField(f, p, field, v))}
    />
  );

  return (
    <div style={{
      background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, padding: "0.7rem 0.8rem",
      display: "flex", flexDirection: "column", gap: 10,
    }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
        <label style={labelStyle}>
          공급자
          <select
            name="provider"
            value={form.provider}
            onChange={(e) => setForm({ ...form, provider: e.target.value as Provider })}
            style={inputStyle}
          >
            {PROVIDERS.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        <label style={{ ...labelStyle, flexDirection: "row", alignItems: "center", gap: 6 }}>
          <input
            type="checkbox"
            name="fallback"
            checked={form.fallback}
            onChange={(e) => setForm({ ...form, fallback: e.target.checked })}
          />
          폴백 — 주 공급자가 실패·한도면 보조 공급자로 1회 재시도
        </label>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
        {fields(form.provider, "primary")}
        {form.fallback && fields(otherOf(form.provider), "fallback")}
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
        <span style={{ fontSize: 12, color: "var(--text)", alignSelf: "center" }}>조용한 시간</span>
        <label style={labelStyle}>
          배치 시작 시(포함)
          <select
            name="window-start"
            value={form.windowStartHour}
            onChange={(e) => setForm({ ...form, windowStartHour: Number(e.target.value) })}
            style={inputStyle}
          >
            {HOURS.map((h) => <option key={h} value={h}>{h}시</option>)}
          </select>
        </label>
        <label style={labelStyle}>
          종료 시(제외)
          <select
            name="window-end"
            value={form.windowEndHour}
            onChange={(e) => setForm({ ...form, windowEndHour: Number(e.target.value) })}
            style={inputStyle}
          >
            {HOURS.map((h) => <option key={h} value={h}>{h}시</option>)}
          </select>
        </label>
        <label style={labelStyle}>
          일일 총량(LLM 호출)
          <input
            type="number"
            name="daily-cap"
            min={0}
            placeholder="없음"
            value={form.dailyCap ?? ""}
            onChange={(e) => setForm({ ...form, dailyCap: e.target.value === "" ? null : Number(e.target.value) })}
            style={{ ...inputStyle, width: 80 }}
          />
        </label>
        <button
          onClick={save}
          disabled={saving}
          style={{
            fontSize: 12, padding: "0.35rem 0.9rem", borderRadius: 6, border: "1px solid var(--border)",
            background: "var(--surface)", color: "var(--text)", cursor: saving ? "default" : "pointer", fontWeight: 600,
          }}
        >
          저장
        </button>
      </div>

      <p style={{ fontSize: 11, color: "var(--muted)", margin: 0 }}>
        창 밖이 조용한 시간입니다 — 배치·주기 LLM 잡(개념 보강·검증·큐레이션)은 쉬고, 노트·연결 제안(도착 즉시)과
        인용 판정·수확은 계속 돕니다. 시작=종료면 하루 종일. 일일 총량은 claude·codex 호출 합(자정 리셋)이고 비우면
        상한이 없습니다. 잡마다 다른 공급자·모델을 쓰려면 아래 잡 표에서 행을 펼쳐 &quot;다르게&quot;를 켜세요.
      </p>
      {msg && <div style={{ fontSize: 12, color: "var(--muted)" }}>{msg}</div>}
    </div>
  );
}
```

- [ ] **Step 10: 실행 — 통과 확인**

Run: `npx vitest run tests/home/jobs-status-strip-render.test.tsx tests/home/jobs-policy-card-render.test.tsx`
Expected: PASS(2 files).

- [ ] **Step 11: 커밋**

```bash
cd /c/Claude/Ah
git add src/app/status/jobs/status-strip.tsx src/app/status/jobs/llm-policy-card.tsx tests/home/jobs-status-strip-render.test.tsx tests/home/jobs-policy-card-render.test.tsx
cat > .git/T9_MSG <<'EOF'
feat(status/jobs): 상단 띠 + 전역 LLM 정책 카드(공급자별 칸 접힘·폴백용 칸)

- 상단 띠: 데몬 가동·마지막 틱·잠금 · 공급자별 정상/막힘(재개 예정) + [재개] · 오늘 호출/일일 총량
- 정책 카드: 고른 공급자의 모델·effort만 펼치고 폴백을 켜면 보조 공급자 칸이 "폴백용"으로 선다
  (구 카드가 claude 칸·공용 effort를 codex에도 들이밀던 것 — 스펙 §1) · 조용한 시간 · 일일 총량
- 선택지는 서버가 llm-provider 어휘에서 만들어 props로 — 클라 번들에 drizzle 없음, 사본 없음

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .git/T9_MSG
```

---

- [ ] **Step 12: 실패 테스트 — 잡 표·잡 행**

`tests/home/jobs-table-render.test.tsx`:

```tsx
/**
 * /status/jobs 잡 표(스펙 §6-3 · J6·J7) 정적 렌더.
 * 계약: ① 열 머리 5(잡·상태·주기/상한·마지막·다음) ② 그룹 2(LLM → 수확), 그룹 안은 JOB_ORDER — 입력 순서와
 * 무관 ③ ⓘ 호버 = title에 무엇·언제·왜 세 줄 ④ 상태 어휘 5종 ⑤ 행 끝 스위치·[지금 실행] ⑥ 펼침(<details>)
 * 안에 설명 전문·주기/상한 칸·"다르게"(usesProvider 잡만)·최근 5 ⑦ "다르게" 토글 — 켜져 있을 때만
 * 공급자·모델·effort 칸이 선다.
 * <details>라 펼침 내용은 정적 렌더에 늘 실린다(열림은 브라우저 몫) — 클릭 없이 내용을 본다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import JobsTable from "@/app/status/jobs/jobs-table";
import JobRow from "@/app/status/jobs/job-row";
import { GROUP_ORDER, ROW_STATUS_VIEW, type LlmOptions } from "@/app/status/jobs/labels";
import { JOB_META, JOB_ORDER } from "@/jobs/registry-meta";
import { STATUS_VOCAB } from "@/jobs/status-vocab";
import type { JobId, LegacyJobName } from "@/jobs/ids";
import type { JobRowView, RunView } from "@/jobs/view";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const NOW = Date.parse("2026-09-23T12:00:00Z");
const OPTIONS: LlmOptions = {
  claude: { models: ["sonnet", "opus"], efforts: ["low", "high"] },
  codex: { models: ["gpt-5.5"], efforts: ["medium"] },
};

function rowOf(id: JobId, over: Partial<JobRowView> = {}): JobRowView {
  const m = JOB_META[id];
  return {
    id, label: m.label, group: m.group, mode: m.mode,
    describe: { what: `무엇-${id}`, when: `언제-${id}`, why: `왜-${id}` },
    status: "idle",
    cadence: m.mode === "periodic" ? `${m.defaults.intervalDays}일마다` : `시간당 ${m.defaults.perHour}`,
    last: null,
    next: {},
    policy: {
      jobId: id, enabled: true, perHour: m.defaults.perHour ?? null, intervalDays: m.defaults.intervalDays ?? null,
      provider: "claude", fallback: true, model: null, effort: null, manualRequestedAt: null,
    },
    overrides: false,
    ...over,
  };
}
const run = (n: number, job: JobId | LegacyJobName): RunView => ({
  id: `r${n}`, job, label: JOB_META.note.label,
  startedAt: new Date(NOW - n * 3_600_000).toISOString(), finishedAt: new Date(NOW - n * 3_600_000 + 60_000).toISOString(),
  durationMs: 60_000, status: "ok", summary: `요약${n}`, provider: "claude", model: "opus",
});
const wrap = (el: React.ReactElement) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);
const renderRow = (row: JobRowView, recent: RunView[] = []) =>
  wrap(<JobRow row={row} recent={recent} options={OPTIONS} now={NOW} />);
const renderTable = (rows: JobRowView[]) =>
  wrap(<JobsTable jobs={rows} recentByJob={{}} options={OPTIONS} now={NOW} />);

describe("JobsTable", () => {
  it("열 머리 5 — 잡·상태·주기/상한·마지막·다음 순", () => {
    const html = renderTable([rowOf("note")]);
    const head = html.slice(html.indexOf('data-part="head"'), html.indexOf("data-group="));
    const pos = ["잡", "상태", "주기/상한", "마지막", "다음"].map((h) => head.indexOf(`>${h}<`));
    expect(pos.every((p) => p >= 0)).toBe(true);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
  });

  it("그룹 2(LLM → 수확) · 그룹 안은 JOB_ORDER — 입력을 거꾸로 줘도", () => {
    const html = renderTable([...JOB_ORDER].reverse().map((id) => rowOf(id)));
    expect(html).toContain(">LLM 잡<");
    expect(html).toContain(">수확 잡<");
    expect(html.indexOf('data-group="llm"')).toBeLessThan(html.indexOf('data-group="harvest"'));
    const expected = GROUP_ORDER.flatMap((g) => JOB_ORDER.filter((id) => JOB_META[id].group === g));
    const pos = expected.map((id) => html.indexOf(`data-job="${id}"`));
    expect(pos.every((p) => p >= 0)).toBe(true);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
  });
});

describe("JobRow", () => {
  it("ⓘ 호버 = 무엇·언제·왜 세 줄(title) · 펼침에 설명 전문", () => {
    const html = renderRow(rowOf("note"));
    expect(html).toContain("ⓘ");
    expect(html).toContain('title="무엇 — 무엇-note\n언제 — 언제-note\n왜 — 왜-note"');
    expect(html).toContain("<details");
    expect(html).toContain(">무엇-note<");
    expect(html).toContain(">왜-note<");
  });

  it("상태 어휘 5종이 그대로 선다(꺼짐은 enabled=false와 짝)", () => {
    const statuses = ["idle", "running", "blocked", "off", "backoff"] as const;
    for (const s of statuses) {
      const row = rowOf("enrich", { status: s, policy: { ...rowOf("enrich").policy, enabled: s !== "off" } });
      expect(renderRow(row)).toContain(`>${ROW_STATUS_VIEW[s].label}<`);
    }
  });

  it("마지막 = 회차 상태 라벨(5어휘) + 요약 · 다음 = 백로그 N", () => {
    const html = renderRow(rowOf("verify.author", {
      last: { at: new Date(NOW - 10 * 60_000).toISOString(), summary: "저자 3 검증", status: "partial" },
      next: { backlog: 12 },
    }));
    expect(html).toContain(STATUS_VOCAB.partial.label);
    expect(html).toContain("저자 3 검증");
    expect(html).toContain("10분 전");
    expect(html).toContain("백로그 12");
  });

  it("행 끝 — 켜짐 스위치(checked) · [지금 실행]", () => {
    const on = renderRow(rowOf("cwc"));
    expect(on).toMatch(/name="enabled"[^>]*checked=""/);
    expect(on).toContain(">지금 실행<");
    const off = renderRow(rowOf("cwc", { status: "off", policy: { ...rowOf("cwc").policy, enabled: false } }));
    expect(off).not.toMatch(/name="enabled"[^>]*checked=""/);
  });

  it("펼침의 숫자 칸 — 주기 잡은 '주기(일)', 나머지는 '시간당 상한'", () => {
    expect(renderRow(rowOf("cwc"))).toContain("주기(일)");
    expect(renderRow(rowOf("note"))).toContain("시간당 상한");
  });

  it("'다르게' 토글 — 꺼져 있으면 칸 없음, 켜져 있으면 공급자·모델·effort 칸", () => {
    expect(JOB_META.note.usesProvider).toBe(true); // 전제(스펙 §2 표)
    const off = renderRow(rowOf("note"));
    expect(off).toContain("다르게");
    expect(off).not.toContain('name="override-provider"');
    const on = renderRow(rowOf("note", {
      overrides: true,
      policy: { ...rowOf("note").policy, provider: "codex", model: "gpt-5.5", effort: "medium" },
    }));
    expect(on).toContain('name="override-provider"');
    expect(on).toContain('<option value="codex" selected="">codex</option>');
    expect(on).toContain('<option value="gpt-5.5" selected="">gpt-5.5</option>');
    expect(on).not.toContain('<option value="opus"'); // codex를 골랐으니 claude 모델은 선택지에 없다
  });

  it("공급자를 안 쓰는 잡(수확)에는 '다르게'가 없다", () => {
    expect(JOB_META.cwc.usesProvider).toBe(false);
    expect(renderRow(rowOf("cwc"))).not.toContain("다르게");
  });

  it("최근 회차는 5개까지", () => {
    const html = renderRow(rowOf("note"), Array.from({ length: 7 }, (_, i) => run(i + 1, "note")));
    expect(html.match(/data-run="/g) ?? []).toHaveLength(5);
    expect(renderRow(rowOf("note"))).toContain("최근 회차 없음");
  });
});
```

- [ ] **Step 13: 실행 — 실패 확인**

Run: `npx vitest run tests/home/jobs-table-render.test.tsx`
Expected: FAIL — `Failed to resolve import "@/app/status/jobs/jobs-table"`.

- [ ] **Step 14: 최소 구현 — `job-row.tsx`**

`src/app/status/jobs/job-row.tsx`:

```tsx
"use client";

/**
 * /status/jobs 잡 표의 한 행(스펙 §6-3 · J6·J7).
 *
 * 한 줄에는 판단에 필요한 것만(J6): 잡(+ⓘ 무엇·언제·왜 세 줄 호버) · 상태 · 주기/상한 · 마지막 · 다음 ·
 * 행 끝 스위치·[지금 실행](BullMQ/Sidekiq 큐 표 · GitHub Actions [Run] 관례 — J7). 나머지(설명 전문 ·
 * 주기/상한 편집 · "다르게" 덮어쓰기 · 최근 5회차)는 <details> 펼침에 둔다 — <details>인 이유는 구 /status
 * 이력 표와 같다(클라 상태 없이 접히고, 30초 router.refresh()가 열림을 닫지 않는다).
 *
 * [지금 실행] = POST /api/jobs/[id]/run → 202(T8 requestJobRun 경유 — 수동 실행의 유일한 입구, R20). "요청했습니다"이지
 * "완료"가 아니다(웹은 LLM을 안 부른다). 데몬이 꺼져 있어도 manual_requested_at 표지가 남아 다음 기동에
 * 돈다(스펙 §4 — NOTIFY 유실 대비). 202 본문의 providerPaused가 있으면(그 공급자가 정지 상태) 행 메시지에
 * 경고를 덧붙인다(R42 — 응답을 완전히 무시하지 않는다).
 * "다르게"(J3)는 공급자·모델·effort 세 칸을 한 묶음으로 켜고 끈다 — 끄면 셋 다 null(전역 상속)로 저장.
 * usesProvider가 아닌 잡(판정·수확)에는 칸이 없다(공급자 정책의 영향을 안 받는다 — 레지스트리).
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { JOB_META } from "@/jobs/registry-meta";
import { fmtAbs, fmtWhen } from "@/app/format-time";
import type { JobRowView, RunView } from "@/jobs/view";
import {
  JOB_GRID, PROVIDERS, RECENT_PER_JOB, ROW_STATUS_VIEW, describeLines, initialDraft, jobPolicyPatchOf,
  nextText, providerModelText, rateOf, runStatusView,
  type LlmOptions, type OverrideDraft, type Provider,
} from "./labels";

const inputStyle: React.CSSProperties = {
  padding: "0.25rem 0.4rem", fontSize: 13, background: "var(--bg, #0d1220)",
  border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)",
};
const labelStyle: React.CSSProperties = { fontSize: 12, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 3 };
const ellipsis: React.CSSProperties = { minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };

/** "다르게" 칸 — props만 받는다(상태는 JobRow가 든다). 켜져 있을 때만 세 칸이 DOM에 선다. */
export function OverrideFields(props: {
  draft: OverrideDraft;
  options: LlmOptions;
  disabled: boolean;
  onChange: (d: OverrideDraft) => void;
}) {
  const { draft, options } = props;
  return (
    <div data-override={draft.on ? "on" : "off"} style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
      <label style={{ ...labelStyle, flexDirection: "row", alignItems: "center", gap: 6 }}>
        <input
          type="checkbox"
          name="override-on"
          checked={draft.on}
          disabled={props.disabled}
          onChange={(e) => props.onChange({ ...draft, on: e.target.checked })}
        />
        다르게 — 이 잡만 전역 LLM 정책 대신
      </label>
      {draft.on && (
        <>
          <label style={labelStyle}>
            공급자
            <select
              name="override-provider"
              value={draft.provider}
              // 공급자를 바꾸면 모델·effort 어휘가 달라진다 — 이전 공급자의 값을 끌고 가지 않는다.
              onChange={(e) => props.onChange({ on: true, provider: e.target.value as Provider, model: null, effort: null })}
              style={inputStyle}
            >
              {PROVIDERS.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <label style={labelStyle}>
            모델
            <select
              name="override-model"
              value={draft.model ?? ""}
              onChange={(e) => props.onChange({ ...draft, model: e.target.value === "" ? null : e.target.value })}
              style={inputStyle}
            >
              <option value="">전역 칸 따름</option>
              {options[draft.provider].models.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          <label style={labelStyle}>
            effort
            <select
              name="override-effort"
              value={draft.effort ?? ""}
              onChange={(e) => props.onChange({ ...draft, effort: e.target.value === "" ? null : e.target.value })}
              style={inputStyle}
            >
              <option value="">전역 칸 따름</option>
              {options[draft.provider].efforts.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </label>
        </>
      )}
    </div>
  );
}

function RecentRuns({ runs }: { runs: readonly RunView[] }) {
  if (runs.length === 0) return <p style={{ fontSize: 12, color: "var(--muted)", margin: 0 }}>최근 회차 없음</p>;
  return (
    <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 2 }}>
      {runs.map((r) => {
        const s = runStatusView(r.status, r.finishedAt);
        return (
          <li key={r.id} data-run={r.id} style={{ fontSize: 12, color: "var(--muted)", display: "flex", gap: 8, minWidth: 0 }}>
            <span style={{ flex: "0 0 auto" }}>{fmtAbs(new Date(r.startedAt))}</span>
            <span style={{ flex: "0 0 auto", color: s.color }}>{s.label}</span>
            <span style={{ flex: "1 1 auto", ...ellipsis }} title={r.summary}>{r.summary}</span>
            <span style={{ flex: "0 0 auto" }}>{providerModelText(r)}</span>
          </li>
        );
      })}
    </ul>
  );
}

export default function JobRow(props: { row: JobRowView; recent: readonly RunView[]; options: LlmOptions; now: number }) {
  const { row, options, now } = props;
  const meta = JOB_META[row.id];
  const router = useRouter();
  const [busy, setBusy] = useState<null | "toggle" | "run" | "save">(null);
  const [msg, setMsg] = useState<string | null>(null);
  // 30초 router.refresh()는 클라 상태를 보존한다 — 이 화면이 enabled의 유일한 작성자라 로컬 값이 곧 서버 값이다.
  const [enabled, setEnabled] = useState(row.policy.enabled);
  const [rate, setRate] = useState<number | null>(rateOf(row));
  const [draft, setDraft] = useState<OverrideDraft>(initialDraft(row));
  const base = `/api/jobs/${encodeURIComponent(row.id)}`;

  // 구 note-policy.tsx 관례: 진행 중 비활성 · 실패는 본문 error를 그대로 · 성공은 router.refresh().
  async function send(kind: "toggle" | "run" | "save", url: string, body: unknown, done: string): Promise<boolean> {
    setBusy(kind);
    setMsg(null);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg(`실패: ${String((data as { error?: unknown }).error ?? res.status).slice(0, 160)}`);
        return false;
      }
      // [지금 실행] 202 본문의 providerPaused(T8 requestJobRun 경유, R20·R42) — 정지 공급자면 경고를 덧붙인다.
      const paused = (data as { providerPaused?: string }).providerPaused;
      setMsg(paused ? `${done} — ${paused} 공급자가 정지 상태라 재개(또는 대기) 후에 처리됩니다.` : done);
      router.refresh();
      return true;
    } catch (e) {
      setMsg(`오류: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function toggle() {
    if (busy) return;
    const next = !enabled;
    setEnabled(next); // 낙관 갱신 — 실패하면 되돌린다
    const ok = await send("toggle", `${base}/policy`, { enabled: next }, next ? "켰습니다." : "껐습니다 — 다음 판정부터 돌지 않습니다.");
    if (!ok) setEnabled(!next);
  }

  async function runNow() {
    if (busy) return;
    await send("run", `${base}/run`, {}, "요청했습니다 — 데몬이 곧 1회 실행합니다(창·주기·상한 무시).");
  }

  async function save() {
    if (busy) return;
    await send("save", `${base}/policy`, jobPolicyPatchOf(meta, rate, draft), "저장했습니다.");
  }

  const st = enabled
    ? ROW_STATUS_VIEW[row.status === "off" ? "idle" : row.status]
    : ROW_STATUS_VIEW.off;
  // "마지막"은 끝난 회차라 finishedAt 자리에 그 시각을 넘긴다(runStatusView는 null 여부만 본다).
  const last = row.last ? runStatusView(row.last.status, row.last.at) : null;
  const lines = describeLines(row.describe);
  const btn = (accent: boolean): React.CSSProperties => ({
    fontSize: 12, padding: "0.25rem 0.6rem", borderRadius: 6, background: "var(--surface)",
    border: `1px solid ${accent ? "var(--accent-teal)" : "var(--border)"}`,
    color: accent ? "var(--accent-teal)" : "var(--text)", fontWeight: accent ? 600 : 400,
    cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1,
  });

  return (
    <div data-job={row.id} style={{ borderBottom: "1px solid var(--border)" }}>
      <div style={{ display: "grid", gridTemplateColumns: JOB_GRID, gap: 8, alignItems: "baseline", padding: "0.45rem 0.4rem" }}>
        <span style={{ ...ellipsis, fontSize: 13, color: "var(--text)" }}>
          {row.label}{" "}
          <span title={lines.join("\n")} aria-label={`${row.label} 설명`} style={{ cursor: "help", color: "var(--muted)", fontSize: 12 }}>
            ⓘ
          </span>
        </span>
        <span style={{ fontSize: 12, color: st.color }}>{st.label}</span>
        <span style={{ fontSize: 12, color: "var(--muted)" }}>{row.cadence}</span>
        <span style={{ ...ellipsis, fontSize: 12, color: "var(--muted)" }} title={row.last?.summary ?? ""}>
          {row.last && last ? (
            <>
              <span style={{ color: last.color }}>{last.label}</span>
              {" · "}{fmtWhen(new Date(row.last.at), now)}{" · "}{row.last.summary}
            </>
          ) : (
            "아직 없음"
          )}
        </span>
        <span style={{ fontSize: 12, color: "var(--muted)" }}>{nextText(row.next, now)}</span>
        <span style={{ display: "flex", gap: 6, justifyContent: "flex-end", alignItems: "center" }}>
          <label style={{ fontSize: 12, color: "var(--muted)", display: "flex", alignItems: "center", gap: 4 }}>
            <input type="checkbox" name="enabled" checked={enabled} disabled={busy != null} onChange={toggle} />
            켜짐
          </label>
          <button
            onClick={runNow}
            disabled={busy != null}
            title="창·주기·상한을 무시하고 1단위(주기 잡은 1회차)를 곧바로 실행합니다"
            style={btn(true)}
          >
            지금 실행
          </button>
        </span>
      </div>

      <details style={{ padding: "0 0.4rem 0.5rem" }}>
        <summary style={{ fontSize: 11, color: "var(--muted)", cursor: "pointer" }}>
          펼치기 — 설명 · 설정 · 최근 {RECENT_PER_JOB}회
        </summary>
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 8 }}>
          <dl style={{ margin: 0, fontSize: 12, color: "var(--text)", display: "grid", gridTemplateColumns: "36px 1fr", gap: "2px 8px" }}>
            <dt style={{ color: "var(--muted)" }}>무엇</dt>
            <dd style={{ margin: 0 }}>{row.describe.what}</dd>
            <dt style={{ color: "var(--muted)" }}>언제</dt>
            <dd style={{ margin: 0 }}>{row.describe.when}</dd>
            <dt style={{ color: "var(--muted)" }}>왜</dt>
            <dd style={{ margin: 0 }}>{row.describe.why}</dd>
          </dl>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
            <label style={labelStyle}>
              {row.mode === "periodic" ? "주기(일)" : "시간당 상한"}
              <input
                type="number"
                name="rate"
                min={row.mode === "periodic" ? 1 : 0}
                placeholder="기본값"
                value={rate ?? ""}
                onChange={(e) => setRate(e.target.value === "" ? null : Number(e.target.value))}
                style={{ ...inputStyle, width: 72 }}
              />
            </label>
            {meta.usesProvider && (
              <OverrideFields draft={draft} options={options} disabled={busy != null} onChange={setDraft} />
            )}
            <button onClick={save} disabled={busy != null} style={btn(false)}>저장</button>
          </div>
          <RecentRuns runs={props.recent.slice(0, RECENT_PER_JOB)} />
        </div>
      </details>
      {msg && <div style={{ fontSize: 12, color: "var(--muted)", padding: "0 0.4rem 0.4rem" }}>{msg}</div>}
    </div>
  );
}
```

- [ ] **Step 15: 최소 구현 — `jobs-table.tsx`**

`src/app/status/jobs/jobs-table.tsx`:

```tsx
/**
 * /status/jobs 잡 표(스펙 §6-3) — 서버 컴포넌트(지시어 없음). 열 머리 5 + 그룹 2(LLM → 수확).
 * 그룹·순서는 labels.groupRows 한 벌(입력 순서를 믿지 않는다). 행 조작은 JobRow(클라)가 든다.
 * 좁은 화면에서는 표를 가로 스크롤로 감싼다(열 5 + 조작 칸을 접으면 "한 줄에 판단에 필요한 것"이 깨진다).
 */
import type { JobId } from "@/jobs/ids";
import type { JobRowView, RunView } from "@/jobs/view";
import JobRow from "./job-row";
import { JOB_GRID, JOB_HEADERS, groupRows, type LlmOptions } from "./labels";

export default function JobsTable(props: {
  jobs: readonly JobRowView[];
  recentByJob: Partial<Record<JobId, RunView[]>>;
  options: LlmOptions;
  now: number;
}) {
  const groups = groupRows(props.jobs);
  return (
    <div style={{ overflowX: "auto" }}>
      <div style={{ minWidth: 780 }}>
        <div
          data-part="head"
          style={{
            display: "grid", gridTemplateColumns: JOB_GRID, gap: 8, padding: "0.3rem 0.4rem",
            borderBottom: "1px solid var(--border)", fontSize: 11, color: "var(--muted)",
          }}
        >
          {JOB_HEADERS.map((h) => <span key={h}>{h}</span>)}
          <span />
        </div>
        {groups.map((g) => (
          <section key={g.group} data-group={g.group}>
            <h3 style={{ fontSize: 13, fontWeight: 600, margin: "0.8rem 0 0.2rem", color: "var(--text)" }}>{g.label}</h3>
            {g.rows.map((r) => (
              <JobRow key={r.id} row={r} recent={props.recentByJob[r.id] ?? []} options={props.options} now={props.now} />
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
```

- [ ] **Step 16: 실행 — 통과 확인**

Run: `npx vitest run tests/home/jobs-table-render.test.tsx`
Expected: PASS. `rowOf` 픽스처가 tsc에서 빨개지면 T8 `JobRowView`에 필수 필드가 더 있다는 뜻이다. 그 필드만 픽스처에 채운다 — 컴포넌트는 스켈레톤 필드만 읽는다(`last.at`·`next.at`은 R32대로 ISO 문자열 — Date를 넣으면 그 자리에서 빨개진다).

- [ ] **Step 17: 커밋**

```bash
cd /c/Claude/Ah
git add src/app/status/jobs/job-row.tsx src/app/status/jobs/jobs-table.tsx tests/home/jobs-table-render.test.tsx
cat > .git/T9_MSG <<'EOF'
feat(status/jobs): 잡 표 — 그룹 2·열 5·ⓘ 세 줄·스위치·[지금 실행]·펼침(설명·"다르게"·최근 5)

- 한 줄 = 잡(+ⓘ 무엇·언제·왜 호버) · 상태(대기·진행 중·막힘·꺼짐·백오프) · 주기/상한 · 마지막 · 다음
  (J6·J7 — 큐 표·Actions 실행 목록 관례), 행 끝 켜짐 스위치·[지금 실행](202 = 요청, 완료 아님 —
  providerPaused가 있으면 정지 경고를 덧붙인다, R42)
- 펼침(<details>): 설명 전문 · 주기(일)/시간당 상한 · "다르게"(공급자·모델·effort 한 묶음, 끄면 전역 상속)
  · 최근 5회차 — 공급자를 안 쓰는 판정·수확 잡에는 "다르게"가 없다
- 그룹·순서는 labels.groupRows 한 벌(입력 순서 무관)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .git/T9_MSG
```

---

- [ ] **Step 18: 큐레이터 제안 카드 이동 — 테스트 먼저 옮긴다**

(a) `tests/home/curate-proposals-render.test.tsx`
- `:2` 앵커 ` * /status "큐레이터 제안" 덱(개념 층 §3.2·§5) 정적 렌더 — useRouter를 쓰므로 AppRouterContext` → ` * /status/jobs "큐레이터 제안" 덱(개념 층 §3.2·§5 · 실행 구조 리뉴얼 §6-4에서 이사) 정적 렌더 — useRouter를 쓰므로 AppRouterContext`
- `:13` 앵커 `import { CurateProposals } from "@/app/status/curate-proposals";` → `import { CurateProposals } from "@/app/status/jobs/curate-proposals";`

(b) `tests/home/concept-list-render.test.tsx:39-41` — 제안 배지 목적지. 앵커 `  it("제안 수가 0보다 크면 /status로 가는 배지가 선다(0이면 없다)", () => {`로 시작하는 `it` 블록 전체를 다음으로 교체한다.

```tsx
  it("제안 수가 0보다 크면 잡 관리(/status/jobs — 제안 카드의 거처)로 가는 배지가 선다(0이면 없다)", () => {
    expect(render(false, 3)).toContain("큐레이터 제안 3");
    expect(render(false, 3)).toContain('href="/status/jobs"');
    expect(render(false, 0)).not.toContain("큐레이터 제안");
  });
```

Run: `npx vitest run tests/home/curate-proposals-render.test.tsx tests/home/concept-list-render.test.tsx`
Expected: FAIL — `Failed to resolve import "@/app/status/jobs/curate-proposals"` · concept-list는 `expected '…href="/status"…' to contain 'href="/status/jobs"'`.

- [ ] **Step 19: 구현 — 이동 + 엔드포인트 교체 + 배지 목적지**

```bash
cd /c/Claude/Ah && git mv src/app/status/curate-proposals.tsx src/app/status/jobs/curate-proposals.tsx
```

`src/app/status/jobs/curate-proposals.tsx`:
- 머리 도크(앵커 시작 `/**\n * /status "큐레이터 제안" 덱(개념 층 §3.2·§5)` ~ 첫 ` */`, 원 `:7-17`) 전체를 다음으로 바꾼다.

```tsx
/**
 * /status/jobs "큐레이터 제안" 덱(개념 층 §3.2·§5 · 실행 구조 리뉴얼 §6-4에서 /status로부터 이사) — 병합·개명은
 * 보통 **자동**이라 여기 안 뜬다(원장으로 되돌릴 수 있다). 분리·폐기는 손실이 커서 항상 사람이 누른다(K3).
 * 다만 병합·개명도 안전장치(`userTouched`·CWC끼리)에 걸리면 자동 적용 대신 여기로 **강등**된다(R1) — 그 행은
 * `guard`가 채워져 있고, 카드는 "왜 자동이 아니었나"를 그 값으로 말한다(R15 — evidence.guard가 사람이
 * 읽는 자리까지 닿는 마지막 구간). 행의 [적용]/[무시]는 T6 API 한 곳
 * (POST /api/concepts/proposals/[revisionId])으로 가고, 이 파일은 표시·버튼만 안다.
 *
 * [지금 큐레이션]은 잡 표의 curate 행 [지금 실행]과 같은 라우트(POST /api/jobs/curate/run — T8 requestJobRun
 * 경유, 수동 실행의 유일한 입구 R20)를 부른다(웹은 LLM을 안 부른다 — §7.8). 그래서 문구가 "완료"가 아니라 "요청했습니다"다.
 * 202 본문의 providerPaused가 있으면(그 공급자가 정지 상태) 안내에 경고를 덧붙인다(R42).
 * 제안 목록 바로 옆에 두는 이유: 제안을 비운 사람이 "다시 돌려 보자"를 같은 자리에서 누른다.
 */
```

- `lastRun` prop 도크(원 `:36`) 앵커 `  /** 마지막 성공 회차 — 서버에서 미리 포맷해 내린다(요약 문법은 job-runs.summarizeRun 한 원천). */` →
  `  /** 마지막 회차(잡 표 curate 행의 "마지막"과 같은 값) — 서버에서 미리 포맷해 내린다(요약 문법은 @/jobs/summary summarizeRun 한 원천). */`
- `curateNow` 함수 전체(앵커 `  async function curateNow() {` ~ 그 함수의 닫는 `  }`, 원 `:77-97`)를 다음으로 바꾼다.

```tsx
  async function curateNow() {
    if (busy) return;
    setBusy("curate-now");
    setMsg("데몬에 요청 중…");
    try {
      const res = await fetch("/api/jobs/curate/run", { method: "POST" });
      // 실패면 본문의 error를 그대로 보여 준다 — 상태 코드만 쓰면 "왜 못 보냈나"가 그 자리에서 사라진다.
      const data = await res.json().catch(() => ({}));
      // 202 = 받았다(끝났다가 아니다). 요청은 job_policy.manual_requested_at에 남으므로 데몬이 꺼져 있어도
      // 다음 기동 때 돈다(스펙 §4 — NOTIFY 유실 대비). 구 curate-now의 "플래그 없음" 단서는 더는 참이 아니다.
      // providerPaused(R42)가 있으면 그 공급자가 정지 상태임을 안내에 덧붙인다.
      const paused = (data as { providerPaused?: string }).providerPaused;
      setMsg(res.status === 202
        ? `데몬에 큐레이션을 요청했습니다 — 끝나면 이 목록이 채워집니다(데몬이 꺼져 있으면 다음 기동 때 돕니다).${paused ? ` ${paused} 공급자가 정지 상태라 재개 후에 처리됩니다.` : ""}`
        : `요청 실패: ${String(data.error ?? res.status).slice(0, 120)}`);
      router.refresh();
    } catch (e) {
      setMsg(`오류: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  }
```

`src/app/status/page.tsx:13` 앵커 `import { CurateProposals } from "./curate-proposals";` → `import { CurateProposals } from "./jobs/curate-proposals";`. 이 줄은 이 커밋의 tsc를 살리기 위한 임시 한 줄이고, Step 25가 import째 지운다.

`src/app/concepts/concept-list-body.tsx`:
- `:21` 앵커 `        {/* 제안 배지 — 큐레이터가 사람 판단을 기다리는 수(§3.2 강등분 포함). 0이면 아예 안 선다. */}` →
  `        {/* 제안 배지 — 큐레이터가 사람 판단을 기다리는 수(§3.2 강등분 포함). 0이면 아예 안 선다.\n            목적지는 잡 관리 — 제안 카드가 실행 구조 리뉴얼(§6-4)로 /status에서 /status/jobs로 이사했다. */}`
- `:23` 앵커 `          <Link href="/status" style={{ ...pillStyle, color: "var(--accent-gold)" }}>` → `          <Link href="/status/jobs" style={{ ...pillStyle, color: "var(--accent-gold)" }}>`

Run: `npx vitest run tests/home/curate-proposals-render.test.tsx tests/home/concept-list-render.test.tsx`
Expected: PASS.

- [ ] **Step 20: 커밋**

```bash
cd /c/Claude/Ah
git add src/app/status/jobs/curate-proposals.tsx src/app/status/curate-proposals.tsx src/app/status/page.tsx src/app/concepts/concept-list-body.tsx tests/home/curate-proposals-render.test.tsx tests/home/concept-list-render.test.tsx
cat > .git/T9_MSG <<'EOF'
refactor(status): 큐레이터 제안 카드를 /status/jobs로 이사 · [지금 큐레이션]은 run:curate 라우트로

- curate-proposals.tsx → status/jobs/ (git mv) · 구 /api/notes/curate-now 대신 POST /api/jobs/curate/run
  (requestManual 표지가 남아 데몬이 꺼져 있어도 다음 기동에 돈다 — 문구도 그 사실로, providerPaused가
  있으면 정지 경고를 덧붙인다 — R42)
- /concepts 제안 배지 목적지 /status → /status/jobs

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .git/T9_MSG
```

---

- [ ] **Step 21: 실패 테스트 — 이력 표**

`tests/home/jobs-history-render.test.tsx`:

```tsx
/**
 * /status/jobs 이력 표(스펙 §5 끝 · §6-5) 정적 렌더.
 * 계약: ① 최근 50까지 ② 열 = 잡·시각·소요·상태·요약·공급자/모델 ③ 상태는 5어휘 — partial·blocked·aborted가
 * "실패"로 적히지 않는다(§1 회귀) ④ 진행 중 행 ⑤ 실제 답한 공급자·모델 ⑥ 구 잡 이름은 "(구)" ⑦ 잡 필터 선택지.
 * 필터 동작 자체는 labels.filterRuns 순수 테스트가 맡는다(여기는 useState 초기값 = 전체).
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import HistoryTable from "@/app/status/jobs/history-table";
import { JOB_META, JOB_ORDER } from "@/jobs/registry-meta";
import { STATUS_VOCAB } from "@/jobs/status-vocab";
import type { RunView } from "@/jobs/view";

const NOW = Date.parse("2026-09-23T12:00:00Z");
const run = (n: number, over: Partial<RunView> = {}): RunView => ({
  id: `r${n}`, job: "note", label: JOB_META.note.label,
  startedAt: new Date(NOW - n * 60_000).toISOString(), finishedAt: new Date(NOW - n * 60_000 + 30_000).toISOString(),
  durationMs: 30_000, status: "ok", summary: `요약${n}`, provider: null, model: null, ...over,
});
const render = (runs: RunView[]) => renderToStaticMarkup(<HistoryTable runs={runs} now={NOW} />);

describe("HistoryTable", () => {
  it("최근 50행까지", () => {
    const html = render(Array.from({ length: 60 }, (_, i) => run(i + 1)));
    expect(html.match(/data-run="/g) ?? []).toHaveLength(50);
  });

  it("열 머리 6 — 잡·시각·소요·상태·요약·공급자/모델", () => {
    const html = render([run(1)]);
    for (const h of ["잡", "시각", "소요", "상태", "요약", "공급자/모델"]) expect(html).toContain(`>${h}<`);
  });

  it("partial·blocked·aborted는 제 라벨 — '실패'는 failed 행 하나에만", () => {
    const html = render([
      run(1, { status: "partial" }), run(2, { status: "blocked" }), run(3, { status: "aborted" }), run(4, { status: "failed" }),
    ]);
    for (const s of ["partial", "blocked", "aborted"] as const) expect(html).toContain(`>${STATUS_VOCAB[s].label}<`);
    expect(html.match(new RegExp(`>${STATUS_VOCAB.failed.label}<`, "g")) ?? []).toHaveLength(1);
  });

  it("끝나지 않은 행은 '진행 중'", () => {
    expect(render([run(1, { finishedAt: null, durationMs: null })])).toContain(">진행 중<");
  });

  it("공급자/모델은 실제 기록값 · 없으면 —", () => {
    const html = render([run(1, { provider: "codex", model: "gpt-5.5" }), run(2)]);
    expect(html).toContain(">codex · gpt-5.5<");
    expect(html).toContain(">—<");
  });

  it("잡 칸은 RunView.label 그대로(화면이 라벨을 다시 풀지 않는다 — R18)", () => {
    const html = render([run(1, { job: "verify.author", label: "저자 검증" }), run(2, { job: "weekly", label: "옛 주간" })]);
    expect(html).toContain(">저자 검증<");
    expect(html).toContain(">옛 주간<");
  });

  it("잡 필터 — '전체' + 현행 잡 전부 + 이력에 있는 구 이름(라벨은 RunView.label)", () => {
    const html = render([run(1, { job: "evolution", label: "옛 진화" })]);
    expect(html).toContain('name="history-job"');
    expect(html).toContain('<option value="" selected="">전체</option>');
    for (const id of JOB_ORDER) expect(html).toContain(`<option value="${id}">`);
    expect(html).toContain('<option value="evolution">옛 진화</option>');
  });

  it("비었으면 그렇게 말한다", () => {
    expect(render([])).toContain("아직 실행 이력이 없습니다");
  });
});
```

Run: `npx vitest run tests/home/jobs-history-render.test.tsx`
Expected: FAIL — `Failed to resolve import "@/app/status/jobs/history-table"`.

- [ ] **Step 22: 구현 — 이력 표 · 30초 새로고침 · 페이지 조립**

`src/app/status/jobs/history-table.tsx`:

```tsx
"use client";

/**
 * /status/jobs 이력 표(스펙 §5 끝 · §6-5) — 최근 50 · 잡 필터 · 열 = 잡·시각·소요·상태·요약·공급자/모델.
 * 상태는 5어휘(STATUS_VOCAB) 그대로 — 구 /status가 blocked(한도)·aborted(좌초)를 "실패"로 적던 것(§1)을
 * 고친다. 공급자/모델은 **실제 답한 값**(job_runs.provider·model — 폴백이 답하면 보조 공급자가 찍힌다 — §3).
 * 필터는 클라 상태 하나(서버 재조회 없음) — 50행 안에서 거른다. 50행에 안 남는 주간 수확 회차는 잡 행
 * 펼침의 "최근 5"(@/jobs/view loadRecentRunsByJob, R23)가 따로 답한다.
 * 행 타입은 T8 RunView 한 벌(R18) — 시각은 ISO 문자열이라 여기서 Date로 바꿔 포맷하고, 잡 칸은 r.label 그대로.
 */
import { useState } from "react";
import { fmtAbs, fmtWhen } from "@/app/format-time";
import type { RunView } from "@/jobs/view";
import {
  HISTORY_LIMIT, filterRuns, fmtRunDuration, historyJobOptions, providerModelText, runStatusView,
} from "./labels";

const GRID = "96px 84px 60px 52px minmax(160px, 1fr) 128px";
const ellipsis: React.CSSProperties = { minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };

export default function HistoryTable(props: { runs: readonly RunView[]; now: number }) {
  const [job, setJob] = useState("");
  const shown = filterRuns(props.runs, job).slice(0, HISTORY_LIMIT);
  const options = historyJobOptions(props.runs);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <label style={{ fontSize: 12, color: "var(--muted)", display: "flex", gap: 6, alignItems: "center" }}>
        잡 필터
        <select
          name="history-job"
          value={job}
          onChange={(e) => setJob(e.target.value)}
          style={{
            padding: "0.2rem 0.4rem", fontSize: 12, background: "var(--bg, #0d1220)",
            border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)",
          }}
        >
          <option value="">전체</option>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
      {shown.length === 0 ? (
        <p style={{ fontSize: 13, color: "var(--muted)", margin: 0 }}>
          {job === ""
            ? "아직 실행 이력이 없습니다 — 잡 행의 [지금 실행]으로 돌려볼 수 있습니다."
            : "최근 50건에 이 잡의 회차가 없습니다 — 잡 행을 펼치면 최근 5회가 보입니다."}
        </p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <div style={{ minWidth: 640 }}>
            <div style={{
              display: "grid", gridTemplateColumns: GRID, gap: 8, padding: "0.3rem 0.4rem",
              borderBottom: "1px solid var(--border)", fontSize: 11, color: "var(--muted)",
            }}>
              <span>잡</span><span>시각</span><span>소요</span><span>상태</span><span>요약</span><span>공급자/모델</span>
            </div>
            {shown.map((r) => {
              const s = runStatusView(r.status, r.finishedAt);
              return (
                <div
                  key={r.id}
                  data-run={r.id}
                  style={{
                    display: "grid", gridTemplateColumns: GRID, gap: 8, alignItems: "baseline",
                    padding: "0.4rem", borderBottom: "1px solid var(--border)", fontSize: 12,
                  }}
                >
                  <span style={{ ...ellipsis, color: "var(--text)", fontSize: 13 }}>{r.label}</span>
                  <span style={{ display: "flex", flexDirection: "column", gap: 1, color: "var(--muted)" }}>
                    <span>{fmtWhen(new Date(r.startedAt), props.now)}</span>
                    <span style={{ fontSize: 10, opacity: 0.75 }}>{fmtAbs(new Date(r.startedAt))}</span>
                  </span>
                  <span style={{ color: "var(--muted)" }}>{fmtRunDuration(r.durationMs, r.finishedAt)}</span>
                  <span style={{ color: s.color }}>{s.label}</span>
                  <span style={{ ...ellipsis, color: "var(--muted)" }} title={r.summary}>{r.summary}</span>
                  <span style={{ ...ellipsis, color: "var(--muted)" }}>{providerModelText(r)}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
```

`src/app/status/jobs/auto-refresh.tsx`:

```tsx
"use client";

/**
 * /status/jobs 30초 새로고침(스펙 §6 "30초 새로고침"). 현행 /status에는 주기 새로고침이 없고 갱신은 조작 뒤
 * router.refresh()뿐이다(run-controls·curate-proposals·note-policy) — 그 방식을 그대로 두고 주기만 얹는다:
 * 서버 컴포넌트가 상태 로더를 다시 부르고, 클라 상태(편집 중인 폼·펼친 행·이력 필터)는 보존된다.
 * 탭이 안 보이면 건너뛴다(보지 않는 화면이 30초마다 hasWork 집계를 돌리지 않게).
 */
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { JOBS_REFRESH_MS } from "./labels";

export default function AutoRefresh() {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, JOBS_REFRESH_MS);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
```

`src/app/status/jobs/page.tsx`:

```tsx
import Link from "next/link";
import { db } from "@/db/client";
import { loadJobsState, loadRecentRunsByJob } from "@/jobs/view";
import { loadLlmPolicy } from "@/jobs/policy";
import { listProposals } from "@/curate/proposals";
import { CLAUDE_MODELS, CLAUDE_EFFORTS, CODEX_MODELS, CODEX_EFFORTS } from "@/notes/llm-provider";
import { fmtAbs } from "@/app/format-time";
import { backLabel } from "@/app/nav-back";
import { JOB_IDS, type JobId } from "@/jobs/ids";
import type { RunView } from "@/jobs/view";
import StatusStrip from "./status-strip";
import LlmPolicyCard from "./llm-policy-card";
import JobsTable from "./jobs-table";
import HistoryTable from "./history-table";
import AutoRefresh from "./auto-refresh";
import { CurateProposals } from "./curate-proposals";
import { RECENT_PER_JOB, llmPatchOf, type LlmOptions } from "./labels";

// 잡 관리(실행 구조 리뉴얼 §6) — 데몬이 돌리는 잡 14개(LLM 8 + 수확 6)를 한 페이지에서 본다·켠다·당긴다.
// 구 /status가 한 화면에 겹쳐 두던 정책 카드·수동 실행 버튼·큐레이터 제안이 여기로 모였다(/status는
// "잘 돌고 있나"만). 데이터는 서버 로더를 **직접** 부른다(GET /api/jobs/state와 같은 로더 — HTTP를 한 번 더
// 타지 않는다). 30초마다 auto-refresh가 이 서버 컴포넌트를 다시 읽는다.
export const dynamic = "force-dynamic";

// 모델·effort 선택지 — 허용 어휘 표 한 벌(@/notes/llm-provider, T2가 신설·재수출 — 저장 검증
// validateLlmPolicyPatch와 같은 표). 서버에서 읽어 props로 내린다(클라가 그 모듈을 import하면 drizzle이
// 번들에 실린다 — labels.ts LlmOptions 도크).
const LLM_OPTIONS: LlmOptions = {
  claude: { models: CLAUDE_MODELS, efforts: CLAUDE_EFFORTS },
  codex: { models: CODEX_MODELS, efforts: CODEX_EFFORTS },
};

export default async function JobsPage() {
  const nowDate = new Date();
  const now = nowDate.getTime();
  // 잡별 최근 5는 T8 view.ts의 loadRecentRunsByJob(db, jobId, limit) 한 벌을 잡마다 불러 조립한다
  // (R23 — 자체 변환·자체 맵 로더를 두지 않는다. run-lines.ts는 없다).
  const [state, llm, proposals, recentLists] = await Promise.all([
    loadJobsState(db, nowDate),
    loadLlmPolicy(db),
    listProposals(db),
    Promise.all(JOB_IDS.map((id) => loadRecentRunsByJob(db, id, RECENT_PER_JOB))),
  ]);
  const recentByJob = Object.fromEntries(JOB_IDS.map((id, i) => [id, recentLists[i]])) as Record<JobId, RunView[]>;
  const curate = state.jobs.find((j) => j.id === "curate");
  const heading: React.CSSProperties = { fontSize: 15, fontWeight: 600, marginBottom: 8 };

  return (
    <main style={{ maxWidth: 1000, margin: "0 auto", padding: "1rem", display: "flex", flexDirection: "column", gap: 20 }}>
      <AutoRefresh />
      <div>
        <Link href="/status" style={{ fontSize: 12, color: "var(--link)", textDecoration: "none" }}>
          {backLabel("/status")}
        </Link>
        <h1 style={{ marginBottom: 4 }}>잡 관리</h1>
        <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0 }}>
          데몬 하나가 켜진 잡을 번갈아 한 단위씩 돌립니다(가장 오래 기다린 잡 먼저). 배치 잡은 시간당 상한과 실행
          창을, 주기 잡은 주기를 지키고, [지금 실행]은 그 조건을 무시하고 1단위(주기 잡은 1회차)를 곧바로 돌립니다.
          한도에 걸리면 그 공급자만 멈추고 나머지(판정·수확)는 계속 돕니다. 30초마다 새로 고칩니다.
        </p>
      </div>

      <section>
        <StatusStrip daemon={state.daemon} providers={state.providers} today={state.today} now={now} />
      </section>

      <section>
        <h2 style={heading}>LLM 정책(전역)</h2>
        <LlmPolicyCard initial={llmPatchOf(llm)} options={LLM_OPTIONS} />
      </section>

      <section>
        <h2 style={heading}>잡</h2>
        <JobsTable jobs={state.jobs} recentByJob={recentByJob} options={LLM_OPTIONS} now={now} />
      </section>

      {/* 큐레이터 제안(개념 층 §3.2·§5) — 사람이 비워야 하는 덱이라 잡 표 바로 아래(curate 잡의 결과물). */}
      <section>
        <h2 style={heading}>
          큐레이터 제안{" "}
          <span style={{ color: proposals.length > 0 ? "var(--accent-gold)" : "var(--ok)" }}>{proposals.length}</span>
        </h2>
        <CurateProposals
          // 화면이 쓰는 칸만 내린다(ProposalCard) — after jsonb 전문은 RSC 페이로드에 싣지 않는다.
          proposals={proposals.map((p) => ({
            revisionId: p.revisionId, methodName: p.methodName, action: p.action, reason: p.reason, guard: p.guard,
          }))}
          lastRun={curate?.last ? { when: fmtAbs(new Date(curate.last.at)), summary: curate.last.summary } : null}
        />
      </section>

      <section>
        <h2 style={heading}>실행 이력</h2>
        <HistoryTable runs={state.recent} now={now} />
      </section>
    </main>
  );
}
```

Run: `npx vitest run tests/home/jobs-history-render.test.tsx`
Expected: PASS.

- [ ] **Step 23: 커밋**

```bash
cd /c/Claude/Ah
git add src/app/status/jobs/history-table.tsx src/app/status/jobs/auto-refresh.tsx src/app/status/jobs/page.tsx tests/home/jobs-history-render.test.tsx
cat > .git/T9_MSG <<'EOF'
feat(status/jobs): 잡 관리 페이지 조립 + 이력 표(최근 50·잡 필터) + 30초 새로고침

- page.tsx(서버): 상태 로더·llm_policy·제안·잡별 최근 5(T8 view.ts loadRecentRunsByJob을 잡마다 호출해
  조립 — R23)를 직접 읽어 상단 띠 → 정책 카드 → 잡 표 → 큐레이터 제안 → 이력 표 순으로(스펙 §6)
- 이력 표: 5어휘 상태(partial·blocked·aborted가 "실패"로 안 읽힌다) · 실제 답한 공급자/모델 · 구 잡 "(구)"
- 30초 새로고침 = 현행 /status의 router.refresh() 방식에 주기만 얹음(탭이 보일 때만)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .git/T9_MSG
```

---

- [ ] **Step 24: 실패 테스트 — 구조(클라 번들 규율 · /status 축소 · 이사 트립와이어)**

`tests/home/status-jobs-structure.test.ts`:

```ts
/**
 * /status/jobs 구조 트립와이어(실행 구조 리뉴얼 §6 · T9).
 *
 * ① 클라 번들 규율(§6 끝): "use client" 파일과 그들이 import하는 labels.ts의 **값** import는 순수 모듈
 *    (registry-meta·status-vocab·ids·format-time)과 react·next 클라 API, 그리고 같은 규율 안의 형제 파일뿐이다.
 *    `import type`/전부 `type` 지정인 import는 번들에서 지워지므로 통과. 위반하면 drizzle(@/db/*)이 브라우저
 *    번들에 실린다(구 note-policy.tsx가 옵션을 손으로 적어야 했던 이유). T2의 registry-meta·status-vocab도
 *    ids 밖 값 import가 없어야 이 규율이 끝까지 선다 — 그 둘도 같이 본다.
 * ② /status 축소(§6 끝): 정책 카드·수동 실행·제안 카드가 빠지고 "잡 관리 →" 링크가 선다. 구 CLI `--stage`
 *    안내도 없다(T10 트립와이어 선행).
 * ③ 제안 카드 이사: 옛 경로 파일 없음 · 새 파일은 run:curate 라우트를 부르고 구 curate-now를 안 부른다.
 * ④ 잡 관리 page.tsx는 서버 컴포넌트(로더 직접 호출)다.
 * (한계: `import "x";` 부수효과 import는 보지 않는다 — 이 폴더에는 없다.)
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const DIR = path.join(ROOT, "src", "app", "status", "jobs");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

const ALLOWED = new Set([
  "react", "next/navigation", "next/link",
  "@/jobs/registry-meta", "@/jobs/status-vocab", "@/jobs/ids", "@/app/format-time",
]);

/** 값 import 지정자 목록 — `import type …`과 `{ type A, type B }`(전부 type)는 제외. */
function valueImports(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/^import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];?/gm)) {
    const clause = m[1].trim();
    if (clause.startsWith("type ")) continue;
    const braces = clause.match(/^\{([\s\S]*)\}$/);
    if (braces) {
      const specs = braces[1].split(",").map((s) => s.trim()).filter(Boolean);
      if (specs.every((s) => s.startsWith("type "))) continue;
    }
    out.push(m[2]);
  }
  return out;
}

const files = fs.readdirSync(DIR).filter((f) => /\.tsx?$/.test(f));
const isClient = (f: string) => fs.readFileSync(path.join(DIR, f), "utf8").trimStart().startsWith('"use client"');
const CHECKED = new Set([...files.filter(isClient), "labels.ts"]);

describe("클라 번들 규율", () => {
  it("검사 대상이 실제로 있다(클라 6 + labels)", () => {
    for (const f of ["status-strip.tsx", "llm-policy-card.tsx", "job-row.tsx", "history-table.tsx", "auto-refresh.tsx", "curate-proposals.tsx", "labels.ts"]) {
      expect(CHECKED.has(f)).toBe(true);
    }
    expect(CHECKED.has("page.tsx")).toBe(false);
  });

  it("클라 파일·labels.ts의 값 import는 허용 목록 + 같은 규율 안의 형제뿐", () => {
    const bad: string[] = [];
    for (const f of CHECKED) {
      for (const spec of valueImports(fs.readFileSync(path.join(DIR, f), "utf8"))) {
        if (ALLOWED.has(spec)) continue;
        if (spec.startsWith("./")) {
          const base = spec.slice(2);
          if (CHECKED.has(`${base}.ts`) || CHECKED.has(`${base}.tsx`)) continue;
        }
        bad.push(`${f} → ${spec}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("registry-meta·status-vocab(T2)은 ids 밖 값 import가 없다", () => {
    for (const p of ["src/jobs/registry-meta.ts", "src/jobs/status-vocab.ts"]) {
      const specs = valueImports(read(p)).filter((s) => s !== "./ids" && s !== "@/jobs/ids");
      expect({ p, specs }).toEqual({ p, specs: [] });
    }
  });
});

describe("/status 축소", () => {
  const src = read("src/app/status/page.tsx");
  it("정책 카드·수동 실행·제안 카드가 없다", () => {
    for (const gone of ["NotePolicy", "RunControls", "CurateProposals", "노트 배치 정책", "수동 실행", "RUNNER_GUARD_DAYS"]) {
      expect({ gone, hit: src.includes(gone) }).toEqual({ gone, hit: false });
    }
  });
  it("'잡 관리 →' 링크가 선다", () => {
    expect(src).toContain('href="/status/jobs"');
    expect(src).toContain("잡 관리 →");
  });
  it("구 CLI 안내(--stage)가 없다", () => {
    expect(src).not.toContain("--stage");
  });
});

describe("큐레이터 제안 카드 이사", () => {
  it("옛 경로 파일이 없고, 새 파일은 run:curate 라우트를 부른다", () => {
    expect(fs.existsSync(path.join(ROOT, "src/app/status/curate-proposals.tsx"))).toBe(false);
    const src = read("src/app/status/jobs/curate-proposals.tsx");
    expect(src).toContain("/api/jobs/curate/run");
    expect(src).not.toContain("/api/notes/curate-now");
  });
});

describe("잡 관리 page.tsx", () => {
  it("서버 컴포넌트 — 로더를 직접 부른다", () => {
    const src = read("src/app/status/jobs/page.tsx");
    expect(src.trimStart().startsWith('"use client"')).toBe(false);
    expect(src).toContain("loadJobsState(db");
    expect(src).toContain("<AutoRefresh />");
  });
});
```

`tests/ops/status-data.test.ts`에서 제안 케이스를 삭제한다. 카드가 /status/jobs로 이사했고, `listProposals`는 `tests/curate/proposals.test.ts`가 이미 덮는다.
- `:351-366`: 앵커 `  it("큐레이터 제안(listProposals)과 마지막 성공 큐레이션 회차를 함께 싣는다", async () => {`로 시작해 `    expect(data.lastCurate?.startedAt).toEqual(new Date("2026-09-19T00:00:00Z")); // 실패 회차는 "마지막"이 아니다\n  });`로 끝나는 `it` 블록 전체 삭제.
- `:9`: 앵커 `  institutions, institutionAliases, paperInstitutions, methodRevisions, jobRuns,` → `  institutions, institutionAliases, paperInstitutions,`.
  - 두 이름의 유일한 사용처가 방금 지운 블록이다.
  - 삭제 전에 `grep -n "methodRevisions\|jobRuns" tests/ops/status-data.test.ts`로 다른 사용이 없는지 확인한다. 있으면 그 이름은 남긴다.

Run: `npx vitest run tests/home/status-jobs-structure.test.ts`
Expected: FAIL — "/status 축소" 3건이 빨갛다.
- `{ gone: "NotePolicy", hit: true }` 등
- `expected … to contain 'href="/status/jobs"'`
- `--stage`

클라 번들 규율·이사·page.tsx 묶음은 PASS다(앞 스텝에서 이미 맞췄다). 여기서 빨개지면 그 파일의 import를 고친다.

- [ ] **Step 25: 구현 — /status 축소**

`src/app/status/page.tsx`(앵커 기준). T8이 이 파일의 `summarizeRun` 줄을 이미 손봤다면, 그 결과를 아래 **목표 형태**로 덮는다.

(1) import 블록 — 앵커 `import { RUNNER_GUARD_DAYS, type Freshness } from "@/ops/schedule";`부터 `import { CurateProposals } from "./jobs/curate-proposals";`(Step 19에서 바꾼 줄)까지 7줄을 다음으로:

```tsx
import type { Freshness } from "@/ops/schedule";
import RetryButton from "../retry-button";
import DbAdmin from "./db-admin";
import { JOB_META } from "@/jobs/registry-meta";
import type { RunView } from "@/jobs/view";
import { fmtRunDuration, runStatusView } from "./jobs/labels";
import { toRunView } from "@/jobs/view";
```

(2) 머리 주석 — 앵커 `// §10 상태 탭 — 유지보수 가시성(주목적과 분리): 신선도 3색·잡 이력 20·대기열 잔량·수동 실행.` →

```tsx
// §10 상태 탭 — 유지보수 가시성(주목적과 분리): 대기열 잔량·신선도 3색·잡 이력 20. 실행 구조 리뉴얼(§6)로
// 정책 카드·수동 실행·큐레이터 제안은 /status/jobs(잡 관리)로 이사했다 — 여기는 "잘 돌고 있나"만 본다.
```

(3) `const JOB_LABEL: Record<string, string> = {` 블록(`:30-42`, 닫는 `};`까지) 삭제 — 잡 라벨은 `RunView.label`(toRunView가 JOB_META ∪ `LEGACY_JOB_LABELS`로 채운다) 한 벌.

(4) `function fmtDuration(startedAt: Date, finishedAt: Date | null): string {` 함수(`:57-62`) 삭제 — `fmtRunDuration`(labels.ts)으로 이사.

(5) `function runRow(r: JobRunRow, now: number) {` 함수 전체(`:69-87`)를 다음으로:

```tsx
function runRow(r: RunView, now: number) {
  // 상태는 5어휘(labels.runStatusView) — 구 표가 blocked(한도)·aborted(좌초)를 "실패"로 적던 것(§1)을
  // 잡 관리 이력 표와 같은 말로 고친다. 행은 T8 RunView 한 벌(R18) — 라벨·요약·소요는 toRunView가 채워 온다.
  const st = runStatusView(r.status, r.finishedAt);
  const started = new Date(r.startedAt);
  return (
    <div key={r.id} style={{ display: "flex", alignItems: "baseline", gap: 8, padding: "0.45rem 0.4rem", borderBottom: "1px solid var(--border)", minWidth: 0 }}>
      <span style={{ flex: "0 0 84px", display: "flex", flexDirection: "column", gap: 1 }}>
        <span style={{ fontSize: 12, color: "var(--muted)" }}>{fmtWhen(started, now)}</span>
        <span style={{ fontSize: 10, color: "var(--muted)", opacity: 0.75 }}>{fmtAbs(started)}</span>
      </span>
      <span style={{ flex: "0 0 80px", fontSize: 13, color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{r.label}</span>
      <span style={{ flex: "0 0 48px", fontSize: 12, color: st.color }}>{st.label}</span>
      <span style={{ flex: "0 0 60px", fontSize: 12, color: "var(--muted)" }}>{fmtRunDuration(r.durationMs, r.finishedAt)}</span>
      <span style={{ flex: "1 1 auto", minWidth: 0, fontSize: 12, color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={r.summary}>
        {r.summary}
      </span>
    </div>
  );
}
```

(6) 로더 분해 — 앵커 `  const { freshness, runs, queue, failedPapers, proposals, lastCurate } = await loadStatusData(db, now);` →

```tsx
  const { freshness, runs: runRows, queue, failedPapers } = await loadStatusData(db, now);
  const runs = runRows.map(toRunView);
```

(7) 대기열 — 앵커 `  // 딥링크(href)는 그 화면에서 실제로 처리 가능한 것만 — 나머지는 지표(hint로 해소 경로 안내).`부터 `queueItems` 배열의 닫는 `  ];`(`:98-145`)까지를 다음으로 바꾼다.
- 바뀐 것: LLM 큐 카드 hint가 사라진 구 카드·버튼 대신 잡 관리를 가리키고, `--stage` 안내를 걷는다.
- 나머지 항목은 글자 그대로다.

```tsx
  // 딥링크(href)는 그 화면에서 실제로 처리 가능한 것만 — 나머지는 지표(hint로 해소 경로 안내).
  // LLM 큐 카드(판정·노트·연결 제안·보강·검증)의 해소 경로는 실행 구조 리뉴얼(§6)로 전부 **잡 관리**
  // (/status/jobs)에 모였다 — 구 "노트 배치 정책" 카드·"수동 실행" 버튼이 거기서 잡별 스위치·상한·[지금 실행]이
  // 됐다. hint의 잡 이름은 JOB_META 라벨을 그대로 끌어 쓴다(두 화면이 같은 잡을 다른 이름으로 부르지 않게).
  // needsLlm은 status=auto 회색지대라 /reconcile(pending만 표시)에 안 나타난다. 형식 미인식은 전용 목록 화면이
  // 아직 없어 지표로 둔다(07-19 리뷰).
  // 출처 정본 후보: /venues/confirm 카드 덱으로 하나씩 확정(07-20 — 논문 상세 순회 대체, 인용 확인과 동형).
  const jobName = (id: keyof typeof JOB_META) => `잡 관리의 '${JOB_META[id].label}'`;
  const queueItems: { label: string; n: number; href: string | null; hint?: string }[] = [
    // W2-1(?from=): 덱으로 들어가면 백링크가 상태로 복귀하도록 from 부착.
    { label: "인용 확인", n: queue.citations, href: withFrom("/reconcile", "/status") },
    { label: "인박스 여정", n: queue.classify, href: withFrom("/inbox", "/status"), hint: "복구 → 메타 확인 → 정리가 아직 안 끝난 논문 수(카드 수가 아니다)" },
    { label: "LLM 판정 대기", n: queue.needsLlm, href: null, hint: `${jobName("judge")} 잡이 대기분이 있으면 틱마다 소진합니다 — [지금 실행]으로 당길 수 있습니다` },
    { label: "형식 미인식", n: queue.unrecognizedStyle, href: null, hint: "본문에서 인용 형식을 못 읽은 논문 수(멘션 감지기 사각지대)" },
    { label: "출처 확정", n: queue.venueCandidates, href: withFrom("/venues/confirm", "/status"), hint: "게재처 문자열은 있으나 정본 미연결 — 카드로 하나씩 확정(제안 원클릭·지도 즉시 반영)" },
    // G-3 F: gaps의 정면 거처 = Status(규약 2 — 구 홈 더보기·서재 보조 링크 제거의 수렴점).
    //   수집 후보라 뱃지 총량(트리아지 3덱)엔 미포함 — 여기 행으로만 상시 가시화.
    { label: `${t("gaps")} — 수집 후보`, n: queue.gaps, href: withFrom("/gaps", "/status") },
    { label: "노트 생성 대기", n: queue.notesPendingA, href: null, hint: `본문 → 노트(정리 노트). ${jobName("note")} 잡이 논문 도착 즉시·백로그를 처리합니다 — 끄기·상한·[지금 실행]은 잡 관리에서` },
    // 연결 제안 큐를 정리 노트와 별도 카드로 세우는 이유: SUGGEST_PROMPT_VERSION을 올리면 노트가 있는 논문 전량이 B 큐로
    // 돌아오는데, A만 세던 동안엔 그 백로그가 화면에 안 잡힌 채 소진됐다. 한 숫자로 합치면 "본문 → 노트"와
    // "노트 → 연결 제안"이 뭉개져 어느 쪽이 밀렸는지 못 읽는다(비용·소진 수단이 다르다 — 이제는 잡도 따로다).
    { label: "노트 연결 제안 대기", n: queue.notesPendingB, href: null, hint: `노트 → 연결 제안 — 저장된 노트를 현행 연결 제안 단계가 아직 처리하지 않은 편수(프롬프트 개정 시 전량 재큐잉). 정리 노트와 별개 잡(${jobName("suggest")})이라 상한도 따로이고, 데몬이 잡을 번갈아 돌려 노트 백로그가 밀려 있어도 굶지 않습니다. 몰아서 비우려면 잡 관리에서 시간당 상한을 올리세요` },
    // 절 보강 큐. 단위가 **논문이 아니라 개념·분야**라 정리 노트·연결 제안과 한 숫자로 합칠 수 없다.
    // 이 숫자는 enrich 잡이 꺼져 있어도 그대로 보인다 — 백로그가 안 보이면 켤 판단의 근거가 없다.
    { label: "개념 보강 대기", n: queue.notesPendingD, href: null, hint: `개념·분야 절 보강(enrich) — 링크된 논문의 노트 발췌로 페이지 절을 다시 쓰는 대상 종수(새 논문이 붙었거나 프롬프트 버전이 낡은 것). ${jobName("enrich")} 잡이 실행 창 안에서 시간당 상한만큼 처리합니다 — 켜기·상한은 잡 관리, 1종만 돌려 보려면 [지금 실행]` },
    // 기준선 오염(S-Task A2②) — 지표. 0이 정상이고 카드가 0을 보여주는 것 자체가 안심 신호다.
    // 게이트·로그가 침묵하는 상태의 유일한 화면 신호(status-data.ts StatusQueue.baselinePolluted 주석).
    { label: "기준선 오염", n: queue.baselinePolluted, href: null, hint: "링크 선행·노트 후행 — 어떤 개념·분야·벤치마크의 기준선(검토된 논문 집합)에 '검토됨'으로 굳었는데 노트가 그 기록보다 늦게 생긴 논문 수. 0이 정상. 0이 아니면 그 노트들은 페이지에 반영되지 않은 채 갇힌 것 — 소진 수단은 ENRICH_PROMPT_VERSION 상향(전량 재검토)뿐" },
    // 저자 검증 대기(저자 사이클 §9) — 저자 검증기의 select 3버킷 합(K 수출 countAuthorVerifyTargets 소비 —
    // status-data.ts StatusQueue.authorVerifyPending 주석). 검증기 셋이 잡 3개로 갈라져(§2 — 예산 기아 해소)
    // 벤치마크 뒤에서 굶던 순서 문제는 사라졌다. 잡이 꺼져 있어도 백로그는 보인다(개념 보강 카드와 같은 원칙).
    { label: "저자 검증 대기", n: queue.authorVerifyPending, href: null, hint: `저자 프로필 검증 — 서재 3편+ 저자의 정체성 검증·첫 프로필(최초) + 갱신 요청·교정 후속(갱신) 대상 수. ${jobName("verify.author")} 잡이 시간당 상한만큼 처리합니다(벤치마크·기관 검증과 예산을 나누지 않습니다). 초기 소진은 잡 관리에서 상한을 올리세요` },
    // 기관 검증 대기(기관 사이클 §9) — 셋째 검증기 institution의 백로그. 카드 숫자는 두 갈래의 **합**이다:
    // 격자가 한 숫자만 크게 보여주므로 "0인가 아닌가"를 먼저 답하게 하고, 단위가 다른 두 수치(승격=**표기 수** —
    // 묶음 수가 아니다, D4 / 프로필=**기관 수**)는 hint가 갈라서 말한다(합만 보면 남은 호출 수를 오독한다 —
    // 승격 200표기는 호출 10회). 그래서 hint가 표기 수를 ceil(promote / INSTITUTION_PROMOTE_BATCH)로 한 번 더 접어
    // **남은 호출 수**까지 적는다. href가 null인 이유: 승격 백로그를 비우는 수단이 화면이 아니라 잡 회차다
    // (/institutions 별칭 표는 **판정 뒤** 훑어보고 되돌리는 자리라 대기열 딥링크가 아니다).
    { label: "기관 검증 대기", n: queue.institutionVerifyPending.promote + queue.institutionVerifyPending.profile, href: null,
      hint: `기관 검증 — 승격 대기 ${queue.institutionVerifyPending.promote}표기(아직 어느 기관으로도 못 접은 원문 소속 표기 · ${INSTITUTION_PROMOTE_BATCH}건 묶음이 LLM 호출 1회 = 남은 호출 ${Math.ceil(queue.institutionVerifyPending.promote / INSTITUTION_PROMOTE_BATCH)}회) · 프로필 대기 ${queue.institutionVerifyPending.profile}곳(서재 ${INSTITUTION_ENTITY_MIN_PAPERS}편+ 기관의 첫 프로필 + 갱신 요청 — 1곳이 호출 1회). ${jobName("verify.institution")} 잡이 시간당 상한만큼 처리합니다(벤치마크·저자 검증과 예산을 나누지 않습니다)` },
    // 성장 임계 카운터(S-Task A4 · ARCHITECTURE §4 🟡→G1) — 대기열이 아니라 성장 축(총 행수).
    // 임계 감시를 사람 기억에서 화면으로: 처방과 임계는 hint에(정본은 ARCHITECTURE 위험 대장).
    { label: "절 이력 총량", n: queue.revisionsTotal, href: null, hint: "entity_revisions 총 행수 — no_change까지 남겨 단조 증가(R17). 수천 행이면 /status·게이트의 전량 스캔을 DISTINCT ON+인덱스로 바꿀 임계(R12)" },
    { label: "인박스 총량", n: queue.inboxTotal, href: null, hint: "classify_inbox 총 행수 — approved/rejected도 잔존해 단조 증가. jsonb 전량 스캔 2곳(R13)의 비용 축 — 눈에 띄게 커지면 payload paperId 컬럼 승격(G2)" },
  ];
```

(8) 머리말 — 앵커 `        {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가, terms.ts 단일 원천). */}`부터 머리말 `</p>`(`:150-156`)까지를 다음으로:

```tsx
        {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가, terms.ts 단일 원천). */}
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <h1 style={{ marginBottom: 4 }}>{tFull("status")}</h1>
          {/* 실행 구조 리뉴얼 §6 — 잡 켜기/끄기·지금 실행·LLM 정책·큐레이터 제안의 거처. */}
          <Link href="/status/jobs" style={{ fontSize: 13, color: "var(--link)", textDecoration: "none" }}>잡 관리 →</Link>
        </div>
        <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0 }}>
          서재가 잘 갱신되고 있는지 한눈에 — 대기열·신선도·최근 이력. 잡 켜기/끄기·지금 실행·LLM 정책·큐레이터
          제안은 잡 관리에서 다룹니다. 신선도 3색은 소스별 주기(아래 주기 N일) 기준입니다.
        </p>
```

(9) 큐레이터 제안 절 삭제 — 앵커 `      {/* 큐레이터 제안(개념 층 §3.2·§5) — 대기열 바로 아래에 둔다: 이것도 "사람이 비워야 하는 덱"이고,`부터 그 `<section>`의 닫는 `      </section>`까지 지운다(`:187-206`, 바로 뒤가 `      {/* ① 소스별 신선도 3색 */}`).

(10) 수동 실행·노트 배치 정책 절 삭제 — 앵커 `      {/* ④ 수동 실행 */}`부터 `        <NotePolicy />\n      </section>`(`:254-265`)까지 삭제.

(11) 이력 절 — 세 곳을 바꾼다.
- 빈 문구: 앵커 `        {runs.length === 0 && <p style={{ fontSize: 13, color: "var(--muted)" }}>아직 실행 이력이 없습니다. 위에서 수동으로 돌려볼 수 있습니다.</p>}` →
  `        {runs.length === 0 && <p style={{ fontSize: 13, color: "var(--muted)" }}>아직 실행 이력이 없습니다 — 잡 관리에서 [지금 실행]으로 돌려볼 수 있습니다.</p>}`
- 열 머리 폭(행 폭 48px과 맞춘다): 앵커 `              <span style={{ flex: "0 0 40px" }}>결과</span>` → `              <span style={{ flex: "0 0 48px" }}>결과</span>`
- 절 제목 옆 전체 이력 링크: 앵커 `        <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 8 }}>실행 이력</h2>` →

```tsx
        <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 8 }}>
          실행 이력{" "}
          <Link href="/status/jobs" style={{ fontSize: 12, fontWeight: 400, color: "var(--link)", textDecoration: "none" }}>잡 필터·최근 50 →</Link>
        </h2>
```

`src/ops/status-data.ts`: 제안·마지막 큐레이션은 이제 /status/jobs가 `listProposals`·`JobRowView.last`로 직접 읽는다. /status 조회마다 제안 목록을 계산할 이유가 없다.
- `:14` 앵커 `import { recentRuns, lastOkBySource, lastOkRunOf, type JobRunRow, type RebuildRunSummary } from "./job-runs";` → `lastOkRunOf, ` 제거(T8이 이 줄을 바꿨다면 `lastOkRunOf`만 뺀다).
- `:20` 앵커 `import { listProposals, type ProposalRow } from "@/curate/proposals";` 줄 삭제.
- `StatusData` 타입의 `  /** 큐레이터 제안(개념 층 §3.2 — split·discard는 …` 도크부터 `  lastCurate: JobRunRow | null;`까지(`:120-126`) 삭제.
- `  // 큐레이터 제안 — 목록 계산은 K 수출 listProposals 한 곳(술어 중복 금지). proposed 상태만`부터 `  // 마지막 성공 큐레이션 — "마지막 성공"의 뜻은 job-runs의 lastOkRunOf 한 벌이다(질의 중복 금지).`까지(`:228-231`) 삭제.
- return 객체의 `    proposals,` 줄과 `    lastCurate: await lastOkRunOf(db, "curate"),` 줄(`:253-254`) 삭제.

Run: `npx vitest run tests/home/status-jobs-structure.test.ts tests/ops/status-data.test.ts`
Expected: PASS.

- [ ] **Step 26: 커밋**

```bash
cd /c/Claude/Ah
git add src/app/status/page.tsx src/ops/status-data.ts tests/home/status-jobs-structure.test.ts tests/ops/status-data.test.ts
cat > .git/T9_MSG <<'EOF'
refactor(status): /status 축소 — 정책 카드·수동 실행·제안 카드 제거, "잡 관리 →"

- /status는 대기열·신선도·이력 요약만(스펙 §6 끝) · 머리와 이력 절에 잡 관리 링크
- 이력 요약도 5어휘(runStatusView)·T8 RunView 한 벌(toRunView) — blocked·aborted가 "실패"로 안 읽힌다
- LLM 큐 카드 hint는 사라진 구 카드·--stage 대신 잡 관리의 해당 잡(JOB_META 라벨)을 가리킨다
- loadStatusData에서 proposals·lastCurate 제거(소비처 이사) · 구조 트립와이어: 클라 번들 규율·/status 축소·제안 카드 이사

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .git/T9_MSG
```

---

- [ ] **Step 27: 관련 스위트 + 타입 검사**

Run:
```bash
cd /c/Claude/Ah && npx vitest run --maxWorkers=4 tests/home tests/ops/status-data.test.ts tests/curate && npx tsc --noEmit
```
Expected: vitest 전 파일 PASS(신규 6파일 포함) · tsc 오류 0.

tsc가 빨개질 때:
- `page.tsx`의 `loadRecentRunsByJob(db, id, RECENT_PER_JOB)` 호출에서 빨개지면 T8 `@/jobs/view`가 R23 시그니처(`(db, jobId, limit=5): Promise<RunView[]>`)와 다른 것이다 — 코디네이터에 보고한다(이 태스크는 자체 변환·자체 맵 로더를 두지 않는다).
- `@/jobs/registry-meta`에 `jobLabelOf`·`LEGACY_JOB_LABELS`가 없으면 T2가 R19·R27을 아직 반영하지 않은 것이다 — 자체 표로 덮지 말고 보고한다.
- `@/jobs/status-vocab`에 `TONE_COLOR`가 없으면 T2가 R27을 아직 반영하지 않은 것이다 — `labels.ts`에 자체 표를 다시 두지 말고 보고한다.

전량 확인(권장): `npx vitest run --maxWorkers=4` — 기준선 대비 신규 6파일이 늘고, 테스트 1건(status-data 제안 케이스)이 빠진다.


---

### Task 10: 은퇴·호출부 교체·트립와이어

**왜 이 태스크가 있나:** Task 1~Task 9가 새 구조(잡 레지스트리·단일 실행기·llm_policy/job_policy·`/status/jobs`)를 세웠지만, 옛 구조의 파일·심볼·CLI·스케줄러 등록·정책 표가 아직 살아 있다. 두 벌이 공존하면 "어느 쪽이 진짜인가"가 코드마다 갈린다(스펙 §2 은퇴 목록 · §9 트립와이어). 이 태스크는 ① 남은 소비처를 새 이름으로 갈아 끼우고(저자·기관 [갱신]·[재검증] → 잡 수동 요청, 신선도 간격 → 메타 기본값, 수동 수확 라우트 → 수확 잡 러너 deps) ② 옛 파일을 지우고 ③ `note_run_policy`를 0052로 DROP하고 ④ 되살아나지 못하게 트립와이어를 박는다.

**전제(코디네이터 판정 R1·R2·R5·R19·R20·R22·R27·R30·R31·R33·R38·R41 · Task 1 인계 3항):**
- `noteRunPolicy` export는 Task 1에서 `@deprecated`로 존치 → 여기서 지우고 `0052`가 DROP. `paused_<p>_until` null = 정지 아님.
- 트립와이어는 **코드 토큰만** 센다(R41) — 주석 줄(trim 뒤 `//`·`*`·`/*`로 시작, `.ps1`은 `#`)은 건너뛴다. 허용 목록 = `src/jobs/ids.ts`(LEGACY_JOB_NAMES) + `src/jobs/registry-meta.ts`(Task 2 `LEGACY_JOB_LABELS` — 옛 잡 라벨 한 벌) 둘뿐(R19).
- 잡 라벨 함수는 Task 2 `jobLabelOf(job: JobId | LegacyJobName)` **하나**(R27) — /status의 `JOB_LABEL` 표·자체 `jobLabel` 함수는 두지 않는다.
- 수동 요청 `requestJobRun`과 정지 판정 `providerPausedFor`는 Task 8 `src/jobs/manual-request.ts` 산출물을 import만 한다(R20·R22·R33) — 반환 `{ queued: true; providerPaused?: "claude" | "codex" }`, 폴백이 받으면 정지 아님. 자체 판정 함수(구 초안 `verifyProviderPaused`)는 만들지 않는다.
- `src/notes/daemon-startup.ts`·`tests/notes/daemon-startup.test.ts`는 Task 7이 재작성해 **존치**한다(R31) — 삭제·gone 목록·Step 1 BLOCKED 조건에서 뺀다.
- `src/notes/select-targets.ts`의 머리 마커 블록(`// ── 잡 레지스트리 큐 술어(T4a) ──` 아래 — Task 4 (T4a)의 `PaperQueue`·`countPaperQueue`·`nextPaperTarget`)은 건드리지 않는다. 옛 심볼 `ModeTargets`·`selectTargetsForMode`만 **심볼 앵커**로 지운다(R30 — "앵커부터 EOF까지" 절단 금지).
- 저자/기관 상태기 running = 열린 `verify.<kind>` 행(`finished_at IS NULL ∧ job = 'verify.<kind>'`, R38) — Task 7이 단위 **시작 시** 버킷 행을 열고 끝날 때 닫는다.

**실측 기준:** 2026-09-23 master `60c29b5` grep. Task 3~Task 9 산출물은 초안 계약(skeleton Interfaces)으로 가정하고, Step 1 인벤토리가 그 가정을 실물로 확인한다(어긋나면 BLOCKED 보고 — 즉흥 수리 금지).

---

#### 삭제·교체 전수표 (grep 실측 · "대체"는 누가 그 일을 넘겨받았나)

| # | 대상(파일·심볼) | 현 소비처(09-23 grep, 삭제 대상 자신 제외) | 대체(Task 번호 · 새 이름) | 이 태스크 처리 |
|---|---|---|---|---|
| 1 | `scripts/weekly-run.ts`(ensureDb·신선도 가드·runWeekly 호출) | `package.json` `ops:weekly` · `scripts/register-task.ps1` weekly 갈래 | 수확 잡이 데몬 안으로(Task 5 `runners/harvest.ts` runRound · Task 3 periodic 판정 · Task 7 기동 만회) | 삭제 + 스크립트·등록부 제거 |
| 2 | `src/ops/weekly-steps.ts` — `buildWeeklySteps`·`recordedWeeklySteps` | `src/app/api/ops/run/route.ts` · `src/ops/run-weekly.ts` · `tests/ops/weekly-steps.test.ts` · `tests/api/harvest-route.test.ts:61,86,110,121,131,163` | 스텝 본문 → Task 5 `JOB_REGISTRY[id].runRound` · recordRun 감싸기 → Task 7 `recordRound` | 삭제 |
| 2b | 같은 파일 — deps 조립 `s2HarvestDeps`·`s2FillDeps`·`authorHarvestDeps`·`cwcHarvestDeps`·`confHarvestDeps`·`githubHarvestDeps`·`runCwcSync` | `src/app/api/harvest/route.ts:9` · `tests/api/harvest-route.test.ts:61` | Task 5 `src/jobs/runners/harvest.ts`(Step 1 ② 확인 — 아니면 Step 11b가 이사) | route import 교체 |
| 3 | `src/ops/weekly-handler.ts` — `weeklyHandler`·`weeklyRunning`·`WeeklySteps`(+`evolution?`)·`WeeklyResult` | `api/ops/run/route.ts` · `run-weekly.ts` · `weekly-steps.ts` · `tests/ops/{weekly-handler,run-weekly,weekly-steps}.test.ts` | 순차 배치 폐지 — 동시 실행 가드는 Task 7 advisory lock, 부분 실패는 Task 5/Task 7 `partial` | 삭제 |
| 4 | `src/ops/run-weekly.ts` — `runWeekly`·`weeklyAllOk` | `api/ops/run/route.ts` · `scripts/weekly-run.ts` · `tests/ops/run-weekly.test.ts` | 묶음 `weekly` 행 폐지(과거 행만 Task 1 LEGACY) | 삭제 |
| 5 | `src/ops/schedule.ts` — `JOB_INTERVAL_DAYS`(+`evolution: 7`·`weekly`·`notes` 키)·`RUNNER_GUARD_DAYS`·`runnerShouldSkip`·`curateDue` | `buildFreshnessCards`(자기 파일) · `src/app/status/page.tsx:7`(RUNNER_GUARD_DAYS) · `scripts/weekly-run.ts:21` · `scripts/note-run.ts:119`(curateDue — Task 7이 걷음) · `tests/ops/schedule.test.ts` | 간격 → Task 2 `JOB_META[id].defaults.intervalDays` · 주기/백오프 → Task 3 `pickNextJob`(periodic)·`backoffUntil` · 6일 가드 → 없음(데몬 기동 만회) | 파생 교체·삭제(`freshnessOf`·신선도 카드 유지, `JobName`=`JobRunName` 별칭, `RunFailure` 유지) |
| 6 | evolution 잔재 | schema enum 값(Task 1 `LEGACY_JOB_NAMES` **존치** 결정) · `JOB_INTERVAL_DAYS.evolution`(#5) · `WeeklySteps.evolution`(#3) · `src/app/status/page.tsx:39` `JOB_LABEL.evolution` · `run-controls.tsx:16` [진화 제안] 버튼(#8) | 과거 행 이름표 → Task 2 `src/jobs/registry-meta.ts` `LEGACY_JOB_LABELS`·`jobLabelOf`(R27) | 삭제·이름표는 `jobLabelOf` 한 함수 import |
| 7 | `src/app/status/note-policy.tsx` | `src/app/status/page.tsx:12`(Task 9가 걷음) · `tests/home/{note-policy-options,note-policy-paused-render}` | Task 9 `llm-policy-card.tsx`·`job-row.tsx` | 삭제 |
| 8 | `src/app/status/run-controls.tsx`([주간 전체]·스텝·[진화 제안]) | `src/app/status/page.tsx:9`(Task 9가 걷음) | Task 9 잡 표 [지금 실행] → Task 8 `POST /api/jobs/[id]/run` | 삭제 |
| 9 | `src/app/api/notes/policy/{route,logic}.ts` — GET·`validatePolicyPatch`·`applyPolicyPatch`·`isResumeRequest` | `src/notes/policy-client.ts`(ENDPOINT) · `tests/api/{notes-policy-validate,notes-policy-run-now}.test.ts` | Task 2 `validateLlmPolicyPatch`·`validateJobPolicyPatch` · Task 8 `/api/jobs/{policy,state,resume}` | 삭제 |
| 10 | `src/app/api/notes/curate-now/route.ts` | `src/app/status/curate-proposals.tsx:82`(fetch) · `tests/api/curate-now.test.ts` | Task 8 `POST /api/jobs/curate/run`(`run:curate`) | 삭제 + fetch 교체 |
| 11 | `src/app/api/ops/run/route.ts` | `run-controls.tsx`(#8) | Task 8 `POST /api/jobs/[id]/run` | 삭제 |
| 12 | `src/notes/run-policy.ts` — `NoteRunPolicy`·`DEFAULT_POLICY`·`policySavePayload`·`inWindow`·`inPolicyWindow`·`shouldRunNow` | note-policy.tsx · policy-client · policy-store · run-opts · `scripts/note-run.ts:118`(Task 7) · tests 5 | Task 2 `LlmPolicy`·`EffectiveJobPolicy` · 창 판정 → Task 3/Task 7 `SchedulerInput.inWindow` | 삭제 |
| 13 | `src/notes/policy-store.ts` — `loadOrInitPolicy`·`consumeRunNow`·`updatePolicy`·`pausePolicy`·`resumePolicy`·`StoredPolicy`·`PolicyPatch`·`PolicyPause` | **Task 10 교체분**: `src/app/api/authors/[id]/{author-identity.ts:18,refresh/logic.ts:18,reverify/logic.ts:19}` · `src/app/api/institutions/[id]/refresh/logic.ts:27` · `src/app/{authors,institutions}/[slug]/page.tsx:7/8` · 기타: api/notes/policy · drain-notes · note-run.ts(Task 7) · tests 5 | Task 2 `loadLlmPolicy`·`saveLlmPolicy`·`pauseProvider`·`resumeProvider`·`requestManual` · **Task 8 `requestJobRun`·`providerPausedFor`(이 태스크는 import만 — R20·R22)** | 삭제 + 저자·기관 교체 |
| 14 | `src/notes/policy-client.ts` — `savePolicy`·`requestRunNow`·`resumeRun`·`PolicyPauseJson` | note-policy.tsx · `tests/notes/policy-client.test.ts` | Task 9 클라 fetch | 삭제 |
| 15 | `src/notes/run-opts.ts` — `RunOpts`·`runOptsFromPolicy` | drain-notes · note-run.ts(Task 7) · tests 2 | Task 2 `EffectiveJobPolicy` + Task 4 (T4a) `JobCtx`(`src/jobs/runners/types.ts`) | 삭제 |
| 16 | `src/notes/stage-mode.ts` — `STAGE_MODES`·`StageMode`·`parseStageMode` (`--stage` CLI) | **Task 10 교체분**: `src/notes/run-budget.ts:21` · `src/notes/select-targets.ts:20` · note-run.ts(Task 7) · tests 2 | Task 7 `--job <id>`(Task 1 `isJobId`) | 삭제 + run-budget·select-targets 축소 |
| 16b | `src/notes/run-budget.ts` — `resolveRunBudget`·`RunBudget`·`RunBudgetInput` | note-run.ts(Task 7) · `tests/notes/run-budget.test.ts` | 잡별 시간당 상한(Task 2 `job_policy.per_hour`) · `readFlag`는 **유지**(`src/notes/llm-provider.ts:9`) | readFlag만 남김 |
| 16c | `src/notes/select-targets.ts` — `ModeTargets`·`selectTargetsForMode`(옛 심볼 둘) | note-run.ts:379,809(Task 7이 걷음) · `tests/notes/select-targets.test.ts:138-301` | Task 4 (T4a) note/suggest `runOne` — `nextPaperTarget`·`countPaperQueue`(같은 파일 **머리** 마커 블록 `// ── 잡 레지스트리 큐 술어(T4a) ──`, R30) | 옛 심볼 둘만 **심볼 앵커**로 삭제 — 머리 마커 블록·`countBacklog`·`selectNoteTargets`·`selectSuggestTargets` 무접촉 |
| 17 | `src/notes/drain-notes.ts` — `drainNotesRound`·`emptyDrainTally`·`DrainJob`·`DrainDeps` | note-run.ts:116(Task 7) · `tests/notes/drain-notes.test.ts` | Task 4 (T4a) `src/jobs/runners/note.ts` `runOne` | 삭제 |
| 18 | `src/notes/note-runner-loop.ts` — `planNextWork`·`mergeSignal`·`parseNotifyPayload`·`LoopSignal`·`lockHealth`·`startSafetyPoll` | note-run.ts:111(Task 7) · `tests/notes/note-runner-loop.test.ts` · `tests/api/curate-now.test.ts:10` | Task 3 `pickNextJob`·`parseSignal` · `lockHealth`·`startSafetyPoll` → Task 3 `src/jobs/daemon-guards.ts`(구 파일엔 재내보내기만 남았다 — 데몬은 새 경로를 import, Task 7) | 삭제 |
| 19 | `src/notes/daemon-startup.ts` — `runDaemonStartup`(+ `tests/notes/daemon-startup.test.ts`) | `scripts/note-run.ts`(Task 7이 재작성한 데몬이 import) | **존치** — Task 7이 파일·테스트를 재작성(`wake`·`LlmProvider[]` 계약, R31) | **무접촉**(삭제·gone 목록·Step 1 BLOCKED 조건에서 제외) |
| 20 | `src/notes/notify.ts` — `notifyCurate` | api/notes/curate-now · `tests/api/curate-now.test.ts` | Task 8 run 라우트(`run:curate`) · `notifyNoteRunner`는 **유지**(`src/ingest/queue.ts:4`·Task 8) | 함수 삭제·머리주석 어휘 갱신 |
| 21 | `package.json` `"ops:weekly"` | — | 없음 | 줄 삭제 |
| 22 | `scripts/register-task.ps1` weekly 갈래(`-Job weekly`·일요일 03:00·`run ops:weekly`) | 운영(코디네이터) | 없음 — 구 작업 해제 안내만(`-TaskName Ah-WeeklyRunner -Remove` · `schtasks /Delete`) | 재작성 |
| 23 | 저자/기관 `runNowRequested`(`updatePolicy(tx, { runNowRequested: true })`) | `src/app/api/authors/[id]/refresh/logic.ts:48` · `reverify/logic.ts:33` · `src/app/api/institutions/[id]/refresh/logic.ts:44,54` | Task 8 `requestJobRun(tx, "verify.author"|"verify.institution")`(= Task 2 `requestManual` + NOTIFY `run:<jobId>`) — 이 태스크가 호출부를 바꾼다 | 교체 |
| 23b | 응답 `{ ok, policyVerifyLimit, warning? }`·`VERIFY_BUDGET_ZERO_WARNING`·`BUDGET_ZERO_WARNING`·`EntityRefreshInput.policyVerifyLimit`·`RunNowOk.policyVerifyLimit` | author-identity·institution-api·entity-refresh-{state,client}·author-refresh-state·페이지 2·tests 7 | 수동 요청은 켜짐·창·상한을 무시(Task 3 규칙)하므로 "예산 0" 경고는 무의미 → **공급자 정지 경고** `PROVIDER_PAUSED_WARNING`·`providerPaused`(Task 8 `providerPausedFor` = 데몬과 같은 `routeProvider` — 폴백이 받으면 정지 아님, R33) | 교체 |
| 23c | 상태기 running 재료 `eq(jobRuns.job, "notes") ∧ startedAt > requested_at` | `src/classify/lens-queries.ts:815-824,1118-1123` · tests 2 | 새 술어 = `job = 'verify.<kind>' ∧ finished_at IS NULL`(Task 7이 단위 **시작 시** 시간 버킷 행을 열고 끝날 때 닫는다 — `recordUnitStart`/`recordUnitEnd`, R38. 버킷은 시간당 1행이라 요청 시각과 비교하지 않는다) | 교체 |
| 24 | `noteRunPolicy` 표 export + `note_run_policy` 표 | `src/db/schema.ts`(Task 1 deprecated 존치) · policy-store(#13) · `tests/db/journey-schema.test.ts:15,72-86` · tests/api 3(#23) | Task 1 `llm_policy`·`job_policy`(0051 백필) | export 삭제 + **0052 DROP** |
| 25 | `page.tsx` 대기열 hint의 `--stage`·'노트 배치 정책' · `JOB_LABEL` | `src/app/status/page.tsx:30-42,106,113,114,118,122,130,140` | Task 9 잡 관리 · Task 7 `--once --job` · Task 2 `jobLabelOf`(R27) | 문구 교체(Task 9가 이미 바꾼 줄은 건너뜀) |
| 26 | 옛 트립와이어 | `tests/notes/stage-names.test.ts:9,25,29`(ModeTargets·`--stage` 서술) | Task 10 `tests/jobs/retired-names.test.ts` | 주석 갱신 |

**테스트 삭제(15파일):** `tests/ops/{weekly-steps,weekly-handler,run-weekly}.test.ts` · `tests/notes/{run-policy,policy-store,policy-client,run-opts,stage-mode,drain-notes,note-runner-loop}.test.ts` · `tests/api/{curate-now,notes-policy-run-now,notes-policy-validate}.test.ts` · `tests/home/note-policy-options.test.ts` · `tests/home/note-policy-paused-render.test.tsx` (09-23 실측 it 125개 — 구 130에서 `tests/notes/daemon-startup.test.ts` 5를 뺐다: 그 파일은 Task 7이 재작성해 존치(R31). Task 4·Task 7이 먼저 지운 것은 `--ignore-unmatch`로 흡수.)

**테스트 갱신(16파일):** `tests/ops/schedule.test.ts`(재작성) · `tests/api/harvest-route.test.ts` · `tests/notes/run-budget.test.ts`(재작성) · `tests/notes/select-targets.test.ts`(137~300행 제거) · `tests/api/{author-refresh,author-reverify,institution-refresh}.test.ts` · `tests/home/{author-refresh-state,entity-refresh-state,author-labels}.test.ts` · `tests/home/author-refresh-button-render.test.tsx` · `tests/classify/{lens-queries-author,lens-queries-institution}.test.ts` · `tests/db/journey-schema.test.ts` · `tests/notes/stage-names.test.ts`(주석) · `tests/notes/failure-cooldown.test.ts`(머리주석 1줄 — "OS 60분 틱", R41).

**테스트 신설(1):** `tests/jobs/retired-names.test.ts`. (`requestJobRun` 단위 테스트는 Task 8 소유.)

---

**Files:**
- Create:
  - `drizzle/0052_drop_note_run_policy.sql` + `drizzle/meta/0052_snapshot.json` + `drizzle/meta/_journal.json`(idx 52) — `npm run db:generate` 산출
  - `tests/jobs/retired-names.test.ts`
- Modify(소스):
  - `src/app/api/authors/[id]/author-identity.ts` — import(`:18` `import type { StoredPolicy } from "@/notes/policy-store";`) · 머리주석 `:4`(앵커 `같은 예산 0 경고를 쓰므로`) · `:72-83`(앵커 `/** 스펙 §7 응답 warning 문구 — 예산 0이면`부터 `runNowResponse` 함수 끝)
  - `src/app/api/authors/[id]/refresh/logic.ts` · `src/app/api/authors/[id]/reverify/logic.ts` · `src/app/api/institutions/[id]/refresh/logic.ts` — 전체 재작성(아래 코드)
  - `src/app/api/authors/[id]/refresh/route.ts:5` · `src/app/api/institutions/[id]/refresh/route.ts:5` · `src/app/api/authors/[id]/reverify/route.ts:3` — 주석 1줄
  - `src/app/api/institutions/institution-api.ts:20`(앵커 `isUuid, runNowResponse, VERIFY_BUDGET_ZERO_WARNING, type RunNowResponse,`)
  - `src/app/entity-refresh-state.ts:3,5,26,37-39,66` · `src/app/authors/author-refresh-state.ts:7,19` · `src/app/entity-refresh-client.ts:8-9` · `src/app/entity-refresh-button.tsx:11-12,78` · `src/app/authors/author-client.ts:3,13,25`
  - `src/app/authors/[slug]/page.tsx:7,40,48` · `src/app/institutions/[slug]/page.tsx:8,39,48`
  - `src/classify/lens-queries.ts` — `:12`(drizzle import의 `gt` — 다른 사용 0이면 제거) · `:815-816`(주석) · `:822` · `:1118`(주석) · `:1121`
  - `src/ops/schedule.ts` — 전체 재작성
  - `src/app/status/page.tsx` — `:7`(RUNNER_GUARD_DAYS import) · `:154-155` · `:30-42`(JOB_LABEL 표 삭제 → `jobLabelOf`, R27) · `:77` · `:106,113,114,118,122,130,140` hint·주석 (Task 9 이후 남은 앵커만)
  - `src/app/api/harvest/route.ts:9,20` · (조건부 Step 11b) `src/jobs/runners/harvest.ts`
  - `src/notes/run-budget.ts` — 전체 재작성(readFlag만) · `src/notes/select-targets.ts` — `:8,13-14,18,20` + 옛 심볼 둘(`/** 한 회차가 실제로 손댈 대상` 머리주석 ~ `selectTargetsForMode` 닫는 `}`) **심볼 앵커** 삭제 — 머리 마커 블록(`// ── 잡 레지스트리 큐 술어(T4a) ──` 아래, Task 4 (T4a))는 보존(R30) · `src/notes/notify.ts` — 머리주석 `:2-3` + `notifyCurate` 블록 삭제
  - `src/app/status/curate-proposals.tsx`(Task 9 이동 뒤 경로 — Step 1 ⑥) `:16,82,84-88`
  - `scripts/register-task.ps1` — 전체 재작성 · `package.json:16`
  - `src/db/schema.ts` — `noteRunPolicy` 블록(Task 1 deprecated 3줄 포함) 삭제 · `:230` · `:989-990` · `:1045`("OS 60분 틱") · Task 1 주석 `// note_run_policy(위)를 대체한다.` · `:1170`
  - 주석 현행화(Step 15 표): `src/ingest/harvest.ts:97-98,110,158` · `src/institutions/seed.ts:10` · `src/ingest/github.ts:104` · `src/classify/entity-description.ts:5` · `src/classify/enrich-targets.ts:159` · `src/notes/prompts.ts:145` · `src/notes/suggest-input.ts:1` · `src/notes/claude-args.ts:4` · `src/notes/run-enrich.ts:9,127` · `src/classify/section-write.ts:125` · `src/app/entity-sections-client.ts:2` · `src/app/section-editor.tsx:35` · `src/curate/candidates.ts:73` · `src/curate/run.ts:110` · `src/notes/failure-cooldown.ts:5` · `tests/notes/failure-cooldown.test.ts:4` · (Task 8이 안 고쳤으면) `src/ops/job-runs.ts:125-128` · (남았으면 — 위생, 트립와이어 조건 아님) Task 2 `src/jobs/registry-meta.ts`·Task 8 `src/ops/job-runs.ts`의 `JOB_INTERVAL_DAYS` 언급 주석
- Delete: 전수표 #1·#2·#3·#4·#7·#8·#9·#10·#11·#12·#13·#14·#15·#16·#17·#18 소스 17파일 + 테스트 15파일(위 목록). **#19 `src/notes/daemon-startup.ts`·그 테스트는 삭제하지 않는다**(Task 7 존치 — R31).
- Test: 위 "삭제·갱신·신설" 목록 전부.
- **무접촉(의도된 제외):** `docs/**`(Task 11) · `src/ops/job-runs.ts` 본문(Task 8 소유 — 주석 4줄만 조건부) · `scripts/note-run.ts`(Task 7 소유 — Step 1 ⑧ 확인만) · `src/notes/daemon-startup.ts`·`tests/notes/daemon-startup.test.ts`(Task 7 소유 존치 — R31) · `src/notes/select-targets.ts`의 머리 마커 블록(Task 4 (T4a) — R30) · `drizzle/0051_job_runner.sql`(Task 1) · `src/notes/failure-cooldown.ts` 본문(Task 3이 `failureWaitMs` 재사용 — 머리주석 1줄만 Step 15) · `src/app/authors/author-labels.ts` `reverifyMessage`(응답 warning을 그대로 싣는 형상 불변).

**Interfaces:**
- Consumes:
  - Task 1 `src/jobs/ids.ts`: `JOB_IDS` · `type JobId` · `LEGACY_JOB_NAMES` · `type LegacyJobName` · `type JobRunName` · `isJobId` / `src/db/schema.ts`: `jobPolicy`(`jobId`·`manualRequestedAt`) · `llmPolicy` · deprecated `noteRunPolicy`(여기서 삭제)
  - Task 2 `src/jobs/registry-meta.ts`: `JOB_META`(`label`·`usesProvider`·`defaults.intervalDays`) · `jobLabelOf(job: JobId | LegacyJobName): string`(R27 — 리포의 잡 라벨 함수 한 개) · `LEGACY_JOB_LABELS: Record<LegacyJobName, string>`(R19 — 트립와이어 허용 근거, 직접 조회는 안 한다) / `src/jobs/policy.ts`: `pauseProvider(db, provider, until)`(테스트 시드) · `requestManual(db, jobId)`(Task 8 경유로만)
  - Task 6 `src/jobs/registry.ts`: `JOB_REGISTRY` · `type JobCtx`(재수출 — 정본 Task 4 (T4a) `src/jobs/runners/types.ts`)
  - Task 4 (T4a) `src/notes/select-targets.ts` 머리 마커 블록: `PaperQueue`·`countPaperQueue`·`nextPaperTarget`(보존만 — 이 태스크는 읽지도 고치지도 않는다, R30)
  - Task 5 `src/jobs/runners/harvest.ts`: `s2HarvestDeps` · `s2FillDeps` · `authorHarvestDeps` · `cwcHarvestDeps` · `confHarvestDeps` · `githubHarvestDeps` · `runCwcSync`(없으면 Step 11b가 이사)
  - Task 7: `scripts/note-run.ts`가 #12~#18 모듈·`curateDue`·`selectTargetsForMode`·`resolveRunBudget`을 import하지 않음(`@/notes/daemon-startup`은 import한다 — 존치, R31) · CLI `--once`·`--job <id>` · `src/jobs/run-record.ts` `recordUnitStart`/`recordUnitEnd`(R38 — 단위 진행 중엔 그 잡의 시간 버킷 행 `finished_at`이 null)
  - Task 8: `src/jobs/manual-request.ts` `requestJobRun(db: Db, jobId: JobId, deps?: RequestJobRunDeps): Promise<{ queued: true; providerPaused?: LlmProvider }>`(R20 — 트랜잭션 핸들 `tx`를 넘겨도 된다) · `providerPausedFor(db: Db, jobId: JobId, now?: Date): Promise<LlmProvider | null>`(R22 — 받을 공급자가 없을 때만 주 공급자, 폴백이 받으면 null) · `POST /api/jobs/[id]/run`(202) · Task 3 `parseSignal`이 `run:<jobId>`를 읽음
  - Task 9: `/status/page.tsx`가 note-policy·run-controls를 import하지 않음
- Produces:
  - `src/ops/schedule.ts`: `type JobName = JobRunName` · `RunFailure` · `freshnessOf` · `FRESHNESS_SOURCES` · `FreshnessSource` · `SOURCE_LABEL` · `FreshnessCard` · `buildFreshnessCards(lastOkBySource, now)` · **신설** `freshnessIntervalDays(source)` — 삭제: `JOB_INTERVAL_DAYS`·`RUNNER_GUARD_DAYS`·`runnerShouldSkip`·`curateDue`
  - `src/app/api/authors/[id]/author-identity.ts`: `PROVIDER_PAUSED_WARNING`(재수출) · `type RunNowResponse = { ok: true; warning?: string }` · `runNowResponse(queued: { providerPaused?: LlmProvider }): RunNowResponse`(판정은 `providerPaused != null`) — 자체 정지 판정 함수는 없다(R33: 상세 페이지는 Task 8 `providerPausedFor`를 직접 부른다)
  - `src/app/entity-refresh-state.ts`: `EntityRefreshInput.providerPaused: boolean`(구 `policyVerifyLimit` — 페이지가 `(await providerPausedFor(db, "verify.<kind>")) != null`로 채운다) · `PROVIDER_PAUSED_WARNING`(구 `BUDGET_ZERO_WARNING`) · `RUNNER_TIMING_NOTE`(문구 갱신)
  - `src/classify/lens-queries.ts`: `AuthorDetail.runnerActiveSinceRequest`·`InstitutionDetail.runnerActiveSinceRequest`(이름 유지) = 요청 있음 ∧ 열린 `verify.<kind>` 행 존재(R38)
  - `src/app/entity-refresh-client.ts`: `type RunNowOk = { ok: true; warning?: string }`
  - `src/notes/run-budget.ts`: `readFlag`만 · `src/notes/select-targets.ts`: `selectTargetsForMode`·`ModeTargets` 제거(머리 마커 블록 그대로) · `src/notes/notify.ts`: `notifyCurate` 제거
  - `drizzle/0052_drop_note_run_policy.sql`: `DROP TABLE "note_run_policy" CASCADE;`
  - `tests/jobs/retired-names.test.ts`: `FORBIDDEN`·`LEGACY`·`LEGACY_HOLDERS`·`isCommentLine`(R41 — 주석 줄 제외)·gone 목록(32개 — daemon-startup 둘 제외)

---

- [ ] **Step 0: 기준선**

```bash
git branch --show-current                 # 기대: job-runner
git status --short                        # 기대: ?? .claude/ · ?? output/ · ?? .superpowers/ 만(Task 9까지 커밋 완료)
npx tsc --noEmit                          # 기대: 무출력
npx vitest run --maxWorkers=4 2>&1 | tail -4   # 파일·테스트 수를 적어 둔다(마지막 Step 대조용)
git ls-files --eol src/ops/schedule.ts    # 기대: i/lf w/crlf — core.autocrlf=true라 LF로 써도 인덱스는 LF
```

- [ ] **Step 1: 인벤토리 — Task 3~Task 9 이사 완료 확인(어긋나면 BLOCKED)**

```bash
# ① 은퇴 모듈을 아직 import하는 곳(src·scripts)
grep -rnE "from ['\"](@/ops/(weekly-steps|weekly-handler|run-weekly)|@/notes/(run-policy|policy-store|policy-client|run-opts|stage-mode|drain-notes|note-runner-loop)|\./(weekly-steps|weekly-handler|run-weekly|run-policy|policy-store|policy-client|run-opts|stage-mode|drain-notes|note-runner-loop|note-policy|run-controls))['\"]" src scripts
```
(`daemon-startup`은 목록에 없다 — Task 7이 재작성해 존치하고 `scripts/note-run.ts`가 import한다, R31.)
기대: 아래 둘 중 하나에 속하는 줄만.
- (a) 삭제 대상 파일 **자신** 안의 줄(`scripts/weekly-run.ts`·`src/ops/{run-weekly,weekly-steps}.ts`·`src/app/api/ops/run/route.ts`·`src/app/api/notes/policy/*`·`src/app/status/note-policy.tsx`·`src/notes/{policy-store,policy-client,run-opts,drain-notes}.ts`).
- (b) Task 10이 고칠 자리: `src/app/api/authors/[id]/{author-identity.ts,refresh/logic.ts,reverify/logic.ts}` · `src/app/api/institutions/[id]/refresh/logic.ts` · `src/app/{authors,institutions}/[slug]/page.tsx` · `src/app/api/harvest/route.ts` · `src/notes/{run-budget,select-targets}.ts`.
- **그 밖(`scripts/note-run.ts`·`src/app/status/page.tsx`·`src/jobs/**` 등)이 나오면 멈추고 코디네이터에 "Task 7/Task 9 이사 누락: <줄>"로 보고.**

```bash
# ② 수확 deps 위치(Task 5)
grep -n "ops/weekly-steps" src/jobs -r ; grep -nE "export (const|function) (s2HarvestDeps|s2FillDeps|authorHarvestDeps|cwcHarvestDeps|confHarvestDeps|githubHarvestDeps|runCwcSync)" src/jobs/runners/harvest.ts
```
기대 A: 첫 grep 0줄 + 둘째 grep 7줄 → Step 11b 건너뜀. 기대 B: 첫 grep이 `src/jobs/runners/harvest.ts`의 import 1줄 + 둘째 0줄 → Step 11b 수행. 그 밖이면 BLOCKED.

```bash
# ③ 죽을 심볼의 남은 사용처
grep -rnE "\b(selectTargetsForMode|ModeTargets|resolveRunBudget|curateDue|runnerShouldSkip|notifyCurate|parseNotifyPayload|planNextWork)\b" src scripts
```
기대: 정의(`src/notes/{select-targets,run-budget,note-runner-loop,notify}.ts`·`src/ops/schedule.ts`)·삭제 대상 파일·**주석**(`src/curate/candidates.ts:73`·`src/curate/run.ts:110`·`src/notes/stage-mode.ts`·`src/notes/select-targets.ts` 머리 마커 블록의 "구 selectTargetsForMode" 서술)뿐. `scripts/note-run.ts`·`src/jobs/**`의 **코드** 사용이 나오면 BLOCKED. (`runDaemonStartup`은 존치 심볼이라 세지 않는다 — R31.)

```bash
# ④ 구 잡 이름 값·화면 라벨
grep -rnE "([\"'])(evolution|weekly)\1|\b(evolution|weekly)\??\s*:|\.evolution\b|진화 제안" src scripts
```
기대: `src/jobs/ids.ts`(LEGACY_JOB_NAMES) · `src/ops/schedule.ts:13,21` · `src/app/status/page.tsx:31,39`(JOB_LABEL — Task 9가 남겼으면) · 삭제 대상 파일. **그 밖(예: Task 9 `src/app/status/jobs/history-table.tsx`의 구 라벨 맵)** 이 나오면 그 파일·줄을 적어 둔다 → Step 14c에서 Task 2 `jobLabelOf` 호출로 교체(R27).

```bash
# ④b 잡 라벨 표·함수 여러 벌(R27 — 리포의 잡 라벨 함수는 registry-meta jobLabelOf 하나)
grep -rnE "\b(const|let) (JOB_LABEL|LEGACY_JOB_LABEL)\b|function (jobLabel|runJobLabel)\b|(jobLabel|runJobLabel) = " src --include=*.ts --include=*.tsx | grep -v "src/jobs/registry-meta.ts"
```
기대: `src/app/status/page.tsx`의 `const JOB_LABEL`(Task 9가 남겼으면)뿐 — 그 밖의 줄도 적어 둔다 → Step 14c에서 지우고 `jobLabelOf`로.

```bash
# ⑤ /status 잔여(Task 9 이후)
grep -nE "RUNNER_GUARD_DAYS|JOB_LABEL|--stage|노트 배치 정책|수동 실행 → LLM 판정|runNowRequested|NotePolicy|RunControls" src/app/status/page.tsx
```
기대: `NotePolicy`·`RunControls` **0줄**(있으면 BLOCKED — Task 9 "/status 축소" 미완). 나머지는 남은 것만 Step 10·14b에서 고친다(없는 앵커는 건너뜀).

```bash
# ⑥ 큐레이터 카드 위치(Task 9 이동)
grep -rln "api/notes/curate-now" src
# ⑦ Task 1 존치 확인
grep -n "noteRunPolicy\|note_run_policy" src/db/schema.ts
# ⑧ 데몬 본체 잔여(Task 7)
grep -nE -- "--stage|runNowRequested|note_run_policy|noteRunPolicy|drain_(notes|batch|curate)|STAGE_MODES|weekly-run|runWeekly" scripts/note-run.ts
```
⑥ 기대: 1파일(`src/app/status/curate-proposals.tsx` 또는 Task 9가 옮긴 `src/app/status/jobs/…`) — 그 경로를 Step 14a에 쓴다. 0파일이면 Task 9가 이미 바꿨으니 14a 건너뜀.
⑦ 기대: `export const noteRunPolicy = pgTable("note_run_policy", {` 1줄 + 주석 줄(`:989-990`, Task 1 `@deprecated` 3줄, Task 1 `// note_run_policy(위)를 대체한다.`).
⑧ 기대: 0줄. **주석** 줄만 나오면 Step 15 표의 치환 규칙(`--stage X` → `--job X`, `runNowRequested` → `job_policy.manual_requested_at`, `drain_*` → `pickNextJob`)으로 그 줄을 고친다(트립와이어는 주석을 세지 않지만 — R41 — 죽은 이름을 가리키는 주석은 현행화한다). **코드** 줄이면 BLOCKED.

```bash
# ⑨ Task 4 (T4a) 큐 헬퍼 — select-targets.ts 머리 마커 블록(R30, 이 태스크는 보존만)
grep -n "// ── 잡 레지스트리 큐 술어(T4a) ──" src/notes/select-targets.ts
grep -cE "^export (type PaperQueue|async function (countPaperQueue|nextPaperTarget))\b" src/notes/select-targets.ts
# ⑩ Task 7 버킷 행 열기·닫기(R38) — 저자/기관 running 술어(Step 8)의 전제
grep -nE "export (async )?function recordUnit(Start|End)\b" src/jobs/run-record.ts
```
⑨ 기대: 마커 1줄 + `3`. 셋은 있는데 마커가 0줄이면(블록이 다른 자리에 있다) 그대로 진행한다 — Step 14의 삭제는 옛 심볼 두 개만 이름으로 찾아 자르므로 블록 위치에 기대지 않는다(보고에 한 줄 적는다). 셋이 없으면 BLOCKED("Task 4 큐 헬퍼 미산출").
⑩ 기대: 2줄. 없으면 BLOCKED("Task 7 R38 미반영 — 단위 진행 중 행이 열리지 않으면 running 술어가 영영 거짓").

- [ ] **Step 2: 트립와이어 먼저(실패 테스트) — `tests/jobs/retired-names.test.ts`**

```ts
/**
 * 은퇴 이름 트립와이어(실행 구조 리뉴얼 Task 10 · 스펙 §2 은퇴·§9) — 주간 배치(weekly-run·runWeekly)·note_run_policy·
 * evolution 잡·`--stage` CLI·데몬 구 판정 어휘(drain_*)·STAGE_MODES가 src·scripts의 **코드**로 되돌아오지 않게 훑는다.
 * 관례는 tests/notes/stage-names.test.ts다(정규식 한 줄이 계약). 다른 점 하나 — **주석 줄은 세지 않는다**(코디네이터
 * 판정 R41): trim 뒤 `//`·`*`·`/*`로 시작하는 줄(.ps1은 `#`)은 건너뛴다. 역사 주석("구 노트 러너 정책 표를 대체한다")은
 * 되살아남이 아니라 기록이고, 그것까지 막으면 고치는 사람이 뜻을 잃은 주석을 남기게 된다. 되살아남은 언제나 **코드
 * 토큰**(문자열 리터럴·식별자·속성 접근·CLI 인자 문자열·JSX 텍스트)으로 온다.
 *
 * 범위 밖(의식적):
 *   · tests/ — 과거 job_runs 행('weekly'·'evolution'·'notes')을 심는 테스트가 정당하게 구 값을 쓴다.
 *   · drizzle/*.sql — 0051 백필이 note_run_policy를 읽고 0052가 DROP한다(마이그레이션은 역사다).
 *   · docs/ — Task 11 소유(ARCHITECTURE §5 배너의 구/신 대응표).
 *   · LEGACY_HOLDERS(src/jobs/ids.ts LEGACY_JOB_NAMES · src/jobs/registry-meta.ts LEGACY_JOB_LABELS) — 과거 행을 읽고 이력
 *     화면에 이름을 붙이려면 값이 남아야 한다(판정 R5·R19). 두 파일에 허용하는 것은 LEGACY 정규식뿐이고 FORBIDDEN은
 *     여기서도 0이다.
 *   · 줄 끝 주석(`코드 // note_run_policy`)은 주석으로 치지 않는다 — 문자열 안의 `//`(URL)와 가를 수 없어서다.
 *     그런 주석은 제 줄로 올린다.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import { createTestDb } from "../helpers/db";

const ROOTS = ["src", "scripts"];
// .ps1 포함: 스케줄러 등록 스크립트(register-task.ps1)가 note_run_policy·주간 러너를 **코드**(인자·설명 문자열)로 말하던 자리다.
const EXTS = new Set([".ts", ".tsx", ".mts", ".mjs", ".ps1"]);

// skeleton 금지어 + 이 태스크가 지운 상수 셋(JOB_INTERVAL_DAYS·RUNNER_GUARD_DAYS·runnerShouldSkip — 간격 표 두 벌과
// 주간 가드가 되살아나는 경로). `--stage\b`는 stage-names의 `--pass\b`와 같은 이유로 앞에 \b를 걸지 않는다.
const FORBIDDEN =
  /\b(note_run_policy|noteRunPolicy|runNowRequested|runWeekly|drain_notes|drain_batch|drain_curate|STAGE_MODES|JOB_INTERVAL_DAYS|RUNNER_GUARD_DAYS|runnerShouldSkip)\b|weekly-run|ops:weekly|--stage\b/g;

// 은퇴한 잡 이름의 **값** — 문자열 리터럴 · 객체 키 · `.evolution` 접근 · 화면 라벨.
const LEGACY = /(["'])(evolution|weekly)\1|\b(evolution|weekly)\??\s*:|\.evolution\b|진화 제안/g;
const LEGACY_HOLDERS = new Set([path.join("src", "jobs", "ids.ts"), path.join("src", "jobs", "registry-meta.ts")]);

// 주석 줄(판정 R41). `*`는 JSDoc 본문 줄. TS의 `#`는 private 필드라 .ps1에서만 주석으로 본다.
const COMMENT_START = /^\s*(\/\/|\/\*|\*)/;
const PS1_COMMENT_START = /^\s*#/;
function isCommentLine(rel: string, line: string): boolean {
  return COMMENT_START.test(line) || (rel.endsWith(".ps1") && PS1_COMMENT_START.test(line));
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (EXTS.has(path.extname(e.name))) out.push(p);
  }
  return out;
}

function scan(re: RegExp, skip: (rel: string) => boolean): string[] {
  const root = process.cwd();
  const hits: string[] = [];
  for (const rel of ROOTS.flatMap((r) => walk(path.join(root, r))).map((p) => path.relative(root, p))) {
    if (skip(rel)) continue;
    fs.readFileSync(path.join(root, rel), "utf8").split("\n").forEach((line, i) => {
      if (isCommentLine(rel, line)) return;
      for (const m of line.matchAll(re)) hits.push(`${rel}:${i + 1}: ${m[0]}`);
    });
  }
  return hits;
}

describe("은퇴 이름 트립와이어(실행 구조 리뉴얼)", () => {
  it("주석 줄 판정(R41) — 주석은 건너뛰고 코드 토큰은 센다", () => {
    expect(isCommentLine("src/a.ts", "  // note_run_policy(위)를 대체한다")).toBe(true);
    expect(isCommentLine("src/a.ts", " * 구 runNowRequested 플래그")).toBe(true);
    expect(isCommentLine("src/a.ts", "/** JOB_INTERVAL_DAYS 파생 */")).toBe(true);
    expect(isCommentLine("scripts/x.ps1", "# note_run_policy가 결정")).toBe(true);
    expect(isCommentLine("src/a.ts", '  runNowRequested: boolean("run_now_requested"), // 웹 "지금 실행"')).toBe(false);
    expect(isCommentLine("src/a.ts", '  hint: "npm run notes:run -- --stage suggest",')).toBe(false);
    expect(isCommentLine("scripts/x.ps1", '  $Argument = "run ops:weekly"')).toBe(false);
  });

  it("src·scripts의 코드에 은퇴 이름이 0건", () => {
    expect(scan(FORBIDDEN, () => false)).toEqual([]);
  });

  it("은퇴 잡 이름의 값(evolution·weekly)은 LEGACY_HOLDERS 밖 코드에서 0건", () => {
    expect(scan(LEGACY, (rel) => LEGACY_HOLDERS.has(rel))).toEqual([]);
  });

  // 삭제 계약 — 이름 정리가 아니라 파일 자체가 사라졌다(stage-names.test.ts `gone`과 같은 관례).
  // src/notes/daemon-startup.ts·그 테스트는 목록에 없다 — Task 7이 재작성해 존치한다(판정 R31).
  it("구 파일이 되살아나지 않는다", () => {
    const gone = [
      "scripts/weekly-run.ts",
      "src/ops/weekly-steps.ts", "src/ops/weekly-handler.ts", "src/ops/run-weekly.ts",
      "src/app/status/note-policy.tsx", "src/app/status/run-controls.tsx",
      "src/app/api/notes/policy/route.ts", "src/app/api/notes/policy/logic.ts",
      "src/app/api/notes/curate-now/route.ts", "src/app/api/ops/run/route.ts",
      "src/notes/run-policy.ts", "src/notes/policy-store.ts", "src/notes/policy-client.ts", "src/notes/run-opts.ts",
      "src/notes/stage-mode.ts", "src/notes/drain-notes.ts", "src/notes/note-runner-loop.ts",
      "tests/ops/weekly-steps.test.ts", "tests/ops/weekly-handler.test.ts", "tests/ops/run-weekly.test.ts",
      "tests/notes/run-policy.test.ts", "tests/notes/policy-store.test.ts", "tests/notes/policy-client.test.ts",
      "tests/notes/run-opts.test.ts", "tests/notes/stage-mode.test.ts", "tests/notes/drain-notes.test.ts",
      "tests/notes/note-runner-loop.test.ts",
      "tests/api/curate-now.test.ts", "tests/api/notes-policy-run-now.test.ts", "tests/api/notes-policy-validate.test.ts",
      "tests/home/note-policy-options.test.ts", "tests/home/note-policy-paused-render.test.tsx",
    ];
    expect(gone.filter((f) => fs.existsSync(path.join(process.cwd(), f)))).toEqual([]);
  });

  it("package.json에 주간 러너 스크립트가 없다(ops:weekly 은퇴 — 수확은 데몬 잡)", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(Object.keys(pkg.scripts)).not.toContain("ops:weekly");
    expect(Object.values(pkg.scripts).filter((v) => v.includes("weekly-run"))).toEqual([]);
  });

  it("전 마이그레이션 적용 뒤 note_run_policy 표가 없다(0052 DROP — 백필은 0051이 먼저 했다)", async () => {
    const db = await createTestDb();
    const r = await db.execute<{ table_name: string }>(
      sql`select table_name from information_schema.tables where table_name = 'note_run_policy'`,
    );
    expect(r.rows).toEqual([]);
  });
});
```

Run: `npx vitest run tests/jobs/retired-names.test.ts`
기대: **FAIL 5/6**(주석 줄 판정 1건만 PASS) — ② 코드 히트 목록에 `src\app\api\authors\[id]\refresh\logic.ts:48: runNowRequested`·`src\app\status\page.tsx:7: RUNNER_GUARD_DAYS`(Task 9가 남겼으면)·`src\app\entity-refresh-button.tsx:78: --stage`·`src\ops\schedule.ts:…: JOB_INTERVAL_DAYS`·`src\db\schema.ts:…: noteRunPolicy`·`scripts\register-task.ps1:…: ops:weekly`(인자 문자열) 등 — `#`·`//`·`*` 주석 줄은 목록에 없다 ③ `src\ops\schedule.ts:…: evolution:`·`src\app\status\page.tsx:39: evolution:`(Task 9가 남겼으면) ④ gone에 `scripts/weekly-run.ts` 등 ⑤ `ops:weekly` ⑥ `rows`에 `{ table_name: "note_run_policy" }`. **커밋하지 않는다**(Step 18에서 초록과 함께).

- [ ] **Step 3: Task 8 계약 확인 — `requestJobRun`·`providerPausedFor`(판정 R20·R22·R33 · 이 태스크는 import만)**

`src/jobs/manual-request.ts`는 **Task 8 산출물**이다:
- `requestJobRun(db, jobId, deps?) → Promise<{ queued: true; providerPaused?: "claude" | "codex" }>` — `job_policy.manual_requested_at` 표지 + NOTIFY `run:<jobId>`. 그 잡을 받을 공급자가 없으면(주 공급자 정지 ∧ (폴백 끔 ∨ 반대편도 정지)) `providerPaused`에 주 공급자를 싣는다.
- `providerPausedFor(db, jobId, now?) → Promise<"claude" | "codex" | null>` — 같은 판정을 요청 없이. 데몬과 같은 Task 3 `routeProvider`라 **폴백이 받으면 null**이다.

이 태스크는 새로 만들지 않는다 — 저자·기관 API는 `requestJobRun`, 상세 페이지는 `providerPausedFor`를 import만 한다(구 초안의 `verifyProviderPaused` 같은 자체 판정은 폴백을 무시해 데몬과 갈린다 — R33).

```bash
grep -nE "export async function (requestJobRun|providerPausedFor)\b" src/jobs/manual-request.ts   # 기대: 2줄
grep -n "providerPaused?: LlmProvider" src/jobs/manual-request.ts                                   # 기대: 1줄(반환 형상 — boolean이면 BLOCKED)
```
없거나 형상이 다르면 BLOCKED("Task 8 manual-request 계약 불일치: <줄>"). 트랜잭션 핸들(`tx`)을 첫 인자로 넘긴다 — Task 8 도크가 허용을 명시했고(NOTIFY는 커밋 때 나간다), 구 `updatePolicy(tx, …)`가 같은 `Db` 형으로 컴파일됐다.

(구 Step 4는 Task 8로 이관 — 번호는 유지한다.)

- [ ] **Step 5: 실패 테스트 — 저자·기관 API가 잡 수동 요청을 세운다**

`tests/api/author-refresh.test.ts` (Edit):
- `:3` ` * (profile_refresh_requested_at) + runNowRequested true. 검증: uuid → 존재 → identity_checked_at NOT NULL` → ` * (profile_refresh_requested_at) + 잡 수동 요청(job_policy verify.author). 검증: uuid → 존재 → identity_checked_at NOT NULL`
- `:4` ` * (아니면 409 "최초 검증 대기"). 응답 warning은 정책 verifyLimitPerRun 0일 때만.` → ` * (아니면 409 "최초 검증 대기"). 응답 warning은 그 잡을 받을 공급자가 없을 때만(주 공급자 한도 정지 ∧ 폴백도 막힘 — 실행 구조 리뉴얼 Task 10).`
- `:10-11` `import { authors, noteRunPolicy } from "@/db/schema";` + `import { updatePolicy } from "@/notes/policy-store";` → `import { authors, jobPolicy } from "@/db/schema";` + `import { pauseProvider } from "@/jobs/policy";`
- `:13` `import { VERIFY_BUDGET_ZERO_WARNING } from "@/app/api/authors/[id]/author-identity";` → `import { PROVIDER_PAUSED_WARNING } from "@/app/api/authors/[id]/author-identity";`
- `:33-36` `policyRow` 함수 전체 →
```ts
/** 잡 verify.author의 정책 행 — 수동 요청 표지(manual_requested_at)가 사는 곳. 요청 전엔 행이 없다(upsert로 생긴다). */
async function manualRow(db: TestDb) {
  const [row] = await db.select().from(jobPolicy).where(eq(jobPolicy.jobId, "verify.author"));
  return row;
}
```
- `describe("requestProfileRefresh — 버튼 = 플래그 + runNowRequested", () => {` → `describe("requestProfileRefresh — 버튼 = 플래그 + 잡 수동 요청(verify.author)", () => {`
- `    // 정책 행은 생기지도 않는다(updatePolicy는 행을 만든다 — 호출되지 않았다는 증거).` + 다음 줄 `    expect(await policyRow(db)).toBeUndefined();` → `    // 잡 정책 행은 생기지도 않는다(requestJobRun은 행을 만든다 — 호출되지 않았다는 증거).` + `    expect(await manualRow(db)).toBeUndefined();`
- `    expect(await policyRow(db)).toBeUndefined(); // 정책 행조차 생기지 않는다` → `    expect(await manualRow(db)).toBeUndefined(); // 잡 정책 행조차 생기지 않는다`
- 정상 케이스 앞 5줄:
```ts
  it("정상: requested_at 세팅·verify_attempts 0 리셋·runNowRequested true·예산 0이면 warning", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, { attempts: 3 }); // 3회 실패 뒤 버튼 = 리셋(스펙 §4.7)
    const r = await requestProfileRefresh(db, a.id);
    expect(r).toEqual({ ok: true, policyVerifyLimit: 0, warning: VERIFY_BUDGET_ZERO_WARNING });
```
→
```ts
  it("정상: requested_at 세팅·verify_attempts 0 리셋·수동 요청 표지 · 공급자 정상이면 warning 키 없음", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, { attempts: 3 }); // 3회 실패 뒤 버튼 = 리셋(스펙 §4.7)
    const r = await requestProfileRefresh(db, a.id);
    expect(r).toEqual({ ok: true });
    expect("warning" in r).toBe(false);
```
- `    expect((await policyRow(db)).runNowRequested).toBe(true);`(정상 케이스, 주석 없는 줄) → `    expect((await manualRow(db)).manualRequestedAt).toBeInstanceOf(Date);`
- 예산≥1 케이스 전체(`  it("예산 ≥ 1이면 warning 키 자체가 없다 — policyVerifyLimit에 현재 예산이 실린다", async () => {` ~ 그 `  });`) → 두 케이스(R33 — 판정은 Task 8 `providerPausedFor` = 데몬과 같은 `routeProvider`, llm_policy 기본 `fallback = true`):
```ts
  it("주 공급자(claude)만 정지 · 폴백(codex)이 살아 있으면 정지 아님 — warning 키 없음(데몬이 codex로 돈다)", async () => {
    const db = await createTestDb();
    await pauseProvider(db, "claude", new Date(Date.now() + 3_600_000)); // 전역 기본 fallback=true
    const a = await seedAuthor(db);
    expect(await requestProfileRefresh(db, a.id)).toEqual({ ok: true });
    expect((await manualRow(db)).manualRequestedAt).toBeInstanceOf(Date);
  });

  it("받을 공급자가 없으면(claude·codex 둘 다 정지) warning — 요청 자체는 선다(재개되면 돈다)", async () => {
    const db = await createTestDb();
    const until = new Date(Date.now() + 3_600_000);
    await pauseProvider(db, "claude", until);
    await pauseProvider(db, "codex", until);
    const a = await seedAuthor(db);
    const r = await requestProfileRefresh(db, a.id);
    expect(r).toEqual({ ok: true, warning: PROVIDER_PAUSED_WARNING });
    expect((await manualRow(db)).manualRequestedAt).toBeInstanceOf(Date);
  });
```
- cancel: `  it("requested_at을 null로 내린다 · 정책(runNowRequested)은 건드리지 않는다(false는 러너 몫)", async () => {` → `  it("requested_at을 null로 내린다 · 수동 요청 표지는 건드리지 않는다(지우는 것은 데몬 몫)", async () => {` · `    expect((await policyRow(db)).runNowRequested).toBe(true); // 웹은 false로 못 내린다` → `    expect((await manualRow(db)).manualRequestedAt).toBeInstanceOf(Date); // 취소는 표지를 안 거둔다(데몬이 1단위 돌고 지운다)`

`tests/api/author-reverify.test.ts` (Edit):
- `:3` ` * verify_attempts 0 + runNowRequested true. 최초 버킷(§4.2 ③)은 …` → ` * verify_attempts 0 + 잡 수동 요청(verify.author). 최초 버킷(§4.2 ③)은 …`(앵커 ` * verify_attempts 0 + runNowRequested true.`)
- `:9-10` → `import { authors, jobPolicy } from "@/db/schema";` + `import { pauseProvider } from "@/jobs/policy";` · `:12` → `import { PROVIDER_PAUSED_WARNING } from "@/app/api/authors/[id]/author-identity";`
- `describe("requestReverify — 마커 내리기 + runNowRequested", () => {` → `describe("requestReverify — 마커 내리기 + 잡 수동 요청", () => {`
- `  it("identity_checked_at null · verify_attempts 0 · 갱신 플래그 해제 · runNowRequested true · 예산 0 warning — verdict는 불변", async () => {` → `  it("identity_checked_at null · verify_attempts 0 · 갱신 플래그 해제 · 수동 요청 표지 — verdict는 불변", async () => {`
- `    expect(r).toEqual({ ok: true, policyVerifyLimit: 0, warning: VERIFY_BUDGET_ZERO_WARNING });` → `    expect(r).toEqual({ ok: true });`
- `    const [policy] = await db.select().from(noteRunPolicy).where(eq(noteRunPolicy.id, "default"));` + `    expect(policy.runNowRequested).toBe(true);` → `    const [job] = await db.select().from(jobPolicy).where(eq(jobPolicy.jobId, "verify.author"));` + `    expect(job.manualRequestedAt).toBeInstanceOf(Date);`
- 마지막 케이스 전체 →
```ts
  it("받을 공급자가 없으면(둘 다 한도 정지) warning — 폴백이 살아 있으면 없다", async () => {
    const db = await createTestDb();
    const until = new Date(Date.now() + 3_600_000);
    await pauseProvider(db, "claude", until);
    const a = await seedAuthor(db);
    expect(await requestReverify(db, a.id)).toEqual({ ok: true }); // codex가 받는다(fallback 기본 true)
    await pauseProvider(db, "codex", until);
    expect(await requestReverify(db, a.id)).toEqual({ ok: true, warning: PROVIDER_PAUSED_WARNING });
  });
```

`tests/api/institution-refresh.test.ts` (Edit):
- `:4` 앵커 ` * runNowRequested true + attempts 0. 409 둘:` → ` * 잡 수동 요청(verify.institution) + attempts 0. 409 둘:` · `:7` 앵커 `— attempts 0 + runNow만,` → `— attempts 0 + 수동 요청만,`
- `:14-15` → `import { institutions, jobPolicy } from "@/db/schema";` + `import { pauseProvider } from "@/jobs/policy";` · `:17` `VERIFY_BUDGET_ZERO_WARNING` → `PROVIDER_PAUSED_WARNING`
- `:31` `const policyRow = …` 줄 → `const manualRow = async (db: TestDb) => (await db.select().from(jobPolicy).where(eq(jobPolicy.jobId, "verify.institution")))[0];`
- `// updatePolicy는 행을 만든다 — 안 불렸다는 증거` → `// requestJobRun은 행을 만든다 — 안 불렸다는 증거`
- replace_all `expect(await policyRow(db)).toBeUndefined();` → `expect(await manualRow(db)).toBeUndefined();`
- replace_all `expect((await policyRow(db)).runNowRequested).toBe(true);` → `expect((await manualRow(db)).manualRequestedAt).toBeInstanceOf(Date);`
- replace_all `{ ok: true, policyVerifyLimit: 0, warning: VERIFY_BUDGET_ZERO_WARNING }` → `{ ok: true }`
- 제목 3곳: `버튼 = 플래그 + runNowRequested` → `버튼 = 플래그 + 잡 수동 요청` · `attempts 0·runNow true·플래그는 세우지 않는다` → `attempts 0·수동 요청·플래그는 세우지 않는다` · `requested_at 세팅·verify_attempts 0 리셋·runNowRequested true·예산 0이면 warning` → `requested_at 세팅·verify_attempts 0 리셋·수동 요청·공급자 정상이면 warning 없음` · `requested_at만 null로 · runNowRequested는 안 건드린다(false는 러너 몫)` → `requested_at만 null로 · 수동 요청 표지는 안 건드린다(지우는 것은 데몬 몫)`
- 예산≥1 케이스 전체(`  it("예산 ≥ 1이면 warning 키 자체가 없다 · 두 번 눌러도 멱등", async () => {` ~ `  });`) →
```ts
  it("받을 공급자가 없으면(둘 다 한도 정지) warning · 두 번 눌러도 멱등", async () => {
    const db = await createTestDb();
    const until = new Date(Date.now() + 3_600_000);
    await pauseProvider(db, "claude", until);
    await pauseProvider(db, "codex", until);
    const i = await seedInst(db);
    expect(await requestInstitutionRefresh(db, i.id)).toEqual({ ok: true, warning: PROVIDER_PAUSED_WARNING });
    expect((await requestInstitutionRefresh(db, i.id)).ok).toBe(true);
  });
```

Run: `npx vitest run tests/api/author-refresh.test.ts tests/api/author-reverify.test.ts tests/api/institution-refresh.test.ts`
기대: FAIL — `PROVIDER_PAUSED_WARNING`이 undefined(구 모듈에 없음) · 정상·폴백 케이스 `{ ok: true, policyVerifyLimit: 0, … }` ≠ `{ ok: true }` · `manualRow` undefined(구 경로는 job_policy 행을 안 만든다).

- [ ] **Step 6: 구현 — 저자·기관 API를 `requestJobRun`으로**

`src/app/api/authors/[id]/author-identity.ts` (Edit):
- `:4` ` * 검증·같은 예산 0 경고를 쓰므로 한 벌만 둔다` → ` * 검증·같은 공급자 정지 경고를 쓰므로 한 벌만 둔다`
- `:16` `import { authors, type IdentitySnapshot } from "@/db/schema";` → `import { authors, type IdentitySnapshot, type LlmProvider } from "@/db/schema";`
- `:18` `import type { StoredPolicy } from "@/notes/policy-store";` → `import { PROVIDER_PAUSED_WARNING } from "@/app/entity-refresh-state";`
- `/** 스펙 §7 응답 warning 문구 — 예산 0이면 버튼이 죽어 보인다(§13 위험 "버튼이 죽어 보임"). */`부터 `runNowResponse` 함수의 닫는 `}`까지 →
```ts
/** 스펙 §7 응답 warning 문구(§13 위험 "버튼이 죽어 보임") — 정본은 화면 상태기(entity-refresh-state.ts) 한 벌이고
 *  API는 재수출한다(두 벌이면 버튼 옆 문구와 요청 직후 문구가 갈린다). 실행 구조 리뉴얼(Task 10) 전에는 "검증 예산 0"이었다:
 *  수동 요청은 이제 켜짐·창·시간당 상한을 무시하고 1단위를 돌리므로(pickNextJob) 버튼을 죽게 만드는 것은
 *  **그 잡을 받을 공급자가 없는 것**(주 공급자 한도 정지 ∧ 폴백 끔 또는 반대편도 정지)뿐이다. */
export { PROVIDER_PAUSED_WARNING };

export type RunNowResponse = { ok: true; warning?: string };

/** requestJobRun(Task 8) 반환 → 응답. warning 키는 providerPaused가 있을 때만 싣는다(없으면 키 자체가 없다 —
 *  화면이 `in`으로 본다). 정지 판정은 Task 8이 요청하면서 데몬과 같은 routeProvider로 이미 했다 — 여기서 다시
 *  묻지 않는다(판정 한 벌 — R22·R33). 상세 페이지도 같은 판정(providerPausedFor)을 직접 부른다. */
export function runNowResponse(queued: { providerPaused?: LlmProvider }): RunNowResponse {
  return queued.providerPaused != null ? { ok: true, warning: PROVIDER_PAUSED_WARNING } : { ok: true };
}
```

`src/app/api/institutions/institution-api.ts:20` `  isUuid, runNowResponse, VERIFY_BUDGET_ZERO_WARNING, type RunNowResponse,` → `  isUuid, runNowResponse, PROVIDER_PAUSED_WARNING, type RunNowResponse,`

`src/app/entity-refresh-state.ts` — 경고 문구 정본을 **지금** 먼저 연다(없으면 위 재수출이 undefined라 Step 5의 정지 케이스가 `{ ok: true, warning: undefined }`끼리 비교돼 **거짓 초록**이 된다). 앵커 `/** API warning과 같은 문구(저자 requestProfileRefresh` 줄 **바로 앞**에 삽입(구 상수 제거는 Step 8):
```ts
/** 요청은 섰지만 그 잡을 받을 공급자가 없다(주 공급자 한도 정지 — 폴백까지) — 재개 시각(자동)이나 [재개](수동) 뒤에
 *  돈다. API warning의 정본(author-identity.ts가 재수출 — 버튼 옆 문구와 요청 직후 문구가 같은 말을 한다). */
export const PROVIDER_PAUSED_WARNING = "LLM 공급자 한도로 정지 중 — 재개되면 실행됩니다(/status/jobs)";
```

`src/app/api/authors/[id]/refresh/logic.ts` — 전체 재작성:
```ts
/**
 * POST /api/authors/[id]/refresh 본체(저자 스펙 §7 — F-2 플래그 관례): 버튼은 **플래그 + 잡 수동 요청**이다.
 * 웹은 LLM·S2·HTTP 실측을 하지 않는다(§7 — 러너의 공급자 호출(src/jobs/llm-call.ts createLlmCaller) 동기·데몬 advisory lock·s2Gate
 * 싱글턴) — 실제 갱신은 상주 러너가 verify.author 잡 1단위로 저자 검증기 refresh 버킷(select 버킷 1)에서 한다.
 *
 * 검증 순서: uuid(400) → 존재(404) → identity_checked_at NOT NULL(409 "최초 검증 대기" — refresh 가드
 * UPDATE 술어가 `identity_checked_at IS NOT NULL`이라 세워 봐야 러너가 못 집는다) → identity_verdict ≠
 * 'ambiguous'(409 — §5.1/§5.2: 정체성 미확정 저자는 usage 전용이라 definition·links·소속을 의심스러운
 * 정체성으로 쓰면 안 된다. 탈출구는 갱신이 아니라 setS2·재검증이다. 화면 상태기도 같은 술어로 버튼을
 * 닫는다 — author-refresh-state.ts AMBIGUOUS_BLOCKED_TEXT). 트랜잭션:
 * profile_refresh_requested_at = now · verify_attempts = 0(3회 실패 뒤 버튼이 리셋 — §4.7) ·
 * requestJobRun(tx, "verify.author")(job_policy.manual_requested_at + NOTIFY `run:verify.author` — 실행 구조
 * 리뉴얼 Task 10. 구 "지금 실행" 플래그는 러너 전체를 깨웠고 검증 예산 0이면 헛걸음이었다 — 이제는 이 잡 하나를 겨눈다).
 */
import { eq } from "drizzle-orm";
import { authors } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_NOT_FOUND } from "@/classify/entity-kind-tables";
import { requestJobRun } from "@/jobs/manual-request";
import { isUuid, loadAuthorIdentity, runNowResponse, type RunNowResponse } from "../author-identity";

export type RefreshResult =
  | RunNowResponse
  | { ok: false; status: 400 | 404 | 409; error: string };

/** ambiguous 차단 문구(머리주석) — 화면 상태기의 문구와 한 쌍이다(두 곳이 같은 탈출구를 가리킨다). */
export const AMBIGUOUS_BLOCKED_ERROR = "정체성 미확정 — S2 id 지정 또는 재검증 먼저";

export async function requestProfileRefresh(db: Db, authorId: string): Promise<RefreshResult> {
  if (!isUuid(authorId)) return { ok: false, status: 400, error: "id는 uuid 형식이어야 합니다" };
  const row = await loadAuthorIdentity(db, authorId);
  if (row == null) return { ok: false, status: 404, error: ENTITY_NOT_FOUND.author };
  if (row.identityCheckedAt == null) {
    return {
      ok: false, status: 409,
      error: "최초 검증 대기 — 정체성 검증(러너 저자 검증기 initial)이 끝난 뒤 갱신할 수 있습니다",
    };
  }
  if (row.identityVerdict === "ambiguous") {
    return { ok: false, status: 409, error: AMBIGUOUS_BLOCKED_ERROR };
  }
  // 플래그와 수동 요청이 한 트랜잭션: 플래그만 남으면 다음 정기 단위까지 기다리고, 요청만 남으면 검증기가
  // 깨어나도 대상 0건 게이트에 걸린다(§7 러너 문단) — 둘 다 "죽어 보이는 버튼"이다.
  const queued = await db.transaction(async (tx) => {
    await tx
      .update(authors)
      .set({ profileRefreshRequestedAt: new Date(), verifyAttempts: 0 })
      .where(eq(authors.id, authorId));
    return requestJobRun(tx, "verify.author");
  });
  return runNowResponse(queued);
}

export type CancelRefreshResult = { ok: true } | { ok: false; status: 400 | 404; error: string };

/**
 * 페이지 상태기 requested 단계의 "요청 취소"(§7) — 플래그만 내린다. 수동 요청 표지는 **건드리지
 * 않는다**(지우는 것은 1단위를 돈 데몬의 몫 — 깨어나 대상 0건이면 그냥 끝난다).
 */
export async function cancelProfileRefresh(db: Db, authorId: string): Promise<CancelRefreshResult> {
  if (!isUuid(authorId)) return { ok: false, status: 400, error: "id는 uuid 형식이어야 합니다" };
  const updated = await db
    .update(authors)
    .set({ profileRefreshRequestedAt: null })
    .where(eq(authors.id, authorId))
    .returning({ id: authors.id });
  if (updated.length === 0) return { ok: false, status: 404, error: ENTITY_NOT_FOUND.author };
  return { ok: true };
}
```

`src/app/api/authors/[id]/reverify/logic.ts` — 전체 재작성:
```ts
/**
 * POST /api/authors/[id]/reverify 본체(저자 스펙 §5.3) — 정체성 재검증은 **사용자 명시 행위**다(되돌리기가
 * identity_checked_at을 유지하는 이유의 반대편: 여기서만 마커를 내린다). 페이지는 ambiguous·reverted·
 * attempts ≥ 3에서만 버튼을 노출하지만 API는 상태를 안 가른다(사람이 눌렀으면 그 판단을 따른다 —
 * 멱등: 이미 내려간 마커를 다시 내려도 오류가 아니다).
 *
 * 트랜잭션: identity_checked_at = null(최초 버킷 §4.2 ③ 재진입) · verify_attempts = 0(기아 해제) ·
 * profile_refresh_requested_at = null(재검증이 대기 중인 갱신 요청을 **대체**한다 — 정체성부터 다시 정하고,
 * 갱신이 필요한지는 최초 회차의 판정이 정한다. 안 내리면 ambiguous 판정 뒤에도 플래그가 살아남아 갱신
 * 버킷으로 새던 자리 — §5.1 usage 전용) + requestJobRun(tx, "verify.author")(refresh와 같은 잡 수동 요청 —
 * 실행 구조 리뉴얼 Task 10). profile_snapshot이 null이면(correct 되돌리기 직후) 최초 버킷 술어가 스냅샷을 요구하므로
 * 다음 저자 수확 회차 뒤 선정된다 — 여기서 검사하지 않는다(페이지 문구 "재수확 대기").
 */
import { eq } from "drizzle-orm";
import { authors } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_NOT_FOUND } from "@/classify/entity-kind-tables";
import { requestJobRun } from "@/jobs/manual-request";
import { isUuid, runNowResponse, type RunNowResponse } from "../author-identity";

export type ReverifyResult = RunNowResponse | { ok: false; status: 400 | 404; error: string };

export async function requestReverify(db: Db, authorId: string): Promise<ReverifyResult> {
  if (!isUuid(authorId)) return { ok: false, status: 400, error: "id는 uuid 형식이어야 합니다" };
  const queued = await db.transaction(async (tx) => {
    const updated = await tx
      .update(authors)
      .set({ identityCheckedAt: null, verifyAttempts: 0, profileRefreshRequestedAt: null })
      .where(eq(authors.id, authorId))
      .returning({ id: authors.id });
    if (updated.length === 0) return null;
    return requestJobRun(tx, "verify.author");
  });
  if (queued == null) return { ok: false, status: 404, error: ENTITY_NOT_FOUND.author };
  return runNowResponse(queued);
}
```

`src/app/api/institutions/[id]/refresh/logic.ts` — 전체 재작성:
```ts
/**
 * POST/DELETE /api/institutions/[id]/refresh 본체(기관 스펙 §6 표 1행) — 저자 refresh/logic.ts 동형.
 * 버튼은 **플래그 + 잡 수동 요청**이다. 웹은 LLM을 부르지 않는다 — 실제 갱신은 상주 러너가 verify.institution
 * 잡 1단위로 기관 검증기 refresh 버킷(§5.2 버킷 2)에서 한다.
 *
 * 검증 순서: uuid(400) → 존재(404) → merged_into_id IS NULL(409 — 흡수된 기관은 §5.2 버킷 2·3 술어가
 * 아예 제외한다: 플래그를 세워도 영원히 안 집힌다. 탈출구는 흡수처 기관의 갱신 버튼이다) →
 * profile_checked_at NULL 갈래 둘.
 * **흡수를 먼저** 보는 이유(D8): 흡수된 기관은 checked_at을 세울 경로 자체가 없어 "최초 대기" 안내가
 * "기다리면 된다"는 거짓을 말한다.
 *
 * checked_at이 NULL일 때(최초 프로필 전):
 *   - attempts < 상한 → 409(기다리면 initial 버킷이 집는다 — 버튼이 할 일이 없다)
 *   - attempts ≥ 상한 → **리셋 탈출구**(§5.6): initial 버킷 술어가 `verify_attempts < 상한`이라 파싱 실패 3연속이면
 *     SQL 없이는 영원히 안 집힌다(저자의 reverify·별칭의 repromote에 해당하는 경로가 기관 프로필엔 없었다).
 *     verify_attempts = 0 + 수동 요청만 세운다 — `profile_refresh_requested_at`은 **세우지 않는다**:
 *     checked_at이 NULL인 채 플래그만 서면 refresh 버킷(checked NOT NULL 술어)엔 안 잡히고 화면만 "요청됨"으로
 *     거짓말한다. 재선정은 initial 버킷의 몫이다.
 *
 * 트랜잭션: profile_refresh_requested_at = now · verify_attempts = 0(3회 실패 뒤 버튼이 리셋 — §5.6) ·
 * requestJobRun(tx, "verify.institution")(job_policy.manual_requested_at + NOTIFY — 실행 구조 리뉴얼 Task 10).
 */
import { eq } from "drizzle-orm";
import { INSTITUTION_VERIFY_MAX_ATTEMPTS, institutions } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_NOT_FOUND } from "@/classify/entity-kind-tables";
import { requestJobRun } from "@/jobs/manual-request";
import {
  isUuid, loadInstitution, runNowResponse, MERGED_BLOCKED_ERROR, PROFILE_PENDING_ERROR, type RunNowResponse,
} from "../../institution-api";

export type RefreshResult = RunNowResponse | { ok: false; status: 400 | 404 | 409; error: string };

export async function requestInstitutionRefresh(db: Db, institutionId: string): Promise<RefreshResult> {
  if (!isUuid(institutionId)) return { ok: false, status: 400, error: "id는 uuid 형식이어야 합니다" };
  const row = await loadInstitution(db, institutionId);
  if (row == null) return { ok: false, status: 404, error: ENTITY_NOT_FOUND.institution };
  if (row.mergedIntoId != null) return { ok: false, status: 409, error: MERGED_BLOCKED_ERROR };
  if (row.profileCheckedAt == null) {
    if (row.verifyAttempts < INSTITUTION_VERIFY_MAX_ATTEMPTS) return { ok: false, status: 409, error: PROFILE_PENDING_ERROR };
    // 최초 프로필 소진 탈출구 — attempts만 0으로(플래그는 세우지 않는다: initial 버킷이 재선정한다).
    const reset = await db.transaction(async (tx) => {
      await tx.update(institutions).set({ verifyAttempts: 0 }).where(eq(institutions.id, institutionId));
      return requestJobRun(tx, "verify.institution");
    });
    return runNowResponse(reset);
  }

  // 플래그와 수동 요청이 한 트랜잭션(저자 refresh 근거) — 둘 중 하나만 남으면 "죽어 보이는 버튼"이다.
  const queued = await db.transaction(async (tx) => {
    await tx.update(institutions)
      .set({ profileRefreshRequestedAt: new Date(), verifyAttempts: 0 })
      .where(eq(institutions.id, institutionId));
    return requestJobRun(tx, "verify.institution");
  });
  return runNowResponse(queued);
}

export type CancelRefreshResult = { ok: true } | { ok: false; status: 400 | 404; error: string };

/**
 * 상태기 requested 단계의 "요청 취소" — 플래그만 내린다. 수동 요청 표지는 **건드리지 않는다**(지우는 것은
 * 1단위를 돈 데몬의 몫 — 대상 0건이면 그냥 끝난다). 흡수 기관도 막지 않는다: 플래그를 내리는 것은 어떤
 * 상태에서도 해롭지 않다(요청 자체를 거둬들이는 행위).
 */
export async function cancelInstitutionRefresh(db: Db, institutionId: string): Promise<CancelRefreshResult> {
  if (!isUuid(institutionId)) return { ok: false, status: 400, error: "id는 uuid 형식이어야 합니다" };
  const updated = await db.update(institutions)
    .set({ profileRefreshRequestedAt: null })
    .where(eq(institutions.id, institutionId))
    .returning({ id: institutions.id });
  if (updated.length === 0) return { ok: false, status: 404, error: ENTITY_NOT_FOUND.institution };
  return { ok: true };
}
```

라우트 주석 1줄씩(Edit):
- `src/app/api/authors/[id]/refresh/route.ts:5` ` * POST   → 갱신 요청(플래그 + runNowRequested) → { ok, policyVerifyLimit, warning? }` → ` * POST   → 갱신 요청(플래그 + 잡 수동 요청 verify.author) → { ok, warning? }`
- `src/app/api/institutions/[id]/refresh/route.ts:5` 같은 앵커 → ` * POST   → 갱신 요청(플래그 + 잡 수동 요청 verify.institution) → { ok, warning? }`
- `src/app/api/authors/[id]/reverify/route.ts:3` ` * 본문 없음(멱등 — 두 번 눌러도 마커는 null·runNow는 true).` → ` * 본문 없음(멱등 — 두 번 눌러도 마커는 null·수동 요청 표지는 선 채).`

Run: Step 5 명령 → 기대: PASS(3파일 전부). `tsc`는 Step 8 뒤에 본다(entity-refresh-client의 `RunNowOk`가 아직 구 형상).

- [ ] **Step 7: 실패 테스트 — 화면 상태기·running 재료**

`tests/home/author-refresh-state.test.ts`·`tests/home/entity-refresh-state.test.ts` (Edit, 각 파일 replace_all): `policyVerifyLimit: 5` → `providerPaused: false` · `policyVerifyLimit: 0` → `providerPaused: true` · `BUDGET_ZERO_WARNING` → `PROVIDER_PAUSED_WARNING`. author 쪽 제목 `  it("requested — '갱신 요청됨 <시각> · 대기' + 예산 0이면 경고", () => {` → `  it("requested — '갱신 요청됨 <시각> · 대기' + 공급자 정지면 경고", () => {`.

`tests/home/author-refresh-button-render.test.tsx` (Edit): replace_all `BUDGET_ZERO_WARNING` → `PROVIDER_PAUSED_WARNING` · `:6` `③ 예산 0 경고` → `③ 공급자 정지 경고` · `  it("requested — '요청 취소'만 + 예산 0 경고", () => {` → `  it("requested — '요청 취소'만 + 공급자 정지 경고", () => {` · `:68` `    expect(locked).toContain("npm run notes:run -- --stage verify --verify-limit 1");` →
```ts
    expect(locked).toContain("npm run notes:run -- --once --job verify.author"); // 러너가 꺼져 있을 때의 손잡이(Task 7 CLI)
    expect(locked).not.toContain("--stage");
```

`tests/home/author-labels.test.ts` (Edit): replace_all `VERIFY_BUDGET_ZERO_WARNING` → `PROVIDER_PAUSED_WARNING` · `  it("🔴 응답 warning(예산 0)이 있으면 그 문구가 먼저 — 없을 때만 스냅샷 유무로 갈린다", () => {` → `  it("🔴 응답 warning(공급자 정지)이 있으면 그 문구가 먼저 — 없을 때만 스냅샷 유무로 갈린다", () => {` · `toContain("/status에서 올려야 실행됩니다")` → `toContain("재개되면 실행됩니다")`.

`tests/classify/lens-queries-author.test.ts` (Edit):
- 제목 `  it("정체성 원장 최신순 + 실행 중 감지(job_runs notes 미완 ∧ startedAt > requested_at)", async () => {` → `  it("정체성 원장 최신순 + 실행 중 감지(열린 verify.author 행 = 단위 진행 중 — 판정 R38)", async () => {`
- `:156-163`
```ts
    // 요청 **전**에 뜬 미완 러너는 실행 중이 아니다(다른 회차) → false
    await db.insert(jobRuns).values({ job: "notes", startedAt: new Date("2026-09-10T23:00:00Z"), finishedAt: null });
    let d = await authorDetail(db, "ilya-sutskever");
    expect(d!.identityRevisions.map((r) => r.action)).toEqual(["profile_set", "verify"]);
    expect(d!.runnerActiveSinceRequest).toBe(false);
    // 요청 뒤에 뜬 미완 notes 러너 → true
    await db.insert(jobRuns).values({ job: "notes", startedAt: new Date("2026-09-11T00:30:00Z"), finishedAt: null });
```
→
```ts
    // 닫힌 verify.author 행(단위가 끝났다) → false
    await db.insert(jobRuns).values({ job: "verify.author", startedAt: new Date("2026-09-10T23:00:00Z"), finishedAt: new Date("2026-09-10T23:05:00Z") });
    let d = await authorDetail(db, "ilya-sutskever");
    expect(d!.identityRevisions.map((r) => r.action)).toEqual(["profile_set", "verify"]);
    expect(d!.runnerActiveSinceRequest).toBe(false);
    // 구 이름 "notes" 미완 행(은퇴 뒤 생기지 않는다)·다른 kind(verify.institution) 미완 행은 세지 않는다
    await db.insert(jobRuns).values([
      { job: "notes", startedAt: new Date("2026-09-11T00:10:00Z"), finishedAt: null },
      { job: "verify.institution", startedAt: new Date("2026-09-11T00:20:00Z"), finishedAt: null },
    ]);
    expect((await authorDetail(db, "ilya-sutskever"))!.runnerActiveSinceRequest).toBe(false);
    // 열린 verify.author 버킷 행 → true. 데몬은 단위 시작 때 그 시간 버킷 행을 열고(finished_at null) 끝날 때 닫는다
    // (Task 7 recordUnitStart/recordUnitEnd). 버킷은 시간당 1행이라 시작 시각이 요청보다 앞서도(같은 시간의 앞선 단위) 진행 중이다.
    await db.insert(jobRuns).values({ job: "verify.author", startedAt: new Date("2026-09-10T23:30:00Z"), finishedAt: null });
```
(뒤따르는 `    d = await authorDetail(db, "ilya-sutskever");` + `    expect(d!.runnerActiveSinceRequest).toBe(true);` 두 줄은 그대로.)

`tests/classify/lens-queries-institution.test.ts` (Edit): `runnerActiveSinceRequest` 케이스 전체(`  it("runnerActiveSinceRequest — 요청 뒤 뜬 미완 notes 러너만 센다(저자 §7과 같은 창)", async () => {` ~ 그 `  });`) →
```ts
  it("runnerActiveSinceRequest — 열린 verify.institution 행만 센다(단위 진행 중 — 판정 R38)", async () => {
    const db = await createTestDb();
    const s = await seedInstitutions(db);
    await db.update(institutions).set({ profileRefreshRequestedAt: new Date("2026-09-17T01:00:00Z") }).where(eq(institutions.id, s.gdm.id));
    // 닫힌 행 · 구 이름 notes 미완 행 · 다른 kind(verify.author) 미완 행은 진행 중이 아니다
    await db.insert(jobRuns).values([
      { job: "verify.institution", startedAt: new Date("2026-09-17T00:00:00Z"), finishedAt: new Date("2026-09-17T00:02:00Z") },
      { job: "notes", startedAt: new Date("2026-09-17T02:00:00Z") },
      { job: "verify.author", startedAt: new Date("2026-09-17T02:00:00Z") },
    ]);
    expect((await institutionDetail(db, "google-deepmind"))!.runnerActiveSinceRequest).toBe(false);
    // 열린 버킷 행 — 시작이 요청 전이어도(같은 시간 버킷의 앞선 단위) 지금 단위가 돌고 있다
    await db.insert(jobRuns).values({ job: "verify.institution", startedAt: new Date("2026-09-17T00:30:00Z") });
    expect((await institutionDetail(db, "google-deepmind"))!.runnerActiveSinceRequest).toBe(true);
  });
```

Run: `npx vitest run tests/home/author-refresh-state.test.ts tests/home/entity-refresh-state.test.ts tests/home/author-refresh-button-render.test.tsx tests/home/author-labels.test.ts tests/classify/lens-queries-author.test.ts tests/classify/lens-queries-institution.test.ts`
기대: FAIL — `PROVIDER_PAUSED_WARNING` undefined(상태기 모듈에 없음) · `--once --job verify.author` 미포함 · lens 둘: 구 쿼리는 `"notes"` ∧ 요청 뒤 시작만 세므로 저자는 요청 뒤 notes 행에 true(기대 false), 기관은 첫 단언에서 notes 행 때문에 true(기대 false).

- [ ] **Step 8: 구현 — 상태기·클라·버튼·페이지·lens-queries → 초록 → 커밋 #1**

`src/app/entity-refresh-state.ts` (Edit):
- `:3` `//   running = job_runs "notes" finishedAt null ∧ startedAt > profile_refresh_requested_at` → `//   running = job_runs "verify.<kind>" 열린 행(finishedAt null = 단위 진행 중 — 판정 R38; 버킷 행이라 요청 시각과 비교하지 않는다)`
- `:5` `// "즉시 실행"은 없다 — 웹은 플래그만 세우고(F-2 관례) 다음 러너 회차가 처리한다(RUNNER_TIMING_NOTE).` → `// 웹은 플래그 + 잡 수동 요청(verify.<kind>)만 세우고 상주 러너가 다음 단위로 처리한다(RUNNER_TIMING_NOTE — F-2 관례: 웹은 LLM을 안 부른다).`
- `:26` `  policyVerifyLimit: number;` → `  /** 이 kind 검증 잡(verify.<kind>)을 받을 공급자가 없는가(한도 정지 — 폴백까지) — 수동 요청을 못 돌게 하는 유일한 사정. 페이지가 Task 8 providerPausedFor(db, "verify.<kind>") != null로 채운다(데몬과 같은 routeProvider — R22·R33). */\n  providerPaused: boolean;`
- 구 상수 둘(Step 6에서 넣은 `PROVIDER_PAUSED_WARNING` 바로 아래):
```ts
/** API warning과 같은 문구(저자 requestProfileRefresh · 기관 T5 requestInstitutionRefresh — 두 곳이 같은 말을 한다). */
export const BUDGET_ZERO_WARNING = "검증 예산 0 — /status에서 올려야 실행됩니다";
/** 스펙 §7 지연·소실 창의 정직한 표기 — consumeRunNow가 가드보다 앞이라 실행 중 요청은 다음 창으로 밀린다. */
export const RUNNER_TIMING_NOTE = "다음 러너 회차(최대 60분 · 러너 실행 중이면 다음 시간 창)에 처리됩니다";
```
→
```ts
/** 수동 요청은 켜짐·창·시간당 상한을 무시하고 1단위로 돈다(pickNextJob) — 기다림은 진행 중인 1단위와 러너 부재뿐이다. */
export const RUNNER_TIMING_NOTE = "러너가 지금 하던 1건을 마치는 대로 처리합니다(러너가 꺼져 있으면 다음 기동 때)";
```
- `:66` `      warning: i.policyVerifyLimit <= 0 ? BUDGET_ZERO_WARNING : null,` → `      warning: i.providerPaused ? PROVIDER_PAUSED_WARNING : null,`

`src/app/authors/author-refresh-state.ts` (Edit): `:7` `BUDGET_ZERO_WARNING` → `PROVIDER_PAUSED_WARNING` · `:19` `    policyVerifyLimit: i.policyVerifyLimit,` → `    providerPaused: i.providerPaused,`

`src/app/entity-refresh-client.ts` (Edit, `:8-9`):
```ts
/** 저자·기관 refresh 응답의 ok 형상 — warning은 정책 verifyLimitPerRun 0일 때만 온다(키 자체가 없다). */
export type RunNowOk = { ok: true; policyVerifyLimit: number; warning?: string };
```
→
```ts
/** 저자·기관 refresh·reverify 응답의 ok 형상 — warning은 그 검증 잡을 받을 공급자가 없을 때만(한도 정지 — 폴백까지) 온다(키 자체가 없다). */
export type RunNowOk = { ok: true; warning?: string };
```

`src/app/entity-refresh-button.tsx` (Edit):
- `:11` 앵커 `웹은 DB 플래그와 runNowRequested만 세우고` → `웹은 DB 플래그와 잡 수동 요청(verify.<kind>)만 세우고`
- `:12` `// CLI 러너(60분 틱)가 읽어 처리한다. "즉시"는 없다 — 문구가 정직하게 말한다. 상태 판정은 서버(page → 순수` → `// 상주 러너가 다음 단위로 처리한다(웹은 LLM을 안 부른다) — 문구가 그 시점을 정직하게 말한다. 상태 판정은 서버(page → 순수`
- `:78` `        {RUNNER_TIMING_NOTE}. 즉시 원하면 <code>npm run notes:run -- --stage verify --verify-limit 1</code>` → `        {RUNNER_TIMING_NOTE}. 러너가 꺼져 있으면 <code>{`npm run notes:run -- --once --job verify.${kind}`}</code>` (템플릿 한 덩어리 — 텍스트 노드가 갈리면 정적 렌더가 `<!-- -->`를 끼워 넣는다)

`src/app/authors/author-client.ts` (Edit): `:3` ` * notes/policy-client.ts 선례). 컴포넌트가 fetch·JSON.stringify를 직접 쓰지 않는다.` → ` * entity-refresh-client.ts와 같은 관례). 컴포넌트가 fetch·JSON.stringify를 직접 쓰지 않는다.` · `:13` `— 플래그+runNowRequested. 본문 없음.` → `— 플래그 + 잡 수동 요청(verify.author). 본문 없음.` · `:25` `identity_checked_at null + runNowRequested.` → `identity_checked_at null + 잡 수동 요청(verify.author).`

`src/app/authors/[slug]/page.tsx` (Edit): `:7` `import { loadOrInitPolicy } from "@/notes/policy-store";` → `import { providerPausedFor } from "@/jobs/manual-request";` · `:40` `  const policy = await loadOrInitPolicy(db);` → `  const providerPaused = (await providerPausedFor(db, "verify.author")) != null; // 받을 공급자 없음 — 데몬과 같은 판정(R22·R33)` · `:48` `    policyVerifyLimit: policy.verifyLimitPerRun,` → `    providerPaused,`
`src/app/institutions/[slug]/page.tsx` (Edit): 같은 세 앵커(`:8`·`:39`·`:48`), 잡 id만 `"verify.institution"`.

`src/classify/lens-queries.ts` (Edit):
- `:815-816`
```ts
  // 상태기 running(§7): 요청 뒤에 뜬 미완 notes 러너. 요청 전에 뜬 러너는 다른 회차(consumeRunNow가 가드보다
  // 앞이라 그 회차는 플래그를 못 본다 — 스펙 §7 지연 창)라 running으로 세지 않는다.
```
→
```ts
  // 상태기 running(§7): 이 kind 검증 잡의 단위가 지금 도는 중 = 열린 verify.author 행(finished_at null). 데몬은
  // 단위를 시작할 때 그 시간 버킷 행을 열고 끝날 때 닫는다(Task 7 recordUnitStart/recordUnitEnd — 판정 R38).
  // 버킷은 시간당 1행이라 startedAt이 요청보다 앞설 수 있어 요청 시각과 비교하지 않는다. 구 이름 "notes" 행은
  // 은퇴 뒤 생기지 않는다(실행 구조 리뉴얼 Task 10). 필드 이름 runnerActiveSinceRequest는 그대로(소비처 6곳).
```
- `:822` 앵커 `eq(jobRuns.job, "notes"), isNull(jobRuns.finishedAt), gt(jobRuns.startedAt, a.profileRefreshRequestedAt)` → `eq(jobRuns.job, "verify.author"), isNull(jobRuns.finishedAt)`
- `:1118` `  // 상태기 running — 저자 §7과 같은 창(요청 전에 뜬 러너는 다른 회차라 세지 않는다).` → `  // 상태기 running — 저자와 같은 술어(열린 verify.institution 행 = 단위 진행 중 — 판정 R38).`
- `:1121` 앵커 `eq(jobRuns.job, "notes"), isNull(jobRuns.finishedAt), gt(jobRuns.startedAt, inst.profileRefreshRequestedAt)` → `eq(jobRuns.job, "verify.institution"), isNull(jobRuns.finishedAt)`
- `:12` import: `grep -n "\bgt(" src/classify/lens-queries.ts` → 0줄이면 `import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";` → `import { and, asc, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";`(다른 `gt(` 사용이 있으면 import는 그대로 둔다).

Run: Step 7 명령 + Step 5 명령 → 기대: 전부 PASS. `npx tsc --noEmit` → 기대: 무출력(저자·기관 경로에서 `@/notes/policy-store` 소비 0).

커밋 #1:
```bash
git add \
  "src/app/api/authors/[id]/author-identity.ts" "src/app/api/authors/[id]/refresh/logic.ts" "src/app/api/authors/[id]/refresh/route.ts" \
  "src/app/api/authors/[id]/reverify/logic.ts" "src/app/api/authors/[id]/reverify/route.ts" \
  "src/app/api/institutions/[id]/refresh/logic.ts" "src/app/api/institutions/[id]/refresh/route.ts" src/app/api/institutions/institution-api.ts \
  src/app/entity-refresh-state.ts src/app/entity-refresh-client.ts src/app/entity-refresh-button.tsx \
  src/app/authors/author-refresh-state.ts src/app/authors/author-client.ts "src/app/authors/[slug]/page.tsx" "src/app/institutions/[slug]/page.tsx" \
  src/classify/lens-queries.ts \
  tests/api/author-refresh.test.ts tests/api/author-reverify.test.ts tests/api/institution-refresh.test.ts \
  tests/home/author-refresh-state.test.ts tests/home/entity-refresh-state.test.ts tests/home/author-refresh-button-render.test.tsx tests/home/author-labels.test.ts \
  tests/classify/lens-queries-author.test.ts tests/classify/lens-queries-institution.test.ts
cat > .git/TASK10_MSG <<'EOF'
feat(jobs): 저자·기관 [갱신]·[재검증]을 잡 수동 요청으로 — 구 "지금 실행" 플래그 은퇴

버튼은 이제 러너 전체가 아니라 verify.author / verify.institution 잡 하나를 겨눈다:
requestJobRun(Task 8) = job_policy.manual_requested_at(NOTIFY 유실 대비 표지) + NOTIFY run:<jobId>.
수동 요청은 켜짐·창·시간당 상한을 무시하고 1단위를 돌리므로 "검증 예산 0" 경고는 뜻을 잃었다 —
버튼을 죽게 만드는 유일한 사정인 공급자 한도 정지를 경고한다(PROVIDER_PAUSED_WARNING, 정본은
화면 상태기 한 벌·API 재수출). 판정은 Task 8 requestJobRun·providerPausedFor 한 벌(데몬과 같은
routeProvider)이라 폴백이 받으면 경고하지 않는다. 상태기 running 재료도 구 "notes" 행에서 열린
verify.<kind> 버킷 행(finished_at null = 단위 진행 중 — 데몬이 단위 시작 때 연다)으로.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .git/TASK10_MSG
```

- [ ] **Step 9: 실패 테스트 — 신선도 간격은 잡 메타에서 파생(`tests/ops/schedule.test.ts` 재작성)**

```ts
/** 운영 스케줄 신선도(§10) — 순수 로직: 3색 판정·다음 예정·간격 원천(잡 메타 기본값 — 실행 구조 리뉴얼 Task 10).
 *  은퇴: JOB_INTERVAL_DAYS 표·주간 러너 6일 가드(runnerShouldSkip)·curateDue — 주기·실패 백오프 판정은
 *  Task 3 스케줄러 테스트(tests/jobs/*)가 지킨다(표가 두 벌이면 한쪽만 고쳐지는 날이 온다). */
import { describe, it, expect } from "vitest";
import {
  freshnessOf, buildFreshnessCards, freshnessIntervalDays, FRESHNESS_SOURCES, type FreshnessSource,
} from "@/ops/schedule";
import { JOB_META } from "@/jobs/registry-meta";

const DAY = 86_400_000;
const NOW = new Date("2026-07-19T00:00:00Z").getTime();
const ago = (days: number) => new Date(NOW - days * DAY);

describe("신선도 간격 — 잡 메타 기본값에서 파생", () => {
  it("conferences 14일·s2·cwc·github 7일(§10 사용자 확정값 — 이제 JOB_META가 정본)", () => {
    expect(freshnessIntervalDays("conferences")).toBe(14);
    expect(freshnessIntervalDays("cwc")).toBe(7);
    expect(freshnessIntervalDays("s2")).toBe(7);
    expect(freshnessIntervalDays("github")).toBe(7);
  });
  it("표가 두 벌이 아니다 — 카드의 intervalDays는 JOB_META 값 그 자체", () => {
    const cards = buildFreshnessCards({}, NOW);
    expect(cards.map((c) => c.source)).toEqual([...FRESHNESS_SOURCES]);
    for (const c of cards) expect(c.intervalDays).toBe(JOB_META[c.source].defaults.intervalDays);
  });
});

describe("freshnessOf", () => {
  it("한 번도 안 돈 잡(마지막 성공 없음)은 지연", () => {
    expect(freshnessOf(null, 7, NOW)).toBe("stale");
  });
  it("주기 이내면 신선", () => {
    expect(freshnessOf(ago(3), 7, NOW)).toBe("fresh");
    expect(freshnessOf(ago(6.9), 7, NOW)).toBe("fresh");
  });
  it("1주기 초과 2주기 이내면 주의", () => {
    expect(freshnessOf(ago(9), 7, NOW)).toBe("warn");
    expect(freshnessOf(ago(13), 7, NOW)).toBe("warn");
  });
  it("2주기 이상 지나면 지연", () => {
    expect(freshnessOf(ago(15), 7, NOW)).toBe("stale");
  });
  it("conferences는 14일 기준 — 10일 전은 여전히 신선", () => {
    expect(freshnessOf(ago(10), 14, NOW)).toBe("fresh");
    expect(freshnessOf(ago(20), 14, NOW)).toBe("warn");
    expect(freshnessOf(ago(30), 14, NOW)).toBe("stale");
  });
});

describe("buildFreshnessCards", () => {
  const lastOk: Partial<Record<FreshnessSource, Date>> = {
    s2: ago(2),
    cwc: ago(9),
    github: ago(20),
    conferences: ago(3),
  };
  it("§10 ①의 4개 소스 카드를 순서대로 만든다", () => {
    const cards = buildFreshnessCards(lastOk, NOW);
    expect(cards.map((c) => c.source)).toEqual(["s2", "cwc", "github", "conferences"]);
  });
  it("각 카드에 3색·경과일·다음 예정(마지막+간격)을 계산", () => {
    const cards = buildFreshnessCards(lastOk, NOW);
    const s2 = cards.find((c) => c.source === "s2")!;
    expect(s2.status).toBe("fresh");
    expect(s2.daysAgo).toBe(2);
    expect(s2.dueInDays).toBe(5); // 마지막 성공 + 간격(7일) = 5일 남음
    const gh = cards.find((c) => c.source === "github")!;
    expect(gh.status).toBe("stale"); // 20일 > 14일(2주기)
    expect(gh.dueInDays).toBe(-13); // 7 - 20 = 이미 13일 지남
  });
  it("마지막 성공 없는 소스는 daysAgo null·지연·dueInDays null", () => {
    const cards = buildFreshnessCards({ s2: ago(1) }, NOW);
    const cwc = cards.find((c) => c.source === "cwc")!;
    expect(cwc.lastOk).toBeNull();
    expect(cwc.daysAgo).toBeNull();
    expect(cwc.status).toBe("stale");
    expect(cwc.dueInDays).toBeNull();
  });
});
```

Run: `npx vitest run tests/ops/schedule.test.ts` → 기대: FAIL — `freshnessIntervalDays is not a function`(2건), 나머지 PASS.

- [ ] **Step 10: 구현 — `src/ops/schedule.ts` 재작성 + `/status` 가드 문구 → 초록 → 커밋 #2**

```ts
/**
 * 운영 스케줄 신선도(§10) — 순수 계산. DB·시각 부수효과 없음(now를 주입받는다).
 *
 * 실무 관례: 크론 모니터의 "신선도 경보" · 상태 페이지 3색. 잡별 최소 간격을 진실로 삼아
 * "요일이 지나서 켠" 경우도 신선도가 판정한다(고정 시각은 규칙일 뿐).
 *
 * 실행 구조 리뉴얼(Task 10) — 간격의 원천은 잡 레지스트리 메타(`JOB_META[id].defaults.intervalDays`) 한 벌이다.
 * 예전 이 파일의 잡 간격 표는 주간 러너 가드·데몬 큐레이션 주기·신선도 카드가 함께 읽었는데, 주기 판정이
 * 데몬의 pickNextJob(src/jobs/scheduler.ts — periodic: lastOkAt + intervalDays ≤ now)과 실패 백오프
 * (src/jobs/backoff.ts)로 옮겨 간 뒤에도 표가 여기 따로 있으면 한쪽만 고쳐지는 날이 온다. 그래서 여기 남는 것은
 * **화면의 신선도 판정**뿐이다(주간 러너의 6일 중복 가드는 러너와 함께 은퇴 — 데몬 기동 만회가 대신한다).
 * 카드는 메타 **기본값**을 쓴다: 잡별 덮어쓰기(job_policy.interval_days)는 판정기(Task 7 state)만 읽는다 —
 * 이 모듈이 DB를 모르는 순수 계산으로 남아야 카드 판정이 표 하나로 테스트된다.
 */
import type { JobId, JobRunName } from "@/jobs/ids";
import { JOB_META } from "@/jobs/registry-meta";

/** job_runs.job 어휘(현행 잡 id ∪ 과거 행 이름 — Task 1 JOB_RUN_NAMES). job-runs.ts의 기록·조회 함수가 이 이름을 받는다. */
export type JobName = JobRunName;

/** 마지막 성공 이후의 **연속 실패**(job_runs에서 읽어 온 사실) — at은 가장 최근 실패의 startedAt,
 *  n은 그 성공 이후 쌓인 실패 수. 계산은 job-runs.ts의 failureStreakOf 한 곳이고 판정은 src/jobs/backoff.ts다. */
export type RunFailure = { at: Date; n: number };

const DAY = 86_400_000;

export type Freshness = "fresh" | "warn" | "stale";

/**
 * 마지막 성공 시각과 잡 간격으로 3색 판정.
 *  - 마지막 성공 없음 → stale(한 번도 안 돔).
 *  - 경과 ≤ 간격 → fresh, 간격 ~ 2×간격 → warn, 2×간격 초과 → stale.
 */
export function freshnessOf(lastOk: Date | null, intervalDays: number, now: number): Freshness {
  if (lastOk == null) return "stale";
  const days = (now - lastOk.getTime()) / DAY;
  if (days <= intervalDays) return "fresh";
  if (days <= intervalDays * 2) return "warn";
  return "stale";
}

/** 상태 탭 ①에 노출하는 소스 — §10: S2·CWC·GitHub·conferences(전부 수확 잡 id다). */
export const FRESHNESS_SOURCES = ["s2", "cwc", "github", "conferences"] as const satisfies readonly JobId[];
export type FreshnessSource = (typeof FRESHNESS_SOURCES)[number];

export const SOURCE_LABEL: Record<FreshnessSource, string> = {
  s2: "S2 계량",
  cwc: "CWC 리더보드",
  github: "GitHub 속도",
  conferences: "학회 라벨",
};

export type FreshnessCard = {
  source: FreshnessSource;
  label: string;
  intervalDays: number;
  lastOk: Date | null;
  /** 마지막 성공으로부터 경과일(내림). 없으면 null. */
  daysAgo: number | null;
  /** 다음 예정까지 남은 일(내림, 음수=이미 지남). 마지막 성공 없으면 null. */
  dueInDays: number | null;
  status: Freshness;
};

/** 신선도 소스의 간격(일) — 잡 메타 기본값. 주기 잡인데 값이 없으면 메타 선언 오류라 던진다(조용한 NaN 카드 금지). */
export function freshnessIntervalDays(source: FreshnessSource): number {
  const days = JOB_META[source].defaults.intervalDays;
  if (days == null) throw new Error(`신선도 소스 ${source}의 intervalDays 기본값이 없다 — src/jobs/registry-meta.ts 확인`);
  return days;
}

/** §10 ① 소스별 신선도 카드 — FRESHNESS_SOURCES 순서 고정. */
export function buildFreshnessCards(
  lastOkBySource: Partial<Record<FreshnessSource, Date>>,
  now: number,
): FreshnessCard[] {
  return FRESHNESS_SOURCES.map((source) => {
    const intervalDays = freshnessIntervalDays(source);
    const lastOk = lastOkBySource[source] ?? null;
    const daysAgo = lastOk == null ? null : Math.floor((now - lastOk.getTime()) / DAY);
    const dueInDays =
      lastOk == null ? null : Math.floor((lastOk.getTime() + intervalDays * DAY - now) / DAY);
    return {
      source,
      label: SOURCE_LABEL[source],
      intervalDays,
      lastOk,
      daysAgo,
      dueInDays,
      status: freshnessOf(lastOk, intervalDays, now),
    };
  });
}
```

`src/app/status/page.tsx` (Edit — Step 1 ⑤에 나온 앵커만):
- `:7` `import { RUNNER_GUARD_DAYS, type Freshness } from "@/ops/schedule";` → `import type { Freshness } from "@/ops/schedule";`
- `:154-155`
```tsx
          신선도 3색은 소스별 주기(아래 주기 N일) 기준이고, 러너 중복 방지 가드는 {RUNNER_GUARD_DAYS}일입니다
          (주기보다 짧아 매주 실행은 통과하되 로그온 만회 시 이중 실행만 막음).
```
→
```tsx
          신선도 3색은 소스별 주기(아래 주기 N일) 기준입니다 — 수확은 상주 러너가 주기가 되면 스스로 돌고,
          러너가 꺼져 있던 동안의 몫은 다음 기동에 만회합니다.
```

Run: `npx vitest run tests/ops/schedule.test.ts tests/ops/status-data.test.ts` → 기대: PASS. `npx tsc --noEmit` → 기대: `scripts/weekly-run.ts`의 `runnerShouldSkip` import 오류 1건만(파일은 Step 13에서 삭제). **이 오류를 이 커밋에 남기지 않으려고** `scripts/weekly-run.ts`·`package.json` 줄을 이 커밋에서 같이 지운다:
```bash
git rm scripts/weekly-run.ts
```
`package.json:16` `    "ops:weekly": "tsx --env-file=.env.local scripts/weekly-run.ts",` 줄 삭제(Edit).
`npx tsc --noEmit` → 기대: 무출력.

커밋 #2:
```bash
git add src/ops/schedule.ts tests/ops/schedule.test.ts src/app/status/page.tsx package.json
cat > .git/TASK10_MSG <<'EOF'
refactor(ops): 신선도 간격을 잡 메타 기본값에서 파생 — 간격 표·주간 러너 가드·curateDue 은퇴

주기 판정은 데몬 pickNextJob(periodic)·실패 백오프(backoff.ts)로 옮겨 갔다. 여기 간격 표가 남으면
두 벌이 되므로 신선도 카드는 JOB_META[id].defaults.intervalDays를 읽는다(freshnessIntervalDays).
일요일 03:00 한 줄 배치(scripts/weekly-run.ts · npm run ops:weekly)와 그 6일 중복 가드도 함께 은퇴 —
수확 잡은 데몬이 주기 도래·기동 만회로 돌린다. JobName은 job_runs 어휘(JobRunName) 별칭으로 남긴다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .git/TASK10_MSG
```

- [ ] **Step 11: 수동 수확 라우트 — deps 원천을 수확 잡 러너로(`tests/api/harvest-route.test.ts` 먼저)**

`tests/api/harvest-route.test.ts` (Edit):
- `:4` `조립이 두 곳(weekly-steps·이 라우트)으로 갈라져` → `조립이 두 곳(구 주간 스텝·이 라우트)으로 갈라져`
- `:7` ` * 라우트 POST를 그대로 부르고, 각 수확 함수가 **주간 스텝(buildWeeklySteps)과 동일한 deps` → ` * 라우트 POST를 그대로 부르고, 각 수확 함수가 **수확 잡 회차(JOB_REGISTRY[id].runRound)와 동일한 deps`
- `:61` `import { buildWeeklySteps, authorHarvestDeps } from "@/ops/weekly-steps";` →
```ts
import { JOB_REGISTRY, type JobCtx } from "@/jobs/registry";
import { authorHarvestDeps } from "@/jobs/runners/harvest";
```
- `post` 상수 정의 끝(`    }) as unknown as NextRequest,\n  );`) 바로 뒤에 추가:
```ts

/** 수확 잡 회차 1번 — 데몬이 부르는 것과 같은 진입점(runRound). 수확 잡은 usesProvider=false라 callLlm·policy를
 *  읽지 않으므로 ctx는 db·log·shouldStop·manual만 채운다(Task 5 harvest.ts). */
async function jobRound(id: "cwc" | "github" | "conferences" | "s2" | "authors") {
  const db = await dbPromise;
  const ctx = { db, log: () => {}, shouldStop: () => false, manual: true } as unknown as JobCtx;
  const def = JOB_REGISTRY[id];
  if (!def.runRound) throw new Error(`${id}는 주기 잡이라 runRound가 있어야 한다`);
  return def.runRound(ctx);
}
```
- replace_all `    const db = await dbPromise;\n` → (빈 문자열 — 5곳, conferences·cwc·github·s2·authors 케이스)
- `await buildWeeklySteps(db).conferences();` → `await jobRound("conferences");` · `.cwc();` → `await jobRound("cwc");` · `.github();` → `await jobRound("github");` · `.s2();` → `await jobRound("s2");` · `.authors();` → `await jobRound("authors");`
- replace_all `weeklyDeps` → `jobDeps`
- 문구: `describe("POST /api/harvest — 조립 단일 원천(주간 스텝과 deps 동일성)", () => {` → `describe("POST /api/harvest — 조립 단일 원천(수확 잡 회차와 deps 동일성)", () => {` · `수동 라우트가 주간과 같은 deps를 받는다` → `수동 라우트가 잡 회차와 같은 deps를 받는다` · `동일 deps + limit 노브(수동 기본 20 · 주간 30)` → `동일 deps + limit 노브(수동 기본 20 · 잡 회차 30)` · `// 주간 고정` → `// 잡 회차 고정`

Run: `npx vitest run tests/api/harvest-route.test.ts`
기대(Step 1 ② 결과별): A(Task 5가 deps를 옮김) → **FAIL** `expected {…} to be {…}`(라우트는 아직 weekly-steps의 다른 객체를 넘긴다 — 동일성 핀이 표류를 잡는다). B(Task 5가 weekly-steps에서 import) → **FAIL** authors 케이스(`authorHarvestDeps`가 harvest.ts에서 export되지 않아 undefined) — 나머지는 아직 같은 객체라 PASS.

- [ ] **Step 11b(조건부 — Step 1 ②가 B일 때만): deps 조립 이사**

`src/jobs/runners/harvest.ts`에서 `from "@/ops/weekly-steps"` import 줄을 지우고, 그 파일 import 절 바로 뒤에 아래를 붙인다(= `src/ops/weekly-steps.ts:13-74` 원문 — 이미 있는 import는 중복을 합친다):
```ts
import {
  type HarvestDeps, type AuthorHarvestDeps, type S2FillDeps,
} from "@/ingest/harvest";
import { s2ById, s2ByArxivId, s2References, s2CitationContexts, s2AuthorDetails, s2AuthorPapers } from "@/ingest/semantic-scholar";
import {
  seedCwcBenchmarks, syncCwcTaxonomy, seedCwcMethods, logCwcDescriptionChanges, type CwcHarvestDeps,
} from "@/ingest/harvest-cwc";
import { cwcPaperByArxiv, cwcEvalsByPaper, cwcLeaderboardCount, cwcAreasWithTasks, cwcMethodsPage } from "@/ingest/cwc";
import { ghFetchRepo, type GithubDeps } from "@/ingest/github";
import { cwcConferenceList, hfDatasetSha, hfRowsPage, hfFilterArxiv, type ConfDeps } from "@/ingest/conferences";

// ─── 수확 deps 조립 단일 원천(S-Task B1 — 구 src/ops/weekly-steps.ts에서 이사, 실행 구조 리뉴얼 Task 10) ─────
// 진입점(수확 잡 회차 · 수동 /api/harvest)은 아래를 그대로 넘긴다 — 진입점에서 deps를 다시 조립하지 말 것
// (한쪽만 배선이 갱신되는 표류의 재발 경로 — 08-22 conferences filter 누락 실사고). 동일성 핀: tests/api/harvest-route.test.ts.

/** S2 수확 3연쇄 fetch 조립. paceMs는 운영 노브라 진입점이 정한다(잡 회차 1100 고정 · 수동 body.paceMs). */
export function s2HarvestDeps(paceMs: number): HarvestDeps {
  return { paper: s2ById, references: s2References, reception: s2CitationContexts, paceMs };
}
/** 폴백 논문(메타 사슬 2·3단으로 들어온 s2Id null 논문) S2 채움 조립 — S2 호출 1종. */
export function s2FillDeps(paceMs: number): S2FillDeps {
  return { byArxivId: s2ByArxivId, paceMs };
}
/** 저자 프로필 수확 2연쇄(details·papers) 조립 — harvestAuthorProfiles의 deps 인자. */
export const authorHarvestDeps: AuthorHarvestDeps = { details: s2AuthorDetails, papers: s2AuthorPapers };
export const cwcHarvestDeps: CwcHarvestDeps = { paper: cwcPaperByArxiv, evalsByPaper: cwcEvalsByPaper, leaderboardCount: cwcLeaderboardCount };
export const confHarvestDeps: ConfDeps = { list: cwcConferenceList, sha: hfDatasetSha, rowsPage: hfRowsPage, filter: hfFilterArxiv };
export const githubHarvestDeps: GithubDeps = { fetchRepo: ghFetchRepo };

/** CWC 분류·메서드·벤치마크 **수동 전체 재시드**(/api/harvest cwcSync 분기 전용 — 잡 회차 아님).
 *  반환이 곧 응답 JSON 형상(불변). */
export async function runCwcSync(db: Db) {
  const taxonomy = await syncCwcTaxonomy(db, cwcAreasWithTasks);
  const seed = await seedCwcMethods(db, cwcMethodsPage);
  // 벤치마크 시드(§4-1) — 이전 주기 수확이 papers.benchmark_dataset에 실어온 문자열을 엔티티+링크로 승격(외부 콜 없음, 멱등).
  const bench = await seedCwcBenchmarks(db);
  // upstream이 무엇을 바꿨는지 남긴다 — 재수확이 조용히 덮어쓰던 것의 유일한 흔적.
  await logCwcDescriptionChanges(db, { methods: seed.descriptionChanges, tasks: taxonomy.descriptionChanges });
  return {
    areas: taxonomy.areas,
    tasks: taxonomy.tasks,
    methodsSeeded: seed.methods,
    benchmarksSeeded: bench.benchmarks,
    benchmarkLinks: bench.links,
    descriptionChanges: { methods: seed.descriptionChanges, tasks: taxonomy.descriptionChanges },
  };
}
```
(`Db` 타입 import가 없으면 `import type { Db } from "@/db/client";`를 추가.) `grep -n "ops/weekly-steps" -r src/jobs` → 기대: 0줄.

- [ ] **Step 12: 라우트 import 교체 → 초록 → 커밋 #3**

`src/app/api/harvest/route.ts` (Edit):
- `:7-9` `import {\n  s2HarvestDeps, authorHarvestDeps, cwcHarvestDeps, confHarvestDeps, githubHarvestDeps, runCwcSync,\n} from "@/ops/weekly-steps";` → 같은 이름 목록에 `} from "@/jobs/runners/harvest";`
- `:19-21` ` * S-Task B1: 이 라우트는 분기·노브(limit/paceMs/maxScans)만 갖고, 수확 deps 조립은 전부` / ` * @/ops/weekly-steps의 단일 원천에 위임한다 — 여기서 deps를 다시 조립하면(과거 conferences` → 둘째 줄만 ` * @/jobs/runners/harvest(수확 잡 러너)의 단일 원천에 위임한다 — 여기서 deps를 다시 조립하면(과거 conferences`
- `:32` `    // 수동 전체 재시드(주간 스텝 아님) — 조립·응답 형상은 runCwcSync가 정본.` → `    // 수동 전체 재시드(잡 회차 아님) — 조립·응답 형상은 runCwcSync가 정본.`

Run: `npx vitest run tests/api/harvest-route.test.ts` → 기대: PASS 7/7. `npx tsc --noEmit` → 무출력.

커밋 #3:
```bash
git add src/app/api/harvest/route.ts tests/api/harvest-route.test.ts   # 11b를 했으면 src/jobs/runners/harvest.ts 추가
cat > .git/TASK10_MSG <<'EOF'
refactor(harvest): 수동 수확 라우트의 deps 원천을 수확 잡 러너로

주간 스텝 조립(weekly-steps)이 은퇴하므로 /api/harvest는 src/jobs/runners/harvest.ts의 deps를 넘긴다.
동일성 핀(harvest-route.test.ts)은 이제 라우트 ↔ JOB_REGISTRY[id].runRound를 대조한다 — 두 진입점이
독자 조립으로 갈라지던 08-22 표류(conferences filter 누락)의 재발 경로를 그대로 막는다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .git/TASK10_MSG
```

- [ ] **Step 13: 은퇴 파일 삭제(소스 16 + 테스트 15 — `daemon-startup` 둘은 존치, R31)**

```bash
git rm --ignore-unmatch \
  src/ops/weekly-steps.ts src/ops/weekly-handler.ts src/ops/run-weekly.ts \
  src/app/status/note-policy.tsx src/app/status/run-controls.tsx \
  src/app/api/notes/policy/route.ts src/app/api/notes/policy/logic.ts src/app/api/notes/curate-now/route.ts \
  src/app/api/ops/run/route.ts \
  src/notes/run-policy.ts src/notes/policy-store.ts src/notes/policy-client.ts src/notes/run-opts.ts \
  src/notes/stage-mode.ts src/notes/drain-notes.ts src/notes/note-runner-loop.ts \
  tests/ops/weekly-steps.test.ts tests/ops/weekly-handler.test.ts tests/ops/run-weekly.test.ts \
  tests/notes/run-policy.test.ts tests/notes/policy-store.test.ts tests/notes/policy-client.test.ts \
  tests/notes/run-opts.test.ts tests/notes/stage-mode.test.ts tests/notes/drain-notes.test.ts \
  tests/notes/note-runner-loop.test.ts \
  tests/api/curate-now.test.ts tests/api/notes-policy-run-now.test.ts tests/api/notes-policy-validate.test.ts \
  tests/home/note-policy-options.test.ts tests/home/note-policy-paused-render.test.tsx
npx tsc --noEmit 2>&1 | head -20
```
기대: 남는 오류는 `src/notes/run-budget.ts`·`src/notes/select-targets.ts`(stage-mode import)와 `tests/notes/{run-budget,select-targets}.test.ts`뿐 — Step 14에서 없앤다. 그 밖이면 Step 1 ① 누락이므로 BLOCKED.

- [ ] **Step 14: 소비처 축소 — run-budget·select-targets·notify·큐레이터 카드·/status 잔여·등록부**

`src/notes/run-budget.ts` — 전체 재작성:
```ts
/**
 * 러너 CLI 플래그 읽기 한 자리 — `--name <value>` 규약(순수).
 *
 * **플래그 이름을 src에서 읽는 이유**: 러너 본체(`scripts/note-run.ts`)는 import하면 main()이 돌아 테스트가
 * 못 부르므로, 읽기 규약이 거기 인라인이면 값 누락·위치 처리가 테스트 밖에 산다. 공급자 선택(`--provider` —
 * llm-provider.ts)과 러너(`--job` 등 — Task 7)가 이 한 함수를 쓴다.
 *
 * 역사: 이 파일은 회차 예산 3종(논문·개념·검증)을 실행 단계별로 해석하던 예산 해석기의 집이었다. 실행 구조
 * 리뉴얼(Task 10)에서 예산이 잡별 **시간당 상한**(job_policy.per_hour)으로 바뀌고 단계 CLI가 `--job <id>`로 은퇴해
 * 해석기는 사라졌다 — 파일 이름은 import 경로 안정(llm-provider.ts·note-run.ts)을 위해 남긴다.
 */

/** argv에서 `--name <value>`를 읽는다(값이 없으면 null). 러너의 나머지 플래그도 이 규약을 쓴다. */
export function readFlag(argv: readonly string[], name: string): string | null {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
}
```

`tests/notes/run-budget.test.ts` — 전체 재작성:
```ts
/**
 * 러너 CLI 플래그 읽기(순수) — `scripts/note-run.ts`는 import하면 main()이 돌아 테스트가 못 부르므로
 * 규약이 src/notes/run-budget.ts에 산다. 예산 해석기(단계별 회차 예산)는 실행 구조 리뉴얼 Task 10에서 은퇴 —
 * 예산은 잡별 시간당 상한(Task 2·Task 3 테스트)이 지킨다.
 */
import { describe, it, expect } from "vitest";
import { readFlag } from "@/notes/run-budget";

describe("readFlag", () => {
  it("`--name value`를 읽고 없으면 null", () => {
    expect(readFlag(["node", "x", "--job", "enrich"], "job")).toBe("enrich");
    expect(readFlag(["node", "x", "--job", "enrich"], "provider")).toBeNull();
    expect(readFlag(["node", "x", "--job"], "job")).toBeNull(); // 값이 없으면 없는 것으로
  });
});
```

`src/notes/select-targets.ts`:
- (Edit) `:8` `// 러너는 이 둘을 직접 부르지 않고 selectTargetsForMode(파일 끝)를 부른다 — 회차 예산과 겹침 제외가 거기 산다.` → `// 러너는 이 둘을 직접 부르지 않는다 — 잡 러너(note·suggest, src/jobs/runners/note.ts)는 파일 머리의 큐 단위 판(countPaperQueue·nextPaperTarget)을 쓴다. 회차 예산은 잡별 시간당 상한이 대신한다.`(Task 4가 이미 고쳤으면 건너뜀)
- (Edit) `:13-14` `// 러너가 부르는 진입점은 이 파일의 selectTargetsForMode 하나이고, 그 함수가 두 예산을 각각 들고` + `// 양쪽 게이트를 부른다(러너에 큐 분기를 흩뿌리지 않는다).` → 두 줄 삭제
- (Edit) `import { selectEnrichTargets, type EnrichTarget } from "@/classify/enrich-targets";` 줄 삭제 · `import type { StageMode } from "./stage-mode";` 줄 삭제
- (Bash) 옛 심볼 둘(`ModeTargets`·`selectTargetsForMode`)만 **심볼 앵커**로 제거 — `ModeTargets` 머리주석부터 `selectTargetsForMode`의 열 0 닫는 `}`까지. 파일 머리 마커 블록(`// ── 잡 레지스트리 큐 술어(T4a) ──` 아래, Task 4 (T4a))는 그 범위 밖이라 남는다(R30 — "앵커부터 EOF까지" 절단은 Task 4 블록이 파일 끝에 있을 때 그것까지 지운다). 작업 트리는 CRLF(core.autocrlf)라 줄끝을 보존한다:
```bash
node -e '
const fs=require("fs");const f="src/notes/select-targets.ts";const s=fs.readFileSync(f,"utf8");
const a=s.indexOf("/** 한 회차가 실제로 손댈 대상");                 // 옛 심볼 ① ModeTargets 머리주석
const fn=s.indexOf("export async function selectTargetsForMode(");   // 옛 심볼 ②
if(a<0||fn<0||fn<a) throw new Error("앵커 없음/순서 어긋남: ModeTargets·selectTargetsForMode");
const close=/\r?\n\}(\r?\n|$)/g; close.lastIndex=fn;                  // 함수 본문을 닫는 열 0의 }
const m=close.exec(s); if(!m) throw new Error("selectTargetsForMode 닫는 } 없음");
const b=m.index+m[0].length;
const cut=s.slice(a,b);
if(/잡 레지스트리 큐 술어|function countPaperQueue|function nextPaperTarget|type PaperQueue/.test(cut))
  throw new Error("절단 범위에 Task 4 큐 헬퍼가 들어 있다 — 중단(R30)");
const nl=s.includes("\r\n")?"\r\n":"\n";
const head=s.slice(0,a).replace(/\s+$/,""), tail=s.slice(b).replace(/^\s+/,"");
fs.writeFileSync(f,(tail?head+nl+nl+tail:head).replace(/\s+$/,"")+nl);'
grep -nE "^export (type ModeTargets|async function selectTargetsForMode)|^import .*\b(StageMode|selectEnrichTargets)\b" src/notes/select-targets.ts   # 기대: 0줄
grep -n "// ── 잡 레지스트리 큐 술어(T4a) ──" src/notes/select-targets.ts                                                               # 기대: 1줄(Step 1 ⑨가 0이었으면 0)
grep -cE "^export (type PaperQueue|async function (countPaperQueue|nextPaperTarget))\b" src/notes/select-targets.ts               # 기대: 3(보존)
```
(Task 4 블록의 주석이 "구 selectTargetsForMode의 A/B 겹침 제외"를 서술하므로 심볼 이름 grep은 **코드 줄**로 한정했다 — 주석 속 역사는 남는다.)

`tests/notes/select-targets.test.ts`:
- (Edit) `:4` `import { papers, paperNotes, methods, paperMethods, ingestJobs } from "@/db/schema";` → `import { papers, paperNotes, ingestJobs } from "@/db/schema";` · `:5` `import { selectNoteTargets, selectSuggestTargets, selectTargetsForMode, countBacklog } from "@/notes/select-targets";` → `import { selectNoteTargets, selectSuggestTargets, countBacklog } from "@/notes/select-targets";`
- (Bash) 헬퍼 4개 + describe 2개(`:137-300`) 제거:
```bash
node -e '
const fs=require("fs");const f="tests/notes/select-targets.test.ts";const s=fs.readFileSync(f,"utf8");
const a=s.indexOf("/** 노트가 없는 편 = A 전용 대상. */");
const m=s.indexOf(" * T9 리뷰 R1 ② — 데몬은 30초마다");
const b=s.lastIndexOf("/**",m);
if(a<0||m<0||b<=a) throw new Error("앵커 불일치");
fs.writeFileSync(f,s.slice(0,a)+s.slice(b));'
grep -n "mkAOnly\|mkEnrich\|selectTargetsForMode" tests/notes/select-targets.test.ts   # 기대: 0줄
```

`src/notes/notify.ts`:
- (Edit) `:2-3` ` * 러너 깨우기 NOTIFY 한 자리(스펙 §7.4·§8.4). 채널은 `NOTE_RUNNER_CHANNEL` 하나, 페이로드는` / `` * `paper_ready:<id>` · `run_now` · `curate` · `resume` 넷뿐이다(듣는 쪽 LISTEN은 T9 데몬).`` → 둘째 줄을 `` * `paper_ready:<id>` · `run:<jobId>` · `resume:<provider>` 셋이다(정본 파서 src/jobs/signals.ts parseSignal — 듣는 쪽은 scripts/note-run.ts 데몬).``로(Task 3/Task 7이 이미 고쳤으면 건너뜀)
- (Bash) `notifyCurate` 블록 제거:
```bash
node -e '
const fs=require("fs");const f="src/notes/notify.ts";const s=fs.readFileSync(f,"utf8");
const m=s.indexOf(" * 큐레이션 신호(개념 층 §3.1)");
if(m<0){console.log("notifyCurate 없음 — 건너뜀");process.exit(0);}
const b=s.lastIndexOf("/**",m);
fs.writeFileSync(f,s.slice(0,b).replace(/\s+$/,"")+"\n");'
grep -n "notifyCurate\|export async function" src/notes/notify.ts   # 기대: notifyNoteRunner 1줄만
```

- [ ] **Step 14a: 큐레이터 카드 [지금 큐레이션] → `/api/jobs/curate/run`** (Step 1 ⑥ 경로; 0파일이면 건너뜀)

그 파일(Edit):
- ` * "완료"가 아니라 "요청했습니다"다. 실행 중 표시 + 완료 시 router.refresh()는 run-controls.tsx 관례.` → ` * "완료"가 아니라 "요청했습니다"다. 실행 중 표시 + 완료 시 router.refresh()는 section-editor.tsx 관례.`
- `      const res = await fetch("/api/notes/curate-now", { method: "POST" });` → `      const res = await fetch("/api/jobs/curate/run", { method: "POST" }); // Task 8 — 수동 요청 표지 + NOTIFY run:curate`
- `      // 202 = 받았다(끝났다가 아니다). 러너가 꺼져 있으면 이 신호는 사라진다 — 플래그가 없다` + `      // (notify.ts notifyCurate 도크). 대신 러너는 7일 주기를 스스로 재므로 문구가 그 사실을 말한다.` → `      // 202 = 받았다(끝났다가 아니다). 러너가 꺼져 있어도 요청은 job_policy.manual_requested_at에 남아` + `      // 다음 기동 때 돈다(구 큐레이션 신호는 플래그가 없어 유실됐다 — 실행 구조 리뉴얼 Task 8·Task 10).`
- `"러너에 큐레이션을 요청했습니다 — 끝나면 이 목록이 채워집니다(러너가 꺼져 있으면 다음 주기에 스스로 돕니다)."` → `"러너에 큐레이션을 요청했습니다 — 끝나면 이 목록이 채워집니다(러너가 꺼져 있으면 다음 기동 때 돕니다)."`

- [ ] **Step 14b: `/status` 잔여 문구**(Step 1 ⑤에 남은 앵커만 — 없는 것은 Task 9가 이미 고친 것)

`src/app/status/page.tsx` (Edit):
- `:113` `    // (웹은 DB runNowRequested만 세우고 CLI 러너가 읽어 판단·소비)으로 가능해졌다 — 아래 "노트 배치 정책" 블록.` → `    // (웹은 DB 표지만 세우고 상주 러너가 읽어 판단·소비)으로 가능해졌다 — 지금은 잡 관리(/status/jobs)의 [지금 실행].`
- `hint: "아래 '수동 실행 → LLM 판정'으로 소진"` → `hint: "인용 판정(judge) 잡이 대기분이 있으면 틱마다 소진 — 즉시는 잡 관리(/status/jobs)의 [지금 실행]"`
- `hint: "본문 → 노트(정리 노트). 아래 '노트 배치 정책'에서 편수·시간 창 조정 또는 '지금 실행'"` → `hint: "본문 → 노트(정리 노트). note 잡이 도착 즉시 처리 — 켜기/끄기·시간당 상한·[지금 실행]은 잡 관리(/status/jobs)"`
- 앵커 `예약 실행과 '지금 실행'도 이 큐를 비운다: 회당 편수를 정리 노트가 먼저 쓰고 남은 만큼 연결 제안이 가져간다(정리 노트가 밀려 있으면 연결 제안은 그만큼 늦게 준다). 연결 제안만 몰아서 비우려면 npm run notes:run -- --stage suggest` → `suggest 잡이 note 잡과 따로 시간당 상한만큼 비운다(잡 관리 /status/jobs). 한 번에 몰아 비우려면 npm run notes:run -- --once --job suggest`
- 앵커 `기본값은 꺼짐(0종)이니 켜려면 아래 '노트 배치 정책'에서 회당 개념 수를 올리세요. 1종만 시험해 보려면 npm run notes:run -- --stage enrich --limit 1` → `enrich 잡이 조용한 시간 창 안에서 시간당 상한만큼 돈다(켜기·상한은 잡 관리 /status/jobs). 1종만 시험하려면 그 행의 [지금 실행]`
- 앵커 `벤치마크 검증 뒤 순서라 회당 검증(V) 예산이 작으면 밀린다. 초기 소진: npm run notes:run -- --stage verify --verify-limit N` → `verify.author 잡이 벤치마크·기관 검증과 따로 시간당 상한만큼 돈다(잡 관리 /status/jobs). 초기 소진: npm run notes:run -- --once --job verify.author`
- 앵커 `벤치마크·저자 뒤 셋째 순서라 예산이 작으면 가장 먼저 밀린다. 초기 소진: npm run notes:run -- --stage verify --verify-limit N` → `verify.institution 잡이 따로 시간당 상한만큼 돈다(잡 관리 /status/jobs). 초기 소진: npm run notes:run -- --once --job verify.institution`

- [ ] **Step 14c: 이력 이름표 — Task 2 `jobLabelOf` 한 함수(판정 R19·R27)**(Step 1 ④·④b에 나온 곳만)

잡 라벨 함수는 Task 2 `src/jobs/registry-meta.ts`의 `jobLabelOf(job: JobId | LegacyJobName): string` **하나**다(현행 id = 메타 라벨, 과거 행 weekly·evolution·notes = `LEGACY_JOB_LABELS`, 모르는 값 = 원문). 화면 파일에 라벨 표·라벨 함수(`JOB_LABEL`·`jobLabel`·`runJobLabel`)를 두지 않는다 — 두면 구 잡 이름이 소스 곳곳에 되살아나고(트립와이어 허용 목록은 ids.ts·registry-meta.ts 둘뿐) 라벨이 갈린다.

- `src/app/status/page.tsx` — `const JOB_LABEL: Record<string, string> = {`부터 그 닫는 `};`(`  curate: "개념 큐레이션",` 다음 줄)까지 13줄과 그 뒤 빈 줄 1개 삭제 · `{JOB_LABEL[r.job] ?? r.job}` → `{jobLabelOf(r.job)}` · `import { withFrom } from "@/app/nav-back";` 앞에 `import { jobLabelOf } from "@/jobs/registry-meta";` 한 줄 추가(이미 registry-meta import가 있으면 합친다). `r.job`은 `JobRunRow.job` = Task 1 `jobRuns.job` 어휘(`JobId | LegacyJobName`)라 캐스트가 필요 없다 — tsc가 `string`이라고 하면 캐스트로 덮지 말고 BLOCKED("JobRunRow.job 형이 넓다: <줄>"). Task 9가 이 목록을 `RunView`(Task 8 `toRunView` — `label` 칸 포함)로 바꿔 놓았으면 `r.label`을 그대로 쓰고 이 항목은 건너뛴다.
- Step 1 ④·④b가 그 밖(예: Task 9 이력 표의 구 라벨 맵·자체 `jobLabel`/`runJobLabel`)을 보고했다면: 그 표·함수 선언을 지우고 호출을 `jobLabelOf(x)`로 — 같은 수법(인자가 `JobId | LegacyJobName`형이 아니면 위와 같이 BLOCKED).

Run: `npx vitest run tests/jobs/retired-names.test.ts` → 기대: ③ LEGACY 케이스에서 `src\app\status\page.tsx` 히트가 사라진다.

- [ ] **Step 14d: 스케줄러 등록부·package.json**

`scripts/register-task.ps1` — 전체 재작성:
```powershell
# 작업 스케줄러 등록 — 노트 러너 상주 데몬(인박스 여정 §7.9 · 실행 구조 리뉴얼) 등록/제거.
#
# 실행: 이 프로젝트 폴더에서
#   .\scripts\register-task.ps1            # Ah-NotesRunner 등록(로그온 시작·죽으면 1분 뒤 재시작)
# 제거:
#   .\scripts\register-task.ps1 -Remove    # Ah-NotesRunner 제거
#
# 실행 구조 리뉴얼(2026-09-23)로 주간 수확 러너(Ah-WeeklyRunner — 일요일 03:00 한 줄 배치)는 은퇴했다:
# 수확 6종(cwc·github·conferences·s2·authors·rebuild)과 인용 판정(judge)이 데몬의 잡(주기·배치)이 되어
# 같은 프로세스가 주기 도래·실패 백오프·기동 만회를 스스로 잰다. 이미 등록된 구 작업의 해제는 코디네이터
# 운영 절차(스펙 §7)다:
#   schtasks /Delete /TN Ah-WeeklyRunner /F
# ⚠ 이 스크립트의 -Remove만 쓰면 -TaskName 기본값(Ah-NotesRunner = 데몬)이 지워진다 — 구 작업 해제에 쓰지 말 것.
#
# F-2: 이 작업은 "프로세스를 언제 띄우나"만 담당한다 — "무엇을 할지"(잡별 켜짐·시간당 상한·주기·공급자·
# 시간 창)는 DB llm_policy·job_policy가 결정하고 /status/jobs에서 웹으로 편집한다(OS 스케줄러는 웹이
# 절대 건드리지 않는다 — 무인증 앱에 OS 권한을 주지 않기 위함). 그래서 여기 -Argument에는 정책을
# 덮어쓸 인자를 절대 넣지 않는다(넣으면 웹 제어가 무력화된다).
#
# 중복 실행은 러너가 막는다: pg_try_advisory_lock(NOTE_RUNNER_LOCK_KEY) — 두 번째 프로세스는 데몬을
# 깨우는 신호만 보내고 즉시 끝난다. 데몬이라 트리거는 로그온 하나다(반복 틱 없음 — 깨우기는 LISTEN
# note_runner와 30초 안전망이 한다). 구독 소모는 트리거가 아니라 정책(시간 창·시간당 상한·일일 총량)이
# 막는다: 할 일이 없으면 데몬은 집계 질의와 잠금 확인만 돌리고 LLM은 실제로 할 일이 있을 때만 부른다.
# 죽으면 1분 뒤 무제한 재시작 — 기동 복구(미완 job_runs를 aborted로 종결·대기는 DB 상태에서 재계산)가
# 있어 강제 종료가 안전하다.

param(
  # 호환용(구 호출 `-Job notes`가 깨지지 않게) — 값은 notes 하나뿐이다.
  [ValidateSet("notes")]
  [string]$Job = "notes",
  [string]$TaskName = "Ah-NotesRunner",
  [switch]$Remove
)

$ErrorActionPreference = "Stop"

if ($Remove) {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "제거됨: $TaskName"
  } else {
    Write-Host "없음: $TaskName"
  }
  return
}

# 프로젝트 루트 = 이 스크립트의 부모의 부모(scripts\ 상위).
$ProjectDir = Split-Path -Parent $PSScriptRoot
$Npm = Join-Path $env:ProgramFiles "nodejs\npm.cmd"
if (-not (Test-Path $Npm)) { throw "npm.cmd 없음: $Npm — Node.js 설치 경로 확인" }
if (-not (Test-Path (Join-Path $ProjectDir ".env.local"))) { throw ".env.local 없음: $ProjectDir" }

Write-Host "프로젝트: $ProjectDir"
Write-Host "npm:      $Npm"
Write-Host "Job:      $Job"

# -Argument에는 러너 플래그를 넣지 않는다 — 데몬은 인자 없이 뜨고(인자는 --once·--job 수동 전용), 중복 실행은
# advisory lock이 막는다.
#
# run-hidden.vbs를 거쳐 **창 없이** 실행한다(2026-08-04) — 데몬은 로그온 내내 떠 있으므로 창이 있으면 방해다.
# 진행 상황은 /status/jobs(잡 표 + job_runs 이력)가 보여주므로 터미널은 필요 없다.
# 셰임은 종료까지 대기해 종료 코드를 보존한다 — 그래야 LastTaskResult로 실패를 볼 수 있다(실제로
# Docker가 꺼져 러너가 exit 1로 죽던 것을 그 값으로 발견했다). stdout은 logs\notes-run.log로 간다.
$Vbs = Join-Path $PSScriptRoot "run-hidden.vbs"
if (-not (Test-Path $Vbs)) { throw "run-hidden.vbs 없음: $Vbs" }
$Exec = Join-Path $env:SystemRoot "System32\wscript.exe"
# 인자 4개(셰임 경로·프로젝트·npm 경로·npm 인자). "run notes:run"은 반드시 한 덩어리로 인용한다 —
# 쪼개지면 셰임이 "run"만 받아 npm이 스크립트 목록만 출력하고 조용히 성공한다(실측으로 확인한 함정).
$Argument = "`"$Vbs`" `"$ProjectDir`" `"$Npm`" `"run notes:run`""
# -User 없는 -AtLogOn은 "모든 사용자" 트리거라 비관리자 등록이 Access is denied(0x80070005)로 죽는다
# (2026-09-19 실측) — 본인 로그온으로 한정한다.
$Triggers = @(New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME")
$TriggerDesc = "로그온(본인 사용자) — 상주 데몬이라 반복 틱 없음"
$Description = "Ah 논문 서재 러너 상주 데몬(실행 구조 리뉴얼). npm run notes:run — 잡 레지스트리(노트·연결 제안·보강·검증 3종·큐레이션·인용 판정·수확 6종)를 라운드로빈으로 돈다. 켜짐·시간당 상한·주기·공급자·시간 창은 llm_policy·job_policy(웹 /status/jobs 편집)가 결정. 중복 실행은 pg_try_advisory_lock이 막고, 죽으면 1분 뒤 재시작(무제한)."
# 데몬이라 실행 시간 제한이 없어야 한다([TimeSpan]::Zero = 무제한). 죽으면 1분 뒤 재시작을
# 999회까지 — 크래시·재부팅·DB 재시작 어느 쪽이든 사람이 손대지 않아도 돌아온다(D11).
$Settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -DontStopIfGoingOnBatteries `
  -AllowStartIfOnBatteries `
  -RestartCount 999 `
  -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero)

$Action = New-ScheduledTaskAction -Execute $Exec -Argument $Argument -WorkingDirectory $ProjectDir

$Principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Triggers `
  -Settings $Settings -Principal $Principal -Force `
  -Description $Description | Out-Null

Write-Host ""
Write-Host "등록 완료: $TaskName"
Write-Host "  Action(실행 명령): $Exec $Argument"
Write-Host "  Trigger(트리거):   $TriggerDesc"
Write-Host "  확인:   Get-ScheduledTask -TaskName $TaskName"
Write-Host "  즉시 실행 테스트: Start-ScheduledTask -TaskName $TaskName"
Write-Host "  로그:   러너는 job_runs 테이블에 이력을 남깁니다(/status/jobs 에서 확인)"

# 실제로 등록된 반복 설정을 그 자리에서 출력해 확인 — OS에 실제로 저장된 트리거를 다시 읽어와야 등록 API가
# 우리 의도대로 반영했는지 신뢰할 수 있다(New-ScheduledTaskTrigger가 만든 메모리상 객체만 보면 등록 과정의
# 손실을 놓칠 수 있음).
Write-Host ""
Write-Host "등록된 실제 Triggers:"
(Get-ScheduledTask -TaskName $TaskName).Triggers | ForEach-Object {
  Write-Host "  StartBoundary: $($_.StartBoundary)"
  if ($_.Repetition) {
    Write-Host "  Repetition.Interval:          $($_.Repetition.Interval)"
    Write-Host "  Repetition.Duration:          $($_.Repetition.Duration)"
    Write-Host "  Repetition.StopAtDurationEnd: $($_.Repetition.StopAtDurationEnd)"
  }
}
```
(실행 금지 — Global Constraints. 파싱만: `powershell -NoProfile -Command "[void][ScriptBlock]::Create((Get-Content -Raw scripts/register-task.ps1))"` → 기대: 무출력.)

(`package.json`의 `ops:weekly` 줄은 Step 10에서 이미 지웠다.)

- [ ] **Step 15: 주석 현행화(죽은 파일·이름을 가리키던 줄) — 전부 Edit 1줄 치환**

| 파일:줄 | old(앵커) | new |
|---|---|---|
| `src/ingest/harvest.ts:97` | `두 진입점(주간 authors 스텝·/api/harvest {authors:true})이 같은 조립` | `두 진입점(수확 잡 authors·/api/harvest {authors:true})이 같은 조립` |
| `src/ingest/harvest.ts:98` | ` * (weekly-steps.ts authorHarvestDeps)을 넘긴다` | ` * (src/jobs/runners/harvest.ts authorHarvestDeps)을 넘긴다` |
| `src/ingest/harvest.ts:110` | `— weekly-handler.ts:57 `{ updated }` 감싸기·` | `— 수확 잡 authors 회차(src/jobs/runners/harvest.ts)의 단위 수·` |
| `src/ingest/harvest.ts:158` | `조립은 weekly-steps.ts s2FillDeps 한 곳` | `조립은 src/jobs/runners/harvest.ts s2FillDeps 한 곳` |
| `src/institutions/seed.ts:10` | `주간 s2 스텝 뒤(weekly-steps.ts — ` | `수확 잡 s2 회차 뒤(src/jobs/runners/harvest.ts — ` |
| `src/ingest/github.ts:104` | `/** weekly·수동 배치용 회당 상한:` | `/** 수확 잡(github)·수동 배치용 회당 상한:` |
| `src/classify/entity-description.ts:5` | `우리가 여기에 쓰면 다음 일요일에 사라진다(`Ah-WeeklyRunner` 03:00).` | `우리가 여기에 쓰면 다음 cwc 수확 회차(상주 러너의 주기 잡 — 7일)에 사라진다.` |
| `src/classify/enrich-targets.ts:159` | `러너 배치 틱(note-runner-loop.ts `drain_batch`)과` | `enrich 잡(배치 — 시간 창·시간당 상한, src/jobs/runners/enrich.ts)과` |
| `src/notes/prompts.ts:145` | ` *  (1) `--stage all/note` 직후: 방금 파스한 정리 노트 출력에서, (2) `--stage suggest`: DB에 저장된 노트에서.` | ` *  (1) note 잡(노트 직후 같은 논문의 suggest를 이어 붙인다): 방금 파스한 정리 노트 출력에서, (2) suggest 잡: DB에 저장된 노트에서.` |
| `src/notes/suggest-input.ts:1` | `// `--stage suggest`(정리 노트 없이 연결 제안만 재실행)의 입력 복원` | `// suggest 잡(정리 노트 없이 연결 제안만 재실행 — 노트 있음 ∧ suggestVersion 낡음)의 입력 복원` |
| `src/notes/claude-args.ts:4` | `(note-runner-loop.ts와 같은 방식 —` | `(src/jobs/scheduler.ts와 같은 방식 —` |
| `src/notes/run-enrich.ts:9` | `(claude-args.ts·note-runner-loop.ts·run-budget.ts와 같은 관례)` | `(claude-args.ts·src/jobs/scheduler.ts와 같은 관례)` |
| `src/notes/run-enrich.ts:127` | `(claude-args.ts·note-runner-loop.ts와 같은 관례)` | `(claude-args.ts·src/jobs/scheduler.ts와 같은 관례)` |
| `src/classify/section-write.ts:125` | `(ingest-note.ts:49·policy-store.ts와 같은 함정` | `(ingest-note.ts:49와 같은 함정` |
| `src/app/entity-sections-client.ts:2` | `(notes/policy-client.ts 선례)` | `(이 리포의 클라 래퍼 관례 — entity-refresh-client.ts도 같다)` |
| `src/app/section-editor.tsx:35` | `(note-policy.tsx와 같은 계약)` | `(entity-sections-client.ts 머리주석의 계약)` |
| `src/curate/candidates.ts:73` | `(`lastOkOf`는 이제 주기 판정 curateDue 쪽에서만 쓰인다)` | `(주기 판정은 데몬 잡 상태 — src/jobs/state.ts — 가 한다)` |
| `src/curate/run.ts:110` | `//    `lastOkOf`는 이제 주기 판정(curateDue) 쪽에서만 쓰인다.` | `//    주기 판정은 데몬 잡 상태(src/jobs/state.ts — periodic curate)가 한다.` |
| `src/ops/job-runs.ts:125`(Task 8이 남겼으면) | `생산자 실측(생산 경로는 recordRun 8스텝(weekly-steps)+weekly 행(run-weekly)뿐):` | `생산자 실측(은퇴 전 기준 — 수확 스텝·weekly 묶음 행. 지금 생산은 src/jobs/runners/*·run-record.ts):` |
| `src/ops/job-runs.ts:126` | `run-weekly.ts가 직접 기록({ok, steps, ranAt})` | `구 묶음 회차가 기록({ok, steps, ranAt}) — 과거 행 읽기용` |
| `src/ops/job-runs.ts:127-128`(각) | `satisfies는 조립(weekly-steps)` | `satisfies는 수확 잡 러너(harvest.ts)` |
| `src/db/schema.ts:230` | `// 버튼 플래그(F-2 관례 — status/page.tsx runNowRequested와 같은 판단): refresh API가 now()로 세우고` | `// 버튼 플래그(F-2 관례 — 웹은 DB만 세운다 + 잡 수동 요청 verify.author): refresh API가 now()로 세우고` |
| `src/db/schema.ts:989` | `// 값 domain은 note_run_policy.effort와 같다(low\|medium\|high\|xhigh\|max) + 'cli-default'.` | `// 값 domain은 llm_policy.claude_effort·job_policy.effort와 같다(low\|medium\|high\|xhigh\|max) + 'cli-default'.` |
| `src/db/schema.ts:990` | `// ⚠ 아래 note_run_policy.effort와 이름은 같지만` | `// ⚠ 정책 쪽 effort(llm_policy.claude_effort·job_policy.effort)와 이름은 같지만` |
| `src/db/schema.ts`(Task 1 주석) | `// note_run_policy(위)를 대체한다. 두 표로 가르는 이유:` | `// 구 노트 러너 정책 표(F-2 한 행 — 0052에서 DROP)를 대체한다. 두 표로 가르는 이유:` |
| `src/db/schema.ts:1170` | `(ingest-note.ts:49, policy-store.ts:26·37 동형)` | `(ingest-note.ts:49 동형)` |
| `src/db/schema.ts:1045` | `(종전엔 OS 60분 틱이 그 간격을 대신 줬다 — 같은 리듬을` | `(회차형 러너 시절엔 작업 스케줄러의 매시 재기동이 그 간격을 대신 줬다 — 같은 리듬을` |
| `src/notes/failure-cooldown.ts:5` | ` * 회차 = 프로세스였을 땐 OS 60분 틱이 그 사이에 강제 간격을 줬지만,` | ` * 회차 = 프로세스였을 땐 작업 스케줄러의 매시 재기동이 그 사이에 강제 간격을 줬지만,` |
| `tests/notes/failure-cooldown.test.ts:4` | ` * OS 60분 틱이 그 간격을 대신 줬다).` | ` * 작업 스케줄러의 매시 재기동이 그 간격을 대신 줬다).` |
| `src/jobs/registry-meta.ts`(Task 2 — 남았으면) | `schedule.ts JOB_INTERVAL_DAYS.curate` | `구 간격 표(schedule.ts)의 curate 값` |
| `src/ops/job-runs.ts`(Task 8 — 남았으면) | `구 JobName(schedule.ts JOB_INTERVAL_DAYS 파생)` | `구 JobName(schedule.ts 구 간격 표 파생)` |

(표의 `\|`는 표 이스케이프 — 실제 문자열은 `|`.) "OS 60분 틱" 3줄은 스펙 §1 "죽은 주석"이다 — 데몬 안에도 "60분 틱"(시간 버킷)이 있어 OS 스케줄러의 매시 실행과 헷갈린다(판정 R41). 트립와이어는 주석 줄을 세지 않으므로(R41) 이 표는 통과 조건이 아니라 **현행화**다 — 그래도 죽은 파일·심볼을 가리키는 주석은 남기지 않는다. Step 1 ⑧·Step 19 소프트 점검에 **Task 2~Task 9 파일의 주석**이 나왔다면 같은 규칙으로 1줄 치환: `note_run_policy`/`noteRunPolicy` → `llm_policy·job_policy`(또는 "구 노트 러너 정책 표") · `runNowRequested` → `job_policy.manual_requested_at` · `--stage X` → `--job X` · `drain_notes`/`drain_batch`/`drain_curate` → `pickNextJob` · `weekly-run`/`runWeekly` → "구 주간 배치".

- [ ] **Step 16: 중간 검증 → 커밋 #4**

```bash
npx tsc --noEmit                                           # 기대: 무출력
npx vitest run tests/notes tests/ops tests/api tests/home tests/jobs tests/classify --maxWorkers=4 2>&1 | tail -6
```
기대: `tests/jobs/retired-names.test.ts`만 FAIL(② `src\db\schema.ts:…: noteRunPolicy`·`note_run_policy` 코드 히트 ⑥ 표 존재) — 나머지 PASS(`tests/notes/daemon-startup.test.ts`는 Task 7 판 그대로 초록).

```bash
git add src/notes/run-budget.ts tests/notes/run-budget.test.ts src/notes/select-targets.ts tests/notes/select-targets.test.ts \
  src/notes/notify.ts src/app/status/page.tsx scripts/register-task.ps1 \
  src/ingest/harvest.ts src/institutions/seed.ts src/ingest/github.ts src/classify/entity-description.ts src/classify/enrich-targets.ts \
  src/notes/prompts.ts src/notes/suggest-input.ts src/notes/claude-args.ts src/notes/run-enrich.ts src/classify/section-write.ts \
  src/app/entity-sections-client.ts src/app/section-editor.tsx src/curate/candidates.ts src/curate/run.ts \
  src/notes/failure-cooldown.ts tests/notes/failure-cooldown.test.ts
# + Step 14a 큐레이터 카드 경로 · Step 14c에서 고친 Task 9 파일 · Step 15에서 고친 src/ops/job-runs.ts·src/jobs/registry-meta.ts·Task 2~Task 9 파일(있으면)
# (Step 15의 src/db/schema.ts 주석 치환분은 커밋 #5에서 블록 삭제와 함께 — 여기선 add하지 않는다)
git status --short   # 기대: D(삭제 31) + M(위 목록) 스테이징, src/db/schema.ts만 unstaged M, retired-names.test.ts는 ??
cat > .git/TASK10_MSG <<'EOF'
chore(retire): 주간 배치·노트 정책 UI/API·단계 CLI·데몬 구 판정 은퇴

삭제: weekly-steps/handler/run-weekly · /status note-policy·run-controls([진화 제안] 포함) ·
/api/notes/{policy,curate-now} · /api/ops/run · notes/{run-policy,policy-store,policy-client,run-opts,
stage-mode,drain-notes,note-runner-loop} + 테스트 15. 각각 Task 2(정책 로더)·Task 3(pickNextJob·
parseSignal)·Task 4(잡 러너)·Task 5(수확 러너)·Task 7(데몬 골격)·Task 8(/api/jobs/*)·Task 9(/status/jobs)가 넘겨받았다.
daemon-startup은 Task 7이 재작성해 존치한다.
축소: run-budget은 readFlag만 · select-targets에서 옛 단계별 선정(ModeTargets·selectTargetsForMode)만
심볼 단위로 제거(머리의 잡 큐 헬퍼는 그대로) · notify에서 큐레이션 신호 제거.
이력 이름표는 Task 2 jobLabelOf 한 함수(현행 = 메타 라벨, 과거 행 = LEGACY_JOB_LABELS). 등록부는 상주 데몬
하나 — 구 Ah-WeeklyRunner 해제는 코디네이터 운영 절차(schtasks /Delete /TN Ah-WeeklyRunner /F).
"OS 60분 틱" 죽은 주석 3곳도 현행화.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .git/TASK10_MSG
```

- [ ] **Step 17: `note_run_policy` DROP — schema export 삭제 + 0052 → 커밋 #5**

`tests/db/journey-schema.test.ts` (Edit): `:15` `  papers, paperEvents, paperNotes, noteRunPolicy, jobRuns,` → `  papers, paperEvents, paperNotes, jobRuns,` · `:72-86` 케이스 전체(`  it("note_run_policy — paused_reason·paused_at·reset_at(기본 전부 null = 일시정지 아님)", async () => {`부터 `    expect(paused.resetAt).toBeNull();\n  });`까지)와 그 뒤 빈 줄 1개 삭제(0052가 표를 DROP — 0048 컬럼 실증은 표와 함께 역사가 된다).

`src/db/schema.ts` — `noteRunPolicy` 블록(머리주석 2줄 + Task 1 `@deprecated` 3줄 + pgTable 전체) 제거(Bash):
```bash
node -e '
const fs=require("fs");const f="src/db/schema.ts";let s=fs.readFileSync(f,"utf8");
const a=s.indexOf("// ── F-2 노트 러너 정책");
const r=s.indexOf("  resetAt: timestamp(\"reset_at\"),",a);
const c=s.indexOf("});",r);
if(a<0||r<0||c<0) throw new Error("앵커 불일치");
s=s.slice(0,a)+s.slice(c+3).replace(/^(\r?\n)+/,"");
fs.writeFileSync(f,s);'
grep -n "noteRunPolicy\|note_run_policy\|runNowRequested" src/db/schema.ts   # 기대: 0줄(Step 15 주석 3줄 포함)
npx tsc --noEmit                                                            # 기대: 무출력
npm run db:generate -- --name drop_note_run_policy
cat drizzle/0052_drop_note_run_policy.sql
```
기대: 대화형 질문 없음(표 하나가 빠지기만 한다 — 새 표가 같이 생기지 않으므로 rename 질문이 없다, Task 1 인계 1항) · SQL 한 문장 `DROP TABLE "note_run_policy" CASCADE;` · `drizzle/meta/0052_snapshot.json`·`_journal.json` idx 52 생성. 다른 문장이 섞여 있으면 schema 편집이 잘못된 것 — 되돌리고 확인.

Run: `npx vitest run tests/db tests/jobs/retired-names.test.ts` → 기대: `tests/db/*` PASS(0051 백필 실증은 0051에서 멈추는 헬퍼라 무변 — Task 1) · retired-names는 ⑥ "표가 없다" PASS, ② FORBIDDEN PASS.

```bash
git add src/db/schema.ts drizzle/0052_drop_note_run_policy.sql drizzle/meta/0052_snapshot.json drizzle/meta/_journal.json tests/db/journey-schema.test.ts
cat > .git/TASK10_MSG <<'EOF'
feat(db): 0052 — note_run_policy DROP(0051 백필 뒤 · 소비처 0)

Task 1이 0051에서 llm_policy로 백필하고 export를 deprecated로 남겨 둔 표를 지운다. 소비처(policy-store 등)가
은퇴한 뒤라 schema에서 빼고 drizzle-kit이 DROP 한 문장을 생성했다. 파일 순서(0051 < 0052)가 곧
"백필 → DROP" 순서 계약이다. 적용은 코디네이터(0051·0052를 함께). 여정 0048의 이 표 컬럼 실증 케이스도 함께 뺀다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .git/TASK10_MSG
```

- [ ] **Step 18: 옛 트립와이어 갱신 + 새 트립와이어 초록 → 커밋 #6**

`tests/notes/stage-names.test.ts` (Edit):
- `:9` ` *   · ModeTargets의 필드명 aTargets·bTargets·dTargets — 위 jsonb 키와 짝이다.` 줄 삭제(ModeTargets는 Task 10에서 은퇴)
- `:25` `// `--stage`로 간 CLI 인자도 같은 줄에 — `--pass\b`는 단어 경계가 'pass' 끝에 걸린다(앞의 `-`에는` → `// `--stage`로 갔던 CLI 인자도 같은 줄에(`--stage` 자신도 실행 구조 리뉴얼에서 `--job`으로 은퇴 — tests/jobs/retired-names.test.ts) — `--pass\b`는 단어 경계가 'pass' 끝에 걸린다(앞의 `-`에는`
- `:29` `// jsonb 키(`doneA`·`doneB`·`doneD`)·`ModeTargets` 필드는 애초에 목록에 없다(유지 대상).` → `// jsonb 키(`doneA`·`doneB`·`doneD`)는 애초에 목록에 없다(유지 대상).`

Run: `npx vitest run tests/jobs/retired-names.test.ts tests/notes/stage-names.test.ts` → 기대: PASS 6/6 + 2/2. (② FORBIDDEN 코드 히트가 남았으면 그 줄을 새 이름으로 고치고 다시 — 새 이름을 허용 목록에 넣지 않고, 코드를 주석으로 바꿔 숨기지도 않는다.)

```bash
git add tests/jobs/retired-names.test.ts tests/notes/stage-names.test.ts
cat > .git/TASK10_MSG <<'EOF'
test(jobs): 은퇴 이름 트립와이어 — 주간 배치·note_run_policy·evolution·단계 CLI·drain_* 0건

src·scripts(.ps1 포함) 코드에 금지어 0건(주석 줄은 세지 않는다 — 판정 R41) · 은퇴 잡 이름의 값
(evolution·weekly)은 ids.ts·registry-meta.ts 밖 0건(판정 R5·R19) · 구 파일 32개 부활 금지(daemon-startup은
존치 — R31) · package.json ops:weekly 없음 · 전 마이그레이션 뒤 note_run_policy 표 없음. stage-names.test.ts의 ModeTargets·단계 CLI 서술을 현행화.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .git/TASK10_MSG
rm .git/TASK10_MSG
```

- [ ] **Step 19: 전량 검증**

```bash
npx tsc --noEmit                               # 기대: 무출력
npx vitest run --maxWorkers=4 2>&1 | tail -4   # 기대: 전부 passed. 파일 수 = Step 0 − 15(삭제) + 1(신설)
# 소프트 점검(테스트 아님) — 지운 파일 이름을 가리키는 주석이 남았나
grep -rnE "weekly-steps|weekly-handler|run-weekly|note-runner-loop|drain-notes|policy-store|policy-client|run-policy|run-opts|stage-mode|note-policy|run-controls|curate-now|api/ops/run|api/notes/policy|OS 60분 틱" src scripts tests/notes/failure-cooldown.test.ts
# 기대: 0줄(daemon-startup은 존치라 목록에 없다 — R31). 남으면 Step 15 규칙으로 1줄 치환 후 별도 커밋(docs(retire): 죽은 파일 참조 주석 현행화).
git status --short                             # 기대: ?? .claude/ · ?? output/ · ?? .superpowers/ 만
```

**코디네이터 인계(이 태스크가 하지 않는 것):** 0051·0052 실DB 적용 → `schtasks /Delete /TN Ah-WeeklyRunner /F`(판정 R44 — `register-task.ps1 -Remove`만 쓰면 기본값 Ah-NotesRunner, 즉 데몬 작업이 지워진다) → 데몬 재시작(스펙 §7). 문서의 `ops:weekly`·"주간 03:00"·`--stage` 잔여는 Task 11.


---

### Task 11: 문서 — ARCHITECTURE §1 O(+C 한 줄)·§2 상태 소유권 표·§2 확장 체크리스트(여섯째 유형)·§3 R-d·§5 L 배너 개정

스펙 §1(실측: 주간 8스텝·`note_run_policy`·"OS 60분 틱" 주석 4곳·죽은 것)·§2(잡 레지스트리 14개)·§5(상태 5어휘)·§7(운영 절차)와 skeleton Interfaces Task 11(T10)을 옮긴 태스크. 이 사이클의 **마지막 태스크**: Task 1~Task 10이 경계·소유권을 바꿨으니(§5 머리 "사이클이 경계·소유권을 바꾸면 그 사이클의 마지막 태스크가 여기를 갱신한다") ARCHITECTURE.md를 실제 결과에 맞춘다. **소스 코드를 손대지 않는다** — 대상은 `docs/ARCHITECTURE.md` 한 파일뿐.

> **구현자 제약(Global Constraints 재기재):** `claude -p`·codex·데몬·`register-task`·dev 서버 재시작·실 네트워크·실DB 쓰기 금지. `docs/ARCHITECTURE.md`는 **CRLF 파일** — 편집은 Edit 도구의 **단일 줄 치환만**(old_string = 그 물리 줄 안의 고유 부분 문자열), PowerShell `Get-Content`/`Set-Content` 금지·전체 재저장 금지. Step 0에서 `git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md`가 **빈 출력**임을 먼저 확인한다. `git add`는 경로 지정(`docs/ARCHITECTURE.md` 한 줄), 메시지는 `git commit -F <파일>`(BOM 금지 — Write 도구로 작성), 끝에 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`. **서브에이전트 추가 기동 금지**(이 태스크 자체가 이미 위임 단위).
>
> **선행 조건**: Task 1(`src/jobs/ids.ts` `JOB_IDS`·`llm_policy`·`job_policy`·`job_runs` 확장·0051, DROP은 Task 10의 0052)·Task 2(`registry-meta.ts` `JOB_META`·`JOB_ORDER`·`policy.ts`)·Task 6(T4b, `JOB_REGISTRY`·`runOne`/`runRound` 배선)·Task 7(`scripts/note-run.ts` 루프 교체)·Task 8(API 4종)·Task 9(`/status/jobs` 화면)·Task 10(은퇴 목록 실제 삭제·트립와이어)가 이 브랜치(`job-runner`)에 이미 커밋되어 있어야 한다 — Task 11(이 태스크)은 **읽어서 옮겨 적을 뿐**, 새 설계를 만들지 않는다.
>
> **완료 조건**: `npx tsc --noEmit` 0 오류(문서만 바꾸므로 영향 없음, 확인 목적) · 전량 `npx vitest run --maxWorkers=4`가 Task 10 종료 시점 기준선과 델타 0(테스트 파일 무접촉) · `git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md`가 아래 Step들이 예고한 줄 수와 일치 · `git diff --stat -- docs/`가 `docs/ARCHITECTURE.md` 한 파일만 · 커밋 **1개**(배너의 실측 수치 `<…>` 자리는 **코디네이터가 병합 뒤 별도 커밋으로 채운다** — 이 태스크의 커밋에는 남아도 된다, Files 끝 "코디네이터 인계" 절 참고 — 단 §2 체크리스트의 tsc 컴파일 실험 수치는 이 태스크가 **직접 실행해 실측값으로 채운다**, 빈칸 금지).

#### 조사 메모 — 4개 지정어 grep 전수 결과(치환 대상 판정)

- **"OS 60분 틱"**: `docs/ARCHITECTURE.md`에는 **0건**(grep 확인 완료). 실제 4곳은 소스 주석 — `scripts/note-run.ts:350`은 Task 7(구 T6)이 루프 본체를 교체할 때 같이 고친다. 나머지 셋(`src/db/schema.ts:1045`·`src/notes/failure-cooldown.ts:5`·`tests/notes/failure-cooldown.test.ts:4`)은 Task 1·Task 3 소관이 **아니다**(검사관 A30 지적 — 그 두 태스크는 이 파일들의 배선을 바꾸지 않으므로 주석을 고칠 Step 자리가 없다) — Task 10(구 T9)의 주석 현행화 표(Step 15)가 이 셋을 맡는다. 이 태스크(Task 11)는 소스 코드를 손대지 않으므로 여기서는 편집하지 않는다.
- **"주간 03:00"(글자 그대로)**: ARCHITECTURE.md에 0건. 관련어(`scripts/weekly-run`·`ops:weekly`)는 §1 C(:37)·O(:106)에 있고 아래 Step 1·2에서 고친다.
- **"note_run_policy"**: ARCHITECTURE.md 내 8곳(:24 다이어그램·:68·:73(긴 줄, 무변)·:107·:134(Pass A와 같은 줄)·:141·:149·:287·:302·:317·:318·:322(마지막 넷은 **완료 배너 안 역사 기록** — 그 사이클이 실제로 한 일이므로 고치지 않는다)). 살아있는 서술(현재형 계약)만 고친다: :24·:107·:134·:141. :68(K 소유 상태 목록 — `note_run_policy` 표 자체가 Task 10까지 K·O 공유 상태였다는 서술)과 :73(K 수출 경계의 매우 긴 한 줄 안 무관 문맥)은 **손대지 않는다** — 이유: K의 "소유 상태" 목록(:68)은 `entity_sections`·`author_identity_revisions` 등과 이어진 한 줄인데 `note_run_policy` 자체는 Task 10의 0052로 **DROP**되므로 그 표를 "소유"한다는 서술 자체가 사라져야 맞다. 그런데 이 줄은 K 도메인 전체 상태 목록이라 물리적으로 O(§1 O :107)와 §2 소유권 표(:141)가 이미 "정책 API·O 소유"로 명시하고 있어 중복 서술이다 — **K :68에서 `note_run_policy` 토큰만 제거**하기로 한다(Step 1).
- **"Pass A/B/D/V"**: ARCHITECTURE.md 내 라이브 서술은 **:134 한 곳뿐**(`paper_notes | **K**(Pass A)`) — 09-19 J 사이클이 코드·CLI·화면 이름을 전부 `note`로 바꿨는데 이 표만 옛 이름이 남았다(그 사이클이 못 잡은 자리). 나머지(:22 다이어그램·:226·:259·:342)는 각각 **decorative 다이어그램**(과거 5개 사이클 전부 미접촉 — E1~K 사이클 모두 이 줄을 건드리지 않은 것이 실측 전례라 이번에도 존치)·**완료 배너 역사**(R6)·**이름 대응표 자체**(:259, 고칠 이유 없음)·**추천 순서의 별개 "Pass C" 개념**(구현 안 된 미래 단계 이름 — L 사이클과 무관, Step 6에서 L만 끼워 넣는다)이라 제외.

#### 조사 메모 — ARCHITECTURE 밖 문서의 옛 명령(편집 대상 아님, 코디네이터/후속 참고용 목록)

grep 결과, Task 11(T10)이 **손대지 않지만** 남아 있는 옛 명령:
- `SESSION_HANDOFF.md:72`("weekly 크론(`scripts/weekly-run.ts` + `register-task.ps1`, 8스텝)")·`:132`("npm run ops:weekly   # tsx --env-file=.env.local scripts/weekly-run.ts") — 이 문서는 ARCHITECTURE.md 머리말(:6)이 "낡아 이 문서가 대체"라 선언한 문서라 갱신 의무가 없다(정본이 아니다).
- `package.json:16`(`"ops:weekly": "tsx --env-file=.env.local scripts/weekly-run.ts"`) — 스크립트 실물 삭제는 **Task 10 소관**(파일이 없어지면 이 줄도 죽은 참조가 된다). Task 11은 문서가 아니므로 무접촉.
- `scripts/register-task.ps1`(머리주석·`-Job weekly` 분기 전체) — **Task 10 소관**(소스 파일). Task 11 무접촉.
- `docs/diagrams/architecture-2026-09-19.{html,archify.json,visual-check.json}` — J 사이클 이월 메모(:322)가 이미 "데몬 실측 뒤 archify로 재생성"을 예고해 뒀다. archify 산출물은 수기 편집 금지이므로 **이번 사이클도 재생성하지 않는다**(별도 이월 유지 — L 배너 이월 절에 한 줄로 적는다, Step 6).

---

**Files:**
- Modify `docs/ARCHITECTURE.md`:
  - §1 C(:37 소유 코드 끝 · :48 주의 문단 끝) · §1 K(:68 소유 상태) · §1 O(:104~:107, 4줄) · §2 상태 소유권 표(:134·:141·:142) · §2 확장 체크리스트(:158 제목·:199 뒤 "새 잡(L1)" 신설) · §3(:212 R-d) · §0(:24 다이어그램 한 토큰) · §5(:337 앞 L 배너 삽입·:342 추천 순서)
  - (줄 번호는 초안 시점 실측값 — **앵커 문자열이 정본**이다. Task 1~Task 10이 먼저 커밋되며 이 문서에 아직 손대지 않았으므로 줄 번호는 이 초안과 거의 같을 것으로 기대되나, Step 0에서 재확인한다.)
- Create/Delete: 없음.

**Interfaces:**
- **Consumes**(다른 태스크가 이미 만든 사실을 옮겨 적을 뿐, 코드 import 없음):
  - Task 1 `JOB_IDS`(14) · `llm_policy`/`job_policy` 스키마 형상 · `job_runs` 확장(status +partial·unit_count·provider·model) · **DROP은 0052(Task 10)** 결정.
  - Task 2 `JOB_META`·`JOB_ORDER`·`EffectiveJobPolicy` 형상.
  - Task 3 `pickNextJob` 판정 규칙(수동 최우선 → enabled∧백오프밖∧공급자미정지 → 모드별 조건 → lastRunAt asc).
  - Task 9 `/status/jobs` 화면 구성(상단 띠·정책 카드·잡 표·이력 표) · Task 8 API 4종 경로.
  - Task 10 실제 삭제 목록(스펙 §2 "은퇴" 문단 그대로) · 트립와이어 `tests/jobs/retired-names.test.ts` 존재.
  - 스펙 §7 운영 절차 문단(0051 적용 순서 — **실측 결과 0051+0052 두 마이그레이션**, Task 1 ⚑ 결정 반영).
- **Produces**: `docs/ARCHITECTURE.md`의 갱신된 §0/§1/§2/§3/§5 — 뒤따르는 코드 태스크 없음(사이클의 마지막 산출물). 다음 사이클(§5 "추천 순서"에 L 다음으로 올 것)의 브리프 재료가 된다.
- **코디네이터 인계**(Task 11 완료 뒤, 이 태스크의 서브에이전트가 하지 않는 것):
  1. 브랜치 병합 전, Task 1~Task 10 전부 반영된 상태에서 `git log --oneline master..job-runner`·전량 vitest 델타·`drizzle/meta/_journal.json` 최신 idx(0051·0052 존재 확인)를 실측.
  2. §5 L 배너의 `<…>` 전부(날짜·커밋 수·해시 목록·테스트 수·기관 관련 없음이므로 수치는 잡 레지스트리·라운드로빈·판정·예산·한도 실측 4항목)를 Edit 단일 줄 치환으로 채운다 — **빈칸으로 남긴 채 머지하지 않는다**(institution 사이클 Step 21 전례와 동형).
  3. 운영 절차(스펙 §7) 실측: 0051 적용 → 0052 적용 → `Ah-WeeklyRunner` 해제(`schtasks /Delete /TN Ah-WeeklyRunner /F`) → 데몬 재시작(cmd 루트 `taskkill /T /F` → `/Run`, J 사이클 "고아 프로세스가 잠금 7101을 쥔다" 함정 재확인) → 기동 만회·라운드로빈 끼어듦·verify.author 진행·judge 43건 소진(J5 재확인)·한도 정지/재개 경로(강제 재현 불가면 단위 테스트 핀으로 대체) 관찰 → 그 결과를 배너의 "실측" 한 줄에 채운다.

---

- [ ] **Step 0: 선행 확인**

```bash
git branch --show-current                                   # 기대: job-runner
git log --oneline master..job-runner | tail -5               # Task 1~Task 10 커밋이 있어야 함
git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md            # 기대: 빈 출력(아직 무변경)
grep -c "note_run_policy" docs/ARCHITECTURE.md                 # 기대: 8(조사 메모 수와 일치 확인)
grep -n "JOB_IDS" src/jobs/ids.ts | head -3                    # Task 1 실물 확인(선행 조건 성립 확인)
npx tsc --noEmit                                                # 기대: 오류 0
```

- [ ] **Step 1: §1 C(harvest 이사 한 줄) · §1 K(note_run_policy 토큰 제거)**

**C 소유 코드(:37) — 줄 끝 부분 문자열 치환**

현재:
```
  삭제·retry)·harvest·reconcile·citations·venues | scripts/weekly-run
```
바뀐 뒤:
```
  삭제·retry)·harvest·reconcile·citations·venues
```
(`scripts/weekly-run`은 L 사이클에서 파일째 은퇴 — Task 10. harvest 스텝 본문의 새 거처는 아래 C 주의 문단에 기록한다.)

**C 주의 문단(:48) — 줄 끝에 문장 추가**

현재(줄 끝 부분 문자열):
```
C의 resolveAuthor가 s2_id_aliases 조회로 K 교정을 존중한다(테스트 "교정은 재수확을 이긴다").
```
바뀐 뒤:
```
C의 resolveAuthor가 s2_id_aliases 조회로 K 교정을 존중한다(테스트 "교정은 재수확을 이긴다"). harvest 6종(cwc·github·conferences·s2·authors·rebuild)의 스텝 본문은 실행 구조 리뉴얼(L) 사이클에서 `src/jobs/runners/harvest.ts`로 물리 이사했다(§2 규약 4 "경계 위반 파일만 점진" 적용 사례) — 무엇을·어떻게 수확하는지는 여전히 C가 정본이고, O(잡 레지스트리)는 언제 돌릴지만 정한다.
```

**K 소유 상태(:68) — 부분 문자열 치환**

현재:
```
- **소유 상태**: paper_notes·classify_inbox·entity_sections·entity_revisions·note_run_policy +
```
바뀐 뒤:
```
- **소유 상태**: paper_notes·classify_inbox·entity_sections·entity_revisions +
```
(`note_run_policy`는 O 소유로 이미 §1 O(:107)·§2 표(:141)에 등재돼 있던 중복 서술이었고, 0052(Task 10)에서 표 자체가 DROP되므로 제거한다.)

확인: `git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md` → 변경 3줄(`-`3/`+`3, C 주의 문단은 같은 줄 안 치환이라 1 대 1).

- [ ] **Step 2: §1 O 도메인 전면 개정(:102·:104~:107)**

**O 헤더(:102) — 줄 전체 치환**

현재:
```
### O — 운영·제어 (러너 정책·이력·콘솔·스케줄)
```
바뀐 뒤:
```
### O — 운영·제어 (잡 레지스트리·단일 실행기·정책·이력·콘솔)
```

**O 소유 코드 1행(:104) — 부분 문자열 치환**

현재:
```
- **소유 코드**: src/ops(719 — weekly-handler 포함)·app/status(~800)·api/ops·api/notes/policy·
```
바뀐 뒤:
```
- **소유 코드**: src/jobs(레지스트리·스케줄러·정책 로더·상태·요약·run-record·runners/*)·app/status/jobs(잡 표·이력·정책 카드)·api/jobs·
```

**O 소유 코드 2행(:105) — 부분 문자열 치환**

현재:
```
  scripts/register-task·run-hidden | 정책 순수 모듈(run-policy·policy-store 등 — 물리적으론 src/notes에
```
바뀐 뒤:
```
  scripts/register-task(-Job notes만 남음)·scripts/note-run(잠금·LISTEN·틱 골격 유지, 루프 본체는 잡 레지스트리 배선) | app/status(축소 —
```

**O 소유 코드 3행(:106) — 줄 전체 치환**

현재:
```
  있으나 소유는 O) *(api/cron은 S 사이클에서 소멸 — weekly 진입은 npm run ops:weekly와 /api/ops/run뿐)*
```
바뀐 뒤:
```
  신선도·대기열·이력 요약 + "잡 관리 →" 링크) *(L 사이클 은퇴: `scripts/weekly-run.ts`·`src/ops/{weekly-steps,weekly-handler,run-weekly}`·`api/ops/run`·`api/notes/{policy,curate-now}`·`npm run ops:weekly` — 잡 진입은 `/api/jobs/*`와 신호(`paper_ready`·`run:<jobId>`·`resume:<provider>`·`tick`)뿐)*
```

**O 소유 상태(:107) — 줄 전체 치환**

현재:
```
- **소유 상태**: job_runs·note_run_policy(K와 공유 — 쓰기는 O의 정책 API·소비는 K 러너 · **명시 예외**: K의 저자 갱신·재검증 API가 runNowRequested를 true로만 세운다 — 정책 API "true로만" 규칙 동일. 요청 취소(DELETE)는 갱신 플래그만 내리고 runNowRequested는 건드리지 않는다)
```
바뀐 뒤:
```
- **소유 상태**: job_runs(JobId 어휘 + 과거 값·status +partial·unit_count·provider/model)·llm_policy(전역 1행)·job_policy(잡별 — 0051 신설, note_run_policy는 백필 후 0052에서 DROP) | 쓰기는 O의 정책 API·소비는 단일 실행기 · **명시 예외**: K의 저자·기관 갱신/재검증 API가 `requestJobRun(jobId)`를 호출해 `job_policy.manualRequestedAt`을 세우고 NOTIFY `run:<jobId>`를 보낸다(구 runNowRequested true-only 규칙과 동형). 요청 취소는 플래그만 내린다(동일).
```

확인: `git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md` 누적 → 이번 Step에서 `-`5/`+`5(:102·104·105·106·107 각 1줄 치환). 파이프(`|`) 삽입 위치가 줄바꿈과 겹치지 않는지 눈검수(105→106 줄바꿈 지점).

- [ ] **Step 3: §2 상태 소유권 표(:134·:141·:142)**

**paper_notes 행(:134) — 부분 문자열 치환**

현재:
```
| paper_notes | **K**(Pass A) | R(앵커·노트 뷰)·E·O | 앵커 형식이 R과의 계약 |
```
바뀐 뒤:
```
| paper_notes | **K**(note 잡) | R(앵커·노트 뷰)·E·O | 앵커 형식이 R과의 계약 |
```
(09-19 J 사이클이 코드·CLI·화면 이름을 `note`로 바꿨을 때 이 표만 옛 이름 "Pass A"가 남아 있었다 — 이번에 정정.)

**note_run_policy 행(:141) — 행 전체를 2행으로 치환**

현재:
```
| note_run_policy | **O**(정책 API)·K(저자 갱신·재검증 API — runNowRequested true만, 명시 예외)·K(러너의 한도 일시정지 — pausedReason/pausedAt/resetAt, 명시 예외) | K(러너) | +provider·fallback·codexModel(0046 — LLM 공급자 이중화) · +paused 3컬럼(0048 — 한도는 `blocked ≠ failed`, 재개는 사람만) |
```
바뀐 뒤:
```
| llm_policy | **O**(정책 API)·단일 실행기(한도 감지 시 `pausedClaudeUntil`/`pausedCodexUntil`, 명시 예외) | O(단일 실행기) | 전역 1행(0051 신설) — provider·fallback·공급자별 모델/effort·조용한 시간·일일 총량·정지 2컬럼. `note_run_policy`를 대체(백필 → 0052에서 DROP) |
| job_policy | **O**(정책 API)·K(저자·기관 갱신/재검증 API — `manualRequestedAt`만, 명시 예외) | O(단일 실행기) | 잡별 1행(0051 신설) — enabled·perHour/intervalDays·provider/model/effort 덮어쓰기(null=전역 상속)·수동 실행 표지. 행 없으면 레지스트리 기본값 |
```

**job_runs 행(:142) — 줄 끝에 구 추가**

현재(줄 끝 부분 문자열):
```
+status(0048 — ok/failed/blocked/aborted, 구 ok boolean과 동기 유지하며 소비자 이관 뒤 다음 사이클 삭제) |
```
바뀐 뒤:
```
+status(0048 — ok/failed/blocked/aborted, 구 ok boolean과 동기 유지하며 소비자 이관 뒤 다음 사이클 삭제) · +status partial(0051)·unitCount·provider/model(잡이 실제로 응답받은 값) · job 어휘 = JobId 14종 ∪ 과거 값(weekly·evolution·notes 등 — 과거 행 보호, 신규 기록은 JobId만) · 즉시/배치 잡은 60분 틱 버킷 1행에 누적(행 폭증 방지) |
```

확인: `git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md` 이번 Step → `-`3/`+`4(표 2행 증가분 +1) 눈검수 · 파이프 수(칸 수 4) 정렬.

- [ ] **Step 4: §2 확장 체크리스트 — 제목 갱신 + "새 잡(L1)" 신설(:158·:199 뒤) — tsc 컴파일 실험 실측 포함**

**체크리스트 제목(:158) — 줄 끝 부분 문자열 치환**

현재:
```
### 확장 체크리스트 — 새 kind·채널·검증기·레인 (E 사이클 컴파일 실험 실측 2026-08-23 · 저자 사이클 첫 적용 2026-09 · 기관 사이클 **둘째 적용 실측** 2026-09)
```
바뀐 뒤:
```
### 확장 체크리스트 — 새 kind·채널·검증기·레인 (E 사이클 컴파일 실험 실측 2026-08-23 · 저자 사이클 첫 적용 2026-09 · 기관 사이클 **둘째 적용 실측** 2026-09 · 실행 구조 리뉴얼(L) 사이클 **여섯째 확장 유형**(잡) 2026-09)
```

**컴파일 실험을 실제로 돌린다(이 Step이 직접 실행 — 코디네이터 인계 아님):**

```bash
grep -n '"judge"' src/jobs/ids.ts                     # JOB_IDS 배열 안 정확한 위치 확인
```

`src/jobs/ids.ts`의 `JOB_IDS` 배열에서 `"judge"` 항목 하나만 임시로 지우고(Edit로 지웠다가 이 실험 끝나면 즉시 되돌린다 — 커밋하지 않는다):

```bash
npx tsc --noEmit 2>&1 | tee /tmp/l1-compile-experiment.txt
grep -c "error TS" /tmp/l1-compile-experiment.txt
grep "error TS" /tmp/l1-compile-experiment.txt | sed -E 's/\(.*//' | sort -u   # 파일별 자리 목록
```

실측값(빨강 건수·파일 목록)을 받아 적고, `src/jobs/ids.ts`를 원상복구한 뒤 `npx tsc --noEmit` 오류 0을 재확인한다.

**"새 잡" 항목 신설(:199 뒤, "## 3. 레이어 규율" 줄 앞) — 새 블록 삽입**

현재(앵커 — :199 끝 그대로, 다음 줄은 빈 줄 + `## 3. 레이어 규율`):
```
이 다섯은 kind마다 반복하는 자리가 아니라 **한 번만** 손댄다는 점이 E1의 "kind마다 10자리"와 다르다. `ENRICH_PROMPT_VERSION`은 `d2-0`으로 올려 전량 재보강을 열었다(커밋 df33e91).
```
바뀐 뒤(같은 줄 그대로 두고 그 다음에 빈 줄 + 새 블록 삽입 — old_string은 위 문장 그대로, new_string은 그 문장 + 아래 블록):
```
이 다섯은 kind마다 반복하는 자리가 아니라 **한 번만** 손댄다는 점이 E1의 "kind마다 10자리"와 다르다. `ENRICH_PROMPT_VERSION`은 `d2-0`으로 올려 전량 재보강을 열었다(커밋 df33e91).

**새 잡(L1, 커밋 <실행 구조 리뉴얼 사이클 — 코디네이터가 병합 뒤 채운다>)** — E1~E4(kind·채널·검증기·레인)·절 키 확장과 다른 **여섯째 확장 유형**: kind 축이 아니라 **실행 단위(잡 레지스트리)**가 늘어난다. 잡 1개 추가 = `src/jobs/registry-meta.ts`의 `JOB_META` 선언 1건 + `src/jobs/registry.ts`의 `JOB_REGISTRY` 배선 1건.
- tsc 강제: `src/jobs/ids.ts`의 `JOB_IDS`에서 항목을 더하거나 빼면 `Record<JobId, JobMeta>`(registry-meta.ts)·`Record<JobId, JobDef>`(registry.ts) 두 자리가 빨강(TS2739/TS2741 — 엔티티 kind enum 확장 시 자리가 빨개지는 것과 동형 메커니즘). 컴파일 실험(L 사이클 실측 — `judge` 1건 제외): 빨강 **<n>건 / <f>파일**(자리: <파일별 목록>). 되돌리면 오류 0으로 복귀 확인.
- 수동: `job_policy` 기본 행은 없으면 upsert로 자동 생성(코드 자리 없음) · 화면 순서 `JOB_ORDER`에 그룹(llm/harvest) 안 위치 추가 · `describe`(what/when/why) 3줄 작성(ⓘ 호버가 그대로 보여준다 — 빈 문자열 금지) · `usesProvider`/`usesWindow`/`unit` 어휘 판단 · `mode`(immediate/batch/periodic) 선택에 따라 `runOne`(즉시·배치) 또는 `runRound`(주기)를 구현 — 스케줄러가 아니라 사람이 고른다 · harvest 잡 중 cwc·github·conferences·rebuild는 `hasWork`가 주기만 보므로(상수 1) 데이터 조건이 없지만, s2·authors는 대상 수를 실제로 센다(`s2Backlog`·`authorProfileTargets`) · LLM 잡은 대상 존재를 실제로 세야 한다(judge는 `needsLlm` 대기, verify.*는 검증기 select 재사용).
```

확인: `git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md` 이번 Step → 제목 줄 치환 1 + 새 블록 삽입(빈 줄 1 + 문단 4줄 안팎, 실측 건수에 따라 가변). `<n>`·`<f>`·자리 목록이 **실제 실행 결과**로 채워져 있는지(빈 `<…>` 없음, 위 실험을 진짜로 돌렸는지) 확인 — 이 두 자리만은 코디네이터 인계가 아니다.

- [ ] **Step 5: §3 R-d 프로세스 경계(:212) — 줄 전체 치환**

현재:
```
- **R-d 프로세스 경계**: 주간 러너는 dev 서버 정지 상태에서(S2 게이트가 프로세스 내 싱글턴). 노트 러너 동시 실행 가드(note-run-guard)의 좌초 창은 **fallback이면 호출당 ×2**(주·보조 각 timeout).
```
바뀐 뒤:
```
- **R-d 프로세스 경계**: harvest 잡(S2 등)은 dev 서버 정지 상태에서 단일 실행기가 돌 때만(S2 게이트가 프로세스 내 싱글턴 — 실행 구조 리뉴얼(L) 사이클부터 harvest도 note·enrich·verify와 같은 프로세스 안이라 "주간 러너"라는 별도 프로세스는 없다 — advisory lock 7101이 동시 기동을 막으므로 note-run-guard는 불필요, J 사이클에서 이미 폐지됐다). 공급자 호출의 좌초 창은 **fallback이면 호출당 ×2**(주·보조 각 timeout) 규칙 유지.
```
(뒤 절의 "note-run-guard" 언급은 J 사이클이 이미 폐지한 것을 이 줄만 못 지운 잔재였다 — 이번에 같이 정정.)

확인: `git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md` 이번 Step → `-`1/`+`1.

- [ ] **Step 6: §0 다이어그램 토큰(:24) · §5 L 배너 삽입(:337 앞) · 추천 순서(:342)**

**다이어그램 상태 소유 행(:24) — 고유 부분 문자열 치환**

현재:
```
―(무상태)    note_run_policy
```
바뀐 뒤:
```
―(무상태)    llm_policy·job_policy
```
(이 다이어그램 행은 08-21 작성 이래 E/저자/기관/P/J/K 여섯 사이클 전부 미접촉이었던 decorative 요약이라 원칙상 건드리지 않으나, `note_run_policy`는 이번에 표 자체가 **DROP**되어 "그 표가 존재한다"는 서술이 거짓이 되므로 이 토큰 하나만 고친다. `Pass A·B·V·D`·`러너 2종` 등 나머지 옛 토큰은 이름만 낡았을 뿐 개념은 여전히 성립해 전례대로 존치한다.)

**§5 L 배너 삽입(:337 앞, `### G — 성장 관측` 줄 앞) — 새 블록 삽입**

현재:
```
### G — 성장 관측 (카운터만 지금·전환은 임계 도달 시)
```
바뀐 뒤(배너 + 빈 줄 + 원래 줄. `<…>`는 위 "코디네이터 인계" 항목대로 **병합 뒤** 채운다 — 이 태스크의 커밋에는 placeholder 그대로 남는다):
```
### ~~L — 실행 구조 사이클~~ **완료(<YYYY-MM-DD> · job-runner 병합)** — Task 1~Task 11 전부 이행
커밋 <커밋수>개(태스크 11 × 본체+리뷰 라운드 + 코디네이터 운영 절차): <해시 목록 — `git log --oneline master..job-runner`로 채운다>. 테스트 <기준선>→**<N>** · tsc 0 ·
0051 적용(신설 `llm_policy`·`job_policy` + `job_runs` 컬럼 3 + 백필) → 0052 적용(`note_run_policy` DROP, Task 10) ·
**잡 레지스트리 14개**(LLM 8: note·suggest·enrich·verify.benchmark·verify.author·verify.institution·curate·judge / harvest 6: cwc·github·conferences·s2·authors·rebuild)를 `src/jobs/registry.ts` 한 벌로 선언 — 화면·데몬·이력·API가 전부 이 표를 읽는다(§2 체크리스트 여섯째 확장 유형 "새 잡(L1)") ·
**단일 실행기**(`scripts/note-run.ts` — 현행 advisory lock 7101·`LISTEN note_runner`·30초 안전망·60분 틱 골격 유지, 루프 본체를 순수 `pickNextJob` 라운드로빈으로 교체: 후보 = 켜짐 ∧ 백오프 밖 ∧ 공급자 미정지 ∧ 모드별 조건 → **가장 오래 기다린 잡** 1단위/1회차 실행 → 재판정) ·
**예산 = 시간당 상한**(잡별 메모리 링버퍼) **+ 일일 총량**(usesProvider 잡 합, 선택) — "라운드" 개념 폐지 ·
**정책 2표**(`llm_policy` 전역 1행 + `job_policy` 잡별 — 덮어쓰기는 null이면 전역 상속) ·
**`/status/jobs`**(상단 띠 + 전역 정책 카드(공급자별 접힘) + 잡 표(그룹 2·ⓘ 호버 3줄·[지금 실행]) + 이력 표 최근 50) — `/status`는 신선도·대기열·이력 요약만 남기고 축소 ·
**은퇴**: `scripts/weekly-run.ts`·`src/ops/{weekly-steps,weekly-handler,run-weekly}`·`note_run_policy`(0052 DROP)·evolution 잡 전부·`--stage` CLI(→`--job`)·`api/ops/run`·`api/notes/{policy,curate-now}`·`npm run ops:weekly`·주간 03:00 스케줄(`Ah-WeeklyRunner`, 코디네이터가 `schtasks /Delete`) ·
**한도 = `blocked ≠ failed`**(구조 불변, 저장 표만 이동: `llm_policy.paused_<provider>_until`) ·
실측(코디네이터 운영 절차 — 스펙 §7): 0051+0052 적용 → `Ah-WeeklyRunner` 해제 → 데몬 재시작(cmd 루트 taskkill /T /F → /Run, J 사이클 고아 프로세스 함정 재확인) → <기동 만회 실측> · <라운드로빈 끼어듦 실측> · <verify.author 진행 실측> · <judge 43건 소진 실측 — J5 재확인> · <한도 정지/재개 경로 실측 또는 단위 테스트 핀 대체>.
이월: <Task 1~Task 10 각 태스크 이월 항목 취합> · `docs/diagrams/architecture-2026-09-19.*`의 데몬 실측 재생성은 이번 사이클도 미착수(J 사이클 이월 그대로 연장).

### G — 성장 관측 (카운터만 지금·전환은 임계 도달 시)
```

**추천 순서(:342) — 부분 문자열 치환**

현재:
```
규약 둘째 적용 — 저자 사이클의 체크리스트 실측을 브리프 재료로) → Pass C. 이후 모든 사이클은 §2 세션 운영 규약을 따른다.
```
바뀐 뒤:
```
규약 둘째 적용 — 저자 사이클의 체크리스트 실측을 브리프 재료로) → **실행 구조 리뉴얼(완료 <YYYY-MM-DD> — L, 잡 레지스트리 14개·단일 실행기·정책 2표·`/status/jobs`)** → Pass C. 이후 모든 사이클은 §2 세션 운영 규약을 따른다.
```

확인: `git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md` 이번 Step → 다이어그램 1줄 치환 + 배너 삽입(빈 줄 1 + 본문 11줄 안팎 + 빈 줄 1) + 추천 순서 1줄 치환. `git diff --stat -- docs/` → `docs/ARCHITECTURE.md` 한 파일만.

- [ ] **Step 7: 전체 확인 + 관련 스위트 + 커밋**

```bash
git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md | grep -c "^[+-]"   # Step 1~6 누적 변경 줄 수 눈검수(다이어그램·배너 삽입 포함이라 정확한 상수 예측 대신 "줄바꿈 외 의도치 않은 변경 0"을 사람이 훑는다)
npx tsc --noEmit                                                          # 기대: 오류 0
npx vitest run --maxWorkers=4 2>&1 | tail -6                              # 기대: Task 10 종료 시점 기준선과 동일(문서만 바꿨으므로 델타 0)
grep -c '<n>\|<f>\|<파일별 목록>' docs/ARCHITECTURE.md                     # 기대: 0 — Step 4의 컴파일 실험 자리는 실측값으로 이미 채워져 있어야 한다(코디네이터 인계 placeholder와 구분)
```

커밋 메시지 파일 작성(Write 도구, BOM 없이) 후:

```bash
git add docs/ARCHITECTURE.md
git commit -F <메시지 파일>
git status --short                                                        # 기대: docs/ARCHITECTURE.md가 더는 안 뜸(커밋됨), .claude/·output/만 잔존
```

메시지:
```
docs: Task 11 — ARCHITECTURE 실행 구조 리뉴얼 개정(O 도메인 재기술·정책 2표 소유권·§2 체크리스트 여섯째 확장 유형·L 배너 삽입)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

---

**이하 — 코디네이터 전담(서브에이전트 금지 · 실DB·데몬·병합 · 위 "코디네이터 인계" 절 실행)**

- [ ] **Step 8(코디네이터): 병합 뒤 L 배너·추천 순서의 `<…>` 채우기(별도 커밋)** — `git log --oneline master..job-runner`·전량 vitest 델타·`drizzle/meta/_journal.json`(0051·0052 idx 확인)로 배너 수치를 Edit 단일 줄 치환으로 채운다. 빈칸으로 남기지 않는다(institution 사이클 Step 21 전례). `git diff --ignore-cr-at-eol HEAD~1 -- docs/ARCHITECTURE.md`로 이 커밋이 배너 수치 채움뿐인지 확인.
- [ ] **Step 9(코디네이터): 운영 절차(스펙 §7) 실행** — 0051 적용 → 0052 적용 → `schtasks /Delete /TN Ah-WeeklyRunner /F`(주간 스케줄러 해제 — `.\scripts\register-task.ps1 -Remove`는 쓰지 않는다: Task 10(구 T9)이 재작성한 스크립트는 `$TaskName` 기본값이 `Ah-NotesRunner`라 `-Remove`를 그대로 쓰면 데몬 작업을 지운다, 검사관 B17) → 데몬 재시작(cmd 루트 `taskkill /T /F` → `.\scripts\register-task.ps1 -Job notes`) → 실측(기동 만회·라운드로빈·verify.author·judge 43건·한도 정지/재개) → 그 결과를 Step 8의 배너 "실측" 한 줄에 반영(같은 커밋이어도 되고 뒤이은 커밋이어도 됨).

