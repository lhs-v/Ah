# 호출 종류 · 모델 정책 · 추천표 · 기록 — 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** LLM 호출마다 "호출 종류"를 붙인다. 모델·폴백을 종류 → 집 잡 → 저장소 추천표 → 전역 순서로 정하고, 종류별 호출 · 모델 · 토큰 · 도구 사용 수를 `job_runs.summary`에 남긴다.

**Architecture:**
- 종류 id는 import 없는 모듈에 둔다. 종류의 뜻(화면 이름 · 웹 검색 · 집 잡)은 `call-kinds.ts` 한 자리에 둔다.
- 정책 해석은 `src/jobs/policy.ts` 한 자리에서 종류마다 `EffectiveCallPolicy`를 낸다. 데몬은 그 정책으로 종류별 호출기를 만들어 러너에 준다.
- 기록은 단위·회차 결과의 `kinds` 칸을 따로 합친다. 지금 `addCounters`는 평평한 수만 합하므로 쓰지 않는다.

**Tech Stack:** TypeScript · drizzle/Postgres(마이그레이션 0082) · vitest + PGlite · codex/claude CLI

**Spec:** `docs/superpowers/specs/2026-12-05-llm-call-kinds-design.md` §3 · §5 · §5.1 · §6 · §8 · §10

- 먼저 할 것: 플랜 ① `docs/superpowers/plans/2026-12-06-library-prose-stop.md`.
- 화면은 플랜 ③ `docs/superpowers/plans/2026-12-06-llm-call-kinds-screen.md`이 맡는다.

## Global Constraints

- **구현자가 건드리지 않는 것:** 실DB · 데몬 · 웹 서버 · `claude -p` · codex. 테스트는 PGlite로 한다. 마이그레이션 적용 · 반영 · 실DB 확인은 Task 9(코디네이터)가 한다.
- **테스트:**
  - 먼저 실패를 본 뒤 고친다.
  - vitest는 파일 단위로 한 번에 2개 이하만 돌린다. 예: `sh scripts/mac/run.sh npx vitest run tests/jobs/policy.test.ts`.
  - 태스크 끝마다 `sh scripts/mac/run.sh npx tsc --noEmit`.
- **import 없는 모듈:** `src/jobs/ids.ts` · `src/jobs/llm-vocab.ts`와 같은 이유(`schema.ts`가 상대 경로로 읽고 drizzle-kit이 묶는다)로, 새 `src/jobs/call-kind-ids.ts`도 import가 없다.
- **`registry-meta.ts`:** drizzle · `@/db` 값 import를 금지한다. 허용 목록은 `tests/jobs/registry-meta.test.ts:284-296`에 있고, `call-kind-ids`를 그 목록에 더한다.
- **바뀌어도 되는 동작은 설계 §5 목록뿐이다:**
  - 소속 표기 묶기: astra low → terra low.
  - 폴백: 추천표의 claude 칸으로 간다. 기관 프로필만 지금 그대로다.
  - 그 밖의 종류는 실효 주 모델 · effort · 큰 모델로 다시 여부가 지금과 같다. Task 4 테스트로 핀한다.
- **덮어쓰기 규칙:** 공급자 묶음(J3)을 따른다. model · effort는 provider가 있어야 하고, 값은 그 provider의 어휘(`PROVIDER_VOCAB`) 안이어야 한다. 주 공급자와 같은 폴백 공급자는 저장을 거부한다.
- **값(달러)은 계산하지 않는다.** 단가표도 두지 않는다(설계 §8). 토큰과 도구 사용 수만 남긴다.
- **화면 글:** 쉬운 말 · 절대 날짜. `localeCompare`는 금지다(`src/lib/cmp.ts`).
- **커밋:**
  - 한국어로 무엇을·왜를 쓴다.
  - 끝 두 줄은 정확히 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` · `Claude-Session: https://claude.ai/code/session_01JYSe29Xo5xrdgzwiw3zn4h`.
  - 경로를 적어 `git add`한다. `docs/diagrams/*` · `docs/result.json`은 넣지 않는다.
  - push는 코디네이터만 한다.
- **비밀:** `.env.local` 값은 출력하지 않는다.

## Review Focus

1. **새 DB(주 공급자 claude · 폴백 codex — `docs/INSTALL.md` §2.5).** 종류마다 claude 추천이 주 호출, codex 추천이 폴백이다(Task 4).
2. **사람이 provider만 남긴 잡 행(모델 · effort 비움).** 그 provider의 추천표 값을 쓴다. 이 꼴은 마이그레이션 뒤 다른 설치본에 생긴다(Task 3 · Task 4).
3. **한 공급자가 멈춤(한도).** 종류마다 폴백 묶음으로 돌고, 둘 다 멈추면 지금처럼 blocked다(Task 4 · Task 6).
4. **CLI가 사용량을 내지 않는 호출**(옛 CLI · 오류 답 · 이상한 사건 줄). `untracked`로 세고 0을 지어내지 않는다(Task 8).
5. **codex `--json` 사건 줄 안의 답 글.** 답에 "rate limit" 같은 낱말이 있어도 한도 판정(`limitFromExecError`)을 잘못 걸지 않는다(Task 8).

---

### Task 1: 종류 선언과 도구 정책 한 자리

**Files:**
- Create: `src/jobs/call-kind-ids.ts`(import 없음)
- Create: `src/jobs/call-kinds.ts`
- Modify: `src/jobs/registry-meta.ts:17-43` — `JobMeta.kinds?: readonly CallKindId[]`와 아래 값.
- Modify: `src/verify/{author,benchmark,citation,institution,venue}/factory.ts` — `allowedTools`를 `allowedToolsFor(<종류>)`로 읽는다. 값은 지금과 같다.
- Test: `tests/jobs/call-kinds.test.ts`(새 파일) · `tests/jobs/registry-meta.test.ts:284-296`(허용 목록)

**Interfaces:**
- Produces:
  ```ts
  // src/jobs/call-kind-ids.ts
  export const CALL_KIND_IDS = ["note", "suggest", "concept-sections", "author-identity", "author-affiliation",
    "institution-promote", "institution-profile", "benchmark-verify", "citation-verify", "venue-place", "venue-year",
    "first-page", "curate", "recommend-approach"] as const;
  export type CallKindId = (typeof CALL_KIND_IDS)[number];
  export function isCallKindId(v: unknown): v is CallKindId;
  // src/jobs/call-kinds.ts
  export type CallKindMeta = { id: CallKindId; label: string; short: string; does: string;
    webSearch: "always" | "never" | "benchmark-only"; home: JobId };
  export const CALL_KINDS: Record<CallKindId, CallKindMeta>;
  export function allowedToolsFor(kind: CallKindId): readonly string[] | undefined; // "always" → ["WebSearch"], 그 밖 → undefined
  ```

값(설계 §3 표 · §7.1 문구):

| id | label | short | webSearch | home | does |
|---|---|---|---|---|---|
| note | 정리 노트 쓰기 | 노트 | never | note | 새 논문의 정리 노트를 씁니다. |
| suggest | 연결 제안 뽑기 | 연결 제안 | never | suggest | 논문과 서재의 개념 · 벤치마크 사이에 이을 만한 연결을 뽑습니다. |
| concept-sections | 개념 페이지 글 보강 | 개념 글 | benchmark-only | enrich | 개념 · 태스크 · 벤치마크 페이지의 절을 연결 논문의 노트 발췌로 채웁니다. |
| author-identity | 저자 신원 확인·프로필 | 신원 | always | verify.author | 이름이 같은 다른 사람이 한 페이지에 섞이지 않았는지 S2와 웹 검색으로 확인하고, 누구인가 · 소개 · 링크를 씁니다. |
| author-affiliation | 저자 지금 소속 찾기 | 지금 소속 | always | verify.author | 지금 소속을 직접 적은 페이지를 찾아, 그 문장이 페이지에 실제로 있을 때만 적습니다. 못 찾으면 찾은 것을 인박스에 남깁니다. |
| institution-promote | 소속 표기를 기관으로 묶기 | 표기 묶기 | always | verify.institution | 논문에 적힌 소속 표기를 웹 검색으로 확인해 기관으로 묶습니다. |
| institution-profile | 기관 프로필 쓰기 | 프로필 | always | verify.institution | 기관이 어떤 곳인지 소개를 씁니다. |
| benchmark-verify | 새 벤치마크 확인 | 벤치마크 | always | verify.benchmark | 정리 노트가 제안한 새 벤치마크를 웹 검색으로 확인합니다. |
| citation-verify | 인용 쌍 판정 | 인용 쌍 | never | verify.citation | 서재 논문 사이의 인용이 맞는지 판정합니다. |
| venue-place | 실린 곳 찾기 | 실린 곳 | always | verify.venue | 논문이 실린 학회 · 저널을 웹 검색으로 찾습니다. |
| venue-year | 실린 해 찾기 | 실린 해 | always | verify.venue | 실린 곳은 알고 해만 모르는 논문의 해를 찾습니다. |
| first-page | 첫 쪽 소속 읽기 | 첫 쪽 | never | affiliations | 논문 첫 쪽에서 저자마다 적힌 소속을 읽습니다. |
| curate | 개념 목록 정리 | 정리 | never | curate | 개념 목록에서 합치거나 지울 후보를 고릅니다. |
| recommend-approach | 다른 접근 후보 고르기 | 다른 접근 | never | recommend | 주간 추천에서 다른 접근의 후보를 고릅니다. |

`JOB_META[*].kinds`는 다음과 같다.
- note: ["note", "suggest"]
- suggest: ["suggest"]
- enrich: ["concept-sections"]
- verify.author: ["author-identity", "author-affiliation"]
- verify.institution: ["institution-promote", "institution-profile"]
- verify.benchmark: ["benchmark-verify"]
- verify.citation: ["citation-verify"]
- verify.venue: ["venue-place", "venue-year"]
- affiliations: ["first-page"]
- curate: ["curate"]
- recommend: ["recommend-approach"]

`does` 문구가 실제 동작과 다르면 구현자가 고치고 커밋에 적는다.

- [ ] **Step 1: 실패하는 테스트**

```ts
// tests/jobs/call-kinds.test.ts
it("call-kind-ids는 import가 없다", () => {
  expect(fs.readFileSync("src/jobs/call-kind-ids.ts", "utf8")).not.toMatch(/^\s*import\s/m);
});
it("공급자를 쓰는 잡마다 종류가 있고, 종류의 집 잡은 그 종류를 부른다", () => {
  for (const id of JOB_IDS) expect((JOB_META[id].kinds ?? []).length > 0).toBe(JOB_META[id].usesProvider);
  for (const k of CALL_KIND_IDS) expect(JOB_META[CALL_KINDS[k].home].kinds).toContain(k);
});
it("도구 정책이 지금 검증기 값과 같다", () => {
  expect(allowedToolsFor("citation-verify")).toBeUndefined();
  for (const k of ["author-identity", "author-affiliation", "institution-promote", "institution-profile", "benchmark-verify", "venue-place", "venue-year"] as const)
    expect(allowedToolsFor(k)).toEqual(["WebSearch"]);
});
it("화면 이름과 줄임말은 겹치지 않는다", () => {
  expect(new Set(CALL_KIND_IDS.map((k) => CALL_KINDS[k].label)).size).toBe(CALL_KIND_IDS.length);
  expect(new Set(CALL_KIND_IDS.map((k) => CALL_KINDS[k].short)).size).toBe(CALL_KIND_IDS.length);
});
```

- [ ] **Step 2: 실패를 본다** — `sh scripts/mac/run.sh npx vitest run tests/jobs/call-kinds.test.ts`(모듈 없음).
- [ ] **Step 3: 위 Files대로 만든다.** 검증기 팩토리 테스트(`tests/verify/*-factory.test.ts`)가 도구 값을 핀하고 있으면 그대로 통과해야 한다.
- [ ] **Step 4: 통과를 본다** — `call-kinds` · `registry-meta`, 이어서 `*-factory` 테스트를 2개씩 돌리고 `tsc`.
- [ ] **Step 5: 커밋** — `feat(jobs): 호출 종류 선언 — 잡 아래 한 단계 · 도구 정책을 종류가 가진다`

### Task 2: 추천표 — 저장소 기본값

**Files:**
- Create: `src/jobs/model-recommendations.json`(아래 내용)
- Create: `src/jobs/model-recommendations.ts`
- Test: `tests/jobs/model-recommendations.test.ts`

**Interfaces:**
- Consumes: `CallKindId`(Task 1) · `LlmProvider` · `PROVIDER_VOCAB`(`src/jobs/llm-vocab.ts`)
- Produces:
  ```ts
  export type RecommendedSlot = { model: string; effort: string; why: string };
  export type ModelRecommendations = { comparedAt: string; report: string;
    compared: Record<LlmProvider, readonly string[]>;
    answeredIds: { claude: Record<string, string> };
    kinds: Partial<Record<CallKindId, Partial<Record<LlmProvider, RecommendedSlot>>>> };
  export const RECOMMENDATIONS: ModelRecommendations;
  export function recommendationFor(kind: CallKindId, provider: LlmProvider, recs?: ModelRecommendations): RecommendedSlot | null;
  ```

JSON 내용(설계 §5.1 · 근거 `reports/llm-policy/2026-12-04-model-per-job-2/report.md` "결론" · "claude 폴백"):
- `comparedAt`: "2026-12-05"
- `report`: "reports/llm-policy/2026-12-04-model-per-job-2/report.md"
- `compared`: codex ["gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"] · claude ["opus", "sonnet"]
- `answeredIds.claude`: { "opus": "claude-opus-5-5", "sonnet": "claude-sonnet-5-5" }
- `kinds`(institution-profile은 넣지 않는다 — 재지 못함):

| kind | codex model · effort · why | claude model · effort · why |
|---|---|---|
| note | gpt-6.2-sol · low · 근거 인용이 모두 원문에 있음(2차 22/22) | sonnet · medium · 근거 인용 27/27이 원문에 있음 · 인용 수는 opus high의 2/3 |
| suggest | gpt-6.2-sol · low · 지금 값 유지 — 논문 5편씩이라 흔들림이 큼 | opus · high · 무리 정밀·재현 0.84·0.59 — sonnet은 어느 단계든 못 미침 |
| concept-sections | gpt-6.2-sol · low · 빈 칸 36개 중 26개 채움(sol medium · astra도 26) | opus · medium · 빈 칸 34/49(opus high 35) — sonnet은 30 이하 |
| author-identity | gpt-6.1-terra · low · 신원 12명 중 11명이 운영과 같음 · 한 번 사용량 전의 약 1/5 | opus · high · 신원 11/12 — sonnet은 어느 단계든 2명을 '애매'로 둠 |
| author-affiliation | gpt-6.1-terra · low · 신원 확인과 한 시험(저자 12명)에서 함께 잼 | opus · high · 신원 확인과 한 시험에서 함께 잼 |
| institution-promote | gpt-6.1-terra · low · 116개 중 114개가 운영과 같음(다른 2개는 판단이 갈림) · 한 번 사용량 전의 약 1/15 | sonnet · high · 116/116(opus high와 같음) · 사용량 opus의 약 85% |
| benchmark-verify | gpt-6.2-sol · low · 24개 모두 운영과 같음 · 한 번 사용량 전의 약 40% | sonnet · medium · 21/24(opus high 22 — 다른 1건은 정답 미정) · 사용량 opus의 약 60% |
| citation-verify | gpt-6.2-astra · low · 사람이 고친 정답 79쌍 중 78쌍(sol은 74~75) | opus · high · 사람이 고친 정답 79/79 — sonnet은 많아야 77 |
| venue-place | gpt-6.1-terra · low · 출처 24편 모두 맞힘 · 한 번 사용량 전의 약 40% | sonnet · medium · 24/24(opus high와 같음) · 사용량 opus의 약 57% |
| venue-year | gpt-6.1-terra · low · 출처 시험(24편)에서 함께 잼 | sonnet · medium · 출처 시험에서 함께 잼 |
| first-page | gpt-6.1-terra · low · F1 0.98(1차) · 0.95(2차) · 한 번 사용량 전의 약 1/4 | sonnet · medium · F1 0.96(opus high 0.89) · 사용량 opus의 약 40% |
| curate | gpt-6.2-astra · low · sol medium도 98% 같았으나 큰 모델로 다시 조건이 없어 astra 유지 | sonnet · medium · 운영과 겹침 0.96(opus high 0.75) · 사용량 opus의 약 절반 |
| recommend-approach | gpt-6.2-astra · low · sol medium도 같았으나 큰 모델로 다시 조건이 없어 astra 유지 | sonnet · medium · 운영과 겹침 0.90(opus high 0.95 — 1차 5단위는 같음) · 사용량 opus의 약 40% |

- [ ] **Step 1: 실패하는 테스트**

```ts
// tests/jobs/model-recommendations.test.ts
it("모든 추천은 그 공급자 어휘 안이다", () => {
  for (const [k, byP] of Object.entries(RECOMMENDATIONS.kinds)) {
    expect(isCallKindId(k)).toBe(true);
    for (const [p, s] of Object.entries(byP!)) {
      expect(PROVIDER_VOCAB[p as LlmProvider].models).toContain(s!.model);
      expect(PROVIDER_VOCAB[p as LlmProvider].efforts).toContain(s!.effort);
      expect(s!.why.length).toBeGreaterThan(0);
    }
  }
});
it("설계 §5.1 표와 같다", () => {
  expect(recommendationFor("institution-promote", "codex")).toMatchObject({ model: "gpt-6.1-terra", effort: "low" });
  expect(recommendationFor("institution-promote", "claude")).toMatchObject({ model: "sonnet", effort: "high" });
  expect(recommendationFor("concept-sections", "claude")).toMatchObject({ model: "opus", effort: "medium" });
  expect(recommendationFor("citation-verify", "codex")).toMatchObject({ model: "gpt-6.2-astra", effort: "low" });
  expect(recommendationFor("institution-profile", "codex")).toBeNull();
  expect(RECOMMENDATIONS.comparedAt).toBe("2026-12-05");
});
```

- [ ] **Step 2: 실패를 본다.**
- [ ] **Step 3: 만든다.** JSON import는 `tsconfig.json`의 `resolveJsonModule: true`를 쓴다.
- [ ] **Step 4: 통과를 보고 `tsc`.**
- [ ] **Step 5: 커밋** — `feat(jobs): 모델 추천표를 저장소 기본값으로 — 2026-12-05 비교(종류 × 공급자 · 고른 근거 한 줄)`

### Task 3: 스키마 — 종류 칸 표 · 잡 폴백 묶음 · 같은 값 덮어쓰기 지우기(0082)

**Files:**
- Modify: `src/db/schema.ts`
  - `llmKindPolicy`(`llm_kind_policy`)를 둔다: `kind_id` text PK(enum `CALL_KIND_IDS` — `../jobs/call-kind-ids` 상대 import), `provider`, `model`, `effort`, `fallback_provider`, `fallback_model`, `fallback_effort`, `updated_at` notNull defaultNow.
  - `jobPolicy`에 `fallback_provider` · `fallback_model` · `fallback_effort`를 더한다.
  - 칸마다 뜻을 주석으로 단다(AGENTS.md §4).
- Create: `sh scripts/mac/run.sh npm run db:generate -- --name call_kinds` → `drizzle/0082_call_kinds.sql` + meta. 그 끝에 손으로 백필을 붙인다(아래).
- Test: `tests/db/migration-0082.test.ts`(꼴은 `tests/ingest/migration-0081.test.ts` — `< "0082"` 적용 → 심기 → `>= "0082"` 적용 → 단언)

백필은 두 문장이다. 머리 주석은 `-- 수기 백필(2026-12-06 — 추천표와 같은 덮어쓰기를 지운다 · 설계 §5.1)`.
- 첫째: `job_policy`의 (job_id, provider, model, effort)가 아래 목록과 같으면 model · effort를 NULL로 한다. 목록은 그 잡의 모든 집 종류가 같은 추천을 가진 경우다(verify.institution은 종류끼리 달라 빠진다).
  - codex: note · suggest · enrich · verify.benchmark = gpt-6.2-sol low / verify.author · verify.venue · affiliations = gpt-6.1-terra low / verify.citation · curate · recommend = gpt-6.2-astra low
  - claude: note · verify.benchmark · verify.venue · affiliations · curate · recommend = sonnet medium / suggest · verify.author · verify.citation = opus high / enrich = opus medium
- 둘째: model · effort가 NULL이고 provider가 `llm_policy.provider`와 같은 행은 provider도 NULL로 한다(남겨도 실효값이 같다).

**Interfaces:**
- Produces: `KindPolicyRow = typeof llmKindPolicy.$inferSelect`. `JobPolicyRow`에 `fallbackProvider` · `fallbackModel` · `fallbackEffort`가 더해진다.

- [ ] **Step 1: 실패하는 테스트**

```ts
// tests/db/migration-0082.test.ts — 운영과 같은 일곱 행(2026-12-05 07:03Z) + 사람이 다르게 둔 행 하나
const PROD = { "verify.venue": ["codex", "gpt-6.1-terra", "low"], "verify.author": ["codex", "gpt-6.1-terra", "low"],
  affiliations: ["codex", "gpt-6.1-terra", "low"], enrich: ["codex", "gpt-6.2-sol", "low"], note: ["codex", "gpt-6.2-sol", "low"],
  suggest: ["codex", "gpt-6.2-sol", "low"], "verify.benchmark": ["codex", "gpt-6.2-sol", "low"] };
it("전역 codex — 추천표와 같은 일곱 행은 묶음이 통째로 비고, 다른 값은 남는다", async () => {
  // llm_policy.provider = 'codex' · PROD 심기 · verify.citation = codex gpt-6.2-sol low(추천은 astra)
  for (const job of Object.keys(PROD)) expect(await bundle(job)).toEqual({ provider: null, model: null, effort: null });
  expect(await bundle("verify.citation")).toEqual({ provider: "codex", model: "gpt-6.2-sol", effort: "low" });
});
it("전역 claude — codex를 고른 행은 provider를 남기고 모델 · effort만 비운다", async () => {
  // llm_policy.provider = 'claude' · note = codex gpt-6.2-sol low
  expect(await bundle("note")).toEqual({ provider: "codex", model: null, effort: null });
});
it("켜짐 · 시간당 상한은 건드리지 않고, 새 표는 비어 있다", async () => {
  expect(await enabledAndPerHour("note")).toEqual(before);
  expect(await count("llm_kind_policy")).toBe(0);
});
```

목록이 추천표와 어긋나지 않게 하는 핀도 둔다. `RECOMMENDATIONS`와 `JOB_META.kinds`로 "모든 집 종류의 추천이 같은 (잡, 공급자)" 목록을 만들고, 0082 SQL의 VALUES와 견준다.

- [ ] **Step 2: 실패를 본다**(0082 없음).
- [ ] **Step 3: 만든다.** schema → generate → 백필을 붙인다.
- [ ] **Step 4: 통과를 본다** — `migration-0082`, `tests/db/job-runner-schema.test.ts`, `tsc`.
- [ ] **Step 5: 커밋** — `feat(db): 0082 — 종류 칸 표 · 잡 폴백 묶음 · 추천표와 같은 덮어쓰기 지우기`

### Task 4: 해석 — 종류 → 집 잡 → 추천표 → 전역

**Files:**
- Modify: `src/jobs/policy.ts`(정책 해석 한 자리) — 아래 타입과 함수. `EffectiveJobPolicy`와 `resolveJobPolicy`는 잡 단위(켜짐 · 상한 · 스케줄러 공급자 판정)로 그대로 둔다.
- Modify: `src/jobs/llm-call.ts` — `toLlmCallPolicy`
- Modify: `src/jobs/loop.ts:55-74` 옆 — `routedCallPolicy`. 멈춘 공급자 입력은 `routedPolicy`와 같은 값을 쓴다.
- Modify(문서): `docs/ARCHITECTURE.md`(잡 · 호출 종류 경계 · 해석 순서 · 추천표는 비교 도구가 쓰는 저장소 파일 · 최근 변경) · `docs/superpowers/specs/2026-09-23-job-runner-design.md`(결정 J8 덧붙임 — 이 설계 링크) · `docs/INSTALL.md` §2.5 · §5.4(주 공급자만 고르면 종류마다 추천 모델이 붙는다 · 모델 칸은 비워 두는 것이 기본)
- Test: `tests/jobs/call-policy.test.ts`(새 파일)

**Interfaces:**
- Consumes: `KindPolicyRow` · `JobPolicyRow`(Task 3) · `RECOMMENDATIONS` · `recommendationFor`(Task 2) · `CALL_KINDS`(Task 1)
- Produces:
  ```ts
  export type PolicySource = "kind" | "job" | "recommended" | "global" | "default";
  export type CallSlotView = { provider: LlmProvider; model: string | null; effort: string | null; source: PolicySource };
  export type EffectiveCallPolicy = { kind: CallKindId; home: JobId; primary: CallSlotView; fallback: CallSlotView | null;
    escalation: { model: string | null; effort: string | null } | null;
    unusableRecommendation: { provider: LlmProvider; model: string } | null };
  export function resolveCallPolicy(kind: CallKindId, rows: { job?: JobPolicyRow; kind?: KindPolicyRow }, llm: LlmPolicy,
    recs?: ModelRecommendations): EffectiveCallPolicy;
  export async function loadKindPolicyRows(db: Db): Promise<Partial<Record<CallKindId, KindPolicyRow>>>;
  export async function loadCallPolicies(db: Db, llm?: LlmPolicy): Promise<Record<CallKindId, EffectiveCallPolicy>>;
  // llm-call.ts
  export function toLlmCallPolicy(p: EffectiveCallPolicy): LlmCallPolicy;
  // loop.ts — null = 쓸 공급자가 없음(지금 routedPolicy가 막힘을 내는 갈래와 같다)
  export function routedCallPolicy(p: EffectiveCallPolicy, paused: /* routedPolicy와 같은 입력 */): EffectiveCallPolicy | null;
  ```

정하는 순서(설계 §5):
- **주 공급자 P** = 종류 행 provider ?? 집 잡 행 provider ?? `llm.provider`.
- **주 모델 · effort:**
  1. 종류 행이 provider P로 model이나 effort를 두었으면 그 행(source "kind").
  2. 아니면 집 잡 행이 같은 조건이면 그 행(source "job").
  3. 두 경우 모두, 행에서 빈 칸은 전역 칸의 같은 칸을 쓴다. 지금 `inVocabOr`와 같은 뜻이다.
  4. 아니면 `recommendationFor(kind, P)` — 모델이 어휘 안일 때(source "recommended").
  5. 아니면 전역 칸(source "global"). 전역 칸도 비면 source "default".
  - provider만 둔 행은 "칸을 두지 않은 것"으로 친다.
  - 어휘 밖 추천은 건너뛰고 `unusableRecommendation`에 남긴다.
- **폴백:**
  - `llm.fallback`이 false면 폴백은 없다.
  - 폴백 공급자 F = 종류 행 fallback_provider ?? 집 잡 행 fallback_provider ?? `otherProvider(P)`. F === P면 폴백은 없다.
  - 모델 · effort는 주와 같은 순서이되 fallback_* 칸을 본다.
- **큰 모델로 다시:** 지금 규칙(`policy.ts:120-123`)을 주 칸에 그대로 쓴다. 주 모델 이름이 전역 이름과 다르면 `{ model: 전역 model, effort: 전역 effort }`, 아니면 null이다. codex 전역 null은 `CODEX_DEFAULT_MODEL`로 비교한다.
- **멈춤 경로:**
  - 주 공급자가 멈췄으면 폴백 칸이 주가 되고, 폴백과 큰 모델로 다시는 없어진다.
  - 폴백 공급자가 멈췄으면 폴백이 없어진다.
  - 둘 다 멈췄으면 null이다.

- [ ] **Step 1: 실패하는 테스트**

```ts
// tests/jobs/call-policy.test.ts — 운영(전역 codex · 칸 비움 · 폴백 켜짐 · 0082 뒤 잡 행 빔 · 종류 행 없음)
const prod = loadFixturePolicies({ llm: { provider: "codex", fallback: true } });
it.each([
  ["note", "codex", "gpt-6.2-sol", "low", "recommended", "claude", "sonnet", "medium"],
  ["institution-promote", "codex", "gpt-6.1-terra", "low", "recommended", "claude", "sonnet", "high"],
  ["citation-verify", "codex", "gpt-6.2-astra", "low", "recommended", "claude", "opus", "high"],
  ["concept-sections", "codex", "gpt-6.2-sol", "low", "recommended", "claude", "opus", "medium"],
])("운영 %s", (k, p, m, e, src, fp, fm, fe) => {
  const r = prod[k as CallKindId];
  expect(r.primary).toEqual({ provider: p, model: m, effort: e, source: src });
  expect(r.fallback).toMatchObject({ provider: fp, model: fm, effort: fe, source: "recommended" });
});
it("기관 프로필은 추천이 없어 지금과 같다 — codex 모델 기본값 · 폴백은 claude 개인 설정", () => {
  expect(prod["institution-profile"].primary).toEqual({ provider: "codex", model: null, effort: null, source: "default" });
  expect(prod["institution-profile"].fallback).toEqual({ provider: "claude", model: null, effort: null, source: "default" });
  expect(prod["institution-profile"].escalation).toBeNull();
});
it("큰 모델로 다시 — 전역(astra)과 다른 종류만", () => {
  expect(prod["institution-promote"].escalation).toEqual({ model: null, effort: null });
  expect(prod["citation-verify"].escalation).toBeNull();
});
it("새 DB(전역 claude) — claude 추천이 주, codex 추천이 폴백", () => {
  const r = loadFixturePolicies({ llm: { provider: "claude", fallback: true } })["note"];
  expect(r.primary).toEqual({ provider: "claude", model: "sonnet", effort: "medium", source: "recommended" });
  expect(r.fallback).toMatchObject({ provider: "codex", model: "gpt-6.2-sol", effort: "low" });
});
it("provider만 둔 잡 행은 그 provider의 추천을 쓴다", () => {
  const r = resolveCallPolicy("note", { job: jobRow({ provider: "codex" }) }, llmRow({ provider: "claude" }));
  expect(r.primary).toEqual({ provider: "codex", model: "gpt-6.2-sol", effort: "low", source: "recommended" });
});
it("사람이 둔 잡 칸이 추천을 이기고, 종류 칸이 잡 칸을 이긴다", () => {
  const job = jobRow({ provider: "codex", model: "gpt-6.2-sol", effort: "low" });
  expect(resolveCallPolicy("citation-verify", { job }, llmRow({ provider: "codex" })).primary)
    .toEqual({ provider: "codex", model: "gpt-6.2-sol", effort: "low", source: "job" });
  expect(resolveCallPolicy("suggest", { job, kind: kindRow({ provider: "claude", model: "opus", effort: "high" }) }, llmRow({ provider: "codex" })).primary)
    .toEqual({ provider: "claude", model: "opus", effort: "high", source: "kind" });
});
it("어휘 밖 추천은 건너뛰고 남긴다", () => {
  const r = resolveCallPolicy("note", {}, llmRow({ provider: "codex" }), withRec("note", "codex", "gpt-9"));
  expect(r.primary.source).toBe("default");
  expect(r.unusableRecommendation).toEqual({ provider: "codex", model: "gpt-9" });
});
it("주와 같은 폴백 공급자 · 전역 폴백 꺼짐이면 폴백이 없다", () => {
  expect(resolveCallPolicy("note", { kind: kindRow({ fallbackProvider: "codex" }) }, llmRow({ provider: "codex" })).fallback).toBeNull();
  expect(resolveCallPolicy("note", {}, llmRow({ provider: "codex", fallback: false })).fallback).toBeNull();
});
it("멈춤 — 주가 멈추면 폴백이 주가 되고, 둘 다 멈추면 null", () => {
  const routed = routedCallPolicy(prod["note"], pausedCodex)!;
  expect(routed.primary).toMatchObject({ provider: "claude", model: "sonnet", effort: "medium" });
  expect(routed.fallback).toBeNull();
  expect(routed.escalation).toBeNull();
  expect(routedCallPolicy(prod["note"], pausedBoth)).toBeNull();
});
```

- [ ] **Step 2: 실패를 본다.**
- [ ] **Step 3: 만든다.** 문서 세 곳도 고친다.
- [ ] **Step 4: 통과를 본다** — `call-policy` · `policy`, 이어서 `escalation` · `loop`를 돌리고 `tsc`.
- [ ] **Step 5: 커밋** — `feat(jobs): 종류 → 집 잡 → 추천표 → 전역 정책 해석 · 종류마다 폴백 묶음 · 멈춤 경로`

### Task 5: 칸 저장 · 검증 · API

**Files:**
- Modify: `src/jobs/policy.ts`
  - `KindPolicyPatch` · `validateKindPolicyPatch` · `saveKindPolicy`를 둔다.
  - `JobPolicyPatch`와 `validateJobPolicyPatch`에 `fallbackProvider` · `fallbackModel` · `fallbackEffort`를 더한다(`JOB_PATCH_KEYS` :262 · 묶음 규칙 :351-372와 같은 꼴).
- Create: `src/app/api/jobs/kinds/[kind]/policy/route.ts` · `logic.ts`. `applyKindPolicyBody(db, rawKind, body, deps)`는 다음 순서다.
  1. 모르는 종류면 404.
  2. 검증 실패면 400.
  3. 바꾼 뒤의 주 공급자와 폴백 공급자가 같으면 400.
  4. 저장하고 `wakeDaemonAfterPolicySave`를 부른다.
  5. `EffectiveCallPolicy`를 돌려준다.
- Modify: `src/app/api/jobs/[id]/policy/logic.ts:19-29` — 잡 폴백 공급자가 그 잡의 실효 주 공급자와 같으면 400.
- Test: `tests/jobs/policy.test.ts`(:275 근처 `validateJobPolicyPatch` 묶음) · `tests/api/jobs-routes.test.ts`(:102-148 꼴)

**Interfaces:**
- Produces:
  ```ts
  export type KindPolicyPatch = Partial<Pick<KindPolicyRow, "provider" | "model" | "effort" | "fallbackProvider" | "fallbackModel" | "fallbackEffort">>;
  export function validateKindPolicyPatch(kind: string, body: unknown): { ok: true; kind: CallKindId; patch: KindPolicyPatch } | { ok: false; error: string };
  export async function saveKindPolicy(db: Db, kind: CallKindId, patch: KindPolicyPatch): Promise<KindPolicyRow>;
  export async function applyKindPolicyBody(db: Db, rawKind: string, body: unknown, deps?: …): Promise<{ status: number; body: unknown }>;
  ```

- [ ] **Step 1: 실패하는 테스트**

```ts
it("종류 칸 — 묶음 규칙", () => {
  expect(validateKindPolicyPatch("note", { model: "gpt-6.2-sol" }).ok).toBe(false);                 // provider 없이 model
  expect(validateKindPolicyPatch("note", { provider: "codex", model: "sonnet" }).ok).toBe(false);   // 다른 공급자 어휘
  expect(validateKindPolicyPatch("note", { fallbackProvider: "claude", fallbackModel: "opus", fallbackEffort: "high" }).ok).toBe(true);
  expect(validateKindPolicyPatch("nope", {}).ok).toBe(false);
});
it("POST /api/jobs/kinds/[kind]/policy — 404 · 400(같은 공급자) · 200", async () => {
  expect((await post("nope", {})).status).toBe(404);
  expect((await post("note", { fallbackProvider: "codex" })).status).toBe(400); // 주 공급자 codex(운영)
  const ok = await post("suggest", { provider: "claude", model: "opus", effort: "high" });
  expect(ok.status).toBe(200);
  expect(ok.body.primary).toMatchObject({ provider: "claude", model: "opus", source: "kind" });
});
```

- [ ] **Step 2: 실패를 본다.**
- [ ] **Step 3: 만든다.**
- [ ] **Step 4: 통과를 본다** — `policy` · `jobs-routes`를 돌리고 `tsc`.
- [ ] **Step 5: 커밋** — `feat(jobs): 종류 칸 · 잡 폴백 묶음 저장과 검증 — 주와 같은 폴백 공급자는 거부`

### Task 6: 호출을 종류로 부른다 — 배선

**Files:**
- Create: `src/jobs/kind-caller.ts` — `createKindCallLlm(policies, caller, paused): CallLlm`. 종류마다 `routedCallPolicy`를 거쳐 `caller.forPolicy(toLlmCallPolicy(…))`로 부른다. null이면 지금 막힘 갈래와 같은 오류를 낸다.
- Modify: `src/jobs/runners/types.ts:27-59`
  - `CallLlm`에 첫 인자 `kind: CallKindId`를 더한다.
  - `JobCtx.callPolicies: Record<CallKindId, EffectiveCallPolicy>`(멈춤을 거친 값)를 더한다.
- Modify: `src/jobs/runners/common.ts:41-77` — `LlmTracker`의 `call` · `callStrong` · `text` · `canEscalate`가 첫 인자로 종류를 받는다. `canEscalate(kind)`는 `ctx.callPolicies[kind].escalation != null`이다.
- Modify: `scripts/note-run.ts:171-196` — 단계마다 `loadCallPolicies` → `createKindCallLlm`. 잡 단위 `routedPolicy` · 스케줄러 판정은 그대로 둔다.
- Modify(종류를 넘긴다):
  - `src/jobs/runners/note.ts:50-57`("note") · `:77-83`("suggest")
  - `src/notes/run-enrich.ts:213-221`("concept-sections")
  - `src/jobs/runners/verify.ts:126-132`(`verifier.kindOf(target)`)
  - `src/jobs/runners/affiliations.ts:264,298-304`("first-page")
  - `src/jobs/runners/curate.ts:78`("curate")
  - `src/jobs/runners/recommend.ts:151`("recommend-approach")
- Modify: `src/verify/verifier.ts`와 팩토리 다섯 — `kindOf(target): CallKindId`를 더한다.
  - 저자: mode "affiliation" → "author-affiliation", 그 밖 → "author-identity".
  - 기관: "promote" → "institution-promote", 그 밖 → "institution-profile".
  - 출처: `target.section === "yearless"` → "venue-year", 그 밖 → "venue-place".
  - 벤치마크 → "benchmark-verify". 인용 → "citation-verify".
- Modify: `tests/jobs/runners/ctx-fixture.ts:13-27` — `scriptedLlm`이 `(kind, prompt)`를 남기고, `mkCtx`가 `callPolicies`를 준다.
- Test: `tests/jobs/kind-caller.test.ts`(새 파일) · `tests/jobs/runners/*.test.ts` · `tests/verify/*-factory.test.ts` · `tests/jobs/llm-call.test.ts`

**Interfaces:**
- Consumes: `EffectiveCallPolicy` · `routedCallPolicy` · `toLlmCallPolicy`(Task 4) · `createLlmCaller(...).forPolicy`(`src/jobs/llm-call.ts:222-228`)
- Produces:
  ```ts
  export type CallLlm = (kind: CallKindId, prompt: string, opts: { allowedTools?: readonly string[]; strong?: boolean }) => Promise<LlmReply>;
  export function createKindCallLlm(policies: Record<CallKindId, EffectiveCallPolicy>, caller: LlmCaller, paused: …): CallLlm;
  // LlmTracker: call(kind, prompt, tools?) · callStrong(kind, prompt, tools?) · text(kind, prompt, tools?) · canEscalate(kind) · counters() · stamp()
  ```

- [ ] **Step 1: 실패하는 테스트**

```ts
// tests/jobs/kind-caller.test.ts
it("정리 노트가 이어 붙인 연결 제안은 연결 제안 잡의 칸을 따른다", async () => {
  // note 잡 행 = codex gpt-6.2-sol low · suggest 잡 행 = codex gpt-6.1-terra low(사람)
  const callLlm = createKindCallLlm(policies, fakeCaller, noPause);
  await callLlm("suggest", "p", {});
  expect(fakeCaller.lastSlot).toMatchObject({ provider: "codex", model: "gpt-6.1-terra", effort: "low" });
});
it("종류마다 폴백 묶음으로 간다 — 주가 멈추면 폴백이 주", async () => {
  const callLlm = createKindCallLlm(prodPolicies, fakeCaller, pausedCodex);
  await callLlm("note", "p", {});
  expect(fakeCaller.lastSlot).toMatchObject({ provider: "claude", model: "sonnet", effort: "medium" });
});
// tests/jobs/runners/note.test.ts — 한 단위가 부른 종류
expect(llm.kindsCalled).toEqual(["note", "suggest"]);
// tests/verify/author-factory.test.ts
expect(authorVerifier.kindOf(target({ mode: "affiliation" }))).toBe("author-affiliation");
// tests/verify/venue-factory.test.ts
expect(venueVerifier.kindOf(target({ section: "yearless" }))).toBe("venue-year");
```

- [ ] **Step 2: 실패를 본다.**
- [ ] **Step 3: 만든다.** 모든 러너와 고정값을 새 시그니처로 맞춘다.
- [ ] **Step 4: 통과를 본다** — `kind-caller` · `llm-call` · `escalation` · `tests/jobs/runners/*` · `tests/verify/*-factory` · `loop` · `loop-db`를 2개씩 돌리고 `tsc`.
- [ ] **Step 5: 커밋** — `feat(jobs): LLM 호출을 종류로 부른다 — 정리 노트의 연결 제안도 연결 제안 칸을 따른다`

### Task 7: 종류별 기록(`job_runs.summary.kinds`)과 회차 줄

**Files:**
- Create: `src/jobs/kind-tally.ts`. 순수 모듈이고, 플랜 ③의 화면 로더도 읽는다.
- Modify: `src/jobs/runners/common.ts` — 호출마다 그 종류의 칸을 늘린다.
  - `calls`, `byModel[replyLabel(reply)]`, strong이면 `escalated`, `fellBack`이면 `fallbacks`.
  - `kinds(outcome)`는 이 단위(회차)에서 부른 종류마다 `units: 1`을 매기고, outcome이 "failed"면 `unitsFailed: 1`을 더한다. "blocked"(한도)는 실패로 세지 않는다.
- Modify: `src/jobs/runners/types.ts` — `UnitResult.kinds?: KindTallies` · `RoundResult.kinds?: KindTallies`. 러너는 결과를 낼 때 `kinds: llm.kinds(outcome)`를 싣는다.
- Modify: `src/jobs/run-record.ts`
  - `RESERVED`(69-71)에 "kinds"를 더한다.
  - `recordUnitEnd`(190 근처)는 `summary.kinds = mergeKindTallies(prev.kinds, u.kinds)`.
  - `closeRound`(213-233)는 `summary.kinds = r.kinds`.
- Modify: `src/jobs/summary.ts:341-376` — 종류가 둘 이상인 잡의 `summarizeRun`이 단위 수 자리에 종류별 수를 쓴다. 꼴은 `${CALL_KINDS[k].short} ${units}`를 " · "로 잇고, units > 0인 종류만, 선언 순서대로다. 종류가 하나인 잡은 지금 그대로다(사용자 2026-12-06 "하위 기록에 전부 페이지 기록이 아니라 좀 더 구체적으로").
- Modify(문서): `docs/ARCHITECTURE.md` — `summary.kinds`의 뜻(설계 §6).
- Test: `tests/jobs/kind-tally.test.ts`(새 파일) · `tests/jobs/run-record.test.ts` · `tests/jobs/summary.test.ts` · `tests/jobs/runners/verify*.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type KindTally = { calls: number; byModel: Record<string, number>; escalated: number; fallbacks: number; units: number; unitsFailed: number };
  export type KindTallies = Partial<Record<CallKindId, KindTally>>;
  export function mergeKindTallies(a?: KindTallies, b?: KindTallies): KindTallies;
  export function kindCallsTotal(t?: KindTallies): number;
  // LlmTracker.kinds(outcome: "ok" | "failed" | "blocked"): KindTallies
  ```

- [ ] **Step 1: 실패하는 테스트**

```ts
it("같은 60분 묶음의 두 단위가 종류별로 합쳐진다", async () => {
  // 단위 1: author-identity 호출 2(codex:gpt-6.1-terra 1 · 큰 모델 codex:gpt-6.2-astra 1) · 단위 2: author-affiliation 1 · 실패
  expect(row.summary.kinds["author-identity"]).toEqual({ calls: 2, byModel: { "codex:gpt-6.1-terra": 1, "codex:gpt-6.2-astra": 1 }, escalated: 1, fallbacks: 0, units: 1, unitsFailed: 0 });
  expect(row.summary.kinds["author-affiliation"]).toMatchObject({ calls: 1, units: 1, unitsFailed: 1 });
});
it("종류별 calls의 합 = llmClaude + llmCodex", async () => {
  expect(kindCallsTotal(row.summary.kinds)).toBe(row.summary.llmClaude + row.summary.llmCodex);
});
it("한도로 멈춘 단위는 실패로 세지 않는다", async () => {
  const t = trackLlm(ctxWith(blockedAfterOneCall));
  await t.call("author-identity", "p").catch(() => {});
  expect(t.kinds("blocked")["author-identity"]).toMatchObject({ units: 1, unitsFailed: 0 });
});
it("종류가 여럿인 잡의 회차 줄은 종류별로 센다", () => {
  expect(summarizeRun("verify.author", summaryWith({ "author-identity": 4, "author-affiliation": 2 }), 6, "ok")).toContain("신원 4 · 지금 소속 2");
});
```

- [ ] **Step 2: 실패를 본다.**
- [ ] **Step 3: 만든다.**
- [ ] **Step 4: 통과를 본다** — `kind-tally` · `run-record` · `summary` · `runners`를 돌리고 `tsc`.
- [ ] **Step 5: 커밋** — `feat(jobs): job_runs.summary.kinds — 종류별 호출 · 답한 모델 · 큰 모델로 다시 · 폴백 · 실패 · 회차 줄은 종류별로`

### Task 8: 토큰 · 도구 사용 수 — 따로 커밋(되돌리기 쉽게)

**Files:**
- Create: `src/jobs/call-usage.ts`
  - `parseCodexEvents`는 `turn.completed`의 usage(`input_tokens` · `cached_input_tokens` · `output_tokens` · `reasoning_output_tokens`)를 합한다. `item.completed`이면서 `item.type === "web_search"`인 수를 센다. 깨진 줄은 건너뛴다.
  - `parseClaudeUsage`는 봉투의 `usage`(`input_tokens` · `cache_read_input_tokens` · `cache_creation_input_tokens` · `output_tokens` · `server_tool_use.web_search_requests`)를 읽는다. `answeredId`는 `modelUsage` 키 가운데 outputTokens가 가장 큰 것이다.
  - 참고 구현: `reports/llm-policy/2026-12-04-model-per-job-2/tools/run.cjs:64-91`.
- Modify: `src/notes/llm-provider.ts:103-124` — codex 인자에서 `exec` 바로 뒤에 `--json`을 넣는다. `output`은 새 꼴 `{ via: "file-with-events"; path }`다. 답은 늘 `-o` 파일이고, 비었으면 사건 줄의 마지막 `agent_message`다.
- Modify: `src/jobs/llm-exec.ts:86-127` — `execCommand(cmd): ExecResult`.
  - 한도 판정(`limitFromExecError`)에는 stderr와 codex `error` · `turn.failed` 사건의 글만 넘긴다. 답 글은 넘기지 않는다.
- Modify: `src/notes/llm-fallback.ts:20-43` — exec가 `ExecResult`를 돌려준다. 빈 답 판정은 `.text`로 한다.
- Modify: `src/jobs/llm-call.ts:190-217` — `LlmReply`에 `usage` · `answeredId`를 싣는다.
- Modify: `src/qa/llm.ts:42` — `.text`만 쓴다(웹의 논문 질문).
- Modify: `src/jobs/kind-tally.ts` · `src/jobs/runners/common.ts`
  - `KindTally`에 `tokens` · `toolUses` · `untracked` · `answeredIds`를 더한다.
  - usage가 null이면 `untracked += 1`이고, 토큰은 더하지 않는다.
- Modify(문서): `docs/ARCHITECTURE.md` — 실행 계약이 "답 본문 + 사용량"이 되었다. 값(달러)은 계산하지 않는다(설계 §8).
- Test: `tests/jobs/call-usage.test.ts`(새 파일) · `tests/notes/llm-provider.test.ts:52,94` · `tests/notes/claude-args.test.ts` · `tests/jobs/llm-exec.test.ts` · `tests/jobs/llm-call.test.ts` · `tests/jobs/escalation.test.ts:43` · `tests/qa/llm.test.ts` · `tests/jobs/kind-tally.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type CallUsage = { input: number; cached: number; cacheWrite: number; output: number; reasoning: number; webSearch: number };
  export function parseCodexEvents(stdout: string): { usage: CallUsage | null; agentMessage: string | null; errors: string[] };
  export function parseClaudeUsage(stdout: string): { usage: CallUsage | null; answeredId: string | null };
  export type ExecResult = { text: string; usage: CallUsage | null; answeredId: string | null };
  // KindTally += { tokens: { input; cached; cacheWrite; output; reasoning }; toolUses: { webSearch }; untracked: number; answeredIds: Record<string, number> }
  ```

- [ ] **Step 1: 실패하는 테스트**

```ts
it("codex 사건 줄 — 두 턴을 합하고 웹 검색을 센다 · 깨진 줄은 건너뛴다", () => {
  const out = [ev("turn.completed", { usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 10, reasoning_output_tokens: 5 } }),
    ev("item.completed", { item: { type: "web_search" } }), "{not json",
    ev("turn.completed", { usage: { input_tokens: 50, cached_input_tokens: 0, output_tokens: 7, reasoning_output_tokens: 0 } })].join("\n");
  expect(parseCodexEvents(out).usage).toEqual({ input: 150, cached: 40, cacheWrite: 0, output: 17, reasoning: 5, webSearch: 1 });
});
it("사용량이 없으면 null — 0을 지어내지 않는다", () => {
  expect(parseCodexEvents("").usage).toBeNull();
  expect(parseClaudeUsage(JSON.stringify({ result: "x" })).usage).toBeNull();
});
it("claude 봉투 — 답한 모델 id는 출력이 가장 큰 키", () => {
  const r = parseClaudeUsage(JSON.stringify({ result: "x", usage: { input_tokens: 9, cache_read_input_tokens: 1, cache_creation_input_tokens: 2, output_tokens: 3, server_tool_use: { web_search_requests: 2 } },
    modelUsage: { "claude-sonnet-5-5": { outputTokens: 900 }, "claude-haiku-5-5": { outputTokens: 20 } } }));
  expect(r).toEqual({ usage: { input: 9, cached: 1, cacheWrite: 2, output: 3, reasoning: 0, webSearch: 2 }, answeredId: "claude-sonnet-5-5" });
});
it("codex 답은 표준출력에 사건 줄이 있어도 -o 파일에서 읽는다", () => {
  expect(execCommand(codexCmd({ stdout: events, outFile: "답" })).text).toBe("답");
  expect(execCommand(codexCmd({ stdout: eventsWithAgentMessage("대신 답"), outFile: "" })).text).toBe("대신 답");
});
it("답 글에 'rate limit'이 있어도 시간 초과 오류를 한도로 잘못 보지 않는다", () => {
  const err = catchErr(() => execCommand(codexCmd({ stdout: eventsWithAgentMessage("rate limit 문서를 요약"), stderr: "timed out", exit: 1 })));
  expect(err).not.toBeInstanceOf(LimitError);
});
it("사용량이 없는 호출은 untracked로 센다", async () => {
  const t = trackLlm(ctxReplying({ usage: null, answeredId: null }));
  await t.call("note", "p");
  expect(t.kinds("ok").note).toMatchObject({ calls: 1, untracked: 1, tokens: { input: 0, cached: 0, cacheWrite: 0, output: 0, reasoning: 0 } });
});
```

- [ ] **Step 2: 실패를 본다.**
- [ ] **Step 3: 만든다.** 인자 순서를 핀한 테스트(`llm-provider.test.ts:52,94`)도 새 꼴로 고친다.
- [ ] **Step 4: 통과를 본다** — 위 Test 파일을 2개씩 돌리고 `tsc`.
- [ ] **Step 5: 커밋(이 태스크만 따로)** — `feat(llm): 호출마다 토큰 · 웹 검색 수를 남긴다 — codex --json 사건 줄 · claude 봉투 usage · 값은 계산하지 않는다`

### Task 9: 반영과 확인(코디네이터)

- [ ] 전체 테스트와 `tsc`를 돌리고 결과를 그대로 보고한다: `sh scripts/mac/run.sh npx vitest run --maxWorkers=2` · `sh scripts/mac/run.sh npx tsc --noEmit`.
- [ ] 비밀 검사 뒤 push한다.
- [ ] 운영에 넣는다.
  1. 돌던 잡을 확인한다.
  2. `sh scripts/mac/run.sh npm run db:migrate`
  3. 데몬을 다시 띄운다(`install-daemon.sh --remove` → `install-daemon.sh` · "데몬 시작").
  4. 웹을 다시 띄운다(`hubctl.mjs stop ah` → `start ah`).
- [ ] 실DB를 읽기 전용으로 확인한다. 스크립트는 `reports/llm-policy/<날짜>-call-kinds-rollout/tools/`에 두고, 결과물 폴더에 `result.json`을 둔다.
  - `job_policy` 일곱 행의 공급자 · 모델 · effort가 비었다.
  - `loadCallPolicies`의 종류마다 주 · 폴백 · 출처 · 큰 모델로 다시가 Task 4 표와 같다. 지금과 달라진 것은 소속 표기 묶기 · 폴백뿐이다.
  - 몇 시간 뒤 새 `job_runs` 행에 `summary.kinds`가 있고, `kindCallsTotal = llmClaude + llmCodex`이며, 토큰과 웹 검색 수가 찬다(`untracked` 비율도 적는다).
