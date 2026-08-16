# 벤치마크·데이터셋 엔티티 구현 플랜

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 벤치마크·데이터셋을 세 번째 엔티티로 세운다 — CWC 자동 시드, Pass B 제안 채널, Pass D 보강(웹 링크 카드 포함), 개념 동형 페이지.

**Architecture:** 새 테이블 둘(`benchmarks`·`paper_benchmarks`) + `entityKind` 확장으로 절·이력·편집·피드를 전부 재사용하고, 보강은 Pass D 사슬에 세 번째 kind로 편입한다(프롬프트 변형 + benchmark kind만 WebSearch 허용). 시드는 CWC가 이미 실어온 `papers.benchmark_dataset`(32편)에서 결정론으로.

**Tech Stack:** Drizzle · PGlite 테스트 · claude 헤드리스(`--allowedTools WebSearch`) · Next.js 16.

**원 스펙:** `docs/superpowers/specs/2026-08-12-benchmark-entity-design.md` (사용자 승인 08-12).

---

## 전제 — 확인된 편입 지점 (구현자 재확인 불요)

- `NOTE_INBOX_KINDS = ["note_area_suggest", "note_task_link", "note_concept_link"]` · `KIND_OF`(`src/notes/ingest-note.ts:57-61`) — 여기에 benchmark 추가.
- harvest 스텝 함수들: `syncCwcTaxonomy`·`seedCwcMethods`(`src/ingest/harvest-cwc.ts:58·91`) — `seedCwcBenchmarks`를 동형으로.
- `buildClaudeArgs(model, effort)`(`src/notes/claude-args.ts:15`) — 도구 허용 파라미터 확장 지점.
- `buildPassBPrompt`의 어휘는 `SystemPackage`로 주입(`src/notes/prompts.ts:115` — areas·rejected·linked 슬러그들) — 벤치마크 어휘·linked도 같은 자리.
- `EntityKind = "method" | "task"`(`src/classify/entity-description.ts`) — 확장 시 kind 분기 5곳: 게이트 `linkedEntities`(enrich-targets) · 발췌 `loadLinkQuotes`(enrich-excerpts) · 이력 링크 조회(entity-history) · `entityExists`(section-edit) · API kind 검증(api/entity-sections/logic).
- Pass D 버전 상향 **불필요** — 벤치마크는 전부 신규 엔티티라 fresh 큐로 들어오고, 개념·분야 재검토를 유발하지 않는다.

## 파일 구조

| 파일 | 책임 |
|---|---|
| Modify `src/db/schema.ts` + Create `drizzle/0043_*.sql` | `benchmarks`·`paper_benchmarks` + entityKind enum `'benchmark'` |
| Modify `src/ingest/harvest-cwc.ts` | `seedCwcBenchmarks`(idempotent) + 주간 러너 배선 |
| Modify kind 분기 5곳 | benchmark 갈래(각각 기존 두 kind와 동형 테스트) |
| Modify `src/notes/ingest-note.ts`·`prompts.ts`·`types.ts`·`approve-suggestion.ts` | Pass B 벤치마크 채널(h1-6) |
| Modify `src/notes/prompts.ts`·`types.ts`·`ingest-pass-d.ts`·`run-pass-d.ts`·`claude-args.ts`·`scripts/note-run.ts` | Pass D 벤치마크 변형 + links·hfId + WebSearch |
| Create `src/app/benchmarks/page.tsx`·`[slug]/page.tsx` + Modify `entity-sections-view.tsx`·`entity-labels.ts`·허브 칩 | 페이지 |
| Test | 각 기존 테스트 파일에 절 추가 + `tests/ingest/seed-benchmarks.test.ts` |

---

### Task 1: 스키마 + entityKind 확장

**Files:** Modify `src/db/schema.ts` · Create `drizzle/0043_*.sql`(생성만·적용 금지) · Test `tests/classify/entity-sections.test.ts`(절 추가)

- [ ] **Step 1: 실패 테스트** — `entity_sections`에 `entityKind: 'benchmark'` 행을 넣고 `loadEntitySections(db, 'benchmark', [id])`로 읽힌다(타입이 아직 좁아 컴파일부터 실패할 것).
- [ ] **Step 2: 구현**

```typescript
export const benchmarks = pgTable("benchmarks", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),           // 원 표기 보존("AIME 2024")
  slug: text("slug").notNull().unique(),  // 소문자 kebab("aime-2024") — 개념 slug 관례
  aliases: jsonb("aliases").$type<string[]>(), // 표기 변형·병합 흡수(methods 동형)
  origin: text("origin", { enum: ["cwc", "promoted"] }).notNull(),
  status: text("status", { enum: ["active", "merged"] }).notNull().default("active"),
  hfId: text("hf_id").unique(),           // HF dataset id — 정경 식별자 앵커(s2AuthorId 동형)
  // 원본 링크 — LLM(Pass D)이 웹 검색으로 찾음. null=미탐색. 비어 있을 때만 채움(coalesce —
  // 사람 확인 거친 값을 LLM이 덮지 않게). reason 필수는 파서가 강제.
  links: jsonb("links").$type<{ kind: "official" | "hf" | "github" | "paper"; url: string; reason: string }[]>(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});
export const paperBenchmarks = pgTable("paper_benchmarks", {
  paperId: uuid("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
  benchmarkId: uuid("benchmark_id").notNull().references(() => benchmarks.id, { onDelete: "cascade" }),
  source: text("source", { enum: ["cwc", "note", "note_auto", "manual"] }).notNull(),
  quotes: jsonb("quotes").$type<string[]>(), // 개념 링크와 동형 — 발췌 좌표
}, (t) => [primaryKey({ columns: [t.paperId, t.benchmarkId] })]);
```
- `entity_sections`·`entity_revisions`의 `entityKind` enum에 `"benchmark"` 추가(text enum — 기존 두 테이블 DDL 불변). `EntityKind` 타입은 schema에서 파생되므로 `entity-description.ts`의 타입이 자동 확장되는지 확인(수동 유니언이면 그쪽도).
- 마이그레이션: `npx drizzle-kit generate` — 새 테이블 2개만 담겨야 함.
- [ ] **Step 3: GREEN + Commit**

### Task 2: CWC 시드 스텝

**Files:** Modify `src/ingest/harvest-cwc.ts` · 배선 **두 곳**(Task 2 리뷰 정정 — "seedCwcMethods 옆"은 수동 curl 전용 cwcSync 분기였다): ① `src/ops/weekly-steps.ts`의 cwc 스텝(`harvestCwcBatch` 다음 — `benchmark_dataset`을 매주 채우는 곳이 여기라 승격도 여기 있어야 스펙 §4-1 "주간 수확에 스텝 추가"가 참이 됨) ② cwcSync 라우트(수동 전체 재시드 경로) · Test `tests/ingest/seed-benchmarks.test.ts`

- [ ] **Step 1: 실패 테스트**

```typescript
it("papers.benchmark_dataset 문자열이 벤치마크 엔티티 + 링크가 된다 — slug 정규화·원 표기 보존", async () => {
  // 시드: 논문 2편, benchmark_dataset "AIME 2024"·"AG News" → seedCwcBenchmarks 후
  // benchmarks: {slug: "aime-2024", name: "AIME 2024", origin: "cwc"} 등 2종, paper_benchmarks 2행(source cwc)
});
it("idempotent — 두 번 돌려도 같고, 같은 벤치마크를 쓰는 두 논문은 엔티티 1종·링크 2행", async () => {});
it("promoted 벤치마크는 불가침 — 같은 slug가 이미 promoted면 origin을 덮지 않는다(seedCwcMethods 동형)", async () => {});
it("benchmark_dataset null·빈 문자열은 건너뛴다", async () => {});
```

- [ ] **Step 2: 구현** — `seedCwcBenchmarks(db): Promise<{benchmarks: number; links: number}>`: `benchmark_dataset`이 있는 논문 순회 → slug 정규화(소문자·비영숫자→대시·연속 대시 접기 — 기존 slug 유틸이 있으면 재사용, 없으면 지역 함수+근거) → `benchmarks` upsert(slug conflict 시 `onConflictDoNothing` — name·origin 불변) → `paper_benchmarks` upsert. 주간 러너의 `seedCwcMethods` 호출 옆에 배선.
- [ ] **Step 3: GREEN + 무력화 1건**(idempotent — upsert를 insert로 바꾸면 재실행 테스트 빨강) **+ Commit**

### Task 3: 공통 기반 — kind 분기 5곳

**Files:** Modify `src/classify/enrich-targets.ts`·`enrich-excerpts.ts`·`entity-history.ts`·`section-edit.ts`·`src/app/api/entity-sections/logic.ts` · Test 각 기존 파일에 benchmark 절

- [ ] **Step 1: 실패 테스트(대표 계약 — 각 파일에 동형으로)**

```typescript
// enrich-targets: 벤치마크도 게이트 술어(링크∧노트)와 기준선·빈 페이지 우선을 그대로 탄다
it("benchmark kind도 후보가 된다 — 노트 있는 링크·기준선 차집합·전 절 잠김 제외 동형", async () => {});
// enrich-excerpts: loadLinkQuotes가 paper_benchmarks.quotes를 읽는다
it("benchmark 링크 quotes가 발췌 좌표가 된다(개념 동형)", async () => {});
// entity-history: provenance·updateCandidates·피드가 benchmark 행을 다룬다
it("benchmark 절의 이력·갱신 후보 계산이 개념과 동형이다", async () => {});
// section-edit: entityExists가 benchmarks를 조회한다
it("benchmark 절 저장·잠금·해제가 동작하고 유령 id는 거부된다", async () => {});
// api logic: kind 화이트리스트에 benchmark
it("kind=benchmark 요청이 통과한다(그 외 kind 거부는 기존 그대로)", async () => {});
```

- [ ] **Step 2: 구현** — 각 분기는 기존 method/task 갈래와 **같은 문법**으로(예: 게이트는 `paperBenchmarks` innerJoin `paperNotes`, `cwcDescription`은 벤치마크에 원천 설명이 없으므로 `null` 고정 — `isEmptyPage` 판정은 절 유무만으로 자연 동작). `EnrichTarget.kind`에 `'benchmark'`가 흐르면 하위(캡·프롬프트·인입)는 Task 5에서.
- [ ] **Step 2b (Task 1 리뷰가 찾은 구멍)**: `section-edit.ts:36` `NOT_FOUND` 라벨이 benchmark에 "해당 분야가 없습니다"를 낸다 — kind별 명사로 정직하게.
- [ ] **Step 3: GREEN + 무력화 1건**(게이트 benchmark 갈래에서 `paperNotes` innerJoin 제거 → 술어 정합 테스트 빨강) **+ Commit**

### Task 4: Pass B 벤치마크 채널 (h1-6)

**Files:** Modify `src/notes/ingest-note.ts`(KIND_OF·자동 링크 루프·어휘 로드) · `src/notes/prompts.ts`(SystemPackage·프롬프트·`PASS_B_VERSION` h1-6) · `src/notes/types.ts`(파서 benchmarkLinks) · `src/notes/approve-suggestion.ts`(`approveNoteBenchmarkLink`) · 인박스 카드 렌더(`src/app/inbox/inbox-client.tsx` — 기존 개념 카드 문법) · Test 각 기존 파일 절 추가

- [ ] **Step 1: 실패 테스트**

```typescript
it("기존 벤치마크 어휘 언급은 자동 링크(quotes 동반·coalesce) — 개념 자동 적용과 동형", async () => {});
it("신규 벤치마크 제안은 note_benchmark_link 카드로 적립(재상정 가드·이미 링크됨 가드 동형)", async () => {});
it("승인이 벤치마크를 생성(origin promoted)·링크(quotes 동승)한다 — dedup 게이트·E-1 교정 동형", async () => {});
it("버전 트립와이어: PASS_B_VERSION은 h1-6", () => {});
```

- [ ] **Step 2: 구현** — `NOTE_INBOX_KINDS`에 `"note_benchmark_link"` 추가 + `KIND_OF.benchmark`. `SystemPackage`에 벤치마크 어휘(active 전량 slug·name)와 `linkedBenchmarkSlugs`. 프롬프트: 출력 JSON에 `benchmarkLinks` 채널(개념과 같은 `{slug, reason, quotes, isNew}` — 재제안 금지 줄에 벤치마크 linked도 합류). 파서 `strArr` 재사용. `ingestPassB`에 벤치마크 루프(자동 링크는 `paperBenchmarks` coalesce upsert — Q-Task 1과 같은 `excluded` 문법). `approveNoteBenchmarkLink`는 `approveNoteConceptLink`와 동형(dedup은 벤치마크 카탈로그 상대 — `resolveNewConcepts`를 일반화하거나 벤치마크판 지역 함수+근거). 버전 h1-5→h1-6(주석: 벤치마크 채널 — 103편 재큐잉이 과거 언급 62편 회수 겸용).
- [ ] **Step 3: GREEN + 무력화 2건**(자동 링크 coalesce 덮어쓰기化 → 안 덮음 테스트 빨강 · 어휘 미주입 → 자동 링크 테스트 빨강) **+ Commit**

### Task 5: Pass D 벤치마크 변형 + links + WebSearch

**Files:** Modify `src/notes/prompts.ts`(buildPassDPrompt 변형) · `src/notes/types.ts`(PassDOutput에 links·hfId — benchmark 전용) · `src/notes/ingest-pass-d.ts`(links·hfId 인입) · `src/notes/run-pass-d.ts`(callLlm에 도구 플래그 전달) · `src/notes/claude-args.ts`(`allowedTools` 파라미터) · `scripts/note-run.ts`(benchmark kind → WebSearch) · Test 각 기존 파일 절

- [x] **Step 1: 실패 테스트**

```typescript
it("benchmark 프롬프트는 측정 질문·웹 링크 지시를 담고 links 출력 스키마를 요구한다", () => {});
it("파서: links는 reason 없는 항목을 버린다(quotes 근거 강제와 동형) · kind·url 형식 검증", () => {});
it("인입: links·hfId는 비어 있을 때만 채운다 — 절 판정(no_change 등)과 독립", async () => {});
it("buildClaudeArgs(model, effort, {allowedTools})가 --allowedTools를 조립한다 — 미지정 시 기존과 바이트 동일", () => {});
it("러너 경로: benchmark target은 WebSearch 허용, method/task는 불허(호출 인자 실측)", async () => {});
```

- [x] **Step 2: 구현** — 프롬프트: kind가 benchmark면 명사·절 질문 교체("무엇을 어떻게 측정하는가"/"어느 논문이 어떤 용도·성적으로") + links 지시(공식/HF/GitHub/논문 — 각 항목 reason 필수, 못 찾으면 빈 배열, **추측 URL 금지**) + hfId. 파서: benchmark 출력만 `links`·`hfId` 허용(개념·분야 출력에 오면 무시 — 관용). 인입: `ingestPassD`가 target.kind benchmark일 때 절 처리 후 같은 트랜잭션에서 `benchmarks` UPDATE(`links`/`hfId` — `coalesce` SQL, 비어 있을 때만). 러너: `callLlm`이 target.kind를 받아 benchmark면 `buildClaudeArgs(..., {allowedTools: ["WebSearch"]})`.
- [x] **Step 3: GREEN + 무력화 2건**(links coalesce 제거 → "비어 있을 때만" 빨강 · reason 필수 제거 → 파서 테스트 빨강) **+ Commit**

> **완료(e2358d5 + 리뷰 반영 c52f59b)** — 계획과 다른 판단 2곳(리뷰 타당 판정): ① 인입은 coalesce 대신 `WHERE isNull`+`returning` — 기존 행 UPDATE라 최종 상태 동일 + "실제로 채웠는가" 관측(`linksFilled`)이 공짜. ② hfId unique 충돌은 트랜잭션 안 사전 SELECT(ne(id)) 후 **그 필드만 포기**+`hfIdConflict` 집계 — 충돌로 죽으면 트랜잭션 전체 롤백→기준선 미전진→매 회차 동일 충돌 재시도 루프. 리뷰 확정 2건(개념·분야 절 라벨 긍정 단언 부재·links/hfId 상호 독립 미핀)은 c52f59b가 닫음(뮤턴트 킬 4건 실측). PASS_D_VERSION은 d1-1 유지 — 개념·분야 프롬프트 바이트 불변이 그 근거고, prompts.test의 라벨 긍정 단언 2줄이 이제 그 동결 계약의 테스트 반쪽이다(라벨을 고치면 버전 상향을 강제 상기).

### Task 6: 페이지

**Files:** Create `src/app/benchmarks/page.tsx`·`src/app/benchmarks/[slug]/page.tsx` · Modify `src/app/entity-sections-view.tsx`(kind benchmark)·`src/app/entity-labels.ts`(피드 라벨)·논문 허브 칩(개념 레인 문법 — 해당 파일 grep) · `src/classify/lens-queries.ts`에 **신규 함수** `benchmarkDetail`(기존 함수 수정 금지 — 동결 존중) · Test `tests/home/` 렌더 테스트(기존 기법)

- [x] **Step 1**: `benchmarkDetail(db, slug)` — 이름·링크 카드 데이터·사용 논문 타임라인·절(loadEntitySections). 상세 페이지는 개념 페이지 동형 + **링크 카드 블록**(kind 라벨: 공식/HF/GitHub/논문 · 클릭 → 새 탭 · reason 툴팁 · links null이면 블록 생략). 목록은 tasks 목록 동형.
- [x] **Step 1b (Task 1 리뷰가 찾은 구멍 3곳)**: ① `src/app/status/entity-feed.tsx:23` href 삼항이 benchmark를 `/tasks/<slug>` **404**로 보냄 — `/benchmarks/<slug>` 갈래 + `:57` 설명문 갱신(스펙 §6의 "피드 자동 포함" 주장이 이 줄에서 거짓이었음). ~~Task 3에서 처리됨~~ ② `entity-sections-view.tsx:164` Markdown 선택 삼항 — benchmark는 `ConceptMarkdown`(KaTeX — 벤치마크 절에 수식·지표가 옴, CWC 내부 링크 재작성 불필요) 명시. ③ `api/palette/route.ts:97·124`가 tasks·concepts만 실음 — 벤치마크 팔레트(⌘K 검색 노출)는 **포함**(사용자가 벤치마크명으로 찾는 것이 자연스러움 — 근거 주석).
- [x] **Step 1c (Task 4 리뷰가 찾은 구멍)**: 허브 "제안" 탭 미편입 — `src/app/papers/[id]/paper-suggestions-data.ts:16`이 kind 2종 하드코드라 벤치마크 카드가 전역 /inbox에만 뜨고 해당 논문 허브 탭엔 안 뜸. kind 배열에 `note_benchmark_link` + 탭에 벤치마크 섹션(개념 섹션 문법).
- [x] **Step 2**: 렌더 테스트(renderToStaticMarkup) — 링크 카드: links 있으면 앵커 4종 라벨, null이면 블록 없음, reason 툴팁.
- [x] **Step 3: curl 실측**(시드 전이라 벤치마크 0종이면 PGlite 렌더 테스트로 갈음 + 404 동작 확인) **+ Commit**

> **완료(50b79f8 + 리뷰 반영 9e09776)** — Files의 `entity-labels.ts`는 무변경(두 맵이 sectionKey·action 키라 kind 무관 — 플랜 작성 시점 잔재, 피드 몫은 Task 3에서 착지). 계획 밖 필요물 3건 추가(benchmarkList·terms `benchmarks`·nav-back 허용 목록 — 없으면 `?from` 조용히 탈락). 목록은 active만·0편 포함, 상세는 merged slug도 해석(옛 링크 404 방지), LensTabs 미부착(4렌즈 동결 어휘 밖 — 진입은 피드·⌘K·허브 칩 + 리뷰 반영으로 ⌘K 정적 pages에 /benchmarks 추가). 리뷰 확정 2건(라벨 단언 동어반복·제안 탭 렌더 미핀)은 9e09776이 닫음 — 뮤턴트 킬 4건 실측. 링크 카드는 SSOT 밖 kind를 필터-후-렌더로 버림(전부 미지면 null) — **미지 kind 존재 여부는 화면이 아니라 DB 직query로 봐야 함**(§9 기록 시).

### Task 7: 운영 (코디네이터)

- [x] **선행**: 브랜치 시작 시 꺼둔 러너(`note_run_policy.enabled=false` — Self-Review ⚠ 참조)를 여기서만 되살린다
- [x] ~~마이그레이션 0043 적용~~ — **Task 3 직후로 앞당겨 실행됨**(Task 3 리뷰 발견: 게이트가 무조건 새 테이블을 조회하는데 `/status`가 정책 게이트 없이 매 로드 게이트를 부름 → 미적용 상태에서 운영 콘솔 통째 500. 러너-끄기 방어가 페이지 읽기 판을 못 덮었다 — 테이블 추가는 양방향 안전이라 선적용이 정답)
- [x] `seedCwcBenchmarks` 수동 1회 실행 → 시드 실측(32편 → 예상 {31종, 32링크} — Task 2 리뷰 드라이런 대조) → **러너 재활성**
- [x] 보류 5건 이관(카드 거절 + 벤치마크 직접 생성 — MMLU·HumanEval·BIG-bench·C4·SWE-bench)

> **시드·이관 실측(2026-08-14)**: seedCwcBenchmarks 1회 = 정확히 **{31종, 32링크}**(드라이런 일치·hfId·links 전부 null). 보류 이관에서 플랜 전제 하나가 거짓 — **MMLU 카드는 보류가 아니라 승인돼 개념(methods `mmlu`)으로 존재**했다(d1-1 절 2·이력 4·논문 링크 4). 파편화 방지를 위해 개념→벤치마크 완전 이관: promoted 벤치마크 생성 → 링크 4건 source(note·note_auto)·quotes 보존 이동 → 개념 절·이력·행 삭제(개념 질문의 산물이라 벤치마크 Pass D가 측정 질문·links로 재생성하는 편이 옳고, 이력을 남기면 /concepts/mmlu 404 포인터가 피드에 잔존). **삭제분 백업: `storage/backups/2026-08-14-benchmark-migration-backup.json`**. 나머지 4건은 카드 거절 + source note·quotes 원문 이관(swe-bench·big-bench·c4 신규 promoted, humaneval은 시드 행에 링크만). 결과: **벤치마크 35종(cwc 31·promoted 4)·링크 40행(cwc 32·note 5·note_auto 3)**. 러너 재활성은 **enrich_limit_per_run=0**으로 — 예약 틱은 B 재큐잉만 소진하고 Pass D는 1종 실보강 검수 후 50 복원(검수-먼저).
- [x] B 재큐잉(103편) 소진 관망 → 벤치마크 자동 링크·카드 수 실측 · 개념 링크 무손 확인
- [x] 1종 실보강(claude -p 1회 — WebSearch 포함): 절 품질·links 클릭 검증·호출 시간 실측 → 이상 없으면 전량(예산 그대로)
- [x] 수렴(게이트 잔여 0) · §9 기록(종수·links 채움률·hfId 매칭률) · master 병합

> **§9 기록(2026-08-16 마감 실측)** — **재큐잉**: 103편 전량 h1-6, 벤치마크 자동 링크 +49(note_auto 3→52·전부 quotes 동반), 신규 카드 217장(전부 isNew — V 큐 스펙 2026-08-15-verification-line-design.md가 소급 처리 예정), 실패 0. **1종 실보강(mmlu)**: 79초·links 3건 전부 HTTP 200·hfId `cais/mmlu` 정경·절 품질 양호(KaTeX 렌더 확인) — headless WebSearch 첫 실측 성공. **전량**: D 총 99종 처리(벤치마크 35 전부 + B 재큐잉이 촉발한 개념·분야 재검토 64) — 생성 46·no_change 113·**unparsed 0·실패 0**. 벤치마크 절은 19종 생성·16종 정직 no_change(재료 부족한 마이너 종에서 무리하게 안 씀 — 원문 그대로의 의도). **links 채움률 35/35(100%)** — kind 분포 paper 30·hf 23·github 19·official 17. **hfId 매칭률 22/35(63%)**. 호출 시간: 벤치마크 종당 ~53초(50종 틱 실측). hfId 충돌("포기" 로그)은 예약 틱 stdout이 보존되지 않아 사후 grep 불가 — 수동 1종에서 0·unique 위반 0으로 정직 기록(차기 사이클에 hfIdConflict를 job_runs 요약으로 승격 검토). 수렴: 2026-08-16 21:03 실측 — 세 큐 대상 0(runNow 소비 후 기록 없이 종료).

> **Task 5 리뷰가 Task 7에 넘긴 관찰**: ① headless `claude -p`가 `--allowedTools WebSearch`를 권한 프롬프트 없이 실제 허용하는지는 1종 실보강이 첫 확인 지점(인자 조립은 테스트로 검증됐지만 CLI 동작은 미실측). ② §9 기록 시 러너 로그에서 "hfId 충돌로 포기"를 grep — 관측되면 같은 HF id를 주장하는 두 벤치마크 행 = dedup 누락 신호. ③ hfId에 형식 검증 없음(플랜이 links에만 요구 — 리뷰에서 결함 아님 판정, 방어선은 1종 실보강의 사람 검수). 검수 전 착지한 오류 hfId는 수동 SQL로만 복구되며, 미래에 dedup 게이트가 hfId를 소비하기 시작하면 그때 하드닝할 것. ④ 렌더 계약: `benchmarks.links`는 DB에 `null | 비어 있지 않은 배열`만 존재한다(인입이 `[]`를 저장하지 않음 — Task 6 링크 카드는 그 둘만 상대하면 됨).

## Self-Review 메모

- **스펙 커버리지**: §3→Task 1 / §4-1→Task 2 / §4-2→Task 4 / §4-3·§9→Task 7 / §5→Task 3·5 / §6→Task 6 / §8 위험은 각 태스크 무력화·Task 7 실측이 커버. §10 범위 밖 항목은 어느 태스크에도 없음(확인).
- **타입 일관성**: `benchmarks.links`의 kind 유니언(`official|hf|github|paper`)이 Task 5 파서·Task 6 렌더와 같은 원천(schema `$type`)에서 파생되게 — 구현자는 리터럴 재선언 대신 `typeof benchmarks.$inferSelect` 계열로.
- **⚠ 순서 — 러너는 체크아웃된 브랜치를 돈다**(작업 트리 실행): 브랜치 개발 중 Task 4가 커밋되면 다음 정시 틱이 h1-6을 보고 재큐잉을 시작하는데, 그 시점에 마이그레이션 0043이 미적용이면 `paper_benchmarks` 쓰기에서 죽고, Task 3만 있고 5가 없으면 D가 benchmark 후보를 미완성 프롬프트로 처리한다. **처방: 브랜치 시작 시 코디네이터가 `note_run_policy.enabled=false`**(러너 즉시 종료 — 신규 논문 유입도 없는 기간이라 무해) → Task 7에서 마이그레이션·시드 후 재활성. 이 순서를 Task 1 운영 노트와 Task 7 첫 항목으로 못박는다.
- **위험 재확인**: 벤치마크는 cwcDescription이 없으므로 시드 직후 전부 "빈 페이지" — 빈 페이지 우선 순위가 이들을 앞세우는 것이 의도된 동작(신생 개념과 동형).
