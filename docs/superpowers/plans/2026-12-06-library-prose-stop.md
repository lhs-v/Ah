# '내 서재에서' 글 멈춤 — 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 저자·기관 '내 서재에서'(usage 절)를 LLM이 더 쓰지 않게 하고, 페이지 머리와 홈 저자 소개 카드에서 내린다. 저장된 글은 관리(▸) 안에 남긴다.

**Architecture:**
- 저자·기관 검증기에서 짧은 회차(library 모드)를 통째로 걷는다.
- 프로필 회차가 묻는 절을 `["definition"]`으로 줄인다.
- 화면 `EntityLeads`는 소개 한 칸만 그리고, 관리의 절 보기가 usage 본문을 보인다.
- 홈 `author_intro`는 소개만 싣는다.

**Tech Stack:** TypeScript · Next.js app router · drizzle/Postgres · vitest + PGlite

**Spec:** `docs/superpowers/specs/2026-12-05-llm-call-kinds-design.md` §4(4.1~4.4)
- 근거: `reports/llm-policy/2026-12-06-library-prose-review/`(git 밖)

## Global Constraints

- **구현자가 건드리지 않는 것:** 실DB · 데몬 · 웹 서버 · `claude -p` · codex. 테스트는 PGlite로 한다. 실DB 확인과 반영은 마지막 태스크(코디네이터)가 한다.
- **테스트:**
  - 먼저 실패를 본 뒤 고친다.
  - vitest는 파일 단위로 한 번에 2개 이하만 돌린다. 예: `sh scripts/mac/run.sh npx vitest run tests/verify/author-select.test.ts`.
  - 전체 테스트(15~20분)는 코디네이터가 마지막에 돌린다.
  - 태스크 끝마다 `sh scripts/mac/run.sh npx tsc --noEmit`.
- **프롬프트 버전 상수는 올리지 않는다:** `AUTHOR_PROFILE_VERSION` "ap3" · `INSTITUTION_PROFILE_VERSION` "ip2" · NOTE/SUGGEST/ENRICH. 프로필은 버전을 올려도 다시 묻지 않으니 문구만 고친다.
- **지우는 범위:** 죽은 코드 · 죽은 테스트 · 낡은 주석을 남기지 않는다. 지우는 것은 이 계획이 적은 기호뿐이다. `libraryMaterial`(프로필 프롬프트가 쓴다) · `loadLibraryPaperIds` · `newSinceReview` · `loadLlmReviewBaselines`는 남긴다.
- **멈춤 주석:** 아래 자리에 "2026-12-06 멈춤 — 호출 종류 설계 §4"를 단다(설계 §4.4).
  - `PROFILE_SECTION_KEYS`
  - 칸 이름 `SECTION_LABEL_BY_KIND.*.usage`
  - `EntityLeads`
  - 스포트라이트 `authorIntro`
  - 저자·기관 선별
- **화면 글:** 쉬운 말 · 절대 날짜. 색은 `globals.css` 변수, 치수는 `src/app/home/home-scale.ts`. `localeCompare`는 금지다(`src/lib/cmp.ts`).
- **커밋:**
  - 한국어로 무엇을·왜를 쓴다.
  - 끝 두 줄은 정확히 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` · `Claude-Session: https://claude.ai/code/session_01JYSe29Xo5xrdgzwiw3zn4h`.
  - `git add`에는 경로를 적는다. 다른 세션의 미추적 파일 `docs/diagrams/*` · `docs/result.json`은 넣지 않는다.
  - push는 코디네이터만 비밀 검사 뒤에 한다.
- **비밀 · 개인 기록:** `.env.local` 값은 출력하지 않는다. 방문 수 같은 개인 기록은 커밋 · 문서에 쓰지 않는다.

## Review Focus

1. **신원 '애매' 저자의 회차.** 지금 usage만 저장하는 갈래(`src/verify/author/apply.ts:371-373`)가 `{usage: undefined}`를 넘기면, 회차마다 no_change 이력 행과 "내 서재에서 버림" 로그가 생긴다. 아무 절도 쓰지 않아야 한다(Task 1).
2. **묻지 않은 usage가 답에 와도 저장하지 않는다**(저자·기관 — Task 1).
3. **사람이 ✎로 고친(잠긴) usage가 있는 페이지.** 머리에는 서지 않고, 관리 안에서 본문과 ✎가 보인다(Task 4).
4. **소개가 없는 페이지.** "왜 없는지" 한 줄만 한 칸으로 서고, 빈 두 칸 틀이 남지 않는다(Task 4).
5. **홈 저자 소개 카드.**
   - usage가 없던 저자는 키(글 해시)와 이력이 그대로다(Task 5).
   - usage가 있던 저자의 옛 카드는 다음 회차에 `expireMissing`이 만료시킨다(기존 동작).
   - 2026-12-06 닫은 author_intro 카드는 0장이라, 닫은 카드가 새 키로 되살아나는 일은 없다.

---

### Task 1: 프로필 회차가 usage를 묻지도 저장하지도 않는다(저자·기관)

**Files:**
- Modify: `src/classify/entity-kind-tables.ts:233-243`
  - `PROFILE_SECTION_KEYS = ["definition"]`
  - "2절" 주석(175 · 188-189 · 202-231)을 고친다.
- Modify: `src/verify/author/prompt.ts` — `buildAuthorPrompt`에서 `...LIBRARY_PROSE_RULE_LINES`(191)를 뺀다.
- Modify: `src/verify/institution/prompt.ts` — `buildProfilePrompt`에서 "- usage의 재료는 …"(260) · `...LIBRARY_PROSE_RULE_LINES`(261)를 뺀다.
  - 재료 블록(trajBlock · topBlock · 오간 사람 — 272-275)은 소개의 맥락으로 남긴다.
  - 143의 "usage의 근거" 주석을 고친다.
- Modify: `src/verify/author/apply.ts:371-373` — 신원 '애매' · 강등 갈래는 절을 하나도 넘기지 않는다.
- Test:
  - `tests/classify/entity-kind-tables.test.ts:91-128`
  - `tests/verify/author-parse.test.ts`(38 · 48 · 125) · `tests/verify/institution-parse.test.ts`(55 · 61)
  - `tests/verify/author-apply.test.ts`(106 · 197-218 · 262 · 278) · `tests/verify/institution-apply.test.ts:249`
  - `tests/verify/author-prompt.test.ts`(53 · 59) · `tests/verify/institution-prompt.test.ts`(156 · 162)
  - `tests/verify/empty-section.test.ts`(74 · 147)

**Interfaces:**
- Produces: `PROFILE_SECTION_KEYS: readonly SectionKey[]`는 `["definition"]`이다. `PROMPT_SECTION_KEYS.author`와 `.institution`이 그 객체를 가리킨다. Task 2·3은 이 위에서 짧은 회차를 걷는다.

- [ ] **Step 1: 테스트를 새 계약으로 바꾼다(실패해야 한다)**

```ts
// tests/classify/entity-kind-tables.test.ts — 104-108 · 122-128 두 it를 바꾼다
it("저자·기관 프로필은 소개 한 절만 묻는다(2026-12-06 '내 서재에서' 멈춤)", () => {
  expect([...PROFILE_SECTION_KEYS]).toEqual(["definition"]);
  expect(PROMPT_SECTION_KEYS.author).toBe(PROFILE_SECTION_KEYS);
  expect(PROMPT_SECTION_KEYS.institution).toBe(PROFILE_SECTION_KEYS);
  expect(PROMPT_SECTION_KEYS.author).not.toBe(ENRICH_SECTION_KEYS);
});

// tests/verify/author-parse.test.ts · institution-parse.test.ts — 기존 확인(confirmed) 답 고정값에 usage를 넣고
it("묻지 않은 usage는 답에 있어도 읽지 않는다", () => {
  const v = parseAuthorVerdict(answerWith({ usage: { text: "서재에서는 …(서재 논문)", reason: "r" } }), ctx);
  expect(Object.keys(v!.sections)).toEqual(["definition"]);
});

// tests/verify/author-apply.test.ts — 197-218(애매 갈래 "usage만")을 바꾼다
it("신원이 애매하면 어떤 절도 쓰지 않고 이력 행도 남기지 않는다", async () => {
  // 같은 고정값: 애매 판정 + usage 답 · 실행 전 usage 글 "전 글"
  expect(await revisionCount(db, authorId, "usage")).toBe(0);
  expect(await sectionText(db, authorId, "usage")).toBe("전 글");
});

// tests/verify/author-prompt.test.ts · institution-prompt.test.ts
expect(prompt).not.toContain('"usage"');           // 출력 꼴에 usage 칸이 없다
expect(prompt).not.toContain("3~5문장");            // LIBRARY_PROSE_RULE_LINES 첫 줄의 고유 문구
```

- [ ] **Step 2: 실패를 본다**

Run: `sh scripts/mac/run.sh npx vitest run tests/classify/entity-kind-tables.test.ts tests/verify/author-apply.test.ts`
Expected: FAIL — `["definition","usage"]` ≠ `["definition"]`, usage 이력 1 ≠ 0.

- [ ] **Step 3: 위 Files대로 고친다.** 나머지 고정값의 `{definition, usage}`를 `{definition}`로 맞춘다. 예: empty-section 147 `{definition: "not_found"}`.

- [ ] **Step 4: 통과를 본다** — 위 Test 파일들을 2개씩 돌린다. 이어서 `sh scripts/mac/run.sh npx tsc --noEmit`.

- [ ] **Step 5: 커밋** — `fix(verify): 저자·기관 프로필 회차가 '내 서재에서'를 묻지도 저장하지도 않는다 — 2026-12-06 멈춤(임시)`

### Task 2: 저자 검증기의 짧은 회차(library)를 걷는다

**Files:**
- Modify: `src/verify/author/select.ts`
  - `AuthorTarget.mode`(51)에서 `"library"`를, `ruleProblems`(55-56)를 뺀다.
  - `libraryDue`(68-96) · 묶음 끝(159) · 178 줄을 지운다.
  - 안 쓰게 된 import(32의 `loadLlmReviewBaselines` · `newSinceReview`, 33 · 34 · 35)를 정리한다. `loadLibraryPaperIds`는 남긴다.
  - 머리 주석(3-4의 묶음 수 "넷" 등 · 14-21)을 사실대로 고치고 멈춤 주석을 단다.
- Modify: `src/verify/author/factory.ts` — `buildLibraryPrompt` import(10)와 library 갈래(48-54)를 지운다.
- Modify: `src/verify/author/prompt.ts`
  - `buildLibraryPrompt`(215-248)와 import(17 · 20)를 정리한다.
  - 주석에서 짧은 회차 말을 고친다: `libraryMaterial`(80 · 109) · `KOREAN_RULE_LINE`(42) · `AUTHOR_PROFILE_VERSION`(45-51). 값 "ap3"는 그대로다.
- Modify: `src/verify/author/parse.ts` — library 판정 멤버(51-52), 갈래(121-127), `ParseAuthorVerdictCtx.mustRewrite`(56-57)를 지운다.
- Modify: `src/verify/author/apply.ts` — `kind` 합(188 · 194), 216 가드, 229-232 가드 UPDATE, library 갈래(298-303)를 지운다.
- Delete: `tests/verify/author-library.test.ts`
- Modify: `tests/verify/rule-rewrite.test.ts` — 저자 부분을 지운다. 기관 부분은 Task 3에서.
- Test: `tests/verify/author-select.test.ts` · `tests/verify/author-factory.test.ts`

**Interfaces:**
- Produces: `AuthorTarget.mode: "initial" | "refresh" | "affiliation"`. 이 셋이 플랜 ②의 종류 `author-identity`(initial · refresh)와 `author-affiliation`이 된다.

- [ ] **Step 1: 실패하는 테스트**

```ts
// tests/verify/author-select.test.ts
it("마지막 검토 뒤 서재 논문이 붙은 저자도 '내 서재에서' 대상으로 뽑지 않는다", async () => {
  // 고정값: 확인된 저자 · 서재 3편 · 검토 뒤 새 논문 1편 · 다른 묶음 조건 없음
  const targets = await selectAuthorTargets(db, 10);
  expect(targets.map((t) => t.slug)).not.toContain(slug);
  expect(targets.every((t) => t.mode !== ("library" as string))).toBe(true);
});
```

- [ ] **Step 2: 실패를 본다** — `sh scripts/mac/run.sh npx vitest run tests/verify/author-select.test.ts`. Expected: FAIL(그 저자가 mode "library"로 뽑힌다).
- [ ] **Step 3: 위 Files대로 지운다.**
- [ ] **Step 4: 통과를 본다** — `author-select` · `author-factory` · `author-apply` · `author-parse` · `author-prompt`를 2개씩 돌리고 `tsc`.
- [ ] **Step 5: 커밋** — `refactor(verify): 저자 검증기에서 '내 서재에서' 짧은 회차를 걷는다 — 2026-12-06 멈춤`

### Task 3: 기관 검증기의 짧은 회차를 걷고, 남은 규율 기호를 지운다

**Files:**
- Modify: `src/verify/institution/select.ts`
  - 타입(32-38)에서 `"library"`를 뺀다.
  - `libraryDue`(69-93) · `ProfileRow`(95) · `libraryRows`(123) · dedup 셋째 묶음과 131의 spread를 지운다.
  - import 27-30을 정리한다. `loadLibraryPaperIds`는 남긴다.
  - 머리 주석(3 · 12-17)과 멈춤 주석.
- Modify: `src/verify/institution/factory.ts:41-46` — library ctx를 지운다.
- Modify: `src/verify/institution/prompt.ts`
  - `buildLibraryPrompt`(282-319)와 dispatch(323)를 지운다.
  - import 23 · 26을 정리한다.
  - 주석 73 · 143 · `INSTITUTION_PROFILE_VERSION`(44-46)을 고친다. 값 "ip2"는 그대로다.
- Modify: `src/verify/institution/parse.ts` — library 멤버(30-31), `LibraryVerdict`(34), 갈래(86-93), ctx의 `"library"`/`mustRewrite`(36-37), `isSectionText` import(15)를 지운다.
- Modify: `src/verify/institution/apply.ts` — `LibraryVerdict` import(44), mode 검사·dispatch(99-102), `applyLibrary`(106-122)를 지운다.
- Modify: `src/notes/prompts.ts`
  - 다음을 그 문서 주석(338-343 · 355-359)과 함께 지운다: `LIBRARY_PROSE_AVOID_WORDS` · `LIBRARY_PROSE_MAX_CHARS` · `LIBRARY_PROSE_RULE_LINES` · `libraryProseProblems` · `libraryRoundWhy` · `libraryRoundNoChangeLine` · `libraryRoundSchema`(344-387).
  - `AUTHOR_SECTION_LABEL.usage`(320)와 `INSTITUTION_SECTION_LABEL.usage`(334)는 `Record`라 남긴다. 주석은 "2026-12-06부터 묻지 않는다"로 하고, 315 · 331의 "이 두 키"를 "이 세 키"로 고친다.
- Delete: `tests/verify/institution-library.test.ts` · `tests/verify/rule-rewrite.test.ts`
- Modify: `tests/institutions/library-scope.test.ts:65-74`(mode "library"를 기대하는 it) · `tests/notes/prompts.test.ts`(5 · 524-527 · 537-544 · 551-562)
- Test: `tests/verify/institution-select.test.ts` · `tests/verify/institution-factory.test.ts`

**Interfaces:**
- Produces: `InstitutionTarget = { mode: "promote"; … } | { mode: "initial" | "refresh"; … }`. 플랜 ②의 `institution-promote` · `institution-profile`이 된다.

- [ ] **Step 1: 실패하는 테스트**

```ts
// tests/verify/institution-select.test.ts
it("서재 논문이 붙은 기관도 '내 서재에서' 대상으로 뽑지 않는다", async () => {
  const targets = await selectInstitutionTargets(db, 10);
  expect(targets.some((t) => t.mode === ("library" as string))).toBe(false);
});
// tests/notes/prompts.test.ts
it("서재 글 규율 기호는 더 내보내지 않는다(2026-12-06 멈춤)", async () => {
  const m = await import("@/notes/prompts");
  for (const k of ["LIBRARY_PROSE_RULE_LINES", "libraryProseProblems", "libraryRoundSchema"]) expect(m).not.toHaveProperty(k);
});
```

- [ ] **Step 2: 실패를 본다** — 두 파일을 돌린다.
- [ ] **Step 3: 위 Files대로 지운다.**
- [ ] **Step 4: 통과를 본다** — `institution-*` 검증 테스트 · `library-scope` · `prompts`를 2개씩 돌리고 `tsc`. 끝에 `rg -n "LIBRARY_PROSE|libraryRound|buildLibraryPrompt|mustRewrite" src tests`가 빈 결과다.
- [ ] **Step 5: 커밋** — `refactor(verify): 기관 '내 서재에서' 짧은 회차와 글 규율 기호를 걷는다 — 2026-12-06 멈춤`

### Task 4: 페이지 머리는 소개 한 칸, 저장된 글은 관리 안에서 본다

**Files:**
- Modify: `src/app/entity-leads.tsx`
  - props에서 `usage` · `asOf`를 빼고, `LibraryAsOf`(17) · `AS_OF_LINE`(20) · library 칸(36-41) · 두 칸 분기(42-50)를 지운다.
  - 한 칸은 `maxWidth: READ_MEASURE_W`를 유지한다(`tests/home/layout-widths.test.ts:222`).
  - 머리 주석(1-8)을 사실대로 고치고 멈춤 주석을 단다.
- Modify: `src/app/authors/[slug]/page.tsx` — import 23과 호출 97(`libraryReviewOf`), `usage=`(113), `asOf=`(114), `textShownAbove`(189)를 지운다. 머리 주석(37-44)의 블록 순서도 고친다.
- Modify: `src/app/institutions/[slug]/page.tsx` — 29 · 93 · 138 · 139 · 199를 같은 꼴로 고치고, 머리 주석(10-15)도 고친다.
- Modify: `src/app/entity-sections-view.tsx:177-181,222` — `textShownAbove` prop을 지운다. 부르는 곳은 두 페이지뿐이다.
- Modify: `src/institutions/position-words.ts:261-272` — `libraryAsOfText`를 지우고 `MANAGE_INTRO_EDIT` 주석을 고친다.
- Modify: `src/classify/review-baseline.ts:87-93` — `libraryReviewOf`를 지우고 머리 주석(4-9 · 73-75)을 고친다.
- Modify: `src/app/globals.css:65-70` — `.entity-leads-grid.two`와 그 `@container` 규칙을 지운다.
- Modify: `src/app/entity-labels.ts:36-44` — usage 라벨 주석: "2026-12-06부터 머리에 서지 않는다 — 관리 안 절 이름으로만 쓴다(호출 종류 설계 §4.4)".
- Test:
  - `tests/home/entity-leads-render.test.tsx`(17-51을 다시 쓴다)
  - `tests/home/entity-sections-view-render.test.tsx:194-212`
  - `tests/institutions/detail-page-positions.test.tsx:126-149`
  - `tests/classify/review-baseline.test.ts:49-75`(`libraryReviewOf` 부분만 지운다 — 57 · 73의 `loadLibraryPaperIds` 단언은 남긴다)
  - `tests/institutions/library-scope.test.ts:71`

**Interfaces:**
- Produces: `EntityLeads({ kind, definition, absent }: { kind: "author" | "institution"; definition: string | null; absent: string | null })`
- Produces: `EntitySectionsView`에 `textShownAbove`가 없다.

- [ ] **Step 1: 실패하는 테스트**

```tsx
// tests/home/entity-leads-render.test.tsx
it("머리는 소개 한 칸만 선다", () => {
  const html = renderToStaticMarkup(<EntityLeads kind="author" definition="OpenAI의 연구자." absent={null} />);
  expect(html).toContain("OpenAI의 연구자.");
  expect(html).not.toContain("내 서재에서");
  expect(html).not.toContain("entity-leads-grid two");
});
it("소개가 없으면 왜 없는지 한 줄이 한 칸으로 선다", () => {
  const html = renderToStaticMarkup(<EntityLeads kind="institution" definition={null} absent="서재 논문이 3편이 되면 소개를 씁니다." />);
  expect(html).toContain("서재 논문이 3편이 되면 소개를 씁니다.");
  expect(html).not.toContain("entity-leads-grid two");
});
// tests/home/entity-sections-view-render.test.tsx — 194-212를 바꾼다
it("관리 안 절 보기에서 '내 서재에서' 본문과 ✎가 보인다 — 잠긴 글도", () => {
  // 고정값: usage = { text: "서재에서는 GPT 계열의 첫 저자다.", lockedAt: <날짜> }
  expect(html).toContain("서재에서는 GPT 계열의 첫 저자다.");
  expect(html).toContain("✎");
});
```

- [ ] **Step 2: 실패를 본다** — 두 render 테스트를 돌린다. props가 맞지 않거나 단언이 실패해야 한다.
- [ ] **Step 3: 위 Files대로 고친다.**
- [ ] **Step 4: 통과를 본다** — Test 목록을 2개씩 돌리고 `tsc`.
- [ ] **Step 5: 커밋** — `feat(entities): 저자·기관 페이지 머리에서 '내 서재에서'를 내리고 관리 안에서 저장된 글을 보인다`

### Task 5: 홈 '읽을 거리' 저자 소개 카드는 소개만 싣는다

**Files:**
- Modify: `src/spotlight/collectors/reading.ts:254-278`
  - `authorIntro`가 `joinSections(def, undefined)`로 부른다. `joinSections`는 개념 `conceptDefinition`(290)이 usage를 계속 쓰므로 그대로 둔다.
  - 주석(18 · 62)을 고치고 멈춤 주석을 단다.
- Modify: `src/spotlight/kinds.ts:126,140` — `author_intro.describe`에서 "(+서재에서의 궤적)"을 뺀다. 20~60자 규칙은 `tests/spotlight/kinds.test.ts:68-75`.
- Test: `tests/spotlight/collectors-reading.test.ts:281-312`

**Interfaces:**
- Produces: 저자 소개 카드 키 `author_intro:<authorId>:<summaryHash(소개 원문)>`

- [ ] **Step 1: 실패하는 테스트**

```ts
// tests/spotlight/collectors-reading.test.ts — 281-312를 바꾸고 하나 더한다
it("저자 소개 카드는 소개 절만 싣는다 — usage가 있어도", async () => {
  // 고정값: definition "OpenAI의 연구자."(t0) · usage "서재에서는 GPT 계열의 첫 저자다."(t1)
  expect(card.payload.md).toBe("OpenAI의 연구자.");
  expect(card.occurredAt).toEqual(t0);
  expect(card.key).toBe(`author_intro:${authorId}:${summaryHash("OpenAI의 연구자.")}`);
});
it("usage가 없던 저자의 카드 키는 바뀌지 않는다", async () => {
  // 고정값: definition만 · 바꾸기 전과 같은 키
  expect(card.key).toBe(`author_intro:${authorId}:${summaryHash("OpenAI의 연구자.")}`);
});
```

- [ ] **Step 2: 실패를 본다** — `sh scripts/mac/run.sh npx vitest run tests/spotlight/collectors-reading.test.ts`
- [ ] **Step 3: 위 Files대로 고친다.**
- [ ] **Step 4: 통과를 본다** — `collectors-reading` · `kinds`를 돌리고 `tsc`.
- [ ] **Step 5: 커밋** — `feat(spotlight): 저자 소개 카드는 소개만 싣는다 — '내 서재에서' 멈춤`

### Task 6: 잡 설명 · 스펙 · ARCHITECTURE를 사실대로

**Files:**
- Modify: `src/jobs/registry-meta.ts` — 다음 문장에서 '내 서재에서'를 지운다. 기존 핀(`tests/jobs/registry-meta.test.ts` 22-33 · 127-136 · 234-242)은 그대로 통과해야 한다.
  - verify.author: what(97) · when(98) · why(99)
  - verify.institution: what(122) · when(123) · why(124)
- Modify(주석만): `src/ops/status-data.ts:49,62`("3버킷") · `src/classify/section-write.ts:71` · `src/classify/entity-history.ts:105-106` · `src/classify/entity-description.ts:77` · `src/institutions/family.ts:91`
- Modify(문서):
  - `docs/superpowers/specs/2026-09-06-author-entity-design.md`: 결정 표 5행(17) · 151 · §15 표(321)에 "2026-12-06 멈춤 — 호출 종류 설계 §4" 덧말.
  - `docs/superpowers/specs/2026-09-17-institution-entity-design.md`:
    - §17.9(781) · §17.10(815-816) · §17.11(838) · §17.12(841) 머리에 멈춤 덧말
    - 용어집 566 · 577
    - 페이지 순서 730 · 734-735
  - `docs/superpowers/specs/2026-10-02-home-spotlight-design.md:132` — author_intro는 소개만.
  - `docs/ARCHITECTURE.md`:
    - 531-538 · 574-577에 덧말.
    - 최근 변경 기록에 한 줄: 무엇 · 왜 · 설계 §4 · 저장된 글 상태는 설계 §4.4. 방문 수는 쓰지 않는다.
- Test: `tests/jobs/registry-meta.test.ts`

- [ ] **Step 1: 실패하는 테스트**

```ts
it("검증 잡 설명에 멈춘 일('내 서재에서' 다시 쓰기)이 없다", () => {
  for (const id of ["verify.author", "verify.institution"] as const)
    for (const line of Object.values(JOB_META[id].describe)) expect(line).not.toContain("내 서재에서");
});
```

- [ ] **Step 2: 실패를 본다** — `sh scripts/mac/run.sh npx vitest run tests/jobs/registry-meta.test.ts`
- [ ] **Step 3: 위 Files대로 고친다.**
- [ ] **Step 4: 통과를 본다** — `registry-meta` · `tests/home/jobs-labels.test.ts`를 돌리고 `tsc`.
- [ ] **Step 5: 커밋** — `docs: '내 서재에서' 멈춤을 잡 설명 · 저자·기관·홈 스펙 · ARCHITECTURE에 적는다`

### Task 7: 반영과 확인(코디네이터)

- [ ] 전체 테스트와 `tsc`를 돌리고 결과를 그대로 보고한다(실패 포함): `sh scripts/mac/run.sh npx vitest run --maxWorkers=2` · `sh scripts/mac/run.sh npx tsc --noEmit`.
- [ ] 비밀 검사(`scripts/make-handoff.sh`와 같은 방법) 뒤 push한다.
- [ ] 운영에 넣는다.
  - `select job from job_runs where finished_at is null`로 돌던 잡을 확인한다.
  - 데몬: `sh scripts/mac/install-daemon.sh --remove` → `sh scripts/mac/install-daemon.sh` → `logs/notes-run.log`의 "데몬 시작"을 본다.
  - 웹: `node ~/Claude/ProjectHub/bin/hubctl.mjs stop ah` → `start ah`.
- [ ] 세 폭 실화면을 본다.
  - 대상: usage가 있던 저자 페이지 1곳 · 기관 페이지 1곳 × 1440 · 821 · 460.
  - 실행: `node reports/status/2026-11-26-drilldown-and-lists/tools/page-shot.mjs <origin> <path> <width> <prefix>`. 방문 비콘 차단과 `po:nolog`는 스크립트가 한다.
  - 관리(▸)를 펼쳐 usage 본문이 보이는지 확인한다.
- [ ] 실DB를 읽기 전용으로 확인한다(`reports/llm-policy/2026-12-06-library-prose-review/tools/stored-texts.cjs`).
  - 저장된 글이 저자 846 · 기관 108 그대로다.
  - 반영 몇 시간 뒤 다시 세어 usage 이력 행이 늘지 않았다(저자 1,221 · 기관 336).
