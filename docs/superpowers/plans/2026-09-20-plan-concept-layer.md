# 개념 층 자동화 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 새 개념을 전부 자동 승인하고 계보를 남기며, 큐레이터가 병합·개명은 자동(원장+되돌리기)·분리·폐기는 제안으로 정리하고, 개념 페이지를 4절 위키로 만든다. 여정의 정리(suggest) 단계는 폐지한다.

**Architecture:** 인입(`ingestSuggestions`)에서 새 개념을 3갈래(논문명 거절·규칙 fold·생성)로 즉시 처리하고 인박스 행을 계보 원장으로 남긴다. 큐레이터는 규칙 후보(새 개념·단일·mxbai 임베딩 이웃 쌍) → LLM 판정 1회 → `mergeMethod` 재사용 적용 + `method_revisions` 원장. 절 이력(`entity_revisions`)과 원장을 개념 페이지 "변경 이력" 한 타임라인으로 합친다. 러너 데몬 신호 `curate`·주간 스텝 `curate`가 같은 `runCurate`를 부른다.

**Tech Stack:** Next.js 16 App Router · Drizzle + Postgres 17(PGlite 테스트) · Vitest(`--maxWorkers=4`) · Ollama mxbai `embed(text)` · `claude -p`/codex 공급자 모듈(`src/notes/provider*`) — 실 호출은 러너만.

**Spec:** docs/superpowers/specs/2026-09-20-concept-layer-design.md

## Global Constraints
- `claude -p`·codex·데몬(`scripts/note-run.ts`)·`register-task`·dev 서버 재시작·실 네트워크·실DB 쓰기 금지 — 테스트는 PGlite(`tests/helpers/db.ts` `createTestDb`) + 주입 목. 마이그레이션은 **생성만**(적용은 코디네이터).
- 커밋: `git add` 경로 열거(`.claude/`·`storage/`·`output/`·`.superpowers/` 금지), 메시지는 `git commit -F <file>`(BOM 금지), 끝에 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`.
- `docs/ARCHITECTURE.md`는 Edit 단일 줄 치환만(CRLF 보존). PowerShell `Get/Set-Content`로 소스 편집 금지.
- 전량 검증: `npx vitest run --maxWorkers=4` + `npx tsc --noEmit`. 기존 테스트 2635/274 files 녹색 유지.
- 상수 정본: `AUTO_FOLD_MIN_SCORE = 0.6` · `CURATE_PAIR_MIN_SIM = 0.86` · `CURATE_BATCH_MAX = 30` · `SUGGEST_NEW_CAP = 3`(기존) · 절 키 `SECTION_KEYS = ["definition","history","usage","related"]`(순서 = 화면 순서) · 절 라벨(method/task/benchmark): definition "정의·핵심 아이디어" / history "역사와 변형" / usage "서재에서의 쓰임" / related "관련 개념과 차이" · author/institution은 history·related 라벨을 두되 프롬프트는 2절만 요구(빈 절은 렌더 안 함).
- 스키마 enum은 텍스트 enum(`text(..., { enum })`)이라 값 추가는 schema.ts만 — 마이그레이션 SQL은 컬럼·표·백필만.
- 시간: `timestamp`(tz 없음) + 세션 UTC(`PG_CONNECTION`) — 새 postgres() 호출부 없음.
- 안전장치(스펙 §3.2): `userTouched(methodId)` = `entity_sections.locked_at`(kind=method) ∨ `entity_revisions.action='user_edit'`(kind=method) ∨ `method_revisions.actor='user'` — 참이면 merge from·rename·discard 대상은 자동 적용 대신 `proposed`. `origin='cwc'` 끼리 merge도 `proposed`. 한 회차에 같은 개념은 첫 동작만.

## File Structure(요약 — 태스크별 Files가 정본)
- 스키마·마이그레이션: `src/db/schema.ts`, `drizzle/0049_concept_layer.sql`, `src/app/entity-labels.ts`
- 인입: `src/notes/auto-approve.ts`(신), `src/notes/ingest-note.ts`, `src/notes/merge-method.ts`(merged_into_id)
- 여정 축소: `src/journey/{stage,queue,card-data}.ts`, `src/app/inbox/*`, `src/app/journey/{suggest-card,suggest-body}.tsx` 삭제, `src/app/api/classify/batch` 삭제, `src/app/api/concepts/[id]/unlink/route.ts`(신), `src/notes/suggestion-batch.ts`, `src/app/home/triage-*`
- 큐레이터: `src/curate/{embed,candidates,prompt,parse,apply,guards,revert,proposals,run,history}.ts`(신)
- 러너·주간: `src/notes/note-runner-loop.ts`, `scripts/note-run.ts`, `src/ops/weekly-steps.ts`, `src/ops/weekly-handler.ts`, `src/ops/status-data.ts`, `src/app/status/*`, `src/app/api/notes/curate-now/route.ts`(신), `src/app/api/concepts/[id]/revert/route.ts`(신), `src/app/api/concepts/proposals/[revisionId]/route.ts`(신)
- 절 4개: `src/notes/prompts.ts`, enrich 대상 정렬 모듈, 절 파서
- 페이지: `src/app/concepts/[slug]/page.tsx`, `src/app/concepts/page.tsx`, 그래프 개념 노드 paperCount
- 문서: `docs/ARCHITECTURE.md` §5 "K — 개념 층 사이클" 배너 · §2 체크리스트

## Interfaces(태스크 간 계약 — 이름·시그니처는 여기가 정본)
- T1 스키마: `methods.createdAt: timestamp not null default now()`(**현행 methods에 created_at 없음** — 0049에서 추가, 기존 행은 now()) · `methods.createdBy: "cwc"|"auto"|"user"`(default cwc) · `methods.firstPaperId: uuid|null` · `methods.createdReason: text|null` · `methods.mergedIntoId: uuid|null` · origin enum `["cwc","promoted","auto"]` · status enum `["active","pending","merged","discarded"]` · `methodEmbeddings`(methodId pk→methods cascade, model text, vector jsonb number[], textHash text, updatedAt) · `methodRevisions`(id, methodId→methods cascade, action `METHOD_REVISION_ACTIONS=["merge","rename","split","discard","revert"]`, status `METHOD_REVISION_STATUSES=["applied","proposed","dismissed","reverted"]`, actor `["llm","user"]`, before jsonb, after jsonb, reason text, evidence jsonb, revertedBy uuid null, createdAt) · jobRuns job enum + `"curate"` · `SECTION_KEYS` 4개 · `SECTION_LABEL_BY_KIND`·`ENRICH_SECTION_LABELS` 5 kind × 4 키.
- T2 인입: `src/notes/auto-approve.ts` — `export const AUTO_FOLD_MIN_SCORE = 0.6` · `export type AutoApproveOutcome = { kind: "rejected_paper_name" } | { kind: "folded"; methodId: string; score: number } | { kind: "created"; methodId: string }` · `export async function autoApproveConcept(db, input: { paperId: string; paperTitle: string | null; slug: string; reason: string; quotes: string[]; existing: ExistingConcept[] }): Promise<AutoApproveOutcome>`(인박스 행 삽입·status 결정·링크·methods 생성 포함). `mergeMethod`는 from에 `mergedIntoId=to` 기록 + **R2: paper_methods 재지정 시 `quotes`(및 그 밖 열) 보존** — 현행은 {paperId,methodId,source}만 insert해 인용을 흘린다.
- T3 여정: `JourneyStage = "repair" | "confirm_meta" | "done"` · `POST /api/concepts/[id]/unlink { paperId }` → 200 `{ ok: true }`(paper_methods 삭제).
- T4 임베딩·후보: `src/curate/embed.ts` — `export function embeddingTextFor(m: { name: string; description: string | null; definition: string | null }): string` · `export async function refreshMethodEmbedding(db, methodId, deps: { embed: (t: string) => Promise<number[]> }): Promise<"updated" | "unchanged" | "missing">` · `export function cosine(a: number[], b: number[]): number`. `src/curate/candidates.ts` — `export const CURATE_PAIR_MIN_SIM = 0.86; export const CURATE_BATCH_MAX = 30;` · `export type CandidateConcept = { id: string; slug: string; name: string; origin: string; paperCount: number; definition: string | null; papers: { id: string; title: string | null }[] }`(**R3: papers = 그 개념의 링크 논문 ≤ `CURATE_PAPERS_PER_CANDIDATE=10`건(최신순) — split의 paperIds 근거. 프롬프트가 id·제목을 나열하고 LLM은 그 id만 쓴다; 파서는 knownPaperIds 밖 id 드롭**) · `export type CurateCandidates = { fresh: CandidateConcept[]; single: CandidateConcept[]; pairs: { a: CandidateConcept; b: CandidateConcept; sim: number }[] }` · `export async function collectCandidates(db, since: Date | null): Promise<CurateCandidates>`(상한 적용 후; **R4: since null(첫 큐레이션)이면 fresh = []** — 기존 147행의 created_at은 0049 적용 시각이라 "새 개념"이 아니다; 첫 회차는 pairs·single만).
- T5 판정·적용: `src/curate/prompt.ts` `buildCuratePrompt(c: CurateCandidates): string` · `src/curate/parse.ts` `export type CurateDecision = { merge: {from: string; to: string; reason: string}[]; rename: {id: string; name: string; aliases: string[]; reason: string}[]; split: {id: string; into: {name: string; paperIds: string[]}[]; reason: string}[]; discard: {id: string; reason: string}[] }` · `parseCurateOutput(raw: string, knownIds: Set<string>, knownPaperIds: Set<string>): CurateDecision` · `src/curate/guards.ts` `userTouched(db, methodId): Promise<boolean>` · `src/curate/apply.ts` `export type CurateApplyReport = { merged: number; renamed: number; proposed: number; skipped: { id: string; why: string }[] }` · `applyCurateDecision(db, d: CurateDecision): Promise<CurateApplyReport>`.
- T6 되돌리기·제안: `src/curate/revert.ts` `revertMethodRevision(db, revisionId): Promise<{ ok: true } | { ok: false; error: string; status: 404 | 409 }>` · `src/curate/proposals.ts` `applyProposal(db, revisionId)` · `dismissProposal(db, revisionId)` 같은 반환형 · `listProposals(db): Promise<ProposalRow[]>`(`ProposalRow = { revisionId; methodId; methodName; action: "merge"|"rename"|"split"|"discard"; reason; after; createdAt }` — **R1: 강등된 merge·rename 제안도 목록·적용 대상**: applyProposal merge → `mergeMethod(from=methodId, to=after.to)` 가드 없이(사람이 적용) · rename → name·aliases 적용, 행 status applied actor user).
- T7 러너·주간: `src/curate/run.ts` `export type CurateRunSummary = { candidates: number; called: boolean; merged: number; renamed: number; proposed: number; skipped: number }` · `runCurate(db, deps: { embed: (t: string) => Promise<number[]>; callLlm: (prompt: string) => Promise<string> }): Promise<CurateRunSummary>` · `LoopSignal` + `"curate"` · `LoopAction` + `{ kind: "drain_curate" }` · `NOTIFY note_runner, 'curate'` · `POST /api/notes/curate-now` → 202 · **R5: 주간 스텝 없음 — 데몬이 스스로 주기를 잰다**: `LoopState.curateDue: boolean`(job_runs job=curate ok 최신 startedAt이 없거나 `JOB_INTERVAL_DAYS.curate=7`일 이전이면 true, pump가 계산) · `planNextWork`: signal curate → drain_curate(paused면 wait) ; tick ∧ inWindow ∧ curateDue → drain_curate(drain_batch보다 우선, 배치는 다음 틱) · `recordRun(db,"curate",…)`은 데몬의 drain_curate만 기록.
- T8 절 4개: **T1이 `PROMPT_SECTION_KEYS`·`PASS_D_SECTION_KEYS`·`PROFILE_SECTION_KEYS`(`src/classify/entity-kind-tables.ts`)를 배선해 다섯 kind 전부 2절로 고정해 둔다 — T8은 method·task·benchmark의 `PASS_D_SECTION_KEYS`를 4절로 바꾸고 `ENRICH_PROMPT_VERSION` 상향** · `ENRICH_SECTION_LABELS[kind]` 4 키 · 절 파서는 4 키 수용(없는 키는 스킵) · enrich 대상 정렬 `pending_first`(절 0개 개념 우선, 다음 링크 ≥3 신규, 다음 기존 주기).
- T9 페이지: `src/curate/history.ts` `export type TimelineRow = { at: Date; kind: "section" | "curate"; label: string; actor: "llm" | "user"; reason: string | null; revisionId: string | null; revertable: boolean }` · `loadConceptTimeline(db, methodId): Promise<TimelineRow[]>`(시간 내림차순) · `loadConceptLineage(db, methodId): Promise<{ firstPaper: { id: string; title: string | null } | null; quotes: string[]; createdBy: string; createdReason: string | null; createdAt: Date }>`.
- T10 문서: ARCHITECTURE §5 K 배너 + §2 체크리스트 한 자리.

## 코디네이터 판정(초안 뒤 — 검사관·수정자는 이 표를 기준으로 초안을 맞춘다)
- R1 제안 4종(merge·rename 강등분 포함) 목록·적용 — T6.
- R2 `mergeMethod` 링크 재지정 시 quotes 등 전 열 보존 — T2.
- R3 `CandidateConcept.papers`(≤10 최신순) · 파서 `knownPaperIds` — T4·T5.
- R4 첫 큐레이션(since null) fresh = [] — T4.
- R5 주간 스텝 없음, 데몬 `curateDue`(7일)로 자체 주기 — T7.
- R6 **절 키 게이트의 단일 원천은 T1의 `src/classify/entity-kind-tables.ts`(`PROMPT_SECTION_KEYS`·`PASS_D_SECTION_KEYS`·`PROFILE_SECTION_KEYS`)** — T8이 만든 `ENRICH_SECTION_ENABLED`·`enrichSectionKeys`(`@/notes/types`)는 그 표를 읽는 얇은 파생으로 바꾸거나 삭제(같은 사실을 두 표에 두지 않는다). `EnrichOutput`은 Partial(키 부재 = 무접촉, T8 결정).
- R7 되돌리기 라우트 `POST /api/concepts/[id]/revert`: 클라는 **보고 있는 개념 id**로 부른다(병합 from 페이지는 리다이렉트로 사라짐). 핸들러는 `[id] ∈ { revision.methodId, revision.after.to }`가 아니면 400 — T6·T9.
- R8 **원장 jsonb 정본 형상**: merge applied `before={fromName, fromSlug, toName}` · `after={to: toId, toName}` · `evidence={paperIds, sectionKeys, aliasesAdded}` ; merge proposed `after={to, toName}` · `evidence={guard:"user_touched"|"cwc_pair"}` ; rename applied/proposed `before={name, aliases}` · `after={name, aliases}` · evidence `{}`(applied) / `{guard}`(proposed) ; split proposed `after={into:[{name, paperIds}]}` ; discard proposed `after={}` ; revert 행 `before/after`는 되돌린 원 행의 after/before, `revertedBy`=원 행 id. T9 라벨은 `after.to`·`after.toName`·`before.name`·`after.name`을 읽는다(`after.mergedIntoId` 금지) — T5·T6·T9.
- R9 T3의 태스크 unlink 라우트 `POST /api/tasks/[id]/unlink`·재상정 가드 행·제안 탭 철거·`JOURNEY_SUGGEST_KINDS` 삭제·`attach-similar-concepts.ts` 삭제 — 수용.
- R10 T2 `AutoApproveOutcome`에 `{kind:"skipped"; why:"slug_taken"}` 추가 · `topSimilarConcept` 신설 · `NoteChannel.autoApproveNew` — 수용. T9 `EntitySectionsView` SECTION_KEYS 루프 + `hideHistory` · `conceptList` 문턱 1 · `concept-hubs.ts` — 수용. T10 §2 "절 키 확장" 항목 신설 — 수용.
- R11 merge evidence 계산은 **한 벌**: T5 `src/curate/apply.ts`가 `export async function collectMergeEvidence(db|tx, fromId, toId): Promise<{ paperIds: string[]; sectionKeys: string[]; aliasesAdded: string[] }>`(실제 이관될 것만: from 링크 − to 기존 링크, from 절 키 − to 절 키, {from.slug, from.name, …from.aliases} − to.aliases)를 export하고 T6 `applyProposal`은 그것을 import한다(중복 정의 금지). T6 결정 ①(적용 시점 before 덮어쓰기) 수용.
- R12 절 키 표 이름: `PASS_D_*`는 트립와이어(`tests/notes/stage-names.test.ts` `PASS_D_[A-Z_]+`)에 걸린다 → T1의 표는 `PROMPT_SECTION_KEYS`(검증기 프롬프트·파서: author/institution) · `ENRICH_SECTION_KEYS`(절 보강 프롬프트·인입·잠금·합 검사: 다섯 kind) · `PROFILE_SECTION_KEYS`. 전부 `src/classify/entity-kind-tables.ts`. T8은 `ENRICH_SECTION_KEYS.method|task|benchmark`(+ 해당 PROMPT 표가 있으면 그것도)를 `SECTION_KEYS`로 넓히는 한 줄 + 프롬프트 본문 + `ENRICH_PROMPT_VERSION` 상향 + `pending_first` + `enrich-neighbors`만. `ENRICH_SECTION_ENABLED`·`enrichSectionKeys` 신설 금지. T8은 T1 이후 상태를 전제로 심볼 인용(줄 번호 금지).
- R13 임베딩 갱신 훅은 `runCurate` 시작부의 활성 개념 전수 스캔(해시 비교, Ollama 로컬)으로 확정 — 웹 경로(인입·절 저장)에 Ollama 호출을 두지 않는다.
- R14 fold 멱등: `autoApproveConcept` fold 갈래 앞에 "이 논문의 classify_inbox approved 개념 원장에 같은 제안 slug가 있으면 `{kind:"folded"}`를 새 행 없이 반환"(또는 `seen`에 approved 포함) — T2.
- R15 `ProposalRow`에 `guard: "user_touched" | "cwc_pair" | null`(evidence.guard) 추가 — T6 select·T7 카드 문구("사용자가 손댄 개념이라 제안으로" / "CWC 개념끼리라 제안으로").
- R16 `revertable`은 **methodId별** 최신 applied 행(T6 술어와 같은 그룹 키) — T9.
- R17 `refreshMethodEmbedding`은 `entity_sections` 직접 select 금지 → `loadEntitySections(db,"method",[id])` — T4.
- R18 이름 충돌: T8 `RelatedConcept`(공유 논문) → `NeighborConcept` · T9 `RelatedConcept`(임베딩) → `EmbeddingNeighbor`.
- R19 T1 원장 왕복 픽스처·T6 픽스처·T9 독해 전부 R8 형상. discard `after={}`. merge applied `before={fromName,fromSlug,toName}` `after={to,toName}`.
- R20 revert 라우트: 행 전체를 읽어 `[id] === row.methodId || [id] === row.after?.to`면 통과, 아니면 400(R7 확정) — T6; T9 D-T9-2 문단을 R7 문구로.
- R21 `revertedBy` 방향: **원 행(applied→reverted)의 `revertedBy` = 되돌린 revert 행의 id**(기관 원장 `institution_alias_revisions.reverted_by_id` 동형, T1 설계 유지). revert 행 자체의 `revertedBy`는 null. R8의 반대 문구는 폐기 — T6 구현·테스트가 이 방향.

---

### Task 1: 스키마·마이그레이션 0049 · 절 키 4개 (커널)

스펙 §2.2(계보 컬럼)·§3.1(임베딩 표)·§3.3(원장 표)·§4(절 4개)와 skeleton Interfaces T1을 옮긴 태스크. 이 사이클의 **커널**이다: 0049가 없으면 T2(계보 기록)·T4(임베딩)·T5(원장)·T6(되돌리기)·T7(job_runs `curate`)·T9(타임라인)의 어떤 컬럼도 존재하지 않고, `SECTION_KEYS` 4개가 없으면 T8·T9의 절 4개가 설 자리가 없다.

> **구현자 제약(Global Constraints 재기재):** `claude -p`·codex·데몬(`scripts/note-run.ts`)·`register-task`·dev 서버 재시작·실 네트워크·실DB 쓰기 금지 — 테스트는 PGlite(`tests/helpers/db.ts` `createTestDb`)뿐. 마이그레이션은 **생성만**(적용은 코디네이터). `git add`는 경로 열거(`.claude/`·`storage/`·`output/`·`.superpowers/` 금지), 메시지는 `git commit -F <파일>`(BOM 금지), 끝에 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`. PowerShell `Get/Set-Content`로 소스 편집 금지. 전량 vitest는 `--maxWorkers=4`.
>
> **완료 조건:** `npx tsc --noEmit` 0 오류 · Step 12의 관련 파일 vitest 전량 초록 · `npm run db:generate`가 "No schema changes, nothing to migrate"(= 0049 스냅샷이 schema.ts와 정확히 일치) · 커밋 5개 · 0049는 **생성만**.

**Files:**
- Create: `drizzle/0049_concept_layer.sql`(+ drizzle-kit 산출 `drizzle/meta/0049_snapshot.json` · `drizzle/meta/_journal.json` idx 49 항목) · `tests/db/concept-layer-schema.test.ts`
- Modify(소스):
  - `src/db/schema.ts` — `:728` origin enum(앵커 `origin: text("origin", { enum: ["cwc", "promoted"] })`) · `:729` status enum(앵커 `status: text("status", { enum: ["active", "pending", "merged"] })`) · `:731`(앵커 `aliases: jsonb("aliases")`) 뒤 계보 5컬럼 · `:745`(앵커 `}, (t) => [primaryKey({ columns: [t.paperId, t.methodId] })]);`) 뒤 `methodEmbeddings`·`METHOD_REVISION_ACTIONS`·`METHOD_REVISION_STATUSES`·`methodRevisions` · `:994-996` jobRuns job enum(앵커 `job: text("job", {`) · `:1024` `SECTION_KEYS`(앵커 `export const SECTION_KEYS = ["definition", "usage"] as const;`)
  - `src/classify/entity-kind-tables.ts` — 파일 끝에 `ENRICH_SECTION_KEYS`·`PROFILE_SECTION_KEYS`·`PROMPT_SECTION_KEYS`(이름은 R12 확정 — `PASS_D_*`는 트립와이어에 걸린다)
  - `src/notes/prompts.ts` — `:5` import(앵커 `import { BENCHMARK_LINK_KINDS, SECTION_KEYS } from "@/db/schema";`) · `:242-272` 절 라벨 4벌 × 4키(앵커 `const ENRICH_SECTION_LABEL: Record<SectionKey, string> = {`(`:242`) · `ENRICH_BENCHMARK_SECTION_LABEL`(`:250`) · `AUTHOR_SECTION_LABEL`(`:259`) · `INSTITUTION_SECTION_LABEL`(`:269`) — `ENRICH_SECTION_LABELS` 묶음표(`:278`)는 무접촉) · `:365-368` `buildEnrichPrompt`의 절 키 3줄(앵커 `const openKeys = SECTION_KEYS.filter(`)
  - `src/notes/types.ts` — `:334` `empty` 리터럴(앵커 `const empty: EnrichOutput = {`) · `:343-346` `parseEnrichOutput` 반환 리터럴(앵커 `definition: toEnrichSection(j.definition),`)
  - `src/notes/ingest-enrich.ts` — `:32` import(앵커 `import { applySectionProposals, type SectionWriteTally } from "@/classify/section-write";`) · `:86-90` `applySectionProposals` 인자(앵커 `Object.assign(result, await applySectionProposals(tx,` — 절 부분집합)
  - `src/classify/enrich-targets.ts` — `:27` import(앵커 `import { entityRevisions, paperNotes, SECTION_KEYS } from "@/db/schema";`) · `:310` `allSectionsLocked`(앵커 `return SECTION_KEYS.every((key) => entry[key]?.lockedAt != null);`)
  - `src/notes/run-enrich.ts` — `:51` import(앵커 `import { SECTION_KEYS } from "@/db/schema";`) · `:207` `dSectionSumMismatch`(앵커 `sum === SECTION_KEYS.length ? 0 : 1`)
  - `src/verify/author/prompt.ts` — `:8` import(앵커 `AUTHOR_LINK_KINDS, authors, entityRevisions, paperAuthors, papers, SECTION_KEYS`) · `:92-94`(앵커 `const openKeys = SECTION_KEYS.filter(`) · `src/verify/author/parse.ts` — `:17` import(앵커 `import { AUTHOR_LINK_KINDS, SECTION_KEYS, type AuthorLink } from "@/db/schema";`) · `:71`(앵커 `for (const key of SECTION_KEYS) {`)
  - `src/verify/institution/prompt.ts` — `:11` import(앵커 `INSTITUTION_LINK_KINDS, SECTION_KEYS, authors,`) · `:133-135`(앵커 `const openKeys = SECTION_KEYS.filter(`) · `src/verify/institution/parse.ts` — `:11` import(앵커 `import { INSTITUTION_LINK_KINDS, SECTION_KEYS, type InstitutionLink } from "@/db/schema";`) · `:39`(앵커 `for (const key of SECTION_KEYS) out[key] = toEnrichSection(src[key]);`)
  - `src/app/entity-labels.ts` — `:16` `COMMON_SECTION_LABEL`(앵커 `const COMMON_SECTION_LABEL: Record<SectionKey, string> = { definition: "정의", usage: "내 서재에서" };`) · `:26`·`:30` author·institution 라벨(앵커 `author: { definition: "누구인가", usage: "서재에서의 궤적" },` · `institution: { definition: "어떤 곳인가", usage: "서재에서의 궤적" },`)
  - (위 줄 번호는 초안 시점 실측값이고 **앵커 문자열이 정본**이다 — 다른 세션이 같은 파일을 건드려 몇 줄 밀렸으면 앵커로 찾는다.)
- Modify(테스트 — 기존 핀 갱신):
  - `tests/classify/entity-kind-tables.test.ts` — import + `PROMPT_SECTION_KEYS` describe 추가
  - `tests/home/entity-labels.test.ts` — `:14`·`:21`·`:25` 라벨 `toEqual` 4키로
  - `tests/notes/enrich-parse.test.ts` — `:12` `EMPTY` 상수
  - `tests/notes/ingest-enrich.test.ts` — `:20` import · `:234` `FAIL_KEY` · `:240` 전제 단언 · `:254`·`:721` raw 조립
  - `tests/notes/run-enrich.test.ts` — `:11` import · `:201`·`:203`·`:229`·`:282`·`:284`·`:482`
- Delete: 없음.
- **무접촉(통과만 확인 — 이름 트립와이어):** `tests/notes/stage-names.test.ts` — 이 파일의 `FORBIDDEN` 정규식에 `PASS_D_[A-Z_]+`가 들어 있어(`:29` 앵커 `PASS_D_[A-Z_]+|PASS_MODES`) `PASS_D_SECTION_KEYS`라는 이름을 쓰면 `src`·`tests` 전역 스캔에서 **즉시 빨강**이 된다. 새 상수를 `ENRICH_SECTION_KEYS`로 부르는 유일한 이유가 이것이다(R12). 트립와이어 파일은 **손대지 않고**, Step 9·Step 12의 vitest 목록에 넣어 통과를 확인한다.
- **무접촉(의도된 제외):** `src/app/entity-sections-view.tsx`(절 4개 렌더는 T9) · `src/app/api/entity-sections/logic.ts`(사용자 편집은 4절 전부 허용 — 화이트리스트가 `SECTION_KEYS` 파생이라 자동으로 넓어진다) · `src/ops/schedule.ts` `JOB_INTERVAL_DAYS`(`curate` 간격은 T7 — `JobName`은 schema enum이 아니라 이 표에서 파생하므로 T1에선 tsc가 빨개지지 않는다) · `ENRICH_PROMPT_VERSION`(상향은 T8 — T1은 프롬프트 바이트를 **한 글자도** 바꾸지 않는다).

**Interfaces:**
- Consumes: 없음(사이클 첫 태스크). 기존 실물만 읽는다 — `createTestDb`(`tests/helpers/db.ts:7`) · `seedMinimalNote`(같은 파일) · `SECTION_KEYS`(`src/db/schema.ts:1024`) · `SectionKey`·`EntityKind`(`src/classify/entity-description.ts:63,71`) · `SectionProposals`(`src/classify/section-write.ts:51`) · `classify_inbox.payload` 형상 `{ paperId, slug, reason, quotes, isNew }`(`src/notes/ingest-note.ts:143-147`).
- Produces(skeleton Interfaces T1 그대로):
  - `src/db/schema.ts` 컬럼: `methods.createdAt`(timestamp not null default now()) · `methods.createdBy`(`"cwc"|"auto"|"user"`, default `cwc`) · `methods.firstPaperId`(uuid|null → papers set null) · `methods.createdReason`(text|null) · `methods.mergedIntoId`(uuid|null → methods set null).
  - `src/db/schema.ts` enum: `methods.origin` `["cwc","promoted","auto"]` · `methods.status` `["active","pending","merged","discarded"]` · `jobRuns.job` + `"curate"`.
  - `src/db/schema.ts` 표: `methodEmbeddings` · `methodRevisions` · 상수 `METHOD_REVISION_ACTIONS` · `METHOD_REVISION_STATUSES`.
  - `src/db/schema.ts` `SECTION_KEYS = ["definition","history","usage","related"]`(순서 = 화면 순서).
  - `src/app/entity-labels.ts` `SECTION_LABEL_BY_KIND` 5 kind × 4 키 · `src/notes/prompts.ts` `ENRICH_SECTION_LABELS` 5 kind × 4 키.
  - `src/classify/entity-kind-tables.ts` `ENRICH_SECTION_KEYS`(절 보강 프롬프트·인입·잠금·합 검사가 쓰는 한 벌 — T8이 `SECTION_KEYS`로 넓힌다) · `PROFILE_SECTION_KEYS`(V 검증기 프로필의 영구 2절) · `PROMPT_SECTION_KEYS: Record<EntityKind, readonly SectionKey[]>`(kind → 위 둘 중 하나). **이름은 R12 확정**이다 — `PASS_D_*`는 `tests/notes/stage-names.test.ts`의 트립와이어에 걸린다.
  - `drizzle/0049_concept_layer.sql` — T2~T9·코디네이터가 적용할 유일한 마이그레이션.

> **계약 보강(코디네이터 판정 R6·R12로 확정):** skeleton Interfaces T1은 절 키 4개만 말하고 "kind별로 몇 절을 묻는가"의 자리를 주지 않았다. 그런데 `SECTION_KEYS`를 4개로 늘리는 순간 **그 배열을 도는 모든 프롬프트·게이트가 즉시 4절이 된다**(저자·기관 프롬프트, 절 보강 프롬프트, `allSectionsLocked`). 스펙 §4는 author/institution이 2절만 요구한다고 못박았으므로, T1은 `PROMPT_SECTION_KEYS`(kind → 실제로 묻는 절)를 세우고 소비처를 거기에 배선한다. **R6**: 절 키 게이트의 단일 원천은 이 파일이다(T8이 `ENRICH_SECTION_ENABLED`·`enrichSectionKeys`를 따로 세우는 것은 금지). **R12**: 상수 이름은 `ENRICH_SECTION_KEYS`·`PROMPT_SECTION_KEYS`·`PROFILE_SECTION_KEYS`다 — `PASS_D_*` 접두는 `tests/notes/stage-names.test.ts`의 `FORBIDDEN` 정규식 `PASS_D_[A-Z_]+`에 걸려 전량 실행이 빨개진다. T8의 "`ENRICH_SECTION_LABELS[kind]` 4 키·파서 4 키 수용"은 **`ENRICH_SECTION_KEYS`를 `SECTION_KEYS`로 바꾸는 한 줄**로 줄어든다(그 자리에 주석으로 표시해 둔다).

---

- [ ] **Step 0: 기준선 실측(브랜치·tsc·스위트·저널)**

```bash
git branch --show-current          # master면 → git switch -c concept-layer (이 사이클 전체가 한 브랜치)
git status --short                 # 기대: "?? .claude/" "?? output/" 둘뿐(둘 다 커밋 금지 대상)
npx tsc --noEmit                   # 기대: 출력 없음(오류 0)
npx vitest run --maxWorkers=4 2>&1 | tail -6   # "Tests  N0 passed"의 N0 기록(기대 2635 / 274 files)
tail -c 200 drizzle/meta/_journal.json         # 기대: 마지막 idx 48 · tag "0048_inbox_journey"
grep -n "created_at" drizzle/0012_dizzy_chat.sql | head -3   # 기대: methods 블록에 없음(코디네이터 확인 — createdAt은 0049가 만든다)
```

- [ ] **Step 1: 실패 테스트 — 원장·enum 어휘 핀**

`tests/db/concept-layer-schema.test.ts` 신설(선례: `tests/db/journey-schema.test.ts` — 0048의 실증과 같은 층). 이 파일은 DB를 안 켜는 어휘 핀부터 연다.

```ts
/**
 * 개념 층 0049(스펙 §2.2·§3.1·§3.3) — methods 계보 5컬럼·method_embeddings·method_revisions가
 * 실제 DDL로 PGlite에 먹히는가 + 백필 2문이 실제로 값을 채우는가. createTestDb가 drizzle/*.sql을
 * 파일명 정렬로 전량 돌리므로(tests/helpers/db.ts:7-17) 여기가 0049의 실증이다.
 *
 * created_at을 따로 못박는 이유: methods에는 지금까지 생성 시각이 **없었다**(drizzle/0012 CREATE TABLE
 * 확인). T4 후보 선별의 (a)갈래("지난 큐레이션 이후 생긴 개념")가 이 컬럼 하나에 걸려 있어, 이 컬럼이
 * 빠지면 큐레이터는 영영 새 개념을 못 본다.
 */
import { describe, it, expect } from "vitest";
import { methods, jobRuns, METHOD_REVISION_ACTIONS, METHOD_REVISION_STATUSES } from "@/db/schema";

describe("개념 층 어휘(0049)", () => {
  it("원장 어휘 — action 5 · status 4(값·순서)", () => {
    expect([...METHOD_REVISION_ACTIONS]).toEqual(["merge", "rename", "split", "discard", "revert"]);
    expect([...METHOD_REVISION_STATUSES]).toEqual(["applied", "proposed", "dismissed", "reverted"]);
  });

  it("methods origin +auto · status +discarded · job_runs job +curate(전부 text enum — DDL 불변)", () => {
    // 뒤에 덧붙이기만 한다 — 순서를 바꾸면 기존 행의 뜻이 흔들린다(META_SOURCES 관례).
    expect([...methods.origin.enumValues]).toEqual(["cwc", "promoted", "auto"]);
    expect([...methods.status.enumValues]).toEqual(["active", "pending", "merged", "discarded"]);
    expect(jobRuns.job.enumValues).toContain("curate");
  });
});
```

```bash
npx vitest run --maxWorkers=4 tests/db/concept-layer-schema.test.ts
# 기대 실패: SyntaxError: The requested module '/src/db/schema.ts' does not provide an export named 'METHOD_REVISION_ACTIONS'
```

- [ ] **Step 2: schema.ts 어휘 구현 → 초록 → 커밋 #1**

`src/db/schema.ts:728-729`의 두 줄을 치환한다(주석은 그대로 두고 enum 배열만 넓힌다).

```ts
  // origin = 이 **어휘**가 어디서 왔는가: cwc 시드 / promoted(mentions 승격, E-3) / auto(노트 연결
  // 제안 자동 승인 — 개념 층 §2.1 3갈래의 셋째). 아래 created_by(누가 만들었는가)와 축이 다르다 —
  // origin은 카탈로그 층의 출처고 created_by는 계보의 주체다(promoted는 origin=promoted ∧ created_by=user).
  origin: text("origin", { enum: ["cwc", "promoted", "auto"] }).notNull().default("cwc"),
  // discarded = 큐레이터 폐기 제안을 사람이 적용한 상태(개념 층 §3.2). merged와 **다른 값**인 이유:
  // merged는 "다른 개념으로 합쳐졌다"라 merged_into_id로 리다이렉트가 서지만, discarded는 갈 곳이
  // 없다(잘못 만들어진 개념). 두 값을 합치면 리다이렉트 대상 없는 merged 행이 생겨 페이지가 깨진다.
  status: text("status", { enum: ["active", "pending", "merged", "discarded"] }).notNull().default("active"),
```

`src/db/schema.ts:994-996`의 jobRuns job enum에 `"curate"`를 덧붙인다(줄 끝에만 추가 — 순서 보존).

```ts
  job: text("job", {
    // curate = 개념 큐레이터 회차(개념 층 §3.1 — 주간 스텝 · 데몬 drain_curate 공용. 신선도 간격은
    // schema가 아니라 src/ops/schedule.ts JOB_INTERVAL_DAYS가 답한다 — T7에서 추가).
    enum: ["weekly", "cwc", "github", "conferences", "s2", "authors", "rebuild", "judge", "evolution", "notes", "curate"],
  }).notNull(),
```

`src/db/schema.ts:745`(`}, (t) => [primaryKey({ columns: [t.paperId, t.methodId] })]);` — paperMethods 닫는 줄) **뒤**, 벤치마크 블록 주석(`:747`) **앞**에 원장 어휘 상수 두 개만 먼저 둔다(표 자체는 Step 4).

```ts
// ── 개념 층 원장(2026-09-20 설계 §3.3) — 큐레이터의 병합·개명·분리·폐기·되돌리기 한 줄기 ──
/** 원장 동작 어휘. revert가 값 자리에 **처음부터** 있는 것은 entity_revisions.action의 선례와 같은
 *  판단이다(되돌리기를 나중에 넣을 때 "무엇으로 구분해 남길지"를 다시 설계하지 않는다). */
export const METHOD_REVISION_ACTIONS = ["merge", "rename", "split", "discard", "revert"] as const;
export type MethodRevisionAction = (typeof METHOD_REVISION_ACTIONS)[number];
/** 원장 상태. applied=자동 적용됨(되돌리기 가능) · proposed=제안(분리·폐기, 또는 안전장치로 강등된
 *  병합·개명) · dismissed=사람이 무시 · reverted=되돌려짐(reverted_by가 그 revert 행을 가리킨다). */
export const METHOD_REVISION_STATUSES = ["applied", "proposed", "dismissed", "reverted"] as const;
export type MethodRevisionStatus = (typeof METHOD_REVISION_STATUSES)[number];
```

```bash
npx vitest run --maxWorkers=4 tests/db/concept-layer-schema.test.ts   # 기대: 2 passed
npx tsc --noEmit                                                      # 기대: 출력 없음
```

커밋: `.superpowers/sdd/2026-09-20-concept-layer/cm-T1-1.txt`를 Write로 작성(첫 바이트 BOM 금지 — `head -c1 <파일> | od -An -tu1`이 239면 재작성) 후

```bash
git add src/db/schema.ts tests/db/concept-layer-schema.test.ts
git commit -F .superpowers/sdd/2026-09-20-concept-layer/cm-T1-1.txt
```

메시지 본문:

```
feat(schema): 개념 층 어휘 — origin +auto · status +discarded · job_runs +curate · 원장 action 5·status 4

전부 텍스트 enum이라 DDL은 없다(마이그레이션은 다음 커밋의 컬럼·표만). discarded를 merged와
가른 이유는 리다이렉트 대상의 유무다 — merged는 merged_into_id로 갈 곳이 있고 discarded는 없다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

- [ ] **Step 3: 실패 테스트 — 계보 5컬럼·표 2개 DDL 왕복**

`tests/db/concept-layer-schema.test.ts`에 아래 두 describe를 **덧붙인다**(import 줄도 함께 갱신).

```ts
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import {
  papers, methods, methodEmbeddings, methodRevisions, jobRuns,
  METHOD_REVISION_ACTIONS, METHOD_REVISION_STATUSES,
} from "@/db/schema";
```

```ts
describe("methods 계보 컬럼(0049)", () => {
  it("created_at은 now() · 나머지 4컬럼은 기본 cwc/null", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "Dropout", slug: "dropout" }).returning();
    expect(m.createdAt).toBeInstanceOf(Date);
    expect(m.createdBy).toBe("cwc");   // 기본이 cwc인 이유는 백필이다(147행 중 144가 CWC 시드)
    expect(m.firstPaperId).toBeNull();
    expect(m.createdReason).toBeNull();
    expect(m.mergedIntoId).toBeNull();
  });

  it("first_paper_id·merged_into_id가 실제 FK다(자기 참조 포함)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "Attention" }).returning();
    const [to] = await db.insert(methods).values({ name: "Attention", slug: "attention" }).returning();
    const [from] = await db.insert(methods).values({
      name: "Self-Attention", slug: "self-attention", origin: "auto", createdBy: "auto",
      firstPaperId: p.id, createdReason: "노트가 이 논문의 핵심 기법으로 꼽았다", status: "merged", mergedIntoId: to.id,
    }).returning();
    expect(from.origin).toBe("auto");
    expect(from.createdBy).toBe("auto");
    expect(from.firstPaperId).toBe(p.id);
    expect(from.mergedIntoId).toBe(to.id);
    // 없는 논문을 가리키면 DB가 거절한다(계보가 거짓 포인터를 갖지 않는다).
    await expect(
      db.insert(methods).values({ name: "X", slug: "x", firstPaperId: "00000000-0000-0000-0000-000000000000" }),
    ).rejects.toThrow();
    // 논문이 사라지면 계보는 null로 남는다(set null — 개념 행은 죽지 않는다).
    await db.delete(papers).where(eq(papers.id, p.id));
    const [after] = await db.select().from(methods).where(eq(methods.id, from.id));
    expect(after.firstPaperId).toBeNull();
  });
});

describe("method_embeddings·method_revisions(0049)", () => {
  it("임베딩은 개념당 1행(pk) · 개념이 지워지면 함께 지워진다(cascade)", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "RAG", slug: "rag" }).returning();
    const [e] = await db.insert(methodEmbeddings).values({
      methodId: m.id, model: "mxbai-embed-large", vector: [0.1, -0.2, 0.3], textHash: "h1",
    }).returning();
    expect(e.vector).toEqual([0.1, -0.2, 0.3]);
    expect(e.updatedAt).toBeInstanceOf(Date);
    await expect(
      db.insert(methodEmbeddings).values({ methodId: m.id, model: "m", vector: [], textHash: "h2" }),
    ).rejects.toThrow(); // pk = 개념당 1행
    await db.delete(methods).where(eq(methods.id, m.id));
    expect(await db.select().from(methodEmbeddings)).toEqual([]);
  });

  it("원장 행 — action·status·actor·before/after/evidence jsonb(R8 정본 형상)·reverted_by 자기 참조", async () => {
    const db = await createTestDb();
    const [to] = await db.insert(methods).values({ name: "Attention", slug: "attention" }).returning();
    const [from] = await db.insert(methods).values({ name: "Self Attention", slug: "self-attn" }).returning();
    const [merge] = await db.insert(methodRevisions).values({
      methodId: from.id, action: "merge", status: "applied", actor: "llm",
      // jsonb 형상은 **R8 정본**이다 — merge applied는 before={fromName, fromSlug, toName} ·
      // after={to, toName} · evidence={paperIds, sectionKeys, aliasesAdded}. `after.mergedIntoId`는
      // **금지된 키**다(T9 타임라인은 after.to·after.toName만 읽는다). 이 리터럴이 사이클에서 원장
      // 형상이 처음 등장하는 자리라, 여기 적힌 모양이 T5 적용·T6 되돌리기·T9 독해의 본보기가 된다 —
      // 다른 모양을 쓰면 형상이 네 벌로 갈린다(R19가 막는 바로 그것).
      before: { fromName: "Self Attention", fromSlug: "self-attn", toName: "Attention" },
      after: { to: to.id, toName: "Attention" },
      reason: "같은 개념의 표기 변형", evidence: { paperIds: [], sectionKeys: ["definition"], aliasesAdded: ["self-attn"] },
    }).returning();
    expect(merge.createdAt).toBeInstanceOf(Date);
    expect(merge.revertedBy).toBeNull();
    // 형상 핀(R8·R19) — jsonb는 DB가 막지 않으므로 여기서 못박는다. T5·T6·T9가 이 모양을 따른다.
    expect(merge.before).toEqual({ fromName: "Self Attention", fromSlug: "self-attn", toName: "Attention" });
    expect(merge.after).toEqual({ to: to.id, toName: "Attention" });
    const [revert] = await db.insert(methodRevisions).values({
      // revert 행의 before/after는 **되돌린 원 행의 after/before를 뒤집은 것**이다(R8) — 원 행이
      // {before: X, after: Y}면 revert 행은 {before: Y, after: X}다. 그래야 타임라인이 두 행을
      // 같은 규칙으로 읽는다(T9는 action만 보고 라벨을 붙인다).
      methodId: from.id, action: "revert", status: "applied", actor: "user", reason: "잘못된 병합",
      before: { to: to.id, toName: "Attention" },
      after: { fromName: "Self Attention", fromSlug: "self-attn", toName: "Attention" },
    }).returning();
    await db.update(methodRevisions).set({ status: "reverted", revertedBy: revert.id }).where(eq(methodRevisions.id, merge.id));
    const [read] = await db.select().from(methodRevisions).where(eq(methodRevisions.id, merge.id));
    expect(read.status).toBe("reverted");
    // 포인터 방향: **원 행**이 자기를 되돌린 revert 행을 가리킨다(institution_alias_revisions.
    // reverted_by_id 동형 — 컬럼 도크 참고). R8 문구의 "revertedBy=원 행 id"는 이 컬럼의 방향이
    // 아니라 "어느 행과 짝인가"를 말한 것으로 읽었다 — ⚠ 코디네이터 확인 요망(T6 되돌리기가
    // 실제로 쓰는 방향이 정본이고, 다르면 이 핀 한 줄과 컬럼 도크를 함께 뒤집는다).
    expect(read.revertedBy).toBe(revert.id);
    // 어휘 전수가 실제 DDL을 통과한다(text 컬럼이라 DB는 안 막지만 드리즐 타입이 막는다 — 값 왕복만 확인).
    for (const action of METHOD_REVISION_ACTIONS)
      for (const status of METHOD_REVISION_STATUSES)
        await db.insert(methodRevisions).values({ methodId: to.id, action, status, actor: "llm" });
    expect((await db.select().from(methodRevisions)).length).toBe(2 + METHOD_REVISION_ACTIONS.length * METHOD_REVISION_STATUSES.length);
  });

  it("job_runs가 curate 회차를 받는다(T7 데몬 drain_curate가 기록)", async () => {
    const db = await createTestDb();
    const [run] = await db.insert(jobRuns).values({ job: "curate", ok: true, summary: { merged: 2 } }).returning();
    expect(run.job).toBe("curate");
  });
});
```

```bash
npx vitest run --maxWorkers=4 tests/db/concept-layer-schema.test.ts
# 기대 실패: SyntaxError … does not provide an export named 'methodEmbeddings'
```

- [ ] **Step 4: schema.ts 컬럼·표 구현(tsc·테스트는 아직 빨강 — 다음 스텝의 마이그레이션이 닫는다)**

① `src/db/schema.ts`의 methods 표 끝(`:731` aliases 줄) **뒤**, 닫는 `});` 앞에 계보 5컬럼을 넣는다.

```ts
  // ── 계보(개념 층 §2.2) — "이 개념은 어디서 왔는가"를 개념 페이지가 한 줄로 답하기 위한 재료 ──
  // created_at이 **여기서 처음 생긴다**(0012 CREATE TABLE에 없었다). 없어도 화면은 살았지만 큐레이터의
  // 후보 (a)갈래가 "지난 큐레이션 이후 생긴 개념"이라(§3.1) 시각 없이는 그 갈래 자체가 성립하지 않는다.
  // 기존 147행은 마이그레이션의 default now()로 **적용 시각**을 받는다 — 진짜 생성 시각이 아니다.
  // 그래서 첫 큐레이션 회차는 fresh 갈래를 **아예 내지 않는다**(R4 — collectCandidates의 since가
  // null이면 fresh = []). 첫 회차가 보는 것은 단일·이웃 쌍뿐이고, 이 컬럼은 둘째 회차부터 뜻을 갖는다.
  createdAt: timestamp("created_at").notNull().defaultNow(),
  // 만든 **주체**. cwc=시드 · auto=노트 연결 제안 자동 승인(§2.1 3갈래) · user=사람(멘션 승격·수동).
  // origin(어휘 출처)과 축이 다르다 — 위 origin 컬럼 주석 참고.
  createdBy: text("created_by", { enum: ["cwc", "auto", "user"] }).notNull().default("cwc"),
  // 이 개념이 **처음 나온 논문**. null = 모른다(CWC 시드·인박스 행이 없는 개념) — 지어내지 않는다.
  // 논문이 지워져도 개념은 살아야 하므로 set null(cascade 아님).
  firstPaperId: uuid("first_paper_id").references(() => papers.id, { onDelete: "set null" }),
  // 만든 이유 한 줄(자동 승인 경로의 인박스 payload.reason 사본). 계보 블록이 그대로 보여 준다.
  createdReason: text("created_reason"),
  // 병합의 도착지(mergeMethod가 채운다 — T2). status='merged' 행의 페이지는 이 slug로 redirect하고
  // (현행은 notFound), 되돌리기(§3.3)가 이 포인터를 지운다. 개념은 지워지지 않으므로 set null.
  mergedIntoId: uuid("merged_into_id").references((): AnyPgColumn => methods.id, { onDelete: "set null" }),
```

② Step 2에서 넣은 원장 어휘 상수 **아래**(같은 자리)에 표 두 개를 잇는다.

```ts
// 개념 임베딩(§3.1) — 큐레이터 후보 셋째 갈래(이웃 쌍)의 재료. 벡터를 jsonb로 두는 이유는 pgvector
// 미도입이다: 실측 147종 규모에서 코사인은 JS로 전량 계산해도 싸고(O(n²)=약 1만 쌍), 확장자 설치가
// 실DB 운영 조건을 바꾸지 않는다. text_hash는 **재임베딩 게이트**다 — 이름+정의 절이 안 바뀌었으면
// Ollama를 부르지 않는다(embed 호출은 러너에서만 일어난다).
export const methodEmbeddings = pgTable("method_embeddings", {
  methodId: uuid("method_id").primaryKey().references(() => methods.id, { onDelete: "cascade" }),
  model: text("model").notNull(), // 모델이 바뀌면 벡터는 비교 불가 — 이 값이 다르면 이웃 쌍에서 뺀다(T4)
  vector: jsonb("vector").$type<number[]>().notNull(),
  textHash: text("text_hash").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(), // defaultNow는 insert 전용 — upsert는 손으로 채운다
});

// 큐레이터 원장(§3.3) — 병합·개명이 **자동 적용**이라 되돌리기의 재료가 DB에 남아야 한다.
// entity_revisions(절 이력)와 합치지 않은 이유: 저쪽은 section_key가 notNull인 **절 단위** 이력이고
// 여기는 개념 단위 동작이다(표 통합은 스펙 §6 이월). 개념 페이지는 둘을 한 타임라인으로 **읽기에서만**
// 합친다(T9 loadConceptTimeline).
export const methodRevisions = pgTable("method_revisions", {
  id: uuid("id").primaryKey().defaultRandom(),
  // 동작의 **대상**. merge는 from(사라지는 쪽)을 적는다 — 되돌리기가 살려야 하는 행이 그쪽이다.
  methodId: uuid("method_id").notNull().references(() => methods.id, { onDelete: "cascade" }),
  action: text("action", { enum: METHOD_REVISION_ACTIONS }).notNull(),
  status: text("status", { enum: METHOD_REVISION_STATUSES }).notNull(),
  // llm=큐레이터 · user=사람(제안 적용·되돌리기). 안전장치(§3.2 userTouched)가 이 값을 읽는다 —
  // 사람이 만진 개념은 자동 적용 대상에서 제안으로 강등된다.
  actor: text("actor", { enum: ["llm", "user"] }).notNull(),
  // 동작 전/후 스냅숏(형상은 동작마다 다르다 — merge는 {status,aliases}·rename은 {name,aliases}).
  // 타입을 좁히지 않는 것이 의도다: 다섯 동작의 합집합을 타입으로 세우면 소비처가 전부 분기해야 하고,
  // 실제 독자(T6 되돌리기·T9 타임라인)는 자기 action에서만 읽는다.
  before: jsonb("before"),
  after: jsonb("after"),
  reason: text("reason"), // 화면 이력에 그대로 실린다(한국어 한 줄)
  // 되돌리기의 재료(§3.3): merge면 이관한 paper_id 목록·옮긴 절 키·추가한 별칭, rename이면 옛 이름·별칭.
  evidence: jsonb("evidence"),
  // 이 행을 되돌린 revert 행. 기관 원장(institution_alias_revisions.reverted_by_id) 동형 —
  // revert의 revert는 409라 사슬이 2단을 넘지 않는다.
  revertedBy: uuid("reverted_by").references((): AnyPgColumn => methodRevisions.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  // 개념 페이지 타임라인(개념 하나 · 시간 내림차순) — entity_revisions_entity_created_idx 동형.
  index("method_revisions_method_created_idx").on(t.methodId, t.createdAt),
  // /status 제안 카드(status='proposed' 전량 · 최신순) — listProposals(T6)의 유일한 조회.
  index("method_revisions_status_created_idx").on(t.status, t.createdAt),
]);
```

- [ ] **Step 5: 0049 마이그레이션 생성·검증 → 초록 → 커밋 #2**

```bash
npm run db:generate -- --name concept_layer
# 기대: "Your SQL migration file ➜ drizzle\0049_concept_layer.sql 🚀"
# ⚠ drizzle-kit이 rename 여부를 **물으면** 답하지 말고 Ctrl-C로 중단할 것 — 이 태스크의 변경은 추가뿐이라
#   질문이 나오면 schema.ts 편집이 잘못된 것이다(컬럼 이름 오타 등). 확인 후 다시 돌린다.
```

산출 검증(바이트 동일이 아니라 **문장 집합**을 확인한다):

```bash
ls drizzle/meta/0049_snapshot.json                  # 존재해야 한다(스냅샷 없으면 다음 generate가 같은 DDL을 또 낸다)
tail -c 200 drizzle/meta/_journal.json              # idx 49 · tag "0049_concept_layer"
grep -c "statement-breakpoint" drizzle/0049_concept_layer.sql          # 기대: 13(문장 14개 사이의 구분자
#   — CREATE TABLE 2 + ADD COLUMN 5 + ADD CONSTRAINT 5 + CREATE INDEX 2 = 14문장, 마지막 뒤엔 없다)
grep -n "ADD COLUMN" drizzle/0049_concept_layer.sql                    # methods 5줄(created_at·created_by·first_paper_id·created_reason·merged_into_id)
grep -n "ON DELETE cascade" drizzle/0049_concept_layer.sql             # method_embeddings·method_revisions.method_id 2줄
grep -n "ON DELETE set null" drizzle/0049_concept_layer.sql            # methods.first_paper_id·merged_into_id 2줄
grep -n "CREATE INDEX" drizzle/0049_concept_layer.sql                  # method_revisions 2줄
```

기대 내용 14문장(생성물이 이와 다르면 schema.ts를 고쳐 **다시 생성**한다 — drizzle-kit이 낸 문장을 손으로 고쳐 맞추지 않는다. 손 보정은 바로 아래 **한 문장**의 재적용 안전장치뿐이고, Step 7의 백필 2문은 생성물이 아니라 끝에 덧대는 데이터 문장이다):

```sql
CREATE TABLE "method_embeddings" (
	"method_id" uuid PRIMARY KEY NOT NULL,
	"model" text NOT NULL,
	"vector" jsonb NOT NULL,
	"text_hash" text NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "method_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"method_id" uuid NOT NULL,
	"action" text NOT NULL,
	"status" text NOT NULL,
	"actor" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"reason" text,
	"evidence" jsonb,
	"reverted_by" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "methods" ADD COLUMN "created_at" timestamp DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "methods" ADD COLUMN "created_by" text DEFAULT 'cwc' NOT NULL;--> statement-breakpoint
ALTER TABLE "methods" ADD COLUMN "first_paper_id" uuid;--> statement-breakpoint
ALTER TABLE "methods" ADD COLUMN "created_reason" text;--> statement-breakpoint
ALTER TABLE "methods" ADD COLUMN "merged_into_id" uuid;--> statement-breakpoint
ALTER TABLE "method_embeddings" ADD CONSTRAINT "method_embeddings_method_id_methods_id_fk" FOREIGN KEY ("method_id") REFERENCES "public"."methods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "method_revisions" ADD CONSTRAINT "method_revisions_method_id_methods_id_fk" FOREIGN KEY ("method_id") REFERENCES "public"."methods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "method_revisions" ADD CONSTRAINT "method_revisions_reverted_by_method_revisions_id_fk" FOREIGN KEY ("reverted_by") REFERENCES "public"."method_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "methods" ADD CONSTRAINT "methods_first_paper_id_papers_id_fk" FOREIGN KEY ("first_paper_id") REFERENCES "public"."papers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "methods" ADD CONSTRAINT "methods_merged_into_id_methods_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."methods"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "method_revisions_method_created_idx" ON "method_revisions" USING btree ("method_id","created_at");--> statement-breakpoint
CREATE INDEX "method_revisions_status_created_idx" ON "method_revisions" USING btree ("status","created_at");
```

**위 "재생성으로만 맞춘다"의 유일한 예외 — 한 문장**(코디네이터 지시): drizzle-kit이 낸 `created_at` 문장에만 `IF NOT EXISTS`를 손으로 넣는다. DDL의 **내용**을 바꾸는 보정이 아니라 재적용 안전장치라 스냅샷과 어긋나지 않는다(그래서 아래 `npm run db:generate`가 계속 "No schema changes"를 낸다 — 이 검증이 예외의 안전을 증명한다). 실DB에 0049를 적용하는 것은 코디네이터이고, 그 사이 다른 세션이 같은 컬럼을 넣었을 때 마이그레이션 전체가 멈추지 않게 한다(나머지 네 컬럼은 이 사이클이 유일한 생산자라 그대로 둔다).

```sql
ALTER TABLE "methods" ADD COLUMN IF NOT EXISTS "created_at" timestamp DEFAULT now() NOT NULL;
```

```bash
npx vitest run --maxWorkers=4 tests/db/concept-layer-schema.test.ts   # 기대: 7 passed
npx tsc --noEmit                                                      # 기대: 출력 없음
npm run db:generate                                                   # 기대: No schema changes, nothing to migrate
```

커밋 메시지(`cm-T1-2.txt`) 후

```bash
git add src/db/schema.ts drizzle/0049_concept_layer.sql drizzle/meta/0049_snapshot.json drizzle/meta/_journal.json tests/db/concept-layer-schema.test.ts
git commit -F .superpowers/sdd/2026-09-20-concept-layer/cm-T1-2.txt
```

```
feat(schema): 0049 개념 층 — methods 계보 5컬럼(created_at 신설)·method_embeddings·method_revisions

methods에 생성 시각이 없었다(0012 CREATE TABLE 확인) — 큐레이터 후보의 "지난 회차 이후 생긴
개념" 갈래가 이 컬럼에 걸려 있어 0049에서 만든다. 기존 147행이 받는 값은 default now()의 적용
시각이라 생성 시각이 아니다 — 그래서 첫 회차(since=null)는 fresh를 아예 내지 않고 단일·이웃 쌍만
본다. 이 컬럼은 둘째 회차부터 뜻을 갖는다.

임베딩 벡터는 jsonb다 — 147종 규모에서 코사인은 JS 전량 계산이 싸고, pgvector 설치는 실DB 운영
조건을 바꾼다. 적용은 코디네이터(이 커밋은 생성만).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

- [ ] **Step 6: 실패 테스트 — 백필 3계약(promoted → user · 최초 approved 논문 · 쓰레기 payload 무해)**

`tests/db/concept-layer-schema.test.ts` 맨 아래에 덧붙인다(import에 `fs`·`path`·`sql`·`classifyInbox` 추가).

```ts
import fs from "node:fs";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { classifyInbox } from "@/db/schema";
import type { TestDb } from "../helpers/db";
```

```ts
/**
 * 백필은 **마이그레이션 안에서만** 도는 문장이라 createTestDb(빈 DB) 경로에서는 아무 일도 하지 않는다.
 * 그래서 시드를 심은 뒤 그 문장들만 다시 돌려 계약을 확인한다 — 문장을 테스트에 **복사하지 않고**
 * 파일에서 마커로 뽑는 것이 핵심이다(복사하면 SQL을 고쳐도 테스트는 옛 문장을 계속 통과시킨다).
 */
const BACKFILL_MARK = "backfill(0049)";

async function runBackfill(db: TestDb): Promise<void> {
  const file = fs.readFileSync(path.join(process.cwd(), "drizzle", "0049_concept_layer.sql"), "utf8");
  const stmts = file.split("--> statement-breakpoint").filter((s) => s.includes(BACKFILL_MARK));
  expect(stmts).toHaveLength(2); // 마커가 사라지거나 문장이 늘면 여기서 먼저 깨진다
  for (const s of stmts) await db.execute(sql.raw(s));
}

describe("0049 백필", () => {
  it("promoted 개념은 created_by='user' — cwc 시드는 그대로", async () => {
    const db = await createTestDb();
    await db.insert(methods).values([
      { name: "Mention Promoted", slug: "mention-promoted", origin: "promoted" },
      { name: "CWC Seed", slug: "cwc-seed", origin: "cwc" },
    ]);
    await runBackfill(db);
    const rows = await db.select().from(methods).orderBy(methods.slug);
    expect(rows.map((r) => [r.slug, r.createdBy])).toEqual([
      ["cwc-seed", "cwc"], ["mention-promoted", "user"],
    ]);
  });

  it("first_paper_id = 그 slug의 인박스 approved 행 중 **최초**(created_at) paperId", async () => {
    const db = await createTestDb();
    const [first] = await db.insert(papers).values({ title: "먼저 나온 논문" }).returning();
    const [later] = await db.insert(papers).values({ title: "나중 논문" }).returning();
    const [other] = await db.insert(papers).values({ title: "거절된 제안의 논문" }).returning();
    const [m] = await db.insert(methods).values({ name: "RAG", slug: "rag", origin: "promoted" }).returning();
    // 삽입 순서를 일부러 뒤집는다 — 판정 축이 created_at임을 못박는다(행 순서가 아니다).
    await db.insert(classifyInbox).values([
      { kind: "note_concept_link", status: "approved", createdAt: new Date("2026-03-01T00:00:00Z"),
        payload: { paperId: later.id, slug: "rag", reason: "r2", quotes: [], isNew: true } },
      { kind: "note_concept_link", status: "approved", createdAt: new Date("2026-02-01T00:00:00Z"),
        payload: { paperId: first.id, slug: "rag", reason: "r1", quotes: ["근거"], isNew: true } },
      // rejected는 계보가 아니다(승인되지 않은 제안은 그 개념을 만들지 않았다).
      { kind: "note_concept_link", status: "rejected", createdAt: new Date("2026-01-01T00:00:00Z"),
        payload: { paperId: other.id, slug: "rag", reason: "r0", quotes: [], isNew: true } },
      // 다른 채널은 개념 계보가 아니다.
      { kind: "note_task_link", status: "approved", createdAt: new Date("2026-01-02T00:00:00Z"),
        payload: { paperId: other.id, slug: "rag", reason: "r0", quotes: [], isNew: true } },
    ]);

    await runBackfill(db);

    const [after] = await db.select().from(methods).where(eq(methods.id, m.id));
    expect(after.firstPaperId).toBe(first.id);
  });

  it("payload가 쓰레기거나 논문이 사라진 행은 건너뛴다(마이그레이션이 던지면 실DB 적용이 멈춘다)", async () => {
    const db = await createTestDb();
    const [gone] = await db.insert(papers).values({ title: "지워질 논문" }).returning();
    await db.insert(methods).values({ name: "Ghost", slug: "ghost", origin: "promoted" });
    await db.insert(methods).values({ name: "NoRow", slug: "no-row", origin: "cwc" });
    await db.insert(classifyInbox).values([
      { kind: "note_concept_link", status: "approved", payload: { paperId: "논문이-아님", slug: "ghost" } },
      { kind: "note_concept_link", status: "approved", payload: { slug: "ghost" } },           // paperId 없음
      { kind: "note_concept_link", status: "approved", payload: { paperId: gone.id } },        // slug 없음
      { kind: "note_concept_link", status: "approved", payload: { paperId: gone.id, slug: "ghost" } },
    ]);
    await db.delete(papers).where(eq(papers.id, gone.id)); // 삭제된 논문을 가리키는 행

    await expect(runBackfill(db)).resolves.toBeUndefined();

    const rows = await db.select().from(methods).orderBy(methods.slug);
    expect(rows.every((r) => r.firstPaperId === null)).toBe(true);
    expect(rows.map((r) => r.createdBy)).toEqual(["ghost", "no-row"].map((s) => (s === "ghost" ? "user" : "cwc")));
  });
});
```

```bash
npx vitest run --maxWorkers=4 tests/db/concept-layer-schema.test.ts
# 기대 실패: "expected [] to have a length of 2 but got +0" (백필 문장이 아직 파일에 없다)
```

- [ ] **Step 7: 백필 SQL 손 추가 → 초록 → 커밋 #3**

`drizzle/0049_concept_layer.sql` **맨 끝**에 `--> statement-breakpoint`로 이어 두 문장을 붙인다(drizzle-kit이 생성한 위 14문장은 손대지 않는다 — 0048이 데이터 문장을 끝에 덧댄 선례와 같은 형태).

```sql
--> statement-breakpoint
-- backfill(0049) ① promoted 어휘는 사람이 만든 것이다(멘션 승격은 /inbox 승인 경로 — 스펙 §2.2).
UPDATE "methods" SET "created_by" = 'user' WHERE "origin" = 'promoted';--> statement-breakpoint
-- backfill(0049) ② 처음 나온 논문 = 그 개념 slug의 인박스 approved 행 중 최초(created_at). 인박스 행이
-- 계보 원장이라는 설계(§2.1)의 과거분 회수다. 안전 규칙 셋: (1) uuid 형식이 아닌 payload는 제외한다
-- — 캐스트가 던지면 마이그레이션 전체가 멈춘다. (2) 사라진 논문은 제외한다(FK 위반 방지).
-- (3) 이미 값이 있는 행은 건드리지 않는다(재실행 안전).
UPDATE "methods" AS m
SET "first_paper_id" = s."paper_id"
FROM (
	SELECT DISTINCT ON (v."slug") v."slug", v."paper_id"
	FROM (
		SELECT
			ci."payload"->>'slug' AS slug,
			(ci."payload"->>'paperId')::uuid AS paper_id,
			ci."created_at" AS created_at
		FROM "classify_inbox" ci
		WHERE ci."kind" = 'note_concept_link'
			AND ci."status" = 'approved'
			AND ci."payload"->>'slug' IS NOT NULL
			AND ci."payload"->>'paperId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
	) AS v
	WHERE EXISTS (SELECT 1 FROM "papers" p WHERE p."id" = v."paper_id")
	ORDER BY v."slug", v."created_at" ASC
) AS s
WHERE m."slug" = s."slug" AND m."first_paper_id" IS NULL;
```

```bash
npx vitest run --maxWorkers=4 tests/db/concept-layer-schema.test.ts   # 기대: 10 passed
npm run db:generate                                                   # 기대: No schema changes(데이터 문장은 스냅샷 밖)
```

```bash
git add drizzle/0049_concept_layer.sql tests/db/concept-layer-schema.test.ts
git commit -F .superpowers/sdd/2026-09-20-concept-layer/cm-T1-3.txt
```

```
feat(schema): 0049 백필 — promoted→created_by=user · first_paper_id는 인박스 approved 최초 논문

인박스 행이 계보 원장이라는 설계(§2.1)의 과거분 회수다. uuid가 아닌 payload·사라진 논문을 먼저
거르는 이유는 하나다 — 마이그레이션 문장이 던지면 실DB 적용이 통째로 멈춘다.

테스트는 SQL을 복사하지 않고 파일에서 마커(backfill(0049))로 뽑아 돌린다(복사본은 SQL을 고쳐도
옛 문장을 계속 통과시킨다).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

- [ ] **Step 8: 실패 테스트 — `PROMPT_SECTION_KEYS`(kind → 실제로 묻는 절)**

`tests/classify/entity-kind-tables.test.ts`의 import를 갱신하고 파일 끝에 describe를 덧붙인다.

```ts
import {
  ENTITY_KINDS, ENTITY_KIND_TABLES, ENTITY_NOT_FOUND, ENRICH_SCHEDULE, ENRICH_ALLOWED_TOOLS, isPeriodicKind,
  ENRICH_SECTION_KEYS, PROFILE_SECTION_KEYS, PROMPT_SECTION_KEYS,
} from "@/classify/entity-kind-tables";
import { authors, paperAuthors, institutions, paperInstitutions, SECTION_KEYS } from "@/db/schema";
```

```ts
/**
 * 절 어휘(SECTION_KEYS)와 **묻는 절**(PROMPT_SECTION_KEYS)의 분리(개념 층 §4). 저자·기관 페이지는
 * 절이 4개가 되어도 프롬프트가 2절만 요구한다 — 분리가 없으면 SECTION_KEYS를 늘리는 순간 저자·기관
 * 검증기가 묻지도 않은 절을 매 회차 no_change로 적립한다(이력 오염 + 집계 붕괴).
 */
describe("PROMPT_SECTION_KEYS", () => {
  it("전 kind가 SECTION_KEYS의 부분집합이고 비어 있지 않다", () => {
    for (const k of ENTITY_KINDS) {
      expect(PROMPT_SECTION_KEYS[k].length).toBeGreaterThan(0);
      for (const key of PROMPT_SECTION_KEYS[k]) expect(SECTION_KEYS as readonly string[]).toContain(key);
    }
  });

  it("저자·기관은 영구 2절(definition·usage) — 절 어휘가 늘어도 따라가지 않는다", () => {
    expect([...PROFILE_SECTION_KEYS]).toEqual(["definition", "usage"]);
    expect(PROMPT_SECTION_KEYS.author).toBe(PROFILE_SECTION_KEYS);
    expect(PROMPT_SECTION_KEYS.institution).toBe(PROFILE_SECTION_KEYS);
  });

  it("절 보강 세 kind는 한 벌을 공유한다(T8이 이 배열 하나를 SECTION_KEYS로 넓힌다 — R12)", () => {
    expect(PROMPT_SECTION_KEYS.method).toBe(ENRICH_SECTION_KEYS);
    expect(PROMPT_SECTION_KEYS.task).toBe(ENRICH_SECTION_KEYS);
    expect(PROMPT_SECTION_KEYS.benchmark).toBe(ENRICH_SECTION_KEYS);
  });
});
```

```bash
npx vitest run --maxWorkers=4 tests/classify/entity-kind-tables.test.ts
# 기대 실패: SyntaxError … does not provide an export named 'PROMPT_SECTION_KEYS'
```

- [ ] **Step 9: 표 구현 + 소비처 9곳 배선(동작 바이트 불변) → 초록 → 커밋 #4**

① `src/classify/entity-kind-tables.ts` 맨 아래(`isPeriodicKind` 뒤)에 추가. `SectionKey`는 같은 파일이 이미 쓰는 `./entity-description`에서 타입으로 가져온다(`import type { EntityKind } …` 줄에 덧붙인다).

```ts
/**
 * kind별 **묻는 절**. `SECTION_KEYS`(절 어휘 전량 — schema.ts)와 갈라진 이유는 하나다: 개념 페이지가
 * 4절 위키가 되어도(개념 층 §4) 저자·기관 프롬프트는 2절만 요구한다. 그 차이를 표로 세우지 않으면
 * 어휘를 늘리는 순간 **모든** 프롬프트·게이트가 따라 넓어진다 — 저자 검증기가 묻지도 않은 history·
 * related를 매 회차 no_change로 적립하고(이력 오염), applySectionProposals의 여섯 칸 합이 깨진다.
 *
 * 소비처(전부 "묻는 절"의 뜻이다): buildEnrichPrompt(notes/prompts.ts) · ingestEnrich의 제안 부분집합 ·
 * allSectionsLocked(enrich-targets.ts) · addEnrichResult(run-enrich.ts) · V 저자·기관 프롬프트·파서 4곳.
 * **소비처가 아닌 곳**: /api/entity-sections 화이트리스트(사용자는 4절 전부 편집할 수 있다) ·
 * isEmptyPage(보여줄 절이 하나라도 있는가 — 어휘 전량이 맞는 질문).
 *
 * 이름이 단계 접두(구 "Pass D" 계열)를 쓰지 않는 이유는 규율이다: tests/notes/stage-names.test.ts의
 * 트립와이어가 그 접두로 시작하는 대문자 상수를 src·scripts·tests 전역에서 0건으로 못박는다(인박스
 * 여정 사이클의 개명 결과). 이 주석도 그래서 금지어를 그대로 적지 않는다 — 스캔이 주석까지 훑는다.
 */
/** 절 보강(개념·분야·벤치마크)이 묻는 절. ⚠ **T8에서 `SECTION_KEYS`로 바꾸는 자리가 여기 한 줄이다** —
 *  프롬프트 문구·ENRICH_PROMPT_VERSION 상향과 한 커밋으로 움직여야 한다(먼저 넓히면 T8이 쓰지 않은
 *  문구로 절 2개를 요구하게 된다). */
export const ENRICH_SECTION_KEYS: readonly SectionKey[] = ["definition", "usage"];
/** V 검증기(저자·기관) 프로필이 묻는 절 — **영구 2절**(개념 층 §4: "그 kind의 프롬프트는 2절만 요구").
 *  절 어휘가 늘어도 여기는 따라가지 않는다. 빈 절은 렌더되지 않으므로 페이지도 2절 그대로다. */
export const PROFILE_SECTION_KEYS: readonly SectionKey[] = ["definition", "usage"];

export const PROMPT_SECTION_KEYS = {
  method: ENRICH_SECTION_KEYS,
  task: ENRICH_SECTION_KEYS,
  benchmark: ENRICH_SECTION_KEYS,
  author: PROFILE_SECTION_KEYS,
  institution: PROFILE_SECTION_KEYS,
} as const satisfies Record<EntityKind, readonly SectionKey[]>;
```

`import type { EntityKind } from "./entity-description";` → `import type { EntityKind, SectionKey } from "./entity-description";`

② `src/notes/prompts.ts` — `:5`를 `import { BENCHMARK_LINK_KINDS } from "@/db/schema";`로 줄이고 그 아래에 `import { PROMPT_SECTION_KEYS } from "@/classify/entity-kind-tables";`를 넣는다. `:365-368`의 세 줄을 치환:

```ts
  // 묻는 절은 kind별이다(PROMPT_SECTION_KEYS — 절 어휘 전량인 SECTION_KEYS와 갈라진 이유는 그 표의 도크).
  const askKeys = PROMPT_SECTION_KEYS[target.kind];
  const openKeys = askKeys.filter((k) => target.sections[k]?.lockedAt == null);
  const lockedKeys = askKeys.filter((k) => target.sections[k]?.lockedAt != null);

  const sectionBlock = askKeys.map((key) => {
```

③ `src/notes/ingest-enrich.ts` — `:32` 아래에 `import { PROMPT_SECTION_KEYS } from "@/classify/entity-kind-tables";`와 `import type { SectionProposals } from "@/classify/section-write";`를 더하고(`applySectionProposals` import 줄에 `type SectionProposals`를 합쳐도 된다), `applySectionProposals` 호출의 세 번째 인자를 부분집합으로 바꾼다.

```ts
    // 파서는 절 어휘 전량을 읽지만(types.ts는 클라 번들 규율로 kind 표를 못 든다), 인입이 넘기는 것은
    // **그 kind에게 실제로 물어본 절**뿐이다. SectionProposals가 Partial인 것이 이 자리를 위해 있다 —
    // 키가 없는 절은 행도 이력도 남기지 않는다(section-write.ts의 Partial 계약). 묻지 않은 절을 넘기면
    // 매 회차 no_change 이력이 쌓이고 여섯 칸의 합이 깨진다.
    const proposals: SectionProposals = Object.fromEntries(
      PROMPT_SECTION_KEYS[target.kind].map((k) => [k, out[k]]),
    );
    Object.assign(result, await applySectionProposals(tx, { kind: target.kind, id: target.id }, proposals, {
      reviewedPaperIds: target.baselinePaperIds,
      version: ENRICH_PROMPT_VERSION,
      sourcePaperId,
    }));
```

④ `src/classify/enrich-targets.ts` — `:27`(앵커 `import { entityRevisions, paperNotes, SECTION_KEYS } from "@/db/schema";`)의 schema import에서 `SECTION_KEYS`는 `isEmptyPage`(`:104`)가 계속 쓰므로 **남긴다**. `ENRICH_SECTION_KEYS` import를 더하고 `:310`(앵커 `return SECTION_KEYS.every((key) => entry[key]?.lockedAt != null);`)만 바꾼다.

```ts
function allSectionsLocked(entry: EntitySectionEntry | undefined): boolean {
  if (entry === undefined) return false;
  // 판정 대상은 "절 보강이 쓸 수 있는 절"이다 — 어휘 전량(SECTION_KEYS)으로 재면 묻지도 않는 절이
  // 영원히 안 잠겨 **전 절 잠김이 성립하지 않고**, 그 엔티티는 매 회차 후보로 돌아와 아무것도 못 쓰고
  // 기준선도 못 남기는 무한 재선정이 된다(이 함수가 막으려던 바로 그것이다).
  return ENRICH_SECTION_KEYS.every((key) => entry[key]?.lockedAt != null);
}
```

⑤ `src/notes/run-enrich.ts` — `:51`(앵커 `import { SECTION_KEYS } from "@/db/schema";`)을 `import { ENRICH_SECTION_KEYS } from "@/classify/entity-kind-tables";`로 바꾸고 `:207`(앵커 `dSectionSumMismatch: t.dSectionSumMismatch +`)을 아래처럼 고친다. `SECTION_KEYS`가 이 파일에서 더 쓰이지 않으면 schema import 줄은 그대로 사라진다(`grep -n "SECTION_KEYS" src/notes/run-enrich.ts`로 잔여 0 확인).

```ts
    // 여섯 칸의 합 = **넘긴 절의 개수**(절 보강은 ENRICH_SECTION_KEYS 전량을 넘긴다 — ingest-enrich.ts).
    dSectionSumMismatch: t.dSectionSumMismatch + (sum === ENRICH_SECTION_KEYS.length ? 0 : 1),
```

⑥ `src/verify/author/prompt.ts` — `:8` schema import에서 `SECTION_KEYS`를 빼고 `import { PROMPT_SECTION_KEYS } from "@/classify/entity-kind-tables";`를 더한 뒤 `:92-94`를 치환.

```ts
  // 저자 프로필은 **영구 2절**이다(개념 층 §4) — 절 어휘가 4개가 되어도 여기는 안 넓어진다.
  const askKeys = PROMPT_SECTION_KEYS.author;
  const openKeys = askKeys.filter((k) => sections[k]?.lockedAt == null);
  const lockedKeys = askKeys.filter((k) => sections[k]?.lockedAt != null);
  const sectionBlock = askKeys.map((key) => {
```

⑦ `src/verify/author/parse.ts` — `:17` import 교체 후 `:71`을 `for (const key of PROMPT_SECTION_KEYS.author) {`로. ⑧ `src/verify/institution/prompt.ts` `:133-135`를 ⑥과 같은 형태로(`PROMPT_SECTION_KEYS.institution`). ⑨ `src/verify/institution/parse.ts` `:39`를 `for (const key of PROMPT_SECTION_KEYS.institution) out[key] = toEnrichSection(src[key]);`로.

```bash
npx vitest run --maxWorkers=4 tests/classify/entity-kind-tables.test.ts tests/classify/enrich-targets.test.ts tests/notes/run-enrich.test.ts tests/notes/ingest-enrich.test.ts tests/notes/prompts.test.ts tests/notes/stage-names.test.ts tests/verify
# 기대: 전부 초록(이 스텝은 SECTION_KEYS가 아직 2개라 동작이 바이트 불변이다 — 배선만 바꿨다)
# stage-names는 **이름 트립와이어**다: 이 스텝이 새 상수를 심는 스텝이라 여기서 처음 걸릴 수 있다.
# 빨강이면 `PASS_D_` 접두가 남은 것이다(`grep -rn "PASS_D_SECTION_KEYS" src tests`로 잔여 0 확인 —
# 기대 0건. 이름은 ENRICH_SECTION_KEYS다).
npx tsc --noEmit
```

```bash
git add src/classify/entity-kind-tables.ts src/notes/prompts.ts src/notes/ingest-enrich.ts src/classify/enrich-targets.ts src/notes/run-enrich.ts src/verify/author/prompt.ts src/verify/author/parse.ts src/verify/institution/prompt.ts src/verify/institution/parse.ts tests/classify/entity-kind-tables.test.ts
git commit -F .superpowers/sdd/2026-09-20-concept-layer/cm-T1-4.txt
```

```
refactor(sections): PROMPT_SECTION_KEYS — 절 어휘와 "묻는 절"을 가른다(동작 불변)

절 어휘를 4개로 늘리기 전에 이음매를 먼저 만든다. 지금은 다섯 kind가 전부 definition·usage라
동작이 바이트 불변이고, 다음 커밋에서 SECTION_KEYS만 넓어진다.

가르지 않으면 어휘를 늘리는 순간 저자·기관 검증기가 묻지도 않은 절을 매 회차 no_change로 적립하고
(이력 오염), allSectionsLocked가 영영 성립하지 않아 잠긴 엔티티가 무한 재선정된다.

상수 이름에 단계 접두를 쓰지 않은 이유는 tests/notes/stage-names.test.ts의 트립와이어다 — 인박스
여정 사이클이 지운 구 이름이 상수로 되살아나면 전역 스캔이 즉시 빨개진다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

- [ ] **Step 10: 실패 테스트 — `SECTION_KEYS` 4개 · 라벨 5 kind × 4 키**

① `tests/db/concept-layer-schema.test.ts`의 첫 describe에 it 하나를 더한다(import에 `SECTION_KEYS` 추가).

```ts
  it("SECTION_KEYS 4개 — 순서가 곧 개념 페이지의 절 순서다(정의 → 역사 → 쓰임 → 관련)", () => {
    expect([...SECTION_KEYS]).toEqual(["definition", "history", "usage", "related"]);
  });
```

② `tests/home/entity-labels.test.ts`의 세 단언을 4키로 갱신한다(머리주석의 "기존 3종은 이관 전 그대로" 문장도 함께 고친다 — 문구가 바뀐 이유는 개념 페이지의 위키화다).

```ts
  it("기존 3종은 한 벌을 공유한다 — 개념 페이지 4절의 화면 라벨(개념 층 §4)", () => {
    for (const k of ["method", "task", "benchmark"] as const) {
      expect(SECTION_LABEL_BY_KIND[k]).toEqual({
        definition: "정의·핵심 아이디어", history: "역사와 변형", usage: "서재에서의 쓰임", related: "관련 개념과 차이",
      });
    }
    expect(SECTION_LABEL_BY_KIND.method).toBe(SECTION_LABEL_BY_KIND.benchmark); // 같은 객체 — 두 벌이 아니다
  });

  it("author만 갈린다 — '누구인가' / '서재에서의 궤적'(history·related는 프롬프트가 묻지 않아 빈 절로 남는다)", () => {
    expect(SECTION_LABEL_BY_KIND.author).toEqual({
      definition: "누구인가", history: "이력의 변화", usage: "서재에서의 궤적", related: "가까운 연구자·그룹",
    });
  });

  it("institution도 갈린다 — '어떤 곳인가' / '서재에서의 궤적'(화면용 짧은 형. 프롬프트용 긴 형과 별개 객체 — D15)", () => {
    expect(SECTION_LABEL_BY_KIND.institution).toEqual({
      definition: "어떤 곳인가", history: "연혁", usage: "서재에서의 궤적", related: "가까운 기관",
    });
    expect(SECTION_LABEL_BY_KIND.institution).not.toBe(SECTION_LABEL_BY_KIND.author);
  });
```

```bash
npx vitest run --maxWorkers=4 tests/db/concept-layer-schema.test.ts tests/home/entity-labels.test.ts
# 기대 실패 2건: SECTION_KEYS → "expected [ 'definition', 'usage' ] to deeply equal [ 'definition', 'history', …]"
#                라벨 → "expected { definition: '정의', usage: '내 서재에서' } to deeply equal { definition: '정의·핵심 아이디어', … }"
```

- [ ] **Step 11: `SECTION_KEYS` 4개 + 라벨·파서 구현 + 기존 핀 갱신 → 초록 → 커밋 #5**

① `src/db/schema.ts:1024` 치환(위 주석 블록의 마지막 문장 뒤에 순서 계약 두 줄을 덧붙인다).

```ts
// 절을 늘리면 이 배열만 고친다(단, 절 추가는 마이그레이션이 아니라 text-enum이라 DDL 변경은 없다).
// **순서가 곧 개념 페이지의 절 순서다**(개념 층 §4 — 정의 → 역사 → 쓰임 → 관련). 어휘가 4개라고
// 모든 kind가 4절을 답하는 것은 아니다 — "그 kind에게 실제로 묻는 절"은 classify/entity-kind-tables.ts의
// PROMPT_SECTION_KEYS가 답한다(저자·기관은 영구 2절).
export const SECTION_KEYS = ["definition", "history", "usage", "related"] as const;
```

② `src/app/entity-labels.ts:16`·`:26`·`:30`.

```ts
/** method·task·benchmark가 공유하는 절 화면 라벨 한 벌 — 개념 페이지 4절 위키(개념 층 §4)의 짧은 이름.
 *  2026-09-20에 definition "정의"→"정의·핵심 아이디어" · usage "내 서재에서"→"서재에서의 쓰임"으로
 *  바뀌고 history·related가 붙었다(절이 넷이 되면 "정의"만으로는 history와 구분이 안 선다).
 *  prompts.ts의 ENRICH_SECTION_LABEL(S)은 "화면 라벨이 아니라 프롬프트용 문구"라 재사용하지 않는다. */
const COMMON_SECTION_LABEL: Record<SectionKey, string> = {
  definition: "정의·핵심 아이디어", history: "역사와 변형", usage: "서재에서의 쓰임", related: "관련 개념과 차이",
};
```

```ts
  // author·institution의 history·related는 **라벨만 둔다**(Record 전수성이 답을 요구한다). 그 kind의
  // 프롬프트는 2절만 요구하므로(PROMPT_SECTION_KEYS) 절이 비고, 빈 절은 렌더되지 않는다 — 사용자가
  // ✎로 직접 쓰면 그때 이 라벨이 화면에 선다.
  author: { definition: "누구인가", history: "이력의 변화", usage: "서재에서의 궤적", related: "가까운 연구자·그룹" },
```

```ts
  institution: { definition: "어떤 곳인가", history: "연혁", usage: "서재에서의 궤적", related: "가까운 기관" },
```

③ `src/notes/prompts.ts:242-272` — 네 라벨 표(`ENRICH_SECTION_LABEL`·`ENRICH_BENCHMARK_SECTION_LABEL`·`AUTHOR_SECTION_LABEL`·`INSTITUTION_SECTION_LABEL`)에 두 키씩 더한다. `ENRICH_SECTION_LABELS`(`:278` 묶음표)는 그대로다 — 네 표를 kind에 배치하기만 한다. **definition·usage의 기존 문자열은 한 글자도 바꾸지 않는다**(프롬프트 바이트 불변 = `ENRICH_PROMPT_VERSION` 무상향의 근거. 문구 개정은 T8).

```ts
const ENRICH_SECTION_LABEL: Record<SectionKey, string> = {
  definition: "무엇인가(화면에서 CWC 원문을 대체하는 자리)",
  // history·related는 T8이 프롬프트에 **실제로 싣는다**(지금은 ENRICH_SECTION_KEYS가 2절이라 미사용 —
  // Record 전수성이 요구하는 답이고, 문구는 개념 층 §4의 절 규율 그대로다).
  history: "처음 논문에서 최근까지 어떻게 바뀌어 왔는가(서재 밖 맥락을 써도 되지만 출처를 문장에 표기한다)",
  usage: "내 서재에서 어떻게 쓰이는가(CWC에 대응 원천이 없는 자리)",
  related: "가까운 개념과 무엇이 다른가(서재에 있는 개념의 slug만 링크한다)",
};
```

```ts
const ENRICH_BENCHMARK_SECTION_LABEL: Record<SectionKey, string> = {
  definition: "무엇을 어떻게 측정하는가(대상 과업·지표·구성 — 화면의 설명 자리)",
  history: "언제 어떻게 만들어졌고 어떤 판본·변형이 있는가(서재 밖 맥락을 써도 되지만 출처를 문장에 표기한다)",
  usage: "내 서재에서 어느 논문이 어떤 용도·성적으로 썼는가(CWC에 대응 원천이 없는 자리)",
  related: "가까운 벤치마크와 무엇이 다른가(서재에 있는 벤치마크·개념의 slug만 링크한다)",
};
```

```ts
export const AUTHOR_SECTION_LABEL: Record<SectionKey, string> = {
  definition: "누구인가(소속·직위·연구 분야·경력 — 공개 학술 프로필 범위, 사생활 배제)",
  // 저자 프롬프트는 이 두 키를 **묻지 않는다**(PROMPT_SECTION_KEYS.author = 2절). Record 전수성이
  // 요구하는 답이라 범위 문구(공개 학술 프로필)만 같은 규율로 적어 둔다.
  history: "연구 이력이 어떻게 바뀌어 왔는가(소속·주제의 이동 — 공개 학술 프로필 범위)",
  usage: "내 서재에서의 궤적(어느 논문에 어떤 위치로, 시기·주제 흐름)",
  related: "가까운 연구자·그룹(공개 학술 프로필 범위)",
};
```

```ts
export const INSTITUTION_SECTION_LABEL: Record<SectionKey, string> = {
  definition: "어떤 곳인가(설립·상위 조직·연구 분야·대표 그룹 — 공개 정보 범위)",
  // 저자와 같은 사정 — 기관 프롬프트도 이 두 키를 묻지 않는다(PROMPT_SECTION_KEYS.institution = 2절).
  history: "언제 세워졌고 조직·연구 방향이 어떻게 바뀌었는가(공개 정보 범위)",
  usage: "내 서재에서의 궤적(어느 논문을 언제, 어느 영역으로)",
  related: "가까운 기관·상위 조직과의 관계(공개 정보 범위)",
};
```

④ `src/notes/types.ts:334`·`:343-346` — 파서가 4 키를 읽는다. 이 파일은 **클라 번들에 실리므로** `SECTION_KEYS`를 값으로 import하지 않는다(타입만) — 그래서 키를 손으로 연다(파일 머리주석의 규율 그대로, 절이 늘면 Record 전수성이 여기서 빨개진다).

```ts
  const empty: EnrichOutput = { definition: null, history: null, usage: null, related: null, links: null, hfId: null };
  let j: { definition?: unknown; history?: unknown; usage?: unknown; related?: unknown; links?: unknown; hfId?: unknown };
```

```ts
  return {
    definition: toEnrichSection(j.definition),
    // history·related는 프롬프트가 아직 묻지 않는다(ENRICH_SECTION_KEYS — T8에서 넓어진다). 미리 읽어
    // 두는 것이 맞는 이유: 파서가 관용적이면(요구 안 한 키는 무시, 요구한 키는 읽는다) T8은 키 표만
    // 넓히면 되고, 인입이 넘기는 절은 어차피 PROMPT_SECTION_KEYS로 잘린다(ingest-enrich.ts).
    history: toEnrichSection(j.history),
    usage: toEnrichSection(j.usage),
    related: toEnrichSection(j.related),
    links: kind === "benchmark" ? parseBenchmarkLinks(j.links) : null,
```

⑤ 기존 핀 갱신 — **의도된 변경만**:
- `tests/notes/enrich-parse.test.ts:12` → `const EMPTY = { definition: null, history: null, usage: null, related: null, links: null, hfId: null };`
- `tests/notes/run-enrich.test.ts` — `:11` schema import에서 `SECTION_KEYS`를 빼고 `import { ENRICH_SECTION_KEYS } from "@/classify/entity-kind-tables";`를 더한 뒤 `:201`·`:203`·`:229`·`:282`·`:284`·`:482`의 `SECTION_KEYS` 6곳을 `ENRICH_SECTION_KEYS`로. (뜻이 "인입이 남기는 이력 행 수"라 **묻는 절**의 수가 맞다.)
- `tests/notes/ingest-enrich.test.ts` — `:20` import 동일 교체 후 `:234`·`:240`·`:254`·`:721`:

```ts
const FAIL_KEY = ENRICH_SECTION_KEYS[ENRICH_SECTION_KEYS.length - 1];
```

```ts
    expect(ENRICH_SECTION_KEYS.length).toBeGreaterThanOrEqual(2);
```

```ts
      Object.fromEntries(ENRICH_SECTION_KEYS.map((k) => [k, { text: `${k} 본문`, reason: "r" }])),
```

  그리고 `:228-233` 도크의 "SECTION_KEYS의 마지막 원소" 문장을 "ENRICH_SECTION_KEYS(= 인입이 실제로 넘기는 절)의 마지막 원소"로 고친다 — 유도의 근거가 바뀌었다(어휘 전량의 마지막은 `related`인데 인입은 그 절을 넘기지 않아, 그대로 두면 주입이 아무 절에도 안 걸려 테스트가 조용히 무력해진다).

```bash
npx vitest run --maxWorkers=4 tests/db/concept-layer-schema.test.ts tests/home/entity-labels.test.ts tests/notes/enrich-parse.test.ts tests/notes/ingest-enrich.test.ts tests/notes/run-enrich.test.ts tests/notes/prompts.test.ts tests/classify tests/verify tests/home
npx tsc --noEmit
```

```bash
git add src/db/schema.ts src/app/entity-labels.ts src/notes/prompts.ts src/notes/types.ts tests/db/concept-layer-schema.test.ts tests/home/entity-labels.test.ts tests/notes/enrich-parse.test.ts tests/notes/ingest-enrich.test.ts tests/notes/run-enrich.test.ts
git commit -F .superpowers/sdd/2026-09-20-concept-layer/cm-T1-5.txt
```

```
feat(sections): 절 키 4개 — definition·history·usage·related + 5 kind 라벨(화면·프롬프트)

배열 순서가 곧 개념 페이지의 절 순서다(정의 → 역사 → 쓰임 → 관련). 묻는 절은 kind별로 갈리므로
(PROMPT_SECTION_KEYS) 이 커밋에서 실제로 넓어지는 것은 **어휘와 라벨뿐**이고 프롬프트 바이트는
불변이다 — ENRICH_PROMPT_VERSION을 올리지 않는 근거이자 T8이 넓힐 자리를 비워 두는 방식이다.

파서(types.ts)는 미리 4 키를 읽는다: 관용적인 파서 + 인입의 부분집합 조합이라야 T8이 키 표 한 줄로
끝난다. 기존 핀 3곳(EMPTY·FAIL_KEY 유도·이력 행 수)은 "어휘 전량"에서 "묻는 절"로 뜻을 옮겼다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

- [ ] **Step 12: 전량 검증·인계**

```bash
npx vitest run --maxWorkers=4 tests/db/concept-layer-schema.test.ts tests/db/journey-schema.test.ts tests/classify/entity-kind-tables.test.ts tests/classify/enrich-targets.test.ts tests/classify/entity-sections.test.ts tests/home/entity-labels.test.ts tests/home/entity-sections-view-render.test.tsx tests/home/entity-feed-render.test.tsx tests/notes/enrich-parse.test.ts tests/notes/ingest-enrich.test.ts tests/notes/run-enrich.test.ts tests/notes/prompts.test.ts tests/notes/stage-names.test.ts tests/verify tests/api
grep -rn "PASS_D_SECTION_KEYS" src tests          # 기대: 0건(이름 트립와이어 — stage-names가 같은 것을 재확인한다)
npx vitest run --maxWorkers=4 2>&1 | tail -6    # 기대: Step 0의 N0 + 14(신규 concept-layer-schema 11 = Step 1의 2 + Step 3의 5 + Step 6의 3 + Step 10의 1, entity-kind-tables +3. 기존 갱신분은 수 불변)·실패 0
npx tsc --noEmit                                 # 기대: 출력 없음
npm run db:generate                              # 기대: No schema changes, nothing to migrate
git status --short                               # 기대: "?? .claude/" "?? output/" 둘뿐(커밋 5개로 작업 트리 깨끗)
git log --oneline -5
```

인계 메모(보고에 포함):
- T4는 `methods.createdAt`(0049 신설)로 fresh 후보를 가린다 — **기존 147행의 created_at은 마이그레이션 적용 시각**이라 진짜 생성 시각이 아니다. 그래서 **첫 회차(`since === null`)는 fresh를 아예 내지 않는다**(R4 — 단일·이웃 쌍만). 이 컬럼이 뜻을 갖는 것은 둘째 회차부터다.
- T8이 넓힐 자리는 `src/classify/entity-kind-tables.ts`의 `ENRICH_SECTION_KEYS`(method·task·benchmark 공유 한 벌)를 `SECTION_KEYS`로 바꾸는 **한 줄** + 절 보강 프롬프트 본문 + `ENRICH_PROMPT_VERSION` 상향 + `pending_first` + `enrich-neighbors`뿐이다(R12). `ENRICH_SECTION_ENABLED`·`enrichSectionKeys` **신설 금지** — 절 키 게이트의 단일 원천은 이 파일이다(R6). T8은 **T1 이후 상태**를 전제로 심볼을 인용한다(줄 번호 금지 — T1이 같은 줄들을 이미 옮겨 놨다). 그 커밋 전까지 절 보강 프롬프트 바이트는 불변이다.
- 상수 이름이 단계 접두(`PASS_D_*`)가 아닌 이유는 `tests/notes/stage-names.test.ts`의 트립와이어다(R12). T8이 그 접두로 되돌리면 전량 실행이 빨개진다.
- 0049는 **생성만** 했다. 실DB 적용(백필 2문 포함)은 코디네이터.

---

### Task 2: 새 개념 자동 승인 3갈래 + 계보 + mergeMethod merged_into_id

인입(`ingestSuggestions`)이 낸 **isNew 개념**을 사람 대기 없이 즉시 처리한다(스펙 §2.1·K2). 인박스 행은 없어지지 않고 **계보 원장**으로 남는다 — status만 갈리고 `reason`·`quotes`·`paperId`는 보존된다. 함께 `mergeMethod`가 from에 `mergedIntoId=to`를 적어 병합된 개념 페이지의 redirect·되돌리기 재료를 남긴다(§2.2·§3.3).

**Files:**
- Create: `src/notes/auto-approve.ts` — `AUTO_FOLD_MIN_SCORE`·`AutoApproveOutcome`·`autoApproveConcept`·`loadActiveConcepts`
- Create(Test): `tests/notes/auto-approve.test.ts` — 3갈래·문턱 경계·slug 점유 폴백(PGlite)
- Modify: `src/notes/similar-concepts.ts:1-35` — 채점 코어 분리 + `topSimilarConcept`/`ScoredConcept` 추가(기존 `similarConcepts` 시그니처·반환 형상 불변)
- Modify: `src/notes/note-channels.ts:92-128`(`NoteChannel` 타입 — 앵커 시작 `export type NoteChannel<K extends NoteChannelKey = NoteChannelKey> = {` / 끝 `};`, `autoApproveNew` 필드 추가)·`:138`(task, 앵커 `dedup: null,`)·`:205`(concept, 앵커 `return resolveNewConcepts(proposals,` 다음 줄의 닫는 `},`)·`:255`(benchmark, 앵커 `return resolveNewBenchmarks(proposals, vocab);` 다음 줄의 닫는 `},`) — 기술자 3벌에 값 추가
- Modify: `src/notes/ingest-note.ts:4-11`(import)·`:63-71`(`IngestSuggestionsResult` 도크)·`:80-96`(제목·어휘 로드·카운터)·`:123-134`(채널 루프 isNew 갈래)·`:150`(반환) — 자동 승인 배선
- Modify: `src/notes/merge-method.ts:44-46`(링크 재지정 시 `quotes` 등 전 열 이관 — 코디네이터 판정 R2)·`:83`(`set({ status: "merged" })` → `set({ status: "merged", mergedIntoId: toId })`)
- Modify: `src/notes/approve-suggestion.ts:1-8`(머리주석) — "개념 채널의 isNew 카드는 더 이상 생산되지 않는다" 교차참조
- Modify(Test): `tests/notes/merge-method.test.ts:7-30` — `mergedIntoId` 단언 추가 + `:30-40` 뒤에 링크 quotes 보존 테스트 1건 신규(R2)
- Modify(Test): `tests/notes/similar-concepts.test.ts:13-26` — `topSimilarConcept` 계약 2건 추가
- Modify(Test): `tests/notes/ingest-note.test.ts:127-144`(상한 드롭, 앵커 `it("ingestSuggestions: 상한 초과 드롭 수(droppedOverCap)를 결과로 전달한다"`)·`:148-168`(혼합 카운터, 앵커 `it("ingestSuggestions: 세 채널 혼합 출력에서 autoApplied·deposited가 채널 합산으로 집계된다"`)·`:261-273`(픽스처 타입 `IngestFx`, 앵커 `type IngestFx = {`)·`:275-311`(픽스처 리터럴 3벌 `INGEST_FIXTURES`, 앵커 `const INGEST_FIXTURES: IngestFx[] = [`)·`:313-331`(공통 루프 첫 계약, 앵커 `describe.each(INGEST_FIXTURES)("ingestSuggestions 공통 채널 루프 — $key"`) + 신규 describe 1블록 — "새 개념은 pending" 가정 갱신
- Delete: 없음
- Test(확인만·무수정): `tests/notes/approve-suggestion.test.ts`(인박스 행을 직접 시드하므로 인입 변화와 무관)·`tests/api/classify-batch.test.ts`·`tests/journey/card-data.test.ts`

**Interfaces:**
- Consumes(Task 1): `methods.createdAt`(default now() — 자동 생성분은 별도 대입 없이 기본값이 계보 시각이 된다) · `methods.createdBy`("cwc"|"auto"|"user") · `methods.firstPaperId` · `methods.createdReason` · `methods.mergedIntoId` · `methods.origin` enum의 `"auto"` · 마이그레이션 `drizzle/0049_concept_layer.sql`(테스트 DB는 `createTestDb`가 `drizzle/*.sql`을 전량 적용한다 — 0049가 없으면 이 태스크의 모든 테스트가 컬럼 부재로 죽는다).
- Consumes(기존 코드): `looksLikePaperName(slug, title)`(`src/journey/paper-name.ts`) · `similarConcepts`/`ExistingConcept`(`src/notes/similar-concepts.ts`) · `labelFromSlug`(`src/notes/label-from-slug.ts`) · `NOTE_CHANNEL_BY_INBOX_KIND`·`KIND_OF`·`findLinkableEntity`·기술자의 `insertAutoLink`(`src/notes/note-channels.ts`) · `SUGGEST_NEW_CAP`(`src/notes/types.ts` — 파서 층 상한, 이 태스크는 건드리지 않는다).
- Produces(뒤 태스크): `AUTO_FOLD_MIN_SCORE = 0.6` · `AutoApproveOutcome` · `autoApproveConcept(db, input)` · `loadActiveConcepts(db)` · `topSimilarConcept(slug, existing)` · `methods.mergedIntoId`가 실제로 채워진다(T6 `revertMethodRevision`·T9 개념 페이지 redirect가 이 값을 읽는다) · 개념 인박스 행의 payload 키 `rejectReason:"paper_name"`·`foldedInto:{slug,name,score}`·`approvedAs:{slug,name}`(T9 `loadConceptLineage`가 approved 최초 1건의 `quotes`·`reason`을 읽는다).

**계약과 어긋난 점(그대로 구현할 것):**
1. `AutoApproveOutcome`에 **4번째 변종** `{ kind: "skipped"; why: "slug_taken" }`을 둔다 — slug를 비active(merged/pending) 개념이 점유한 코너에서 생성도 fold도 못 한다. 죽은 포인터를 자동으로 되살리는 것보다 원장 행을 `pending`으로 남겨 사람에게 넘기는 쪽이 덜 틀리다(다음 회차는 재상정 가드가 막는다).
2. `similarConcepts`의 반환 타입(`SimilarConcept`)에 `score`를 **더하지 않는다** — 그 타입을 객체 리터럴로 짓는 화면 테스트(`tests/home/journey-card-render.test.tsx:52`)가 tsc에서 빨개진다. 대신 같은 채점 코어를 공유하는 `topSimilarConcept`를 새로 낸다.

---

- [ ] **Step 1: `mergeMethod` — from에 `mergedIntoId=to` + 링크 재지정 시 `quotes` 보존(R2)**

  1) `tests/notes/merge-method.test.ts` 첫 테스트("from 개념을 to로 병합 — paper_methods 재지정·alias 흡수·from merged")의 마지막 두 줄
  ```ts
    const [fromAfter] = await db.select().from(methods).where(eq(methods.id, from.id));
    expect(fromAfter.status).toBe("merged");
  ```
  을 다음으로 바꾼다.
  ```ts
    const [fromAfter] = await db.select().from(methods).where(eq(methods.id, from.id));
    expect(fromAfter.status).toBe("merged");
    // 개념 층 §2.2 — 병합된 from은 merged_into_id로 to를 가리킨다. 이 포인터가 없으면 병합된 개념의
    // 페이지(status=merged)는 notFound로 끝나고(§3.3은 to의 slug로 redirect한다), 되돌리기(T6)가
    // "어디로 합쳐졌는지"를 원장 evidence 말고는 알 길이 없다.
    expect(fromAfter.mergedIntoId).toBe(to.id);
    const [toAfter2] = await db.select().from(methods).where(eq(methods.id, to.id));
    expect(toAfter2.mergedIntoId).toBeNull(); // 살아 있는 쪽은 비어 있다(리다이렉트 고리 방지)
  ```
  2) 같은 파일의 두 번째 테스트("이미 to에 링크가 있으면 중복 삽입 없이 재지정(onConflictDoNothing)", 30-40줄) **뒤**에 R2 테스트를 추가한다.
  ```ts
  // 코디네이터 판정 R2 — 링크 재지정이 {paperId, methodId, source}만 실어 **quotes를 흘렸다**.
  // 병합이 링크의 근거 인용을 조용히 지우면 발췌 수집(classify/enrich-excerpts)이 그 좌표를 잃고
  // 이름 재매칭 폴백으로 떨어진다 — 병합할수록 절 보강 품질이 나빠지는 활성 결함이다.
  it("링크 재지정은 quotes를 보존한다 — to에 이미 있으면 to의 행이 이긴다(to 우선)", async () => {
    const db = await createTestDb();
    const [to] = await db.insert(methods).values({ cwcId: "c1", name: "A", slug: "a" }).returning();
    const [from] = await db.insert(methods).values({ name: "A2", slug: "a2", origin: "promoted" }).returning();
    const [p1] = await db.insert(papers).values({ title: "P1", status: "ready" }).returning();
    const [p2] = await db.insert(papers).values({ title: "P2", status: "ready" }).returning();
    await db.insert(paperMethods).values([
      { paperId: p1.id, methodId: from.id, source: "note_auto", quotes: ["from 인용"] }, // to에 없는 논문 — 통째로 이관
      { paperId: p2.id, methodId: to.id, source: "cwc", quotes: ["to 인용"] },
      { paperId: p2.id, methodId: from.id, source: "note", quotes: ["버려지는 인용"] }, // 충돌 — 절 정책과 같은 "to 우선"
    ]);
    expect((await mergeMethod(db, from.id, to.id)).ok).toBe(true);
    const rows = await db.select().from(paperMethods).where(eq(paperMethods.methodId, to.id));
    const byPaper = new Map(rows.map((r) => [r.paperId, r]));
    expect(rows).toHaveLength(2);
    expect(byPaper.get(p1.id)!.quotes).toEqual(["from 인용"]); // 구 코드는 여기서 null이 됐다(인용 소실)
    expect(byPaper.get(p1.id)!.source).toBe("note_auto"); // source도 from 행 그대로 이관된다
    expect(byPaper.get(p2.id)!.quotes).toEqual(["to 인용"]);
  });
  ```
  3) 실패 확인: `npx vitest run --maxWorkers=4 tests/notes/merge-method.test.ts` → 2 failed — `AssertionError: expected null to be '<to uuid>'`(mergedIntoId) · `expected null to deeply equal [ 'from 인용' ]`(quotes 소실).
  4) 최소 구현 ㉮ — `src/notes/merge-method.ts:44-46`
  ```ts
      for (const l of fromLinks) {
        await tx.insert(paperMethods).values({ paperId: l.paperId, methodId: toId, source: l.source }).onConflictDoNothing();
      }
  ```
  →
  ```ts
      for (const l of fromLinks) {
        // 열 전량 이관(코디네이터 판정 R2) — 구 코드는 source만 실어 quotes를 흘렸다. paper_methods의
        // 컬럼은 (paper_id, method_id, source, quotes)뿐이라 from 행을 통째로 옮기면 된다: 컬럼이 늘면
        // 여기도 늘려야 한다(계약: tests "링크 재지정은 quotes를 보존한다"). 충돌 시 to의 행을 그대로
        // 두는 것은 절 이관의 "to 우선"과 같은 규칙이다(to의 링크는 to의 큐레이션이다).
        await tx.insert(paperMethods)
          .values({ paperId: l.paperId, methodId: toId, source: l.source, quotes: l.quotes })
          .onConflictDoNothing();
      }
  ```
  5) 최소 구현 ㉯ — `src/notes/merge-method.ts:83`
  ```ts
    await tx.update(methods).set({ status: "merged" }).where(eq(methods.id, fromId));
  ```
  → 
  ```ts
    // mergedIntoId는 status=merged와 **한 쌍**이다(개념 층 §2.2): 병합된 페이지의 redirect 목적지이자
    // 되돌리기(T6)의 좌표. 같은 UPDATE에 두어 "merged인데 목적지가 없는" 반쪽 상태를 만들지 않는다.
    await tx.update(methods).set({ status: "merged", mergedIntoId: toId }).where(eq(methods.id, fromId));
  ```
  6) 통과 확인: `npx vitest run --maxWorkers=4 tests/notes/merge-method.test.ts` → `Tests  N passed`, failed 0.
  7) 커밋(메시지는 스크래치패드에 `t2-step1.txt`로 Write 후 `git commit -F <경로>` — BOM 금지):
  ```
  git add src/notes/merge-method.ts tests/notes/merge-method.test.ts
  git commit -F <스크래치패드>/t2-step1.txt
  ```
  메시지 본문:
  ```
  fix(notes): mergeMethod — merged_into_id 기록 + 링크 재지정 시 quotes 보존

  merged_into_id는 status=merged와 한 쌍으로 같은 UPDATE에 둔다(반쪽 상태 금지) —
  병합된 개념 페이지의 redirect·되돌리기 좌표다. 링크 재지정은 from 행의 열을 전부
  옮긴다: 구 코드가 source만 실어 근거 인용을 흘렸고, 그 인용이 발췌 수집의 좌표다.

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```
  (끝 줄은 스켈레톤 Global Constraints의 문구다 — 실행 세션에 다른 attribution 지시가 있으면 그쪽이 우선.)

---

- [ ] **Step 2: `topSimilarConcept` — 점수를 살린 1위 후보(자동 fold 판정 재료)**

  1) `tests/notes/similar-concepts.test.ts` import 줄을 `import { similarConcepts, topSimilarConcept } from "@/notes/similar-concepts";`로 바꾸고, `describe("similar-concepts", …)` 블록 **끝**(마지막 `});` 앞)에 추가:
  ```ts
  it("topSimilarConcept: 1위를 점수와 함께 준다(자동 fold 판정 재료 — 개념 층 §2.1 ②)", () => {
    const top = topSimilarConcept("dilated-convolution-dilation", existing);
    expect(top).toEqual({ slug: "dilated-convolution", name: "Dilated Convolution", score: 2 / 3 });
  });
  it("topSimilarConcept: 겹치는 토큰이 없으면 null(similarConcepts의 빈 배열과 같은 규칙)", () => {
    expect(topSimilarConcept("quantum-annealing", existing)).toBeNull();
  });
  ```
  2) 실패 확인: `npx vitest run --maxWorkers=4 tests/notes/similar-concepts.test.ts` → `TypeError: topSimilarConcept is not a function`.
  3) 최소 구현 — `src/notes/similar-concepts.ts`의 `similarConcepts`(27줄)를 다음 세 조각으로 교체(파일의 다른 부분·`SimilarConcept` 타입은 불변):
  ```ts
  /** 점수를 단 후보(자동 fold 판정용). 표시용 SimilarConcept와 **일부러 다른 타입**이다: 후자에
   *  score를 더하면 그 형상을 객체 리터럴로 짓는 화면 테스트가 전부 빨개진다(tests/home/
   *  journey-card-render.test.tsx). 채점 코어는 아래 scoreAll 한 벌로 공유한다. */
  export type ScoredConcept = { slug: string; name: string; score: number };

  /** 공통 채점 — 자기 자신 제외, 점수 0(토큰 무겹침) 제외, 유사도 내림차순(안정 정렬이라 동점은
   *  existing 배열 순서 보존). 구 similarConcepts 본문 그대로이고 slice/필드 추림만 호출부로 옮겼다. */
  function scoreAll(slug: string, existing: ExistingConcept[]): ScoredConcept[] {
    const target = tokens(slug);
    return existing
      .filter((e) => e.slug !== slug)
      .map((e) => ({ slug: e.slug, name: e.name, score: jaccard(target, tokens(e.slug)) }))
      .filter((e) => e.score > 0)
      .sort((a, b) => b.score - a.score);
  }

  /** slug와 기존 개념(existing) 간 토큰 겹침(Jaccard) 상위 n개를 유사도 내림차순으로 반환한다.
   *  겹치는 토큰이 전혀 없는 항목(score 0)은 잡음이라 제외하고, 동일 slug(자기 자신)도 제외한다.
   *  동점은 existing 배열 순서를 보존(Array.sort는 안정 정렬). 반환은 표시에 필요한 최소 필드만. */
  export function similarConcepts(slug: string, existing: ExistingConcept[], n: number): SimilarConcept[] {
    return scoreAll(slug, existing).slice(0, n).map(({ slug, name }) => ({ slug, name }));
  }

  /** 1위 후보를 **점수와 함께**(개념 층 §2.1 ② 자동 fold의 판정 재료 — AUTO_FOLD_MIN_SCORE 비교).
   *  후보가 없으면 null. 사람에게 보여 주던 느슨한 후보 제시가 이제 자동 결정을 낳으므로, 점수를
   *  버리지 않는 입구가 하나 필요했다(느슨함 자체는 그대로 — 문턱은 호출부가 건다). */
  export function topSimilarConcept(slug: string, existing: ExistingConcept[]): ScoredConcept | null {
    return scoreAll(slug, existing)[0] ?? null;
  }
  ```
  4) 통과 확인: `npx vitest run --maxWorkers=4 tests/notes/similar-concepts.test.ts` → 전건 passed.
  5) 커밋:
  ```
  git add src/notes/similar-concepts.ts tests/notes/similar-concepts.test.ts
  git commit -F <스크래치패드>/t2-step2.txt
  ```
  ```
  feat(notes): topSimilarConcept — 점수를 살린 1위 유사 개념(자동 fold 판정 재료)

  표시용 SimilarConcept 형상은 그대로 두고 채점 코어만 공유한다.

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

---

- [ ] **Step 3: `auto-approve.ts` 신설 — ① 논문 이름 거절 · ③ 생성(계보 컬럼)**

  1) 실패 테스트 — `tests/notes/auto-approve.test.ts` 신규 파일:
  ```ts
  /**
   * 새 개념 자동 승인 3갈래(개념 층 §2.1·K2) — 인박스 pending 대기를 없앤 대신 인박스 행이
   * **계보 원장**이 된다(status만 갈리고 reason·quotes·paperId는 보존). 여기서 고정하는 것은
   * 3갈래의 경계다: ① 논문 고유 이름 → rejected(rejectReason "paper_name") ② Jaccard 1위가
   * AUTO_FOLD_MIN_SCORE 이상 → 기존 개념으로 fold ③ 그 밖 → origin "auto" 생성.
   * 인입 루프와의 배선(재상정 가드·같은 배치 어휘 편입)은 tests/notes/ingest-note.test.ts가 맡는다.
   */
  import { describe, it, expect, beforeEach } from "vitest";
  import { eq } from "drizzle-orm";
  import { createTestDb, type TestDb } from "../helpers/db";
  import { papers, methods, paperMethods, classifyInbox } from "@/db/schema";
  import { AUTO_FOLD_MIN_SCORE, autoApproveConcept, loadActiveConcepts } from "@/notes/auto-approve";

  let db: TestDb;
  beforeEach(async () => { db = await createTestDb(); });

  const seedPaper = async (title: string | null) =>
    (await db.insert(papers).values({ title, status: "ready" }).returning())[0];

  describe("auto-approve", () => {
    it("① 논문 고유 이름 제안은 rejected 원장만 남기고 개념도 링크도 만들지 않는다", async () => {
      const p = await seedPaper("DeepSeek-V3 Technical Report");
      const out = await autoApproveConcept(db, {
        paperId: p.id, paperTitle: "DeepSeek-V3 Technical Report", slug: "deepseek-v3",
        reason: "논문 이름", quotes: ["DeepSeek-V3"], existing: [],
      });
      expect(out).toEqual({ kind: "rejected_paper_name" });
      expect(await db.select().from(methods)).toHaveLength(0); // 카탈로그 오염 차단(되돌리려면 merge가 필요하다)
      expect(await db.select().from(paperMethods)).toHaveLength(0);
      const [row] = await db.select().from(classifyInbox);
      expect(row.kind).toBe("note_concept_link");
      expect(row.status).toBe("rejected");
      // 계보 원장 — 사유·인용·논문이 보존된다(다음 회차 재상정 가드의 기억이기도 하다).
      expect(row.payload).toMatchObject({
        paperId: p.id, slug: "deepseek-v3", reason: "논문 이름", quotes: ["DeepSeek-V3"],
        isNew: true, rejectReason: "paper_name",
      });
    });

    it("③ 그 밖의 새 개념은 origin auto로 생성하고 note_auto 링크 + approved 원장", async () => {
      const p = await seedPaper("A Study of Curriculum");
      const existing = [{ slug: "contrastive-learning", name: "Contrastive Learning", aliases: [] as string[] }];
      const out = await autoApproveConcept(db, {
        paperId: p.id, paperTitle: "A Study of Curriculum", slug: "curriculum-learning",
        reason: "핵심 개념", quotes: ["curriculum learning"], existing,
      });
      expect(out.kind).toBe("created");
      const [m] = await db.select().from(methods).where(eq(methods.slug, "curriculum-learning"));
      expect(m.name).toBe("Curriculum Learning"); // labelFromSlug — 승인 경로와 같은 표시명 관례
      expect(m.origin).toBe("auto");
      expect(m.status).toBe("active");
      // 계보 컬럼(§2.2) — "누가·어느 논문에서·왜" 생겼는지가 행 자체에 남는다.
      expect(m.createdBy).toBe("auto");
      expect(m.firstPaperId).toBe(p.id);
      expect(m.createdReason).toBe("핵심 개념");
      const [link] = await db.select().from(paperMethods);
      expect(link.methodId).toBe(m.id);
      expect(link.source).toBe("note_auto"); // 개념 페이지 [자동 링크 빼기](T3 unlink)의 대상 집합
      expect(link.quotes).toEqual(["curriculum learning"]);
      const [row] = await db.select().from(classifyInbox);
      expect(row.status).toBe("approved");
      // approvedAs는 감사 기록이자 백필 좌표다(corpus/backfill-link-quotes.ts는 approvedAs.slug ?? slug로 링크를 찾는다).
      expect(row.payload).toMatchObject({ approvedAs: { slug: "curriculum-learning", name: "Curriculum Learning" } });
    });

    it("quotes가 비면 링크 quotes는 []가 아니라 null(빈 배열이 이후 재충전을 막지 않게)", async () => {
      const p = await seedPaper("P");
      const out = await autoApproveConcept(db, {
        paperId: p.id, paperTitle: "P", slug: "speculative-decoding", reason: "r", quotes: [], existing: [],
      });
      expect(out.kind).toBe("created");
      const [link] = await db.select().from(paperMethods);
      expect(link.quotes).toBeNull();
    });

    it("slug를 비active 행이 점유하면 생성도 fold도 못 한다 — pending 원장으로 사람에게 넘긴다", async () => {
      const p = await seedPaper("P");
      await db.insert(methods).values({ name: "Dead", slug: "ghost-concept", origin: "promoted", status: "merged" });
      const out = await autoApproveConcept(db, {
        paperId: p.id, paperTitle: "P", slug: "ghost-concept", reason: "r", quotes: ["q"], existing: [],
      });
      expect(out).toEqual({ kind: "skipped", why: "slug_taken" });
      const [row] = await db.select().from(classifyInbox);
      expect(row.status).toBe("pending"); // 죽은 포인터를 자동으로 되살리지 않는다 — 다음 회차는 재상정 가드가 막는다
      expect(await db.select().from(paperMethods)).toHaveLength(0);
    });

    it("loadActiveConcepts는 active만 slug 순으로 싣는다(fold 대조 어휘 = dedup 어휘와 같은 집합)", async () => {
      await db.insert(methods).values([
        { cwcId: "c1", name: "Attention", slug: "attention" },
        { name: "Dead", slug: "dead-concept", origin: "promoted", status: "merged" },
      ]);
      expect((await loadActiveConcepts(db)).map((m) => m.slug)).toEqual(["attention"]);
    });

    it("AUTO_FOLD_MIN_SCORE는 0.6(정본 — 스펙 §2.1)", () => {
      expect(AUTO_FOLD_MIN_SCORE).toBe(0.6);
    });
  });
  ```
  2) 실패 확인: `npx vitest run --maxWorkers=4 tests/notes/auto-approve.test.ts` → `Failed to load url .../src/notes/auto-approve.ts` (파일 없음).
  3) 최소 구현 — `src/notes/auto-approve.ts` 신규(② fold 갈래는 Step 4에서 끼운다):
  ```ts
  // 새 개념 자동 승인 3갈래(개념 층 §2.1 · 사용자 결정 K2) — 인입이 낸 isNew 개념을 사람 대기 없이
  // 즉시 처리한다. 구 구조는 "인박스 pending 카드 → 사람 승인(approveNoteLink)"이었고 그 대기열이
  // 개념 카탈로그의 병목이었다: 승인이 밀리면 개념이 안 생기고, 개념이 없으면 페이지도 그래프도
  // 비었다. 이제 전부 자동으로 들이고 **큐레이터가 뒤에서 병합·개명으로 정리**한다(§3).
  //
  // 승인 골격(approve-suggestion.ts approveNoteLink)을 재사용하지 않는 이유는 계보다: 그쪽은
  // **사람의 승인**을 적는 경로라(origin "promoted"·approvedAs 감사) 자동 생성분의
  // created_by/first_paper_id/created_reason(§2.2)을 담을 자리가 없고, 인박스 행을 pending에서
  // 끌어오는 로더(loadNoteRow)가 앞에 붙어 있어 "행을 만들면서 동시에 처리한다"는 이 경로와
  // 방향이 반대다. 대신 **링크 쓰기만은 기술자를 재사용한다**(conceptChannel.insertAutoLink) —
  // source/coalesce 규칙이 두 벌이 되면 드리프트한다(note-channels.ts 머리주석의 원칙).
  //
  // 인박스 행은 사라지지 않는다. status만 갈리고(rejected/approved/pending) reason·quotes·paperId가
  // 남아 **계보 원장**이 된다 — 개념 페이지의 "계보" 블록(T9 loadConceptLineage)이 이 행의 최초
  // approved 1건에서 근거 인용을 읽고, 재상정 가드(§5d)가 rejected 행을 거절 기억으로 읽는다.
  import { eq } from "drizzle-orm";
  import { classifyInbox, methods } from "@/db/schema";
  import type { Db } from "@/db/client";
  import { looksLikePaperName } from "@/journey/paper-name";
  import { labelFromSlug } from "./label-from-slug";
  import { findLinkableEntity, KIND_OF, NOTE_CHANNEL_BY_INBOX_KIND } from "./note-channels";
  import { topSimilarConcept, type ExistingConcept } from "./similar-concepts";

  /** 규칙 fold 문턱(Jaccard) — 정본은 여기 한 곳(스펙 §2.1). 0.6은 "토큰 다섯 중 셋 겹침"쯤이라
   *  표기 변형(retrieval-augmented-generation-rag)은 접고 일반어 한 토큰 공유(…-learning류)는
   *  안 접는다. 오접기의 비용은 큐레이터의 되돌리기 한 번이고, 안 접기의 비용은 파편 한 행이다. */
  export const AUTO_FOLD_MIN_SCORE = 0.6;

  /** 3갈래의 결과 + slug 점유 코너. skipped는 스켈레톤 계약에 없던 4번째 변종이다: slug를 비active
   *  (merged·pending) 개념이 점유하면 생성도 fold도 못 하는데, 죽은 포인터를 자동으로 되살리는 것보다
   *  원장 행을 pending으로 남겨 사람에게 넘기는 쪽이 덜 틀리다. */
  export type AutoApproveOutcome =
    | { kind: "rejected_paper_name" }
    | { kind: "folded"; methodId: string; score: number }
    | { kind: "created"; methodId: string }
    | { kind: "skipped"; why: "slug_taken" };

  export type AutoApproveInput = {
    paperId: string;
    /** looksLikePaperName의 대조 대상 — 제목이 없는 논문(null)에서는 ① 갈래가 서지 않는다(술어가 false). */
    paperTitle: string | null;
    slug: string;
    reason: string;
    quotes: string[];
    /** fold 대조 어휘(active 개념 스냅숏) — 호출부가 1회 싣고 같은 배치에서 재사용한다. */
    existing: ExistingConcept[];
  };

  // 개념 채널 기술자 — 링크 쓰기(insertAutoLink)·활성 조회(findLinkableEntity)를 빌려 쓴다.
  // 이 모듈이 note-channels를 import하므로 반대 방향 import는 두지 않는다(순환) — 인입 루프의
  // 분기는 기술자의 **불리언 필드**(autoApproveNew)가 맡는다.
  const conceptChannel = NOTE_CHANNEL_BY_INBOX_KIND[KIND_OF.concept];

  /** fold 대조 어휘 = 인입 dedup 게이트와 **같은 집합**(active methods, slug 순). 두 층이 다른
   *  어휘를 보면 "dedup이 놓친 것을 fold가 잡는다"는 3단 방어의 층위가 흐려진다. */
  export async function loadActiveConcepts(db: Db): Promise<ExistingConcept[]> {
    const rows = await db
      .select({ slug: methods.slug, name: methods.name, aliases: methods.aliases })
      .from(methods)
      .where(eq(methods.status, "active"))
      .orderBy(methods.slug);
    return rows.map((m) => ({ slug: m.slug, name: m.name, aliases: m.aliases ?? [] }));
  }

  /**
   * isNew 개념 제안 1건을 3갈래로 착지시킨다(원장 행 삽입·링크·개념 생성 포함).
   * 호출 전제(ingestSuggestions가 지킨다): 파서 상한·dedup 강등을 통과했고, 이 논문에 아직 안 붙은
   * slug이며, 재상정 가드(rejected/pending 기억)에 걸리지 않았다.
   */
  export async function autoApproveConcept(db: Db, input: AutoApproveInput): Promise<AutoApproveOutcome> {
    const { paperId, paperTitle, slug, reason, quotes } = input;
    // 원장 payload의 뼈대는 구 pending 카드와 **같은 형상**이다(ingest-note.ts 적립부) — 소비처
    // (backfill-link-quotes·거절 피드·계보 로더)가 status와 무관하게 같은 키를 읽는다.
    const base = { paperId, slug, reason, quotes, isNew: true };
    // []가 아니라 null로 착지 — []를 저장하면 coalesce(기존, 새 값)가 non-null로 보고 이후 재충전을 막는다.
    const linkQuotes = quotes.length > 0 ? quotes : null;

    // ① 논문 고유 이름은 개념이 아니다(§2.1·paper-name.ts 머리주석). 링크도 생성도 하지 않고
    //    거절 원장만 남긴다 — 이 행이 곧 다음 회차의 재상정 가드 기억이다.
    if (looksLikePaperName(slug, paperTitle)) {
      await db.insert(classifyInbox).values({
        kind: KIND_OF.concept, status: "rejected", payload: { ...base, rejectReason: "paper_name" },
      });
      return { kind: "rejected_paper_name" };
    }

    // ② (Step 4에서 끼운다 — 규칙 fold)

    // ③ 생성 + 링크 + 승인 원장. insertEntity(기술자)를 안 쓰는 이유는 어휘다: 그쪽은 사람 승인의
    //    origin "promoted"라 계보 컬럼을 담지 못한다(머리주석).
    const [created] = await db
      .insert(methods)
      .values({
        cwcId: null, name: labelFromSlug(slug), slug,
        origin: "auto", status: "active",
        createdBy: "auto", firstPaperId: paperId, createdReason: reason,
      })
      .onConflictDoNothing()
      .returning({ id: methods.id, slug: methods.slug, name: methods.name });
    // 충돌 재조회(멱등) — 같은 논문이 두 러너에서 겹쳐 인입되는 레이스면 active 행이 잡힌다.
    const entity = created ?? (await findLinkableEntity(db, conceptChannel, slug));
    if (!entity) {
      // slug를 비active 행(merged·pending)이 점유 — 자동으로 되살리면 dead pointer를 부활시키는
      // 셈이라 원장만 pending으로 남기고 사람에게 넘긴다(다음 회차는 재상정 가드가 막는다).
      await db.insert(classifyInbox).values({ kind: KIND_OF.concept, status: "pending", payload: base });
      return { kind: "skipped", why: "slug_taken" };
    }
    await conceptChannel.insertAutoLink(db, { paperId, entityId: entity.id, quotes: linkQuotes });
    await db.insert(classifyInbox).values({
      kind: KIND_OF.concept, status: "approved",
      payload: { ...base, approvedAs: { slug: entity.slug, name: entity.name } },
    });
    return { kind: "created", methodId: entity.id };
  }
  ```
  4) 통과 확인: `npx vitest run --maxWorkers=4 tests/notes/auto-approve.test.ts` → 6건 passed.
  5) 커밋:
  ```
  git add src/notes/auto-approve.ts tests/notes/auto-approve.test.ts
  git commit -F <스크래치패드>/t2-step3.txt
  ```
  ```
  feat(notes): 새 개념 자동 승인 — 논문 이름 거절·origin auto 생성(계보 컬럼·note_auto 링크)

  인박스 행은 status만 갈리는 계보 원장으로 남는다(reason·quotes·paperId 보존).

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

---

- [ ] **Step 4: ② 규칙 fold(≥ `AUTO_FOLD_MIN_SCORE`)와 그 폴백**

  1) 실패 테스트 — `tests/notes/auto-approve.test.ts`의 `describe("auto-approve", …)` 블록 안, ① 테스트 **다음**에 5건 추가(4건은 ②의 문턱 경계, 1건은 코디네이터 판정 R14 fold 멱등):
  ```ts
    it("② Jaccard 1위가 문턱 이상이면 새 개념을 만들지 않고 기존 개념에 링크한다(payload.foldedInto)", async () => {
      const p = await seedPaper("P");
      const [m] = await db.insert(methods)
        .values({ cwcId: "m1", name: "Retrieval Augmented Generation", slug: "retrieval-augmented-generation" })
        .returning();
      const existing = await loadActiveConcepts(db);
      const out = await autoApproveConcept(db, {
        paperId: p.id, paperTitle: "P", slug: "retrieval-augmented-generation-rag",
        reason: "같은 것의 표기 변형", quotes: ["RAG"], existing,
      });
      expect(out).toEqual({ kind: "folded", methodId: m.id, score: 0.75 }); // {r,a,g,rag} ∩ {r,a,g} = 3/4
      expect(await db.select().from(methods)).toHaveLength(1); // 파편이 생기지 않는다
      const [link] = await db.select().from(paperMethods);
      expect(link.methodId).toBe(m.id);
      expect(link.source).toBe("note_auto");
      expect(link.quotes).toEqual(["RAG"]);
      const [row] = await db.select().from(classifyInbox);
      expect(row.status).toBe("approved");
      expect(row.payload).toMatchObject({
        slug: "retrieval-augmented-generation-rag", // 원 제안 slug는 보존된다(계보)
        foldedInto: { slug: "retrieval-augmented-generation", name: "Retrieval Augmented Generation", score: 0.75 },
        approvedAs: { slug: "retrieval-augmented-generation", name: "Retrieval Augmented Generation" },
      });
    });

    it("② 문턱은 이상(≥) — 정확히 0.6이면 접는다", async () => {
      const p = await seedPaper("P");
      const [m] = await db.insert(methods)
        .values({ cwcId: "m1", name: "Sparse Mixture of Experts", slug: "sparse-mixture-of-experts" })
        .returning();
      const existing = await loadActiveConcepts(db);
      // {mixture,of,experts,routing} ∩ {sparse,mixture,of,experts} = 3, 합집합 5 → 정확히 0.6
      const out = await autoApproveConcept(db, {
        paperId: p.id, paperTitle: "P", slug: "mixture-of-experts-routing", reason: "r", quotes: ["q"], existing,
      });
      expect(out).toEqual({ kind: "folded", methodId: m.id, score: AUTO_FOLD_MIN_SCORE });
    });

    it("② 문턱 미만은 접지 않고 새 개념을 만든다(일반어 한 토큰 공유는 접기 근거가 못 된다)", async () => {
      const p = await seedPaper("P");
      await db.insert(methods).values({ cwcId: "m1", name: "Contrastive Learning", slug: "contrastive-learning" });
      const existing = await loadActiveConcepts(db);
      // {curriculum,learning} ∩ {contrastive,learning} = 1/3 — 오접기는 카탈로그에 영구히 남는다.
      const out = await autoApproveConcept(db, {
        paperId: p.id, paperTitle: "P", slug: "curriculum-learning", reason: "r", quotes: ["q"], existing,
      });
      expect(out.kind).toBe("created");
      expect((await db.select().from(methods)).map((m) => m.slug).sort())
        .toEqual(["contrastive-learning", "curriculum-learning"]);
    });

    it("② fold 대상이 그 사이 active가 아니게 됐으면 접지 않고 ③ 생성으로 내려간다", async () => {
      const p = await seedPaper("P");
      // existing은 호출자가 넘긴 **스냅숏**이다 — 그 사이 병합됐으면 dead pointer라 fold 대상이 못 된다.
      await db.insert(methods).values({
        name: "Retrieval Augmented Generation", slug: "retrieval-augmented-generation",
        origin: "promoted", status: "merged",
      });
      const stale = [{ slug: "retrieval-augmented-generation", name: "Retrieval Augmented Generation", aliases: [] as string[] }];
      const out = await autoApproveConcept(db, {
        paperId: p.id, paperTitle: "P", slug: "retrieval-augmented-generation-rag",
        reason: "r", quotes: ["q"], existing: stale,
      });
      expect(out.kind).toBe("created");
      const [row] = await db.select().from(classifyInbox);
      expect(row.status).toBe("approved");
      expect(row.payload).not.toHaveProperty("foldedInto");
    });

    // 코디네이터 판정 R14 — fold 멱등. 재상정 가드(seen, ingest-note.ts §5d)는 pending·rejected 원장만
    // 보고, fold는 **접힌 대상의 slug**로 링크가 가 linkedEntitySlugs도 원 제안 slug를 못 잡는다(생성·
    // 거절 갈래는 각각 링크 존재·rejected 기억이 재상정을 막는데 fold만 못 막는다). 그 결과
    // SUGGEST_PROMPT_VERSION 재실행마다 같은 논문·같은 제안 slug가 다시 fold되어 원장 행이 무한히
    // 쌓인다 — 이 테스트가 그 회귀를 막는다.
    it("같은 논문·같은 slug 재실행 시 원장 행이 늘지 않는다(R14 — fold 멱등)", async () => {
      const p = await seedPaper("P");
      const [m] = await db.insert(methods)
        .values({ cwcId: "m1", name: "Retrieval Augmented Generation", slug: "retrieval-augmented-generation" })
        .returning();
      const existing = await loadActiveConcepts(db);
      const input = {
        paperId: p.id, paperTitle: "P", slug: "retrieval-augmented-generation-rag",
        reason: "같은 것의 표기 변형", quotes: ["RAG"], existing,
      };
      // 1회차 — 평범한 fold(맨 위 첫 ② 테스트와 동형 입력).
      const first = await autoApproveConcept(db, input);
      expect(first).toEqual({ kind: "folded", methodId: m.id, score: 0.75 });
      expect(await db.select().from(classifyInbox)).toHaveLength(1);
      // 2회차 — 같은 논문·같은 제안 slug·같은 existing 스냅숏으로 재호출(재상정 시뮬레이션). 결과는
      // 재현되어야 하되 원장 행도 링크도 더 늘면 안 된다.
      const second = await autoApproveConcept(db, input);
      expect(second).toEqual({ kind: "folded", methodId: m.id, score: 0.75 });
      expect(await db.select().from(classifyInbox)).toHaveLength(1); // 원장 행이 늘지 않는다
      const links = await db.select().from(paperMethods).where(eq(paperMethods.paperId, p.id));
      expect(links).toHaveLength(1); // 링크도 중복되지 않는다
    });
  ```
  2) 실패 확인: `npx vitest run --maxWorkers=4 tests/notes/auto-approve.test.ts` → 4건 실패(`expected { kind: 'created', … } to deeply equal { kind: 'folded', … }` 외 — R14 테스트는 fold 자체가 아직 없어 1회차부터 `created`로 떨어져 실패한다).
  3) 최소 구현 — `src/notes/auto-approve.ts` 두 자리.
     ㉮ import 확장(R14 가드가 `and`·`sql`을 쓴다) — Step 3에서 연 import 줄
  ```ts
  import { eq } from "drizzle-orm";
  ```
     을 다음으로 바꾼다.
  ```ts
  import { and, eq, sql } from "drizzle-orm";
  ```
     ㉯ `// ② (Step 4에서 끼운다 — 규칙 fold)` 줄을 다음으로 교체(R14 fold 멱등 가드가 맨 앞에 온다 — "fold 갈래 앞에"):
  ```ts
    // 코디네이터 판정 R14 — fold 멱등. 재상정 가드(seen, ingest-note.ts)는 pending·rejected만 보고,
    // fold는 **접힌 대상의 slug**로 링크가 가 linkedEntitySlugs도 원 제안 slug를 못 잡는다 — 생성·거절
    // 갈래는 각각 링크·rejected 기억이 막는데 fold만 못 막아 SUGGEST_PROMPT_VERSION 재실행마다 같은
    // fold 원장 행이 새로 쌓인다. 여기서 "이 논문 + 이 제안 slug"의 approved 원장(foldedInto 있는 것)을
    // 먼저 찾아, 있으면 그 결과를 새 원장 행·새 링크 없이 재현한다.
    const [priorApproved] = await db
      .select({ payload: classifyInbox.payload })
      .from(classifyInbox)
      .where(and(
        eq(classifyInbox.kind, KIND_OF.concept),
        eq(classifyInbox.status, "approved"),
        sql`${classifyInbox.payload}->>'paperId' = ${paperId}`,
        sql`${classifyInbox.payload}->>'slug' = ${slug}`,
      ));
    const priorFold = (priorApproved?.payload as { foldedInto?: { slug: string; name: string; score: number } } | undefined)?.foldedInto;
    if (priorFold) {
      const target = await findLinkableEntity(db, conceptChannel, priorFold.slug);
      if (target) return { kind: "folded", methodId: target.id, score: priorFold.score };
      // 대상이 그 사이 사라졌으면(merged 등) 원장을 재현할 수 없다 — 아래 최신 판정으로 흘려보낸다.
    }

    // ② 규칙 fold — dedup 게이트(토큰집합 동일·prefix·alias)가 보수적이라 일부러 놓친 표기 변형을
    //    여기서 한 번 더 접는다. 구조는 E-1의 "사람에게 후보 제시"와 같은 채점(similar-concepts)이고,
    //    달라진 것은 **사람 대신 문턱이 판단한다**는 점뿐이다(K2 — 오접기는 큐레이터가 되돌린다).
    const top = topSimilarConcept(slug, input.existing);
    if (top && top.score >= AUTO_FOLD_MIN_SCORE) {
      // existing은 스냅숏이라 그 사이 병합·폐기됐을 수 있다 — active 재확인은 승인 경로와 같은 가드.
      const target = await findLinkableEntity(db, conceptChannel, top.slug);
      if (target) {
        await conceptChannel.insertAutoLink(db, { paperId, entityId: target.id, quotes: linkQuotes });
        await db.insert(classifyInbox).values({
          kind: KIND_OF.concept, status: "approved",
          payload: {
            ...base,
            foldedInto: { slug: target.slug, name: target.name, score: top.score },
            approvedAs: { slug: target.slug, name: target.name },
          },
        });
        return { kind: "folded", methodId: target.id, score: top.score };
      }
      // 대상이 사라졌으면 fold를 포기하고 ③으로 내려간다(원 제안 slug로 새로 만든다).
    }
  ```
  4) 통과 확인: `npx vitest run --maxWorkers=4 tests/notes/auto-approve.test.ts` → 11건 passed(Step 3의 6건 + Step 4의 5건).
  5) 커밋:
  ```
  git add src/notes/auto-approve.ts tests/notes/auto-approve.test.ts
  git commit -F <스크래치패드>/t2-step4.txt
  ```
  ```
  feat(notes): 자동 승인 ② 규칙 fold — Jaccard 1위 0.6 이상은 기존 개념으로 접는다

  대상이 active가 아니게 됐으면 접지 않고 생성으로 내려간다(dead pointer 금지). 재상정
  가드가 못 잡는 fold 갈래는 approved 원장 재대조로 멱등을 따로 세운다(코디네이터 판정 R14).

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

---

- [ ] **Step 5: 인입 루프 배선 — 기술자 필드 `autoApproveNew` + `ingestSuggestions`(커밋은 Step 6과 한 벌)**

  1) 실패 테스트 — `tests/notes/ingest-note.test.ts` **맨 끝**(마지막 `describe("ingestSuggestions 채널 차이 계약", …)` 블록 뒤)에 새 블록 추가:
  ```ts
  // ── 새 개념 자동 승인(개념 층 §2.1 · K2) — 인입 배선 ────────────────────────────────────────
  // 갈래 자체의 계약은 tests/notes/auto-approve.test.ts가 고정한다. 여기서 고정하는 것은 **배선**이다:
  // 어느 채널이 이 경로를 타는가(개념만) · 재상정 가드가 자동 승인보다 앞서는가 · 같은 배치에서
  // 방금 만든 개념이 뒤 제안의 fold 대상이 되는가.
  describe("ingestSuggestions 새 개념 자동 승인(개념 층 §2.1)", () => {
    const conceptRaw = (proposals: unknown[]) =>
      JSON.stringify({ areaSuggest: null, taskLinks: [], conceptLinks: proposals, benchmarkLinks: [] });

    it("3갈래: 논문 이름은 rejected·규칙 fold는 기존 개념 링크·나머지는 origin auto 생성", async () => {
      const [p] = await db.insert(papers)
        .values({ title: "Titans: Learning to Memorize at Test Time", status: "ready" }).returning();
      const [moe] = await db.insert(methods)
        .values({ cwcId: "m1", name: "Sparse Mixture of Experts", slug: "sparse-mixture-of-experts" }).returning();
      const res = await ingestSuggestions(db, p.id, conceptRaw([
        { slug: "titans", reason: "논문 이름", quotes: ["Titans"], isNew: true },
        { slug: "mixture-of-experts-routing", reason: "표기 변형", quotes: ["MoE routing"], isNew: true },
        { slug: "test-time-memorization", reason: "핵심 개념", quotes: ["memorize at test time"], isNew: true },
      ]));
      expect(res.deposited).toBe(3); // 세 갈래 모두 인박스 **원장** 행을 남긴다(계보 보존)
      const rows = await db.select().from(classifyInbox);
      const statusOf = (slug: string) => rows.find((r) => (r.payload as { slug: string }).slug === slug)!.status;
      expect(statusOf("titans")).toBe("rejected");
      expect(statusOf("mixture-of-experts-routing")).toBe("approved");
      expect(statusOf("test-time-memorization")).toBe("approved");
      // 논문 이름은 카탈로그에 안 들어가고, fold는 기존 개념에 붙고, 나머지만 새로 생긴다.
      expect((await db.select().from(methods).orderBy(methods.slug)).map((m) => m.slug))
        .toEqual(["sparse-mixture-of-experts", "test-time-memorization"]);
      const links = await db.select().from(paperMethods).where(eq(paperMethods.paperId, p.id));
      expect(links).toHaveLength(2);
      expect(links.some((l) => l.methodId === moe.id)).toBe(true);
      expect(links.every((l) => l.source === "note_auto")).toBe(true);
    });

    it("재상정 가드(§5d)가 자동 승인보다 앞선다 — 거절 기억이 있는 새 개념은 되살리지 않는다", async () => {
      const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
      await db.insert(classifyInbox)
        .values({ kind: "note_concept_link", status: "rejected", payload: { paperId: p.id, slug: "titans" } });
      const res = await ingestSuggestions(db, p.id, conceptRaw([
        { slug: "titans", reason: "재상정 시도", quotes: ["x"], isNew: true },
      ]));
      expect(res.deposited).toBe(0);
      expect(res.skippedRejected).toBe(1);
      expect(await db.select().from(methods)).toHaveLength(0);
      expect(await db.select().from(classifyInbox)).toHaveLength(1); // 원장은 그 거절 행 하나뿐
    });

    it("같은 배치의 뒤 제안은 방금 만든 개념으로 접힌다(어휘 즉시 편입)", async () => {
      const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
      const res = await ingestSuggestions(db, p.id, conceptRaw([
        { slug: "sparse-mixture-of-experts", reason: "먼저 생긴다", quotes: ["q1"], isNew: true },
        { slug: "mixture-of-experts-routing", reason: "뒤 제안", quotes: ["q2"], isNew: true },
      ]));
      expect(res.deposited).toBe(2);
      // 뒤 제안이 새 개념이 되면 같은 배치가 파편 2행을 만든다 — 어휘 편입이 그걸 막는다.
      expect((await db.select().from(methods)).map((m) => m.slug)).toEqual(["sparse-mixture-of-experts"]);
      const links = await db.select().from(paperMethods).where(eq(paperMethods.paperId, p.id));
      expect(links).toHaveLength(1); // 같은 개념에 두 번 — coalesce upsert라 행은 하나
      expect(links[0].quotes).toEqual(["q1"]); // 먼저 실린 인용은 안 덮는다(coalesce)
    });
  });
  ```
  2) 실패 확인: `npx vitest run --maxWorkers=4 tests/notes/ingest-note.test.ts` → 새 3건 실패(`expected 'pending' to be 'rejected'` 등). **기존 3건도 함께 실패해야 정상**이며, 그 갱신이 Step 6이다.
  3) 구현 ㉮ — `src/notes/note-channels.ts` 기술자 축에 차이를 표면화한다(숨은 if 금지).
     - `NoteChannel` 타입의 `dedup` 필드(105줄) **바로 아래**에 추가:
  ```ts
    /** 새 제안(isNew=true)을 사람 대기 없이 자동 승인하는 채널인가(개념 층 §2.1 · K2). true면 인입
     *  루프가 pending 카드 적립 대신 autoApproveConcept 3갈래(거절·fold·생성)를 태운다.
     *  **개념만 true**다 — 태스크는 CWC 고정 어휘라 발명이 애초에 드물고(게이트조차 없다), 벤치마크는
     *  검증기(verify)가 따로 판정하는 채널이다(스펙 §2.1 "벤치마크·태스크 채널은 무변").
     *  함수가 아니라 불리언인 이유는 순환 import다: auto-approve.ts가 이 파일의 findLinkableEntity·
     *  insertAutoLink를 빌려 쓰므로 반대 방향 import를 두면 고리가 생긴다. */
    autoApproveNew: boolean;
  ```
     - `taskChannel`의 `dedup: null,`(138줄) 다음 줄에 `autoApproveNew: false,` 추가.
     - `conceptChannel`의 `dedup: async (db, proposals) => { … },`가 닫히는 줄(205줄) 다음에 `autoApproveNew: true, // 개념 층 §2.1 — 이 채널만 3갈래 자동 승인` 추가.
     - `benchmarkChannel`의 `dedup` 블록이 닫히는 줄(255줄) 다음에 `autoApproveNew: false,` 추가.
     (세 `satisfies NoteChannel<…>`가 누락을 즉시 빨갛게 만든다 — 채널 +1도 이 필드를 강제로 선언한다.)
  4) 구현 ㉯ — `src/notes/ingest-note.ts`
     - 11줄 import에 두 줄 추가(파일 순서: 기존 import 뒤):
  ```ts
  import { NOTE_CHANNELS, NOTE_INBOX_KINDS, type NoteLinkInboxKind, linkTargetIdBySlug, linkedEntitySlugs } from "./note-channels";
  import { autoApproveConcept, loadActiveConcepts } from "./auto-approve";
  import { labelFromSlug } from "./label-from-slug";
  import type { ExistingConcept } from "./similar-concepts";
  ```
     - 63-71줄 `IngestSuggestionsResult` 도크의 첫 두 줄과 `skippedRejected` 줄을 다음으로 교체(나머지 줄 불변):
  ```
  /** Pass B 인입 결과. deposited=인박스 **원장** 적립 건수 — 사람 대기 카드(task·benchmark의 발명 제안)와
   *  개념 자동 승인 원장 행(개념 층 §2.1 — approved·rejected로 착지)의 합이다. 개념이 더는 pending으로
   *  쌓이지 않는 뒤에도 한 칸에 두는 이유: 러너 로그·job_runs.summary(ops/job-runs.ts)가 이 형상을 계약으로
   *  쓰고 있고, "이 논문이 인박스에 남긴 흔적 수"라는 뜻은 그대로이기 때문이다.
   *  autoApplied=기존 어휘(isNew=false) 즉시 링크 건수(§5f #1) — 자동 승인의 fold·생성분은 **여기 안 센다**
   *  (그쪽 결과는 원장 행 status로 읽는다).
   *  …
   *  skippedRejected=재상정 가드(§5d)에 걸려 자동 적용을 건너뛴 건수 — 사람이 거절했거나 이미 인박스에
   *  pending으로 대기 중인 (paperId, kind, slug)는 자동 적용도 우회하면 안 된다(거절 기억 우회 차단).
   *  **개념 자동 승인도 이 가드를 먼저 태우고, 걸리면 여기서 센다**(자동 승인이야말로 가장 조용한 우회다).
  ```
     - 81줄 `const out = parseSuggestOutput(raw);` **다음**에 추가:
  ```ts
    // 자동 승인 ①(논문 고유 이름 판정)의 재료 — 제목은 채널 루프 밖에서 1회만 읽는다. 없는 논문이면
    // undefined가 와도 무해하다(술어가 title null에서 false를 낸다 — paper-name.ts 한계 주석).
    const [paperRow] = await db.select({ title: papers.title }).from(papers).where(eq(papers.id, paperId));
  ```
     - 96줄 `let skippedRejected = 0;` 다음에 추가:
  ```ts
    let ledger = 0; // 자동 승인이 남긴 원장 행 수(deposited에 합산 — 위 도크)
    // fold 대조 어휘는 **필요할 때 1회만** 싣고 같은 배치에서 재사용한다(개념 isNew 제안이 없으면 쿼리 0회).
    let conceptVocab: ExistingConcept[] | null = null;
  ```
     - 123-128줄 루프 머리의 isNew 갈래
  ```ts
        const alreadyLinked = linked.has(p.slug);
        if (p.isNew === true) {
          if (!alreadyLinked) candidates.push({ kind: ch.inboxKind, p }); // 이미 연결된 slug는 재제안하지 않는다(A-2·§1)
          continue;
        }
  ```
       을 다음으로 교체:
  ```ts
        const alreadyLinked = linked.has(p.slug);
        if (p.isNew === true) {
          if (alreadyLinked) continue; // 이미 연결된 slug는 재제안하지 않는다(A-2·§1) — 자동 승인도 안 탄다
          if (!ch.autoApproveNew) { candidates.push({ kind: ch.inboxKind, p }); continue; }
          // 재상정 가드(§5d)를 **여기서** 먼저 태운다: 아래 적립 루프의 seen 검사는 pending 적립분만
          // 지키므로, 자동 승인이 그 앞을 지나가면 사람이 거절한 개념을 자동으로 되살리게 된다.
          if (seen.has(`${ch.inboxKind}:${p.slug}`)) { skippedRejected++; continue; }
          conceptVocab = conceptVocab ?? (await loadActiveConcepts(db));
          const vocab = conceptVocab;
          const outcome = await autoApproveConcept(db, {
            paperId, paperTitle: paperRow?.title ?? null,
            slug: p.slug, reason: p.reason, quotes: p.quotes, existing: vocab,
          });
          // 방금 만든 개념을 어휘에 즉시 편입 — 같은 배치의 뒤 제안이 그 개념으로 접힐 수 있어야
          // 한 논문이 스스로 파편 2행을 만드는 일이 없다(§2.1 fold 대상은 "지금의 카탈로그"다).
          if (outcome.kind === "created") vocab.push({ slug: p.slug, name: labelFromSlug(p.slug), aliases: [] });
          seen.add(`${ch.inboxKind}:${p.slug}`); // 같은 출력 안의 중복 재처리 차단(적립 루프와 같은 규칙)
          ledger++;
          continue;
        }
  ```
     - 150줄 반환을 `return { deposited: n + ledger, autoApplied, skippedUnknown, skippedRejected, droppedOverCap: out.droppedOverCap };`로 교체.
  5) 확인: `npx vitest run --maxWorkers=4 tests/notes/ingest-note.test.ts` → **새 3건 passed**, 기존 3건은 아직 실패(Step 6에서 갱신):
     - `ingestSuggestions: 상한 초과 드롭 수(droppedOverCap)를 결과로 전달한다`
     - `ingestSuggestions: 세 채널 혼합 출력에서 autoApplied·deposited가 채널 합산으로 집계된다`
     - `ingestSuggestions 공통 채널 루프 — concept > 기존 어휘 언급(isNew=false)은 자동 링크(note_auto·quotes 동승), 발명(isNew=true)은 인박스 카드`
  6) **커밋하지 않는다** — 배선과 그 계약 갱신은 한 사건이라 Step 6에서 한 커밋으로 묶는다.

---

- [ ] **Step 6: "새 개념은 pending" 가정을 쓰는 기존 테스트 3곳 갱신 → 커밋**

  1) `tests/notes/ingest-note.test.ts` **상한 드롭 테스트**(127-144줄, 앵커 `it("ingestSuggestions: 상한 초과 드롭 수(droppedOverCap)를 결과로 전달한다"`)의 꼬리 4줄
  ```ts
      const res = await ingestSuggestions(db, p.id, raw);
      expect(res.droppedOverCap).toBe(1);
      expect(res.deposited).toBe(3); // 상한 안쪽 3건만 인박스에 닿는다
      const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
      expect(pend.map((r) => (r.payload as { slug: string }).slug)).toEqual(["new-c1", "new-c2", "new-c3"]);
  ```
     을 다음으로 교체:
  ```ts
      const res = await ingestSuggestions(db, p.id, raw);
      expect(res.droppedOverCap).toBe(1);
      expect(res.deposited).toBe(3); // 상한 안쪽 3건만 인박스 원장에 닿는다(상한은 여전히 파서 층 SUGGEST_NEW_CAP)
      // 개념 층 §2.1(K2) — 새 개념은 더 이상 pending으로 대기하지 않는다. 원장 행은 approved로 남고
      // 개념은 즉시 생긴다(new-c1/new-c2/new-c3는 `new` 토큰 1개를 공유하지만 Jaccard 1/3 < 0.6이라
      // 접히지 않는다 — fold 없이 전부 생성).
      const rows = await db.select().from(classifyInbox);
      expect(rows).toHaveLength(3);
      expect(rows.every((r) => r.status === "approved")).toBe(true);
      expect(rows.map((r) => (r.payload as { slug: string }).slug).sort()).toEqual(["new-c1", "new-c2", "new-c3"]);
      const made = await db.select().from(methods).orderBy(methods.slug);
      expect(made.map((m) => m.slug)).toEqual(["new-c1", "new-c2", "new-c3"]);
      expect(made.every((m) => m.origin === "auto" && m.createdBy === "auto" && m.firstPaperId === p.id)).toBe(true);
  ```
  2) **혼합 카운터 테스트**(148-168줄, 앵커 `it("ingestSuggestions: 세 채널 혼합 출력에서 autoApplied·deposited가 채널 합산으로 집계된다"`)의 꼬리 5줄
  ```ts
      const res = await ingestSuggestions(db, paper.id, raw);
      expect(res.autoApplied).toBe(3); // 세 채널 즉시 링크 합산
      expect(res.deposited).toBe(1); // 발명만 인박스
      const inbox = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
      expect(inbox).toHaveLength(1);
      expect((inbox[0].payload as { slug: string }).slug).toBe("brand-new-concept");
  ```
     을 다음으로 교체:
  ```ts
      const res = await ingestSuggestions(db, paper.id, raw);
      expect(res.autoApplied).toBe(3); // 세 채널 즉시 링크 합산(자동 승인 생성분은 이 카운터가 아니다)
      expect(res.deposited).toBe(1); // 발명 1건 — 개념 층 §2.1 뒤로는 pending 카드가 아니라 자동 승인 원장 행
      const inbox = await db.select().from(classifyInbox);
      expect(inbox).toHaveLength(1);
      expect(inbox[0].status).toBe("approved");
      expect((inbox[0].payload as { slug: string }).slug).toBe("brand-new-concept");
      const [made] = await db.select().from(methods).where(eq(methods.slug, "brand-new-concept"));
      expect(made.origin).toBe("auto"); // 즉시 생성 — 사람 승인(promoted)이 아니다
  ```
  3) **픽스처 타입 `IngestFx`**(261-273줄, 앵커 `type IngestFx = {`)에 필드 추가 — `readLink` 필드 **뒤**에:
  ```ts
    /** 발명(isNew=true) 제안의 착지 — 개념만 자동 승인(개념 층 §2.1·K2)이라 인박스 행이 pending 카드가
     *  아니라 approved 원장으로 남고 개념이 즉시 생긴다. 나머지 두 채널은 여전히 사람 대기 카드다
     *  (기술자 필드 autoApproveNew의 테스트판 — 값이 뒤집히면 여기가 빨개진다). */
    newProposalLands: "pending_card" | "auto_approved";
  ```
     그리고 `INGEST_FIXTURES`(275-311줄, 앵커 `const INGEST_FIXTURES: IngestFx[] = [`) 세 리터럴의 `key`/`kind` 줄 다음에 각각 한 줄씩:
     - task: `newProposalLands: "pending_card",`
     - concept: `newProposalLands: "auto_approved",`
     - benchmark: `newProposalLands: "pending_card",`
  4) **공통 루프 첫 계약**(313-331줄, 앵커 `describe.each(INGEST_FIXTURES)("ingestSuggestions 공통 채널 루프 — $key"`)의 꼬리 5줄
  ```ts
      const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
      expect(pend).toHaveLength(1);
      expect(pend[0].kind).toBe(fx.kind);
      expect((pend[0].payload as { slug: string; isNew: boolean }).slug).toBe("brand-new-entry");
      expect((pend[0].payload as { slug: string; isNew: boolean }).isNew).toBe(true);
  ```
     을 다음으로 교체(테스트 이름도 `"기존 어휘 언급(isNew=false)은 자동 링크(note_auto·quotes 동승), 발명(isNew=true)은 인박스 원장 1행"`으로 바꾼다):
  ```ts
      const rows = await db.select().from(classifyInbox);
      expect(rows).toHaveLength(1);
      expect(rows[0].kind).toBe(fx.kind);
      expect((rows[0].payload as { slug: string; isNew: boolean }).slug).toBe("brand-new-entry");
      expect((rows[0].payload as { slug: string; isNew: boolean }).isNew).toBe(true);
      // 채널 차이(개념 층 §2.1): 개념만 자동 승인 — 원장은 approved, 개념 행이 그 자리에서 생긴다.
      // {brand,new,entry} ∩ {existing,entry} = 1/4 < 0.6이라 fold가 아니라 생성이다.
      expect(rows[0].status).toBe(fx.newProposalLands === "auto_approved" ? "approved" : "pending");
      if (fx.newProposalLands === "auto_approved") {
        const [made] = await db.select().from(methods).where(eq(methods.slug, "brand-new-entry"));
        expect(made.origin).toBe("auto");
      }
  ```
  5) 통과 확인: `npx vitest run --maxWorkers=4 tests/notes/ingest-note.test.ts` → 전건 passed(`Tests  N passed`, failed 0).
  6) 커밋(Step 5 변경분 포함):
  ```
  git add src/notes/ingest-note.ts src/notes/note-channels.ts tests/notes/ingest-note.test.ts
  git commit -F <스크래치패드>/t2-step6.txt
  ```
  ```
  feat(notes): 인입이 새 개념을 즉시 자동 승인한다 — 채널 기술자 autoApproveNew + 원장 적립

  개념 채널만 3갈래(거절·fold·생성)를 타고, 재상정 가드가 그보다 앞선다. 인박스 행은
  pending 카드에서 계보 원장으로 뜻이 바뀐다(deposited = 원장 적립 수).

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

---

- [ ] **Step 7: 승인 골격 교차참조 — `approveNoteLink`가 개념 isNew를 더는 못 본다는 사실을 문서화**

  1) `src/notes/approve-suggestion.ts` 머리주석(1-8줄)의 첫 문단 끝, `// (실존 검증 → 삽입 → inbox approved).` 줄 다음에 추가:
  ```ts
  //
  // ⚠ 개념 층 §2.1(2026-09-20) 뒤로 **개념 채널의 isNew 카드는 더 이상 생산되지 않는다** — 인입이
  // 그 자리에서 자동 승인한다(src/notes/auto-approve.ts). 이 골격의 isNew 생성 갈래(origin
  // "promoted"·dedup 재통과)는 벤치마크 채널과 **과거에 적립된 개념 카드**를 위해 남는다. 자동
  // 생성분의 계보 컬럼(created_by·first_paper_id·created_reason)은 여기서 채우지 않는다: 이 경로는
  // "사람이 승인했다"는 사실을 적는 자리라 자동 생성의 출처를 적으면 두 사실이 한 행에서 섞인다.
  ```
  2) 회귀 확인(수정 없이 녹색이어야 한다 — 이 파일들은 인박스 행을 직접 시드해 인입 변화와 무관):
  ```
  npx vitest run --maxWorkers=4 tests/notes/approve-suggestion.test.ts tests/api/classify-batch.test.ts tests/journey/card-data.test.ts tests/journey/stage.test.ts
  ```
     → 전건 passed(실패가 나면 그 단언이 "새 개념은 pending" 가정을 쓰는 곳이니 Step 6의 규칙대로 갱신한다).
  3) 커밋:
  ```
  git add src/notes/approve-suggestion.ts
  git commit -F <스크래치패드>/t2-step7.txt
  ```
  ```
  docs(notes): 승인 골격에 자동 승인 교차참조 — 개념 isNew 카드는 더 이상 생산되지 않는다

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

---

- [ ] **Step 8: 관련 스위트 + 타입 전량 검증**

  1) 실행:
  ```
  npx vitest run --maxWorkers=4 tests/notes/auto-approve.test.ts tests/notes/ingest-note.test.ts tests/notes/merge-method.test.ts tests/notes/similar-concepts.test.ts tests/notes/approve-suggestion.test.ts tests/notes/concept-dedup.test.ts tests/notes/drain-notes.test.ts tests/api/classify-batch.test.ts tests/journey/card-data.test.ts tests/journey/stage.test.ts tests/home/journey-card-render.test.tsx
  ```
     → `Test Files  N passed`, `Tests  M passed`, failed 0.
  2) `npx tsc --noEmit` → 출력 없음(0 errors). 빨간 자리가 나오면 대개 둘 중 하나다: 기술자 3벌 중 하나에 `autoApproveNew`를 안 넣었거나(`satisfies NoteChannel<…>` 빨강), `conceptVocab` 널 narrowing(`vocab` 지역 상수를 빠뜨림).
  3) 잔여 수정이 있었으면 그것만 커밋:
  ```
  git add <수정 파일들>
  git commit -F <스크래치패드>/t2-step8.txt
  ```
  ```
  fix(notes): 자동 승인 사이클 타입·스위트 정리

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

---

### Task 3: 여정 정리(suggest) 단계 폐지 + 개념 unlink API

> 근거: 스펙 §0 K6("정리(suggest) 단계 폐지 — 여정 = 복구 → 메타 확인") · §5 여정 문단 · skeleton Interfaces T3.
> 새 개념은 인입에서 전부 자동 승인되므로(§2.1 — Task 2) 사람에게 보여 줄 "제안 카드"가 더는 생기지 않는다.
> 카드가 없으면 그 카드를 세던 단계·화면·API도 없다. 다만 **묻지 않고 붙은 링크를 되돌리는 손잡이**는
> 남아야 하므로, 구 `/api/classify/batch`의 해제(unlink) 갈래만 전용 모듈·전용 라우트로 살아남는다.

**Files:**

*Modify*
- `src/journey/stage.ts:19-46`(`JourneyStage`·`JourneyStageInput`·`JOURNEY_ACTIVE_STAGES`·`getJourneyStage`), `:56-68`(실측 2026-09-20 — `isAwaitingNotes`, 파일 총 68행), 머리주석 `:1-16`(앵커 `/**` ~ ` */`)
- `src/journey/queue.ts:11-13`(import), `:16-27`(타입·`STAGE_RANK`), `:29-80`(`loadJourneyQueue` 본문)
- `src/journey/card-data.ts:12-23`(import), `:25-44`(실측 2026-09-20 — `SuggestItem`(25-35) · `JourneyCardData`(37-41) · `GROUP_ORDER`(43-44)), `:46`(실측 — `SuggestPayload`), `:60-75`(pending 조회·단계 계산), `:112-173`(실측 — 앵커 `if (stage === "suggest") {` ~ `}` 직전, `return { stage: "done"` 는 175행 — suggest 분기)
- `src/app/api/papers/[id]/status/logic.ts:11-14`(import), `:37-56`(pending 집계·단계 계산)
- `src/db/schema.ts:922-927`(실측 2026-09-20 — 앵커 `/** suggest 단계가 세는 classify_inbox kind 3종` 시작, 주석 4행 + `JOURNEY_SUGGEST_KINDS`·`JourneySuggestKind` 삭제)
- `src/insights/paper-next-action.ts:25-40`(`PaperNextActionInput`), `:42-58`(머리주석·`getJourneyStage` 호출), `:101-110`(suggest 분기 삭제)
- `src/app/home/upload-dock-phase.ts:12`(주석), `:24-25`(`dockPhaseFor` 첫 분기)
- `src/app/journey/journey-card.tsx:3-7`(머리주석), `:19`(import), `:35-38`(단계 라우팅)
- `src/app/journey/card-style.tsx:60-63`(`STAGE_LABEL`)
- `src/app/inbox/journey-queue-client.tsx:157-167`("노트 대기" 절 문구)
- `src/app/home/triage-chip.tsx:3-18`(머리주석), `src/app/home/triage-block.tsx:3-7`(머리주석)
- `src/app/papers/[id]/page.tsx:21`(import), `:79-84`(`suggestionCount`), `:213-226`(`nextActionBase`), `:250-256`(`PaperTabs` props), `:470`(`suggestions` prop)
- `src/app/papers/[id]/paper-tabs.tsx:9`(`TabKey`), `:70-107`(실측 2026-09-20 — 앵커 `export default function PaperTabs({` — props 목록+타입), `:132-139`(실측 — 앵커 `const tabs: { key: TabKey; label: string }[] = [` — 탭 배열), `:196`(패널 분기)
- `src/app/papers/[id]/primary-task-control.tsx:10-14`(머리주석), `:90-96`(빼기 fetch)

*Create*
- `src/app/api/concepts/[id]/unlink/route.ts`
- `src/app/api/tasks/[id]/unlink/route.ts`

*Rename(git mv) + 축소*
- `src/notes/suggestion-batch.ts` → `src/notes/unlink-auto-link.ts`
- `tests/api/classify-batch.test.ts` → `tests/notes/unlink-auto-link.test.ts`

*Delete(git rm)*
- `src/app/journey/suggest-card.tsx`
- `src/app/journey/suggest-body.ts`
- `src/app/api/classify/batch/route.ts`(디렉터리째 — `git rm -r src/app/api/classify/batch`)
- `src/app/papers/[id]/paper-suggestions-tab.tsx`
- `src/notes/attach-similar-concepts.ts`(소비처 0 — grep 결과 `card-data.ts` 단 하나였고 그 분기가 사라진다)
- `tests/home/paper-suggestions-tab-render.test.tsx`

*Test(갱신)*
- `tests/journey/stage.test.ts` · `tests/journey/queue.test.ts` · `tests/journey/card-data.test.ts`
- `tests/api/paper-status.test.ts` · `tests/db/journey-schema.test.ts`
- `tests/insights/paper-next-action.test.ts` · `tests/home/upload-dock-phase.test.ts`
- `tests/home/journey-card-render.test.tsx` · `tests/inbox/journey-queue-render.test.tsx`
- `tests/notes/primary-successor.test.ts` · `tests/notes/stage-names.test.ts`

**Interfaces:**
- *Consumes(Task 1·2):* 없음 — 이 태스크는 스키마·인입과 **독립**이다(삭제만 하고 새 컬럼을 읽지 않는다).
  Task 2가 `classify_inbox`에 계보 원장 행을 계속 적립하지만, 이 태스크 뒤로 그 행을 **단계 재료로 읽는 코드는 0**이다.
- *Produces(뒤 태스크가 쓰는 정확한 이름):*
  - `JourneyStage = "repair" | "confirm_meta" | "done"` (`src/journey/stage.ts`)
  - `JOURNEY_ACTIVE_STAGES = ["repair", "confirm_meta"] as const`
  - `POST /api/concepts/[id]/unlink { paperId }` → 200 `{ ok: true }` — **Task 9의 개념 페이지 [자동 링크 빼기] 버튼이 부른다**
  - `POST /api/tasks/[id]/unlink { paperId }` → 200 `{ ok: true }`(논문 페이지 태스크 칩 [빼기]의 새 주소)
  - `src/notes/unlink-auto-link.ts` — `export type UnlinkAutoLinkResult = { ok: true; unlinked: boolean } | { ok: false; status: 400 | 404; error: string }` · `export async function unlinkAutoLink(db: Db, input: { paperId: string; kind: NoteChannelKey; entityId: string }): Promise<UnlinkAutoLinkResult>`
  - `src/db/schema.ts`에서 `JOURNEY_SUGGEST_KINDS`·`JourneySuggestKind` **삭제**(아래 Step 7의 전수 grep 근거)

**커밋 규율(Global Constraints 재확인)**
- 매 스텝 끝에 `git add <경로 열거>` + `git commit -F <메시지 파일>`. 메시지 파일은 **리포 밖**(세션 스크래치패드)에 BOM 없이 쓴다.
- 메시지 마지막 줄은 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`.
- `.claude/`·`storage/`·`output/`·`.superpowers/`는 절대 `git add` 하지 않는다.
- 삭제·이동은 반드시 `git rm` / `git mv`(파일 시스템 삭제 후 add 금지 — 이력이 끊긴다).

---

- [ ] **Step 1: 여정 단계 표에서 `suggest`를 뺀다(순수 함수 한 원천)**

  ① 먼저 `tests/journey/stage.test.ts`를 갱신한다.

  `base`(12~18행)에서 `pendingSuggestionCount: 0,` 줄을 지운다:
  ```ts
  /** 기본은 "도착이 끝난 논문" = done. 각 it이 한 칸씩만 흔든다. */
  const base: JourneyStageInput = {
    status: "ready",
    pdfPath: "/papers/p.pdf",
    metaSource: "arxiv_id",
    metaConfirmedAt: null,
  };
  ```

  describe 제목(20행)을 `"getJourneyStage — 순서 고정(repair → confirm_meta → done)"`으로 바꾼다.

  "repair는 나머지 둘을 전부 이긴다"(27~32행)를 아래로 치환:
  ```ts
    it("repair는 메타 확인을 이긴다", () => {
      expect(getJourneyStage({ ...base, status: "needs_review", metaSource: "title_match" })).toBe("repair");
    });
  ```

  "confirm_meta는 suggest를 이긴다"(58~62행) · "미처리 제안이 남으면 suggest, 0이면 done"(74~77행) ·
  "수집 중 논문도 제안이 남아 있으면 suggest다"(79~83행) 세 `it`을 **통째로 삭제**한다.

  "ready ∧ 제안 0이면 곧장 done"(64~72행)의 주석·제목을 K6로 고쳐 쓴다:
  ```ts
    /**
     * 2026-09-20 사용자 결정 둘이 여기서 만난다 — 주 태스크는 사람에게 묻지 않고(분류 단계 폐지),
     * 새 개념은 인입에서 전부 자동 승인된다(개념 층 §0 K6 — 정리 단계 폐지). 그래서 "ready인데
     * 아직 사람이 손댈 것이 있는 논문"이라는 단계가 **둘 다 없다**: 도착만 확인되면 곧장 done이고,
     * 연결 제안은 카드를 세우지 않고 인박스 행(계보 원장)으로만 남는다.
     */
    it("ready면 곧장 done — 분류·정리 단계는 없다", () => {
      expect(getJourneyStage(base)).toBe("done");
      expect(getJourneyStage({ ...base, status: "processing" })).toBe("done");
    });
  ```

  `JOURNEY_ACTIVE_STAGES` describe(86~90행)를 치환:
  ```ts
  describe("JOURNEY_ACTIVE_STAGES", () => {
    it("done만 빠진 2단계·순서 고정(큐 정렬·뱃지 집계가 이 순서를 쓴다 — 여정 §6.1)", () => {
      expect([...JOURNEY_ACTIVE_STAGES]).toEqual(["repair", "confirm_meta"]);
    });
  });
  ```

  ② 실패 확인:
  ```
  npx vitest run --maxWorkers=4 tests/journey/stage.test.ts
  ```
  기대: `JOURNEY_ACTIVE_STAGES` it이 빨강 —
  `AssertionError: expected [ 'repair', 'confirm_meta', 'suggest' ] to deeply equal [ 'repair', 'confirm_meta' ]`.

  ③ `src/journey/stage.ts`를 고친다. 머리주석 실측 6~7행("repair·confirm_meta·suggest를 얻는다")과
  실측 9~11행(2026-09-20 결정 문단 — 분류 단계 도크) 뒤에 K6 한 문단을 잇고, 19~46행을 아래로 치환:
  ```ts
  export type JourneyStage = "repair" | "confirm_meta" | "done";

  export type JourneyStageInput = {
    status: "processing" | "needs_review" | "ready" | "failed";
    pdfPath: string | null;
    metaSource: MetaSource | null;
    metaConfirmedAt: Date | null;
  };

  /** 큐에 서는 단계(= done 제외). 목록 정렬 순서이자 뱃지 집계 대상이다(여정 §6.1). */
  export const JOURNEY_ACTIVE_STAGES = ["repair", "confirm_meta"] as const;

  /** 여정 §3.1 표 — 위에서부터 **첫 번째 참인 단계**가 현재 단계다(순서가 곧 우선순위). */
  export function getJourneyStage(i: JourneyStageInput): JourneyStage {
    // 1 복구 — 읽을 PDF도 붙일 서지도 없는 상태. status가 실패·검토대기면 pdf 유무와 무관하다.
    if (i.status === "failed" || i.status === "needs_review" || i.pdfPath == null) return "repair";
    // 2 도착 확인 — 제목 검색으로 붙은 메타만 사람에게 묻는다(arXiv ID 직접·힌트 경로는 무음 — D3).
    if (i.metaSource === "title_match" && i.metaConfirmedAt == null) return "confirm_meta";
    // 3 완료 — 큐에서 저절로 사라진다(D2 자동 판정).
    return "done";
  }
  ```
  머리주석 8행 뒤에 넣을 문단(왜 줄었는지를 파일이 스스로 말하게 한다):
  ```ts
   * 2026-09-20 개념 층 §0 K6 — **정리(suggest) 단계도 없다**: 새 개념은 인입에서 전부 자동 승인되고
   * (논문 이름이면 거절·규칙 dedup이 잡으면 접기·나머지는 생성 — §2.1), 벤치마크는 검증기가,
   * 태스크 링크는 자동 링크가 이미 처리한다. 사람이 결정을 기다리는 카드가 없으므로 그 카드를 세던
   * 단계도 사라진다. classify_inbox pending은 이제 **계보 원장**일 뿐이라 단계 재료가 아니다 —
   * 그래서 이 함수의 입력에서 pendingSuggestionCount가 빠졌다(읽는 곳이 한 군데도 없다).
  ```

  ④ 통과 확인: `npx vitest run --maxWorkers=4 tests/journey/stage.test.ts`
  (이 시점에 `queue.ts`·`card-data.ts`·`status/logic.ts`는 아직 `pendingSuggestionCount`를 넘기고 있어
  `tsc`가 빨갛다 — Step 2~4에서 차례로 닫는다. 그래서 이 스텝의 검증은 해당 테스트 파일 하나다.)

  ⑤ 커밋:
  ```
  git add src/journey/stage.ts tests/journey/stage.test.ts
  git commit -F <메시지 파일>
  ```
  메시지: `refactor(journey): 여정 단계에서 정리(suggest) 제거 — 자동 승인 뒤 사람이 기다리는 카드가 없다(K6)`

---

- [ ] **Step 2: 여정 큐가 인박스를 세지 않게 한다 + `isAwaitingNotes`를 "노트 없음"만으로 축소**

  ① `tests/journey/queue.test.ts`를 먼저 고친다.

  13행의 `import { SUGGEST_PROMPT_VERSION } from "@/notes/prompts";`와 그 위 11~12행 주석을 삭제한다.

  첫 `it`(18~53행)의 본문에서 두 `classifyInbox` insert(24~26행·30~32행)를 지우고 기대값을 바꾼다
  (제안이 있던 두 편은 이제 done이라 큐에 서지 않는다 — 본문·노트가 없으므로 "노트 대기"에도 안 든다):
  ```ts
    it("단계 순 → 도착 순으로 줄을 세우고 done 논문은 빠진다", async () => {
      const db = await createTestDb();
      // 연결 제안 pending이 남아 있어도 단계는 done이다(개념 층 K6 — 인박스 행은 계보 원장일 뿐).
      const [ledger] = await db.insert(papers).values({
        title: "ledger", status: "ready", pdfPath: "/a.pdf", metaSource: "arxiv_id",
        createdAt: T("2026-09-01T00:00:00Z"),
      }).returning();
      await db.insert(classifyInbox).values({
        kind: "note_concept_link", status: "pending",
        payload: { paperId: ledger.id, slug: "x", reason: "", quotes: [], isNew: true },
      });
      const [meta] = await db.insert(papers).values({
        title: "meta", status: "ready", pdfPath: "/d.pdf", metaSource: "title_match", createdAt: T("2026-09-04T00:00:00Z"),
      }).returning();
      const [rep] = await db.insert(papers).values({
        title: "repair", status: "needs_review", createdAt: T("2026-09-05T00:00:00Z"),
      }).returning();
      await db.insert(papers).values({
        title: "done", status: "ready", pdfPath: "/e.pdf", metaSource: "arxiv_id",
        createdAt: T("2026-08-01T00:00:00Z"),
      });

      const q = await loadJourneyQueue(db);
      expect(q.items.map((i) => [i.paperId, i.stage])).toEqual([
        [rep.id, "repair"],
        [meta.id, "confirm_meta"],
      ]);
      expect(q.remaining).toBe(2);
      expect(q.items[0].title).toBe("repair");
    });
  ```

  "노트 대기" 첫 `it`(57~76행)을 치환한다(프롬프트 버전 낡음은 더 이상 대기가 아니다):
  ```ts
    it("done이면서 노트가 없을 때만 awaitingNotes다(남은 수에는 안 센다)", async () => {
      const db = await createTestDb();
      const mk = async (title: string) =>
        (await db.insert(papers).values({
          title, status: "ready", pdfPath: `/${title}.pdf`, metaSource: "arxiv_id", fullText: "본문",
        }).returning())[0];
      const noNote = await mk("no-note");
      const stale = await mk("stale");
      const fresh = await mk("fresh");
      const base = { sections: {}, signals: {}, contextSnapshot: {}, model: "m", promptVersion: "p" };
      await db.insert(paperNotes).values({ paperId: stale.id, ...base, sourceHash: "h1", suggestVersion: "ancient" });
      await db.insert(paperNotes).values({ paperId: fresh.id, ...base, sourceHash: "h2", suggestVersion: "h1-6" });

      const q = await loadJourneyQueue(db);
      expect(q.items).toEqual([]);
      expect(q.remaining).toBe(0);
      // 개념 층 K6: 재실행분(낡은 suggest 버전)은 **사람에게 카드로 오지 않는다** — 전부 자동 승인이다.
      // 그래서 "노트 대기"는 노트가 아예 없는 논문만 말한다(stale은 기다릴 것이 없다).
      expect(q.awaitingNotes.map((a) => a.paperId)).toEqual([noNote.id]);
    });
  ```

  ② 실패 확인:
  ```
  npx vitest run --maxWorkers=4 tests/journey/queue.test.ts
  ```
  기대: 첫 it이 `expected [ …4건… ] to deeply equal [ …2건… ]`, 노트 대기 it이 `awaitingNotes`에 `stale.id`가 섞여 빨강.

  ③ `src/journey/stage.ts`의 `isAwaitingNotes`(51~70행)를 치환한다:
  ```ts
  /**
   * 표시 전용 보조 상태(여정 §3.1 말미) — "사람 할 일은 끝났는데 아직 노트가 없다". 큐 아래 회색 절
   * "노트 대기"에만 뜨고 **남은 N에는 안 센다**(사람이 손댈 것이 없는 대기라서).
   *
   * ⚠ **러너의 대상 술어와 같아야 한다**(select-targets.ts candidates()):
   * `status='ready' ∧ full_text 있음 ∧ map_status ≠ 'shelved'`. getJourneyStage가 done을 주는 것만으론
   * 부족하다 — 아직 수집 중(processing)인 논문도 done으로 흐르기 때문이다. 09-20 실측: 그래서
   * 처리 중 97편이 "노트 대기" 절에 통째로 나열됐다.
   *
   * 2026-09-20 개념 층 §5 — 판정 재료에서 **suggest 프롬프트 버전이 빠졌다**. 버전이 낡아 재실행되는
   * 논문은 예전엔 "제안 카드가 곧 온다"는 뜻이라 대기였지만, 이제 그 결과는 전부 자동 승인이라
   * 사람이 기다릴 것이 없다. 남은 뜻은 하나 — **노트 자체가 아직 없다**.
   */
  export function isAwaitingNotes(i: {
    stage: JourneyStage;
    status: JourneyStageInput["status"];
    hasFullText: boolean;
    mapStatus: string;
    hasNote: boolean;
  }): boolean {
    if (i.stage !== "done") return false;
    if (i.status !== "ready" || !i.hasFullText || i.mapStatus === "shelved") return false;
    return !i.hasNote;
  }
  ```

  ④ `tests/journey/stage.test.ts`의 `isAwaitingNotes` describe(92~125행)를 치환:
  ```ts
  describe("isAwaitingNotes — 표시 전용 보조 상태(여정 §3.1 말미)", () => {
    // 러너가 실제로 집을 수 있는 논문의 기본형(ready·본문 있음·지도에서 뺀 것 아님 — M-1).
    const done = { stage: "done" as const, status: "ready" as const, hasFullText: true, mapStatus: "active" };

    it("done ∧ 노트 없음일 때만 참(프롬프트 버전은 더 이상 보지 않는다 — 개념 층 §5)", () => {
      expect(isAwaitingNotes({ ...done, hasNote: false })).toBe(true);
      expect(isAwaitingNotes({ ...done, hasNote: true })).toBe(false);
    });

    it("아직 큐에 선 논문은 '노트 대기'가 아니다(남은 N에 이미 세어진다)", () => {
      for (const stage of JOURNEY_ACTIVE_STAGES) {
        expect(isAwaitingNotes({ ...done, stage, hasNote: false })).toBe(false);
      }
    });

    it("러너가 집지 못할 논문은 '노트 대기'가 아니다(processing·본문 없음·shelved)", () => {
      const base = { ...done, hasNote: false };
      expect(isAwaitingNotes({ ...base, status: "processing" })).toBe(false);
      expect(isAwaitingNotes({ ...base, status: "needs_review" })).toBe(false);
      expect(isAwaitingNotes({ ...base, hasFullText: false })).toBe(false);
      expect(isAwaitingNotes({ ...base, mapStatus: "shelved" })).toBe(false);
      expect(isAwaitingNotes(base)).toBe(true); // 대조군
    });
  });
  ```

  ⑤ `src/journey/queue.ts`를 고친다.
  - 머리주석 4~5행의 "+ pending 카드 수 group by 1방" 문구를 `papers 투영 1방(+노트 left join)`만 남기고 지운다.
  - import 11~14행:
    ```ts
    import { and, asc, eq, isNull, sql } from "drizzle-orm";
    import type { Db } from "@/db/client";
    import { papers, paperNotes, paperEvents } from "@/db/schema";
    import { getJourneyStage, isAwaitingNotes, type JourneyStage } from "@/journey/stage";
    ```
    (`count`·`inArray`·`classifyInbox`·`JOURNEY_SUGGEST_KINDS`·`SUGGEST_PROMPT_VERSION` 전부 제거)
  - `STAGE_RANK`(24~27행):
    ```ts
    /** 목록 정렬의 첫 키 — 단계 순서는 여정 §3.1 고정 순서다(화면이 임의로 바꾸지 않는다). */
    const STAGE_RANK: Record<Exclude<JourneyStage, "done">, number> = { repair: 0, confirm_meta: 1 };
    ```
  - select 투영(39~40행)에서 `suggestVersion: paperNotes.suggestVersion,`을 지우고 `noteId: paperNotes.paperId,`만 남긴다.
  - 43~53행의 "논문별 pending 제안 수" 블록(주석·`paperIdExpr`·`counts`·`pendingOf`)을 **통째로 삭제**한다.
  - 루프의 두 호출을 치환:
    ```ts
        const stage = getJourneyStage({
          status: r.status,
          pdfPath: r.pdfPath,
          metaSource: r.metaSource,
          metaConfirmedAt: r.metaConfirmedAt,
        });
        if (stage === "done") {
          if (isAwaitingNotes({
            stage, status: r.status, hasFullText: r.hasFullText === true, mapStatus: r.mapStatus,
            hasNote: r.noteId != null,
          })) {
            awaitingNotes.push({ paperId: r.id, title: r.title });
          }
          continue;
        }
    ```

  ⑥ 통과 확인:
  ```
  npx vitest run --maxWorkers=4 tests/journey/queue.test.ts tests/journey/stage.test.ts
  ```

  ⑦ 커밋:
  ```
  git add src/journey/stage.ts src/journey/queue.ts tests/journey/stage.test.ts tests/journey/queue.test.ts
  git commit -F <메시지 파일>
  ```
  메시지: `refactor(journey): 여정 큐에서 pending 집계 제거 · 노트 대기는 "노트 없음"만(§5)`

---

- [ ] **Step 3: 카드 로더의 suggest 투영 삭제(+ 고아가 된 `attach-similar-concepts` 제거)**

  ① `tests/journey/card-data.test.ts`를 먼저 고친다.
  - 머리주석 5행의 `④ suggest의 …` 항목을 `④ 제안 pending이 남아 있어도 done(K6)`으로 바꾼다.
  - import(12~15행)를 `papers, classifyInbox, authors, paperAuthors`만 남긴다
    (`tasks, paperTasks, methods, paperMethods, benchmarks, paperBenchmarks` 제거. `eq` import(9행)가
    confirm_meta 시드에서 여전히 쓰이는지 확인하고 안 쓰면 함께 지운다).
  - `describe("loadJourneyCardData — suggest …")` 블록(대략 80~126행)을 아래로 통째 치환:
    ```ts
    describe("loadJourneyCardData — 제안 pending은 단계를 바꾸지 않는다(개념 층 K6)", () => {
      it("인박스 pending이 3채널 다 있어도 done 카드다(계보 원장일 뿐 카드가 아니다)", async () => {
        const db = await createTestDb();
        const [p] = await db.insert(papers).values({
          title: "Titans: Learning to Memorize", status: "ready", pdfPath: "/a.pdf", metaSource: "arxiv_id",
        }).returning();
        await db.insert(classifyInbox).values([
          { kind: "note_concept_link", status: "pending", payload: { paperId: p.id, slug: "test-time-train", reason: "본문 주장", quotes: ["q1"], isNew: true } },
          { kind: "note_benchmark_link", status: "pending", payload: { paperId: p.id, slug: "aime-2024", reason: "평가", quotes: [], isNew: true } },
          { kind: "note_task_link", status: "pending", payload: { paperId: p.id, slug: "titans", reason: "논문 이름", quotes: [], isNew: true } },
        ]);

        expect(await loadJourneyCardData(db, p.id)).toEqual({
          stage: "done",
          paper: { id: p.id, title: "Titans: Learning to Memorize" },
        });
      });
    });
    ```
  - 마지막 describe의 제목 "네 단계 다 아니면 done(제목만)"을 "두 단계 다 아니면 done(제목만)"으로 바꾼다.

  ② 실패 확인:
  ```
  npx vitest run --maxWorkers=4 tests/journey/card-data.test.ts
  ```
  기대: `expected { stage: 'suggest', … } to deeply equal { stage: 'done', … }`.

  ③ `src/journey/card-data.ts`를 고친다.
  - 머리주석 3~5행의 "카드 3종은 …(정리=제안 묶음·유사·형제·자동 링크)" 문장에서 정리 항목을 지우고,
    끝에 한 줄 추가: `2026-09-20 개념 층 K6 — 정리 카드가 폐지돼 로더는 두 단계만 투영한다.`
  - import(12~23행) 치환:
    ```ts
    import { asc, eq } from "drizzle-orm";
    import type { Db } from "@/db/client";
    import { papers, paperAuthors, authors } from "@/db/schema";
    import { getJourneyStage } from "@/journey/stage";
    import { guessTitle } from "@/ingest/firstpage";
    ```
  - `SuggestItem` 타입(실측 25~35행, 앵커 `export type SuggestItem = {`) 삭제.
  - `JourneyCardData`(실측 37~41행, 앵커 `export type JourneyCardData =`)에서 suggest 멤버(40행) 삭제 — 남는 셋:
    ```ts
    export type JourneyCardData =
      | { stage: "repair"; paper: { id: string; title: string | null; status: "needs_review" | "failed"; arxivId: string | null; hasPdf: boolean } }
      | { stage: "confirm_meta"; paper: { id: string; title: string | null; authors: string[]; year: string | null; venue: string | null; arxivId: string | null; s2Id: string | null; guessedTitle: string | null } }
      | { stage: "done"; paper: { id: string; title: string | null } };
    ```
  - `GROUP_ORDER`(실측 43~44행, 앵커 `const GROUP_ORDER = ["note_concept_link"`)·`SuggestPayload`(실측 46행, 앵커 `type SuggestPayload = {`) 삭제.
  - 본문의 `pendingAll`·`mine` 블록(60~67행)을 삭제하고, 단계 계산을 치환:
    ```ts
      const stage = getJourneyStage({
        status: paper.status,
        pdfPath: paper.pdfPath,
        metaSource: paper.metaSource,
        metaConfirmedAt: paper.metaConfirmedAt,
      });
    ```
  - `if (stage === "suggest") { … }` 블록(실측 112~173행, 앵커 `if (stage === "suggest") {`) **통째 삭제** — `return { stage: "done", … }`(175행)이 바로 뒤를 잇는다.

  ④ 고아 모듈 제거(소비처 전수 grep 결과 `card-data.ts` 하나뿐이었고 전용 테스트도 없다):
  ```
  git rm src/notes/attach-similar-concepts.ts
  ```
  (`src/notes/similar-concepts.ts`는 **남는다** — Task 2의 `autoApproveConcept`가 `similarConcepts`를 직접 쓴다.)

  ⑤ 통과 확인:
  ```
  npx vitest run --maxWorkers=4 tests/journey/card-data.test.ts tests/notes/similar-concepts.test.ts
  ```

  ⑥ 커밋:
  ```
  git add src/journey/card-data.ts src/notes/attach-similar-concepts.ts tests/journey/card-data.test.ts
  git commit -F <메시지 파일>
  ```
  메시지: `refactor(journey): 카드 로더의 정리 투영 삭제 — 소비처 0이 된 attach-similar-concepts 함께 제거`

---

- [ ] **Step 4: 업로드 독 폴링 API에서 pending 집계 제거**

  ① `tests/api/paper-status.test.ts`의 네 번째 it(48~60행)을 치환:
  ```ts
    it("pending 제안이 남아도 done — 인박스 집계는 더 이상 단계를 바꾸지 않는다(개념 층 K6)", async () => {
      const db = await createTestDb();
      const [p] = await db
        .insert(papers)
        .values({ status: "ready", title: "T", pdfPath: "/tmp/a.pdf" })
        .returning();
      await db.insert(classifyInbox).values({ kind: "note_concept_link", payload: { paperId: p.id }, status: "pending" });

      const r = await loadPaperStatus(db, p.id);

      expect(r.ok && r.value.stage).toBe("done");
    });
  ```

  ② 실패 확인:
  ```
  npx vitest run --maxWorkers=4 tests/api/paper-status.test.ts
  ```
  기대: `expected 'suggest' to be 'done'`.

  ③ `src/app/api/papers/[id]/status/logic.ts`를 고친다.
  - import(11~14행):
    ```ts
    import { eq } from "drizzle-orm";
    import type { Db } from "@/db/client";
    import { papers } from "@/db/schema";
    import { getJourneyStage, type JourneyStage } from "@/journey/stage";
    import { isUuid } from "@/app/api/authors/[id]/author-identity";
    ```
  - 37~48행("그 논문의 pending 제안 수" 주석 + `const [row] = await db…` 쿼리) 통째 삭제.
  - 단계 계산(50~56행) 치환:
    ```ts
      const stage = getJourneyStage({
        status: paper.status,
        pdfPath: paper.pdfPath,
        metaSource: paper.metaSource,
        metaConfirmedAt: paper.metaConfirmedAt,
      });
      return { ok: true, value: { status: paper.status, title: paper.title, stage } };
    ```

  ④ 통과 확인: `npx vitest run --maxWorkers=4 tests/api/paper-status.test.ts`

  ⑤ 커밋:
  ```
  git add "src/app/api/papers/[id]/status/logic.ts" tests/api/paper-status.test.ts
  git commit -F <메시지 파일>
  ```
  메시지: `refactor(api): 논문 status 폴링에서 제안 집계 제거 — 단계 재료는 서지 경로뿐`

---

- [ ] **Step 5: 논문 "다음 행동"에서 제안 단계 삭제**

  ① `tests/insights/paper-next-action.test.ts`를 고친다.
  - `base`(4~16행)에서 `pendingSuggestionCount: 0,` 줄 삭제.
  - "하이라이트 없이 미처리 제안만 있으면 /inbox로 보낸다"(69~74행) `it` 삭제.
  - "요약 없는 노트는 note 단계로 가지 않는다"(88~94행)에서 마지막 두 줄(주석 + `pendingSuggestionCount: 1` 단언)을 지운다:
    ```ts
      it("요약 없는 노트는 note 단계로 가지 않는다(도착지 없는 단계 금지)", () => {
        // 구 노트: 행은 있으나 getNoteSummary가 null이라 note-view가 요약 블록을 통째로 뺀다.
        expect(getPaperNextAction({ ...base, hasNoteSummary: false }).kind).toBe("explore");
      });
    ```
  - "다른 단계에는 anchor가 붙지 않는다"(96~100행)에서 `pendingSuggestionCount: 1` 줄 삭제.
  - "셋이 겹치면 …"(102~105행)을 치환:
    ```ts
      it("하이라이트가 노트를 이긴다(둘 다 있을 때 목적지는 /review)", () => {
        expect(getPaperNextAction({ ...base, highlightCount: 1, hasNoteSummary: true }).kind).toBe("review");
      });
    ```
  - `tests/home/paper-next-action-render.test.tsx`의 `base`(29행~)에서도 `pendingSuggestionCount: 0,`을 지우고,
    머리주석 10~12행의 "repair·confirm_meta·classify·suggest면"을 "repair·confirm_meta면"으로 고친다.

  ② 실패 확인:
  ```
  npx vitest run --maxWorkers=4 tests/insights/paper-next-action.test.ts
  ```
  기대: "셋이 겹치면 …"을 치환한 it은 통과하지만, `npx tsc --noEmit`이
  `Property 'pendingSuggestionCount' is missing in type …`로 빨강(입력 타입이 아직 그 필드를 요구한다).
  → **이 스텝의 실패 신호는 tsc다**: `npx tsc --noEmit` 실행해 위 오류 2건(두 테스트 파일)을 확인한다.

  ③ `src/insights/paper-next-action.ts`를 고친다.
  - `PaperNextActionInput`(25~40행)에서 `pendingSuggestionCount: number;`(38행) 삭제. 29~30행 주석을 고친다:
    ```ts
      /** 여정 단계 입력(여정 §3.1) — 규칙은 getJourneyStage 한 곳에만 산다. 분류 단계(2026-09-20)와
       *  정리 단계(개념 층 K6)가 차례로 폐지되며 그 입력들도 함께 사라졌다. */
    ```
  - 함수 머리주석(42~47행)의 "기억 회수 단계 안에서만 신호별로 목적지가 갈린다(하이라이트 → 제안 → 노트 …)"를
    `(하이라이트 → 노트)`로 고친다.
  - `getJourneyStage` 호출(52~58행)에서 `pendingSuggestionCount: input.pendingSuggestionCount,` 삭제.
  - 88~110행의 회수 단계 주석에서 "미처리 제안→/inbox(여정 카드 한 편 모드)" 문구를 지우고,
    `if (stage === "suggest") { … }` 블록(101~110행)을 **통째 삭제**한다.

  ④ 통과 확인:
  ```
  npx vitest run --maxWorkers=4 tests/insights/paper-next-action.test.ts tests/home/paper-next-action-render.test.tsx
  ```

  ⑤ 커밋:
  ```
  git add src/insights/paper-next-action.ts tests/insights/paper-next-action.test.ts tests/home/paper-next-action-render.test.tsx
  git commit -F <메시지 파일>
  ```
  메시지: `refactor(insights): 다음 행동에서 제안 단계 삭제 — 회수는 하이라이트 → 노트 두 갈래`

---

- [ ] **Step 6: 업로드 독 전이 표에서 suggest 행 제거**

  ① `tests/home/upload-dock-phase.test.ts`의 TABLE(21~29행)에서 25행
  `["ready", "suggest", "queued", "연결 제안이 큐에 섰다"],`를 삭제하고, 머리주석 9행의
  "큐에 섰다(queued, /inbox)" 설명은 그대로 둔다(복구·메타 확인이 여전히 큐다).

  ② 실패 확인: 이 스텝의 빨강은 **tsc**다(`"suggest"`가 `JourneyStage`에 없다).
  ```
  npx tsc --noEmit
  ```
  삭제 전이라면 `Type '"suggest"' is not assignable to type 'JourneyStage'`가 나온다 — 삭제 후엔 이 파일이 깨끗하다.
  (삭제를 먼저 한 뒤 아래 ③을 하지 않고 테스트를 돌리면 전부 초록이므로, 여기서는 tsc가 계약의 핀이다.)

  ③ `src/app/home/upload-dock-phase.ts`를 고친다.
  - 머리주석 12행 `queued  여정 큐에 섰다(도착 확인·제안) 또는 …` → `queued  여정 큐에 섰다(도착 확인) 또는 …`
  - 24~25행:
    ```ts
      // 큐에 선 단계 하나 — repair는 아래에서 status로 한 번 더 가른다(수집 중인 논문도 repair이므로).
      if (s.stage === "confirm_meta") return "queued";
    ```

  ④ 통과 확인:
  ```
  npx vitest run --maxWorkers=4 tests/home/upload-dock-phase.test.ts
  ```

  ⑤ 커밋:
  ```
  git add src/app/home/upload-dock-phase.ts tests/home/upload-dock-phase.test.ts
  git commit -F <메시지 파일>
  ```
  메시지: `refactor(home): 업로드 독 전이 표에서 정리 단계 행 제거`

---

- [ ] **Step 7: `JOURNEY_SUGGEST_KINDS`를 schema에서 제거(소비처 전수 grep 근거)**

  근거(이 스텝 시작 전에 다시 확인할 명령과 기대 결과):
  ```
  npx --no-install rg -n "JOURNEY_SUGGEST_KINDS|JourneySuggestKind" src scripts tests
  ```
  기대: `src/db/schema.ts` 2줄 + `tests/db/journey-schema.test.ts` 2줄 + `tests/journey/stage.test.ts` 3줄만 남는다
  (Step 2~4에서 `queue.ts`·`card-data.ts`·`status/logic.ts` 세 소비처가 이미 사라졌다).
  → **src 소비처 0이므로 상수 자체를 삭제한다.** 링크 채널 kind의 정본은 `src/notes/note-channels.ts`의
  `NOTE_INBOX_KINDS`(4종, area 포함)이고 그쪽은 삭제 논문 청소·거절 피드가 계속 쓴다 — 건드리지 않는다.

  ① `tests/db/journey-schema.test.ts`를 고친다.
  - import(13~18행)에서 `JOURNEY_SUGGEST_KINDS`를 빼고, 파일 맨 위에 네임스페이스 import를 추가한다:
    ```ts
    import * as schema from "@/db/schema";
    ```
  - 26행 `expect([...JOURNEY_SUGGEST_KINDS]).toEqual([...]);`를 치환:
    ```ts
        // 개념 층 K6 — 정리 단계가 폐지되며 그 단계 전용 상수도 사라졌다(소비처 0 실측).
        // 링크 채널 kind의 정본은 notes/note-channels.ts의 NOTE_INBOX_KINDS다.
        expect("JOURNEY_SUGGEST_KINDS" in schema).toBe(false);
    ```

  ② 실패 확인:
  ```
  npx vitest run --maxWorkers=4 tests/db/journey-schema.test.ts
  ```
  기대: `expected true to be false` (상수가 아직 export돼 있다).

  ③ `src/db/schema.ts` 922~927행(앵커 `/** suggest 단계가 세는 classify_inbox kind 3종` ~ `export type JourneySuggestKind = (typeof JOURNEY_SUGGEST_KINDS)[number];` — 주석 4줄 + `JOURNEY_SUGGEST_KINDS` + `JourneySuggestKind`)을 삭제한다.

  ④ `tests/journey/stage.test.ts`에서 8~9행 import 두 줄
  (`JOURNEY_SUGGEST_KINDS` · `NOTE_CHANNELS`)과 맨 끝 `describe("JOURNEY_SUGGEST_KINDS 동기 트립와이어", …)`
  블록(127~133행)을 삭제한다.

  ⑤ 통과 확인:
  ```
  npx vitest run --maxWorkers=4 tests/db/journey-schema.test.ts tests/journey/stage.test.ts
  ```

  ⑥ 커밋:
  ```
  git add src/db/schema.ts tests/db/journey-schema.test.ts tests/journey/stage.test.ts
  git commit -F <메시지 파일>
  ```
  메시지: `refactor(schema): JOURNEY_SUGGEST_KINDS 삭제 — 정리 단계 폐지로 소비처 0(NOTE_INBOX_KINDS가 정본)`

---

- [ ] **Step 8: 정리 카드 컴포넌트 삭제(`SuggestCard`·`suggest-body`)**

  ① `tests/home/journey-card-render.test.tsx`를 고친다.
  - 머리주석 3~9행에서 ③④ 항목을 지우고 ①을 "단계 2종"으로 고친다.
  - import(14~17행) 치환:
    ```ts
    import JourneyCard from "@/app/journey/journey-card";
    import { STAGE_LABEL } from "@/app/journey/card-style";
    import type { JourneyCardData } from "@/journey/card-data";
    ```
  - `suggest` 픽스처(43~65행) 삭제.
  - describe 제목 `"JourneyCard — 단계 4종"` → `"JourneyCard — 단계 2종"`, 그 안의
    `it("suggest: 표시 요소 전부(§4.D)", …)`(97~113행) 삭제.
  - `describe("SuggestCard — 자동 연결됨 절", …)`(116~129행)과
    `describe("buildSuggestionBatchBody — …", …)`(151~189행) **통째 삭제**.
  - 파일 끝에 라벨 전수 핀을 추가한다(이것이 이 스텝의 빨강):
    ```ts
    describe("STAGE_LABEL — 단계 어휘 전수(개념 층 K6)", () => {
      it("복구·메타 확인 둘뿐이다(정리 라벨은 카드와 함께 사라졌다)", () => {
        expect(Object.entries(STAGE_LABEL)).toEqual([["repair", "복구"], ["confirm_meta", "메타 확인"]]);
      });
    });
    ```

  ② 실패 확인:
  ```
  npx vitest run --maxWorkers=4 tests/home/journey-card-render.test.tsx
  ```
  기대: `expected [ [ 'repair', '복구' ], [ 'confirm_meta', '메타 확인' ], [ 'suggest', '정리' ] ] to deeply equal [ … 2건 … ]`.

  ③ 파일 삭제:
  ```
  git rm src/app/journey/suggest-card.tsx src/app/journey/suggest-body.ts
  ```

  ④ `src/app/journey/card-style.tsx` 60~63행 치환:
  ```tsx
  /** 단계 배지 문구 — 목록 행·collapsed 카드가 같은 말을 쓴다(여정 §3.1 단계 이름의 화면 어휘).
   *  정리(suggest)는 개념 층 K6에서 단계째 폐지됐다 — 라벨도 함께 사라진다. */
  export const STAGE_LABEL = {
    repair: "복구", confirm_meta: "메타 확인",
  } as const;
  ```

  ⑤ `src/app/journey/journey-card.tsx`를 고친다.
  - 머리주석 3행 "단계별 알맹이는 3파일" → "단계별 알맹이는 2파일".
  - 9~11행의 "기본 행동은 단계마다 다르므로(재해소·맞음·확인·정리 완료)" → "(재해소·맞음·다른 논문)".
  - 19행 `import SuggestCard from "./suggest-card";` 삭제.
  - 35~38행 치환:
    ```tsx
    const body =
      data.stage === "repair"
        ? <RepairCard data={data} onDone={onDone} primaryActionRef={primaryActionRef} />
        : <MetaCard data={data} onDone={onDone} primaryActionRef={primaryActionRef} />;
    ```

  ⑥ 통과 확인:
  ```
  npx vitest run --maxWorkers=4 tests/home/journey-card-render.test.tsx
  ```

  ⑦ 커밋:
  ```
  git add src/app/journey/journey-card.tsx src/app/journey/card-style.tsx src/app/journey/suggest-card.tsx src/app/journey/suggest-body.ts tests/home/journey-card-render.test.tsx
  git commit -F <메시지 파일>
  ```
  메시지: `refactor(journey): 정리 카드(SuggestCard·suggest-body) 삭제 — 단계 라우팅은 복구·메타 확인 둘`

---

- [ ] **Step 9: 논문 페이지 "제안" 탭 철거**

  왜 함께 가는가: 탭 본문이 `SuggestCard` 한 장이었고 라벨 수도 suggest 묶음에서 왔다(page.tsx 83~84행).
  단계가 없으면 이 탭은 **영구히 "제안 0 + 빈 문구"**다 — 빈 탭을 남기지 않는다.

  ① 테스트 삭제:
  ```
  git rm tests/home/paper-suggestions-tab-render.test.tsx
  git rm "src/app/papers/[id]/paper-suggestions-tab.tsx"
  ```

  ② `src/app/papers/[id]/paper-tabs.tsx`를 고친다.
  - 9행: `type TabKey = "overview" | "relations" | "references" | "citedBy" | "highlights";`
  - props 목록(실측 70~82행, 앵커 `export default function PaperTabs({`)에서 `suggestionCount,`(74행)·`suggestions,`(81행) 두 줄 삭제.
  - props 타입(실측 83~107행, 앵커 `}: {`)에서 `suggestionCount: number;`(89행)와 그 위 주석(88행), `suggestions: ReactNode;`(99행)와 그 위 주석(98행) 삭제.
  - 탭 배열(실측 132~139행, 앵커 `const tabs: { key: TabKey; label: string }[] = [`)에서 `{ key: "suggestions", label: \`제안 ${suggestionCount}\` },`(138행) 삭제.
  - 패널 분기(196행, 앵커 `{active === "suggestions" && suggestions}`)에서 그 한 줄 삭제.

  ③ `src/app/papers/[id]/page.tsx`를 고친다.
  - 21행 `import PaperSuggestionsTab from "./paper-suggestions-tab";` 삭제.
  - 81~84행(`// 탭 라벨의 제안 수 …` 주석 3줄 + `const suggestionCount = …`) 삭제.
  - `nextActionBase`(213~226행)에서 `pendingSuggestionCount: suggestionCount,` 삭제하고 그 위 주석을
    `// 여정 단계 입력(여정 §3.1) — 분류·정리 단계 폐지 뒤로 재료는 서지 경로·확인 시각뿐이다.`로 고친다.
  - `<PaperTabs …>`에서 `suggestionCount={suggestionCount}` 삭제.
  - `suggestions={<PaperSuggestionsTab journeyCard={journeyCard} from={\`/papers/${id}\`} />}` 줄 삭제.
  - `journeyCard`(79행)는 **남는다** — `PaperHeaderAction`이 repair·confirm_meta 카드를 헤더에 세운다.

  ④ 확인:
  ```
  npx tsc --noEmit
  npx vitest run --maxWorkers=4 tests/home/paper-next-action-render.test.tsx
  ```
  (tsc는 Step 10~11의 미완 구간 때문에 `suggestion-batch` 관련 오류가 남아 있을 수 있다 —
   이 스텝에서 확인할 것은 `paper-tabs`·`page.tsx`·`paper-suggestions-tab` 관련 오류가 **0건**이라는 사실이다.)

  ⑤ 커밋:
  ```
  git add "src/app/papers/[id]/page.tsx" "src/app/papers/[id]/paper-tabs.tsx" "src/app/papers/[id]/paper-suggestions-tab.tsx" tests/home/paper-suggestions-tab-render.test.tsx
  git commit -F <메시지 파일>
  ```
  메시지: `refactor(papers): 허브 "제안" 탭 철거 — 정리 단계 폐지로 영구히 빈 탭이 된다`

---

- [ ] **Step 10: 해제 전용 모듈의 실패 테스트 작성(red)**

  구 `tests/api/classify-batch.test.ts` 435행 중 **1부(채널 기술자 `unlinkAuto` 3채널)**는 살아남을
  계약이고, 2부(`applySuggestionBatch` 승인·거절·동반 승인·본문 파서)는 카드와 함께 사라진다.

  ① 이동:
  ```
  git mv tests/api/classify-batch.test.ts tests/notes/unlink-auto-link.test.ts
  ```

  ② 이동한 파일을 아래 형태로 다시 쓴다(1부 픽스처는 **그대로 보존**하고, 2부는 새 계약으로 교체):

  ```ts
  /**
   * 자동 링크 해제 한 건(개념 층 §5) — 구 /api/classify/batch의 unlink 갈래가 남은 자리.
   *   1부: 채널 기술자 unlinkAuto(3채널 전부 — note_auto 행만 지운다). 구 classify-batch.test.ts에서
   *        바이트 그대로 옮겼다(계약이 바뀌지 않았다는 뜻).
   *   2부: unlinkAutoLink — 재상정 가드 행·멱등·404/400·주 태스크 승계.
   * 승인·거절·동반 승인은 정리 카드와 함께 폐지됐다(새 개념은 인입에서 자동 승인 — §2.1).
   */
  import { describe, it, expect, beforeEach } from "vitest";
  import { and, eq } from "drizzle-orm";
  import { createTestDb, type TestDb } from "../helpers/db";
  import {
    benchmarks, classifyInbox, methods, paperBenchmarks, paperMethods, paperTasks, papers, tasks,
  } from "@/db/schema";
  import { NOTE_CHANNELS, type NoteChannel, type NoteChannelKey } from "@/notes/note-channels";
  import { unlinkAutoLink } from "@/notes/unlink-auto-link";

  let db: TestDb;
  beforeEach(async () => { db = await createTestDb(); });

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

  // ── 1부: 채널 기술자 unlinkAuto(구 파일 70~106행을 그대로 옮긴다) ─────────────
  describe.each(NOTE_CHANNELS.map((c) => [c.key, c] as const))("unlinkAuto — %s 채널", (key, ch) => {
    // (구 tests/api/classify-batch.test.ts의 같은 describe 본문을 **수정 없이** 옮긴다:
    //  note_auto 행만 지움 / 다른 source는 안 지움 / 타 논문 링크는 안 지움 / 없는 링크는 false.)
  });

  // ── 2부: unlinkAutoLink ────────────────────────────────────────────────────
  describe("unlinkAutoLink — 개념 해제(POST /api/concepts/[id]/unlink 본체)", () => {
    it("자동 링크를 지우고 재상정 가드 행을 남긴다(다음 suggest가 되살리지 못하게)", async () => {
      const p = await seedPaper();
      const id = await FX.concept.seedEntity("adam");
      await FX.concept.insertLink(p.id, id, "note_auto");

      const res = await unlinkAutoLink(db, { paperId: p.id, kind: "concept", entityId: id });

      expect(res).toEqual({ ok: true, unlinked: true });
      expect(await FX.concept.links(p.id)).toEqual([]);
      const [guard] = await db.select().from(classifyInbox).where(eq(classifyInbox.kind, "note_concept_link"));
      expect(guard.status).toBe("rejected");
      expect(guard.payload).toEqual({ paperId: p.id, slug: "adam", reason: "unlinked", quotes: [], isNew: false });
    });

    it("두 번 눌러도 안전하다 — 링크가 없으면 unlinked=false, 가드 행은 하나뿐", async () => {
      const p = await seedPaper();
      const id = await FX.concept.seedEntity("adam");
      await FX.concept.insertLink(p.id, id, "note_auto");

      await unlinkAutoLink(db, { paperId: p.id, kind: "concept", entityId: id });
      const again = await unlinkAutoLink(db, { paperId: p.id, kind: "concept", entityId: id });

      expect(again).toEqual({ ok: true, unlinked: false });
      expect(await db.select().from(classifyInbox)).toHaveLength(1);
    });

    it("사람 손이 닿은 링크(cwc·manual·note)는 지우지 않는다 — 카드가 보여 준 적 없는 행이다", async () => {
      const p = await seedPaper();
      const id = await FX.concept.seedEntity("sgd");
      await FX.concept.insertLink(p.id, id, "cwc");

      expect(await unlinkAutoLink(db, { paperId: p.id, kind: "concept", entityId: id })).toEqual({ ok: true, unlinked: false });
      expect(await FX.concept.links(p.id)).toEqual([{ entityId: id, source: "cwc" }]);
    });

    it("없는 논문·없는 개념·uuid 아닌 id는 404(개념·태스크 명사로 말한다)", async () => {
      const p = await seedPaper();
      const id = await FX.concept.seedEntity("adam");
      expect(await unlinkAutoLink(db, { paperId: NIL, kind: "concept", entityId: id }))
        .toEqual({ ok: false, status: 404, error: "논문 없음" });
      expect(await unlinkAutoLink(db, { paperId: p.id, kind: "concept", entityId: NIL }))
        .toEqual({ ok: false, status: 404, error: "개념 없음" });
      expect(await unlinkAutoLink(db, { paperId: p.id, kind: "concept", entityId: "not-a-uuid" }))
        .toEqual({ ok: false, status: 404, error: "개념 없음" });
      expect(await unlinkAutoLink(db, { paperId: "not-a-uuid", kind: "concept", entityId: id }))
        .toEqual({ ok: false, status: 404, error: "논문 없음" });
      expect(await unlinkAutoLink(db, { paperId: p.id, kind: "task", entityId: NIL }))
        .toEqual({ ok: false, status: 404, error: "태스크 없음" });
    });

    it("가드 행이 이미 있으면(pending·rejected) 새로 쌓지 않는다", async () => {
      const p = await seedPaper();
      const id = await FX.concept.seedEntity("adam");
      await FX.concept.insertLink(p.id, id, "note_auto");
      await db.insert(classifyInbox).values({
        kind: "note_concept_link", status: "pending",
        payload: { paperId: p.id, slug: "adam", reason: "r", quotes: [], isNew: true },
      });

      await unlinkAutoLink(db, { paperId: p.id, kind: "concept", entityId: id });

      const rows = await db.select().from(classifyInbox).where(and(
        eq(classifyInbox.kind, "note_concept_link"), eq(classifyInbox.status, "pending"),
      ));
      expect(await db.select().from(classifyInbox)).toHaveLength(1);
      expect(rows).toHaveLength(1);   // 기존 pending 행 그대로(가드는 둘 다 읽으므로 한 행이면 충분)
    });
  });
  ```

  ③ 실패 확인:
  ```
  npx vitest run --maxWorkers=4 tests/notes/unlink-auto-link.test.ts
  ```
  기대: `Error: Failed to load url @/notes/unlink-auto-link`(모듈 없음)로 파일 전체 빨강.

  ④ 커밋(빨강 상태의 테스트만 — 다음 스텝이 초록으로 만든다):
  ```
  git add tests/api/classify-batch.test.ts tests/notes/unlink-auto-link.test.ts
  git commit -F <메시지 파일>
  ```
  메시지: `test(notes): 자동 링크 해제 계약을 unlink-auto-link로 이전(red) — 승인·거절 묶음은 폐지`

---

- [ ] **Step 11: 해제 모듈·라우트 2개 신설 + `/api/classify/batch` 폐지**

  ① `git mv src/notes/suggestion-batch.ts src/notes/unlink-auto-link.ts` 후 파일을 아래로 **전면 치환**한다:

  ```ts
  /**
   * 자동 링크 해제 한 건(개념 층 자동화 설계 §5) — 구 `src/notes/suggestion-batch.ts`의 **해제 갈래만**
   * 남긴 것이다.
   *
   * 왜 남는가: 정리(suggest) 단계가 폐지되며 승인·거절·동반 승인은 갈 곳이 없어졌다(새 개념은 인입에서
   * 전부 자동 승인된다 — §2.1). 그러나 "묻지 않고 붙은 링크를 사람이 되돌리는 손잡이"는 그대로 필요하고,
   * 자동 승인 뒤로는 오히려 **유일한 교정 수단**이다. 그 손잡이는 이제 화면 둘에 있다:
   *   · 개념 페이지의 [자동 링크 빼기]  → POST /api/concepts/[id]/unlink { paperId }
   *   · 논문 페이지 태스크 칩의 [빼기]    → POST /api/tasks/[id]/unlink { paperId }
   *
   * 해제 = **링크 삭제 + classify_inbox rejected 행**이다. 그 행의 형상은 재상정 가드
   * (ingest-note.ts — `kind ∈ NOTE_INBOX_KINDS ∧ status ∈ (pending,rejected)` 행을 payload.paperId로
   * 거르고 `${kind}:${payload.slug}` 집합을 만든다)가 읽는 형상과 **같아야 한다**. 어긋나면 다음 suggest가
   * 방금 해제한 링크를 자동으로 되살린다 — 자동 승인 시대에는 그 되살림이 조용하다.
   *
   * ⚠ 롤백 규율: drizzle 트랜잭션은 콜백이 return하면 커밋한다. 중간 가드에서 그냥 return하면 앞선
   * 삭제가 살아남는다 — 그래서 실패는 전부 UnlinkAbort throw로 빠지고 전체가 되돌아간다.
   * ⚠ uuid 관문(M-3): 형식이 아닌 id가 그대로 where절로 내려가면 Postgres가 던져 **500**이 된다.
   */
  import { and, eq, inArray, sql } from "drizzle-orm";
  import { classifyInbox, paperTasks, papers } from "@/db/schema";
  import type { Db } from "@/db/client";
  import { ENTITY_KIND_TABLES } from "@/classify/entity-kind-tables";
  import { isUuid } from "@/app/api/authors/[id]/author-identity";
  import { NOTE_CHANNELS, type NoteChannel, type NoteChannelKey } from "./note-channels";
  import { pickSuccessorPrimary } from "./primary-successor";

  export type UnlinkAutoLinkInput = { paperId: string; kind: NoteChannelKey; entityId: string };
  export type UnlinkAutoLinkResult =
    | { ok: true; unlinked: boolean }
    | { ok: false; status: 400 | 404; error: string };

  class UnlinkAbort extends Error {
    constructor(readonly result: Extract<UnlinkAutoLinkResult, { ok: false }>) {
      super(result.error);
    }
  }

  /** 채널 키 → 기술자. `!`가 안전한 이유는 note-channels.ts의 전수성 트립와이어(_noteChannelExhaustive)다. */
  const channelOfKey = (key: NoteChannelKey): NoteChannel => NOTE_CHANNELS.find((c) => c.key === key)!;

  /** 오류 명사는 채널마다 다르다(조사·표기가 한 틀로 안 접힌다 — note-channels notFoundError와 같은 이유). */
  const ENTITY_NOUN: Record<NoteChannelKey, string> = { task: "태스크", concept: "개념", benchmark: "벤치마크" };

  export async function unlinkAutoLink(db: Db, input: UnlinkAutoLinkInput): Promise<UnlinkAutoLinkResult> {
    // 형식 관문은 트랜잭션 **밖**이다 — 열 이유가 없는 요청으로 커넥션을 잡지 않는다(primary-task 관례).
    // 형식 밖 id는 "그런 것이 없다"와 결말이 같으므로 400이 아니라 404다(status 라우트의 같은 판단).
    if (!isUuid(input.paperId)) return { ok: false, status: 404, error: "논문 없음" };
    if (!isUuid(input.entityId)) return { ok: false, status: 404, error: `${ENTITY_NOUN[input.kind]} 없음` };

    try {
      return await db.transaction(async (tx): Promise<UnlinkAutoLinkResult> => {
        const [paper] = await tx.select({ id: papers.id }).from(papers).where(eq(papers.id, input.paperId));
        if (!paper) throw new UnlinkAbort({ ok: false, status: 404, error: "논문 없음" });

        const ch = channelOfKey(input.kind);
        const t = ENTITY_KIND_TABLES[ch.entityKind];
        // 가드 행의 slug는 엔티티에서 읽는다(화면이 보낸 이름을 믿지 않는다 — 가드가 slug로 대조한다).
        const [entity] = await tx
          .select({ slug: t.entity.slug })
          .from(t.entity.table)
          .where(eq(t.entity.id, input.entityId));
        if (!entity) throw new UnlinkAbort({ ok: false, status: 404, error: `${ENTITY_NOUN[input.kind]} 없음` });

        // 이미 없던 링크는 오류가 아니라 false다(두 번 눌러도 안전 — 기술자 도크).
        const unlinked = await ch.unlinkAuto(tx, { paperId: input.paperId, entityId: input.entityId });

        // 재상정 가드 행. 같은 (kind, paperId, slug)에 pending·rejected가 이미 있으면 새로 만들지 않는다
        // (가드는 둘 다 읽으므로 한 행이면 충분하고, 두 번 누를 때마다 쌓이면 거절 피드가 더러워진다).
        const [guard] = await tx
          .select({ id: classifyInbox.id })
          .from(classifyInbox)
          .where(
            and(
              eq(classifyInbox.kind, ch.inboxKind),
              inArray(classifyInbox.status, ["pending", "rejected"]),
              sql`${classifyInbox.payload}->>'paperId' = ${input.paperId}`,
              sql`${classifyInbox.payload}->>'slug' = ${entity.slug}`,
            ),
          );
        if (!guard) {
          await tx.insert(classifyInbox).values({
            kind: ch.inboxKind,
            status: "rejected",
            payload: { paperId: input.paperId, slug: entity.slug, reason: "unlinked", quotes: [], isNew: false },
          });
        }

        // 주 태스크 승계 — 자동 primary를 [빼기]로 되돌리면 primary가 0행이 될 수 있고, 그 논문은
        // 지도 Area를 잃는다(paperMyArea·paper-hub-data가 primary 행에서 Area를 판다). 같은 트랜잭션
        // 안에서 남은 링크 하나가 자리를 잇는다. 개념·벤치마크 해제는 primary와 무관하다.
        if (input.kind === "task") {
          const rows = await tx
            .select({ taskId: paperTasks.taskId, source: paperTasks.source, isPrimary: paperTasks.isPrimary })
            .from(paperTasks)
            .where(eq(paperTasks.paperId, input.paperId));
          if (rows.length > 0 && !rows.some((r) => r.isPrimary)) {
            const next = pickSuccessorPrimary(rows);
            if (next) {
              await tx
                .update(paperTasks)
                .set({ isPrimary: true })
                .where(and(eq(paperTasks.paperId, input.paperId), eq(paperTasks.taskId, next.taskId)));
            }
          }
        }

        return { ok: true, unlinked };
      });
    } catch (e) {
      if (e instanceof UnlinkAbort) return e.result;
      throw e;
    }
  }
  ```

  ② 새 라우트 `src/app/api/concepts/[id]/unlink/route.ts`:
  ```ts
  /**
   * POST /api/concepts/[id]/unlink  { paperId }
   *   개념 페이지의 [자동 링크 빼기](개념 층 §5) — 그 논문에 **묻지 않고** 붙은 개념 링크를 되돌린다.
   *   구 /api/classify/batch의 unlink 갈래가 정리 카드 폐지와 함께 이 자리로 왔다: 손잡이는 이제
   *   "카드를 처리하는 화면"이 아니라 **그 링크가 보이는 화면**(개념 페이지)에 붙는다.
   *   판단·트랜잭션은 src/notes/unlink-auto-link.ts, 여기는 형 변환만(primary-task 라우트 관례).
   *   경로 id = 개념(method) id · 본문 paperId = 링크의 반대쪽. 버튼은 Task 9가 붙인다.
   */
  import { db } from "@/db/client";
  import { unlinkAutoLink } from "@/notes/unlink-auto-link";

  export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
    const { id } = await ctx.params;
    const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const paperId = typeof raw?.paperId === "string" ? raw.paperId : "";
    if (paperId === "") return Response.json({ error: "paperId가 필요합니다" }, { status: 400 });

    const result = await unlinkAutoLink(db, { paperId, kind: "concept", entityId: id });
    if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
    return Response.json({ ok: true });
  }
  ```

  ③ 새 라우트 `src/app/api/tasks/[id]/unlink/route.ts`(개념판과 대칭 — 본문 한 줄만 다르다):
  ```ts
  /**
   * POST /api/tasks/[id]/unlink  { paperId }
   *   논문 페이지 태스크 칩의 [빼기](브리프 §4) — 구 /api/classify/batch
   *   `{ unlink:[{kind:"task", entityId}] }`가 가리키던 자리. 그 라우트가 정리 카드와 함께 폐지되므로
   *   개념판과 **대칭인 주소**로 옮긴다(손잡이 자체는 그대로다: source='note_auto' 행만 지우고,
   *   primary가 비면 남은 링크가 승계한다 — unlink-auto-link.ts).
   */
  import { db } from "@/db/client";
  import { unlinkAutoLink } from "@/notes/unlink-auto-link";

  export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
    const { id } = await ctx.params;
    const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const paperId = typeof raw?.paperId === "string" ? raw.paperId : "";
    if (paperId === "") return Response.json({ error: "paperId가 필요합니다" }, { status: 400 });

    const result = await unlinkAutoLink(db, { paperId, kind: "task", entityId: id });
    if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
    return Response.json({ ok: true });
  }
  ```

  ④ 구 라우트 폐지:
  ```
  git rm -r src/app/api/classify/batch
  ```
  (`src/app/api/classify/route.ts` 단건 라우트와 `parse-approve-override.ts`는 **남는다** — 전자는
   `{ seed }`·`{ approve }`·`{ reject }`·`{ refineName }`를 계속 제공하고, 후자는 그 라우트가 쓴다.)

  ⑤ `src/app/papers/[id]/primary-task-control.tsx`를 고친다.
  - 머리주석 12~14행 치환:
    ```tsx
   *   · 빼기   → POST /api/tasks/[id]/unlink { paperId } (**자동 링크만** — unlinkAutoLink가
   *     source='note_auto' 행만 지운다. 수확(cwc)·승인(manual) 링크는 사람이 안 본 것을 지우는 셈이라
   *     대상이 아니고, 그래서 [빼기]도 자동 링크 칩에만 붙는다.)
    ```
  - 90~96행의 `onClick` 치환:
    ```tsx
            onClick={() =>
              void send(
                `/api/tasks/${t.taskId}/unlink`,
                { paperId },
                "빼지 못했습니다",
              )
            }
    ```

  ⑥ `tests/notes/primary-successor.test.ts`를 고친다.
  - 12행 `import { applySuggestionBatch } from "@/notes/suggestion-batch";` →
    `import { unlinkAutoLink } from "@/notes/unlink-auto-link";`
  - 두 번째 describe(42~88행) 제목과 `body` 헬퍼·세 호출을 치환:
    ```ts
    describe("unlinkAutoLink — 자동 primary를 빼면 남은 링크가 잇는다", () => {
      const unlink = (paperId: string, entityId: string) =>
        unlinkAutoLink(db, { paperId, kind: "task" as const, entityId });
    ```
    → 각 `it` 안의 `const db = await createTestDb();`는 그대로 두되 호출부를
    `const res = await unlinkAutoLink(db, { paperId: p.id, kind: "task", entityId: auto.id });`로 바꾸고,
    첫 it의 단언을 `expect(res.ok && res.unlinked).toBe(true);`로 고친다
    (구 `res.unlinked`는 개수 1이었고 새 계약은 boolean이다).
    나머지 두 `it`은 `await unlinkAutoLink(db, { paperId: p.id, kind: "task", entityId: auto.id });` /
    `…entityId: only.id });`로 바꾸기만 한다. 위 `unlink` 헬퍼는 쓰지 않으면 넣지 않는다.

  ⑦ 통과 확인:
  ```
  npx vitest run --maxWorkers=4 tests/notes/unlink-auto-link.test.ts tests/notes/primary-successor.test.ts
  npx tsc --noEmit
  ```

  ⑧ 커밋:
  ```
  git add src/notes/suggestion-batch.ts src/notes/unlink-auto-link.ts "src/app/api/concepts/[id]/unlink/route.ts" "src/app/api/tasks/[id]/unlink/route.ts" src/app/api/classify/batch "src/app/papers/[id]/primary-task-control.tsx" tests/notes/primary-successor.test.ts
  git commit -F <메시지 파일>
  ```
  메시지:
  ```
  feat(api): POST /api/concepts/[id]/unlink · /api/tasks/[id]/unlink — 해제 손잡이를 링크가 보이는 화면으로

  정리 카드와 /api/classify/batch가 폐지되며 suggestion-batch.ts의 승인·거절·동반 승인은 사라지고
  해제 갈래만 unlink-auto-link.ts로 남는다(재상정 가드 행·주 태스크 승계 그대로).

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

---

- [ ] **Step 12: /inbox "노트 대기" 문구와 Home 정리 칩의 어휘 정리**

  Home 정리 칩·블록은 `queue.remaining`(= items.length) 하나를 술어로 쓰므로 **코드 변경 없이**
  복구·메타 확인만 세게 됐다(Step 2). 남은 것은 "제안 카드가 온다"고 말하는 문구·주석이다.

  ① `tests/inbox/journey-queue-render.test.tsx`를 고친다.
  - 22행의 두 번째 큐 항목을 바꾼다:
    ```tsx
      { paperId: "p2", title: "Confirm Me", stage: "confirm_meta", createdAt: new Date("2026-09-02T00:00:00Z") },
    ```
  - 45~47행 기대를 `Confirm Me` / `메타 확인`으로 바꾼다:
    ```tsx
      expect(html).toContain("Repair Me");
      expect(html).toContain("Confirm Me");
      expect(html).toContain("복구");
      expect(html).toContain("메타 확인");
    ```
  - "노트 대기" 절 it의 기대 문구를 새 카피로 바꾼다:
    ```tsx
      expect(html).toContain("정리 노트가 나오면 개념·벤치마크 연결이 자동으로 붙습니다");
    ```

  ② 실패 확인:
  ```
  npx vitest run --maxWorkers=4 tests/inbox/journey-queue-render.test.tsx
  ```
  기대: `메타 확인` 단언과 새 카피 단언 둘이 빨강(현재 마크업은 "정리"·"제안 카드가 여기로 옵니다").
  (22행을 고치면 `stage: "suggest"`가 타입에서 사라져 tsc도 이미 빨갛다.)

  ③ `src/app/inbox/journey-queue-client.tsx` 160행 치환:
  ```tsx
              <p style={{ fontSize: 11, margin: "2px 0 0" }}>정리 노트가 나오면 개념·벤치마크 연결이 자동으로 붙습니다(남은 수에는 세지 않습니다).</p>
  ```
  같은 파일 60~61행의 키 안내 주석 "기본 행동은 단계마다 다르므로(재해소·맞음·확인·정리 완료)"에서
  `·정리 완료`를 지운다.

  ④ `src/app/home/triage-chip.tsx` 머리주석을 고친다 — 11~15행의 편수 분기 설명은 그대로 두고,
  3행 아래에 한 줄을 넣는다:
  ```tsx
   * 2026-09-20 개념 층 K6 — 이 칩이 세는 것은 이제 **복구·메타 확인 둘**뿐이다(정리 단계 폐지).
   * 술어(remaining = 여정 큐 items.length)는 그대로라 코드가 아니라 뜻만 줄었다.
  ```
  `src/app/home/triage-block.tsx` 머리주석 3행("홈에서 논문 한 편을 실제로 끝낼 수 있는 유일한 자리")
  뒤에 같은 한 줄을 넣는다.

  ⑤ 통과 확인:
  ```
  npx vitest run --maxWorkers=4 tests/inbox/journey-queue-render.test.tsx tests/home/triage-chip-render.test.tsx tests/home/triage-block-render.test.tsx
  ```

  ⑥ 커밋:
  ```
  git add src/app/inbox/journey-queue-client.tsx src/app/home/triage-chip.tsx src/app/home/triage-block.tsx tests/inbox/journey-queue-render.test.tsx
  git commit -F <메시지 파일>
  ```
  메시지: `fix(inbox,home): 노트 대기 문구를 자동 연결 어휘로 · 정리 칩이 세는 것은 복구·메타 확인 둘`

---

- [ ] **Step 13: 삭제 트립와이어 등록 + 전량 검증**

  ① `tests/notes/stage-names.test.ts`의 `gone` 배열(57~63행)에 이번에 사라진 파일을 잇는다
  (이 테스트의 두 번째 it은 "구 파일명이 되살아나지 않는다"라 삭제 계약의 자연스러운 집이다):
  ```ts
      const gone = [
        "src/notes/ingest-pass-d.ts", "src/notes/run-pass-d.ts",
        "src/notes/pass-b-input.ts", "src/notes/pass-mode.ts",
        "tests/notes/ingest-pass-d.test.ts", "tests/notes/run-pass-d.test.ts",
        "tests/notes/pass-b-input.test.ts", "tests/notes/pass-mode.test.ts",
        "tests/notes/pass-d-parse.test.ts", "tests/notes/pass-b-parse.test.ts",
        // 개념 층 K6 — 정리(suggest) 단계 폐지(2026-09-20). 카드·본문 조립·묶음 API·탭이 한꺼번에 나갔다.
        "src/app/journey/suggest-card.tsx", "src/app/journey/suggest-body.ts",
        "src/app/api/classify/batch/route.ts", "src/app/papers/[id]/paper-suggestions-tab.tsx",
        "src/notes/suggestion-batch.ts", "src/notes/attach-similar-concepts.ts",
        "tests/api/classify-batch.test.ts", "tests/home/paper-suggestions-tab-render.test.tsx",
      ];
  ```
  같은 파일 머리주석 10행 뒤에 범위 밖 한 줄을 덧붙인다(이 목록이 왜 늘었는지):
  ```ts
   *   · 2026-09-20 개념 층 K6로 폐지된 정리 단계 파일들 — 이름 정리가 아니라 **삭제** 계약이라
   *     아래 `gone` 목록에만 싣는다(FORBIDDEN 정규식은 건드리지 않는다).
  ```

  ② 이 스텝의 빨강:
  ```
  npx vitest run --maxWorkers=4 tests/notes/stage-names.test.ts
  ```
  — 목록에 올린 파일이 하나라도 남아 있으면 `expect(gone.filter(…)).toEqual([])`가 그 경로를 뱉는다.
  Step 8~11을 제대로 했다면 이 단계에서 바로 초록이어야 한다. 빨강이면 `git rm`을 빠뜨린 것이다(수정 후 재실행).

  ③ 전량 검증:
  ```
  npx vitest run --maxWorkers=4
  npx tsc --noEmit
  ```
  기대: 실패 0 · tsc 오류 0. (기존 2635개 중 이번에 지운 파일 몫만큼 줄고, 새 파일 몫만큼 는다.)

  ④ 잔여 참조 최종 grep — 아래 셋이 전부 0건이어야 한다:
  ```
  npx --no-install rg -n "JOURNEY_SUGGEST_KINDS|suggestion-batch|applySuggestionBatch|classify/batch|SuggestCard|suggest-body|attachSimilarConcepts" src scripts tests
  npx --no-install rg -n "\"suggest\"" src/journey src/app/journey src/app/inbox src/app/home src/insights
  npx --no-install rg -n "pendingSuggestionCount" src tests
  ```
  (두 번째 grep의 `src/notes`·`scripts`는 **제외**다 — 러너의 단계 모드 `"suggest"`(note·suggest·enrich·verify)는
   LLM 연결 제안 생성 단계로 이번 폐지 대상이 **아니다**. `STAGE_MODES`·`DrainStages`·`select-targets`는 그대로다.)

  ⑤ 커밋:
  ```
  git add tests/notes/stage-names.test.ts
  git commit -F <메시지 파일>
  ```
  메시지: `test(notes): 정리 단계 폐지 파일 8종을 삭제 트립와이어에 등록`

---

### Task 4: 개념 임베딩 + 큐레이션 후보 선별

**Files:**
- Create: `src/curate/embed.ts` — `embeddingTextFor` · `refreshMethodEmbedding` · `cosine`
- Create: `src/curate/candidates.ts` — `CURATE_PAIR_MIN_SIM` · `CURATE_BATCH_MAX` · `CURATE_PAPERS_PER_CANDIDATE` · `CandidateConcept` · `CurateCandidates` · `collectCandidates`
- Test(Create): `tests/curate/embed.test.ts`
- Test(Create): `tests/curate/candidates.test.ts`
- Modify: 없음(Step 1은 T1 산출물의 존재만 확인한다 — `src/db/schema.ts`·`drizzle/0049_concept_layer.sql`은 T1의 Files이고 이 태스크는 고치지 않는다)
- Delete: 없음

**Interfaces:**
- **Consumes(T1에서 받음):** `methodEmbeddings`(컬럼 `methodId` pk · `model` · `vector` jsonb `number[]` · `textHash` · `updatedAt`) · `methods.status` enum의 `"discarded"` · `methods.origin` enum의 `"auto"` · `methods.createdAt`(skeleton Interfaces T1이 이미 명시하고 T1이 만든다 — 실측: 현행 `methods` 테이블에는 `created_at` 컬럼이 없다(drizzle/0012_dizzy_chat.sql:9-25, schema.ts `methods` 블록)가 T1 Files가 채운다. 이 태스크는 스키마·마이그레이션 SQL을 고치지 않는다 — Step 1은 **존재 확인만** 하고, 없으면 T1이 끝나지 않은 것이므로 중단·보고한다) · `SECTION_KEYS`의 `"definition"`
- **Consumes(기존 코드):** `@/embeddings/model`의 `cosineSimilarity`(코사인 유틸 **이미 있음** — 새로 쓰지 않는다) · `@/classify/entity-description`의 `loadEntitySections`·`descriptionFromSections`(절 저장소 단일 진입점 — 직접 select 금지가 그 모듈의 계약; `refreshMethodEmbedding`도 `entity_sections`를 직접 select하지 않고 이 로더를 거친다 — 코디네이터 판정 R17) · `@/db/client`의 `Db` 타입 · `tests/helpers/db.ts`의 `createTestDb`
- **Produces(뒤 태스크가 씀):** `embeddingTextFor(m) : string` · `refreshMethodEmbedding(db, methodId, deps) : Promise<"updated"|"unchanged"|"missing">` · `cosine(a, b): number`(구현은 재수출 한 줄 — `export { cosineSimilarity as cosine } from "@/embeddings/model"`이고 새 함수를 만들지 않는다. Notes의 "계산을 두 벌 두지 않는다" 결정이 이 심볼로 나타난다; T9 Step 0의 `grep -n "as cosine\|export function cosine" src/curate/embed.ts`가 이 줄로 통과한다) · `CURATE_PAIR_MIN_SIM = 0.86` · `CURATE_BATCH_MAX = 30` · `CURATE_PAPERS_PER_CANDIDATE = 10`(코디네이터 판정 R3) · `CandidateConcept`(`papers: { id: string; title: string | null }[]` 포함 — T5 split 제안의 `paperIds` 근거) · `CurateCandidates` · `collectCandidates(db, since)` — T5 `buildCuratePrompt(c: CurateCandidates)`, T7 `runCurate`가 소비
- **훅 위치(이 태스크의 비-범위, 코디네이터 판정 R13 승인):** 개념 생성 직후(T2 `autoApproveConcept` 뒤)나 절 저장 직후에 훅을 **달지 않는다**. 이 태스크는 `refreshMethodEmbedding`을 **export만** 한다. 갱신은 T7 `runCurate` 시작부에서 "활성 개념 전수를 훑어 임베딩이 없거나 `text_hash`가 다른 것만 갱신"으로 한 곳에 모은다(이유: 실 `embed` 호출은 러너만 한다는 Global Constraints를 지키려면 웹 요청 경로(인입·절 저장)에 Ollama 호출이 끼면 안 되고, 해시 비교가 전수 스캔을 싸게 만든다). R13 원문: "임베딩 갱신 훅은 `runCurate` 시작부의 활성 개념 전수 스캔(해시 비교, Ollama 로컬)으로 확정 — 웹 경로(인입·절 저장)에 Ollama 호출을 두지 않는다." T7 초안자에게 이 문장을 그대로 넘긴다.

**Notes(계약 해석 — 뒤 태스크와 어긋나면 여기가 근거):**
- `cosine`은 `@/embeddings/model`의 `cosineSimilarity`를 **이름만 바꿔 재수출**한다(`export { cosineSimilarity as cosine }`). skeleton은 `export function cosine(...)`로 적었지만 계산이 같은 함수를 두 벌 두지 않는다 — 소비처의 import 이름·시그니처는 계약 그대로다.
- **`since === null`(첫 큐레이션)이면 `fresh = []`**(코디네이터 판정 R4 — 기존 147개념의 `created_at`이 0049 적용 시각이라 "새로움"의 증거가 아니다). 첫 회차는 `single`·`pairs`만으로 돈다. 후보 0 판정(호출 생략)은 여전히 세 목록의 합이 0일 때다.
- `single`은 `fresh`와 **중복 제거**한다(같은 개념이 두 목록에 있으면 상한 30을 두 칸 먹고 프롬프트에 두 번 실린다). 새로 생긴 개념은 거의 항상 링크가 1편이라 중복 제거가 없으면 `single`이 `fresh`의 복사본이 된다.
- `definition` 필드는 `descriptionFromSections`의 결과(정의 절 우선, 없으면 CWC `description`, 둘 다 비면 `null`)다 — 화면·프롬프트가 쓰는 "우리 층 우선" 해석을 후보 카드에서도 같게 쓴다.
- `papers`의 **"최신순" = `papers.createdAt` 내림차순**(동점은 `papers.id` 오름차순으로 결정적). `paper_methods`에는 시각 컬럼이 없어서(schema.ts `entity_revisions` 헤더가 같은 사정을 적어 둔 자리) 링크가 붙은 순서는 복원할 수 없다 — 서재 입장 시각이 유일하게 있는 좌표다. `paperCount`는 상한 **이전**의 전체 링크 수다(≤10으로 잘려도 "이 논문에서만" 판정·프롬프트의 규모 감각이 어긋나지 않게).

---

- [ ] **Step 1: 선행 계약 확인 — T1 산출물 존재만 확인(스키마·SQL은 고치지 않는다)**

  T1 산출물이 이 태스크의 재료를 갖췄는지 확인한다. `methods.createdAt`은 skeleton Interfaces T1이 이미 명시하고(`methods.createdAt: timestamp not null default now()`) T1 Files가 만드는 컬럼이다 — 이 태스크는 그 존재만 확인하고, `src/db/schema.ts`나 `drizzle/0049_concept_layer.sql`을 **고치지 않는다**(이 태스크의 Files가 아니다).

  ```bash
  npx tsc --noEmit
  grep -n "export const methodEmbeddings" src/db/schema.ts
  grep -A 30 "export const methods = pgTable" src/db/schema.ts | grep -n "createdAt\|discarded"
  ls drizzle/0049_concept_layer.sql
  ```

  기대: `methodEmbeddings`가 잡히고, `methods` 블록에서 `createdAt`과 `discarded`가 **둘 다** 잡히고(discarded는 `methods.status` enum의 값), `drizzle/0049_concept_layer.sql`이 존재한다.

  **넷 중 하나라도 없으면 T1이 끝나지 않은 것이므로 멈추고 코디네이터에게 보고한다**(이 태스크는 T1에 의존하고, 대신 보강하지 않는다 — 스키마·마이그레이션은 T1의 Files다).

  커밋 없음(확인만 — 바로 Step 2로 진행).

- [ ] **Step 2: `embeddingTextFor` — 실패 테스트 → 구현**

  `tests/curate/embed.test.ts`를 새로 만든다(이 스텝에서는 첫 describe만):

  ```ts
  import { describe, it, expect } from "vitest";
  import { embeddingTextFor } from "@/curate/embed";

  describe("embeddingTextFor", () => {
    it("정의 절이 있으면 이름 + 정의 절", () => {
      expect(
        embeddingTextFor({ name: "Multi-latent Attention", description: "CWC 한 줄", definition: "KV 캐시를 잠재 벡터로 압축하는 어텐션." }),
      ).toBe("Multi-latent Attention\n\nKV 캐시를 잠재 벡터로 압축하는 어텐션.");
    });

    it("정의 절이 없으면 이름 + CWC description", () => {
      expect(embeddingTextFor({ name: "MLA", description: "CWC 한 줄", definition: null })).toBe("MLA\n\nCWC 한 줄");
    });

    it("본문이 공백뿐이면 없는 것으로 보고 이름만", () => {
      expect(embeddingTextFor({ name: "MLA", description: "   ", definition: "\n" })).toBe("MLA");
    });
  });
  ```

  실행:

  ```bash
  npx vitest run --maxWorkers=4 tests/curate/embed.test.ts
  ```

  기대(실패): `Failed to resolve import "@/curate/embed" from "tests/curate/embed.test.ts"`.

  구현 — `src/curate/embed.ts`를 아래 내용으로 만든다(머리주석의 "왜"는 리포 관습):

  ```ts
  // 개념 임베딩 — 큐레이터가 "이름이 다른 같은 개념"(스펙 §3.1 c)을 LLM 앞의 **규칙**으로 좁히기 위한
  // 벡터 저장소. 논문 임베딩(src/embeddings/store.ts)과 표를 나누는 이유는 셋이다: 키가 다르고
  // (method_id가 pk), 입력이 다르고(이름 + 정의 절 — 절이 갱신되면 다시 임베딩해야 한다), 수명이
  // 다르다(개념이 병합·폐기로 사라지면 cascade로 같이 사라진다).
  //
  // 재임베딩 판정은 `text_hash` 한 컬럼이다. 러너가 매 회차 활성 개념을 전수로 훑기 때문에(훅을
  // 개념 생성·절 저장 지점에 달지 않는 이유는 아래) 해시 비교가 없으면 회차마다 개념 수만큼
  // Ollama를 부른다(실측 147회).
  //
  // ⚠ 실 `embed` 호출은 **러너만** 한다(플랜 Global Constraints). 그래서 이 모듈은 임베딩 함수를
  // import하지 않고 `deps.embed`로 주입받는다 — 웹 요청 경로가 실수로 이 파일을 부르면 목이 없어
  // 컴파일에서 막힌다. 갱신 훅도 인입(autoApproveConcept)·절 저장에 달지 않고 T7 runCurate 시작부의
  // "임베딩 없는·해시 다른 활성 개념 전수 갱신" 한 곳으로 모은다.
  import { createHash } from "node:crypto";
  import { eq } from "drizzle-orm";
  import { methodEmbeddings, methods } from "@/db/schema";
  import type { Db } from "@/db/client";
  // entity_sections는 직접 select하지 않는다 — 단일 진입점 loadEntitySections를 거치는 것이
  // 그 모듈의 계약이다(entity-description.ts 헤더 · 코디네이터 판정 R17).
  import { loadEntitySections } from "@/classify/entity-description";

  // 코사인은 논문 임베딩(cosineSimilarity)과 같은 계산이다 — 두 벌로 두면 문턱(0.86) 판정이
  // 저장소마다 갈라진다. 계산은 그대로 쓰고 이 층의 계약 이름만 붙인다.
  export { cosineSimilarity as cosine } from "@/embeddings/model";

  /**
   * 임베딩 입력 텍스트. 이름 + 정의 절(우리 층), 정의 절이 없으면 이름 + CWC description.
   *
   * 이름만 넣지 않는 이유: 큐레이터가 찾는 것은 표기 변형이 아니라 **같은 것을 가리키는 다른 이름**이라
   * 이름만으로는 규칙 dedup(resolveNewConcepts의 토큰 집합)이 이미 잡은 것만 다시 잡는다.
   * 본문이 공백뿐이면 없는 것으로 본다(entity-description.ts hasContent와 같은 잣대).
   */
  export function embeddingTextFor(m: { name: string; description: string | null; definition: string | null }): string {
    const body = m.definition?.trim() || m.description?.trim() || "";
    return body ? `${m.name}\n\n${body}` : m.name;
  }
  ```

  재실행: `npx vitest run --maxWorkers=4 tests/curate/embed.test.ts` → 기대 `Tests  3 passed`.

  커밋:

  ```bash
  git add src/curate/embed.ts tests/curate/embed.test.ts
  git commit -F <메시지파일>
  ```

  ```
  feat(curate): embeddingTextFor — 개념 임베딩 입력(이름 + 정의 절, 없으면 CWC description)

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

- [ ] **Step 3: `cosine` 재수출 계약 고정 — 실패 테스트 → 확인**

  `tests/curate/embed.test.ts`의 첫 describe 아래에 붙인다(import 줄도 `embeddingTextFor` → `cosine, embeddingTextFor`로 고친다):

  ```ts
  describe("cosine", () => {
    it("논문 임베딩의 cosineSimilarity를 그대로 쓴다 — 같은 벡터 1·직교 0·반대 -1", () => {
      expect(cosine([1, 2, 3], [1, 2, 3])).toBeCloseTo(1, 6);
      expect(cosine([1, 0], [0, 1])).toBeCloseTo(0, 6);
      expect(cosine([1, 0], [-1, 0])).toBeCloseTo(-1, 6);
    });

    it("영벡터는 0(0 나누기 없음)", () => {
      expect(cosine([0, 0], [1, 1])).toBe(0);
    });
  });
  ```

  실행: `npx vitest run --maxWorkers=4 tests/curate/embed.test.ts` — Step 2에서 재수출을 이미 넣었으면 바로 통과한다(기대 `Tests  5 passed`). 재수출 줄을 빠뜨렸다면 `cosine is not a function` 또는 `No "cosine" export is defined on the "@/curate/embed" mock`류 오류가 먼저 난다 — 그때 Step 2의 `export { cosineSimilarity as cosine } ...` 줄을 추가한다.

  커밋:

  ```bash
  git add tests/curate/embed.test.ts
  git commit -F <메시지파일>
  ```

  ```
  test(curate): cosine 재수출 계약 — 후보 문턱 판정이 논문 임베딩과 같은 계산임을 못박는다

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

- [ ] **Step 4: `refreshMethodEmbedding` — missing / updated / unchanged(PGlite)**

  `tests/curate/embed.test.ts`에 세 번째 describe를 붙인다. 파일 맨 위 import를 아래로 교체한다:

  ```ts
  import { describe, it, expect, vi } from "vitest";
  import { and, eq } from "drizzle-orm";
  import { createTestDb } from "../helpers/db";
  import { entitySections, methodEmbeddings, methods } from "@/db/schema";
  import { cosine, embeddingTextFor, refreshMethodEmbedding } from "@/curate/embed";
  ```

  그리고 파일 끝에 추가:

  ```ts
  describe("refreshMethodEmbedding", () => {
    // 결정적 목 — 텍스트 길이로 벡터를 만든다(같은 텍스트 → 같은 벡터). 실 Ollama는 러너만 부른다.
    const makeEmbed = () => vi.fn(async (t: string) => [t.length, 1, 0]);

    it("개념이 없으면 missing — embed를 부르지 않는다", async () => {
      const db = await createTestDb();
      const embed = makeEmbed();
      expect(await refreshMethodEmbedding(db, "00000000-0000-0000-0000-000000000000", { embed })).toBe("missing");
      expect(embed).not.toHaveBeenCalled();
    });

    it("임베딩 행이 없으면 updated — 이름 + 정의 절을 임베딩해 upsert한다", async () => {
      const db = await createTestDb();
      const [m] = await db.insert(methods).values({ name: "MLA", slug: "mla", description: "CWC 한 줄" }).returning();
      await db.insert(entitySections).values({
        entityKind: "method", entityId: m.id, sectionKey: "definition",
        text: "KV 캐시를 잠재 벡터로 압축한다.", actor: "llm",
      });
      const embed = makeEmbed();

      expect(await refreshMethodEmbedding(db, m.id, { embed })).toBe("updated");

      const expectedText = embeddingTextFor({ name: "MLA", description: "CWC 한 줄", definition: "KV 캐시를 잠재 벡터로 압축한다." });
      expect(embed).toHaveBeenCalledWith(expectedText); // 정의 절이 CWC description을 이긴다
      const [row] = await db.select().from(methodEmbeddings).where(eq(methodEmbeddings.methodId, m.id));
      expect(row.vector).toEqual([expectedText.length, 1, 0]);
      expect(row.model).toBe("mxbai-embed-large");
      expect(row.textHash).toHaveLength(64); // sha256 hex
      expect(row.updatedAt).toBeInstanceOf(Date);
    });

    it("텍스트가 그대로면 unchanged — embed 재호출 없음(해시 비교)", async () => {
      const db = await createTestDb();
      const [m] = await db.insert(methods).values({ name: "MLA", slug: "mla", description: "CWC 한 줄" }).returning();
      const embed = makeEmbed();
      expect(await refreshMethodEmbedding(db, m.id, { embed })).toBe("updated");
      expect(await refreshMethodEmbedding(db, m.id, { embed })).toBe("unchanged");
      expect(embed).toHaveBeenCalledTimes(1);
    });

    it("정의 절이 바뀌면 해시가 달라져 updated — 벡터를 덮어쓴다", async () => {
      const db = await createTestDb();
      const [m] = await db.insert(methods).values({ name: "MLA", slug: "mla", description: null }).returning();
      const embed = makeEmbed();
      expect(await refreshMethodEmbedding(db, m.id, { embed })).toBe("updated");
      const [before] = await db.select().from(methodEmbeddings).where(eq(methodEmbeddings.methodId, m.id));

      await db.insert(entitySections).values({
        entityKind: "method", entityId: m.id, sectionKey: "definition",
        text: "나중에 붙은 정의 절.", actor: "llm",
      });
      expect(await refreshMethodEmbedding(db, m.id, { embed })).toBe("updated");

      const [after] = await db.select().from(methodEmbeddings).where(eq(methodEmbeddings.methodId, m.id));
      expect(after.textHash).not.toBe(before.textHash);
      expect(after.vector).not.toEqual(before.vector);
      expect(embed).toHaveBeenCalledTimes(2);
      // 행은 하나만 남는다(upsert — method_id가 pk)
      expect(await db.select().from(methodEmbeddings).where(eq(methodEmbeddings.methodId, m.id))).toHaveLength(1);
    });

    it("다른 kind의 definition 절은 섞이지 않는다(entity_sections는 다형·FK 없음)", async () => {
      const db = await createTestDb();
      const [m] = await db.insert(methods).values({ name: "MLA", slug: "mla", description: null }).returning();
      await db.insert(entitySections).values({
        entityKind: "task", entityId: m.id, sectionKey: "definition", text: "분야 쪽 정의", actor: "llm",
      });
      const embed = makeEmbed();
      expect(await refreshMethodEmbedding(db, m.id, { embed })).toBe("updated");
      expect(embed).toHaveBeenCalledWith("MLA");
      expect(
        await db.select().from(entitySections).where(and(eq(entitySections.entityKind, "task"), eq(entitySections.entityId, m.id))),
      ).toHaveLength(1); // 남의 절은 건드리지 않는다
    });
  });
  ```

  실행: `npx vitest run --maxWorkers=4 tests/curate/embed.test.ts` → 기대(실패) `TypeError: refreshMethodEmbedding is not a function` 또는 `"refreshMethodEmbedding" is not exported by "src/curate/embed.ts"`.

  구현 — `src/curate/embed.ts` 끝에 추가:

  ```ts
  /** 임베딩 입력 텍스트의 sha256(hex). 재임베딩 여부를 가르는 유일한 잣대. */
  function textHashOf(text: string): string {
    return createHash("sha256").update(text).digest("hex");
  }

  /**
   * 개념 하나의 임베딩을 최신으로 만든다.
   *
   * - `missing` = 그 개념 행이 없다(병합·삭제 경합) — 호출자는 조용히 넘어간다.
   * - `unchanged` = 입력 텍스트 해시가 같다 — **embed를 부르지 않는다**(전수 스캔을 싸게 만드는 지점).
   * - `updated` = 임베딩해서 upsert했다.
   *
   * status는 보지 않는다 — 활성 개념만 훑는 것은 호출자(T7 runCurate)의 판단이고, 여기는
   * "이 개념의 벡터를 맞춰라"는 원자 기계다(merge-method.ts가 트리거를 모르는 것과 같은 층 나눔).
   */
  export async function refreshMethodEmbedding(
    db: Db,
    methodId: string,
    deps: { embed: (t: string) => Promise<number[]> },
  ): Promise<"updated" | "unchanged" | "missing"> {
    const [m] = await db.select().from(methods).where(eq(methods.id, methodId));
    if (!m) return "missing";

    // entity_sections는 다형(kind 없는 select는 다른 kind와 섞일 위험)이라 직접 select하지 않고
    // 단일 진입점 loadEntitySections를 거친다(entity-description.ts 헤더의 모듈 계약 · R17).
    // 호출 1편이라 배열 인자(`[methodId]`)를 쓰는 비용은 없다 — candidates.ts collectCandidates가
    // 여러 개념을 한 번에 로드하는 것과 같은 함수, 다른 크기의 입력일 뿐이다.
    const sections = await loadEntitySections(db, "method", [methodId]);
    const definition = sections.get(methodId)?.definition?.text ?? null;

    const text = embeddingTextFor({ name: m.name, description: m.description, definition });
    const textHash = textHashOf(text);

    const [existing] = await db.select().from(methodEmbeddings).where(eq(methodEmbeddings.methodId, methodId));
    if (existing?.textHash === textHash) return "unchanged";

    const vector = await deps.embed(text);
    // 모델 이름의 원천은 embed 구현과 같은 환경변수다(ingest/steps.ts:238과 같은 식).
    const model = process.env.OLLAMA_EMBED_MODEL ?? "mxbai-embed-large";
    // ⚠ defaultNow()는 insert 전용 — upsert의 update 쪽은 손으로 채워야 실제로 갱신된다
    // (이 리포의 알려진 함정: schema.ts entity_sections updatedAt 주석).
    const updatedAt = new Date();
    await db
      .insert(methodEmbeddings)
      .values({ methodId, model, vector, textHash, updatedAt })
      .onConflictDoUpdate({ target: methodEmbeddings.methodId, set: { model, vector, textHash, updatedAt } });
    return "updated";
  }
  ```

  재실행: `npx vitest run --maxWorkers=4 tests/curate/embed.test.ts` → 기대 `Tests  10 passed`.

  커밋:

  ```bash
  git add src/curate/embed.ts tests/curate/embed.test.ts
  git commit -F <메시지파일>
  ```

  ```
  feat(curate): refreshMethodEmbedding — text_hash 비교로 재임베딩을 아끼는 개념 벡터 upsert

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

- [ ] **Step 5: `collectCandidates` 골격 — fresh·single(since 경계·중복 제거)**

  `tests/curate/candidates.test.ts`를 새로 만든다:

  ```ts
  import { describe, it, expect } from "vitest";
  import { createTestDb, type TestDb } from "../helpers/db";
  import { entitySections, methodEmbeddings, methods, paperMethods, papers } from "@/db/schema";
  import { CURATE_BATCH_MAX, CURATE_PAIR_MIN_SIM, CURATE_PAPERS_PER_CANDIDATE, collectCandidates } from "@/curate/candidates";

  /** 개념 한 개 + 링크 n편. 링크 수가 후보 분류(single)와 paperCount의 유일한 재료다. */
  async function seedConcept(
    db: TestDb,
    opts: { slug: string; name?: string; createdAt?: Date; links?: number; status?: "active" | "merged" | "discarded"; origin?: "cwc" | "promoted" | "auto"; description?: string | null },
  ): Promise<string> {
    const [m] = await db
      .insert(methods)
      .values({
        name: opts.name ?? opts.slug,
        slug: opts.slug,
        description: opts.description ?? null,
        origin: opts.origin ?? "cwc",
        status: opts.status ?? "active",
        ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
      })
      .returning();
    for (let i = 0; i < (opts.links ?? 0); i++) {
      const [p] = await db.insert(papers).values({ title: `${opts.slug}-p${i}`, status: "ready" }).returning();
      await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id, source: "note" });
    }
    return m.id;
  }

  const OLD = new Date("2026-09-01T00:00:00Z");
  const SINCE = new Date("2026-09-10T00:00:00Z");
  const NEW = new Date("2026-09-15T00:00:00Z");

  describe("collectCandidates — fresh·single", () => {
    it("since=null(첫 큐레이션)이면 fresh는 비어 있다 — created_at이 0049 적용 시각이라 '새로움'이 아니다(R4)", async () => {
      const db = await createTestDb();
      await seedConcept(db, { slug: "old-one", createdAt: OLD, links: 2 });
      await seedConcept(db, { slug: "new-one", createdAt: NEW, links: 1 });

      const c = await collectCandidates(db, null);
      expect(c.fresh).toEqual([]);
      // 첫 회차에도 single·pairs는 그대로 돈다(정리할 거리는 이 둘이 낸다).
      expect(c.single.map((x) => x.slug)).toEqual(["new-one"]);
    });

    it("since 이후 생성분만 fresh — since와 같은 시각은 제외(엄격 초과)", async () => {
      const db = await createTestDb();
      await seedConcept(db, { slug: "old-one", createdAt: OLD, links: 2 });
      await seedConcept(db, { slug: "on-since", createdAt: SINCE, links: 2 });
      await seedConcept(db, { slug: "new-one", createdAt: NEW, links: 2 });

      const c = await collectCandidates(db, SINCE);
      expect(c.fresh.map((x) => x.slug)).toEqual(["new-one"]);
    });

    it("single = 링크 정확히 1편 — 0편·2편은 아니다(slug 오름차순)", async () => {
      const db = await createTestDb();
      await seedConcept(db, { slug: "zero", createdAt: OLD, links: 0 });
      await seedConcept(db, { slug: "b-one", createdAt: OLD, links: 1 });
      await seedConcept(db, { slug: "a-one", createdAt: OLD, links: 1 });
      await seedConcept(db, { slug: "two", createdAt: OLD, links: 2 });

      const c = await collectCandidates(db, SINCE);
      expect(c.single.map((x) => x.slug)).toEqual(["a-one", "b-one"]);
      expect(c.fresh).toHaveLength(0);
    });

    it("fresh에 이미 든 개념은 single에 다시 싣지 않는다(상한 두 칸·프롬프트 중복 방지)", async () => {
      const db = await createTestDb();
      await seedConcept(db, { slug: "brand-new", createdAt: NEW, links: 1 });
      await seedConcept(db, { slug: "old-single", createdAt: OLD, links: 1 });

      const c = await collectCandidates(db, SINCE);
      expect(c.fresh.map((x) => x.slug)).toEqual(["brand-new"]);
      expect(c.single.map((x) => x.slug)).toEqual(["old-single"]);
    });

    it("카드에는 근거 논문이 최신순 ≤10편 실리고 paperCount는 자르기 전 전체 수다", async () => {
      const db = await createTestDb();
      const id = await seedConcept(db, { slug: "big", createdAt: NEW, links: 0 });
      // 논문 12편 — createdAt을 1일씩 벌려 최신순을 결정적으로 만든다(paper_methods에는 시각이 없다).
      for (let i = 1; i <= 12; i++) {
        const [p] = await db
          .insert(papers)
          .values({ title: `p${String(i).padStart(2, "0")}`, status: "ready", createdAt: new Date(`2026-09-${String(i).padStart(2, "0")}T00:00:00Z`) })
          .returning();
        await db.insert(paperMethods).values({ paperId: p.id, methodId: id, source: "note" });
      }

      const c = await collectCandidates(db, SINCE);
      const card = c.fresh.find((x) => x.slug === "big")!;
      expect(card.paperCount).toBe(12); // 상한 이전의 전체 링크 수
      expect(card.papers).toHaveLength(CURATE_PAPERS_PER_CANDIDATE);
      expect(card.papers.map((p) => p.title)).toEqual(["p12", "p11", "p10", "p09", "p08", "p07", "p06", "p05", "p04", "p03"]);
      expect(card.papers[0].id).toEqual(expect.any(String)); // split 제안의 paperIds 근거(T5)
    });

    it("카드에는 paperCount·origin·정의 절(없으면 CWC description)이 실린다", async () => {
      const db = await createTestDb();
      const withSection = await seedConcept(db, { slug: "with-section", createdAt: NEW, links: 3, origin: "promoted", description: "CWC 한 줄" });
      await db.insert(entitySections).values({
        entityKind: "method", entityId: withSection, sectionKey: "definition", text: "우리 층 정의", actor: "llm",
      });
      await seedConcept(db, { slug: "cwc-only", createdAt: NEW, links: 1, description: "CWC 한 줄" });
      await seedConcept(db, { slug: "empty", createdAt: NEW, links: 0 });

      const c = await collectCandidates(db, SINCE);
      const byslug = new Map(c.fresh.map((x) => [x.slug, x]));
      expect(byslug.get("with-section")).toMatchObject({ paperCount: 3, origin: "promoted", definition: "우리 층 정의" });
      expect(byslug.get("cwc-only")).toMatchObject({ paperCount: 1, definition: "CWC 한 줄" });
      expect(byslug.get("empty")).toMatchObject({ paperCount: 0, definition: null, papers: [] });
      // 같은 시각에 심은 논문들이라 순서는 못박지 않고 집합만 본다(위 테스트가 최신순을 맡는다).
      expect(byslug.get("with-section")!.papers.map((p) => p.title).sort()).toEqual(["with-section-p0", "with-section-p1", "with-section-p2"]);
    });

    it("merged·discarded 개념은 어느 목록에도 없다", async () => {
      const db = await createTestDb();
      await seedConcept(db, { slug: "gone-merged", createdAt: NEW, links: 1, status: "merged" });
      await seedConcept(db, { slug: "gone-discarded", createdAt: NEW, links: 1, status: "discarded" });
      await seedConcept(db, { slug: "alive", createdAt: NEW, links: 1 });

      const c = await collectCandidates(db, SINCE);
      expect(c.fresh.map((x) => x.slug)).toEqual(["alive"]);
      expect(c.single).toHaveLength(0);
      expect(c.pairs).toHaveLength(0);
    });

    it("상수는 스펙 §3.1의 정본 값", () => {
      expect(CURATE_PAIR_MIN_SIM).toBe(0.86);
      expect(CURATE_BATCH_MAX).toBe(30);
    });
  });
  ```

  실행: `npx vitest run --maxWorkers=4 tests/curate/candidates.test.ts` → 기대(실패) `Failed to resolve import "@/curate/candidates" from "tests/curate/candidates.test.ts"`.

  구현 — `src/curate/candidates.ts`를 만든다(이 스텝에서는 `pairs`를 빈 배열로 두고 Step 6에서 채운다):

  ```ts
  // 큐레이션 후보 선별 — LLM 앞의 **규칙 층**(스펙 §3.1). 개념 147개를 통째로 프롬프트에 넣지 않고
  // "정리할 이유가 있는" 것만 골라 회차당 호출을 1회로 묶는다. 세 갈래:
  //   (a) fresh  = 지난 회차(since) 이후 생긴 개념 — 자동 승인이 만든 것들이라 제일 거칠다
  //   (b) single = 논문 1편에만 붙은 개념 — 파편·오타·너무 좁은 개념의 온상
  //   (c) pairs  = 임베딩이 가까운 쌍 — 규칙 dedup(이름 토큰)이 못 잡는 "다른 이름 같은 개념"
  // 후보 0이면 호출도 0이다(§3.1 마지막 줄) — 그 판정은 호출자(T7 runCurate)가 이 결과의 합으로 한다.
  import { desc, eq, inArray } from "drizzle-orm";
  import { methodEmbeddings, methods, paperMethods, papers } from "@/db/schema";
  import type { Db } from "@/db/client";
  import { descriptionFromSections, loadEntitySections } from "@/classify/entity-description";
  import { cosine } from "./embed";

  /** 쌍 후보의 코사인 문턱(스펙 §3.1). 이 값 **이상**이면 후보다(경계 포함). */
  export const CURATE_PAIR_MIN_SIM = 0.86;
  /** 한 회차 프롬프트에 싣는 후보(개념 + 쌍) 합산 상한(스펙 §3.1). */
  export const CURATE_BATCH_MAX = 30;
  /**
   * 후보 카드 하나에 싣는 근거 논문 수 상한(코디네이터 판정 R3).
   * 프롬프트가 split 제안의 `paperIds`를 지어내지 않으려면 실제 링크 논문을 보여줘야 하는데, 링크가
   * 수십 편인 개념까지 전부 실으면 후보 30장 프롬프트가 폭발한다. 10편이면 "이 개념이 두 갈래로
   * 갈리는가"를 보기에 충분하고, 전체 규모는 `paperCount`가 따로 말해 준다.
   */
  export const CURATE_PAPERS_PER_CANDIDATE = 10;

  export type CandidateConcept = {
    id: string;
    slug: string;
    name: string;
    origin: string;
    paperCount: number;
    definition: string | null;
    /** 근거 논문(최신순 ≤ CURATE_PAPERS_PER_CANDIDATE) — T5 split 제안의 paperIds가 여기서만 나온다. */
    papers: { id: string; title: string | null }[];
  };

  export type CurateCandidates = {
    fresh: CandidateConcept[];
    single: CandidateConcept[];
    pairs: { a: CandidateConcept; b: CandidateConcept; sim: number }[];
  };

  /**
   * 활성 개념에서 세 갈래 후보를 뽑아 상한 `CURATE_BATCH_MAX`까지 채운다.
   *
   * `since` = 지난 성공 큐레이션 시각(`job_runs`의 마지막 curate ok).
   *
   * ⚠ `since === null`(첫 큐레이션)이면 **fresh는 빈 배열**이다(코디네이터 판정 R4). 기존 147개념의
   * `created_at`은 백필 근거가 없어 0049 적용 시각을 통째로 받으므로, "전부 fresh"로 읽으면 첫 회차가
   * 이주 시각이라는 사실만으로 카탈로그 전체를 새 개념으로 신고하게 된다(상한 30을 의미 없는 후보로
   * 채우고, 정작 수확이 되는 쌍·단일을 밀어낸다). 첫 회차는 single·pairs만으로 돈다 — fresh는
   * **이 배포 이후 실제로 생긴** 개념부터 의미를 갖는다.
   *
   * 상한을 **쌍부터** 채우는 이유: 병합은 자동 적용이 허용된(되돌릴 수 있는) 유일한 큰 수확이라
   * 회차당 기대 수확이 가장 크다. fresh·single은 이번에 잘려도 다음 회차에 같은 조건으로 다시 뽑힌다
   * (fresh는 since가 실패 회차에는 전진하지 않고, single은 링크가 늘기 전까지 계속 single이다).
   */
  export async function collectCandidates(db: Db, since: Date | null): Promise<CurateCandidates> {
    const rows = await db
      .select({
        id: methods.id,
        slug: methods.slug,
        name: methods.name,
        origin: methods.origin,
        description: methods.description,
        createdAt: methods.createdAt,
      })
      .from(methods)
      .where(eq(methods.status, "active"));
    if (rows.length === 0) return { fresh: [], single: [], pairs: [] };

    // 절은 반드시 단일 진입점을 거친다(entity-description.ts 모듈 계약 — 다형 저장소라 kind 필터가
    // 참조 무결성 자체다). 후보 카드의 본문은 화면과 같은 해석("우리 층 우선, 없으면 CWC")을 쓴다.
    const sections = await loadEntitySections(db, "method", rows.map((r) => r.id));

    // 링크를 한 번에 가져와 개수와 근거 논문을 같이 만든다(개념마다 조회하면 N+1). 정렬은 DB에서
    // 한 번만 — `papers.createdAt` 내림차순이 "최신순"의 유일한 좌표다(paper_methods에 시각이 없다).
    const linkRows = await db
      .select({ methodId: paperMethods.methodId, paperId: papers.id, title: papers.title })
      .from(paperMethods)
      .innerJoin(papers, eq(papers.id, paperMethods.paperId))
      .orderBy(desc(papers.createdAt), papers.id);

    const countByMethod = new Map<string, number>();
    const papersByMethod = new Map<string, { id: string; title: string | null }[]>();
    for (const l of linkRows) {
      countByMethod.set(l.methodId, (countByMethod.get(l.methodId) ?? 0) + 1); // 상한 이전의 전체 수
      const list = papersByMethod.get(l.methodId) ?? [];
      if (list.length < CURATE_PAPERS_PER_CANDIDATE) list.push({ id: l.paperId, title: l.title });
      papersByMethod.set(l.methodId, list);
    }

    const byId = new Map<string, CandidateConcept>();
    for (const r of rows) {
      byId.set(r.id, {
        id: r.id,
        slug: r.slug,
        name: r.name,
        origin: r.origin,
        paperCount: countByMethod.get(r.id) ?? 0,
        definition: descriptionFromSections({ description: r.description }, sections.get(r.id)).text,
        papers: papersByMethod.get(r.id) ?? [],
      });
    }

    // 첫 회차(since=null)는 fresh를 아예 내지 않는다 — 위 도크의 R4. "전부"가 아니라 "없음"인 쪽이
    // 옳은 이유: 이 갈래가 답하려는 질문은 "지난 회차 이후 **생긴** 것"인데 첫 회차에는 그 답이 없다.
    const fresh: CandidateConcept[] =
      since === null
        ? [] // 위 타입 주석이 없으면 빈 배열이 never[]로 추론돼 아래 map·slice가 유니온에서 막힌다
        : rows
            .filter((r) => r.createdAt > since)
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.slug.localeCompare(b.slug))
            .map((r) => byId.get(r.id)!);

    // fresh에 이미 든 개념은 single에서 뺀다 — 새 개념은 거의 항상 링크가 1편이라 빼지 않으면
    // single이 fresh의 사본이 되고 상한 30을 두 번 먹는다.
    const freshIds = new Set(fresh.map((c) => c.id));
    const single = rows
      .filter((r) => !freshIds.has(r.id) && (countByMethod.get(r.id) ?? 0) === 1)
      .map((r) => byId.get(r.id)!)
      .sort((a, b) => a.slug.localeCompare(b.slug));

    const pairs: CurateCandidates["pairs"] = [];

    // 상한은 쌍 → fresh → single 순으로 먹는다(위 도크의 이유).
    let budget = CURATE_BATCH_MAX;
    const cappedPairs = pairs.slice(0, budget);
    budget -= cappedPairs.length;
    const cappedFresh = fresh.slice(0, budget);
    budget -= cappedFresh.length;
    const cappedSingle = single.slice(0, budget);

    return { fresh: cappedFresh, single: cappedSingle, pairs: cappedPairs };
  }
  ```

  ⚠ 이 스텝에서는 `inArray`·`methodEmbeddings`·`cosine` import를 **빼 둔다**(Step 6에서 쓸 때 추가). 즉 위 코드의 import 세 줄을 아래로 줄여 쓴다 — tsconfig에 `noUnusedLocals`가 없어 `tsc`는 통과하지만, 안 쓰는 import는 lint(`next lint`의 `@typescript-eslint/no-unused-vars`)가 잡고 리뷰에서도 잡음이 된다.

  ```ts
  import { desc, eq } from "drizzle-orm";
  import { methods, paperMethods, papers } from "@/db/schema";
  import type { Db } from "@/db/client";
  import { descriptionFromSections, loadEntitySections } from "@/classify/entity-description";
  ```

  재실행: `npx vitest run --maxWorkers=4 tests/curate/candidates.test.ts` → 기대 `Tests  8 passed`.

  커밋:

  ```bash
  git add src/curate/candidates.ts tests/curate/candidates.test.ts
  git commit -F <메시지파일>
  ```

  ```
  feat(curate): collectCandidates fresh·single — 지난 회차 이후 새 개념 · 논문 1편 개념(스펙 §3.1 a·b) + 근거 논문 최신순 10편(R3)

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

- [ ] **Step 6: 임베딩 이웃 쌍 — 문턱 0.86(경계 포함)·중복 제거·유사도 내림차순**

  `tests/curate/candidates.test.ts` 끝에 붙인다(상단 import에 `methodEmbeddings`가 이미 있다):

  ```ts
  describe("collectCandidates — 임베딩 이웃 쌍", () => {
    // 문턱을 fp 오차 없이 밟는 벡터: cosine([1,0,0], [T, sqrt(1-T²), 0]) === T 가 IEEE754에서 정확히 성립한다
    // (node 실측). 나머지 값은 X 기준 0.8557(문턱 아래)·0.99995(맨 위)로 여유를 둔다.
    const X = [1, 0, 0];
    const Y = [CURATE_PAIR_MIN_SIM, Math.sqrt(1 - CURATE_PAIR_MIN_SIM ** 2), 0]; // X와 정확히 0.86
    const W = [1, 0.01, 0]; // X와 0.99995 · Y와 0.86506
    const Q = [43, 0, 26]; // X와 0.85573 · Y와 0.73593 · W와 0.85569 — 전부 문턱 아래

    async function seedVec(db: TestDb, slug: string, vector: number[], opts: { links?: number; createdAt?: Date; status?: "active" | "merged" | "discarded" } = {}) {
      const id = await seedConcept(db, { slug, createdAt: opts.createdAt ?? OLD, links: opts.links ?? 2, status: opts.status });
      await db.insert(methodEmbeddings).values({ methodId: id, model: "test-embed", vector, textHash: `h-${slug}`, updatedAt: OLD });
      return id;
    }

    it("문턱 0.86은 경계 포함 — 아래는 빠지고, 쌍은 유사도 내림차순", async () => {
      const db = await createTestDb();
      await seedVec(db, "x", X);
      await seedVec(db, "y", Y);
      await seedVec(db, "w", W);
      await seedVec(db, "q", Q);

      const c = await collectCandidates(db, SINCE);
      expect(c.pairs.map((p) => [p.a.slug, p.b.slug])).toEqual([
        ["w", "x"], // 0.99995
        ["w", "y"], // 0.86506
        ["x", "y"], // 0.86 — 경계 포함
      ]);
      expect(c.pairs[2].sim).toBe(CURATE_PAIR_MIN_SIM);
      expect(c.pairs.flatMap((p) => [p.a.slug, p.b.slug])).not.toContain("q");
    });

    it("쌍은 무방향 — (a,b)와 (b,a)를 두 번 싣지 않는다", async () => {
      const db = await createTestDb();
      await seedVec(db, "x", X);
      await seedVec(db, "y", Y);

      const c = await collectCandidates(db, SINCE);
      expect(c.pairs).toHaveLength(1);
      expect(c.pairs[0].a.slug < c.pairs[0].b.slug || c.pairs[0].a.id < c.pairs[0].b.id).toBe(true);
    });

    it("merged·discarded 개념의 임베딩 행은 쌍에 끼지 않는다", async () => {
      const db = await createTestDb();
      await seedVec(db, "x", X);
      await seedVec(db, "dead", X, { status: "merged" });
      await seedVec(db, "dropped", X, { status: "discarded" });

      const c = await collectCandidates(db, SINCE);
      expect(c.pairs).toHaveLength(0);
    });

    it("임베딩이 없는 개념은 쌍 후보가 아니다(fresh·single에는 여전히 뜬다)", async () => {
      const db = await createTestDb();
      await seedVec(db, "x", X);
      await seedConcept(db, { slug: "no-vec", createdAt: NEW, links: 1 });

      const c = await collectCandidates(db, SINCE);
      expect(c.pairs).toHaveLength(0);
      expect(c.fresh.map((f) => f.slug)).toEqual(["no-vec"]);
    });
  });
  ```

  실행: `npx vitest run --maxWorkers=4 tests/curate/candidates.test.ts` → 기대(실패) 첫 케이스에서 `expected [] to deeply equal [ [ 'w', 'x' ], … ]`.

  구현 — `src/curate/candidates.ts`를 고친다.

  ① import 두 줄을 Step 5의 축약형에서 원형으로 되돌린다(`linkRows` 쿼리가 쓰는 `desc(papers.createdAt)`·`papers`를 다시 들여온다 — `count`는 이 파일 어디서도 쓰지 않으니 넣지 않는다):

  ```ts
  import { desc, eq, inArray } from "drizzle-orm";
  import { methodEmbeddings, methods, paperMethods, papers } from "@/db/schema";
  ```
  그리고 `import { descriptionFromSections, loadEntitySections } from "@/classify/entity-description";` 아래에 추가:
  ```ts
  import { cosine } from "./embed";
  ```

  ② `const pairs: CurateCandidates["pairs"] = [];` 한 줄을 아래 블록으로 교체한다:

  ```ts
    // 쌍은 활성 개념의 임베딩 전수 비교(브루트포스 JS). 개념 수가 수백이라 O(n²)로 충분하다
    // (topKSimilar의 같은 판단 — pgvector를 들이지 않는 이유도 같다: PGlite 테스트 호환).
    const vecRows = (
      await db
        .select({ methodId: methodEmbeddings.methodId, vector: methodEmbeddings.vector })
        .from(methodEmbeddings)
        .where(inArray(methodEmbeddings.methodId, rows.map((r) => r.id)))
    ).filter((v) => byId.has(v.methodId)); // 활성 개념만 — merged·discarded의 잔존 벡터를 배제

    const pairs: CurateCandidates["pairs"] = [];
    for (let i = 0; i < vecRows.length; i++) {
      for (let j = i + 1; j < vecRows.length; j++) {
        const sim = cosine(vecRows[i].vector, vecRows[j].vector);
        if (sim < CURATE_PAIR_MIN_SIM) continue; // 경계(0.86)는 포함
        // 무방향 쌍의 방향을 id로 고정한다(edges의 orderedPair 관례) — 화면·프롬프트·원장에서
        // 같은 쌍이 두 표기로 갈라지지 않게.
        const [lo, hi] =
          vecRows[i].methodId < vecRows[j].methodId
            ? [vecRows[i].methodId, vecRows[j].methodId]
            : [vecRows[j].methodId, vecRows[i].methodId];
        pairs.push({ a: byId.get(lo)!, b: byId.get(hi)!, sim });
      }
    }
    // 유사도 내림차순(상한을 먹는 순서 = 수확 기대값 순서). 동점은 slug로 갈라 결과를 결정적으로 만든다.
    pairs.sort(
      (p, q) => q.sim - p.sim || p.a.slug.localeCompare(q.a.slug) || p.b.slug.localeCompare(q.b.slug),
    );
  ```

  재실행: `npx vitest run --maxWorkers=4 tests/curate/candidates.test.ts` → 기대 `Tests  12 passed`.

  커밋:

  ```bash
  git add src/curate/candidates.ts tests/curate/candidates.test.ts
  git commit -F <메시지파일>
  ```

  ```
  feat(curate): 임베딩 이웃 쌍 후보 — 코사인 0.86 이상·무방향 중복 제거·유사도 내림차순(스펙 §3.1 c)

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

- [ ] **Step 7: 합산 상한 30 — 쌍 → fresh → single 순으로 채움**

  `tests/curate/candidates.test.ts` 끝에 붙인다:

  ```ts
  describe("collectCandidates — 합산 상한", () => {
    it("쌍이 상한을 넘으면 쌍만 30개(유사도 상위) — fresh·single은 0", async () => {
      const db = await createTestDb();
      // 같은 벡터 9개 → C(9,2)=36쌍이 전부 sim 1
      for (let i = 1; i <= 9; i++) {
        const id = await seedConcept(db, { slug: `dup-${i}`, createdAt: NEW, links: 1 });
        await db.insert(methodEmbeddings).values({ methodId: id, model: "test-embed", vector: [1, 0, 0], textHash: `h-${i}`, updatedAt: OLD });
      }

      const c = await collectCandidates(db, SINCE);
      expect(c.pairs).toHaveLength(CURATE_BATCH_MAX);
      expect(c.fresh).toHaveLength(0);
      expect(c.single).toHaveLength(0);
    });

    it("쌍 → fresh → single 순으로 30칸을 채운다", async () => {
      const db = await createTestDb();
      // 쌍 1개(둘 다 링크 2편·옛날 생성이라 fresh·single 아님)
      for (const slug of ["pair-a", "pair-b"]) {
        const id = await seedConcept(db, { slug, createdAt: OLD, links: 2 });
        await db.insert(methodEmbeddings).values({ methodId: id, model: "test-embed", vector: [1, 0, 0], textHash: `h-${slug}`, updatedAt: OLD });
      }
      // fresh 20개(링크 0편 — single 아님)
      for (let i = 1; i <= 20; i++) await seedConcept(db, { slug: `fresh-${String(i).padStart(2, "0")}`, createdAt: NEW, links: 0 });
      // single 15개(옛날 생성·링크 1편)
      for (let i = 1; i <= 15; i++) await seedConcept(db, { slug: `single-${String(i).padStart(2, "0")}`, createdAt: OLD, links: 1 });

      const c = await collectCandidates(db, SINCE);
      expect(c.pairs).toHaveLength(1);
      expect(c.fresh).toHaveLength(20);
      expect(c.single).toHaveLength(CURATE_BATCH_MAX - 1 - 20); // 9
      expect(c.pairs.length + c.fresh.length + c.single.length).toBe(CURATE_BATCH_MAX);
      // 잘린 single은 slug 오름차순 앞쪽부터 남는다(결정적)
      expect(c.single.map((s) => s.slug)).toEqual(
        ["01", "02", "03", "04", "05", "06", "07", "08", "09"].map((n) => `single-${n}`),
      );
    });

    it("개념이 없으면 세 목록 모두 빈 배열(호출자가 호출 0으로 판단할 재료)", async () => {
      const db = await createTestDb();
      expect(await collectCandidates(db, null)).toEqual({ fresh: [], single: [], pairs: [] });
    });
  });
  ```

  실행: `npx vitest run --maxWorkers=4 tests/curate/candidates.test.ts` — Step 5에서 상한 블록을 이미 넣었으므로 **그대로 통과해야 한다**(기대 `Tests  15 passed`). 실패하면 상한 계산이 `budget` 감산 순서를 지키지 않은 것이다 — `cappedPairs → cappedFresh → cappedSingle` 순서를 확인한다.

  커밋:

  ```bash
  git add tests/curate/candidates.test.ts
  git commit -F <메시지파일>
  ```

  ```
  test(curate): 후보 합산 상한 30 — 쌍 우선·fresh·single 순 채움을 못박는다(스펙 §3.1)

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

- [ ] **Step 8: 전량 검증**

  ```bash
  npx vitest run --maxWorkers=4 tests/curate/embed.test.ts tests/curate/candidates.test.ts tests/embeddings/model.test.ts tests/embeddings/store.test.ts tests/db/schema.test.ts tests/notes/merge-method.test.ts tests/classify/entity-description.test.ts
  npx tsc --noEmit
  ```

  기대: `Test Files  7 passed`(`Tests` 합계에 이 태스크가 더한 25건 포함), tsc 무출력.

  이 태스크는 **기존 어느 테스트도 고치지 않는다**(확인한 트립와이어: `tests/db/schema.test.ts`는 `methods` 컬럼을 전수로 세지 않고 왕복만 본다 · `entity_sections`·`entity_revisions`의 kind 전수 테이블(`entity-kind-tables.ts`)은 새 kind가 없어 무변 · 스냅샷 테스트 없음). 그래도 마지막에 한 번 전량을 돌려 T1 마이그레이션과의 상호작용을 확인한다:

  ```bash
  npx vitest run --maxWorkers=4
  ```

  기대: 실패 0(기존 2635건 + 이 태스크 25건 + T1~T3이 더한 건수).

  커밋 없음(앞 스텝들이 이미 커밋했다). 실패가 남으면 고치고 다음 메시지로 커밋:

  ```
  fix(curate): 전량 검증에서 드러난 <구체 증상> 수리

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

---

### Task 5: 큐레이터 프롬프트·파서·안전장치·적용

스펙 §3.2(판정·적용·안전장치)를 옮긴 태스크. 이 사이클에서 **사람 승인 없이 카탈로그를 바꾸는 유일한 경로**가 여기다(K3 — merge·rename 자동, split·discard 제안). T4가 고른 후보를 프롬프트 1장으로 묶고(`buildCuratePrompt`), LLM 출력을 문지기(`parseCurateOutput`)가 거르고, 안전장치(`userTouched`)가 자동 적용을 제안으로 강등하고, 적용기(`applyCurateDecision`)가 `mergeMethod` 프리미티브를 재사용하면서 `method_revisions` 원장을 남긴다. 실 호출·주기는 T7(`runCurate`), 되돌리기·제안 처리는 T6이 소유한다 — 이 태스크는 **순수 조립 + DB 쓰기**까지다.

> **구현자 제약(skeleton Global Constraints 재기재):** `claude -p`·codex 실행 금지 · 데몬(`scripts/note-run.ts`)·`register-task`·dev 서버 재시작 금지 · 실 네트워크 금지 · 실DB 쓰기 금지(테스트는 PGlite `createTestDb`) · 마이그레이션 **생성도 이 태스크 밖**(0049는 T1 소유 — 여기서는 schema.ts도 고치지 않는다) · `.claude/`·`storage/`·`output/`·`.superpowers/` 커밋 금지 · `git add`는 경로 열거(디렉터리 통째 금지) · 커밋 메시지는 `git commit -F <파일>`(BOM 금지) + 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>` · `docs/ARCHITECTURE.md` 무접촉(T10 소유) · PowerShell `Get/Set-Content`로 소스 편집 금지(Write/Edit 도구만) · 전량 vitest는 `--maxWorkers=4`.
>
> **완료 조건:** `npx tsc --noEmit` 0 오류 · `npx vitest run --maxWorkers=4 tests/curate tests/notes/prompts.test.ts tests/notes/merge-method.test.ts` 전량 초록 · `src/curate/{prompt,parse,guards,apply}.ts` 4파일 + `tests/curate/*.test.ts` 4파일 존재 · `src/notes/prompts.ts` 변경은 **`export` 한 낱말 + 주석**뿐(`git diff --stat src/notes/prompts.ts` → 삽입 ≤ 6줄·삭제 1줄) · 커밋 4개(A prompt · B parse · C guards · D apply) 전부 `git commit -F .superpowers/sdd/2026-09-20-concept-layer/cm-T5-<n>.txt` + 트레일러 · 자리표시자·`TODO` 잔여 0 · `grep -c "export async function collectMergeEvidence" src/curate/apply.ts` → **1**(R11 — T6이 import할 유일한 증거 계산) · `grep -c "mergedIntoId:" src/curate/apply.ts` → **0**(R8 금지 키 — 머리주석이 그 이름을 *금지*로 언급하므로 키 형태로 센다).

**Files:**
- Create: `src/curate/prompt.ts` · `src/curate/parse.ts` · `src/curate/guards.ts` · `src/curate/apply.ts` · `tests/curate/prompt.test.ts` · `tests/curate/parse.test.ts` · `tests/curate/guards.test.ts` · `tests/curate/apply.test.ts`
- Modify: `src/notes/prompts.ts:67`(`const TERM_RULE =` → `export const TERM_RULE =` + 그 위에 export 이유 주석 2줄. **이 파일의 다른 바이트는 건드리지 않는다** — 세 버전 상수·문장 전부 무변)
- Delete: 없음
- Test(수정): 없음. `tests/notes/prompts.test.ts`의 세 버전 핀은 **무접촉**(이 태스크는 A/B/D 프롬프트 문자열을 한 글자도 바꾸지 않는다 — 바꿨다면 그 핀이 빨개지는 것이 정상이고, 그때는 구현이 틀린 것이다).
- 무접촉(읽기만): `src/notes/merge-method.ts` · `src/notes/types.ts`(`extractJson`) · `src/curate/candidates.ts`(T4) · `src/curate/embed.ts`(T4) · `src/db/schema.ts`(T1) · `src/app/**` · `scripts/**`

**Interfaces:**
- Consumes(T1·T4 산출 — 이름·시그니처 그대로. Step 0에서 **코드로** 확인한다):
  - `methodRevisions`(`@/db/schema`) — 컬럼 `id`·`methodId`·`action`·`status`·`actor`·`before`·`after`·`reason`·`evidence`·`revertedBy`·`createdAt`. `METHOD_REVISION_ACTIONS = ["merge","rename","split","discard","revert"]` · `METHOD_REVISION_STATUSES = ["applied","proposed","dismissed","reverted"]` · actor `["llm","user"]`.
  - `methods`(T1 확장) — `origin: "cwc"|"promoted"|"auto"` · `status: "active"|"pending"|"merged"|"discarded"` · `mergedIntoId`.
  - `entitySections`·`entityRevisions`(`@/db/schema`, 기존) — `entityKind`·`entityId`·`sectionKey`·`lockedAt`·`action`.
  - `CandidateConcept = { id; slug; name; origin: string; paperCount: number; definition: string | null; papers: { id: string; title: string | null }[] }` · `CURATE_PAPERS_PER_CANDIDATE = 10` · `CurateCandidates = { fresh: CandidateConcept[]; single: CandidateConcept[]; pairs: { a; b; sim: number }[] }`(`@/curate/candidates`, T4). **R3**: `papers`는 그 개념의 링크 논문 ≤10건(최신순)이고 split의 `paperIds` 근거다 — 프롬프트가 id·제목을 나열하고, 파서가 그 집합 밖 id를 버린다.
  - `mergeMethod(db, fromId, toId): Promise<{ ok: true } | { ok: false; error: string }>`(`@/notes/merge-method`, 기존 — 링크 재지정·절 이관(to 우선)·이력 전량 이관·alias 흡수·`status='merged'`. T2가 `mergedIntoId=to`를 추가한다).
  - `extractJson(raw: string): unknown`(`@/notes/types`, 기존 — 코드펜스·전후 잡담 허용 + 유효하지 않은 이스케이프 관용 재시도. **지역 복제 금지**: 이 함수의 export 이유가 정확히 "펜스·이스케이프 규칙이 두 벌이 되지 않게"다).
  - `createTestDb()`·`TestDb`(`tests/helpers/db.ts`).
- Produces(T6·T7·T9가 쓴다):
  - `export const CURATE_DEFINITION_CHARS = 200` · `export function buildCuratePrompt(c: CurateCandidates): string` — `src/curate/prompt.ts`.
  - `export type CurateDecision = { merge: {from: string; to: string; reason: string}[]; rename: {id: string; name: string; aliases: string[]; reason: string}[]; split: {id: string; into: {name: string; paperIds: string[]}[]; reason: string}[]; discard: {id: string; reason: string}[] }` · `export function parseCurateOutput(raw: string, knownIds: Set<string>, knownPaperIds: Set<string>): CurateDecision` — `src/curate/parse.ts`. **R3**: 셋째 인자는 이번 회차 후보의 `papers[].id` 합집합(T7이 만든다) — split `into[].paperIds`의 어휘다.
  - `export async function userTouched(db: Db, methodId: string): Promise<boolean>` — `src/curate/guards.ts`.
  - `export type CurateApplyReport = { merged: number; renamed: number; proposed: number; skipped: { id: string; why: string }[] }` · `export async function applyCurateDecision(db: Db, d: CurateDecision): Promise<CurateApplyReport>` — `src/curate/apply.ts`. `why` 어휘는 4개 고정: `"round_duplicate"` · `"missing"` · `"rename_noop"` · `` `merge_failed:${mergeMethod의 error}` ``.
  - `export async function collectMergeEvidence(db: Db, fromId: string, toId: string): Promise<{ paperIds: string[]; sectionKeys: string[]; aliasesAdded: string[] }>` — `src/curate/apply.ts`. **R11: 이 계산은 리포에 한 벌뿐이다** — 이 태스크의 자동 병합 경로가 자기 트랜잭션 안에서 이 함수를 부르고, T6 `applyProposal`의 merge 갈래는 `import { collectMergeEvidence } from "./apply";`로 같은 함수를 쓴다(지역 사본 금지). 첫 인자는 `Db`이고 드리즐 **트랜잭션 핸들(`tx`)도 그대로 받는다** — `src/db/client.ts`의 `export type Db = PgDatabase<PgQueryResultHKT, typeof schema>`이고 `PgTransaction`이 `PgDatabase`의 하위형이라, `mergeMethod(tx, …)`와 같은 방식으로 넘긴다. 담는 것은 **실제로 이관될 것만**(merge-method.ts 본문과 대칭): from 링크 − to 기존 링크 · from 절 키 − to 절 키 · `{from.slug, from.name, …from.aliases}` − to.aliases. `to`가 없거나 이미 `merged`인지는 이 함수가 판정하지 않는다 — 호출부가 `mergeMethod`의 거절(`"to가 병합된 dead target"`)로 받는다(반환형에 `null`이 없는 이유. T6 `applyProposal`은 그 판정을 자기 쪽 409로 하고 이 함수에서는 증거만 받는다). 반환형에는 이름을 준다: `export type MergeEvidence = { paperIds: string[]; sectionKeys: string[]; aliasesAdded: string[] }`(T6이 import해 쓸 수 있게 — 구조는 R11 그대로).
  - `export const TERM_RULE`(`@/notes/prompts` — 기존 상수의 노출. 값·문장 무변).
  - **`method_revisions` 행의 payload 계약 — 정본은 skeleton 판정 R8(+R19)이다.** 이 태스크는 그 형상을 **쓰는 쪽**이고(T6 R1의 제안 적용·T9 타임라인이 읽는다), 아래 목록이 R8과 달라 보이면 **R8을 따르고 이 문단을 고친다**:
    - merge **applied**: `methodId = from` · `before = { fromName, fromSlug, toName }` · `after = { to: <to id>, toName }` · `evidence = { paperIds, sectionKeys, aliasesAdded }`.
    - merge **proposed**(강등): `before`·`after`는 applied와 **같은 모양**(강등은 지연이지 다른 동작이 아니다 — T6 `applyProposal`이 `mergeMethod(methodId, after.to)`로 재계산 없이 적용한다) · `evidence = { guard }`.
    - rename applied/proposed: `before = { name, aliases }` · `after = { name, aliases }` · `evidence`는 `{}`(applied) / `{ guard }`(proposed).
    - split 제안: `after = { into: [{name, paperIds}] }`. discard 제안: `after = {}` — 무엇을 하려는지는 `action`이, 왜는 `reason`이 든다(`{ status: "discarded" }`를 적으면 R8과 형상이 갈린다).
    - `after.mergedIntoId`는 **금지된 키**다(R8) — 병합 대상 이름이 필요한 화면은 `after.toName`을 읽는다.
    - 강등 사유 `evidence.guard`(`"user_touched" | "cwc_pair"`)는 **유지**한다(R15의 소비처가 둘: T6 `listProposals`가 `ProposalRow.guard`로 select하고, T7 제안 카드가 그 값으로 "사용자가 손댄 개념이라 제안으로" / "CWC 개념끼리라 제안으로"를 쓴다).
- 이 태스크가 **만들지 않는 것**(경계): 버전 상수(`CURATE_PROMPT_VERSION` 따위 — 큐레이터에는 "버전이 올랐으니 다시 묻는다"는 게이트가 없다. 후보는 지난 큐레이션 이후로만 정해진다) · 되돌리기(`revert.ts` T6) · 제안 적용/무시(`proposals.ts` T6) · 실 호출·job_runs(`run.ts` T7). 다만 **증거 계산은 이 태스크 소유**다 — T6은 `collectMergeEvidence`를 import만 하고 자기 사본을 만들지 않는다(R11).

---

- [ ] **Step 0: 기준선 실측(브랜치·tsc·스위트 + T1/T4 실제 산출)**

```bash
git branch --show-current                      # 기대: 개념 층 사이클 브랜치(master면 중단·보고)
git status --short                             # 기대: .claude/·output/ 외 미커밋 없음. src/ 미커밋이 보이면 그 파일은 건드리지 않고 보고
npx tsc --noEmit                               # 기대: 출력 없음
npx vitest run --maxWorkers=4 2>&1 | tail -8   # 기대: 전량 초록 — 통과 수 N0을 기록(커밋 본문에 쓴다)
```

이어서 **플랜이 아니라 코드가 정본**임을 확인한다:

```bash
grep -n "methodRevisions" -A 22 src/db/schema.ts | head -40   # 컬럼명 methodId·before·after·evidence·revertedBy / action·status·actor 어휘
grep -n "METHOD_REVISION_ACTIONS\|METHOD_REVISION_STATUSES" src/db/schema.ts
grep -n "origin: text\|status: text" -A 1 src/db/schema.ts | grep -n "auto\|discarded"   # T1이 enum 값을 늘렸는지
sed -n '1,40p' src/curate/candidates.ts        # CandidateConcept 필드명(id·slug·name·origin·paperCount·definition)·CurateCandidates 3묶음
grep -n "export async function mergeMethod" -A 8 src/notes/merge-method.ts   # 시그니처·MergeResult
grep -n "export function extractJson" -A 10 src/notes/types.ts
grep -n "^const TERM_RULE" src/notes/prompts.ts   # 기대: 67
ls src/curate tests/curate 2>/dev/null           # 기대: src/curate에 embed.ts·candidates.ts만 · tests/curate는 없음
```

판정:
- `methodRevisions`의 컬럼명이 위 Consumes와 다르면(예: `revertedById`) **그 이름을 그대로 쓴다** — 이 플랜의 코드 블록에서 해당 식별자만 바꾸고, 커밋 메시지에 "T1 실제 컬럼명에 맞춤"을 적는다.
- `CandidateConcept`에 `paperCount`·`definition`·`papers`(R3 — `{ id; title: string | null }[]`) 중 하나라도 없으면 **중단하고 코디네이터에게 보고**한다(프롬프트의 후보 줄과 split의 paperIds 어휘가 성립하지 않는다 — 추측으로 필드를 만들지 않는다).
- `methods.origin`에 `"auto"`가, `methods.status`에 `"discarded"`가 없으면 T1이 덜 끝난 것이다 → 중단·보고.

---

#### 커밋 A — 프롬프트(§3.2 "판정" 입력단)

- [ ] **Step 1: 실패 테스트 — `buildCuratePrompt`** `tests/curate/prompt.test.ts`를 아래 전문으로 만든다.

```ts
/**
 * 큐레이터 프롬프트(개념 층 스펙 §3.2) — 순수 문자열 조립이라 DB 없이 핀한다(notes/prompts.test.ts 관례).
 *
 * 잡는 계약: ① 후보 3묶음이 id·이름·slug·출처·논문 수·정의 요약으로 나열되는가(LLM이 id를 그대로
 * 받아쓸 수 있어야 파서의 knownIds 검사를 통과한다) ② 출력 JSON 스키마 네 배열이 전부 적혔는가
 * ③ 카탈로그를 실제로 바꾸는 동작이라 필요한 규칙 — 빈 배열 허가·id 어휘·한 개념 한 동작·순환 금지·
 * 근거 필수 — 이 실려 있는가 ④ TERM_RULE을 복제하지 않고 재사용하는가.
 */
import { describe, it, expect } from "vitest";
import { buildCuratePrompt, CURATE_DEFINITION_CHARS } from "@/curate/prompt";
import type { CandidateConcept, CurateCandidates } from "@/curate/candidates";
import { TERM_RULE } from "@/notes/prompts";

const ID_A = "11111111-1111-1111-1111-111111111111";
const ID_B = "22222222-2222-2222-2222-222222222222";
const ID_C = "33333333-3333-3333-3333-333333333333";
const P1 = "aaaa1111-1111-1111-1111-111111111111";
const P2 = "aaaa2222-2222-2222-2222-222222222222";

const c = (over: Partial<CandidateConcept> & { id: string }): CandidateConcept => ({
  slug: "x", name: "X", origin: "auto", paperCount: 1, definition: null, papers: [], ...over,
});

const candidates: CurateCandidates = {
  fresh: [c({
    id: ID_A, slug: "mla", name: "MLA", origin: "auto", paperCount: 3,
    definition: "다중 잠재 어텐션 — KV 캐시를 잠재 벡터로 압축한다.",
    papers: [{ id: P1, title: "DeepSeek-V3" }, { id: P2, title: null }],
  })],
  single: [c({ id: ID_B, slug: "titans", name: "Titans", origin: "auto", paperCount: 1, papers: [{ id: P1, title: "DeepSeek-V3" }] })],
  pairs: [{
    a: c({ id: ID_C, slug: "multi-latent-attention", name: "Multi-latent Attention", origin: "cwc", paperCount: 7, definition: null }),
    b: c({ id: ID_A, slug: "mla", name: "MLA", origin: "auto", paperCount: 3, definition: null }),
    sim: 0.9123,
  }],
};

describe("buildCuratePrompt", () => {
  it("후보 3묶음이 id·이름·slug·출처·논문 수·정의로 나열되고 쌍은 유사도를 달고 선다", () => {
    const p = buildCuratePrompt(candidates);
    for (const s of [ID_A, ID_B, ID_C, "slug: mla", "slug: titans", "출처 cwc", "출처 auto", "논문 7편", "논문 1편", "다중 잠재 어텐션"])
      expect(p).toContain(s);
    expect(p).toContain("유사도 0.912"); // 소수 3자리 — 문턱(0.86) 근처의 미세 차이가 화면·로그에서 뭉개지지 않게
    // 묶음 머리글이 서로를 구분한다(LLM이 "새로 생긴 것"과 "1편짜리"를 같은 목록으로 읽지 않게).
    expect(p).toContain("새로 생긴 개념");
    expect(p).toContain("논문 1편에만");
    expect(p).toContain("비슷한 이름 쌍");
  });

  it("R3: 후보마다 링크 논문 id·제목이 나열된다 — split의 paperIds가 고를 어휘다", () => {
    const p = buildCuratePrompt(candidates);
    expect(p).toContain(`${P1} DeepSeek-V3`);
    expect(p).toContain(`${P2} (제목 없음)`); // 제목 null도 자리를 지킨다(빈 자리는 서식 오류로 읽힌다)
    expect(p).toContain("논문 없음"); // papers가 빈 후보(쌍의 두 개념)
    // 어휘를 못박는 문장 — 이것이 없으면 LLM이 기억 속 논문 id를 지어낸다.
    expect(p).toContain("그 개념 아래 나열된 논문 id 중에서만");
  });

  it("출력 형식에 네 배열이 전부 적히고, 값 자리가 id임을 명시한다", () => {
    const p = buildCuratePrompt(candidates);
    for (const s of ['"merge"', '"rename"', '"split"', '"discard"', '"from"', '"to"', '"aliases"', '"into"', '"paperIds"', '"reason"'])
      expect(p).toContain(s);
    expect(p).toContain("<id>");
  });

  it("자동 적용되는 동작이라 필요한 규칙 — 빈 배열 허가·id 어휘·한 개념 한 동작·순환 금지·근거 필수", () => {
    const p = buildCuratePrompt(candidates);
    expect(p).toContain("전부 비어도"); // 아무것도 안 하는 것이 기본값
    expect(p).toContain("목록에 없는 id");
    expect(p).toContain("한 동작");
    expect(p).toContain("A→B와 B→A");
    expect(p).toContain("reason이 없거나 빈 항목은 버려진다");
    // 방향 규칙(살아남는 쪽이 to) — 이 문장이 없으면 LLM이 파편을 정본으로 남긴다.
    expect(p).toContain("살아남는 쪽");
    // split·discard가 제안일 뿐임을 LLM에게도 알린다(자동 적용으로 착각한 채 공격적으로 내지 않게).
    expect(p).toContain("제안");
  });

  it("정의는 CURATE_DEFINITION_CHARS 자에서 잘리고, 프롬프트가 그 숫자를 스스로 말한다", () => {
    const long = "가".repeat(CURATE_DEFINITION_CHARS + 50);
    const p = buildCuratePrompt({ fresh: [c({ id: ID_A, definition: long })], single: [], pairs: [] });
    expect(p).toContain(`${"가".repeat(CURATE_DEFINITION_CHARS)}…`);
    expect(p).not.toContain("가".repeat(CURATE_DEFINITION_CHARS + 1));
    expect(p).toContain(String(CURATE_DEFINITION_CHARS)); // 잘린다는 사실을 LLM에게 말해 준다(ENRICH_EXCERPT_RULE 관례)
  });

  it("빈 묶음·정의 없는 개념은 (없음)으로 선다 — 빈 자리가 서식 오류로 읽히지 않게", () => {
    const p = buildCuratePrompt({ fresh: [], single: [], pairs: [] });
    expect(p.match(/\(없음\)/g) ?? []).toHaveLength(3);
    const q = buildCuratePrompt({ fresh: [c({ id: ID_A, definition: "   " })], single: [], pairs: [] });
    expect(q).toContain("정의: (없음)");
  });

  it("TERM_RULE은 복제하지 않고 그대로 재사용한다 — 노트·개념 페이지와 용어 규칙이 갈리면 안 된다", () => {
    expect(buildCuratePrompt(candidates)).toContain(TERM_RULE);
  });
});
```

```bash
npx vitest run --maxWorkers=4 tests/curate/prompt.test.ts
# 기대: 실패 — "Failed to resolve import \"@/curate/prompt\"" (모듈 없음)
```

- [ ] **Step 2: 최소 구현 — `TERM_RULE` 노출 + `src/curate/prompt.ts`**

먼저 `src/notes/prompts.ts:67`을 Edit 도구로 한 줄 치환한다(앞뒤 문장·값 무변).

치환 전:
```ts
const TERM_RULE =
```
치환 후:
```ts
// export인 이유(개념 층 T5): 큐레이터 프롬프트(src/curate/prompt.ts)가 **같은 문장**을 써야 한다 —
// 용어 규칙을 복제하면 개념 페이지·논문 노트와 큐레이터의 어투가 조용히 갈린다(extractJson·
// AUTHOR_SECTION_LABEL의 export 이유와 같은 판단). 값은 한 바이트도 바뀌지 않는다.
export const TERM_RULE =
```

이어서 `src/curate/prompt.ts`를 아래 전문으로 만든다.

```ts
// 큐레이터 판정 프롬프트(개념 층 스펙 §3.2) — 후보(T4 collectCandidates) → 문자열 1장. 순수 조립이라
// DB·네트워크를 모르고, 실제 호출은 러너(T7 runCurate)가 공급자 모듈로 한다.
//
// 이 프롬프트가 A/B/D와 다른 점 하나가 아래 규칙 대부분을 지배한다: **여기서 나온 답은 사람의 승인
// 없이 카탈로그를 바꾼다**(K3 — merge·rename 자동 적용). Pass D가 "뭐라도 써라"로 읽히면 절이
// 흔들리는 정도지만, 큐레이터가 그렇게 읽히면 서로 다른 개념이 합쳐지고 사람이 되돌리기로 수습해야
// 한다. 그래서 "빈 배열이 정상 답"(CURATE_EMPTY_RULE)이 규칙 목록의 맨 앞에 선다.
//
// TERM_RULE은 notes/prompts.ts의 것을 **그대로** import한다(문장 복제 금지 — 개념 페이지·논문 노트와
// 용어 규칙이 갈리면 안 된다).
//
// 버전 상수(NOTE/SUGGEST/ENRICH_PROMPT_VERSION 계열)는 **두지 않는다**: 큐레이터에는 "버전이 올랐으니
// 다시 묻는다"는 게이트가 없다 — 후보는 지난 큐레이션 시각 이후에 생긴 개념·단일 논문 개념·임베딩
// 이웃 쌍으로만 정해진다(candidates.ts). 없는 게이트의 손잡이를 만들면 다음 사람이 그 값을 올려도
// 아무 일이 일어나지 않는다(그 침묵이 이 리포가 프롬프트 버전 주석에서 가장 경계하는 것이다).
import { TERM_RULE } from "@/notes/prompts";
import type { CandidateConcept, CurateCandidates } from "./candidates";

/** 후보 줄에 싣는 정의 요약 길이. 숫자를 규칙 문장에 **주입**하는 이유는 ENRICH_EXCERPT_RULE이
 *  EXCERPT_CHARS를 주입하는 이유와 같다(notes/prompts.ts 머리) — 문자열에 손으로 적으면 상수를
 *  고치는 순간 프롬프트가 조용히 거짓말을 한다. */
export const CURATE_DEFINITION_CHARS = 200;

const CURATE_ROLE =
  "너는 개인 논문 서재의 **개념 카탈로그 큐레이터**다. 아래 후보를 보고 카탈로그를 정리할 동작만 JSON으로 출력하라(설명·서문 금지).";

// 압력 빼기. merge·rename은 사람 승인 없이 즉시 적용되므로 "확신 없으면 하지 마라"가 이 프롬프트의
// 제1규칙이다. 다음 회차가 또 묻기 때문에 미루는 비용은 거의 0이다.
const CURATE_EMPTY_RULE =
  "**아무것도 하지 않는 것이 기본값이다** — 네 배열이 전부 비어도 좋은 답이다. 확신이 서는 것만 담아라. " +
  "여기서 낸 병합·개명은 사람의 승인 없이 바로 적용되고, 틀리면 사람이 되돌려야 한다. 애매하면 다음 회차에 다시 묻는다.";
const CURATE_ID_RULE =
  "id는 위 목록에 적힌 id를 **그대로** 옮겨 써라 — 목록에 없는 id나 이름·slug를 id 자리에 쓰면 그 항목은 버려진다.";
const CURATE_ONE_ACTION_RULE =
  "한 개념은 한 동작에만 넣어라(merge의 from · rename·split·discard의 대상). 같은 id가 두 번 나오면 **첫 동작만** 적용된다. " +
  "A→B와 B→A를 함께 내지 마라 — 둘 다 버려진다.";
const CURATE_REASON_RULE =
  "모든 항목에 reason을 한국어 한 줄로 적어라 — reason이 없거나 빈 항목은 버려진다(근거 없는 변경 금지).";
const CURATE_TRUNCATION_RULE =
  `정의는 ${CURATE_DEFINITION_CHARS}자에서 잘리고 잘린 자리에 …가 붙어 있다 — 잘린 문장 너머를 추측하지 마라. 정의가 (없음)인 개념은 이름·slug·출처만으로 판단해야 한다.`;

const CURATE_MERGE_RULE =
  "merge는 **같은 것을 가리키는 두 이름**일 때만이다(표기 변형·약어·단복수·오탈자). 주제가 비슷하다거나 상위-하위 관계인 것은 병합이 아니다. " +
  "방향: **살아남는 쪽이 to**다 — 더 표준적인 표기를 고르고, 우열이 없으면 논문이 더 많이 붙은 쪽을 to로 한다. " +
  "지는 쪽(from)의 이름과 slug는 시스템이 to의 별칭으로 보존하므로 이름을 잃지 않는다.";
const CURATE_RENAME_RULE =
  "rename은 **표기 정규화**다 — 뜻을 바꾸는 개명은 하지 마라. 옛 이름은 시스템이 별칭에 넣으므로 aliases에는 그 밖의 표기 변형만 담고, 없으면 빈 배열로 둔다.";
const CURATE_SPLIT_RULE =
  "split은 한 이름이 실제로 **서로 다른 두 가지**를 뜻할 때만이다. 조각은 2개 이상이어야 한다(1개면 버려진다). " +
  "각 조각의 paperIds에는 그 조각으로 갈 논문을 담되 **그 개념 아래 나열된 논문 id 중에서만** 고른다 — 목록 밖 id는 버려지고, " +
  "논문이 하나도 안 남는 조각은 재배분할 것이 없어 그 split 전체가 버려진다. 한 논문은 한 조각에만 넣어라. " +
  "split은 자동으로 적용되지 않고 사람에게 **제안**으로 간다.";
const CURATE_DISCARD_RULE =
  "discard는 **개념이 아닌 것**을 카탈로그에서 내리는 것이다 — 논문·모델·시스템의 고유 이름, 또는 너무 일반적이어서 아무것도 구분하지 못하는 말. " +
  "쓸모가 적어 보인다는 이유로 내리지 마라(논문 1편짜리라는 것은 근거가 아니다 — 갓 들어온 개념도 1편에서 시작한다). discard도 **제안**으로만 간다.";

const CURATE_OUTPUT_FORMAT = [
  "출력 형식(JSON):",
  "{",
  '  "merge": [{"from": "<id>", "to": "<id>", "reason": string}],',
  '  "rename": [{"id": "<id>", "name": string, "aliases": string[], "reason": string}],',
  '  "split": [{"id": "<id>", "into": [{"name": string, "paperIds": ["<논문 id>"]}], "reason": string}],',
  '  "discard": [{"id": "<id>", "reason": string}]',
  "}",
  "네 배열이 모두 있어야 한다 — 할 일이 없는 배열은 []로 둔다.",
].join("\n");

/** 정의 한 줄 요약. 개행을 공백으로 접는 것은 후보 줄이 목록의 한 항목으로 읽히게 하기 위함이다. */
function definitionDigest(def: string | null): string {
  const t = (def ?? "").replace(/\s+/g, " ").trim();
  if (t === "") return "(없음)";
  return t.length > CURATE_DEFINITION_CHARS ? `${t.slice(0, CURATE_DEFINITION_CHARS)}…` : t;
}

/** 제목 없는 논문의 표기 — notes/prompts.ts UNTITLED_PAPER와 같은 판단(빈 자리를 그대로 두면 LLM이
 *  서식 오류로 읽거나 앞 항목 제목을 이어 붙인다. 항목을 가르는 일은 앞의 id가 이미 하고 있다). */
const UNTITLED_PAPER = "(제목 없음)";

/** 후보 한 줄 — id가 맨 앞에 선다(LLM이 그대로 옮겨 쓸 값이라 눈에 먼저 걸려야 한다).
 *  R3: 링크 논문(≤ CURATE_PAPERS_PER_CANDIDATE건, 최신순)을 함께 싣는다 — split의 paperIds가 고를 수
 *  있는 **어휘 전부**가 이 줄들이다. 여기 없는 id를 LLM이 쓰면 파서가 버린다(parse.ts knownPaperIds). */
function conceptLine(c: CandidateConcept): string {
  const papers = c.papers.length > 0
    ? c.papers.map((p) => `    ${p.id} ${p.title?.trim() === "" || p.title == null ? UNTITLED_PAPER : p.title}`).join("\n")
    : "    (논문 없음)";
  return [
    `- id=${c.id} · ${c.name} (slug: ${c.slug}) · 출처 ${c.origin} · 논문 ${c.paperCount}편`,
    `  정의: ${definitionDigest(c.definition)}`,
    `  논문:\n${papers}`,
  ].join("\n");
}

/** 빈 묶음은 "(없음)"으로 세운다 — 빈 자리를 그대로 두면 LLM이 서식 오류로 읽거나 앞 묶음을 이어 붙인다
 *  (notes/prompts.ts UNTITLED_PAPER 문단과 같은 판단). */
const block = (head: string, lines: string[]): string => `# ${head}\n${lines.length > 0 ? lines.join("\n") : "(없음)"}`;

export function buildCuratePrompt(c: CurateCandidates): string {
  const pairLines = c.pairs.map((p) => `## 유사도 ${p.sim.toFixed(3)}\n${conceptLine(p.a)}\n${conceptLine(p.b)}`);
  return [
    CURATE_ROLE,
    TERM_RULE,
    CURATE_EMPTY_RULE,
    [CURATE_ID_RULE, CURATE_ONE_ACTION_RULE, CURATE_REASON_RULE, CURATE_TRUNCATION_RULE].join("\n"),
    [CURATE_MERGE_RULE, CURATE_RENAME_RULE, CURATE_SPLIT_RULE, CURATE_DISCARD_RULE].join("\n"),
    CURATE_OUTPUT_FORMAT,
    block(`새로 생긴 개념 ${c.fresh.length}종 — 지난 큐레이션 이후 카탈로그에 들어왔다`, c.fresh.map(conceptLine)),
    block(`논문 1편에만 붙은 개념 ${c.single.length}종 — 고유 이름이거나 파편일 수 있다(1편이라는 사실 자체는 근거가 아니다)`, c.single.map(conceptLine)),
    block(`비슷한 이름 쌍 ${c.pairs.length}건 — 이름·정의 임베딩이 가깝다(같은 것이라는 뜻은 아니다)`, pairLines),
    "이제 위 출력 형식의 JSON만 출력하라. 확신이 서지 않으면 빈 배열이다.",
  ].join("\n\n");
}
```

- [ ] **Step 3: 통과 확인 + 커밋 A**

```bash
npx vitest run --maxWorkers=4 tests/curate/prompt.test.ts tests/notes/prompts.test.ts
# 기대: 두 파일 전부 초록 — prompts.test.ts의 버전 핀 3개가 그대로 통과해야 한다(A/B/D 문자열 무변의 증거)
npx tsc --noEmit    # 기대: 출력 없음
git diff --stat src/notes/prompts.ts   # 기대: 1 file changed, 4 insertions(+), 1 deletion(-)
```

커밋 메시지 파일은 이 사이클 전체가 리포 기준 상대경로 `.superpowers/sdd/2026-09-20-concept-layer/cm-T5-<n>.txt`로 통일한다(T5는 n = 1~4). **Write 도구로** 쓴다(없는 디렉터리는 Write가 만든다. PowerShell `Set-Content -Encoding utf8`은 BOM을 붙인다 — 금지). `.superpowers/`는 커밋 금지 경로이므로 이 파일은 **`git add`에 절대 넣지 않는다**.

커밋 메시지(`.superpowers/sdd/2026-09-20-concept-layer/cm-T5-1.txt`):
```
feat(curate): 큐레이터 판정 프롬프트 — 후보 3묶음 나열·출력 JSON 스키마·자동 적용 규칙

개념 층 스펙 §3.2. 후보(T4)를 id·이름·slug·출처·논문 수·정의 요약으로 나열하고 쌍은 유사도를
달아 한 번에 묻는다. 사람 승인 없이 적용되는 동작이라 "빈 배열이 정상 답"을 규칙 맨 앞에 두고,
id 어휘·한 개념 한 동작·순환 금지·근거 필수·병합 방향(살아남는 쪽이 to)을 못박았다.

TERM_RULE은 notes/prompts.ts의 것을 export해 그대로 재사용한다(문장 복제 금지 — 값 무변).
버전 상수는 두지 않는다: 큐레이터에는 버전 게이트가 없다(후보가 회차를 정한다).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```
```bash
git add src/curate/prompt.ts tests/curate/prompt.test.ts src/notes/prompts.ts
git commit -F .superpowers/sdd/2026-09-20-concept-layer/cm-T5-1.txt
```

---

#### 커밋 B — 파서(문지기)

- [ ] **Step 4: 실패 테스트 — `parseCurateOutput` 드롭 표** `tests/curate/parse.test.ts`를 아래 전문으로 만든다.

```ts
/**
 * 큐레이터 파서(개념 층 스펙 §3.2) — **던지지 않는 빈손**(verify/institution parse 관례).
 * 이 파서가 카탈로그를 바꾸는 동작의 유일한 문지기라, 드롭 규칙을 한 표에 핀한다.
 *
 * 빈손이 null이 아니라 빈 결정인 이유: 반환형이 CurateDecision(비-nullable)이고, 호출부(T7 runCurate)가
 * 바라는 것은 "이번 회차에 적용할 동작 목록"이다 — 못 읽은 출력과 할 일 없는 출력은 하류에서 같은
 * 행동(아무것도 안 함)으로 수렴한다. 구분이 필요한 것은 집계뿐이고 그건 러너가 후보 수로 센다.
 */
import { describe, it, expect } from "vitest";
import { parseCurateOutput, type CurateDecision } from "@/curate/parse";

const A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const D = "dddddddd-dddd-dddd-dddd-dddddddddddd";
const UNKNOWN = "99999999-9999-9999-9999-999999999999";
const known = new Set([A, B, C, D]);
// R3: split의 paperIds 어휘 — 이번 회차 후보의 papers[].id 합집합(T7이 만든다).
const P1 = "aaaa1111-1111-1111-1111-111111111111";
const P2 = "aaaa2222-2222-2222-2222-222222222222";
const knownPapers = new Set([P1, P2]);
const EMPTY: CurateDecision = { merge: [], rename: [], split: [], discard: [] };
const parse = (raw: string) => parseCurateOutput(raw, known, knownPapers);

describe("parseCurateOutput", () => {
  it("정상 4동작 — 코드펜스·앞뒤 잡담을 벗기고 읽는다(extractJson 재사용)", () => {
    const raw = `정리했다.\n\`\`\`json\n${JSON.stringify({
      merge: [{ from: A, to: B, reason: "같은 것의 약어 표기" }],
      rename: [{ id: C, name: "Multi-latent Attention (MLA)", aliases: ["MLA"], reason: "표준 표기" }],
      split: [{ id: D, into: [{ name: "가", paperIds: [P1] }, { name: "나", paperIds: [P2] }], reason: "두 뜻" }],
      discard: [],
    })}\n\`\`\`\n끝.`;
    expect(parse(raw)).toEqual({
      merge: [{ from: A, to: B, reason: "같은 것의 약어 표기" }],
      rename: [{ id: C, name: "Multi-latent Attention (MLA)", aliases: ["MLA"], reason: "표준 표기" }],
      split: [{ id: D, into: [{ name: "가", paperIds: [P1] }, { name: "나", paperIds: [P2] }], reason: "두 뜻" }],
      discard: [],
    });
  });

  it("R3: split의 paperIds는 knownPaperIds 밖을 버리고, 논문이 안 남는 조각이 생겨 조각이 2개 미만이 되면 그 split을 버린다", () => {
    // ① 미지 논문 id만 섞인 경우 — 그 id만 빠지고 조각은 산다.
    const d = parse(JSON.stringify({ split: [
      { id: D, into: [{ name: "가", paperIds: [P1, "ffff0000-0000-0000-0000-000000000000"] }, { name: "나", paperIds: [P2] }], reason: "두 뜻" },
    ] }));
    expect(d.split).toEqual([{ id: D, into: [{ name: "가", paperIds: [P1] }, { name: "나", paperIds: [P2] }], reason: "두 뜻" }]);
    // ② 한 조각의 논문이 전부 미지 → 그 조각이 빠지고 남은 조각이 1개라 split 전체가 버려진다
    //    (조각에 논문이 없으면 재배분할 것이 없고, T6이 링크 0개짜리 개념을 만들게 된다).
    expect(parse(JSON.stringify({ split: [
      { id: D, into: [{ name: "가", paperIds: ["ffff0000-0000-0000-0000-000000000000"] }, { name: "나", paperIds: [P2] }], reason: "r" },
    ] })).split).toEqual([]);
    // ③ paperIds 자체가 없는 조각도 같다.
    expect(parse(JSON.stringify({ split: [
      { id: D, into: [{ name: "가" }, { name: "나" }], reason: "r" },
    ] })).split).toEqual([]);
  });

  it("항목 폐기 표 — 미지 id · 자기 병합 · reason 공백 · name 없음 · split 조각 1개 · id 없음", () => {
    const raw = JSON.stringify({
      merge: [
        { from: A, to: UNKNOWN, reason: "미지 to" },
        { from: UNKNOWN, to: B, reason: "미지 from" },
        { from: A, to: A, reason: "자기 병합" },
        { from: A, to: B, reason: "  " },
      ],
      rename: [{ id: C, aliases: [], reason: "이름 없음" }, { id: C, name: " ", aliases: [], reason: "빈 이름" }],
      split: [{ id: D, into: [{ name: "하나", paperIds: [P1] }], reason: "조각이 1개면 분리가 아니다" }],
      discard: [{ id: UNKNOWN, reason: "미지 id" }, { reason: "id 없음" }],
    });
    expect(parse(raw)).toEqual(EMPTY);
  });

  it("순환 A→B·B→A는 **둘 다** 버린다 — 어느 방향이 옳은지 출력만으로 알 수 없다(다음 회차에 다시 묻는다)", () => {
    const d = parse(JSON.stringify({
      merge: [{ from: A, to: B, reason: "r1" }, { from: B, to: A, reason: "r2" }, { from: C, to: D, reason: "r3" }],
    }));
    expect(d.merge).toEqual([{ from: C, to: D, reason: "r3" }]);
  });

  it("같은 id가 여러 동작에 걸리면 첫 동작만(merge → rename → split → discard 순)", () => {
    const d = parse(JSON.stringify({
      merge: [{ from: A, to: B, reason: "첫 동작" }],
      rename: [{ id: A, name: "새 이름", aliases: [], reason: "둘째 — 버려진다" }, { id: C, name: "C2", aliases: [], reason: "살아남는다" }],
      split: [{ id: C, into: [{ name: "가", paperIds: [P1] }, { name: "나", paperIds: [P2] }], reason: "셋째 — 버려진다" }],
      discard: [{ id: A, reason: "넷째 — 버려진다" }],
    }));
    expect(d.merge).toHaveLength(1);
    expect(d.rename.map((r) => r.id)).toEqual([C]);
    expect(d.split).toEqual([]);
    expect(d.discard).toEqual([]);
  });

  it("폐기된 항목은 자리를 먹지 않는다 — 같은 id의 뒤 항목이 유효하면 그쪽이 선다", () => {
    const d = parse(JSON.stringify({
      merge: [{ from: A, to: B, reason: "" }, { from: A, to: C, reason: "이쪽은 유효" }],
    }));
    expect(d.merge).toEqual([{ from: A, to: C, reason: "이쪽은 유효" }]);
  });

  it("빈손: JSON 없음 · 최상위 배열 · 배열 아닌 키 → 빈 결정(던지지 않는다)", () => {
    expect(parse("모르겠다")).toEqual(EMPTY);
    expect(parse("[1, 2]")).toEqual(EMPTY);
    expect(parse(JSON.stringify({ merge: "없음", rename: null }))).toEqual(EMPTY);
    expect(parse("")).toEqual(EMPTY);
  });

  it("aliases·paperIds·이름은 문자열만 남기고 trim — 비문자열·빈 문자열·이름 없는 조각은 조용히 걸러진다", () => {
    const d = parse(JSON.stringify({
      rename: [{ id: A, name: " MLA ", aliases: [" mla ", 7, "", null], reason: " 표기 " }],
      split: [{ id: B, into: [{ name: " 가 ", paperIds: [` ${P1} `, 3] }, { name: "나", paperIds: [P2] }, { name: "  ", paperIds: [P1] }], reason: "r" }],
    }));
    expect(d.rename).toEqual([{ id: A, name: "MLA", aliases: ["mla"], reason: "표기" }]);
    expect(d.split).toEqual([{ id: B, into: [{ name: "가", paperIds: [P1] }, { name: "나", paperIds: [P2] }], reason: "r" }]);
  });
});
```

```bash
npx vitest run --maxWorkers=4 tests/curate/parse.test.ts
# 기대: 실패 — "Failed to resolve import \"@/curate/parse\""
```

- [ ] **Step 5: 최소 구현 — `src/curate/parse.ts` → 통과 → 커밋 B**

```ts
// 큐레이터 출력 파서(개념 층 스펙 §3.2) — LLM 출력 → CurateDecision. **문지기**다: 여기를 통과한
// 항목은 사람 승인 없이 카탈로그를 바꾸므로(merge·rename), 조금이라도 의심스러운 항목은 버린다.
// 버리는 비용은 "다음 회차에 다시 묻는다"뿐이다(큐레이터는 주간 + 지금 버튼으로 계속 돈다).
//
// JSON 추출은 notes/types.ts의 extractJson을 **재사용**한다 — 코드펜스·전후 잡담 벗기기와 유효하지
// 않은 이스케이프 관용 재시도가 이미 그 함수의 계약이고, 그 export 이유가 정확히 "펜스·이스케이프
// 규칙이 두 벌로 갈리지 않게"다(verify/benchmark·author·institution 파서가 같은 이유로 쓴다).
//
// 드롭 규칙(테스트 표가 정본):
//   · 미지 id — knownIds는 이번 회차 후보의 id 집합이다(T7이 만든다). 목록 밖 개념을 LLM이 기억으로
//     끌어와 건드리는 것을 막는다.
//   · 자기 병합(from==to) — mergeMethod도 거절하지만, 원장에 무의미한 행을 남기기 전에 여기서 끊는다.
//   · 순환(A→B ∧ B→A) — **둘 다** 버린다. 어느 방향이 옳은지 출력만으로는 알 수 없고, 첫 동작만
//     남기면 "먼저 쓴 쪽이 이긴다"는 아무 근거 없는 규칙이 카탈로그를 정한다.
//   · reason 없음 — 근거 없는 변경 금지(§0). 화면 이력에 "왜"가 없는 행을 남기지 않는다.
//   · 같은 id 두 동작 — 첫 동작만(스펙 §3.2). 적용기(apply.ts)도 같은 규칙을 다시 건다: 이 파서를
//     거치지 않은 결정(T6 제안 재적용·테스트)이 들어와도 회차 규칙이 깨지지 않아야 한다.
//   · split의 미지 논문 id(R3) — knownPaperIds는 이번 회차 후보의 papers[].id 합집합이다(프롬프트가
//     그 목록을 그대로 보여 준다). 밖의 id는 LLM이 기억으로 지어낸 것이라 버린다. 그 결과 논문이
//     하나도 안 남는 조각은 **조각 자체를 버린다** — 재배분할 것이 없는 조각을 T6이 적용하면 링크
//     0개짜리 개념이 생기는데, 그것은 이 사이클이 없애려는 바로 그 쓰레기다. 조각이 2개 미만으로
//     줄면 그 split 전체가 사라진다(코디네이터 R3의 "into가 전부 비면 드롭"의 일반형).
// 폐기된 항목은 **자리를 먹지 않는다** — 근거 없어 버려질 항목이 상한 칸을 먹으면 멀쩡한 항목이 대신
// 잘린다는 notes/types.ts capNewProposals의 판단과 같다.
import { extractJson } from "@/notes/types";

export type CurateDecision = {
  merge: { from: string; to: string; reason: string }[];
  rename: { id: string; name: string; aliases: string[]; reason: string }[];
  split: { id: string; into: { name: string; paperIds: string[] }[]; reason: string }[];
  discard: { id: string; reason: string }[];
};

const empty = (): CurateDecision => ({ merge: [], rename: [], split: [], discard: [] });

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const strArr = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()) : [];
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export function parseCurateOutput(raw: string, knownIds: Set<string>, knownPaperIds: Set<string>): CurateDecision {
  let j: { merge?: unknown; rename?: unknown; split?: unknown; discard?: unknown };
  try {
    j = extractJson(raw) as typeof j;
  } catch {
    return empty(); // 진짜 깨진 출력 — 이번 회차는 할 일이 없다(러너가 후보 수로 이상을 본다)
  }
  if (j == null || typeof j !== "object" || Array.isArray(j)) return empty();

  // 1) 항목별 검증(merge)
  const merges: CurateDecision["merge"] = [];
  for (const it of arr(j.merge)) {
    const o = it as { from?: unknown; to?: unknown; reason?: unknown } | null;
    const from = str(o?.from), to = str(o?.to), reason = str(o?.reason);
    if (!knownIds.has(from) || !knownIds.has(to) || from === to || reason === "") continue;
    merges.push({ from, to, reason });
  }
  // 2) 순환 제거 — 양방향이 다 있으면 둘 다 뺀다.
  const keys = new Set(merges.map((m) => `${m.from}>${m.to}`));
  const acyclic = merges.filter((m) => !keys.has(`${m.to}>${m.from}`));

  // 3) 회차 중복 제거 — 유효한 항목만 자리를 먹는다.
  const acted = new Set<string>();
  const take = (id: string): boolean => {
    if (acted.has(id)) return false;
    acted.add(id);
    return true;
  };

  const d = empty();
  for (const m of acyclic) if (take(m.from)) d.merge.push(m);

  for (const it of arr(j.rename)) {
    const o = it as { id?: unknown; name?: unknown; aliases?: unknown; reason?: unknown } | null;
    const id = str(o?.id), name = str(o?.name), reason = str(o?.reason);
    if (!knownIds.has(id) || name === "" || reason === "") continue;
    if (take(id)) d.rename.push({ id, name, aliases: strArr(o?.aliases), reason });
  }

  for (const it of arr(j.split)) {
    const o = it as { id?: unknown; into?: unknown; reason?: unknown } | null;
    const id = str(o?.id), reason = str(o?.reason);
    if (!knownIds.has(id) || reason === "") continue;
    const into = arr(o?.into)
      .map((x) => {
        const p = x as { name?: unknown; paperIds?: unknown } | null;
        // R3: 논문 id는 이번 회차 후보가 보여 준 것만 — 밖의 id는 LLM이 지어낸 것이다.
        return { name: str(p?.name), paperIds: strArr(p?.paperIds).filter((id) => knownPaperIds.has(id)) };
      })
      .filter((x) => x.name !== "" && x.paperIds.length > 0); // 논문이 없는 조각은 재배분할 것이 없다
    // 조각이 1개면 분리가 아니다(이름만 바꾸자는 것이면 rename으로 와야 한다). 미지 id를 걷어낸 뒤
    // 여기로 떨어지는 경우가 R3의 "into가 전부 비면 그 split 드롭"이다.
    if (into.length < 2) continue;
    if (take(id)) d.split.push({ id, into, reason });
  }

  for (const it of arr(j.discard)) {
    const o = it as { id?: unknown; reason?: unknown } | null;
    const id = str(o?.id), reason = str(o?.reason);
    if (!knownIds.has(id) || reason === "") continue;
    if (take(id)) d.discard.push({ id, reason });
  }

  return d;
}
```

```bash
npx vitest run --maxWorkers=4 tests/curate/parse.test.ts   # 기대: 8 passed
npx tsc --noEmit                                           # 기대: 출력 없음
```

커밋 메시지(`.superpowers/sdd/2026-09-20-concept-layer/cm-T5-2.txt`):
```
feat(curate): 큐레이터 출력 파서 — 미지 id·자기 병합·순환·근거 없음·회차 중복을 버리는 문지기

개념 층 스펙 §3.2. 통과한 항목이 사람 승인 없이 카탈로그를 바꾸므로 의심스러운 항목은 버린다
(비용은 "다음 회차에 다시 묻는다"뿐). 순환 A→B·B→A는 둘 다 버린다 — 첫 동작만 남기면
"먼저 쓴 쪽이 이긴다"는 근거 없는 규칙이 카탈로그를 정한다. 폐기 항목은 자리를 먹지 않는다.

R3: split의 paperIds는 knownPaperIds(후보가 보여 준 논문 id) 밖을 버리고, 논문이 안 남는 조각은
조각째 버린다 — 조각이 2개 미만이면 그 split이 사라진다(링크 0개짜리 개념을 만들지 않는다).

JSON 추출은 notes/types.ts extractJson 재사용(펜스·이스케이프 규칙 두 벌 금지). 못 읽은 출력은
던지지 않고 빈 결정으로 착지한다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```
```bash
git add src/curate/parse.ts tests/curate/parse.test.ts
git commit -F .superpowers/sdd/2026-09-20-concept-layer/cm-T5-2.txt
```

---

#### 커밋 C — 안전장치

- [ ] **Step 6: 실패 테스트 — `userTouched` 3조건** `tests/curate/guards.test.ts`를 아래 전문으로 만든다.

```ts
/**
 * 큐레이터 안전장치(개념 층 스펙 §3.2 K5) — "사용자가 손댄 개념"의 판정 한 벌.
 * 참이면 merge from·rename·discard가 자동 적용 대신 제안으로 강등된다(판정의 소비는 apply.ts).
 *
 * 세 조건이 서로 다른 층에 흩어져 있는 이유: 절 편집·잠금은 entity_sections/entity_revisions(다형
 * 저장소)에, 개념 이름의 사람 손길은 method_revisions(개념 층 원장)에 남는다. 그 셋을 합치는 자리가
 * 여기 하나여야 "어디를 봐야 사람 흔적인가"가 두 벌이 되지 않는다.
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { entityRevisions, entitySections, methodRevisions, methods } from "@/db/schema";
import { userTouched } from "@/curate/guards";

const seedMethod = async (db: TestDb, slug: string) =>
  (await db.insert(methods).values({ name: slug.toUpperCase(), slug, origin: "auto" }).returning())[0];

describe("userTouched", () => {
  it("흔적이 없으면 false — 자동 적용이 기본 경로다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "a");
    expect(await userTouched(db, m.id)).toBe(false);
  });

  it("① 사용자가 잠근 절(entity_sections.lockedAt)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "a");
    await db.insert(entitySections).values({
      entityKind: "method", entityId: m.id, sectionKey: "definition",
      text: "내가 쓴 정의", actor: "user", lockedAt: new Date("2026-09-01T00:00:00Z"),
    });
    expect(await userTouched(db, m.id)).toBe(true);
  });

  it("① 잠기지 않은 절은 흔적이 아니다 — 잠금 해제(unlockSection)를 되돌리기로 읽지 않는다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "a");
    await db.insert(entitySections).values({
      entityKind: "method", entityId: m.id, sectionKey: "definition", text: "LLM이 쓴 정의", actor: "llm", lockedAt: null,
    });
    expect(await userTouched(db, m.id)).toBe(false);
  });

  it("② 사용자 절 편집 이력(entity_revisions.action='user_edit')", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "a");
    await db.insert(entityRevisions).values({
      entityKind: "method", entityId: m.id, sectionKey: "usage", action: "user_edit", before: "옛", after: "새", reason: "내가 고침",
    });
    expect(await userTouched(db, m.id)).toBe(true);
    // 다른 action(create·update·no_change)은 LLM의 흔적이라 게이트가 아니다.
    const n = await seedMethod(db, "b");
    await db.insert(entityRevisions).values({
      entityKind: "method", entityId: n.id, sectionKey: "usage", action: "update", before: null, after: "새", reason: "보강",
    });
    expect(await userTouched(db, n.id)).toBe(false);
  });

  it("③ 사람이 남긴 개념 원장 행(method_revisions.actor='user')", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "a");
    // 원장 픽스처는 R8 형상(rename before/after = {name, aliases} · applied evidence {})으로 심는다.
    await db.insert(methodRevisions).values({
      methodId: m.id, action: "rename", status: "applied", actor: "user",
      before: { name: "옛 이름", aliases: [] }, after: { name: "내가 고친 이름", aliases: [] },
      reason: "사람이 개명", evidence: {},
    });
    expect(await userTouched(db, m.id)).toBe(true);
    // llm 행은 흔적이 아니다 — 그렇지 않으면 첫 자동 병합 뒤 그 개념이 영구히 잠긴다.
    const n = await seedMethod(db, "b");
    await db.insert(methodRevisions).values({
      methodId: n.id, action: "rename", status: "applied", actor: "llm",
      before: { name: "옛", aliases: [] }, after: { name: "새", aliases: ["옛"] },
      reason: "표기 정규화", evidence: {},
    });
    expect(await userTouched(db, n.id)).toBe(false);
  });

  it("다형 표라 kind를 건다 — 같은 uuid를 쓰는 task의 절·이력은 개념의 흔적이 아니다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "a");
    await db.insert(entitySections).values({
      entityKind: "task", entityId: m.id, sectionKey: "definition",
      text: "분야 절", actor: "user", lockedAt: new Date("2026-09-01T00:00:00Z"),
    });
    await db.insert(entityRevisions).values({
      entityKind: "task", entityId: m.id, sectionKey: "usage", action: "user_edit", before: null, after: "x", reason: "분야 편집",
    });
    expect(await userTouched(db, m.id)).toBe(false);
  });
});
```

```bash
npx vitest run --maxWorkers=4 tests/curate/guards.test.ts
# 기대: 실패 — "Failed to resolve import \"@/curate/guards\""
```

- [ ] **Step 7: 최소 구현 — `src/curate/guards.ts` → 통과 → 커밋 C**

```ts
// 큐레이터 안전장치(개념 층 스펙 §3.2 K5) — "이 개념에 사람 손길이 있는가" 판정 한 벌.
//
// 참이면 apply.ts가 merge의 from·rename·discard를 **자동 적용 대신 제안으로 강등**한다. 사람이 쓴
// 것을 LLM이 조용히 지우지 않는다는 이 리포의 "사람 값 불가침" 정신의 개념 층 판본이다.
//
// 세 조건은 층이 다르다 — 절(다형 저장소 entity_sections/entity_revisions)과 개념 이름(개념 층 원장
// method_revisions). 합치는 자리가 여기 하나여야 "어디를 봐야 사람 흔적인가"가 두 벌이 되지 않는다.
//   ① entity_sections.lockedAt(kind=method) — Pass D 게이트와 **같은 컬럼 하나**다(actor='user'가
//      아니다: 잠금 해제된 절은 다시 LLM의 것이라는 schema.ts entity_sections 주석의 계약).
//   ② entity_revisions.action='user_edit'(kind=method) — 잠금을 풀었어도 편집한 사실은 남는다.
//   ③ method_revisions.actor='user' — 사람이 개명했거나 되돌렸다(T6 revert가 이 actor로 쓴다).
//      llm 행은 흔적이 아니다 — 그렇게 세면 첫 자동 병합 뒤 그 개념이 영구히 잠긴다.
//
// 다형 표(entity_sections/entity_revisions)에는 **반드시 entityKind='method'를 건다** — 같은 uuid를
// 쓰는 task/benchmark의 절을 끌어오면 안 된다(merge-method.ts의 같은 계약).
//
// 비용: 개념 하나당 최대 3번의 인덱스 질의. 한 회차 상한이 CURATE_BATCH_MAX(30)라 총량이 작아
// 배치 선조회로 접지 않는다 — 접으면 "세 조건 한 자리" 가독성을 잃는다.
import { and, eq, isNotNull } from "drizzle-orm";
import { entityRevisions, entitySections, methodRevisions } from "@/db/schema";
import type { Db } from "@/db/client";

export async function userTouched(db: Db, methodId: string): Promise<boolean> {
  const locked = await db
    .select({ key: entitySections.sectionKey })
    .from(entitySections)
    .where(and(
      eq(entitySections.entityKind, "method"),
      eq(entitySections.entityId, methodId),
      isNotNull(entitySections.lockedAt),
    ))
    .limit(1);
  if (locked.length > 0) return true;

  const edited = await db
    .select({ id: entityRevisions.id })
    .from(entityRevisions)
    .where(and(
      eq(entityRevisions.entityKind, "method"),
      eq(entityRevisions.entityId, methodId),
      eq(entityRevisions.action, "user_edit"),
    ))
    .limit(1);
  if (edited.length > 0) return true;

  const byUser = await db
    .select({ id: methodRevisions.id })
    .from(methodRevisions)
    .where(and(eq(methodRevisions.methodId, methodId), eq(methodRevisions.actor, "user")))
    .limit(1);
  return byUser.length > 0;
}
```

```bash
npx vitest run --maxWorkers=4 tests/curate/guards.test.ts   # 기대: 6 passed
npx tsc --noEmit                                            # 기대: 출력 없음
```

커밋 메시지(`.superpowers/sdd/2026-09-20-concept-layer/cm-T5-3.txt`):
```
feat(curate): 안전장치 userTouched — 잠긴 절·사용자 절 편집·사람 원장 행 3조건 한 자리

개념 층 스펙 §3.2 K5. 참이면 merge from·rename·discard가 자동 적용 대신 제안으로 강등된다.
잠금 판정은 lockedAt 하나(actor='user'가 아니다 — 잠금 해제된 절은 다시 LLM의 것), 원장은
actor='user'만(llm 행을 세면 첫 자동 병합 뒤 그 개념이 영구히 잠긴다).

다형 표에는 entityKind='method'를 건다 — 같은 uuid의 task 절을 끌어오지 않는다(merge-method 계약).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```
```bash
git add src/curate/guards.ts tests/curate/guards.test.ts
git commit -F .superpowers/sdd/2026-09-20-concept-layer/cm-T5-3.txt
```

---

#### 커밋 D — 적용기

- [ ] **Step 8: 실패 테스트 — merge 갈래(자동 적용·evidence·거절)** `tests/curate/apply.test.ts`를 아래 전문으로 만든다(Step 10에서 이 파일에 describe 두 개를 **덧붙인다** — 여기서 쓴 부분은 그대로 남는다).

```ts
/**
 * 큐레이터 적용(개념 층 스펙 §3.2·§3.3) — PGlite 왕복.
 *
 * 잡는 계약: ① merge·rename 자동 적용이 실제로 DB를 바꾸고 applied 원장 **한 행**을 남기는가
 * ② merge evidence(collectMergeEvidence — R11의 한 벌)가 **병합 전**의 **실제로 이관될** 것만 담는가
 * — 병합 뒤에 읽으면 from에는 아무것도 남지 않아 T6 되돌리기가 복원할 좌표를 잃고, 넓게 실으면
 * 되돌릴 때 to의 원래 자산이 from으로 끌려간다 ③ split·discard는 사용자 흔적이 없어도 항상 제안인가
 * (K3) ④ 안전장치 4종이 자동 적용을 제안으로 강등하는가 ⑤ 원장 jsonb가 R8 형상인가.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { entitySections, methodRevisions, methods, paperMethods, papers } from "@/db/schema";
import { applyCurateDecision } from "@/curate/apply";
import type { CurateDecision } from "@/curate/parse";

const decision = (over: Partial<CurateDecision>): CurateDecision =>
  ({ merge: [], rename: [], split: [], discard: [], ...over });

describe("applyCurateDecision — merge", () => {
  it("자동 적용: mergeMethod 효과 + applied 원장 1행(R8 형상) + evidence(이관 논문·옮긴 절·추가 별칭)", async () => {
    const db = await createTestDb();
    const [to] = await db.insert(methods).values({ cwcId: "c1", name: "Multi-latent Attention (MLA)", slug: "multi-latent-attention-mla" }).returning();
    const [from] = await db.insert(methods).values({ name: "MLA", slug: "mla", origin: "auto", aliases: ["mla-old"] }).returning();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    // shared는 **양쪽에 이미 링크**된 논문 — 병합해도 옮겨지는 것이 아니라 from 행이 버려질 뿐이라
    // evidence에 실리면 안 된다(R11 "from 링크 − to 기존 링크"). 되돌리기가 이것을 from으로 끌어가면
    // to가 원래 갖고 있던 링크를 잃는다.
    const [shared] = await db.insert(papers).values({ title: "S", status: "ready" }).returning();
    await db.insert(paperMethods).values([
      { paperId: p.id, methodId: from.id, source: "note_auto" },
      { paperId: shared.id, methodId: from.id, source: "note_auto" },
      { paperId: shared.id, methodId: to.id, source: "cwc" },
    ]);
    await db.insert(entitySections).values([
      { entityKind: "method", entityId: from.id, sectionKey: "definition", text: "from 정의", actor: "llm" },
      { entityKind: "method", entityId: from.id, sectionKey: "usage", text: "from 쓰임", actor: "llm" },
      { entityKind: "method", entityId: to.id, sectionKey: "definition", text: "to 정의", actor: "llm" },
    ]);

    const report = await applyCurateDecision(db, decision({ merge: [{ from: from.id, to: to.id, reason: "같은 것의 약어" }] }));
    expect(report).toEqual({ merged: 1, renamed: 0, proposed: 0, skipped: [] });

    const [fromAfter] = await db.select().from(methods).where(eq(methods.id, from.id));
    expect(fromAfter.status).toBe("merged");
    expect(await db.select().from(paperMethods).where(eq(paperMethods.methodId, to.id))).toHaveLength(2); // p 이관 + shared 원래 것
    expect(await db.select().from(paperMethods).where(eq(paperMethods.methodId, from.id))).toHaveLength(0);

    const rows = await db.select().from(methodRevisions);
    expect(rows).toHaveLength(1);
    const rev = rows[0];
    expect([rev.methodId, rev.action, rev.status, rev.actor]).toEqual([from.id, "merge", "applied", "llm"]);
    expect(rev.reason).toBe("같은 것의 약어");
    // R8 정본 형상 — before는 사라지는 쪽의 이름·slug(되돌리기가 페이지를 되살릴 좌표)와 to 이름,
    // after는 대상 id + 이름(T9 라벨이 읽는다. `after.mergedIntoId`는 금지된 키다).
    expect(rev.before).toEqual({ fromName: "MLA", fromSlug: "mla", toName: "Multi-latent Attention (MLA)" });
    expect(rev.after).toEqual({ to: to.id, toName: "Multi-latent Attention (MLA)" });
    // 병합 **전에** 모은, **실제로 이관될** 사실만 — definition은 to가 이겨 옮겨지지 않았고(to 우선 규칙과
    // 대칭), shared는 to가 이미 갖고 있어 이관이 아니다.
    expect(rev.evidence).toEqual({ paperIds: [p.id], sectionKeys: ["usage"], aliasesAdded: ["mla", "MLA", "mla-old"] });
  });

  it("거절: 개념 행 없음은 missing · mergeMethod가 거절하면 그 사유가 skipped에 실리고 원장은 비어 있다", async () => {
    const db = await createTestDb();
    const [dead] = await db.insert(methods).values({ name: "D", slug: "d", origin: "auto", status: "merged" }).returning();
    const [alive] = await db.insert(methods).values({ name: "A", slug: "a", origin: "auto" }).returning();
    const missing = "00000000-0000-0000-0000-000000000000";

    const report = await applyCurateDecision(db, decision({ merge: [
      { from: missing, to: alive.id, reason: "없는 개념" },
      { from: alive.id, to: dead.id, reason: "죽은 대상" },
    ] }));
    expect(report.merged).toBe(0);
    expect(report.skipped).toEqual([
      { id: missing, why: "missing" },
      { id: alive.id, why: "merge_failed:to가 병합된 dead target" },
    ]);
    expect(await db.select().from(methodRevisions)).toHaveLength(0);
  });
});
```

```bash
npx vitest run --maxWorkers=4 tests/curate/apply.test.ts
# 기대: 실패 — "Failed to resolve import \"@/curate/apply\""
```

- [ ] **Step 9: 최소 구현 — `src/curate/apply.ts`(4갈래 전부)**

```ts
// 큐레이터 적용(개념 층 스펙 §3.2·§3.3) — 판정(CurateDecision) → DB 변경 + method_revisions 원장.
//
// 자동/제안의 갈림은 스펙 K3 하나다: **되돌릴 수 있는 것만 자동으로 한다.** merge·rename은 원장의
// before/evidence로 완전 복구되므로 바로 적용하고, split·discard는 손실이 커서(새 개념 생성·링크
// 재배분·링크 삭제) 언제나 status='proposed'로만 적는다 — 적용은 사람이 /status에서 누른다(T6).
//
// 강등된 제안 행은 **T6이 그대로 집어 적용한다**(skeleton T6 R1 — applyProposal merge는
// `mergeMethod(methodId, after.to)`, rename은 after.name·after.aliases를 쓴다). 그래서 강등 행의
// after는 "그때 하려던 것"을 재계산 없이 실행할 수 있는 완전한 값이어야 한다 — proposed와 applied가
// 같은 before/after 모양을 쓰는 이유가 이것이다(강등은 지연이지 다른 동작이 아니다).
//
// 강등 조건(자동 → 제안):
//   · userTouched(from|대상) — 사람 손길(guards.ts 3조건)
//   · merge인데 from·to가 **둘 다 origin='cwc'** — CWC 어휘 보존. cwc는 우리가 만든 이름이 아니라
//     외부 카탈로그의 어휘라, LLM이 둘을 같다고 본다고 해서 한쪽을 지우면 재수확이 그것을 되살리고
//     병합이 회차마다 되풀이된다(어휘의 주인이 우리가 아니다).
//
// 회차 규칙: 같은 개념 id가 두 동작에 걸리면 **첫 동작만**(스펙 §3.2). 파서도 같은 규칙을 걸지만
// 여기서 다시 거는 이유는, 이 함수가 파서를 거치지 않은 결정(테스트·T6 재적용 경로)도 받기 때문이다.
// 대상 id는 merge의 **from**이다(to는 세지 않는다 — A→B와 C→B처럼 여러 파편을 한 정본으로 모으는
// 것이 큐레이션의 가장 흔한 모양이라, to를 세면 그 정상 경로가 통째로 막힌다).
//
// evidence는 **mergeMethod 호출 전에** 모은다 — 링크·절이 옮겨진 뒤에는 from이 비어 있어 되돌리기가
// 복원할 좌표(이관한 paper_id·실제로 옮겨진 절 키·추가된 별칭)를 영영 만들 수 없다. 그 계산은
// `collectMergeEvidence` **하나**이고(R11) 여기서도 그것을 부른다 — T6 `applyProposal`(사람이 누른
// 제안 적용)이 같은 함수를 import한다. 자동 경로와 제안 경로가 서로 다른 사본을 쓰면 되돌리기가
// 어느 경로로 병합됐느냐에 따라 다르게 동작한다.
//
// 원장 jsonb 형상은 **skeleton 판정 R8이 정본**이다(이 모듈은 그 형상을 쓰는 쪽이다):
//   merge applied/proposed  before={fromName, fromSlug, toName} · after={to, toName}
//   rename applied/proposed before={name, aliases} · after={name, aliases} · evidence {} / {guard}
//   split proposed          after={into:[{name, paperIds}]}
//   discard proposed        after={}            ← 무엇을 하려는지는 action이, 왜는 reason이 든다
// `after.mergedIntoId`는 쓰지 않는다(R8 금지 키 — T9 라벨은 `after.toName`을 읽는다). `fromSlug`는
// 되돌리기가 사라진 페이지를 되살릴 좌표라 이름과 함께 남긴다.
//
// skipped.why 어휘 4개: "round_duplicate" · "missing" · "rename_noop" · `merge_failed:<error>`.
import { and, asc, eq } from "drizzle-orm";
import { entitySections, methodRevisions, methods, paperMethods } from "@/db/schema";
import type { Db } from "@/db/client";
import { mergeMethod } from "@/notes/merge-method";
import { userTouched } from "./guards";
import type { CurateDecision } from "./parse";

export type CurateApplyReport = {
  merged: number;
  renamed: number;
  proposed: number;
  skipped: { id: string; why: string }[];
};

export type MergeEvidence = { paperIds: string[]; sectionKeys: string[]; aliasesAdded: string[] };

/**
 * mergeMethod가 **실제로 옮길** 것만 골라 원장 evidence를 만든다(R11 — 리포에 이 계산은 한 벌이다.
 * 여기 export된 것을 자동 경로(아래 applyCurateDecision)와 제안 적용 경로(T6 `applyProposal`)가
 * 함께 쓴다. 사본을 두면 "무엇이 옮겨졌는가"의 정의가 경로마다 갈리고, 되돌리기는 그 정의를 그대로
 * 역재생하므로 곧 복구 결과가 갈린다).
 *
 * 반드시 `mergeMethod` **호출 전에** 부른다 — 호출 뒤에는 from이 비어 무엇이 옮겨졌는지 알 수 없다.
 * 규칙은 merge-method.ts 본문과 대칭이다(넓게 실으면 되돌릴 때 to의 원래 자산이 from으로 끌려간다):
 *   · 링크: to가 이미 그 논문을 갖고 있으면 from 행은 **버려진다**(onConflictDoNothing 뒤 삭제) — 이관이 아니다.
 *   · 절: to에 같은 키가 있으면 from 절이 버려진다(to 우선) — 실제로 옮겨지는 키만 싣는다.
 *   · 별칭: to가 이미 갖던 이름은 "추가"가 아니다.
 * 정렬을 거는 것은 원장 비교(테스트·화면 diff)를 안정시키기 위함이다.
 *
 * 첫 인자는 `Db`지만 드리즐 **트랜잭션 핸들(`tx`)도 그대로 받는다**(`PgTransaction`이 `PgDatabase`의
 * 하위형 — `src/db/client.ts`). to가 없거나 이미 merged인지는 여기서 판정하지 않는다: 그 거절은
 * `mergeMethod`가 하고(`"to가 병합된 dead target"`), 이 함수는 호출부가 이미 존재를 확인한 두 id의
 * 차집합만 센다(행이 없으면 빈 증거 — 어차피 뒤이은 mergeMethod가 거절해 원장이 남지 않는다).
 */
export async function collectMergeEvidence(db: Db, fromId: string, toId: string): Promise<MergeEvidence> {
  const [from] = await db.select().from(methods).where(eq(methods.id, fromId));
  const [to] = await db.select().from(methods).where(eq(methods.id, toId));
  if (!from || !to) return { paperIds: [], sectionKeys: [], aliasesAdded: [] };

  const toLinks = new Set((await db.select({ paperId: paperMethods.paperId }).from(paperMethods)
    .where(eq(paperMethods.methodId, toId))).map((l) => l.paperId));
  const paperIds = (await db.select({ paperId: paperMethods.paperId }).from(paperMethods)
    .where(eq(paperMethods.methodId, fromId)).orderBy(asc(paperMethods.paperId)))
    .map((l) => l.paperId).filter((id) => !toLinks.has(id));

  // 다형 표라 entityKind='method'를 반드시 건다(merge-method.ts의 같은 계약 — 같은 uuid를 쓰는
  // task/benchmark의 절을 끌어오면 안 된다).
  const sectionKeysOf = async (id: string): Promise<string[]> =>
    (await db.select({ key: entitySections.sectionKey }).from(entitySections)
      .where(and(eq(entitySections.entityKind, "method"), eq(entitySections.entityId, id)))
      .orderBy(asc(entitySections.sectionKey))).map((s) => s.key);
  const toKeys = new Set(await sectionKeysOf(toId));
  const sectionKeys = (await sectionKeysOf(fromId)).filter((k) => !toKeys.has(k));

  const had = new Set(to.aliases ?? []);
  const aliasesAdded = Array.from(new Set(
    [from.slug, from.name, ...(from.aliases ?? [])].filter((a) => a !== "" && !had.has(a)),
  ));

  return { paperIds, sectionKeys, aliasesAdded };
}

export async function applyCurateDecision(db: Db, d: CurateDecision): Promise<CurateApplyReport> {
  const report: CurateApplyReport = { merged: 0, renamed: 0, proposed: 0, skipped: [] };
  const acted = new Set<string>();
  /** 이번 회차에 이미 한 동작이 걸린 개념인가(첫 동작만 — 스펙 §3.2). */
  const duplicate = (id: string): boolean => {
    if (!acted.has(id)) { acted.add(id); return false; }
    report.skipped.push({ id, why: "round_duplicate" });
    return true;
  };
  const load = async (id: string) => (await db.select().from(methods).where(eq(methods.id, id)))[0] ?? null;

  // ── merge ────────────────────────────────────────────────────────────────
  for (const m of d.merge) {
    if (duplicate(m.from)) continue;
    const from = await load(m.from);
    const to = await load(m.to);
    if (!from || !to) { report.skipped.push({ id: m.from, why: "missing" }); continue; }

    const guard = (await userTouched(db, m.from))
      ? "user_touched"
      : from.origin === "cwc" && to.origin === "cwc"
        ? "cwc_pair"
        : null;
    if (guard) {
      await db.insert(methodRevisions).values({
        methodId: m.from, action: "merge", status: "proposed", actor: "llm",
        // R8 — 강등 행도 applied와 **같은 모양**이라 T6이 재계산 없이 그대로 적용한다.
        before: { fromName: from.name, fromSlug: from.slug, toName: to.name },
        after: { to: to.id, toName: to.name },
        reason: m.reason, evidence: { guard },
      });
      report.proposed++;
      continue;
    }

    // 증거 수집 + 병합 + 원장을 한 트랜잭션으로 — 원장 없는 병합은 되돌릴 수 없는 병합이다.
    // (mergeMethod는 자기 트랜잭션을 여는데, 중첩은 savepoint로 내려간다.)
    const outcome = await db.transaction(async (tx) => {
      // R11 — 증거 계산은 이 모듈의 collectMergeEvidence 한 벌이다(T6도 같은 함수를 부른다).
      // 트랜잭션 핸들을 그대로 넘긴다: 병합 직전 상태를 같은 스냅샷에서 읽어야 한다.
      const evidence = await collectMergeEvidence(tx, m.from, m.to);

      const res = await mergeMethod(tx, m.from, m.to);
      if (!res.ok) return { ok: false as const, error: res.error };

      await tx.insert(methodRevisions).values({
        methodId: m.from, action: "merge", status: "applied", actor: "llm",
        before: { fromName: from.name, fromSlug: from.slug, toName: to.name },
        after: { to: to.id, toName: to.name },
        reason: m.reason, evidence,
      });
      return { ok: true as const };
    });
    if (!outcome.ok) { report.skipped.push({ id: m.from, why: `merge_failed:${outcome.error}` }); continue; }
    report.merged++;
  }

  // ── rename ───────────────────────────────────────────────────────────────
  for (const r of d.rename) {
    if (duplicate(r.id)) continue;
    const m = await load(r.id);
    if (!m) { report.skipped.push({ id: r.id, why: "missing" }); continue; }
    if (m.name === r.name) { report.skipped.push({ id: r.id, why: "rename_noop" }); continue; }

    const oldAliases = m.aliases ?? [];
    // 옛 이름을 별칭으로 보존(딥링크·재제안 차단 — mergeMethod의 alias 흡수와 같은 목적). LLM이 새
    // 이름을 aliases에 되풀이해도 자기 자신의 별칭은 만들지 않는다.
    const nextAliases = Array.from(new Set(
      [...oldAliases, m.name, ...r.aliases].filter((a) => a !== "" && a !== r.name),
    ));

    if (await userTouched(db, r.id)) {
      await db.insert(methodRevisions).values({
        methodId: r.id, action: "rename", status: "proposed", actor: "llm",
        before: { name: m.name, aliases: oldAliases }, after: { name: r.name, aliases: nextAliases },
        reason: r.reason, evidence: { guard: "user_touched" },
      });
      report.proposed++;
      continue;
    }

    await db.transaction(async (tx) => {
      await tx.update(methods).set({ name: r.name, aliases: nextAliases }).where(eq(methods.id, r.id));
      await tx.insert(methodRevisions).values({
        methodId: r.id, action: "rename", status: "applied", actor: "llm",
        before: { name: m.name, aliases: oldAliases }, after: { name: r.name, aliases: nextAliases },
        reason: r.reason, evidence: {}, // R8 — applied의 evidence는 빈 객체(강등 행만 {guard}를 싣는다)
      });
    });
    report.renamed++;
  }

  // ── split·discard — 언제나 제안(K3). before는 현재 상태, after는 LLM 제안 그대로(T6가 읽는다). ──
  for (const s of d.split) {
    if (duplicate(s.id)) continue;
    const m = await load(s.id);
    if (!m) { report.skipped.push({ id: s.id, why: "missing" }); continue; }
    await db.insert(methodRevisions).values({
      methodId: s.id, action: "split", status: "proposed", actor: "llm",
      before: { name: m.name }, after: { into: s.into }, reason: s.reason,
    });
    report.proposed++;
  }

  for (const x of d.discard) {
    if (duplicate(x.id)) continue;
    const m = await load(x.id);
    if (!m) { report.skipped.push({ id: x.id, why: "missing" }); continue; }
    await db.insert(methodRevisions).values({
      methodId: x.id, action: "discard", status: "proposed", actor: "llm",
      // R8: discard의 after는 **빈 객체**다 — 하려는 일은 action이(폐기), 왜는 reason이 든다.
      // `{ status: "discarded" }`를 적으면 같은 사실이 두 자리(action·after)에 적히고, T6이
      // after를 읽어야 하는지 아닌지가 갈린다(applyProposal discard는 after를 읽지 않는다).
      before: { name: m.name, status: m.status }, after: {}, reason: x.reason,
    });
    report.proposed++;
  }

  return report;
}
```

```bash
npx vitest run --maxWorkers=4 tests/curate/apply.test.ts   # 기대: 2 passed
```

> **중첩 트랜잭션 폴백:** merge 테스트가 `savepoint`/nested transaction 관련 오류로 빨개지면(PGlite 드라이버 제약), merge 갈래만 트랜잭션을 걷어내고 **`collectMergeEvidence(db, m.from, m.to)` → `mergeMethod(db, …)` → 원장 insert** 3문장으로 편다(rename 트랜잭션은 그대로 둔다. 증거 계산은 어느 경우에도 `collectMergeEvidence` 한 벌이다 — R11). 그때는 모듈 머리주석의 "한 트랜잭션" 문단을 "원장 insert는 병합 직후 단문 — 중첩 트랜잭션이 PGlite에서 서지 않는다"로 고치고, 그 사실을 커밋 메시지 본문에 적는다.

- [ ] **Step 10: 실패 테스트 — rename·split·discard·안전장치 4** `tests/curate/apply.test.ts` 끝에 아래 두 describe를 덧붙인다.

```ts
describe("applyCurateDecision — rename·split·discard", () => {
  it("rename 자동 적용: 이름 교체 + 옛 이름을 aliases에 보존 + applied 원장", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "mla", slug: "mla", origin: "auto", aliases: ["mla-old"] }).returning();

    const report = await applyCurateDecision(db, decision({ rename: [
      { id: m.id, name: "Multi-latent Attention (MLA)", aliases: ["MLA", "Multi-latent Attention (MLA)"], reason: "표준 표기" },
    ] }));
    expect(report).toEqual({ merged: 0, renamed: 1, proposed: 0, skipped: [] });

    const [after] = await db.select().from(methods).where(eq(methods.id, m.id));
    expect(after.name).toBe("Multi-latent Attention (MLA)");
    // 옛 이름 → 별칭. LLM이 새 이름을 aliases에 되풀이해도 자기 별칭은 만들지 않는다.
    expect(after.aliases).toEqual(["mla-old", "mla", "MLA"]);

    const [rev] = await db.select().from(methodRevisions);
    expect([rev.action, rev.status, rev.actor]).toEqual(["rename", "applied", "llm"]);
    expect(rev.before).toEqual({ name: "mla", aliases: ["mla-old"] });
    expect(rev.after).toEqual({ name: "Multi-latent Attention (MLA)", aliases: ["mla-old", "mla", "MLA"] });
    expect(rev.evidence).toEqual({}); // R8 — applied는 빈 evidence(강등 행만 {guard})
  });

  it("이름이 이미 같은 rename은 rename_noop — 원장에 빈 변경을 남기지 않는다", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "MLA", slug: "mla", origin: "auto" }).returning();
    const report = await applyCurateDecision(db, decision({ rename: [{ id: m.id, name: "MLA", aliases: [], reason: "그대로" }] }));
    expect(report).toEqual({ merged: 0, renamed: 0, proposed: 0, skipped: [{ id: m.id, why: "rename_noop" }] });
    expect(await db.select().from(methodRevisions)).toHaveLength(0);
  });

  it("split·discard는 사용자 흔적이 없어도 **항상** 제안 — proposed 2행, 개념 행은 무변(K3)", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(methods).values({ name: "A", slug: "a", origin: "auto" }).returning();
    const [b] = await db.insert(methods).values({ name: "Titans", slug: "titans", origin: "auto" }).returning();
    const [p1] = await db.insert(papers).values({ title: "P1", status: "ready" }).returning();
    const [p2] = await db.insert(papers).values({ title: "P2", status: "ready" }).returning();
    await db.insert(paperMethods).values([
      { paperId: p1.id, methodId: a.id, source: "note" }, { paperId: p2.id, methodId: a.id, source: "note" },
    ]);

    const report = await applyCurateDecision(db, decision({
      // R3: paperIds는 파서가 이미 후보의 논문 집합으로 걸러 넘긴 값이다 — 적용기는 다시 검사하지 않고
      // after에 그대로 싣는다(재배분의 실행과 그때의 재검사는 T6 applyProposal의 몫).
      split: [{ id: a.id, into: [{ name: "가", paperIds: [p1.id] }, { name: "나", paperIds: [p2.id] }], reason: "두 뜻" }],
      discard: [{ id: b.id, reason: "논문 고유 이름" }],
    }));
    expect(report).toEqual({ merged: 0, renamed: 0, proposed: 2, skipped: [] });

    const rows = await db.select().from(methodRevisions).orderBy(asc(methodRevisions.action));
    expect(rows.map((r) => [r.action, r.status, r.actor])).toEqual([
      ["discard", "proposed", "llm"],
      ["split", "proposed", "llm"],
    ]);
    expect(rows[1].after).toEqual({ into: [{ name: "가", paperIds: [p1.id] }, { name: "나", paperIds: [p2.id] }] });
    expect(rows[0].before).toEqual({ name: "Titans", status: "active" });
    // R8 — discard의 after는 빈 객체다(폐기라는 사실은 action, 근거는 reason. T6 applyProposal은
    // discard에서 after를 읽지 않는다).
    expect(rows[0].after).toEqual({});
    // 제안일 뿐 — 개념은 살아 있다.
    expect((await db.select().from(methods).where(eq(methods.id, b.id)))[0].status).toBe("active");
    expect((await db.select().from(methods).where(eq(methods.id, a.id)))[0].name).toBe("A");
  });
});

describe("applyCurateDecision — 안전장치 4(스펙 §3.2 K5)", () => {
  it("① 사용자가 잠근 절이 있는 from의 merge는 제안 — 병합은 일어나지 않는다", async () => {
    const db = await createTestDb();
    const [from] = await db.insert(methods).values({ name: "F", slug: "f", origin: "auto" }).returning();
    const [to] = await db.insert(methods).values({ name: "T", slug: "t", origin: "auto" }).returning();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(paperMethods).values({ paperId: p.id, methodId: from.id, source: "note" });
    await db.insert(entitySections).values({
      entityKind: "method", entityId: from.id, sectionKey: "definition",
      text: "내가 쓴 정의", actor: "user", lockedAt: new Date("2026-09-01T00:00:00Z"),
    });

    const report = await applyCurateDecision(db, decision({ merge: [{ from: from.id, to: to.id, reason: "합치자" }] }));
    expect(report).toEqual({ merged: 0, renamed: 0, proposed: 1, skipped: [] });
    const [rev] = await db.select().from(methodRevisions);
    expect([rev.action, rev.status]).toEqual(["merge", "proposed"]);
    expect(rev.evidence).toEqual({ guard: "user_touched" });
    // 강등 행도 applied와 **같은 R8 형상** — T6 applyProposal이 after.to로 재계산 없이 적용한다
    // (강등은 지연이지 다른 동작이 아니다).
    expect(rev.before).toEqual({ fromName: "F", fromSlug: "f", toName: "T" });
    expect(rev.after).toEqual({ to: to.id, toName: "T" });
    expect((await db.select().from(methods).where(eq(methods.id, from.id)))[0].status).toBe("active");
    expect(await db.select().from(paperMethods).where(eq(paperMethods.methodId, from.id))).toHaveLength(1);
  });

  it("② 사람이 개명한 개념의 rename은 제안 — 이름은 그대로", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "내가 고친 이름", slug: "m", origin: "auto" }).returning();
    // 픽스처도 R8 형상으로 심는다(rename before/after = {name, aliases}) — 리포에 남는 리터럴이
    // 다음 구현자의 본보기가 된다.
    await db.insert(methodRevisions).values({
      methodId: m.id, action: "rename", status: "applied", actor: "user",
      before: { name: "옛", aliases: [] }, after: { name: "내가 고친 이름", aliases: [] },
      reason: "사람이 개명", evidence: {},
    });

    const report = await applyCurateDecision(db, decision({ rename: [{ id: m.id, name: "LLM 이름", aliases: [], reason: "정규화" }] }));
    expect(report).toEqual({ merged: 0, renamed: 0, proposed: 1, skipped: [] });
    expect((await db.select().from(methods).where(eq(methods.id, m.id)))[0].name).toBe("내가 고친 이름");
    const proposed = await db.select().from(methodRevisions).where(eq(methodRevisions.status, "proposed"));
    expect(proposed).toHaveLength(1);
    expect(proposed[0].after).toEqual({ name: "LLM 이름", aliases: ["내가 고친 이름"] });
    expect(proposed[0].evidence).toEqual({ guard: "user_touched" });
  });

  it("③ cwc 개념끼리의 merge는 제안 — CWC 어휘는 우리 것이 아니다", async () => {
    const db = await createTestDb();
    const [from] = await db.insert(methods).values({ cwcId: "c1", name: "A", slug: "a" }).returning();
    const [to] = await db.insert(methods).values({ cwcId: "c2", name: "B", slug: "b" }).returning();

    const report = await applyCurateDecision(db, decision({ merge: [{ from: from.id, to: to.id, reason: "비슷하다" }] }));
    expect(report.proposed).toBe(1);
    const [rev] = await db.select().from(methodRevisions);
    expect([rev.action, rev.status]).toEqual(["merge", "proposed"]);
    expect(rev.evidence).toEqual({ guard: "cwc_pair" });
    expect((await db.select().from(methods).where(eq(methods.id, from.id)))[0].status).toBe("active");

    // 한쪽이라도 cwc가 아니면 자동이다(강등은 **둘 다** cwc일 때만).
    const [auto] = await db.insert(methods).values({ name: "C", slug: "c", origin: "auto" }).returning();
    const r2 = await applyCurateDecision(db, decision({ merge: [{ from: auto.id, to: to.id, reason: "파편" }] }));
    expect(r2.merged).toBe(1);
  });

  it("④ 같은 개념이 한 회차에 두 동작이면 첫 동작만 — 둘째는 round_duplicate", async () => {
    const db = await createTestDb();
    const [from] = await db.insert(methods).values({ name: "F", slug: "f", origin: "auto" }).returning();
    const [to] = await db.insert(methods).values({ name: "T", slug: "t", origin: "auto" }).returning();

    const report = await applyCurateDecision(db, decision({
      merge: [{ from: from.id, to: to.id, reason: "첫 동작" }],
      discard: [{ id: from.id, reason: "둘째 동작 — 버려진다" }],
    }));
    expect(report).toEqual({ merged: 1, renamed: 0, proposed: 0, skipped: [{ id: from.id, why: "round_duplicate" }] });
    expect(await db.select().from(methodRevisions)).toHaveLength(1);
  });
});
```

`asc`를 쓰므로 이 파일 머리의 import를 한 줄 고친다: `import { eq } from "drizzle-orm";` → `import { asc, eq } from "drizzle-orm";`.

```bash
npx vitest run --maxWorkers=4 tests/curate/apply.test.ts
# 기대: 실패 — rename/split/discard/안전장치 describe 전부 빨강(Step 9 구현이 이미 있으면 여기서 초록이 되어야 하고,
#        빨갛다면 그 차이가 이 태스크가 잡으려던 계약이다. 실패 문구를 읽고 apply.ts를 고친다)
```

- [ ] **Step 11: 통과 확인 + 커밋 D**

```bash
npx vitest run --maxWorkers=4 tests/curate/apply.test.ts   # 기대: 9 passed
npx tsc --noEmit                                           # 기대: 출력 없음
grep -c "export async function collectMergeEvidence" src/curate/apply.ts   # 기대: 1 (R11 — T6이 import한다)
grep -c "mergedIntoId:" src/curate/apply.ts                                # 기대: 0 (R8 금지 키 — 키 형태로 센다)
```

커밋 메시지(`.superpowers/sdd/2026-09-20-concept-layer/cm-T5-4.txt`):
```
feat(curate): 판정 적용 — merge·rename 자동(원장 applied), split·discard 제안, 안전장치 4

개념 층 스펙 §3.2·§3.3. 되돌릴 수 있는 것만 자동으로 한다(K3): merge는 mergeMethod 재사용 +
evidence(이관 논문·실제로 옮겨진 절 키·추가 별칭)를 **병합 전에** 모아 원장에 싣고, rename은
옛 이름을 aliases로 보존한다. split·discard는 언제나 status='proposed'(적용은 T6).

증거 계산은 collectMergeEvidence 한 벌로 export한다(판정 R11) — 자동 경로(여기)와 사람이 누른
제안 적용(T6 applyProposal)이 같은 함수를 쓴다. 담는 것은 실제로 이관될 것만(from 링크 − to
기존 링크 · from 절 키 − to 절 키 · 새로 붙는 별칭)이다: 넓게 실으면 되돌릴 때 to의 원래
자산이 from으로 끌려간다.

원장 jsonb는 판정 R8 형상을 쓴다 — merge before={fromName,fromSlug,toName} after={to,toName}
(after.mergedIntoId 금지) · rename before/after={name,aliases}, applied evidence {} ·
discard after={}(폐기라는 사실은 action, 근거는 reason). 강등 행은 applied와 같은 before/after에
evidence={guard}만 더해, T6이 재계산 없이 그대로 적용한다.

강등: userTouched(잠긴 절·사용자 절 편집·사람 원장 행) ∨ from·to 둘 다 origin='cwc'.
회차 규칙은 merge의 from만 센다 — to까지 세면 A→B·C→B로 파편을 한 정본에 모으는 정상 경로가 막힌다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```
```bash
git add src/curate/apply.ts tests/curate/apply.test.ts
git commit -F .superpowers/sdd/2026-09-20-concept-layer/cm-T5-4.txt
```

---

- [ ] **Step 12: 태스크 전량 검증**

```bash
npx vitest run --maxWorkers=4 tests/curate tests/notes/prompts.test.ts tests/notes/merge-method.test.ts tests/notes/stage-names.test.ts
# 기대: 전부 초록. 특히
#   · tests/notes/prompts.test.ts — 버전 핀 3개 통과(A/B/D 프롬프트 문자열 무변의 증거)
#   · tests/notes/merge-method.test.ts — 프리미티브 무접촉(이 태스크는 호출만 한다)
#   · tests/notes/stage-names.test.ts — 구 단계 이름 트립와이어(src/curate의 새 파일도 훑는다)
npx tsc --noEmit    # 기대: 출력 없음
git status --short  # 기대: .claude/·output/·.superpowers/ 외 미커밋 0
```

전량 스위트는 코디네이터가 T6~T10 합류 뒤에 한 번 돌린다(이 태스크의 신규 파일은 기존 어떤 모듈도 import하지 않는 잎이라 회귀 면이 좁다 — 유일한 기존 파일 접촉은 `src/notes/prompts.ts`의 `export` 한 낱말이다). 다만 위 4개 파일이 초록이 아니면 **다음 태스크로 넘기지 않는다**.

---

### Task 6: 되돌리기 + 제안 적용/무시 + API 2 (K API)

스펙 §3.2 "제안만(split·discard)"·§3.3 "되돌리기"·§5 표 1·2행. 동형 선례가 둘 있고 **둘을 합친 모양**이다:
저자 `src/app/api/authors/[id]/identity-revert/logic.ts`(원장 행 단위 되돌리기 + 스택 규율 409 + revert 행 기록)와
기관 `src/app/api/institutions/aliases/[raw]/revert/logic.ts`(revert의 revert 409). 다른 점 하나: 저자·기관은
되돌릴 값이 **컬럼 스냅샷 하나**인데 개념 merge는 네 갈래(**링크·별칭·절·status**)라 복원이 `mergeMethod`
(src/notes/merge-method.ts)의 **역연산**이고, 그래서 본체가 라우트 옆 `logic.ts`가 아니라 `src/curate/`에 산다
(T7 `runCurate`·T9 타임라인도 이 모듈을 부른다 — 라우트 전용이 아니다).

**Files:**
- Create:
  - `src/curate/revert.ts` — `revertMethodRevision` + `loadRevisionOwner` + 오류 문구 상수 6개
  - `src/curate/proposals.ts` — `listProposals` · `applyProposal`(merge·rename·split·discard 4갈래) · `dismissProposal`
    + 지역 헬퍼(`methodSlugBase`·`pickMethodSlug`·`parseSplitInto`) — **merge evidence는 지역 헬퍼가 아니다**:
    T5가 export하는 `collectMergeEvidence`를 import한다(R11, 중복 정의 금지)
  - `src/app/api/concepts/[id]/revert/route.ts` — POST `{ revisionId }`(얇은 어댑터)
  - `src/app/api/concepts/proposals/[revisionId]/route.ts` — POST `{ apply: true } | { dismiss: true }`(얇은 어댑터)
  - Test: `tests/curate/revert.test.ts` · `tests/curate/proposals.test.ts` · `tests/api/concept-curate-routes.test.ts`
- Modify: **없음.** 이 태스크는 기존 소스를 한 줄도 건드리지 않는다(스키마 T1·apply T5·후보 T4가 이미 있다는 전제).
  `src/app/api/concepts/` 디렉터리는 T3(`[id]/unlink/route.ts`)이 먼저 만들지만 경로가 겹치지 않아 충돌 면적 0이다.
- Delete: 없음.

**기존 테스트 깨질 곳: 0건(실측).** 확인한 트립와이어 셋 —
`tests/db/pg-options.test.ts`(`postgres(` 호출부 전수성: 새 파일에 `postgres(` 0건 — 우리는 `@/db/client`의 싱글턴만 쓴다),
`tests/notes/stage-names.test.ts`(구 단계 이름 정규식 `PASS_D_[A-Z_]+|runPassD|--pass` … 를 `src`·`scripts`·`tests`
전역에서 금지 — **새 테스트·소스에 그 토큰을 쓰지 않는다**),
라우트 목록을 열거하는 테스트 없음(`grep -rn "readdirSync\|globSync" tests/` → 4건뿐, 전부 위 둘 + `helpers/db` + `0045` 마이그레이션).
`methods.status`·`method_revisions` enum 전수 핀은 **T1 소유**다(이 태스크는 값을 늘리지 않는다).

**Interfaces:**
- Consumes:
  - T1(`@/db/schema`): `methodRevisions`(`id·methodId·action·status·actor·before·after·reason·evidence·revertedBy·createdAt`) ·
    `methods`(`status` enum에 `"discarded"` · `mergedIntoId` · `createdBy` · `createdReason` · `origin` enum에 `"auto"`) ·
    `SECTION_KEYS`(4키) · 기존 `paperMethods`(`paperId·methodId·source·quotes` — **실측 4열, schema.ts:734-743**) ·
    기존 `entitySections`(PK `(entityKind, entityId, sectionKey)`).
  - T2(`@/notes/merge-method`): `mergeMethod(db, fromId, toId): Promise<{ ok: true } | { ok: false; error: string }>` —
    from 행에 **`mergedIntoId = to`**를 기록한다(계약). → 되돌리기는 병합 대상을 **이 살아 있는 포인터에서 먼저**
    읽고, 그것이 null일 때만 원장 `after.to`(R8 정본 키)로 폴백한다(D-T6-1). **T6은 T2가 R2(링크 `quotes` 누수 —
    재지정 insert가 quotes를 안 싣는다)를 고친 뒤를 전제로 쓴다** — 이 태스크는 merge-method.ts를 건드리지 않는다.
  - T5(`src/curate/apply.ts`)가 쓰는 **원장 jsonb 정본 형상**(R8 — 이 태스크의 픽스처·쓰기·독해가 전부 이 표다):
    · merge **applied**: `before = { fromName: string; fromSlug: string; toName: string }` ·
    `after = { to: string; toName: string }` · `evidence = { paperIds: string[]; sectionKeys: string[]; aliasesAdded: string[] }`
    · rename **applied**: `before = { name: string; aliases: string[] }` · `after = { name: string; aliases: string[] }` · `evidence = {}`
    · **강등된 제안 행**(status `proposed`)의 `after` — merge `{ to: string; toName: string }` ·
    rename `{ name: string; aliases: string[] }` · split `{ into: { name: string; paperIds: string[] }[] }` ·
    **discard `{}`**(빈 객체 — R8. 사유는 `reason`이 든다) · 제안 행의 `evidence = { guard: "user_touched" | "cwc_pair" }`
    · revert 행: `before`/`after`는 되돌린 원 행의 `after`/`before`.
    **`revertedBy`의 방향은 R21이 정본이다**(R8의 "revertedBy = 원 행 id" 문구는 **폐기**): 포인터는
    **원 행 → 새 revert 행**이다. 즉 되돌린 **원 행**이 `status = "reverted"`가 되면서 자기 `revertedBy`에
    **새 revert 행의 id**를 담고, **revert 행 자신의 `revertedBy`는 null**이다(T1 설계 · 기관 원장
    `reverted_by_id` 동형 — "이 행은 무엇에 의해 무효가 됐나"를 가리키는 칸이지 "무엇을 되돌렸나"가 아니다).
    "무엇을 되돌렸나"는 revert 행의 `reason`(`사용자 되돌리기 #<원 행 id>`)과 `before`/`after` 교환이 말한다.
    **`after.mergedIntoId`는 금지 키다**(R8) — 이 태스크는 그 키를 쓰지도 읽지도 않는다.
    **T6은 이 전부를 방어적으로 읽는다**(키 없음·타입 어긋남 → 빈 배열·409. 옛 초안이 남긴 `after: null`도 그냥 빈 것으로 읽힌다).
    타입을 T5에서 import하지 않는 이유는 T5가 그 타입을 export 계약에 올리지 않았기 때문이다(skeleton Interfaces T5에 없다).
  - T5(`@/curate/apply`)의 **함수** 하나: `collectMergeEvidence(db | tx, fromId: string, toId: string): Promise<{ paperIds: string[]; sectionKeys: string[]; aliasesAdded: string[] }>`
    — "실제로 이관될 것만"(from 링크 − to 기존 링크 · from 절 키 − to 절 키 · {from.slug, from.name, …from.aliases} − to.aliases).
    **R11: 계산은 한 벌이다** — T6은 자기 사본을 만들지 않고 이것을 import한다. `to`의 존재·`status !== "merged"`
    검사는 이 함수의 몫이 아니라 **호출자(applyProposal)**가 먼저 한다(반환형에 null이 없다).
  - 기존(`@/app/api/authors/[id]/author-identity`): `isUuid` — 재사용(정규식 복사 금지, 기관 T5 D8 관례).
  - 기존(`@/classify/entity-kind-tables`): `ENTITY_NOT_FOUND.method = "해당 개념이 없습니다"`(라우트 400 문구에 쓰지 않는다 —
    소비처는 없다. 여기 적는 것은 "안 쓴다"는 결정이다).
- Produces:
```ts
// src/curate/revert.ts
export type RevertMethodResult = { ok: true } | { ok: false; error: string; status: 404 | 409 };
export const REVISION_NOT_FOUND = "되돌릴 원장 행이 없습니다";
export const REVERT_OF_REVERT_ERROR = "되돌리기 행은 다시 되돌릴 수 없습니다 — 새로 병합·개명하세요";
export const NOT_APPLIED_ERROR = "적용된 행만 되돌릴 수 있습니다(제안·무시·이미 되돌린 행 제외)";
export const NEWER_APPLIED_FIRST = "먼저 최신 행을 되돌리세요";
export const UNSUPPORTED_ACTION_ERROR = "분리·폐기는 되돌릴 수 없습니다 — 되돌리기는 병합·개명만";
export const RESTORE_MISSING = "복원할 값이 없는 행입니다(before·병합 대상 포인터 부재)";
/** 라우트의 id 검증용(R7·R20) — 행의 주인 둘: 병합된 from(`methodId`)과 흡수한 to(`after.to`). */
export type RevisionOwner = { methodId: string; to: string | null };
export function loadRevisionOwner(db: Db, revisionId: unknown): Promise<RevisionOwner | null>;
export function revertMethodRevision(db: Db, revisionId: string): Promise<RevertMethodResult>;

// src/curate/proposals.ts
export type ProposalAction = "merge" | "rename" | "split" | "discard";
/** guard = 왜 자동이 아니었나(R15) — T5가 강등 행 `evidence.guard`에 적은 값. split·discard는 애초에 자동이 아니라 null. */
export type ProposalGuard = "user_touched" | "cwc_pair";
export type ProposalRow = {
  revisionId: string; methodId: string; methodName: string;
  action: ProposalAction; reason: string | null; after: unknown;
  guard: ProposalGuard | null; createdAt: Date;
};
export type ProposalResult = { ok: true } | { ok: false; error: string; status: 404 | 409 };
export const PROPOSAL_NOT_FOUND = "해당 제안이 없습니다";
export const NOT_PROPOSED_ERROR = "제안 상태인 행만 적용·무시할 수 있습니다";
export const UNSUPPORTED_PROPOSAL_ERROR = "되돌리기 행은 적용 대상이 아닙니다";
export const MERGE_TARGET_INVALID = "병합 대상이 없거나 병합할 수 없는 개념입니다";
export const RENAME_NAME_MISSING = "적용할 이름이 없는 제안입니다";
export const EMPTY_SPLIT_ERROR = "분리 내용이 비어 있어 적용할 수 없습니다";
export function listProposals(db: Db): Promise<ProposalRow[]>;
export function applyProposal(db: Db, revisionId: string): Promise<ProposalResult>;
export function dismissProposal(db: Db, revisionId: string): Promise<ProposalResult>;
```
- T7·T9가 쓰는 것: `listProposals`(/status 제안 카드 수·목록 — `guard`로 "왜 자동이 아니었나" 문구를 쓴다, R15) ·
  `revertMethodRevision`의 결과 타입.
  **T9 `TimelineRow.revertable`은 같은 술어를 화면에서 계산한다**(R16) — 술어는 여기 그대로 두고, 맞출 쪽은 T9다:
  `status === "applied" ∧ action ∈ {merge, rename} ∧ **그 행의 `method_id`가 같은 행들 중** 더 최신 applied 행이 없음`.
  **그룹 키가 `methodId`라는 것이 계약의 핵심이다**(기관 D8 관례): T6 `revertMethodRevision`의 스택 검사는
  `eq(methodRevisions.methodId, row.methodId)`로 한 개념에 한정되는데, T9 타임라인은 흡수된 개념들의 원장까지
  한 화면에 합치므로 **타임라인 전체의 최신 applied 한 행**으로 계산하면 두 쪽이 갈린다(두 개념을 흡수한 페이지에서
  T6이 허용하는 되돌리기에 버튼이 안 서고, 남의 최신 행이 이 개념의 되돌릴 수 있는 행을 가린다).
  → T9는 **methodId별로 최신 applied를 하나씩** 뽑아 `revertable`을 준다.

**제약(구현자):** `claude -p`·codex 실행 금지 · 실DB 쓰기·마이그레이션 적용 금지(테스트는 PGlite `createTestDb`) ·
dev 서버 재시작·실 네트워크 금지(이 네 파일은 LLM·HTTP를 부르지 않는다 — 검문 `grep -rn "callProvider\|fetch(" src/curate/revert.ts src/curate/proposals.ts src/app/api/concepts` → 0건) ·
작업 트리 타 세션 미커밋 파일 무접촉(이 태스크는 **새 파일만** 만든다) · `git add`는 경로 열거(디렉터리 통째 금지) ·
`.claude/`·`storage/`·`output/`·`.superpowers/` 커밋 금지 · 커밋은 `git commit -F <파일>`(`-m` 금지·BOM 금지) +
트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>` · `docs/ARCHITECTURE.md` 무접촉(T10 소유).

**설계 결정(이 태스크가 확정한 것):**

| # | 결정 | 근거 |
|---|---|---|
| D-T6-1 | merge 되돌리기의 `to`는 **`methods.merged_into_id`**(from 행)에서 **먼저** 읽는다 — 이 결정은 유지한다. 그것이 null일 때만 원장 `after.to`(R8 정본 키)로 **폴백**하고, **둘 다 없으면** 409 `RESTORE_MISSING`. | 살아 있는 포인터가 진실이다(skeleton T2가 컬럼을 계약으로 못박았다) — jsonb는 적힌 시점에 멈춰 있다. 폴백을 두는 이유는 R8이 `after={to,toName}`를 정본으로 확정해 그 키가 더는 T5 사유물이 아니기 때문이고(라우트도 같은 키로 id를 검증한다 — R20), 포인터가 지워진 행에 대해 "복원할 값 없음"을 성급히 내지 않기 위해서다. 폴백 값도 실재하는 개념인지는 그다음 조회가 가른다. |
| D-T6-2 | 계약의 반환형에 **400이 없다**(`404 | 409`). 그래서 uuid 형식 밖 `revisionId`는 DB에 묻지 않고 **404**로 착지한다(저자 선례의 400 자리). 400은 **라우트만** 낸다(id·revisionId 형식, id≠methodId, apply/dismiss 본문). | skeleton Interfaces T6 `Promise<{ ok: true } | { ok: false; error: string; status: 404 | 409 }>`. |
| D-T6-3 | 409가 **네 갈래**다: revert의 revert · status≠applied · 더 최신 applied 행 · **action ∈ {split, discard}**(되돌리기 미구현 영역). 넷째는 브리프의 3종 밖이지만 없으면 split/discard applied 행이 함수를 관통해 아무 복원도 없이 `ok:true`가 된다. | 스펙 §3.3은 merge·rename 복원만 정의한다. |
| D-T6-4 | 절 되돌리기는 `to`에 **아직 있는** 키만 옮기되, **`from`에 같은 키가 다시 생겼으면 건너뛴다**. PK가 `(kind, entityId, sectionKey)`라 그대로 update하면 PK 위반으로 트랜잭션 전체가 날아간다. | merge-method.ts의 절 이동과 대칭(그쪽도 충돌 키는 update 대신 삭제). |
| D-T6-5 | 링크 이동(되돌리기·split 재배분)은 delete+insert가 아니라 **`update paper_methods set method_id`**다 — `source`·`quotes`가 자동 보존된다. `from`에 같은 링크가 이미 있으면 update 대신 `to` 행 삭제(중복 제거). 병합 방향(`mergeMethod`)의 quotes 누수는 **R2로 T2가 고친다** — T6은 고쳐진 뒤를 전제로 쓴다. | paper_methods 실측 4열(schema.ts:734-743). |
| D-T6-6 | 새 개념 slug는 **지역 함수**(`methodSlugBase`+`pickMethodSlug`)다. 공용 `slugify`를 재사용하지 않는다: `src/wiki/slug.ts`는 머리주석이 타 모듈 재사용을 금하고(유니코드 보존), 이 리포의 규율은 "slugify는 모듈마다 자기 규칙의 지역 함수"다(`src/ingest/harvest-cwc.ts:124` 도크·`src/verify/benchmark/parse.ts:45`). 규칙·충돌 사다리는 `src/institutions/slug.ts`(`pickInstitutionSlug`) 동형(base → base-2 → base-3). | 슬러그 드리프트 방지. |
| D-T6-7 | **(코디네이터 판정 R1)** `listProposals`는 `status='proposed'` **전부**를 싣고 `ProposalRow.action`은 4종이다(merge·rename·split·discard). §3.2의 강등된 merge·rename도 /status 카드에서 사람이 [적용]한다 — **가드 없이**(사람이 누른 것이 안전장치의 답이다). merge 적용은 `mergeMethod(db, methodId, after.to)`를 그대로 부르고 **evidence를 T5 applied 행과 같은 형상**(paperIds·sectionKeys·aliasesAdded)으로 적어 **되돌리기가 그대로 열린다**. | R1. |
| D-T6-9 | 적용은 `before`를 **적용 시점의 실제 값**으로 덮어쓴다(제안 적립 시점(T5)의 before는 그 사이 사람이 이름을 고쳤으면 거짓이 되고, 되돌리기가 그 거짓을 복원한다). **덮어쓰되 키는 R8 정본 형상 그대로다** — merge는 `{fromName, fromSlug, toName}`, rename은 `{name, aliases}`(split·discard는 R8이 정한 형상이 없어 `{name, aliases, status}`를 남긴다 — 되돌리기 대상이 아니라 읽는 곳도 없다). 즉 D-T6-9가 정하는 것은 **값을 언제 읽느냐**이고, 어떤 키에 넣느냐는 R8이 정한다. | 원장은 "무엇을 무엇으로 바꿨나"를 적는다. R11이 "T6 결정 ①(적용 시점 before 덮어쓰기) 수용"으로 이 결정을 승인했고, R8은 같은 행의 키 어휘를 고정했다 — 둘은 서로 다른 축이다. |
| D-T6-10 | merge 적용의 evidence는 **T5가 export하는 `collectMergeEvidence`(`@/curate/apply`)를 `mergeMethod` 호출 *전에* 부른 결과**다(호출 뒤에는 from의 링크·절이 이미 옮겨져 "무엇이 옮겨졌는지"를 알 수 없다). **이 태스크는 그 계산의 사본을 만들지 않는다**(R11 — 중복 정의 금지). 계산 규칙(T5 소유)은 mergeMethod 본문과 대칭이다: `paperIds` = from 링크 − to가 이미 갖던 링크 · `sectionKeys` = from 절 키 − to 절 키 · `aliasesAdded` = {from.slug, from.name, …from.aliases} − to.aliases. 그 함수는 null을 내지 않으므로 **to 부재·`status="merged"` 판정은 `applyProposal`이 먼저** 한다(409 `MERGE_TARGET_INVALID`). | 되돌리기가 to의 원래 링크·절·별칭을 from으로 끌어가면 안 되고, 그 경계를 두 모듈이 따로 정의하면 자동 적용(T5)과 사람 적용(T6)의 되돌리기가 조용히 갈린다. |
| D-T6-8 | split 자식 개념은 `firstPaperId = null`, `createdReason = "분리 제안 적용 #<revisionId>"`. `after.into[].paperIds`의 **순서는 LLM이 준 순서**라 "처음 나온 논문"이 아니다 — 없던 인과를 만들지 않는다(entity_revisions.sourcePaperId "여럿이면 null" 관례). | T9 계보 블록은 `createdReason`으로 읽는다. |

---

- [ ] **Step 1: merge 왕복 실패 테스트** — `tests/curate/revert.test.ts`를 아래 내용으로 **새로 만든다**.

```ts
/**
 * revertMethodRevision — 큐레이터 원장 되돌리기(개념 층 스펙 §3.3). 저자 identity-revert·기관 alias revert의
 * 동형이되 되돌릴 것이 네 갈래다(링크·별칭·절·status): merge 되돌리기는 mergeMethod의 **역연산**이다.
 *
 * 규율 셋을 여기서 못박는다.
 *   ① **최신 applied 행만**(저자 스택 규율) — 옛 행만 되감으면 원장이 현실과 갈라진다.
 *   ② **그 사이 사람이 지운 링크는 건너뛴다**(스펙 §3.3) — 되돌리기가 사람의 삭제를 되살리지 않는다.
 *   ③ **이력(entity_revisions)은 이관된 채 둔다** — 인과는 되쓰지 않는다(스펙 §3.3 "이관 이력은 두 곳에 남긴 채").
 * 절은 "to에 아직 있는 키만" 되돌린다(to 우선 규칙과 대칭) — from에 같은 키가 다시 생겼으면 무접촉(PK 충돌 회피).
 */
import { describe, it, expect } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { entityRevisions, entitySections, methodRevisions, methods, paperMethods, papers } from "@/db/schema";
import { revertMethodRevision } from "@/curate/revert";

const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

async function seedPaper(db: TestDb, title: string) {
  const [p] = await db.insert(papers).values({ title, status: "ready" }).returning();
  return p;
}

/** T5 apply가 mergeMethod를 부른 **직후** 상태를 손으로 만든다(링크·별칭·절이 to에 있고 from은 merged). */
async function seedMergedPair(db: TestDb) {
  const p1 = await seedPaper(db, "FlashAttention");
  const p2 = await seedPaper(db, "FlashAttention-2");
  const [to] = await db.insert(methods).values({
    slug: "flash-attention", name: "FlashAttention",
    aliases: ["fa", "flashattn", "Flash Attn"], // fa = to가 원래 갖고 있던 별칭(병합 전)
  }).returning();
  const [from] = await db.insert(methods).values({
    slug: "flashattn", name: "Flash Attn", status: "merged", mergedIntoId: to.id,
  }).returning();

  // 이관된 링크 2건(원래 from의 것) — source·quotes는 옮겨진 그대로
  await db.insert(paperMethods).values([
    { paperId: p1.id, methodId: to.id, source: "note", quotes: ["근거 인용"] },
    { paperId: p2.id, methodId: to.id, source: "cwc", quotes: null },
  ]);
  // 절: to 자신의 definition + from에서 이관된 usage(잠긴 사용자 절)
  await db.insert(entitySections).values([
    { entityKind: "method", entityId: to.id, sectionKey: "definition", text: "to의 정의", actor: "llm" },
    { entityKind: "method", entityId: to.id, sectionKey: "usage", text: "from에서 온 쓰임", actor: "user", lockedAt: at(1) },
  ]);
  // 이관된 절 이력 1행(되돌려도 to에 남아야 한다 — 규율 ③)
  await db.insert(entityRevisions).values({
    entityKind: "method", entityId: to.id, sectionKey: "usage", action: "user_edit", actor: "user",
  });

  const [rev] = await db.insert(methodRevisions).values({
    methodId: from.id, action: "merge", status: "applied", actor: "llm",
    // R8 정본 형상 — applied merge는 before={fromName,fromSlug,toName} · after={to,toName}. `mergedIntoId` 키는 금지다.
    before: { fromName: "Flash Attn", fromSlug: "flashattn", toName: "FlashAttention" },
    after: { to: to.id, toName: "FlashAttention" },
    reason: "같은 방법의 표기 변형",
    evidence: { paperIds: [p1.id, p2.id], sectionKeys: ["usage"], aliasesAdded: ["flashattn", "Flash Attn"] },
    createdAt: at(10),
  }).returning();
  return { from, to, p1, p2, rev };
}

const sectionsOf = (db: TestDb, id: string) =>
  db.select().from(entitySections).where(and(eq(entitySections.entityKind, "method"), eq(entitySections.entityId, id)));
const linksOf = (db: TestDb, id: string) =>
  db.select().from(paperMethods).where(eq(paperMethods.methodId, id));
const methodRow = async (db: TestDb, id: string) =>
  (await db.select().from(methods).where(eq(methods.id, id)))[0];

describe("revertMethodRevision — merge 왕복", () => {
  it("링크·별칭·절이 from으로 돌아오고 from이 다시 active(원장은 reverted + revert 2행)", async () => {
    const db = await createTestDb();
    const { from, to, p1, p2, rev } = await seedMergedPair(db);

    expect(await revertMethodRevision(db, rev.id)).toEqual({ ok: true });

    // ① status·포인터
    const fromRow = await methodRow(db, from.id);
    expect(fromRow.status).toBe("active");
    expect(fromRow.mergedIntoId).toBeNull();

    // ② 링크 — source·quotes까지 그대로 from으로(update 이동이라 열이 보존된다)
    const back = await linksOf(db, from.id);
    expect(back.map((l) => l.paperId).sort()).toEqual([p1.id, p2.id].sort());
    expect(back.find((l) => l.paperId === p1.id)).toMatchObject({ source: "note", quotes: ["근거 인용"] });
    expect(back.find((l) => l.paperId === p2.id)).toMatchObject({ source: "cwc", quotes: null });
    expect(await linksOf(db, to.id)).toHaveLength(0);

    // ③ 별칭 — 흡수한 것만 빠지고 to가 원래 갖던 것은 남는다
    expect((await methodRow(db, to.id)).aliases).toEqual(["fa"]);

    // ④ 절 — 이관된 usage만 from으로(잠금·actor 보존), to의 definition은 무접촉
    const fromSecs = await sectionsOf(db, from.id);
    expect(fromSecs).toHaveLength(1);
    expect(fromSecs[0]).toMatchObject({ sectionKey: "usage", text: "from에서 온 쓰임", actor: "user" });
    expect(fromSecs[0].lockedAt).toEqual(at(1)); // 이동은 편집이 아니다
    expect((await sectionsOf(db, to.id)).map((s) => s.sectionKey)).toEqual(["definition"]);

    // ⑤ 이력은 이관된 채 둔다(규율 ③)
    const hist = await db.select().from(entityRevisions);
    expect(hist).toHaveLength(1);
    expect(hist[0].entityId).toBe(to.id);

    // ⑥ 원장 — revertedBy의 **방향**을 여기서 못박는다(R21): 포인터는 원 행 → 새 revert 행이다.
    const rows = await db.select().from(methodRevisions).where(eq(methodRevisions.methodId, from.id));
    expect(rows).toHaveLength(2);
    const revertRow = rows.find((r) => r.id !== rev.id)!;
    expect(revertRow).toMatchObject({
      action: "revert", status: "applied", actor: "user",
      revertedBy: null, // 되돌리기 행 자신은 아직 아무것에도 무효화되지 않았다
      reason: `사용자 되돌리기 #${rev.id}`,
    });
    expect(rows.find((r) => r.id === rev.id)).toMatchObject({
      status: "reverted",
      revertedBy: revertRow.id, // "이 행은 무엇에 의해 무효가 됐나"(기관 원장 reverted_by_id 동형)
    });
  });

  it("그 사이 사람이 to에서 지운 링크는 건너뛴다 · from에 다시 생긴 절 키는 무접촉(PK 충돌 회피)", async () => {
    const db = await createTestDb();
    const { from, to, p1, p2, rev } = await seedMergedPair(db);
    // 사람이 to에서 p2 링크를 뺐다(개념 페이지 [자동 링크 빼기] — T3 unlink).
    await db.delete(paperMethods).where(and(eq(paperMethods.paperId, p2.id), eq(paperMethods.methodId, to.id)));
    // from에 usage 절이 다시 생겼다(찢어진 원장 방어 — 그대로 update하면 PK 위반).
    await db.insert(entitySections).values({
      entityKind: "method", entityId: from.id, sectionKey: "usage", text: "from이 새로 쓴 쓰임", actor: "llm",
    });

    expect(await revertMethodRevision(db, rev.id)).toEqual({ ok: true });

    expect((await linksOf(db, from.id)).map((l) => l.paperId)).toEqual([p1.id]); // p2는 되살아나지 않는다
    const fromSecs = await sectionsOf(db, from.id);
    expect(fromSecs).toHaveLength(1);
    expect(fromSecs[0].text).toBe("from이 새로 쓴 쓰임"); // from 쪽이 이긴다(무접촉)
    expect((await sectionsOf(db, to.id)).map((s) => s.sectionKey).sort()).toEqual(["definition", "usage"]);
  });
});
```

실행: `npx vitest run --maxWorkers=4 tests/curate/revert.test.ts`
기대: **빨강** — `Failed to resolve import "@/curate/revert"`(파일 없음).

- [ ] **Step 2: revert.ts 최소 구현(merge 갈래)** — `src/curate/revert.ts`를 아래 내용으로 새로 만든다.

```ts
/**
 * 큐레이터 원장 되돌리기(개념 층 스펙 §3.3) — **최신 applied 행 하나**를 되감는다.
 *
 * 저자 identity-revert(원장 행 단위·스택 규율)·기관 alias revert(revert의 revert 409)의 동형이되, 개념은
 * 되돌릴 것이 컬럼 스냅샷 하나가 아니라 **네 갈래**(링크·별칭·절·status)다 — merge 되돌리기는
 * `mergeMethod`(src/notes/merge-method.ts)의 역연산이고, 그 파일의 "to 우선" 규칙과 **대칭**으로 움직인다:
 *   · 링크: evidence.paperIds 중 **to에 아직 있는 것만** from으로(사람이 그 사이 뺀 링크는 되살리지 않는다).
 *     이동은 delete+insert가 아니라 update다 — source·quotes 열이 그대로 따라온다(병합 방향의 quotes 누수는
 *     T2가 mergeMethod에서 고친다 — R2. 되돌리기는 to에 있는 값을 그대로 돌려줄 뿐 없는 값을 만들지 않는다).
 *   · 절: evidence.sectionKeys 중 to에 아직 있는 키만 from으로. **from에 같은 키가 다시 생겼으면 건너뛴다** —
 *     PK가 (kind, entityId, sectionKey)라 그대로 update하면 PK 위반으로 트랜잭션 전체가 날아간다.
 *   · 이력(entity_revisions)은 **옮기지 않는다**(이관된 채 둔다) — 스펙 §3.3. 인과는 되쓰지 않는다.
 *
 * 병합 대상 to는 **methods.merged_into_id**(from 행)에서 **먼저** 읽는다 — 살아 있는 포인터가 진실이고, jsonb는
 * 적힌 시점에 멈춰 있다(merged_into_id는 T2의 계약이다). 그것이 null일 때만 원장 `after.to`로 **폴백**한다:
 * R8이 merge 행의 after를 `{to, toName}`으로 정본화해 그 키는 더는 T5 사유물이 아니다(라우트의 id 검증도
 * 같은 키를 읽는다 — R20). 둘 다 없거나 가리키는 개념이 실재하지 않으면 409 RESTORE_MISSING.
 * `after.mergedIntoId`는 **금지 키**다(R8) — 읽지 않는다.
 *
 * 반환형에 400이 없다(계약: 404 | 409). uuid 형식 밖 revisionId는 DB에 묻기 전에 **404**로 착지한다
 * (저자 쪽 400 자리) — 형식 400은 라우트의 몫이다.
 */
import { and, desc, eq, gt } from "drizzle-orm";
import { entitySections, methodRevisions, methods, paperMethods, SECTION_KEYS } from "@/db/schema";
import type { Db } from "@/db/client";
import { isUuid } from "@/app/api/authors/[id]/author-identity";

export type RevertMethodResult = { ok: true } | { ok: false; error: string; status: 404 | 409 };

export const REVISION_NOT_FOUND = "되돌릴 원장 행이 없습니다";
export const REVERT_OF_REVERT_ERROR = "되돌리기 행은 다시 되돌릴 수 없습니다 — 새로 병합·개명하세요";
export const NOT_APPLIED_ERROR = "적용된 행만 되돌릴 수 있습니다(제안·무시·이미 되돌린 행 제외)";
export const NEWER_APPLIED_FIRST = "먼저 최신 행을 되돌리세요";
export const UNSUPPORTED_ACTION_ERROR = "분리·폐기는 되돌릴 수 없습니다 — 되돌리기는 병합·개명만";
export const RESTORE_MISSING = "복원할 값이 없는 행입니다(before·병합 대상 포인터 부재)";

/** merge 행의 evidence(T5 소유 형상) — 키가 없거나 타입이 어긋나면 "그 갈래는 되돌릴 것이 없음"으로 읽는다. */
type MergeEvidence = { paperIds?: unknown; sectionKeys?: unknown; aliasesAdded?: unknown };
type SectionKey = (typeof SECTION_KEYS)[number];

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/** merge 행의 `after.to`(R8 정본 키) — 없거나 문자열이 아니면 null. `after.mergedIntoId`는 금지 키라 보지 않는다. */
const afterTo = (after: unknown): string | null => {
  const to = (after as { to?: unknown } | null)?.to;
  return typeof to === "string" && to !== "" ? to : null;
};

/**
 * 라우트의 id 일치 검사용(§5 표 1행 · **R7·R20**) — 한 원장 행의 주인은 **둘**이다: 병합된 `from`(`method_id`)과
 * 그것을 흡수한 `to`(`after.to`). 병합 뒤 from 페이지는 리다이렉트로 사라지므로 화면의 [되돌리기]는 언제나
 * **보고 있는 개념**(= to) id로 부른다 — methodId 하나만 비교하면 병합 되돌리기가 **항상 400**이다.
 * 그래서 행 전체를 읽어 둘을 함께 돌려준다. 없는 행·uuid 형식 밖은 null(라우트는 그 경우 본체에 맡겨 404를 낸다).
 */
export type RevisionOwner = { methodId: string; to: string | null };

export async function loadRevisionOwner(db: Db, revisionId: unknown): Promise<RevisionOwner | null> {
  if (!isUuid(revisionId)) return null;
  const [row] = await db
    .select({ methodId: methodRevisions.methodId, after: methodRevisions.after })
    .from(methodRevisions)
    .where(eq(methodRevisions.id, revisionId))
    .limit(1);
  if (!row) return null;
  return { methodId: row.methodId, to: afterTo(row.after) };
}

export async function revertMethodRevision(db: Db, revisionId: string): Promise<RevertMethodResult> {
  if (!isUuid(revisionId)) return { ok: false, status: 404, error: REVISION_NOT_FOUND };

  return db.transaction(async (tx): Promise<RevertMethodResult> => {
    const [row] = await tx.select().from(methodRevisions).where(eq(methodRevisions.id, revisionId)).limit(1);
    if (!row) return { ok: false, status: 404, error: REVISION_NOT_FOUND };
    if (row.action === "revert") return { ok: false, status: 409, error: REVERT_OF_REVERT_ERROR };
    if (row.status !== "applied") return { ok: false, status: 409, error: NOT_APPLIED_ERROR };
    if (row.action !== "merge" && row.action !== "rename") {
      return { ok: false, status: 409, error: UNSUPPORTED_ACTION_ERROR };
    }
    // 스택 규율 — 같은 개념에 더 최신 applied 행이 있으면 무쓰기 409. 동률(createdAt 같음)은 가르지 않는다:
    // id는 defaultRandom()이라 삽입 순서를 담지 않고(기관 D16), 한 회차는 같은 개념에 첫 동작만 적용한다(§3.2).
    const [newer] = await tx
      .select({ id: methodRevisions.id })
      .from(methodRevisions)
      .where(and(
        eq(methodRevisions.methodId, row.methodId),
        eq(methodRevisions.status, "applied"),
        gt(methodRevisions.createdAt, row.createdAt),
      ))
      .orderBy(desc(methodRevisions.createdAt))
      .limit(1);
    if (newer) return { ok: false, status: 409, error: NEWER_APPLIED_FIRST };

    if (row.action === "merge") {
      const fromId = row.methodId;
      const [from] = await tx.select().from(methods).where(eq(methods.id, fromId)).limit(1);
      // 살아 있는 포인터가 먼저, 없으면 원장 after.to로 폴백(D-T6-1) — 둘 다 없으면 복원할 곳이 없다.
      const toId = from?.mergedIntoId ?? afterTo(row.after);
      if (!from || toId == null) return { ok: false, status: 409, error: RESTORE_MISSING };
      const [to] = await tx.select().from(methods).where(eq(methods.id, toId)).limit(1);
      if (!to) return { ok: false, status: 409, error: RESTORE_MISSING };

      const ev = (row.evidence ?? {}) as MergeEvidence;

      // ① 링크 되돌리기(to에 아직 있는 것만)
      const fromPapers = new Set(
        (await tx.select({ paperId: paperMethods.paperId }).from(paperMethods).where(eq(paperMethods.methodId, fromId)))
          .map((l) => l.paperId),
      );
      for (const paperId of strings(ev.paperIds)) {
        const where = and(eq(paperMethods.paperId, paperId), eq(paperMethods.methodId, toId));
        if (fromPapers.has(paperId)) {
          await tx.delete(paperMethods).where(where); // from에 이미 있다 — 중복을 만들지 않는다
          continue;
        }
        const moved = await tx.update(paperMethods).set({ methodId: fromId }).where(where)
          .returning({ paperId: paperMethods.paperId });
        if (moved.length > 0) fromPapers.add(paperId); // 0행 = 사람이 뺀 링크(건너뜀)
      }

      // ② 흡수한 별칭 제거(to가 원래 갖던 것은 남긴다)
      const added = new Set(strings(ev.aliasesAdded));
      if (added.size > 0) {
        await tx.update(methods)
          .set({ aliases: (to.aliases ?? []).filter((a) => !added.has(a)) })
          .where(eq(methods.id, toId));
      }

      // ③ 절 되돌리기(to에 아직 있고 from에 같은 키가 없을 때만 — 머리주석)
      const fromKeys = new Set(
        (await tx.select({ sectionKey: entitySections.sectionKey }).from(entitySections)
          .where(and(eq(entitySections.entityKind, "method"), eq(entitySections.entityId, fromId))))
          .map((s) => s.sectionKey as string),
      );
      const keys = strings(ev.sectionKeys).filter((k): k is SectionKey => (SECTION_KEYS as readonly string[]).includes(k));
      for (const key of keys) {
        if (fromKeys.has(key)) continue;
        await tx.update(entitySections).set({ entityId: fromId }).where(and(
          eq(entitySections.entityKind, "method"),
          eq(entitySections.entityId, toId),
          eq(entitySections.sectionKey, key),
        ));
        fromKeys.add(key);
      }

      // ④ from 되살리기
      await tx.update(methods).set({ status: "active", mergedIntoId: null }).where(eq(methods.id, fromId));
    }

    // revert 행을 먼저 적립하고(before/after 교환 — 원 행이 "무엇을 무엇으로" 바꿨는지의 거울),
    // 그 id를 **원 행의 revertedBy**에 담는다(R21 · 기관 원장 `reverted_by_id` 동형).
    // 방향이 중요하다: revertedBy는 "이 행은 무엇에 의해 무효가 됐나"이지 "이 행이 무엇을 되돌렸나"가 아니다.
    // 그래서 **revert 행 자신의 revertedBy는 null**이고("아직 무효가 아니다"), 무엇을 되돌렸는지는 그 행의
    // reason(`사용자 되돌리기 #<원 행 id>`)이 말한다. 되돌리기의 되돌리기는 action='revert' 가드가 막는다.
    const [revertRow] = await tx.insert(methodRevisions).values({
      methodId: row.methodId, action: "revert", status: "applied", actor: "user",
      before: row.after, after: row.before, reason: `사용자 되돌리기 #${row.id}`,
      evidence: row.evidence, // revertedBy는 넘기지 않는다 → null
    }).returning({ id: methodRevisions.id });
    if (!revertRow) return { ok: false, status: 409, error: RESTORE_MISSING };
    await tx.update(methodRevisions)
      .set({ status: "reverted", revertedBy: revertRow.id })
      .where(eq(methodRevisions.id, row.id));
    return { ok: true };
  });
}
```

실행: `npx vitest run --maxWorkers=4 tests/curate/revert.test.ts` → 기대: **초록 2건**
(rename 갈래는 아직 없지만 merge 테스트만으로는 안 걸린다 — Step 3이 그 구멍을 판다).

- [ ] **Step 3: rename 왕복 실패 테스트 → 구현**

`tests/curate/revert.test.ts` 끝에 아래 `describe`를 잇는다.

```ts
describe("revertMethodRevision — rename 왕복", () => {
  it("before의 name·aliases를 복원하고 원장에 revert 행을 남긴다", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({
      slug: "moe", name: "Mixture-of-Experts (MoE)", aliases: ["MoE", "mixture-of-experts"],
    }).returning();
    const [rev] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "rename", status: "applied", actor: "llm",
      before: { name: "MoE", aliases: ["moe"] },
      after: { name: "Mixture-of-Experts (MoE)", aliases: ["MoE", "mixture-of-experts"] },
      reason: "정식 표기로", evidence: { oldName: "MoE" }, createdAt: at(11),
    }).returning();

    expect(await revertMethodRevision(db, rev.id)).toEqual({ ok: true });

    const row = await methodRow(db, m.id);
    expect(row.name).toBe("MoE");
    expect(row.aliases).toEqual(["moe"]);
    expect(row.status).toBe("active"); // rename 되돌리기는 status·포인터를 안 건드린다
    expect((await db.select().from(methodRevisions).where(eq(methodRevisions.id, rev.id)))[0].status).toBe("reverted");
  });

  it("before에 이름이 없는 rename 행은 409(복원할 값 없음) — 무쓰기", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ slug: "x", name: "X" }).returning();
    const [rev] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "rename", status: "applied", actor: "llm",
      before: null, after: { name: "X" }, reason: "r", createdAt: at(11),
    }).returning();

    expect(await revertMethodRevision(db, rev.id)).toEqual({ ok: false, status: 409, error: RESTORE_MISSING });
    expect((await methodRow(db, m.id)).name).toBe("X");
    expect(await db.select().from(methodRevisions)).toHaveLength(1); // revert 행이 생기지 않았다
  });
});
```

import 줄에 `RESTORE_MISSING`을 더한다:
`import { RESTORE_MISSING, revertMethodRevision } from "@/curate/revert";`

실행: `npx vitest run --maxWorkers=4 tests/curate/revert.test.ts`
기대: **빨강 2건** — 첫째는 `expected "Mixture-of-Experts (MoE)" to be "MoE"`(rename 갈래 미구현), 둘째는
`expected { ok: true } to deeply equal { ok: false, status: 409, … }`.

구현: `src/curate/revert.ts`의 `if (row.action === "merge") { … }` 블록 **닫는 중괄호 바로 뒤**에 else 갈래를 잇는다
(즉 `}` 와 `const [revertRow] = …` 사이).

```ts
    } else {
      // rename 되돌리기 — before의 name·aliases 둘만 되돌린다(slug는 병합 흡수의 열쇠라 개명이 안 건드린다).
      const before = (row.before ?? {}) as { name?: unknown; aliases?: unknown };
      if (typeof before.name !== "string" || before.name.trim() === "") {
        return { ok: false, status: 409, error: RESTORE_MISSING };
      }
      await tx.update(methods)
        .set({ name: before.name, aliases: strings(before.aliases) })
        .where(eq(methods.id, row.methodId));
    }
```

실행: 같은 명령 → 기대: **초록 4건**.

- [ ] **Step 4: 409·404 실패 테스트 → 구현 확인 → 커밋 A**

`tests/curate/revert.test.ts` 끝에 잇는다.

```ts
describe("revertMethodRevision — 거절 4종(무쓰기)", () => {
  it("없는 행·uuid 형식 밖은 404", async () => {
    const db = await createTestDb();
    expect(await revertMethodRevision(db, "00000000-0000-0000-0000-000000000000"))
      .toEqual({ ok: false, status: 404, error: REVISION_NOT_FOUND });
    expect(await revertMethodRevision(db, "not-a-uuid"))
      .toEqual({ ok: false, status: 404, error: REVISION_NOT_FOUND }); // DB에 묻지 않는다(계약에 400이 없다)
  });

  it("되돌리기의 되돌리기 · status≠applied는 409", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ slug: "a", name: "A" }).returning();
    const [rv] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "revert", status: "applied", actor: "user", reason: "r", createdAt: at(12),
    }).returning();
    const [proposed] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "split", status: "proposed", actor: "llm", reason: "r", createdAt: at(9),
    }).returning();

    expect(await revertMethodRevision(db, rv.id)).toEqual({ ok: false, status: 409, error: REVERT_OF_REVERT_ERROR });
    expect(await revertMethodRevision(db, proposed.id)).toEqual({ ok: false, status: 409, error: NOT_APPLIED_ERROR });
  });

  it("같은 개념에 더 최신 applied 행이 있으면 409 — 무쓰기(스택 규율)", async () => {
    const db = await createTestDb();
    const { from, to, rev } = await seedMergedPair(db);
    await db.insert(methodRevisions).values({
      methodId: from.id, action: "rename", status: "applied", actor: "llm",
      before: { name: "Flash Attn", aliases: [] }, after: { name: "Flash Attention", aliases: [] },
      reason: "정식 표기", createdAt: at(12),
    });

    expect(await revertMethodRevision(db, rev.id)).toEqual({ ok: false, status: 409, error: NEWER_APPLIED_FIRST });
    expect((await methodRow(db, from.id)).status).toBe("merged"); // 무쓰기
    expect(await linksOf(db, to.id)).toHaveLength(2);
    expect(await db.select().from(methodRevisions)).toHaveLength(2); // revert 행이 생기지 않았다
  });

  it("split·discard applied 행은 409 — 되돌리기는 병합·개명만(스펙 §3.3)", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ slug: "b", name: "B", status: "discarded" }).returning();
    const [rev] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "discard", status: "applied", actor: "user", reason: "r", createdAt: at(12),
    }).returning();

    expect(await revertMethodRevision(db, rev.id))
      .toEqual({ ok: false, status: 409, error: UNSUPPORTED_ACTION_ERROR });
    expect((await methodRow(db, m.id)).status).toBe("discarded"); // 무쓰기
  });
});
```

import 줄을 최종형으로 바꾼다:
```ts
import {
  NEWER_APPLIED_FIRST, NOT_APPLIED_ERROR, RESTORE_MISSING, REVERT_OF_REVERT_ERROR,
  REVISION_NOT_FOUND, UNSUPPORTED_ACTION_ERROR, revertMethodRevision,
} from "@/curate/revert";
```

실행: `npx vitest run --maxWorkers=4 tests/curate/revert.test.ts` → 기대: **초록 8건**
(거절 4종은 Step 2의 가드가 이미 덮는다 — 이 단계는 그 가드에 **핀**을 박는다. 어느 하나라도 빨가면 Step 2의
가드 순서를 고친다: revert → status → action → 스택).

```bash
npx tsc --noEmit
git add src/curate/revert.ts tests/curate/revert.test.ts
git status --short --cached      # 기대: 위 2경로만
git commit -F <메시지 파일>       # `-m` 금지·BOM 금지·트레일러 포함
```
커밋 메시지 예: `feat(curate): 원장 되돌리기 — merge 역연산(링크·별칭·절·status)·rename 복원·거절 4종`

- [ ] **Step 5: listProposals 실패 테스트** — `tests/curate/proposals.test.ts`를 새로 만든다.

```ts
/**
 * listProposals·applyProposal·dismissProposal — 큐레이터 제안(개념 층 스펙 §3.2 "제안만"·§5 표 2행).
 * 병합·개명은 자동 적용(T5)이고 **분리·폐기는 손실이 커서** 사람이 /status 카드에서 [적용]·[무시]한다.
 *
 * 목록은 status='proposed' **전부**다(action 4종) — §3.2의 강등된 merge·rename 제안(사용자 흔적·cwc 쌍)도
 * 같은 카드에서 사람이 [적용]한다. 적용은 **가드 없이** 실행한다: 안전장치가 물은 것은 "자동으로 해도 되나"였고
 * 사람이 누른 것이 그 질문의 답이다(K3). merge 적용은 evidence를 applied 행 형상으로 적어 되돌리기를 열어 둔다.
 */
import { describe, it, expect } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { methodRevisions, methods, paperMethods, papers } from "@/db/schema";
import {
  EMPTY_SPLIT_ERROR, MERGE_TARGET_INVALID, NOT_PROPOSED_ERROR, PROPOSAL_NOT_FOUND,
  applyProposal, dismissProposal, listProposals,
} from "@/curate/proposals";

const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

async function seedPaper(db: TestDb, title: string) {
  const [p] = await db.insert(papers).values({ title, status: "ready" }).returning();
  return p;
}
async function seedMethod(db: TestDb, slug: string, name: string) {
  const [m] = await db.insert(methods).values({ slug, name }).returning();
  return m;
}
const methodRow = async (db: TestDb, id: string) =>
  (await db.select().from(methods).where(eq(methods.id, id)))[0];
const linksOf = (db: TestDb, id: string) =>
  db.select().from(paperMethods).where(eq(paperMethods.methodId, id));

describe("listProposals", () => {
  it("proposed 4종 전부를 개념 이름과 함께 최신순으로 — applied·dismissed 행만 빠진다", async () => {
    const db = await createTestDb();
    const a = await seedMethod(db, "attention", "Attention");
    const b = await seedMethod(db, "rope", "RoPE");
    const [split] = await db.insert(methodRevisions).values({
      methodId: a.id, action: "split", status: "proposed", actor: "llm",
      after: { into: [{ name: "Self-Attention", paperIds: [] }] }, reason: "두 개념이 섞였다", createdAt: at(10),
    }).returning();
    const [demotedMerge] = await db.insert(methodRevisions).values({
      methodId: a.id, action: "merge", status: "proposed", actor: "llm",
      after: { to: b.id, toName: "RoPE" }, evidence: { guard: "user_touched" },
      reason: "사용자 흔적 — 강등", createdAt: at(11),
    }).returning();
    const [discard] = await db.insert(methodRevisions).values({
      methodId: b.id, action: "discard", status: "proposed", actor: "llm",
      after: {}, reason: "논문 이름이다", createdAt: at(12), // discard의 after는 빈 객체다(R8) — 사유는 reason이 든다
    }).returning();
    await db.insert(methodRevisions).values([
      { methodId: b.id, action: "rename", status: "applied", actor: "llm", reason: "적용됨", createdAt: at(13) },
      { methodId: b.id, action: "split", status: "dismissed", actor: "llm", reason: "무시됨", createdAt: at(14) },
    ]);

    const rows = await listProposals(db);
    expect(rows.map((r) => r.revisionId)).toEqual([discard.id, demotedMerge.id, split.id]); // 최신순
    expect(rows[0]).toMatchObject({ methodId: b.id, methodName: "RoPE", action: "discard", reason: "논문 이름이다" });
    expect(rows[1]).toMatchObject({ methodId: a.id, methodName: "Attention", action: "merge" });
    expect(rows[1].after).toEqual({ to: b.id, toName: "RoPE" });
    expect(rows[2].after).toEqual({ into: [{ name: "Self-Attention", paperIds: [] }] });
    expect(rows[0].createdAt).toEqual(at(12));

    // guard(R15) — "왜 자동이 아니었나"가 카드까지 닿는다. 강등분만 값이 있고, 애초에 자동이 아닌 갈래는 null.
    expect(rows[1].guard).toBe("user_touched");
    expect(rows[0].guard).toBeNull(); // discard — evidence 없음
    expect(rows[2].guard).toBeNull(); // split — evidence 없음
  });

  it("evidence.guard가 어휘 밖이거나 evidence가 배열·문자열이면 guard는 null(카드가 엉뚱한 문구를 쓰지 않는다)", async () => {
    const db = await createTestDb();
    const a = await seedMethod(db, "attention", "Attention");
    await db.insert(methodRevisions).values([
      { methodId: a.id, action: "merge", status: "proposed", actor: "llm",
        after: {}, evidence: { guard: "cwc_pair" }, reason: "CWC 쌍 — 강등", createdAt: at(12) },
      { methodId: a.id, action: "rename", status: "proposed", actor: "llm",
        after: { name: "N", aliases: [] }, evidence: { guard: "무언가" }, reason: "r", createdAt: at(11) },
      { methodId: a.id, action: "rename", status: "proposed", actor: "llm",
        after: { name: "N", aliases: [] }, evidence: ["guard"], reason: "r", createdAt: at(10) },
    ]);

    expect((await listProposals(db)).map((r) => r.guard)).toEqual(["cwc_pair", null, null]);
  });
});
```

실행: `npx vitest run --maxWorkers=4 tests/curate/proposals.test.ts`
기대: **빨강** — `Failed to resolve import "@/curate/proposals"`.

- [ ] **Step 6: proposals.ts 최소 구현(listProposals + 가드)** — `src/curate/proposals.ts`를 새로 만든다.

```ts
/**
 * 큐레이터 제안의 목록·적용·무시(개념 층 스펙 §3.2·§5 표 2행 · 코디네이터 판정 R1).
 *
 * 제안은 두 갈래로 들어온다: ① 손실이 커서 애초에 자동으로 하지 않는 **split·discard**(K3) ② 안전장치
 * (사용자 흔적·cwc 쌍 — §3.2)가 **강등한 merge·rename**. 목록은 둘을 가르지 않고 `status='proposed'` 전부를
 * 싣는다. 적용도 가르지 않는다 — **가드를 다시 걸지 않는다**: 안전장치가 물은 것은 "자동으로 해도 되나"였고,
 * /status 카드에서 사람이 [적용]을 누른 것이 그 질문의 답이다.
 *
 * 목록의 `guard`(R15)는 T5가 강등 행 `evidence.guard`에 적은 값("user_touched"|"cwc_pair")이다 — /status 카드가
 * "왜 자동이 아니었나"를 그 값으로 말한다. 어휘 밖·형상 어긋남은 null(엉뚱한 문구를 쓰지 않는다).
 *
 * 적용의 쓰기:
 *   · merge → `mergeMethod(db, methodId, after.to)`(기존 프리미티브 그대로). **호출 전에** evidence를 만든다 —
 *     계산 자체는 T5가 export한 `collectMergeEvidence`(`./apply`)를 부른다(**R11: 계산은 한 벌, 사본 금지** —
 *     자동 적용과 사람 적용이 서로 다른 경계를 쓰면 되돌리기가 조용히 갈린다). 결과를 applied 행의
 *     `evidence`(paperIds·sectionKeys·aliasesAdded)에 적어야 되돌리기(src/curate/revert.ts)가 그대로 열린다.
 *     호출 뒤에는 from이 비어 무엇이 옮겨졌는지 알 수 없다. 그 함수는 null을 내지 않으므로 **to 부재·이미 병합된
 *     to 판정은 이쪽**이 먼저 한다(409).
 *   · rename → after.name·after.aliases를 개념에 적용.
 *   · split → after.into 각각을 **새 개념**으로(origin 'auto' · created_by 'user' — 사람이 누른 결과다 ·
 *     created_reason에 원장 id). paper_methods는 **update 이동**이라 source·quotes가 따라온다. 원 개념은
 *     링크가 0이면 status 'discarded'(카탈로그에서 내린다 — merged가 아니다: 흡수처가 없다).
 *   · discard → 링크 전량 삭제 + status 'discarded'.
 *   · 넷 다 원장 행을 `status='applied' · actor='user'`로 굳히고 `before`를 **적용 시점의 실제 값**으로
 *     덮어쓴다(제안 적립 시점의 before는 그 사이 사람이 고쳤으면 거짓이다 — 되돌리기가 그 거짓을 복원하면 안 된다).
 *     actor가 user가 되는 것은 부작용이 아니라 계약이다 — 안전장치 `userTouched`(§3.2)가 이 행을 사람 흔적으로
 *     읽어야 다음 회차 큐레이터가 이 개념을 자동 대상에서 뺀다.
 * 새 개념 slug는 **지역 함수**다 — 이 리포의 slugify는 모듈마다 자기 규칙의 지역 함수고(harvest-cwc.ts:124 도크,
 * wiki/slug.ts 머리주석이 재사용을 금한다), 충돌 사다리(base → base-2 → base-3)는 institutions/slug.ts 동형이다.
 */
import { and, desc, eq } from "drizzle-orm";
import { methodRevisions, methods, paperMethods } from "@/db/schema";
import type { Db } from "@/db/client";
import { isUuid } from "@/app/api/authors/[id]/author-identity";
import { mergeMethod } from "@/notes/merge-method";
import { collectMergeEvidence } from "./apply"; // R11 — merge evidence 계산은 T5 소유, 여기선 부르기만 한다

export type ProposalAction = "merge" | "rename" | "split" | "discard";
/** 왜 자동이 아니었나(R15) — T5가 강등 행 evidence.guard에 적는다. split·discard는 애초에 자동이 아니라 null. */
export type ProposalGuard = "user_touched" | "cwc_pair";
export type ProposalRow = {
  revisionId: string; methodId: string; methodName: string;
  action: ProposalAction; reason: string | null; after: unknown;
  guard: ProposalGuard | null; createdAt: Date;
};
export type ProposalResult = { ok: true } | { ok: false; error: string; status: 404 | 409 };

export const PROPOSAL_NOT_FOUND = "해당 제안이 없습니다";
export const NOT_PROPOSED_ERROR = "제안 상태인 행만 적용·무시할 수 있습니다";
export const UNSUPPORTED_PROPOSAL_ERROR = "되돌리기 행은 적용 대상이 아닙니다";
export const MERGE_TARGET_INVALID = "병합 대상이 없거나 병합할 수 없는 개념입니다";
export const RENAME_NAME_MISSING = "적용할 이름이 없는 제안입니다";
export const EMPTY_SPLIT_ERROR = "분리 내용이 비어 있어 적용할 수 없습니다";

/** 강등 사유(R15) — evidence.guard가 어휘 안일 때만 싣는다. 배열·문자열·없는 키는 전부 null(카드가 엉뚱한 문구를 쓰지 않게). */
const PROPOSAL_GUARDS: readonly ProposalGuard[] = ["user_touched", "cwc_pair"];
function readGuard(evidence: unknown): ProposalGuard | null {
  if (evidence == null || typeof evidence !== "object" || Array.isArray(evidence)) return null;
  const g = (evidence as { guard?: unknown }).guard;
  return PROPOSAL_GUARDS.includes(g as ProposalGuard) ? (g as ProposalGuard) : null;
}

export async function listProposals(db: Db): Promise<ProposalRow[]> {
  const rows = await db
    .select({
      revisionId: methodRevisions.id, methodId: methodRevisions.methodId, methodName: methods.name,
      action: methodRevisions.action, reason: methodRevisions.reason,
      after: methodRevisions.after, evidence: methodRevisions.evidence, createdAt: methodRevisions.createdAt,
    })
    .from(methodRevisions)
    .innerJoin(methods, eq(methods.id, methodRevisions.methodId))
    .where(eq(methodRevisions.status, "proposed"))
    .orderBy(desc(methodRevisions.createdAt));
  // 'revert'는 proposed로 적립되지 않는다(되돌리기는 즉시 applied) — 어휘를 좁히는 캐스트 한 줄로 끝낸다.
  // evidence는 ProposalRow에 그대로 싣지 않는다: 화면이 쓰는 것은 guard 한 칸이고, 나머지(paperIds…)는 카드의 몫이 아니다.
  return rows.map(({ evidence, ...r }) => ({
    ...r, action: r.action as ProposalAction, guard: readGuard(evidence),
  }));
}

/** 제안 행 하나를 잠그고 상태를 확인한다 — 적용·무시가 같은 술어를 쓴다(화면과 서버가 같은 말을 한다). */
async function loadProposal(tx: Db, revisionId: string) {
  const [row] = await tx.select().from(methodRevisions).where(eq(methodRevisions.id, revisionId)).limit(1);
  return row ?? null;
}

export async function dismissProposal(db: Db, revisionId: string): Promise<ProposalResult> {
  if (!isUuid(revisionId)) return { ok: false, status: 404, error: PROPOSAL_NOT_FOUND };
  return db.transaction(async (tx): Promise<ProposalResult> => {
    const row = await loadProposal(tx, revisionId);
    if (!row) return { ok: false, status: 404, error: PROPOSAL_NOT_FOUND };
    if (row.status !== "proposed") return { ok: false, status: 409, error: NOT_PROPOSED_ERROR };
    // action을 가리지 않는다 — 강등된 merge·rename 제안도 치울 수 있어야 /status가 비워진다(머리주석).
    await tx.update(methodRevisions).set({ status: "dismissed" }).where(eq(methodRevisions.id, row.id));
    return { ok: true };
  });
}
```

실행: `npx vitest run --maxWorkers=4 tests/curate/proposals.test.ts`
기대: **빨강** — `applyProposal is not a function`(아직 없다). listProposals 테스트 2건 자체는 통과한다.
(`mergeMethod`·`collectMergeEvidence` import는 Step 9의 `applyProposal`이 쓴다 — 이 단계에선 미사용이지만
`tsconfig.json`에 `noUnusedLocals`가 없어 `npx tsc --noEmit`은 조용하다. 최종형 import를 한 번에 적어 둔다.)

- [ ] **Step 7: split 적용 실패 테스트 → 구현**

`tests/curate/proposals.test.ts` 끝에 잇는다.

```ts
describe("applyProposal — split", () => {
  it("into 각각을 새 개념으로(origin auto·createdBy user) · 링크를 source·quotes째 옮긴다", async () => {
    const db = await createTestDb();
    const p1 = await seedPaper(db, "P1");
    const p2 = await seedPaper(db, "P2");
    const p3 = await seedPaper(db, "P3");
    const src = await seedMethod(db, "attention", "Attention");
    await db.insert(paperMethods).values([
      { paperId: p1.id, methodId: src.id, source: "note", quotes: ["근거 1"] },
      { paperId: p2.id, methodId: src.id, source: "cwc", quotes: null },
      { paperId: p3.id, methodId: src.id, source: "note_auto", quotes: ["근거 3"] },
    ]);
    const [rev] = await db.insert(methodRevisions).values({
      methodId: src.id, action: "split", status: "proposed", actor: "llm",
      after: { into: [
        { name: "Self-Attention", paperIds: [p1.id] },
        { name: "Cross Attention!", paperIds: [p2.id] },
      ] },
      reason: "두 개념이 섞였다", createdAt: at(10),
    }).returning();

    expect(await applyProposal(db, rev.id)).toEqual({ ok: true });

    const all = await db.select().from(methods);
    const self = all.find((m) => m.name === "Self-Attention")!;
    const cross = all.find((m) => m.name === "Cross Attention!")!;
    expect(self.slug).toBe("self-attention");
    expect(cross.slug).toBe("cross-attention"); // 비영숫자는 대시·양끝 정리
    expect(self).toMatchObject({ origin: "auto", createdBy: "user", status: "active" });
    expect(self.createdReason).toBe(`분리 제안 적용 #${rev.id}`);

    expect((await linksOf(db, self.id))[0]).toMatchObject({ paperId: p1.id, source: "note", quotes: ["근거 1"] });
    expect((await linksOf(db, cross.id))[0]).toMatchObject({ paperId: p2.id, source: "cwc", quotes: null });

    // 원 개념은 남은 링크(p3)가 있으므로 active 유지
    expect((await linksOf(db, src.id)).map((l) => l.paperId)).toEqual([p3.id]);
    expect((await methodRow(db, src.id)).status).toBe("active");

    const [after] = await db.select().from(methodRevisions).where(eq(methodRevisions.id, rev.id));
    expect(after).toMatchObject({ status: "applied", actor: "user" });
  });

  it("링크가 0이 되면 원 개념은 discarded · slug 충돌은 -2로 · 없는 링크는 건너뛴다", async () => {
    const db = await createTestDb();
    const p1 = await seedPaper(db, "P1");
    const gone = await seedPaper(db, "링크 없는 논문");
    await seedMethod(db, "self-attention", "먼저 있던 개념"); // slug 선점
    const src = await seedMethod(db, "attention", "Attention");
    await db.insert(paperMethods).values({ paperId: p1.id, methodId: src.id, source: "note", quotes: null });
    const [rev] = await db.insert(methodRevisions).values({
      methodId: src.id, action: "split", status: "proposed", actor: "llm",
      after: { into: [{ name: "Self-Attention", paperIds: [p1.id, gone.id] }] },
      reason: "r", createdAt: at(10),
    }).returning();

    expect(await applyProposal(db, rev.id)).toEqual({ ok: true });

    const created = (await db.select().from(methods)).find((m) => m.name === "Self-Attention")!;
    expect(created.slug).toBe("self-attention-2");
    expect((await linksOf(db, created.id)).map((l) => l.paperId)).toEqual([p1.id]); // gone은 링크가 없어 건너뜀
    expect(await linksOf(db, src.id)).toHaveLength(0);
    expect((await methodRow(db, src.id)).status).toBe("discarded");
  });

  it("into가 비어 있으면 409 — 무쓰기", async () => {
    const db = await createTestDb();
    const src = await seedMethod(db, "attention", "Attention");
    const [rev] = await db.insert(methodRevisions).values({
      methodId: src.id, action: "split", status: "proposed", actor: "llm",
      after: { into: [] }, reason: "r", createdAt: at(10),
    }).returning();

    expect(await applyProposal(db, rev.id)).toEqual({ ok: false, status: 409, error: EMPTY_SPLIT_ERROR });
    expect(await db.select().from(methods)).toHaveLength(1);
    expect((await db.select().from(methodRevisions))[0].status).toBe("proposed");
  });
});
```

실행: `npx vitest run --maxWorkers=4 tests/curate/proposals.test.ts`
기대: **빨강 3건** — `applyProposal is not a function`.

구현: `src/curate/proposals.ts`의 `dismissProposal` **앞에** slug 헬퍼와 `applyProposal`을 넣는다.

```ts
/** 개념 slug 규칙 — 지역 함수(머리주석). 규칙은 harvest-cwc.ts benchmarkSlug 동형(소문자·비영숫자→대시·양끝 정리). */
function methodSlugBase(name: string): string {
  const base = name.normalize("NFC").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return base === "" ? "concept" : base;
}

/** 충돌 사다리 base → base-2 → base-3 …(institutions/slug.ts pickInstitutionSlug 동형 — 점유 집합은 호출자가 넘긴다). */
function pickMethodSlug(name: string, taken: ReadonlySet<string>): string {
  const base = methodSlugBase(name);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const s = `${base}-${n}`;
    if (!taken.has(s)) return s;
  }
}

/** split 제안의 after(T5 소유 형상) — 이름이 빈 조각·paperIds 아닌 값은 버린다. */
function parseSplitInto(after: unknown): { name: string; paperIds: string[] }[] {
  const into = (after as { into?: unknown } | null)?.into;
  if (!Array.isArray(into)) return [];
  const out: { name: string; paperIds: string[] }[] = [];
  for (const raw of into) {
    const part = raw as { name?: unknown; paperIds?: unknown };
    if (typeof part?.name !== "string" || part.name.trim() === "") continue;
    const paperIds = Array.isArray(part.paperIds) ? part.paperIds.filter((x): x is string => typeof x === "string") : [];
    out.push({ name: part.name.trim(), paperIds });
  }
  return out;
}

export async function applyProposal(db: Db, revisionId: string): Promise<ProposalResult> {
  if (!isUuid(revisionId)) return { ok: false, status: 404, error: PROPOSAL_NOT_FOUND };
  return db.transaction(async (tx): Promise<ProposalResult> => {
    const row = await loadProposal(tx, revisionId);
    if (!row) return { ok: false, status: 404, error: PROPOSAL_NOT_FOUND };
    if (row.status !== "proposed") return { ok: false, status: 409, error: NOT_PROPOSED_ERROR };
    // 이 줄은 **Step 9에서 걷어낸다**(merge·rename 갈래가 붙으면 'revert'만 대상 밖이다 — R1).
    if (row.action !== "split" && row.action !== "discard") {
      return { ok: false, status: 409, error: UNSUPPORTED_PROPOSAL_ERROR };
    }

    if (row.action === "split") {
      const into = parseSplitInto(row.after);
      if (into.length === 0) return { ok: false, status: 409, error: EMPTY_SPLIT_ERROR };

      // slug 점유는 트랜잭션 시작 시점의 전량 + 이번에 만든 것(사다리가 자기들끼리도 충돌하지 않게).
      const taken = new Set((await tx.select({ slug: methods.slug }).from(methods)).map((m) => m.slug));
      for (const part of into) {
        const slug = pickMethodSlug(part.name, taken);
        taken.add(slug);
        const [created] = await tx.insert(methods).values({
          name: part.name, slug, origin: "auto", status: "active", aliases: [],
          createdBy: "user", createdReason: `분리 제안 적용 #${row.id}`,
          // firstPaperId는 null — paperIds의 순서는 LLM이 준 순서라 "처음 나온 논문"이 아니다(없던 인과 금지).
        }).returning({ id: methods.id });
        if (!created) return { ok: false, status: 409, error: EMPTY_SPLIT_ERROR };

        for (const paperId of part.paperIds) {
          // update 이동 — source·quotes가 따라온다. 원 개념에 그 링크가 없으면 0행(건너뜀).
          await tx.update(paperMethods).set({ methodId: created.id }).where(and(
            eq(paperMethods.paperId, paperId), eq(paperMethods.methodId, row.methodId),
          ));
        }
      }
      const left = await tx.select({ paperId: paperMethods.paperId }).from(paperMethods)
        .where(eq(paperMethods.methodId, row.methodId));
      if (left.length === 0) {
        // 흡수처가 없으니 merged가 아니라 discarded다(§3.2 — 카탈로그에서 내린다).
        await tx.update(methods).set({ status: "discarded" }).where(eq(methods.id, row.methodId));
      }
    } else {
      await tx.delete(paperMethods).where(eq(paperMethods.methodId, row.methodId));
      await tx.update(methods).set({ status: "discarded" }).where(eq(methods.id, row.methodId));
    }

    // actor='user'는 계약이다 — userTouched(§3.2)가 이 행을 사람 흔적으로 읽는다(머리주석).
    await tx.update(methodRevisions).set({ status: "applied", actor: "user" }).where(eq(methodRevisions.id, row.id));
    return { ok: true };
  });
}
```

실행: 같은 명령 → 기대: **초록 5건**(listProposals 2 · split 3).

- [ ] **Step 8: discard 적용·dismiss·거절 실패 테스트 → 통과**

`tests/curate/proposals.test.ts` 끝에 잇는다.

```ts
describe("applyProposal — discard · dismissProposal · 거절", () => {
  it("discard 적용 — 링크 전량 삭제 + status discarded + 원장 applied/user", async () => {
    const db = await createTestDb();
    const p1 = await seedPaper(db, "P1");
    const m = await seedMethod(db, "flashattention-2-paper", "FlashAttention-2");
    await db.insert(paperMethods).values({ paperId: p1.id, methodId: m.id, source: "note", quotes: ["근거"] });
    const [rev] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "discard", status: "proposed", actor: "llm",
      after: {}, reason: "논문 이름이다", createdAt: at(10), // R8 — discard의 after는 빈 객체(applyProposal은 읽지 않는다)
    }).returning();

    expect(await applyProposal(db, rev.id)).toEqual({ ok: true });
    expect(await linksOf(db, m.id)).toHaveLength(0);
    expect((await methodRow(db, m.id)).status).toBe("discarded");
    expect((await db.select().from(methodRevisions).where(eq(methodRevisions.id, rev.id)))[0])
      .toMatchObject({ status: "applied", actor: "user" });
  });

  it("무시 — status dismissed(개념·링크 무접촉) · 강등된 merge 제안도 치울 수 있다", async () => {
    const db = await createTestDb();
    const p1 = await seedPaper(db, "P1");
    const m = await seedMethod(db, "rope", "RoPE");
    await db.insert(paperMethods).values({ paperId: p1.id, methodId: m.id, source: "note", quotes: null });
    const [split] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "split", status: "proposed", actor: "llm",
      after: { into: [{ name: "X", paperIds: [p1.id] }] }, reason: "r", createdAt: at(10),
    }).returning();
    const [demoted] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "merge", status: "proposed", actor: "llm", reason: "사용자 흔적 — 강등", createdAt: at(11),
    }).returning();

    expect(await dismissProposal(db, split.id)).toEqual({ ok: true });
    expect(await dismissProposal(db, demoted.id)).toEqual({ ok: true }); // action을 가리지 않는다
    expect((await db.select().from(methodRevisions).where(eq(methodRevisions.id, split.id)))[0].status).toBe("dismissed");
    expect(await listProposals(db)).toEqual([]);
    expect((await methodRow(db, m.id)).status).toBe("active");
    expect(await linksOf(db, m.id)).toHaveLength(1);
    expect(await db.select().from(methods)).toHaveLength(1); // 새 개념이 생기지 않았다
  });

  it("없는 행·uuid 형식 밖 404 · 두 번째 적용 409 · 적용된 행의 무시 409", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "rope", "RoPE");
    const [discard] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "discard", status: "proposed", actor: "llm", reason: "r", createdAt: at(10),
    }).returning();

    expect(await applyProposal(db, "00000000-0000-0000-0000-000000000000"))
      .toEqual({ ok: false, status: 404, error: PROPOSAL_NOT_FOUND });
    expect(await applyProposal(db, "not-a-uuid")).toEqual({ ok: false, status: 404, error: PROPOSAL_NOT_FOUND });
    expect(await applyProposal(db, discard.id)).toEqual({ ok: true });
    expect(await applyProposal(db, discard.id)).toEqual({ ok: false, status: 409, error: NOT_PROPOSED_ERROR });
    expect(await dismissProposal(db, discard.id)).toEqual({ ok: false, status: 409, error: NOT_PROPOSED_ERROR });
  });
});
```

실행: `npx vitest run --maxWorkers=4 tests/curate/proposals.test.ts` → 기대: **초록 8건**(listProposals 2 · split 3 · 이 스텝 3).

- [ ] **Step 9: 강등된 merge·rename 제안 적용(R1) 실패 테스트 → 구현 → 커밋 B**

먼저 `tests/curate/proposals.test.ts`의 import 두 줄을 **최종형**으로 바꾼다(새 테스트가 쓰는 것들).

```ts
import { entitySections, methodRevisions, methods, paperMethods, papers } from "@/db/schema";
import {
  EMPTY_SPLIT_ERROR, MERGE_TARGET_INVALID, NOT_PROPOSED_ERROR, PROPOSAL_NOT_FOUND, RENAME_NAME_MISSING,
  applyProposal, dismissProposal, listProposals,
} from "@/curate/proposals";
import { revertMethodRevision } from "@/curate/revert";
```

파일 끝에 잇는다.

```ts
describe("applyProposal — 강등된 merge·rename 제안(R1: 사람이 누르면 가드 없이 적용)", () => {
  it("merge 적용 — mergeMethod 실행 + evidence는 **실제로 옮겨진 것만** → 그 행을 그대로 되돌릴 수 있다", async () => {
    const db = await createTestDb();
    const p1 = await seedPaper(db, "P1");
    const p2 = await seedPaper(db, "P2");
    const from = await seedMethod(db, "flashattn", "Flash Attn");
    const to = await seedMethod(db, "flash-attention", "FlashAttention");
    await db.insert(paperMethods).values([
      { paperId: p1.id, methodId: from.id, source: "note", quotes: ["근거 1"] },
      { paperId: p2.id, methodId: from.id, source: "note", quotes: null },
      { paperId: p2.id, methodId: to.id, source: "cwc", quotes: null }, // to가 이미 갖던 링크(이관 아님)
    ]);
    await db.insert(entitySections).values([
      { entityKind: "method", entityId: from.id, sectionKey: "usage", text: "from의 쓰임", actor: "llm" },
      { entityKind: "method", entityId: from.id, sectionKey: "definition", text: "from의 정의", actor: "llm" },
      { entityKind: "method", entityId: to.id, sectionKey: "definition", text: "to의 정의", actor: "llm" }, // 충돌 키(to 우선)
    ]);
    const [rev] = await db.insert(methodRevisions).values({
      methodId: from.id, action: "merge", status: "proposed", actor: "llm",
      after: { to: to.id, toName: "FlashAttention" }, reason: "사용자 흔적 — 강등", createdAt: at(10),
    }).returning();

    expect(await applyProposal(db, rev.id)).toEqual({ ok: true });

    expect(await methodRow(db, from.id)).toMatchObject({ status: "merged", mergedIntoId: to.id });
    const [applied] = await db.select().from(methodRevisions).where(eq(methodRevisions.id, rev.id));
    expect(applied).toMatchObject({ status: "applied", actor: "user" });
    // R8 형상(applied merge) + D-T6-9(값은 **적용 시점**의 실제 값 — 제안 적립 시점의 것이 아니다)
    expect(applied.before).toEqual({ fromName: "Flash Attn", fromSlug: "flashattn", toName: "FlashAttention" });
    expect(applied.after).toEqual({ to: to.id, toName: "FlashAttention" }); // toName은 적용 시점의 to 이름으로 굳힌다
    expect(applied.evidence).toEqual({
      paperIds: [p1.id],            // p2는 to가 이미 갖고 있었다 — 되돌리기가 to의 링크를 끌어가면 안 된다
      sectionKeys: ["usage"],       // definition은 충돌로 버려졌다(이관 아님)
      aliasesAdded: ["flashattn", "Flash Attn"],
    });

    // R1의 요구 — 되돌리기가 그대로 열린다
    expect(await revertMethodRevision(db, rev.id)).toEqual({ ok: true });
    expect(await methodRow(db, from.id)).toMatchObject({ status: "active", mergedIntoId: null });
    expect((await linksOf(db, from.id)).map((l) => l.paperId)).toEqual([p1.id]);
    expect((await linksOf(db, to.id)).map((l) => l.paperId)).toEqual([p2.id]);
    expect((await methodRow(db, to.id)).aliases).toEqual([]);
    const backSecs = await db.select().from(entitySections)
      .where(and(eq(entitySections.entityKind, "method"), eq(entitySections.entityId, from.id)));
    expect(backSecs.map((s) => s.sectionKey)).toEqual(["usage"]);
  });

  it("rename 적용 — after의 name·aliases 적용 · before는 적용 시점 실제 값 · 되돌리면 원상", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "moe", "MoE");
    await db.update(methods).set({ aliases: ["moe"] }).where(eq(methods.id, m.id));
    const [rev] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "rename", status: "proposed", actor: "llm",
      after: { name: "Mixture-of-Experts (MoE)", aliases: ["MoE", "moe"] },
      reason: "사용자 개명 이력 — 강등", createdAt: at(10),
    }).returning();

    expect(await applyProposal(db, rev.id)).toEqual({ ok: true });
    expect(await methodRow(db, m.id)).toMatchObject({ name: "Mixture-of-Experts (MoE)", aliases: ["MoE", "moe"] });
    const [applied] = await db.select().from(methodRevisions).where(eq(methodRevisions.id, rev.id));
    expect(applied).toMatchObject({ status: "applied", actor: "user" });
    expect(applied.before).toEqual({ name: "MoE", aliases: ["moe"] }); // R8 형상(applied rename) · 적용 시점의 값

    expect(await revertMethodRevision(db, rev.id)).toEqual({ ok: true });
    expect(await methodRow(db, m.id)).toMatchObject({ name: "MoE", aliases: ["moe"] });
  });

  it("after.to가 없거나·자기 자신·실재하지 않거나·이미 병합된 개념이면 409 · rename에 이름이 없으면 409 — 무쓰기", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "a", "A");
    const dead = await seedMethod(db, "dead", "Dead"); // 이미 흡수된 개념 — 병합 대상이 될 수 없다
    const live = await seedMethod(db, "live", "Live");
    await db.update(methods).set({ status: "merged", mergedIntoId: live.id }).where(eq(methods.id, dead.id));
    const [noTarget] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "merge", status: "proposed", actor: "llm", after: null, reason: "r", createdAt: at(10),
    }).returning();
    const [selfMerge] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "merge", status: "proposed", actor: "llm", after: { to: m.id }, reason: "r", createdAt: at(11),
    }).returning();
    const [ghost] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "merge", status: "proposed", actor: "llm",
      after: { to: "00000000-0000-0000-0000-000000000000" }, reason: "r", createdAt: at(9),
    }).returning();
    const [deadTarget] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "merge", status: "proposed", actor: "llm",
      after: { to: dead.id, toName: "Dead" }, reason: "r", createdAt: at(8),
    }).returning();
    const [noName] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "rename", status: "proposed", actor: "llm", after: {}, reason: "r", createdAt: at(12),
    }).returning();

    expect(await applyProposal(db, noTarget.id)).toEqual({ ok: false, status: 409, error: MERGE_TARGET_INVALID });
    expect(await applyProposal(db, selfMerge.id)).toEqual({ ok: false, status: 409, error: MERGE_TARGET_INVALID });
    // 이 둘은 collectMergeEvidence(T5)가 아니라 **applyProposal이 먼저** 가른다 — 그 함수는 null을 내지 않는다(D-T6-10).
    expect(await applyProposal(db, ghost.id)).toEqual({ ok: false, status: 409, error: MERGE_TARGET_INVALID });
    expect(await applyProposal(db, deadTarget.id)).toEqual({ ok: false, status: 409, error: MERGE_TARGET_INVALID });
    expect(await applyProposal(db, noName.id)).toEqual({ ok: false, status: 409, error: RENAME_NAME_MISSING });
    expect((await methodRow(db, m.id)).status).toBe("active");
    expect((await db.select().from(methodRevisions)).every((r) => r.status === "proposed")).toBe(true);
  });
});
```

실행: `npx vitest run --maxWorkers=4 tests/curate/proposals.test.ts`
기대: **빨강 3건** — merge·rename 제안이 Step 7의 임시 가드에 막혀 `{ ok: false, status: 409, error: UNSUPPORTED_PROPOSAL_ERROR }`가
돌아온다(`expected { ok: false, … } to deeply equal { ok: true }`).

구현: `src/curate/proposals.ts`에서 **`applyProposal` 함수 전체를 아래로 바꾼다**(slug 헬퍼 둘과 `parseSplitInto`는
그대로 둔다). **evidence 계산 헬퍼는 이 파일에 만들지 않는다** — Step 6에서 이미 적어 둔
`import { collectMergeEvidence } from "./apply";`가 T5의 한 벌을 그대로 쓴다(R11: 중복 정의 금지).
그 함수의 계약은 Interfaces Consumes에 적은 그대로다: `(db | tx, fromId, toId)` → `{ paperIds, sectionKeys, aliasesAdded }`,
**null을 내지 않는다** — 그래서 `to`의 존재·`status !== "merged"` 판정은 아래 `applyProposal`이 **먼저** 한다.

```ts
export async function applyProposal(db: Db, revisionId: string): Promise<ProposalResult> {
  if (!isUuid(revisionId)) return { ok: false, status: 404, error: PROPOSAL_NOT_FOUND };
  return db.transaction(async (tx): Promise<ProposalResult> => {
    const row = await loadProposal(tx, revisionId);
    if (!row) return { ok: false, status: 404, error: PROPOSAL_NOT_FOUND };
    if (row.status !== "proposed") return { ok: false, status: 409, error: NOT_PROPOSED_ERROR };
    // 안전장치(§3.2)를 **다시 걸지 않는다**(R1) — 그 질문의 답이 사람의 [적용] 클릭이다. 'revert'만 대상 밖.
    if (row.action === "revert") return { ok: false, status: 409, error: UNSUPPORTED_PROPOSAL_ERROR };

    const [target] = await tx.select().from(methods).where(eq(methods.id, row.methodId)).limit(1);
    if (!target) return { ok: false, status: 404, error: PROPOSAL_NOT_FOUND }; // cascade라 정상 경로엔 없다

    if (row.action === "merge") {
      const to = (row.after as { to?: unknown } | null)?.to;
      if (typeof to !== "string" || to === row.methodId) {
        return { ok: false, status: 409, error: MERGE_TARGET_INVALID };
      }
      // collectMergeEvidence(T5)는 null을 내지 않는다 — 대상이 쓸 수 있는 개념인지는 여기서 먼저 가른다(D-T6-10).
      const [toRow] = await tx.select().from(methods).where(eq(methods.id, to)).limit(1);
      if (!toRow || toRow.status === "merged") return { ok: false, status: 409, error: MERGE_TARGET_INVALID };
      // **호출 전에** — 뒤에는 from이 비어 무엇이 옮겨졌는지 알 수 없다. 계산은 T5의 한 벌을 그대로 쓴다(R11).
      const evidence = await collectMergeEvidence(tx, row.methodId, to);
      // 트랜잭션 안에서 부르면 savepoint다(기관 rebuild 선례) — mergeMethod는 자기 transaction을 연다.
      const merged = await mergeMethod(tx, row.methodId, to);
      if (!merged.ok) return { ok: false, status: 409, error: MERGE_TARGET_INVALID };
      // R8 형상 + D-T6-9(값은 적용 시점의 실제 값). after의 toName도 여기서 굳힌다 — 제안 행의 toName은
      // 적립 시점의 이름이라 그 사이 개명됐으면 거짓이고, T9 라벨이 그것을 읽는다.
      await tx.update(methodRevisions)
        .set({
          status: "applied", actor: "user",
          before: { fromName: target.name, fromSlug: target.slug, toName: toRow.name },
          after: { to, toName: toRow.name },
          evidence,
        })
        .where(eq(methodRevisions.id, row.id));
      return { ok: true };
    }

    // merge 밖 세 갈래의 before — rename은 R8 형상 {name, aliases}, split·discard는 R8이 정한 형상이 없어
    // {name, aliases, status}를 남긴다(되돌리기 대상이 아니라 읽는 곳도 없다). 값은 전부 **적용 시점**의 것이다.
    const before = row.action === "rename"
      ? { name: target.name, aliases: target.aliases ?? [] }
      : { name: target.name, aliases: target.aliases ?? [], status: target.status };

    if (row.action === "rename") {
      const after = (row.after ?? {}) as { name?: unknown; aliases?: unknown };
      if (typeof after.name !== "string" || after.name.trim() === "") {
        return { ok: false, status: 409, error: RENAME_NAME_MISSING };
      }
      const aliases = Array.isArray(after.aliases) ? after.aliases.filter((a): a is string => typeof a === "string") : [];
      await tx.update(methods).set({ name: after.name.trim(), aliases }).where(eq(methods.id, row.methodId));
    } else if (row.action === "split") {
      const into = parseSplitInto(row.after);
      if (into.length === 0) return { ok: false, status: 409, error: EMPTY_SPLIT_ERROR };

      // slug 점유는 트랜잭션 시작 시점의 전량 + 이번에 만든 것(사다리가 자기들끼리도 충돌하지 않게).
      const taken = new Set((await tx.select({ slug: methods.slug }).from(methods)).map((m) => m.slug));
      for (const part of into) {
        const slug = pickMethodSlug(part.name, taken);
        taken.add(slug);
        const [created] = await tx.insert(methods).values({
          name: part.name, slug, origin: "auto", status: "active", aliases: [],
          createdBy: "user", createdReason: `분리 제안 적용 #${row.id}`,
          // firstPaperId는 null — paperIds의 순서는 LLM이 준 순서라 "처음 나온 논문"이 아니다(없던 인과 금지).
        }).returning({ id: methods.id });
        if (!created) return { ok: false, status: 409, error: EMPTY_SPLIT_ERROR };

        for (const paperId of part.paperIds) {
          // update 이동 — source·quotes가 따라온다. 원 개념에 그 링크가 없으면 0행(건너뜀).
          await tx.update(paperMethods).set({ methodId: created.id }).where(and(
            eq(paperMethods.paperId, paperId), eq(paperMethods.methodId, row.methodId),
          ));
        }
      }
      const left = await tx.select({ paperId: paperMethods.paperId }).from(paperMethods)
        .where(eq(paperMethods.methodId, row.methodId));
      if (left.length === 0) {
        // 흡수처가 없으니 merged가 아니라 discarded다(§3.2 — 카탈로그에서 내린다).
        await tx.update(methods).set({ status: "discarded" }).where(eq(methods.id, row.methodId));
      }
    } else {
      await tx.delete(paperMethods).where(eq(paperMethods.methodId, row.methodId));
      await tx.update(methods).set({ status: "discarded" }).where(eq(methods.id, row.methodId));
    }

    // actor='user'는 계약이다 — userTouched(§3.2)가 이 행을 사람 흔적으로 읽는다(머리주석).
    await tx.update(methodRevisions)
      .set({ status: "applied", actor: "user", before })
      .where(eq(methodRevisions.id, row.id));
    return { ok: true };
  });
}
```

실행: `npx vitest run --maxWorkers=4 tests/curate/revert.test.ts tests/curate/proposals.test.ts`
기대: **초록 19건**(revert 8 · proposals 11 — merge 적용 뒤 되돌리기 왕복이 두 모듈을 한 줄로 잇는다).
이 왕복이 R8·R11의 **실측 핀**이다: 적용이 쓴 `evidence`를 되돌리기가 그대로 역재생하므로, T5의
`collectMergeEvidence` 경계가 바뀌면 여기서 빨갛게 드러난다(사본이 없으니 한쪽만 조용히 어긋날 수 없다).

```bash
npx tsc --noEmit
git add src/curate/proposals.ts tests/curate/proposals.test.ts
git status --short --cached      # 기대: 위 2경로만
git commit -F <메시지 파일>
```
커밋 메시지 예: `feat(curate): 제안 목록·적용·무시 4종 — 강등 merge/rename도 사람이 적용(evidence 기록으로 되돌리기 열림)`

- [ ] **Step 10: 라우트 2개 실패 테스트** — `tests/api/concept-curate-routes.test.ts`를 새로 만든다.

```ts
/**
 * POST /api/concepts/[id]/revert · POST /api/concepts/proposals/[revisionId] — 얇은 어댑터의 **상태 코드 핀**
 * (개념 층 스펙 §5 표 1·2행). 본체는 src/curate/{revert,proposals}.ts에서 따로 검증하므로 여기서 보는 것은
 * 라우트만 답할 수 있는 것들이다: **경로 id가 그 행의 주인이 아닐 때 400** · 본문 형식 400 · 결과 status 전달.
 *
 * "주인"은 **둘**이다(R7·R20): 병합된 `from`(`method_id`)과 그것을 흡수한 `to`(`after.to`). 병합 뒤 from 페이지는
 * 리다이렉트로 사라지므로 화면의 [되돌리기]는 **보고 있는 개념**(= to) id로 부른다 — 그래서 둘 다 200이어야 하고,
 * 그 밖의 개념 id만 400이다. 이 describe의 두 it가 그 두 입구를 각각 못박는다.
 *
 * 기법: 라우트는 `@/db/client`의 싱글턴 db를 쓰므로(DI 없음) vi.mock으로 그 모듈을 PGlite 테스트 DB로
 * 바꿔친다(tests/api/classify-route-dispatch.test.ts 관례). 실 모듈은 import 시점에 DATABASE_URL을 요구하므로
 * mock이 로드 자체를 대체하는 것이 실DB 무접촉의 보장이기도 하다.
 */
import { describe, it, expect, vi } from "vitest";
import { eq } from "drizzle-orm";
import { methodRevisions, methods, paperMethods, papers } from "@/db/schema";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { POST as revertPOST } from "@/app/api/concepts/[id]/revert/route";
import { POST as proposalPOST } from "@/app/api/concepts/proposals/[revisionId]/route";

const NIL = "00000000-0000-0000-0000-000000000000";
const post = (url: string, body: unknown) =>
  new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const revertUrl = "http://localhost/api/concepts/x/revert";
const revertCtx = (id: string) => ({ params: Promise.resolve({ id }) });

describe("POST /api/concepts/[id]/revert", () => {
  it("from 페이지 id로 되돌리기 200 · 두 번째 409 · **남의** 개념 id면 400 · 없는 행 404 · 형식 400", async () => {
    const db = await dbPromise;
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [to] = await db.insert(methods).values({ slug: "to-1", name: "To", aliases: ["from-1"] }).returning();
    const [from] = await db.insert(methods).values({
      slug: "from-1", name: "From", status: "merged", mergedIntoId: to.id,
    }).returning();
    const [other] = await db.insert(methods).values({ slug: "other-1", name: "Other" }).returning(); // 이 행의 주인이 아니다
    await db.insert(paperMethods).values({ paperId: p.id, methodId: to.id, source: "note", quotes: null });
    const [rev] = await db.insert(methodRevisions).values({
      methodId: from.id, action: "merge", status: "applied", actor: "llm",
      // R8 정본 형상 — `after.mergedIntoId`는 금지 키다. 라우트의 id 검증도 `after.to`를 읽는다(R20).
      before: { fromName: "From", fromSlug: "from-1", toName: "To" },
      after: { to: to.id, toName: "To" }, reason: "r",
      evidence: { paperIds: [p.id], sectionKeys: [], aliasesAdded: ["from-1"] },
    }).returning();

    expect((await revertPOST(post(revertUrl, { revisionId: "" }), revertCtx(from.id))).status).toBe(400);
    expect((await revertPOST(post(revertUrl, { revisionId: rev.id }), revertCtx(other.id))).status).toBe(400); // 주인 둘 중 어느 쪽도 아니다
    expect((await revertPOST(post(revertUrl, { revisionId: NIL }), revertCtx(from.id))).status).toBe(404);
    expect((await revertPOST(post(revertUrl, { revisionId: rev.id }), revertCtx(from.id))).status).toBe(200);
    expect((await revertPOST(post(revertUrl, { revisionId: rev.id }), revertCtx(from.id))).status).toBe(409);

    expect((await db.select().from(methods).where(eq(methods.id, from.id)))[0].status).toBe("active");
  });

  it("병합 to 페이지 id로 되돌리기 200 — 화면은 **보고 있는 개념**(흡수한 쪽) id로 부른다(R7·R20)", async () => {
    const db = await dbPromise;
    const [p] = await db.insert(papers).values({ title: "P2", status: "ready" }).returning();
    const [to] = await db.insert(methods).values({ slug: "to-2", name: "To2", aliases: ["from-2"] }).returning();
    const [from] = await db.insert(methods).values({
      slug: "from-2", name: "From2", status: "merged", mergedIntoId: to.id,
    }).returning();
    await db.insert(paperMethods).values({ paperId: p.id, methodId: to.id, source: "note", quotes: null });
    const [rev] = await db.insert(methodRevisions).values({
      methodId: from.id, action: "merge", status: "applied", actor: "llm",
      before: { fromName: "From2", fromSlug: "from-2", toName: "To2" },
      after: { to: to.id, toName: "To2" }, reason: "r",
      evidence: { paperIds: [p.id], sectionKeys: [], aliasesAdded: ["from-2"] },
    }).returning();

    // 이 행의 method_id는 from인데 경로 id는 to다 — methodId 하나만 비교하면 병합 되돌리기가 **항상 400**이었다.
    expect((await revertPOST(post(revertUrl, { revisionId: rev.id }), revertCtx(to.id))).status).toBe(200);

    expect((await db.select().from(methods).where(eq(methods.id, from.id)))[0].status).toBe("active");
    expect((await db.select().from(paperMethods).where(eq(paperMethods.methodId, from.id)))).toHaveLength(1);
  });
});

describe("POST /api/concepts/proposals/[revisionId]", () => {
  it("apply 200 · 재적용 409 · dismiss 200 · 본문 둘 다/둘 다 없음 400 · 없는 행 404", async () => {
    const db = await dbPromise;
    const [m] = await db.insert(methods).values({ slug: "prop-1", name: "Prop" }).returning();
    const [discard] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "discard", status: "proposed", actor: "llm", reason: "r",
    }).returning();
    const [split] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "split", status: "proposed", actor: "llm",
      after: { into: [{ name: "Prop A", paperIds: [] }] }, reason: "r",
    }).returning();

    const ctx = (revisionId: string) => ({ params: Promise.resolve({ revisionId }) });
    const url = "http://localhost/api/concepts/proposals/x";

    expect((await proposalPOST(post(url, { apply: true, dismiss: true }), ctx(discard.id))).status).toBe(400);
    expect((await proposalPOST(post(url, {}), ctx(discard.id))).status).toBe(400);
    expect((await proposalPOST(post(url, { apply: true }), ctx(NIL))).status).toBe(404);
    expect((await proposalPOST(post(url, { apply: true }), ctx(discard.id))).status).toBe(200);
    expect((await proposalPOST(post(url, { apply: true }), ctx(discard.id))).status).toBe(409);
    expect((await proposalPOST(post(url, { dismiss: true }), ctx(split.id))).status).toBe(200);

    expect((await db.select().from(methodRevisions).where(eq(methodRevisions.id, split.id)))[0].status).toBe("dismissed");
  });
});
```

실행: `npx vitest run --maxWorkers=4 tests/api/concept-curate-routes.test.ts`
기대: **빨강** — `Failed to resolve import "@/app/api/concepts/[id]/revert/route"`.

- [ ] **Step 11: 라우트 2개 구현 → 통과 → 커밋 C**

`src/app/api/concepts/[id]/revert/route.ts`:

```ts
/**
 * POST /api/concepts/[id]/revert { revisionId } — 큐레이터 원장 되돌리기(개념 층 스펙 §5 표 1행).
 * 얇은 어댑터 — 술어·복원·트랜잭션은 src/curate/revert.ts(라우트 전용이 아니라 T9 화면도 같은 모듈을 읽는다).
 * 라우트만이 답하는 것: **형식 400**과 **경로 id가 그 행의 주인이 아닐 때 400**(다른 개념 페이지에서 남의 원장
 * 행을 되돌리는 요청은 되돌리기가 아니라 오배선이다 — 404로 뭉개면 화면이 "행이 없다"로 오독한다).
 *
 * 주인은 **둘**이다(R7·R20): 병합된 `from`(행의 `method_id`)과 그것을 흡수한 `to`(행의 `after.to` — R8 정본 키).
 * 병합이 끝나면 from 개념 페이지는 to로 리다이렉트되어 사라지므로, 화면의 [되돌리기]는 언제나 **보고 있는 개념**
 * (= to) id로 부른다. methodId 하나만 비교하면 병합 되돌리기가 **항상 400**이 된다(그래서 `loadRevisionOwner`가
 * 둘을 함께 돌려준다). 행이 아예 없으면(null) 여기서 가르지 않고 본체에 맡겨 404로 착지시킨다.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { isUuid } from "@/app/api/authors/[id]/author-identity";
import { loadRevisionOwner, revertMethodRevision } from "@/curate/revert";

export const dynamic = "force-dynamic";

export const METHOD_MISMATCH = "이 개념의 원장 행이 아닙니다";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { revisionId?: unknown } | null;
  const revisionId = body?.revisionId;
  if (!isUuid(id) || !isUuid(revisionId)) {
    return NextResponse.json({ error: "id·revisionId는 uuid 형식이어야 합니다" }, { status: 400 });
  }
  const owner = await loadRevisionOwner(db, revisionId);
  if (owner != null && id !== owner.methodId && id !== owner.to) {
    return NextResponse.json({ error: METHOD_MISMATCH }, { status: 400 });
  }
  const result = await revertMethodRevision(db, revisionId);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}
```

`src/app/api/concepts/proposals/[revisionId]/route.ts`:

```ts
/**
 * POST /api/concepts/proposals/[revisionId] { apply: true } | { dismiss: true } — 분리·폐기 제안의 적용·무시
 * (개념 층 스펙 §5 표 2행 · §3.2 K3). 얇은 어댑터 — 본체는 src/curate/proposals.ts.
 * 둘을 한 라우트에 둔 이유: /status 제안 카드의 두 버튼은 같은 행을 대상으로 하는 한 쌍이고, 본문 한 키가
 * 어느 쪽인지 정한다. 둘 다 오거나 둘 다 없으면 400 — 기본값을 고르면 잘못 누른 쪽이 조용히 실행된다.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { applyProposal, dismissProposal } from "@/curate/proposals";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ revisionId: string }> }) {
  const { revisionId } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { apply?: unknown; dismiss?: unknown } | null;
  const apply = body?.apply === true;
  const dismiss = body?.dismiss === true;
  if (apply === dismiss) {
    return NextResponse.json({ error: "apply 또는 dismiss 중 하나만 true여야 합니다" }, { status: 400 });
  }
  const result = apply ? await applyProposal(db, revisionId) : await dismissProposal(db, revisionId);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}
```

실행: `npx vitest run --maxWorkers=4 tests/api/concept-curate-routes.test.ts` → 기대: **초록 3건**
(되돌리기 2 — from 입구·to 입구 · 제안 1).

```bash
npx tsc --noEmit
git add "src/app/api/concepts/[id]/revert/route.ts" "src/app/api/concepts/proposals/[revisionId]/route.ts" tests/api/concept-curate-routes.test.ts
git status --short --cached      # 기대: 위 3경로만
git commit -F <메시지 파일>
```
커밋 메시지 예: `feat(api): 개념 되돌리기·제안 적용/무시 라우트 2 — id 불일치 400·결과 status 전달`

- [ ] **Step 12: 관련 파일 전량 + 타입 검문**

```bash
npx vitest run --maxWorkers=4 tests/curate/revert.test.ts tests/curate/proposals.test.ts tests/api/concept-curate-routes.test.ts
npx tsc --noEmit
grep -rn "callProvider\|httpCheck\|fetch(" src/curate/revert.ts src/curate/proposals.ts src/app/api/concepts   # 기대: 0건
git status --short                                                                                             # 기대: 미커밋 0
```
기대: vitest **22건 초록**(revert 8 · proposals 11 · 라우트 3) · tsc 0 오류 · grep 0건.
`npx vitest run --maxWorkers=4` 전량은 T1~T5가 모두 들어간 뒤 코디네이터가 돌린다(이 태스크 단독으로는 T1 스키마가
없으면 어느 테스트도 서지 않는다 — 전제).

---

### Task 7: runCurate + 데몬 신호 `curate`·자체 주기 + /status 큐레이터 카드

**Files:**
- Create `src/curate/run.ts` — `runCurate(db, deps)` · `CurateRunSummary` · `CurateDeps`
- Create `src/app/api/notes/curate-now/route.ts` — `POST` → NOTIFY `curate` → 202
- Create `src/app/status/curate-proposals.tsx` — 클라 컴포넌트 `CurateProposals`(제안 행 + guard 문구(R15) + [적용]/[무시] + [지금 큐레이션])
- Create `tests/curate/run.test.ts`
- Create `tests/api/curate-now.test.ts`
- Create `tests/home/curate-proposals-render.test.tsx`
- Modify `src/notes/note-runner-loop.ts:10-18`(헤더 우선순위 도크) · `:20`(`LoopSignal`) · `:22-28`(`LoopState`) · `:30-34`(`LoopAction`) · `:36-44`(`planNextWork`) · `:46`(`SIGNAL_RANK`) · `:57-62`(`parseNotifyPayload`)
- Modify `src/notes/notify.ts:19-21` 뒤 — `notifyCurate(db, deps?)` 추가
- Modify `src/notes/drain-notes.ts:86-98`(`blockOnLimit`) — `tally` 타입을 `BlockableTally`로 확장(런타임 무변)
- Modify `src/ops/schedule.ts:9-21`(`JOB_INTERVAL_DAYS`에 `curate: 7`) · `:90-94` 뒤(`curateDue` 순수 판정 추가)
- Modify `scripts/note-run.ts` 임포트 블록(`:100-125`) · `:339`(`blockLimit`) · `:497` 뒤(`drainCurate` 신설) · `:528-546`(pump의 `planNextWork` 입력·분기)
- Modify `src/ops/job-runs.ts:146-152`(import) · `:172-186`(`summarizeRun` 앞부분)
- Modify `src/ops/status-data.ts:9-19`(import) · `:115-121`(`StatusData`) · `:219-241`(로더 말미·반환)
- Modify `src/app/status/page.tsx:1-17`(import) · `:29-39`(`JOB_LABEL`) · `:183` 뒤(대기열 섹션 다음에 새 섹션)
- Test(갱신 — 기존 트립와이어) `tests/notes/note-runner-loop.test.ts` · `tests/ops/schedule.test.ts` · `tests/ops/job-runs.test.ts` · `tests/ops/status-data.test.ts`
- Delete 없음

**Interfaces:**
- Consumes — T1: `methods.status`(`"active"`) · `methodEmbeddings` · `jobRuns.job` enum의 `"curate"` · T4: `refreshMethodEmbedding(db, methodId, { embed })` · `collectCandidates(db, since)` · `CurateCandidates` · `CandidateConcept`(`papers: {id, title}[]`, R3) · T5: `buildCuratePrompt(c)` · `parseCurateOutput(raw, knownIds, knownPaperIds)`(R3 — 셋째 인자는 split의 `paperIds`가 그 후보가 나열한 논문을 벗어나지 못하게 파서가 거르는 기준) · `applyCurateDecision(db, d)` · `CurateApplyReport` · T6: `listProposals(db)` · `ProposalRow`(`guard: "user_touched" | "cwc_pair" | null`, R15) · `POST /api/concepts/proposals/[revisionId]`
- Produces — `runCurate(db, deps)` · `CurateRunSummary` · `CurateDeps` · `LoopSignal "curate"` · `LoopState.curateDue` · `LoopAction { kind: "drain_curate" }` · `notifyCurate(db, deps?)` · `POST /api/notes/curate-now`(202) · `JOB_INTERVAL_DAYS.curate`(= `JobName`에 `"curate"`) · `curateDue(lastOk, now)` · `BlockableTally` · `StatusData.proposals` · `StatusData.lastCurate` · `CurateProposals`
- **코디네이터 판정 R5 반영**: 주간 스텝 `curate`는 **두지 않는다**. 대신 데몬이 스스로 주기를 잰다 — `tick ∧ inWindow ∧ curateDue` → `drain_curate`(배치보다 우선, 배치는 다음 틱). 따라서 `src/ops/weekly-steps.ts`·`weekly-handler.ts`·`run-weekly` 계열은 **이 태스크가 건드리지 않는다**(그쪽 테스트 갱신도 없다). `recordRun(db,"curate")`의 생산자는 데몬 `drainCurate` 하나뿐이다.
- **`/status` 신선도 표 확인 결과**: 신선도 카드는 `FRESHNESS_SOURCES = ["s2","cwc","github","conferences"]`만 그린다 — `curate`는 `notes`와 같이 **카드 밖**이고(`JOB_INTERVAL_DAYS`의 나머지 소비처는 `JobName`·`recordRun`·`lastOkBySource`·`lastOkOf`, 그리고 새 `curateDue`), 사람이 보는 자리는 실행 이력 표(`JOB_LABEL.curate = "개념 큐레이션"`)와 제안 카드의 "마지막 …" 줄이다. 그 구조를 그대로 살린다(카드 추가 없음).

---

- [ ] **Step 1: 데몬 루프 — 신호 `curate` + 주기 `curateDue`(순수 판정)**

  먼저 실패 테스트. `tests/notes/note-runner-loop.test.ts`를 네 곳 고친다.

  ① 기본 상태 헬퍼 `S`에 새 칸의 기본값(주기가 아직 안 됨)
  ```ts
  /** 기본 상태 = 깨어 있고·백로그 없고·신호 없고·창 밖·큐레이션 주기 전(= 아무것도 안 할 상태). */
  const S = (p: Partial<LoopState> = {}): LoopState =>
    ({ paused: false, backlog: 0, signal: null, inWindow: false, curateDue: false, ...p });
  ```

  ② `planNextWork` 표의 `// 4) 배치(enrich·verify)는 창 안 tick에서만.` 주석 **앞**에 세 줄, 그리고 그 주석 아래 기존 두 줄을 교체한다.

  추가(3b 묶음 — 버튼으로 온 신호):
  ```ts
    // 3b) curate 신호 = 사람이 누른 [지금 큐레이션](개념 층 §3.1). 호출 1회짜리 별도 큐라 노트
    //     백로그가 있어도 먼저 간다(버튼이 30초 뒤로 밀리면 먹통으로 읽힌다) — 단 paused는 못 넘는다.
    ["curate 신호: 창 밖이어도 큐레이션", S({ signal: "curate" }), "drain_curate"],
    ["curate 신호: 백로그가 있어도 큐레이션이 먼저", S({ signal: "curate", backlog: 4 }), "drain_curate"],
    ["paused: curate 신호도 대기(한도 벽 앞에서는 버튼도 못 넘는다 — D10)", S({ paused: true, signal: "curate" }), "wait"],
  ```

  교체(4 묶음 — 주기로 오는 큐레이션):
  ```ts
    // 4) 배치(enrich·verify)는 창 안 tick에서만. 큐레이션 주기가 됐으면 **그 틱은 큐레이션이 가져간다**
    //    (R5 — 주간 스텝 대신 데몬이 스스로 주기를 잰다). 배치는 다음 틱에 돈다: 한 틱에 둘을 이어
    //    돌리면 정책 예산(enrich·verify)과 큐레이션 호출이 한 회차에 겹쳐 job_runs 행이 두 개 열린다.
    ["tick ∧ 창 안 ∧ 주기 도래: 배치보다 큐레이션이 먼저", S({ signal: "tick", inWindow: true, curateDue: true }), "drain_curate"],
    ["tick ∧ 창 안 ∧ 주기 전: 배치", S({ signal: "tick", inWindow: true }), "drain_batch"],
    ["tick ∧ 창 밖 ∧ 주기 도래: 대기(큐레이션도 LLM 호출이라 배치 창을 지킨다 — 버튼만 창을 무시한다)",
      S({ signal: "tick", inWindow: false, curateDue: true }), "wait"],
    ["백로그>0: 주기가 도래해도 노트가 먼저(즉시 처리 D9)", S({ backlog: 1, signal: "tick", inWindow: true, curateDue: true }), "drain_notes"],
    ["tick ∧ 창 밖: 대기", S({ signal: "tick", inWindow: false }), "wait"],
  ```

  ③ `mergeSignal` describe의 `"run_now > resume > paper_ready > tick"` it을 아래로 교체하고 한 it을 더 넣는다:
  ```ts
    it("run_now > curate > resume > paper_ready > tick", () => {
      expect(mergeSignal("tick", "paper_ready")).toBe("paper_ready");
      expect(mergeSignal("paper_ready", "resume")).toBe("resume");
      expect(mergeSignal("resume", "curate")).toBe("curate");
      expect(mergeSignal("curate", "run_now")).toBe("run_now");
    });
    it("겹쳐 온 tick·paper_ready가 curate를 덮지 않는다(버튼이 배치 한 판으로 줄어들지 않게)", () => {
      expect(mergeSignal("curate", "tick")).toBe("curate");
      expect(mergeSignal("curate", "paper_ready")).toBe("curate");
      expect(mergeSignal("run_now", "curate")).toBe("run_now");
    });
  ```

  ④ `parseNotifyPayload` describe에 한 it 추가:
  ```ts
    it("curate는 그대로(채널 어휘 네 번째 — /status 버튼이 보내는 문자열)", () => {
      expect(parseNotifyPayload("curate")).toBe("curate");
      expect(parseNotifyPayload("CURATE")).toBeNull();
      expect(parseNotifyPayload("curate:")).toBeNull();
    });
  ```

  실행해 실패 확인:
  `npx vitest run --maxWorkers=4 tests/notes/note-runner-loop.test.ts`
  → `Object literal may only specify known properties, and 'curateDue' does not exist in type 'LoopState'` / `expected 'drain_batch' to be 'drain_curate'`.

  최소 구현 — `src/notes/note-runner-loop.ts`:

  ① `:20` 교체
  ```ts
  export type LoopSignal = "paper_ready" | "run_now" | "curate" | "resume" | "tick";
  ```

  ② `LoopState`(`:22-28`)의 `inWindow` 줄 뒤에 한 칸 추가
  ```ts
    /** 개념 큐레이션 주기가 됐나(마지막 ok curate가 없거나 JOB_INTERVAL_DAYS.curate일보다 오래됨).
     *  판정은 curateDue(ops/schedule.ts)가 하고 호출부는 그 답만 싣는다 — 주간 러너가 아니라 **데몬이**
     *  주기를 재는 이유는 R5다: NOTIFY만 하는 주간 스텝은 데몬이 꺼져 있던 회차에 통째로 유실된다. */
    curateDue: boolean;
  ```

  ③ `LoopAction`(`:30-34`)에 한 갈래 추가(`drain_all` 줄 앞)
  ```ts
    | { kind: "drain_curate" } // 개념 큐레이션 1회(후보 → 판정 1 → 적용)
  ```

  ④ `planNextWork` 교체
  ```ts
  export function planNextWork(s: LoopState): LoopAction {
    if (s.paused) return { kind: "wait" };
    if (s.signal === "run_now") return { kind: "drain_all" };
    if (s.signal === "curate") return { kind: "drain_curate" };
    if (s.signal === "paper_ready" || s.signal === "resume" || s.backlog > 0) return { kind: "drain_notes" };
    if (s.signal === "tick" && s.inWindow && s.curateDue) return { kind: "drain_curate" };
    if (s.signal === "tick" && s.inWindow) return { kind: "drain_batch" };
    return { kind: "wait" };
  }
  ```

  ⑤ `:46` 교체
  ```ts
  const SIGNAL_RANK: Record<LoopSignal, number> = { run_now: 4, curate: 3, resume: 2, paper_ready: 1, tick: 0 };
  ```

  ⑥ `parseNotifyPayload`의 `resume` 줄 다음에 한 줄
  ```ts
    if (payload === "curate") return "curate";
  ```

  ⑦ 파일 머리 도크(`:10-18`) — `2. run_now …` 항목 **뒤**에 한 항목을 끼우고, `4. tick ∧ 창` 항목 본문을 교체한다(번호는 다시 매기지 않는다 — 항목들이 서로를 번호로 참조하지 않는다).
  ```
   *   2b. curate   — /status [지금 큐레이션]. 호출 1회짜리 별도 큐라 노트 백로그보다 먼저 간다(사람이
   *                  누른 한 번이 30초 뒤로 밀리면 버튼이 먹통으로 읽힌다). paused는 못 넘는다 —
   *                  한도는 "지금은 아무도 못 답한다"이고 큐레이션도 LLM 호출을 쓴다(§8.3).
   *                  run_now보다 아래인 이유: run_now는 큐 전체(drain_all)라 더 넓은 요청이다.
   *   4. tick ∧ 창  — enrich·verify는 예산 배치라 정책 창 안에서만(§7.5). 그 틱에 **큐레이션 주기**가
   *                  도래했으면(curateDue) 그 틱은 큐레이션이 가져가고 배치는 다음 틱이 잇는다(R5).
   *                  주기를 데몬이 직접 재는 이유: 주간 러너가 NOTIFY만 보내면 데몬이 꺼져 있던 주의
   *                  큐레이션이 통째로 사라진다(신호에는 run_now 같은 플래그가 없다).
  ```

  통과 확인 → 커밋
  ```
  git add src/notes/note-runner-loop.ts tests/notes/note-runner-loop.test.ts
  git commit -F C:\Users\ruee1\AppData\Local\Temp\ah-commit-7-1.txt
  ```
  ```
  feat(notes): 데몬 신호 curate + 주기 curateDue — tick 창 안에서 배치보다 우선

  사람이 누른 [지금 큐레이션]은 백로그보다 먼저 가되 paused는 못 넘는다. 주기 큐레이션은
  배치 틱 한 판을 가져가고 배치는 다음 틱이 잇는다(주간 스텝 대신 데몬이 주기를 잰다 — R5).

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

---

- [ ] **Step 2: `runCurate` — 후보 0 조기 반환 · `since`는 job_runs에서**

  실패 테스트 `tests/curate/run.test.ts`(신규 디렉터리) 전문:

  ```ts
  /**
   * 큐레이터 한 회차의 **배선**(개념 층 §3.1·§5) — 어떤 인자로 누구를 부르고 무엇을 요약에 싣는가.
   *
   * 후보 선별(T4)·파싱·적용(T5)의 **의미**는 각자의 테스트가 지킨다. 여기서 그것까지 실경로로
   * 태우면 이 파일이 T4·T5의 둘째 스펙이 되어 한쪽이 바뀔 때마다 무관한 빨강이 난다. 그래서 세
   * 모듈만 목으로 바꾸고, 이 태스크가 실제로 소유하는 두 가지 — job_runs에서 읽는 `since`와
   * 임베딩 전수 갱신 — 는 PGlite 실경로로 둔다.
   */
  import { describe, it, expect, vi, beforeEach } from "vitest";
  import { createTestDb, type TestDb } from "../helpers/db";
  import { jobRuns, methods, methodEmbeddings } from "@/db/schema";
  import { collectCandidates, type CurateCandidates, type CandidateConcept } from "@/curate/candidates";
  import { buildCuratePrompt } from "@/curate/prompt";
  import { parseCurateOutput, type CurateDecision } from "@/curate/parse";
  import { applyCurateDecision } from "@/curate/apply";
  import { runCurate } from "@/curate/run";

  vi.mock("@/curate/candidates", async (orig) => ({
    ...(await orig<typeof import("@/curate/candidates")>()),
    collectCandidates: vi.fn(),
  }));
  vi.mock("@/curate/parse", async (orig) => ({
    ...(await orig<typeof import("@/curate/parse")>()),
    parseCurateOutput: vi.fn(),
  }));
  vi.mock("@/curate/apply", async (orig) => ({
    ...(await orig<typeof import("@/curate/apply")>()),
    applyCurateDecision: vi.fn(),
  }));

  const EMPTY: CurateCandidates = { fresh: [], single: [], pairs: [] };
  const NO_DECISION: CurateDecision = { merge: [], rename: [], split: [], discard: [] };
  const concept = (id: string, slug: string, papers: { id: string; title: string | null }[] = []): CandidateConcept =>
    ({ id, slug, name: slug, origin: "auto", paperCount: 1, definition: null, papers });
  const mid = (n: number) => `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;
  const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

  /** 기본 deps — 호출 여부 자체가 단언이라 둘 다 목으로 센다. */
  function deps(reply: string = "{}") {
    return { embed: vi.fn(async () => [1, 0, 0]), callLlm: vi.fn(async () => reply) };
  }

  beforeEach(() => {
    vi.mocked(collectCandidates).mockResolvedValue(EMPTY);
    vi.mocked(parseCurateOutput).mockReturnValue(NO_DECISION);
    vi.mocked(applyCurateDecision).mockResolvedValue({ merged: 0, renamed: 0, proposed: 0, skipped: [] });
  });

  describe("runCurate — 후보 0이면 호출하지 않는다(§3.1 일감이 호출 수를 정한다)", () => {
    it("후보 0: called=false·전 칸 0 · callLlm 미호출", async () => {
      const db = await createTestDb();
      const d = deps();
      expect(await runCurate(db, d)).toEqual({
        candidates: 0, called: false, merged: 0, renamed: 0, proposed: 0, skipped: 0,
      });
      expect(d.callLlm).not.toHaveBeenCalled();
    });
  });

  describe("runCurate — since는 job_runs의 마지막 ok curate", () => {
    it("이력이 없으면 null(첫 회차 = 전량)", async () => {
      const db = await createTestDb();
      await runCurate(db, deps());
      expect(vi.mocked(collectCandidates).mock.calls[0][1]).toBeNull();
    });

    it("실패 회차·다른 잡은 세지 않는다 — ok인 curate 행의 startedAt만", async () => {
      const db = await createTestDb();
      await db.insert(jobRuns).values([
        { job: "curate", ok: true, startedAt: at(10), finishedAt: at(10) },
        { job: "curate", ok: false, startedAt: at(12), finishedAt: at(12) }, // 실패 회차는 창을 안 닫는다
        { job: "notes", ok: true, startedAt: at(14), finishedAt: at(14) },   // 다른 잡
      ]);
      await runCurate(db, deps());
      expect(vi.mocked(collectCandidates).mock.calls[0][1]).toEqual(at(10));
    });
  });
  ```

  실행해 실패 확인:
  `npx vitest run --maxWorkers=4 tests/curate/run.test.ts`
  → `Failed to resolve import "@/curate/run"`.

  최소 구현 `src/curate/run.ts`(이 스텝에서는 ①임베딩 루프 없이):

  ```ts
  /**
   * 큐레이터 한 회차(개념 층 설계 §3.1·§3.2) — 임베딩 최신화 → 규칙 후보 → LLM 판정 1회 → 적용.
   *
   * 왜 별도 모듈인가: 부르는 입구가 둘(데몬의 주기 틱 · 사람의 [지금 큐레이션])인데 데몬 파일
   * (scripts/note-run.ts)은 import하면 프로세스가 도는 파일이라 테스트가 못 닿는다 — run-enrich·
   * run-verify와 같은 자리다. LLM과 임베딩은 **주입**받는다: 이 파일은 CLI도 Ollama도 모른다
   * (실 호출은 러너만이라는 규율 — 웹·주간 러너가 이 함수를 부르게 되는 일이 없게 하는 방벽이기도 하다).
   */
  import { eq } from "drizzle-orm";
  import type { Db } from "@/db/client";
  import { methods } from "@/db/schema";
  import { lastOkOf } from "@/ops/job-runs";
  import { refreshMethodEmbedding } from "./embed";
  import { collectCandidates, type CurateCandidates } from "./candidates";
  import { buildCuratePrompt } from "./prompt";
  import { parseCurateOutput } from "./parse";
  import { applyCurateDecision } from "./apply";

  /** 그대로 job_runs.summary가 된다(호출부 recordRun) — 소비자는 /status 이력의 summarizeRun. */
  export type CurateRunSummary = {
    /** 이 회차가 LLM에 보낸 후보 수(개념 + 쌍). 0이면 called=false. */
    candidates: number;
    called: boolean;
    merged: number;
    renamed: number;
    proposed: number;
    /** 안전장치에 걸려 자동 적용을 건너뛴 건수. 사유 목록은 싣지 않는다 — 사람이 읽는 자리는 /status 제안 카드다. */
    skipped: number;
  };

  export type CurateDeps = {
    /** mxbai 임베딩(Ollama). 러너가 @/embeddings/model의 embed를 그대로 넘긴다. */
    embed: (t: string) => Promise<number[]>;
    /** 정책 공급자 1회 호출(claude -p | codex). 러너가 모델·effort·폴백을 이미 닫아 넘긴다. */
    callLlm: (prompt: string) => Promise<string>;
  };

  /** 후보 묶음 전체의 id 집합 — 파서가 미지 id를 드롭하는 기준(§3.2). */
  function knownIdsOf(c: CurateCandidates): Set<string> {
    const ids = new Set<string>();
    for (const m of c.fresh) ids.add(m.id);
    for (const m of c.single) ids.add(m.id);
    for (const p of c.pairs) { ids.add(p.a.id); ids.add(p.b.id); }
    return ids;
  }

  /** 후보 묶음 전체가 나열한 논문 id 집합(R3) — split 제안의 `paperIds`가 그 후보의 `papers`
   *  목록(collectCandidates가 이미 ≤`CURATE_PAPERS_PER_CANDIDATE`로 자른 것) 밖으로 못 나가게
   *  파서가 거르는 기준. knownIdsOf와 자리를 나누는 이유: 하나는 개념 id, 하나는 논문 id로
   *  어휘가 달라 한 Set에 섞으면 파서가 무엇을 걸렀는지(개념인지 논문인지) 구분이 안 된다. */
  function knownPaperIdsOf(c: CurateCandidates): Set<string> {
    const ids = new Set<string>();
    for (const m of c.fresh) for (const p of m.papers) ids.add(p.id);
    for (const m of c.single) for (const p of m.papers) ids.add(p.id);
    for (const { a, b } of c.pairs) {
      for (const p of a.papers) ids.add(p.id);
      for (const p of b.papers) ids.add(p.id);
    }
    return ids;
  }

  export async function runCurate(db: Db, deps: CurateDeps): Promise<CurateRunSummary> {
    // ② 지난 회차 이후 — job_runs의 마지막 **ok** curate 시각. 실패 회차가 창을 닫으면 그 회차가
    //    못 본 개념이 영영 후보에서 빠진다(lastOkOf가 ok=true만 보는 이유와 같은 규율).
    const since = await lastOkOf(db, "curate");

    // ③ 규칙 후보(LLM 전). 상한(CURATE_BATCH_MAX)은 collectCandidates가 이미 적용해 돌려준다.
    const candidates = await collectCandidates(db, since);
    const n = candidates.fresh.length + candidates.single.length + candidates.pairs.length;

    // ④ 후보 0이면 호출하지 않는다(§3.1 — 시계가 아니라 일감이 호출 수를 정한다).
    if (n === 0) return { candidates: 0, called: false, merged: 0, renamed: 0, proposed: 0, skipped: 0 };

    // ⑤ 판정 1회 → 파싱(미지 id·자기 병합·순환 드롭) → 적용(merge·rename 자동, split·discard는 제안).
    const raw = await deps.callLlm(buildCuratePrompt(candidates));
    const decision = parseCurateOutput(raw, knownIdsOf(candidates), knownPaperIdsOf(candidates));
    const report = await applyCurateDecision(db, decision);

    // ⑥ 요약. skipped는 **건수**만 — 사유 목록은 이력 jsonb에 담기엔 길고, 사람이 읽는 자리는 따로 있다.
    return {
      candidates: n, called: true,
      merged: report.merged, renamed: report.renamed, proposed: report.proposed,
      skipped: report.skipped.length,
    };
  }
  ```

  (`eq`·`methods`·`refreshMethodEmbedding` import는 Step 4에서 쓰이므로 이 스텝에서는 **아직 넣지 않는다** — 미사용 import는 lint 빨강이다.)

  통과 확인(`npx vitest run --maxWorkers=4 tests/curate/run.test.ts`) → 커밋
  ```
  git add src/curate/run.ts tests/curate/run.test.ts
  git commit -F C:\Users\ruee1\AppData\Local\Temp\ah-commit-7-2.txt
  ```
  ```
  feat(curate): runCurate 뼈대 — since는 job_runs 마지막 ok curate·후보 0이면 호출 없음

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

---

- [ ] **Step 3: `runCurate` — 판정 1회 → 파싱 → 적용 → 요약**

  `tests/curate/run.test.ts` 끝에 describe 추가:

  ```ts
  describe("runCurate — 판정 1회 → 파싱 → 적용 → 요약", () => {
    const fixture: CurateCandidates = {
      fresh: [concept(mid(1), "kv-cache", [{ id: mid(0x11), title: "P11" }])],
      single: [concept(mid(2), "rope-scaling", [{ id: mid(0x12), title: "P12" }, { id: mid(0x13), title: "P13" }])],
      pairs: [{
        a: concept(mid(3), "moe", [{ id: mid(0x14), title: "P14" }]),
        // mid(0x14)를 a·b가 같이 나열한다 — 두 후보가 같은 논문을 공유해도 knownPaperIds는 한 번만 센다(Set).
        b: concept(mid(4), "mixture-of-experts", [{ id: mid(0x14), title: "P14" }, { id: mid(0x15), title: "P15" }]),
        sim: 0.91,
      }],
    };

    it("프롬프트는 buildCuratePrompt 그대로 1회 · 파서엔 후보 전량의 개념 id·논문 id 집합(R3)", async () => {
      const db = await createTestDb();
      vi.mocked(collectCandidates).mockResolvedValue(fixture);
      const d = deps("RAW-OUTPUT");
      await runCurate(db, d);
      expect(d.callLlm).toHaveBeenCalledOnce();
      expect(d.callLlm).toHaveBeenCalledWith(buildCuratePrompt(fixture));
      expect(parseCurateOutput).toHaveBeenCalledWith(
        "RAW-OUTPUT",
        new Set([mid(1), mid(2), mid(3), mid(4)]),
        new Set([mid(0x11), mid(0x12), mid(0x13), mid(0x14), mid(0x15)]),
      );
    });

    it("요약은 후보 수(개념+쌍)와 적용 리포트를 그대로 싣는다 — skipped는 건수", async () => {
      const db = await createTestDb();
      vi.mocked(collectCandidates).mockResolvedValue(fixture);
      vi.mocked(applyCurateDecision).mockResolvedValue({
        merged: 1, renamed: 2, proposed: 1,
        skipped: [{ id: mid(2), why: "user_touched" }, { id: mid(3), why: "cwc_pair" }],
      });
      expect(await runCurate(db, deps())).toEqual({
        candidates: 3, called: true, merged: 1, renamed: 2, proposed: 1, skipped: 2,
      });
    });

    it("파싱이 빈손이어도 적용은 부른다 — '아무 것도 안 했다'도 회차의 사실이다", async () => {
      const db = await createTestDb();
      vi.mocked(collectCandidates).mockResolvedValue(fixture);
      const summary = await runCurate(db, deps());
      expect(applyCurateDecision).toHaveBeenCalledOnce();
      expect(summary).toEqual({ candidates: 3, called: true, merged: 0, renamed: 0, proposed: 0, skipped: 0 });
    });
  });
  ```

  실행해 실패 확인: `npx vitest run --maxWorkers=4 tests/curate/run.test.ts`
  → Step 2의 구현이 이미 ⑤⑥을 담고 있으므로 **초록이어야 정상**이다. 빨갛다면 Step 2 구현이 계약과 어긋난 것이니 그 자리를 고친다(여기서 구현을 더하지 않는다). 이 스텝의 산출은 트립와이어다 — `callLlm` 1회·`knownIds` 전량·`knownPaperIds` 전량(R3)·`skipped` 건수 환산 중 하나를 빼면 여기가 빨개진다.

  커밋
  ```
  git add tests/curate/run.test.ts
  git commit -F C:\Users\ruee1\AppData\Local\Temp\ah-commit-7-3.txt
  ```
  ```
  test(curate): runCurate 배선 핀 — 호출 1회·knownIds·knownPaperIds 전량(R3)·요약 합산

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

---

- [ ] **Step 4: `runCurate` ① — 활성 개념 임베딩 전수 최신화**

  `tests/curate/run.test.ts` 끝에 describe 추가:

  ```ts
  describe("runCurate ① — 활성 개념 임베딩 전수 최신화(§3.1 이웃 쌍의 재료)", () => {
    async function seed(db: TestDb) {
      await db.insert(methods).values([
        { id: mid(1), name: "KV Cache", slug: "kv-cache" },                       // status 기본 active
        { id: mid(2), name: "RoPE", slug: "rope" },
        { id: mid(3), name: "옛 이름", slug: "old-moe", status: "merged" as const }, // 흡수된 개념
      ]);
    }

    it("active만 임베딩한다 — merged 개념은 부르지 않는다", async () => {
      const db = await createTestDb();
      await seed(db);
      const d = deps();
      await runCurate(db, d);
      expect(d.embed).toHaveBeenCalledTimes(2);
      expect(await db.select().from(methodEmbeddings)).toHaveLength(2);
    });

    it("두 번째 회차는 다시 부르지 않는다 — 해시가 같으면 unchanged(비용은 바뀐 것만)", async () => {
      const db = await createTestDb();
      await seed(db);
      await runCurate(db, deps());
      const d2 = deps();
      await runCurate(db, d2);
      expect(d2.embed).not.toHaveBeenCalled();
    });
  });
  ```

  실행해 실패 확인: `npx vitest run --maxWorkers=4 tests/curate/run.test.ts`
  → `expected "spy" to be called 2 times, but got 0 times`.

  최소 구현 — `src/curate/run.ts`의 import 3줄을 되살리고(`eq` · `methods` · `refreshMethodEmbedding`), `runCurate` 본문 맨 앞(② 주석 **앞**)에 넣는다:

  ```ts
    // ① 임베딩 최신화 — 이웃 쌍 후보(§3.1 c)의 재료다. 전수를 훑되 실제 호출은 "없거나 해시가 다른"
    //    것만 나간다(판정은 refreshMethodEmbedding 안에 있다 — 여기서 해시를 다시 비교하면 규칙이
    //    두 벌이 된다). 순차인 이유: 뒤의 호출 1회와 달리 이쪽은 로컬 Ollama라 동시성을 올리면
    //    그 프로세스가 회차 내내 점유된다(러너는 같은 모델로 논문 임베딩도 돌린다).
    //
    //    왜 개념 생성·절 갱신 시점 훅이 아니라 여기 전수 스캔인가(스펙 §3.1과의 의도적 차이, R13
    //    확정): 훅을 여러 웹 경로(인입·절 저장)에 박으면 그 경로들이 Ollama를 직접 불러야 하는데,
    //    실 호출은 러너만이라는 규율(파일 머리 도크)이 깨진다. 대신 훑는 비용은 "전수 select 1회
    //    + 활성 개념 수(현재 147+)번의 해시 비교"뿐이다 — 해시가 같으면 embed는 안 나가므로, 회차마다
    //    실제 Ollama 호출은 그 주기 동안 이름·설명·정의가 **바뀐** 개념 수로 수렴한다(7일 주기라
    //    한 틱의 변경분은 전체의 일부다).
    const actives = await db.select({ id: methods.id }).from(methods).where(eq(methods.status, "active"));
    for (const m of actives) await refreshMethodEmbedding(db, m.id, { embed: deps.embed });
  ```

  통과 확인 → 커밋
  ```
  git add src/curate/run.ts tests/curate/run.test.ts
  git commit -F C:\Users\ruee1\AppData\Local\Temp\ah-commit-7-4.txt
  ```
  ```
  feat(curate): runCurate ① 활성 개념 임베딩 전수 최신화 — 해시 같은 것은 안 부른다

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

---

- [ ] **Step 5: `blockOnLimit`이 큐레이션 집계도 싣게(타입만 확장)**

  테스트 없음 — **런타임 무변**(같은 객체를 그대로 BlockedSignal에 싣는다)이고 넓히는 것은 인자 타입뿐이라 검증은 `npx tsc --noEmit`이다. 대신 도크가 "네 입구"로 바뀌어 다음 사람이 경로를 다시 세지 않게 한다.

  `src/notes/drain-notes.ts`:

  ① import에 한 줄(기존 `import type { NoteRunSummary … }` 근처)
  ```ts
  import type { CurateRunSummary } from "@/curate/run";
  ```
  (타입 전용 import라 런타임에 지워진다 — `@/curate/run`이 `@/ops/job-runs`를 값으로 수입하지만 순환이 생기지 않는 이유다.)

  ② `blockOnLimit` 바로 위에 타입 한 줄
  ```ts
  /** blocked 회차가 싣는 집계 — 한도를 만난 큐가 **그때까지 쌓은 숫자들**이다. 큐마다 shape가 다르고
   *  (논문·배치 = NoteRunSummary · 큐레이션 = CurateRunSummary) 어느 쪽이든 job_runs.summary jsonb에
   *  그대로 실린다. 합치지 않는 이유는 요약 도크(job-runs.ts)와 같다 — 단위가 다른 숫자는 갈라 둔다. */
  export type BlockableTally = NoteRunSummary | CurateRunSummary;
  ```

  ③ 시그니처 교체(`:86-88`)
  ```ts
  export async function blockOnLimit(
    db: Db, limit: LimitError, tally: BlockableTally, log: (msg: string) => void,
  ): Promise<BlockedSignal> {
  ```

  ④ `:94-97`의 `new BlockedSignal(...)` 교체 — `satisfies`는 **blocked 두 칸에만** 남긴다(tally 쪽은 이제 인자 타입이 묶는다)
  ```ts
    const blocked: BlockedRunSummary = { blockedReason: reason, resetAt: limit.resetAt?.toISOString() ?? null };
    return new BlockedSignal({ ...tally, ...blocked }, `한도로 일시정지 — ${reason}`);
  ```

  ⑤ 도크(`:83-84`)의 "세 입구(데몬 drainNotes·데몬 drainBatch·--once)"를 교체
  ```
   * 네 입구(데몬 drainNotes·drainBatch·drainCurate·--once)가 전부 이 한 함수를 부른다 — 경로가 넷이라고
   * 사람이 읽는 말이 갈리면 안 된다.
  ```

  검증: `npx tsc --noEmit` + `npx vitest run --maxWorkers=4 tests/notes/drain-notes.test.ts`(기존 초록 유지 = 런타임 무변의 증명) → 커밋
  ```
  git add src/notes/drain-notes.ts
  git commit -F C:\Users\ruee1\AppData\Local\Temp\ah-commit-7-5.txt
  ```
  ```
  refactor(notes): blockOnLimit이 큐레이션 집계도 싣는다 — BlockableTally(런타임 무변)

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

---

- [ ] **Step 6: `notifyCurate` + `POST /api/notes/curate-now`(202)**

  실패 테스트 `tests/api/curate-now.test.ts`:

  ```ts
  /**
   * POST /api/notes/curate-now — /status [지금 큐레이션](개념 층 §3.1·§5).
   *
   * 웹이 하는 일은 NOTIFY 한 줄뿐이다(§7.8 — 웹 서버는 LLM을 부르지 않는다). 그래서 200(끝났다)이
   * 아니라 **202(받았다)**이고, 그 사실을 이 테스트가 고정한다. 페이로드 문자열은 데몬의
   * parseNotifyPayload와 맞아야만 뜻이 통하므로 그것도 함께 못박는다(한쪽만 바뀌면 조용히 무시된다).
   * 라우트는 @/db/client 싱글턴을 쓰므로 classify-route-dispatch와 같은 기법으로 PGlite를 끼운다.
   */
  import { describe, it, expect, vi } from "vitest";
  import { parseNotifyPayload } from "@/notes/note-runner-loop";

  const { dbPromise } = vi.hoisted(() => ({
    dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
  }));
  vi.mock("@/db/client", async () => ({ db: await dbPromise }));

  import { POST } from "@/app/api/notes/curate-now/route";
  import { notifyCurate } from "@/notes/notify";

  describe("notifyCurate", () => {
    it("채널 페이로드는 'curate' — 데몬의 parseNotifyPayload가 읽는 그 문자열이다", async () => {
      const db = await dbPromise;
      const notify = vi.fn(async () => {});
      expect(await notifyCurate(db, { notify })).toEqual({ notified: true });
      expect(notify).toHaveBeenCalledWith(db, "curate");
      expect(parseNotifyPayload(notify.mock.calls[0][1])).toBe("curate");
    });
  });

  describe("POST /api/notes/curate-now", () => {
    it("202 — 러너가 할 일을 받았다는 뜻이지 끝났다는 뜻이 아니다", async () => {
      const res = await POST();
      expect(res.status).toBe(202);
      expect(await res.json()).toEqual({ ok: true, queued: true });
    });
  });
  ```

  실행해 실패 확인: `npx vitest run --maxWorkers=4 tests/api/curate-now.test.ts`
  → `Failed to resolve import "@/app/api/notes/curate-now/route"`.

  구현 ① — `src/notes/notify.ts` 말미에 추가:

  ```ts
  /**
   * 큐레이션 신호(개념 층 §3.1) — /status [지금 큐레이션] 버튼의 입구. 페이로드 리터럴이 여기저기
   * 흩어지지 않게 한 자리에 둔다(듣는 쪽은 note-runner-loop.ts의 parseNotifyPayload).
   *
   * run_now와 달리 **플래그가 없다**(§7.8의 비대칭): 데몬이 꺼져 있던 동안의 버튼 요청은 사라진다.
   * 대가를 감수하는 근거는 R5 — 큐레이션 주기는 데몬이 스스로 재므로(curateDue) 유실의 대가가
   * "다음 주기까지 기다림"이고, 그 대신 컬럼을 하나 안 만든다. 버튼 문구가 이 사실을 그대로 말한다
   * (curate-proposals.tsx). notify 주입은 applyPolicyPatch 관례 — 실 NOTIFY는 테스트에 수신자가 없다.
   */
  export async function notifyCurate(
    db: Db,
    deps: { notify?: (db: Db, payload: string) => Promise<void> } = {},
  ): Promise<{ notified: true }> {
    await (deps.notify ?? notifyNoteRunner)(db, "curate");
    return { notified: true };
  }
  ```

  구현 ② — `src/app/api/notes/curate-now/route.ts`(신규):

  ```ts
  /**
   * POST /api/notes/curate-now — /status [지금 큐레이션](개념 층 §3.1·§5 표).
   *
   * 웹 서버가 하는 일은 NOTIFY 한 줄이다(§7.8 — 웹은 LLM을 부르지 않는다): 후보 수집·판정 1회·적용·
   * job_runs 'curate' 행은 전부 상주 러너의 drain_curate가 한다. 그래서 응답이 200(끝났다)이 아니라
   * **202(받았다)**다 — 화면이 "완료"라고 쓰면 거짓말이 된다.
   *
   * 신호 실패는 삼키지 않는다: run_now와 달리 남는 플래그가 없어(notify.ts notifyCurate 도크) 삼키면
   * 버튼이 아무 일도 안 하고 성공처럼 보인다.
   */
  import { NextResponse } from "next/server";
  import { db } from "@/db/client";
  import { notifyCurate } from "@/notes/notify";

  export const dynamic = "force-dynamic";

  export async function POST() {
    try {
      await notifyCurate(db);
    } catch (e) {
      return NextResponse.json(
        { error: `러너에 신호를 못 보냈습니다: ${String(e instanceof Error ? e.message : e).slice(0, 200)}` },
        { status: 500 },
      );
    }
    return NextResponse.json({ ok: true, queued: true }, { status: 202 });
  }
  ```

  통과 확인 → 커밋
  ```
  git add src/notes/notify.ts src/app/api/notes/curate-now/route.ts tests/api/curate-now.test.ts
  git commit -F C:\Users\ruee1\AppData\Local\Temp\ah-commit-7-6.txt
  ```
  ```
  feat(api): POST /api/notes/curate-now — NOTIFY 'curate' 한 줄과 202

  웹은 LLM을 부르지 않는다(§7.8). 후보·판정·적용·이력은 러너의 drain_curate가 한다.

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

---

- [ ] **Step 7: 주기 판정 `curateDue` + `JOB_INTERVAL_DAYS.curate`**

  실패 테스트 — `tests/ops/schedule.test.ts`의 `JOB_INTERVAL_DAYS` describe에 한 줄, 그리고 `runnerShouldSkip` describe **앞**에 새 describe:

  ```ts
      expect(JOB_INTERVAL_DAYS.curate).toBe(7); // 개념 큐레이션(개념 층 §3.1) — 데몬이 이 간격으로 스스로 연다
  ```
  ```ts
  describe("curateDue — 데몬이 스스로 재는 큐레이션 주기(개념 층 §3.1 · R5)", () => {
    it("한 번도 안 돌았으면 도래(첫 회차는 기동 직후 배치 틱이 연다)", () => {
      expect(curateDue(null, NOW)).toBe(true);
    });
    it("간격(7일) 안이면 아직 — 배치 틱은 enrich·verify가 가져간다", () => {
      expect(curateDue(ago(1), NOW)).toBe(false);
      expect(curateDue(ago(6.9), NOW)).toBe(false);
    });
    it("간격이 지나면 도래 — 경계(정확히 7일)도 포함한다", () => {
      expect(curateDue(ago(7), NOW)).toBe(true);
      expect(curateDue(ago(30), NOW)).toBe(true);
    });
  });
  ```
  같은 파일 import에 `curateDue`를 보탠다.

  실행해 실패 확인: `npx vitest run --maxWorkers=4 tests/ops/schedule.test.ts`
  → `"curateDue" is not exported by "src/ops/schedule.ts"`.

  구현 — `src/ops/schedule.ts`:

  ① `JOB_INTERVAL_DAYS`의 `notes: 1,` 줄 **앞**에 한 줄
  ```ts
    curate: 7, // 개념 큐레이션(개념 층 §3.1) — 데몬이 배치 틱에서 스스로 잰다(주간 스텝 없음 · R5). 신선도 카드 밖.
  ```
  (이 줄이 `JobName`에 `"curate"`를 더한다 — `recordRun(db, "curate", …)`이 컴파일되는 근거다. 신선도 카드는 `FRESHNESS_SOURCES` 넷만 그리므로 화면은 안 바뀐다 — `notes`와 같은 자리이고, 사람이 보는 곳은 실행 이력 표와 제안 카드다.)

  ② `runnerShouldSkip` **뒤**에 순수 함수 추가
  ```ts
  /**
   * 개념 큐레이션 주기가 됐나(개념 층 §3.1 · R5) — 데몬의 배치 틱이 이 답을 planNextWork에 싣는다.
   *
   * 주간 러너가 아니라 데몬이 주기를 재는 이유: NOTIFY만 보내는 주간 스텝은 데몬이 꺼져 있던 주에
   * 통째로 유실되고(신호엔 run_now 같은 플래그가 없다), 그렇다고 주간 쪽에서 job_runs 'curate' ok 행을
   * 남기면 **일하기도 전에** runCurate의 since가 앞당겨져 그 사이 생긴 개념이 영영 후보에서 빠진다.
   * 그래서 'curate' 행의 주인은 실제로 돈 데몬 하나이고, 주기는 그 행에서 직접 읽는다.
   * 경계(정확히 간격일)를 도래로 치는 것은 freshnessOf(`days <= intervalDays` = fresh)와 반대인데,
   * 의도한 것이다 — 저쪽은 "아직 신선한가"(관대하게)이고 이쪽은 "이제 돌릴까"(제때)다.
   */
  export function curateDue(lastOk: Date | null, now: number): boolean {
    if (lastOk == null) return true;
    return now - lastOk.getTime() >= JOB_INTERVAL_DAYS.curate * DAY;
  }
  ```

  통과 확인(`npx vitest run --maxWorkers=4 tests/ops/schedule.test.ts`) → 커밋
  ```
  git add src/ops/schedule.ts tests/ops/schedule.test.ts
  git commit -F C:\Users\ruee1\AppData\Local\Temp\ah-commit-7-7.txt
  ```
  ```
  feat(ops): curateDue — 데몬이 job_runs로 직접 재는 큐레이션 주기(7일)

  주간 스텝을 두지 않는 이유는 둘이다: NOTIFY만 하는 스텝은 데몬이 꺼져 있으면 유실되고,
  ok 행을 남기면 일하기 전에 runCurate의 since가 앞당겨진다.

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

---

- [ ] **Step 8: `summarizeRun`에 큐레이션 칸**

  실패 테스트 — `tests/ops/job-runs.test.ts`의 `summarizeRun` describe 끝(`"0인 칸은 싣지 않는다"` it 앞)에 추가:

  ```ts
    // 큐레이션 회차(개념 층 §3.1) — 생산자는 데몬 drainCurate의 runCurate 반환(CurateRunSummary).
    // 키 확장은 의식적 계약 변경이라 이 트립와이어를 같은 커밋에서 세운다(V 큐와 같은 규율).
    it("curate 회차는 후보·병합·개명·제안·보류가 남는다(CurateRunSummary)", () => {
      expect(summarizeRun({ candidates: 7, called: true, merged: 2, renamed: 1, proposed: 1, skipped: 3 } satisfies CurateRunSummary))
        .toBe("큐레이션 후보 7 · 병합 2 · 개명 1 · 제안 1 · 보류 3");
      // 후보가 없어 호출조차 안 한 회차도 '완료'로 뭉개지지 않는다 — 안 부른 것과 부르고 빈손인 것은 다르다.
      expect(summarizeRun({ candidates: 0, called: false, merged: 0, renamed: 0, proposed: 0, skipped: 0 } satisfies CurateRunSummary))
        .toBe("큐레이션 후보 0 · 호출 없음");
    });

    it("curate 칸은 다른 잡의 같은 이름 키를 건드리지 않는다(candidates·skipped 충돌 회피)", () => {
      // judge는 candidates를, s2 수확 리포트는 skipped를 이미 생산한다 — 그 두 잡의 요약 줄이
      // 한 글자도 바뀌면 안 된다. 그래서 curate 칸의 입구는 curate 회차만 갖는 `called`(boolean)다.
      expect(summarizeRun({ candidates: 9, judged: 5, applied: 4, promoted: 2, parseFailed: 0 })).toBe("승격 2 · 판정 5");
      expect(summarizeRun({ done: 0, skipped: 3, remaining: 2 })).toBe("완료");
    });
  ```
  같은 파일 import에 한 줄:
  ```ts
  import type { CurateRunSummary } from "@/curate/run";
  ```

  실행해 실패 확인: `npx vitest run --maxWorkers=4 tests/ops/job-runs.test.ts`
  → `expected '완료' to be '큐레이션 후보 7 · 병합 2 …'`.

  구현 — `src/ops/job-runs.ts`:

  ① import에 한 줄(타입 전용 — 런타임 순환 없음)
  ```ts
  import type { CurateRunSummary } from "@/curate/run";
  ```

  ② `summarizeRun` 본문의 `blockedReason` 블록 **뒤**, `const pick = …`(`:186`) **앞**에 삽입
  ```ts
    // 큐레이션 회차(개념 층 §3.1). 칸이 전부 숫자인데도 pick 밖에 두는 이유는 **키 충돌**이다:
    // `candidates`는 judge(JudgeBatchResult)가, `skipped`는 s2 수확 리포트가 이미 생산 중이라
    // pick으로 올리면 그 두 잡의 요약 줄이 조용히 바뀐다. 대신 curate 회차만 갖는 `called`(boolean)를
    // 입구로 삼아 이 묶음 안에서만 읽는다 — 다른 잡은 이 키가 없어 한 글자도 안 바뀐다.
    // Partial 캐스트로 참조를 타입에 묶는 규율은 error·unrecognizedStyle과 같다(키가 개명되면 여기 tsc 빨강).
    const curate = summary as Partial<CurateRunSummary>;
    if (typeof curate.called === "boolean") {
      parts.push(`큐레이션 후보 ${curate.candidates ?? 0}`);
      // 후보 0이라 호출조차 안 한 회차와 부르고 빈손인 회차는 다르다 — 이력이 그 둘을 구분해야
      // "큐레이터가 일을 안 한다"는 의심에 답할 수 있다(§3.1 호출은 백로그가 있을 때만).
      if (!curate.called) parts.push("호출 없음");
      if ((curate.merged ?? 0) > 0) parts.push(`병합 ${curate.merged}`);
      if ((curate.renamed ?? 0) > 0) parts.push(`개명 ${curate.renamed}`);
      if ((curate.proposed ?? 0) > 0) parts.push(`제안 ${curate.proposed}`);
      if ((curate.skipped ?? 0) > 0) parts.push(`보류 ${curate.skipped}`); // 안전장치에 걸려 제안으로 내린 건수
    }
  ```

  통과 확인 → 커밋
  ```
  git add src/ops/job-runs.ts tests/ops/job-runs.test.ts
  git commit -F C:\Users\ruee1\AppData\Local\Temp\ah-commit-7-8.txt
  ```
  ```
  feat(ops): summarizeRun 큐레이션 칸 — 후보·병합·개명·제안·보류(호출 0도 뭉개지 않는다)

  candidates·skipped는 judge·s2가 이미 쓰는 키라 pick 밖에 두고 called(boolean)를 입구로 삼는다.

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

---

- [ ] **Step 9: `/status` 데이터 — 제안 목록 + 마지막 큐레이션**

  실패 테스트 — `tests/ops/status-data.test.ts`의 `loadStatusData 대기열 카운트` describe 끝에 추가:

  ```ts
    it("큐레이터 제안(listProposals)과 마지막 성공 큐레이션 회차를 함께 싣는다", async () => {
      const db = await createTestDb();
      const [m] = await db.insert(methods).values({ name: "KV Cache", slug: "kv-cache" }).returning();
      await db.insert(methodRevisions).values([
        { methodId: m.id, action: "discard", status: "proposed", actor: "llm", reason: "논문 0편·근거 없음", after: {} },
        { methodId: m.id, action: "rename", status: "applied", actor: "llm", reason: "자동 개명", after: {} }, // 제안 아님
      ]);
      await db.insert(jobRuns).values([
        { job: "curate", ok: true, startedAt: new Date("2026-09-19T00:00:00Z"), finishedAt: new Date("2026-09-19T00:01:00Z"),
          summary: { candidates: 3, called: true, merged: 1, renamed: 0, proposed: 1, skipped: 0 } },
        { job: "curate", ok: false, startedAt: new Date("2026-09-20T00:00:00Z"), finishedAt: new Date("2026-09-20T00:01:00Z"), summary: { error: "x" } },
      ]);
      const data = await loadStatusData(db);
      expect(data.proposals.map((p) => p.action)).toEqual(["discard"]); // applied는 카드에 안 뜬다
      expect(data.lastCurate?.startedAt).toEqual(new Date("2026-09-19T00:00:00Z")); // 실패 회차는 "마지막"이 아니다
    });
  ```
  같은 파일 import에 `methods, methodRevisions, jobRuns`를 보탠다(이미 있는 것은 그대로).

  실행해 실패 확인: `npx vitest run --maxWorkers=4 tests/ops/status-data.test.ts`
  → `Property 'proposals' does not exist on type 'StatusData'`.

  구현 — `src/ops/status-data.ts`:

  ① import 한 줄 추가(`jobRuns`·`and`·`desc`·`eq`는 이미 있다)
  ```ts
  import { listProposals, type ProposalRow } from "@/curate/proposals";
  ```

  ② `StatusData`(`:115-121`)에 두 칸
  ```ts
    /** 큐레이터 제안(개념 층 §3.2 — split·discard는 손실이 커서 자동 적용하지 않는다). 사람이
     *  [적용]/[무시]를 누르는 유일한 자리라 /status가 이 목록의 정면 거처다. */
    proposals: ProposalRow[];
    /** 마지막 **성공** 큐레이션 회차(없으면 null). 카드가 "언제 · 무엇을 했나"를 말한다 — 큐레이션은
     *  신선도 카드(FRESHNESS_SOURCES 넷) 밖이라, 사람이 주기를 확인하는 자리가 여기와 이력 표뿐이다. */
    lastCurate: JobRunRow | null;
  ```

  ③ 로더 말미(`const failedPapers = …` 줄 **앞**)에 추가
  ```ts
    // 큐레이터 제안 — 목록 계산은 K 수출 listProposals 한 곳(술어 중복 금지). proposed 상태만
    // 돌려주므로 화면은 거르지 않는다. 행 수가 수천이 될 축이 아니다(사람이 비우는 덱).
    const proposals = await listProposals(db);
    // 마지막 성공 큐레이션 — unrecognizedStyle(최근 rebuild)과 같은 패턴의 1행 조회(job_runs_job_started_idx).
    const [lastCurateRow] = await db
      .select()
      .from(jobRuns)
      .where(and(eq(jobRuns.job, "curate"), eq(jobRuns.ok, true)))
      .orderBy(desc(jobRuns.startedAt))
      .limit(1);
  ```

  ④ 반환의 `failedPapers,` 뒤에 두 줄
  ```ts
      proposals,
      lastCurate: lastCurateRow ?? null,
  ```

  통과 확인 → 커밋
  ```
  git add src/ops/status-data.ts tests/ops/status-data.test.ts
  git commit -F C:\Users\ruee1\AppData\Local\Temp\ah-commit-7-9.txt
  ```
  ```
  feat(ops): /status 데이터에 큐레이터 제안·마지막 큐레이션 회차

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

---

- [ ] **Step 10: `CurateProposals` 클라 컴포넌트**

  실패 테스트 `tests/home/curate-proposals-render.test.tsx`:

  ```tsx
  /**
   * /status "큐레이터 제안" 덱(개념 층 §3.2·§5) 정적 렌더 — useRouter를 쓰므로 AppRouterContext
   * 스텁(author-refresh-button-render와 같은 기법). fetch는 안 불린다(렌더만).
   *   ① 행마다 개념·동작·이유 ② [적용]·[무시] 두 버튼 ③ 0건이어도 버튼 블록은 남는다
   *   ④ [지금 큐레이션] 문구는 "요청"이지 "완료"가 아니다(웹은 LLM을 안 부른다 — §7.8).
   *   ⑤ guard(R15) — 강등된 merge·rename 제안은 "왜 자동이 아니었나"를 말로 적는다: user_touched →
   *      "사용자가 손댄 개념이라 제안으로" / cwc_pair → "CWC 개념끼리라 제안으로". split·discard는
   *      애초에 자동 후보가 아니라 guard가 없다(null) — 문구를 안 붙인다.
   */
  import { describe, it, expect } from "vitest";
  import { renderToStaticMarkup } from "react-dom/server";
  import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
  import { CurateProposals } from "@/app/status/curate-proposals";
  import type { ProposalRow } from "@/curate/proposals";

  const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
  const row = (
    n: number, action: ProposalRow["action"], name: string, reason: string,
    guard: ProposalRow["guard"] = null,
  ): ProposalRow => ({
    revisionId: `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`,
    methodId: `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000001`,
    methodName: name, action, reason, after: {}, guard, createdAt: new Date("2026-09-20T00:00:00Z"),
  });
  const render = (proposals: ProposalRow[], lastRun: { when: string; summary: string } | null = null) =>
    renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}>
        <CurateProposals proposals={proposals} lastRun={lastRun} />
      </AppRouterContext.Provider>,
    );

  describe("CurateProposals", () => {
    it("행마다 개념·동작·이유와 [적용]·[무시]", () => {
      const html = render([row(1, "split", "Attention", "두 뜻이 섞였다"), row(2, "discard", "Foo Bar", "논문 0편")]);
      expect(html).toContain("Attention");
      expect(html).toContain("분리");
      expect(html).toContain("두 뜻이 섞였다");
      expect(html).toContain("Foo Bar");
      expect(html).toContain("폐기");
      expect(html.match(/>적용</g) ?? []).toHaveLength(2);
      expect(html.match(/>무시</g) ?? []).toHaveLength(2);
    });

    it("0건이면 '제안 없음'을 명시한다 — '기능 없음'과 구분(처리 실패 블록 관례)", () => {
      const html = render([]);
      expect(html).toContain("제안 없음");
      expect(html).not.toContain(">적용<");
    });

    it("[지금 큐레이션]은 항상 있고, 마지막 회차 요약이 있으면 함께 보인다", () => {
      const html = render([], { when: "2026-09-19 09:00", summary: "큐레이션 후보 3 · 병합 1" });
      expect(html).toContain("지금 큐레이션");
      expect(html).toContain("2026-09-19 09:00");
      expect(html).toContain("큐레이션 후보 3 · 병합 1");
    });

    it("guard가 있으면 강등 사유를 말로 적는다(R15) — 강등된 merge·rename만 guard를 갖는다", () => {
      const html = render([
        row(1, "merge", "KV Cache", "이웃 쌍 sim 0.91", "user_touched"),
        row(2, "rename", "MoE", "별칭 정리", "cwc_pair"),
      ]);
      expect(html).toContain("사용자가 손댄 개념이라 제안으로");
      expect(html).toContain("CWC 개념끼리라 제안으로");
    });

    it("guard가 없으면(split·discard) 강등 문구를 안 붙인다", () => {
      const html = render([row(3, "split", "Attention", "두 뜻이 섞였다")]);
      expect(html).not.toContain("제안으로");
    });
  });
  ```

  실행해 실패 확인: `npx vitest run --maxWorkers=4 tests/home/curate-proposals-render.test.tsx`
  → `Failed to resolve import "@/app/status/curate-proposals"`.

  구현 `src/app/status/curate-proposals.tsx`:

  ```tsx
  "use client";

  import { useState } from "react";
  import { useRouter } from "next/navigation";
  import type { ProposalRow } from "@/curate/proposals";

  /**
   * /status "큐레이터 제안" 덱(개념 층 §3.2·§5) — 병합·개명은 보통 **자동**이라 여기 안 뜬다(원장으로
   * 되돌릴 수 있다). 분리·폐기는 손실이 커서 항상 사람이 누른다(K3). 다만 병합·개명도 안전장치
   * (`userTouched`·CWC끼리)에 걸리면 자동 적용 대신 여기로 **강등**된다(R1) — 그 행은 `guard`가
   * 채워져 있고, 카드는 "왜 자동이 아니었나"를 그 값으로 말한다(R15 — evidence.guard가 사람이
   * 읽는 자리까지 닿는 마지막 구간). 행의 [적용]/[무시]는 T6 API 한 곳
   * (POST /api/concepts/proposals/[revisionId])으로 가고, 이 파일은 표시·버튼만 안다.
   *
   * [지금 큐레이션]은 러너에게 신호 한 줄을 보낼 뿐이다(웹은 LLM을 안 부른다 — §7.8). 그래서 문구가
   * "완료"가 아니라 "요청했습니다"다. 실행 중 표시 + 완료 시 router.refresh()는 run-controls.tsx 관례.
   */

  const ACTION_LABEL: Record<ProposalRow["action"], string> = {
    merge: "병합", rename: "개명", split: "분리", discard: "폐기",
  };

  /** guard(R15) — 강등 사유의 사람이 읽는 말. split·discard 행은 guard가 null이라 이 맵을 안 거친다. */
  const GUARD_LABEL: Record<NonNullable<ProposalRow["guard"]>, string> = {
    user_touched: "사용자가 손댄 개념이라 제안으로",
    cwc_pair: "CWC 개념끼리라 제안으로",
  };

  export function CurateProposals(props: {
    proposals: ProposalRow[];
    /** 마지막 성공 회차 — 서버에서 미리 포맷해 내린다(요약 문법은 job-runs.summarizeRun 한 원천). */
    lastRun: { when: string; summary: string } | null;
  }) {
    const { proposals, lastRun } = props;
    const router = useRouter();
    const [busy, setBusy] = useState<string | null>(null);
    const [msg, setMsg] = useState<string | null>(null);

    const btn = (active: boolean): React.CSSProperties => ({
      fontSize: 12,
      padding: "0.3rem 0.7rem",
      borderRadius: 6,
      border: "1px solid var(--border)",
      background: active ? "#1e2a52" : "var(--surface)",
      color: active ? "var(--accent-teal)" : "var(--text)",
      cursor: busy ? "default" : "pointer",
      opacity: busy && !active ? 0.5 : 1,
    });

    async function decide(revisionId: string, verb: "apply" | "dismiss") {
      if (busy) return;
      setBusy(revisionId);
      setMsg(verb === "apply" ? "적용 중…" : "무시 중…");
      try {
        const res = await fetch(`/api/concepts/proposals/${revisionId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(verb === "apply" ? { apply: true } : { dismiss: true }),
        });
        const data = await res.json().catch(() => ({}));
        setMsg(res.ok
          ? verb === "apply" ? "적용했습니다." : "무시했습니다."
          : `실패: ${String(data.error ?? res.status).slice(0, 120)}`);
        router.refresh();
      } catch (e) {
        setMsg(`오류: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        setBusy(null);
      }
    }

    async function curateNow() {
      if (busy) return;
      setBusy("curate-now");
      setMsg("러너에 요청 중…");
      try {
        const res = await fetch("/api/notes/curate-now", { method: "POST" });
        // 202 = 받았다(끝났다가 아니다). 러너가 꺼져 있으면 이 신호는 사라진다 — 플래그가 없다
        // (notify.ts notifyCurate 도크). 대신 러너는 7일 주기를 스스로 재므로 문구가 그 사실을 말한다.
        setMsg(res.status === 202
          ? "러너에 큐레이션을 요청했습니다 — 끝나면 이 목록이 채워집니다(러너가 꺼져 있으면 다음 주기에 스스로 돕니다)."
          : `요청 실패: ${res.status}`);
        router.refresh();
      } catch (e) {
        setMsg(`오류: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        setBusy(null);
      }
    }

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <button onClick={curateNow} disabled={busy != null} style={{ ...btn(busy === "curate-now"), fontWeight: 600 }}>
            지금 큐레이션
          </button>
          {lastRun && (
            <span style={{ fontSize: 11, color: "var(--muted)" }}>
              마지막 {lastRun.when} · {lastRun.summary}
            </span>
          )}
        </div>
        {proposals.length === 0 ? (
          <p style={{ fontSize: 13, color: "var(--muted)", margin: 0 }}>
            제안 없음 — 병합·개명은 사람 손을 안 거치고 자동으로 적용됩니다(개념 페이지 &quot;변경 이력&quot;에서 되돌리기).
          </p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {proposals.map((p) => (
              <div key={p.revisionId} style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, padding: "0.6rem 0.8rem", display: "flex", alignItems: "baseline", gap: 8, minWidth: 0 }}>
                <span style={{ flex: "0 0 auto", fontSize: 13, color: "var(--text)" }}>{p.methodName}</span>
                <span style={{ flex: "0 0 auto", fontSize: 12, color: "var(--accent-gold)" }}>{ACTION_LABEL[p.action]}</span>
                <span style={{ flex: "1 1 auto", minWidth: 0, fontSize: 12, color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={p.reason ?? ""}>
                  {p.reason ?? ""}
                </span>
                {p.guard && (
                  // R15 — 병합·개명이 자동을 못 탄 이유(evidence.guard)를 말로. split·discard는 guard가
                  // null이라 이 자리가 안 뜬다(애초에 자동 후보가 아니었으니 "왜 강등됐나"를 말할 게 없다).
                  <span style={{ flex: "0 0 auto", fontSize: 11, color: "var(--muted)", fontStyle: "italic" }}>
                    {GUARD_LABEL[p.guard]}
                  </span>
                )}
                <span style={{ flex: "0 0 auto", display: "flex", gap: 6 }}>
                  <button onClick={() => decide(p.revisionId, "apply")} disabled={busy != null} style={btn(busy === p.revisionId)}>적용</button>
                  <button onClick={() => decide(p.revisionId, "dismiss")} disabled={busy != null} style={btn(false)}>무시</button>
                </span>
              </div>
            ))}
          </div>
        )}
        {msg && <div style={{ fontSize: 12, color: busy ? "var(--accent-gold)" : "var(--muted)" }}>{msg}</div>}
      </div>
    );
  }
  ```

  통과 확인 → 커밋
  ```
  git add src/app/status/curate-proposals.tsx tests/home/curate-proposals-render.test.tsx
  git commit -F C:\Users\ruee1\AppData\Local\Temp\ah-commit-7-10.txt
  ```
  ```
  feat(status): 큐레이터 제안 덱 — 행마다 [적용]/[무시] + guard 문구(R15) + [지금 큐레이션](202, "요청했습니다")

  강등된 merge·rename 제안은 guard(user_touched·cwc_pair)를 사람이 읽는 말로 카드에 적는다.

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

---

- [ ] **Step 11: `/status` 페이지 배선**

  테스트는 Step 9·10이 양쪽(데이터·컴포넌트)을 이미 잡는다 — 이 스텝은 그 둘을 잇는 몇 줄이고, 페이지 전체는 async 서버 컴포넌트라 정적 렌더가 못 돈다(entity-feed.tsx 도크와 같은 경계 이유). 검증은 `npx tsc --noEmit`.

  `src/app/status/page.tsx`:

  ① import에 한 줄(`import NotePolicy …` 뒤)
  ```ts
  import { CurateProposals } from "./curate-proposals";
  ```

  ② `JOB_LABEL`(`:29-39`)의 `notes:` 줄 뒤에 한 줄 — 실행 이력 표가 curate 회차를 한글로 부르는 유일한 자리다(신선도 카드는 이 잡을 안 그린다)
  ```ts
    curate: "개념 큐레이션",
  ```

  ③ 구조 분해 교체
  ```ts
    const { freshness, runs, queue, failedPapers, proposals, lastCurate } = await loadStatusData(db, now);
  ```

  ④ 대기열 `</section>`(`:183`) **뒤**, `{/* ① 소스별 신선도 3색 */}` 주석 앞에 새 섹션
  ```tsx
        {/* 큐레이터 제안(개념 층 §3.2·§5) — 대기열 바로 아래에 둔다: 이것도 "사람이 비워야 하는 덱"이고,
            병합·개명과 달리 여기 쌓인 것은 사람이 누르기 전까지 아무 일도 일어나지 않는다. */}
        <section>
          <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 8 }}>
            큐레이터 제안{" "}
            <span style={{ color: proposals.length > 0 ? "var(--accent-gold)" : "var(--ok)" }}>{proposals.length}</span>
          </h2>
          <CurateProposals
            proposals={proposals}
            lastRun={lastCurate == null ? null : {
              when: fmtAbs(lastCurate.startedAt),
              // 요약 문법은 job-runs 한 원천 — 클라로 내리는 것은 **결과 문자열**뿐이다(이력 행과 같은 말).
              summary: summarizeRun((lastCurate.summary ?? {}) as Record<string, unknown>),
            }}
          />
        </section>
  ```

  검증: `npx tsc --noEmit` → 커밋
  ```
  git add src/app/status/page.tsx
  git commit -F C:\Users\ruee1\AppData\Local\Temp\ah-commit-7-11.txt
  ```
  ```
  feat(status): 큐레이터 제안 섹션 배선 + 잡 라벨 curate

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

---

- [ ] **Step 12: 데몬 배선 — `curateDue` 입력 + `drain_curate` 분기**

  ⚠ **이 스텝은 데몬을 실행하지 않는다**(Global Constraints). `scripts/note-run.ts`는 import하면 `main()`이 도는 파일이라 테스트가 못 닿는다 — 그래서 판단(Step 1)·주기(Step 7)·회차(Step 2~4)·한도 경로(Step 5)를 전부 순수 모듈로 내려 두었고, 여기 남는 것은 배선뿐이다. 검증은 `npx tsc --noEmit`과 앞 스텝들의 초록이다.

  `scripts/note-run.ts`:

  ① import 추가
  ```ts
  import { embed } from "@/embeddings/model";
  import { runCurate } from "@/curate/run";
  ```
  그리고 `:116`의 `import { inPolicyWindow, shouldRunNow } from "@/notes/run-policy";` 아래에
  ```ts
  import { curateDue } from "@/ops/schedule";
  ```
  `:100-103`의 job-runs import 목록에 `lastOkOf`를 보태고, `:111-114`의 drain-notes import 목록에 `type BlockableTally`를 보탠다.

  ② `:339`의 `blockLimit` 한 줄 교체(타입만 — Step 5의 확장을 쓴다)
  ```ts
  const blockLimit = (db: Db, limit: LimitError, tally: BlockableTally) => blockOnLimit(db, limit, tally, log);
  ```

  ③ `drainBatch` 함수 **뒤**(`:497` 근처, `/** 처리 루프 …` 도크 앞)에 신설
  ```ts
  /**
   * 큐레이션 한 회차(개념 층 §3.1) — 사람이 [지금 큐레이션]을 눌렀거나 배치 틱에서 주기가 도래했을 때.
   *
   * drainBatch와 다른 점 하나: **0건이어도 이력을 남긴다.** 이 행의 startedAt이 곧 다음 회차의
   * `since`(runCurate ②)이자 주기의 기준(curateDue)이라, 안 남기면 창이 영영 늘어나고 매 틱마다
   * 같은 후보를 다시 훑는다. 한도는 노트·배치와 **같은 경로**다(blockOnLimit → 정책 일시정지 →
   * blocked 회차 → pump가 대기).
   */
  async function drainCurate(db: Db): Promise<void> {
    const policy = await loadOrInitPolicy(db);
    const opts = runOptsFromPolicy(policy);
    resetLlmCounters();
    await recordRun(db, "curate", async () => {
      log("큐레이션 — 후보 수집 → 판정 1회 → 적용");
      try {
        const summary = await runCurate(db, {
          embed,
          // 노트 러너와 **같은** 정책 공급자·폴백을 탄다(§3.2) — 큐레이터만 다른 모델을 쓰면
          // /status에서 고른 공급자가 조용히 갈린다. 동기 callProvider를 계약(Promise)에 맞춰 감싼다.
          callLlm: async (prompt) => callProvider(prompt, opts),
        });
        log(summary.called
          ? `큐레이션 완료 — 후보 ${summary.candidates}·병합 ${summary.merged}·개명 ${summary.renamed}`
            + `·제안 ${summary.proposed}·보류 ${summary.skipped}`
          : "큐레이션 — 후보 0건(호출 없음)");
        // 공급자 칸도 함께 싣는다(노트 회차와 같은 규율 — 어느 공급자가 이 회차를 돌렸나).
        return { ...summary, ...llmCounters };
      } catch (e) {
        // 한도는 큐레이션 탓이 아니다 — 같은 벽이라 다음 큐도 못 넘는다(§8.3). 후보 수는 예외에
        // 실려 오지 않으므로 0으로 닫는다(called는 true — 부르다 막힌 것이지 안 부른 게 아니다).
        const limit = asLimitError(e);
        if (limit) throw await blockLimit(db, limit,
          { candidates: 0, called: true, merged: 0, renamed: 0, proposed: 0, skipped: 0 });
        throw e;
      }
    });
  }
  ```

  ④ `pump`의 `planNextWork({…})` 입력(`:528-536`)에 한 칸 추가
  ```ts
          // 큐레이션 주기는 job_runs에서 직접 읽는다(R5) — 판정은 curateDue(순수)가 하고 여기는
          // 그 입력을 긁어올 뿐이다. 1행 인덱스 조회(job_runs_job_started_idx)라 countBacklog 옆에
          // 두어도 30초 틱의 비용이 되지 않는다.
          curateDue: curateDue(await lastOkOf(db, "curate"), Date.now()),
  ```

  ⑤ 분기(`:538-546`)에서 `drain_batch` 갈래 **앞**에 한 갈래
  ```ts
          } else if (action.kind === "drain_curate") {
            // 배치와 같은 종결 규율: 한 판 돌고 루프를 닫는다. 남은 노트 백로그는 30초 안전망이 곧
            // 다음 라운드를 열고, enrich·verify 배치는 다음 배치 틱이 잇는다.
            await drainCurate(db); break;
          } else if (action.kind === "drain_batch") {
  ```
  (`drain_all`은 그대로 마지막 `else`다 — run_now는 "큐 전체"이지 큐레이션 버튼이 아니다. 두 동작을 한 버튼에 묶으면 사람이 노트를 돌리려고 누른 한 번이 LLM 판정 1회를 더 태운다.)

  ⑥ 파일 머리 도크 두 줄을 고친다 — `5. 대기 LISTEN note_runner(...)`의 괄호에 `·curate`를 더하고, 그 아래 `+ 1시간 틱(enrich·verify 배치 — 정책 창 안에서만)` 줄을 교체
  ```
   *   5. 대기  `LISTEN note_runner`(paper_ready:<id>·run_now·curate·resume) + 30초 안전망(NOTIFY 유실 대비)
   *            + 1시간 틱(정책 창 안에서만 — 큐레이션 주기(7일)가 도래한 틱은 큐레이션이, 아니면 enrich·verify 배치가 가져간다).
  ```

  검증: `npx tsc --noEmit` → 커밋
  ```
  git add scripts/note-run.ts
  git commit -F C:\Users\ruee1\AppData\Local\Temp\ah-commit-7-12.txt
  ```
  ```
  feat(notes): 데몬 drain_curate 배선 — 주기는 job_runs에서, 0건도 이력에 남긴다

  runCurate를 정책 공급자(claude -p·codex)로 돌리고, 한도는 노트·배치와 같은 blockOnLimit
  경로를 탄다. 0건 회차를 남기는 이유: 그 행의 startedAt이 다음 회차의 since이자 주기 기준이다.

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

---

- [ ] **Step 13: 전량 검증**

  ```
  npx vitest run --maxWorkers=4 tests/curate/run.test.ts tests/notes/note-runner-loop.test.ts tests/notes/drain-notes.test.ts tests/api/curate-now.test.ts tests/ops/schedule.test.ts tests/ops/job-runs.test.ts tests/ops/status-data.test.ts tests/home/curate-proposals-render.test.tsx
  npx tsc --noEmit
  ```
  둘 다 초록이면 마지막으로 전량(`npx vitest run --maxWorkers=4`)을 돌려 기존 2635+가 그대로 녹색인지 확인한다 — 이 태스크가 건드린 공유 타입은 `LoopState`·`BlockableTally`·`JobName`(=`JOB_INTERVAL_DAYS`) 셋이라, 깨진다면 그 셋을 쓰는 자리다. (`WeeklySteps`·`weeklyHandler`·`run-weekly`는 R5 이후 **건드리지 않는다** — 그쪽이 빨개지면 이 태스크 범위를 벗어난 것이다.)

---

### Task 8: 절 4개 프롬프트·파서·enrich 대상 우선순위

> **전제: 이 태스크는 T1이 끝난 뒤의 저장소를 본다.** T1이 `src/classify/entity-kind-tables.ts`에
> `ENRICH_SECTION_KEYS`(절 보강 세 kind가 공유하는 한 벌) · `PROFILE_SECTION_KEYS`(저자·기관 영구 2절) ·
> `PROMPT_SECTION_KEYS: Record<EntityKind, readonly SectionKey[]>`를 세우고 소비처 9곳을 거기에 배선해
> 뒀다(R6·R12). 그래서 아래 스텝은 **줄 번호를 인용하지 않고 심볼·앵커 문자열로만 자리를 가리킨다** —
> T1이 같은 줄들을 이미 옮겨 놨기 때문이다. Step 1이 그 전제를 실측으로 확인한다.

**Files:**
- Modify `src/classify/entity-kind-tables.ts` — `ENRICH_SECTION_KEYS`를 `SECTION_KEYS`로 넓히는 **한 줄**(+ 도크 갱신). **절 키 게이트의 단일 원천은 이 파일이다**(R6) — 여기 한 줄이 프롬프트(`buildEnrichPrompt`의 `askKeys`)·인입(`ingestEnrich`의 부분집합 슬라이스)·잠금(`allSectionsLocked`)·합 검사(`addEnrichResult`)를 한꺼번에 4절로 만든다.
- Modify `src/notes/prompts.ts` — `ENRICH_PROMPT_VERSION`(`d1-1` → `d2-0`) · `ENRICH_EXCERPT_RULE` 뒤에 `ENRICH_HISTORY_RULE`·`ENRICH_RELATED_RULE` 신설 · `buildEnrichPrompt`(선택 인자 `related?` · 규칙 합류 · "관련 개념 후보" 블록)
- Modify `src/notes/types.ts` — `EnrichOutput` **타입 선언만** Partial로(+ 도크 한 문단). `parseEnrichOutput` **본문은 T1이 놓은 그대로 손대지 않는다** — 이 파일은 클라 번들에 실려 kind 표(값)를 import할 수 없다(결정 4).
- Create `src/classify/enrich-neighbors.ts` — `related` 절의 재료(같은 논문을 공유하는 active 개념)
- Modify `src/notes/run-enrich.ts` — `runEnrich` 배선 2줄(후보 수집 · 프롬프트 인자) + 그 위 ⚠ 도크의 "셋 다" → "넷 다"
- Modify `src/classify/enrich-targets.ts` — `PENDING_LINK_THRESHOLD`·`pendingFirstRank` 신설 + `ordered()`의 첫 정렬 키
- **무접촉(확인만 — T1 배선 덕):** `src/notes/ingest-enrich.ts`(`PROMPT_SECTION_KEYS[target.kind]`로 이미 슬라이스) · `src/verify/author/{prompt,parse}.ts` · `src/verify/institution/{prompt,parse}.ts`(이미 `PROMPT_SECTION_KEYS.author`/`.institution` = 영구 2절) · `src/app/api/entity-sections/logic.ts`(의도된 현행 유지 — 아래 리스크)
- Test(수정) `tests/classify/entity-kind-tables.test.ts`, `tests/notes/enrich-parse.test.ts`, `tests/notes/ingest-enrich.test.ts`, `tests/notes/run-enrich.test.ts`, `tests/notes/prompts.test.ts`, `tests/classify/enrich-targets.test.ts`
- Test(신설) `tests/classify/enrich-neighbors.test.ts`
- Delete: 없음

**Interfaces:**
- Consumes(T1): `SECTION_KEYS = ["definition","history","usage","related"]`(@/db/schema — 4개·순서가 화면 순서) · `ENRICH_SECTION_KEYS`·`PROFILE_SECTION_KEYS`·`PROMPT_SECTION_KEYS`(@/classify/entity-kind-tables) · `ENRICH_SECTION_LABELS: Record<EntityKind, Record<SectionKey, string>>` 5 kind × 4 키(@/notes/prompts) · `SectionProposals = Partial<Record<SectionKey, EnrichSectionOutput>>`(@/classify/section-write) · `SectionKey`·`EntityKind`·`hasContent`(@/classify/entity-description)
- Produces:
  - `@/classify/entity-kind-tables` — **새 이름 없음.** `ENRICH_SECTION_KEYS`의 값이 `["definition","usage"]` → `SECTION_KEYS`로 넓어진다(R12: `ENRICH_SECTION_ENABLED`·`enrichSectionKeys` 신설 금지).
  - `@/notes/types` — `EnrichOutput = Partial<Record<SectionKey, EnrichSectionOutput>> & { links; hfId }`
  - `@/classify/enrich-neighbors` — `RELATED_CANDIDATE_MAX = 12` · `type NeighborConcept = { slug: string; name: string; sharedPapers: number }`(R18 — T9의 임베딩 이웃 `EmbeddingNeighbor`와 이름이 갈린다) · `collectRelatedConcepts(db, entity: { kind: EntityKind; id: string }, paperIds: readonly string[], max?): Promise<NeighborConcept[]>`
  - `@/notes/prompts` — `buildEnrichPrompt({ target, excerpts, related? })` · `ENRICH_PROMPT_VERSION = "d2-0"`
  - `@/classify/enrich-targets` — `PENDING_LINK_THRESHOLD = 3` · `pendingFirstRank(t): 0 | 1 | 2`(T9 페이지가 "보강 대기" 배지에 쓸 수 있다)

---

#### 이 태스크가 실제 코드를 읽고 내린 결정 4개(플랜 본문의 전제)

1. **관련 개념 후보는 `src/notes/context-package.ts`에 넣지 않는다.** 그 파일은 Pass A/B 전용이다 — `buildFactPackage`/`buildSystemPackage`가 **논문 id**를 받아 `buildNotePrompt`·`buildSuggestPrompt`에만 실린다(context-package.ts의 두 함수 시그니처, prompts.ts의 `FactPackage`·`SystemPackage` import). 절 보강(`buildEnrichPrompt`)은 그 두 패키지를 한 글자도 안 받는다 — 컨텍스트는 게이트의 `EnrichTarget`(classify/enrich-targets.ts)과 `collectEnrichExcerpts`의 `Excerpt[]`(classify/enrich-excerpts.ts)뿐이다. 그래서 새 재료는 **발췌 수집의 형제 모듈** `src/classify/enrich-neighbors.ts`로 세우고 `runEnrich`가 같은 자리에서 부른다(enrich-excerpts.ts와 같은 층·같은 호출자).
2. **후보 기준은 "같은 논문을 공유하는 개념"이다(임베딩 아님).** `method_embeddings`는 T1/T4의 산물이고 T8 시점에 존재를 가정할 수 없으며, 프롬프트가 임베딩을 쓰면 절 보강이 Ollama에 의존하게 된다(러너의 `claude -p` 외 두 번째 외부 의존). 개념 페이지의 "관련 개념 상위 5"(스펙 §4 ⑤)는 T9가 임베딩으로 만든다 — **프롬프트와 페이지가 서로 다른 이웃 정의를 쓴다**는 사실은 T9가 페이지에서 유사도를 표기하므로 화면에서도 정직하게 갈리고, 타입 이름도 갈라 둔다(`NeighborConcept` vs `EmbeddingNeighbor` — R18).
3. **`enrich 대상 정렬`이 사는 파일은 `src/notes/select-targets.ts`가 아니다.** 그 파일은 논문 단위 Pass A/B 큐다(`selectNoteTargets`·`selectSuggestTargets`, 헤더 "형제: 개념·분야 보강 쪽 대상 선정은 classify/enrich-targets.ts다"). enrich 대상의 순위는 `src/classify/enrich-targets.ts`의 `ordered()`/`rankEnrichTargets`이므로 `pending_first`는 거기 들어간다. `src/notes/select-targets.ts`는 이 태스크에서 **수정하지 않는다**(`selectTargetsForMode`가 `selectEnrichTargets`를 그대로 부르므로 배선 변경도 없다).
4. **`EnrichOutput`은 Partial이지만 파서를 kind별로 좁히지는 않는다**(R6의 "Partial" 결정을 T1 배선과 맞춘 형태). `src/notes/types.ts`는 클라이언트 번들에 실린다(파일 머리주석 — `note-anchor-chips.tsx`·`paper-tabs.tsx`가 "use client"). `ENRICH_SECTION_KEYS`가 사는 `entity-kind-tables.ts`는 drizzle 테이블 **실물(값)** 을 드는 서버 전용 모듈이라, 파서가 그 표를 읽으면 브라우저 번들이 스키마를 물게 된다. 그래서 역할이 갈린다 — **파서는 절 어휘 전량을 관용적으로 읽고(T1), 좁히는 일은 인입이 표를 보고 한다**(`ingestEnrich`의 `PROMPT_SECTION_KEYS[target.kind]` 슬라이스). 그러면 `EnrichOutput`의 키 집합은 "이 kind에게 물은 절"의 **보장이 아니라 천장**이 되므로, 타입은 Partial이 정직하다: 새 소비처가 `out.related`를 곧바로 읽고 `null`("판정 없음")을 사실로 취급하는 대신 표를 거치게 만든다. 런타임은 한 바이트도 안 바뀐다(Step 2의 핀이 그 사실을 못박는다).

---

- [ ] **Step 1: 전제 확인 — T1이 세운 절 키 표와 그 소비처 배선(파일 변경 0)**

  ```bash
  cd /c/Claude/Ah
  grep -n "ENRICH_SECTION_KEYS\|PROFILE_SECTION_KEYS\|PROMPT_SECTION_KEYS" src/classify/entity-kind-tables.ts
  grep -n "askKeys\|PROMPT_SECTION_KEYS" src/notes/prompts.ts src/notes/ingest-enrich.ts src/verify/author/prompt.ts src/verify/author/parse.ts src/verify/institution/prompt.ts src/verify/institution/parse.ts
  grep -n "ENRICH_SECTION_KEYS" src/classify/enrich-targets.ts src/notes/run-enrich.ts
  grep -n "SECTION_KEYS = \[" src/db/schema.ts
  grep -rn "ENRICH_SECTION_ENABLED\|enrichSectionKeys\|PASS_D_SECTION_KEYS" src tests    # 기대: 0건
  ```

  기대(전부 참이어야 다음 스텝이 성립한다):
  - `src/classify/entity-kind-tables.ts`에 `export const ENRICH_SECTION_KEYS: readonly SectionKey[] = ["definition", "usage"];` · `PROFILE_SECTION_KEYS`(같은 2절) · `PROMPT_SECTION_KEYS`(method·task·benchmark → `ENRICH_SECTION_KEYS`, author·institution → `PROFILE_SECTION_KEYS`).
  - `src/notes/prompts.ts`의 `buildEnrichPrompt`에 `const askKeys = PROMPT_SECTION_KEYS[target.kind];`가 있고 `openKeys`·`lockedKeys`·`sectionBlock`이 `askKeys`를 돈다.
  - `src/notes/ingest-enrich.ts`가 `PROMPT_SECTION_KEYS[target.kind].map((k) => [k, out[k]])`로 `SectionProposals`를 만들어 `applySectionProposals`에 넘긴다.
  - `src/classify/enrich-targets.ts`의 `allSectionsLocked`가 `ENRICH_SECTION_KEYS.every(...)`, `src/notes/run-enrich.ts`의 `addEnrichResult`가 `sum === ENRICH_SECTION_KEYS.length`.
  - `src/verify/{author,institution}/{prompt,parse}.ts` 네 파일이 `PROMPT_SECTION_KEYS.author`/`.institution`을 돈다(`SECTION_KEYS` 잔여 0).
  - `SECTION_KEYS = ["definition", "history", "usage", "related"]`(이 순서).
  - 마지막 grep은 **0건**이어야 한다(R12: 신설 금지 이름 + 트립와이어에 걸리는 옛 이름).

  **어긋나면 여기서 멈추고 보고한다**(T1 미완). 특히:
  - `ENRICH_SECTION_KEYS`가 배열이 아니라 kind별 Record(`ENRICH_SECTION_KEYS.method` 꼴)로 서 있다면, 아래 모든 스텝의 `ENRICH_SECTION_KEYS`를 `ENRICH_SECTION_KEYS.method`로 읽고 Step 4의 한 줄은 세 kind 칸 셋을 `SECTION_KEYS`로 바꾸는 세 줄이 된다. 그 외에는 전부 동일하다.
  - `src/notes/ingest-enrich.ts`가 아직 `out`을 통째로 넘기고 있다면(슬라이스 없음) T1이 덜 끝난 것이다 — 그 경우에만 이 태스크가 T1의 ③ 배선을 대신 넣는다(위 기대 문구의 코드 그대로). 배선 없이 Step 4를 진행하면 저자·기관 검증기가 아니라 **절 보강 인입**이 묻지도 않은 절을 적립하는 것이 아니라(그쪽은 넓어지는 게 맞다), 반대로 4절이 저장되지 않는다.

  커밋하지 않는다(확인만).

- [ ] **Step 2: `EnrichOutput`을 Partial로 — 키 집합은 보장이 아니라 천장이다**

  ⚠ 이 스텝은 red→green이 아니다(런타임 무변경인 **타입 선언** 변경이라 실패하는 런타임 테스트를 만들 수 없다 — 억지로 만들면 T1이 정한 관용 파서를 부수게 된다). 대신 ① 다음 사람이 "Partial이니 파서를 kind별로 좁히자"로 가지 못하게 **핀 1건**을 세우고 ② `npx tsc --noEmit`으로 소비처 전수를 확인한다.

  `tests/notes/enrich-parse.test.ts` — import에 `SECTION_KEYS`를 더하고(`import { SECTION_KEYS } from "@/db/schema";`) `describe("parseEnrichOutput")` 끝에 추가:
  ```ts
  it("파서는 kind와 무관하게 절 어휘 전량을 읽는다 — 좁히는 일은 인입의 몫이다(키 집합의 '천장')", () => {
    // 이 파일(notes/types.ts)은 클라 번들에 실려 kind 표(entity-kind-tables.ts — drizzle 테이블 실물을
    // 든 서버 모듈)를 값으로 import할 수 없다. 그래서 관용 파서 + 인입의 부분집합 슬라이스라는 조합이
    // 계약이고(T1), EnrichOutput의 Partial은 "물어본 절의 집합"을 **보장하지 않는다**는 표시다.
    // 파서를 kind별로 좁히려는 변경은 여기서 멈춘다 — 좁히려면 이 파일이 서버 전용이 되어야 한다.
    const raw = JSON.stringify({
      definition: "no_change", history: { text: "2022년 제안", reason: "첫 보강" },
      usage: "no_change", related: "no_change",
    });
    for (const kind of ["method", "author"] as const) {
      const out = parseEnrichOutput(raw, kind);
      expect(Object.keys(out).filter((k) => k !== "links" && k !== "hfId").sort()).toEqual([...SECTION_KEYS].sort());
      expect(out.history).toEqual({ text: "2022년 제안", reason: "첫 보강" });
    }
  });
  ```

  구현 `src/notes/types.ts` — `EnrichOutput` 타입 선언 한 줄만 바꾼다(앵커: `export type EnrichOutput = Record<SectionKey, EnrichSectionOutput> & {`):
  ```ts
  export type EnrichOutput = Partial<Record<SectionKey, EnrichSectionOutput>> & {
    links: EnrichBenchmarkLink[] | null;
    hfId: string | null;
  };
  ```
  그 도크(앵커: `* 절 어휘의 원천은 \`db/schema.ts\`의 \`SECTION_KEYS\`다.`로 시작하는 블록)의 마지막 문단 뒤에 한 문단 추가:
  ```
   * 전수 Record가 아니라 **Partial**인 것이 절 4개(개념 층 T8)의 계약이다 — 이 파서는 절 어휘 전량을
   * 관용적으로 읽지만, 그 키 집합이 "이 kind에게 실제로 물은 절"이라는 보장은 **아니다**. 묻는 절을
   * 정하는 표는 서버 전용 모듈에 산다(classify/entity-kind-tables.ts `PROMPT_SECTION_KEYS`) — 이 파일은
   * 클라 번들에 실려 그 표를 값으로 들 수 없으므로(위 문단), 좁히는 일은 인입이 한다
   * (ingest-enrich.ts가 그 표로 슬라이스해 `SectionProposals`를 만든다 — 키 부재 = 무접촉).
   * Partial은 그 사실의 타입 판이다: 새 소비처가 `out.related`를 곧바로 읽고 `null`(판정 없음)을
   * 사실로 취급하는 대신 표를 거치게 만든다.
  ```

  ```bash
  npx vitest run --maxWorkers=4 tests/notes/enrich-parse.test.ts tests/notes/ingest-enrich.test.ts tests/classify/entity-kind-tables.test.ts tests/notes/types.test.ts
  npx tsc --noEmit    # 기대: 출력 없음. 빨강이면 `out.definition`을 곧바로 쓰는 소비처가 있다는 뜻 —
                      # 그 자리는 표(PROMPT_SECTION_KEYS)를 거치도록 고친다(타입을 되돌리지 않는다).
  ```
  ```bash
  git add src/notes/types.ts tests/notes/enrich-parse.test.ts
  git commit -F .git/COMMIT_MSG.txt
  ```
  `.git/COMMIT_MSG.txt`(Write 도구로 쓴다 — PowerShell `Set-Content`는 BOM을 붙인다):
  ```
  refactor(notes): EnrichOutput을 Partial로 — 절 키 집합은 보장이 아니라 천장이다

  파서는 절 어휘 전량을 읽고(클라 번들 규율상 kind 표를 못 든다) 좁히는 일은 인입이 표로 한다.
  타입이 그 사실을 말하지 않으면 새 소비처가 묻지도 않은 절의 null을 "판정 없음"이라는 사실로 읽는다.
  런타임 무변경 — 관용 파서 핀 1건이 그 사실을 못박는다.

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

- [ ] **Step 3: 기대값을 절 키 표에서 파생시킨다(소스 무변 · 전량 초록 유지)**

  다음 스텝에서 표 한 줄이 절을 넷으로 넓힌다. 그 전에 인입·러너·게이트 테스트의 **하드코딩된 2**와
  **2키 리터럴 JSON**을 표 파생으로 바꿔 둔다. 지금은 `ENRICH_SECTION_KEYS.length === 2`라 **동작도
  기대값도 바이트 불변**이고(이 스텝의 검증이 그것이다), 넓힌 뒤에는 이 기대값들이 저절로 따라온다.
  T1이 이미 같은 방식으로 절반을 옮겨 놨다(`FAIL_KEY` 유도·이력 행 수 6곳) — 그 나머지가 여기다.

  **(a) `tests/notes/ingest-enrich.test.ts`**

  ⓪ import 확인 — 이 파일은 T1이 `ENRICH_SECTION_KEYS`를 들여놨다. 아래 ①이 `SECTION_KEYS`(절 어휘
  전량)도 쓰므로, T1이 `@/db/schema` import에서 그것을 뺐다면 되살린다(`grep -n "SECTION_KEYS" tests/notes/ingest-enrich.test.ts`로 두 이름이 다 있는지 확인).

  ① 이력 정렬 보조를 **절 어휘 순서**로 바꾼다(앵커: `/** 이력 전량을 절 키 순으로.`). 지금은 문자열
  오름차순이라 절이 둘일 때만 우연히 어휘 순서와 같다 — 넷이 되면 `definition, history, related, usage`가
  되어 화면·프롬프트 순서와 갈린다.
  ```ts
  /** 이력 전량을 **절 어휘 순서**(SECTION_KEYS = 화면 순서)로. 두 절의 이력이 같은 트랜잭션에서 나와
   *  createdAt이 같을 수 있어 손으로 정렬한다. 문자열 오름차순이 아닌 이유: 절이 넷이 되면 사전순이
   *  어휘 순서와 갈려(definition·history·related·usage) 기대 배열이 화면 순서를 말하지 못한다. */
  async function revisionsOf(db: TestDb) {
    const rows = await db.select().from(entityRevisions);
    const at = (k: string) => (SECTION_KEYS as readonly string[]).indexOf(k);
    return rows.sort((a, b) => at(a.sectionKey) - at(b.sectionKey));
  }
  ```

  ② `BOTH_NO_CHANGE` 상수를 패딩 헬퍼로 교체(앵커: `const BOTH_NO_CHANGE = '{"definition":"no_change","usage":"no_change"}';`):
  ```ts
  /**
   * 이 파일의 시드는 definition·usage 두 절만 말한다 — 계약의 대상이 그 둘이기 때문이다(create/update/
   * no_change/동일/잠김의 갈래). 절이 넷으로 늘어난 뒤(개념 층 T8)에도 그 계약을 그대로 읽으려면 나머지
   * 절을 **no_change로 채워** 집계에서 갈라 놓아야 한다: 안 채우면 그 절들이 unparsed로 올라가 "형식
   * 고장" 칸이 정상 회차에서도 켜진다(그 칸의 존재 이유가 사라진다 — run-enrich.ts EnrichTally 도크).
   * 패딩 어휘는 **인입이 실제로 넘기는 절**(ENRICH_SECTION_KEYS)이다 — 어휘 전량으로 채우면 묻지도
   * 않은 절을 LLM이 답한 셈이 되어 시드가 계약을 넘어선다.
   */
  const rawD = (o: Record<string, unknown>) =>
    JSON.stringify({ ...Object.fromEntries(ENRICH_SECTION_KEYS.map((k) => [k, "no_change"])), ...o });
  const ALL_NO_CHANGE = rawD({});
  /** rawD가 덤으로 채운 절 수 = 기대 집계의 no_change 바닥(definition·usage 둘을 뺀 나머지). */
  const PAD = ENRICH_SECTION_KEYS.length - 2;
  ```

  ③ `BOTH_NO_CHANGE` 사용처를 전부 `ALL_NO_CHANGE`로 바꾼다.
  ```bash
  grep -c "BOTH_NO_CHANGE" tests/notes/ingest-enrich.test.ts   # 치환 전 기대: 7(정의 1 + 사용 6)
  grep -c "ALL_NO_CHANGE"  tests/notes/ingest-enrich.test.ts   # 치환 후 기대: 7, BOTH_NO_CHANGE 잔여 0
  ```

  ④ 2키 리터럴 raw를 `rawD`로 감싼다(앵커 = 그 JSON 문자열 자체. 인자는 같은 객체를 그대로 옮긴 것이다):

  | 앵커(현재 인자) | 새것 |
  |---|---|
  | `'{"definition":{"text":"IO를 줄이는 attention 구현","reason":"첫 보강"},"usage":"no_change"}'` | `rawD({ definition: { text: "IO를 줄이는 attention 구현", reason: "첫 보강" }, usage: "no_change" })` |
  | `'{"definition":{"text":"새 정의","reason":"새 논문 1편 반영"},"usage":"no_change"}'` | `rawD({ definition: { text: "새 정의", reason: "새 논문 1편 반영" }, usage: "no_change" })` |
  | `'{"definition":{"text":"분야 정의","reason":"첫 보강"},"usage":"no_change"}'` | `rawD({ definition: { text: "분야 정의", reason: "첫 보강" }, usage: "no_change" })` |
  | `'{"definition":"no_change","usage":{"text":"이유 없음"}}'` | `rawD({ definition: "no_change", usage: { text: "이유 없음" } })` |
  | `'{"definition":{"text":"똑같은 본문","reason":"바꿨다고 주장"},"usage":"no_change"}'` | `rawD({ definition: { text: "똑같은 본문", reason: "바꿨다고 주장" }, usage: "no_change" })` |
  | `'{"definition":{"text":"정의","reason":"첫 보강"},"usage":{"text":"새 쓰임","reason":"갱신"}}'` | `rawD({ definition: { text: "정의", reason: "첫 보강" }, usage: { text: "새 쓰임", reason: "갱신" } })` |
  | `'{"definition":{"text":"정의","reason":"새 논문 1편"},"usage":"no_change"}'` | `rawD({ definition: { text: "정의", reason: "새 논문 1편" }, usage: "no_change" })` |
  | `'{"definition":{"text":"정의","reason":"새 논문 3편"},"usage":"no_change"}'` | `rawD({ definition: { text: "정의", reason: "새 논문 3편" }, usage: "no_change" })` |
  | `'{"definition":{"text":"낡은 스냅샷으로 덮어쓰기","reason":"경쟁"},"usage":"no_change"}'` | `rawD({ definition: { text: "낡은 스냅샷으로 덮어쓰기", reason: "경쟁" }, usage: "no_change" })` |
  | `'{"definition":{"text":"덮어쓰기 시도","reason":"경쟁"},"usage":"no_change"}'` | `rawD({ definition: { text: "덮어쓰기 시도", reason: "경쟁" }, usage: "no_change" })` |
  | `'{"definition":{"text":"덮어쓰기","reason":"LLM이 잠금을 모른다"},"usage":"no_change"}'` | `rawD({ definition: { text: "덮어쓰기", reason: "LLM이 잠금을 모른다" }, usage: "no_change" })` |
  | `const LINKS_RAW = JSON.stringify({ definition: "no_change", usage: "no_change", links: [HF_LINK], hfId: "openai/humaneval" });` | `const LINKS_RAW = rawD({ links: [HF_LINK], hfId: "openai/humaneval" });` |
  | `const empty = JSON.stringify({ definition: "no_change", usage: "no_change", links: [], hfId: null });` | `const empty = rawD({ links: [], hfId: null });` |
  | `const raw = JSON.stringify({ definition: "no_change", usage: "no_change", links: [gh], hfId: null });` | `const raw = rawD({ links: [gh], hfId: null });` |
  | `const raw = JSON.stringify({ definition: "no_change", usage: "no_change", hfId: "openai/humaneval" });` | `const raw = rawD({ hfId: "openai/humaneval" });` |

  ⚠ `it.each`의 파싱 실패 5종(`빈 응답`·`빈 객체`·`깨진 JSON`·`JSON이 아닌 산문`·`reason 없는 제안`)은
  **감싸지 않는다** — 그 입력이 망가진 것이 테스트의 전부다.

  ⑤ 기대 집계·이력 배열을 표 파생으로(앵커 = 왼쪽 표현식 전체):

  | 앵커 | 새것 |
  |---|---|
  | `counts({ created: 1, noChange: 1 })` | `counts({ created: 1, noChange: 1 + PAD })` |
  | `counts({ updated: 1, noChange: 1 })` | `counts({ updated: 1, noChange: 1 + PAD })` |
  | `expect(revs).toHaveLength(2);`(분야 테스트) | `expect(revs).toHaveLength(ENRICH_SECTION_KEYS.length);` |
  | `counts({ noChange: 2 })` | `counts({ noChange: ENRICH_SECTION_KEYS.length })` |
  | `counts({ unparsed: 2 })` | `counts({ unparsed: ENRICH_SECTION_KEYS.length })` |
  | `counts({ noChange: 1, unparsed: 1 })` | `counts({ noChange: 1 + PAD, unparsed: 1 })` |
  | `counts({ noChange: 1, identical: 1 })` | `counts({ noChange: 1 + PAD, identical: 1 })` |
  | `counts({ noChange: 1, skippedLocked: 1 })`(3곳 — race 2 + 잠긴 절 1) | `counts({ noChange: ENRICH_SECTION_KEYS.length - 1, skippedLocked: 1 })` |
  | `counts({ skippedLocked: 2 })` | `counts({ skippedLocked: ENRICH_SECTION_KEYS.length })` |
  | `counts({ noChange: 2, benchmark: { … } })`(2곳) | 첫 인자만 `noChange: ENRICH_SECTION_KEYS.length`로 — `benchmark: { linksFilled…, hfIdFilled…, hfIdConflict… }` 객체는 **한 글자도 바꾸지 않는다**(links 인입은 절 수와 무관하다) |
  | `counts({ unparsed: 2, benchmark: { … } })` | 같은 규칙 — `unparsed: ENRICH_SECTION_KEYS.length`, benchmark 객체 그대로 |
  | `.toEqual(["definition", "usage"])`(sectionKey 배열 3곳) | `.toEqual([...ENRICH_SECTION_KEYS])` |
  | `.toEqual(["no_change", "no_change"])`(action 배열 5곳) | `.toEqual(ENRICH_SECTION_KEYS.map(() => "no_change"))` |
  | `.toEqual(["usage"])`(잠김 회차의 sectionKey 3곳) | `.toEqual(ENRICH_SECTION_KEYS.filter((k) => k !== "definition"))` |
  | `.toEqual([ENRICH_PROMPT_VERSION, ENRICH_PROMPT_VERSION])` | `.toEqual(ENRICH_SECTION_KEYS.map(() => ENRICH_PROMPT_VERSION))` |
  | `.toEqual([m.paperIds[1], m.paperIds[1]])` | `.toEqual(ENRICH_SECTION_KEYS.map(() => m.paperIds[1]))` |
  | `.toEqual([null, null])`(sourcePaperId) | `.toEqual(ENRICH_SECTION_KEYS.map(() => null))` |

  ⑥ "두 절이 다 잠기면 …" 테스트의 시드를 전 절로(앵커: `seedSection(db, "method", m.id, "definition", { text: "내 정의", locked: true, actor: "user" });`와 뒤따르는 `"usage"` 한 줄):
  ```ts
    for (const k of ENRICH_SECTION_KEYS)
      await seedSection(db, "method", m.id, k, { text: `내 ${k}`, locked: true, actor: "user" });
  ```
  같은 테스트의 `expect((await sectionOf(db, "method", m.id, "definition")).text).toBe("내 정의");`는
  `.toBe("내 definition");`으로. 표제의 "두 절이 다 잠기면"은 **"전 절이 잠기면"** 으로 고친다(절 수가
  더는 둘이 아니다 — 같은 이유로 `src/notes/ingest-enrich.ts`·`src/classify/enrich-targets.ts` 헤더의
  "두 절이 다 잠긴"은 T1이 이미 손댔는지 Step 1의 grep으로 확인하고, 남아 있으면 이 커밋에서 문구만 고친다).

  **(b) `tests/notes/run-enrich.test.ts`**

  | 앵커 | 새것 |
  |---|---|
  | `/** 두 절 다 새 본문을 제안하는 정상 응답. */`와 그 아래 `const PROPOSE = JSON.stringify({…});` | `/** 요청된 절 전부에 새 본문을 제안하는 정상 응답(절 수는 ENRICH_SECTION_KEYS가 정한다). */`<br>`const PROPOSE = JSON.stringify(Object.fromEntries(ENRICH_SECTION_KEYS.map((k) => [k, { text: \`${k} 본문\`, reason: "새 논문 반영" }])));` |
  | `const PROPOSE_BENCH = JSON.stringify({` 안의 `definition: "no_change", usage: "no_change",` | `...Object.fromEntries(ENRICH_SECTION_KEYS.map((k) => [k, "no_change"])),` |
  | `const ok = { created: 1, updated: 0, noChange: 1, …}` | `const ok = { created: 1, updated: 0, noChange: ENRICH_SECTION_KEYS.length - 1, unparsed: 0, identical: 0, skippedLocked: 0, benchmark: null };` |
  | `addEnrichResult(t, { created: 0, updated: 1, noChange: 0, unparsed: 1, …})` | `unparsed: ENRICH_SECTION_KEYS.length - 1`(나머지 칸 그대로 — 합이 절 수여야 `dSectionSumMismatch`가 0이다) |
  | 그 다음 `expect(t).toEqual({ … dNoChange: 1, dUnparsed: 1, …})` | `dNoChange: ENRICH_SECTION_KEYS.length - 1, dUnparsed: ENRICH_SECTION_KEYS.length - 1` |

  **(c) `tests/classify/enrich-targets.test.ts`** — "전 절 잠김"을 만드는 두 자리가 definition·usage만
  잠근다. 절이 넷이면 그건 더 이상 전 절이 아니다(게이트가 후보에서 빼지 못해 무한 재선정이 된다).
  import 줄(`import type { PeriodicKind } from "@/classify/entity-kind-tables";`)에 값 import를 더한다:
  `import { ENRICH_SECTION_KEYS, type PeriodicKind } from "@/classify/entity-kind-tables";`
  - 앵커 `await seedSection(db, "method", m.id, "definition", true);` + 바로 다음 줄 `"usage", true` →
    `for (const k of ENRICH_SECTION_KEYS) await seedSection(db, "method", m.id, k, true);`
  - 앵커 `await seedSection(db, "benchmark", b.id, "definition", true);` + 다음 줄 →
    `for (const k of ENRICH_SECTION_KEYS) await seedSection(db, "benchmark", b.id, k, true);`
  - **한 절만 잠김 = 여전히 후보**인 두 자리(`"definition", true` 다음에 `"usage", false`가 오는 곳과
    "발췌·프롬프트가 쓸 필드" 블록의 단독 `"definition", true`)는 **그대로 둔다** — 절이 넷이어도 뜻이 같다.

  검증(이 스텝은 **초록 → 초록**이다. 하나라도 빨개지면 기대값이 원래 뜻과 달라진 것이다):
  ```bash
  npx vitest run --maxWorkers=4 tests/notes/ingest-enrich.test.ts tests/notes/run-enrich.test.ts tests/classify/enrich-targets.test.ts
  npx tsc --noEmit
  ```
  ```bash
  git add tests/notes/ingest-enrich.test.ts tests/notes/run-enrich.test.ts tests/classify/enrich-targets.test.ts
  git commit -F .git/COMMIT_MSG.txt
  ```
  ```
  test(notes,classify): 절 보강 기대값을 ENRICH_SECTION_KEYS에서 파생 — 절 수 확장 전 이음매

  하드코딩된 2와 2키 리터럴 JSON을 표 파생으로 바꾼다. 지금은 표가 2절이라 기대값·동작 모두
  바이트 불변이고, 다음 커밋에서 표 한 줄이 넓어지면 이 기대값들이 저절로 따라온다.
  이력 정렬 보조는 사전순에서 절 어휘 순서로 — 절이 넷이면 사전순이 화면 순서와 갈린다.

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

- [ ] **Step 4: 🔴 표 한 줄 — 절 보강 세 kind가 4절을 묻는다 + `ENRICH_PROMPT_VERSION` d2-0**

  **한 커밋이어야 한다.** 표가 넓어지는 순간 `buildEnrichPrompt`의 `askKeys`가 4절이 되어 개념·분야
  프롬프트가 **바이트 불변이 아니게 된다**(벤치마크 변형과 다른 점). 버전을 같은 커밋에서 올리지 않으면
  그 사이의 회차가 4절짜리 프롬프트의 산출을 `d1-1`로 기록해, 게이트의 버전 조건이 그 개념을 다시
  부르지 않는다 — 절 두 개가 영영 빈 채로 굳는다.

  ① 실패 테스트 `tests/classify/entity-kind-tables.test.ts` — T1이 붙인 `describe("PROMPT_SECTION_KEYS")`
  끝에 두 건 추가(import는 T1이 이미 `ENRICH_SECTION_KEYS`·`PROFILE_SECTION_KEYS`·`PROMPT_SECTION_KEYS`·`SECTION_KEYS`를 다 들여 놨다):
  ```ts
    // ── 개념 층 T8 · 스펙 §4 ────────────────────────────────────────────────────
    it("절 보강 세 kind는 이제 절 어휘 전량을 묻는다 — 4절 위키(정의·역사·쓰임·관련)", () => {
      expect([...ENRICH_SECTION_KEYS]).toEqual([...SECTION_KEYS]);
      expect([...ENRICH_SECTION_KEYS]).toEqual(["definition", "history", "usage", "related"]);
    });

    it("🔴 저자·기관은 그 확장을 따라가지 않는다 — 두 배열이 서로 다른 객체다", () => {
      expect([...PROFILE_SECTION_KEYS]).toEqual(["definition", "usage"]);
      expect(PROMPT_SECTION_KEYS.author).not.toBe(ENRICH_SECTION_KEYS);
      expect(PROMPT_SECTION_KEYS.institution).not.toBe(ENRICH_SECTION_KEYS);
      // 같은 배열을 두 자리에서 재사용하는 "단순화"가 들어오면 여기서 빨개진다 — 그 변경은 저자·기관
      // 프롬프트에 역사·관련을 묻게 만들고, 그 절들은 매 회차 no_change 이력으로만 쌓인다.
    });
  ```

  ② 실패 테스트 `tests/notes/prompts.test.ts`:
  - import 줄 `import { BENCHMARK_LINK_KINDS } from "@/db/schema";` 아래에 추가:
    `import { ENRICH_SECTION_KEYS } from "@/classify/entity-kind-tables";`
  - 버전 핀(앵커 `expect(ENRICH_PROMPT_VERSION).toBe("d1-1");`과 그 위 한 줄 주석)을 교체:
    ```ts
      // D는 d2-0(개념 층 사이클 T8 — 절 2개→4개. 절 질문·출력 스키마가 바뀌었으므로 개념·분야
      // 프롬프트의 바이트 불변이 여기서 끝난다). 상향으로 개념 255 + 분야 86 + 벤치마크 전량이
      // 재검토 큐에 선다 — **그것이 목적이다**: 새 논문이 붙지 않은 개념도 history·related 두 절을
      // 받아야 페이지가 위키가 된다. A·B는 동반 상향하지 않는다(노트 본문·분류 제안은 무변).
      expect(ENRICH_PROMPT_VERSION).toBe("d2-0");
    ```
  - "아직 없는 절은 '새로 만드는 자리'임이 드러난다"의 두 단언(`toContain('"definition"')`·`toContain('"usage"')`)을 한 줄로:
    ```ts
      for (const k of ENRICH_SECTION_KEYS) expect(formatLine(p)).toContain(`"${k}"`);
    ```
  - 🔴 "개념·분야 프롬프트에는 벤치마크 재료가 한 글자도 없다"의 **긍정 단언 두 줄**(앵커
    `expect(p).toContain("무엇인가(화면에서 CWC 원문을 대체하는 자리)");`와 다음 줄)을 라벨 표 파생으로
    바꾸고, 그 위 주석의 마지막 문장("ENRICH_PROMPT_VERSION d1-1 동결의 근거가…")을 갱신한다:
    ```ts
        // 긍정 단언 — 개념·분야의 절 질문 원문이 그대로 산다. 부정 단언만으로는 절 라벨이 벤치마크
        // 질문으로 통째로 바뀌는 뮤턴트를 못 잡는다(금지어 4종이 그 라벨 원문과 한 글자도 안 겹친다).
        // 절이 넷이 된 뒤(T8)로는 라벨 표에서 파생한다 — 문구의 단일 원천은 ENRICH_SECTION_LABELS이고
        // 여기서 리터럴을 다시 적으면 어휘가 두 벌이 된다. 동결되는 것은 이제 "프롬프트 바이트"가 아니라
        // **벤치마크 재료의 미유입**이다(d2-0은 절 확장으로 올렸다 — 위 버전 핀 주석).
        for (const k of ENRICH_SECTION_KEYS) expect(p).toContain(ENRICH_SECTION_LABELS.method[k]);
    ```
  - `describe("buildEnrichPrompt")` 안, `describe("벤치마크 변형")` **앞**에 새 블록:
    ```ts
      // ── 절 4개(개념 층 사이클 T8 · 스펙 §4) ──────────────────────────────────────
      // definition·usage 두 절이던 페이지를 위키로 넓힌다. 묻는 절의 원천은 이 파일이 아니라 kind 표다
      // (classify/entity-kind-tables.ts ENRICH_SECTION_KEYS → PROMPT_SECTION_KEYS[kind]) — 그래서 아래
      // 단언도 표를 돈다. 새 두 절의 **규칙**(history의 근거 예외·related의 slug 폐쇄)은 다음 커밋이다.
      describe("절 4개", () => {
        it("네 절을 다 보여주고 다 묻는다(잠기지 않은 한)", () => {
          const p = buildEnrichPrompt({ target: target(), excerpts: [] });
          for (const k of ENRICH_SECTION_KEYS) {
            expect(p).toContain(`## ${k} — ${ENRICH_SECTION_LABELS.method[k]}`);
            expect(formatLine(p)).toContain(`"${k}": {"text": string, "reason": string} | "no_change"`);
          }
        });

        it("🔴 잠긴 절만 출력에서 빠진다 — 넷 중 하나를 잠가도 나머지 셋은 그대로 묻는다", () => {
          const p = buildEnrichPrompt({
            target: target({ sections: { history: row("내가 쓴 역사", new Date("2026-08-01")) } }),
            excerpts: [],
          });
          expect(formatLine(p)).not.toContain('"history"');
          for (const k of ENRICH_SECTION_KEYS.filter((x) => x !== "history"))
            expect(formatLine(p)).toContain(`"${k}"`);
          expect(p).toContain("내가 쓴 역사"); // 맥락으로는 준다
        });
      });
    ```

  실행 → 실패 확인:
  ```bash
  npx vitest run --maxWorkers=4 tests/classify/entity-kind-tables.test.ts tests/notes/prompts.test.ts
  # 기대: `expected [ 'definition', 'usage' ] to deeply equal [ 'definition', 'history', 'usage', 'related' ]`
  #       + `expected 'd1-1' to be 'd2-0'` + `expected '…' to contain "## history — 역사와 변형"` 계열
  ```

  ③ 구현 — `src/classify/entity-kind-tables.ts`. 앵커
  `export const ENRICH_SECTION_KEYS: readonly SectionKey[] = ["definition", "usage"];`와 그 위 도크를 교체하고,
  `@/db/schema` import 줄에 `SECTION_KEYS`를 합류시킨다(이 파일은 이미 같은 모듈에서 테이블 **값**을 들고 온다).
  ```ts
  /**
   * 절 보강(개념·분야·벤치마크)이 묻는 절 — **절 어휘 전량**(개념 층 사이클 T8 · 스펙 §4).
   *
   * 2026-09-20까지는 definition·usage 둘이었다. 개념 페이지를 4절 위키(정의·역사·쓰임·관련)로 만드는
   * 것이 이 사이클의 목적이고, 그 확장이 **이 한 줄**이다 — 프롬프트(buildEnrichPrompt의 askKeys)·
   * 인입(ingestEnrich의 SectionProposals 슬라이스)·잠금(allSectionsLocked)·합 검사(addEnrichResult)가
   * 전부 이 배열 하나를 보므로, 네 곳이 같은 회차에 같은 절 집합을 쓴다는 것이 표의 존재 이유다.
   * (갈리면 조용하다: 프롬프트는 4절을 묻는데 인입이 2절만 저장하면 나머지 둘은 매 회차 버려지고,
   *  반대면 묻지도 않은 절에 no_change 이력이 쌓여 unparsed 집계가 거짓으로 오른다.)
   *
   * `SECTION_KEYS`를 그대로 가리키는 것이 계약이다 — 앞으로 절 어휘가 늘면 절 보강은 **자동으로**
   * 그 절을 묻는다. 그래도 "몇 절을 묻는가"의 질문이 사라지지는 않는다: 새 kind는 아래
   * PROMPT_SECTION_KEYS에서 이 배열과 PROFILE_SECTION_KEYS 중 하나를 반드시 고르고, 저자·기관은
   * 영구 2절이라 확장을 따라가지 않는다(tests/classify/entity-kind-tables.test.ts가 두 배열이 서로 다른
   * 객체임을 핀으로 박는다). 새 절이 늘 때 저자·기관에도 물을 것인지는 그때 PROFILE_SECTION_KEYS에서 답한다.
   */
  export const ENRICH_SECTION_KEYS: readonly SectionKey[] = SECTION_KEYS;
  ```

  ④ 구현 — `src/notes/prompts.ts`. 앵커 `export const ENRICH_PROMPT_VERSION = "d1-1";`을 `= "d2-0";`으로
  바꾸고, 바로 위 벤치마크 변형 "상향 없음" 문단 **뒤**(그 문단은 남긴다)에 추가:
  ```
  // d2-0 (2026-09-20, 개념 층 사이클 T8 · 스펙 §4): 절 2개 → 4개(definition·history·usage·related).
  // 벤치마크 변형과 달리 **개념·분야 프롬프트가 실제로 바뀌므로**(절 질문 두 개 추가·출력 스키마 확대·
  // 뒤따르는 커밋의 history 예외 규칙·관련 개념 후보 블록) 동반 상향이 아니라 이 변경 자체가 상향의
  // 근거다. 상향하지 않으면 링크가 늘지 않는 개념은 게이트의 어느 조건에도 안 걸려 영영 2절로 남는다.
  // 계열을 d1→d2로 올린 것은 절 어휘가 바뀐 비호환 변경이라는 표시다(d1이 쓴 절 본문은 그대로 살아
  // 있고, 새 두 절만 빈 채로 이번 회차의 대상이 된다).
  // ⚠ 절 확장의 실체는 이 파일이 아니라 classify/entity-kind-tables.ts의 ENRICH_SECTION_KEYS다 —
  //   그 한 줄과 이 상수는 **한 커밋으로 움직여야 한다**(사이에 낀 회차가 4절 산출을 d1-1로 기록하면
  //   그 개념은 게이트의 버전 조건에 안 걸려 두 절이 영영 빈다).
  ```

  재실행 → ①②의 새 단언 통과. 같은 명령에 인입·러너·게이트도 함께 돌린다(Step 3이 기대값을 표 파생으로
  바꿔 뒀으므로 **여기서 저절로 4절로 따라온다** — 그 자동 추종이 A3가 요구한 "표 한 줄이 절 4개를
  저장시킨다"의 증거다. 빨갛다면 Step 1의 인입 배선 확인으로 돌아간다):
  ```bash
  npx vitest run --maxWorkers=4 tests/classify/entity-kind-tables.test.ts tests/notes/prompts.test.ts tests/notes/ingest-enrich.test.ts tests/notes/run-enrich.test.ts tests/classify/enrich-targets.test.ts tests/notes/enrich-parse.test.ts tests/classify/section-write.test.ts tests/verify
  npx tsc --noEmit
  ```
  ```bash
  git add src/classify/entity-kind-tables.ts src/notes/prompts.ts tests/classify/entity-kind-tables.test.ts tests/notes/prompts.test.ts
  git commit -F .git/COMMIT_MSG.txt
  ```
  ```
  feat(sections): 절 보강이 4절을 묻는다 — ENRICH_SECTION_KEYS = SECTION_KEYS · d2-0

  표 한 줄이 프롬프트·인입·잠금·합 검사를 한꺼번에 넓힌다(네 곳이 같은 배열을 본다). 개념·분야
  프롬프트 바이트가 여기서 처음 바뀌므로 ENRICH_PROMPT_VERSION을 같은 커밋에서 d2-0으로 올린다 —
  사이에 낀 회차가 4절 산출을 d1-1로 기록하면 그 개념은 게이트에 안 걸려 두 절이 영영 빈다.
  저자·기관은 PROFILE_SECTION_KEYS 그대로 2절이다(두 배열이 다른 객체임을 테스트가 핀으로 박는다).

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

- [ ] **Step 5: 저자·기관 2절 고정은 이미 서 있다 — 무변경을 증명한다(파일 변경 0)**

  이전 초안은 여기서 `src/verify/{author,institution}/{prompt,parse}.ts` 네 파일을 고치려 했다. **고치지
  않는다** — T1 Step 9 ⑥~⑨가 같은 줄들을 이미 `PROMPT_SECTION_KEYS.author`/`.institution`으로 배선했고,
  그 표는 `PROFILE_SECTION_KEYS`(영구 2절)를 가리킨다(R6·R12 — 같은 사실을 두 표에 두지 않는다).
  이 스텝이 할 일은 Step 4의 확장이 검증기로 **새지 않았다**는 것을 실행으로 확인하는 것뿐이다.

  ```bash
  grep -n "SECTION_KEYS" src/verify/author/prompt.ts src/verify/author/parse.ts src/verify/institution/prompt.ts src/verify/institution/parse.ts
  # 기대: 네 파일 전부 PROMPT_SECTION_KEYS.author / .institution 만(맨 SECTION_KEYS 잔여 0)
  npx vitest run --maxWorkers=4 tests/verify tests/classify/section-write.test.ts tests/classify/entity-description.test.ts
  # 기대: 전량 초록. 특히 저자·기관 parse 테스트의 `toEqual({ definition: null, usage: null })`가 그대로
  #       통과한다 — 통과가 곧 "검증기는 2절"의 증명이다(그 파일들은 손대지 않았다).
  ```
  빨갛다면 **T8이 아니라 T1의 배선이 깨진 것이다** — 고치지 말고 보고한다(그 네 파일은 이 태스크의
  Files 밖이다). 커밋 없음.

- [ ] **Step 6: related 절의 재료 — 같은 논문을 공유하는 개념**

  실패 테스트 `tests/classify/enrich-neighbors.test.ts`(신설):
  ```ts
  /**
   * TDD tests: classify/enrich-neighbors.ts (절 보강 related 절의 후보)
   *
   * 프롬프트가 "관련 개념"을 쓰려면 **내 서재에 실제로 있는 개념 slug**를 알아야 한다 — 모르면 LLM이
   * 그럴듯한 slug를 지어내고(벤치마크 links의 "추측 URL 금지"와 같은 실패형), 그 링크는 화면에서
   * 눌리는 순간까지 아무도 검증하지 않는다. 후보의 정의는 **같은 논문에 함께 걸린 개념**이다(임베딩
   * 이웃은 개념 페이지(T9)의 것 — 프롬프트가 Ollama에 의존하지 않게 한다).
   */
  import { describe, it, expect } from "vitest";
  import { createTestDb, type TestDb } from "../helpers/db";
  import { papers, methods, paperMethods } from "@/db/schema";
  import { collectRelatedConcepts, RELATED_CANDIDATE_MAX } from "@/classify/enrich-neighbors";

  async function seedPaper(db: TestDb, title: string): Promise<string> {
    const [p] = await db.insert(papers).values({ title }).returning();
    return p.id;
  }
  async function seedMethod(db: TestDb, slug: string, over: { status?: "active" | "merged" } = {}) {
    const [m] = await db.insert(methods)
      .values({ name: slug.toUpperCase(), slug, status: over.status ?? "active" }).returning();
    return m.id;
  }
  const link = (db: TestDb, paperId: string, methodId: string) =>
    db.insert(paperMethods).values({ paperId, methodId });

  describe("collectRelatedConcepts", () => {
    it("같은 논문에 함께 걸린 개념을 공유 편수 내림차순으로 준다 — 자기 자신은 뺀다", async () => {
      const db = await createTestDb();
      const [p1, p2] = [await seedPaper(db, "p1"), await seedPaper(db, "p2")];
      const self = await seedMethod(db, "flash-attention");
      const near = await seedMethod(db, "paged-attention");
      const far = await seedMethod(db, "rope");
      for (const p of [p1, p2]) { await link(db, p, self); await link(db, p, near); }
      await link(db, p1, far);

      expect(await collectRelatedConcepts(db, { kind: "method", id: self }, [p1, p2])).toEqual([
        { slug: "paged-attention", name: "PAGED-ATTENTION", sharedPapers: 2 },
        { slug: "rope", name: "ROPE", sharedPapers: 1 },
      ]);
    });

    it("🔴 보여주지 않은 논문의 개념은 후보가 아니다 — 상한(capEnrichTarget)과 같은 집합을 본다", async () => {
      const db = await createTestDb();
      const [shown, hidden] = [await seedPaper(db, "shown"), await seedPaper(db, "hidden")];
      const self = await seedMethod(db, "softmax");
      const other = await seedMethod(db, "gelu");
      await link(db, shown, self);
      await link(db, hidden, other);

      expect(await collectRelatedConcepts(db, { kind: "method", id: self }, [shown])).toEqual([]);
    });

    it("active가 아닌 개념(병합·폐기된 죽은 slug)은 후보가 아니다", async () => {
      const db = await createTestDb();
      const p = await seedPaper(db, "p");
      const self = await seedMethod(db, "mla");
      const dead = await seedMethod(db, "multi-latent-attention", { status: "merged" });
      await link(db, p, self);
      await link(db, p, dead);

      expect(await collectRelatedConcepts(db, { kind: "method", id: self }, [p])).toEqual([]);
    });

    it("분야·벤치마크 대상이면 자기 제외가 없다 — id 공간이 다르다(개념만 후보다)", async () => {
      const db = await createTestDb();
      const p = await seedPaper(db, "p");
      const m = await seedMethod(db, "attention");
      await link(db, p, m);

      const out = await collectRelatedConcepts(db, { kind: "task", id: m }, [p]); // id가 우연히 같아도
      expect(out.map((r) => r.slug)).toEqual(["attention"]);
    });

    it("논문 0편이면 조회 없이 빈 배열 · 상한은 RELATED_CANDIDATE_MAX(동수는 slug 오름차순)", async () => {
      const db = await createTestDb();
      expect(
        await collectRelatedConcepts(db, { kind: "method", id: "11111111-1111-1111-1111-111111111111" }, []),
      ).toEqual([]);

      const p = await seedPaper(db, "p");
      const self = await seedMethod(db, "self");
      await link(db, p, self);
      for (let i = 0; i < RELATED_CANDIDATE_MAX + 3; i++)
        await link(db, p, await seedMethod(db, `n-${String(i).padStart(2, "0")}`));

      const out = await collectRelatedConcepts(db, { kind: "method", id: self }, [p]);
      expect(out).toHaveLength(RELATED_CANDIDATE_MAX);
      expect(out.map((r) => r.slug)).toEqual(
        Array.from({ length: RELATED_CANDIDATE_MAX }, (_, i) => `n-${String(i).padStart(2, "0")}`),
      );
    });
  });
  ```
  실행 → 실패 확인: `npx vitest run --maxWorkers=4 tests/classify/enrich-neighbors.test.ts` → `Failed to load url /src/classify/enrich-neighbors.ts`.

  최소 구현 `src/classify/enrich-neighbors.ts`:
  ```ts
  /**
   * 절 보강 `related` 절의 재료 — 이 엔티티와 **같은 논문에 함께 걸린 개념**(스펙 §4 ②).
   *
   * 왜 필요한가: `related` 절의 계약은 "내 서재에 있는 개념 slug로만 가리킨다"인데, 프롬프트가 그
   * 목록을 주지 않으면 LLM은 자기가 아는 개념 이름으로 slug를 **지어낸다**(벤치마크 links의 "추측 URL
   * 금지"와 같은 실패형 — prompts.ts ENRICH_BENCHMARK_LINKS_RULE). 후보 목록이 그 자리의 유일한 방어다.
   *
   * 왜 임베딩이 아닌가: 개념 임베딩(method_embeddings·mxbai)은 큐레이터와 개념 페이지의 것이다(스펙
   * §3.1·§4 ⑤). 프롬프트가 그쪽을 쓰면 절 보강이 러너의 `claude -p` 말고 **두 번째 외부 의존**(Ollama)을
   * 갖게 되고, 임베딩이 아직 없는 신생 개념에서 후보가 빈손이 된다. 공유 논문은 링크 표만 보면 되고
   * (결정론·추가 의존 0), "같은 논문에 함께 나온다"는 관계 자체가 '차이를 말할 값어치'의 1차 근사다.
   * 페이지(T9)가 임베딩 이웃을 유사도와 함께 따로 보여주므로 두 정의가 갈린다는 사실도 화면에 드러난다
   * — 타입 이름도 갈라 둔다(여기 NeighborConcept · 임베딩 쪽 EmbeddingNeighbor, 코디네이터 R18).
   *
   * 형제: 같은 호출자(runEnrich)가 부르는 발췌 수집은 enrich-excerpts.ts다 — **논문 집합을 호출자가
   * 정해 넘긴다**는 규율도 거기서 그대로 가져왔다(상한에 걸린 회차에 LLM이 못 본 논문의 개념을
   * 후보로 세우지 않는다). 집계 쿼리의 형태는 verify/author/prompt.ts의 "서재 공저자 상위 5"와 같다
   * (count(*)::int · groupBy · desc(count) → asc(name) · limit).
   */
  import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
  import { methods, paperMethods } from "@/db/schema";
  import type { Db } from "@/db/client";
  import type { EntityKind } from "./entity-description";

  /** 프롬프트에 싣는 후보 수 상한. 12는 한 줄이 ≈40자라 ≈500자 — 발췌(최대 80편 × 400자) 옆에서
   *  무시할 수 있는 크기이고, 이보다 길면 LLM이 목록을 그대로 옮겨 적는 나열 절이 된다. */
  export const RELATED_CANDIDATE_MAX = 12;

  /** 후보 한 줄. `sharedPapers`는 **이번 회차에 보여준 논문 안에서의** 공유 편수다(전체 공유 수가
   *  아니다 — 상한 회차에 프롬프트가 자기가 못 본 논문을 근거로 말하지 않게 한다). */
  export type NeighborConcept = { slug: string; name: string; sharedPapers: number };

  export async function collectRelatedConcepts(
    db: Db,
    entity: { kind: EntityKind; id: string },
    paperIds: readonly string[],
    max: number = RELATED_CANDIDATE_MAX,
  ): Promise<NeighborConcept[]> {
    // 빈 배열 가드는 왕복 1회를 아낀다(loadEntitySections의 같은 가드와 같은 이유 — inArray가 빈 배열에
    // `false`를 내므로 결과는 같지만 커넥션은 잡는다).
    if (paperIds.length === 0) return [];
    return db
      .select({
        slug: methods.slug,
        name: methods.name,
        // bigint는 드라이버가 문자열로 준다 — ::int 캐스트가 숫자를 보장한다(같은 파일 형제 쿼리 관례).
        sharedPapers: sql<number>`count(*)::int`,
      })
      .from(paperMethods)
      .innerJoin(methods, eq(methods.id, paperMethods.methodId))
      .where(
        and(
          inArray(paperMethods.paperId, [...paperIds]),
          // 죽은 slug(merged·discarded)를 후보로 주면 LLM이 리다이렉트되는 개념을 가리킨다 —
          // 시스템 패키지의 개념 어휘가 active만인 것과 같은 판단(context-package.ts).
          eq(methods.status, "active"),
          // 자기 자신 제외는 **개념 대상일 때만**이다: 분야·벤치마크의 id는 다른 테이블의 것이라
          // methods.id와 같을 수 없고, 같은 값이 우연히 와도 그 개념은 정당한 후보다.
          ...(entity.kind === "method" ? [ne(methods.id, entity.id)] : []),
        ),
      )
      .groupBy(methods.id, methods.slug, methods.name)
      // 공유 편수 내림차순 → slug 오름차순(동수의 결정론 — 같은 DB가 같은 프롬프트를 내야 한다).
      .orderBy(desc(sql`count(*)`), asc(methods.slug))
      .limit(max);
  }
  ```
  재실행 → 통과.
  ```bash
  git add src/classify/enrich-neighbors.ts tests/classify/enrich-neighbors.test.ts
  git commit -F .git/COMMIT_MSG.txt
  ```
  ```
  feat(classify): related 절 후보 수집 — 같은 논문을 공유하는 active 개념 상위 12

  프롬프트가 후보 목록을 주지 않으면 LLM이 slug를 지어내고, 그 링크는 화면에서 눌리는 순간까지
  아무도 검증하지 않는다. 임베딩이 아니라 공유 논문인 이유는 헤더에(외부 의존 0·신생 개념 포함).

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

- [ ] **Step 7: 프롬프트 본문 — history의 근거 예외 · 관련 개념 후보 블록**

  실패 테스트 `tests/notes/prompts.test.ts` — Step 4가 만든 `describe("절 4개")` 끝에 네 건 추가.
  import 줄 `import { EXCERPT_CHARS, type Excerpt } from "@/classify/enrich-excerpts";` 아래에
  `import type { NeighborConcept } from "@/classify/enrich-neighbors";`를 더한다.
  ```ts
      it("🔴 history만 '근거는 셋뿐'의 예외이고, 예외에는 출처 표기가 붙는다", () => {
        const p = buildEnrichPrompt({ target: target(), excerpts: [] });
        expect(p).toContain("근거는 셋뿐이다"); // 기존 규칙은 그대로 산다
        expect(p).toContain("history 절만은");
        expect(p).toContain("출처를 못 적겠으면 그 문장은 쓰지 마라");
        expect(p).toContain("나머지 절은 예외 없이 셋뿐이다");
      });

      it("related는 후보 목록의 slug만 쓰게 하고, 후보를 목록으로 싣는다", () => {
        const related: NeighborConcept[] = [
          { slug: "paged-attention", name: "PagedAttention", sharedPapers: 3 },
          { slug: "rope", name: "RoPE", sharedPapers: 1 },
        ];
        const p = buildEnrichPrompt({ target: target(), excerpts: [], related });
        expect(p).toContain("# 관련 개념 후보");
        expect(p).toContain("- paged-attention (PagedAttention) — 논문 3편 공유");
        expect(p).toContain("- rope (RoPE) — 논문 1편 공유");
        expect(p).toContain("목록에 있는 slug만");
        expect(p).toContain("새로 만들어 붙이지 마라");
      });

      it("후보가 없으면 그 사실을 말하고 no_change가 답이라고 알려 준다(빈손을 감추지 않는다)", () => {
        const p = buildEnrichPrompt({ target: target(), excerpts: [] });
        expect(p).toContain("(없음 — 같은 논문을 공유하는 개념이 없다");
        expect(p).toContain("related 절은 no_change가 맞는 답이다");
      });

      it("후보 목록은 프롬프트 재료일 뿐 — 발췌 규칙·no_change 허가는 그대로다", () => {
        const p = buildEnrichPrompt({
          target: target(), excerpts: [], related: [{ slug: "x", name: "X", sharedPapers: 1 }],
        });
        expect(p).toContain("정상적이고 흔한 답이다");
        expect(p).toContain("길이를 채우려 하지 마라");
      });
  ```
  실행 → 실패 확인: `npx vitest run --maxWorkers=4 tests/notes/prompts.test.ts` → `expected '…' to contain "history 절만은"` 계열 3건(네 번째는 이미 초록 — 회귀 핀이다).

  구현 `src/notes/prompts.ts`:

  ① import — `import { EXCERPT_CHARS, type Excerpt } from "@/classify/enrich-excerpts";` 아래에
  `import type { NeighborConcept } from "@/classify/enrich-neighbors";`. (타입 전용이라 순환 없음:
  enrich-neighbors는 이 파일을 import하지 않는다 — enrich-excerpts와 같은 관계.)

  ② `ENRICH_EXCERPT_RULE`(앵커: `const ENRICH_EXCERPT_RULE =`) 정의 **뒤**에 두 규칙 추가:
  ```ts
  // history 절은 이 프롬프트에서 **유일하게** "근거는 셋뿐"을 깨는 자리다(스펙 §4 ②). 깨야 하는 이유:
  // 한 항목의 역사는 정의상 내 서재 밖에서 시작하고(처음 제안한 논문이 서재에 없는 것이 보통이다),
  // 서재 안 재료만으로 쓰면 "이 개념은 2024년에 이 논문에서 처음 봤다"는 서재 편향이 사실로 굳는다.
  // 대신 값을 치르게 한다 — **출처를 문장에 적지 못하면 쓰지 말 것**. 그 한 줄이 이 절과 백과사전
  // 날조를 가르는 유일한 장치다(벤치마크 links의 "확인한 URL만" 규율과 같은 형태).
  const ENRICH_HISTORY_RULE =
    "history 절만은 위 \"근거는 셋뿐\" 규칙의 **예외**다 — 이 항목이 처음 나온 때부터 최근 변형까지의 흐름은 서재 밖 지식으로 써도 된다. " +
    "대신 그 문장에는 어디서 온 말인지를(논문 제목·연도·만든 곳) 본문에 함께 적어라 — 출처를 못 적겠으면 그 문장은 쓰지 마라. " +
    "확실하지 않은 연도·순서를 단정하지 말고, 쓸 것이 없으면 no_change다. 나머지 절은 예외 없이 셋뿐이다.";

  // related 절의 위험은 history와 정반대다 — 여기서 LLM이 지어내는 것은 사실이 아니라 **slug**다.
  // 그럴듯한 slug(`rotary-embedding`)는 화면에서 눌리는 순간까지 아무도 검증하지 않고, 누르면 없는
  // 페이지로 간다. 그래서 어휘를 프롬프트가 닫아 준다(아래 "관련 개념 후보" 블록이 그 목록이다).
  const ENRICH_RELATED_RULE =
    "related 절에서 다른 개념을 가리킬 때는 아래 \"관련 개념 후보\" 목록에 있는 slug만 쓴다 — 목록에 없는 개념을 새로 만들어 붙이지 마라(내 서재에 없는 곳을 가리키는 링크가 된다). " +
    "각 항목은 무엇이 비슷하고 무엇이 다른지를 한 줄로 밝혀라 — 이름만 늘어놓은 절은 쓸모가 없다. " +
    "후보가 없거나 차이를 말할 근거가 없으면 no_change다.";
  ```

  ③ `buildEnrichPrompt` 시그니처에 선택 인자 추가(앵커: `  excerpts: readonly Excerpt[];`가 있는 입력
  타입 리터럴과 그 아래 `const { target, excerpts } = input;`):
  ```ts
    excerpts: readonly Excerpt[];
    /** related 절의 후보(classify/enrich-neighbors.ts). 기본값 []는 "후보를 못 모았다"가 아니라
     *  "이 호출자는 그 재료를 안 준다"이고, 프롬프트는 두 경우를 같게 말한다(없으면 no_change). */
    related?: readonly NeighborConcept[];
  }): string {
    const { target, excerpts, related = [] } = input;
  ```

  ④ `excerptBlock` 정의 **뒤**에 추가:
  ```ts
    // 후보 블록은 related 절을 **묻는 kind에서만** 실린다 — 묻지 않는 절의 재료를 싣는 것은 토큰
    // 낭비이자 "이것도 답하라"는 잘못된 신호다(잠긴 절을 출력 형식에서 빼는 것과 같은 규율).
    const wantsRelated = askKeys.includes("related");
    const relatedBlock =
      related.length === 0
        ? "(없음 — 같은 논문을 공유하는 개념이 없다. related 절은 no_change가 맞는 답이다.)"
        : related.map((r) => `- ${r.slug} (${r.name}) — 논문 ${r.sharedPapers}편 공유`).join("\n");
  ```

  ⑤ 마지막 `return [...]` 배열의 규칙 나열(앵커: `    ENRICH_EXCERPT_RULE,`)을 이렇게 바꾼다:
  ```ts
      ENRICH_EXCERPT_RULE,
      ...(askKeys.includes("history") ? [ENRICH_HISTORY_RULE] : []),
      ...(wantsRelated ? [ENRICH_RELATED_RULE] : []),
      ...(isBenchmark ? [ENRICH_BENCHMARK_LINKS_RULE] : []),
  ```
  그리고 `# 발췌 …` 원소(앵커: `` `# 발췌 ${excerpts.length}건 — 이 ${noun}에 링크된 논문의 노트에서\n${excerptBlock}`, ``) **뒤**, 마지막 한 줄 **앞**에:
  ```ts
      // 명사를 "이 항목"으로 두는 이유는 이 파일의 규칙 문장들과 같다 — `개념`·`분야`는 받침이 갈려
      // 조사가 두 벌이 된다(`이 개념과`/`이 분야와`). 어느 항목인지는 위 `# 개념:` 헤더가 이미 밝힌다.
      ...(wantsRelated
        ? [`# 관련 개념 후보 — 내 서재에서 이 항목과 같은 논문에 함께 걸린 개념 ${related.length}개\n${relatedBlock}`]
        : []),
  ```

  ⑥ 함수 도크의 벤치마크 변형 문단 뒤에 추가:
  ```
   * 절 4개(개념 층 T8 · 스펙 §4): 묻는 절은 `PROMPT_SECTION_KEYS[kind]`가 정한다 — 절 보강 세 kind는
   * definition·history·usage·related 넷이고, history는 "근거는 셋뿐"의 **유일한 예외**(출처 표기 강제),
   * related는 후보 목록 밖 slug를 금지한다(목록은 호출자가 넘기는 `related` — classify/enrich-neighbors.ts).
   * 두 규칙과 후보 블록은 그 절을 **묻는 회차에만** 실린다(askKeys 파생) — 저자·기관 검증기는 이 함수를
   * 쓰지 않지만, 앞으로 2절만 묻는 주기 kind가 생겨도 규칙이 새지 않는다.
  ```
  재실행 → `tests/notes/prompts.test.ts` 전량 통과.
  ```bash
  git add src/notes/prompts.ts tests/notes/prompts.test.ts
  git commit -F .git/COMMIT_MSG.txt
  ```
  ```
  feat(notes): 절 보강 프롬프트의 history 출처 표기 예외·related 후보 slug 폐쇄

  history는 "근거는 셋뿐"의 유일한 예외다(서재 편향이 사실로 굳는 것을 막되, 출처를 못 적으면 쓰지
  말 것). related는 반대로 어휘를 닫는다 — 후보 목록 밖 slug는 없는 페이지를 가리키는 링크가 된다.
  두 규칙 다 그 절을 묻는 회차에만 실린다(askKeys 파생).

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

- [ ] **Step 8: 러너 배선 — 후보를 프롬프트까지 실제로 나른다**

  실패 테스트 `tests/notes/run-enrich.test.ts`의 `describe("runEnrich — 상한→발췌→프롬프트→인입 배선")`
  끝에 추가(파일 상단 `@/db/schema` import에 `methods`·`paperMethods`가 이미 있다 — 없으면 합류시킨다):
  ```ts
    // 🔴 계산만 하고 안 쓰는 무력화가 걸려야 하는 자리(상한 테스트와 같은 형태). 후보를 모아 놓고
    // 프롬프트에 안 실으면 related 절은 slug를 지어낼 수밖에 없고, 그 실패는 화면에서만 보인다.
    it("🔴 같은 논문에 걸린 다른 개념이 프롬프트의 후보 목록에 실린다 — 보여준 논문 집합에서만", async () => {
      const db = await createTestDb();
      const c = await seedConcept(db, "softmax", 3);
      const [other] = await db.insert(methods).values({ name: "GELU", slug: "gelu" }).returning();
      await db.insert(paperMethods).values({ paperId: c.paperIds[0], methodId: other.id });
      const [hiddenOnly] = await db.insert(methods).values({ name: "HIDDEN", slug: "hidden-only" }).returning();
      await db.insert(paperMethods).values({ paperId: c.paperIds[2], methodId: hiddenOnly.id });
      const llm = recorder();

      // 후보가 여럿이므로 slug로 집어 온다(onlyTarget은 랭킹 1위를 준다 — 여기선 의도를 명시한다).
      const [target] = (await selectEnrichTargets(db, 10)).filter((t) => t.slug === "softmax");
      expect(target).toBeDefined();

      await runEnrich(db, target, { callLlm: llm.call, maxPapers: 2 }); // 논문 1·2만 보여준다

      expect(llm.prompts[0]).toContain("# 관련 개념 후보");
      expect(llm.prompts[0]).toContain("- gelu (GELU) — 논문 1편 공유");
      expect(llm.prompts[0]).not.toContain("hidden-only"); // 안 보여준 논문의 개념은 후보가 아니다
      expect(llm.prompts[0]).not.toContain("- softmax ("); // 자기 자신은 후보가 아니다
    });
  ```
  실행 → 실패 확인: `npx vitest run --maxWorkers=4 tests/notes/run-enrich.test.ts -t "관련 개념 후보"` → `expected '…' to contain "# 관련 개념 후보"`.

  구현 `src/notes/run-enrich.ts`:
  - import — `import { collectEnrichExcerpts } from "@/classify/enrich-excerpts";` 아래에
    `import { collectRelatedConcepts } from "@/classify/enrich-neighbors";`
  - `runEnrich` 본문(앵커: `  const capped = capEnrichTarget(target, deps.maxPapers ?? ENRICH_MAX_PAPERS);`):
  ```ts
    const capped = capEnrichTarget(target, deps.maxPapers ?? ENRICH_MAX_PAPERS);
    const excerpts = await collectEnrichExcerpts(db, capped.target, capped.shownPaperIds);
    // related 후보도 **보여준 논문 집합**에서만 모은다(발췌와 같은 집합) — 상한에 걸려 LLM이 못 본
    // 논문에서 길어 온 개념을 "같은 논문에 함께 나온다"고 말하면 프롬프트가 거짓말을 한다.
    const related = await collectRelatedConcepts(db, capped.target, capped.shownPaperIds);
    deps.log?.(enrichStartLine(target, capped, excerpts.length));
    const raw = deps.callLlm(
      buildEnrichPrompt({ target: capped.target, excerpts, related }),
      enrichAllowedTools(capped.target.kind),
    );
    return ingestEnrich(db, capped.target, raw);
  ```
  - 바로 위 ⚠ 도크(앵커: `` * ⚠ `capEnrichTarget`이 돌려준 `target`을 **그대로** 셋 다에 넘겨야 한다. ``)를
    "넷 다"로 고치고 나열에 후보를 더한다:
  ```
   * ⚠ `capEnrichTarget`이 돌려준 `target`·`shownPaperIds`를 **그대로** 넷 다에 넘겨야 한다(발췌·
   * 후보(collectRelatedConcepts)·프롬프트·인입). 하나라도 원본으로 되돌리면 그 회차는 조용히 틀린다:
   * 발췌·후보·프롬프트는 안 보여주기로 한 논문을 싣고(상한이 무의미), 인입은 기준선에 전량을 적어
   * LLM이 본 적 없는 논문을 "검토됨"으로 굳힌다.
  ```
  재실행 → 통과.
  ```bash
  git add src/notes/run-enrich.ts tests/notes/run-enrich.test.ts
  git commit -F .git/COMMIT_MSG.txt
  ```
  ```
  feat(notes): runEnrich가 related 후보를 보여준 논문 집합에서 모아 프롬프트에 싣는다

  상한에 걸려 LLM이 못 본 논문의 개념을 "같은 논문에 함께 나온다"고 말하면 프롬프트가 거짓말을 한다 —
  발췌와 같은 집합(shownPaperIds)을 쓰는 것이 그 자리의 계약이다.

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

- [ ] **Step 9: enrich 대상 정렬 `pending_first`**

  실패 테스트 `tests/classify/enrich-targets.test.ts` 맨 끝(빈 페이지 우선 describe 뒤)에 추가.
  `@/classify/enrich-targets` import 줄에 `pendingFirstRank, PENDING_LINK_THRESHOLD`를 합류시킨다
  (`ENRICH_SECTION_KEYS`는 Step 3에서 이미 들여왔다).
  ```ts
  // ── pending_first(개념 층 사이클 T8 · 스펙 §4 "enrich 트리거 보강") ────────────────
  // 자동 승인(T2)이 켜지면 **절 0개 개념이 상시로 태어난다** — 인박스 승인이라는 사람 손을 거치지
  // 않으므로 유입이 예전 같지 않다. 그 페이지들은 논문 1~2편이라 "새 논문 수 내림차순"에서 늘 뒤에
  // 서고, 링크가 3편에 도달해 "이제 쓸 말이 생긴" 개념도 마찬가지다. 그래서 큐 **안의** 첫 키를
  // 셋으로 나눈다: 0) 절 본문이 하나도 없다 1) 링크 3편 이상인데 마지막 검토는 3편 미만이었다
  // 2) 나머지(기존 주기 — 새 논문·버전 조건이 데려온 후보).
  //
  // ⚠ 이 등급은 `ordered()` 안, 즉 **큐 내부**에만 들어간다. 세 등급을 큐 위에 얹으면 신선/재검토
  // 교대(버전 백로그 굶기지 않기)가 무너진다 — 빈 페이지 우선이 같은 이유로 큐 안에 사는 것과 같다.
  describe("rankEnrichTargets — pending_first", () => {
    const sec = (text: string): SectionRow => ({
      text, actor: "llm", lockedAt: null, updatedAt: new Date("2026-08-01T00:00:00Z"),
    });
    /** 절 본문이 있는 대상. linked = 현재 링크∧노트 편수, freshCount = 그중 마지막 검토 이후 붙은 편수. */
    const t = (
      slug: string, linked: number, freshCount: number,
      sections: EnrichTarget["sections"] = { definition: sec("본문") },
    ): EnrichTarget => ({
      kind: "method", id: `id-${slug}`, slug, name: slug, cwcDescription: "CWC", aliases: [], sections,
      newPaperIds: Array.from({ length: freshCount }, (_, i) => `n${i}`),
      baselinePaperIds: Array.from({ length: linked }, (_, i) => `p${i}`),
    });

    it("등급 표 — 절 0개 0 · 링크 3편 도달 후 첫 검토 전 1 · 나머지 2", () => {
      expect(pendingFirstRank(t("a", 5, 5, {}))).toBe(0); // 절이 아예 없다
      expect(pendingFirstRank(t("b", 5, 5, { definition: sec("   ") }))).toBe(0); // 공백뿐 = 없는 것(hasContent)
      expect(pendingFirstRank(t("c", PENDING_LINK_THRESHOLD, PENDING_LINK_THRESHOLD))).toBe(1); // 검토 0편 < 3
      expect(pendingFirstRank(t("d", 4, 2))).toBe(1); // 검토 2편 < 3, 지금 4편
      expect(pendingFirstRank(t("e", 2, 2))).toBe(2); // 아직 3편이 아니다
      expect(pendingFirstRank(t("f", 10, 1))).toBe(2); // 이미 9편을 보고 쓴 절이다
    });

    it("🔴 절 0개가 새 논문 수로 지고 있어도 앞에 온다", () => {
      const out = rankEnrichTargets([t("has-sections", 40, 40), t("no-sections", 1, 1, {})], 10);
      expect(out.map((x) => x.slug)).toEqual(["no-sections", "has-sections"]);
    });

    it("🔴 3편에 막 도달한 개념이 새 논문 수로 지고 있어도 기존 주기보다 앞에 온다", () => {
      const out = rankEnrichTargets([t("routine", 20, 9), t("just-hit-3", 3, 3)], 10);
      expect(out.map((x) => x.slug)).toEqual(["just-hit-3", "routine"]);
    });

    it("등급이 같으면 기존 키가 그대로 정한다(빈 페이지 → 새 논문 수 → slug)", () => {
      // 세 종 다 등급 1(링크 ≥3·검토 <3)이고 빈 페이지가 아니다 → 새 논문 수 동수(3) → slug 오름차순.
      const out = rankEnrichTargets([t("zeta", 3, 3), t("alpha", 3, 3), t("more", 4, 3)], 10);
      expect(out.map((x) => x.slug)).toEqual(["alpha", "more", "zeta"]);
    });

    it("등급은 큐 안에서만 갈린다 — 재검토 큐의 절 0개가 신선 큐를 앞지르지 않는다", () => {
      const stale = { ...t("stale-empty", 5, 0, {}) };
      const out = rankEnrichTargets([stale, t("fresh-routine", 20, 9)], 10);
      expect(out.map((x) => x.slug)).toEqual(["fresh-routine", "stale-empty"]);
    });
  });
  ```
  실행 → 실패 확인: `npx vitest run --maxWorkers=4 tests/classify/enrich-targets.test.ts` → `SyntaxError: … does not provide an export named 'pendingFirstRank'`.

  구현 `src/classify/enrich-targets.ts` — `isEmptyPage`(앵커: `function isEmptyPage(`) **뒤**에 추가:
  ```ts
  /**
   * `pending_first`의 문턱(스펙 §4 "링크가 3편에 도달하면 다음 배치 틱 대상 우선"). 3인 이유: 1~2편은
   * 발췌가 한두 조각이라 LLM이 쓸 수 있는 말이 "이 논문에서 이렇게 쓰였다"까지이고, 3편부터 절이
   * 개념을 설명하기 시작한다(실측: 논문 1편 개념 27종이 대부분 no_change로 끝난다).
   */
  export const PENDING_LINK_THRESHOLD = 3;

  /**
   * 큐 안의 첫 정렬 키 — 0(보강을 아직 한 번도 못 받은 페이지) · 1(쓸 말이 막 생긴 페이지) · 2(기존 주기).
   *
   * 자동 승인(스펙 §2)이 켜지면 절 0개 개념이 **상시로** 태어난다 — 사람의 인박스 승인을 안 거치므로
   * 유입이 끊기지 않는다. 그런 페이지가 기존 첫 키(빈 페이지 우선)에 걸리는 것은 CWC 원문까지 없을
   * 때뿐이고, CWC 원문이 있는 개념(cwc 144종)은 "절은 0개인데 빈 페이지는 아닌" 상태로 새 논문 수
   * 내림차순 맨 뒤에 선다. 등급 0이 그 자리를 메운다(빈 페이지는 등급 0의 부분집합이라 빈 페이지 키가
   * 둘째로 내려가도 기존 결정 2026-08-05은 그대로 산다).
   *
   * 등급 1의 판정은 **두 배열의 차**다: `baselinePaperIds`(현재 링크∧노트) − `newPaperIds`(아직 안 본 것)
   * = 마지막 검토가 실제로 본 편수. 지금은 3편 이상인데 그때는 3편 미만이었다면 "3편에 도달한 뒤 아직
   * 절을 갱신하지 않았다"가 참이다. 시각(timestamp) 없이 판정할 수 있는 것이 이 형태의 값어치다 —
   * paper_methods에 시각 컬럼이 없다는 이 파일 머리주석의 제약과 같은 우회다.
   *
   * 잣대는 `hasContent`(공백뿐 = 없음) 하나로 화면·프롬프트·빈 페이지 판정과 맞춘다. 절 키는
   * `SECTION_KEYS`(저장소에 실재할 수 있는 절 전량)다 — 오늘은 `ENRICH_SECTION_KEYS`와 같은 값이지만,
   * 앞으로 둘이 갈려도 "저장소에 남아 있는 절이 하나라도 있으면 보여줄 것이 있는 페이지"라는 판정이
   * 더 정직하다(묻지 않는 절의 본문도 화면에는 보인다 — 빈 페이지 판정의 잠긴 절 처리와 같은 이유).
   */
  export function pendingFirstRank(
    t: Pick<EnrichTarget, "sections" | "newPaperIds" | "baselinePaperIds">,
  ): 0 | 1 | 2 {
    if (!SECTION_KEYS.some((key) => hasContent(t.sections[key]?.text))) return 0;
    const reviewed = t.baselinePaperIds.length - t.newPaperIds.length;
    return t.baselinePaperIds.length >= PENDING_LINK_THRESHOLD && reviewed < PENDING_LINK_THRESHOLD ? 1 : 2;
  }
  ```
  `ordered()`의 sort 비교식 첫 줄로 합류(앵커: `        Number(isEmptyPage(b)) - Number(isEmptyPage(a)) ||`):
  ```ts
      .sort(
        (a, b) =>
          pendingFirstRank(a) - pendingFirstRank(b) ||
          Number(isEmptyPage(b)) - Number(isEmptyPage(a)) ||
          b.newPaperIds.length - a.newPaperIds.length ||
          byCodeUnit(a.slug, b.slug) ||
          byCodeUnit(a.kind, b.kind),
      );
  ```
  `ordered()` 도크의 첫 줄(앵커: ` * 한 큐 안의 순서: 빈 페이지 먼저 → 새 논문 수 내림차순 → slug 오름차순 → kind 오름차순.`)을 고친다:
  ```
   * 한 큐 안의 순서: pending_first 등급 → 빈 페이지 먼저 → 새 논문 수 내림차순 → slug → kind 오름차순.
  ```
  그리고 그 도크 끝에 한 줄 추가:
  ```
   * 주기 재보강(스펙 §4 "1주")은 여기가 아니라 러너 배치 틱(note-runner-loop.ts `drain_batch`)과
   * 게이트의 버전 조건이 담당한다 — 이 등급은 **그 회차 안의 순서**만 바꾼다(대상 자격은 무변).
  ```

  재실행 → `tests/classify/enrich-targets.test.ts` 전량 통과. 기존 블록이 왜 안 깨지는지(확인 근거):
  - "순수 순위 함수"·"두 큐 번갈아"·"빈 페이지 우선"의 시드는 대부분 `sections: {}`라 **전부 등급 0** —
    동률이면 기존 키가 그대로 정한다.
  - 절 본문이 있는 두 건("절 본문이 있으면 빈 페이지가 아니다"의 `has-section`, "잠긴 절이라도 본문이
    있으면"의 `locked-full`)은 등급 1이고 상대가 등급 0(`empty`)이라 **기대 순서와 같은 방향**이다.

  ```bash
  git add src/classify/enrich-targets.ts tests/classify/enrich-targets.test.ts
  git commit -F .git/COMMIT_MSG.txt
  ```
  ```
  feat(classify): enrich 대상 정렬에 pending_first — 절 0개·링크 3편 도달 개념을 큐 앞으로

  자동 승인이 켜지면 절 0개 개념이 상시로 태어나는데, 논문 1~2편이라 새 논문 수 내림차순에서 늘
  뒤에 선다. 등급은 큐 **안**에만 들어간다 — 큐 위에 얹으면 신선/재검토 교대가 무너진다.

  Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
  ```

- [ ] **Step 10: 관련 파일 전량 + 타입 검증**

  ```bash
  npx vitest run --maxWorkers=4 tests/classify/entity-kind-tables.test.ts tests/notes/prompts.test.ts tests/notes/enrich-parse.test.ts tests/notes/ingest-enrich.test.ts tests/notes/run-enrich.test.ts tests/notes/types.test.ts tests/notes/stage-names.test.ts tests/classify/enrich-targets.test.ts tests/classify/enrich-excerpts.test.ts tests/classify/enrich-neighbors.test.ts tests/classify/section-write.test.ts tests/classify/entity-description.test.ts tests/verify tests/home/entity-labels.test.ts tests/api
  npx tsc --noEmit
  ```
  둘 다 초록이어야 한다. `tsc`가 빨갛다면 가장 흔한 자리 셋: ① `EnrichOutput`이 Partial이 되어
  `out.definition`을 곧바로 쓰는 새 소비처(없어야 정상 — 있으면 `PROMPT_SECTION_KEYS`를 거치게 고친다)
  ② `Record<SectionKey, …>` 표에서 빠진 절 키(T1 범위) ③ `src/app/api/entity-sections/logic.ts`의
  화이트리스트(`SECTION_KEYS` 그대로라 컴파일은 통과 — **의도된 현행 유지**, 아래 리스크 참조).
  `tests/notes/stage-names.test.ts`는 이름 트립와이어다 — 이 태스크가 새로 만든 이름(`enrich-neighbors`·
  `NeighborConcept`·`pendingFirstRank`)에 `PASS_D_` 접두가 없음을 여기서 확인한다.

  마지막으로 전량 1회:
  ```bash
  npx vitest run --maxWorkers=4
  ```
  커밋 없음(검증 스텝). 실패가 남으면 그 파일을 고치고 해당 스텝의 커밋에 이어 붙인다.

---

#### 계약에서 벗어난 점·리스크(코디네이터 확인용)

- **skeleton T8에 없던 이름을 하나 만들었다**: `@/classify/enrich-neighbors`의 `collectRelatedConcepts`·`NeighborConcept`·`RELATED_CANDIDATE_MAX`. related 절의 slug 폐쇄에 필요하고, T9(개념 페이지)가 "이 개념과 자주 함께 나오는 개념"을 보여줄 때 재사용할 수 있다. 반면 이전 초안이 만들려던 `ENRICH_SECTION_ENABLED`·`enrichSectionKeys`(`@/notes/types`)는 **만들지 않는다** — 절 키 게이트의 단일 원천은 T1의 `src/classify/entity-kind-tables.ts`다(R6·R12).
- **`buildEnrichPrompt` 시그니처가 넓어졌다**(`related?`). 선택 인자라 기존 호출부(테스트 포함)는 컴파일이 깨지지 않지만, 생산 호출부는 `runEnrich` 하나뿐이라 실제로는 항상 채워진다.
- **`allSectionsLocked`는 소스 무변이다**(T1이 이미 `ENRICH_SECTION_KEYS.every(...)`로 배선했다). Step 4가 그 배열을 넓히는 순간 "전 절 잠김"의 뜻이 자동으로 4절 잠김이 되고, 게이트의 제외 판정도 따라온다 — 이 태스크는 그 배열을 쓰는 **테스트 시드만**(definition·usage 두 줄 → 전 절 루프) 고친다. 앞으로 "4절 중 2절만 묻는 주기 kind"가 생기면 `ENRICH_SECTION_KEYS`가 kind별로 갈려야 하고, 그때 이 함수는 kind를 인자로 받아야 한다(오늘은 세 kind가 한 벌을 공유해 필요 없다).
- **`ENRICH_SECTION_KEYS = SECTION_KEYS`로 두면 "새 절을 절 보강에도 물을 것인가"의 tsc 강제가 사라진다.** 의도한 값어치(절 어휘가 늘면 위키가 자동으로 그 절을 묻는다)와 맞바꾼 것이고, 남은 강제는 `PROFILE_SECTION_KEYS`(저자·기관은 늘 명시)와 라벨 표 `Record<SectionKey, string>` 5벌이다. 다음 kind·절 확장 사이클의 체크리스트가 그 자리를 짚어야 한다(T10 §2).
- **사용자 절 편집 API는 kind를 안 가린다**: `src/app/api/entity-sections/logic.ts`의 화이트리스트가 `SECTION_KEYS` 전수를 허용해 저자·기관 페이지에서도 history·related 절을 저장할 수 있다(프롬프트는 안 묻고 화면은 T9/T1의 렌더 규칙에 달렸다). 이번 범위 밖으로 두었다 — 막으려면 그 줄을 `PROMPT_SECTION_KEYS[entityKind]`로 좁히면 된다.
- **`ENRICH_PROMPT_VERSION` 상향의 비용이 이번 사이클에서 제일 크다**: 개념 255 + 분야 86 + 벤치마크 전량이 재검토 큐에 선다(회차 예산 `enrichLimitPerRun`에 따라 며칠~주 단위). 순서 가드상 A/B 큐가 비어 있을 때 올리는 것이 원칙인데(prompts.ts 주석), 이번 상향은 **절 어휘 변경이라 미룰 수 없다** — A/B 큐가 남아 있으면 그 회차의 절은 낡은 발췌로 쓰일 수 있고, 그 개념은 다음 새 논문이 붙을 때 다시 온다.
- **프롬프트와 페이지의 "관련 개념"이 서로 다른 이웃 정의를 쓴다**(결정 2). 프롬프트는 공유 논문, 페이지(T9)는 임베딩 유사도다. 타입 이름을 갈라 두었고(R18) 화면이 유사도를 표기하므로 사용자에게도 갈린 채 보이지만, 두 목록이 겹치지 않는 개념이 나올 수 있다 — 그때 절 본문이 가리키는 slug가 페이지의 "관련 개념 상위 5"에 없을 수 있다는 뜻이다(둘 다 유효한 링크다).

---

### Task 9: 개념 페이지 위키화 · /concepts 목록 · 그래프 개념 노드 배지 (화면·W)

스펙 §2.3(단일 논문 파생)·§3.3 뒷단(타임라인 병합·되돌리기 버튼)·§4(페이지 6블록 순서)의 화면 쪽 전부. T1(계보 컬럼·`method_revisions`·`method_embeddings`·4절 키)·T3(`/api/concepts/[id]/unlink`)·T4(`cosine`)·T6(`/api/concepts/[id]/revert`·`listProposals`)가 만든 데이터와 API를 **사람이 읽는 위키 한 벌**로 잇는다. 이 태스크가 끝나면 개념 페이지가 "헤더 → 절 4개 → 계보 → 사용 타임라인 → 관련 개념 → 변경 이력(되돌리기)"이 되고, 병합된 개념 URL은 흡수한 쪽으로 리다이렉트되며, `/concepts` 목록이 1편 개념까지 보여 준다.

> **제약(공통 브리프 요약 — 재기재):** `claude -p`·codex 실행 금지 · 실DB 쓰기 금지·마이그레이션 적용/생성 금지(0049는 T1 소유) · dev 서버 재시작 금지 · 실 네트워크 금지 · `.claude/`·`storage/`·`output/`·`.superpowers/` 커밋 금지 · `git add` 경로 지정(디렉터리 통째 금지) · 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`(`git commit -F .git/CM`, BOM 금지) · `docs/ARCHITECTURE.md` 무접촉(T10 소유) · 전량 vitest는 `--maxWorkers=4` · 기존 테스트 핀이 깨지면 **의도된 변경만** 갱신하고 이유를 커밋 메시지에.
>
> **완료 조건:** `npx tsc --noEmit` 0 오류 · `npx vitest run --maxWorkers=4` 전량 초록 · 커밋 8개(A~H, 각 커밋이 그 시점에 tsc 통과) · `grep -rn "도입 논문" src/app/concepts` 0건(계보 블록에 흡수) · 자리표시자 잔여 0.

**Files:**

- Create:
  - `src/curate/history.ts` — `TimelineRow`·`loadConceptTimeline`·`ConceptLineageInfo`·`loadConceptLineage`
  - `src/app/concepts/concept-header.tsx` — `ConceptHeader`(이름·별칭·편수·계보 한 줄·"이 논문에서만" 배지·지도 링크)
  - `src/app/concepts/concept-lineage-block.tsx` — `ConceptLineageBlock`(③ 계보 — 구 "도입 논문" 블록 흡수)
  - `src/app/concepts/concept-usage-timeline.tsx` — `ConceptUsageTimeline`(④ 사용 타임라인 + 자동 링크 빼기)
  - `src/app/concepts/related-concepts-block.tsx` — `RelatedConceptsBlock`(⑤ 관련 개념)
  - `src/app/concepts/concept-change-log.tsx` — `ConceptChangeLog`(⑥ 변경 이력)
  - `src/app/concepts/revert-button.tsx` — 클라 `RevertButton`
  - `src/app/concepts/unlink-auto-button.tsx` — 클라 `UnlinkAutoButton`
  - `src/app/concepts/concept-wiki.tsx` — `ConceptWiki`(①~⑥ 조립 · **동기** 서버 컴포넌트 = 블록 순서의 테스트 경계)
  - `src/app/concepts/concept-list-body.tsx` — `ConceptListBody`(목록 본문 · 필터 토글 · 제안 배지)
  - `src/graph/concept-hubs.ts` — 순수 `ConceptHub`·`CONCEPT_HUB_MAX`·`conceptHubsFromNodes`
  - 테스트: `tests/curate/history.test.ts` · `tests/curate/related-concepts.test.ts` · `tests/home/concept-blocks-render.test.tsx` · `tests/home/concept-list-render.test.tsx` · `tests/graph/concept-hubs.test.ts`
- Modify:
  - `src/curate/embed.ts`(T4 파일 — `EmbeddingNeighbor`·`loadRelatedConcepts` **추가만**, 기존 export 무변)
  - `src/classify/lens-queries.ts` — `conceptList`(:348-372 having 1편 + status active) · `ConceptUsageRow`(:375 `source` 추가) · `ConceptDetail`(:377-393 `aliases`·`status`·`mergedIntoSlug` 추가) · `conceptDetail`(:395-441 3줄)
  - `src/app/entity-labels.ts` — 파일 끝에 `CREATED_BY_LABEL`·`createdByLabel` 추가(T1이 같은 파일 위쪽 `SECTION_LABEL_BY_KIND`를 4키로 늘린다 — 충돌 없는 추가 자리)
  - `src/app/entity-sections-view.tsx` — 하드코딩 usage 절(:190-211)을 `SECTION_KEYS` 루프로 · `hideHistory` prop 1개
  - `src/app/concepts/[slug]/page.tsx` — 전량 재작성(로드 + redirect/notFound + `<ConceptWiki>`)
  - `src/app/concepts/page.tsx` — searchParams + `<ConceptListBody>`
  - `src/app/graph/graph3-client.tsx` — `conceptHubs` 메모(:931-937) · 허브 라벨·링 알파(:2364-2377)
- Test(수정): `tests/classify/lens-queries.test.ts`(conceptList 1편 핀 반전 · conceptDetail 신규 필드) · `tests/home/entity-sections-view-render.test.tsx`(4절 루프·hideHistory describe 추가 — 기존 5건은 무변)

**Interfaces:**

- Consumes:
  - T1 `@/db/schema`: `methods.createdBy`·`methods.createdReason`·`methods.firstPaperId`·`methods.mergedIntoId`·`methods.createdAt`(0049 신설 — 계보 "시각"과 §3.1 후보 (a) 술어가 같은 컬럼을 쓴다)·`methods.status`(`"active"|"pending"|"merged"|"discarded"`)·`methodRevisions`(id·methodId·action·status·actor·before·after·reason·evidence·revertedBy·createdAt)·`methodEmbeddings`(methodId·model·vector·textHash·updatedAt)·`SECTION_KEYS`(4키)
  - T1 `@/app/entity-labels`: `SECTION_LABEL_BY_KIND`(5 kind × 4키)
  - T4 `@/curate/embed`: `cosine(a, b)`
  - T6 `@/curate/proposals`: `listProposals(db)` · `POST /api/concepts/[id]/revert { revisionId }`(R7 가드 — `[id] ∈ { revision.methodId, revision.after.to }`, 그 밖은 400. D-T9-2)
  - T3: `POST /api/concepts/[id]/unlink { paperId }`
  - 기존: `loadEntityHistory`·`EntityHistoryView`(`@/classify/entity-history`) · `ACTION_LABEL`(`@/app/entity-labels`) · `loadEntitySections`·`loadCwcDescription`·`descriptionSourceLabel`·`hasContent`(`@/classify/entity-description`) · `conceptDetail`·`conceptList`(`@/classify/lens-queries`) · `EntitySectionsView` · `apiCall`(`@/app/entity-refresh-client`) · `withFrom`(`@/app/nav-back`) · `ENTITY_PAGE_HREF`(`@/app/entity-kind-ui`) · `fmtAbs`·`fmtDate`(`@/app/format-time`) · `t`·`tFull`(`@/app/terms`) · `LensTabs` · `CollectButton` · `ConceptMarkdown`
- Produces(skeleton Interfaces T9 계약 그대로):
  - `src/curate/history.ts`: `TimelineRow = { at: Date; kind: "section" | "curate"; label: string; actor: "llm" | "user"; reason: string | null; revisionId: string | null; revertable: boolean }` · `loadConceptTimeline(db, methodId, view?): Promise<TimelineRow[]>`(시간 내림차순) · `loadConceptLineage(db, methodId): Promise<ConceptLineageInfo>`
  - `src/curate/embed.ts`: `EmbeddingNeighbor = { id: string; slug: string; name: string; sim: number }`(**R18 — 이름 충돌 회피**: T8이 `@/classify/enrich-neighbors`에 공유 논문 기준 `NeighborConcept`를 둔다. "관련 개념"이라는 같은 말의 두 정의가 같은 이름을 쓰면 import 한 줄로 형상이 뒤바뀌므로, 임베딩 이웃 쪽은 `EmbeddingNeighbor`로 부른다) · `loadRelatedConcepts(db, methodId, limit?): Promise<EmbeddingNeighbor[]>`
  - `src/graph/concept-hubs.ts`: `conceptHubsFromNodes(nodes): ConceptHub[]`
- 계약 추가·판정(코디네이터 — 절 본문과 다르면 코디네이터 결정이 이긴다):
  - **D-T9-1 `loadConceptTimeline`의 세 번째 인자(선택)**: 계약은 `(db, methodId)`이고 그대로 호출된다. 페이지는 `EntitySectionsView`용으로 이미 `loadEntityHistory`를 부르므로, 그 스냅샷을 선택 3번째 인자로 넘겨 **이중 로드를 피한다**(`loadEntityHistory(db, kind, id, sections?)` 선례와 같은 판단). 안 넘기면 내부에서 읽는다 — 계약 소비처는 무변.
  - **D-T9-2 되돌리기 라우트의 `[id]`(코디네이터 R7·R20 문구)**: 클라 버튼은 **지금 보고 있는 개념의 id**로 `POST /api/concepts/{detail.methodId}/revert { revisionId }`를 부른다. 병합 원장 행의 `method_id`는 흡수된 `from` 쪽이라 **페이지 id와 다르다**(그 `from` 페이지는 `merged_into_id`로 리다이렉트돼 사라진다 — 병합 되돌리기를 누를 수 있는 화면은 흡수한 `to` 페이지뿐이다). T6 핸들러는 원장 행 **전체**를 읽어 `[id] === revision.methodId ∨ [id] === revision.after.to`면 통과시키고 그 밖에만 **400**을 낸다(R20). 즉 가드는 남되 둘째 가지가 병합을 살린다 — `methodId` 한 가지만 검사하면 `to` 페이지의 [되돌리기]가 항상 400이고, 가드를 아예 빼면 남의 개념 행을 아무 경로에서나 되돌릴 수 있다. T9는 이 계약의 **소비자**다: 버튼은 `detail.methodId`(= 병합의 `to`, 개명이면 그 행의 `methodId` 자신)를 경로에 쓰고 본문에 `revisionId`를 싣는다. 이 조합이 R7의 두 가지 중 하나에 반드시 걸린다(개명·분리·폐기는 첫째, 병합은 둘째).
  - **D-T9-3 `conceptList` 문턱 2 → 1**: "이 논문에서만" 필터·배지(§2.3)는 1편 개념이 목록에 있어야 성립한다. `having >= 2`를 `>= 1`로 낮추고 `status='active'`를 추가한다(merged·discarded 잔존 행 차단). 기존 핀 `tests/classify/lens-queries.test.ts:168` "1편 메서드는 제외"는 **의도된 반전**이라 같은 커밋에서 갱신한다. 페이지 문구 3곳("2편 이상")도 함께 바뀐다.
  - **D-T9-4 `loadRelatedConcepts`의 집**: skeleton File Structure에 `src/curate/related.ts`가 없다. `method_embeddings`와 `cosine`의 소유자가 `src/curate/embed.ts`이므로 **그 파일에 추가**한다(새 파일 없음). T4의 기존 export는 손대지 않는다.
  - **D-T9-5 `before`/`after` jsonb 독해 계약(코디네이터 R8·R19 형상)**: 원장 라벨이 읽는 키는 **`after.to`·`after.toName`(병합)과 `before.name`·`after.name`(개명) 네 개뿐**이다. R8이 못박은 정본 형상이 그 네 키를 보장한다 — merge applied `before={fromName, fromSlug, toName}`·`after={to, toName}` / merge proposed `after={to, toName}` / rename `before={name, aliases}`·`after={name, aliases}` / split proposed `after={into:[{name,paperIds}]}` / discard proposed `after={}`. **`after.mergedIntoId`는 금지 키라 어디서도 읽지 않는다**(R8). 폴백 사다리는 두 줄뿐이다: ① 병합의 **from 이름**은 원장 행의 `method_id`가 곧 from이므로 `methods` 실물 이름으로 읽는다(그 행은 status=merged로 남아 있어 이름이 산다) ② 병합의 **to 이름**은 `after.toName`이 없으면 `after.to`로 `methods`를 조회하고, 그것도 없으면 `methods.merged_into_id`(흡수 체인)로 한 번 더, 끝까지 없으면 `"(알 수 없음)"`. 개명은 `before.name`·`after.name`을 읽고 `after.name`이 없을 때만 실물 이름으로 폴백한다. T5의 `applyCurateDecision`이 형상에 키를 더 얹어도 라벨은 죽지 않는다(읽는 키만 읽는다).
  - **D-T9-6 `EntitySectionsView` 4절 루프**: 지금은 `definition`·`usage` 하드코딩이라 4절이 렌더되지 않는다(T8은 프롬프트·파서·정렬만 만진다). `SECTION_KEYS` 루프로 바꾼다 — 화면 순서 = 배열 순서, 빈 절은 `hasContent` 가드로 렌더 안 함. author·institution 페이지는 그 kind 프롬프트가 2절만 만들므로 **출력 바이트 불변**이다(빈 절 스킵).
  - **D-T9-7 `revertable`의 그룹 키 = `method_id`(코디네이터 R16)**: "되돌릴 수 있는 최신 applied 한 행"은 타임라인 **전체**가 아니라 **원장 행의 `method_id`별**로 센다 — T6 `revertMethodRevision`이 "더 최신 applied 행이 있나"를 `eq(methodRevisions.methodId, row.methodId)`로 같은 개념 안에서만 검사하기 때문이다(화면 술어와 API 술어의 그룹 키가 같아야 버튼과 응답이 일치한다). 타임라인 전체 기준으로 세면, 개념 둘을 흡수한 페이지에서 한쪽 `from`의 최신 행이 다른 쪽 `from`의 되돌릴 수 있는 행을 가려 T6이 200을 줄 행에 버튼이 안 선다(반대로 옛 행에 버튼이 서면 409 죽은 버튼이다). 그룹 안 규칙은 그대로다: 그 `method_id`의 최신 applied 행이 `merge|rename`이면 그 한 행만 `revertable=true`, `revert`면 그 그룹은 되돌릴 것이 없다(§3.3 — revert의 revert는 409). 절 행(`kind="section"`)은 언제나 false.

---

- [ ] **Step 0: 기준선 실측**

```bash
git branch --show-current            # 기대: 이 사이클 브랜치(master면 중단·보고)
git status --short                   # 타 세션 미커밋 변경 확인 — 그 파일은 건드리지 않는다
npx tsc --noEmit                     # 기대: 0 오류
npx vitest run --maxWorkers=4 2>&1 | tail -6   # T1~T8 반영된 전량 초록 — 실제 수 N0 기록
grep -n "SECTION_KEYS = " src/db/schema.ts            # 기대: 4키(T1) — 2키면 T1 미반영이므로 중단·보고
grep -n "methodRevisions\|methodEmbeddings\|createdBy\|createdAt" src/db/schema.ts | head -20
grep -n "as cosine\|export function cosine" src/curate/embed.ts  # 기대: 1줄 — T4는 src/embeddings/model.ts:20 cosineSimilarity를 `export { cosineSimilarity as cosine }`로 재수출한다(같은 계산을 두 벌 두지 않는다). 0줄이면 T4 미반영이므로 중단·보고
grep -n "export async function listProposals" src/curate/proposals.ts
ls src/app/api/concepts/*/revert src/app/api/concepts/*/unlink 2>&1   # T6·T3 라우트 존재 확인
```

- [ ] **Step 1: 실패 테스트 — `loadConceptTimeline` 병합·라벨·revertable**

`tests/curate/history.test.ts` 신설(디렉터리도 신설).

```ts
/**
 * 개념 페이지 "변경 이력"의 단일 원천(스펙 §3.3 끝 — 절 이력과 큐레이터 원장을 한 타임라인으로).
 *
 * 여기서 못박는 세 가지: ① 두 원천이 **시간 내림차순 한 줄**로 섞인다 ② 원장 라벨이 status·action의
 * 조합마다 다르다(applied 병합/개명 ↔ proposed ↔ dismissed ↔ reverted) ③ revertable은 **`method_id`별
 * 최신 applied merge|rename 한 행뿐**이다(§3.3 + R16 — T6 `revertMethodRevision`이 "더 최신 applied"를
 * `eq(methodRevisions.methodId, row.methodId)`로 재는 것과 **같은 그룹 키**). ③을 단언하지 않으면
 * 화면이 옛 행에도 [되돌리기]를 달아 T6가 409로 거절하는 죽은 버튼이 되거나, 반대로 개념 둘을 흡수한
 * 페이지에서 T6가 200을 줄 행에 버튼이 안 선다.
 *
 * 원장 jsonb 픽스처는 전부 R8 정본 형상이다(merge `before={fromName,fromSlug,toName}`·`after={to,toName}`,
 * rename `before={name,aliases}`·`after={name,aliases}`) — 금지 키 `after.mergedIntoId`는 여기에도,
 * 구현에도 없다(R19).
 *
 * 흡수된 개념(status=merged)의 행까지 읽는 이유: 병합 원장의 method_id는 **from**인데 from의 페이지는
 * merged_into_id로 리다이렉트되므로(§3.3), 그 행을 to의 타임라인에 싣지 않으면 "무슨 일이 있었는지"를
 * 아무 페이지에서도 볼 수 없다.
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { loadConceptTimeline } from "@/curate/history";
import { entityRevisions, methodRevisions, methods, papers } from "@/db/schema";
import { SECTION_LABEL_BY_KIND } from "@/app/entity-labels";

const T = (iso: string) => new Date(iso);

/** 개념 2종(attention ← 흡수될 self-attention) + 논문 1편. 시각은 전부 명시(동률 규칙까지 핀). */
async function seed(db: TestDb) {
  const [paper] = await db.insert(papers).values({ title: "Transformer" }).returning();
  const [attn] = await db.insert(methods).values({
    cwcId: "m-attn", name: "Attention", slug: "attention", origin: "cwc", createdBy: "cwc",
  }).returning();
  const [self] = await db.insert(methods).values({
    name: "Self Attention", slug: "self-attention", origin: "auto", createdBy: "auto",
  }).returning();
  return { paper, attn, self };
}

describe("loadConceptTimeline — 절 이력 + 원장 병합", () => {
  it("두 원천이 시간 내림차순 한 줄로 섞이고, 절 행 라벨은 '<절 라벨> <action 라벨>'이다", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    await db.insert(entityRevisions).values([
      {
        entityKind: "method", entityId: s.attn.id, sectionKey: "definition", action: "create",
        actor: "llm", after: "정의 본문", reason: null, sourcePaperId: s.paper.id,
        createdAt: T("2026-09-01T00:00:00Z"),
      },
      {
        entityKind: "method", entityId: s.attn.id, sectionKey: "usage", action: "user_edit",
        actor: "user", after: "내가 쓴 쓰임", reason: null, createdAt: T("2026-09-03T00:00:00Z"),
      },
      // no_change는 읽기 계층(loadEntityHistory)이 이미 거른다 — 타임라인에도 오면 안 된다.
      {
        entityKind: "method", entityId: s.attn.id, sectionKey: "definition", action: "no_change",
        actor: "llm", createdAt: T("2026-09-04T00:00:00Z"),
      },
    ]);
    await db.insert(methodRevisions).values({
      methodId: s.attn.id, action: "rename", status: "applied", actor: "llm",
      before: { name: "Attn", aliases: [] }, after: { name: "Attention", aliases: [] }, reason: "표기 통일",
      createdAt: T("2026-09-02T00:00:00Z"),
    });

    const rows = await loadConceptTimeline(db, s.attn.id);
    expect(rows.map((r) => r.kind)).toEqual(["section", "curate", "section"]); // 09-03 → 09-02 → 09-01
    expect(rows[0].label).toBe(`${SECTION_LABEL_BY_KIND.method.usage} 직접 수정`);
    expect(rows[0].actor).toBe("user");
    expect(rows[0].revisionId).toBeNull();
    expect(rows[1].label).toBe("개명됨: Attn → Attention");
    expect(rows[1].reason).toBe("표기 통일");
    expect(rows[2].label).toBe(`${SECTION_LABEL_BY_KIND.method.definition} 생성`);
    expect(rows.some((r) => r.label.includes("변화 없음"))).toBe(false);
  });

  it("흡수된 개념의 병합 행이 흡수한 쪽 타임라인에 실리고 라벨이 'A → B'다", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    await db.update(methods).set({ status: "merged", mergedIntoId: s.attn.id })
      .where(eq(methods.id, s.self.id));
    await db.insert(methodRevisions).values({
      methodId: s.self.id, action: "merge", status: "applied", actor: "llm",
      // R8 정본 형상 — from 이름은 before가 싣지만 라벨은 method_id 실물로 읽는다(D-T9-5 ①).
      before: { fromName: "Self Attention", fromSlug: "self-attention", toName: "Attention" },
      after: { to: s.attn.id, toName: "Attention" },
      reason: "동의어",
      evidence: { paperIds: [s.paper.id], sectionKeys: [], aliasesAdded: ["self-attention"] },
      createdAt: T("2026-09-05T00:00:00Z"),
    });

    const rows = await loadConceptTimeline(db, s.attn.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].label).toBe("병합됨: Self Attention → Attention");
    expect(rows[0].kind).toBe("curate");
    // 흡수된 쪽 자신의 페이지는 리다이렉트되지만, 로더는 자기 행도 그대로 돌려준다(대칭).
    expect((await loadConceptTimeline(db, s.self.id))[0].label).toBe("병합됨: Self Attention → Attention");
  });

  it("after.toName이 없으면 after.to로 methods를 조회해 대상 이름을 푼다(D-T9-5 ②)", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    await db.update(methods).set({ status: "merged", mergedIntoId: s.attn.id })
      .where(eq(methods.id, s.self.id));
    await db.insert(methodRevisions).values({
      methodId: s.self.id, action: "merge", status: "applied", actor: "llm",
      before: { fromName: "Self Attention", fromSlug: "self-attention" },
      after: { to: s.attn.id }, // toName 누락 — 옛 행·손수 심은 행의 정상 형상
      createdAt: T("2026-09-05T00:00:00Z"),
    });
    expect((await loadConceptTimeline(db, s.attn.id))[0].label).toBe("병합됨: Self Attention → Attention");
  });

  it("status별 라벨: proposed는 '제안', dismissed는 '무시된 제안', reverted는 '(되돌려짐)'", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    await db.insert(methodRevisions).values([
      { methodId: s.attn.id, action: "split", status: "proposed", actor: "llm", reason: "두 뜻",
        createdAt: T("2026-09-06T00:00:00Z") },
      { methodId: s.attn.id, action: "discard", status: "dismissed", actor: "user", reason: "쓸모 있음",
        createdAt: T("2026-09-05T00:00:00Z") },
      { methodId: s.attn.id, action: "rename", status: "reverted", actor: "llm",
        before: { name: "Attn", aliases: [] }, after: { name: "Attention", aliases: [] },
        createdAt: T("2026-09-04T00:00:00Z") },
      { methodId: s.attn.id, action: "revert", status: "applied", actor: "user", reason: "오개명",
        createdAt: T("2026-09-07T00:00:00Z") },
    ]);
    const labels = (await loadConceptTimeline(db, s.attn.id)).map((r) => r.label);
    expect(labels).toEqual([
      "되돌림",
      "제안: 분리",
      "무시된 제안: 폐기",
      "개명됨: Attn → Attention (되돌려짐)",
    ]);
  });
});

describe("loadConceptTimeline — revertable 규칙(§3.3 · R16 그룹 키)", () => {
  it("최신 applied merge|rename 한 행만 true — 옛 행·proposed·revert·절 행은 false", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    const [older] = await db.insert(methodRevisions).values({
      methodId: s.attn.id, action: "rename", status: "applied", actor: "llm",
      before: { name: "A", aliases: [] }, after: { name: "B", aliases: [] },
      createdAt: T("2026-09-01T00:00:00Z"),
    }).returning();
    const [newer] = await db.insert(methodRevisions).values({
      methodId: s.attn.id, action: "rename", status: "applied", actor: "llm",
      before: { name: "B", aliases: [] }, after: { name: "Attention", aliases: [] },
      createdAt: T("2026-09-02T00:00:00Z"),
    }).returning();
    await db.insert(methodRevisions).values({
      methodId: s.attn.id, action: "split", status: "proposed", actor: "llm",
      createdAt: T("2026-09-03T00:00:00Z"),
    });
    await db.insert(entityRevisions).values({
      entityKind: "method", entityId: s.attn.id, sectionKey: "definition", action: "create",
      actor: "llm", after: "본문", createdAt: T("2026-09-04T00:00:00Z"),
    });

    const rows = await loadConceptTimeline(db, s.attn.id);
    const revertable = rows.filter((r) => r.revertable);
    expect(revertable).toHaveLength(1);
    expect(revertable[0].revisionId).toBe(newer.id);
    expect(rows.find((r) => r.revisionId === older.id)!.revertable).toBe(false);
    expect(rows.every((r) => r.kind === "section" ? r.revertable === false : true)).toBe(true);
  });

  it("최신 applied가 revert면 그 개념 그룹엔 되돌릴 행이 없다(revert의 revert 금지 — §3.3 409의 화면 쪽 대칭)", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    await db.insert(methodRevisions).values([
      { methodId: s.attn.id, action: "rename", status: "reverted", actor: "llm",
        before: { name: "A", aliases: [] }, after: { name: "B", aliases: [] },
        createdAt: T("2026-09-01T00:00:00Z") },
      { methodId: s.attn.id, action: "revert", status: "applied", actor: "user",
        createdAt: T("2026-09-02T00:00:00Z") },
    ]);
    expect((await loadConceptTimeline(db, s.attn.id)).some((r) => r.revertable)).toBe(false);
  });

  it("흡수된 개념 둘의 병합 행은 **각각** revertable이다(그룹 키가 method_id라서 — R16)", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    const [other] = await db.insert(methods).values({
      name: "Scaled Attention", slug: "scaled-attention", origin: "auto", createdBy: "auto",
    }).returning();
    await db.update(methods).set({ status: "merged", mergedIntoId: s.attn.id })
      .where(inArray(methods.id, [s.self.id, other.id]));
    const [first] = await db.insert(methodRevisions).values({
      methodId: s.self.id, action: "merge", status: "applied", actor: "llm",
      before: { fromName: "Self Attention", fromSlug: "self-attention", toName: "Attention" },
      after: { to: s.attn.id, toName: "Attention" }, createdAt: T("2026-09-01T00:00:00Z"),
    }).returning();
    const [second] = await db.insert(methodRevisions).values({
      methodId: other.id, action: "merge", status: "applied", actor: "llm",
      before: { fromName: "Scaled Attention", fromSlug: "scaled-attention", toName: "Attention" },
      after: { to: s.attn.id, toName: "Attention" }, createdAt: T("2026-09-02T00:00:00Z"),
    }).returning();

    const rows = await loadConceptTimeline(db, s.attn.id);
    const revertableIds = rows.filter((r) => r.revertable).map((r) => r.revisionId).sort();
    // 타임라인 전체에서 "최신 한 행"을 고르면 first가 가려진다 — T6은 두 행 모두에 200을 준다.
    expect(revertableIds).toEqual([first.id, second.id].sort());
  });

  it("한 그룹 안에서는 여전히 최신 1행뿐이다(같은 from의 옛 병합은 false)", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    await db.update(methods).set({ status: "merged", mergedIntoId: s.attn.id })
      .where(eq(methods.id, s.self.id));
    const [earlier] = await db.insert(methodRevisions).values({
      methodId: s.self.id, action: "rename", status: "applied", actor: "llm",
      before: { name: "SA", aliases: [] }, after: { name: "Self Attention", aliases: [] },
      createdAt: T("2026-09-01T00:00:00Z"),
    }).returning();
    const [recent] = await db.insert(methodRevisions).values({
      methodId: s.self.id, action: "merge", status: "applied", actor: "llm",
      before: { fromName: "Self Attention", fromSlug: "self-attention", toName: "Attention" },
      after: { to: s.attn.id, toName: "Attention" }, createdAt: T("2026-09-02T00:00:00Z"),
    }).returning();

    const rows = await loadConceptTimeline(db, s.attn.id);
    expect(rows.find((r) => r.revisionId === recent.id)!.revertable).toBe(true);
    expect(rows.find((r) => r.revisionId === earlier.id)!.revertable).toBe(false);
  });
});
```

drizzle 헬퍼 import를 잊지 말 것 — 파일 상단 import에 `import { eq, inArray } from "drizzle-orm";`를 추가한다(`eq`는 병합 시드, `inArray`는 흡수 둘 시드에 쓴다).

- [ ] **Step 2: 실패 확인**

```bash
npx vitest run --maxWorkers=4 tests/curate/history.test.ts 2>&1 | tail -12
# 기대: "Failed to resolve import \"@/curate/history\"" (모듈 없음) — 다른 이유로 실패하면 멈추고 원인부터
```

- [ ] **Step 3: 최소 구현 — `src/curate/history.ts`(타임라인)**

```ts
/**
 * 개념 페이지 "변경 이력"·"계보"의 읽기 계층(스펙 §2.2·§3.3).
 *
 * 왜 따로 있나: 절 이력은 다형 저장소(`entity_revisions` — `loadEntityHistory`)가, 큐레이터 원장은
 * `method_revisions`가 든다. 두 표는 컬럼도 키도 다르지만 **사람에겐 한 줄기**여야 한다(K5) — 그
 * 봉합을 화면(JSX)에서 하면 정렬·라벨 규칙이 테스트 밖으로 나가므로, 여기서 한 형태(TimelineRow)로
 * 접어 내린다. 표 통합(entity_revisions ↔ method_revisions)은 이월(§6)이고, 그때 이 모듈만 바뀐다.
 *
 * 병합 행의 좌표 규칙: 원장의 `method_id`는 병합의 **from**이다. from의 페이지는 `merged_into_id`로
 * 리다이렉트되므로(§3.3), to의 타임라인이 그 행을 싣지 않으면 "무슨 일이 있었나"가 어느 화면에도
 * 없다. 그래서 조회 대상 = 이 개념 ∪ **이 개념으로 접힌 개념들**이다.
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { classifyInbox, entityRevisions, methodRevisions, methods, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { loadEntityHistory, type EntityHistoryView } from "@/classify/entity-history";
import { ACTION_LABEL, SECTION_LABEL_BY_KIND } from "@/app/entity-labels";

export type TimelineRow = {
  at: Date;
  kind: "section" | "curate";
  label: string;
  actor: "llm" | "user";
  reason: string | null;
  /** 원장 행일 때만 채운다 — [되돌리기]가 T6 API에 넘기는 값. */
  revisionId: string | null;
  revertable: boolean;
};

/** 원장 action → 짧은 명사(제안·무시 라벨의 본체). action 값이 늘면 여기가 tsc에서 깨진다. */
const CURATE_ACTION_NOUN: Record<(typeof methodRevisions.$inferSelect)["action"], string> = {
  merge: "병합", rename: "개명", split: "분리", discard: "폐기", revert: "되돌림",
};

/**
 * 원장 before/after가 싣는 것 중 **라벨이 읽는 키만**(D-T9-5 · R8) — `name`(개명 양쪽)·`to`·`toName`
 * (병합 대상). R8이 금지한 `mergedIntoId`는 여기 없고, 그래서 읽히지도 않는다. 나머지 키
 * (`fromName`·`fromSlug`·`aliases`·`into`…)는 라벨이 쓰지 않으므로 타입에도 두지 않는다.
 */
type RevisionJson = { name?: unknown; to?: unknown; toName?: unknown } | null;

/** jsonb에서 빈 문자열·비문자열을 걸러 "있는 이름"만 돌려준다(없으면 null → 폴백 사다리로). */
function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function curateLabel(
  r: typeof methodRevisions.$inferSelect,
  nameOf: (id: string | null | undefined) => string | null,
  mergedIntoOf: (id: string) => string | null,
): string {
  const noun = CURATE_ACTION_NOUN[r.action];
  if (r.status === "proposed") return `제안: ${noun}`;
  if (r.status === "dismissed") return `무시된 제안: ${noun}`;
  // applied·reverted는 같은 문장을 쓰고 reverted에만 꼬리를 단다(같은 사건의 두 상태).
  const tail = r.status === "reverted" ? " (되돌려짐)" : "";
  const before = r.before as RevisionJson;
  const after = r.after as RevisionJson;
  if (r.action === "merge") {
    // from 이름은 jsonb가 아니라 실물에서 읽는다 — 원장 행의 method_id가 곧 from이고, 흡수돼도
    // 행은 status=merged로 남아 이름이 산다(D-T9-5 ①). to 이름은 after.toName → after.to 조회 →
    // 흡수 체인 순으로 푼다(②).
    const from = nameOf(r.methodId) ?? "(알 수 없음)";
    const to = str(after?.toName)
      ?? nameOf(str(after?.to))
      ?? nameOf(mergedIntoOf(r.methodId))
      ?? "(알 수 없음)";
    return `병합됨: ${from} → ${to}${tail}`;
  }
  if (r.action === "rename") {
    const from = str(before?.name) ?? "(알 수 없음)";
    const to = str(after?.name) ?? nameOf(r.methodId) ?? "(알 수 없음)";
    return `개명됨: ${from} → ${to}${tail}`;
  }
  if (r.action === "revert") return `되돌림${tail}`;
  return `${noun}됨${tail}`; // split·discard의 적용분 — "분리됨"·"폐기됨"
}

/**
 * @param view 페이지가 `EntitySectionsView`용으로 **이미 읽은** 절 이력(D-T9-1). 넘기면 내부 로드를
 *   생략한다 — `loadEntityHistory(db, kind, id, sections?)`와 같은 판단(이중 로드 제거).
 */
export async function loadConceptTimeline(
  db: Db, methodId: string, view?: EntityHistoryView,
): Promise<TimelineRow[]> {
  // 이 개념으로 접힌 개념들(병합 from) — 원장 조회 대상 확장분. 머리주석의 좌표 규칙.
  const absorbed = await db.select({ id: methods.id })
    .from(methods).where(eq(methods.mergedIntoId, methodId));
  const ledgerIds = [methodId, ...absorbed.map((a) => a.id)];

  const [revisions, historyView] = await Promise.all([
    db.select().from(methodRevisions)
      .where(inArray(methodRevisions.methodId, ledgerIds))
      // 2차 키 id: 같은 회차의 두 동작이 트랜잭션 시각을 공유할 수 있다(entity-history.ts와 같은 이유).
      .orderBy(desc(methodRevisions.createdAt), desc(methodRevisions.id)),
    view ?? loadEntityHistory(db, "method", methodId),
  ]);

  // 라벨용 이름 사전 — 행 주체·병합 대상(after.to)·흡수 체인을 한 번에(N+1 금지).
  const wanted = new Set<string>(ledgerIds);
  for (const r of revisions) {
    const to = (r.after as RevisionJson)?.to;
    if (typeof to === "string") wanted.add(to);
  }
  const nameRows = await db.select({ id: methods.id, name: methods.name, mergedIntoId: methods.mergedIntoId })
    .from(methods).where(inArray(methods.id, [...wanted]));
  const byId = new Map(nameRows.map((r) => [r.id, r]));
  const nameOf = (id: string | null | undefined) => (id == null ? null : byId.get(id)?.name ?? null);
  const mergedIntoOf = (id: string) => byId.get(id)?.mergedIntoId ?? null;

  // 되돌릴 수 있는 행: **method_id별** 최신 applied 한 행이 merge|rename일 때 그 행(D-T9-7 · R16).
  // 그룹 키가 T6 `revertMethodRevision`의 `eq(methodRevisions.methodId, row.methodId)`와 같아야
  // 버튼과 API 응답이 일치한다 — 타임라인 전체로 세면 흡수 개념이 둘일 때 한쪽이 가려진다.
  // revisions는 이미 시간 내림차순이라 그룹별 **첫 applied**가 그 그룹의 최신이다. 그것이 revert면
  // 그 그룹은 되돌릴 것이 없다(§3.3 — revert의 revert는 409).
  const revertTargets = new Set<string>();
  const seenApplied = new Set<string>();
  for (const r of revisions) {
    if (r.status !== "applied" || seenApplied.has(r.methodId)) continue;
    seenApplied.add(r.methodId);
    if (r.action === "merge" || r.action === "rename") revertTargets.add(r.id);
  }

  const rows: TimelineRow[] = [];
  for (const r of revisions) {
    rows.push({
      at: r.createdAt,
      kind: "curate",
      label: curateLabel(r, nameOf, mergedIntoOf),
      actor: r.actor,
      reason: r.reason,
      revisionId: r.id,
      revertable: revertTargets.has(r.id),
    });
  }
  for (const h of historyView.history) {
    rows.push({
      at: h.createdAt,
      kind: "section",
      label: `${SECTION_LABEL_BY_KIND.method[h.sectionKey]} ${ACTION_LABEL[h.action]}`,
      actor: h.actor,
      reason: h.reason,
      revisionId: null,
      revertable: false,
    });
  }
  // 시간 내림차순. 동률은 원장 먼저(사건이 절 갱신을 촉발하는 방향) → 라벨 오름(결정론).
  rows.sort((a, b) =>
    b.at.getTime() - a.at.getTime()
    || (a.kind === b.kind ? 0 : a.kind === "curate" ? -1 : 1)
    || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  return rows;
}
```

위 본문이 전문이다 — `curateLabel`은 `(r, nameOf, mergedIntoOf)` 3인자로 선언돼 있고 호출부
(`curateLabel(r, nameOf, mergedIntoOf)`)와 이미 맞는다. `sql`·`asc`·`and`는 이 스텝에서 아직 안 쓰지만
Step 6의 `loadConceptLineage`가 쓰므로 import 줄은 위 그대로 둔다(같은 파일·같은 커밋 다음 스텝).

- [ ] **Step 4: 통과 확인 + 커밋 A**

```bash
npx vitest run --maxWorkers=4 tests/curate/history.test.ts 2>&1 | tail -6   # 기대: 8 passed
npx tsc --noEmit                                                            # 기대: 0 오류
```

`.git/CM`을 Write로 작성(제목 + 빈 줄 + 트레일러), `head -c1 .git/CM | od -An -tu1`이 239면 BOM이므로 재작성:

```
feat(curate): 개념 변경 이력 타임라인 — 절 이력 + 큐레이터 원장 한 줄기·흡수된 개념 행 승계·revertable 최신 1행

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/curate/history.ts tests/curate/history.test.ts && git commit -F .git/CM
```

- [ ] **Step 5: 실패 테스트 — `loadConceptLineage`**

`tests/curate/history.test.ts` 끝에 describe 추가(같은 모듈이라 같은 파일).

```ts
describe("loadConceptLineage — 인박스 원장 최초 1건 + methods 컬럼(§2.2)", () => {
  it("승인된 note_concept_link 최초 행의 논문·인용을 쓴다(뒤 행·다른 slug·pending은 무시)", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    const [later] = await db.insert(papers).values({ title: "BERT" }).returning();
    await db.update(methods)
      .set({ createdBy: "auto", createdReason: "노트 제안", firstPaperId: s.paper.id, createdAt: T("2026-09-10T00:00:00Z") })
      .where(eq(methods.id, s.attn.id));
    await db.insert(classifyInbox).values([
      { kind: "note_concept_link", status: "approved", createdAt: T("2026-09-10T00:00:00Z"),
        payload: { paperId: s.paper.id, slug: "attention", reason: "핵심 기여", quotes: ["q1", "q2", "q3"], isNew: true } },
      { kind: "note_concept_link", status: "approved", createdAt: T("2026-09-11T00:00:00Z"),
        payload: { paperId: later.id, slug: "attention", reason: "재등장", quotes: ["q9"], isNew: false } },
      { kind: "note_concept_link", status: "pending", createdAt: T("2026-09-09T00:00:00Z"),
        payload: { paperId: later.id, slug: "attention", quotes: ["안 쓰임"] } },
      { kind: "note_concept_link", status: "approved", createdAt: T("2026-09-08T00:00:00Z"),
        payload: { paperId: later.id, slug: "self-attention", quotes: ["남의 개념"] } },
    ]);

    const lineage = await loadConceptLineage(db, s.attn.id);
    expect(lineage.firstPaper).toEqual({ id: s.paper.id, title: "Transformer" });
    expect(lineage.quotes).toEqual(["q1", "q2", "q3"]); // 2개로 자르는 것은 화면의 몫
    expect(lineage.createdBy).toBe("auto");
    expect(lineage.createdReason).toBe("노트 제안");
    expect(lineage.createdAt.toISOString()).toBe("2026-09-10T00:00:00.000Z");
  });

  it("인박스 행이 없으면 methods.firstPaperId만(인용 없음) — CWC 시드 개념의 정상 상태", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    await db.update(methods).set({ firstPaperId: s.paper.id }).where(eq(methods.id, s.attn.id));
    const lineage = await loadConceptLineage(db, s.attn.id);
    expect(lineage.firstPaper).toEqual({ id: s.paper.id, title: "Transformer" });
    expect(lineage.quotes).toEqual([]);
    expect(lineage.createdBy).toBe("cwc");
  });

  it("firstPaperId도 인박스 행도 없으면 firstPaper는 null(계보 블록이 스스로 줄인다)", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    const lineage = await loadConceptLineage(db, s.attn.id);
    expect(lineage.firstPaper).toBeNull();
    expect(lineage.quotes).toEqual([]);
  });
});
```

import 줄에 `loadConceptLineage`와 `classifyInbox`를 추가한다.

- [ ] **Step 6: 실패 확인 → 구현 → 통과 → 커밋 B**

```bash
npx vitest run --maxWorkers=4 tests/curate/history.test.ts 2>&1 | tail -8   # 기대: 3 failed(loadConceptLineage is not a function)
```

`src/curate/history.ts` 끝에 추가:

```ts
export type ConceptLineageInfo = {
  firstPaper: { id: string; title: string | null } | null;
  /** 그 최초 인박스 행의 근거 인용 **전량**. 2개로 자르는 것은 화면의 몫(로더가 자르면 "인용이 2개뿐"이라고 거짓말한다). */
  quotes: string[];
  createdBy: string;
  createdReason: string | null;
  createdAt: Date;
};

/**
 * 계보(§2.2): "이 개념이 처음 나온 논문 + 그때의 근거 인용 + 만든 주체·시각".
 *
 * 원천이 둘인 이유: 자동 승인 경로는 인박스 행을 **계보 원장으로 남기고**(§2.1 — status만 바뀌고
 * reason·quotes·paperId가 보존된다) 그 행이 인용까지 든다. CWC 시드·백필분은 그 행이 없어
 * `methods.first_paper_id`만 있다. 최초 1건을 고르는 키는 (created_at, id) 오름차순이다.
 *
 * payload의 형상은 인입이 정한 3채널 공통형 `{paperId, slug, reason, quotes, isNew}`
 * (note-channels.ts NoteChannel.inboxKind 도크 · ingest-note.ts:144)이라 slug 일치로 찾는다.
 * 규칙 fold로 접힌 제안은 payload.slug가 **접힌 쪽** 이름이라 여기 걸리지 않는다 — 의도다
 * (그 개념의 계보가 아니라 남의 제안이 접혀 온 것).
 */
export async function loadConceptLineage(db: Db, methodId: string): Promise<ConceptLineageInfo> {
  const [m] = await db.select({
    slug: methods.slug, createdBy: methods.createdBy, createdReason: methods.createdReason,
    createdAt: methods.createdAt, firstPaperId: methods.firstPaperId,
  }).from(methods).where(eq(methods.id, methodId));
  if (!m) throw new Error(`loadConceptLineage: 개념 없음 ${methodId}`); // 호출부(페이지)는 상세 로드 뒤라 도달 불가

  const [inboxRow] = await db.select({ payload: classifyInbox.payload })
    .from(classifyInbox)
    .where(and(
      eq(classifyInbox.kind, "note_concept_link"),
      eq(classifyInbox.status, "approved"),
      sql`${classifyInbox.payload}->>'slug' = ${m.slug}`,
    ))
    .orderBy(asc(classifyInbox.createdAt), asc(classifyInbox.id))
    .limit(1);

  const payload = (inboxRow?.payload ?? null) as { paperId?: string; quotes?: unknown } | null;
  const quotes = Array.isArray(payload?.quotes)
    ? payload.quotes.filter((q): q is string => typeof q === "string")
    : [];
  const paperId = payload?.paperId ?? m.firstPaperId ?? null;

  let firstPaper: ConceptLineageInfo["firstPaper"] = null;
  if (paperId != null) {
    const [p] = await db.select({ id: papers.id, title: papers.title })
      .from(papers).where(eq(papers.id, paperId));
    firstPaper = p ?? null; // 링크가 끊긴 id(삭제 논문)는 "없음"으로 — 죽은 링크를 세우지 않는다
  }
  return {
    firstPaper, quotes,
    createdBy: m.createdBy, createdReason: m.createdReason, createdAt: m.createdAt,
  };
}
```

```bash
npx vitest run --maxWorkers=4 tests/curate/history.test.ts 2>&1 | tail -6   # 기대: 11 passed(타임라인 8 + 계보 3)
npx tsc --noEmit
```

커밋 메시지(`.git/CM`):

```
feat(curate): 개념 계보 로더 — 승인 인박스 최초 행(논문·인용) + methods 계보 컬럼 폴백

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/curate/history.ts tests/curate/history.test.ts && git commit -F .git/CM
```

- [ ] **Step 7: 실패 테스트 — `loadRelatedConcepts`(임베딩 이웃 상위 5)**

`tests/curate/related-concepts.test.ts` 신설.

```ts
/**
 * 개념 페이지 ⑤ "관련 개념"(스펙 §4) — method_embeddings 코사인 상위 5.
 *
 * 큐레이터 후보(candidates.ts)와 **같은 벡터를 읽지만 다른 계약**이라 따로 있다: 저쪽은 문턱
 * (CURATE_PAIR_MIN_SIM) 위 쌍을 모아 LLM에 넘기고, 여기는 문턱 없이 상위 N을 사람에게 보인다.
 * 한 함수로 뭉치면 문턱을 못 지나는 이웃이 화면에서도 사라진다(1편 개념일수록 그렇다).
 *
 * 모델이 다른 벡터를 섞지 않는 것이 이 함수의 유일한 함정 방어다 — 차원·척도가 달라 코사인이
 * 의미를 잃거나 길이 불일치로 NaN이 된다.
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { loadRelatedConcepts } from "@/curate/embed";
import { methodEmbeddings, methods } from "@/db/schema";

const MODEL = "mxbai-embed-large";

describe("loadRelatedConcepts", () => {
  it("코사인 내림 상위 5 + 자기 자신 제외 + merged·discarded 제외", async () => {
    const db = await createTestDb();
    const rows = await db.insert(methods).values(
      Array.from({ length: 8 }, (_, i) => ({ name: `M${i}`, slug: `m${i}` })),
    ).returning();
    const [me, ...rest] = rows;
    await db.update(methods).set({ status: "merged" }).where(eq(methods.id, rest[0].id));
    await db.update(methods).set({ status: "discarded" }).where(eq(methods.id, rest[1].id));
    await db.insert(methodEmbeddings).values([
      { methodId: me.id, model: MODEL, vector: [1, 0], textHash: "h" },
      ...rest.map((r, i) => ({
        methodId: r.id, model: MODEL,
        // 각도를 벌려 결정적 순서를 만든다 — i가 클수록 멀다.
        vector: [Math.cos((i + 1) * 0.1), Math.sin((i + 1) * 0.1)],
        textHash: `h${i}`,
      })),
    ]);

    const related = await loadRelatedConcepts(db, me.id);
    expect(related).toHaveLength(5);
    expect(related.map((r) => r.slug)).toEqual(["m3", "m4", "m5", "m6", "m7"]); // m1·m2는 merged·discarded
    expect(related[0].sim).toBeGreaterThan(related[4].sim);
    expect(related[0].name).toBe("M3");
    expect(related.some((r) => r.id === me.id)).toBe(false);
  });

  it("모델이 다른 벡터는 비교하지 않는다(차원·척도가 다르다)", async () => {
    const db = await createTestDb();
    const [me] = await db.insert(methods).values({ name: "A", slug: "a" }).returning();
    const [other] = await db.insert(methods).values({ name: "B", slug: "b" }).returning();
    await db.insert(methodEmbeddings).values([
      { methodId: me.id, model: MODEL, vector: [1, 0], textHash: "h" },
      { methodId: other.id, model: "other-model", vector: [1, 0, 0], textHash: "h2" },
    ]);
    expect(await loadRelatedConcepts(db, me.id)).toEqual([]);
  });

  it("자기 임베딩이 없으면 빈 배열(화면은 블록째 생략)", async () => {
    const db = await createTestDb();
    const [me] = await db.insert(methods).values({ name: "A", slug: "a" }).returning();
    expect(await loadRelatedConcepts(db, me.id)).toEqual([]);
  });
});
```

`import { eq } from "drizzle-orm";` 추가.

- [ ] **Step 8: 실패 확인 → 구현(`src/curate/embed.ts` 추가) → 통과 → 커밋 C**

```bash
npx vitest run --maxWorkers=4 tests/curate/related-concepts.test.ts 2>&1 | tail -8
# 기대: "loadRelatedConcepts is not a function"
```

`src/curate/embed.ts` **끝에 추가**(T4의 기존 export·머리주석 무변):

```ts
/**
 * 개념 페이지 ⑤ 관련 개념 한 줄 — 유사도는 화면에서 %로 표기한다.
 *
 * 이름이 `RelatedConcept`가 아닌 이유(R18): T8이 `@/classify/enrich-neighbors`에 **공유 논문** 기준
 * 이웃 `NeighborConcept = { slug; name; sharedPapers }`를 둔다. 둘 다 화면에선 "관련 개념"이지만
 * 술어가 달라(임베딩 코사인 ↔ 같은 논문에 함께 등장) 같은 이름을 쓰면 import 한 줄로 형상이 바뀐다.
 */
export type EmbeddingNeighbor = { id: string; slug: string; name: string; sim: number };

/**
 * 임베딩 이웃 상위 N(스펙 §4 ⑤). 문턱이 없는 것이 `collectCandidates`와의 차이다(저쪽은
 * CURATE_PAIR_MIN_SIM 위 쌍만 — 판정에 올릴 후보라서). 여기는 "가장 가까운 다섯"을 그대로 보인다.
 *
 * 같은 `model` 행만 비교한다: 모델이 섞이면 차원 불일치로 코사인이 NaN이 되거나(길이 다름) 척도가
 * 달라 순위가 거짓이 된다. 정렬은 유사도 내림 → slug 오름(동점 결정론 — 이 리포 관례).
 * 전량 로드 후 메모리 정렬인 이유: 개념 147종 규모에서 pgvector 없이 SQL로 코사인을 돌릴 이유가
 * 없다. 바꿔야 하는 조건은 개념이 수천 종에 닿을 때다(그때는 pgvector + ivfflat).
 */
export async function loadRelatedConcepts(db: Db, methodId: string, limit = 5): Promise<EmbeddingNeighbor[]> {
  const [mine] = await db.select().from(methodEmbeddings).where(eq(methodEmbeddings.methodId, methodId));
  if (!mine) return [];

  const rows = await db.select({
    id: methods.id, slug: methods.slug, name: methods.name, vector: methodEmbeddings.vector,
  })
    .from(methodEmbeddings)
    .innerJoin(methods, eq(methods.id, methodEmbeddings.methodId))
    .where(and(
      eq(methodEmbeddings.model, mine.model),
      eq(methods.status, "active"),
      ne(methods.id, methodId),
    ));

  return rows
    .map((r) => ({ id: r.id, slug: r.slug, name: r.name, sim: cosine(mine.vector, r.vector) }))
    .sort((a, b) => b.sim - a.sim || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, limit);
}
```

import 줄 보강(이미 있으면 그대로): `import { and, eq, ne } from "drizzle-orm";` · `import { methodEmbeddings, methods } from "@/db/schema";` · `import type { Db } from "@/db/client";`.

```bash
npx vitest run --maxWorkers=4 tests/curate/related-concepts.test.ts tests/curate 2>&1 | tail -6   # 기대: 전부 통과
npx tsc --noEmit
```

커밋 메시지(`.git/CM`):

```
feat(curate): 관련 개념 로더 — 같은 모델 임베딩 코사인 상위 5(문턱 없음·merged/discarded 제외)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/curate/embed.ts tests/curate/related-concepts.test.ts && git commit -F .git/CM
```

- [ ] **Step 9: 실패 테스트 — `lens-queries` 확장(1편 개념·status·별칭·링크 출처)**

`tests/classify/lens-queries.test.ts` 수정 2곳 + 추가 1곳.

① `describe("conceptList — 2편+ 메서드만, 편수 내림")`(:168~)을 통째로 아래로 교체(D-T9-3 — 의도된 반전):

```ts
describe("conceptList — 링크 1편+ 활성 개념, 편수 내림", () => {
  it("1편 개념도 포함한다(§2.3 '이 논문에서만' 필터·배지의 모집단)", async () => {
    const db = await createTestDb();
    await seedConcepts(db);
    const list = await conceptList(db);
    const slugs = list.map((c) => c.slug);
    expect(slugs).toContain("attention");
    expect(slugs).toContain("dropout"); // 구 계약은 2편 미만 제외였다 — 자동 승인 뒤로는 1편이 정상 상태다
    expect(list.find((c) => c.slug === "attention")!.count).toBe(2);
    expect(list.find((c) => c.slug === "dropout")!.count).toBe(1);
    expect(list[0].slug).toBe("attention"); // 편수 내림
    const attn = list.find((c) => c.slug === "attention")!;
    expect(attn.introducedYear).toBe(2017);
    expect(attn.imageUrl).toBe("https://img/attn.png");
  });

  it("merged·discarded 개념은 링크가 남아 있어도 제외(dead pointer 차단)", async () => {
    const db = await createTestDb();
    const s = await seedConcepts(db);
    await db.update(methods).set({ status: "merged" }).where(eq(methods.id, s.attn.id));
    await db.update(methods).set({ status: "discarded" }).where(eq(methods.id, s.dropout.id));
    expect(await conceptList(db)).toEqual([]);
  });
});
```

② `describe("conceptDetail — 정의·도입 논문·사용 타임라인")`에 it 3개 추가:

```ts
  it("별칭·status·링크 출처를 함께 내려준다(헤더 별칭·[자동 링크 빼기]의 재료)", async () => {
    const db = await createTestDb();
    const s = await seedConcepts(db);
    await db.update(methods).set({ aliases: ["self-attention"] }).where(eq(methods.id, s.attn.id));
    await db.update(paperMethods).set({ source: "note_auto" })
      .where(and(eq(paperMethods.methodId, s.attn.id), eq(paperMethods.paperId, s.p2.id)));
    const d = await conceptDetail(db, "attention");
    expect(d!.aliases).toEqual(["self-attention"]);
    expect(d!.status).toBe("active");
    expect(d!.mergedIntoSlug).toBeNull();
    expect(d!.usage.map((u) => u.source)).toEqual(["cwc", "note_auto"]); // 연도 오름 = p1, p2
  });

  it("merged 개념은 mergedIntoSlug로 흡수한 쪽 slug를 내려준다(페이지가 redirect한다)", async () => {
    const db = await createTestDb();
    const s = await seedConcepts(db);
    await db.update(methods).set({ status: "merged", mergedIntoId: s.dropout.id })
      .where(eq(methods.id, s.attn.id));
    const d = await conceptDetail(db, "attention");
    expect(d!.status).toBe("merged");
    expect(d!.mergedIntoSlug).toBe("dropout");
  });

  it("merged인데 mergedIntoId가 비면 mergedIntoSlug는 null(페이지는 notFound)", async () => {
    const db = await createTestDb();
    const s = await seedConcepts(db);
    await db.update(methods).set({ status: "merged" }).where(eq(methods.id, s.attn.id));
    expect((await conceptDetail(db, "attention"))!.mergedIntoSlug).toBeNull();
  });
```

파일 상단 import에 `and`(drizzle-orm)를 추가한다(`eq`는 이미 있다).

```bash
npx vitest run --maxWorkers=4 tests/classify/lens-queries.test.ts 2>&1 | tail -10
# 기대: 5 failed(dropout 포함 안 됨 / aliases·status·source·mergedIntoSlug 없음)
```

- [ ] **Step 10: 구현 — `src/classify/lens-queries.ts` 4곳 + 통과 + 커밋 D**

① `conceptList` 도크(:344-347)의 "2편 이상" 문장을 바꾸고 `.having(...)`을 `.where(...)` + `having >= 1`로:

```ts
/**
 * 목록 규칙: 내 서재에서 **1편 이상** 논문이 쓴 활성 개념. 문턱이 2였던 것은 구 "자동 실체화"
 * 규칙(E-3 §4)인데, 개념 자동 승인(2026-09-20 §2.1)이 들어오면서 1편 개념이 예외가 아니라 정상
 * 상태가 됐다 — 그 개념들을 목록에서 감추면 "이 논문에서만" 필터·배지(§2.3)가 셀 것이 없다.
 * merged·discarded는 제외한다(링크는 병합이 옮기지만, 경합·폐기 잔존 행이 목록에 서면 dead pointer다).
 * 편수 내림 → 이름 오름(결정론).
 */
```

쿼리 본문 변경(2줄):

```ts
    .innerJoin(paperMethods, eq(paperMethods.methodId, methods.id))
    .where(eq(methods.status, "active"))
    .groupBy(methods.id, methods.slug, methods.name, methods.introducedYear, methods.imageUrl)
    .having(sql`count(distinct ${paperMethods.paperId}) >= 1`);
```

② `ConceptUsageRow`(:375)에 출처 1필드:

```ts
/** source는 [자동 링크 빼기]의 술어다 — note_auto 행만 개념 페이지에서 뺄 수 있다(§5 여정 이관). */
export type ConceptUsageRow = { id: string; title: string | null; year: string | null; source: string };
```

③ `ConceptDetail`(:377-393)에 3필드:

```ts
  aliases: string[];                 // 헤더 별칭 줄(병합이 흡수한 표기 포함)
  status: (typeof methods.$inferSelect)["status"];
  /** status='merged'일 때 흡수한 개념의 slug — 페이지가 여기로 redirect한다(§3.3). 못 풀면 null. */
  mergedIntoSlug: string | null;
```

④ `conceptDetail` 본문: usage select에 `source: paperMethods.source` 추가 + 매핑에 `source: p.source`, 그리고 반환 직전에 흡수 대상 slug 조회:

```ts
  // 흡수 대상 slug — merged 행에서만 의미가 있어 그때만 한 번 더 읽는다(정상 경로엔 1행 추가 조회 없음).
  let mergedIntoSlug: string | null = null;
  if (method.status === "merged" && method.mergedIntoId != null) {
    const [into] = await db.select({ slug: methods.slug }).from(methods)
      .where(eq(methods.id, method.mergedIntoId)).limit(1);
    mergedIntoSlug = into?.slug ?? null;
  }
```

반환 객체에 `aliases: method.aliases, status: method.status, mergedIntoSlug,` 3줄 추가.

```bash
npx vitest run --maxWorkers=4 tests/classify/lens-queries.test.ts 2>&1 | tail -6   # 기대: 전량 통과
npx tsc --noEmit
```

커밋 메시지(`.git/CM`):

```
feat(lens): 개념 목록 문턱 1편·활성만 · conceptDetail에 별칭·status·mergedIntoSlug·링크 출처

자동 승인(설계 2026-09-20 §2.1)으로 1편 개념이 정상 상태가 돼 목록 문턱 2를 1로 낮춘다.
기존 핀(1편 제외)은 의도된 반전이라 같은 커밋에서 갱신했다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/classify/lens-queries.ts tests/classify/lens-queries.test.ts && git commit -F .git/CM
```

- [ ] **Step 11: 실패 테스트 — `EntitySectionsView` 4절 루프·`hideHistory`**

`tests/home/entity-sections-view-render.test.tsx` 끝에 describe 추가(기존 5건 무변).

```tsx
// ── 4절 루프(개념 층 §4 ②) — SECTION_KEYS 순서대로, 빈 절은 렌더 안 함 ──────────────
describe("EntitySectionsView — SECTION_KEYS 4절", () => {
  const emptyView = { provenance: {}, updateCandidates: {}, history: [] };
  const sec = (text: string) => ({ text, actor: "llm" as const, lockedAt: null, updatedAt: at });

  it("history·usage·related가 SECTION_KEYS 순서로 서고, 빈 절(related)은 서지 않는다", () => {
    const html = renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}>
        <EntitySectionsView
          kind="method" id="00000000-0000-4000-8000-000000000004" slug="probe"
          descriptionSource="curated" cwcDescription={null}
          sections={{ definition: sec("정의 본문"), history: sec("역사 본문"), usage: sec("쓰임 본문") }}
          view={emptyView}
        />
      </AppRouterContext.Provider>,
    );
    const iHistory = html.indexOf(SECTION_LABEL_BY_KIND.method.history);
    const iUsage = html.indexOf(SECTION_LABEL_BY_KIND.method.usage);
    expect(iHistory).toBeGreaterThan(-1);
    expect(iUsage).toBeGreaterThan(iHistory); // SECTION_KEYS = definition·history·usage·related
    expect(html).toContain("역사 본문");
    expect(html).not.toContain(SECTION_LABEL_BY_KIND.method.related); // 빈 절은 h2도 없다
  });

  it("hideHistory면 수정 이력 접이식이 사라진다(개념 페이지는 병합 타임라인이 대신한다)", () => {
    const view = {
      ...emptyView,
      history: [{
        sectionKey: "definition" as const, action: "create" as const, actor: "llm" as const,
        before: null, after: "본문", reason: null, sourcePaperTitle: null, createdAt: at,
      }],
    };
    const base = { kind: "method" as const, id: "00000000-0000-4000-8000-000000000005", slug: "probe",
      descriptionSource: "curated" as const, cwcDescription: null, sections: { definition: sec("정의") } };
    const shown = renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}><EntitySectionsView {...base} view={view} /></AppRouterContext.Provider>,
    );
    const hidden = renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}><EntitySectionsView {...base} view={view} hideHistory /></AppRouterContext.Provider>,
    );
    expect(shown).toContain("수정 이력 1건");
    expect(hidden).not.toContain("수정 이력");
  });
});
```

import에 `import { SECTION_LABEL_BY_KIND } from "@/app/entity-labels";`를 추가한다.

```bash
npx vitest run --maxWorkers=4 tests/home/entity-sections-view-render.test.tsx 2>&1 | tail -10
# 기대: 2 failed(history 절 없음 / hideHistory prop 없음 — tsc 오류로도 나타난다)
```

- [ ] **Step 12: 구현 — `src/app/entity-sections-view.tsx` 루프화 + 커밋 E**

① import에 `SECTION_KEYS` 추가: `import { SECTION_KEYS } from "@/db/schema";`
 — 이 파일은 서버 컴포넌트(자식 `SectionEditor`만 클라)라 schema **값** import이 허용된다(같은 파일이 이미 `@/classify/entity-description`의 값을 쓴다).

② props에 1줄 추가(기본 false — 기존 4개 페이지는 호출부 무변):

```ts
  /** 개념 페이지(§4 ⑥)는 절 이력을 큐레이터 원장과 합친 "변경 이력" 블록이 대신 그린다 — 같은 화면에
   *  두 이력이 서면 같은 사건이 두 번 보인다. 다른 페이지는 이 접이식이 유일한 이력이라 기본은 렌더다. */
  hideHistory?: boolean;
```

구조분해도 `const { kind, id, slug, descriptionSource, cwcDescription, sections, view, hideHistory } = props;`로 바꾼다.

③ `const usageText = sections.usage?.text;` 줄 삭제.

④ ② 블록(주석 포함 `{hasContent(usageText) && ( ... )}` 전체, :190-211)을 아래로 교체:

```tsx
      {/* ② definition 외 절들 — **SECTION_KEYS 순서**(= 화면 순서, 개념 층 §4 ②)로 돌고 빈 절은
          블록째 생략한다. 하드코딩 usage 한 절이던 자리: 절이 4개로 늘면서(definition·history·
          usage·related) 같은 JSX를 세 벌 복붙할 이유가 없어졌고, 절이 또 늘어도 여기는 무변이다.
          author·institution은 그 kind 프롬프트가 2절만 만들어 출력이 그대로다(빈 절 스킵).
          cwcText가 null인 이유: CWC 원천이 대응하는 절은 definition뿐이다(§4 층 계약). */}
      {SECTION_KEYS.filter((key) => key !== "definition").map((key) => {
        const text = sections[key]?.text;
        if (!hasContent(text)) return null;
        return (
          <section key={key} style={{ marginTop: 20, maxWidth: 760 }}>
            <h2 style={{ fontSize: 14, color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>
              {SECTION_LABEL_BY_KIND[kind][key]}
            </h2>
            <Markdown content={text} />
            <div style={metaRowStyle}>
              {view.provenance[key] && (
                <InlineSource p={view.provenance[key]!} backPath={backPath} locked={sections[key]?.lockedAt != null} />
              )}
              <SectionEditor
                kind={kind}
                id={id}
                sectionKey={key}
                currentText={sections[key]?.text ?? null}
                locked={sections[key]?.lockedAt != null}
                cwcText={null}
              />
            </div>
            {/* 절마다 독립 판정 — definition만 잠갔으면 다른 절엔 후보 키 자체가 없다. */}
            <UpdateBanner candidates={view.updateCandidates[key]} backPath={backPath} />
          </section>
        );
      })}
```

⑤ ④ 이력 접이식의 조건을 `{!hideHistory && view.history.length > 0 && (`로 바꾼다.

```bash
npx vitest run --maxWorkers=4 tests/home/entity-sections-view-render.test.tsx 2>&1 | tail -6   # 기대: 전량 통과
npx vitest run --maxWorkers=4 tests/home tests/classify 2>&1 | tail -6                          # 회귀 확인
npx tsc --noEmit
```

커밋 메시지(`.git/CM`):

```
feat(sections): 절 블록을 SECTION_KEYS 루프로 — 4절 수용·빈 절 생략 · hideHistory 옵션

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/app/entity-sections-view.tsx tests/home/entity-sections-view-render.test.tsx && git commit -F .git/CM
```

- [ ] **Step 13: 실패 테스트 — 개념 페이지 블록 6개 렌더**

`tests/home/concept-blocks-render.test.tsx` 신설.

```tsx
/**
 * 개념 페이지 블록 정적 렌더(개념 층 §4 — 6블록). page.tsx는 async 서버 컴포넌트라 정적 렌더가
 * 안 되므로, 블록을 컴포넌트로 분리한 경계가 곧 테스트 경계다(tests/home/author-blocks-render.test.tsx
 * 머리주석 계승). ConceptWiki는 그 조립부를 **동기** 컴포넌트로 내린 것이라 블록 **순서**까지 여기서
 * 못박힌다 — 순서가 곧 스펙(§4 ①~⑥)이다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { ReactElement } from "react";
import { ConceptHeader } from "@/app/concepts/concept-header";
import { ConceptLineageBlock } from "@/app/concepts/concept-lineage-block";
import { ConceptUsageTimeline } from "@/app/concepts/concept-usage-timeline";
import { RelatedConceptsBlock } from "@/app/concepts/related-concepts-block";
import { ConceptChangeLog } from "@/app/concepts/concept-change-log";
import { ConceptWiki } from "@/app/concepts/concept-wiki";
import type { ConceptDetail } from "@/classify/lens-queries";
import type { ConceptLineageInfo, TimelineRow } from "@/curate/history";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
function render(el: ReactElement) {
  return renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);
}
const at = new Date("2026-09-10T03:00:00Z");
const PAPER = "00000000-0000-4000-8000-0000000000a1";

const detail: ConceptDetail = {
  methodId: "00000000-0000-4000-8000-000000000001", slug: "attention", name: "Attention",
  fullName: null, description: { text: "정의 본문", source: "curated" }, introducedYear: 2017,
  imageUrl: null, sourcePaperArxivId: "1706.03762", sourcePaperId: PAPER,
  aliases: ["self-attention"], status: "active", mergedIntoSlug: null,
  usage: [{ id: PAPER, title: "Transformer", year: "2017", source: "note_auto" }],
};
const lineage: ConceptLineageInfo = {
  firstPaper: { id: PAPER, title: "Transformer" }, quotes: ["인용 하나", "인용 둘", "인용 셋"],
  createdBy: "auto", createdReason: "노트 제안", createdAt: at,
};

describe("ConceptHeader — ① 이름·별칭·계보 한 줄·배지", () => {
  it("이름·별칭·계보 한 줄('처음: <논문> · 만든 주체')과 1편 배지", () => {
    const html = render(<ConceptHeader detail={{ ...detail }} lineage={lineage} />);
    expect(html).toContain("Attention");
    expect(html).toContain("self-attention");
    expect(html).toContain("처음: Transformer");
    expect(html).toContain("자동(LLM 연결 제안)");
    expect(html).toContain("이 논문에서만"); // usage 1편
  });

  it("2편 이상이면 배지가 없다(파생 규칙 — §2.3)", () => {
    const two = { ...detail, usage: [...detail.usage, { id: "x", title: "BERT", year: "2018", source: "cwc" }] };
    expect(render(<ConceptHeader detail={two} lineage={lineage} />)).not.toContain("이 논문에서만");
  });
});

describe("ConceptLineageBlock — ③ 계보(구 '도입 논문' 흡수)", () => {
  it("처음 논문 링크 · 인용 2개까지 · 주체·시각 · CWC 도입 논문 줄", () => {
    const html = render(<ConceptLineageBlock detail={detail} lineage={lineage} />);
    expect(html).toContain("계보");
    expect(html).toContain(`href="/papers/${PAPER}?from=${encodeURIComponent("/concepts/attention")}"`);
    expect(html).toContain("인용 하나");
    expect(html).toContain("인용 둘");
    expect(html).not.toContain("인용 셋"); // ≤2
    expect(html).toContain("노트 제안");
    expect(html).toContain("arXiv:1706.03762");
  });

  it("처음 논문이 없으면 그 줄만 빠지고 블록은 남는다", () => {
    const html = render(<ConceptLineageBlock detail={{ ...detail, sourcePaperArxivId: null, sourcePaperId: null }}
      lineage={{ ...lineage, firstPaper: null, quotes: [] }} />);
    expect(html).toContain("계보");
    expect(html).not.toContain("처음 나온 논문");
  });
});

describe("ConceptUsageTimeline — ④ 사용 타임라인 + [자동 링크 빼기]", () => {
  it("note_auto 링크에만 빼기 버튼이 선다", () => {
    const html = render(<ConceptUsageTimeline detail={detail} />);
    expect(html).toContain("Transformer");
    expect(html).toContain("자동 링크 빼기");
  });

  it("cwc·manual·note 링크에는 버튼이 없다(사람 승인·재수확 링크는 대상 아님)", () => {
    const html = render(<ConceptUsageTimeline detail={{ ...detail, usage: [{ ...detail.usage[0], source: "cwc" }] }} />);
    expect(html).not.toContain("자동 링크 빼기");
  });
});

describe("RelatedConceptsBlock — ⑤ 관련 개념", () => {
  it("이름 링크 + 유사도 %", () => {
    const html = render(<RelatedConceptsBlock slug="attention" related={[
      { id: "1", slug: "self-attention", name: "Self Attention", sim: 0.9123 },
    ]} />);
    expect(html).toContain('href="/concepts/self-attention');
    expect(html).toContain("91%");
  });

  it("빈 배열이면 블록째 없다(임베딩 없는 개념 — §4 ⑤)", () => {
    expect(render(<RelatedConceptsBlock slug="attention" related={[]} />)).toBe("");
  });
});

describe("ConceptChangeLog — ⑥ 변경 이력", () => {
  const rows: TimelineRow[] = [
    { at, kind: "curate", label: "병합됨: A → B", actor: "llm", reason: "동의어", revisionId: "r1", revertable: true },
    { at, kind: "section", label: "정의 생성", actor: "llm", reason: null, revisionId: null, revertable: false },
  ];
  it("행 라벨·사유가 서고 revertable 행에만 [되돌리기]가 선다", () => {
    const html = render(<ConceptChangeLog methodId={detail.methodId} rows={rows} />);
    expect(html).toContain("병합됨: A → B");
    expect(html).toContain("동의어");
    expect(html).toContain("되돌리기");
    expect(html.match(/되돌리기/g)!).toHaveLength(1); // 절 행에는 없다
  });
  it("행이 없으면 블록째 없다", () => {
    expect(render(<ConceptChangeLog methodId={detail.methodId} rows={[]} />)).toBe("");
  });
});

describe("ConceptWiki — 블록 순서(§4 ①~⑥)", () => {
  it("헤더 → 절 → 계보 → 사용 타임라인 → 관련 개념 → 변경 이력", () => {
    const html = render(
      <ConceptWiki
        detail={detail}
        lineage={lineage}
        sections={{ definition: { text: "정의 본문", actor: "llm", lockedAt: null, updatedAt: at } }}
        view={{ provenance: {}, updateCandidates: {}, history: [] }}
        cwcDescription={null}
        related={[{ id: "1", slug: "self-attention", name: "Self Attention", sim: 0.9 }]}
        timeline={[{ at, kind: "curate", label: "개명됨: A → B", actor: "llm", reason: null, revisionId: "r1", revertable: true }]}
      />,
    );
    const order = ["Attention", "계보", "사용 타임라인", "관련 개념", "변경 이력"].map((s) => html.indexOf(s));
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // 구 "도입 논문" 블록은 계보에 흡수돼 제목이 사라진다(§4 마지막 줄).
    expect(html).not.toContain(">도입 논문<");
  });
});
```

- [ ] **Step 14: 구현 — 블록 컴포넌트 7개(클라 2 포함)**

① `src/app/entity-labels.ts` **끝에 추가**:

```ts
/** 개념을 만든 주체(§2.2) → 화면 문구. 값 어휘는 methods.created_by(cwc|auto|user). */
export const CREATED_BY_LABEL: Record<"cwc" | "auto" | "user", string> = {
  cwc: "CWC 시드", auto: "자동(LLM 연결 제안)", user: "사람",
};
/** 넓은 타입(string) 소비처용 — loadConceptLineage가 createdBy를 string으로 내린다(actionLabel 관례). */
export function createdByLabel(v: string): string {
  return (CREATED_BY_LABEL as Record<string, string>)[v] ?? v;
}
```

② `src/app/concepts/revert-button.tsx`:

```tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiCall } from "@/app/entity-refresh-client";

// 개념 변경 이력의 [되돌리기](§3.3) — 성공하면 router.refresh()로 서버 컴포넌트를 다시 읽는다
// (entity-refresh-button.tsx 관례). 경로의 id는 **보고 있는 개념**의 id다: 병합 원장 행의 method_id는
// 흡수된 from이고 그 페이지는 리다이렉트로 사라진다. T6 라우트는 그 사정을 알고 경로 id를
// `row.methodId` **또는** `row.after.to`로 받아 준다(D-T9-2 · 코디네이터 R7/R20) — 병합은 둘째 가지로,
// 개명·분리·폐기는 첫째 가지로 통과한다. 그래서 여기서 보내는 id는 언제나 detail.methodId 하나다.
export function RevertButton(props: { methodId: string; revisionId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function run() {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    const r = await apiCall<{ ok: true }>(`/api/concepts/${props.methodId}/revert`, "POST", { revisionId: props.revisionId });
    setBusy(false);
    if (!r.ok) { setMsg(r.error); return; }
    router.refresh();
  }

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <button
        onClick={run}
        disabled={busy}
        style={{
          fontSize: 11, padding: "0.15rem 0.6rem", borderRadius: 6, border: "1px solid var(--border)",
          background: "var(--surface)", color: "var(--muted)", cursor: busy ? "default" : "pointer",
        }}
      >
        되돌리기
      </button>
      {msg && <span style={{ fontSize: 11, color: "var(--accent-gold)" }}>{msg}</span>}
    </span>
  );
}
```

③ `src/app/concepts/unlink-auto-button.tsx` — 같은 골격, 문구 "자동 링크 빼기", 호출은
`apiCall<{ ok: true }>(\`/api/concepts/${methodId}/unlink\`, "POST", { paperId })`. 머리주석:

```tsx
// 사용 타임라인의 [자동 링크 빼기](§5 — 구 /inbox 정리 카드의 [해제]가 여기로 이사). source='note_auto'
// 행만 대상이라 버튼도 그 행에만 선다(사람 승인·재수확 링크를 지우면 사람이 안 본 것을 지우는 셈 —
// note-channels.ts unlinkAuto 도크와 같은 판단).
```

④ `src/app/concepts/concept-header.tsx`:

```tsx
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { createdByLabel } from "@/app/entity-labels";
import { fmtDate } from "@/app/format-time";
import type { ConceptDetail } from "@/classify/lens-queries";
import type { ConceptLineageInfo } from "@/curate/history";

// 개념 페이지 ① 헤더(§4): 이름·풀네임·별칭·편수·도입연도 + 계보 한 줄 + "이 논문에서만" 배지 + 지도 링크.
// 배지의 술어는 파생이다(§2.3 — 스키마 없음): 링크 편수 = detail.usage.length.
export function ConceptHeader(props: { detail: ConceptDetail; lineage: ConceptLineageInfo }) {
  const { detail, lineage } = props;
  const backPath = `/concepts/${detail.slug}`;
  const muted: React.CSSProperties = { fontSize: 13, color: "var(--muted)" };
  return (
    <>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <h1 style={{ margin: 0, fontSize: 17 }}>{detail.name}</h1>
        {detail.fullName && detail.fullName !== detail.name && <span style={muted}>{detail.fullName}</span>}
        {detail.introducedYear != null && <span style={muted}>· {detail.introducedYear} 도입</span>}
        <span style={muted}>· {detail.usage.length}편 사용</span>
        {detail.usage.length === 1 && (
          <span style={{ fontSize: 11, color: "var(--accent-gold)", border: "1px solid var(--border)", borderRadius: 999, padding: "1px 8px" }}>
            이 논문에서만
          </span>
        )}
      </div>
      {detail.aliases.length > 0 && (
        <div style={{ ...muted, marginTop: 4 }}>별칭: {detail.aliases.join(" · ")}</div>
      )}
      <div style={{ ...muted, marginTop: 4 }}>
        {lineage.firstPaper && (
          <>
            처음:{" "}
            <Link href={withFrom(`/papers/${lineage.firstPaper.id}`, backPath)} style={{ color: "var(--link)", textDecoration: "none" }}>
              {lineage.firstPaper.title ?? "(제목 없음)"}
            </Link>
            {" · "}
          </>
        )}
        {createdByLabel(lineage.createdBy)} · {fmtDate(lineage.createdAt)}
      </div>
      <div style={{ marginTop: 10 }}>
        <a
          href={withFrom("/graph?mode=concept", backPath)}
          style={{ display: "inline-block", fontSize: 13, color: "var(--accent-teal)", border: "1px solid #2a5a58", borderRadius: 999, padding: "4px 14px", textDecoration: "none" }}
        >
          지도에서 개념 모드 →
        </a>
      </div>
    </>
  );
}
```

⑤ `src/app/concepts/concept-lineage-block.tsx` — h2 "계보" + 처음 논문 줄(`처음 나온 논문`) + 인용 `lineage.quotes.slice(0, 2)` + `createdReason` + 구 "도입 논문" 마크업(허브 링크 / arXiv 링크 + `CollectButton`)을 **그대로 옮긴다**(현 `src/app/concepts/[slug]/page.tsx:100-120` — 앵커 `{/* 도입 논문: 코퍼스 매칭 시 허브 링크, 밖이면 arXiv 외부 링크 + 수집 버튼 */}`부터 그 `)}`까지 — 의 JSX 바이트 이동, h2만 사라지고 "CWC 도입 논문:" 접두 한 줄로). 머리주석:

```tsx
// 개념 페이지 ③ 계보(§2.2): 처음 나온 논문·근거 인용 2개·만든 주체·시각. 구 "도입 논문"(CWC
// source_paper_arxiv_id) 블록을 여기로 흡수했다(§4 마지막 줄) — 같은 질문("이 개념은 어디서 왔나")에
// 두 블록이 따로 답하고 있었다. 인용을 2개로 자르는 것은 화면의 몫이다(로더는 전량을 내린다).
```

⑥ `src/app/concepts/concept-usage-timeline.tsx` — 현 `src/app/concepts/[slug]/page.tsx:122-139`(앵커 `{/* 내 서재 사용 논문 타임라인(연도순) */}` ~ 그 `</section>`)의 타임라인 JSX를 옮기고, 각 행 오른쪽에 `{u.source === "note_auto" && <UnlinkAutoButton methodId={detail.methodId} paperId={u.id} />}`를 붙인다. ⚠ 행 전체를 감싸던 `<Link>` 안에 버튼을 넣으면 클릭이 링크로 먹히므로, **행을 `<div>`로 바꾸고 제목만 `<Link>`로** 감싼다(주석으로 이유 명시).

⑦ `src/app/concepts/related-concepts-block.tsx`:

```tsx
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import type { EmbeddingNeighbor } from "@/curate/embed";

// 개념 페이지 ⑤ 관련 개념(§4): 임베딩 이웃 상위 5 + 유사도 %. 임베딩이 없으면 블록째 생략한다 —
// "관련 개념 없음"은 사실이 아니라 "아직 임베딩이 없다"이고, 그 사정을 화면이 말할 이유가 없다.
// prop 타입이 `EmbeddingNeighbor`인 것은 R18 — T8의 공유 논문 이웃(`NeighborConcept`)과 다른 술어다.
export function RelatedConceptsBlock(props: { slug: string; related: EmbeddingNeighbor[] }) {
  if (props.related.length === 0) return null;
  const backPath = `/concepts/${props.slug}`;
  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={{ fontSize: 14, color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>관련 개념</h2>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {props.related.map((r) => (
          <Link key={r.id} href={withFrom(`/concepts/${r.slug}`, backPath)}
            style={{ fontSize: 13, color: "var(--link)", textDecoration: "none", border: "1px solid var(--border)", borderRadius: 999, padding: "3px 10px" }}>
            {r.name} <span style={{ color: "var(--muted)" }}>{Math.round(r.sim * 100)}%</span>
          </Link>
        ))}
      </div>
    </section>
  );
}
```

⑧ `src/app/concepts/concept-change-log.tsx` — 행 목록(시각 `fmtAbs` · 라벨 · actor 문구 · reason · revertable이면 `<RevertButton>`), 빈 배열이면 `null`. 머리주석:

```tsx
// 개념 페이지 ⑥ 변경 이력(§3.3 K5): 절 이력과 큐레이터 원장을 합친 한 타임라인. 병합 규칙·라벨은
// 전부 loadConceptTimeline이 정했고 여기는 그리기만 한다(같은 규칙이 화면에도 살면 두 벌이 된다).
```

⑨ `src/app/concepts/concept-wiki.tsx` — ①~⑥ 조립(**async 아님**):

```tsx
import { ConceptMarkdown } from "@/app/lens-markdown";
import { descriptionSourceLabel, type EntitySectionEntry } from "@/classify/entity-description";
import { EntitySectionsView } from "@/app/entity-sections-view";
import type { EntityHistoryView } from "@/classify/entity-history";
import type { ConceptDetail } from "@/classify/lens-queries";
import type { ConceptLineageInfo, TimelineRow } from "@/curate/history";
import type { EmbeddingNeighbor } from "@/curate/embed";
import { ConceptHeader } from "./concept-header";
import { ConceptLineageBlock } from "./concept-lineage-block";
import { ConceptUsageTimeline } from "./concept-usage-timeline";
import { RelatedConceptsBlock } from "./related-concepts-block";
import { ConceptChangeLog } from "./concept-change-log";

// 개념 페이지 본문 = 위키(§4): ① 헤더 ② 절 4개 ③ 계보 ④ 사용 타임라인 ⑤ 관련 개념 ⑥ 변경 이력.
// page.tsx가 아니라 여기가 조립하는 이유: async 서버 컴포넌트는 정적 렌더가 안 돼 **블록 순서**를
// 테스트할 수 없다(tests/home/author-blocks-render.test.tsx 머리주석). 로드는 페이지, 순서는 여기.
// hideHistory: ⑥이 절 이력까지 품으므로 절 블록의 이력 접이식은 끈다(같은 사건이 두 번 보인다).
export function ConceptWiki(props: {
  detail: ConceptDetail;
  lineage: ConceptLineageInfo;
  sections: EntitySectionEntry;
  view: EntityHistoryView;
  cwcDescription: string | null;
  related: EmbeddingNeighbor[];
  timeline: TimelineRow[];
}) {
  const { detail, lineage, sections, view, cwcDescription, related, timeline } = props;
  const sourceLabel = descriptionSourceLabel(detail.description.source);
  return (
    <>
      <ConceptHeader detail={detail} lineage={lineage} />

      {/* ② 절 — 정의 본문은 페이지 층이 그린다(lens-queries 계약: 본문·출처는 description 단일 원천). */}
      {detail.description.text ? (
        <div style={{ marginTop: 16, maxWidth: 760 }}>
          {sourceLabel && <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 6 }}>{sourceLabel}</div>}
          <ConceptMarkdown content={detail.description.text} />
        </div>
      ) : (
        <p style={{ fontSize: 14, color: "var(--muted)", marginTop: 16 }}>아직 정의가 없습니다.</p>
      )}
      <EntitySectionsView
        kind="method" id={detail.methodId} slug={detail.slug}
        descriptionSource={detail.description.source} cwcDescription={cwcDescription}
        sections={sections} view={view} hideHistory
      />

      <ConceptLineageBlock detail={detail} lineage={lineage} />
      <ConceptUsageTimeline detail={detail} />
      <RelatedConceptsBlock slug={detail.slug} related={related} />
      <ConceptChangeLog methodId={detail.methodId} rows={timeline} />
    </>
  );
}
```

```bash
npx vitest run --maxWorkers=4 tests/home/concept-blocks-render.test.tsx 2>&1 | tail -8   # 기대: 12 passed
npx tsc --noEmit
```

- [ ] **Step 15: `page.tsx` 재작성(리다이렉트·폐기) + 커밋 F**

`src/app/concepts/[slug]/page.tsx` 전량 교체:

```tsx
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { db } from "@/db/client";
import { conceptDetail } from "@/classify/lens-queries";
import { loadCwcDescription, loadEntitySections } from "@/classify/entity-description";
import { loadEntityHistory } from "@/classify/entity-history";
import { loadConceptLineage, loadConceptTimeline } from "@/curate/history";
import { loadRelatedConcepts } from "@/curate/embed";
import { ConceptWiki } from "@/app/concepts/concept-wiki";
import { t } from "@/app/terms";

// 개념 상세 /concepts/[slug] = 위키(개념 층 §4). 이 파일은 **로드와 라우팅 판정만** 한다 —
// 블록 순서·마크업은 ConceptWiki(동기 컴포넌트 = 테스트 경계)가 든다.
//   status=merged → merged_into_id의 slug로 redirect(§3.3 — 구 notFound는 병합을 "삭제"처럼 보이게 했다)
//   status=discarded → notFound(폐기는 되살릴 링크가 없다)
// force-dynamic: 되돌리기·자동 링크 빼기가 router.refresh()로 이 페이지를 다시 읽는다.
export const dynamic = "force-dynamic";

export default async function ConceptDetailPage(props: { params: Promise<{ slug: string }> }) {
  const { slug } = await props.params;
  const detail = await conceptDetail(db, decodeURIComponent(slug));
  if (!detail) notFound();
  if (detail.status === "discarded") notFound();
  if (detail.status === "merged") {
    // 흡수 대상을 못 풀면(원장 손상) 리다이렉트할 곳이 없다 — 죽은 개념을 그리느니 404가 정직하다.
    if (detail.mergedIntoSlug == null) notFound();
    redirect(`/concepts/${detail.mergedIntoSlug}`);
  }

  // 절 스냅샷은 렌더용으로 한 번만 읽어 이력 로더에 넘긴다(이중 로드 제거 — loadEntityHistory 계약).
  const sections = (await loadEntitySections(db, "method", [detail.methodId])).get(detail.methodId) ?? {};
  const view = await loadEntityHistory(db, "method", detail.methodId, sections);
  // 타임라인에도 그 스냅샷 기반 이력을 그대로 넘긴다(D-T9-1) — 세 로드는 서로 독립이라 병렬.
  const [cwcDescription, lineage, timeline, related] = await Promise.all([
    detail.description.source === "curated"
      ? loadCwcDescription(db, "method", detail.methodId)
      : detail.description.text,
    loadConceptLineage(db, detail.methodId),
    loadConceptTimeline(db, detail.methodId, view),
    loadRelatedConcepts(db, detail.methodId),
  ]);

  return (
    <main style={{ maxWidth: 860, margin: "0 auto", padding: "1rem" }}>
      <p style={{ fontSize: 13, marginTop: 0 }}>
        <Link href="/concepts" style={{ color: "var(--link)", textDecoration: "none" }}>← {t("concepts")}</Link>
      </p>
      <ConceptWiki
        detail={detail} lineage={lineage} sections={sections} view={view}
        cwcDescription={cwcDescription} related={related} timeline={timeline}
      />
    </main>
  );
}
```

```bash
npx vitest run --maxWorkers=4 tests/home tests/curate tests/classify 2>&1 | tail -6
npx tsc --noEmit
grep -rn "도입 논문" src/app/concepts | grep -v "concept-lineage-block" ; echo "---"   # 기대: 출력 없음
```

커밋 메시지(`.git/CM`):

```
feat(concepts): 개념 페이지 위키화 — 헤더 계보·4절·계보 블록·관련 개념·변경 이력(되돌리기)·자동 링크 빼기

merged는 흡수한 개념으로 redirect, discarded는 404. 도입 논문(CWC) 블록은 계보에 흡수했다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/app/entity-labels.ts src/app/concepts/concept-header.tsx src/app/concepts/concept-lineage-block.tsx \
  src/app/concepts/concept-usage-timeline.tsx src/app/concepts/related-concepts-block.tsx \
  src/app/concepts/concept-change-log.tsx src/app/concepts/revert-button.tsx \
  src/app/concepts/unlink-auto-button.tsx src/app/concepts/concept-wiki.tsx \
  "src/app/concepts/[slug]/page.tsx" tests/home/concept-blocks-render.test.tsx && git commit -F .git/CM
```

- [ ] **Step 16: 실패 테스트 — `/concepts` 목록 본문(필터 토글·제안 배지)**

`tests/home/concept-list-render.test.tsx` 신설.

```tsx
/**
 * /concepts 목록 본문(개념 층 §2.3·§4 끝) — 단일 논문 필터 토글과 큐레이터 제안 배지.
 * page.tsx는 async라 본문을 동기 컴포넌트로 내렸고(ConceptWiki와 같은 판단) 여기가 그 경계다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { ConceptListBody } from "@/app/concepts/concept-list-body";
import type { ConceptListItem } from "@/classify/lens-queries";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const rows: ConceptListItem[] = [
  { methodId: "1", slug: "attention", name: "Attention", count: 2, introducedYear: 2017, imageUrl: null },
  { methodId: "2", slug: "dropout", name: "Dropout", count: 1, introducedYear: null, imageUrl: null },
];
const render = (onlySingle: boolean, proposalCount = 0) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <ConceptListBody rows={rows} onlySingle={onlySingle} proposalCount={proposalCount} />
    </AppRouterContext.Provider>,
  );

describe("ConceptListBody", () => {
  it("기본은 전량 + 1편 카드에 '이 논문에서만' 배지, 토글 링크는 필터 켜기", () => {
    const html = render(false);
    expect(html).toContain("Attention");
    expect(html).toContain("Dropout");
    expect(html).toContain("이 논문에서만");
    expect(html).toContain('href="/concepts?only=single"');
  });

  it("only=single이면 1편 개념만 남고 토글은 끄기로 바뀐다", () => {
    const html = render(true);
    expect(html).not.toContain(">Attention<");
    expect(html).toContain("Dropout");
    expect(html).toContain('href="/concepts"');
  });

  it("제안 수가 0보다 크면 /status로 가는 배지가 선다(0이면 없다)", () => {
    expect(render(false, 3)).toContain("큐레이터 제안 3");
    expect(render(false, 3)).toContain('href="/status"');
    expect(render(false, 0)).not.toContain("큐레이터 제안");
  });
});
```

- [ ] **Step 17: 구현 — `concept-list-body.tsx` + `concepts/page.tsx` + 커밋 G**

`src/app/concepts/concept-list-body.tsx` 신설 — 현 `page.tsx`의 카드 그리드(`:30-78`, 앵커 `gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))"`)를 **마크업 그대로** 옮기고, 문구 3곳("2편 이상" 소개줄 `:21` · 빈 상태 `:27` · 카드 편수 줄 `:71`)만 1편 기준으로 고친 전문:

```tsx
import Link from "next/link";
import type { ConceptListItem } from "@/classify/lens-queries";

// /concepts 본문(§2.3): 카드 그리드 + "이 논문에서만" 필터 토글 + 큐레이터 제안 배지.
// 필터가 searchParams인 이유: 토글 상태가 URL에 있어야 공유·뒤로가기가 성립한다(리포 관례 — ?mode=focus).
// 필터링을 서버 쿼리가 아니라 여기서 하는 이유: 모집단이 147종 규모라 두 번째 쿼리를 둘 이유가 없다.
// 문구가 "2편 이상"에서 바뀐 이유: 자동 승인(§2.1) 뒤로 1편 개념이 예외가 아니라 정상 상태다(D-T9-3).
export function ConceptListBody(props: { rows: ConceptListItem[]; onlySingle: boolean; proposalCount: number }) {
  const { rows, onlySingle, proposalCount } = props;
  const shown = onlySingle ? rows.filter((c) => c.count === 1) : rows;
  const soloCount = rows.filter((c) => c.count === 1).length;
  const linkStyle: React.CSSProperties = { color: "var(--link)", textDecoration: "none" };
  const pillStyle: React.CSSProperties = {
    ...linkStyle, border: "1px solid var(--border)", borderRadius: 999, padding: "1px 8px",
  };

  return (
    <>
      <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        내 서재 논문이 사용한 방법·개념입니다.
        {/* 제안 배지 — 큐레이터가 사람 판단을 기다리는 수(§3.2 강등분 포함). 0이면 아예 안 선다. */}
        {proposalCount > 0 && (
          <Link href="/status" style={{ ...pillStyle, color: "var(--accent-gold)" }}>
            큐레이터 제안 {proposalCount}
          </Link>
        )}
        <span style={{ marginLeft: "auto" }}>개념 {shown.length}개</span>
        {/* 토글은 Link 한 줄 — 상태가 URL에 있으니 클라 컴포넌트가 필요 없다. */}
        <Link href={onlySingle ? "/concepts" : "/concepts?only=single"} style={pillStyle}>
          {onlySingle ? "전체 보기" : `이 논문에서만 ${soloCount}`}
        </Link>
      </p>

      {shown.length === 0 ? (
        <p style={{ color: "var(--muted)" }}>
          {onlySingle
            ? "이 논문에서만 쓰인 개념이 없습니다."
            : "아직 개념이 없습니다. 논문을 수집하면 노트가 개념을 만들고 여기에 실체화됩니다."}
        </p>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
            gap: 10,
            marginTop: 12,
          }}
        >
          {shown.map((c) => (
            <Link
              key={c.methodId}
              href={`/concepts/${c.slug}`}
              style={{ textDecoration: "none", color: "inherit" }}
            >
              <article
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  background: "var(--surface)",
                  padding: "12px 14px",
                  display: "flex",
                  gap: 10,
                  alignItems: "flex-start",
                  minHeight: 64,
                }}
              >
                {c.imageUrl ? (
                  // 소형 썸네일 — 실패 시 alt만(레이아웃 불변). 다크 배경 대비 surface 배경.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={c.imageUrl}
                    alt=""
                    style={{ width: 40, height: 40, objectFit: "contain", borderRadius: 6, background: "var(--surface)", border: "1px solid var(--border)", flex: "0 0 auto" }}
                  />
                ) : (
                  // 썸네일 없음 — 동일 크기 placeholder(정렬 고정).
                  <div style={{ width: 40, height: 40, borderRadius: 6, background: "var(--surface)", border: "1px solid var(--border)", flex: "0 0 auto" }} />
                )}
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text)", lineHeight: 1.3 }}>{c.name}</div>
                  <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4, display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <span>{c.count}편</span>
                    {c.introducedYear != null && <span>· {c.introducedYear}</span>}
                    {/* 1편 배지 — 개념 페이지 헤더와 같은 술어(링크 편수)다(§2.3). */}
                    {c.count === 1 && <span style={{ color: "var(--accent-gold)" }}>· 이 논문에서만</span>}
                  </div>
                </div>
              </article>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
```

`src/app/concepts/page.tsx` 전량 교체(로드·판정만 — 본문은 위 동기 컴포넌트가 든다):

```tsx
import { db } from "@/db/client";
import { conceptList } from "@/classify/lens-queries";
import { listProposals } from "@/curate/proposals";
import { tFull } from "@/app/terms";
import LensTabs from "@/app/lens-tabs";
import { ConceptListBody } from "@/app/concepts/concept-list-body";

// 개념 렌즈 /concepts(개념 층 §2.3): 1편 이상 활성 개념 전량 + "이 논문에서만" 필터 + 제안 배지.
// 구 도크의 "자동 실체화 = 2편 이상"은 폐기됐다(자동 승인 §2.1 — D-T9-3). 필터는 searchParams라
// 이 파일은 읽기 두 번과 판정 한 줄이 전부다.
export const dynamic = "force-dynamic";

export default async function ConceptsPage(props: { searchParams: Promise<{ only?: string }> }) {
  const { only } = await props.searchParams;
  const [concepts, proposals] = await Promise.all([conceptList(db), listProposals(db)]);
  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: "1rem" }}>
      {/* G-3 E: Explore 렌즈 허브 — 4렌즈 인접 전환 탭. */}
      <LensTabs current="concepts" />
      {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가, terms.ts 단일 원천). */}
      <h1 style={{ marginBottom: 4 }}>{tFull("concepts")}</h1>
      <ConceptListBody rows={concepts} onlySingle={only === "single"} proposalCount={proposals.length} />
    </main>
  );
}
```

```bash
npx vitest run --maxWorkers=4 tests/home/concept-list-render.test.tsx 2>&1 | tail -6   # 기대: 3 passed
npx tsc --noEmit
```

커밋 메시지(`.git/CM`):

```
feat(concepts): /concepts 목록 — 1편 개념 배지·'이 논문에서만' 필터 토글·큐레이터 제안 배지

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/app/concepts/concept-list-body.tsx src/app/concepts/page.tsx tests/home/concept-list-render.test.tsx && git commit -F .git/CM
```

- [ ] **Step 18: 실패 테스트 — 그래프 개념 허브 `paperCount`**

`tests/graph/concept-hubs.test.ts` 신설.

```ts
/**
 * 개념 모드 허브 집계(개념 층 §2.3 — 1편 개념 노드 흐리게)의 순수 규칙.
 *
 * 서버가 개념 노드를 만들지 않는다(query2.ts:281 — 위키 동결로 08-04 제거)는 것이 이 파일의 전제다:
 * 개념 허브는 클라가 methodSlugs로 직접 배치하므로 paperCount도 클라 집계다. 그 집계가
 * graph3-client의 useMemo 안에만 있으면 계약 테스트가 루프의 **사본**을 검증하게 되므로
 * (area-legend.ts areaCountsFromNodes 도크와 같은 판단) 규칙만 여기로 뽑는다.
 */
import { describe, it, expect } from "vitest";
import { CONCEPT_HUB_MAX, conceptHubsFromNodes } from "@/graph/concept-hubs";

const node = (kind: string, mapStatus: string, methodSlugs: string[]) => ({ kind, mapStatus, methodSlugs });

describe("conceptHubsFromNodes", () => {
  it("보이는 논문(kind=paper ∧ mapStatus=active)만 세고 편수 내림 → slug 오름", () => {
    const hubs = conceptHubsFromNodes([
      node("paper", "active", ["attention", "dropout"]),
      node("paper", "active", ["attention"]),
      node("paper", "shelved", ["attention"]),   // 도크 대기 — 안 센다(§6.6 ①)
      node("stub", "active", ["attention"]),     // 논문 아님
      node("paper", "active", ["batchnorm"]),
    ]);
    expect(hubs).toEqual([
      { slug: "attention", paperCount: 2 },
      { slug: "batchnorm", paperCount: 1 },
      { slug: "dropout", paperCount: 1 },
    ]);
  });

  it("상위 12개까지만(CONCEPT_HUB_MAX — 구 top12 규칙 그대로)", () => {
    const hubs = conceptHubsFromNodes(
      Array.from({ length: 20 }, (_, i) => node("paper", "active", [`m${String(i).padStart(2, "0")}`])),
    );
    expect(hubs).toHaveLength(CONCEPT_HUB_MAX);
    expect(CONCEPT_HUB_MAX).toBe(12);
  });

  it("논문이 없으면 빈 배열", () => {
    expect(conceptHubsFromNodes([])).toEqual([]);
  });
});
```

- [ ] **Step 19: 구현 — `src/graph/concept-hubs.ts` + `graph3-client` 배선 + 커밋 H**

`src/graph/concept-hubs.ts` 신설:

```ts
/**
 * 개념 모드 허브 집계(§1.6 배치 + 개념 층 §2.3 배지) — 클라 안전 순수 모듈(react·db 미의존).
 * 규칙은 구 graph3-client의 conceptTop12 useMemo 그대로다(모집단·정렬·상한 무변). 달라진 것은
 * **paperCount를 버리지 않고 함께 내린다**는 점뿐 — 1편 개념 허브를 흐리게 그리는 술어가 그것이다.
 */
export type ConceptHub = { slug: string; paperCount: number };
/** 허브 상한 — 구 top12의 12. 배치(conceptLayout)가 등간격 원에 세우는 수다. */
export const CONCEPT_HUB_MAX = 12;

export function conceptHubsFromNodes(
  nodes: readonly { kind: string; mapStatus: string; methodSlugs: string[] }[],
): ConceptHub[] {
  const counts = new Map<string, number>();
  for (const n of nodes) {
    if (n.kind !== "paper" || n.mapStatus !== "active") continue; // §6.6 ① — 허브 선정도 보이는 것 기준
    for (const m of n.methodSlugs) counts.set(m, (counts.get(m) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, CONCEPT_HUB_MAX)
    .map(([slug, paperCount]) => ({ slug, paperCount }));
}
```

`src/app/graph/graph3-client.tsx` 3곳:

① import 추가: `import { conceptHubsFromNodes } from "@/graph/concept-hubs";`

② `conceptTop12` useMemo(:931-937)를 교체:

```tsx
  // concept 배치(§1.6): top12 메서드 허브 원+논문 위성 링. 집계 규칙은 concept-hubs.ts(순수·테스트됨).
  const conceptHubs = useMemo(() => conceptHubsFromNodes(graph.nodes), [graph]);
  const conceptTop12 = useMemo(() => conceptHubs.map((h) => h.slug), [conceptHubs]);
```

③ 허브 크롬 루프(:2364-2377)의 `for (const slug of conceptTop12) {`를 아래로 교체(본문의 `slug`는 `hub.slug`로):

```tsx
            for (const hub of conceptHubs) {
              const t = conceptPos.get(`method:${hub.slug}`);
              if (!t) continue;
              // 1편 개념(§2.3 "이 논문에서만")은 흐리게 — 카탈로그에 갓 들어온 파편이 굵은 허브와
              // 같은 무게로 보이면 지도가 거짓말을 한다. 술어는 페이지 배지와 같은 링크 편수다.
              const solo = hub.paperCount === 1;
              ctx.globalAlpha = solo ? 0.35 : 0.85;
              ctx.fillStyle = "rgba(200,210,235,1)";
              ctx.fillText(hub.slug, t.x, t.y);
              // 허브 마커: 작은 링
              ctx.globalAlpha = solo ? 0.15 : 0.35;
```

(나머지 `strokeStyle`~`ctx.stroke()`와 닫는 중괄호는 무변.)

```bash
npx vitest run --maxWorkers=4 tests/graph 2>&1 | tail -6   # 기대: concept-hubs 3 passed + 기존 graph 전량 초록
npx tsc --noEmit
```

커밋 메시지(`.git/CM`):

```
feat(graph): 개념 허브 집계를 순수 모듈로 + paperCount 동반 — 1편 개념 허브는 흐리게

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/graph/concept-hubs.ts src/app/graph/graph3-client.tsx tests/graph/concept-hubs.test.ts && git commit -F .git/CM
```

- [ ] **Step 20: 전량 검증**

```bash
npx vitest run --maxWorkers=4 tests/curate/history.test.ts tests/curate/related-concepts.test.ts \
  tests/home/concept-blocks-render.test.tsx tests/home/concept-list-render.test.tsx \
  tests/home/entity-sections-view-render.test.tsx tests/classify/lens-queries.test.ts \
  tests/graph/concept-hubs.test.ts 2>&1 | tail -8
npx vitest run --maxWorkers=4 2>&1 | tail -8     # 기대: Step 0의 N0 + 신규분, 실패 0
npx tsc --noEmit                                  # 기대: 0 오류
git status --short                                # 기대: 미커밋 잔여 없음(.claude/·output/ 제외)
grep -rn "TBD\|적절히\|TODO" src/curate/history.ts src/app/concepts src/graph/concept-hubs.ts   # 기대: 0건
```

---

### Task 10: 문서 — ARCHITECTURE §5 "K — 개념 층 사이클" 배너 · §2 확장 체크리스트 절 키 확장 항목 · §5 "J — 인박스 여정 사이클" 배너 현행화(정리 카드/suggest) (스펙 전체 · docs 단독 · 실측·커밋 뒤 채우기는 코디네이터)

> **구현자 제약(HEADER 재기재):** `claude -p`·codex·데몬(`scripts/note-run.ts`)·`register-task`·dev 서버 재시작·실 네트워크·실DB 쓰기 금지 — 마이그레이션은 이미 T1이 생성·적용 대상(적용 자체는 코디네이터 몫). `git add` 경로 열거(`.claude/`·`storage/`·`output/`·`.superpowers/` 금지), 메시지는 `git commit -F <file>`(BOM 금지), 끝에 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`. `docs/ARCHITECTURE.md`는 **Edit 단일 줄 치환만**(CRLF 보존) — PowerShell `Get-Content`/`Set-Content`/`Out-File`/`sed -i`/전체 재저장 금지. 전량 검증은 `npx vitest run --maxWorkers=4` + `npx tsc --noEmit`.
>
> **파일 성질(착수 전 필독):** `docs/ARCHITECTURE.md`는 **CRLF · UTF-8 · 매우 긴 줄(최대 1,454자, 실측 2026-09-20)** 파일이다(`file docs/ARCHITECTURE.md` → `with CRLF line terminators`). 편집은 Edit 도구의 단일 줄 치환만 — `old_string`은 현재 파일의 **한 줄 전체** 또는 **그 줄 안의 고유 부분 문자열**이어야 한다. 착수 시 `git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md`가 **빈 출력**임을 먼저 확인한다(2026-09-20 실측: 작업 트리 변경 0 — `git status --porcelain`은 `?? .claude/`·`?? output/`뿐).
>
> **선행 조건:** T1~T9가 전부 커밋되어 있어야 한다. 이 태스크는 다른 태스크가 만든 심볼 이름을 문서에 옮기기만 하므로, 코드가 스켈레톤 Interfaces와 다르게 나왔다면(예: `autoApproveConcept`가 다른 이름으로 바뀌었다면) **문서가 아니라 코드가 정본**이라 실제 심볼을 grep으로 재확인하고 그에 맞춰 쓴다. 착수 전 확인:
> ```bash
> grep -n "export function autoApproveConcept" src/notes/auto-approve.ts
> grep -n "export const AUTO_FOLD_MIN_SCORE" src/notes/auto-approve.ts
> grep -n "export const CURATE_PAIR_MIN_SIM\|export const CURATE_BATCH_MAX" src/curate/candidates.ts
> grep -n "METHOD_REVISION_ACTIONS\|METHOD_REVISION_STATUSES" src/db/schema.ts
> grep -n "SECTION_KEYS = " src/db/schema.ts   # ["definition","history","usage","related"] 4개여야 한다(T1 완료 확인)
> grep -n "ENRICH_SECTION_LABELS\|SECTION_LABEL_BY_KIND" src/notes/prompts.ts src/app/entity-labels.ts   # 둘 다 있어야 한다(T1 Step 11 산출 — T8 아님, A16 확인)
> grep -n "export const PROMPT_SECTION_KEYS" src/classify/entity-kind-tables.ts   # Record<EntityKind, readonly SectionKey[]>여야 한다(T1 완료 확인, B17이 참조)
> grep -n 'JourneyStage = ' src/journey/stage.ts   # "repair" | "confirm_meta" | "done" (suggest 없음, T3 완료 확인)
> ls drizzle/0049_concept_layer.sql
> ```
> 하나라도 어긋나면 **멈추고 코디네이터에게 보고**한다.

**Files:**
- Modify `docs/ARCHITECTURE.md` — 착수 시점 줄 번호 기준 **4자리**(T1~T9는 이 파일을 건드리지 않으므로 아래 번호는 실측 2026-09-20 그대로 유효할 것으로 기대되나, Step 1에서 `grep -n`으로 다시 확인 후 편집한다):
  - §2 확장 체크리스트 `:164`(`- tsc 강제(schema enum에 kind 추가 시 빨강): 정의 **9자리** — ...` 줄) — E1 tsc 강제 자리 "9자리"→"10자리" 치환, `PROMPT_SECTION_KEYS` 신설 반영 (Step 2 치환 1, B17)
  - §2 확장 체크리스트 `:197`(`**새 허브 레인(E4, 커밋 d539ed8)**...` 줄) 뒤 — 절 키 확장 항목 삽입 (Step 2 치환 2)
  - §5 `:322`(`### G — 성장 관측 …`) **앞** — K 배너 블록 삽입 (Step 3)
  - §5 J 배너 마지막 줄 `:320`(`...발단: Gemini 보고서(2312.11805)가 S2 404로 needs_review에 갇힘.`으로 끝나는 줄) — 현행화 문장 추가 (Step 4)
- **생성 금지 / 무접촉**: `README.md`(리포에 존재하지 않음 — 실측 확인만, Step 6) · `.env.example`(무변 확인만, Step 6) · `tests/docs/*`(디렉터리 자체가 존재하지 않는다 — 실측 2026-09-20 `ls tests/docs` 결과 없음. 문서 대조 테스트가 없으므로 이 태스크가 새로 만들지 않는다 — 스펙·스켈레톤 어디에도 그런 요구가 없다) · `tests/notes/stage-names.test.ts`(수정 없음 — Step 5에서 이유를 실측으로 못박는다).

**Interfaces:**
- **Consumes**(전부 앞 태스크가 이미 커밋한 사실 — T10은 이름을 문서에 기록만 한다):
  - T1 `methods.createdBy`(cwc/auto/user)·`firstPaperId`·`createdReason`·`mergedIntoId` · origin enum `["cwc","promoted","auto"]` · status enum `["active","pending","merged","discarded"]` · `methodEmbeddings` · `methodRevisions`(`METHOD_REVISION_ACTIONS`·`METHOD_REVISION_STATUSES`) · `jobRuns.job` +`"curate"` · `SECTION_KEYS`(4) · `ENRICH_SECTION_LABELS`/`SECTION_LABEL_BY_KIND` 5 kind × 4키(Step 11 ②③ 산출 — A16, T8이 아니라 T1) · `drizzle/0049_concept_layer.sql`
  - T2 `src/notes/auto-approve.ts`(`AUTO_FOLD_MIN_SCORE=0.6`·`autoApproveConcept`·`AutoApproveOutcome`)
  - T3 `JourneyStage = "repair"|"confirm_meta"|"done"` · `POST /api/concepts/[id]/unlink`
  - T4 `src/curate/embed.ts`(`refreshMethodEmbedding`·`cosine`) · `src/curate/candidates.ts`(`CURATE_PAIR_MIN_SIM=0.86`·`CURATE_BATCH_MAX=30`·`collectCandidates`)
  - T5 `src/curate/{prompt,parse,guards,apply}.ts`(`parseCurateOutput`·`userTouched`·`applyCurateDecision`)
  - T6 `src/curate/revert.ts`(`revertMethodRevision`) · `src/curate/proposals.ts`(`applyProposal`·`dismissProposal`·`listProposals`)
  - T7 `src/curate/run.ts`(`runCurate`·`CurateRunSummary`) · `LoopSignal`+`"curate"` · `LoopAction`+`{kind:"drain_curate"}` · `POST /api/notes/curate-now`
  - T8 enrich 대상 정렬 `pending_first`(`ENRICH_SECTION_LABELS`/`SECTION_LABEL_BY_KIND`는 T1 산출이라 위 T1 항목으로 옮김 — A16, T8은 그 표를 읽기만 한다)
  - T9 `src/curate/history.ts`(`loadConceptTimeline`·`loadConceptLineage`·`TimelineRow`)
- **Produces**(뒤 태스크 없음 — 마지막 태스크): `docs/ARCHITECTURE.md` §5 **K 배너**(다음 사이클 = 앵커 묶음의 브리프 재료) · §2 확장 체크리스트 **절 키 확장 항목**(다음에 SECTION_KEYS를 또 넓히는 사이클이 읽을 자리) · §5 **J 배너 현행화 문장**(정리 카드/suggest UI 단계가 이제 없다는 것을 J를 읽는 사람에게 알리는 유일한 자리).

**Notes(스코프 경계 — 코디네이터 지시 그대로):** 이 태스크는 §5 K 배너·§2 체크리스트 한 자리·§5 J 배너 현행화 **셋만** 한다. §2 "상태 소유권 표"에 `src/curate/*`·`methodEmbeddings`·`methodRevisions` 행을 등재하는 것은 §2 규약("새 쓰기 경로는 여기 등재가 곧 승인")상 정당해 보이지만 **코디네이터가 이 태스크의 범위에서 명시적으로 제외**했으므로 손대지 않는다 — 위험 대장에 올릴 항목으로 최종 보고에만 적는다.

---

- [ ] **Step 1: 착수 확인(읽기만 — 편집 0)**

```bash
git branch --show-current
git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md      # 빈 출력이어야 한다
git status --porcelain -- docs/                          # 빈 출력이어야 한다
file docs/ARCHITECTURE.md                                # "with CRLF line terminators" 포함
grep -n '^### G — 성장 관측' docs/ARCHITECTURE.md        # 1줄 — K 배너 삽입 지점
grep -n '새 허브 레인(E4' docs/ARCHITECTURE.md            # 1줄 — 절 키 확장 항목 삽입 지점
grep -n '발단: Gemini 보고서(2312.11805)' docs/ARCHITECTURE.md   # 1줄 — J 배너 현행화 지점
grep -c '정의 \*\*9자리\*\*' docs/ARCHITECTURE.md          # 1 (E1 형식 확인용 — Step 2 치환 2가 이 형식을 베끼고, 치환 1이 같은 줄의 "9자리"를 "10자리"로 직접 고친다)
grep -c '정의 \*\*9자리\*\* —' docs/ARCHITECTURE.md         # 1 — Step 2 치환 1의 old_string이 겨냥하는 정확한 자리(뒤에 em dash가 붙은 것은 이 하나뿐, B17)
grep -c 'PROMPT_SECTION_KEYS' docs/ARCHITECTURE.md          # 0 — 아직 없다(Step 2 치환 1이 처음 심는다)
```

빈 출력이 아니거나 위 grep이 기대와 다르면 **멈추고 코디네이터에 보고**한다(타 세션 미커밋 변경이 섞이면 CRLF 파손 감지가 무력해진다 — 이 프로젝트의 알려진 운영 함정).

---

- [ ] **Step 2: §2 확장 체크리스트 — E1 tsc 강제 자리 10자리 갱신(치환 1, B17) + "절 키 확장" 항목 신설(치환 2, 체크리스트 한 자리)**

**치환 1 — E1 "정의 9자리"를 "10자리"로(`PROMPT_SECTION_KEYS` 신설 반영):**

§2의 E1(새 엔티티 kind 확장) 항목 중 tsc 강제 자리 문장(`:164`)은 "새 kind를 추가할 때 자동으로 빨개지는 표"를 센 것이다. 개념 층 K 사이클(T1)이 `src/classify/entity-kind-tables.ts`에 `PROMPT_SECTION_KEYS: Record<EntityKind, readonly SectionKey[]>`(kind → `ENRICH_SECTION_KEYS`|`PROFILE_SECTION_KEYS` 중 하나, task-1.md Step 8·`:651-656`)를 신설한다 — 이것은 kind로 인덱싱되는 `Record<EntityKind, …>`라 **다음 kind 확장이 빠뜨리면 TS2739/TS2741**로 빨개지는, 이 표의 **10번째 tsc 강제 자리**다. `ENRICH_SECTION_KEYS`·`PROFILE_SECTION_KEYS` 자체는 kind로 인덱싱되지 않는 평범한 `readonly SectionKey[]`(task-1.md `:646`·`:649` 실측)라 자리 수에 넣지 않는다 — `PROMPT_SECTION_KEYS` 하나만 추가한다.

같은 줄 뒤쪽의 "저자 실측 10자리"(인덱싱 소비처)·"**기관 재실측(2026-09)**: 정의 9자리·인덱싱 10자리 **그대로 재현**"·"정의 **9자리**가 빨강"은 저자·기관 사이클 **시점의 실측 기록**이다(그 사이클엔 9자리가 맞았다) — §5 J 배너 Step 4와 같은 원칙(역사 기록은 존치)으로 **손대지 않는다**. 바꾸는 것은 줄 맨 앞의 "현재" 선언 하나뿐이다.

`old_string`(파일 전체에서 고유 — `:164`의 첫 절, 실측 2026-09-20 — 뒤에 `—`(em dash)가 붙은 "정의 **9자리**"는 이 자리 하나뿐이다):
```
정의 **9자리** — `entity-kind-tables.ts`의 ENTITY_KIND_TABLES(테이블·컬럼 좌표 — link.quotes는 `AnyPgColumn | null`: 링크 테이블에 quotes가 없는 kind(paper_authors)를 null로 표면화)·ENTITY_NOT_FOUND·ENRICH_ALLOWED_TOOLS(구 PASS_D_ALLOWED_TOOLS)·**ENRICH_SCHEDULE**(Pass D 주기 정책 — on_demand kind는 PeriodicKind 좁힘으로 주간 D에서 tsc 배제, 저자 사이클 신설) / `entity-kind-ui.ts`의 ENTITY_PAGE_HREF·ENTITY_MARKDOWN / `prompts.ts`의 ENRICH_NOUN·ENRICH_SECTION_LABELS(구 PASS_D_NOUN·PASS_D_SECTION_LABELS — 2026-09-19 이름 정리) / `entity-labels.ts`의 **SECTION_LABEL_BY_KIND**(절 제목 — 저자 사이클에서 수동 자리였던 것을 tsc 자리로 전환).
```

`new_string`:
```
정의 **10자리** — `entity-kind-tables.ts`의 ENTITY_KIND_TABLES(테이블·컬럼 좌표 — link.quotes는 `AnyPgColumn | null`: 링크 테이블에 quotes가 없는 kind(paper_authors)를 null로 표면화)·ENTITY_NOT_FOUND·ENRICH_ALLOWED_TOOLS(구 PASS_D_ALLOWED_TOOLS)·**ENRICH_SCHEDULE**(Pass D 주기 정책 — on_demand kind는 PeriodicKind 좁힘으로 주간 D에서 tsc 배제, 저자 사이클 신설) / `entity-kind-ui.ts`의 ENTITY_PAGE_HREF·ENTITY_MARKDOWN / `prompts.ts`의 ENRICH_NOUN·ENRICH_SECTION_LABELS(구 PASS_D_NOUN·PASS_D_SECTION_LABELS — 2026-09-19 이름 정리) / `entity-labels.ts`의 **SECTION_LABEL_BY_KIND**(절 제목 — 저자 사이클에서 수동 자리였던 것을 tsc 자리로 전환) / `entity-kind-tables.ts`의 **PROMPT_SECTION_KEYS**(개념 층 K 사이클 T1 신설 — `Record<EntityKind, readonly SectionKey[]>`, kind → `ENRICH_SECTION_KEYS`|`PROFILE_SECTION_KEYS` 중 하나 — 다음 kind 확장이 놓치면 TS2739/TS2741).
```

확인:
```bash
grep -c '정의 \*\*9자리\*\* —' docs/ARCHITECTURE.md    # 0 — 현재 선언 자리는 10자리로 바뀐다
grep -c '정의 \*\*10자리\*\* —' docs/ARCHITECTURE.md   # 1
grep -n "PROMPT_SECTION_KEYS" docs/ARCHITECTURE.md      # 1줄(:164) — 이 태스크가 처음 심는다
grep -c '정의 \*\*9자리\*\*가 빨강' docs/ARCHITECTURE.md  # 1 — 기관 재실측 역사 기록, 무변
```

---

**치환 2 — "절 키 확장" 항목 신설(체크리스트 한 자리):**

기존 확장 체크리스트는 kind 축 확장(E1: 새 엔티티 kind)·채널(E2)·검증기(E3)·허브 레인(E4) 네 유형만 다룬다. 개념 층 사이클(K)이 처음 만드는 다섯째 유형은 **kind가 아니라 5 kind가 공유하는 배열 자체**(`SECTION_KEYS`)가 넓어지는 것이라 — E1~E4 어디에도 안 맞는다. `E5`라는 라벨은 **쓰지 않는다**: `E5`는 이미 "확장 준비 사이클"(ext-ready, `:264` `E1~E5 전부 이행`)의 다섯째 태스크 번호로 선점돼 있어 재사용하면 두 사이클이 뒤섞여 읽힌다. 대신 이름으로 부른다.

E1의 "정의 9자리" 형식(참고 — 이미 읽었을 `:164`의 문장 형태: **tsc 강제 자리를 컴파일 실험으로 실측해 굵게 개수를 박고, 수동 자리는 별도 문장으로 나눈다**)을 그대로 베껴 쓴다. 이 태스크는 문서만 쓰므로, **실제 컴파일 실험은 이 Step에서 지금 실행**한다(T1이 이미 SECTION_KEYS를 4개로 커밋했으므로 가능 — 실험은 임시 되돌리기이지 커밋 대상 변경이 아니다):

```bash
# 실험: SECTION_KEYS를 잠깐 2개로 되돌려 무엇이 빨개지는지 센다
cp src/db/schema.ts /tmp/schema.ts.bak 2>/dev/null || copy src\db\schema.ts %TEMP%\schema.ts.bak
# (Edit 도구로 임시 변경 — 커밋하지 않는다)
#   old: export const SECTION_KEYS = ["definition", "history", "usage", "related"] as const;
#   new: export const SECTION_KEYS = ["definition", "usage"] as const;
npx tsc --noEmit 2>&1 | tee /tmp/tsc-experiment.txt
wc -l /tmp/tsc-experiment.txt
grep -c "error TS" /tmp/tsc-experiment.txt
# 되돌리기(반드시 실행 — 실험은 커밋되지 않는다)
git checkout -- src/db/schema.ts
npx tsc --noEmit   # 무출력으로 복귀 확인
```

빨간 줄이 몇 개인지, 어느 파일·어느 상수(`ENRICH_SECTION_LABELS`·`SECTION_LABEL_BY_KIND` — 둘 다 `Record<EntityKind, Record<SectionKey, string>>`라 5 kind 리터럴이 일제히 TS2739/TS2741 후보)에서 나는지 적어 둔다. 이 실험값이 아래 `<실측: N>`을 채운다.

`old_string`(현재 파일의 한 줄 전문 — 확인된 정확한 텍스트로 Step 1에서 재확인):
```
**새 허브 레인(E4, 커밋 d539ed8)** — props 한 벌(라벨=terms.ts tKo·href=ENTITY_PAGE_HREF·비대칭은 title/dot/variant 필드). 수동: 위 허브 항목과 동일(래퍼 조건·데이터 쿼리).
```

`new_string`(원래 줄 + 빈 줄 + 새 항목):
```
**새 허브 레인(E4, 커밋 d539ed8)** — props 한 벌(라벨=terms.ts tKo·href=ENTITY_PAGE_HREF·비대칭은 title/dot/variant 필드). 수동: 위 허브 항목과 동일(래퍼 조건·데이터 쿼리).

**절 키 확장(공용 SECTION_KEYS, T1 커밋 <실측: 해시>)** — E1~E4(kind·채널·검증기·레인)와는 다른 다섯째 확장 유형: kind 축이 아니라 **다섯 kind가 공유하는 배열 자체**가 넓어진다(`definition`·`usage` 2개 → `definition`·`history`·`usage`·`related` 4개). tsc 강제: 정의 **<실측: N>자리**(컴파일 실험 2026-09-20 — `schema.ts`의 `SECTION_KEYS`를 2개로 되돌리고 `tsc --noEmit` 실행 → `prompts.ts`의 `ENRICH_SECTION_LABELS`·`entity-labels.ts`의 `SECTION_LABEL_BY_KIND`(둘 다 T1 Step 11 ②③ 산출)가 `Record<EntityKind, Record<SectionKey, string>>`라 5 kind 리터럴에서 일제히 빨강). 수동: 절 파서 4키 수용(없는 키는 스킵 — `entity-history.ts`·`entity-description.ts`의 `for (const key of SECTION_KEYS)` 루프는 tsc 자리라 자동 포함되지만, 프롬프트 파서(`src/curate/parse.ts`류가 아니라 `src/notes/prompts.ts`의 출력 파서)가 "없는 키는 없는 것으로" 처리하는지는 컴파일러가 못 잡는다) · author·institution 프롬프트는 4키 중 2키만 요구(빈 절은 화면 미렌더) · enrich 대상 정렬 `pending_first`(절 0개 개념 우선) — 이 넷은 kind마다 반복하는 자리가 아니라 **한 번만** 손댄다는 점이 E1의 "kind마다 10자리"(치환 1, B17)와 다르다.
```

확인:
```bash
grep -n "절 키 확장" docs/ARCHITECTURE.md                 # 1줄
git diff --numstat --ignore-cr-at-eol -- docs/ARCHITECTURE.md   # 치환 1(:164, -1/+1)+치환 2(:197 뒤, +2 순수 추가) 누적 — "3	1	docs/ARCHITECTURE.md"
```

---

- [ ] **Step 3: §5 — "K — 개념 층 사이클" 완료 배너 삽입**

§5의 마지막 완료 항목(`### ~~J — 인박스 여정 사이클~~ …`) **뒤**, `### G — 성장 관측` **앞**에 넣는다. J 배너와 같은 문체(굵은 표제 + 괄호 안 사실, 항목 사이 ` · `)로 12줄.

`old_string`(현재 파일의 한 줄 전문):
```
### G — 성장 관측 (카운터만 지금·전환은 임계 도달 시)
```

`new_string`(배너 9줄 + 빈 줄 + 원래 줄):
```
### ~~K — 개념 층 사이클~~ **완료(<실측: 날짜> · concept-layer 병합)** — T1~T9 전부 이행
커밋 <실측: n>개(태스크 9 × 본체+리뷰 라운드 + 코디네이터 <실측: n>): <실측: 태스크별 해시 목록>. 테스트 <실측: 착수 N>→**<실측: 종료 N>** · tsc 0 · 0049 적용(methods 계보 컬럼 4(`createdBy`·`firstPaperId`·`createdReason`·`mergedIntoId`)·`method_embeddings`·`method_revisions` 신설 · origin enum "cwc"|"promoted" → +`auto`(3자리) · status enum "active"|"pending"|"merged" → +`discarded`(4자리) · `job_runs.job` +`curate` · 백필 SQL 1문(기존 promoted 행은 createdBy='user' + 최초 approved 인박스 행의 paperId)) ·
**인입 3갈래**(`src/notes/auto-approve.ts` `autoApproveConcept` — 논문명 거절(`looksLikePaperName`, 인박스 행 `rejected`) → 규칙 fold(`similarConcepts` 1위 ≥ `AUTO_FOLD_MIN_SCORE` **0.6**, 기존 개념에 링크) → 생성(`origin:"auto"`) 순서로 **카드 없이 즉시 처리** · 인박스 행 자체가 **계보 원장**(status만 바뀌고 reason·quotes·paperId 보존, 카드는 더 이상 만들지 않는다) · 상한 3(`SUGGEST_NEW_CAP`)·재상정 가드는 그대로) ·
**계보**(개념 페이지 "계보" 블록(`loadConceptLineage` — 처음 논문·근거 인용 2개·만든 주체(CWC/자동/사람)·시각) · 단일 논문 배지("이 논문에서만" — `paper_methods` 링크 1개, 새 스키마 없이 파생 — 개념 페이지 헤더·`/concepts`·그래프 개념 노드 흐리게)) ·
**큐레이터**(`src/curate/*` — 주간 스텝 없음(R5): 데몬이 스스로 7일 주기를 재 `LoopState.curateDue`가 서고(`job_runs` job=curate ok 최신 startedAt이 없거나 `JOB_INTERVAL_DAYS.curate=7`일 이전) `planNextWork`가 tick ∧ inWindow ∧ curateDue일 때 `drain_curate`를 짜 넣는다(drain_batch보다 우선, 배치는 다음 틱으로 미룸) · 즉시 신호 `curate`(`NOTIFY note_runner,'curate'` → `drain_curate`, paused면 wait)도 같은 `runCurate` 호출 · 후보(신규·단일·mxbai 임베딩 이웃 쌍, `CURATE_PAIR_MIN_SIM` **0.86**, 합산 상한 `CURATE_BATCH_MAX` **30**) → LLM 판정 1회(`parseCurateOutput` — 미지 id·자기 병합·순환 드롭) → **자동 적용**(merge는 기존 `mergeMethod` 재사용 + `mergedIntoId` 기록, rename은 이름 이관 + 옛 이름을 별칭으로 보존) / **제안만**(split·discard → `method_revisions.status='proposed'` → /status "큐레이터 제안" 카드 [적용]/[무시]) → 원장 `method_revisions`(action 5종 · status 4종 · actor 2종 · evidence jsonb) → 되돌리기(`POST /api/concepts/[id]/revert` — merge·rename 왕복, revert의 revert는 409(기관 원장과 같은 규칙), 최신 applied 행만) · 안전장치 `userTouched`(잠금 절 ∨ 사용자 편집 ∨ 사용자 개명이면 자동 대신 제안으로 강등, `origin='cwc'` 쌍의 병합도 제안 강등, 한 회차에 같은 개념은 첫 동작만)) ·
**개념 페이지 절 4개**(`SECTION_KEYS` = definition·history·usage·related — 5 kind 공용, author·institution은 프롬프트 2절만 요구·빈 절은 화면 미렌더 · "변경 이력"은 `entity_revisions`(절 편집)과 `method_revisions`(큐레이터)를 `loadConceptTimeline` 한 타임라인으로 병합 · 병합된 개념(`status='merged'`) 페이지는 `merged_into_id`의 slug로 redirect(현행 notFound 대체) · enrich 대상 정렬에 `pending_first`(신규·링크 3편 도달 개념 우선)) ·
**여정 2단계**(`JourneyStage` = `"repair"|"confirm_meta"|"done"` — 09-19 J 사이클이 이미 지운 classify에 이어 **suggest(정리) 단계도 폐지**: `SuggestCard`·`classify/batch` API·`JOURNEY_SUGGEST_KINDS` 삭제, unlink는 개념 페이지 [자동 링크 빼기](`POST /api/concepts/[id]/unlink`)로 이전 · 노트 러너 파이프라인의 `--stage suggest`(연결 제안 **생성**, `src/notes/stage-mode.ts`)는 **별개 개념이라 유지**된다 — 이름은 같지만 하나는 LLM 호출 단계고 하나는 이제 없는 UI 검수 단계였다. §5 머리의 "단계 이름 대응표"(note/suggest/enrich/verify)는 파이프라인 이름표라 이 삭제와 무관해 갱신 대상이 아니다) ·
이월(스펙 §6): 큐레이터의 태스크·벤치마크 확장 · 분리 제안의 자동화 · 앵커 묶음(사이클 3, 개념 임베딩 재사용) · 개념 페이지의 "이 개념을 쓰는 저자·기관" · `entity_revisions`와 `method_revisions` 표 통합.
**초기 실측**: <실측: 자동 승인 3갈래 회차 1 — 거절 n·fold n·생성 n> · 큐레이터 회차 1(후보 <실측: n>건 → 병합 <실측: n>·개명 <실측: n>·제안 <실측: n>) · 절 4개 렌더 확인(정의·역사·쓰임·관련 순서) · 잔무 <실측: n>건.

### G — 성장 관측 (카운터만 지금·전환은 임계 도달 시)
```

확인:
```bash
grep -n "K — 개념 층" docs/ARCHITECTURE.md                # 1줄(배너 표제)
grep -n "^### G — 성장 관측" docs/ARCHITECTURE.md         # 1줄(그대로 살아 있음)
sed -n '/^### ~~K — 개념 층 사이클/,/^### G — 성장 관측/p' docs/ARCHITECTURE.md | grep -o '<실측:' | wc -l
```
마지막 명령의 기대값은 **13**(1번째 줄 1(날짜) + 2번째 줄 3(커밋 수·코디네이터 커밋 수·해시 목록) + 2번째 줄의 테스트 착수·종료 2 = 5 + 3번째 줄 해시 1(절 키 확장 항목과 별도로 K 배너 자체의 커밋 해시) + "초기 실측" 줄 4(회차1 3갈래 결과·후보 건수·병합/개명/제안 건수·잔무 건수 — 후보/병합/개명/제안 4개로 세면 7) — **정확한 개수는 위 배너 텍스트를 그대로 붙였을 때 실제로 세어 확인**하고, 어긋나면 지운 게 아니라 세는 법이 틀린 것이니 다시 위 원문과 대조한다. 이 개수가 **Step 7 이후 코디네이터가 0으로 만드는 것**이 사이클 완료 조건이다.

---

- [ ] **Step 4: §5 "J — 인박스 여정 사이클" 배너 현행화 — 정리 카드/suggest 언급 갱신**

`docs/ARCHITECTURE.md` 전체에서 `suggest 단계`·`classify/batch`·`SuggestCard`·`JOURNEY_SUGGEST_KINDS`를 정확한 문자열로 grep하면(2026-09-20 실측):
```bash
grep -n "suggest 단계" docs/ARCHITECTURE.md        # 0건
grep -n "classify/batch" docs/ARCHITECTURE.md      # 0건
grep -n "SuggestCard" docs/ARCHITECTURE.md         # 0건
grep -n "JOURNEY_SUGGEST_KINDS" docs/ARCHITECTURE.md   # 0건
```
네 용어 모두 **0건** — 이 문서는 소스 심볼명을 그대로 쓰지 않고 서술형 한국어로 풀어 쓰는 관례라(§0 "정본 ARCHITECTURE" 원칙과 일치) 코드 심볼 그대로는 안 나온다. 대신 서술형으로 같은 것을 가리키는 줄이 J 배너 안에 있다:
- `:311`(여정 파생 줄) — 단계열을 `repair → confirm_meta → suggest → done`로 적어 **suggest가 아직 있는 것처럼** 읽힌다.
- `:312`(카드 4종 줄) — "복구·메타 확인·분류·정리"에서 "정리"가 지금 삭제되는 정리(suggest) 카드다.
- `:318`(초기 실측 줄) — `"정리 카드 제안 6건"` 문구.

세 줄 모두를 개별로 고치지 않고(치환 문구가 셋으로 흩어지면 다음 사람이 §5 K 배너 대신 흩어진 세 군데를 다 찾아야 한다), 이 문서의 기존 관례(`:319`의 "**09-20 후속 반영**: …" — 이미 있는 사후 정정 문장 바로 다음에 같은 형식으로 잇는다)를 따라 **J 배너 마지막 줄 끝에 한 문장을 추가**한다. 세 줄의 원문(`:311`·`:312`·`:318`)은 "그 시점엔 사실이었다"는 역사 기록으로 그대로 두고(스펙 §9 "Pass X 표기는 역사 기록으로 존치" 결정과 같은 원리), 이 추가 문장이 최신 상태로 가는 유일한 경로가 되게 한다.

`old_string`(J 배너 마지막 줄의 **끝 부분** — 파일 전체에서 고유):
```
발단: Gemini 보고서(2312.11805)가 S2 404로 needs_review에 갇힘.
```

`new_string`:
```
발단: Gemini 보고서(2312.11805)가 S2 404로 needs_review에 갇힘. **09-20 후속 반영 2(개념 층 K 사이클)**: 위 여정 단계열(`repair → confirm_meta → suggest → done`)·"카드 4종"의 "정리"·초기 실측의 "정리 카드"는 K 사이클 이후 사실이 아니다 — **`suggest`(정리) 단계가 폐지되어 `repair → confirm_meta → done`(카드 2종)**이 됐고, `SuggestCard`·`classify/batch` API·`JOURNEY_SUGGEST_KINDS`는 삭제, unlink는 개념 페이지 [자동 링크 빼기]로 이전됐다(§5 "K — 개념 층 사이클" 배너 참고). 노트 러너 파이프라인의 `--stage suggest`(연결 제안 **생성**, `src/notes/stage-mode.ts`)는 이름만 같은 별개 개념이라 **유지**된다 — 위 `:315`(러너 = 상주 데몬 줄)가 말하는 "note→suggest는 시간 창 무시 즉시 처리"의 그 suggest다.
```

확인:
```bash
grep -n "09-20 후속 반영 2" docs/ARCHITECTURE.md          # 1줄
grep -c "발단: Gemini 보고서(2312.11805)" docs/ARCHITECTURE.md   # 1(줄이 늘지 않고 그 줄만 길어짐)
git diff --numstat --ignore-cr-at-eol -- docs/ARCHITECTURE.md   # 누적 — deletions는 정확히 2(Step 2 치환 1의 :164 한 줄 + 이 Step의 :320 한 줄, 둘 다 같은-줄 치환) · Step 2 치환 2·Step 3은 순수 추가(원래 줄 무변, 새 줄만 보탠다)
```

> **참고(코디네이터 확인 사항 — T10이 판단하지 않음):** `:312`(카드 4종)의 "분류"도 이미 09-19 이후 폐지된 상태이나 그 정정은 `:319`의 기존 "09-20 후속 반영" 문장이 이미 다뤘다(이번 태스크 범위 밖). `:315`의 "note→suggest는 시간 창 무시 즉시 처리"는 **노트 러너 파이프라인 suggest**를 가리키므로 이번 정정과 충돌하지 않는다 — 위 새 문장이 그 사실을 명시적으로 인용한 이유다.

---

- [ ] **Step 5: 트립와이어 확인 — `tests/notes/stage-names.test.ts` · `tests/docs/*`**

두 파일을 **고치지 않는다** — 왜 안 고쳐도 되는지를 실측으로 못박는 것이 이 Step의 목적이다.

```bash
grep -n "FORBIDDEN" -A 3 tests/notes/stage-names.test.ts | head -5
grep -c "SuggestCard\|JOURNEY_SUGGEST_KINDS\|classify.*batch" tests/notes/stage-names.test.ts   # 0
grep -n "STAGE_MODES" src/notes/stage-mode.ts   # ["note","suggest","enrich","verify","all"] — 그대로여야 한다(T2~T9 무접촉 확인)
ls tests/docs 2>&1 || echo "tests/docs 디렉터리 없음"
```

**판단(플랜에 명시 — 다음 사람이 다시 조사하지 않게):**
- `tests/notes/stage-names.test.ts`의 `FORBIDDEN` 정규식은 **`PASS_*`/`--pass` 계열 이름만** 잡는다(09-19 J 사이클 T7의 개명 트립와이어). `SuggestCard`·`classify/batch`·`JOURNEY_SUGGEST_KINDS`는 애초에 이 목록에 없다 — 이 세 심볼을 지우는 것은 이 테스트를 깨지도, 통과시키지도 않는다(무관). **수정 불필요.**
- `src/notes/stage-mode.ts`의 `STAGE_MODES = ["note", "suggest", "enrich", "verify", "all"]`와 `--stage suggest`는 **노트 러너 파이프라인의 "연결 제안 생성" 단계**를 가리키는 이름이고, K 사이클이 지우는 것은 **여정(journey) UI의 `JourneyStage` 값 `"suggest"`**(정리 카드 검수 단계)다. 이름이 같은 동음이의어일 뿐 가리키는 대상이 다르므로(주석 자체가 "인박스 여정 사이클 T7"에 이미 이렇게 문서화돼 있다 — `stage-mode.ts:1-2`), **`--stage suggest`는 그대로 둔다.** 이 결정은 위 Step 4의 새 문장에서 명시적으로 언급했다(§5 J 배너가 유일한 문서 근거가 되도록).
- `tests/docs/` 디렉터리는 **존재하지 않는다**(리포에 문서 대조 테스트가 없다). 새로 만들지 않는다 — 스펙·스켈레톤 어디에도 그런 요구가 없고, "문서 파편화 싫어함" 사용자 선호(메모리)에도 어긋난다.

이 Step은 편집이 없다 — grep 결과와 위 판단문 자체가 산출물이다(다음 커밋 메시지에 요약해 남긴다).

---

- [ ] **Step 6: 무변 확인 — `.env.example` · README 부재 · 타 파일 무접촉**

```bash
git diff --stat -- .env.example          # 빈 출력(무변)
test -f README.md && echo EXISTS || echo "README.md 없음 — 생성하지 않음"
git status --porcelain | grep -v '^?? \.claude/' | grep -v '^?? output/'   # ' M docs/ARCHITECTURE.md' 한 줄만
git diff --stat                          # docs/ARCHITECTURE.md 한 파일만
```
`README.md 없음`이 기대값이다.

---

- [ ] **Step 7: CRLF 파손 감지 — 같은 수치가 두 번 나와야 한다**

```bash
git diff --stat -- docs/ARCHITECTURE.md
git diff --stat --ignore-cr-at-eol -- docs/ARCHITECTURE.md
file docs/ARCHITECTURE.md
```
두 `--stat`의 insertions/deletions가 **정확히 같아야** 한다. 다르면 CRLF 파손 — `git checkout -- docs/ARCHITECTURE.md`로 되돌리고 Edit 단일 줄 치환으로 다시 한다. `file`은 여전히 `with CRLF line terminators`를 포함해야 한다.

---

- [ ] **Step 8: 최종 검문 — tsc 0 · 전량 vitest 초록**

```bash
npx tsc --noEmit                            # 기대: 출력 0줄(Step 2 실험의 되돌리기가 확실히 됐는지 이 명령이 최종 확인이다)
npx vitest run --maxWorkers=4               # 기대: 전량 초록 · 착수 시점과 같은 테스트 수
grep -rln "docs/ARCHITECTURE\|docs/diagrams" tests   # 기대: 0건(문서를 읽는 테스트가 없다는 것의 재확인 — J Task10 Step8-b와 같은 이유)
```
이 태스크는 `docs/ARCHITECTURE.md` 한 파일만 바꾸므로 두 명령의 결과는 착수 시점과 같아야 한다. 달라지면 T1~T9의 미검출 잔여이므로 **고치지 말고 코디네이터에 보고**한다.

---

- [ ] **Step 9: 커밋(문서분 단일 커밋)**

메시지 파일 경로(리포 기준 고정): `.superpowers/sdd/2026-09-20-concept-layer/cm-T10-1.txt`

```bash
mkdir -p .superpowers/sdd/2026-09-20-concept-layer
# (아래 메시지 전문을 Write 도구로 위 경로에 쓴다 — BOM 없는 UTF-8)
git add docs/ARCHITECTURE.md
git commit -F .superpowers/sdd/2026-09-20-concept-layer/cm-T10-1.txt
```

`git add`에 넣는 경로는 `docs/ARCHITECTURE.md` 하나뿐이다. 메시지 파일은 `.superpowers/` 밑이라 커밋 대상에서 제외(HEADER 금지). 커밋 뒤에도 `git status --porcelain`에 `?? .superpowers/`가 남는 것이 정상이다.

```
docs: ARCHITECTURE §5 K 배너·§2 절 키 확장 체크리스트·J 배너 현행화

- §5 "K — 개념 층 사이클" 완료 배너: 인입 3갈래(논문명 거절·규칙 fold·생성, 카드 없이 즉시 처리)·계보 컬럼 4·큐레이터(주간 스텝 없이 데몬 `curateDue` 7일 자체 주기 + 신호 `curate`, R5 — 후보→LLM 판정 1회→merge/rename 자동 적용+split/discard 제안→method_revisions 원장→되돌리기)·개념 페이지 절 4개(definition/history/usage/related)·여정 2단계(repair/confirm_meta/done). 수치 자리는 <실측:…> — 코디네이터가 통합 실측 뒤 채운다.
- §2 확장 체크리스트에 다섯째 확장 유형 "절 키 확장(공용 SECTION_KEYS)" 신설 — E1~E4(kind·채널·검증기·레인)와 달리 5 kind 공유 배열이 넓어지는 유형. tsc 강제 자리 수는 컴파일 실험으로 실측(SECTION_KEYS를 2개로 되돌려 tsc 실행 → 빨간 줄 수, 되돌린 뒤 tsc 0 재확인). E1 자체의 tsc 강제 자리 문장(`:164`)도 "정의 9자리"→"10자리"로 고쳐 `entity-kind-tables.ts`의 `PROMPT_SECTION_KEYS`(T1 신설, kind → `ENRICH_SECTION_KEYS`|`PROFILE_SECTION_KEYS`)를 추가 — 다음 kind 확장이 이 표를 놓치지 않게 한다(B17).
- §5 "J — 인박스 여정 사이클" 배너 마지막 줄에 현행화 문장 추가: suggest(정리) 여정 단계·SuggestCard·classify/batch API·JOURNEY_SUGGEST_KINDS는 K 사이클에서 삭제됐다고 명시. 노트 러너 파이프라인의 `--stage suggest`(연결 제안 생성)는 동음이의 별개 개념이라 유지됨을 §5에 못박았다.
- 트립와이어 조사 결과(수정 없음): tests/notes/stage-names.test.ts의 FORBIDDEN 정규식은 PASS_*/--pass 계열만 잡아 SuggestCard·classify/batch·JOURNEY_SUGGEST_KINDS와 무관 · tests/docs/ 디렉터리는 리포에 존재하지 않는다(문서 대조 테스트 없음, 신설하지 않음).
- ARCHITECTURE.md 전체에서 "suggest 단계"·"classify/batch"·"SuggestCard"·"JOURNEY_SUGGEST_KINDS" 리터럴 grep은 4건 모두 0(이 문서는 소스 심볼명이 아니라 서술형 한국어로 풀어 쓰는 관례) — 실제로 걸린 것은 서술형 "정리 카드"·journey 단계열의 "suggest" 표기(J 배너 :311·:312·:318, 위 현행화 문장이 정정).

CRLF 파일이라 Edit 단일 줄 치환만 사용 · git diff --stat과 --ignore-cr-at-eol --stat 수치 일치 확인.
문서만 바꿨으므로 tsc 0·전량 vitest 초록은 착수 시점과 동일.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

---

**이하 — 코디네이터 전담(서브에이전트 금지 · 실DB·러너·실측)**

- [ ] **Step 10: 배너 `<실측:…>` 채우기 + 최종 확인**

- T1~T9 전체 병합 뒤, `git log --oneline master..concept-layer`·`npx vitest run --maxWorkers=4`(테스트 수)·실제 초기 가동(논문 업로드 → 자동 승인 3갈래 관찰 → 큐레이터 1회차 실행 → 개념 페이지 절 4개·변경 이력 렌더 확인)으로 §5 K 배너의 `<실측: …>`를 **Edit 단일 줄 치환**으로 전부 채운다. §2 절 키 확장 항목의 `<실측: 해시>`·`<실측: N>`(Step 2에서 실행자가 이미 컴파일 실험으로 채웠다면 그 값 재확인만).
- 확인:
  ```bash
  sed -n '/^### ~~K — 개념 층 사이클/,/^### G — 성장 관측/p' docs/ARCHITECTURE.md | grep -o '<실측:' | wc -l   # 0
  grep -c '<실측:' docs/ARCHITECTURE.md   # 0(K 배너 밖에 다른 <실측:> 표기가 남아 있으면 안 된다)
  git diff --stat -- docs/ARCHITECTURE.md
  git diff --stat --ignore-cr-at-eol -- docs/ARCHITECTURE.md    # 위와 같은 수치
  git add docs/ARCHITECTURE.md && git commit -F .superpowers/sdd/2026-09-20-concept-layer/cm-T10-2.txt
  ```
- 병합 후: `npx vitest run --maxWorkers=4` 초록 재확인 → dev 재시작 → `/concepts`·`/status` 200 확인 → `git diff --ignore-cr-at-eol HEAD~1 -- docs/ARCHITECTURE.md`로 문서 변경이 의도분뿐인지 최종 확인.

---

**코디네이터 확인 사항(T10이 손대지 않은 것 — 판단 필요)**

1. §2 "상태 소유권 표"에 `src/curate/*`(새 쓰기 경로: `method_revisions`·`method_embeddings`·`methods.mergedIntoId` 등)를 등재할지 — §2 규약("새 쓰기 경로는 여기 등재가 곧 승인")상 J 사이클이 `src/journey/*`·`src/app/journey/*` 2행을 추가한 선례와 대칭이나, 이 태스크 범위 밖으로 명시 지정됐다.
2. §5 J 배너 `:312`("카드 4종")의 "분류"는 이미 다른 정정(`:319`)이 있어 이번 태스크가 손대지 않았다 — 두 정정 문장이 나란히 있는 게 맞는지 코디네이터가 한 번 통독한다.
3. Step 2의 컴파일 실험 결과(정확한 tsc 자리 수)는 T10 실행자가 실측해 넣는다 — 코디네이터는 그 값이 실제로 되돌려졌는지(`git status`에 `schema.ts` 잔여 변경 없음)만 재확인한다.

---

