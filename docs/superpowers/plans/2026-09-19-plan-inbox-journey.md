# 인박스 여정 리뉴얼 구현 플랜

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) 구문.

**Goal:** 논문 한 편이 "도착 → (조건부) 메타 확인 → 분류 → (노트 뒤) 개념·벤치마크 정리 → 완료"를 한 카드 컴포넌트로 밟고 자동으로 큐에서 빠지게 하며(/inbox 여정 큐·논문 페이지·Home 3블록), 노트 러너를 즉시 처리 상주 데몬으로 바꾸고(한도 감지 → 일시정지 → [재개]·껐다 켜도 이어짐), 단계 이름을 note·suggest·enrich·verify로 정리한다.

**Architecture:** 스펙 `docs/superpowers/specs/2026-09-19-inbox-journey-design.md`(§0 D1~D14)가 진실 원천. 여정 단계는 새 표 없이 `getJourneyStage`(순수)가 papers 컬럼 4개 + classify_inbox pending에서 파생한다. 카드 4종은 `JourneyCard` 한 컴포넌트·`loadJourneyCardData` 한 로더이고, 처리 API는 논문 단위 한 트랜잭션이다. 내 Area 층은 동결(생산·표시만 끊고 표·소비자 무접촉 — 사이클 2). 러너는 `pg_try_advisory_lock` 하나 + `LISTEN note_runner`(paper_ready/run_now/resume) + 30초 안전망, 한도는 `blocked ≠ failed`로 정책 3컬럼에 일시정지, 재개는 /status 버튼. 웹 서버는 여전히 LLM을 부르지 않는다(NOTIFY만).

**Tech Stack:** Next.js 16 App Router · TypeScript strict ESM · Drizzle + postgres.js(LISTEN/NOTIFY·advisory lock) · PGlite(createTestDb) · Vitest · `claude -p --output-format json` / `codex exec`(공급자 모듈 경유).

**Spec:** `docs/superpowers/specs/2026-09-19-inbox-journey-design.md`

## Global Constraints

- 스키마 상수(T1이 정의, 모두 `src/db/schema.ts`): `META_SOURCES = ["arxiv_id","title_match","manual"] as const` · `JOB_RUN_STATUSES = ["ok","failed","blocked","aborted"] as const` · `JOURNEY_SUGGEST_KINDS = ["note_task_link","note_concept_link","note_benchmark_link"] as const`(= NOTE_CHANNELS의 inboxKind 셋 — `note_area_suggest` 제외) · `NOTE_RUNNER_LOCK_KEY = 7101` · `NOTE_RUNNER_CHANNEL = "note_runner"` · `NOTE_RUNNER_SAFETY_POLL_MS = 30_000`.
- `SUGGEST_NEW_CAP = 3`은 **`src/notes/types.ts`에 정의**(클라이언트 번들 파일이라 schema 값을 import할 수 없음 — R1). T6이 정의·소비하고 schema에는 두지 않는다.
- 여정 단계 순서는 고정: repair → confirm_meta → classify → suggest → done(§3.1). `paper-next-action.ts`는 이 함수를 호출해 repair/classify/suggest를 얻는다(규칙 이중 기술 금지).
- 내 Area 층 무접촉: `my_areas`·`task_area_map`·`MISC_AREA`·`LANE_HUE`·그래프 레인·별지도·서재·저자·기관 궤적·노트 앵커 색은 **수정 금지**. 끊는 것은 생산(mapAllTasks·evolutionProposals·seed의 unmapped)·표시(인박스 ①③ 절)·주간 evolution 스텝뿐.
- classify_inbox kind enum은 **삭제하지 않는다**(구 4 kind 존치). 생산·표시만 끊는다.
- 체크 해제한 제안은 pending 유지(거절 아님). 명시 [거절]만 rejected. 해제(unlink)는 링크 삭제 + rejected 행(reason "unlinked").
- 한도 감지: 자동 백오프·자동 재개 없음. reset 시각은 추출되면 저장, 없으면 null(지어내지 않음).
- 데몬: note→suggest는 시간 창 무시·논문당 순차(동시 1편). enrich·verify는 정책 창 안·예산대로. 잠금 실패 시 `NOTIFY note_runner, 'run_now'` 후 종료.
- 이름 정리(T7)는 **T2~T6 뒤 단독**으로 돈다. T1~T6은 구 심볼(`ingestPassA`·`ingestPassB`·`PASS_B_VERSION`·`passBVersion`·`parsePassBOutput`·`--pass`)을 그대로 쓴다. 단 DB **컬럼**은 T1이 `suggest_version`으로 rename하고 TS 심볼 `passBVersion`은 유지(`passBVersion: text("suggest_version")`).
- 구현자 제약(모든 태스크): `claude -p`·codex 실행 금지(실측은 코디네이터) · 실DB 쓰기 금지·마이그레이션 적용 금지(생성은 T1) · dev 서버 재시작 금지 · 실 네트워크 금지 · `.claude/`·`storage/`·`output/`·`.superpowers/` 커밋 금지 · `git add` 경로 지정 · 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`(`git commit -F`, BOM 금지) · ARCHITECTURE.md는 Edit 단일 줄 치환만 · 전량 vitest는 `--maxWorkers=4` · 기존 테스트 핀 깨지면 의도된 변경만 갱신(이유를 커밋 메시지에).

---

## 파일 구조

```
drizzle/0048_inbox_journey.sql                     # T1 생성만(적용은 코디네이터)
src/db/schema.ts                                   # T1: papers 컬럼 4·paper_events kind+acknowledged_at·note_run_policy paused 3·job_runs.status·paper_notes suggest_version(컬럼만)·상수
src/journey/stage.ts                               # T1 신설(순수): JourneyStage·getJourneyStage·isAwaitingNotes
src/insights/paper-next-action.ts                  # T1: getJourneyStage 소비
src/ops/job-runs.ts                                # T1: recordRun이 status 동기(ok→'ok', throw→'failed')
src/ingest/resolve.ts · steps.ts · requeue-review.ts · src/corpus/dedupe.ts   # T2: meta_source 3경로·override·흡수 이벤트
src/app/api/papers/[id]/retry/{logic,route}.ts     # T2: { arxivId, override }
src/app/api/papers/[id]/meta-confirm/{logic,route}.ts · events/ack/{logic,route}.ts   # T2 신설
src/journey/paper-name.ts                          # T3 신설(순수): looksLikePaperName
src/app/api/papers/[id]/triage/{logic,route}.ts    # T3 신설
src/notes/suggestion-batch.ts · src/app/api/classify/batch/route.ts · src/notes/note-channels.ts(unlinkAuto)   # T3
src/journey/card-data.ts · src/journey/queue.ts    # T4 신설: loadJourneyCardData·loadJourneyQueue
src/app/journey/journey-card.tsx (+ 카드 4 파일 repair-card.tsx·meta-card.tsx·classify-card.tsx·suggest-card.tsx) · src/app/journey/journey-keys.ts   # T4 신설
src/app/inbox/{page.tsx,journey-queue-client.tsx}  # T4 재작성 · inbox-client.tsx·inbox-data.ts·inbox-filter.ts 삭제(복구 행은 repair-card.tsx로 이동)
src/app/api/classify/route.ts · src/classify/my-areas.ts · src/classify/evolution.ts(삭제) · src/ops/weekly-steps.ts · src/ops/status-data.ts   # T4: 생산·표시 끊기·뱃지
src/app/papers/[id]/{page.tsx,paper-next-action.tsx}   # T5: collapsed 카드 치환
src/app/page.tsx · src/app/home/{home-data.ts,reading-queue.tsx,sky-field.tsx,triage-block.tsx(신설),absorbed-notice.tsx(신설)} · arrival-card.tsx 삭제   # T5
src/notes/{prompts.ts,types.ts,ingest-note.ts,context-package.ts}   # T6: 상한 3·논문명 제외·area 폐지
(T7 git mv) src/notes/ingest-pass-d.ts→ingest-enrich.ts · run-pass-d.ts→run-enrich.ts · pass-b-input.ts→suggest-input.ts · pass-mode.ts→stage-mode.ts   # + 심볼·CLI·문구·트립와이어 테스트
src/notes/llm-limit.ts(신설) · claude-args.ts · llm-provider.ts · llm-fallback.ts · policy-store.ts · src/app/api/notes/policy/{logic,route}.ts · src/app/status/note-policy.tsx   # T8 한도
scripts/note-run.ts · src/notes/note-runner-loop.ts(신설, 순수 planNextWork) · src/notes/note-run-guard.ts(폐지) · src/ingest/queue.ts(NOTIFY) · scripts/register-task.ps1   # T9 데몬
docs/ARCHITECTURE.md                               # T10 배너·소유권 표·Pass 대응표(Edit 단일 줄)
tests/journey/* · tests/api/* · tests/inbox/* · tests/home/* · tests/notes/* · tests/ingest/* · tests/ops/*
```

## 태스크 간 인터페이스 계약(코디네이터 확정 — 초안자는 이 이름·시그니처를 그대로 쓴다)

```ts
// T1 src/journey/stage.ts
export type JourneyStage = "repair" | "confirm_meta" | "classify" | "suggest" | "done";
export type JourneyStageInput = {
  status: "processing" | "needs_review" | "ready" | "failed";
  pdfPath: string | null;
  metaSource: MetaSource | null;        // schema META_SOURCES
  metaConfirmedAt: Date | null;
  triageConfirmedAt: Date | null;
  pendingSuggestionCount: number;       // classify_inbox pending ∧ kind ∈ JOURNEY_SUGGEST_KINDS ∧ payload.paperId
};
export function getJourneyStage(i: JourneyStageInput): JourneyStage;
export function isAwaitingNotes(i: { stage: JourneyStage; hasNote: boolean; suggestVersion: string | null; currentSuggestVersion: string }): boolean;
export const JOURNEY_ACTIVE_STAGES = ["repair", "confirm_meta", "classify", "suggest"] as const;

// T1 schema 추가 컬럼(TS 심볼)
papers.metaSource · papers.metaConfirmedAt · papers.triageConfirmedAt · papers.whyNote
paperEvents.kind += "absorbed_duplicate" · paperEvents.acknowledgedAt
noteRunPolicy.pausedReason · pausedAt · resetAt
jobRuns.status (JOB_RUN_STATUSES, default "ok")
paperNotes.passBVersion: text("suggest_version")   // 심볼 유지·컬럼 rename

// T2 src/ingest/resolve.ts
export type ResolvedMeta = { meta: PaperMeta; source: MetaSource };
export async function resolveMetadataWithSource(firstPageText: string, deps?: Deps, arxivHint?: string | null, opts?: { override?: boolean }): Promise<ResolvedMeta | null>;
// resolveMetadata(기존 시그니처)는 resolveMetadataWithSource(...)?.meta ?? null 래퍼로 유지.
// T2 src/ingest/requeue-review.ts
export async function requeueMetadata(db: Db, paperId: string, arxivId: string | null, opts: { override: boolean }): Promise<boolean>;
// requeueNeedsReview(db, paperId, arxivId)는 requeueMetadata(db, paperId, arxivId, { override: false }) 래퍼.
// T2 src/corpus/dedupe.ts (또는 steps.ts) — 흡수 이벤트
export async function recordAbsorbedDuplicate(db: Db, survivorId: string, info: { uploadedAt: Date; via: "arxiv_id" | "s2_id" }): Promise<void>;
// T2 API: POST /api/papers/[id]/meta-confirm → { ok: true } | 404/409 ; POST /api/papers/[id]/events/ack { eventId } → { ok: true }
//        POST /api/papers/[id]/retry { arxivId?, override?: boolean } — override ∧ arxivId면 status ready·needs_review 모두 requeueMetadata(override:true)

// T3
export function looksLikePaperName(slug: string, title: string | null): boolean;   // src/journey/paper-name.ts
export type TriageBody = { primaryTaskId?: string; candidateTaskId?: string; whyNote?: string; skip?: boolean };
export async function triagePaper(db: Db, paperId: string, body: TriageBody): Promise<{ ok: true } | { ok: false; status: 400 | 404 | 409; error: string }>;   // src/app/api/papers/[id]/triage/logic.ts
export type SuggestionBatchBody = {
  paperId: string;
  approve: Array<{ id: string; slug?: string; name?: string }>;
  reject: Array<{ id: string; reason?: string }>;
  unlink: Array<{ kind: "task" | "concept" | "benchmark"; entityId: string }>;
  withSiblings: boolean;
};
export type SuggestionBatchResult = { ok: true; approved: number; rejected: number; unlinked: number; siblings: number } | { ok: false; status: 400 | 404 | 409; error: string };
export async function applySuggestionBatch(db: Db, body: SuggestionBatchBody): Promise<SuggestionBatchResult>;   // src/notes/suggestion-batch.ts
// note-channels.ts 기술자에 추가: unlinkAuto(db, { paperId, entityId }): Promise<boolean>  — source='note_auto' 행만 삭제(true=삭제됨)

// T4 src/journey/card-data.ts
export type JourneyCardData =
  | { stage: "repair"; paper: { id: string; title: string | null; status: "needs_review" | "failed"; arxivId: string | null; hasPdf: boolean } }
  | { stage: "confirm_meta"; paper: { id: string; title: string | null; authors: string[]; year: string | null; venue: string | null; arxivId: string | null; s2Id: string | null; guessedTitle: string | null } }
  | { stage: "classify"; paper: { id: string; title: string | null }; tasks: Array<{ id: string; name: string; slug: string; isPrimary: boolean }>; candidate: { inboxId: string; taskId: string | null; taskName: string | null; signal: string | null } | null; taskOptions: Array<{ id: string; name: string; slug: string }> }
  | { stage: "suggest"; paper: { id: string; title: string | null }; groups: Array<{ kind: "note_concept_link" | "note_benchmark_link" | "note_task_link"; items: SuggestItem[] }>; autoLinked: Array<{ kind: "task" | "concept" | "benchmark"; entityId: string; slug: string; name: string }> }
  | { stage: "done"; paper: { id: string; title: string | null } };
export type SuggestItem = { id: string; slug: string; defaultName: string; reason: string; quotes: string[]; isNew: boolean; similar: Array<{ slug: string; name: string }>; looksLikePaperName: boolean; siblingCount: number };
export async function loadJourneyCardData(db: Db, paperId: string): Promise<JourneyCardData | null>;
// T4 src/journey/queue.ts
export type JourneyQueueItem = { paperId: string; title: string | null; stage: Exclude<JourneyStage, "done">; createdAt: Date };
export type JourneyQueue = { items: JourneyQueueItem[]; awaitingNotes: Array<{ paperId: string; title: string | null }>; absorbedNotices: Array<{ eventId: string; paperId: string; title: string | null; uploadedAt: Date }>; remaining: number };
export async function loadJourneyQueue(db: Db): Promise<JourneyQueue>;
// T4 src/app/journey/journey-card.tsx
export default function JourneyCard(props: { data: JourneyCardData; variant: "inline" | "focus" | "collapsed"; from: string; onDone?: (paperId: string) => void; primaryActionRef?: RefObject<HTMLButtonElement | null> }): JSX.Element;   // primaryActionRef는 선택(T4 한 편 모드 Enter 배선용) — T5 호출부 무변
// T4 loadOpsQueueCounts: inbox = loadJourneyQueue(db).remaining (venue 후보는 별도 키 venue로 — 뱃지 합산에서 제외)

// T6 src/notes/types.ts — export const SUGGEST_NEW_CAP = 3 as const; parsePassBOutput(raw)는 채널별 isNew 항목을 SUGGEST_NEW_CAP까지만 남기고 droppedOverCap 수를 반환 타입에 더한다:
export type PassBOutput = { taskLinks: NoteProposal[]; conceptLinks: NoteProposal[]; benchmarkLinks: NoteProposal[]; droppedOverCap: number };   // areaSuggest 제거

// T8 src/notes/llm-limit.ts
export class LimitError extends Error { constructor(public provider: "claude" | "codex", public resetAt: Date | null, message: string) }
export function classifyProviderFailure(input: { stdout: string; stderr: string; exitCode: number | null; apiErrorStatus?: number | null; isError?: boolean }): { kind: "limit"; resetAt: Date | null } | { kind: "other" };
export function unwrapClaudeJson(stdout: string): { text: string; isError: boolean; apiErrorStatus: number | null };   // claude-args.ts 옆(T8)
// policy-store.ts: pausePolicy(db, reason: string, resetAt: Date | null) · resumePolicy(db) — resume는 NOTIFY까지(T9가 notify 헬퍼 제공 전엔 T8이 src/notes/notify.ts에 notifyNoteRunner(db, payload: string) 신설)
// POST /api/notes/policy { resume: true }

// T9 src/notes/note-runner-loop.ts (순수)
export type LoopState = { paused: boolean; backlog: number; signal: "paper_ready" | "run_now" | "resume" | "tick" | null; inWindow: boolean };
export type LoopAction = { kind: "wait" } | { kind: "drain_notes" } | { kind: "drain_batch" } | { kind: "drain_all" };
export function planNextWork(s: LoopState): LoopAction;
// src/ingest/queue.ts: runNextJob이 done 뒤 그 논문의 pending·running 잡 0이면 notifyNoteRunner(db, `paper_ready:${paperId}`)
```

---

## 코디네이터 결정(초안 검토 뒤 확정 — 태스크 본문보다 우선)

R1 `SUGGEST_NEW_CAP`은 **`src/notes/types.ts`에 정의**(클라이언트 번들 파일이 schema 값을 import할 수 없음). T1은 schema에 이 상수를 두지 않는다. T6는 types.ts의 값을 직접 쓴다(거울 상수 없음). HEADER의 상수 목록에서 SUGGEST_NEW_CAP의 자리를 types.ts로 정정.
R2 T2 override 전달 = `meta_source='manual' ∧ meta_confirmed_at IS NULL` 1회용 래치(새 컬럼 없음) — 채택. meta-confirm API는 `title_match`만 확인 대상.
R3 `paper_events.title`은 not null → `recordAbsorbedDuplicate`가 승자 제목으로 완성문을 만든다. `detail.uploadedAt`은 jsonb ISO 문자열 → T4 `absorbedNotices[].uploadedAt = new Date(detail.uploadedAt)`.
R4 T4 판정: 허브 "제안" 탭(`papers/[id]/paper-suggestions-{data,tab}.tsx`)은 **T5가 본문을 suggest 단계 `JourneyCard variant="inline"`(단계가 suggest가 아니면 "정리할 제안 없음" 한 줄)로 대체**하고, T4가 바이트 이동만 해 둔 구 `NoteSuggestionCard`/`NoteSuggestionRow`와 그 데이터 로더는 T5가 삭제한다(테스트 `tests/home/paper-suggestions-tab-render.test.tsx` 갱신). `AREA_PALETTE`는 `my-areas.ts`로 이동(값 무변). `proposeTasksForUnclassified`는 **삭제**(소비자 0, 테스트 함께). `?expand=` 신설 승인. `WeeklySteps.evolution` 선택화 승인.
R5 T5 판정 승인: 치환 판정은 클라 `PaperHeaderAction`, `loadJourneyCardData` 실패 시 배지 폴백, `terms.ts` 미사용 `queueNew` 존치, `inbox.classify` 집계 제거.
R6 T8 판정: 한도 규칙은 **"`LimitError`가 러너까지 올라오면 일시정지"** 한 줄(보조 실패 사유 무관). `classifyProviderFailure`는 이미 실패로 판정된 회차만 본다(성공 출력의 키워드는 무시). V 큐 내부 한도는 이월(runVerify 무던짐 계약). `PolicyPause` 별도 타입 승인.
R7 T9 판정: **T7의 개명 표가 정본** — T9(그리고 T8) 절의 심볼은 T7 절이 확정한 최종 이름으로 1:1 치환해 둔다(검사관 A가 표를 대조). 드리프트 3건(카운터 리셋·논문 단위 설정 스냅샷·recordRun blocked) 승인. `abortUnfinishedRuns` 무차별 승인.
R8 T7 판정: 트립와이어 정규식 `\b(...)\b|--pass\b` 교정 승인. `PASS_D_VERSION → ENRICH_PROMPT_VERSION` 포함 10종 전부. `passDVersion`/`pass_d_version` 컬럼·심볼은 범위 밖(0048에 rename 없음). README 없음 → 무접촉. job-runs 라벨 7개 갱신·jsonb 키 유지.
R9 T10 판정: Step 6(§2 규약 쓰기 경로 등재) **수행**. `docs/diagrams/architecture-2026-09-19.*`의 "60분 틱" 문구 16곳과 §5 "→ Pass C" 문구는 배너의 이월 항목에 적고 다이어그램은 데몬 실측 뒤 archify 재생성. `git add docs/ARCHITECTURE.md` 단독.
R10 실행 순서 확정: T1 → T2 → T3 → T4 → T5 → T6 → T7 → T8 → T9 → T10. T2·T3은 파일이 겹치지 않으나 순차(SDD 규칙).

---

### Task 1: 스키마 0048 · 여정 단계 함수 · paper-next-action 연동 · job_runs status 동기 (커널·K)

스펙 §3(3.1 단계표·3.2 저장)·§9의 컬럼 rename 한 줄·§12(마이그레이션 적용은 코디네이터·PGlite는 스키마에서 생성)를 옮긴 태스크. 이 사이클의 **커널**이다: 여기서 만든 `getJourneyStage` 한 벌을 T4 큐·T4 카드 로더·T5 논문 페이지·T5 Home이 전부 호출하고, 0048이 없으면 T2~T9의 어떤 컬럼도 존재하지 않는다.

> **구현자 제약(HEADER "구현자 제약" 재기재):** `claude -p`·codex 실행 금지(실측은 코디네이터) · 실DB 쓰기 금지·마이그레이션 적용 금지(생성은 T1) · dev 서버 재시작 금지 · 실 네트워크 금지 · `.claude/`·`storage/`·`output/`·`.superpowers/` 커밋 금지 · `git add` 경로 지정 · 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`(`git commit -F`, BOM 금지) · ARCHITECTURE.md는 Edit 단일 줄 치환만 · 전량 vitest는 `--maxWorkers=4` · 기존 테스트 핀 깨지면 의도된 변경만 갱신(이유를 커밋 메시지에).
>
> **완료 조건:** `npx tsc --noEmit -p .` 0 오류 · `npx vitest run --maxWorkers=4` 전량 초록(기준선 N0 + 신규) · `npm run db:generate`가 "No schema changes, nothing to migrate"(= 0048 스냅샷이 schema.ts와 정확히 일치) · 커밋 4개(전부 `git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T1-<n>.txt` + 트레일러 · 메시지 파일은 `git add` 금지 · `git add`는 경로 열거, 디렉터리 통째·`git add -u <디렉터리>` 금지) · 0048은 **생성만**(적용은 코디네이터).

**Files:**
- Create: `drizzle/0048_inbox_journey.sql` (+ drizzle-kit 산출 `drizzle/meta/0048_snapshot.json` · `drizzle/meta/_journal.json` idx 48 항목) · `src/journey/stage.ts` · `tests/db/journey-schema.test.ts` · `tests/journey/stage.test.ts`
- Modify: `src/db/schema.ts`(:2 뒤 `META_SOURCES` · :74 뒤 papers 컬럼 4 · :84 paper_events kind enum · :87 뒤 `acknowledged_at` · :882 뒤 여정·러너 상수 2묶음(`JOURNEY_SUGGEST_KINDS` · `NOTE_RUNNER_*` 3) · :912 뒤 note_run_policy paused 3 · :919 앞 `JOB_RUN_STATUSES` · :927 뒤 `status` 컬럼 · :848 `passBVersion: text("suggest_version")`) · `src/insights/paper-next-action.ts` · `src/app/papers/[id]/page.tsx`(:2 import · :5 import · :78-88 삭제(`.limit(1);`까지) · :203-211 입력 조립) · `src/ops/job-runs.ts`(recordRun 2줄 + 도크)
- Test(수정): `tests/insights/paper-next-action.test.ts`(:4-14 base · :22-33 triage 테스트 · 신규 confirm_meta 테스트) · `tests/home/paper-next-action-render.test.tsx`(:19-28 base) · `tests/ops/job-runs.test.ts`(recordRun describe에 2 it 추가)

**Interfaces:**
- Consumes: 없음(사이클 첫 태스크). 기존 실물만 읽는다 — `createTestDb`(tests/helpers/db.ts:7) · `NOTE_CHANNELS`(src/notes/note-channels.ts:249) · `PASS_B_VERSION`(src/notes/prompts.ts:33) · `withFrom`(src/app/nav-back.ts).
- Produces(HEADER "인터페이스 계약" T1 절 그대로):
  - `src/db/schema.ts` 상수·타입: `META_SOURCES`/`MetaSource` · `JOB_RUN_STATUSES`/`JobRunStatus` · `JOURNEY_SUGGEST_KINDS`/`JourneySuggestKind` · `NOTE_RUNNER_LOCK_KEY` · `NOTE_RUNNER_CHANNEL` · `NOTE_RUNNER_SAFETY_POLL_MS`.
    - `SUGGEST_NEW_CAP`은 **이 태스크가 만들지 않는다** — T6이 `src/notes/types.ts`에 정의한다(클라 번들 규율 — 코디네이터 판정 R1). schema에 거울 상수도 두지 않는다.
  - `src/db/schema.ts` 컬럼: `papers.metaSource`·`metaConfirmedAt`·`triageConfirmedAt`·`whyNote` · `paperEvents.kind += "absorbed_duplicate"`·`paperEvents.acknowledgedAt` · `noteRunPolicy.pausedReason`·`pausedAt`·`resetAt` · `jobRuns.status` · `paperNotes.passBVersion: text("suggest_version")`(TS 심볼 유지·컬럼만 rename).
  - `src/journey/stage.ts`: `JourneyStage` · `JourneyStageInput` · `getJourneyStage` · `isAwaitingNotes` · `JOURNEY_ACTIVE_STAGES`.
  - `src/insights/paper-next-action.ts`: `PaperNextActionInput`에서 `hasPendingClassification` **삭제**, `metaSource`·`metaConfirmedAt`·`triageConfirmedAt` 추가(`pendingSuggestionCount`는 기존 필드 그대로 재사용).
  - `drizzle/0048_inbox_journey.sql`: T2~T9와 코디네이터가 적용할 유일한 마이그레이션.

---

- [ ] **Step 0: 기준선 실측(브랜치·tsc·스위트·저널)**

```bash
git branch --show-current          # master면 → git switch -c inbox-journey (이 사이클 전체가 한 브랜치)
git status --short                 # 기대: "?? .claude/" "?? output/" 둘뿐(둘 다 커밋 금지 대상)
npx tsc --noEmit -p .              # 기대: 출력 없음(오류 0)
npx vitest run --maxWorkers=4 2>&1 | tail -6   # "Tests  N0 passed" 의 N0을 기록(이 태스크 끝에서 N0+23 근방(journey-schema 6 · stage 13 · next-action 2 · job-runs 2))
tail -c 200 drizzle/meta/_journal.json          # 기대: 마지막 idx 47 · tag "0047_institution_entity"
```

- [ ] **Step 1: 실패 테스트 — 0048 컬럼·enum·상수 계약(PGlite)**

`tests/db/journey-schema.test.ts` 신설. `createTestDb`(tests/helpers/db.ts:7-17)가 `drizzle/*.sql`을 파일명 정렬로 전량 PGlite에 돌리므로, 이 파일이 곧 "0048이 실제 DDL로 먹히는가"의 실증이다(`tests/db/institution-schema.test.ts` 선례와 같은 층).

```ts
/**
 * 인박스 여정 0048(스펙 §3.2) — papers 4·paper_events 1(+kind 값)·note_run_policy 3·job_runs 1
 * 컬럼과 paper_notes 컬럼 rename이 실제 DDL로 PGlite에 먹히는가. createTestDb가 drizzle/*.sql을
 * 전량 돌리므로(tests/helpers/db.ts:7-17) 여기가 0048의 실증이다.
 *
 * rename을 따로 못박는 이유: drizzle-kit이 이 변경을 drop+add로 내면 실DB에서 기존 노트 103편의
 * pass_b_version이 통째로 날아가 suggest 큐가 전량 재실행된다(= claude -p 수백 회). SQL 문이
 * ALTER … RENAME COLUMN이어야 하고, 그 증거는 "새 이름만 있고 옛 이름은 없다"다.
 */
import { describe, it, expect } from "vitest";
import { eq, sql } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import {
  papers, paperEvents, paperNotes, noteRunPolicy, jobRuns,
  META_SOURCES, JOB_RUN_STATUSES, JOURNEY_SUGGEST_KINDS,
  NOTE_RUNNER_LOCK_KEY, NOTE_RUNNER_CHANNEL, NOTE_RUNNER_SAFETY_POLL_MS,
} from "@/db/schema";

describe("여정 상수 어휘(0048)", () => {
  it("계약 표 그대로(값·순서)", () => {
    expect([...META_SOURCES]).toEqual(["arxiv_id", "title_match", "manual"]);
    expect([...JOB_RUN_STATUSES]).toEqual(["ok", "failed", "blocked", "aborted"]);
    expect([...JOURNEY_SUGGEST_KINDS]).toEqual(["note_task_link", "note_concept_link", "note_benchmark_link"]);
    // SUGGEST_NEW_CAP은 schema가 아니라 src/notes/types.ts 소유다(R1) — 그 핀은 T6.
    expect(NOTE_RUNNER_LOCK_KEY).toBe(7101);
    expect(NOTE_RUNNER_CHANNEL).toBe("note_runner");
    expect(NOTE_RUNNER_SAFETY_POLL_MS).toBe(30_000);
  });
});

describe("여정 컬럼(0048)", () => {
  it("papers — meta_source·meta_confirmed_at·triage_confirmed_at·why_note(기본 전부 null)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    expect(p.metaSource).toBeNull();      // null = 확인 불필요(구 데이터·흡수) — §3.2
    expect(p.metaConfirmedAt).toBeNull();
    expect(p.triageConfirmedAt).toBeNull();
    expect(p.whyNote).toBeNull();
    const when = new Date("2026-09-19T10:00:00Z");
    await db.update(papers)
      .set({ metaSource: "title_match", metaConfirmedAt: when, triageConfirmedAt: when, whyNote: "장기 기억 축으로 본다" })
      .where(eq(papers.id, p.id));
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.metaSource).toBe("title_match");
    expect(after.metaConfirmedAt?.toISOString()).toBe(when.toISOString());
    expect(after.triageConfirmedAt?.toISOString()).toBe(when.toISOString());
    expect(after.whyNote).toBe("장기 기억 축으로 본다");
  });

  it("paper_events — kind 'absorbed_duplicate'를 받고 acknowledged_at 기본 null", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    const [ev] = await db.insert(paperEvents).values({
      paperId: p.id,
      kind: "absorbed_duplicate",
      title: "같은 논문을 이미 갖고 있어 합쳤습니다",
      detail: { uploadedAt: "2026-09-19T00:00:00.000Z", via: "arxiv_id" },
    }).returning();
    expect(ev.kind).toBe("absorbed_duplicate");
    expect(ev.acknowledgedAt).toBeNull();
    const closed = new Date("2026-09-19T11:00:00Z");
    await db.update(paperEvents).set({ acknowledgedAt: closed }).where(eq(paperEvents.id, ev.id));
    const [read] = await db.select().from(paperEvents).where(eq(paperEvents.id, ev.id));
    expect(read.acknowledgedAt?.toISOString()).toBe(closed.toISOString());
  });

  it("note_run_policy — paused_reason·paused_at·reset_at(기본 전부 null = 일시정지 아님)", async () => {
    const db = await createTestDb();
    const [row] = await db.insert(noteRunPolicy).values({ id: "default" }).returning();
    expect(row.pausedReason).toBeNull();
    expect(row.pausedAt).toBeNull();
    expect(row.resetAt).toBeNull();
    // reset_at은 **알 때만** 채운다(§8.1 — 지어내지 않는다): 사유만 있고 reset이 null인 조합이 정상.
    await db.update(noteRunPolicy)
      .set({ pausedReason: "limit:claude", pausedAt: new Date("2026-09-19T12:00:00Z"), resetAt: null })
      .where(eq(noteRunPolicy.id, "default"));
    const [paused] = await db.select().from(noteRunPolicy).where(eq(noteRunPolicy.id, "default"));
    expect(paused.pausedReason).toBe("limit:claude");
    expect(paused.pausedAt).not.toBeNull();
    expect(paused.resetAt).toBeNull();
  });

  it("job_runs — status 기본 'ok' · blocked·aborted 수용(ok boolean은 그대로 존치)", async () => {
    const db = await createTestDb();
    const [run] = await db.insert(jobRuns).values({ job: "notes" }).returning();
    expect(run.status).toBe("ok");
    expect(run.ok).toBe(false); // 기존 컬럼 무변 — 동기는 recordRun이 맞춘다(아래 Step 20~22)
    const [blocked] = await db.insert(jobRuns).values({ job: "notes", status: "blocked" }).returning();
    expect(blocked.status).toBe("blocked");
    const [aborted] = await db.insert(jobRuns).values({ job: "notes", status: "aborted" }).returning();
    expect(aborted.status).toBe("aborted");
  });

  it("paper_notes — 물리 컬럼은 suggest_version 하나뿐이고 TS 심볼은 passBVersion 그대로(T7까지 구 심볼)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    await db.insert(paperNotes).values({
      paperId: p.id, sections: {}, signals: {}, contextSnapshot: {},
      model: "m", promptVersion: "pv", sourceHash: "h", passBVersion: "h1-6",
    });
    const [note] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(note.passBVersion).toBe("h1-6");
    const cols = await db.execute<{ column_name: string }>(
      sql`select column_name from information_schema.columns where table_name = 'paper_notes'`,
    );
    const names = cols.rows.map((r) => r.column_name);
    expect(names).toContain("suggest_version");
    expect(names).not.toContain("pass_b_version"); // drop+add였다면 옛 이름이 사라지는 대신 값이 날아간다
  });
});
```

- [ ] **Step 2: 실패 확인**

```bash
npx vitest run tests/db/journey-schema.test.ts --maxWorkers=4
```
기대: `Test Files  1 failed` — 모듈 적재 단계에서 `does not provide an export named 'META_SOURCES'`(Vite ESM 변환의 미존재 named export 오류). 컬럼 단언까지 가지도 못한다.

- [ ] **Step 3: 최소 구현 ① — schema.ts 상수·컬럼(단, paper_notes는 아직 `pass_b_version` 유지)**

rename을 **이 단계에서 하지 않는 것이 핵심**이다: drop+add 후보가 하나도 없어야 다음 단계의 `db:generate`가 대화형 rename 프롬프트를 띄우지 않는다(Bash는 비대화형이라 프롬프트가 뜨면 멈춘다).

`src/db/schema.ts` Edit 7자리(①~⑦ — ⑦은 :927 뒤 컬럼과 :919 앞 상수 두 자리):

① :2(import 줄) 바로 뒤 — papers보다 앞이어야 한다(모듈 초기화 시점에 papers가 이 값을 읽는다):
```ts
/** 메타데이터 해소 경로(인박스 여정 스펙 §3.2·§4.B) — metadata 스텝이 papers.meta_source에 기록한다.
 *  arxiv_id = findArxivId 직접 경로(무음) · title_match = guessTitle 제목 검색 경로(도착 확인 카드 대상)
 *  · manual = 사람이 준 arXiv ID 힌트 경로. null = 확인 불필요(구 데이터·중복 흡수). */
export const META_SOURCES = ["arxiv_id", "title_match", "manual"] as const;
export type MetaSource = (typeof META_SOURCES)[number];
```

② :74 `queueState: …` 줄 뒤(papers 끝 — 새 컬럼은 표 끝에 둔다: ALTER TABLE ADD COLUMN의 물리 순서와 스냅샷 순서를 맞춘다):
```ts
  // ── 인박스 여정(2026-09-19 스펙 §3.2) — 새 표 없이 이 컬럼 4개가 단계를 만든다 ──────────
  //   단계 규칙은 src/journey/stage.ts getJourneyStage 한 곳(여기 주석은 뜻만 적는다).
  //   meta_source = 서지가 어느 경로로 붙었나. 'title_match'만 사람에게 묻는다(오매칭 위험 경로).
  metaSource: text("meta_source", { enum: META_SOURCES }),
  //   도착 확인 카드 [맞음]/[다른 논문] 처리 시각. null ∧ meta_source='title_match' = confirm_meta 단계.
  metaConfirmedAt: timestamp("meta_confirmed_at"),
  //   분류 카드 [확인]/[건너뛰기] 처리 시각. null ∧ status='ready' = classify 단계.
  //   이 시각이 찍히는 트랜잭션이 map_status='active' 입장도 겸한다(§3.3 — T3 소유).
  triageConfirmedAt: timestamp("triage_confirmed_at"),
  //   분류 카드의 "왜 보는가" 한 줄(선택) — 사람 소유 텍스트. 300자 상한은 API 검증(T3)이고 DB 제약 아님.
  whyNote: text("why_note"),
```

③ :84 kind enum 한 줄 치환(text enum이라 DDL 불변 — classify_inbox·entity_sections와 같은 관례):
```ts
  // 'absorbed_duplicate'는 중복 흡수 알림(여정 §4/D3 — payload {uploadedAt, via}). text enum이라 DDL 없음.
  kind: text("kind", { enum: ["venue_change", "citation_surge", "rank_change", "absorbed_duplicate"] }).notNull(),
```

④ :87 `createdAt: …` 줄 뒤(paper_events 끝):
```ts
  // 홈 흡수 알림 [닫기] 시각(§6.3 — POST /api/papers/[id]/events/ack). null = 아직 안 닫음.
  // venue_change류 소식은 이 칸을 쓰지 않는다(그쪽은 닫기 UI가 없다).
  acknowledgedAt: timestamp("acknowledged_at"),
```

⑤ :882 `export const CODEX_DEFAULT_MODEL …` 줄 뒤(노트 러너 정책 표 바로 앞 — 러너·여정 상수를 한 자리에). **`SUGGEST_NEW_CAP`은 여기에 넣지 않는다**(R1 — T6이 `src/notes/types.ts`에 둔다):
```ts

/** suggest 단계가 세는 classify_inbox kind 3종(여정 §3.1 표 4행) — NOTE_CHANNELS의 inboxKind 셋과
 *  같은 집합이되 `note_area_suggest`는 제외한다(area 채널은 사이클 2에서 표와 함께 정리 — §3.2).
 *  schema가 note-channels.ts를 import할 수 없어(그쪽이 이 파일을 import한다 — 순환) 리터럴을 둔다.
 *  어긋나면 suggest 단계가 한 채널을 통째로 못 세므로 tests/journey/stage.test.ts에 동기 트립와이어를 둔다. */
export const JOURNEY_SUGGEST_KINDS = ["note_task_link", "note_concept_link", "note_benchmark_link"] as const;
export type JourneySuggestKind = (typeof JOURNEY_SUGGEST_KINDS)[number];

/** 노트 러너 데몬(§7) — pg_try_advisory_lock 키 · LISTEN/NOTIFY 채널 이름 · NOTIFY 유실 대비 안전망
 *  폴링 주기. 러너(T9)·NOTIFY 발신(T8 정책 resume·ingest 큐)이 전부 이 세 값을 import한다. */
export const NOTE_RUNNER_LOCK_KEY = 7101;
export const NOTE_RUNNER_CHANNEL = "note_runner";
export const NOTE_RUNNER_SAFETY_POLL_MS = 30_000;
```

⑥ :912 `updatedAt: timestamp("updated_at").notNull().defaultNow(),`(note_run_policy) 줄 뒤:
```ts
  // ── 한도 일시정지(§8 · D10 — blocked ≠ failed) ──────────────────────────
  // paused_reason "limit:<provider>". non-null이면 데몬은 다른 논문을 시도하지 않고 resume·run_now만
  // 기다린다(paper_ready는 백로그에 남을 뿐). **자동 백오프·자동 재개 없음** — 재개는 /status 버튼.
  pausedReason: text("paused_reason"),
  pausedAt: timestamp("paused_at"),
  // 공급자가 알려준 한도 재설정 시각. 추출 못 하면 null(지어내지 않는다 — §8.1). 화면 표시 전용.
  resetAt: timestamp("reset_at"),
```

⑦ :927 `summary: jsonb("summary")…` 줄 뒤(jobRuns 마지막 컬럼) + 표 바로 앞 상수:
```ts
  // 회차 종결 상태(§3.2·§8). 기존 `ok` boolean과 **동기**로 기록한다 — 생산 지점은 recordRun 한 곳
  // (ok→'ok', throw→'failed')이고 blocked(한도 일시정지·T8)·aborted(기동 시 좌초 종결·T9)는 러너가 쓴다.
  // 기본 'ok'인 이유는 과거 행 백필이다(신규 행은 recordRun이 종료 시 덮어쓴다 — 진행 중 행은
  // status가 아니라 finished_at null로 식별한다). `ok`는 소비자가 다 옮길 때까지 유지(§13 이월).
  status: text("status", { enum: JOB_RUN_STATUSES }).notNull().default("ok"),
```
그리고 `export const jobRuns = pgTable("job_runs", {`(:919) 바로 **앞**에:
```ts
/** 잡 회차 종결 어휘(여정 §3.2·§8) — ok=무예외 완료 · failed=예외 · blocked=한도로 멈춤(실패 아님)
 *  · aborted=데몬 기동 시 발견한 좌초 기록(finished_at null)의 종결. */
export const JOB_RUN_STATUSES = ["ok", "failed", "blocked", "aborted"] as const;
export type JobRunStatus = (typeof JOB_RUN_STATUSES)[number];
```

- [ ] **Step 4: 0048 생성(ADD COLUMN 9줄) — drizzle-kit 산출물 3종**

```bash
npm run db:generate -- --name inbox_journey
```
기대: `drizzle/0048_inbox_journey.sql` 생성 · `drizzle/meta/0048_snapshot.json` 생성 · `_journal.json`에 `idx 48 · tag "0048_inbox_journey"` 추가. **프롬프트가 뜨면 안 된다**(뜨면 Step 3에서 rename을 섞은 것 — Ctrl-C 후 :848을 `pass_b_version`으로 되돌리고 재실행).

검산:
```bash
grep -c "ADD COLUMN" drizzle/0048_inbox_journey.sql      # 기대: 9
grep -c "DROP COLUMN" drizzle/0048_inbox_journey.sql     # 기대: 0
cat drizzle/0048_inbox_journey.sql                       # papers 4·paper_events 1·note_run_policy 3·job_runs 1
tail -c 200 drizzle/meta/_journal.json                   # 기대: idx 48 · tag "0048_inbox_journey"
```
ADD COLUMN 9줄의 **순서는 drizzle-kit이 낸 그대로 둔다**(테이블 간 의존이 없다). 참고 형태(0046과 같은 문법):
```sql
ALTER TABLE "job_runs" ADD COLUMN "status" text DEFAULT 'ok' NOT NULL;--> statement-breakpoint
ALTER TABLE "note_run_policy" ADD COLUMN "paused_reason" text;--> statement-breakpoint
…
ALTER TABLE "papers" ADD COLUMN "why_note" text;
```

- [ ] **Step 5: 컬럼 rename 손작업 3곳(TS 심볼 `passBVersion`은 유지)**

① `src/db/schema.ts` :848 한 줄 치환 — 심볼은 그대로, 컬럼 이름만 바뀐다(T7 이름 정리가 심볼을 옮길 때까지 구 심볼 유지 — HEADER 이름 정리 규칙):
```ts
  //   (0048에서 물리 컬럼만 suggest_version으로 rename했다 — TS 심볼 passBVersion은 T7까지 유지.)
  passBVersion: text("suggest_version"),
```

② `drizzle/0048_inbox_journey.sql` 마지막 문 뒤에 `--> statement-breakpoint`를 붙이고 rename 한 줄을 append(drizzle-kit은 이 변경을 drop+add로 내므로 손으로 넣는다 — 실DB의 노트 pass_b_version이 날아가면 suggest 큐 전량 재실행이다):
```sql
ALTER TABLE "paper_notes" RENAME COLUMN "pass_b_version" TO "suggest_version";
```

③ `drizzle/meta/0048_snapshot.json` — `"public.paper_notes"` → `"columns"` 안의 블록 한 덩이를 치환(키와 `name` 둘 다. 들여쓰기는 키 8칸·필드 10칸, 다른 필드·키 순서는 건드리지 않는다):
```json
        "pass_b_version": {
          "name": "pass_b_version",
```
→
```json
        "suggest_version": {
          "name": "suggest_version",
```

- [ ] **Step 6: 스냅샷이 schema.ts와 정확히 일치하는지 검산(무변경 생성)**

```bash
npm run db:generate
```
기대: `No schema changes, nothing to migrate` — 새 파일이 **생기지 않는다**. 0049가 생겼다면 Step 5 ③의 손수정이 어긋난 것(그 파일과 저널 항목을 지우고 다시 맞춘다).
```bash
git status --short drizzle/     # 기대: ?? drizzle/0048_inbox_journey.sql · ?? drizzle/meta/0048_snapshot.json · M drizzle/meta/_journal.json
grep -c "RENAME COLUMN" drizzle/0048_inbox_journey.sql   # 기대: 1
```

- [ ] **Step 7: 통과 확인(0048 계약 + rename이 기존 노트 경로를 안 깬다)**

```bash
npx vitest run tests/db/journey-schema.test.ts tests/notes/select-targets.test.ts tests/notes/ingest-note.test.ts --maxWorkers=4
```
기대: 3 파일 전부 초록. `select-targets`·`ingest-note`는 TS 심볼 `passBVersion`으로 읽고 쓰므로 컬럼 rename에 **코드 무변으로 수용**돼야 한다 — 여기가 빨개지면 rename이 아니라 drop+add가 된 것.

- [ ] **Step 8: tsc 확인 + 커밋 A**

```bash
npx tsc --noEmit -p .    # 기대: 출력 없음
```
커밋 메시지 파일은 이 사이클 전체가 **리포 기준 상대경로** `.superpowers/sdd/2026-09-19-inbox-journey/cm-T1-<n>.txt`로 통일한다(T1은 n = 1~4). **Write 도구로** 쓴다(없는 디렉터리는 Write가 만든다. PowerShell `Set-Content -Encoding utf8`은 BOM을 붙인다 — 금지). `.superpowers/`는 커밋 금지 경로이므로 이 파일은 **`git add`에 절대 넣지 않는다**(`git commit -F`의 인자로만 쓴다).

커밋 메시지(`.superpowers/sdd/2026-09-19-inbox-journey/cm-T1-1.txt`):
```
feat: 0048 인박스 여정 스키마 — papers 여정 4컬럼·흡수 이벤트·정책 일시정지 3·job_runs.status·suggest_version rename

스펙 §3.2. papers.meta_source(META_SOURCES)·meta_confirmed_at·triage_confirmed_at·why_note,
paper_events.kind에 absorbed_duplicate + acknowledged_at, note_run_policy paused_reason·paused_at·reset_at,
job_runs.status(JOB_RUN_STATUSES, default 'ok'). paper_notes.pass_b_version → suggest_version은
ALTER … RENAME COLUMN으로 손수 교체(drizzle-kit 기본 drop+add는 기존 노트의 B 버전을 날려 suggest 큐를
전량 재실행시킨다). TS 심볼 passBVersion은 T7 이름 정리까지 유지.
여정·러너 상수(JOURNEY_SUGGEST_KINDS·NOTE_RUNNER_LOCK_KEY·CHANNEL·SAFETY_POLL_MS)도 여기 한 자리.
(SUGGEST_NEW_CAP은 schema가 아니라 src/notes/types.ts 소유다 — 클라 번들 규율, T6.)
마이그레이션은 생성만 — 적용은 코디네이터.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```
```bash
git add src/db/schema.ts drizzle/0048_inbox_journey.sql drizzle/meta/0048_snapshot.json drizzle/meta/_journal.json tests/db/journey-schema.test.ts
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T1-1.txt   # 이 파일은 add하지 않는다(.superpowers/ 커밋 금지)
```

- [ ] **Step 9: 실패 테스트 — 여정 단계 파생(`tests/journey/stage.test.ts` 신설)**

```ts
/**
 * 여정 단계 파생(스펙 §3.1 표) — 첫 번째 참인 단계가 현재 단계다. 순수 함수라 조합표로 못박는다.
 * 이 규칙을 /inbox 큐(T4)·카드 로더(T4)·논문 페이지(T5)·Home(T5)·getPaperNextAction(아래 Step 14~)이
 * 전부 공유하므로 **여기가 규칙의 유일한 핀**이다(화면마다 다른 단계를 말하는 것을 막는다).
 */
import { describe, it, expect } from "vitest";
import { getJourneyStage, isAwaitingNotes, JOURNEY_ACTIVE_STAGES, type JourneyStageInput } from "@/journey/stage";
import { JOURNEY_SUGGEST_KINDS } from "@/db/schema";
import { NOTE_CHANNELS } from "@/notes/note-channels";

/** 기본은 "도착·분류가 끝나고 남은 제안도 없는 논문" = done. 각 it이 한 칸씩만 흔든다. */
const base: JourneyStageInput = {
  status: "ready",
  pdfPath: "/papers/p.pdf",
  metaSource: "arxiv_id",
  metaConfirmedAt: null,
  triageConfirmedAt: new Date("2026-09-19T00:00:00Z"),
  pendingSuggestionCount: 0,
};

describe("getJourneyStage — 순서 고정(repair → confirm_meta → classify → suggest → done)", () => {
  it("status failed·needs_review 또는 pdf 없음이면 repair", () => {
    expect(getJourneyStage({ ...base, status: "failed" })).toBe("repair");
    expect(getJourneyStage({ ...base, status: "needs_review" })).toBe("repair");
    expect(getJourneyStage({ ...base, pdfPath: null })).toBe("repair");
  });

  it("repair는 나머지 셋을 전부 이긴다", () => {
    expect(getJourneyStage({
      ...base, status: "needs_review", metaSource: "title_match",
      triageConfirmedAt: null, pendingSuggestionCount: 5,
    })).toBe("repair");
  });

  it("제목 검색 경로만 confirm_meta — arxiv_id·manual·null은 무음", () => {
    expect(getJourneyStage({ ...base, metaSource: "title_match" })).toBe("confirm_meta");
    expect(getJourneyStage({ ...base, metaSource: "arxiv_id" })).toBe("done");
    expect(getJourneyStage({ ...base, metaSource: "manual" })).toBe("done");
    expect(getJourneyStage({ ...base, metaSource: null })).toBe("done");
  });

  it("확인 시각이 찍히면 confirm_meta에서 빠진다", () => {
    expect(getJourneyStage({
      ...base, metaSource: "title_match", metaConfirmedAt: new Date("2026-09-19T01:00:00Z"),
    })).toBe("done");
  });

  it("confirm_meta는 classify·suggest를 이긴다", () => {
    expect(getJourneyStage({
      ...base, metaSource: "title_match", triageConfirmedAt: null, pendingSuggestionCount: 3,
    })).toBe("confirm_meta");
  });

  it("ready ∧ 분류 미확인이면 classify — 수집 중(processing)은 아직 분류 큐에 안 선다", () => {
    expect(getJourneyStage({ ...base, triageConfirmedAt: null })).toBe("classify");
    expect(getJourneyStage({ ...base, status: "processing", triageConfirmedAt: null })).toBe("done");
  });

  it("classify는 suggest를 이긴다", () => {
    expect(getJourneyStage({ ...base, triageConfirmedAt: null, pendingSuggestionCount: 2 })).toBe("classify");
  });

  it("미처리 제안이 남으면 suggest, 0이면 done", () => {
    expect(getJourneyStage({ ...base, pendingSuggestionCount: 1 })).toBe("suggest");
    expect(getJourneyStage(base)).toBe("done");
  });

  it("수집 중 논문도 제안이 남아 있으면 suggest다(단계 표에 status 조건이 없는 행)", () => {
    expect(getJourneyStage({
      ...base, status: "processing", triageConfirmedAt: null, pendingSuggestionCount: 1,
    })).toBe("suggest");
  });
});

describe("JOURNEY_ACTIVE_STAGES", () => {
  it("done만 빠진 4단계·순서 고정(큐 정렬·뱃지 집계가 이 순서를 쓴다 — §6.1)", () => {
    expect([...JOURNEY_ACTIVE_STAGES]).toEqual(["repair", "confirm_meta", "classify", "suggest"]);
  });
});

describe("isAwaitingNotes — 표시 전용 보조 상태(§3.1 말미)", () => {
  const done = { stage: "done" as const, currentSuggestVersion: "h1-6" };

  it("done ∧ (노트 없음 ∨ suggest 버전이 낡음)일 때만 참", () => {
    expect(isAwaitingNotes({ ...done, hasNote: false, suggestVersion: null })).toBe(true);
    expect(isAwaitingNotes({ ...done, hasNote: true, suggestVersion: null })).toBe(true);
    expect(isAwaitingNotes({ ...done, hasNote: true, suggestVersion: "h1-5" })).toBe(true);
    expect(isAwaitingNotes({ ...done, hasNote: true, suggestVersion: "h1-6" })).toBe(false);
  });

  it("아직 큐에 선 논문은 '노트 대기'가 아니다(남은 N에 이미 세어진다)", () => {
    for (const stage of JOURNEY_ACTIVE_STAGES) {
      expect(isAwaitingNotes({ stage, hasNote: false, suggestVersion: null, currentSuggestVersion: "h1-6" })).toBe(false);
    }
  });
});

describe("JOURNEY_SUGGEST_KINDS 동기 트립와이어", () => {
  // schema는 note-channels.ts를 import할 수 없다(순환) — 리터럴이 채널 기술자와 어긋나면 suggest
  // 단계가 한 채널의 카드를 통째로 못 센다. 값 import가 무해한 테스트에서 둘을 맞댄다.
  it("NOTE_CHANNELS의 inboxKind 셋과 같다(note_area_suggest 제외)", () => {
    expect([...JOURNEY_SUGGEST_KINDS].sort()).toEqual(NOTE_CHANNELS.map((ch) => ch.inboxKind).sort());
  });
});
```

- [ ] **Step 10: 실패 확인**

```bash
npx vitest run tests/journey/stage.test.ts --maxWorkers=4
```
기대: `Failed to resolve import "@/journey/stage"` — 파일 자체가 없다(`Test Files  1 failed`).

- [ ] **Step 11: 최소 구현 — `src/journey/stage.ts` 신설**

```ts
/**
 * 논문 한 편의 여정 단계(2026-09-19 인박스 여정 스펙 §3.1) — **새 표 없이** papers 컬럼 4개 +
 * 그 논문의 classify_inbox pending 수에서 파생하는 순수 함수.
 *
 * 규칙을 여기 한 벌만 둔다: /inbox 여정 큐·카드 로더·Home 정리 블록은 물론
 * `getPaperNextAction`(src/insights/paper-next-action.ts)도 이 함수를 호출해 repair·confirm_meta·
 * classify·suggest를 얻는다(둘이 따로 규칙을 적으면 화면마다 다른 단계를 말한다 — §3.1 말미).
 *
 * ⚠ **클라 번들 규율**: 이 모듈은 클라이언트 컴포넌트(app/papers/[id]/paper-next-action.tsx)의
 * import 그래프에 들어간다. `@/db/schema`에서 가져오는 것은 **타입뿐**이어야 한다 — 값 import는
 * drizzle 테이블 실물을 클라 번들로 끌고 온다(entity-kind-tables.ts와 같은 분리 규율).
 */
import type { MetaSource } from "@/db/schema";

export type JourneyStage = "repair" | "confirm_meta" | "classify" | "suggest" | "done";

export type JourneyStageInput = {
  status: "processing" | "needs_review" | "ready" | "failed";
  pdfPath: string | null;
  metaSource: MetaSource | null;
  metaConfirmedAt: Date | null;
  triageConfirmedAt: Date | null;
  /** 그 논문의 classify_inbox pending 중 kind ∈ JOURNEY_SUGGEST_KINDS ∧ payload.paperId 일치 건수. */
  pendingSuggestionCount: number;
};

/** 큐에 서는 단계(= done 제외). 목록 정렬 순서이자 뱃지 집계 대상이다(§6.1). */
export const JOURNEY_ACTIVE_STAGES = ["repair", "confirm_meta", "classify", "suggest"] as const;

/** 스펙 §3.1 표 — 위에서부터 **첫 번째 참인 단계**가 현재 단계다(순서가 곧 우선순위). */
export function getJourneyStage(i: JourneyStageInput): JourneyStage {
  // 1 복구 — 읽을 PDF도 붙일 서지도 없는 상태. status가 실패·검토대기면 pdf 유무와 무관하다.
  if (i.status === "failed" || i.status === "needs_review" || i.pdfPath == null) return "repair";
  // 2 도착 확인 — 제목 검색으로 붙은 메타만 사람에게 묻는다(arXiv ID 직접·힌트 경로는 무음 — D3).
  if (i.metaSource === "title_match" && i.metaConfirmedAt == null) return "confirm_meta";
  // 3 분류 — 수집이 끝난(ready) 논문만. processing 중에 세우면 태스크 칩도 후보도 아직 없다.
  if (i.status === "ready" && i.triageConfirmedAt == null) return "classify";
  // 4 정리 — 노트에서 나온 연결 제안이 결정을 기다린다(체크 해제는 pending 유지라 다음에 또 보인다).
  if (i.pendingSuggestionCount > 0) return "suggest";
  // 5 완료 — 큐에서 저절로 사라진다(D2 자동 판정).
  return "done";
}

/**
 * 표시 전용 보조 상태(§3.1 말미) — "사람 할 일은 끝났는데 아직 노트가 없다". 큐 아래 회색 절
 * "노트 대기"에만 뜨고 **남은 N에는 안 센다**(사람이 손댈 것이 없는 대기라서).
 * suggestVersion은 paper_notes.suggest_version 값이고 currentSuggestVersion은 현행 프롬프트 버전이다.
 */
export function isAwaitingNotes(i: {
  stage: JourneyStage;
  hasNote: boolean;
  suggestVersion: string | null;
  currentSuggestVersion: string;
}): boolean {
  if (i.stage !== "done") return false;
  return !i.hasNote || i.suggestVersion !== i.currentSuggestVersion;
}
```

- [ ] **Step 12: 통과 확인 + 커밋 B**

```bash
npx vitest run tests/journey/stage.test.ts --maxWorkers=4   # 기대: 13 passed
npx tsc --noEmit -p .                                        # 기대: 출력 없음
```
커밋 메시지(`.superpowers/sdd/2026-09-19-inbox-journey/cm-T1-2.txt` — Write 도구, BOM 금지):
```
feat: 여정 단계 파생 함수 — getJourneyStage·isAwaitingNotes·JOURNEY_ACTIVE_STAGES

스펙 §3.1 표를 순수 함수 한 벌로. 새 표 없이 papers 4컬럼 + classify_inbox pending 수에서 파생하고,
/inbox 큐·카드·Home·논문 페이지·getPaperNextAction이 전부 이 함수를 호출한다(규칙 이중 기술 금지).
클라 번들 규율: schema에서 타입만 import(MetaSource) — 값 import는 drizzle 테이블 실물을 끌고 온다.
JOURNEY_SUGGEST_KINDS ↔ NOTE_CHANNELS 동기 트립와이어 포함.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```
```bash
git add src/journey/stage.ts tests/journey/stage.test.ts
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T1-2.txt   # 메시지 파일은 add 대상 아님
```

- [ ] **Step 13: 실패 테스트 — paper-next-action 입력 교체(순수 규칙)**

`tests/insights/paper-next-action.test.ts` Edit 3곳.

① `base`(:4-14) 치환 — `hasPendingClassification` 삭제, 여정 3필드 추가:
```ts
const base: PaperNextActionInput = {
  paperId: "paper-1",
  paperStatus: "ready",
  pdfPath: "/papers/paper-1.pdf",
  // 여정 단계 입력(스펙 §3.1) — 구 hasPendingClassification 폐지. 기본은 "도착·분류가 끝난 논문".
  metaSource: "arxiv_id",
  metaConfirmedAt: null,
  triageConfirmedAt: new Date("2026-09-19T00:00:00Z"),
  readingProgress: null,
  highlightCount: 0,
  hasNoteSummary: false,
  pendingSuggestionCount: 0,
  from: "/library",
};
```

② "prioritizes triage before reading progress or review work"(:22-33)에서 `hasPendingClassification: true,` → `triageConfirmedAt: null,`(분류 미확인 = classify 단계).

③ 첫 describe 안(`prioritizes repair …` it 뒤)에 confirm_meta 케이스 추가:
```ts
  // §4.B 도착 확인 — 제목 검색으로 붙은 서지는 사람이 한 번 봐야 한다. 목적지는 분류와 같은
  // /inbox?paper=(여정 카드 한 편 모드)이고 kind도 "triage"를 공유한다(CTA는 링크 하나).
  it("제목 검색 메타가 미확인이면 분류보다 먼저 서지 확인으로 보낸다", () => {
    const action = getPaperNextAction({
      ...base, metaSource: "title_match", metaConfirmedAt: null,
      triageConfirmedAt: null, readingProgress: 0.4, highlightCount: 2,
    });
    expect(action.kind).toBe("triage");
    expect(action.label).toBe("서지 확인");
    expect(action.href).toContain("/inbox?paper=paper-1");
  });

  it("확인 시각이 찍힌 제목 검색 논문은 서지 확인 단계가 아니다", () => {
    const action = getPaperNextAction({
      ...base, metaSource: "title_match", metaConfirmedAt: new Date("2026-09-19T01:00:00Z"),
    });
    expect(action.kind).toBe("explore");
  });
```

`tests/home/paper-next-action-render.test.tsx` :19-28 `base`도 같은 모양으로 치환(`hasPendingClassification: false,` 삭제 → 아래 3줄):
```tsx
  metaSource: "arxiv_id",
  metaConfirmedAt: null,
  triageConfirmedAt: new Date("2026-09-19T00:00:00Z"),
```

- [ ] **Step 14: 실패 확인**

```bash
npx vitest run tests/insights/paper-next-action.test.ts tests/home/paper-next-action-render.test.tsx --maxWorkers=4
```
기대: 두 파일 실패. 런타임 단언 기준으로는 `expected 'explore' to be 'triage'`(base가 여정 필드를 무시한 채 구 `hasPendingClassification` 경로를 탄다)와 `expected undefined to be '서지 확인'`. tsc는 아직 안 돌린다(Step 17에서 함께).

- [ ] **Step 15: 최소 구현 — `src/insights/paper-next-action.ts`가 `getJourneyStage`를 소비**

① 파일 머리 import에 한 줄 추가(:1-2 뒤):
```ts
import { getJourneyStage } from "@/journey/stage";
import type { MetaSource } from "@/db/schema";
```

② `PaperNextActionInput`(:23-)에서 `hasPendingClassification: boolean;`(:27) 한 줄을 삭제하고 그 자리에:
```ts
  /** 여정 단계 입력(스펙 §3.1) — 규칙은 getJourneyStage 한 곳에만 산다. 구 hasPendingClassification은
   *  폐지했다: "미분류 인박스 행이 있나"는 분류 단계의 **증상**이었을 뿐이고, 정본은 triageConfirmedAt다
   *  (행이 없는 0개 논문·건너뛰기 논문에서 둘이 갈렸다 — §4.C). */
  metaSource: MetaSource | null;
  metaConfirmedAt: Date | null;
  triageConfirmedAt: Date | null;
```

③ 함수 본문(:44-58)에서 `const paperHref …` 뒤·`if (input.paperStatus === "failed" …)` 앞에 단계 계산을 넣고, repair·분류 분기를 단계 기준으로 바꾼다:
```ts
export function getPaperNextAction(input: PaperNextActionInput): PaperNextAction {
  const paperHref = withFrom(`/papers/${input.paperId}`, input.from);
  const inboxHref = withFrom(`/inbox?paper=${encodeURIComponent(input.paperId)}`, input.from);
  // 여정 단계는 /inbox 큐·카드와 **같은 함수**에서 온다(규칙 이중 기술 금지 — 스펙 §3.1 말미).
  const stage = getJourneyStage({
    status: input.paperStatus,
    pdfPath: input.pdfPath,
    metaSource: input.metaSource,
    metaConfirmedAt: input.metaConfirmedAt,
    triageConfirmedAt: input.triageConfirmedAt,
    pendingSuggestionCount: input.pendingSuggestionCount,
  });

  if (stage === "repair") {
    return {
      kind: "repair",
      label: "처리 확인",
      href: paperHref,
      reason: "본문을 읽기 전에 PDF 또는 메타데이터 처리를 확인해야 합니다.",
    };
  }

  // 도착 확인(§4.B) — 목적지·kind는 분류와 같다(/inbox?paper=의 여정 카드 한 편 모드가 둘을 다 연다).
  if (stage === "confirm_meta") {
    return {
      kind: "triage",
      label: "서지 확인",
      href: inboxHref,
      reason: "제목 검색으로 붙은 서지 정보라 맞는 논문인지 한 번 확인해야 합니다.",
    };
  }

  if (stage === "classify") {
    return {
      kind: "triage",
      label: "분류하기",
      href: inboxHref,
      reason: "이 논문을 내 연구 분야에 배치하면 이후 탐색과 그래프가 더 정확해집니다.",
    };
  }
```
④ 읽기·회수 분기(:63-)는 **순서 그대로 유지**하되 제안 분기(:87-95)의 조건만 단계로 바꾼다. 여기 도달했다면 stage는 `suggest` 아니면 `done`이므로 `stage === "suggest"`와 `pendingSuggestionCount > 0`은 같은 술어다(수는 문구에 쓴다):
```ts
  // 미처리 제안은 결정이 남은 일이라 읽을거리(노트)보다 앞에 둔다. 여기까지 왔다면 stage는
  // suggest 아니면 done이다(repair·confirm_meta·classify는 위에서 이미 반환했다).
  if (stage === "suggest") {
    return {
      kind: "triage",
      label: "제안 확인",
      href: inboxHref,
      reason: `이 논문의 정리 노트에서 나온 연결 제안 ${input.pendingSuggestionCount}건이 결정을 기다립니다.`,
    };
  }
```
⑤ 하이라이트 분기(:78-85)와 note·explore 분기는 `withFrom(...)` 표현 그대로 둔다(제안 분기만 `inboxHref` 재사용으로 바뀐다).

- [ ] **Step 16: 호출부 갱신 — `src/app/papers/[id]/page.tsx`**

① :2 import에서 `sql` 제거(:85가 유일한 사용처였다): `import { and, asc, eq } from "drizzle-orm";`
② :5 import에서 `classifyInbox` 제거: `import { papers, paperAuthors, authors, ingestJobs, venues, paperNotes } from "@/db/schema";`
③ :78-88 `const pendingClassification = …` 블록(주석 없이 `.limit(1);`까지 — 11줄) **삭제** — 분류 단계의 정본이 `papers.triage_confirmed_at`으로 바뀌어 이 조회가 필요 없다.
④ :203-211 `nextActionBase`에서 `hasPendingClassification: pendingClassification.length > 0,` 한 줄을 지우고 그 자리에:
```ts
    // 여정 단계 입력(스펙 §3.1) — 미분류 인박스 행 조회를 대체한다(정본은 triage_confirmed_at).
    metaSource: paper.metaSource,
    metaConfirmedAt: paper.metaConfirmedAt,
    triageConfirmedAt: paper.triageConfirmedAt,
```

- [ ] **Step 17: 통과 확인(순수·렌더·tsc)**

```bash
npx vitest run tests/insights/paper-next-action.test.ts tests/home/paper-next-action-render.test.tsx --maxWorkers=4
npx tsc --noEmit -p .
```
기대: 두 파일 초록(순수 11 + 렌더 2), tsc 출력 없음. tsc가 `pendingClassification`·`sql`·`classifyInbox` 미사용을 말하면 Step 16의 ①~③ 중 빠진 것이 있다.

- [ ] **Step 18: 커밋 C**

커밋 메시지(`.superpowers/sdd/2026-09-19-inbox-journey/cm-T1-3.txt` — Write 도구, BOM 금지):
```
refactor: paper-next-action이 getJourneyStage를 소비 — hasPendingClassification 폐지·서지 확인 단계 추가

스펙 §3.1: 다음 행동과 /inbox 여정 큐가 같은 단계 함수를 쓴다(규칙 이중 기술 금지).
분류 판정의 정본을 "미분류 인박스 행 존재"에서 papers.triage_confirmed_at으로 옮겼다 —
행이 없는 0개 논문·건너뛰기 논문에서 둘이 갈렸다(§4.C). confirm_meta는 kind "triage"·목적지
/inbox?paper=를 분류와 공유하고 라벨만 "서지 확인"이다.
논문 페이지는 classify_inbox 조회 한 방을 지우고 papers 컬럼 3개를 그대로 넘긴다.
기존 핀 갱신: 두 테스트의 base가 여정 3필드를 갖도록(의도된 입력 계약 변경).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```
```bash
git add src/insights/paper-next-action.ts "src/app/papers/[id]/page.tsx" tests/insights/paper-next-action.test.ts tests/home/paper-next-action-render.test.tsx
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T1-3.txt   # 메시지 파일은 add 대상 아님
```

- [ ] **Step 19: 실패 테스트 — recordRun의 status 동기**

`tests/ops/job-runs.test.ts`의 `describe("recordRun", …)` 안, `it("객체 아닌 반환…")` 앞에 2건 추가:
```ts
  // §3.2·§8 — status는 ok boolean과 **동기**로만 움직인다. blocked(한도)·aborted(좌초 종결)는
  // recordRun이 아니라 러너가 쓰는 값이라 여기서는 절대 나오지 않아야 한다.
  it("성공 회차는 status 'ok'(ok=true와 동기)", async () => {
    const db = await createTestDb();
    await recordRun(db, "rebuild", async () => ({ auto: 1, pending: 0 }));
    const [row] = await db.select().from(jobRuns).where(eq(jobRuns.job, "rebuild"));
    expect(row.ok).toBe(true);
    expect(row.status).toBe("ok");
  });

  it("던진 회차는 status 'failed'(ok=false와 동기 — blocked는 한도 경로 전용)", async () => {
    const db = await createTestDb();
    await expect(recordRun(db, "s2", async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    const [row] = await db.select().from(jobRuns).where(eq(jobRuns.job, "s2"));
    expect(row.ok).toBe(false);
    expect(row.status).toBe("failed");
  });
```

- [ ] **Step 20: 실패 확인**

```bash
npx vitest run tests/ops/job-runs.test.ts --maxWorkers=4
```
기대: `expected 'ok' to be 'failed'` 1건 실패(성공 회차는 기본값 'ok' 덕에 우연히 통과한다 — 실패는 던진 회차 쪽). `Tests  1 failed`.

- [ ] **Step 21: 최소 구현 — `src/ops/job-runs.ts` recordRun**

머리 도크(`recordRun` 바로 위 한 줄 주석)에 한 줄 보강 + set 2곳:
```ts
/** 잡 실행을 감싸 이력을 남긴다 — fn의 반환을 그대로 통과시키므로 기존 호출부를 감싸기만 하면 된다.
 *  status는 ok boolean과 **동기**다(ok→'ok', throw→'failed'). blocked(한도 일시정지)·aborted(기동 시
 *  좌초 종결)는 여기가 아니라 러너가 직접 쓴다 — 여정 스펙 §8.3·§7.3. */
```
```ts
      .set({ ok: true, status: "ok", finishedAt: new Date(), summary: toSummary(out) })
```
```ts
      .set({ ok: false, status: "failed", finishedAt: new Date(), summary: { error: message } satisfies ErrorRunSummary })
```

- [ ] **Step 22: 통과 확인 + 커밋 D**

```bash
npx vitest run tests/ops/job-runs.test.ts --maxWorkers=4   # 기대: 전량 초록(기존 + 2)
```
커밋 메시지(`.superpowers/sdd/2026-09-19-inbox-journey/cm-T1-4.txt` — Write 도구, BOM 금지):
```
feat: recordRun이 job_runs.status를 ok boolean과 동기로 기록

스펙 §3.2·§8: 성공 'ok' · 예외 'failed'. blocked(한도 일시정지)·aborted(기동 시 좌초 종결)는
러너가 직접 쓰는 값이라 recordRun에서는 나오지 않는다 — 그 경계를 테스트가 못박는다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```
```bash
git add src/ops/job-runs.ts tests/ops/job-runs.test.ts
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T1-4.txt   # 메시지 파일은 add 대상 아님
```

- [ ] **Step 23: 전량 검문 — tsc + vitest 전량 + 잔여 확인**

```bash
npx tsc --noEmit -p .                              # 기대: 출력 없음(오류 0)
npx vitest run --maxWorkers=4 2>&1 | tail -8       # 기대: Test Files 전량 passed · Tests = N0 + 23
git status --short                                 # 기대: "?? .claude/" "?? output/" 둘뿐(작업 트리 깨끗)
grep -rn "hasPendingClassification" src tests       # 기대: 0건(구 술어 완전 제거)
grep -rn "pass_b_version" src drizzle/meta/0048_snapshot.json   # 기대: 0건
grep -n "SUGGEST_NEW_CAP" src/db/schema.ts         # 기대: 0건(R1 — types.ts 소유, T6이 만든다)
git status --short .superpowers/                   # 기대: 출력 없음(.gitignore:10이 .superpowers/를 무시 — 커밋 메시지 4개는 작업 트리를 더럽히지 않는다)
npm run db:generate                                # 기대: No schema changes, nothing to migrate
```
전량에서 새로 빨개진 파일이 있으면 **의도된 변경만** 갱신한다(대부분은 `papers` 전량 select를 `toEqual`로 물고 있던 핀 — 컬럼 4개가 늘었으니 `toMatchObject`로 좁히고 이유를 커밋 메시지에 적는다). 그런 수정이 생기면 커밋 E를 따로 만들고 메시지 본문에 "0048 컬럼 추가로 깨진 전량 핀 N건 — 형상만 갱신, 단언 의미 무변"을 적는다.

- [ ] **Step 24: 인수인계 기록(커밋 본문에만 — 파일 생성 금지)**

마지막 커밋 메시지 본문(또는 커밋 E)에 T2~T9가 바로 쓸 사실 4줄을 남긴다:
```
- 0048은 생성만 — 실DB 적용은 코디네이터(빈 DB라 백필 없음, §12).
- PGlite 테스트 DB는 createTestDb가 drizzle/*.sql 전량을 돌려 만든다(tests/helpers/db.ts:7-17) —
  0048 파일이 곧 테스트 DB 스키마다. 새 컬럼은 별도 헬퍼 손질 없이 전 테스트에 반영된다.
- TS 심볼 passBVersion은 유지(컬럼만 suggest_version) — T2~T6은 구 심볼 그대로, 개명은 T7.
- getJourneyStage는 클라 번들에 들어간다(paper-next-action.tsx 경유) — schema는 타입만 import할 것.
```


---

### Task 2: 메타 경로 기록 · override 재해소 · 흡수 이벤트 · meta-confirm/ack API (수집 경계·B)

스펙 §3.2(papers 4컬럼·paper_events)·§4.B(메타 확인 카드의 뒷면)·§10(API 표 3행: meta-confirm·retry override·events/ack)를 옮긴다. 이 태스크는 **여정의 두 번째 단계(confirm_meta)를 성립시키는 데이터 생산자**다 — T1이 만든 칸(`meta_source`·`meta_confirmed_at`·`paper_events.absorbed_duplicate`·`acknowledged_at`)에 실제로 값을 넣는 곳이 여기 하나뿐이고, T4 카드·T5 Home 알림은 여기서 쓴 값을 읽기만 한다. 화면(카드 UI)은 이 태스크에 없다.

> **구현자 제약(HEADER "구현자 제약" 재기재):** `claude -p`·codex 실행 금지(실측은 코디네이터) · 실DB 쓰기 금지·마이그레이션 적용 금지(생성은 T1) · dev 서버 재시작 금지 · 실 네트워크 금지 · `.claude/`·`storage/`·`output/`·`.superpowers/` 커밋 금지 · `git add` 경로 지정 · 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`(`git commit -F`, BOM 금지) · ARCHITECTURE.md는 Edit 단일 줄 치환만 · 전량 vitest는 `--maxWorkers=4` · 기존 테스트 핀 깨지면 의도된 변경만 갱신(이유를 커밋 메시지에).
>
> **완료 조건:** `npx tsc --noEmit -p .` 0 오류 · `npx vitest run --maxWorkers=4` 전량 초록(기준선 + 신규) · 커밋 6개(전부 `git commit -F` + 트레일러 · `git add`는 **파일 경로 열거**이고 `git add -u <디렉터리>`는 금지) · `src/ingest/steps.ts`·`src/ingest/requeue-review.ts`에 새 DB 컬럼 추가 0건(T1이 스키마를 닫았다) · 자리표시자 잔여 0.
>
> **커밋 메시지 파일:** 리포 기준 `.superpowers/sdd/2026-09-19-inbox-journey/cm-T2-<n>.txt`(커밋 A~F = 1~6). `.superpowers/`는 커밋 금지 경로이므로 **`git add`에 절대 넣지 않는다** — 메시지 파일은 작업 트리에 남겨 두고 커밋에는 담기지 않는다.

**Files:**
- Modify: `src/ingest/resolve.ts`(전면 — `resolveMetadataWithSource` 신설 + `resolveMetadata` 래퍼화) · `src/ingest/steps.ts`(:7 import · :24-36 `StepDeps.resolve` 시그니처 · :40-52 기본 deps · :97-156 metadata 스텝) · `src/ingest/requeue-review.ts`(전면 — `requeueMetadata` 신설 + `requeueNeedsReview` 래퍼화) · `src/corpus/dedupe.ts`(:1-2 import · 말미 `recordAbsorbedDuplicate` 추가) · `src/app/api/papers/[id]/retry/logic.ts`(:1-40 전면) · `src/app/api/papers/[id]/retry/route.ts`(:1-21 전면)
- Create: `src/app/api/papers/[id]/meta-confirm/logic.ts` · `src/app/api/papers/[id]/meta-confirm/route.ts` · `src/app/api/papers/[id]/events/ack/logic.ts` · `src/app/api/papers/[id]/events/ack/route.ts` · `tests/ingest/resolve-source.test.ts` · `tests/ingest/metadata-step-source.test.ts` · `tests/api/meta-confirm.test.ts` · `tests/api/events-ack.test.ts`
- Test(수정): `tests/ingest/requeue-review.test.ts`(:10 import · 말미 describe 추가) · `tests/api/retry-route.test.ts`(:12 import · 말미 describe 추가) · `tests/ingest/metadata-dedup.test.ts`(:32-38 `stepsResolving` 목 반환형) · `tests/ingest/queue.test.ts`(:310·:334·:341·:353 `resolve` 목 반환형) · `tests/ingest/cwc-step.test.ts`(:64-79 `resolve` 목 반환형)
- 무접촉(읽기만): `tests/ingest/resolve.test.ts` — `resolveMetadata` 래퍼 핀 6건은 **한 줄도 고치지 않는다**(래퍼가 기존 시그니처·동작을 그대로 지킨다는 증거).

**Interfaces:**
- Consumes (T1):
  - `src/db/schema.ts` — `papers.metaSource`(`text`, enum `META_SOURCES`) · `papers.metaConfirmedAt` · `papers.triageConfirmedAt` · `papers.whyNote` · `paperEvents.kind`에 `"absorbed_duplicate"` · `paperEvents.acknowledgedAt` · 상수 `META_SOURCES` · 타입 `MetaSource`.
  - **이 태스크는 위 심볼을 import만 한다 — 정의·마이그레이션 수정 금지.**
- Consumes (기존 코드):
  - `src/ingest/firstpage.ts` — `findArxivId(firstPageText)` · `guessTitle(firstPageText)`
  - `src/ingest/semantic-scholar.ts` — `s2ByArxivId` · `s2MatchByTitle` · 타입 `PaperMeta`
  - `src/corpus/dedupe.ts` — `mergePaperPair(db, winnerId, loserId)`
  - `src/ingest/retry.ts` — `retryPaper(db, paperId)`(retry logic 기존 분기)
  - `src/app/api/authors/[id]/author-identity.ts` — `isUuid`(재수출 관례: `src/app/api/institutions/institution-api.ts:19-22`가 같은 모듈에서 재수출한다 — 복사 금지)
  - `tests/helpers/db.ts` — `createTestDb` · `seedMinimalNote`
- Produces (HEADER 계약 그대로):
  ```ts
  // src/ingest/resolve.ts
  export type ResolvedMeta = { meta: PaperMeta; source: MetaSource };
  export async function resolveMetadataWithSource(
    firstPageText: string, deps?: Deps, arxivHint?: string | null, opts?: { override?: boolean },
  ): Promise<ResolvedMeta | null>;
  export async function resolveMetadata(firstPageText: string, deps?: Deps, arxivHint?: string | null): Promise<PaperMeta | null>;  // 래퍼(시그니처 불변)

  // src/ingest/requeue-review.ts
  export async function requeueMetadata(db: Db, paperId: string, arxivId: string | null, opts: { override: boolean }): Promise<boolean>;
  export async function requeueNeedsReview(db: Db, paperId: string, arxivId?: string): Promise<boolean>;  // 래퍼(override:false)

  // src/corpus/dedupe.ts
  export async function recordAbsorbedDuplicate(db: Db, survivorId: string, info: { uploadedAt: Date; via: "arxiv_id" | "s2_id" }): Promise<void>;

  // src/app/api/papers/[id]/retry/logic.ts
  export async function retryRouteLogic(db: Db, paperId: string, arxivId: string | undefined, opts?: { override?: boolean }): Promise<RetryResult>;

  // src/app/api/papers/[id]/meta-confirm/logic.ts
  export async function confirmPaperMeta(db: Db, paperId: string): Promise<MetaConfirmResult>;   // { ok: true } | 404 | 409
  export const META_ALREADY_CONFIRMED_ERROR: string;
  export const META_NOT_CONFIRMABLE_ERROR: string;

  // src/app/api/papers/[id]/events/ack/logic.ts
  export async function ackPaperEvent(db: Db, paperId: string, eventId: unknown): Promise<EventAckResult>;   // { ok: true } | 400 | 404
  ```
  - API: `POST /api/papers/[id]/meta-confirm` → `{ ok: true }` · `POST /api/papers/[id]/events/ack { eventId }` → `{ ok: true }` · `POST /api/papers/[id]/retry { arxivId?, override? }`.
- 소비자(다음 태스크가 읽을 것):
  - T4 `loadJourneyCardData`/`loadJourneyQueue` — `papers.metaSource === "title_match" ∧ metaConfirmedAt null`(confirm_meta 단계) · `paper_events` `kind='absorbed_duplicate' ∧ acknowledged_at null`(absorbedNotices). **`detail`은 `{ uploadedAt: <ISO 문자열>, via }`로 저장된다** — `JourneyQueue.absorbedNotices[].uploadedAt: Date`는 T4가 `new Date(detail.uploadedAt)`로 되살린다(jsonb에 Date 원형은 없다).
  - T4 카드 버튼 3개가 부르는 엔드포인트가 이 태스크의 셋이다.

---

#### 설계 결정 2건(구현 전에 읽을 것)

**결정 A — override 전달 경로 = `meta_source='manual' ∧ meta_confirmed_at IS NULL` 1회용 래치.**
`ingest_jobs`에는 payload 칸이 없다(`src/db/schema.ts` ingestJobs 블록 = id·paper_id·step·status·attempts·error·run_after·created_at). 새 컬럼은 금지(T1이 스키마를 닫았다). 그래서 **이미 있는 두 칸**으로 전달한다:

- `requeueMetadata(..., { override: true })`가 `meta_source='manual'` · `meta_confirmed_at=null` · `status='processing'` · `arxiv_id=<지정값>`을 한 번에 쓴다.
- metadata 스텝은 `paper.metaSource === "manual" && paper.metaConfirmedAt === null`을 "override 요청"으로 읽고 `deps.resolve(..., { override: true })`를 부른다.
- 성공하면 같은 UPDATE에서 `meta_confirmed_at = now()`를 쓴다 → 래치가 소진된다(다음 재시도는 평상 순서).

근거: 스펙 §4.B가 override 성공의 최종 상태를 `meta_source='manual'` **∧** `meta_confirmed_at=now()`로 못 박았고, §4.B 마지막 줄이 힌트 경로 = `manual`이라고 못 박았다. 즉 정상 여정에서 `manual`은 **언제나 확인 완료와 함께** 존재하므로 `manual ∧ 미확인`은 어떤 경로도 만들지 않는 빈 조합이다 — 충돌 없는 래치다. 부작용 점검:
- `getJourneyStage`(T1 §3.1)는 `confirm_meta`를 `metaSource='title_match' ∧ metaConfirmedAt null`로만 판정한다 → 래치 상태(`manual ∧ null`)는 어떤 카드도 띄우지 않는다. `status='processing'`이라 `classify`도 아니고 pdfPath가 있으니 `repair`도 아니다 → 재해소가 도는 동안 논문은 잠시 `done`(큐 밖)이고, 끝나면 `ready`가 되어 `classify`로 돌아온다. 기존 processing 논문과 같은 취급이라 무해.
- override 해소가 **실패**하면(`resolve`가 null) `status='needs_review'`가 되고 래치는 남는다 → 다음 재시도도 힌트 우선(사용자가 선언한 arXiv ID를 계속 존중). 단계는 `repair`(복구 카드)로 사람에게 돌아온다. 의도된 동작이다.
- `meta-confirm` API는 `metaSource !== 'title_match'`면 409라서 래치를 바깥에서 소진시킬 수 없다(아래 Step 9).

**결정 B — 파생 표 전량 교체 규약은 **이미 있다**(최소 보완 0건). 근거 줄 번호:**

| 파생 표 | 규약 | 근거(현재 파일) |
|---|---|---|
| `paper_authors` | metadata 스텝이 그 논문 행 **전량 삭제 후 재삽입** | `src/ingest/steps.ts:142-143`(주석 "전량 교체") · `:146` delete · `:147-152` 재삽입 |
| `paper_reception` | reception 스텝이 전량 교체 | `src/ingest/steps.ts:163`(주석 "재실행 안전: 전량 교체") · `:164` delete |
| `paper_references` | S2 성공 시 전량 교체, 0건이면 PDF 폴백으로 전량 교체, 둘 다 0이면 no-op | `src/ingest/steps.ts:176-179`(규약 주석) · `:182` · `:187` |
| venue | `applyS2Venue` 단일 관문 | `src/ingest/steps.ts:140-141` |
| `paper_tasks`/`paper_methods`(cwc 유래) | `source='cwc'` 행 전량 교체 | `src/ingest/harvest-cwc.ts:187-188` · `:254` · `:279` |
| edges | `rebuildEdgesForPaper`(멱등 재구축) | `src/ingest/steps.ts:217` |
| embeddings | `upsertEmbedding`(키 갱신) | `src/ingest/steps.ts:203` |

그리고 metadata 스텝의 **마지막 문장**이 `embed`·`cwc` 잡을 인큐하고(`src/ingest/steps.ts:153-155`) 그 사슬이 `embed → reception → references → graph`로 이어지므로(`:206`·`:170`·`:193`), `requeueMetadata`가 metadata 잡 **하나만** 다시 태워도 위 표가 전부 다시 돈다. 따라서 T2는 파생 표 코드를 건드리지 않는다.

- `paper_notes`는 ingest 스텝 어느 곳도 건드리지 않는다(`grep -rn "paperNotes" src/ingest/` → 0건) → override 재해소로도 노트는 남는다(§4.B "paper_notes는 sourceHash 동일이면 유지"). Step 3의 테스트가 이것을 핀으로 박는다.
- **알려진 구멍(보완하지 않음·메모만):** cwc 스텝은 `arxivId`가 없으면 조기 return한다(`src/ingest/steps.ts:224`) → 재해소 결과가 arXiv ID를 **잃는** 경우에만 구 cwc 파생 행이 남는다. override 경로는 정의상 사용자가 arXiv ID를 주는 경로(§4.B "[다른 논문] + arXiv ID")라 이 구멍은 발동하지 않는다. 커밋 B 본문에 한 줄로 기록하고 끝낸다.

---

- [ ] **Step 0: 기준선 실측**

```bash
git branch --show-current                  # 기대: 코디네이터가 만든 여정 브랜치. master면 중단·보고
git status --short                         # 타 세션 미커밋 파일 확인 — 어느 단계에서도 건드리지 않는다
npx tsc --noEmit -p .                      # 기대: 오류 0. 0이 아니면 T1 미완(paper-events.ts PaperEventKind 등) — 목록을 기록하고 코디네이터에 보고
npx vitest run --maxWorkers=4 2>&1 | tail -8   # 기대: "Tests  N0 passed" — N0을 기록
grep -n "metaSource\|metaConfirmedAt\|absorbed_duplicate\|acknowledgedAt\|META_SOURCES" src/db/schema.ts | head   # 기대: T1 산출물이 전부 보인다(안 보이면 T1 미완 — 중단)

mkdir -p .superpowers/sdd/2026-09-19-inbox-journey   # 커밋 메시지 파일 자리(cm-T2-1~6.txt). 커밋 금지 경로 — git add에 넣지 않는다
git check-ignore -q .superpowers && echo "ignored(정상)" || echo "무시 목록에 없음 — git add 경로 열거로만 커밋한다"
```

---

- [ ] **Step 1: 실패 테스트 — `resolveMetadataWithSource` 4경로 + override(순수)**

`tests/ingest/resolve-source.test.ts` 신설.

```ts
/**
 * 인박스 여정 §4.B — 메타 해소 **경로 기록**. resolveMetadataWithSource는 붙은 메타와 함께
 * "어느 경로로 붙었나"(arxiv_id | title_match | manual)를 돌려준다. 도착 확인 카드(T4 B)는
 * title_match일 때만 사람에게 묻고, arXiv ID 직행은 무음이다(§0 D3).
 * override는 사람이 "이 논문이 아니다 — 이 arXiv ID다"라고 말한 경로라 힌트를 **먼저** 시도한다.
 *
 * 기존 resolveMetadata(래퍼)의 순서 핀 6건은 tests/ingest/resolve.test.ts가 그대로 지킨다 —
 * 이 파일은 그 위에 "경로 이름"과 override만 얹는다.
 */
import { describe, it, expect, vi } from "vitest";
import { resolveMetadataWithSource } from "@/ingest/resolve";
import type { PaperMeta } from "@/ingest/semantic-scholar";

const META: PaperMeta = {
  s2Id: "abc",
  title: "Attention Is All You Need",
  abstract: null,
  venue: "NeurIPS",
  publicationDate: "2017-06-12",
  arxivId: "1706.03762",
  authors: [{ name: "Ashish Vaswani", affiliation: "Google Brain", authorId: null }],
  citationCount: null, influentialCitationCount: null, referenceCount: null,
  fieldsOfStudy: [], tldr: null, doi: null, openAccessPdfUrl: null, publicationVenue: null,
};

describe("resolveMetadataWithSource — 경로 4가지", () => {
  it("본문 arXiv ID로 붙으면 source 'arxiv_id'(확인 카드 없음)", async () => {
    const byId = vi.fn(async () => META);
    const byTitle = vi.fn();
    const r = await resolveMetadataWithSource("Title\narXiv:1706.03762v5", { byId, byTitle });
    expect(r).toEqual({ meta: META, source: "arxiv_id" });
    expect(byTitle).not.toHaveBeenCalled();
  });

  it("제목 매칭으로 붙으면 source 'title_match'(확인 카드 대상)", async () => {
    const byId = vi.fn(async () => null);
    const byTitle = vi.fn(async () => META);
    const r = await resolveMetadataWithSource("Attention Is All You Need\nVaswani et al.", { byId, byTitle });
    expect(r).toEqual({ meta: META, source: "title_match" });
    expect(byTitle).toHaveBeenCalledWith("Attention Is All You Need");
  });

  it("본문·제목 실패 후 힌트로 붙으면 source 'manual'(사람이 준 ID)", async () => {
    const byId = vi.fn(async (id: string) => (id === "2401.00001" ? META : null));
    const byTitle = vi.fn(async () => null);
    const r = await resolveMetadataWithSource("gibberish", { byId, byTitle }, "2401.00001");
    expect(r).toEqual({ meta: META, source: "manual" });
  });

  it("셋 다 실패하면 null(needs_review 대상)", async () => {
    const byId = vi.fn(async () => null);
    const byTitle = vi.fn(async () => null);
    expect(await resolveMetadataWithSource("gibberish", { byId, byTitle })).toBeNull();
  });
});

describe("resolveMetadataWithSource — override(§4.B [다른 논문])", () => {
  it("override ∧ 힌트면 본문 ID보다 힌트를 먼저 시도하고 source 'manual'", async () => {
    const byId = vi.fn(async (id: string) => (id === "2401.00001" ? META : null));
    const byTitle = vi.fn();
    const r = await resolveMetadataWithSource(
      "Wrong Paper\narXiv:1706.03762", { byId, byTitle }, "2401.00001", { override: true },
    );
    expect(r).toEqual({ meta: META, source: "manual" });
    expect(byId).toHaveBeenNthCalledWith(1, "2401.00001"); // 본문 ID(1706.03762)보다 먼저
    expect(byTitle).not.toHaveBeenCalled();
  });

  it("override여도 힌트가 없으면 평상 순서(본문 ID 우선)", async () => {
    const byId = vi.fn(async () => META);
    const byTitle = vi.fn();
    const r = await resolveMetadataWithSource("arXiv:1706.03762", { byId, byTitle }, null, { override: true });
    expect(r).toEqual({ meta: META, source: "arxiv_id" });
    expect(byId).toHaveBeenCalledWith("1706.03762");
  });

  it("override 힌트가 실패하면 평상 순서로 내려가되 힌트를 두 번 부르지 않는다", async () => {
    const byId = vi.fn(async (id: string) => (id === "1706.03762" ? META : null));
    const byTitle = vi.fn(async () => null);
    const r = await resolveMetadataWithSource(
      "Title\narXiv:1706.03762", { byId, byTitle }, "9999.99999", { override: true },
    );
    expect(r).toEqual({ meta: META, source: "arxiv_id" });
    expect(byId.mock.calls.filter((c) => c[0] === "9999.99999")).toHaveLength(1);
  });

  it("override 없이는 힌트가 마지막(기존 계약 불변)", async () => {
    const byId = vi.fn(async (id: string) => (id === "1706.03762" ? META : null));
    const byTitle = vi.fn(async () => null);
    const r = await resolveMetadataWithSource("Title\narXiv:1706.03762", { byId, byTitle }, "2401.00001");
    expect(r?.source).toBe("arxiv_id");
    expect(byId).not.toHaveBeenCalledWith("2401.00001");
  });
});
```

```bash
npx vitest run tests/ingest/resolve-source.test.ts --maxWorkers=4
# 기대: 실패 — "resolveMetadataWithSource is not a function" / import 해결 실패(8건 전부 빨강)
```

---

- [ ] **Step 2: 구현 — `src/ingest/resolve.ts`(경로 기록 + override 우선)** · 통과 · 커밋 A

`src/ingest/resolve.ts` 전면 교체.

```ts
import { findArxivId, guessTitle } from "./firstpage";
import { s2ByArxivId, s2MatchByTitle, type PaperMeta } from "./semantic-scholar";
import type { MetaSource } from "@/db/schema";

type Deps = {
  byId: (arxivId: string) => Promise<PaperMeta | null>;
  byTitle: (title: string) => Promise<PaperMeta | null>;
};

const defaultDeps: Deps = { byId: s2ByArxivId, byTitle: s2MatchByTitle };

/** 붙은 메타 + **어느 경로로 붙었나**(인박스 여정 §3.2 papers.meta_source).
 *  arxiv_id = 본문에서 뽑은 arXiv ID 직행(무음) / title_match = 제목 검색 첫 결과(사람 확인 대상) /
 *  manual = 사람이 지정한 arXiv ID(확인 불필요 — 사람이 곧 출처다). */
export type ResolvedMeta = { meta: PaperMeta; source: MetaSource };

/**
 * @param arxivHint 사용자가 수동 지정한 arxivId. 기본 순서에서는 **마지막 폴백**(E-4 needs_review 재개).
 * @param opts.override 여정 §4.B "[다른 논문]" 경로 — 힌트를 **먼저** 시도한다. 제목 검색이 엉뚱한
 *   논문을 물어 온 상태에서 사람이 정답 ID를 준 상황이라, 본문 추출을 다시 믿으면 같은 오매칭으로
 *   되돌아간다. 힌트가 실패하면 평상 순서로 내려가되 **힌트를 두 번 부르지 않는다**(S2 레이트리밋).
 */
export async function resolveMetadataWithSource(
  firstPageText: string,
  deps: Deps = defaultDeps,
  arxivHint?: string | null,
  opts?: { override?: boolean },
): Promise<ResolvedMeta | null> {
  const hint = arxivHint?.trim() ? arxivHint.trim() : null;
  const hintFirst = Boolean(opts?.override) && hint !== null;

  if (hintFirst && hint) {
    const meta = await deps.byId(hint);
    if (meta) return { meta, source: "manual" };
  }

  const arxivId = findArxivId(firstPageText);
  if (arxivId) {
    const meta = await deps.byId(arxivId);
    if (meta) return { meta, source: "arxiv_id" };
  }

  const title = guessTitle(firstPageText);
  if (title) {
    const meta = await deps.byTitle(title);
    if (meta) return { meta, source: "title_match" };
  }

  // 폴백: 사용자가 수동 지정한 arxivId(본문 추출 실패 시 재개 경로). hintFirst면 위에서 이미 썼다.
  if (hint && !hintFirst) {
    const meta = await deps.byId(hint);
    if (meta) return { meta, source: "manual" };
  }

  return null;
}

/** 경로가 필요 없는 호출부를 위한 래퍼 — 시그니처·동작 불변(tests/ingest/resolve.test.ts 핀 6건). */
export async function resolveMetadata(
  firstPageText: string,
  deps: Deps = defaultDeps,
  arxivHint?: string | null,
): Promise<PaperMeta | null> {
  return (await resolveMetadataWithSource(firstPageText, deps, arxivHint))?.meta ?? null;
}
```

```bash
npx vitest run tests/ingest/resolve-source.test.ts tests/ingest/resolve.test.ts --maxWorkers=4
# 기대: 초록 — 신규 8건 + 기존 6건(래퍼 핀이 한 줄도 안 바뀌고 통과하는 것이 래퍼 계약의 증거)
npx tsc --noEmit -p .   # 기대: steps.ts는 아직 resolveMetadata(래퍼)를 쓰므로 오류 0
```

커밋 A:

```bash
git add src/ingest/resolve.ts tests/ingest/resolve-source.test.ts
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T2-1.txt <<'EOF'
feat: 메타 해소 경로 기록 — resolveMetadataWithSource(arxiv_id/title_match/manual)·override 힌트 우선

인박스 여정 §4.B. 붙은 메타와 함께 어느 경로로 붙었는지를 돌려준다(papers.meta_source 생산자의 순수 부분).
- arxiv_id: 본문 arXiv ID 직행(도착 확인 카드 없음 — D3)
- title_match: 제목 검색 첫 결과(확인 카드 대상)
- manual: 사람이 지정한 arXiv ID
opts.override면 힌트를 먼저 시도한다("[다른 논문]" 경로 — 본문을 다시 믿으면 같은 오매칭으로 돌아간다).
힌트 실패 시 평상 순서로 내려가되 같은 ID를 두 번 조회하지 않는다(S2 레이트리밋).
resolveMetadata는 래퍼로 남아 기존 핀 6건(tests/ingest/resolve.test.ts)을 한 줄도 고치지 않았다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T2-1.txt
```

---

- [ ] **Step 3: 실패 테스트 — metadata 스텝의 경로 기록 · 흡수 이벤트 · override 래치(PGlite)**

`tests/ingest/metadata-step-source.test.ts` 신설. deps 주입은 기존 스텝 테스트와 같은 방식(`makeSteps({...전량 목})` — `tests/ingest/metadata-dedup.test.ts:32-38` 관례).

```ts
/**
 * 인박스 여정 §4.B — metadata 스텝이 **경로를 기록**하고, 중복 흡수 때 알림 한 줄을 남기고,
 * override 래치를 읽어 재해소한다(PGlite).
 *
 * override 래치(플랜 결정 A): ingest_jobs에 payload 칸이 없고 새 컬럼도 금지라, 요청은
 * `meta_source='manual' ∧ meta_confirmed_at IS NULL`이라는 **빈 조합**으로 전달된다.
 * 여기서는 그 조합을 직접 심어 스텝 쪽 계약만 검사한다(래치를 세우는 쪽은 requeue-review.test.ts).
 */
import { describe, it, expect, vi } from "vitest";
import os from "node:os";
import { eq } from "drizzle-orm";
import { createTestDb, seedMinimalNote } from "../helpers/db";
import { papers, paperAuthors, paperEvents, paperNotes } from "@/db/schema";
import { makeSteps } from "@/ingest/steps";
import type { ResolvedMeta } from "@/ingest/resolve";
import type { PaperMeta } from "@/ingest/semantic-scholar";
import type { MetaSource } from "@/db/schema";

const META: PaperMeta = {
  s2Id: "s2-tr", title: "Attention Is All You Need", abstract: "a", venue: "NeurIPS",
  publicationDate: "2017-06-12", arxivId: "1706.03762",
  authors: [{ name: "Ashish Vaswani", affiliation: "Google Brain", authorId: null }],
  citationCount: null, influentialCitationCount: null, referenceCount: null,
  fieldsOfStudy: [], tldr: null, doi: null, openAccessPdfUrl: null, publicationVenue: null,
};

type ResolveMock = (firstPage: string, arxivHint?: string | null, opts?: { override?: boolean }) => Promise<ResolvedMeta | null>;

function stepsWith(resolve: ResolveMock) {
  return makeSteps({
    extractPdf: vi.fn(), citations: vi.fn(), references: vi.fn(), embed: vi.fn(),
    fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(), storageDir: os.tmpdir(),
    resolve: vi.fn(resolve),
  });
}

function resolving(meta: PaperMeta | null, source: MetaSource = "arxiv_id") {
  return stepsWith(async () => (meta ? { meta, source } : null));
}

describe("metadata 스텝 — meta_source 3경로 기록(§4.B)", () => {
  it("arxiv_id 경로: meta_source='arxiv_id'·meta_confirmed_at null(확인 카드 없음)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ firstPage: "x", pdfPath: "/x.pdf" }).returning();
    await resolving(META, "arxiv_id").metadata(db, p.id);
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.status).toBe("ready");
    expect(after.metaSource).toBe("arxiv_id");
    expect(after.metaConfirmedAt).toBeNull();
  });

  it("title_match 경로: meta_source='title_match'·미확인(확인 카드 대상)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ firstPage: "x", pdfPath: "/x.pdf" }).returning();
    await resolving(META, "title_match").metadata(db, p.id);
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.metaSource).toBe("title_match");
    expect(after.metaConfirmedAt).toBeNull();
  });

  it("manual 경로: meta_source='manual'이면 meta_confirmed_at도 같이 채운다(사람이 곧 출처)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ firstPage: "x", pdfPath: "/x.pdf" }).returning();
    await resolving(META, "manual").metadata(db, p.id);
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.metaSource).toBe("manual");
    expect(after.metaConfirmedAt).not.toBeNull();
  });

  it("해소 실패(needs_review)면 meta_source를 쓰지 않는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ firstPage: "x", pdfPath: "/x.pdf" }).returning();
    await resolving(null).metadata(db, p.id);
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.status).toBe("needs_review");
    expect(after.metaSource).toBeNull();
  });
});

describe("metadata 스텝 — 중복 흡수 알림(§3.2 absorbed_duplicate)", () => {
  it("arxivId 일치로 흡수하면 승자에 알림 한 줄(via 'arxiv_id'·패자 도착 시각·미확인)", async () => {
    const db = await createTestDb();
    const [existing] = await db
      .insert(papers)
      .values({ title: "Transformer(코퍼스)", arxivId: "1706.03762", status: "ready" })
      .returning();
    const [uploaded] = await db.insert(papers).values({ firstPage: "x" }).returning();

    await resolving(META, "arxiv_id").metadata(db, uploaded.id);

    expect(await db.select().from(papers).where(eq(papers.id, uploaded.id))).toHaveLength(0); // 흡수됨
    const events = await db.select().from(paperEvents);
    expect(events).toHaveLength(1);
    expect(events[0].kind).toBe("absorbed_duplicate");
    expect(events[0].paperId).toBe(existing.id); // 알림은 살아남은 쪽에
    expect(events[0].acknowledgedAt).toBeNull(); // Home "정리" 블록이 집는 조건
    const detail = events[0].detail as { uploadedAt: string; via: string };
    expect(detail.via).toBe("arxiv_id");
    expect(new Date(detail.uploadedAt).getTime()).toBe(uploaded.createdAt.getTime());
  });

  it("s2Id만 일치(비-arXiv)로 흡수하면 via 's2_id'", async () => {
    const db = await createTestDb();
    const metaNoArxiv: PaperMeta = { ...META, arxivId: null, s2Id: "S1" };
    await db.insert(papers).values({ title: "S2-only(코퍼스)", s2Id: "S1", status: "ready" });
    const [uploaded] = await db.insert(papers).values({ firstPage: "x" }).returning();

    await resolving(metaNoArxiv, "title_match").metadata(db, uploaded.id);

    const [ev] = await db.select().from(paperEvents);
    expect((ev.detail as { via: string }).via).toBe("s2_id");
  });

  it("중복이 아니면 알림을 만들지 않는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ firstPage: "x" }).returning();
    await resolving(META, "arxiv_id").metadata(db, p.id);
    expect(await db.select().from(paperEvents)).toHaveLength(0);
  });
});

describe("metadata 스텝 — override 래치(결정 A)", () => {
  it("meta_source='manual' ∧ 미확인이면 resolve를 override:true로 부르고, 끝나면 래치가 소진된다", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({
        firstPage: "Wrong Paper\narXiv:1706.03762", pdfPath: "/x.pdf", status: "processing",
        arxivId: "2401.00001", metaSource: "manual", metaConfirmedAt: null,
      })
      .returning();

    const calls: Array<{ hint: string | null | undefined; opts: { override?: boolean } | undefined }> = [];
    const steps = stepsWith(async (_fp, hint, opts) => {
      calls.push({ hint, opts });
      return { meta: { ...META, arxivId: "2401.00001", s2Id: "s2-other", title: "정답 논문" }, source: "manual" };
    });
    await steps.metadata(db, p.id);

    expect(calls).toHaveLength(1);
    expect(calls[0].hint).toBe("2401.00001");
    expect(calls[0].opts?.override).toBe(true);

    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.title).toBe("정답 논문");
    expect(after.status).toBe("ready");
    expect(after.metaSource).toBe("manual");
    expect(after.metaConfirmedAt).not.toBeNull(); // 래치 소진 — 다음 재시도는 평상 순서
  });

  it("확인 끝난 manual 논문은 override 요청이 아니다(래치는 1회용)", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({
        firstPage: "x", pdfPath: "/x.pdf", arxivId: "2401.00001",
        metaSource: "manual", metaConfirmedAt: new Date(),
      })
      .returning();
    const calls: Array<{ override?: boolean }> = [];
    const steps = stepsWith(async (_fp, _hint, opts) => {
      calls.push(opts ?? {});
      return { meta: META, source: "arxiv_id" };
    });
    await steps.metadata(db, p.id);
    expect(calls[0].override).toBeFalsy();
  });

  it("override 재해소가 paper_notes를 지우지 않는다(§4.B — sourceHash 동일이면 유지)", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ firstPage: "x", pdfPath: "/x.pdf", arxivId: "2401.00001", metaSource: "manual", metaConfirmedAt: null })
      .returning();
    await seedMinimalNote(db, p.id);

    await resolving(META, "manual").metadata(db, p.id);

    const notes = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(notes).toHaveLength(1);
    expect(notes[0].sourceHash).toBe(`h-${p.id}`);
  });

  it("재해소는 파생 표를 전량 교체한다 — 이전 저자가 남지 않는다(steps.ts:146 규약)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ firstPage: "x", pdfPath: "/x.pdf" }).returning();
    await resolving(META, "title_match").metadata(db, p.id);

    const other: PaperMeta = {
      ...META, s2Id: "s2-other", title: "정답 논문", arxivId: "2401.00001",
      authors: [{ name: "Other Author", affiliation: null, authorId: null }],
    };
    await resolving(other, "manual").metadata(db, p.id);

    const rows = await db
      .select({ affiliation: paperAuthors.affiliation })
      .from(paperAuthors)
      .where(eq(paperAuthors.paperId, p.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].affiliation).toBeNull(); // 구 "Google Brain" 행이 남지 않았다
  });
});
```

```bash
npx vitest run tests/ingest/metadata-step-source.test.ts --maxWorkers=4
# 기대: 실패 — meta_source 미기록(null)·paper_events 0행·resolve 목의 반환형 불일치(tsc는 아직 안 봄)
```

---

- [ ] **Step 4: 구현 — `recordAbsorbedDuplicate` + metadata 스텝 경로 기록·래치 읽기** · 통과 · 커밋 B

**① `src/corpus/dedupe.ts`** — import 2줄 수정 + 파일 말미에 함수 추가.

```ts
// :1-2 를 아래로 교체(paperEvents 추가)
import { eq, and, isNotNull, inArray, or } from "drizzle-orm";
import { papers, highlights, wikiPages, wikiLinks, activityLog, edges, paperEvents } from "@/db/schema";
```

```ts
// 파일 말미(dedupeByArxivId 아래)에 추가
/**
 * 중복 흡수 알림(인박스 여정 §3.2·§6.3) — 새로 올라온 논문이 이미 있는 논문으로 **조용히** 접힐 때
 * 살아남은 쪽에 한 줄을 남긴다. 사용자는 "올렸는데 아무 일도 안 일어났다"를 겪지 않고, Home "정리"
 * 블록이 acknowledged_at null인 행만 보여 준다([닫기] = POST /api/papers/[id]/events/ack).
 *
 * 반드시 mergePaperPair **직전에** 부른다: 병합 뒤에는 패자 행이 사라져 uploadedAt을 읽을 수 없다.
 * 방출 실패가 병합을 막으면 안 되므로 절대 throw하지 않는다(emitPaperEvent 관례 —
 * src/events/paper-events.ts:25-36. 무음도 금지 — 한 줄은 남긴다).
 * detail의 uploadedAt은 **ISO 문자열**이다(jsonb에 Date 원형은 없다 — 읽는 쪽이 new Date로 되살린다).
 */
export async function recordAbsorbedDuplicate(
  db: Db,
  survivorId: string,
  info: { uploadedAt: Date; via: "arxiv_id" | "s2_id" },
): Promise<void> {
  try {
    const [survivor] = await db
      .select({ title: papers.title })
      .from(papers)
      .where(eq(papers.id, survivorId));
    if (!survivor) return;
    await db.insert(paperEvents).values({
      paperId: survivorId,
      kind: "absorbed_duplicate",
      // paper_events.title은 not null이고 화면이 그대로 출력하는 완성문이다(schema.ts paperEvents 주석).
      title: `이미 있는 논문이라 흡수했습니다 — ${survivor.title ?? "제목 미상"}`,
      detail: { uploadedAt: info.uploadedAt.toISOString(), via: info.via },
    });
  } catch (e) {
    console.warn(`[dedupe] 흡수 알림 방출 실패: ${String(e).slice(0, 120)}`);
  }
}
```

**② `src/ingest/steps.ts`**

- `:7` import 교체: `import { resolveMetadataWithSource, type ResolvedMeta } from "./resolve";`
- `:12` import 교체: `import { mergePaperPair, recordAbsorbedDuplicate } from "@/corpus/dedupe";`
- `:26` `StepDeps.resolve` 교체:

```ts
  /** 인박스 여정 §4.B — 메타와 함께 **경로**(arxiv_id|title_match|manual)를 돌려준다.
   *  opts.override는 "[다른 논문]" 재해소(사람이 준 arXiv ID 우선). */
  resolve: (
    firstPage: string,
    arxivHint?: string | null,
    opts?: { override?: boolean },
  ) => Promise<ResolvedMeta | null>;
```

- `:43-44` 기본 deps 교체:

```ts
    // arxivHint·opts를 3·4번째 인자 위치로 넘기려면 래핑(resolveMetadataWithSource의 2번째는 deps).
    resolve: (firstPage: string, arxivHint?: string | null, opts?: { override?: boolean }) =>
      resolveMetadataWithSource(firstPage, undefined, arxivHint, opts),
```

- `:97-117` metadata 스텝 머리 교체:

```ts
    async metadata(db: Db, paperId: string) {
      const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
      if (!paper) throw new Error(`paper ${paperId} not found`);
      // override 래치(여정 §4.B): requeueMetadata(override:true)가 meta_source='manual' ∧
      // meta_confirmed_at=null로 세워 둔 요청이다. ingest_jobs에 payload 칸이 없고 새 컬럼도 금지라
      // 이미 있는 두 칸으로 전달한다 — 정상 여정에서 'manual'은 언제나 확인 완료와 함께 오므로
      // ('manual' 성공 시 아래에서 둘을 같이 쓴다) "manual ∧ 미확인"은 빈 조합 = 충돌 없는 1회용 래치다.
      const override = paper.metaSource === "manual" && paper.metaConfirmedAt === null;
      // arxivId 힌트: needs_review 재개 시 사용자가 수동 지정한 arxivId(본문 추출 실패 폴백).
      const resolved = await deps.resolve(
        paper.firstPage ?? "",
        paper.arxivId,
        override ? { override: true } : undefined,
      );
      if (!resolved) {
        await db.update(papers).set({ status: "needs_review" }).where(eq(papers.id, paperId));
        return;
      }
      const { meta, source } = resolved;
      // 중복 승격 병합 (§2.6): arxivId ∨ s2Id 일치 — 비-arXiv 논문(S2만 아는 경우) 방어 추가.
      // 새 행(지금 처리 중)을 기존 행으로 흡수하고 파이프라인을 여기서 끝낸다.
      // (기존 행은 이미 완주한 논문 — 후속 스텝 불필요.
      //  이 잡 행은 papers cascade로 함께 사라지고, runNextJob의 done 업데이트는 0행 no-op이라 무해.)
      const dupWhere = meta.arxivId
        ? and(ne(papers.id, paperId), or(eq(papers.arxivId, meta.arxivId), eq(papers.s2Id, meta.s2Id)))
        : and(ne(papers.id, paperId), eq(papers.s2Id, meta.s2Id));
      const [dup] = await db.select({ id: papers.id }).from(papers).where(dupWhere);
      if (dup) {
        // 흡수는 무음이 아니다(§0 D3 — 알림 한 줄). 반드시 병합 **전**: 뒤에 부르면 패자가 이미 없다.
        await recordAbsorbedDuplicate(db, dup.id, {
          uploadedAt: paper.createdAt,
          via: meta.arxivId ? "arxiv_id" : "s2_id",
        });
        await mergePaperPair(db, dup.id, paperId);
        return;
      }
```

- `:118-139` 본 UPDATE의 `.set({ ... })`에 두 줄 추가(`s2FetchedAt: new Date(),` **앞**):

```ts
          // 여정 §3.2 — 어느 경로로 붙었나. T4 도착 확인 카드는 'title_match'일 때만 사람에게 묻는다.
          metaSource: source,
          // 사람이 지정한 메타(override 재해소)는 확인 절차가 이미 끝난 것이다(§4.B) — 카드를 다시
          // 띄우지 않고, 동시에 override 래치를 소진시킨다.
          ...(source === "manual" ? { metaConfirmedAt: new Date() } : {}),
```

**③ 기존 스텝 테스트의 resolve 목 갱신(반환형 변경분만 — 의도된 갱신)**

- `tests/ingest/metadata-dedup.test.ts:32-38`:

```ts
function stepsResolving(meta: PaperMeta | null) {
  return makeSteps({
    extractPdf: vi.fn(), citations: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(), references: vi.fn(),
    // 여정 T2: deps.resolve는 { meta, source }를 돌려준다(경로 기록). 이 파일의 관심사는 병합·계량이라
    // source는 고정값으로 둔다 — 경로별 기록 핀은 tests/ingest/metadata-step-source.test.ts.
    resolve: vi.fn(async () => (meta ? { meta, source: "arxiv_id" as const } : null)),
    storageDir: os.tmpdir(),
  });
}
```

- `tests/ingest/queue.test.ts` :310·:334·:341·:353 — 네 곳의 `resolve: vi.fn(async () => META)`를
  `resolve: vi.fn(async () => ({ meta: META, source: "arxiv_id" as const }))`로. (`async () => null` 세 곳은 그대로.)
- `tests/ingest/cwc-step.test.ts:64-79` — `resolve: vi.fn(async () => ({ s2Id: …, publicationVenue: null }))`를 아래로:

```ts
      resolve: vi.fn(async () => ({
        source: "arxiv_id" as const,
        meta: {
          s2Id: "s2-tr",
          title: "Attention Is All You Need",
          abstract: "a",
          venue: "NeurIPS",
          publicationDate: "2017-06-12",
          arxivId: "1706.03762",
          authors: [],
          citationCount: null,
          influentialCitationCount: null,
          referenceCount: null,
          fieldsOfStudy: [],
          tldr: null,
          doi: null,
          openAccessPdfUrl: null,
          publicationVenue: null,
        },
      })),
```

```bash
npx vitest run tests/ingest tests/corpus --maxWorkers=4
# 기대: 초록 — metadata-step-source 11건 신규 + metadata-dedup·queue·cwc-step·resolve·requeue-review 기존 전부
npx tsc --noEmit -p .   # 기대: 오류 0
```

커밋 B:

```bash
git add src/ingest/steps.ts src/corpus/dedupe.ts tests/ingest/metadata-step-source.test.ts \
        tests/ingest/metadata-dedup.test.ts tests/ingest/queue.test.ts tests/ingest/cwc-step.test.ts
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T2-2.txt <<'EOF'
feat: metadata 스텝이 meta_source를 기록하고 중복 흡수에 알림을 남긴다 — override 래치

인박스 여정 §3.2·§4.B.
- deps.resolve가 { meta, source }를 돌려주고 스텝이 papers.meta_source를 쓴다.
  source='manual'(사람이 준 arXiv ID)이면 meta_confirmed_at도 같이 채운다 — 확인 카드를 띄울 이유가 없다.
- 중복 흡수 직전에 recordAbsorbedDuplicate(승자, { uploadedAt: 패자 도착 시각, via })로 paper_events
  absorbed_duplicate 한 줄. 병합 뒤에는 패자가 없어 uploadedAt을 못 읽으므로 반드시 병합 전이다.
  방출은 best-effort(throw 금지) — 알림 유실이 병합 실패보다 낫다.
- override 전달 경로: ingest_jobs에 payload 칸이 없고 새 컬럼은 금지(T1이 스키마를 닫았다)라
  `meta_source='manual' ∧ meta_confirmed_at IS NULL`이라는 빈 조합을 1회용 래치로 쓴다.
  정상 여정에서 manual은 언제나 확인 완료와 함께 오므로 충돌하지 않고, 성공 시 확인 시각을 쓰며 소진된다.
- 파생 표 전량 교체 규약은 기존에 이미 있다(steps.ts:146 paper_authors · :164 reception ·
  :182/:187 references · harvest-cwc.ts:187-188/:254/:279 cwc) — 보완 0건.
  알려진 구멍: cwc 스텝은 arxivId 없으면 조기 return(steps.ts:224)이라 재해소로 arXiv ID를 "잃는"
  경우에만 구 cwc 파생 행이 남는다. override 경로는 정의상 arXiv ID를 주는 경로라 발동하지 않는다.

기존 테스트 갱신 사유: deps.resolve 반환형이 PaperMeta → { meta, source }로 바뀌었다(목 3파일 6곳).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T2-2.txt
```

---

- [ ] **Step 5: 실패 테스트 — `requeueMetadata` override 모드**

`tests/ingest/requeue-review.test.ts` — `:10` import를 `import { requeueMetadata, requeueNeedsReview } from "@/ingest/requeue-review";`로 바꾸고, 파일 말미에 describe 추가(기존 6건은 래퍼 핀으로 **그대로 둔다**).

```ts
describe("requeueMetadata — override 모드(§4.B [다른 논문])", () => {
  it("ready 논문도 재큐잉한다 — arxivId 저장·status processing 복원·래치 설정", async () => {
    const db = await createTestDb();
    const [paper] = await db
      .insert(papers)
      .values({
        status: "ready", pdfPath: "/x.pdf", title: "엉뚱한 논문",
        arxivId: null, metaSource: "title_match", metaConfirmedAt: null,
      })
      .returning();
    // ready 논문은 metadata 잡이 done으로 남아 있다(체인 완주).
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "metadata", status: "done" });

    const ok = await requeueMetadata(db, paper.id, "2401.00001", { override: true });
    expect(ok).toBe(true);

    const [p] = await db.select().from(papers).where(eq(papers.id, paper.id));
    expect(p.arxivId).toBe("2401.00001");
    expect(p.status).toBe("processing");
    expect(p.metaSource).toBe("manual");       // 래치 ①
    expect(p.metaConfirmedAt).toBeNull();      // 래치 ②

    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, paper.id));
    expect(jobs.filter((j) => j.step === "metadata" && j.status === "pending")).toHaveLength(1);
  });

  it("확인 끝난 논문을 override하면 확인 시각이 지워진다(다시 사람 손을 탄 메타)", async () => {
    const db = await createTestDb();
    const [paper] = await db
      .insert(papers)
      .values({ status: "ready", metaSource: "title_match", metaConfirmedAt: new Date() })
      .returning();
    await requeueMetadata(db, paper.id, "2401.00002", { override: true });
    const [p] = await db.select().from(papers).where(eq(papers.id, paper.id));
    expect(p.metaConfirmedAt).toBeNull();
    expect(p.metaSource).toBe("manual");
  });

  it("override:false는 meta_source를 건드리지 않는다(needs_review 재개 경로 불변)", async () => {
    const db = await createTestDb();
    const [paper] = await db
      .insert(papers)
      .values({ status: "needs_review", metaSource: "title_match", metaConfirmedAt: null })
      .returning();
    await requeueMetadata(db, paper.id, "2401.00003", { override: false });
    const [p] = await db.select().from(papers).where(eq(papers.id, paper.id));
    expect(p.metaSource).toBe("title_match");
  });

  it("requeueNeedsReview는 override:false 래퍼다(같은 잡 처리)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "needs_review" }).returning();
    expect(await requeueNeedsReview(db, paper.id, "2401.00004")).toBe(true);
    const [p] = await db.select().from(papers).where(eq(papers.id, paper.id));
    expect(p.metaSource).toBeNull();
    expect(p.arxivId).toBe("2401.00004");
  });

  it("존재하지 않는 paperId면 false(override여도)", async () => {
    const db = await createTestDb();
    expect(
      await requeueMetadata(db, "00000000-0000-0000-0000-000000000000", "2401.0", { override: true }),
    ).toBe(false);
  });
});
```

```bash
npx vitest run tests/ingest/requeue-review.test.ts --maxWorkers=4
# 기대: 실패 — requeueMetadata가 없다(import 해결 실패로 파일 전체 빨강)
```

---

- [ ] **Step 6: 구현 — `src/ingest/requeue-review.ts`(`requeueMetadata` + 래퍼)** · 통과 · 커밋 C

`src/ingest/requeue-review.ts` 전면 교체(기존 잡 처리 3분기는 **한 줄도 바꾸지 않는다** — 그대로 옮긴다).

```ts
import { and, eq, inArray } from "drizzle-orm";
import { ingestJobs, papers } from "@/db/schema";
import type { Db } from "@/db/client";

/**
 * metadata 잡 재큐잉 — 두 얼굴을 한 함수로.
 *
 * ① 평상(override:false) = 기존 E-4 재개 경로. metadata 해소 실패(needs_review)는 firstPage에서
 *    arxivId도 못 찾고 제목 매칭도 실패한 상태다. 사용자가 arxivId를 수동 지정하면 저장 후 metadata
 *    잡을 다시 태운다(제목 재검색만 원하면 arxivId 생략). metadata 스텝은 paper.arxivId를 **마지막
 *    폴백** 힌트로 쓴다(resolve.ts arxivHint).
 *
 * ② override = 여정 §4.B "[다른 논문]". 제목 검색이 엉뚱한 논문을 붙였고 사람이 정답 arXiv ID를 준
 *    상황이라 **status가 ready여도** 되돌린다. 전달 수단은 papers의 두 칸이다(ingest_jobs에 payload
 *    칸이 없고 새 컬럼은 금지):
 *      meta_source='manual' ∧ meta_confirmed_at=null → metadata 스텝이 "힌트 먼저"로 읽는다(래치).
 *    래치는 재해소 성공 시 meta_confirmed_at이 채워지며 소진된다(steps.ts metadata).
 *    확인이 끝났던 논문이라도 확인 시각을 **지운다** — 메타가 다시 사람 손을 탔으므로 그 확인은
 *    더 이상 지금 메타에 대한 확인이 아니다.
 *
 * 중복 인큐 방지(양쪽 공통):
 *  - 이미 pending/running metadata 잡이 있으면 신규 생성하지 않는다.
 *  - failed metadata 잡이 있으면 신규 대신 그 행을 pending으로 되살린다(attempts 0·error null).
 *  - 위 어느 것도 없을 때만 새 metadata 잡을 insert(ready 논문의 done 잡이 여기 해당).
 */
export async function requeueMetadata(
  db: Db,
  paperId: string,
  arxivId: string | null,
  opts: { override: boolean },
): Promise<boolean> {
  const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
  if (!paper) return false;

  // arxivId 지정 시 저장 + status 복원(processing). 미지정이면 arxivId 유지.
  const set: Partial<typeof papers.$inferInsert> = { status: "processing" };
  const hint = arxivId?.trim();
  if (hint) set.arxivId = hint;
  if (opts.override) {
    set.metaSource = "manual";
    set.metaConfirmedAt = null;
  }
  await db.update(papers).set(set).where(eq(papers.id, paperId));

  const metaJobs = await db
    .select()
    .from(ingestJobs)
    .where(and(eq(ingestJobs.paperId, paperId), eq(ingestJobs.step, "metadata")));

  // 이미 대기·실행 중이면 재큐잉 불필요(중복 방지).
  if (metaJobs.some((j) => j.status === "pending" || j.status === "running")) {
    return true;
  }

  // failed가 있으면 되살림(신규 생성 대신 — 중복 회피).
  const failed = metaJobs.filter((j) => j.status === "failed");
  if (failed.length > 0) {
    await db
      .update(ingestJobs)
      .set({ status: "pending", attempts: 0, error: null, runAfter: new Date() })
      .where(inArray(ingestJobs.id, failed.map((j) => j.id)));
    return true;
  }

  // 대기·실행·실패 잡이 전무하면(done만 있거나 아예 없으면) 새로 인큐.
  await db.insert(ingestJobs).values({ paperId, step: "metadata" });
  return true;
}

/** needs_review 논문 재개(E-4) — override 없는 얼굴. 시그니처·동작 불변(기존 핀 6건). */
export async function requeueNeedsReview(
  db: Db,
  paperId: string,
  arxivId?: string,
): Promise<boolean> {
  return requeueMetadata(db, paperId, arxivId ?? null, { override: false });
}
```

```bash
npx vitest run tests/ingest/requeue-review.test.ts tests/api/retry-route.test.ts --maxWorkers=4
# 기대: 초록 — 신규 5건 + 기존 6건(래퍼 핀) + retry 라우팅 5건
npx tsc --noEmit -p .   # 기대: 오류 0
```

커밋 C:

```bash
git add src/ingest/requeue-review.ts tests/ingest/requeue-review.test.ts
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T2-3.txt <<'EOF'
feat: requeueMetadata — override 재큐잉(ready 논문도 되돌린다) · requeueNeedsReview는 래퍼

인박스 여정 §4.B. override:true면 status와 무관하게 metadata 잡을 다시 태우고, arXiv ID를 저장하고,
meta_source='manual' ∧ meta_confirmed_at=null 래치를 세운다(metadata 스텝이 "힌트 먼저"로 읽는 신호).
확인이 끝났던 논문이라도 확인 시각을 지운다 — 메타가 다시 사람 손을 탔으니 옛 확인은 지금 메타에
대한 확인이 아니다. 잡 처리 3분기(pending/running 건너뛰기·failed 되살리기·없으면 신규)는 그대로이고,
ready 논문의 done 잡은 세 번째 분기로 떨어져 새 metadata 잡 하나가 생긴다.
기존 호출부(retry logic)와 핀 6건은 requeueNeedsReview 래퍼로 무변.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T2-3.txt
```

---

- [ ] **Step 7: 실패 테스트 — retry API의 override 분기**

`tests/api/retry-route.test.ts` — `:12` import는 그대로, 파일 말미에 describe 추가(기존 5건 무변).

```ts
describe("retryRouteLogic — override(§4.B [다른 논문])", () => {
  it("ready 논문 + override + arxivId → status 무관하게 override 재큐잉", async () => {
    const db = await createTestDb();
    const [paper] = await db
      .insert(papers)
      .values({ status: "ready", pdfPath: "/x.pdf", metaSource: "title_match", metaConfirmedAt: null })
      .returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "metadata", status: "done" });

    const result = await retryRouteLogic(db, paper.id, "2401.00001", { override: true });

    expect(result.ok).toBe(true);
    const [p] = await db.select().from(papers).where(eq(papers.id, paper.id));
    expect(p.arxivId).toBe("2401.00001");
    expect(p.status).toBe("processing");
    expect(p.metaSource).toBe("manual");
    expect(p.metaConfirmedAt).toBeNull();
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, paper.id));
    expect(jobs.filter((j) => j.step === "metadata" && j.status === "pending")).toHaveLength(1);
  });

  it("needs_review 논문 + override + arxivId → 같은 override 경로(래치 설정)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "needs_review", pdfPath: "/x.pdf" }).returning();

    const result = await retryRouteLogic(db, paper.id, "2401.00002", { override: true });

    expect(result.ok).toBe(true);
    const [p] = await db.select().from(papers).where(eq(papers.id, paper.id));
    expect(p.metaSource).toBe("manual");
  });

  it("override인데 arxivId가 없으면 400(무엇으로 재해소할지 모른다)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "ready" }).returning();

    const result = await retryRouteLogic(db, paper.id, undefined, { override: true });

    expect(result.ok).toBe(false);
    expect((result as { ok: false; status: number }).status).toBe(400);
  });

  it("override 없이 ready 논문이면 기존 경로 그대로(재큐잉 없음)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "ready" }).returning();

    const result = await retryRouteLogic(db, paper.id, "2401.00003");

    expect(result.ok).toBe(false); // 실패 잡 없음 → retryPaper 404
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, paper.id));
    expect(jobs).toHaveLength(0);
  });

  it("override + 없는 논문 → 404", async () => {
    const db = await createTestDb();
    const result = await retryRouteLogic(db, "00000000-0000-0000-0000-000000000000", "2401.0", { override: true });
    expect(result.ok).toBe(false);
    expect((result as { ok: false; status: number }).status).toBe(404);
  });
});
```

```bash
npx vitest run tests/api/retry-route.test.ts --maxWorkers=4
# 기대: 실패 — retryRouteLogic이 4번째 인자를 모른다(override 무시 → ready 논문이 retryPaper로 가서 404)
```

---

- [ ] **Step 8: 구현 — retry `{ arxivId?, override? }`** · 통과 · 커밋 D

`src/app/api/papers/[id]/retry/logic.ts` 전면 교체.

```ts
/**
 * retryRouteLogic — retry 라우팅 결정(테스트 가능 분리).
 *
 * 경로 결정:
 *   - override ∧ arxivId → requeueMetadata(override:true) — **status 무관**(여정 §4.B "[다른 논문]":
 *     ready 논문의 제목 오매칭을 사람이 정정하는 경로라 ready에서 들어온다)
 *   - status === "needs_review" → requeueNeedsReview (arxivId 재해소 경로)
 *   - 그 외 (failed 등, arxivId 바디 있어도 무관) → retryPaper (PDF 업로드 경로)
 *
 * pdfPath가 없는 ready 논문은 메타 재해소로 풀리지 않는다(스텝을 다시 태워도 본문이 생기지 않는다) —
 * 그 조합의 출구는 PDF 업로드뿐이라 화면(T4 repair-card)이 [arXiv로 재해소]를 내보이지 않는다.
 * 여기서 갈래를 늘리지 않는 이유다(검사관 A §4-B① 판정 — 화면에서 막는다).
 *
 * Fix 3(2026-07) 이력: `paper.status === "needs_review" || arxivId`였던 술어를 status만으로 좁혔다 —
 * failed + arxivId가 잘못된 경로로 가던 버그. override는 그 술어를 되돌리는 것이 아니라 **명시 플래그**로
 * 여는 별도 문이다(바디에 arxivId가 있다는 사실만으로는 절대 재해소하지 않는다).
 */
import { eq } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { retryPaper } from "@/ingest/retry";
import { requeueMetadata, requeueNeedsReview } from "@/ingest/requeue-review";

export type RetryResult =
  | { ok: true }
  | { ok: false; status: 404 | 400; error: string };

export const OVERRIDE_NEEDS_ARXIV_ERROR = "다른 논문으로 정정하려면 arXiv ID가 필요합니다";

export async function retryRouteLogic(
  db: Db,
  paperId: string,
  arxivId: string | undefined,
  opts?: { override?: boolean },
): Promise<RetryResult> {
  const [paper] = await db.select({ status: papers.status }).from(papers).where(eq(papers.id, paperId));
  if (!paper) return { ok: false, status: 404, error: "논문 없음" };

  // 여정 §4.B — 메타 확인 카드의 [다른 논문]. status와 무관하게 힌트 우선 재해소로 되돌린다.
  if (opts?.override) {
    if (!arxivId || !arxivId.trim()) return { ok: false, status: 400, error: OVERRIDE_NEEDS_ARXIV_ERROR };
    const ok = await requeueMetadata(db, paperId, arxivId, { override: true }).catch(() => false);
    if (!ok) return { ok: false, status: 404, error: "재큐잉할 논문이 없습니다" };
    return { ok: true };
  }

  // needs_review만 메타 재해소 경로 (arxivId 바디 여부 무관)
  if (paper.status === "needs_review") {
    const ok = await requeueNeedsReview(db, paperId, arxivId).catch(() => false);
    if (!ok) return { ok: false, status: 404, error: "재큐잉할 논문이 없습니다" };
    return { ok: true };
  }

  // 그 외(failed 등): PDF 업로드 경로 — failed 잡 재시도.
  const ok = await retryPaper(db, paperId).catch(() => false);
  if (!ok) return { ok: false, status: 404, error: "재시도할 실패 잡이 없습니다" };
  return { ok: true };
}
```

`src/app/api/papers/[id]/retry/route.ts` 전면 교체.

```ts
import { retryRouteLogic } from "./logic";
import { db } from "@/db/client";

/**
 * POST /api/papers/[id]/retry  { arxivId?, override? }   (여정 §10 API 표)
 *  - override:true ∧ arxivId: status 무관 — 사람이 준 arXiv ID를 **먼저** 써서 재해소(§4.B [다른 논문]).
 *  - needs_review 논문: requeueNeedsReview — arxivId 저장 후 metadata 재큐잉(중복 방지).
 *  - 그 외(failed 등): retryPaper — failed 잡 재시도 (arxivId 바디가 있어도 이 경로).
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { arxivId?: string; override?: boolean } | null;
  const arxivId = typeof body?.arxivId === "string" ? body.arxivId : undefined;
  const override = body?.override === true;

  const result = await retryRouteLogic(db, id, arxivId, { override });
  if (!result.ok) {
    return Response.json({ error: result.error }, { status: result.status });
  }
  return Response.json({ ok: true });
}
```

```bash
npx vitest run tests/api/retry-route.test.ts --maxWorkers=4   # 기대: 초록 10건(기존 5 + 신규 5)
npx tsc --noEmit -p .                                         # 기대: 오류 0
```

커밋 D:

```bash
git add src/app/api/papers/\[id\]/retry/logic.ts src/app/api/papers/\[id\]/retry/route.ts tests/api/retry-route.test.ts
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T2-4.txt <<'EOF'
feat: POST /api/papers/[id]/retry에 override — 제목 오매칭을 사람이 정정한다

인박스 여정 §4.B·§10. 본문 { arxivId, override: true }면 status(ready 포함)와 무관하게
requeueMetadata(override:true)로 간다. arxivId 없는 override는 400 — 무엇으로 재해소할지 모른다.
기존 두 경로(needs_review → 재큐잉, 그 외 → retryPaper)는 술어·순서 그대로다. override는 Fix 3이
좁혀 둔 술어를 되돌리는 것이 아니라 명시 플래그로 여는 별도 문이다(바디에 arxivId가 있다는 사실만으로는
여전히 재해소하지 않는다).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T2-4.txt
```

---

- [ ] **Step 9: 실패 테스트 — `POST /api/papers/[id]/meta-confirm`**

`tests/api/meta-confirm.test.ts` 신설.

```ts
/**
 * 여정 §4.B [맞음] — POST /api/papers/[id]/meta-confirm. 제목 검색으로 붙은 메타만 확인 대상이고,
 * 확인은 meta_confirmed_at 한 칸이다(§10). 404/409 규약은 authors/[id]/refresh/logic.ts 관례를 따른다:
 * 존재 → 이미 처리 → 대상 아님 순으로 거르고, 마지막은 가드 UPDATE로 경합을 닫는다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import {
  confirmPaperMeta, META_ALREADY_CONFIRMED_ERROR, META_NOT_CONFIRMABLE_ERROR,
} from "@/app/api/papers/[id]/meta-confirm/logic";

describe("confirmPaperMeta", () => {
  it("title_match ∧ 미확인이면 meta_confirmed_at을 채운다", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ status: "ready", metaSource: "title_match", metaConfirmedAt: null })
      .returning();

    const result = await confirmPaperMeta(db, p.id);

    expect(result).toEqual({ ok: true });
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.metaConfirmedAt).not.toBeNull();
  });

  it("이미 확인된 논문은 409(카드가 두 번 눌린 경우)", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ status: "ready", metaSource: "title_match", metaConfirmedAt: new Date() })
      .returning();

    const result = await confirmPaperMeta(db, p.id);

    expect(result).toEqual({ ok: false, status: 409, error: META_ALREADY_CONFIRMED_ERROR });
  });

  it("arxiv_id 경로는 확인 대상이 아니다 — 409(무음 경로·D3)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ status: "ready", metaSource: "arxiv_id" }).returning();
    const result = await confirmPaperMeta(db, p.id);
    expect(result).toEqual({ ok: false, status: 409, error: META_NOT_CONFIRMABLE_ERROR });
  });

  it("meta_source null(구 데이터·흡수)도 409", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ status: "ready" }).returning();
    const result = await confirmPaperMeta(db, p.id);
    expect((result as { ok: false; status: number }).status).toBe(409);
  });

  it("override 래치(manual ∧ 미확인)를 바깥에서 소진시킬 수 없다 — 409", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ status: "processing", metaSource: "manual", metaConfirmedAt: null })
      .returning();

    const result = await confirmPaperMeta(db, p.id);

    expect((result as { ok: false; status: number }).status).toBe(409);
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.metaConfirmedAt).toBeNull(); // 래치 살아 있음 — 재해소가 계속 힌트 우선이다
  });

  it("없는 논문 → 404", async () => {
    const db = await createTestDb();
    const result = await confirmPaperMeta(db, "00000000-0000-0000-0000-000000000000");
    expect((result as { ok: false; status: number }).status).toBe(404);
  });
});
```

```bash
npx vitest run tests/api/meta-confirm.test.ts --maxWorkers=4
# 기대: 실패 — 모듈 @/app/api/papers/[id]/meta-confirm/logic 없음
```

---

- [ ] **Step 10: 구현 — meta-confirm `{logic,route}.ts`** · 통과 · 커밋 E

`src/app/api/papers/[id]/meta-confirm/logic.ts` 신설.

```ts
/**
 * POST /api/papers/[id]/meta-confirm 본체 — 여정 §4.B [맞음]·§10.
 *
 * "확인"은 meta_confirmed_at 한 칸이다(§3.2). 대상은 **제목 검색으로 붙은 메타만**(§0 D3 — arXiv ID
 * 직행은 물어볼 것이 없고, manual은 사람이 이미 출처라 metadata 스텝이 확인 시각을 같이 쓴다).
 *
 * 검증 순서(authors/[id]/refresh/logic.ts 관례): 존재(404) → 이미 확인(409) → 대상 아님(409).
 * 마지막 거름망이 중요한 안전장치를 겸한다: `meta_source='manual' ∧ meta_confirmed_at IS NULL`은
 * override 재해소 **대기 래치**다(requeue-review.ts). 이 API가 그걸 확인 처리해 버리면 다음 metadata
 * 스텝이 힌트 우선을 잃는다 — `title_match`만 통과시켜 래치를 지킨다.
 *
 * 쓰기는 가드 UPDATE(`… ∧ meta_confirmed_at IS NULL`)로 — 카드를 두 탭에서 동시에 누른 경우
 * 읽고-쓰기 사이의 경합을 0행 → 409로 닫는다(§4 공통 "이미 처리된 행은 409").
 */
import { and, eq, isNull } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";

export type MetaConfirmResult =
  | { ok: true }
  | { ok: false; status: 404 | 409; error: string };

export const META_ALREADY_CONFIRMED_ERROR = "이미 확인된 메타입니다";
export const META_NOT_CONFIRMABLE_ERROR = "확인 대상이 아닙니다 — 제목 검색으로 붙은 메타만 확인합니다";

export async function confirmPaperMeta(db: Db, paperId: string): Promise<MetaConfirmResult> {
  const [paper] = await db
    .select({ metaSource: papers.metaSource, metaConfirmedAt: papers.metaConfirmedAt })
    .from(papers)
    .where(eq(papers.id, paperId));
  if (!paper) return { ok: false, status: 404, error: "논문 없음" };
  if (paper.metaConfirmedAt !== null) {
    return { ok: false, status: 409, error: META_ALREADY_CONFIRMED_ERROR };
  }
  if (paper.metaSource !== "title_match") {
    return { ok: false, status: 409, error: META_NOT_CONFIRMABLE_ERROR };
  }

  const updated = await db
    .update(papers)
    .set({ metaConfirmedAt: new Date() })
    .where(and(eq(papers.id, paperId), isNull(papers.metaConfirmedAt)))
    .returning({ id: papers.id });
  if (updated.length === 0) return { ok: false, status: 409, error: META_ALREADY_CONFIRMED_ERROR };
  return { ok: true };
}
```

`src/app/api/papers/[id]/meta-confirm/route.ts` 신설.

```ts
/**
 * POST /api/papers/[id]/meta-confirm — 도착 확인 카드 [맞음](여정 §4.B). route는 얇게, 검증·쓰기는
 * ./logic.ts(authors/[id]/refresh/route.ts와 같은 두께). 본문 없음.
 */
import { db } from "@/db/client";
import { confirmPaperMeta } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const result = await confirmPaperMeta(db, id);
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
  return Response.json({ ok: true });
}
```

```bash
npx vitest run tests/api/meta-confirm.test.ts --maxWorkers=4   # 기대: 초록 6건
npx tsc --noEmit -p .                                          # 기대: 오류 0
```

커밋 E:

```bash
git add src/app/api/papers/\[id\]/meta-confirm/logic.ts src/app/api/papers/\[id\]/meta-confirm/route.ts tests/api/meta-confirm.test.ts
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T2-5.txt <<'EOF'
feat: POST /api/papers/[id]/meta-confirm — 제목 검색 메타의 [맞음]

인박스 여정 §4.B·§10. 확인은 meta_confirmed_at 한 칸이고 대상은 meta_source='title_match'뿐이다
(arXiv ID 직행은 물어볼 것이 없고 — D3, manual은 metadata 스텝이 확인 시각을 같이 쓴다).
순서는 존재 404 → 이미 확인 409 → 대상 아님 409. 마지막 거름망이 override 래치
(manual ∧ meta_confirmed_at null)를 바깥에서 소진시키지 못하게 막는 안전장치를 겸한다.
쓰기는 가드 UPDATE(… ∧ meta_confirmed_at IS NULL)라 두 탭 동시 클릭도 409로 닫힌다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T2-5.txt
```

---

- [ ] **Step 11: 실패 테스트 — `POST /api/papers/[id]/events/ack`**

`tests/api/events-ack.test.ts` 신설.

```ts
/**
 * 여정 §6.3 흡수 알림 [닫기] — POST /api/papers/[id]/events/ack { eventId }.
 * acknowledged_at 한 칸을 채운다. 남의 논문 이벤트를 닫을 수 없다(경로의 논문 id와 대조 → 404).
 * 알림 닫기는 **멱등**이다(같은 버튼을 두 번 눌러도 ok) — 카드 처리 API의 409 규약과 다른 성격이다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, paperEvents } from "@/db/schema";
import { ackPaperEvent } from "@/app/api/papers/[id]/events/ack/logic";

async function seed() {
  const db = await createTestDb();
  const [paper] = await db.insert(papers).values({ title: "논문 A" }).returning();
  const [other] = await db.insert(papers).values({ title: "논문 B" }).returning();
  const [ev] = await db
    .insert(paperEvents)
    .values({
      paperId: paper.id, kind: "absorbed_duplicate",
      title: "이미 있는 논문이라 흡수했습니다 — 논문 A",
      detail: { uploadedAt: new Date().toISOString(), via: "arxiv_id" },
    })
    .returning();
  return { db, paper, other, ev };
}

describe("ackPaperEvent", () => {
  it("그 논문의 이벤트면 acknowledged_at을 채운다", async () => {
    const { db, paper, ev } = await seed();
    expect(await ackPaperEvent(db, paper.id, ev.id)).toEqual({ ok: true });
    const [after] = await db.select().from(paperEvents).where(eq(paperEvents.id, ev.id));
    expect(after.acknowledgedAt).not.toBeNull();
  });

  it("두 번 눌러도 ok(멱등 — 알림 닫기는 409로 막을 이유가 없다)", async () => {
    const { db, paper, ev } = await seed();
    await ackPaperEvent(db, paper.id, ev.id);
    expect(await ackPaperEvent(db, paper.id, ev.id)).toEqual({ ok: true });
  });

  it("다른 논문 경로로 닫으려 하면 404 — 이벤트도 그대로", async () => {
    const { db, other, ev } = await seed();
    const result = await ackPaperEvent(db, other.id, ev.id);
    expect((result as { ok: false; status: number }).status).toBe(404);
    const [after] = await db.select().from(paperEvents).where(eq(paperEvents.id, ev.id));
    expect(after.acknowledgedAt).toBeNull();
  });

  it("없는 eventId → 404", async () => {
    const { db, paper } = await seed();
    const result = await ackPaperEvent(db, paper.id, "00000000-0000-0000-0000-000000000000");
    expect((result as { ok: false; status: number }).status).toBe(404);
  });

  it("eventId가 uuid 형식이 아니면 400(쿼리 전에 거른다)", async () => {
    const { db, paper } = await seed();
    expect(await ackPaperEvent(db, paper.id, "nope")).toEqual({
      ok: false, status: 400, error: "eventId는 uuid 형식이어야 합니다",
    });
    expect((await ackPaperEvent(db, paper.id, undefined) as { ok: false; status: number }).status).toBe(400);
  });
});
```

```bash
npx vitest run tests/api/events-ack.test.ts --maxWorkers=4
# 기대: 실패 — 모듈 @/app/api/papers/[id]/events/ack/logic 없음
```

---

- [ ] **Step 12: 구현 — events/ack `{logic,route}.ts`** · 통과 · 커밋 F

`src/app/api/papers/[id]/events/ack/logic.ts` 신설.

```ts
/**
 * POST /api/papers/[id]/events/ack 본체 — 여정 §6.3 흡수 알림 [닫기]·§10.
 *
 * acknowledged_at 한 칸이 전부다. 경로의 논문 id와 이벤트의 paper_id를 **같은 WHERE에서** 대조해
 * 남의 논문 알림을 닫을 수 없게 한다(0행 → 404 — 존재 여부를 따로 묻지 않는 것이 요점: 두 쿼리로
 * 나누면 "있지만 네 것이 아니다"를 밖에서 구별할 수 있게 된다).
 *
 * 멱등: 이미 닫힌 알림을 다시 닫아도 1행이 갱신되어 ok다. 카드 처리 API의 "이미 처리 → 409"(§4)와
 * 성격이 다르다 — 닫기는 상태를 다투는 편집이 아니라 읽음 표시고, 두 탭에서 닫혔다고 오류를 보여
 * 줄 이유가 없다.
 *
 * uuid 검증은 저자 모듈의 isUuid를 재수출 없이 그대로 쓴다(institution-api.ts:19-22와 같은 관례 —
 * 정규식 두 벌 금지). 경로 id가 uuid가 아니면 이벤트를 찾을 수 없으므로 404로 접는다.
 */
import { and, eq } from "drizzle-orm";
import { paperEvents } from "@/db/schema";
import type { Db } from "@/db/client";
import { isUuid } from "@/app/api/authors/[id]/author-identity";

export type EventAckResult =
  | { ok: true }
  | { ok: false; status: 400 | 404; error: string };

export async function ackPaperEvent(db: Db, paperId: string, eventId: unknown): Promise<EventAckResult> {
  if (!isUuid(eventId)) return { ok: false, status: 400, error: "eventId는 uuid 형식이어야 합니다" };
  if (!isUuid(paperId)) return { ok: false, status: 404, error: "이벤트 없음" };

  const updated = await db
    .update(paperEvents)
    .set({ acknowledgedAt: new Date() })
    .where(and(eq(paperEvents.id, eventId), eq(paperEvents.paperId, paperId)))
    .returning({ id: paperEvents.id });
  if (updated.length === 0) return { ok: false, status: 404, error: "이벤트 없음" };
  return { ok: true };
}
```

`src/app/api/papers/[id]/events/ack/route.ts` 신설.

```ts
/**
 * POST /api/papers/[id]/events/ack  { eventId }  — Home "정리" 블록의 흡수 알림 [닫기](여정 §6.3·§10).
 * route는 얇게, 검증·쓰기는 ./logic.ts.
 */
import { db } from "@/db/client";
import { ackPaperEvent } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { eventId?: unknown } | null;
  const result = await ackPaperEvent(db, id, body?.eventId);
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
  return Response.json({ ok: true });
}
```

```bash
npx vitest run tests/api/events-ack.test.ts --maxWorkers=4   # 기대: 초록 5건
npx tsc --noEmit -p .                                        # 기대: 오류 0
```

커밋 F:

```bash
git add src/app/api/papers/\[id\]/events/ack/logic.ts src/app/api/papers/\[id\]/events/ack/route.ts tests/api/events-ack.test.ts
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T2-6.txt <<'EOF'
feat: POST /api/papers/[id]/events/ack — 흡수 알림 [닫기]

인박스 여정 §6.3·§10. paper_events.acknowledged_at 한 칸. 경로의 논문 id와 이벤트의 paper_id를
같은 WHERE에서 대조해 남의 논문 알림을 닫을 수 없게 했다(0행 → 404 — 두 쿼리로 나누면 "있지만 네 것이
아니다"가 밖에서 구별된다). 닫기는 멱등이다: 읽음 표시이지 상태를 다투는 편집이 아니라 두 번 눌려도 ok.
uuid 검증은 저자 모듈 isUuid 재사용(institution-api.ts:19-22와 같은 관례 — 정규식 두 벌 금지).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T2-6.txt
```

---

- [ ] **Step 13: 전량 검문 — `npx tsc --noEmit -p .` · 전량 vitest · 계약 grep**

```bash
npx tsc --noEmit -p .
# 기대: 오류 0

npx vitest run --maxWorkers=4 2>&1 | tail -8
# 기대: Step 0의 N0 + 신규(resolve-source 8 · metadata-step-source 11 · requeue-review +5 ·
#       retry-route +5 · meta-confirm 6 · events-ack 5 = 40) 전부 초록. 빨강이 있으면 그 파일만 다시 돌려 원인 기록.

# 계약 검문 4줄
grep -rn "resolveMetadata(" src/ | grep -v "resolve.ts"          # 기대: 0건(스텝은 WithSource를 쓴다)
grep -rn "meta_source\|metaSource" src/db/schema.ts | head -3     # 기대: T1 정의만 — T2가 정의를 늘리지 않았다
git diff --stat HEAD~6 -- drizzle/                                 # 기대: 0(마이그레이션 무접촉)
git diff --stat HEAD~6 -- src/db/schema.ts                         # 기대: 0(스키마 무접촉 — T1 소유)
git log -6 --format='%H %s' && git log -6 --format=%B | grep -c 'Co-Authored-By: Claude Fable 5.1'   # 기대: 6
git log -6 --name-only --format= | grep -c '^\.superpowers/' || true   # 기대: 0(커밋 메시지 파일은 커밋되지 않는다 — grep -c는 0건에서 종료코드 1이 정상)
```

빨강·오류가 남으면 그 단계로 돌아가 고치고(새 커밋), **초록을 본 뒤에만** 태스크 완료를 보고한다. 보고에는 ① 신규 테스트 수 ② 갱신한 기존 테스트 파일과 사유(deps.resolve 반환형 1건뿐이어야 한다) ③ 결정 A(override 래치)의 실측 결과 ④ 결정 B의 "보완 0건" 판정과 cwc arxivId-null 구멍 메모를 포함한다.


---

### Task 3: 분류 API(triage) · 정리 일괄 API(classify/batch) · looksLikePaperName · unlinkAuto (K API)

스펙 §4.C·§4.D·§10 전부. 카드 4종 중 **C(분류)·D(정리)의 처리 API 두 자리**와 그 API가 쓰는 순수 술어(`looksLikePaperName`)·채널 기술자 한 필드(`unlinkAuto`)를 만든다. 화면(T4)은 이 API를 부르기만 한다 — 이 태스크에 tsx는 없다.

세 자리 모두 **논문 단위 한 트랜잭션**(§4 공통)이고, 기존 승인 골격을 재사용한다: 분류는 `approveUnclassifiedPaper`(src/classify/my-areas.ts:345), 정리는 `approveNoteLink`·`rejectSuggestion`(src/notes/approve-suggestion.ts) + 채널 기술자(src/notes/note-channels.ts). **새 승인 규칙을 쓰지 않는다** — batch는 단건 `/api/classify`와 같은 함수를 부르는 묶음 어댑터다(§10 "기존 `/api/classify`는 유지 — batch가 내부적으로 같은 함수 호출").

> **제약(HEADER "구현자 제약" 재기재):** `claude -p`·codex 실행 금지(실측은 코디네이터) · 실DB 쓰기 금지·마이그레이션 적용 금지(생성은 T1) · dev 서버 재시작 금지 · 실 네트워크 금지 · `.claude/`·`storage/`·`output/`·`.superpowers/` 커밋 금지 · `git add` 경로 지정 · 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`(`git commit -F`, BOM 금지) · ARCHITECTURE.md는 Edit 단일 줄 치환만 · 전량 vitest는 `--maxWorkers=4` · 기존 테스트 핀 깨지면 의도된 변경만 갱신(이유를 커밋 메시지에).
>
> **완료 조건:** `npx tsc --noEmit -p .` 0 오류 · `npx vitest run --maxWorkers=4` 전량 초록(T1 뒤 기준선 + 신규 3파일) · 커밋 3개(A=paper-name · B=triage · C=unlinkAuto+batch, 전부 `git commit -F` + 트레일러) · `src/app/api/classify/route.ts`·`src/classify/my-areas.ts`·`src/notes/approve-suggestion.ts` **무변**(Step 13 검문에서 `git diff --stat`로 실증) · 자리표시자 잔여 0.

**Files:**
- Create: `src/journey/paper-name.ts`(Step 2) · `src/app/api/papers/[id]/triage/logic.ts`(Step 5) · `src/app/api/papers/[id]/triage/route.ts`(Step 6) · `src/notes/suggestion-batch.ts`(Step 11) · `src/app/api/classify/batch/route.ts`(Step 12)
- Modify: `src/notes/note-channels.ts`(`NoteChannel` 타입에 `unlinkAuto` 필드 1개 + 세 기술자 리터럴에 구현 3개 — Step 9. 다른 필드·순서·머리주석 무변)
- Test(신설): `tests/journey/paper-name.test.ts`(Step 1) · `tests/api/triage.test.ts`(Step 4) · `tests/api/classify-batch.test.ts`(Step 8·10 — 한 파일 2부: ① 기술자 `unlinkAuto` 3채널 ② `applySuggestionBatch`·`parseSuggestionBatchBody`)
- 무접촉: `src/app/api/classify/route.ts`(단건 경로 — batch가 같은 함수를 부르므로 고칠 것이 없다) · `src/classify/my-areas.ts` · `src/notes/approve-suggestion.ts` · `src/notes/ingest-note.ts` · `src/db/schema.ts`(T1 소유) · 화면 전부(T4·T5 소유).

**Interfaces:**
- Consumes(T1): `papers.triageConfirmedAt`·`papers.whyNote`(schema 컬럼). *(`JOURNEY_SUGGEST_KINDS`는 T4 큐·카드 로더가 쓰는 상수라 이 태스크는 import하지 않는다 — batch는 승인 대상 행의 `kind`를 행에서 읽어 채널로 접는다.)*
- Consumes(기존): `approveUnclassifiedPaper`(`@/classify/my-areas`) · `approveNoteLink`·`rejectSuggestion`(`@/notes/approve-suggestion`) · `NOTE_CHANNELS`·`noteChannelOfInboxKind`·`NoteChannel`·`NoteChannelKey`(`@/notes/note-channels`) · `ENTITY_KIND_TABLES`(`@/classify/entity-kind-tables`) · `parseApproveOverride`(`@/app/api/classify/parse-approve-override`) · `Db`(`@/db/client`) · `createTestDb`(`tests/helpers/db`).
- Produces(계약 표 그대로):
  - `export function looksLikePaperName(slug: string, title: string | null): boolean` — `src/journey/paper-name.ts`.
  - `export type TriageBody = { primaryTaskId?: string; candidateTaskId?: string; whyNote?: string; skip?: boolean }` · `export async function triagePaper(db: Db, paperId: string, body: TriageBody): Promise<{ ok: true } | { ok: false; status: 400 | 404 | 409; error: string }>` — `src/app/api/papers/[id]/triage/logic.ts`(타입 별칭 `TriageResult`도 export).
  - `export type SuggestionBatchBody` · `export type SuggestionBatchResult` · `export async function applySuggestionBatch(db: Db, body: SuggestionBatchBody): Promise<SuggestionBatchResult>` · `export function parseSuggestionBatchBody(raw: unknown): { ok: true; body: SuggestionBatchBody } | { ok: false; error: string }` — `src/notes/suggestion-batch.ts`.
  - `NoteChannel.unlinkAuto(db, { paperId, entityId }): Promise<boolean>` — 세 기술자 전부(`src/notes/note-channels.ts`).
  - 라우트 2개: `POST /api/papers/[id]/triage` · `POST /api/classify/batch`.
- T4가 쓰는 것: `looksLikePaperName`(SuggestItem.looksLikePaperName 계산) · 두 라우트(카드 제출) · `applySuggestionBatch`의 결과 카운트.

**실측(초안 단계에서 읽어 확정한 사실 — 구현자는 이걸 전제로 짠다):**
1. `approveUnclassifiedPaper(db, inboxId, candidateTaskId)`(my-areas.ts:345)는 ① `candidateTaskId`가 `tasks`에 실존하는지 검사(없으면 `{ok:false,error:"태스크 없음"}`) ② 인박스 행을 다시 읽어 `payload.paperId`를 얻고 ③ `paper_tasks`에 `{ isPrimary: 기존 primary 0건일 때 true, source: "manual" }`로 `onConflictDoNothing` 삽입 ④ 그 인박스 행을 `approved`로 바꾼다. **primary 처리까지 이 함수가 한다** — triage는 후보 경로에서 `isPrimary`를 따로 건드리지 않는다. 행의 `status`가 pending인지는 검사하지 않으므로 **호출 전에 pending으로 좁혀서 찾는다**. `Db` 파라미터가 로컬 `any` 별칭이라 트랜잭션 객체를 그대로 넘길 수 있다.
2. `Db`(`src/db/client.ts:15` = `PgDatabase<PgQueryResultHKT, typeof schema>`)와 트랜잭션 객체는 **호환된다** — `src/app/api/institutions/aliases/[raw]/logic.ts:124`가 `db.transaction(async (tx) => … rebuildPaperInstitutions(tx))`로 `db: Db` 파라미터에 `tx`를 이미 넘긴다(`src/institutions/rebuild.ts:59`). 따라서 `approveNoteLink(tx, …)`·`rejectSuggestion(tx, …)`에 **캐스트·시그니처 조정이 필요 없다**(HEADER 질문에 대한 답: 조정 0건).
3. **drizzle 트랜잭션은 콜백이 `return`하면 커밋한다.** 중간 실패에서 전체를 되돌리려면 **throw만이 롤백**이다(`src/corpus/dedupe.ts:16` 선례). 그래서 두 로직 모두 "결과를 품은 센티널 에러를 던지고 바깥에서 잡아 그 결과를 반환"하는 형태를 쓴다 — 가드에서 그냥 `return {ok:false}`하면 앞선 쓰기가 **커밋된다**(이 태스크의 가장 큰 함정).
4. 재상정 가드(`src/notes/ingest-note.ts:79-88`)는 `classify_inbox`에서 `kind ∈ NOTE_INBOX_KINDS ∧ status ∈ (pending, rejected)` 행을 전량 읽어 `payload.paperId === paperId`로 거른 뒤 **`` `${kind}:${payload.slug}` ``** 집합을 만든다. 그러므로 unlink가 남기는 rejected 행의 payload는 반드시 `{ paperId, slug, … }`이고 kind는 그 채널의 `inboxKind`여야 한다(둘 중 하나만 어긋나도 다음 suggest가 해제한 링크를 자동으로 되살린다).
5. jsonb payload 조회 관례는 `sql\`${classifyInbox.payload}->>'paperId' = ${id}\``(my-areas.ts:492 · corpus/delete-paper.ts:58).
6. `paper_tasks.source` enum = `cwc|manual|note_auto` · `paper_methods.source` = `cwc|mentions|note|note_auto` · `paper_benchmarks.source` = `cwc|note|note_auto|manual`(셋 다 notNull. 기본값은 `paper_tasks`·`paper_methods`만 `"cwc"`이고 **`paper_benchmarks`는 기본값이 없다** — 테스트 삽입에 `source`를 명시한다). `benchmarks.origin`도 notNull·기본값 없음.
7. `src` → `@/app` import 선례 있음(`src/insights/paper-next-action.ts:1` → `@/app/nav-back`). 따라서 `suggestion-batch.ts`가 `parseApproveOverride`를 import해 **slug 형식 관문을 한 벌로** 유지한다(정규식 재선언 금지).

---

- [ ] **Step 0: 기준선 실측**

```bash
git branch --show-current                     # 기대: 코디네이터가 만든 여정 브랜치(master면 중단·보고)
git status --short                            # 타 세션 미커밋 파일 확인 — 어느 단계에서도 건드리지 않는다
git log --oneline -1                          # 기대: T1(스키마·단계 함수) 커밋이 조상에 있다
npx tsc --noEmit -p .                         # 기대: 오류 0
npx vitest run --maxWorkers=4 2>&1 | tail -6  # 기대 숫자 N0 기록(T1 직후 기준선)
grep -n "triageConfirmedAt\|whyNote" src/db/schema.ts   # 기대: T1이 넣은 papers 컬럼 2개가 보인다(없으면 T1 미완 — 중단·보고)
```

- [ ] **Step 1: 실패 테스트 — `looksLikePaperName`(순수)** `tests/journey/paper-name.test.ts` 신설.

```ts
/**
 * 스펙 §4.D "논문 고유 이름으로 보임" 경고의 술어(순수). 규칙은 스펙 문언 그대로 둘이다:
 *   ① slug 토큰(하이픈 분리) **전부**가 제목 토큰 집합에 들어 있다.
 *   ② slug를 이어 붙인 형태가 제목 **첫 토큰**과 같다.
 * 토큰화: 소문자 + 영숫자만 남김(하이픈·콜론·쉼표 제거), 제목은 공백 분리.
 * 이 술어는 **경고일 뿐 차단이 아니다**(카드가 칩 한 줄을 띄우고 체크는 그대로 켜져 있다) —
 * 그래서 규칙을 보수적으로 넓게 잡고, 아래 "의식적 오경보" 케이스를 정직하게 핀한다.
 */
import { describe, it, expect } from "vitest";
import { looksLikePaperName } from "@/journey/paper-name";

const TITANS = "Titans: Learning to Memorize at Test Time";
const DEEPSEEK = "DeepSeek-V3 Technical Report";

describe("looksLikePaperName — 스펙 §4.D 예시 3건", () => {
  it("titans / Titans: … → true(단일 토큰이 제목 토큰에 있다 — 콜론 제거)", () => {
    expect(looksLikePaperName("titans", TITANS)).toBe(true);
  });

  it("test-time-training / Titans: … → false(training이 제목에 없다 — 부분 일치로 넘어가지 않는다)", () => {
    expect(looksLikePaperName("test-time-training", TITANS)).toBe(false);
  });

  it("deepseekmoe / DeepSeek-V3 Technical Report → false(첫 토큰은 deepseekv3다)", () => {
    expect(looksLikePaperName("deepseekmoe", DEEPSEEK)).toBe(false);
  });
});

describe("looksLikePaperName — 규칙 ②(첫 토큰 일치)", () => {
  it("deepseek-v3 / DeepSeek-V3 … → true(하이픈을 지운 제목 첫 토큰과 같다)", () => {
    expect(looksLikePaperName("deepseek-v3", DEEPSEEK)).toBe(true);
  });

  it("technical / DeepSeek-V3 Technical Report → true(규칙 ① — 제목 안의 일반 단어도 경고 대상이다)", () => {
    // 의식적 보수성: 제목에 그대로 든 한 단어 개념은 사람이 한 번 보는 편이 싸다(경고일 뿐).
    expect(looksLikePaperName("technical", DEEPSEEK)).toBe(true);
  });

  it("chain-of-thought / Chain-of-Thought Prompting … → true(의식적 오경보 — 규칙 ②의 대가)", () => {
    // 진짜 개념인데도 제목 첫 단어와 같아 경고가 뜬다. 스펙 문언(§4.D)이 이 규칙이고, 경고는
    // 차단이 아니므로 규칙을 좁히지 않는다. 좁히려면 스펙을 먼저 고친다.
    expect(looksLikePaperName("chain-of-thought", "Chain-of-Thought Prompting Elicits Reasoning in Large Language Models")).toBe(true);
  });

  it("chain-of-thought / 첫 단어가 다른 제목 → false", () => {
    expect(looksLikePaperName("chain-of-thought", "Self-Consistency Improves Reasoning in Language Models")).toBe(false);
  });
});

describe("looksLikePaperName — 경계", () => {
  it("제목 null·빈 제목 → false(판단 근거가 없다 — 경고하지 않는다)", () => {
    expect(looksLikePaperName("titans", null)).toBe(false);
    expect(looksLikePaperName("titans", "   ")).toBe(false);
  });

  it("빈 slug·하이픈뿐인 slug → false", () => {
    expect(looksLikePaperName("", TITANS)).toBe(false);
    expect(looksLikePaperName("---", TITANS)).toBe(false);
  });

  it("대문자 slug가 들어와도 소문자로 비교한다(방어 — slug 규약은 소문자)", () => {
    expect(looksLikePaperName("Titans", TITANS)).toBe(true);
  });

  it("제목 쪽 구두점은 무시한다(쉼표·마침표)", () => {
    expect(looksLikePaperName("gpt-4", "GPT-4, a Large Multimodal Model.")).toBe(true);
  });
});
```

실행 `npx vitest run tests/journey/paper-name.test.ts --maxWorkers=4` → 기대: 수집 실패(`@/journey/paper-name` 모듈 없음 — "Failed to resolve import") — 빨강.

- [ ] **Step 2: 구현 — `src/journey/paper-name.ts`(순수)**

```ts
/**
 * "논문 고유 이름으로 보임" 경고 술어(스펙 §4.D) — 순수·DB 무접촉.
 *
 * suggest(구 Pass B)가 낸 새 개념·새 벤치마크 slug 중에는 그 논문 자신의 이름(Titans, DeepSeek-V3)이
 * 섞인다. 개념은 "여러 논문이 공유하는 방법·현상·관점"이므로(§5 프롬프트) 논문 이름은 개념 카탈로그에
 * 들어가면 안 된다. 프롬프트로 한 번 막고(§5), 사람 눈앞에서 한 번 더 표시하는 것이 이 술어다.
 *
 * 규칙(스펙 문언 그대로 둘 — 하나라도 참이면 경고):
 *   ① slug 토큰(하이픈 분리)이 **전부** 제목 토큰 집합에 든다.  예: titans ⊂ {titans, learning, …}
 *   ② slug를 이어 붙인 형태가 제목 **첫 토큰**과 같다.          예: deepseek-v3 → "deepseekv3"
 * 토큰화는 양쪽 같은 규칙: 소문자화 후 영숫자 아닌 문자 제거(하이픈·콜론·쉼표·마침표), 제목은 공백 분리.
 * 하이픈은 **분리가 아니라 제거**다(제목 쪽) — "DeepSeek-V3"는 한 토큰 "deepseekv3"여야 규칙 ②가 선다.
 *
 * 이 술어는 **경고**지 차단이 아니다(카드 체크는 켜진 채로 두고 칩 한 줄만 띄운다 — §4.D). 그래서
 * 보수적으로 넓게 잡는다: 제목에 그대로 든 한 단어(technical)나 제목 첫 단어와 같은 진짜 개념
 * (chain-of-thought)에도 경고가 뜬다. 오경보의 비용은 사람이 한 번 더 보는 것뿐이고, 놓침의 비용은
 * 카탈로그에 논문 이름이 영구히 박히는 것이다(되돌리려면 merge가 필요하다).
 *
 * 한계(정직하게 기록): 영숫자만 남기므로 한글·비라틴 제목은 토큰이 전부 비고 false가 된다 — 경고가
 * 안 뜰 뿐 오탐은 없다. 서재가 영문 논문이라 지금은 무해하다.
 */
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-z0-9]/g, ""))
    .filter((t) => t !== "");
}

export function looksLikePaperName(slug: string, title: string | null): boolean {
  const slugTokens = slug
    .toLowerCase()
    .split("-")
    .map((t) => t.replace(/[^a-z0-9]/g, ""))
    .filter((t) => t !== "");
  if (slugTokens.length === 0) return false;

  const titleTokens = tokenize(title ?? "");
  if (titleTokens.length === 0) return false;

  const inTitle = new Set(titleTokens);
  if (slugTokens.every((t) => inTitle.has(t))) return true;   // ①
  return slugTokens.join("") === titleTokens[0];              // ②
}
```

실행 `npx vitest run tests/journey/paper-name.test.ts --maxWorkers=4` → 기대: 11 passed — 초록.

- [ ] **Step 3: 커밋 A(순수 술어)**

```bash
mkdir -p .superpowers/sdd/2026-09-19-inbox-journey
git add src/journey/paper-name.ts tests/journey/paper-name.test.ts
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T3-1.txt <<'EOF'
feat(journey): looksLikePaperName — 제안 slug의 "논문 고유 이름" 경고 술어(순수)

스펙 2026-09-19 §4.D. 규칙 둘: slug 토큰 전부가 제목 토큰에 포함 ∨ slug를 이어 붙인 형태가
제목 첫 토큰과 일치. 토큰화는 소문자 + 영숫자만(하이픈·콜론 제거, 하이픈은 제목 쪽에서 분리가
아니라 제거 — "DeepSeek-V3" = 한 토큰).

경고지 차단이 아니므로 보수적으로 넓게: 제목에 든 한 단어(technical)·제목 첫 단어와 같은 진짜
개념(chain-of-thought)도 경고 대상이고 테스트가 그 오경보를 의식적으로 핀한다. 비라틴 제목은
토큰이 비어 false(오탐 없음) — 한계를 도크에 기록.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T3-1.txt
```

*(커밋 메시지 파일은 리포 안 `.superpowers/sdd/2026-09-19-inbox-journey/cm-T3-<n>.txt`에 쓴다(`<n>` = 커밋 순번 1·2·3 = 커밋 A·B·C) — `.superpowers/`는 `.gitignore` 대상이라 `git status`에 뜨지 않고 **`git add`에 절대 넣지 않는다**. BOM 금지 — `cat > … <<'EOF'` 사용.)*

- [ ] **Step 4: 실패 테스트 — `triagePaper`(PGlite)** `tests/api/triage.test.ts` 신설.

```ts
/**
 * 스펙 §4.C·§10 — POST /api/papers/[id]/triage 한 트랜잭션.
 *   (a) 404 논문 없음 (b) 409 이미 확인 (c) skip은 (e)만 (d) primary 갱신 또는 후보 승인 (e) 확인 시각·
 *   whyNote·mapStatus='active'.
 * 라우트는 얇은 어댑터라 테스트는 로직(triagePaper)에 건다(map-status-route.test.ts 관례).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { papers, tasks, paperTasks, classifyInbox } from "@/db/schema";
import { triagePaper } from "@/app/api/papers/[id]/triage/logic";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });

const NIL = "00000000-0000-4000-8000-000000000000";

async function seedPaper(title = "P") {
  const [p] = await db.insert(papers).values({ title, status: "ready", mapStatus: "pending_entry" }).returning();
  return p;
}
async function seedTask(slug: string) {
  const [t] = await db.insert(tasks).values({ name: slug, slug }).returning();
  return t;
}
async function paperRow(id: string) {
  const [row] = await db
    .select({ triageConfirmedAt: papers.triageConfirmedAt, whyNote: papers.whyNote, mapStatus: papers.mapStatus })
    .from(papers)
    .where(eq(papers.id, id));
  return row;
}
async function linksOf(paperId: string) {
  return db
    .select({ taskId: paperTasks.taskId, isPrimary: paperTasks.isPrimary, source: paperTasks.source })
    .from(paperTasks)
    .where(eq(paperTasks.paperId, paperId));
}

describe("triagePaper — 가드", () => {
  it("없는 논문 → 404", async () => {
    const r = await triagePaper(db, NIL, { skip: true });
    expect(r).toEqual({ ok: false, status: 404, error: "논문 없음" });
  });

  it("이미 확인된 논문 → 409(두 번째 호출은 아무것도 바꾸지 않는다)", async () => {
    const p = await seedPaper();
    expect(await triagePaper(db, p.id, { skip: true, whyNote: "첫 확인" })).toEqual({ ok: true });
    const r = await triagePaper(db, p.id, { skip: true, whyNote: "둘째 확인" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(409);
    expect((await paperRow(p.id)).whyNote).toBe("첫 확인");   // 409는 덮어쓰지 않는다
  });
});

describe("triagePaper — primary 경로", () => {
  it("primary는 하나만 참으로 남는다(기존 primary는 내려간다)", async () => {
    const p = await seedPaper();
    const t1 = await seedTask("nlp");
    const t2 = await seedTask("vision");
    await db.insert(paperTasks).values([
      { paperId: p.id, taskId: t1.id, isPrimary: true, source: "cwc" },
      { paperId: p.id, taskId: t2.id, isPrimary: false, source: "cwc" },
    ]);

    expect(await triagePaper(db, p.id, { primaryTaskId: t2.id })).toEqual({ ok: true });

    const links = await linksOf(p.id);
    expect(links.filter((l) => l.isPrimary).map((l) => l.taskId)).toEqual([t2.id]);
    expect(links).toHaveLength(2);                      // 링크를 새로 만들지도 지우지도 않는다
    expect(links.every((l) => l.source === "cwc")).toBe(true);   // source는 건드리지 않는다
  });

  it("그 논문의 태스크가 아니면 400(링크를 만들어 주지 않는다)", async () => {
    const p = await seedPaper();
    const t1 = await seedTask("nlp");
    const other = await seedTask("audio");
    await db.insert(paperTasks).values({ paperId: p.id, taskId: t1.id, isPrimary: true, source: "cwc" });

    const r = await triagePaper(db, p.id, { primaryTaskId: other.id });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(400);

    expect(await linksOf(p.id)).toHaveLength(1);
    expect((await paperRow(p.id)).triageConfirmedAt).toBeNull();   // 롤백 — 확인 시각도 안 찍힌다
    expect((await paperRow(p.id)).mapStatus).toBe("pending_entry");
  });
});

describe("triagePaper — 후보(0개) 경로", () => {
  it("pending unclassified_paper 행을 approveUnclassifiedPaper로 승인한다(링크 생성·primary·인박스 approved)", async () => {
    const p = await seedPaper();
    const t = await seedTask("nlp");
    const [card] = await db
      .insert(classifyInbox)
      .values({ kind: "unclassified_paper", status: "pending", payload: { paperId: p.id, candidateTaskId: t.id } })
      .returning();

    expect(await triagePaper(db, p.id, { candidateTaskId: t.id })).toEqual({ ok: true });

    const links = await linksOf(p.id);
    expect(links).toEqual([{ taskId: t.id, isPrimary: true, source: "manual" }]);
    const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, card.id));
    expect(row.status).toBe("approved");
  });

  it("pending unclassified_paper 행이 없으면 400 — 링크를 직접 삽입하지 않는다", async () => {
    const p = await seedPaper();
    const t = await seedTask("nlp");
    const r = await triagePaper(db, p.id, { candidateTaskId: t.id });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(400);
    expect(await linksOf(p.id)).toHaveLength(0);
    expect((await paperRow(p.id)).triageConfirmedAt).toBeNull();
  });

  it("실존하지 않는 태스크면 400(approveUnclassifiedPaper 검증 그대로)·인박스 행은 pending으로 남는다", async () => {
    const p = await seedPaper();
    const [card] = await db
      .insert(classifyInbox)
      .values({ kind: "unclassified_paper", status: "pending", payload: { paperId: p.id } })
      .returning();

    const r = await triagePaper(db, p.id, { candidateTaskId: NIL });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(400);
    const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, card.id));
    expect(row.status).toBe("pending");
  });

  it("다른 논문의 pending 행을 집지 않는다(payload.paperId로 좁힌다)", async () => {
    const mine = await seedPaper("mine");
    const other = await seedPaper("other");
    const t = await seedTask("nlp");
    await db
      .insert(classifyInbox)
      .values({ kind: "unclassified_paper", status: "pending", payload: { paperId: other.id } });

    const r = await triagePaper(db, mine.id, { candidateTaskId: t.id });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(400);
    expect(await linksOf(other.id)).toHaveLength(0);
  });
});

describe("triagePaper — 확인 시각·whyNote·mapStatus", () => {
  it("skip: true는 분류를 건드리지 않고 확인·입장만 한다", async () => {
    const p = await seedPaper();
    const t = await seedTask("nlp");
    await db.insert(paperTasks).values({ paperId: p.id, taskId: t.id, isPrimary: false, source: "cwc" });

    expect(await triagePaper(db, p.id, { skip: true })).toEqual({ ok: true });

    const row = await paperRow(p.id);
    expect(row.triageConfirmedAt).toBeInstanceOf(Date);
    expect(row.mapStatus).toBe("active");               // 건너뛰기도 입장한다(§3.3)
    expect((await linksOf(p.id))[0].isPrimary).toBe(false);   // primary를 만들어 주지 않는다
  });

  it("whyNote는 trim·300자 절단·빈 문자열은 null", async () => {
    const a = await seedPaper("a");
    expect(await triagePaper(db, a.id, { skip: true, whyNote: "   왜 보는가   " })).toEqual({ ok: true });
    expect((await paperRow(a.id)).whyNote).toBe("왜 보는가");

    const b = await seedPaper("b");
    expect(await triagePaper(db, b.id, { skip: true, whyNote: "가".repeat(400) })).toEqual({ ok: true });
    expect((await paperRow(b.id)).whyNote).toHaveLength(300);

    const c = await seedPaper("c");
    expect(await triagePaper(db, c.id, { skip: true, whyNote: "   " })).toEqual({ ok: true });
    expect((await paperRow(c.id)).whyNote).toBeNull();
  });

  it("shelved 논문도 확인하면 active로 입장한다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", mapStatus: "shelved" }).returning();
    expect(await triagePaper(db, p.id, { skip: true })).toEqual({ ok: true });
    expect((await paperRow(p.id)).mapStatus).toBe("active");
  });
});
```

실행 `npx vitest run tests/api/triage.test.ts --maxWorkers=4` → 기대: 수집 실패(`@/app/api/papers/[id]/triage/logic` 모듈 없음) — 빨강.

- [ ] **Step 5: 구현 — `src/app/api/papers/[id]/triage/logic.ts`**

```ts
/**
 * 스펙 §4.C — 분류 카드 확인 한 트랜잭션. 이 호출이 "지도 입장"을 겸한다(§3.3: 확인도 건너뛰기도
 * mapStatus='active').
 *
 * 순서: (a) 논문 실존 404 → (b) 이미 확인 409 → (c) skip이면 분류 단계 건너뜀 → (d) primary 갱신
 * **또는** 후보 승인 → (e) triage_confirmed_at·why_note·map_status.
 *
 * (d)의 두 갈래는 배타다: 이미 태스크가 붙은 논문은 primary를 고르고(라디오), 0개인 논문은 후보를
 * 승인한다. 후보 갈래가 링크를 **직접 삽입하지 않는** 이유: 그 자리의 규칙(태스크 실존 검증·
 * isPrimary 계산·인박스 행 approved)은 이미 approveUnclassifiedPaper 한 벌이고, 두 번째 사본을
 * 만들면 단건 /api/classify 승인과 조용히 갈라진다. 그래서 pending unclassified_paper 행을 찾아
 * **그 함수에 위임**하고, 행이 없으면 400으로 정직하게 실패한다. API는 제안 행을 만들지 않는다 —
 * §4.C대로 T4 Step 2의 loadJourneyCardData가 proposeForPaper(멱등)로 행을 먼저 만든다.
 *
 * ⚠ 롤백 규율: drizzle 트랜잭션은 콜백이 return하면 **커밋**한다. 중간 가드에서 그냥 return하면
 * 앞선 UPDATE가 살아남는다(primary만 바뀌고 확인 시각은 없는 반쪽 상태). 그래서 실패는 전부
 * TriageAbort throw로 빠져나가고, 바깥 catch가 그 결과를 HTTP 상태로 되돌린다.
 */
import { and, eq, sql } from "drizzle-orm";
import { classifyInbox, paperTasks, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { approveUnclassifiedPaper } from "@/classify/my-areas";

export type TriageBody = { primaryTaskId?: string; candidateTaskId?: string; whyNote?: string; skip?: boolean };
export type TriageResult = { ok: true } | { ok: false; status: 400 | 404 | 409; error: string };

/** "왜 보는가" 한 줄 상한(§4.C) — rejectSuggestion의 사유 상한과 같은 300. */
const WHY_NOTE_MAX = 300;

class TriageAbort extends Error {
  constructor(readonly result: Extract<TriageResult, { ok: false }>) {
    super(result.error);
  }
}

export async function triagePaper(db: Db, paperId: string, body: TriageBody): Promise<TriageResult> {
  try {
    return await db.transaction(async (tx): Promise<TriageResult> => {
      // (a)·(b) — 확인 시각은 멱등 가드다(같은 카드를 두 번 제출해도 두 번 처리되지 않는다).
      const [paper] = await tx
        .select({ id: papers.id, triageConfirmedAt: papers.triageConfirmedAt })
        .from(papers)
        .where(eq(papers.id, paperId));
      if (!paper) throw new TriageAbort({ ok: false, status: 404, error: "논문 없음" });
      if (paper.triageConfirmedAt !== null) throw new TriageAbort({ ok: false, status: 409, error: "이미 확인된 논문" });

      // (c)·(d)
      if (body.skip !== true) {
        if (body.primaryTaskId) {
          const [link] = await tx
            .select({ taskId: paperTasks.taskId })
            .from(paperTasks)
            .where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.taskId, body.primaryTaskId)));
          // 이 논문에 안 붙은 태스크를 primary로 세우면 링크 없는 primary가 생긴다 — 만들어 주지 않고 400.
          if (!link) throw new TriageAbort({ ok: false, status: 400, error: "이 논문의 태스크가 아님" });
          // 전부 내리고 하나만 올린다 — "하나만 참"을 두 UPDATE로 보장(한 트랜잭션이라 중간 상태는 안 보인다).
          await tx.update(paperTasks).set({ isPrimary: false }).where(eq(paperTasks.paperId, paperId));
          await tx
            .update(paperTasks)
            .set({ isPrimary: true })
            .where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.taskId, body.primaryTaskId)));
        } else if (body.candidateTaskId) {
          // pending으로 좁혀서 찾는다 — approveUnclassifiedPaper는 행 status를 검사하지 않으므로
          // 이미 처리된 행을 다시 approved로 덮는 경로를 여기서 닫는다.
          const [card] = await tx
            .select({ id: classifyInbox.id })
            .from(classifyInbox)
            .where(
              and(
                eq(classifyInbox.kind, "unclassified_paper"),
                eq(classifyInbox.status, "pending"),
                sql`${classifyInbox.payload}->>'paperId' = ${paperId}`,
              ),
            );
          if (!card) throw new TriageAbort({ ok: false, status: 400, error: "미분류 인박스 행 없음" });
          // 링크 생성·isPrimary 계산(기존 primary 0건이면 true)·인박스 approved까지 그 함수가 한다.
          const res = await approveUnclassifiedPaper(tx, card.id, body.candidateTaskId);
          if (!res.ok) throw new TriageAbort({ ok: false, status: 400, error: res.error });
        }
      }

      // (e) — skip 경로도 여기를 지난다. whyNote는 카드가 안 보내면 undefined이고, 오면 저장한다
      // (계약은 하나 — "건너뛰기면 사유를 버린다"는 규칙을 따로 두지 않는다).
      const trimmed = typeof body.whyNote === "string" ? body.whyNote.trim().slice(0, WHY_NOTE_MAX) : "";
      await tx
        .update(papers)
        .set({ triageConfirmedAt: new Date(), whyNote: trimmed === "" ? null : trimmed, mapStatus: "active" })
        .where(eq(papers.id, paperId));
      return { ok: true };
    });
  } catch (e) {
    if (e instanceof TriageAbort) return e.result;
    throw e;
  }
}
```

실행 `npx vitest run tests/api/triage.test.ts --maxWorkers=4` → 기대: 11 passed — 초록.

- [ ] **Step 6: 라우트 — `src/app/api/papers/[id]/triage/route.ts`(얇은 어댑터)**

`map-status/route.ts`·`retry/route.ts` 패턴 그대로: 본문에서 타입만 걸러 로직에 넘기고, 상태 코드는 로직 결과를 그대로 쓴다.

```ts
import { triagePaper, type TriageBody } from "./logic";
import { db } from "@/db/client";

/**
 * POST /api/papers/[id]/triage  { primaryTaskId?, candidateTaskId?, whyNote?, skip? }
 *   분류 카드 확인(스펙 §4.C·§10) — primary 갱신 또는 후보 승인 + 확인 시각·왜 보는가 + 지도 입장.
 *   [건너뛰기]는 { skip: true }. 판단·트랜잭션은 ./logic.ts, 여기는 형 변환만(mapStatus 라우트 관례).
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const body: TriageBody = {
    primaryTaskId: typeof raw?.primaryTaskId === "string" ? raw.primaryTaskId : undefined,
    candidateTaskId: typeof raw?.candidateTaskId === "string" ? raw.candidateTaskId : undefined,
    whyNote: typeof raw?.whyNote === "string" ? raw.whyNote : undefined,
    skip: raw?.skip === true,
  };

  const result = await triagePaper(db, id, body);
  if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
  return Response.json({ ok: true });
}
```

```bash
npx tsc --noEmit -p .   # 기대: 오류 0
```

- [ ] **Step 7: 커밋 B(분류 API)**

```bash
git add "src/app/api/papers/[id]/triage/logic.ts" "src/app/api/papers/[id]/triage/route.ts" tests/api/triage.test.ts
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T3-2.txt <<'EOF'
feat(api): POST /api/papers/[id]/triage — 분류 확인 한 트랜잭션(§4.C)

primary 갱신(전부 내리고 하나만 올림·그 논문 링크가 아니면 400) 또는 0개 논문의 후보 승인
(pending unclassified_paper 행을 찾아 approveUnclassifiedPaper 위임 — 링크 직접 삽입 없음,
행이 없으면 400) → triage_confirmed_at·why_note(trim·300·빈 문자열 null)·map_status='active'.
건너뛰기({skip:true})도 확인·입장만 한다(§3.3).

롤백 규율: drizzle 트랜잭션은 return이 곧 커밋이라 가드 실패는 전부 TriageAbort throw로 빠진다
(그냥 return하면 primary만 바뀐 반쪽 상태가 커밋된다). 404/409/400 세 갈래를 PGlite로 핀.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T3-2.txt
```

- [ ] **Step 8: 실패 테스트 — 기술자 `unlinkAuto` 3채널** `tests/api/classify-batch.test.ts` 신설(1부).

```ts
/**
 * 스펙 §4.D — 정리(제안) 카드의 처리 API.
 *   1부: 채널 기술자 unlinkAuto(3채널 전부 — note_auto 행만 지운다).
 *   2부: applySuggestionBatch(승인·override·거절·해제·동반 승인·타 논문 400·롤백) + 본문 파서.
 * 승인 규칙 자체(dedup 재통과·origin·source·approvedAs)는 approve-suggestion.test.ts가 이미 핀한다 —
 * 여기서는 "batch가 그 함수를 제대로 부르고 한 트랜잭션으로 묶는가"만 본다(계약 중복 금지).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import {
  benchmarks, classifyInbox, methods, paperBenchmarks, paperMethods, paperTasks, papers, tasks,
} from "@/db/schema";
import { NOTE_CHANNELS, type NoteChannel, type NoteChannelKey } from "@/notes/note-channels";
// ⚠ Step 8에서는 이 줄을 **아직 쓰지 않는다**(모듈이 없어 파일 전체가 수집 실패한다). Step 10에서 추가:
// import { applySuggestionBatch, parseSuggestionBatchBody } from "@/notes/suggestion-batch";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });

const chOf = (key: NoteChannelKey): NoteChannel => NOTE_CHANNELS.find((c) => c.key === key)!;
const NIL = "00000000-0000-4000-8000-000000000000";

async function seedPaper(title = "P") {
  const [p] = await db.insert(papers).values({ title, status: "ready" }).returning();
  return p;
}

/** 채널별 엔티티·링크 픽스처 — 테이블·컬럼이 갈리는 자리만 여기서 갈린다(approve-suggestion.test.ts 관례). */
type Fx = {
  seedEntity: (slug: string) => Promise<string>;
  insertLink: (paperId: string, entityId: string, source: string) => Promise<void>;
  links: (paperId: string) => Promise<Array<{ entityId: string; source: string }>>;
};
const FX: Record<NoteChannelKey, Fx> = {
  task: {
    seedEntity: async (slug) => (await db.insert(tasks).values({ name: slug, slug }).returning())[0].id,
    insertLink: async (paperId, entityId, source) => {
      await db.insert(paperTasks).values({ paperId, taskId: entityId, isPrimary: false, source: source as "note_auto" });
    },
    links: async (paperId) =>
      db.select({ entityId: paperTasks.taskId, source: paperTasks.source }).from(paperTasks).where(eq(paperTasks.paperId, paperId)),
  },
  concept: {
    seedEntity: async (slug) => (await db.insert(methods).values({ name: slug, slug }).returning())[0].id,
    insertLink: async (paperId, entityId, source) => {
      await db.insert(paperMethods).values({ paperId, methodId: entityId, source: source as "note_auto" });
    },
    links: async (paperId) =>
      db.select({ entityId: paperMethods.methodId, source: paperMethods.source }).from(paperMethods).where(eq(paperMethods.paperId, paperId)),
  },
  benchmark: {
    seedEntity: async (slug) => (await db.insert(benchmarks).values({ name: slug, slug, origin: "promoted" }).returning())[0].id,
    insertLink: async (paperId, entityId, source) => {
      await db.insert(paperBenchmarks).values({ paperId, benchmarkId: entityId, source: source as "note_auto" });
    },
    links: async (paperId) =>
      db.select({ entityId: paperBenchmarks.benchmarkId, source: paperBenchmarks.source }).from(paperBenchmarks).where(eq(paperBenchmarks.paperId, paperId)),
  },
};

/** 카드 적립 — payload 형상은 3채널 동형(기술자 도크). */
async function seedCard(ch: NoteChannel, paperId: string, slug: string, isNew: boolean, quotes: string[] = ["q"]) {
  const [row] = await db
    .insert(classifyInbox)
    .values({ kind: ch.inboxKind, status: "pending", payload: { paperId, slug, reason: "r", quotes, isNew } })
    .returning();
  return row.id;
}

describe.each(NOTE_CHANNELS.map((c) => [c.key, c] as const))("unlinkAuto — %s 채널", (key, ch) => {
  const fx = () => FX[key];

  it("source='note_auto' 링크를 지우고 true", async () => {
    const p = await seedPaper();
    const id = await fx().seedEntity("alpha");
    await fx().insertLink(p.id, id, "note_auto");

    expect(await ch.unlinkAuto(db, { paperId: p.id, entityId: id })).toBe(true);
    expect(await fx().links(p.id)).toHaveLength(0);
  });

  it("사람 승인 링크(cwc 등)는 지우지 않고 false — 해제는 자동 링크에만 쓴다", async () => {
    const p = await seedPaper();
    const id = await fx().seedEntity("alpha");
    await fx().insertLink(p.id, id, "cwc");

    expect(await ch.unlinkAuto(db, { paperId: p.id, entityId: id })).toBe(false);
    expect(await fx().links(p.id)).toHaveLength(1);
  });

  it("다른 논문의 같은 엔티티 링크는 건드리지 않는다", async () => {
    const mine = await seedPaper("mine");
    const other = await seedPaper("other");
    const id = await fx().seedEntity("alpha");
    await fx().insertLink(mine.id, id, "note_auto");
    await fx().insertLink(other.id, id, "note_auto");

    expect(await ch.unlinkAuto(db, { paperId: mine.id, entityId: id })).toBe(true);
    expect(await fx().links(other.id)).toHaveLength(1);
  });

  it("지울 행이 없으면 false(멱등 — 두 번 해제해도 오류가 아니다)", async () => {
    const p = await seedPaper();
    const id = await fx().seedEntity("alpha");
    expect(await ch.unlinkAuto(db, { paperId: p.id, entityId: id })).toBe(false);
  });
});
```

실행 `npx vitest run tests/api/classify-batch.test.ts --maxWorkers=4` → 기대: 12개 전부 실패(`ch.unlinkAuto is not a function` — 기술자에 그 필드가 없다) + `npx tsc --noEmit -p .`에 "Property 'unlinkAuto' does not exist on type 'NoteChannel'" — 빨강.

- [ ] **Step 9: 구현 — `note-channels.ts`에 `unlinkAuto` 필드 1 + 기술자 3**

① `NoteChannel` 타입에서 `insertApprovedLink` 필드 **바로 뒤**(타입 리터럴 닫는 `};` 앞)에 추가:

```ts
  /** 자동 링크 해제(§4.D "자동 연결됨" 절의 [해제]) — **source='note_auto' 행만** 지운다. 사람 승인
   *  (manual·note)·재수확(cwc) 링크는 해제 대상이 아니다: 카드가 보여 준 것이 자동 링크뿐이므로
   *  그 밖의 행을 지우면 사람이 안 본 것을 지우는 셈이다. 반환 true = 실제로 지운 행이 있었다
   *  (false는 오류가 아니라 "이미 없다" — 두 번 눌러도 안전하다). 삭제 행 수 판정에 rowCount 대신
   *  returning을 쓰는 이유: 드라이버(postgres.js·PGlite)마다 rowCount 표면이 달라 returning이 정직하다. */
  unlinkAuto: (db: Db, ref: { paperId: string; entityId: string }) => Promise<boolean>;
```

② `taskChannel` 리터럴 안, `insertApprovedLink` 뒤:

```ts
  unlinkAuto: async (db, { paperId, entityId }) => {
    const deleted = await db.delete(paperTasks)
      .where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.taskId, entityId), eq(paperTasks.source, "note_auto")))
      .returning({ paperId: paperTasks.paperId });
    return deleted.length > 0;
  },
```

③ `conceptChannel`:

```ts
  unlinkAuto: async (db, { paperId, entityId }) => {
    const deleted = await db.delete(paperMethods)
      .where(and(eq(paperMethods.paperId, paperId), eq(paperMethods.methodId, entityId), eq(paperMethods.source, "note_auto")))
      .returning({ paperId: paperMethods.paperId });
    return deleted.length > 0;
  },
```

④ `benchmarkChannel`:

```ts
  unlinkAuto: async (db, { paperId, entityId }) => {
    const deleted = await db.delete(paperBenchmarks)
      .where(and(eq(paperBenchmarks.paperId, paperId), eq(paperBenchmarks.benchmarkId, entityId), eq(paperBenchmarks.source, "note_auto")))
      .returning({ paperId: paperBenchmarks.paperId });
    return deleted.length > 0;
  },
```

`and`·`eq`는 파일 :1 import에 이미 있다(`import { and, eq, sql } from "drizzle-orm"`) — import 변경 없음. 세 기술자 전부 채워야 `satisfies NoteChannel<…>`가 통과한다(빠뜨리면 그 채널 리터럴에서 tsc 빨강 — 전수성은 컴파일러가 강제한다).

실행 `npx vitest run tests/api/classify-batch.test.ts --maxWorkers=4` → 기대: 1부 12 passed(2부는 아직 없다).

- [ ] **Step 10: 실패 테스트 — `applySuggestionBatch`·`parseSuggestionBatchBody`** 같은 파일 2부(Step 8 파일 끝에 이어 붙이고, 머리의 주석 처리된 import 줄을 살린다: `import { applySuggestionBatch, parseSuggestionBatchBody } from "@/notes/suggestion-batch";`).

```ts
describe("parseSuggestionBatchBody — 본문 검증(라우트 400의 단일 관문)", () => {
  it("정상 본문", () => {
    const r = parseSuggestionBatchBody({
      paperId: "p1",
      approve: [{ id: "i1", slug: "alpha", name: "Alpha" }],
      reject: [{ id: "i2", reason: "무관" }],
      unlink: [{ kind: "concept", entityId: "e1" }],
      withSiblings: true,
    });
    expect(r).toEqual({
      ok: true,
      body: {
        paperId: "p1",
        approve: [{ id: "i1", slug: "alpha", name: "Alpha" }],
        reject: [{ id: "i2", reason: "무관" }],
        unlink: [{ kind: "concept", entityId: "e1" }],
        withSiblings: true,
      },
    });
  });

  it("배열이 빠지면 빈 배열·withSiblings 기본 false", () => {
    const r = parseSuggestionBatchBody({ paperId: "p1" });
    expect(r).toEqual({ ok: true, body: { paperId: "p1", approve: [], reject: [], unlink: [], withSiblings: false } });
  });

  it("paperId 없음·본문 아님·배열 아님·항목 형 오류·알 수 없는 unlink kind → 오류", () => {
    expect(parseSuggestionBatchBody(null).ok).toBe(false);
    expect(parseSuggestionBatchBody({ approve: [] }).ok).toBe(false);
    expect(parseSuggestionBatchBody({ paperId: "p1", approve: "x" }).ok).toBe(false);
    expect(parseSuggestionBatchBody({ paperId: "p1", approve: [{ slug: "a" }] }).ok).toBe(false);
    expect(parseSuggestionBatchBody({ paperId: "p1", unlink: [{ kind: "area", entityId: "e1" }] }).ok).toBe(false);
  });
});

describe("applySuggestionBatch — 승인", () => {
  it("체크한 항목만 승인한다(체크 해제분은 pending 그대로 — §4.D)", async () => {
    const p = await seedPaper();
    const concept = chOf("concept");
    await FX.concept.seedEntity("alpha");
    const keep = await seedCard(concept, p.id, "beta", true);       // 체크 해제분 — 손대지 않는다
    const approve = await seedCard(concept, p.id, "alpha", false);

    const res = await applySuggestionBatch(db, {
      paperId: p.id, approve: [{ id: approve }], reject: [], unlink: [], withSiblings: false,
    });
    expect(res).toEqual({ ok: true, approved: 1, rejected: 0, unlinked: 0, siblings: 0 });

    const [approved] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, approve));
    expect(approved.status).toBe("approved");
    const [kept] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, keep));
    expect(kept.status).toBe("pending");
    expect(await FX.concept.links(p.id)).toHaveLength(1);
  });

  it("slug·name override가 approveNoteLink로 그대로 전달된다(유사 개념으로 접기)", async () => {
    const p = await seedPaper();
    const concept = chOf("concept");
    const existing = await FX.concept.seedEntity("existing-concept");
    const card = await seedCard(concept, p.id, "existng-concpt", true);   // 오타 slug를 기존으로 교정

    const res = await applySuggestionBatch(db, {
      paperId: p.id, approve: [{ id: card, slug: "existing-concept" }], reject: [], unlink: [], withSiblings: false,
    });
    expect(res.ok).toBe(true);

    const links = await FX.concept.links(p.id);
    expect(links).toEqual([{ entityId: existing, source: "note" }]);      // 새 개념을 만들지 않았다
    const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, card));
    expect((row.payload as { approvedAs?: { slug: string } }).approvedAs?.slug).toBe("existing-concept");
  });

  it("잘못된 slug 형식(대문자·공백)은 400 — parseApproveOverride 관문 한 벌", async () => {
    const p = await seedPaper();
    const card = await seedCard(chOf("concept"), p.id, "alpha", true);
    const res = await applySuggestionBatch(db, {
      paperId: p.id, approve: [{ id: card, slug: "Bad Slug" }], reject: [], unlink: [], withSiblings: false,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(400);
  });

  it("다른 논문의 카드 id가 섞이면 400(교차 승인 차단)", async () => {
    const mine = await seedPaper("mine");
    const other = await seedPaper("other");
    await FX.concept.seedEntity("alpha");
    const foreign = await seedCard(chOf("concept"), other.id, "alpha", false);

    const res = await applySuggestionBatch(db, {
      paperId: mine.id, approve: [{ id: foreign }], reject: [], unlink: [], withSiblings: false,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(400);
    const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, foreign));
    expect(row.status).toBe("pending");
  });

  it("없는 카드 id → 404", async () => {
    const p = await seedPaper();
    const res = await applySuggestionBatch(db, {
      paperId: p.id, approve: [{ id: NIL }], reject: [], unlink: [], withSiblings: false,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(404);
  });

  it("중간 실패는 앞선 승인까지 전부 롤백한다(한 트랜잭션)", async () => {
    const p = await seedPaper();
    const concept = chOf("concept");
    await FX.concept.seedEntity("alpha");
    const good = await seedCard(concept, p.id, "alpha", false);
    const bad = await seedCard(concept, p.id, "ghost", false);     // isNew=false인데 엔티티가 없다 → 실패

    const res = await applySuggestionBatch(db, {
      paperId: p.id, approve: [{ id: good }, { id: bad }], reject: [], unlink: [], withSiblings: false,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(400);

    const [first] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, good));
    expect(first.status).toBe("pending");            // 롤백 — approved가 남지 않는다
    expect(await FX.concept.links(p.id)).toHaveLength(0);
  });
});

describe("applySuggestionBatch — 거절·해제", () => {
  it("거절은 rejected + 사유를 payload에 남긴다", async () => {
    const p = await seedPaper();
    const card = await seedCard(chOf("concept"), p.id, "alpha", true);

    const res = await applySuggestionBatch(db, {
      paperId: p.id, approve: [], reject: [{ id: card, reason: "논문 고유 이름" }], unlink: [], withSiblings: false,
    });
    expect(res).toEqual({ ok: true, approved: 0, rejected: 1, unlinked: 0, siblings: 0 });

    const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, card));
    expect(row.status).toBe("rejected");
    expect((row.payload as { rejectReason?: string }).rejectReason).toBe("논문 고유 이름");
  });

  it("이미 처리된 행 거절 → 409(전체 롤백)", async () => {
    const p = await seedPaper();
    const card = await seedCard(chOf("concept"), p.id, "alpha", true);
    await db.update(classifyInbox).set({ status: "approved" }).where(eq(classifyInbox.id, card));

    const res = await applySuggestionBatch(db, {
      paperId: p.id, approve: [], reject: [{ id: card }], unlink: [], withSiblings: false,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(409);
  });

  it("해제는 note_auto 링크를 지우고 재상정 가드용 rejected 행을 남긴다", async () => {
    const p = await seedPaper();
    const id = await FX.concept.seedEntity("alpha");
    await FX.concept.insertLink(p.id, id, "note_auto");

    const res = await applySuggestionBatch(db, {
      paperId: p.id, approve: [], reject: [], unlink: [{ kind: "concept", entityId: id }], withSiblings: false,
    });
    expect(res).toEqual({ ok: true, approved: 0, rejected: 0, unlinked: 1, siblings: 0 });
    expect(await FX.concept.links(p.id)).toHaveLength(0);

    const rows = await db.select().from(classifyInbox).where(eq(classifyInbox.kind, "note_concept_link"));
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("rejected");
    // 재상정 가드(ingest-note.ts)가 `${kind}:${payload.slug}` + payload.paperId로 읽는다 — 형상 고정.
    expect(rows[0].payload).toEqual({ paperId: p.id, slug: "alpha", reason: "unlinked", quotes: [], isNew: false });
  });

  it("같은 엔티티를 두 번 해제해도 가드 행은 하나(멱등)", async () => {
    const p = await seedPaper();
    const id = await FX.concept.seedEntity("alpha");
    await FX.concept.insertLink(p.id, id, "note_auto");
    const body = { paperId: p.id, approve: [], reject: [], unlink: [{ kind: "concept" as const, entityId: id }], withSiblings: false };

    expect(await applySuggestionBatch(db, body)).toEqual({ ok: true, approved: 0, rejected: 0, unlinked: 1, siblings: 0 });
    // 두 번째는 지울 링크가 없어 unlinked 0 — 가드 행은 새로 만들지 않는다.
    expect(await applySuggestionBatch(db, body)).toEqual({ ok: true, approved: 0, rejected: 0, unlinked: 0, siblings: 0 });
    expect(await db.select().from(classifyInbox).where(eq(classifyInbox.kind, "note_concept_link"))).toHaveLength(1);
  });

  it("없는 엔티티 해제 → 404(슬러그를 모르면 가드 행을 만들 수 없다)", async () => {
    const p = await seedPaper();
    const res = await applySuggestionBatch(db, {
      paperId: p.id, approve: [], reject: [], unlink: [{ kind: "concept", entityId: NIL }], withSiblings: false,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(404);
  });
});

describe("applySuggestionBatch — withSiblings(다른 논문 N편도 제안)", () => {
  it("같은 kind+slug의 다른 논문 pending 행도 승인한다", async () => {
    const mine = await seedPaper("mine");
    const sib1 = await seedPaper("sib1");
    const sib2 = await seedPaper("sib2");
    const concept = chOf("concept");
    const mineCard = await seedCard(concept, mine.id, "emergent-abilities", true);
    const c1 = await seedCard(concept, sib1.id, "emergent-abilities", true);
    const c2 = await seedCard(concept, sib2.id, "emergent-abilities", true);
    const unrelated = await seedCard(concept, sib1.id, "other-concept", true);

    const res = await applySuggestionBatch(db, {
      paperId: mine.id, approve: [{ id: mineCard }], reject: [], unlink: [], withSiblings: true,
    });
    expect(res).toEqual({ ok: true, approved: 1, rejected: 0, unlinked: 0, siblings: 2 });

    for (const id of [c1, c2]) {
      const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, id));
      expect(row.status).toBe("approved");
    }
    const [other] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, unrelated));
    expect(other.status).toBe("pending");
    // 개념은 한 번만 만들어지고 세 논문이 같은 엔티티에 붙는다.
    const created = await db.select().from(methods).where(eq(methods.slug, "emergent-abilities"));
    expect(created).toHaveLength(1);
    for (const p of [mine, sib1, sib2]) expect(await FX.concept.links(p.id)).toHaveLength(1);
  });

  it("override한 최종 slug 기준으로 동반 대상을 찾는다", async () => {
    const mine = await seedPaper("mine");
    const sib = await seedPaper("sib");
    const concept = chOf("concept");
    await FX.concept.seedEntity("existing-concept");
    const mineCard = await seedCard(concept, mine.id, "typo-concept", true);
    const sibSameFinal = await seedCard(concept, sib.id, "existing-concept", false);   // 최종 slug와 같다 → 동반
    const sibOriginal = await seedCard(concept, sib.id, "typo-concept", true);         // 원 제안 slug → 동반 아님

    const res = await applySuggestionBatch(db, {
      paperId: mine.id, approve: [{ id: mineCard, slug: "existing-concept" }], reject: [], unlink: [], withSiblings: true,
    });
    expect(res).toEqual({ ok: true, approved: 1, rejected: 0, unlinked: 0, siblings: 1 });

    const [same] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, sibSameFinal));
    expect(same.status).toBe("approved");
    const [orig] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, sibOriginal));
    expect(orig.status).toBe("pending");
  });

  it("withSiblings=false면 다른 논문 행은 그대로 pending", async () => {
    const mine = await seedPaper("mine");
    const sib = await seedPaper("sib");
    const concept = chOf("concept");
    const mineCard = await seedCard(concept, mine.id, "shared-concept", true);
    const sibCard = await seedCard(concept, sib.id, "shared-concept", true);

    const res = await applySuggestionBatch(db, {
      paperId: mine.id, approve: [{ id: mineCard }], reject: [], unlink: [], withSiblings: false,
    });
    expect(res).toEqual({ ok: true, approved: 1, rejected: 0, unlinked: 0, siblings: 0 });
    const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, sibCard));
    expect(row.status).toBe("pending");
  });

  it("승인·거절·해제를 한 번에 — 카운트가 각각 맞다", async () => {
    const p = await seedPaper();
    const concept = chOf("concept");
    const benchmark = chOf("benchmark");
    await FX.concept.seedEntity("alpha");
    const autoId = await FX.benchmark.seedEntity("auto-bench");
    await FX.benchmark.insertLink(p.id, autoId, "note_auto");
    const approve = await seedCard(concept, p.id, "alpha", false);
    const reject = await seedCard(benchmark, p.id, "junk-bench", true);

    const res = await applySuggestionBatch(db, {
      paperId: p.id,
      approve: [{ id: approve }],
      reject: [{ id: reject, reason: "논문 고유 이름" }],
      unlink: [{ kind: "benchmark", entityId: autoId }],
      withSiblings: false,
    });
    expect(res).toEqual({ ok: true, approved: 1, rejected: 1, unlinked: 1, siblings: 0 });
    expect(await FX.concept.links(p.id)).toHaveLength(1);
    expect(await FX.benchmark.links(p.id)).toHaveLength(0);
  });
});
```

실행 `npx vitest run tests/api/classify-batch.test.ts --maxWorkers=4` → 기대: 수집 실패(`@/notes/suggestion-batch` 없음) — 빨강.

- [ ] **Step 11: 구현 — `src/notes/suggestion-batch.ts`**

```ts
/**
 * 스펙 §4.D·§10 — 정리(제안) 카드 한 장의 일괄 처리. 논문 하나 몫이 **한 트랜잭션**이다.
 *
 * 이 모듈은 규칙을 새로 쓰지 않는다 — 단건 /api/classify가 부르는 것과 **같은 함수**(approveNoteLink·
 * rejectSuggestion)를 묶음으로 부를 뿐이고, 채널 판정은 기술자(note-channels.ts)가 답한다. 그래서
 * 승인 규칙(dedup 재통과·origin·source·approvedAs·merged 가드)이 화면 경로마다 갈리지 않는다.
 *
 * ⚠ 롤백 규율: drizzle 트랜잭션은 콜백이 return하면 커밋한다. 부분 적용("앞의 셋은 승인됐고 넷째에서
 * 400")은 사람이 같은 카드를 다시 제출할 때 무엇이 남았는지 알 수 없게 만든다 — 그래서 모든 실패는
 * BatchAbort throw로 빠지고 전체가 되돌아간다. 동반 승인(withSiblings) 실패도 같다: 편의 기능이지만
 * "한 트랜잭션"이 계약이라 조용한 부분 적용을 두지 않는다.
 *
 * 해제(unlink)는 링크 삭제 + classify_inbox rejected 행이다(§4.D). 그 행의 형상은 재상정 가드
 * (ingest-note.ts — `kind ∈ NOTE_INBOX_KINDS ∧ status ∈ (pending,rejected)` 행을 payload.paperId로
 * 거르고 `${kind}:${payload.slug}` 집합을 만든다)가 읽는 형상과 **같아야 한다**. 어긋나면 다음 suggest가
 * 방금 해제한 링크를 자동으로 되살린다.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { classifyInbox } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_KIND_TABLES } from "@/classify/entity-kind-tables";
// slug 형식 관문은 단건 승인과 한 벌을 쓴다(정규식 재선언 금지 — src→@/app import 선례:
// src/insights/paper-next-action.ts의 @/app/nav-back).
import { parseApproveOverride } from "@/app/api/classify/parse-approve-override";
import { approveNoteLink, rejectSuggestion } from "./approve-suggestion";
import { NOTE_CHANNELS, noteChannelOfInboxKind, type NoteChannel, type NoteChannelKey } from "./note-channels";

/** unlink의 kind는 채널 키("task"|"concept"|"benchmark") — 인박스 kind가 아니라 채널 축이다(계약 표 그대로). */
export type SuggestionBatchBody = {
  paperId: string;
  approve: Array<{ id: string; slug?: string; name?: string }>;
  reject: Array<{ id: string; reason?: string }>;
  unlink: Array<{ kind: NoteChannelKey; entityId: string }>;
  withSiblings: boolean;
};
export type SuggestionBatchResult =
  | { ok: true; approved: number; rejected: number; unlinked: number; siblings: number }
  | { ok: false; status: 400 | 404 | 409; error: string };

class BatchAbort extends Error {
  constructor(readonly result: Extract<SuggestionBatchResult, { ok: false }>) {
    super(result.error);
  }
}

/** 채널 키 → 기술자. `!`가 안전한 이유는 note-channels.ts의 전수성 트립와이어(_noteChannelExhaustive)다. */
const channelOfKey = (key: NoteChannelKey): NoteChannel => NOTE_CHANNELS.find((c) => c.key === key)!;

export async function applySuggestionBatch(db: Db, body: SuggestionBatchBody): Promise<SuggestionBatchResult> {
  try {
    return await db.transaction(async (tx): Promise<SuggestionBatchResult> => {
      let approved = 0;
      let rejected = 0;
      let unlinked = 0;
      let siblings = 0;
      // 본문 승인 대상은 동반 승인이 다시 집지 않는다(중복 approveNoteLink = 두 번째는 "이미 처리된 행").
      const touched = new Set(body.approve.map((a) => a.id));
      // 같은 (kind, 최종 slug)를 두 번 승인하면 동반 조회도 두 번 돈다 — 한 번만.
      const siblingKeys = new Set<string>();

      // ── 승인 ────────────────────────────────────────────────────────────────
      for (const item of body.approve) {
        const [row] = await tx.select().from(classifyInbox).where(eq(classifyInbox.id, item.id));
        if (!row) throw new BatchAbort({ ok: false, status: 404, error: "인박스 행 없음" });
        const ch = noteChannelOfInboxKind(row.kind);
        if (!ch) throw new BatchAbort({ ok: false, status: 400, error: "제안 카드가 아닙니다" });
        const payload = row.payload as { paperId?: string; slug?: string };
        // 카드는 논문 하나 몫이다 — 다른 논문의 행이 섞이면 사람이 안 본 것을 승인하게 된다.
        if (payload?.paperId !== body.paperId) throw new BatchAbort({ ok: false, status: 400, error: "다른 논문의 제안" });

        const parsed = parseApproveOverride({ slug: item.slug, name: item.name });
        if (!parsed.ok) throw new BatchAbort({ ok: false, status: 400, error: parsed.error });
        const override = parsed.override;

        const res = await approveNoteLink(tx, ch, item.id, override);
        if (!res.ok) throw new BatchAbort({ ok: false, status: 400, error: res.error });
        approved++;

        if (!body.withSiblings) continue;
        // 동반 승인은 **최종 slug**(override 적용 후) 기준이다 — 사람이 교정한 이름으로 묶는 것이
        // "같은 것을 같게" 만드는 유일한 방법이다(원 제안 slug로 묶으면 교정 전 오타끼리 묶인다).
        const finalSlug = override?.slug ?? payload.slug ?? "";
        const key = `${ch.inboxKind}:${finalSlug}`;
        if (finalSlug === "" || siblingKeys.has(key)) continue;
        siblingKeys.add(key);

        const sibRows = await tx
          .select({ id: classifyInbox.id })
          .from(classifyInbox)
          .where(
            and(
              eq(classifyInbox.kind, ch.inboxKind),
              eq(classifyInbox.status, "pending"),
              sql`${classifyInbox.payload}->>'slug' = ${finalSlug}`,
              sql`${classifyInbox.payload}->>'paperId' <> ${body.paperId}`,
            ),
          )
          .orderBy(classifyInbox.createdAt);
        for (const sib of sibRows) {
          if (touched.has(sib.id)) continue;
          touched.add(sib.id);
          const sibRes = await approveNoteLink(tx, ch, sib.id, override);
          if (!sibRes.ok) throw new BatchAbort({ ok: false, status: 400, error: sibRes.error });
          siblings++;
        }
      }

      // ── 거절 ────────────────────────────────────────────────────────────────
      for (const item of body.reject) {
        const res = await rejectSuggestion(tx, item.id, item.reason);
        if (!res.ok) throw new BatchAbort({ ok: false, status: res.status === 404 ? 404 : 409, error: res.error });
        rejected++;
      }

      // ── 해제 ────────────────────────────────────────────────────────────────
      for (const item of body.unlink) {
        const ch = channelOfKey(item.kind);
        const t = ENTITY_KIND_TABLES[ch.entityKind];
        // 가드 행의 slug는 엔티티에서 읽는다(화면이 보낸 이름을 믿지 않는다 — 가드가 slug로 대조한다).
        const [entity] = await tx
          .select({ slug: t.entity.slug })
          .from(t.entity.table)
          .where(eq(t.entity.id, item.entityId));
        if (!entity) throw new BatchAbort({ ok: false, status: 404, error: "엔티티 없음" });

        const removed = await ch.unlinkAuto(tx, { paperId: body.paperId, entityId: item.entityId });
        if (removed) unlinked++;   // 이미 없던 링크는 세지 않는다(멱등 — 오류도 아니다)

        // 재상정 가드 행. 같은 (kind, paperId, slug)에 pending·rejected가 이미 있으면 새로 만들지 않는다
        // (가드는 둘 다 읽으므로 한 행이면 충분하고, 두 번 누를 때마다 쌓이면 거절 피드가 더러워진다).
        const [guard] = await tx
          .select({ id: classifyInbox.id })
          .from(classifyInbox)
          .where(
            and(
              eq(classifyInbox.kind, ch.inboxKind),
              inArray(classifyInbox.status, ["pending", "rejected"]),
              sql`${classifyInbox.payload}->>'paperId' = ${body.paperId}`,
              sql`${classifyInbox.payload}->>'slug' = ${entity.slug}`,
            ),
          );
        if (!guard) {
          await tx.insert(classifyInbox).values({
            kind: ch.inboxKind,
            status: "rejected",
            payload: { paperId: body.paperId, slug: entity.slug, reason: "unlinked", quotes: [], isNew: false },
          });
        }
      }

      return { ok: true, approved, rejected, unlinked, siblings };
    });
  } catch (e) {
    if (e instanceof BatchAbort) return e.result;
    throw e;
  }
}

// ── 본문 파서(라우트 400의 단일 관문) ───────────────────────────────────────────
export type ParseSuggestionBatchResult = { ok: true; body: SuggestionBatchBody } | { ok: false; error: string };

const BODY_SHAPE_ERROR = "본문 형식이 올바르지 않습니다";
const UNLINK_KEYS: readonly string[] = NOTE_CHANNELS.map((c) => c.key);

/** 없는 배열은 빈 배열(카드가 비는 절을 안 보낸다), 배열 아닌 값은 오류(오타를 조용히 삼키지 않는다). */
function asItems(value: unknown, field: string): unknown[] | { error: string } {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) return { error: `${field}는 배열이어야 합니다` };
  return value;
}

export function parseSuggestionBatchBody(raw: unknown): ParseSuggestionBatchResult {
  if (typeof raw !== "object" || raw === null) return { ok: false, error: BODY_SHAPE_ERROR };
  const b = raw as Record<string, unknown>;
  if (typeof b.paperId !== "string" || b.paperId.trim() === "") return { ok: false, error: "paperId가 필요합니다" };

  const approveItems = asItems(b.approve, "approve");
  if (!Array.isArray(approveItems)) return { ok: false, error: approveItems.error };
  const approve: SuggestionBatchBody["approve"] = [];
  for (const it of approveItems) {
    const o = it as Record<string, unknown> | null;
    if (typeof o !== "object" || o === null || typeof o.id !== "string" || o.id === "") {
      return { ok: false, error: "approve 항목에는 id가 필요합니다" };
    }
    approve.push({
      id: o.id,
      slug: typeof o.slug === "string" ? o.slug : undefined,
      name: typeof o.name === "string" ? o.name : undefined,
    });
  }

  const rejectItems = asItems(b.reject, "reject");
  if (!Array.isArray(rejectItems)) return { ok: false, error: rejectItems.error };
  const reject: SuggestionBatchBody["reject"] = [];
  for (const it of rejectItems) {
    const o = it as Record<string, unknown> | null;
    if (typeof o !== "object" || o === null || typeof o.id !== "string" || o.id === "") {
      return { ok: false, error: "reject 항목에는 id가 필요합니다" };
    }
    reject.push({ id: o.id, reason: typeof o.reason === "string" ? o.reason : undefined });
  }

  const unlinkItems = asItems(b.unlink, "unlink");
  if (!Array.isArray(unlinkItems)) return { ok: false, error: unlinkItems.error };
  const unlink: SuggestionBatchBody["unlink"] = [];
  for (const it of unlinkItems) {
    const o = it as Record<string, unknown> | null;
    if (typeof o !== "object" || o === null || typeof o.entityId !== "string" || o.entityId === "") {
      return { ok: false, error: "unlink 항목에는 entityId가 필요합니다" };
    }
    if (typeof o.kind !== "string" || !UNLINK_KEYS.includes(o.kind)) {
      return { ok: false, error: "unlink kind는 task·concept·benchmark 중 하나여야 합니다" };
    }
    unlink.push({ kind: o.kind as NoteChannelKey, entityId: o.entityId });
  }

  return { ok: true, body: { paperId: b.paperId, approve, reject, unlink, withSiblings: b.withSiblings === true } };
}
```

실행 `npx vitest run tests/api/classify-batch.test.ts --maxWorkers=4` → 기대: 30 passed(1부 12 + 2부 18).

- [ ] **Step 12: 라우트 — `src/app/api/classify/batch/route.ts`(신설·얇은 어댑터)**

```ts
/**
 * POST /api/classify/batch  { paperId, approve[], reject[], unlink[], withSiblings }
 *   정리(제안) 카드 한 장의 일괄 처리(스펙 §4.D·§10) — 논문 하나 몫이 한 트랜잭션.
 *   기존 단건 POST /api/classify는 그대로다: 두 경로가 같은 함수(approveNoteLink·rejectSuggestion)를
 *   부르므로 승인 규칙이 갈릴 자리가 없다.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { applySuggestionBatch, parseSuggestionBatchBody } from "@/notes/suggestion-batch";

export async function POST(req: Request) {
  const raw = await req.json().catch(() => null);
  const parsed = parseSuggestionBatchBody(raw);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const result = await applySuggestionBatch(db, parsed.body);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}
```

- [ ] **Step 13: 검문 — 단건 경로 무변·전량 초록·tsc**

```bash
git status --short                                  # 기대: 신규 5파일 + note-channels.ts 수정 1건 + 신규 테스트 3(그 밖의 파일이 보이면 중단)
git diff --stat -- src/app/api/classify/route.ts src/classify/my-areas.ts src/notes/approve-suggestion.ts src/notes/ingest-note.ts src/db/schema.ts
                                                    # 기대: 출력 없음(0줄) — 단건 승인·인입·스키마 무접촉
grep -c "unlinkAuto" src/notes/note-channels.ts     # 기대: 4 (타입 1 + 기술자 3)
npx tsc --noEmit -p .                               # 기대: 오류 0
npx vitest run --maxWorkers=4 2>&1 | tail -6        # 기대: N0 + 52 초록(paper-name 11 · triage 11 · classify-batch 30), 실패 0
```

기존 핀이 깨지면 **의도된 변경만** 갱신하고 이유를 커밋 메시지 본문에 적는다. 이 태스크는 기존 동작을 바꾸지 않으므로(추가만) 깨질 핀은 없어야 한다 — 깨지면 원인을 먼저 보고한다.

- [ ] **Step 14: 커밋 C(해제 + 일괄 API)**

```bash
git add src/notes/note-channels.ts src/notes/suggestion-batch.ts src/app/api/classify/batch/route.ts tests/api/classify-batch.test.ts
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T3-3.txt <<'EOF'
feat(api): POST /api/classify/batch — 정리 카드 일괄 처리 한 트랜잭션(§4.D)

채널 기술자에 unlinkAuto 추가(source='note_auto' 행만 삭제·returning으로 삭제 여부 판정 —
사람 승인 manual·note·재수확 cwc 링크는 해제 대상 아님). 세 채널 전부 구현(satisfies 강제).

applySuggestionBatch: 승인은 approveNoteLink(override는 parseApproveOverride 관문 한 벌 —
정규식 재선언 없음), 거절은 rejectSuggestion, 해제는 unlinkAuto + classify_inbox rejected 행
{paperId, slug, reason:"unlinked", quotes:[], isNew:false}. 그 payload 형상은 재상정 가드
(ingest-note.ts의 `${kind}:${slug}` + payload.paperId)가 읽는 형상과 같아야 다음 suggest가
해제한 링크를 되살리지 않는다. 같은 (kind,paperId,slug) 가드 행이 이미 있으면 새로 만들지 않는다.

withSiblings는 **최종 slug**(override 적용 후) 기준으로 다른 논문의 pending 같은 kind+slug 행을
같은 override로 승인한다. 다른 논문 카드 id가 approve에 섞이면 400.

롤백 규율: drizzle 트랜잭션은 return이 곧 커밋이라 모든 실패는 BatchAbort throw로 빠져 전체가
되돌아간다(부분 적용 금지 — 동반 승인 실패도 같다).

단건 POST /api/classify·my-areas·approve-suggestion·ingest-note는 무변(같은 함수를 부르는
묶음 어댑터일 뿐) — git diff --stat 0줄로 검문.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T3-3.txt
git log --oneline -3
```

---

**이 태스크가 남기는 이월(T4·코디네이터에게):**
- `proposeForPaper` 멱등 호출(§4.C 마지막 줄 — `unclassified_paper` 행이 없는 0개 논문)은 **T4 Step 2의 `loadJourneyCardData`가 수행한다**(T4에 그 스텝이 있다 — 이 태스크는 호출하지 않는다). 즉 **API는 제안 행을 만들지 않는다 — T4 로더가 `proposeForPaper`를 호출한다.** triage는 행이 없으면 400으로 정직하게 실패한다(판단 자료 생성과 판단 적용을 섞지 않는다).
- `looksLikePaperName`의 오경보 2종(제목에 든 한 단어·제목 첫 단어와 같은 진짜 개념)은 의식적이다. 줄이려면 스펙 §4.D 규칙을 먼저 고친다.
- `unlink`가 남기는 rejected 행은 거절 피드(context-package)에도 보인다 — 다음 suggest 프롬프트가 "unlinked"를 사유로 읽는다. 문구 조정이 필요하면 T6(프롬프트) 범위.


---

### Task 4: 카드 데이터 로더 · 여정 큐 로더 · JourneyCard(4종) · /inbox 여정 큐 · 구 절 폐지 · 뱃지 (화면·U)

스펙 §3.3·§4(카드 4종 전부)·§6.1(/inbox)·§10 표의 화면 쪽. T1(`getJourneyStage`·`isAwaitingNotes`·schema 컬럼)·T2(meta-confirm·retry override·events/ack)·T3(triage·classify/batch·`looksLikePaperName`)가 만든 커널과 API를 **사람이 쓰는 화면 한 벌**로 잇는다. 이 태스크가 끝나면 구 인박스(①미매핑 ③분화·병합)와 그 생산 경로(mapAllTasks·evolutionProposals·evolution.ts)가 사라지고, nav 뱃지가 "카드 수"에서 "여정에 남은 논문 수"로 바뀐다.

> **제약(공통 브리프 요약 — 재기재):** `claude -p`·codex 실행 금지(실측은 코디네이터) · 실DB 쓰기 금지·마이그레이션 적용 금지(생성은 T1) · dev 서버 재시작 금지 · 실 네트워크 금지 · `.claude/`·`storage/`·`output/`·`.superpowers/` 커밋 금지 · `git add` 경로 지정(디렉터리 통째 금지) · 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`(`git commit -F`, BOM 금지) · ARCHITECTURE.md는 Edit 단일 줄 치환만(이 태스크는 무접촉 — T10 소유) · 전량 vitest는 `--maxWorkers=4` · 기존 테스트 핀이 깨지면 **의도된 변경만** 갱신하고 이유를 커밋 메시지에.
>
> **완료 조건:** `npx tsc --noEmit -p .` 0 오류 · `npx vitest run --maxWorkers=4` 전량 초록 · 커밋 5개(A~E, 각 커밋이 **그 시점에 tsc 통과**) · 구 파일 3개(`inbox-client.tsx`·`inbox-data.ts`·`inbox-filter.ts`)와 `src/classify/evolution.ts`·`src/classify/area-bridge.ts` 잔여 참조 0(`grep -rn "inbox-data\|inbox-filter\|inbox-client\|classify/evolution\|area-bridge" src tests scripts` → 0) · 자리표시자 잔여 0.

**Files:**

- Create:
  - `src/journey/card-data.ts` — `loadJourneyCardData`(단계별 투영)
  - `src/journey/queue.ts` — `loadJourneyQueue`(목록 1방 + 단계 계산)
  - `src/app/journey/card-style.tsx` — `Card`·`btn`·`Badge` 등 카드 공용 스타일(구 `inbox-client.tsx` 상수의 **바이트 이동**). 확장자가 `.tsx`인 이유는 `Card`가 JSX를 돌려주는 컴포넌트이기 때문이다(`.ts`로는 파싱되지 않는다). import는 확장자 없이 `./card-style`이라 소비처 표기는 무변.
  - `src/app/journey/suggest-body.ts` — 순수: 제안 카드 상태 → `/api/classify/batch` 본문 조립(`buildSuggestionBatchBody`)
  - `src/app/journey/journey-keys.ts` — 순수 `journeyKeyAction` + `useJourneyKeys` 훅(j/k/Enter/Esc)
  - `src/app/journey/journey-card.tsx` — `JourneyCard`(클라, 단계 switch + variant 껍데기)
  - `src/app/journey/repair-card.tsx` · `meta-card.tsx` · `classify-card.tsx` · `suggest-card.tsx`
  - `src/app/inbox/journey-view.ts` — 순수: searchParams(`paper`·`mode`·`expand`) → 화면 모드
  - `src/app/inbox/journey-queue-client.tsx` — 목록·펼치기·[차례로 처리]·"k / N"·노트 대기 절·흡수 알림
  - `src/app/papers/[id]/note-suggestion-card.tsx` — 구 `NoteSuggestionCard`의 **바이트 이동**(허브 "제안" 탭 생존용 — D-T4-1). **이 파일과 `NoteSuggestionRow` 타입의 삭제는 T5 몫이다**(T5가 탭 본문을 여정 suggest 카드로 대체하면서 `git rm` — 코디네이터 판정 R4). T4는 옮기기만 하고 지우지 않는다.
  - 테스트: `tests/journey/card-data.test.ts` · `tests/journey/queue.test.ts` · `tests/journey/journey-keys.test.ts` · `tests/inbox/journey-view.test.ts` · `tests/inbox/journey-queue-render.test.tsx` · `tests/home/journey-card-render.test.tsx` · `tests/api/classify-seed-route.test.ts`
- Modify:
  - `src/app/inbox/page.tsx`(전량 재작성)
  - `src/app/papers/[id]/paper-suggestions-data.ts`(`NoteSuggestionRow` 타입 선언을 여기로 이관 — 구 `inbox-data` import 제거. **타입·로더의 삭제는 T5 몫**) · `paper-suggestions-tab.tsx`(import 2줄 — **본문 교체는 T5 몫**)
  - `src/app/api/classify/route.ts`(seed 분기 축소 · split/merge/unmapped 승인 분기 삭제 · evolution import 삭제)
  - `src/classify/my-areas.ts`(`mapAllTasks`·`evolutionProposals` 삭제 · `AREA_PALETTE` 인수 — D-T4-2)
  - `src/ops/weekly-steps.ts`(evolution 스텝 제거) · `src/ops/weekly-handler.ts`(`WeeklySteps.evolution` 선택화 1줄 + 가드 1줄)
  - `src/ops/status-data.ts`(`OpsQueueCounts` = `{citations, inbox, venue}` · `loadOpsQueueCounts`가 여정 큐 사용 · `opsBadgeTotal`에서 venue 제외) · `src/ops/queue-cycle.ts`(키 2개) · `src/app/status/page.tsx`(2줄) · `src/app/layout.tsx`(주석 1줄) · `src/app/nav.tsx`(title 1줄)
  - `src/app/home/home-data.ts`(`inbox: { remaining }` — 같은 원천) · `src/app/page.tsx`(하단 신호 한 줄)
- Delete:
  - `src/app/inbox/inbox-client.tsx` · `src/app/inbox/inbox-data.ts` · `src/app/inbox/inbox-filter.ts`
  - `src/classify/evolution.ts` · `src/classify/area-bridge.ts`
  - `tests/inbox/inbox-client-render.test.tsx` · `tests/inbox/inbox-filter.test.ts` · `tests/home/inbox-data.test.ts` · `tests/classify/evolution.test.ts` · `tests/classify/area-bridge.test.ts`
- Test(수정): `tests/classify/my-areas.test.ts`(mapAllTasks·evolutionProposals·proposeTasksForUnclassified describe 삭제) · `tests/graph/satellite-encoding.test.ts`(`AREA_PALETTE` import 1줄) · `tests/ops/weekly-steps.test.ts`·`weekly-handler.test.ts`·`run-weekly.test.ts`(evolution 스텝 제거) · `tests/ops/status-data.test.ts`·`tests/ops/queue-cycle.test.ts`(키·의미 갱신) · `tests/home/home-data.test.ts`(inbox 집계) · `tests/home/paper-suggestions-tab-render.test.tsx`(import 1줄 — 본문 전면 갱신은 T5 몫)

**Interfaces:**

- Consumes:
  - T1 `@/journey/stage`: `getJourneyStage`·`isAwaitingNotes`·`JourneyStage`·`JOURNEY_ACTIVE_STAGES`
  - T1 `@/db/schema`: `papers.metaSource`·`metaConfirmedAt`·`triageConfirmedAt`·`paperEvents.kind('absorbed_duplicate')`·`paperEvents.acknowledgedAt`·`paperNotes.passBVersion`·`JOURNEY_SUGGEST_KINDS`
  - T2 API: `POST /api/papers/[id]/meta-confirm` · `POST /api/papers/[id]/retry { arxivId, override }` · `POST /api/papers/[id]/events/ack { eventId }` · 기존 `POST /api/papers/[id]/attach`
  - T3: `POST /api/papers/[id]/triage`(TriageBody) · `POST /api/classify/batch`(SuggestionBatchBody) · `looksLikePaperName`(`@/journey/paper-name`)
  - T3 `src/notes/suggestion-batch.ts`: `SuggestionBatchBody`(**타입만** — 클라 본문 조립기가 서버 계약을 그대로 쓴다. 타입 전용 import라 컴파일에서 지워져 drizzle이 클라 번들에 따라 들어가지 않는다)
  - 기존: `attachSimilarConcepts`(`@/notes/attach-similar-concepts`) · `labelFromSlug`(`@/notes/label-from-slug`) · `guessTitle`(`@/ingest/firstpage`) · `proposeForPaper`(`@/classify/my-areas` — 분류 카드의 후보 행 멱등 생성, §4.C) · `PASS_B_VERSION`(`@/notes/prompts`) · `withFrom`·`backTarget`·`backLabel`(`@/app/nav-back`) · `tFull`(`@/app/terms`) · `OpsNextQueue`
- Produces(HEADER 계약 그대로 — 이름·시그니처 불변):
  - `src/journey/card-data.ts`: `JourneyCardData` · `SuggestItem` · `loadJourneyCardData(db, paperId)`
  - `src/journey/queue.ts`: `JourneyQueueItem` · `JourneyQueue` · `loadJourneyQueue(db)`
  - `src/app/journey/journey-card.tsx`: `default JourneyCard({ data, variant, from, onDone?, primaryActionRef? })` — 계약의 4 prop은 그대로다. `primaryActionRef?: RefObject<HTMLButtonElement | null>`는 **선택 5번째**로, 한 편 모드의 Enter 키가 "지금 카드의 기본 버튼"을 누르기 위해 그 버튼에 붙는 ref다. 넘기지 않으면 카드 동작·렌더 결과가 완전히 같아 T5의 `collapsed`·`inline` 호출부는 무변이다.
  - `src/ops/status-data.ts`: `OpsQueueCounts = { citations: number; inbox: number; venue: number }`(`inbox = loadJourneyQueue(db).remaining`, `venue`는 `opsBadgeTotal` 합산 제외)
  - T5가 쓰는 것: `JourneyCard variant="collapsed"`(논문 페이지) · `loadJourneyCardData`·`loadJourneyQueue`(Home 정리 블록) · `card-style.tsx`
- 계약 추가·판정 요청(코디네이터 — 절 본문과 다르면 코디네이터 결정이 이긴다):
  - **D-T4-1 허브 "제안" 탭 인계(확정)**: `inbox-client.tsx` 삭제로 `NoteSuggestionCard`(구 export)와 `NoteSuggestionRow`(구 `inbox-data` 타입)의 소비자 `src/app/papers/[id]/paper-suggestions-{data.ts,tab.tsx}`가 끊긴다. T4는 **바이트 이동**만 한다(카드 → `papers/[id]/note-suggestion-card.tsx`, 타입 → `paper-suggestions-data.ts` 자체 선언). 단건 `/api/classify` 경로는 스펙 §10에서 유지되므로 이 태스크 시점의 동작은 불변. **탭 본문의 대체(suggest 단계 `JourneyCard variant="inline"`)와 `NoteSuggestionCard`·`NoteSuggestionRow`·구 로더의 삭제는 T5가 한다**(코디네이터 판정 R4). `papers/[id]/page.tsx`·`paper-tabs.tsx`는 T5 소유라 두 태스크가 같은 파일을 만지지 않는다. 따라서 T4의 완료 검문에는 `NoteSuggestionCard` 잔여 0을 넣지 **않는다** — 그 검문은 T5 몫이다.
  - **D-T4-2 `AREA_PALETTE` 인수**: `evolution.ts` 삭제로 `tests/graph/satellite-encoding.test.ts`의 색 충돌 계약 테스트가 import를 잃는다. 상수를 **`my-areas.ts`(팔레트 소유자, 주석이 이미 "HUE와 동기화"라 선언)로 옮기고** 테스트 import 1줄만 바꾼다. 색 값·`MY_AREA_SEED`·`LANE_HUE`는 무변(내 Area 층 무접촉 규율 유지 — 옮긴 것은 선언 위치뿐).
  - **D-T4-3 `proposeTasksForUnclassified` 삭제(확정)**: seed 분기에서 호출을 끊으면 src 소비자가 0이 되므로 함수도 지운다(코디네이터 판정 R4). `src/classify/my-areas.ts`의 정의 블록(:588 jsdoc ~ :710 닫는 중괄호)과 `tests/classify/my-areas.test.ts`의 해당 describe(:436~)를 **같은 커밋(D)에서** 함께 삭제한다. 논문 단건 경로 `proposeForPaper`는 존치한다 — `src/ingest/steps.ts`가 논문마다 부르고, 이 태스크의 분류 카드도 후보 행이 없을 때 그것을 멱등 호출한다(§4.C).
  - **D-T4-4 /inbox 파라미터 3종**: `?paper=<id>`(한 편 모드 — 기존 계약, `paper-next-action.ts`가 생산) · `?mode=focus`([차례로 처리] — 첫 항목부터) · **`?expand=<id>` 신설**(목록 안 인라인 펼침). 서버는 요청당 `loadJourneyCardData`를 **최대 1회**만 부른다(목록 N편 전량 카드 로드 금지 — 실측 103편). 기본(파라미터 없음)은 첫 항목이 펼쳐진 목록.
  - **D-T4-5 `WeeklySteps.evolution` 선택화**: 스텝 목록에서 빼되 `weekly-handler`·`job_runs` enum·`JOB_INTERVAL_DAYS.evolution`은 존치하라는 지시를 만족시키는 유일한 형태가 "타입에서 `?`, 핸들러에서 존재 가드"다. 과거 행·이력 화면 무영향(evolution은 `FRESHNESS_SOURCES` 밖이라 신선도 카드도 안 생긴다 — 실측 `src/ops/schedule.ts:46`).

---

- [ ] **Step 0: 기준선 실측**

```bash
git branch --show-current            # 기대: 이 사이클 브랜치(master면 중단·보고)
git status --short                   # 타 세션 미커밋 변경 확인 — 아래 어느 단계에서도 그 파일은 건드리지 않는다
npx tsc --noEmit -p .                # 기대: 0 오류(아니면 파일 목록 기록 후 보고)
npx vitest run --maxWorkers=4 2>&1 | tail -6   # 기대: T1~T3 반영된 전량 초록 — 실제 수 N0을 기록
ls src/journey src/app/journey 2>&1  # 기대: src/journey는 stage.ts·paper-name.ts 존재(T1·T3), src/app/journey는 없음(T4가 만든다)
grep -rn "JOURNEY_SUGGEST_KINDS" src/db/schema.ts   # 기대: T1이 심은 상수 1줄
```

---

#### 커밋 A — 로더 2(`src/journey/card-data.ts` · `src/journey/queue.ts`)

- [ ] **Step 1: 실패 테스트 — `loadJourneyCardData` 단계별 투영(PGlite)**

`tests/journey/card-data.test.ts` 신설.

```ts
/**
 * 여정 카드 데이터 로더(스펙 §4) — 단계 계산 뒤 **그 단계 데이터만** 투영한다는 계약의 핀.
 * 단계 규칙 자체는 getJourneyStage(T1 tests/journey/stage.test.ts)가 지킨다 — 여기는 투영만 본다:
 *   ① 없는 논문 → null ② repair 4필드 ③ confirm_meta의 저자 앞 3명·guessedTitle(firstPage)
 *   ④ classify의 paper_tasks 칩·후보 행·taskOptions 전체 + **후보 행이 없으면 proposeForPaper(멱등)로 만든다**
 *   ⑤ suggest의 묶음 순서·similar(concept만)·siblingCount(타 논문)·looksLikePaperName·autoLinked 3표 ⑥ done.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { loadJourneyCardData } from "@/journey/card-data";
import {
  papers, tasks, paperTasks, methods, paperMethods, benchmarks, paperBenchmarks,
  classifyInbox, authors, paperAuthors,
} from "@/db/schema";

const NIL = "00000000-0000-4000-8000-000000000000";

describe("loadJourneyCardData — 없는 논문", () => {
  it("null을 돌려준다(404 판단은 호출부 몫)", async () => {
    const db = await createTestDb();
    expect(await loadJourneyCardData(db, NIL)).toBeNull();
  });
});

describe("loadJourneyCardData — repair", () => {
  it("needs_review 논문은 복구 카드 4필드만 싣는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({
      title: "Stalled", status: "needs_review", arxivId: "2401.00001", pdfPath: null,
    }).returning();
    const data = await loadJourneyCardData(db, p.id);
    expect(data).toEqual({
      stage: "repair",
      paper: { id: p.id, title: "Stalled", status: "needs_review", arxivId: "2401.00001", hasPdf: false },
    });
  });

  it("pdf 없는 failed 논문도 repair다(status는 failed로 내려간다)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "Broken", status: "failed", pdfPath: null }).returning();
    const data = await loadJourneyCardData(db, p.id);
    expect(data?.stage).toBe("repair");
    if (data?.stage !== "repair") throw new Error("unreachable");
    expect(data.paper.status).toBe("failed");
    expect(data.paper.hasPdf).toBe(false);
  });
});

describe("loadJourneyCardData — confirm_meta", () => {
  it("제목 검색으로 붙은 미확인 메타는 저자 앞 3명·본문 추정 제목을 함께 싣는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({
      title: "Attention Is All You Need", status: "ready", pdfPath: "/x.pdf",
      metaSource: "title_match", metaConfirmedAt: null,
      publicationDate: "2017-06-12", venue: "NeurIPS", arxivId: "1706.03762", s2Id: "s2-1",
      firstPage: "Attention Is All You Need\nAshish Vaswani et al.",
    }).returning();
    const names = ["A", "B", "C", "D"];
    for (let i = 0; i < names.length; i++) {
      const [a] = await db.insert(authors).values({ name: names[i] }).returning();
      await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: i });
    }
    const data = await loadJourneyCardData(db, p.id);
    expect(data?.stage).toBe("confirm_meta");
    if (data?.stage !== "confirm_meta") throw new Error("unreachable");
    expect(data.paper.authors).toEqual(["A", "B", "C"]); // 앞 3명만(§4.B)
    expect(data.paper.year).toBe("2017");
    expect(data.paper.venue).toBe("NeurIPS");
    expect(data.paper.s2Id).toBe("s2-1");
    expect(data.paper.guessedTitle).toBe("Attention Is All You Need"); // guessTitle(firstPage)
  });
});

describe("loadJourneyCardData — classify", () => {
  it("현재 태스크 칩·후보 행·태스크 선택지 전체를 싣는다", async () => {
    const db = await createTestDb();
    const [t1] = await db.insert(tasks).values({ cwcId: "c1", name: "Language Modelling", slug: "language-modelling", level: 0 }).returning();
    const [t2] = await db.insert(tasks).values({ cwcId: "c2", name: "Attention", slug: "attention", level: 0 }).returning();
    const [p] = await db.insert(papers).values({
      title: "P", status: "ready", pdfPath: "/x.pdf", triageConfirmedAt: null,
    }).returning();
    await db.insert(paperTasks).values({ paperId: p.id, taskId: t1.id, isPrimary: true, source: "cwc" });
    const [card] = await db.insert(classifyInbox).values({
      kind: "unclassified_paper", status: "pending",
      payload: { paperId: p.id, candidateTaskId: t2.id, signal: "paper_methods" },
    }).returning();

    const data = await loadJourneyCardData(db, p.id);
    expect(data?.stage).toBe("classify");
    if (data?.stage !== "classify") throw new Error("unreachable");
    expect(data.tasks).toEqual([{ id: t1.id, name: "Language Modelling", slug: "language-modelling", isPrimary: true }]);
    expect(data.candidate).toEqual({ inboxId: card.id, taskId: t2.id, taskName: "Attention", signal: "paper_methods" });
    // taskOptions = 전체 태스크(datalist 검색용, 이름 오름차순 — 구 inbox-data 로직의 이전)
    expect(data.taskOptions.map((t) => t.name)).toEqual(["Attention", "Language Modelling"]);
  });

  it("후보 행이 없으면 proposeForPaper로 만들어 싣는다(§4.C — 멱등이라 두 번 열어도 한 행)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", pdfPath: "/x.pdf" }).returning();
    const data = await loadJourneyCardData(db, p.id);
    expect(data?.stage).toBe("classify");
    if (data?.stage !== "classify") throw new Error("unreachable");
    // 수집 중 예외로 unclassified_paper 행이 없던 논문도 카드가 후보를 갖는다 —
    // 없으면 [확인]이 400을 받아 [건너뛰기]밖에 못 하는 막다른 카드가 된다.
    expect(data.candidate).not.toBeNull();
    expect(data.candidate?.signal).toBe("fields_of_study");   // paperMethods 0 → fieldsOfStudy 신호
    expect(data.tasks).toEqual([]);
    await loadJourneyCardData(db, p.id);
    const rows = await db.select().from(classifyInbox).where(eq(classifyInbox.kind, "unclassified_paper"));
    expect(rows.length).toBe(1);
  });

  it("이미 처리한(pending 아닌) 후보 행이 있으면 다시 만들지 않고 candidate는 null이다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", pdfPath: "/x.pdf" }).returning();
    await db.insert(classifyInbox).values({
      kind: "unclassified_paper", status: "rejected",
      payload: { paperId: p.id, candidateTaskId: null, signal: "fields_of_study" },
    });
    const data = await loadJourneyCardData(db, p.id);
    expect(data?.stage).toBe("classify");
    if (data?.stage !== "classify") throw new Error("unreachable");
    expect(data.candidate).toBeNull();
    // proposeForPaper의 중복 가드는 status를 보지 않는다 — 거절한 후보를 되살리지 않는다.
    expect((await db.select().from(classifyInbox)).length).toBe(1);
  });
});

describe("loadJourneyCardData — suggest", () => {
  it("묶음 셋(개념·벤치마크·태스크)·유사 후보·형제 수·논문명 경고·자동 연결됨을 싣는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({
      title: "Titans: Learning to Memorize", status: "ready", pdfPath: "/x.pdf", triageConfirmedAt: new Date(),
    }).returning();
    const [other] = await db.insert(papers).values({
      title: "Other", status: "ready", pdfPath: "/y.pdf", triageConfirmedAt: new Date(),
    }).returning();
    // 유사 후보의 재료(active 개념 어휘)
    await db.insert(methods).values({ name: "Test Time Training", slug: "test-time-training", status: "active", origin: "cwc" });
    await db.insert(classifyInbox).values([
      { kind: "note_concept_link", status: "pending", payload: { paperId: p.id, slug: "test-time-train", reason: "본문 주장", quotes: ["q1", "q2"], isNew: true } },
      { kind: "note_concept_link", status: "pending", payload: { paperId: other.id, slug: "test-time-train", reason: "다른 논문도", quotes: [], isNew: true } },
      { kind: "note_benchmark_link", status: "pending", payload: { paperId: p.id, slug: "aime-2024", reason: "평가", quotes: [], isNew: true } },
      { kind: "note_task_link", status: "pending", payload: { paperId: p.id, slug: "titans", reason: "논문 이름", quotes: [], isNew: true } },
    ]);
    // 자동 연결됨(source='note_auto') 3표
    const [t] = await db.insert(tasks).values({ cwcId: "c1", name: "LM", slug: "lm", level: 0 }).returning();
    const [m] = await db.insert(methods).values({ name: "Adam", slug: "adam", status: "active", origin: "cwc" }).returning();
    const [b] = await db.insert(benchmarks).values({ name: "MMLU", slug: "mmlu", status: "active", origin: "cwc" }).returning();
    await db.insert(paperTasks).values({ paperId: p.id, taskId: t.id, isPrimary: false, source: "note_auto" });
    await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id, source: "note_auto" });
    await db.insert(paperBenchmarks).values({ paperId: p.id, benchmarkId: b.id, source: "note_auto" });
    // source가 note_auto가 아닌 링크는 "자동 연결됨"이 아니다(해제 대상 아님)
    const [m2] = await db.insert(methods).values({ name: "SGD", slug: "sgd", status: "active", origin: "cwc" }).returning();
    await db.insert(paperMethods).values({ paperId: p.id, methodId: m2.id, source: "cwc" });

    const data = await loadJourneyCardData(db, p.id);
    expect(data?.stage).toBe("suggest");
    if (data?.stage !== "suggest") throw new Error("unreachable");
    // 묶음 순서 고정: 개념 → 벤치마크 → 태스크(§4.D). 빈 묶음은 싣지 않는다.
    expect(data.groups.map((g) => g.kind)).toEqual(["note_concept_link", "note_benchmark_link", "note_task_link"]);
    const concept = data.groups[0].items[0];
    expect(concept.defaultName).toBe("Test Time Train");   // labelFromSlug 기본
    expect(concept.quotes).toEqual(["q1", "q2"]);
    expect(concept.similar.map((s) => s.slug)).toContain("test-time-training");
    expect(concept.siblingCount).toBe(1);                  // 같은 kind+slug pending의 **타 논문** 수
    expect(concept.looksLikePaperName).toBe(false);
    // 개념 외 채널은 similar를 붙이지 않는다(구 로더 판단 계승)
    expect(data.groups[1].items[0].similar).toEqual([]);
    expect(data.groups[1].items[0].siblingCount).toBe(0);
    // 논문 고유 이름 경고 — slug 토큰이 제목 첫 단어와 일치(T3 looksLikePaperName)
    expect(data.groups[2].items[0].looksLikePaperName).toBe(true);
    expect([...data.autoLinked].sort((a, b) => a.kind.localeCompare(b.kind))).toEqual([
      { kind: "benchmark", entityId: b.id, slug: "mmlu", name: "MMLU" },
      { kind: "concept", entityId: m.id, slug: "adam", name: "Adam" },
      { kind: "task", entityId: t.id, slug: "lm", name: "LM" },
    ]);
  });
});

describe("loadJourneyCardData — done", () => {
  it("네 단계 다 아니면 done(제목만)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({
      title: "Finished", status: "ready", pdfPath: "/x.pdf",
      metaSource: "arxiv_id", triageConfirmedAt: new Date(),
    }).returning();
    expect(await loadJourneyCardData(db, p.id)).toEqual({ stage: "done", paper: { id: p.id, title: "Finished" } });
  });
});
```

```bash
npx vitest run tests/journey/card-data.test.ts --maxWorkers=4
# 기대: 실패 — "Failed to resolve import @/journey/card-data"(모듈 없음)
```

- [ ] **Step 2: 구현 — `src/journey/card-data.ts`**

```ts
/**
 * 여정 카드 데이터 로더(스펙 §4) — 단계를 먼저 계산하고 **그 단계가 쓰는 것만** 투영한다.
 *
 * 왜 단계별 분기인가: 카드 4종은 서로 다른 재료를 쓴다(복구=상태·arXiv / 메타=서지·본문 추정 제목 /
 * 분류=태스크 칩·후보·선택지 / 정리=제안 묶음·유사·형제·자동 링크). 한 덩어리로 전부 싣으면 논문
 * 페이지·Home·인박스가 매번 4배를 읽는다. 단계 규칙은 여기 적지 않는다 — getJourneyStage(T1) 한 원천.
 *
 * 쓰기는 한 군데뿐이다: classify 단계에서 후보 행이 없을 때의 proposeForPaper(멱등 — §4.C). 로더가
 * 쓰는 것은 예외적이지만, 그 행이 없으면 카드가 아무 것도 확인할 수 없는 막다른 카드가 된다.
 *
 * 서버 전용(drizzle 값 import). 클라 카드(app/journey/*)는 여기서 **타입만** 가져간다.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  papers, paperAuthors, authors, tasks, paperTasks, methods, paperMethods, benchmarks, paperBenchmarks,
  classifyInbox, JOURNEY_SUGGEST_KINDS,
} from "@/db/schema";
import { getJourneyStage } from "@/journey/stage";
import { looksLikePaperName } from "@/journey/paper-name";
import { proposeForPaper } from "@/classify/my-areas";
import { guessTitle } from "@/ingest/firstpage";
import { attachSimilarConcepts } from "@/notes/attach-similar-concepts";
import { labelFromSlug } from "@/notes/label-from-slug";

export type SuggestItem = {
  id: string;
  slug: string;
  defaultName: string;
  reason: string;
  quotes: string[];
  isNew: boolean;
  similar: Array<{ slug: string; name: string }>;
  looksLikePaperName: boolean;
  siblingCount: number;
};

export type JourneyCardData =
  | { stage: "repair"; paper: { id: string; title: string | null; status: "needs_review" | "failed"; arxivId: string | null; hasPdf: boolean } }
  | { stage: "confirm_meta"; paper: { id: string; title: string | null; authors: string[]; year: string | null; venue: string | null; arxivId: string | null; s2Id: string | null; guessedTitle: string | null } }
  | { stage: "classify"; paper: { id: string; title: string | null }; tasks: Array<{ id: string; name: string; slug: string; isPrimary: boolean }>; candidate: { inboxId: string; taskId: string | null; taskName: string | null; signal: string | null } | null; taskOptions: Array<{ id: string; name: string; slug: string }> }
  | { stage: "suggest"; paper: { id: string; title: string | null }; groups: Array<{ kind: "note_concept_link" | "note_benchmark_link" | "note_task_link"; items: SuggestItem[] }>; autoLinked: Array<{ kind: "task" | "concept" | "benchmark"; entityId: string; slug: string; name: string }> }
  | { stage: "done"; paper: { id: string; title: string | null } };

/** 묶음 순서는 계약이다(§4.D 표기 순서: 새 개념 → 새 벤치마크 → 태스크 링크). 빈 묶음은 싣지 않는다. */
const GROUP_ORDER = ["note_concept_link", "note_benchmark_link", "note_task_link"] as const;

type SuggestPayload = { paperId: string; slug: string; reason?: string; quotes?: string[]; isNew?: boolean };

export async function loadJourneyCardData(db: Db, paperId: string): Promise<JourneyCardData | null> {
  const [paper] = await db
    .select({
      id: papers.id, title: papers.title, status: papers.status, pdfPath: papers.pdfPath,
      arxivId: papers.arxivId, s2Id: papers.s2Id, venue: papers.venue, publicationDate: papers.publicationDate,
      firstPage: papers.firstPage,
      metaSource: papers.metaSource, metaConfirmedAt: papers.metaConfirmedAt, triageConfirmedAt: papers.triageConfirmedAt,
    })
    .from(papers)
    .where(eq(papers.id, paperId));
  if (!paper) return null;

  // 제안 pending은 전량 1방으로 읽는다 — 이 논문 몫(단계 판정·묶음)과 **타 논문 형제 수**가 같은 재료다
  // (§4.D "다른 논문 N편도 제안"). 실측 규모 수백 행(§2)이라 전량 로드가 상관 서브쿼리보다 싸다.
  const pendingAll = await db
    .select({ id: classifyInbox.id, kind: classifyInbox.kind, payload: classifyInbox.payload, createdAt: classifyInbox.createdAt })
    .from(classifyInbox)
    .where(and(eq(classifyInbox.status, "pending"), inArray(classifyInbox.kind, [...JOURNEY_SUGGEST_KINDS])))
    .orderBy(asc(classifyInbox.createdAt));
  const mine = pendingAll.filter((r) => (r.payload as SuggestPayload)?.paperId === paperId);

  const stage = getJourneyStage({
    status: paper.status,
    pdfPath: paper.pdfPath,
    metaSource: paper.metaSource,
    metaConfirmedAt: paper.metaConfirmedAt,
    triageConfirmedAt: paper.triageConfirmedAt,
    pendingSuggestionCount: mine.length,
  });

  if (stage === "repair") {
    return {
      stage: "repair",
      paper: {
        id: paper.id, title: paper.title,
        // repair는 status 둘 외에 "ready인데 pdf가 없는" 갈래도 포함한다(§3.1) — 카드 어휘는 둘뿐이라
        // failed가 아니면 "메타 미해소"로 내린다(구 inbox-client ④ 행의 표기와 같은 뜻).
        status: paper.status === "failed" ? "failed" : "needs_review",
        arxivId: paper.arxivId, hasPdf: paper.pdfPath != null,
      },
    };
  }

  if (stage === "confirm_meta") {
    const authorRows = await db
      .select({ name: authors.name, position: paperAuthors.position })
      .from(paperAuthors)
      .innerJoin(authors, eq(authors.id, paperAuthors.authorId))
      .where(eq(paperAuthors.paperId, paperId))
      .orderBy(asc(paperAuthors.position));
    return {
      stage: "confirm_meta",
      paper: {
        id: paper.id, title: paper.title,
        authors: authorRows.slice(0, 3).map((r) => r.name),
        year: paper.publicationDate ? paper.publicationDate.slice(0, 4) : null,
        // venue는 **원문 문자열**이다(정본 약칭이 아니라): 이 카드가 묻는 것은 "붙은 메타가 이 논문의
        // 것인가"이고, 그 판단 재료는 방금 붙은 원문이다(venueLabel은 확정 뒤 화면들의 몫).
        venue: paper.venue,
        arxivId: paper.arxivId, s2Id: paper.s2Id,
        guessedTitle: paper.firstPage ? guessTitle(paper.firstPage) : null,
      },
    };
  }

  if (stage === "classify") {
    const taskRows = await db
      .select({ id: tasks.id, name: tasks.name, slug: tasks.slug, isPrimary: paperTasks.isPrimary })
      .from(paperTasks)
      .innerJoin(tasks, eq(tasks.id, paperTasks.taskId))
      .where(eq(paperTasks.paperId, paperId));
    // 후보 행(구 unclassified_paper 카드의 payload). 행이 **없으면 여기서 만든다**(§4.C 마지막 줄):
    // 수집 중 예외로 steps.ts의 proposeForPaper가 건너뛰어진 논문은 후보도 태스크도 없어 카드가
    // [확인] 400 → [건너뛰기]밖에 못 하는 막다른 카드가 된다. proposeForPaper는 같은 paperId의
    // unclassified_paper 행이 있으면 no-op이라(status 무관) 카드를 열 때마다 불러도 중복이 생기지 않고,
    // 사람이 거절해 둔 후보를 되살리지도 않는다.
    const loadCandidateRow = async () => {
      const rows = await db
        .select({ id: classifyInbox.id, payload: classifyInbox.payload })
        .from(classifyInbox)
        .where(and(eq(classifyInbox.status, "pending"), eq(classifyInbox.kind, "unclassified_paper")))
        .orderBy(asc(classifyInbox.createdAt));
      return rows.filter((r) => (r.payload as { paperId?: string })?.paperId === paperId)[0] ?? null;
    };
    let candRow = await loadCandidateRow();
    if (!candRow) {
      await proposeForPaper(db, paperId);
      candRow = await loadCandidateRow();
    }
    // 태스크 선택지 전체(datalist 검색) — 구 inbox-data.taskOptions 로직의 이전(이름 오름차순).
    const allTasks = await db.select({ id: tasks.id, name: tasks.name, slug: tasks.slug }).from(tasks);
    const taskOptions = [...allTasks].sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
    const nameById = new Map(allTasks.map((t) => [t.id, t.name] as const));
    const candPayload = candRow ? (candRow.payload as { candidateTaskId?: string | null; signal?: string | null }) : null;
    const candidateTaskId = candPayload?.candidateTaskId ?? null;
    return {
      stage: "classify",
      paper: { id: paper.id, title: paper.title },
      tasks: taskRows.map((r) => ({ id: r.id, name: r.name, slug: r.slug, isPrimary: r.isPrimary })),
      candidate: candRow
        ? {
            inboxId: candRow.id,
            taskId: candidateTaskId,
            taskName: candidateTaskId ? (nameById.get(candidateTaskId) ?? null) : null,
            signal: candPayload?.signal ?? null,
          }
        : null,
      taskOptions,
    };
  }

  if (stage === "suggest") {
    // 형제 수: 같은 kind+slug의 pending 중 **다른 논문**의 것(논문 단위로 셈 — 한 논문이 같은 slug를
    // 두 번 내도 1편이다). §4.D "다른 논문 N편도 제안"의 정확한 뜻.
    const siblingPapers = new Map<string, Set<string>>();
    for (const r of pendingAll) {
      const pl = r.payload as SuggestPayload;
      if (!pl?.slug || !pl?.paperId) continue;
      const key = `${r.kind}:${pl.slug}`;
      const set = siblingPapers.get(key) ?? new Set<string>();
      set.add(pl.paperId);
      siblingPapers.set(key, set);
    }
    const toItem = (r: (typeof mine)[number]): SuggestItem => {
      const pl = r.payload as SuggestPayload;
      const others = siblingPapers.get(`${r.kind}:${pl.slug}`);
      return {
        id: r.id,
        slug: pl.slug,
        defaultName: labelFromSlug(pl.slug),
        reason: pl.reason ?? "",
        quotes: Array.isArray(pl.quotes) ? pl.quotes : [],
        isNew: pl.isNew === true,
        similar: [],
        looksLikePaperName: looksLikePaperName(pl.slug, paper.title),
        siblingCount: others ? [...others].filter((id) => id !== paperId).length : 0,
      };
    };
    const groups: Array<{ kind: (typeof GROUP_ORDER)[number]; items: SuggestItem[] }> = [];
    for (const kind of GROUP_ORDER) {
      const items = mine.filter((r) => r.kind === kind).map(toItem);
      if (items.length === 0) continue; // 빈 묶음 헤더 금지(paper-suggestions-tab 관례)
      groups.push({
        kind,
        // 유사 기존 개념은 concept 채널에만 붙인다(태스크=CWC 고정 어휘 · 벤치마크=결정론 dedup·hfId 앵커
        // — 구 inbox-data.ts의 같은 판단). 공통 헬퍼 재사용(중복 구현 금지).
        items: kind === "note_concept_link" ? await attachSimilarConcepts(db, items) : items,
      });
    }
    const [autoTasks, autoConcepts, autoBenchmarks] = await Promise.all([
      db.select({ entityId: tasks.id, slug: tasks.slug, name: tasks.name })
        .from(paperTasks).innerJoin(tasks, eq(tasks.id, paperTasks.taskId))
        .where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.source, "note_auto"))),
      db.select({ entityId: methods.id, slug: methods.slug, name: methods.name })
        .from(paperMethods).innerJoin(methods, eq(methods.id, paperMethods.methodId))
        .where(and(eq(paperMethods.paperId, paperId), eq(paperMethods.source, "note_auto"))),
      db.select({ entityId: benchmarks.id, slug: benchmarks.slug, name: benchmarks.name })
        .from(paperBenchmarks).innerJoin(benchmarks, eq(benchmarks.id, paperBenchmarks.benchmarkId))
        .where(and(eq(paperBenchmarks.paperId, paperId), eq(paperBenchmarks.source, "note_auto"))),
    ]);
    return {
      stage: "suggest",
      paper: { id: paper.id, title: paper.title },
      groups,
      // 세 표를 따로 묻는 이유: 링크 표의 `source` 컬럼 좌표는 ENTITY_KIND_TABLES(공통 좌표표)에 없다
      // (그 표는 id·slug·quotes까지만 든다) — 좌표가 없는 것을 있는 척 우회하지 않는다.
      autoLinked: [
        ...autoTasks.map((r) => ({ kind: "task" as const, ...r })),
        ...autoConcepts.map((r) => ({ kind: "concept" as const, ...r })),
        ...autoBenchmarks.map((r) => ({ kind: "benchmark" as const, ...r })),
      ],
    };
  }

  return { stage: "done", paper: { id: paper.id, title: paper.title } };
}
```

```bash
npx vitest run tests/journey/card-data.test.ts --maxWorkers=4   # 기대: 9 tests passed
npx tsc --noEmit -p .                                           # 기대: 0 오류
```

- [ ] **Step 3: 실패 테스트 — `loadJourneyQueue` 정렬·노트 대기·흡수 알림(PGlite)**

`tests/journey/queue.test.ts` 신설.

```ts
/**
 * 여정 큐 로더(스펙 §6.1) — 목록 1방 + 단계 계산의 핀.
 *   ① 정렬은 단계 순(repair<confirm_meta<classify<suggest) → createdAt 오름차순
 *   ② done이면서 노트 없음/구버전은 **items가 아니라 awaitingNotes**(남은 수 N에 안 센다)
 *   ③ 흡수 알림은 미확인(acknowledged_at null)만 ④ remaining === items.length
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { loadJourneyQueue } from "@/journey/queue";
import { papers, paperNotes, paperEvents, classifyInbox } from "@/db/schema";
// 구 심볼을 그대로 쓴다(이름 정리는 T7 단독) — T7의 일괄 치환이 이 import와 아래 사용처를
// SUGGEST_PROMPT_VERSION으로 바꾼다. 값(h1-6→h1-7 상향)은 상수를 참조하므로 이 테스트에 무해하다.
import { PASS_B_VERSION } from "@/notes/prompts";

const T = (iso: string) => new Date(iso);

describe("loadJourneyQueue — 정렬·남은 수", () => {
  it("단계 순 → 도착 순으로 줄을 세우고 done 논문은 빠진다", async () => {
    const db = await createTestDb();
    const [sug] = await db.insert(papers).values({
      title: "suggest", status: "ready", pdfPath: "/a.pdf", triageConfirmedAt: T("2026-09-01T00:00:00Z"),
      createdAt: T("2026-09-01T00:00:00Z"),
    }).returning();
    await db.insert(classifyInbox).values({
      kind: "note_concept_link", status: "pending", payload: { paperId: sug.id, slug: "x", reason: "", quotes: [], isNew: true },
    });
    const [cls1] = await db.insert(papers).values({
      title: "classify-old", status: "ready", pdfPath: "/b.pdf", createdAt: T("2026-09-02T00:00:00Z"),
    }).returning();
    const [cls2] = await db.insert(papers).values({
      title: "classify-new", status: "ready", pdfPath: "/c.pdf", createdAt: T("2026-09-03T00:00:00Z"),
    }).returning();
    const [meta] = await db.insert(papers).values({
      title: "meta", status: "ready", pdfPath: "/d.pdf", metaSource: "title_match", createdAt: T("2026-09-04T00:00:00Z"),
    }).returning();
    const [rep] = await db.insert(papers).values({
      title: "repair", status: "needs_review", createdAt: T("2026-09-05T00:00:00Z"),
    }).returning();
    await db.insert(papers).values({
      title: "done", status: "ready", pdfPath: "/e.pdf", metaSource: "arxiv_id",
      triageConfirmedAt: T("2026-09-01T00:00:00Z"), createdAt: T("2026-08-01T00:00:00Z"),
    });

    const q = await loadJourneyQueue(db);
    expect(q.items.map((i) => [i.paperId, i.stage])).toEqual([
      [rep.id, "repair"],
      [meta.id, "confirm_meta"],
      [cls1.id, "classify"],
      [cls2.id, "classify"],
      [sug.id, "suggest"],
    ]);
    expect(q.remaining).toBe(5);
    expect(q.items[0].title).toBe("repair");
  });
});

describe("loadJourneyQueue — 노트 대기(표시 전용 보조 상태)", () => {
  it("done이면서 노트가 없거나 suggest 버전이 낡으면 awaitingNotes로만 보이고 남은 수에 안 센다", async () => {
    const db = await createTestDb();
    const mk = async (title: string) =>
      (await db.insert(papers).values({
        title, status: "ready", pdfPath: `/${title}.pdf`, metaSource: "arxiv_id", triageConfirmedAt: T("2026-09-01T00:00:00Z"),
      }).returning())[0];
    const noNote = await mk("no-note");
    const stale = await mk("stale");
    const fresh = await mk("fresh");
    const base = { sections: {}, signals: {}, contextSnapshot: {}, model: "m", promptVersion: "p" };
    await db.insert(paperNotes).values({ paperId: stale.id, ...base, sourceHash: "h1", passBVersion: "ancient" });
    await db.insert(paperNotes).values({ paperId: fresh.id, ...base, sourceHash: "h2", passBVersion: PASS_B_VERSION });

    const q = await loadJourneyQueue(db);
    expect(q.items).toEqual([]);
    expect(q.remaining).toBe(0);
    expect(q.awaitingNotes.map((a) => a.paperId).sort()).toEqual([noNote.id, stale.id].sort());
    expect(q.awaitingNotes.some((a) => a.paperId === fresh.id)).toBe(false);
  });

  it("아직 여정 중인 논문은 노트가 없어도 awaitingNotes가 아니다(단계 카드가 먼저다)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "classify", status: "ready", pdfPath: "/a.pdf" }).returning();
    const q = await loadJourneyQueue(db);
    expect(q.items.map((i) => i.paperId)).toEqual([p.id]);
    expect(q.awaitingNotes).toEqual([]);
  });
});

describe("loadJourneyQueue — 흡수 알림", () => {
  it("미확인 absorbed_duplicate만 싣는다(닫은 것·다른 kind는 제외)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({
      title: "Survivor", status: "ready", pdfPath: "/a.pdf", metaSource: "arxiv_id", triageConfirmedAt: T("2026-09-01T00:00:00Z"),
    }).returning();
    const [open] = await db.insert(paperEvents).values({
      paperId: p.id, kind: "absorbed_duplicate", title: "중복 흡수",
      detail: { uploadedAt: "2026-09-18T10:00:00.000Z", via: "arxiv_id" },
    }).returning();
    await db.insert(paperEvents).values({
      paperId: p.id, kind: "absorbed_duplicate", title: "이미 닫음",
      detail: { uploadedAt: "2026-09-17T10:00:00.000Z", via: "s2_id" }, acknowledgedAt: new Date(),
    });
    await db.insert(paperEvents).values({ paperId: p.id, kind: "venue_change", title: "게재처 변경" });

    const q = await loadJourneyQueue(db);
    expect(q.absorbedNotices).toEqual([
      { eventId: open.id, paperId: p.id, title: "Survivor", uploadedAt: new Date("2026-09-18T10:00:00.000Z") },
    ]);
  });
});
```

```bash
npx vitest run tests/journey/queue.test.ts --maxWorkers=4
# 기대: 실패 — "Failed to resolve import @/journey/queue"
```

- [ ] **Step 4: 구현 — `src/journey/queue.ts`**

```ts
/**
 * 여정 큐 로더(스펙 §6.1) — "아직 안 끝난 논문 목록"의 단일 원천.
 *
 * 비용 설계: papers 투영 1방(+노트 left join) + pending 카드 수 group by 1방. 논문마다 카드를 읽지
 * 않는다(카드 데이터는 화면이 펼친 한 편만 loadJourneyCardData로 읽는다 — §6.1 D-T4-4).
 * 단계 규칙·노트 대기 술어는 여기 적지 않는다 — getJourneyStage·isAwaitingNotes(T1) 한 원천.
 *
 * 소비처: /inbox(목록) · nav 뱃지·/status(loadOpsQueueCounts) · Home 정리 블록(T5).
 */
import { and, asc, count, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, paperNotes, paperEvents, classifyInbox, JOURNEY_SUGGEST_KINDS } from "@/db/schema";
import { getJourneyStage, isAwaitingNotes, type JourneyStage } from "@/journey/stage";
import { PASS_B_VERSION } from "@/notes/prompts";

export type JourneyQueueItem = { paperId: string; title: string | null; stage: Exclude<JourneyStage, "done">; createdAt: Date };
export type JourneyQueue = {
  items: JourneyQueueItem[];
  awaitingNotes: Array<{ paperId: string; title: string | null }>;
  absorbedNotices: Array<{ eventId: string; paperId: string; title: string | null; uploadedAt: Date }>;
  remaining: number;
};

/** 목록 정렬의 첫 키 — 단계 순서는 스펙 §3.1 고정 순서다(화면이 임의로 바꾸지 않는다). */
const STAGE_RANK: Record<Exclude<JourneyStage, "done">, number> = {
  repair: 0, confirm_meta: 1, classify: 2, suggest: 3,
};

export async function loadJourneyQueue(db: Db): Promise<JourneyQueue> {
  const rows = await db
    .select({
      id: papers.id, title: papers.title, status: papers.status, pdfPath: papers.pdfPath,
      metaSource: papers.metaSource, metaConfirmedAt: papers.metaConfirmedAt,
      triageConfirmedAt: papers.triageConfirmedAt, createdAt: papers.createdAt,
      noteId: paperNotes.paperId, suggestVersion: paperNotes.passBVersion,
    })
    .from(papers)
    .leftJoin(paperNotes, eq(paperNotes.paperId, papers.id));

  // 논문별 pending 제안 수 — payload->>'paperId' group by 1방(R13 jsonb 스캔의 그 경로. 승격이
  // 필요해지면 schema 도크의 G2 처방(paperId 컬럼 승격)이 그대로 이 쿼리를 대체한다).
  const paperIdExpr = sql<string>`${classifyInbox.payload}->>'paperId'`;
  const counts = await db
    .select({ paperId: paperIdExpr, n: count() })
    .from(classifyInbox)
    .where(and(eq(classifyInbox.status, "pending"), inArray(classifyInbox.kind, [...JOURNEY_SUGGEST_KINDS])))
    .groupBy(paperIdExpr);
  const pendingOf = new Map(counts.map((r) => [r.paperId, Number(r.n)] as const));

  const items: JourneyQueueItem[] = [];
  const awaitingNotes: Array<{ paperId: string; title: string | null }> = [];
  for (const r of rows) {
    const stage = getJourneyStage({
      status: r.status,
      pdfPath: r.pdfPath,
      metaSource: r.metaSource,
      metaConfirmedAt: r.metaConfirmedAt,
      triageConfirmedAt: r.triageConfirmedAt,
      pendingSuggestionCount: pendingOf.get(r.id) ?? 0,
    });
    if (stage === "done") {
      if (isAwaitingNotes({ stage, hasNote: r.noteId != null, suggestVersion: r.suggestVersion, currentSuggestVersion: PASS_B_VERSION })) {
        awaitingNotes.push({ paperId: r.id, title: r.title });
      }
      continue;
    }
    items.push({ paperId: r.id, title: r.title, stage, createdAt: r.createdAt });
  }
  items.sort((a, b) => STAGE_RANK[a.stage] - STAGE_RANK[b.stage] || a.createdAt.getTime() - b.createdAt.getTime());

  const noticeRows = await db
    .select({ eventId: paperEvents.id, paperId: paperEvents.paperId, title: papers.title, detail: paperEvents.detail, createdAt: paperEvents.createdAt })
    .from(paperEvents)
    .innerJoin(papers, eq(papers.id, paperEvents.paperId))
    .where(and(eq(paperEvents.kind, "absorbed_duplicate"), isNull(paperEvents.acknowledgedAt)))
    .orderBy(asc(paperEvents.createdAt));
  const absorbedNotices = noticeRows.map((r) => {
    const raw = (r.detail as { uploadedAt?: string } | null)?.uploadedAt;
    const parsed = raw ? new Date(raw) : null;
    return {
      eventId: r.eventId, paperId: r.paperId, title: r.title,
      // detail은 jsonb(문자열로 착지) — 못 읽으면 이벤트 시각으로 폴백한다(알림을 통째로 잃지 않게).
      uploadedAt: parsed && !Number.isNaN(parsed.getTime()) ? parsed : r.createdAt,
    };
  });

  return { items, awaitingNotes, absorbedNotices, remaining: items.length };
}
```

```bash
npx vitest run tests/journey --maxWorkers=4   # 기대: card-data 9 + queue 4 전부 passed
npx tsc --noEmit -p .                         # 기대: 0 오류
```

- [ ] **Step 5: 커밋 A**

```bash
mkdir -p .superpowers/sdd/2026-09-19-inbox-journey
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T4-1.txt <<'EOF'
feat(journey): 카드 데이터·여정 큐 로더 — 단계별 투영과 목록 1방

- src/journey/card-data.ts: loadJourneyCardData — getJourneyStage(T1) 뒤 그 단계 재료만 투영
  (repair 4필드 / confirm_meta 저자 앞 3명·guessTitle / classify 칩·후보·taskOptions /
   suggest 묶음 3·similar(concept만)·siblingCount(타 논문)·looksLikePaperName·note_auto 링크)
  classify 분기는 pending unclassified_paper 행이 없을 때 proposeForPaper를 멱등 호출한다(스펙 §4.C) —
  그 행이 없으면 태스크 0개 논문의 카드가 [건너뛰기]밖에 못 하는 막다른 카드가 된다
- src/journey/queue.ts: loadJourneyQueue — papers 1방 + pending group by, 단계 순 정렬,
  awaitingNotes(isAwaitingNotes)·absorbedNotices(미확인)·remaining
- tests/journey/{card-data,queue}.test.ts (PGlite)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git add src/journey/card-data.ts src/journey/queue.ts tests/journey/card-data.test.ts tests/journey/queue.test.ts
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T4-1.txt
```
(커밋 메시지 파일 5개는 전부 `.superpowers/sdd/2026-09-19-inbox-journey/cm-T4-<1..5>.txt`에 둔다. `.superpowers/`는 커밋 금지 경로라 `git add`에 **넣지 않는다** — 위 4경로만 스테이징된다.)

---

#### 커밋 B — 카드 4종 · 키 훅 · 순수 본문 조립

- [ ] **Step 6: 실패 테스트 — 카드 렌더 4 variant · 제안 본문 조립 · 키 판정**

`tests/home/journey-card-render.test.tsx` 신설.

```tsx
/**
 * JourneyCard 정적 렌더(entity-feed-render.test.tsx 기법 — renderToStaticMarkup + AppRouterContext 스텁).
 * 잡는 계약:
 *   ① 단계 4종이 각자 카드를 그린다(라우팅 표가 죽으면 빈 카드가 조용히 뜬다)
 *   ② variant 3종 — collapsed는 제목 줄 + 펼치기만, focus는 큰 카드, inline은 펼친 카드
 *   ③ 제안 카드의 표시 요소 전부(체크박스 기본 켬·표시명·이유·유사 칩·경고·형제 수·자동 연결됨·버튼 라벨)
 *   ④ [정리 완료]가 보내는 **본문**(순수 buildSuggestionBatchBody) — 체크 해제는 아무것도 안 보내고,
 *      유사 칩 override는 approve 항목의 slug로 간다(§4.D).
 * 상호작용(클릭) 자체는 node 환경이라 재현하지 않는다 — 그래서 본문 조립을 순수 함수로 갈라 둔다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import JourneyCard from "@/app/journey/journey-card";
import { buildSuggestionBatchBody, initialSuggestState, toggleItem, setOverrideSlug, setDisplayName, checkedCount } from "@/app/journey/suggest-body";
import type { JourneyCardData } from "@/journey/card-data";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;

const render = (data: JourneyCardData, variant: "inline" | "focus" | "collapsed") =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <JourneyCard data={data} variant={variant} from="/inbox" />
    </AppRouterContext.Provider>,
  );

const repair: JourneyCardData = {
  stage: "repair",
  paper: { id: "p1", title: "Stalled Paper", status: "needs_review", arxivId: null, hasPdf: true },
};
const repairNoPdf: JourneyCardData = {
  stage: "repair",
  paper: { id: "p0", title: "No Body", status: "needs_review", arxivId: null, hasPdf: false },
};
const meta: JourneyCardData = {
  stage: "confirm_meta",
  paper: {
    id: "p2", title: "Attention Is All You Need", authors: ["A", "B", "C"], year: "2017",
    venue: "NeurIPS", arxivId: "1706.03762", s2Id: "s2-1", guessedTitle: "Attention Is All You Need",
  },
};
const classify: JourneyCardData = {
  stage: "classify",
  paper: { id: "p3", title: "P3" },
  tasks: [{ id: "t1", name: "Language Modelling", slug: "language-modelling", isPrimary: true }],
  candidate: { inboxId: "i1", taskId: "t2", taskName: "Attention", signal: "paper_methods" },
  taskOptions: [{ id: "t1", name: "Language Modelling", slug: "language-modelling" }, { id: "t2", name: "Attention", slug: "attention" }],
};
const suggest: JourneyCardData = {
  stage: "suggest",
  paper: { id: "p4", title: "Titans: Learning to Memorize" },
  groups: [
    {
      kind: "note_concept_link",
      items: [{
        id: "s1", slug: "test-time-train", defaultName: "Test Time Train", reason: "본문 주장",
        quotes: ["첫째 인용", "둘째 인용"], isNew: true,
        similar: [{ slug: "test-time-training", name: "Test Time Training" }],
        looksLikePaperName: false, siblingCount: 2,
      }],
    },
    {
      kind: "note_task_link",
      items: [{
        id: "s2", slug: "titans", defaultName: "Titans", reason: "논문 이름", quotes: [], isNew: true,
        similar: [], looksLikePaperName: true, siblingCount: 0,
      }],
    },
  ],
  autoLinked: [{ kind: "concept", entityId: "m1", slug: "adam", name: "Adam" }],
};

describe("JourneyCard — 단계 4종", () => {
  it("repair: 본문이 있으면 재해소 손잡이(arXiv 입력)가 선다", () => {
    const html = render(repair, "inline");
    expect(html).toContain("Stalled Paper");
    expect(html).toContain("메타 미해소");
    expect(html).toContain("arXiv ID");
  });

  it("repair: 본문이 없으면 업로드만 낸다(재해소로는 풀리지 않는다)", () => {
    // pdf_path가 없는 논문은 status가 ready여도 repair다(§3.1). 그 상태에서 재해소를 누르면
    // 실패 잡이 없어 404가 돌아온다 — 화면이 아예 그 손잡이를 내지 않는 것이 정답이다.
    const html = render(repairNoPdf, "inline");
    expect(html).toContain("본문(PDF)이 없습니다");
    expect(html).toContain("PDF 업로드");
    expect(html).not.toContain("arXiv ID");
  });

  it("confirm_meta: 서지 + 본문 추정 제목 + [맞음]·[다른 논문]", () => {
    const html = render(meta, "inline");
    expect(html).toContain("A, B, C");
    expect(html).toContain("2017");
    expect(html).toContain("NeurIPS");
    expect(html).toContain("본문 추정 제목");
    expect(html).toContain("맞음");
    expect(html).toContain("다른 논문");
  });

  it("classify: 현재 태스크 라디오·후보·왜 보는가 한 줄·[확인]·[건너뛰기]", () => {
    const html = render(classify, "inline");
    expect(html).toContain("Language Modelling");
    expect(html).toContain("Attention");     // 후보 + datalist
    expect(html).toContain("왜 보는가");
    expect(html).toContain("확인");
    expect(html).toContain("건너뛰기");
  });

  it("suggest: 표시 요소 전부(§4.D)", () => {
    const html = render(suggest, "inline");
    expect(html).toContain("test-time-train");
    expect(html).toContain('value="Test Time Train"');       // 표시명 입력 기본값
    expect(html).toContain("checked=\"\"");                   // 체크박스 기본 켬
    expect(html).toContain("본문 주장");
    expect(html).toContain("첫째 인용");
    expect(html).not.toContain("둘째 인용");                   // 인용 1개, 펼쳐야 2개
    expect(html).toContain("test-time-training");             // 유사 칩
    expect(html).toContain("논문 고유 이름으로 보임");            // 경고
    expect(html).toContain("다른 논문 2편도 제안");
    expect(html).toContain("자동 연결됨");
    expect(html).toContain("해제");
    expect(html).toContain("정리 완료(체크 2)");
    expect(html).toContain("같은 제안을 낸 다른 논문도 함께");    // withSiblings 체크(기본 켬)
  });
});

describe("JourneyCard — variant 3종", () => {
  it("collapsed는 제목 줄과 펼치기만이다(본문 손잡이 없음)", () => {
    const html = render(classify, "collapsed");
    expect(html).toContain("P3");
    expect(html).toContain("펼치기");
    expect(html).not.toContain("왜 보는가");
  });

  it("focus는 큰 카드로 본문을 편다(collapsed와 다른 화면)", () => {
    const html = render(classify, "focus");
    expect(html).toContain("왜 보는가");
    expect(html).not.toContain("펼치기");
  });

  it("done 단계는 아무것도 그리지 않는다(큐에서 사라진 논문)", () => {
    expect(render({ stage: "done", paper: { id: "p9", title: "F" } }, "inline")).toBe("");
  });
});

describe("buildSuggestionBatchBody — [정리 완료]가 보내는 본문", () => {
  const state0 = initialSuggestState(suggest);

  it("기본(전부 체크·override 없음): approve 2건, reject·unlink 0건, withSiblings 켬", () => {
    expect(checkedCount(state0)).toBe(2);
    expect(buildSuggestionBatchBody(suggest, state0)).toEqual({
      paperId: "p4",
      approve: [{ id: "s1" }, { id: "s2" }],
      reject: [],
      unlink: [],
      withSiblings: true,
    });
  });

  it("체크 해제한 항목은 본문에서 통째로 빠진다(pending 유지 — 거절 아님)", () => {
    const body = buildSuggestionBatchBody(suggest, toggleItem(state0, "s2"));
    expect(body.approve).toEqual([{ id: "s1" }]);
    expect(body.reject).toEqual([]);
  });

  it("유사 칩 override와 표시명 수정은 approve 항목의 slug·name으로 간다(기본값과 같으면 안 보낸다)", () => {
    const s1 = setOverrideSlug(state0, "s1", "test-time-training");
    expect(buildSuggestionBatchBody(suggest, s1).approve[0]).toEqual({ id: "s1", slug: "test-time-training" });
    const s2 = setDisplayName(s1, "s1", "테스트 타임 훈련");
    expect(buildSuggestionBatchBody(suggest, s2).approve[0]).toEqual({
      id: "s1", slug: "test-time-training", name: "테스트 타임 훈련",
    });
    // 기본값 그대로면 override 키를 싣지 않는다(구 카드의 "바이트 단위 동일" 관례 계승)
    expect(buildSuggestionBatchBody(suggest, setDisplayName(state0, "s2", "Titans")).approve[1]).toEqual({ id: "s2" });
  });

  it("자동 연결 해제는 unlink로, 명시 거절은 reject로 간다(둘은 다른 손잡이다)", () => {
    const s = { ...state0, unlink: ["m1"], rejected: { s2: "논문 이름" } };
    const body = buildSuggestionBatchBody(suggest, s);
    expect(body.unlink).toEqual([{ kind: "concept", entityId: "m1" }]);
    expect(body.reject).toEqual([{ id: "s2", reason: "논문 이름" }]);
    expect(body.approve).toEqual([{ id: "s1" }]); // 거절한 항목은 승인에서 빠진다
  });
});
```

`tests/journey/journey-keys.test.ts` 신설.

```ts
/**
 * 한 편 모드 키 판정(스펙 §6.1) — 순수부(입력 포커스 가드 + 키 표)만 핀한다.
 * 훅 자체는 window 이벤트 배선 3줄이라 node 환경에서 재현하지 않는다(command-palette와 같은 판단).
 */
import { describe, it, expect } from "vitest";
import { journeyKeyAction } from "@/app/journey/journey-keys";

const el = (tagName: string, extra: Record<string, unknown> = {}) => ({ tagName, isContentEditable: false, ...extra });

describe("journeyKeyAction", () => {
  it("j/k/Enter/Esc를 행동으로 옮긴다", () => {
    expect(journeyKeyAction("j", el("DIV"))).toBe("next");
    expect(journeyKeyAction("k", el("DIV"))).toBe("prev");
    expect(journeyKeyAction("Enter", el("DIV"))).toBe("confirm");
    expect(journeyKeyAction("Escape", el("DIV"))).toBe("exit");
    expect(journeyKeyAction("x", el("DIV"))).toBeNull();
  });

  it("입력·textarea·contenteditable 포커스 중에는 전부 무시한다(타이핑을 훔치지 않는다)", () => {
    for (const target of [el("INPUT"), el("TEXTAREA"), el("SELECT"), el("DIV", { isContentEditable: true })]) {
      expect(journeyKeyAction("j", target)).toBeNull();
      expect(journeyKeyAction("Enter", target)).toBeNull();
      expect(journeyKeyAction("Escape", target)).toBeNull();
    }
  });

  it("target이 없으면(문서 자체 포커스) 정상 처리한다", () => {
    expect(journeyKeyAction("j", null)).toBe("next");
  });
});
```

```bash
npx vitest run tests/home/journey-card-render.test.tsx tests/journey/journey-keys.test.ts --maxWorkers=4
# 기대: 실패 — "@/app/journey/journey-card"·"@/app/journey/suggest-body"·"@/app/journey/journey-keys" 미해소
```

- [ ] **Step 7: 구현 — 공용 스타일 · 순수 본문 조립 · 키 훅**

`src/app/journey/card-style.tsx`(구 `inbox-client.tsx`의 셸·버튼 상수를 **그대로** 옮긴다 — 스타일 발명 금지. `Card`가 JSX를 돌려주므로 확장자는 `.tsx`다):

```tsx
"use client";

// 여정 카드 공용 셸·버튼(구 app/inbox/inbox-client.tsx의 Card·btn을 바이트 이동한 것 — 새 토큰 발명 없음).
// 카드 4종·목록 행·논문 페이지 collapsed가 같은 문법을 쓰게 하는 한 곳.
import type { CSSProperties, ReactNode } from "react";

export function Card({ children, emphasis = false }: { children: ReactNode; emphasis?: boolean }) {
  return (
    <article
      style={{
        border: "1px solid var(--border)",
        borderRadius: 8,
        padding: emphasis ? "1rem 1.1rem" : "0.7rem 0.8rem",
        marginBottom: 8,
        background: "var(--surface)",
      }}
    >
      {children}
    </article>
  );
}

export const btn = (variant: "approve" | "reject"): CSSProperties => ({
  fontSize: 12,
  padding: "6px 12px",
  borderRadius: 6,
  cursor: "pointer",
  minHeight: 32,
  border: variant === "approve" ? "1px solid var(--ok-border)" : "1px solid var(--border)",
  background: variant === "approve" ? "var(--ok-bg)" : "var(--bg)",
  color: variant === "approve" ? "var(--ok)" : "var(--muted)",
});

export const inputStyle: CSSProperties = {
  fontSize: 12,
  padding: "3px 6px",
  borderRadius: 6,
  border: "1px solid var(--border)",
  background: "var(--bg)",
  color: "var(--text)",
  minWidth: 160,
};

export const chip = (tone: "muted" | "gold" | "err" = "muted"): CSSProperties => ({
  fontSize: 11,
  color: tone === "gold" ? "var(--accent-gold)" : tone === "err" ? "#e05d5d" : "var(--muted)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  padding: "0 6px",
  flex: "0 0 auto",
});

export const linkBtn: CSSProperties = {
  fontSize: 11, color: "var(--muted)", background: "none", border: "none",
  padding: 0, cursor: "pointer", textDecoration: "underline",
};

export const errLine: CSSProperties = { fontSize: 11, color: "var(--err)", marginTop: 4 };

/** 단계 배지 문구 — 목록 행·collapsed 카드가 같은 말을 쓴다(§3.1 단계 이름의 화면 어휘). */
export const STAGE_LABEL = {
  repair: "복구", confirm_meta: "메타 확인", classify: "분류", suggest: "정리",
} as const;
```

`src/app/journey/suggest-body.ts`(순수 — react 미의존, 테스트가 여기를 핀한다):

```ts
// 정리(제안) 카드의 상태 → POST /api/classify/batch 본문(스펙 §4.D·§10). **순수 모듈**이다:
// node 환경 테스트에서 클릭을 재현할 수 없으므로, 카드가 보내는 것의 계약을 여기서 지킨다.
// 규칙(§4.D):
//   · 체크 해제 = 아무것도 하지 않는다(pending 유지 — 거절이 아니다)
//   · 명시 거절만 reject(사유 선택)  · 자동 연결 해제만 unlink
//   · slug·표시명은 **기본값과 다를 때만** 실어 보낸다(구 NoteSuggestionCard의 "그대로 승인한 카드는
//     기존 요청과 바이트 단위로 동일" 관례 계승 — 서버 override 경로를 괜히 깨우지 않는다)
import type { JourneyCardData } from "@/journey/card-data";
// 본문 형상의 단일 원천은 서버(T3 src/notes/suggestion-batch.ts)다 — 여기서 같은 이름으로 다시
// 선언하면 한쪽이 바뀔 때 조용히 갈린다. **타입 전용 import**라 컴파일에서 지워져 drizzle이 클라
// 번들에 따라 들어가지 않는다(entity-kind-tables.ts와 같은 규율).
import type { SuggestionBatchBody } from "@/notes/suggestion-batch";

export type SuggestCardState = {
  /** 체크된 항목 id(기본: 전부 켬). */
  checked: string[];
  /** 항목별 교정 slug(유사 칩 클릭 = 그 slug로 접기). */
  slugs: Record<string, string>;
  /** 항목별 표시명 입력값. */
  names: Record<string, string>;
  /** 명시 거절한 항목 id → 사유. */
  rejected: Record<string, string>;
  /** 해제할 자동 링크의 entityId. */
  unlink: string[];
  /** "같은 제안을 낸 다른 논문도 함께"(기본 켬 — §4.D withSiblings). */
  withSiblings: boolean;
};

type SuggestData = Extract<JourneyCardData, { stage: "suggest" }>;

const itemsOf = (data: SuggestData) => data.groups.flatMap((g) => g.items);

export function initialSuggestState(data: SuggestData): SuggestCardState {
  return { checked: itemsOf(data).map((i) => i.id), slugs: {}, names: {}, rejected: {}, unlink: [], withSiblings: true };
}

export function toggleItem(s: SuggestCardState, id: string): SuggestCardState {
  return s.checked.includes(id)
    ? { ...s, checked: s.checked.filter((x) => x !== id) }
    : { ...s, checked: [...s.checked, id] };
}
export function setOverrideSlug(s: SuggestCardState, id: string, slug: string): SuggestCardState {
  return { ...s, slugs: { ...s.slugs, [id]: slug } };
}
export function setDisplayName(s: SuggestCardState, id: string, name: string): SuggestCardState {
  return { ...s, names: { ...s.names, [id]: name } };
}
export function rejectItem(s: SuggestCardState, id: string, reason: string): SuggestCardState {
  return { ...s, rejected: { ...s.rejected, [id]: reason }, checked: s.checked.filter((x) => x !== id) };
}
export function toggleUnlink(s: SuggestCardState, entityId: string): SuggestCardState {
  return s.unlink.includes(entityId)
    ? { ...s, unlink: s.unlink.filter((x) => x !== entityId) }
    : { ...s, unlink: [...s.unlink, entityId] };
}
/** 버튼 라벨 "[정리 완료(체크 N)]"의 N — 거절한 항목은 빠진다. */
export function checkedCount(s: SuggestCardState): number {
  return s.checked.filter((id) => s.rejected[id] === undefined).length;
}

export function buildSuggestionBatchBody(data: SuggestData, s: SuggestCardState): SuggestionBatchBody {
  const approve: SuggestionBatchBody["approve"] = [];
  for (const item of itemsOf(data)) {
    if (s.rejected[item.id] !== undefined) continue;
    if (!s.checked.includes(item.id)) continue;
    const slug = (s.slugs[item.id] ?? "").trim();
    const name = (s.names[item.id] ?? "").trim();
    const entry: { id: string; slug?: string; name?: string } = { id: item.id };
    if (slug !== "" && slug !== item.slug) entry.slug = slug;
    if (name !== "" && name !== item.defaultName) entry.name = name;
    approve.push(entry);
  }
  const kindOf = new Map(data.autoLinked.map((a) => [a.entityId, a.kind] as const));
  return {
    paperId: data.paper.id,
    approve,
    reject: Object.entries(s.rejected).map(([id, reason]) => (reason ? { id, reason } : { id })),
    unlink: s.unlink.flatMap((entityId) => {
      const kind = kindOf.get(entityId);
      return kind ? [{ kind, entityId }] : [];
    }),
    withSiblings: s.withSiblings,
  };
}
```

`src/app/journey/journey-keys.ts`:

```ts
"use client";

// 한 편 모드 키(스펙 §6.1) — j 다음 · k 이전 · Enter 기본 확인 · Esc 목록으로.
// 배선 방식은 command-palette.tsx와 같다(window keydown 1개 + cleanup). 다른 점 하나:
// **입력 포커스 중에는 전부 무시한다** — 팔레트의 ⌘K는 전역 관례라 가로채지만, 여기 j·k는
// "왜 보는가" 한 줄·거절 사유·표시명 입력에 그대로 타이핑돼야 한다.
import { useEffect } from "react";

export type JourneyKeyAction = "next" | "prev" | "confirm" | "exit";

/** 포커스 대상의 최소 형상 — DOM 타입에 묶지 않아 node 환경에서 그대로 테스트된다. */
export type KeyTargetLike = { tagName?: string; isContentEditable?: boolean } | null;

const TYPING_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

export function journeyKeyAction(key: string, target: KeyTargetLike): JourneyKeyAction | null {
  if (target) {
    if (target.isContentEditable === true) return null;
    if (target.tagName && TYPING_TAGS.has(target.tagName.toUpperCase())) return null;
  }
  if (key === "j") return "next";
  if (key === "k") return "prev";
  if (key === "Enter") return "confirm";
  if (key === "Escape") return "exit";
  return null;
}

export function useJourneyKeys(handlers: {
  onNext?: () => void; onPrev?: () => void; onConfirm?: () => void; onExit?: () => void;
}): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return; // ⌘K 등 전역 단축키와 겹치지 않는다
      const action = journeyKeyAction(e.key, e.target as KeyTargetLike);
      if (!action) return;
      const fn = action === "next" ? handlers.onNext
        : action === "prev" ? handlers.onPrev
        : action === "confirm" ? handlers.onConfirm
        : handlers.onExit;
      if (!fn) return;
      e.preventDefault();
      fn();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handlers]);
}
```

```bash
npx vitest run tests/journey/journey-keys.test.ts --maxWorkers=4   # 기대: 3 passed
```

- [ ] **Step 8: 구현 — 카드 4종 + `JourneyCard`**

`src/app/journey/repair-card.tsx`(구 `inbox-client.tsx` ④ `StalledRowView`의 이동 — API 무변):

```tsx
"use client";

// 복구 카드(스펙 §4.A) — 구 app/inbox/inbox-client.tsx의 ④ 재개 대기 행을 그대로 옮긴 것.
// API 무변: arXiv 재해소는 POST /api/papers/[id]/retry, PDF 첨부는 POST /api/papers/[id]/attach.
import { useState } from "react";
import type { RefObject } from "react";
import { btn, chip, inputStyle } from "./card-style";
import type { JourneyCardData } from "@/journey/card-data";

type RepairData = Extract<JourneyCardData, { stage: "repair" }>;

export default function RepairCard({
  data, onDone, primaryActionRef,
}: {
  data: RepairData;
  onDone?: (paperId: string) => void;
  /** 한 편 모드 Enter가 누를 기본 버튼 — 여기서는 [재해소]다(본문이 없으면 그 버튼 자체가 없다). */
  primaryActionRef?: RefObject<HTMLButtonElement | null>;
}) {
  const paper = data.paper;
  const [arxivId, setArxivId] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const retry = async () => {
    setBusy(true);
    setMsg(null);
    const res = await fetch(`/api/papers/${paper.id}/retry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(arxivId.trim() ? { arxivId: arxivId.trim() } : {}),
    });
    if (!res.ok) {
      setMsg("재시도 실패");
      setBusy(false);
      return;
    }
    onDone?.(paper.id);
  };

  const upload = async (file: File) => {
    setBusy(true);
    setMsg(null);
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`/api/papers/${paper.id}/attach`, { method: "POST", body: form });
    if (!res.ok) {
      setMsg("업로드 실패(PDF만)");
      setBusy(false);
      return;
    }
    onDone?.(paper.id);
  };

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span style={chip(paper.status === "needs_review" ? "gold" : "err")}>
          {paper.status === "needs_review" ? "메타 미해소" : "실패"}
        </span>
        <span style={{ fontSize: 13, color: "var(--muted)" }}>
          {paper.hasPdf ? "본문은 있습니다 — 메타를 해소하면 이어집니다" : "본문(PDF)이 없습니다"}
        </span>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
        {/* 본문이 없으면 메타 재해소로 풀리지 않는다(업로드가 유일한 출구) — status='ready'인데 pdf가
            없는 조합에서 retry가 "재시도할 실패 잡이 없습니다" 404로 떨어지는 것을 화면에서 막는다. */}
        {paper.hasPdf && (
          <>
            <input
              value={arxivId}
              onChange={(e) => setArxivId(e.target.value)}
              placeholder="arXiv ID (예: 2401.00001)"
              aria-label="arXiv ID 수동 입력"
              style={{ ...inputStyle, minWidth: 170 }}
            />
            <button ref={primaryActionRef} onClick={retry} disabled={busy} style={btn("approve")}>
              {arxivId.trim() ? "arXiv로 재해소" : "제목 재검색"}
            </button>
          </>
        )}
        {!paper.hasPdf && (
          <label style={{ ...btn("approve"), display: "inline-flex", alignItems: "center" }}>
            PDF 업로드
            <input
              type="file"
              accept="application/pdf,.pdf"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) upload(f);
              }}
              style={{ display: "none" }}
            />
          </label>
        )}
        {msg && <span style={{ fontSize: 11, color: "var(--err)" }}>{msg}</span>}
      </div>
    </div>
  );
}
```

`src/app/journey/meta-card.tsx`:

```tsx
"use client";

// 메타 확인 카드(스펙 §4.B) — 제목 검색으로 붙은 메타만 사람에게 묻는다(arXiv ID 직행은 무음).
//   [맞음]      → POST /api/papers/[id]/meta-confirm
//   [다른 논문] → POST /api/papers/[id]/retry { arxivId, override: true }(힌트를 먼저 시도하는 경로)
import { useState } from "react";
import type { RefObject } from "react";
import { btn, errLine, inputStyle } from "./card-style";
import type { JourneyCardData } from "@/journey/card-data";

type MetaData = Extract<JourneyCardData, { stage: "confirm_meta" }>;

export default function MetaCard({
  data, onDone, primaryActionRef,
}: {
  data: MetaData;
  onDone?: (paperId: string) => void;
  /** 한 편 모드 Enter가 누를 기본 버튼 — 여기서는 [맞음]이다. */
  primaryActionRef?: RefObject<HTMLButtonElement | null>;
}) {
  const p = data.paper;
  const [arxivId, setArxivId] = useState(p.arxivId ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const post = async (url: string, body: unknown) => {
    setBusy(true);
    setErr(null);
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => null)) as { error?: string } | null;
      setErr(d?.error ?? "실패");
      setBusy(false);
      return;
    }
    onDone?.(p.id);
  };

  return (
    <div>
      <div style={{ fontSize: 13, color: "var(--text)" }}>
        <strong style={{ fontSize: 14 }}>{p.title ?? "(제목 없음)"}</strong>
        <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
          {[p.authors.join(", "), p.year, p.venue].filter(Boolean).join(" · ") || "서지 정보 없음"}
        </div>
        <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
          {p.arxivId ? `arXiv:${p.arxivId}` : "arXiv ID 없음"}
          {p.s2Id && (
            <>
              {" · "}
              <a href={`https://www.semanticscholar.org/paper/${p.s2Id}`} target="_blank" rel="noreferrer" style={{ color: "var(--link)" }}>
                S2
              </a>
            </>
          )}
        </div>
      </div>
      <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 8 }}>
        본문 추정 제목: <span style={{ color: "var(--text)" }}>{p.guessedTitle ?? "(본문 첫 장 없음)"}</span>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
        <button ref={primaryActionRef} onClick={() => post(`/api/papers/${p.id}/meta-confirm`, {})} disabled={busy} style={btn("approve")}>
          맞음
        </button>
        <input
          value={arxivId}
          onChange={(e) => setArxivId(e.target.value)}
          placeholder="올바른 arXiv ID"
          aria-label="올바른 arXiv ID"
          style={{ ...inputStyle, minWidth: 170 }}
        />
        <button
          onClick={() => post(`/api/papers/${p.id}/retry`, { arxivId: arxivId.trim(), override: true })}
          disabled={busy || arxivId.trim() === ""}
          style={btn("reject")}
        >
          다른 논문 — 이 ID로 다시
        </button>
      </div>
      {err && <div style={errLine}>{err}</div>}
    </div>
  );
}
```

`src/app/journey/classify-card.tsx`:

```tsx
"use client";

// 분류 카드(스펙 §4.C) — primary 태스크 확인, 0개면 고르기 + 선택 "왜 보는가" 한 줄.
// Area는 사람이 고르지 않는다(D4). [확인]·[건너뛰기] 모두 POST /api/papers/[id]/triage 한 트랜잭션이고
// 그 트랜잭션이 mapStatus를 active로 바꾼다(= 지도 입장, §3.3).
import { useState } from "react";
import type { RefObject } from "react";
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { btn, errLine, inputStyle } from "./card-style";
import type { JourneyCardData } from "@/journey/card-data";

type ClassifyData = Extract<JourneyCardData, { stage: "classify" }>;

const WHY_MAX = 300;

export default function ClassifyCard({
  data, from, onDone, primaryActionRef,
}: {
  data: ClassifyData;
  from: string;
  onDone?: (paperId: string) => void;
  /** 한 편 모드 Enter가 누를 기본 버튼 — 여기서는 [확인]이다. */
  primaryActionRef?: RefObject<HTMLButtonElement | null>;
}) {
  const p = data.paper;
  const [primaryTaskId, setPrimaryTaskId] = useState(data.tasks.find((t) => t.isPrimary)?.id ?? data.tasks[0]?.id ?? "");
  const [taskText, setTaskText] = useState(data.candidate?.taskName ?? "");
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const resolveCandidateId = (): string | null => {
    const hit = data.taskOptions.find((t) => t.name === taskText.trim());
    return hit?.id ?? data.candidate?.taskId ?? null;
  };

  const send = async (body: Record<string, unknown>) => {
    setBusy(true);
    setErr(null);
    const res = await fetch(`/api/papers/${p.id}/triage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => null)) as { error?: string } | null;
      setErr(d?.error ?? "확인 실패");
      setBusy(false);
      return;
    }
    onDone?.(p.id);
  };

  const confirm = () => {
    const whyNote = why.trim() === "" ? undefined : why.trim().slice(0, WHY_MAX);
    if (data.tasks.length > 0) {
      send({ primaryTaskId, whyNote });
      return;
    }
    const candidateTaskId = resolveCandidateId();
    if (!candidateTaskId) {
      setErr("태스크를 고르세요");
      return;
    }
    send({ candidateTaskId, whyNote });
  };

  const listId = `journey-tasks-${p.id}`;
  return (
    <div>
      {data.tasks.length > 0 ? (
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {data.tasks.map((t) => (
            <label key={t.id} style={{ fontSize: 12, color: "var(--text)", display: "inline-flex", alignItems: "center", gap: 4 }}>
              <input
                type="radio"
                name={`primary-${p.id}`}
                value={t.id}
                checked={primaryTaskId === t.id}
                onChange={() => setPrimaryTaskId(t.id)}
              />
              {t.name}
            </label>
          ))}
        </div>
      ) : (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <input
            list={listId}
            value={taskText}
            onChange={(e) => setTaskText(e.target.value)}
            placeholder="태스크 검색…"
            aria-label={`${p.title ?? "논문"} 태스크 선택`}
            style={inputStyle}
          />
          <datalist id={listId}>
            {data.taskOptions.map((t) => (
              <option key={t.id} value={t.name} />
            ))}
          </datalist>
          {data.candidate?.signal && (
            <span style={{ fontSize: 11, color: "var(--muted)" }}>
              신호: {data.candidate.signal === "paper_methods" ? "메서드 기반" : "분야(fieldsOfStudy)"}
            </span>
          )}
        </div>
      )}
      <div style={{ marginTop: 8 }}>
        <label style={{ fontSize: 11, color: "var(--muted)" }} htmlFor={`why-${p.id}`}>
          왜 보는가(선택 · {WHY_MAX}자)
        </label>
        <input
          id={`why-${p.id}`}
          value={why}
          maxLength={WHY_MAX}
          onChange={(e) => setWhy(e.target.value)}
          placeholder="이 논문을 읽는 이유 한 줄"
          style={{ ...inputStyle, display: "block", width: "100%", marginTop: 2 }}
        />
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
        <button ref={primaryActionRef} onClick={confirm} disabled={busy} style={btn("approve")}>
          확인
        </button>
        <button onClick={() => send({ skip: true })} disabled={busy} style={btn("reject")}>
          건너뛰기
        </button>
        <Link href={withFrom(`/graph?focus=${encodeURIComponent(p.id)}`, from)} style={{ fontSize: 11, color: "var(--link)" }}>
          그래프에서 보기 →
        </Link>
      </div>
      {err && <div style={errLine}>{err}</div>}
    </div>
  );
}
```

`src/app/journey/suggest-card.tsx`:

```tsx
"use client";

// 정리(제안) 카드(스펙 §4.D) — 논문당 한 카드·체크 일괄·판단 근거.
// 보내는 것의 계약은 suggest-body.ts(순수)가 소유한다 — 여기는 그 상태를 손으로 만지는 화면일 뿐이다.
import { useState } from "react";
import type { RefObject } from "react";
import { btn, chip, errLine, inputStyle, linkBtn } from "./card-style";
import {
  buildSuggestionBatchBody, checkedCount, initialSuggestState, rejectItem, setDisplayName,
  setOverrideSlug, toggleItem, toggleUnlink, type SuggestCardState,
} from "./suggest-body";
import type { JourneyCardData, SuggestItem } from "@/journey/card-data";

type SuggestData = Extract<JourneyCardData, { stage: "suggest" }>;

const GROUP_LABEL: Record<SuggestData["groups"][number]["kind"], string> = {
  note_concept_link: "새 개념",
  note_benchmark_link: "새 벤치마크",
  note_task_link: "태스크 링크",
};

function ItemRow({
  item, state, set,
}: { item: SuggestItem; state: SuggestCardState; set: (s: SuggestCardState) => void }) {
  const [openQuotes, setOpenQuotes] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const slug = state.slugs[item.id] ?? item.slug;
  const name = state.names[item.id] ?? item.defaultName;
  const checked = state.checked.includes(item.id) && state.rejected[item.id] === undefined;
  const quotes = openQuotes ? item.quotes.slice(0, 2) : item.quotes.slice(0, 1);

  return (
    <div style={{ borderTop: "1px solid var(--border)", padding: "6px 0" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <input
          type="checkbox"
          checked={checked}
          onChange={() => set(toggleItem(state, item.id))}
          aria-label={`${item.slug} 승인`}
        />
        <strong style={{ fontSize: 14, color: "var(--text)" }}>{slug}</strong>
        {item.isNew && <span style={chip("gold")}>신규</span>}
        <input
          value={name}
          onChange={(e) => set(setDisplayName(state, item.id, e.target.value))}
          aria-label={`${item.slug} 표시명`}
          style={{ ...inputStyle, minWidth: 140 }}
        />
      </div>
      {item.reason && <p style={{ fontSize: 12, color: "var(--text)", margin: "4px 0 0" }}>{item.reason}</p>}
      {quotes.length > 0 && (
        <ul style={{ fontSize: 11, color: "var(--muted)", margin: "4px 0 0", paddingLeft: 16 }}>
          {quotes.map((q, i) => (
            <li key={i}>“{q}”</li>
          ))}
        </ul>
      )}
      {item.quotes.length > 1 && (
        <button type="button" onClick={() => setOpenQuotes((v) => !v)} aria-expanded={openQuotes} style={linkBtn}>
          {openQuotes ? "인용 접기" : "인용 더 보기"}
        </button>
      )}
      {item.similar.length > 0 && (
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4, flexWrap: "wrap" }}>
          <span style={{ fontSize: 11, color: "var(--muted)" }}>유사:</span>
          {item.similar.map((s) => (
            // 누르면 그 slug로 접는다(= override) — 즉시 승인이 아니라 승인 시 보낼 slug만 바뀐다.
            <button key={s.slug} type="button" title={s.name} onClick={() => set(setOverrideSlug(state, item.id, s.slug))}
              style={{ ...chip(), cursor: "pointer", background: "var(--bg)" }}>
              {s.slug}
            </button>
          ))}
        </div>
      )}
      {item.looksLikePaperName && (
        <div style={{ fontSize: 11, color: "var(--accent-gold)", marginTop: 4 }}>
          ⚠ 논문 고유 이름으로 보임 — 개념은 여러 논문이 공유하는 방법·현상입니다
        </div>
      )}
      {item.siblingCount > 0 && (
        <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
          다른 논문 {item.siblingCount}편도 제안
        </div>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 4, flexWrap: "wrap" }}>
        <input
          value={rejectReason}
          onChange={(e) => setRejectReason(e.target.value)}
          placeholder="거절 사유(선택)"
          aria-label={`${item.slug} 거절 사유`}
          style={{ ...inputStyle, minWidth: 120 }}
        />
        <button type="button" onClick={() => set(rejectItem(state, item.id, rejectReason.trim()))} style={btn("reject")}>
          거절
        </button>
      </div>
    </div>
  );
}

export default function SuggestCard({
  data, onDone, primaryActionRef,
}: {
  data: SuggestData;
  onDone?: (paperId: string) => void;
  /** 한 편 모드 Enter가 누를 기본 버튼 — 여기서는 [정리 완료]다. */
  primaryActionRef?: RefObject<HTMLButtonElement | null>;
}) {
  const [state, setState] = useState<SuggestCardState>(() => initialSuggestState(data));
  const [autoOpen, setAutoOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setErr(null);
    const res = await fetch("/api/classify/batch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(buildSuggestionBatchBody(data, state)),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => null)) as { error?: string } | null;
      setErr(d?.error ?? "처리 실패");
      setBusy(false);
      return;
    }
    onDone?.(data.paper.id);
  };

  return (
    <div>
      {data.groups.map((g) => (
        <section key={g.kind}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--muted)", marginTop: 8 }}>
            {GROUP_LABEL[g.kind]} {g.items.length}
          </div>
          {g.items.map((item) => (
            <ItemRow key={item.id} item={item} state={state} set={setState} />
          ))}
        </section>
      ))}
      {data.autoLinked.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <button type="button" onClick={() => setAutoOpen((v) => !v)} aria-expanded={autoOpen} style={linkBtn}>
            자동 연결됨 {data.autoLinked.length}
          </button>
          {autoOpen && (
            <ul style={{ listStyle: "none", padding: 0, margin: "4px 0 0" }}>
              {data.autoLinked.map((a) => (
                <li key={a.entityId} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: "var(--muted)" }}>
                  <span>{a.slug}</span>
                  <button type="button" onClick={() => setState(toggleUnlink(state, a.entityId))} style={linkBtn}>
                    {state.unlink.includes(a.entityId) ? "해제 취소" : "해제"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
        <button ref={primaryActionRef} onClick={submit} disabled={busy} style={btn("approve")}>
          정리 완료(체크 {checkedCount(state)})
        </button>
        <label style={{ fontSize: 11, color: "var(--muted)", display: "inline-flex", alignItems: "center", gap: 4 }}>
          <input
            type="checkbox"
            checked={state.withSiblings}
            onChange={() => setState({ ...state, withSiblings: !state.withSiblings })}
          />
          같은 제안을 낸 다른 논문도 함께
        </label>
      </div>
      {err && <div style={errLine}>{err}</div>}
    </div>
  );
}
```

`src/app/journey/journey-card.tsx`:

```tsx
"use client";

// 여정 카드 한 벌(스펙 §4 공통) — 단계별 알맹이는 4파일, 이 파일은 **단계 라우팅 + variant 껍데기**다.
//   inline    = 목록·Home 안에서 펼친 카드
//   focus     = 한 편 모드의 큰 카드
//   collapsed = 논문 페이지 상단의 제목 줄 + 펼치기(누르면 그 논문의 한 편 모드로 간다)
// done은 아무것도 그리지 않는다(큐에서 사라진 논문 — 빈 카드 금지).
//
// primaryActionRef: 한 편 모드의 Enter가 "지금 카드의 기본 버튼"을 누르기 위한 통로다. 기본 행동은
// 단계마다 다르므로(재해소·맞음·확인·정리 완료) 키 훅이 그것을 알 수 없다 — 각 카드가 자기 첫 버튼에
// 이 ref를 붙이고, 화면은 ref.current?.click()만 한다. 넘기지 않으면 카드는 완전히 같게 동작한다.
import { useState } from "react";
import type { RefObject } from "react";
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { Card, STAGE_LABEL } from "./card-style";
import RepairCard from "./repair-card";
import MetaCard from "./meta-card";
import ClassifyCard from "./classify-card";
import SuggestCard from "./suggest-card";
import type { JourneyCardData } from "@/journey/card-data";

export default function JourneyCard({
  data, variant, from, onDone, primaryActionRef,
}: {
  data: JourneyCardData;
  variant: "inline" | "focus" | "collapsed";
  from: string;
  onDone?: (paperId: string) => void;
  primaryActionRef?: RefObject<HTMLButtonElement | null>;
}) {
  const [open, setOpen] = useState(false);
  if (data.stage === "done") return <></>;

  const label = STAGE_LABEL[data.stage];
  const body =
    data.stage === "repair" ? <RepairCard data={data} onDone={onDone} primaryActionRef={primaryActionRef} />
    : data.stage === "confirm_meta" ? <MetaCard data={data} onDone={onDone} primaryActionRef={primaryActionRef} />
    : data.stage === "classify" ? <ClassifyCard data={data} from={from} onDone={onDone} primaryActionRef={primaryActionRef} />
    : <SuggestCard data={data} onDone={onDone} primaryActionRef={primaryActionRef} />;

  if (variant === "collapsed" && !open) {
    return (
      <Card>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 12, color: "var(--accent-gold)", fontWeight: 600 }}>{label}</span>
          <span style={{ fontSize: 13, color: "var(--text)", flex: "1 1 160px", minWidth: 0 }}>
            {data.paper.title ?? "(제목 없음)"}
          </span>
          <button type="button" onClick={() => setOpen(true)} style={{ fontSize: 11, color: "var(--link)", background: "none", border: "none", cursor: "pointer" }}>
            펼치기
          </button>
          <Link href={withFrom(`/inbox?paper=${encodeURIComponent(data.paper.id)}`, from)} style={{ fontSize: 11, color: "var(--muted)" }}>
            인박스에서 →
          </Link>
        </div>
      </Card>
    );
  }

  return (
    <Card emphasis={variant === "focus"}>
      <div style={{ fontSize: 12, color: "var(--accent-gold)", fontWeight: 600, marginBottom: 6 }}>{label}</div>
      {body}
    </Card>
  );
}
```

```bash
npx vitest run tests/home/journey-card-render.test.tsx --maxWorkers=4   # 기대: 12 passed
npx tsc --noEmit -p .                                                   # 기대: 0 오류
```

- [ ] **Step 9: 커밋 B**

```bash
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T4-2.txt <<'EOF'
feat(journey): JourneyCard 4종·한 편 모드 키·제안 본문 조립(순수)

- app/journey/journey-card.tsx: 단계 라우팅 + variant 3종(inline·focus·collapsed), done은 미렌더.
  선택 prop primaryActionRef를 단계 카드의 기본 버튼으로 흘려보낸다(한 편 모드 Enter의 통로)
- repair-card(구 inbox-client ④ 행의 이동·API 무변. 본문이 없으면 재해소 손잡이를 내지 않는다 —
  pdf 없는 논문에 retry는 실패 잡 0건 404라 업로드가 유일한 출구다)
  ·meta-card(meta-confirm / retry override)
  ·classify-card(primary 라디오·후보 datalist·왜 보는가·건너뛰기 → triage)
  ·suggest-card(체크 기본 켬·표시명·이유·인용 펼치기·유사 칩 override·논문명 경고·형제 수
   ·자동 연결됨 해제·[정리 완료(체크 N)]·withSiblings)
- suggest-body.ts(순수): 카드 상태 → /api/classify/batch 본문(체크 해제=무동작·override는 다를 때만).
  본문 타입은 서버(notes/suggestion-batch)의 것을 타입 전용 import — 두 벌 계약 금지
- journey-keys.ts: journeyKeyAction(입력 포커스 중 무시) + useJourneyKeys(j·k·Enter·Esc)
- card-style.tsx: 구 inbox-client의 Card·btn·입력 스타일 바이트 이동(Card가 JSX라 확장자는 .tsx)
- tests/home/journey-card-render.test.tsx · tests/journey/journey-keys.test.ts

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git add src/app/journey/card-style.tsx src/app/journey/suggest-body.ts src/app/journey/journey-keys.ts \
        src/app/journey/journey-card.tsx src/app/journey/repair-card.tsx src/app/journey/meta-card.tsx \
        src/app/journey/classify-card.tsx src/app/journey/suggest-card.tsx \
        tests/home/journey-card-render.test.tsx tests/journey/journey-keys.test.ts
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T4-2.txt
```

---

#### 커밋 C — /inbox 여정 큐 · 구 인박스 3파일 삭제 · 허브 제안 탭 인계

- [ ] **Step 10: 실패 테스트 — 화면 모드 해석 + 목록·한 편 모드 렌더**

`tests/inbox/journey-view.test.ts` 신설.

```ts
/**
 * /inbox 화면 모드 해석(스펙 §6.1 · D-T4-4) — 순수 판정.
 * 잡는 계약: ?paper=<id>는 **한 편 모드**다(기존 링크 계약 — paper-next-action.ts가 생산한다).
 * 서버 page는 이 판정이 고른 논문 **하나만** loadJourneyCardData한다(목록 N편 전량 로드 금지).
 */
import { describe, it, expect } from "vitest";
import { resolveJourneyView } from "@/app/inbox/journey-view";

const items = [
  { paperId: "p1", title: "A", stage: "repair" as const, createdAt: new Date("2026-09-01") },
  { paperId: "p2", title: "B", stage: "classify" as const, createdAt: new Date("2026-09-02") },
];

describe("resolveJourneyView", () => {
  it("파라미터 없음 → 목록, 첫 항목이 펼쳐진다", () => {
    expect(resolveJourneyView({}, items)).toEqual({ mode: "list", expandedPaperId: "p1" });
  });

  it("빈 큐면 펼칠 것도 없다", () => {
    expect(resolveJourneyView({}, [])).toEqual({ mode: "list", expandedPaperId: null });
  });

  it("?expand=<id> → 그 항목만 펼친 목록", () => {
    expect(resolveJourneyView({ expand: "p2" }, items)).toEqual({ mode: "list", expandedPaperId: "p2" });
  });

  it("?paper=<id> → 그 논문 한 편 모드(기존 링크 계약)", () => {
    expect(resolveJourneyView({ paper: "p2" }, items)).toEqual({ mode: "focus", paperId: "p2", index: 1 });
  });

  it("?paper=<큐에 없는 id> → 그래도 한 편 모드(카드가 done이면 카드가 스스로 비운다), index는 -1", () => {
    expect(resolveJourneyView({ paper: "zz" }, items)).toEqual({ mode: "focus", paperId: "zz", index: -1 });
  });

  it("?mode=focus → 첫 항목부터 한 편 모드, 빈 큐면 목록으로", () => {
    expect(resolveJourneyView({ mode: "focus" }, items)).toEqual({ mode: "focus", paperId: "p1", index: 0 });
    expect(resolveJourneyView({ mode: "focus" }, [])).toEqual({ mode: "list", expandedPaperId: null });
  });
});
```

`tests/inbox/journey-queue-render.test.tsx` 신설.

```tsx
/**
 * /inbox 여정 큐 클라이언트 정적 렌더(구 inbox-client-render의 자리 — 같은 기법).
 * 잡는 계약:
 *   ① 목록 행 = 제목·단계 배지·도착일·펼치기, 펼쳐진 행에만 카드가 선다(서버가 카드 1개만 싣는 근거)
 *   ② [차례로 처리]는 ?mode=focus로, 행 펼치기는 ?expand=로, 한 편 모드 이동은 ?paper=로 간다
 *   ③ 한 편 모드는 "k / N"과 큰 카드, 키 안내(j·k·Enter·Esc)
 *   ④ 노트 대기 절은 남은 수와 **다른 절**이고 회색이다 ⑤ 흡수 알림은 [닫기]를 가진다
 *   ⑥ 큐가 비면 빈 상태 문구 + 다음 대기열 순환
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import JourneyQueueClient from "@/app/inbox/journey-queue-client";
import type { JourneyQueue } from "@/journey/queue";
import type { JourneyCardData } from "@/journey/card-data";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;

const queue: JourneyQueue = {
  items: [
    { paperId: "p1", title: "Repair Me", stage: "repair", createdAt: new Date("2026-09-01T00:00:00Z") },
    { paperId: "p2", title: "Classify Me", stage: "classify", createdAt: new Date("2026-09-02T00:00:00Z") },
  ],
  awaitingNotes: [{ paperId: "p9", title: "Waiting Note" }],
  absorbedNotices: [{ eventId: "e1", paperId: "p8", title: "Survivor", uploadedAt: new Date("2026-09-18T00:00:00Z") }],
  remaining: 2,
};
const repairCard: JourneyCardData = {
  stage: "repair",
  paper: { id: "p1", title: "Repair Me", status: "needs_review", arxivId: null, hasPdf: true },
};

const render = (view: Parameters<typeof JourneyQueueClient>[0]["view"], card: JourneyCardData | null) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <JourneyQueueClient view={view} queue={queue} card={card} />
    </AppRouterContext.Provider>,
  );

describe("JourneyQueueClient — 목록", () => {
  const html = render({ mode: "list", expandedPaperId: "p1" }, repairCard);

  it("행마다 제목·단계 배지·도착일이 있고 펼침 행에만 카드가 선다", () => {
    expect(html).toContain("Repair Me");
    expect(html).toContain("Classify Me");
    expect(html).toContain("복구");
    expect(html).toContain("분류");
    expect(html).toContain("2026-09-01");
    expect(html).toContain("arXiv ID");                          // 펼쳐진 p1의 복구 카드
    expect(html).toContain("/inbox?expand=p2");                  // 다른 행은 펼치기 링크만
  });

  it("[차례로 처리]와 남은 수가 보인다", () => {
    expect(html).toContain("차례로 처리");
    expect(html).toContain("/inbox?mode=focus");
    expect(html).toContain("남은 2편");
  });

  it("노트 대기는 별도 회색 절이고 남은 수와 섞이지 않는다", () => {
    expect(html).toContain("노트 대기");
    expect(html).toContain("Waiting Note");
    expect(html.indexOf("남은 2편")).toBeLessThan(html.indexOf("노트 대기"));
  });

  it("흡수 알림 한 줄에는 [닫기]가 있다", () => {
    expect(html).toContain("Survivor");
    expect(html).toContain("닫기");
  });
});

describe("JourneyQueueClient — 한 편 모드", () => {
  it("k / N과 큰 카드, 키 안내 4키, 목록 복귀가 있다", () => {
    const html = render({ mode: "focus", paperId: "p1", index: 0 }, repairCard);
    expect(html).toContain("1 / 2");
    expect(html).toContain("arXiv ID");
    expect(html).toContain("j");             // 키 안내 줄
    expect(html).toContain("Enter");         // 기본 버튼 트리거(§6.1) — 안내에서 빠지면 배선도 죽는다
    expect(html).toContain("Esc");
    expect(html).toContain("목록으로");
    expect(html).toContain("/inbox?paper=p2"); // 다음 편 링크(키가 없어도 닿는다)
  });

  it("?paper=로 들어온 큐 밖 논문(index -1)은 순번을 속이지 않는다", () => {
    const html = render({ mode: "focus", paperId: "zz", index: -1 }, { stage: "done", paper: { id: "zz", title: "Done" } });
    expect(html).not.toContain("/ 2");
    expect(html).toContain("이 논문은 정리가 끝났습니다");
  });
});

describe("JourneyQueueClient — 빈 큐", () => {
  it("빈 상태 문구와 다음 대기열 순환이 뜬다", () => {
    const html = renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}>
        <JourneyQueueClient
          view={{ mode: "list", expandedPaperId: null }}
          queue={{ items: [], awaitingNotes: [], absorbedNotices: [], remaining: 0 }}
          card={null}
        />
      </AppRouterContext.Provider>,
    );
    expect(html).toContain("정리할 것이 없습니다");
    expect(html).not.toContain("차례로 처리");
  });
});
```

```bash
npx vitest run tests/inbox --maxWorkers=4
# 기대: journey-view·journey-queue-render 실패(모듈 없음) + 구 inbox-client-render/inbox-filter는 아직 초록
```

- [ ] **Step 11: 구현 — `journey-view.ts` · `journey-queue-client.tsx` · `page.tsx` 재작성**

`src/app/inbox/journey-view.ts`:

```ts
// /inbox 화면 모드(스펙 §6.1 · D-T4-4) — 순수 판정. 서버 page와 렌더 테스트가 같은 규칙을 쓴다.
//   ?paper=<id>  → 그 논문 한 편 모드(**기존 링크 계약** — insights/paper-next-action.ts가 만든다)
//   ?mode=focus  → 큐 첫 항목부터 한 편 모드([차례로 처리])
//   ?expand=<id> → 목록 안 인라인 펼침(신설)
//   없음         → 목록 + 첫 항목 펼침
// 어느 모드든 카드 데이터는 **한 편분만** 필요하다(loadJourneyCardData 1회) — 목록 N편 전량 로드 금지.
import type { JourneyQueueItem } from "@/journey/queue";

export type JourneyView =
  | { mode: "list"; expandedPaperId: string | null }
  | { mode: "focus"; paperId: string; index: number };

export function resolveJourneyView(
  params: { paper?: string | null; mode?: string | null; expand?: string | null },
  items: Pick<JourneyQueueItem, "paperId">[],
): JourneyView {
  const indexOf = (id: string) => items.findIndex((i) => i.paperId === id);
  if (params.paper) return { mode: "focus", paperId: params.paper, index: indexOf(params.paper) };
  if (params.mode === "focus" && items.length > 0) return { mode: "focus", paperId: items[0].paperId, index: 0 };
  if (params.expand && indexOf(params.expand) >= 0) return { mode: "list", expandedPaperId: params.expand };
  return { mode: "list", expandedPaperId: items[0]?.paperId ?? null };
}

/** 화면이 카드를 띄울 논문(없으면 카드 로드를 건너뛴다). */
export function focusedPaperId(view: JourneyView): string | null {
  return view.mode === "focus" ? view.paperId : view.expandedPaperId;
}
```

`src/app/inbox/journey-queue-client.tsx`:

```tsx
"use client";

// /inbox = 여정 큐(스펙 §6.1) — "아직 안 끝난 논문 목록" + 한 편 모드.
// 처리하면 행이 다음 단계로 바뀌거나 사라진다: 클라 낙관 제거 + router.refresh()(서버 재조회)로
// 두 벌을 맞춘다. 카드 데이터는 서버가 **한 편분만** 실어 준다(journey-view.ts 도크).
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { backLabel, backLinkRedundant, backTarget, withFrom } from "@/app/nav-back";
import { NAV_TAB_HREFS } from "@/app/nav-tabs";
import { tFull } from "@/app/terms";
import OpsNextQueue from "@/app/ops-next-queue";
import JourneyCard from "@/app/journey/journey-card";
import { useJourneyKeys } from "@/app/journey/journey-keys";
import { STAGE_LABEL } from "@/app/journey/card-style";
import type { JourneyQueue } from "@/journey/queue";
import type { JourneyCardData } from "@/journey/card-data";
import type { JourneyView } from "./journey-view";

const day = (d: Date) => new Date(d).toISOString().slice(0, 10);

export default function JourneyQueueClient({
  view, queue, card,
}: { view: JourneyView; queue: JourneyQueue; card: JourneyCardData | null }) {
  const router = useRouter();
  // ?from= 규약(W2-1) — 마운트 후 window 1회 시딩(useSearchParams Suspense 경계 회피, 구 인박스와 동일).
  const [back, setBack] = useState("/");
  useEffect(() => {
    setBack(backTarget(new URLSearchParams(window.location.search).get("from"), "/"));
  }, []);
  // 낙관 제거 — 방금 처리한 논문은 서버 재조회 전에도 줄에서 빠진다.
  const [doneIds, setDoneIds] = useState<string[]>([]);
  const items = useMemo(() => queue.items.filter((i) => !doneIds.includes(i.paperId)), [queue.items, doneIds]);
  const onDone = (paperId: string) => {
    setDoneIds((xs) => (xs.includes(paperId) ? xs : [...xs, paperId]));
    router.refresh();
  };

  const focusIndex = view.mode === "focus" ? view.index : -1;
  const go = (delta: number) => {
    if (focusIndex < 0) return;
    const next = queue.items[focusIndex + delta];
    if (next) router.push(`/inbox?paper=${encodeURIComponent(next.paperId)}`);
  };
  // Enter = 지금 보고 있는 카드의 기본 버튼(§6.1). 기본 행동은 단계마다 다르므로(재해소·맞음·확인·
  // 정리 완료) 화면이 그것을 흉내 내지 않는다 — 카드가 자기 첫 버튼에 붙여 준 ref를 눌러 준다.
  // 버튼이 없는 카드(본문 없는 복구 카드)에서는 ref가 비어 있어 Enter가 아무 일도 하지 않는다.
  const primaryActionRef = useRef<HTMLButtonElement | null>(null);
  useJourneyKeys({
    onNext: () => view.mode === "focus" && go(1),
    onPrev: () => view.mode === "focus" && go(-1),
    onConfirm: () => {
      if (view.mode === "focus") primaryActionRef.current?.click();
    },
    onExit: () => view.mode === "focus" && router.push("/inbox"),
  });

  const ackNotice = async (paperId: string, eventId: string) => {
    await fetch(`/api/papers/${paperId}/events/ack`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ eventId }),
    }).catch(() => null);
    router.refresh();
  };

  return (
    <main style={{ maxWidth: 820, margin: "0 auto", padding: "1rem" }}>
      {!backLinkRedundant(back, NAV_TAB_HREFS) && (
        <p style={{ fontSize: 13, marginTop: 0 }}>
          <Link href={back} style={{ color: "var(--link)" }}>{backLabel(back)}</Link>
        </p>
      )}
      <h1 style={{ marginTop: 0, marginBottom: 4 }}>{tFull("inbox")}</h1>

      {queue.absorbedNotices.map((n) => (
        <p key={n.eventId} style={{ fontSize: 12, color: "var(--muted)", margin: "6px 0" }}>
          같은 논문이 이미 있어 흡수했습니다 — {n.title ?? "(제목 없음)"}({day(n.uploadedAt)} 업로드){" "}
          <button type="button" onClick={() => ackNotice(n.paperId, n.eventId)}
            style={{ fontSize: 11, color: "var(--link)", background: "none", border: "none", cursor: "pointer" }}>
            닫기
          </button>
        </p>
      ))}

      {view.mode === "focus" ? (
        <>
          <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0 }}>
            {focusIndex >= 0 && `${focusIndex + 1} / ${queue.items.length} · `}
            키: j 다음 · k 이전 · Enter 확인 · Esc 목록으로{" "}
            <Link href="/inbox" style={{ color: "var(--link)" }}>목록으로</Link>
          </p>
          {card && card.stage !== "done" ? (
            <JourneyCard data={card} variant="focus" from="/inbox" onDone={onDone} primaryActionRef={primaryActionRef} />
          ) : (
            <p style={{ color: "var(--muted)" }}>이 논문은 정리가 끝났습니다.</p>
          )}
          {focusIndex >= 0 && queue.items[focusIndex + 1] && (
            <p style={{ fontSize: 12 }}>
              <Link href={`/inbox?paper=${encodeURIComponent(queue.items[focusIndex + 1].paperId)}`} style={{ color: "var(--link)" }}>
                다음 편 →
              </Link>
            </p>
          )}
        </>
      ) : (
        <>
          <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0 }}>
            {items.length > 0 ? (
              <>
                남은 {items.length}편 ·{" "}
                <Link href="/inbox?mode=focus" style={{ color: "var(--link)" }}>차례로 처리 →</Link>
              </>
            ) : (
              <>
                정리할 것이 없습니다 — 도착한 논문이 모두 제자리를 찾았습니다. <OpsNextQueue currentHref="/inbox" />
              </>
            )}
          </p>
          {items.map((it) => (
            <section key={it.paperId} style={{ borderTop: "1px solid var(--border)", padding: "8px 0" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: 11, color: "var(--accent-gold)", fontWeight: 600 }}>{STAGE_LABEL[it.stage]}</span>
                <Link href={withFrom(`/papers/${it.paperId}`, "/inbox")}
                  style={{ fontSize: 14, color: "var(--link)", textDecoration: "none", flex: "1 1 200px", minWidth: 0 }}>
                  {it.title ?? "(제목 없음)"}
                </Link>
                <span style={{ fontSize: 11, color: "var(--muted)" }}>{day(it.createdAt)}</span>
                {view.expandedPaperId !== it.paperId && (
                  <Link href={`/inbox?expand=${encodeURIComponent(it.paperId)}`} style={{ fontSize: 11, color: "var(--link)" }}>
                    펼치기
                  </Link>
                )}
              </div>
              {view.expandedPaperId === it.paperId && card && card.paper.id === it.paperId && (
                <JourneyCard data={card} variant="inline" from="/inbox" onDone={onDone} />
              )}
            </section>
          ))}
          {queue.awaitingNotes.length > 0 && (
            <div style={{ marginTop: 18, paddingTop: 8, borderTop: "1px solid var(--border)", color: "var(--muted)" }}>
              <div style={{ fontSize: 12, fontWeight: 700 }}>노트 대기 {queue.awaitingNotes.length}</div>
              <p style={{ fontSize: 11, margin: "2px 0 0" }}>정리 노트가 나오면 제안 카드가 여기로 옵니다(남은 수에는 세지 않습니다).</p>
              <ul style={{ fontSize: 12, margin: "4px 0 0", paddingLeft: 16 }}>
                {queue.awaitingNotes.map((a) => (
                  <li key={a.paperId}>{a.title ?? "(제목 없음)"}</li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </main>
  );
}
```

`src/app/inbox/page.tsx`(전량 교체):

```tsx
import { db } from "@/db/client";
import { loadJourneyQueue } from "@/journey/queue";
import { loadJourneyCardData } from "@/journey/card-data";
import { resolveJourneyView, focusedPaperId } from "./journey-view";
import JourneyQueueClient from "./journey-queue-client";

// /inbox = 여정 큐(스펙 §6.1) — "카드 종류별 목록"이 아니라 "아직 안 끝난 논문 목록"(D1).
// 서버는 목록 1방 + **카드 1편분**만 읽는다(펼친 행 또는 한 편 모드의 그 논문 — journey-view.ts).
export const dynamic = "force-dynamic";

export default async function InboxPage(props: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const searchParams = props.searchParams ? await props.searchParams : {};
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);
  const queue = await loadJourneyQueue(db);
  const view = resolveJourneyView(
    { paper: one(searchParams.paper), mode: one(searchParams.mode), expand: one(searchParams.expand) },
    queue.items,
  );
  const targetId = focusedPaperId(view);
  const card = targetId ? await loadJourneyCardData(db, targetId) : null;
  return <JourneyQueueClient view={view} queue={queue} card={card} />;
}
```

```bash
npx vitest run tests/inbox/journey-view.test.ts tests/inbox/journey-queue-render.test.tsx --maxWorkers=4
# 기대: 6 + 7 passed
```

- [ ] **Step 12: 구 인박스 3파일 삭제 + 허브 제안 탭 인계(D-T4-1)**

```bash
git rm src/app/inbox/inbox-client.tsx src/app/inbox/inbox-data.ts src/app/inbox/inbox-filter.ts \
       tests/inbox/inbox-client-render.test.tsx tests/inbox/inbox-filter.test.ts tests/home/inbox-data.test.ts
```

`src/app/papers/[id]/note-suggestion-card.tsx` 신설 — 구 `inbox-client.tsx`의 `export function NoteSuggestionCard` 블록(`import` 포함)을 **그대로** 옮긴다. 달라지는 줄만:
- 머리에 `"use client";`
- `import { Card, btn } from "@/app/journey/card-style";`(구 파일 안에서 선언되던 `Card`·`btn`의 새 거처)
- `import type { NoteSuggestionRow } from "./paper-suggestions-data";`
- 파일 머리주석 1문단: "허브 '제안' 탭 전용 단건 카드 — /inbox는 여정 suggest 카드(app/journey/suggest-card.tsx)로 옮겨 갔다. 단건 `/api/classify` 경로는 스펙 §10에서 유지된다. **이 파일은 T5가 지운다** — T5가 탭 본문을 suggest 단계 JourneyCard로 대체하면서 이 카드와 NoteSuggestionRow를 함께 치운다(D-T4-1)."

`src/app/papers/[id]/paper-suggestions-data.ts` — import 1줄을 타입 선언으로 교체(구 `inbox-data.ts`의 타입을 **그대로** 옮긴다):

```ts
// 구 app/inbox/inbox-data.ts에서 이관(그 파일은 여정 큐로 대체되며 삭제). 이 타입의 소비자는
// 이제 허브 "제안" 탭 한 곳뿐이라 여기(생산자)가 선언을 갖는다.
// (이 타입과 아래 로더는 T5가 탭 본문을 여정 suggest 카드로 대체하면서 함께 지운다 — D-T4-1.)
export type NoteSuggestionRow = {
  id: string; paperId: string; paperTitle: string | null;
  slug: string; reason: string; quotes: string[]; isNew: boolean;
  similar?: { slug: string; name: string }[]; // note_concept_link에만 채움
};
```
(같은 파일의 `import type { NoteSuggestionRow } from "@/app/inbox/inbox-data";` 줄은 삭제.)

`src/app/papers/[id]/paper-suggestions-tab.tsx` — import 2줄만:
```ts
import { NoteSuggestionCard } from "./note-suggestion-card";
import type { NoteSuggestionRow } from "./paper-suggestions-data";
```

`tests/home/paper-suggestions-tab-render.test.tsx` — `import type { NoteSuggestionRow } from "@/app/inbox/inbox-data";` → `from "@/app/papers/[id]/paper-suggestions-data";`.

```bash
grep -rn "inbox-data\|inbox-filter\|inbox-client" src tests scripts   # 기대: 0건
npx tsc --noEmit -p .                                                 # 기대: 0 오류
npx vitest run tests/inbox tests/home tests/journey --maxWorkers=4     # 기대: 전부 초록
```

- [ ] **Step 13: 커밋 C**

```bash
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T4-3.txt <<'EOF'
feat(inbox): /inbox를 여정 큐로 재작성 — 목록·한 편 모드·?paper= 계약 유지

- app/inbox/page.tsx: loadJourneyQueue 1방 + 카드 1편분(journey-view.ts가 고른 논문)
- journey-view.ts(순수): ?paper=(한 편 모드·기존 링크 계약) · ?mode=focus · ?expand=(신설) · 기본 첫 항목 펼침
- journey-queue-client.tsx: 행(제목·단계 배지·도착일·펼치기)·[차례로 처리]·"k / N"·
  j/k/Enter/Esc(Enter는 카드가 넘겨준 primaryActionRef의 기본 버튼을 누른다)·
  노트 대기 회색 절(남은 수와 분리)·흡수 알림 [닫기](events/ack)·빈 상태 순환
- 삭제: inbox-client.tsx·inbox-data.ts·inbox-filter.ts와 그 테스트 3개(① 미매핑 ③ 분화·병합 절 폐지)
- 허브 "제안" 탭 인계(D-T4-1): NoteSuggestionCard → papers/[id]/note-suggestion-card.tsx 바이트 이동,
  NoteSuggestionRow 타입은 paper-suggestions-data.ts 자체 선언. 단건 /api/classify 경로는 무변.
  탭 본문의 여정 카드 대체와 이 두 심볼의 삭제는 T5 몫이다(코디네이터 판정 R4).
- tests/inbox/{journey-view,journey-queue-render}

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git add src/app/inbox/page.tsx src/app/inbox/journey-view.ts src/app/inbox/journey-queue-client.tsx \
        src/app/papers/[id]/note-suggestion-card.tsx src/app/papers/[id]/paper-suggestions-data.ts \
        src/app/papers/[id]/paper-suggestions-tab.tsx \
        tests/inbox/journey-view.test.ts tests/inbox/journey-queue-render.test.tsx \
        tests/home/paper-suggestions-tab-render.test.tsx
# 삭제분(Step 12의 git rm) — 디렉터리 통째 금지 규율대로 6경로를 열거한다
git add -u src/app/inbox/inbox-client.tsx src/app/inbox/inbox-data.ts src/app/inbox/inbox-filter.ts \
           tests/inbox/inbox-client-render.test.tsx tests/inbox/inbox-filter.test.ts tests/home/inbox-data.test.ts
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T4-3.txt
```

---

#### 커밋 D — 구 생산 경로 폐지(seed 분기·mapAllTasks·evolution·주간 스텝)

- [ ] **Step 14: 실패 테스트 — seed 분기 축소 · 주간 스텝에서 evolution 제거**

`tests/api/classify-seed-route.test.ts` 신설(라우트 실물 관통 — classify-route-dispatch.test.ts와 같은 기법).

```ts
/**
 * POST /api/classify { seed: true } — **seedMyAreas만** 남는다(스펙 §6.1 폐지 목록).
 * 존재 이유: mapAllTasks·proposeTasksForUnclassified·evolutionProposals 호출이 남아 있으면
 * 화면에서 지운 카드(미매핑·분화·병합)가 시드 버튼 한 번에 **다시 적립된다** — 화면만 끊고
 * 생산을 안 끊으면 뱃지·총량이 조용히 되살아난다. 승인 분기 3종(split·merge·unmapped)의 제거도
 * 같은 이유로 여기서 관통 확인한다(라우트가 400으로 정직하게 거절한다).
 */
import { describe, it, expect, vi } from "vitest";
import { eq } from "drizzle-orm";
import { classifyInbox, myAreas, tasks } from "@/db/schema";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { POST } from "@/app/api/classify/route";

const post = (body: unknown) =>
  POST(new Request("http://localhost/api/classify", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }));

describe("POST /api/classify { seed: true }", () => {
  it("Area만 시드하고 인박스 카드를 하나도 적립하지 않는다", async () => {
    const db = await dbPromise;
    // 미매핑 후보가 될 태스크(구 mapAllTasks라면 unmapped_task 카드를 냈을 입력)
    await db.insert(tasks).values({ cwcId: "seed-1", name: "benchmark evaluation", slug: "benchmark-eval", level: 0 });
    const res = await post({ seed: true });
    expect(res.status).toBe(200);
    expect((await db.select().from(myAreas)).length).toBeGreaterThan(0);
    expect(await db.select().from(classifyInbox)).toEqual([]);
  });
});

describe("POST /api/classify — 폐지된 승인 분기", () => {
  it("split_proposal·merge_proposal·unmapped_task 승인은 400으로 거절한다(실행기 없음)", async () => {
    const db = await dbPromise;
    for (const kind of ["split_proposal", "merge_proposal", "unmapped_task"] as const) {
      const [row] = await db.insert(classifyInbox).values({ kind, status: "pending", payload: { areaSlug: "x", taskId: "t" } }).returning();
      const res = await post({ approve: row.id });
      expect(res.status).toBe(400);
      // 행은 pending 그대로 — 조용히 approved로 삼키지 않는다
      const [after] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, row.id));
      expect(after.status).toBe("pending");
    }
  });
});
```

`tests/ops/weekly-steps.test.ts` 갱신 — `taggedBase()`에서 `evolution: tag("evolution")` 줄 삭제, 파일 말미에 스텝 목록 핀 추가:

```ts
describe("buildWeeklySteps — 폐지된 스텝(인박스 여정 §6.1)", () => {
  it("evolution 스텝이 목록에 없다(job_runs 명부·JOB_INTERVAL_DAYS의 evolution은 과거 행용으로 존치)", async () => {
    const db = await createTestDb();
    expect(Object.keys(buildWeeklySteps(db)).sort()).toEqual(
      ["authors", "conferences", "cwc", "github", "judge", "rebuild", "s2"].sort(),
    );
  });
});
```

`tests/ops/weekly-handler.test.ts`·`tests/ops/run-weekly.test.ts` — 스텁의 `evolution: async () => {}` 줄 삭제(선택 필드가 되므로 타입은 그대로 선다). weekly-handler 테스트에 결과 키 핀이 있으면 `evolution` 기대를 뺀다.

```bash
npx vitest run tests/api/classify-seed-route.test.ts tests/ops --maxWorkers=4
# 기대: seed 테스트 실패(현재 mapAllTasks·evolutionProposals가 카드를 적립·승인 분기가 409/200)
#       weekly-steps 새 describe 실패(evolution 키가 아직 있다)
```

- [ ] **Step 15: 구현 — 라우트·my-areas·evolution·area-bridge·weekly**

`src/app/api/classify/route.ts`:
- 머리주석 갱신: `{ seed: true } → seedMyAreas만(구 mapAllTasks·proposeTasksForUnclassified·evolutionProposals 호출은 인박스 여정 사이클에서 폐지 — 화면과 함께 생산도 끊는다)`.
- import 정리: `import { executeSplit, executeMerge, computeSplitLine } from "@/classify/evolution";` 삭제 · `my-areas` import를 `{ seedMyAreas, approveUnclassifiedPaper, reproposeAllPending }`로 · `taskAreaMap`·`myAreas` 사용처가 사라지면 schema import도 `{ classifyInbox }`만.
- seed 분기 본문 교체:

```ts
  // ── 시드 실행(§6.1 폐지 후): 내 Area 8종 upsert만. 미매핑·미분류·분화/병합 적립은 없다 —
  //    화면(구 ①③ 절)과 함께 생산도 끊었다. 내 Area 층 자체는 사이클 2(앵커 묶음)까지 동결.
  if (body?.seed === true) {
    await seedMyAreas(db);
    const areas = await db.select().from(myAreas);
    return NextResponse.json({ ok: true, areas: areas.length });
  }
```
(이 분기만 `myAreas`를 쓰므로 schema import는 `{ classifyInbox, myAreas }`.)
- 승인 분기에서 `split_proposal`·`merge_proposal` 블록과 `unmapped_task` 블록을 삭제하고, 말단 generic-approve 앞에 정직한 거절을 둔다:

```ts
    if (row.kind === "split_proposal" || row.kind === "merge_proposal" || row.kind === "unmapped_task") {
      // 인박스 여정 사이클에서 폐지된 카드(§6.1). 구 행은 DB에 남아 있을 수 있으므로 조용히 approved로
      // 삼키지 않고 거절한다 — 부작용 없는 승인이 "처리됐다"고 속이는 것이 이 코드베이스의 금지 패턴이다.
      return NextResponse.json({ error: "폐지된 카드 종류입니다(인박스 여정 사이클)" }, { status: 400 });
    }
```

`src/classify/my-areas.ts`:
- `mapAllTasks`(jsdoc :95 ~ 닫는 중괄호 :189)·`evolutionProposals`(jsdoc :222 ~ 닫는 중괄호 :338) 삭제 — jsdoc 포함해 통째로.
- `proposeTasksForUnclassified`(:588 jsdoc ~ :710 닫는 중괄호) 삭제 — seed 분기가 유일한 src 소비자였다(D-T4-3). 단건 `proposeForPaper`(:484~)는 **존치**: `src/ingest/steps.ts`와 이 사이클의 분류 카드가 부른다. 삭제 뒤 `proposeForPaper`만 쓰는 지역 헬퍼(`majorityTaskForMethods`·`bestTaskForArea`)가 여전히 참조되는지 tsc로 확인한다.
- `import { areaFromCwcArea } from "@/classify/area-bridge";` 삭제. 삭제 후 미사용이 되는 import(`notInArray`·`desc` 등)를 tsc가 가리키는 대로 정리.
- 머리주석(:5)의 함수 열거 `seedMyAreas, mapAllTasks, paperMyArea, evolutionProposals, proposeTasksForUnclassified`를 `seedMyAreas, paperMyArea, proposeForPaper, approveUnclassifiedPaper, reproposeAllPending`로 바꾸고 한 줄 기록: `// (mapAllTasks·evolutionProposals·proposeTasksForUnclassified는 인박스 여정 사이클 §6.1에서 폐지 — 생산·표시를 함께 끊었다. 표·소비자는 무접촉이고 논문 단건 proposeForPaper는 남는다.)`
- **D-T4-2**: `evolution.ts`의 `AREA_PALETTE`를 `HUE` 선언 바로 아래로 옮긴다(값·주석 그대로, 마지막 문장만 "분화 실행기는 폐지됐고 이 배열은 색 충돌 계약 테스트의 재료로 남는다"로 교체).

```bash
git rm src/classify/evolution.ts src/classify/area-bridge.ts tests/classify/evolution.test.ts tests/classify/area-bridge.test.ts
```

`src/ops/weekly-steps.ts`:
- `import { evolutionProposals } from "@/classify/my-areas";` 삭제 · `buildWeeklySteps`의 `evolution: () => evolutionProposals(db),` 줄 삭제 · `recordedWeeklySteps`의 `evolution: () => recordRun(db, "evolution", base.evolution),` 줄 삭제.

`src/ops/weekly-handler.ts`(D-T4-5 — 2줄):
```ts
  /** 폐지(인박스 여정 §6.1) — 스텝 목록에서 빠졌다. job_runs 명부의 'evolution'과 과거 행은 존치하므로
   *  타입은 선택 필드로 남겨 이력·재도입 경로를 막지 않는다. */
  evolution?: () => Promise<unknown>;
```
```ts
    if (steps.evolution) {
      try { await steps.evolution(); result.evolution = { ok: true }; } catch (e) { result.evolution = { error: String(e instanceof Error ? e.message : e).slice(0, 300) }; }
    }
```

```bash
npx vitest run tests/api/classify-seed-route.test.ts tests/ops --maxWorkers=4   # 기대: 초록
npx tsc --noEmit -p .                                                           # 기대: 0 오류
```

- [ ] **Step 16: 남은 핀 갱신(삭제된 심볼의 소비자)**

- `tests/classify/my-areas.test.ts`: import에서 `mapAllTasks`·`evolutionProposals`·`proposeTasksForUnclassified` 제거, 그 세 함수의 describe 블록(“mapAllTasks — …” 2개(:108·:173) · “evolutionProposals — …”(:350) · “proposeTasksForUnclassified — …”(:436)) 삭제. `seedRuleArea`·`MY_AREA_SEED`·`seedMyAreas`·`paperMyArea` describe는 **유지**.
- `tests/graph/satellite-encoding.test.ts`: `import { AREA_PALETTE } from "@/classify/evolution";` → `import { AREA_PALETTE, MY_AREA_SEED } from "@/classify/my-areas";`(기존 `MY_AREA_SEED` import 줄과 합친다). 단언은 무변 — 색 계약이 그대로 서는지가 D-T4-2의 검증이다.
- `tests/classify/lens-queries.test.ts`·`tests/graph/*`: `seedMyAreas`만 쓰므로 무변(실행해 확인).

```bash
npx vitest run --maxWorkers=4 2>&1 | tail -6   # 기대: 전량 초록(구 테스트 삭제분만큼 총수 감소)
npx tsc --noEmit -p .
```

- [ ] **Step 17: 커밋 D**

```bash
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T4-4.txt <<'EOF'
refactor(classify): 구 인박스 생산 경로 폐지 — seed 분기·mapAllTasks·evolution·주간 스텝

화면에서 지운 카드(미매핑·분화·병합)가 시드 버튼 한 번에 되살아나지 않도록 생산까지 끊는다(§6.1).
- /api/classify: seed는 seedMyAreas만 · split/merge/unmapped 승인 분기 삭제(구 행은 400으로 정직 거절)
- my-areas.ts: mapAllTasks·evolutionProposals·proposeTasksForUnclassified 삭제
  (셋 다 seed 분기가 끊기면서 src 소비자 0 — grep 확인. 코퍼스 일괄판이 사라져도 논문 단건
   proposeForPaper는 남아 steps.ts와 분류 카드가 계속 쓴다. seedMyAreas·MISC_AREA·
   approveUnclassifiedPaper·reproposeAllPending·paperMyArea는 존치)
- 삭제: classify/evolution.ts(실행기) · classify/area-bridge.ts(mapAllTasks 전용) + 두 테스트
- AREA_PALETTE는 my-areas.ts(팔레트 소유자)로 이동 — 색 충돌 계약 테스트(satellite-encoding) 무변
- weekly-steps에서 evolution 스텝 제거. weekly-handler는 선택 필드 + 존재 가드,
  job_runs enum·JOB_INTERVAL_DAYS의 evolution은 과거 행용으로 존치(FRESHNESS_SOURCES 밖이라 카드 없음)
- tests/api/classify-seed-route.test.ts 신설(라우트 관통) · weekly 3테스트·my-areas 테스트 갱신

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git add src/app/api/classify/route.ts src/classify/my-areas.ts src/ops/weekly-steps.ts src/ops/weekly-handler.ts \
        tests/api/classify-seed-route.test.ts tests/classify/my-areas.test.ts tests/graph/satellite-encoding.test.ts \
        tests/ops/weekly-steps.test.ts tests/ops/weekly-handler.test.ts tests/ops/run-weekly.test.ts
# 삭제분(Step 15의 git rm) — 4경로 열거
git add -u src/classify/evolution.ts src/classify/area-bridge.ts \
           tests/classify/evolution.test.ts tests/classify/area-bridge.test.ts
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T4-4.txt
```

---

#### 커밋 E — 뱃지·집계를 여정 큐 한 원천으로

- [ ] **Step 18: 실패 테스트 — 뱃지 의미 전환**

`tests/ops/status-data.test.ts` 갱신(기존 두 it을 의미 전환에 맞춰 고친다 — 이유는 커밋 메시지에):

```ts
  it("대기열은 인용 확인·**여정에 남은 논문 수**·venue 후보를 각각 센다(카드 수가 아니다)", async () => {
    const db = await createTestDb();
    // 제안 카드 3장이 같은 논문에서 나와도 여정은 1편이다 — 구 계산(카드 수)이면 3이었다.
    const [p] = await db.insert(papers).values({
      title: "P", status: "ready", pdfPath: "/a.pdf", metaSource: "arxiv_id", triageConfirmedAt: new Date(),
    }).returning();
    await db.insert(classifyInbox).values([
      { kind: "note_concept_link", status: "pending", payload: { paperId: p.id, slug: "a", isNew: true } },
      { kind: "note_concept_link", status: "pending", payload: { paperId: p.id, slug: "b", isNew: true } },
      { kind: "note_task_link", status: "pending", payload: { paperId: p.id, slug: "c", isNew: false } },
    ]);
    const counts = await loadOpsQueueCounts(db);
    expect(counts.inbox).toBe(1);
  });

  it("nav 뱃지 합산에서 venue 후보는 빠진다(§6.1 — 게재처 확정은 /status 카드만)", () => {
    expect(opsBadgeTotal({ citations: 2, inbox: 3, venue: 7 })).toBe(5);
  });
```
(`import { loadOpsQueueCounts, opsBadgeTotal } from "@/ops/status-data";` 추가. 구 "classify pending은 note_*도 포함…" it은 **삭제** — 카드 수 계산 자체가 폐지됐다.)

`tests/ops/queue-cycle.test.ts` 갱신: 객체 리터럴의 키를 `{ citations, inbox, venue }`로, 라벨 기대를 `"인박스 여정"`으로, `opsBadgeTotal` 기대를 venue 제외로.

`tests/home/home-data.test.ts` 갱신:

```ts
  it("인박스 집계는 여정 큐와 같은 원천이다(논문 수 — 카드 수가 아니다)", async () => {
    // …논문 1편 + 제안 카드 2장 시드…
    const data = await loadHomeData(db);
    expect(data.inbox.remaining).toBe(1);
  });
```

```bash
npx vitest run tests/ops/status-data.test.ts tests/ops/queue-cycle.test.ts tests/home/home-data.test.ts --maxWorkers=4
# 기대: 실패(키 inbox/venue 없음·opsBadgeTotal 합산 규칙·home inbox.remaining 없음)
```

- [ ] **Step 19: 구현 — status-data · queue-cycle · 소비처 4곳**

`src/ops/status-data.ts`:
```ts
// 뱃지 합산 대상 = 사람 몫 2덱(인용 확인 · 인박스 여정). venue 후보는 **별도 키**다(§6.1) —
// 게재처 확정은 카드가 하나씩 뜨는 /status 덱이고 여정과 단위가 달라(논문 vs 게재처 문자열) 합치면
// "지금 몇 편 남았나"를 속인다. 인박스 수는 카드 수가 아니라 **여정에 남은 논문 수**다(loadJourneyQueue).
export type OpsQueueCounts = {
  citations: number; // 인용 확인 pending → /reconcile
  inbox: number;     // 여정에 남은 논문 수 → /inbox
  venue: number;     // 정본 미연결 후보 → /venues/confirm (뱃지 합산 제외)
};

export const loadOpsQueueCounts = cache(async function loadOpsQueueCounts(db: Db): Promise<OpsQueueCounts> {
  const [citPending] = await db.select({ n: count() }).from(citations).where(eq(citations.status, "pending"));
  const journey = await loadJourneyQueue(db);
  const venueRows = await db.select({ venue: papers.venue }).from(papers).where(isNull(papers.venueId));
  return {
    citations: Number(citPending?.n ?? 0),
    inbox: journey.remaining,
    venue: venueRows.filter((r) => isVenueCandidate(null, r.venue)).length,
  };
});

/** nav 뱃지 총량 — 2덱 합산(venue 제외, 순수). */
export function opsBadgeTotal(c: OpsQueueCounts): number {
  return c.citations + c.inbox;
}
```
- `import { loadJourneyQueue } from "@/journey/queue";` 추가 · `classifyInbox`·`notInArray`·`and`는 다른 곳(inboxTotal·needsLlm)에서 계속 쓰이는지 tsc가 가리키는 대로 정리.
- `loadStatusData`의 매핑 갱신: `classify: deck.inbox` · `venueCandidates: deck.venue`(`StatusQueue` 필드명은 무변 — /status 표의 다른 줄들과 함께 사이클 2에서 정리).
- `StatusQueue.classify` 주석을 "여정에 남은 논문 수(카드 수 아님)"로.

`src/ops/queue-cycle.ts`: `QUEUE_DECKS`의 키 2개(`classify`→`inbox`, `venueCandidates`→`venue`)와 라벨 `"분류 인박스"`→`"인박스 여정"`.

`src/app/status/page.tsx:103`: 라벨·hint 한 줄 —
```tsx
    { label: "인박스 여정", n: queue.classify, href: withFrom("/inbox", "/status"), hint: "도착 → 메타 확인 → 분류 → 정리가 아직 안 끝난 논문 수(카드 수가 아니다)" },
```

`src/app/layout.tsx`: 주석 2줄을 "트리아지 3덱 합산" → "인용 확인 + 인박스 여정(게재처 확정은 제외 — /status 카드만)"으로. 코드는 무변(`opsBadgeTotal`이 규칙을 안다).

`src/app/nav.tsx`: `title="인용 확인 + 분류 인박스 + 출처 확정 대기 합계"` → `title="인용 확인 + 인박스 여정 대기 합계"` · 옆 주석 1줄 동기.

`src/app/home/home-data.ts`:
```ts
  // 인박스 집계는 여정 큐와 **같은 원천**이다(§6.1) — 카드 수를 세면 nav 뱃지와 두 숫자가 갈라진다.
  // (Home 3블록 자체의 재구성은 T5 — 여기는 원천 교체만.)
  const journey = await loadJourneyQueue(db);
```
`HomePayload.inbox`를 `{ remaining: number }`로 바꾸고 반환을 `inbox: { remaining: journey.remaining }`으로. 구 `classifyPending` 쿼리와 `classifyInbox`·`notInArray` import 삭제(tsc가 가리키는 대로).

`src/app/page.tsx`: 하단 신호 줄 2곳 —
```tsx
        {(newsCount > 0 || home.inbox.remaining > 0) && (
```
```tsx
            {home.inbox.remaining > 0 && (
              <Link href={withFrom("/inbox", "/")} style={{ color: "var(--muted)" }}>
                정리할 논문 {home.inbox.remaining}편 →
              </Link>
            )}
```

```bash
npx vitest run --maxWorkers=4 2>&1 | tail -6   # 기대: 전량 초록
npx tsc --noEmit -p .                           # 기대: 0 오류
```

- [ ] **Step 20: 커밋 E**

```bash
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T4-5.txt <<'EOF'
feat(ops): nav 뱃지·홈 집계를 여정 큐 한 원천으로 — 카드 수 → 남은 논문 수

- status-data: OpsQueueCounts = { citations, inbox, venue }. inbox = loadJourneyQueue(db).remaining
  (제안 3장이 한 논문에서 나와도 1편). venue는 별도 키로 빼고 opsBadgeTotal 합산에서 제외(§6.1)
- queue-cycle 키·라벨("인박스 여정") · /status 표 한 줄 · nav title · layout 주석
- home-data.inbox = { remaining }(같은 원천) · 홈 하단 신호 "정리할 논문 N편"
- 기존 핀 갱신 이유: 뱃지의 단위가 카드에서 논문으로 바뀌었다(구 "note_* 포함" it은 계산 자체가 폐지)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git add src/ops/status-data.ts src/ops/queue-cycle.ts src/app/status/page.tsx src/app/layout.tsx \
        src/app/nav.tsx src/app/home/home-data.ts src/app/page.tsx \
        tests/ops/status-data.test.ts tests/ops/queue-cycle.test.ts tests/home/home-data.test.ts
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T4-5.txt
```

---

- [ ] **Step 21: 최종 검문**

```bash
npx tsc --noEmit -p .                                  # 기대: 0 오류
npx vitest run --maxWorkers=4 2>&1 | tail -8           # 기대: 전량 초록(N0 - 삭제분 + 신규분)
grep -rn "inbox-data\|inbox-filter\|inbox-client\|classify/evolution\|area-bridge" src tests scripts   # 기대: 0건
grep -rn "mapAllTasks\|evolutionProposals" src tests scripts                                            # 기대: 0건
grep -rn "proposeTasksForUnclassified" src tests scripts                                                # 기대: 0건(D-T4-3)
grep -rn "proposeForPaper" src | sort                                                                   # 기대: 정의 1 + steps.ts 1 + card-data.ts 1
grep -rn "loadJourneyCardData" src/app/inbox/page.tsx | wc -l                                           # 기대: 1(요청당 카드 1편분)
ls src/app/journey/card-style.tsx                                                                       # 기대: 존재(.ts가 아니다 — Card가 JSX를 돌려준다)
git status --short                                     # 기대: 작업 트리에 이 태스크 파일 미커밋 0
                                                       #       (.superpowers/의 커밋 메시지 5개는 커밋 금지 경로라 스테이징하지 않는다)
git log --oneline -5                                   # 기대: 커밋 A~E 5개
git log -5 --format=%B | grep -c '<Step'               # 기대: 0(자리표시자 잔여 없음)
```

**인계(T5·코디네이터):**
- 허브 "제안" 탭(`papers/[id]/paper-suggestions-{data,tab}.tsx` + `note-suggestion-card.tsx`)은 T4가 **살려 둔 채** 옮겨만 놨다. T5가 탭 본문을 suggest 단계 `JourneyCard variant="inline"`(단계가 suggest가 아니면 "정리할 제안 없음" 한 줄)으로 대체하고, `NoteSuggestionCard`·`NoteSuggestionRow`와 그 로더를 `git rm`하며, `tests/home/paper-suggestions-tab-render.test.tsx`를 새 본문에 맞춰 다시 쓴다(D-T4-1). 단건 `POST /api/classify`는 무변(§10).
- Home 정리 블록(T5)은 `loadJourneyQueue`(흡수 알림·첫 논문·남은 수)와 `loadJourneyCardData`(그 첫 논문 카드)를 그대로 쓰면 된다 — `/inbox` page.tsx가 같은 조합을 쓰는 예시다.
- `JourneyCard`의 `primaryActionRef`는 **선택 prop**이다. T5의 `collapsed`(논문 페이지)·`inline`(Home·제안 탭) 호출부는 넘기지 않아도 되고, 넘기지 않으면 카드 동작·렌더 결과가 같다.


---

### Task 5: 논문 페이지 상단 카드 치환 · Home '오늘의 관측' 3블록 (화면·V)

스펙 §6.2(논문 페이지) + §6.3(Home = 오늘의 관측) 전부. T4가 만든 `JourneyCard`·`loadJourneyCardData`·`loadJourneyQueue`를 **소비만** 한다 — 이 태스크는 새 로더·새 API를 만들지 않는다(여정 규칙을 두 번 적지 않는다). 논문 페이지는 "다음 행동" 배지 자리를 단계에 따라 접힌 카드로 갈아 끼우고, Home은 New(pending_entry) 절을 폐지하며 정리→읽기→회수 3블록으로 접힌다.

> **제약(HEADER 구현자 제약 재기재):** `claude -p`·codex 실행 금지(실측은 코디네이터) · 실DB 쓰기 금지·마이그레이션 적용 금지(생성은 T1) · dev 서버 재시작 금지 · 실 네트워크 금지 · `.claude/`·`storage/`·`output/`·`.superpowers/` 커밋 금지 · `git add` 경로 지정 · 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`(`git commit -F`, BOM 금지) · ARCHITECTURE.md는 Edit 단일 줄 치환만 · 전량 vitest는 `--maxWorkers=4` · 기존 테스트 핀 깨지면 의도된 변경만 갱신(이유를 커밋 메시지에).
>
> **추가 제약(이 태스크 고유):** `src/app/terms.ts`는 **한 줄 삽입만**(키 1개 추가 — 기존 키 수정·삭제 금지. 쓰이지 않게 되는 `queueNew` 키도 **남긴다**: 이 태스크의 terms 접촉은 삽입 1줄이 전부다). `src/journey/*`·`src/app/journey/*`·`src/app/inbox/*`·`src/app/api/**` **무접촉**(T4 소유 — 카드·큐·API는 읽기만 한다). `src/onboarding/readiness.ts`도 무접촉: `pendingEntryList`는 호출부만 끊고 모듈은 남긴다(`tests/onboarding/readiness.test.ts`가 계속 핀한다).
>
> **완료 조건:** `npx tsc --noEmit -p .` 0 오류 · `npx vitest run --maxWorkers=4` 전량 초록 · `src/app/home/arrival-card.tsx` 삭제 + 잔여 참조 0(`git grep -n "arrival-card\|ArrivalRows"` → 0) · `git grep -n "pendingEntry" src/app` → 0 · `git grep -n "NoteSuggestionCard\|NoteSuggestionRow" -- src tests` → 0 · `git grep -n "loadPaperSuggestions\|PaperSuggestions\b" -- src tests` → 0 · `git grep -n "hasPendingClassification" -- src tests` → 0 · 커밋 2개(A: 논문 페이지, B: Home) 모두 `git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T5-<n>.txt` + 트레일러 · 자리표시자 잔여 0.

**Files:**
- Create: `src/app/home/triage-block.tsx` · `src/app/home/absorbed-notice.tsx` · `tests/home/triage-block-render.test.tsx` · `tests/home/sky-field-render.test.tsx` · `tests/home/reading-queue-render.test.tsx`
- Modify: `src/app/papers/[id]/paper-next-action.tsx`(`PaperHeaderAction` 추가 — 기존 `PaperNextAction` 기본 수출 무변) · `src/app/papers/[id]/page.tsx`(import 3줄 · 제안 로더 → 여정 카드 1방 · `nextActionBase` · 헤더 자리 · 탭 배선) · `src/app/papers/[id]/paper-suggestions-tab.tsx`(**본문 전면 교체** — 여정 suggest 카드 흡수, R4) · `src/app/home/sky-field.tsx`(`compact` prop) · `src/app/home/home-data.ts`(pendingEntry·inbox 집계 제거 → `journey`·`journeyFirstCard`) · `src/app/home/reading-queue.tsx`(New 절·pendingEntry prop 제거) · `src/app/page.tsx`(2단 재배치·`SkyField compact`·하단 신호 줄) · `src/app/terms.ts`(**한 줄 삽입** — `triage`)
- Delete: `src/app/home/arrival-card.tsx`(유일 소비자가 `reading-queue.tsx`였음 — Step 10에서 grep으로 재확인) · `src/app/papers/[id]/note-suggestion-card.tsx`(T4가 바이트 이동만 해 둔 구 `NoteSuggestionCard` — R4) · `src/app/papers/[id]/paper-suggestions-data.ts`(구 논문 스코프 로더 + `NoteSuggestionRow` 타입 — R4) · `tests/notes/paper-suggestions.test.ts`(그 로더의 전용 테스트 4건)
- Test(수정): `tests/home/paper-next-action-render.test.tsx`(치환 분기 describe 추가) · `tests/home/paper-suggestions-tab-render.test.tsx`(**전문 교체** — 여정 카드/빈 문구 2케이스) · `tests/home/home-data.test.ts`(`loadHomeData — 분류 제안 카운트` describe 교체)
- 무접촉(읽기만): `src/journey/*` · `src/app/journey/*` · `src/onboarding/readiness.ts` · `src/insights/paper-next-action.ts` · `src/ops/status-data.ts`

**Interfaces:**
- Consumes(T1·T4 산출 — 시그니처 그대로):
  - `getJourneyStage`·`JourneyStage`(`@/journey/stage`) — 이 태스크는 직접 호출하지 않는다(카드 데이터의 `stage`만 읽는다).
  - `loadJourneyCardData(db, paperId): Promise<JourneyCardData | null>` · `JourneyCardData`(`@/journey/card-data`).
  - `loadJourneyQueue(db): Promise<JourneyQueue>` · `JourneyQueue = { items; awaitingNotes; absorbedNotices; remaining }`(`@/journey/queue`).
  - `JourneyCard(props: { data: JourneyCardData; variant: "inline" | "focus" | "collapsed"; from: string; onDone?: (paperId: string) => void })` — 기본 수출(`@/app/journey/journey-card`). 이 태스크는 `variant="collapsed"`(논문 헤더)와 `variant="inline"`(허브 "제안" 탭 · Home 정리 블록) 둘을 쓴다.
  - `POST /api/papers/[id]/events/ack { eventId } → { ok: true }`(T2).
- Produces:
  - `export function PaperHeaderAction(props: { journeyCard: JourneyCardData | null; base: Omit<PaperNextActionInput, "readingProgress">; initialAction: PaperNextAction; from: string }): JSX.Element` — `src/app/papers/[id]/paper-next-action.tsx`. **치환 판정 한 곳**: `journeyCard != null && journeyCard.stage !== "done"`이면 `JourneyCard variant="collapsed"`(+ `onDone` → `router.refresh()`), 아니면 기존 `PaperNextAction`.
  - `export default function PaperSuggestionsTab(props: { journeyCard: JourneyCardData | null; from: string }): JSX.Element` — `src/app/papers/[id]/paper-suggestions-tab.tsx`(**prop 3개 교체** — 구 `taskLinks`·`conceptLinks`·`benchmarkLinks` 폐지). `journeyCard.stage === "suggest"`면 `JourneyCard variant="inline"`, 아니면 "정리할 제안 없음" 한 줄.
  - `export default function SkyField(props: { compact?: boolean })` — `src/app/home/sky-field.tsx`. `compact`면 배경 별밭 높이가 절반(100vh → 50vh).
  - `export type AbsorbedNotice = JourneyQueue["absorbedNotices"][number]`(= `{ eventId; paperId; title; uploadedAt: Date }` — 형상 원천은 T4의 큐 하나) · `export default function AbsorbedNotices(props: { notices: AbsorbedNotice[] })` — `src/app/home/absorbed-notice.tsx`.
  - `export default function TriageBlock(props: { notices: AbsorbedNotice[]; first: JourneyCardData | null; remaining: number })` — `src/app/home/triage-block.tsx`.
  - `HomePayload`(변경): `pendingEntry`·`inbox` **삭제**, `journey: JourneyQueue` · `journeyFirstCard: JourneyCardData | null` **추가**.
  - `ReadingQueue`(변경): `pendingEntry` prop **삭제**(나머지 prop 무변).
  - `TERM.triage = { en: "Triage", ko: "정리" }` — `src/app/terms.ts` 한 줄.

---

- [ ] **Step 0: 기준선 실측(브랜치·tsc·스위트·T1/T4 실제 시그니처)**

```bash
git branch --show-current                      # 기대: 여정 사이클 브랜치(master면 중단·보고)
git status --short                             # 기대: .claude/·output/ 외 미커밋 없음. src/ 미커밋이 보이면 그 파일은 건드리지 않고 보고
npx tsc --noEmit -p .                          # 기대: 오류 0
npx vitest run --maxWorkers=4 2>&1 | tail -8   # 기대: 전량 초록 — 통과 수 N0을 기록(커밋 본문에 쓴다)
```

이어서 **T1·T4가 실제로 만든 것**을 눈으로 확인한다(플랜이 아니라 코드가 정본):

```bash
sed -n '1,40p' src/journey/card-data.ts        # loadJourneyCardData 시그니처·JourneyCardData 유니온
sed -n '1,40p' src/journey/queue.ts            # JourneyQueue 필드명(items·absorbedNotices·remaining)
sed -n '1,30p' src/app/journey/journey-card.tsx # JourneyCard props(variant·from·onDone)·기본 수출 여부
grep -n "PaperNextActionInput" -A 20 src/insights/paper-next-action.ts   # T1이 필드를 늘렸는지
grep -n "hasPendingClassification" tests/home/paper-next-action-render.test.tsx   # 기대: 0건(T1 Step 13이 이미 base를 여정 3필드로 갈아 뒀다)
ls "src/app/papers/[id]/note-suggestion-card.tsx" "src/app/papers/[id]/paper-suggestions-data.ts"   # 기대: 둘 다 존재(T4의 바이트 이동분 — Step 2c에서 지운다)
```

- `PaperNextActionInput`이 T1에서 늘어났다면(예: `metaSource`·`metaConfirmedAt`·`triageConfirmedAt`) Step 2의 `nextActionBase`에 **papers 컬럼에서 그대로** 실어 준다(규칙을 다시 적지 않는다 — 값만 전달).
- `JourneyQueue.absorbedNotices[].uploadedAt`이 `Date`가 아니라면 Step 5·6의 `AbsorbedNotice` 타입을 실제 타입에 맞춘다.
- 위 셋 중 하나라도 계약과 다르면 **중단하고 코디네이터에게 보고**한다(추측으로 어댑터를 끼우지 않는다).

---

#### 커밋 A — 논문 페이지 상단 카드 치환(§6.2)

- [ ] **Step 1: 실패 테스트 — `PaperHeaderAction` 치환 분기** `tests/home/paper-next-action-render.test.tsx`를 아래 전체로 교체한다(기존 두 케이스는 그대로 살아 있고, 치환 describe가 붙는다).

> 이 파일은 **T1 Step 13이 이미 `base`를 여정 3필드로 갈아 둔 상태**다(`hasPendingClassification` 폐지 · `metaSource`·`metaConfirmedAt`·`triageConfirmedAt` 추가). 아래 전문은 그 상태를 그대로 담고 있다 — 구 필드로 되돌리면 `PaperNextActionInput`에 없는 키가 되어 tsc가 빨개진다.

```tsx
/**
 * 다음 행동 CTA의 **요소 선택** 정적 렌더(entity-lane-chips-render.test.tsx와 같은 기법).
 *
 * 잡는 계약(리뷰 라운드 2): 노트 단계는 같은 라우트 안의 **탭 전환**이라 링크로는 닿지 않는다 —
 * 다음 행동은 탭 바 위 헤더(모든 탭 공통)에 있고 노트 절은 개요 탭 패널 안에만 렌더되므로,
 * `#note-sec-…` 링크는 개요 밖 탭에서 리마운트도 대상 요소도 없이 조용히 무동작이 된다.
 * 그래서 anchor가 붙은 단계만 <button>(revealNoteSection 브리지 호출)으로 서야 한다.
 * 순수 규칙(paper-next-action.test.ts)만 핀되면 이 분기가 링크로 되돌아가도 전량 초록이다.
 *
 * 인박스 여정 §6.2 추가: 헤더 자리는 **단계에 따라 통째로 갈린다** — repair·confirm_meta·classify·
 * suggest면 접힌 여정 카드, done이면 기존 배지. 판정이 page.tsx(서버, 렌더 불가)에 있으면 이 회귀를
 * 테스트로 잡을 수 없어 `PaperHeaderAction` 한 곳으로 내렸다 — 여기가 그 분기의 유일한 핀이다.
 *
 * ⚠ onClick이 브리지를 부르는지는 여기서 못 잡는다 — renderToStaticMarkup은 이벤트를 붙이지도
 * 실행하지도 않고, 저장소에 jsdom 환경이 없다(vitest.config.ts environment: "node").
 * 잡는 것은 "어떤 요소로 서는가"까지다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import PaperNextAction, { PaperHeaderAction } from "@/app/papers/[id]/paper-next-action";
import { getPaperNextAction, type PaperNextActionInput } from "@/insights/paper-next-action";
import type { JourneyCardData } from "@/journey/card-data";

const routerStub = {
  push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {},
} as never;

const base: Omit<PaperNextActionInput, "readingProgress"> = {
  paperId: "paper-1",
  paperStatus: "ready",
  pdfPath: "/papers/paper-1.pdf",
  // 여정 단계 입력(스펙 §3.1) — 구 hasPendingClassification 폐지(T1). 기본은 "도착·분류가 끝난 논문".
  metaSource: "arxiv_id",
  metaConfirmedAt: null,
  triageConfirmedAt: new Date("2026-09-19T00:00:00Z"),
  highlightCount: 0,
  hasNoteSummary: false,
  pendingSuggestionCount: 0,
  from: "/library",
};

const render = (over: Partial<PaperNextActionInput>) => {
  const input = { ...base, readingProgress: null, ...over };
  return renderToStaticMarkup(<PaperNextAction base={input} initialAction={getPaperNextAction(input)} />);
};

describe("PaperNextAction — CTA 요소", () => {
  it("노트 단계는 링크가 아니라 버튼으로 선다(해시 링크는 탭 밖에서 무동작)", () => {
    const html = render({ hasNoteSummary: true });
    expect(html).toContain("정리 노트 보기");
    expect(html).toContain("<button");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("note-sec-"); // 해시로 닿으려 하지 않는다
    // 라운드 3: 버튼 리셋이 CTA 타이포를 먹지 않는다 — `font:inherit` 단축 속성은 뒤에 오면
    // font-size·font-weight를 되돌려 노트 CTA만 작아진다. fontFamily로 좁히고 순서도 앞이어야 한다.
    const style = /<button[^>]*style="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(style).toContain("font-size:12px");
    expect(style).toContain("font-weight:700");
    expect(style).not.toMatch(/font:[^;]*inherit/);
    expect(style.indexOf("font-family:inherit")).toBeLessThan(style.indexOf("font-size:12px"));
  });

  it("링크로 닿는 단계는 그대로 <a>다", () => {
    const review = render({ highlightCount: 1 });
    expect(review).toContain("<a ");
    expect(review).not.toContain("<button");
    expect(review).toContain("/review?paper=paper-1");

    const explore = render({});
    expect(explore).toContain("<a ");
    expect(explore).not.toContain("<button");
  });
});

// ── 인박스 여정 §6.2 — 헤더 자리 치환 ─────────────────────────────────
const NEXT_ACTION_LABEL = "이 논문의 다음 행동"; // PaperNextAction <section aria-label>

const classifyCard: JourneyCardData = {
  stage: "classify",
  paper: { id: "paper-1", title: "Attention Is All You Need" },
  tasks: [],
  candidate: null,
  taskOptions: [],
};
const doneCard: JourneyCardData = {
  stage: "done",
  paper: { id: "paper-1", title: "Attention Is All You Need" },
};

const header = (journeyCard: JourneyCardData | null) => {
  const input = { ...base, readingProgress: null };
  return renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <PaperHeaderAction
        journeyCard={journeyCard}
        base={input}
        initialAction={getPaperNextAction(input)}
        from="/papers/paper-1"
      />
    </AppRouterContext.Provider>,
  );
};

describe("PaperHeaderAction — 여정 단계에 따른 헤더 치환(§6.2)", () => {
  it("여정 진행 중(classify)이면 배지 대신 접힌 여정 카드가 선다", () => {
    const html = header(classifyCard);
    expect(html).not.toContain(NEXT_ACTION_LABEL); // 배지는 자리를 내준다(둘이 겹치면 헤더가 두 번 말한다)
    expect(html).toContain("Attention Is All You Need"); // collapsed = 제목 줄 + 펼치기
  });

  it("done이면 기존 다음 행동 배지가 그대로 선다", () => {
    const html = header(doneCard);
    expect(html).toContain(NEXT_ACTION_LABEL);
    expect(html).toContain("다음 논문 찾기"); // base 입력의 explore 단계
  });

  it("카드 데이터가 없으면(로드 실패·미지 논문) 기존 배지로 조용히 떨어진다", () => {
    const html = header(null);
    expect(html).toContain(NEXT_ACTION_LABEL);
  });
});
```

```bash
npx vitest run tests/home/paper-next-action-render.test.tsx --maxWorkers=4
# 기대: 실패 — "PaperHeaderAction" is not exported / 치환 describe 3건 전부 빨강.
# (기존 2건은 초록 유지 — 빨강이 3건이 아니면 기존 케이스를 건드린 것이므로 되돌린다.)
```

- [ ] **Step 2: 구현 — `PaperHeaderAction` + `page.tsx` 치환**

① `src/app/papers/[id]/paper-next-action.tsx` — 파일 **맨 끝**에 아래를 덧붙이고, 상단 import 3줄을 보탠다(기존 `PaperNextAction` 본문·기본 수출은 한 글자도 바꾸지 않는다).

상단 import 블록(현행 :3-7)을 다음으로 교체:

```tsx
import { useCallback, useContext, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { loadProgress } from "@/viewer/reading-store";
import { getPaperNextAction, type PaperNextAction, type PaperNextActionInput } from "@/insights/paper-next-action";
import JourneyCard from "@/app/journey/journey-card";
import type { JourneyCardData } from "@/journey/card-data";
import { ReaderBridgeContext } from "./reader-shell";
```

파일 끝에 추가:

```tsx
/**
 * 논문 허브 헤더의 한 자리(§6.2) — **단계가 주인을 정한다**.
 *   repair·confirm_meta·classify·suggest → 여정 카드 `variant="collapsed"`(제목 줄 + 펼치기).
 *   done(또는 카드 데이터 없음) → 기존 "다음 행동" 배지.
 * 판정이 page.tsx(서버 컴포넌트)에 있으면 렌더 테스트가 닿지 못해 여기로 내렸다 —
 * 치환 규칙의 유일한 거처다(paper-next-action-render.test.tsx가 두 분기를 다 핀한다).
 *
 * 카드 데이터는 서버가 `loadJourneyCardData` **1방**으로 이미 읽어 넘긴다(클라 재조회 없음).
 * onDone은 `router.refresh()` — 서버 컴포넌트를 다시 태워 카드가 다음 단계로 바뀌거나 배지로
 * 돌아오게 한다(낙관 갱신을 이 자리에 두지 않는 이유: 헤더는 논문 페이지 전체 데이터의 요약이라
 * 일부만 앞질러 바꾸면 아래 탭들과 어긋난다).
 */
export function PaperHeaderAction({
  journeyCard,
  base,
  initialAction,
  from,
}: {
  journeyCard: JourneyCardData | null;
  base: Omit<PaperNextActionInput, "readingProgress">;
  initialAction: PaperNextAction;
  from: string;
}) {
  const router = useRouter();
  if (journeyCard && journeyCard.stage !== "done") {
    return <JourneyCard data={journeyCard} variant="collapsed" from={from} onDone={() => router.refresh()} />;
  }
  return <PaperNextAction base={base} initialAction={initialAction} />;
}
```

② `src/app/papers/[id]/page.tsx`

- `import PaperNextAction from "./paper-next-action";` 줄(파일 끝머리 import 묶음 — T1이 손댄 :2·:5 import와는 다른 줄)을 아래 둘로 교체하고, 그 아래 `getPaperNextAction` import 줄은 그대로 둔다:

```tsx
import { PaperHeaderAction } from "./paper-next-action";
import { loadJourneyCardData } from "@/journey/card-data";
```

- `const suggestions = await loadPaperSuggestions(db, id).catch(…)` 한 줄 **바로 뒤**에 삽입(Step 2c가 그 위 줄을 지우면 이 줄이 제안 조회의 자리를 그대로 이어받는다 — 논문 페이지의 pending 조회가 1회로 줄어든다):

```tsx
  // 여정 카드(§6.2) — 헤더 한 자리의 주인을 정하는 **1방** 조회. 실패는 조용히 null(배지로 폴백) —
  // 헤더 한 줄 때문에 논문 페이지 전체가 무너지지 않게 한다(hub·relations와 같은 catch 관례).
  const journeyCard = await loadJourneyCardData(db, id).catch(() => null);
```

- 헤더의 `<PaperNextAction base={nextActionBase} initialAction={initialNextAction} />` 한 줄 교체:

```tsx
                  <PaperHeaderAction
                    journeyCard={journeyCard}
                    base={nextActionBase}
                    initialAction={initialNextAction}
                    from={`/papers/${id}`}
                  />
```

> `nextActionBase`의 여정 3필드(`paper.metaSource`·`paper.metaConfirmedAt`·`paper.triageConfirmedAt`)는 **T1 Step 16 ④가 이미 넣어 뒀다** — 이 스텝은 그 조립을 건드리지 않는다(규칙은 `getJourneyStage`가 이미 안다). Step 0의 실측이 그 3줄을 보여주지 않으면 T1이 덜 돌았다는 뜻이므로 중단하고 보고한다. `pendingSuggestionCount`는 Step 2c가 여정 카드 파생으로 갈아 끼운다.

```bash
npx vitest run tests/home/paper-next-action-render.test.tsx --maxWorkers=4   # 기대: 5건 전부 초록
npx tsc --noEmit -p .                                                        # 기대: 오류 0
```

- [ ] **Step 2b: 실패 테스트 — 허브 "제안" 탭이 여정 suggest 카드가 된다(R4)** `tests/home/paper-suggestions-tab-render.test.tsx`를 아래 전체로 교체한다(구 3섹션 케이스 3건은 사라지고 2건이 들어온다 — 섹션·빈 헤더 가드는 이제 `JourneyCard`가 소유하고 `tests/home/journey-card-render.test.tsx`가 핀한다).

```tsx
/**
 * 허브 "제안" 탭(PaperSuggestionsTab) 정적 렌더 — 인박스 여정 §6.2 · RULINGS R4.
 *
 * 탭 본문은 이제 **여정 suggest 카드 한 장**이다. 구 NoteSuggestionCard 3섹션
 * (TASK/CONCEPT/BENCHMARK)은 폐지했다 — 같은 pending 재료를 두 벌의 화면 규칙으로 그리면
 * 승인·거절·해제가 갈린다(카드는 일괄 처리 API 한 곳을 쓴다).
 *
 * 잡는 계약: **탭 라벨의 수와 본문이 같은 술어를 쓴다**. 구 탭이 JSX 조건 가드로 막던 회귀는
 * "배지 '제안 N' + 빈 탭"이었는데, 이제 page.tsx의 라벨 수도 이 카드의 groups에서 나오므로
 * 단계가 suggest가 아니면 라벨도 0이고 본문도 빈 문구다(구조적으로 어긋날 수 없다).
 * 여기서 핀하는 것은 그 분기 둘 — suggest면 카드, 아니면 한 줄 — 이다.
 *
 * ⚠ renderToStaticMarkup은 이벤트를 붙이지도 실행하지도 않는다(vitest.config.ts environment: "node").
 * onDone의 router.refresh()가 실제로 불리는지는 여기서 못 잡는다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import PaperSuggestionsTab from "@/app/papers/[id]/paper-suggestions-tab";
import type { JourneyCardData } from "@/journey/card-data";

const routerStub = {
  push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {},
} as never;

const render = (journeyCard: JourneyCardData | null) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <PaperSuggestionsTab journeyCard={journeyCard} from="/papers/p-1" />
    </AppRouterContext.Provider>,
  );

const suggestCard: JourneyCardData = {
  stage: "suggest",
  paper: { id: "p-1", title: "Attention Is All You Need" },
  groups: [
    {
      kind: "note_benchmark_link",
      items: [
        {
          id: "s-1", slug: "aime-2024", defaultName: "Aime 2024", reason: "평가에 사용",
          quotes: ["AIME 2024에서 92점"], isNew: true, similar: [],
          looksLikePaperName: false, siblingCount: 0,
        },
      ],
    },
  ],
  autoLinked: [],
};

describe("PaperSuggestionsTab — 여정 suggest 카드 흡수(§6.2 · R4)", () => {
  it("suggest 단계면 여정 카드가 서고 제안 항목(slug·근거)이 보인다", () => {
    const html = render(suggestCard);
    expect(html).toContain("aime-2024");
    expect(html).toContain("평가에 사용");
    expect(html).not.toContain("정리할 제안 없음");
  });

  it("suggest가 아니거나 카드가 없으면 빈 문구 한 줄뿐이다", () => {
    const done = render({ stage: "done", paper: { id: "p-1", title: "T" } });
    expect(done).toContain("정리할 제안 없음");
    expect(done).not.toContain("aime-2024");

    const none = render(null);
    expect(none).toContain("정리할 제안 없음");
  });
});
```

```bash
npx vitest run tests/home/paper-suggestions-tab-render.test.tsx --maxWorkers=4
# 기대: 실패 — 구 PaperSuggestionsTab이 taskLinks/conceptLinks/benchmarkLinks를 요구해 tsc·렌더 둘 다 빨강(2건).
```

- [ ] **Step 2c: 구현 — 탭 본문 교체 · 구 카드·로더 삭제 · `page.tsx` 배선(R4)**

① `src/app/papers/[id]/paper-suggestions-tab.tsx` — 파일 **전문 교체**:

```tsx
"use client";

// 허브 "제안" 탭(§6.2 · RULINGS R4) — 본문은 **여정 suggest 카드 한 장**이다.
//   구 NoteSuggestionCard 3섹션(TASK/CONCEPT/BENCHMARK)과 논문 스코프 로더는 폐지했다:
//   같은 classify_inbox pending을 두 벌의 화면 규칙으로 그리면 승인·거절·해제가 갈린다
//   (여정 카드는 논문 단위 일괄 처리 API 한 곳을 쓰고, 유사 개념·형제 수도 거기서 온다).
//   단계가 suggest가 아니면 정리할 것이 없다 — 탭 라벨의 수(page.tsx)도 같은 groups에서 나오므로
//   "배지 N + 빈 탭"(구 탭이 JSX 가드로 막던 회귀)이 구조적으로 불가능하다.
// onDone은 router.refresh() — 서버 컴포넌트를 다시 태워 다음 단계(보통 done → 빈 문구)로 넘긴다.
//   낙관 제거를 여기 두지 않는 이유는 헤더 카드와 같다: 탭 라벨의 수가 같은 서버 조회에서 오므로
//   본문만 앞질러 비우면 라벨과 어긋난다.
import { useRouter } from "next/navigation";
import JourneyCard from "@/app/journey/journey-card";
import type { JourneyCardData } from "@/journey/card-data";

export default function PaperSuggestionsTab({
  journeyCard,
  from,
}: {
  journeyCard: JourneyCardData | null;
  from: string;
}) {
  const router = useRouter();
  if (journeyCard == null || journeyCard.stage !== "suggest") {
    return (
      <p style={{ fontSize: 14, color: "var(--muted)", margin: 0 }}>정리할 제안 없음</p>
    );
  }
  return <JourneyCard data={journeyCard} variant="inline" from={from} onDone={() => router.refresh()} />;
}
```

② 구 카드·로더·그 전용 테스트 삭제(T4가 바이트 이동만 해 둔 것들 — 마지막 소비자가 방금 끊겼다):

```bash
git rm "src/app/papers/[id]/note-suggestion-card.tsx" "src/app/papers/[id]/paper-suggestions-data.ts" tests/notes/paper-suggestions.test.ts
git grep -n "NoteSuggestionCard\|NoteSuggestionRow" -- src tests   # 기대: 0건
git grep -n "loadPaperSuggestions" -- src tests                    # 기대: page.tsx의 import 1 + 호출 1(③에서 정리)
```

③ `src/app/papers/[id]/page.tsx` — 다섯 자리:

- import 한 줄 삭제: `import { loadPaperSuggestions } from "./paper-suggestions-data";`(바로 아래 `import PaperSuggestionsTab from "./paper-suggestions-tab";` 줄은 **남긴다**).
- `const suggestions = await loadPaperSuggestions(db, id).catch(() => ({ taskLinks: [], conceptLinks: [], benchmarkLinks: [] }));` 한 줄과 그 위 주석 2줄(`// 제안 탭(A-1b) — 전역 /inbox와 동일 원천…`)을 삭제하고, Step 2 ②가 그 자리에 넣은 `journeyCard` 줄 **뒤**에 파생 한 줄을 붙인다:

```tsx
  // 탭 라벨의 제안 수 = suggest 단계 묶음의 합(§4.D). 단계가 suggest가 아니면 앞 단계가 이긴 것이라
  // 0이 맞다(getJourneyStage의 순서 — repair → confirm_meta → classify → suggest). 탭 본문도 같은
  // 카드를 보므로 라벨과 본문이 한 술어를 쓴다. 조회 실패(journeyCard === null)도 0 — 빈 탭과 짝이다.
  const suggestionCount =
    journeyCard?.stage === "suggest" ? journeyCard.groups.reduce((n, g) => n + g.items.length, 0) : 0;
```

- `nextActionBase`의 한 줄 교체 — `pendingSuggestionCount: suggestions.taskLinks.length + suggestions.conceptLinks.length + suggestions.benchmarkLinks.length,` → `pendingSuggestionCount: suggestionCount,`
- `<PaperTabs>`의 한 줄 교체 — `suggestionCount={suggestions.taskLinks.length + suggestions.conceptLinks.length + suggestions.benchmarkLinks.length}` → `suggestionCount={suggestionCount}`
- 탭 본문 배선 교체 — 구 `suggestions={<PaperSuggestionsTab taskLinks={suggestions.taskLinks} conceptLinks={suggestions.conceptLinks} benchmarkLinks={suggestions.benchmarkLinks} />}` 블록(6줄)을 한 줄로:

```tsx
              suggestions={<PaperSuggestionsTab journeyCard={journeyCard} from={`/papers/${id}`} />}
```

```bash
npx vitest run tests/home/paper-suggestions-tab-render.test.tsx tests/home/paper-next-action-render.test.tsx --maxWorkers=4   # 기대: 7건 초록
npx tsc --noEmit -p .                                                    # 기대: 오류 0(미사용 import가 남으면 ③의 삭제가 덜 된 것)
git grep -n "NoteSuggestionCard\|NoteSuggestionRow\|loadPaperSuggestions\|PaperSuggestions\b" -- src tests   # 기대: 0건
```

> `src/notes/note-channels.ts:33` 머리주석이 `paper-suggestions-data.ts의 동형 배선(taskLinks류 + PaperSuggestions 키)`을 "수동 잔류" 사례로 든다 — 이 스텝으로 그 사례가 사라진다. `note-channels.ts`는 **이 태스크 무접촉**(T6 소유)이므로 여기서 고치지 않고 인계 보고에 적는다.

- [ ] **Step 3: 커밋 A**

```bash
git add "src/app/papers/[id]/paper-next-action.tsx" "src/app/papers/[id]/page.tsx" \
        "src/app/papers/[id]/paper-suggestions-tab.tsx" \
        tests/home/paper-next-action-render.test.tsx tests/home/paper-suggestions-tab-render.test.tsx
# Step 2c의 git rm 3건(note-suggestion-card.tsx · paper-suggestions-data.ts · tests/notes/paper-suggestions.test.ts)은
# 이미 staged다 — git add -u로 디렉터리를 쓸어 담지 않는다(다른 세션의 미커밋을 삼킬 수 있다).
git status --short   # 기대: 위 5 + 삭제 3 = 8줄. .claude/·output/이 staged에 없어야 한다
```

커밋 메시지 파일 `.superpowers/sdd/2026-09-19-inbox-journey/cm-T5-1.txt`(Write 도구, BOM 금지 — `git add`에는 넣지 않는다) 후 `git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T5-1.txt`:

```
feat(journey): 논문 페이지 헤더·"제안" 탭을 여정 카드로 치환 — 구 NoteSuggestionCard 폐지

스펙 §6.2 · RULINGS R4. 논문 허브의 두 자리를 같은 카드 한 벌로 모았다.

헤더: 주인을 PaperHeaderAction 한 곳이 정한다(page.tsx는 서버라 렌더 테스트가 닿지 못해
판정을 클라로 내렸다). repair·confirm_meta·classify·suggest는 JourneyCard variant="collapsed",
done·조회 실패는 기존 "다음 행동" 배지 그대로(회귀 없음).

"제안" 탭: 본문을 suggest 단계 JourneyCard variant="inline" 한 장으로 바꾸고, 단계가 suggest가
아니면 "정리할 제안 없음" 한 줄이다. T4가 바이트 이동만 해 둔 note-suggestion-card.tsx와
paper-suggestions-data.ts(로더·NoteSuggestionRow)를 지웠다 — 같은 classify_inbox pending을 두 벌의
화면 규칙으로 그리면 승인·거절·해제가 갈린다. 탭 라벨의 수도 같은 카드의 groups에서 나오므로
"배지 N + 빈 탭"(구 탭이 JSX 가드로 막던 회귀)이 구조적으로 불가능해졌다.

카드 데이터는 loadJourneyCardData 1방이고 onDone은 router.refresh()다 —
구 loadPaperSuggestions 조회가 통째로 사라져 논문 페이지의 pending 조회는 1회로 줄었다.

tests/home/paper-next-action-render.test.tsx: 기존 CTA 요소 핀 2건 유지 + 치환 분기 3건 추가.
tests/home/paper-suggestions-tab-render.test.tsx: 구 3섹션 케이스 3건 → 여정 카드/빈 문구 2건.
  (섹션 가드·빈 헤더 금지는 JourneyCard로 옮겨 갔고 tests/home/journey-card-render.test.tsx가 핀한다.)
tests/notes/paper-suggestions.test.ts: 로더와 함께 삭제(대상 함수 소멸).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

---

#### 커밋 B — Home '오늘의 관측' 3블록(§6.3)

- [ ] **Step 4: 실패 테스트 — `SkyField compact`** `tests/home/sky-field-render.test.tsx` 신설.

```tsx
/**
 * 배경 별밭 높이(§6.3 "별지도는 높이 절반") — 정적 렌더로 캔버스 style만 핀한다.
 * 별 배치(skyLayout)는 이 파일의 관심이 아니다(tests/graph/sky.test.ts 소유) — 여기서 잡는 것은
 * "compact가 실제로 높이를 절반으로 만드는가" 하나다. 구현이 inset:0(=100vh)으로 되돌아가면
 * 홈은 다시 화면 전체가 별밭이 된다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import SkyField from "@/app/home/sky-field";

const styleOf = (html: string) => /<canvas[^>]*style="([^"]*)"/.exec(html)?.[1] ?? "";

describe("SkyField — compact 높이", () => {
  it("기본은 뷰포트 전체 높이(100vh)", () => {
    const style = styleOf(renderToStaticMarkup(<SkyField />));
    expect(style).toContain("height:100vh");
  });

  it("compact면 절반(50vh) — 상단 고정은 유지", () => {
    const style = styleOf(renderToStaticMarkup(<SkyField compact />));
    expect(style).toContain("height:50vh");
    expect(style).toContain("position:fixed");
    expect(style).toContain("top:0");
  });

  it("어느 쪽이든 질감일 뿐 — 클릭을 먹지 않는다", () => {
    for (const html of [renderToStaticMarkup(<SkyField />), renderToStaticMarkup(<SkyField compact />)]) {
      expect(styleOf(html)).toContain("pointer-events:none");
      expect(html).toContain("aria-hidden");
    }
  });
});
```

```bash
npx vitest run tests/home/sky-field-render.test.tsx --maxWorkers=4
# 기대: 실패 — 현행은 inset:0이라 height 선언 자체가 없다("height:100vh" 미포함) · compact prop 미지원.
```

- [ ] **Step 5: 구현 — `SkyField compact`**

`src/app/home/sky-field.tsx`:

① 상수 블록(`const BG = …` 다음 줄)에 추가:

```tsx
// 별밭 높이(§6.3) — 구현이 쓰던 `inset: 0`이 곧 "뷰포트 전체 높이"였다. 그 암묵값을 상수로 끌어내
//   compact가 그 **절반**임을 값으로 못박는다(0.5 곱 리터럴이 아니라 같은 표의 다른 칸).
const FIELD_VH = 100;
const COMPACT_FIELD_VH = 50;
```

② 시그니처·본문:

```tsx
export default function SkyField({ compact = false }: { compact?: boolean } = {}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [rows, setRows] = useState<SkyRow[] | null>(null);
  const heightVh = compact ? COMPACT_FIELD_VH : FIELD_VH;
```

③ `draw` 안의 높이 한 줄 교체(`const h = window.innerHeight;` → ):

```tsx
      const h = Math.round((window.innerHeight * heightVh) / 100);
```

④ 두 번째 `useEffect`의 의존 배열을 `[rows]` → `[rows, heightVh]`로.
   (비니엣 그라데이션 `h * 0.55`는 **그대로 둔다** — 캔버스 높이에 대한 비율이라 절반 높이에서도 같은 구실을 한다.)

⑤ 반환 JSX 교체:

```tsx
  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        width: "100%",
        height: `${heightVh}vh`,
        zIndex: 0,
        pointerEvents: "none",
      }}
    />
  );
```

```bash
npx vitest run tests/home/sky-field-render.test.tsx --maxWorkers=4   # 기대: 3건 초록
```

- [ ] **Step 6: 실패 테스트 — 정리 블록(흡수 알림·첫 카드·남은 N·0편)** `tests/home/triage-block-render.test.tsx` 신설.

```tsx
/**
 * 홈 '오늘의 관측' 왼쪽 **정리** 블록(§6.3) — 정적 렌더(renderToStaticMarkup + AppRouterContext 스텁).
 * 잡는 계약 넷:
 *   ① 흡수 알림은 카드가 아니라 한 줄이고 [닫기]가 붙는다(무음 흡수를 사람이 알 유일한 자리).
 *   ② 여정 큐 첫 논문은 펼쳐진 inline 카드로 선다(홈에서 바로 한 편이 끝난다).
 *   ③ 나머지는 "남은 N편 → 차례로 처리"(/inbox?mode=focus) 링크 하나로만 — 목록을 홈에 펴지 않는다.
 *   ④ 0편이면 "정리할 것 없음" 한 줄(빈 껍데기·가짜 할 일 금지).
 * 카드 내부 문법은 T4(JourneyCard) 소유라 여기서 검사하지 않는다 — 제목이 실렸는지까지다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import TriageBlock from "@/app/home/triage-block";
import type { AbsorbedNotice } from "@/app/home/absorbed-notice";
import type { JourneyCardData } from "@/journey/card-data";

const routerStub = {
  push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {},
} as never;

const firstCard: JourneyCardData = {
  stage: "classify",
  paper: { id: "p1", title: "Attention Is All You Need" },
  tasks: [],
  candidate: null,
  taskOptions: [],
};

const notices: AbsorbedNotice[] = [
  { eventId: "e1", paperId: "p9", title: "Deep Residual Learning", uploadedAt: new Date("2026-09-18T04:00:00Z") },
];

const render = (props: { notices: AbsorbedNotice[]; first: JourneyCardData | null; remaining: number }) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <TriageBlock {...props} />
    </AppRouterContext.Provider>,
  );

describe("TriageBlock — 정리 블록(§6.3)", () => {
  it("흡수 알림은 제목 한 줄 + [닫기]로 선다", () => {
    const html = render({ notices, first: firstCard, remaining: 3 });
    expect(html).toContain("Deep Residual Learning");
    expect(html).toContain("닫기");
    expect(html).toContain("흡수"); // 무슨 일이 있었는지 한 마디로 말한다
  });

  it("첫 논문은 펼쳐진 카드로, 나머지는 '남은 N편 → 차례로 처리' 링크로만 선다", () => {
    const html = render({ notices: [], first: firstCard, remaining: 3 });
    expect(html).toContain("Attention Is All You Need");
    expect(html).toContain("남은 2편"); // remaining 3 - 화면에 선 1편
    expect(html).toContain("차례로 처리");
    expect(html).toContain("/inbox?mode=focus");
  });

  it("남은 편이 없으면(1편뿐) 편수 없이 링크만", () => {
    const html = render({ notices: [], first: firstCard, remaining: 1 });
    expect(html).toContain("차례로 처리");
    expect(html).not.toContain("남은 0편");
    expect(html).not.toMatch(/남은 \d+편/);
  });

  it("0편이면 '정리할 것 없음' 한 줄 — 카드도 링크도 없다", () => {
    const html = render({ notices: [], first: null, remaining: 0 });
    expect(html).toContain("정리할 것 없음");
    expect(html).not.toContain("차례로 처리");
    expect(html).not.toContain("mode=focus");
  });

  it("블록 라벨은 terms.ts 단일 원천(Triage(정리))", () => {
    expect(render({ notices: [], first: null, remaining: 0 })).toContain("Triage(정리)");
  });
});
```

```bash
npx vitest run tests/home/triage-block-render.test.tsx --maxWorkers=4
# 기대: 실패 — Cannot find module '@/app/home/triage-block'(5건 전부 빨강).
```

- [ ] **Step 7: 구현 — `absorbed-notice.tsx` · `triage-block.tsx` · terms 한 줄**

① `src/app/terms.ts` — :27(`citationReview` 줄) 뒤에 **한 줄만** 삽입:

```ts
  triage: { en: "Triage", ko: "정리" }, // 인박스 여정 §6.3 — 홈 '오늘의 관측' 왼쪽 정리 블록 라벨.
```

② `src/app/home/absorbed-notice.tsx` 신설:

```tsx
"use client";

// 흡수 알림(§6.3 · D3) — 같은 논문이 다시 올라와 기존 논문에 **무음으로** 접힌 사실을 사람에게
//   알리는 한 줄. 카드가 아니다: 결정할 것이 없고 확인만 하면 되므로 [닫기] 하나뿐이다.
//   [닫기] = POST /api/papers/[id]/events/ack { eventId }(paper_events.acknowledged_at) 이고
//   화면은 응답을 기다리지 않고 **낙관 제거**한다 — 실패해도 다음 조회에 그대로 다시 뜨므로
//   되돌릴 상태가 없다(알림 한 줄의 손실 비용 0). 서버 재조회도 부르지 않는다: 이 줄이 사라지는 것
//   말고는 홈의 어떤 수치도 바뀌지 않는다.

import { useState } from "react";
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { fmtDate } from "@/app/format-time";
// 형상의 단일 원천은 여정 큐(T4)다 — 같은 구조를 두 벌 선언하면 한쪽이 바뀌어도 tsc가 조용하다
// (구조적 타이핑). 타입 전용 import라 서버 모듈이 클라이언트 번들에 실리지 않는다.
import type { JourneyQueue } from "@/journey/queue";

export type AbsorbedNotice = JourneyQueue["absorbedNotices"][number];

export default function AbsorbedNotices({ notices }: { notices: AbsorbedNotice[] }) {
  const [dismissed, setDismissed] = useState<string[]>([]);
  const rows = notices.filter((n) => !dismissed.includes(n.eventId));
  if (rows.length === 0) return null;

  return (
    <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4 }}>
      {rows.map((n) => (
        <li key={n.eventId} style={{ display: "flex", alignItems: "baseline", gap: 6, fontSize: 12, color: "var(--muted)", minWidth: 0 }}>
          <span style={{ flex: "0 0 auto" }}>{fmtDate(n.uploadedAt)}</span>
          <Link
            href={withFrom(`/papers/${n.paperId}`, "/")}
            title={n.title ?? undefined}
            style={{ color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}
          >
            {n.title ?? "(제목 인식 중)"}
          </Link>
          <span style={{ flex: "0 0 auto" }}>— 같은 논문이라 기존 논문에 흡수했습니다</span>
          <button
            type="button"
            onClick={() => {
              setDismissed((prev) => [...prev, n.eventId]); // 낙관 제거 먼저 — 응답을 기다리지 않는다
              void fetch(`/api/papers/${n.paperId}/events/ack`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ eventId: n.eventId }),
              }).catch(() => {});
            }}
            style={{
              marginLeft: "auto", flex: "0 0 auto", fontFamily: "inherit", fontSize: 11,
              padding: "1px 8px", borderRadius: 5, border: "1px solid var(--border)",
              background: "none", color: "var(--muted)", cursor: "pointer",
            }}
          >
            닫기
          </button>
        </li>
      ))}
    </ul>
  );
}
```

③ `src/app/home/triage-block.tsx` 신설:

```tsx
"use client";

// 오늘의 관측 ①**정리**(§6.3) — 홈에서 논문 한 편을 실제로 끝낼 수 있는 유일한 자리.
//   흡수 알림(확인만) → 여정 큐 **첫 논문** 한 장(펼쳐진 inline 카드) → "남은 N편 → 차례로 처리".
//   목록을 여기 펴지 않는 이유(D1·D7): 홈은 "지금 한 편"이고 목록·한 편 모드는 /inbox가 가진다.
//   처리하면 onDone → router.refresh()로 서버가 큐를 다시 계산한다(다음 논문이 올라오거나 블록이
//   "정리할 것 없음"으로 접힌다) — 낙관 갱신은 /inbox 큐의 일이고 여기선 한 장뿐이라 이득이 없다.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { withFrom } from "@/app/nav-back";
import { tFull } from "@/app/terms";
import JourneyCard from "@/app/journey/journey-card";
import type { JourneyCardData } from "@/journey/card-data";
import AbsorbedNotices, { type AbsorbedNotice } from "./absorbed-notice";

export default function TriageBlock({
  notices,
  first,
  remaining,
}: {
  notices: AbsorbedNotice[];
  /** 여정 큐 첫 논문의 카드 데이터. null ⟺ remaining 0(loadJourneyQueue.items가 비었다). */
  first: JourneyCardData | null;
  /** 여정 큐 논문 수(= nav 뱃지의 inbox 칸과 같은 수) — 화면에 선 1편을 포함한 총수다. */
  remaining: number;
}) {
  const router = useRouter();
  const rest = Math.max(0, remaining - 1); // 화면에 선 첫 편을 뺀 나머지

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
      <span style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: 0.8, color: "var(--muted)" }}>
        {tFull("triage")}
      </span>

      <AbsorbedNotices notices={notices} />

      {first ? (
        <>
          <JourneyCard data={first} variant="inline" from="/" onDone={() => router.refresh()} />
          <Link href={withFrom("/inbox?mode=focus", "/")} style={{ fontSize: 12, color: "var(--link)" }}>
            {rest > 0 ? `남은 ${rest}편 → 차례로 처리` : "차례로 처리 →"}
          </Link>
        </>
      ) : (
        <div style={{ fontSize: 13, color: "var(--muted)" }}>정리할 것 없음</div>
      )}
    </section>
  );
}
```

```bash
npx vitest run tests/home/triage-block-render.test.tsx --maxWorkers=4   # 기대: 5건 초록
npx vitest run tests/home/terms.test.ts --maxWorkers=4                  # 기대: 초록(새 키 en/ko 비어 있지 않음)
```

- [ ] **Step 8: 실패 테스트 — `home-data`의 여정 대체** `tests/home/home-data.test.ts`의 마지막 `loadHomeData` describe를 아래로 **교체**한다(앞의 `todaySeed`·`hashSeed` describe 2개는 무변). **줄 번호가 아니라 describe 제목으로 찾는다** — T4 Step 20이 이 describe를 "여정 큐와 같은 원천"으로 이미 한 번 갈아 뒀으므로 구 제목(`loadHomeData — 분류 제안 카운트 …`)이 그대로 있지 않다. 파일 상단 import도 교체:

```ts
import { describe, it, expect } from "vitest";
import { todaySeed, hashSeed, loadHomeData } from "@/app/home/home-data";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
```

교체할 describe:

```ts
describe("loadHomeData — 오늘의 관측 '정리' 재료(§6.3)", () => {
  it("여정 큐와 첫 논문 카드를 싣는다(구 pendingEntry·인박스 집계는 없다)", async () => {
    const db = await createTestDb();
    // 복구 단계 1편(status needs_review → getJourneyStage 1순위) + 이미 끝난 1편.
    const [broken] = await db
      .insert(papers)
      .values({ title: "Broken Paper", status: "needs_review" })
      .returning();
    await db.insert(papers).values({
      title: "Done Paper",
      status: "ready",
      pdfPath: "/x.pdf",
      triageConfirmedAt: new Date(),
    });

    const data = await loadHomeData(db);

    expect(data.journey.items.map((i) => i.paperId)).toEqual([broken.id]);
    expect(data.journey.remaining).toBe(1);
    expect(data.journeyFirstCard?.stage).toBe("repair");
    expect(data.journeyFirstCard?.paper.id).toBe(broken.id);
    // 대체된 필드는 페이로드에서 사라진다 — 남아 있으면 New 절이 되살아날 여지가 남는다(§6.3 D8).
    expect("pendingEntry" in data).toBe(false);
    expect("inbox" in data).toBe(false);
  });

  it("여정이 비면 첫 카드는 null(홈은 '정리할 것 없음')", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({
      title: "Done Paper",
      status: "ready",
      pdfPath: "/x.pdf",
      triageConfirmedAt: new Date(),
    });

    const data = await loadHomeData(db);
    expect(data.journey.items).toEqual([]);
    expect(data.journey.remaining).toBe(0);
    expect(data.journeyFirstCard).toBeNull();
  });
});
```

```bash
npx vitest run tests/home/home-data.test.ts --maxWorkers=4
# 기대: 실패 — data.journey가 undefined("pendingEntry" in data === true).
# ⚠ Step 0에서 확인한 papers 컬럼명(triageConfirmedAt)·JourneyQueue 필드명과 다르면 여기를 실제 이름에 맞춘다.
```

- [ ] **Step 9: 구현 — `home-data.ts`**

`src/app/home/home-data.ts`:

① 파일 상단 도크의 첫 두 줄을 여정 문구로 갱신(설명이 거짓말하지 않게):

```ts
/**
 * 장면형 홈 데이터 로더(G-2c → G-3 G 슬림화 → 3라운드 큐 행 메타 강화 → 인박스 여정 §6.3) —
 *   홈 서버 페이지(page.tsx) 단독 소비. 정리 블록 재료(여정 큐 + 첫 논문 카드) + 읽기 큐(queue) +
 *   우측 블록 재료(회고 인용 1건·다음 읽기 후보).
 *   (구 pendingEntry(도착 라운지)·inbox.classify 집계는 여정 큐가 흡수했다 — D8: New 절 폐지.
 *    pendingEntryList 자체는 src/onboarding/readiness.ts에 남아 있다(이 로더가 부르지 않을 뿐).)
 *   이어읽기(localStorage 클라)·배경 별밭(/api/sky)은 별도 소스라 여기 없음.
 */
```

② import 교체(:8-14):

```ts
import { and, desc, eq, count, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, highlights, paperAuthors, authors, venues } from "@/db/schema";
import { venueLabel } from "@/app/display-helpers";
import { orderQueue, type QueueStateValue } from "@/insights/reading-queue";
import { loadNextReadCandidates, type NextReadItem } from "@/insights/next-read";
import { loadJourneyQueue, type JourneyQueue } from "@/journey/queue";
import { loadJourneyCardData, type JourneyCardData } from "@/journey/card-data";
```

(`classifyInbox`·`notInArray`·`pendingEntryList`·`PendingEntryItem` 제거 — `and`·`eq`·`inArray`·`count`는 큐 메타 조인이 계속 쓴다.)

③ `HomePayload`에서 `inbox`·`pendingEntry` 두 필드를 아래 둘로 교체:

```ts
  // 오늘의 관측 ①정리(§6.3): 여정 큐 전체(흡수 알림·남은 수 포함) + 첫 논문의 카드 데이터 1장.
  //   구 pendingEntry(도착 라운지)·inbox.classify(하단 신호)를 함께 대체한다 — 도착도 분류도
  //   "아직 안 끝난 논문"의 한 단계라 큐 하나로 말한다(D1·D8).
  journey: JourneyQueue;
  journeyFirstCard: JourneyCardData | null;
```

④ 본문의 `classifyPending` 블록(주석 포함 전부)과 `const pendingEntry = await pendingEntryList(db);`(주석 포함)을 삭제하고, `const nextRead = …` 뒤에 삽입:

```ts
  // 여정 큐(§6.1 로더 재사용 — 규칙 이중 기술 금지). 첫 논문만 카드 데이터를 마저 읽는다:
  //   홈은 한 장만 펼치므로 N편 전부의 카드를 조립할 이유가 없다(나머지는 /inbox가 연다).
  const journey = await loadJourneyQueue(db);
  const firstPaperId = journey.items[0]?.paperId ?? null;
  const journeyFirstCard = firstPaperId ? await loadJourneyCardData(db, firstPaperId) : null;
```

⑤ return 교체:

```ts
  return {
    highlights: revisit,
    nextRead,
    journey,
    journeyFirstCard,
    queue,
  };
```

```bash
npx vitest run tests/home/home-data.test.ts --maxWorkers=4   # 기대: 4건(시드 2 + 여정 2) 초록
npx tsc --noEmit -p .                                        # 기대: page.tsx·reading-queue.tsx가 아직 구 prop을 써서 오류 — Step 11·12에서 닫는다
```

- [ ] **Step 10: 실패 테스트 — 읽기 큐에 New 절이 없다** `tests/home/reading-queue-render.test.tsx` 신설.

```tsx
/**
 * 읽기 큐(§6.3 "읽기" 블록) — New(새로 도착) 절 폐지의 핀.
 * 도착은 이제 여정 큐(정리 블록)가 통째로 가진다(D8). 읽기 큐에 New 절이 되살아나면 같은 논문이
 * 홈 한 화면에서 두 번(정리·읽기) 말을 걸고, 지도 입장 버튼이 여정과 어긋난 두 번째 경로가 된다.
 * 잡는 것: ① New 절 문구·빈 상태 문구가 없다 ② 도착 체크리스트(ArrivalRows) 잔재가 없다
 * ③ Pinned/Later는 그대로 선다 ④ 빈 큐 안내는 살아 있다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import ReadingQueue from "@/app/home/reading-queue";
import type { HomeQueueItem } from "@/app/home/home-data";

const routerStub = {
  push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {},
} as never;

const item = (id: string, title: string): HomeQueueItem => ({
  id, title, first: "Vaswani", authorCount: 8, year: "2017-06", venue: "NeurIPS 2017", highlights: 2,
});

const render = (pinned: HomeQueueItem[], later: HomeQueueItem[]) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <ReadingQueue pinned={pinned} later={later} titles={{}} recentFallback={null} />
    </AppRouterContext.Provider>,
  );

describe("ReadingQueue — New 절 폐지(§6.3)", () => {
  it("New 절 라벨·빈 문구·도착 버튼이 모두 없다", () => {
    const html = render([item("p1", "Attention Is All You Need")], []);
    expect(html).not.toContain("New(새로 도착)");
    expect(html).not.toContain("새로 도착 없음");
    expect(html).not.toContain("지도에 입장");
    expect(html).not.toContain("그래도 입장");
  });

  it("Pinned·Later 절은 그대로 선다", () => {
    const html = render([item("p1", "Pinned Paper")], [item("p2", "Later Paper")]);
    expect(html).toContain("Reading Queue");
    expect(html).toContain("Pinned");
    expect(html).toContain("Later");
    expect(html).toContain("Pinned Paper");
    expect(html).toContain("Later Paper");
  });

  it("큐가 비어도 컴포넌트는 서고 안내는 mount 후에만 뜬다(SSR 빈 껍데기 금지)", () => {
    const html = render([], []);
    expect(html).toContain("Reading Queue");
    expect(html).not.toContain("새로 도착"); // 빈 큐라고 New 절이 되살아나지 않는다
  });
});
```

```bash
npx vitest run tests/home/reading-queue-render.test.tsx --maxWorkers=4
# 기대: 실패 — ReadingQueue가 아직 pendingEntry를 필수 prop으로 받아 타입 오류 + New 절 문구가 잡힌다.
```

- [ ] **Step 11: 구현 — `reading-queue.tsx` New 절 제거 · `arrival-card.tsx` 삭제**

① 소비자 재확인(삭제 전 필수):

```bash
git grep -n "arrival-card\|ArrivalRows"
# 기대: src/app/home/arrival-card.tsx 자신 + src/app/home/reading-queue.tsx 두 파일뿐.
# 다른 파일이 나오면 삭제를 멈추고 보고한다(Step 0 실측과 달라진 것).
```

② `src/app/home/reading-queue.tsx`:

- 도크 3~5줄째를 갱신:

```tsx
// 읽기 큐(G-2c §4 → G-3 G 장면형 → 인박스 여정 §6.3) — 홈 '읽기' 블록의 본체.
//   2단: Pinned(queueState='pinned') / Later(queueState='later').
//   New(pending_entry) 절은 폐지 — 도착은 여정 큐(정리 블록)가 통째로 가진다(D8). 구 ArrivalRows
//   (지도 입장 체크리스트)도 함께 사라졌다: 지도 입장은 이제 분류 확인이 겸한다(§3.3).
```

- import에서 `ArrivalRows`·`PendingEntryItem` 두 줄 삭제, `t, tFull` → `t`로 좁힘.
- props에서 `pendingEntry` 삭제:

```tsx
export default function ReadingQueue({
  pinned,
  later,
  titles,
  recentFallback,
}: {
  pinned: HomeQueueItem[];
  later: HomeQueueItem[];
  titles: Record<string, string>;
  recentFallback: { id: string; title: string } | null;
}) {
```

- `const empty = …` 한 줄 교체:

```tsx
  const empty = pinned.length === 0 && later.length === 0;
```

- 헤더의 New 뱃지(`{pendingEntry.length > 0 && (<span … {t("queueNew")} …>)}`) 블록 삭제.
- "새로 도착" 절 전체(`{/* 새로 도착: … */}` 주석 + 그 `<div>…</div>`) 삭제.

③ 삭제:

```bash
git rm src/app/home/arrival-card.tsx
```

```bash
npx vitest run tests/home/reading-queue-render.test.tsx --maxWorkers=4   # 기대: 3건 초록
```

- [ ] **Step 12: 구현 — `page.tsx` 2단 레이아웃(정리→읽기 / 회수)**

`src/app/page.tsx`:

① 도크 상단 주석의 층 설명을 갱신(첫 3줄):

```tsx
// 장면형 홈(G-3 G, 박스 폐지 → 인박스 여정 §6.3 "오늘의 관측 3블록") — 별밭 배경(높이 절반) 위에:
//   ① 상태 한 줄(무염색 muted 타이포) ② 왼쪽 정리(TriageBlock — 흡수 알림·여정 카드 1장·남은 N편)
//   → 읽기(NextReadBlock 승격 + ReadingQueue) ③ 오른쪽 회수(RevisitQuote + /review).
```

② import에 한 줄 추가(`import SkyField …` 다음):

```tsx
import TriageBlock from "./home/triage-block";
```

③ `<SkyField />` → `<SkyField compact />`.

④ `.home-cols` 블록 전체를 교체:

```tsx
        {/* ②+③ 본문 2단(§6.3) — 왼쪽(주, 3fr) = 정리 → 읽기 · 오른쪽(2fr) = 회수.
            정리가 맨 위인 이유: 홈에서 한 편이 실제로 **끝나는** 유일한 블록이라 먼저 눈에 들어와야
            한다(D7). 읽기 블록은 NextReadBlock(추천 1편)이 첫 카드고 그 아래가 Pinned/Later 큐다 —
            "다음에 뭘 읽지?"의 답이 목록보다 앞선다. 모바일 세로 스택(.home-cols — globals.css). */}
        <div className="home-cols">
          <div style={{ display: "flex", flexDirection: "column", gap: 28, minWidth: 0 }}>
            <TriageBlock
              notices={home.journey.absorbedNotices}
              first={home.journeyFirstCard}
              remaining={home.journey.remaining}
            />
            <NextReadBlock
              candidates={home.nextRead.map((n) => ({
                paperId: n.paperId,
                title: n.title,
                internalCitations: n.internalCitations,
                worldCitations: n.worldCitations,
              }))}
            />
            <ReadingQueue
              pinned={home.queue.pinned}
              later={home.queue.later}
              titles={titleMap}
              recentFallback={recentFallback}
            />
          </div>
          <aside style={{ display: "flex", flexDirection: "column", gap: 28, minWidth: 0 }}>
            <RevisitQuote revisit={home.highlights[0] ?? null} />
          </aside>
        </div>
```

⑤ 하단 신호 줄에서 "분류 제안" 링크를 뺀다(그 수치는 정리 블록의 "남은 N편"이 이미 말한다 — 같은 것을 두 번 세지 않는다):

```tsx
        {/* 하단 신호 한 줄 — 변화가 있을 때만(없으면 침묵). 구 "분류 제안 N건"은 정리 블록의
            "남은 N편"이 대신한다(같은 큐를 두 번 세지 않는다 — §6.3). */}
        {newsCount > 0 && (
          <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>
            <Link href={withFrom("/status", "/")} style={{ color: "var(--muted)" }}>
              최근 2주 변경 소식 {newsCount}건 →
            </Link>
          </p>
        )}
```

```bash
npx tsc --noEmit -p .                        # 기대: 오류 0
npx vitest run --maxWorkers=4 2>&1 | tail -8 # 기대: 전량 초록(Step 0의 N0 + 신규 — 감소가 있으면 원인을 밝힌 뒤 진행)
```

> 깨질 수 있는 기존 핀과 처분: `tests/home/terms.test.ts`(키 추가 — 그대로 초록) · `tests/onboarding/readiness.test.ts`(무접촉 — 그대로 초록). `tests/home/inbox-data.test.ts`·`tests/inbox/*`는 T4 소유라 이 태스크에서 손대지 않는다. 그 밖에 빨강이 나오면 **원인을 먼저 적고** 의도된 변경만 갱신한다(이유는 커밋 B 본문에).

- [ ] **Step 13: 커밋 B**

```bash
git add src/app/page.tsx src/app/terms.ts src/app/home/home-data.ts src/app/home/sky-field.tsx src/app/home/reading-queue.tsx src/app/home/triage-block.tsx src/app/home/absorbed-notice.tsx tests/home/home-data.test.ts tests/home/triage-block-render.test.tsx tests/home/sky-field-render.test.tsx tests/home/reading-queue-render.test.tsx
# Step 11의 `git rm src/app/home/arrival-card.tsx`는 이미 staged다 — 디렉터리를 쓸어 담는
# `git add -u <디렉터리>`는 쓰지 않는다(다른 세션의 미커밋 변경을 삼킬 수 있다).
git status --short                          # 기대: 위 11줄 + 삭제 1줄. .claude/·output/이 staged에 없어야 한다
```

커밋 메시지 파일 `.superpowers/sdd/2026-09-19-inbox-journey/cm-T5-2.txt`(Write 도구, BOM 금지 — `git add`에는 넣지 않는다) 후 `git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T5-2.txt`:

```
feat(journey): Home '오늘의 관측' 3블록 — 정리(여정 카드 1장)·읽기·회수, New 절 폐지

스펙 §6.3. 왼쪽은 정리 → 읽기, 오른쪽은 회수로 접었다.
- TriageBlock 신설: 흡수 알림 한 줄([닫기] → events/ack, 낙관 제거) → 여정 큐 첫 논문
  JourneyCard variant="inline" → "남은 N편 → 차례로 처리"(/inbox?mode=focus) / 0편 "정리할 것 없음".
- home-data: pendingEntry·inbox.classify 집계를 loadJourneyQueue + 첫 카드 1장으로 대체(D8).
  pendingEntryList 모듈 자체는 존치(호출부만 끊음).
- reading-queue: New(pending_entry) 절 제거 → arrival-card.tsx 삭제(소비자 0 확인).
  NextReadBlock은 읽기 블록의 첫 카드로 승격(레이아웃만 — 컴포넌트 무변).
- SkyField: compact prop(100vh → 50vh, 상수 FIELD_VH·COMPACT_FIELD_VH).
- terms.ts: triage 키 한 줄.
- 하단 신호 줄의 "분류 제안 N건"은 정리 블록의 "남은 N편"과 같은 큐라 제거(중복 계수 금지).

테스트: triage-block-render(5)·sky-field-render(3)·reading-queue-render(3) 신규,
home-data.test.ts 여정 대체(2)로 갱신.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

- [ ] **Step 14: 최종 검문**

```bash
npx tsc --noEmit -p .                             # 기대: 오류 0
npx vitest run --maxWorkers=4 2>&1 | tail -8      # 기대: 전량 초록
git grep -n "arrival-card\|ArrivalRows"           # 기대: 0건
git grep -n "pendingEntry" -- src/app             # 기대: 0건(src/onboarding·tests는 남아 있어도 정상)
git grep -n "NoteSuggestionCard\|NoteSuggestionRow" -- src tests   # 기대: 0건(R4 — 구 카드·타입 소멸)
git grep -n "loadPaperSuggestions\|PaperSuggestions\b" -- src tests # 기대: 0건(구 논문 스코프 로더 소멸)
git grep -n "hasPendingClassification" -- src tests                 # 기대: 0건(T1이 폐지한 필드)
git grep -n "getJourneyStage" -- src/app/home src/app/page.tsx src/app/papers   # 기대: 0건(화면은 단계 규칙을 다시 적지 않는다)
git status --short                                # 기대: .claude/·output/ 외 없음
git log -2 --format=%B | grep -c '<Step'          # 기대: 0(자리표시자 잔여 없음)
```

**인계(코디네이터·T6):** `src/notes/note-channels.ts:33` 머리주석이 "수동 잔류" 사례로 드는 `paper-suggestions-data.ts의 동형 배선(taskLinks류 + PaperSuggestions 키)`은 Step 2c로 사라졌다. 그 파일은 이 태스크 무접촉(T6 소유)이라 문구는 손대지 않았다 — T6이 같은 도크를 손볼 때 함께 정리한다.


---

### Task 6: suggest(구 Pass B) 상한 3 · 논문 고유 이름 제외 · area 제안 폐지 (제안 품질·S)

스펙 §5 전부(프롬프트 2규칙 추가 + areaSuggest 제거 · 파서 채널별 상한 + `droppedOverCap` · 인입의 area 적립 경로 삭제 · `SystemPackage.areas` 삭제)와 §11 "순수: `parseSuggestOutput` 상한·area 무시". 이름 정리(T7)는 **뒤**에 오므로 이 태스크는 구 심볼(`parsePassBOutput`·`ingestPassB`·`PASS_B_VERSION`·`buildPassBPrompt`·`IngestPassBResult`·`passBVersion`)을 **그대로** 쓴다 — 여기서 이름을 바꾸면 T7의 기계적 치환이 두 벌이 된다.

내 Area 층 무접촉 규율(Global Constraints)의 이 태스크 몫은 정확히 둘이다: **생산**(`ingestPassB`의 `note_area_suggest` 적립)과 **주입**(`buildPassBPrompt`의 "내 Area 전체 목록"·`SystemPackage.areas`)을 끊는다. `my_areas` 표·`classify_inbox` kind enum·표시 경로(`/api/classify` 승인 분기, `/inbox`·뱃지의 제외 규칙)는 **한 글자도 건드리지 않는다**.

> **제약(공통 브리프 요약):** `claude -p`·codex 실행 금지(실측은 코디네이터) · 실DB 쓰기 금지·마이그레이션 적용 금지(생성은 T1) · dev 서버 재시작 금지 · 실 네트워크 금지 · `.claude/`·`storage/`·`output/`·`.superpowers/` 커밋 금지 · `git add` 경로 지정(디렉터리 통째 금지) · 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`(`git commit -F`, BOM 금지) · ARCHITECTURE.md는 Edit 단일 줄 치환만(이 태스크는 무접촉 — 배너는 T10) · 전량 vitest는 `--maxWorkers=4` · 기존 테스트 핀 깨지면 의도된 변경만 갱신(이유를 커밋 메시지에).
>
> **완료 조건:** `npx tsc --noEmit -p .` 0 오류 · `npx vitest run --maxWorkers=4` 전량 초록 · `grep -rn "areaSuggest" src scripts` → **0건** · `grep -rn "system.areas\|SystemPackage" src scripts | grep -c areas` → **0** · 커밋 2개(둘 다 `git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T6-{1,2}.txt` + 트레일러 — 메시지 파일은 `git add`에 넣지 않는다).

**Files:**
- Create: `tests/notes/pass-b-parse.test.ts`(Step 1 — 상한·순서·isNew false 무제한·areaSuggest 무시·상수 핀. 기존 파서 테스트는 `tests/notes/types.test.ts`에 흩어져 있는데, 상한은 그 파일의 "구조 파싱" 관심사와 다른 층이라 별도 파일로 세운다. T7이 `suggest-parse.test.ts`로 `git mv` 한다)
- Modify: `src/notes/types.ts`(:11 import 아래 `SUGGEST_NEW_CAP` 정의 한 벌 · :73 `PassBOutput` · :162-166 `parsePassBOutput` + `capNewProposals` 신설) · `src/notes/ingest-note.ts`(:8·:11 import · :67 `IngestPassBResult` · :94-96 candidates 초기값 · :145 return) · `src/notes/note-channels.ts`(:56-61 `NOTE_INBOX_KINDS` 도크에 존치 근거 3줄 — **값은 불변**) · `src/notes/prompts.ts`(:3 `"./types"` import에 `SUGGEST_NEW_CAP` 합치기 · :33 `PASS_B_VERSION` + 상향 주석 · :124-157 `buildPassBPrompt`) · `src/notes/context-package.ts`(:3 머리말 · :9 import · :16-30 `SystemPackage` · :60-62 · :84-85) · `scripts/note-run.ts`(:256 `contextSnapshot` · :401-403 로그 문자열)
- Test(수정): `tests/notes/types.test.ts`(:108-119 areaSuggest 단언 제거 · :124-137 입력 키는 **남긴다** — 무시 증거) · `tests/notes/ingest-note.test.ts`(:69-83 · :103-111 재작성 · 신규 2건) · `tests/notes/prompts.test.ts`(:27-36 버전 핀 · :60-77 · :79-93 · :98-111 픽스처에서 `areas` 제거) · `tests/notes/context-package.test.ts`(:21-33)

**Interfaces:**
- Consumes: `NOTE_CHANNELS`·`NOTE_INBOX_KINDS`·`NoteLinkInboxKind`·`linkTargetIdBySlug`·`linkedEntitySlugs`(note-channels.ts, 무변) · `PASS_B_VERSION`(자기 파일). `SUGGEST_NEW_CAP`은 **소비가 아니라 생산**이다 — 이 태스크가 `src/notes/types.ts`에 처음 만든다(R1).
- Produces:
  - `export type PassBOutput = { taskLinks: NoteProposal[]; conceptLinks: NoteProposal[]; benchmarkLinks: NoteProposal[]; droppedOverCap: number }`(HEADER 계약 그대로 — `areaSuggest` 제거).
  - `export const SUGGEST_NEW_CAP = 3 as const;`(`src/notes/types.ts` — **단일 원천**. schema에 두지 않고 거울도 없다: 아래 **계약 메모**·R1).
  - `export type IngestPassBResult = { deposited; autoApplied; skippedUnknown; skippedRejected; droppedOverCap: number }`.
  - `SystemPackage`에서 `areas` 삭제(나머지 7키 불변) · `buildPassBPrompt` 시그니처는 `system: SystemPackage`라 **자동 동기**(호출부 `scripts/note-run.ts:268` 무변).
  - `PASS_B_VERSION = "h1-7"`(현행 `"h1-6"` → 상향. 상향 = 노트가 있는 전편이 B 재실행 큐로 — 프롬프트가 실제로 바뀌므로 정당. **`PASS_A_VERSION`·`PASS_D_VERSION`은 올리지 않는다** — 노트 본문은 안 바뀌고 링크 집합만 줄어들며, D 동반 상향은 255+86종 전량 재큐잉이라 이 변경의 이득을 넘는다).
- 후속 태스크 영향: T7이 `parsePassBOutput`→`parseSuggestOutput` · `ingestPassB`→`ingestSuggestions` · `PASS_B_VERSION`→`SUGGEST_PROMPT_VERSION`으로 옮긴다(이 태스크가 만든 `capNewProposals`·`SUGGEST_NEW_CAP`은 이름 그대로 유지 — 이미 신 어휘다).

**계약 메모(R1 — 확정):**
`SUGGEST_NEW_CAP`의 **단일 원천은 `src/notes/types.ts`**다. schema에 두지 않는 이유는 클라이언트 번들 규율이다 — types.ts는 `"use client"` 컴포넌트(`note-anchor-chips.tsx`·`paper-tabs.tsx` 실측)의 import 그래프에 있어 `@/db/schema`를 **값으로** 끌어오면 drizzle이 브라우저 번들에 따라 들어간다(types.ts 자신도 `import type { benchmarks }`로 타입만 끌어온다 — :11). 거울도 `typeof` 타입 핀도 두지 않는다: 값은 이 파일 한 곳에만 선다. 프롬프트 쪽 소비도 새 import를 만들지 않는다 — `src/notes/prompts.ts:3`이 이미 `import { NOTE_SECTIONS, … } from "./types";`를 갖고 있어 그 줄에 이름만 합치면 되고, `types.ts`는 `prompts.ts`를 import하지 않으므로 순환도 없다.

---

- [ ] **Step 0: 기준선 실측**

```bash
git branch --show-current                 # 기대: 이 사이클 브랜치(master면 중단·보고)
git status --short                        # 타 세션 미커밋 파일 확인 — 아래 어느 단계에서도 건드리지 않는다
npx tsc --noEmit -p .                     # 기대: 오류 0
npx vitest run --maxWorkers=4 2>&1 | tail -6   # 실제 숫자 N0을 기록(커밋 본문에 N0→N1)
grep -rn "SUGGEST_NEW_CAP" src                 # 기대: 0건(R1 — schema에 없고, 이 태스크가 src/notes/types.ts에 처음 만든다. 나오면 중단·보고)
grep -rn "areaSuggest" src scripts tests       # 기대: src 4곳(prompts.ts:148·:152, types.ts:73·:163·:165)·ingest-note.ts:96 · tests 다수 — Step 8에서 src·scripts 0건이 된다
```

- [ ] **Step 1: 실패 테스트 — 파서 상한·순서·areaSuggest 무시** `tests/notes/pass-b-parse.test.ts` 신설 + `tests/notes/types.test.ts` 기존 2건 갱신.

신설 파일 전체:

```ts
/**
 * Pass B 출력 파서의 **상한 층**(인박스 여정 §5 — T6). 구조 파싱(근거 없는 제안 드롭·키 부재 하위호환)은
 * types.test.ts가 이미 못박고 있고, 여기 있는 것은 그 위에 얹힌 정책이다: 새 엔티티(isNew:true) 제안은
 * 채널마다 논문당 SUGGEST_NEW_CAP개까지만 받고 초과분은 버리되 **몇 개 버렸는지는 남긴다**(droppedOverCap).
 *
 * 상한을 파서에 둔 이유: 인입(ingestPassB)에 두면 dedup 강등 뒤에 세게 되는데, 그러면 "LLM이 몇 개를
 * 발명했나"와 "몇 개가 신규로 살아남았나"가 한 숫자에 섞인다. 파서 층에서 자르면 드롭 수가 **LLM 출력의
 * 과잉**을 정직하게 센다(dedup 강등은 그 뒤에 별도로 일어난다).
 */
import { describe, it, expect } from "vitest";
import { parsePassBOutput, SUGGEST_NEW_CAP } from "@/notes/types";

const prop = (slug: string, isNew: boolean) => ({ slug, reason: `r-${slug}`, quotes: [`q-${slug}`], isNew });

describe("parsePassBOutput — 새 엔티티 상한(SUGGEST_NEW_CAP)", () => {
  // 값의 단일 원천은 src/notes/types.ts다(R1 — schema에 두지 않는다: 클라 번들 규율, types.ts 머리 도크).
  // 거울이 없으므로 이 핀은 "두 곳이 어긋났나"가 아니라 "스펙 §5의 숫자가 그대로인가"를 지킨다.
  it("상한 값은 3이다(단일 원천 — src/notes/types.ts)", () => {
    expect(SUGGEST_NEW_CAP).toBe(3);
  });

  it("conceptLinks·benchmarkLinks의 isNew:true는 채널마다 상한까지만, 출력 순서대로 앞에서 남긴다", () => {
    const raw = JSON.stringify({
      taskLinks: [],
      conceptLinks: [prop("c1", true), prop("c2", true), prop("c3", true), prop("c4", true), prop("c5", true)],
      benchmarkLinks: [prop("b1", true), prop("b2", true), prop("b3", true), prop("b4", true)],
    });
    const out = parsePassBOutput(raw);
    expect(out.conceptLinks.map((p) => p.slug)).toEqual(["c1", "c2", "c3"]); // 뒤 2개 드롭
    expect(out.benchmarkLinks.map((p) => p.slug)).toEqual(["b1", "b2", "b3"]); // 뒤 1개 드롭
    expect(out.droppedOverCap).toBe(3); // 채널 합산(2 + 1)
  });

  it("isNew:false는 상한이 없고, 상한은 그 사이에서도 **출력 순서**를 보존한다", () => {
    const raw = JSON.stringify({
      taskLinks: [],
      conceptLinks: [
        prop("keep-old-1", false), prop("new-1", true), prop("keep-old-2", false),
        prop("new-2", true), prop("keep-old-3", false), prop("new-3", true),
        prop("new-4", true), prop("keep-old-4", false),
      ],
      benchmarkLinks: [],
    });
    const out = parsePassBOutput(raw);
    // 기존 어휘(isNew:false)는 자동 링크 경로라 무제한 — 상한의 목적은 "한 논문이 개념 목록을 부풀리는 것" 차단.
    expect(out.conceptLinks.map((p) => p.slug)).toEqual([
      "keep-old-1", "new-1", "keep-old-2", "new-2", "keep-old-3", "new-3", "keep-old-4",
    ]);
    expect(out.droppedOverCap).toBe(1); // new-4만 드롭
  });

  it("taskLinks에는 상한이 없다(새 태스크는 CWC 분류축이라 발명 압력이 다르다 — 스펙 §5는 개념·벤치마크만 든다)", () => {
    const raw = JSON.stringify({
      taskLinks: [prop("t1", true), prop("t2", true), prop("t3", true), prop("t4", true), prop("t5", true)],
      conceptLinks: [], benchmarkLinks: [],
    });
    const out = parsePassBOutput(raw);
    expect(out.taskLinks).toHaveLength(5);
    expect(out.droppedOverCap).toBe(0);
  });

  it("상한에 걸리지 않는 정상 출력은 droppedOverCap 0이고, 근거 없는 제안은 상한을 소모하지 않는다", () => {
    const raw = JSON.stringify({
      taskLinks: [],
      conceptLinks: [
        { slug: "no-evidence", reason: "", quotes: [], isNew: true }, // 구조 단계에서 드롭 — 상한 칸을 먹지 않는다
        prop("c1", true), prop("c2", true), prop("c3", true),
      ],
      benchmarkLinks: [],
    });
    const out = parsePassBOutput(raw);
    expect(out.conceptLinks.map((p) => p.slug)).toEqual(["c1", "c2", "c3"]);
    expect(out.droppedOverCap).toBe(0);
  });

  it("areaSuggest 키가 있어도 무시한다(구 프롬프트로 만든 출력·구 노트 재파싱 하위호환)", () => {
    const raw = JSON.stringify({
      areaSuggest: { slug: "lm", reason: "구 출력", quotes: ["q"] },
      taskLinks: [], conceptLinks: [], benchmarkLinks: [],
    });
    const out = parsePassBOutput(raw);
    expect(out).not.toHaveProperty("areaSuggest");
    expect(out).toEqual({ taskLinks: [], conceptLinks: [], benchmarkLinks: [], droppedOverCap: 0 });
  });
});
```

`tests/notes/types.test.ts` 갱신(2곳):

```ts
  it("parsePassBOutput: 제안 배열을 파싱하고 빈 근거는 걸러낸다", () => {
    const raw = JSON.stringify({
      areaSuggest: { slug: "lm", reason: "LLM 사전학습", quotes: ["language model pretraining"] }, // 구 키 — 무시된다(T6·§5)
      taskLinks: [{ slug: "language-modelling", reason: "", quotes: [] }],
      conceptLinks: [{ slug: "scaling-law", isNew: false, reason: "핵심 주제", quotes: ["scaling laws"] }],
    });
    const out = parsePassBOutput(raw);
    expect(out.taskLinks).toHaveLength(0); // 근거 없는 제안은 버린다(블랙박스 금지)
    expect(out.conceptLinks[0].slug).toBe("scaling-law");
    expect(out.droppedOverCap).toBe(0);
  });
```
(두 번째 테스트 ":124-137 benchmarkLinks 채널"은 입력 JSON의 `areaSuggest: null`을 **그대로 둔다** — 구 형식 입력이 여전히 파싱된다는 증거다. 단언에 `areaSuggest`가 없으므로 코드 변경 불요. 파일 상단 import에서 `parsePassBOutput`은 이미 있다.)

```bash
npx vitest run tests/notes/pass-b-parse.test.ts tests/notes/types.test.ts --maxWorkers=4
# 기대: pass-b-parse 6건 전부 빨강(`SUGGEST_NEW_CAP` export 없음 → import 오류 / droppedOverCap undefined),
#       types.test.ts의 갱신 1건 빨강(droppedOverCap undefined). 나머지 types 테스트는 초록.
```

- [ ] **Step 2: 구현 — `src/notes/types.ts` 상한 상수·`PassBOutput`·`parsePassBOutput`**

:11 `import type { benchmarks } from "@/db/schema";` **바로 아래**에 상수를 세운다(새 import 문 없음 — 값 한 벌만 선다):

```ts
/** 새 엔티티(isNew) 제안의 논문당 채널별 상한(인박스 여정 §5) — **여기가 단일 원천**이다(R1).
 *  schema에 두지 않는 이유는 위 헤더의 클라이언트 번들 규율이다: 이 파일은 "use client" 컴포넌트의
 *  import 그래프에 있어 `@/db/schema`를 **값으로** 끌어오면 drizzle이 브라우저 번들에 따라 들어간다
 *  (SectionKey가 SECTION_KEYS를 타입으로만 무는 것과 같은 규율). 이 숫자를 읽는 곳은 둘 — 상한을 실제로
 *  자르는 parsePassBOutput(이 파일)과 LLM에게 그 숫자를 말하는 프롬프트(prompts.ts가 "./types"에서 읽는다).
 *  거울·typeof 핀은 두지 않는다: 값이 한 곳뿐이면 어긋날 자리도 없다. */
export const SUGGEST_NEW_CAP = 3 as const;
```

:71-73 `PassBOutput` 교체:

```ts
// benchmarkLinks(벤치마크 엔티티 Task 4·h1-6): conceptLinks와 완전 동형 채널 — 같은 NoteProposal·같은
// toProposal 근거 판정(quotes 없어도 reason이면 생존). 구 출력(h1-5 이전)엔 키가 없어 []로 착지.
// droppedOverCap(인박스 여정 §5·T6): 상한에 걸려 버린 isNew 제안 수(개념+벤치마크 합산). areaSuggest는
// h1-7에서 폐지됐다 — 구 출력의 그 키는 조용히 무시한다(파싱 실패로 만들면 구 노트 재파싱이 죽는다).
export type PassBOutput = { taskLinks: NoteProposal[]; conceptLinks: NoteProposal[]; benchmarkLinks: NoteProposal[]; droppedOverCap: number };
```

:162-166 `parsePassBOutput` 교체(바로 위에 헬퍼 신설):

```ts
/** 새 엔티티(isNew:true) 제안을 **출력 순서대로** SUGGEST_NEW_CAP개까지만 남기고, 버린 수를 함께 준다.
 *  isNew:false는 세지도 자르지도 않는다 — 그쪽은 발명이 아니라 기존 어휘 자동 링크 경로이고(§5f #1),
 *  상한의 목적은 한 논문이 개념·벤치마크 목록을 부풀리는 것을 막는 것이다(스펙 §5). 순서를 보존하는 것이
 *  계약의 절반이다: LLM은 중요한 것부터 쓰므로 앞에서 남기는 것이 "가장 중요한 3개"에 가장 가깝다. */
function capNewProposals(proposals: NoteProposal[]): { kept: NoteProposal[]; dropped: number } {
  const kept: NoteProposal[] = [];
  let newKept = 0;
  let dropped = 0;
  for (const p of proposals) {
    if (p.isNew !== true) { kept.push(p); continue; }
    if (newKept >= SUGGEST_NEW_CAP) { dropped++; continue; }
    newKept++;
    kept.push(p);
  }
  return { kept, dropped };
}

export function parsePassBOutput(raw: string): PassBOutput {
  const j = extractJson(raw) as { taskLinks?: unknown; conceptLinks?: unknown; benchmarkLinks?: unknown };
  const arr = (v: unknown) => (Array.isArray(v) ? v.map(toProposal).filter((x): x is NoteProposal => x !== null) : []);
  // 상한은 **근거 판정(toProposal) 뒤**에 건다 — 근거 없어 버려질 제안이 상한 칸을 먹으면 멀쩡한 제안이
  // 대신 잘린다. taskLinks엔 상한이 없다(스펙 §5는 개념·벤치마크만 든다 — 태스크는 CWC 분류축이라
  // 어휘 발명 압력이 다르고, 신규 태스크는 인박스 승인에서 사람이 한 번 더 막는다).
  const concepts = capNewProposals(arr(j.conceptLinks));
  const benchmarksCapped = capNewProposals(arr(j.benchmarkLinks));
  return {
    taskLinks: arr(j.taskLinks),
    conceptLinks: concepts.kept,
    benchmarkLinks: benchmarksCapped.kept,
    droppedOverCap: concepts.dropped + benchmarksCapped.dropped,
  };
}
```

```bash
npx vitest run tests/notes/pass-b-parse.test.ts tests/notes/types.test.ts --maxWorkers=4
# 기대: 전부 초록
npx tsc --noEmit -p .
# 기대: **src/notes/ingest-note.ts:96에서 1건 빨강**(`Property 'areaSuggest' does not exist on type 'PassBOutput'`).
#       예상된 빨강이고 Step 4에서 닫힌다 — 다른 파일에서 오류가 나면 멈추고 그 목록을 기록한다.
```

- [ ] **Step 3: 실패 테스트 — 인입(area 적립 없음 · droppedOverCap 전달)** `tests/notes/ingest-note.test.ts`.

① :69-83 재작성(area 카드를 쓰던 재상정 가드 테스트 → 개념 채널로 이관):

```ts
  it("ingestPassB: 제안을 인박스에 적립하고, rejected 동일 제안은 재상정 가드로 스킵", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    // 구 버전은 이 자리를 note_area_suggest로 셨다 — area 제안은 T6에서 폐지됐으므로 링크 채널로 옮긴다
    // (가드 자체는 채널 무관 로직이다: (paperId, kind, slug) 대조).
    await db.insert(classifyInbox).values({ kind: "note_concept_link", status: "rejected", payload: { paperId: p.id, slug: "vision" } });
    const raw = JSON.stringify({
      conceptLinks: [{ slug: "vision", reason: "재상정 시도", quotes: ["x"], isNew: true }], // 거절된 것 — 스킵돼야
      taskLinks: [{ slug: "language-modelling", reason: "LM task", quotes: ["language model"], isNew: true }],
    });
    const res = await ingestPassB(db, p.id, raw);
    expect(res.deposited).toBe(1); // taskLink 1건만 적립
    expect(res.autoApplied).toBe(0);
    const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
    expect(pend).toHaveLength(1);
    expect(pend[0].kind).toBe("note_task_link");
    expect((pend[0].payload as { paperId: string }).paperId).toBe(p.id);
  });
```

② :103-111 재작성(유일한 제안이 areaSuggest였던 중복 적립 테스트 → taskLink로):

```ts
  it("ingestPassB: 같은 pending 제안이 이미 있으면 중복 적립하지 않는다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const raw = JSON.stringify({ taskLinks: [{ slug: "lm", reason: "r", quotes: ["q"], isNew: true }], conceptLinks: [] });
    await ingestPassB(db, p.id, raw);
    await ingestPassB(db, p.id, raw);
    const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
    expect(pend).toHaveLength(1);
  });
```

③ 신규 2건(② 뒤에 잇는다):

```ts
  // T6(§5) — area 제안 폐지. 생산만 끊는다: classify_inbox kind enum도, 표시·승인 경로도 손대지 않았으므로
  // 과거에 적립된 note_area_suggest 행은 그대로 살아 있다. 여기서 검사하는 것은 "이제 더 안 만든다"뿐이다.
  it("ingestPassB: 구 프롬프트 출력의 areaSuggest가 와도 area 카드를 적립하지 않는다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const raw = JSON.stringify({
      areaSuggest: { slug: "lm", reason: "구 출력", quotes: ["q"] },
      taskLinks: [], conceptLinks: [], benchmarkLinks: [],
    });
    const res = await ingestPassB(db, p.id, raw);
    expect(res.deposited).toBe(0);
    const rows = await db.select().from(classifyInbox);
    expect(rows).toHaveLength(0); // note_area_suggest 행이 아예 안 생긴다
  });

  it("ingestPassB: 상한 초과 드롭 수(droppedOverCap)를 결과로 전달한다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const raw = JSON.stringify({
      taskLinks: [],
      conceptLinks: [
        { slug: "new-c1", reason: "r", quotes: ["q"], isNew: true },
        { slug: "new-c2", reason: "r", quotes: ["q"], isNew: true },
        { slug: "new-c3", reason: "r", quotes: ["q"], isNew: true },
        { slug: "new-c4", reason: "r", quotes: ["q"], isNew: true }, // 상한 초과 — 파서가 자른다
      ],
      benchmarkLinks: [],
    });
    const res = await ingestPassB(db, p.id, raw);
    expect(res.droppedOverCap).toBe(1);
    expect(res.deposited).toBe(3); // 상한 안쪽 3건만 인박스에 닿는다
    const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
    expect(pend.map((r) => (r.payload as { slug: string }).slug)).toEqual(["new-c1", "new-c2", "new-c3"]);
  });
```

```bash
npx vitest run tests/notes/ingest-note.test.ts --maxWorkers=4
# 기대: ③의 droppedOverCap 테스트 빨강(undefined), 나머지 3건은 이미 초록일 수 있다
#       (파서가 areaSuggest를 이미 안 내므로 런타임은 벌써 area를 안 적립한다 — 잠그는 것은 tsc·의도 기록이다).
```

- [ ] **Step 4: 구현 — `src/notes/ingest-note.ts` area 적립 경로 삭제 · `droppedOverCap` 전달**

:11 import 교체(`KIND_OF`는 더 이상 이 파일이 **쓰지** 않는다 — :61의 재수출 줄은 소비처 경로 보존이라 **그대로 둔다**):

```ts
import { NOTE_CHANNELS, NOTE_INBOX_KINDS, type NoteLinkInboxKind, linkTargetIdBySlug, linkedEntitySlugs } from "./note-channels";
```

:64-67 도크·타입 교체:

```ts
/** Pass B 인입 결과. deposited=인박스 적립 건수(발명 제안 — T6에서 area 제안이 빠져 링크 3채널뿐이다).
 *  autoApplied=기존 어휘 즉시 링크 건수(§5f #1).
 *  skippedUnknown=isNew=false인데 slug 미존재라 드롭된 건수(task+concept+benchmark 합산) — 승인해도 실패하는 무효
 *  제안이라 인박스에 넣지 않지만, 신호가 조용히 사라지지 않게 러너 로그로 가시화한다.
 *  skippedRejected=재상정 가드(§5d)에 걸려 자동 적용을 건너뛴 건수 — 사람이 거절했거나 이미 인박스에
 *  pending으로 대기 중인 (paperId, kind, slug)는 자동 적용도 우회하면 안 된다(거절 기억 우회 차단).
 *  droppedOverCap=새 개념·새 벤치마크 상한(SUGGEST_NEW_CAP)에 걸려 파서가 버린 제안 수(인박스 여정 §5) —
 *  이 숫자는 **파서 층**의 것이라 dedup 강등·미존재 드롭과 섞이지 않는다(LLM 출력의 과잉만 센다). */
export type IngestPassBResult = { deposited: number; autoApplied: number; skippedUnknown: number; skippedRejected: number; droppedOverCap: number };
```

:94-96 교체:

```ts
  // 인박스 적립 후보 — 채널 순서(NOTE_CHANNELS: task → concept → benchmark). T6(§5)에서 area 제안이
  // 폐지돼 이 배열은 빈 값에서 출발한다(구 코드는 out.areaSuggest를 맨 앞에 넣었다). 원소 타입을
  // NoteLinkInboxKind로 좁힌 것이 그 폐지의 **타입 층 못** 이다 — note_area_suggest를 다시 밀어 넣는
  // 코드는 tsc에서 빨개진다. kind enum·표·표시 경로는 무접촉(사이클 2에서 정리 — 스펙 §0·§13).
  const candidates: Array<{ kind: NoteLinkInboxKind; p: NoteProposal }> = [];
```

:145 return 교체:

```ts
  return { deposited: n, autoApplied, skippedUnknown, skippedRejected, droppedOverCap: out.droppedOverCap };
```

```bash
npx tsc --noEmit -p .                                      # 기대: 0 오류(Step 2가 남긴 빨강이 닫힌다)
npx vitest run tests/notes --maxWorkers=4                  # 기대: 전부 초록
grep -n "KIND_OF" src/notes/ingest-note.ts                 # 기대: :61 재수출 한 줄만(사용처 0)
```

- [ ] **Step 5: `NOTE_INBOX_KINDS`·`KIND_OF`의 area 존치 판정 — 소비처 실측 + 근거 기록**

브리프가 판단을 요구한 자리다. 먼저 실측한다:

```bash
grep -rn "NOTE_INBOX_KINDS" src scripts --include=*.ts --include=*.tsx
grep -rn "KIND_OF" src scripts --include=*.ts --include=*.tsx
grep -rn "note_area_suggest" src/ops/status-data.ts src/app/home/home-data.ts src/app/api/classify/route.ts
ls src/journey 2>/dev/null || echo "(T1·T4 소관 — 아직 없거나 JOURNEY_SUGGEST_KINDS만 쓴다)"
```

기대 실측(이미 확인함 — 다르면 판정을 다시 한다):

| 소비처 | `NOTE_INBOX_KINDS`를 무엇으로 쓰나 | area 제거 시 |
|---|---|---|
| ~~`src/app/inbox/inbox-data.ts:65`~~ | **T4에서 파일 삭제** — /inbox가 여정 큐로 바뀌며 "표시 제외 집합" 용도가 사라졌다 | 무관(근거에서 제외) |
| `src/corpus/delete-paper.ts:58` | `inArray(kind, ["unclassified_paper", ...NOTE_INBOX_KINDS])` — 논문 삭제 시 그 논문의 카드 **청소 집합** | 삭제된 논문의 area 카드가 고아 행으로 남는다("파편 0" 계약 위반) |
| `src/notes/context-package.ts:72` | `inArray(kind, [...NOTE_INBOX_KINDS])` — 거절 피드(rejectedRecent) 조회 집합 | 과거 area 거절 기억이 프롬프트 피드에서 사라진다(거절 기억은 §5d의 자산이다) |
| `src/notes/ingest-note.ts:85` | 재상정 가드 `seen` 대조 집합 | area 행이 대조에서 빠진다(적립을 안 하므로 실질 영향 0) |
| `src/ops/status-data.ts:99` · `src/app/home/home-data.ts:174` | **안 쓴다** — 문자열 리터럴 `notInArray(kind, ["note_area_suggest"])` | 무관(집합과 결합돼 있지 않다) |
| `src/journey/*`(T1·T4) | **안 쓴다** — `JOURNEY_SUGGEST_KINDS`(schema, area 제외) | 무관 |

**판정: area kind를 `NOTE_INBOX_KINDS`·`KIND_OF`에서 제거하지 않는다.** 근거는 둘이다. (1) 이 집합의 남은 실제 의미가 **"논문 삭제 청소 집합"(`corpus/delete-paper.ts`)과 "거절 피드 조회 집합"(`context-package.ts`)**이라, 여기서 area를 빼면 삭제된 논문의 area 카드가 고아 행으로 남고 과거 거절 기억이 프롬프트 피드에서 사라진다. (2) `KIND_OF.area`는 `NoteChannelKey = Exclude<keyof typeof KIND_OF, "area">`(note-channels.ts)의 **피제외항**이라 키 자체가 채널 축의 경계 선언이다 — 지우면 그 `Exclude`가 공허해져 "area는 링크 채널이 아니다"라는 기록이 사라진다. (구 /inbox의 "표시 제외 집합" 용도는 T4에서 그 화면과 함께 없어졌다 — 표 1행.) 생산은 Step 4가 이미 끊었다.

`src/notes/note-channels.ts:56-61`의 `NOTE_INBOX_KINDS` 도크 끝에 세 줄을 잇는다(**값은 불변**):

```ts
 *  (E-Task 2에서 ingest-note.ts → 여기로 이사 — 채널 축의 집이 이 모듈이다. ingest-note가 재수출한다.)
 *
 *  ⚠ 인박스 여정 T6(§5)에서 `note_area_suggest`의 **생산이 끊겼다**(ingestPassB의 적립 경로 삭제·프롬프트
 *  areaSuggest 제거). 그런데 kind는 이 목록에 **남는다**: 이 배열의 남은 쓰임이 "논문 삭제 청소 집합"
 *  (corpus/delete-paper.ts)과 "거절 피드 조회 집합"(context-package.ts)이라, 여기서 빼면 삭제 논문의 area
 *  카드가 고아 행으로 남고 과거 거절 기억이 프롬프트 피드에서 사라진다. (구 /inbox의 표시 제외 집합
 *  용도는 여정 큐 전환에서 그 화면과 함께 없어졌다.) 표·enum·표시 경로 정리는
 *  사이클 2 몫이다(스펙 §0·§13 — "생산·표시만 끊고 표·소비자 무접촉").
```

같은 파일 머리주석(`:33` 근방)의 "수동 잔류" 사례가 `paper-suggestions-data.ts의 동형 배선(taskLinks류 + PaperSuggestions 키)`을 든다 — 그 파일은 T5 Step 2c가 삭제한다. 이 줄의 그 구절을 `src/journey/card-data.ts의 kind별 묶음(groups) 배선`으로 바꿔 거짓 참조를 남기지 않는다(주석 한 줄, 값 무변).

```bash
git diff --stat src/notes/note-channels.ts     # 기대: 주석만(+3 -1 근방) — 값·타입 변경 0
npx vitest run tests/notes --maxWorkers=4      # 기대: 전부 초록(무변경 확인)
```

- [ ] **Step 6: 실패 테스트 — 프롬프트·컨텍스트 패키지** `tests/notes/prompts.test.ts`·`tests/notes/context-package.test.ts`.

① `tests/notes/prompts.test.ts` 버전 핀(:27-36) — `PASS_B_VERSION` 줄과 그 위 설명 2줄을 교체:

```ts
    // A는 h1-4 유지(노트 재생성은 비싸다 — 전 노트가 이 값으로 기록됨).
    // B는 h1-7(인박스 여정 §5 — 새 엔티티 상한 SUGGEST_NEW_CAP·"논문 고유 이름은 개념이 아니다" 규칙
    // 추가 + areaSuggest 출력·내 Area 목록 주입 제거). 상향으로 노트 있는 전편이 B 재실행 큐에 선다 —
    // 의도다: 구 프롬프트가 낸 과잉 개념·논문명 개념을 새 규칙으로 다시 뽑는 것이 이 변경의 목적이다.
    // ⚠ A·D는 **동반 상향하지 않는다**: 노트 본문(A 산출)은 바뀌지 않고, D를 올리면 255+86종 전량이
    // 재검토 큐로 돌아오는데(위 체크리스트 2) 링크 집합이 줄어드는 이 변경의 이득을 넘는 비용이다.
    expect(PASS_A_VERSION).toBe("h1-4");
    expect(PASS_B_VERSION).toBe("h1-7");
```

② `tests/notes/prompts.test.ts` "Pass B: 체계 목록·거절 피드·제안 JSON 형식"(:60-77) 교체 — `areas` 픽스처 키를 지우고 단언에서 area 흔적(`lm`·`areaSuggest`)을 뺀 뒤 새 규칙 2개를 잠근다:

```ts
  it("Pass B: 체계 목록·거절 피드·제안 JSON 형식이 들어간다(내 Area 목록·areaSuggest는 없다 — T6 §5)", () => {
    const p = buildPassBPrompt({
      title: "Scaling Laws",
      signals: { concepts: ["scaling law"], methods: [], problems: [] },
      sectionsDigest: "핵심 문제: 장문 일반화",
      system: {
        taskSlugs: ["language-modelling"],
        conceptSlugs: ["attention"],
        rejectedRecent: [{ kind: "note_area_suggest", slug: "vision" }], // 과거 area 거절 행도 피드에 남는다(표·행 무접촉)
        linkedTaskSlugs: [],
        linkedConceptSlugs: [],
        benchmarks: [],
        linkedBenchmarkSlugs: [],
      },
    });
    for (const s of ["language-modelling", "attention", "vision", "재상정하지"]) expect(p).toContain(s);
    // area 층 주입 폐지 — 문구와 출력 채널 둘 다 사라져야 한다(둘 중 하나만 지우면 LLM이 나머지를 따른다).
    expect(p).not.toContain("areaSuggest");
    expect(p).not.toContain("내 Area 전체 목록");
  });

  // T6(§5) — 상한 숫자는 파서가 실제로 자르는 값에서 와야 한다. 문자열에 3을 손으로 적으면 상수를 고치는
  // 순간 프롬프트가 조용히 거짓말을 한다(PASS_D_EXCERPT_RULE의 EXCERPT_CHARS 주입과 같은 규율).
  it("Pass B(h1-7): 새 엔티티 상한과 '논문 고유 이름은 개념이 아니다' 규칙이 들어간다", () => {
    const p = buildPassBPrompt({
      title: "T",
      signals: { concepts: [], methods: [], problems: [] },
      sectionsDigest: "d",
      system: {
        taskSlugs: [], conceptSlugs: [], rejectedRecent: [],
        linkedTaskSlugs: [], linkedConceptSlugs: [], benchmarks: [], linkedBenchmarkSlugs: [],
      },
    });
    expect(p).toContain(`최대 ${SUGGEST_NEW_CAP}개`); // 숫자는 상수에서 주입된다
    expect(p).toContain("Titans");
    expect(p).toContain("DeepSeek-V3");
    expect(p).toContain("여러 논문이 공유하는"); // 개념의 정의(방법·현상·관점)
    expect(p).toContain("isNew"); // 상한이 걸리는 대상이 무엇인지 명시
  });
```

파일 상단 import: `@/db/schema` 줄(:10 `import { BENCHMARK_LINK_KINDS } from "@/db/schema";`)은 **그대로 두고**, `SUGGEST_NEW_CAP`은 `@/notes/types`에서 가져온다 — 이미 있는 :7 줄을 값 import로 합친다(새 import 문 없음): `import { SUGGEST_NEW_CAP, type NoteSections } from "@/notes/types";`.

③ `tests/notes/prompts.test.ts`의 나머지 두 `buildPassBPrompt` 픽스처(:79-93 "재제안 금지", :98-111 "벤치마크 어휘")에서 `areas: [], ` / `areas: [{ slug: "lm", name: "NLP·LLM" }],` 를 지운다(단언은 그대로).

④ `tests/notes/context-package.test.ts:21-33` 교체:

```ts
  it("buildSystemPackage: 거절 피드(해당 논문 note_* rejected)를 담고, 내 Area 층은 더 이상 싣지 않는다(T6 §5)", async () => {
    // my_areas 표·행은 무접촉이다(사이클 2 앵커 재도입 자리) — 끊는 것은 **프롬프트 주입**뿐이라
    // 여기서 Area를 시드해도 패키지에 나오지 않는 것이 계약이다.
    await db.insert(myAreas).values({ slug: "lm", name: "NLP·LLM", hue: "#6f9dff" });
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(classifyInbox).values({
      kind: "note_area_suggest", status: "rejected",
      payload: { paperId: p.id, slug: "vision", reason: "오판" },
    });
    const pkg = await buildSystemPackage(db, p.id);
    expect(pkg).not.toHaveProperty("areas");
    // 거절 피드의 조회 집합(NOTE_INBOX_KINDS)에는 area kind가 **남는다** — note-channels.ts 도크의 존치 근거.
    expect(pkg.rejectedRecent).toEqual([{ kind: "note_area_suggest", slug: "vision" }]);
  });
```

```bash
npx vitest run tests/notes/prompts.test.ts tests/notes/context-package.test.ts --maxWorkers=4
# 기대: 버전 핀 1건·"내 Area 목록 없다" 1건·h1-7 규칙 1건·context-package 1건 빨강(총 4건). 나머지 초록.
```

- [ ] **Step 7: 구현 — `prompts.ts` · `context-package.ts` · `scripts/note-run.ts`**

① `src/notes/prompts.ts` import — :5의 `@/db/schema` 줄은 **손대지 않는다**(`BENCHMARK_LINK_KINDS, SECTION_KEYS` 그대로). `SUGGEST_NEW_CAP`은 :3의 **기존 `"./types"` 줄에 이름만 합친다**(새 import 문 금지 — 순환 없음: types.ts는 prompts.ts를 import하지 않는다):

```ts
import { NOTE_SECTIONS, SUGGEST_NEW_CAP, type NoteSection, type NoteSections, type NoteSignals } from "./types";
```

② :29-33 `PASS_B_VERSION` 블록 — 기존 h1-6 주석 **아래에** h1-7 주석을 잇고 값을 올린다:

```ts
// h1-7 (2026-09-19, 인박스 여정 §5): (1) 새 개념·새 벤치마크(isNew) 논문당 상한 SUGGEST_NEW_CAP —
// 프롬프트가 요청하고 파서(parsePassBOutput)가 실제로 자른다(두 층 다 상수에서 숫자를 읽는다).
// (2) "논문·모델·시스템의 고유 이름은 개념이 아니다" — Titans·DeepSeek-V3류가 개념 목록을 1편짜리
// 고유명사로 채우던 것을 끊는다. (3) areaSuggest 출력·"내 Area 전체 목록" 주입 제거(내 Area 층 동결 —
// 생산·주입만 끊고 표·표시는 무접촉). 상향으로 노트 있는 전편이 B 재실행 큐에 선다 — 그것이 목적이다
// (구 프롬프트가 낸 과잉·논문명 개념을 새 규칙으로 다시 뽑는다). **PASS_D_VERSION은 동반 상향하지
// 않는다**: 노트 본문은 안 바뀌고(A 미상향), D 상향은 개념·분야 전량 재큐잉이라 이득을 넘는다.
export const PASS_B_VERSION = "h1-7";
```

③ 규칙 상수 2개를 `MD_STRUCTURE`(:77-81) 블록 **뒤**, `buildPassAPrompt` 앞에 신설:

```ts
// ── Pass B 전용 규칙(h1-7 · 인박스 여정 §5) ──────────────────────────────────
// 상한 숫자를 상수에서 주입하는 이유는 PASS_D_EXCERPT_RULE이 EXCERPT_CHARS를 주입하는 이유와 같다
// (이 파일 :7 도크): 문자열에 3을 손으로 적으면 상수를 고치는 순간 프롬프트가 조용히 거짓말을 하고,
// LLM은 4개를 내고 파서는 3개를 자르는데 아무도 그 어긋남을 못 본다.
const SUGGEST_NEW_CAP_RULE =
  `새 개념(isNew:true)과 새 벤치마크(isNew:true)는 **각각 논문당 최대 ${SUGGEST_NEW_CAP}개**다 — ` +
  "그 이상 제안하면 뒤쪽이 버려진다. 가장 중요한 것부터 순서대로 써라. " +
  "기존 slug 재사용(isNew:false)에는 상한이 없다 — 이미 있는 어휘로 접을 수 있으면 그쪽이 언제나 낫다.";
// "개념이 아닌 것"을 예시로 못박는 문장. 실사고 계열: 한 논문이 자기 모델에 붙인 이름이 개념 엔티티가
// 되면 그 개념은 영원히 논문 1편짜리이고, 개념 페이지·그래프가 고유명사로 부푼다.
const CONCEPT_NOT_PROPER_NAME_RULE =
  "논문·모델·시스템의 고유 이름(예: Titans, DeepSeek-V3)은 개념이 아니다 — " +
  "개념은 여러 논문이 공유하는 방법·현상·관점이다. 이 논문이 자기 것에 붙인 이름은 conceptLinks로 제안하지 마라.";
```

④ :124-157 `buildPassBPrompt` — `areas` 지역 변수(:130)를 지우고, 규칙 2줄을 잇고, Area 목록 줄(:148)을 지우고, 출력 형식(:152)에서 `areaSuggest`를 뺀다. 결과 함수 본문의 바뀌는 자리만:

```ts
export function buildPassBPrompt(input: {
  title: string;
  signals: NoteSignals;
  sectionsDigest: string;
  system: SystemPackage;
}): string {
  const rejected =
    input.system.rejectedRecent.length > 0
      ? input.system.rejectedRecent.map((r) => `- ${r.kind}: ${r.slug}`).join("\n")
      : "(없음)";
```
(= 기존 :130의 `const areas = ...` 한 줄 삭제. 나머지 `linked`·`benchmarkVocab` 계산은 불변.)

```ts
  return [
    `너는 논문 분류 보조자다. 아래 노트 요약을 근거로 분류·연결을 제안하라. JSON으로만 출력(설명 금지).`,
    `규칙: 확신 없으면 제안하지 마라(빈 값 허용). 모든 제안에 reason(한국어 한 줄)과 quotes(노트 anchors에서 재인용)를 달아라.`,
    SUGGEST_NEW_CAP_RULE,
    CONCEPT_NOT_PROPER_NAME_RULE,
    `기존에 거절된 제안(아래 목록)은 근거가 새로 생기지 않았다면 재상정하지 마라:\n${rejected}`,
    ...(linkedLine ? [linkedLine] : []),
    `Task slug 목록(이 중에서만 taskLinks 선택): ${input.system.taskSlugs.join(", ") || "(없음)"}`,
    `기존 개념 slug 목록(같은 개념이면 기존 slug 재사용, 정말 새로우면 isNew:true): ${input.system.conceptSlugs.join(", ") || "(없음)"}`,
    `기존 벤치마크 slug 목록(이 논문이 평가·실험에 실제로 쓴 벤치마크·데이터셋만 benchmarkLinks로 — 같은 벤치마크면 기존 slug 재사용, 정말 새로우면 isNew:true): ${benchmarkVocab}`,
    `출력 형식: {"taskLinks": [{"slug","reason","quotes"}], "conceptLinks": [{"slug","reason","quotes","isNew"}], "benchmarkLinks": [{"slug","reason","quotes","isNew"}]}`,
    `# 논문: ${input.title}`,
    `# 노트 신호: ${JSON.stringify(input.signals)}`,
    `# 노트 요약:\n${input.sectionsDigest}`,
  ].join("\n\n");
}
```

⑤ `src/notes/context-package.ts`:
- :3 머리말 한 줄 교체: `// SystemPackage(Pass B): Task slug·개념 slug(현행 원천: methods — 아래 buildSystemPackage` (뒤 :4-6 문장은 그대로. "Area 전체 리스트·"만 지운다. 이유를 :7 위에 한 줄 추가: `// 내 Area 주입은 인박스 여정 T6(§5)에서 폐지 — my_areas 표·행은 무접촉이고 끊은 것은 프롬프트 주입뿐이다(사이클 2 앵커 자리).`)
- :9 import에서 `myAreas` 제거: `import { papers, citations, tasks, methods, benchmarks, classifyInbox } from "@/db/schema";`
- :16-17 `SystemPackage`에서 `areas: Array<{ slug: string; name: string }>;` 줄 삭제
- :60-62 구조 분해에서 `areaRows` 제거 + myAreas 쿼리 2줄(주석 :61 포함) 삭제:
```ts
  const [taskRows, conceptRows, rejectedRows, benchmarkRows, [linkedTaskRows, linkedConceptRows, linkedBenchmarkRows]] = await Promise.all([
    db.select({ slug: tasks.slug }).from(tasks),
```
- :85 `areas: areaRows,` 줄 삭제

⑥ `scripts/note-run.ts`:
- :256 `contextSnapshot`에서 `areaSlugs` 제거(SystemPackage에 `areas`가 없으므로 tsc가 요구한다). 교체:
```ts
    // areaSlugs는 T6(§5)에서 빠졌다 — SystemPackage에 내 Area 층이 더는 없다. 과거 노트 행의
    // context_snapshot에 남아 있는 areaSlugs 키는 그대로 둔다(jsonb·감사값 — 소급 수정 안 함).
    contextSnapshot: { taskCount: system.taskSlugs.length, conceptCount: system.conceptSlugs.length },
```
- :401-403 로그 문자열에 한 줄 잇기(집계 변수·반환 요약 객체는 **건드리지 않는다** — /status `summarizeRun`의 `satisfies` 계약을 여는 것은 이 태스크 범위 밖이다):
```ts
          log(`완료 ${p.title} — 적립 ${passB.deposited}건·자동연결 ${passB.autoApplied}건`
            + `${passB.skippedUnknown > 0 ? `·미존재 slug 드롭 ${passB.skippedUnknown}건` : ""}`
            + `${passB.skippedRejected > 0 ? `·거절/pending 스킵 ${passB.skippedRejected}건` : ""}`
            + `${passB.droppedOverCap > 0 ? `·상한 초과 드롭 ${passB.droppedOverCap}건` : ""}`);
```

```bash
npx vitest run tests/notes --maxWorkers=4     # 기대: 전부 초록
npx tsc --noEmit -p .                         # 기대: 0 오류
grep -rn "areaSuggest\|내 Area 전체 목록" src scripts    # 기대: 0건
grep -rn "areas" src/notes/context-package.ts src/notes/prompts.ts   # 기대: 0건(주석 포함)
```

- [ ] **Step 8: 전량 초록·검문·커밋 2개**

```bash
npx tsc --noEmit -p .
npx vitest run --maxWorkers=4 2>&1 | tail -8   # 기대: N0 + 6(pass-b-parse 6) + 2(ingest-note 신규 2) + 1(prompts h1-7 신규 1) = N1, 실패 0
# 검문
grep -rn "areaSuggest" src scripts                       # 기대: 0
grep -rn "myAreas" src/notes                             # 기대: 0
grep -rn "SUGGEST_NEW_CAP" src/db/schema.ts              # 기대: 0건(R1 — 단일 원천은 src/notes/types.ts)
grep -c "note_area_suggest" src/notes/note-channels.ts   # 기대: 3 이상(값 1 + 도크 — 값이 사라지면 안 된다)
git diff --stat src/notes/note-channels.ts               # 기대: 주석만(코드 라인 변경 0)
# 무접촉 증명은 master가 아니라 **이 태스크 시작 커밋** 기준으로 본다(master 기준이면 T1·T4·T5가 이미 바꾼
# 파일이 전부 잡혀 "이 태스크 몫 0"을 증명하지 못한다). 커밋 전이라 시작 커밋 = HEAD다.
git diff HEAD --stat -- src/db/schema.ts src/app/api/classify src/ops/status-data.ts src/app/home
# 기대: 출력 0줄. `src/app/inbox`는 T4가 지운 디렉터리라 목록에서 뺀다.
```

커밋 A(파서·인입) — 메시지는 리포 기준 경로 `.superpowers/sdd/2026-09-19-inbox-journey/cm-T6-1.txt`에 먼저 쓴다(`.superpowers/`는 커밋 금지 경로라 **`git add`에 넣지 않는다**):
```bash
mkdir -p .superpowers/sdd/2026-09-19-inbox-journey
# 아래 메시지 블록을 heredoc('EOF' 인용 — 셸 확장 금지)으로 그 파일에 쓴 뒤 커밋한다.
git add src/notes/types.ts src/notes/ingest-note.ts src/notes/note-channels.ts tests/notes/pass-b-parse.test.ts tests/notes/types.test.ts tests/notes/ingest-note.test.ts
git status --short --cached      # 기대: 위 6경로만(`.superpowers/` 항목이 보이면 중단 — 스테이징에서 뺀다)
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T6-1.txt   # `-m` 금지 · BOM 금지 · 트레일러 포함
```
```
feat: T6 — 새 엔티티 제안 상한 3·area 적립 폐지 (인박스 여정 §5)

parsePassBOutput: conceptLinks·benchmarkLinks의 isNew:true를 출력 순서대로 SUGGEST_NEW_CAP까지만 남기고
버린 수를 droppedOverCap으로 반환(채널 합산). isNew:false는 무제한 — 기존 어휘 자동 링크 경로라 발명이 아니다.
상한은 근거 판정(toProposal) 뒤에 건다: 버려질 제안이 상한 칸을 먹으면 멀쩡한 제안이 대신 잘린다.
taskLinks에는 상한 없음(스펙 §5가 개념·벤치마크만 든다).
PassBOutput에서 areaSuggest 제거 — 구 출력의 그 키는 조용히 무시(구 노트 재파싱 보호).
SUGGEST_NEW_CAP의 단일 원천은 src/notes/types.ts다(코디네이터 판정 R1) — 이 파일이 클라이언트 번들에 실려
(파일 머리 도크) @/db/schema 값 import를 뚫을 수 없기 때문이고, 프롬프트도 같은 상수를 읽는다(거울 없음).
ingestPassB: area 적립 경로 삭제(candidates 초기값 빈 배열·원소 kind를 NoteLinkInboxKind로 좁혀 타입 층에 못박음),
결과에 droppedOverCap 전달.
note-channels.ts는 값 무변 — note_area_suggest kind를 NOTE_INBOX_KINDS에 남긴 근거를 도크에 기록했다:
이 배열의 남은 쓰임이 "논문 삭제 청소 집합"(corpus/delete-paper.ts)과 "거절 피드 조회 집합"(context-package.ts)이라
빼면 삭제 논문의 area 카드가 고아 행으로 남고 과거 거절 기억이 프롬프트 피드에서 사라진다. KIND_OF.area는
NoteChannelKey의 Exclude 피제외항이라 채널 축의 경계 선언이기도 하다. status-data·home-data는 문자열 리터럴이라 무관.
테스트: pass-b-parse 6 신설(상한·순서·isNew false 무제한·근거 없는 제안은 상한 미소모·areaSuggest 무시·상수 핀),
ingest-note 2 신설 + area 카드를 쓰던 기존 2건을 링크 채널로 이관(가드 로직은 채널 무관).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

커밋 B(프롬프트·컨텍스트·러너) — 메시지 파일은 `.superpowers/sdd/2026-09-19-inbox-journey/cm-T6-2.txt`(같은 규칙 — `git add` 제외):
```bash
# 아래 메시지 블록을 heredoc('EOF' 인용)으로 그 파일에 쓴 뒤 커밋한다.
git add src/notes/prompts.ts src/notes/context-package.ts scripts/note-run.ts tests/notes/prompts.test.ts tests/notes/context-package.test.ts
git status --short --cached      # 기대: 위 5경로만
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T6-2.txt
```
```
feat: T6 — Pass B 프롬프트 h1-7(상한·고유 이름 규칙)·내 Area 주입 폐지 (인박스 여정 §5)

프롬프트: SUGGEST_NEW_CAP_RULE(상한 숫자를 상수에서 주입 — 문자열에 손으로 적으면 상수를 고치는 순간
프롬프트가 거짓말을 한다. PASS_D_EXCERPT_RULE의 EXCERPT_CHARS 주입과 같은 규율) +
CONCEPT_NOT_PROPER_NAME_RULE(Titans·DeepSeek-V3류 — 한 논문이 자기 것에 붙인 이름이 개념이 되면
그 개념은 영원히 1편짜리다). "내 Area 전체 목록" 주입 줄과 출력 형식의 areaSuggest 제거 — 둘 중 하나만
지우면 LLM이 나머지를 따른다.
PASS_B_VERSION h1-6 → h1-7: 노트 있는 전편이 B 재실행 큐에 선다(의도 — 구 프롬프트가 낸 과잉·논문명 개념을
새 규칙으로 다시 뽑는 경로를 겸한다). PASS_A_VERSION·PASS_D_VERSION은 동반 상향하지 않는다:
노트 본문(A 산출)이 안 바뀌고, D 상향은 개념·분야 전량 재큐잉이라 이 변경의 이득을 넘는다(핀 테스트 주석에 기록).
SystemPackage.areas 삭제 + myAreas 조회 제거 — my_areas 표·행·다른 소비자는 무접촉이다(사이클 2 앵커 자리).
buildPassBPrompt 시그니처는 system: SystemPackage라 호출부(note-run.ts)는 자동 동기.
scripts/note-run.ts: Pass A contextSnapshot에서 areaSlugs 제거(과거 노트 행의 jsonb는 소급 수정 안 함),
완료 로그에 상한 초과 드롭 건수 추가(문자열만 — /status summarizeRun의 satisfies 계약은 무접촉).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

마지막 검문:
```bash
npx tsc --noEmit -p .                   # 기대: 0 오류
git log -2 --format='%s' && git status --short   # 기대: 커밋 2줄 · 작업 트리에 이 태스크 잔여 0
# 메시지 파일 2개는 .gitignore의 `.superpowers/` 아래라 status에 나오지 않는다(이력 재현용으로 남겨 둔다).
```


---

### Task 7: 단계 이름 정리(note·suggest·enrich·verify) (기계적·동작 변경 0)

스펙 §9(이름 정리 표 6행) 전부 + §11 "이름 정리: 트립와이어". **동작 변경 0** — 파일명·심볼·CLI 인자·화면 문구만 바꾸고, 판정식·쿼리·프롬프트 본문·기본값·버전 문자열 값(`"h1-4"`·`"h1-7"`·`"d1-1"`)은 **한 글자도 건드리지 않는다**. T2~T6이 끝난 뒤 **단독**으로 돈다(파일이 전 태스크와 겹치므로 — HEADER Global Constraints).

> **제약(공통 브리프 요약 — 그대로 재기재):** `claude -p`·codex 실행 금지(실측은 코디네이터) · 실DB 쓰기 금지·마이그레이션 적용 금지(생성은 T1) · dev 서버 재시작 금지 · 실 네트워크 금지 · `.claude/`·`storage/`·`output/`·`.superpowers/` 커밋 금지 · `git add` 경로 지정 · 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`(`git commit -F`, BOM 금지) · ARCHITECTURE.md는 Edit 단일 줄 치환만 · 전량 vitest는 `--maxWorkers=4` · 기존 테스트 핀 깨지면 의도된 변경만 갱신(이유를 커밋 메시지에).
>
> **추가 제약(이 태스크 고유):**
> - **PowerShell `Get-Content`/`Set-Content` 금지.** UTF-8 한글 주석이 CP949로 왕복하며 파손된 전례가 있다. 일괄 치환은 **Bash 툴의 `sed -i`**(Git Bash — 바이트 단위 치환이라 한글 주석 무손) 또는 **Edit 툴 `replace_all`**만 쓴다.
> - **`docs/ARCHITECTURE.md` 무접촉.** 본문·표의 "Pass X" 표기는 **그대로 둔다**(10건). §5 배너에 구/신 대응표 한 줄이 들어가는 것은 **T10의 몫**이고, 이 태스크는 파일을 열지 않는다(`git add`도 하지 않는다).
> - **`passBVersion → suggestVersion` 치환 시 컬럼명은 손대지 않는다.** T1이 이미 `passBVersion: text("suggest_version")`으로 만들어 뒀으므로 이 태스크는 **TS 심볼만** 바꿔 `suggestVersion: text("suggest_version")`이 된다. `drizzle/*.sql`·`drizzle/meta/*`는 **무변**(컬럼명 변화 0 → 스냅샷·저널 재생성 불필요).
> - **`passDVersion`/`pass_d_version`은 범위 밖**(아래 "범위 밖" 절). 컬럼 rename이 없고, 트립와이어 정규식 `PASS_D_[A-Z_]+`는 대소문자 구분이라 `passDVersion`을 잡지 않는다.
>
> **완료 조건:** `npx tsc --noEmit -p .` 0 오류 · `npx vitest run tests --maxWorkers=4` 전량 초록(T6 종료 시점 기준선 + 신규 1파일) · 커밋 4개(각 커밋이 tsc 통과, 커밋 메시지 파일은 `.superpowers/sdd/2026-09-19-inbox-journey/cm-T7-<n>.txt` — 커밋에 넣지 않는다) · Step 17 검문 전 줄이 기대값(구 이름 0건 · 범위 밖 4종 생존) · **아래 "최종 확정 개명 표"의 신 이름 열이 소스와 1:1로 일치**(T8·T9가 그대로 참조한다).

---

#### 최종 확정 개명 표(정본 — R7)

이 표가 사이클 전체의 이름 정본이다. **T8·T9는 "신 이름" 열만 쓴다**(T7이 먼저 돌므로 T8·T9 시점의 소스에는 구 이름이 없다). 표에 없는 심볼은 **개명하지 않는다**(맨 아래 "유지" 묶음이 그 근거).

| 축 | 구 이름 | 신 이름(정본) | 확정 Step |
|---|---|---|---|
| 파일 | `src/notes/ingest-pass-d.ts` | `src/notes/ingest-enrich.ts` | Step 1 |
| 파일 | `src/notes/run-pass-d.ts` | `src/notes/run-enrich.ts` | Step 1 |
| 파일 | `src/notes/pass-b-input.ts` | `src/notes/suggest-input.ts` | Step 1 |
| 파일 | `src/notes/pass-mode.ts` | `src/notes/stage-mode.ts` | Step 1 |
| 파일(테스트) | `tests/notes/{ingest-pass-d,run-pass-d,pass-b-input,pass-mode,pass-d-parse,pass-b-parse}.test.ts` | `tests/notes/{ingest-enrich,run-enrich,suggest-input,stage-mode,enrich-parse,suggest-parse}.test.ts` | Step 1 |
| 상수 | `PASS_A_VERSION`(`"h1-4"`) | `NOTE_PROMPT_VERSION`(값 무변) | Step 4 |
| 상수 | `PASS_B_VERSION`(`"h1-7"` — T6이 h1-6→h1-7 상향) | `SUGGEST_PROMPT_VERSION`(값 무변) | Step 5 |
| 상수 | `PASS_D_VERSION`(`"d1-1"`) | `ENRICH_PROMPT_VERSION`(값 무변) | Step 6 |
| 상수 | `PASS_D_*` 9종 | `ENRICH_NOUN`·`ENRICH_SECTION_LABEL`·`ENRICH_SECTION_LABELS`·`ENRICH_ALLOWED_TOOLS`·`ENRICH_EXCERPT_RULE`·`ENRICH_GROUNDING_RULE`·`ENRICH_NO_CHANGE_RULE`·`ENRICH_BENCHMARK_LINKS_RULE`·`ENRICH_BENCHMARK_SECTION_LABEL` | Step 6 |
| 함수 | `ingestPassA`·`ingestPassB`·`ingestPassD` | `ingestNote`·`ingestSuggestions`·`ingestEnrich` | Step 4~6 |
| 함수 | `parsePassAOutput`·`parsePassBOutput`·`parsePassDOutput`·`toPassDSection` | `parseNoteOutput`·`parseSuggestOutput`·`parseEnrichOutput`·`toEnrichSection` | Step 4~6 |
| 함수 | `buildPassAPrompt`·`buildPassBPrompt`·`buildPassDPrompt` | `buildNotePrompt`·`buildSuggestPrompt`·`buildEnrichPrompt` | Step 4~6 |
| 함수 | `selectPassATargets`·`selectPassBTargets` | `selectNoteTargets`·`selectSuggestTargets` | Step 4·5 |
| 함수 | `loadPassBInput` | `loadSuggestInput` | Step 5 |
| 함수 | `runPassD`·`emptyPassDTally`·`addPassDResult`·`addPassDFailure`·`passDStartLine`·`passDAllowedTools`·`passDDoneLine` | `runEnrich`·`emptyEnrichTally`·`addEnrichResult`·`addEnrichFailure`·`enrichStartLine`·`enrichAllowedTools`·`enrichDoneLine` | Step 6 |
| 함수(note-run 지역) | `runPassA`·`runPassB` | `runNote`·`runSuggest` | Step 4·5 |
| 타입 | `PassAOutput`·`PassBOutput`·`PassBInput` | `NoteOutput`·`SuggestOutput`·`SuggestInput` | Step 4·5 |
| 타입 | `PassDDeps`·`PassDTally`·`PassDOutput`·`PassDSectionProposal`·`PassDSectionOutput`·`PassDBenchmarkLink` | `EnrichDeps`·`EnrichTally`·`EnrichOutput`·`EnrichSectionProposal`·`EnrichSectionOutput`·`EnrichBenchmarkLink` | Step 6 |
| 타입 | `IngestPassBResult`·`IngestPassDResult` | `IngestSuggestionsResult`(T6의 `droppedOverCap` 포함)·`IngestEnrichResult` | Step 5·6 |
| 타입·상수 | `PASS_MODES`·`PassMode`·`parsePassMode` | `STAGE_MODES`·`StageMode`·`parseStageMode` | Step 7 |
| 모드 값 | `"a"\|"b"\|"d"\|"v"\|"both"`(기본 `"both"`) | `"note"\|"suggest"\|"enrich"\|"verify"\|"all"`(기본 **`"all"`**) | Step 11.1 |
| CLI 플래그 | `--pass` | `--stage` | Step 11·12 |
| note-run 지역 리터럴 | `passes: "a"\|"ab"\|"b"` | `stages: "note"\|"note_suggest"\|"suggest"` | Step 11.4 |
| schema 심볼 | `paperNotes.passBVersion` | `paperNotes.suggestVersion`(컬럼 `suggest_version` 불변) | Step 5 |
| 화면 라벨 | `"Pass A"`·`"Pass B"`·`"Pass D"`·`"Pass V"` | `"정리 노트"`·`"연결 제안"`·`"절 보강"`·`"검증"` | Step 13 |
| **유지** | `emptyPassVTally`·`passVDoneLine`·`countVerifyTargets`·`runVerify`·`doneV`·`failedV`·`vUnparsed` | 그대로 | 범위 밖 3 |
| **유지** | `entitySections.passDVersion` / `pass_d_version` | 그대로 | 범위 밖 1 |
| **유지** | `job_runs.summary` jsonb 키(`doneA`·`doneB`·`doneD`·`doneV`·`failedD`·`dSectionSumMismatch`·`pass`) | 그대로(라벨 문자열만 교체) | 범위 밖 4 |
| **유지** | `ModeTargets.aTargets`·`bTargets`·`dTargets` | 그대로 | 범위 밖 6 |
| **유지** | `ENRICH_MAX_PAPERS`·`ENRICH_SCHEDULE`·`EnrichTarget`·`selectEnrichTargets`·`collectEnrichExcerpts` | 그대로(이미 신 어휘) | — |
| **유지(T6 신규)** | `SUGGEST_NEW_CAP`·`capNewProposals`·`droppedOverCap` | 그대로(이미 신 어휘) | — |
| **유지(T8·T9 앵커)** | `NoteRunSummary`·`providerLabel`·`CLI_DEFAULT`·`execCommand`·`callProvider`·`primaryFailureReason`·`loadOrInitPolicy` | 그대로 | — |

T9가 쓰는 `runNote`·`runSuggest`·`loadSuggestInput`·`selectNoteTargets`·`selectSuggestTargets`·`runEnrich`·`emptyEnrichTally`·`addEnrichResult`·`addEnrichFailure`·`enrichDoneLine`·`parseStageMode`·`"all"`·`stages: "note_suggest"`와 T8이 쓰는 `emptyEnrichTally`는 모두 위 표의 신 이름 열에 있다. 표의 "유지" 묶음에 있는 이름은 T8·T9도 **구 이름 그대로** 쓴다.

---

#### 실측(2026-09-19, master 기준 — 구현 직전 Step 0에서 재측정한다)

`grep -rnE "PassA|PassB|PASS_A|PASS_B|passBVersion|pass-b|PassD|PASS_D|pass-d|pass-mode|--pass|Pass A|Pass B|Pass D|Pass V" src scripts tests docs/ARCHITECTURE.md` → **940건 / 92파일**. `README.md`는 **존재하지 않는다**(리포에 없음 — 스펙·브리프의 README 항목은 해당 없음). `package.json`은 `"notes:run": "tsx --env-file=.env.local scripts/note-run.ts"` 한 줄뿐이라 **Pass 표기 0건 → 갱신 없음**. `scripts/register-task.ps1`도 **Pass 표기 0건 → 무접촉**.

주요 파일(상위 25, 히트 수):

| 히트 | 파일 | 주요 심볼 |
|---|---|---|
| 60 | `tests/notes/ingest-note.test.ts` | `ingestPassA`·`ingestPassB`·`passBVersion`·`PASS_B_VERSION` |
| 58 | `tests/notes/prompts.test.ts` | `buildPassAPrompt`·`buildPassBPrompt`·`buildPassDPrompt`·`PASS_*_VERSION`·`PASS_D_NOUN`·`PASS_D_SECTION_LABELS` |
| 57 | `src/notes/prompts.ts` | `PASS_A_VERSION`·`PASS_B_VERSION`·`PASS_D_VERSION`·`PASS_D_NOUN`·`PASS_D_SECTION_LABEL(S)`·`PASS_D_*_RULE`·`buildPass{A,B,D}Prompt` |
| 52 | `scripts/note-run.ts` | `--pass` 파서·도움말 머리주석·`runPassA`·`runPassB`·`PassMode`·`loadPassBInput` |
| 49 | `tests/notes/ingest-pass-d.test.ts` | `ingestPassD`·`IngestPassDResult`·`PASS_D_VERSION` |
| 39 | `src/db/schema.ts` | `passBVersion`(:848)·주석 4줄(`PASS_B_VERSION`·`PASS_D_VERSION`) |
| 35 | `tests/notes/select-targets.test.ts` | `passBVersion`·`PASS_A_VERSION`·`PASS_B_VERSION` |
| 34 | `tests/notes/pass-d-parse.test.ts` | `parsePassDOutput`·`toPassDSection`·`PassDOutput` |
| 32 | `tests/notes/run-pass-d.test.ts` | `runPassD`·`PassDTally`·`passDDoneLine`·`passBVersion` |
| 28 | `src/notes/types.ts` | `PassAOutput`·`PassBOutput`·`parsePassAOutput`·`parsePassBOutput`·`PassD*` 6종·`parsePassDOutput` |
| 26 | `src/notes/run-pass-d.ts` | `runPassD`·`PassDDeps`·`PassDTally`·`emptyPassDTally`·`addPassDResult`·`addPassDFailure`·`passDStartLine`·`passDDoneLine`·`passDAllowedTools` |
| 25 | `tests/notes/types.test.ts` | `parsePassAOutput`·`parsePassBOutput`·`PassBOutput` |
| 21 | `src/classify/section-write.ts` | 주석의 `PASS_D_VERSION`·`toPassDSection` |
| 19 | `tests/classify/enrich-targets.test.ts` / `src/notes/select-targets.ts` | `buildPassDPrompt` / `selectPassATargets`·`selectPassBTargets`·`PassMode`·`passBVersion` |
| 18 | `src/notes/ingest-note.ts` · `src/classify/enrich-targets.ts` | `ingestPassA`·`ingestPassB`·`IngestPassBResult` / `PASS_A_VERSION`·`PASS_D_VERSION` |
| 17 | `src/classify/enrich-excerpts.ts` | 주석 "Pass A/B/D"(범위 밖 — 아래) |
| 16 | `tests/ops/status-data.test.ts`·`tests/notes/run-budget.test.ts`·`src/notes/ingest-pass-d.ts` | `PASS_*_VERSION`·`--pass d` 문자열 / `ingestPassD` |
| 15 | `tests/ops/job-runs.test.ts`·`src/classify/entity-kind-tables.ts` | "Pass A/B/D/V" 라벨 핀 / `PASS_D_ALLOWED_TOOLS` |
| 14 | `src/verify/benchmark/apply.ts` | `PASS_D_VERSION` |
| 13 | `tests/notes/pass-b-input.test.ts`·`src/notes/run-budget.ts` | `loadPassBInput` / `PassMode`·`--pass` 도크 |
| 10 | `src/notes/pass-b-input.ts`·**`docs/ARCHITECTURE.md`** | `loadPassBInput`·`PassBInput` / **무접촉** |
| 9 | `src/ops/job-runs.ts`·`src/classify/section-edit.ts` | `pick("doneA","Pass A")` 등 라벨 5 / 주석 |
| 8 | `src/app/status/page.tsx`·`src/ops/status-data.ts`·`src/notes/note-channels.ts` | 화면 hint 5줄(`--pass b`·`--pass d`·`--pass v` 포함) |
| 4 | `src/notes/pass-mode.ts` | `PASS_MODES`·`PassMode`·`parsePassMode` |

`PASS_D_*` 상수 정확 집계(10종): `PASS_D_VERSION` 53 · `PASS_D_SECTION_LABELS` 25 · `PASS_D_ALLOWED_TOOLS` 8 · `PASS_D_NOUN` 7 · `PASS_D_SECTION_LABEL` 5(prompts.ts 모듈 지역) · `PASS_D_GROUNDING_RULE` 4 · `PASS_D_EXCERPT_RULE` 4 · `PASS_D_NO_CHANGE_RULE` 2 · `PASS_D_BENCHMARK_SECTION_LABEL` 2 · `PASS_D_BENCHMARK_LINKS_RULE` 2.

**신규 이름 충돌 검사(실측, 0건):** 위 매핑의 새 심볼 42개(`ENRICH_PROMPT_VERSION`·`NOTE_PROMPT_VERSION`·`SUGGEST_PROMPT_VERSION`·`ingestNote`·`ingestSuggestions`·`ingestEnrich`·`runEnrich`·`StageMode`·… 전부)를 `grep -rn "\b<이름>\b" src scripts tests`로 돌린 결과 **전부 0건** — 기존 심볼과 겹치지 않는다. 이미 있는 `ENRICH_MAX_PAPERS`·`ENRICH_SCHEDULE`·`EnrichTarget`·`collectEnrichExcerpts`와도 이름이 다르다.

#### 범위 밖(의식적 제외 — 구현자는 이 목록을 건드리지 않는다)

1. **`passDVersion` / `pass_d_version`**(81건·23파일, `entitySections`·`entityRevisions` 컬럼). 전제상 DB 컬럼 rename은 T1의 `suggest_version` 하나뿐이고, 이 컬럼은 0048에 없다. TS 심볼만 바꾸면 컬럼명과 어긋나 읽기 어려워진다 → **유지**. 트립와이어 정규식도 잡지 않는다(대소문자 구분).
2. **`PASS_D_VERSION`은 예외적으로 바꾼다** — 트립와이어 `PASS_D_[A-Z_]+`가 잡기 때문. `ENRICH_PROMPT_VERSION`으로 간다(값 `"d1-1"`은 불변). 그 결과 `entitySections.passDVersion`(컬럼 심볼, 유지)과 `ENRICH_PROMPT_VERSION`(프롬프트 버전 상수, 개명)이 갈리는데, 이는 `paperNotes.suggestVersion` / `SUGGEST_PROMPT_VERSION` 짝과 같은 구조다.
3. **V(verify) 심볼**: `emptyPassVTally`·`passVDoneLine`·`doneV`·`failedV`·`vUnparsed`·`countVerifyTargets`. 스펙 §9 "폴더 이미 verify/" — CLI 인자(`--pass v → --stage verify`)와 /status 문구만 바뀌고 심볼은 유지.
4. **`job_runs.summary`의 jsonb 키** `doneA`·`doneB`·`doneD`·`doneV`·`failedD`·`dSectionSumMismatch`. **과거 회차 요약이 DB에 그 키로 남아 있다** — 키를 바꾸면 이력 화면이 옛 회차를 못 읽는다. `pick()`의 **라벨 문자열만** 바꾼다(Step 13).
5. **`src/classify/*`·`src/verify/*`·`src/corpus/*`의 서술형 주석 "Pass A/B/D"**(약 60줄). 사용자 노출이 아니고 트립와이어가 잡지 않는다. 다만 그 안에 **`--pass ` 문자열이 있으면 Step 12가 바꾼다**(트립와이어 대상).
6. **`ModeTargets`의 필드명** `aTargets`·`bTargets`·`dTargets`, note-run의 지역 변수 `doneA`·`doneB`. 트립와이어 밖이고 (4)의 jsonb 키와 짝이라 유지.
7. **"Pass D 프런트 Task N"**(`src/app/entity-sections-view.tsx:1`·`src/app/section-editor.tsx:8`·`src/app/format-time.ts:2`·`src/app/concepts/[slug]/page.tsx:89`·`src/app/tasks/[slug]/page.tsx:100`·`src/app/api/entity-sections/{logic,route}.ts:2`·`src/classify/entity-history.ts:2`·`src/classify/section-edit.ts:2`). **과거 사이클의 고유명**(출처 표기)이라 그대로 둔다 — 동작을 가리키는 "Pass D"만 바꾼다.
8. **`src/app/inbox/inbox-data.ts:189`** — T4가 이 파일을 **삭제**한다. 손대지 않는다(없으면 정상).
9. `drizzle/`·`package.json`·`scripts/register-task.ps1` — 위 실측대로 해당 표기 0건.

---

**Files:**

- Rename(`git mv`, 10): `src/notes/ingest-pass-d.ts`→`src/notes/ingest-enrich.ts` · `src/notes/run-pass-d.ts`→`src/notes/run-enrich.ts` · `src/notes/pass-b-input.ts`→`src/notes/suggest-input.ts` · `src/notes/pass-mode.ts`→`src/notes/stage-mode.ts` · `tests/notes/ingest-pass-d.test.ts`→`tests/notes/ingest-enrich.test.ts` · `tests/notes/run-pass-d.test.ts`→`tests/notes/run-enrich.test.ts` · `tests/notes/pass-b-input.test.ts`→`tests/notes/suggest-input.test.ts` · `tests/notes/pass-mode.test.ts`→`tests/notes/stage-mode.test.ts` · `tests/notes/pass-d-parse.test.ts`→`tests/notes/enrich-parse.test.ts` · `tests/notes/pass-b-parse.test.ts`→`tests/notes/suggest-parse.test.ts`(**T6이 만든 파일** — master에는 없다)
- Create: `tests/notes/stage-names.test.ts`(트립와이어, Step 15)
- Modify(심볼 — sed 대상 전량): `src/db/schema.ts` · `src/notes/{prompts,types,ingest-note,select-targets,run-budget,context-package,note-channels,approve-suggestion,concept-dedup,merge-method,run-policy,claude-args,llm-provider,ingest-enrich,run-enrich,suggest-input,stage-mode}.ts` · `src/classify/{enrich-targets,enrich-excerpts,entity-kind-tables,entity-description,entity-history,section-edit,section-write}.ts` · `src/corpus/backfill-link-quotes.ts` · `src/verify/{verifier,run-verify}.ts` · `src/verify/{author,benchmark,institution}/{prompt,parse,apply}.ts` · `src/ops/{job-runs,status-data}.ts` · `src/journey/{queue,card-data}.ts`(T4가 `PASS_B_VERSION`·`passBVersion`을 쓴다 — `grep -rl` 기반 sed가 자동으로 잡지만 목록에도 적어 둔다) · `src/app/{entity-labels,entity-refresh-button,entity-sections-view,section-editor,format-time}.tsx?` · `src/app/status/{page.tsx,entity-feed.tsx}` · `src/app/papers/[id]/note-view.tsx` · `src/app/{concepts,tasks}/[slug]/page.tsx` · `src/app/api/entity-sections/{logic,route}.ts` · `scripts/note-run.ts`
- Modify(테스트 핀): `tests/notes/*`(위 9개 rename 포함 전량) · `tests/classify/{enrich-targets,enrich-excerpts,entity-kind-tables,entity-history,entity-sections,lens-queries,section-edit,section-write}.test.ts` · `tests/ops/{job-runs,status-data}.test.ts` · `tests/verify/*` · `tests/api/entity-sections-{client,validate}.test.ts` · `tests/home/{author-refresh-button-render.test.tsx,entity-sections-banner.test.ts}` · `tests/corpus/backfill-link-quotes.test.ts` · `tests/ingest/harvest-cwc.test.ts` · `tests/helpers/db.ts`
- **무접촉:** `docs/ARCHITECTURE.md` · `drizzle/**` · `package.json` · `scripts/register-task.ps1` · `src/app/inbox/inbox-data.ts`(T4가 삭제)

**Interfaces:**

- Consumes: T1~T6이 남긴 현행 심볼 전부. 특히 T1의 `paperNotes.passBVersion: text("suggest_version")`(심볼만 남은 구명)과 T6이 고친 `parsePassBOutput`/`PassBOutput`(`areaSuggest` 제거·`droppedOverCap` 추가) — **시그니처는 그대로 두고 이름만 바꾼다**.
- Produces(개명 후 공개 이름 — 이후 사이클·T8~T10이 이 이름을 쓴다):

```ts
// src/notes/prompts.ts
export const NOTE_PROMPT_VERSION = "h1-4";          // 구 PASS_A_VERSION
export const SUGGEST_PROMPT_VERSION = "h1-7";       // 구 PASS_B_VERSION(T6이 h1-6→h1-7 상향 — T7은 값 무변)
export const ENRICH_PROMPT_VERSION = "d1-1";        // 구 PASS_D_VERSION
export function buildNotePrompt(input: { title: string; context: string; fact: FactPackage }): string;      // 구 buildPassAPrompt
export function buildSuggestPrompt(input: {…}): string;                                                      // 구 buildPassBPrompt
export function buildEnrichPrompt(input: {…}): string;                                                       // 구 buildPassDPrompt
export const ENRICH_NOUN: Record<EntityKind, string>;                          // 구 PASS_D_NOUN
export const ENRICH_SECTION_LABELS: Record<EntityKind, Record<SectionKey, string>>;  // 구 PASS_D_SECTION_LABELS
// 모듈 지역: ENRICH_SECTION_LABEL · ENRICH_BENCHMARK_SECTION_LABEL · ENRICH_EXCERPT_RULE ·
//            ENRICH_GROUNDING_RULE · ENRICH_NO_CHANGE_RULE · ENRICH_BENCHMARK_LINKS_RULE
// (AUTHOR_SECTION_LABEL·INSTITUTION_SECTION_LABEL은 이름 그대로 — Pass 표기가 없다)

// src/notes/types.ts
export type NoteOutput = { summary: NoteSummary; sections: NoteSections; signals: NoteSignals };  // 구 PassAOutput
export function parseNoteOutput(raw: string): NoteOutput;                                          // 구 parsePassAOutput
export type SuggestOutput = { taskLinks: NoteProposal[]; conceptLinks: NoteProposal[]; benchmarkLinks: NoteProposal[]; droppedOverCap: number };  // 구 PassBOutput(T6 형태 그대로)
export function parseSuggestOutput(raw: string): SuggestOutput;                                    // 구 parsePassBOutput
export type EnrichSectionProposal · EnrichSectionOutput · EnrichBenchmarkLink · EnrichOutput;      // 구 PassD*
export function toEnrichSection(v: unknown): EnrichSectionOutput;                                  // 구 toPassDSection
export function parseEnrichOutput(raw: string, kind: EntityKind): EnrichOutput;                    // 구 parsePassDOutput

// src/notes/ingest-note.ts
export async function ingestNote(db: Db, paperId: string, raw: string, meta: …): Promise<…>;       // 구 ingestPassA
export type IngestSuggestionsResult = { deposited: number; autoApplied: number; skippedUnknown: number; skippedRejected: number; droppedOverCap: number };  // 구 IngestPassBResult(T6이 droppedOverCap 추가)
export async function ingestSuggestions(db: Db, paperId: string, raw: string): Promise<IngestSuggestionsResult>;  // 구 ingestPassB

// src/notes/ingest-enrich.ts (구 ingest-pass-d.ts)
export type IngestEnrichResult = SectionWriteTally & {…};                                          // 구 IngestPassDResult
export async function ingestEnrich(db: Db, target: EnrichTarget, raw: string): Promise<IngestEnrichResult>;  // 구 ingestPassD

// src/notes/run-enrich.ts (구 run-pass-d.ts)
export function enrichStartLine(…) · enrichAllowedTools(kind: EntityKind) · enrichDoneLine(…)      // 구 passD*
export type EnrichDeps · EnrichTally;  export function emptyEnrichTally(targetsD: number): EnrichTally;
export function addEnrichResult(t, r) · addEnrichFailure(t);
export async function runEnrich(db: Db, target: EnrichTarget, deps: EnrichDeps): Promise<IngestEnrichResult>;  // 구 runPassD
export const ENRICH_MAX_PAPERS = 80;  // 이름 불변

// src/notes/suggest-input.ts (구 pass-b-input.ts)
export type SuggestInput = { signals: NoteSignals; sectionsDigest: string };                       // 구 PassBInput
export async function loadSuggestInput(db: Db, paperId: string): Promise<SuggestInput | null>;     // 구 loadPassBInput

// src/notes/stage-mode.ts (구 pass-mode.ts)
export const STAGE_MODES = ["note", "suggest", "enrich", "verify", "all"] as const;                // 구 PASS_MODES ["a","b","d","v","both"]
export type StageMode = (typeof STAGE_MODES)[number];                                              // 구 PassMode
export function parseStageMode(value: string | null): StageMode;                                   // 구 parsePassMode (기본값 "all")

// src/notes/select-targets.ts
export async function selectNoteTargets(db: Db, limit: number): Promise<NoteTarget[]>;             // 구 selectPassATargets
export async function selectSuggestTargets(db: Db, limit: number): Promise<NoteTarget[]>;          // 구 selectPassBTargets
export type ModeTargets = { aTargets; bTargets; dTargets };  // 필드명 불변(범위 밖 6)
export async function selectTargetsForMode(db: Db, mode: StageMode, limit: number, enrichLimit: number): Promise<ModeTargets>;

// src/db/schema.ts
paperNotes.suggestVersion: text("suggest_version")   // 심볼만 개명 — 컬럼명 무변(0048 그대로)

// scripts/note-run.ts (CLI)
--stage note|suggest|enrich|verify|all   // 구 --pass a|b|d|v|both (기본 all)
```

- 이 태스크는 **어떤 시그니처·반환형·기본값도 바꾸지 않는다.** 이름 외 diff가 생기면 그 줄은 되돌린다.

---

- [ ] **Step 0: 기준선 실측(브랜치·tsc·스위트·T6 상태 확인)**

```bash
git branch --show-current                 # 기대: 이 사이클 브랜치(master면 중단·보고)
git status --short                        # 기대: 미커밋 0(T6까지 커밋 완료 상태). .claude/·output/만 ?? 이면 정상
grep -n "suggestVersion\|passBVersion" src/db/schema.ts    # 기대: passBVersion: text("suggest_version") — T1 전제 확인. suggest_version이 없으면 중단·보고
ls tests/notes/pass-b-parse.test.ts                        # 기대: 있음(T6 산출물). 없으면 Step 1의 10번째 git mv를 건너뛰고 보고
ls tests/notes/pass-d-parse.test.ts tests/notes/pass-b-input.test.ts tests/notes/pass-mode.test.ts   # 기대: 3개 모두 있음
npx tsc --noEmit -p .                     # 기대: 오류 0
npx vitest run tests --maxWorkers=4 2>&1 | tail -6         # 기대 전량 초록 — 통과 수 N0을 기록(모든 후속 단계의 기준)
grep -rnE "PassA|PassB|PASS_A|PASS_B|passBVersion|pass-b|PassD|PASS_D|pass-d|pass-mode|--pass|Pass A|Pass B|Pass D|Pass V" src scripts tests | wc -l   # 기대: 900 근방 — 실제 값 H0 기록
mkdir -p .superpowers/sdd/2026-09-19-inbox-journey    # 커밋 메시지 파일 자리(.superpowers/는 커밋 금지 — git add에 넣지 않는다)
```

- [ ] **Step 1: `git mv` 10개(소스 4 + 테스트 6) — 내용은 아직 안 건드린다**

```bash
git mv src/notes/ingest-pass-d.ts        src/notes/ingest-enrich.ts
git mv src/notes/run-pass-d.ts           src/notes/run-enrich.ts
git mv src/notes/pass-b-input.ts         src/notes/suggest-input.ts
git mv src/notes/pass-mode.ts            src/notes/stage-mode.ts
git mv tests/notes/ingest-pass-d.test.ts tests/notes/ingest-enrich.test.ts
git mv tests/notes/run-pass-d.test.ts    tests/notes/run-enrich.test.ts
git mv tests/notes/pass-b-input.test.ts  tests/notes/suggest-input.test.ts
git mv tests/notes/pass-mode.test.ts     tests/notes/stage-mode.test.ts
git mv tests/notes/pass-d-parse.test.ts  tests/notes/enrich-parse.test.ts
git mv tests/notes/pass-b-parse.test.ts  tests/notes/suggest-parse.test.ts
git status --short    # 기대: R 10줄(rename 인식 — 내용 무변이라 100%)
```

`pass-d-parse.test.ts`도 옮기는 이유: `parsePassDOutput`·`toPassDSection`(types.ts)의 파서 테스트라 enrich 계열 이름이 맞다(스펙 §9 "테스트 파일명도 같이").

`tests/notes/pass-b-parse.test.ts`는 **T6이 새로 만든 파일**이다(master에는 없다 — `parsePassBOutput`의 상한 3·`droppedOverCap` 테스트). T6 Files가 "T7이 `suggest-parse.test.ts`로 `git mv` 한다"고 적어 뒀으므로 여기서 옮긴다. Step 0에서 `ls tests/notes/pass-b-parse.test.ts`로 존재를 먼저 확인하고, **없으면 그 줄만 건너뛰고 기대값을 R 9줄로 낮춘 뒤 코디네이터에게 보고**한다(T6 산출물 누락 신호).

- [ ] **Step 2: import 경로 갱신 — 실측 11자리 전부**

경로 문자열은 아래 11줄이 전부다(Step 0에서 `grep -rn "ingest-pass-d\|run-pass-d\|pass-b-input\|pass-mode\|pass-d-parse\|pass-b-parse" src scripts tests`로 재확인 — 테스트 파일 2개는 서로를 import하지 않으므로 도크 표기만 나온다). 파일 단위 `sed -i`:

```bash
sed -i 's#"\./ingest-pass-d"#"./ingest-enrich"#g; s#"\./run-pass-d"#"./run-enrich"#g; s#"\./pass-b-input"#"./suggest-input"#g; s#"\./pass-mode"#"./stage-mode"#g' \
  src/notes/run-enrich.ts src/notes/run-budget.ts src/notes/select-targets.ts
sed -i 's#"@/notes/ingest-pass-d"#"@/notes/ingest-enrich"#g; s#"@/notes/run-pass-d"#"@/notes/run-enrich"#g; s#"@/notes/pass-b-input"#"@/notes/suggest-input"#g; s#"@/notes/pass-mode"#"@/notes/stage-mode"#g' \
  scripts/note-run.ts tests/notes/ingest-enrich.test.ts tests/notes/suggest-input.test.ts tests/notes/stage-mode.test.ts tests/notes/run-budget.test.ts tests/notes/run-enrich.test.ts
# 도크·주석에 남은 옛 경로 표기(모듈을 문장으로 가리키는 자리)까지 한 번에
sed -i 's#ingest-pass-d\.test\.ts#ingest-enrich.test.ts#g; s#run-pass-d\.test\.ts#run-enrich.test.ts#g; s#pass-b-input\.test\.ts#suggest-input.test.ts#g; s#pass-mode\.test\.ts#stage-mode.test.ts#g; s#pass-d-parse\.test\.ts#enrich-parse.test.ts#g; s#pass-b-parse\.test\.ts#suggest-parse.test.ts#g; s#ingest-pass-d\.ts#ingest-enrich.ts#g; s#run-pass-d\.ts#run-enrich.ts#g; s#pass-b-input\.ts#suggest-input.ts#g; s#pass-mode\.ts#stage-mode.ts#g' \
  $(grep -rl "ingest-pass-d\|run-pass-d\|pass-b-input\|pass-mode\|pass-d-parse\|pass-b-parse" src scripts tests)
# 남은 서술형 표기(`@/notes/run-pass-d`를 문장에 적은 도크 등)
grep -rn "ingest-pass-d\|run-pass-d\|pass-b-input\|pass-mode\|pass-d-parse\|pass-b-parse" src scripts tests   # 기대: 0건. 남으면 Edit로 한 줄씩
```

- [ ] **Step 3: tsc + 이동한 6개 테스트만 확인 → 커밋 A**

```bash
npx tsc --noEmit -p .                     # 기대: 오류 0
npx vitest run tests/notes --maxWorkers=4 2>&1 | tail -6    # 기대: 초록(이름은 아직 구 심볼 — 정상)
```

```bash
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T7-1.txt <<'MSG'
refactor(notes): 단계 이름 정리 ①/④ — 파일 4개 + 테스트 6개 git mv(내용 무변)

ingest-pass-d→ingest-enrich · run-pass-d→run-enrich · pass-b-input→suggest-input ·
pass-mode→stage-mode + 대응 테스트 6(pass-d-parse→enrich-parse · pass-b-parse→suggest-parse 포함).
import 경로 11자리 갱신. 심볼은 아직 구 이름(다음 커밋) — 동작 변경 0, tsc 0 오류.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
MSG
git add src/notes/ingest-enrich.ts src/notes/run-enrich.ts src/notes/suggest-input.ts src/notes/stage-mode.ts \
        src/notes/run-budget.ts src/notes/select-targets.ts scripts/note-run.ts \
        tests/notes/ingest-enrich.test.ts tests/notes/run-enrich.test.ts tests/notes/suggest-input.test.ts \
        tests/notes/stage-mode.test.ts tests/notes/enrich-parse.test.ts tests/notes/suggest-parse.test.ts \
        tests/notes/run-budget.test.ts
# Step 2의 도크 표기 갱신분(경로 문자열만) — 디렉터리 통째 add 금지라 **구체 경로 목록**을 뽑아서 넘긴다
git diff --name-only -- src scripts tests > .superpowers/sdd/2026-09-19-inbox-journey/files-T7-1.txt
cat    .superpowers/sdd/2026-09-19-inbox-journey/files-T7-1.txt          # 눈으로 확인(파일 하나하나가 보여야 한다)
grep -cvE "^(src|scripts|tests)/[^ ]*\.(ts|tsx)$" .superpowers/sdd/2026-09-19-inbox-journey/files-T7-1.txt   # 기대: 0 — 금지 경로·디렉터리 혼입 차단
test -s .superpowers/sdd/2026-09-19-inbox-journey/files-T7-1.txt && git add -A -- $(cat .superpowers/sdd/2026-09-19-inbox-journey/files-T7-1.txt)   # 목록이 비면 실행하지 않는다(무인자 git add -A는 전체 스테이징이라 금지)
git status --short               # 기대: .claude/·output/·.superpowers/만 ?? — 그 외 미스테이지 0
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T7-1.txt
```

커밋 메시지·파일 목록은 리포 안 `.superpowers/sdd/2026-09-19-inbox-journey/`에 둔다. `.superpowers/`는 **커밋 금지**(브리프)라 `git add`에 절대 넣지 않는다 — `git status --short`에 `?? .superpowers/`가 남는 것이 정상이다.

- [ ] **Step 4: note(A) 심볼 일괄 치환**

`sed -i`는 Git Bash에서 바이트 단위로 돌아 한글 주석을 파손하지 않는다(PowerShell `Get/Set-Content` 금지 — 브리프). 대상은 매번 `grep -rl`로 뽑는다.

```bash
sed -i 's/PASS_A_VERSION/NOTE_PROMPT_VERSION/g' $(grep -rl "PASS_A_VERSION" src scripts tests)
sed -i 's/PassA/Note/g'                         $(grep -rl "PassA" src scripts tests)
# 결과(최종 확정 표 note 행 전량): ingestPassA→ingestNote · parsePassAOutput→parseNoteOutput ·
#   PassAOutput→NoteOutput · buildPassAPrompt→buildNotePrompt · selectPassATargets→selectNoteTargets ·
#   runPassA→runNote(scripts/note-run.ts 지역 함수)
grep -rn "PassA\|PASS_A" src scripts tests      # 기대: 0건
# 신 이름이 실제로 섰는지 정방향 확인(T8·T9가 이 이름을 import한다)
grep -rn "\bNOTE_PROMPT_VERSION\b" src/notes/prompts.ts        # 기대: 1(선언)
grep -rn "\bingestNote\b" src/notes/ingest-note.ts             # 기대: 1 이상
grep -rn "\bparseNoteOutput\b\|\bNoteOutput\b" src/notes/types.ts   # 기대: 각 1 이상
grep -rn "\bselectNoteTargets\b" src/notes/select-targets.ts   # 기대: 1(선언)
grep -rn "\bbuildNotePrompt\b" src/notes/prompts.ts            # 기대: 1(선언)
grep -rn "\brunNote\b" scripts/note-run.ts                     # 기대: 1 이상(지역 함수)
```

주의: `sed 's/PassA/Note/g'`는 **`emptyPassVTally`·`passVDoneLine` 같은 V 심볼을 건드리지 않는다**(V는 최종 확정 표의 "유지" 묶음). 혹시 `Pass A`(공백)까지 바뀌지 않았는지도 확인한다 — 서술형 주석 "Pass A/B/D"는 범위 밖 5이고, 화면 라벨 `"Pass A"`는 Step 13이 따로 다룬다.

- [ ] **Step 5: suggest(B) 심볼 일괄 치환 — 긴 이름 먼저**

```bash
sed -i 's/ingestPassB/ingestSuggestions/g'            $(grep -rl "ingestPassB" src scripts tests)
sed -i 's/IngestPassBResult/IngestSuggestionsResult/g' $(grep -rl "IngestPassBResult" src scripts tests)
sed -i 's/PASS_B_VERSION/SUGGEST_PROMPT_VERSION/g'     $(grep -rl "PASS_B_VERSION" src scripts tests)
sed -i 's/passBVersion/suggestVersion/g'               $(grep -rl "passBVersion" src scripts tests)
sed -i 's/PassB/Suggest/g'                             $(grep -rl "PassB" src scripts tests)
# 결과(최종 확정 표 suggest 행 전량): parsePassBOutput→parseSuggestOutput · PassBOutput→SuggestOutput ·
#   buildPassBPrompt→buildSuggestPrompt · selectPassBTargets→selectSuggestTargets ·
#   loadPassBInput→loadSuggestInput · PassBInput→SuggestInput · runPassB→runSuggest(note-run 지역)
grep -rn "PassB\|PASS_B\|passBVersion" src scripts tests    # 기대: 0건
grep -n "suggestVersion" src/db/schema.ts                    # 기대: suggestVersion: text("suggest_version") — 컬럼 문자열 무변
git diff --stat -- drizzle                                   # 기대: 빈 출력(스냅샷·저널 무변)
# 신 이름 정방향 확인(T8·T9·T4가 이 이름을 쓴다)
grep -rn "\bSUGGEST_PROMPT_VERSION\b" src/notes/prompts.ts   # 기대: 1(선언, 값 "h1-7" — T6 상향분 그대로)
grep -rn "\bloadSuggestInput\b" src/notes/suggest-input.ts   # 기대: 1(선언)
grep -rn "\bselectSuggestTargets\b" src/notes/select-targets.ts   # 기대: 1(선언)
grep -rn "\bingestSuggestions\b\|\bIngestSuggestionsResult\b" src/notes/ingest-note.ts   # 기대: 각 1 이상
grep -rn "\bparseSuggestOutput\b\|\bSuggestOutput\b" src/notes/types.ts   # 기대: 각 1 이상
grep -rn "\brunSuggest\b" scripts/note-run.ts                # 기대: 1 이상(지역 함수)
grep -rn "\bsuggestVersion\b" src/journey/queue.ts src/journey/card-data.ts   # 기대: T4가 쓴 자리가 신 심볼로 바뀌어 있다
```

`scripts/note-run.ts`의 **지역 변수** `const passB = await runSuggest(...)`와 그 변수를 쓰는 T6의 로그 줄(`passB.droppedOverCap`)은 개명 대상이 **아니다** — 트립와이어 밖이고 `doneA`·`doneB`(범위 밖 6)와 같은 부류다. 그대로 둔다.

- [ ] **Step 6: enrich(D) 심볼 일괄 치환 — `PASS_D_VERSION`을 먼저 빼고 접두사 일괄**

```bash
sed -i 's/PASS_D_VERSION/ENRICH_PROMPT_VERSION/g' $(grep -rl "PASS_D_VERSION" src scripts tests)
sed -i 's/PASS_D_/ENRICH_/g'                      $(grep -rl "PASS_D_" src scripts tests)
# → ENRICH_NOUN · ENRICH_SECTION_LABEL(S) · ENRICH_ALLOWED_TOOLS · ENRICH_EXCERPT_RULE ·
#   ENRICH_GROUNDING_RULE · ENRICH_NO_CHANGE_RULE · ENRICH_BENCHMARK_LINKS_RULE · ENRICH_BENCHMARK_SECTION_LABEL
sed -i 's/PassD/Enrich/g'                         $(grep -rl "PassD" src scripts tests)
# → ingestPassD→ingestEnrich · IngestPassDResult→IngestEnrichResult · runPassD→runEnrich · PassDDeps→EnrichDeps ·
#   PassDTally→EnrichTally · emptyPassDTally→emptyEnrichTally · addPassDResult→addEnrichResult ·
#   addPassDFailure→addEnrichFailure · buildPassDPrompt→buildEnrichPrompt · parsePassDOutput→parseEnrichOutput ·
#   PassDOutput→EnrichOutput · PassDSectionProposal/Output→EnrichSectionProposal/Output ·
#   toPassDSection→toEnrichSection · PassDBenchmarkLink→EnrichBenchmarkLink
sed -i 's/passDStartLine/enrichStartLine/g; s/passDAllowedTools/enrichAllowedTools/g; s/passDDoneLine/enrichDoneLine/g' \
  $(grep -rl "passDStartLine\|passDAllowedTools\|passDDoneLine" src scripts tests)
grep -rn "PassD\|PASS_D\|passDStartLine\|passDAllowedTools\|passDDoneLine" src scripts tests   # 기대: 0건
grep -rn "passDVersion" src scripts tests | wc -l    # 기대: Step 0과 같은 수(81 근방) — 범위 밖이 살아 있어야 한다
# 신 이름 정방향 확인(T8 Step 16·T9 pump가 이 이름을 쓴다)
grep -rn "\bENRICH_PROMPT_VERSION\b" src/notes/prompts.ts    # 기대: 1(선언, 값 "d1-1" 무변)
grep -rn "\brunEnrich\b\|\bemptyEnrichTally\b\|\baddEnrichResult\b\|\baddEnrichFailure\b\|\benrichDoneLine\b\|\benrichStartLine\b\|\benrichAllowedTools\b" src/notes/run-enrich.ts   # 기대: 7종 모두 선언 1씩
grep -rn "\bingestEnrich\b\|\bIngestEnrichResult\b" src/notes/ingest-enrich.ts   # 기대: 각 1 이상
grep -rn "\bparseEnrichOutput\b\|\btoEnrichSection\b\|\bEnrichOutput\b" src/notes/types.ts   # 기대: 각 1 이상
grep -rn "\bemptyPassVTally\b\|\bpassVDoneLine\b" src/verify/run-verify.ts    # 기대: 그대로 살아 있다(V 심볼 유지 — 0건이면 과잉 치환)
```

- [ ] **Step 7: 단계 모드 타입 심볼 치환(값·플래그는 Step 11)**

```bash
sed -i 's/PASS_MODES/STAGE_MODES/g; s/PassMode/StageMode/g' $(grep -rl "PASS_MODES\|PassMode" src scripts tests)
# → parsePassMode→parseStageMode(치환에 포함 — parse+StageMode)
grep -rn "PassMode\|PASS_MODES" src scripts tests    # 기대: 0건
grep -n "STAGE_MODES\|StageMode\|parseStageMode" src/notes/stage-mode.ts    # 기대: 4줄(상수·타입·파서·에러 메시지)
```

- [ ] **Step 8: 잔여 수동 정리 — 옮긴 4파일의 머리주석 모듈 설명(Edit)**

sed가 못 잡는 것은 "무엇을 하는 파일인가"를 적은 도크 첫 문장뿐이다. 4개 파일만 Edit 툴로 한 줄씩(문장 뜻은 유지, 표기만):

- `src/notes/stage-mode.ts:1` — `// 노트 러너 실행 모드(`--pass a|b|d|v|both`) — 순수 파서.` → `// 노트 러너 실행 단계(`--stage note|suggest|enrich|verify|all`) — 순수 파서.`(값 변경은 Step 11에서 함께 확정)
- `src/notes/suggest-input.ts:1` — `// `--pass b`(Pass A 없이 Pass B만 재실행)의 입력 복원` → `// `--stage suggest`(정리 노트 없이 연결 제안만 재실행)의 입력 복원`
- `src/notes/run-enrich.ts` 머리주석 · `src/notes/ingest-enrich.ts` 머리주석 — 첫 문장의 "Pass D" → "절 보강(enrich)"
- `scripts/note-run.ts:2` — `Pass A→B를 논문당 연속 실행` → `note→suggest를 논문당 연속 실행`

```bash
grep -rn "^// \|^ \* " src/notes/stage-mode.ts src/notes/suggest-input.ts src/notes/run-enrich.ts src/notes/ingest-enrich.ts | head -20   # 치환 전 확인
```

- [ ] **Step 9: tsc + 전량 테스트**

```bash
npx tsc --noEmit -p .                                     # 기대: 오류 0
npx vitest run tests --maxWorkers=4 2>&1 | tail -6        # 기대: Step 0의 N0과 동수 초록
```

테스트가 빨개지면 **원인이 이름 치환인지 확인한다** — 문자열 단언(예: `tests/ops/job-runs.test.ts`의 "Pass A" 라벨)은 Step 13에서 함께 고치므로 이 단계에서는 **깨지지 않아야 한다**. 깨졌다면 sed가 문자열 리터럴을 건드린 것이니 그 줄을 되돌리고 Edit로 다시 한다.

- [ ] **Step 10: 커밋 B(심볼)**

```bash
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T7-2.txt <<'MSG'
refactor(notes): 단계 이름 정리 ②/④ — 심볼 note·suggest·enrich(동작 변경 0)

note:    ingestPassA→ingestNote · parsePassAOutput→parseNoteOutput · PassAOutput→NoteOutput ·
         buildPassAPrompt→buildNotePrompt · selectPassATargets→selectNoteTargets · PASS_A_VERSION→NOTE_PROMPT_VERSION
suggest: ingestPassB→ingestSuggestions · IngestPassBResult→IngestSuggestionsResult · parsePassBOutput→parseSuggestOutput ·
         PassBOutput→SuggestOutput · buildPassBPrompt→buildSuggestPrompt · selectPassBTargets→selectSuggestTargets ·
         loadPassBInput→loadSuggestInput · PassBInput→SuggestInput · PASS_B_VERSION→SUGGEST_PROMPT_VERSION ·
         passBVersion→suggestVersion(schema 심볼 + 모든 select/set)
enrich:  PassD*→Enrich* 14종 · PASS_D_*→ENRICH_* 10종(PASS_D_VERSION→ENRICH_PROMPT_VERSION) ·
         passDStartLine/AllowedTools/DoneLine→enrich*
stage:   PASS_MODES→STAGE_MODES · PassMode→StageMode · parsePassMode→parseStageMode(값·플래그는 다음 커밋)

컬럼명 무변: paper_notes.suggest_version(0048 그대로) · entity_sections/entity_revisions.pass_d_version은
범위 밖(컬럼 rename 없음 → TS 심볼 passDVersion 유지). drizzle/ diff 0.
버전 문자열 값("h1-4"·"h1-7"·"d1-1")·시그니처·기본값 무변. tsc 0 오류, 전량 테스트 초록.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
MSG
# 디렉터리 통째 add 금지 — 바뀐 **파일 경로를 열거**해서 넘긴다(이 커밋은 80~92파일)
git diff --name-only -- src scripts tests > .superpowers/sdd/2026-09-19-inbox-journey/files-T7-2.txt
cat    .superpowers/sdd/2026-09-19-inbox-journey/files-T7-2.txt
grep -cvE "^(src|scripts|tests)/[^ ]*\.(ts|tsx)$" .superpowers/sdd/2026-09-19-inbox-journey/files-T7-2.txt   # 기대: 0
test -s .superpowers/sdd/2026-09-19-inbox-journey/files-T7-2.txt && git add -A -- $(cat .superpowers/sdd/2026-09-19-inbox-journey/files-T7-2.txt)   # 목록이 비면 실행하지 않는다(무인자 git add -A는 전체 스테이징이라 금지)
git status --short   # 기대: .claude/·output/·.superpowers/만 ??
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T7-2.txt
```

- [ ] **Step 11: CLI — `--pass a|b|d|v|both` → `--stage note|suggest|enrich|verify|all`(파서·값·비교식)**

Edit 툴로 5자리:

1. `src/notes/stage-mode.ts` — `export const STAGE_MODES = ["a", "b", "d", "v", "both"] as const;` → `export const STAGE_MODES = ["note", "suggest", "enrich", "verify", "all"] as const;` · `parseStageMode`의 `if (value == null) return "both";` → `return "all";` · throw 메시지 `--pass 값이 잘못됐다` → `--stage 값이 잘못됐다` · 머리주석 표 5줄(a/b/d/v/both 설명 → note/suggest/enrich/verify/all).
2. `src/notes/select-targets.ts` `selectTargetsForMode` — `mode === "v"` → `"verify"` · `mode === "a" || mode === "b"` → `"note" || "suggest"` · `mode === "a"` → `"note"` · `mode === "b"` → `"suggest"` · `mode === "d"` → `"enrich"`(5자리, 순서 그대로).
3. `src/notes/run-budget.ts` `resolveRunBudget` — `mode === "d"` → `"enrich"` · `mode === "v"` → `"verify"` · throw 문구 2줄의 `--pass d`/`--pass v` → `--stage enrich`/`--stage verify`.
4. `scripts/note-run.ts` — `parseStageMode(arg("pass"))` → `parseStageMode(arg("stage"))` · `const aPasses = mode === "a" ? ("a" as const) : ("ab" as const);` → `const noteStages = mode === "note" ? ("note" as const) : ("note_suggest" as const);` · `jobs`의 `passes: "a" | "ab" | "b"` → `stages: "note" | "note_suggest" | "suggest"` + 3자리 비교식(`passes === "a"`·`passes === "b"` 2회) · 진행 로그 `(pass ${mode} …` → `(stage ${mode} …`.
5. `src/notes/stage-mode.test.ts`·`tests/notes/run-budget.test.ts`·`tests/notes/select-targets.test.ts` — 모드 리터럴 단언 갱신(`"both"`→`"all"`, `"d"`→`"enrich"` 등).

```bash
npx tsc --noEmit -p .    # 기대: 오류 0 — 리터럴 유니온이라 빠뜨린 비교식은 여기서 잡힌다
```

- [ ] **Step 12: `--pass ` 문자열 전량 → `--stage …`(트립와이어 대상)**

실측 40여 줄(`src/notes/{stage-mode,suggest-input,prompts,run-budget,run-policy}.ts` 도크 · `scripts/note-run.ts` 머리주석 · `src/app/status/page.tsx` hint 3 · `src/app/entity-refresh-button.tsx:78` · `tests/notes/{suggest-input,stage-mode,prompts,run-budget,run-policy,select-targets}.test.ts` · `tests/home/author-refresh-button-render.test.tsx:68`). **긴 것 먼저**:

```bash
F=$(grep -rl -- "--pass" src scripts tests)
sed -i 's/--pass a|b|d|v|both/--stage note|suggest|enrich|verify|all/g' $F
sed -i 's/--pass both/--stage all/g; s/--pass a/--stage note/g; s/--pass b/--stage suggest/g; s/--pass d/--stage enrich/g; s/--pass v/--stage verify/g' $F
sed -i 's/--pass/--stage/g' $F     # 남은 bare 표기(`--pass`를 넘기지 않으므로` 등)
grep -rn -- "--pass" src scripts tests    # 기대: 0건
grep -rn -- "--stage" src scripts tests | grep -vE "--stage (note|suggest|enrich|verify|all)\b|--stage`|--stage를|--stage 값" | head   # 남은 조합 눈으로 확인
```

주의: `--pass b`/`--pass d`/`--pass v` 뒤에 `--limit`·`--verify-limit`이 붙은 명령 문자열(`npm run notes:run -- --pass v --verify-limit 1` 등)은 위 순서대로 치환하면 그대로 `--stage verify --verify-limit 1`이 된다. `tests/home/author-refresh-button-render.test.tsx:68`의 핀 문자열도 같은 sed로 함께 바뀐다(핀과 본문이 한 번에 맞는다).

- [ ] **Step 13: 화면 문구 — "Pass A/B/D/V" → "정리 노트 / 연결 제안 / 절 보강 / 검증"**

대응: `Pass A`→`정리 노트` · `Pass B`→`연결 제안` · `Pass D`→`절 보강` · `Pass V`/`V 큐`→`검증`. Edit 툴로 파일별(문맥에 맞춰 조사 포함):

- `src/app/status/page.tsx` — :112 hint `본문 → 노트(Pass A)` → `본문 → 노트(정리 노트)` · :113 주석 `Pass B 큐를 A와 별도 카드로` → `연결 제안 큐를 정리 노트와 별도 카드로` · :116 hint 전문(`분류 제안(Pass B)`→`분류 제안(연결 제안)`, `현행 Pass B가`→`현행 연결 제안 단계가`, `A가 먼저 쓰고 남은 만큼 B가`→`정리 노트가 먼저 쓰고 남은 만큼 연결 제안이`, `A가 밀려 있으면 B는`→`정리 노트가 밀려 있으면 연결 제안은`, `B만 몰아서`→`연결 제안만 몰아서`) · :117 주석 `Pass D 큐. 단위가 … A·B와` → `절 보강 큐. 단위가 … 정리 노트·연결 제안과` · :120 hint `절 보강(Pass D)` → `절 보강(enrich)` · :128·:138 hint `(V 큐 author)`·`(V 큐 institution)` → `(검증 큐 author)`·`(검증 큐 institution)`
- `src/app/papers/[id]/note-view.tsx:36,38` — 주석 `미승인 Pass A 날것 신호` → `미승인 정리 노트 날것 신호` · `Pass B 입력·향후 개념층으로만` → `연결 제안 입력·향후 개념층으로만`
- `src/app/status/entity-feed.tsx:1,61` — `LLM(Pass D)·사용자가` → `LLM(절 보강)·사용자가` · :61 `LLM 보강(Pass D · 저자·기관 검증기)` → `LLM 보강(절 보강 · 저자·기관 검증기)`
- `src/ops/status-data.ts:40` — 주석 `절 보강 대기(Pass D — selectEnrichTargets 재사용)` → `절 보강 대기(enrich — selectEnrichTargets 재사용)`
- `src/ops/job-runs.ts` — **jsonb 키는 그대로**, `pick()` **라벨만**: :154 `"Pass A"`→`"정리 노트"` · :155 `"Pass B"`→`"연결 제안"` · :166 `"Pass V"`→`"검증"` · :173 `"Pass D"`→`"절 보강"` · :175 `"Pass V 실패"`→`"검증 실패"` · :178 `"Pass V 파싱실패"`→`"검증 파싱실패"` · :179 `"Pass D 실패"`→`"절 보강 실패"` · :59 주석 `Pass B 인입 결과`→`연결 제안 인입 결과` · :152-153 주석의 `A→B→V→D`→`note→suggest→verify→enrich`
- `src/notes/run-policy.ts:41` — 주석 `Pass D 기본값이 **0(끔)**인 이유` → `절 보강 기본값이 **0(끔)**인 이유`
- `src/app/terms.ts` — 실측 결과 `Pass` 표기 **0건**. 파일을 열어 확인만 하고 변경 없으면 손대지 않는다.
- `src/app/home/*` — 실측 결과 `Pass` 표기 **0건**. 확인만.
- 테스트 핀 갱신: `tests/ops/job-runs.test.ts`(라벨 문자열 단언 — 위 7개) · `tests/ops/status-data.test.ts` · `tests/home/author-refresh-button-render.test.tsx:68`(Step 12에서 이미 반영) — **바뀐 라벨에 맞춰서만** 고치고, 숫자·조건 단언은 손대지 않는다.

```bash
grep -rn "Pass A\|Pass B\|Pass D\|Pass V" src/app src/ops    # 기대: 0건("Pass D 프런트 Task N" 고유명은 src/app/{entity-sections-view,section-editor,format-time,concepts,tasks,api/entity-sections}에 남는다 — 아래로 확인)
grep -rn "Pass D 프런트" src/app src/classify                 # 기대: 7~8건(범위 밖 7 — 그대로 남아야 정상)
```

- [ ] **Step 14: tsc + 전량 테스트 → 커밋 C(CLI·문구)**

```bash
npx tsc --noEmit -p .                                  # 기대: 오류 0
npx vitest run tests --maxWorkers=4 2>&1 | tail -6     # 기대: N0과 동수 초록
```

```bash
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T7-3.txt <<'MSG'
refactor(notes): 단계 이름 정리 ③/④ — CLI --stage · 화면 문구(동작 변경 0)

CLI: --pass a|b|d|v|both → --stage note|suggest|enrich|verify|all(기본 all). 파서·도움말 머리주석·
     selectTargetsForMode/resolveRunBudget 비교식·note-run 내부 단계 리터럴(note|note_suggest|suggest).
     소스 전역의 `--pass ` 문자열 40여 줄(도크·테스트 핀·/status hint·저자 갱신 버튼 안내) 동반 갱신.
문구: "Pass A/B/D/V" → "정리 노트 / 연결 제안 / 절 보강 / 검증" — /status 카드 hint 5·내부 피드·
     논문 노트 뷰 주석·job_runs 실행 요약 라벨 7.
job_runs.summary의 jsonb 키(doneA·doneB·doneD·doneV·failedD…)는 **유지** — 과거 회차 요약이 그 키로
DB에 남아 있어 키를 바꾸면 이력 화면이 옛 회차를 못 읽는다. 라벨 문자열만 교체했고 테스트 핀도 그에 맞춤.
package.json·scripts/register-task.ps1은 Pass 표기 0건이라 무접촉. docs/ARCHITECTURE.md는 T10 소유(무접촉).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
MSG
git diff --name-only -- src scripts tests > .superpowers/sdd/2026-09-19-inbox-journey/files-T7-3.txt
cat    .superpowers/sdd/2026-09-19-inbox-journey/files-T7-3.txt
grep -cvE "^(src|scripts|tests)/[^ ]*\.(ts|tsx)$" .superpowers/sdd/2026-09-19-inbox-journey/files-T7-3.txt   # 기대: 0
test -s .superpowers/sdd/2026-09-19-inbox-journey/files-T7-3.txt && git add -A -- $(cat .superpowers/sdd/2026-09-19-inbox-journey/files-T7-3.txt)   # 목록이 비면 실행하지 않는다(무인자 git add -A는 전체 스테이징이라 금지)
git status --short   # 기대: .claude/·output/·.superpowers/만 ??
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T7-3.txt
```

- [ ] **Step 15: 트립와이어 테스트 신설 — `tests/notes/stage-names.test.ts`**

`src`·`scripts`·`tests`를 재귀로 읽어 구 이름이 0건임을 단언한다(자기 파일 제외). `process.cwd()`가 리포 루트인 것은 `tests/helpers/db.ts:9`가 이미 쓰는 관례다.

```ts
/**
 * 단계 이름 트립와이어(인박스 여정 사이클 T7 · 스펙 §9·§11) — note·suggest·enrich·verify로 정리한 이름이
 * 되돌아오지 않게 소스 전역을 훑는다. 정규식 한 줄이 "구 이름을 다시 쓰면 빨강"을 계약으로 만든다.
 *
 * 범위 밖(의식적):
 *   · passDVersion / pass_d_version — 컬럼 rename이 없어 TS 심볼을 유지한다(대소문자 구분이라 안 잡힌다).
 *   · V(verify) 심볼 emptyPassVTally·passVDoneLine·countVerifyTargets·runVerify — 폴더가 이미 verify/다.
 *   · job_runs.summary의 jsonb 키 doneA·doneB·doneD·doneV·failedD — 과거 회차 요약이 그 키로 DB에 남아 있다.
 *   · ModeTargets의 필드명 aTargets·bTargets·dTargets — 위 jsonb 키와 짝이다.
 *   · docs/ARCHITECTURE.md 본문의 "Pass X" 표기 — §5 배너의 구/신 대응표가 독해를 잇는다(T10 소유).
 *   · src/classify·src/verify의 서술형 주석 "Pass A/B/D" — 사용자 노출이 아니다(공백이 있어 안 잡힌다).
 * 자기 파일은 제외한다(여기엔 금지어가 본문으로 들어 있다).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOTS = ["src", "scripts", "tests"];
const EXTS = new Set([".ts", ".tsx", ".mts", ".mjs"]);
const SELF = path.join("tests", "notes", "stage-names.test.ts");

// 최종 확정 개명 표의 **구 이름 열 전량**을 한 정규식에 담는다(T8·T9가 구 이름으로 되돌아가면 여기서 빨강).
// `--stage`로 간 CLI 인자도 같은 줄에 — `--pass\b`는 단어 경계가 'pass' 끝에 걸린다(앞의 `-`에는
// \b를 걸 수 없다: `-`는 단어 문자가 아니라 `\b--pass`가 아예 매칭되지 않는다).
// 대소문자를 구분하므로 `passDVersion`(범위 밖 1)은 잡히지 않는다 — `passD…` 갈래를 StartLine/
// AllowedTools/DoneLine 셋으로만 좁혀 둔 것도 같은 이유다. V 심볼(`emptyPassVTally`·`passVDoneLine`)과
// jsonb 키(`doneA`·`doneB`·`doneD`)·`ModeTargets` 필드는 애초에 목록에 없다(유지 대상).
const FORBIDDEN =
  /\b(ingestPassA|ingestPassB|ingestPassD|parsePassAOutput|parsePassBOutput|parsePassDOutput|toPassDSection|buildPassAPrompt|buildPassBPrompt|buildPassDPrompt|selectPassATargets|selectPassBTargets|loadPassBInput|runPassA|runPassB|runPassD|emptyPassDTally|addPassDResult|addPassDFailure|passDStartLine|passDAllowedTools|passDDoneLine|PassAOutput|PassBOutput|PassBInput|PassDDeps|PassDTally|PassDOutput|PassDSectionProposal|PassDSectionOutput|PassDBenchmarkLink|IngestPassBResult|IngestPassDResult|PASS_A_VERSION|PASS_B_VERSION|PASS_D_[A-Z_]+|PASS_MODES|PassMode|parsePassMode|passBVersion)\b|--pass\b/g;

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (EXTS.has(path.extname(e.name))) out.push(p);
  }
  return out;
}

describe("단계 이름 정리 트립와이어", () => {
  it("src·scripts·tests에 구 단계 이름이 0건", () => {
    const root = process.cwd();
    const files = ROOTS.flatMap((r) => walk(path.join(root, r))).map((p) => path.relative(root, p));
    const hits: string[] = [];
    for (const rel of files) {
      if (rel === SELF) continue;
      const text = fs.readFileSync(path.join(root, rel), "utf8");
      text.split("\n").forEach((line, i) => {
        for (const m of line.matchAll(FORBIDDEN)) hits.push(`${rel}:${i + 1}: ${m[0]}`);
      });
    }
    expect(hits).toEqual([]);
  });

  // 파일 이동도 되돌아오지 않게(git mv 4 + 테스트 6)
  it("구 파일명이 되살아나지 않는다", () => {
    const gone = [
      "src/notes/ingest-pass-d.ts", "src/notes/run-pass-d.ts",
      "src/notes/pass-b-input.ts", "src/notes/pass-mode.ts",
      "tests/notes/ingest-pass-d.test.ts", "tests/notes/run-pass-d.test.ts",
      "tests/notes/pass-b-input.test.ts", "tests/notes/pass-mode.test.ts",
      "tests/notes/pass-d-parse.test.ts", "tests/notes/pass-b-parse.test.ts",
    ];
    expect(gone.filter((f) => fs.existsSync(path.join(process.cwd(), f)))).toEqual([]);
  });
});
```

```bash
npx vitest run tests/notes/stage-names.test.ts --maxWorkers=4    # 기대: 2 passed
```

빨강이면 **테스트를 느슨하게 하지 말고** 나온 파일:줄을 Step 4~13의 누락으로 보고 고친다.

- [ ] **Step 16: tsc + 전량 테스트 → 커밋 D(트립와이어)**

```bash
npx tsc --noEmit -p .                                  # 기대: 오류 0
npx vitest run tests --maxWorkers=4 2>&1 | tail -6     # 기대: N0 + 2 초록
```

```bash
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T7-4.txt <<'MSG'
test(notes): 단계 이름 정리 ④/④ — 트립와이어 tests/notes/stage-names.test.ts

src·scripts·tests를 재귀로 훑어 최종 확정 개명 표의 구 이름 전량이 0건임을 단언한다(자기 파일 제외):
ingestPass{A,B,D}·parsePass{A,B,D}Output·toPassDSection·buildPass{A,B,D}Prompt·selectPass{A,B}Targets·
loadPassBInput·runPass{A,B,D}·emptyPassDTally·addPassD{Result,Failure}·passD{StartLine,AllowedTools,DoneLine}·
Pass{A,B}Output·PassBInput·PassD{Deps,Tally,Output,SectionProposal,SectionOutput,BenchmarkLink}·
IngestPass{B,D}Result·PASS_{A,B}_VERSION·PASS_D_*·PASS_MODES·PassMode·parsePassMode·passBVersion·--pass.
구 파일명 10개 부활 방지 테스트도 함께.

범위 밖(도크에 근거 기록): passDVersion/pass_d_version(컬럼 rename 없음) · V 심볼(emptyPassVTally 등) ·
job_runs.summary jsonb 키(doneA·doneB·doneD·doneV·failedD) · ModeTargets 필드명 ·
공백이 있는 서술형 주석 "Pass A/B/D" · ARCHITECTURE.md 본문 표기(T10 소유).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
MSG
git add tests/notes/stage-names.test.ts
git status --short   # 기대: .claude/·output/·.superpowers/만 ??
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T7-4.txt
```

- [ ] **Step 17: 최종 검문(구 이름 0건 · 범위 밖 생존 · 동작 변경 0 확인)**

```bash
grep -rnE "\b(ingestPassA|ingestPassB|ingestPassD|parsePassAOutput|parsePassBOutput|parsePassDOutput|toPassDSection|buildPassAPrompt|buildPassBPrompt|buildPassDPrompt|selectPassATargets|selectPassBTargets|loadPassBInput|runPassA|runPassB|runPassD|emptyPassDTally|addPassDResult|addPassDFailure|passDStartLine|passDAllowedTools|passDDoneLine|PassAOutput|PassBOutput|PassBInput|PassDDeps|PassDTally|PassDOutput|PassDSectionProposal|PassDSectionOutput|PassDBenchmarkLink|IngestPassBResult|IngestPassDResult|PASS_A_VERSION|PASS_B_VERSION|PASS_D_[A-Z_]+|PASS_MODES|PassMode|parsePassMode|passBVersion)\b|--pass\b" src scripts tests | grep -v "tests/notes/stage-names.test.ts" | wc -l   # 기대: 0 — Step 15 FORBIDDEN과 같은 정규식
grep -rn "passDVersion" src scripts tests | wc -l                                                            # 기대: Step 0과 같은 수(81 근방) — 범위 밖 1이 살아 있어야 한다
grep -rn "emptyPassVTally\|passVDoneLine\|countVerifyTargets" src | wc -l                                    # 기대: 1 이상 — 범위 밖 3(V 심볼)이 살아 있어야 한다
git diff master --stat -- drizzle docs/ARCHITECTURE.md package.json scripts/register-task.ps1                # 기대: 빈 출력(무접촉 4자리)
git diff master -- src/notes/prompts.ts | grep -E "^[-+].*(\"h1-4\"|\"h1-7\"|\"d1-1\")" | sort | uniq -c    # 기대: 같은 값이 -/+ 짝으로만(값 변경 0 — 줄 자체가 안 바뀌면 빈 출력). "h1-7"은 T6이 올려 둔 값
git log --oneline -4                                                                                         # 기대: 이 태스크의 커밋 4개
git log -4 --format=%B | grep -c "Co-Authored-By: Claude Fable 5.1"                                          # 기대: 4
git log -4 --name-only --format= | grep -c "^\.superpowers/"                                                 # 기대: 0(커밋 메시지·파일 목록은 커밋에 들어가지 않는다)
```

**보고 항목(코디네이터에게):** ① 치환 총 건수(H0 → 0) ② 테스트 수 변화(N0 → N0+2) ③ 범위 밖으로 남긴 4종(`passDVersion` 81건 · V 심볼 · job_runs jsonb 키 · "Pass D 프런트" 고유명)과 근거 ④ **최종 확정 개명 표와 실제 소스의 차이 0건 확인**(차이가 있으면 표가 아니라 소스를 고친다 — 표가 정본이고 T8·T9가 이미 이 이름으로 쓰여 있다) ⑤ T10이 ARCHITECTURE §5 배너에 넣을 **구/신 대응표** 초안: `Pass A → note(정리 노트)` · `Pass B → suggest(연결 제안)` · `Pass D → enrich(절 보강)` · `Pass V → verify(검증)` · `--pass a|b|d|v|both → --stage note|suggest|enrich|verify|all` · `pass_b_version → suggest_version`(컬럼, 0048) · `pass_d_version`은 **미개명**(컬럼 유지) ⑥ T10 배너의 트립와이어 나열은 Step 15 `FORBIDDEN` 정규식과 같은 어휘로 적어야 한다(구 이름 전량 + `--pass`, `passDVersion` 제외).


---

### Task 8: 한도 감지 · blocked ≠ failed · 정책 일시정지 · /status [재개] (한도·L)

스펙 §8 전부(8.1 감지 · 8.2 폴백과의 관계 · 8.3 일시정지 · 8.4 재개 · 8.5 그 밖은 failed) + §3.2의 정책 3컬럼·`job_runs.status` 소비 + §7.10 "지금 실행" 문구. 사이드 프로젝트(RealtimeEventWorld)에서 가져온 패턴 D13①의 구현 자리다 — `asr/judge.py:246-286`의 `_limit_of`(봉투 `api_error_status` 우선 → 없으면 본문 키워드 → `usage limit reached|<epoch>`만 시각으로 읽고 나머지는 `None`)와 `asr/llm.py:256-267`(claude는 `-p --output-format json`으로 봉투를 받아 `returncode != 0 ∨ is_error`면 `api_error_status`를 실어 예외)의 TypeScript 대응이다.

이 태스크가 만드는 것은 **"한 번의 LLM 호출이 한도로 죽었다"를 러너까지 올려 보내는 통로 하나**다: 원시 출력 → `classifyProviderFailure` → `LimitError` → 폴백 규칙 통과 → 러너가 `pausePolicy` + `BlockedSignal` → `job_runs.status='blocked'` → /status 카드 + [재개] → `resumePolicy` + `NOTIFY resume`. 데몬 루프(LISTEN·백로그·30초 안전망)는 **Task 9**이고 여기서는 **현재의 1회 실행 경로(`main()` — T9가 `--once`로 남길 바로 그 경로)**만 고친다.

> **제약(공통 브리프 요약):** `claude -p`·codex 실행 금지(실측은 코디네이터) · 실DB 쓰기 금지·마이그레이션 적용 금지(0048은 T1 소유) · dev 서버 재시작 금지 · 실 네트워크 금지 · `.claude/`·`storage/`·`output/`·`.superpowers/` 커밋 금지 · `git add`는 **경로 열거**(디렉터리 통째 금지) · 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`(`git commit -F`, BOM 금지) · ARCHITECTURE.md 무접촉(T10 소유 — 실측은 커밋 메시지 본문에) · 전량 vitest는 `--maxWorkers=4` · 기존 테스트 핀이 깨지면 **의도된 변경만** 갱신하고 이유를 커밋 메시지에.
>
> **완료 조건:** `npx tsc --noEmit -p .` 0 오류 · `npx vitest run --maxWorkers=4` 전량 초록 · 커밋 4개(A 순수 커널 / B 공급자 배선 / C 정책·NOTIFY / D 러너·API·화면) · 자리표시자 잔여 0.

**Files:**
- Create: `src/notes/llm-limit.ts` · `src/notes/notify.ts` · `tests/notes/llm-limit.test.ts` · `tests/home/note-policy-paused-render.test.tsx`
- Modify: `src/notes/claude-args.ts`(`--output-format json` + `unwrapClaudeJson`) · `src/notes/llm-provider.ts`(`ProviderCommand.provider` 한 칸) · `src/notes/llm-fallback.ts`(둘 다 한도면 보조 예외를 올린다) · `src/notes/policy-store.ts`(`PolicyPause`·`pausePolicy`·`resumePolicy`) · `src/notes/policy-client.ts`(`resumeRun`·`PolicyPauseJson`) · `src/ops/job-runs.ts`(`BlockedSignal`·`BlockedRunSummary`·recordRun catch **3갈래**(BlockedSignal → LimitError → 일반 failed)·summarizeRun 한 조각) · `src/app/api/notes/policy/logic.ts`(`isResumeRequest` + resume 혼입 거절) · `src/app/api/notes/policy/route.ts`(resume 분기) · `src/app/status/note-policy.tsx`(`PausedNotice`·`pausedStamp`·`RUN_NOW_HINT`·재개 핸들러·"즉시" 문구) · `scripts/note-run.ts`(한도 판정 배선·시작 시 paused 종료·blocked 종결 — **`CLAUDE_CALL_TIMEOUT_MS`를 `@/notes/note-run-guard`에서 가져오는 기존 import 줄은 무접촉**)
- Test(수정): `tests/notes/claude-args.test.ts`(바이트 핀 갱신 — **의도된 변경**) · `tests/notes/llm-fallback.test.ts`(추가) · `tests/notes/policy-store.test.ts`(추가) · `tests/notes/policy-client.test.ts`(추가) · `tests/api/notes-policy-validate.test.ts`(추가) · `tests/ops/job-runs.test.ts`(추가) · `tests/home/note-policy-options.test.ts`(추가)

**Interfaces:**
- Consumes (T1): `src/db/schema.ts`의 `noteRunPolicy.pausedReason`·`pausedAt`·`resetAt` · `jobRuns.status`(`JOB_RUN_STATUSES = ["ok","failed","blocked","aborted"]`, default `"ok"`) · `NOTE_RUNNER_CHANNEL = "note_runner"` · `recordRun`이 이미 status를 동기(성공 `"ok"` / throw `"failed"`)한다는 사실.
- Consumes (T7, 신 이름): `scripts/note-run.ts`의 CLI가 `--stage`인 상태. 이 태스크는 단계 이름을 **건드리지 않는다** — 손대는 자리가 전부 §9 대응표 밖(`execCommand`·`callProvider`·`main()` 1·6·7단계·`recordRun` 래핑)이라 T7 결과와 충돌하지 않는다(Step 0에서 실측). 러너 안에서 이름이 닿는 자리는 Step 16 (5a)의 `emptyEnrichTally`(구 `emptyPassDTally`) 한 곳뿐이고, 같은 문장의 `emptyPassVTally`는 T7 범위 밖(V 심볼 유지)이라 **구 이름 그대로**다.
- Consumes (무접촉 확인): `scripts/note-run.ts`의 `import { CLAUDE_CALL_TIMEOUT_MS, … } from "@/notes/note-run-guard";` 줄은 이 태스크가 **읽지도 고치지도 않는다**. 선언을 `src/notes/llm-provider.ts`로 옮기고 `note-run-guard.ts`를 폐지하는 것은 T9(Step 9a·9d)다 — T8은 같은 파일의 `ProviderCommand` 타입에만 한 칸(`provider`)을 더하므로 두 변경이 겹치지 않는다(코디네이터 판정: 충돌 없음).
- Produces (HEADER 계약 표 그대로):
  - `src/notes/llm-limit.ts`: `class LimitError extends Error { provider: LlmProvider; resetAt: Date | null }` · `LIMIT_KEYWORDS` · `extractResetEpoch(text): Date | null` · `classifyProviderFailure(input): { kind: "limit"; resetAt: Date | null } | { kind: "other" }` · **(T8 추가 수출)** `decideAfterFailure(e): "blocked" | "failed"` · `asLimitError(e): LimitError | null` · `execErrorParts(e)` · `readProviderOutput(provider, stdout): string` · `limitFromExecError(provider, e): LimitError | null`.
  - `src/notes/claude-args.ts`: `unwrapClaudeJson(stdout): { text: string; isError: boolean; apiErrorStatus: number | null }`.
  - `src/notes/notify.ts`: `notifyNoteRunner(db, payload: string): Promise<void>` — **T9가 `paper_ready:<id>`·`run_now`의 생산자로 쓴다.**
  - `src/notes/policy-store.ts`: `type PolicyPause` · `pausePolicy(db, reason, resetAt)` · `resumePolicy(db)`.
  - `src/ops/job-runs.ts`: `class BlockedSignal extends Error { summary: Record<string, unknown> }` · `type BlockedRunSummary` · **`recordRun`의 catch 최종 3갈래**(`BlockedSignal` → 신호 summary 보존 / `LimitError` → `{error}` summary / 그 밖 → `failed`. 앞 둘은 `status: "blocked"`). **T9는 이 형태를 덮지 않고 테스트만 더한다**(Step 15 ③).
  - `src/app/api/notes/policy/logic.ts`: `isResumeRequest(body): body is { resume: true }`.
  - `src/app/status/note-policy.tsx`: `RUN_NOW_HINT`(= "지금 실행" 안내 **문구 한 원천** — 버튼 `title`·누른 뒤 메시지·말미 안내문이 전부 이 상수를 읽는다) · `PausedNotice` · `pausedStamp`. **T9가 §7.10 문구를 더 손볼 때는 이 상수의 값만 고친다** — `title`이나 안내문에 리터럴을 되돌리면 `tests/home/note-policy-options.test.ts`의 핀이 상수만 보고 통과해 회귀를 못 잡는다.
- **계약 밖 판단 3건(코디네이터 확인용 — 절 본문이 아니라 여기 모아 둔다):**
  1. `classifyProviderFailure`는 **이미 실패로 판정된** 회차의 사유만 가른다. 성공 응답 본문에 "rate limit"이 들어 있어도 부르지 않는다(게이트: 예외 발생 ∨ `exitCode ≠ 0` ∨ 봉투 `is_error` ∨ `api_error_status != null`). 게이트를 호출자에 두는 이유는 스펙 §8.5("그 밖의 실패는 failed") — 멀쩡한 노트 한 편이 러너 전체를 멈추는 오탐이 가장 비싼 실패다.
  2. 주 공급자가 한도이고 보조가 **다른 사유**로 실패해도 `LimitError`가 위로 올라간다(= 일시정지). 스펙 §8.2 문언은 "보조도 limit"이지만, 주가 한도인데 보조가 못 답했으면 이 회차에 시도할 수단이 없다 — 규칙을 "**`LimitError`가 러너까지 올라오면 일시정지**" 한 줄로 두는 편이 두 갈래로 적는 것보다 안 갈라진다.
  3. **V 큐(`runVerify`)·D 큐 중 V는 이번 범위 밖.** `runVerify`는 "던지지 않는 계약"이라 그 안에서 난 `LimitError`를 삼킨다 — 한도가 V 회차에서 나면 blocked가 아니라 `failedV`로 남는다. D 큐는 `scripts/note-run.ts` 안의 루프라 여기서 같이 막는다(Step 16). V 큐 관통은 **이월**(T9 데몬 절에서 `runVerify` 계약과 함께 판단).

---

- [ ] **Step 0: 기준선 실측(브랜치·tsc·스위트·T7 뒤 앵커 확인)**

```bash
git branch --show-current                      # 기대: 이 사이클 작업 브랜치(master면 중단·보고)
git status --short                             # 타 세션 미커밋 파일을 눈으로 확인 — 아래 어느 단계에서도 건드리지 않는다
npx tsc --noEmit -p .                          # 기대: 오류 0
npx vitest run --maxWorkers=4 2>&1 | tail -6   # 기대치 N0을 기록(이 태스크는 신규 테스트만 더한다)
# T1 산출 확인 — 없으면 중단·보고(이 태스크의 전제다)
grep -n "pausedReason\|pausedAt\|resetAt\|NOTE_RUNNER_CHANNEL\|JOB_RUN_STATUSES" src/db/schema.ts
grep -n "status" src/ops/job-runs.ts | head    # recordRun이 이미 'ok'/'failed'를 쓰는지
# T8이 손댈 앵커가 T7 뒤에도 그대로인지(하나라도 0건이면 중단·보고)
grep -n "function execCommand\|function callProvider\|function primaryFailureReason" scripts/note-run.ts
grep -n "const policy = await loadOrInitPolicy(db);" scripts/note-run.ts
grep -n "satisfies NoteRunSummary" scripts/note-run.ts
grep -n "failed++;" scripts/note-run.ts
```

---

- [ ] **Step 1: 실패 테스트 — 한도 판정 커널(순수)** `tests/notes/llm-limit.test.ts` 신설.

```ts
/**
 * 한도 감지 커널(인박스 여정 스펙 §8.1) — 순수 모듈. `claude -p`·codex를 실제로 부르지 않는다
 * (구독 소모 금지 — claude-args.test.ts와 같은 층: 러너의 판단 조각만 src로 빼서 여기서 본다).
 *
 * 원본 패턴은 사이드 프로젝트의 `asr/judge.py:246-286` `_limit_of` — 봉투의 상태값이 가장 확실하고,
 * 없으면 본문 키워드를 보되 **보수적으로** 판정한다. 아닌 것을 한도라 부르면 "기다리면 된다"는
 * 거짓 안내가 되어 진짜 고장을 덮는다(그리고 러너가 멀쩡한 백로그를 통째로 세운다).
 *
 * 잡는 계약 다섯:
 *   ① 키워드표 6개가 각각 잡힌다 — stdout·stderr 어느 쪽이든, 대소문자 무시.
 *   ② api_error_status 429는 본문이 조용해도 한도. 429가 아닌 상태(401·500)는 한도가 아니다.
 *   ③ reset 시각은 `usage limit reached|<epoch>` 꼴에서만 나온다 — 못 읽으면 null(지어내지 않는다, D10).
 *   ④ 그 밖은 "other" = 기존 failed 경로 그대로(§8.5).
 *   ⑤ blocked/failed 갈림(decideAfterFailure)과 그 좁히기 형태(asLimitError)가 **같은 판정**이다.
 */
import { describe, it, expect } from "vitest";
import {
  LimitError, LIMIT_KEYWORDS, classifyProviderFailure, extractResetEpoch, decideAfterFailure, asLimitError,
} from "@/notes/llm-limit";

const base: { stdout: string; stderr: string; exitCode: number | null } = { stdout: "", stderr: "", exitCode: 1 };

describe("llm-limit/LIMIT_KEYWORDS", () => {
  it("실측 어휘표 그대로(값·순서) — 표를 고치면 여기가 먼저 빨개진다", () => {
    expect([...LIMIT_KEYWORDS]).toEqual([
      "usage limit", "weekly limit", "5-hour", "too many requests", "rate limit", "한도",
    ]);
  });
});

describe("llm-limit/classifyProviderFailure", () => {
  it.each([...LIMIT_KEYWORDS])("키워드 '%s'가 stdout에 있으면 한도(claude 경로)", (kw) => {
    expect(classifyProviderFailure({ ...base, stdout: `모델이 답하길: ${kw} 입니다` }).kind).toBe("limit");
  });

  it.each([...LIMIT_KEYWORDS])("키워드 '%s'가 stderr에 있어도 한도(codex 경로 — 사유가 stderr로 온다)", (kw) => {
    expect(classifyProviderFailure({ ...base, stderr: `Error: ${kw}` }).kind).toBe("limit");
  });

  it("대소문자를 무시한다 — CLI 표기가 회차마다 다르다", () => {
    expect(classifyProviderFailure({ ...base, stdout: "Claude AI USAGE LIMIT reached" }).kind).toBe("limit");
    expect(classifyProviderFailure({ ...base, stderr: "Too Many Requests" }).kind).toBe("limit");
  });

  it("api_error_status 429는 본문이 조용해도 한도(봉투가 가장 확실한 신호)", () => {
    expect(classifyProviderFailure({ ...base, apiErrorStatus: 429 })).toEqual({ kind: "limit", resetAt: null });
  });

  it("429가 아닌 상태(401·500)는 한도가 아니다 — 고장을 한도로 부르면 러너가 거짓 이유로 선다", () => {
    expect(classifyProviderFailure({ ...base, apiErrorStatus: 500, isError: true })).toEqual({ kind: "other" });
    expect(classifyProviderFailure({ ...base, apiErrorStatus: 401, isError: true })).toEqual({ kind: "other" });
  });

  it("한도면 reset 시각을 함께 준다(epoch 초 표기)", () => {
    expect(classifyProviderFailure({ ...base, stdout: "Claude AI usage limit reached|1788310000" }))
      .toEqual({ kind: "limit", resetAt: new Date(1788310000 * 1000) });
  });

  it("한도지만 시각을 못 읽으면 resetAt은 null — 모르는 것을 지어내지 않는다(D10)", () => {
    expect(classifyProviderFailure({ ...base, stdout: "You've hit your weekly limit · resets 9am (Asia/Seoul)" }))
      .toEqual({ kind: "limit", resetAt: null });
  });

  it("그 밖의 실패는 other — 사유 판정이 기존 failed 경로를 삼키지 않는다(§8.5)", () => {
    expect(classifyProviderFailure({ ...base, stderr: "ENOENT: claude.cmd not found" })).toEqual({ kind: "other" });
    expect(classifyProviderFailure({ ...base, stdout: "", stderr: "", exitCode: null })).toEqual({ kind: "other" });
  });
});

describe("llm-limit/extractResetEpoch", () => {
  it("초 epoch(10자리)를 Date로", () => {
    expect(extractResetEpoch("Claude AI usage limit reached|1788310000")).toEqual(new Date(1788310000 * 1000));
  });

  it("밀리초 epoch(13자리)도 같은 시각 — 두 표기가 섞여 나온다(judge.py _limit_of와 같은 분기)", () => {
    expect(extractResetEpoch("usage limit reached|1788310000000")).toEqual(new Date(1788310000 * 1000));
  });

  it("대소문자 무시", () => {
    expect(extractResetEpoch("USAGE LIMIT REACHED|1788310000")).toEqual(new Date(1788310000 * 1000));
  });

  it("꼴이 아니면 null — 시각을 지어내지 않는다", () => {
    expect(extractResetEpoch("weekly limit · resets 9am")).toBeNull();
    expect(extractResetEpoch("usage limit reached|abc")).toBeNull();
    expect(extractResetEpoch("usage limit reached|123")).toBeNull(); // 9자리 미만은 epoch가 아니다
    expect(extractResetEpoch("")).toBeNull();
  });
});

describe("llm-limit/LimitError · decideAfterFailure · asLimitError", () => {
  it("LimitError는 provider·resetAt을 들고 다닌다(일시정지 사유·재설정 표시의 원천)", () => {
    const e = new LimitError("codex", new Date("2026-09-20T00:00:00Z"), "too many requests");
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe("LimitError");
    expect(e.provider).toBe("codex");
    expect(e.resetAt).toEqual(new Date("2026-09-20T00:00:00Z"));
    expect(e.message).toBe("too many requests");
  });

  it("decideAfterFailure — LimitError만 blocked, 그 밖은 전부 failed(§8.3·§8.5)", () => {
    expect(decideAfterFailure(new LimitError("claude", null, "usage limit"))).toBe("blocked");
    expect(decideAfterFailure(new Error("boom"))).toBe("failed");
    expect(decideAfterFailure("문자열 throw")).toBe("failed");
    expect(decideAfterFailure(null)).toBe("failed");
  });

  it("asLimitError는 같은 판정의 좁히기 형태 — 둘이 갈라지지 않는다(러너는 provider가 필요해 이쪽을 쓴다)", () => {
    const limit = new LimitError("claude", null, "usage limit");
    expect(asLimitError(limit)).toBe(limit);
    expect(asLimitError(new Error("boom"))).toBeNull();
    for (const e of [limit, new Error("boom"), "x", null, undefined]) {
      expect(decideAfterFailure(e)).toBe(asLimitError(e) ? "blocked" : "failed");
    }
  });
});
```

```bash
npx vitest run tests/notes/llm-limit.test.ts --maxWorkers=4
# 기대: 실패 — "Failed to resolve import \"@/notes/llm-limit\"" (모듈 없음)
```

---

- [ ] **Step 2: 구현 — `src/notes/llm-limit.ts`(1차: 판정 커널)**

```ts
/**
 * 한도 감지 커널(인박스 여정 스펙 §8.1 · D10 · D13①) — DB·프로세스·네트워크를 모르는 순수 모듈.
 *
 * 왜 따로 사는가. "이 실패가 한도인가"는 **러너·공급자 모듈·폴백 규칙 셋이 같이 물어야 하는 질문**
 * 인데, 러너(scripts/)는 테스트가 못 닿고 공급자 모듈은 명령 조립이 일이다. 판정을 여기 한 벌만 두면
 * 세 자리가 같은 답을 쓰고, 어휘표를 고칠 때 한 군데만 고친다.
 *
 * ⚠ **이 함수들은 "이미 실패로 판정된" 회차의 사유만 가른다.** 성공 응답 본문에 "rate limit"이
 * 들어 있다고 한도로 읽으면 멀쩡한 논문 한 편이 백로그 전체를 세운다 — 게이트는 호출자의 몫이다
 * (예외 발생 ∨ exitCode ≠ 0 ∨ claude 봉투의 is_error ∨ api_error_status 존재). readProviderOutput·
 * limitFromExecError가 그 게이트를 이미 걸고 이 함수를 부른다.
 *
 * 원본: RealtimeEventWorld `asr/judge.py:246-286` `_limit_of` — 봉투 상태값 우선, 없으면 본문 키워드,
 * 시각은 `usage limit reached|<epoch>` 꼴에서만. **보수적 판정**이 그쪽의 규율이고 여기도 같다.
 */
import type { LlmProvider } from "@/db/schema";
import { unwrapClaudeJson } from "./claude-args";

/** 한도 사유로 읽을 본문 어휘(실측 표기 — claude·codex 양쪽). 소문자 비교라 표기 흔들림에 견딘다.
 *  "한도"는 한국어 CLI·프록시 응답 대비(사이드 프로젝트 _LIMIT_WORDS와 같은 이유). */
export const LIMIT_KEYWORDS = [
  "usage limit", "weekly limit", "5-hour", "too many requests", "rate limit", "한도",
] as const;

/** 한도로 죽은 호출. **일반 실패(Error)와 타입으로 갈라 두는 것**이 이 모듈의 핵심이다 —
 *  러너는 `instanceof`로만 blocked/failed를 나누고, 문자열을 다시 읽지 않는다(사유 판정 한 원천). */
export class LimitError extends Error {
  constructor(
    readonly provider: LlmProvider,
    readonly resetAt: Date | null,
    message: string,
  ) {
    super(message);
    this.name = "LimitError";
  }
}

/** `usage limit reached|<epoch>` 꼴에서만 재설정 시각을 읽는다. 9~13자리 숫자만 받고, 10자리 초과는
 *  밀리초로 본다(두 표기가 섞여 나온다 — judge.py의 10_000_000_000 분기와 같은 기준).
 *  못 읽으면 null — "resets 9am (Asia/Seoul)" 같은 사람 말은 **지어내지 않고 미상으로 둔다**(D10). */
export function extractResetEpoch(text: string): Date | null {
  const m = /usage limit reached\|(\d{9,13})/i.exec(text);
  if (!m) return null;
  const v = Number(m[1]);
  if (!Number.isFinite(v) || v <= 0) return null;
  return new Date(v > 10_000_000_000 ? v : v * 1000);
}

export type ProviderFailure = { kind: "limit"; resetAt: Date | null } | { kind: "other" };

/**
 * 실패 한 건의 사유를 가른다. 429가 가장 확실하고, 없으면 stdout+stderr를 소문자로 합쳐 어휘표를 본다.
 * `exitCode`는 판정에 쓰지 않는다 — **"실패인가"는 호출자가 이미 정했고 여기는 "왜"만 답한다**
 * (기록·디버깅용으로 계약에 남긴다). 429 이외의 상태(401 인증 만료·500 서버 오류)는 한도가 아니다.
 */
export function classifyProviderFailure(input: {
  stdout: string; stderr: string; exitCode: number | null;
  apiErrorStatus?: number | null; isError?: boolean;
}): ProviderFailure {
  const body = `${input.stdout}\n${input.stderr}`;
  const low = body.toLowerCase();
  const hit = input.apiErrorStatus === 429 || LIMIT_KEYWORDS.some((k) => low.includes(k));
  if (!hit) return { kind: "other" };
  return { kind: "limit", resetAt: extractResetEpoch(body) };
}

/** 던져진 값이 한도인가 — 맞으면 그 LimitError를 그대로 돌려준다(러너가 provider·resetAt을 쓴다). */
export function asLimitError(e: unknown): LimitError | null {
  return e instanceof LimitError ? e : null;
}

/**
 * 실패 하나를 만난 러너가 회차를 어떻게 닫을지(§8.3·§8.5). 한도면 `blocked` — 정책을 일시정지하고
 * **남은 대상을 시도하지 않는다**. 그 밖은 지금처럼 `failed` — 대상 단위 격리, 다음으로 넘어간다.
 * `asLimitError`와 같은 판정의 두 표현이다(좁히기가 필요한 자리는 그쪽을 쓴다).
 */
export function decideAfterFailure(e: unknown): "blocked" | "failed" {
  return asLimitError(e) ? "blocked" : "failed";
}
```

> `import { unwrapClaudeJson }`는 Step 7에서 쓴다. 1차 구현에서 아직 안 쓰면 tsc가 "선언했으나 사용 안 함"을 내지 않으므로(noUnusedLocals 미설정) 그대로 둬도 되지만, **Step 2에서는 이 import 줄을 넣지 않는다** — Step 7에서 함께 넣는다.

```bash
npx vitest run tests/notes/llm-limit.test.ts --maxWorkers=4   # 기대: 전부 초록
npx tsc --noEmit -p .                                          # 기대: 오류 0
```

---

- [ ] **Step 3: 커밋 A — 한도 판정 커널**

```bash
mkdir -p .superpowers/sdd/2026-09-19-inbox-journey
git add src/notes/llm-limit.ts tests/notes/llm-limit.test.ts
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T8-1.txt <<'EOF'
feat(notes): 한도 판정 커널 — LimitError·키워드표·reset epoch 추출(순수)

인박스 여정 스펙 §8.1. 한 번의 LLM 호출이 "한도로 죽었나"를 러너·공급자·폴백 셋이
같은 답으로 읽도록 판정을 한 모듈에 모은다. 429 우선, 없으면 stdout+stderr 어휘표 6개,
재설정 시각은 `usage limit reached|<epoch>` 꼴에서만(못 읽으면 null — 지어내지 않는다, D10).

판정은 **이미 실패로 판정된 회차의 사유만** 가른다 — 성공 본문에 "rate limit"이 있다고
한도로 읽으면 멀쩡한 논문 한 편이 백로그 전체를 세운다. 게이트는 호출자(Step 7) 몫.

원본 패턴: RealtimeEventWorld asr/judge.py _limit_of(보수적 판정·epoch 두 표기).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T8-1.txt
```

> 커밋 메시지 파일은 이 사이클 네 개 모두 `.superpowers/sdd/2026-09-19-inbox-journey/cm-T8-<n>.txt`(A=1·B=2·C=3·D=4)에 둔다. `.superpowers/`는 커밋 금지 경로라 **`git add`에 넣지 않는다**(위 `git add`는 소스·테스트만 열거한다 — 스테이지에 섞였는지는 Step 21의 `git status --short`에서 다시 본다). heredoc은 `<<'EOF'`(따옴표)라 본문의 `$`·백틱이 셸에 먹히지 않는다. BOM 금지.

---

- [ ] **Step 4: 실패 테스트 — `--output-format json` 핀 갱신 + `unwrapClaudeJson`** `tests/notes/claude-args.test.ts` 수정.

기존 6개 `toEqual(["-p", …])` 단언을 전부 `["-p", "--output-format", "json", …]`로 갱신한다(**의도된 바이트 변경** — 커밋 메시지에 이유를 적는다). 파일 머리 주석을 아래로 바꾸고, 말미에 `unwrapClaudeJson` describe를 더한다.

머리 주석(치환):

```ts
// 노트 러너가 `claude -p`에 넘길 인자 조립(순수 함수). 실제 CLI를 부르면 구독을 소모하므로
// 배열 조립만 단위 테스트한다 — 러너의 판단 로직을 src로 빼는 같은 규율(llm-limit.ts와 같은 층).
// (전에 이 자리가 예로 들던 note-run-guard.ts는 T9가 폐지한다 — 사라질 파일을 근거로 적지 않는다.)
//
// ⚠ 2026-09-19(인박스 여정 §8.1): `--output-format json`이 **모든 claude 호출에** 붙었다.
// 바이트 핀이 통째로 바뀐 것은 의도된 변경이다 — 봉투 `{ is_error, api_error_status, result }`를
// 읽어야 한도를 일반 실패와 가를 수 있고(그 전엔 429가 그냥 "Command failed"였다), 봉투를 푸는
// 것은 unwrapClaudeJson의 몫이다. 이 옵션은 조건부가 아니다: 조건부면 어떤 회차는 봉투가 오고
// 어떤 회차는 안 와서 파서가 두 형식을 늘 견뎌야 한다.
```

갱신할 단언(6줄):

```ts
    expect(buildClaudeArgs(null, null)).toEqual(["-p", "--output-format", "json"]);
    expect(buildClaudeArgs("sonnet", null)).toEqual(["-p", "--output-format", "json", "--model", "sonnet"]);
    expect(buildClaudeArgs(null, "high")).toEqual(["-p", "--output-format", "json", "--effort", "high"]);
    expect(buildClaudeArgs("opus", "max")).toEqual(["-p", "--output-format", "json", "--model", "opus", "--effort", "max"]);
    expect(buildClaudeArgs("", "")).toEqual(["-p", "--output-format", "json"]);
    // (`-p는 항상 첫 인자` 케이스는 [0] 단언이라 그대로 둔다)
```

allowedTools describe의 3줄:

```ts
      expect(buildClaudeArgs("opus", "high", { allowedTools: ["WebSearch"] }))
        .toEqual(["-p", "--output-format", "json", "--model", "opus", "--effort", "high", "--allowedTools", "WebSearch"]);
      ...
      expect(buildClaudeArgs(null, null, { allowedTools: ["WebSearch", "WebFetch"] }))
        .toEqual(["-p", "--output-format", "json", "--allowedTools", "WebSearch,WebFetch"]);
      ...
      expect(buildClaudeArgs("sonnet", "low", {})).toEqual(["-p", "--output-format", "json", "--model", "sonnet", "--effort", "low"]);
      expect(buildClaudeArgs(null, null, { allowedTools: [] })).toEqual(["-p", "--output-format", "json"]);
```

파일 말미(마지막 `});` 앞)에 추가:

```ts
/**
 * claude 봉투 풀기(§8.1). `--output-format json`을 붙인 대가로 **모든 응답이 한 겹 싸여 온다** —
 * 그 겹을 여기서 벗겨 기존 파서(parseNoteOutput·parseSuggestOutput 등)에 옛날과 같은 텍스트를 준다.
 * 파싱 실패 시 raw를 그대로 돌려주는 것이 계약의 절반이다: 구 형식(봉투 없음)으로 돌아온 응답과
 * codex 응답이 같은 함수를 지나가도 안전해야 한다(옵션이 안 먹는 CLI 버전·수동 실행 산출물).
 */
describe("unwrapClaudeJson", () => {
  it("봉투를 풀어 result·is_error·api_error_status를 준다", () => {
    const raw = JSON.stringify({ type: "result", is_error: false, result: "## 노트\n본문", session_id: "s" });
    expect(unwrapClaudeJson(raw)).toEqual({ text: "## 노트\n본문", isError: false, apiErrorStatus: null });
  });

  it("is_error·api_error_status를 그대로 싣는다(한도 판정의 재료)", () => {
    const raw = JSON.stringify({ is_error: true, api_error_status: 429, result: "Claude AI usage limit reached|1788310000" });
    expect(unwrapClaudeJson(raw)).toEqual({
      text: "Claude AI usage limit reached|1788310000", isError: true, apiErrorStatus: 429,
    });
  });

  it("api_error_status가 문자열로 와도 숫자로 읽는다(봉투 표기가 버전마다 흔들린다)", () => {
    expect(unwrapClaudeJson(JSON.stringify({ is_error: true, api_error_status: "429" })).apiErrorStatus).toBe(429);
  });

  it("result가 없으면 빈 문자열 — 봉투는 왔는데 본문이 없는 회차(파서의 빈손 착지로 간다)", () => {
    expect(unwrapClaudeJson(JSON.stringify({ is_error: false }))).toEqual({ text: "", isError: false, apiErrorStatus: null });
  });

  it("🔴 JSON이 아니면 raw 그대로(구 형식 호환) — 옵션이 안 먹는 CLI·codex 응답이 같은 함수를 지난다", () => {
    expect(unwrapClaudeJson("## 노트\n본문")).toEqual({ text: "## 노트\n본문", isError: false, apiErrorStatus: null });
    expect(unwrapClaudeJson("")).toEqual({ text: "", isError: false, apiErrorStatus: null });
  });

  it("JSON이지만 객체가 아니면(배열·숫자·문자열) raw 그대로 — 봉투로 착각해 본문을 지우지 않는다", () => {
    expect(unwrapClaudeJson("[1,2]")).toEqual({ text: "[1,2]", isError: false, apiErrorStatus: null });
    expect(unwrapClaudeJson('"그냥 문자열"')).toEqual({ text: '"그냥 문자열"', isError: false, apiErrorStatus: null });
  });
});
```

import 줄도 갱신: `import { buildClaudeArgs, unwrapClaudeJson } from "@/notes/claude-args";`

```bash
npx vitest run tests/notes/claude-args.test.ts --maxWorkers=4
# 기대: 실패 — unwrapClaudeJson 미존재(import 오류) + --output-format 단언 불일치
```

---

- [ ] **Step 5: 구현 — `src/notes/claude-args.ts`**

`buildClaudeArgs` 본문 첫 줄 치환:

```ts
  // `--output-format json`은 **조건부가 아니다**(§8.1): 붙였다 뗐다 하면 어떤 회차는 봉투가 오고
  // 어떤 회차는 안 와서 파서가 두 형식을 영원히 견뎌야 한다. 봉투를 늘 받고 unwrapClaudeJson이
  // 한 겹 벗긴다 — 그 대가로 `is_error`·`api_error_status`를 읽을 수 있고, 한도(429)가 "Command
  // failed: claude.cmd -p" 한 줄로 뭉개지지 않는다(08-06 실패 18건이 정확히 그 상태였다).
  const args = ["-p", "--output-format", "json"];
```

파일 말미에 추가:

```ts
/** claude 봉투 한 겹. `--output-format json`의 뒷면이라 조립 옆에 둔다(한쪽만 바꾸면 곧바로 어긋난다). */
export type ClaudeEnvelope = { text: string; isError: boolean; apiErrorStatus: number | null };

/**
 * `claude -p --output-format json`의 응답에서 본문·오류 신호를 뽑는다.
 *
 * **파싱 실패는 오류가 아니다** — raw를 `text`로 그대로 돌려준다. 이 함수를 지나가는 텍스트에는
 * 봉투 없는 것들이 섞여 있다(옵션을 모르는 CLI 버전·수동으로 만든 산출물·codex 응답이 같은
 * 배선을 탈 때). 봉투로 착각해 본문을 지우면 멀쩡한 회차가 빈손이 된다.
 * `api_error_status`를 숫자로 정규화하는 것도 같은 방어다(버전에 따라 문자열로 온다 —
 * 사이드 프로젝트 judge.py도 `st == 429 or str(st) == "429"` 둘 다 본다).
 */
export function unwrapClaudeJson(stdout: string): ClaudeEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return { text: stdout, isError: false, apiErrorStatus: null };
  }
  if (parsed == null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { text: stdout, isError: false, apiErrorStatus: null };
  }
  const o = parsed as { result?: unknown; is_error?: unknown; api_error_status?: unknown };
  const status = Number(o.api_error_status);
  return {
    text: o.result == null ? "" : typeof o.result === "string" ? o.result : String(o.result),
    isError: o.is_error === true,
    apiErrorStatus: o.api_error_status != null && Number.isFinite(status) ? status : null,
  };
}
```

```bash
npx vitest run tests/notes/claude-args.test.ts tests/notes/llm-provider.test.ts --maxWorkers=4
# 기대: 전부 초록(llm-provider.test는 buildClaudeArgs 결과를 파생 비교라 안 깨진다 — 확인용)
```

---

- [ ] **Step 6: 실패 테스트 — 원시 출력 → 텍스트/LimitError 배선(순수)** `tests/notes/llm-limit.test.ts` 말미에 추가.

```ts
import { execErrorParts, limitFromExecError, readProviderOutput } from "@/notes/llm-limit";
// ↑ 파일 머리의 기존 import 줄에 합친다(별도 import 문을 더하지 않는다).

/**
 * 러너의 execCommand가 쓰는 두 입구(§8.1). 여기까지 순수로 내려와 있어야 러너(scripts/·테스트 없음)에
 * 남는 것이 "어느 입구를 부르는가"뿐이 된다.
 *   · 성공 경로 readProviderOutput — claude면 봉투를 풀고, 봉투가 에러라고 말할 때만 판정으로 간다.
 *   · 예외 경로 limitFromExecError — 예외는 실패 확정이라 게이트 없이 바로 판정한다.
 */
describe("llm-limit/readProviderOutput", () => {
  it("claude 성공 봉투는 result만 돌려준다 — 다음 파서는 봉투를 모른다", () => {
    const raw = JSON.stringify({ is_error: false, result: "## 노트\n본문" });
    expect(readProviderOutput("claude", raw)).toBe("## 노트\n본문");
  });

  it("🔴 성공 응답 본문에 'rate limit'이 있어도 한도가 아니다 — 게이트는 봉투의 is_error·상태값이다", () => {
    const raw = JSON.stringify({ is_error: false, result: "이 논문은 rate limit 문제를 다룬다" });
    expect(readProviderOutput("claude", raw)).toBe("이 논문은 rate limit 문제를 다룬다");
  });

  it("봉투가 한도면 LimitError(provider·resetAt 포함)", () => {
    const raw = JSON.stringify({ is_error: true, api_error_status: 429, result: "usage limit reached|1788310000" });
    try {
      readProviderOutput("claude", raw);
      expect.unreachable("LimitError가 나왔어야 한다");
    } catch (e) {
      expect(e).toBeInstanceOf(LimitError);
      expect((e as LimitError).provider).toBe("claude");
      expect((e as LimitError).resetAt).toEqual(new Date(1788310000 * 1000));
    }
  });

  it("봉투가 한도가 아닌 오류면 일반 Error — 기존 failed 경로(§8.5)", () => {
    const raw = JSON.stringify({ is_error: true, api_error_status: 500, result: "internal error" });
    expect(() => readProviderOutput("claude", raw)).toThrow(new Error("internal error"));
    expect(() => readProviderOutput("claude", raw)).not.toThrow(LimitError);
  });

  it("codex는 봉투가 없다 — stdout 그대로(성공 경로에서 내용을 해석하지 않는다)", () => {
    expect(readProviderOutput("codex", '{"is_error":true,"result":"x"}'))
      .toBe('{"is_error":true,"result":"x"}');
    expect(readProviderOutput("codex", "usage limit")).toBe("usage limit"); // 성공은 성공이다
  });
});

describe("llm-limit/execErrorParts · limitFromExecError", () => {
  /** execFileSync 예외 흉내 — Node는 stdout·stderr·status를 오류 객체에 얹는다. */
  const execError = (p: { stdout?: string; stderr?: string; status?: number }) =>
    Object.assign(new Error("Command failed: claude.cmd -p"), p);

  it("execErrorParts — stdout·stderr·status를 문자열·숫자로 뽑는다(없으면 빈 문자열·null)", () => {
    expect(execErrorParts(execError({ stdout: "O", stderr: "E", status: 1 })))
      .toEqual({ stdout: "O", stderr: "E", exitCode: 1 });
    expect(execErrorParts(new Error("timeout"))).toEqual({ stdout: "", stderr: "", exitCode: null });
    expect(execErrorParts(null)).toEqual({ stdout: "", stderr: "", exitCode: null });
  });

  it("claude 예외의 stdout에 봉투가 실려 오면 429를 읽는다", () => {
    const e = execError({ stdout: JSON.stringify({ is_error: true, api_error_status: 429, result: "limit" }), status: 1 });
    const limit = limitFromExecError("claude", e);
    expect(limit).toBeInstanceOf(LimitError);
    expect(limit?.provider).toBe("claude");
    expect(limit?.resetAt).toBeNull();
  });

  it("codex 예외는 stderr 키워드로 잡는다 — 사유가 stderr로만 온다(러너 stderr pipe 실측)", () => {
    const limit = limitFromExecError("codex", execError({ stderr: "WARNING …\nError: too many requests", status: 1 }));
    expect(limit).toBeInstanceOf(LimitError);
    expect(limit?.provider).toBe("codex");
    expect(limit?.message).toContain("too many requests");
  });

  it("한도가 아니면 null — 호출자가 원 예외를 그대로 다시 던진다(사유를 갈아치우지 않는다)", () => {
    expect(limitFromExecError("claude", execError({ stderr: "ENOENT", status: 1 }))).toBeNull();
    expect(limitFromExecError("codex", new Error("timeout"))).toBeNull();
  });

  it("사유 문자열은 뒤 300자 — codex는 결정적 줄 앞에 배너를 먼저 찍는다(primaryFailureReason과 같은 규율)", () => {
    const limit = limitFromExecError("codex", execError({ stderr: `${"배너 ".repeat(200)}Error: usage limit`, status: 1 }));
    expect(limit?.message.length).toBeLessThanOrEqual(300);
    expect(limit?.message).toContain("usage limit");
  });
});
```

`tests/notes/llm-provider.test.ts`에 한 줄 추가(claude describe 안, `expect(c.label).toBe("claude:sonnet");` 다음):

```ts
    // provider 칸(§8.1) — 러너의 execCommand가 "이 응답을 어떻게 읽을지"(봉투 풀기 여부)를
    // 라벨 문자열 파싱이 아니라 이 값으로 정한다(라벨 형식 변경에 안 깨진다).
    expect(c.provider).toBe("claude");
    expect(buildProviderCommand("codex", "P", base).provider).toBe("codex");
```

```bash
npx vitest run tests/notes/llm-limit.test.ts tests/notes/llm-provider.test.ts --maxWorkers=4
# 기대: 실패 — readProviderOutput·limitFromExecError·execErrorParts 미존재, ProviderCommand.provider 미존재
```

---

- [ ] **Step 7: 구현 — `llm-limit.ts` 2차 + `ProviderCommand.provider`**

**Step 2에서 미뤄 둔 `import { unwrapClaudeJson } from "./claude-args";`를 지금 넣는다**(1차 구현에서는 쓰는 자리가 없어 미뤘다 — Step 2 말미의 안내와 같은 건이다).

`src/notes/llm-limit.ts` 머리의 import에 그 한 줄을 더하고(`@/db/schema`의 `LlmProvider`는 이미 type import), 파일 말미에 추가:

```ts
/**
 * `execFileSync` 예외에서 판정 재료만 뽑는다 — Node는 stdout·stderr(Buffer 또는 string)·status를
 * 오류 객체에 얹는다. timeout·ENOENT면 status가 없어 null이지만, **실패라는 사실은 이미 확정**이다
 * (이 함수를 부르는 자리가 catch다). 그래서 exitCode null이 "성공"으로 읽히는 경로는 없다.
 */
export function execErrorParts(e: unknown): { stdout: string; stderr: string; exitCode: number | null } {
  const o = (e ?? {}) as { stdout?: unknown; stderr?: unknown; status?: unknown };
  const s = (v: unknown) => (v == null ? "" : String(v));
  return { stdout: s(o.stdout), stderr: s(o.stderr), exitCode: typeof o.status === "number" ? o.status : null };
}

/**
 * **성공 경로**의 입구(§8.1). 호출이 예외 없이 끝났을 때의 원시 stdout을 다음 파서용 텍스트로 바꾼다.
 *
 * claude: 봉투를 풀고, 봉투가 스스로 "오류"라고 말할 때만(`is_error` ∨ `api_error_status`) 사유를
 * 가른다 — 이것이 §8.5를 지키는 게이트다. 봉투가 조용하면 본문을 **읽지 않고** 통과시킨다.
 * codex: 봉투가 없으니 그대로 통과(codex의 실패는 종료 코드로 오고 그건 예외 경로다).
 */
export function readProviderOutput(provider: LlmProvider, stdout: string): string {
  if (provider !== "claude") return stdout;
  const env = unwrapClaudeJson(stdout);
  if (!env.isError && env.apiErrorStatus == null) return env.text;
  const message = (env.text || "claude 봉투가 is_error를 표시했다(본문 없음)").trim().slice(-300);
  const verdict = classifyProviderFailure({
    stdout: env.text, stderr: "", exitCode: null,
    apiErrorStatus: env.apiErrorStatus, isError: env.isError,
  });
  if (verdict.kind === "limit") throw new LimitError("claude", verdict.resetAt, message);
  throw new Error(message);
}

/**
 * **예외 경로**의 입구(§8.1). 예외 = 실패 확정이라 게이트 없이 바로 사유를 가른다.
 * claude면 stdout에 봉투가 실려 오는 일이 있어 먼저 풀어 `api_error_status`를 건진다.
 * 한도가 아니면 null — 호출자가 **원 예외를 그대로** 다시 던진다(사유를 갈아치우면 stack이 사라진다).
 * 메시지는 **뒤** 300자: codex는 결정적 `Error:` 줄 앞에 배너를 먼저 찍는다(primaryFailureReason 실측).
 */
export function limitFromExecError(provider: LlmProvider, e: unknown): LimitError | null {
  const parts = execErrorParts(e);
  const env = provider === "claude" ? unwrapClaudeJson(parts.stdout) : null;
  const verdict = classifyProviderFailure({
    stdout: parts.stdout, stderr: parts.stderr, exitCode: parts.exitCode,
    apiErrorStatus: env?.apiErrorStatus ?? null, isError: env?.isError ?? false,
  });
  if (verdict.kind !== "limit") return null;
  const raw = env?.text || parts.stderr || parts.stdout || (e instanceof Error ? e.message : String(e));
  return new LimitError(provider, verdict.resetAt, raw.trim().slice(-300));
}
```

`src/notes/llm-provider.ts` — `ProviderCommand` 타입에 한 칸, 두 반환 객체에 한 줄씩:

```ts
export type ProviderCommand = {
  file: string;
  args: string[];
  prompt: string;
  /** 어느 공급자의 명령인가 — 러너가 응답을 **어떻게 읽을지**(claude 봉투 풀기) 정하는 값(§8.1).
   *  label 문자열을 파싱해 알아내지 않는다(라벨 형식이 바뀌면 조용히 틀린다). */
  provider: LlmProvider;
  /** 응답을 어디서 읽는가. codex는 stdout이 비면 `-o` 파일을 본다(실측 — 버전에 따라 한쪽만 찬다). */
  output: { via: "stdout" } | { via: "stdout-or-file"; path: string };
  label: string;
  env?: Record<string, string>;
};
```

claude 반환 객체에 `provider,` 한 줄(`file:` 위), codex 반환 객체에도 `provider,` 한 줄을 더한다(둘 다 인자 `provider`를 그대로 싣는다).

```bash
npx vitest run tests/notes --maxWorkers=4   # 기대: 전부 초록
npx tsc --noEmit -p .                        # 기대: 오류 0
```

---

- [ ] **Step 8: 커밋 B — 공급자 배선(봉투·판정 입구)**

```bash
git add src/notes/claude-args.ts src/notes/llm-limit.ts src/notes/llm-provider.ts \
        tests/notes/claude-args.test.ts tests/notes/llm-limit.test.ts tests/notes/llm-provider.test.ts
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T8-2.txt <<'EOF'
feat(notes): claude 봉투(--output-format json) · 원시 출력 → LimitError 입구 두 개

인박스 여정 스펙 §8.1. 모든 claude 호출에 `--output-format json`을 붙이고, 봉투를
unwrapClaudeJson이 한 겹 벗겨 기존 파서에 옛날과 같은 텍스트를 준다.

claude-args.test.ts의 바이트 핀 6개가 통째로 바뀐 것은 **의도된 변경**이다.
봉투가 없으면 429가 "Command failed: claude.cmd -p" 한 줄로 뭉개져 한도를 일반
실패와 가를 수 없다(08-06 자정 회차 실패 18건이 정확히 그 상태였다). 옵션을
조건부로 붙이지 않은 이유도 같다: 조건부면 어떤 회차는 봉투가 오고 어떤 회차는
안 와서 파서가 두 형식을 영원히 견뎌야 한다.

판정 입구는 둘이다. 성공 경로 readProviderOutput은 봉투가 스스로 오류라고 말할
때만(is_error ∨ api_error_status) 사유를 가른다 — 성공 본문의 "rate limit"을 한도로
읽으면 멀쩡한 논문 한 편이 백로그 전체를 세운다(§8.5). 예외 경로 limitFromExecError는
예외가 곧 실패 확정이라 게이트 없이 stdout+stderr로 판정하고, 한도가 아니면 null을
돌려 호출자가 원 예외를 그대로 다시 던지게 한다(사유를 갈아치우면 stack이 사라진다).

ProviderCommand에 provider 한 칸을 더했다. 러너가 "이 응답을 어떻게 읽을지"(봉투
풀기 여부)를 label 문자열 파싱이 아니라 이 값으로 정한다 — 라벨 형식이 바뀌어도
조용히 틀리지 않는다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T8-2.txt
```

---

- [ ] **Step 9: 실패 테스트 — 폴백 규칙과 한도(§8.2)** `tests/notes/llm-fallback.test.ts` 말미(마지막 `});` 앞)에 추가.

```ts
  /**
   * 한도와 폴백(§8.2). 규칙은 한 줄이다 — **LimitError가 이 함수 밖으로 나가면 러너가 일시정지한다.**
   * 그래서 보조가 한도로 죽으면 그 LimitError를 올려야 하고(주의 원 예외로 덮으면 러너가 한도를 못
   * 본다), 주가 한도인데 보조가 다른 사유로 죽어도 주의 LimitError가 그대로 올라간다(이 회차엔
   * 시도할 수단이 없다 — 계약 밖 판단 2, 절 머리에 기록).
   * 폴백이 **성공**하면 아무 일도 없다: 주 공급자 한도는 보조가 답한 순간 회차의 문제가 아니다.
   */
  const limit = (p: "claude" | "codex") => new LimitError(p, null, "usage limit");

  it("주 한도 → 보조 성공이면 그냥 폴백(일시정지 아님 — 보조가 답했다)", () => {
    const r = runWithFallback(P, S, (c) => { if (c === P) throw limit("claude"); return "X"; });
    expect(r).toEqual({ text: "X", fellBack: true, used: S });
  });

  it("주 한도 → 보조도 한도면 **보조의 LimitError**가 올라간다(둘 다 한도 → 일시정지)", () => {
    const secondary = limit("codex");
    let thrown: unknown = null;
    try { runWithFallback(P, S, (c) => { throw c === P ? limit("claude") : secondary; }); }
    catch (e) { thrown = e; }
    expect(thrown).toBe(secondary); // 동일성 — 메시지 비교로는 어느 쪽이 올라왔는지 못 가른다
  });

  it("주 한도 → 보조는 일반 실패면 주의 LimitError가 올라간다(더 시도할 수단이 없다)", () => {
    const primary = limit("claude");
    let thrown: unknown = null;
    try { runWithFallback(P, S, (c) => { if (c === P) throw primary; throw new Error("codex 미설치"); }); }
    catch (e) { thrown = e; }
    expect(thrown).toBe(primary);
  });

  it("둘 다 일반 실패면 기존대로 주의 원 예외(한도 갈래가 기존 동작을 바꾸지 않는다)", () => {
    expect(() => runWithFallback(P, S, (c) => { throw new Error(c === P ? "primary-err" : "secondary-err"); }))
      .toThrow(new Error("primary-err"));
  });

  it("폴백 off + 주 한도 → LimitError 그대로 전파(§8.2 '폴백 꺼짐'도 일시정지 경로)", () => {
    const primary = limit("claude");
    let thrown: unknown = null;
    try { runWithFallback(P, null, () => { throw primary; }); } catch (e) { thrown = e; }
    expect(thrown).toBe(primary);
  });
```

import 줄에 `import { LimitError } from "@/notes/llm-limit";` 추가.

```bash
npx vitest run tests/notes/llm-fallback.test.ts --maxWorkers=4
# 기대: "보조도 한도" 케이스만 실패(현재는 늘 주의 원 예외를 던진다). 나머지는 이미 초록.
```

---

- [ ] **Step 10: 구현 — `src/notes/llm-fallback.ts`**

머리 도크의 규칙 목록에 한 줄 더하고(`- 둘 다 실패 → **주의 원 예외**를 던진다` 다음):

```
 *  - 둘 다 실패인데 **보조가 한도**(LimitError)면 그것을 던진다 — 한도는 "주 공급자 진단"이 아니라
 *    "지금은 아무도 못 답한다"는 사실이고, 러너가 그 사실을 blocked로 읽어야 한다(§8.2·§8.3).
```

`import { LimitError } from "./llm-limit";`를 더하고 마지막 catch를 치환:

```ts
  try {
    return { text: exec(secondary), fellBack: true, used: secondary };
  } catch (e) {
    // 보조가 한도면 그 예외를 올린다(§8.2) — 주의 원 예외로 덮으면 러너가 한도를 못 보고
    // 일반 실패로 회차를 이어가다 다음 대상에서 또 한도에 걸린다(도입 전 실제 동작).
    if (e instanceof LimitError) throw e;
    throw primaryError;
  }
```

> `primaryError` 자체가 LimitError인 경우(주 한도 + 보조 일반 실패)는 이 갈래 없이도 그대로 올라간다 — 기존 `throw primaryError`가 곧 답이다.

```bash
npx vitest run tests/notes/llm-fallback.test.ts --maxWorkers=4   # 기대: 전부 초록
```

---

- [ ] **Step 11: 실패 테스트 — NOTIFY · 정책 일시정지/재개(PGlite)** `tests/notes/policy-store.test.ts` 말미에 추가.

```ts
/**
 * 한도 일시정지·재개(§8.3·§8.4) — 정책 3컬럼이 **저장 폼과 다른 길**로만 움직인다는 것이 계약이다.
 * (`PolicyPatch`에 섞여 있으면 사람이 회당 편수를 고치는 김에 일시정지가 조용히 풀린다.)
 *
 * NOTIFY: `resumePolicy`는 3컬럼을 내린 뒤 러너를 깨운다. PGlite가 `pg_notify`를 그대로 지원하는
 * 것을 실측했으므로(2026-09-19: `select pg_notify('note_runner','resume')` → 1행) **목 없이**
 * 실제 경로를 탄다 — 듣는 쪽(LISTEN)은 T9 데몬이라 여기서는 "던지지 않는다"까지가 검사 범위다.
 */
describe("policy-store/pausePolicy · resumePolicy", () => {
  it("pausePolicy — 사유·시각·재설정 예정을 세운다(다른 정책 값은 그대로)", async () => {
    const db = await createTestDb();
    await db.insert(noteRunPolicy).values({ limitPerRun: 7 });
    const resetAt = new Date("2026-09-20T03:00:00Z");
    const paused = await pausePolicy(db, "limit:claude", resetAt);
    expect(paused.pausedReason).toBe("limit:claude");
    expect(paused.pausedAt).toBeInstanceOf(Date);
    expect(paused.resetAt).toEqual(resetAt);
    expect(paused.limitPerRun).toBe(7); // 손대지 않은 값 보존
  });

  it("pausePolicy — resetAt은 모르면 null 그대로(지어내지 않는다 — D10)", async () => {
    const db = await createTestDb();
    const paused = await pausePolicy(db, "limit:codex", null);
    expect(paused.resetAt).toBeNull();
    expect(paused.pausedReason).toBe("limit:codex");
  });

  it("pausePolicy — 행이 아직 없어도 자동 생성 후 반영(러너 첫 회차가 한도일 수 있다)", async () => {
    const db = await createTestDb();
    const paused = await pausePolicy(db, "limit:claude", null);
    expect(paused.pausedReason).toBe("limit:claude");
    expect(paused.limitPerRun).toBe(DEFAULT_POLICY.limitPerRun);
  });

  it("resumePolicy — 3컬럼을 전부 null로 내리고 NOTIFY까지 간다(던지지 않는다)", async () => {
    const db = await createTestDb();
    await pausePolicy(db, "limit:claude", new Date("2026-09-20T03:00:00Z"));
    const resumed = await resumePolicy(db);
    expect(resumed.pausedReason).toBeNull();
    expect(resumed.pausedAt).toBeNull();
    expect(resumed.resetAt).toBeNull();
    const [row] = await db.select().from(noteRunPolicy).where(eq(noteRunPolicy.id, "default"));
    expect(row.pausedReason).toBeNull();
  });

  it("resumePolicy — 일시정지 중이 아니어도 안전(멱등 · 버튼 두 번 눌러도 같다)", async () => {
    const db = await createTestDb();
    const resumed = await resumePolicy(db);
    expect(resumed.pausedReason).toBeNull();
  });

  it("updatePolicy는 일시정지 3컬럼을 건드리지 못한다 — 저장 폼이 한도를 지우면 안 된다(§8.4)", async () => {
    const db = await createTestDb();
    await pausePolicy(db, "limit:claude", null);
    const updated = await updatePolicy(db, { limitPerRun: 20 });
    expect(updated.limitPerRun).toBe(20);
    expect(updated.pausedReason).toBe("limit:claude"); // 살아 있다
  });
});

describe("notify/notifyNoteRunner", () => {
  it("pg_notify로 채널·페이로드를 보낸다(PGlite에서도 그대로 — 목 없이 실 경로)", async () => {
    const db = await createTestDb();
    await expect(notifyNoteRunner(db, "resume")).resolves.toBeUndefined();
    await expect(notifyNoteRunner(db, "paper_ready:00000000-0000-4000-8000-000000000001")).resolves.toBeUndefined();
  });
});
```

import 줄 갱신: `import { loadOrInitPolicy, consumeRunNow, updatePolicy, pausePolicy, resumePolicy } from "@/notes/policy-store";` · `import { notifyNoteRunner } from "@/notes/notify";`

```bash
npx vitest run tests/notes/policy-store.test.ts --maxWorkers=4
# 기대: 실패 — pausePolicy·resumePolicy·@/notes/notify 미존재
```

---

- [ ] **Step 12: 구현 — `src/notes/notify.ts` 신설 + `policy-store.ts` 확장**

`src/notes/notify.ts`:

```ts
/**
 * 러너 깨우기 NOTIFY 한 자리(스펙 §7.4·§8.4). 채널은 `NOTE_RUNNER_CHANNEL` 하나, 페이로드는
 * `paper_ready:<id>` · `run_now` · `resume` 셋뿐이다(듣는 쪽 LISTEN은 T9 데몬).
 *
 * 왜 `NOTIFY chan, 'payload'`가 아니라 `select pg_notify($1,$2)`인가: NOTIFY 문은 채널·페이로드가
 * **리터럴**이라 파라미터 바인딩이 안 된다 — 문자열로 조립하는 순간 논문 id가 SQL 문법 안으로
 * 들어간다. pg_notify는 보통 함수라 값이 그대로 바인딩된다.
 *
 * 실측(2026-09-19): PGlite에서도 `select pg_notify('note_runner','resume')`가 그대로 돈다
 * (드라이즐 `db.execute(sql`…`)` 경유 확인) — 그래서 테스트가 목 없이 이 경로를 탄다.
 * 웹 서버가 이 모듈을 부르는 것은 규율 위반이 아니다: NOTIFY는 LLM 호출이 아니다(§7.8).
 */
import { sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { NOTE_RUNNER_CHANNEL } from "@/db/schema";

export async function notifyNoteRunner(db: Db, payload: string): Promise<void> {
  await db.execute(sql`select pg_notify(${NOTE_RUNNER_CHANNEL}, ${payload})`);
}
```

`src/notes/policy-store.ts`:

1. import에 `import { notifyNoteRunner } from "./notify";` 추가.
2. `StoredPolicy` 치환:

```ts
/**
 * 한도 일시정지 3컬럼(§3.2·§8.3). **`NoteRunPolicy`에 넣지 않는다** — 저장 폼은 전 필드를 보내는
 * 계약이라(policySavePayload) 여기에 섞이면 사람이 회당 편수를 고치는 김에 일시정지가 조용히
 * 풀린다. 재개는 [재개] 버튼 한 길이어야 한다(§8.4 · 자동 재개 없음 D10).
 */
export type PolicyPause = { pausedReason: string | null; pausedAt: Date | null; resetAt: Date | null };

export type StoredPolicy = NoteRunPolicy & PolicyPause & { updatedAt: Date };
```

3. `loadOrInitPolicy`의 마지막 폴백 리터럴에 3칸 추가:

```ts
  return created ?? { id: "default", ...DEFAULT_POLICY, pausedReason: null, pausedAt: null, resetAt: null, updatedAt: new Date() };
```

4. `PolicyPatch`는 **그대로 둔다**(일시정지 컬럼을 넣지 않는 것이 3의 계약이다). 파일 말미에 추가:

```ts
/**
 * 한도 일시정지(§8.3). 러너가 `LimitError`를 만났을 때 **딱 한 번** 부른다 — 사유는
 * `limit:<provider>` 꼴이고, `resetAt`은 CLI가 알려줬을 때만 Date(모르면 null 그대로 — D10).
 * 자동 백오프·자동 재개는 없다: 다음 움직임은 사람의 [재개]뿐이다.
 */
export async function pausePolicy(db: Db, reason: string, resetAt: Date | null): Promise<StoredPolicy> {
  await loadOrInitPolicy(db); // 행 존재 보장(첫 회차가 한도일 수 있다)
  const [row] = await db
    .update(noteRunPolicy)
    .set({ pausedReason: reason, pausedAt: new Date(), resetAt, updatedAt: new Date() })
    .where(eq(noteRunPolicy.id, "default"))
    .returning();
  return row;
}

/**
 * 재개(§8.4) — 3컬럼을 내리고 러너를 깨운다. NOTIFY까지가 이 함수의 일이다: 컬럼만 내리면
 * 데몬은 다음 안전망 틱(30초)까지 자고 있어 버튼이 "먹은 것 같지 않다".
 * 일시정지가 아니어도 안전하다(멱등) — 버튼을 두 번 눌러도 같은 상태에 착지한다.
 */
export async function resumePolicy(db: Db): Promise<StoredPolicy> {
  await loadOrInitPolicy(db);
  const [row] = await db
    .update(noteRunPolicy)
    .set({ pausedReason: null, pausedAt: null, resetAt: null, updatedAt: new Date() })
    .where(eq(noteRunPolicy.id, "default"))
    .returning();
  await notifyNoteRunner(db, "resume");
  return row;
}
```

```bash
npx vitest run tests/notes/policy-store.test.ts --maxWorkers=4   # 기대: 전부 초록
npx tsc --noEmit -p .                                             # 기대: 오류 0
```

---

- [ ] **Step 13: 커밋 C — 정책 일시정지·재개·NOTIFY**

```bash
git add src/notes/notify.ts src/notes/policy-store.ts src/notes/llm-fallback.ts \
        tests/notes/policy-store.test.ts tests/notes/llm-fallback.test.ts
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T8-3.txt <<'EOF'
feat(notes): 정책 한도 일시정지·재개(NOTIFY) · 폴백이 한도를 덮지 않게

인박스 여정 스펙 §8.2~§8.4. pausePolicy가 사유(limit:<provider>)·일시정지 시각·
재설정 예정을 세우고, resumePolicy가 그 3컬럼을 내린 뒤 러너를 깨운다.

PolicyPause를 NoteRunPolicy에 섞지 않았다. 저장 폼은 전 필드를 보내는 계약이라
(policySavePayload) 섞어 두면 사람이 회당 편수를 고치는 김에 일시정지가 조용히
풀린다 — 그 순간 러너가 한도 중에 다시 달린다. 재개는 [재개] 한 길이어야 한다
(자동 백오프·자동 재개 없음 — D10). updatePolicy가 3컬럼을 건드리지 못한다는 것을
테스트로 못박았다.

resumePolicy가 NOTIFY까지 가는 이유: 컬럼만 내리면 데몬이 다음 안전망 틱(30초)까지
자고 있어 버튼이 "먹은 것 같지 않다". NOTIFY는 LLM 호출이 아니므로 웹 경로에서
불러도 규율 위반이 아니다(§7.8). `NOTIFY chan, 'payload'`가 아니라
`select pg_notify($1,$2)`를 쓴 것은 NOTIFY 문의 채널·페이로드가 리터럴이라
파라미터 바인딩이 안 되기 때문이다(논문 id가 SQL 문법 안으로 들어간다).

실측(2026-09-19): PGlite에서도 `select pg_notify('note_runner','resume')`가 그대로
돈다 — 그래서 테스트가 목 없이 실 경로를 탄다. 듣는 쪽(LISTEN)은 T9 데몬이라
여기서는 "던지지 않는다"까지가 검사 범위다.

폴백(§8.2)은 한 줄 규칙으로 뒀다: **LimitError가 러너까지 올라오면 일시정지**.
그래서 보조가 한도로 죽으면 주의 원 예외로 덮지 않고 보조의 LimitError를 올린다.
주가 한도이고 보조가 다른 사유로 실패한 회차도 주의 LimitError가 그대로 올라간다 —
스펙 문언은 "보조도 limit"이지만, 주가 한도인데 보조가 못 답했으면 이 회차에
시도할 수단이 없다(두 갈래로 적으면 갈라진다). 폴백이 성공하면 아무 일도 없다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T8-3.txt
```

---

- [ ] **Step 14: 실패 테스트 — `BlockedSignal` · `status='blocked'` · 이력 한 조각** `tests/ops/job-runs.test.ts` 수정.

`recordRun` describe 말미에 추가:

```ts
  /**
   * blocked(§8.3) — **failed와 뜻이 다른 종결**이다. 한도는 고장이 아니라 "지금은 못 한다"이고,
   * 사람이 [재개]를 누를 때까지 러너가 남은 대상을 시도하지 않는다는 뜻이다.
   * 신호가 summary를 들고 오는 이유: 막히기 전까지의 집계를 `{error}` 한 줄로 덮으면 이력이
   * "한도 전에 어디까지 갔나"를 못 말한다(그 회차 논문 3편이 통째로 안 보인다).
   */
  it("fn이 BlockedSignal을 던지면 status='blocked'·ok=false·신호의 summary로 닫고 재던진다", async () => {
    const db = await createTestDb();
    const signal = new BlockedSignal(
      { doneA: 2, blockedReason: "limit:claude", resetAt: null }, "한도로 일시정지 — limit:claude",
    );
    await expect(recordRun(db, "notes", async () => { throw signal; })).rejects.toBe(signal);
    const [row] = await db.select().from(jobRuns).where(eq(jobRuns.job, "notes"));
    expect(row.status).toBe("blocked");
    expect(row.ok).toBe(false); // 성공은 아니다 — 신선도(lastOkBySource)에 잡히면 안 된다
    expect(row.finishedAt).not.toBeNull();
    expect(row.summary).toEqual({ doneA: 2, blockedReason: "limit:claude", resetAt: null });
  });

  it("그 밖의 예외는 기존대로 status='failed' — blocked 갈래가 일반 실패를 삼키지 않는다", async () => {
    const db = await createTestDb();
    await expect(recordRun(db, "s2", async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    const [row] = await db.select().from(jobRuns).where(eq(jobRuns.job, "s2"));
    expect(row.status).toBe("failed");
  });

  it("성공 회차는 status='ok'(T1 동기 — blocked 도입이 안 건드린다)", async () => {
    const db = await createTestDb();
    await recordRun(db, "notes", async () => ({ doneA: 1 }));
    const [row] = await db.select().from(jobRuns).where(eq(jobRuns.job, "notes"));
    expect(row.status).toBe("ok");
  });
```

> 세 번째 갈래(`LimitError`가 `BlockedSignal` 없이 그대로 올라온 회차 → `status='blocked'` + `{error}` summary)의 **핀은 T9 Step 4a가 더한다**. 이 태스크의 러너 경로는 한도를 만나면 `blockOn`으로 `BlockedSignal`을 만들어 던지므로 세 번째 갈래를 타지 않는다 — 그 갈래는 T9 데몬 루프(`BlockedSignal` 없이 `LimitError`를 그대로 올린다)를 위해 **Step 15에서 미리 심어 두는 것**이다. T9가 같은 catch를 다시 열었을 때 지우지 않게 하려고 코드와 테스트의 주인을 여기서 갈라 적는다.

`summarizeRun` describe 말미에 추가:

```ts
  it("blocked 회차는 '한도 일시정지'가 맨 앞에 뜬다 — 실패 칸에 섞이면 사람이 고장으로 읽는다", () => {
    expect(summarizeRun({ blockedReason: "limit:claude", resetAt: null } satisfies BlockedRunSummary))
      .toBe("⏸ 한도 일시정지(limit:claude)");
  });

  it("재설정 예정을 알면 함께 싣는다(모르면 사유만 — 지어내지 않는다)", () => {
    expect(summarizeRun({ blockedReason: "limit:codex", resetAt: "2026-09-20T03:00:00.000Z", doneA: 2 }))
      .toContain("⏸ 한도 일시정지(limit:codex · 재설정 2026-09-20T03:00:00.000Z)");
  });

  it("막히기 전 집계도 같이 남는다 — 회차가 '한도' 한 단어로 뭉개지지 않는다", () => {
    expect(summarizeRun({ blockedReason: "limit:claude", resetAt: null, doneA: 2, failed: 1 }))
      .toContain("실패 1");
  });
```

import 줄 갱신: `import { recordRun, recentRuns, lastOkBySource, summarizeRun, formatRunError, BlockedSignal, type WeeklyRunSummary, type ValueRunSummary, type ErrorRunSummary, type BlockedRunSummary } from "@/ops/job-runs";`

```bash
npx vitest run tests/ops/job-runs.test.ts --maxWorkers=4
# 기대: 실패 — BlockedSignal·BlockedRunSummary 미존재
```

---

- [ ] **Step 15: 구현 — `src/ops/job-runs.ts`**

1. 머리 도크의 `recordRun:` 줄 뒤에 세 줄 추가:

```
 * blocked(§8.3): fn이 `BlockedSignal`을 던지면 그 회차는 `status='blocked'`(ok=false)로 닫고
 * 신호가 실어 온 집계를 그대로 요약에 남긴다 — 예외는 그대로 재던져 호출부가 조용히 멈춘다.
 * `LimitError`가 신호 없이 그대로 올라온 회차도 blocked다(집계가 없으니 요약은 `{error}`).
 * 즉 catch는 3갈래다: BlockedSignal → LimitError → 그 밖(failed). 앞 둘이 blocked.
```

2. `toSummary` 위에 추가:

```ts
/**
 * 한도 blocked 신호(§8.3) — `failed`와 **뜻이 다른 종결**이라 예외 종류로 가른다.
 * 러너가 정책을 일시정지한 뒤 이걸 던지면 recordRun이 회차를 blocked로 닫고 **그대로 재던진다**
 * (호출부가 종료 경로를 고른다 — 여기서 삼키면 러너가 남은 큐로 계속 가 버린다).
 * summary를 신호가 들고 오는 이유는 `{error}` 덮어쓰기를 피하려는 것이다(그 전까지의 집계 보존).
 */
export class BlockedSignal extends Error {
  constructor(readonly summary: Record<string, unknown>, message: string) {
    super(message);
    this.name = "BlockedSignal";
  }
}

/** blocked 회차 summary의 추가 칸 — 생산자는 러너의 BlockedSignal 한 곳, 소비자는 summarizeRun. */
export type BlockedRunSummary = { blockedReason: string; resetAt: string | null };
```

3. `recordRun`의 catch를 **3갈래 최종형**으로 바꾼다(`BlockedSignal` → `LimitError` → 그 밖 `failed`). import에 `import { LimitError } from "@/notes/llm-limit";` 한 줄을 더한다(`BlockedSignal`은 같은 파일 선언이라 import 불필요).

```ts
  } catch (e) {
    // (T8) blocked 신호(§8.3) — 한도는 고장이 아니다. ok=false지만 {error}로 덮지 않고 신호가
    // 들고 온 집계를 그대로 남긴다(막히기 전까지 몇 편 끝냈는지가 이력에서 사라지면 안 된다).
    if (e instanceof BlockedSignal) {
      await db
        .update(jobRuns)
        .set({ ok: false, status: "blocked", finishedAt: new Date(), summary: e.summary })
        .where(eq(jobRuns.id, run.id));
      throw e;
    }
    const message = String(e instanceof Error ? e.message : e).slice(0, 300);
    // (T9용 선제 배치) 데몬 루프는 BlockedSignal을 만들지 않고 LimitError를 그대로 올린다 —
    // 그 회차도 blocked다(D10). 집계를 들고 오지 않으므로 summary는 {error} 그대로다.
    const status = e instanceof LimitError ? ("blocked" as const) : ("failed" as const);
    await db
      .update(jobRuns)
      .set({ ok: false, status, finishedAt: new Date(), summary: { error: message } satisfies ErrorRunSummary })
      .where(eq(jobRuns.id, run.id));
    throw e;
  }
```

> ⚠ **이 catch는 T9 Step 4b가 다시 연다.** 최종 형태는 위 3갈래 — `BlockedSignal`(신호 summary 보존) → `LimitError`(`{error}` summary) → 그 밖(`failed`)이고, **앞 두 갈래 모두 `status: "blocked"`**다. T9는 이 형태를 **덮지 않고** 테스트(`LimitError` 갈래 핀)만 더한다. T8이 먼저 세 갈래를 완성해 두는 이유가 그것이다: T9가 두 갈래짜리 치환안을 그대로 적용하면 `BlockedSignal` 갈래가 사라져 Step 14의 핀(`row.summary`가 신호의 집계와 같다)이 빨개지고, 이력이 "한도 전에 어디까지 갔나"를 잃는다.
>
> `status` 갈래 아래의 `db.update(...)`는 **원래 있던 실패 기록 블록을 그대로 쓰되 `status: "failed"` 리터럴만 변수 `status`로 바꾼 것**이다(`ok: false`·`finishedAt`·`summary`·재던지기는 무변).

4. `summarizeRun`의 `const parts: string[] = [];` 바로 다음에 삽입:

```ts
  // blocked 회차(§8.3)는 맨 앞에 선다 — 뒤에 묻히면 "실패 1" 옆에서 고장처럼 읽힌다.
  // 비숫자 키라 pick(숫자 전용) 밖이고, error·unrecognizedStyle과 같은 Partial 캐스트 규율을 쓴다.
  const blockedReason = (summary as Partial<BlockedRunSummary>).blockedReason;
  if (typeof blockedReason === "string") {
    const reset = (summary as Partial<BlockedRunSummary>).resetAt;
    parts.push(`⏸ 한도 일시정지(${blockedReason}${typeof reset === "string" ? ` · 재설정 ${reset}` : ""})`);
  }
```

```bash
npx vitest run tests/ops/job-runs.test.ts --maxWorkers=4   # 기대: 전부 초록
```

---

- [ ] **Step 16: 러너 통합 — `scripts/note-run.ts`**

이 파일은 import하면 `main()`이 도는 구조라 테스트가 못 닿는다(파일 머리 주석). 그래서 **판단은 전부 Step 1~15의 순수 조각에 이미 있고**, 여기서는 배선만 한다. 편집은 여섯 자리다.

**(1) import 3줄** — 기존 줄에 합친다(새 import 문을 늘리지 않는다):

```ts
import { formatRunError, recordRun, BlockedSignal, type NoteRunSummary, type BlockedRunSummary } from "@/ops/job-runs";
import { loadOrInitPolicy, consumeRunNow, pausePolicy } from "@/notes/policy-store";
import { asLimitError, limitFromExecError, readProviderOutput, LimitError } from "@/notes/llm-limit";
```

> 다른 import 줄은 건드리지 않는다 — 특히 `import { CLAUDE_CALL_TIMEOUT_MS, … } from "@/notes/note-run-guard";`는 **무접촉**이다. 그 선언을 `src/notes/llm-provider.ts`로 옮기고 `note-run-guard.ts`를 폐지하는 것은 T9(Step 9a·9d)이고, 이 태스크가 미리 옮기면 T9의 앵커가 어긋난다.

**(2) `execCommand` 본문 치환** — `const run = (): string => execFileSync(…);` 정의(이 줄들은 **그대로 둔다**) 아래 전부를 아래로 바꾼다:

```ts
  // 한도 판정은 raw 텍스트가 나오는 **이 한 자리**에 건다(§8.1): 성공 경로는 봉투를 풀고(claude),
  // 예외 경로는 stdout+stderr로 사유를 가른다. 판정 자체는 llm-limit(순수)에 있고 여기는 입구를
  // 고르기만 한다 — 이 파일에 규칙을 적으면 테스트가 영원히 못 본다.
  try {
    if (cmd.output.via === "stdout-or-file") {
      const outPath = cmd.output.path;
      // finally인 이유: codex가 던져도(timeout·비정상 종료) 임시 파일은 지운다 — 안 그러면 실패가
      // 잦은 회차마다 %TEMP%에 ah-llm-*.md가 쌓인다. 삭제 실패는 회차를 죽일 일이 아니다.
      try {
        const out = run();
        const fromFile = fs.existsSync(outPath) ? fs.readFileSync(outPath, "utf8") : "";
        return readProviderOutput(cmd.provider, out.trim() !== "" ? out : fromFile);
      } finally {
        try { fs.rmSync(outPath, { force: true }); } catch { /* 정리 실패는 삼킨다 */ }
      }
    }
    return readProviderOutput(cmd.provider, run());
  } catch (e) {
    if (e instanceof LimitError) throw e; // 성공 경로가 이미 판정한 것 — 두 번 판정하지 않는다
    const limit = limitFromExecError(cmd.provider, e);
    if (limit) throw limit;
    throw e; // 한도가 아니면 원 예외 그대로(stack·stderr가 살아 있어야 진단이 된다)
  }
```

**(3) `callProvider`의 폴백 로그 사유** — `if (cmd === primary) primaryFailure = primaryFailureReason(e);` 한 줄을 치환:

```ts
      if (cmd === primary) {
        const limit = asLimitError(e);
        // 사유 어휘에 "한도"를 더한다(기존은 "빈 응답" 또는 stderr 뒤 300자). 폴백이 난 이유가
        // 한도인지 고장인지는 이력에서 가장 먼저 읽어야 할 한 글자다(§8.2).
        primaryFailure = limit
          ? `한도(${limit.provider}${limit.resetAt ? ` · 재설정 ${limit.resetAt.toISOString()}` : " · 재설정 미상"})`
          : primaryFailureReason(e);
      }
```

**(4) `main()` 1단계 뒤 — 일시정지 중이면 아무것도 하지 않는다.** `const policy = await loadOrInitPolicy(db);` 바로 다음에 삽입(2단계 `shouldRunNow` 앞):

```ts
    // 1-b. 한도 일시정지 중이면 여기서 끝(§8.3) — job_runs도 남기지 않는다(빈 이력 방지).
    //      runNowRequested도 **소비하지 않는다**: 재개가 먼저다(자동 재개 없음 — D10). 소비해 버리면
    //      사람이 [재개]를 누른 뒤 "지금 실행"을 다시 눌러야 한다. 요청은 그대로 살려 둔다.
    if (policy.pausedReason) {
      log(`일시정지 중(${policy.pausedReason}) — 실행 안 함`
        + `${policy.resetAt ? ` · 재설정 예정 ${policy.resetAt.toISOString()}` : " · 재설정 미상"}`
        + ` · /status 정책 카드의 [재개]를 눌러야 이어간다(고장이 아니다)`);
      return;
    }
```

**(5) 요약 조립을 이름 있는 자리로 — blocked 회차도 같은 집계를 싣기 위해.** 세 손질을 **내용 변경 없이** 한다:

- (5a) `let vTally = emptyPassVTally(0);` 줄과 `let tally = emptyEnrichTally(dTargets.length);` 줄을 **글자 그대로** 잘라, `let doneA = 0, doneB = 0, …` 선언 줄 **바로 다음**(= 논문 루프 `for (…) {` 앞)으로 옮긴다. (T7 뒤라 이름은 `emptyEnrichTally`다 — 같은 문장의 `emptyPassVTally`는 V 심볼이라 개명되지 않았고, `dTargets`·`doneA`/`doneB`도 T7 범위 밖이라 구 어휘 그대로다.)
- (5b) 파일 끝의 `return {` … `} satisfies NoteRunSummary;` 블록을 **내부 한 글자도 바꾸지 않고** 잘라, (5a)로 옮긴 두 줄 다음에 붙인다. 이때 여는 줄 `return {`을 `const summary = (): NoteRunSummary => ({`로, 닫는 줄 `} satisfies NoteRunSummary;`를 `});`로만 바꾼다. 원래 자리에는 `return summary();` 한 줄만 남긴다.
- (5c) 그 바로 아래에 blocked 헬퍼를 둔다:

```ts
      /** 한도를 만났다 — 정책을 일시정지하고 이 회차를 blocked로 닫는다(§8.3).
       *  **남은 대상은 시도하지 않는다**: 다음 것도 같은 한도에 걸리고, 그만큼 이력이 거짓 실패로
       *  채워진다(도입 전 실제 동작 — 08-06 자정 회차 실패 18건). 반환값을 호출부가 throw한다. */
      async function blockOn(limit: LimitError): Promise<BlockedSignal> {
        const reason = `limit:${limit.provider}`;
        await pausePolicy(db, reason, limit.resetAt);
        log(`한도 감지 — 정책 일시정지(${reason}`
          + `${limit.resetAt ? ` · 재설정 예정 ${limit.resetAt.toISOString()}` : " · 재설정 미상"})`
          + ` · 남은 대상 중단 · /status [재개]로 이어간다`);
        return new BlockedSignal(
          { ...summary(), blockedReason: reason, resetAt: limit.resetAt?.toISOString() ?? null }
            satisfies NoteRunSummary & BlockedRunSummary,
          `한도로 일시정지 — ${reason}`,
        );
      }
```

**(6) 두 루프의 catch에 blocked 갈래.** 논문 루프의 `} catch (e) {` 다음, `failed++;` **앞**에 두 줄:

```ts
          const limit = asLimitError(e);
          if (limit) throw await blockOn(limit); // blocked ≠ failed — 이 회차를 여기서 끝낸다
```

D 큐 루프의 `} catch (e) {` 다음, 그 블록의 기존 첫 줄 **앞**에 같은 두 줄(들여쓰기만 맞춘다).

> ⚠ V 큐(`runVerify`)는 "던지지 않는 계약"이라 그 안의 `LimitError`를 삼킨다 — V 회차의 한도는 이번 태스크에서 blocked가 되지 않고 `failedV`로 남는다(절 머리 "계약 밖 판단 3"·**이월**).

**(7) `main()`의 recordRun 호출을 감싼다.** `await recordRun(db, "notes", async () => {` … `});` 전체를 try로 감싸고 뒤에 catch를 붙인다:

```ts
    try {
      await recordRun(db, "notes", async () => {
        // recordRun에 넘기던 기존 콜백 본문은 한 글자도 바꾸지 않는다(들여쓰기만 한 단계 밀린다).
      });
    } catch (e) {
      // 한도는 크래시가 아니다 — 회차는 이미 blocked로 닫혔고, 사람이 [재개]를 누를 때까지 조용히 끝낸다.
      if (e instanceof BlockedSignal) { log(e.message); return; }
      throw e;
    }
```

```bash
npx tsc --noEmit -p .                    # 기대: 오류 0 (여기서 (5)의 이동이 정확했는지 판가름 난다)
npx vitest run --maxWorkers=4 2>&1 | tail -6   # 기대: 전량 초록(러너는 테스트가 없다 — 회귀 없음 확인)
```

---

- [ ] **Step 17: 실패 테스트 — API resume · 클라이언트 호출** 두 파일에 추가.

`tests/api/notes-policy-validate.test.ts` 말미에 추가:

```ts
/**
 * 재개(§8.4) — `{ resume: true }`는 **단독 본문**이다. 부분 갱신과 섞으면 저장 폼이 실수로
 * resume을 실었을 때 값을 고치는 김에 일시정지가 풀린다(그 순간 한도 중에 러너가 다시 달린다).
 * route는 이 술어로 먼저 가르고, validatePolicyPatch는 resume이 섞인 본문을 **거절**한다.
 */
describe("isResumeRequest", () => {
  it("{ resume: true } 단독만 참", () => {
    expect(isResumeRequest({ resume: true })).toBe(true);
  });
  it("다른 필드가 섞이면 거짓(재개는 한 동작이다)", () => {
    expect(isResumeRequest({ resume: true, limitPerRun: 5 })).toBe(false);
  });
  it("resume이 true가 아니거나 없으면 거짓", () => {
    expect(isResumeRequest({ resume: false })).toBe(false);
    expect(isResumeRequest({ resume: 1 })).toBe(false);
    expect(isResumeRequest({})).toBe(false);
    expect(isResumeRequest(null)).toBe(false);
    expect(isResumeRequest([{ resume: true }])).toBe(false);
  });
});

describe("validatePolicyPatch — resume 혼입", () => {
  it("resume이 섞인 본문은 400 — 정책 편집이 일시정지를 조용히 풀 수 없다", () => {
    const r = validatePolicyPatch({ resume: true, limitPerRun: 5 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("resume");
    expect(validatePolicyPatch({ resume: false }).ok).toBe(false);
  });
});
```

import 갱신: `import { validatePolicyPatch, isResumeRequest } from "@/app/api/notes/policy/logic";`

`tests/notes/policy-client.test.ts` 말미에 추가:

```ts
describe("resumeRun", () => {
  it("{ resume: true }만 보낸다 — 화면의 미저장 값을 함께 덮지 않는다(requestRunNow와 같은 규율)", async () => {
    const calls = stubFetch();
    await resumeRun();
    expect(calls[0].url).toBe("/api/notes/policy");
    expect(calls[0].init.method).toBe("POST");
    expect(body(calls[0])).toEqual({ resume: true });
  });
});
```

import 갱신: `import { savePolicy, requestRunNow, resumeRun } from "@/notes/policy-client";`

```bash
npx vitest run tests/api/notes-policy-validate.test.ts tests/notes/policy-client.test.ts --maxWorkers=4
# 기대: 실패 — isResumeRequest·resumeRun 미존재
```

---

- [ ] **Step 18: 구현 — API logic·route · policy-client**

`src/app/api/notes/policy/logic.ts`:

1. 파일 말미(또는 `validatePolicyPatch` 위)에 추가:

```ts
/**
 * `{ resume: true }` **단독** 본문인가(§8.4). 단독을 요구하는 이유는 사고 방지다 — 저장 폼이
 * 언젠가 resume을 함께 싣게 되면 값 편집이 일시정지를 조용히 풀어 버린다. 재개는 [재개] 한 길.
 */
export function isResumeRequest(body: unknown): body is { resume: true } {
  return body != null && typeof body === "object" && !Array.isArray(body)
    && Object.keys(body).length === 1
    && (body as { resume?: unknown }).resume === true;
}
```

2. `validatePolicyPatch`의 `const patch: PolicyPatch = {};` 바로 다음에 삽입:

```ts
  // resume은 부분 갱신 필드가 아니다(3컬럼을 내리고 NOTIFY까지 가는 별도 동작) — route가
  // isResumeRequest로 먼저 가르고, 여기 오는 resume은 "섞여 들어온 것"이라 거절한다.
  if ("resume" in b) return { ok: false, error: "resume은 { resume: true } 단독 본문으로만 보냅니다" };
```

`src/app/api/notes/policy/route.ts`:

- 머리 도크의 `POST →` 줄 뒤에 한 줄: `* POST { resume: true } → 한도 일시정지 해제(3컬럼 null + NOTIFY 'resume') — §8.4`
- import 갱신: `import { loadOrInitPolicy, updatePolicy, resumePolicy } from "@/notes/policy-store";` · `import { validatePolicyPatch, isResumeRequest } from "./logic";`
- POST 본문 첫 줄에 분기:

```ts
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  // 재개(§8.4)는 부분 갱신과 다른 동작이다 — 3컬럼을 내리고 러너를 NOTIFY로 깨운다(LLM 호출 없음).
  if (isResumeRequest(body)) return NextResponse.json(await resumePolicy(db));
  const result = validatePolicyPatch(body);   // 이 줄부터 함수 끝까지 기존 코드 무변(삽입은 위 두 줄뿐)
```

`src/notes/policy-client.ts` 말미에 추가:

```ts
/**
 * GET /api/notes/policy가 돌려주는 한도 3컬럼의 **JSON 형태** — Date가 아니라 ISO 문자열이다.
 * 화면은 fetch 응답을 그대로 상태에 넣으므로 형을 정직하게 적어 둔다(Date로 적으면 `.getTime()`이
 * 런타임에만 터진다). DB 형(PolicyPause)은 policy-store 쪽에 있다.
 */
export type PolicyPauseJson = { pausedReason: string | null; pausedAt: string | null; resetAt: string | null };

/**
 * 재개(§8.4). 이 한 필드만 보낸다 — 저장 본문과 섞으면 버튼이 화면의 미저장 값까지 함께 반영한다
 * (requestRunNow와 같은 규율). 서버가 3컬럼을 내리고 러너에 NOTIFY까지 보낸다.
 */
export async function resumeRun(): Promise<Response> {
  return fetch(ENDPOINT, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ resume: true }) });
}
```

```bash
npx vitest run tests/api/notes-policy-validate.test.ts tests/notes/policy-client.test.ts --maxWorkers=4
# 기대: 전부 초록
```

---

- [ ] **Step 19: 실패 테스트 — /status 일시정지 카드 렌더** `tests/home/note-policy-paused-render.test.tsx` 신설 + `tests/home/note-policy-options.test.ts`에 문구 핀 추가.

```tsx
/**
 * /status 한도 일시정지 카드(§8.4) 정적 렌더 — author-refresh-button-render.test.tsx와 같은 기법
 * (renderToStaticMarkup). NotePolicy 본체는 useEffect fetch로 데이터를 받아 정적 렌더가 "불러오는 중"
 * 에서 멈추므로, 카드를 **props만 받는 하위 컴포넌트**로 떼어 여기서 본다(pausedStamp는 그 카드의
 * 스탬프 규칙 — UTC 고정이라 테스트가 못박을 수 있다).
 *
 * 잡는 계약 넷:
 *   ① 사유·일시정지 시각·재설정 예정이 한 줄에 다 선다(사람이 /status만 보고 상황을 안다).
 *   ② 재설정을 모르면 "미상" — 지어내지 않는다(D10).
 *   ③ "고장이 아닙니다"가 카드에 있다(D10의 핵심 메시지 — 없으면 사람이 러너를 의심한다).
 *   ④ [재개] 버튼이 있고, 처리 중(busy)이면 disabled다(두 번 눌러 두 번 NOTIFY 하지 않게).
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PausedNotice, pausedStamp } from "@/app/status/note-policy";

const render = (over: Partial<React.ComponentProps<typeof PausedNotice>> = {}) =>
  renderToStaticMarkup(
    <PausedNotice
      pausedReason="limit:claude"
      pausedAt="2026-09-19T18:40:00.000Z"
      resetAt={null}
      busy={false}
      onResume={() => {}}
      {...over}
    />,
  );

describe("pausedStamp", () => {
  it("ISO → MM-DD HH:mm(UTC 고정 — 스탬프가 회차마다 흔들리면 못박을 수 없다)", () => {
    expect(pausedStamp("2026-09-19T18:40:00.000Z")).toBe("09-19 18:40");
  });
  it("없거나 깨진 값은 '미상'", () => {
    expect(pausedStamp(null)).toBe("미상");
    expect(pausedStamp("나중에")).toBe("미상");
  });
});

describe("PausedNotice", () => {
  it("사유·일시정지 시각·재설정 미상·'고장이 아닙니다'·[재개]가 한 카드에 선다", () => {
    const html = render();
    expect(html).toContain("한도로 일시정지");
    expect(html).toContain("limit:claude");
    expect(html).toContain("09-19 18:40");
    expect(html).toContain("재설정 예정 미상");
    expect(html).toContain("고장이 아닙니다");
    expect(html).toContain(">재개<");
  });

  it("재설정 시각을 알면 그 값이 뜬다(미상 대신)", () => {
    const html = render({ resetAt: "2026-09-20T03:00:00.000Z" });
    expect(html).toContain("재설정 예정 09-20 03:00");
    expect(html).not.toContain("재설정 예정 미상");
  });

  it("처리 중이면 [재개]가 disabled — 두 번 눌러 NOTIFY를 두 번 보내지 않는다", () => {
    expect(render({ busy: true })).toContain("disabled");
    expect(render({ busy: false })).not.toContain("disabled");
  });
});
```

`tests/home/note-policy-options.test.ts` 말미에 추가:

```ts
/**
 * "지금 실행" 문구(§7.10) — 러너가 상주 데몬이 되면서(T9) 실제로 즉시 실행된다. 문구는 여기서
 * 먼저 고친다: 화면이 "최대 60분"이라고 말하는 동안 사람은 버튼을 누르고도 기다리지 않는다.
 * 옵션 배열과 같은 이유로 여기 있다 — 화면 문자열은 tsc가 지키지 못한다.
 */
describe("note-policy 실행 문구", () => {
  it("'즉시'라고 말하고 '60분'은 더 말하지 않는다", () => {
    expect(RUN_NOW_HINT).toContain("즉시");
    expect(RUN_NOW_HINT).not.toContain("60분");
  });
});
```

import 갱신: `import { CODEX_MODEL_OPTIONS, PROVIDER_OPTIONS, RUN_NOW_HINT } from "@/app/status/note-policy";`

```bash
npx vitest run tests/home/note-policy-paused-render.test.tsx tests/home/note-policy-options.test.ts --maxWorkers=4
# 기대: 실패 — PausedNotice·pausedStamp·RUN_NOW_HINT 미존재
```

---

- [ ] **Step 20: 구현 — `src/app/status/note-policy.tsx`**

1. 머리 주석의 "지금 실행" 설명 두 줄을 치환:

```tsx
// F-2 §Task3 — "노트 배치 정책" 블록. 웹은 DB 한 행(note_run_policy)만 바꾸고, CLI 러너가 그것을
// 읽어 판단한다(OS 스케줄러는 손대지 않음 — §Plan Why). 2026-09-19(인박스 여정 §7·§8): 러너가 상주
// 데몬이 되면서 "지금 실행"은 다음 틱이 아니라 **즉시**가 됐고(문구는 T8, 실제 즉시화는 T9), 한도는
// 일반 실패와 갈라져 이 카드 맨 위의 일시정지 알림 + [재개]로 다뤄진다(blocked ≠ failed).
```

2. import 갱신:

```tsx
import { policySavePayload, shouldRunNow, type NoteRunPolicy } from "@/notes/run-policy";
import { requestRunNow, resumeRun, savePolicy, type PolicyPauseJson } from "@/notes/policy-client";
```

3. `type Policy` 치환:

```tsx
// 한도 3컬럼은 GET 응답에 늘 실리지만(서버 행 그대로) 옛 응답·초기화 직후를 견디도록 Partial이다.
type Policy = NoteRunPolicy & Partial<PolicyPauseJson> & { updatedAt?: string };
```

4. `MODEL_OPTIONS` 위에 추가:

```tsx
/** "지금 실행" 안내 한 원천(§7.10) — 버튼 title·안내문·누른 뒤 메시지가 같은 말을 해야 한다. */
export const RUN_NOW_HINT = "시간 창을 무시하고 즉시 1회 실행합니다";

/** ISO → "MM-DD HH:mm"(UTC 고정). 스탬프가 로캘·타임존을 타면 테스트가 못박을 수 없고, 사람이
 *  보는 값도 기기마다 달라진다. 값이 없거나 깨졌으면 "미상" — 지어내지 않는다(D10). */
export function pausedStamp(iso: string | null): string {
  if (!iso) return "미상";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "미상" : d.toISOString().slice(5, 16).replace("T", " ");
}

/**
 * 한도 일시정지 알림(§8.4) — 정책 카드 **맨 위**에 선다.
 *
 * 왜 상태 한 줄이 아니라 카드인가: "고장이 아니라 한도다"라는 사실과 "[재개] 한 번이면 이어진다"는
 * 출구가 같은 자리에 있어야 사람이 러너 로그를 뒤지지 않는다(D10 — 자동 재개가 없는 대신 출구가
 * 눈에 보여야 한다). props만 받는 이유는 테스트다(NotePolicy 본체는 useEffect fetch라 정적 렌더가
 * "불러오는 중"에서 멈춘다 — tests/home/note-policy-paused-render.test.tsx).
 */
export function PausedNotice(props: {
  pausedReason: string;
  pausedAt: string | null;
  resetAt: string | null;
  busy: boolean;
  onResume: () => void;
}) {
  return (
    <div style={{
      display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, marginBottom: 10,
      padding: "0.5rem 0.7rem", borderRadius: 8,
      border: "1px solid var(--accent-teal)", background: "var(--surface)",
    }}>
      <span style={{ fontSize: 13, color: "var(--text)" }}>
        한도로 일시정지 — {props.pausedReason} · {pausedStamp(props.pausedAt)}
        {" · "}재설정 예정 {pausedStamp(props.resetAt)} · 고장이 아닙니다
      </span>
      <button
        onClick={props.onResume}
        disabled={props.busy}
        title="일시정지를 풀고 러너를 깨웁니다(백로그부터 이어갑니다)"
        style={{
          fontSize: 12, padding: "0.3rem 0.8rem", borderRadius: 6,
          border: "1px solid var(--accent-teal)", background: "var(--surface)",
          color: "var(--accent-teal)", cursor: props.busy ? "default" : "pointer", fontWeight: 600,
        }}
      >
        재개
      </button>
    </div>
  );
}
```

5. `runNow`의 성공 메시지 치환:

```tsx
        setMsg(`${RUN_NOW_HINT} — 러너가 곧바로 받습니다.`);
```

6. `runNow` 다음에 `resume` 핸들러 추가:

```tsx
  async function resume() {
    if (!policy || saving) return;
    setSaving(true);
    setMsg(null);
    const before = policy;
    // 낙관 갱신 — 누른 즉시 카드가 사라진다(응답이 오면 서버 값으로 덮고, 실패하면 되돌린다).
    setPolicy({ ...policy, pausedReason: null, pausedAt: null, resetAt: null });
    try {
      const res = await resumeRun();
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setPolicy(before);
        setMsg(`재개 실패: ${data.error ?? res.status}`);
      } else {
        setPolicy(data);
        setMsg("재개했습니다 — 러너가 백로그부터 이어갑니다.");
        router.refresh();
      }
    } catch (e) {
      setPolicy(before);
      setMsg(`오류: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  }
```

7. JSX 바깥 `<div …>` 여는 태그 **바로 다음**(statusLine div 앞)에 삽입:

```tsx
      {policy.pausedReason && (
        <PausedNotice
          pausedReason={policy.pausedReason}
          pausedAt={policy.pausedAt ?? null}
          resetAt={policy.resetAt ?? null}
          busy={saving}
          onResume={resume}
        />
      )}
```

8. "지금 실행" 버튼의 `title` 치환: `title={RUN_NOW_HINT}`.

9. 말미 안내문 첫 문장 치환:

```tsx
        "지금 실행"은 {RUN_NOW_HINT.replace(/합니다$/, "라는 요청입니다")} — 러너가 상주하며 곧바로 받습니다.
```

> 위 한 줄이 어색하면 `"지금 실행"은 시간 창을 무시하고 즉시 1회 실행하라는 요청입니다.`로 그냥 적어도 된다 — **"60분"이라는 말이 남지 않는 것**만 지킨다(Step 19 핀).

```bash
npx vitest run tests/home --maxWorkers=4   # 기대: 전부 초록
npx tsc --noEmit -p .                       # 기대: 오류 0
```

---

- [ ] **Step 21: 전량 검증 · 커밋 D**

```bash
npx tsc --noEmit -p .                             # 기대: 오류 0
npx vitest run --maxWorkers=4 2>&1 | tail -8      # 기대: 전량 초록(N0 + 신규)
# 검문 3줄
grep -rn "60분" src/app/status/note-policy.tsx    # 기대: 0건("지금 실행" 문구 정리 확인)
grep -rn "classifyProviderFailure\|LIMIT_KEYWORDS" src scripts | grep -v "llm-limit.ts"   # 기대: 0건(판정 한 원천)
grep -rn "pg_notify" src | grep -v "notify.ts"    # 기대: 0건(NOTIFY 한 자리)
grep -rn "emptyPassDTally\|ingestPassD\|runPassD" scripts src   # 기대: 0건(T7 개명 뒤 이름만 남는다)
grep -n "BlockedSignal\|LimitError" src/ops/job-runs.ts         # 기대: recordRun catch에 두 갈래가 함께 보인다(T9가 덮지 않을 3갈래 최종형)
git status --short                                # .claude/·storage/·output/·.superpowers/ 가 스테이지에 없는지
git add scripts/note-run.ts src/ops/job-runs.ts src/app/api/notes/policy/logic.ts \
        src/app/api/notes/policy/route.ts src/notes/policy-client.ts src/app/status/note-policy.tsx \
        tests/ops/job-runs.test.ts tests/api/notes-policy-validate.test.ts \
        tests/notes/policy-client.test.ts tests/home/note-policy-paused-render.test.tsx \
        tests/home/note-policy-options.test.ts
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T8-4.txt <<'EOF'
feat(notes): blocked != failed — 한도면 정책 일시정지·회차 blocked 종결·/status [재개]

인박스 여정 스펙 §8.3~§8.5 + §7.10 문구. 러너가 LimitError를 만나면 정책을
일시정지하고 그 회차를 job_runs.status='blocked'로 닫는다.

남은 대상을 시도하지 않는다. 다음 것도 같은 한도에 걸리고, 그만큼 이력이 거짓
실패로 채워진다 — 08-06 자정 회차의 실패 18건이 정확히 그 모습이었다(한도 한 번을
18개의 고장으로 적어 둔 이력은 다음 사람에게 아무것도 못 말한다).

BlockedSignal이 summary를 들고 오는 이유는 {error} 덮어쓰기를 피하려는 것이다.
한도 전까지 몇 편을 끝냈는지가 사라지면 그 회차 논문 3편이 이력에서 통째로
안 보인다. recordRun의 catch는 이제 3갈래다: BlockedSignal(신호 집계 보존) →
LimitError(일반 {error} 요약) → 그 밖(failed). 앞 둘은 status='blocked'이고,
LimitError 갈래는 BlockedSignal 없이 예외를 올리는 T9 데몬 루프를 위한 선제
배치다(그 갈래의 핀은 T9가 더한다 — 이 커밋이 형태를 먼저 고정해 T9가 덮지
않게 한다).

시작 시 paused면 job_runs도 남기지 않고 조용히 끝내며, runNowRequested도
소비하지 않는다. 재개가 먼저이기 때문이다(자동 재개 없음 — D10). 소비해 버리면
사람이 [재개]를 누른 뒤 "지금 실행"을 다시 눌러야 한다.

/status 정책 카드 맨 위에 일시정지 알림이 선다: 사유·일시정지 시각·재설정 예정
(모르면 "미상" — 지어내지 않는다)·"고장이 아닙니다"·[재개]가 한 줄에 있어야
사람이 러너 로그를 뒤지지 않는다. "지금 실행" 문구는 RUN_NOW_HINT 한 원천으로
모으고 "최대 60분" 표현을 없앴다(실제 즉시화는 T9 데몬).

이월: runVerify(V 큐)는 던지지 않는 계약이라 그 안의 LimitError를 삼킨다 —
V 회차의 한도는 blocked가 아니라 failedV로 남는다. T9에서 runVerify 계약과
함께 판단한다.

검증: npx tsc --noEmit -p . 오류 0 · npx vitest run --maxWorkers=4 전량 초록
(수치는 Step 21 실측으로 이 줄을 채운다).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T8-4.txt
```

> 마지막 "검증:" 줄의 수치는 Step 21에서 실제로 본 값(테스트 파일 수·통과 수)으로 바꿔 적는다 — 커밋 전에 채우고, 채우지 못했으면 그 줄을 지운다(지어내지 않는다).

---

**이 태스크가 T9에 넘기는 것:** `notifyNoteRunner(db, payload)`(채널·페이로드 한 자리) · `policy.pausedReason`이 서 있으면 실행하지 않는다는 러너 규약(데몬은 이 자리를 "대기"로 바꾼다 — `main()` 1-b 블록을 **옮기되 지우지 않는다**: `shouldRunNow`는 `pausedReason`을 보지 않는다) · `BlockedSignal`(데몬 루프도 같은 신호로 회차를 닫는다) · `asLimitError`/`decideAfterFailure`(planNextWork가 blocked 뒤 상태를 정할 때 쓰는 같은 판정) · `recordRun` catch의 **3갈래 최종형**(T9는 `LimitError` 갈래의 테스트만 더하고 코드는 덮지 않는다) · `blockOn` 헬퍼와 두 루프의 `LimitError` 갈래(데몬 루프로 옮겨 가되 사라지지 않는다) · `RUN_NOW_HINT`(§7.10 문구 한 원천 — T9는 이 **상수 값만** 고치고 `title`·안내문에 리터럴을 되돌리지 않는다).

**T9가 건드리되 이 태스크가 만들지 않은 것:** `scripts/note-run.ts`의 `CLAUDE_CALL_TIMEOUT_MS` import 줄(`@/notes/note-run-guard`) — 선언 이동(`src/notes/llm-provider.ts`)과 `note-run-guard.ts` 폐지는 전부 T9 몫이고 T8은 이 줄에 손대지 않는다.

**이월(기록):** `runVerify`(V 큐)가 예외를 삼키는 계약이라 V 회차의 한도는 blocked가 되지 않는다 — T9에서 `runVerify` 계약과 함께 판단한다.


---

### Task 9: 러너 상주 데몬(advisory lock · LISTEN/NOTIFY · 기동 복구 · 30초 안전망) · 대상 조건 · 스케줄러 (데몬·D9·D11·D13②③)

스펙 §7 전부 + §3.3(노트 대상 조건) + §11 "데몬" 항. 전제: **T1**(상수 `NOTE_RUNNER_LOCK_KEY`·`NOTE_RUNNER_CHANNEL`·`NOTE_RUNNER_SAFETY_POLL_MS`·`JOB_RUN_STATUSES`·`jobRuns.status`·`noteRunPolicy.pausedReason/pausedAt/resetAt`) · **T7**(이름 정리 — `--stage note|suggest|enrich|verify|all`) · **T8**(`LimitError`·`classifyProviderFailure`·`pausePolicy`·`resumePolicy`·`notifyNoteRunner`(`src/notes/notify.ts`)·paused면 `--once` 종료 규칙)이 **모두 끝나 있다**.

이 태스크가 바꾸는 것은 "언제 깨우나"의 주인이다. 지금은 OS가 60분마다 프로세스를 띄우고 러너가 `job_runs` 미완 행으로 동시 실행을 추측했다(`noteRunStaleMsFor`의 예산 기반 좌초 창). 앞으로는 프로세스가 상주하고 잠금이 **세션에 붙으며**(연결이 끊기면 커널이 자동 해제 — 추측이 사라진다), 깨우기는 `LISTEN note_runner` + 30초 폴링 안전망이 한다(사이드 프로젝트 패턴 D13② — `RealtimeEventWorld/youtube_watch/app.py:1372-1383`의 `_JOB_WAKE.wait(1.0)` 루프와 같은 골격: 이벤트로 즉시 깨되 폴링이 유실을 덮는다).

> **제약(공통 브리프 요약):** `claude -p`·codex 실행 금지(실측은 코디네이터) · 실DB 쓰기 금지·마이그레이션 적용 금지 · dev 서버 재시작 금지 · 실 네트워크 금지 · `.claude/`·`storage/`·`output/`·`.superpowers/` 커밋 금지 · `git add`는 **경로 열거**(디렉터리 통째 금지) · 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`(`git commit -F <파일>`, BOM 금지) · 전량 vitest는 `--maxWorkers=4` · ARCHITECTURE.md 무접촉(T10 소유) · **데몬을 실제로 띄우지 않는다**(`npm run notes:run` 실행 금지 — 실DB 잠금·LLM 호출이 붙는다. 실측은 코디네이터).
>
> **완료 조건:** `npx tsc --noEmit -p .` 0 오류 · `npx vitest run --maxWorkers=4` 전량 초록 · `src/notes/note-run-guard.ts`·`tests/notes/note-run-guard.test.ts` 삭제 후 `grep -rn "note-run-guard\|noteRunStaleMsFor\|NOTE_RUN_STALE" src scripts tests` → 주석 포함 0건 · `grep -rn "IntervalMinutes" scripts/register-task.ps1` → 0건 · 커밋 5개(아래 Step별) · 자리표시자 잔여 0.

---

**Files:**

- Create: `src/notes/note-runner-loop.ts`(Step 2 — `startSafetyPoll`은 Step 2-b) · `src/notes/daemon-startup.ts`(Step 5) · `src/notes/run-opts.ts`(Step 6) · `tests/notes/note-runner-loop.test.ts`(Step 1 + Step 2-b 안전망 타이머 목) · `tests/notes/daemon-startup.test.ts`(Step 5) · `tests/notes/run-opts.test.ts`(Step 6) · `tests/ingest/queue-notify.test.ts`(Step 7) · `tests/api/notes-policy-run-now.test.ts`(Step 8)
- Delete: `src/notes/note-run-guard.ts` · `tests/notes/note-run-guard.test.ts`(Step 9 — advisory lock이 대체)
- Modify: `src/notes/select-targets.ts`(Step 3 — `candidates`의 `eq(papers.mapStatus,"active")` → `ne(...,"shelved")`) · `src/notes/run-policy.ts`(Step 3 — `inWindow` export + `inPolicyWindow` 신설) · `src/ops/job-runs.ts`(Step 4 — `abortUnfinishedRuns`·`recordRun`의 blocked 매핑) · `src/notes/llm-provider.ts`(Step 9 — `CLAUDE_CALL_TIMEOUT_MS` 이주) · `src/ingest/queue.ts`(Step 7 — `paper_ready` NOTIFY) · `src/app/api/notes/policy/logic.ts`·`route.ts`(Step 8 — `applyPolicyPatch`) · `scripts/note-run.ts`(Step 9 — 데몬 모드·`--once`) · `scripts/register-task.ps1`(Step 10) · `src/app/status/note-policy.tsx`(Step 10 — 문구)
- Test(수정): `tests/notes/select-targets.test.ts`(Step 3 — `mapStatus` 케이스 3건 추가) · `tests/notes/run-policy.test.ts`(Step 3 — `inPolicyWindow` describe 추가) · `tests/ops/job-runs.test.ts`(Step 4 — `abortUnfinishedRuns` describe 추가)

**Interfaces:**

- Consumes(T1): `NOTE_RUNNER_LOCK_KEY`·`NOTE_RUNNER_CHANNEL`·`NOTE_RUNNER_SAFETY_POLL_MS`·`jobRuns.status`·`noteRunPolicy.pausedReason` (모두 `@/db/schema`).
- Consumes(T8): `LimitError`(`@/notes/llm-limit`) · `pausePolicy`(`@/notes/policy-store`) · `notifyNoteRunner(db, payload)`(`@/notes/notify`).
- Produces:
  ```ts
  // src/notes/note-runner-loop.ts (순수 — DB·타이머·프로세스 무접촉)
  export type LoopSignal = "paper_ready" | "run_now" | "resume" | "tick";
  export type LoopState = { paused: boolean; backlog: number; signal: LoopSignal | null; inWindow: boolean };
  export type LoopAction = { kind: "wait" } | { kind: "drain_notes" } | { kind: "drain_batch" } | { kind: "drain_all" };
  export function planNextWork(s: LoopState): LoopAction;
  export function mergeSignal(cur: LoopSignal | null, next: LoopSignal): LoopSignal;
  export function parseNotifyPayload(payload: string): LoopSignal | null;
  export type SafetyPoll = { stop: () => void };
  export function startSafetyPoll(fn: () => void, ms: number, onError?: (e: unknown) => void): SafetyPoll;

  // src/notes/daemon-startup.ts (I/O는 전부 주입 — 목 테스트용)
  export type DaemonStartupDeps = {
    tryLock: () => Promise<boolean>;
    notifyRunNow: () => Promise<void>;
    abortUnfinishedRuns: () => Promise<number>;
    loadPaused: () => Promise<boolean>;
    log: (msg: string) => void;
  };
  export type DaemonStartupResult = { ok: false; reason: "locked" } | { ok: true; aborted: number; paused: boolean };
  export async function runDaemonStartup(d: DaemonStartupDeps): Promise<DaemonStartupResult>;

  // src/notes/run-opts.ts (§7.7 설정 스냅샷 — 논문 단위로 읽는 한 객체)
  export type RunOpts = { provider: LlmProvider; fallback: boolean; model: string | null; codexModel: string | null; effort: string | null };
  export function runOptsFromPolicy(p: NoteRunPolicy): RunOpts;

  // src/ops/job-runs.ts
  export const ABORTED_RUN_SUMMARY = { reason: "runner restarted" };
  export async function abortUnfinishedRuns(db: Db): Promise<number>;

  // src/notes/run-policy.ts
  export function inWindow(startHour: number, endHour: number, hour: number): boolean;   // private → export
  export function inPolicyWindow(p: NoteRunPolicy, now: Date): boolean;

  // src/ingest/queue.ts
  export type QueueDeps = { notify?: (db: Db, payload: string) => Promise<void> };
  export async function runNextJob(db: Db, registry?: StepRegistry, deps?: QueueDeps): Promise<boolean>;

  // src/app/api/notes/policy/logic.ts
  export async function applyPolicyPatch(db: Db, patch: PolicyPatch, deps?: { notify?: (db: Db, payload: string) => Promise<void> }): Promise<StoredPolicy>;
  ```
- 소비자 없음(다음 태스크는 T10 문서뿐). 러너 프로세스 계약(잠금 키·채널·안전망 주기)은 T1 상수가 원천이다.

---

- [ ] **Step 0: 기준선 실측 + T7 개명 심볼 확인(코드 작성 전 필수)**

이 절의 코드는 **T7이 확정한 최종 이름**으로 적혀 있다(RULINGS R7 — T7 개명 표가 정본). 아래 grep은 그 이름을 정하는 자리가 아니라 **T7 커밋이 리포에 다 들어왔는지** 보는 확인이다: 어긋나는 줄이 나오면 이 절의 코드를 고치지 말고 **T7이 덜 끝난 것**으로 보고 멈춘 뒤 보고한다(여기서 구 이름으로 되돌려 적으면 T7의 트립와이어와 이 절이 영구히 갈린다).

이 절이 쓰는 이름(전부 T7 최종형): `selectNoteTargets`·`selectSuggestTargets`·`selectTargetsForMode`·`STAGE_MODES`/`StageMode`/`parseStageMode`(기본값 `"all"`)·`loadSuggestInput`·`runNote`/`runSuggest`(러너 지역)·`runEnrich`/`emptyEnrichTally`/`addEnrichResult`/`addEnrichFailure`/`enrichDoneLine`·`paperNotes.suggestVersion`·`jobs[].stages: "note" | "note_suggest" | "suggest"`. **개명 대상이 아니라 구 이름이 정답인 것**: `emptyPassVTally`·`passVDoneLine`·`countVerifyTargets`·`runVerify`·`providerLabel`·`CLI_DEFAULT`·`NoteRunSummary`·`selectEnrichTargets`/`EnrichTarget`·`ModeTargets.aTargets/bTargets/dTargets`·요약 jsonb 키 `pass`·`doneA`/`doneB`.

```bash
git branch --show-current                     # 기대: 이 사이클의 작업 브랜치(master면 중단·보고)
git status --short                            # 타 세션 미커밋 변경 확인(있으면 그 파일 무접촉)
npx tsc --noEmit -p .                         # 기대: 0 오류
npx vitest run --maxWorkers=4 2>&1 | tail -5  # 기준선 테스트 수 N0을 기록
# ── 개명 확인(왼쪽이 이 절이 쓰는 이름) ──
grep -n "export" src/notes/select-targets.ts | head -20     # selectNoteTargets · selectSuggestTargets · selectTargetsForMode · ModeTargets 필드명(aTargets/bTargets/dTargets?)
grep -n "export" src/notes/stage-mode.ts                    # STAGE_MODES · StageMode · parseStageMode (값에 "all"·"note"·"suggest"가 있는지)
grep -n "export" src/notes/run-enrich.ts | head -20         # runEnrich · emptyEnrichTally · addEnrichResult · addEnrichFailure · enrichDoneLine
grep -n "export" src/verify/run-verify.ts | head -20        # runVerify · countVerifyTargets · emptyPassVTally · passVDoneLine
grep -n "export" src/notes/suggest-input.ts                 # loadSuggestInput · SuggestInput
grep -rn "ingestNote\|ingestSuggestions\|parseNoteOutput\|buildNotePrompt\|buildSuggestPrompt" src/notes | head
grep -n "pass\|stage" src/ops/job-runs.ts | grep -n "NoteRunSummary" -A 3   # summary 키는 `pass`(R8 — jsonb 키 유지)
grep -n "function runNote\|function runSuggest\|providerLabel\|CLI_DEFAULT" scripts/note-run.ts   # Step 9c가 쓰는 러너 지역 심볼
# ── T8이 이미 해 둔 자리(중복 구현 금지) ──
grep -rn "LimitError\|pausePolicy\|resumePolicy" src/notes/policy-store.ts src/notes/llm-limit.ts scripts/note-run.ts | head -20
grep -rn "resume" src/app/api/notes/policy/ | head          # resume 처리가 logic.ts인지 route.ts인지
grep -n "BlockedSignal\|blocked" src/ops/job-runs.ts        # T8의 BlockedSignal 갈래가 보여야 한다 — Step 4b는 그 아래에 LimitError 갈래만 **더한다**
grep -n "pausedReason" scripts/note-run.ts                  # T8 Step 16 (4)의 일시정지 가드 블록 — Step 9c가 runOnce로 그대로 옮긴다
grep -n "RUN_NOW_HINT" src/app/status/note-policy.tsx       # T8이 세운 문구 한 원천 — Step 10b는 값만 고친다
cat src/notes/notify.ts                                     # notifyNoteRunner 시그니처(db, payload)
```

기록 형식(커밋 A 메시지 본문에 그대로 싣는다 — 전부 일치가 기대값이고, 어긋난 항목이 있으면 그 줄만 사실대로 고쳐 적는다):
`T7 개명 확인: selectNoteTargets ✓ · selectSuggestTargets ✓ · ModeTargets.aTargets/bTargets/dTargets ✓(개명 대상 아님) · parseStageMode 기본 "all" ✓ · emptyEnrichTally ✓ · emptyPassVTally ✓(개명 대상 아님) · summary 키 pass ✓ · recordRun BlockedSignal 갈래 있음(T8) — LimitError 갈래만 Step 4b에서 추가`.

---

- [ ] **Step 1: 실패 테스트 — `planNextWork` 표 · `mergeSignal` · `parseNotifyPayload`**

`tests/notes/note-runner-loop.test.ts` 신설.

```ts
/**
 * T9 — 데몬 루프의 "다음에 무엇을 할까"(스펙 §7.4·§7.5·§8.3). 실제 LISTEN·타이머·DB는 여기 없다:
 * 상주 프로세스는 테스트가 들어갈 수 없는 자리라(그래서 종전 러너의 좌초 창 산식도 note-run-guard.ts로
 * 떼어 냈다) 판단만 순수 함수로 뽑아 표로 못박는다. 배선(잠금·LISTEN·타이머)은 코디네이터 실측.
 */
import { describe, it, expect } from "vitest";
import {
  planNextWork, mergeSignal, parseNotifyPayload,
  type LoopState, type LoopAction, type LoopSignal,
} from "@/notes/note-runner-loop";

/** 기본 상태 = 깨어 있고·백로그 없고·신호 없고·창 밖(= 아무것도 안 할 상태). */
const S = (p: Partial<LoopState> = {}): LoopState =>
  ({ paused: false, backlog: 0, signal: null, inWindow: false, ...p });

describe("planNextWork — 상태 표(스펙 §7.4·§7.5)", () => {
  const table: Array<[string, LoopState, LoopAction["kind"]]> = [
    // 1) 일시정지가 모든 것을 이긴다(§8.3 — 다른 논문을 시도하지 않는다. 자동 재개 없음).
    ["paused: 백로그가 있어도 대기", S({ paused: true, backlog: 5 }), "wait"],
    ["paused: paper_ready가 와도 대기(백로그에 남을 뿐)", S({ paused: true, signal: "paper_ready", backlog: 3 }), "wait"],
    ["paused: 창 안 tick이어도 대기", S({ paused: true, signal: "tick", inWindow: true }), "wait"],
    // 2) run_now = 창 무시 + 배치 1회(지금 의미와 동일 — /status [지금 실행]).
    ["run_now: 창 밖이어도 전량(노트+배치)", S({ signal: "run_now" }), "drain_all"],
    ["run_now: 창 안이어도 전량", S({ signal: "run_now", inWindow: true }), "drain_all"],
    ["run_now: 백로그가 있어도 drain_notes가 아니라 전량", S({ signal: "run_now", backlog: 9 }), "drain_all"],
    // 3) 즉시 처리 — note→suggest는 시간 창을 보지 않는다(D9).
    ["paper_ready: 창 밖이어도 노트 처리", S({ signal: "paper_ready" }), "drain_notes"],
    ["resume: 백로그부터 이어간다(§8.4)", S({ signal: "resume" }), "drain_notes"],
    ["백로그>0: 신호가 없어도(30초 안전망) 노트 처리", S({ backlog: 1 }), "drain_notes"],
    ["백로그>0: 창 안 tick보다 노트가 먼저", S({ backlog: 1, signal: "tick", inWindow: true }), "drain_notes"],
    // 4) 배치(enrich·verify)는 창 안 tick에서만.
    ["tick ∧ 창 안: 배치", S({ signal: "tick", inWindow: true }), "drain_batch"],
    ["tick ∧ 창 밖: 대기", S({ signal: "tick", inWindow: false }), "wait"],
    // 5) 그 밖은 대기.
    ["신호 없음·백로그 0: 대기", S(), "wait"],
    ["신호 없음·창 안: 대기(창만으로는 안 돈다 — 틱이 있어야 한다)", S({ inWindow: true }), "wait"],
  ];
  for (const [name, state, expected] of table) {
    it(name, () => { expect(planNextWork(state).kind).toBe(expected); });
  }

  it("입력을 바꾸지 않는다(순수)", () => {
    const state = S({ backlog: 2, signal: "paper_ready" });
    const snapshot = JSON.stringify(state);
    planNextWork(state);
    expect(JSON.stringify(state)).toBe(snapshot);
  });
});

describe("mergeSignal — 처리 중에 겹쳐 온 신호는 센 쪽이 남는다", () => {
  it("첫 신호는 그대로", () => { expect(mergeSignal(null, "tick")).toBe("tick"); });
  it("run_now > resume > paper_ready > tick", () => {
    expect(mergeSignal("tick", "paper_ready")).toBe("paper_ready");
    expect(mergeSignal("paper_ready", "resume")).toBe("resume");
    expect(mergeSignal("resume", "run_now")).toBe("run_now");
  });
  it("약한 신호는 센 신호를 밀어내지 못한다", () => {
    expect(mergeSignal("run_now", "tick")).toBe("run_now");
    expect(mergeSignal("resume", "paper_ready")).toBe("resume");
  });
  it("같은 신호는 그대로(중복 깨우기가 등급을 낮추지 않는다)", () => {
    const s: LoopSignal = "paper_ready";
    expect(mergeSignal(s, s)).toBe("paper_ready");
  });
});

describe("parseNotifyPayload — 채널 note_runner 페이로드(§7.4)", () => {
  it("run_now·resume은 그대로", () => {
    expect(parseNotifyPayload("run_now")).toBe("run_now");
    expect(parseNotifyPayload("resume")).toBe("resume");
  });
  it("paper_ready:<id>는 paper_ready", () => {
    expect(parseNotifyPayload("paper_ready:0f3b1f6a-0000-4000-8000-000000000000")).toBe("paper_ready");
  });
  it("id 없는 paper_ready:는 모른다(오타를 신호로 삼지 않는다)", () => {
    expect(parseNotifyPayload("paper_ready:")).toBeNull();
    expect(parseNotifyPayload("paper_ready")).toBeNull();
  });
  it("모르는 페이로드는 null — 호출부가 로그만 남기고 무시한다", () => {
    expect(parseNotifyPayload("")).toBeNull();
    expect(parseNotifyPayload("tick")).toBeNull();      // tick은 내부 타이머의 것이지 채널 어휘가 아니다
    expect(parseNotifyPayload("RUN_NOW")).toBeNull();
  });
});
```

```bash
npx vitest run tests/notes/note-runner-loop.test.ts --maxWorkers=4
# 기대: 실패 — "Failed to resolve import \"@/notes/note-runner-loop\"" (파일 없음)
```

---

- [ ] **Step 2: 구현 `src/notes/note-runner-loop.ts` → 통과**

```ts
/**
 * T9 — 노트 러너 데몬의 판단 조각(순수). "언제 깨우나"가 OS 틱에서 프로세스 안으로 들어오면서
 * 생긴 상태 기계다: 깨어난 이유(신호)와 지금 사정(일시정지·백로그·시간 창)을 받아 **한 가지 행동**을
 * 돌려준다. DB·타이머·프로세스를 건드리지 않는 이유는 claude-args.ts·run-budget.ts와 같다 —
 * 상주 러너(scripts/note-run.ts)는 import하면 프로세스가 도는 파일이라 테스트가 못 닿는다.
 *
 * 우선순위(스펙 §7.4·§7.5·§8.3)와 그 근거:
 *   1. paused    — 한도 일시정지는 **모든 것을 이긴다**(D10 자동 재개 없음). paper_ready는 백로그에
 *                  남을 뿐이고, 사람이 /status [재개]를 누르면 API가 paused 3컬럼을 비운 **뒤**
 *                  `resume`을 보내므로 여기엔 paused=false로 들어온다(그래서 resume 예외 분기가 없다).
 *   2. run_now   — /status [지금 실행]. 창 무시 + 배치 1회 = 종전 runNowRequested의 뜻 그대로라
 *                  drain_notes가 아니라 drain_all이다(사람이 누른 한 번에 큐가 다 돌아야 한다).
 *   3. paper_ready·resume·백로그 — note→suggest는 **시간 창을 보지 않는다**(D9 즉시 처리).
 *                  백로그>0이 신호 없이도 여기 오는 것이 30초 안전망의 본체다(NOTIFY 유실 복구).
 *   4. tick ∧ 창  — enrich·verify는 예산 배치라 정책 창 안에서만(§7.5).
 *   5. 그 밖      — 대기.
 */

/** 데몬을 깨우는 사유. `tick`만 내부 타이머의 것이고 나머지 셋은 채널 note_runner의 어휘다. */
export type LoopSignal = "paper_ready" | "run_now" | "resume" | "tick";

export type LoopState = {
  paused: boolean;
  /** 지금 처리할 수 있는 논문 수(note 대상 ∪ suggest 대상). 0/양수만 쓰므로 상한은 호출부가 캡한다. */
  backlog: number;
  signal: LoopSignal | null;
  inWindow: boolean;
};

export type LoopAction =
  | { kind: "wait" }
  | { kind: "drain_notes" }   // note→suggest, 창 무시, 논문당 순차
  | { kind: "drain_batch" }   // enrich·verify, 정책 예산대로
  | { kind: "drain_all" };    // 위 둘(창 무시 + 배치 1회)

export function planNextWork(s: LoopState): LoopAction {
  if (s.paused) return { kind: "wait" };
  if (s.signal === "run_now") return { kind: "drain_all" };
  if (s.signal === "paper_ready" || s.signal === "resume" || s.backlog > 0) return { kind: "drain_notes" };
  if (s.signal === "tick" && s.inWindow) return { kind: "drain_batch" };
  return { kind: "wait" };
}

/** 처리 중에 겹쳐 온 신호의 등급. 직렬 루프라 진행 중 신호는 플래그로 모였다가 한 번에 판정된다 —
 *  그때 tick이 run_now를 덮으면 사람이 누른 [지금 실행]이 배치 한 판으로 줄어든다. */
const SIGNAL_RANK: Record<LoopSignal, number> = { run_now: 3, resume: 2, paper_ready: 1, tick: 0 };

export function mergeSignal(cur: LoopSignal | null, next: LoopSignal): LoopSignal {
  return cur === null || SIGNAL_RANK[next] > SIGNAL_RANK[cur] ? next : cur;
}

const PAPER_READY_PREFIX = "paper_ready:";

/** 채널 페이로드 → 신호. 모르는 값은 null(로그만 남기고 무시 — 오타·구버전 송신자를 신호로 삼지 않는다).
 *  `paper_ready:<id>`의 id는 여기서 쓰지 않는다: 어느 논문인지는 선별이 DB로 다시 판단하므로
 *  페이로드의 id를 믿고 그 논문만 처리하면 같은 창에 준비된 다른 논문이 다음 틱까지 밀린다. */
export function parseNotifyPayload(payload: string): LoopSignal | null {
  if (payload === "run_now") return "run_now";
  if (payload === "resume") return "resume";
  if (payload.startsWith(PAPER_READY_PREFIX) && payload.length > PAPER_READY_PREFIX.length) return "paper_ready";
  return null;
}
```

```bash
npx vitest run tests/notes/note-runner-loop.test.ts --maxWorkers=4
# 기대: 23 passed(표 14 + 순수 1 + mergeSignal 4 + parseNotifyPayload 4)
```

---

- [ ] **Step 2-b: 30초 안전망 타이머 목 — `startSafetyPoll`(실패 테스트 → 구현)**

스펙 §11이 "NOTIFY 유실 시 30초 안전망은 타이머 목"을 요구한다. 실 `setInterval` 배선을 러너 안에 두면 그 요구를 영영 못 지키므로(상주 프로세스 파일은 테스트가 못 닿는다 — Step 1 머리주석의 논거), 타이머를 감싸는 **얇은 조각 하나**만 순수 모듈로 내려 가짜 타이머로 못박는다. 러너는 그 조각을 부르기만 한다.

**2-b①. 실패 테스트** — `tests/notes/note-runner-loop.test.ts` 말미(마지막 `});` 다음)에 추가하고, 머리 import 두 줄을 아래로 바꾼다.

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NOTE_RUNNER_SAFETY_POLL_MS } from "@/db/schema";
import {
  planNextWork, mergeSignal, parseNotifyPayload, startSafetyPoll,
  type LoopState, type LoopAction, type LoopSignal,
} from "@/notes/note-runner-loop";
```

```ts
/**
 * 안전망 폴링(스펙 §7.4·§11). LISTEN이 유실되거나 연결이 조용히 끊겨도 백로그가 30초 안에 다시
 * 판정되어야 한다 — 이 그물이 없으면 데몬은 살아 있는데 큐만 쌓이는, 가장 알아채기 어려운 고장이 된다.
 * 진짜 30초를 기다릴 수 없으니 타이머를 목으로 돌린다(vi.useFakeTimers).
 */
describe("startSafetyPoll — NOTIFY 유실을 덮는 30초 그물", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("주기는 NOTE_RUNNER_SAFETY_POLL_MS 한 원천이다(러너에 리터럴 30_000을 적지 않는다)", () => {
    expect(NOTE_RUNNER_SAFETY_POLL_MS).toBe(30_000);
  });

  it("신호가 하나도 안 와도 주기마다 한 번씩 깨운다", () => {
    const fn = vi.fn();
    const poll = startSafetyPoll(fn, NOTE_RUNNER_SAFETY_POLL_MS);
    // 시작하자마자 부르지 않는다 — 기동 직후 백로그 훑기는 호출부가 이미 한 번 했다(§7.3 4단계).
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
```

```bash
npx vitest run tests/notes/note-runner-loop.test.ts --maxWorkers=4
# 기대: 실패 — "startSafetyPoll" is not exported by "@/notes/note-runner-loop"(파일 전체 빨강)
```

**2-b②. 구현** — `src/notes/note-runner-loop.ts` 말미에 추가.

```ts
/** 안전망 폴링 손잡이 — 종료 경로에서 `stop()`을 부른다. */
export type SafetyPoll = { stop: () => void };

/**
 * NOTIFY 유실을 덮는 주기 깨우기(§7.4). `setInterval` 한 줄을 굳이 감싸는 이유는 둘이다.
 *   1. 주기가 상수 한 원천(NOTE_RUNNER_SAFETY_POLL_MS)에서만 오게 한다 — 러너에 리터럴을 적으면
 *      /status 문구·스케줄러 주석과 조용히 갈린다.
 *   2. 콜백이 던져도 타이머가 죽지 않게 한다. DB 일시 장애로 이 그물이 걷히면 데몬은 살아 있는데
 *      백로그만 쌓이는, 로그에도 안 남는 고장이 된다(LISTEN은 이미 끊겼을 수 있다).
 * 시작 직후에는 부르지 않는다 — 기동 직후 백로그 훑기는 호출부가 이미 한 번 했다(§7.3).
 */
export function startSafetyPoll(fn: () => void, ms: number, onError?: (e: unknown) => void): SafetyPoll {
  const id = setInterval(() => {
    try { fn(); } catch (e) { onError?.(e); }
  }, ms);
  return { stop: () => { clearInterval(id); } };
}
```

```bash
npx vitest run tests/notes/note-runner-loop.test.ts --maxWorkers=4
# 기대: 27 passed(Step 1의 23 + 안전망 4)
```

---

- [ ] **Step 3: 노트 대상 조건 `mapStatus <> 'shelved'` + `inPolicyWindow` — 실패 테스트 → 구현 → 커밋 A**

**3a. 실패 테스트 ①** — `tests/notes/select-targets.test.ts`의 `describe("selectNoteTargets", ...)` **말미**(`it("suggestVersion이 낡아도 …")` 다음 줄 — T7 Step 5의 sed가 테스트 이름 문자열까지 바꿔 놓은 T7 뒤의 이름이다 — 그 describe의 닫는 `});` 앞)에 아래를 삽입한다.

```ts
  // 스펙 §3.3 — 입장 대기(pending_entry)도 노트 대상이다. 종전 조건(mapStatus='active')은
  // "분류 확인 전엔 노트가 안 만들어진다"를 뜻했는데(실측 §2), 새 여정은 분류 확인이 곧 입장이라
  // 그 조건을 두면 사람이 카드를 누르기 전까진 즉시 처리(D9)가 영원히 안 일어난다. 빼는 것은 shelved만.
  it("mapStatus pending_entry 논문도 대상이다(입장 대기 ≠ 제외 — D9 즉시 처리)", async () => {
    const [p] = await mkPaper(db, "pending", { mapStatus: "pending_entry" });
    expect((await selectNoteTargets(db, 10)).map((o) => o.id)).toEqual([p.id]);
  });

  it("mapStatus shelved 논문만 제외한다", async () => {
    await mkPaper(db, "shelved", { mapStatus: "shelved" });
    expect(await selectNoteTargets(db, 10)).toEqual([]);
  });

  it("suggest 대상도 같은 조건을 쓴다(후보 질의 공유)", async () => {
    const [p] = await mkPaper(db, "pending", { mapStatus: "pending_entry" });
    await insertNote(p.id, { suggestVersion: "h1-3" });
    expect((await selectSuggestTargets(db, 10)).map((o) => o.id)).toEqual([p.id]);
    const [s] = await mkPaper(db, "shelved", { mapStatus: "shelved" });
    await insertNote(s.id, { suggestVersion: "h1-3" });
    expect((await selectSuggestTargets(db, 10)).map((o) => o.id)).toEqual([p.id]); // shelved는 여전히 빠진다
  });
```

**3b. 실패 테스트 ②** — `tests/notes/run-policy.test.ts` 말미에 추가(import 줄에 `inPolicyWindow`를 더한다).

```ts
// T9 — 데몬은 shouldRunNow 대신 "지금이 배치 창인가"만 따로 묻는다(note·suggest는 창을 안 본다).
// 판정을 여기서 다시 적지 않고 같은 inWindow를 재사용하는 것이 요점이다(규칙 두 벌 금지).
describe("inPolicyWindow — 배치(enrich·verify) 창 판정", () => {
  const P = (start: number, end: number): NoteRunPolicy => ({ ...DEFAULT_POLICY, windowStartHour: start, windowEndHour: end });
  const at = (hour: number) => new Date(2026, 8, 19, hour, 30, 0);

  it("start 포함·end 제외", () => {
    expect(inPolicyWindow(P(0, 8), at(0))).toBe(true);
    expect(inPolicyWindow(P(0, 8), at(7))).toBe(true);
    expect(inPolicyWindow(P(0, 8), at(8))).toBe(false);
  });
  it("자정 넘김(22~6)", () => {
    expect(inPolicyWindow(P(22, 6), at(23))).toBe(true);
    expect(inPolicyWindow(P(22, 6), at(5))).toBe(true);
    expect(inPolicyWindow(P(22, 6), at(12))).toBe(false);
  });
  it("start==end는 24시간 창", () => {
    expect(inPolicyWindow(P(3, 3), at(4))).toBe(true);
  });
  it("enabled·runNowRequested를 보지 않는다(창 판정만 — 그 둘은 호출부의 몫)", () => {
    expect(inPolicyWindow({ ...P(0, 8), enabled: false, runNowRequested: true }, at(3))).toBe(true);
  });
});
```

```bash
npx vitest run tests/notes/select-targets.test.ts tests/notes/run-policy.test.ts --maxWorkers=4
# 기대: select-targets 3건 실패(pending_entry/shelved 케이스가 빈 배열을 받는다) ·
#       run-policy는 import 오류("inPolicyWindow" is not exported)로 파일 전체 실패
```

**3c. 구현** — `src/notes/select-targets.ts`:

```ts
// (import 줄) — eq는 다른 곳에서도 쓰므로 남기고 ne만 더한다
import { and, desc, eq, isNotNull, ne } from "drizzle-orm";
```

`candidates`의 `where` 한 줄과 그 위 도크 한 줄을 치환한다.

```ts
/** 후보 질의 — 노트 대상이 될 수 있는 논문 전량(ready·본문 있음·지도에서 뺀 것 아님) + 노트 상태 좌조인. */
async function candidates(db: Db): Promise<CandidateRow[]> {
  return db
    .select({
      id: papers.id, title: papers.title, fullText: papers.fullText, queueState: papers.queueState,
      createdAt: papers.createdAt, noteId: paperNotes.paperId, noteHash: paperNotes.sourceHash,
      notePv: paperNotes.promptVersion, suggestVersion: paperNotes.suggestVersion,
    })
    .from(papers)
    .leftJoin(paperNotes, eq(paperNotes.paperId, papers.id))
    // 스펙 §3.3: 종전 `mapStatus='active'`는 "입장(분류 확인) 전엔 노트가 없다"를 뜻했다. 새 여정은
    // 분류 확인이 입장을 겸하므로(§4.C) 그 조건을 두면 사람이 카드를 누를 때까지 즉시 처리(D9)가
    // 영영 안 일어난다 — 빼는 것은 사람이 명시로 내린 `shelved`뿐이다. map_status는 not null이라
    // `ne`가 행을 흘리지 않는다(nullable이면 null이 조용히 빠졌을 자리).
    .where(and(eq(papers.status, "ready"), ne(papers.mapStatus, "shelved"), isNotNull(papers.fullText)))
    .orderBy(desc(papers.createdAt));
}
```

`src/notes/run-policy.ts` — `inWindow`를 export하고 정책 래퍼를 잇는다(`shouldRunNow` 본문 무변).

```ts
/** 시간 창 안인지(로컬 시 기준, start 포함·end 제외). start==end면 24시간 창(항상 true).
 *  T9에서 export로 올렸다 — 데몬은 "실행할까"(shouldRunNow) 대신 "지금이 **배치** 창인가"만 묻는데
 *  (note·suggest는 창을 안 본다 — D9), 그 판정을 러너에 다시 적으면 규칙이 두 벌이 된다. */
export function inWindow(startHour: number, endHour: number, hour: number): boolean {
  if (startHour === endHour) return true; // 24시간
  if (startHour < endHour) return hour >= startHour && hour < endHour;
  return hour >= startHour || hour < endHour; // 자정 넘김(예: 22~6)
}

/** 정책 한 행 + 시각 → 배치 창 안인가. enabled·runNowRequested는 보지 않는다(호출부 판단 — 데몬은
 *  planNextWork가, --once는 shouldRunNow가 그 둘을 본다). */
export function inPolicyWindow(p: NoteRunPolicy, now: Date): boolean {
  return inWindow(p.windowStartHour, p.windowEndHour, now.getHours());
}
```

```bash
npx vitest run tests/notes/select-targets.test.ts tests/notes/run-policy.test.ts --maxWorkers=4
# 기대: 전부 통과(select-targets 기존 케이스는 mapStatus:"active" 시드라 그대로 초록)
npx vitest run tests/notes --maxWorkers=4     # 인접 스위트 회귀 확인
```

**3d. 커밋 A**

```bash
mkdir -p .superpowers/sdd/2026-09-19-inbox-journey   # 커밋 메시지 보관처(.superpowers/는 .gitignore 대상 — git add에 넣지 않는다)
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T9-1.txt <<'EOF'
feat(notes): 데몬 루프 판단 조각 + 노트 대상 조건 완화(shelved만 제외)

planNextWork/mergeSignal/parseNotifyPayload를 순수 모듈로 신설한다. 상주 러너는
import하면 프로세스가 도는 파일이라 테스트가 못 닿으므로, "깨어난 이유 → 한 가지 행동"의
판정만 표로 못박는다(스펙 §7.4·§7.5·§8.3). paused가 모든 것을 이기고(D10 자동 재개 없음),
run_now는 창 무시 + 배치 1회(종전 runNowRequested의 뜻 그대로), paper_ready·resume·백로그는
창을 보지 않으며(D9), enrich·verify만 창 안 tick에서 돈다.

노트 대상 조건은 mapStatus='active' → <> 'shelved'(스펙 §3.3). 종전 조건은 "분류 확인 전엔
노트가 안 만들어진다"를 뜻했는데(실측 §2), 새 여정은 분류 확인이 입장을 겸하므로 그 조건이
남으면 즉시 처리가 사람의 클릭을 기다리게 된다.

run-policy의 inWindow를 export하고 inPolicyWindow를 더한다 — 데몬이 창 판정을 다시 적지
않게(규칙 두 벌 금지).

startSafetyPoll은 setInterval을 감싼 얇은 조각이다. 주기를 NOTE_RUNNER_SAFETY_POLL_MS 한
원천에서만 받고, 콜백이 던져도 타이머가 죽지 않게 한다 — DB 일시 장애로 안전망이 걷히면 데몬은
살아 있는데 백로그만 쌓이는, 로그에도 안 남는 고장이 된다(스펙 §11의 "타이머 목" 요구도 이
조각으로 이행한다).

T7 개명 확인: selectNoteTargets ✓ · selectSuggestTargets ✓ · ModeTargets.aTargets/bTargets/dTargets
✓(개명 대상 아님) · parseStageMode 기본 "all" ✓ · emptyEnrichTally ✓ · emptyPassVTally ✓(개명 대상
아님) · summary 키 pass ✓ · recordRun BlockedSignal 갈래 있음(T8) — LimitError 갈래는 다음 커밋.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git add src/notes/note-runner-loop.ts src/notes/select-targets.ts src/notes/run-policy.ts \
        tests/notes/note-runner-loop.test.ts tests/notes/select-targets.test.ts tests/notes/run-policy.test.ts
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T9-1.txt
```

---

- [ ] **Step 4: 기동 복구 — `abortUnfinishedRuns` + `recordRun`의 blocked 매핑(실패 테스트 → 구현 → 커밋 B의 일부)**

**4a. 실패 테스트** — `tests/ops/job-runs.test.ts` 말미에 추가(import 줄에 `abortUnfinishedRuns`·`ABORTED_RUN_SUMMARY`를 더하고, 없으면 `jobRuns`·`createTestDb`도).

```ts
// T9 — 기동 복구(D11·스펙 §7.3). 상주 데몬은 강제 종료를 전제로 산다(RestartCount 999): 살아 있던
// 회차 행은 finished_at null로 남고, 다음 기동이 그것을 'aborted'로 정직하게 닫는다. 실패(failed)와
// 갈라 두는 이유는 뜻이 다르기 때문이다 — 실패는 러너가 본 사실이고, aborted는 아무도 못 본 사실이다.
describe("abortUnfinishedRuns — 좌초 회차 종결", () => {
  it("finishedAt null 행을 aborted·ok=false·사유 요약으로 닫고 건수를 돌려준다", async () => {
    const db = await createTestDb();
    const [stale] = await db.insert(jobRuns).values({ job: "notes" }).returning();
    const [done] = await db
      .insert(jobRuns)
      .values({ job: "notes", ok: true, finishedAt: new Date(), summary: { done: 3 } })
      .returning();

    expect(await abortUnfinishedRuns(db)).toBe(1);

    const [a] = await db.select().from(jobRuns).where(eq(jobRuns.id, stale.id));
    expect(a.status).toBe("aborted");
    expect(a.ok).toBe(false);
    expect(a.finishedAt).not.toBeNull();
    expect(a.summary).toEqual(ABORTED_RUN_SUMMARY);
    expect(ABORTED_RUN_SUMMARY).toEqual({ reason: "runner restarted" });

    // 이미 닫힌 행은 건드리지 않는다 — 과거 이력을 기동이 덧칠하면 /status가 거짓말한다.
    const [d] = await db.select().from(jobRuns).where(eq(jobRuns.id, done.id));
    expect(d.ok).toBe(true);
    expect(d.summary).toEqual({ done: 3 });
  });

  it("미완 행이 없으면 0(기동이 조용하다)", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values({ job: "notes", ok: true, finishedAt: new Date() });
    expect(await abortUnfinishedRuns(db)).toBe(0);
  });

  it("잡 종류를 가리지 않는다(weekly 미완 행도 닫는다)", async () => {
    // 주간 러너가 마침 돌고 있었다면 그 행도 닫히지만, 그 프로세스의 recordRun이 끝나며 같은 id를
    // ok/finishedAt/summary로 다시 UPDATE하므로 자기 치유된다(id 기준 갱신 — recordRun 참조).
    const db = await createTestDb();
    await db.insert(jobRuns).values({ job: "weekly" });
    await db.insert(jobRuns).values({ job: "notes" });
    expect(await abortUnfinishedRuns(db)).toBe(2);
  });
});

// T8이 LimitError를 던져도 recordRun이 'failed'로 닫으면 blocked ≠ failed(D10)가 무너진다.
// 이 describe는 T8 Step 14가 넣은 BlockedSignal describe와 **나란히 산다** — 최종 형태는 세 갈래이고
// (BlockedSignal → 신호 summary 보존 / LimitError → {error} summary / 그 밖 → failed), 앞 둘은 모두
// status='blocked'다. T8 것을 지우면 "막히기 전까지 몇 편 끝냈나"가 이력에서 사라진다.
describe("recordRun — LimitError는 blocked로 닫는다", () => {
  it("LimitError면 status=blocked·ok=false(그 밖의 예외는 failed)", async () => {
    const db = await createTestDb();
    await expect(
      recordRun(db, "notes", async () => { throw new LimitError("claude", null, "usage limit reached"); }),
    ).rejects.toBeInstanceOf(LimitError);
    const [blocked] = await db.select().from(jobRuns);
    expect(blocked.status).toBe("blocked");
    expect(blocked.ok).toBe(false);

    await expect(recordRun(db, "notes", async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    const rows = await db.select().from(jobRuns).orderBy(desc(jobRuns.startedAt));
    expect(rows[0].status).toBe("failed");
  });
});
```

```bash
npx vitest run tests/ops/job-runs.test.ts --maxWorkers=4
# 기대: import 오류("abortUnfinishedRuns" is not exported) — 파일 전체 실패
```

*(Step 0의 grep에서 확인한 대로 `recordRun`의 catch에는 **T8이 넣은 `BlockedSignal` 갈래가 이미 있다**. 4b는 그것을 지우지 않고 그 아래에 `LimitError` 갈래만 더한다.)*

**4b. 구현** — `src/ops/job-runs.ts`:

```ts
// (import) — isNull을 더하고, LimitError를 들인다. BlockedSignal은 **이 파일에서 선언**하므로
//            (T8 Step 15) import하지 않는다.
import { desc, eq, and, isNull } from "drizzle-orm";
import { LimitError } from "@/notes/llm-limit";
```

`recordRun`의 catch를 **세 갈래**로 만든다. T8이 넣은 `BlockedSignal` 갈래가 먼저 오고, 그 아래 `LimitError` 갈래를 더하는 것이 이 Step의 전부다 — `BlockedSignal` 갈래를 `{error}` 요약으로 덮으면 T8이 지킨 "막히기 전까지의 집계"가 사라지고 `tests/ops/job-runs.test.ts`의 T8 핀(`row.summary`가 신호의 집계와 같다)이 빨개진다.

```ts
  } catch (e) {
    // (T8) blocked 신호 — 집계를 들고 온다. 여기서 {error}로 덮으면 이력이 "한도 전에 어디까지 갔나"를 잃는다.
    if (e instanceof BlockedSignal) {
      await db
        .update(jobRuns)
        .set({ ok: false, status: "blocked", finishedAt: new Date(), summary: e.summary })
        .where(eq(jobRuns.id, run.id));
      throw e;
    }
    const message = String(e instanceof Error ? e.message : e).slice(0, 300);
    // (T9) 데몬 루프는 BlockedSignal 없이 LimitError를 그대로 올린다 — 그 회차도 blocked다(D10).
    // blocked ≠ failed: 한도는 "이 회차가 틀렸다"가 아니라 "지금은 아무도 못 돈다"라서 신선도·재시도
    // 판단이 달라진다 — 이력에서 갈라 두지 않으면 사람이 그 차이를 읽을 수 없다.
    const status = e instanceof LimitError ? ("blocked" as const) : ("failed" as const);
    await db
      .update(jobRuns)
      .set({ ok: false, status, finishedAt: new Date(), summary: { error: message } satisfies ErrorRunSummary })
      .where(eq(jobRuns.id, run.id));
    throw e;
  }
```

파일 말미에 추가:

```ts
/** 좌초 회차의 요약 — 사유를 문자열 하나로 못박는다(소비자가 문자열을 지어내지 않게). */
export const ABORTED_RUN_SUMMARY = { reason: "runner restarted" } as const;

/**
 * 기동 복구(D11·스펙 §7.3) — finished_at null 행을 전부 `aborted`로 닫고 건수를 돌려준다.
 *
 * 상주 데몬은 강제 종료를 전제로 산다(스케줄러가 실패 시 1분 뒤 무제한 재시작): 프로세스가 죽으면
 * 그 회차 행은 영영 미완으로 남아 이력·신선도에 구멍을 낸다. 잠금이 advisory lock으로 옮겨간 뒤로
 * 이 행들은 더 이상 "동시 실행 판정"의 재료가 아니므로(연결이 끊기면 커널이 잠금을 푼다), 남은
 * 용도는 정직한 이력뿐이다 — 그래서 추측(좌초 창 산식)이 아니라 사실(닫혔는가)로 닫는다.
 *
 * 잡 종류를 가리지 않는다(스펙 문언 그대로). 마침 돌고 있던 주간 러너의 행까지 닫히지만, 그쪽
 * recordRun이 끝나며 **같은 id**를 ok/finishedAt/summary로 다시 UPDATE하므로 자기 치유된다.
 */
export async function abortUnfinishedRuns(db: Db): Promise<number> {
  const rows = await db
    .update(jobRuns)
    .set({ status: "aborted", ok: false, finishedAt: new Date(), summary: { ...ABORTED_RUN_SUMMARY } })
    .where(isNull(jobRuns.finishedAt))
    .returning({ id: jobRuns.id });
  return rows.length;
}
```

```bash
npx vitest run tests/ops/job-runs.test.ts --maxWorkers=4
# 기대: 전부 통과
```

---

- [ ] **Step 5: 기동 순서 조각 `runDaemonStartup`(실패 테스트 → 구현)**

**5a. 실패 테스트** — `tests/notes/daemon-startup.test.ts` 신설.

```ts
/**
 * T9 — 데몬 기동 순서(스펙 §7.3): 잠금 → 좌초 회차 종결 → 정책(paused면 대기로).
 * I/O를 전부 주입받는 조각이라 실제 연결·LISTEN 없이 순서와 분기를 못박을 수 있다
 * (실 LISTEN·advisory lock은 테스트하지 않는다 — 코디네이터 실측).
 */
import { describe, it, expect, vi } from "vitest";
import { runDaemonStartup, type DaemonStartupDeps } from "@/notes/daemon-startup";

const deps = (over: Partial<DaemonStartupDeps> = {}) => {
  const calls: string[] = [];
  const d: DaemonStartupDeps = {
    tryLock: vi.fn(async () => { calls.push("tryLock"); return true; }),
    notifyRunNow: vi.fn(async () => { calls.push("notifyRunNow"); }),
    abortUnfinishedRuns: vi.fn(async () => { calls.push("abort"); return 0; }),
    loadPaused: vi.fn(async () => { calls.push("loadPaused"); return false; }),
    log: vi.fn(),
    ...over,
  };
  return { d, calls };
};

describe("runDaemonStartup", () => {
  it("잠금 성공 → 좌초 종결 → 정책 로드 순서로 진행한다", async () => {
    const { d, calls } = deps({ abortUnfinishedRuns: vi.fn(async () => 3) });
    const r = await runDaemonStartup(d);
    expect(r).toEqual({ ok: true, aborted: 3, paused: false });
    expect(calls).toEqual(["tryLock", "loadPaused"]); // abort는 override라 calls에 안 실린다
    expect(d.abortUnfinishedRuns).toHaveBeenCalledOnce();
    expect(d.notifyRunNow).not.toHaveBeenCalled();
  });

  it("잠금 실패 → run_now 신호를 보내고 끝난다(수동 실행이 데몬을 깨우는 손잡이 — §7.2)", async () => {
    const { d } = deps({ tryLock: vi.fn(async () => false) });
    const r = await runDaemonStartup(d);
    expect(r).toEqual({ ok: false, reason: "locked" });
    expect(d.notifyRunNow).toHaveBeenCalledOnce();
    // 잠금을 못 쥐었으면 남의 회차를 닫지 않는다 — 살아 있는 데몬의 진행 중 행을 aborted로 덮으면 거짓 이력.
    expect(d.abortUnfinishedRuns).not.toHaveBeenCalled();
    expect(d.loadPaused).not.toHaveBeenCalled();
  });

  it("잠금 실패 + 알림 실패여도 종료 결과는 같다(깨우기는 최선 노력 — 30초 안전망이 덮는다)", async () => {
    const { d } = deps({
      tryLock: vi.fn(async () => false),
      notifyRunNow: vi.fn(async () => { throw new Error("connection lost"); }),
    });
    await expect(runDaemonStartup(d)).resolves.toEqual({ ok: false, reason: "locked" });
  });

  it("정책이 일시정지면 paused=true로 올려 보낸다(대기 상태로 진입 — §8.3)", async () => {
    const { d } = deps({ loadPaused: vi.fn(async () => true) });
    await expect(runDaemonStartup(d)).resolves.toEqual({ ok: true, aborted: 0, paused: true });
  });

  it("좌초 종결이 0건이면 그 로그를 남기지 않는다(조용한 기동)", async () => {
    const { d } = deps();
    await runDaemonStartup(d);
    const lines = (d.log as unknown as { mock: { calls: string[][] } }).mock.calls.map((c) => c[0]);
    expect(lines.some((l) => l.includes("aborted"))).toBe(false);
  });
});
```

```bash
npx vitest run tests/notes/daemon-startup.test.ts --maxWorkers=4
# 기대: 실패 — "Failed to resolve import \"@/notes/daemon-startup\""
```

**5b. 구현** — `src/notes/daemon-startup.ts` 신설.

```ts
/**
 * T9 — 데몬 기동 순서(스펙 §7.3). 잠금 → 좌초 회차 종결 → 정책 로드의 **순서와 분기**만 담고
 * 연결·LISTEN·타이머는 호출부(scripts/note-run.ts)에 남긴다: 그 셋은 프로세스 수명에 묶여 있어
 * 테스트가 못 닿지만, 순서는 틀리면 조용히 망가지는 자리다(잠금을 못 쥐고도 남의 회차를 닫는다든지).
 */
export type DaemonStartupDeps = {
  /** pg_try_advisory_lock(NOTE_RUNNER_LOCK_KEY) — 전용 연결에서. false면 다른 러너가 살아 있다. */
  tryLock: () => Promise<boolean>;
  /** 잠금 실패 시의 손잡이: 수동 실행이 살아 있는 데몬을 깨우고 끝난다(§7.2). */
  notifyRunNow: () => Promise<void>;
  abortUnfinishedRuns: () => Promise<number>;
  /** note_run_policy의 paused_reason이 있는가(§8.3). */
  loadPaused: () => Promise<boolean>;
  log: (msg: string) => void;
};

export type DaemonStartupResult =
  | { ok: false; reason: "locked" }
  | { ok: true; aborted: number; paused: boolean };

export async function runDaemonStartup(d: DaemonStartupDeps): Promise<DaemonStartupResult> {
  if (!(await d.tryLock())) {
    d.log("이미 러너가 살아 있다(advisory lock 획득 실패) — run_now 신호만 보내고 종료");
    // 알림 실패는 종료 사유가 아니다: 데몬의 30초 안전망이 어차피 백로그를 다시 본다(§7.4).
    try { await d.notifyRunNow(); } catch (e) { d.log(`run_now 알림 실패(무시): ${e instanceof Error ? e.message : String(e)}`); }
    return { ok: false, reason: "locked" };
  }
  // 잠금을 쥔 **뒤에만** 남의 행을 닫는다 — 순서가 뒤집히면 살아 있는 데몬의 진행 중 회차를 지운다.
  const aborted = await d.abortUnfinishedRuns();
  if (aborted > 0) d.log(`좌초 회차 ${aborted}건을 aborted로 종결(이전 프로세스가 강제 종료됐다)`);
  const paused = await d.loadPaused();
  if (paused) d.log("정책이 한도로 일시정지 상태 — /status [재개]까지 새 논문을 시도하지 않는다");
  return { ok: true, aborted, paused };
}
```

```bash
npx vitest run tests/notes/daemon-startup.test.ts --maxWorkers=4
# 기대: 5 passed
```

---

- [ ] **Step 6: 설정 스냅샷 `runOptsFromPolicy`(실패 테스트 → 구현 → 커밋 B)**

지금 러너는 provider·model·effort·fallback을 **회차 초에 한 번** 읽는다(`scripts/note-run.ts`의 4번 단계). 회차 = 프로세스였을 땐 그게 곧 "지금 값"이었지만 데몬은 며칠을 산다 — 그대로 두면 /status에서 모델을 바꿔도 다음 재시작까지 안 먹는다. §7.7이 요구하는 단위는 **논문 하나**이므로, 정책 한 행 → 스냅샷 한 객체의 변환을 떼어 테스트 가능한 자리에 둔다.

**6a. 실패 테스트** — `tests/notes/run-opts.test.ts` 신설.

```ts
/**
 * T9 §7.7 — 논문 하나를 시작할 때 읽는 설정 스냅샷. 데몬은 오래 사는 프로세스라 "회차 초 1회"가
 * "며칠 전 값"이 된다. note·suggest 두 호출이 **같은 객체**를 쓰는 것이 요점이다(한 논문의 노트와
 * 제안이 서로 다른 모델로 만들어지면 provenance가 거짓이 된다).
 */
import { describe, it, expect } from "vitest";
import { runOptsFromPolicy } from "@/notes/run-opts";
import { DEFAULT_POLICY } from "@/notes/run-policy";

describe("runOptsFromPolicy", () => {
  it("정책의 다섯 값만 뽑는다(예산·시간 창·runNowRequested는 LLM 호출과 무관)", () => {
    expect(runOptsFromPolicy(DEFAULT_POLICY)).toEqual({
      provider: "claude", fallback: true, model: null, codexModel: null, effort: null,
    });
  });

  it("정책이 바뀌면 스냅샷도 바뀐다", () => {
    expect(runOptsFromPolicy({
      ...DEFAULT_POLICY, provider: "codex", fallback: false, model: "sonnet", codexModel: "gpt-6-astra", effort: "high",
    })).toEqual({ provider: "codex", fallback: false, model: "sonnet", codexModel: "gpt-6-astra", effort: "high" });
  });

  it("호출마다 새 객체다(공유 참조를 뒤에서 고쳐 두 호출이 갈라지지 않게)", () => {
    expect(runOptsFromPolicy(DEFAULT_POLICY)).not.toBe(runOptsFromPolicy(DEFAULT_POLICY));
  });
});
```

```bash
npx vitest run tests/notes/run-opts.test.ts --maxWorkers=4
# 기대: 실패 — "Failed to resolve import \"@/notes/run-opts\""
```

**6b. 구현** — `src/notes/run-opts.ts` 신설.

```ts
/**
 * T9 §7.7 — 한 논문을 도는 동안 고정되는 LLM 설정 스냅샷. `scripts/note-run.ts`에 살던 `RunOpts`
 * 타입을 여기로 옮겨(러너는 import만) 정책 → 스냅샷 변환을 테스트 가능한 자리에 둔다.
 *
 * 왜 논문 단위인가: 데몬은 며칠을 사는 프로세스라 "회차 초 1회"로 읽으면 /status에서 모델을 바꿔도
 * 재시작 전엔 안 먹는다. 반대로 **호출 단위**로 읽으면 한 논문의 note와 suggest가 서로 다른 모델로
 * 만들어질 수 있어 노트 provenance(어느 CLI의 어느 모델이 이 노트를 썼나)가 거짓이 된다.
 */
import type { LlmProvider } from "@/db/schema";
import type { NoteRunPolicy } from "./run-policy";

export type RunOpts = {
  provider: LlmProvider;
  fallback: boolean;
  model: string | null;      // claude 전용(null = CLI 기본 Opus)
  codexModel: string | null; // codex 전용(null = CODEX_DEFAULT_MODEL)
  effort: string | null;     // 두 공급자 공용(null = 플래그 미전달)
};

export function runOptsFromPolicy(p: NoteRunPolicy): RunOpts {
  return { provider: p.provider, fallback: p.fallback, model: p.model, codexModel: p.codexModel, effort: p.effort };
}
```

```bash
npx vitest run tests/notes/run-opts.test.ts tests/ops/job-runs.test.ts tests/notes/daemon-startup.test.ts --maxWorkers=4
# 기대: 전부 통과
```

**6c. 커밋 B**

```bash
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T9-2.txt <<'EOF'
feat(notes): 데몬 기동 복구·설정 스냅샷 조각 — abortUnfinishedRuns·runDaemonStartup·runOptsFromPolicy

상주 데몬은 강제 종료를 전제로 산다(스케줄러가 실패 시 1분 뒤 무제한 재시작). 기동 때
finished_at null 행을 'aborted'로 닫아 이력의 구멍을 메우고(D11·§7.3), 잠금·종결·정책 로드의
순서는 runDaemonStartup으로 떼어 목 테스트한다 — 순서가 뒤집히면 잠금도 못 쥔 채 남의 진행 중
회차를 덮는다.

recordRun은 LimitError를 'blocked'로 닫는다(D10 blocked != failed). 한도는 "이 회차가 틀렸다"가
아니라 "지금은 아무도 못 돈다"라 신선도·재시도 판단이 다르다.

runOptsFromPolicy는 논문 하나가 쓸 설정 스냅샷을 만든다(§7.7). 데몬은 며칠을 사는 프로세스라
회차 초 1회로 읽으면 /status 변경이 재시작 전까지 안 먹고, 호출 단위로 읽으면 한 논문의 note와
suggest가 다른 모델로 만들어져 노트 provenance가 거짓이 된다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git add src/ops/job-runs.ts src/notes/daemon-startup.ts src/notes/run-opts.ts \
        tests/ops/job-runs.test.ts tests/notes/daemon-startup.test.ts tests/notes/run-opts.test.ts
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T9-2.txt
```

---

- [ ] **Step 7: `runNextJob`의 `paper_ready` NOTIFY(실패 테스트 → 구현)**

**7a. 실패 테스트** — `tests/ingest/queue-notify.test.ts` 신설.

```ts
/**
 * T9 §7.8 — 수집 파이프라인이 끝나면 웹 서버가 러너를 **깨우기만** 한다(LLM 호출 없음 — 규율 유지).
 * 조건은 "이 잡을 done으로 닫은 뒤 그 논문에 pending·running 잡이 하나도 없을 때"다: 스텝마다
 * 보내면 한 논문이 여덟 번 깨우고, 아예 안 보내면 30초 안전망까지 기다린다.
 * notify는 주입한다 — 실 NOTIFY는 PGlite에 수신자가 없어 관찰할 수 없고, 관찰하고 싶은 것은
 * "언제 부르는가"라는 조건이지 전송 자체가 아니다.
 */
import { describe, it, expect, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs } from "@/db/schema";
import { runNextJob, type StepRegistry } from "@/ingest/queue";

const noop = async () => {};
const registry = (): StepRegistry => ({
  fetch_pdf: vi.fn(noop), extract: vi.fn(noop), metadata: vi.fn(noop), embed: vi.fn(noop),
  reception: vi.fn(noop), references: vi.fn(noop), graph: vi.fn(noop), cwc: vi.fn(noop),
});

describe("runNextJob — paper_ready NOTIFY(§7.8)", () => {
  it("마지막 잡을 done으로 닫으면 paper_ready:<id>를 보낸다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: p.id, step: "graph" });
    const notify = vi.fn(async () => {});

    expect(await runNextJob(db, registry(), { notify })).toBe(true);
    expect(notify).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith(db, `paper_ready:${p.id}`);
  });

  it("같은 논문에 pending 잡이 남아 있으면 보내지 않는다(스텝마다 깨우지 않는다)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: p.id, step: "embed" });
    await db.insert(ingestJobs).values({ paperId: p.id, step: "reception" });
    const notify = vi.fn(async () => {});

    await runNextJob(db, registry(), { notify });
    expect(notify).not.toHaveBeenCalled();

    // 남은 하나를 마저 돌리면 그때 깨운다.
    await runNextJob(db, registry(), { notify });
    expect(notify).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith(db, `paper_ready:${p.id}`);
  });

  it("다른 논문의 잡은 세지 않는다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({}).returning();
    const [b] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: a.id, step: "graph" });
    await db.insert(ingestJobs).values({ paperId: b.id, step: "graph" });
    const notify = vi.fn(async () => {});

    await runNextJob(db, registry(), { notify });
    expect(notify).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith(db, `paper_ready:${a.id}`);
  });

  it("NOTIFY 실패는 삼킨다 — 잡 처리 결과가 달라지지 않는다(30초 안전망이 덮는다)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: p.id, step: "graph" });
    const notify = vi.fn(async () => { throw new Error("connection lost"); });

    await expect(runNextJob(db, registry(), { notify })).resolves.toBe(true);
    const [job] = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, p.id));
    expect(job.status).toBe("done");
  });

  it("스텝이 실패해 잡이 pending으로 되돌아가면 보내지 않는다(아직 안 끝났다)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: p.id, step: "graph" });
    const r = registry();
    r.graph = vi.fn(async () => { throw new Error("boom"); });
    const notify = vi.fn(async () => {});

    await runNextJob(db, r, { notify });
    expect(notify).not.toHaveBeenCalled();
  });
});
```

```bash
npx vitest run tests/ingest/queue-notify.test.ts --maxWorkers=4
# 기대: 5건 중 4건 실패 — runNextJob이 셋째 인자를 받지 않아 notify가 한 번도 안 불린다
#       (tsc 기준으로는 "Expected 1-2 arguments, but got 3" — vitest는 타입을 보지 않으므로 런타임 실패로 뜬다)
```

**7b. 구현** — `src/ingest/queue.ts`:

```ts
// (import) — inArray를 더하고 notify 기본 구현을 들인다
import { eq, asc, and, lte, inArray } from "drizzle-orm";
import { notifyNoteRunner } from "@/notes/notify";
```

`runNextJob`은 **두 줄만** 고친다(본문 나머지·catch는 무접촉). 시그니처 줄 위에 타입을 하나 세우고, 성공 분기의 `done` UPDATE 바로 다음 줄에 알림 한 줄을 넣는다.

1. `export async function runNextJob(` 선언 **바로 위**에 삽입:

```ts
/**
 * 큐 바깥으로 나가는 부수효과(지금은 러너 깨우기 하나)는 주입한다 — 실 NOTIFY는 테스트에서
 * 수신자가 없어 관찰할 수 없고, 관찰하고 싶은 것은 "언제 부르는가"라는 조건이다.
 */
export type QueueDeps = { notify?: (db: Db, payload: string) => Promise<void> };
```

2. 시그니처 줄 치환(3번째 인자 추가 — 기본값이 있어 기존 호출부는 무변):

```ts
export async function runNextJob(db: Db, registry: StepRegistry = steps, deps: QueueDeps = {}): Promise<boolean> {
```

3. 성공 분기 — `await db.update(ingestJobs).set({ status: "done" }).where(eq(ingestJobs.id, job.id));` **다음 줄**에 한 줄 삽입(같은 문장이 위쪽 은퇴 스텝 분기에도 있으므로 **`try {` 블록 안의 것**을 고른다 — 은퇴 잡은 논문 파이프라인의 완료가 아니다):

```ts
    await notifyPaperReady(db, job.paperId, deps.notify ?? notifyNoteRunner);
```

파일 말미에 추가:

```ts
/**
 * 파이프라인 완료 알림(T9 §7.8) — 이 논문에 pending·running 잡이 하나도 없을 때만 한 번.
 * 스텝마다 보내면 논문 한 편이 여덟 번 깨우고(그때마다 선별 질의가 돈다), 아예 안 보내면 러너의
 * 30초 안전망까지 기다린다. 웹 서버는 여기서도 LLM을 부르지 않는다 — NOTIFY 한 줄이 전부다.
 *
 * 실패는 삼킨다: 깨우기는 최선 노력이고 유실은 안전망이 덮는다. 여기서 던지면 **이미 done으로
 * 닫은** 잡이 catch로 흘러 재시도·failed로 뒤집힌다(부수효과가 본 일을 무르는 최악의 모양).
 */
async function notifyPaperReady(
  db: Db, paperId: string, notify: (db: Db, payload: string) => Promise<void>,
): Promise<void> {
  const rest = await db
    .select({ id: ingestJobs.id })
    .from(ingestJobs)
    .where(and(eq(ingestJobs.paperId, paperId), inArray(ingestJobs.status, ["pending", "running"])))
    .limit(1);
  if (rest.length > 0) return;
  try {
    await notify(db, `paper_ready:${paperId}`);
  } catch (e) {
    console.error("[queue] paper_ready NOTIFY 실패(러너의 30초 안전망이 덮는다)", e);
  }
}
```

```bash
npx vitest run tests/ingest --maxWorkers=4
# 기대: queue-notify 5건 통과 + 기존 queue.test.ts 전량 초록(deps 기본값이라 호출부 무변)
```

---

- [ ] **Step 8: `/api/notes/policy`의 run_now NOTIFY(실패 테스트 → 구현 → 커밋 C)**

**8a. 실패 테스트** — `tests/api/notes-policy-run-now.test.ts` 신설.

```ts
/**
 * T9 §7.8 — /status [지금 실행]은 플래그(run_now_requested=true)와 신호(NOTIFY run_now)를 **둘 다**
 * 남긴다. 신호만 보내면 데몬이 안 떠 있던 사이의 요청이 사라지고(다음 기동이 못 본다), 플래그만
 * 세우면 데몬이 30초 안전망까지 모른다. 데몬은 둘을 같은 뜻으로 소비한다.
 */
import { describe, it, expect, vi } from "vitest";
import { createTestDb } from "../helpers/db";
import { applyPolicyPatch } from "@/app/api/notes/policy/logic";
import { loadOrInitPolicy } from "@/notes/policy-store";

describe("applyPolicyPatch", () => {
  it("runNowRequested=true면 플래그를 세우고 run_now를 보낸다", async () => {
    const db = await createTestDb();
    const notify = vi.fn(async () => {});
    const saved = await applyPolicyPatch(db, { runNowRequested: true }, { notify });
    expect(saved.runNowRequested).toBe(true);
    expect(notify).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith(db, "run_now");
    expect((await loadOrInitPolicy(db)).runNowRequested).toBe(true);
  });

  it("그 밖의 갱신은 러너를 깨우지 않는다(모델만 바꿨는데 회차가 돌지 않게)", async () => {
    const db = await createTestDb();
    const notify = vi.fn(async () => {});
    const saved = await applyPolicyPatch(db, { model: "sonnet", limitPerRun: 3 }, { notify });
    expect(saved.model).toBe("sonnet");
    expect(notify).not.toHaveBeenCalled();
  });

  it("NOTIFY가 실패해도 저장 결과는 돌아온다(플래그가 남아 안전망이 집는다)", async () => {
    const db = await createTestDb();
    const notify = vi.fn(async () => { throw new Error("connection lost"); });
    const saved = await applyPolicyPatch(db, { runNowRequested: true }, { notify });
    expect(saved.runNowRequested).toBe(true);
  });
});
```

```bash
npx vitest run tests/api/notes-policy-run-now.test.ts --maxWorkers=4
# 기대: 실패 — applyPolicyPatch is not exported
```

**8b. 구현** — `src/app/api/notes/policy/logic.ts`. 먼저 상단 import에 세 줄을 더한다(기존 `CODEX_MODELS…` import와 `PolicyPatch` 타입 import 옆).

```ts
import type { Db } from "@/db/client";
import { updatePolicy, type PolicyPatch, type StoredPolicy } from "@/notes/policy-store";
import { notifyNoteRunner } from "@/notes/notify";
```

*(기존 `import type { PolicyPatch } from "@/notes/policy-store";` 줄은 위 한 줄에 합쳐 지운다.)* 그리고 파일 **말미**에 추가(검증 함수 `validatePolicyPatch`는 무변):

```ts
/**
 * 검증 통과한 patch를 **적용**한다 — 저장 + 러너 깨우기(T9 §7.8).
 *
 * route.ts가 아니라 여기 있는 이유: "지금 실행이 무엇을 남기는가"는 데몬과의 계약이고, route는
 * import만으로 Next 런타임을 끌고 오는 파일이라 테스트가 못 닿는다(검증을 이 파일로 뺀 것과 같은 이유).
 * notify는 주입 가능 — 실 NOTIFY는 테스트에 수신자가 없다.
 */
export async function applyPolicyPatch(
  db: Db,
  patch: PolicyPatch,
  deps: { notify?: (db: Db, payload: string) => Promise<void> } = {},
): Promise<StoredPolicy> {
  const saved = await updatePolicy(db, patch);
  if (patch.runNowRequested === true) {
    const notify = deps.notify ?? notifyNoteRunner;
    // 실패를 삼키는 근거: 플래그는 이미 DB에 남았고 데몬은 30초 안전망에서 그것도 읽는다(§7.4).
    try { await notify(db, "run_now"); } catch (e) { console.error("[policy] run_now NOTIFY 실패(플래그는 남는다)", e); }
  }
  return saved;
}
```

`src/app/api/notes/policy/route.ts`의 POST를 한 줄 치환:

```ts
  const policy = await applyPolicyPatch(db, result.patch);
```

와 import를 `import { validatePolicyPatch, applyPolicyPatch } from "./logic";`로. `updatePolicy` import가 남으면 지운다.

> Step 0에서 **T8이 `resume` 처리를 route.ts에 두었다면** 그 호출(`resumePolicy` + resume NOTIFY)도 이 커밋에서 `applyPolicyPatch` 안으로 옮긴다 — "정책 변경이 러너에 무엇을 보내는가"가 두 파일로 갈리면 다음 사람이 한쪽만 고친다. T8이 이미 logic.ts에 두었다면 그 함수에 run_now 분기만 더한다(새 함수를 만들지 않는다).

```bash
npx vitest run tests/api/notes-policy-run-now.test.ts tests/notes/policy-store.test.ts --maxWorkers=4
# 기대: 전부 통과
```

**8c. 커밋 C**

```bash
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T9-3.txt <<'EOF'
feat(ingest,api): 러너 깨우기 배선 — paper_ready·run_now NOTIFY

수집 큐가 논문의 마지막 잡을 done으로 닫으면 paper_ready:<id>를, /status [지금 실행]은
run_now를 채널 note_runner로 보낸다(§7.8). 웹 서버는 여전히 LLM을 부르지 않는다 — NOTIFY 한
줄이 전부다.

조건은 "이 논문에 pending·running 잡이 0"이다: 스텝마다 보내면 논문 한 편이 여덟 번 깨우고,
아예 안 보내면 러너의 30초 안전망까지 기다린다. 전송 실패는 양쪽 다 삼킨다 — 깨우기는 최선
노력이고(안전망이 덮는다) 여기서 던지면 이미 done으로 닫은 잡이 catch로 흘러 뒤집힌다.

[지금 실행]이 플래그와 신호를 둘 다 남기는 이유: 신호만 보내면 데몬이 안 떠 있던 사이의 요청이
사라지고, 플래그만 세우면 데몬이 30초 뒤에야 안다. 데몬은 둘을 같은 뜻으로 소비한다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git add src/ingest/queue.ts src/app/api/notes/policy/logic.ts src/app/api/notes/policy/route.ts \
        tests/ingest/queue-notify.test.ts tests/api/notes-policy-run-now.test.ts
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T9-3.txt
```

---

- [ ] **Step 9: `scripts/note-run.ts` 데몬 모드 + `note-run-guard` 폐지 → tsc → 커밋 D**

이 단계에는 새 테스트가 없다(판단 조각은 Step 1~6에서 전부 초록이고, 남은 것은 연결·타이머·시그널 배선뿐 — 그 자리는 코디네이터 실측이다). 대신 **tsc와 전량 vitest가 검문**이고, 아래 코드는 자리표시자 없이 그대로 붙여 넣을 수 있게 적었다.

**9a. `CLAUDE_CALL_TIMEOUT_MS` 이주** — `src/notes/llm-provider.ts` 상단(다른 export 옆)에 옮겨 적는다.

```ts
/** LLM 호출 1회의 상한(15분) — 러너 callProvider의 execFileSync timeout. 종전엔 note-run-guard.ts에
 *  있었지만(좌초 창 산식의 재료였다) 그 가드가 advisory lock으로 대체되면서 남은 소비자는 명령 실행
 *  하나뿐이라, 명령을 조립하는 이 모듈로 옮긴다. 데몬의 종료 대기 상한이기도 하다(§7.6). */
export const CLAUDE_CALL_TIMEOUT_MS = 15 * 60_000;
```

**9b. 가드 삭제**

```bash
git rm src/notes/note-run-guard.ts tests/notes/note-run-guard.test.ts
grep -rn "note-run-guard" src scripts tests    # 남은 주석 참조 4곳을 아래처럼 고친다
```

- `src/notes/claude-args.ts:4` · `src/notes/stage-mode.ts:2` · `src/notes/run-enrich.ts:9`·`:127` · `tests/notes/claude-args.test.ts:2` · `tests/notes/run-budget.test.ts:4`: 관례를 가리키는 인용이므로 `note-run-guard.ts` → `note-runner-loop.ts`로 바꾼다(같은 관례의 현행 사례).

**9c. 러너 재작성.** 머리주석의 실행 순서 절을 아래로 교체한다(단계 설명 단락은 T7이 이미 `--stage note|suggest|enrich|verify|all` 어휘로 고쳐 두었다 — 그 단락은 유지하고 "실행 모드" 절만 앞에 세운다).

```ts
/**
 * H-1 노트 러너 — dev 서버 없이 tsx로 직접 실행. 2026-09-19부터 **상주 데몬**이다(인박스 여정 §7).
 *
 * 실행 모드 둘:
 *   `npm run notes:run`            = 데몬(인자 없음). 살아 있으면서 논문이 준비되는 대로 즉시 처리한다.
 *   `npm run notes:run -- --once`  = 1회 실행(디버깅·수동). `--limit/--paper/--stage/--provider/…`는
 *                                    **--once에서만** 유효하다(데몬의 예산은 정책 한 행이 전부다).
 *
 * 데몬의 뼈대(스펙 §7.2~§7.6):
 *   1. 잠금  `pg_try_advisory_lock(NOTE_RUNNER_LOCK_KEY)`를 **전용 연결**에서 쥔다. 세션에 붙는
 *            잠금이라 프로세스가 죽으면 커널이 푼다 — 종전의 좌초 창 산식(noteRunStaleMsFor)이
 *            추측하던 것을 DB가 사실로 안다. 실패하면 "데몬이 살아 있음"이므로 run_now를 보내고 끝난다
 *            (수동 실행이 데몬을 깨우는 손잡이가 된다).
 *   2. 복구  job_runs의 미완 행을 aborted로 종결(D11).
 *   3. 정책  paused면 대기 상태로 진입(§8.3 — resume까지 새 논문을 시도하지 않는다).
 *   4. 백로그 즉시 한 번 훑는다(창 무시).
 *   5. 대기  `LISTEN note_runner`(paper_ready:<id>·run_now·resume) + 30초 안전망(NOTIFY 유실 대비)
 *            + 1시간 틱(enrich·verify 배치 — 정책 창 안에서만).
 *   처리 루프는 **직렬**이다: 진행 중에 온 신호는 플래그로 모였다가 끝난 뒤 한 번 더 판정된다
 *   (판정 자체는 note-runner-loop.ts의 planNextWork — 순수·표 테스트).
 *   SIGINT/SIGTERM은 진행 중 호출을 마치고 멈춘다(두 번째 신호는 즉시 종료).
 */
```

파일 하단 `async function main()`부터 끝까지를 아래로 통째 교체한다(그 위의 `execCommand`·`callProvider`·`runNote`·`runSuggest`는 무변, 단 지역 `type RunOpts` 선언은 지우고 `@/notes/run-opts`에서 import한다).

```ts
// ── 데몬 상태(프로세스 한 벌) ────────────────────────────────────────────────
/** 한 번에 훑는 논문 상한. 백로그가 아무리 커도 50편에서 끊고 다시 판정한다 — 그래야 그 사이 온
 *  일시정지·종료 요청·run_now가 50편 뒤에야 보이는 일이 없다(스펙 §7.5 "백로그 전량, 단 50편씩"). */
const DRAIN_PAPER_CAP = 50;
/** 배치(enrich·verify) 점검 주기 — 종전 OS 60분 틱을 프로세스 안으로 옮긴 값. */
const BATCH_TICK_MS = 60 * 60_000;

let signal: LoopSignal | null = null;   // 진행 중에 겹쳐 온 신호(등급이 센 쪽이 남는다)
let running = false;                    // 직렬 보장
let stopping = false;                   // SIGINT/SIGTERM
let idleResolve: (() => void) | null = null;

/** 회차 집계는 job_runs 한 행의 것이다 — 데몬은 프로세스가 오래 살아 모듈 카운터가 누적되므로
 *  drain마다 0으로 되돌린다(안 그러면 두 번째 회차의 llmClaude가 첫 회차분을 껴안는다). */
function resetLlmCounters() {
  llmCounters.llmClaude = 0; llmCounters.llmCodex = 0; llmCounters.llmFallbacks = 0;
}

/** note→suggest 백로그를 훑는다(창 무시·논문당 순차·동시 1편). 반환 = 이번에 손댄 논문 수. */
async function drainNotes(db: Db): Promise<number> {
  // 대상 선별은 기존 규칙 그대로 재사용한다(pinned 우선·겹침 제외·A가 먼저 예산을 쓴다).
  // 예산만 정책값이 아니라 캡이다 — 데몬의 예산은 "백로그 전량"이고 limitPerRun은 --once의 것이다.
  const { aTargets, bTargets } = await selectTargetsForMode(db, "all", DRAIN_PAPER_CAP, 0);
  const jobs = [
    ...aTargets.map((t) => ({ t, stages: "note_suggest" as const })),
    ...bTargets.map((t) => ({ t, stages: "suggest" as const })),
  ];
  if (jobs.length === 0) return 0;
  resetLlmCounters();
  const summary = await recordRun(db, "notes", async () => {
    log(`즉시 처리 — 대상 ${jobs.length}편(note ${aTargets.length}·suggest ${bTargets.length}, 시간 창 무시)`);
    let doneA = 0, doneB = 0, failed = 0, deposited = 0, autoApplied = 0, skippedRejected = 0, skippedUnknown = 0;
    // §7.7 설정 스냅샷: 논문 하나를 시작할 때 읽어 note·suggest 두 호출에 같은 값을 쓴다.
    let opts: RunOpts = runOptsFromPolicy(await loadOrInitPolicy(db));
    for (const { t, stages } of jobs) {
      if (stopping) { log("종료 요청 — 남은 대상은 다음 기동이 잇는다(대기는 DB 상태에서 계산된다)"); break; }
      opts = runOptsFromPolicy(await loadOrInitPolicy(db));
      try {
        const [p] = await db.select().from(papers).where(eq(papers.id, t.id));
        if (!p?.fullText) { log(`skip ${t.id} — fullText 없음`); continue; }
        const input = stages === "suggest" ? await loadSuggestInput(db, p.id) : await runNote(db, p, opts);
        if (!input) { log(`skip ${t.id} — 노트 없음(note를 먼저 돌려야 한다)`); continue; }
        const r = await runSuggest(db, p, input, opts);
        deposited += r.deposited; autoApplied += r.autoApplied;
        skippedUnknown += r.skippedUnknown; skippedRejected += r.skippedRejected;
        if (stages === "suggest") doneB++; else doneA++;
        // 완료 줄의 꼬리 세 개는 T6이 세운 형태 그대로다 — 조건부라 평소엔 안 보이고, 보이면
        // "LLM이 무엇을 흘렸나"(미존재 slug)·"무엇을 이미 거절했나"·"상한에 몇 개가 걸렸나"를 말한다.
        log(`완료 ${p.title} — 적립 ${r.deposited}건·자동연결 ${r.autoApplied}건`
          + `${r.skippedUnknown > 0 ? `·미존재 slug 드롭 ${r.skippedUnknown}건` : ""}`
          + `${r.skippedRejected > 0 ? `·거절/pending 스킵 ${r.skippedRejected}건` : ""}`
          + `${r.droppedOverCap > 0 ? `·상한 초과 드롭 ${r.droppedOverCap}건` : ""}`);
      } catch (e) {
        // 한도는 논문 단위 격리 대상이 **아니다**(§8.3) — 다음 논문도 같은 벽을 맞는다. 회차를 세워
        // recordRun이 blocked로 닫게 하고, 일시정지는 호출부(pump)가 건다.
        if (e instanceof LimitError) throw e;
        failed++;
        log(`실패 ${t.id}: ${formatRunError(e)}`);
      }
    }
    return {
      targets: jobs.length, done: doneA + doneB, failed, pass: "note→suggest",
      targetsA: aTargets.length, targetsB: bTargets.length, doneA, doneB,
      deposited, autoApplied, skippedRejected, skippedUnknown,
      model: providerLabel(opts.provider, opts), effort: opts.effort ?? CLI_DEFAULT,
      // 이 회차는 배치 큐를 돌지 않는다 — 0으로 채워 요약 계약(satisfies)을 지킨다.
      ...emptyEnrichTally(0), ...emptyPassVTally(0), ...llmCounters,
    } satisfies NoteRunSummary;
  });
  return summary.done + summary.failed;
}

/** enrich·verify 배치 한 판(정책 예산대로). 창 판정은 호출부가 이미 했다. */
async function drainBatch(db: Db): Promise<void> {
  const policy = await loadOrInitPolicy(db);
  const opts = runOptsFromPolicy(policy);
  const enrichLimit = policy.enrichLimitPerRun;
  const verifyLimit = policy.verifyLimitPerRun;
  const dTargets = enrichLimit > 0 ? await selectEnrichTargets(db, enrichLimit) : [];
  const vCount = verifyLimit > 0 ? await countVerifyTargets(db, verifyLimit) : 0;
  // 0건이면 이력을 남기지 않는다(기존 규율 — 백로그 소진 후 빈 이력 방지).
  if (dTargets.length === 0 && vCount === 0) return;
  resetLlmCounters();
  await recordRun(db, "notes", async () => {
    log(`배치 — 개념 ${dTargets.length}종·검증 ${vCount}종(예산 ${enrichLimit}·${verifyLimit})`);
    let vTally = emptyPassVTally(0);
    if (verifyLimit > 0) {
      vTally = await runVerify(db, verifyLimit, {
        callLlm: (prompt, allowedTools) => callProvider(prompt, opts, allowedTools),
        log,
      });
      log(passVDoneLine(vTally));
    }
    let tally = emptyEnrichTally(dTargets.length);
    for (const target of dTargets) {
      if (stopping) { log("종료 요청 — 남은 개념은 다음 틱이 잇는다"); break; }
      try {
        const r = await runEnrich(db, target, {
          callLlm: (prompt, allowedTools) => callProvider(prompt, opts, allowedTools),
          log,
        });
        tally = addEnrichResult(tally, r);
        log(enrichDoneLine(target, r));
      } catch (e) {
        if (e instanceof LimitError) throw e; // 개념 단위 격리 대상이 아니다(위와 같은 논거)
        tally = addEnrichFailure(tally);
        log(`실패 ${target.kind}/${target.slug}: ${formatRunError(e)}`);
      }
    }
    if (tally.dSectionSumMismatch > 0) log(`⚠ 절 집계 불일치 ${tally.dSectionSumMismatch}종`);
    return {
      targets: 0, done: 0, failed: 0, pass: "enrich+verify",
      targetsA: 0, targetsB: 0, doneA: 0, doneB: 0,
      deposited: 0, autoApplied: 0, skippedRejected: 0, skippedUnknown: 0,
      model: providerLabel(opts.provider, opts), effort: opts.effort ?? CLI_DEFAULT,
      ...tally, ...vTally, ...llmCounters,
    } satisfies NoteRunSummary;
  });
  // ⚠ 알려진 한계: runVerify는 "던지지 않는 계약"이라 검증기 안에서 난 LimitError는 여기까지
  //   올라오지 못한다(그 회차는 vUnparsed/failedV로 남는다). 한도 감지가 걸리는 자리는 note·suggest·
  //   enrich 세 곳이고, 그 셋 중 하나가 걸리면 일시정지가 서므로 실질 공백은 "verify만 도는 회차"뿐이다.
}

/**
 * 처리 루프 — 직렬. 진행 중이면 신호만 쌓고 즉시 돌아가고(running), 끝난 뒤 스스로 한 번 더 판정한다.
 * 판정 자체는 planNextWork(순수)이고 여기 있는 것은 그 입력을 DB에서 긁어오는 일뿐이다.
 */
async function pump(db: Db): Promise<void> {
  if (running) return;
  running = true;
  try {
    for (;;) {
      if (stopping) break;
      const taken = signal; signal = null;
      const policy = await loadOrInitPolicy(db);
      let cur = taken;
      // 데몬 쪽 일시정지 가드(T8과 같은 규칙, 같은 컬럼) — `--once`는 1-b 블록이, 데몬은 이 값이
      // planNextWork의 paused로 들어가 모든 신호를 이긴다(§8.3). 규칙을 두 벌로 적지 않기 위해
      // 판정은 planNextWork에 두고 여기서는 읽기만 한다. shouldRunNow는 이 컬럼을 보지 않는다.
      const paused = policy.pausedReason != null;
      if (!paused && policy.runNowRequested) {
        // 플래그와 NOTIFY는 같은 뜻이다(§7.8). 1회성이므로 실행 전에 먼저 내린다(실패해도 재소비 방지).
        await consumeRunNow(db);
        cur = mergeSignal(cur, "run_now");
        log("runNowRequested 소비 — 창 무시 1회");
      }
      const { aTargets, bTargets } = await selectTargetsForMode(db, "all", DRAIN_PAPER_CAP, 0);
      const action = planNextWork({
        // enabled=false는 "지금은 일하지 마라"라 paused와 같은 자리에 넣는다. run_now만 그것을
        // 넘는다 — shouldRunNow(--once)의 우선순위와 같은 규칙을 데몬에서도 지킨다.
        paused: paused || (!policy.enabled && cur !== "run_now"),
        backlog: aTargets.length + bTargets.length,
        signal: cur,
        inWindow: inPolicyWindow(policy, new Date()),
      });
      if (action.kind === "wait") break;
      try {
        if (action.kind === "drain_notes") {
          if (await drainNotes(db) === 0) break; // 한 편도 못 손댔으면 같은 상태로 도는 것을 막는다
        } else if (action.kind === "drain_batch") {
          await drainBatch(db); break;
        } else {
          await drainNotes(db); await drainBatch(db); break;
        }
      } catch (e) {
        if (!(e instanceof LimitError)) throw e;
        // 회차는 recordRun이 이미 blocked로 닫았다. 여기서는 정책을 세우고 루프를 대기로 보낸다(§8.3).
        await pausePolicy(db, `limit:${e.provider}`, e.resetAt);
        log(`한도 감지(${e.provider}) — 정책 일시정지. /status [재개]까지 기다린다`
          + `${e.resetAt ? ` · 재설정 예정 ${e.resetAt.toISOString()}` : " · 재설정 시각 미상"}`);
        break;
      }
    }
  } catch (e) {
    // 루프를 죽이지 않는다 — 30초 안전망이 다음 판정을 다시 부른다(DB 일시 장애가 데몬을 끝내면
    // 스케줄러 재시작에 기대게 되고, 그 사이 백로그가 쌓인다).
    log(`루프 오류(대기로 복귀): ${formatRunError(e)}`);
  } finally {
    running = false;
    if (stopping && idleResolve) { idleResolve(); idleResolve = null; }
  }
}

async function runDaemon(url: string): Promise<void> {
  const workSql = postgres(url, { max: 2, idle_timeout: 10 });
  const db = drizzle(workSql, { schema }) as unknown as Db;
  // 잠금·LISTEN 전용 연결 — Drizzle 풀과 **별개**다. advisory lock은 세션에 붙으므로 풀이 돌려쓰는
  // 커넥션에 걸면 그 커넥션이 반환·재사용되는 순간 조용히 풀린다. reserve()로 한 커넥션을 프로세스
  // 수명 내내 쥔다(postgres.js의 listen은 그와 별개로 자기 연결을 쓴다 — 끊기면 자동 재-LISTEN).
  const ctl = postgres(url, { max: 1, connection: { application_name: "ah-note-runner" } });
  let lock: Awaited<ReturnType<typeof ctl.reserve>> | null = null;
  let listener: { unlisten: () => Promise<void> } | null = null;
  let poll: SafetyPoll | null = null;
  let tick: ReturnType<typeof setInterval> | null = null;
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

  try {
    lock = await ctl.reserve();
    const held = lock;
    const startup = await runDaemonStartup({
      tryLock: async () => {
        const [row] = await held<{ locked: boolean }[]>`select pg_try_advisory_lock(${NOTE_RUNNER_LOCK_KEY}) as locked`;
        return row?.locked === true;
      },
      notifyRunNow: () => notifyNoteRunner(db, "run_now"),
      abortUnfinishedRuns: () => abortUnfinishedRuns(db),
      loadPaused: async () => (await loadOrInitPolicy(db)).pausedReason != null,
      log,
    });
    if (!startup.ok) return; // 잠금 실패 — 신호는 보냈다. exit 0으로 조용히 끝난다.

    log(`데몬 시작 — 잠금 ${NOTE_RUNNER_LOCK_KEY}·채널 ${NOTE_RUNNER_CHANNEL}`
      + `·안전망 ${NOTE_RUNNER_SAFETY_POLL_MS}ms·배치 틱 ${BATCH_TICK_MS / 60_000}분`);
    await pump(db); // 4. 백로그 훑기(paused면 planNextWork가 곧장 wait를 준다)

    // 5. 깨우기. 백로그 훑는 동안 온 NOTIFY는 여기 도착 전이라 놓칠 수 있지만, 그것이 30초 안전망이
    //    존재하는 이유다(유실 복구가 설계에 들어 있으므로 순서를 스펙 §7.3 그대로 둔다).
    listener = await ctl.listen(NOTE_RUNNER_CHANNEL, (payload) => {
      const s = parseNotifyPayload(payload);
      if (!s) { log(`알 수 없는 신호 무시: ${payload}`); return; }
      log(`신호 ${payload}`);
      signal = mergeSignal(signal, s);
      void pump(db);
    });
    // 안전망은 startSafetyPoll(가짜 타이머로 못박은 조각 — Step 2-b)에 맡긴다. 여기서 setInterval을
    // 직접 부르면 주기 리터럴과 예외 삼킴이 테스트 밖으로 새어 나간다.
    poll = startSafetyPoll(() => { void pump(db); }, NOTE_RUNNER_SAFETY_POLL_MS,
      (e) => log(`안전망 폴링 오류(다음 주기에 다시 본다): ${formatRunError(e)}`));
    tick = setInterval(() => { signal = mergeSignal(signal, "tick"); void pump(db); }, BATCH_TICK_MS);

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

/** 기존 1회 경로(디버깅·수동). 달라진 것은 앞뒤의 잠금과 5번 가드 삭제뿐 — 판정·예산·큐 배분·
 *  한도 처리(T8)는 종전 그대로다. `process.exit(0)`이 아니라 `return`인 것이 유일한 형태 변화다:
 *  이 함수는 finally에서 잠금을 풀고 연결을 닫으므로 중간 exit는 그 정리를 건너뛴다. */
async function runOnce(url: string): Promise<void> {
  const workSql = postgres(url, { max: 2, idle_timeout: 10 });
  const db = drizzle(workSql, { schema }) as unknown as Db;
  const ctl = postgres(url, { max: 1, connection: { application_name: "ah-note-run-once" } });
  let lock: Awaited<ReturnType<typeof ctl.reserve>> | null = null;
  try {
    lock = await ctl.reserve();
    const [row] = await lock<{ locked: boolean }[]>`select pg_try_advisory_lock(${NOTE_RUNNER_LOCK_KEY}) as locked`;
    if (row?.locked !== true) {
      log("데몬이 살아 있음 — run_now 신호를 보내고 종료(수동 실행이 데몬을 깨우는 손잡이다)");
      await notifyNoteRunner(db, "run_now");
      return;
    }

    // 1. 정책 로드(없으면 DEFAULT_POLICY로 upsert).
    const policy = await loadOrInitPolicy(db);

    // 1-b. (T8) 한도 일시정지 중이면 여기서 끝(§8.3) — job_runs도 남기지 않는다(빈 이력 방지).
    //      **shouldRunNow는 pausedReason을 보지 않는다**(run-policy.ts) — 이 블록을 지우면 --once가
    //      일시정지 중에도 돈다. runNowRequested도 소비하지 않는다: 재개가 먼저다(자동 재개 없음 — D10).
    //      소비해 버리면 사람이 [재개]를 누른 뒤 "지금 실행"을 다시 눌러야 한다.
    if (policy.pausedReason) {
      log(`일시정지 중(${policy.pausedReason}) — 실행 안 함`
        + `${policy.resetAt ? ` · 재설정 예정 ${policy.resetAt.toISOString()}` : " · 재설정 미상"}`
        + ` · /status 정책 카드의 [재개]를 눌러야 이어간다(고장이 아니다)`);
      return;
    }

    // 2. 판정 — false면 job_runs 기록 없이 조용히 종료(빈 이력 방지·구독 소모 0).
    const decision = shouldRunNow(policy, new Date());
    if (!decision.run) { log(`실행 안 함 — ${decision.reason ?? "미상"}`); return; }

    // 3. runNowRequested 1회 소비 — 실행 실패해도 재소비 방지(먼저 내려둔다).
    if (policy.runNowRequested) {
      await consumeRunNow(db);
      log(`runNowRequested 소비(false로 갱신) — 창 무시하고 지금 실행`);
    }

    // 4. 예산·model·effort는 정책값이 기본, CLI 인자가 있으면 인자 우선(수동 디버깅 존중).
    //    예산이 셋(논문·개념·검증)이고 인자 해석 규칙이 mode에 따라 갈리므로 판단은 resolveRunBudget에.
    //    (종전 5번 "동시 실행 가드"는 삭제됐다 — 잠금이 위에서 사실로 답한다. 그래서 "예산이 가드보다
    //    먼저"라는 종전 순서 논거도 함께 사라졌고, 남은 것은 순수 인자 해석뿐이다.)
    const modelArg = arg("model");
    const model = modelArg ?? policy.model; // null이면 CLI 기본(Opus)
    const effortArg = arg("effort");
    const effort = effortArg ?? policy.effort; // null이면 --effort를 아예 넘기지 않음(CLI 기본)
    // 공급자·폴백도 같은 규칙(정책 기본·CLI 인자 우선). 플래그 파싱·검증은 readProviderFlags 한 곳에
    // 있다 — 여기서 문자열을 다시 읽으면 오타가 조용히 무시되거나 잘못된 값이 실행 직전에야 터진다.
    const pf = readProviderFlags(process.argv);
    const provider = pf.provider ?? policy.provider;
    const fallback = pf.noFallback ? false : policy.fallback; // --no-fallback은 끄기만 한다(켜기는 정책에서)
    const codexModel = policy.codexModel; // codex 모델은 CLI 인자를 안 둔다 — --model은 claude 전용
    const mode: StageMode = parseStageMode(arg("stage")); // 잘못된 값이면 throw — 아무 단계도 돌지 않는다
    // 예산 인자는 값 검증까지 여기서 끝난다 — 잘못된 값이면 throw(조용히 0건으로 끝나지 않는다).
    const { paperLimit, enrichLimit, verifyLimit, paperId, enrichZeroReason, verifyZeroReason } =
      resolveRunBudget({ mode, argv: process.argv, policy });

    // 5. (삭제) 동시 실행 가드 — advisory lock이 위에서 이미 사실로 답했다.

    // 6. 대상 산정 — 0건이면 job_runs 기록 없이 종료(백로그 소진 후 빈 이력 방지).
    //    큐 배분·예산·겹침 제외는 selectTargetsForMode가 판단한다(여기선 --paper 지정만 우회).
    //    --paper는 지정한 1편에 mode 그대로 적용: suggest면 제안 큐 자리, 그 외는 노트 큐 자리.
    //    --paper는 논문 지정이라 **개념 대상은 비어야 한다**(--stage enrich와 함께 오면 위에서 이미 throw).
    const forced: NoteTarget[] = paperId ? [{ id: paperId, title: "(지정)" }] : [];
    const { aTargets, bTargets, dTargets } = paperId
      ? { aTargets: mode === "suggest" ? [] : forced, bTargets: mode === "suggest" ? forced : [], dTargets: [] as EnrichTarget[] }
      : await selectTargetsForMode(db, mode, paperLimit, enrichLimit);

    // 큐마다 도는 단계가 다르다: 노트 큐는 mode note면 note만·그 외 note→suggest, 제안 큐는 언제나 suggest만.
    const noteStages = mode === "note" ? ("note" as const) : ("note_suggest" as const);
    const jobs: { t: NoteTarget; stages: "note" | "note_suggest" | "suggest" }[] = [
      ...aTargets.map((t) => ({ t, stages: noteStages })),
      ...bTargets.map((t) => ({ t, stages: "suggest" as const })),
    ];
    // V 큐 대상 유무도 recordRun 판정에 든다("대상 0편이면 기록 없이 종료"). 수는 선별로 세되
    // (countVerifyTargets — 순수 읽기·결정론이라 본 실행의 재선별과 안 어긋난다), 실제 선별·처리는
    // recordRun 안의 runVerify가 다시 한다 — 그 시점 선별이어야 이 회차 suggest가 갓 적립한 카드도 본다.
    const vCount = await countVerifyTargets(db, verifyLimit);
    if (jobs.length === 0 && dTargets.length === 0 && vCount === 0) {
      // 안내는 resolveRunBudget의 판정에서 유도한다 — 0을 강제하는 규칙이 거기 있으므로 여기서
      // 조건을 다시 적으면 한쪽이 바뀔 때 안내가 조용히 거짓말한다.
      const hint = (enrichZeroReason === "off"
        ? " · 개념 보강 예산이 0(끔) — /status 정책의 '회당 개념 수'를 올리거나 --enrich-limit으로 지정"
        : "")
        + (verifyZeroReason === "off"
          ? " · 검증(V) 예산이 0(끔) — /status 정책의 '회당 검증(V)'을 올리거나 --verify-limit으로 지정"
          : "");
      log(`대상 0건 — 종료(이력 기록 없음)${hint}`);
      return;
    }

    // 7. 그 외는 기존대로 recordRun 래핑. (T8) 한도는 크래시가 아니라 blocked 종결이므로 try/catch로 받는다.
    try {
      await recordRun(db, "notes", async () => {
        // 회차 첫 줄은 "누가 이 회차를 돌리나" — 폴백이 켜졌는지까지 한눈에.
        log(`공급자 ${provider}${fallback ? `(폴백 ${otherProvider(provider)})` : ""}`
          + ` · ${providerLabel(provider, { model, codexModel })} · effort ${effort ?? CLI_DEFAULT}`);
        log(`대상 논문 ${jobs.length}편·개념 ${dTargets.length}종 (stage ${mode} — 노트 큐 ${aTargets.length}편·`
          + `제안 큐 ${bTargets.length}편·개념 큐 ${dTargets.length}종, 논문 예산 ${paperLimit}·개념 예산 ${enrichLimit}`
          + `·검증 예산 ${verifyLimit}${model ? `, model ${model}` : ""}${effort ? `, effort ${effort}` : ""})`);
        const opts: RunOpts = { provider, fallback, model, codexModel, effort };
        // doneA/doneB를 나눠 센다 — 합계만 남기면 "제안 백로그가 줄고 있나"를 이력으로 못 답한다.
        let doneA = 0, doneB = 0, failed = 0, deposited = 0, autoApplied = 0, skippedRejected = 0, skippedUnknown = 0;
        // (T8 5a) 두 집계는 루프보다 **앞**에 산다 — blocked 회차도 같은 요약을 싣기 위해서다.
        let vTally = emptyPassVTally(0);
        let tally = emptyEnrichTally(dTargets.length);

        // (T8 5b) `satisfies`가 이 객체와 /status의 summarizeRun을 잇는다 — 키를 하나 바꾸거나
        // 빠뜨리면 여기서 tsc가 터진다. 함수인 이유는 blocked 종결도 **그 시점까지의** 집계를
        // 그대로 실어야 하기 때문이다(호출 시점에 let 값을 읽는다).
        const summary = (): NoteRunSummary => ({
          targets: jobs.length, done: doneA + doneB, failed, pass: mode,
          targetsA: aTargets.length, targetsB: bTargets.length, doneA, doneB,
          deposited, autoApplied,
          // model은 공급자 라벨이다 — 공급자가 둘인 뒤로 "sonnet"만으론 어느 CLI였는지 못 읽는다.
          skippedRejected, skippedUnknown, model: providerLabel(provider, { model, codexModel }),
          effort: effort ?? CLI_DEFAULT,
          // 개념 보강은 단위가 개념·분야라 targets/done(논문)에 합치지 않는다 — 합치면 이력에서
          // "회당 몇 편 돌았나"가 개념 수에 오염된다(비용도 다르다: 논문 2회 vs 개념 1회).
          ...tally,
          // V 큐도 같은 규율 — 단위가 "제안 slug 1종"이라 어느 칸에도 안 합친다(검증 라인 설계 §3).
          ...vTally,
          // 공급자 호출 수·폴백 수(§6) — 단위가 "LLM 호출 1회"라 역시 안 합친다. 폴백이 0이 아닌
          // 회차는 주 공급자 가용성을 의심하라는 신호다(로그 '폴백:' 줄에 사유가 함께 남는다).
          ...llmCounters,
        });

        /** (T8 5c) 한도를 만났다 — 정책을 일시정지하고 이 회차를 blocked로 닫는다(§8.3).
         *  **남은 대상은 시도하지 않는다**: 다음 것도 같은 한도에 걸리고, 그만큼 이력이 거짓 실패로
         *  채워진다(도입 전 실제 동작 — 08-06 자정 회차 실패 18건). 반환값을 호출부가 throw한다. */
        async function blockOn(limit: LimitError): Promise<BlockedSignal> {
          const reason = `limit:${limit.provider}`;
          await pausePolicy(db, reason, limit.resetAt);
          log(`한도 감지 — 정책 일시정지(${reason}`
            + `${limit.resetAt ? ` · 재설정 예정 ${limit.resetAt.toISOString()}` : " · 재설정 미상"})`
            + ` · 남은 대상 중단 · /status [재개]로 이어간다`);
          return new BlockedSignal(
            { ...summary(), blockedReason: reason, resetAt: limit.resetAt?.toISOString() ?? null }
              satisfies NoteRunSummary & BlockedRunSummary,
            `한도로 일시정지 — ${reason}`,
          );
        }

        for (const { t, stages } of jobs) {
          try {
            const [p] = await db.select().from(papers).where(eq(papers.id, t.id));
            if (!p?.fullText) { log(`skip ${t.id} — fullText 없음`); continue; }
            if (stages === "note") { // 노트만 — 연결 제안은 다음 `--stage suggest`에 맡긴다
              await runNote(db, p, opts);
              doneA++;
              log(`완료(note만) ${p.title}`);
              continue;
            }
            // suggest는 저장된 노트에서 입력을 복원(note 미호출·구독 소모 절반),
            // note_suggest는 note를 돌려 그 산출을 그대로 쓴다.
            const input = stages === "suggest" ? await loadSuggestInput(db, p.id) : await runNote(db, p, opts);
            if (!input) { log(`skip ${t.id} — 노트 없음(note를 먼저 돌려야 한다)`); continue; }
            // 지역 변수 passB는 T7 개명 대상이 아니다(트립와이어 밖 — doneA/doneB와 같은 부류).
            const passB = await runSuggest(db, p, input, opts);
            deposited += passB.deposited;
            autoApplied += passB.autoApplied;
            skippedUnknown += passB.skippedUnknown;
            skippedRejected += passB.skippedRejected;
            if (stages === "suggest") doneB++; else doneA++;
            log(`완료 ${p.title} — 적립 ${passB.deposited}건·자동연결 ${passB.autoApplied}건`
              + `${passB.skippedUnknown > 0 ? `·미존재 slug 드롭 ${passB.skippedUnknown}건` : ""}`
              + `${passB.skippedRejected > 0 ? `·거절/pending 스킵 ${passB.skippedRejected}건` : ""}`
              + `${passB.droppedOverCap > 0 ? `·상한 초과 드롭 ${passB.droppedOverCap}건` : ""}`);
          } catch (e) {
            const limit = asLimitError(e);
            if (limit) throw await blockOn(limit); // blocked ≠ failed — 이 회차를 여기서 끝낸다
            failed++;
            log(`실패 ${t.id}: ${formatRunError(e)}`); // 논문 단위 격리 — 다음으로
          }
        }

        // V 큐 — 신규 벤치마크 제안 자동 검증(검증 라인 설계 §3). 큐 순서는 note→suggest → **V** →
        // enrich: suggest **뒤**라 이 회차가 갓 적립한 신규 제안 카드까지 그 자리에서 선별되고(선별은
        // runVerify 안·실행 시점), enrich **앞**이지만 dTargets 스냅샷은 위(6)에서 이미 잡혔으므로
        // **V가 만든 벤치마크는 이 회차 개념 스냅샷 밖이다** — 다음 회차 게이트(enrich-targets)가
        // 잡는다(같은 회차 재스냅샷 금지 — 검증 라인 설계 §3 수렴 계약. 이 순서를 enrich 뒤로 옮겨도
        // 이 계약은 깨지지 않지만, V 앞으로 dTargets 선별을 옮기면 조용히 깨진다).
        // 선별·auto 버킷 선처리·순차 처리·실패 격리(종 단위 + 선별 실패 — **runVerify는 던지지 않는
        // 계약**이라, V의 일시 DB 오류가 recordRun의 catch로 흘러 이미 끝난 note·suggest 집계를
        // {error}로 지우는 일이 없다)는 전부 runVerify(src/verify/run-verify.ts)에 산다 — 러너는
        // callProvider를 닫아 넘길 뿐이고, allowedTools(WebSearch)는 검증기 선언이 callLlm 둘째
        // 인자로 흐른다. httpCheck는 미주입 = 그쪽의 defaultHttpCheck 실전 조립.
        if (verifyLimit > 0) {
          vTally = await runVerify(db, verifyLimit, {
            callLlm: (prompt, allowedTools) => callProvider(prompt, opts, allowedTools),
            log,
          });
          log(passVDoneLine(vTally));
        }

        // 개념·분야 절 보강(enrich) — 단위가 개념·분야라 논문 루프 뒤에 따로 돈다(note→suggest→V→
        // enrich: 노트가 있어야 분류가 되고 분류가 붙어야 보강할 개념이 정해진다 — 데이터 흐름과
        // 같은 방향, 설계 §8). 집계 6칸을 **합치지 않는 것**이 여기의 규율이다. 특히 unparsed(형식
        // 고장 신호)와 identical(설계 §9 경보 — "매번 뭐라도 쓴다")은 뜻이 정반대라 한 숫자로 뭉개면
        // 인입이 그 칸들을 가른 작업이 무효가 된다(ingest-enrich.ts IngestEnrichResult 도크).
        // 실패도 논문과 따로 센다 — 한 칸에 합치면 "보강이 통째로 죽고 있다"가 논문 실패에 묻힌다.
        for (const target of dTargets) {
          try {
            const r = await runEnrich(db, target, {
              // allowedTools는 runEnrich가 kind로 판단해 넘긴다(benchmark만 WebSearch) — 여기는 통과뿐.
              callLlm: (prompt, allowedTools) => callProvider(prompt, opts, allowedTools),
              log,
            });
            tally = addEnrichResult(tally, r); // 여섯 칸 누적·정합 검사가 여기 산다(run-enrich.ts)
            log(enrichDoneLine(target, r));
          } catch (e) {
            const limit = asLimitError(e);
            if (limit) throw await blockOn(limit);
            tally = addEnrichFailure(tally); // 개념 단위 격리 — 다음 개념으로
            log(`실패 ${target.kind}/${target.slug}: ${formatRunError(e)}`);
          }
        }
        if (tally.dSectionSumMismatch > 0)
          log(`⚠ 절 집계 불일치 ${tally.dSectionSumMismatch}종 — 인입이 절을 흘렸다(요약에도 남는다)`);

        return summary();
      });
    } catch (e) {
      // 한도는 크래시가 아니다 — 회차는 이미 blocked로 닫혔고, 사람이 [재개]를 누를 때까지 조용히 끝낸다.
      if (e instanceof BlockedSignal) { log(e.message); return; }
      throw e;
    }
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
  if (process.argv.includes("--once")) await runOnce(url);
  else await runDaemon(url);
}

main().catch((e) => { console.error(e); process.exit(1); });
```

> 위 `runOnce`는 **T6·T7·T8을 지난 지금 파일의 4·6·7번 블록**을 그대로 옮긴 것이다(T6의 완료 로그 4줄·T7의 `--stage`/`note`·`suggest` 어휘·T8의 일시정지 가드 1-b·`summary()` 함수화·`blockOn`·두 루프의 `asLimitError` 갈래·`BlockedSignal` 래핑). 종전 `main()`에서 **사라지는 것은 셋**이다: ① `--force` 플래그(`const force = process.argv.includes("--force");`와 그 소비처), ② 5번 동시 실행 가드 블록(`jobRuns` 최근 회차 조회 + `isNoteRunLocked`·`noteRunStaleMsFor`), ③ 세 자리의 `process.exit(0)`(→ `return` — finally의 잠금 해제·연결 종료를 건너뛰지 않게). 그 삭제로 `desc` import와 `jobRuns` 심볼이 미사용이 되므로 import 줄에서 함께 지운다(`eq`·`papers`는 남는다).
>
> 붙여 넣은 뒤 **직접 대조할 것 3개**: `summary()` 안의 키 목록이 지금 파일의 `satisfies NoteRunSummary` 객체와 한 글자도 다르지 않은가 · 두 루프의 `asLimitError` 갈래가 각 `catch`의 **첫 두 줄**인가 · `blockOn`이 `summary()` 선언 뒤에 오는가.

**9d. import 정리** — `scripts/note-run.ts` 상단. **T8이 이미 넣어 둔 줄은 건드리지 않는다**(`asLimitError`·`limitFromExecError`·`readProviderOutput`·`LimitError`는 `@/notes/llm-limit`에서, `BlockedSignal`·`BlockedRunSummary`는 `@/ops/job-runs`에서, `pausePolicy`는 `@/notes/policy-store`에서 이미 온다 — 두 번 적으면 중복 import로 tsc가 터진다).

```ts
// 삭제: import { CLAUDE_CALL_TIMEOUT_MS, isNoteRunLocked, noteRunStaleMsFor } from "@/notes/note-run-guard";
// 삭제: drizzle-orm import의 `desc`(5번 가드와 함께 사라졌다) · @/db/schema import의 `jobRuns`
//       → `import { eq } from "drizzle-orm";`
// 추가/합치기:
import { CLAUDE_CALL_TIMEOUT_MS } from "@/notes/llm-provider";   // 기존 llm-provider import 줄에 합친다
import { papers, NOTE_RUNNER_LOCK_KEY, NOTE_RUNNER_CHANNEL, NOTE_RUNNER_SAFETY_POLL_MS } from "@/db/schema";
import { notifyNoteRunner } from "@/notes/notify";
import { abortUnfinishedRuns } from "@/ops/job-runs";        // T8이 만든 formatRunError·recordRun·BlockedSignal 줄에 합친다
import { inPolicyWindow, shouldRunNow } from "@/notes/run-policy";
import { runOptsFromPolicy, type RunOpts } from "@/notes/run-opts";
import { runDaemonStartup } from "@/notes/daemon-startup";
import {
  planNextWork, mergeSignal, parseNotifyPayload, startSafetyPoll,
  type LoopSignal, type SafetyPoll,
} from "@/notes/note-runner-loop";
import { selectEnrichTargets } from "@/classify/enrich-targets";  // (EnrichTarget 타입 import 옆)
```

```bash
npx tsc --noEmit -p .
# 기대: 0 오류. 남는 오류는 대개 Step 0 표의 개명 불일치다 — 실제 이름으로 치환한다.
npx vitest run --maxWorkers=4
# 기대: 전량 초록(기준선 N0 − note-run-guard 테스트 수 + 신규). note-run-guard 삭제분이 줄어드는
#       것이 유일한 감소여야 한다.
grep -rn "note-run-guard\|noteRunStaleMsFor\|NOTE_RUN_STALE\|isNoteRunLocked" src scripts tests   # 기대: 0건
grep -rn "CLAUDE_CALL_TIMEOUT_MS" src scripts | sort    # 기대: llm-provider.ts 선언 + note-run.ts 소비 2곳
```

**9e. 커밋 D**

```bash
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T9-4.txt <<'EOF'
feat(notes): 러너를 상주 데몬으로 — advisory lock·LISTEN/NOTIFY·30초 안전망

npm run notes:run이 이제 데몬이다. pg_try_advisory_lock(7101)을 전용 연결에서 쥐고(세션에 붙는
잠금이라 프로세스가 죽으면 커널이 푼다), 기동 때 미완 job_runs를 aborted로 닫고, 백로그를 한 번
훑은 뒤 LISTEN note_runner + 30초 폴링 + 1시간 배치 틱으로 산다. --once는 기존 1회 경로에 잠금만
앞뒤로 붙었고, 잠금을 못 쥐면 run_now를 보내고 끝난다 — 수동 실행이 데몬을 깨우는 손잡이가 된다.

note-run-guard.ts를 폐지한다. 좌초 창 산식(noteRunStaleMsFor)은 "직전 미완 회차가 크래시인가"를
이번 회차 예산으로 **추측**하던 근사였다. 세션 잠금은 그것을 사실로 알기 때문에 산식·하한 2h·캡
24h가 통째로 필요 없어졌다. 남은 소비자는 CLAUDE_CALL_TIMEOUT_MS 하나뿐이라 명령을 조립하는
llm-provider.ts로 옮겼다.

처리 루프는 직렬이고 판정은 순수 함수(planNextWork)에 있다. 진행 중에 온 신호는 등급이 센 쪽만
남아 끝난 뒤 한 번 더 판정되고, 한 번에 훑는 논문은 50편에서 끊는다 — 그래야 그 사이 온 일시정지·
종료 요청이 50편 뒤에야 보이지 않는다. 설정(provider·model·effort·fallback)은 논문 하나를 시작할
때마다 읽는다(§7.7): 데몬은 며칠을 사는 프로세스라 회차 초 1회로는 /status 변경이 안 먹는다.

한도(LimitError)는 논문·개념 단위 격리 대상이 아니다 — 다음 대상도 같은 벽을 맞으므로 회차를
세우고(recordRun이 blocked로 닫는다) 정책을 일시정지한 뒤 resume을 기다린다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
# 삭제 2건은 9b의 `git rm`으로 이미 스테이지에 있다 — `git status --short`에 D 두 줄이 보이는지 먼저 확인.
# 주석 인용을 고친 파일 목록은 9b의 grep 결과에 맞춰 열거한다(아래는 T7 개명 뒤의 예상 경로).
git add scripts/note-run.ts src/notes/llm-provider.ts src/notes/claude-args.ts src/notes/stage-mode.ts \
        src/notes/run-enrich.ts tests/notes/claude-args.test.ts tests/notes/run-budget.test.ts
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T9-4.txt
```

---

- [ ] **Step 10: 스케줄러·화면 문구 → 커밋 E**

**10a. `scripts/register-task.ps1`** — 머리주석·param·notes 분기·Settings를 아래처럼 고친다.

머리주석(1~24행)에서 고칠 것:
- 1~2행: `노트 생성 러너(F-2, 기본 60분 반복 틱)` → `노트 러너 상주 데몬(인박스 여정 §7.9)`, S-Task B4의 "35분" 주석 줄은 삭제(반복 틱 자체가 사라져 뜻을 잃는다).
- 사용 예시에서 `-IntervalMinutes 20` 줄 삭제, `(오늘 자정부터 60분마다 반복)` → `(로그온 시작·죽으면 1분 뒤 재시작)`.
- "러너 자체가 신선도/동시 실행 가드를…" 단락의 notes 괄호를 `notes: pg_try_advisory_lock(NOTE_RUNNER_LOCK_KEY) — 두 번째 프로세스는 run_now만 보내고 즉시 끝난다`로.
- 마지막 단락 `notes는 로그온 트리거를 넣지 않는다(로그온마다 구독 소모 방지) — 24시간 반복 틱이…` 전체를 아래로 교체:
  ```
  # notes는 이제 **상주 데몬**이라 트리거가 로그온 하나다(반복 틱 없음 — 깨우기는 LISTEN note_runner와
  # 30초 안전망이 한다). 구독 소모는 트리거가 아니라 정책(시간 창·예산)이 막는다: 데몬은 떠 있어도
  # 백로그가 없으면 30초마다 질의 한 번을 할 뿐이다. 죽으면 1분 뒤 무제한 재시작 — 기동 복구(미완
  # job_runs를 aborted로 종결·대기는 DB 상태에서 재계산)가 있어 강제 종료가 안전하다.
  ```

param 블록:

```powershell
param(
  [ValidateSet("weekly", "notes")]
  [string]$Job = "weekly",
  [string]$TaskName = $(if ($Job -eq "notes") { "Ah-NotesRunner" } else { "Ah-WeeklyRunner" }),
  [switch]$Remove
)
```

notes 분기(`$Triggers`·`$TriggerDesc`·`$Description`):

```powershell
  $Argument = "`"$Vbs`" `"$ProjectDir`" `"$Npm`" `"run notes:run`""
  # 상주 데몬이라 트리거는 로그온 하나다. -User 없는 -AtLogOn은 "모든 사용자" 트리거라 비관리자
  # 등록이 Access is denied(0x80070005)로 죽는다(2026-09-19 실측) — 본인 로그온으로 한정한다.
  $Triggers = @(New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME")
  $TriggerDesc = "로그온(본인 사용자) — 상주 데몬이라 반복 틱 없음"
  $Description = "Ah 논문 서재 노트 러너 상주 데몬(인박스 여정 §7). npm run notes:run — 논문이 준비되면 시간 창과 무관하게 즉시 note→suggest, 개념 보강·검증은 정책 시간 창 배치. 활성 여부·편수·시간 창·모델은 note_run_policy(웹 /status 편집)가 결정. 중복 실행은 pg_try_advisory_lock이 막고, 죽으면 1분 뒤 재시작(무제한)."
```

Settings를 잡별로 가른다(지금은 한 벌뿐이다 — `$Action` 선언 위, 분기 `if/else` **안**으로 각각 옮긴다).

```powershell
# (notes 분기 끝에)
  # 데몬이라 실행 시간 제한이 없어야 한다([TimeSpan]::Zero = 무제한). 죽으면 1분 뒤 재시작을
  # 999회까지 — 크래시·재부팅·DB 재시작 어느 쪽이든 사람이 손대지 않아도 돌아온다(D11).
  $Settings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -DontStopIfGoingOnBatteries `
    -AllowStartIfOnBatteries `
    -RestartCount 999 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit ([TimeSpan]::Zero)

# (weekly 분기 끝에 — 기존 값 그대로)
  $Settings = New-ScheduledTaskSettingsSet `
    -StartWhenAvailable `
    -DontStopIfGoingOnBatteries `
    -AllowStartIfOnBatteries `
    -ExecutionTimeLimit (New-TimeSpan -Hours 12)
```

기존의 공통 `$Settings = New-ScheduledTaskSettingsSet …` 블록과 그 위 주석(`# 놓친 일정 만회 + …`)은 지운다. 말미의 "등록된 실제 Triggers" 출력 블록은 그대로 둔다(`$_.Repetition`이 비면 그 줄을 안 찍는다).

**재등록 명령(실행은 코디네이터 — 구현자는 돌리지 않는다):**

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\register-task.ps1 -Job notes
# 확인: (Get-ScheduledTask -TaskName Ah-NotesRunner).Triggers        → AtLogOn 1개·Repetition 없음
#       (Get-ScheduledTask -TaskName Ah-NotesRunner).Settings        → RestartCount 999·RestartInterval PT1M·ExecutionTimeLimit PT0S
#       (Get-ScheduledTask -TaskName Ah-WeeklyRunner).Settings       → 무변(PT12H)
```

**10b. `src/app/status/note-policy.tsx` 문구**

> ⚠ 이 파일은 **T8 Step 20이 이미 크게 고쳐 놓았다** — 머리주석 교체·`RUN_NOW_HINT` 상수 신설·`PausedNotice` 삽입으로 줄 번호가 밀려 있다. 줄 번호가 아니라 **문자열**로 찾고, T8이 세운 "문구 한 원천"(`RUN_NOW_HINT`)을 리터럴로 되돌리지 않는다. 여기서 고치는 것은 **그 상수의 값 하나 + T8이 손대지 않은 두 자리**뿐이다.

① `RUN_NOW_HINT` **상수 값만** 바꾼다(선언 한 자리 — `title={RUN_NOW_HINT}`·`setMsg(...)`·말미 안내문은 그 상수를 읽으므로 **손대지 않는다**):

```tsx
/** "지금 실행" 안내 한 원천(§7.10) — 버튼 title·안내문·누른 뒤 메시지가 같은 말을 해야 한다. */
export const RUN_NOW_HINT = "시간 창을 무시하고 즉시 1회 실행합니다(데몬이 떠 있으면 바로 시작)";
```

② 상태 줄(T8 미접촉) — `"활성 · 다음 틱에서 실행 예정"` → `"활성 · 즉시 처리 대기"`.

③ 말미 안내문 문단(T8이 첫 문장만 고쳤다)에 시간 창의 뜻을 한 문장 **덧붙인다** — 첫 문장은 그대로 두고 그 다음 줄에 삽입:

```tsx
        시간 창은 <strong>개념 보강·검증에만</strong> 적용됩니다: note·suggest는 논문이 준비되는 대로 즉시, enrich·verify만 이 창 안에서 돕니다.
```

종전 문구는 창이 모든 단계에 걸리는 것처럼 읽혀 즉시 처리(D9)와 정면으로 어긋났다. 머리주석은 T8이 이미 상주 데몬 문구로 바꿔 놓았으므로 **다시 손대지 않는다**.

```bash
npx vitest run tests/home tests/notes tests/api --maxWorkers=4   # RUN_NOW_HINT 핀은 tests/home/note-policy-options.test.ts에 있다 —
                                                                 # 상수 값을 바꿨으므로 그 핀 문자열도 새 값으로 함께 갱신한다
npx vitest run --maxWorkers=4                           # 전량
npx tsc --noEmit -p .
```

**10c. 커밋 E**

```bash
cat > .superpowers/sdd/2026-09-19-inbox-journey/cm-T9-5.txt <<'EOF'
chore(ops): 스케줄러를 로그온 트리거 + 무제한 재시작으로 · 정책 화면 문구

Ah-NotesRunner는 이제 60분 반복 틱이 아니라 로그온 1회로 뜨는 상주 데몬이다(-IntervalMinutes
파라미터·문구 제거). 실행 시간 제한을 없애고(TimeSpan::Zero) 실패 시 1분 뒤 999회 재시작을 건다 —
기동 복구가 있어 강제 종료가 안전하기 때문에 "죽으면 바로 다시"가 가장 단순한 가용성 장치다.
weekly는 무변(12시간 제한·일요일+로그온).

/status 문구: T8이 세운 RUN_NOW_HINT 한 원천의 값에 "데몬이 떠 있으면 바로 시작"을 더하고, 상태
줄의 "다음 틱에서 실행 예정"을 "즉시 처리 대기"로 바꾸고, 시간 창의 뜻을 명시한다 — note·suggest는
논문이 준비되는 대로 즉시, enrich·verify만 이 창 안에서. 종전 문구는 창이 모든 단계에 걸리는
것처럼 읽혀 즉시 처리(D9)와 정면으로 어긋났다.

재등록(코디네이터): powershell -ExecutionPolicy Bypass -File .\scripts\register-task.ps1 -Job notes

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git add scripts/register-task.ps1 src/app/status/note-policy.tsx
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T9-5.txt
```

---

- [ ] **Step 11: 통합 검문(커밋 없음)**

```bash
npx tsc --noEmit -p .                                   # 0 오류
npx vitest run --maxWorkers=4                           # 전량 초록
# 폐지 확인
grep -rn "note-run-guard\|noteRunStaleMsFor\|NOTE_RUN_STALE\|isNoteRunLocked" src scripts tests   # 0건
grep -rn "IntervalMinutes\|반복 틱\|60분마다" scripts/register-task.ps1                            # 0건
grep -rn "mapStatus, \"active\"\|mapStatus: \"active\"" src/notes/select-targets.ts                # 0건
# 웹 서버 무호출(규율 — NOTIFY만)
grep -rn "callProvider\|execFileSync" src/app/api/notes src/ingest/queue.ts                       # 0건
# 상수 한 원천(리터럴 두 벌 금지)
grep -rn "7101\|note_runner\|30_000" src/notes src/ingest scripts | grep -v "@/db/schema"          # 선언 외 리터럴 0건
grep -n "RUN_NOW_HINT" src/app/status/note-policy.tsx   # 선언 1 + 사용 2 이상(문구 한 원천 유지 — T8 소유)
# T8 결과가 살아 있는가(T9가 덮지 않았는지)
grep -n "BlockedSignal" src/ops/job-runs.ts scripts/note-run.ts   # job-runs 선언+catch 갈래 · 러너 blockOn·catch
grep -n "pausedReason" scripts/note-run.ts              # runOnce 1-b 가드 + 데몬 pump 두 자리
git status --short                                      # .claude/·output/·storage/·.superpowers/ 스테이지 0건
git log --oneline -5                                    # 커밋 A~E 다섯 줄
grep -rn "기존 코드 그대로\|기존 그대로\|…" scripts/note-run.ts src/notes/note-runner-loop.ts   # 자리표시자 잔여 0건
```

실측이 필요한 잔여 3건은 **코디네이터 몫**이며 플랜에 기록만 한다: ① 실 LISTEN/NOTIFY 왕복(데몬 띄운 상태에서 논문 1편 업로드 → `paper_ready` 로그 → 즉시 note→suggest) ② 두 번째 `npm run notes:run`이 "이미 러너가 살아 있다" 후 exit 0 ③ 작업 스케줄러 재등록 후 `Get-ScheduledTask` 출력 확인.


---

### Task 10: docs — ARCHITECTURE §5 "J — 인박스 여정 사이클" 배너 · §2 소유권 표 journey 2행 · 단계 이름 대응표 · 체크리스트 `ENRICH_*` 개명 (스펙 §12·§9·§13 — docs 단독 · 실측·커밋 뒤 채우기는 코디네이터)

> **구현자 제약(HEADER 재기재):** `claude -p`·codex 실행 금지(실측은 코디네이터) · 실DB 쓰기 금지·마이그레이션 적용 금지(생성은 T1) · dev 서버 재시작 금지 · 실 네트워크 금지 · `.claude/`·`storage/`·`output/`·`.superpowers/` 커밋 금지 · `git add` 경로 지정 · 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`(`git commit -F`, BOM 금지) · ARCHITECTURE.md는 Edit 단일 줄 치환만 · 전량 vitest는 `--maxWorkers=4` · 기존 테스트 핀 깨지면 의도된 변경만 갱신(이유를 커밋 메시지에).

> **파일 성질(착수 전 필독):** `docs/ARCHITECTURE.md`는 **CRLF · UTF-8 · 매우 긴 줄(최대 1,278자)** 파일이다(`file docs/ARCHITECTURE.md` → `with CRLF line terminators` 실측 2026-09-19). 편집은 **Edit 도구의 단일 줄 치환만** — `old_string`은 현재 파일의 **한 줄 전체** 또는 **그 줄 안의 고유 부분 문자열**. PowerShell `Get-Content`/`Set-Content`·`Out-File`·`sed -i`·전체 재저장 **금지**(운영 함정 ⑦ 한글·CRLF 파손). 착수 시 `git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md`가 **빈 출력**임을 먼저 확인한다(2026-09-19 실측: 작업 트리 변경 0, `git status --porcelain`은 `?? .claude/`·`?? output/`뿐).
>
> **선행 조건:** T1~T9가 전부 커밋되어 있어야 한다. 특히 **T7(이름 정리)이 끝난 뒤**라야 한다 — Step 3의 `ENRICH_ALLOWED_TOOLS`·`ENRICH_NOUN`·`ENRICH_SECTION_LABELS`는 T7이 실제로 만든 심볼 이름이고, 문서가 코드보다 앞서면 안 된다. 착수 전 확인: `grep -rn "PASS_D_ALLOWED_TOOLS\|PASS_D_NOUN\|PASS_D_SECTION_LABELS" src/ | wc -l` → **0**.
>
> **수치 자리 규약:** 배너의 `<실측: …>`는 **코디네이터가 Step 10(통합 실측) 뒤 Step 11에서 Edit 단일 줄 치환으로 채운다**. 구현자는 `<실측: …>` 표기를 그대로 둔 채 Step 9에서 커밋하고, 코디네이터가 채우기 전에는 사이클을 닫지 않는다(빈칸으로 병합 금지 — 기관 사이클 Step 21 관례). 잔여 0 확인 명령은 Step 11에 있다.

**Files:**
- Modify `docs/ARCHITECTURE.md` — 착수 시점 줄 번호 기준 **6자리**(`:142`는 Step 2·Step 6이 순서대로 두 번 만진다 — 치환 내용이 달라 충돌하지 않는다):
  - §2 상태 소유권 표 `:142`(`| job_runs |` 행) 뒤 — journey 2행 추가 (Step 2)
  - §2 확장 체크리스트 `:162`(tsc 강제 9자리 줄) — 부분 문자열 2건 치환 (Step 3)
  - §5 `:253`(`## 5. 실행 제안`) 뒤 — 단계 이름 대응표 1줄 삽입 (Step 4)
  - §5 `:305`(`### G — 성장 관측 …`) **앞** — J 배너 블록 삽입 (Step 5)
  - §2 표 `:132`(papers 행)·`:141`(note_run_policy 행)·`:142`(job_runs 행) 비고 갱신 (Step 6 — **필수**)
- **생성 금지 / 무접촉**:
  - `README.md` — **이 리포에 존재하지 않는다**(실측 2026-09-19: 루트 `ls`에 없음). 새로 만들지 않는다(플랜 범위 밖 · "문서 파편화 금지" 사용자 선호). 러너 실행·Pass 표기·60분 틱 문구가 실제로 사는 곳은 `scripts/register-task.ps1`(T9 소유 — T10 무접촉)과 `src/app/status/note-policy.tsx`(T8·T9 소유)다.
  - `SESSION_HANDOFF.md` — 2026-07-22 작성·LF 파일이며 ARCHITECTURE.md 머리말이 "낡아 이 문서가 대체"라고 이미 선언했다. `grep "Pass\|러너\|note-run"` → 0건. **무접촉**.
  - `.env.example` — **무변**(Step 7에서 확인만). 이번 사이클은 환경변수를 추가하지 않는다(정책 3컬럼은 DB, 러너 상수는 `src/db/schema.ts`).
  - `docs/diagrams/architecture-2026-09-19.*` — archify 산출물이라 "노트 60분 틱" 문구가 박혀 있으나 **재생성 대상**이다(T10 수기 편집 금지 · 이 사실은 Step 5 배너의 **이월 줄에 문장으로 적는다** — R9).

**Interfaces:**
- **Consumes**(전부 앞 태스크가 이미 커밋한 사실 — T10은 이름을 문서에 기록만 한다)
  - T1 `src/journey/stage.ts`(`getJourneyStage`·`JourneyStage`·`JOURNEY_ACTIVE_STAGES`·`isAwaitingNotes`) · `drizzle/0048_inbox_journey.sql` · papers 컬럼 4 · `paperEvents.acknowledgedAt` · `noteRunPolicy.pausedReason/pausedAt/resetAt` · `jobRuns.status`
  - T4 `src/journey/card-data.ts`(`loadJourneyCardData`)·`src/journey/queue.ts`(`loadJourneyQueue`)·`src/app/journey/journey-card.tsx`(`JourneyCard`)
  - T7 `ENRICH_ALLOWED_TOOLS`·`ENRICH_NOUN`·`ENRICH_SECTION_LABELS`(구 `PASS_D_*`) · `--stage note|suggest|enrich|verify|all`
  - T8 `classifyProviderFailure`·`LimitError`·`pausePolicy`/`resumePolicy` · T9 `NOTE_RUNNER_LOCK_KEY`·`NOTE_RUNNER_CHANNEL`·`planNextWork`
- **Produces**(뒤 태스크 없음 — 마지막 태스크)
  - `docs/ARCHITECTURE.md` §5 **J 배너**(다음 사이클 = 사이클 2 "앵커 묶음"의 브리프 재료) · §2 소유권 표 **journey 2행**(새 경계 모듈 등재 = §2 규약 "여기 등재가 곧 승인") · §5 **단계 이름 대응표 한 줄**(문서 전체의 옛 "Pass X" 표기를 읽는 열쇠)

---

- [ ] **Step 1: 착수 확인(읽기만 — 편집 0)**

```bash
git branch --show-current
git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md      # 빈 출력이어야 한다
git status --porcelain -- docs/                          # 빈 출력이어야 한다
file docs/ARCHITECTURE.md                                # "with CRLF line terminators" 포함
grep -rn "PASS_D_ALLOWED_TOOLS\|PASS_D_NOUN\|PASS_D_SECTION_LABELS" src/ | wc -l   # 0 (T7 완료 확인)
grep -n "^## 5\. 실행 제안$" docs/ARCHITECTURE.md        # 1줄
grep -n "^### G — 성장 관측" docs/ARCHITECTURE.md        # 1줄
grep -n "^| job_runs | \*\*O\*\*(recordRun)" docs/ARCHITECTURE.md   # 1줄
```

빈 출력이 아니면 **멈추고 코디네이터에 보고**한다(타 세션 미커밋 변경이 섞이면 CRLF 파손 감지가 무력해진다).

---

- [ ] **Step 2: (b) §2 상태 소유권 표 — journey 2행 추가**

§2 "상태 소유권 표"의 **마지막 행**(`| job_runs | …`) 뒤에 두 행을 잇는다. 표는 4칸(`상태 | 쓰기 | 읽기 | 비고`)이므로 파이프 5개를 유지한다.

`old_string`(현재 파일의 한 줄 전문 — `:142`):
```
| job_runs | **O**(recordRun) | O | 요약 키 satisfies · 요약 키 +3(llmClaude·llmCodex·llmFallbacks)·model=공급자 라벨 |
```

`new_string`(원래 줄 + 새 2행):
```
| job_runs | **O**(recordRun) | O | 요약 키 satisfies · 요약 키 +3(llmClaude·llmCodex·llmFallbacks)·model=공급자 라벨 |
| `src/journey/*`(stage·card-data·queue) | **상태 없음** — 쓰기 0 | E(/inbox 큐·Home 정리 블록)·R(/papers/[id] 카드)·O(뱃지 loadOpsQueueCounts) | **파생 경계 모듈**(2026-09-19 J 사이클 신설): 여정 단계는 새 표가 아니라 papers 컬럼 4 + classify_inbox pending의 **투영**이다 · 단계 규칙 단일 원천(`getJourneyStage` — `paper-next-action.ts`가 호출해 repair/classify/suggest를 얻는다, 규칙 이중 기술 금지) · **도메인 R/E 경계**: 소유는 E(엔티티·렌즈 화면)이되 R(논문 페이지)이 같은 카드를 소비하므로 새 소비자는 로더 1개씩 여기 등재 |
| `src/app/journey/*`(JourneyCard 4종·journey-keys) | **E**(화면) | E(/inbox)·R(/papers/[id] collapsed)·Home(inline) | 카드 컴포넌트 **한 벌**(variant inline/focus/collapsed로만 갈린다 — 화면별 사본 금지) · 쓰기는 전부 API 경유(§3 화면 규율) · 처리 API는 논문 단위 한 트랜잭션·재처리 409 |
```

확인:
```bash
grep -n "src/journey/\*" docs/ARCHITECTURE.md            # 1줄
grep -n "src/app/journey/\*" docs/ARCHITECTURE.md        # 1줄
git diff --numstat --ignore-cr-at-eol -- docs/ARCHITECTURE.md   # "2	0	docs/ARCHITECTURE.md" (순수 추가 2줄 — 기존 job_runs 줄은 무변)
```
표 정렬 눈검수: 새 2행의 파이프가 각각 **5개**인지.

---

- [ ] **Step 3: (d) §2 확장 체크리스트 — `PASS_D_*` 9자리 명칭 → `ENRICH_*`(같은 한 줄, 부분 문자열 2건)**

대상은 §2 확장 체크리스트의 **"tsc 강제 … 정의 9자리" 줄 하나**(`:162`)다. 이 줄은 1,960바이트이므로 **줄 전체를 old_string으로 쓰지 않고**, 줄 안의 고유 부분 문자열 2군데만 바꾼다(둘 다 파일 전체에서 **1회**만 나타남을 Step 1과 아래 명령으로 확인). 프로즈의 "Pass D 주기 정책"·"주간 D" 같은 **서술 표기는 그대로 둔다**(스펙 §9 규칙: 표·배너의 "Pass X" 표기는 존치하고 §5 대응표로 읽는다 — 바꾸는 것은 **코드 심볼 이름뿐**).

참고로 **해당 줄의 현재 전문**(인용 — 편집은 아래 두 부분 문자열로만 한다):
```
- tsc 강제(schema enum에 kind 추가 시 빨강): 정의 **9자리** — `entity-kind-tables.ts`의 ENTITY_KIND_TABLES(테이블·컬럼 좌표 — link.quotes는 `AnyPgColumn | null`: 링크 테이블에 quotes가 없는 kind(paper_authors)를 null로 표면화)·ENTITY_NOT_FOUND·PASS_D_ALLOWED_TOOLS·**ENRICH_SCHEDULE**(Pass D 주기 정책 — on_demand kind는 PeriodicKind 좁힘으로 주간 D에서 tsc 배제, 저자 사이클 신설) / `entity-kind-ui.ts`의 ENTITY_PAGE_HREF·ENTITY_MARKDOWN / `prompts.ts`의 PASS_D_NOUN·PASS_D_SECTION_LABELS / `entity-labels.ts`의 **SECTION_LABEL_BY_KIND**(절 제목 — 저자 사이클에서 수동 자리였던 것을 tsc 자리로 전환). 인덱싱 소비처는 저자 실측 **10자리**(TS7053 — enrich-excerpts 1·enrich-targets 2·entity-description 1·entity-history 2·section-edit 1·note-channels 3)이며 테이블을 채우면 자동 소멸. 두 enum(entity_sections/revisions) 동기는 별도 트립와이어. **기관 재실측(2026-09)**: 정의 9자리·인덱싱 10자리 **그대로 재현** — 컴파일 실험 (a) `entity_kind` enum에 `'institution'`만 넣으면 정의 **9자리**가 빨강 + 부수 1줄(`entity-kind-ui.ts` TS7006 — 9자리를 채우면 같이 사라진다), 10자리는 표를 다 채우자 전량 자동 소멸. 트립와이어 재실험 (c): `_entityKindEnumSync`를 지우면 빨강 **9건 = 트립와이어 1 + drizzle insert/where 오버로드 부수 TS2769 8**(다음 사이클이 "1건"으로 읽지 않도록 적는다 — 트립와이어가 없으면 enum 불일치가 무관해 보이는 오버로드 오류 8개로 흩어진다는 것이 그 자리의 존재 이유다). 표에서 처음 나온 형태 둘: `link.quotes: null`에 이어 **`aliases: null`**(별칭이 컬럼이 아니라 **원장 테이블**인 kind — dedup 경로가 컬럼 aliases를 전제하지 않는다는 것이 여기서 처음 증명됐다)·`cwcDescription: null`.
```

**Edit ①** — `old_string`:
```
ENTITY_NOT_FOUND·PASS_D_ALLOWED_TOOLS·**ENRICH_SCHEDULE**
```
`new_string`:
```
ENTITY_NOT_FOUND·ENRICH_ALLOWED_TOOLS(구 PASS_D_ALLOWED_TOOLS)·**ENRICH_SCHEDULE**
```

**Edit ②** — `old_string`:
```
/ `prompts.ts`의 PASS_D_NOUN·PASS_D_SECTION_LABELS /
```
`new_string`:
```
/ `prompts.ts`의 ENRICH_NOUN·ENRICH_SECTION_LABELS(구 PASS_D_NOUN·PASS_D_SECTION_LABELS — 2026-09-19 이름 정리) /
```

확인:
```bash
grep -c "ENRICH_ALLOWED_TOOLS" docs/ARCHITECTURE.md      # 1
grep -c "ENRICH_NOUN·ENRICH_SECTION_LABELS" docs/ARCHITECTURE.md   # 1
git diff --numstat --ignore-cr-at-eol -- docs/ARCHITECTURE.md      # "3	1	docs/ARCHITECTURE.md"(누적)
```
Edit ①②는 **같은 한 줄**이므로 이 Step의 증감은 `+1 / -1` 하나뿐이고, 누적은 `+3 / -1`(Step 2의 순수 추가 2 + 이 줄 1)이다. 다른 숫자가 나오면 CRLF 파손이거나 다른 줄을 건드린 것 — 되돌리고 보고한다.

> 남겨 두는 자리(의도 — 이번 태스크 범위 밖): `:136`(소유권 표 `passDVersion = … PASS_D_VERSION`)·`:163`(`parsePassDOutput`)·`:172`·`:175`(기관 적용 실측표의 두 행)은 **과거 사이클의 실적 기록**이라 그대로 둔다. 스펙 §9 규칙대로 §5 대응표(Step 4)가 이들을 읽는 열쇠다.

---

- [ ] **Step 4: (c) §5 머리 — 단계 이름 대응표 한 줄 삽입**

`## 5. 실행 제안` **바로 뒤**에 넣는다(아래 배너들이 전부 옛 "Pass A/B/D/V" 표기를 쓰므로, 열쇠가 절 머리에 있어야 한다).

`old_string`(현재 파일의 한 줄 전문 — `:253`):
```
## 5. 실행 제안
```

`new_string`(원래 줄 + 빈 줄 + 대응표 1줄):
```
## 5. 실행 제안

> **단계 이름 대응표**: 구 Pass A/B/D/V = `note`·`suggest`·`enrich`·`verify`(2026-09-19 이름 정리 — 본문의 옛 표기는 이 표로 읽는다). 코드 심볼·컬럼·CLI(`--stage note|suggest|enrich|verify|all`)·화면 문구는 신 이름만 쓰고, 아래 배너·§2 실측표의 옛 표기는 그 사이클의 역사 기록이라 존치한다. 구 Pass C는 구현된 적이 없고 사이클 2의 `cluster`로 흡수된다.
```

확인:
```bash
grep -n "단계 이름 대응표" docs/ARCHITECTURE.md          # 1줄(§5 머리)
git diff --numstat --ignore-cr-at-eol -- docs/ARCHITECTURE.md   # "5	1	docs/ARCHITECTURE.md"(누적 — 이 Step은 순수 추가 2줄)
```

---

- [ ] **Step 5: (a) §5 — "J — 인박스 여정 사이클" 완료 배너 삽입**

§5의 마지막 완료 항목(`### P2 — 개인 루프`) **뒤**, `### G — 성장 관측` **앞**에 넣는다. 한 줄 = 한 배너 항목(기관 `I` 배너와 같은 문체: 굵은 표제 + 괄호 안 사실, 항목 사이 ` · `).

`old_string`(현재 파일의 한 줄 전문 — `:305`):
```
### G — 성장 관측 (카운터만 지금·전환은 임계 도달 시)
```

`new_string`(배너 12줄 + 빈 줄 + 원래 줄):
```
### ~~J — 인박스 여정 사이클~~ **완료(2026-09-19 · inbox-journey 병합)** — T1~T10 전부 이행
커밋 <실측: n>개(태스크 10 × 본체+리뷰 라운드 + 코디네이터 <실측: n>): <실측: 태스크별 해시 목록>. 테스트 <실측: 착수 N>→**<실측: 종료 N>** · tsc 0 · 0048 적용(실DB 전량 비운 뒤 첫 마이그레이션 — 백필 0) ·
**여정 5단계 파생**(`src/journey/stage.ts` 순수 `getJourneyStage`: repair → confirm_meta → classify → suggest → done — **새 표 없이** papers 컬럼 4(meta_source·meta_confirmed_at·triage_confirmed_at·why_note) + classify_inbox pending 3 kind에서 계산 · `paper-next-action.ts`가 같은 함수를 호출해 규칙 이중 기술 0 · 표시 전용 보조 상태 `awaiting_notes`는 남은 수에 안 센다) ·
**카드 4종 = 한 컴포넌트**(`JourneyCard` variant inline/focus/collapsed + `loadJourneyCardData` 한 로더 — 복구·메타 확인·분류·정리 · 처리 API는 전부 논문 단위 한 트랜잭션, 이미 처리된 행은 409, 실패는 카드 안 오류 한 줄) ·
**/inbox = 여정 큐**(단계 순 → 도착 순 목록 + `?mode=focus` 한 편 모드(j·k·Enter·Esc) + `?paper=` 계약 유지 · nav 뱃지는 카드 수가 아니라 **논문 수** · 폐지: 미매핑·분화·병합 절과 주간 `evolution` 스텝 — 내 Area 층은 **생산·표시만 끊고** 표·소비자 26파일 무접촉 동결(사이클 2 이월)) ·
**Home 3블록**(정리 1장 + 읽기 + 회수 · New 절 폐지(여정 큐가 흡수) · 별지도 compact · 흡수 알림 `absorbed_duplicate` 한 줄 + [닫기] → acknowledged_at) ·
**러너 = 상주 데몬**(`pg_try_advisory_lock` 하나 + `LISTEN note_runner`(paper_ready·run_now·resume) + 30초 안전망 · note→suggest는 **시간 창 무시 즉시 처리**·논문당 순차(동시 1편), enrich·verify는 정책 창 안 예산대로 · 기동 시 미완 job_runs를 `aborted`로 종결 · note-run-guard·NOTE_RUN_STALE_MS 폐지(연결 끊기면 잠금 자동 해제) · 수동 실행은 잠금 실패 시 `NOTIFY 'run_now'` 후 종료 = 데몬을 깨우는 손잡이 · 웹 서버는 여전히 LLM을 부르지 않는다(runNextJob의 NOTIFY만)) ·
**한도 = `blocked ≠ failed`**(`classifyProviderFailure` 순수 판정(429·키워드표·epoch 추출, 없으면 null — 지어내지 않음) → `LimitError` → note_run_policy paused 3컬럼 일시정지 · **자동 백오프·자동 재개 없음** · /status 카드 [재개] → `POST /api/notes/policy { resume: true }` → `NOTIFY 'resume'`) ·
**이름 정리**(note·suggest·enrich·verify — 파일·심볼·컬럼(`pass_b_version`→`suggest_version`)·CLI(`--pass`→`--stage`)·화면 문구 전량, `git mv`로 이력 보존 + 소스 전역 구 심볼 38종 + `--pass`(T7 Step 15 `FORBIDDEN` 목록이 정본) 0건 트립와이어 · 다른 태스크와 파일이 겹쳐 **단독 태스크로 뒤에** 돌렸다) ·
**초기 실측**(비운 서재의 첫 논문): 업로드 <실측: n>편 → 큐 도착·분류 카드 → 확인 → NOTIFY로 note 시작까지 <실측: s>초(옛 60분 틱 대비) → suggest <실측: s>초 → 정리 카드 제안 <실측: n>건 → done · Home "정리할 것 없음" 0편 · **한도 경로는 미실측**(`--once`로 강제 재현이 불가 — `classifyProviderFailure` 단위 테스트가 유일한 핀) ·
잔무: 정상 종료 대기(스펙 §7.6 선택 — 미구현, 강제 종료 안전성은 D11에 기댄다) · `job_runs.ok` boolean 병존(status와 동기 유지, 소비자 이관 뒤 다음 사이클 삭제) · classify_inbox 구 kind 4종(unmapped_task·split_proposal·merge_proposal·note_area_suggest) 생산·표시만 끊고 enum·행 존치 · 리뷰 잔여 <실측: n>건.
이월: 스펙 §13 — 앵커 ≤6(임베딩 중심)·잔여 자동 군집·/graph 승격 제안·앵커 설명 한 줄·suggest 컨텍스트에 앵커 주입·Pass C 대체 `cluster`·my_areas/task_area_map/구 kind 4종 삭제·그래프 색 "상위 6 + 회색"·멘탈 모델 최상위 계층·읽기 이력 취향 신호·"왜" 축 묶음·백업 PDF 중복 검토·job_runs.ok 삭제. 문서·산출물 이월 2건: `docs/diagrams/architecture-2026-09-19.{html,archify.json,visual-check.json}`의 "주간 일 03:00 · 노트 60분 틱" 문구 **16곳**은 상주 데몬 전환으로 사실이 아니게 됐다 — **데몬 실측 뒤 archify로 재생성**한다(archify 산출물이라 수기 편집 금지) · 아래 §5 "추천 순서"의 "→ Pass C" 한 줄은 구현된 적 없는 단계이므로 **사이클 2의 `cluster`로 흡수**한다(스펙 §13).

### G — 성장 관측 (카운터만 지금·전환은 임계 도달 시)
```

확인:
```bash
grep -n "J — 인박스" docs/ARCHITECTURE.md                # 1줄(배너 표제)
grep -n "^### G — 성장 관측" docs/ARCHITECTURE.md        # 1줄(그대로 살아 있음)
git diff --numstat --ignore-cr-at-eol -- docs/ARCHITECTURE.md   # "18	1	docs/ARCHITECTURE.md"(누적 — 이 Step은 순수 추가 13줄 = 배너 12 + 빈 줄 1)
sed -n '/^### ~~J — 인박스 여정 사이클/,/^### G — 성장 관측/p' docs/ARCHITECTURE.md | grep -o '<실측:' | wc -l   # 10
```
`<실측:` **10건**(2번째 줄 5 = 커밋 수·코디네이터 커밋 수·해시 목록·테스트 착수·테스트 종료 / "초기 실측" 줄 4 = 편수·note 시작 초·suggest 초·제안 건수 / "잔무" 줄 1 = 리뷰 잔여 건수). 이 10건이 **Step 11에서 0이 되는 것**이 사이클 완료 조건이다. 이월 줄에 더한 문서·산출물 2건(다이어그램 16곳·"→ Pass C")은 확정 사실이라 `<실측:` 자리를 만들지 않는다 — 그래서 **여기 기대값은 그대로 10**이다.

---

- [ ] **Step 6(필수 — RULINGS R9 승인): §2 표 비고 3줄 갱신**

§2 규약 "**새 쓰기 경로는 여기 등재가 곧 승인**"에 걸리는 자리가 이번 사이클에 셋 생겼다. R9가 이 Step의 수행을 확정했으므로 건너뛰지 않는다 — 등재를 빼면 papers 여정 컬럼 4·`note_run_policy` paused 3컬럼·`job_runs.status`가 **규약상 승인되지 않은 쓰기 경로**로 남는다.

**①** `old_string`(`:132`):
```
| papers·서지·인용·venue·잡 계열 | **C** | 전 도메인 | applyVenue 단일 관문·source 격리 |
```
`new_string`:
```
| papers·서지·인용·venue·잡 계열 | **C** | 전 도메인 | applyVenue 단일 관문·source 격리 · **명시 예외(2026-09-19 J)**: 여정 확인 컬럼 4(meta_source·meta_confirmed_at·triage_confirmed_at·why_note)는 사용자 확인 API(meta-confirm·triage·retry override)가 쓴다 — 수집 스텝이 쓰는 meta_source를 제외하면 전부 actor user 경로 |
```

**②** `old_string`(`:141`):
```
| note_run_policy | **O**(정책 API)·K(저자 갱신·재검증 API — runNowRequested true만, 명시 예외) | K(러너) | +provider·fallback·codexModel(0046 — LLM 공급자 이중화) |
```
`new_string`:
```
| note_run_policy | **O**(정책 API)·K(저자 갱신·재검증 API — runNowRequested true만, 명시 예외)·K(러너의 한도 일시정지 — pausedReason/pausedAt/resetAt, 명시 예외) | K(러너) | +provider·fallback·codexModel(0046 — LLM 공급자 이중화) · +paused 3컬럼(0048 — 한도는 `blocked ≠ failed`, 재개는 사람만) |
```

**③** `old_string`(`:142` — Step 2에서 이미 한 번 나왔지만 **내용은 바뀌지 않았으므로** 그대로 매칭된다):
```
| job_runs | **O**(recordRun) | O | 요약 키 satisfies · 요약 키 +3(llmClaude·llmCodex·llmFallbacks)·model=공급자 라벨 |
```
`new_string`:
```
| job_runs | **O**(recordRun) | O | 요약 키 satisfies · 요약 키 +3(llmClaude·llmCodex·llmFallbacks)·model=공급자 라벨 · +status(0048 — ok/failed/blocked/aborted, 구 ok boolean과 동기 유지하며 소비자 이관 뒤 다음 사이클 삭제) |
```

확인:
```bash
git diff --numstat --ignore-cr-at-eol -- docs/ARCHITECTURE.md   # "21	4	docs/ARCHITECTURE.md"(누적 — 이 Step은 3줄 치환 = +3/-3, 누적 18/1 → 21/4)
```

---

- [ ] **Step 7: 무변 확인 — `.env.example` · README 부재 · 타 파일 무접촉**

```bash
git diff --stat -- .env.example          # 빈 출력(무변)
test -f README.md && echo EXISTS || echo "README.md 없음 — 생성하지 않음"
git status --porcelain | grep -v '^?? \.claude/' | grep -v '^?? output/'   # ' M docs/ARCHITECTURE.md' 한 줄만
git diff --stat                          # docs/ARCHITECTURE.md 한 파일만
```

`README.md 없음`이 기대값이다. **만들지 않는다** — 러너 실행·단계 표기·틱 설명의 실제 거처는 `scripts/register-task.ps1` 머리주석(T9가 "반복 틱 → 로그온 트리거"로 이미 갱신)과 `/status` 정책 카드 문구(T9가 "다음 틱(최대 60분)" → "즉시"로 이미 갱신)다.

---

- [ ] **Step 8: CRLF 파손 감지 — 같은 수치가 두 번 나와야 한다**

```bash
git diff --stat -- docs/ARCHITECTURE.md
git diff --stat --ignore-cr-at-eol -- docs/ARCHITECTURE.md
file docs/ARCHITECTURE.md
```

- 두 `--stat`의 **insertions/deletions가 정확히 같아야** 한다. 다르면(예: 앞엣것만 300줄대) 파일이 통째로 LF로 재저장된 것 = **CRLF 파손** → `git checkout -- docs/ARCHITECTURE.md`로 되돌리고 Edit 단일 줄 치환으로 다시 한다.
- 기대값: `1 file changed, 21 insertions(+), 4 deletions(-)` 하나뿐이다(Step 6이 필수이므로 갈래가 없다 — Step 2 +2 / Step 3 +1-1 / Step 4 +2 / Step 5 +13 / Step 6 +3-3). (git은 편집 연산이 아니라 **내용 최소 diff**를 세므로, 원래 줄을 그대로 둔 삽입은 추가 줄만 잡힌다 — Step 2·4·5가 그렇다.) `18 insertions(+), 1 deletion(-)`이 나오면 **Step 6을 빠뜨린 것**이다.
- `file`은 여전히 `with CRLF line terminators`를 포함해야 한다.
- 마지막으로 삽입 줄 수 자체를 센다: `git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md | grep -c '^+' ` → 위 insertions + 1(`+++ b/…` 헤더 1줄). 어긋나면 의도 밖 줄이 섞인 것.

---

- [ ] **Step 8-b: 최종 검문 — tsc 0 · 전량 vitest 초록(사이클 마지막 태스크이므로 커밋 전에 한 번 더 본다)**

```bash
npx tsc --noEmit -p .                       # 기대: 출력 0줄
npx vitest run tests --maxWorkers=4         # 기대: 전량 초록(실패 0) · 착수 시점과 같은 테스트 수
```

- 이 태스크는 `docs/ARCHITECTURE.md` 한 파일만 바꾸므로 **두 명령의 결과는 착수 시점과 같아야 한다**. 달라지면 그 원인은 T10이 아니라 T1~T9의 미검출 잔여이므로 **고치지 말고 코디네이터에 보고**한다(문서 커밋으로 남의 실패를 덮지 않는다).
- **문서만 바꿔도 트립와이어가 도는지 확인**: T7 Step 15의 이름 정리 트립와이어(T7 Step 15 `FORBIDDEN` 38종 + `--pass` 0건)는 **`src`·`scripts`·`tests`만 읽고 `docs/`는 읽지 않는다**. 즉 배너·§2 체크리스트에 남긴 옛 "Pass X" 역사 표기가 트립와이어를 깨우지 않는 것이 정상이다. 확인: `grep -rln "docs/ARCHITECTURE\|docs/diagrams" tests` → **0건**(문서를 읽는 테스트가 있다면 "표·배너의 옛 Pass 표기는 역사 기록으로 존치" 결정과 충돌하므로 고치지 말고 보고한다).

---

- [ ] **Step 9: 커밋(문서분 단일 커밋)**

메시지 파일 경로(리포 기준 고정): `.superpowers/sdd/2026-09-19-inbox-journey/cm-T10-1.txt`

```bash
mkdir -p .superpowers/sdd/2026-09-19-inbox-journey
# (아래 메시지 전문을 Write 도구로 .superpowers/sdd/2026-09-19-inbox-journey/cm-T10-1.txt 에 쓴다 — BOM 없는 UTF-8)
git add docs/ARCHITECTURE.md
git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T10-1.txt
```

- **`git add`에 넣는 경로는 `docs/ARCHITECTURE.md` 하나뿐이다.** 메시지 파일이 `.superpowers/` 밑에 있는 것은 의도이며(HEADER: `.superpowers/` **커밋 금지**), `git add .superpowers/…`나 `git add -A`는 금지다. 커밋 뒤에도 `git status --porcelain`에 `?? .superpowers/`가 남는 것이 정상이다.
- `README.md`는 **존재하지 않으므로 `git add`에 넣지 않는다**(넣으면 `pathspec 'README.md' did not match any files`로 커밋이 죽는다). 경로는 단일 열거 · 디렉터리 통째 금지.
- 메시지 파일은 **BOM 없는 UTF-8**으로 쓰고(`Write` 도구 사용, PowerShell `Out-File` 금지), 커밋 뒤 삭제한다.

```
docs: ARCHITECTURE §5 J 배너·소유권 표·단계 이름 대응표

- §5 "J — 인박스 여정 사이클" 완료 배너(여정 5단계·카드 4종·/inbox 여정 큐·Home 3블록·상주 데몬·한도 일시정지·이름 정리 · 잔무 3 · 이월 = 스펙 §13). 수치 자리는 <실측:…> — 코디네이터가 통합 실측 뒤 채운다.
- §2 상태 소유권 표에 src/journey/*(파생 경계 모듈 · 쓰기 0 · 단계 규칙 단일 원천)·src/app/journey/*(카드 한 벌 · 쓰기는 API 경유) 2행 등재.
- §5 머리에 단계 이름 대응표 한 줄: 구 Pass A/B/D/V = note·suggest·enrich·verify. 본문·표·배너의 옛 표기는 역사 기록으로 존치하고 이 줄로 읽는다.
- §2 확장 체크리스트 9자리 명칭 PASS_D_ALLOWED_TOOLS·PASS_D_NOUN·PASS_D_SECTION_LABELS → ENRICH_* (T7 개명 반영 · 같은 한 줄 부분 문자열 치환).
- §2 소유권 표 비고 3줄 갱신: papers 여정 확인 컬럼 4의 명시 예외(사용자 확인 API가 쓴다)·note_run_policy paused 3컬럼(러너의 한도 일시정지)·job_runs.status. §2 규약 "새 쓰기 경로는 여기 등재가 곧 승인"에 걸리는 자리라 필수로 넣었다.
- 배너 이월에 문서·산출물 2건 기록: docs/diagrams/architecture-2026-09-19.*의 "60분 틱" 16곳은 데몬 실측 뒤 archify 재생성(수기 편집 금지) · §5 "→ Pass C"는 사이클 2의 cluster로 흡수.

CRLF 파일이라 Edit 단일 줄 치환만 사용 · git diff --stat과 --ignore-cr-at-eol --stat 수치 일치 확인(21 insertions / 4 deletions).
문서만 바꿨으므로 tsc 0·전량 vitest 초록은 착수 시점과 동일(이름 정리 트립와이어는 docs를 읽지 않는다 — 배너의 옛 Pass 표기는 역사 기록으로 존치).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

---

**이하 Step 10~11 — 코디네이터 전담(서브에이전트 금지 · 실DB·러너·실측)**

- [ ] **Step 10: 통합 실측 절차(구현자는 실행하지 않는다 — 스펙 §12 롤아웃 ⑧)**

순서대로 수행하고 각 칸의 값을 기록한다. dev 정지 → migrate → 재기동 순서를 어기면 T1 코드가 없는 컬럼을 읽어 500이 난다(0043·0045·0047과 같은 함정).

1. **0048 적용**: dev 트리 정지(`taskkill //F //T`) → `npm run db:migrate` → `npm run dev`(워커 코드 반영 — 핫리로드 안 됨). 확인: `psql … "\d papers"`에 컬럼 4 · `"\d note_run_policy"`에 paused 3 · `"\d job_runs"`에 status · `paper_notes`에 `suggest_version`(구 `pass_b_version` 부재). "already exists"로 죽으면 `__drizzle_migrations` 정합.
2. **스케줄러 재등록**: `scripts/register-task.ps1 -Job notes`(본인 사용자 로그온 트리거 · 실패 시 1분 뒤 재시작 무제한 · **반복 틱 트리거 없음**). 확인: `schtasks /query /tn <작업명> /v /fo LIST`에 반복 간격이 없고 로그온 트리거가 있을 것. 비관리자 등록 `Access is denied 0x80070005`가 나면 트리거를 본인 사용자로 한정(운영 함정).
3. **데몬 기동 확인**: `npm run notes:run`(인자 없음) → 로그에 advisory lock 획득 · 미완 job_runs `aborted` 종결 수 · `LISTEN note_runner` 줄이 찍히는지. 둘째 터미널에서 다시 `npm run notes:run` → "데몬이 살아 있음" + `NOTIFY 'run_now'` 후 즉시 종료(수동 실행이 손잡이임을 확인).
4. **논문 1편 업로드** → `/inbox` 큐에 도착 · 단계 배지 확인.
5. **분류 카드** 표시 → primary 선택(또는 [건너뛰기]) → [확인] → `mapStatus = active` · `triage_confirmed_at` 기록.
6. **즉시 처리**: 데몬 로그에서 `paper_ready:<id>` 수신 시각 → note 시작 시각 → note 완료 → suggest 시작/완료 시각을 **초 단위로 기록**(배너 `<실측: s>초` 두 칸). 60분 틱을 기다리지 않는다는 것이 이 사이클의 본체다.
7. **정리 카드** 등장(제안 건수 기록) → 체크 조정 → [정리 완료] → 한 트랜잭션 처리 건수 응답 확인.
8. **done 확인**: `/inbox` 남은 수 0 · Home 정리 블록 "정리할 것 없음" · `/papers/[id]` 상단이 카드 대신 기존 배지로 복귀.
9. **한도 경로는 미실측**: `--once`로 한도 응답을 강제 재현할 수 없다(공급자 실응답에 의존). `npx vitest run tests/notes/llm-limit.test.ts --maxWorkers=4`(=`classifyProviderFailure` 단위 테스트: 429·키워드표·epoch 추출·null)로 대신하고, **배너 "초기 실측" 칸에 "한도 경로는 미실측"을 명기한다**(이미 문안에 포함 — 지우지 말 것).

- [ ] **Step 11: 배너 `<실측:…>` 채우기 + 최종 확인**

- Step 10의 값과 `git log --oneline master..inbox-journey`·`npx vitest run --maxWorkers=4`(테스트 수)로 배너의 `<실측: …>`를 **Edit 단일 줄 치환**으로 전부 채운다. 빈칸으로 병합하지 않는다.
- 확인:
  ```bash
  sed -n '/^### ~~J — 인박스 여정 사이클/,/^### G — 성장 관측/p' docs/ARCHITECTURE.md | grep -o '<실측:' | wc -l   # 0 (착수 시 10)
  grep -n "J — 인박스" docs/ARCHITECTURE.md
  git diff --stat -- docs/ARCHITECTURE.md
  git diff --stat --ignore-cr-at-eol -- docs/ARCHITECTURE.md    # 위와 같은 수치
  git add docs/ARCHITECTURE.md && git commit -F .superpowers/sdd/2026-09-19-inbox-journey/cm-T10-2.txt
  ```
  (코디네이터 커밋 메시지도 같은 폴더에 `cm-T10-2.txt`로 쓰고 `git add`에는 넣지 않는다 — `.superpowers/` 커밋 금지.)
- 병합 후: `npx vitest run --maxWorkers=4` 초록 재확인 → dev 재시작 → `/inbox`·`/status`·Home 200 확인 → `git diff --ignore-cr-at-eol HEAD~1 -- docs/ARCHITECTURE.md`로 문서 변경이 의도분뿐인지 최종 확인.

---

**코디네이터 확인 사항(T10이 손대지 않은 것 — 판단 필요)**

1. `docs/diagrams/architecture-2026-09-19.{html,archify.json,visual-check.json}`의 `"주간 일 03:00 · 노트 60분 틱"` 16곳(commit 826ab11 산출물)은 데몬 전환으로 사실이 아니게 됐다 — **Step 5 배너의 이월 줄에 "데몬 실측 뒤 archify 재생성"으로 기록했다(R9)**. 남은 판단은 재생성 시점(이번 사이클 끝 vs 사이클 2)뿐이고, T10은 산출물을 수기 편집하지 않는다.
2. §5 마지막 줄 "**추천 순서**: … → Pass C."(`:310-311`)의 `Pass C`는 **Step 5 배너 이월 줄에 "사이클 2의 `cluster`로 흡수"로 기록했다(R9)** · Step 4의 단계 이름 대응표에도 같은 사실이 한 줄 들어간다. 그 문장 자체를 치환하는 것은 (a)~(d) 밖이라 이번 태스크가 하지 않는다.
3. `SESSION_HANDOFF.md`(2026-07-22·LF)는 ARCHITECTURE 머리말이 이미 "낡아 이 문서가 대체"로 처리했고 러너·Pass 문구가 없어 무접촉했다.


---

