# 저자 엔티티 사이클 구현 플랜

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) 구문.

**Goal:** 서재 논문 3편+ 저자(110명)에게 정체성 검증·웹 기반 프로필·서재 궤적·서재 밖 논문 표를 갖춘 페이지를 주고, 그 전 과정을 검증 라인(V)의 둘째 검증기 한 자리로 자동화한다 — 4번째 kind `author`·둘째 검증기·API 4종·페이지 2개.

**Architecture:** 스펙 `docs/superpowers/specs/2026-09-06-author-entity-design.md`(§0 사용자 결정 10건·§15 정정 기록)가 진실 원천. 접근 A: LLM 접촉은 V 저자 검증기(mode initial/refresh) 한 자리, 수렴은 authors 행 마커 2개(`identity_checked_at`·`profile_refresh_requested_at`)+`verify_attempts<3`, 정체성 교정은 `s2_author_id` 재지정 + `s2_id_aliases` 승계(resolveAuthor 2차 조회 — 주간 재수확 생존), 되돌리기는 `author_identity_revisions` 행 단위 원장, 버튼은 플래그+runNowRequested, 결정론(지표·서재 밖 논문)은 주간 authors 스텝. 도메인 규약은 ARCHITECTURE §1·§2 — **K+E 공동 사이클(확장 체크리스트 첫 실전 적용) + C 위탁 태스크 1(T2) + O 접촉 2(T8)**.

**Tech Stack:** Next.js 16 App Router · TypeScript strict ESM · Drizzle · PGlite(createTestDb) · Vitest · `claude -p`(V 큐, WebSearch) · S2 API(s2Gate 1.1s 싱글턴).

> **사이클 완료(2026-09-17)** — T1~T8 전부 이행(SDD: 구현 opus·리뷰 opus/fable), 커밋 33개, 테스트 1689→1886, tsc 0, 0045 적용,
> 초기 소진 110/110(프로필 97·교정 0·모호 13 — 모호는 초다저자 S2 파편 프로필). 실측 정본은 ARCHITECTURE §5 "A — 저자 엔티티 사이클" 배너와
> 스펙 §15 정정(14건). **플랜 정정(실행 중 드러난 문언 오류)**: ① T2 Step 7 RED 기대 5→3(계약 3·정확 일치 우선은 회귀 가드) ② T4 뮤턴트 기대
> M1 7→6·M2 2→1(브리프 과대평가) ③ T5 브리프의 `parseAuthorVerdict(raw, mode)`는 ctx `{mode, currentS2AuthorId}`로, initial links는 verify
> 행 after로 ④ T5 버킷 2 술어에 `identity_checked_at IS NOT NULL` 추가·corrected 회차 소속 무쓰기(리뷰 판정 → 스펙 §15) ⑤ T7 Step 14의
> entity-feed author it은 T1이 선취 ⑥ T8 Step 8 migrate 시점 = T1 직후(D8) ⑦ 최종 리뷰: ambiguous 저자 갱신 경로 차단은 러너 술어·가드·
> 판정·재검증까지 일관(`NOT_AMBIGUOUS` 단일 거처) · 되돌리기는 최신 미되돌림 행만.

---

## 0. 플랜 생산 방식·코디네이터 결정(구현자는 이 절을 먼저 읽는다)

이 플랜의 태스크 절 8개는 **코드를 직접 읽은 초안자 8명**이 스펙 절을 단계로 옮긴 것이고, 심볼 일관성·스펙 커버리지 검사 2인이 잡은 22건(블로커 3·메이저 8·마이너 11)을 코디네이터가 아래 결정으로 닫아 초안에 반영했다. 초안 간 어긋남이 있었던 자리는 태스크 본문에 "코디네이터 결정"으로 표시돼 있다.

| # | 결정 | 근거·영향 |
|---|---|---|
| D1 | `authorSlug()`·`resolveAuthor` insert 2곳 slug 부여·기존 테스트 시드 19곳 slug 부여는 **T1**이 한다. T2는 byS2/name 조회의 별칭 확장만(전문 교체 금지). | `authors.slug NOT NULL`을 schema에 넣는 순간 tsc가 insert 2곳·테스트 시드를 잡아 T1 완료 조건(tsc 0)이 T1 안에서 닫혀야 한다. |
| D2 | 프로필 갱신 **요청 취소 = 같은 경로의 DELETE**(`DELETE /api/authors/[id]/refresh` → `cancelProfileRefresh`). | T6 route에 DELETE 핸들러, T7 author-client는 DELETE 호출 — 두 초안이 갈렸던 자리(405 위험). |
| D3 | 사전 확인 (ii) 술어 `s2IdTakenByOther(db, s2AuthorId, exceptAuthorId)`의 정본은 **T5 `src/verify/author/identity-guards.ts`**. T6 `author-identity.ts`는 재수출만. | K 안 같은 술어 2벌 금지. T5가 T6보다 먼저라 import 방향이 자연스럽다. |
| D4 | **웹 setS2 API는 S2를 호출하지 않는다**(스펙 §7이 §5.3 (i)에 우선 — deps `s2AuthorExists: async () => true`, (ii)만 적용). | §3 R-d s2Gate 프로세스 싱글턴 — C안 기각 근거와 같다. 오입력 id는 다음 주간 수확이 404로 드러낸다(지표 null → "재수확 대기"). |
| D5 | T4 `SectionProposals = Partial<Record<SectionKey, PassDSectionOutput>>` — **키 부재 = 그 절 무접촉**(행·집계 없음). ingestPassD는 두 키를 항상 넘기므로 바이트 불변. T5 ambiguous 갈래는 `{ usage }`만 넘긴다. | definition에 `null`을 넘기면 no_change 행이 남아 "정체성 미확정 — 프로필 생략"과 이력이 어긋난다. |
| D6 | T3 러너의 `s2AuthorExists` 기본값(`s2AuthorDetails`)은 429/5xx에서 **던진다**(s2Get 계약). T5 apply는 잡지 않고 종 단위 실패(failedV + noteAttempt "failed")로 재시도에 맡긴다. 테스트는 던지는 스텁을 `RunVerifyDeps.s2AuthorExists`로 명시 주입(실 네트워크 금지). | 일시 장애를 ambiguous로 영구 착지시키지 않는다. |
| D7 | `VERIFIER_FACTORIES` 등록으로 `tests/verify/run-verify.test.ts:228-234`의 길이 1 단언이 빨강 — T5가 **의식적 갱신**(2 + 이름 순서). 벤치마크 무변 게이트는 `benchmark-*.test.ts` 5파일에 한정. | |
| D8 | 0045 마이그레이션 적용 = **T1 커밋 직후, dev 정지 상태에서 코디네이터가**(D1로 T2 대기 불필요). | 0043 함정(전열 select가 없는 컬럼 읽어 500). |
| D9 | `formatSnapshotDiff` 어휘 정본 = T2(`신규 N편`·`인용 ±N`·`h ±N`·`논문 수 ±N`·`상위 10 진입 N편`, `·` 연결, 변화 0이면 `""`). T5 refresh 접두·T7 페이지 한 줄이 그대로 소비. | |
| D10 | `targetNote` = `"<mode> · 서재 N편 · 스냅샷 있음|없음"`(훅이 db 없이 동기라 겹침 k/N을 싣지 않는다 — 겹침은 프롬프트·원장 evidence). 스펙 §4.8 예시 정정. | |
| D11 | initial 회차의 links·소속은 **원장 `verify` 행의 after**에 실린다(회차당 원장 1행). `profile_set` 행은 refresh만. 스펙 §4.5 문언 정정. | |
| D12 | 성(姓) 일치 대조 집합 = **현 name·aliases**(paper_authors에 표기 컬럼 없음·S2 name 미저장). 스펙 §5.1 문언 정정. | |
| D13 | 서재 궤적 순번 라벨 = `1저자/말미/공저`(paper_authors에 교신 표지 없음 — 없는 사실을 라벨로 만들지 않는다). 스펙 §9 ⑥ 정정. | |
| D14 | `/api/harvest {authors:true}` 응답 키 `topAuthorsUpdated` → `authorsUpdated`(소비처 0 실측). T8 운영 절차가 새 키를 쓴다. | |
| D15 | `computeOverlap`(K, `src/verify/author/local-evidence.ts`)을 E lens-queries가 수입 — T8이 ARCHITECTURE §1 K 수출 목록에 등재. | 화면 k/N과 검증기 evidence의 단일 원천. |
| D16 | `updateCandidates` 배너 kind별 처방 문구는 **이번 범위 밖**(실물 UpdateBanner에 처방 문구 자체가 없다) — 스펙 §6 문장 정정("무변"). | |
| D17 | `SectionWriteTally`는 **6칸**(created·updated·noChange·identical·skippedLocked·**unparsed**) — 잠김 판정이 함수 안(tx 재독)에만 있어 호출자가 역산 불가. | |
| D18 | `parseAuthorVerdict(raw, ctx: ParseAuthorVerdictCtx = { mode, currentS2AuthorId })` — mismatch 후보 === 현 id 모순 검사에 현 id가 필요. | |
| D19 | 러너 noteAttempt 훅 예외는 삼키되 로그 1줄(`재시도 기록 실패 <ref>: …`)을 남긴다(조용한 유실 금지 — 집계 무영향). | |
| D20 | 무력화 복원 확인은 이 작업 트리(타 세션 미커밋 변경 존재)에서 `git diff --exit-code -- src/ tests/`가 항상 비0이므로 **경로 지정** 형태로 한다. | |

**구현자 공통 제약(모든 태스크 머리에 재게시됨)**: `claude -p` 실행 금지(실측은 코디네이터 T8) · 실DB(Docker) 쓰기 금지(테스트는 PGlite) · 마이그레이션 생성은 T1 가능·**적용은 코디네이터만** · dev 서버 재시작 금지 · 실 네트워크 금지(스텁) · 미추적 `.claude/`·`storage/`·`output/` 커밋 금지 · **작업 트리의 다른 세션 변경 파일**(`src/review/`·`src/app/inbox/*`·`src/app/inbox/inbox-filter.ts`·`src/app/api/palette/route.ts`·`src/app/graph/graph3-client.tsx`·`src/app/home/revisit-quote.tsx`·`src/app/nav-back.ts`·`src/app/papers/[id]/reader-shell.tsx`·`src/app/terms.ts`·`package.json`·`docs/ARCHITECTURE.md`의 기존 diff·`src/graph/mode-copy.ts`·`src/insights/`·`tests/graph/mode-copy.test.ts`·`tests/inbox/`·`tests/insights/`·`tests/review/`)에 손대지 말 것 — `git add`는 **경로 지정만** · 브랜치 `author-entity`(코디네이터가 만든다 — master면 중단·보고) · 리뷰어는 파일 수정·git 상태 변경 금지.

**태스크 순서·의존**: T1(커널) → T2(C 위탁) → T3(V 계약) → T4(절 인입 공용 추출) → T5(저자 검증기 — T2·T3·T4 심볼 소비) → T6(API — T5 identity-guards·T1 schema) → T7(화면 — T1~T6) → T8(O·docs·운영 — 코디네이터 전담). 각 태스크 = 본체 + 스펙 리뷰 + 품질 리뷰 라운드(S·E 사이클 관례). 개발 중 러너 비활성(`note_run_policy.enabled=false` — 러너는 체크아웃 브랜치를 돎).

## 1. 공용 이름표 계약(정본 — 초안 반영 후 갱신본)

태스크 간 경계를 넘는 export는 아래 이름·위치·시그니처를 그대로 쓴다. 초안이 확정한 세부(시그니처·타입)는 각 태스크 절의 코드가 정본이고, 여기는 색인이다.

- **T1 `src/db/schema.ts`**: authors 컬럼 `slug`(NOT NULL UNIQUE)·`identityVerdict`(enum confirmed|corrected|ambiguous|reverted)·`identityCheckedAt`·`verifyAttempts`(int NOT NULL DEFAULT 0)·`profileRefreshRequestedAt`·`s2IdAliases`(jsonb string[] NOT NULL DEFAULT [])·`links`(jsonb AuthorLink[] null)·`currentAffiliation`·`profileSnapshot`(jsonb AuthorProfileSnapshot null)·`profileSnapshotAtRefresh`·`s2Affiliations`(jsonb string[] NOT NULL DEFAULT [])·`s2Homepage` · 상수·타입 `AUTHOR_LINK_KINDS`·`AuthorLinkKind`·`AuthorLink`·`AUTHOR_ENTITY_MIN_PAPERS = 3`·`AuthorPaperSnap`·`AuthorProfileSnapshot`(`hIndex/paperCount/citationCount: number|null`)·`IdentitySnapshot` · 테이블 `authorIdentityRevisions`(action verify|correct|profile_set|revert · verdict · before/after · reason · evidence · actor llm|user · revertedById 자기참조 · index(author_id, created_at)) · entity_sections/entity_revisions entityKind enum `"author"`.
- **T1 `src/classify/entity-kind-tables.ts`**: `ENTITY_KIND_TABLES.author`(link.quotes `null` — shape `AnyPgColumn | null`)·`ENTITY_NOT_FOUND.author`·`PASS_D_ALLOWED_TOOLS.author = undefined`·`ENRICH_SCHEDULE`·`PeriodicKind`·`isPeriodicKind`. **T1 기타**: `ENTITY_PAGE_HREF.author`·`ENTITY_MARKDOWN.author`(entity-kind-ui) · `PASS_D_NOUN`·`PASS_D_SECTION_LABELS`·`AUTHOR_SECTION_LABEL` export(prompts) · `SECTION_LABEL_BY_KIND`(entity-labels — `SECTION_LABEL` 제거) · `EnrichTarget.kind: PeriodicKind` · `src/ingest/authors.ts`의 `authorSlug(name, id)`·insert 2곳 slug 부여(D1) · `drizzle/0045_author_entity.sql`(+백필).
- **T2 `src/ingest/semantic-scholar.ts`**: `AuthorDetails` += `affiliations: string[]`·`homepage: string|null` · `s2AuthorPapers(authorId): Promise<{items: AuthorPaperSnap[]; truncated: boolean}>` · `toAuthorPaperSnap(raw): AuthorPaperSnap|null`. **`src/ingest/author-snapshot.ts`**(신설·순수): `pickAuthorSnapshot(items, truncated, details, now)`·`AuthorSnapshotDiff`·`diffAuthorSnapshots(base, latest)`·`formatSnapshotDiff(d)`(D9). **`src/ingest/harvest.ts`**: `AuthorHarvestDeps`·`harvestAuthorProfiles(db, deps, paceMs): Promise<number>`(harvestTopAuthors 대체). **`src/ingest/authors.ts`**: resolveAuthor byS2 = `s2AuthorId = X OR s2IdAliases @> [X]`(정확 일치 우선)·name 경로 = `name = ? OR aliases @> [?]`. **`src/ops/weekly-steps.ts`**: `authorHarvestDeps`. `/api/harvest {authors:true}` 응답 `authorsUpdated`(D14).
- **T3 `src/verify/verifier.ts`**: `VerifyOutcomeKind` += `"profiled"|"corrected"|"ambiguous"` · `Verifier.noteAttempt?(db, target, cause: "unparsed"|"failed"): Promise<void>` · `Verifier.targetNote?(target): string` · `VerifierDeps.s2AuthorExists?: (id) => Promise<boolean>`. **`run-verify.ts`**: `PassVTally` += `vProfiled·vCorrected·vAmbiguous` · `RunVerifyDeps.s2AuthorExists?` · 로그 2줄(예산 소진·선별 줄 name) · targetNote 분기 · noteAttempt 두 경로 호출(D19). **`src/verify/http-check.ts`**(신설): `defaultHttpCheck`·`HTTP_CHECK_TIMEOUT_MS`(benchmark/factory는 재수출). **`src/ops/job-runs.ts`**: `NoteRunSummary` += 3키 · pick 3줄. **`src/notes/types.ts`**: `parseLinks(v, kinds)`·`parseBenchmarkLinks`는 래퍼(바이트 동일).
- **T4 `src/classify/section-write.ts`**(신설): `SectionProposals = Partial<Record<SectionKey, PassDSectionOutput>>`(D5) · `SectionWriteTally`(6칸, D17) · `applySectionProposals(tx, {kind, id}, proposals, {reviewedPaperIds, version, sourcePaperId})`. ingestPassD가 이 함수를 부른다(바이트 불변).
- **T5 `src/verify/author/`**: `select.ts` — `AuthorTarget`·`selectAuthorTargets(db, limit)`·`countAuthorVerifyTargets(db)`(3버킷 합) · `local-evidence.ts` — `computeOverlap(libraryKeys, snapshot): OverlapResult{k, n, undecidable}` · `prompt.ts` — `buildAuthorPrompt(db, target)`·`AUTHOR_PROFILE_VERSION = "ap1"` · `parse.ts` — `AuthorIdentityVerdict`·`AuthorVerdict`·`AuthorSectionProposals = SectionProposals`·`ParseAuthorVerdictCtx`·`parseAuthorVerdict(raw, ctx)`(D18)·`containsPii` · `identity-guards.ts` — `s2IdTakenByOther(db, s2AuthorId, exceptAuthorId)`(D3) · `apply.ts` — `AuthorApplyResult`·`applyAuthorVerdict(db, target, verdict, deps)`·`surnameMatches(canonicalName, knownNames)`·`noteAuthorAttempt(db, target)` · `factory.ts` — `createAuthorVerifier(deps)` · `verifier.ts VERIFIER_FACTORIES = [createBenchmarkVerifier, createAuthorVerifier]`.
- **T6 `src/app/api/authors/[id]/`**: `author-identity.ts`(공용 재료 — `isUuid`·`loadAuthorIdentity`·`identitySnapshotOf`·`s2IdTakenByOther` 재수출·`VERIFY_BUDGET_ZERO_WARNING`) · `refresh/{logic,route}.ts` — `requestProfileRefresh(db, authorId)`·`cancelProfileRefresh(db, authorId)` · route **POST=요청·DELETE=취소**(D2) · `identity/` — `setAuthorS2Id(db, authorId, s2AuthorId, deps)`(route deps `async () => true` — D4) · `identity-revert/` — `revertIdentityRevision(db, authorId, revisionId)` · `reverify/` — `requestReverify(db, authorId)`. **`src/classify/entity-history.ts`**: `latestLlmReview(db, kind, id)`.
- **T7**: `lens-queries.ts` 말미 `AuthorListItem`·`AuthorDetail`·`authorList(db)`·`authorDetail(db, slug)` · `src/app/entity-link-cards.tsx` `EntityLinkCards`(benchmarks/link-cards는 래퍼) · `src/app/authors/author-link-cards.tsx`·`author-labels.ts`(`IDENTITY_ACTION_LABEL.revert = "되돌림"`)·`author-client.ts`(`requestAuthorRefresh`·`cancelAuthorRefresh`=DELETE)·`author-refresh-button.tsx`·`[slug]/page.tsx` · `graph/top-authors.ts TopAuthorRow += slug·identityVerdict` · 허브 저자 줄 링크(레인 비적용).
- **T8**: `ops/status-data.ts StatusQueue.authorVerifyPending` · status 카드 · ARCHITECTURE §1/§2/§4 개정 · 운영 순서.

---

### T1: 커널·K+E 공동 — schema·0045 마이그레이션·kind 디스패치·ENRICH_SCHEDULE·SECTION_LABEL_BY_KIND (스펙 §3 전체·§6·§9 ④·§10 표·§11 (1)(2) — 커널·K+E)

> **구현자 제약(재게시):** `claude -p` 금지 · 실DB 쓰기 금지(Docker·psql·`npm run db:migrate` 전부 금지 — 마이그레이션은 **생성만**, 적용은 코디네이터) · dev 서버 재시작 금지 · 실 네트워크 금지 · 미추적 `.claude/`·`storage/`·`output/` 커밋 금지 · **작업 트리의 타 세션 변경 파일에 손대지 말 것**(`src/review/`·`src/app/inbox/*`·`src/app/inbox/inbox-filter.ts`·`src/app/api/palette/route.ts`·`src/app/graph/graph3-client.tsx`·`src/app/home/revisit-quote.tsx`·`src/app/nav-back.ts`·`src/app/papers/[id]/page.tsx`·`src/app/papers/[id]/reader-shell.tsx`·`src/app/terms.ts`·`package.json`·`docs/ARCHITECTURE.md`의 기존 diff) · `git add`는 **아래 명시 경로만** · `docs/ARCHITECTURE.md`는 T8 소유(이 태스크는 문서를 고치지 않는다 — 컴파일 실험 기록은 커밋 메시지 본문 + 최종 보고에 남긴다).
>
> **완료 조건:** `npx tsc --noEmit` 0 오류 · `npx vitest run` 전량 초록(Step 0 기준선과 비교) · 뮤턴트 킬 2건 실측 · 컴파일 실험 9자리 실측 기록 · 커밋 2개 · 커밋 B 본문에 자리표시자 잔여 0(`git log -1 --format=%B | grep -c '<Step'` → `0`).
>
> **T2 계약 선취 1건(코디네이터 확인 필요):** 공용 이름표 계약은 `authorSlug()`·"insert 2곳 slug 부여"를 T2(`ingest/authors.ts`)에 두지만, `authors.slug NOT NULL`을 schema에 넣는 순간 `resolveAuthor`의 insert 2곳(`src/ingest/authors.ts:26·38`)이 tsc 빨강이 되어 T1의 완료 조건(tsc 0)이 T1 안에서 닫히지 않는다. 그래서 **`authorSlug`와 insert 2곳 slug 부여는 T1이 한다**(이름·위치·시그니처는 계약 그대로 `src/ingest/authors.ts: authorSlug(name: string, id: string): string`). T2는 byS2 조회(`s2_author_id = X OR s2_id_aliases @> [X]`)·name 경로(`name = ? OR aliases @> [?]`) 확장만 맡는다.

**Files:**
- Create: `drizzle/0045_author_entity.sql`(+ `drizzle/meta/0045_snapshot.json`·`drizzle/meta/_journal.json` 갱신 — drizzle-kit 산출) · `tests/classify/entity-kind-tables.test.ts` · `tests/home/entity-labels.test.ts`
- Modify: `src/db/schema.ts`(:2 import · :127-138 authors · :149 뒤 신설 테이블 · :671·:711 enum · :736-744 passDVersion 주석) · `src/classify/entity-kind-tables.ts`(:17-22 import · :47-61 shape · :69-103 표 · :110-127 두 Record · 말미 ENRICH_SCHEDULE) · `src/classify/enrich-excerpts.ts`(:335-348 loadLinkQuotes) · `src/classify/enrich-targets.ts`(:33 import · :35-36 EnrichTarget.kind · :311 candidatesOfKind · :372-382) · `src/app/entity-kind-ui.ts`(:28-44) · `src/notes/prompts.ts`(:210-240) · `src/app/entity-labels.ts`(:10-15) · `src/app/entity-sections-view.tsx`(:23·:126-143·:192·:226) · `src/app/status/entity-feed.tsx`(:14·:43) · `src/app/benchmarks/link-cards.tsx`(:16 주석 1줄) · `src/ingest/authors.ts`(전문)
- Test(수정): `tests/ingest/authors.test.ts` · `tests/citations/build.test.ts`(:77·136·161·252) · `tests/corpus/delete-paper.test.ts`(:53) · `tests/ingest/harvest.test.ts`(:78) · `tests/graph/query2.test.ts`(:150-151) · `tests/graph/top-authors.test.ts`(:34·35·59·60·83·84·117·129) · `tests/classify/enrich-targets.test.ts` · `tests/classify/enrich-excerpts.test.ts` · `tests/ops/status-data.test.ts` · `tests/home/entity-sections-view-render.test.tsx` · `tests/home/entity-feed-render.test.tsx` · `tests/notes/prompts.test.ts`

---

- [ ] **Step 0: 기준선 실측(브랜치·tsc·스위트)**

```bash
git branch --show-current          # 기대: author-entity (코디네이터가 만든 브랜치. master면 중단·보고)
git status --short                 # 타 세션 변경 파일 목록을 눈으로 확인 — 아래 어느 단계에서도 건드리지 않는다
npx tsc --noEmit                   # 기대: 오류 0 (0이 아니면 오류 파일 목록을 기록 — 전부 타 세션 파일이어야 한다)
npx vitest run 2>&1 | tail -8      # 기대: "Tests  1689 passed" 근방 — 실제 숫자 N0을 기록(타 세션 미추적 tests/review 등 포함 실측)
```

- [ ] **Step 1: schema.ts — authors 프로필·정체성 층 + 상수·타입 (스펙 §3.1·§3.3)**

`src/db/schema.ts:2`의 import를 다음으로 교체(`type AnyPgColumn` 추가 — 자기참조 FK에 필요):

```ts
import { pgTable, text, timestamp, integer, uuid, jsonb, primaryKey, check, boolean, doublePrecision, unique, index, type AnyPgColumn } from "drizzle-orm/pg-core";
```

`src/db/schema.ts:127-138`(`export const authors = pgTable("authors", { … });` 블록 전체)을 다음으로 교체(앞의 상수·타입 블록까지 포함):

```ts
// ── 저자 엔티티(2026-09-06 설계 §3) — 네 번째 kind 'author' ───────────────────────────────
// 절·이력은 entity_sections/entity_revisions 다형 저장소의 entityKind='author'를 재사용하고, 이 테이블은
// 정체성·지표·프로필 층만 담는다. 컬럼은 **소유 층**으로 나뉜다(ARCHITECTURE §1 소유권 표): C 결정론 층
// (시드·주간 수확) / K 정체성·프로필 층(V 저자 검증기·사용자 API). K가 C 컬럼을 건드리는 유일한 경로는
// 교정·되돌리기의 **null 초기화**(§5.1·§5.3)다 — 값을 쓰지 않는다.

/** links 카드의 kind 어휘 — BENCHMARK_LINK_KINDS 선례(값·타입 한 줄, jsonb 안 필드라 값을 늘려도 DDL
 *  불변). S2 프로필 링크는 여기 없다: s2AuthorId에서 렌더 시 결정론 조립하므로 저장하지 않는다(§3.1). */
export const AUTHOR_LINK_KINDS = ["homepage", "scholar", "github", "affiliation"] as const;
export type AuthorLinkKind = (typeof AUTHOR_LINK_KINDS)[number];
export type AuthorLink = { kind: AuthorLinkKind; url: string; reason: string };

/** 저자 엔티티 편입 문턱 — 서재 논문(paper_authors) 편수. 별도 플래그가 아니라 V 저자 select가 매번 센다
 *  (3편 도달 자동 편입 — §4.2). 값을 바꾸면 검증 대기 큐가 즉시 넓어지거나 좁아진다. */
export const AUTHOR_ENTITY_MIN_PAPERS = 3;

/** 서재 밖 논문 한 편(S2 /author/{id}/papers의 순수 매핑 toAuthorPaperSnap — C 소유). s2Id·arxivId가
 *  "서재 보유" 렌더의 조인 키다(저장하지 않고 페이지가 papers와 inArray 1쿼리로 맞춘다 — §9 ⑦). */
export type AuthorPaperSnap = {
  s2Id: string; arxivId: string | null; title: string; year: number | null;
  venue: string | null; citationCount: number | null;
};

/** profile_snapshot의 형상 — 주간 수확이 **전량 교체**하는 파생 캐시(repo_stats 2점 창 선례 — 위).
 *  truncated = 응답 길이 == limit(1000): 목록이 잘렸을 수 있다는 표시(겹침 판정 "판정 불가"의 근거, §4.3).
 *  topCited ≤ 10 · recent ≤ 30, 겹치는 논문은 양쪽에 그대로(결정 4). fetchedAt은 ISO 문자열(jsonb 안). */
export type AuthorProfileSnapshot = {
  fetchedAt: string; hIndex: number | null; paperCount: number | null; citationCount: number | null;
  truncated: boolean; topCited: AuthorPaperSnap[]; recent: AuthorPaperSnap[];
};

/** 정체성 원장(author_identity_revisions)의 before/after 튜플 — 되돌리기가 복원하는 키 집합이 **정확히
 *  이 여섯 필드**다(§5.3: 대칭이라 옛 id는 aliases에서 빠지고 현 id는 aliases에 들어가지 않는다). */
export type IdentitySnapshot = {
  s2AuthorId: string | null; s2IdAliases: string[]; name: string; aliases: string[];
  currentAffiliation: string | null; links: AuthorLink[] | null;
};

export const authors = pgTable("authors", {
  id: uuid("id").primaryKey().defaultRandom(),
  // §2.2 정체성 = s2AuthorId(unique, null 허용 — S2 미매칭 저자는 name 기반 잔존).
  // name unique는 해제: 동명이인은 s2AuthorId로 갈라진다. 표기 변형은 aliases에 흡수.
  name: text("name").notNull(),
  s2AuthorId: text("s2_author_id").unique(),
  aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
  hIndex: integer("h_index"),
  paperCount: integer("paper_count"),
  citationCount: integer("citation_count"),
  authorFetchedAt: timestamp("author_fetched_at"),

  // ── C 소유 결정론 층(저자 사이클 §3.1 — 시드·주간 수확이 쓴다) ──
  // 페이지 경로 키(/authors/[slug] — ENTITY_PAGE_HREF.author). 0045가 전 행(4,050)을 백필했다(kebab(name)·
  // 충돌 -N·빈 base author-<id8>); 이후 신규 행은 resolveAuthor(ingest/authors.ts)가 authorSlug()로 준다.
  // **생성 후 불변** — 표시명 정규화(V 검증기)가 slug를 바꾸지 않는다(피드·backPath 링크 안정).
  slug: text("slug").notNull().unique(),
  // S2 author details의 affiliations/homepage — 기관 씨앗 **2층**(1층 currentAffiliation=LLM, 3층
  // paper_authors.affiliation). 주간 수확이 덮어쓴다. []/null의 뜻 구분 없음(aliases 동형) — notNull [].
  s2Affiliations: jsonb("s2_affiliations").$type<string[]>().notNull().default([]),
  s2Homepage: text("s2_homepage"),
  // 서재 밖 논문·지표 스냅샷 — 주간 수확이 전량 교체하는 파생 캐시. null = 미수확. 교정 직후에도 null로
  // 초기화된다(남의 논문 목록을 남기지 않는다, §5.1) — 다음 주간 수확이 author_fetched_at IS NULL로 채운다.
  profileSnapshot: jsonb("profile_snapshot").$type<AuthorProfileSnapshot>(),

  // ── K 소유 정체성·프로필 층(V 저자 검증기·사용자 API가 쓴다 — ARCHITECTURE §1 명시 예외) ──
  // null = 미검증. reverted = 사용자가 correct를 되돌린 상태(재검증 버튼 노출 조건, §5.3).
  identityVerdict: text("identity_verdict", { enum: ["confirmed", "corrected", "ambiguous", "reverted"] }),
  // **최초 회차 수렴 마커** — 어느 판정이든 apply의 첫 문장(가드 UPDATE)이 세운다(무한 재선정 차단, §4.7).
  // 되돌리기도 이 값을 **유지**한다(자동 재교정 루프 차단) — 다시 null로 만드는 것은 재검증 API뿐.
  identityCheckedAt: timestamp("identity_checked_at"),
  // 재시도 상한 카운터 — parse 실패·apply 예외마다 +1(Verifier.noteAttempt 훅), select 세 버킷 술어가 < 3.
  // 버튼(갱신·재검증)이 0으로 리셋한다. 예외도 세는 이유: 영구 실패 저자 1명이 매 틱 예산 1을 영원히 먹는 것을 막는다.
  verifyAttempts: integer("verify_attempts").notNull().default(0),
  // 버튼 플래그(F-2 관례 — status/page.tsx runNowRequested와 같은 판단): refresh API가 now()로 세우고
  // apply refresh 가드가 null로 내린다. 웹 서버는 claude -p·S2·HTTP를 직접 부르지 않는다(§7).
  profileRefreshRequestedAt: timestamp("profile_refresh_requested_at"),
  // 교정이 밀어낸 옛 S2 id — resolveAuthor의 byS2 조회가 `s2_author_id = X OR s2_id_aliases @> [X]`로
  // 봐야 주간 재수확(S2가 옛 id를 돌려준다)이 교정을 조용히 무효화하지 않는다(§8.3 — 이 사이클 리스크 1위).
  s2IdAliases: jsonb("s2_id_aliases").$type<string[]>().notNull().default([]),
  // LLM 발견 + HTTP 실측 생존 링크. **null = 미탐색 · `[]` 저장 금지**(benchmarks.links 계약 동형 — 실측
  // 생존분 0건이면 null 유지). reason 필수는 DB가 아니라 파서(parseLinks)가 강제한다.
  links: jsonb("links").$type<AuthorLink[]>(),
  // LLM 현 소속 — provenance 'llm'(기관 씨앗 **1층**). 되돌리기 튜플(IdentitySnapshot)에 포함.
  currentAffiliation: text("current_affiliation"),
  // 마지막 LLM 프로필 갱신 시점의 profile_snapshot 복사본 — "그 사이 무엇이 달라졌나"(diffAuthorSnapshots)의
  // 기준. 결정 5: 기준은 "직전 주간"이 아니라 "마지막 갱신 이후"다. refresh 가드 UPDATE가 profile_snapshot을 복사.
  profileSnapshotAtRefresh: jsonb("profile_snapshot_at_refresh").$type<AuthorProfileSnapshot>(),
}, (t) => [
  // V 저자 select의 세 버킷 술어(§4.2)가 두 마커로 갈린다 — 갱신(requested NOT NULL)·최초(checked NULL).
  index("authors_verify_queue_idx").on(t.identityCheckedAt, t.profileRefreshRequestedAt),
]);
```

- [ ] **Step 2: schema.ts — author_identity_revisions 신설 + entityKind enum 2곳 + passDVersion 주석 (스펙 §3.2·§3.3)**

`src/db/schema.ts`의 `paperAuthors` 블록(`(t) => [primaryKey({ columns: [t.paperId, t.authorId] })],\n);` — 교체 후 :149 근방) **바로 뒤**에 삽입:

```ts
/**
 * 정체성 원장(저자 사이클 §3.2) — 이 사이클의 유일한 새 테이블. V 저자 검증기(actor llm)·사용자 API
 * (actor user)가 authors의 정체성 튜플(IdentitySnapshot)을 바꿀 때마다 before/after를 남기고, 되돌리기는
 * **행 단위**다(before의 키만 authors에 복원 + revert 행 + 원 행 reverted_by_id). entity_revisions를 못 쓰는
 * 이유: sectionKey NOT NULL이라 절이 아닌 튜플을 못 싣고, authors 컬럼 이전값 하나는 2회 이상 교정의
 * 이력을 잃는다. 다형이 아니라 FK(cascade)다 — 저자 행이 지워지면 원장도 따라간다(R10 재평가: authors
 * hard delete 경로 없음 → 유지).
 * action: verify(판정 기록 — 변경 없어도 남긴다: "검증됨" 사실) · correct(S2 id 재지정 또는 사용자 setS2) ·
 * profile_set(links·소속 갱신) · revert(사용자 되돌리기). verdict는 verify/correct 행에만(그 외 null).
 */
export const authorIdentityRevisions = pgTable(
  "author_identity_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    authorId: uuid("author_id").notNull().references(() => authors.id, { onDelete: "cascade" }),
    action: text("action", { enum: ["verify", "correct", "profile_set", "revert"] }).notNull(),
    verdict: text("verdict", { enum: ["confirmed", "corrected", "ambiguous"] }),
    before: jsonb("before").$type<IdentitySnapshot>(),
    after: jsonb("after").$type<IdentitySnapshot>(),
    reason: text("reason"),
    // LLM 근거·후보 id·겹침 k/N·절단 여부 — 형상은 생산자(verify/author/apply.ts)가 정한다. 화면은 접이식 JSON.
    evidence: jsonb("evidence").$type<Record<string, unknown>>(),
    actor: text("actor", { enum: ["llm", "user"] }).notNull(),
    // 자기참조 — **되돌려진** 원 행이 자기를 되돌린 revert 행을 가리킨다. null = 아직 되돌려지지 않음
    // (화면의 [되돌리기] 버튼 조건 · revert API의 대상 술어). drizzle 자기참조는 반환 타입 주석(AnyPgColumn)이
    // 없으면 순환 추론으로 tsc가 죽는다(drizzle 문서 관례).
    revertedById: uuid("reverted_by_id").references((): AnyPgColumn => authorIdentityRevisions.id),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    // 페이지 정체성 블록의 저자별 이력(최신순) — entity_revisions_entity_created_idx와 같은 패턴.
    index("author_identity_revisions_author_created_idx").on(t.authorId, t.createdAt),
  ],
);
```

`src/db/schema.ts:669-671`(entitySections.entityKind 주석+컬럼)을 다음으로 교체:

```ts
    // text enum이라 값 추가는 DDL 불변(taskAreaMap.source 관례) — 'benchmark'는 벤치마크 엔티티
    // (2026-08-12 설계)의 세 번째 kind, 'author'는 저자 엔티티(2026-09-06 설계 §3.3)의 네 번째 kind
    // (절은 V 저자 검증기가 쓴다 — Pass D 아님: entity-kind-tables.ts ENRICH_SCHEDULE on_demand).
    // 아래 entity_revisions와 EntityKind 타입이 같이 움직인다(동기 트립와이어: entity-kind-tables.ts).
    entityKind: text("entity_kind", { enum: ["method", "task", "benchmark", "author"] }).notNull(),
```

`src/db/schema.ts:711`(entityRevisions.entityKind)을 다음으로 교체:

```ts
    entityKind: text("entity_kind", { enum: ["method", "task", "benchmark", "author"] }).notNull(),
```

`src/db/schema.ts:736-744`의 passDVersion 주석 블록 **첫 줄 앞**에 다음 3줄을 삽입(기존 주석·컬럼은 그대로):

```ts
    // 뜻을 넓힌다(저자 사이클 §3.3): "그 절을 만든 **프롬프트 버전**" — kind method/task/benchmark는 Pass D
    // (PASS_D_VERSION), kind author는 V 저자 검증기(AUTHOR_PROFILE_VERSION 'ap1'). 컬럼 이름은 그대로 두고
    // (컬럼 개명은 DDL·이력 행 전부를 건드린다) 게이트가 kind별로 자기 버전과 비교한다. 아래 주석의 "Pass D"는 그 특수 사례다.
```

- [ ] **Step 3: 마이그레이션 생성(적용 금지) + slug 백필 수기 (스펙 §3.1·§3.5)**

```bash
npx drizzle-kit generate --name author_entity
ls drizzle/0045_author_entity.sql drizzle/meta/0045_snapshot.json    # 둘 다 존재해야 한다
tail -c 400 drizzle/meta/_journal.json                                 # idx 45 · tag "0045_author_entity"
cat drizzle/0045_author_entity.sql
```

기대 산출(문장 순서는 drizzle-kit 관례 — CREATE TABLE → ADD COLUMN ×12 → FK 2 → INDEX 2 → UNIQUE): `CREATE TABLE "author_identity_revisions" (…)` · `ALTER TABLE "authors" ADD COLUMN "slug" text NOT NULL;` · `"s2_affiliations" jsonb DEFAULT '[]'::jsonb NOT NULL` · `"s2_homepage" text` · `"profile_snapshot" jsonb` · `"identity_verdict" text` · `"identity_checked_at" timestamp` · `"verify_attempts" integer DEFAULT 0 NOT NULL` · `"profile_refresh_requested_at" timestamp` · `"s2_id_aliases" jsonb DEFAULT '[]'::jsonb NOT NULL` · `"links" jsonb` · `"current_affiliation" text` · `"profile_snapshot_at_refresh" jsonb` · FK 2건(`author_id`→authors cascade · `reverted_by_id`→자기) · `CREATE INDEX "author_identity_revisions_author_created_idx"` · `CREATE INDEX "authors_verify_queue_idx"` · `ALTER TABLE "authors" ADD CONSTRAINT "authors_slug_unique" UNIQUE("slug");`. **authors/author_identity_revisions 밖의 문장이 하나라도 있으면 중단·보고**(스키마 드리프트 — T1 범위 밖).

수기 편집 2곳(`drizzle/0045_author_entity.sql`):

① `ALTER TABLE "authors" ADD COLUMN "slug" text NOT NULL;` → `NOT NULL`을 지운다:

```sql
ALTER TABLE "authors" ADD COLUMN "slug" text;--> statement-breakpoint
```

② `ALTER TABLE "authors" ADD CONSTRAINT "authors_slug_unique" UNIQUE("slug");` 문장 **바로 앞**에 삽입:

```sql
-- 저자 slug 백필(저자 사이클 §3.1 — 수기): kebab(name) = lower → 비영숫자 연속을 '-'로 → 양끝 '-' trim.
-- 빈 base(비라틴 표기 등)는 'author-' || id 앞 8자. 충돌은 같은 base 안에서 row_number(id 순) 접미('-2'…).
-- 코드의 authorSlug()(src/ingest/authors.ts)와 **같은 규칙** — 백필 행과 신규 행이 한 문법을 쓴다
-- (계약 테스트: tests/ingest/authors.test.ts "0045 slug 백필 SQL"이 이 문장을 그대로 PGlite에 돌린다).
-- 컬럼은 위에서 NULL 허용으로 추가했다 — 실DB 4,050행에 NOT NULL 즉시 추가는 실패한다. 채운 뒤 아래에서
-- NOT NULL·UNIQUE를 건다. 적용은 코디네이터만(운영 순서 §12 — 마이그레이션 선적용 함정).
WITH base AS (
  SELECT id,
         NULLIF(btrim(regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g'), '-'), '') AS b
  FROM "authors"
), keyed AS (
  SELECT id, COALESCE(b, 'author-' || left(id::text, 8)) AS b FROM base
), ranked AS (
  SELECT id, b, row_number() OVER (PARTITION BY b ORDER BY id) AS rn FROM keyed
)
UPDATE "authors" a
SET "slug" = CASE WHEN r.rn = 1 THEN r.b ELSE r.b || '-' || r.rn END
FROM ranked r
WHERE r.id = a.id;--> statement-breakpoint
ALTER TABLE "authors" ALTER COLUMN "slug" SET NOT NULL;--> statement-breakpoint
```

확인:

```bash
grep -n '"slug"' drizzle/0045_author_entity.sql
# 기대 4줄: ADD COLUMN "slug" text;  /  SET "slug" = CASE …  /  ALTER COLUMN "slug" SET NOT NULL  /  UNIQUE("slug")  — 이 순서
grep -c "statement-breakpoint" drizzle/0045_author_entity.sql   # 생성 직후보다 정확히 2 많다(백필·SET NOT NULL)
```

- [ ] **Step 4: tsc 빨강 실측 — 4번째 kind가 잡히는 자리 기록**

```bash
npx tsc --noEmit 2>&1 | grep -o "^src/[^(]*\|^tests/[^(]*" | sort | uniq -c
```

기대(기록해 둔다 — 커밋 B 메시지 재료): `src/classify/entity-kind-tables.ts`(3 — ENTITY_KIND_TABLES satisfies·ENTITY_NOT_FOUND·PASS_D_ALLOWED_TOOLS) · `src/app/entity-kind-ui.ts`(2) · `src/notes/prompts.ts`(2) = **체크리스트 tsc 7자리** + `src/ingest/authors.ts`(2 — insert에 slug 없음) + 테스트 6파일(authors insert에 slug 없음: citations/build 4·corpus/delete-paper 1·ingest/authors 3·ingest/harvest 1·graph/query2 2·graph/top-authors 8). 이 밖의 파일이 빨갛다면 기록하고 계속(Step 12에서 전부 0이어야 한다).

- [ ] **Step 5: entity-kind-tables.ts — author 표·quotes null 완화·NOT_FOUND·ALLOWED_TOOLS·ENRICH_SCHEDULE (스펙 §3.4·§6·§10 표)**

`src/classify/entity-kind-tables.ts:17-22` import를 교체:

```ts
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import {
  authors, benchmarks, entityRevisions, entitySections, methods, paperAuthors, paperBenchmarks,
  paperMethods, paperTasks, tasks,
} from "@/db/schema";
import type { EntityKind } from "./entity-description";
```

`:28` 주석의 `순서도 계약이다 — enum 선언 순(method → task → benchmark)` → `순서도 계약이다 — enum 선언 순(method → task → benchmark → author)`.

`:50-51`(shape의 link 필드)을 교체:

```ts
  /** paper_* 링크 테이블 + 좌표 컬럼. quotes는 발췌 수집(loadLinkQuotes)의 근거 인용 좌표다 — **null =
   *  그 링크 테이블엔 quotes 컬럼이 없다**(author: paper_authors는 서지 축이라 "노트에서 찍은 인용"이라는
   *  발췌 좌표 계약을 거짓 상속하지 않도록 컬럼을 두지 않았다, 저자 사이클 §3.4). 소비처는 null이면
   *  조회 없이 빈 맵으로 즉답한다(task의 aliases null과 같은 "컬럼이 없다"의 표면화). */
  link: { table: PgTable; paperId: AnyPgColumn; entityId: AnyPgColumn; quotes: AnyPgColumn | null };
```

`ENTITY_KIND_TABLES`의 `benchmark: { … },` 항목 **뒤·`} as const satisfies` 앞**에 삽입:

```ts
  author: {
    entity: { table: authors, id: authors.id, slug: authors.slug, name: authors.name },
    link: {
      table: paperAuthors, paperId: paperAuthors.paperId,
      entityId: paperAuthors.authorId,
      // paper_authors엔 quotes가 없다(shape 도크) — 발췌는 이름 재매칭 폴백만 탄다. 실제로는 도달하지
      // 않는 경로다: author는 ENRICH_SCHEDULE on_demand라 Pass D 발췌 수집 자체가 호출되지 않는다.
      quotes: null,
    },
    // 저자엔 CWC 원천 층이 없다(benchmark 동형). 페이지 "누구인가"는 definition 절(V 저자 검증기)뿐.
    cwcDescription: null,
    aliases: authors.aliases, // 표기 변형 흡수(resolveAuthor 축적) — methods.aliases 동형
  },
```

`ENTITY_NOT_FOUND`에 `  author: "해당 저자가 없습니다",` 추가(benchmark 줄 뒤). `PASS_D_ALLOWED_TOOLS`에 추가:

```ts
  // on_demand(아래 ENRICH_SCHEDULE) — Pass D가 저자에 **도달하지 않는다**. 저자 LLM 경로의 도구 정책은
  // V 저자 검증기 팩토리(allowedTools ['WebSearch'])가 자기 자리에서 답한다. 명시 undefined는 "여기서
  // 답했다"의 기록이다(주석 없는 누락과 구별).
  author: undefined,
```

파일 **말미**에 추가:

```ts
/**
 * kind별 보강 스케줄(저자 사이클 §6). Pass D 게이트(enrich-targets.ts selectEnrichTargetsWithStats)가
 * `ENTITY_KINDS`를 전수 순회하므로, enum에 kind를 넣는 순간 그 kind는 **주간 Pass D에 자동 편입**된다.
 * 저자는 결정 5(LLM 프로필 갱신은 버튼만 · 주기 없음)라 그 기본 상태가 곧 위반이다 — 여기서 on_demand로
 * 답하고, `PeriodicKind`가 EnrichTarget.kind를 좁혀 author를 Pass D 경로(buildPassDPrompt·runPassD·
 * ingestPassD·collectEnrichExcerpts)에 넘기는 코드가 **tsc에서** 빨개진다. 새 kind는 여기서 스케줄을
 * 반드시 답한다(체크리스트 tsc 자리 — E 사이클 7 → 9). parsePassDOutput(raw, kind: EntityKind)만 넓게
 * 남는다(호출 경로 없음 — 부정 단언 테스트 "author는 links null").
 * 뮤턴트: 게이트의 `.filter(isPeriodicKind)`를 지우면 candidatesOfKind(kind: PeriodicKind)가 EntityKind를
 * 못 받아 빨강 + 런타임 계약 테스트(tests/classify/enrich-targets.test.ts "author kind는 Pass D 경로가 없다") 빨강.
 */
export const ENRICH_SCHEDULE = {
  method: "periodic",
  task: "periodic",
  benchmark: "periodic",
  author: "on_demand", // LLM 프로필 = V 저자 검증기(최초 1회 자동 + 버튼 refresh) — D 경로 없음
} as const satisfies Record<EntityKind, "periodic" | "on_demand">;

/** Pass D가 주기 보강하는 kind — ENRICH_SCHEDULE(값)에서 파생한다(표를 고치면 타입이 따라온다). */
export type PeriodicKind = {
  [K in EntityKind]: (typeof ENRICH_SCHEDULE)[K] extends "periodic" ? K : never;
}[EntityKind];

export function isPeriodicKind(k: EntityKind): k is PeriodicKind {
  return ENRICH_SCHEDULE[k] === "periodic";
}
```

- [ ] **Step 6: enrich-excerpts.ts loadLinkQuotes — quotes null이면 빈 Map 즉답 (테스트 선작성 → 빨강 → 구현 → 초록)**

`tests/classify/enrich-excerpts.test.ts` 말미(554행 뒤)에 추가:

```ts
// ── author — quotes 좌표가 없는 kind(저자 사이클 §3.4: paper_authors에 quotes 컬럼을 두지 않았다) ─────
// ENTITY_KIND_TABLES.author.link.quotes === null. 생산 경로로는 도달하지 않지만(author는 ENRICH_SCHEDULE
// on_demand) loadLinkQuotes가 null 컬럼을 select에 세우면 던지므로, "null이면 조회 없이 빈 맵"을 여기서 핀한다.
describe("collectEnrichExcerpts — author kind는 링크 quotes 조회 없이 이름 재매칭만", () => {
  it("quotes 좌표가 null이라 조회를 건너뛰고(빈 맵) 이름 매칭·요약 폴백이 그대로 선다", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, 1, "저자 논문", sectionsJson(
      { background: "이 접근은 Ilya Sutskever 가 제안했다." },
      { summary: "요약 폴백" },
    ));

    const out = await collectEnrichExcerpts(db, {
      kind: "author", id: uuid(901), name: "Ilya Sutskever", slug: "ilya-sutskever", aliases: [],
    }, [p]);
    expect(out).toEqual([{
      kind: "section", paperId: p, paperTitle: "저자 논문", sectionKey: "background",
      text: "이 접근은 Ilya Sutskever 가 제안했다.",
    }]);
  });
});
```

```bash
npx vitest run tests/classify/enrich-excerpts.test.ts   # 기대: 새 1건 빨강(null 컬럼 select에서 throw), 나머지 초록
```

`src/classify/enrich-excerpts.ts:338-344`를 교체:

```ts
  // 어느 링크 테이블의 어느 행인가는 kind 디스패치 테이블이 답한다(entity-kind-tables.ts — E-Task 1).
  // quotes 좌표가 없는 kind(author — paper_authors엔 quotes 컬럼이 없다: 발췌 좌표 계약의 거짓 상속을 피해
  // 컬럼을 두지 않았다, 저자 사이클 §3.4)는 조회 없이 빈 맵 — 소비처는 이름 재매칭 폴백만 탄다.
  const d = ENTITY_KIND_TABLES[entity.kind];
  if (d.link.quotes === null) return new Map();
  const rows = await db
    .select({ paperId: d.link.paperId, quotes: d.link.quotes })
    .from(d.link.table)
    .where(and(eq(d.link.entityId, entity.id), inArray(d.link.paperId, paperIds)));
```

(`:339`의 옛 주석 "quotes 컬럼은 세 테이블 동형이라 … 분기가 남지 않는다"는 위 문장으로 대체된다.)

```bash
npx vitest run tests/classify/enrich-excerpts.test.ts   # 기대: 전량 초록
```

- [ ] **Step 7: entity-kind-ui.ts — ENTITY_PAGE_HREF.author·ENTITY_MARKDOWN.author**

`src/app/entity-kind-ui.ts:28-32`를 교체:

```ts
export const ENTITY_PAGE_HREF: Record<EntityKind, (slug: string) => string> = {
  method: (slug) => `/concepts/${slug}`,
  task: (slug) => `/tasks/${slug}`,
  benchmark: (slug) => `/benchmarks/${slug}`,
  author: (slug) => `/authors/${slug}`, // 저자 사이클 §9 — /authors/[slug](T7 신설). slug는 생성 후 불변(schema 주석).
};
```

`:40-44`를 교체:

```ts
export const ENTITY_MARKDOWN: Record<EntityKind, (props: { content: string }) => ReactElement> = {
  method: ConceptMarkdown,
  task: TaskMarkdown,
  benchmark: ConceptMarkdown,
  // 저자 절은 CWC 원천이 없어 재작성할 내부 링크가 없고(benchmark와 같은 근거) 수식도 없다 — ConceptMarkdown.
  author: ConceptMarkdown,
};
```

- [ ] **Step 8: prompts.ts — PASS_D_NOUN·PASS_D_SECTION_LABELS export 승격 + AUTHOR_SECTION_LABEL (스펙 §6) — 테스트 선작성**

`tests/notes/prompts.test.ts:2-5` import에 세 심볼을 추가:

```ts
import {
  buildPassAPrompt, buildPassBPrompt, buildPassDPrompt, buildSectionsDigest,
  PASS_A_VERSION, PASS_B_VERSION, PASS_D_VERSION,
  AUTHOR_SECTION_LABEL, PASS_D_NOUN, PASS_D_SECTION_LABELS,
} from "@/notes/prompts";
```

파일 말미(334행 뒤)에 추가:

```ts
// ── 저자 사이클 §6 — PASS_D_NOUN·PASS_D_SECTION_LABELS export 승격(V 저자 검증기 프롬프트가 같은 표를 쓴다)
describe("PASS_D_SECTION_LABELS.author — 단일 원천·기존 3종 바이트 불변", () => {
  it("author 표는 AUTHOR_SECTION_LABEL 그 객체이고, method·task는 여전히 한 벌·문구 그대로", () => {
    expect(PASS_D_SECTION_LABELS.author).toBe(AUTHOR_SECTION_LABEL);
    expect(AUTHOR_SECTION_LABEL.definition).toBe("누구인가(소속·직위·연구 분야·경력 — 공개 학술 프로필 범위, 사생활 배제)");
    expect(AUTHOR_SECTION_LABEL.usage).toBe("내 서재에서의 궤적(어느 논문에 어떤 위치로, 시기·주제 흐름)");
    expect(PASS_D_SECTION_LABELS.method).toBe(PASS_D_SECTION_LABELS.task);
    expect(PASS_D_SECTION_LABELS.method.definition).toBe("무엇인가(화면에서 CWC 원문을 대체하는 자리)");
    expect(PASS_D_NOUN.author).toBe("저자");
    expect(PASS_D_NOUN.method).toBe("개념");
  });
});
```

`src/notes/prompts.ts:214-216`을 교체(export 승격 + author):

```ts
export const PASS_D_NOUN: Record<EntityKind, string> = {
  method: "개념", task: "분야", benchmark: "벤치마크",
  author: "저자", // 저자 사이클 §6 — Pass D는 author에 도달하지 않지만(ENRICH_SCHEDULE) Record 전수성이 답을 요구한다
};
```

`:230`(PASS_D_BENCHMARK_SECTION_LABEL 블록 닫는 `};`) 뒤에 추가:

```ts
/** 저자 변형(저자 사이클 §6)의 절 질문 — V 저자 검증기 프롬프트(verify/author/prompt.ts)가 쓴다. Pass D는
 *  author에 도달하지 않는다(ENRICH_SCHEDULE on_demand). export인 이유: 절 질문 표의 단일 원천은
 *  PASS_D_SECTION_LABELS이고, 저자 프롬프트가 같은 표를 참조해야 두 벌이 되지 않는다. definition의 범위
 *  문구(공개 학술 프로필·사생활 배제)가 PII 게이트(parse)의 프롬프트 쪽 반쪽이다. */
export const AUTHOR_SECTION_LABEL: Record<SectionKey, string> = {
  definition: "누구인가(소속·직위·연구 분야·경력 — 공개 학술 프로필 범위, 사생활 배제)",
  usage: "내 서재에서의 궤적(어느 논문에 어떤 위치로, 시기·주제 흐름)",
};
```

`:236-240`을 교체:

```ts
export const PASS_D_SECTION_LABELS: Record<EntityKind, Record<SectionKey, string>> = {
  method: PASS_D_SECTION_LABEL,
  task: PASS_D_SECTION_LABEL,
  benchmark: PASS_D_BENCHMARK_SECTION_LABEL,
  author: AUTHOR_SECTION_LABEL,
};
```

```bash
npx vitest run tests/notes/prompts.test.ts   # 기대: 전량 초록(기존 "바이트 불변의 부정+긍정 단언" 포함)
```

- [ ] **Step 9: entity-labels.ts SECTION_LABEL_BY_KIND + 소비처 2곳 전환 (스펙 §9 ④) — 테스트 선작성**

`tests/home/entity-labels.test.ts` 신설:

```ts
/**
 * SECTION_LABEL_BY_KIND(저자 사이클 §9 ④) — 절 화면 라벨이 kind별 표가 됐다. 기존 3종은 한 벌을 공유하고
 * 문구는 이관 전 SECTION_LABEL 그대로("정의"/"내 서재에서"), author만 갈린다. Record<EntityKind>라 새 kind가
 * 오면 정의 지점이 tsc에서 깨진다(체크리스트 tsc 9자리 중 하나) — 여기는 그 값의 런타임 짝이다.
 */
import { describe, it, expect } from "vitest";
import { SECTION_LABEL_BY_KIND } from "@/app/entity-labels";
import { ENTITY_KINDS } from "@/classify/entity-kind-tables";
import { SECTION_KEYS } from "@/db/schema";

describe("SECTION_LABEL_BY_KIND", () => {
  it("기존 3종은 한 벌을 공유하고 문구가 이관 전 그대로다('정의'/'내 서재에서')", () => {
    for (const k of ["method", "task", "benchmark"] as const) {
      expect(SECTION_LABEL_BY_KIND[k]).toEqual({ definition: "정의", usage: "내 서재에서" });
    }
    expect(SECTION_LABEL_BY_KIND.method).toBe(SECTION_LABEL_BY_KIND.benchmark); // 같은 객체 — 두 벌이 아니다
  });

  it("author만 갈린다 — '누구인가' / '서재에서의 궤적'", () => {
    expect(SECTION_LABEL_BY_KIND.author).toEqual({ definition: "누구인가", usage: "서재에서의 궤적" });
  });

  it("전 kind × 전 절에 빈 라벨이 없다", () => {
    for (const k of ENTITY_KINDS) for (const s of SECTION_KEYS) expect(SECTION_LABEL_BY_KIND[k][s].trim()).not.toBe("");
  });
});
```

`tests/home/entity-sections-view-render.test.tsx` 말미(133행 뒤)에 추가:

```tsx
// ── kind=author(저자 사이클 §9 ④) — 절 라벨이 kind로 갈린다. historyRow의 kind 인자를 지우고
// SECTION_LABEL_BY_KIND.method로 고정하는 뮤턴트는 여기서만 빨갛다.
describe("EntitySectionsView kind=author — SECTION_LABEL_BY_KIND", () => {
  it("usage h2가 '서재에서의 궤적', 이력 행 절 라벨이 '누구인가' — '정의'/'내 서재에서'는 나오지 않는다", () => {
    const html = renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}>
        <EntitySectionsView
          kind="author"
          id="00000000-0000-4000-8000-000000000009"
          slug="ilya-sutskever"
          descriptionSource="curated"
          cwcDescription={null}
          sections={{
            definition: { text: "정의 본문", actor: "llm", lockedAt: null, updatedAt: at },
            usage: { text: "서재 궤적 본문", actor: "llm", lockedAt: null, updatedAt: at },
          }}
          view={{
            provenance: {}, updateCandidates: {},
            history: [{
              sectionKey: "definition", action: "create", actor: "llm", before: null, after: "정의 본문",
              reason: "첫 프로필", sourcePaperTitle: null, createdAt: at,
            }],
          }}
        />
      </AppRouterContext.Provider>,
    );
    expect(html).toContain("서재에서의 궤적");
    expect(html).toContain("누구인가");
    expect(html).not.toContain("내 서재에서");
    expect(html).not.toContain(">정의<");
  });
});
```

`tests/home/entity-feed-render.test.tsx`의 `it("benchmark 행의 href는 /benchmarks/<slug>다 …")` 블록 **뒤**에 추가:

```tsx
  it("author 행 — 절 라벨이 '누구인가'(SECTION_LABEL_BY_KIND.author)·href는 /authors/<slug>", () => {
    const html = render([
      { ...base, kind: "author", slug: "ilya-sutskever", name: "Ilya Sutskever",
        action: "create", actor: "llm", reason: "첫 프로필" },
    ]);
    expect(html).toContain(`href="/authors/ilya-sutskever?from=${encodeURIComponent("/status")}"`);
    expect(html).toContain("누구인가");
    expect(html).not.toContain(">정의<");
  });
```

```bash
npx vitest run tests/home/entity-labels.test.ts tests/home/entity-sections-view-render.test.tsx tests/home/entity-feed-render.test.tsx
# 기대: 새 5건 빨강(SECTION_LABEL_BY_KIND 미존재 / 라벨 "정의")
```

`src/app/entity-labels.ts:10-15`를 교체:

```ts
import type { EntityKind, SectionKey } from "@/classify/entity-description";
import type { HistoryRow } from "@/classify/entity-history";

/** method·task·benchmark가 공유하는 절 화면 라벨 한 벌 — 2026-09 이전의 단일 SECTION_LABEL 값 그대로(이관,
 *  문구 불변). prompts.ts의 PASS_D_SECTION_LABEL(S)은 스스로 "화면 라벨이 아니라 프롬프트용 문구"라 밝힌
 *  질문 형태라 재사용하지 않는다 — 화면은 짧은 이름이 맞고, 그 단일 원천이 여기다. */
const COMMON_SECTION_LABEL: Record<SectionKey, string> = { definition: "정의", usage: "내 서재에서" };

/** kind → 절 화면 라벨(저자 사이클 §9 ④). 저자 페이지의 두 절은 "정의/내 서재에서"가 아니라 "누구인가/
 *  서재에서의 궤적"이라 라벨이 kind로 갈린다. Record<EntityKind>라 새 kind가 오면 여기가 tsc에서 빨개진다
 *  — E 사이클 체크리스트에 없던 **수동 자리였던 것을 tsc 강제 자리로 전환**(7 → 9자리). 소비처:
 *  entity-sections-view(historyRow·usage h2 — kind 인자)·status/entity-feed(FeedRow.kind). */
export const SECTION_LABEL_BY_KIND: Record<EntityKind, Record<SectionKey, string>> = {
  method: COMMON_SECTION_LABEL,
  task: COMMON_SECTION_LABEL,
  benchmark: COMMON_SECTION_LABEL,
  author: { definition: "누구인가", usage: "서재에서의 궤적" },
};
```

`src/app/entity-sections-view.tsx:23`을 교체:

```ts
import { ACTION_LABEL, SECTION_LABEL_BY_KIND } from "@/app/entity-labels";
```

`:125-126`(historyRow 도크+시그니처)을 교체:

```tsx
/** 이력 한 행 — /status 실행 이력과 같은 행 문법(flex·상대+절대 시각 2줄). 절 라벨은 kind별
 *  (SECTION_LABEL_BY_KIND — 저자 페이지는 "누구인가/서재에서의 궤적")이라 kind를 받는다. */
function historyRow(r: HistoryRow, i: number, now: number, kind: EntityKind) {
```

`:135`의 `{SECTION_LABEL[r.sectionKey]}` → `{SECTION_LABEL_BY_KIND[kind][r.sectionKey]}`. `:192`의 `{SECTION_LABEL.usage}` → `{SECTION_LABEL_BY_KIND[kind].usage}`. `:226`의 `{view.history.map((r, i) => historyRow(r, i, now))}` → `{view.history.map((r, i) => historyRow(r, i, now, kind))}`.

`src/app/status/entity-feed.tsx:14`를 `import { SECTION_LABEL_BY_KIND, actionLabel } from "@/app/entity-labels";`로, `:43`의 `{SECTION_LABEL[r.sectionKey]}` → `{SECTION_LABEL_BY_KIND[r.kind][r.sectionKey]}`.

`src/app/benchmarks/link-cards.tsx:16` 주석의 `entity-labels.ts SECTION_LABEL 주석` → `entity-labels.ts SECTION_LABEL_BY_KIND 주석`(문자열 참조만 갱신 — 코드 무변).

```bash
grep -rn "SECTION_LABEL\b" src/ | grep -v "SECTION_LABEL_BY_KIND\|PASS_D_SECTION_LABEL\|NOTE_SECTION_LABEL"   # 기대: 0줄(옛 심볼 잔존 없음)
npx vitest run tests/home/entity-labels.test.ts tests/home/entity-sections-view-render.test.tsx tests/home/entity-feed-render.test.tsx   # 기대: 전량 초록
```

- [ ] **Step 10: ingest/authors.ts — authorSlug + insert 2곳 slug 부여 (스펙 §3.1) — 테스트 선작성**

`tests/ingest/authors.test.ts` 전문을 다음으로 교체(기존 4건은 그대로 — slug만 추가 — + 신규 3블록):

```ts
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { authorSlug, resolveAuthor } from "@/ingest/authors";
import { authors } from "@/db/schema";

describe("resolveAuthor — s2AuthorId 정체성 해소 (§2.2)", () => {
  it("authorId 최초 등장은 신규 행", async () => {
    const db = await createTestDb();
    const id = await resolveAuthor(db, { name: "Ilya Sutskever", authorId: "1701686" });
    const [a] = await db.select().from(authors).where(eq(authors.id, id));
    expect(a.s2AuthorId).toBe("1701686");
  });
  it("같은 authorId·다른 표기는 같은 행 + aliases 축적 (분열 해소)", async () => {
    const db = await createTestDb();
    const id1 = await resolveAuthor(db, { name: "Ilya Sutskever", authorId: "1701686" });
    const id2 = await resolveAuthor(db, { name: "I. Sutskever", authorId: "1701686" });
    expect(id2).toBe(id1);
    const [a] = await db.select().from(authors).where(eq(authors.id, id1));
    expect(a.aliases).toContain("I. Sutskever");
  });
  it("기존 name-only 행은 authorId 도착 시 승격(새 행 아님)", async () => {
    const db = await createTestDb();
    const [legacy] = await db.insert(authors).values({ name: "Ashish Vaswani", slug: "ashish-vaswani" }).returning();
    const id = await resolveAuthor(db, { name: "Ashish Vaswani", authorId: "1741101" });
    expect(id).toBe(legacy.id);
    const [a] = await db.select().from(authors).where(eq(authors.id, legacy.id));
    expect(a.s2AuthorId).toBe("1741101");
  });
  it("authorId 없으면 name 매칭(s2 보유 행 우선), 없으면 신규", async () => {
    const db = await createTestDb();
    await db.insert(authors).values({ name: "Kim", s2AuthorId: "9", slug: "kim" });
    await db.insert(authors).values({ name: "Kim", slug: "kim-2" });
    const id = await resolveAuthor(db, { name: "Kim", authorId: null });
    const [a] = await db.select().from(authors).where(eq(authors.id, id));
    expect(a.s2AuthorId).toBe("9"); // 정체성 있는 행 우선
  });
});

// ── 저자 사이클 §3.1 — slug: 순수 함수 + 신규 행 부여(insert 2곳) ──────────────────────────────
describe("authorSlug — kebab(name)·빈 base 폴백(순수)", () => {
  const id = "0123abcd-0000-4000-8000-000000000000";
  it("소문자·비영숫자 연속→'-'·양끝 trim", () => {
    expect(authorSlug("Ilya Sutskever", id)).toBe("ilya-sutskever");
    expect(authorSlug("Aur'elien Rodriguez", id)).toBe("aur-elien-rodriguez"); // 인코딩 잔재(§2)도 한 '-'
    expect(authorSlug("  K. Simonyan ", id)).toBe("k-simonyan");
    expect(authorSlug("Kim", id)).toBe("kim");
  });
  it("영숫자가 하나도 없으면 author-<id 앞 8자>", () => {
    expect(authorSlug("张伟", id)).toBe("author-0123abcd");
    expect(authorSlug("---", id)).toBe("author-0123abcd");
  });
});

describe("resolveAuthor — 신규 행은 slug를 갖고 태어난다(insert 2곳)", () => {
  it("s2 경로·name-only 경로 둘 다 kebab slug", async () => {
    const db = await createTestDb();
    const id1 = await resolveAuthor(db, { name: "Ilya Sutskever", authorId: "1701686" });
    const id2 = await resolveAuthor(db, { name: "Oriol Vinyals", authorId: null });
    const rows = await db.select({ id: authors.id, slug: authors.slug }).from(authors);
    expect(rows.find((r) => r.id === id1)?.slug).toBe("ilya-sutskever");
    expect(rows.find((r) => r.id === id2)?.slug).toBe("oriol-vinyals");
  });
  it("동명 신규 저자(다른 S2 id)는 base 점유 시 -<id8> 접미 — 같은 행으로 접히지도, UNIQUE에 걸리지도 않는다", async () => {
    const db = await createTestDb();
    const a = await resolveAuthor(db, { name: "Wei Zhang", authorId: "1" });
    const b = await resolveAuthor(db, { name: "Wei Zhang", authorId: "2" });
    expect(a).not.toBe(b);
    const rows = await db.select({ id: authors.id, slug: authors.slug }).from(authors);
    expect(rows.find((r) => r.id === a)?.slug).toBe("wei-zhang");
    expect(rows.find((r) => r.id === b)?.slug).toBe(`wei-zhang-${b.slice(0, 8)}`);
  });
});

// 0045의 백필 문장을 파일에서 꺼내 PGlite에 그대로 돌린다 — 실DB 4,050행에 한 번 적용되는 SQL의 유일한
// 테스트이자, authorSlug()와 "같은 규칙"이라는 주장의 실측이다(둘이 갈리면 백필 행과 신규 행의 slug 문법이 다르다).
describe("0045 slug 백필 SQL — authorSlug()와 같은 문법", () => {
  it("kebab · 충돌 -2 · 빈 base author-<id8> · 접미 전 base가 authorSlug()와 일치", async () => {
    const db = await createTestDb();
    const dir = path.join(process.cwd(), "drizzle");
    const file = fs.readdirSync(dir).find((f) => f.startsWith("0045_") && f.endsWith(".sql"));
    expect(file).toBeDefined();
    const stmt = fs.readFileSync(path.join(dir, file!), "utf8")
      .split("--> statement-breakpoint").find((s) => s.includes("WITH base AS"));
    expect(stmt).toBeDefined();

    const K1 = "00000000-0000-4000-8000-000000000001";
    const K2 = "00000000-0000-4000-8000-000000000002";
    const A = "00000000-0000-4000-8000-000000000003";
    const Z = "0123abcd-0000-4000-8000-000000000004";
    await db.insert(authors).values([
      { id: K1, name: "Kim", slug: "tmp-1" },
      { id: K2, name: "Kim", slug: "tmp-2" },
      { id: A, name: "Aur'elien Rodriguez", slug: "tmp-3" },
      { id: Z, name: "张伟", slug: "tmp-4" },
    ]);
    await db.execute(sql.raw(stmt!));

    const rows = await db.select({ id: authors.id, name: authors.name, slug: authors.slug })
      .from(authors).orderBy(authors.id);
    expect(rows.map((r) => r.slug)).toEqual(["kim", "kim-2", "aur-elien-rodriguez", "author-0123abcd"]);
    for (const r of rows) expect(r.slug.startsWith(authorSlug(r.name, r.id))).toBe(true);
  });
});
```

```bash
npx vitest run tests/ingest/authors.test.ts   # 기대: authorSlug import 실패로 파일 전체 빨강
```

`src/ingest/authors.ts` 전문을 다음으로 교체:

```ts
import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { authors } from "@/db/schema";
import type { Db } from "@/db/client";

/**
 * 저자 slug(저자 사이클 §3.1) — kebab(name): 소문자 → 비영숫자 연속을 `-`로 → 양끝 `-` trim. 빈 base(비라틴
 * 표기 등)는 `author-` + id 앞 8자. drizzle/0045의 백필 SQL과 **같은 규칙**(regexp_replace(lower(name),
 * '[^a-z0-9]+','-') + btrim '-')이라 백필 행과 신규 행이 한 문법을 쓴다(계약 테스트: tests/ingest/authors.test.ts
 * "0045 slug 백필 SQL"). 생성 후 불변 — 표시명 정규화(V 검증기)가 slug를 바꾸지 않는다.
 * 순수 함수: 충돌 해소는 여기 없다(newAuthorValues가 담당).
 */
export function authorSlug(name: string, id: string): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return base === "" ? `author-${id.slice(0, 8)}` : base;
}

/**
 * 신규 저자 행의 값 — id를 먼저 뽑아 slug를 같은 값으로 만든다(slug NOT NULL UNIQUE). 동명 신규 저자(다른
 * S2 id — 백필의 `-2` 접미와 달리 여기선 row_number가 없다)는 base가 이미 점유됐을 때만 `-<id8>` 접미 —
 * id 접미는 유일하므로 재시도 루프가 없다. 단일 워커 전제(§2.2 — 레이스는 s2 경로의 onConflict 재조회로 수렴).
 */
async function newAuthorValues(db: Db, name: string): Promise<{ id: string; name: string; slug: string }> {
  const id = randomUUID();
  const base = authorSlug(name, id);
  const [taken] = await db.select({ id: authors.id }).from(authors).where(eq(authors.slug, base));
  return { id, name, slug: taken ? `${base}-${id.slice(0, 8)}` : base };
}

/** 저자 정체성 해소(§2.2): s2AuthorId 우선, 레거시 name-only 행 승격, 표기 변형은 aliases 축적.
 * 단일 워커 전제(레이스는 onConflict 재조회로 수렴). 반환: authors.id */
export async function resolveAuthor(
  db: Db,
  a: { name: string; authorId: string | null },
): Promise<string> {
  if (a.authorId) {
    const [byS2] = await db.select().from(authors).where(eq(authors.s2AuthorId, a.authorId));
    if (byS2) {
      if (byS2.name !== a.name && !byS2.aliases.includes(a.name)) {
        await db.update(authors).set({ aliases: [...byS2.aliases, a.name] }).where(eq(authors.id, byS2.id));
      }
      return byS2.id;
    }
    // 레거시 승격: 같은 이름·s2 미보유 행에 정체성 부여(기존 paper_authors 연결 보존)
    const [byName] = await db.select().from(authors)
      .where(and(eq(authors.name, a.name), isNull(authors.s2AuthorId)));
    if (byName) {
      await db.update(authors).set({ s2AuthorId: a.authorId }).where(eq(authors.id, byName.id));
      return byName.id;
    }
    const [ins] = await db.insert(authors)
      .values({ ...(await newAuthorValues(db, a.name)), s2AuthorId: a.authorId })
      .onConflictDoNothing({ target: authors.s2AuthorId }).returning();
    if (ins) return ins.id;
    const [again] = await db.select().from(authors).where(eq(authors.s2AuthorId, a.authorId));
    return again.id;
  }
  // authorId 없음: name 매칭 — 정체성(s2AuthorId) 보유 행 우선(동률이면 임의 1행).
  // Postgres DESC 기본값은 NULLS FIRST라 s2 미보유(null) 행이 앞서 정렬돼 정체성 행을
  // 놓친다 — 따라서 `nulls last`를 명시해 s2AuthorId 보유 행을 실제로 우선한다(§2.2).
  const candidates = await db.select().from(authors).where(eq(authors.name, a.name))
    .orderBy(sql`${authors.s2AuthorId} desc nulls last`);
  if (candidates[0]) return candidates[0].id;
  const [ins] = await db.insert(authors).values(await newAuthorValues(db, a.name)).returning();
  return ins.id;
}
```

```bash
npx vitest run tests/ingest/authors.test.ts   # 기대: 9건 전량 초록(기존 4 + 신규 5)
```

- [ ] **Step 11: 기존 테스트의 authors insert 19곳에 slug 부여(테스트마다 DB가 새로 서므로 같은 slug 재사용 가능)**

| 파일:행 | 교체 |
|---|---|
| `tests/citations/build.test.ts:77·136·161·252` | `{ name: "Ashish Vaswani" }` → `{ name: "Ashish Vaswani", slug: "ashish-vaswani" }` |
| `tests/corpus/delete-paper.test.ts:53` | `{ name: "공유 저자" }` → `{ name: "공유 저자", slug: "shared-author" }` |
| `tests/ingest/harvest.test.ts:78` | `{ name: "Ashish Vaswani" }` → `{ name: "Ashish Vaswani", slug: "ashish-vaswani" }` |
| `tests/graph/query2.test.ts:150` | `{ name: "Alice First" }` → `{ name: "Alice First", slug: "alice-first" }` |
| `tests/graph/query2.test.ts:151` | `{ name: "Bob Second" }` → `{ name: "Bob Second", slug: "bob-second" }` |
| `tests/graph/top-authors.test.ts:34·83` | `{ name: "Author A", s2AuthorId: "s2a", citationCount: 1000 }` → `{ name: "Author A", slug: "author-a", s2AuthorId: "s2a", citationCount: 1000 }` |
| `tests/graph/top-authors.test.ts:35·84` | `{ name: "Author B", s2AuthorId: "s2b", citationCount: 500 }` → `{ name: "Author B", slug: "author-b", s2AuthorId: "s2b", citationCount: 500 }` |
| `tests/graph/top-authors.test.ts:59` | `{ name: "Author A", citationCount: 800 }` → `{ name: "Author A", slug: "author-a", citationCount: 800 }` |
| `tests/graph/top-authors.test.ts:60` | `{ name: "Author B", citationCount: 200 }` → `{ name: "Author B", slug: "author-b", citationCount: 200 }` |
| `tests/graph/top-authors.test.ts:117` | `{ name: "Unknown Author" }` → `{ name: "Unknown Author", slug: "unknown-author" }` |
| `tests/graph/top-authors.test.ts:129` | `{ name: "H-Index Author", hIndex: 42, citationCount: 9999 }` → `{ name: "H-Index Author", slug: "h-index-author", hIndex: 42, citationCount: 9999 }` |

```bash
grep -rn "insert(authors).values(" tests/ src/ | grep -v "slug"   # 기대: 0줄(src/ingest/authors.ts의 두 insert는 newAuthorValues 스프레드라 'slug' 문자열이 없다 — 그 2줄만 남으면 정상)
npx vitest run tests/citations tests/corpus tests/ingest tests/graph   # 기대: 전량 초록
```

- [ ] **Step 12: tests/classify/entity-kind-tables.test.ts 신설 + tsc 0 + 전량 스위트 + 커밋 A**

`tests/classify/entity-kind-tables.test.ts` 신설:

```ts
/**
 * kind 디스패치 — author 항목(저자 사이클 §3.4·§6·§10 표). 표의 전수성은 tsc(`satisfies Record<EntityKind>`)가
 * 잡고, 여기는 author 칸의 **값**(어느 테이블·없는 컬럼·스케줄·도구 정책)을 런타임에서 핀한다.
 */
import { describe, it, expect } from "vitest";
import {
  ENTITY_KINDS, ENTITY_KIND_TABLES, ENTITY_NOT_FOUND, ENRICH_SCHEDULE, PASS_D_ALLOWED_TOOLS, isPeriodicKind,
} from "@/classify/entity-kind-tables";
import { authors, paperAuthors } from "@/db/schema";
import { parsePassDOutput } from "@/notes/types";

describe("ENTITY_KIND_TABLES.author", () => {
  it("ENTITY_KINDS는 enum 선언 순이고 author가 마지막이다(합류 순서 계약)", () => {
    expect([...ENTITY_KINDS]).toEqual(["method", "task", "benchmark", "author"]);
  });

  it("실물 authors · 링크 paper_authors(quotes 없음 = null) · CWC 원천 없음 · aliases 실재", () => {
    const d = ENTITY_KIND_TABLES.author;
    expect(d.entity.table).toBe(authors);
    expect(d.entity.slug).toBe(authors.slug);
    expect(d.entity.name).toBe(authors.name);
    expect(d.link.table).toBe(paperAuthors);
    expect(d.link.paperId).toBe(paperAuthors.paperId);
    expect(d.link.entityId).toBe(paperAuthors.authorId);
    expect(d.link.quotes).toBeNull();
    expect(d.cwcDescription).toBeNull();
    expect(d.aliases).toBe(authors.aliases);
  });

  it("ENRICH_SCHEDULE: author만 on_demand — isPeriodicKind가 author를 거른다", () => {
    expect(ENRICH_SCHEDULE.author).toBe("on_demand");
    expect(ENTITY_KINDS.filter(isPeriodicKind)).toEqual(["method", "task", "benchmark"]);
  });

  it("Pass D 도구 정책 undefined(도달 불가) · 부재 메시지", () => {
    expect(PASS_D_ALLOWED_TOOLS.author).toBeUndefined();
    expect(ENTITY_NOT_FOUND.author).toBe("해당 저자가 없습니다");
  });

  it("parsePassDOutput(raw, 'author')는 links·hfId를 읽지 않는다 — D 경로 없음의 부정 단언(§6)", () => {
    const raw = JSON.stringify({
      definition: { text: "누구", reason: "근거" },
      links: [{ kind: "homepage", url: "https://example.org", reason: "r" }], hfId: "x/y",
    });
    const out = parsePassDOutput(raw, "author");
    expect(out.links).toBeNull();
    expect(out.hfId).toBeNull();
    expect(out.definition).toEqual({ text: "누구", reason: "근거" });
  });
});
```

```bash
npx vitest run tests/classify/entity-kind-tables.test.ts   # 기대: 5건 초록
npx tsc --noEmit                                            # 기대: 0(Step 4의 빨강 전부 해소)
npx vitest run 2>&1 | tail -8                               # 기대: 초록, N0 + 신규(enrich-excerpts 1·prompts 1·entity-labels 3·sections-view 1·feed 1·authors 5·kind-tables 5 = 17)
git add src/db/schema.ts drizzle/0045_author_entity.sql drizzle/meta/0045_snapshot.json drizzle/meta/_journal.json \
  src/classify/entity-kind-tables.ts src/classify/enrich-excerpts.ts src/app/entity-kind-ui.ts src/notes/prompts.ts \
  src/app/entity-labels.ts src/app/entity-sections-view.tsx src/app/status/entity-feed.tsx src/app/benchmarks/link-cards.tsx \
  src/ingest/authors.ts \
  tests/ingest/authors.test.ts tests/citations/build.test.ts tests/corpus/delete-paper.test.ts tests/ingest/harvest.test.ts \
  tests/graph/query2.test.ts tests/graph/top-authors.test.ts tests/classify/entity-kind-tables.test.ts tests/home/entity-labels.test.ts \
  tests/home/entity-sections-view-render.test.tsx tests/home/entity-feed-render.test.tsx tests/notes/prompts.test.ts \
  tests/classify/enrich-excerpts.test.ts
git status --short | grep "^[MA] "     # 기대: 위 경로만 스테이지 — 타 세션 파일(M 만·스테이지 안 됨)·미추적은 없어야 한다
git commit -m "feat: T1-a 저자 kind — schema(authors 프로필·정체성 층·author_identity_revisions·enum 2곳)·0045 마이그레이션(slug 백필, 미적용)·kind 디스패치 author·SECTION_LABEL_BY_KIND·authorSlug (저자 사이클 §3·§9·§10)

- 체크리스트 tsc 7자리 실측: entity-kind-tables 3·entity-kind-ui 2·prompts 2 + authors.slug NOT NULL이 ingest/authors.ts insert 2곳·테스트 6파일 19곳을 잡음
- quotes 좌표 null 완화(paper_authors에 quotes 없음)·loadLinkQuotes 빈 맵 즉답
- authorSlug·insert 2곳 slug 부여는 T2 계약에서 T1이 선취(tsc 완료 조건) — T2는 alias 조회만

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

- [ ] **Step 13: ENRICH_SCHEDULE 필터 계약 테스트 선작성(빨강) (스펙 §6·§11 (1))**

`tests/classify/enrich-targets.test.ts:11-14` schema import에 `authors, paperAuthors` 추가, `:16-19`를 교체:

```ts
import {
  selectEnrichTargets, selectEnrichTargetsWithStats, rankEnrichTargets, type EnrichTarget,
} from "@/classify/enrich-targets";
import type { PeriodicKind } from "@/classify/entity-kind-tables";
import type { EntityKind, SectionKey, SectionRow } from "@/classify/entity-description";
```

`:559`의 `const mk = (kind: EntityKind, slug: string, newCount: number): EnrichTarget => ({` → `const mk = (kind: PeriodicKind, slug: string, newCount: number): EnrichTarget => ({` (EnrichTarget.kind가 좁혀진 뒤에도 컴파일되게 — 이 순수 팩토리는 author를 만들 수 없어야 맞다).

`seedBenchmark` 함수 뒤(`:96` 뒤)에 시드 추가:

```ts
/**
 * 저자 하나 + 서재 논문 n편(노트 포함·position 0). 네 번째 kind 'author'는 Pass D **후보가 아니어야** 한다
 * (ENRICH_SCHEDULE.author = on_demand — 저자 사이클 §6·결정 5). 이 시드는 그 부정 단언 전용이다: 링크∧노트가
 * 있어 게이트 술어로는 완전히 후보 자격을 갖춘 저자를 심고, 그래도 0건임을 본다.
 */
async function seedAuthor(db: TestDb, slug: string, paperCount: number) {
  const [a] = await db.insert(authors).values({ name: slug, slug, s2AuthorId: `s2-${slug}` }).returning();
  const seq = ++seedSeq;
  const paperIds: string[] = [];
  for (let i = 0; i < paperCount; i++) {
    const id = fixedPaperId(seq, paperCount - 1 - i);
    await db.insert(papers).values({ id, title: `${slug}-p${i}` });
    await seedNote(db, id);
    await db.insert(paperAuthors).values({ paperId: id, authorId: a.id, position: 0 });
    paperIds.push(id);
  }
  return { id: a.id, slug, paperIds };
}
```

`describe("selectEnrichTargets — benchmark(세 번째 갈래)", …)` 블록 **뒤**에 추가:

```ts
// ── author — 네 번째 kind는 Pass D 후보가 **아니다**(저자 사이클 §6 · ENRICH_SCHEDULE on_demand) ─────────
// 게이트가 ENTITY_KINDS를 전수 순회하므로 enum에 author를 넣는 순간 주간 Pass D에 자동 편입된다 — 결정 5
// (LLM 프로필 갱신은 버튼만)의 위반이 기본 상태다. `.filter(isPeriodicKind)` 한 줄이 그 편입을 막고, 여기가
// 그 줄의 유일한 런타임 감시자다(타입 쪽 감시자는 candidatesOfKind의 PeriodicKind 인자 — 필터를 지우면 tsc도
// 같이 빨갛다). 시드는 일부러 "게이트 술어로는 완전한 후보"(링크∧노트 3편·절 없음·이력 없음)로 만든다.
describe("selectEnrichTargets — author kind는 Pass D 경로가 없다(ENRICH_SCHEDULE)", () => {
  it("링크∧노트 3편·절 없음·이력 없음인 저자가 0건이다", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, "ilya-sutskever", 3);
    expect(a.paperIds).toHaveLength(3); // 시드 전제 — 술어상 후보 자격이 있다
    expect(await selectEnrichTargets(db, 10)).toEqual([]);
  });

  it("주기 kind는 그대로 후보다 — 필터가 author만 걷어낸다(과잉 필터 부정)", async () => {
    const db = await createTestDb();
    await seedAuthor(db, "a-1", 3);
    const m = await seedMethod(db, "m-1", 1);
    const out = await selectEnrichTargets(db, 10);
    expect(out.map((x) => [x.kind, x.slug])).toEqual([["method", "m-1"]]);
    expect(out[0].id).toBe(m.id);
  });

  it("author의 기준선 오염도 세지 않는다 — D 게이트 밖의 kind는 카운터 밖이다", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, "a-1", 3); // 노트는 now에 생긴다
    // 노트보다 앞선 시각의 author LLM 이력(현행 버전·링크 전량) — author가 주기 kind였다면 후보 0·오염 3인 시드
    await llmReview(db, "author", a.id, a.paperIds, { at: new Date("2020-01-01T00:00:00Z") });
    const stats = await selectEnrichTargetsWithStats(db, 10);
    expect(stats.targets).toEqual([]);
    expect(stats.baselinePolluted).toBe(0);
  });
});
```

`tests/ops/status-data.test.ts:6-9` schema import에 `authors, paperAuthors` 추가하고, `it("기준선 오염 논문 수를 D 대기와 같은 스캔으로 센다", …)` 블록 **뒤**에 추가:

```ts
  // 저자 사이클 §6·§11 (1) — /status의 "개념 보강 대기"·오염 카운터에 author가 섞이지 않는다(ENRICH_SCHEDULE
  // on_demand). 계산은 K의 selectEnrichTargetsWithStats 한 곳이라 여기는 노출 경로의 핀이다.
  it("author kind는 개념 보강 대기(notesPendingD)·오염 카운터에 세지 않는다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(authors).values({ name: "A", slug: "a", s2AuthorId: "s2-a" }).returning();
    const P = "dddddddd-dddd-dddd-dddd-dddddddddddd";
    await db.insert(papers).values({ id: P, title: "저자 논문", status: "ready" });
    await seedMinimalNote(db, P);
    await db.insert(paperAuthors).values({ paperId: P, authorId: a.id, position: 0 });

    const data = await loadStatusData(db);
    expect(data.queue.notesPendingD).toBe(0);
    expect(data.queue.baselinePolluted).toBe(0);
  });
```

```bash
npx vitest run tests/classify/enrich-targets.test.ts tests/ops/status-data.test.ts
# 기대: 빨강 4건 — 3건(author가 후보로 나온다: [["author","ilya-sutskever"]] / 오염 3) + status-data 1건(notesPendingD 1)
```

- [ ] **Step 14: enrich-targets.ts — ENTITY_KINDS.filter(isPeriodicKind) + EnrichTarget.kind: PeriodicKind (스펙 §6) → 초록**

`src/classify/enrich-targets.ts:33`을 교체:

```ts
import { ENTITY_KINDS, isPeriodicKind, type PeriodicKind } from "./entity-kind-tables";
import { ENTITY_KIND_TABLES } from "./entity-kind-tables";
```

`:35-36`을 교체:

```ts
export type EnrichTarget = {
  /**
   * Pass D가 **주기 보강하는** kind만(PeriodicKind — entity-kind-tables.ts ENRICH_SCHEDULE 파생). EntityKind가
   * 아닌 이유: author(on_demand)를 Pass D 경로(buildPassDPrompt·runPassD·ingestPassD·collectEnrichExcerpts)에
   * 넘기는 코드가 **tsc에서** 빨개져야 한다(저자 사이클 §6 — 결정 5의 컴파일 강제판).
   */
  kind: PeriodicKind;
```

`:311`을 `async function candidatesOfKind(db: Db, kind: PeriodicKind): Promise<KindCandidates> {`로.

`:372-382`를 교체:

```ts
export async function selectEnrichTargetsWithStats(db: Db, limit: number): Promise<EnrichTargetStats> {
  // kind 하드코딩이 아니라 ENTITY_KINDS 순회다(E-Task 1 — 하드코딩 시절에는 새 kind를 여기 빠뜨리면
  // 그 kind가 **영영 미보강**인데 아무 신호가 없었다). 단 **전수가 아니라 주기 kind만**이다(저자 사이클 §6):
  // enum에 kind가 늘면 자동 편입되는 기본 상태가 author(LLM 프로필은 버튼·V 검증기 — 결정 5)에서는 곧 위반이라,
  // ENRICH_SCHEDULE이 kind마다 답하고 여기서 거른다. 이 필터를 지우면 candidatesOfKind(kind: PeriodicKind)가
  // EntityKind를 못 받아 tsc 빨강 + 계약 테스트("author kind는 Pass D 경로가 없다") 빨강.
  // 합류 순서는 배열 순서(method → task → benchmark) — 기존 하드코딩과 동일하고, rankEnrichTargets가
  // 어차피 전체를 다시 정렬하므로 순서 의존은 타이브레이크의 결정론뿐이다.
  const perKind = await Promise.all(ENTITY_KINDS.filter(isPeriodicKind).map((kind) => candidatesOfKind(db, kind)));
  return {
    targets: rankEnrichTargets(perKind.flatMap((k) => k.targets), limit),
    baselinePolluted: new Set(perKind.flatMap((k) => [...k.polluted])).size,
  };
}
```

```bash
npx tsc --noEmit                                                                  # 기대: 0
npx vitest run tests/classify/enrich-targets.test.ts tests/ops/status-data.test.ts tests/notes   # 기대: 전량 초록(D 러너·인입·프롬프트 테스트가 PeriodicKind 좁힘에도 그대로)
```

- [ ] **Step 15: 컴파일 실험 — 임시 5번째 kind 스텁 → tsc 9자리 실측 → 제거 (스펙 §11 (2))**

`src/db/schema.ts`의 두 enum(entitySections·entityRevisions)을 각각 `["method", "task", "benchmark", "author", "institution"]`으로 임시 변경한 뒤:

```bash
npx tsc --noEmit 2>&1 | grep "error TS" | sed -E 's/\([0-9,]+\)//' | sort | uniq -c
```

기대 정의 자리 **9**(기록 — 커밋 B 메시지 본문에 그대로 붙인다): `src/classify/entity-kind-tables.ts` 4(ENTITY_KIND_TABLES satisfies·ENTITY_NOT_FOUND·PASS_D_ALLOWED_TOOLS·**ENRICH_SCHEDULE satisfies**) · `src/app/entity-kind-ui.ts` 2(ENTITY_PAGE_HREF·ENTITY_MARKDOWN) · `src/notes/prompts.ts` 2(PASS_D_NOUN·PASS_D_SECTION_LABELS) · `src/app/entity-labels.ts` 1(**SECTION_LABEL_BY_KIND**). PeriodicKind 파생 타입(`(typeof ENRICH_SCHEDULE)[K]` 인덱싱)의 부수 오류가 같은 파일에 1줄 더 뜰 수 있다 — 같은 자리(ENRICH_SCHEDULE)로 센다. 그 밖의 파일이 빨갛다면 **그 자리도 기록**(체크리스트 갱신 재료 — T8).

```bash
git checkout -- src/db/schema.ts        # 임시 kind 제거(커밋 A 상태로 복원)
git diff --exit-code -- src/db/schema.ts # 기대: 무출력·종료 0
npx tsc --noEmit                         # 기대: 0
```

- [ ] **Step 16: 커밋 B**

```bash
npx vitest run 2>&1 | tail -8   # 기대: 전량 초록 — N0 + 21(커밋 A 17 + author 필터 3 + status 1)
git add src/classify/enrich-targets.ts tests/classify/enrich-targets.test.ts tests/ops/status-data.test.ts
git commit -m "feat: T1-b ENRICH_SCHEDULE — author를 Pass D에서 tsc로 제외(PeriodicKind 좁힘·필터)·컴파일 실험 9자리 실측 (저자 사이클 §6·§11)

컴파일 실험(임시 5번째 kind 'institution' → npx tsc --noEmit):
<Step 15의 uniq -c 출력을 여기 그대로 붙인다>
→ 정의 자리 9 = entity-kind-tables 4(TABLES·NOT_FOUND·ALLOWED_TOOLS·ENRICH_SCHEDULE)·entity-kind-ui 2·prompts 2·entity-labels 1(SECTION_LABEL_BY_KIND). 체크리스트 7→9(T8이 ARCHITECTURE §2에 기록).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

- [ ] **Step 17: 뮤턴트 킬 2건 실측(커밋 후 — 복원은 git checkout)**

① 필터 제거: `src/classify/enrich-targets.ts`의 `ENTITY_KINDS.filter(isPeriodicKind).map(` → `ENTITY_KINDS.map(`.

```bash
npx tsc --noEmit 2>&1 | grep "enrich-targets"      # 기대: TS2345 1건(EntityKind → PeriodicKind 불일치) — 타입 감시자
npx vitest run tests/classify/enrich-targets.test.ts tests/ops/status-data.test.ts 2>&1 | grep -E "✓|×|failed|passed" | tail -6
# 기대: 정확히 4건 빨강("author kind는 Pass D 경로가 없다" 3건 + status-data author 1건), 나머지 초록
git checkout -- src/classify/enrich-targets.ts
git diff --exit-code -- src/classify/enrich-targets.ts    # 기대: 종료 0
```

② historyRow kind 고정: `src/app/entity-sections-view.tsx`의 `{SECTION_LABEL_BY_KIND[kind][r.sectionKey]}` → `{SECTION_LABEL_BY_KIND.method[r.sectionKey]}`, `{SECTION_LABEL_BY_KIND[kind].usage}` → `{SECTION_LABEL_BY_KIND.method.usage}`.

```bash
npx vitest run tests/home/entity-sections-view-render.test.tsx 2>&1 | grep -E "×|failed|passed" | tail -4
# 기대: "kind=author" 1건만 빨강
git checkout -- src/app/entity-sections-view.tsx
git diff --exit-code -- src/app/entity-sections-view.tsx src/classify/enrich-targets.ts   # 기대: 종료 0
```

- [ ] **Step 18: 최종 검증·보고**

```bash
npx tsc --noEmit                 # 0
npx vitest run 2>&1 | tail -8    # 전량 초록(N0 + 21)
git log --oneline -3             # T1-a·T1-b 두 커밋
git status --short               # 타 세션 파일의 M·미추적만 남아 있어야 한다(T1 파일 0)
```

보고에 적을 것: Step 4 실측(4번째 kind가 잡은 자리) · Step 15 실측(9자리 원문) · 뮤턴트 2건 결과 · **미적용 마이그레이션 `drizzle/0045_author_entity.sql`의 존재와 "코디네이터 적용" 주의** · T2 인계(authorSlug·insert 2곳은 완료 — T2는 byS2/name alias 조회 확장만) · T7 인계(`benchmarks/link-cards.tsx` 주석 1줄 갱신됨·entity-feed 설명문 "개념·분야·벤치마크 페이지의"는 무변 — 저자 문구는 T7/T8 판단).

---

### T2: C 위탁 — S2 저자 논문 API·author-snapshot 순수 함수·resolveAuthor 별칭 승계·slug 부여·harvestAuthorProfiles (스펙 §8 전체·§3.1 C 층·§11 (3)(12)(17) — C)

> **구현자 제약(재게시)**: `claude -p` 금지 · 실DB 쓰기 금지(테스트는 PGlite `createTestDb`만) · 마이그레이션 적용 금지(T1이 생성한 `drizzle/0045_*.sql`은 건드리지 않는다) · dev 서버 재시작 금지 · 미추적 `.claude/`·`storage/`·`output/` 커밋 금지 · 실 네트워크 금지(S2 호출은 전부 `vi.stubGlobal("fetch", …)`·deps 스텁) · 작업 트리의 다른 세션 변경 파일(`src/review/`·`src/app/inbox/inbox-filter.ts`·`src/app/api/palette/route.ts`·`src/app/graph/graph3-client.tsx`·`src/app/home/revisit-quote.tsx`·`src/app/inbox/*`·`src/app/nav-back.ts`·`src/app/papers/[id]/reader-shell.tsx`·`src/app/terms.ts`·`package.json`·`docs/ARCHITECTURE.md`의 기존 diff)에 손대지 말고 `git add`는 아래 명시한 경로만 지정한다.

**전제(T1 완료 후 시작 — 이 태스크는 T1의 다음 심볼을 소비한다)**: `src/db/schema.ts`의 `authors.slug`(text NOT NULL UNIQUE)·`authors.s2IdAliases`(jsonb string[] NOT NULL DEFAULT [])·`authors.s2Affiliations`·`authors.s2Homepage`·`authors.profileSnapshot`(jsonb `AuthorProfileSnapshot | null`) 컬럼과 `export type AuthorPaperSnap`·`export type AuthorProfileSnapshot`·`export const AUTHOR_ENTITY_MIN_PAPERS = 3`. T1이 없으면 Step 1의 `tsc`에서 즉시 드러난다.

**스펙 대응**: §8.1(S2 API 2함수·AuthorDetails +2) → Step 2-3 · §8.4(diff)·§8.2 pickAuthorSnapshot → Step 4-6 · §8.3(재수확 생존 — 리스크 1위) → Step 7-9(slug 런타임 부여는 T1이 선취) · §8.2 harvestAuthorProfiles·조립 → Step 10-13 · §11 (3)(12)(17) 테스트 전량.

**의식적 결정 3건(코드 실측 근거)**:
1. `harvestTopAuthors`(harvest.ts:97-131)는 **제거·대체**한다 — 소비처가 weekly-steps.ts:82·route.ts:28·tests/api/harvest-route.test.ts:26·62·163 셋뿐(grep 실측, scripts/ 0)이고, 대상 집합 Top ∪ 3편+가 Top을 포함하므로 흡수가 곧 대체다. `weekly-handler.ts:57`의 `{ updated: await steps.authors() }`·job-runs.ts:15-20 `toSummary({value})`·:156 `pick("value")`는 반환이 number로 유지되므로 무변.
2. `/api/harvest {authors:true}` 응답 키 `topAuthorsUpdated`(route.ts:29)는 소비처 0(grep 실측)이라 `authorsUpdated`로 개명한다(Top 한정이 아니게 된 사실을 이름이 말하게).
3. 스펙 §8.2의 셋째 버킷 "`author_fetched_at IS NULL` ∧ s2 보유 ∧ 3편+"는 둘째 버킷 "3편+ ∧ s2 보유"의 **부분집합**이다(교정은 s2_author_id를 바꿀 뿐 paper_authors 편수는 불변) — 코드는 두 버킷(Top ∪ 3편+)만 두고 주석에 이 사실을 기록하며, 테스트는 "교정 직후(author_fetched_at null) 3편+ 저자가 포함된다"를 별도 단언으로 남긴다.

**Files:**
- Create `src/ingest/author-snapshot.ts` · `tests/ingest/author-snapshot.test.ts`
- Modify `src/ingest/semantic-scholar.ts`(:185-196 AuthorDetails·s2AuthorDetails, :196 뒤 s2AuthorPapers·toAuthorPaperSnap 추가) · `src/ingest/authors.ts`(전체 재작성 — :1 import·:7-40) · `src/ingest/harvest.ts`(:1-2 import·:7·:95-131 교체) · `src/ops/weekly-steps.ts`(:14-15·:39-40·:82) · `src/app/api/harvest/route.ts`(:3·:8·:15·:27-30)
- Test Modify `tests/ingest/semantic-scholar.test.ts`(말미 절 추가) · `tests/ingest/authors.test.ts`(말미 절 추가) · `tests/ingest/harvest.test.ts`(:7-10 import·말미 절 2개 추가) · `tests/api/harvest-route.test.ts`(:26·:62·:159-167)

---

- [ ] **Step 1: 전제 확인(T1 결과 위에서 시작)**

```powershell
npx tsc --noEmit
npx vitest run tests/ingest/authors.test.ts tests/ingest/harvest.test.ts tests/api/harvest-route.test.ts
```
기대: tsc 0 · 세 파일 초록. 빨강이면(예: `authors.slug` NOT NULL 도입으로 기존 `db.insert(authors).values({ name })`이 tsc/런타임에서 깨짐 — tests 6파일 19곳 실측) T1 미완이므로 코디네이터에게 보고하고 진행하지 않는다.

- [ ] **Step 2: 실패 테스트 — S2 저자 API(§8.1)** — `tests/ingest/semantic-scholar.test.ts` 말미(:225 뒤)에 추가. import 줄(:2-10)에 `s2AuthorDetails, s2AuthorPapers, toAuthorPaperSnap` 세 이름을 더한다.

```typescript
describe("s2AuthorDetails — fields 확장(§8.1: affiliations·homepage = 기관 씨앗 2층)", () => {
  it("affiliations·homepage를 fields에 싣고 매핑한다(문자열 아닌 항목은 버림)", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      authorId: "A1", hIndex: 74, paperCount: 120, citationCount: 300000,
      affiliations: ["OpenAI", 7, null, "Google"], homepage: "https://example.org/ilya",
    })));
    vi.stubGlobal("fetch", fetchMock);
    const d = await s2AuthorDetails("A1");
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toContain("/author/A1?fields=hIndex,paperCount,citationCount,affiliations,homepage");
    expect(d).toEqual({
      hIndex: 74, paperCount: 120, citationCount: 300000,
      affiliations: ["OpenAI", "Google"], homepage: "https://example.org/ilya",
    });
  });
  it("affiliations·homepage 부재 시 []·null — 404면 null", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ authorId: "A1" }))));
    expect(await s2AuthorDetails("A1")).toEqual({
      hIndex: null, paperCount: null, citationCount: null, affiliations: [], homepage: null,
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nf", { status: 404 })));
    expect(await s2AuthorDetails("A1")).toBeNull();
  });
});

describe("toAuthorPaperSnap — 저자 논문 1건 순수 매핑(§8.1 — toReferenceItem 관례)", () => {
  it("paperId·title 필수, 나머지는 null 안전·arxivId는 externalIds.ArXiv", () => {
    expect(toAuthorPaperSnap({
      paperId: "p1", title: "T1", year: 2024, venue: "NeurIPS", citationCount: 12,
      externalIds: { ArXiv: "2401.00001", DOI: "10.1/x" },
    })).toEqual({ s2Id: "p1", arxivId: "2401.00001", title: "T1", year: 2024, venue: "NeurIPS", citationCount: 12 });
    expect(toAuthorPaperSnap({ paperId: "p2", title: "T2", year: "2024", venue: "", citationCount: "9" }))
      .toEqual({ s2Id: "p2", arxivId: null, title: "T2", year: null, venue: null, citationCount: null });
  });
  it("paperId 또는 title이 없으면 null(던지지 않는다)", () => {
    expect(toAuthorPaperSnap({ title: "T" })).toBeNull();
    expect(toAuthorPaperSnap({ paperId: "p" })).toBeNull();
    expect(toAuthorPaperSnap(null)).toBeNull();
  });
});

describe("s2AuthorPapers — 단일 페이지 limit=1000(§8.1 — s2References 관례)", () => {
  it("fields·limit을 싣고 항목을 매핑하며 매핑 실패 항목은 버린다 · truncated=false", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      data: [
        { paperId: "p1", title: "T1", year: 2024, venue: "ICLR", citationCount: 3, externalIds: {} },
        { title: "no id" },
      ],
    })));
    vi.stubGlobal("fetch", fetchMock);
    const got = await s2AuthorPapers("A1");
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toContain("/author/A1/papers?fields=paperId,title,year,venue,citationCount,externalIds&limit=1000");
    expect(got.items).toEqual([{ s2Id: "p1", arxivId: null, title: "T1", year: 2024, venue: "ICLR", citationCount: 3 }]);
    expect(got.truncated).toBe(false);
  });
  it("응답 길이가 정확히 1000이면 truncated=true(꼬리가 잘렸을 수 있다 — 겹침 판정 불가의 근거)", async () => {
    const data = Array.from({ length: 1000 }, (_, i) => ({ paperId: `p${i}`, title: `T${i}` }));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data }))));
    const got = await s2AuthorPapers("A1");
    expect(got.items).toHaveLength(1000);
    expect(got.truncated).toBe(true);
  });
  it("404면 빈 목록·truncated=false", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nf", { status: 404 })));
    expect(await s2AuthorPapers("A1")).toEqual({ items: [], truncated: false });
  });
});
```

```powershell
npx vitest run tests/ingest/semantic-scholar.test.ts
```
기대: 빨강(`s2AuthorPapers`·`toAuthorPaperSnap` 미존재 import 오류 + affiliations 단언 실패).

- [ ] **Step 3: 구현 — `src/ingest/semantic-scholar.ts` :185-196 블록을 아래로 교체**(`s2Get`은 :99 비export 그대로 사용 · `AuthorPaperSnap` 타입은 T1 schema에서 수입)

```typescript
import type { AuthorPaperSnap } from "@/db/schema"; // 파일 머리(:1 위)에 추가 — 이 파일의 유일한 schema 의존(타입만)

// (…기존 :1-184 불변…)

/** 저자 상세(§2.2 지표) + 기관 씨앗 2층(저자 스펙 §3.1): affiliations·homepage는 S2가 주는 결정론
 * 값이라 LLM 소속(current_affiliation, 1층)·논문별 소속(paper_authors.affiliation, 3층)과 provenance가
 * 다르다 — 컬럼도 s2_ 접두로 분리 저장한다. 트립와이어: fields 목록과 아래 매핑 키가 함께 바뀌어야 한다. */
export type AuthorDetails = {
  hIndex: number | null;
  paperCount: number | null;
  citationCount: number | null;
  affiliations: string[];
  homepage: string | null;
};

export async function s2AuthorDetails(authorId: string): Promise<AuthorDetails | null> {
  const raw = await s2Get(`/author/${authorId}?fields=hIndex,paperCount,citationCount,affiliations,homepage`);
  return raw
    ? {
        hIndex: raw.hIndex ?? null,
        paperCount: raw.paperCount ?? null,
        citationCount: raw.citationCount ?? null,
        affiliations: Array.isArray(raw.affiliations) ? raw.affiliations.filter((x: unknown): x is string => typeof x === "string") : [],
        homepage: typeof raw.homepage === "string" && raw.homepage ? raw.homepage : null,
      }
    : null;
}

/** 저자 논문 1건 매핑 — s2AuthorPapers가 사용, 테스트는 이 순수 함수를 직접 찌른다(toReferenceItem 관례).
 * paperId·title 없으면 null(스냅샷 표에 제목 없는 행을 두지 않는다). */
export function toAuthorPaperSnap(raw: unknown): AuthorPaperSnap | null {
  const r = raw as any;
  if (!r?.paperId || !r?.title) return null;
  return {
    s2Id: r.paperId,
    arxivId: r.externalIds?.ArXiv ?? null,
    title: r.title,
    year: typeof r.year === "number" ? r.year : null,
    venue: r.venue || null,
    citationCount: typeof r.citationCount === "number" ? r.citationCount : null,
  };
}

/** 저자의 전체 논문 목록 — 저자 스펙 §8.1. limit=1000 단일 페이지(s2References 관례·페이지네이션 없음).
 * truncated = 응답 길이 == 1000: 꼬리가 잘렸을 수 있다는 신호 — 검증기의 겹침 판정(local-evidence)이
 * "판정 불가"로 읽고, 교정 사전 확인 (iii)이 이 값을 본다. 1000을 바꾸면 두 자리(경로·비교)를 함께. */
export async function s2AuthorPapers(authorId: string): Promise<{ items: AuthorPaperSnap[]; truncated: boolean }> {
  const raw = await s2Get(
    `/author/${authorId}/papers?fields=paperId,title,year,venue,citationCount,externalIds&limit=1000`,
  );
  const data: unknown[] = raw?.data ?? [];
  const items = data.map(toAuthorPaperSnap).filter((p): p is AuthorPaperSnap => p !== null);
  return { items, truncated: data.length === 1000 };
}
```

```powershell
npx vitest run tests/ingest/semantic-scholar.test.ts
```
기대: 초록(기존 절 포함 전량).

- [ ] **Step 4: 실패 테스트 — author-snapshot 순수 함수(§8.2 pick·§8.4 diff)** — Create `tests/ingest/author-snapshot.test.ts`

```typescript
import { describe, it, expect } from "vitest";
import type { AuthorPaperSnap, AuthorProfileSnapshot } from "@/db/schema";
import type { AuthorDetails } from "@/ingest/semantic-scholar";
import { pickAuthorSnapshot, diffAuthorSnapshots, formatSnapshotDiff } from "@/ingest/author-snapshot";

const NOW = new Date("2026-09-11T00:00:00Z");
const DETAILS: AuthorDetails = { hIndex: 10, paperCount: 50, citationCount: 1000, affiliations: ["X"], homepage: null };
const snap = (over: Partial<AuthorPaperSnap> & { s2Id: string }): AuthorPaperSnap => ({
  arxivId: null, title: `title-${over.s2Id}`, year: 2020, venue: null, citationCount: 0, ...over,
});

describe("pickAuthorSnapshot — 상위 10·최근 2년 ≤30·겹침 양쪽(§8.2, 결정 4)", () => {
  it("topCited = citationCount desc → year desc → title asc 상위 10 · null 인용은 꼬리", () => {
    const items = [
      ...Array.from({ length: 11 }, (_, i) => snap({ s2Id: `c${i}`, citationCount: i, year: 2010 })),
      snap({ s2Id: "tie-old", citationCount: 5, year: 2009, title: "a" }),
      snap({ s2Id: "tie-new", citationCount: 5, year: 2011, title: "b" }),
      snap({ s2Id: "nullcc", citationCount: null, year: 2010 }),
    ];
    const s = pickAuthorSnapshot(items, false, DETAILS, NOW);
    expect(s.topCited).toHaveLength(10);
    expect(s.topCited[0].s2Id).toBe("c10");
    // 동률 5: year desc가 먼저(tie-new 2011 > c5 2010 > tie-old 2009)
    const fives = s.topCited.filter((p) => p.citationCount === 5).map((p) => p.s2Id);
    expect(fives).toEqual(["tie-new", "c5", "tie-old"]);
    expect(s.topCited.find((p) => p.s2Id === "nullcc")).toBeUndefined();
  });
  it("recent = year ≥ now.year−1 만 · year desc → citationCount desc · 상한 30 · year null 제외", () => {
    const items = [
      ...Array.from({ length: 31 }, (_, i) => snap({ s2Id: `r${i}`, year: 2026, citationCount: i })),
      snap({ s2Id: "last-year", year: 2025, citationCount: 999 }),
      snap({ s2Id: "too-old", year: 2024, citationCount: 9999 }),
      snap({ s2Id: "no-year", year: null, citationCount: 9999 }),
    ];
    const s = pickAuthorSnapshot(items, false, DETAILS, NOW);
    expect(s.recent).toHaveLength(30);
    expect(s.recent[0].s2Id).toBe("r30"); // 2026 안에서 인용 desc
    expect(s.recent.map((p) => p.s2Id)).not.toContain("last-year"); // 2026 31편이 30 상한을 먹는다
    expect(s.recent.map((p) => p.s2Id)).not.toContain("too-old");
    expect(s.recent.map((p) => p.s2Id)).not.toContain("no-year");
    // 2026 편수를 줄이면 2025가 들어온다(경계 = now.year − 1 포함)
    const s2 = pickAuthorSnapshot(items.slice(29), false, DETAILS, NOW);
    expect(s2.recent.map((p) => p.s2Id)).toContain("last-year");
    expect(s2.recent.map((p) => p.s2Id)).not.toContain("too-old");
  });
  it("겹치는 논문은 양쪽 표에 그대로 · fetchedAt ISO · truncated·지표 3 전달", () => {
    const items = [snap({ s2Id: "both", year: 2026, citationCount: 100 }), snap({ s2Id: "old", year: 2000, citationCount: 50 })];
    const s = pickAuthorSnapshot(items, true, DETAILS, NOW);
    expect(s.topCited.map((p) => p.s2Id)).toEqual(["both", "old"]);
    expect(s.recent.map((p) => p.s2Id)).toEqual(["both"]);
    expect(s.fetchedAt).toBe("2026-09-11T00:00:00.000Z");
    expect(s.truncated).toBe(true);
    expect([s.hIndex, s.paperCount, s.citationCount]).toEqual([10, 50, 1000]);
  });
});

function profile(over: Partial<AuthorProfileSnapshot>): AuthorProfileSnapshot {
  return { fetchedAt: "2026-01-01T00:00:00.000Z", hIndex: 10, paperCount: 50, citationCount: 1000, truncated: false, topCited: [], recent: [], ...over };
}

describe("diffAuthorSnapshots — 마지막 갱신 이후 달라진 것(§8.4)", () => {
  it("base null → firstTime·나머지 빈손", () => {
    expect(diffAuthorSnapshots(null, profile({}))).toEqual({
      firstTime: true, newPapers: [], citationDelta: null, hIndexDelta: null, paperCountDelta: null, enteredTop10: [],
    });
  });
  it("newPapers = latest(top∪recent) − base(top∪recent) s2Id 차집합(양쪽 표 중복 1회) · enteredTop10 = 상위 10 신규 제목", () => {
    const base = profile({ topCited: [snap({ s2Id: "a" })], recent: [snap({ s2Id: "b" })] });
    const latest = profile({
      topCited: [snap({ s2Id: "a" }), snap({ s2Id: "n1", title: "New One" })],
      recent: [snap({ s2Id: "n1", title: "New One" }), snap({ s2Id: "b" }), snap({ s2Id: "n2", title: "New Two" })],
    });
    const d = diffAuthorSnapshots(base, latest);
    expect(d.firstTime).toBe(false);
    expect(d.newPapers).toEqual([{ s2Id: "n1", title: "New One" }, { s2Id: "n2", title: "New Two" }]);
    expect(d.enteredTop10).toEqual(["New One"]);
  });
  it("지표 delta = latest − base · 어느 쪽이든 null이면 null", () => {
    const d = diffAuthorSnapshots(
      profile({ citationCount: 1000, hIndex: 10, paperCount: null }),
      profile({ citationCount: 1412, hIndex: 9, paperCount: 55 }),
    );
    expect([d.citationDelta, d.hIndexDelta, d.paperCountDelta]).toEqual([412, -1, null]);
  });
});

describe("formatSnapshotDiff — '신규 3편·인용 +412' 한 줄(변화 0이면 빈 문자열)", () => {
  it("항목을 '·'로 잇고 부호를 붙인다", () => {
    expect(formatSnapshotDiff({
      firstTime: false, newPapers: [{ s2Id: "1", title: "a" }, { s2Id: "2", title: "b" }, { s2Id: "3", title: "c" }],
      citationDelta: 412, hIndexDelta: 0, paperCountDelta: -2, enteredTop10: ["a"],
    })).toBe("신규 3편·인용 +412·논문 수 -2·상위 10 진입 1편");
  });
  it("변화 0 · firstTime → ''", () => {
    expect(formatSnapshotDiff({ firstTime: false, newPapers: [], citationDelta: 0, hIndexDelta: null, paperCountDelta: 0, enteredTop10: [] })).toBe("");
    expect(formatSnapshotDiff(diffAuthorSnapshots(null, profile({})))).toBe("");
  });
});
```

```powershell
npx vitest run tests/ingest/author-snapshot.test.ts
```
기대: 빨강(모듈 없음).

- [ ] **Step 5: 구현 — Create `src/ingest/author-snapshot.ts`(순수 — DB·네트워크 0)**

```typescript
/**
 * 저자 프로필 스냅샷(저자 스펙 §3.1 profile_snapshot·§8.2·§8.4) — 순수 함수 3개.
 * C 소유 파생 캐시(repo_stats 2점 창 선례): 주간 수확이 전량 교체하고, K(검증기)는 읽기만 한다.
 *   pickAuthorSnapshot  — S2 논문 목록 → 인용 상위 10·최근 2년 ≤30 두 표(겹침은 양쪽 — 결정 4).
 *   diffAuthorSnapshots — "마지막 LLM 갱신 이후" 달라진 것(base = profile_snapshot_at_refresh).
 *                         소비 2곳(refresh 프롬프트·페이지 한 줄)이 같은 base를 쓴다.
 *   formatSnapshotDiff  — 러너가 refresh 절 제안 reason 앞에 접두하는 결정론 요약("신규 3편·인용 +412").
 * 정렬 동률은 title 코드유닛 비교(localeCompare 아님 — 러너·페이지·테스트가 같은 순서를 본다).
 */
import type { AuthorPaperSnap, AuthorProfileSnapshot } from "@/db/schema";
import type { AuthorDetails } from "./semantic-scholar";

const TOP_CITED = 10;
const RECENT_MAX = 30;

function cmpTitle(a: AuthorPaperSnap, b: AuthorPaperSnap): number {
  return a.title < b.title ? -1 : a.title > b.title ? 1 : 0;
}
// null 지표는 꼬리(-1) — "값 없음"이 0편보다 앞서지 않는다.
const num = (n: number | null) => n ?? -1;

export function pickAuthorSnapshot(
  items: AuthorPaperSnap[],
  truncated: boolean,
  details: AuthorDetails,
  now: Date,
): AuthorProfileSnapshot {
  const topCited = [...items]
    .sort((a, b) => num(b.citationCount) - num(a.citationCount) || num(b.year) - num(a.year) || cmpTitle(a, b))
    .slice(0, TOP_CITED);
  const minYear = now.getFullYear() - 1; // "최근 2년" = 올해 + 작년(경계 포함)
  const recent = items
    .filter((p) => p.year != null && p.year >= minYear)
    .sort((a, b) => num(b.year) - num(a.year) || num(b.citationCount) - num(a.citationCount) || cmpTitle(a, b))
    .slice(0, RECENT_MAX);
  return {
    fetchedAt: now.toISOString(),
    hIndex: details.hIndex,
    paperCount: details.paperCount,
    citationCount: details.citationCount,
    truncated,
    topCited,
    recent,
  };
}

export type AuthorSnapshotDiff = {
  firstTime: boolean;
  newPapers: { s2Id: string; title: string }[];
  citationDelta: number | null;
  hIndexDelta: number | null;
  paperCountDelta: number | null;
  enteredTop10: string[]; // 상위 10에 새로 든 논문 제목
};

function delta(base: number | null, latest: number | null): number | null {
  return base == null || latest == null ? null : latest - base;
}

export function diffAuthorSnapshots(base: AuthorProfileSnapshot | null, latest: AuthorProfileSnapshot): AuthorSnapshotDiff {
  if (!base) {
    return { firstTime: true, newPapers: [], citationDelta: null, hIndexDelta: null, paperCountDelta: null, enteredTop10: [] };
  }
  const known = new Set([...base.topCited, ...base.recent].map((p) => p.s2Id));
  const seen = new Set<string>();
  const newPapers: { s2Id: string; title: string }[] = [];
  for (const p of [...latest.topCited, ...latest.recent]) {
    if (known.has(p.s2Id) || seen.has(p.s2Id)) continue; // 두 표에 겹친 논문은 1회
    seen.add(p.s2Id);
    newPapers.push({ s2Id: p.s2Id, title: p.title });
  }
  const baseTop = new Set(base.topCited.map((p) => p.s2Id));
  return {
    firstTime: false,
    newPapers,
    citationDelta: delta(base.citationCount, latest.citationCount),
    hIndexDelta: delta(base.hIndex, latest.hIndex),
    paperCountDelta: delta(base.paperCount, latest.paperCount),
    enteredTop10: latest.topCited.filter((p) => !baseTop.has(p.s2Id)).map((p) => p.title),
  };
}

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

/** 변화가 하나도 없거나 firstTime(비교 기준 없음)이면 "" — 호출자는 빈 문자열을 "접두 없음"으로 읽는다. */
export function formatSnapshotDiff(d: AuthorSnapshotDiff): string {
  if (d.firstTime) return "";
  const parts: string[] = [];
  if (d.newPapers.length) parts.push(`신규 ${d.newPapers.length}편`);
  if (d.citationDelta) parts.push(`인용 ${signed(d.citationDelta)}`);
  if (d.hIndexDelta) parts.push(`h ${signed(d.hIndexDelta)}`);
  if (d.paperCountDelta) parts.push(`논문 수 ${signed(d.paperCountDelta)}`);
  if (d.enteredTop10.length) parts.push(`상위 10 진입 ${d.enteredTop10.length}편`);
  return parts.join("·");
}
```

```powershell
npx vitest run tests/ingest/author-snapshot.test.ts tests/ingest/semantic-scholar.test.ts
```
기대: 초록.

- [ ] **Step 6: 무력화 1건 + 커밋 1** — `s2AuthorPapers`의 `data.length === 1000`을 `=== 999`로 바꾸고 `npx vitest run tests/ingest/semantic-scholar.test.ts` → "정확히 1000이면 truncated=true" 1건만 빨강 실측 → 복원 → `git diff --exit-code -- src/ tests/` 대신 `git diff -- src/ingest/semantic-scholar.ts`로 1000 복원 확인(이 시점 src/에는 의도한 변경이 있으므로 exit-code 검사는 커밋 뒤에 한다).

```powershell
npx tsc --noEmit
git add src/ingest/semantic-scholar.ts src/ingest/author-snapshot.ts tests/ingest/semantic-scholar.test.ts tests/ingest/author-snapshot.test.ts
git commit -m "feat: T2 — S2 저자 논문 API(s2AuthorPapers·toAuthorPaperSnap)·AuthorDetails 소속/홈페이지·author-snapshot 순수 함수 3종(스펙 §8.1·§8.4)"
```

- [ ] **Step 7: 실패 테스트 — resolveAuthor 별칭 승계 계약 3건(§8.3·§11 (3))** — `tests/ingest/authors.test.ts` **말미**(T1 Step 10이 만든 파일 — 마지막 `describe("0045 slug 백필 SQL …")` 뒤)에 아래 describe 하나를 추가한다. import 줄은 T1 것 그대로(`authorSlug, resolveAuthor` 이미 있음 — 바꾸지 않는다). `authorSlug`·slug 부여 테스트는 **T1이 이미 넣었으므로 추가하지 않는다**(코디네이터 결정 — 중복 2벌 금지). 동시에 `tests/ingest/harvest.test.ts` 말미(:231 뒤)에 harvestPaper 계약 절을 추가한다.

`tests/ingest/authors.test.ts` 추가분:
```typescript
describe("resolveAuthor — 별칭 id 승계(§8.3 '교정은 재수확을 이긴다')", () => {
  it("계약 1: 교정된 행(s2AuthorId=NEW, s2IdAliases=[OLD])은 S2가 옛 id OLD를 줘도 같은 행 — 새 행 0", async () => {
    const db = await createTestDb();
    const [corrected] = await db.insert(authors).values({
      name: "Naman Goyal", slug: "naman-goyal", s2AuthorId: "NEW", s2IdAliases: ["OLD"],
    }).returning();
    const id = await resolveAuthor(db, { name: "Naman Goyal", authorId: "OLD" });
    expect(id).toBe(corrected.id);
    expect(await db.select().from(authors)).toHaveLength(1);
    const [a] = await db.select().from(authors).where(eq(authors.id, id));
    expect(a.s2AuthorId).toBe("NEW"); // 재수확이 교정을 되돌리지 않는다
  });
  it("계약 2: 정규화된 name + aliases 행에 옛 표기 name-only 입력 → 같은 행", async () => {
    const db = await createTestDb();
    const [row] = await db.insert(authors).values({
      name: "Ilya Sutskever", slug: "ilya-sutskever", s2AuthorId: "1701686", aliases: ["I. Sutskever"],
    }).returning();
    const id = await resolveAuthor(db, { name: "I. Sutskever", authorId: null });
    expect(id).toBe(row.id);
    expect(await db.select().from(authors)).toHaveLength(1);
  });
  it("계약 3: 되돌리기 대칭 — s2AuthorId=OLD·aliases=[]로 복원된 행은 OLD로 같은 행, NEW는 더 이상 우리 행이 아니다", async () => {
    const db = await createTestDb();
    const [reverted] = await db.insert(authors).values({
      name: "Naman Goyal", slug: "naman-goyal", s2AuthorId: "OLD", s2IdAliases: [],
    }).returning();
    expect(await resolveAuthor(db, { name: "Naman Goyal", authorId: "OLD" })).toBe(reverted.id);
    const other = await resolveAuthor(db, { name: "Naman Goyal", authorId: "NEW" });
    expect(other).not.toBe(reverted.id); // NEW는 별칭에도 없으니 새 행(다른 사람)
    expect(await db.select().from(authors)).toHaveLength(2);
  });
  it("s2 경로: 정확 일치 행이 별칭 일치 행보다 우선한다(둘 다 있을 때)", async () => {
    const db = await createTestDb();
    const [exact] = await db.insert(authors).values({ name: "A", slug: "a", s2AuthorId: "X" }).returning();
    await db.insert(authors).values({ name: "B", slug: "b", s2AuthorId: "Y", s2IdAliases: ["X"] });
    expect(await resolveAuthor(db, { name: "A", authorId: "X" })).toBe(exact.id);
  });
});
```

`tests/ingest/harvest.test.ts` 말미 추가분(:231 뒤):
```typescript
describe("harvestPaper — 교정은 재수확을 이긴다(저자 스펙 §8.3 계약 테스트)", () => {
  it("교정된 저자(s2AuthorId=NEW·aliases=[OLD])에 S2가 OLD를 다시 줘도 paper_authors.authorId 불변·새 행 0", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", s2Id: "s2-seed" }).returning();
    const [vaswani] = await db.insert(authors).values({
      name: "Ashish Vaswani", slug: "ashish-vaswani", s2AuthorId: "1741101-real", s2IdAliases: ["1741101"],
    }).returning();
    await db.insert(paperAuthors).values({ paperId: p.id, authorId: vaswani.id, position: 0 });

    await harvestPaper(db, mockDeps(), p.id); // META.authors[0].authorId === "1741101"(옛 id)

    const links = await db.select().from(paperAuthors).where(eq(paperAuthors.paperId, p.id));
    expect(links.find((l) => l.position === 0)?.authorId).toBe(vaswani.id);
    const all = await db.select().from(authors);
    expect(all).toHaveLength(2); // Vaswani(기존) + Shazeer(신규)뿐 — 옛 id로 새 행이 생기지 않는다
    const [again] = await db.select().from(authors).where(eq(authors.id, vaswani.id));
    expect(again.s2AuthorId).toBe("1741101-real");
    expect(again.s2IdAliases).toEqual(["1741101"]);
  });
});
```

```powershell
npx vitest run tests/ingest/authors.test.ts tests/ingest/harvest.test.ts
```
기대: 빨강 — 계약 1·3(NEW 조회)·계약 2(aliases 매칭)·정확 일치 우선·harvestPaper 계약(새 행 생성 → 3행) 5건. T1의 기존 9건(resolveAuthor 4·authorSlug 2·slug 부여 2·백필 SQL 1)은 초록이어야 한다(그렇지 않으면 Step 1로).

- [ ] **Step 8: 구현 — `src/ingest/authors.ts`(T1 Step 10 결과 파일) 지점 4곳 수정 — 전문 교체 금지**(`authorSlug`·`newAuthorValues`·insert 2곳은 T1 것 그대로)

(8-a) import 줄 `import { and, eq, isNull, sql } from "drizzle-orm";` → `import { and, eq, isNull, or, sql } from "drizzle-orm";`

(8-b) `newAuthorValues` 함수 **뒤**에 헬퍼 추가:

```typescript
// jsonb string[] 컬럼이 값 하나를 품는지 — `col @> '["x"]'::jsonb`(benchmark/apply.ts payload 병합의
// `::jsonb` 파라미터 관례). drizzle에 jsonb 전용 연산자 헬퍼가 없어 sql 조각으로 둔다.
const jsonbHas = (col: typeof authors.aliases | typeof authors.s2IdAliases, value: string) =>
  sql`${col} @> ${JSON.stringify([value])}::jsonb`;
```

(8-c) `resolveAuthor` 도크(`/** 저자 정체성 해소(§2.2): …`)의 마지막 문장 뒤에 단락 추가:

```typescript
 *
 * 저자 스펙 §8.3 — **교정은 재수확을 이긴다**: K 검증기가 s2_author_id를 재지정하면 옛 id는
 * s2_id_aliases로 간다. harvestPaper는 매주 paper_authors를 지우고 S2 원 id(옛 id)로 여기를 다시
 * 부르므로, byS2 조회가 `s2_author_id = X OR s2_id_aliases @> [X]`가 아니면 옛 id로 새 행이 생겨
 * 교정이 조용히 무효화된다(tests/ingest/authors.test.ts 계약 1·harvest.test.ts 계약). name 경로도
 * `name = ? OR aliases @> [?]`로 — 정규화된 표시명("Ilya Sutskever") 행이 옛 표기("I. Sutskever")
 * name-only 입력을 받는다(계약 2). 되돌리기(K)는 옛 id를 s2_author_id로 되돌리고 aliases에서 빼므로
 * 대칭이 저절로 선다(계약 3).
```

(8-d) byS2 조회 한 줄 `const [byS2] = await db.select().from(authors).where(eq(authors.s2AuthorId, a.authorId));` → 아래로:

```typescript
    // 정확 일치 행을 별칭 일치 행보다 앞세운다(둘 다 있는 상태는 K 사전 확인 (ii)가 막지만 방어).
    const [byS2] = await db.select().from(authors)
      .where(or(eq(authors.s2AuthorId, a.authorId), jsonbHas(authors.s2IdAliases, a.authorId)))
      .orderBy(sql`(${authors.s2AuthorId} = ${a.authorId}) desc nulls last`)
      .limit(1);
```

(8-e) name 경로 조회 두 줄 `const candidates = await db.select().from(authors).where(eq(authors.name, a.name))` + `.orderBy(sql\`${authors.s2AuthorId} desc nulls last\`);` → 아래로(주석 첫 줄 "name 매칭 — … 동률이면 임의 1행"도 같이 교체):

```typescript
  // authorId 없음: name 또는 aliases 매칭 — 정체성(s2AuthorId) 보유 행 우선(동률이면 정확 name 우선).
  // Postgres DESC 기본값은 NULLS FIRST라 s2 미보유(null) 행이 앞서 정렬돼 정체성 행을
  // 놓친다 — 따라서 `nulls last`를 명시해 s2AuthorId 보유 행을 실제로 우선한다(§2.2).
  const candidates = await db.select().from(authors)
    .where(or(eq(authors.name, a.name), jsonbHas(authors.aliases, a.name)))
    .orderBy(sql`${authors.s2AuthorId} desc nulls last`, sql`(${authors.name} = ${a.name}) desc`);
```

```powershell
npx vitest run tests/ingest/authors.test.ts tests/ingest/harvest.test.ts tests/ingest/steps-fetch-pdf.test.ts tests/ingest/metadata-dedup.test.ts
npx tsc --noEmit
```
기대: 초록·tsc 0(steps.ts:145의 resolveAuthor 호출은 시그니처 불변이라 무변).

- [ ] **Step 9: 무력화 2건 + 커밋 2**
  1. byS2 where를 `eq(authors.s2AuthorId, a.authorId)`만으로 되돌리기 → `npx vitest run tests/ingest/authors.test.ts tests/ingest/harvest.test.ts` → "계약 1"·"harvestPaper 계약" 2건만 빨강 실측 → 복원.
  2. name 경로 where를 `eq(authors.name, a.name)`만으로 → "계약 2" 1건만 빨강 실측 → 복원.

```powershell
npx vitest run tests/ingest/authors.test.ts tests/ingest/harvest.test.ts
git add src/ingest/authors.ts tests/ingest/authors.test.ts tests/ingest/harvest.test.ts
git commit -m "feat: T2 — resolveAuthor 별칭 id 승계·aliases 이름 매칭(교정은 재수확을 이긴다 — 스펙 §8.3, 계약 테스트 3건 + harvestPaper 계약)"
```

- [ ] **Step 10: 실패 테스트 — harvestAuthorProfiles(§8.2·§11 (17)) + harvest-route 동일성 핀**

`tests/ingest/harvest.test.ts` :7-10 import를 아래로 바꾸고, 말미에 절을 추가한다.
```typescript
import { harvestPaper, harvestBatch, harvestAuthorProfiles, type HarvestDeps, type AuthorHarvestDeps } from "@/ingest/harvest";
import type {
  PaperMeta, ReferenceItem, ReceptionItem, AuthorDetails,
} from "@/ingest/semantic-scholar";
import type { AuthorPaperSnap } from "@/db/schema";
```

```typescript
describe("harvestAuthorProfiles — Top ∪ 서재 3편+ · 2호출/저자 · 개별 실패 무시 · number 반환(저자 스펙 §8.2)", () => {
  const DETAILS: AuthorDetails = { hIndex: 7, paperCount: 30, citationCount: 900, affiliations: ["OpenAI"], homepage: "https://h" };
  const PAPERS = { items: [{ s2Id: "x1", arxivId: null, title: "X1", year: 2026, venue: null, citationCount: 5 }] as AuthorPaperSnap[], truncated: false };
  function authorDeps(over: Partial<AuthorHarvestDeps> = {}): AuthorHarvestDeps {
    return { details: vi.fn(async () => DETAILS), papers: vi.fn(async () => PAPERS), ...over };
  }
  /** 논문 n편에 저자 전원을 붙인다 — 저자마다 n편. */
  async function seedShelf(db: Awaited<ReturnType<typeof createTestDb>>, names: string[], nPapers: number) {
    const ps = await db.insert(papers).values(Array.from({ length: nPapers }, (_, i) => ({ title: `P${i}` }))).returning();
    const as = await db.insert(authors).values(names.map((n) => ({ name: n, slug: n, s2AuthorId: `s2-${n}` }))).returning();
    for (const p of ps) for (const [i, a] of as.entries()) {
      await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: i });
    }
    return as;
  }

  it("대상 = Top 목록 ∪ 3편+(s2 보유): Top 10 밖의 3편+ 저자(author_fetched_at null = 교정 직후)도 포함, 0편·s2 없는 저자는 제외", async () => {
    const db = await createTestDb();
    // 3편에 11명 → Top 10(편수 동률·이름 asc)은 a01..a10, "zz-last"는 Top 밖이지만 3편+.
    const names = [...Array.from({ length: 10 }, (_, i) => `a${String(i + 1).padStart(2, "0")}`), "zz-last"];
    await seedShelf(db, names, 3);
    await db.insert(authors).values({ name: "no-papers", slug: "no-papers", s2AuthorId: "s2-none" }); // 0편
    const [noS2] = await db.insert(authors).values({ name: "no-s2", slug: "no-s2" }).returning();      // s2 없음·3편
    for (const p of await db.select().from(papers)) await db.insert(paperAuthors).values({ paperId: p.id, authorId: noS2.id, position: 99 });

    const deps = authorDeps();
    const n = await harvestAuthorProfiles(db, deps, 0);
    expect(n).toBe(11);
    const called = vi.mocked(deps.details).mock.calls.map((c) => c[0]).sort();
    expect(called).toEqual(names.map((x) => `s2-${x}`).sort());
    expect(called).not.toContain("s2-none");
    const [zz] = await db.select().from(authors).where(eq(authors.name, "zz-last"));
    expect(zz.authorFetchedAt).toBeInstanceOf(Date); // Top 밖 3편+가 실제로 갱신됐다
  });

  it("저자마다 details+papers 2호출, 컬럼 6+스냅샷 기록(fetchedAt ISO·truncated 전달)", async () => {
    const db = await createTestDb();
    const [a] = await seedShelf(db, ["one"], 3);
    const deps = authorDeps({ papers: vi.fn(async () => ({ ...PAPERS, truncated: true })) });
    expect(await harvestAuthorProfiles(db, deps, 0)).toBe(1);
    expect(vi.mocked(deps.details)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(deps.papers)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(deps.papers).mock.calls[0][0]).toBe("s2-one");
    const [got] = await db.select().from(authors).where(eq(authors.id, a.id));
    expect([got.hIndex, got.paperCount, got.citationCount]).toEqual([7, 30, 900]);
    expect(got.s2Affiliations).toEqual(["OpenAI"]);
    expect(got.s2Homepage).toBe("https://h");
    expect(got.authorFetchedAt).toBeInstanceOf(Date);
    expect(got.profileSnapshot?.truncated).toBe(true);
    expect(got.profileSnapshot?.topCited.map((p) => p.s2Id)).toEqual(["x1"]);
    expect(got.profileSnapshot?.recent.map((p) => p.s2Id)).toEqual(["x1"]); // 2026 = 최근 2년(겹침 양쪽)
    expect(got.profileSnapshot?.fetchedAt).toBe(got.authorFetchedAt!.toISOString());
  });

  it("개별 실패(details throw·papers throw)는 무시하고 다음으로 — 반환은 실제 갱신 수", async () => {
    const db = await createTestDb();
    await seedShelf(db, ["ok", "bad-details", "bad-papers"], 3);
    const deps = authorDeps({
      details: vi.fn(async (id: string) => { if (id === "s2-bad-details") throw new Error("S2 500"); return DETAILS; }),
      papers: vi.fn(async (id: string) => { if (id === "s2-bad-papers") throw new Error("S2 500"); return PAPERS; }),
    });
    expect(await harvestAuthorProfiles(db, deps, 0)).toBe(1);
    const [ok] = await db.select().from(authors).where(eq(authors.name, "ok"));
    expect(ok.authorFetchedAt).toBeInstanceOf(Date);
    const [bad] = await db.select().from(authors).where(eq(authors.name, "bad-papers"));
    expect(bad.authorFetchedAt).toBeNull(); // 2호출 중 하나라도 실패하면 미갱신(부분 기록 없음)
  });

  it("details가 null(404)이면 papers를 부르지 않고 미갱신", async () => {
    const db = await createTestDb();
    await seedShelf(db, ["gone"], 3);
    const deps = authorDeps({ details: vi.fn(async () => null) });
    expect(await harvestAuthorProfiles(db, deps, 0)).toBe(0);
    expect(vi.mocked(deps.papers)).not.toHaveBeenCalled();
  });
});
```

`tests/api/harvest-route.test.ts` 수정 3곳:
- :26 `harvestTopAuthors: vi.fn(async () => 0),` → `harvestAuthorProfiles: vi.fn(async () => 0),`
- :61-62 →
```typescript
import { buildWeeklySteps, authorHarvestDeps } from "@/ops/weekly-steps";
import { harvestBatch, harvestAuthorProfiles } from "@/ingest/harvest";
import { s2AuthorDetails, s2AuthorPapers } from "@/ingest/semantic-scholar";
```
- :159-167 절 교체 →
```typescript
  it("authors: 동일 deps(details+papers) + paceMs 기본 1100 — 저자 스펙 §8.2 두 진입점 같은 harvestAuthorProfiles", async () => {
    const db = await dbPromise;
    await post({ authors: true });
    await buildWeeklySteps(db).authors();
    const calls = vi.mocked(harvestAuthorProfiles).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][1]).toBe(calls[1][1]);
    expect(calls[0][1]).toBe(authorHarvestDeps);
    // 표류 실사고의 핀(conferences filter 동형): papers fetch가 어느 진입점에서도 빠지지 않는다.
    expect(calls[0][1].details).toBe(s2AuthorDetails);
    expect(calls[0][1].papers).toBe(s2AuthorPapers);
    expect(calls[0][2]).toBe(1100);
  });
```

```powershell
npx vitest run tests/ingest/harvest.test.ts tests/api/harvest-route.test.ts
```
기대: 빨강(`harvestAuthorProfiles`·`authorHarvestDeps` 미존재).

- [ ] **Step 11: 구현 — `src/ingest/harvest.ts` :1-2·:7 import 교체, :95-131 `harvestTopAuthors`를 아래로 교체**

```typescript
// :1-2·:7 →
import { and, eq, isNotNull, isNull, sql as dsql } from "drizzle-orm";
import { papers, paperReferences, paperReception, paperAuthors, authors, AUTHOR_ENTITY_MIN_PAPERS } from "@/db/schema";
// (:3-6 불변)
import type { PaperMeta, ReferenceItem, ReceptionItem, AuthorDetails } from "./semantic-scholar";
import type { AuthorPaperSnap } from "@/db/schema";
import { pickAuthorSnapshot } from "./author-snapshot";
// (:8-9 topAuthors·arxivMonthDate import 불변)
```

```typescript
/** 저자 프로필 수확 deps — 두 진입점(주간 authors 스텝·/api/harvest {authors:true})이 같은 조립
 * (weekly-steps.ts authorHarvestDeps)을 넘긴다(동일성 핀: tests/api/harvest-route.test.ts). */
export type AuthorHarvestDeps = {
  details: (authorId: string) => Promise<AuthorDetails | null>;          // /author/{id}?fields=…
  papers: (authorId: string) => Promise<{ items: AuthorPaperSnap[]; truncated: boolean }>; // /author/{id}/papers
};

/** 저자 상세·프로필 스냅샷 수확(저자 스펙 §8.2) — 대상은 **Top(전역+내 Area별 합집합) ∪ 서재 3편+
 * (s2 보유)** 한정(110×2 ≈ 4분/주; 전 저자 4,050 크롤은 여전히 금지). 스펙의 셋째 버킷
 * "author_fetched_at IS NULL ∧ s2 ∧ 3편+"(교정 직후 재수확)는 둘째의 부분집합이라 — 교정은 s2 id를
 * 바꿀 뿐 편수는 불변 — 별도 술어 없이 자동 포함된다(테스트가 그 사실을 핀). 저자마다 details+papers
 * 2호출(s2Gate 1rps 자동 상속·개별 실패 무시·paceMs), 둘 다 성공해야 한 UPDATE로 지표 3·s2 소속·
 * 홈페이지·author_fetched_at·profile_snapshot을 쓴다(부분 기록 없음). 3편 도달 자동 편입 = 매 실행의
 * count 계산(플래그 없음). **반환은 number(갱신 저자 수)** — weekly-handler.ts:57 `{ updated }` 감싸기·
 * job-runs toSummary `{value}`·summarizeRun pick('value')가 이 형상에 묶여 있다. */
export async function harvestAuthorProfiles(db: Db, deps: AuthorHarvestDeps, paceMs: number): Promise<number> {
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

  let updated = 0;
  for (const [id, s2AuthorId] of targets) {
    try {
      const d = await deps.details(s2AuthorId);
      if (d) {
        const { items, truncated } = await deps.papers(s2AuthorId);
        const now = new Date();
        await db
          .update(authors)
          .set({
            hIndex: d.hIndex,
            paperCount: d.paperCount,
            citationCount: d.citationCount,
            s2Affiliations: d.affiliations,
            s2Homepage: d.homepage,
            authorFetchedAt: now,
            profileSnapshot: pickAuthorSnapshot(items, truncated, d, now),
          })
          .where(eq(authors.id, id));
        updated++;
      }
    } catch {
      // 실패 개별 무시 — 다음 진행(다음 주간이 다시 집는다)
    }
    if (paceMs) await new Promise<void>((r) => setTimeout(r, paceMs));
  }
  return updated;
}
```

- [ ] **Step 12: 조립 — 두 진입점을 같은 함수·같은 deps로(같은 커밋)**

`src/ops/weekly-steps.ts`:
- :14 → `import { harvestBatch, harvestAuthorProfiles, type HarvestDeps, type AuthorHarvestDeps } from "@/ingest/harvest";`
- :15 → `import { s2ById, s2References, s2CitationContexts, s2AuthorDetails, s2AuthorPapers } from "@/ingest/semantic-scholar";`
- :39-40 →
```typescript
/** 저자 프로필 수확 2연쇄(details·papers) 조립 — harvestAuthorProfiles의 deps 인자. K 러너의
 * s2AuthorExists 기본값도 s2AuthorDetails를 수입한다(저자 스펙 §10 경계 — C 수출 1건). */
export const authorHarvestDeps: AuthorHarvestDeps = { details: s2AuthorDetails, papers: s2AuthorPapers };
```
- :82 → `    authors: () => harvestAuthorProfiles(db, authorHarvestDeps, 1100),`

`src/app/api/harvest/route.ts`:
- :3 → `import { harvestBatch, harvestAuthorProfiles } from "@/ingest/harvest";`
- :8 → `  s2HarvestDeps, authorHarvestDeps, cwcHarvestDeps, confHarvestDeps, githubHarvestDeps, runCwcSync,`
- :15 → ` * body { authors: true } → 저자 프로필 수확 패스(Top ∪ 서재 3편+ — 지표·s2 소속·프로필 스냅샷, 저자 스펙 §8.2).`
- :27-30 →
```typescript
    if (body?.authors === true) {
      const authorsUpdated = await harvestAuthorProfiles(db, authorHarvestDeps, paceMs);
      return NextResponse.json({ authorsUpdated }); // 구 topAuthorsUpdated — 소비처 0 실측, Top 한정이 아니게 돼 개명
    }
```

```powershell
npx vitest run tests/ingest/harvest.test.ts tests/api/harvest-route.test.ts tests/ops/weekly-steps.test.ts tests/ops/weekly-handler.test.ts tests/ops/job-runs.test.ts
npx tsc --noEmit
```
기대: 초록·tsc 0(`harvestTopAuthors`·`authorDetailsDep` 잔존 참조가 있으면 여기서 빨강 — grep 실측상 0).

- [ ] **Step 13: 무력화 2건 + 전량 + 커밋 3**
  1. `harvestAuthorProfiles`의 `shelf` 조회·루프를 제거(Top만) → `npx vitest run tests/ingest/harvest.test.ts` → "대상 = Top 목록 ∪ 3편+" 1건만 빨강(zz-last 미호출·n=10) 실측 → 복원.
  2. `try { … } catch {}`를 벗겨 예외 전파 → "개별 실패 무시" 1건만 빨강 실측 → 복원.

```powershell
npx vitest run
npx tsc --noEmit
git add src/ingest/harvest.ts src/ops/weekly-steps.ts src/app/api/harvest/route.ts tests/ingest/harvest.test.ts tests/api/harvest-route.test.ts
git commit -m "feat: T2 — harvestAuthorProfiles(Top ∪ 서재 3편+ · details+papers 2호출 · 스냅샷 기록)로 harvestTopAuthors 대체 · 두 진입점 authorHarvestDeps 동일성 핀(스펙 §8.2)"
git diff --exit-code -- src/ tests/
```
기대: 전량 초록(T1 시점 수 + 이 태스크 신규 약 24건) · tsc 0 · 마지막 diff exit 0(무력화 복원·미커밋 잔여 0 — 다른 세션 변경 파일은 이 태스크가 만지지 않았으므로 exit 0이 아니면 그 파일들의 기존 diff뿐이어야 한다: `git status --short`로 위 제약의 파일 목록과 대조).

**완료 조건**: 커밋 3개 · `harvestTopAuthors`·`authorDetailsDep` 저장소 잔존 0(`grep -rn "harvestTopAuthors\|authorDetailsDep" src tests scripts` → 0줄) · 계약 테스트 3건(authors.test.ts 계약 1·2·3)+harvestPaper 계약 초록 · harvest-route 핀에 `papers` 동일성 포함 · 뮤턴트 킬 5건 실측 보고(Step 6·9×2·13×2).

---

### T3: V 라인 계약 확장 — outcome +3·옵셔널 훅 2·deps 1 · 러너 로그 2줄 · 요약 키 3칸 · http-check 공용 승격 · parseLinks 일반화 (스펙 §4.6·§4.7·§4.8·§10 E3 이월 3건·§11 (5)(13)(14) — K)

> **구현자 제약(재게시)**: `claude -p` 실행 금지 · 실DB 쓰기 금지(테스트는 PGlite/더미 db만) · 마이그레이션 적용 금지(이 태스크는 스키마 무접촉) · dev 서버 재시작 금지 · 미추적 `.claude/`·`storage/`·`output/` 커밋 금지 · 실 네트워크 금지(`s2AuthorExists` 기본값·`defaultHttpCheck`는 **호출하지 않고** 참조·스텁만 본다) · 작업 트리의 다른 세션 변경 파일(`src/review/`·`src/app/inbox/inbox-filter.ts`·`src/app/api/palette/route.ts`·`src/app/graph/graph3-client.tsx`·`src/app/home/revisit-quote.tsx`·`src/app/inbox/*`·`src/app/nav-back.ts`·`src/app/papers/[id]/reader-shell.tsx`·`src/app/terms.ts`·`package.json`·`docs/ARCHITECTURE.md`의 기존 diff)에 손대지 말고 **git add는 경로 지정**. T1·T2·T4·T5와 독립 — 이 태스크가 수입하는 심볼(`s2AuthorDetails`)은 이미 존재한다(`src/ingest/semantic-scholar.ts:191`).

**게이트**: 벤치마크 동작 **바이트 불변** — `tests/verify/*.test.ts` 8파일(benchmark-apply·benchmark-parse·benchmark-prompt·benchmark-select·benchmark-local-evidence·local-evidence·run-verify·run-verify-list)이 아래 "의식적 갱신" 4자리(키 추가·문자열 삽입) 외엔 무변으로 초록. `npx tsc --noEmit`이 tests까지 포함한다(`tsconfig.json` include `**/*.ts`) → `PassVTally` 리터럴을 가진 테스트도 tsc 자리다.

**Files:**
- Create `src/verify/http-check.ts` · `tests/verify/http-check.test.ts`
- Modify `src/verify/verifier.ts`(:16 표 행 · :18-20 헤더 · :39-49 outcome 어휘 · :87-95 훅 · :98-103 deps) · `src/verify/run-verify.ts`(:18-21 헤더 · :29 import · :32-40 RunVerifyDeps · :50-69 tally · :73-76 OUTCOME_KEY · :97-101 passVDoneLine · :115-118 라벨 · :134 countVerifyTargets deps · :163-253 runVerify 본체) · `src/verify/benchmark/factory.ts`(:19-43 → 재수출) · `src/ops/job-runs.ts`(:66-72 NoteRunSummary · :147 pick 3줄) · `src/notes/types.ts`(:217-262 parseLinks)
- Test Modify `tests/verify/run-verify.test.ts`(:130-134 · :238-243 · :258-270 — 의식적 갱신) · `tests/verify/run-verify-list.test.ts`(:13-42 스텁 확장 · :76-77 문자열 갱신 · 신규 describe) · `tests/ops/job-runs.test.ts`(:117-124 트립와이어 갱신) · `tests/notes/pass-d-parse.test.ts`(:2 import · 말미 describe 추가)

**tsc 6자리(스펙 §4.6)** — Step 2에서 `VerifyOutcomeKind`만 넓히면 빨개지는 자리를 **실측·보고에 기록**: ① `run-verify.ts:73-76` OUTCOME_KEY(`satisfies Record<Exclude<VerifyOutcomeKind,"failed">, …>`) ② `:115-118` 라벨 Record → ①에 키를 넣으면 ③ `PassVTally`(keyof) ④ `emptyPassVTally` ⑤ `passVDoneLine`는 타입만으로는 안 잡히므로(관례 자리) 테스트가 잡고 ⑥ `job-runs.ts` NoteRunSummary는 `...vTally` 전개라 초과 속성 검사가 안 걸려 **트립와이어 테스트**가 잡는다 — "tsc가 잡는 자리 vs 테스트가 잡는 자리"를 나눠 기록(T8 체크리스트 재료).

---

- [ ] **Step 1: 집계·로그 함수 테스트 선작성 — `tests/verify/run-verify.test.ts` 의식적 갱신 3자리 + 저자 라벨 1건**

`:130-134`의 `toEqual` 리터럴에 새 키 3개(0)를 더한다:

```typescript
    expect(tally).toEqual({
      targetsV: 4, doneV: 4, failedV: 0,
      vCreated: 1, vFolded: 1, vOriginPaper: 0, vRejected: 0,
      vAutoApproved: 1, vListRejected: 1, vUnparsed: 0,
      vProfiled: 0, vCorrected: 0, vAmbiguous: 0, // 저자 검증기 칸(저자 스펙 §4.6) — 벤치마크 회차는 0
    });
```

`:238-243`의 요약 키 테스트를 갱신(제목·정렬 목록):

```typescript
  it("요약 키: targetsV·doneV·failedV·vCreated·vFolded·vOriginPaper·vRejected·vAutoApproved·vListRejected·vUnparsed + 저자 3칸(vProfiled·vCorrected·vAmbiguous) — satisfies 계약 갱신", () => {
    const tally = emptyPassVTally(3);
    expect(Object.keys(tally).sort()).toEqual([
      "doneV", "failedV", "targetsV",
      "vAmbiguous", "vAutoApproved", "vCorrected", "vCreated", "vFolded", "vListRejected",
      "vOriginPaper", "vProfiled", "vRejected", "vUnparsed",
    ]);
```
(이하 `summary … satisfies NoteRunSummary` 블록은 무변 — `...tally` 전개가 새 키를 나른다.)

`:258-270` `passVDoneLine` 테스트의 `t9`에 3키를 더하고 저자 칸 단언 2건을 잇는다. 그 뒤에 저자 라벨 테스트 1건을 추가:

```typescript
describe("passVDoneLine·passVTargetLine — 로그 진실성", () => {
  it("passVDoneLine — '검증 N종: 생성 a·접힘 b·원논문 c·거절 d·어휘 e·명부 f·실패 g'", () => {
    const t9 = {
      targetsV: 9, doneV: 7, failedV: 1,
      vCreated: 2, vFolded: 1, vOriginPaper: 1, vRejected: 1,
      vAutoApproved: 1, vListRejected: 1, vUnparsed: 1,
      vProfiled: 0, vCorrected: 0, vAmbiguous: 0,
    };
    expect(passVDoneLine(t9)).toBe("검증 9종: 생성 2·접힘 1·원논문 1·거절 1·어휘 1·명부 1·실패 1·파싱실패 1");
    // 파싱 실패 0이면 그 칸이 없다 — 플랜 V-Task 5 문구 그대로 일곱 칸(스펙 §3의 여섯 칸에
    // '어휘' 칸을 더한 확장형 — 스펙 문구 갱신은 코디네이터 문서 커밋 몫).
    expect(passVDoneLine({ ...t9, targetsV: 8, doneV: 7, vUnparsed: 0 }))
      .toBe("검증 8종: 생성 2·접힘 1·원논문 1·거절 1·어휘 1·명부 1·실패 1");
    // 저자 3칸(저자 스펙 §4.6)은 각각 >0일 때만 잇는다(파싱실패 관례) — 벤치마크만 도는 회차의
    // 로그 바이트가 안 바뀐다(위 두 단언이 그 증명). 순서: 파싱실패 → 프로필 → 교정 → 모호.
    expect(passVDoneLine({ ...t9, vProfiled: 3, vCorrected: 1, vAmbiguous: 2 }))
      .toBe("검증 9종: 생성 2·접힘 1·원논문 1·거절 1·어휘 1·명부 1·실패 1·파싱실패 1·프로필 3·교정 1·모호 2");
    expect(passVDoneLine({ ...t9, vUnparsed: 0, vCorrected: 1 }))
      .toBe("검증 9종: 생성 2·접힘 1·원논문 1·거절 1·어휘 1·명부 1·실패 1·교정 1");
  });

  it("passVTargetLine — 저자 outcome 3종 라벨(프로필·교정·모호): 러너 소유 라벨 맵(tsc 자리)의 문구 핀", () => {
    // 결과 줄 형식은 벤치마크와 한 벌(kind 접두 `author/<slug>`가 kind를 말한다 — 저자 스펙 §4.6).
    // extras는 T5의 resultLogParts 몫 — 여기서는 러너 합성만 본다.
    const line = (outcome: "profiled" | "corrected" | "ambiguous") =>
      passVTargetLine("author/ilya-sutskever", { outcome, slug: "ilya-sutskever", cards: 8 }, ["initial"]);
    expect(line("profiled")).toBe("완료(Pass V) author/ilya-sutskever → 프로필(ilya-sutskever) — 카드 8장·initial");
    expect(line("corrected")).toBe("완료(Pass V) author/ilya-sutskever → 교정(ilya-sutskever) — 카드 8장·initial");
    expect(line("ambiguous")).toBe("완료(Pass V) author/ilya-sutskever → 모호(ilya-sutskever) — 카드 8장·initial");
  });
```
(기존 `passVTargetLine — hfId 충돌…`·`failed 착지…` 2건은 무변.)

빨강 확인: `npx vitest run tests/verify/run-verify.test.ts` → 기대: `toEqual` 키 불일치 1건·키 목록 1건·passVDoneLine 1건·저자 라벨 1건(라벨 맵에 키 없음 → `undefined`) = **4 failed**, 나머지 초록.

- [ ] **Step 2: 계약 확장 — `src/verify/verifier.ts`(outcome +3·훅 2·deps 1·헤더 개정) → tsc 빨강 자리 실측 기록**

`:16` 표의 로그 훅 행 뒤에 행 1개 추가, `:18-20` 헤더 교체:

```typescript
 * | (옵셔널) `targetNote`·`noteAttempt` | 저자 스펙 §4.7·§4.8에서 추가. `targetNote(target)`은 진행 로그의 대상 설명(없으면 러너가 "카드 N장"), `noteAttempt(db, target, cause)`는 재시도 기록(파싱 실패·종 단위 예외 두 경로에서 러너가 try로 감싸 호출 — 저자: `verify_attempts + 1`). **미구현 = 무동작·로그 바이트 불변**(벤치마크). |
 *
 * **수렴은 대상 상태 전이가 담보한다**(검증 라인 스펙 §3 · 저자 스펙 §4.7) — 카드 status 전이(벤치마크:
 * approved/rejected로 전이되면 select에서 빠진다) **또는 엔티티 행 마커**(저자: identity_checked_at·
 * profile_refresh_requested_at·profile_snapshot_at_refresh)가 그 자리다. 파싱 실패는 대상을 그대로 둔다 —
 * 다음 회차 재시도되지만 회차 예산이 상한이고, 카드는 인박스 수동 승인/거절로, 엔티티 행은 `noteAttempt`
 * 훅의 재시도 카운터(select 술어 `verify_attempts < 3`)와 화면 버튼(0 리셋)으로 사람이 언제든 탈출시킬 수
 * 있다(무한 루프 없음·조용한 유실 없음).
```

`:39-49` outcome 어휘:

```typescript
/**
 * 인입 outcome 어휘 — 러너가 요약 키(PassVTally)로 옮기는 이름의 공통 계약(E-Task 3에서 apply.ts
 * BenchmarkApplyOutcome 도크를 승격 — 스펙 §4①·②): created→vCreated · folded→vFolded ·
 * originPaper→vOriginPaper · rejected→vRejected · autoApproved→vAutoApproved · failed→failedV.
 * **예외 1곳: autoRejected→vListRejected** — 요약·로그 어휘는 "명부"(passVDoneLine의 "명부 f" —
 * 거절 명부 적중)이고, 내부 outcome은 선별 버킷 이름(autoReject)과 짝을 맞춘다.
 * 저자 검증기(저자 스펙 §4.6 — E3 이월 "요약 키 공용 합산" 해소): profiled→vProfiled(confirmed 최초·
 * refresh 완료) · corrected→vCorrected(id 재지정·프로필 보류) · ambiguous→vAmbiguous. failedV·vUnparsed는
 * 공용 유지(단위 "대상 1종 = 호출 1회" 동일 — 로그 ref `author/<slug>`가 kind를 말한다).
 * 어휘 확장의 tsc 자리: run-verify.ts OUTCOME_KEY(satisfies)·passVTargetLine 라벨 Record.
 */
export type VerifyOutcomeKind =
  | "created" | "folded" | "originPaper" | "rejected" | "autoApproved" | "autoRejected" | "failed"
  | "profiled" | "corrected" | "ambiguous";
```

`:87-95` 훅 자리 — `cardCount` 도크 정정 + 옵셔널 2종 추가(`resultLogParts` 뒤):

```typescript
  /** 대상의 단위 수(카드/논문 — 벤치마크는 인박스 카드 그룹, 저자는 서재 논문 수) — 진행 로그
   *  "카드 N장" 재료(targetNote 훅이 없을 때). */
  cardCount(target: T): number;
  /** 결과 로그 뒤에 이어 붙는 검증기별 확장 조각(요약 키 밖 관측 — 벤치마크의 droppedLinks류).
   *  러너는 자기 검증기의 apply가 돌려준 결과를 그대로 넘긴다(구체 타입은 메서드 이변성으로 좁힌다). */
  resultLogParts(result: VerifyOutcome): string[];
  /** (옵셔널 — 저자 스펙 §4.8) 진행 로그의 대상 설명. 있으면 "Pass V: <ref> — <targetNote>"(저자:
   *  "initial · 서재 8편 · 겹침 8/8"), 없으면 러너가 "카드 N장"(cardCount)을 쓴다 — 벤치마크 미구현 =
   *  로그 바이트 불변. 로그 훅 3종과 같은 무던짐 계약(러너 try 안에서 호출). */
  targetNote?(target: T): string;
  /** (옵셔널 — 저자 스펙 §4.7) 재시도 기록 훅. 러너가 **두 경로**에서 부른다: 파서 빈손(cause
   *  "unparsed")·종 단위 예외(cause "failed" — callLlm·buildPrompt·apply 던짐). 저자 구현은 롤백된
   *  트랜잭션 밖 단일 문장 `UPDATE authors SET verify_attempts = verify_attempts + 1`(select 술어
   *  `< 3`이 기아를 끝낸다). apply의 **던지지 않는** failed 착지(전이 가드 0행 = 사람 우선)에는 부르지
   *  않는다 — 사람이 이긴 것은 실패가 아니다. 훅 자체의 예외는 러너가 삼키고 로그만 남긴다(훅이
   *  회차를 죽이거나 실패를 두 번 세면 안 된다). 미구현 = 무동작. */
  noteAttempt?(db: Db, target: T, cause: "unparsed" | "failed"): Promise<void>;
};
```

`:98-103` deps:

```typescript
/** 검증기 조립에 주입되는 외부 의존 묶음 — 러너가 실전 기본값(defaultHttpCheck·s2AuthorExists)을 닫아
 *  넘기고, 테스트는 스텁을 꽂는다. 새 의존은 여기 필드로 늘린다(옵셔널·기본값은 러너 몫). */
export type VerifierDeps = {
  /** URL 생사 실측 — true=2xx/3xx. **던지지 않는 계약**(benchmark/apply.ts BenchmarkApplyDeps 도크).
   *  실전 조립은 src/verify/http-check.ts(저자 스펙 §10 — 둘째 소비자가 생겨 공용 승격). */
  httpCheck: (url: string) => Promise<boolean>;
  /** S2 저자 id 실재 확인(저자 검증기 mismatch 후보 사전 확인 (i) — 저자 스펙 §5.1). 러너 기본값은
   *  `s2AuthorDetails(id) != null`(K→C 수입 1건 — §1 경계 등재는 T8). 404 = false. 그 밖의 S2 오류는
   *  httpCheck와 달리 **던진다**(s2Get 계약 통과) — 일시 장애를 "실재 없음"으로 오판해 ambiguous로
   *  영구 착지시키지 않고 종 단위 실패(failedV + noteAttempt "failed")로 재시도에 맡긴다. 옵셔널인
   *  이유: 벤치마크 팩토리(BenchmarkApplyDeps)는 httpCheck만 알고, 러너가 항상 닫아 넘긴다. */
  s2AuthorExists?: (id: string) => Promise<boolean>;
};
```

실측: `npx tsc --noEmit` → 기대 빨강 **2자리**(`run-verify.ts:76` OUTCOME_KEY satisfies — profiled·corrected·ambiguous 누락 / `:115` 라벨 Record 누락). 보고에 기록(위 "tsc 6자리" 표 채움).

- [ ] **Step 3: 집계·로그 함수 구현 — `src/verify/run-verify.ts` :50-118**

`:42-69` PassVTally·emptyPassVTally:

```typescript
/**
 * 회차 합계 — `job_runs.summary`에 그대로 실린다(키 이름이 계약 — `NoteRunSummary`가 잡는다).
 * outcome→키 매핑의 원천은 verifier.ts VerifyOutcomeKind 도크(**autoRejected→vListRejected** 예외
 * 포함 — 요약·로그 어휘는 "명부"). vUnparsed(파싱 실패 — 대상 유지·재선정)와 failedV(예외 +
 * apply의 던지지 않는 failed 착지 **합산 한 칸**)는 뜻이 달라 안 섞는다: 깨끗한 회차에서
 * targetsV = doneV + failedV + vUnparsed. 저자 3칸(vProfiled·vCorrected·vAmbiguous — 저자 스펙 §4.6)은
 * doneV에 합산되되 판정 종류가 벤치마크와 달라 칸을 가른다(E3 이월 "공용 합산" 해소); failedV·
 * vUnparsed는 공용 유지(단위 동일 — 로그 ref가 kind를 말한다).
 */
export type PassVTally = {
  targetsV: number;
  doneV: number;
  failedV: number;
  vCreated: number;
  vFolded: number;
  vOriginPaper: number;
  vRejected: number;
  vAutoApproved: number;
  vListRejected: number;
  vUnparsed: number;
  vProfiled: number;
  vCorrected: number;
  vAmbiguous: number;
};

export function emptyPassVTally(targetsV: number): PassVTally {
  return {
    targetsV, doneV: 0, failedV: 0,
    vCreated: 0, vFolded: 0, vOriginPaper: 0, vRejected: 0,
    vAutoApproved: 0, vListRejected: 0, vUnparsed: 0,
    vProfiled: 0, vCorrected: 0, vAmbiguous: 0,
  };
}
```

`:73-76` OUTCOME_KEY:

```typescript
const OUTCOME_KEY = {
  created: "vCreated", folded: "vFolded", originPaper: "vOriginPaper",
  rejected: "vRejected", autoApproved: "vAutoApproved", autoRejected: "vListRejected",
  profiled: "vProfiled", corrected: "vCorrected", ambiguous: "vAmbiguous", // 저자(저자 스펙 §4.6)
} as const satisfies Record<Exclude<VerifyOutcomeKind, "failed">, keyof PassVTally>;
```

`:94-101` passVDoneLine:

```typescript
/** 회차 로그 1줄(스펙 §3 관측 — 칸 구성은 플랜 V-Task 5 문구가 정본: 스펙의 여섯 칸에 '어휘' 칸을
 *  더한 일곱 칸). 파싱 실패는 있을 때만 잇는다 — 없는데 매번 찍으면 소음이고, 있는데 안 찍으면
 *  재선정 루프(다음 회차 같은 대상 재호출)가 로그에서 안 보인다. 저자 3칸(저자 스펙 §4.6)도 같은
 *  관례(각각 >0일 때만) — 벤치마크만 도는 회차의 로그 바이트를 바꾸지 않는다. */
export function passVDoneLine(t: PassVTally): string {
  let line = `검증 ${t.targetsV}종: 생성 ${t.vCreated}·접힘 ${t.vFolded}·원논문 ${t.vOriginPaper}`
    + `·거절 ${t.vRejected}·어휘 ${t.vAutoApproved}·명부 ${t.vListRejected}·실패 ${t.failedV}`;
  if (t.vUnparsed > 0) line += `·파싱실패 ${t.vUnparsed}`;
  if (t.vProfiled > 0) line += `·프로필 ${t.vProfiled}`;
  if (t.vCorrected > 0) line += `·교정 ${t.vCorrected}`;
  if (t.vAmbiguous > 0) line += `·모호 ${t.vAmbiguous}`;
  return line;
}
```

`:115-118` 라벨 Record:

```typescript
  const label: Record<Exclude<VerifyOutcomeKind, "failed">, string> = {
    created: "생성", folded: "접힘", originPaper: "원논문", rejected: "거절",
    autoApproved: "어휘 일치 승인(호출 0)", autoRejected: "명부 일치 거절(호출 0)",
    profiled: "프로필", corrected: "교정", ambiguous: "모호", // 저자(저자 스펙 §4.6) — kind는 ref가 말한다
  };
```

확인: `npx tsc --noEmit` → 0 · `npx vitest run tests/verify/run-verify.test.ts` → 전량 초록(Step 1의 4건 포함).

- [ ] **Step 4: 요약 키 트립와이어 선갱신 — `tests/ops/job-runs.test.ts` :117-124 → 빨강**

```typescript
  // V 큐(검증 라인 V-Task 5) — 요약 키 확장은 의식적 계약 변경이라 이 트립와이어를 같은 커밋에서
  // 갱신한다(NoteRunSummary 도크). D와 같은 규율: 킬 스위치는 "뭉개지지 않는다"다.
  it("pass v 회차가 '완료' 한 단어로 뭉개지지 않는다 — V 칸(Pass V·실패·파싱실패·저자 3칸)이 이력에 남는다", () => {
    const s = summarizeRun({ pass: "v", targetsV: 5, doneV: 3, vCreated: 1, vFolded: 1, vAutoApproved: 1, failedV: 1 });
    expect(s).toContain("Pass V 3");
    expect(s).toContain("Pass V 실패 1");
    expect(s).not.toBe("완료");
    // 전량 파싱 실패 회차 — doneV·failedV 다 0이라 이 칸이 없으면 '완료'로 남아 재선정 루프가 숨는다.
    expect(summarizeRun({ pass: "v", targetsV: 2, vUnparsed: 2 })).toBe("Pass V 파싱실패 2");
    // 저자 검증기 칸(저자 스펙 §4.6 — 요약 키 공용 합산 이월 해소): 셋은 doneV에 합산되지만 판정 종류가
    // 달라 따로 뜬다(단위가 다른 숫자는 갈라 둔다). 벤치마크만 도는 회차는 0이라 위 줄들이 안 바뀐다.
    // pick 3줄 중 하나를 지우면 이 단언만 빨강(tsc는 pick 부재를 못 잡는다 — S-Task C2 실측과 같은 킬 스위치).
    expect(summarizeRun({ pass: "v", targetsV: 4, doneV: 4, vProfiled: 2, vCorrected: 1, vAmbiguous: 1 }))
      .toBe("Pass V 4 · 저자 프로필 2 · 저자 교정 1 · 저자 모호 1");
  });
```

빨강 확인: `npx vitest run tests/ops/job-runs.test.ts` → 기대 1 failed(`"Pass V 4"` 만 나옴).

- [ ] **Step 5: 요약 키 구현 — `src/ops/job-runs.ts` :66-72·:147**

```typescript
  /** 검증 큐(V — 신규 벤치마크 제안 자동 검증 + 저자 정체성·프로필) — `PassVTally`를 그대로 펼친 것
   *  (verify/run-verify.ts). outcome→키 매핑의 원천은 verify/verifier.ts VerifyOutcomeKind 도크
   *  (autoRejected→vListRejected 예외 포함). 키 확장은 의식적 계약 변경이다 — 트립와이어
   *  (tests/ops/job-runs.test.ts summarizeRun V 칸)를 같은 커밋에서 갱신했다(V-Task 5 → 저자 T3). */
  targetsV: number; doneV: number; failedV: number;
  vCreated: number; vFolded: number; vOriginPaper: number; vRejected: number;
  vAutoApproved: number; vListRejected: number; vUnparsed: number;
  /** 저자 검증기 칸(저자 스펙 §4.6 — "요약 키 공용 합산" 이월 해소). failedV·vUnparsed는 공용. */
  vProfiled: number; vCorrected: number; vAmbiguous: number;
```

`:147` `pick("doneV", "Pass V");` 바로 뒤에:

```typescript
  // 저자 검증기(저자 스펙 §4.6) — doneV에 합산되지만 판정 종류가 벤치마크와 달라 칸을 가른다(단위가
  // 다른 숫자는 갈라 둔다 규율). 벤치마크만 도는 회차는 전부 0이라 줄이 안 바뀐다(0 칸은 안 싣는다).
  pick("vProfiled", "저자 프로필");
  pick("vCorrected", "저자 교정");
  pick("vAmbiguous", "저자 모호");
```

확인: `npx vitest run tests/ops/job-runs.test.ts` 초록 · `npx tsc --noEmit` 0(`scripts/note-run.ts:310` satisfies는 `...vTally` 전개라 자동 수용 — 실측 기록).

- [ ] **Step 6: 러너 로그 2줄·훅 2·deps 1 테스트 선작성 — `tests/verify/run-verify-list.test.ts`(:76-77 갱신 + 스텁 확장 + 신규 describe) → 빨강**

`:9` import에 `VerifierDeps` 추가, `:13-42` 스텁을 아래로 교체:

```typescript
import type { Verifier, VerifierDeps, VerifierFactory, VerifierSelection } from "@/verify/verifier";

const dummyDb = {} as unknown as Db;

type StubSpec = {
  name: string;
  sel: VerifierSelection<string>;
  /** select가 받은 limit의 기록 — 예산 배분(목록 순서 소진)의 관측 창. */
  selectLimits?: number[];
  failSelect?: boolean;
  /** 팩토리가 받은 deps의 기록 — 러너가 닫은 기본값(s2AuthorExists)의 관측 창(저자 T3). */
  depsSeen?: VerifierDeps[];
  /** parse 빈손(null) 강제 — noteAttempt "unparsed" 경로. */
  parseNull?: boolean;
  /** apply가 던진다 — 종 단위 예외 → noteAttempt "failed" 경로. */
  applyThrows?: boolean;
  /** apply의 던지지 않는 failed 착지(전이 가드 0행 = 사람 우선) — noteAttempt를 **안** 부르는 경로. */
  applyFailed?: boolean;
  /** 옵셔널 훅 2종(저자 스펙 §4.7·§4.8) — 지정한 스텁만 갖는다(미지정 = 벤치마크처럼 훅 없음). */
  targetNote?: (target: string) => string;
  noteAttempt?: (target: string, cause: "unparsed" | "failed") => Promise<void>;
};

/** 대상 = 문자열 슬러그의 최소 스텁 — 컴파일 실험(스펙 §4 검증)의 빈 스텁 검증기와 같은 형상이고,
 *  이 satisfies가 곧 "러너가 계약 멤버만으로 도는가"의 상시 핀이다. 옵셔널 훅은 조건부 전개 —
 *  훅 없는 스텁이 곧 "미구현 = 무동작"의 실측 재료다. */
function stubFactory(spec: StubSpec): VerifierFactory {
  const { targetNote, noteAttempt } = spec;
  return (deps) => {
    spec.depsSeen?.push(deps);
    return {
      name: spec.name,
      allowedTools: undefined,
      async select(_db, limit) {
        spec.selectLimits?.push(limit);
        if (spec.failSelect) throw new Error("선별 폭발");
        // 실물 select 계약 동형: verify 버킷만 limit으로 자른다(auto 버킷은 무제한).
        return { ...spec.sel, verify: spec.sel.verify.slice(0, Math.max(0, limit)) };
      },
      buildPrompt: async (_db, target) => `p-${String(target)}`,
      parse: (raw) => (spec.parseNull ? null : raw),
      async apply(_db, target) {
        if (spec.applyThrows) throw new Error("인입 폭발");
        if (spec.applyFailed) {
          return { outcome: "failed" as const, slug: String(target), cards: 0, failReason: "사람 우선(되돌리기·재검증과 경쟁)" };
        }
        return { outcome: "created" as const, slug: String(target), cards: 1 };
      },
      applyAutoApprove: async (_db, target) => ({ outcome: "autoApproved" as const, slug: String(target), cards: 1 }),
      applyAutoReject: async (_db, target) => ({ outcome: "autoRejected" as const, slug: String(target), cards: 1 }),
      targetLabel: (target) => String(target),
      cardCount: () => 1,
      resultLogParts: () => [],
      ...(targetNote ? { targetNote: (target: unknown) => targetNote(String(target)) } : {}),
      ...(noteAttempt
        ? { noteAttempt: (_db: Db, target: unknown, cause: "unparsed" | "failed") => noteAttempt(String(target), cause) }
        : {}),
    } satisfies Verifier<unknown, unknown>;
  };
}
```

`:76-77` 선별 줄 단언 갱신(의식적 로그 변경 — 저자 스펙 §4.8 "선별 줄에 verifier.name 삽입"):

```typescript
    // 선별 로그는 검증기마다 한 줄 — 검증기 이름(저자 T3: 굶김 가시화 — 어느 검증기의 선별인지)과
    // 그 시점 잔여 예산을 말한다.
    expect(logs).toContain("V 큐 선별(alpha) — 어휘 1·명부 0·검증 2종(예산 5)");
    expect(logs).toContain("V 큐 선별(beta) — 어휘 0·명부 1·검증 1종(예산 3)");
```

파일 말미(`countVerifyTargets` describe 뒤)에 신규 describe:

```typescript
describe("runVerify — 러너 로그 2줄·옵셔널 훅 2·deps 1(저자 스펙 §4.7·§4.8 — T3)", () => {
  it("예산 소진 break 직전에 남은 검증기 이름 목록을 로그한다(굶김 가시화) — 소진 없이 끝나면 그 줄이 없다", async () => {
    const a = stubFactory({ name: "alpha", sel: { autoApprove: [], autoReject: [], verify: ["a1", "a2"] } });
    const b = stubFactory({ name: "beta", sel: { autoApprove: [], autoReject: [], verify: ["b1"] } });
    const c = stubFactory({ name: "gamma", sel: { autoApprove: [], autoReject: [], verify: [] } });
    const logs: string[] = [];
    await runVerify(dummyDb, 2, { callLlm: () => "v", log: (m) => logs.push(m) }, [a, b, c]);
    expect(logs).toContain("예산 소진 — beta·gamma 건너뜀"); // alpha가 2를 다 썼다 — 뒤 둘은 select도 안 한다
    // 예산이 남아 목록이 자연히 끝나면 소진 로그가 없다(벤치마크 1개 회차의 로그 바이트 불변).
    const logs2: string[] = [];
    await runVerify(dummyDb, 5, { callLlm: () => "v", log: (m) => logs2.push(m) }, [a, b, c]);
    expect(logs2.some((l) => l.startsWith("예산 소진"))).toBe(false);
  });

  it("진행 로그: targetNote 훅이 있으면 그 설명, 없으면 '카드 N장'(벤치마크 바이트 불변)", async () => {
    const a = stubFactory({
      name: "author", sel: { autoApprove: [], autoReject: [], verify: ["ilya"] },
      targetNote: (t) => `initial · 서재 8편 · 겹침 8/8 (${t})`,
    });
    const b = stubFactory({ name: "beta", sel: { autoApprove: [], autoReject: [], verify: ["b1"] } });
    const logs: string[] = [];
    await runVerify(dummyDb, 5, { callLlm: () => "v", log: (m) => logs.push(m) }, [a, b]);
    expect(logs).toContain("Pass V: author/ilya — initial · 서재 8편 · 겹침 8/8 (ilya)");
    expect(logs).toContain("Pass V: beta/b1 — 카드 1장");
  });

  it("noteAttempt 훅: 파싱 실패(unparsed)·종 단위 예외(failed) 두 경로에서 불리고, 던지지 않는 failed 착지(사람 우선)에는 안 불린다", async () => {
    const seen: [string, string][] = [];
    const note = async (t: string, cause: "unparsed" | "failed") => { seen.push([t, cause]); };
    const a = stubFactory({ name: "alpha", sel: { autoApprove: [], autoReject: [], verify: ["a1"] }, parseNull: true, noteAttempt: note });
    const b = stubFactory({ name: "beta", sel: { autoApprove: [], autoReject: [], verify: ["b1"] }, applyThrows: true, noteAttempt: note });
    const c = stubFactory({ name: "gamma", sel: { autoApprove: [], autoReject: [], verify: ["c1"] }, applyFailed: true, noteAttempt: note });
    const tally = await runVerify(dummyDb, 9, { callLlm: () => "v" }, [a, b, c]);
    expect(seen).toEqual([["a1", "unparsed"], ["b1", "failed"]]); // c1(가드 0행 = 사람 우선)은 재시도가 아니다
    expect(tally.vUnparsed).toBe(1);
    expect(tally.failedV).toBe(2); // 예외 1 + failed 착지 1 — 합산 한 칸(기존 계약 불변)
  });

  it("noteAttempt 미구현(벤치마크형 빈 스텁)이면 무동작 — 파싱 실패·예외 경로 집계가 전과 같다", async () => {
    const a = stubFactory({ name: "alpha", sel: { autoApprove: [], autoReject: [], verify: ["a1"] }, parseNull: true });
    const b = stubFactory({ name: "beta", sel: { autoApprove: [], autoReject: [], verify: ["b1"] }, applyThrows: true });
    const logs: string[] = [];
    const tally = await runVerify(dummyDb, 9, { callLlm: () => "v", log: (m) => logs.push(m) }, [a, b]);
    expect(tally.vUnparsed).toBe(1);
    expect(tally.failedV).toBe(1);
    expect(logs.some((l) => l.startsWith("재시도 기록 실패"))).toBe(false);
  });

  it("noteAttempt 훅이 던져도 집계·회차는 산다 — 삼키고 '재시도 기록 실패 <ref>' 로그만(실패를 두 번 세지 않는다)", async () => {
    const a = stubFactory({
      name: "alpha", sel: { autoApprove: [], autoReject: [], verify: ["a1"] }, parseNull: true,
      noteAttempt: async () => { throw new Error("verify_attempts UPDATE 실패"); },
    });
    const b = stubFactory({ name: "beta", sel: { autoApprove: [], autoReject: [], verify: ["b1"] } });
    const logs: string[] = [];
    const tally = await runVerify(dummyDb, 9, { callLlm: () => "v", log: (m) => logs.push(m) }, [a, b]);
    expect(tally.vUnparsed).toBe(1);
    expect(tally.failedV).toBe(0); // 훅 실패는 실패 칸이 아니다 — 대상은 이미 파싱 실패로 셌다
    expect(tally.vCreated).toBe(1); // 뒤 검증기 진행(회차 생존)
    expect(logs.some((l) => l.startsWith("재시도 기록 실패 alpha/a1:"))).toBe(true);
  });

  it("VerifierDeps.s2AuthorExists: 주입값이 그대로 흐르고, 미주입이면 러너가 기본값(함수)을 닫는다 — countVerifyTargets도 같은 닫기", async () => {
    const seen: VerifierDeps[] = [];
    const a = stubFactory({ name: "alpha", sel: { autoApprove: [], autoReject: [], verify: [] }, depsSeen: seen });
    const injected = async () => true;
    await runVerify(dummyDb, 1, { callLlm: () => "v", s2AuthorExists: injected }, [a]);
    expect(seen[0].s2AuthorExists).toBe(injected);
    await runVerify(dummyDb, 1, { callLlm: () => "v" }, [a]);
    expect(typeof seen[1].s2AuthorExists).toBe("function"); // 기본값(s2AuthorDetails 기반) — **호출하지 않는다**(실 네트워크 0)
    await countVerifyTargets(dummyDb, 1, [a]);
    expect(typeof seen[2].s2AuthorExists).toBe("function"); // "대상 0건" 셈과 본 실행이 같은 deps를 닫는다
  });
});
```

빨강 확인: `npx vitest run tests/verify/run-verify-list.test.ts` → 기대: 선별 줄 문자열 1건 + 신규 6건 중 5건(무동작 테스트는 초록일 수 있음) 빨강; `npx tsc --noEmit`는 `s2AuthorExists`가 RunVerifyDeps에 없어 빨강.

- [ ] **Step 7: 러너 구현 — `src/verify/run-verify.ts` 헤더·import·RunVerifyDeps·deps 닫기·runVerify 본체**

`:18-21` 헤더 마지막 문단 교체:

```typescript
 * **이 러너는 검증기를 모른다** — T·V 불문 계약(verifier.ts)의 조각만 잇고, 로그의 kind 접두
 * (`name/targetLabel`)·집계(VerifyOutcome→요약 키)·예산 배분만 소유한다. 벤치마크 구체 조립
 * (createBenchmarkVerifier)은 E-Task 3에서 benchmark/factory.ts로 이사했고, 실전 의존의 기본값을 닫는
 * 자리(closeVerifierDeps — httpCheck는 src/verify/http-check.ts, s2AuthorExists는 ingest/semantic-scholar
 * 수입)만 여기 남는다. 저자 T3(저자 스펙 §4.7·§4.8): 옵셔널 훅 2종(targetNote·noteAttempt)의 호출 자리와
 * 굶김 가시화 로그 2줄(선별 줄의 검증기 이름·예산 소진 시 건너뛴 이름 목록)이 이 파일에 추가됐다.
 */
```

`:29-30` import:

```typescript
import { defaultHttpCheck } from "@/verify/http-check";
import { s2AuthorDetails } from "@/ingest/semantic-scholar";
import { formatRunError } from "@/ops/job-runs";
```

`:32-40` RunVerifyDeps:

```typescript
export type RunVerifyDeps = {
  /** `claude -p` 호출 — 러너가 model·effort를 닫아 넘긴다(run-pass-d PassDDeps.callLlm 동형).
   *  둘째 인자는 검증기의 allowedTools 선언이 **그대로** 흐른다(V는 ["WebSearch"] — 람다는 통과뿐). */
  callLlm: (prompt: string, allowedTools?: readonly string[]) => string;
  /** 진행 로그. LLM 호출 **전에** 대상을 찍는다(D 동형 — 어느 종에서 멈췄는지 보여야 한다). */
  log?: (msg: string) => void;
  /** URL 생사 실측 — 미지정이면 defaultHttpCheck(실전 조립·src/verify/http-check.ts). 테스트 스텁 자리. */
  httpCheck?: (url: string) => Promise<boolean>;
  /** S2 저자 id 실재 확인 — 미지정이면 s2AuthorDetails(id) != null(verifier.ts VerifierDeps 도크 — 404만
   *  false, 그 밖의 S2 오류는 던져 종 단위 실패로). 테스트 스텁 자리(실 네트워크 0). */
  s2AuthorExists?: (id: string) => Promise<boolean>;
};

/** VerifierDeps.s2AuthorExists의 실전 기본값 — K→C 수입 1건(저자 스펙 §10 §1 경계). s2AuthorDetails는
 *  404를 null로 돌려주고 그 밖의 S2 오류는 던진다(semantic-scholar.ts s2Get) → 그 계약을 통과시킨다. */
function defaultS2AuthorExists(id: string): Promise<boolean> {
  return s2AuthorDetails(id).then((d) => d != null);
}

/** 러너 의존 → 검증기 의존 닫기. runVerify·countVerifyTargets가 **같은 함수**로 닫는다 — 두 자리가 다른
 *  기본값을 닫으면 "대상 0건" 셈(note-run 게이트)과 본 실행의 조립이 어긋날 수 있다. */
function closeVerifierDeps(deps: Pick<RunVerifyDeps, "httpCheck" | "s2AuthorExists">): VerifierDeps {
  return {
    httpCheck: deps.httpCheck ?? defaultHttpCheck,
    s2AuthorExists: deps.s2AuthorExists ?? defaultS2AuthorExists,
  };
}
```

`:134` countVerifyTargets 안: `const verifierDeps: VerifierDeps = { httpCheck: defaultHttpCheck };` → `const verifierDeps = closeVerifierDeps({});`

`:163-253` runVerify 본체 전문 교체(도크 `:146-162`는 유지하되 끝에 한 문단 추가: "예산 소진 break는 남은 검증기 이름을 로그한다(저자 스펙 §4.8 — 목록 순서 기아의 유일한 관측 창). 옵셔널 훅 targetNote·noteAttempt의 호출 자리(둘 다 try 안·noteAttempt 예외는 삼킨다)."):

```typescript
export async function runVerify(
  db: Db,
  limit: number,
  deps: RunVerifyDeps,
  factories: readonly VerifierFactory[] = VERIFIER_FACTORIES,
): Promise<PassVTally> {
  if (limit <= 0) return emptyPassVTally(0);
  const verifierDeps = closeVerifierDeps(deps);
  let tally = emptyPassVTally(0);
  let budget = limit;

  // 재시도 기록 훅(저자 스펙 §4.7) — 옵셔널이라 미구현(벤치마크)이면 무동작. 훅의 예외는 **여기서 끝난다**
  // (삼키고 로그만): 훅이 던져 tally를 한 번 더 실패로 세거나 회차를 죽이면 "던지지 않는 계약"의 관통이다.
  // 저자 구현은 롤백된 트랜잭션 밖 단일 문장(verify_attempts + 1)이라 실패해도 다음 회차가 같은 대상을
  // 다시 집을 뿐이다(기아 상한은 그때 센다).
  const noteAttempt = async (
    v: Verifier<unknown, unknown>, target: unknown, cause: "unparsed" | "failed", ref: string,
  ): Promise<void> => {
    try {
      await v.noteAttempt?.(db, target, cause);
    } catch (e) {
      deps.log?.(`재시도 기록 실패 ${ref}: ${formatRunError(e)}`);
    }
  };

  for (let i = 0; i < factories.length; i++) {
    const factory = factories[i];
    if (budget <= 0) {
      // 예산 소진 — 뒤 검증기는 auto 버킷까지 건너뛴다(헤더의 게이트 논리). 굶김을 로그가 말한다(저자 스펙
      // §4.8 — 목록 순서 기아의 관측 창; /status 대기 카드는 T8). 이름은 조립(팩토리 호출)로만 얻는다 —
      // 조립은 값싼 클로저이고 select는 부르지 않는다(순수·예산 무소비). 조립이 던지는 검증기는 '?'
      // (식별 불가여도 건너뜀 사실은 남는다 — 선별 실패 로그의 폴백과 같은 규율).
      const skipped = factories.slice(i).map((f) => {
        try { return f(verifierDeps).name; } catch { return "?"; }
      });
      deps.log?.(`예산 소진 — ${skipped.join("·")} 건너뜀`);
      break;
    }
    // 검증기 단위 격리(V-Task 5 리뷰 minor 1 → E-Task 3 리뷰 minor 1·2 확장) — 조립(factory)·선별은
    // 종 단위 try 밖이던 던짐 지점이다: 여기서 던지면 러너의 recordRun이 회차 summary를 {error}로
    // 대체해 **이미 끝난 A·B 집계가 이력에서 사라진다**. 격리를 러너(scripts/ — 테스트가 못 닿는다)가
    // 아니라 여기 두는 이유는 D와 달리 V의 루프 전체가 이 파일에 살기 때문이다: 이 try로 runVerify는
    // **던지지 않는 계약**이 되고(아래 종 단위 try와 합쳐서), 러너는 반환 tally를 요약에 싣기만 한다.
    // 목록화 후 격리 단위는 검증기다 — 한 검증기의 조립·선별 실패는 **그 검증기만** 스킵(뒤 검증기
    // 진행·이미 쌓인 tally 보존 — 로그가 검증기 이름을 말한다). A·B 요약 보존·D 진행은 러너 구조상
    // 자동이다. '?'는 조립 자체가 던져 이름조차 없는 경우의 폴백(식별 불가여도 실패는 로그에 남는다).
    let verifier: Verifier<unknown, unknown> | undefined;
    let sel: VerifierSelection<unknown>;
    try {
      verifier = factory(verifierDeps);
      sel = await verifier.select(db, budget);
    } catch (e) {
      deps.log?.(`실패 V 큐 선별(${verifier?.name ?? "?"}): ${formatRunError(e)} — 이 검증기만 스킵(뒤 검증기·A·B·D 집계 보존)`);
      continue;
    }
    tally = {
      ...tally,
      targetsV: tally.targetsV + sel.autoApprove.length + sel.autoReject.length + sel.verify.length,
    };
    // 선별 줄에 검증기 이름(저자 스펙 §4.8 — 둘째 검증기부터 어느 선별인지 식별). 예산 칸은 그 시점 잔여.
    deps.log?.(
      `V 큐 선별(${verifier.name}) — 어휘 ${sel.autoApprove.length}·명부 ${sel.autoReject.length}·검증 ${sel.verify.length}종(예산 ${budget})`,
    );

    // 1. auto 버킷 — LLM 없이 끝나는 대상부터 비운다(스펙 §4 선별 갈래 1·2의 *실행* — select는 순수
    //    읽기). 실행은 계약 멤버(applyAutoApprove/applyAutoReject — E-Task 3 승격)로: 러너는 검증기
    //    구체 함수를 모른다. 람다로 감싸 메서드 추출의 this 유실을 원천 차단한다.
    const autoJobs: { target: unknown; run: (d: Db, t: unknown) => Promise<VerifyOutcome> }[] = [
      ...sel.autoApprove.map((target) => ({ target, run: (d: Db, t: unknown) => verifier.applyAutoApprove(d, t) })),
      ...sel.autoReject.map((target) => ({ target, run: (d: Db, t: unknown) => verifier.applyAutoReject(d, t) })),
    ];
    for (const { target, run } of autoJobs) {
      // ref 조립(targetLabel 훅)도 try 안이다 — 훅이 던지면(무던짐 계약 위반 검증기) 그 대상만 실패
      // 착지시킨다(E-Task 3 리뷰 minor 2: try 밖 훅 호출은 "던지지 않는 계약"의 관통 구멍 —
      // recordRun의 {error} 대체로 A·B 집계가 소실된다). '?'는 라벨 불명 폴백 — 식별 불가여도 실패는
      // 로그에 남는다.
      let ref = `${verifier.name}/?`;
      try {
        ref = `${verifier.name}/${verifier.targetLabel(target)}`;
        const r = await run(db, target);
        tally = addPassVResult(tally, r);
        deps.log?.(passVTargetLine(ref, r, verifier.resultLogParts(r)));
      } catch (e) {
        tally = addPassVFailure(tally);
        deps.log?.(`실패 ${ref}: ${formatRunError(e)}`);
      }
    }

    // 2. verify 버킷 — 순차(헤더의 계약). await가 대상 사이의 순서를 강제한다.
    for (const target of sel.verify) {
      let ref = `${verifier.name}/?`; // 라벨 훅 실패 폴백 — 위 auto 루프와 동일 근거(리뷰 minor 2)
      try {
        ref = `${verifier.name}/${verifier.targetLabel(target)}`;
        // 진행 로그 — targetNote 훅이 있으면 그 설명(저자: "initial · 서재 8편 · 겹침 8/8"), 없으면
        // "카드 N장"(벤치마크 — 로그 바이트 불변). 훅 호출은 try 안(무던짐 계약의 봉인 — 위와 같은 근거).
        const note = verifier.targetNote ? verifier.targetNote(target) : `카드 ${verifier.cardCount(target)}장`;
        deps.log?.(`Pass V: ${ref} — ${note}`);
        const prompt = await verifier.buildPrompt(db, target);
        const raw = deps.callLlm(prompt, verifier.allowedTools);
        const verdict = verifier.parse(raw);
        if (verdict == null) {
          tally = addPassVUnparsed(tally);
          deps.log?.(`파싱 실패 ${ref} — 카드 pending 유지(다음 회차 재선정)`);
          await noteAttempt(verifier, target, "unparsed", ref); // 재시도 경로 1(저자 스펙 §4.7)
          continue;
        }
        const r = await verifier.apply(db, target, verdict);
        tally = addPassVResult(tally, r); // failed 착지(가드 0행 = 사람 우선)는 재시도로 세지 않는다
        deps.log?.(passVTargetLine(ref, r, verifier.resultLogParts(r)));
      } catch (e) {
        tally = addPassVFailure(tally);
        deps.log?.(`실패 ${ref}: ${formatRunError(e)}`);
        await noteAttempt(verifier, target, "failed", ref); // 재시도 경로 2 — 예외도 센다(영구 실패 저자의 예산 점유 차단)
      }
    }

    // 예산 차감 — 선별 수 기준(파싱 실패·예외도 호출·시도는 나갔다). select가 budget으로 잘라 오므로
    // 음수가 되지 않는다.
    budget -= sel.verify.length;
  }
  return tally;
}
```

확인: `npx tsc --noEmit` 0 · `npx vitest run tests/verify/run-verify-list.test.ts tests/verify/run-verify.test.ts` 전량 초록. 기존 `run-verify.test.ts`의 `"실패 V 큐 선별(benchmark):"`·`Pass V:` 순서 단언·`emptyPassVTally(0)` 동치가 그대로 초록인 것이 벤치마크 바이트 불변의 1차 증명.

- [ ] **Step 8: 무력화(뮤턴트 킬) 실측 — 각각 주입 → 지정 테스트만 빨강 확인 → 복원**

1. `run-verify.ts` verify 루프의 `await noteAttempt(verifier, target, "unparsed", ref);` 제거 → `run-verify-list.test.ts` "noteAttempt 훅: 파싱 실패·예외 두 경로…" **만** 빨강(`seen`에 `["a1","unparsed"]` 없음).
2. catch의 `await noteAttempt(verifier, target, "failed", ref);` 제거 → 같은 테스트만 빨강(`["b1","failed"]` 없음).
3. `const note = verifier.targetNote ? … : …` → `const note = \`카드 ${verifier.cardCount(target)}장\`` → "진행 로그: targetNote 훅…" 테스트만 빨강.
4. `deps.log?.(\`예산 소진 — …\`)` 줄 제거 → "예산 소진 break…" 테스트만 빨강.
5. `noteAttempt` 헬퍼의 `try/catch` 제거(훅 예외 관통) → "noteAttempt 훅이 던져도…" 테스트만 빨강(failedV 1·vCreated 1은 유지되나 `재시도 기록 실패` 로그 부재 + 훅 예외가 종 단위 catch로 흘러 failedV 1 — 그 단언 빨강).
6. `passVDoneLine`의 `if (t.vProfiled > 0)` 가드 제거(항상 잇기) → `run-verify.test.ts` passVDoneLine 테스트만 빨강.
7. `job-runs.ts` `pick("vCorrected", "저자 교정")` 제거 → `tests/ops/job-runs.test.ts` pass v 테스트만 빨강.

각 실측 후 `git diff --exit-code -- src/ tests/`가 **아닌** — 작업 트리에 타 세션 diff가 있으므로 — `git diff --stat -- src/verify src/ops/job-runs.ts src/notes/types.ts tests/verify tests/ops tests/notes`로 뮤턴트가 남지 않았는지(변경 파일 목록이 이 태스크의 의도 파일뿐·뮤턴트 줄 없음) 확인하고, `npx vitest run tests/verify tests/ops/job-runs.test.ts` 전량 초록 재확인. 보고에 "뮤턴트 7건 킬 실측"으로 기록.

- [ ] **Step 9: http-check 공용 승격 — 테스트 선작성 `tests/verify/http-check.test.ts`(신설) → 빨강(모듈 없음)**

```typescript
// 저자 스펙 §10 "defaultHttpCheck 공용 승격(E3 이월)" — 둘째 소비자(저자 검증기 links 실측, T5)가 생겨
// benchmark/factory.ts에서 src/verify/http-check.ts로 이사. 계약(2xx/3xx·던지지 않음·GET·redirect·8초)은
// tests/verify/run-verify.test.ts의 기존 describe가 **옛 경로(benchmark/factory 재수출)로** 바이트 불변을
// 증명한다(그 테스트 무변이 게이트). 여기는 이사 사실만 핀한다: 새 자리가 원본이고 옛 경로는 같은
// 함수 객체(복제가 아니라 재수출 — 두 벌이면 타임아웃·판독 규칙 드리프트).
import { describe, it, expect } from "vitest";
import { defaultHttpCheck, HTTP_CHECK_TIMEOUT_MS } from "@/verify/http-check";
import * as factory from "@/verify/benchmark/factory";

describe("http-check — 공용 승격(이사)", () => {
  it("benchmark/factory의 defaultHttpCheck·HTTP_CHECK_TIMEOUT_MS는 http-check의 재수출(같은 참조)", () => {
    expect(factory.defaultHttpCheck).toBe(defaultHttpCheck);
    expect(factory.HTTP_CHECK_TIMEOUT_MS).toBe(HTTP_CHECK_TIMEOUT_MS);
    expect(HTTP_CHECK_TIMEOUT_MS).toBe(8_000);
  });
});
```

`npx vitest run tests/verify/http-check.test.ts` → 모듈 해석 실패(빨강).

- [ ] **Step 10: http-check 이사 구현 — `src/verify/http-check.ts` 신설 · `benchmark/factory.ts:19-43` 재수출 · 헤더 정정**

`src/verify/http-check.ts`(본문은 `factory.ts:31-43` 바이트 그대로 이동):

```typescript
/**
 * URL 생사 실측 — 검증기 공용 조각. 저자 스펙 §10 "defaultHttpCheck 공용 승격(E3 이월)": E-Task 3이
 * "둘째 검증기가 실제로 쓰게 되면 그때 공용 자리로"라고 남긴 그 결정을, 저자 검증기의 links 실측
 * (src/verify/author/apply.ts — T5, benchmark/apply.ts measureLinks 동형)이 둘째 소비자가 되어 집행한다.
 * 본문은 benchmark/factory.ts에서 바이트 그대로 이사했고, factory.ts는 재수출로 옛 import 경로를 살린다
 * (tests/verify/run-verify.test.ts의 계약 테스트가 옛 경로로 바이트 불변을 증명 — 게이트).
 */

/** URL 실측 타임아웃(검증 라인 스펙 §4 "짧은 타임아웃" — 1종 실보강의 수동 curl 검수 감각·플랜 8초 확정). */
export const HTTP_CHECK_TIMEOUT_MS = 8_000;

/**
 * URL 생사 실측의 실전 조립(VerifierDeps.httpCheck의 기본값 — 러너 run-verify가 닫아 넘긴다). Node 전역
 * fetch + AbortSignal.timeout. redirect:"follow"라 최종 응답이 2xx면 true — 3xx가 최종으로 남는 경우
 * (Location 없는 3xx)도 통과다(스펙 §4 "2xx/3xx만 통과"). body는 즉시 닫는다(판독은 생사뿐 — 응답
 * 본문에 연결을 잡아 두지 않는다). **던지지 않는 계약**(타임아웃·네트워크 오류는 false) — apply는 이
 * 계약을 전제로 예외를 안 잡는다(스펙 §4 "실패한 항목만 버린다"). UA 없는 Node fetch라 봇 차단성 403으로
 * 산 링크가 버려질 수 있다(V-Task 5 T6 메모 — 수동 SQL 구제 수용).
 */
export async function defaultHttpCheck(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(HTTP_CHECK_TIMEOUT_MS),
    });
    res.body?.cancel().catch(() => {});
    return res.status >= 200 && res.status < 400;
  } catch {
    return false; // 던지지 않는 계약 — 타임아웃(TimeoutError)·DNS·연결 거부 전부 "죽은 URL"로 착지
  }
}
```

`benchmark/factory.ts:19-43`를 아래로 교체(`:3`의 "defaultHttpCheck" 언급은 "(defaultHttpCheck는 저자 T3에서 src/verify/http-check.ts로 재이사 — 재수출)"로 정정):

```typescript
// URL 실측은 공용 조각으로 이사(src/verify/http-check.ts — 저자 스펙 §10 E3 이월 해소). 이 재수출은 옛
// 경로(tests/verify/run-verify.test.ts의 계약 테스트)를 살리는 호환층이다 — 새 소비자는 http-check를 직접
// import한다(러너 run-verify가 그 첫째).
export { defaultHttpCheck, HTTP_CHECK_TIMEOUT_MS } from "@/verify/http-check";
```

확인: `npx vitest run tests/verify/http-check.test.ts tests/verify/run-verify.test.ts` 초록(후자의 `defaultHttpCheck — 던지지 않는 계약` describe 4건이 옛 경로로 그대로 초록 = 바이트 불변) · `npx tsc --noEmit` 0.

- [ ] **Step 11: parseLinks 일반화 — 테스트 선작성 `tests/notes/pass-d-parse.test.ts`(:2 import 확장 + 말미 describe) → 빨강**

`:2`를 `import { parsePassDOutput, parseLinks, parseBenchmarkLinks } from "@/notes/types";`로. 파일 말미:

```typescript
// parseLinks(저자 스펙 §4.4) — parseBenchmarkLinks의 kind 집합 인자화. 저자 검증기 파서(T5)가
// AUTHOR_LINK_KINDS로 같은 규율(reason 필수·kinds 밖 탈락·http(s)만·null/[] 구분)을 쓴다.
// parseBenchmarkLinks는 래퍼 — 위 "benchmark links·hfId" describe 전량이 바이트 불변의 증명이고, 여기는
// 일반화 층(임의 kind 집합·래퍼 동치)만 본다.
describe("parseLinks — kind 집합 인자화", () => {
  const KINDS = ["homepage", "scholar"] as const;

  it("kinds 밖 kind·reason 없음·비http는 버리고, 비배열은 null·전부 탈락은 []·공백은 다듬는다", () => {
    expect(parseLinks("none", KINDS)).toBeNull();
    expect(parseLinks(undefined, KINDS)).toBeNull();
    expect(parseLinks([{ kind: "github", url: "https://github.com/x", reason: "r" }], KINDS)).toEqual([]); // 벤치마크 kind는 저자 집합 밖
    expect(parseLinks([{ kind: "homepage", url: "https://x.org" }], KINDS)).toEqual([]); // reason 없음
    expect(parseLinks([{ kind: "homepage", url: "x.org", reason: "r" }], KINDS)).toEqual([]); // 프로토콜 생략
    expect(parseLinks([{ kind: "toString", url: "https://x.org", reason: "r" }], KINDS)).toEqual([]); // 프로토타입 키
    expect(parseLinks([null, 42, { kind: "scholar", url: " https://scholar.google.com/citations?user=abc ", reason: " 프로필 " }], KINDS))
      .toEqual([{ kind: "scholar", url: "https://scholar.google.com/citations?user=abc", reason: "프로필" }]);
  });

  it("parseBenchmarkLinks는 parseLinks(v, 벤치마크 4종)의 래퍼 — 같은 입력에 같은 출력(바이트 동일 동작)", () => {
    const raw = [
      { kind: "hf", url: "https://huggingface.co/datasets/x", reason: "HF" },
      { kind: "homepage", url: "https://x.org", reason: "저자 kind는 벤치마크 밖" },
      { kind: "toString", url: "https://x.org", reason: "프로토타입 키" },
    ];
    expect(parseBenchmarkLinks(raw)).toEqual(parseLinks(raw, ["official", "hf", "github", "paper"]));
    expect(parseBenchmarkLinks(raw)).toEqual([{ kind: "hf", url: "https://huggingface.co/datasets/x", reason: "HF" }]);
    expect(parseBenchmarkLinks("none")).toBeNull();
  });
});
```

`npx vitest run tests/notes/pass-d-parse.test.ts` → `parseLinks` 미export로 빨강.

- [ ] **Step 12: parseLinks 구현 — `src/notes/types.ts` :217-262 교체(클라 번들 규율 — 값 import 0)**

```typescript
/** 링크 kind의 런타임 검증 집합. `readonly K[]`가 아니라 `Record<K, true>`인 이유: 배열 타입은 SSOT에
 *  kind가 늘어도 옛 4종 배열이 그대로 만족해 드리프트가 조용하다 — 전 키를 강제하는 형태만 tsc가 잡는다
 *  (위 PASS_D 절 어휘·prompts.ts의 라벨 맵과 같은 규율). schema의 BENCHMARK_LINK_KINDS를 **값**으로 못
 *  가져오는 이유는 이 파일 헤더(클라이언트 번들)다 — 그래서 목록은 아래 Object.keys로 여기서 파생한다. */
const BENCHMARK_LINK_KIND_SET: Record<BenchmarkLinkKind, true> = {
  official: true, hf: true, github: true, paper: true,
};
const BENCHMARK_LINK_KINDS_RUNTIME = Object.keys(BENCHMARK_LINK_KIND_SET) as readonly BenchmarkLinkKind[];

/** http(s)만 통과 — LLM이 지어내기 쉬운 상대경로·프로토콜 생략·비웹 스킴(javascript: 등)을 막는다. */
function isHttpUrl(v: string): boolean {
  try {
    const protocol = new URL(v).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * links 배열 읽기 — **kind 집합 인자화**(저자 스펙 §4.4: 저자 검증기 파서가 AUTHOR_LINK_KINDS로 같은
 * 규율을 쓴다 — src/verify/author/parse.ts, T5). 규율: **reason 없는 항목은 버린다**(근거 없는 링크 금지
 * — Pass B `toProposal`의 quotes 강제와 동형·schema.ts links 컬럼 주석의 "파서가 강제"가 이 자리다).
 * `kinds` 밖 kind·http(s) 아닌 url도 버린다. 비배열·부재는 null(무응답) — 걸러서 남은 것이 없으면
 * [](탐색했는데 전부 무효/못 찾음)로, 두 갈래를 가른다(구분의 소비처는 PassDOutput 도크).
 * `kinds.includes`는 프로토타입 체인을 안 탄다("toString"은 kinds에 없으니 탈락 — 옛 Record 인덱스
 * 접근의 `=== true` 방어와 같은 결과, tests/notes/pass-d-parse.test.ts 프로토타입 키 단언이 핀).
 * 순수 함수·클라 번들 안전(헤더 규율 — 값 import 0). 저자 kinds는 서버 전용 파서가 schema 값으로 넘긴다.
 */
export function parseLinks<K extends string>(
  v: unknown,
  kinds: readonly K[],
): { kind: K; url: string; reason: string }[] | null {
  if (!Array.isArray(v)) return null;
  const out: { kind: K; url: string; reason: string }[] = [];
  for (const item of v) {
    const l = item as { kind?: unknown; url?: unknown; reason?: unknown } | null;
    if (l == null || typeof l !== "object") continue;
    const reason = typeof l.reason === "string" ? l.reason.trim() : "";
    if (reason === "") continue;
    if (typeof l.kind !== "string" || !(kinds as readonly string[]).includes(l.kind)) continue;
    const url = typeof l.url === "string" ? l.url.trim() : "";
    if (!isHttpUrl(url)) continue;
    out.push({ kind: l.kind as K, url, reason });
  }
  return out;
}

/**
 * 벤치마크 links 파서 — `parseLinks(v, 벤치마크 4종)`의 래퍼(저자 T3에서 일반화 — 바이트 동일 동작:
 * tests/notes/pass-d-parse.test.ts·tests/verify/benchmark-parse.test.ts 무변이 증명). export인 이유(검증 라인
 * V-Task 2): 벤치마크 검증기의 verdict 파서(src/verify/benchmark/parse.ts)가 같은 links 규율로 읽는다.
 */
export function parseBenchmarkLinks(v: unknown): PassDBenchmarkLink[] | null {
  return parseLinks(v, BENCHMARK_LINK_KINDS_RUNTIME);
}
```
(`isBenchmarkLinkKind` 함수는 소비자 0이 되므로 제거 — `:224-227`.)

확인: `npx vitest run tests/notes/pass-d-parse.test.ts tests/verify/benchmark-parse.test.ts tests/notes` 전량 초록(기존 프로토타입 키·SSOT 밖·비http·null/[] 단언 무변 = 바이트 동일 동작) · `npx tsc --noEmit` 0(`PassDBenchmarkLink`와 `{kind: BenchmarkLinkKind; url; reason}`는 구조 동일).

- [ ] **Step 13: 전량 + tsc + 커밋(경로 지정)**

```
npx tsc --noEmit
npx vitest run
```
기대: tsc 0 · 기존 전량 초록 + 신규 10건(run-verify +1·run-verify-list +6·http-check +1·pass-d-parse +2) — 실측 수를 보고에 기록(작업 트리에 타 세션 미커밋 테스트가 있어 총수는 1689+α). 그 뒤 위 "tsc 6자리" 실측 표·뮤턴트 7건·바이트 불변 근거(의식적 갱신 4자리 외 tests/verify 무변)를 보고 본문에 적는다.

```
git add src/verify/verifier.ts src/verify/run-verify.ts src/verify/http-check.ts src/verify/benchmark/factory.ts src/ops/job-runs.ts src/notes/types.ts tests/verify/run-verify.test.ts tests/verify/run-verify-list.test.ts tests/verify/http-check.test.ts tests/ops/job-runs.test.ts tests/notes/pass-d-parse.test.ts
git commit -m "feat: 저자 T3 — V 라인 계약 확장(outcome +3·훅 2·deps 1)·러너 로그 2줄·요약 키 3칸·http-check 공용 승격·parseLinks 일반화(벤치마크 바이트 불변)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```
`git status --short`로 이 태스크 파일 외(타 세션 diff·미추적 .claude/·output/)가 스테이지에 없음을 확인.

---

### T4: applySectionProposals 추출 — Pass D 절 인입 루프를 `classify/section-write.ts` 공용 함수로 (스펙 §4.5·§11 (10) — K · 순수 리팩터)

> **구현자 제약(재게시)**: `claude -p` 실행 금지 · 실DB 쓰기 금지(테스트는 PGlite `createTestDb`만) · 마이그레이션 적용 금지(이 태스크는 생성도 없음) · dev 서버 재시작 금지 · 미추적 `.claude/`·`storage/`·`output/` 커밋 금지 · 실 네트워크 금지 · **작업 트리의 다른 세션 변경 파일에 손대지 말 것**(`src/review/`·`src/app/inbox/inbox-filter.ts`·`src/app/api/palette/route.ts`·`src/app/graph/graph3-client.tsx`·`src/app/home/revisit-quote.tsx`·`src/app/inbox/*`·`src/app/nav-back.ts`·`src/app/papers/[id]/reader-shell.tsx`·`src/app/terms.ts`·`package.json`·`docs/ARCHITECTURE.md`의 기존 diff) — `git add`는 **경로 지정**만. 이 태스크가 만지는 파일은 아래 **Files** 4개뿐이다.

> **선행**: T1 완료 상태에서 시작한다 — 새 테스트가 `entityKind: "author"`로 절을 쓰고(`entity_sections`/`entity_revisions` enum에 `"author"`) `authors.slug`(NOT NULL)를 채운다. T1 이전에 돌리면 `npx tsc --noEmit`이 `"author"`를 거부한다(PGlite 런타임은 text enum이라 통과하지만 tsc 빨강 = 완료 조건 미달).

**Files:** Create `src/classify/section-write.ts` · Modify `src/notes/ingest-pass-d.ts`(`:1-22` 헤더 1문단 추가 · `:23-29` import · `:31-67` IngestPassDResult 도크·정의 · `:91-174` 트랜잭션 안 절 루프 → 호출 1건; `:176-218` benchmark 블록 **무변**) · Modify `src/classify/section-edit.ts:2-3`(도크 1줄 — "첫째 경로" 지목 정정) · Test Create `tests/classify/section-write.test.ts` · **무변(증명 대상)** `tests/notes/ingest-pass-d.test.ts`(33건 = it 28 + it.each 1(5행)) · `src/notes/run-pass-d.ts`(`addPassDResult :196-209`·`passDDoneLine :219-228` 무변 — 아래 표) · `src/notes/types.ts`(파서 무변)

**왜 순수 리팩터인가(코드 실측)**: `ingestPassD`의 절 루프(`ingest-pass-d.ts:106-174`)는 (a) `loadEntitySections(tx, …)` 재독 (b) `lockedAt` 가드→`skippedLocked++; continue` (c) null/"no_change"/본문 동일/변경 4갈래 판정 (d) 변경이면 `entitySections` upsert(`updatedAt` 손으로·`lockedAt` 미탑재) (e) 갈래 불문 `entityRevisions` 1행(before 항상·after/reason은 변경만·`sourcePaperId`·`reviewedPaperIds = target.baselinePaperIds`·`passDVersion = PASS_D_VERSION`·actor llm)로, **target에 의존하는 값은 `kind`·`id`·`baselinePaperIds`·`PASS_D_VERSION`·`sourcePaperId` 다섯뿐**이다. 그 다섯을 인자로 빼면 저자 검증기(`kind:'author'`·`libraryPaperIds`·`AUTHOR_PROFILE_VERSION`·`null`)가 같은 함수를 부른다(스펙 §4.5). benchmark links·hfId 블록(`:176-218`)은 절이 아니라 benchmarks 행이라 **남긴다**.

**SectionWriteTally ↔ 기존 PassDTally 갱신 재료 대응표**(`IngestPassDResult`를 `SectionWriteTally & { benchmark }`로 정의하므로 키가 글자 그대로 같다 — `addPassDResult`·`passDDoneLine`·테스트 `counts()` 헬퍼 전부 무변):

| SectionWriteTally 칸 | IngestPassDResult 칸(동일) | `addPassDResult`(run-pass-d.ts:196-209) 목적지 | 뜻(쓰기) |
|---|---|---|---|
| `created` | `created` | `dCreated` | 절 신설(upsert + `create` 이력) |
| `updated` | `updated` | `dUpdated` | 절 갱신(upsert + `update` 이력) |
| `noChange` | `noChange` | `dNoChange` | LLM이 보고 거절(`no_change` 이력·절 무변) |
| `unparsed` | `unparsed` | `dUnparsed` | 판정 없음 — null 제안(`no_change` 이력·절 무변) |
| `identical` | `identical` | `dIdentical` | 본문 글자 그대로 동일(`no_change` 이력·절 무변) |
| `skippedLocked` | `skippedLocked` | `dSkippedLocked` | 잠김 — 절·이력 **무기록** |
| 여섯 칸 합 = `SECTION_KEYS.length` | (동일) | `dSectionSumMismatch` 정합 검사 | 무변 |

> ⚠ 공용 이름표 계약의 `SectionWriteTally {created, updated, noChange, identical, skippedLocked}`에 **`unparsed`를 추가**한다(6칸). 근거: 잠김 여부는 함수 안(tx 재독)에만 있어 호출자가 "null 제안 수"에서 unparsed를 역산할 수 없다(정의 잠김+null·usage "no_change"면 tally만으로 어느 쪽이 noChange인지 구분 불가). 없으면 `tests/notes/ingest-pass-d.test.ts`의 `unparsed: 2`·`unparsed: 1` 단언이 바이트 불변으로 못 선다. T5의 `AuthorApplyResult`는 이 칸을 쓰지 않는다(`skippedLocked`만 승계).

- [ ] **Step 1: 실패 테스트 선작성 — `tests/classify/section-write.test.ts`(저자 kind로 "저장 경쟁 창" 2건 복제 + 재료 셋 1건)**

```typescript
/**
 * TDD tests: classify/section-write.ts (저자 사이클 T4 — Pass D 절 루프의 공용 추출)
 *
 * 이 파일이 지키는 것은 **호출자가 달라도 절 규칙은 하나**라는 사실이다. 규칙 본체(create/update/no_change·
 * 본문 동일·단일 출구·원자성·수렴)는 첫 호출자의 테스트(tests/notes/ingest-pass-d.test.ts 33건 — 이 추출에서
 * 바이트 불변)가 이미 전부 지키고 있으므로, 여기서는 둘째 호출자(저자 검증기 — 스펙 §4.5)의 kind로
 *   ① 함수가 호출자의 스냅샷이 아니라 **넘겨받은 tx로 절을 재독**해 잠금을 집행하는가(저장 경쟁 창 2건 복제 —
 *      스펙 §11 (10). 저자 검증기의 프롬프트는 회차 시작 시점의 절로 만들어지고, 그 뒤 창에서 사용자가 프로필 절을
 *      직접 써서 잠글 수 있다 — 결정 8 "잠긴 절은 버튼 갱신도 스킵"의 집행 지점이 바로 이 재독이다)
 *   ② 호출자가 넘긴 재료 셋(reviewedPaperIds·version·sourcePaperId)이 그대로 이력·절에 실리는가
 * 만 본다. 저자 kind인 이유: author는 Pass D 경로가 **없어**(ENRICH_SCHEDULE on_demand — 스펙 §6) ingestPassD를
 * 거치지 않고 절을 쓰는 첫 kind다 — 이 함수의 존재 이유 그 자체다.
 */
import { describe, it, expect } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, papers, entitySections, entityRevisions } from "@/db/schema";
import type { SectionKey } from "@/classify/entity-description";
import { applySectionProposals, type SectionWriteTally } from "@/classify/section-write";

const OLD_AT = new Date("2026-01-01T00:00:00Z");
const LOCKED_AT = new Date("2026-08-07T00:00:00Z");

/**
 * 저자 검증기의 재료 셋(스펙 §4.5 — reviewedPaperIds: libraryPaperIds · version: AUTHOR_PROFILE_VERSION ·
 * sourcePaperId: null). version 문자열은 T5의 상수와 같은 값이지만 **import하지 않는다** — 이 테스트는 T5 이전에
 * 서야 하고, 이 함수는 버전 문자열의 뜻을 모른다(그대로 싣는 것만이 계약).
 */
const AUTHOR_OPTS = { reviewedPaperIds: [] as string[], version: "ap1", sourcePaperId: null };

/** 기대 집계(ingest-pass-d.test.ts의 counts 헬퍼와 같은 이유 — 0인 칸을 일일이 적지 않되 검사는 전 칸). */
function counts(over: Partial<SectionWriteTally>): SectionWriteTally {
  return { created: 0, updated: 0, noChange: 0, unparsed: 0, identical: 0, skippedLocked: 0, ...over };
}

/** 저자 행 하나 — T1의 slug NOT NULL을 채운다. 논문 링크는 필요 없다(이 함수는 게이트를 거치지 않는다). */
async function seedAuthor(db: TestDb, name: string, slug: string) {
  const [a] = await db.insert(authors).values({ name, slug }).returning();
  return a;
}

/** 저자 절 하나. `updatedAt`을 과거로 못박아 "덮이지 않았다"를 시각으로도 볼 수 있게 한다. */
async function seedSection(
  db: TestDb, entityId: string, key: SectionKey,
  opts: { text: string; locked?: boolean; actor?: "llm" | "user"; version?: string | null },
) {
  await db.insert(entitySections).values({
    entityKind: "author", entityId, sectionKey: key, text: opts.text,
    actor: opts.actor ?? "llm",
    lockedAt: opts.locked ? LOCKED_AT : null,
    passDVersion: opts.version === undefined ? "ap0-old" : opts.version,
    updatedAt: OLD_AT,
  });
}

async function sectionOf(db: TestDb, entityId: string, key: SectionKey) {
  const [row] = await db.select().from(entitySections).where(and(
    eq(entitySections.entityKind, "author"),
    eq(entitySections.entityId, entityId),
    eq(entitySections.sectionKey, key),
  ));
  return row;
}

/** 이력 전량을 절 키 순으로(같은 tx라 createdAt이 같을 수 있다 — ingest-pass-d.test.ts revisionsOf 동형). */
async function revisionsOf(db: TestDb) {
  const rows = await db.select().from(entityRevisions);
  return rows.sort((a, b) => (a.sectionKey < b.sectionKey ? -1 : a.sectionKey > b.sectionKey ? 1 : 0));
}

describe("applySectionProposals — 저장 경쟁 창(저자 kind — 호출자 스냅샷이 아니라 tx 재독)", () => {
  it("🔴 호출 직전 사용자가 만들어 잠근 절(호출자 스냅샷엔 없던 절)을 덮지 않는다 — 절·이력 무기록", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, "Ilya Sutskever", "ilya-sutskever");
    // 호출자(저자 검증기)의 프롬프트는 회차 시작 시점의 절로 만들어졌다 — 그때 definition은 없었다.
    // 창: 사용자가 프로필 절을 직접 써서 잠갔다(section-editor 저장 = 잠금 — actor user·passDVersion null).
    await seedSection(db, a.id, "definition", {
      text: "창에서 쓴 내 프로필", locked: true, actor: "user", version: null,
    });

    const tally = await db.transaction((tx) => applySectionProposals(
      tx, { kind: "author", id: a.id },
      { definition: { text: "낡은 스냅샷으로 덮어쓰기", reason: "경쟁" }, usage: "no_change" },
      AUTHOR_OPTS,
    ));

    // 스냅샷 판정이면 created 1이 되고 사용자 본문이 사라진다(before null — 복구 원본도 없다).
    expect(tally).toEqual(counts({ noChange: 1, skippedLocked: 1 }));
    const sec = await sectionOf(db, a.id, "definition");
    expect(sec.text).toBe("창에서 쓴 내 프로필");
    expect(sec.actor).toBe("user");
    expect(sec.lockedAt).not.toBeNull();
    expect(sec.updatedAt.getTime()).toBe(OLD_AT.getTime());
    // 잠긴 절은 검토하지 않았으므로 그 절의 이력도 없다(usage의 no_change 1행만).
    expect((await revisionsOf(db)).map((x) => x.sectionKey)).toEqual(["usage"]);
  });

  it("LLM이 만든 절이 창에서 잠겨도 같다 — 갱신 갈래도 재독 값으로 판정한다", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, "Naman Goyal", "naman-goyal");
    // 스냅샷 시점: 최초 프로필(LLM)이 있고 잠기지 않았다.
    await seedSection(db, a.id, "definition", { text: "LLM 첫 프로필" });
    // 창: 사용자가 본문을 고쳐 저장(=잠금)했다.
    await db.update(entitySections).set({
      text: "창에서 고친 내 프로필", actor: "user", lockedAt: LOCKED_AT, passDVersion: null,
    }).where(and(
      eq(entitySections.entityKind, "author"),
      eq(entitySections.entityId, a.id),
      eq(entitySections.sectionKey, "definition"),
    ));

    const tally = await db.transaction((tx) => applySectionProposals(
      tx, { kind: "author", id: a.id },
      { definition: { text: "갱신 시도", reason: "경쟁" }, usage: "no_change" },
      AUTHOR_OPTS,
    ));

    expect(tally).toEqual(counts({ noChange: 1, skippedLocked: 1 }));
    expect((await sectionOf(db, a.id, "definition")).text).toBe("창에서 고친 내 프로필");
    expect((await revisionsOf(db)).map((x) => x.sectionKey)).toEqual(["usage"]);
  });
});

describe("applySectionProposals — 호출자 재료 셋", () => {
  it("reviewedPaperIds·version·sourcePaperId가 호출자 값 그대로 이력에 실리고, 만든 절의 passDVersion도 version이다", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, "Kaiming He", "kaiming-he");
    // 서재 논문 2편 — 저자 apply는 libraryPaperIds를 기준선으로 넘긴다(스펙 §4.5). 링크 테이블은 필요 없다
    // (jsonb 값이지 FK가 아니다 — 여기 계약은 "넘긴 값이 그대로 실린다"뿐).
    const ids = (await db.insert(papers).values([{ title: "p0" }, { title: "p1" }]).returning())
      .map((p) => p.id).sort();

    const tally = await db.transaction((tx) => applySectionProposals(
      tx, { kind: "author", id: a.id },
      // usage null = 판정 없음(저자 파서의 PII 게이트가 그 절만 null로 착지시킨 형태) — unparsed로 세고 이력은 남는다.
      { definition: { text: "누구인가 본문", reason: "첫 프로필" }, usage: null },
      { reviewedPaperIds: ids, version: "ap1", sourcePaperId: null },
    ));

    expect(tally).toEqual(counts({ created: 1, unparsed: 1 }));
    const sec = await sectionOf(db, a.id, "definition");
    expect(sec.entityKind).toBe("author");
    expect(sec.actor).toBe("llm");
    expect(sec.lockedAt).toBeNull();
    expect(sec.passDVersion).toBe("ap1");

    const revs = await revisionsOf(db);
    expect(revs.map((x) => [x.sectionKey, x.action])).toEqual([["definition", "create"], ["usage", "no_change"]]);
    for (const rev of revs) {
      expect(rev.entityKind).toBe("author");
      expect(rev.reviewedPaperIds).toEqual(ids);
      expect(rev.passDVersion).toBe("ap1");
      expect(rev.sourcePaperId).toBeNull();
      expect(rev.actor).toBe("llm");
    }
    expect(revs[0].after).toBe("누구인가 본문");
    expect(revs[0].reason).toBe("첫 프로필");
    expect(revs[1].after).toBeNull();
    expect(revs[1].reason).toBeNull();
  });
});
```

- [ ] **Step 2: 빨강 확인**

```
npx vitest run tests/classify/section-write.test.ts
```
기대: 모듈 부재로 파일 전체 실패(`Failed to resolve import "@/classify/section-write"` 또는 `Cannot find module` — 문구는 vitest 로더 메시지). 초록이면 경로가 틀린 것이다.

- [ ] **Step 2-b: Partial 계약 테스트 추가** — `tests/classify/section-write.test.ts`의 첫 describe 안에 it 1건을 더한다(RED — Step 3 전엔 함수가 없다):

```ts
  it("키가 없는 절은 행도 집계도 남기지 않는다(Partial — 저자 ambiguous 갈래가 usage만 넘긴다)", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(authors).values({ name: "A", slug: "a" }).returning();
    const tally = await db.transaction((tx) => applySectionProposals(
      tx, { kind: "author", id: a.id }, { usage: { text: "서재 궤적", reason: "r" } },
      { reviewedPaperIds: [], version: "ap1", sourcePaperId: null },
    ));
    expect(tally).toMatchObject({ created: 1, skippedLocked: 0, unparsed: 0, noChange: 0 });
    const revs = await db.select().from(entityRevisions).where(eq(entityRevisions.entityId, a.id));
    expect(revs.map((r) => r.sectionKey)).toEqual(["usage"]); // definition 행 없음
  });
```

- [ ] **Step 3: `src/classify/section-write.ts` 신설 — 루프 본체를 `ingest-pass-d.ts:106-173`에서 글자 그대로 옮긴다**(치환은 `target.kind→entity.kind` · `target.id→entity.id` · `out[key]→proposals[key]` · `PASS_D_VERSION→opts.version` · `target.baselinePaperIds→opts.reviewedPaperIds` · `sourcePaperId→opts.sourcePaperId` · `result.x++→tally.x++` 여섯 종류뿐)

```typescript
/**
 * LLM 절 제안의 공용 쓰기 — `entity_sections` upsert + `entity_revisions` 이력을 **한 함수**로.
 * `entity_sections`에 쓰는 경로는 둘뿐이다: 이 파일(LLM — Pass D 인입·저자 검증기)과 section-edit.ts
 * (사용자 — 저장이 곧 잠금).
 *
 * 2026-09 저자 사이클(스펙 §4.5)에서 notes/ingest-pass-d.ts의 절 루프를 그대로 옮겼다(바이트 불변 —
 * tests/notes/ingest-pass-d.test.ts 전량이 증명). 추출한 이유: author kind는 Pass D 경로가 **없고**
 * (ENRICH_SCHEDULE on_demand — 스펙 §6) 절은 V 저자 검증기가 쓴다. 같은 절 규칙(잠금·create/update/
 * no_change·본문 동일·단일 출구)을 두 벌로 두면 한쪽만 고쳐지는 드리프트가 생기고, 그 규칙의 핵심이
 * 사용자 잠금 존중(결정 8)이라 드리프트는 곧 사용자 본문 파괴다.
 *
 * 호출자마다 다른 것은 **재료 셋(opts)**뿐이다 — 이 함수는 셋의 뜻을 모르고 그대로 싣는다:
 *   - reviewedPaperIds — 이력의 기준선. Pass D = target.baselinePaperIds(게이트 차집합의 피감수 —
 *     ingest-pass-d.ts 주석) · 저자 = libraryPaperIds(서재 논문 전량 — 갱신 후보 배너 "새 논문 N편"의 재료).
 *   - version — 절·이력의 passDVersion("그 절을 만든 프롬프트 버전" — Pass D = PASS_D_VERSION · 저자 =
 *     AUTHOR_PROFILE_VERSION. schema.ts 컬럼 주석이 그렇게 넓혀져 있다).
 *   - sourcePaperId — 촉발 논문(Pass D = 새 논문이 정확히 한 편일 때 그 논문 · 저자 = null).
 *
 * 판정 규칙(호출자 불문 하나 — ingest-pass-d.ts 헤더의 단일 출구 원칙 그대로):
 *   - 잠긴 절(`lockedAt ≠ null`)은 절도 이력도 건드리지 않는다 — 검토하지 않았으므로 no_change가 **아니다**
 *     (no_change는 "봤고 바꿀 게 없었다"). 전 절 잠김이면 아무것도 남기지 않는다 — 그 수렴은 호출자의
 *     몫이다(Pass D = 게이트의 allSectionsLocked 제외 · 저자 = apply 첫 문장 마커 UPDATE — 스펙 §4.7).
 *   - null(판정 없음)·"no_change"·본문 동일은 **쓰기가 같고**(이력에 no_change 1행) 집계만 가른다
 *     (SectionWriteTally 도크).
 *   - 변경은 upsert(updatedAt 손으로·lockedAt 미탑재) + create/update 이력(before/after/reason).
 *   - 절의 현재 상태는 **넘겨받은 tx로 재독한다** — 호출자가 들고 온 스냅샷(EnrichTarget.sections·저자
 *     프롬프트의 절 본문)을 판정에 쓰지 않는다. 스냅샷과 이 쓰기 사이의 창(분~시간 — Pass D는 논문 루프
 *     전체, 저자는 프롬프트 빌드~claude -p 응답)에서 사용자가 저장(=잠금)하면 스냅샷 판정은 그 잠금을
 *     못 보고 본문을 덮는다 — 절이 스냅샷에 없었다면 이력 before가 null이라 되돌릴 원본조차 없다.
 *     재독이 마지막 방어선이다(계약: tests/notes "저장 경쟁 창" 2건 + tests/classify/section-write 저자판 2건).
 *
 * ⚠ 트랜잭션을 **열지 않는다** — `tx`를 받는다. 원자성의 단위는 호출자의 것이다(ingestPassD = 절 전부 +
 * 이력 + benchmark 카드 · 저자 apply = 전이 가드 + 정체성 + 절 + links가 한 tx — 스펙 §4.5). 여기서
 * 트랜잭션을 열면 중첩 세이브포인트가 되어 호출자의 나머지 쓰기와 절이 따로 되돌아갈 수 있다.
 * ⚠ 조기 return 없음 — 잠기지 않은 모든 절이 이력 1행을 남긴다(기준선 갱신 = 수렴).
 */
import { entityRevisions, entitySections, SECTION_KEYS } from "@/db/schema";
import type { Db } from "@/db/client";
import type { PassDSectionOutput } from "@/notes/types";
import { loadEntitySections, type EntityKind, type SectionKey } from "./entity-description";

/**
 * 절별 제안. 원소 어휘는 Pass D 파서의 것(notes/types.ts `toPassDSection` — 제안 {text, reason} ·
 * "no_change" · null = 판정 없음). 저자 검증기 파서(verify/author/parse.ts)도 같은 어휘로 돌려준다 —
 * `PassDOutput`은 이 타입에 links·hfId를 얹은 교차 타입이라 그대로 넘길 수 있다.
 */
// Partial인 이유(코디네이터 결정 — 저자 ambiguous 갈래 §5.1): 키가 **없는** 절은 아예 건드리지 않는다(행 없음·집계
// 없음). null(판정 없음 → no_change 행)과 다르다. ingestPassD는 언제나 두 키를 다 넘기므로 바이트 불변.
export type SectionProposals = Partial<Record<SectionKey, PassDSectionOutput>>;

/**
 * 절 갈래별 집계. **전부 러너 로그용이고, 존재 이유는 하나다 — 조용히 사라지는 것을 없앤다.**
 *
 * `noChange`와 `unparsed`를 가른 것이 이 타입에서 제일 중요한 결정이다. 둘 다 쓰기는 같지만(이력에
 * `no_change` 1행) 뜻이 정반대다: `noChange`는 LLM이 **판단해서 거절한 것**이고, `unparsed`는 판단이
 * 아예 없는 것이다(무응답·형식 위반·`reason` 없는 제안·저자 파서의 PII 게이트 — 파서가 null로 착지시킨
 * 전부). **합치지 말 것** — Pass D 설계 §9의 지표가 `noChange` 비율로 "LLM이 실제로 거절하는가"를 묻는데,
 * 합친 값은 전면 고장을 "거절 100%"라는 건강한 숫자로 읽는다(그 논증 전문은 커밋 `1c9efc9`).
 *
 * `identical`은 LLM이 제안을 보냈는데 본문이 현재와 글자 그대로 같은 경우다(거절한 것이 아니라 같은 것을
 * 다시 쓴 것이라 "매번 뭐라도 쓴다"의 증거). 쓰기는 `no_change`로 착지한다(아래 판정부).
 *
 * `skippedLocked`는 잠김이 아닌 나머지 다섯 칸과 달리 **이력조차 없다**. 여섯 칸의 합은 항상
 * `SECTION_KEYS.length`다(run-pass-d.ts `addPassDResult`의 dSectionSumMismatch가 그 정합을 감시한다).
 *
 * ⚠ **재시도할지 기준선을 전진시킬지는 여기서 정하지 않는다** — 호출자·러너의 몫이다. 이 함수는 어떤
 * 경로로 끝나든 기준선을 남기고, 그 사실을 이 숫자로 **보이게만** 만든다.
 */
export type SectionWriteTally = {
  created: number;
  updated: number;
  noChange: number;
  unparsed: number;
  identical: number;
  skippedLocked: number;
};

export async function applySectionProposals(
  tx: Db,
  entity: { kind: EntityKind; id: string },
  proposals: SectionProposals,
  opts: { reviewedPaperIds: string[]; version: string; sourcePaperId: string | null },
): Promise<SectionWriteTally> {
  const tally: SectionWriteTally = {
    created: 0, updated: 0, noChange: 0, unparsed: 0, identical: 0, skippedLocked: 0,
  };

  // 재독(헤더의 "마지막 방어선"). 판정 기준은 `lockedAt` 하나(근거는 schema.ts 컬럼 주석 — actor가
  // 'user'여도 해제된 절은 열려 있다). 읽기는 로더 하나만 거친다(schema.ts entity_sections 헤더).
  const fresh = (await loadEntitySections(tx, entity.kind, [entity.id])).get(entity.id) ?? {};
  for (const key of SECTION_KEYS) {
    if (!(key in proposals)) continue; // 키 부재 = 이 절은 이번 호출의 대상이 아니다(잠김 집계도 안 한다)
    const cur = fresh[key];
    if (cur?.lockedAt != null) {
      tally.skippedLocked++;
      continue;
    }

    const proposal = proposals[key];
    // 세 갈래가 **쓰기는 같고(이력에 no_change 1행) 뜻이 다르다**. 집계에서 가르는 이유는 타입 도크에.
    //   null      → 판정 자체가 없다(무응답·형식 위반·근거 없는 제안·PII 게이트). 조기 return 금지(헤더).
    //   no_change → LLM이 보고 거절했다.
    //   본문 동일 → 제안은 왔는데 현재 본문과 글자 그대로 같다. **정규화 없이 비교한다**(공백까지 같아야
    //               같다) — 여기서 정규화하면 "무엇이 같은가"가 이 파일에만 있는 숨은 규칙이 된다.
    const unparsed = proposal == null;
    const identical = proposal != null && proposal !== "no_change" && proposal.text === cur?.text;
    const changed = proposal != null && proposal !== "no_change" && !identical;

    if (changed) {
      const values = {
        entityKind: entity.kind,
        entityId: entity.id,
        sectionKey: key,
        // 길이 상한이 없다(컬럼도 text). 프롬프트의 분량 지시만이 유일한 제어다.
        text: proposal.text,
        actor: "llm" as const,
        passDVersion: opts.version,
        // defaultNow()는 insert 전용이라 upsert 경로에서 손으로 넣어야 실제로 갱신된다
        // (ingest-note.ts:49·policy-store.ts와 같은 함정 — set: values로 재사용되어 update에도 실린다).
        updatedAt: new Date(),
      };
      // `set`에 `lockedAt`이 없는 것이 의도다 — 잠금은 사용자의 것이라 LLM 경로가 만지지 않는다
      // (위 가드가 이미 잠긴 절을 걸러내므로 여기 오는 절은 잠기지 않았지만, 값을 안 싣는 편이 안전하다).
      await tx.insert(entitySections).values(values).onConflictDoUpdate({
        target: [entitySections.entityKind, entitySections.entityId, entitySections.sectionKey],
        set: values,
      });
      if (cur === undefined) tally.created++;
      else tally.updated++;
    } else {
      // 셋 다 절을 다시 쓰지 않으므로 절의 passDVersion·updatedAt도 갱신되지 않는다 — 그 컬럼은
      // "이 텍스트를 만든 버전"이지 "마지막으로 검토한 버전"이 아니다(schema.ts 컬럼 주석).
      // 검토했다는 사실은 아래 이력에만 남고, 게이트는 그 이력을 본다.
      //
      // 본문이 같은 경우도 여기로 온다 — update로 남기면 `before === after`인 빈 diff 행이 쌓이고,
      // 화면이 그 행을 "이 논문 때문에 갱신"으로 주장한다(Pass D 설계 §6·§11 · 커밋 `1c9efc9`).
      if (unparsed) tally.unparsed++;
      else if (identical) tally.identical++;
      else tally.noChange++;
    }

    await tx.insert(entityRevisions).values({
      entityKind: entity.kind,
      entityId: entity.id,
      sectionKey: key,
      action: changed ? (cur === undefined ? "create" : "update") : "no_change",
      // before는 어느 갈래든 남긴다 — no_change 행도 "그때 본문이 무엇이었는지"를 알아야 이력이 읽힌다.
      before: cur?.text ?? null,
      after: changed ? proposal.text : null,
      reason: changed ? proposal.reason : null,
      sourcePaperId: opts.sourcePaperId,
      // 다음 회차의 기준선 — 값의 규칙(무엇을 넘기는가)은 호출자의 것이다(헤더 opts 도크).
      reviewedPaperIds: opts.reviewedPaperIds,
      passDVersion: opts.version,
      actor: "llm",
    });
  }

  return tally;
}
```

- [ ] **Step 4: `src/notes/ingest-pass-d.ts` 재배선(4군데) + `section-edit.ts` 도크 1줄**

(4-a) `:23-29` import 블록을 통째로 아래로 교체(`entityRevisions`·`entitySections`·`SECTION_KEYS`·`loadEntitySections`는 더 이상 이 파일에서 쓰지 않는다 — 남기면 eslint/tsc unused):

```typescript
import { and, eq, isNull, ne } from "drizzle-orm";
import { benchmarks } from "@/db/schema";
import type { Db } from "@/db/client";
import type { EnrichTarget } from "@/classify/enrich-targets";
import { applySectionProposals, type SectionWriteTally } from "@/classify/section-write";
import { parsePassDOutput } from "./types";
import { PASS_D_VERSION } from "./prompts";
```

(4-b) `:31-67`(IngestPassDResult 도크+정의)을 아래로 교체 — 여섯 칸의 도크는 `SectionWriteTally`로 이사했고, 여기엔 benchmark 칸 도크만 남는다. **키 집합은 글자 그대로 같다**(테스트 `counts()`·`addPassDResult`·`passDDoneLine` 무변):

```typescript
/**
 * 인입 결과 = 절 여섯 칸(`SectionWriteTally` — classify/section-write.ts. 여섯 칸의 뜻·"합치지 말 것"
 * 규율은 그 타입 도크) + benchmark 카드 결과. 교차 타입인 이유: 러너 집계(run-pass-d.ts `addPassDResult`)와
 * job_runs.summary 키가 여섯 칸 이름에 묶여 있어, 절 쓰기가 공용 함수로 나가도 이 형상은 바이트 불변이어야
 * 한다 — 이름을 두 벌로 두면 한쪽만 바뀐다.
 */
export type IngestPassDResult = SectionWriteTally & {
  /**
   * benchmark 전용 links·hfId 인입 결과(Task 5) — benchmark가 아니면 null. 절 여섯 칸(단위: 절)과
   * 합산되지 않고 `PassDTally`에도 안 올라간다(job_runs.summary의 키 집합은 계약이라 가볍게 못 늘린다
   * — NoteRunSummary satisfies) — 소비처는 러너 로그 한 줄(`passDDoneLine`)이다.
   * `hfIdConflict` = 다른 벤치마크가 이미 그 hfId를 갖고 있어 **그 필드만 포기**했다(아래 판정부의
   * 근거 주석). 참이면 hfIdFilled는 항상 false다.
   */
  benchmark: null | { linksFilled: boolean; hfIdFilled: boolean; hfIdConflict: boolean };
};
```

(4-c) `:91-174`(`await db.transaction(async (tx) => {` 다음 줄부터 절 `for` 루프 닫는 `}`까지 — 즉 재독 주석 `:92-105`·`const fresh` `:106`·`for (const key of SECTION_KEYS) { … }` `:107-174`)를 아래 호출 1건으로 교체. **`:81-90`의 원자성 주석은 그대로 두고** 그 마지막 문장 뒤에 한 줄을 덧붙인다(`* 남아 재시도된다 = 실패의 옳은 처리.` 다음 줄): ` * applySectionProposals는 트랜잭션을 열지 않고 이 tx를 받는다 — 원자성의 단위가 여기(엔티티) 것임을 그 시그니처가 말한다.` `:176-218`(benchmark 블록)과 `:219-222`는 무변:

```typescript
  await db.transaction(async (tx) => {
    // 절 루프는 공용 applySectionProposals(classify/section-write.ts)다 — 잠긴 절 스킵·create/update/
    // no_change·본문 동일·**트랜잭션 안 재독**이 전부 거기 산다(둘째 호출자 = V 저자 검증기, 저자 스펙
    // §4.5). 여기 남는 것은 Pass D만의 재료 셋이다:
    //   reviewedPaperIds = baselinePaperIds — newPaperIds가 아닌 것이 핵심이다. 차집합의 피감수라 이미 본
    //                      논문을 빼면 그 논문들이 영원히 "새 논문"으로 남는다. 상한 회차에는 게이트의 링크
    //                      전량이 아니라 capEnrichTarget이 줄인 값이다(CappedEnrichTarget 도크).
    //   version          = PASS_D_VERSION(이 절을 만든 프롬프트 버전 — 게이트의 버전 조건이 이 값으로 수렴).
    //   sourcePaperId    = 위 규칙(정확히 한 편일 때만).
    // 여섯 칸은 그대로 result에 싣는다 — IngestPassDResult = SectionWriteTally & {benchmark}라 키가 같다.
    Object.assign(result, await applySectionProposals(tx, { kind: target.kind, id: target.id }, out, {
      reviewedPaperIds: target.baselinePaperIds,
      version: PASS_D_VERSION,
      sourcePaperId,
    }));

    // ── benchmark 전용: links·hfId 인입(벤치마크 엔티티 Task 5) ─────────────────────────────
```

(4-d) 헤더 `:11-16` 문단(잠긴 절 예외) 바로 뒤, `:18`의 `⚠ benchmark` 문단 앞에 한 문단 삽입:

```typescript
 *
 * 절 루프의 본체(재독·잠긴 절 스킵·4갈래 판정·upsert·이력)는 2026-09 저자 사이클에서
 * `classify/section-write.ts`의 `applySectionProposals`로 추출됐다(스펙 §4.5 — V 저자 검증기가 같은 함수를
 * 부른다). 이 파일에 남은 것은 Pass D의 재료 셋(기준선 baselinePaperIds·PASS_D_VERSION·촉발 논문)과
 * benchmark 카드다 — 위 두 문단의 규율(단일 출구·잠긴 절 예외)은 그 함수의 헤더에 같은 문장으로 산다.
```

(4-e) `src/classify/section-edit.ts:2-3`의 `(첫째는 notes/ingest-pass-d.ts)`를 `(첫째는 classify/section-write.ts의 applySectionProposals — LLM 경로: Pass D 인입·저자 검증기)`로 교정(도크만 — 코드 무변).

- [ ] **Step 5: 초록 + tsc**

```
npx vitest run tests/classify/section-write.test.ts tests/notes/ingest-pass-d.test.ts
npx tsc --noEmit
```
기대: `Test Files  2 passed (2)` · `Tests  37 passed (37)`(34 + 3) · tsc 출력 없음(exit 0). `tests/notes/ingest-pass-d.test.ts`는 **한 글자도 고치지 않았어야** 한다 — `git diff --stat -- tests/notes/` 출력이 비어 있어야 함.

- [ ] **Step 6: 전량**

```
npx vitest run
```
기대: 전 파일 초록(총수는 T1~T3 결과 + 3). 빨강이 나면 이 태스크의 변경으로 빨개질 수 있는 파일은 `tests/notes/ingest-pass-d.test.ts`·`tests/notes/run-pass-d.test.ts`·`tests/classify/section-edit.test.ts`뿐이다 — 그 밖의 빨강은 타 세션 미커밋 변경(작업 트리 주의)이므로 손대지 말고 보고에 적는다.

- [ ] **Step 7: 커밋(경로 지정)**

```
git add src/classify/section-write.ts src/notes/ingest-pass-d.ts src/classify/section-edit.ts tests/classify/section-write.test.ts
git commit -m "refactor: 저자 T4 — Pass D 절 인입 루프를 applySectionProposals(classify/section-write.ts)로 추출 (스펙 §4.5 · 바이트 불변 · 저자 kind 경쟁 창 2건)

- ingestPassD의 절 루프(재독·잠금 스킵·4갈래·upsert·이력)를 공용 함수로 — 호출자는 재료 셋(reviewedPaperIds·version·sourcePaperId)만 넘긴다
- IngestPassDResult = SectionWriteTally & {benchmark} — 여섯 칸 키 동형(addPassDResult·passDDoneLine·tests/notes 33건 무변)
- SectionWriteTally에 unparsed 칸(계약 5칸+1 — 잠김이 함수 안에만 있어 호출자가 역산 불가)
- tests/classify/section-write.test.ts: 저자 kind 저장 경쟁 창 2건 + 재료 셋 1건

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>"
```

- [ ] **Step 8: 무력화(뮤턴트 킬) 2건 + 복원 확인** — 커밋 뒤에 한다(복원 = 그 파일만 `git checkout`).

M1 — `src/classify/section-write.ts`의 잠금 가드 3줄(`if (cur?.lockedAt != null) { tally.skippedLocked++; continue; }`)을 지운다 →
```
npx vitest run tests/notes/ingest-pass-d.test.ts tests/classify/section-write.test.ts
```
기대 빨강 **정확히 7건**: ingest-pass-d "저장 경쟁 창" 2건 + "잠긴 절" 3건 + section-write "저장 경쟁 창" 2건(나머지 30건 초록). 복원: `git checkout -- src/classify/section-write.ts`.

M2 — `src/notes/ingest-pass-d.ts` 호출부의 `reviewedPaperIds: target.baselinePaperIds`를 `target.newPaperIds`로 바꾼다 →
```
npx vitest run tests/notes/ingest-pass-d.test.ts
```
기대 빨강: "no_change도 이력을 남기고 reviewedPaperIds가 현재 링크 전량이다"·"새 논문이 한 편이면 그 논문을 출처로 남긴다"(reviewedPaperIds 2편 필터가 0행) 최소 2건(수렴 계열은 첫 회차라 newPaperIds = 전량이므로 초록 유지 — 그래서 이 뮤턴트가 잡히는 자리가 기준선 단언뿐임을 보고에 기록). 복원: `git checkout -- src/notes/ingest-pass-d.ts`.

복원 확인(**경로 지정 — 작업 트리에 타 세션 변경이 있어 `-- src/ tests/` 전체는 항상 비0이다**):
```
git diff --exit-code -- src/classify/section-write.ts src/notes/ingest-pass-d.ts src/classify/section-edit.ts tests/classify/section-write.test.ts tests/notes/ingest-pass-d.test.ts
```
기대: 출력 없음·exit 0. 마지막으로 `npx vitest run tests/classify/section-write.test.ts tests/notes/ingest-pass-d.test.ts` 37 passed 재확인.

**T5 인계 메모**(코드에 적지 말고 보고에): 저자 apply는 `db.transaction(async (tx) => { 가드 UPDATE … ; const tally = await applySectionProposals(tx, { kind: "author", id: target.authorId }, verdict.sections, { reviewedPaperIds: target.libraryPaperIds, version: AUTHOR_PROFILE_VERSION, sourcePaperId: null }); … })` 형태로 부르고 `tally.skippedLocked`만 `AuthorApplyResult.skippedLocked`로 승계한다. refresh 모드의 "결정론 diff 접두"(스펙 §4.5)는 `verdict.sections`의 각 제안 `reason`을 호출 **전에** 고쳐서 넘긴다(이 함수는 reason을 그대로 싣는다). `SectionProposals` 타입이 `AuthorVerdict.sections`의 타입이다.

---

### T5: 저자 검증기 4조각 + local-evidence + 팩토리 등록 + 1종 실측 검수 (스펙 §4.1~4.5·§4.7·§5.1·§5.2·§11 (4)(6)(7)(8)(9)(11)(12) — K)

> **구현자 제약(재게시)**: `claude -p` 실행 금지 · 실DB 쓰기 금지(테스트는 PGlite `createTestDb`만) · 마이그레이션 적용 금지(이 태스크는 생성도 없음 — 스키마는 T1이 끝냈다) · dev 서버 재시작 금지 · 미추적 `.claude/`·`storage/`·`output/` 커밋 금지 · 실 네트워크 금지(httpCheck·s2AuthorExists는 항상 스텁) · 작업 트리의 **다른 세션 변경 파일**(src/review/·src/app/inbox/inbox-filter.ts·src/app/api/palette/route.ts·src/app/graph/graph3-client.tsx·src/app/home/revisit-quote.tsx·src/app/inbox/*·src/app/nav-back.ts·src/app/papers/[id]/reader-shell.tsx·src/app/terms.ts·package.json·docs/ARCHITECTURE.md의 기존 diff)에 손대지 말 것 — `git add`는 아래 명령의 **경로 지정**만. 선행 T1~T4 커밋 위에서 시작한다(`npx tsc --noEmit` 0이 출발 조건).

**전제(공용 이름표 계약 — 이 태스크가 소비하는 이름)**: `@/db/schema`의 `authors`(slug·identityVerdict·identityCheckedAt·verifyAttempts·profileRefreshRequestedAt·s2IdAliases·links·currentAffiliation·profileSnapshot·profileSnapshotAtRefresh·s2Affiliations·s2Homepage)·`authorIdentityRevisions`·`AUTHOR_LINK_KINDS`·`AuthorLink`·`AUTHOR_ENTITY_MIN_PAPERS`·`AuthorProfileSnapshot`·`IdentitySnapshot`(T1) · `@/notes/prompts`의 `PASS_D_SECTION_LABELS`(T1) · `@/notes/types`의 `parseLinks`·`extractJson`(T3) · `@/verify/verifier`의 `VerifyOutcomeKind`(+profiled/corrected/ambiguous)·`Verifier.noteAttempt?/targetNote?`·`VerifierDeps.s2AuthorExists?`(T3) · `@/verify/http-check`의 `defaultHttpCheck`(T3) · `@/classify/section-write`의 `applySectionProposals`·`SectionWriteTally`(T4) · `@/ingest/author-snapshot`의 `diffAuthorSnapshots`·`formatSnapshotDiff`(T2).

**Files:**
- Create `src/verify/author/select.ts` · `src/verify/author/local-evidence.ts` · `src/verify/author/prompt.ts` · `src/verify/author/parse.ts` · `src/verify/author/identity-guards.ts`(사전 확인 (ii) 술어 — T6 API와 공용) · `src/verify/author/apply.ts` · `src/verify/author/factory.ts`
- Modify `src/verify/verifier.ts:24`(import 1줄)·`:116-118`(VERIFIER_FACTORIES +1) · `src/notes/types.ts:204`(`function toPassDSection` → `export function toPassDSection` — 본문 바이트 불변) · `tests/verify/run-verify.test.ts:228-234`(팩토리 목록 길이 단언 1→2 — 의식적 갱신)
- Test Create `tests/verify/author-fixture.ts`(공용 시드 — .test 아님) · `tests/verify/author-select.test.ts` · `tests/verify/author-local-evidence.test.ts` · `tests/verify/author-parse.test.ts` · `tests/verify/author-prompt.test.ts` · `tests/verify/author-apply.test.ts` · `tests/verify/author-factory.test.ts`

---

- [ ] **Step 1: 공용 시드 픽스처 작성** — `tests/verify/author-fixture.ts` (테스트 6파일이 같은 시드를 쓴다 — 복제 금지)

```typescript
// 저자 검증기 테스트 공용 시드(스펙 §4·§5) — PGlite 실DB. authors 행(T1 컬럼 포함)·서재 논문 n편·
// paper_authors 링크·스냅샷을 한 호출로 심는다. 스냅샷 형상은 AuthorProfileSnapshot(schema.ts) 그대로.
import { authors, paperAuthors, papers, type AuthorProfileSnapshot, type AuthorPaperSnap } from "@/db/schema";
import type { TestDb } from "../helpers/db";

export const snapPaper = (over: Partial<AuthorPaperSnap> & Pick<AuthorPaperSnap, "s2Id">): AuthorPaperSnap => ({
  arxivId: null, title: `t-${over.s2Id}`, year: 2024, venue: null, citationCount: 10, ...over,
});

/** 스냅샷 한 벌 — topCited·recent에 같은 논문을 실어도 된다(결정 4 — 겹침은 양쪽 그대로). */
export function snapshotOf(over: Partial<AuthorProfileSnapshot> = {}): AuthorProfileSnapshot {
  return {
    fetchedAt: "2026-09-01T00:00:00.000Z", hIndex: 20, paperCount: 50, citationCount: 3000,
    truncated: false, topCited: [], recent: [], ...over,
  };
}

export type SeededAuthor = { id: string; slug: string; paperIds: string[] };

/**
 * 저자 1명 + 서재 논문 `papers`편(제목 `${slug}-p${i}` · arxivId `${slug}.${i}` · s2Id `s2-${slug}-${i}`).
 * `over`로 T1 컬럼(identityCheckedAt·profileSnapshot·verifyAttempts…)을 직접 세운다.
 */
export async function seedAuthor(
  db: TestDb,
  slug: string,
  opts: { papers?: number; s2AuthorId?: string | null; name?: string; over?: Partial<typeof authors.$inferInsert> } = {},
): Promise<SeededAuthor> {
  const n = opts.papers ?? 3;
  const [a] = await db.insert(authors).values({
    name: opts.name ?? slug, slug,
    s2AuthorId: opts.s2AuthorId === undefined ? `s2-${slug}` : opts.s2AuthorId,
    ...opts.over,
  }).returning({ id: authors.id });
  const paperIds: string[] = [];
  for (let i = 0; i < n; i++) {
    const [p] = await db.insert(papers).values({
      title: `${slug}-p${i}`, status: "ready", arxivId: `${slug}.${i}`, s2Id: `s2-${slug}-${i}`,
      publicationDate: `${2020 + i}-01-01`, venue: i === 0 ? "NeurIPS" : null,
    }).returning({ id: papers.id });
    await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: i, affiliation: i === 0 ? "Uni X" : null });
    paperIds.push(p.id);
  }
  return { id: a.id, slug, paperIds: paperIds.sort() };
}

/** 서재 논문 s2Id로 스냅샷을 만든다(겹침 k/N 조작용) — `hit`편은 topCited에 실린다. */
export function snapshotHitting(slug: string, hit: number, over: Partial<AuthorProfileSnapshot> = {}): AuthorProfileSnapshot {
  const topCited = Array.from({ length: hit }, (_, i) => snapPaper({ s2Id: `s2-${slug}-${i}`, title: `${slug}-p${i}` }));
  return snapshotOf({ topCited, recent: [snapPaper({ s2Id: "s2-outside-1", title: "Outside Paper", year: 2026 })], ...over });
}
```

- [ ] **Step 2: select — 실패 테스트 선작성** `tests/verify/author-select.test.ts` (§11 (11)·(7))

```typescript
// 저자 검증기 선별(스펙 §4.2) — 순수 읽기 3버킷. auto 2버킷은 항상 []. verify 버킷 = 갱신 → 교정 후속 → 최초.
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors } from "@/db/schema";
import { selectAuthorTargets, countAuthorVerifyTargets } from "@/verify/author/select";
import { seedAuthor, snapshotOf } from "./author-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const t = (iso: string) => new Date(iso);

describe("selectAuthorTargets — 3버킷·결정론", () => {
  it("버킷 순서: 갱신(requested asc) → 교정 후속(slug asc) → 최초(편수 desc→slug asc) · mode · auto []", async () => {
    // 최초: 편수 desc → slug asc(코드유닛). b-first(4편)가 a-second(3편)보다 앞, 동률은 slug.
    await seedAuthor(db, "b-first", { papers: 4, over: { profileSnapshot: snapshotOf() } });
    await seedAuthor(db, "a-second", { papers: 3, over: { profileSnapshot: snapshotOf() } });
    await seedAuthor(db, "c-third", { papers: 3, over: { profileSnapshot: snapshotOf() } });
    // 갱신: requested asc — late가 early보다 뒤.
    await seedAuthor(db, "late", { over: { identityCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-03T00:00:00Z") } });
    await seedAuthor(db, "early", { over: { identityCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-02T00:00:00Z") } });
    // 교정 후속(2단 수렴): corrected ∧ snapshot ∧ atRefresh null.
    await seedAuthor(db, "fixed", { over: { identityCheckedAt: t("2026-09-01T00:00:00Z"), identityVerdict: "corrected", profileSnapshot: snapshotOf(), profileSnapshotAtRefresh: null } });

    const sel = await selectAuthorTargets(db, 10);
    expect(sel.autoApprove).toEqual([]);
    expect(sel.autoReject).toEqual([]);
    expect(sel.verify.map((x) => [x.slug, x.mode])).toEqual([
      ["early", "refresh"], ["late", "refresh"], ["fixed", "refresh"],
      ["b-first", "initial"], ["a-second", "initial"], ["c-third", "initial"],
    ]);
    const b = sel.verify.find((x) => x.slug === "b-first")!;
    expect(b.libraryPaperCount).toBe(4);
    expect(b.libraryPaperIds).toHaveLength(4);
    expect(b.snapshotPresent).toBe(true);
    expect(b.s2AuthorId).toBe("s2-b-first");
    // 순수 읽기 — 마커가 안 변했다.
    const rows = await db.select({ c: authors.identityCheckedAt }).from(authors).where(eq(authors.slug, "b-first"));
    expect(rows[0].c).toBeNull();
  });

  it("최초 버킷 자격: 3편 미만·s2 없음·스냅샷 없음·이미 검증·attempts≥3은 제외 — 3편 도달은 매 select 카운트", async () => {
    await seedAuthor(db, "two", { papers: 2, over: { profileSnapshot: snapshotOf() } });
    await seedAuthor(db, "no-s2", { s2AuthorId: null, over: { profileSnapshot: snapshotOf() } });
    await seedAuthor(db, "no-snap", { over: { profileSnapshot: null } });
    await seedAuthor(db, "done", { over: { profileSnapshot: snapshotOf(), identityCheckedAt: t("2026-09-01T00:00:00Z") } });
    await seedAuthor(db, "tired", { over: { profileSnapshot: snapshotOf(), verifyAttempts: 3 } });
    const ok = await seedAuthor(db, "ok", { over: { profileSnapshot: snapshotOf() } });
    expect((await selectAuthorTargets(db, 10)).verify.map((x) => x.slug)).toEqual(["ok"]);
    // 3편 도달 자동 편입(별도 플래그 없음): two에 논문 1편이 더 붙으면 다음 select에 나타난다.
    const [p] = await db.insert((await import("@/db/schema")).papers).values({ title: "third", status: "ready" }).returning();
    const [two] = await db.select({ id: authors.id }).from(authors).where(eq(authors.slug, "two"));
    await db.insert((await import("@/db/schema")).paperAuthors).values({ paperId: p.id, authorId: two.id, position: 0 });
    expect((await selectAuthorTargets(db, 10)).verify.map((x) => x.slug)).toEqual(["ok", "two"]);
    void ok;
  });

  it("limit은 verify만 자른다 · attempts≥3은 갱신·후속 버킷에서도 제외 · countAuthorVerifyTargets = 전량", async () => {
    await seedAuthor(db, "r1", { over: { identityCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-02T00:00:00Z") } });
    await seedAuthor(db, "r-tired", { over: { identityCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-02T00:00:00Z"), verifyAttempts: 3 } });
    await seedAuthor(db, "i1", { over: { profileSnapshot: snapshotOf() } });
    await seedAuthor(db, "i2", { over: { profileSnapshot: snapshotOf() } });
    expect((await selectAuthorTargets(db, 2)).verify.map((x) => x.slug)).toEqual(["r1", "i1"]);
    expect((await selectAuthorTargets(db, 0)).verify).toEqual([]);
    expect(await countAuthorVerifyTargets(db)).toBe(3);
  });

  it("2단 수렴(§4.2 버킷 2): corrected → 스냅샷 채움 → refresh 재선정 → AtRefresh 채워지면 탈락 · 갱신 요청과 겹쳐도 1회만", async () => {
    const a = await seedAuthor(db, "fixed", { over: { identityCheckedAt: t("2026-09-01T00:00:00Z"), identityVerdict: "corrected", profileSnapshot: null } });
    expect((await selectAuthorTargets(db, 10)).verify).toEqual([]); // 스냅샷 없음 — 주간 수확 대기
    await db.update(authors).set({ profileSnapshot: snapshotOf() }).where(eq(authors.id, a.id));
    let sel = await selectAuthorTargets(db, 10);
    expect(sel.verify.map((x) => [x.slug, x.mode])).toEqual([["fixed", "refresh"]]);
    // 갱신 버튼까지 눌린 상태 — 버킷 1·2 둘 다 술어를 만족해도 대상은 1회(id dedup).
    await db.update(authors).set({ profileRefreshRequestedAt: t("2026-09-05T00:00:00Z") }).where(eq(authors.id, a.id));
    sel = await selectAuthorTargets(db, 10);
    expect(sel.verify).toHaveLength(1);
    await db.update(authors).set({ profileRefreshRequestedAt: null, profileSnapshotAtRefresh: snapshotOf() }).where(eq(authors.id, a.id));
    expect((await selectAuthorTargets(db, 10)).verify).toEqual([]);
  });
});
```

`npx vitest run tests/verify/author-select.test.ts` → 모듈 없음으로 빨강 확인.

- [ ] **Step 3: select 구현** `src/verify/author/select.ts`

```typescript
/**
 * 저자 검증기 — 선별(저자 엔티티 스펙 §4.2). `Verifier.select` 구현체 — **순수 읽기·결정론**.
 * auto 2버킷은 항상 [](저자엔 어휘 일치·거절 명부가 없다 — verifier.ts 계약이 허용). verify 버킷은 셋을
 * 이어 붙인다(limit은 verify만 자른다):
 *   1. 갱신    — checked ∧ requested ∧ attempts<3, requested asc → refresh
 *   2. 교정 후속 — verdict corrected ∧ snapshot ∧ atRefresh null ∧ attempts<3, slug asc → refresh(2단 수렴 — 결정 6)
 *   3. 최초    — 서재 ≥ AUTHOR_ENTITY_MIN_PAPERS ∧ s2 ∧ snapshot ∧ checked null ∧ attempts<3, 편수 desc → slug asc → initial
 * 3편 도달 자동 편입 = 매 select의 카운트(별도 플래그 없음). 같은 저자가 1·2 술어를 동시에 만족하면
 * 1회만(id dedup — 첫 등장 유지). `verify_attempts < 3`이 세 버킷 공통이라 3회차에서 기아가 끝난다(§4.7).
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { AUTHOR_ENTITY_MIN_PAPERS, authors, paperAuthors } from "@/db/schema";
import type { Db } from "@/db/client";
import type { VerifierSelection } from "@/verify/verifier";

/** 재시도 상한(§4.7) — 세 버킷 술어와 페이지 배지("자동 처리 3회 실패")의 단일 원천. */
export const AUTHOR_VERIFY_MAX_ATTEMPTS = 3;

export type AuthorTarget = {
  authorId: string;
  slug: string;
  name: string;
  aliases: string[];
  s2AuthorId: string | null;
  mode: "initial" | "refresh";
  /** 서재 논문 id(코드유닛 asc) — apply의 reviewedPaperIds·프롬프트 재료·겹침 계산의 원천. */
  libraryPaperIds: string[];
  libraryPaperCount: number;
  snapshotPresent: boolean;
};

const cols = {
  id: authors.id, slug: authors.slug, name: authors.name, aliases: authors.aliases,
  s2AuthorId: authors.s2AuthorId, snapshotPresent: sql<boolean>`${authors.profileSnapshot} is not null`,
};
/** 서재 편수 — 상관 서브쿼리(paper_authors 카운트). 최초 버킷 술어·정렬 둘 다 이 식을 쓴다. */
const libraryCount = sql<number>`(select count(*) from ${paperAuthors} where ${paperAuthors.authorId} = ${authors.id})`;

export async function selectAuthorTargets(db: Db, limit: number): Promise<VerifierSelection<AuthorTarget>> {
  const attemptsOk = lt(authors.verifyAttempts, AUTHOR_VERIFY_MAX_ATTEMPTS);

  const refreshRows = await db.select(cols).from(authors)
    .where(and(isNotNull(authors.identityCheckedAt), isNotNull(authors.profileRefreshRequestedAt), attemptsOk))
    .orderBy(asc(authors.profileRefreshRequestedAt), asc(authors.slug));
  const followUpRows = await db.select(cols).from(authors)
    .where(and(eq(authors.identityVerdict, "corrected"), isNotNull(authors.profileSnapshot), isNull(authors.profileSnapshotAtRefresh), attemptsOk))
    .orderBy(asc(authors.slug));
  const initialRows = await db.select(cols).from(authors)
    .where(and(
      sql`${libraryCount} >= ${AUTHOR_ENTITY_MIN_PAPERS}`, isNotNull(authors.s2AuthorId), isNotNull(authors.profileSnapshot),
      isNull(authors.identityCheckedAt), attemptsOk,
    ))
    .orderBy(desc(libraryCount), asc(authors.slug));

  // 버킷 순서 그대로 잇고 id로 dedup(첫 등장 = 앞 버킷 우선). 버킷 안 정렬은 SQL orderBy에 맡긴다(1차 열쇠
  // requested asc·편수 desc, 2차 slug — slug는 kebab 소문자·숫자·'-'뿐이라 collation과 코드유닛이 갈리지 않는다).
  // byCodeUnit은 아래 libraryPaperIds(uuid) 정렬에만 쓴다(reviewedPaperIds 기준선의 결정론 — enrich-targets 관례).
  const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const seen = new Set<string>();
  const ordered: { row: (typeof refreshRows)[number]; mode: AuthorTarget["mode"] }[] = [];
  for (const [rows, mode] of [[refreshRows, "refresh"], [followUpRows, "refresh"], [initialRows, "initial"]] as const) {
    for (const row of rows) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      ordered.push({ row, mode });
    }
  }
  const verifyAll = ordered.slice(0, Math.max(0, limit));

  // 서재 논문 id 동반(한 쿼리) — apply·프롬프트가 재조회 없이 쓴다.
  const ids = verifyAll.map((x) => x.row.id);
  const links = ids.length === 0 ? [] : await db
    .select({ authorId: paperAuthors.authorId, paperId: paperAuthors.paperId })
    .from(paperAuthors).where(inArray(paperAuthors.authorId, ids));
  const papersOf = new Map<string, string[]>();
  for (const l of links) papersOf.set(l.authorId, [...(papersOf.get(l.authorId) ?? []), l.paperId]);

  const verify: AuthorTarget[] = verifyAll.map(({ row, mode }) => {
    const libraryPaperIds = (papersOf.get(row.id) ?? []).sort(byCodeUnit);
    return {
      authorId: row.id, slug: row.slug, name: row.name, aliases: row.aliases ?? [], s2AuthorId: row.s2AuthorId,
      mode, libraryPaperIds, libraryPaperCount: libraryPaperIds.length, snapshotPresent: row.snapshotPresent === true,
    };
  });
  return { autoApprove: [], autoReject: [], verify };
}

/** /status "저자 검증 대기" 카드 재료(T8 소비) — select 순수 읽기 재사용(limit 무한). */
export async function countAuthorVerifyTargets(db: Db): Promise<number> {
  return (await selectAuthorTargets(db, Number.MAX_SAFE_INTEGER)).verify.length;
}
```

`npx vitest run tests/verify/author-select.test.ts` → 초록. (`or`가 미사용이면 import에서 제거 — tsc noUnusedLocals 여부는 리포 설정을 따른다.)

- [ ] **Step 4: 무력화 짝(select)** — 최초 버킷 술어에서 `isNull(authors.identityCheckedAt)` 제거 → "최초 버킷 자격" 테스트만 빨강(done이 나타남) 확인 → 복원. dedup `seen` 제거 → "2단 수렴" 테스트만 빨강 확인 → 복원. `git diff --exit-code -- src/ tests/` … 는 이 시점엔 신규 파일이 있으므로 `git status --short src/verify/author tests/verify`로 의도 파일만 있는지 확인.

- [ ] **Step 5: 커밋(select)**
```
git add src/verify/author/select.ts tests/verify/author-fixture.ts tests/verify/author-select.test.ts
git commit -m "feat: 저자 검증기 T5-1 — select 3버킷(갱신→교정 후속→최초)·countAuthorVerifyTargets (스펙 §4.2)"
```

- [ ] **Step 6: local-evidence — 실패 테스트** `tests/verify/author-local-evidence.test.ts` (§11 (12) overlap)

```typescript
// 결정론 겹침(스펙 §4.3 overlap) — 서재 논문 s2Id/arxivId ∩ 스냅샷 topCited∪recent. 순수 함수.
import { describe, it, expect } from "vitest";
import { computeOverlap } from "@/verify/author/local-evidence";
import { snapPaper, snapshotOf } from "./author-fixture";

const lib = [
  { s2Id: "s2-a", arxivId: null },
  { s2Id: null, arxivId: "2401.00001v2" }, // 버전 접미는 무시
  { s2Id: "s2-c", arxivId: "2401.00003" },
];

describe("computeOverlap", () => {
  it("k/N — s2Id 또는 arxivId(버전 무시·대소문자 무시) 어느 쪽이든 닿으면 1편, 양쪽 표에 겹쳐도 1편", () => {
    const snap = snapshotOf({
      topCited: [snapPaper({ s2Id: "s2-a" }), snapPaper({ s2Id: "x", arxivId: "2401.00001" })],
      recent: [snapPaper({ s2Id: "s2-a" }), snapPaper({ s2Id: "y", arxivId: "2401.00003V1" })],
    });
    expect(computeOverlap(lib, snap)).toEqual({ k: 3, n: 3, undecidable: false });
  });
  it("0/N — 오해소 의심 재료(undecidable false)", () => {
    expect(computeOverlap(lib, snapshotOf({ topCited: [snapPaper({ s2Id: "z" })] }))).toEqual({ k: 0, n: 3, undecidable: false });
  });
  it("판정 불가: 스냅샷 없음·절단(truncated)·서재 0편", () => {
    expect(computeOverlap(lib, null)).toEqual({ k: 0, n: 3, undecidable: true });
    expect(computeOverlap(lib, snapshotOf({ truncated: true, topCited: [snapPaper({ s2Id: "s2-a" })] })))
      .toEqual({ k: 1, n: 3, undecidable: true }); // k는 세되 판정 불가 표시
    expect(computeOverlap([], snapshotOf())).toEqual({ k: 0, n: 0, undecidable: true });
  });
});
```

- [ ] **Step 7: local-evidence 구현** `src/verify/author/local-evidence.ts`

```typescript
/**
 * 저자 형상의 로컬 증거(스펙 §4.3) — **결정론 겹침**: 서재 논문(s2Id/arxivId) ∩ 스냅샷(topCited ∪ recent).
 * 벤치마크의 spellings 채널(각주 URL·참고문헌)은 저자에 재사용하지 않는다(스펙 §10 체크리스트 실측 —
 * "저자 재사용 가능 유일 조각" 예측은 빗나갔다). DB·LLM을 모른다 — 입력은 키 목록과 스냅샷뿐.
 * 소비 2곳: 프롬프트(k/N·"오해소 의심" 굵게) · apply 사전 확인 (iii)(truncated=false 또는 k≠0).
 */
import type { AuthorProfileSnapshot } from "@/db/schema";

export type OverlapResult = {
  k: number;
  n: number;
  /** 스냅샷 부재·절단(응답 길이 == limit)·서재 0편 — 0/N을 "오해소 의심"으로 읽으면 안 되는 경우. */
  undecidable: boolean;
};

/** arXiv id 정규화 — 버전 접미(v2) 제거·소문자. S2 externalIds.ArXiv는 버전 없이 오고 papers.arxivId는 섞여 있다. */
function arxivKey(id: string | null): string | null {
  const s = id?.trim().toLowerCase().replace(/v\d+$/, "");
  return s ? `arxiv:${s}` : null;
}
function s2Key(id: string | null): string | null {
  const s = id?.trim();
  return s ? `s2:${s}` : null;
}

export function computeOverlap(
  libraryKeys: readonly { s2Id: string | null; arxivId: string | null }[],
  snapshot: AuthorProfileSnapshot | null,
): OverlapResult {
  const n = libraryKeys.length;
  if (snapshot == null || n === 0) return { k: 0, n, undecidable: true };
  const snapKeys = new Set<string>();
  for (const p of [...snapshot.topCited, ...snapshot.recent]) {
    const a = s2Key(p.s2Id); if (a) snapKeys.add(a);
    const b = arxivKey(p.arxivId); if (b) snapKeys.add(b);
  }
  let k = 0;
  for (const l of libraryKeys) {
    const a = s2Key(l.s2Id), b = arxivKey(l.arxivId);
    if ((a && snapKeys.has(a)) || (b && snapKeys.has(b))) k++;
  }
  return { k, n, undecidable: snapshot.truncated };
}
```

`npx vitest run tests/verify/author-local-evidence.test.ts` → 초록. 무력화: `replace(/v\d+$/, "")` 제거 → 첫 테스트만 빨강 → 복원.
```
git add src/verify/author/local-evidence.ts tests/verify/author-local-evidence.test.ts
git commit -m "feat: 저자 검증기 T5-2 — local-evidence computeOverlap(서재∩스냅샷 k/N·판정 불가) (스펙 §4.3)"
```

- [ ] **Step 8: parse — 실패 테스트** `tests/verify/author-parse.test.ts` (§11 (9) 파서 탈락·PII)

```typescript
// 저자 verdict 파서(스펙 §4.4) — 던지지 않는 빈손. ctx = { mode, currentS2AuthorId }(팩토리 클로저).
import { describe, it, expect } from "vitest";
import { parseAuthorVerdict } from "@/verify/author/parse";

const initCtx = { mode: "initial" as const, currentS2AuthorId: "s2-cur" };
const valid = {
  identity: { verdict: "confirmed", s2AuthorId: "s2-cur", reason: "서재 8편 전부 스냅샷에 있다", evidence: ["겹침 8/8"] },
  canonicalName: "Ilya Sutskever", aliases: ["I. Sutskever"], currentAffiliation: "SSI",
  sections: { definition: { text: "OpenAI 공동창업자(출처: 홈페이지)", reason: "첫 프로필" }, usage: "no_change" },
  links: [{ kind: "homepage", url: "https://example.org/ilya", reason: "서재 논문 소속과 대응" }],
};

describe("parseAuthorVerdict — initial", () => {
  it("빈손: JSON 없음·verdict 화이트리스트 밖·reason 빈 문자열·identity 부재", () => {
    expect(parseAuthorVerdict("잡담", initCtx)).toBeNull();
    expect(parseAuthorVerdict(JSON.stringify({ ...valid, identity: { ...valid.identity, verdict: "maybe" } }), initCtx)).toBeNull();
    expect(parseAuthorVerdict(JSON.stringify({ ...valid, identity: { ...valid.identity, reason: " " } }), initCtx)).toBeNull();
    expect(parseAuthorVerdict(JSON.stringify({ ...valid, identity: undefined }), initCtx)).toBeNull();
  });
  it("mismatch인데 후보 id === 현 id면 모순 → null · 후보 없는 mismatch는 s2AuthorId null로 성립", () => {
    expect(parseAuthorVerdict(JSON.stringify({ ...valid, identity: { ...valid.identity, verdict: "mismatch", s2AuthorId: "s2-cur" } }), initCtx)).toBeNull();
    const v = parseAuthorVerdict(JSON.stringify({ ...valid, identity: { ...valid.identity, verdict: "mismatch", s2AuthorId: "" } }), initCtx);
    expect(v?.mode === "initial" && v.identity).toEqual({ verdict: "mismatch", s2AuthorId: null, reason: valid.identity.reason, evidence: ["겹침 8/8"] });
  });
  it("sections는 toPassDSection 재사용(없어도 됨) · links는 parseLinks(AUTHOR_LINK_KINDS) — kind 밖·reason 없음 탈락", () => {
    const v = parseAuthorVerdict(JSON.stringify({ ...valid, sections: undefined, links: [
      { kind: "hf", url: "https://x.org", reason: "kind 밖" },
      { kind: "github", url: "https://github.com/x" }, // reason 없음
      { kind: "scholar", url: "https://scholar.google.com/x", reason: "홈페이지에서 링크" },
    ] }), initCtx);
    expect(v?.mode === "initial" && v.sections).toEqual({ definition: null, usage: null });
    expect(v?.links).toEqual([{ kind: "scholar", url: "https://scholar.google.com/x", reason: "홈페이지에서 링크" }]);
    expect(v?.mode === "initial" && v.canonicalName).toBe("Ilya Sutskever");
  });
  it("🔴 PII 게이트: 이메일·전화가 절 본문에 있으면 **그 절만** null(다른 절·정체성은 산다)", () => {
    const v = parseAuthorVerdict(JSON.stringify({ ...valid, sections: {
      definition: { text: "연락처 ilya@example.com", reason: "r" },
      usage: { text: "전화 +1 415-555-0100 로 문의", reason: "r" },
    } }), initCtx);
    expect(v).not.toBeNull();
    expect(v?.sections).toEqual({ definition: null, usage: null });
    const ok = parseAuthorVerdict(JSON.stringify({ ...valid, sections: { definition: { text: "2023-2024 NeurIPS 논문 12,345회 인용", reason: "r" }, usage: "no_change" } }), initCtx);
    expect(ok?.sections.definition).toEqual({ text: "2023-2024 NeurIPS 논문 12,345회 인용", reason: "r" }); // 연도·인용수는 PII가 아니다
  });
});

describe("parseAuthorVerdict — refresh", () => {
  const ctx = { mode: "refresh" as const, currentS2AuthorId: "s2-cur" };
  it("identity 블록은 무시(있어도 mode refresh 판정) · changes[] 문자열만 · sections 없으면 성립", () => {
    const v = parseAuthorVerdict(JSON.stringify({ identity: valid.identity, changes: ["신규 3편", 7, ""], currentAffiliation: null, links: [] }), ctx);
    expect(v).toEqual({ mode: "refresh", sections: { definition: null, usage: null }, changes: ["신규 3편"], currentAffiliation: null, links: [] });
  });
  it("JSON 없음은 빈손", () => { expect(parseAuthorVerdict("", ctx)).toBeNull(); });
});
```

- [ ] **Step 9: `toPassDSection` export 승격** — `src/notes/types.ts:204` `function toPassDSection(` → `export function toPassDSection(` (도크 한 줄 추가: "export인 이유(저자 사이클 T5): 저자 검증기 파서가 같은 절 제안 규율로 읽는다"). 본문 바이트 불변. `npx vitest run tests/notes` 전량 초록 확인.

- [ ] **Step 10: parse 구현** `src/verify/author/parse.ts`

```typescript
/**
 * 저자 verdict 파서(스펙 §4.4) — **던지지 않고 빈손(null) 착지**(benchmark/parse.ts·parsePassDOutput 규율).
 * 계약 시그니처 parse(raw)와의 차이: mode·현 S2 id는 대상마다 다르므로 ctx로 받고 팩토리가 클로저로 닫는다.
 * 빈손 조건: JSON 부재 · initial에서 identity.verdict 화이트리스트 밖 · reason 빈 문자열 · mismatch인데 후보 id가
 * 현 id(모순). 절은 없어도 성립(정체성만으로 인입 성립). **PII 게이트**: 이메일·전화 패턴이 절 본문에 있으면
 * 그 절만 null(미저장 — unparsed 집계가 아니다). refresh에는 identity 블록이 없다 — 실려 와도 읽지 않는다
 * (되돌린 튜플을 갱신 회차가 덮는 경로의 원천 봉쇄 — §4.3).
 */
import { AUTHOR_LINK_KINDS, SECTION_KEYS, type AuthorLink } from "@/db/schema";
import type { SectionKey } from "@/classify/entity-description";
import type { SectionProposals } from "@/classify/section-write";
import { extractJson, parseLinks, toPassDSection, type PassDSectionOutput } from "@/notes/types";

export const AUTHOR_IDENTITY_VERDICTS = ["confirmed", "mismatch", "ambiguous"] as const;
export type AuthorIdentityVerdictKind = (typeof AUTHOR_IDENTITY_VERDICTS)[number];

export type AuthorIdentityVerdict = {
  verdict: AuthorIdentityVerdictKind;
  /** mismatch의 후보 id(없으면 null) — confirmed·ambiguous에서도 실려 오면 보존만(apply는 mismatch에서만 본다). */
  s2AuthorId: string | null;
  reason: string;
  evidence: string[];
};
/** 절 제안 = T4 section-write의 정본 타입(Partial — 키 부재 = 그 절 무접촉). 별칭만 둔다(2벌 선언 금지). */
export type AuthorSectionProposals = SectionProposals;

export type AuthorVerdict =
  | { mode: "initial"; identity: AuthorIdentityVerdict; canonicalName: string | null; aliases: string[];
      currentAffiliation: string | null; sections: AuthorSectionProposals; links: AuthorLink[] | null }
  | { mode: "refresh"; sections: AuthorSectionProposals; changes: string[]; currentAffiliation: string | null; links: AuthorLink[] | null };

export type ParseAuthorVerdictCtx = { mode: AuthorVerdict["mode"]; currentS2AuthorId: string | null };

/** PII 패턴(스펙 §4.4·§13) — 이메일·전화. 연도 범위(2023-2024)·인용수(12,345)·arXiv id는 잡히지 않는다(테스트 핀). */
export const AUTHOR_PII_PATTERNS: readonly RegExp[] = [
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,
  /(?:\+\d{1,3}[\s-]?)?\(?\d{2,4}\)?[\s-]\d{3,4}[\s-]\d{4}\b/,
];
export function containsPii(text: string): boolean {
  return AUTHOR_PII_PATTERNS.some((re) => re.test(text));
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const strArr = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()) : [];

function sectionsOf(v: unknown): AuthorSectionProposals {
  const src = (v != null && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const out = {} as AuthorSectionProposals;
  for (const key of SECTION_KEYS) {
    const p = toPassDSection(src[key]);
    // PII 게이트 — 그 절만 null 착지(정체성·다른 절은 산다).
    out[key] = p != null && p !== "no_change" && containsPii(p.text) ? null : p;
  }
  return out;
}

export function parseAuthorVerdict(raw: string, ctx: ParseAuthorVerdictCtx): AuthorVerdict | null {
  let j: Record<string, unknown>;
  try {
    j = extractJson(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof j !== "object" || j === null) return null;
  const sections = sectionsOf(j.sections);
  const links = parseLinks(j.links, AUTHOR_LINK_KINDS);
  const currentAffiliation = str(j.currentAffiliation);

  if (ctx.mode === "refresh") {
    return { mode: "refresh", sections, changes: strArr(j.changes), currentAffiliation, links };
  }

  const id = (j.identity != null && typeof j.identity === "object" ? j.identity : null) as Record<string, unknown> | null;
  if (id == null) return null;
  const verdict = id.verdict;
  if (typeof verdict !== "string" || !(AUTHOR_IDENTITY_VERDICTS as readonly string[]).includes(verdict)) return null;
  const reason = str(id.reason);
  if (reason == null) return null;
  const s2AuthorId = str(id.s2AuthorId);
  // mismatch인데 후보가 현 id — "다른 사람"이라면서 같은 id를 지목한 모순 → 판정 전체 빈손.
  if (verdict === "mismatch" && s2AuthorId != null && s2AuthorId === ctx.currentS2AuthorId) return null;

  return {
    mode: "initial",
    identity: { verdict: verdict as AuthorIdentityVerdictKind, s2AuthorId, reason, evidence: strArr(id.evidence) },
    canonicalName: str(j.canonicalName),
    aliases: strArr(j.aliases),
    currentAffiliation,
    sections,
    links,
  };
}
```

`npx vitest run tests/verify/author-parse.test.ts` → 초록. 무력화: 모순 검사 줄 제거 → "mismatch 모순" 테스트만 빨강 → 복원 · `containsPii` 호출 제거 → PII 테스트만 빨강 → 복원.
```
git add src/verify/author/parse.ts src/notes/types.ts tests/verify/author-parse.test.ts
git commit -m "feat: 저자 검증기 T5-3 — parse(빈손 착지·mismatch 모순·PII 게이트·parseLinks AUTHOR_LINK_KINDS)·toPassDSection export (스펙 §4.4)"
```

- [ ] **Step 11: prompt — 실패 테스트** `tests/verify/author-prompt.test.ts`

```typescript
// 저자 검증 프롬프트(스펙 §4.3) — 호출 직전 DB 재독·네트워크 0. 재료 표·규율 문장·출력 스키마·잠긴 절 문법.
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, entityRevisions, entitySections, papers, paperAuthors } from "@/db/schema";
import { buildAuthorPrompt, AUTHOR_PROFILE_VERSION } from "@/verify/author/prompt";
import { selectAuthorTargets } from "@/verify/author/select";
import { seedAuthor, snapshotHitting, snapshotOf, snapPaper } from "./author-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const t = (iso: string) => new Date(iso);
async function targetOf(slug: string) {
  const f = (await selectAuthorTargets(db, 50)).verify.find((x) => x.slug === slug);
  if (!f) throw new Error(`선별에 대상 없음: ${slug}`);
  return f;
}

describe("buildAuthorPrompt", () => {
  it("initial: 서재 표(제목·연도·venue·position·affiliation·공저자 상위 5)·authors 행·스냅샷 표 2·겹침 k/N·이상 신호·절 2종·규율·스키마", async () => {
    const a = await seedAuthor(db, "i-sutskever", { name: "I. Sutskever", papers: 3, over: {
      hIndex: 2, paperCount: 1, s2Affiliations: ["OpenAI"], s2Homepage: "https://example.org/ilya", aliases: ["Sutskever, I."],
      profileSnapshot: snapshotHitting("i-sutskever", 0, { topCited: [snapPaper({ s2Id: "s2-top", title: "Top Cited One", citationCount: 999 })] }),
    } });
    // 서재 공저자 1명
    const [co] = await db.insert(authors).values({ name: "Co Author", slug: "co-author" }).returning({ id: authors.id });
    await db.insert(paperAuthors).values({ paperId: a.paperIds[0], authorId: co.id, position: 5 });
    // 잠긴 절 1 + 열린 절 1
    await db.insert(entitySections).values([
      { entityKind: "author", entityId: a.id, sectionKey: "definition", text: "사용자가 쓴 프로필", actor: "user", lockedAt: t("2026-09-01T00:00:00Z") },
      { entityKind: "author", entityId: a.id, sectionKey: "usage", text: "옛 궤적", actor: "llm" },
    ]);

    const p = await buildAuthorPrompt(db, await targetOf("i-sutskever"));
    for (const s of ["i-sutskever-p0", "NeurIPS", "Uni X", "Co Author", "I. Sutskever", "Sutskever, I.", "OpenAI", "https://example.org/ilya", "Top Cited One", "Outside Paper"]) expect(p).toContain(s);
    expect(p).toContain("겹침 0/3");
    expect(p).toContain("**오해소 의심**");
    expect(p).toContain("이니셜형 표시명");
    expect(p).toContain("h-index 2 < 3");
    expect(p).toContain("S2 paperCount 1 < 서재 3편");
    // 잠긴 절: 맥락만·출력 제외(prompts.ts 잠금 문법 재사용).
    expect(p).toContain("[잠김]");
    expect(p).toContain("사용자가 쓴 프로필");
    expect(p).toContain("잠긴 절(definition)은 출력에 넣지 마라");
    expect(p).toContain('"usage": {"text": string, "reason": string} | "no_change"');
    expect(p).not.toContain('"definition": {"text"');
    // 절 질문 표 = PASS_D_SECTION_LABELS.author 단일 원천.
    expect(p).toContain("누구인가(소속·직위·연구 분야·경력");
    // 규율·스키마.
    for (const s of ["공개 학술 프로필 범위", "연락처·가족·건강·주소·나이·사생활", "추측 URL 금지", "출처 유형", "한국어", "영어 고유명사"]) expect(p).toContain(s);
    expect(p).toContain('"identity": {"verdict": "confirmed|mismatch|ambiguous"');
    expect(p).toContain('"kind": "homepage|scholar|github|affiliation"');
    expect(p).not.toContain('"changes"');
  });

  it("refresh: identity 블록 없음 · diffAuthorSnapshots 문단(신규 편·인용 +) · 최신 llm 행 대비 서재 신규 논문 · 이전 절 본문·작성일", async () => {
    const base = snapshotOf({ citationCount: 1000, topCited: [snapPaper({ s2Id: "old" })] });
    const latest = snapshotOf({ citationCount: 1412, topCited: [snapPaper({ s2Id: "old" }), snapPaper({ s2Id: "new-1", title: "Brand New Paper" })] });
    const a = await seedAuthor(db, "ref", { papers: 3, over: {
      identityCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-05T00:00:00Z"),
      profileSnapshot: latest, profileSnapshotAtRefresh: base,
    } });
    await db.insert(entitySections).values({ entityKind: "author", entityId: a.id, sectionKey: "definition", text: "이전 프로필 본문", actor: "llm", updatedAt: t("2026-08-01T00:00:00Z") });
    // 최신 llm 검토는 2편만 봤다 → 셋째 논문이 "서재 신규".
    await db.insert(entityRevisions).values({ entityKind: "author", entityId: a.id, sectionKey: "definition", action: "create", after: "이전 프로필 본문", reviewedPaperIds: a.paperIds.slice(0, 2), passDVersion: AUTHOR_PROFILE_VERSION, actor: "llm" });
    const [third] = await db.select({ title: papers.title }).from(papers).where(eq(papers.id, a.paperIds[2]));

    const p = await buildAuthorPrompt(db, await targetOf("ref"));
    expect(p).toContain("Brand New Paper");
    expect(p).toContain("인용 +412");
    expect(p).toContain(`서재 신규 논문: ${third.title}`);
    expect(p).toContain("이전 프로필 본문");
    expect(p).toContain("2026-08-01");
    expect(p).toContain('"changes": [string]');
    expect(p).not.toContain('"identity"');
    expect(AUTHOR_PROFILE_VERSION).toBe("ap1");
  });
});
```

- [ ] **Step 12: prompt 구현** `src/verify/author/prompt.ts`

```typescript
/**
 * 저자 검증 프롬프트(스펙 §4.3) — **호출 직전 재독·네트워크 0**(verifier.ts buildPrompt 계약). 재료는 로컬 우선:
 * 서재 논문 표 · authors 행 · 스냅샷 표 2 · 결정론 겹움(local-evidence) · 이상 신호 · 현재 절 2종(잠긴 절은
 * 맥락만·출력 제외 — prompts.ts 잠금 문법 재사용) · refresh면 diffAuthorSnapshots 문단 + 서재 신규 논문.
 * 절 질문 표는 PASS_D_SECTION_LABELS.author(단일 원천). 출력 스키마는 mode별(refresh에 identity 없음 — §4.3).
 */
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { AUTHOR_LINK_KINDS, authors, entityRevisions, paperAuthors, papers, SECTION_KEYS, type AuthorPaperSnap } from "@/db/schema";
import type { Db } from "@/db/client";
import { loadEntitySections } from "@/classify/entity-description";
import { PASS_D_SECTION_LABELS } from "@/notes/prompts";
import { diffAuthorSnapshots, formatSnapshotDiff } from "@/ingest/author-snapshot";
import { computeOverlap } from "./local-evidence";
import type { AuthorTarget } from "./select";

/** 저자 프로필 프롬프트 버전 — entity_revisions.passDVersion에 실린다("그 절을 만든 프롬프트 버전" — §3.3).
 *  상향은 자동 재큐잉을 만들지 않는다(결정 5 — 다음 refresh 프롬프트에만 반영). */
export const AUTHOR_PROFILE_VERSION = "ap1";

const LINK_KIND_LABEL: Record<(typeof AUTHOR_LINK_KINDS)[number], string> = {
  homepage: "개인 홈페이지", scholar: "Google Scholar", github: "GitHub", affiliation: "소속 기관 페이지",
};
const MAX_COAUTHORS = 5;

/** 이니셜형 표시명("I. Sutskever"·"K. Simonyan") — 정규화 후보의 이상 신호(§2 실측). */
export function isInitialForm(name: string): boolean {
  return /^(?:\p{Lu}\.\s?)+\p{L}[\p{L}'’-]*$/u.test(name.trim());
}

function yearOf(d: string | null): string { const m = d?.match(/^(\d{4})/); return m ? m[1] : "연도 미상"; }
function snapRow(p: AuthorPaperSnap): string {
  return `- ${p.title} (${p.year ?? "연도 미상"}${p.venue ? ` · ${p.venue}` : ""}) · 인용 ${p.citationCount ?? "?"} · S2 ${p.s2Id}${p.arxivId ? ` · arXiv ${p.arxivId}` : ""}`;
}

export async function buildAuthorPrompt(db: Db, target: AuthorTarget): Promise<string> {
  const [row] = await db.select().from(authors).where(eq(authors.id, target.authorId)).limit(1);
  if (!row) throw new Error(`저자 없음: ${target.slug}`); // 선별~호출 창의 삭제 — 러너 종 단위 try가 failedV로 착지
  const ids = target.libraryPaperIds;

  // ① 서재 논문 표(연도 asc → 제목) + position·affiliation.
  const lib = ids.length === 0 ? [] : await db
    .select({ id: papers.id, title: papers.title, date: papers.publicationDate, venue: papers.venue, arxivId: papers.arxivId, s2Id: papers.s2Id,
      position: paperAuthors.position, affiliation: paperAuthors.affiliation })
    .from(papers).innerJoin(paperAuthors, and(eq(paperAuthors.paperId, papers.id), eq(paperAuthors.authorId, target.authorId)))
    .where(inArray(papers.id, ids))
    .orderBy(sql`${papers.publicationDate} asc nulls last`, asc(papers.title));
  const libBlock = lib.length === 0 ? "(없음)" : lib.map((p, i) =>
    `[${i + 1}] ${p.title?.trim() || "(제목 없음)"} (${yearOf(p.date)}${p.venue ? ` · ${p.venue}` : ""}) · 저자 순번 ${p.position + 1}${p.affiliation ? ` · 논문 표기 소속: ${p.affiliation}` : ""}${p.arxivId ? ` · arXiv ${p.arxivId}` : ""}`,
  ).join("\n");

  // 서재 공저자 상위 5(공저 편수 desc → 이름 asc).
  const co = ids.length === 0 ? [] : await db
    .select({ name: authors.name, n: sql<number>`count(*)::int` })
    .from(paperAuthors).innerJoin(authors, eq(authors.id, paperAuthors.authorId))
    .where(and(inArray(paperAuthors.paperId, ids), ne(paperAuthors.authorId, target.authorId)))
    .groupBy(authors.id, authors.name).orderBy(desc(sql`count(*)`), asc(authors.name)).limit(MAX_COAUTHORS);
  const coBlock = co.length === 0 ? "(없음)" : co.map((c) => `- ${c.name} (${c.n}편)`).join(", ");

  // ② authors 행.
  const snap = row.profileSnapshot;
  const authorBlock = [
    `- 표시명: ${row.name}${row.aliases.length > 0 ? ` · 표기 변형: ${row.aliases.join(", ")}` : ""}`,
    `- S2 author id: ${row.s2AuthorId ?? "(없음)"}${row.s2IdAliases.length > 0 ? ` · 옛 id: ${row.s2IdAliases.join(", ")}` : ""}`,
    `- S2 지표: h-index ${row.hIndex ?? "?"} · 논문 ${row.paperCount ?? "?"} · 인용 ${row.citationCount ?? "?"}`,
    `- S2 소속(2층): ${row.s2Affiliations.length > 0 ? row.s2Affiliations.join(", ") : "(없음)"} · S2 홈페이지: ${row.s2Homepage ?? "(없음)"}`,
    `- 현 소속(LLM 1층): ${row.currentAffiliation ?? "(없음)"}`,
  ].join("\n");

  // ③ 스냅샷 표 2 + ④ 겹침.
  const overlap = computeOverlap(lib.map((p) => ({ s2Id: p.s2Id, arxivId: p.arxivId })), snap);
  const overlapLine = overlap.undecidable
    ? `겹침 ${overlap.k}/${overlap.n} — **판정 불가**(${snap == null ? "스냅샷 없음" : snap.truncated ? "스냅샷 절단(S2 응답 상한)" : "서재 0편"}). 0/N을 오해소 근거로 쓰지 마라.`
    : overlap.k === 0
      ? `겹침 0/${overlap.n} — **오해소 의심**: 서재 논문이 S2 프로필의 인용 상위·최근 논문 어디에도 없다. 동명이인 가능성을 웹에서 확인하라.`
      : `겹침 ${overlap.k}/${overlap.n} — 서재 논문 중 ${overlap.k}편이 S2 프로필 논문 목록에 있다.`;
  const snapBlock = snap == null ? "(스냅샷 없음 — 재수확 대기)" : [
    `수확 ${snap.fetchedAt} · h ${snap.hIndex ?? "?"} · 논문 ${snap.paperCount ?? "?"} · 인용 ${snap.citationCount ?? "?"}${snap.truncated ? " · ⚠ 절단" : ""}`,
    `### 인용 상위 ${snap.topCited.length}편`, snap.topCited.length ? snap.topCited.map(snapRow).join("\n") : "(없음)",
    `### 최근 2년 ${snap.recent.length}편`, snap.recent.length ? snap.recent.map(snapRow).join("\n") : "(없음)",
  ].join("\n");

  // ⑤ 이상 신호(수치).
  const anomalies: string[] = [];
  if (row.hIndex != null && row.hIndex < 3 && target.libraryPaperCount >= 3) anomalies.push(`h-index ${row.hIndex} < 3인데 서재 ${target.libraryPaperCount}편`);
  if (row.paperCount != null && row.paperCount < target.libraryPaperCount) anomalies.push(`S2 paperCount ${row.paperCount} < 서재 ${target.libraryPaperCount}편`);
  if (isInitialForm(row.name)) anomalies.push(`이니셜형 표시명("${row.name}") — 정식 표기(canonicalName) 확인 대상`);
  const anomalyBlock = anomalies.length === 0 ? "(없음)" : anomalies.map((a) => `- ${a}`).join("\n");

  // ⑥ 현재 절 2종 — prompts.ts 잠금 문법 재사용(맥락만·출력 제외).
  const sections = (await loadEntitySections(db, "author", [target.authorId])).get(target.authorId) ?? {};
  const label = PASS_D_SECTION_LABELS.author;
  const openKeys = SECTION_KEYS.filter((k) => sections[k]?.lockedAt == null);
  const lockedKeys = SECTION_KEYS.filter((k) => sections[k]?.lockedAt != null);
  const sectionBlock = SECTION_KEYS.map((key) => {
    const cur = sections[key];
    const head = `## ${key} — ${label[key]}`;
    if (cur?.lockedAt != null) return `${head} [잠김]\n(사용자가 직접 쓴 절이다. 맥락으로만 읽고 **출력에 포함하지 마라** — 이 절은 고칠 수 없다.)\n${cur.text}`;
    if (cur == null || cur.text.trim() === "") return `${head}\n(아직 없음 — 이번에 새로 만들 수 있는 자리다. 재료가 없으면 만들지 않아도 된다.)`;
    return `${head} (작성일 ${cur.updatedAt.toISOString().slice(0, 10)})\n${cur.text}`;
  }).join("\n\n");

  // ⑦ refresh 재료 — 결정론 diff + 최신 llm 행 대비 서재 신규 논문.
  let refreshBlock = "";
  if (target.mode === "refresh") {
    const diffLine = snap == null ? "(스냅샷 없음 — 지표 변화를 알 수 없다)" : (() => {
      const d = diffAuthorSnapshots(row.profileSnapshotAtRefresh, snap);
      const line = formatSnapshotDiff(d);
      const titles = d.newPapers.map((p) => `  - ${p.title}`).join("\n");
      return `${line || "지표 변화 없음"}${d.firstTime ? " (첫 갱신 — 비교 기준 없음)" : ""}${titles ? `\n신규 논문:\n${titles}` : ""}`;
    })();
    const [last] = await db.select({ reviewed: entityRevisions.reviewedPaperIds }).from(entityRevisions)
      .where(and(eq(entityRevisions.entityKind, "author"), eq(entityRevisions.entityId, target.authorId), eq(entityRevisions.actor, "llm")))
      .orderBy(desc(entityRevisions.createdAt)).limit(1);
    const seen = new Set(last?.reviewed ?? []);
    const newLib = lib.filter((p) => !seen.has(p.id)).map((p) => p.title?.trim() || "(제목 없음)");
    refreshBlock = ["## 마지막 프로필 갱신 이후 달라진 것(결정론)", diffLine,
      newLib.length > 0 ? `서재 신규 논문: ${newLib.join(" · ")}` : "서재 신규 논문: (없음)"].join("\n");
  }

  const kindVocab = AUTHOR_LINK_KINDS.join("|");
  const sectionSchema = openKeys.map((k) => `"${k}": {"text": string, "reason": string} | "no_change"`).join(", ");
  const schema = target.mode === "initial"
    ? `{"identity": {"verdict": "confirmed|mismatch|ambiguous", "s2AuthorId": "mismatch일 때 진짜 인물의 S2 author id 또는 null", "reason": "판정 근거 한 문장", "evidence": ["근거 항목"]}, "canonicalName": "정식 표기 또는 null", "aliases": ["표기 변형"], "currentAffiliation": "현 소속 또는 null", "sections": {${sectionSchema}}, "links": [{"kind": "${kindVocab}", "url": "https://…", "reason": "서재 논문 제목/소속과 어떻게 대응하는가"}]}`
    : `{"sections": {${sectionSchema}}, "changes": [string], "currentAffiliation": "현 소속 또는 null", "links": [{"kind": "${kindVocab}", "url": "https://…", "reason": "서재 논문 제목/소속과 어떻게 대응하는가"}]}`;

  return [
    `너는 개인 논문 서재의 저자 페이지를 관리한다. 아래 저자의 ${target.mode === "initial" ? "S2 정체성을 검증하고 첫 프로필·링크를 작성" : "프로필을 갱신"}하라. 웹 검색(WebSearch)을 쓸 수 있다. JSON으로만 출력(설명·서문 금지).`,
    [
      "## 규율",
      "- 범위는 **공개 학술 프로필 범위**(소속·직위·연구 분야·경력·수상)만이다. 금지 목록: 연락처·가족·건강·주소·나이·사생활 — 절 본문에 넣으면 그 절은 버려진다.",
      "- 문장마다 출처 유형을 괄호로 표기하라(홈페이지/소속 페이지/S2/서재 논문). 근거 없는 서술은 쓰지 마라.",
      `- links 규율: kind는 ${AUTHOR_LINK_KINDS.map((k) => `${k}(${LINK_KIND_LABEL[k]})`).join("·")} 중에서만. 실제로 확인한 URL만 담고 기억·관례로 URL을 만들지 마라(추측 URL 금지). 각 항목의 reason에 "서재 논문 제목/소속과 어떻게 대응하는가"를 한국어 한 줄로 필수 기재 — reason 없는 항목은 버려진다. S2 프로필 링크는 넣지 마라(id에서 조립한다).`,
      "- 한국어 문장으로 쓰되 영어 고유명사(이름·기관·논문 제목)는 보존하라.",
      ...(target.mode === "initial" ? [
        "- identity: 서재 논문·S2 프로필 논문 목록·겹침 k/N·소속을 대조하라. 같은 사람이면 confirmed. 다른 사람이면 mismatch이고 진짜 인물의 S2 author id를 웹에서 확인해 s2AuthorId에 적어라(못 찾으면 null). 확신이 없으면 ambiguous — 오판보다 보류가 낫다.",
        "- canonicalName은 정식 전체 표기(이니셜 축약·인코딩 잔재 정정). 성(姓)이 현 표시명과 다르면 채택되지 않는다.",
      ] : [
        "- changes에는 마지막 갱신 이후 달라진 사실을 한국어 한 줄씩 담아라(없으면 빈 배열). 절은 바꿀 것이 있는 절만 새 본문을 쓰고 나머지는 \"no_change\"다.",
      ]),
      ...(lockedKeys.length > 0 ? [`- 잠긴 절(${lockedKeys.join(", ")})은 출력에 넣지 마라 — 넣어도 버려진다.`] : []),
    ].join("\n"),
    `출력 형식(JSON): ${schema}`,
    `# 저자: ${row.name} (slug: ${target.slug}) — 서재 ${target.libraryPaperCount}편`,
    `## authors 행(로컬)\n${authorBlock}`,
    `## 서재 논문 ${lib.length}편(로컬 — 결정론)\n${libBlock}\n서재 공저자 상위 ${MAX_COAUTHORS}: ${coBlock}`,
    `## S2 프로필 스냅샷(로컬 — 주간 수확)\n${snapBlock}`,
    `## 결정론 겹침\n${overlapLine}`,
    `## 이상 신호\n${anomalyBlock}`,
    `# 현재 절\n${sectionBlock}`,
    ...(refreshBlock ? [refreshBlock] : []),
    "이제 위 출력 형식의 JSON만 출력하라.",
  ].join("\n\n");
}
```

`npx vitest run tests/verify/author-prompt.test.ts` → 초록(테스트 문자열이 구현과 어긋나면 **테스트 쪽 문자열을 구현 문구에 맞춘다** — 규율 문구의 존재가 계약이지 어절 위치가 아니다). 무력화: `computeOverlap` 호출을 `{k:0,n:0,undecidable:true}` 상수로 → initial 테스트("오해소 의심")만 빨강 → 복원.
```
git add src/verify/author/prompt.ts tests/verify/author-prompt.test.ts
git commit -m "feat: 저자 검증기 T5-4 — buildAuthorPrompt(로컬 재료 7조각·잠금 문법·mode별 스키마·AUTHOR_PROFILE_VERSION ap1) (스펙 §4.3)"
```

- [ ] **Step 13: apply — 실패 테스트** `tests/verify/author-apply.test.ts` (§11 (4)(6)(8)(9) + noteAuthorAttempt)

```typescript
// 저자 검증기 인입(스펙 §4.5·§5.1) — 한 트랜잭션·첫 문장 전이 가드·사전 확인 3종·강등·null 초기화·원장 행.
import { describe, it, expect, beforeEach } from "vitest";
import { asc, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authorIdentityRevisions, authors, entityRevisions, entitySections } from "@/db/schema";
import { selectAuthorTargets, type AuthorTarget } from "@/verify/author/select";
import type { AuthorVerdict } from "@/verify/author/parse";
import { applyAuthorVerdict, noteAuthorAttempt, surnameMatches } from "@/verify/author/apply";
import { AUTHOR_PROFILE_VERSION } from "@/verify/author/prompt";
import { seedAuthor, snapshotHitting, snapshotOf } from "./author-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const t = (iso: string) => new Date(iso);
const httpOk = async () => true;
const exists = async () => true;
async function targetOf(slug: string): Promise<AuthorTarget> {
  const f = (await selectAuthorTargets(db, 50)).verify.find((x) => x.slug === slug);
  if (!f) throw new Error(`선별에 대상 없음: ${slug}`);
  return f;
}
const initial = (over: Partial<Extract<AuthorVerdict, { mode: "initial" }>> = {}): AuthorVerdict => ({
  mode: "initial",
  identity: { verdict: "confirmed", s2AuthorId: null, reason: "겹침 3/3", evidence: ["e1"] },
  canonicalName: null, aliases: [], currentAffiliation: "Uni X",
  sections: { definition: { text: "누구인가 본문", reason: "첫 프로필" }, usage: { text: "궤적 본문", reason: "첫 궤적" } },
  links: [{ kind: "homepage", url: "https://alive.org", reason: "서재 논문 소속과 대응" }],
  ...over,
});
const refresh = (over: Partial<Extract<AuthorVerdict, { mode: "refresh" }>> = {}): AuthorVerdict => ({
  mode: "refresh", sections: { definition: "no_change", usage: "no_change" }, changes: [], currentAffiliation: null, links: null, ...over,
});
const row = async (id: string) => (await db.select().from(authors).where(eq(authors.id, id)))[0];
const ledger = async (id: string) => db.select().from(authorIdentityRevisions).where(eq(authorIdentityRevisions.authorId, id)).orderBy(asc(authorIdentityRevisions.createdAt));
const revisions = async (id: string) => db.select().from(entityRevisions).where(eq(entityRevisions.entityId, id)).orderBy(asc(entityRevisions.sectionKey));

describe("전이 가드(§4.5·§11 (4)) — 사람 우선", () => {
  it("initial: 선별 뒤 identity_checked_at이 먼저 서면 failed·authors·원장·절 전부 무쓰기 · HTTP 실측은 그 전에 끝난다", async () => {
    const a = await seedAuthor(db, "raced", { over: { profileSnapshot: snapshotHitting("raced", 3) } });
    const target = await targetOf("raced");
    await db.update(authors).set({ identityCheckedAt: t("2026-09-06T00:00:00Z") }).where(eq(authors.id, a.id)); // 되돌리기/재검증과 경쟁
    const measured: string[] = [];
    const r = await applyAuthorVerdict(db, target, initial(), { httpCheck: async (u) => (measured.push(u), true), s2AuthorExists: exists });
    expect(r.outcome).toBe("failed");
    expect(r.failReason).toContain("사람 우선");
    expect(measured).toEqual(["https://alive.org"]); // 실측은 트랜잭션 앞(가드보다 앞)
    const x = await row(a.id);
    expect(x.identityVerdict).toBeNull(); expect(x.links).toBeNull(); expect(x.currentAffiliation).toBeNull();
    expect(await ledger(a.id)).toEqual([]);
    expect(await revisions(a.id)).toEqual([]);
  });
  it("refresh: requested null이고 교정 후속도 아니면 0행 → failed 무쓰기", async () => {
    const a = await seedAuthor(db, "r0", { over: { identityCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-05T00:00:00Z"), profileSnapshot: snapshotOf() } });
    const target = await targetOf("r0");
    await db.update(authors).set({ profileRefreshRequestedAt: null }).where(eq(authors.id, a.id)); // 사용자 "요청 취소"
    const r = await applyAuthorVerdict(db, target, refresh({ sections: { definition: { text: "새", reason: "r" }, usage: "no_change" } }), { httpCheck: httpOk, s2AuthorExists: exists });
    expect(r.outcome).toBe("failed");
    expect(await revisions(a.id)).toEqual([]);
    expect((await row(a.id)).profileSnapshotAtRefresh).toBeNull();
  });
});

describe("initial — 판정 갈래(§5.1·§11 (6))", () => {
  it("confirmed: 마커·verdict·절 2(create)·links·소속·원장 verify 행(before/after) · reviewedPaperIds=서재·passDVersion=ap1", async () => {
    const a = await seedAuthor(db, "ok", { over: { profileSnapshot: snapshotHitting("ok", 3) } });
    const target = await targetOf("ok");
    const r = await applyAuthorVerdict(db, target, initial(), { httpCheck: httpOk, s2AuthorExists: exists });
    expect(r).toMatchObject({ outcome: "profiled", slug: "ok", cards: 3, mode: "initial", identity: "confirmed", links: 1, droppedLinks: 0, skippedLocked: 0, changes: 0 });
    const x = await row(a.id);
    expect(x.identityCheckedAt).not.toBeNull(); expect(x.verifyAttempts).toBe(0);
    expect(x.identityVerdict).toBe("confirmed"); expect(x.currentAffiliation).toBe("Uni X");
    expect(x.links).toEqual([{ kind: "homepage", url: "https://alive.org", reason: "서재 논문 소속과 대응" }]);
    const secs = await db.select().from(entitySections).where(eq(entitySections.entityId, a.id));
    expect(secs.map((s) => [s.sectionKey, s.text, s.passDVersion]).sort()).toEqual([["definition", "누구인가 본문", AUTHOR_PROFILE_VERSION], ["usage", "궤적 본문", AUTHOR_PROFILE_VERSION]]);
    const revs = await revisions(a.id);
    expect(revs.map((v) => v.action)).toEqual(["create", "create"]);
    expect(revs[0].reviewedPaperIds).toEqual(target.libraryPaperIds); expect(revs[0].sourcePaperId).toBeNull();
    const L = await ledger(a.id);
    expect(L).toHaveLength(1);
    expect(L[0]).toMatchObject({ action: "verify", verdict: "confirmed", actor: "llm", reason: "겹침 3/3" });
    expect(L[0].before).toMatchObject({ s2AuthorId: "s2-ok", name: "ok", links: null, currentAffiliation: null });
    expect(L[0].after).toMatchObject({ currentAffiliation: "Uni X", links: [{ kind: "homepage", url: "https://alive.org", reason: "서재 논문 소속과 대응" }] });
  });

  it("confirmed + canonicalName: 성 일치면 name 교체·옛 name→aliases·LLM aliases 합류(중복·자기 제외) / 성 불일치면 그 필드만 포기(evidence 기록)", async () => {
    const a = await seedAuthor(db, "i-sutskever", { name: "I. Sutskever", over: { profileSnapshot: snapshotHitting("i-sutskever", 3), aliases: ["Sutskever, I."] } });
    const r = await applyAuthorVerdict(db, await targetOf("i-sutskever"), initial({ canonicalName: "Ilya Sutskever", aliases: ["Ilya Sutskever", "I. Sutskever", "Ilia Sutskever"] }), { httpCheck: httpOk, s2AuthorExists: exists });
    expect(r.outcome).toBe("profiled");
    const x = await row(a.id);
    expect(x.name).toBe("Ilya Sutskever");
    expect(x.aliases).toEqual(["Sutskever, I.", "I. Sutskever", "Ilia Sutskever"]);
    expect(x.slug).toBe("i-sutskever"); // slug 불변

    const b = await seedAuthor(db, "naman", { name: "Naman Goyal", over: { profileSnapshot: snapshotHitting("naman", 3) } });
    await applyAuthorVerdict(db, await targetOf("naman"), initial({ canonicalName: "Naman Agarwal" }), { httpCheck: httpOk, s2AuthorExists: exists });
    const y = await row(b.id);
    expect(y.name).toBe("Naman Goyal"); // 포기
    const L = await ledger(b.id);
    expect(JSON.stringify(L[0].evidence)).toContain("Naman Agarwal"); // 포기 사실 기록
  });

  it("🔴 mismatch+후보 통과: s2 재지정·옛 id→s2IdAliases·지표 4·s2 층·스냅샷 2열 null·verdict corrected·원장 correct 행 · 이 회차 절·links 무쓰기·실측 0", async () => {
    const a = await seedAuthor(db, "wrong", { over: { profileSnapshot: snapshotHitting("wrong", 1), hIndex: 5, paperCount: 10, citationCount: 100, authorFetchedAt: t("2026-09-01T00:00:00Z"), s2Affiliations: ["Other Uni"], s2Homepage: "https://other.org", profileSnapshotAtRefresh: snapshotOf() } });
    const measured: string[] = [];
    const r = await applyAuthorVerdict(db, await targetOf("wrong"),
      initial({ identity: { verdict: "mismatch", s2AuthorId: "s2-real", reason: "다른 사람", evidence: ["e"] } }),
      { httpCheck: async (u) => (measured.push(u), true), s2AuthorExists: async (id) => id === "s2-real" });
    expect(r).toMatchObject({ outcome: "corrected", identity: "corrected→s2-real", links: 0 });
    expect(measured).toEqual([]); // 안 실을 URL에 실 GET 없음
    const x = await row(a.id);
    expect(x.s2AuthorId).toBe("s2-real"); expect(x.s2IdAliases).toEqual(["s2-wrong"]);
    expect(x.identityVerdict).toBe("corrected"); expect(x.identityCheckedAt).not.toBeNull();
    for (const k of ["hIndex", "paperCount", "citationCount", "authorFetchedAt", "s2Homepage", "profileSnapshot", "profileSnapshotAtRefresh"] as const) expect(x[k]).toBeNull();
    expect(x.s2Affiliations).toEqual([]); expect(x.links).toBeNull();
    expect(await revisions(a.id)).toEqual([]);
    const L = await ledger(a.id);
    expect(L[0]).toMatchObject({ action: "correct", verdict: "corrected", actor: "llm" });
    expect(L[0].before).toMatchObject({ s2AuthorId: "s2-wrong", s2IdAliases: [] });
    expect(L[0].after).toMatchObject({ s2AuthorId: "s2-real", s2IdAliases: ["s2-wrong"] });
    expect(L[0].evidence).toMatchObject({ candidate: "s2-real", overlap: { k: 1, n: 3 } });
  });

  it("🔴 mismatch 사전 확인 3종 각각 실패 → ambiguous 강등(변경 0·후보·사유 evidence 보존)", async () => {
    // (i) 실재하지 않음
    const a = await seedAuthor(db, "a", { over: { profileSnapshot: snapshotHitting("a", 1) } });
    const mm = (cand: string) => initial({ identity: { verdict: "mismatch", s2AuthorId: cand, reason: "다른 사람", evidence: [] }, sections: { definition: { text: "정의", reason: "r" }, usage: { text: "궤적", reason: "r" } } });
    let r = await applyAuthorVerdict(db, await targetOf("a"), mm("ghost"), { httpCheck: httpOk, s2AuthorExists: async () => false });
    expect(r).toMatchObject({ outcome: "ambiguous", identity: "ambiguous" });
    expect((await row(a.id)).s2AuthorId).toBe("s2-a");
    expect((await ledger(a.id))[0].evidence).toMatchObject({ candidate: "ghost", failedCheck: "exists" });
    // (ii) 다른 행이 점유(s2AuthorId 또는 s2IdAliases)
    await seedAuthor(db, "owner", { s2AuthorId: "s2-owner", over: { s2IdAliases: ["s2-old-owner"] } });
    const b = await seedAuthor(db, "b", { over: { profileSnapshot: snapshotHitting("b", 1) } });
    r = await applyAuthorVerdict(db, await targetOf("b"), mm("s2-old-owner"), { httpCheck: httpOk, s2AuthorExists: exists });
    expect(r.outcome).toBe("ambiguous");
    expect((await ledger(b.id))[0].evidence).toMatchObject({ failedCheck: "taken" });
    // (iii) 절단 스냅샷 ∧ 겹침 0
    const c = await seedAuthor(db, "c", { over: { profileSnapshot: snapshotHitting("c", 0, { truncated: true }) } });
    r = await applyAuthorVerdict(db, await targetOf("c"), mm("s2-fine"), { httpCheck: httpOk, s2AuthorExists: exists });
    expect(r.outcome).toBe("ambiguous");
    expect((await ledger(c.id))[0].evidence).toMatchObject({ failedCheck: "overlap" });
    // 강등도 ambiguous 갈래 규칙: usage만 저장·definition·links 미저장·마커는 선다.
    const secs = await db.select().from(entitySections).where(eq(entitySections.entityId, c.id));
    expect(secs.map((s) => s.sectionKey)).toEqual(["usage"]);
    expect((await row(c.id)).identityCheckedAt).not.toBeNull();
    expect((await row(c.id)).identityVerdict).toBe("ambiguous");
  });

  it("mismatch 무후보 · ambiguous: verdict ambiguous·원장 verify(ambiguous)·usage만 저장·definition·links·소속 미저장·실측 0", async () => {
    const a = await seedAuthor(db, "amb", { over: { profileSnapshot: snapshotHitting("amb", 0) } });
    const measured: string[] = [];
    const r = await applyAuthorVerdict(db, await targetOf("amb"), initial({ identity: { verdict: "ambiguous", s2AuthorId: null, reason: "겹침 0/3", evidence: [] } }), { httpCheck: async (u) => (measured.push(u), true), s2AuthorExists: exists });
    expect(r).toMatchObject({ outcome: "ambiguous", links: 0 });
    expect(measured).toEqual([]);
    const x = await row(a.id);
    expect(x.identityVerdict).toBe("ambiguous"); expect(x.links).toBeNull(); expect(x.currentAffiliation).toBeNull();
    expect((await db.select().from(entitySections).where(eq(entitySections.entityId, a.id))).map((s) => s.sectionKey)).toEqual(["usage"]);
    expect((await ledger(a.id))[0]).toMatchObject({ action: "verify", verdict: "ambiguous" });
    const b = await seedAuthor(db, "nocand", { over: { profileSnapshot: snapshotHitting("nocand", 0) } });
    const r2 = await applyAuthorVerdict(db, await targetOf("nocand"), initial({ identity: { verdict: "mismatch", s2AuthorId: null, reason: "다른 사람 같으나 후보 없음", evidence: [] } }), { httpCheck: httpOk, s2AuthorExists: exists });
    expect(r2.outcome).toBe("ambiguous");
    expect((await row(b.id)).identityVerdict).toBe("ambiguous");
  });
});

describe("refresh(§4.5·§11 (8))", () => {
  const seedRefresh = (slug: string) => seedAuthor(db, slug, { over: {
    identityCheckedAt: t("2026-09-01T00:00:00Z"), identityVerdict: "confirmed", profileRefreshRequestedAt: t("2026-09-05T00:00:00Z"),
    profileSnapshot: snapshotOf({ citationCount: 1412, topCited: [{ s2Id: "n1", arxivId: null, title: "New One", year: 2026, venue: null, citationCount: 5 }] }),
    profileSnapshotAtRefresh: snapshotOf({ citationCount: 1000 }), links: [{ kind: "homepage", url: "https://old.org", reason: "옛" }],
  } });
  it("전 절 잠김 + links 0: 플래그 소비·AtRefresh 복사·attempts 0·skippedLocked 2·links 유지·원장 행 없음 — 마커는 선다", async () => {
    const a = await seedRefresh("locked");
    await db.insert(entitySections).values([
      { entityKind: "author", entityId: a.id, sectionKey: "definition", text: "u1", actor: "user", lockedAt: t("2026-09-01T00:00:00Z") },
      { entityKind: "author", entityId: a.id, sectionKey: "usage", text: "u2", actor: "user", lockedAt: t("2026-09-01T00:00:00Z") },
    ]);
    const r = await applyAuthorVerdict(db, await targetOf("locked"), refresh({ sections: { definition: { text: "x", reason: "r" }, usage: { text: "y", reason: "r" } } }), { httpCheck: httpOk, s2AuthorExists: exists });
    expect(r).toMatchObject({ outcome: "profiled", mode: "refresh", identity: null, skippedLocked: 2, links: 0 });
    const x = await row(a.id);
    expect(x.profileRefreshRequestedAt).toBeNull(); expect(x.verifyAttempts).toBe(0);
    expect(x.profileSnapshotAtRefresh).toEqual(x.profileSnapshot);
    expect(x.links).toEqual([{ kind: "homepage", url: "https://old.org", reason: "옛" }]);
    expect(await revisions(a.id)).toEqual([]);
    expect(await ledger(a.id)).toEqual([]);
    expect((await selectAuthorTargets(db, 10)).verify.map((v) => v.slug)).not.toContain("locked"); // 버킷 탈락
  });
  it("no_change → reason null인 no_change 행 / 제안 → reason 앞에 결정론 diff 접두('신규 1편·인용 +412 · ' + changes) · links 교체·소속 갱신 → 원장 profile_set 행", async () => {
    const a = await seedRefresh("chg");
    await db.insert(entitySections).values({ entityKind: "author", entityId: a.id, sectionKey: "definition", text: "old", actor: "llm" });
    const r = await applyAuthorVerdict(db, await targetOf("chg"), refresh({
      sections: { definition: { text: "new", reason: "소속 변경" }, usage: "no_change" }, changes: ["소속이 A에서 B로", "h +2"],
      currentAffiliation: "B", links: [{ kind: "scholar", url: "https://scholar.google.com/x", reason: "서재 논문과 대응" }],
    }), { httpCheck: httpOk, s2AuthorExists: exists });
    expect(r).toMatchObject({ outcome: "profiled", changes: 2, links: 1 });
    const revs = await revisions(a.id);
    expect(revs.map((v) => [v.sectionKey, v.action, v.reason])).toEqual([
      ["definition", "update", "신규 1편·인용 +412·상위 10 진입 1편 · 소속이 A에서 B로 · h +2 · 소속 변경"], // 접두 어휘는 T2 formatSnapshotDiff 정본(신규·인용·h·논문 수·상위 10 진입)
      ["usage", "no_change", null],
    ]);
    expect(revs[0].passDVersion).toBe(AUTHOR_PROFILE_VERSION);
    const x = await row(a.id);
    expect(x.currentAffiliation).toBe("B");
    expect(x.links).toEqual([{ kind: "scholar", url: "https://scholar.google.com/x", reason: "서재 논문과 대응" }]);
    const L = await ledger(a.id);
    expect(L).toHaveLength(1);
    expect(L[0]).toMatchObject({ action: "profile_set", verdict: null, actor: "llm" });
    expect(L[0].before).toMatchObject({ links: [{ kind: "homepage", url: "https://old.org", reason: "옛" }], currentAffiliation: null });
    expect(L[0].after).toMatchObject({ currentAffiliation: "B" });
  });
});

describe("links HTTP 실측(§11 (9))", () => {
  it("죽은 항목만 버림(droppedLinks) · 전부 죽으면 기존 links 유지(null이면 null) · 실측 호출 순서 = 파서 순서", async () => {
    const a = await seedAuthor(db, "half", { over: { profileSnapshot: snapshotHitting("half", 3) } });
    const measured: string[] = [];
    const r = await applyAuthorVerdict(db, await targetOf("half"), initial({ links: [
      { kind: "homepage", url: "https://alive.org", reason: "a" }, { kind: "github", url: "https://github.com/dead", reason: "b" },
    ] }), { httpCheck: async (u) => (measured.push(u), !u.includes("dead")), s2AuthorExists: exists });
    expect(r).toMatchObject({ links: 1, droppedLinks: 1 });
    expect(measured).toEqual(["https://alive.org", "https://github.com/dead"]);
    expect((await row(a.id)).links).toEqual([{ kind: "homepage", url: "https://alive.org", reason: "a" }]);
    const b = await seedAuthor(db, "dead", { over: { profileSnapshot: snapshotHitting("dead", 3) } });
    const r2 = await applyAuthorVerdict(db, await targetOf("dead"), initial(), { httpCheck: async () => false, s2AuthorExists: exists });
    expect(r2).toMatchObject({ outcome: "profiled", links: 0, droppedLinks: 1 });
    expect((await row(b.id)).links).toBeNull(); // [] 저장 금지
  });
});

describe("noteAuthorAttempt(§4.7) · surnameMatches", () => {
  it("verify_attempts +1(트랜잭션 밖 단일 문장) — 3회면 select 제외", async () => {
    const a = await seedAuthor(db, "flaky", { over: { profileSnapshot: snapshotOf() } });
    const target = await targetOf("flaky");
    await noteAuthorAttempt(db, target); await noteAuthorAttempt(db, target);
    expect((await row(a.id)).verifyAttempts).toBe(2);
    expect((await selectAuthorTargets(db, 10)).verify.map((v) => v.slug)).toEqual(["flaky"]);
    await noteAuthorAttempt(db, target);
    expect((await selectAuthorTargets(db, 10)).verify).toEqual([]);
  });
  it("surnameMatches: 마지막 토큰(대소문자·NFC·구두점 무시)이 알려진 이름 중 하나의 성과 같을 때만", () => {
    expect(surnameMatches("Ilya Sutskever", ["I. Sutskever"])).toBe(true);
    expect(surnameMatches("Aurélien Rodriguez", ["Aur'elien Rodriguez"])).toBe(true);
    expect(surnameMatches("Naman Agarwal", ["Naman Goyal", "N. Goyal"])).toBe(false);
    expect(surnameMatches("Sutskever", [])).toBe(false);
  });
});
```

- [ ] **Step 13-b: identity-guards.ts 신설(사전 확인 (ii) 술어 — apply·T6 API 공용)** `src/verify/author/identity-guards.ts`

```ts
/**
 * 정체성 교정의 결정론 사전 확인 술어 — 저자 검증기 apply(§5.1 mismatch 갈래)와 수동 S2 id 지정 API(§5.3 setS2)가
 * **같은 함수**를 쓴다(K 안에 같은 술어 2벌 금지 — 리뷰가 잡은 자리). tx도 Db로 받는다(benchmark/apply.ts 관례).
 */
import { and, eq, ne, or, sql } from "drizzle-orm";
import { authors } from "@/db/schema";
import type { Db } from "@/db/client";

/**
 * 사전 확인 (ii)(스펙 §5.1) — 후보 id가 **다른** authors 행의 s2_author_id·s2_id_aliases 어디에도 없는가.
 * 점유 = 행 병합 상황이라 이 사이클은 자동화하지 않는다(§5.2) → apply는 ambiguous 강등, API는 409. 자기 행은
 * 제외한다(되돌리기 뒤 재지정처럼 후보가 자기 s2_id_aliases에 있는 경우는 정상 경로).
 * jsonb 포함 술어는 `@>`(T2 resolveAuthor의 byS2 조회와 같은 문법 — PGlite도 지원).
 */
export async function s2IdTakenByOther(db: Db, s2AuthorId: string, exceptAuthorId: string): Promise<boolean> {
  const rows = await db
    .select({ id: authors.id })
    .from(authors)
    .where(and(
      ne(authors.id, exceptAuthorId),
      or(
        eq(authors.s2AuthorId, s2AuthorId),
        sql`${authors.s2IdAliases} @> ${JSON.stringify([s2AuthorId])}::jsonb`,
      ),
    ))
    .limit(1);
  return rows.length > 0;
}
```

(테스트는 apply 테스트 "사전 확인 3종"의 taken 갈래가 덮는다 — 별도 파일 없음.)

- [ ] **Step 14: apply 구현** `src/verify/author/apply.ts`

```typescript
/**
 * 저자 검증기 — 인입 apply(스펙 §4.5·§5.1). 모든 쓰기를 **한 트랜잭션**, 첫 문장은 **전이 가드 UPDATE**
 * (benchmark/apply.ts:69-82 "전이 먼저·사람 우선" 계승): 0행이면 아무것도 쓰지 않고 failed 착지 —
 * 되돌리기·재검증·setS2 API(웹)와 러너가 어느 순서로 겹쳐도 뒤 쓰기가 실패한다.
 * 트랜잭션 **앞**: links HTTP 실측(저장할 갈래에서만 — 안 실을 URL에 실 GET 없음) · mismatch 후보의
 * s2AuthorExists 실재 확인(네트워크) · 사전 확인 (iii)용 겹침 계산(읽기).
 * 판정별(§5.1): confirmed → 성 일치 정규화·aliases 합류·절 2·links·소속·원장 verify / mismatch+후보 → 사전 확인
 * 3종 통과 시 id 재지정·옛 id 승계·C 컬럼 null 초기화·원장 correct(**절·links 무쓰기**) · 하나라도 실패 → ambiguous
 * 강등 / ambiguous·무후보 mismatch → usage만·원장 verify(ambiguous). refresh(§4.5)는 identity 무쓰기 —
 * 절 reason에 결정론 diff 접두 · links 교체·소속 갱신은 원장 profile_set 행.
 * 수렴 마커(§4.7): 어느 판정이든 가드 UPDATE가 identity_checked_at을 세우고(최초 버킷 탈락), refresh는
 * requested를 내리고 AtRefresh를 채운다 — 절 전부 잠김·links 0·no_change여도 마커는 선다.
 */
import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import { authorIdentityRevisions, authors, papers, type AuthorLink, type IdentitySnapshot } from "@/db/schema";
import type { Db } from "@/db/client";
import { applySectionProposals, type SectionWriteTally } from "@/classify/section-write";
import { diffAuthorSnapshots, formatSnapshotDiff } from "@/ingest/author-snapshot";
import type { VerifyOutcome } from "@/verify/verifier";
import { computeOverlap, type OverlapResult } from "./local-evidence";
import { s2IdTakenByOther } from "./identity-guards";
import { AUTHOR_PROFILE_VERSION } from "./prompt";
import type { AuthorSectionProposals, AuthorVerdict } from "./parse";
import type { AuthorTarget } from "./select";

export type AuthorApplyDeps = {
  /** URL 생사 실측 — 던지지 않는 계약(VerifierDeps.httpCheck). */
  httpCheck: (url: string) => Promise<boolean>;
  /** mismatch 후보 S2 id의 실재 확인(러너 기본값 = s2AuthorDetails(id) != null — T3). */
  s2AuthorExists: (id: string) => Promise<boolean>;
};

export type AuthorApplyResult = VerifyOutcome & {
  mode: AuthorVerdict["mode"];
  /** "confirmed" | "corrected→<id>" | "ambiguous" | null(refresh) — resultLogParts 재료. */
  identity: string | null;
  links: number;
  droppedLinks: number;
  skippedLocked: number;
  changes: number;
};

type AuthorRow = typeof authors.$inferSelect;

/** 원장 before/after 튜플(IdentitySnapshot — §3.2). */
function identitySnapshot(r: Pick<AuthorRow, "s2AuthorId" | "s2IdAliases" | "name" | "aliases" | "currentAffiliation" | "links">): IdentitySnapshot {
  return { s2AuthorId: r.s2AuthorId, s2IdAliases: r.s2IdAliases, name: r.name, aliases: r.aliases, currentAffiliation: r.currentAffiliation, links: r.links };
}

/** 성(姓) 일치 결정론(§5.1) — canonicalName 마지막 토큰이 알려진 이름(현 name·aliases) 중 하나의 마지막 토큰과 같을 때만.
 *  NFC 정규화·소문자·구두점 제거("Aur'elien"류 인코딩 잔재는 성이 아니라 이름 쪽이라 무해). */
export function surnameMatches(canonicalName: string, knownNames: readonly string[]): boolean {
  const last = (s: string) => {
    const toks = s.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").trim().split(/\s+/).filter(Boolean);
    return toks.length > 0 ? toks[toks.length - 1] : null;
  };
  const c = last(canonicalName);
  return c != null && knownNames.some((k) => last(k) === c);
}

/** 저장 전 HTTP 실측 — 실패 항목만 버린다(benchmark/apply.ts measureLinks 동형·순서 보존). */
async function measureLinks(links: readonly AuthorLink[], httpCheck: AuthorApplyDeps["httpCheck"]): Promise<{ alive: AuthorLink[]; dropped: number }> {
  const alive: AuthorLink[] = [];
  let dropped = 0;
  for (const l of links) (await httpCheck(l.url)) ? alive.push(l) : dropped++;
  return { alive, dropped };
}

/** name 정규화 + aliases 합류(중복 제거·자기 제외). 성 불일치면 name은 포기하고 사유를 돌려준다. */
function normalizeName(row: AuthorRow, canonicalName: string | null, llmAliases: string[]): { name: string; aliases: string[]; rejected: string | null } {
  let name = row.name;
  let rejected: string | null = null;
  const nfc = canonicalName?.normalize("NFC") ?? null;
  if (nfc != null && nfc !== row.name) {
    if (surnameMatches(nfc, [row.name, ...row.aliases])) name = nfc;
    else rejected = `canonicalName 포기(성 불일치): ${nfc}`;
  }
  const merged = [...row.aliases, ...(name !== row.name ? [row.name] : []), ...llmAliases];
  const aliases = [...new Set(merged.map((a) => a.normalize("NFC")))].filter((a) => a !== name);
  return { name, aliases, rejected };
}

export async function noteAuthorAttempt(db: Db, target: AuthorTarget): Promise<void> {
  // 롤백된 트랜잭션 밖 단일 문장(§4.7) — 세 버킷 술어 verify_attempts < 3이 기아를 끝낸다.
  await db.update(authors).set({ verifyAttempts: sql`${authors.verifyAttempts} + 1` }).where(eq(authors.id, target.authorId));
}

export async function applyAuthorVerdict(db: Db, target: AuthorTarget, verdict: AuthorVerdict, deps: AuthorApplyDeps): Promise<AuthorApplyResult> {
  const base = { slug: target.slug, cards: target.libraryPaperCount, mode: verdict.mode, identity: null as string | null, links: 0, droppedLinks: 0, skippedLocked: 0, changes: 0 };
  const failed = (failReason: string): AuthorApplyResult => ({ ...base, outcome: "failed", cards: 0, failReason });

  // ── 트랜잭션 앞: 읽기(가드 앞 상태 — diff 기준·사전 확인 (iii) 재료)·네트워크(실측·실재 확인).
  const [pre] = await db.select().from(authors).where(eq(authors.id, target.authorId)).limit(1);
  if (!pre) return failed("저자 행 없음");

  // 판정 갈래 확정 — 절·links를 쓰는 갈래에서만 HTTP 실측(안 실을 URL에 실 GET 없음).
  let kind: "confirmed" | "corrected" | "ambiguous" | "refresh";
  let failedCheck: "exists" | "taken" | "overlap" | null = null;
  let overlap: OverlapResult | null = null;
  const candidate = verdict.mode === "initial" && verdict.identity.verdict === "mismatch" ? verdict.identity.s2AuthorId : null;
  if (verdict.mode === "refresh") kind = "refresh";
  else if (verdict.identity.verdict === "confirmed") kind = "confirmed";
  else if (candidate == null) kind = "ambiguous";
  else {
    // 사전 확인 (i)(iii)은 여기(네트워크·읽기), (ii)는 트랜잭션 안(다른 행 점유 — 쓰기 직전 최신값).
    const keys = target.libraryPaperIds.length === 0 ? [] : await db
      .select({ s2Id: papers.s2Id, arxivId: papers.arxivId }).from(papers).where(inArray(papers.id, target.libraryPaperIds));
    overlap = computeOverlap(keys, pre.profileSnapshot);
    if (!(await deps.s2AuthorExists(candidate))) failedCheck = "exists";
    else if (pre.profileSnapshot == null || (pre.profileSnapshot.truncated && overlap.k === 0)) failedCheck = "overlap";
    kind = failedCheck == null ? "corrected" : "ambiguous";
  }
  let alive: AuthorLink[] = [];
  let dropped = 0;
  if ((kind === "confirmed" || kind === "refresh") && verdict.links != null && verdict.links.length > 0) {
    ({ alive, dropped } = await measureLinks(verdict.links, deps.httpCheck));
  }
  // refresh의 결정론 diff 접두(§4.5) — 가드 UPDATE가 AtRefresh를 덮기 전 값이 기준.
  const diffPrefix = verdict.mode === "refresh" && pre.profileSnapshot != null
    ? formatSnapshotDiff(diffAuthorSnapshots(pre.profileSnapshotAtRefresh, pre.profileSnapshot)) : "";

  return db.transaction(async (tx): Promise<AuthorApplyResult> => {
    // ── 첫 문장: 전이 가드 UPDATE(사람 우선). initial/refresh 두 WHERE(§4.5).
    const guarded = verdict.mode === "initial"
      ? await tx.update(authors).set({ identityCheckedAt: new Date(), verifyAttempts: 0 })
          .where(and(eq(authors.id, target.authorId), sql`${authors.identityCheckedAt} is null`)).returning()
      : await tx.update(authors).set({ profileRefreshRequestedAt: null, profileSnapshotAtRefresh: sql`${authors.profileSnapshot}`, verifyAttempts: 0 })
          .where(and(
            eq(authors.id, target.authorId), sql`${authors.identityCheckedAt} is not null`,
            or(sql`${authors.profileRefreshRequestedAt} is not null`, and(eq(authors.identityVerdict, "corrected"), sql`${authors.profileSnapshotAtRefresh} is null`)),
          )).returning();
    const row = guarded[0];
    if (!row) return failed("사람 우선(되돌리기·재검증과 경쟁) — 전이 가드 0행");
    const before = identitySnapshot(row);
    const sections = async (proposals: AuthorSectionProposals): Promise<SectionWriteTally> =>
      applySectionProposals(tx, { kind: "author", id: target.authorId }, proposals,
        { reviewedPaperIds: target.libraryPaperIds, version: AUTHOR_PROFILE_VERSION, sourcePaperId: null });
    const ledger = async (v: { action: "verify" | "correct" | "profile_set"; verdict: "confirmed" | "corrected" | "ambiguous" | null; after: IdentitySnapshot; reason: string | null; evidence: unknown }) =>
      tx.insert(authorIdentityRevisions).values({ authorId: target.authorId, action: v.action, verdict: v.verdict, before, after: v.after, reason: v.reason, evidence: v.evidence, actor: "llm" });

    // ── refresh: identity 무쓰기 — 절(접두)·links 교체·소속 갱신·profile_set 행.
    if (verdict.mode === "refresh") {
      const prefix = [diffPrefix, ...verdict.changes].filter((s) => s !== "").join(" · ");
      const proposals = Object.fromEntries(Object.entries(verdict.sections).map(([k, p]) =>
        [k, p != null && p !== "no_change" && prefix !== "" ? { ...p, reason: `${prefix} · ${p.reason}` } : p])) as AuthorSectionProposals;
      const tally = await sections(proposals);
      const patch: Partial<typeof authors.$inferInsert> = {};
      if (alive.length > 0) patch.links = alive;
      if (verdict.currentAffiliation != null) patch.currentAffiliation = verdict.currentAffiliation;
      if (Object.keys(patch).length > 0) {
        const [after] = await tx.update(authors).set(patch).where(eq(authors.id, target.authorId)).returning();
        await ledger({ action: "profile_set", verdict: null, after: identitySnapshot(after), reason: prefix || null, evidence: { droppedLinks: dropped } });
      }
      return { ...base, outcome: "profiled", links: alive.length, droppedLinks: dropped, skippedLocked: tally.skippedLocked, changes: verdict.changes.length };
    }

    // ── initial
    const { identity } = verdict;
    if (kind === "corrected" && candidate != null) {
      // 사전 확인 (ii): 다른 행이 s2AuthorId 또는 s2IdAliases로 점유 = 행 병합 상황(이번 사이클 밖 §5.2) → 강등.
      // 술어는 identity-guards.ts 한 벌(T6 setS2 API도 같은 함수 — K 안 2벌 금지).
      if (await s2IdTakenByOther(tx, candidate, target.authorId)) { kind = "ambiguous"; failedCheck = "taken"; }
    }

    if (kind === "corrected" && candidate != null) {
      const norm = normalizeName(row, verdict.canonicalName, verdict.aliases);
      const s2IdAliases = row.s2AuthorId != null && !row.s2IdAliases.includes(row.s2AuthorId) ? [...row.s2IdAliases, row.s2AuthorId] : row.s2IdAliases;
      const [after] = await tx.update(authors).set({
        s2AuthorId: candidate, s2IdAliases, name: norm.name, aliases: norm.aliases, identityVerdict: "corrected",
        currentAffiliation: verdict.currentAffiliation,
        // C 컬럼은 null로만(남의 수치·논문 목록을 남기지 않는다 — 다음 주간 수확이 author_fetched_at IS NULL로 채운다).
        hIndex: null, paperCount: null, citationCount: null, authorFetchedAt: null,
        s2Affiliations: [], s2Homepage: null, profileSnapshot: null, profileSnapshotAtRefresh: null,
      }).where(eq(authors.id, target.authorId)).returning();
      await ledger({ action: "correct", verdict: "corrected", after: identitySnapshot(after), reason: identity.reason,
        evidence: { candidate, overlap: overlap && { k: overlap.k, n: overlap.n, undecidable: overlap.undecidable }, llmEvidence: identity.evidence, nameRejected: norm.rejected } });
      // 이 회차엔 절·links를 쓰지 않는다 — select 버킷 2가 다음에 refresh로 첫 프로필을 쓴다.
      return { ...base, outcome: "corrected", identity: `corrected→${candidate}` };
    }

    if (kind === "ambiguous") {
      // 무후보 mismatch·ambiguous·강등: usage(서재 궤적)만 — 서재 재료뿐이라 오인 위험이 없다. definition·links·소속 미저장.
      // definition 키를 **아예 넘기지 않는다**(Partial — T4): no_change 행조차 남기지 않아 이력이 '정체성 미확정'과 어긋나지 않는다.
      const tally = await sections({ usage: verdict.sections.usage });
      const [after] = await tx.update(authors).set({ identityVerdict: "ambiguous" }).where(eq(authors.id, target.authorId)).returning();
      await ledger({ action: "verify", verdict: "ambiguous", after: identitySnapshot(after), reason: identity.reason,
        evidence: { candidate, failedCheck, overlap: overlap && { k: overlap.k, n: overlap.n, undecidable: overlap.undecidable }, llmVerdict: identity.verdict, llmEvidence: identity.evidence } });
      return { ...base, outcome: "ambiguous", identity: "ambiguous", skippedLocked: tally.skippedLocked };
    }

    // confirmed
    const norm = normalizeName(row, verdict.canonicalName, verdict.aliases);
    const tally = await sections(verdict.sections);
    const [after] = await tx.update(authors).set({
      identityVerdict: "confirmed", name: norm.name, aliases: norm.aliases,
      ...(alive.length > 0 ? { links: alive } : {}), // 실측 생존 0건이면 기존값 유지([] 저장 금지)
      ...(verdict.currentAffiliation != null ? { currentAffiliation: verdict.currentAffiliation } : {}),
    }).where(eq(authors.id, target.authorId)).returning();
    await ledger({ action: "verify", verdict: "confirmed", after: identitySnapshot(after), reason: identity.reason,
      evidence: { llmEvidence: identity.evidence, nameRejected: norm.rejected, droppedLinks: dropped } });
    return { ...base, outcome: "profiled", identity: "confirmed", links: alive.length, droppedLinks: dropped, skippedLocked: tally.skippedLocked };
  });
}
```

`npx vitest run tests/verify/author-apply.test.ts` → 초록. (T4 `applySectionProposals`의 proposals 인자 타입이 `Record<SectionKey, PassDSectionOutput>`와 구조적으로 다르면 **호출부에서 그 타입으로 맞춘다** — T4 시그니처가 정본.)

- [ ] **Step 15: 무력화 짝(apply)** — 각각 실측 후 복원:
  1. initial 가드 WHERE의 `is null` 조건 제거 → "전이 가드 initial" 테스트만 빨강.
  2. 사전 확인 (ii) `taken` 블록 제거 → "사전 확인 3종" 테스트만 빨강(taken).
  3. corrected 갈래 `profileSnapshot: null … s2Affiliations: []` 초기화 제거 → "mismatch+후보 통과" 테스트만 빨강.
  4. `measureLinks` 호출을 `alive = verdict.links ?? []`로 → "links HTTP 실측" 테스트만 빨강.
  5. refresh `prefix` 접두 제거 → "no_change/접두" 테스트만 빨강.
  `git status --short src/verify/author tests/verify` 확인.
```
git add src/verify/author/apply.ts tests/verify/author-apply.test.ts
git commit -m "feat: 저자 검증기 T5-5 — apply(전이 가드 2 WHERE·판정 갈래 4·사전 확인 3종 강등·C 컬럼 null 초기화·원장 행·links 실측·noteAuthorAttempt) (스펙 §4.5·§5.1)"
```

- [ ] **Step 16: factory + 등록 — 실패 테스트** `tests/verify/author-factory.test.ts` (§11 (5) noteAttempt 두 경로·(13) targetNote·등록 핀)

```typescript
// 저자 검증기 조립·등록(스펙 §4.1·§4.7) — runVerify에 [createAuthorVerifier]만 주입해 훅 두 경로(parse null·apply 예외)를
// 실DB로 본다. 실 네트워크 0(httpCheck·s2AuthorExists 스텁).
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors } from "@/db/schema";
import { runVerify, countVerifyTargets } from "@/verify/run-verify";
import { VERIFIER_FACTORIES, type VerifierDeps } from "@/verify/verifier";
import { createAuthorVerifier } from "@/verify/author/factory";
import { selectAuthorTargets } from "@/verify/author/select";
import { seedAuthor, snapshotHitting } from "./author-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const deps: VerifierDeps = { httpCheck: async () => true, s2AuthorExists: async () => true };
const confirmedJson = JSON.stringify({
  identity: { verdict: "confirmed", s2AuthorId: null, reason: "겹침 3/3", evidence: [] }, canonicalName: null, aliases: [], currentAffiliation: null,
  sections: { definition: { text: "정의(출처: S2)", reason: "첫 프로필" }, usage: "no_change" }, links: [],
});

describe("createAuthorVerifier", () => {
  it("등록: VERIFIER_FACTORIES = [benchmark, author](목록 순서 = 예산 우선) · name/allowedTools/targetLabel/cardCount/targetNote", async () => {
    expect(VERIFIER_FACTORIES.map((f) => f(deps).name)).toEqual(["benchmark", "author"]);
    const v = createAuthorVerifier(deps);
    expect(v.allowedTools).toEqual(["WebSearch"]);
    await seedAuthor(db, "n", { papers: 4, over: { profileSnapshot: snapshotHitting("n", 4) } });
    const [target] = (await selectAuthorTargets(db, 1)).verify;
    expect(v.targetLabel(target)).toBe("n");
    expect(v.cardCount(target)).toBe(4);
    expect(v.targetNote?.(target)).toBe("initial · 서재 4편 · 스냅샷 있음");
  });

  it("🔴 noteAttempt 경로 1: 파싱 실패 ×3 → verify_attempts 3 → 4회차 select 제외(예산 영구 점유 차단) · vUnparsed 집계", async () => {
    const a = await seedAuthor(db, "flaky", { over: { profileSnapshot: snapshotHitting("flaky", 3) } });
    for (let i = 1; i <= 3; i++) {
      const tally = await runVerify(db, 5, { callLlm: () => "JSON 아님", httpCheck: deps.httpCheck }, [createAuthorVerifier]);
      expect(tally.vUnparsed).toBe(1);
      expect((await db.select().from(authors).where(eq(authors.id, a.id)))[0].verifyAttempts).toBe(i);
    }
    expect(await countVerifyTargets(db, 5, [createAuthorVerifier])).toBe(0);
    const tally = await runVerify(db, 5, { callLlm: () => "JSON 아님" }, [createAuthorVerifier]);
    expect(tally.targetsV).toBe(0);
    expect((await db.select().from(authors).where(eq(authors.id, a.id)))[0].identityCheckedAt).toBeNull(); // 마커 안 섬
  });

  it("🔴 noteAttempt 경로 2: apply 예외(주입된 s2AuthorExists 스텁이 던짐 — S2 5xx 흉내 + mismatch 후보)도 +1 · failedV 집계 · 마커 안 섬", async () => {
    // 러너(T3 closeVerifierDeps)는 미주입이면 실 s2AuthorDetails를 닫아 넘기므로 '미주입' 경로는 러너에서 도달 불가·
    // 실 네트워크 금지 — 던지는 스텁을 RunVerifyDeps.s2AuthorExists로 명시 주입해 예외 경로를 만든다.
    const a = await seedAuthor(db, "boom", { over: { profileSnapshot: snapshotHitting("boom", 1) } });
    const raw = JSON.stringify({ identity: { verdict: "mismatch", s2AuthorId: "s2-other", reason: "다른 사람", evidence: [] }, sections: {}, links: [] });
    const logs: string[] = [];
    const tally = await runVerify(db, 5, { callLlm: () => raw, httpCheck: deps.httpCheck, s2AuthorExists: async () => { throw new Error("S2 500"); }, log: (m) => logs.push(m) }, [createAuthorVerifier]);
    expect(tally.failedV).toBe(1);
    expect(logs.some((l) => l.startsWith("실패 author/boom"))).toBe(true);
    const [x] = await db.select().from(authors).where(eq(authors.id, a.id));
    expect(x.verifyAttempts).toBe(1);
    expect(x.identityCheckedAt).toBeNull();
  });

  it("정상 경로: confirmed → vProfiled 1 · 결과 로그에 'initial'·'정체성 confirmed' · parse는 buildPrompt 선행 없이는 null", async () => {
    await seedAuthor(db, "good", { over: { profileSnapshot: snapshotHitting("good", 3) } });
    const logs: string[] = [];
    const tally = await runVerify(db, 5, { callLlm: () => confirmedJson, httpCheck: deps.httpCheck, log: (m) => logs.push(m) }, [createAuthorVerifier]);
    expect(tally.vProfiled).toBe(1);
    expect(tally.doneV).toBe(1);
    expect(logs.some((l) => l.includes("완료(Pass V) author/good") && l.includes("initial") && l.includes("정체성 confirmed"))).toBe(true);
    expect(createAuthorVerifier(deps).parse(confirmedJson)).toBeNull();
  });
});
```

- [ ] **Step 17: factory 구현 + 등록** `src/verify/author/factory.ts` · `src/verify/verifier.ts`

```typescript
/**
 * 저자 검증기 조립(팩토리 — 스펙 §4.1). benchmark/factory.ts 관례: ctx(mode·현 S2 id)를 클로저로 닫아 계약
 * 시그니처 parse(raw)로 어댑트하고, 외부 의존(httpCheck·s2AuthorExists)은 여기서 닫는다. 계약 적합 핀은
 * verifier.ts VERIFIER_FACTORIES 등록(대입 — 메서드 이변성). 벤치마크 **뒤**에 꽂힌다(목록 순서 = 예산 우선).
 */
import type { Db } from "@/db/client";
import type { VerifierDeps, VerifierSelection } from "@/verify/verifier";
import { selectAuthorTargets, type AuthorTarget } from "./select";
import { buildAuthorPrompt } from "./prompt";
import { parseAuthorVerdict, type AuthorVerdict, type ParseAuthorVerdictCtx } from "./parse";
import { applyAuthorVerdict, noteAuthorAttempt, type AuthorApplyResult } from "./apply";

export type AuthorVerifier = {
  name: string;
  allowedTools: readonly string[] | undefined;
  select(db: Db, limit: number): Promise<VerifierSelection<AuthorTarget>>;
  buildPrompt(db: Db, target: AuthorTarget): Promise<string>;
  parse(raw: string): AuthorVerdict | null;
  apply(db: Db, target: AuthorTarget, verdict: AuthorVerdict): Promise<AuthorApplyResult>;
  applyAutoApprove(db: Db, target: AuthorTarget): Promise<AuthorApplyResult>;
  applyAutoReject(db: Db, target: AuthorTarget): Promise<AuthorApplyResult>;
  targetLabel(target: AuthorTarget): string;
  cardCount(target: AuthorTarget): number;
  resultLogParts(result: AuthorApplyResult): string[];
  targetNote(target: AuthorTarget): string;
  noteAttempt(db: Db, target: AuthorTarget, cause: "unparsed" | "failed"): Promise<void>;
};

export function createAuthorVerifier(deps: VerifierDeps): AuthorVerifier {
  let ctx: ParseAuthorVerdictCtx | null = null;
  // s2AuthorExists 미주입은 조립 오류다 — 조용한 강등(false 폴백)이 아니라 mismatch 후보 갈래에서만 던져
  // 그 대상이 failedV로 표면화되게 한다. 러너 경로에서는 **도달 불가**(T3 closeVerifierDeps가 항상 기본값을
  // 닫아 넘긴다) — 팩토리를 직접 조립하는 테스트만 이 갈래를 본다. 주입된 함수가 던지면(S2 429/5xx —
  // s2Get은 던진다) 그대로 통과시켜 종 단위 실패(failedV + noteAttempt "failed")로 재시도에 맡긴다.
  const s2AuthorExists = deps.s2AuthorExists ?? (async () => { throw new Error("VerifierDeps.s2AuthorExists 미주입"); });
  return {
    name: "author",
    allowedTools: ["WebSearch"],
    select: (db, limit) => selectAuthorTargets(db, limit),
    async buildPrompt(db, target) {
      ctx = { mode: target.mode, currentS2AuthorId: target.s2AuthorId };
      return buildAuthorPrompt(db, target);
    },
    parse(raw) {
      if (ctx == null) return null; // buildPrompt 선행 계약 밖의 호출 — mode를 모르면 판독 불가
      return parseAuthorVerdict(raw, ctx);
    },
    apply: (db, target, verdict) => applyAuthorVerdict(db, target, verdict, { httpCheck: deps.httpCheck, s2AuthorExists }),
    // auto 2버킷은 select가 항상 []이라 호출되지 않는다 — 오배선은 던져서 failedV로 표면화(벤치마크 autoApprove 동형).
    applyAutoApprove: async (_db, target) => { throw new Error(`저자 검증기에 auto 버킷 없음: ${target.slug}`); },
    applyAutoReject: async (_db, target) => { throw new Error(`저자 검증기에 auto 버킷 없음: ${target.slug}`); },
    targetLabel: (target) => target.slug,
    cardCount: (target) => target.libraryPaperCount, // 도크 "대상의 단위 수(카드/논문)" — 저자는 서재 논문 수
    targetNote: (target) => `${target.mode} · 서재 ${target.libraryPaperCount}편 · 스냅샷 ${target.snapshotPresent ? "있음" : "없음"}`,
    noteAttempt: (db, target) => noteAuthorAttempt(db, target),
    resultLogParts(r) {
      const parts: string[] = [r.mode];
      if (r.identity != null) parts.push(`정체성 ${r.identity}`);
      if (r.links > 0) parts.push(`links ${r.links}`);
      if (r.droppedLinks > 0) parts.push(`죽은 링크 ${r.droppedLinks} 버림`);
      if (r.skippedLocked > 0) parts.push(`잠김 ${r.skippedLocked}`);
      if (r.changes > 0) parts.push(`changes ${r.changes}`);
      return parts;
    },
  };
}
```

`src/verify/verifier.ts:24` 아래에 `import { createAuthorVerifier } from "@/verify/author/factory";` 추가, `:116-118`:
```typescript
export const VERIFIER_FACTORIES: readonly VerifierFactory[] = [
  createBenchmarkVerifier,
  createAuthorVerifier, // 저자 사이클 T5 — 벤치마크 뒤(목록 순서 = 예산 우선, 스펙 §4.1)
];
```
헤더 도크 `:114` "다음 사이클의 저자·기관 검증기도 여기 꽂힌다" → "저자 검증기(2026-09)가 둘째로 꽂혔다 — 기관 검증기도 같은 한 줄".

`npx vitest run tests/verify/author-factory.test.ts` → 초록. (targetNote 문자열은 스펙 예시 "겹침 8/8"을 싣지 않는다 — 훅이 db 없이 동기라 겹침을 모른다; 겹침은 프롬프트·원장 evidence에 있다.)

- [ ] **Step 18: 무력화(factory)** — `noteAttempt` 멤버 삭제 → "noteAttempt 경로 1·2" 두 테스트만 빨강(attempts 0) → 복원. `VERIFIER_FACTORIES`에서 `createAuthorVerifier` 제거 → "등록" 테스트만 빨강 → 복원.

- [ ] **Step 19: 전량·tsc·벤치마크 바이트 불변 확인**
```
npx tsc --noEmit
npx vitest run
```
기대: 기존 tests/verify 전량 초록 · 신규 7파일 초록 · 전체 실패 0. 단 `tests/verify/run-verify.test.ts:228-234`의 `expect(VERIFIER_FACTORIES).toHaveLength(1)`은 등록으로 빨강이 된다 — **의식적 갱신**(같은 커밋):

```ts
    expect(VERIFIER_FACTORIES).toHaveLength(2); // 저자 사이클 T5: 벤치마크 + 저자(목록 순서 = 예산 우선순위)
    expect(VERIFIER_FACTORIES[0]({ httpCheck: async () => true }).name).toBe("benchmark");
    expect(VERIFIER_FACTORIES[1]({ httpCheck: async () => true }).name).toBe("author");
```

`git diff --exit-code -- src/verify/benchmark tests/verify/benchmark-*.test.ts` → 0(벤치마크 파일 무변 — 무변 게이트는 이 5파일에 한정).

- [ ] **Step 20: 커밋(factory·등록)**
```
git add src/verify/author/factory.ts src/verify/verifier.ts tests/verify/author-factory.test.ts
git commit -m "feat: 저자 검증기 T5-6 — createAuthorVerifier 조립·VERIFIER_FACTORIES 등록(벤치마크 뒤)·noteAttempt/targetNote 훅 (스펙 §4.1·§4.7)"
```

- [ ] **Step 21: 1종 실측 검수 — 코디네이터 전담(claude -p·실DB·마이그레이션 적용은 구현자 금지)**
  1. `drizzle/0045` 적용 확인(T1) → `POST /api/harvest {authors:true}` 1회(스냅샷 선충전 ≈ 4분, T2).
  2. `psql`로 Naman Goyal 행 확인: `select slug, s2_author_id, h_index, paper_count, profile_snapshot is not null from authors where name ilike 'naman goyal';`
  3. 첫 대상을 Naman Goyal로 고정하려면 최초 버킷 정렬(편수 desc)상 8편이 최다이므로 자연 선두 — `npm run notes:run -- --pass v --verify-limit 1`.
  4. 기대 로그: `V 큐 선별 — author …` · `Pass V: author/naman-goyal — initial · 서재 8편 · 스냅샷 있음` · 프롬프트에 `겹침 0/8 — **오해소 의심**`(스냅샷이 실제로 h=2·10편이면) · 결과 `완료(Pass V) author/naman-goyal → …(initial·정체성 corrected→<id> 또는 ambiguous)`.
  5. 검수 SQL: `select action, verdict, reason, evidence from author_identity_revisions order by created_at desc limit 3;` · `select section_key, action, reason from entity_revisions where entity_kind='author' order by created_at desc;` · corrected면 `select h_index, profile_snapshot from authors where slug='naman-goyal'` 전부 null 확인 → 다음 `harvest {authors:true}` 후 버킷 2 재선정(`--verify-limit 1` 재실행 → refresh) 관찰.
  6. 판정 품질이 나쁘면 prompt.ts 규율 문장만 손보고 `AUTHOR_PROFILE_VERSION` 유지(ap1 — 첫 소진 전) → 초기 소진 §12(30×4)는 T8 운영 순서.
  7. 실측 기록을 플랜 이 절 아래 인용 블록으로 남긴다(커밋 메시지 "docs: T5 실측 — …").

---

### T6: K API — /api/authors/[id]/{refresh,identity,identity-revert,reverify} + latestLlmReview (스펙 §5.3·§7·§11 (15) — K)

> **구현자 제약(재게시)**: `claude -p` 실행 금지 · 실DB 쓰기 금지(테스트는 PGlite `createTestDb`만) · 마이그레이션 적용 금지(생성도 이 태스크엔 없음 — 0045는 T1) · dev 서버 재시작 금지 · 미추적 `.claude/`·`storage/`·`output/` 커밋 금지 · 실 네트워크 금지(`s2AuthorExists`는 스텁 주입) · 작업 트리의 다른 세션 변경 파일(`src/review/`·`src/app/inbox/*`·`src/app/api/palette/route.ts`·`src/app/graph/graph3-client.tsx`·`src/app/home/revisit-quote.tsx`·`src/app/nav-back.ts`·`src/app/papers/[id]/reader-shell.tsx`·`src/app/terms.ts`·`package.json`·`docs/ARCHITECTURE.md`의 기존 diff)에 손대지 말고 **git add는 경로 지정**.
>
> **선행 조건**: T1 병합(schema `authors` 신규 컬럼·`authorIdentityRevisions`·`IdentitySnapshot`·`AuthorLink` 타입·`drizzle/0045_author_entity.sql`·`ENTITY_NOT_FOUND.author`·entityKind enum `"author"`). `createTestDb`가 `drizzle/*.sql` 전량을 적용하므로 0045 없이는 이 태스크의 테스트가 전부 빨갛다. T5(`src/verify/author/*`)·T7(화면)과는 **독립** — 이 태스크는 그쪽 심볼을 import하지 않는다.
>
> **설계 요지(스펙 §5.3·§7)**: 웹 API 4종은 DB만 쓴다(claude -p·HTTP 실측 없음). 각 라우트는 `route.ts` 얇은 어댑터 + `logic.ts` 순수 검증·트랜잭션(`api/entity-sections`·`papers/[id]/queue-state` 관례). 원장(`author_identity_revisions`) 행과 `authors` 갱신은 **한 트랜잭션**(section-edit.ts 원자성 논리 — 원장이 일어나지 않은 변경을 주장하지 않게). 러너 apply와의 경쟁은 apply 첫 문장 가드 UPDATE가 막는다(§5.4) — 여기서는 `identity_checked_at`을 세우거나(setS2) 내리는(reverify) 것으로 가드의 술어를 움직인다. `runNowRequested`는 정책 API 규칙대로 **true로만**(`updatePolicy` 재사용 — O 소유 표 예외 등재는 T8).

**Files:**
- Create `src/app/api/authors/[id]/author-identity.ts` — 4 logic의 공용 재료(uuid 검증·행 읽기·`IdentitySnapshot` 조립·사전 확인 (ii)·예산 0 경고)
- Create `src/app/api/authors/[id]/refresh/logic.ts`·`route.ts`
- Create `src/app/api/authors/[id]/identity/logic.ts`·`route.ts`
- Create `src/app/api/authors/[id]/identity-revert/logic.ts`·`route.ts`
- Create `src/app/api/authors/[id]/reverify/logic.ts`·`route.ts`
- Modify `src/classify/entity-history.ts:14`(import에 `sql` 추가)·`:218` 말미(`latestLlmReview` 추가)
- Test Create `tests/api/author-refresh.test.ts`·`tests/api/author-identity.test.ts`·`tests/api/author-identity-revert.test.ts`·`tests/api/author-reverify.test.ts` · Modify `tests/classify/entity-history.test.ts` 말미(describe 1개 추가)

읽고 맞춘 실물(구현자 재확인 불요): route 관례 `src/app/api/entity-sections/route.ts:8-25`(NextResponse·`dynamic = "force-dynamic"`·body `.catch(() => null)`) · `[id]` params 관례 `src/app/api/papers/[id]/queue-state/route.ts:9-10`(`ctx: { params: Promise<{ id: string }> }`) · uuid 정규식 `src/app/api/entity-sections/logic.ts:26` · `updatePolicy(db, patch): Promise<StoredPolicy>` `src/notes/policy-store.ts:33-41`(행 없으면 자동 생성 — `verifyLimitPerRun`이 반환값에 실린다) · `runNowRequested` true만 규칙 `src/app/api/notes/policy/logic.ts:88-93` · 트랜잭션 안 `tx`를 `Db` 인자로 넘기는 관례 `src/verify/benchmark/apply.ts:63-67·149` · `ENTITY_NOT_FOUND` `src/classify/entity-kind-tables.ts:110` · `s2AuthorDetails(authorId): Promise<AuthorDetails | null>` `src/ingest/semantic-scholar.ts:191` · `entityRevisions` 정렬 관례 `src/classify/entity-history.ts:124-126` · PGlite 밀리초 동률 함정 `tests/classify/entity-history.test.ts:28-32`.

---

- [ ] **Step 1: 공용 재료 모듈 작성(테스트 없음 — 4 logic 테스트가 관통)**

`src/app/api/authors/[id]/author-identity.ts` 신설:

```ts
/**
 * 저자 사용자 API 4종(refresh·identity·identity-revert·reverify)의 공용 재료 — 스펙 §5.3 "route 얇게 +
 * logic 순수 검증 + 트랜잭션". 넷이 같은 authors 행 읽기·같은 정체성 튜플(IdentitySnapshot)·같은 uuid
 * 검증·같은 예산 0 경고를 쓰므로 한 벌만 둔다(entity-sections/logic.ts UUID_RE와 같은 판단 — 형식
 * 오류는 DB에 묻기 전에 400으로 끊는다).
 *
 * **쓰기는 여기 없다** — 각 logic이 자기 트랜잭션 안에서 한다: 원장(author_identity_revisions) 행과
 * authors 갱신이 한 트랜잭션이어야 원장이 일어나지 않은 변경을 주장하지 않는다(section-edit.ts의
 * 절 upsert + user_edit 이력 원자성과 같은 논리).
 *
 * 트립와이어: 러너 apply(src/verify/author/apply.ts — T5)와 이 API는 같은 authors 행을 두고 경쟁한다.
 * 여기서 identity_checked_at을 **세우면**(setS2) 러너 initial 가드 UPDATE(`… IS NULL`)가 0행이 되어
 * 사람 판정이 이기고, **내리면**(reverify) 최초 버킷에 재선정된다(스펙 §5.4 "사람 우선").
 */
import { and, eq, ne, or, sql } from "drizzle-orm";
import { authors, type IdentitySnapshot } from "@/db/schema";
import type { Db } from "@/db/client";
import type { StoredPolicy } from "@/notes/policy-store";

/** uuid 형식(버전 무관 8-4-4-4-12 hex) — entity-sections/logic.ts:26과 같은 정규식. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}

/** S2 author id 형식 — 숫자 문자열(실측 "39589154"). 형식 밖은 실재 확인(S2 호출)에 가기 전에 400. */
const S2_AUTHOR_ID_RE = /^\d{1,20}$/;
export function isS2AuthorId(v: unknown): v is string {
  return typeof v === "string" && S2_AUTHOR_ID_RE.test(v);
}

/**
 * 네 API가 검증·복원에 쓰는 컬럼만(K 소유 정체성 층 + 상태 마커). 지표·스냅샷(C 소유)은 읽지 않는다 —
 * 이 API들은 그 컬럼을 **null로만** 만든다(스펙 §10 소유권 표 "교정·되돌리기는 C 컬럼을 null로만").
 */
export type AuthorIdentityRow = Pick<
  typeof authors.$inferSelect,
  | "id" | "slug" | "name" | "aliases" | "s2AuthorId" | "s2IdAliases" | "currentAffiliation" | "links"
  | "identityVerdict" | "identityCheckedAt" | "verifyAttempts" | "profileRefreshRequestedAt"
>;

export async function loadAuthorIdentity(db: Db, authorId: string): Promise<AuthorIdentityRow | null> {
  const [row] = await db
    .select({
      id: authors.id, slug: authors.slug, name: authors.name, aliases: authors.aliases,
      s2AuthorId: authors.s2AuthorId, s2IdAliases: authors.s2IdAliases,
      currentAffiliation: authors.currentAffiliation, links: authors.links,
      identityVerdict: authors.identityVerdict, identityCheckedAt: authors.identityCheckedAt,
      verifyAttempts: authors.verifyAttempts, profileRefreshRequestedAt: authors.profileRefreshRequestedAt,
    })
    .from(authors)
    .where(eq(authors.id, authorId))
    .limit(1);
  return row ?? null;
}

/** 원장 before/after 튜플(스펙 §3.2 IdentitySnapshot) — 행에서 정체성 6키만 뽑는다. */
export function identitySnapshotOf(row: AuthorIdentityRow): IdentitySnapshot {
  return {
    s2AuthorId: row.s2AuthorId,
    s2IdAliases: row.s2IdAliases,
    name: row.name,
    aliases: row.aliases,
    currentAffiliation: row.currentAffiliation,
    links: row.links,
  };
}

/** 사전 확인 (ii) — 술어의 정본은 T5 `src/verify/author/identity-guards.ts`(apply와 공용, K 안 2벌 금지).
 *  여기서는 재수출만(4 logic이 이 모듈 하나만 import하는 관례 유지). `and/ne/or/sql` import가 이 파일에서
 *  더 이상 안 쓰이면 지운다(tsc noUnusedLocals). */
export { s2IdTakenByOther } from "@/verify/author/identity-guards";

/** 스펙 §7 응답 warning 문구 — 예산 0이면 버튼이 죽어 보인다(§13 위험 "버튼이 죽어 보임"). */
export const VERIFY_BUDGET_ZERO_WARNING = "검증 예산 0 — /status에서 올려야 실행됩니다";

export type RunNowResponse = { ok: true; policyVerifyLimit: number; warning?: string };

/** updatePolicy 반환값 → 응답. warning 키는 예산 0일 때만 싣는다(0이 아니면 키 자체가 없다 — 화면이 `in`으로 본다). */
export function runNowResponse(policy: StoredPolicy): RunNowResponse {
  const out: RunNowResponse = { ok: true, policyVerifyLimit: policy.verifyLimitPerRun };
  if (policy.verifyLimitPerRun === 0) out.warning = VERIFY_BUDGET_ZERO_WARNING;
  return out;
}
```

- [ ] **Step 2: refresh — 실패 테스트 선작성**

`tests/api/author-refresh.test.ts` 신설:

```ts
/**
 * POST /api/authors/[id]/refresh — 프로필 갱신 요청(저자 스펙 §7 · §11 (15)). 버튼 = 플래그
 * (profile_refresh_requested_at) + runNowRequested true. 검증: uuid → 존재 → identity_checked_at NOT NULL
 * (아니면 409 "최초 검증 대기"). 응답 warning은 정책 verifyLimitPerRun 0일 때만.
 * queue-state-route 문법 동형 — 라우트가 아니라 logic(requestProfileRefresh·cancelProfileRefresh)을 PGlite로.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, noteRunPolicy } from "@/db/schema";
import { updatePolicy } from "@/notes/policy-store";
import { requestProfileRefresh, cancelProfileRefresh } from "@/app/api/authors/[id]/refresh/logic";
import { VERIFY_BUDGET_ZERO_WARNING } from "@/app/api/authors/[id]/author-identity";

const NIL = "00000000-0000-0000-0000-000000000000";
const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

async function seedAuthor(db: TestDb, opts: { checked?: boolean; attempts?: number } = {}) {
  const [a] = await db.insert(authors).values({
    name: "Ilya Sutskever", slug: "ilya-sutskever", s2AuthorId: "1701686",
    identityCheckedAt: opts.checked === false ? null : at(1),
    verifyAttempts: opts.attempts ?? 0,
  }).returning();
  return a;
}

async function authorRow(db: TestDb, id: string) {
  const [row] = await db.select().from(authors).where(eq(authors.id, id));
  return row;
}

async function policyRow(db: TestDb) {
  const [row] = await db.select().from(noteRunPolicy).where(eq(noteRunPolicy.id, "default"));
  return row;
}

describe("requestProfileRefresh — 버튼 = 플래그 + runNowRequested", () => {
  it("uuid 형식이 아니면 400 — DB에 묻기 전에 끊는다", async () => {
    const db = await createTestDb();
    const r = await requestProfileRefresh(db, "abc");
    expect(r).toEqual({ ok: false, status: 400, error: "id는 uuid 형식이어야 합니다" });
  });

  it("없는 저자는 404", async () => {
    const db = await createTestDb();
    const r = await requestProfileRefresh(db, NIL);
    expect(r).toEqual({ ok: false, status: 404, error: "해당 저자가 없습니다" });
  });

  it("identity_checked_at이 null이면 409 '최초 검증 대기' — 플래그·정책 모두 무쓰기", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, { checked: false });
    const r = await requestProfileRefresh(db, a.id);
    expect(r.ok).toBe(false);
    expect((r as { ok: false; status: number; error: string }).status).toBe(409);
    expect((r as { ok: false; error: string }).error).toContain("최초 검증 대기");
    expect((await authorRow(db, a.id)).profileRefreshRequestedAt).toBeNull();
    // 정책 행은 생기지도 않는다(updatePolicy는 행을 만든다 — 호출되지 않았다는 증거).
    expect(await policyRow(db)).toBeUndefined();
  });

  it("정상: requested_at 세팅·verify_attempts 0 리셋·runNowRequested true·예산 0이면 warning", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, { attempts: 3 }); // 3회 실패 뒤 버튼 = 리셋(스펙 §4.7)
    const r = await requestProfileRefresh(db, a.id);
    expect(r).toEqual({ ok: true, policyVerifyLimit: 0, warning: VERIFY_BUDGET_ZERO_WARNING });
    const row = await authorRow(db, a.id);
    expect(row.profileRefreshRequestedAt).toBeInstanceOf(Date);
    expect(row.verifyAttempts).toBe(0);
    expect(row.identityCheckedAt).toEqual(at(1)); // 마커 유지 — 갱신은 최초 버킷과 무관
    expect((await policyRow(db)).runNowRequested).toBe(true);
  });

  it("예산 ≥ 1이면 warning 키 자체가 없다 — policyVerifyLimit에 현재 예산이 실린다", async () => {
    const db = await createTestDb();
    await updatePolicy(db, { verifyLimitPerRun: 5 });
    const a = await seedAuthor(db);
    const r = await requestProfileRefresh(db, a.id);
    expect(r).toEqual({ ok: true, policyVerifyLimit: 5 });
    expect("warning" in r).toBe(false);
  });

  it("두 번 눌러도 멱등 — requested_at은 최신 시각으로 갱신될 뿐 오류가 아니다", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    expect((await requestProfileRefresh(db, a.id)).ok).toBe(true);
    expect((await requestProfileRefresh(db, a.id)).ok).toBe(true);
    expect((await authorRow(db, a.id)).profileRefreshRequestedAt).toBeInstanceOf(Date);
  });
});

describe("cancelProfileRefresh — 페이지 상태기 requested의 '요청 취소'(스펙 §7)", () => {
  it("requested_at을 null로 내린다 · 정책(runNowRequested)은 건드리지 않는다(false는 러너 몫)", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    await requestProfileRefresh(db, a.id);
    const r = await cancelProfileRefresh(db, a.id);
    expect(r).toEqual({ ok: true });
    expect((await authorRow(db, a.id)).profileRefreshRequestedAt).toBeNull();
    expect((await policyRow(db)).runNowRequested).toBe(true); // 웹은 false로 못 내린다
  });

  it("uuid 아님 400 · 없는 저자 404", async () => {
    const db = await createTestDb();
    expect((await cancelProfileRefresh(db, "x")).ok).toBe(false);
    const r = await cancelProfileRefresh(db, NIL);
    expect(r).toEqual({ ok: false, status: 404, error: "해당 저자가 없습니다" });
  });
});
```

- [ ] **Step 3: refresh — 빨강 확인**

`npx vitest run tests/api/author-refresh.test.ts` → 기대: 모듈 없음(`Failed to resolve import "@/app/api/authors/[id]/refresh/logic"`)으로 전 케이스 실패.

- [ ] **Step 4: refresh — logic 구현**

`src/app/api/authors/[id]/refresh/logic.ts` 신설:

```ts
/**
 * POST /api/authors/[id]/refresh 본체(저자 스펙 §7 — F-2 플래그 관례): 버튼은 **플래그 + runNowRequested**
 * 다. 웹은 claude -p·S2·HTTP 실측을 하지 않는다(§7 — claudeP 동기·note-run 동시 실행 가드·s2Gate
 * 싱글턴) — 실제 갱신은 다음 러너 틱의 저자 검증기 refresh 버킷(select 버킷 1)이 한다.
 *
 * 검증 순서: uuid(400) → 존재(404) → identity_checked_at NOT NULL(409 "최초 검증 대기" — refresh 가드
 * UPDATE 술어가 `identity_checked_at IS NOT NULL`이라 세워 봐야 러너가 못 집는다). 트랜잭션:
 * profile_refresh_requested_at = now · verify_attempts = 0(3회 실패 뒤 버튼이 리셋 — §4.7) ·
 * updatePolicy({ runNowRequested: true })(정책 API "true로만" 규칙 그대로 — O 소유 표 명시 예외).
 */
import { eq } from "drizzle-orm";
import { authors } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_NOT_FOUND } from "@/classify/entity-kind-tables";
import { updatePolicy } from "@/notes/policy-store";
import { isUuid, loadAuthorIdentity, runNowResponse, type RunNowResponse } from "../author-identity";

export type RefreshResult =
  | RunNowResponse
  | { ok: false; status: 400 | 404 | 409; error: string };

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
  // 플래그와 runNow가 한 트랜잭션: 플래그만 남으면 다음 정규 창까지 기다리고, runNow만 남으면 러너가
  // 깨어나도 대상 0건 게이트에 걸린다(§7 러너 문단) — 둘 다 "죽어 보이는 버튼"이다.
  const policy = await db.transaction(async (tx) => {
    await tx
      .update(authors)
      .set({ profileRefreshRequestedAt: new Date(), verifyAttempts: 0 })
      .where(eq(authors.id, authorId));
    return updatePolicy(tx, { runNowRequested: true });
  });
  return runNowResponse(policy);
}

export type CancelRefreshResult = { ok: true } | { ok: false; status: 400 | 404; error: string };

/**
 * 페이지 상태기 requested 단계의 "요청 취소"(§7) — 플래그만 내린다. runNowRequested는 **건드리지
 * 않는다**(웹은 false를 못 세운다 — 정책 API 규칙; 러너가 깨어나 대상 0건이면 그냥 끝난다).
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

`src/app/api/authors/[id]/refresh/route.ts` 신설:

```ts
/**
 * POST /api/authors/[id]/refresh — 저자 프로필 갱신 요청(저자 스펙 §7). entity-sections route와 같은 얇기:
 * 검증·트랜잭션은 ./logic.ts.
 *
 * POST   → 갱신 요청(플래그 + runNowRequested) → { ok, policyVerifyLimit, warning? }
 * DELETE → 요청 취소(플래그 null — 페이지 상태기 requested의 "요청 취소") → { ok }
 * (코디네이터 결정: 취소는 같은 경로의 DELETE — T7 author-client.ts cancelAuthorRefresh가 이 형태를 부른다.)
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { cancelProfileRefresh, requestProfileRefresh } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const result = await requestProfileRefresh(db, id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const result = await cancelProfileRefresh(db, id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}
```

- [ ] **Step 5: refresh — 초록 + 커밋**

`npx vitest run tests/api/author-refresh.test.ts` → 기대 `Tests  8 passed`. `npx tsc --noEmit` → 0.

```
git add src/app/api/authors/[id]/author-identity.ts src/app/api/authors/[id]/refresh/logic.ts src/app/api/authors/[id]/refresh/route.ts tests/api/author-refresh.test.ts
git commit -m "feat: T6 — /api/authors/[id]/refresh(플래그+runNowRequested·409 최초 검증 대기·예산 0 warning·요청 취소) + 저자 API 공용 재료"
```

- [ ] **Step 6: identity(setS2) — 실패 테스트 선작성**

`tests/api/author-identity.test.ts` 신설:

```ts
/**
 * POST /api/authors/[id]/identity { action: 'setS2', s2AuthorId } — 수동 S2 id 지정(저자 스펙 §5.3).
 * 사전 확인 (i) deps.s2AuthorExists(스텁 — 실 네트워크 금지) · (ii) 다른 행의 s2_author_id·s2_id_aliases
 * 미점유. 통과 시 s2 id 교체·옛 id를 s2_id_aliases에 승계(§8.3 재수확 생존)·identity_verdict confirmed·
 * C 컬럼(지표 4·s2 층·스냅샷 2)은 null로만·원장 correct 행(actor user) — 한 트랜잭션.
 */
import { describe, it, expect, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, authorIdentityRevisions } from "@/db/schema";
import { setAuthorS2Id } from "@/app/api/authors/[id]/identity/logic";

const NIL = "00000000-0000-0000-0000-000000000000";
const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);
const exists = (ok: boolean) => ({ s2AuthorExists: vi.fn(async () => ok) });

/** 남의 지표·스냅샷이 실린 저자 — 교정이 이 값들을 null로 만드는지 보는 시드. */
async function seedAuthor(db: TestDb, opts: { checked?: boolean; s2?: string | null; aliasIds?: string[] } = {}) {
  const [a] = await db.insert(authors).values({
    name: "Naman Goyal", slug: "naman-goyal",
    s2AuthorId: opts.s2 === undefined ? "39589154" : opts.s2,
    s2IdAliases: opts.aliasIds ?? [],
    hIndex: 2, paperCount: 10, citationCount: 40, authorFetchedAt: at(1),
    s2Affiliations: ["Somewhere"], s2Homepage: "https://x.example",
    profileSnapshot: { fetchedAt: at(1).toISOString(), hIndex: 2, paperCount: 10, citationCount: 40, truncated: false, topCited: [], recent: [] },
    profileSnapshotAtRefresh: null,
    identityCheckedAt: opts.checked === false ? null : at(2),
    identityVerdict: opts.checked === false ? null : "ambiguous",
    verifyAttempts: 3,
  }).returning();
  return a;
}

async function authorRow(db: TestDb, id: string) {
  const [row] = await db.select().from(authors).where(eq(authors.id, id));
  return row;
}

async function ledger(db: TestDb, authorId: string) {
  return db.select().from(authorIdentityRevisions).where(eq(authorIdentityRevisions.authorId, authorId));
}

describe("setAuthorS2Id — 형식·존재 검증", () => {
  it("authorId uuid 아님 400 · s2AuthorId 숫자 문자열 아님 400 — S2 호출 전에 끊는다", async () => {
    const db = await createTestDb();
    const deps = exists(true);
    expect((await setAuthorS2Id(db, "x", "123", deps)).ok).toBe(false);
    const r = await setAuthorS2Id(db, NIL, "abc", deps);
    expect(r).toEqual({ ok: false, status: 400, error: "s2AuthorId는 숫자 문자열이어야 합니다" });
    expect((await setAuthorS2Id(db, NIL, 123, deps)).ok).toBe(false);
    expect(deps.s2AuthorExists).not.toHaveBeenCalled();
  });

  it("없는 저자 404", async () => {
    const db = await createTestDb();
    const r = await setAuthorS2Id(db, NIL, "123", exists(true));
    expect(r).toEqual({ ok: false, status: 404, error: "해당 저자가 없습니다" });
  });

  it("현재 id와 같으면 400 — 원장에 무의미한 correct 행을 남기지 않는다", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    const r = await setAuthorS2Id(db, a.id, "39589154", exists(true));
    expect(r).toEqual({ ok: false, status: 400, error: "이미 같은 S2 id입니다" });
    expect(await ledger(db, a.id)).toHaveLength(0);
  });
});

describe("setAuthorS2Id — 사전 확인 (i)(ii)", () => {
  it("(i) S2에 없는 id → 400 · 아무것도 쓰지 않는다", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    const deps = exists(false);
    const r = await setAuthorS2Id(db, a.id, "999", deps);
    expect(r).toEqual({ ok: false, status: 400, error: "S2에 없는 저자 id입니다: 999" });
    expect(deps.s2AuthorExists).toHaveBeenCalledWith("999");
    const row = await authorRow(db, a.id);
    expect(row.s2AuthorId).toBe("39589154");
    expect(row.hIndex).toBe(2); // C 컬럼도 무사
    expect(await ledger(db, a.id)).toHaveLength(0);
  });

  it("(ii) 다른 행의 s2_author_id가 점유 → 409(행 병합 상황 — 이 사이클 밖 §5.2)", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    await db.insert(authors).values({ name: "Other", slug: "other", s2AuthorId: "777" });
    const r = await setAuthorS2Id(db, a.id, "777", exists(true));
    expect(r.ok).toBe(false);
    expect((r as { ok: false; status: number }).status).toBe(409);
    expect((await authorRow(db, a.id)).s2AuthorId).toBe("39589154");
    expect(await ledger(db, a.id)).toHaveLength(0);
  });

  it("(ii) 다른 행의 s2_id_aliases가 점유 → 409(옛 id도 점유다 — 재수확 생존 조회가 alias를 보므로)", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    await db.insert(authors).values({ name: "Other", slug: "other", s2AuthorId: "1", s2IdAliases: ["777"] });
    const r = await setAuthorS2Id(db, a.id, "777", exists(true));
    expect((r as { ok: false; status: number }).status).toBe(409);
  });
});

describe("setAuthorS2Id — 정상 경로(한 트랜잭션)", () => {
  it("id 교체·옛 id 승계·verdict confirmed·attempts 0·C 컬럼 null·원장 correct(actor user) before/after", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    const r = await setAuthorS2Id(db, a.id, "777", exists(true));
    expect(r.ok).toBe(true);
    const ok = r as { ok: true; s2AuthorId: string; revisionId: string };
    expect(ok.s2AuthorId).toBe("777");

    const row = await authorRow(db, a.id);
    expect(row.s2AuthorId).toBe("777");
    expect(row.s2IdAliases).toEqual(["39589154"]); // §8.3 — 주간 재수확이 옛 id로 와도 같은 행
    expect(row.identityVerdict).toBe("confirmed");
    expect(row.identityCheckedAt).toEqual(at(2)); // 이미 선 마커는 유지
    expect(row.verifyAttempts).toBe(0);
    // C 컬럼은 null로만(남의 수치·논문 목록을 남기지 않는다 — 다음 주간 수확이 author_fetched_at IS NULL로 채운다)
    expect(row.hIndex).toBeNull();
    expect(row.paperCount).toBeNull();
    expect(row.citationCount).toBeNull();
    expect(row.authorFetchedAt).toBeNull();
    expect(row.s2Affiliations).toEqual([]);
    expect(row.s2Homepage).toBeNull();
    expect(row.profileSnapshot).toBeNull();
    expect(row.profileSnapshotAtRefresh).toBeNull();

    const rows = await ledger(db, a.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(ok.revisionId);
    expect(rows[0]).toMatchObject({
      action: "correct", verdict: "confirmed", actor: "user", revertedById: null,
      before: { s2AuthorId: "39589154", s2IdAliases: [], name: "Naman Goyal", aliases: [], currentAffiliation: null, links: null },
      after: { s2AuthorId: "777", s2IdAliases: ["39589154"], name: "Naman Goyal", aliases: [], currentAffiliation: null, links: null },
    });
    expect(rows[0].evidence).toEqual({ candidate: "777", source: "user" });
  });

  it("최초 검증 전(identity_checked_at null)에 사람이 정하면 마커를 세운다 — 러너 initial이 사람 판정을 덮지 못하고 갱신 버튼이 열린다", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, { checked: false });
    await setAuthorS2Id(db, a.id, "777", exists(true));
    const row = await authorRow(db, a.id);
    expect(row.identityCheckedAt).toBeInstanceOf(Date);
    expect(row.identityVerdict).toBe("confirmed");
  });

  it("후보가 자기 s2_id_aliases에 있으면(되돌리기 뒤 재지정) alias에서 빠진다 — 현 id는 alias가 아니다(대칭)", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, { s2: "1", aliasIds: ["777", "5"] });
    await setAuthorS2Id(db, a.id, "777", exists(true));
    const row = await authorRow(db, a.id);
    expect(row.s2AuthorId).toBe("777");
    expect(row.s2IdAliases).toEqual(["5", "1"]);
  });

  it("s2_author_id가 null이던 행(S2 미매칭 잔존)도 지정할 수 있다 — 승계할 옛 id가 없으니 aliases는 그대로", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, { s2: null });
    const r = await setAuthorS2Id(db, a.id, "777", exists(true));
    expect(r.ok).toBe(true);
    const row = await authorRow(db, a.id);
    expect(row.s2AuthorId).toBe("777");
    expect(row.s2IdAliases).toEqual([]);
  });
});
```

- [ ] **Step 7: identity — 빨강 확인**

`npx vitest run tests/api/author-identity.test.ts` → 기대: 모듈 없음으로 전 케이스 실패.

- [ ] **Step 8: identity — logic·route 구현**

`src/app/api/authors/[id]/identity/logic.ts` 신설:

```ts
/**
 * POST /api/authors/[id]/identity { action: 'setS2', s2AuthorId } 본체(저자 스펙 §5.3) — 사람이 S2 정체성을
 * 직접 정한다(ambiguous 판정·오해소 의심의 수동 탈출구 — §5.2 "수동 S2 id 지정 API로 감당").
 *
 * 러너 mismatch 경로(src/verify/author/apply.ts — T5)와 같은 사전 확인 (i)(ii)를 적용한다. (iii) 겹침
 * 조건은 사람 판정이라 면제. 통과 시:
 *   s2_author_id ← 후보 · 옛 id → s2_id_aliases 승계(§8.3 — harvestPaper의 resolveAuthor가 옛 id로 와도
 *   같은 행) · identity_verdict 'confirmed' · verify_attempts 0 · **C 컬럼은 null로만**(지표 4·
 *   s2_affiliations []·s2_homepage·스냅샷 2 — 남의 수치·논문 목록을 남기지 않는다, §10 소유권 표) ·
 *   원장 correct 행(actor user, before/after 튜플 전량).
 * identity_checked_at은 **없으면 세운다**(있으면 유지): 사람이 먼저 정했으면 러너 initial 회차(identity
 * 판정 포함)가 뒤에 와서 덮으면 안 되고(apply initial 가드 `identity_checked_at IS NULL`이 0행), 갱신
 * 버튼(refresh 409 술어)이 열려야 한다(§5.3 "버튼 갱신이 열린다"). 첫 프로필은 재수확 뒤 버튼으로.
 *
 * (i)는 S2 호출이라 **트랜잭션 앞**(benchmark/apply.ts "HTTP 실측은 트랜잭션 밖" 관례). 웹 프로세스의
 * S2 1회 호출은 s2Gate 싱글턴(§7 (iii))의 의식적 예외 — 사람이 누른 1회이고 배치가 아니다.
 */
import { eq } from "drizzle-orm";
import { authorIdentityRevisions, authors, type IdentitySnapshot } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_NOT_FOUND } from "@/classify/entity-kind-tables";
import {
  identitySnapshotOf, isS2AuthorId, isUuid, loadAuthorIdentity, s2IdTakenByOther,
} from "../author-identity";

export type SetS2Deps = {
  /** 사전 확인 (i) — S2에 그 저자가 실재하는가. 러너 VerifierDeps.s2AuthorExists(T3)와 같은 시그니처. */
  s2AuthorExists: (id: string) => Promise<boolean>;
};

export type SetS2Result =
  | { ok: true; s2AuthorId: string; revisionId: string }
  | { ok: false; status: 400 | 404 | 409; error: string };

export async function setAuthorS2Id(
  db: Db, authorId: string, s2AuthorId: unknown, deps: SetS2Deps,
): Promise<SetS2Result> {
  if (!isUuid(authorId)) return { ok: false, status: 400, error: "id는 uuid 형식이어야 합니다" };
  if (!isS2AuthorId(s2AuthorId)) return { ok: false, status: 400, error: "s2AuthorId는 숫자 문자열이어야 합니다" };
  const row = await loadAuthorIdentity(db, authorId);
  if (row == null) return { ok: false, status: 404, error: ENTITY_NOT_FOUND.author };
  if (row.s2AuthorId === s2AuthorId) return { ok: false, status: 400, error: "이미 같은 S2 id입니다" };

  // (i) 실재 — 네트워크는 트랜잭션 앞.
  if (!(await deps.s2AuthorExists(s2AuthorId))) {
    return { ok: false, status: 400, error: `S2에 없는 저자 id입니다: ${s2AuthorId}` };
  }
  // (ii) 미점유 — 점유 = 행 병합 상황(§5.2 이 사이클 밖).
  if (await s2IdTakenByOther(db, s2AuthorId, authorId)) {
    return {
      ok: false, status: 409,
      error: `다른 저자 행이 S2 id ${s2AuthorId}를 점유하고 있습니다 — 행 병합은 이 사이클 밖(스펙 §5.2)`,
    };
  }

  const before = identitySnapshotOf(row);
  // 옛 id 승계 + 후보가 자기 alias였으면 제거(현 id는 alias가 아니다 — §5.3 되돌리기 대칭과 같은 불변식).
  const s2IdAliases = [
    ...row.s2IdAliases.filter((a) => a !== s2AuthorId),
    ...(row.s2AuthorId != null && row.s2AuthorId !== s2AuthorId ? [row.s2AuthorId] : []),
  ];
  const after: IdentitySnapshot = { ...before, s2AuthorId, s2IdAliases: [...new Set(s2IdAliases)] };

  const revisionId = await db.transaction(async (tx) => {
    await tx
      .update(authors)
      .set({
        s2AuthorId,
        s2IdAliases: after.s2IdAliases,
        identityVerdict: "confirmed",
        identityCheckedAt: row.identityCheckedAt ?? new Date(),
        verifyAttempts: 0,
        // C 소유 컬럼 — null로만(재수확 예약: 주간 harvestAuthorProfiles의 author_fetched_at IS NULL 술어).
        hIndex: null, paperCount: null, citationCount: null, authorFetchedAt: null,
        s2Affiliations: [], s2Homepage: null,
        profileSnapshot: null, profileSnapshotAtRefresh: null,
      })
      .where(eq(authors.id, authorId));
    const [rev] = await tx
      .insert(authorIdentityRevisions)
      .values({
        authorId, action: "correct", verdict: "confirmed", before, after,
        reason: "사용자 S2 id 지정", evidence: { candidate: s2AuthorId, source: "user" }, actor: "user",
      })
      .returning({ id: authorIdentityRevisions.id });
    return rev.id;
  });
  return { ok: true, s2AuthorId, revisionId };
}
```

`src/app/api/authors/[id]/identity/route.ts` 신설:

```ts
/**
 * POST /api/authors/[id]/identity { action: "setS2", s2AuthorId } — 수동 S2 id 지정(저자 스펙 §5.3).
 * 얇은 어댑터 — 검증·트랜잭션은 ./logic.ts. action 어휘는 지금 setS2 하나(행 병합·분할은 §5.2 이월 —
 * 어휘가 늘면 여기 분기와 logic이 같이 는다).
 *
 * deps.s2AuthorExists = 항상 true — **웹 서버는 S2를 호출하지 않는다**(스펙 §7 (iii)·§3 R-d s2Gate 프로세스
 * 싱글턴 — 코디네이터 결정: §7이 §5.3 (i)에 우선). 사전 확인은 (ii) 점유만 적용하고, 오입력 id는 다음 주간
 * 수확이 details null(404)로 드러낸다(지표 null 유지 — 페이지 "재수확 대기"). logic·테스트는 deps 주입형이라 무변.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { setAuthorS2Id } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { action?: unknown; s2AuthorId?: unknown } | null;
  if (body?.action !== "setS2") return NextResponse.json({ error: "action은 setS2만 허용됩니다" }, { status: 400 });

  const result = await setAuthorS2Id(db, id, body.s2AuthorId, {
    s2AuthorExists: async () => true, // §7 — 웹은 S2 무호출((ii)만)
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}
```

- [ ] **Step 9: identity — 초록 + 커밋**

`npx vitest run tests/api/author-identity.test.ts` → 기대 `Tests  10 passed`. `npx tsc --noEmit` → 0.

```
git add src/app/api/authors/[id]/identity/logic.ts src/app/api/authors/[id]/identity/route.ts tests/api/author-identity.test.ts
git commit -m "feat: T6 — /api/authors/[id]/identity setS2(사전 확인 (i)(ii)·옛 id 승계·C 컬럼 null·원장 correct actor user)"
```

- [ ] **Step 10: identity-revert — 실패 테스트 선작성**

`tests/api/author-identity-revert.test.ts` 신설:

```ts
/**
 * POST /api/authors/[id]/identity-revert { revisionId } — 원장 행 단위 되돌리기(저자 스펙 §5.3).
 * 대상 술어: actor='llm' ∧ action ∈ {verify, correct, profile_set} ∧ reverted_by_id IS NULL ∧ 같은 저자.
 * before 스냅샷의 6키만 authors에 복원(대칭 — 옛 id는 alias에서 빠지고 현 id는 alias에 안 들어간다).
 * correct 되돌리기는 추가로 C 컬럼 null + identity_verdict 'reverted'. 원장 revert 행(before=현재·
 * after=복원값·actor user·reason "사용자 되돌리기 #<원 id>") + 원 행 reverted_by_id. **identity_checked_at
 * 유지**(최초 버킷 재선정 = 자동 재교정 루프 차단).
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, authorIdentityRevisions, type IdentitySnapshot } from "@/db/schema";
import { revertIdentityRevision } from "@/app/api/authors/[id]/identity-revert/logic";

const NIL = "00000000-0000-0000-0000-000000000000";
const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

/** 러너가 confirmed 판정 + 표시명 정규화("I. Sutskever"→"Ilya Sutskever")까지 마친 상태의 저자. */
async function seedNormalized(db: TestDb) {
  const [a] = await db.insert(authors).values({
    name: "Ilya Sutskever", slug: "i-sutskever", aliases: ["I. Sutskever"],
    s2AuthorId: "1701686", s2IdAliases: [],
    currentAffiliation: "SSI", links: [{ kind: "homepage", url: "https://ssi.inc", reason: "홈페이지" }],
    hIndex: 74, paperCount: 100, citationCount: 500000, authorFetchedAt: at(1),
    identityVerdict: "confirmed", identityCheckedAt: at(2), verifyAttempts: 0,
  }).returning();
  return a;
}

/** 러너가 mismatch+후보로 교정한 상태의 저자(옛 id 39589154 → 새 id 777, 이후 주간 수확이 새 지표를 채움). */
async function seedCorrected(db: TestDb) {
  const [a] = await db.insert(authors).values({
    name: "Naman Goyal", slug: "naman-goyal", aliases: [],
    s2AuthorId: "777", s2IdAliases: ["39589154"],
    hIndex: 30, paperCount: 80, citationCount: 9000, authorFetchedAt: at(3),
    s2Affiliations: ["Meta"], s2Homepage: "https://ng.example",
    profileSnapshot: { fetchedAt: at(3).toISOString(), hIndex: 30, paperCount: 80, citationCount: 9000, truncated: false, topCited: [], recent: [] },
    profileSnapshotAtRefresh: null,
    identityVerdict: "corrected", identityCheckedAt: at(2), verifyAttempts: 0,
  }).returning();
  return a;
}

type Action = "verify" | "correct" | "profile_set" | "revert";
async function rev(
  db: TestDb, authorId: string,
  opts: { action: Action; actor?: "llm" | "user"; before: IdentitySnapshot | null; after?: IdentitySnapshot | null; at: Date; revertedById?: string | null },
) {
  const [r] = await db.insert(authorIdentityRevisions).values({
    authorId, action: opts.action, actor: opts.actor ?? "llm",
    verdict: opts.action === "correct" ? "corrected" : opts.action === "verify" ? "confirmed" : null,
    before: opts.before, after: opts.after ?? null, reason: "llm 사유", evidence: null,
    createdAt: opts.at, revertedById: opts.revertedById ?? null,
  }).returning();
  return r;
}

const snap = (p: Partial<IdentitySnapshot>): IdentitySnapshot => ({
  s2AuthorId: null, s2IdAliases: [], name: "", aliases: [], currentAffiliation: null, links: null, ...p,
});

async function authorRow(db: TestDb, id: string) {
  const [row] = await db.select().from(authors).where(eq(authors.id, id));
  return row;
}
async function revRow(db: TestDb, id: string) {
  const [row] = await db.select().from(authorIdentityRevisions).where(eq(authorIdentityRevisions.id, id));
  return row;
}

describe("revertIdentityRevision — 검증", () => {
  it("authorId·revisionId uuid 아님 400 · 없는 저자 404", async () => {
    const db = await createTestDb();
    expect((await revertIdentityRevision(db, "x", NIL)).ok).toBe(false);
    expect((await revertIdentityRevision(db, NIL, "x")).ok).toBe(false);
    const r = await revertIdentityRevision(db, NIL, NIL);
    expect(r).toEqual({ ok: false, status: 404, error: "해당 저자가 없습니다" });
  });

  it("대상 술어 밖은 404 — user 행 · 다른 저자의 행 · 이미 되돌린 행(reverted_by_id ≠ null)", async () => {
    const db = await createTestDb();
    const a = await seedNormalized(db);
    const [other] = await db.insert(authors).values({ name: "O", slug: "o" }).returning();
    const userRow = await rev(db, a.id, { action: "correct", actor: "user", before: snap({ name: "x" }), at: at(3) });
    const otherRow = await rev(db, other.id, { action: "verify", before: snap({ name: "O" }), at: at(3) });
    const revertRow = await rev(db, a.id, { action: "revert", actor: "user", before: null, at: at(4) }); // 자기참조 FK — 실재 행이어야 한다
    const done = await rev(db, a.id, { action: "verify", before: snap({ name: "I. Sutskever" }), at: at(3), revertedById: revertRow.id });
    for (const id of [userRow.id, otherRow.id, done.id]) {
      const r = await revertIdentityRevision(db, a.id, id);
      expect(r.ok).toBe(false);
      expect((r as { ok: false; status: number }).status).toBe(404);
    }
    expect((await authorRow(db, a.id)).name).toBe("Ilya Sutskever"); // 무쓰기
  });

  it("before 스냅샷이 없는 행은 400 — 복원할 것이 없다", async () => {
    const db = await createTestDb();
    const a = await seedNormalized(db);
    const r0 = await rev(db, a.id, { action: "verify", before: null, at: at(3) });
    const r = await revertIdentityRevision(db, a.id, r0.id);
    expect(r).toEqual({ ok: false, status: 400, error: "복원할 before 스냅샷이 없는 행입니다" });
  });
});

describe("revertIdentityRevision — verify 행(표시명 정규화 되돌리기)", () => {
  it("before 6키만 복원 · verdict·지표·마커 불변 · revert 행 + 원 행 reverted_by_id", async () => {
    const db = await createTestDb();
    const a = await seedNormalized(db);
    const before = snap({ s2AuthorId: "1701686", name: "I. Sutskever", aliases: [], currentAffiliation: null, links: null });
    const after = snap({ s2AuthorId: "1701686", name: "Ilya Sutskever", aliases: ["I. Sutskever"], currentAffiliation: "SSI", links: [{ kind: "homepage", url: "https://ssi.inc", reason: "홈페이지" }] });
    const target = await rev(db, a.id, { action: "verify", before, after, at: at(3) });

    const r = await revertIdentityRevision(db, a.id, target.id);
    expect(r.ok).toBe(true);
    const ok = r as { ok: true; revisionId: string; restored: IdentitySnapshot };
    expect(ok.restored).toEqual(before);

    const row = await authorRow(db, a.id);
    expect(row.name).toBe("I. Sutskever");
    expect(row.aliases).toEqual([]);
    expect(row.currentAffiliation).toBeNull();
    expect(row.links).toBeNull();
    expect(row.s2AuthorId).toBe("1701686");
    expect(row.identityVerdict).toBe("confirmed"); // verify 되돌리기는 verdict를 안 건드린다
    expect(row.identityCheckedAt).toEqual(at(2)); // 마커 유지 — 자동 재교정 루프 차단
    expect(row.hIndex).toBe(74); // 지표는 되돌리기 대상이 아니다(§5.4 ③) — correct만 null

    const revertRow = await revRow(db, ok.revisionId);
    expect(revertRow).toMatchObject({
      authorId: a.id, action: "revert", verdict: null, actor: "user", revertedById: null,
      reason: `사용자 되돌리기 #${target.id}`, before: after, after: before, evidence: null,
    });
    expect((await revRow(db, target.id)).revertedById).toBe(ok.revisionId);
  });

  it("같은 행을 두 번 되돌리면 두 번째는 404(reverted_by_id 술어) — 더블클릭이 원장을 두 번 쓰지 않는다", async () => {
    const db = await createTestDb();
    const a = await seedNormalized(db);
    const target = await rev(db, a.id, { action: "verify", before: snap({ s2AuthorId: "1701686", name: "I. Sutskever" }), at: at(3) });
    expect((await revertIdentityRevision(db, a.id, target.id)).ok).toBe(true);
    const r = await revertIdentityRevision(db, a.id, target.id);
    expect((r as { ok: false; status: number }).status).toBe(404);
    const all = await db.select().from(authorIdentityRevisions).where(eq(authorIdentityRevisions.authorId, a.id));
    expect(all).toHaveLength(2); // 원 행 + revert 1행
  });
});

describe("revertIdentityRevision — correct 행(교정 되돌리기)", () => {
  it("옛 id 복원·alias 대칭·verdict reverted·C 컬럼 null(재수확 예약)·마커 유지", async () => {
    const db = await createTestDb();
    const a = await seedCorrected(db);
    const before = snap({ s2AuthorId: "39589154", s2IdAliases: [], name: "Naman Goyal" });
    const after = snap({ s2AuthorId: "777", s2IdAliases: ["39589154"], name: "Naman Goyal" });
    const target = await rev(db, a.id, { action: "correct", before, after, at: at(3) });

    const r = await revertIdentityRevision(db, a.id, target.id);
    expect(r.ok).toBe(true);
    const row = await authorRow(db, a.id);
    expect(row.s2AuthorId).toBe("39589154");
    expect(row.s2IdAliases).toEqual([]); // 대칭: 현 id(777)는 alias에 들어가지 않는다
    expect(row.identityVerdict).toBe("reverted");
    expect(row.identityCheckedAt).toEqual(at(2));
    expect(row.hIndex).toBeNull();
    expect(row.paperCount).toBeNull();
    expect(row.citationCount).toBeNull();
    expect(row.authorFetchedAt).toBeNull();
    expect(row.s2Affiliations).toEqual([]);
    expect(row.s2Homepage).toBeNull();
    expect(row.profileSnapshot).toBeNull();
    expect(row.profileSnapshotAtRefresh).toBeNull();
  });

  it("옛 id를 다른 행이 점유했으면 409 — 무쓰기(행 병합 상황 §5.2)", async () => {
    const db = await createTestDb();
    const a = await seedCorrected(db);
    await db.insert(authors).values({ name: "Taken", slug: "taken", s2AuthorId: "39589154" });
    // (a의 s2IdAliases에 39589154가 있어도 unique는 s2_author_id 컬럼만 본다 — 시드 가능)
    const target = await rev(db, a.id, { action: "correct", before: snap({ s2AuthorId: "39589154", name: "Naman Goyal" }), at: at(3) });
    const r = await revertIdentityRevision(db, a.id, target.id);
    expect((r as { ok: false; status: number }).status).toBe(409);
    const row = await authorRow(db, a.id);
    expect(row.s2AuthorId).toBe("777");
    expect(row.hIndex).toBe(30);
    expect((await revRow(db, target.id)).revertedById).toBeNull();
  });
});

describe("revertIdentityRevision — profile_set 행(links 되돌리기)", () => {
  it("links before(null)로 복원 · 다른 키는 before 값 · verdict·지표 불변", async () => {
    const db = await createTestDb();
    const a = await seedNormalized(db);
    const before = snap({ s2AuthorId: "1701686", name: "Ilya Sutskever", aliases: ["I. Sutskever"], currentAffiliation: "SSI", links: null });
    const target = await rev(db, a.id, { action: "profile_set", before, at: at(3) });
    expect((await revertIdentityRevision(db, a.id, target.id)).ok).toBe(true);
    const row = await authorRow(db, a.id);
    expect(row.links).toBeNull();
    expect(row.currentAffiliation).toBe("SSI");
    expect(row.identityVerdict).toBe("confirmed");
    expect(row.hIndex).toBe(74);
  });
});
```

- [ ] **Step 11: identity-revert — 빨강 확인**

`npx vitest run tests/api/author-identity-revert.test.ts` → 기대: 모듈 없음으로 전 케이스 실패.

- [ ] **Step 12: identity-revert — logic·route 구현**

`src/app/api/authors/[id]/identity-revert/logic.ts` 신설:

```ts
/**
 * POST /api/authors/[id]/identity-revert { revisionId } 본체(저자 스펙 §5.3 — 결정 3 "자동 교정하되 사용자가
 * 되돌릴 수 있게"). 되돌리기의 단위는 **원장 행**이다(authors 컬럼 이전값 하나는 2회 이상 교정의 이력을
 * 잃는다 — §3.2 근거).
 *
 * 대상 술어(전부 WHERE에 — 더블클릭·경쟁 창에서 같은 행을 두 번 되돌리는 것은 reverted_by_id IS NULL이
 * 0행으로 끝낸다): actor='llm' ∧ action ∈ {verify, correct, profile_set} ∧ reverted_by_id IS NULL ∧ 같은
 * 저자. user 행(setS2·revert)은 되돌리기 대상이 아니다 — 사람은 다시 지정하면 된다.
 *
 * 복원 = before 스냅샷의 **6키만**(s2AuthorId·s2IdAliases·name·aliases·currentAffiliation·links). 대칭이라
 * 옛 id는 alias에서 빠지고 현 id는 alias에 들어가지 않는다. correct 되돌리기는 추가로 C 컬럼을 null
 * (지표 4·s2 층·스냅샷 2 — 교정과 같은 집합: 그 사이 주간 수확이 채운 "새 인물"의 수치를 남기지 않는다)
 * + identity_verdict 'reverted'. verify·profile_set 되돌리기는 verdict·지표를 안 건드린다(§5.4 ③).
 *
 * **identity_checked_at 유지** — 내리면 최초 버킷에 재선정되어 같은 교정을 다시 한다(자동 재교정 루프).
 * 재검증은 사용자 명시 행위(reverify API)로만.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { authorIdentityRevisions, authors, type IdentitySnapshot } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_NOT_FOUND } from "@/classify/entity-kind-tables";
import { identitySnapshotOf, isUuid, loadAuthorIdentity, s2IdTakenByOther } from "../author-identity";

export type RevertResult =
  | { ok: true; revisionId: string; restored: IdentitySnapshot }
  | { ok: false; status: 400 | 404 | 409; error: string };

/** 되돌릴 수 있는 llm action — 'revert' 자체는 대상이 아니다(되돌리기의 되돌리기는 원 행을 다시 세우는 게 아니라 새 지정이다). */
const REVERTIBLE_ACTIONS = ["verify", "correct", "profile_set"] as const;

export async function revertIdentityRevision(db: Db, authorId: string, revisionId: unknown): Promise<RevertResult> {
  if (!isUuid(authorId)) return { ok: false, status: 400, error: "id는 uuid 형식이어야 합니다" };
  if (!isUuid(revisionId)) return { ok: false, status: 400, error: "revisionId는 uuid 형식이어야 합니다" };

  return db.transaction(async (tx): Promise<RevertResult> => {
    const row = await loadAuthorIdentity(tx, authorId);
    if (row == null) return { ok: false, status: 404, error: ENTITY_NOT_FOUND.author };

    const [target] = await tx
      .select()
      .from(authorIdentityRevisions)
      .where(and(
        eq(authorIdentityRevisions.id, revisionId),
        eq(authorIdentityRevisions.authorId, authorId),
        eq(authorIdentityRevisions.actor, "llm"),
        inArray(authorIdentityRevisions.action, [...REVERTIBLE_ACTIONS]),
        isNull(authorIdentityRevisions.revertedById),
      ))
      .limit(1);
    if (!target) {
      return {
        ok: false, status: 404,
        error: "되돌릴 수 있는 원장 행이 없습니다(llm 행 · verify/correct/profile_set · 아직 되돌리지 않은 행만)",
      };
    }
    const restored = target.before;
    if (restored == null) return { ok: false, status: 400, error: "복원할 before 스냅샷이 없는 행입니다" };

    // 옛 id 복원의 unique 사전 확인 — 점유면 409(행 병합 상황 §5.2). 위반을 DB에 맡기면 전체 롤백 +
    // 500이라 사용자에게 이유가 안 보인다.
    if (restored.s2AuthorId != null && (await s2IdTakenByOther(tx, restored.s2AuthorId, authorId))) {
      return {
        ok: false, status: 409,
        error: `옛 S2 id ${restored.s2AuthorId}를 다른 저자 행이 점유하고 있습니다 — 행 병합은 이 사이클 밖(스펙 §5.2)`,
      };
    }

    const current = identitySnapshotOf(row);
    const isCorrect = target.action === "correct";
    await tx
      .update(authors)
      .set({
        s2AuthorId: restored.s2AuthorId,
        s2IdAliases: restored.s2IdAliases,
        name: restored.name,
        aliases: restored.aliases,
        currentAffiliation: restored.currentAffiliation,
        links: restored.links,
        ...(isCorrect
          ? {
              identityVerdict: "reverted" as const,
              hIndex: null, paperCount: null, citationCount: null, authorFetchedAt: null,
              s2Affiliations: [], s2Homepage: null,
              profileSnapshot: null, profileSnapshotAtRefresh: null,
            }
          : {}),
        // identity_checked_at: 의도적으로 없음(유지 — 머리주석).
      })
      .where(eq(authors.id, authorId));

    const [revertRow] = await tx
      .insert(authorIdentityRevisions)
      .values({
        authorId, action: "revert", verdict: null,
        before: current, after: restored,
        reason: `사용자 되돌리기 #${target.id}`, evidence: null, actor: "user",
      })
      .returning({ id: authorIdentityRevisions.id });
    await tx
      .update(authorIdentityRevisions)
      .set({ revertedById: revertRow.id })
      .where(eq(authorIdentityRevisions.id, target.id));

    return { ok: true, revisionId: revertRow.id, restored };
  });
}
```

`src/app/api/authors/[id]/identity-revert/route.ts` 신설:

```ts
/**
 * POST /api/authors/[id]/identity-revert { revisionId } — 원장 행 단위 되돌리기(저자 스펙 §5.3).
 * 얇은 어댑터 — 술어·복원·트랜잭션은 ./logic.ts.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { revertIdentityRevision } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { revisionId?: unknown } | null;
  const result = await revertIdentityRevision(db, id, body?.revisionId);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}
```

- [ ] **Step 13: identity-revert — 초록 + 커밋**

`npx vitest run tests/api/author-identity-revert.test.ts` → 기대 `Tests  8 passed`. `npx tsc --noEmit` → 0.

```
git add src/app/api/authors/[id]/identity-revert/logic.ts src/app/api/authors/[id]/identity-revert/route.ts tests/api/author-identity-revert.test.ts
git commit -m "feat: T6 — /api/authors/[id]/identity-revert(원장 행 단위 되돌리기·before 6키 복원·correct면 C 컬럼 null+reverted·checked_at 유지)"
```

- [ ] **Step 14: reverify — 실패 테스트 선작성**

`tests/api/author-reverify.test.ts` 신설:

```ts
/**
 * POST /api/authors/[id]/reverify — 정체성 재검증 요청(저자 스펙 §5.3). identity_checked_at null ·
 * verify_attempts 0 + runNowRequested true. 최초 버킷(§4.2 ③)은 profile_snapshot을 요구하므로 스냅샷이
 * null이면 다음 재수확 뒤 선정된다 — API는 그 조건을 검사하지 않는다(페이지 문구 "재수확 대기"의 몫).
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, noteRunPolicy } from "@/db/schema";
import { updatePolicy } from "@/notes/policy-store";
import { requestReverify } from "@/app/api/authors/[id]/reverify/logic";
import { VERIFY_BUDGET_ZERO_WARNING } from "@/app/api/authors/[id]/author-identity";

const NIL = "00000000-0000-0000-0000-000000000000";
const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

async function seedAuthor(db: TestDb) {
  const [a] = await db.insert(authors).values({
    name: "Naman Goyal", slug: "naman-goyal", s2AuthorId: "39589154",
    identityVerdict: "reverted", identityCheckedAt: at(2), verifyAttempts: 3,
    profileRefreshRequestedAt: at(3),
  }).returning();
  return a;
}

describe("requestReverify — 마커 내리기 + runNowRequested", () => {
  it("uuid 아님 400 · 없는 저자 404", async () => {
    const db = await createTestDb();
    expect((await requestReverify(db, "x")).ok).toBe(false);
    expect(await requestReverify(db, NIL)).toEqual({ ok: false, status: 404, error: "해당 저자가 없습니다" });
  });

  it("identity_checked_at null · verify_attempts 0 · runNowRequested true · 예산 0 warning — verdict·플래그는 불변", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    const r = await requestReverify(db, a.id);
    expect(r).toEqual({ ok: true, policyVerifyLimit: 0, warning: VERIFY_BUDGET_ZERO_WARNING });
    const [row] = await db.select().from(authors).where(eq(authors.id, a.id));
    expect(row.identityCheckedAt).toBeNull();
    expect(row.verifyAttempts).toBe(0);
    expect(row.identityVerdict).toBe("reverted"); // 판정은 러너 initial 회차가 다시 쓴다
    expect(row.profileRefreshRequestedAt).toEqual(at(3)); // 갱신 플래그는 별개(최초 뒤 갱신 버킷이 집는다)
    const [policy] = await db.select().from(noteRunPolicy).where(eq(noteRunPolicy.id, "default"));
    expect(policy.runNowRequested).toBe(true);
  });

  it("예산 ≥ 1이면 warning 없음", async () => {
    const db = await createTestDb();
    await updatePolicy(db, { verifyLimitPerRun: 5 });
    const a = await seedAuthor(db);
    expect(await requestReverify(db, a.id)).toEqual({ ok: true, policyVerifyLimit: 5 });
  });
});
```

- [ ] **Step 15: reverify — 빨강 확인**

`npx vitest run tests/api/author-reverify.test.ts` → 기대: 모듈 없음으로 전 케이스 실패.

- [ ] **Step 16: reverify — logic·route 구현**

`src/app/api/authors/[id]/reverify/logic.ts` 신설:

```ts
/**
 * POST /api/authors/[id]/reverify 본체(저자 스펙 §5.3) — 정체성 재검증은 **사용자 명시 행위**다(되돌리기가
 * identity_checked_at을 유지하는 이유의 반대편: 여기서만 마커를 내린다). 페이지는 ambiguous·reverted·
 * attempts ≥ 3에서만 버튼을 노출하지만 API는 상태를 안 가른다(사람이 눌렀으면 그 판단을 따른다 —
 * 멱등: 이미 내려간 마커를 다시 내려도 오류가 아니다).
 *
 * 트랜잭션: identity_checked_at = null(최초 버킷 §4.2 ③ 재진입) · verify_attempts = 0(기아 해제) +
 * updatePolicy({ runNowRequested: true })(refresh와 같은 예외 — true로만). profile_snapshot이 null이면
 * (correct 되돌리기 직후) 최초 버킷 술어가 스냅샷을 요구하므로 다음 주간 수확 뒤 선정된다 — 여기서
 * 검사하지 않는다(페이지 문구 "재수확 대기").
 */
import { eq } from "drizzle-orm";
import { authors } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_NOT_FOUND } from "@/classify/entity-kind-tables";
import { updatePolicy } from "@/notes/policy-store";
import { isUuid, runNowResponse, type RunNowResponse } from "../author-identity";

export type ReverifyResult = RunNowResponse | { ok: false; status: 400 | 404; error: string };

export async function requestReverify(db: Db, authorId: string): Promise<ReverifyResult> {
  if (!isUuid(authorId)) return { ok: false, status: 400, error: "id는 uuid 형식이어야 합니다" };
  const policy = await db.transaction(async (tx) => {
    const updated = await tx
      .update(authors)
      .set({ identityCheckedAt: null, verifyAttempts: 0 })
      .where(eq(authors.id, authorId))
      .returning({ id: authors.id });
    if (updated.length === 0) return null;
    return updatePolicy(tx, { runNowRequested: true });
  });
  if (policy == null) return { ok: false, status: 404, error: ENTITY_NOT_FOUND.author };
  return runNowResponse(policy);
}
```

`src/app/api/authors/[id]/reverify/route.ts` 신설:

```ts
/**
 * POST /api/authors/[id]/reverify — 정체성 재검증 요청(저자 스펙 §5.3). 얇은 어댑터 — ./logic.ts.
 * 본문 없음(멱등 — 두 번 눌러도 마커는 null·runNow는 true).
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { requestReverify } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const result = await requestReverify(db, id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}
```

- [ ] **Step 17: reverify — 초록 + 커밋**

`npx vitest run tests/api/author-reverify.test.ts` → 기대 `Tests  3 passed`. `npx tsc --noEmit` → 0.

```
git add src/app/api/authors/[id]/reverify/logic.ts src/app/api/authors/[id]/reverify/route.ts tests/api/author-reverify.test.ts
git commit -m "feat: T6 — /api/authors/[id]/reverify(identity_checked_at null·attempts 0·runNowRequested true)"
```

- [ ] **Step 18: latestLlmReview — 실패 테스트 선작성**

`tests/classify/entity-history.test.ts` **말미**에 describe 추가(기존 헬퍼 `rev`·`at`·`seedMethod` 재사용 — 파일 상단 import 무변):

```ts
describe("latestLlmReview — 엔티티 단위 최신 LLM 검토 1행(no_change 포함 — 저자 페이지 갱신 상태기 done)", () => {
  it("행이 없거나 user 행뿐이면 null", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    expect(await latestLlmReview(db, "method", m.id)).toBeNull();
    await rev(db, "method", m.id, { action: "user_edit", actor: "user", at: at(5) });
    expect(await latestLlmReview(db, "method", m.id)).toBeNull();
  });

  it("no_change도 검토다 — 최신이 no_change면 그 행(action·reason·createdAt)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    await rev(db, "method", m.id, { action: "update", at: at(1), reason: "신규 2편" });
    await rev(db, "method", m.id, { action: "no_change", at: at(3), reason: null });
    // 더 늦은 user_edit은 LLM 검토가 아니다 — 기준선(updateCandidates)과 같은 actor='llm' 한정.
    await rev(db, "method", m.id, { action: "user_edit", actor: "user", at: at(4) });
    expect(await latestLlmReview(db, "method", m.id)).toEqual({ createdAt: at(3), action: "no_change", reason: null });
  });

  it("같은 회차 동률(createdAt 동일)은 실제 변경 행 우선 — definition no_change + usage update면 update", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    await rev(db, "method", m.id, { key: "definition", action: "no_change", at: at(2) });
    await rev(db, "method", m.id, { key: "usage", action: "update", at: at(2), reason: "신규 3편·인용 +412 · 소속 변경" });
    expect(await latestLlmReview(db, "method", m.id)).toEqual({
      createdAt: at(2), action: "update", reason: "신규 3편·인용 +412 · 소속 변경",
    });
  });

  it("kind='author'로도 읽힌다(entity_revisions enum — T1) · 다른 엔티티의 행은 섞이지 않는다", async () => {
    const db = await createTestDb();
    const a = pid(7); // entity_revisions는 다형(FK 없음) — 저자 행 없이 uuid만으로 시드 가능
    await rev(db, "author", a, { action: "create", at: at(1), reason: "첫 프로필" });
    await rev(db, "author", pid(8), { action: "update", at: at(9) });
    expect(await latestLlmReview(db, "author", a)).toEqual({ createdAt: at(1), action: "create", reason: "첫 프로필" });
  });
});
```

같은 파일 상단의 import 한 줄을 고친다(`:17`):

```ts
import { loadEntityHistory, recentEntityRevisions, latestLlmReview } from "@/classify/entity-history";
```

- [ ] **Step 19: latestLlmReview — 빨강 확인**

`npx vitest run tests/classify/entity-history.test.ts` → 기대: `latestLlmReview is not a function`(또는 export 없음 tsc 오류)로 새 4케이스만 실패, 기존 케이스 초록.

- [ ] **Step 20: latestLlmReview 구현**

`src/classify/entity-history.ts:14` import 수정:

```ts
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
```

같은 파일 **말미**(`:218` `recentEntityRevisions` 닫는 `}` 뒤)에 추가:

```ts
export type LatestLlmReview = { createdAt: Date; action: string; reason: string | null };

/**
 * 엔티티 단위 최신 **actor='llm'** 행 1건 — no_change **포함**. 소비처는 저자 페이지 프로필 갱신 상태기의
 * done 단계(저자 스펙 §7 — "변화 없음 · <시각>" 또는 reason의 changes 강조; T7)다. 위 두 필터와 또 다른
 * **넷째 필터**라 이 파일에 산다(머리주석 — 이력·출처는 no_change 제외, 기준선은 절별 llm 최신, 이것은
 * 엔티티 단위 llm 최신). 절 구분이 없는 이유: 갱신 회차는 두 절을 한 트랜잭션에 쓰므로 "마지막 갱신"은
 * 절이 아니라 회차의 속성이다.
 *
 * 동률 규칙: 같은 회차의 definition·usage 행은 createdAt이 트랜잭션 시각으로 **정확히 같다**
 * (loadEntityHistory 주석) — 그때 **실제 변경 행 우선**(no_change를 뒤로) → sectionKey asc. definition이
 * no_change고 usage가 update인 회차를 "변화 없음"으로 읽지 않기 위한 순서다(sectionKey asc만으로는
 * definition의 no_change가 이긴다).
 */
export async function latestLlmReview(db: Db, kind: EntityKind, id: string): Promise<LatestLlmReview | null> {
  const [row] = await db
    .select({ createdAt: entityRevisions.createdAt, action: entityRevisions.action, reason: entityRevisions.reason })
    .from(entityRevisions)
    .where(and(
      eq(entityRevisions.entityKind, kind),
      eq(entityRevisions.entityId, id),
      eq(entityRevisions.actor, "llm"),
    ))
    .orderBy(
      desc(entityRevisions.createdAt),
      sql`case when ${entityRevisions.action} = 'no_change' then 1 else 0 end`,
      asc(entityRevisions.sectionKey),
    )
    .limit(1);
  return row ?? null;
}
```

- [ ] **Step 21: latestLlmReview — 초록 + 커밋**

`npx vitest run tests/classify/entity-history.test.ts` → 기대: 기존 전량 + 새 4케이스 통과. `npx tsc --noEmit` → 0.

```
git add src/classify/entity-history.ts tests/classify/entity-history.test.ts
git commit -m "feat: T6 — latestLlmReview(엔티티 단위 최신 llm 검토 1행·no_change 포함·동률은 실제 변경 우선) — 저자 페이지 상태기 done 재료"
```

- [ ] **Step 22: 무력화(뮤턴트 킬) 4건 실측 — 각각 지우고 지정 테스트만 빨간지 확인 후 복원**

각 항목: 수정 → `npx vitest run <파일>` → 지정 케이스만 빨강 확인 → `git checkout -- <파일>` 복원.

1. `refresh/logic.ts`의 `if (row.identityCheckedAt == null) { … 409 … }` 블록 제거 → `tests/api/author-refresh.test.ts`에서 **"identity_checked_at이 null이면 409"** 1건만 빨강.
2. `identity/logic.ts`의 `if (await s2IdTakenByOther(db, s2AuthorId, authorId)) { … 409 … }` 블록 제거 → `tests/api/author-identity.test.ts`에서 **"(ii) 다른 행의 s2_author_id가 점유"**(unique 위반으로 throw)·**"(ii) 다른 행의 s2_id_aliases가 점유"**(ok:true로 착지) 2건만 빨강.
3. `identity-revert/logic.ts`의 WHERE에서 `isNull(authorIdentityRevisions.revertedById),` 한 줄 제거 → `tests/api/author-identity-revert.test.ts`에서 **"같은 행을 두 번 되돌리면 두 번째는 404"**·**"대상 술어 밖은 404"**(done 행이 통과) 2건만 빨강. 추가로 `...(isCorrect ? {…} : {})` 스프레드를 `{}`로 바꾸면 **"correct 행 — 옛 id 복원·…·C 컬럼 null"** 1건만 빨강.
4. `entity-history.ts` `latestLlmReview`의 orderBy에서 `sql\`case when … end\`` 항 제거 → `tests/classify/entity-history.test.ts`에서 **"같은 회차 동률은 실제 변경 행 우선"** 1건만 빨강.

복원 확인: `git diff --exit-code -- src/ tests/` → 종료 코드 0(직전 커밋들과 바이트 동일). ⚠ 작업 트리에 다른 세션의 미커밋 변경이 있으므로 `git diff --exit-code`는 **이 태스크가 만든 파일 경로로 한정**해 다시 확인한다: `git diff --exit-code -- src/app/api/authors src/classify/entity-history.ts tests/api/author-refresh.test.ts tests/api/author-identity.test.ts tests/api/author-identity-revert.test.ts tests/api/author-reverify.test.ts tests/classify/entity-history.test.ts` → 0.

- [ ] **Step 23: 전량 스위트 + tsc + 마무리 커밋(없으면 생략)**

`npx vitest run` → 기대: 기존 전량 초록 + 이 태스크 신규 33건(refresh 8·identity 10·revert 8·reverify 3·latestLlmReview 4). `npx tsc --noEmit` → 0. 보고에 적을 것: (a) 신규 테스트 수·전량 수 (b) 뮤턴트 킬 4건 실측 결과 (c) 판단 이탈 목록(있으면) — 특히 아래 "T7·T8 인계" 3항.

**T7·T8 인계(코드 밖 — 보고에 그대로 적는다)**: ① refresh route는 **DELETE**로 "요청 취소"(§7 상태기)를 받는다 — AuthorRefreshButton(T7 author-client.ts)이 같은 경로에 DELETE를 보낸다. ② identity route의 action 어휘는 `setS2` 하나 — 페이지 수동 S2 id 폼이 `{ action: "setS2", s2AuthorId }`를 보낸다. ③ ARCHITECTURE §4 note_run_policy 쓰기 예외 문안: "저자 갱신·재검증 API(runNowRequested true만 — 명시 예외)"(T8) + identity route는 S2를 호출하지 않는다(§7 우선 — deps `async () => true`, (ii)만; §1 경계 예외 등재 불필요).

---

### T7: 저자 페이지·목록 확장·링크 카드 일반화·갱신 버튼·허브 저자 줄 링크·렌더 테스트 (스펙 §7 상태기 · §9 전체 — E 화면)

> **구현자 제약(재게시 — 위반 시 리뷰 라운드에서 되돌린다)**: `claude -p` 실행 금지 · 실DB 쓰기 금지(PGlite 테스트만) · 마이그레이션 적용 금지(T1이 생성한 `drizzle/0045_author_entity.sql`은 **적용하지 않는다** — `createTestDb`가 PGlite에 자동 적용) · dev 서버 재시작 금지 · 미추적 `.claude/`·`storage/`·`output/` 커밋 금지 · 실 네트워크 금지(fetch는 클라 래퍼 안에만 — 테스트는 순수 렌더) · 작업 트리의 **다른 세션 변경 파일**(`src/review/`·`src/app/inbox/inbox-filter.ts`·`src/app/api/palette/route.ts`·`src/app/graph/graph3-client.tsx`·`src/app/home/revisit-quote.tsx`·`src/app/inbox/*`·`src/app/nav-back.ts`·`src/app/papers/[id]/reader-shell.tsx`·`src/app/terms.ts`·`package.json`·`docs/ARCHITECTURE.md`의 기존 diff)에 손대지 말 것 — **`git add`는 아래 각 Step의 경로 지정 그대로**(`git add -A` 금지). `src/app/papers/[id]/page.tsx`는 이미 M 상태(타 세션 diff 포함)라 **이 태스크의 hunk만** `git add -p`로 골라 스테이징한다(Step 8 참조).
>
> **선행 조건(T1~T6 완료분에 의존)**: schema `authors` 신규 컬럼(`slug`·`identityVerdict`·`identityCheckedAt`·`verifyAttempts`·`profileRefreshRequestedAt`·`s2IdAliases`·`links`·`currentAffiliation`·`profileSnapshot`·`profileSnapshotAtRefresh`·`s2Affiliations`·`s2Homepage`)·`authorIdentityRevisions` 테이블·`AuthorLink`/`AuthorLinkKind`/`AuthorProfileSnapshot`/`AuthorPaperSnap`/`IdentitySnapshot`/`AUTHOR_ENTITY_MIN_PAPERS`(T1) · `ENTITY_PAGE_HREF.author`·`ENTITY_MARKDOWN.author`(T1) · `SECTION_LABEL_BY_KIND`(T1 — `SECTION_LABEL` 제거·entity-sections-view/entity-feed 전환 완료) · `diffAuthorSnapshots`·`formatSnapshotDiff`(T2 `src/ingest/author-snapshot.ts`) · `computeOverlap`(T5 `src/verify/author/local-evidence.ts`) · `latestLlmReview`(T6 `src/classify/entity-history.ts`) · API 4종(T6). 시작 전 `npx tsc --noEmit`이 0이어야 한다(아니면 선행 태스크 미완 — 코디네이터에 보고).

**Files:**
- Create `src/app/entity-link-cards.tsx` · `src/app/authors/author-link-cards.tsx` · `src/app/authors/author-labels.ts` · `src/app/authors/author-refresh-state.ts` · `src/app/authors/author-client.ts` · `src/app/authors/author-refresh-button.tsx` · `src/app/authors/author-identity-controls.tsx` · `src/app/authors/author-header.tsx` · `src/app/authors/author-profile-section.tsx` · `src/app/authors/author-library-timeline.tsx` · `src/app/authors/author-outside-tables.tsx` · `src/app/authors/author-identity-block.tsx` · `src/app/authors/profile-author-table.tsx` · `src/app/authors/[slug]/page.tsx`
- Modify `src/app/benchmarks/link-cards.tsx`(전문 교체 — 래퍼) · `src/classify/lens-queries.ts`(`:12-26` import 확장 · `:534` 뒤 말미 append만 — `:419` 동결 경계 준수) · `src/graph/top-authors.ts`(`:4-11` 타입 · `:67-77` toRow) · `src/app/authors/page.tsx`(`:1-9` import · `:29-33` 링크 · `:34-36` 배지 · `:56` 목록 로드 · `:77` 뒤 새 섹션) · `src/app/papers/[id]/page.tsx`(`:17` import 옆 · `:49-54` 저자 쿼리 · `:136-138` firstNameNode · `:158-160` 펼침 목록) · `src/app/status/entity-feed.tsx`(`:61` 설명문)
- Test Create `tests/home/entity-link-cards-render.test.tsx` · `tests/home/author-labels.test.ts` · `tests/home/author-refresh-state.test.ts` · `tests/home/author-refresh-button-render.test.tsx` · `tests/home/author-blocks-render.test.tsx` · `tests/classify/lens-queries-author.test.ts` · Modify `tests/graph/top-authors.test.ts`(말미 절 추가) · `tests/home/entity-feed-render.test.tsx`(`:66-67` 설명문 핀 갱신 + 절 추가) · `tests/home/entity-sections-view-render.test.tsx`(말미 절 추가)
- **무변(의식적)**: `tests/home/benchmark-link-cards-render.test.tsx`(바이트 불변 — Step 1의 증명 대상) · `src/app/papers/[id]/paper-hub-data.ts`·`entity-lane-chips.tsx`·허브 래퍼 조건 `:268`(**4번째 칩 레인은 두지 않는다** — 저자는 position 순서가 의미인 서지 축이지 집합형 분류 레인이 아니며 헤더 저자 줄이 그 자리다. 스펙 §9 "레인이 아닌 kind는 허브 항목 면제" — T8이 체크리스트에 기록) · `src/app/entity-sections-view.tsx`(T1이 `SECTION_LABEL_BY_KIND`로 전환 완료 — 저자 페이지는 `kind="author"` 호출만) · `src/app/nav-back.ts`(`/authors`는 이미 ALLOWED_PREFIXES·backLabel KEY에 있다 `:26`·`:72` — 추가 0) · `src/app/terms.ts`(`authors` 기존 — 추가 0).

---

- [ ] **Step 1: EntityLinkCards 일반화 — 실패 테스트 선작성**

`tests/home/entity-link-cards-render.test.tsx` 전문:

```tsx
/**
 * EntityLinkCards(일반형) + AuthorLinkCards 정적 렌더 — benchmark-link-cards-render.test.tsx와 같은 기법
 * (renderToStaticMarkup, 라우터 스텁 없음 — 카드는 순수 외부 <a>뿐). 여기서 잡는 계약 셋:
 *   ① **바이트 불변** — BenchmarkLinkCards(래퍼)와 EntityLinkCards(labels=벤치마크 4종)의 출력 문자열이
 *      정확히 같다. 일반화가 벤치마크 시각을 1바이트도 바꾸지 않았다는 증명(기존 benchmark 테스트 무변과 짝).
 *   ② 저자 4종 라벨(홈페이지/Scholar/GitHub/소속)이 앵커 본문 위치로 선다 — 라벨↔href 짝 1건 못박기.
 *   ③ null → 블록 생략 · labels 밖 미지 kind 행은 버려진다(벤치마크 계약 계승 — 라벨 없는 "↗" 필 금지).
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { EntityLinkCards } from "@/app/entity-link-cards";
import { BenchmarkLinkCards, type BenchmarkLink } from "@/app/benchmarks/link-cards";
import { AuthorLinkCards, AUTHOR_LINK_KIND_LABEL } from "@/app/authors/author-link-cards";
import type { AuthorLink } from "@/db/schema";

const benchLinks: BenchmarkLink[] = [
  { kind: "official", url: "https://aime.example/site", reason: "정본 사이트" },
  { kind: "hf", url: "https://huggingface.co/datasets/x/aime", reason: "데이터셋 카드" },
  { kind: "github", url: "https://github.com/x/aime-eval", reason: "평가 코드" },
  { kind: "paper", url: "https://arxiv.org/abs/2401.00001", reason: "원 출처" },
];

// reason에 라벨 문자열(홈페이지/Scholar/GitHub/소속)이 겹치지 않게 고른 픽스처 — 라벨 단언이 본문에서만 잡힌다.
const authorLinks: AuthorLink[] = [
  { kind: "homepage", url: "https://ilya.example", reason: "서재 논문 Attention의 저자 표기와 일치" },
  { kind: "scholar", url: "https://scholar.google.com/citations?user=x", reason: "논문 목록이 서재 8편과 대응" },
  { kind: "github", url: "https://github.com/ilya", reason: "저장소 README에 논문 제목" },
  { kind: "affiliation", url: "https://lab.example/people/ilya", reason: "현 소속 페이지" },
];

describe("EntityLinkCards — 일반형", () => {
  it("BenchmarkLinkCards(래퍼)와 EntityLinkCards(벤치마크 라벨)의 출력이 바이트 동일하다", () => {
    const viaWrapper = renderToStaticMarkup(<BenchmarkLinkCards links={benchLinks} />);
    const viaGeneric = renderToStaticMarkup(
      <EntityLinkCards links={benchLinks} labels={{ official: "공식", hf: "HF", github: "GitHub", paper: "논문" }} />,
    );
    expect(viaWrapper).toBe(viaGeneric);
    expect(viaWrapper).toContain(">공식 ↗<"); // 동어반복 방지 — 둘 다 빈 문자열이면 위 toBe가 거짓 초록이다
  });

  it("labels 밖 kind는 버려지고, 전부 미지면 빈 문자열", () => {
    const html = renderToStaticMarkup(
      <EntityLinkCards
        links={[{ kind: "website", url: "https://unknown.example", reason: "미지" }, { kind: "a", url: "https://a.example", reason: "r" }]}
        labels={{ a: "A" }}
      />,
    );
    expect(html).toContain(">A ↗<");
    expect(html).not.toContain("https://unknown.example");
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(renderToStaticMarkup(<EntityLinkCards links={[{ kind: "zzz", url: "https://z", reason: "r" }]} labels={{ a: "A" }} />)).toBe("");
    expect(renderToStaticMarkup(<EntityLinkCards links={null} labels={{ a: "A" }} />)).toBe("");
  });
});

describe("AuthorLinkCards", () => {
  it("저자 4종 라벨 앵커가 새 탭으로 선다 — 라벨은 앵커 본문 위치, 라벨↔href 짝 1건", () => {
    const html = renderToStaticMarkup(<AuthorLinkCards links={authorLinks} />);
    expect(html).toContain(">홈페이지 ↗<");
    expect(html).toContain(">Scholar ↗<");
    expect(html).toContain(">GitHub ↗<");
    expect(html).toContain(">소속 ↗<");
    expect(html.match(/target="_blank"/g)).toHaveLength(4);
    expect(html.match(/rel="noopener noreferrer"/g)).toHaveLength(4);
    expect(html).toMatch(/<a[^>]*href="https:\/\/ilya\.example"[^>]*>홈페이지 ↗<\/a>/);
    expect(html).toContain('title="현 소속 페이지"');
  });

  it("links null이면 블록째 생략 · 라벨 표는 AUTHOR_LINK_KINDS 전수(4종)", () => {
    expect(renderToStaticMarkup(<AuthorLinkCards links={null} />)).toBe("");
    expect(Object.keys(AUTHOR_LINK_KIND_LABEL).sort()).toEqual(["affiliation", "github", "homepage", "scholar"]);
  });
});
```

실행: `npx vitest run tests/home/entity-link-cards-render.test.tsx` → **빨강**(모듈 없음: `Cannot find module '@/app/entity-link-cards'`) 확인.

- [ ] **Step 2: EntityLinkCards 구현 + 벤치마크 래퍼 + AuthorLinkCards**

`src/app/entity-link-cards.tsx` 전문(신설):

```tsx
// 엔티티 링크 카드(저자 스펙 §9 ②) — benchmarks/link-cards.tsx의 BenchmarkLinkCards를 **kind 집합 인자화**한
// 일반형. 둘째 소비자(저자 links: homepage/scholar/github/affiliation)가 생기며 승격했다(defaultHttpCheck의
// http-check.ts 승격과 같은 조건 — 소비자 2 = 일반화 조건. 하나일 때 미리 일반화하지 않았던 것이 맞다).
// BenchmarkLinkCards는 이 컴포넌트의 래퍼로 남고 렌더 출력은 **바이트 동일**(tests/home/benchmark-link-cards-
// render.test.tsx 무변 + entity-link-cards-render.test.tsx의 toBe 짝이 그 증명).
//
// 계약(BenchmarkLinkCards 머리주석 계승 — 바이트 이동):
//   • links는 null | 비어 있지 않은 배열 뿐(인입이 []를 저장하지 않는다 — benchmarks.links·authors.links 동형).
//     null = 미탐색/못 찾음 → 블록째 생략(빈 틀은 정보가 없다 — entity-feed 0건 생략과 같은 판단).
//   • labels Record 밖 kind는 렌더 전에 버린다 — 수동 SQL·미래 동기화로 미지 kind 행이 와도 라벨 없는 "↗" 필이
//     조용히 서지 않게. 소속 검사는 라벨 Record 그 자체(Record<K, string>이 SSOT 타입 전수의 런타임 집합).
//     전부 미지면 null과 같은 결말.
//   • key에 index를 덧붙이는 이유: 파서가 (kind,url) 중복을 안 걸러 동일 항목 2건이 인입될 수 있다 —
//     데이터 문제를 렌더에서 숨기지 않으면서 React key 계약만 회복한다.
// 클라 안전(schema 값 import 0 — 타입만 소비처가 가져온다). 페이지가 아니라 컴포넌트인 이유: async 서버
// 페이지는 renderToStaticMarkup이 못 돌고, 이 경계가 렌더 테스트의 경계다.

export type EntityLinkItem<K extends string> = { kind: K; url: string; reason: string };

export function EntityLinkCards<K extends string>(props: {
  links: readonly EntityLinkItem<K>[] | null;
  /** kind → 화면 라벨. Record<K, string>이 kind 전수성을 컴파일에서 강제한다(소비처의 kind 집합이 늘거나
   *  줄면 그쪽 라벨 표가 tsc에서 깨진다 — 리터럴 재선언 금지 규율). */
  labels: Record<K, string>;
}) {
  const { links, labels } = props;
  if (links == null) return null;
  const shown = links.filter((l) => (labels as Record<string, string | undefined>)[l.kind] != null);
  if (shown.length === 0) return null; // 전부 미지 kind면 null과 같은 결말 — 빈 틀은 정보가 없다
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 10 }}>
      {shown.map((l, i) => (
        <a
          key={`${l.kind}:${l.url}:${i}`}
          href={l.url}
          target="_blank"
          rel="noopener noreferrer"
          title={l.reason}
          style={{
            display: "inline-block",
            fontSize: 13,
            color: "var(--link)",
            border: "1px solid var(--border)",
            borderRadius: 999,
            padding: "4px 14px",
            textDecoration: "none",
            whiteSpace: "nowrap",
          }}
        >
          {labels[l.kind]} ↗
        </a>
      ))}
    </div>
  );
}
```

`src/app/benchmarks/link-cards.tsx` 전문 교체(export 이름 3개 유지 — `BenchmarkLink`·`BenchmarkLinkKind`·`BenchmarkLinkCards`; 소비처 `benchmarks/[slug]/page.tsx:11`·기존 테스트 무변):

```tsx
// 벤치마크 원본 링크 카드(벤치마크 플랜 Task 6) — 저자 사이클(스펙 §9 ②)에서 EntityLinkCards로 일반화됐고
// 이 파일은 **라벨 표 + 래퍼**만 남는다. 렌더 출력은 일반화 전과 바이트 동일(tests/home/benchmark-link-cards-
// render.test.tsx 무변·entity-link-cards-render.test.tsx toBe 짝). 렌더 규칙(null 생략·미지 kind 폐기·
// key 인덱스)의 정본은 entity-link-cards.tsx 머리주석.
//
// kind 라벨은 schema의 links $type(← BENCHMARK_LINK_KINDS)에서 **타입만** 파생한 Record —
// notes/types.ts BENCHMARK_LINK_KIND_SET·prompts.ts BENCHMARK_LINK_KIND_LABEL과 같은 규율:
// 리터럴 재선언 대신 Record<K, string>이 전수성을 강제한다(kind가 늘거나 줄면 여기가 컴파일에서
// 깨진다). 값 배열이 필요 없는 소비처라 schema를 값으로 물지 않는다(타입 import만 — 번들 무결).

import type { benchmarks } from "@/db/schema";
import { EntityLinkCards } from "@/app/entity-link-cards";

export type BenchmarkLink = NonNullable<(typeof benchmarks.$inferSelect)["links"]>[number];
export type BenchmarkLinkKind = BenchmarkLink["kind"];

/** kind → 화면 라벨(공식/HF/GitHub/논문 — 플랜 Task 6 Step 1). prompts.ts의 프롬프트용 문구와
 *  별개인 이유는 entity-labels.ts 주석과 같다 — 화면은 짧은 이름이 맞다. */
const LINK_KIND_LABEL: Record<BenchmarkLinkKind, string> = {
  official: "공식", hf: "HF", github: "GitHub", paper: "논문",
};

/** 벤치마크 링크 카드 블록 — EntityLinkCards에 벤치마크 라벨 표를 꽂은 래퍼. */
export function BenchmarkLinkCards({ links }: { links: BenchmarkLink[] | null }) {
  return <EntityLinkCards links={links} labels={LINK_KIND_LABEL} />;
}
```

`src/app/authors/author-link-cards.tsx` 전문(신설):

```tsx
// 저자 링크 카드(저자 스펙 §9 ②) — EntityLinkCards에 저자 라벨 표를 꽂은 래퍼(BenchmarkLinkCards 동형).
// S2 프로필 링크는 여기 없다: links 컬럼에 저장하지 않고(스펙 §3.1) 헤더가 s2AuthorId로 결정론 조립한다
// (author-labels.ts s2AuthorUrl). 라벨 표는 AuthorLinkKind(← schema AUTHOR_LINK_KINDS $type) 전수 Record —
// kind가 늘면 여기가 tsc에서 깨진다. 클라 안전(schema 타입만).

import type { AuthorLink, AuthorLinkKind } from "@/db/schema";
import { EntityLinkCards } from "@/app/entity-link-cards";

/** kind → 화면 라벨(홈페이지/Scholar/GitHub/소속 — 스펙 §9 ②). */
export const AUTHOR_LINK_KIND_LABEL: Record<AuthorLinkKind, string> = {
  homepage: "홈페이지", scholar: "Scholar", github: "GitHub", affiliation: "소속",
};

export function AuthorLinkCards({ links }: { links: AuthorLink[] | null }) {
  return <EntityLinkCards links={links} labels={AUTHOR_LINK_KIND_LABEL} />;
}
```

실행: `npx vitest run tests/home/entity-link-cards-render.test.tsx tests/home/benchmark-link-cards-render.test.tsx` → 두 파일 초록(벤치마크 파일은 **수정 없이** 초록 = 바이트 불변 증명). `git diff --exit-code -- tests/home/benchmark-link-cards-render.test.tsx` → 0.

- [ ] **Step 3: 무력화 1건(EntityLinkCards) + 커밋**

`entity-link-cards.tsx`의 `const shown = links.filter(...)`를 `const shown = [...links]`로 바꾸고 실행 → `entity-link-cards-render.test.tsx` "labels 밖 kind는 버려지고…"와 `benchmark-link-cards-render.test.tsx` "SSOT 밖 미지 kind" **두 테스트만** 빨강임을 확인 → 복원 → `git diff --exit-code -- src/ tests/`는 이 Step의 정당한 변경만 남아야 하므로 **복원 직후 `npx vitest run tests/home/entity-link-cards-render.test.tsx tests/home/benchmark-link-cards-render.test.tsx` 초록**으로 확인.

```
git add src/app/entity-link-cards.tsx src/app/benchmarks/link-cards.tsx src/app/authors/author-link-cards.tsx tests/home/entity-link-cards-render.test.tsx
git commit -m "refactor: T7-1 링크 카드 일반화 — EntityLinkCards(kind 집합 인자화)·BenchmarkLinkCards 래퍼(렌더 바이트 불변)·AuthorLinkCards 4종 라벨"
```

- [ ] **Step 4: 순수 재료 2모듈(라벨·상태기) — 실패 테스트 선작성**

`tests/home/author-labels.test.ts` 전문:

```ts
/**
 * 저자 화면 순수 라벨(author-labels.ts) — 정체성 배지·저자 순번·URL 조립·원장 before→after 요약.
 * 렌더 테스트가 문자열을 단언하기 전에 재료의 결정론을 여기서 못박는다.
 */
import { describe, it, expect } from "vitest";
import {
  IDENTITY_VERDICT_LABEL, identityBadge, authorPositionLabel, s2AuthorUrl, snapPaperUrl,
  summarizeIdentityChange, AUTO_FAILED_BADGE, IDENTITY_ACTION_LABEL,
} from "@/app/authors/author-labels";

describe("identityBadge", () => {
  it("null은 '미검증', 4 verdict은 표의 라벨 — 표는 enum 전수(4종)", () => {
    expect(identityBadge(null)).toBe("미검증");
    expect(identityBadge("confirmed")).toBe("확인됨");
    expect(identityBadge("corrected")).toBe("교정됨");
    expect(identityBadge("ambiguous")).toBe("모호");
    expect(identityBadge("reverted")).toBe("되돌림");
    expect(Object.keys(IDENTITY_VERDICT_LABEL).sort()).toEqual(["ambiguous", "confirmed", "corrected", "reverted"]);
    expect(Object.keys(IDENTITY_ACTION_LABEL).sort()).toEqual(["correct", "profile_set", "revert", "verify"]);
    expect(AUTO_FAILED_BADGE).toContain("3회 실패");
  });
});

describe("authorPositionLabel — paper_authors.position(0-base)·저자 수", () => {
  it("0 → 1저자 · 마지막(2인 이상) → 말미 · 그 외 공저 · 단독 저자는 1저자", () => {
    expect(authorPositionLabel(0, 5)).toBe("1저자");
    expect(authorPositionLabel(4, 5)).toBe("말미");
    expect(authorPositionLabel(2, 5)).toBe("공저");
    expect(authorPositionLabel(0, 1)).toBe("1저자");
  });
});

describe("URL 조립 — 결정론(스펙 §3.1: S2 프로필 링크는 저장하지 않고 id에서 조립)", () => {
  it("s2AuthorUrl / snapPaperUrl(arXiv 우선, 없으면 S2)", () => {
    expect(s2AuthorUrl("39589154")).toBe("https://www.semanticscholar.org/author/39589154");
    expect(snapPaperUrl({ s2Id: "abc", arxivId: "1706.03762" })).toBe("https://arxiv.org/abs/1706.03762");
    expect(snapPaperUrl({ s2Id: "abc", arxivId: null })).toBe("https://www.semanticscholar.org/paper/abc");
  });
});

describe("summarizeIdentityChange — 원장 before→after 한 줄", () => {
  const base = { s2AuthorId: "1", s2IdAliases: [], name: "I. Sutskever", aliases: [], currentAffiliation: null, links: null };
  it("바뀐 필드만 '필드 전→후'로 잇고, 변화 없으면 '변경 없음'", () => {
    expect(summarizeIdentityChange(base, { ...base, s2AuthorId: "2", name: "Ilya Sutskever" }))
      .toBe("S2 1→2 · 이름 I. Sutskever→Ilya Sutskever");
    expect(summarizeIdentityChange(base, { ...base, currentAffiliation: "SSI", links: [{ kind: "homepage", url: "https://x", reason: "r" }] }))
      .toBe("소속 —→SSI · 링크 0→1");
    expect(summarizeIdentityChange(base, base)).toBe("변경 없음");
    expect(summarizeIdentityChange(null, base)).toBe("(이전 없음)");
  });
});
```

`tests/home/author-refresh-state.test.ts` 전문:

```ts
/**
 * 프로필 갱신 상태기(스펙 §7 — idle/requested/running/failed/done) 순수 판정. 우선순위가 계약이다:
 * failed(attempts≥3 ∧ requested) > running(requested ∧ 러너 요청 뒤 기동) > requested > done(최신 llm 행) > idle.
 * 시각 포맷은 주입(fmt) — 로컬 시각 의존을 테스트에서 끊는다.
 */
import { describe, it, expect } from "vitest";
import { authorRefreshState, BUDGET_ZERO_WARNING, type AuthorRefreshInput } from "@/app/authors/author-refresh-state";

const at = new Date("2026-09-10T03:00:00Z");
const fmt = (d: Date) => `T${d.getTime()}`;
const base: AuthorRefreshInput = {
  identityCheckedAt: at, profileRefreshRequestedAt: null, verifyAttempts: 0,
  runnerActiveSinceRequest: false, latestReview: null, policyVerifyLimit: 5,
};

describe("authorRefreshState", () => {
  it("idle — 최초 검증 전이면 요청 불가 문구, 검증 후 프로필 없음이면 요청 가능", () => {
    const pre = authorRefreshState({ ...base, identityCheckedAt: null }, fmt);
    expect(pre).toEqual({ state: "idle", text: "아직 프로필 없음 · 최초 검증 대기", canRequest: false });
    const post = authorRefreshState(base, fmt);
    expect(post).toEqual({ state: "idle", text: "아직 프로필 없음", canRequest: true });
  });

  it("requested — '갱신 요청됨 <시각> · 대기' + 예산 0이면 경고", () => {
    const s = authorRefreshState({ ...base, profileRefreshRequestedAt: at }, fmt);
    expect(s.state).toBe("requested");
    expect(s.text).toBe(`갱신 요청됨 ${fmt(at)} · 대기`);
    expect(s.state === "requested" && s.warning).toBeNull();
    const zero = authorRefreshState({ ...base, profileRefreshRequestedAt: at, policyVerifyLimit: 0 }, fmt);
    expect(zero.state === "requested" && zero.warning).toBe(BUDGET_ZERO_WARNING);
  });

  it("running — 요청 뒤 기동한 미완 notes 러너가 있으면 '실행 중'(requested보다 우선)", () => {
    const s = authorRefreshState({ ...base, profileRefreshRequestedAt: at, runnerActiveSinceRequest: true }, fmt);
    expect(s).toEqual({ state: "running", text: "실행 중" });
  });

  it("failed — attempts ≥ 3 ∧ requested: '3회 실패 — 다시 요청'(running보다 우선)", () => {
    const s = authorRefreshState({ ...base, profileRefreshRequestedAt: at, verifyAttempts: 3, runnerActiveSinceRequest: true }, fmt);
    expect(s).toEqual({ state: "failed", text: "3회 실패 — 다시 요청" });
    // requested가 null이면 attempts 3이어도 failed가 아니다(그건 헤더 배지 AUTO_FAILED_BADGE의 몫).
    expect(authorRefreshState({ ...base, verifyAttempts: 3 }, fmt).state).toBe("idle");
  });

  it("done — 최신 llm 행: no_change면 '변화 없음 · <시각>'(reason null), 변경이면 '마지막 프로필 갱신 <시각>' + reason", () => {
    const nc = authorRefreshState({ ...base, latestReview: { createdAt: at, action: "no_change", reason: "x" } }, fmt);
    expect(nc).toEqual({ state: "done", text: `변화 없음 · ${fmt(at)}`, reason: null, canRequest: true });
    const up = authorRefreshState({ ...base, latestReview: { createdAt: at, action: "update", reason: "신규 3편·인용 +412 · 소속 변경" } }, fmt);
    expect(up).toEqual({ state: "done", text: `마지막 프로필 갱신 ${fmt(at)}`, reason: "신규 3편·인용 +412 · 소속 변경", canRequest: true });
  });
});
```

실행: `npx vitest run tests/home/author-labels.test.ts tests/home/author-refresh-state.test.ts` → 빨강(모듈 없음).

- [ ] **Step 5: author-labels.ts · author-refresh-state.ts 구현**

`src/app/authors/author-labels.ts` 전문:

```ts
// 저자 화면 순수 라벨·조립(저자 스펙 §9) — 서버·클라 공용, react·DB 미의존(entity-labels.ts와 같은 판단:
// 라벨이 두 벌이면 같은 사실이 화면마다 다르게 읽힌다). schema는 **타입만** 가져온다(클라 번들 규율).

import type { authors, authorIdentityRevisions, IdentitySnapshot } from "@/db/schema";

export type IdentityVerdict = NonNullable<(typeof authors.$inferSelect)["identityVerdict"]>;
export type IdentityAction = (typeof authorIdentityRevisions.$inferSelect)["action"];

/** identity_verdict → 배지. Record가 enum 전수를 강제한다(값이 늘면 여기가 tsc에서 깨진다). */
export const IDENTITY_VERDICT_LABEL: Record<IdentityVerdict, string> = {
  confirmed: "확인됨", corrected: "교정됨", ambiguous: "모호", reverted: "되돌림",
};

/** 원장 action → 라벨(스펙 §9 ⑧ 이력 행). */
export const IDENTITY_ACTION_LABEL: Record<IdentityAction, string> = {
  verify: "검증", correct: "교정", profile_set: "프로필 저장", revert: "되돌림", // 행 라벨(명사) — 버튼 "되돌리기"(동사)와 문자열을 갈라 렌더 단언이 섞이지 않게
};

/** null(identity_checked_at 전) = 미검증. */
export function identityBadge(verdict: IdentityVerdict | null): string {
  return verdict == null ? "미검증" : IDENTITY_VERDICT_LABEL[verdict];
}

/** 스펙 §4.7 — verify_attempts ≥ 3(요청 없이)일 때 헤더 배지 문구. 버튼이 0으로 리셋한다. */
export const AUTO_FAILED_BADGE = "자동 처리 3회 실패 — 갱신/재검증 버튼으로 재시도";

/**
 * paper_authors.position(0-base — harvest.ts:74 `position: i`)·저자 수 → 순번 라벨.
 * "교신"은 데이터에 없다(paper_authors에 corresponding 표지 없음) — 말미 저자를 "말미"로만 부른다
 * (교신 관례로 읽는 것은 사용자 몫 — 없는 사실을 라벨로 만들지 않는다).
 */
export function authorPositionLabel(position: number, authorCount: number): string {
  if (position === 0) return "1저자";
  if (authorCount >= 2 && position === authorCount - 1) return "말미";
  return "공저";
}

/** S2 프로필 링크 — links 컬럼에 저장하지 않고 id에서 결정론 조립(스펙 §3.1). */
export function s2AuthorUrl(s2AuthorId: string): string {
  return `https://www.semanticscholar.org/author/${encodeURIComponent(s2AuthorId)}`;
}

/** 서재 밖 논문 표의 제목 링크 — arXiv 우선(원문), 없으면 S2(cited-by-tab.tsx:13-15와 같은 우선순위). */
export function snapPaperUrl(snap: { s2Id: string; arxivId: string | null }): string {
  return snap.arxivId ? `https://arxiv.org/abs/${snap.arxivId}` : `https://www.semanticscholar.org/paper/${snap.s2Id}`;
}

/**
 * 원장 before→after 한 줄 요약(스펙 §9 ⑧) — 바뀐 필드만 "필드 전→후"를 " · "로 잇는다.
 * 비교 대상은 IdentitySnapshot 6키 중 사람이 읽을 4축(S2 id·이름·소속·링크 수). s2IdAliases·aliases는
 * 요약에서 생략(전문은 접이식 JSON이 아니라 evidence 툴팁 — 요약이 길어지면 이력 행이 읽히지 않는다).
 */
export function summarizeIdentityChange(before: IdentitySnapshot | null, after: IdentitySnapshot | null): string {
  if (before == null || after == null) return "(이전 없음)";
  const parts: string[] = [];
  if (before.s2AuthorId !== after.s2AuthorId) parts.push(`S2 ${before.s2AuthorId ?? "—"}→${after.s2AuthorId ?? "—"}`);
  if (before.name !== after.name) parts.push(`이름 ${before.name}→${after.name}`);
  if (before.currentAffiliation !== after.currentAffiliation) parts.push(`소속 ${before.currentAffiliation ?? "—"}→${after.currentAffiliation ?? "—"}`);
  const lb = before.links?.length ?? 0;
  const la = after.links?.length ?? 0;
  if (lb !== la) parts.push(`링크 ${lb}→${la}`);
  return parts.length === 0 ? "변경 없음" : parts.join(" · ");
}
```

`src/app/authors/author-refresh-state.ts` 전문:

```ts
// 프로필 갱신 상태기(스펙 §7 — force-dynamic 재조회 기준) — DB·react 미의존 순수 판정.
// 우선순위: failed > running > requested > done > idle. 재료는 authorDetail(lens-queries)이 읽어 내려준다:
//   running = job_runs 'notes' finishedAt null ∧ startedAt > profile_refresh_requested_at(러너가 요청 뒤에 떠서 아직 미완)
//   done    = latestLlmReview(kind author) — no_change 포함 최신 1행(T6 로더)
// "즉시 실행"은 없다 — 웹은 플래그만 세우고(F-2 관례) 다음 러너 회차가 처리한다(RUNNER_TIMING_NOTE).

export type AuthorRefreshInput = {
  identityCheckedAt: Date | null;
  profileRefreshRequestedAt: Date | null;
  verifyAttempts: number;
  runnerActiveSinceRequest: boolean;
  latestReview: { createdAt: Date; action: string; reason: string | null } | null;
  policyVerifyLimit: number;
};

export type AuthorRefreshState =
  | { state: "idle"; text: string; canRequest: boolean }
  | { state: "requested"; text: string; requestedAt: Date; warning: string | null }
  | { state: "running"; text: string }
  | { state: "failed"; text: string }
  | { state: "done"; text: string; reason: string | null; canRequest: true };

/** API warning과 같은 문구(T6 requestProfileRefresh 응답 — 두 곳이 같은 말을 한다). */
export const BUDGET_ZERO_WARNING = "검증 예산 0 — /status에서 올려야 실행됩니다";
/** 스펙 §7 지연·소실 창의 정직한 표기 — consumeRunNow가 가드보다 앞이라 실행 중 요청은 다음 창으로 밀린다. */
export const RUNNER_TIMING_NOTE = "다음 러너 회차(최대 60분 · 러너 실행 중이면 다음 시간 창)에 처리됩니다";

export function authorRefreshState(i: AuthorRefreshInput, fmt: (d: Date) => string): AuthorRefreshState {
  const requested = i.profileRefreshRequestedAt;
  if (requested != null && i.verifyAttempts >= 3) return { state: "failed", text: "3회 실패 — 다시 요청" };
  if (requested != null && i.runnerActiveSinceRequest) return { state: "running", text: "실행 중" };
  if (requested != null) {
    return {
      state: "requested", text: `갱신 요청됨 ${fmt(requested)} · 대기`, requestedAt: requested,
      warning: i.policyVerifyLimit <= 0 ? BUDGET_ZERO_WARNING : null,
    };
  }
  if (i.latestReview != null) {
    const r = i.latestReview;
    if (r.action === "no_change") return { state: "done", text: `변화 없음 · ${fmt(r.createdAt)}`, reason: null, canRequest: true };
    return { state: "done", text: `마지막 프로필 갱신 ${fmt(r.createdAt)}`, reason: r.reason, canRequest: true };
  }
  if (i.identityCheckedAt == null) return { state: "idle", text: "아직 프로필 없음 · 최초 검증 대기", canRequest: false };
  return { state: "idle", text: "아직 프로필 없음", canRequest: true };
}
```

실행: `npx vitest run tests/home/author-labels.test.ts tests/home/author-refresh-state.test.ts` → 초록. 무력화: `author-refresh-state.ts`의 failed 분기 한 줄을 지우면 "failed — …" 테스트만 빨강 확인 → 복원.

```
git add src/app/authors/author-labels.ts src/app/authors/author-refresh-state.ts tests/home/author-labels.test.ts tests/home/author-refresh-state.test.ts
git commit -m "feat: T7-2 저자 화면 순수 재료 — 정체성 배지·순번 라벨·URL 조립·원장 요약 + 갱신 상태기 5상태(failed>running>requested>done>idle)"
```

- [ ] **Step 6: lens-queries authorList/authorDetail — 실패 테스트 선작성**

`tests/classify/lens-queries-author.test.ts` 전문(기존 `lens-queries.test.ts`는 동결 — 별도 파일):

```ts
/**
 * 저자 렌즈 쿼리(lens-queries.ts 말미 — 저자 스펙 §9). authorList = 서재 3편+ 표 재료, authorDetail = 상세 8블록 재료.
 * "서재 보유"는 저장하지 않고 렌더 시 inArray 조인(페이지 = 뷰)이 계약이다 — s2Id·arxivId 양쪽 매칭을 각각 못박는다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authorList, authorDetail } from "@/classify/lens-queries";
import {
  papers, authors, paperAuthors, entitySections, entityRevisions, authorIdentityRevisions, jobRuns,
  type AuthorProfileSnapshot,
} from "@/db/schema";

const snap = (over: Partial<AuthorProfileSnapshot> = {}): AuthorProfileSnapshot => ({
  fetchedAt: "2026-09-07T03:00:00.000Z", hIndex: 74, paperCount: 120, citationCount: 300000, truncated: false,
  topCited: [
    { s2Id: "s2-attn", arxivId: "1706.03762", title: "Attention Is All You Need", year: 2017, venue: "NeurIPS", citationCount: 100000 },
    { s2Id: "s2-out", arxivId: null, title: "Outside Only", year: 2015, venue: null, citationCount: 5000 },
  ],
  recent: [
    { s2Id: "s2-attn", arxivId: "1706.03762", title: "Attention Is All You Need", year: 2017, venue: "NeurIPS", citationCount: 100000 },
    { s2Id: "s2-new", arxivId: "2509.00001", title: "Brand New", year: 2026, venue: null, citationCount: 3 },
  ],
  ...over,
});

// 시드: ilya(서재 3편·스냅샷 있음) · bob(2편 — 임계 미달) · 공저자 관계.
async function seedAuthors(db: TestDb) {
  const [ilya] = await db.insert(authors).values({
    name: "Ilya Sutskever", slug: "ilya-sutskever", s2AuthorId: "1701686", aliases: ["I. Sutskever"],
    hIndex: 74, paperCount: 120, citationCount: 300000, authorFetchedAt: new Date("2026-09-07T03:00:00Z"),
    identityVerdict: "confirmed", identityCheckedAt: new Date("2026-09-08T00:00:00Z"),
    profileSnapshot: snap(), s2Affiliations: ["OpenAI"], currentAffiliation: "SSI",
    links: [{ kind: "homepage", url: "https://ilya.example", reason: "r" }],
  }).returning();
  const [bob] = await db.insert(authors).values({ name: "Bob Two", slug: "bob-two", s2AuthorId: "2" }).returning();
  const [carol] = await db.insert(authors).values({ name: "Carol Co", slug: "carol-co", s2AuthorId: "3" }).returning();

  // 서재: attn(2017, s2Id 일치) · byArxiv(2020, arxivId만 일치 — s2Id는 다른 값) · third(2023)
  const [attn] = await db.insert(papers).values({ title: "Attention Is All You Need", publicationDate: "2017-06-12", s2Id: "s2-attn", arxivId: "1706.03762" }).returning();
  const [byArxiv] = await db.insert(papers).values({ title: "Brand New", publicationDate: "2026-09-01", s2Id: "s2-other", arxivId: "2509.00001" }).returning();
  const [third] = await db.insert(papers).values({ title: "Third Paper", publicationDate: "2023-01-01" }).returning();
  const [bobOnly] = await db.insert(papers).values({ title: "Bob Only", publicationDate: "2021-01-01" }).returning();

  await db.insert(paperAuthors).values([
    { paperId: attn.id, authorId: ilya.id, position: 2, affiliation: "Google Brain" },
    { paperId: attn.id, authorId: carol.id, position: 0, affiliation: "Google" },
    { paperId: attn.id, authorId: bob.id, position: 1 },
    { paperId: byArxiv.id, authorId: ilya.id, position: 0, affiliation: "SSI (paper)" },
    { paperId: third.id, authorId: ilya.id, position: 0 },
    { paperId: bobOnly.id, authorId: bob.id, position: 0 },
  ]);
  return { ilya, bob, carol, attn, byArxiv, third };
}

describe("authorList — 서재 3편+ 저자만, 편수 내림 → 이름 오름", () => {
  it("3편 저자 포함·2편 저자 제외·편수·배지 재료·마지막 llm 검토 시각", async () => {
    const db = await createTestDb();
    const s = await seedAuthors(db);
    await db.insert(entityRevisions).values([
      { entityKind: "author", entityId: s.ilya.id, sectionKey: "definition", action: "create", actor: "llm", after: "x", createdAt: new Date("2026-09-08T01:00:00Z") },
      { entityKind: "author", entityId: s.ilya.id, sectionKey: "usage", action: "no_change", actor: "llm", createdAt: new Date("2026-09-09T01:00:00Z") },
      { entityKind: "author", entityId: s.ilya.id, sectionKey: "definition", action: "user_edit", actor: "user", after: "y", createdAt: new Date("2026-09-10T01:00:00Z") },
    ]);
    const list = await authorList(db);
    expect(list.map((a) => a.slug)).toEqual(["ilya-sutskever"]);
    const ilya = list[0];
    expect(ilya.libraryPaperCount).toBe(3);
    expect(ilya.hIndex).toBe(74);
    expect(ilya.identityVerdict).toBe("confirmed");
    expect(ilya.refreshRequestedAt).toBeNull();
    // 최신 **llm** 행(no_change 포함) — user_edit(09-10)은 제외되고 09-09가 온다.
    expect(ilya.lastReviewedAt?.toISOString()).toBe("2026-09-09T01:00:00.000Z");
  });

  it("동편수는 이름 오름 — 뒤에 삽입된 'Aaron'(3편)이 'Ilya'보다 앞", async () => {
    const db = await createTestDb();
    const s = await seedAuthors(db);
    const [aaron] = await db.insert(authors).values({ name: "Aaron Z", slug: "aaron-z" }).returning();
    await db.insert(paperAuthors).values([
      { paperId: s.attn.id, authorId: aaron.id, position: 3 }, { paperId: s.byArxiv.id, authorId: aaron.id, position: 1 }, { paperId: s.third.id, authorId: aaron.id, position: 1 },
    ]);
    const list = await authorList(db);
    expect(list.map((a) => a.slug)).toEqual(["aaron-z", "ilya-sutskever"]);
  });
});

describe("authorDetail — 8블록 재료", () => {
  it("존재하지 않는 slug는 null", async () => {
    const db = await createTestDb();
    expect(await authorDetail(db, "no-such")).toBeNull();
  });

  it("헤더·서재 논문(연도 오름)·position·affiliation·공저자(자기 제외·slug)·3층 소속", async () => {
    const db = await createTestDb();
    const s = await seedAuthors(db);
    const d = await authorDetail(db, "ilya-sutskever");
    expect(d).not.toBeNull();
    expect(d!.name).toBe("Ilya Sutskever");
    expect(d!.aliases).toEqual(["I. Sutskever"]);
    expect(d!.s2AuthorId).toBe("1701686");
    expect(d!.currentAffiliation).toBe("SSI");
    expect(d!.s2Affiliations).toEqual(["OpenAI"]);
    // 3층: 최신 논문(2026 Brand New)의 paper_authors.affiliation
    expect(d!.latestPaperAffiliation).toBe("SSI (paper)");
    expect(d!.libraryPapers.map((p) => p.title)).toEqual(["Attention Is All You Need", "Third Paper", "Brand New"]);
    const attn = d!.libraryPapers[0];
    expect(attn.position).toBe(2);
    expect(attn.authorCount).toBe(3);
    expect(attn.affiliation).toBe("Google Brain");
    // 공저자: position 순, 자기 자신 제외, slug 동반(→ /authors/[slug] 칩)
    expect(attn.coauthors.map((c) => c.slug)).toEqual(["carol-co", "bob-two"]);
    expect(d!.libraryPapers[1].coauthors).toEqual([]);
    expect(s.ilya.id).toBe(d!.authorId);
  });

  it("서재 밖 논문 — '서재 보유'는 렌더 시 조인: s2Id 일치·arxivId만 일치 둘 다 보유, 겹침 논문은 양쪽 마커", async () => {
    const db = await createTestDb();
    const s = await seedAuthors(db);
    const d = await authorDetail(db, "ilya-sutskever");
    expect(d!.outside).not.toBeNull();
    const top = d!.outside!.topCited;
    const byS2 = top.find((r) => r.s2Id === "s2-attn")!;
    expect(byS2.inLibraryPaperId).toBe(s.attn.id);
    expect(byS2.inTopCited).toBe(true);
    expect(byS2.inRecent).toBe(true); // 양쪽 표시 + "상위·최근" 마커 재료(결정 4)
    const outOnly = top.find((r) => r.s2Id === "s2-out")!;
    expect(outOnly.inLibraryPaperId).toBeNull();
    expect(outOnly.inRecent).toBe(false);
    const rec = d!.outside!.recent;
    const byArxiv = rec.find((r) => r.s2Id === "s2-new")!;
    expect(byArxiv.inLibraryPaperId).toBe(s.byArxiv.id); // s2Id는 불일치(s2-other) — arxivId로 보유 판정
    // 겹침 k/N(computeOverlap — 검증기와 같은 함수): 서재 3편 중 2편이 스냅샷에 등장
    expect(d!.overlap).toEqual({ k: 2, n: 3, undecidable: false });
  });

  it("스냅샷 없음 → outside·overlap null(교정 직후 재수확 대기 상태)", async () => {
    const db = await createTestDb();
    const s = await seedAuthors(db);
    await db.update(authors).set({ profileSnapshot: null }).where(eq(authors.id, s.ilya.id));
    const d = await authorDetail(db, "ilya-sutskever");
    expect(d!.outside).toBeNull();
    expect(d!.overlap).toBeNull();
  });

  it("정체성 원장 최신순 + 실행 중 감지(job_runs notes 미완 ∧ startedAt > requested_at)", async () => {
    const db = await createTestDb();
    const s = await seedAuthors(db);
    await db.insert(authorIdentityRevisions).values([
      { authorId: s.ilya.id, action: "verify", verdict: "confirmed", actor: "llm", reason: "첫 검증", createdAt: new Date("2026-09-08T00:00:00Z") },
      { authorId: s.ilya.id, action: "profile_set", actor: "llm", reason: "links 1", createdAt: new Date("2026-09-08T00:00:01Z") },
    ]);
    const requestedAt = new Date("2026-09-11T00:00:00Z");
    await db.update(authors).set({ profileRefreshRequestedAt: requestedAt }).where(eq(authors.id, s.ilya.id));
    // 요청 **전**에 뜬 미완 러너는 실행 중이 아니다(다른 회차) → false
    await db.insert(jobRuns).values({ job: "notes", startedAt: new Date("2026-09-10T23:00:00Z"), finishedAt: null });
    let d = await authorDetail(db, "ilya-sutskever");
    expect(d!.identityRevisions.map((r) => r.action)).toEqual(["profile_set", "verify"]);
    expect(d!.runnerActiveSinceRequest).toBe(false);
    // 요청 뒤에 뜬 미완 notes 러너 → true
    await db.insert(jobRuns).values({ job: "notes", startedAt: new Date("2026-09-11T00:30:00Z"), finishedAt: null });
    d = await authorDetail(db, "ilya-sutskever");
    expect(d!.runnerActiveSinceRequest).toBe(true);
  });

  it("절: definition이 있으면 description=curated·sections 동반, 같은 id의 method 절은 새지 않는다", async () => {
    const db = await createTestDb();
    const s = await seedAuthors(db);
    await db.insert(entitySections).values({ entityKind: "method", entityId: s.ilya.id, sectionKey: "definition", text: "개념 절(저자가 읽으면 안 됨)", actor: "llm" });
    let d = await authorDetail(db, "ilya-sutskever");
    expect(d!.description).toEqual({ text: null, source: null });
    await db.insert(entitySections).values({ entityKind: "author", entityId: s.ilya.id, sectionKey: "definition", text: "OpenAI 공동창업자.", actor: "llm" });
    d = await authorDetail(db, "ilya-sutskever");
    expect(d!.description).toEqual({ text: "OpenAI 공동창업자.", source: "curated" });
    expect(d!.sections.definition?.text).toBe("OpenAI 공동창업자.");
  });
});
```

실행: `npx vitest run tests/classify/lens-queries-author.test.ts` → 빨강(`authorList` 미export).

- [ ] **Step 7: lens-queries 말미 append 구현**

`src/classify/lens-queries.ts:12` import 줄을 다음으로 교체(`or`·`desc`·`gt`·`isNull` 추가):

```ts
import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
```

`:13-26` schema import 블록의 `paperBenchmarks,` 뒤에 추가:

```ts
  authors,
  paperAuthors,
  authorIdentityRevisions,
  entityRevisions,
  jobRuns,
  AUTHOR_ENTITY_MIN_PAPERS,
  type AuthorLink,
  type AuthorProfileSnapshot,
  type AuthorPaperSnap,
```

`:28` import 줄을 교체:

```ts
import {
  descriptionFromSections, loadEntitySections, type EntitySectionEntry, type ResolvedDescription,
} from "@/classify/entity-description";
import { computeOverlap } from "@/verify/author/local-evidence";
```

파일 **말미(`:534` 뒤)**에 append:

```ts
// ── 저자 렌즈(/authors) — 저자 스펙 §9 ──────────────────────────────────────
// 위 함수들은 동결(`:419` 경계 — 벤치마크 블록까지 포함) — 여기부터는 신규 추가만. 목록은 "프로필 저자
// (서재 3편+)" 표 재료, 상세는 benchmarkDetail 동형 + 정체성·프로필 층(K 소유 컬럼을 **읽기만**) +
// 서재 밖 논문 표 2개. "서재 보유"는 저장하지 않고 렌더 시 inArray 1쿼리 조인(페이지 = 뷰 — 스펙 §9 ⑦).
// computeOverlap(K 수출·순수)을 여기서 부르는 이유: 검증기 evidence의 k/N과 화면의 k/N이 한 함수여야
// 사용자가 원장의 "겹침 2/3"와 페이지의 숫자를 대조할 수 있다(라벨 단일 원천과 같은 판단).

export type AuthorListItem = {
  authorId: string;
  slug: string;
  name: string;
  libraryPaperCount: number; // paper_authors 행 수(서재 편수 — AUTHOR_ENTITY_MIN_PAPERS 이상만)
  hIndex: number | null;
  identityVerdict: (typeof authors.$inferSelect)["identityVerdict"];
  verifyAttempts: number;
  /** entity_revisions(kind author, actor llm) 최신 createdAt — no_change 포함(검토는 검토다). 없으면 null. */
  lastReviewedAt: Date | null;
  refreshRequestedAt: Date | null;
};

/**
 * 서재 3편+ 저자 전량(AUTHOR_ENTITY_MIN_PAPERS — 검증기 select 버킷 3의 같은 임계), 편수 내림 → 이름 오름.
 * 첫 소진(30명×4회) 진행이 이 표에서 보인다(배지·마지막 갱신·요청 점).
 */
export async function authorList(db: Db): Promise<AuthorListItem[]> {
  const rows = await db
    .select({
      authorId: authors.id, slug: authors.slug, name: authors.name, hIndex: authors.hIndex,
      identityVerdict: authors.identityVerdict, verifyAttempts: authors.verifyAttempts,
      refreshRequestedAt: authors.profileRefreshRequestedAt,
      n: sql<number>`count(${paperAuthors.paperId})`,
    })
    .from(authors)
    .innerJoin(paperAuthors, eq(paperAuthors.authorId, authors.id))
    .groupBy(authors.id, authors.slug, authors.name, authors.hIndex, authors.identityVerdict, authors.verifyAttempts, authors.profileRefreshRequestedAt)
    .having(sql`count(${paperAuthors.paperId}) >= ${AUTHOR_ENTITY_MIN_PAPERS}`);

  // 최신 llm 검토 시각 — 저자 kind 행 전량을 createdAt 내림으로 끌어와 entityId별 첫 행(TS 집계, N+1 금지).
  // max() 대신 정렬+첫 행인 이유: sql<Date> 원시 집계는 드라이버가 Date로 안 풀어 줄 수 있어(문자열) 화면
  // fmtAbs가 깨진다 — 컬럼 select는 drizzle이 timestamp를 Date로 준다.
  const reviewRows = await db
    .select({ entityId: entityRevisions.entityId, createdAt: entityRevisions.createdAt })
    .from(entityRevisions)
    .where(and(eq(entityRevisions.entityKind, "author"), eq(entityRevisions.actor, "llm")))
    .orderBy(desc(entityRevisions.createdAt));
  const lastReviewed = new Map<string, Date>();
  for (const r of reviewRows) if (!lastReviewed.has(r.entityId)) lastReviewed.set(r.entityId, r.createdAt);

  return rows
    .map((r) => ({
      authorId: r.authorId, slug: r.slug, name: r.name, libraryPaperCount: Number(r.n), hIndex: r.hIndex,
      identityVerdict: r.identityVerdict, verifyAttempts: r.verifyAttempts,
      lastReviewedAt: lastReviewed.get(r.authorId) ?? null, refreshRequestedAt: r.refreshRequestedAt,
    }))
    .sort((a, b) => b.libraryPaperCount - a.libraryPaperCount || a.name.localeCompare(b.name));
}

export type AuthorLibraryPaperRow = {
  id: string;
  title: string | null;
  year: string | null;
  position: number; // paper_authors.position(0-base)
  authorCount: number; // 그 논문의 paper_authors 행 수(자기 포함) — 순번 라벨(1저자/말미/공저) 재료
  affiliation: string | null; // paper_authors.affiliation — 기관 씨앗 3층
  coauthors: { authorId: string; slug: string; name: string }[]; // position 순, 자기 제외 → /authors/[slug] 칩
};

/** 스냅샷 한 편 + 렌더 시 조인한 "서재 보유"(papers.id) + 두 표 겹침 마커(결정 4 — 양쪽 표시). */
export type AuthorOutsidePaperRow = AuthorPaperSnap & {
  inLibraryPaperId: string | null;
  inTopCited: boolean;
  inRecent: boolean;
};

export type AuthorIdentityRevisionRow = typeof authorIdentityRevisions.$inferSelect;

export type AuthorDetail = {
  authorId: string;
  slug: string;
  name: string;
  aliases: string[];
  s2AuthorId: string | null;
  s2IdAliases: string[];
  hIndex: number | null;
  paperCount: number | null;
  citationCount: number | null;
  authorFetchedAt: Date | null;
  s2Affiliations: string[];
  s2Homepage: string | null;
  currentAffiliation: string | null; // provenance 'llm' — 기관 씨앗 1층
  latestPaperAffiliation: string | null; // 최신 서재 논문의 paper_authors.affiliation — 3층
  links: AuthorLink[] | null;
  identityVerdict: (typeof authors.$inferSelect)["identityVerdict"];
  identityCheckedAt: Date | null;
  verifyAttempts: number;
  profileRefreshRequestedAt: Date | null;
  profileSnapshot: AuthorProfileSnapshot | null;
  profileSnapshotAtRefresh: AuthorProfileSnapshot | null;
  description: ResolvedDescription; // 우리 층(definition 절)만 — 저자엔 CWC 층이 없다(벤치마크 동형)
  sections: EntitySectionEntry; // 페이지가 loadEntityHistory에 그대로 넘긴다(이중 로드 회피)
  libraryPapers: AuthorLibraryPaperRow[]; // 연도 오름 nulls last → 제목 오름
  outside: { topCited: AuthorOutsidePaperRow[]; recent: AuthorOutsidePaperRow[] } | null; // 스냅샷 없으면 null
  overlap: { k: number; n: number; undecidable: boolean } | null; // computeOverlap — 스냅샷 없으면 null
  identityRevisions: AuthorIdentityRevisionRow[]; // 원장 최신순
  runnerActiveSinceRequest: boolean; // 상태기 running 재료(author-refresh-state.ts 도크)
};

/**
 * 저자 상세: slug 미존재 시 null(page가 notFound 처리). identity_verdict를 걸지 않는다 — ambiguous·reverted
 * 저자도 페이지가 있어야 수동 S2 id 지정·재검증 버튼(§5.3)이 설 자리가 있다.
 */
export async function authorDetail(db: Db, slug: string): Promise<AuthorDetail | null> {
  const [a] = await db.select().from(authors).where(eq(authors.slug, slug));
  if (!a) return null;

  // ⑥ 서재 논문 타임라인(연도 오름 nulls last → 제목 오름 — conceptDetail.usage와 같은 정렬) + 이 저자의 순번·소속.
  const libRows = await db
    .select({
      id: papers.id, title: papers.title, publicationDate: papers.publicationDate,
      s2Id: papers.s2Id, arxivId: papers.arxivId,
      position: paperAuthors.position, affiliation: paperAuthors.affiliation,
    })
    .from(paperAuthors)
    .innerJoin(papers, eq(papers.id, paperAuthors.paperId))
    .where(eq(paperAuthors.authorId, a.id))
    .orderBy(sql`${papers.publicationDate} ASC NULLS LAST`, asc(papers.title));
  const paperIds = libRows.map((r) => r.id);

  // 공저자 전량 1쿼리(inArray — N+1 금지) → paperId별 position 순. authorCount는 자기 포함 행 수.
  const coRows = paperIds.length === 0
    ? []
    : await db
        .select({ paperId: paperAuthors.paperId, authorId: authors.id, slug: authors.slug, name: authors.name })
        .from(paperAuthors)
        .innerJoin(authors, eq(authors.id, paperAuthors.authorId))
        .where(inArray(paperAuthors.paperId, paperIds))
        .orderBy(asc(paperAuthors.position));
  const coByPaper = new Map<string, AuthorLibraryPaperRow["coauthors"]>();
  const countByPaper = new Map<string, number>();
  for (const c of coRows) {
    countByPaper.set(c.paperId, (countByPaper.get(c.paperId) ?? 0) + 1);
    if (c.authorId === a.id) continue; // 자기 자신은 칩이 아니다
    const list = coByPaper.get(c.paperId) ?? [];
    list.push({ authorId: c.authorId, slug: c.slug, name: c.name });
    coByPaper.set(c.paperId, list);
  }
  const libraryPapers: AuthorLibraryPaperRow[] = libRows.map((r) => ({
    id: r.id, title: r.title, year: r.publicationDate?.slice(0, 4) ?? null,
    position: r.position, authorCount: countByPaper.get(r.id) ?? 1,
    affiliation: r.affiliation, coauthors: coByPaper.get(r.id) ?? [],
  }));

  // 3층 소속 — 최신(publicationDate 최대) 서재 논문의 paper_authors.affiliation(null 제외). 날짜 없는 논문은 뒤로.
  const latestPaperAffiliation = libRows
    .filter((r) => r.affiliation != null)
    .sort((x, y) => (y.publicationDate ?? "").localeCompare(x.publicationDate ?? ""))[0]?.affiliation ?? null;

  // ⑦ 서재 밖 논문 — "서재 보유"는 저장하지 않고 렌더 시 papers.s2Id/arxivId inArray 1쿼리 조인.
  // or(inArray([]))가 sql`false`로 접히는 것은 drizzle 0.45 동작(entity-description.ts:100 주석)이라 안전하지만,
  // 둘 다 빈 목록이면 왕복 자체를 아낀다.
  const snap = a.profileSnapshot;
  let outside: AuthorDetail["outside"] = null;
  if (snap != null) {
    const all = [...snap.topCited, ...snap.recent];
    const s2Ids = [...new Set(all.map((s) => s.s2Id))];
    const arxivIds = [...new Set(all.map((s) => s.arxivId).filter((x): x is string => x != null))];
    const held = all.length === 0
      ? []
      : await db
          .select({ id: papers.id, s2Id: papers.s2Id, arxivId: papers.arxivId })
          .from(papers)
          .where(or(inArray(papers.s2Id, s2Ids), inArray(papers.arxivId, arxivIds)));
    const byS2 = new Map(held.filter((h) => h.s2Id != null).map((h) => [h.s2Id as string, h.id]));
    const byArxiv = new Map(held.filter((h) => h.arxivId != null).map((h) => [h.arxivId as string, h.id]));
    const topSet = new Set(snap.topCited.map((s) => s.s2Id));
    const recentSet = new Set(snap.recent.map((s) => s.s2Id));
    const decorate = (s: AuthorPaperSnap): AuthorOutsidePaperRow => ({
      ...s,
      inLibraryPaperId: byS2.get(s.s2Id) ?? (s.arxivId != null ? byArxiv.get(s.arxivId) : undefined) ?? null,
      inTopCited: topSet.has(s.s2Id),
      inRecent: recentSet.has(s.s2Id),
    });
    outside = { topCited: snap.topCited.map(decorate), recent: snap.recent.map(decorate) };
  }

  // ⑧ 겹침 k/N — 검증기와 같은 함수(T5 local-evidence). truncated면 undecidable.
  const overlap = snap == null ? null : computeOverlap(libRows.map((r) => ({ s2Id: r.s2Id, arxivId: r.arxivId })), snap);

  // 원장 최신순(§9 ⑧ — 화면은 reverted_by_id로 "되돌림" 배지·버튼 숨김 판정).
  const identityRevisions = await db
    .select()
    .from(authorIdentityRevisions)
    .where(eq(authorIdentityRevisions.authorId, a.id))
    .orderBy(desc(authorIdentityRevisions.createdAt));

  // 상태기 running(§7): 요청 뒤에 뜬 미완 notes 러너. 요청 전에 뜬 러너는 다른 회차(consumeRunNow가 가드보다
  // 앞이라 그 회차는 플래그를 못 본다 — 스펙 §7 지연 창)라 running으로 세지 않는다.
  let runnerActiveSinceRequest = false;
  if (a.profileRefreshRequestedAt != null) {
    const running = await db
      .select({ id: jobRuns.id })
      .from(jobRuns)
      .where(and(eq(jobRuns.job, "notes"), isNull(jobRuns.finishedAt), gt(jobRuns.startedAt, a.profileRefreshRequestedAt)))
      .limit(1);
    runnerActiveSinceRequest = running.length > 0;
  }

  // 우리 층은 절 저장소에서 — benchmarkDetail과 같은 계약(CWC 층 없음 → description:null).
  const sections = (await loadEntitySections(db, "author", [a.id])).get(a.id) ?? {};

  return {
    authorId: a.id, slug: a.slug, name: a.name, aliases: a.aliases,
    s2AuthorId: a.s2AuthorId, s2IdAliases: a.s2IdAliases,
    hIndex: a.hIndex, paperCount: a.paperCount, citationCount: a.citationCount, authorFetchedAt: a.authorFetchedAt,
    s2Affiliations: a.s2Affiliations, s2Homepage: a.s2Homepage,
    currentAffiliation: a.currentAffiliation, latestPaperAffiliation,
    links: a.links,
    identityVerdict: a.identityVerdict, identityCheckedAt: a.identityCheckedAt, verifyAttempts: a.verifyAttempts,
    profileRefreshRequestedAt: a.profileRefreshRequestedAt,
    profileSnapshot: a.profileSnapshot, profileSnapshotAtRefresh: a.profileSnapshotAtRefresh,
    description: descriptionFromSections({ description: null }, sections),
    sections,
    libraryPapers, outside, overlap, identityRevisions, runnerActiveSinceRequest,
  };
}
```

실행: `npx vitest run tests/classify/lens-queries-author.test.ts tests/classify/lens-queries.test.ts` → 초록(기존 파일 무변 초록 = 동결 경계 준수). `npx tsc --noEmit` → 0. 무력화 2건: ① `decorate`의 `?? (s.arxivId != null ? byArxiv.get(s.arxivId) : undefined)`를 지우면 "서재 밖 논문 — …arxivId만 일치" 테스트만 빨강 ② `.having(...)` 줄을 지우면 authorList 두 테스트만 빨강(bob-two 포함) → 각각 복원 → `npx vitest run tests/classify/lens-queries-author.test.ts` 초록.

```
git add src/classify/lens-queries.ts tests/classify/lens-queries-author.test.ts
git commit -m "feat: T7-3 저자 렌즈 쿼리 — authorList(3편+·최신 llm 검토)·authorDetail(타임라인·공저자·서재 보유 렌더 조인·겹침·원장·실행 중 감지)"
```

- [ ] **Step 8: TopAuthorRow += slug·identityVerdict + /authors 목록 확장 — 실패 테스트 선작성**

`tests/graph/top-authors.test.ts` 말미(`:137` `});` 앞, 마지막 `it` 뒤)에 추가:

```ts
  // 저자 사이클 T7: 이름 링크가 /library?q=에서 /authors/[slug]로 바뀌며 행에 slug·정체성 배지 재료가 실린다.
  it("TopAuthorRow에 slug·identityVerdict가 저자 행 값으로 반환된다(미검증은 null)", async () => {
    const db = await createTestDb();
    const [p1] = await db.insert(papers).values({ title: "P1", status: "ready" }).returning();
    const [aA] = await db.insert(authors).values({ name: "Slugged", slug: "slugged", identityVerdict: "corrected" }).returning();
    await db.insert(paperAuthors).values({ paperId: p1.id, authorId: aA.id, position: 0 });
    const result = await topAuthors(db);
    expect(result.global[0].slug).toBe("slugged");
    expect(result.global[0].identityVerdict).toBe("corrected");
  });
```

`tests/home/author-blocks-render.test.tsx` **첫 절**(파일 신설 — 뒤 Step 12에서 절을 더 붙인다):

```tsx
/**
 * 저자 페이지 블록 컴포넌트 정적 렌더(저자 스펙 §9 8블록 중 순수 렌더 경계) — entity-lane-chips-render와 같은 기법
 * (renderToStaticMarkup + AppRouterContext 스텁). /authors/[slug]/page.tsx·/authors/page.tsx는 async 서버
 * 컴포넌트라 정적 렌더가 안 돼, 블록을 컴포넌트로 분리한 경계가 곧 테스트 경계다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { ReactElement } from "react";
import { ProfileAuthorTable } from "@/app/authors/profile-author-table";
import type { AuthorListItem } from "@/classify/lens-queries";

const routerStub = {
  push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {},
} as never;
function render(el: ReactElement) {
  return renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);
}
const at = new Date("2026-09-10T03:00:00Z");

describe("ProfileAuthorTable — /authors '프로필 저자(서재 3편+)' 표", () => {
  const row: AuthorListItem = {
    authorId: "00000000-0000-4000-8000-000000000001", slug: "ilya-sutskever", name: "Ilya Sutskever",
    libraryPaperCount: 8, hIndex: 74, identityVerdict: "confirmed", verifyAttempts: 0, lastReviewedAt: at, refreshRequestedAt: null,
  };
  it("이름 → /authors/<slug>?from=/authors · 편수·h·배지 '확인됨'·마지막 갱신 시각", () => {
    const html = render(<ProfileAuthorTable rows={[row]} />);
    expect(html).toContain(`href="/authors/ilya-sutskever?from=${encodeURIComponent("/authors")}"`);
    expect(html).toContain(">8<");
    expect(html).toContain(">74<");
    expect(html).toContain("확인됨");
    expect(html).not.toContain("갱신 요청됨");
  });
  it("미검증(null)은 '미검증' · 요청 중이면 '● 갱신 요청됨' 점 · attempts≥3이면 '3회 실패'", () => {
    const html = render(<ProfileAuthorTable rows={[{ ...row, identityVerdict: null, refreshRequestedAt: at, verifyAttempts: 3, lastReviewedAt: null }]} />);
    expect(html).toContain("미검증");
    expect(html).toContain("● 갱신 요청됨");
    expect(html).toContain("3회 실패");
  });
  it("0명이면 안내 한 줄만(표 없음)", () => {
    const html = render(<ProfileAuthorTable rows={[]} />);
    expect(html).toContain("아직 서재 3편+ 저자가 없습니다");
    expect(html).not.toContain("<table");
  });
});
```

실행: `npx vitest run tests/graph/top-authors.test.ts tests/home/author-blocks-render.test.tsx` → 빨강(slug 속성 없음·모듈 없음).

- [ ] **Step 9: top-authors·ProfileAuthorTable·/authors 페이지 구현**

`src/graph/top-authors.ts:4-11` 타입 교체:

```ts
export type TopAuthorRow = {
  authorId: string;
  slug: string; // 저자 사이클 T7 — 이름 링크 목적지 ENTITY_PAGE_HREF.author(slug)
  name: string;
  s2AuthorId: string | null;
  identityVerdict: (typeof authors.$inferSelect)["identityVerdict"]; // 정체성 배지(null = 미검증)
  papers: number;
  hIndex: number | null;
  citationCount: number | null;
};
```

`:67-77` toRow 교체:

```ts
  function toRow(authorId: string, paperCount: number): TopAuthorRow {
    const a = authorMap.get(authorId);
    return {
      authorId,
      slug: a?.slug ?? "",
      name: a?.name ?? "",
      s2AuthorId: a?.s2AuthorId ?? null,
      identityVerdict: a?.identityVerdict ?? null,
      papers: paperCount,
      hIndex: a?.hIndex ?? null,
      citationCount: a?.citationCount ?? null,
    };
  }
```

`src/app/authors/profile-author-table.tsx` 전문(신설):

```tsx
// /authors "프로필 저자(서재 3편+) N명" 표(저자 스펙 §9) — 페이지에서 분리한 순수 렌더 컴포넌트(렌더 테스트 경계).
// 첫 소진(30명×4회 수동 분할 — 스펙 §12)의 진행이 여기서 보인다: 배지(미검증→확인됨/교정됨/모호)·마지막 갱신·
// "● 갱신 요청됨" 점·"3회 실패". 행 문법은 위 Top 10 AuthorTable(page.tsx)과 같은 table 13px.

import Link from "next/link";
import type { AuthorListItem } from "@/classify/lens-queries";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { withFrom } from "@/app/nav-back";
import { fmtAbs } from "@/app/format-time";
import { identityBadge } from "@/app/authors/author-labels";

export function ProfileAuthorTable({ rows }: { rows: AuthorListItem[] }) {
  if (rows.length === 0) {
    return <p style={{ fontSize: 13, color: "var(--muted)", margin: 0 }}>아직 서재 3편+ 저자가 없습니다.</p>;
  }
  return (
    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
      <thead>
        <tr style={{ color: "var(--muted)", textAlign: "left", borderBottom: "1px solid var(--border)" }}>
          <th style={{ padding: "4px 8px" }}>이름</th>
          <th style={{ padding: "4px 8px", textAlign: "right" }}>편수</th>
          <th style={{ padding: "4px 8px", textAlign: "right" }}>h</th>
          <th style={{ padding: "4px 8px" }}>정체성</th>
          <th style={{ padding: "4px 8px" }}>마지막 갱신</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.authorId} style={{ borderBottom: "1px solid var(--border)" }}>
            <td style={{ padding: "4px 8px" }}>
              <Link href={withFrom(ENTITY_PAGE_HREF.author(r.slug), "/authors")} style={{ color: "var(--text)" }}>{r.name}</Link>
            </td>
            <td style={{ padding: "4px 8px", textAlign: "right" }}>{r.libraryPaperCount}</td>
            <td style={{ padding: "4px 8px", textAlign: "right", color: "var(--muted)" }}>{r.hIndex ?? "—"}</td>
            <td style={{ padding: "4px 8px", color: "var(--muted)" }}>
              {identityBadge(r.identityVerdict)}
              {r.verifyAttempts >= 3 && <span style={{ marginLeft: 6, color: "var(--err)" }}>3회 실패</span>}
            </td>
            <td style={{ padding: "4px 8px", color: "var(--muted)" }}>
              {r.lastReviewedAt ? fmtAbs(r.lastReviewedAt) : "—"}
              {r.refreshRequestedAt && <span style={{ marginLeft: 6, color: "var(--accent-teal)" }}>● 갱신 요청됨</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
```

`src/app/authors/page.tsx` 수정:
- `:2-9` import 블록에 추가:

```tsx
import { authorList } from "@/classify/lens-queries";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { withFrom } from "@/app/nav-back";
import { identityBadge } from "@/app/authors/author-labels";
import { ProfileAuthorTable } from "@/app/authors/profile-author-table";
```
(`backLabel, backLinkRedundant, backTarget` import는 유지 — `withFrom`을 같은 줄에 합쳐도 된다.)

- `:29-36`(이름 셀) 교체:

```tsx
            <td style={{ padding: "4px 8px" }}>
              {/* 저자 사이클 T7: 구 W1-A5 서재 검색(/library?q=) 탈출을 저자 상세(/authors/[slug])로 — 서재 검색
                  링크는 상세 헤더가 가진다. ?from=/authors로 백링크가 여기로 복귀(W2-1 규약). */}
              <Link href={withFrom(ENTITY_PAGE_HREF.author(row.slug), "/authors")} style={{ color: "var(--text)" }}>
                {row.name}
              </Link>
              {!row.s2AuthorId && (
                <span style={{ marginLeft: 6, fontSize: 11, color: "var(--muted)" }}>미정규화</span>
              )}
              {row.identityVerdict != null && (
                <span style={{ marginLeft: 6, fontSize: 11, color: "var(--muted)" }}>{identityBadge(row.identityVerdict)}</span>
              )}
            </td>
```

- `:56` 뒤에 `const profiles = await authorList(db);` 추가.
- `:77`(`</section>` — 전역 섹션 닫힘) 뒤에 새 섹션 삽입:

```tsx
      {/* 저자 사이클(스펙 §9): 서재 3편+ 저자 = 프로필 페이지 대상(AUTHOR_ENTITY_MIN_PAPERS). 첫 소진 진행이
          여기서 보인다 — 배지·마지막 갱신·요청 점. Top 10 표와 별도 섹션인 이유: 그 표는 편수 상위 10만이고
          이 표는 임계 이상 전원(110명)이라 질문이 다르다("누가 많이 썼나" vs "누구의 프로필이 있나"). */}
      <section style={{ marginBottom: "2rem" }}>
        <h2 style={{ fontSize: 16, marginBottom: 8 }}>프로필 저자(서재 3편+) {profiles.length}명</h2>
        <ProfileAuthorTable rows={profiles} />
      </section>
```

실행: `npx vitest run tests/graph/top-authors.test.ts tests/home/author-blocks-render.test.tsx` → 초록. `npx tsc --noEmit` → 0(harvest.ts:102 `topAuthors` 소비는 필드 추가라 무영향).

```
git add src/graph/top-authors.ts src/app/authors/profile-author-table.tsx src/app/authors/page.tsx tests/graph/top-authors.test.ts tests/home/author-blocks-render.test.tsx
git commit -m "feat: T7-4 /authors 확장 — Top 10 이름 링크를 /authors/[slug]로(TopAuthorRow +slug·identityVerdict)·프로필 저자(3편+) 표 신설"
```

- [ ] **Step 10: 클라 래퍼 + AuthorRefreshButton + 정체성 컨트롤 — 실패 테스트 선작성**

`tests/home/author-refresh-button-render.test.tsx` 전문:

```tsx
/**
 * AuthorRefreshButton(클라 컴포넌트) 정적 렌더 — 상태기 5상태 문구·버튼 노출 계약(스펙 §7·§9 ⑤).
 * useRouter를 쓰므로 AppRouterContext 스텁(entity-sections-view-render와 같은 기법). fetch는 호출되지 않는다
 * (렌더만 — 클릭 없음).
 *   ① 상태 문구가 그대로 선다(state.text) ② idle(canRequest)·done → "프로필 갱신 요청", failed → "다시 요청",
 *   requested → "요청 취소"만, running → 버튼 없음 ③ 예산 0 경고 ④ 잠긴 절 안내는 lockedSectionCount>0일 때만.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { AuthorRefreshButton } from "@/app/authors/author-refresh-button";
import { BUDGET_ZERO_WARNING, type AuthorRefreshState } from "@/app/authors/author-refresh-state";

const routerStub = {
  push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {},
} as never;
const id = "00000000-0000-4000-8000-000000000001";
const at = new Date("2026-09-10T03:00:00Z");
function render(state: AuthorRefreshState, lockedSectionCount = 0) {
  return renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <AuthorRefreshButton authorId={id} state={state} lockedSectionCount={lockedSectionCount} />
    </AppRouterContext.Provider>,
  );
}

describe("AuthorRefreshButton", () => {
  it("idle(요청 가능) — 문구 + '프로필 갱신 요청' 버튼", () => {
    const html = render({ state: "idle", text: "아직 프로필 없음", canRequest: true });
    expect(html).toContain("아직 프로필 없음");
    expect(html).toContain(">프로필 갱신 요청<");
    expect(html).not.toContain("요청 취소");
  });
  it("idle(최초 검증 전) — 버튼 없음·대기 안내", () => {
    const html = render({ state: "idle", text: "아직 프로필 없음 · 최초 검증 대기", canRequest: false });
    expect(html).not.toContain("<button");
    expect(html).toContain("최초 검증 대기");
  });
  it("requested — '요청 취소'만 + 예산 0 경고", () => {
    const html = render({ state: "requested", text: "갱신 요청됨 09-10 12:00 · 대기", requestedAt: at, warning: BUDGET_ZERO_WARNING });
    expect(html).toContain("갱신 요청됨 09-10 12:00 · 대기");
    expect(html).toContain(">요청 취소<");
    expect(html).not.toContain("프로필 갱신 요청");
    expect(html).toContain(BUDGET_ZERO_WARNING);
  });
  it("running — 버튼 없음", () => {
    const html = render({ state: "running", text: "실행 중" });
    expect(html).toContain("실행 중");
    expect(html).not.toContain("<button");
  });
  it("failed — '다시 요청' 버튼", () => {
    const html = render({ state: "failed", text: "3회 실패 — 다시 요청" });
    expect(html).toContain(">다시 요청<");
  });
  it("done — 문구 + 요청 버튼 · 잠긴 절 안내는 lockedSectionCount>0일 때만", () => {
    const state: AuthorRefreshState = { state: "done", text: "마지막 프로필 갱신 09-10 12:00", reason: "신규 3편", canRequest: true };
    expect(render(state)).not.toContain("잠긴 절");
    const locked = render(state, 1);
    expect(locked).toContain("잠긴 절 1개는 갱신되지 않습니다");
    expect(locked).toContain(">프로필 갱신 요청<");
    expect(locked).toContain("npm run notes:run -- --pass v --verify-limit 1");
  });
});
```

실행: `npx vitest run tests/home/author-refresh-button-render.test.tsx` → 빨강(모듈 없음).

- [ ] **Step 11: author-client.ts · AuthorRefreshButton · author-identity-controls.tsx 구현**

`src/app/authors/author-client.ts` 전문:

```ts
/**
 * 저자 API 4종(+취소)의 클라 래퍼 — **직렬화를 타입이 있는 자리에 가둔다**(entity-sections-client.ts·
 * notes/policy-client.ts 선례). 컴포넌트가 fetch·JSON.stringify를 직접 쓰지 않는다.
 * 반환은 throw가 아니라 { ok:false, error } — 버튼 옆 인라인 문구로 보여야 해서(래퍼 계약).
 * DB를 import하지 않는다(클라 번들). 엔드포인트는 T6 `src/app/api/authors/[id]/{refresh,identity,identity-revert,reverify}`.
 */
export type AuthorClientResult<T> = { ok: true; data: T } | { ok: false; error: string };
/** T6 requestProfileRefresh ok 응답 형상. warning은 정책 verifyLimitPerRun 0일 때만 온다. */
export type RefreshOk = { ok: true; policyVerifyLimit: number; warning?: string };

const JSON_HEADERS = { "Content-Type": "application/json" };

async function call<T>(url: string, method: "POST" | "DELETE", body?: Record<string, unknown>): Promise<AuthorClientResult<T>> {
  try {
    const res = await fetch(url, { method, headers: JSON_HEADERS, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) return { ok: false, error: data.error ?? `요청 실패 (HTTP ${res.status})` };
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** 프로필 갱신 요청(§7) — 플래그+runNowRequested. 본문 없음. */
export function requestAuthorRefresh(authorId: string): Promise<AuthorClientResult<RefreshOk>> {
  return call<RefreshOk>(`/api/authors/${authorId}/refresh`, "POST");
}
/** 요청 취소(§7 requested 상태의 "요청 취소" = profile_refresh_requested_at null). DELETE 같은 경로. */
export function cancelAuthorRefresh(authorId: string): Promise<AuthorClientResult<{ ok: true }>> {
  return call(`/api/authors/${authorId}/refresh`, "DELETE");
}
/** 수동 S2 id 지정(§5.3) — { action:'setS2', s2AuthorId }. */
export function setAuthorS2Id(authorId: string, s2AuthorId: string): Promise<AuthorClientResult<{ ok: true }>> {
  return call(`/api/authors/${authorId}/identity`, "POST", { action: "setS2", s2AuthorId });
}
/** 원장 행 단위 되돌리기(§5.3) — { revisionId }. */
export function revertAuthorIdentity(authorId: string, revisionId: string): Promise<AuthorClientResult<{ ok: true }>> {
  return call(`/api/authors/${authorId}/identity-revert`, "POST", { revisionId });
}
/** 정체성 재검증(§5.3) — identity_checked_at null + runNowRequested. */
export function reverifyAuthor(authorId: string): Promise<AuthorClientResult<{ ok: true }>> {
  return call(`/api/authors/${authorId}/reverify`, "POST");
}
```

`src/app/authors/author-refresh-button.tsx` 전문:

```tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { cancelAuthorRefresh, requestAuthorRefresh } from "@/app/authors/author-client";
import { RUNNER_TIMING_NOTE, type AuthorRefreshState } from "@/app/authors/author-refresh-state";

// 프로필 갱신 블록(저자 스펙 §7·§9 ⑤) — F-2 플래그 관례: 웹은 DB 플래그(profile_refresh_requested_at)와
// runNowRequested만 세우고 CLI 러너(60분 틱)가 읽어 처리한다. "즉시"는 없다 — 문구가 정직하게 말한다.
// 상태 판정은 서버(page.tsx → authorRefreshState 순수 함수)가 하고 이 컴포넌트는 표시·버튼만 — 상태기 테스트와
// 렌더 테스트가 각각 닫힌다. 성공 시 router.refresh()(section-editor.tsx 관례 — force-dynamic 재조회로
// 상태기가 requested로 넘어간다).

export function AuthorRefreshButton(props: { authorId: string; state: AuthorRefreshState; lockedSectionCount: number }) {
  const { authorId, state, lockedSectionCount } = props;
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function request() {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    const r = await requestAuthorRefresh(authorId);
    setBusy(false);
    if (!r.ok) { setMsg(r.error); return; }
    setMsg(r.data.warning ?? `요청했습니다 — ${RUNNER_TIMING_NOTE}`);
    router.refresh();
  }

  async function cancel() {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    const r = await cancelAuthorRefresh(authorId);
    setBusy(false);
    if (!r.ok) { setMsg(r.error); return; }
    setMsg("요청을 취소했습니다.");
    router.refresh();
  }

  const showRequest = state.state === "idle" ? state.canRequest : state.state === "done" || state.state === "failed";
  const btn: React.CSSProperties = {
    fontSize: 12, padding: "0.25rem 0.8rem", borderRadius: 6, border: "1px solid var(--accent-teal)",
    background: "var(--surface)", color: "var(--accent-teal)", cursor: busy ? "default" : "pointer", fontWeight: 600,
  };
  const btnMuted: React.CSSProperties = { ...btn, border: "1px solid var(--border)", color: "var(--muted)", fontWeight: 400 };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, maxWidth: 760 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span data-refresh-state={state.state} style={{ fontSize: 13, color: "var(--text)" }}>{state.text}</span>
        {state.state === "requested" && state.warning && (
          <span style={{ fontSize: 12, color: "var(--accent-gold)" }}>{state.warning}</span>
        )}
        {showRequest && (
          <button onClick={request} disabled={busy} title={RUNNER_TIMING_NOTE} style={btn}>
            {state.state === "failed" ? "다시 요청" : "프로필 갱신 요청"}
          </button>
        )}
        {state.state === "requested" && (
          <button onClick={cancel} disabled={busy} style={btnMuted}>요청 취소</button>
        )}
        {state.state === "idle" && !state.canRequest && (
          <span style={{ fontSize: 12, color: "var(--muted)" }}>검증기가 정체성을 확인한 뒤 갱신할 수 있습니다</span>
        )}
      </div>
      {/* 결정 8: 잠긴 절은 버튼을 막지 않고 갱신에서 자동 스킵(applySectionProposals skippedLocked) — links·소속은 갱신. */}
      {lockedSectionCount > 0 && (
        <span style={{ fontSize: 12, color: "var(--muted)" }}>잠긴 절 {lockedSectionCount}개는 갱신되지 않습니다(links·소속은 갱신)</span>
      )}
      <span style={{ fontSize: 11, color: "var(--muted)" }}>
        {RUNNER_TIMING_NOTE}. 즉시 원하면 <code>npm run notes:run -- --pass v --verify-limit 1</code>
      </span>
      {msg && <span style={{ fontSize: 12, color: "var(--muted)" }}>{msg}</span>}
    </div>
  );
}
```

`src/app/authors/author-identity-controls.tsx` 전문(정체성 블록 ⑧의 클라 조각 3개 — 서버 블록이 자리마다 심는다):

```tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { reverifyAuthor, revertAuthorIdentity, setAuthorS2Id } from "@/app/authors/author-client";

// 정체성 블록의 사용자 경로 3종(저자 스펙 §5.3 actor user) — 수동 S2 id 지정 · 원장 행 되돌리기 · 재검증.
// 서버 블록(author-identity-block.tsx)이 노출 조건을 판정하고(되돌림 배지·attempts≥3 등) 여기는 호출·인라인
// 오류·router.refresh만 갖는다(section-editor.tsx 관례). 되돌리기·재검증은 window.confirm 1회 — 원장 행이
// 남는 사용자 명시 행위다.

const smallBtn: React.CSSProperties = {
  fontSize: 12, padding: "0.1rem 0.45rem", borderRadius: 6, border: "1px solid var(--border)",
  background: "var(--surface)", color: "var(--muted)", cursor: "pointer",
};

export function AuthorS2IdForm(props: { authorId: string; currentS2Id: string | null }) {
  const { authorId, currentS2Id } = props;
  const router = useRouter();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    const v = value.trim();
    if (busy || v === "" || v === currentS2Id) return;
    setBusy(true);
    setError(null);
    const r = await setAuthorS2Id(authorId, v);
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setValue("");
    router.refresh();
  }

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="S2 author id 수동 지정"
        style={{ padding: "0.2rem 0.4rem", fontSize: 12, background: "var(--bg, #0d1220)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)", width: 160 }}
      />
      <button onClick={submit} disabled={busy || value.trim() === ""} style={smallBtn}>지정</button>
      {error && <span style={{ fontSize: 12, color: "var(--err)" }}>{error}</span>}
    </span>
  );
}

export function AuthorRevertButton(props: { authorId: string; revisionId: string }) {
  const { authorId, revisionId } = props;
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function revert() {
    if (busy) return;
    if (!window.confirm("이 판정을 되돌릴까요? 정체성·링크·소속이 이전 값으로 복원되고, 교정 되돌리기는 지표·스냅샷을 비워 재수확을 예약합니다.")) return;
    setBusy(true);
    setError(null);
    const r = await revertAuthorIdentity(authorId, revisionId);
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    router.refresh();
  }

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <button onClick={revert} disabled={busy} style={smallBtn}>되돌리기</button>
      {error && <span style={{ fontSize: 12, color: "var(--err)" }}>{error}</span>}
    </span>
  );
}

export function AuthorReverifyButton(props: { authorId: string; snapshotPresent: boolean }) {
  const { authorId, snapshotPresent } = props;
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function reverify() {
    if (busy) return;
    if (!window.confirm("정체성을 다시 검증할까요? 최초 검증 큐에 다시 들어가고 다음 러너 회차에서 처리됩니다.")) return;
    setBusy(true);
    setMsg(null);
    const r = await reverifyAuthor(authorId);
    setBusy(false);
    if (!r.ok) { setMsg(r.error); return; }
    // §5.3: correct 되돌리기 직후처럼 스냅샷이 null이면 최초 버킷 술어가 스냅샷을 요구해 다음 주간 수확 뒤에 선정된다.
    setMsg(snapshotPresent ? "재검증을 요청했습니다 — 다음 러너 회차에 처리됩니다" : "재검증을 요청했습니다 — 재수확 대기(다음 주간 수확 또는 /api/harvest {authors:true} 뒤 선정)");
    router.refresh();
  }

  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      <button onClick={reverify} disabled={busy} style={smallBtn}>정체성 재검증</button>
      {msg && <span style={{ fontSize: 12, color: "var(--muted)" }}>{msg}</span>}
    </span>
  );
}
```

실행: `npx vitest run tests/home/author-refresh-button-render.test.tsx` → 초록. 무력화: `showRequest` 계산에서 `state.state === "failed"`를 지우면 "failed — '다시 요청' 버튼" 테스트만 빨강 → 복원.

```
git add src/app/authors/author-client.ts src/app/authors/author-refresh-button.tsx src/app/authors/author-identity-controls.tsx tests/home/author-refresh-button-render.test.tsx
git commit -m "feat: T7-5 AuthorRefreshButton(상태기 5상태 표시·요청/취소 — F-2 플래그 관례)·정체성 컨트롤 3종·저자 API 클라 래퍼"
```

- [ ] **Step 12: 페이지 블록 5종(헤더·프로필·타임라인·서재 밖 표·정체성 블록) — 실패 테스트 추가**

`tests/home/author-blocks-render.test.tsx`의 import 블록에 추가:

```tsx
import { AuthorHeader } from "@/app/authors/author-header";
import { AuthorProfileSection } from "@/app/authors/author-profile-section";
import { AuthorLibraryTimeline } from "@/app/authors/author-library-timeline";
import { AuthorOutsideTables } from "@/app/authors/author-outside-tables";
import { AuthorIdentityBlock } from "@/app/authors/author-identity-block";
import type { AuthorDetail } from "@/classify/lens-queries";
```

파일 말미에 추가:

```tsx
// ── 상세 블록 픽스처 — authorDetail 반환 형상 그대로(테스트가 타입을 강제한다: 필드가 늘면 여기가 tsc에서 깨진다).
const detail: AuthorDetail = {
  authorId: "00000000-0000-4000-8000-000000000001", slug: "ilya-sutskever", name: "Ilya Sutskever", aliases: ["I. Sutskever"],
  s2AuthorId: "1701686", s2IdAliases: ["999"], hIndex: 74, paperCount: 120, citationCount: 300000, authorFetchedAt: at,
  s2Affiliations: ["OpenAI"], s2Homepage: null, currentAffiliation: "SSI", latestPaperAffiliation: "Google Brain",
  links: null, identityVerdict: "confirmed", identityCheckedAt: at, verifyAttempts: 0, profileRefreshRequestedAt: null,
  profileSnapshot: {
    fetchedAt: "2026-09-07T03:00:00.000Z", hIndex: 74, paperCount: 120, citationCount: 300000, truncated: false,
    topCited: [{ s2Id: "s2-attn", arxivId: "1706.03762", title: "Attention Is All You Need", year: 2017, venue: "NeurIPS", citationCount: 100000 }],
    recent: [{ s2Id: "s2-new", arxivId: null, title: "Brand New", year: 2026, venue: null, citationCount: 3 }],
  },
  profileSnapshotAtRefresh: null,
  description: { text: null, source: null }, sections: {},
  libraryPapers: [
    { id: "00000000-0000-4000-8000-000000000010", title: "Attention Is All You Need", year: "2017", position: 2, authorCount: 3, affiliation: "Google Brain",
      coauthors: [{ authorId: "c", slug: "carol-co", name: "Carol Co" }] },
    { id: "00000000-0000-4000-8000-000000000011", title: "Solo", year: null, position: 0, authorCount: 1, affiliation: null, coauthors: [] },
  ],
  outside: {
    topCited: [{ s2Id: "s2-attn", arxivId: "1706.03762", title: "Attention Is All You Need", year: 2017, venue: "NeurIPS", citationCount: 100000, inLibraryPaperId: "00000000-0000-4000-8000-000000000010", inTopCited: true, inRecent: true }],
    recent: [{ s2Id: "s2-new", arxivId: null, title: "Brand New", year: 2026, venue: null, citationCount: 3, inLibraryPaperId: null, inTopCited: false, inRecent: true }],
  },
  overlap: { k: 1, n: 2, undecidable: false },
  identityRevisions: [],
  runnerActiveSinceRequest: false,
};
const backPath = "/authors/ilya-sutskever";

describe("AuthorHeader — ①", () => {
  it("이름·별칭·지표 3·S2 앵커·배지·3층 소속·서재 검색 링크", () => {
    const html = render(<AuthorHeader detail={detail} latestReason="첫 검증" />);
    expect(html).toContain("Ilya Sutskever");
    expect(html).toContain("I. Sutskever");
    expect(html).toContain("h 74");
    expect(html).toContain("논문 120");
    expect(html).toContain("인용 300,000");
    expect(html).toContain('href="https://www.semanticscholar.org/author/1701686"');
    expect(html).toContain('title="첫 검증"');
    expect(html).toContain("확인됨");
    expect(html).toContain("LLM: SSI");
    expect(html).toContain("S2: OpenAI");
    expect(html).toContain("논문: Google Brain");
    expect(html).toContain(`href="/library?q=${encodeURIComponent("Ilya Sutskever")}"`);
    expect(html).not.toContain("재수확 대기");
  });
  it("교정 후 미수확(authorFetchedAt null ∧ corrected) → '재수확 대기' · attempts≥3(요청 없음) → 자동 실패 배지", () => {
    const html = render(<AuthorHeader detail={{ ...detail, identityVerdict: "corrected", authorFetchedAt: null, hIndex: null, verifyAttempts: 3 }} latestReason={null} />);
    expect(html).toContain("재수확 대기");
    expect(html).toContain("자동 처리 3회 실패");
  });
});

describe("AuthorProfileSection — ③", () => {
  it("definition 있으면 마크다운 + 출처 배지 '정리됨'", () => {
    const html = render(<AuthorProfileSection detail={{ ...detail, description: { text: "OpenAI **공동창업자**.", source: "curated" } }} />);
    expect(html).toContain("<strong>공동창업자</strong>");
    expect(html).toContain("정리됨");
  });
  it("없으면 verdict별 문구 — ambiguous/corrected/그 외", () => {
    expect(render(<AuthorProfileSection detail={{ ...detail, identityVerdict: "ambiguous" }} />)).toContain("정체성 미확정 — 프로필 생략");
    expect(render(<AuthorProfileSection detail={{ ...detail, identityVerdict: "corrected" }} />)).toContain("교정됨 — 다음 주간 수확 후 자동 작성");
    expect(render(<AuthorProfileSection detail={detail} />)).toContain("아직 프로필이 없습니다");
  });
});

describe("AuthorLibraryTimeline — ⑥", () => {
  it("연도·제목(withFrom 허브 링크)·순번 라벨·소속·공저자 칩(/authors/<slug>?from=)", () => {
    const html = render(<AuthorLibraryTimeline papers={detail.libraryPapers} backPath={backPath} />);
    expect(html).toContain(`href="/papers/00000000-0000-4000-8000-000000000010?from=${encodeURIComponent(backPath)}"`);
    expect(html).toContain("말미"); // position 2 of 3
    expect(html).toContain("1저자"); // Solo
    expect(html).toContain("Google Brain");
    expect(html).toContain(`href="/authors/carol-co?from=${encodeURIComponent(backPath)}"`);
    expect(html).toContain("Carol Co");
  });
  it("0편이면 안내 한 줄", () => {
    expect(render(<AuthorLibraryTimeline papers={[]} backPath={backPath} />)).toContain("아직 서재에 이 저자의 논문이 없습니다");
  });
});

describe("AuthorOutsideTables — ⑦", () => {
  it("두 표·제목 새 탭(arXiv 우선)·서재 보유 링크(withFrom)·양쪽 마커·캡션 fetchedAt", () => {
    const html = render(<AuthorOutsideTables outside={detail.outside} snapshot={detail.profileSnapshot} backPath={backPath} />);
    expect(html).toContain("인용 상위 10");
    expect(html).toContain("최근 2년");
    expect(html).toContain('href="https://arxiv.org/abs/1706.03762"');
    expect(html).toContain('href="https://www.semanticscholar.org/paper/s2-new"');
    expect(html).toContain(`href="/papers/00000000-0000-4000-8000-000000000010?from=${encodeURIComponent(backPath)}"`);
    expect(html).toContain("상위·최근");
    expect(html).toContain("서재 밖 인용 상위 미보유 0편");
    expect(html).toContain("2026-09-07");
    expect(html).not.toContain("잘려");
  });
  it("truncated면 절단 안내 · 스냅샷 없으면 안내 한 줄만", () => {
    const trunc = render(<AuthorOutsideTables outside={detail.outside} snapshot={{ ...detail.profileSnapshot!, truncated: true }} backPath={backPath} />);
    expect(trunc).toContain("1,000편에서 잘려");
    const none = render(<AuthorOutsideTables outside={null} snapshot={null} backPath={backPath} />);
    expect(none).toContain("서재 밖 논문 스냅샷이 아직 없습니다");
    expect(none).not.toContain("<table");
  });
});

describe("AuthorIdentityBlock — ⑧", () => {
  const rev = (over: Partial<AuthorDetail["identityRevisions"][number]>): AuthorDetail["identityRevisions"][number] => ({
    id: "00000000-0000-4000-8000-0000000000a1", authorId: detail.authorId, action: "verify", verdict: "confirmed",
    before: { s2AuthorId: "1", s2IdAliases: [], name: "I. Sutskever", aliases: [], currentAffiliation: null, links: null },
    after: { s2AuthorId: "1", s2IdAliases: [], name: "Ilya Sutskever", aliases: ["I. Sutskever"], currentAffiliation: null, links: null },
    reason: "성 일치 정규화", evidence: null, actor: "llm", revertedById: null, createdAt: at, ...over,
  });
  it("S2 id·alias id·겹침 k/N·수동 지정 폼·이력 행(action 라벨·before→after 요약·reason·actor)·[되돌리기]", () => {
    const html = render(<AuthorIdentityBlock detail={{ ...detail, identityRevisions: [rev({})] }} />);
    expect(html).toContain("1701686");
    expect(html).toContain("999");
    expect(html).toContain("겹침 1/2");
    expect(html).toContain('placeholder="S2 author id 수동 지정"');
    expect(html).toContain(">검증<");
    expect(html).toContain("이름 I. Sutskever→Ilya Sutskever");
    expect(html).toContain("성 일치 정규화");
    expect(html).toContain(">되돌리기<");
    expect(html).not.toContain("정체성 재검증"); // confirmed·attempts 0 → 재검증 버튼 없음
  });
  it("reverted_by_id ≠ null → '되돌림' 배지 + 버튼 숨김 · user 행·revert 행도 버튼 없음", () => {
    const html = render(<AuthorIdentityBlock detail={{ ...detail, identityRevisions: [
      rev({ revertedById: "00000000-0000-4000-8000-0000000000a2" }),
      rev({ id: "00000000-0000-4000-8000-0000000000a2", action: "revert", actor: "user", reason: "사용자 되돌리기 #a1" }),
    ] }} />);
    expect(html).toContain("되돌림");
    expect(html).not.toContain(">되돌리기<");
  });
  it("재검증 버튼은 ambiguous·reverted·attempts≥3에서만 · 겹침 판정 불가(절단)", () => {
    expect(render(<AuthorIdentityBlock detail={{ ...detail, identityVerdict: "ambiguous" }} />)).toContain("정체성 재검증");
    expect(render(<AuthorIdentityBlock detail={{ ...detail, identityVerdict: "reverted" }} />)).toContain("정체성 재검증");
    expect(render(<AuthorIdentityBlock detail={{ ...detail, verifyAttempts: 3 }} />)).toContain("정체성 재검증");
    expect(render(<AuthorIdentityBlock detail={{ ...detail, overlap: { k: 0, n: 2, undecidable: true } }} />)).toContain("판정 불가(절단)");
  });
});
```

실행: `npx vitest run tests/home/author-blocks-render.test.tsx` → 빨강(모듈 없음 5개).

- [ ] **Step 13: 블록 5종 구현**

`src/app/authors/author-header.tsx` 전문:

```tsx
// 저자 헤더 ①(저자 스펙 §9) — name·aliases·지표 3·S2 앵커(결정론 조립)·정체성 배지(최신 원장 사유 툴팁)·
// **현 소속 3층 병기**(LLM current_affiliation / S2 s2_affiliations / 최신 논문 paper_authors.affiliation —
// 기관 사이클 씨앗: 다음 사이클이 이 3층을 기관 엔티티로 승격한다, 결정 1)·서재 검색 링크(구 W1-A5 탈출).
// 순수 렌더 — 페이지가 detail·latestReason을 읽어 내려준다.

import Link from "next/link";
import type { AuthorDetail } from "@/classify/lens-queries";
import { fmtAbs } from "@/app/format-time";
import { AUTO_FAILED_BADGE, identityBadge, s2AuthorUrl } from "@/app/authors/author-labels";

export function AuthorHeader(props: { detail: AuthorDetail; latestReason: string | null }) {
  const { detail: d, latestReason } = props;
  const muted: React.CSSProperties = { fontSize: 13, color: "var(--muted)" };
  // 교정·되돌리기는 C 컬럼(지표·스냅샷)을 null로만 만든다(스펙 §5.1) — 그 뒤 주간 수확 전까지 "재수확 대기".
  const awaitingHarvest = d.authorFetchedAt == null && (d.identityVerdict === "corrected" || d.identityVerdict === "reverted");
  const autoFailed = d.verifyAttempts >= 3 && d.profileRefreshRequestedAt == null;
  return (
    <div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <h1 style={{ margin: 0, fontSize: 17 }}>{d.name}</h1>
        {d.aliases.length > 0 && <span style={muted}>{d.aliases.join(" · ")}</span>}
        <span style={muted}>· 서재 {d.libraryPapers.length}편</span>
        <span style={{ ...muted, fontSize: 11, border: "1px solid var(--border)", borderRadius: 999, padding: "1px 8px" }} title={latestReason ?? undefined}>
          {identityBadge(d.identityVerdict)}
        </span>
        {autoFailed && <span style={{ fontSize: 11, color: "var(--err)" }}>{AUTO_FAILED_BADGE}</span>}
      </div>
      <div style={{ ...muted, marginTop: 6, display: "flex", gap: 12, flexWrap: "wrap" }}>
        {awaitingHarvest ? (
          <span>지표 재수확 대기(다음 주간 authors 스텝)</span>
        ) : (
          <>
            <span>h {d.hIndex ?? "—"}</span>
            <span>논문 {d.paperCount ?? "—"}</span>
            <span>인용 {d.citationCount != null ? d.citationCount.toLocaleString() : "—"}</span>
            {d.authorFetchedAt && <span>· 수확 {fmtAbs(d.authorFetchedAt)}</span>}
          </>
        )}
        {d.s2AuthorId && (
          <a href={s2AuthorUrl(d.s2AuthorId)} target="_blank" rel="noopener noreferrer" style={{ color: "var(--link)", textDecoration: "none" }}>S2 프로필 ↗</a>
        )}
        <Link href={`/library?q=${encodeURIComponent(d.name)}`} style={{ color: "var(--link)", textDecoration: "none" }}>서재에서 검색</Link>
      </div>
      {/* 3층 병기 — 어느 층도 없으면 줄 자체 생략. 라벨이 출처(provenance)다: 화면이 셋을 합쳐 하나로 말하지 않는다. */}
      {(d.currentAffiliation || d.s2Affiliations.length > 0 || d.latestPaperAffiliation) && (
        <div style={{ ...muted, marginTop: 4, display: "flex", gap: 12, flexWrap: "wrap" }}>
          <span>소속</span>
          {d.currentAffiliation && <span>LLM: {d.currentAffiliation}</span>}
          {d.s2Affiliations.length > 0 && <span>S2: {d.s2Affiliations.join(" · ")}</span>}
          {d.latestPaperAffiliation && <span>논문: {d.latestPaperAffiliation}</span>}
        </div>
      )}
    </div>
  );
}
```

`src/app/authors/author-profile-section.tsx` 전문:

```tsx
// "누구인가" ③(저자 스펙 §9) — definition 절(ENTITY_MARKDOWN.author = ConceptMarkdown) + 출처 배지. 없으면
// verdict별 문구: ambiguous(정체성 미확정 — 절 미저장이 계약 §5.1) · corrected(교정 회차는 절을 쓰지 않는다 —
// 버킷 2가 스냅샷 후 첫 프로필을 자동 작성) · 그 외 "아직 프로필이 없습니다". 벤치마크 상세 정의 블록 동형.

import type { AuthorDetail } from "@/classify/lens-queries";
import { descriptionSourceLabel } from "@/classify/entity-description";
import { ENTITY_MARKDOWN } from "@/app/entity-kind-ui";

export function AuthorProfileSection({ detail: d }: { detail: AuthorDetail }) {
  const Markdown = ENTITY_MARKDOWN.author;
  const sourceLabel = descriptionSourceLabel(d.description.source);
  if (d.description.text) {
    return (
      <div style={{ marginTop: 16, maxWidth: 760 }}>
        {sourceLabel && <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 6 }}>{sourceLabel}</div>}
        <Markdown content={d.description.text} />
      </div>
    );
  }
  const text = d.identityVerdict === "ambiguous"
    ? "정체성 미확정 — 프로필 생략"
    : d.identityVerdict === "corrected"
      ? "교정됨 — 다음 주간 수확 후 자동 작성"
      : "아직 프로필이 없습니다.";
  return <p style={{ fontSize: 14, color: "var(--muted)", marginTop: 16 }}>{text}</p>;
}
```

`src/app/authors/author-library-timeline.tsx` 전문:

```tsx
// 서재 논문 궤적 ⑥(저자 스펙 §9) — 연도순 타임라인(벤치마크 사용 타임라인 행 문법) + 저자 순번(1저자/말미/공저)·
// paper_authors.affiliation(기관 씨앗 3층)·서재 공저자 칩(→ /authors/[slug], withFrom backPath).

import Link from "next/link";
import type { AuthorLibraryPaperRow } from "@/classify/lens-queries";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { withFrom } from "@/app/nav-back";
import { authorPositionLabel } from "@/app/authors/author-labels";

export function AuthorLibraryTimeline(props: { papers: AuthorLibraryPaperRow[]; backPath: string }) {
  const { papers, backPath } = props;
  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={{ fontSize: 14, color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>서재 논문 궤적</h2>
      {papers.length === 0 ? (
        <p style={{ fontSize: 13, color: "var(--muted)", margin: 0 }}>아직 서재에 이 저자의 논문이 없습니다.</p>
      ) : (
        papers.map((p) => (
          <div key={p.id} style={{ display: "flex", alignItems: "baseline", gap: 10, padding: "0.45rem 0.4rem", borderBottom: "1px solid var(--border)", minWidth: 0, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12, color: "var(--muted)", flex: "0 0 auto", width: 40 }}>{p.year ?? "—"}</span>
            <Link href={withFrom(`/papers/${p.id}`, backPath)} title={p.title ?? undefined} style={{ fontSize: 14, color: "var(--text)", textDecoration: "none", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", flex: 1, minWidth: 0 }}>
              {p.title ?? "(제목 인식 중)"}
            </Link>
            <span style={{ fontSize: 11, color: "var(--muted)", flex: "0 0 auto" }}>{authorPositionLabel(p.position, p.authorCount)}</span>
            {p.affiliation && <span style={{ fontSize: 11, color: "var(--muted)", flex: "0 0 auto" }}>{p.affiliation}</span>}
            {p.coauthors.length > 0 && (
              <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap", flex: "0 0 auto" }}>
                {p.coauthors.map((c) => (
                  <Link key={c.authorId} href={withFrom(ENTITY_PAGE_HREF.author(c.slug), backPath)} style={{ fontSize: 11, color: "var(--link)", border: "1px dashed var(--border)", borderRadius: 999, padding: "1px 8px", textDecoration: "none", whiteSpace: "nowrap" }}>
                    {c.name}
                  </Link>
                ))}
              </span>
            )}
          </div>
        ))
      )}
    </section>
  );
}
```

`src/app/authors/author-outside-tables.tsx` 전문:

```tsx
// 서재 밖 논문 표 2개 ⑦(저자 스펙 §9 · 결정 4 — 인용 상위 10 / 최근 2년 **두 표 분리**, 겹침은 양쪽 표시 + 마커).
// "서재 보유"는 저장하지 않는다 — authorDetail이 렌더 시 inArray 조인한 inLibraryPaperId를 링크로 세운다(페이지 = 뷰).
// "서재 밖 인용 상위 미보유 N편"은 문구뿐(자동 인제스트 없음 — §14 범위 밖). 캡션에 fetchedAt·truncated 안내.

import Link from "next/link";
import type { AuthorProfileSnapshot } from "@/db/schema";
import type { AuthorDetail, AuthorOutsidePaperRow } from "@/classify/lens-queries";
import { withFrom } from "@/app/nav-back";
import { snapPaperUrl } from "@/app/authors/author-labels";

function OutsideTable(props: { title: string; rows: AuthorOutsidePaperRow[]; backPath: string }) {
  const { title, rows, backPath } = props;
  const th: React.CSSProperties = { padding: "4px 8px" };
  const td: React.CSSProperties = { padding: "4px 8px", verticalAlign: "top" };
  return (
    <div style={{ marginTop: 10 }}>
      <h3 style={{ fontSize: 13, color: "var(--muted)", margin: "0 0 6px" }}>{title} · {rows.length}편</h3>
      {rows.length === 0 ? (
        <p style={{ fontSize: 12, color: "var(--muted)", margin: 0 }}>없음</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
            <thead>
              <tr style={{ color: "var(--muted)", textAlign: "left", borderBottom: "1px solid var(--border)" }}>
                <th style={th}>제목</th><th style={th}>연도</th><th style={th}>venue</th>
                <th style={{ ...th, textAlign: "right" }}>인용</th><th style={th}>서재 보유</th><th style={th}></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.s2Id} style={{ borderBottom: "1px solid var(--border)" }}>
                  <td style={td}>
                    <a href={snapPaperUrl(r)} target="_blank" rel="noopener noreferrer" style={{ color: "var(--link)", textDecoration: "none" }}>{r.title}</a>
                  </td>
                  <td style={{ ...td, color: "var(--muted)" }}>{r.year ?? "—"}</td>
                  <td style={{ ...td, color: "var(--muted)" }}>{r.venue ?? "—"}</td>
                  <td style={{ ...td, textAlign: "right", color: "var(--muted)" }}>{r.citationCount != null ? r.citationCount.toLocaleString() : "—"}</td>
                  <td style={td}>
                    {r.inLibraryPaperId ? (
                      <Link href={withFrom(`/papers/${r.inLibraryPaperId}`, backPath)} style={{ color: "var(--link)", textDecoration: "none" }}>보유</Link>
                    ) : (
                      <span style={{ color: "var(--muted)" }}>—</span>
                    )}
                  </td>
                  <td style={{ ...td, color: "var(--muted)", whiteSpace: "nowrap" }}>{r.inTopCited && r.inRecent ? "상위·최근" : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function AuthorOutsideTables(props: { outside: AuthorDetail["outside"]; snapshot: AuthorProfileSnapshot | null; backPath: string }) {
  const { outside, snapshot, backPath } = props;
  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={{ fontSize: 14, color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>서재 밖 논문</h2>
      {outside == null || snapshot == null ? (
        <p style={{ fontSize: 13, color: "var(--muted)", margin: 0 }}>서재 밖 논문 스냅샷이 아직 없습니다 — 다음 주간 수확(authors 스텝) 뒤에 채워집니다.</p>
      ) : (
        <>
          <OutsideTable title="인용 상위 10" rows={outside.topCited} backPath={backPath} />
          <OutsideTable title="최근 2년" rows={outside.recent} backPath={backPath} />
          <p style={{ fontSize: 11, color: "var(--muted)", marginTop: 8 }}>
            S2 스냅샷 {snapshot.fetchedAt.slice(0, 10)} 기준 · 서재 밖 인용 상위 미보유 {outside.topCited.filter((r) => r.inLibraryPaperId == null).length}편(자동 수집 없음)
            {snapshot.truncated && " · S2 응답이 1,000편에서 잘려 목록·겹침 판정이 불완전합니다"}
          </p>
        </>
      )}
    </section>
  );
}
```

`src/app/authors/author-identity-block.tsx` 전문:

```tsx
// 정체성 블록 ⑧(저자 스펙 §9 · §5.3) — 접이식: S2 id·alias id·겹침 k/N·수동 S2 id 지정 폼·정체성 이력(원장
// 최신순: 시각·action 라벨·before→after 요약·reason·actor·[되돌리기])·"정체성 재검증" 버튼.
//   • [되돌리기] 노출 = actor llm ∧ action ∈ {verify, correct, profile_set} ∧ reverted_by_id null(§5.3 대상 행 술어와 동일).
//   • reverted_by_id ≠ null → "되돌림" 배지·버튼 숨김.
//   • 재검증 버튼 = ambiguous·reverted·attempts ≥ 3(사용자 명시 행위 — 그 밖엔 자동 재교정 루프 차단이 우선).
// 서버 순수 렌더 + 클라 조각 3종(author-identity-controls.tsx)을 자리마다 심는다.

import type { AuthorDetail } from "@/classify/lens-queries";
import { fmtAbs } from "@/app/format-time";
import { IDENTITY_ACTION_LABEL, summarizeIdentityChange } from "@/app/authors/author-labels";
import { AuthorReverifyButton, AuthorRevertButton, AuthorS2IdForm } from "@/app/authors/author-identity-controls";

export function AuthorIdentityBlock({ detail: d }: { detail: AuthorDetail }) {
  const muted: React.CSSProperties = { fontSize: 12, color: "var(--muted)" };
  const showReverify = d.identityVerdict === "ambiguous" || d.identityVerdict === "reverted" || d.verifyAttempts >= 3;
  const overlapText = d.overlap == null
    ? "겹침 — (스냅샷 없음)"
    : d.overlap.undecidable ? `겹침 판정 불가(절단) · ${d.overlap.k}/${d.overlap.n}` : `겹침 ${d.overlap.k}/${d.overlap.n}`;
  return (
    <details style={{ marginTop: 20 }}>
      <summary style={{ fontSize: 12, color: "var(--muted)", cursor: "pointer" }}>정체성 · 이력 {d.identityRevisions.length}건</summary>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", marginTop: 8, ...muted }}>
        <span>S2 id {d.s2AuthorId ?? "—"}</span>
        {d.s2IdAliases.length > 0 && <span>옛 id {d.s2IdAliases.join(" · ")}</span>}
        <span>{overlapText}</span>
        <AuthorS2IdForm authorId={d.authorId} currentS2Id={d.s2AuthorId} />
        {showReverify && <AuthorReverifyButton authorId={d.authorId} snapshotPresent={d.profileSnapshot != null} />}
      </div>
      {d.identityRevisions.map((r) => {
        const revertible = r.actor === "llm" && (r.action === "verify" || r.action === "correct" || r.action === "profile_set") && r.revertedById == null;
        const detailText = [r.verdict, summarizeIdentityChange(r.before, r.after), r.reason].filter((x) => x != null).join(" · ");
        return (
          <div key={r.id} style={{ display: "flex", alignItems: "baseline", gap: 8, padding: "0.45rem 0.4rem", borderBottom: "1px solid var(--border)", minWidth: 0 }}>
            <span style={{ ...muted, flex: "0 0 84px" }}>{fmtAbs(r.createdAt)}</span>
            <span style={{ flex: "0 0 72px", fontSize: 12, color: "var(--text)" }}>{IDENTITY_ACTION_LABEL[r.action]}</span>
            <span style={{ ...muted, flex: "0 0 40px" }}>{r.actor}</span>
            <span style={{ ...muted, flex: "1 1 auto", minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={detailText}>{detailText}</span>
            {r.revertedById != null && <span style={{ ...muted, flex: "0 0 auto" }}>되돌림</span>}
            {revertible && <AuthorRevertButton authorId={d.authorId} revisionId={r.id} />}
          </div>
        );
      })}
    </details>
  );
}
```

실행: `npx vitest run tests/home/author-blocks-render.test.tsx` → 초록. `npx tsc --noEmit` → 0. 무력화: `author-identity-block.tsx`의 `revertible` 술어에서 `&& r.revertedById == null`을 지우면 "reverted_by_id ≠ null → …" 테스트만 빨강 → 복원.

```
git add src/app/authors/author-header.tsx src/app/authors/author-profile-section.tsx src/app/authors/author-library-timeline.tsx src/app/authors/author-outside-tables.tsx src/app/authors/author-identity-block.tsx tests/home/author-blocks-render.test.tsx
git commit -m "feat: T7-6 저자 페이지 블록 5종 — 헤더(3층 소속·배지)·누구인가·서재 궤적·서재 밖 표 2개(렌더 조인 보유)·정체성 블록(원장 이력·되돌리기·재검증)"
```

- [ ] **Step 14: 렌더 테스트 author 갈래(entity-feed·EntitySectionsView backPath) 선작성**

`tests/home/entity-feed-render.test.tsx` `:66-67`의 설명문 핀을 교체:

```tsx
    // 섹션 설명문도 네 번째 엔티티를 안다 — "개념·분야·벤치마크 페이지의…"는 저자 사이클부터 반쪽 사실이다.
    expect(html).toContain("개념·분야·벤치마크·저자 페이지의");
```

(author 행의 href·'누구인가' 단언은 **T1 Step 9가 이미 넣었다** — 여기서 다시 추가하지 않는다.)

`tests/home/entity-sections-view-render.test.tsx` 말미에 추가:

```tsx
// ── kind=author(저자 사이클 T7) — backPath·라벨 표 디스패치 핀 ─────────────────────────────
describe("EntitySectionsView kind=author", () => {
  it("backPath가 /authors/<slug>이고 usage h2가 '서재에서의 궤적'(SECTION_LABEL_BY_KIND.author)", () => {
    const html = renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}>
        <EntitySectionsView
          kind="author"
          id="00000000-0000-4000-8000-000000000004"
          slug="ilya-sutskever"
          descriptionSource="curated"
          cwcDescription={null}
          sections={{
            definition: { text: "정의 본문", actor: "user", lockedAt: at, updatedAt: at },
            usage: { text: "서재 궤적 본문", actor: "llm", lockedAt: null, updatedAt: at },
          }}
          view={{ provenance: {}, updateCandidates: { definition: candidates(1) }, history: [] }}
        />
      </AppRouterContext.Provider>,
    );
    expect(html).toContain(`from=${encodeURIComponent("/authors/ilya-sutskever")}`);
    expect(html).not.toContain(`from=${encodeURIComponent("/benchmarks/ilya-sutskever")}`);
    expect(html).toContain("서재에서의 궤적");
    expect(html).not.toContain("내 서재에서");
  });
});
```

실행: `npx vitest run tests/home/entity-feed-render.test.tsx tests/home/entity-sections-view-render.test.tsx` → 설명문 핀 1건만 빨강(나머지는 T1 완료분으로 이미 초록이어야 한다 — author 갈래가 빨강이면 T1 미완 보고).

- [ ] **Step 15: entity-feed 설명문 + /authors/[slug]/page.tsx 조립**

`src/app/status/entity-feed.tsx:61` 교체:

```tsx
        개념·분야·벤치마크·저자 페이지의 절 본문이 실제로 바뀐 기록 — LLM 보강(Pass D · 저자 검증기)과 내 직접 수정.
```

`src/app/authors/[slug]/page.tsx` 전문(신설):

```tsx
import { notFound } from "next/navigation";
import Link from "next/link";
import { db } from "@/db/client";
import { SECTION_KEYS } from "@/db/schema";
import { authorDetail } from "@/classify/lens-queries";
import { loadEntityHistory, latestLlmReview } from "@/classify/entity-history";
import { loadOrInitPolicy } from "@/notes/policy-store";
import { diffAuthorSnapshots, formatSnapshotDiff } from "@/ingest/author-snapshot";
import { EntitySectionsView } from "@/app/entity-sections-view";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { backLabel, backTarget } from "@/app/nav-back";
import { fmtAbs } from "@/app/format-time";
import { AuthorHeader } from "@/app/authors/author-header";
import { AuthorLinkCards } from "@/app/authors/author-link-cards";
import { AuthorProfileSection } from "@/app/authors/author-profile-section";
import { AuthorRefreshButton } from "@/app/authors/author-refresh-button";
import { authorRefreshState } from "@/app/authors/author-refresh-state";
import { AuthorLibraryTimeline } from "@/app/authors/author-library-timeline";
import { AuthorOutsideTables } from "@/app/authors/author-outside-tables";
import { AuthorIdentityBlock } from "@/app/authors/author-identity-block";

// 저자 상세 /authors/[slug](저자 스펙 §9 — benchmarks/[slug]/page.tsx 템플릿 동형): 8블록 IA를 컴포넌트 단위로
// 조립만 한다 — ① 헤더 ② 링크 카드 ③ 누구인가 ④ 절 블록(EntitySectionsView kind=author — 코드 무변 재사용)
// ⑤ 프로필 갱신(상태기 §7) ⑥ 서재 논문 궤적 ⑦ 서재 밖 논문 표 2개 ⑧ 정체성 블록. 조회는 authorDetail 1회 +
// 이력·최신 llm 행·정책 — 절 스냅샷은 detail.sections를 이력 로더에 그대로 넘겨 이중 로드를 피한다.
// force-dynamic: 갱신 버튼·되돌리기·재검증이 router.refresh()로 이 페이지를 재조회한다(상태기가 그 재조회로 전이).
export const dynamic = "force-dynamic";

export default async function AuthorDetailPage(props: { params: Promise<{ slug: string }>; searchParams: Promise<{ from?: string }> }) {
  const { slug } = await props.params;
  const { from } = await props.searchParams;
  const detail = await authorDetail(db, decodeURIComponent(slug));
  if (!detail) notFound();

  // W2-1(?from= 규약): 허브·/status·/authors에서 온 경우 그리로 1단계 복귀 — 무효/부재면 /authors.
  const back = backTarget(from, "/authors");
  const backPath = ENTITY_PAGE_HREF.author(detail.slug);
  const historyView = await loadEntityHistory(db, "author", detail.authorId, detail.sections);
  const latestReview = await latestLlmReview(db, "author", detail.authorId);
  const policy = await loadOrInitPolicy(db);
  const refresh = authorRefreshState({
    identityCheckedAt: detail.identityCheckedAt,
    profileRefreshRequestedAt: detail.profileRefreshRequestedAt,
    verifyAttempts: detail.verifyAttempts,
    runnerActiveSinceRequest: detail.runnerActiveSinceRequest,
    latestReview,
    policyVerifyLimit: policy.verifyLimitPerRun,
  }, fmtAbs);
  // "마지막 프로필 갱신 이후" 한 줄 — refresh 프롬프트와 같은 base(profile_snapshot_at_refresh — §8.4 소비 2곳).
  const diffLine = detail.profileSnapshot ? formatSnapshotDiff(diffAuthorSnapshots(detail.profileSnapshotAtRefresh, detail.profileSnapshot)) : "";
  const lockedSectionCount = SECTION_KEYS.filter((k) => detail.sections[k]?.lockedAt != null).length;
  const latestIdentityReason = detail.identityRevisions[0]?.reason ?? null;

  return (
    <main style={{ maxWidth: 860, margin: "0 auto", padding: "1rem" }}>
      <p style={{ fontSize: 13, marginTop: 0 }}>
        <Link href={back} style={{ color: "var(--link)", textDecoration: "none" }}>{backLabel(back)}</Link>
      </p>

      {/* ① 헤더 — 배지 툴팁은 최신 원장 사유 */}
      <AuthorHeader detail={detail} latestReason={latestIdentityReason} />

      {/* ② 링크 카드 — null(미탐색/못 찾음)이면 컴포넌트가 스스로 생략 */}
      <AuthorLinkCards links={detail.links} />

      {/* ③ 누구인가 — definition 절 + 출처 배지 / verdict별 부재 문구 */}
      <AuthorProfileSection detail={detail} />

      {/* ④ 절 블록 — ✎·잠금·인라인 출처·갱신 후보 배너·이력 접이식(개념·분야·벤치마크와 공유, 코드 무변).
          cwcDescription null: 저자엔 CWC 원천 층이 없다(벤치마크 동형 — ENTITY_KIND_TABLES.author.cwcDescription null). */}
      <EntitySectionsView
        kind="author"
        id={detail.authorId}
        slug={detail.slug}
        descriptionSource={detail.description.source}
        cwcDescription={null}
        sections={detail.sections}
        view={historyView}
      />

      {/* ⑤ 프로필 갱신 — 결정 5: 주기 없음·버튼만. 상태기(§7) + 마지막 갱신에서 달라진 것 + 결정론 diff 한 줄 */}
      <section style={{ marginTop: 20 }}>
        <h2 style={{ fontSize: 14, color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>프로필 갱신</h2>
        <AuthorRefreshButton authorId={detail.authorId} state={refresh} lockedSectionCount={lockedSectionCount} />
        {refresh.state === "done" && refresh.reason && (
          <p style={{ fontSize: 13, color: "var(--text)", margin: "8px 0 0", maxWidth: 760 }}>마지막 갱신에서 달라진 것: {refresh.reason}</p>
        )}
        {diffLine && (
          <p style={{ fontSize: 12, color: "var(--muted)", margin: "4px 0 0" }}>마지막 프로필 갱신 이후: {diffLine}</p>
        )}
      </section>

      {/* ⑥ 서재 논문 궤적 */}
      <AuthorLibraryTimeline papers={detail.libraryPapers} backPath={backPath} />

      {/* ⑦ 서재 밖 논문 표 2개 */}
      <AuthorOutsideTables outside={detail.outside} snapshot={detail.profileSnapshot} backPath={backPath} />

      {/* ⑧ 정체성 블록(접이식) */}
      <AuthorIdentityBlock detail={detail} />
    </main>
  );
}
```

실행: `npx vitest run tests/home/entity-feed-render.test.tsx tests/home/entity-sections-view-render.test.tsx` → 초록. `npx tsc --noEmit` → 0(여기서 빨강이면 대개 T2/T6 export 이름 불일치 — 공용 이름표 계약 이름 그대로인지 확인해 보고하고 임의 개명하지 말 것).

```
git add "src/app/authors/[slug]/page.tsx" src/app/status/entity-feed.tsx tests/home/entity-feed-render.test.tsx tests/home/entity-sections-view-render.test.tsx
git commit -m "feat: T7-7 /authors/[slug] 신설 — 8블록 조립(상태기·diff 한 줄·EntitySectionsView kind=author)·피드 설명문 저자 포함·렌더 테스트 author 갈래"
```

- [ ] **Step 16: 허브 저자 줄 링크(papers/[id]/page.tsx — 레인 비적용)**

`src/app/papers/[id]/page.tsx` 수정 4곳(이 파일은 타 세션 diff가 이미 있다 — 아래 hunk **만** 손댄다):

`:17` `import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";` 아래에 추가:

```tsx
import { withFrom } from "@/app/nav-back";
```

`:49-54` 저자 쿼리 교체(`id`·`slug` 추가):

```tsx
  const authorRows = await db
    .select({ id: authors.id, slug: authors.slug, name: authors.name, affiliation: paperAuthors.affiliation })
    .from(paperAuthors)
    .innerJoin(authors, eq(paperAuthors.authorId, authors.id))
    .where(eq(paperAuthors.paperId, id))
    .orderBy(asc(paperAuthors.position));
```

`:125-126` 주석과 `:136-138` firstNameNode 교체:

```tsx
  // W1-A4: 출처는 렌즈(/library?venue=)로 이동 가능한 링크 — 허브가 막다른 표기가 되지 않게. 정본 없으면
  //   원문 문자열이라 링크 대상이 없어 텍스트 유지. 1저자는 저자 사이클(스펙 §9)부터 /authors/[slug](서재
  //   검색 링크는 그 페이지 헤더가 가진다) — ?from=/papers/<id>로 백링크가 허브로 복귀(W2-1).
  //   **4번째 칩 레인은 두지 않는다**: 저자는 position 순서가 의미인 서지 축이지 집합형 분류 레인이 아니며
  //   이 저자 줄이 이미 그 자리다(paper-hub-data·EntityLaneChips·아래 래퍼 조건 무변 — 의식적 비적용).
```

```tsx
  const firstNameNode = first ? (
    <Link href={withFrom(ENTITY_PAGE_HREF.author(first.slug), `/papers/${id}`)} style={{ color: "inherit" }}>{first.name}</Link>
  ) : null;
```

`:158-160` 펼침 목록 교체(이름마다 링크):

```tsx
        <span style={{ display: "block", marginTop: 4, color: "var(--muted)" }}>
          {authorRows.map((a, i) => (
            <span key={a.id}>
              {i > 0 && ", "}
              <Link href={withFrom(ENTITY_PAGE_HREF.author(a.slug), `/papers/${id}`)} style={{ color: "inherit" }}>{a.name}</Link>
            </span>
          ))}
        </span>
```

`npx tsc --noEmit` → 0. 렌더 테스트 없음(async 서버 페이지 — 저자 줄은 컴포넌트 경계가 아니다; 링크 계약은 `ENTITY_PAGE_HREF.author`가 entity-feed·ProfileAuthorTable 테스트로 이미 못박혀 있다). **dev 서버가 이미 떠 있을 때만** `curl -s -o /dev/null -w "%{http_code}" http://localhost:3000/papers/<실제 id>` → 200 실측(재시작 금지 — 떠 있지 않으면 생략하고 보고에 적는다).

스테이징은 **이 태스크 hunk만**: `git add -p "src/app/papers/[id]/page.tsx"` → 위 4 hunk(withFrom import·저자 쿼리·주석+firstNameNode·펼침 목록)만 `y`, 타 세션 hunk(PaperNextAction 등)는 `n`. `git diff --cached -- "src/app/papers/[id]/page.tsx"`로 4 hunk만 스테이징됐는지 확인.

```
git commit -m "feat: T7-8 허브 저자 줄 링크 — 1저자·펼침 목록을 /authors/[slug]로(withFrom) · 4번째 칩 레인 의식적 비적용"
```

- [ ] **Step 17: 전량·tsc·복원 확인·보고**

```
npx vitest run
npx tsc --noEmit
git diff --exit-code -- src/app/entity-link-cards.tsx src/app/benchmarks/link-cards.tsx src/app/authors src/classify/lens-queries.ts src/graph/top-authors.ts src/app/status/entity-feed.tsx tests/home tests/classify/lens-queries-author.test.ts tests/graph/top-authors.test.ts
git status --short
```

기대: 전량 초록(기존 1689 + 신규 ≈ 40) · tsc 0 · 위 경로 diff 0(무력화 실험 전부 복원) · `git status`에 이 태스크의 미커밋 잔여 없음(타 세션 M 파일·미추적 `.claude/`·`output/`·`src/review/` 등은 **그대로 남아 있어야 정상** — 건드리지 않았다는 증거). 보고에 적을 것: 뮤턴트 킬 6건(Step 3·5·7×2·11·13) 실측 결과 · curl 실측 여부 · `tests/home/benchmark-link-cards-render.test.tsx` 무변(`git log -1 --format=%H -- tests/home/benchmark-link-cards-render.test.tsx`가 이 태스크 이전 커밋) · openQuestions의 "요청 취소 DELETE" 배선이 T6에 있었는지(없으면 버튼이 405 인라인 오류를 보이는 상태로 남는다 — 코디네이터 판단 대기).

---

### T8: O·docs·운영 — /status "저자 검증 대기" 카드 · ARCHITECTURE §1/§2/§4/§5 개정 · 운영 순서 (스펙 §9 /status·§10·§12·§13 — O·docs · **코디네이터 전담**)

> **구현자 제약(재게시)**: `claude -p` 실행 금지 · 실DB 쓰기 금지(PGlite 테스트만) · 마이그레이션 적용 금지(생성은 T1 — 이 태스크는 생성도 없음) · dev 서버 재시작 금지 · 미추적 `.claude/`·`storage/`·`output/` 커밋 금지 · 실 네트워크 금지 · 작업 트리의 다른 세션 변경 파일(`src/review/`·`src/app/inbox/inbox-filter.ts`·`src/app/api/palette/route.ts`·`src/app/graph/graph3-client.tsx`·`src/app/home/revisit-quote.tsx`·`src/app/inbox/*`·`src/app/nav-back.ts`·`src/app/papers/[id]/reader-shell.tsx`·`src/app/terms.ts`·`package.json`)에 손대지 말고 **`git add`는 경로 지정**. `docs/ARCHITECTURE.md`의 작업 트리 diff는 **줄바꿈(CRLF)뿐**(`git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md` 빈 출력 실측) — 편집은 Edit 도구의 **단일 줄 치환만**(PowerShell Get/Set-Content 금지 — 운영 함정 ⑦ 한글 파손), 전체 재저장 금지. Step 8 이후(운영 순서)는 **코디네이터만** 실행한다(실DB·러너·병합).
>
> **선행 조건**: T1(schema `authors.slug/profileSnapshot/identityCheckedAt/verifyAttempts`·`AuthorProfileSnapshot`)·T5(`countAuthorVerifyTargets` — `src/verify/author/select.ts`)·T3(`summarizeRun` pick 3줄 "저자 프로필/교정/모호")·T2(`harvestAuthorProfiles`·`/api/harvest {authors:true}`)가 커밋되어 있어야 한다. Step 1~7은 T5까지 병합된 브랜치 `author-entity`에서 수행.

**Files:**
- Modify `src/ops/status-data.ts`(:8-16 import · :27-52 `StatusQueue` · :142-143 D 스캔 뒤 · :200-213 return queue)
- Modify `src/app/status/page.tsx`(:99-127 `queueItems` — :122 "기준선 오염" 뒤에 카드 1장)
- Modify `src/app/status/note-policy.tsx`(:235 안내 문구 1줄)
- Modify `docs/ARCHITECTURE.md`(§0 :19 · §1 C :42·:47-48 · K :65-77 · E :79-88 · O :107·:110 · §2 표 :136-138 · 규약 :144 · 체크리스트 :153·:158-160·:166-168 · §4 :201 · §5 :240 뒤·:246-247)
- Test `tests/ops/status-data.test.ts`(:6-11 import · :235 뒤 절 1개)

- [ ] **Step 1: 테스트 선작성(RED) — /status 큐가 저자 검증 대기를 K 수출 함수로 센다**

`tests/ops/status-data.test.ts`의 `@/db/schema` import(T1 Step 13이 `authors`·`paperAuthors`를 이미 더한 상태)에 `type AuthorProfileSnapshot`만 추가한다(다른 import 줄 — `sourceHashOf`·`PASS_*_VERSION` — 은 건드리지 않는다):

```ts
  …, entityRevisions, authors, paperAuthors,
  type AuthorProfileSnapshot,
} from "@/db/schema";
```

T1 Step 13이 넣은 it(제목 앵커 `"author kind는 개념 보강 대기`)의 닫는 `});` **바로 뒤**에 삽입(줄 번호 대신 앵커 — T1 이후 좌표가 밀린다):

```ts
  // 저자 사이클 §9 — V 큐 둘째 검증기(author)의 백로그. 계산은 K의 countAuthorVerifyTargets 한 곳
  // (verify/author/select.ts — select 3버킷의 순수 읽기 재사용)이고 여기는 노출만 한다(술어 중복 금지 —
  // notesPendingD가 selectEnrichTargetsWithStats를 재사용하는 것과 같은 관례). 정책 verifyLimitPerRun이
  // 0이어도 이 숫자는 보여야 한다 — 벤치마크 뒤 목록 순서라 예산이 작으면 굶는 검증기의 유일한 화면 신호.
  it("저자 검증 대기(countAuthorVerifyTargets 재사용) — 서재 3편+·S2 id·스냅샷 있는 미검증 저자만 센다", async () => {
    const db = await createTestDb();
    const P1 = "dddddddd-dddd-dddd-dddd-dddddddddddd";
    const P2 = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";
    const P3 = "ffffffff-ffff-ffff-ffff-ffffffffffff";
    await db.insert(papers).values([
      { id: P1, title: "P1", status: "ready" },
      { id: P2, title: "P2", status: "ready" },
      { id: P3, title: "P3", status: "ready" },
    ]);
    // 최초 버킷 전제(스펙 §4.2 ③): 스냅샷은 주간 수확이 채운다 — 없으면 대상이 아니다.
    const snap: AuthorProfileSnapshot = {
      fetchedAt: "2026-09-01T00:00:00.000Z", hIndex: 10, paperCount: 20, citationCount: 300,
      truncated: false, topCited: [], recent: [],
    };
    const [ready] = await db.insert(authors).values({ name: "Ready Author", slug: "ready-author", s2AuthorId: "s2-ready", profileSnapshot: snap }).returning();
    const [few] = await db.insert(authors).values({ name: "Few Author", slug: "few-author", s2AuthorId: "s2-few", profileSnapshot: snap }).returning(); // 2편 — 문턱 미달
    const [checked] = await db.insert(authors).values({ name: "Checked Author", slug: "checked-author", s2AuthorId: "s2-checked", profileSnapshot: snap, identityCheckedAt: new Date("2026-09-02T00:00:00Z") }).returning(); // 이미 최초 검증 — 갱신 요청 없음
    await db.insert(paperAuthors).values([
      { paperId: P1, authorId: ready.id, position: 1 }, { paperId: P2, authorId: ready.id, position: 1 }, { paperId: P3, authorId: ready.id, position: 2 },
      { paperId: P1, authorId: few.id, position: 2 }, { paperId: P2, authorId: few.id, position: 3 },
      { paperId: P1, authorId: checked.id, position: 3 }, { paperId: P2, authorId: checked.id, position: 2 }, { paperId: P3, authorId: checked.id, position: 1 },
    ]);

    const data = await loadStatusData(db);
    expect(data.queue.authorVerifyPending).toBe(1); // ready만 — few(2편)·checked(마커 섰음) 제외
    expect(data.queue.notesPendingD).toBe(0); // author kind는 Pass D 큐에 안 들어간다(ENRICH_SCHEDULE on_demand — §11 (1) 짝 단언)
  });
```

실행: `npx vitest run tests/ops/status-data.test.ts` → 기대: 새 테스트 1건만 빨강(`data.queue.authorVerifyPending` → `undefined` — `expected undefined to be 1`), 나머지 초록. tsc도 이 시점엔 `StatusQueue`에 키가 없어 빨강이어야 정상.

- [ ] **Step 2: 구현 — `src/ops/status-data.ts` 카드 데이터**

:16(`import { selectEnrichTargetsWithStats } …`) 아래에 import 1줄:

```ts
import { countAuthorVerifyTargets } from "@/verify/author/select";
```

:46(`baselinePolluted: number;`) 바로 아래에 필드 추가:

```ts
  // 저자 검증 대기(저자 사이클 §9 — V 큐 둘째 검증기 author의 백로그). 단위는 저자(사람)다 — 논문·
  // 개념·벤치마크 카드와 합칠 수 없다. 계산은 K 수출 countAuthorVerifyTargets 한 곳(select 3버킷:
  // 갱신 요청·교정 후속·최초 — 순수 읽기 재사용, 술어 중복 금지). 정책 verifyLimitPerRun이 0이어도
  // 그대로 보인다(notesPendingD 관례). 이 검증기는 VERIFIER_FACTORIES에서 벤치마크 **뒤**라 회당
  // 예산이 벤치마크 선별에 다 먹히면 굶는다(E3 이월 기아) — 그 굶김을 사람이 보는 유일한 화면 자리.
  authorVerifyPending: number;
```

:143(`const notesPendingD = enrichStats.targets.length;`) 아래에:

```ts
  // 저자 검증 대기 — K의 select 순수 읽기(3버킷 술어 = 러너 선별과 같은 셈). 저자 수(4천)에 선형인
  // 집계 1회라 D 스캔(위 도크)과 달리 payload를 끌어오지 않는다.
  const authorVerifyPending = await countAuthorVerifyTargets(db);
```

:210(`baselinePolluted: enrichStats.baselinePolluted,`) 아래 return 객체에:

```ts
      authorVerifyPending,
```

실행: `npx vitest run tests/ops/status-data.test.ts` → 전부 초록(기존 12 + 신규 1). `npx tsc --noEmit` → 출력 없음.

- [ ] **Step 3: 화면 — `src/app/status/page.tsx` 카드 1장 + `note-policy.tsx` 안내 문구**

`src/app/status/page.tsx` :122(`{ label: "기준선 오염", … }` 줄) **바로 아래**, :123 주석(`// 성장 임계 카운터`) 앞에 삽입:

```tsx
    // 저자 검증 대기(저자 사이클 §9) — V 큐 저자 검증기(VERIFIER_FACTORIES 둘째)의 select 3버킷 합.
    // K 수출 countAuthorVerifyTargets 소비(status-data.ts StatusQueue.authorVerifyPending 주석). 개념 보강
    // 카드와 같은 원칙: 정책 예산이 0이어도 백로그는 보인다. 벤치마크 뒤 순서라 예산이 작으면 굶으므로
    // 힌트가 초기 소진 CLI를 직접 알려준다(스펙 §12 — 30명×4회).
    { label: "저자 검증 대기", n: queue.authorVerifyPending, href: null, hint: "저자 프로필 검증(V 큐 author) — 서재 3편+ 저자의 정체성 검증·첫 프로필(최초) + 갱신 요청·교정 후속(갱신) 대상 수. 벤치마크 검증 뒤 순서라 회당 검증(V) 예산이 작으면 밀린다. 초기 소진: npm run notes:run -- --pass v --verify-limit N" },
```

`src/app/status/note-policy.tsx` :235의 문자열 `회당 검증(V)은 신규 벤치마크 제안` → `회당 검증(V)은 신규 벤치마크 제안·저자 프로필`(다음 줄 "자동 검증입니다"가 이어져 "신규 벤치마크 제안·저자 프로필 자동 검증입니다"가 된다).

실행: `npx tsc --noEmit` → 출력 없음. `npx vitest run tests/ops tests/home` → 전부 초록(status 페이지 렌더 테스트는 없음 — 카드는 status-data 테스트가 고정, 페이지는 Step 9 curl 200으로 확인).

- [ ] **Step 4: 무력화(뮤턴트 킬) 실측**

`src/ops/status-data.ts`의 `const authorVerifyPending = await countAuthorVerifyTargets(db);`를 `const authorVerifyPending = 0;`으로 바꾸고 `npx vitest run tests/ops/status-data.test.ts` → **"저자 검증 대기" 테스트만** 빨강(`expected 0 to be 1`) 확인 → 원복. `git diff --exit-code -- src/ tests/`는 이 시점엔 Step 2~3 변경이 있으므로 **대신** `git diff -- src/ops/status-data.ts | grep -c "authorVerifyPending = 0"` → `0`으로 원복 확인.

- [ ] **Step 5: 전량 + tsc + 커밋(코드분)**

```
npx tsc --noEmit
npx vitest run
git add src/ops/status-data.ts src/app/status/page.tsx src/app/status/note-policy.tsx tests/ops/status-data.test.ts
git commit -m "feat: T8 — /status 저자 검증 대기 카드(K 수출 countAuthorVerifyTargets 소비)·검증 정책 안내에 저자 프로필 명기"
```

기대: `Tests  N passed`(N = T7 완료 시점 수 + 1) · tsc 출력 없음.

- [ ] **Step 6: `docs/ARCHITECTURE.md` 개정(스펙 §10 문안 이식 — 단일 줄 치환 29건)**

각 항목은 Edit 도구 `old_string` → `new_string`(줄 전체·CRLF 무관하게 줄 안 문자열만 잡는다).

① §0 :19 `          reconcile·venues 리더·하이라이트                benchmarks·inbox` → `          reconcile·venues 리더·하이라이트                benchmarks·authors·inbox`

② §1 C 수출 :42 `  venue-confirm이 소비), paper_events(O 피드). *(표시 헬퍼 venueLabel·parseLeaderboard는 S 사이클에서` → `  venue-confirm이 소비), paper_events(O 피드), **저자 결정론 층**(s2AuthorPapers·toAuthorPaperSnap·harvestAuthorProfiles·authorHarvestDeps — K 저자 검증기 select의 스냅샷 전제)·s2AuthorDetails(K 러너가 VerifierDeps.s2AuthorExists 기본값으로 수입). *(표시 헬퍼 venueLabel·parseLeaderboard는 S 사이클에서`

③ §1 C 주의 :48 `  명시적 예외 경로(§2 소유권 표). entity_sections은 절대 불가침(계약 실재).` → `  명시적 예외 경로(§2 소유권 표). entity_sections은 절대 불가침(계약 실재). authors는 C 정본이되 K 저자 검증기가 정체성·프로필 층을 쓴다(§2 표 명시 예외) — C의 resolveAuthor가 s2_id_aliases 조회로 K 교정을 존중한다(테스트 "교정은 재수확을 이긴다").`

④ §1 K 소유 코드 :65 `- **소유 코드**: src/notes(2,525)·src/verify(1,299)·src/classify 중 enrich 계열(enrich-targets·` → `- **소유 코드**: src/notes(2,525)·src/verify(1,299 + author/ 저자 검증기 6조각·http-check)·src/classify 중 enrich 계열(enrich-targets·`

⑤ :66 `  enrich-excerpts·ingest/run-pass-d — ~1,200)·scripts/note-run | API: classify(승인 디스패치)·` → `  enrich-excerpts·ingest/run-pass-d·section-write(절 인입 공용 — D·V 저자 공유) — ~1,300)·scripts/note-run | API: classify(승인 디스패치)·`

⑥ :67 `  entity-sections(절 저장 — 사용자 편집 경로)` → `  entity-sections(절 저장 — 사용자 편집 경로)·authors/[id]/{refresh,identity,identity-revert,reverify}(저자 갱신·정체성 — actor user 경로)`

⑦ :69 `  엔티티 테이블 쓰기(승인 생성·V 검증 생성·D links — §2 표)` → `  엔티티 테이블 쓰기(승인 생성·V 검증 생성·D links·**V 저자 검증기의 authors 예외 쓰기** — §2 표)·author_identity_revisions`

⑧ :73 `  로드 kind 파생)·entity-kind-tables(K·E 공용 디스패치 — 사실상 커널급, EntityKind 축의 서버 정본)` → `  로드 kind 파생)·entity-kind-tables(K·E 공용 디스패치 — 사실상 커널급, EntityKind 축의 서버 정본)·AUTHOR_LINK_KINDS·ENRICH_SCHEDULE/PeriodicKind(Pass D 주기 정책 — tsc 강제)·countAuthorVerifyTargets(O status-data 소비)·latestLlmReview(E 페이지 상태기)·computeOverlap(E lens-queries authorDetail 소비 — 화면 k/N과 검증기 evidence 단일 원천)·Verifier 옵셔널 훅 2(noteAttempt·targetNote)·VerifierDeps.s2AuthorExists`

⑨ :74 `- **수입**: papers·fullText(C 읽기)·buildPaperContext(C)·paper_references(V 로컬 증거)` → `- **수입**: papers·fullText(C 읽기)·buildPaperContext(C)·paper_references(V 로컬 증거)·authors 결정론 층(profile_snapshot·s2_affiliations — C 수확물 읽기)·s2AuthorDetails(C — 러너 기본값)`

⑩ :77 `- **주의**: kind 확장(저자·기관)은 K 단독이 아니라 **K+E 공동 사이클**(아래).` → `- **주의**: kind 확장(저자·기관)은 K 단독이 아니라 **K+E 공동 사이클**(아래) — 저자 사이클(2026-09)이 첫 실적: K+E 공동 + C 위탁 태스크 1 + O 접촉 2.`

⑪ §1 E :79 `### E — 엔티티·렌즈 (개념·태스크·벤치마크(·저자·기관 예정)가 페이지로 서는 곳)` → `### E — 엔티티·렌즈 (개념·태스크·벤치마크·저자(·기관 예정)가 페이지로 서는 곳)`

⑫ :82 `  화면: app/tasks·concepts·benchmarks·inbox(1,016)·entity-sections-view 묶음(470)·lens-markdown` → `  화면: app/tasks·concepts·benchmarks·authors(목록+[slug]·AuthorLinkCards·AuthorRefreshButton)·inbox(1,016)·entity-sections-view 묶음(470)·entity-link-cards(EntityLinkCards — 벤치마크 카드는 래퍼)·lens-markdown`

⑬ :88 `  공동**(지난 두 사이클 실증: 스키마→패스→페이지가 한 흐름).` → `  공동**(지난 두 사이클 실증: 스키마→패스→페이지가 한 흐름 — 저자 사이클(2026-09)에서 §2 체크리스트 첫 적용으로 재실증).`

⑭ §1 O :107 `- **소유 상태**: job_runs·note_run_policy(K와 공유 — 쓰기는 O의 정책 API·소비는 K 러너)` → `- **소유 상태**: job_runs·note_run_policy(K와 공유 — 쓰기는 O의 정책 API·소비는 K 러너 · **명시 예외**: K의 저자 갱신·재검증 API가 runNowRequested를 true로만 세운다 — 정책 API "true로만" 규칙 동일)`

⑮ :110 `  status-data 로더. K 경계 소비: selectEnrichTargetsWithStats(기준선 오염·D 대기 동시 산출).` → `  status-data 로더. K 경계 소비: selectEnrichTargetsWithStats(기준선 오염·D 대기 동시 산출)·countAuthorVerifyTargets("저자 검증 대기" 카드 — 저자 사이클 O 접촉).`

⑯ §2 표 :136 `| entity_sections/revisions | **K**(D·V)·사용자(절 편집 API) | E(로더 경유만)·O | 읽기 1경로 계약 |` → `| entity_sections/revisions | **K**(D·V)·사용자(절 편집 API) | E(로더 경유만)·O | 읽기 1경로 계약 · author kind는 V 저자 검증기가 쓴다(D 아님 — ENRICH_SCHEDULE on_demand) · passDVersion = 그 절을 만든 프롬프트 버전(PASS_D_VERSION 또는 AUTHOR_PROFILE_VERSION) |`

⑰ :137 `| 엔티티 4종·paper_* 링크 | **C**(시드)·**K**(승인·V·D links) | E·M·O | 쓰기 3경로가 명시 예외 |` → 아래 2행(한 번의 치환으로 두 줄):
```
| 엔티티 5종(+authors 프로필 층)·paper_* 링크 | **C**(시드 · 서지 정체성 s2_author_id/slug 생성/aliases 축적(resolveAuthor) · 지표·s2_affiliations·s2_homepage·author_fetched_at·profile_snapshot 주간 수확)·**K**(승인·V·D links · **V 저자 검증기의 authors 예외 쓰기**: s2_author_id 재지정·s2_id_aliases·name 정규화·aliases·current_affiliation·links·identity_verdict/checked_at·verify_attempts·profile_refresh_requested_at 소비·profile_snapshot_at_refresh 복사 — 교정은 author_identity_revisions before/after 동반 필수 · 교정·되돌리기는 C 컬럼(지표·스냅샷·s2 프로필 층)을 **null로만** 만든다)·사용자(되돌리기·재검증·setS2·갱신 요청 API = K 경로 actor user) | E·M·O | 쓰기 3경로가 명시 예외 · s2_author_id는 C 정본이되 K 교정을 C(resolveAuthor)가 s2_id_aliases 조회로 존중한다 — C·K 두 도메인 계약(테스트 "교정은 재수확을 이긴다") |
| author_identity_revisions | **K**(V apply)·사용자(revert/setS2 API) | E(페이지 이력 블록) | 행 단위 되돌리기 원장 |
```

⑱ :138 `| note_run_policy | **O**(정책 API) | K(러너) | |` → `| note_run_policy | **O**(정책 API)·K(저자 갱신·재검증 API — runNowRequested true만, 명시 예외) | K(러너) | |`

⑲ 규약 :144 `   사이클: **kind 확장 = K+E**, **새 원천 추가 = C 단독이되 엔티티 시드가 생기면 소유권 표 갱신**.` → `   사이클: **kind 확장 = K+E**, **새 원천 추가 = C 단독이되 엔티티 시드가 생기면 소유권 표 갱신**. 실측(저자 사이클 2026-09): 저자 사이클 = K+E 공동(체크리스트 첫 적용) + C 위탁 태스크 1(스냅샷 수확·resolveAuthor 별칭 조회) + O 접촉 2(status-data 카드·note_run_policy 예외). 통합 검문 ③에서 K→authors 쓰기는 표의 명시 예외로 통과.`

⑳ 체크리스트 :153 `### 확장 체크리스트 — 새 kind·채널·검증기·레인 (E 사이클 컴파일 실험 실측, 2026-08-23)` → `### 확장 체크리스트 — 새 kind·채널·검증기·레인 (E 사이클 컴파일 실험 실측 2026-08-23 · 저자 사이클 첫 적용 실측 2026-09)`

㉑ :158 `**새 엔티티 kind(저자·기관 예정 — E1, 커밋 33bf46e·519738f)**` → `**새 엔티티 kind(기관 예정 — E1, 커밋 33bf46e·519738f · 저자 적용 2026-09)**`

㉒ :159의 `정의 7자리 — \`entity-kind-tables.ts\`의 ENTITY_KIND_TABLES(테이블·컬럼 좌표)·ENTITY_NOT_FOUND·PASS_D_ALLOWED_TOOLS / \`entity-kind-ui.ts\`의 ENTITY_PAGE_HREF·ENTITY_MARKDOWN / \`prompts.ts\`의 PASS_D_NOUN·PASS_D_SECTION_LABELS. 인덱싱 6자리는` → `정의 **9자리** — \`entity-kind-tables.ts\`의 ENTITY_KIND_TABLES(테이블·컬럼 좌표 — link.quotes는 \`AnyPgColumn | null\`: 링크 테이블에 quotes가 없는 kind(paper_authors)를 null로 표면화)·ENTITY_NOT_FOUND·PASS_D_ALLOWED_TOOLS·**ENRICH_SCHEDULE**(Pass D 주기 정책 — on_demand kind는 PeriodicKind 좁힘으로 주간 D에서 tsc 배제, 저자 사이클 신설) / \`entity-kind-ui.ts\`의 ENTITY_PAGE_HREF·ENTITY_MARKDOWN / \`prompts.ts\`의 PASS_D_NOUN·PASS_D_SECTION_LABELS / \`entity-labels.ts\`의 **SECTION_LABEL_BY_KIND**(절 제목 — 저자 사이클에서 수동 자리였던 것을 tsc 자리로 전환). 인덱싱 6자리는`

㉓ :160 끝 `빠뜨리면 그 레인만 있는 논문에서 블록 전체 무성 생략).` → `빠뜨리면 그 레인만 있는 논문에서 블록 전체 무성 생략) · **레인이 아닌 kind는 허브 항목 면제**(저자 실측: position 순서가 의미인 서지 축은 헤더 저자 줄 링크만 — paper-hub-data·EntityLaneChips·래퍼 조건 무변) · Pass D 밖 kind(on_demand)는 프롬프트 게이트·시드 경로 대신 **검증기 select가 편입 조건**(저자: paper_authors ≥ AUTHOR_ENTITY_MIN_PAPERS — 별도 플래그 없음) · terms.ts 라벨은 기존 항목이 있으면 추가 0(저자 실측).`

㉔ :166 `**새 검증기(저자·기관 — E3, 커밋 d383328·cfd0ef6)** — **팩토리 1줄 등록이 전부**(러너·집계·로그·count 자동 수용 — 빈 스텁 실측).` → `**새 검증기(기관 예정 — E3, 커밋 d383328·cfd0ef6 · 저자 검증기 등록 2026-09)** — **팩토리 1줄 등록이 전부**(러너·집계·로그·count 자동 수용 — 빈 스텁 실측 → 저자 검증기가 실증). 수렴 마커는 카드 status 전이 **또는 엔티티 행 마커**(authors.identity_checked_at·profile_refresh_requested_at — apply 첫 문장 가드 UPDATE) + 재시도 상한(verify_attempts < 3, noteAttempt 훅).`

㉕ :167 끝 `어휘 확장 시 정확히 2자리(OUTCOME_KEY satisfies·라벨 Record).` → `어휘 확장 시 정확히 2자리(OUTCOME_KEY satisfies·라벨 Record) + 요약 키를 분리하면 job-runs NoteRunSummary·summarizeRun pick·트립와이어 테스트(저자: +3키 vProfiled·vCorrected·vAmbiguous). 옵셔널 훅 2(\`noteAttempt\`·\`targetNote\`)는 미구현 = 무동작(벤치마크 바이트 불변).`

㉖ :168 `- 수동/이월: 요약 키 공용 합산(둘째 검증기 스펙으로 명시 이월)·예산 목록 순서 기아(뒤 검증기 굶김 — 주석 근거)·defaultHttpCheck 공용 승격 판단·local-evidence spellings 공급 관례(이름·slug·붙임 표기).` → `- 수동(저자 사이클에서 이월 4건 해소): 요약 키는 검증기별 분리(failedV·vUnparsed는 공용 유지 — 로그 ref \`author/<slug>\`가 kind를 말한다) · 예산 목록 순서 기아는 단일 노브 유지 + 러너 로그 2줄("예산 소진 — … 건너뜀"·선별 줄 name) + /status "저자 검증 대기" 카드 + 초기 소진 CLI(\`--verify-limit N\`) · defaultHttpCheck는 \`src/verify/http-check.ts\`로 승격(둘째 소비자 발생 = 조건 충족) · local-evidence spellings 관례는 저자 미사용(저자 로컬 증거 = \`verify/author/local-evidence.ts\` overlap k/N — V 스펙 §4 "재사용 가능 유일 조각" 예측은 빗나감, 정직 기록).`

㉗ §4 :201 `때 재평가. 위 확장 체크리스트가 위험 완화의 실측 지도).` → `때 재평가 → **저자(4종째) 재평가 2026-09: 유지**. authors 행에 hard delete 경로가 없어(src/corpus/delete-paper.ts는 paper_authors 링크만 정리·authors 행 무접촉 — \`grep -rn "delete(authors)" src/\` 0건 실측) entity_sections/revisions(author)·author_identity_revisions(FK cascade) 고아가 생길 경로가 없다. 무결성은 여전히 로더 규율(ENTITY_KIND_TABLES 조인). 위 확장 체크리스트가 위험 완화의 실측 지도).`

㉘ §5 :246 `**추천 순서**: S(수리+경계 위반) → E(확장 준비 — 저자·기관 선행 조건) → 저자·기관(K+E 공동 사이클` → `**추천 순서**: S(수리+경계 위반) → E(확장 준비) → 저자(**완료 2026-09** — 기관 씨앗 3층 확보: authors.current_affiliation 'llm' / s2_affiliations / paper_authors.affiliation) → 기관(K+E 공동 사이클`

㉙ :247 `규약 첫 적용). 이후 모든 사이클은 §2 세션 운영 규약을 따른다.` → `규약 둘째 적용 — 저자 사이클의 체크리스트 실측을 브리프 재료로) → Pass C. 이후 모든 사이클은 §2 세션 운영 규약을 따른다.`

확인: `git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md | grep -c "^[+-]"` → 변경 줄 수가 위 항목 수(±)와 맞는지 눈검수 · 줄바꿈 외 의도치 않은 변경 0.

- [ ] **Step 7: 커밋(문서분)**

```
git add docs/ARCHITECTURE.md
git commit -m "docs: T8 — ARCHITECTURE 저자 사이클 개정(소유권 표 5종+원장·체크리스트 9자리·레인 면제·훅 등재·R10 재평가 유지)"
```

---

**이하 운영 순서 — 코디네이터 전담(서브에이전트 금지 · 실DB·러너·병합)**

- [ ] **Step 8: 선행(사이클 시작 시 — 이미 했으면 확인만)**
  - 브랜치: `git checkout -b author-entity`(작업 트리의 다른 세션 미커밋 변경은 그대로 따라온다 — 커밋마다 경로 지정).
  - 러너 비활성(러너는 체크아웃 브랜치를 돎): /status "노트 배치 정책" → "활성" 체크 해제 → 저장. 확인: `docker exec ah-db-1 psql -U paperwiki -d paperwiki -c "SELECT enabled, verify_limit_per_run, run_now_requested FROM note_run_policy"` → `f | 0 | f`.
  - **0045 적용 시점 = T1 커밋 직후, dev 서버 정지 상태에서**(T1이 authorSlug·insert 2곳 slug 부여를 선취했으므로 T2를 기다릴 이유가 없다). 순서 함정: T1 코드가 먼저 돌면 `select().from(authors)` 전열 조회가 없는 컬럼을 읽어 500(0043 함정), 반대로 마이그레이션이 먼저면 구 코드는 새 컬럼을 모를 뿐 무해 — 그래서 **dev 정지 → migrate → T1 코드로 기동**. `taskkill //F //T` 트리(운영 함정 ②; 러너도 꺼져 있어 쓰기 0) → `npm run db:migrate` → `docker exec ah-db-1 psql -U paperwiki -d paperwiki -c "SELECT count(*) FROM authors WHERE slug IS NULL"` → `0` · `SELECT count(*), count(DISTINCT slug) FROM authors` 두 수 일치 → dev 기동(`npm run dev`, 워커 코드 변경분 반영 — 함정 ⑤). "already exists"로 죽으면 `__drizzle_migrations` 정합(함정 ③).

- [ ] **Step 9: 사이클 종료 검증 — 전량·tsc·페이지 200**
  - `npx tsc --noEmit`(출력 없음) · `npx vitest run`(`Tests N passed` — N 기록).
  - `curl -s -o /dev/null -w "%{http_code}\n" localhost:3000/status` → `200` · `curl -s localhost:3000/status | grep -c "저자 검증 대기"` → `1`(스냅샷 선충전 전이라 카드 숫자는 0 — 최초 버킷이 profile_snapshot을 요구).

- [ ] **Step 10: 스냅샷 선충전(주간 authors 스텝 1회 — LLM 0)**
  - `curl -s -X POST localhost:3000/api/harvest -H "Content-Type: application/json" -d "{\"authors\":true}"`(또는 /status "수동 실행 → 저자" 버튼 — 같은 `harvestAuthorProfiles`·같은 `authorHarvestDeps`, T2 동일성 핀). 소요 ≈ 110×2호출×1.1s ≈ 4분(Top 10 합집합 포함). 응답 JSON `authorsUpdated`(T2가 구 `topAuthorsUpdated`를 개명 — 소비처 0 실측) ≥ 110.
  - 확인: `SELECT count(*) FROM authors WHERE profile_snapshot IS NOT NULL` ≥ 110 · `SELECT count(*) FROM authors WHERE profile_snapshot IS NOT NULL AND (profile_snapshot->>'truncated')::boolean` 기록(절단 저자 수 — 겹침 판정 불가 후보) · /status 카드 "저자 검증 대기" = **110**(±3편 도달 변동) · 실행 이력 줄 `저자 · 성공 · 결과 N`.

- [ ] **Step 11: 1종 실측(판정 품질 관찰 — 예산 1)**
  - `npm run notes:run -- --pass v --verify-limit 1`(정책은 아직 비활성 — CLI 명시 예산이 정책과 무관하게 돈다; 같은 시간에 수확(S2)을 겹치지 않는다 — R-d). 최초 버킷 순서 = 편수 desc → slug asc라 8편 저자 2명 중 slug 앞선 쪽이 첫 대상. Naman Goyal(8편·오해소 의심)이 둘째면 `--verify-limit 2`로 한 번 더 — 겹침 0/N 경로 관찰이 목적.
  - 로그 기대: 선별 줄에 `author`·대상 줄 `initial · 서재 8편 · 스냅샷 있음`(targetNote — 겹침 k/N은 훅이 db 없이 동기라 싣지 않는다; 겹침은 프롬프트 본문·원장 evidence에서 확인) · `완료(Pass V) author/<slug> → 프로필(<slug>) — 카드 8장·initial·links n·…` 또는 `→ 교정(…)`/`→ 모호(…)`.
  - 검수 SQL: `SELECT slug, name, identity_verdict, verify_attempts, current_affiliation, jsonb_array_length(coalesce(links,'[]')) AS links FROM authors WHERE identity_checked_at IS NOT NULL ORDER BY identity_checked_at DESC;` · `SELECT action, verdict, actor, reason FROM author_identity_revisions ORDER BY created_at DESC LIMIT 5;` · `SELECT entity_kind, section_key, action FROM entity_revisions WHERE entity_kind='author' ORDER BY created_at DESC LIMIT 4;` · 브라우저 `/authors/<slug>`(누구인가 절·링크 카드·정체성 블록·서재 밖 표 2개) · `/status` 이력 요약에 `저자 프로필 1`(또는 `저자 교정 1`/`저자 모호 1`).
  - 판정 문안·links reason·PII 게이트가 어긋나면 **여기서 프롬프트를 손본다**(T5 리뷰 라운드 — 초기 소진 전 유일한 기회).

- [ ] **Step 12: 초기 소진 — `--verify-limit 30` ×4회 수동(결정 10)**
  - 회차마다: `npm run notes:run -- --pass v --verify-limit 30` → /status 카드 110→80→50→20→0(교정 저자는 스냅샷 null이 되어 카드에서 빠졌다가 Step 13 재수확 후 갱신 버킷으로 재등장) · 이력 요약 `Pass V N · 저자 프로필 a · 저자 교정 b · 저자 모호 c (· Pass V 파싱실패 d)` 기록 · 회차 사이에 **교정·모호 목록 눈검수**(`SELECT slug, name, identity_verdict, (SELECT reason FROM author_identity_revisions r WHERE r.author_id=a.id ORDER BY created_at DESC LIMIT 1) FROM authors a WHERE identity_verdict IN ('corrected','ambiguous')`) — 오교정이면 `/authors/<slug>` 정체성 블록의 [되돌리기]로 즉시 복원(원장 revert 행 확인).
  - 파싱실패·예외 저자는 `verify_attempts`가 오르고 3회면 버킷에서 빠진다: `SELECT slug, verify_attempts FROM authors WHERE verify_attempts >= 3` → 있으면 페이지 배지 "자동 처리 3회 실패" 확인 후 "정체성 재검증" 버튼으로 1회 재시도(사용자 명시 행위).

- [ ] **Step 13: 교정 저자 2단 수렴(결정 6 — 교정 b > 0일 때만)**
  - Step 10과 같은 `POST /api/harvest {authors:true}` 1회(교정 저자는 `author_fetched_at IS NULL`이라 재수확 대상) → /status 카드에 b명 재등장(버킷 2 refresh) → `npm run notes:run -- --pass v --verify-limit <b>` → 첫 프로필 작성 확인(`profile_snapshot_at_refresh IS NOT NULL`).

- [ ] **Step 14: 정책 평시값 + 러너 재활성**
  - /status "노트 배치 정책" → 회당 검증(V) **5** · "활성" 체크 → 저장. 확인 SQL: `SELECT enabled, verify_limit_per_run FROM note_run_policy` → `t | 5`. 다음 OS 틱(60분) 뒤 `SELECT job, ok, summary FROM job_runs WHERE job='notes' ORDER BY started_at DESC LIMIT 1`로 무해 확인(대상 0건이면 기록 없음이 정상).

- [ ] **Step 15: 통합 검문 4항(ARCHITECTURE §2 규약 3)**
  - ① 커널 diff: `git diff master..author-entity --stat -- src/db/schema.ts drizzle/ src/app/terms.ts src/app/nav-back.ts src/events src/llm` → schema·drizzle만(terms 추가 0이 실측과 일치) → 전량 스위트는 Step 9로 이행됨.
  - ② 수출 경계 시그니처 diff: `git diff master..author-entity --stat -- src/verify/verifier.ts src/verify/run-verify.ts src/ops/job-runs.ts src/classify/entity-kind-tables.ts src/classify/entity-labels.ts src/notes/prompts.ts src/notes/types.ts src/ingest/harvest.ts src/ingest/semantic-scholar.ts src/ops/weekly-steps.ts` → 각 파일의 통보분이 Step 6 ⑧·⑮·㉕·㉖에 적혀 있는지 대조.
  - ③ 소유 밖 테이블 쓰기: `grep -rn "update(authors)\|insert(authors)\|delete(authors)" src/ --include=*.ts --include=*.tsx` → 허용 목록 = `src/ingest/authors.ts`·`src/ingest/harvest.ts`(C) · `src/verify/author/apply.ts`·`src/app/api/authors/[id]/*/logic.ts`(K 명시 예외 — 표 ⑰) · 그 밖 0. `grep -rn "updatePolicy" src/app/api/authors` → refresh·reverify logic만(runNowRequested true — 표 ⑱). `grep -rn "update(noteRunPolicy)\|insert(noteRunPolicy)" src/ --include=*.ts` → `src/notes/policy-store.ts`만.
  - ④ 문서 갱신 = Step 6·16.

- [ ] **Step 16: 완료 배너 + 마감 커밋 + master 병합**
  - `docs/ARCHITECTURE.md` :240(E 사이클 완료 절의 마지막 줄 `무게이트(dedup:null로 표면화)·ENTITY_NOUN은 terms.ts G-3 소유와 충돌해 미도입.`) 아래·`### G — 성장 관측` 앞에 삽입(각 `<…>`는 Step 9·12·13·git log 실측값으로 채운다 — 빈칸으로 커밋하지 않는다):
    ```
    ### ~~A — 저자 엔티티 사이클~~ **완료(<YYYY-MM-DD> · author-entity 병합)** — T1~T8 전부 이행
    커밋 <n>개(태스크 7 × 본체+리뷰 라운드 + 운영 T8): <해시 목록 — 태스크별>. 테스트 1689→**<N>** ·
    4번째 kind 'author'(§2 체크리스트 첫 적용 — tsc 정의 7→9자리·수동 자리 전수 대응·허브 레인 의식적 비적용) ·
    둘째 검증기 author(팩토리 1줄 + 옵셔널 훅 2 + outcome 어휘 +3 + 요약 키 +3) · /authors/[slug] 프로필 페이지 ·
    author_identity_revisions 원장(행 단위 되돌리기) · 초기 소진 실측(§12 30×4): 대상 <110> → 프로필 <a>·교정 <b>·모호 <c>·
    파싱실패 <d>(재시도 소진) · 되돌리기 사용 <e>건 · 스냅샷 절단(truncated) 저자 <f>명 · 1종 소요 <s>초.
    ```
  - `git add docs/ARCHITECTURE.md && git commit -m "docs: 저자 엔티티 사이클 마감 — 완료 배너·초기 소진 실측 기록(프로필 a·교정 b·모호 c)"`
  - `git checkout master && git merge --no-ff author-entity -m "merge: 저자 엔티티 사이클 — 4번째 kind author·둘째 검증기·프로필 페이지·정체성 원장(T1~T8)"` → `npx vitest run` 초록 재확인 → dev 재시작(워커 핫리로드 안 됨 — 함정 ⑤) → `/status` 200·카드 확인.
  - 병합 후 `git diff --ignore-cr-at-eol HEAD~1 -- docs/ARCHITECTURE.md`로 문서 변경이 의도분뿐인지 최종 확인.

---


---

## Self-Review 메모(코디네이터)

- **스펙 커버리지**: §3(저장·마이그레이션·enum) → T1 / §4.1~4.5·4.7(검증기 4조각·수렴·훅 구현) → T5 / §4.6·4.8(outcome +3·로그 2줄·요약 키) → T3 / §4.5 공용 절 쓰기 → T4 / §5.1·5.2 → T5 / §5.3·5.4·§7 API → T6 / §6(ENRICH_SCHEDULE·PeriodicKind·라벨 export) → T1 / §7 상태기·§9 전체 → T7 / §8 전체 → T2 / §9 /status·§10·§12·§13 → T8 / §11 (1)(2)→T1·(3)(12)(17)→T2·(5)(13)(14)→T3·(10)→T4·(4)(6)~(9)(11)(12)→T5·(15)→T6·(16)→T7. 커버리지 검사가 잡은 유일한 누락(§6 배너 처방 문구)은 D16으로 범위 밖 확정(스펙 §15 정정).
- **자리표시자**: 초안 8개 grep 0(TBD/TODO/"동형" 복제 지시 없음). 의도된 채움 지시 3곳(T1 커밋 B 본문의 컴파일 실험 원문·T8 완료 배너 수치·T5 프롬프트 규율 문구)은 완료 조건에 `grep '<' 0` 확인이 붙어 있다.
- **타입 일관성**: 검사 1이 잡은 어긋남 전부 D1~D20으로 닫음 — `SectionProposals` 단일 원천(T4 → T5 별칭), `s2IdTakenByOther` 단일 원천(T5 → T6 재수출), 취소 API DELETE(T6 ↔ T7), `formatSnapshotDiff` 어휘(T2 → T5·T7), `parseAuthorVerdict` ctx(T5), `SectionWriteTally` 6칸(T4 → T5), `RunVerifyDeps.s2AuthorExists`(T3 → T5 테스트), `VERIFIER_FACTORIES` 길이 단언(T5).
- **커널 접촉**: T1(schema enum·authors 컬럼·원장 테이블·entity-kind-tables·entity-labels·prompts export) · T3(verifier 계약·요약 키) — 둘 다 독립 태스크로 분리, 전량 스위트 + tsc 완료 조건. 통합 검문 4항은 T8.
- **⚠ 운영 함정 재게시**: 0045 적용은 dev 정지 상태에서 T1 커밋 직후(D8) · 러너는 체크아웃 브랜치를 돎(비활성) · 마이그레이션 적용·`claude -p` 실측·master 병합은 코디네이터만 · 작업 트리의 타 세션 미커밋 변경은 건드리지 않고 `git add` 경로 지정.
