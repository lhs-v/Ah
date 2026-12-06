# 운영 화면 — 호출 종류 · 모델 근거 · 새 모델 알림 — 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/status/jobs`에서 잡마다 부르는 호출 종류, 종류마다 실제로 도는 모델과 그 출처·근거, 새 모델 알림, 지난 7일 호출·토큰·도구 사용 수를 보인다. 배치는 실제 주소의 시안 셋 × 둘(`?kinds=` · `?model=`)에서 사용자가 고른다.

**Architecture:**
- 서버(`src/jobs/view.ts`의 `loadJobsState`)가 종류 줄 재료(`KindRowView`)를 다 만들어 내린다. 클라 파일은 허용 목록 안의 순수 모듈만 읽는다.
- 모델 목록(`~/.codex/models_cache.json`)과 claude 개인 설정 읽기는 서버 모듈 `src/jobs/model-watch.ts` 한 자리에 둔다.
- 시안 막대는 훅 없는 서버 부품이다(옛 `later-proto.tsx` 꼴).

**Tech Stack:** Next.js app router(서버 부품 + `"use client"` 부품) · TypeScript · vitest(`renderToStaticMarkup`) + PGlite

**Spec:** `docs/superpowers/specs/2026-12-05-llm-call-kinds-design.md` §6 · §7(7.1~7.3) · §8

- 먼저 할 것: 플랜 ② `docs/superpowers/plans/2026-12-06-llm-call-kinds-core.md`. 이 계획이 쓰는 것은 다음과 같다.
  - `EffectiveCallPolicy` · `loadCallPolicies` · `validateKindPolicyPatch` · `POST /api/jobs/kinds/[kind]/policy`
  - `KindTally`(tokens · toolUses · untracked · answeredIds 포함) · `RECOMMENDATIONS` · `CALL_KINDS`

## Global Constraints

- **구현자가 건드리지 않는 것:** 실DB · 데몬 · 웹 서버 · `claude -p` · codex. 테스트는 PGlite와 임시 폴더 고정값으로 한다. 반영 · 실화면 · 시안 고르기는 Task 7(코디네이터 + 사용자)이 한다.
- **테스트:**
  - 먼저 실패를 본 뒤 고친다.
  - vitest는 파일 단위로 한 번에 2개 이하만 돌린다. 예: `sh scripts/mac/run.sh npx vitest run tests/home/jobs-table-render.test.tsx`.
  - 태스크 끝마다 `sh scripts/mac/run.sh npx tsc --noEmit`.
- **클라 파일의 import:** `/status/jobs`의 클라 파일과 `labels.ts`는 `tests/home/status-jobs-structure.test.ts:25-35` 허용 목록만 값 import한다. 그래서:
  - 파일 읽기(`fs`)와 정책·기록 로더는 서버 모듈에만 둔다.
  - `src/jobs/llm-vocab.ts`는 import 0을 유지한다(`tests/jobs/registry-meta.test.ts:292-296`).
- **화면 글:**
  - 쉬운 말 · 절대 날짜. 자리표시자나 가짜 수는 쓰지 않는다.
  - 기록이 없는 기간은 "기록 시작 <날짜>"로 밝히고, 0을 지어내지 않는다.
  - 달러 값은 보이지 않는다(설계 §8 — 토큰 · 도구 수의 상대 차이만).
- **치수와 색:** 색은 `globals.css` 변수, 치수는 `src/app/home/home-scale.ts`. 필요한 칸이 없으면 그 파일에 이름을 붙여 더한다. 좁은 폭은 칸 폭으로 접는다(AGENTS.md §7). `localeCompare`는 금지다(`src/lib/cmp.ts`).
- **시안:** 실제 주소에 둔다(AGENTS.md §1). 사용자가 고른 뒤 고르지 않은 시안과 막대를 지우는 일은 이 계획 밖이다. 고른 뒤 작은 후속으로 한다.
- **커밋:**
  - 한국어로 무엇을·왜를 쓴다.
  - 끝 두 줄은 정확히 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` · `Claude-Session: https://claude.ai/code/session_01JYSe29Xo5xrdgzwiw3zn4h`.
  - 경로를 적어 `git add`한다. `docs/diagrams/*` · `docs/result.json`은 넣지 않는다.
  - push는 코디네이터만 한다.

## Review Focus

1. **codex를 쓰지 않는 설치본**(`models_cache.json` 없음 · 깨짐). 실제로 도는 값은 "기본값(알 수 없음)"으로 적고, 새 모델 알림 없이 화면을 그린다(Task 1 · 2).
2. **종류 기록이 시작되기 전이거나 지난 7일에 호출이 없는 종류.** "기록 시작 <날짜>" · "호출 없음"으로 적고 0을 지어내지 않는다(Task 3).
3. **460 폭.** 종류 표가 페이지 폭을 넘기지 않는다. 표는 `overflowX: auto` 틀 안에 두고, 토큰 · 도구 칸은 좁은 칸 폭에서 숨긴다(Task 4).
4. **사람이 종류 칸에 추천과 다른 모델을 둔 경우.** 출처는 "이 종류에 따로 둠"이고, 근거 줄은 없으며, 알림은 그 모델로 따진다(Task 2 · 3).
5. **30초 자동 새로고침과 시안 주소.** 새로고침(`router.refresh`)과 시안 막대 링크가 다른 쿼리를 지킨다(Task 4).

---

### Task 1: codex 설정 폴더 한 자리 · 모델 목록 읽기 · claude 개인 설정 읽기

**Files:**
- Create: `src/notes/codex-home.ts` — `src/notes/llm-provider.ts:113-118`의 경로 계산을 옮긴다(`CODEX_HOME` ?? HOME/USERPROFILE + `/.codex`). `llm-provider.ts`는 이것을 부른다(한 자리).
- Create: `src/jobs/model-watch.ts`(서버 모듈)
- Test: `tests/jobs/model-watch.test.ts`(새 파일 — 임시 폴더 고정값) · `tests/notes/llm-provider.test.ts:54,71-98`(그대로 통과)

**Interfaces:**
- Produces:
  ```ts
  // src/notes/codex-home.ts
  export function codexHome(env: Record<string, string | undefined>, platform?: string): string;
  // src/jobs/model-watch.ts
  export type CodexModelInfo = { slug: string; listed: boolean; generation: "current" | "previous" | "legacy";
    defaultEffort: string | null; upgrade: { model: string; retirementAt: string | null } | null };
  export type CodexModelsCache = { fetchedAt: string | null; models: CodexModelInfo[] };
  export function parseCodexModelsCache(raw: unknown): CodexModelsCache | null;
  export function readCodexModelsCache(env?: Record<string, string | undefined>): CodexModelsCache | null;
  export function defaultEffortOf(model: string, cache: CodexModelsCache | null): string | null;
  export function readClaudeDefaults(env?: Record<string, string | undefined>): { model: string | null; effort: string | null } | null;
  ```
- 읽는 규칙(설계 §7.3 3):
  - `listed`는 `visibility === "list"`다.
  - `generation`은 `description`에 "Previous generation"이 있으면 previous, "Legacy"면 legacy다.
  - `upgrade`는 `{ model, retirement_at }`이다.
  - claude는 `<CLAUDE_CONFIG_DIR ?? HOME/.claude>/settings.json`의 `model` · `effortLevel`을 읽는다. 이 기기의 값은 "opus[1m]" · "high"다.

- [ ] **Step 1: 실패하는 테스트**

```ts
// tests/jobs/model-watch.test.ts — 2026-12-05 실제 꼴을 줄인 고정값
const RAW = { fetched_at: "2026-12-05T15:56:33Z", models: [
  { slug: "gpt-6.2-sol", visibility: "list", description: "Fast, go-to model for coding and everyday work.", default_reasoning_level: "low" },
  { slug: "gpt-6-luna", visibility: "list", description: "Fast and affordable model for easier tasks.", default_reasoning_level: "medium" },
  { slug: "gpt-6.1-sol", visibility: "list", description: "Previous generation model for coding and everyday work.", default_reasoning_level: "low" },
  { slug: "gpt-5.6-sol", visibility: "hide", description: "Legacy model for coding and everyday work.", default_reasoning_level: "low",
    upgrade: { model: "gpt-6.2-sol", migration_markdown: "…", retirement_at: "2026-12-23T20:00:00Z" } } ] };
it("모델 목록을 읽는다 — 세대 · 기본 effort · 후속", () => {
  const c = parseCodexModelsCache(RAW)!;
  expect(c.fetchedAt).toBe("2026-12-05T15:56:33Z");
  expect(defaultEffortOf("gpt-6-luna", c)).toBe("medium");
  expect(c.models.find((m) => m.slug === "gpt-6.1-sol")!.generation).toBe("previous");
  expect(c.models.find((m) => m.slug === "gpt-5.6-sol")).toMatchObject({ listed: false, generation: "legacy", upgrade: { model: "gpt-6.2-sol", retirementAt: "2026-12-23T20:00:00Z" } });
});
it("파일이 없거나 깨졌으면 null", () => {
  expect(readCodexModelsCache({ CODEX_HOME: emptyTmpDir })).toBeNull();
  expect(parseCodexModelsCache({ models: "x" })).toBeNull();
});
it("claude 개인 설정의 모델 · effort", () => {
  expect(readClaudeDefaults({ CLAUDE_CONFIG_DIR: tmpWith({ model: "opus[1m]", effortLevel: "high" }) })).toEqual({ model: "opus[1m]", effort: "high" });
});
```

- [ ] **Step 2: 실패를 본다.**
- [ ] **Step 3: 만든다.**
- [ ] **Step 4: 통과를 본다** — `model-watch` · `llm-provider`를 돌리고 `tsc`.
- [ ] **Step 5: 커밋** — `feat(jobs): codex 모델 목록 · claude 개인 설정을 읽는 한 자리 — 실제로 도는 값과 새 모델 알림의 재료`

### Task 2: 실제로 도는 값과 출처 · 새 모델 알림

**Files:**
- Modify: `src/jobs/model-watch.ts`
- Test: `tests/jobs/model-watch.test.ts`

**Interfaces:**
- Consumes: `CallSlotView` · `EffectiveCallPolicy` · `PolicySource`(플랜 ② Task 4) · `ModelRecommendations`(플랜 ② Task 2) · `CODEX_DEFAULT_MODEL`
- Produces:
  ```ts
  export function slotText(slot: CallSlotView, ctx: { cache: CodexModelsCache | null;
    claude: { model: string | null; effort: string | null } | null; comparedAt: string }): string;
  export function shortModel(model: string): string; // "gpt-6.1-terra" → "terra" · "gpt-6-luna" → "luna" · "sonnet" → "sonnet"
  export type ModelAlert = { kind: CallKindId; role: "primary" | "fallback";
    type: "new-model" | "previous" | "legacy" | "retiring" | "missing" | "alias-moved" | "unusable"; text: string };
  export function modelAlerts(input: { policies: Record<CallKindId, EffectiveCallPolicy>; recs: ModelRecommendations;
    cache: CodexModelsCache | null; answeredIds: Partial<Record<CallKindId, Record<string, number>>> }): ModelAlert[];
  ```

**문구**(설계 §7.3 1 — 출처는 넷 중 하나):
- `slotText` = `${모델} · ${effort}${(출처)}`.
- 출처 낱말:
  - recommended: `(추천 ${comparedAt})`
  - kind: `(이 종류에 따로 둠)`
  - job: `(이 잡에 따로 둠)`
  - global: `(전역 칸)`
  - default: codex는 `(모델 기본값)`, claude는 `(개인 설정)`
- 빈 칸 채우기:
  - default 칸의 모델은 codex면 `CODEX_DEFAULT_MODEL`, claude면 개인 설정 모델이다.
  - effort가 비면 codex는 `defaultEffortOf(모델)`, claude는 개인 설정 effort다.
  - 출처가 default가 아닌데 effort만 비면 출처 낱말 뒤에 ` · effort 모델 기본값`을 붙인다.
  - 풀 수 없으면 effort 자리에 `기본값(알 수 없음)`을 쓰고, 출처가 default면 출처 낱말은 붙이지 않는다. 예: `gpt-6.2-astra · 기본값(알 수 없음)`.
  - claude 개인 설정을 못 읽으면 글 전체가 `claude 기본값(알 수 없음)`이다.

**알림 글:**
- new-model: `새 모델 ${slug} — ${comparedAt} 비교에 없음`. 목록에 보이고 지금 세대인 codex 모델 가운데 `recs.compared.codex`에 없는 것이다. codex를 쓰는 칸마다 붙는다.
- previous: `${model} — 이전 세대`
- legacy: `${model} — 지난 모델(Legacy)`
- retiring: `${model} — ${YYYY-MM-DD} 은퇴 예정 · 후속 ${upgrade.model}`(날짜는 fmtYmd — 이 기기의 로컬 날짜)
- missing: `${model} — 모델 목록에 없음`
- unusable: `추천 모델 ${model} — 쓸 수 없어 전역 칸으로 돎`(effort가 밖이면 `추천 effort ${effort} — 쓸 수 없어 전역 칸으로 돎`) — 글에 조사를 쓰지 않는다
- alias-moved: `${alias} 별칭이 옮겨 감(비교 때 ${oldId}, 지금 ${newId})`. 7일 `answeredIds`의 claude id가 `recs.answeredIds.claude[alias]`와 다를 때다.
- 목록(cache)이 null이면 codex 알림은 내지 않는다.

- [ ] **Step 1: 실패하는 테스트**

```ts
it.each([
  [{ provider: "codex", model: "gpt-6.1-terra", effort: "low", source: "recommended" }, "gpt-6.1-terra · low(추천 2026-12-05)"],
  [{ provider: "codex", model: null, effort: null, source: "default" }, "gpt-6.2-astra · low(모델 기본값)"],
  [{ provider: "codex", model: "gpt-6.2-sol", effort: "low", source: "kind" }, "gpt-6.2-sol · low(이 종류에 따로 둠)"],
  [{ provider: "codex", model: "gpt-6-luna", effort: null, source: "job" }, "gpt-6-luna · medium(이 잡에 따로 둠 · effort 모델 기본값)"],
  [{ provider: "claude", model: null, effort: null, source: "default" }, "opus[1m] · high(개인 설정)"],
])("실제로 도는 값 %#", (slot, text) => expect(slotText(slot as CallSlotView, ctx)).toBe(text));
it("목록이 없으면 기본값(알 수 없음) · codex 알림 없음", () => {
  expect(slotText({ provider: "codex", model: null, effort: null, source: "default" }, { ...ctx, cache: null })).toBe("gpt-6.2-astra · 기본값(알 수 없음)");
  expect(slotText({ provider: "claude", model: null, effort: null, source: "default" }, { ...ctx, claude: null })).toBe("claude 기본값(알 수 없음)");
  expect(modelAlerts({ ...input, cache: null }).filter((a) => a.type !== "alias-moved")).toEqual([]);
});
it("새 모델 · 은퇴 예정 · 별칭 이동", () => {
  const a = modelAlerts(inputWith({ newCodex: "gpt-6.3-sol", chosen: "gpt-5.6-sol", answered: { "author-identity": { "claude-opus-6": 3 } } }));
  expect(a.map((x) => x.text)).toEqual(expect.arrayContaining([
    "새 모델 gpt-6.3-sol — 2026-12-05 비교에 없음",
    "gpt-5.6-sol — 2026-12-23 은퇴 예정 · 후속 gpt-6.2-sol",
    "opus 별칭이 옮겨 감(비교 때 claude-opus-5-5, 지금 claude-opus-6)"]));
});
it("사람이 둔 모델이 추천과 달라도 알림은 그 모델로 따진다", () => {
  const a = modelAlerts(inputWith({ kindSlot: { kind: "note", provider: "codex", model: "gpt-6.1-sol", effort: "low", source: "kind" } }));
  expect(a.find((x) => x.kind === "note" && x.role === "primary")!.text).toBe("gpt-6.1-sol — 이전 세대");
});
```

- [ ] **Step 2: 실패를 본다.**
- [ ] **Step 3: 만든다.**
- [ ] **Step 4: 통과를 보고 `tsc`.**
- [ ] **Step 5: 커밋** — `feat(jobs): 실제로 도는 값과 출처 문구 · 새 모델 · 은퇴 · 별칭 이동 알림(모델을 부르지 않고 센다)`

### Task 3: 7일 종류 기록과 종류 줄 재료

**Files:**
- Modify: `src/jobs/view.ts`
  - `loadKindWeek`를 둔다.
  - `KindRowView`를 만든다.
  - `loadJobsState`(510-579)가 정책(`loadCallPolicies`) · 추천표 · 목록 · claude 설정 · 7일 기록 · 알림을 읽어 `JobRowView.kinds`를 채운다. 읽기는 지금처럼 하나씩 차례로 한다(웹 DB 풀 8).
  - 목록 · 설정 읽기는 `deps`로 바꿔 끼울 수 있다(테스트용).
- Test: `tests/jobs/view.test.ts`(PGlite — `createTestDb` · `tests/helpers/db.ts:7`)

**Interfaces:**
- Consumes: `KindTally` · `mergeKindTallies`(플랜 ② Task 7·8) · `slotText` · `modelAlerts`(Task 2)
- Produces:
  ```ts
  export type KindWeek = { since: Date | null; byKind: KindTallies };
  export async function loadKindWeek(db: Db, now: Date): Promise<KindWeek>; // started_at ≥ now − 7일인 행의 summary.kinds 합 · since = summary에 kinds가 있는 가장 이른 행
  export type KindRowView = { id: CallKindId; label: string; does: string; webSearch: CallKindMeta["webSearch"];
    week: KindTally | null; byModelShare: { label: string; share: number }[];
    primaryText: string; fallbackText: string | null; source: PolicySource; why: string | null; alerts: ModelAlert[] };
  // JobRowView += { kinds: KindRowView[] }   JobsStateView += { kindsSince: Date | null; alertsKinds: number;
  //   comparedAt: string; modelListFetchedAt: string | null; defaults: { codex: string; claude: string } }
  ```
- `why`는 주 칸의 출처가 recommended일 때만 추천표의 `why`다. 그 밖에는 null이다.

- [ ] **Step 1: 실패하는 테스트**

```ts
it("지난 7일만 합한다 · 기록 시작 날짜", async () => {
  // job_runs: 8일 전 author-identity calls 5 · 2일 전 calls 2 · 1일 전 calls 1(모두 summary.kinds)
  const w = await loadKindWeek(db, now);
  expect(w.byKind["author-identity"]!.calls).toBe(3);
  expect(w.since).toEqual(eightDaysAgo);
});
it("저자 검증 줄은 종류 둘 — 운영 추천값과 출처", async () => {
  const s = await loadJobsState(db, now, { readCodexModelsCache: () => CACHE, readClaudeDefaults: () => ({ model: "opus[1m]", effort: "high" }) });
  const row = s.jobs.find((j) => j.meta.id === "verify.author")!;
  expect(row.kinds.map((k) => k.id)).toEqual(["author-identity", "author-affiliation"]);
  expect(row.kinds[0].primaryText).toBe("gpt-6.1-terra · low(추천 2026-12-05)");
  expect(row.kinds[0].fallbackText).toBe("opus · high(추천 2026-12-05)");
});
it("7일 동안 부르지 않은 종류는 week null — 0을 지어내지 않는다", async () => {
  const s = await loadJobsState(db, now, deps);   // job_runs에 author-affiliation 기록 없음
  expect(s.jobs.find((j) => j.meta.id === "verify.author")!.kinds.find((k) => k.id === "author-affiliation")!.week).toBeNull();
});
```

- [ ] **Step 2: 실패를 본다.**
- [ ] **Step 3: 만든다.**
- [ ] **Step 4: 통과를 본다** — `view` · `tests/jobs/state.test.ts`를 돌리고 `tsc`.
- [ ] **Step 5: 커밋** — `feat(jobs): 잡 화면 재료 — 종류 줄(지난 7일 호출 · 답한 모델 비율 · 토큰 · 웹 검색 · 실제로 도는 값 · 알림)`

### Task 4: 종류 보이기 시안 셋 `?kinds=detail|rows|table`

**Files:**
- Modify: `src/app/status/jobs/labels.ts`
  - `KINDS_VARIANTS = ["detail", "rows", "table"] as const` · `kindsVariantOf(raw?: string): KindsVariant`(기본 "detail")
  - `MODEL_VARIANTS = ["chip", "column", "panel"] as const` · `modelVariantOf(raw?: string): ModelVariant`(기본 "chip")
  - `protoHref(path, params, set)`(아래 Interfaces)
  - 시안 이름과 표 머리 낱말
- Create: `src/app/status/jobs/variant-bar.tsx`(서버 부품 · 훅 없음) — `git show '7a4d6fb6:src/app/institutions/[slug]/later-proto.tsx'`의 `LaterProtoBar` 꼴을 따른다.
  - `<nav aria-label="시안 고르기">`, 오른쪽 아래 고정.
  - 링크 높이는 `TOUCH_TARGET`, 지금 시안에는 `aria-current="page"`.
  - 묶음 둘: "종류 보이기" · "모델 근거".
- Create: `src/app/status/jobs/kind-rows.tsx`(서버 부품)
  - `KindTable({ rows, modelVariant, since })` — 열: 종류 · 하는 일 · 지난 7일 호출 · 모델 · 큰 모델로 다시 · 실패 · 토큰 · 웹 검색.
    - "모델" 칸에는 지금 설정(`ModelCell`)과 지난 7일 실제로 답한 모델 비율(`byModelShare`)을 둘 다 둔다(설계 §6).
    - 기록이 7일보다 짧으면 표 머리 곁말이 `지난 7일 · 기록 시작 ${YYYY-MM-DD}`이다.
    - week가 null인 종류는 호출 칸에 `호출 없음`을 쓴다.
  - `KindIndentRows({ rows, modelVariant, since })`
- Modify: `src/app/status/jobs/job-row.tsx`(클라) — props에 `kindsSlot?: React.ReactNode`를 받아 `<details>`(293-325) 안에 "이 잡이 하는 일"로 그린다. 서버가 만든 부품을 props로 넘긴다.
- Modify: `src/app/status/jobs/jobs-table.tsx` — 변형에 따라 종류 줄을 놓는다.
  - detail은 `kindsSlot`(종류가 둘 이상인 잡만)으로 넘긴다.
  - rows는 그 잡 줄 아래에 늘 보이는 들여 쓴 줄이다(종류 둘 이상만).
  - table은 아무것도 놓지 않는다.
- Modify: `src/app/status/jobs/page.tsx:25-86`
  - `props.searchParams: Promise<{ kinds?: string; model?: string }>`를 받는다.
  - table 변형이면 잡 표 아래에 "호출 종류" 절을 둔다(모든 종류 14줄).
  - 시안 막대를 그린다.
- Test: `tests/home/jobs-table-render.test.tsx` · `tests/home/jobs-labels.test.ts` · `tests/home/status-jobs-structure.test.ts`(새 파일이 규칙을 지킨다)

**Interfaces:**
- Consumes: `KindRowView` · `JobRowView.kinds`(Task 3)
- Produces: `protoHref(path: string, params: Record<string, string | undefined>, set: Record<string, string | null>): string` — 다른 쿼리를 지키고, null이면 그 키를 지운다.

- [ ] **Step 1: 실패하는 테스트**

```tsx
it("detail — 종류가 둘인 잡은 펼침 안에 '이 잡이 하는 일' 표 · 하나인 잡은 없다", () => {
  const html = render({ variant: "detail" });
  expect(section(html, "verify.author")).toContain("이 잡이 하는 일");
  expect(section(html, "verify.author")).toContain("저자 지금 소속 찾기");
  expect(section(html, "enrich")).not.toContain("이 잡이 하는 일");
});
it("rows — 들여 쓴 종류 줄이 펼침 밖에 늘 보인다", () => {
  expect(outsideDetails(render({ variant: "rows" }), "verify.author")).toContain("저자 신원 확인·프로필");
});
it("table — 잡 표 아래 '호출 종류' 표 한 장에 14줄", () => { expect(rowCount(render({ variant: "table" }), "호출 종류")).toBe(14); });
it("기록이 짧으면 시작 날짜를 밝히고, 부르지 않은 종류는 '호출 없음'", () => {
  const html = render({ variant: "table", since: new Date("2026-12-07T00:00:00Z"), weekNullFor: "venue-year" });
  expect(html).toContain("기록 시작 2026-12-07");
  expect(rowOf(html, "실린 해 찾기")).toContain("호출 없음");
});
it("종류 표는 가로로 넘치면 틀 안에서 밀린다(460)", () => { expect(html).toMatch(/overflow-x:\s*auto/); });
it("시안 막대 링크는 다른 쿼리를 지킨다", () => {
  expect(protoHref("/status/jobs", { kinds: "rows", model: "panel" }, { kinds: "table" })).toBe("/status/jobs?kinds=table&model=panel");
  expect(kindsVariantOf("nope")).toBe("detail");
});
```

- [ ] **Step 2: 실패를 본다.**
- [ ] **Step 3: 만든다.**
- [ ] **Step 4: 통과를 본다** — `jobs-table-render` · `jobs-labels`, 이어서 `status-jobs-structure` · `layout-widths`를 돌리고 `tsc`.
- [ ] **Step 5: 커밋** — `feat(status): 잡 화면 호출 종류 시안 셋(?kinds=detail|rows|table) — 종류 하나인 잡은 줄을 그리지 않는다`

### Task 5: 모델 근거 시안 셋 `?model=chip|column|panel`과 머리 한 줄

**Files:**
- Create: `src/app/status/jobs/model-cell.tsx`(서버) — `ModelCell({ row, variant })`
  - chip: `<details>` 요약에 `${shortModel} · ${effort}` 칩과 상태 낱말("비교함 2026-12-05" / "새 모델 있음" / "따로 둠")을 두고, 펼치면 `why` · 비교한 모델 · 보고서 경로 · 폴백 줄을 보인다.
  - column: 모델 글과 `why`가 늘 보인다.
  - panel: 모델 글만 둔다.
- Create: `src/app/status/jobs/model-panel.tsx`(서버) — panel 변형일 때 잡 표 위의 "모델 점검" 카드. 알림이 있는 종류만 모은다.
- Modify: `kind-rows.tsx` · `job-row.tsx`(종류가 하나인 잡은 펼침의 "모델" 줄) · `page.tsx`(머리 한 줄)
- 머리 한 줄(세 시안 공통 — 설계 §7.3 3):
  - 알림이 있으면 `다시 볼 종류 ${N}개 — ${comparedAt} 비교 · 모델 목록 받은 날 ${YYYY-MM-DD}`
  - 0이면 `다시 볼 모델 없음 — ${comparedAt} 비교 기준 · 모델 목록 받은 날 ${YYYY-MM-DD}`
  - 목록이 없으면 `codex 모델 목록을 읽지 못함 — 새 모델 알림 없음`
- Test: `tests/home/jobs-table-render.test.tsx` · `tests/home/jobs-model-render.test.tsx`(새 파일)

- [ ] **Step 1: 실패하는 테스트**

```tsx
it("chip — 'terra · low' 칩과 상태 낱말, 펼치면 근거", () => {
  expect(html).toContain("terra · low");
  expect(html).toContain("비교함 2026-12-05");
  expect(html).toContain("116개 중 114개가 운영과 같음");
});
it("column — 근거 줄이 펼치지 않아도 보인다", () => {
  const html = renderCell({ variant: "column", row: promoteRow });
  expect(html).toContain("116개 중 114개가 운영과 같음");
  expect(html).not.toContain("<details");
});
it("panel — 알림이 있는 종류만 '모델 점검' 카드에 모인다", () => {
  const html = renderPanel([promoteRow, retiringRow]);   // retiringRow만 알림이 있다
  expect(html).toContain("모델 점검");
  expect(html).toContain(retiringRow.alerts[0].text);
  expect(html).not.toContain(promoteRow.label);
});
it.each([
  [3, "다시 볼 종류 3개 — 2026-12-05 비교 · 모델 목록 받은 날 2026-12-05"],
  [0, "다시 볼 모델 없음 — 2026-12-05 비교 기준 · 모델 목록 받은 날 2026-12-05"],
])("머리 한 줄 %i", (n, text) => expect(headerLine({ alertsKinds: n, fetchedAt: "2026-12-05T15:56:33Z" })).toBe(text));
it("목록을 못 읽으면 그렇다고 적는다", () => expect(headerLine({ alertsKinds: 0, fetchedAt: null })).toBe("codex 모델 목록을 읽지 못함 — 새 모델 알림 없음"));
```

- [ ] **Step 2: 실패를 본다.**
- [ ] **Step 3: 만든다.**
- [ ] **Step 4: 통과를 보고 `tsc`.**
- [ ] **Step 5: 커밋** — `feat(status): 모델 근거 시안 셋(?model=chip|column|panel) · 머리에 '다시 볼 종류 N개'`

### Task 6: 칸 고치기 — 종류 칸 · 폴백 묶음 · 전역 카드의 기본값 글

**Files:**
- Modify: `src/app/status/jobs/labels.ts`
  - `KindPolicyDraft` · `initialKindDraft(row)` · `kindPolicyPatchOf(initial, current)`
  - 잡 폴백 묶음 초안: `jobPolicyPatchOf`(367-382)에 fallback 칸을 더한다.
- Create: `src/app/status/jobs/kind-policy-editor.tsx`(`"use client"` · 허용 목록 안)
  - 종류가 둘 이상인 잡의 종류 줄에 놓인다.
  - 주 묶음은 `OverrideFields`(`job-row.tsx:53-114`)를, 폴백 묶음은 `ProviderFields`(`llm-policy-card.tsx:41-79`, role "fallback")를 다시 쓴다.
  - 저장은 `POST /api/jobs/kinds/${kind}/policy`.
- Modify: `src/app/status/jobs/job-row.tsx:118-162` — `PolicyEditor`에 폴백 묶음(`ProviderFields` role "fallback")을 더한다. 종류가 하나인 잡은 여기서 주 · 폴백을 함께 고친다(설계 §5).
- Modify: `src/app/status/jobs/llm-policy-card.tsx:66,73` — 빈 칸 이름 "기본(CLI)"을 `모델 기본값(${defaults[provider]})`로 바꾼다. 값은 서버가 `JobsStateView.defaults`로 내린다(예: codex "gpt-6.2-astra · low", claude "opus[1m] · high", 모르면 "알 수 없음").
- Test: `tests/home/jobs-form-contract.test.ts`(모든 종류 · 모든 잡의 폼 결과가 `validateKindPolicyPatch` · `validateJobPolicyPatch`를 통과) · `tests/home/jobs-policy-card-render.test.tsx:53-57` · `tests/home/jobs-kind-editor-render.test.tsx`(새 파일)

- [ ] **Step 1: 실패하는 테스트**

```ts
it("종류 칸 폼 결과는 모든 종류에서 검증을 통과한다", () => {
  for (const k of CALL_KIND_IDS) expect(validateKindPolicyPatch(k, kindPolicyPatchOf(blank, filled(k))).ok).toBe(true);
});
it("전역 카드의 빈 칸 이름은 실제 기본값이다", () => {
  expect(html).toContain("모델 기본값(gpt-6.2-astra · low)");
  expect(html).not.toContain("기본(CLI)");
});
```

- [ ] **Step 2: 실패를 본다.**
- [ ] **Step 3: 만든다.**
- [ ] **Step 4: 통과를 본다** — `jobs-form-contract` · `jobs-policy-card-render`, 이어서 `jobs-kind-editor-render` · `status-jobs-structure`를 돌리고 `tsc`.
- [ ] **Step 5: 커밋** — `feat(status): 종류 칸 · 폴백 묶음 고치기 · 전역 카드 빈 칸에 실제 기본값`

### Task 7: 반영 · 세 폭 · 시안 고르기(코디네이터 + 사용자)

- [ ] 전체 테스트와 `tsc`를 돌리고 결과를 그대로 보고한다. 비밀 검사 뒤 push한다.
- [ ] 웹을 다시 띄운다(`node ~/Claude/ProjectHub/bin/hubctl.mjs stop ah` → `start ah`). 이 계획에는 마이그레이션과 데몬 코드가 없다.
- [ ] 실화면을 찍는다. 결과물은 `reports/status/<날짜>-call-kinds-variants/`에 `result.json`과 함께 둔다.
  - 도구: `node reports/status/2026-11-26-drilldown-and-lists/tools/page-shot.mjs http://127.0.0.1:3000 "/status/jobs?kinds=<v>&model=<m>" <1440|821|460> <prefix>`.
  - 범위: `kinds` 셋 × `model=chip`, 그리고 `model` 나머지 둘 × `kinds=detail`. 각 세 폭이라 모두 15장이다.
  - detail은 저자 검증 줄의 `<details>`를 먼저 연다. 진짜 입력(`Input.dispatchMouseEvent`)으로 누른다(AGENTS.md §6).
  - 460에서 문서 폭이 넘치지 않는지, 잘린 칸이 없는지 본다.
- [ ] 사용자가 두 축을 실제 주소에서 고른다. 고른 뒤 고르지 않은 시안과 막대를 지우는 후속을 작게 낸다.
