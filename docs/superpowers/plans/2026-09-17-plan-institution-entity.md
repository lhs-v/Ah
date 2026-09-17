# 기관 엔티티 사이클 구현 플랜

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) 구문.

**Goal:** 서재 논문의 소속 씨앗 4층(저자 현 소속·S2 소속·논문별 소속·CWC 논문 기관)을 별칭 원장으로 정본 기관에 접고, 기관마다 연구 방향 궤적(연도×영역)·LLM 프로필(갱신 이력)·저자 유입/유출을 보여 주며, 미지 표기의 승격과 프로필을 검증 라인(V)의 셋째 검증기 한 자리로 자동화한다 — 5번째 kind `institution`·셋째 검증기·API 4종·페이지 2.

**Architecture:** 스펙 `docs/superpowers/specs/2026-09-17-institution-entity-design.md`(§0 사용자 결정 6건)가 진실 원천. 결정은 `institution_aliases` 한 원장에만 산다(규칙 rule · LLM llm · 사용자 manual · 대기 pending). `paper_institutions`는 그 원장을 읽어 통째로 다시 만드는 **파생** 테이블이고, 이동·궤적은 조회 시 계산한다. LLM 접촉은 V 기관 검증기 한 자리(promote 묶음 20 = 호출 1 · initial/refresh 프로필)뿐이고 수렴은 aliases.source 전이와 institutions 마커 2개. 그래프 통계의 normalizeOrg는 원장 조회로 흡수된다(별칭 규칙 한 벌).

**Tech Stack:** Next.js 16 App Router · TypeScript strict ESM · Drizzle · PGlite(createTestDb) · Vitest · `claude -p`/codex(공급자 모듈 경유, WebSearch) · 소형 그래프는 자체 결정론 배치(d3-force 미사용 — D10).

**Spec:** `docs/superpowers/specs/2026-09-17-institution-entity-design.md`(§2 실측·§3~§9가 정본·§11 운영).

## Global Constraints

- 상수(schema): `INSTITUTION_ENTITY_MIN_PAPERS = 3` · `INSTITUTION_PROMOTE_BATCH = 20` · `INSTITUTION_MAX_DEPTH = 2` · `INSTITUTION_LINK_KINDS = ["homepage","research","github"]` · `INSTITUTION_ALIAS_SOURCES = ["pending","rule","llm","manual"]` · `INSTITUTION_ALIAS_LAYERS = ["author_affiliation","paper_org","current_affiliation"]` · `INSTITUTION_ALIAS_ACTIONS = ["promote","reassign","revert","skip"]` · `PAPER_INSTITUTION_VIA = ["author_affiliation","paper_org"]`.
- 정규화는 **정확 일치 또는 단어 경계 토큰 일치**만(부분 문자열 포함 규칙 금지 — §4). 전처리 결과는 비교 키일 뿐 저장하지 않는다. `institution_aliases.raw`는 trim만 한 원문.
- `paper_institutions`는 파생 — 모든 별칭 변경 경로(씨앗 적용·승격 apply·재지정·되돌리기·주간 재수확 뒤)가 **같은 트랜잭션에서 통째로 재구축**(증분 갱신 없음). papers.org는 그 논문에 author_affiliation 링크가 하나도 없을 때만 보탠다(§7).
- 결정은 aliases에만 — 재구축은 aliases를 읽기만 한다. `manual`은 규칙 재적용·LLM이 덮지 않는다. 되돌리기는 최신 미되돌림 원장 행만(§3.3·§6).
- parent·merged_into 체인 깊이 ≤ 2·순환 금지 — DB 제약이 아니라 apply·API 가드(미지 slug·위반은 null 강등 + reason, API는 거부)(§3.1·§5.5).
- 검증기: promote 묶음 = 호출 1 = 예산 1 · 세 버킷 공통 `verify_attempts < 3`(aliases·institutions 각자 카운터) · apply 첫 문장은 가드 UPDATE(0행 → failed, attempts 안 셈) · outcome `promoted`→`vPromoted`(신규 6자리), 프로필은 `profiled`→`vProfiled` 공용(§5).
- kind 등록 9자리(tsc): ENTITY_KIND_TABLES·ENTITY_NOT_FOUND·PASS_D_ALLOWED_TOOLS·ENRICH_SCHEDULE(`on_demand`)·ENTITY_PAGE_HREF·ENTITY_MARKDOWN·PASS_D_NOUN·PASS_D_SECTION_LABELS·SECTION_LABEL_BY_KIND + enum 2곳 + terms `institutions`(§9).
- 페이지: /institutions(카드 + 소형 이동 그래프, /graph 계약 무접촉) · /institutions/[slug](헤더·절·갱신·궤적·논문·저자·유입유출·별칭 표). 논문 페이지 소속 칩·팔레트 검색은 **이월**(타 세션 미커밋 파일)(§8·§13).
- 구현자 제약(모든 태스크): `claude -p`·codex 실행 금지(실측은 코디네이터) · 실DB 쓰기 금지·마이그레이션 적용 금지(생성은 T1) · dev 서버 재시작 금지 · 실 네트워크 금지 · 작업 트리의 타 세션 미커밋 변경 무접촉(src/review/·src/app/review/·src/app/inbox/*·src/app/api/palette/route.ts·src/app/graph/graph3-client.tsx·src/app/home/revisit-quote.tsx·src/app/nav-back.ts·src/app/papers/[id]/page.tsx·reader-shell.tsx·src/app/terms.ts(한 줄 삽입은 코디네이터 커밋)·package.json(스크립트 한 줄은 코디네이터 커밋)·src/graph/mode-copy.ts·src/insights/·tests/graph/mode-copy.test.ts·tests/inbox/·tests/insights/·tests/review/·tests/home/nav-back.test.ts) · `git add` 경로 지정 · `.claude/`·`storage/`·`output/`·`.superpowers/` 커밋 금지 · 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`(`git commit -F`, BOM 금지) · ARCHITECTURE.md는 Edit 단일 줄 치환만.

---

## 파일 구조

```
src/db/schema.ts                                 # institutions·institution_aliases·institution_alias_revisions·paper_institutions · enum 2곳 · 상수·타입
drizzle/0047_institution_entity.sql              # 생성만(적용은 코디네이터)
src/classify/entity-kind-tables.ts               # institution 4표(TABLES·NOT_FOUND·ALLOWED_TOOLS·ENRICH_SCHEDULE on_demand)
src/app/entity-kind-ui.ts · src/app/entity-labels.ts · src/notes/prompts.ts · src/app/terms.ts   # 나머지 5자리 + 라벨
src/institutions/normalize.ts                    # 신설(순수): 전처리·씨앗표·토큰 일치·classifyRaw
src/institutions/slug.ts                         # 신설(순수, T4): institutionSlugBase·pickInstitutionSlug — apply·API 한 원천
src/institutions/hierarchy-guards.ts             # 신설(순수, T4): resolveHierarchy — apply 강등·API 409 한 원천
src/institutions/rebuild.ts                      # loadAliasMap·rebuildPaperInstitutions(파생 전량 재구축)
src/institutions/seed.ts                         # applySeedAliases(세 층 raw 수집 → rule|pending, 기관 upsert, 재구축)
src/institutions/movement.ts                     # institutionMovements·collapseToParent
src/institutions/trajectory.ts                   # institutionTrajectory(연도×영역·misc)
src/institutions/snapshot.ts                     # computeInstitutionSnapshot·diff·format
src/graph/query2.ts (extractOrgs) · src/graph/map-stats.ts (normalizeOrg 삭제)   # 별칭 원장 흡수
scripts/institutions-seed.ts                     # 시드 CLI(코디네이터 실행)
src/verify/verifier.ts · run-verify.ts · src/ops/job-runs.ts   # outcome promoted·vPromoted·팩토리 등록
src/verify/institution/{select,prompt,parse,apply,factory}.ts  # 셋째 검증기
src/app/api/institutions/[id]/refresh · aliases/[raw] · aliases/[raw]/revert · aliases/repromote   # API 4(logic+route)
src/classify/lens-queries.ts                     # institutionList·institutionDetail
src/app/institutions/{page.tsx,[slug]/page.tsx,movement-graph.tsx,trajectory-bars.tsx,alias-table.tsx,institution-client.ts,…}
src/app/entity-refresh-button.tsx · entity-refresh-state.ts   # 저자 버튼·상태기 일반화(저자 동작 불변)
src/ops/status-data.ts · src/app/status/page.tsx # 기관 검증 대기 카드
tests/institutions/* · tests/verify/institution-* · tests/api/institution-* · tests/home/institution-* · 기존 핀 갱신
```

---

## 0. 플랜 생산 방식·코디네이터 결정(구현자는 이 절을 먼저 읽는다)

이 플랜의 태스크 절 7개는 **코드를 직접 읽은 초안자 7명**(T1·T3·T4 fable, 나머지 opus)이 스펙 절을 단계로 옮긴 것이고, 심볼 일관성·스펙 커버리지 검사 2인이 잡은 것을 코디네이터가 아래 결정으로 닫아 초안에 반영했다. 초안자가 절 끝에 남긴 "계약 이의"는 전부 여기서 판정했다 — 절 본문이 결정과 어긋나면 **이 표가 이긴다**.

| # | 결정 | 근거·영향 |
|---|---|---|
| D1 | slug·기관 생성 한 원천 = **T4가 `src/institutions/slug.ts`**를 만든다(테스트 동반): `institutionSlugBase(name): string`(kebab, 빈 base "institution") · `pickInstitutionSlug(name, taken: ReadonlySet<string>): string`(충돌 `-2`,`-3`… 스펙 §3.1 "-N"). T3는 만들지 않는다. T5 PATCH `newInstitution`은 tx 안에서 `institutions` 전량 읽기 → `resolveHierarchy` → `pickInstitutionSlug` → INSERT 순으로 import만 한다(`createInstitution`·`canParent`·`institutionSlug`는 없는 심볼 — 삭제). | CHECK-symbols S8: T4가 이미 순수 함수+테스트로 풀었다. 저자 `authorSlug`는 `-<id8>` 접미라 기관은 별도 함수. |
| D2 | 계층 가드 한 벌 = **T4가 `src/institutions/hierarchy-guards.ts`**(경로는 verify/ 아래가 아니라 institutions/ — API도 쓴다)에 순수 `resolveHierarchy(nodes, selfId, input): {parentId; mergedIntoId; demoted: {field; reason: "unknown"\|"depth"\|"cycle"}[]}`. apply는 강등(null + reason), T5 API는 `demoted.length > 0`이면 **409**(`DEPTH_EXCEEDED_ERROR` 문구 T5 소유). | 저자 identity-guards 관례(한 술어 한 거처). INSTITUTION_MAX_DEPTH=2. |
| D3 | `parseInstitutionVerdict(raw, ctx)`의 ctx = `{mode:"promote"; raws: string[]} \| {mode:"initial"\|"refresh"}` · promote verdict에 `dropped: number` · profile verdict `links: InstitutionLink[] \| null`(parseLinks 계약 그대로). | T4 이의 1~3 채택 — 묶음 밖 raw 폐기는 파서가, 폐기 수는 resultLogParts로. |
| D4 | `countInstitutionVerifyTargets(db)` = `{promote: <pending 표기 수>, profile: <버킷 2·3 기관 수>}`. /status 카드 hint는 `ceil(promote / 20)`로 남은 호출 수를 함께 말한다. | T4·T7이 같은 단위(표기 수)를 골랐다 — 사람이 훑을 양. |
| D5 | 주간 재수확 뒤 훅 = **`applySeedAliases`**(`src/ops/weekly-steps.ts` s2 스텝 끝, 재구축 포함), `rebuildPaperInstitutions` 직접 호출 아님. `rebuildPaperInstitutions(db: Db)`(Tx 별칭 없음 — 안에서 transaction, 중첩은 savepoint) · `loadAliasMap(db, institutionsById?)` 선택 인자 허용. | 새 raw가 pending으로 **인입**돼야 §12 완화가 성립(T3 이의). |
| D6 | 규칙(rule) 판정은 `institution_alias_revisions` 행을 **남기지 않는다** — 증거는 `aliases.source='rule'`·`decided_at`. actor enum의 `rule` 값은 스펙 §3.3 어휘 보존(생산자 없음을 schema 주석에 기록). | 원장은 결정이 **바뀔 때**의 기록(§3.3 action 어휘에 초기 규칙 자리 없음). |
| D7 | `matchSeed` 동점(최다 토큰 후보가 둘 이상, 서로 다른 기관) → `null`(pending) · `matchSeed`는 mergedInto를 해소하지 않는다(흡수 접힘은 T3 `loadAliasMap`). 씨앗 31기관·52표기. | T2 이의 — 오접보다 대기가 싸다. |
| D8 | T5 API 세부: refresh 409 순서 **흡수 먼저** → 최초 대기 · 재지정 대상이 흡수된 기관이면 409 · revert 대상 술어에 actor 제한 없음(rule·llm·user 전부) · **revert의 revert 금지**(최신 행 `action='revert'`면 409 — T6 `canRevert`와 같은 술어) · repromote는 재구축을 부르지 않는다(매핑 불변) · `isUuid`·`runNowResponse`·`VERIFY_BUDGET_ZERO_WARNING`은 author-identity에서 **재수출**(복사 금지). | T5 이의 2·4, T6 이의 4 정합. |
| D9 | `aliases/[raw]` route는 `decodeURIComponent`를 **걸지 않는다**(Next가 params를 디코드 — raw의 `%`가 URIError를 낸다). 인코드 한 겹 `aliasRawParam(raw)`만 정본. `/`가 든 raw 1건은 운영 단계(§11 별칭 표 훑기)에서 실기 확인, 실패 시 body로도 raw를 받게 route만 넓힌다. | T5 이의 3. |
| D10 | 소형 그래프 레이아웃 = **자체 결정론 배치**(`layoutMovementGraph` — 난수 0 고정 반복, d3-force 미사용). `package.json`은 무접촉·d3-force 미설치·force-config에 힘 설정 없음. 스펙 §8 문언 정정. | T6 이의 1. |
| D11 | T6 추가 수출 채택: `institutionAliasSummary(db)`(목록 페이지 pending 한 줄) · `AuthorDetail.affiliationInstitutions` +1(저자 헤더·타임라인 링크, `tests/home/author-blocks-render` 픽스처 1줄 동반). nav 탭 칸은 늘리지 않는다(Explore `activePrefixes` 한 줄만 — `nav-tabs.test.ts` 5칸 핀). | T6 이의 2·3·6. |
| D12 | 코디네이터 한 줄 커밋 3곳(타 세션 미커밋 파일): `src/app/terms.ts` `institutions` 키(T1 뒤) · `package.json` `institutions:seed`(T3 뒤 — 그 전엔 `npx tsx --env-file=.env.local scripts/institutions-seed.ts`) · `src/app/nav-back.ts` `/institutions` 허용·라벨 2줄(타 세션 변경 커밋 뒤 — 선택). 구현자는 Edit 삽입까지만. | 무접촉 규율. |
| D13 | `institutions.profile_snapshot`·`profile_snapshot_at_refresh`의 생산자는 **T4 apply만**(가드 UPDATE에서 `computeInstitutionSnapshot` 결과를 둘 다에 씀). T3 재구축은 스냅샷을 쓰지 않는다. 기관 파서에 PII 게이트 없음(사람 대상 아님). | T4 이의 7·8. |
| D14 | T1 세부 채택: `beforeId`·`afterId` FK 없음(null = "기관 아님") · `institutionAliases.institutionId`·`paperInstitutions.institutionId` cascade 없음(기관 삭제 경로 없음) · `PaperInstitutionVia` 타입 export. 기존 테스트 빨강은 `tests/classify/entity-kind-tables.test.ts` ENTITY_KINDS 핀 1건(T1이 갱신). | T1 실측. |
| D15 | 절 라벨은 **두 객체**: `INSTITUTION_SECTION_LABEL`(prompts.ts — 프롬프트용 긴 형, PASS_D_SECTION_LABELS.institution)과 `SECTION_LABEL_BY_KIND.institution`(entity-labels.ts — 화면용 짧은 형). 스펙 §9 "같은 상수" 문언 정정 · T7 ARCHITECTURE 문안도 "두 층(프롬프트/화면) — 저자 AUTHOR_SECTION_LABEL 관례"로. | 저자 선례가 이미 두 층(prompts.ts:235 도크 "화면 라벨이 아니라 프롬프트용 문구"). |
| D16 | 되돌리기 대상 = `institution_alias_revisions` **created_at desc 1행**(id 동률 가르기 없음 — id는 random uuid라 순서 보장 없음). "동시각" 테스트 케이스는 **삭제**. 한 트랜잭션이 원장 행을 둘 만들지 않는다(재지정 1행·revert 1행). | CHECK-coverage B2 — 플레이키 제거. |
| D17 | 검문 단계 3줄을 T7 통합 검문에 추가: 허브 무변(`git diff master..institution-entity --stat -- src/app/papers src/classify/paper-hub-data.ts` → 0) · slug 불변(`grep -rn "slug:" src/institutions src/verify/institution src/app/api/institutions` 중 UPDATE set 0건) · 웹 서버 무호출(`grep -rn "callProvider\|httpCheck\|fetch(" src/app/api/institutions` → 0). 승격 첫 시험 회차는 `--provider claude` 명시, 배너 커밋 전 `<` 잔류 grep. | CHECK-coverage 1-A. |
| D18 | T4 `resultLogParts`는 스펙 3칸(`기존 n·신규 n·기관 아님 n`)에 `강등·재질문·폐기`를 >0일 때만 잇는다(관례). 스펙 §5.5 문언 보강. | 마이너 수용. |
| D19 | "마지막 갱신 이후 달라진 것"은 **라이브 계산**: T6 상세 page가 `computeInstitutionSnapshot(db, id)`를 한 번 불러 `profileSnapshotAtRefresh`와 diff(저장값끼리 비교하면 영구 공백). T1 `profileSnapshot` 주석은 "apply 시점 기록(감사값) — 화면·프롬프트는 라이브 계산"으로. | CHECK-symbols S18. |
| D20 | `tests/home/entity-feed-render.test.tsx`의 institution 행 테스트는 **T1이 소유**. T7 Step은 `:67` 설명문 단언 갱신 + `entity-feed.tsx:61` 치환만. T1 이월 메모 "T6이 ·기관을 넣는다"는 T7로. | 중복 정의 제거. |
| D21 | `INSTITUTION_VERIFY_MAX_ATTEMPTS = 3`은 T1 schema 상수 묶음에 두고 T4 select·T6 lens-queries·라벨이 import(리터럴 두 벌 금지). T6 Step 3 테스트의 `entitySections.source` → `actor`("llm"). T6 `institutionAliasSummary` 테스트 시드에 pending 1행 추가(세 칸 다 살아 있는 핀). | CHECK-symbols D4~D6. |
| D22 | 원장 키 규칙은 T3 `aliasKey`(JS trim) 한 벌 — T6 lens-queries의 `raw.trim()`은 `aliasKey` import로, T4 `rawOccurrences`의 SQL `btrim`은 도크에 "ASCII 공백만" 한계 기록(허용). T4 픽스처는 T3 `tests/institutions/fixture.ts`를 재수출·확장. | CHECK-symbols D16·D17. |
| D23 | T5 Interfaces의 "T6이 쓰는 것: aliasRawParam·MERGED_BLOCKED_ERROR" 삭제(T6는 `encodeURIComponent` 인라인·자체 문구). T6 Files 헤더의 `authors/[slug]/page.tsx` 줄은 Step 7이 래퍼를 남기므로 타임라인 prop 1줄로만. | CHECK-symbols D11·D18. |
| D24 | 순서: 브랜치 `institution-entity`는 T1 앞에 코디네이터가 만든다. 코디네이터 한 줄 커밋(terms.ts·package.json·선택 nav-back.ts)은 **T3 뒤·T6 앞** 한 번. T7 운영 문구는 "T1·T3가 삽입한 줄을 커밋"으로. | 무접촉 규율. |
| D25 | 제약 소절의 무접촉 목록은 COMMON 그대로(`tests/graph/mode-copy.test.ts`만 — T3의 `tests/graph/map-stats.test.ts`·`query2.test.ts` 수정 허용). 인용 줄 오차 2건 정정(T3 `client.ts:15`, T6 `lens-queries.ts:775`·`:624`). `/` 든 raw 실기 확인은 T7 운영 단계에, "기관 아님 직접 지정 body"는 스펙 §13 이월. | CHECK-symbols D19·D20. |
| D26 | **모든 커밋 단계**는 절에 생략돼 있어도 `git commit -F <file>` + 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`(BOM 금지)·`git add` 경로 열거(디렉터리 통째 금지)다. | 커밋 규율(Global Constraints). |
| D27 | 별칭 표의 "3회 실패" 배지는 클라 라벨 모듈이 schema 값을 import하지 않고(클라 번들 규율) 서버 `InstitutionAliasRow.attemptsExhausted`(lens-queries가 `INSTITUTION_VERIFY_MAX_ATTEMPTS`로 판정)를 읽는다. `entity-refresh-state`의 `>= 3` 리터럴은 저자 코드의 바이트 이동이라 유지. `author-blocks-render.test.tsx:94` 소속 문자열 핀은 링크화로 깨지므로 href 단언으로 교체(의식적). | T6 수정자 잔여 이의 3건 채택. |

### 실행 방식·모델 배분(코디네이터)

SDD(subagent-driven-development): 태스크마다 구현자 1 → 스펙 준수 리뷰 → 코드 품질 리뷰 → 수정 라운드 → 재리뷰. 원장 `.superpowers/sdd/2026-09-17-plan-institution-entity/progress.md`. 구현자 모델은 자명한 태스크는 opus, 커널·검증기는 fable — T1 fable(enum 2곳·9자리·컴파일 실험) · T2 opus · T3 fable(파생 재구축·normalizeOrg 흡수) · T4 fable(V 계약·검증기) · T5 opus · T6 opus · T7 opus. 스펙 리뷰 opus, 품질 리뷰 T1·T3·T4 fable / 나머지 opus, 최종 리뷰 fable. 실측·마이그레이션 적용·시드 CLI·승격/프로필 회차·한 줄 커밋(D12·D24)은 코디네이터.

태스크 순서는 T1 → T2 → T3 → (코디네이터 한 줄 커밋) → T4 → T5 → T6 → T7. T2는 T1과 독립이라 T1 리뷰 중 병렬 착수 가능(파일 겹침 없음). 나머지는 순차.

---


### Task 1: 커널·스키마·kind 등록 9자리 (커널·K)

스펙 §3(3.1~3.6)·§9 전부 + §10 "통합 검문 4항" 중 tsc 9자리·인덱싱 10자리 자동 소멸 실측. 저자 플랜 T1(2026-09-16 플랜 :68-1183)의 동형 절 — 이번엔 정체성 층(S2 id)이 없고 테이블이 4개(정본·별칭 원장·되돌리기 원장·파생 링크)라 schema 단계가 길고, 소비처 전환(저자 T1 Step 6·9·10·11)은 0건이다(그 자리들은 저자 사이클이 이미 Record 파생으로 바꿔 놓았다 — Step 4에서 실측).

> **제약(공통 브리프 요약):** `claude -p`·codex 실행 금지 · 실DB 쓰기 금지(0047은 **생성만**, 적용은 코디네이터 — 0046도 실DB 미적용 상태라 순차 적용은 코디네이터 몫) · dev 서버 재시작·실 네트워크 금지 · 작업 트리 타 세션 미커밋 파일 무접촉(src/review/·src/app/inbox/*·src/app/api/palette/route.ts·src/app/graph/graph3-client.tsx·src/app/home/revisit-quote.tsx·src/app/nav-back.ts·src/app/papers/[id]/{page,reader-shell}.tsx·package.json·src/graph/mode-copy.ts·src/insights/·tests/{graph/mode-copy,inbox,insights,review,home/nav-back}*) · **`src/app/terms.ts`는 Edit로 한 줄만 삽입하고 `git add`하지 않는다(코디네이터 커밋)** · `.claude/`·`storage/`·`output/`·`.superpowers/` 커밋 금지 · ARCHITECTURE.md 무접촉(T7 소유 — 실측 기록은 커밋 메시지 본문에).
>
> **완료 조건:** `npx tsc --noEmit -p .` 0 오류 · `npx vitest run` 전량 초록(기준선 1911 + 신규) · 컴파일 실험 3건 실측(9자리·단일 항목 1자리·enum 동기 트립와이어 — **실험 1건 = 단계 1개**, Step 13·14·15) 기록이 커밋 B 본문에 · 커밋 2개(둘 다 `git commit -F <파일>` + 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>` · `git add`는 **경로 열거**(디렉터리 통째 금지) — D26) · 자리표시자 잔여 0(`git log -1 --format=%B | grep -c '<Step'` → `0`).

**Files:**
- Create: `drizzle/0047_institution_entity.sql`(+ `drizzle/meta/0047_snapshot.json` · `drizzle/meta/_journal.json` idx 47 — drizzle-kit 산출, Step 4) · `tests/db/institution-schema.test.ts`(Step 1) · `tests/home/entity-kind-ui.test.ts`(Step 17 ②)
- Modify: `src/db/schema.ts`(:262 `);` 뒤 — authorIdentityRevisions 블록 끝·ingestJobs 앞에 기관 블록 삽입(상수 9 — `INSTITUTION_VERIFY_MAX_ATTEMPTS` 포함, D21 · 타입 7 · 테이블 4) · :797-800 enum + 주석 · :840 enum · :866 passDVersion 주석 1줄) · `src/classify/entity-kind-tables.ts`(:18-21 import · :28 주석 · :106-118 뒤 institution 항목 · :126-131 · :140-148 · :161-166) · `src/app/entity-kind-ui.ts`(:28-33 · :41-47) · `src/notes/prompts.ts`(:214-217 · :237-240 뒤 신설 · :246-251) · `src/app/entity-labels.ts`(:22-27) · `src/app/terms.ts`(:22 뒤 한 줄 — **코디네이터 커밋**, D12·D24)
- Test(수정): `tests/classify/entity-kind-tables.test.ts`(:9 import · :13-15 ENTITY_KINDS 핀 — Step 10 · 말미 describe 추가 — Step 16) · `tests/home/entity-labels.test.ts`(:19-21 뒤 — Step 17 ③) · `tests/notes/prompts.test.ts`(:5 import · :337-347 뒤 — Step 17 ④) · `tests/home/entity-feed-render.test.tsx`(:70-78 뒤 — Step 18 ⑤, **T1 소유**: T7은 이 파일의 `:67` 설명문 단언만 갱신한다 — D20) · `tests/api/entity-sections-validate.test.ts`(:22-29 뒤 — Step 18 ⑥)

**Interfaces:**
- Consumes: 없음(첫 태스크).
- Produces(계약 표 "T1 → 모두" 그대로 — `src/db/schema.ts` export):
  - 테이블 `institutions`(id·slug·name·parentId·mergedIntoId·links·profileCheckedAt·verifyAttempts·profileRefreshRequestedAt·profileSnapshot·profileSnapshotAtRefresh·createdAt) · `institutionAliases`(raw pk·institutionId·source·verifyAttempts·decidedAt·layer·createdAt) · `institutionAliasRevisions`(id·raw·action·beforeId·afterId·reason·evidence·actor·revertedById·createdAt) · `paperInstitutions`(paperId·institutionId·via·authorCount).
  - 상수 `INSTITUTION_ENTITY_MIN_PAPERS = 3` · `INSTITUTION_PROMOTE_BATCH = 20` · `INSTITUTION_MAX_DEPTH = 2` · **`INSTITUTION_VERIFY_MAX_ATTEMPTS = 3`**(D21 — 재시도 상한. T4 `verify/institution/select.ts` 버킷 술어·T6 `lens-queries.ts` `institutionAliasSummary`·기관 라벨이 **여기서 import**한다. 리터럴 `3` 두 벌 금지) · `INSTITUTION_LINK_KINDS` · `INSTITUTION_ALIAS_SOURCES` · `INSTITUTION_ALIAS_LAYERS` · `INSTITUTION_ALIAS_ACTIONS` · `PAPER_INSTITUTION_VIA`.
  - 타입 `InstitutionLinkKind` · `InstitutionLink` · `InstitutionProfileSnapshot` · `InstitutionAliasSource` · `InstitutionAliasLayer` · `InstitutionAliasAction` · `PaperInstitutionVia`.
  - `EntityKind`(entity-description.ts 파생)에 `"institution"` · `ENTITY_KINDS` 5원소(마지막 institution) · `ENTITY_KIND_TABLES.institution` · `ENTITY_NOT_FOUND.institution` · `PASS_D_ALLOWED_TOOLS.institution` · `ENRICH_SCHEDULE.institution` · `ENTITY_PAGE_HREF.institution` · `ENTITY_MARKDOWN.institution` · `PASS_D_NOUN.institution` · `INSTITUTION_SECTION_LABEL`(prompts.ts export) · `PASS_D_SECTION_LABELS.institution` · `SECTION_LABEL_BY_KIND.institution` · `TERM.institutions`.

---

- [ ] **Step 0: 기준선 실측(브랜치·tsc·스위트)**

```bash
git branch --show-current          # 기대: institution-entity (코디네이터가 만든 브랜치. master면 중단·보고)
git status --short                 # 타 세션 미커밋 파일 목록을 눈으로 확인 — 아래 어느 단계에서도 건드리지 않는다(terms.ts는 Step 11 한 줄만)
npx tsc --noEmit -p .              # 기대: 오류 0 (0이 아니면 오류 파일 목록을 기록 — 전부 타 세션 파일이어야 한다)
npx vitest run 2>&1 | tail -8      # 기대: "Tests  1911 passed" 근방 — 실제 숫자 N0을 기록
tail -c 200 drizzle/meta/_journal.json   # 기대: 마지막 idx 46 · tag "0046_llm_provider"(0047 자리가 비어 있어야 한다)
```

- [ ] **Step 1: 실패 테스트 — 0047 실물 · 테이블 4 계약(PGlite)** `tests/db/institution-schema.test.ts` 신설. `createTestDb`(tests/helpers/db.ts:7-17)가 `drizzle/*.sql` 전량을 PGlite에 돌리므로 이 파일이 곧 "0047이 실제로 적용되는가"의 실증이다(저자 0045의 `tests/ingest/authors.test.ts:79` 백필 SQL 테스트와 같은 층).

```ts
/**
 * 기관 엔티티 테이블 4(기관 사이클 §3.1~3.4) — 0047이 PGlite에 그대로 적용된다(createTestDb가 drizzle/*.sql
 * 전량을 돌린다)는 실증 + 컬럼 계약(자기참조 2·별칭 pk raw·원장 cascade·링크 복합 pk·상수 어휘)의 런타임 핀.
 * 깊이 ≤ 2·순환 금지는 DB 제약이 아니라 apply·API 가드(T4·T5)다 — 여기서 검사하지 않는다(§3.1).
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import {
  institutions, institutionAliases, institutionAliasRevisions, paperInstitutions, papers,
  INSTITUTION_ENTITY_MIN_PAPERS, INSTITUTION_PROMOTE_BATCH, INSTITUTION_MAX_DEPTH, INSTITUTION_VERIFY_MAX_ATTEMPTS,
  INSTITUTION_LINK_KINDS,
  INSTITUTION_ALIAS_SOURCES, INSTITUTION_ALIAS_LAYERS, INSTITUTION_ALIAS_ACTIONS, PAPER_INSTITUTION_VIA,
} from "@/db/schema";

const NIL = "00000000-0000-4000-8000-000000000000";

describe("기관 스키마(0047) — 상수 어휘", () => {
  it("계약 표 그대로(값·순서)", () => {
    expect(INSTITUTION_ENTITY_MIN_PAPERS).toBe(3);
    expect(INSTITUTION_PROMOTE_BATCH).toBe(20);
    expect(INSTITUTION_MAX_DEPTH).toBe(2);
    // D21 — 재시도 상한은 schema 상수 묶음 한 곳(T4 select·T6 lens-queries가 import. 리터럴 3 두 벌 금지).
    expect(INSTITUTION_VERIFY_MAX_ATTEMPTS).toBe(3);
    expect([...INSTITUTION_LINK_KINDS]).toEqual(["homepage", "research", "github"]);
    expect([...INSTITUTION_ALIAS_SOURCES]).toEqual(["pending", "rule", "llm", "manual"]);
    expect([...INSTITUTION_ALIAS_LAYERS]).toEqual(["author_affiliation", "paper_org", "current_affiliation"]);
    expect([...INSTITUTION_ALIAS_ACTIONS]).toEqual(["promote", "reassign", "revert", "skip"]);
    expect([...PAPER_INSTITUTION_VIA]).toEqual(["author_affiliation", "paper_org"]);
  });
});

describe("기관 스키마(0047) — 테이블 4", () => {
  it("institutions — 기본값(attempts 0·마커·links·snapshot null)·slug unique·자기참조 parent/merged_into·미지 FK 거절", async () => {
    const db = await createTestDb();
    const [google] = await db.insert(institutions).values({ slug: "google", name: "Google" }).returning();
    expect(google.verifyAttempts).toBe(0);
    expect(google.profileCheckedAt).toBeNull();
    expect(google.profileRefreshRequestedAt).toBeNull();
    expect(google.links).toBeNull();
    expect(google.profileSnapshot).toBeNull();
    expect(google.profileSnapshotAtRefresh).toBeNull();
    expect(google.parentId).toBeNull();
    expect(google.mergedIntoId).toBeNull();
    const [dm] = await db.insert(institutions).values({ slug: "google-deepmind", name: "Google DeepMind", parentId: google.id }).returning();
    const [brain] = await db.insert(institutions).values({
      slug: "google-brain", name: "Google Brain", parentId: google.id, mergedIntoId: dm.id,
    }).returning();
    expect(dm.parentId).toBe(google.id);
    expect(brain.mergedIntoId).toBe(dm.id);
    await expect(db.insert(institutions).values({ slug: "google", name: "Google (dup)" })).rejects.toThrow();
    await expect(db.insert(institutions).values({ slug: "x", name: "X", parentId: NIL })).rejects.toThrow();
    await expect(db.insert(institutions).values({ slug: "y", name: "Y", mergedIntoId: NIL })).rejects.toThrow();
  });

  it("institution_aliases — raw pk(중복 거절)·institution_id null 허용(pending)·기본값·미지 FK 거절", async () => {
    const db = await createTestDb();
    const [g] = await db.insert(institutions).values({ slug: "google", name: "Google" }).returning();
    const [rule] = await db.insert(institutionAliases).values({
      raw: "Google Research", institutionId: g.id, source: "rule", layer: "author_affiliation", decidedAt: new Date(),
    }).returning();
    const [pending] = await db.insert(institutionAliases).values({
      raw: "Independent Researcher", source: "pending", layer: "current_affiliation",
    }).returning();
    expect(rule.institutionId).toBe(g.id);
    expect(pending.institutionId).toBeNull();
    expect(pending.verifyAttempts).toBe(0);
    expect(pending.decidedAt).toBeNull();
    await expect(db.insert(institutionAliases).values({ raw: "Google Research", source: "pending", layer: "paper_org" })).rejects.toThrow();
    await expect(db.insert(institutionAliases).values({ raw: "Nowhere", institutionId: NIL, source: "manual", layer: "paper_org" })).rejects.toThrow();
  });

  it("institution_alias_revisions — raw FK cascade·자기참조 reverted_by_id·before/after는 FK 없음(null = 기관 아님)", async () => {
    const db = await createTestDb();
    const [g] = await db.insert(institutions).values({ slug: "google", name: "Google" }).returning();
    await db.insert(institutionAliases).values({ raw: "Google Brain", institutionId: g.id, source: "llm", layer: "author_affiliation" });
    const [promote] = await db.insert(institutionAliasRevisions).values({
      raw: "Google Brain", action: "promote", beforeId: null, afterId: g.id, reason: "LLM 판정", evidence: { batchId: "b1" }, actor: "llm",
    }).returning();
    const [revert] = await db.insert(institutionAliasRevisions).values({
      raw: "Google Brain", action: "revert", beforeId: g.id, afterId: null, actor: "user",
    }).returning();
    expect(promote.revertedById).toBeNull();
    await db.update(institutionAliasRevisions).set({ revertedById: revert.id }).where(eq(institutionAliasRevisions.id, promote.id));
    const rows = await db.select().from(institutionAliasRevisions).where(eq(institutionAliasRevisions.raw, "Google Brain"));
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.id === promote.id)?.revertedById).toBe(revert.id);
    // 존재하지 않는 raw로는 원장 행을 못 만든다(FK) — 원장은 별칭 행에 매달린다.
    await expect(db.insert(institutionAliasRevisions).values({ raw: "없는 표기", action: "skip", actor: "llm" })).rejects.toThrow();
    // 별칭 행은 지우지 않는 게 계약(§3.2)이지만 DDL의 cascade 실물은 여기서 핀한다(author_identity_revisions 동형).
    await db.delete(institutionAliases).where(eq(institutionAliases.raw, "Google Brain"));
    expect(await db.select().from(institutionAliasRevisions)).toHaveLength(0);
  });

  it("paper_institutions — (paper_id, institution_id) 복합 pk·author_count 기본 0·논문 삭제 cascade", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    const [g] = await db.insert(institutions).values({ slug: "google", name: "Google" }).returning();
    const [link] = await db.insert(paperInstitutions).values({ paperId: p.id, institutionId: g.id, via: "paper_org" }).returning();
    expect(link.authorCount).toBe(0);
    expect(link.via).toBe("paper_org");
    await expect(db.insert(paperInstitutions).values({
      paperId: p.id, institutionId: g.id, via: "author_affiliation", authorCount: 2,
    })).rejects.toThrow();
    await db.delete(papers).where(eq(papers.id, p.id));
    expect(await db.select().from(paperInstitutions)).toHaveLength(0);
  });
});
```

실행 `npx vitest run tests/db/institution-schema.test.ts` → 기대: 수집 단계 실패(`@/db/schema`에 `institutions` 등 export 없음 — "does not provide an export named" 또는 tsc 형 오류) — 빨강.

- [ ] **Step 2: schema.ts — 기관 블록(상수·타입·테이블 4) 삽입 (스펙 §3.1~3.4·§3.5 상수)**

`src/db/schema.ts:262`의 `);`(authorIdentityRevisions 블록 끝 — 다음 줄 :263이 빈 줄, :264가 `export const ingestJobs = pgTable("ingest_jobs", {`) **바로 뒤**에 삽입(import는 :2가 이미 `type AnyPgColumn`을 든다 — 변경 없음):

```ts

// ── 기관 엔티티(2026-09-17 설계 §3) — 다섯째 kind 'institution' ─────────────────────────────
// 절·이력은 entity_sections/entity_revisions 다형 저장소의 entityKind='institution'을 재사용한다. 네 테이블은
// **소유 층**이 다르다(ARCHITECTURE §1 소유권 표 — T7이 등재): institutions·institution_aliases·
// institution_alias_revisions = K(V 기관 검증기·사용자 API·시드 CLI가 쓴다) / paper_institutions = K의 **파생**
// (rebuildPaperInstitutions 하나가 전량 교체 — §3.4·§7, 증분 갱신 없음). C는 씨앗 세 층(authors.current_affiliation·
// paper_authors.affiliation·papers.org)을 **읽기만** 내주고 이 네 테이블에 쓰지 않는다(§3.6 — ingest 무변).
// 저자 블록(위)과 동형이되 정체성 층(S2 id)이 없다: 기관의 정체성은 slug·name 자체이고, 표기 변형은 컬럼(aliases)이
// 아니라 **별칭 원장**(institution_aliases)이 흡수한다 — 그래서 ENTITY_KIND_TABLES.institution.aliases는 null이다.

/** links 카드의 kind 어휘 — AUTHOR_LINK_KINDS 동형(값·타입 한 줄, jsonb 안 필드라 값을 늘려도 DDL 불변). */
export const INSTITUTION_LINK_KINDS = ["homepage", "research", "github"] as const;
export type InstitutionLinkKind = (typeof INSTITUTION_LINK_KINDS)[number];
export type InstitutionLink = { kind: InstitutionLinkKind; url: string; reason: string };

/** 프로필 최초 편입 문턱 — 서재 편수(paper_institutions). AUTHOR_ENTITY_MIN_PAPERS 동형: 플래그가 아니라 V 기관
 *  select의 "최초" 버킷이 매번 센다(§5.2 ③). */
export const INSTITUTION_ENTITY_MIN_PAPERS = 3;
/** 승격 묶음 상한 — pending raw를 정렬 뒤 이 크기로 잘라 묶음 1 = LLM 호출 1 = 예산 1(§5.2 ①). */
export const INSTITUTION_PROMOTE_BATCH = 20;
/** parent_id 사슬 최대 깊이(D3: 기관 + 선택적 상위 2단). DB 제약이 아니라 apply·API 가드가 강제한다(§3.1). */
export const INSTITUTION_MAX_DEPTH = 2;
/** 검증 재시도 상한 — verify_attempts(institutions 프로필 · institution_aliases 승격 묶음) < 이 값인 것만 select가
 *  집는다. **여기가 한 원천이다**(결정 D21): V 기관 select(T4)·화면의 "좌초" 뱃지·`institutionAliasSummary`(T6)가
 *  전부 이 상수를 import한다 — 리터럴 3을 두 벌 두면 상한을 올릴 때 화면과 큐가 갈린다. 버튼(refresh·repromote)이
 *  0으로 리셋하는 것이 사용자 쪽 탈출구(§5.2·§6). */
export const INSTITUTION_VERIFY_MAX_ATTEMPTS = 3;

/** 별칭 원장의 결정 주체 어휘(§3.2): pending(규칙 미접·검증기 버킷 ①) · rule(씨앗표 일치) · llm(승격 판정 —
 *  institution_id null이면 "기관 아님") · manual(사용자 재지정 — 규칙 재적용·LLM이 덮지 않는다). */
export const INSTITUTION_ALIAS_SOURCES = ["pending", "rule", "llm", "manual"] as const;
export type InstitutionAliasSource = (typeof INSTITUTION_ALIAS_SOURCES)[number];
/** raw가 처음 발견된 씨앗 층(§2 ①③④ — 표시용). */
export const INSTITUTION_ALIAS_LAYERS = ["author_affiliation", "paper_org", "current_affiliation"] as const;
export type InstitutionAliasLayer = (typeof INSTITUTION_ALIAS_LAYERS)[number];
/** 되돌리기 원장의 action 어휘(§3.3). */
export const INSTITUTION_ALIAS_ACTIONS = ["promote", "reassign", "revert", "skip"] as const;
export type InstitutionAliasAction = (typeof INSTITUTION_ALIAS_ACTIONS)[number];
/** 파생 링크의 원천 층(§3.4) — paper_org는 그 논문에 author_affiliation 링크가 하나도 없을 때만 보탠다(§7). */
export const PAPER_INSTITUTION_VIA = ["author_affiliation", "paper_org"] as const;
export type PaperInstitutionVia = (typeof PAPER_INSTITUTION_VIA)[number];

/** profile_snapshot의 형상(§3.1) — 저자와 달리 외부 수확물이 아니라 **결정론 지표**다(computeInstitutionSnapshot이
 *  paper_institutions·paper_authors·my_areas에서 계산 — T3). byYearArea의 안쪽 키는 areaSlug 또는 "misc".
 *  topAuthors ≤ 10. takenAt은 ISO 문자열. "마지막 갱신 이후 달라진 것"은 diffInstitutionSnapshots(atRefresh, **now**)
 *  이고 now는 **그 자리에서 다시 계산한 라이브 값**이다(저장된 profile_snapshot이 아니다 — 결정 D19). */
export type InstitutionProfileSnapshot = {
  takenAt: string; paperCount: number; authorCount: number;
  byYearArea: Record<string, Record<string, number>>;
  topAuthors: { slug: string; name: string; papers: number }[];
  latestYear: string | null;
};

export const institutions = pgTable("institutions", {
  id: uuid("id").primaryKey().defaultRandom(),
  // 페이지 경로 키(/institutions/[slug] — ENTITY_PAGE_HREF.institution). kebab(name)·충돌 -N. **생성 후 불변**(§3.1).
  slug: text("slug").notNull().unique(),
  // 정본 표기(기관의 공식 영문 표기 — 승격 프롬프트 규칙 §5.3).
  name: text("name").notNull(),
  // D3 상위(모기업) — 선택적 2단. 자기참조라 반환 타입 주석(AnyPgColumn) 필요(author_identity_revisions.reverted_by_id 관례).
  // 깊이 ≤ INSTITUTION_MAX_DEPTH·순환 금지는 apply·API 가드가 강제(DB 제약 아님).
  parentId: uuid("parent_id").references((): AnyPgColumn => institutions.id),
  // 흡수처 — 합병은 이동으로 세지 않는다(D3). not null이면 링크·궤적·이동이 전부 흡수처로 접힌다(§3.4·§7)
  // 그리고 V 기관 select의 프로필 버킷 ②③에서 빠진다(§5.2).
  mergedIntoId: uuid("merged_into_id").references((): AnyPgColumn => institutions.id),
  // LLM 발견 + HTTP 실측 생존 링크. **null = 미탐색 · `[]` 저장 금지**(authors.links 계약 동형).
  links: jsonb("links").$type<InstitutionLink[]>(),

  // ── 프로필 마커 한 벌(저자 §3.1 동형 — V 기관 검증기·refresh API가 쓴다) ──
  // 최초 수렴 마커 — initial apply의 첫 문장(가드 UPDATE)이 세운다. null = 프로필 없음.
  profileCheckedAt: timestamp("profile_checked_at"),
  // 재시도 상한 카운터 — parse 실패·apply 예외마다 +1(noteAttempt), select 버킷 술어가 < INSTITUTION_VERIFY_MAX_ATTEMPTS.
  // 버튼(refresh)이 0으로 리셋.
  verifyAttempts: integer("verify_attempts").notNull().default(0),
  // 버튼 플래그 — refresh API가 now()로 세우고 refresh apply 가드가 null로 내린다. 웹 서버는 LLM을 직접 부르지 않는다(§6).
  profileRefreshRequestedAt: timestamp("profile_refresh_requested_at"),
  // 결정론 지표 스냅샷(InstitutionProfileSnapshot) — **apply 시점 기록(감사값)**: 생산자는 V 기관 검증기 apply 하나이고
  // (T4 — initial·refresh 둘 다 이 컬럼과 아래 at_refresh에 같은 값을 쓴다) 재구축(T3)은 이 컬럼을 건드리지 않는다.
  // 화면·프롬프트가 쓰는 "지금의 지표"와 "달라진 것"은 **라이브 계산**이다(computeInstitutionSnapshot을 그 자리에서
  // 한 번 불러 아래 at_refresh와 diff — 결정 D19. 저장값끼리 비교하면 둘이 같은 값이라 영구 공백이 된다).
  profileSnapshot: jsonb("profile_snapshot").$type<InstitutionProfileSnapshot>(),
  // 마지막 LLM 프로필 갱신 시점의 복사본 — "그 사이 무엇이 달라졌나"의 **기준선**(저자 profile_snapshot_at_refresh 동형).
  // 비교 상대는 라이브 계산값이다(위 도크 · D19).
  profileSnapshotAtRefresh: jsonb("profile_snapshot_at_refresh").$type<InstitutionProfileSnapshot>(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [
  // V 기관 select의 프로필 버킷 ②③ 술어(§5.2) — authors_verify_queue_idx 동형.
  index("institutions_verify_queue_idx").on(t.profileCheckedAt, t.profileRefreshRequestedAt),
]);

/**
 * 별칭 원장(§3.2) — 원문 표기 → 기관. 규칙·LLM·사용자 결정의 **단일 원장**이고 재구축(§7)은 이 표를 **읽기만** 한다
 * (결정은 여기에만 산다 — §12 "재구축이 사용자 결정을 덮음" 완화). raw는 전처리 **전** 원문을 trim만 한 값 —
 * 원천 문자열(paper_authors.affiliation·papers.org·authors.current_affiliation)과 정확히 조인돼야 재구축이 결정론이다.
 * 행은 지우지 않는다. 재지정은 UPDATE + 원장 행(아래 institution_alias_revisions).
 */
export const institutionAliases = pgTable("institution_aliases", {
  raw: text("raw").primaryKey(),
  // null = 아직 못 접음(pending) 또는 "기관 아님"(llm skip·manual) — source가 뜻을 가른다.
  institutionId: uuid("institution_id").references(() => institutions.id),
  source: text("source", { enum: INSTITUTION_ALIAS_SOURCES }).notNull(),
  // 승격 재시도 상한 — pending에만 의미(묶음 실패 시 묶음의 raw 전부 +1, repromote가 0으로 리셋).
  // 술어의 상한도 INSTITUTION_VERIFY_MAX_ATTEMPTS 한 원천(D21).
  verifyAttempts: integer("verify_attempts").notNull().default(0),
  decidedAt: timestamp("decided_at"),
  layer: text("layer", { enum: INSTITUTION_ALIAS_LAYERS }).notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

/**
 * 되돌리기 원장(§3.3 — author_identity_revisions 동형). 되돌리기는 **최신 행만**: before_id를 aliases에 복원(source=manual,
 * actor user) + revert 행 + 원 행 reverted_by_id. before/after는 FK를 걸지 않는다 — null이 "기관 아님"이라는 값이고,
 * 되돌리기가 복원하는 것은 id 값이지 행의 생존이 아니다. FK(cascade)는 raw뿐 — 별칭 행이 지워지면 원장도 따라간다.
 */
export const institutionAliasRevisions = pgTable(
  "institution_alias_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    raw: text("raw").notNull().references(() => institutionAliases.raw, { onDelete: "cascade" }),
    action: text("action", { enum: INSTITUTION_ALIAS_ACTIONS }).notNull(),
    beforeId: uuid("before_id"),
    afterId: uuid("after_id"),
    reason: text("reason"),
    // LLM 근거·묶음 id — 형상은 생산자(verify/institution/apply.ts)가 정한다. 화면은 접이식 JSON.
    evidence: jsonb("evidence").$type<Record<string, unknown>>(),
    // 어휘는 스펙 §3.3 그대로. **`rule`은 현재 생산자가 없다(결정 D6)** — 규칙(씨앗표) 판정은 원장 행을 남기지 않고
    // 증거를 institution_aliases.source='rule'·decided_at에 둔다(원장은 결정이 **바뀔 때**의 기록이고 action 어휘에도
    // 초기 규칙 자리가 없다). 값은 예비로 보존한다: 훗날 규칙 재적용이 결정을 덮게 되면 그 행의 actor가 된다.
    actor: text("actor", { enum: ["rule", "llm", "user"] }).notNull(),
    // 자기참조 — 되돌려진 원 행이 자기를 되돌린 revert 행을 가리킨다(화면 [되돌리기] 조건 · revert API 술어).
    revertedById: uuid("reverted_by_id").references((): AnyPgColumn => institutionAliasRevisions.id),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    // 별칭 표의 raw별 이력(최신순) — author_identity_revisions_author_created_idx 동형.
    index("institution_alias_revisions_raw_created_idx").on(t.raw, t.createdAt),
  ],
);

/**
 * 다섯째 kind의 paper_X 링크 테이블(§3.4) — **파생**. 원천은 rebuildPaperInstitutions(db) 하나(T3): 별칭이 바뀌는
 * 모든 경로가 같은 트랜잭션에서 DELETE 전량 + INSERT. 흡수된 기관은 링크에 남지 않고 흡수처로 접힌다. quotes 컬럼
 * 없음(paper_authors 동형 — ENTITY_KIND_TABLES.institution.link.quotes = null, 발췌 폴백은 on_demand라 도달 안 함).
 */
export const paperInstitutions = pgTable(
  "paper_institutions",
  {
    paperId: uuid("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    institutionId: uuid("institution_id").notNull().references(() => institutions.id),
    via: text("via", { enum: PAPER_INSTITUTION_VIA }).notNull(),
    // 그 논문에서 이 기관 소속 저자 수 — via paper_org면 0.
    authorCount: integer("author_count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.paperId, t.institutionId] })],
);
```

- [ ] **Step 3: schema.ts — entityKind enum 2곳 + 주석 (스펙 §3.5)**

두 줄이 바이트 동일하므로 Edit `replace_all: true`로 한 번에(현재 :800·:840):

```ts
    entityKind: text("entity_kind", { enum: ["method", "task", "benchmark", "author"] }).notNull(),
```
→
```ts
    entityKind: text("entity_kind", { enum: ["method", "task", "benchmark", "author", "institution"] }).notNull(),
```

`grep -c '"author", "institution"' src/db/schema.ts` → 기대 `2`.

주석 2곳(현재 문장 → 바뀐 문장):
- :797-799 `// text enum이라 값 추가는 DDL 불변(taskAreaMap.source 관례) — 'benchmark'는 벤치마크 엔티티` … `// (절은 V 저자 검증기가 쓴다 — Pass D 아님: entity-kind-tables.ts ENRICH_SCHEDULE on_demand).` 의 셋째 줄 뒤에 한 줄 추가:
  `    // 'institution'은 기관 엔티티(2026-09-17 설계 §3.5)의 다섯째 kind — 절은 V 기관 검증기(on_demand 동형).`
- :866 `// (PASS_D_VERSION), kind author는 V 저자 검증기(AUTHOR_PROFILE_VERSION 'ap1'). 컬럼 이름은 그대로 두고` → `// (PASS_D_VERSION), kind author는 V 저자 검증기(AUTHOR_PROFILE_VERSION 'ap1'), kind institution은 V 기관 검증기(T4). 컬럼 이름은 그대로 두고`

- [ ] **Step 4: 마이그레이션 생성만(적용 금지) — `drizzle/0047_institution_entity.sql` (스펙 §3 머리·§3.5)**

package.json 스크립트는 `db:generate` = `drizzle-kit generate`(:14). generate는 DB에 접속하지 않는다(drizzle.config.ts의 dbCredentials는 migrate용).

```bash
npm run db:generate -- --name institution_entity
ls drizzle/0047_institution_entity.sql drizzle/meta/0047_snapshot.json     # 둘 다 존재
tail -c 200 drizzle/meta/_journal.json                                     # idx 47 · tag "0047_institution_entity"
cat drizzle/0047_institution_entity.sql
grep -c "statement-breakpoint" drizzle/0047_institution_entity.sql        # 기대 12 (문장 13개 = CREATE TABLE 4 + FK 7 + INDEX 2)
grep -n "ALTER TABLE" drizzle/0047_institution_entity.sql | grep -v '"institutions"\|"institution_aliases"\|"institution_alias_revisions"\|"paper_institutions"'   # 기대: 무출력
```

기대 산출(drizzle-kit 관례 — CREATE TABLE 4(각 블록 안에 UNIQUE·복합 PK CONSTRAINT) → ADD CONSTRAINT FK 7 → CREATE INDEX 2. 테이블 순서는 drizzle-kit 스냅샷 순 — 문장 **집합**만 대조한다):

```sql
CREATE TABLE "institution_alias_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"raw" text NOT NULL,
	"action" text NOT NULL,
	"before_id" uuid,
	"after_id" uuid,
	"reason" text,
	"evidence" jsonb,
	"actor" text NOT NULL,
	"reverted_by_id" uuid,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "institution_aliases" (
	"raw" text PRIMARY KEY NOT NULL,
	"institution_id" uuid,
	"source" text NOT NULL,
	"verify_attempts" integer DEFAULT 0 NOT NULL,
	"decided_at" timestamp,
	"layer" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "institutions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"parent_id" uuid,
	"merged_into_id" uuid,
	"links" jsonb,
	"profile_checked_at" timestamp,
	"verify_attempts" integer DEFAULT 0 NOT NULL,
	"profile_refresh_requested_at" timestamp,
	"profile_snapshot" jsonb,
	"profile_snapshot_at_refresh" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "institutions_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "paper_institutions" (
	"paper_id" uuid NOT NULL,
	"institution_id" uuid NOT NULL,
	"via" text NOT NULL,
	"author_count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "paper_institutions_paper_id_institution_id_pk" PRIMARY KEY("paper_id","institution_id")
);
--> statement-breakpoint
ALTER TABLE "institution_alias_revisions" ADD CONSTRAINT "institution_alias_revisions_raw_institution_aliases_raw_fk" FOREIGN KEY ("raw") REFERENCES "public"."institution_aliases"("raw") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "institution_alias_revisions" ADD CONSTRAINT "institution_alias_revisions_reverted_by_id_institution_alias_revisions_id_fk" FOREIGN KEY ("reverted_by_id") REFERENCES "public"."institution_alias_revisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "institution_aliases" ADD CONSTRAINT "institution_aliases_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "institutions" ADD CONSTRAINT "institutions_parent_id_institutions_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "institutions" ADD CONSTRAINT "institutions_merged_into_id_institutions_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paper_institutions" ADD CONSTRAINT "paper_institutions_paper_id_papers_id_fk" FOREIGN KEY ("paper_id") REFERENCES "public"."papers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "paper_institutions" ADD CONSTRAINT "paper_institutions_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "institution_alias_revisions_raw_created_idx" ON "institution_alias_revisions" USING btree ("raw","created_at");--> statement-breakpoint
CREATE INDEX "institutions_verify_queue_idx" ON "institutions" USING btree ("profile_checked_at","profile_refresh_requested_at");
```

- 위 네 테이블 밖 문장(다른 테이블 ALTER·DROP)이 하나라도 있으면 **스키마 드리프트** — 중단·BLOCKED 보고(T1 범위 밖. 0046 이후 schema.ts 변경은 이 블록뿐이어야 한다).
- `institution_alias_revisions_reverted_by_id_institution_alias_revisions_id_fk`는 76자라 Postgres가 63자로 **절단**한다(NOTICE truncate_identifier — 0045의 author_identity_revisions 자기참조 FK와 같은 현상, ARCHITECTURE §4 R10 문단 기록). 동작 무영향 · 스냅샷 이름과 상이 — 수기 개명하지 않는다(다음 generate가 드리프트로 읽는다).
- 수기 편집 0(0045의 slug 백필 같은 데이터 이전이 없다 — 전부 신설 테이블).
- 적용 금지: `npm run db:migrate`·psql·Docker 무접촉. createTestDb가 PGlite에 돌리는 것이 T1의 유일한 "적용"이다.

실행 `npx vitest run tests/db/institution-schema.test.ts` → 기대: **5건 초록**(0047이 PGlite에 적용되고 계약이 맞는다). 빨강이면 DDL·컬럼명(camel→snake)·enum 값 중 하나가 어긋난 것 — 스펙 §3과 위 코드 블록을 대조해 schema.ts를 고치고 `rm drizzle/0047_institution_entity.sql drizzle/meta/0047_snapshot.json` + `_journal.json`의 idx 47 항목 제거 뒤 generate를 다시 돌린다(스냅샷 수기 편집 금지).

- [ ] **Step 5: tsc 빨강 실측 — 5번째 kind가 잡히는 자리 기록(= 등록 9자리의 "실패 테스트")**

```bash
npx tsc --noEmit -p . 2>&1 | grep "error TS" | sed -E 's/\([0-9,]+\)//' | sort | uniq -c
npx tsc --noEmit -p . 2>&1 | grep -o "^src/[^(]*([0-9]*" | sort | uniq -c
```

기대(기록해 둔다 — 커밋 B 메시지 재료 · ARCHITECTURE §2 체크리스트 "9자리 + 인덱싱 10자리" 검산):
- **정의 9자리**(TS2741 속성 'institution' 누락 / satisfies TS2322·TS2353): `src/classify/entity-kind-tables.ts` 4 — ENTITY_KIND_TABLES(:119 satisfies)·ENTITY_NOT_FOUND(:126)·PASS_D_ALLOWED_TOOLS(:140)·ENRICH_SCHEDULE(:166 satisfies · PeriodicKind 파생 :170의 부수 1줄은 같은 자리로 센다) · `src/app/entity-kind-ui.ts` 2 — ENTITY_PAGE_HREF(:28)·ENTITY_MARKDOWN(:41) · `src/notes/prompts.ts` 2 — PASS_D_NOUN(:214)·PASS_D_SECTION_LABELS(:246) · `src/app/entity-labels.ts` 1 — SECTION_LABEL_BY_KIND(:22).
- **인덱싱 소비처**(TS7053 — `as const satisfies` 객체를 EntityKind로 인덱싱하는 자리. 선언 타입이 `Record<EntityKind,…>`인 표는 정의 자리에서만 빨갛고 소비처는 조용하다): 후보 grep 실측 9줄 — `enrich-excerpts.ts:341` · `enrich-targets.ts:218` · `entity-description.ts:142` · `entity-history.ts:88·:191` · `section-edit.ts:33` · `note-channels.ts:274·:287·:299` + `entity-kind-tables.ts:174`(isPeriodicKind의 `ENRICH_SCHEDULE[k]`). 저자 실측은 10(enrich-targets 2)이었다 — **실측 수를 그대로 기록**하고 차이는 해석하지 않는다(다음 단계에서 전부 자동 소멸하는지가 계약이다).
- 이 밖의 파일(테스트 포함 — tsconfig include가 `**/*.ts`)이 빨갛다면 **그 자리도 기록**(체크리스트 갱신 재료 — T7). 기대: 없음(저자 사이클이 소비처를 전부 Record 파생으로 바꿨다).

- [ ] **Step 6: entity-kind-tables.ts — institution 표·NOT_FOUND·ALLOWED_TOOLS·ENRICH_SCHEDULE (스펙 §9 표)**

:18-21 import 교체:
```ts
import {
  authors, benchmarks, entityRevisions, entitySections, institutions, methods, paperAuthors, paperBenchmarks,
  paperInstitutions, paperMethods, paperTasks, tasks,
} from "@/db/schema";
```
:28 주석 `순서도 계약이다 — enum 선언 순(method → task → benchmark → author)이 순회 순서가 되고, 그 순서가` → `순서도 계약이다 — enum 선언 순(method → task → benchmark → author → institution)이 순회 순서가 되고, 그 순서가`

:118 `  },`(author 항목 끝) 뒤, :119 `} as const satisfies Record<EntityKind, EntityKindTableShape>;` 앞에:
```ts
  institution: {
    entity: { table: institutions, id: institutions.id, slug: institutions.slug, name: institutions.name },
    link: {
      table: paperInstitutions, paperId: paperInstitutions.paperId,
      entityId: paperInstitutions.institutionId,
      // paper_institutions엔 quotes가 없다(파생 링크 — 기관 사이클 §3.4). author와 같은 근거로 도달하지 않는
      // 경로다: institution은 ENRICH_SCHEDULE on_demand라 Pass D 발췌 수집 자체가 호출되지 않는다.
      quotes: null,
    },
    // 기관엔 CWC 원천 층이 없다(papers.org는 논문 단위 씨앗이지 기관 설명이 아니다). "어떤 곳인가"는 definition 절뿐.
    cwcDescription: null,
    // 별칭은 컬럼이 아니라 **원장 테이블**(institution_aliases — 규칙·LLM·사용자 결정의 단일 원장, §3.2)이다.
    // EnrichTarget.aliases의 "표기 변형 slug 배열" 계약과 형상이 달라 컬럼 좌표로 싣지 않는다 — task와 같은 null
    // ("그 kind엔 별칭 **컬럼**이 없다"의 표면화. 별칭 개념이 없다는 뜻이 아니다 — 그 차이는 이 주석이 말한다).
    aliases: null,
  },
```
:130 `  author: "해당 저자가 없습니다",` 뒤:
```ts
  institution: "해당 기관이 없습니다",
```
:147 `  author: undefined,` 뒤:
```ts
  // on_demand — Pass D가 기관에 도달하지 않는다. 도구 정책은 V 기관 검증기 팩토리(allowedTools ['WebSearch'] —
  // 프로필·승격 둘 다, 기관 사이클 §5.1)가 자기 자리에서 답한다. 명시 undefined = "여기서 답했다"의 기록.
  institution: undefined,
```
:165 `  author: "on_demand", // …` 뒤:
```ts
  institution: "on_demand", // LLM 프로필 = V 기관 검증기(최초 1회 자동 + 버튼 refresh) — D 경로 없음(기관 사이클 §9)
```

- [ ] **Step 7: entity-kind-ui.ts — ENTITY_PAGE_HREF·ENTITY_MARKDOWN**

:32 `  author: (slug) => \`/authors/${slug}\`, // …` 뒤:
```ts
  institution: (slug) => `/institutions/${slug}`, // 기관 사이클 §8 — /institutions/[slug](T6 신설). slug는 생성 후 불변(schema 주석).
```
:46 `  author: ConceptMarkdown,` 뒤:
```ts
  // 기관 절도 CWC 원천이 없어 재작성할 내부 링크가 없고 수식도 없다 — author와 같은 근거로 ConceptMarkdown.
  institution: ConceptMarkdown,
```

- [ ] **Step 8: prompts.ts — PASS_D_NOUN·INSTITUTION_SECTION_LABEL·PASS_D_SECTION_LABELS (스펙 §5.3·§9)**

**왜 객체가 둘인가(결정 D15 — 스펙 §9의 "같은 상수" 문언은 이 결정으로 정정된다):** 절 라벨은 **층이 둘**이다 — 프롬프트용 긴 형(여기 `INSTITUTION_SECTION_LABEL` → `PASS_D_SECTION_LABELS.institution`)과 화면용 짧은 형(Step 9 `SECTION_LABEL_BY_KIND.institution`). 근거는 발명이 아니라 **저자 `AUTHOR_SECTION_LABEL` 관례(`src/notes/prompts.ts:235`)**다: 그 자리의 도크가 이미 "화면 라벨이 아니라 **프롬프트용 문구**"라고 층을 갈라 놓았고(같은 파일 `:210-211` PASS_D_NOUN 도크·`:218` PASS_D_SECTION_LABEL 도크도 같은 말), 저자 사이클은 긴 형(`"누구인가(소속·직위…)"`)과 짧은 형(`"누구인가"`)을 별개 객체로 들고 간다. 기관도 그대로 따른다 — 한 객체로 합치면 프롬프트에 화면 라벨이 실리거나 화면에 괄호 설명이 새어 나온다.

:216 `  author: "저자", // …` 뒤:
```ts
  institution: "기관", // 기관 사이클 §9 — author와 같은 사정(Pass D 미도달·Record 전수성)
```
:240 `};`(AUTHOR_SECTION_LABEL 끝) 뒤에 신설:
```ts

/** 기관 변형(기관 사이클 §5.3·§9)의 절 질문 — V 기관 검증기 프로필 프롬프트(verify/institution/prompt.ts — T4)가 쓴다.
 *  export인 이유는 AUTHOR_SECTION_LABEL과 같다(단일 원천 PASS_D_SECTION_LABELS를 검증기 프롬프트가 참조). definition의
 *  범위 문구("공개 정보 범위")가 승격·프로필 프롬프트의 규칙 반쪽이다. 화면 라벨은 entity-labels.ts SECTION_LABEL_BY_KIND
 *  .institution("어떤 곳인가"/"서재에서의 궤적")이 **별개 객체로** 따로 든다 — 프롬프트 문구와 화면 라벨은 층이 다르다
 *  (저자 AUTHOR_SECTION_LABEL 관례 — 이 파일 :235 도크 "화면 라벨이 아니라 프롬프트용 문구". 기관 사이클 결정 D15). */
export const INSTITUTION_SECTION_LABEL: Record<SectionKey, string> = {
  definition: "어떤 곳인가(설립·상위 조직·연구 분야·대표 그룹 — 공개 정보 범위)",
  usage: "내 서재에서의 궤적(어느 논문을 언제, 어느 영역으로)",
};
```
:250 `  author: AUTHOR_SECTION_LABEL,` 뒤:
```ts
  institution: INSTITUTION_SECTION_LABEL,
```

- [ ] **Step 9: entity-labels.ts — SECTION_LABEL_BY_KIND.institution (스펙 §9)**

Step 8의 짝(화면용 짧은 형). 두 표를 유지하는 근거는 Step 8 머리와 같다 — **저자 `AUTHOR_SECTION_LABEL` 관례(`src/notes/prompts.ts:235`)**, 결정 D15.

:26 `  author: { definition: "누구인가", usage: "서재에서의 궤적" },` 뒤:
```ts
  // 기관(기관 사이클 §9) — 화면용 짧은 형. 프롬프트용 긴 형은 prompts.ts INSTITUTION_SECTION_LABEL이 따로 든다
  // (층 분리 = 저자 AUTHOR_SECTION_LABEL 관례, prompts.ts:235 도크 · 결정 D15). usage 문구는 저자와 글자가 같지만
  // 객체는 별개다 — 저자 문구를 바꿔도 기관이 따라가지 않게(Step 17 ③의 not.toBe가 그걸 핀한다).
  institution: { definition: "어떤 곳인가", usage: "서재에서의 궤적" },
```

- [ ] **Step 10: tsc 0 확인 + 인덱싱 소비처 자동 소멸 실측 + 기존 런타임 핀 갱신**

```bash
npx tsc --noEmit -p .                      # 기대: 0 — Step 5의 인덱싱 소비처 전부가 표를 채우자 소멸했다(소비처 파일 무접촉: git status로 확인)
git status --short src/classify src/notes src/app/status src/classify/entity-history.ts   # 기대: entity-kind-tables.ts·entity-kind-ui.ts·prompts.ts·entity-labels.ts만
npx vitest run tests/classify/entity-kind-tables.test.ts tests/home/entity-labels.test.ts tests/notes/prompts.test.ts tests/api/entity-sections-validate.test.ts tests/home/entity-feed-render.test.tsx
```
기대 빨강 **1건뿐**: `tests/classify/entity-kind-tables.test.ts:14` "ENTITY_KINDS는 enum 선언 순이고 author가 마지막이다" — `toEqual(["method","task","benchmark","author"])`가 5원소를 받는다. (Step 0에서 grep한 kind 전수 단언 중 나머지는 5번째 kind에 무감하다: `:32` `ENTITY_KINDS.filter(isPeriodicKind)` = 3종 그대로(on_demand) · `tests/home/entity-labels.test.ts:24` 전 kind 루프는 institution 칸이 채워져 통과 · `tests/home/terms.test.ts` `Object.entries(TERM)` 루프는 Step 11 뒤에도 통과 · `tests/api/entity-sections-validate.test.ts:31-33`은 화이트리스트 밖만 단언 · `tests/classify/enrich-targets.test.ts:513-537`·`tests/ops/status-data.test.ts:216`은 author 시드의 부정 단언이라 무변 · `tests/verify/author-factory.test.ts:23` `VERIFIER_FACTORIES` = ["benchmark","author"]는 T4가 깨고 고친다.)

`tests/classify/entity-kind-tables.test.ts:13-15`를 교체:
```ts
  it("ENTITY_KINDS는 enum 선언 순이고 institution이 마지막이다(합류 순서 계약 — 저자 사이클 4 → 기관 5)", () => {
    expect([...ENTITY_KINDS]).toEqual(["method", "task", "benchmark", "author", "institution"]);
  });
```

- [ ] **Step 11: terms.ts 한 줄 — Edit 삽입만, 커밋은 코디네이터 (스펙 §8·§9)**

`src/app/terms.ts:22` `  authors: { en: "Authors", ko: "저자" },` 바로 뒤에 **한 줄** 삽입(Edit — old_string은 그 :22 한 줄, new_string은 그 줄 + 아래 줄. 다른 줄 무접촉 — 이 파일엔 타 세션 미커밋 변경(:36 `review`)이 있다):
```ts
  institutions: { en: "Institutions", ko: "기관" }, // 기관 사이클 §8 — /institutions h1·백링크(nav-back). 삽입 T1·커밋 코디네이터.
```
`git diff src/app/terms.ts | grep '^+' | grep -c institutions` → 기대 `1`. **`git add src/app/terms.ts` 금지** — 아래 커밋 A·B의 add 목록에 없다. 코디네이터가 **T3 뒤·T6 앞** 한 번에 그 줄만 따로 커밋한다(D12·D24 — package.json `institutions:seed` 한 줄과 같은 커밋).

- [ ] **Step 12: 초록·전량·커밋 A**

```bash
npx vitest run tests/db/institution-schema.test.ts tests/classify/entity-kind-tables.test.ts   # 기대: 전부 초록
npx tsc --noEmit -p . && npx vitest run 2>&1 | tail -6                                          # 기대: 0 · N0 + 5 초록(institution-schema 5)
git add src/db/schema.ts drizzle/0047_institution_entity.sql drizzle/meta/0047_snapshot.json drizzle/meta/_journal.json src/classify/entity-kind-tables.ts src/app/entity-kind-ui.ts src/notes/prompts.ts src/app/entity-labels.ts tests/db/institution-schema.test.ts tests/classify/entity-kind-tables.test.ts
git status --short --cached      # 기대: 위 10경로만(terms.ts·타 세션 파일 없음. 디렉터리 통째 add 금지 — D26)
git commit -F <메시지 파일>       # `-m` 금지 · BOM 금지 · 트레일러 포함(D26)
```
커밋 메시지(파일로):
```
feat: T1 — 다섯째 kind institution — 테이블 4·enum 2곳·상수·0047 생성만·kind 등록 9자리 (§3·§9)

schema: institutions·institution_aliases·institution_alias_revisions·paper_institutions + 상수 9·타입 7 (§3.1~3.5).
상수에 INSTITUTION_VERIFY_MAX_ATTEMPTS=3 포함(D21 — T4 select·T6 lens-queries가 import, 리터럴 두 벌 금지).
0047_institution_entity.sql은 drizzle-kit generate 산출 그대로(문장 13 — 실DB 적용은 코디네이터, 0046 뒤 순차).
등록 9자리: ENTITY_KIND_TABLES(aliases null — 별칭은 원장 테이블)·ENTITY_NOT_FOUND·PASS_D_ALLOWED_TOOLS·ENRICH_SCHEDULE on_demand
 / ENTITY_PAGE_HREF·ENTITY_MARKDOWN / PASS_D_NOUN·PASS_D_SECTION_LABELS(INSTITUTION_SECTION_LABEL 신설) / SECTION_LABEL_BY_KIND.
Step 5 실측(enum 추가 직후 tsc): <uniq -c 출력 그대로> → 정의 9자리 + 인덱싱 소비처 N자리, 표를 채우자 소비처 오류 전부 소멸(소비처 파일 무접촉).
terms.ts `institutions` 한 줄은 작업 트리에만(코디네이터 커밋).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

- [ ] **Step 13: 컴파일 실험 (a) — enum 2곳에서 institution 제거 → 정의 9자리 빨강 (스펙 §10 "tsc 9자리")**

커밋 A 뒤. **실험 1건 = 단계 1개**(편집 → 실측 → 복원이 한 호흡이라야 복원 누락이 없다 — 세 실험을 한 단계에 묶지 않는다). 저자 T1 Step 15의 거울: 그때는 임시 추가, 지금은 임시 삭제.

```bash
# Edit replace_all: `"benchmark", "author", "institution"]` → `"benchmark", "author"]` (schema.ts 두 줄)
grep -c '"author", "institution"' src/db/schema.ts        # 기대 0
npx tsc --noEmit -p . 2>&1 | grep "error TS" | sed -E 's/\([0-9,]+\)//' | sort | uniq -c
```
기대 **정확히 9**(각 표의 `institution:` 항목이 초과 속성 — TS2353/TS2322): entity-kind-tables.ts 4 · entity-kind-ui.ts 2 · prompts.ts 2 · entity-labels.ts 1. 테스트 쪽 부수 오류는 이 시점엔 **0이어야 한다**(커밋 A의 테스트는 `ENTITY_KINDS` 런타임 핀과 테이블 import뿐 — `.institution` 접근·`parsePassDOutput(raw, "institution")`은 Step 16~18에서 들어온다). 그 밖의 src 파일이 빨갛다면 기록(체크리스트 갱신 재료 — T7).

```bash
git checkout -- src/db/schema.ts && git diff --exit-code -- src/db/schema.ts && npx tsc --noEmit -p .   # 기대: 무출력·0
```
`uniq -c` 출력을 그대로 보관(Step 19 커밋 B 본문 (a)).

- [ ] **Step 14: 컴파일 실험 (b) — 단일 항목 삭제 → 그 자리 1건**

```bash
# Edit: src/classify/entity-kind-tables.ts의 `  institution: "해당 기관이 없습니다",` 한 줄을 지운다(다른 줄 무접촉)
npx tsc --noEmit -p . 2>&1 | grep -c "error TS"       # 기대 1
npx tsc --noEmit -p . 2>&1 | grep "error TS"          # 기대: TS2741 — ENTITY_NOT_FOUND에 'institution' 없음(:126 근방)
git checkout -- src/classify/entity-kind-tables.ts && git diff --exit-code -- src/classify/entity-kind-tables.ts
```
"표 하나를 빠뜨리면 그 한 자리만 운다"의 실측 — 9자리가 서로 독립임을 보인다. 출력 보관(커밋 B 본문 (b)).

- [ ] **Step 15: 컴파일 실험 (c) — enum 동기 트립와이어**

```bash
# Edit: src/db/schema.ts의 entityRevisions 쪽(:840 근방) 한 줄만 `"author"]`로 되돌린다(entitySections 쪽 :800은 그대로 — 두 enum을 일부러 갈라 놓는다)
npx tsc --noEmit -p . 2>&1 | grep "error TS"
```
기대: `src/classify/entity-kind-tables.ts:37` 근방 **1건**(`_entityKindEnumSync` — 'true'를 'false'에 못 넣음). 두 enum이 갈리면 표 9자리가 아니라 **트립와이어가 먼저** 운다는 것이 이 실험의 값이다.
```bash
git checkout -- src/db/schema.ts && git diff --exit-code -- src/db/schema.ts && npx tsc --noEmit -p .   # 기대: 무출력·0
```
출력 보관(커밋 B 본문 (c)).

- [ ] **Step 16: 런타임 핀 ① entity-kind-tables.test.ts — institution 칸의 값 (스펙 §9·§10)**

전수성은 tsc가 답했다(Step 5·13). 여기부터 세 단계는 **값**을 핀한다. `tests/classify/entity-kind-tables.test.ts` :9 import를 `import { authors, paperAuthors, institutions, paperInstitutions } from "@/db/schema";`로 바꾸고 파일 말미에 추가:

```ts

// ── institution — 다섯째 kind(기관 사이클 §9 표). 전수성은 tsc, 여기는 institution 칸의 값을 핀한다. ────────────
describe("ENTITY_KIND_TABLES.institution", () => {
  it("실물 institutions · 링크 paper_institutions(quotes 없음 = null) · CWC 원천 없음 · aliases null(별칭은 원장 테이블 — 컬럼 아님)", () => {
    const d = ENTITY_KIND_TABLES.institution;
    expect(d.entity.table).toBe(institutions);
    expect(d.entity.id).toBe(institutions.id);
    expect(d.entity.slug).toBe(institutions.slug);
    expect(d.entity.name).toBe(institutions.name);
    expect(d.link.table).toBe(paperInstitutions);
    expect(d.link.paperId).toBe(paperInstitutions.paperId);
    expect(d.link.entityId).toBe(paperInstitutions.institutionId);
    expect(d.link.quotes).toBeNull();
    expect(d.cwcDescription).toBeNull();
    expect(d.aliases).toBeNull();
  });

  it("ENRICH_SCHEDULE on_demand — 주기 kind 집합은 그대로 3종(Pass D 자동 편입 부정)", () => {
    expect(ENRICH_SCHEDULE.institution).toBe("on_demand");
    expect(ENTITY_KINDS.filter(isPeriodicKind)).toEqual(["method", "task", "benchmark"]);
  });

  it("Pass D 도구 정책 undefined(도달 불가 — 도구는 검증기 팩토리가 답한다) · 부재 메시지", () => {
    expect(PASS_D_ALLOWED_TOOLS.institution).toBeUndefined();
    expect(ENTITY_NOT_FOUND.institution).toBe("해당 기관이 없습니다");
  });

  it("parsePassDOutput(raw, 'institution')는 links·hfId를 읽지 않는다 — D 경로 없음의 부정 단언(author 동형)", () => {
    const raw = JSON.stringify({
      definition: { text: "어떤 곳", reason: "근거" },
      links: [{ kind: "homepage", url: "https://example.org", reason: "r" }], hfId: "x/y",
    });
    const out = parsePassDOutput(raw, "institution");
    expect(out.links).toBeNull();
    expect(out.hfId).toBeNull();
    expect(out.definition).toEqual({ text: "어떤 곳", reason: "근거" });
  });
});
```

```bash
npx vitest run tests/classify/entity-kind-tables.test.ts     # 기대: 초록(기존 + 신규 4건). 빨강이면 값 오타 — 스펙 §9 표와 대조
```

- [ ] **Step 17: 런타임 핀 ② entity-kind-ui 신설 · ③ entity-labels · ④ prompts (스펙 §9)**

세 파일 모두 **한 표의 institution 칸 값 하나씩**이라 한 호흡으로 묶는다(Step 16의 4건·Step 18의 렌더 2건과 달리 파일당 단언 1~2줄).

② `tests/home/entity-kind-ui.test.ts` **신설**(ENTITY_PAGE_HREF·ENTITY_MARKDOWN의 런타임 핀은 지금까지 entity-feed 렌더가 간접으로만 들고 있었다. 서버 모듈을 물지 않는 클라 안전 모듈이라 직접 import 가능):
```ts
/** entity-kind-ui.ts의 institution 칸(기관 사이클 §8·§9) — href 문법·마크다운 렌더러 선택의 런타임 핀. 전수성은 tsc. */
import { describe, it, expect } from "vitest";
import { ENTITY_PAGE_HREF, ENTITY_MARKDOWN } from "@/app/entity-kind-ui";
import { ConceptMarkdown, TaskMarkdown } from "@/app/lens-markdown";

describe("entity-kind-ui — institution", () => {
  it("href는 /institutions/<slug> — 템플릿 리터럴 한 곳", () => {
    expect(ENTITY_PAGE_HREF.institution("google-deepmind")).toBe("/institutions/google-deepmind");
    expect(ENTITY_PAGE_HREF.author("ilya-sutskever")).toBe("/authors/ilya-sutskever"); // 기존 칸 무변
  });
  it("마크다운은 ConceptMarkdown(CWC 내부 링크 재작성 없음 — task만 TaskMarkdown)", () => {
    expect(ENTITY_MARKDOWN.institution).toBe(ConceptMarkdown);
    expect(ENTITY_MARKDOWN.task).toBe(TaskMarkdown);
  });
});
```

③ `tests/home/entity-labels.test.ts` :21 `  });` 뒤:
```ts

  it("institution도 갈린다 — '어떤 곳인가' / '서재에서의 궤적'(화면용 짧은 형. 프롬프트용 긴 형과 별개 객체 — D15)", () => {
    expect(SECTION_LABEL_BY_KIND.institution).toEqual({ definition: "어떤 곳인가", usage: "서재에서의 궤적" });
    expect(SECTION_LABEL_BY_KIND.institution).not.toBe(SECTION_LABEL_BY_KIND.author);
  });
```

④ `tests/notes/prompts.test.ts` :5 import에 `INSTITUTION_SECTION_LABEL` 추가(`AUTHOR_SECTION_LABEL, INSTITUTION_SECTION_LABEL, PASS_D_NOUN, PASS_D_SECTION_LABELS,`), :347 `});` 뒤:
```ts

// ── 기관 사이클 §9 — PASS_D_SECTION_LABELS.institution 단일 원천(V 기관 검증기 프롬프트가 같은 표를 쓴다 — T4).
// 화면용 짧은 형(SECTION_LABEL_BY_KIND.institution)은 층이 달라 별개 객체다 — 저자 AUTHOR_SECTION_LABEL 관례(D15).
describe("PASS_D_SECTION_LABELS.institution — 단일 원천·기존 4종 무변", () => {
  it("institution 표는 INSTITUTION_SECTION_LABEL 그 객체 · 명사 '기관' · author·method 칸은 그대로", () => {
    expect(PASS_D_SECTION_LABELS.institution).toBe(INSTITUTION_SECTION_LABEL);
    expect(INSTITUTION_SECTION_LABEL.definition).toBe("어떤 곳인가(설립·상위 조직·연구 분야·대표 그룹 — 공개 정보 범위)");
    expect(INSTITUTION_SECTION_LABEL.usage).toBe("내 서재에서의 궤적(어느 논문을 언제, 어느 영역으로)");
    expect(PASS_D_NOUN.institution).toBe("기관");
    expect(PASS_D_SECTION_LABELS.author).toBe(AUTHOR_SECTION_LABEL);
    expect(PASS_D_SECTION_LABELS.method).toBe(PASS_D_SECTION_LABELS.task);
  });
});
```

```bash
npx vitest run tests/home/entity-kind-ui.test.ts tests/home/entity-labels.test.ts tests/notes/prompts.test.ts   # 기대: 전부 초록
```

- [ ] **Step 18: 런타임 핀 ⑤ entity-feed 렌더 · ⑥ entity-sections validate (스펙 §9·§10)**

**이 두 자리는 T1 소유다(D20):** `tests/home/entity-feed-render.test.tsx`의 `institution 행` 테스트를 T7이 다시 쓰지 않는다 — T7은 같은 파일의 `:67` 설명문 단언 갱신과 `src/app/status/entity-feed.tsx:61` 문구 치환만 한다.

⑤ `tests/home/entity-feed-render.test.tsx` :78 `  });`(author 행 케이스 끝) 뒤(FeedRow.kind는 EntityKind — entity-history.ts — 라 리터럴 "institution"을 받는다):
```tsx

  it("institution 행 — 절 라벨이 '어떤 곳인가'(SECTION_LABEL_BY_KIND.institution)·href는 /institutions/<slug>", () => {
    const html = render([
      { ...base, kind: "institution", slug: "google-deepmind", name: "Google DeepMind",
        action: "create", actor: "llm", reason: "첫 프로필" },
    ]);
    expect(html).toContain(`href="/institutions/google-deepmind?from=${encodeURIComponent("/status")}"`);
    expect(html).toContain("어떤 곳인가");
    expect(html).not.toContain(">정의<");
  });
```

⑥ `tests/api/entity-sections-validate.test.ts` :29 `  });`(benchmark 케이스 끝) 뒤:
```ts

  it("kind=institution이 통과한다 — 다섯째 엔티티(화이트리스트는 ENTITY_KINDS 파생이라 자동 수용 — 기관 사이클 §3.5)", () => {
    expect(validateSectionPost({ action: "save", kind: "institution", id: UUID, sectionKey: "definition", text: "본문" })).toEqual({
      ok: true,
      cmd: { action: "save", kind: "institution", id: UUID, sectionKey: "definition", text: "본문" },
    });
    expect(validateSectionPost({ action: "unlock", kind: "institution", id: UUID, sectionKey: "usage" }).ok).toBe(true);
  });
```

```bash
npx vitest run tests/home/entity-feed-render.test.tsx tests/api/entity-sections-validate.test.ts   # 기대: 전부 초록
```
Step 16~18은 전부 초록이어야 한다(구현이 커밋 A에 이미 있다 — 이 층의 "빨강"은 Step 5의 tsc였다). 하나라도 빨강이면 값 오타(문구·경로)다 — 스펙 §9 표와 대조.

- [ ] **Step 19: 전량·tsc·커밋 B(컴파일 실험 기록)**

```bash
npx tsc --noEmit -p . && npx vitest run 2>&1 | tail -6   # 기대: 0 · N0 + 5(A) + 10(B: kind-tables 4·kind-ui 2·labels 1·prompts 1·feed 1·validate 1) 초록
git add tests/classify/entity-kind-tables.test.ts tests/home/entity-kind-ui.test.ts tests/home/entity-labels.test.ts tests/notes/prompts.test.ts tests/home/entity-feed-render.test.tsx tests/api/entity-sections-validate.test.ts
git status --short --cached      # 기대: 위 6경로만(terms.ts·타 세션 파일 없음. 디렉터리 통째 add 금지 — D26)
git commit -F <메시지 파일>       # `-m` 금지 · BOM 금지 · 트레일러 포함(D26)
```
커밋 메시지(파일로):
```
test: T1 — 기관 kind 런타임 핀 10건(등록 9자리 값·validate 자동 수용)·컴파일 실험 3건 실측 (§9·§10)

컴파일 실험(커밋 A 뒤, 각 실험 뒤 git checkout 복원 — Step 13·14·15):
(a) enum 2곳 institution 제거 → npx tsc --noEmit -p .:
<Step 13의 uniq -c 출력 그대로>
→ 정의 9자리 = entity-kind-tables 4(TABLES·NOT_FOUND·ALLOWED_TOOLS·ENRICH_SCHEDULE)·entity-kind-ui 2·prompts 2·entity-labels 1. 테스트 부수 오류 N건(정의 자리 아님).
(b) ENTITY_NOT_FOUND.institution 한 줄 삭제 → 1건(TS2741). (c) revisions enum만 되돌림 → _entityKindEnumSync 1건.
저자 실측 "9자리 + 인덱싱 10자리" 검산: Step 5 인덱싱 소비처 N자리 전부 표 채움으로 소멸(소비처 무접촉) — ARCHITECTURE §2 갱신은 T7.
절 라벨은 두 층(프롬프트용 INSTITUTION_SECTION_LABEL / 화면용 SECTION_LABEL_BY_KIND) — 저자 AUTHOR_SECTION_LABEL 관례(D15).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

- [ ] **Step 20: 최종 검증·보고**

```bash
git log --oneline -2                                                  # T1 커밋 2개
git log -1 --format=%B | grep -c '<Step'                               # 기대 0
git log -2 --format=%B | grep -c 'Co-Authored-By: Claude Fable 5.1'    # 기대 2 (D26 트레일러)
git status --short                                                     # 기대: Step 0과 같은 타 세션 목록 + ` M src/app/terms.ts`(한 줄 추가분 — 코디네이터 커밋 대기)만
npx tsc --noEmit -p . && npx vitest run 2>&1 | tail -3
```
보고 5줄: 커밋 해시 2 · 테스트 N0 → N0+15 · Step 5 tsc 실측(정의 9 + 인덱싱 N) · Step 13~15 실험 3건 결과 · terms.ts 한 줄 코디네이터 커밋 대기(D12·D24)·0047 적용 대기(0046 뒤).

---

#### 이월 메모(T1 범위 밖 — 코디네이터·후속 태스크가 집는다)
- `src/app/status/entity-feed.tsx:61` 설명문 "개념·분야·벤치마크·저자 페이지의 절 본문이 …"와 그 핀 `tests/home/entity-feed-render.test.tsx:67`(`toContain("개념·분야·벤치마크·저자 페이지의")`) — 화면 문구(E)의 **수동 자리**. **T7**이 "·기관"을 넣고 그 한 단언을 갱신한다(D20 — T6은 이 파일을 만지지 않는다). 같은 파일의 `institution 행` 렌더 테스트는 Step 18이 이미 넣었으므로 T7이 다시 넣지 않는다.
- `tests/verify/author-factory.test.ts:23` `VERIFIER_FACTORIES` = ["benchmark","author"] 핀 — T4가 셋째 등록 때 깬다/고친다.
- `INSTITUTION_PROFILE_VERSION`(entity_revisions.passDVersion에 실릴 기관 프롬프트 버전 상수)은 T4 소유(AUTHOR_PROFILE_VERSION 'ap1' 동형) — T1은 schema 주석에서 "V 기관 검증기(T4)"라고만 가리킨다.
- `INSTITUTION_VERIFY_MAX_ATTEMPTS`는 T1이 schema.ts 상수 묶음에 둔다(D21). T4 `src/verify/institution/select.ts`는 **자체 선언하지 말고** schema에서 import하고, T6 `lens-queries.ts`(`institutionAliasSummary`)·기관 라벨 모듈의 `>= 3` 리터럴도 이 상수를 쓴다(리터럴 두 벌 금지).
- ARCHITECTURE §1 소유권 표(K: 테이블 3 + 파생 1)·§2 체크리스트 적용 실측 표(정의 9·인덱싱 N·실험 3건)·§5 배너 — T7. 재료는 커밋 A·B 본문. T7 문안의 절 라벨 항목은 "단일 상수 공유"가 아니라 **"두 층(프롬프트용/화면용) — 저자 AUTHOR_SECTION_LABEL 관례"**로 적는다(D15 — 스펙 §9 "같은 상수" 문언 정정).
- `src/app/terms.ts` `institutions` 한 줄은 Step 11에서 작업 트리에만 남는다 — 코디네이터가 **T3 뒤·T6 앞** 한 번에 커밋한다(D12·D24).

#### 검증 근거(읽고 확인한 파일:줄)
- 스펙 `docs/superpowers/specs/2026-09-17-institution-entity-design.md` §3.1~3.6·§5.1~5.2(마커·버킷 술어 → 인덱스·상수 근거)·§9 표·§10·§11 T1 행.
- 코디네이터 결정(SECTION 0): **D6**(actor `rule`은 생산자 없음 — 어휘 보존, Step 2 주석) · **D12·D24**(terms.ts 한 줄·커밋 자리) · **D14**(T1 세부 채택 — 초안 이의 2건) · **D15**(절 라벨 두 층 — Step 8·9·17) · **D19**(`profileSnapshot` = apply 시점 감사값, 화면·프롬프트는 라이브 계산 — Step 2) · **D20**(entity-feed institution 행은 T1 소유 — Step 18) · **D21**(`INSTITUTION_VERIFY_MAX_ATTEMPTS`를 schema 상수 묶음에 — Step 1·2·Interfaces) · **D26**(모든 커밋 `-F`·트레일러·`git add` 경로 열거 — Step 12·19).
- `src/db/schema.ts:1-2`(import — `type AnyPgColumn` 이미 있음) · `:127-262`(저자 블록 — 상수·타입·테이블·원장·자기참조 관례·인덱스 명명) · `:263-264`(삽입 지점: 빈 줄 → `export const ingestJobs`) · `:791`(SECTION_KEYS) · `:793-800`·`:836-840`(enum 2곳 — 바이트 동일 줄) · `:864-867`(passDVersion 주석) · `:797-799`(enum 주석).
- `src/classify/entity-kind-tables.ts:17-22`(import) · `:31`(ENTITY_KINDS = entitySections.entityKind.enumValues) · `:36-40`(_entityKindEnumSync) · `:47-64`(shape — quotes/cwcDescription/aliases `| null`) · `:72-119`(표 · `as const satisfies`) · `:126-131` · `:140-148` · `:161-175`(ENRICH_SCHEDULE·PeriodicKind·isPeriodicKind `ENRICH_SCHEDULE[k]`).
- `src/app/entity-kind-ui.ts:18-47` · `src/app/entity-labels.ts:10-27` · `src/notes/prompts.ts:5-6`(import SECTION_KEYS·EntityKind)·`:210-216`(PASS_D_NOUN 도크 — "화면 라벨이 아니라 **프롬프트용 문구**")·`:218-245`(라벨 표 3 — **`:232-237` AUTHOR_SECTION_LABEL 도크와 선언이 두 층 관례의 선례. D15가 인용하는 자리는 `:235`**)·`:246-251`(PASS_D_SECTION_LABELS) · `src/verify/author/prompt.ts:11·:91`(PASS_D_SECTION_LABELS.author 소비 — T4가 institution 칸을 같은 문법으로 쓴다).
- `src/app/terms.ts:12-37`(TERM — :22 authors · :36 review가 타 세션 미커밋 diff) · `git diff src/app/terms.ts`(+1줄 review 실측).
- `src/classify/entity-description.ts:63`(EntityKind 파생) · `src/app/api/entity-sections/logic.ts:10·:34-40`(ENTITY_KINDS 파생 화이트리스트 — 자동 수용).
- 인덱싱 소비처 grep 실측: `src/classify/enrich-excerpts.ts:341` · `enrich-targets.ts:218` · `entity-description.ts:142` · `entity-history.ts:88·191` · `section-edit.ts:33·47·111`(:47·:111은 선언 Record라 조용) · `src/notes/note-channels.ts:274·287·299` · `src/notes/run-pass-d.ts:130`(선언 Record) · `src/app/entity-sections-view.tsx:136·165·166·193`·`src/app/status/entity-feed.tsx:27·43`(선언 Record — 소비처 조용).
- `src/notes/types.ts:239-256`(parseLinks kinds 인자화 — 부정 단언 테스트의 근거) · `tests/classify/entity-kind-tables.test.ts:40-49`(author 부정 단언 원형).
- `drizzle/0045_author_entity.sql`(DDL 문법 — CREATE TABLE·FK·INDEX 관례) · `drizzle/0046_llm_provider.sql` · `drizzle/0000_thankful_nebula.sql:4·22`·`0003:35`·`0004:6`(CREATE TABLE 안 UNIQUE·복합 PK CONSTRAINT 형식) · `drizzle/meta/_journal.json`(idx 46 마지막) · `drizzle.config.ts`(schema·out·dialect) · `package.json:14-15`(db:generate·db:migrate).
- `tests/helpers/db.ts:7-17`(createTestDb — drizzle/*.sql 전량 적용) · `tests/db/schema.test.ts:1-27`(스키마 테스트 문체) · `tests/ingest/authors.test.ts:77-83`(0045 실물 테스트 선례).
- 기존 kind 전수 단언 grep: `tests/classify/entity-kind-tables.test.ts:13-15·30-33` · `tests/home/entity-labels.test.ts:12-25` · `tests/notes/prompts.test.ts:337-347` · `tests/home/entity-feed-render.test.tsx:31·61-78` · `tests/home/entity-sections-view-render.test.tsx:135-165` · `tests/api/entity-sections-validate.test.ts:22-33` · `tests/classify/enrich-targets.test.ts:508-537` · `tests/ops/status-data.test.ts:214-225` · `tests/classify/enrich-excerpts.test.ts:556-568` · `tests/classify/section-write.test.ts:6-58` · `tests/home/terms.test.ts` · `tests/verify/author-factory.test.ts:23`.
- `docs/ARCHITECTURE.md:154-171`(체크리스트 — tsc 9자리·인덱싱 10자리·수동 자리) · `:63-91`(K·E 소유·"기관 예정") · `:196-201`(R10 — 자기참조 FK 이름 63자 절단 실측).
- 선례 플랜: `docs/superpowers/plans/2026-09-17-plan-llm-provider-codex.md:45-146`(형식) · `docs/superpowers/plans/2026-09-16-plan-author-entity.md:68-100·260-320·1119-1149`(T1 헤더·마이그레이션·tsc 빨강·컴파일 실험 단계).
- `tsconfig.json:31-40`(include `**/*.ts` — 테스트도 tsc 대상) · `git branch --show-current` = master(코디네이터가 institution-entity 브랜치를 T1 앞에 만든다는 전제 — Step 0 가드, D24).

#### 계약 이의
**없음 — 초안이 남겼던 이의와 검사 2인이 잡은 T1 항목은 전부 결정으로 닫혔다.**
- `institutionAliasRevisions.actor` enum `["rule","llm","user"]` · `beforeId`/`afterId` FK 없음(null = "기관 아님" 값) · `institutionAliases.institutionId`·`paperInstitutions.institutionId` cascade 없음(기관 행 삭제 경로 없음) · `PaperInstitutionVia` 타입 export — **D14로 닫힘**(채택. COMMON 계약 표 T1 타입 목록에 `PaperInstitutionVia` 1줄 추가).
- actor의 `rule` 값에 당장 생산자가 없다는 점 — **D6으로 닫힘**(규칙 판정은 원장 행을 남기지 않는다. 증거는 `aliases.source='rule'`·`decided_at`. 어휘는 스펙 §3.3대로 보존하고 "생산자 없음(D6)"을 schema 주석에 적는다 — Step 2).
- `profileSnapshot`의 의미("재구축 뒤 계산"인가 "apply 시점 기록"인가) — **D19로 닫힘**(apply 시점 기록 = 감사값. 화면·프롬프트의 "달라진 것"은 T6·T4가 `computeInstitutionSnapshot`으로 라이브 계산 — Step 2 주석이 그대로 적는다).
- 절 라벨이 두 표라는 점(스펙 §9 "같은 상수" 문언과의 어긋남) — **D15로 닫힘**(두 층 유지 · 스펙 문언 정정 · T7 ARCHITECTURE 문안도 두 층으로 — Step 8·9·17·이월 메모).
- `INSTITUTION_VERIFY_MAX_ATTEMPTS`의 거처 — **D21로 닫힘**(T1 schema 상수 묶음. T4 select·T6 lens-queries가 import — Step 1·2·Interfaces·이월 메모).
- `tests/home/entity-feed-render.test.tsx` institution 행의 소유(T1 Step 18 ↔ T7 Step 4 중복) — **D20으로 닫힘**(T1 소유. T7은 설명문 단언 + `entity-feed.tsx:61`만).


---


### Task 2: 정규화 순수 모듈 (K 순수)

**Files:**
- Create: `src/institutions/normalize.ts` · `tests/institutions/normalize.test.ts`
- Modify: 없음 (`src/graph/map-stats.ts:14-30` normalizeOrg는 **읽기만** — 흡수는 T3)

**Interfaces:**
- Consumes: `INSTITUTION_MAX_DEPTH`(T1, `@/db/schema`) — **테스트 파일에서만** import한다(무결성 4항의 깊이 상한을 커널 상수에 핀). `src/institutions/normalize.ts` 자체는 **import 0**(DB·네트워크·스키마 어느 것도 끌지 않는다 — §4 "네트워크·DB 0").
- Produces:
```ts
export function preprocessAffiliation(raw: string): string;
export type SeedInstitution = { slug: string; name: string; parent?: string; mergedInto?: string };
export const SEED_INSTITUTIONS: readonly SeedInstitution[];          // 31곳
export const SEED_ALIASES: readonly { key: string; slug: string }[]; // 52표기
export function matchSeed(key: string): string | null;
export function classifyRaw(raw: string): { kind: "rule"; slug: string } | { kind: "pending" };
```

**제약:** `claude -p`·codex 실행 금지 · 실DB 쓰기 금지 · dev 서버 재시작 금지 · 실 네트워크 금지 · 타 세션 미커밋 파일(src/review/·src/app/inbox/*·src/app/terms.ts·package.json·src/graph/mode-copy.ts·src/insights/·tests/{graph/mode-copy,inbox,insights,review,home/nav-back}…) 무접촉.
이 태스크는 **새 파일 2개만** 만든다 — 기존 파일 0줄 수정. `git add`는 경로 지정(`src/institutions/normalize.ts tests/institutions/normalize.test.ts`)만.

---

- [ ] **Step 1: 전처리 실패 테스트** — `tests/institutions/normalize.test.ts` 새로 만든다(파일 머리 + 첫 describe만):

```ts
import { describe, it, expect } from "vitest";
import { INSTITUTION_MAX_DEPTH } from "@/db/schema";
import {
  preprocessAffiliation, matchSeed, classifyRaw, SEED_INSTITUTIONS, SEED_ALIASES,
} from "@/institutions/normalize";

// ---------------------------------------------------------------------------
// §4 preprocessAffiliation — 비교 키(저장하지 않는다)
// ---------------------------------------------------------------------------
describe("preprocessAffiliation — 비교 키", () => {
  it("trim·연속 공백 접기·소문자", () => {
    expect(preprocessAffiliation("  Google   DeepMind  ")).toBe("google deepmind");
    expect(preprocessAffiliation("OpenAI")).toBe("openai");
  });
  it("괄호 속 내용 제거 — ① current_affiliation의 직위·기간", () => {
    expect(preprocessAffiliation("Google DeepMind (Research Scientist, 2024~)")).toBe("google deepmind");
    expect(preprocessAffiliation("Meta AI (FAIR)")).toBe("meta ai");
    expect(preprocessAffiliation("Anthropic [SF]")).toBe("anthropic");
    // 닫히지 않은 괄호(잘린 LLM 자유 문장)도 끝까지 버린다
    expect(preprocessAffiliation("Microsoft Research (Senior Researcher")).toBe("microsoft research");
  });
  it("법인 접미 제거 — 꼬리 토큰만, 반복", () => {
    expect(preprocessAffiliation("Google, Inc.")).toBe("google");
    expect(preprocessAffiliation("Anthropic PBC")).toBe("anthropic");
    expect(preprocessAffiliation("Meta Platforms, Inc")).toBe("meta platforms");
    expect(preprocessAffiliation("Moonshot AI Co., Ltd.")).toBe("moonshot ai");
    expect(preprocessAffiliation("Mistral AI SAS")).toBe("mistral ai");
  });
  it("구두점 통일 — &→and · 그 외 비영숫자는 공백 · 숫자 보존", () => {
    expect(preprocessAffiliation("Hugging-Face")).toBe("hugging face");
    expect(preprocessAffiliation("University of California, Berkeley")).toBe("university of california berkeley");
    expect(preprocessAffiliation("Science & Technology")).toBe("science and technology");
    expect(preprocessAffiliation("AI2")).toBe("ai2");
  });
  it("빈손 입력·기호만 있는 입력은 빈 문자열", () => {
    expect(preprocessAffiliation("   ")).toBe("");
    expect(preprocessAffiliation("—")).toBe("");
    // 접미만 남는 경우는 비우지 않는다(마지막 한 토큰은 지키고 pending으로 흘린다)
    expect(preprocessAffiliation("Inc.")).toBe("inc");
  });
});
```

실행 `npx vitest run tests/institutions/normalize.test.ts` → 기대: `Failed to resolve import "@/institutions/normalize"`로 파일 전체 빨강.

- [ ] **Step 2: preprocessAffiliation 구현** — `src/institutions/normalize.ts` 새 파일(머리 도크 + 전처리까지만):

```ts
/**
 * 기관 표기 정규화 — 순수 모듈(기관 엔티티 설계 §4). **import 0**: DB·네트워크·스키마 어느 것도 끌지 않는다.
 * 소비처는 T3 applySeedAliases(세 층의 distinct raw를 rule/pending으로 가르는 자리)와 T4 승격 apply뿐이고,
 * 이 파일은 그 둘이 같은 규칙을 두 벌 갖지 않게 하는 단일 원천이다(§12 "규칙 오접" 완화).
 *
 * 왜 부분 문자열 사슬이 아닌가: 선례 normalizeOrg(src/graph/map-stats.ts:14-30)는 `s.includes("meta")`로 접어
 * "metabolic …"을 Meta로 접을 수 있었고, deepmind를 google보다 **먼저** 검사하는 순서 의존으로만 오분류를 막았다.
 * 여기서는 순서 의존을 없앤다 — 토큰 집합 포함(정확 일치 또는 토큰 차 ≤ 1)만 쓰고, 동점이면 접지 않는다(pending).
 *
 * 전처리 결과는 **비교 키일 뿐 저장하지 않는다**(원장 institution_aliases.raw는 trim만 한 원문 — §3.2).
 */

/** 법인 접미(꼬리 토큰에서만 떨어뜨린다 — 이름 중간의 같은 낱말은 건드리지 않는다). */
const LEGAL_SUFFIX_TOKENS: ReadonlySet<string> = new Set([
  "inc", "incorporated", "corp", "corporation", "co", "ltd", "limited", "llc", "llp", "lp",
  "plc", "pbc", "gmbh", "ag", "sa", "sas", "bv", "nv", "ab", "oy", "as", "pte", "pty", "kk",
]);

/**
 * 비교 키: 괄호 속 제거 → 소문자 → `&`→`and` → 비영숫자는 공백 → 연속 공백 접기 → 꼬리 법인 접미 제거.
 * 괄호가 **이름의 일부**인 기관(예: 정본 "Meta AI (FAIR)")은 씨앗표에 괄호 없는 키("meta ai")로 싣는다 — §4.
 */
export function preprocessAffiliation(raw: string): string {
  const noParens = raw
    .normalize("NFC")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/[([][^)\]]*$/g, " "); // 닫히지 않은 괄호는 끝까지 버린다(잘린 자유 문장)
  const tokens = noParens
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter((t) => t.length > 0);
  while (tokens.length > 1 && LEGAL_SUFFIX_TOKENS.has(tokens[tokens.length - 1])) tokens.pop();
  return tokens.join(" ");
}
```

실행 `npx vitest run tests/institutions/normalize.test.ts` → 첫 describe 6건 초록(나머지 describe는 아직 없다).
커밋: `git add src/institutions/normalize.ts tests/institutions/normalize.test.ts && git commit -F <msg>` —
`feat: T2 — 기관 표기 전처리(괄호·법인 접미·구두점 통일) 순수 함수 (§4)` + 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`(BOM 금지).

- [ ] **Step 3: 씨앗표·matchSeed 실패 테스트** — 같은 테스트 파일에 이어 붙인다(§2 실측 표기 40개 전수 + 양성/음성):

```ts
// ---------------------------------------------------------------------------
// §2 실측 표기 전수 — 씨앗표가 세 층(①③④)에서 실제로 본 표기를 전부 덮는가
// ---------------------------------------------------------------------------
const OBSERVED: readonly [string, string][] = [
  ["Google", "google"],
  ["Google Research", "google-research"],
  ["Google Brain", "google-brain"],
  ["DeepMind", "google-deepmind"],
  ["Google DeepMind", "google-deepmind"],
  ["Meta", "meta"],
  ["Meta AI", "meta-ai"],
  ["Facebook AI Research", "meta-ai"],
  ["Facebook", "meta"],
  ["Meta Superintelligence Labs", "meta-superintelligence-labs"],
  ["Allen Institute for AI", "ai2"],
  ["Allen Institute for Artificial Intelligence", "ai2"],
  ["AI2", "ai2"],
  ["OpenAI", "openai"],
  ["Anthropic", "anthropic"],
  ["Microsoft", "microsoft"],
  ["Microsoft AI", "microsoft-ai"],
  ["Microsoft Research", "microsoft-research"],
  ["Mistral AI", "mistral-ai"],
  ["Mistral", "mistral-ai"],
  ["Stanford University", "stanford-university"],
  ["Stanford", "stanford-university"],
  ["University of Washington", "university-of-washington"],
  ["Tsinghua University", "tsinghua-university"],
  ["Inflection AI", "inflection-ai"],
  ["NVIDIA", "nvidia"],
  ["Alibaba", "alibaba"],
  ["Moonshot AI", "moonshot-ai"],
  ["Moonshot", "moonshot-ai"],
  ["DeepSeek", "deepseek"],
  ["Hugging Face", "hugging-face"],
  ["Cohere", "cohere"],
  ["Ideogram", "ideogram"],
  ["Reflection AI", "reflection-ai"],
  ["University of Toronto", "university-of-toronto"],
  ["Harvard University", "harvard-university"],
  ["UC Berkeley", "uc-berkeley"],
  ["MIT", "mit"],
  ["CMU", "carnegie-mellon-university"],
  ["Carnegie Mellon University", "carnegie-mellon-university"],
];

describe("matchSeed — §2 실측 표기 40개", () => {
  it.each(OBSERVED)("%s → %s", (raw, slug) => {
    expect(matchSeed(preprocessAffiliation(raw))).toBe(slug);
  });
});

// ---------------------------------------------------------------------------
// 토큰 일치 규칙 — 양성/음성(부분 문자열 금지)
// ---------------------------------------------------------------------------
describe("matchSeed — 토큰 차 ≤ 1 양성", () => {
  it("긴 표기의 꼬리 한 토큰은 흡수한다", () => {
    expect(matchSeed(preprocessAffiliation("Google DeepMind London"))).toBe("google-deepmind");
    expect(matchSeed(preprocessAffiliation("DeepMind London"))).toBe("google-deepmind");
    expect(matchSeed(preprocessAffiliation("Meta AI Research"))).toBe("meta-ai");
    expect(matchSeed(preprocessAffiliation("Facebook AI"))).toBe("meta");
    expect(matchSeed(preprocessAffiliation("MIT CSAIL"))).toBe("mit");
    expect(matchSeed(preprocessAffiliation("Microsoft Research Asia"))).toBe("microsoft-research");
    expect(matchSeed(preprocessAffiliation("Tsinghua University, Beijing"))).toBe("tsinghua-university");
    expect(matchSeed(preprocessAffiliation("Alibaba Group Holding"))).toBe("alibaba");
  });
  it("토큰이 더 많은 씨앗이 이긴다 — 순서 의존(deepmind→google) 없이", () => {
    expect(matchSeed("google deepmind")).toBe("google-deepmind"); // "google"(1)·"deepmind"(1)이 아니라 (2)
    expect(matchSeed("google brain")).toBe("google-brain");       // 흡수처 해소는 T3 loadAliasMap
    expect(matchSeed("carnegie mellon university")).toBe("carnegie-mellon-university");
  });
});

describe("matchSeed — 음성(부분 문자열 함정)", () => {
  it("씨앗 키가 토큰으로 서 있지 않으면 접지 않는다", () => {
    expect(matchSeed(preprocessAffiliation("Metabolic Institute"))).toBeNull();   // includes("meta") 함정
    expect(matchSeed(preprocessAffiliation("Committees"))).toBeNull();            // \bmit\b 대체
    expect(matchSeed(preprocessAffiliation("Googleplex"))).toBeNull();
    expect(matchSeed(preprocessAffiliation("Meta-Analysis Group"))).toBeNull();   // 하이픈 분해 뒤에도 토큰 차 2
  });
  it("토큰 차 2 이상은 조용히 접지 않고 pending으로 흘린다", () => {
    expect(matchSeed(preprocessAffiliation("CMU Language Technologies"))).toBeNull();
    expect(matchSeed(preprocessAffiliation("Cohere For AI"))).toBeNull();
    expect(matchSeed(preprocessAffiliation("Independent Researcher"))).toBeNull();
    expect(matchSeed("")).toBeNull();
  });
  it("동점(같은 토큰 수, 다른 기관)은 null — 규칙이 임의로 고르지 않는다", () => {
    // "microsoft ai"(2)와 "microsoft research"(2)가 동시에 걸린다 → 승격 버킷으로
    expect(matchSeed(preprocessAffiliation("Microsoft AI Research"))).toBeNull();
  });
});
```

실행 `npx vitest run tests/institutions/normalize.test.ts` → 기대: `matchSeed is not a function`/`SEED_… undefined`로 새 describe 전부 빨강(첫 describe는 초록 유지).

- [ ] **Step 4: 씨앗표 + matchSeed 구현** — `src/institutions/normalize.ts`에 이어 붙인다:

```ts
// ---------------------------------------------------------------------------
// 씨앗표 — 손수(§4). 2단 구조만 싣는다(깊이 ≤ 2 = INSTITUTION_MAX_DEPTH).
//   parent: 표시·집계를 상위로 접는 자리(기존 그래프가 보이던 "모기업 이름"을 T3 aliasDisplayName이 여기서 얻는다).
//   mergedInto: 흡수(폐지·개명) — Google Brain은 2023년 DeepMind와 합쳐 Google DeepMind가 됐다.
// 여기 없는 표기는 pending으로 흘러 승격 회차(T4)가 판정한다 — 씨앗표를 넓히려 부분 문자열로 타협하지 않는다.
// ---------------------------------------------------------------------------
export type SeedInstitution = { slug: string; name: string; parent?: string; mergedInto?: string };

export const SEED_INSTITUTIONS: readonly SeedInstitution[] = [
  { slug: "google", name: "Google" },
  { slug: "google-research", name: "Google Research", parent: "google" },
  { slug: "google-deepmind", name: "Google DeepMind", parent: "google" },
  { slug: "google-brain", name: "Google Brain", mergedInto: "google-deepmind" },
  { slug: "meta", name: "Meta" },
  { slug: "meta-ai", name: "Meta AI (FAIR)", parent: "meta" },
  { slug: "meta-superintelligence-labs", name: "Meta Superintelligence Labs", parent: "meta" },
  { slug: "microsoft", name: "Microsoft" },
  { slug: "microsoft-research", name: "Microsoft Research", parent: "microsoft" },
  { slug: "microsoft-ai", name: "Microsoft AI", parent: "microsoft" },
  { slug: "openai", name: "OpenAI" },
  { slug: "anthropic", name: "Anthropic" },
  { slug: "ai2", name: "Ai2" },
  { slug: "mistral-ai", name: "Mistral AI" },
  { slug: "inflection-ai", name: "Inflection AI" },
  { slug: "nvidia", name: "NVIDIA" },
  { slug: "alibaba", name: "Alibaba" },
  { slug: "moonshot-ai", name: "Moonshot AI" },
  { slug: "deepseek", name: "DeepSeek" },
  { slug: "hugging-face", name: "Hugging Face" },
  { slug: "cohere", name: "Cohere" },
  { slug: "ideogram", name: "Ideogram" },
  { slug: "reflection-ai", name: "Reflection AI" },
  { slug: "stanford-university", name: "Stanford University" },
  { slug: "university-of-washington", name: "University of Washington" },
  { slug: "tsinghua-university", name: "Tsinghua University" },
  { slug: "university-of-toronto", name: "University of Toronto" },
  { slug: "harvard-university", name: "Harvard University" },
  { slug: "uc-berkeley", name: "UC Berkeley" },
  { slug: "mit", name: "MIT" },
  { slug: "carnegie-mellon-university", name: "Carnegie Mellon University" },
];

/** 표기 → slug. key는 preprocessAffiliation의 **고정점**이어야 한다(테스트가 핀). */
export const SEED_ALIASES: readonly { key: string; slug: string }[] = [
  { key: "google", slug: "google" },
  { key: "google research", slug: "google-research" },
  { key: "google deepmind", slug: "google-deepmind" },
  { key: "deepmind", slug: "google-deepmind" },
  { key: "google brain", slug: "google-brain" },
  { key: "meta", slug: "meta" },
  { key: "facebook", slug: "meta" },
  { key: "meta ai", slug: "meta-ai" },
  { key: "facebook ai research", slug: "meta-ai" },
  { key: "meta superintelligence labs", slug: "meta-superintelligence-labs" },
  { key: "microsoft", slug: "microsoft" },
  { key: "microsoft research", slug: "microsoft-research" },
  { key: "microsoft ai", slug: "microsoft-ai" },
  { key: "openai", slug: "openai" },
  { key: "open ai", slug: "openai" },
  { key: "anthropic", slug: "anthropic" },
  { key: "ai2", slug: "ai2" },
  { key: "allen institute for ai", slug: "ai2" },
  { key: "allen institute for artificial intelligence", slug: "ai2" },
  { key: "mistral ai", slug: "mistral-ai" },
  { key: "mistral", slug: "mistral-ai" },
  { key: "inflection ai", slug: "inflection-ai" },
  { key: "nvidia", slug: "nvidia" },
  { key: "alibaba", slug: "alibaba" },
  { key: "alibaba group", slug: "alibaba" },
  { key: "moonshot ai", slug: "moonshot-ai" },
  { key: "moonshot", slug: "moonshot-ai" },
  { key: "deepseek", slug: "deepseek" },
  { key: "deepseek ai", slug: "deepseek" },
  { key: "hugging face", slug: "hugging-face" },
  { key: "huggingface", slug: "hugging-face" },
  { key: "cohere", slug: "cohere" },
  { key: "ideogram", slug: "ideogram" },
  { key: "ideogram ai", slug: "ideogram" },
  { key: "reflection ai", slug: "reflection-ai" },
  { key: "stanford university", slug: "stanford-university" },
  { key: "stanford", slug: "stanford-university" },
  { key: "university of washington", slug: "university-of-washington" },
  { key: "tsinghua university", slug: "tsinghua-university" },
  { key: "tsinghua", slug: "tsinghua-university" },
  { key: "university of toronto", slug: "university-of-toronto" },
  { key: "harvard university", slug: "harvard-university" },
  { key: "harvard", slug: "harvard-university" },
  { key: "uc berkeley", slug: "uc-berkeley" },
  { key: "berkeley", slug: "uc-berkeley" },
  { key: "berkeley ai research", slug: "uc-berkeley" },
  { key: "university of california berkeley", slug: "uc-berkeley" },
  { key: "mit", slug: "mit" },
  { key: "massachusetts institute of technology", slug: "mit" },
  { key: "carnegie mellon university", slug: "carnegie-mellon-university" },
  { key: "carnegie mellon", slug: "carnegie-mellon-university" },
  { key: "cmu", slug: "carnegie-mellon-university" },
];

const SEED_BY_KEY: ReadonlyMap<string, string> = new Map(SEED_ALIASES.map((a) => [a.key, a.slug]));
const SEED_TOKEN_SETS: readonly { tokens: readonly string[]; slug: string }[] = SEED_ALIASES.map((a) => ({
  tokens: [...new Set(a.key.split(" "))],
  slug: a.slug,
}));

/**
 * 정확 일치 또는 단어 경계 **토큰 집합** 일치(§4):
 *   key의 토큰 집합이 씨앗 키의 토큰 집합을 전부 포함하고, 토큰 수 차 ≤ 1.
 * 여러 씨앗이 걸리면 **토큰 수가 많은 쪽**이 이긴다("google deepmind" > "google"·"deepmind" —
 * normalizeOrg가 검사 순서로 풀던 것을 여기서는 구체성으로 푼다). 최다 동점이 서로 다른 기관이면
 * **접지 않는다**(null → pending): 규칙이 둘 중 하나를 임의로 고르면 조용한 오접이 된다(§12).
 */
export function matchSeed(key: string): string | null {
  const exact = SEED_BY_KEY.get(key);
  if (exact) return exact;
  const tokens = new Set(key.split(" ").filter((t) => t.length > 0));
  if (tokens.size === 0) return null;
  let bestLen = 0;
  const best = new Set<string>();
  for (const seed of SEED_TOKEN_SETS) {
    if (seed.tokens.length < bestLen) continue;
    if (tokens.size < seed.tokens.length || tokens.size - seed.tokens.length > 1) continue;
    if (!seed.tokens.every((t) => tokens.has(t))) continue;
    if (seed.tokens.length > bestLen) { bestLen = seed.tokens.length; best.clear(); }
    best.add(seed.slug);
  }
  return best.size === 1 ? [...best][0] : null;
}
```

실행 `npx vitest run tests/institutions/normalize.test.ts` → 4개 describe 전부 초록(실측 40 + 양성 + 음성 3건).
커밋: `git add src/institutions/normalize.ts tests/institutions/normalize.test.ts && git commit -F <msg>` —
`feat: T2 — 씨앗표 31기관·52표기 + matchSeed(정확·토큰 차 ≤ 1·동점 pending) (§4·§2)`.

- [ ] **Step 5: 씨앗 무결성 4항 + 고정점 테스트**(데이터 핀 — 초록 확인 뒤 **무력화 실험**으로 빨강을 본다) — 테스트 파일에 이어 붙인다:

```ts
// ---------------------------------------------------------------------------
// 씨앗 무결성(§4) — slug 유일 · parent/mergedInto 존재 · 순환 없음 · 깊이 ≤ 2 · key 고정점
// ---------------------------------------------------------------------------
describe("씨앗 무결성", () => {
  const bySlug = new Map(SEED_INSTITUTIONS.map((s) => [s.slug, s]));

  it("① slug 유일 · 별칭 key 유일 · 별칭이 가리키는 slug는 전부 존재", () => {
    expect(bySlug.size).toBe(SEED_INSTITUTIONS.length);
    const keys = SEED_ALIASES.map((a) => a.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const a of SEED_ALIASES) expect(bySlug.has(a.slug)).toBe(true);
    // 모든 기관은 적어도 한 표기로 도달 가능해야 한다(죽은 씨앗 금지)
    const reached = new Set(SEED_ALIASES.map((a) => a.slug));
    expect([...bySlug.keys()].filter((s) => !reached.has(s))).toEqual([]);
  });

  it("② parent·mergedInto는 목록 안에 있고, 둘을 동시에 갖지 않는다", () => {
    for (const s of SEED_INSTITUTIONS) {
      if (s.parent) expect(bySlug.has(s.parent)).toBe(true);
      if (s.mergedInto) expect(bySlug.has(s.mergedInto)).toBe(true);
      expect(s.parent != null && s.mergedInto != null).toBe(false);
      // 흡수처·상위가 그 자신은 흡수된 기관이면 안 된다(사슬 금지 — T3 loadAliasMap이 1단만 푼다)
      if (s.mergedInto) expect(bySlug.get(s.mergedInto)!.mergedInto).toBeUndefined();
      if (s.parent) expect(bySlug.get(s.parent)!.mergedInto).toBeUndefined();
    }
  });

  it("③ 순환 없음 — parent·mergedInto 각각", () => {
    const walk = (start: SeedInstitution, next: (s: SeedInstitution) => string | undefined) => {
      const seen = new Set<string>([start.slug]);
      let cur: SeedInstitution | undefined = start;
      while (cur) {
        const n = next(cur);
        if (!n) return seen.size;
        expect(seen.has(n)).toBe(false); // 순환
        seen.add(n);
        cur = bySlug.get(n);
      }
      return seen.size;
    };
    for (const s of SEED_INSTITUTIONS) {
      walk(s, (x) => x.parent);
      walk(s, (x) => x.mergedInto);
    }
  });

  it("④ 깊이 ≤ INSTITUTION_MAX_DEPTH(2) — 조부모 금지", () => {
    expect(INSTITUTION_MAX_DEPTH).toBe(2);
    for (const s of SEED_INSTITUTIONS) {
      let depth = 1;
      let cur = s;
      while (cur.parent) { depth += 1; cur = bySlug.get(cur.parent)!; }
      expect(depth).toBeLessThanOrEqual(INSTITUTION_MAX_DEPTH);
    }
  });

  it("⑤ key는 preprocessAffiliation의 고정점", () => {
    for (const a of SEED_ALIASES) expect(preprocessAffiliation(a.key)).toBe(a.key);
  });

  it("⑥ 정본 name도 자기 slug로 되돌아온다(왕복)", () => {
    for (const s of SEED_INSTITUTIONS) {
      expect(matchSeed(preprocessAffiliation(s.name))).toBe(s.slug);
    }
  });
});
```

실행 `npx vitest run tests/institutions/normalize.test.ts` → 6건 초록.
**무력화 실험 3번**(각 1건만 빨강이어야 한다 — 확인 뒤 즉시 복원):
① `{ slug: "google-research", …, parent: "google-brain" }`로 바꿔 ②가 빨강(흡수 기관이 상위) →
② `{ slug: "meta-ai", …, parent: "meta-superintelligence-labs" }`로 바꿔 ④가 빨강(깊이 3) →
③ `{ key: "harvard,", slug: "harvard-university" }`(쉼표)로 바꿔 ⑤만 빨강(대문자로 바꾸면 ⑤와 실측 40 표가 **같이** 빨강이 되어 무력화 실험이 되지 않는다 — 한 번에 한 칸).
커밋: `test: T2 — 씨앗 무결성 4항·key 고정점·정본 이름 왕복 (§4)`.

- [ ] **Step 6: classifyRaw + 선례 사슬 대조 → tsc → 커밋** — 테스트 먼저(빨강), 구현, 초록:

```ts
// ---------------------------------------------------------------------------
// classifyRaw — 전처리+matchSeed 합성. 순수·결정론(§4)
// ---------------------------------------------------------------------------
describe("classifyRaw", () => {
  it("씨앗에 걸리면 rule, 아니면 pending", () => {
    expect(classifyRaw("Google DeepMind (London)")).toEqual({ kind: "rule", slug: "google-deepmind" });
    expect(classifyRaw("  Anthropic PBC ")).toEqual({ kind: "rule", slug: "anthropic" });
    expect(classifyRaw("Metabolic Institute")).toEqual({ kind: "pending" });
    expect(classifyRaw("")).toEqual({ kind: "pending" });
  });
  it("같은 입력 같은 출력 — 100회 반복 동일(결정론)", () => {
    const raw = "Facebook AI Research, Menlo Park";
    const first = classifyRaw(raw);
    for (let i = 0; i < 100; i += 1) expect(classifyRaw(raw)).toEqual(first);
  });
});

// ---------------------------------------------------------------------------
// 선례 대조 — normalizeOrg(src/graph/map-stats.ts:14-30)가 접던 것을 토큰 일치로 덮는다.
// 그 사슬은 T3에서 원장 조회로 흡수된다(§7) — 여기서는 "덜 접지 않는다"만 확인한다.
// ---------------------------------------------------------------------------
describe("normalizeOrg 사슬 커버리지", () => {
  it.each([
    ["Google Brain", "google-brain"],       // 구: Google (모기업 평탄화 → 이제 parent google로 접힌다)
    ["google deepmind", "google-deepmind"], // 구: DeepMind (검사 순서 의존)
    ["Meta AI Research", "meta-ai"],
    ["Facebook AI", "meta"],
    ["Microsoft Research", "microsoft-research"],
    ["OpenAI", "openai"],
    ["Anthropic PBC", "anthropic"],
    ["Stanford University", "stanford-university"],
    ["UC Berkeley", "uc-berkeley"],
    ["Berkeley AI Research", "uc-berkeley"],
    ["MIT CSAIL", "mit"],
    ["Carnegie Mellon University", "carnegie-mellon-university"],
    ["Tsinghua University", "tsinghua-university"],
  ])("%s → %s", (raw, slug) => expect(classifyRaw(raw)).toEqual({ kind: "rule", slug }));

  it("구 사슬이 접던 2가지는 의식적으로 pending(조용한 오접 대신 승격 버킷)", () => {
    // 구: "CMU Language Technologies"→CMU(부분 문자열), "Committees"→무변
    expect(classifyRaw("CMU Language Technologies")).toEqual({ kind: "pending" });
    expect(classifyRaw("Committees")).toEqual({ kind: "pending" });
  });
});
```

구현(`src/institutions/normalize.ts` 끝):

```ts
/** 원문 표기 한 줄을 씨앗 규칙으로 가른다 — T3 applySeedAliases가 이 결과로 source rule/pending을 넣는다. */
export function classifyRaw(raw: string): { kind: "rule"; slug: string } | { kind: "pending" } {
  const slug = matchSeed(preprocessAffiliation(raw));
  return slug === null ? { kind: "pending" } : { kind: "rule", slug };
}
```

실행 `npx vitest run tests/institutions/normalize.test.ts`(전부 초록) → `npx tsc --noEmit -p .`(0 오류) → `npx vitest run`(기준선 1911 + 이 파일만큼 증가, 기존 실패 0 — 특히 `tests/graph/map-stats.test.ts`는 **무변**).
커밋: `git add src/institutions/normalize.ts tests/institutions/normalize.test.ts && git commit -F <msg>` —
`feat: T2 — classifyRaw(rule|pending) + 선례 normalizeOrg 사슬 커버리지 대조 (§4·§7)`.

---

**검증 근거**
- 스펙 §4 전문(`docs/superpowers/specs/2026-09-17-institution-entity-design.md:66-73`) — 전처리 4항목·씨앗 무결성 5항·matchSeed 토큰 규칙("google deepmind london"·"meta" 단독·"metabolic institute")·classifyRaw 합성. §2 실측 표기 목록(`:21-32`) — 이 절의 `OBSERVED` 40행이 그 목록(+ 사용자 지정 추가 표기)을 그대로 옮긴 것.
- `src/graph/map-stats.ts:14-30` normalizeOrg 실측 사슬: `deepmind`→`google`→`meta|facebook`→`microsoft`→`openai`→`anthropic`→`stanford`→`uc berkeley|berkeley`→`/\bmit\b/i`→`carnegie|cmu`→`tsinghua`, 미매칭은 `raw.trim()`. 접던 표기 전부를 Step 6 대조 표가 덮고, 의식적 제외 2건(`CMU Language Technologies`·`Committees`)만 pending.
- `tests/graph/map-stats.test.ts:11-40` — 구 사슬이 핀으로 박아둔 입력 문자열 목록(`Google Brain`·`google deepmind`·`Meta AI Research`·`Facebook AI`·`Anthropic PBC`·`Berkeley AI Research`·`MIT CSAIL`·`Committees`·`CMU Language Technologies`)을 그대로 대조 표 입력으로 썼다. 이 파일은 T2에서 **무변**(흡수는 T3 §7).
- `src/graph/query2.ts:5,299-316` extractOrgs — normalizeOrg의 유일한 소비처. T2는 손대지 않는다.
- `src/wiki/slug.ts:16` slugify — 파일 머리 도크가 "범용 slugify로 오용 금지"를 명시해, 씨앗 slug는 **손수 리터럴**로 적었다(자동 생성 금지). 새 기관 slug 생성은 T4 apply의 몫.
- `src/db/schema.ts:135-141`(AUTHOR_LINK_KINDS·AUTHOR_ENTITY_MIN_PAPERS) — T1의 `INSTITUTION_MAX_DEPTH` 자리 확인용 동형 선례. 테스트에서만 import.
- `src/notes/llm-provider.ts` 절(플랜 `2026-09-17-plan-llm-provider-codex.md:146-291`) — 순수 모듈 절의 형식(실패 테스트 → 구현 코드 블록 → 초록·무력화·커밋)을 그대로 따랐다.
- `vitest.config.ts:7-9` — 기본 include가 `tests/institutions/normalize.test.ts`를 잡고, alias `@`는 `src`. 새 디렉터리 설정 변경 불필요.

**계약 이의**
- 없음(표의 5개 심볼·시그니처 그대로). 다만 표가 정하지 않은 두 자리를 이 절에서 못 박았으니 검토 바란다:
  ① `matchSeed` 동점 규칙 — 토큰 수 최다가 유일하지 않으면 `null`(pending). 예: "Microsoft AI Research"는 `microsoft ai`·`microsoft research`에 동시에 걸리므로 접지 않는다. 시그니처 무변.
  ② `matchSeed`는 `mergedInto`를 **해소하지 않는다** — "google brain" → `"google-brain"`. 흡수처 접힘은 T3 `loadAliasMap`/`rebuildPaperInstitutions`의 몫(§7 "흡수된 기관은 흡수처로 접힌다")이라 순수 모듈은 씨앗 slug를 그대로 돌려준다.
  ③ 씨앗 규모는 31기관·52표기(스펙 "약 25·약 40"보다 위) — §2 표기 40개 전수 + 선례 사슬 커버리지를 동시에 만족시키려면 이 크기가 필요했다.


---


### Task 3: 파생 재구축·씨앗 적용·이동·궤적·스냅샷 + normalizeOrg 흡수 (K)

**Files:**
- Create: `src/institutions/rebuild.ts`(loadInstitutionsById·resolveMerged·aliasKey·loadAliasMap·rebuildPaperInstitutions·aliasDisplayName) · `src/institutions/seed.ts`(applySeedAliases) · `src/institutions/movement.ts`(institutionMovements·collapseToParent) · `src/institutions/trajectory.ts`(institutionTrajectory) · `src/institutions/snapshot.ts`(computeInstitutionSnapshot·diffInstitutionSnapshots·formatInstitutionDiff) · `scripts/institutions-seed.ts`
- Modify: `src/graph/query2.ts:5`(import)·`:296-318`(extractOrgs) · `src/graph/map-stats.ts:10-30`(normalizeOrg 삭제) · `src/ops/weekly-steps.ts:82`(s2 스텝 뒤 1줄) · `package.json` scripts(`institutions:seed` 한 줄 — **타 세션 미커밋 파일: Edit 한 줄 삽입만·`git add package.json` 금지. 이 줄은 T3 뒤에 코디네이터가 `src/app/terms.ts` 한 줄과 함께 한 번에 커밋한다 — D24**) · `tests/graph/map-stats.test.ts:5,8-40`(normalizeOrg 블록 삭제) · `tests/graph/query2.test.ts`(+1 케이스) · `tests/ops/weekly-steps.test.ts`(+1 describe)
- Test: `tests/institutions/fixture.ts`(공용 시드 — **T4 `tests/verify/institution-fixture.ts`가 이 파일을 재수출·확장한다, D17·D22**) · `tests/institutions/{rebuild,seed,movement,trajectory,snapshot}.test.ts`
- **만들지 않는 것:** `src/institutions/slug.ts`(slug·기관 생성 한 원천은 **T4**가 낳는다 — `institutionSlugBase`·`pickInstitutionSlug`(기관 INSERT 자체는 소비처 T4 apply·T5 API가 tx 안에서 — D1). T3는 slug를 짓지도 UPDATE 하지도 않는다, D1) · `src/institutions/hierarchy-guards.ts`(계층 가드도 T4, D2).

**Interfaces:**
- Consumes(T1 `@/db/schema`): `institutions`(id·slug·name·parentId·mergedIntoId — **프로필 컬럼은 읽지도 쓰지도 않는다**) · `institutionAliases`(raw·institutionId·source·decidedAt·layer·verifyAttempts) · `paperInstitutions`(paperId·institutionId·via·authorCount) · `InstitutionProfileSnapshot`(타입만 — 값 계산용) · `InstitutionAliasLayer` · `InstitutionAliasSource`. (T2 `@/institutions/normalize`): `SEED_INSTITUTIONS` · `SEED_ALIASES` · `classifyRaw`.
  - **D13(엄수):** `institutions.profile_snapshot`·`profile_snapshot_at_refresh`의 **생산자는 T4 apply 하나**다. T3의 재구축·씨앗 적용은 두 컬럼을 UPDATE 하지 않고(씨앗 upsert set 절은 name·parent·merged **만**), `computeInstitutionSnapshot`은 **값을 돌려줄 뿐 저장하지 않는다**. `diffInstitutionSnapshots`의 `base`는 호출자(T4 apply·T6 상세 page)가 넘긴다 — 화면·프롬프트는 라이브 계산(D19). `institution_alias_revisions`도 T3는 읽지도 쓰지도 않는다(D6).
- Produces(T4·T5·T6·T7가 쓴다):
  - `rebuild.ts`: `type InstitutionRow = Pick<typeof institutions.$inferSelect, "id"|"slug"|"name"|"parentId"|"mergedIntoId">` · **`aliasKey(raw: string): string`**(= JS trim — 원장 pk와 조인하는 **유일한** 키 규칙. T4 `rawOccurrences`·T6 lens-queries가 `raw.trim()` 인라인 대신 이것을 import한다, D22) · `resolveMerged(id: string, mergedInto: Map<string, string | null>): string` · `loadInstitutionsById(db: Db): Promise<Map<string, InstitutionRow>>` · `loadAliasMap(db: Db, institutionsById?: Map<string, InstitutionRow>): Promise<Map<string, string>>`(raw → 최종 institutionId, 흡수처 해소 — 둘째 인자는 선택, D5) · `rebuildPaperInstitutions(db: Db): Promise<{links: number}>`(**`Db` 하나 — 별도 `Tx` 별칭 없음, D5·D7**) · `aliasDisplayName(aliasMap: Map<string,string>, institutionsById: Map<string, InstitutionRow>, raw: string): string`
  - `seed.ts`: `type SeedApplyResult = {institutions: number; aliases: {rule: number; pending: number}; links: number}` · `applySeedAliases(db: Db): Promise<SeedApplyResult>` (**주간 재수확 뒤 훅이 부르는 것도 이 함수다** — `rebuildPaperInstitutions` 직접 호출 아님, D5·D9)
  - `movement.ts`: `type InstitutionMove = {authorId: string; authorSlug: string; authorName: string; fromId: string; toId: string; year: string | null; source: "paper" | "current"}` · `institutionMovements(db: Db): Promise<InstitutionMove[]>` · `collapseToParent(moves: InstitutionMove[], parentOf: Map<string, string | null>): InstitutionMove[]`
  - `trajectory.ts`: `type TrajectoryCell = {year: string; area: string; count: number}` · `institutionTrajectory(db: Db, institutionId: string): Promise<TrajectoryCell[]>`("misc" 포함) · `resolveInstitutionId(db: Db, institutionId: string): Promise<string>`(흡수처 해소 — snapshot.ts·T6 상세가 같은 해소를 쓴다)
  - `snapshot.ts`: `computeInstitutionSnapshot(db: Db, institutionId: string): Promise<InstitutionProfileSnapshot>`(계산만 — 저장은 T4, D13) · `type InstitutionSnapshotDiff = {firstTime: boolean; paperDelta: number | null; authorDelta: number | null; newYears: string[]; enteredTop: string[]}` · `diffInstitutionSnapshots(base: InstitutionProfileSnapshot | null, now: InstitutionProfileSnapshot): InstitutionSnapshotDiff` · `formatInstitutionDiff(d: InstitutionSnapshotDiff): string`(변화 0·firstTime이면 `""`)
  - 테스트 픽스처(**Produces — T4가 소비**): `tests/institutions/fixture.ts`의 `seedInstitution(db, slug, {name?, parentId?, mergedIntoId?})` · `seedAlias(db, raw, institutionId, {source?, layer?})` · `seedPaper(db, {title, date?, org?})` · `seedAuthorRow(db, slug, {name?, currentAffiliation?})` · `linkAuthor(db, paperId, authorId, position, affiliation)`. T4 `tests/verify/institution-fixture.ts`는 이 다섯을 **재수출·확장**(`seedPendingRaw`·`seedAffiliatedPaper` 추가)해 픽스처 1벌을 유지한다(D17·D22) — T3는 시그니처를 바꾸지 않는다.
- Tx 타입(**D5·D7**): `applySectionProposals(tx: Db, …)`(`src/classify/section-write.ts:82-83`)과 같이 **`Db` 하나**(drizzle PgTransaction은 PgDatabase의 하위형이라 tx를 그대로 넘긴다). 별도 `Tx` 타입·별칭을 만들지 않으며, COMMON 표의 `Db | Tx` 표기는 `Db`로 읽는다.

**제약:** `claude -p`·codex 실행 금지 · 실DB 쓰기 금지·마이그레이션 적용 금지 · dev 서버 재시작 금지 · 실 네트워크 금지 · 작업 트리 타 세션 미커밋 파일 무접촉(COMMON 목록 — `package.json`은 한 줄 Edit만·`git add` 금지, 그 줄은 T3 뒤 코디네이터 커밋, D24).
- **tests/graph 무접촉은 `tests/graph/mode-copy.test.ts` 하나뿐이다(D25).** 이 태스크가 고치는 `tests/graph/map-stats.test.ts`·`tests/graph/query2.test.ts`는 타 세션 미커밋 파일이 아니라 **수정 허용**이다(`git status` 실측: 미커밋은 `src/graph/mode-copy.ts`·`tests/graph/mode-copy.test.ts`뿐). `src/graph/query2.ts`·`src/graph/map-stats.ts`도 무접촉 목록 밖 — 정상 수정·커밋한다.
- **커밋 규율(D26 — 아래 모든 커밋 단계에 예외 없이 적용):** `git add`는 **경로 열거**(디렉터리 통째 금지) · 메시지는 파일로 써서 `git commit -F <msg파일>`(BOM 금지) · 메시지 본문 끝에 빈 줄 하나와 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>` 한 줄. 브랜치 `institution-entity`.
**선행 조건:** T1(0047·schema 테이블 4·타입)·T2(`src/institutions/normalize.ts`)가 커밋돼 `npx tsc --noEmit -p .`이 0이어야 한다. 아니면 코디네이터에 BLOCKED 보고.

---

- [ ] **Step 1: 테스트 공용 시드 `tests/institutions/fixture.ts`** — 저자 사이클 `tests/verify/author-fixture.ts`(seedAuthor — papers·paperAuthors 한 호출) 동형. 기관·별칭·논문·저자·링크를 각각 한 줄로 심는다. 씨앗표(T2 내용)에 **의존하지 않도록** 별칭은 전부 `source: "manual"` 직접 삽입이 기본.

```ts
// tests/institutions/fixture.ts
// 기관 사이클 K 모듈 테스트 공용 시드(스펙 §7·§10) — PGlite 실DB. 씨앗표(normalize.ts)에 기대지 않고
// institutions·institution_aliases를 직접 심는다(재구축은 aliases를 **읽기만** 한다는 §12 불변식을 그대로 검사).
import {
  authors, institutionAliases, institutions, paperAuthors, papers,
  type InstitutionAliasLayer, type InstitutionAliasSource,
} from "@/db/schema";
import type { TestDb } from "../helpers/db";

export async function seedInstitution(
  db: TestDb, slug: string,
  over: { name?: string; parentId?: string | null; mergedIntoId?: string | null } = {},
): Promise<string> {
  const [r] = await db.insert(institutions).values({
    slug, name: over.name ?? slug, parentId: over.parentId ?? null, mergedIntoId: over.mergedIntoId ?? null,
  }).returning({ id: institutions.id });
  return r.id;
}

/** raw는 trim된 원문 그대로(원장 pk 규칙 — rebuild.ts aliasKey). institutionId null = 아직 못 접음/기관 아님. */
export async function seedAlias(
  db: TestDb, raw: string, institutionId: string | null,
  over: { source?: InstitutionAliasSource; layer?: InstitutionAliasLayer } = {},
): Promise<void> {
  await db.insert(institutionAliases).values({
    raw, institutionId, source: over.source ?? "manual", layer: over.layer ?? "author_affiliation",
    decidedAt: institutionId == null ? null : new Date(),
  });
}

export async function seedPaper(
  db: TestDb, over: { title: string; date?: string | null; org?: string | null },
): Promise<string> {
  const [p] = await db.insert(papers).values({
    title: over.title, status: "ready", publicationDate: over.date ?? null, org: over.org ?? null,
  }).returning({ id: papers.id });
  return p.id;
}

export async function seedAuthorRow(
  db: TestDb, slug: string, over: { name?: string; currentAffiliation?: string | null } = {},
): Promise<string> {
  const [a] = await db.insert(authors).values({
    name: over.name ?? slug, slug, currentAffiliation: over.currentAffiliation ?? null,
  }).returning({ id: authors.id });
  return a.id;
}

export async function linkAuthor(
  db: TestDb, paperId: string, authorId: string, position: number, affiliation: string | null,
): Promise<void> {
  await db.insert(paperAuthors).values({ paperId, authorId, position, affiliation });
}
```
(테스트가 아닌 헬퍼라 실행 없음 — Step 2에서 함께 컴파일된다.)

- [ ] **Step 2: 실패 테스트 — 재구축** `tests/institutions/rebuild.test.ts` 신설. 결정론(두 번 돌려 동일)·DELETE 전량(고아 행 제거)·재지정 뒤 반영·paper_org 보조 규칙·흡수처 접힘·author_count 누적·aliasDisplayName 상위 이름.

```ts
// tests/institutions/rebuild.test.ts
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { institutionAliases, paperInstitutions } from "@/db/schema";
import {
  aliasDisplayName, loadAliasMap, loadInstitutionsById, rebuildPaperInstitutions, resolveMerged,
} from "@/institutions/rebuild";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";

const rows = async (db: Awaited<ReturnType<typeof createTestDb>>) =>
  (await db.select().from(paperInstitutions))
    .map((r) => ({ paperId: r.paperId, institutionId: r.institutionId, via: r.via, authorCount: r.authorCount }))
    .sort((a, b) => (a.paperId + a.institutionId).localeCompare(b.paperId + b.institutionId));

describe("rebuildPaperInstitutions — 파생 링크 전량 재생성(§3.4·§7)", () => {
  it("author_affiliation: 같은 논문·같은 기관 저자 수를 author_count로 누적 · 두 번 돌려도 동일(결정론)", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "Google", g);
    await seedAlias(db, "Google Research", g);
    const p = await seedPaper(db, { title: "P1", date: "2023-01-01" });
    const a1 = await seedAuthorRow(db, "a1");
    const a2 = await seedAuthorRow(db, "a2");
    const a3 = await seedAuthorRow(db, "a3");
    await linkAuthor(db, p, a1, 0, "Google");
    await linkAuthor(db, p, a2, 1, " Google Research ");   // trim만으로 원장 raw와 조인된다
    await linkAuthor(db, p, a3, 2, "Nowhere Inst");        // 원장에 없음 → 링크 없음
    const r1 = await rebuildPaperInstitutions(db);
    const first = await rows(db);
    const r2 = await rebuildPaperInstitutions(db);
    expect(r1).toEqual({ links: 1 });
    expect(r2).toEqual(r1);
    expect(first).toEqual([{ paperId: p, institutionId: g, via: "author_affiliation", authorCount: 2 }]);
    expect(await rows(db)).toEqual(first);
  });

  it("DELETE 전량 + INSERT — 원천에서 사라진 링크(고아 행)는 남지 않는다", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    const p = await seedPaper(db, { title: "P", date: "2023-01-01" });
    await db.insert(paperInstitutions).values({ paperId: p, institutionId: g, via: "paper_org", authorCount: 0 }); // 원천 없는 잔재
    await rebuildPaperInstitutions(db);
    expect(await rows(db)).toEqual([]);
  });

  it("재지정 뒤 반영 — aliases.institution_id를 바꾸고 재구축하면 링크가 옮겨간다(재구축은 aliases를 읽기만)", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    const m = await seedInstitution(db, "meta");
    await seedAlias(db, "FAIR", g); // 오접
    const p = await seedPaper(db, { title: "P", date: "2023-01-01" });
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, p, a, 0, "FAIR");
    await rebuildPaperInstitutions(db);
    expect((await rows(db))[0].institutionId).toBe(g);
    await db.update(institutionAliases).set({ institutionId: m, source: "manual" }).where(eq(institutionAliases.raw, "FAIR"));
    await rebuildPaperInstitutions(db);
    expect(await rows(db)).toEqual([{ paperId: p, institutionId: m, via: "author_affiliation", authorCount: 1 }]);
  });

  it("paper_org 보조 규칙 — 그 논문에 author_affiliation 링크가 하나도 없을 때만 papers.org를 보탠다(author_count 0)", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    const dm = await seedInstitution(db, "google-deepmind", { parentId: g });
    await seedAlias(db, "Google", g, { layer: "paper_org" });
    await seedAlias(db, "Google DeepMind", dm);
    // 세밀한 값이 있는 논문: org=Google은 무시된다(모기업 수준이 세밀한 값을 덮지 않게)
    const p1 = await seedPaper(db, { title: "P1", date: "2023-01-01", org: "Google" });
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, p1, a, 0, "Google DeepMind");
    // 저자 소속이 하나도 안 접힌 논문: org로 보탠다
    const p2 = await seedPaper(db, { title: "P2", date: "2023-01-01", org: "Google" });
    await linkAuthor(db, p2, a, 0, "Unknown Lab");
    // org도 미접힘 → 링크 없음
    await seedPaper(db, { title: "P3", date: "2023-01-01", org: "Nowhere" });
    await rebuildPaperInstitutions(db);
    expect(await rows(db)).toEqual([
      { paperId: p1, institutionId: dm, via: "author_affiliation", authorCount: 1 },
      { paperId: p2, institutionId: g, via: "paper_org", authorCount: 0 },
    ].sort((x, y) => (x.paperId + x.institutionId).localeCompare(y.paperId + y.institutionId)));
  });

  it("흡수처 접힘 — merged_into 기관은 링크에 남지 않고 흡수처로 합산된다(사슬도 끝까지)", async () => {
    const db = await createTestDb();
    const meta = await seedInstitution(db, "meta");
    const fair = await seedInstitution(db, "fair", { mergedIntoId: meta });
    const old = await seedInstitution(db, "facebook-ai", { mergedIntoId: fair }); // old → fair → meta
    await seedAlias(db, "FAIR", fair);
    await seedAlias(db, "Facebook AI", old);
    await seedAlias(db, "Meta AI", meta);
    const p = await seedPaper(db, { title: "P", date: "2023-01-01" });
    const a1 = await seedAuthorRow(db, "a1"); const a2 = await seedAuthorRow(db, "a2"); const a3 = await seedAuthorRow(db, "a3");
    await linkAuthor(db, p, a1, 0, "FAIR");
    await linkAuthor(db, p, a2, 1, "Facebook AI");
    await linkAuthor(db, p, a3, 2, "Meta AI");
    await rebuildPaperInstitutions(db);
    expect(await rows(db)).toEqual([{ paperId: p, institutionId: meta, via: "author_affiliation", authorCount: 3 }]);
    const map = await loadAliasMap(db);
    expect([map.get("FAIR"), map.get("Facebook AI"), map.get("Meta AI")]).toEqual([meta, meta, meta]);
  });

  it("resolveMerged — 순환은 자기 자신에서 멈춘다(가드는 apply·API가 강제 — 여기선 무한 루프만 방어)", () => {
    const m = new Map<string, string | null>([["a", "b"], ["b", "a"]]);
    expect(resolveMerged("a", m)).toBe("b");
    expect(resolveMerged("c", m)).toBe("c");
  });

  it("aliasDisplayName — 상위 있으면 상위 name · 없으면 자기 name · 미접힘·institution_id null은 raw trim", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google", { name: "Google" });
    const dm = await seedInstitution(db, "google-deepmind", { name: "Google DeepMind", parentId: g });
    const ai2 = await seedInstitution(db, "ai2", { name: "Allen Institute for AI" });
    await seedAlias(db, "DeepMind", dm);
    await seedAlias(db, "AI2", ai2);
    await seedAlias(db, "Independent", null, { source: "llm" }); // 기관 아님 판정
    const insts = await loadInstitutionsById(db);
    const map = await loadAliasMap(db, insts);
    expect(aliasDisplayName(map, insts, "DeepMind")).toBe("Google");
    expect(aliasDisplayName(map, insts, " AI2 ")).toBe("Allen Institute for AI");
    expect(aliasDisplayName(map, insts, "Independent")).toBe("Independent");
    expect(aliasDisplayName(map, insts, "  Oxford University  ")).toBe("Oxford University");
  });
});
```
실행 `npx vitest run tests/institutions/rebuild.test.ts` → 기대: 모듈 없음 `Failed to resolve import "@/institutions/rebuild"` 빨강.

- [ ] **Step 3: 구현 `src/institutions/rebuild.ts`**

```ts
/**
 * 기관 파생 재구축(기관 스펙 §3.4·§7) — paper_institutions의 **유일한 원천**. 별칭이 바뀌는 모든 경로
 * (applySeedAliases·승격 apply·재지정·되돌리기·주간 재수확 뒤)가 같은 트랜잭션에서 통째로 다시 만든다.
 * 증분 갱신 없음. 결정론(같은 aliases·paper_authors·papers.org → 같은 행 집합·같은 INSERT 순서).
 * 재구축은 aliases를 **읽기만** 한다 — 사용자·LLM 결정은 aliases에만 산다(§12 위험 3).
 *
 * 키 규칙: institution_aliases.raw는 전처리 **전** 원문을 trim만 한 값(§3.2) — 원천 문자열과의 조인도
 * aliasKey(= trim) 하나로만 한다. 여기서 preprocess를 쓰면 pk와 조인 키가 갈라져 재구축이 비결정론이 된다.
 * 흡수(merged_into)는 사슬 끝까지 따라가 흡수처로 접는다(§3.1 D3 — 합병은 이동으로 세지 않는다).
 */
import { isNotNull } from "drizzle-orm";
import { institutionAliases, institutions, paperAuthors, paperInstitutions, papers } from "@/db/schema";
import type { Db } from "@/db/client";

export type InstitutionRow = Pick<typeof institutions.$inferSelect, "id" | "slug" | "name" | "parentId" | "mergedIntoId">;

/** 원천 문자열 → 원장 pk. trim 외 아무것도 하지 않는다(위 헤더). 빈 문자열은 호출자가 거른다. */
export const aliasKey = (raw: string): string => raw.trim();

/** merged_into 사슬의 끝. 순환·미지 id는 그 자리에서 멈춘다(깊이·순환 가드는 apply·API 몫 — 여기선 무한 루프 방어만). */
export function resolveMerged(id: string, mergedInto: Map<string, string | null>): string {
  let cur = id;
  const seen = new Set<string>([id]);
  for (;;) {
    const next = mergedInto.get(cur);
    if (next == null || seen.has(next)) return cur;
    seen.add(next);
    cur = next;
  }
}

export async function loadInstitutionsById(db: Db): Promise<Map<string, InstitutionRow>> {
  const rows = await db
    .select({ id: institutions.id, slug: institutions.slug, name: institutions.name, parentId: institutions.parentId, mergedIntoId: institutions.mergedIntoId })
    .from(institutions);
  return new Map(rows.map((r) => [r.id, r] as const));
}

/** raw → 최종 institutionId(흡수처 해소). institution_id null 행("기관 아님"·pending)은 맵에 없다. */
export async function loadAliasMap(db: Db, institutionsById?: Map<string, InstitutionRow>): Promise<Map<string, string>> {
  const insts = institutionsById ?? (await loadInstitutionsById(db));
  const mergedInto = new Map([...insts.values()].map((i) => [i.id, i.mergedIntoId] as const));
  const rows = await db
    .select({ raw: institutionAliases.raw, institutionId: institutionAliases.institutionId })
    .from(institutionAliases)
    .where(isNotNull(institutionAliases.institutionId));
  const map = new Map<string, string>();
  for (const r of rows) map.set(r.raw, resolveMerged(r.institutionId!, mergedInto));
  return map;
}

type LinkRow = typeof paperInstitutions.$inferInsert;
const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * DELETE 전량 + INSERT. 호출자가 트랜잭션 안에서 부르면(승격 apply·재지정·되돌리기) drizzle이 savepoint로
 * 중첩하고, 밖에서 부르면 여기서 한 트랜잭션을 연다 — 어느 쪽이든 링크가 비어 보이는 순간은 없다.
 */
export async function rebuildPaperInstitutions(db: Db): Promise<{ links: number }> {
  const aliasMap = await loadAliasMap(db);
  const paRows = await db
    .select({ paperId: paperAuthors.paperId, affiliation: paperAuthors.affiliation })
    .from(paperAuthors)
    .where(isNotNull(paperAuthors.affiliation));
  const orgRows = await db
    .select({ id: papers.id, org: papers.org })
    .from(papers)
    .where(isNotNull(papers.org));

  // ① paper_authors.affiliation → (paper, inst) author_count 누적(via author_affiliation)
  const byPaper = new Map<string, Map<string, number>>();
  for (const r of paRows) {
    const instId = aliasMap.get(aliasKey(r.affiliation!));
    if (!instId) continue;
    let m = byPaper.get(r.paperId);
    if (!m) { m = new Map(); byPaper.set(r.paperId, m); }
    m.set(instId, (m.get(instId) ?? 0) + 1);
  }
  const rows: LinkRow[] = [];
  for (const [paperId, m] of byPaper) {
    for (const [institutionId, authorCount] of m) rows.push({ paperId, institutionId, via: "author_affiliation", authorCount });
  }
  // ② papers.org는 그 논문에 author_affiliation 링크가 **하나도 없을 때만**(모기업 수준 값이 세밀한 값을 덮지 않게)
  for (const p of orgRows) {
    if (byPaper.has(p.id)) continue;
    const instId = aliasMap.get(aliasKey(p.org!));
    if (!instId) continue;
    rows.push({ paperId: p.id, institutionId: instId, via: "paper_org", authorCount: 0 });
  }
  // ③ INSERT 순서 고정(결정론 핀 — Map 순회 순서는 원천 행 순서에 묶여 있어 정렬로 끊는다)
  rows.sort((a, b) => cmpStr(a.paperId, b.paperId) || cmpStr(a.institutionId, b.institutionId));

  await db.transaction(async (tx) => {
    await tx.delete(paperInstitutions);
    if (rows.length) await tx.insert(paperInstitutions).values(rows);
  });
  return { links: rows.length };
}

/**
 * 표시 이름 — /graph extractOrgs(query2.ts)가 구 normalizeOrg 대신 소비(§7 "별칭 규칙 한 벌"). 상위(모기업)가 있으면
 * 상위 name(그래프 표시는 지금처럼 모기업 수준), 없으면 자기 name, 원장에 없거나 "기관 아님"이면 raw trim.
 */
export function aliasDisplayName(aliasMap: Map<string, string>, institutionsById: Map<string, InstitutionRow>, raw: string): string {
  const key = aliasKey(raw);
  const id = aliasMap.get(key);
  const inst = id ? institutionsById.get(id) : undefined;
  if (!inst) return key;
  const parent = inst.parentId ? institutionsById.get(inst.parentId) : undefined;
  return parent?.name ?? inst.name;
}
```
실행 `npx vitest run tests/institutions/rebuild.test.ts` → 초록 7건. 커밋:
```bash
git add src/institutions/rebuild.ts tests/institutions/fixture.ts tests/institutions/rebuild.test.ts
cat > <msg> <<'EOF'
feat: T3 — rebuildPaperInstitutions·loadAliasMap·aliasDisplayName(흡수처 해소·paper_org 보조·결정론) (§3.4·§7)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F <msg>
```

- [ ] **Step 4: 실패 테스트 — 씨앗 적용** `tests/institutions/seed.test.ts` 신설. 씨앗표 내용에는 `SEED_ALIASES[0]`·`SEED_INSTITUTIONS`만 기대(T2 무결성 테스트가 slug 존재·key 고정점을 핀하므로 `classifyRaw(key)`는 반드시 rule). 세 층 수집(current_affiliation 포함)·없는 raw만 INSERT(manual·llm 존중)·기관 upsert가 name·parent·merged만(프로필 마커 무접촉)·끝에 재구축.

```ts
// tests/institutions/seed.test.ts
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { institutionAliases, institutions, paperInstitutions } from "@/db/schema";
import { SEED_ALIASES, SEED_INSTITUTIONS } from "@/institutions/normalize";
import { applySeedAliases } from "@/institutions/seed";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";

const UNKNOWN = "Zzz Qqq Nowhere Institute"; // 어떤 씨앗 key와도 토큰 일치하지 않는 표기
const seedRaw = SEED_ALIASES[0].key;          // preprocess 고정점(T2 무결성) — classifyRaw가 rule로 접는다
const seedSlug = SEED_ALIASES[0].slug;

describe("applySeedAliases — 세 층 distinct raw → 없는 raw만 rule|pending, 씨앗 기관 upsert, 끝에 재구축(§4)", () => {
  it("세 층(paper_authors.affiliation·papers.org·authors.current_affiliation)에서 raw를 모아 layer는 처음 발견된 층", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "P", date: "2023-01-01", org: "Org Layer Only" });
    const a = await seedAuthorRow(db, "a", { currentAffiliation: "Current Layer Only" });
    await linkAuthor(db, p, a, 0, ` ${UNKNOWN} `); // trim만 — 원장 raw는 공백 없이
    const r = await applySeedAliases(db);
    const rows = await db.select().from(institutionAliases).orderBy(institutionAliases.raw);
    expect(rows.map((x) => [x.raw, x.source, x.layer, x.institutionId])).toEqual([
      ["Current Layer Only", "pending", "current_affiliation", null],
      ["Org Layer Only", "pending", "paper_org", null],
      [UNKNOWN, "pending", "author_affiliation", null],
    ]);
    expect(r.aliases).toEqual({ rule: 0, pending: 3 });
    expect(r.institutions).toBe(SEED_INSTITUTIONS.length);
  });

  it("씨앗 key와 일치하는 raw는 rule(decided_at 세움) + 그 slug 기관에 접히고, 링크가 재구축된다", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "P", date: "2023-01-01" });
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, p, a, 0, seedRaw);
    const r = await applySeedAliases(db);
    const [inst] = await db.select().from(institutions).where(eq(institutions.slug, seedSlug));
    const [alias] = await db.select().from(institutionAliases).where(eq(institutionAliases.raw, seedRaw));
    expect(alias.source).toBe("rule");
    expect(alias.decidedAt).not.toBeNull();
    // rule이 가리키는 기관 id: merged 씨앗이면 재구축은 흡수처로 접지만 alias 행 자체는 그 slug의 id를 든다
    expect(alias.institutionId).toBe(inst.id);
    expect(r.aliases.rule).toBe(1);
    expect(r.links).toBe(1);
    expect(await db.select().from(paperInstitutions)).toHaveLength(1);
  });

  it("기존 행은 건드리지 않는다 — manual·llm(기관 아님) 행이 rule로 덮이지 않고, 두 번 돌려도 멱등", async () => {
    const db = await createTestDb();
    const mine = await seedInstitution(db, "my-inst");
    await seedAlias(db, seedRaw, mine, { source: "manual" });        // 사용자가 씨앗과 다르게 접어 둠
    await seedAlias(db, UNKNOWN, null, { source: "llm" });           // LLM "기관 아님" 판정
    const p = await seedPaper(db, { title: "P", date: "2023-01-01" });
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, p, a, 0, seedRaw);
    await linkAuthor(db, p, await seedAuthorRow(db, "b"), 1, UNKNOWN);
    const r1 = await applySeedAliases(db);
    const r2 = await applySeedAliases(db);
    expect(r1.aliases).toEqual({ rule: 0, pending: 0 });
    expect(r2).toEqual({ ...r1, institutions: 0 });
    const rows = await db.select().from(institutionAliases).orderBy(institutionAliases.raw);
    expect(rows.map((x) => [x.raw, x.source, x.institutionId])).toEqual([
      [UNKNOWN, "llm", null], [seedRaw, "manual", mine],
    ].sort((x, y) => String(x[0]).localeCompare(String(y[0]))));
  });

  it("씨앗 기관 upsert는 name·parent·merged만 — 프로필 마커(profile_checked_at·verify_attempts)는 무접촉", async () => {
    const db = await createTestDb();
    const s = SEED_INSTITUTIONS[0];
    const checked = new Date("2026-09-01T00:00:00Z");
    await db.insert(institutions).values({ slug: s.slug, name: "old name", profileCheckedAt: checked, verifyAttempts: 2 });
    const r = await applySeedAliases(db);
    const [row] = await db.select().from(institutions).where(eq(institutions.slug, s.slug));
    expect(row.name).toBe(s.name);
    expect(row.profileCheckedAt?.toISOString()).toBe(checked.toISOString());
    expect(row.verifyAttempts).toBe(2);
    expect(r.institutions).toBe(SEED_INSTITUTIONS.length - 1); // 신규 INSERT 수(기존 1행 제외)
    // parent·merged가 slug → id로 풀린다(씨앗 무결성: 둘 다 목록 안에 존재)
    const all = await db.select().from(institutions);
    const bySlug = new Map(all.map((x) => [x.slug, x]));
    for (const seed of SEED_INSTITUTIONS) {
      const row = bySlug.get(seed.slug)!;
      expect(row.parentId).toBe(seed.parent ? bySlug.get(seed.parent)!.id : null);
      expect(row.mergedIntoId).toBe(seed.mergedInto ? bySlug.get(seed.mergedInto)!.id : null);
    }
  });

  it("빈 문자열·공백만인 원천 값은 raw로 세지 않는다", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "P", date: "2023-01-01", org: "   " });
    await linkAuthor(db, p, await seedAuthorRow(db, "a"), 0, "");
    const r = await applySeedAliases(db);
    expect(r.aliases).toEqual({ rule: 0, pending: 0 });
    expect(await db.select().from(institutionAliases)).toHaveLength(0);
  });
});
```
실행 `npx vitest run tests/institutions/seed.test.ts` → 기대: `@/institutions/seed` 해석 실패 빨강.

- [ ] **Step 5: 구현 `src/institutions/seed.ts`**

```ts
/**
 * 씨앗 적용(기관 스펙 §4 applySeedAliases) — DB 있는 K 함수. 순수 규칙(normalize.ts classifyRaw)을 원장에 옮긴다.
 *   ① 씨앗 기관 slug 기준 upsert — name·parent·merged **만**(프로필 마커·links 무접촉). parent·merged는 slug라
 *      2패스(전 slug INSERT 뒤 id로 풀어 UPDATE — 씨앗 무결성 테스트가 "목록 안 존재"를 핀하므로 미해소는 없다).
 *   ② 세 층(paper_authors.affiliation → papers.org → authors.current_affiliation 순 — layer는 처음 발견된 층)의
 *      distinct raw(trim·빈 값 제외)를 모아 원장에 **없는 raw만** INSERT: rule(씨앗 일치 → decided_at now) 또는 pending.
 *      기존 행(manual·llm·rule·pending)은 절대 건드리지 않는다 — 사용자·LLM 결정 존중(§3.2).
 *   ③ 끝에 rebuildPaperInstitutions(같은 트랜잭션).
 * 멱등: 두 번 돌리면 institutions 0·aliases 0·links 같음. 호출처: scripts/institutions-seed.ts(운영 §11) ·
 * 주간 s2 스텝 뒤(weekly-steps.ts — 재수확이 실어온 새 raw를 pending으로 들여 다음 승격 회차가 잡는다, §12).
 * s2_affiliations(②층)는 씨앗으로 세지 않는다(§2 — 7명뿐, 읽기만).
 */
import { eq, isNotNull } from "drizzle-orm";
import {
  authors, institutionAliases, institutions, paperAuthors, papers, type InstitutionAliasLayer,
} from "@/db/schema";
import type { Db } from "@/db/client";
import { SEED_INSTITUTIONS, classifyRaw } from "./normalize";
import { aliasKey, rebuildPaperInstitutions } from "./rebuild";

export type SeedApplyResult = { institutions: number; aliases: { rule: number; pending: number }; links: number };

const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export async function applySeedAliases(db: Db): Promise<SeedApplyResult> {
  return db.transaction(async (tx) => {
    // ① 씨앗 기관 upsert(2패스)
    const before = new Set((await tx.select({ slug: institutions.slug }).from(institutions)).map((r) => r.slug));
    for (const s of SEED_INSTITUTIONS) {
      await tx
        .insert(institutions)
        .values({ slug: s.slug, name: s.name })
        .onConflictDoUpdate({ target: institutions.slug, set: { name: s.name } });
    }
    const idBySlug = new Map((await tx.select({ id: institutions.id, slug: institutions.slug }).from(institutions)).map((r) => [r.slug, r.id] as const));
    for (const s of SEED_INSTITUTIONS) {
      await tx
        .update(institutions)
        .set({
          parentId: s.parent ? (idBySlug.get(s.parent) ?? null) : null,
          mergedIntoId: s.mergedInto ? (idBySlug.get(s.mergedInto) ?? null) : null,
        })
        .where(eq(institutions.slug, s.slug));
    }
    const newInstitutions = SEED_INSTITUTIONS.filter((s) => !before.has(s.slug)).length;

    // ② 세 층 distinct raw — 처음 발견된 층이 layer
    const raws = new Map<string, InstitutionAliasLayer>();
    const collect = (values: (string | null)[], layer: InstitutionAliasLayer) => {
      for (const v of values) {
        if (v == null) continue;
        const key = aliasKey(v);
        if (key.length === 0 || raws.has(key)) continue;
        raws.set(key, layer);
      }
    };
    collect((await tx.select({ v: paperAuthors.affiliation }).from(paperAuthors).where(isNotNull(paperAuthors.affiliation))).map((r) => r.v), "author_affiliation");
    collect((await tx.select({ v: papers.org }).from(papers).where(isNotNull(papers.org))).map((r) => r.v), "paper_org");
    collect((await tx.select({ v: authors.currentAffiliation }).from(authors).where(isNotNull(authors.currentAffiliation))).map((r) => r.v), "current_affiliation");

    // ③ 없는 raw만 INSERT(raw asc — 결정론)
    const existing = new Set((await tx.select({ raw: institutionAliases.raw }).from(institutionAliases)).map((r) => r.raw));
    let rule = 0;
    let pending = 0;
    for (const [raw, layer] of [...raws.entries()].sort(([a], [b]) => cmpStr(a, b))) {
      if (existing.has(raw)) continue;
      const c = classifyRaw(raw);
      if (c.kind === "rule") {
        const institutionId = idBySlug.get(c.slug);
        if (!institutionId) throw new Error(`씨앗 slug가 institutions에 없음: ${c.slug}`); // 씨앗 무결성 테스트(T2)가 막는다
        await tx.insert(institutionAliases).values({ raw, institutionId, source: "rule", decidedAt: new Date(), layer });
        rule++;
      } else {
        await tx.insert(institutionAliases).values({ raw, institutionId: null, source: "pending", layer });
        pending++;
      }
    }

    const { links } = await rebuildPaperInstitutions(tx);
    return { institutions: newInstitutions, aliases: { rule, pending }, links };
  });
}
```
실행 `npx vitest run tests/institutions/seed.test.ts tests/institutions/rebuild.test.ts` → 초록. 커밋:
```bash
git add src/institutions/seed.ts tests/institutions/seed.test.ts
cat > <msg> <<'EOF'
feat: T3 — applySeedAliases(세 층 distinct raw·없는 raw만 rule|pending·씨앗 upsert 2패스·끝에 재구축) (§4)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F <msg>
```

- [ ] **Step 6: 시드 CLI `scripts/institutions-seed.ts` + package.json 한 줄** — `scripts/weekly-run.ts:12-19,55-62,95-97`의 전용 풀·`as unknown as Db`·`sql.end` 관례 그대로. 실행은 코디네이터(§11 운영). 여기서는 `npx tsc --noEmit -p .`로만 확인.

```ts
/**
 * 기관 씨앗 적용 CLI(기관 스펙 §4 applySeedAliases·§9 시드 경로·§11 운영) — dev 서버 없이 tsx로 직접 실행.
 * 실행: `npm run institutions:seed`(--env-file=.env.local로 DATABASE_URL 주입). CWC 시드가 없는 kind라
 * 씨앗표(normalize.ts)를 원장에 옮기는 유일한 수동 진입점이다. 멱등 — 기존 별칭 행(manual·llm)은 건드리지 않는다.
 * 끝에 원장 실측(기관 수·source별 별칭 수)을 찍는다 — 운영 절차의 "pending 수·기관 수 실측" 자리.
 */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql as dsql } from "drizzle-orm";
import * as schema from "@/db/schema";
import { institutionAliases, institutions } from "@/db/schema";
import type { Db } from "@/db/client";
import { applySeedAliases } from "@/institutions/seed";

function log(msg: string) {
  console.log(`[institutions-seed ${new Date().toISOString()}] ${msg}`);
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    log("DATABASE_URL 미설정 — --env-file=.env.local 로 실행하세요");
    process.exit(1);
  }
  const sql = postgres(url, { max: 4, idle_timeout: 10 });
  const db = drizzle(sql, { schema }) as unknown as Db;
  try {
    const r = await applySeedAliases(db);
    log(`씨앗 적용 — 기관 +${r.institutions} · 별칭 rule +${r.aliases.rule} · pending +${r.aliases.pending} · 링크 ${r.links}`);
    const [{ n }] = await db.select({ n: dsql<number>`count(*)::int` }).from(institutions);
    const bySource = await db
      .select({ source: institutionAliases.source, n: dsql<number>`count(*)::int` })
      .from(institutionAliases)
      .groupBy(institutionAliases.source)
      .orderBy(institutionAliases.source);
    log(`원장 실측 — 기관 ${n} · 별칭 ${bySource.map((s) => `${s.source} ${s.n}`).join(" · ") || "0"}`);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => {
  log(`치명적 오류: ${e instanceof Error ? e.stack : e}`);
  process.exit(1);
});
```
`package.json` — 현재 `"notes:run": "tsx --env-file=.env.local scripts/note-run.ts"` 줄(scripts 블록 마지막) 뒤에 Edit로 **한 줄만** 삽입(앞 줄 끝에 `,` 추가 포함):
```json
    "notes:run": "tsx --env-file=.env.local scripts/note-run.ts",
    "institutions:seed": "tsx --env-file=.env.local scripts/institutions-seed.ts"
```
(package.json은 타 세션 미커밋 변경이 있는 파일 — 이 줄은 **T3 뒤에 코디네이터가 `src/app/terms.ts` 한 줄과 함께 커밋**한다, D24. `git add package.json` 금지 · 그 커밋 전까지 시드 실행은 `npx tsx --env-file=.env.local scripts/institutions-seed.ts`로.) 확인 `npx tsc --noEmit -p .` → 0 · `git status --short --cached`에 `package.json`이 없어야 한다. 커밋:
```bash
git add scripts/institutions-seed.ts
cat > <msg> <<'EOF'
feat: T3 — 기관 씨앗 CLI scripts/institutions-seed.ts(applySeedAliases + 원장 실측 로그) (§9·§11)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F <msg>
```

- [ ] **Step 7: 실패 테스트 — 이동** `tests/institutions/movement.test.ts` 신설. 연도 asc·동년 title asc·current 꼬리(year null·source current)·인접 서로 다른 기관 쌍만·흡수처 해소·같은 상위 접기 제거·연도 없는 논문 제외·저자 slug asc 결정론.

```ts
// tests/institutions/movement.test.ts
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { collapseToParent, institutionMovements, type InstitutionMove } from "@/institutions/movement";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";

describe("institutionMovements — 저자별 (year, inst) 열의 인접 서로 다른 기관 쌍(§7)", () => {
  it("연도 asc 정렬 · 같은 기관 연속은 이동 아님 · 동년은 title asc · current_affiliation은 year null 꼬리", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    const m = await seedInstitution(db, "meta");
    const o = await seedInstitution(db, "openai");
    await seedAlias(db, "Google", g); await seedAlias(db, "Meta", m); await seedAlias(db, "OpenAI", o);
    const a = await seedAuthorRow(db, "alice", { name: "Alice", currentAffiliation: "OpenAI" });
    // 삽입 순서를 일부러 뒤섞는다 — 정렬이 연도·title로만 결정되는지
    await linkAuthor(db, await seedPaper(db, { title: "B-2023", date: "2023-06-01" }), a, 0, "Meta");
    await linkAuthor(db, await seedPaper(db, { title: "P-2021", date: "2021-01-01" }), a, 0, "Google");
    await linkAuthor(db, await seedPaper(db, { title: "A-2023", date: "2023-01-01" }), a, 0, "Google");
    await linkAuthor(db, await seedPaper(db, { title: "P-2022", date: "2022-01-01" }), a, 0, "Google");
    const moves = await institutionMovements(db);
    expect(moves).toEqual<InstitutionMove[]>([
      { authorId: a, authorSlug: "alice", authorName: "Alice", fromId: g, toId: m, year: "2023", source: "paper" },   // 2023: A(Google) → B(Meta)
      { authorId: a, authorSlug: "alice", authorName: "Alice", fromId: m, toId: o, year: null, source: "current" },
    ]);
  });

  it("current가 마지막 논문과 같은 기관이면 꼬리 이동 없음 · 논문 열이 비고 current만 있으면 이동 없음", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "Google", g);
    const a = await seedAuthorRow(db, "a", { currentAffiliation: "Google" });
    await linkAuthor(db, await seedPaper(db, { title: "P", date: "2022-01-01" }), a, 0, "Google");
    await seedAuthorRow(db, "b", { currentAffiliation: "Google" });
    expect(await institutionMovements(db)).toEqual([]);
  });

  it("미접힘 소속·연도 없는 논문은 열에서 빠지고, 흡수된 기관은 흡수처로 해소돼 이동으로 세지 않는다(D3)", async () => {
    const db = await createTestDb();
    const meta = await seedInstitution(db, "meta");
    const fair = await seedInstitution(db, "fair", { mergedIntoId: meta });
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "FAIR", fair); await seedAlias(db, "Meta AI", meta); await seedAlias(db, "Google", g);
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, await seedPaper(db, { title: "P1", date: "2020-01-01" }), a, 0, "FAIR");
    await linkAuthor(db, await seedPaper(db, { title: "P2", date: "2021-01-01" }), a, 0, "Meta AI");   // FAIR→Meta: 합병, 이동 아님
    await linkAuthor(db, await seedPaper(db, { title: "P-nodate", date: null }), a, 0, "Google");      // 연도 없음 → 제외
    await linkAuthor(db, await seedPaper(db, { title: "P-unknown", date: "2022-01-01" }), a, 0, "Nowhere"); // 미접힘 → 제외
    await linkAuthor(db, await seedPaper(db, { title: "P3", date: "2023-01-01" }), a, 0, "Google");
    const moves = await institutionMovements(db);
    expect(moves.map((x) => [x.fromId, x.toId, x.year])).toEqual([[meta, g, "2023"]]);
  });

  it("저자 여럿 — slug asc 순서로 결정론", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google"); const m = await seedInstitution(db, "meta");
    await seedAlias(db, "Google", g); await seedAlias(db, "Meta", m);
    for (const slug of ["zed", "amy"]) {
      const a = await seedAuthorRow(db, slug);
      await linkAuthor(db, await seedPaper(db, { title: `${slug}-1`, date: "2020-01-01" }), a, 0, "Google");
      await linkAuthor(db, await seedPaper(db, { title: `${slug}-2`, date: "2021-01-01" }), a, 0, "Meta");
    }
    expect((await institutionMovements(db)).map((x) => x.authorSlug)).toEqual(["amy", "zed"]);
  });
});

describe("collapseToParent — 상위로 접기(같은 상위면 이동 아님 → 제거)", () => {
  const mv = (fromId: string, toId: string): InstitutionMove =>
    ({ authorId: "a", authorSlug: "a", authorName: "a", fromId, toId, year: "2023", source: "paper" });
  const parentOf = new Map<string, string | null>([["dm", "google"], ["brain", "google"], ["google", null], ["fair", "meta"], ["meta", null]]);
  it("자식 → 상위 id로 치환하고, 치환 뒤 같은 기관이면 제거한다", () => {
    expect(collapseToParent([mv("dm", "brain"), mv("brain", "fair"), mv("google", "dm")], parentOf)).toEqual([
      { ...mv("google", "meta") },
    ]);
  });
  it("parentOf에 없는 id는 자기 자신(상위 없음)", () => {
    expect(collapseToParent([mv("x", "dm")], parentOf)).toEqual([mv("x", "google")]);
  });
});
```
실행 `npx vitest run tests/institutions/movement.test.ts` → 모듈 없음 빨강.

- [ ] **Step 8: 구현 `src/institutions/movement.ts`**

```ts
/**
 * 저자↔기관 이동(기관 스펙 §7 institutionMovements — D1 세 목적 중 "이동 네트워크"의 결정론 재료).
 * 저자별 (year, inst) 열 = paper_authors.affiliation(논문 연도 = publicationDate.slice(0,4)) + 꼬리로
 * authors.current_affiliation(year null = "현재"). 둘 다 aliases로 접고 흡수처를 해소(loadAliasMap) —
 * 합병(merged_into)은 이동으로 세지 않는다(D3). 연도 asc(동년은 논문 title asc — 코드유닛 비교,
 * author-snapshot.ts cmpTitle 관례) 정렬 뒤 **인접 서로 다른 기관 쌍**이 이동 1건. 연도 없는 논문·
 * 미접힘 소속은 열에서 빠진다(자리를 정할 수 없다). 저자 순서는 slug asc(결정론).
 * parent 접기는 소비처(E 소형 그래프 토글)가 collapseToParent로 매핑한다 — 여기서 미리 접지 않는다.
 */
import { eq, isNotNull } from "drizzle-orm";
import { authors, paperAuthors, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { aliasKey, loadAliasMap, loadInstitutionsById } from "./rebuild";

export type InstitutionMove = {
  authorId: string; authorSlug: string; authorName: string;
  fromId: string; toId: string;
  year: string | null;            // 도착 논문의 연도 · current 꼬리는 null
  source: "paper" | "current";    // 도착 칸의 원천
};

const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export async function institutionMovements(db: Db): Promise<InstitutionMove[]> {
  const insts = await loadInstitutionsById(db);
  const aliasMap = await loadAliasMap(db, insts);
  const rows = await db
    .select({ authorId: paperAuthors.authorId, affiliation: paperAuthors.affiliation, publicationDate: papers.publicationDate, title: papers.title })
    .from(paperAuthors)
    .innerJoin(papers, eq(papers.id, paperAuthors.paperId))
    .where(isNotNull(paperAuthors.affiliation));
  const authorRows = await db
    .select({ id: authors.id, slug: authors.slug, name: authors.name, currentAffiliation: authors.currentAffiliation })
    .from(authors)
    .orderBy(authors.slug);

  type Cell = { instId: string; year: string; title: string };
  const byAuthor = new Map<string, Cell[]>();
  for (const r of rows) {
    const instId = aliasMap.get(aliasKey(r.affiliation!));
    const year = r.publicationDate?.slice(0, 4);
    if (!instId || !year) continue;
    let arr = byAuthor.get(r.authorId);
    if (!arr) { arr = []; byAuthor.set(r.authorId, arr); }
    arr.push({ instId, year, title: r.title ?? "" });
  }

  const moves: InstitutionMove[] = [];
  for (const a of authorRows) {
    const column: { instId: string; year: string | null; source: "paper" | "current" }[] = (byAuthor.get(a.id) ?? [])
      .sort((x, y) => cmpStr(x.year, y.year) || cmpStr(x.title, y.title))
      .map((c) => ({ instId: c.instId, year: c.year, source: "paper" as const }));
    const cur = a.currentAffiliation ? aliasMap.get(aliasKey(a.currentAffiliation)) : undefined;
    if (cur) column.push({ instId: cur, year: null, source: "current" });
    for (let i = 1; i < column.length; i++) {
      const prev = column[i - 1];
      const next = column[i];
      if (prev.instId === next.instId) continue;
      moves.push({ authorId: a.id, authorSlug: a.slug, authorName: a.name, fromId: prev.instId, toId: next.instId, year: next.year, source: next.source });
    }
  }
  return moves;
}

/** 상위로 접기 — parentOf: institutionId → parentId|null(깊이 ≤ 2라 한 단계). 접은 뒤 같은 기관이면 이동이 아니다. */
export function collapseToParent(moves: InstitutionMove[], parentOf: Map<string, string | null>): InstitutionMove[] {
  const top = (id: string) => parentOf.get(id) ?? id;
  const out: InstitutionMove[] = [];
  for (const m of moves) {
    const fromId = top(m.fromId);
    const toId = top(m.toId);
    if (fromId === toId) continue;
    out.push({ ...m, fromId, toId });
  }
  return out;
}
```
실행 `npx vitest run tests/institutions/movement.test.ts` → 초록 6건. 커밋:
```bash
git add src/institutions/movement.ts tests/institutions/movement.test.ts
cat > <msg> <<'EOF'
feat: T3 — institutionMovements(연도·title 정렬·current 꼬리·인접 쌍)·collapseToParent (§7)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F <msg>
```

- [ ] **Step 9: 실패 테스트 — 궤적** `tests/institutions/trajectory.test.ts` 신설. `src/graph/top-authors.ts:34-45`의 조인(primary task → taskAreaMap → myAreas)이 선례 — 단 여기서는 미매핑을 버리지 않고 "misc"로 센다(§7). 흡수된 기관 id로 물으면 흡수처의 궤적.

```ts
// tests/institutions/trajectory.test.ts
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { myAreas, paperTasks, taskAreaMap, tasks } from "@/db/schema";
import { seedMyAreas } from "@/classify/my-areas";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import { institutionTrajectory } from "@/institutions/trajectory";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";

async function areaTask(db: Awaited<ReturnType<typeof createTestDb>>, areaSlug: string, taskSlug: string): Promise<string> {
  const [area] = await db.select().from(myAreas).where(eq(myAreas.slug, areaSlug));
  const [t] = await db.insert(tasks).values({ cwcId: `t-${taskSlug}`, name: taskSlug, slug: taskSlug }).returning();
  await db.insert(taskAreaMap).values({ taskId: t.id, myAreaId: area.id, source: "seed" });
  return t.id;
}

describe("institutionTrajectory — 연도 × 내 Area(영역 없는 편은 misc) (§7)", () => {
  it("primary task → task_area_map → my_areas · 미매핑·무태스크·비primary만 = misc · 연도 asc → area asc(misc 꼬리)", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const lm = await areaTask(db, "lm", "language-modeling");
    const vision = await areaTask(db, "vision", "image-classification");
    const [unmappedTask] = await db.insert(tasks).values({ cwcId: "t-x", name: "x", slug: "x-task" }).returning();
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "Google", g);
    const a = await seedAuthorRow(db, "a");
    const mk = async (title: string, date: string | null) => {
      const p = await seedPaper(db, { title, date });
      await linkAuthor(db, p, a, 0, "Google");
      return p;
    };
    const p1 = await mk("P1", "2023-01-01"); await db.insert(paperTasks).values({ paperId: p1, taskId: lm, isPrimary: true });
    const p2 = await mk("P2", "2023-05-01"); await db.insert(paperTasks).values({ paperId: p2, taskId: lm, isPrimary: true });
    const p3 = await mk("P3", "2023-06-01"); await db.insert(paperTasks).values({ paperId: p3, taskId: vision, isPrimary: true });
    const p4 = await mk("P4", "2024-01-01"); await db.insert(paperTasks).values({ paperId: p4, taskId: unmappedTask, isPrimary: true }); // 미매핑 → misc
    const p5 = await mk("P5", "2024-02-01"); await db.insert(paperTasks).values({ paperId: p5, taskId: lm, isPrimary: false });        // 비primary만 → misc
    await mk("P6", "2024-03-01");                                                                                                        // 무태스크 → misc
    await mk("P-nodate", null);                                                                                                          // 연도 없음 → 궤적 제외
    await rebuildPaperInstitutions(db);
    expect(await institutionTrajectory(db, g)).toEqual([
      { year: "2023", area: "lm", count: 2 },
      { year: "2023", area: "vision", count: 1 },
      { year: "2024", area: "misc", count: 3 },
    ]);
  });

  it("흡수된 기관 id로 물으면 흡수처의 궤적(합산) · 링크 없는 기관은 []", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const meta = await seedInstitution(db, "meta");
    const fair = await seedInstitution(db, "fair", { mergedIntoId: meta });
    await seedAlias(db, "FAIR", fair);
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, await seedPaper(db, { title: "P", date: "2022-01-01" }), a, 0, "FAIR");
    await rebuildPaperInstitutions(db);
    expect(await institutionTrajectory(db, fair)).toEqual([{ year: "2022", area: "misc", count: 1 }]);
    expect(await institutionTrajectory(db, meta)).toEqual([{ year: "2022", area: "misc", count: 1 }]);
    expect(await institutionTrajectory(db, await seedInstitution(db, "empty"))).toEqual([]);
  });
});
```
실행 `npx vitest run tests/institutions/trajectory.test.ts` → 모듈 없음 빨강.

- [ ] **Step 10: 구현 `src/institutions/trajectory.ts`**

```ts
/**
 * 기관 궤적(기관 스펙 §7 institutionTrajectory — D1 "연구 방향 궤적" 재료): paper_institutions × 논문 연도 ×
 * (paper_tasks is_primary → task_area_map → my_areas). 조인은 graph/top-authors.ts:34-45 선례와 같되,
 * 거기서는 미매핑을 집계에서 빼고 여기서는 "misc"로 센다(query2·map-stats의 MISC_AREA.slug 폴백과 같은 뜻 —
 * 궤적 막대는 지도 도넛처럼 전량을 설명해야 한다). 연도 없는 편은 축에 놓을 수 없어 제외(paperCount에는 든다 —
 * snapshot.ts). 흡수된 기관 id로 물으면 흡수처의 궤적(재구축이 이미 흡수처로 접었으므로 id만 해소).
 * 정렬: year asc → area asc, misc는 꼬리(결정론 — 막대·스냅샷 byYearArea가 같은 순서를 본다).
 */
import { and, eq, inArray } from "drizzle-orm";
import { myAreas, paperInstitutions, paperTasks, papers, taskAreaMap } from "@/db/schema";
import type { Db } from "@/db/client";
import { MISC_AREA } from "@/classify/my-areas";
import { loadInstitutionsById, resolveMerged } from "./rebuild";

export type TrajectoryCell = { year: string; area: string; count: number };

const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const cmpArea = (a: string, b: string) =>
  a === b ? 0 : a === MISC_AREA.slug ? 1 : b === MISC_AREA.slug ? -1 : cmpStr(a, b);

/** 흡수처 해소된 기관 id — snapshot.ts도 같은 해소를 쓴다. */
export async function resolveInstitutionId(db: Db, institutionId: string): Promise<string> {
  const insts = await loadInstitutionsById(db);
  return resolveMerged(institutionId, new Map([...insts.values()].map((i) => [i.id, i.mergedIntoId] as const)));
}

export async function institutionTrajectory(db: Db, institutionId: string): Promise<TrajectoryCell[]> {
  const target = await resolveInstitutionId(db, institutionId);
  const linked = await db
    .select({ paperId: paperInstitutions.paperId, publicationDate: papers.publicationDate })
    .from(paperInstitutions)
    .innerJoin(papers, eq(papers.id, paperInstitutions.paperId))
    .where(eq(paperInstitutions.institutionId, target));
  if (linked.length === 0) return [];
  const areaRows = await db
    .select({ paperId: paperTasks.paperId, slug: myAreas.slug })
    .from(paperTasks)
    .innerJoin(taskAreaMap, eq(taskAreaMap.taskId, paperTasks.taskId))
    .innerJoin(myAreas, eq(myAreas.id, taskAreaMap.myAreaId))
    .where(and(eq(paperTasks.isPrimary, true), inArray(paperTasks.paperId, linked.map((l) => l.paperId))));
  const areaByPaper = new Map(areaRows.map((r) => [r.paperId, r.slug] as const));

  const counts = new Map<string, TrajectoryCell>();
  for (const l of linked) {
    const year = l.publicationDate?.slice(0, 4);
    if (!year) continue;
    const area = areaByPaper.get(l.paperId) ?? MISC_AREA.slug;
    const key = `${year}|${area}`;
    const cell = counts.get(key) ?? { year, area, count: 0 };
    cell.count += 1;
    counts.set(key, cell);
  }
  return [...counts.values()].sort((a, b) => cmpStr(a.year, b.year) || cmpArea(a.area, b.area));
}
```
실행 `npx vitest run tests/institutions/trajectory.test.ts` → 초록 2건. 커밋:
```bash
git add src/institutions/trajectory.ts tests/institutions/trajectory.test.ts
cat > <msg> <<'EOF'
feat: T3 — institutionTrajectory(연도×내 Area·misc 칸·흡수처 해소) (§7)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F <msg>
```

- [ ] **Step 11: 실패 테스트 — 스냅샷·diff** `tests/institutions/snapshot.test.ts` 신설. `src/ingest/author-snapshot.ts:53-101`·`tests/ingest/author-snapshot.test.ts:69-106`의 어휘 관례(firstTime·delta·entered·`·`로 잇고 부호·변화 0이면 `""`)와 동형.

```ts
// tests/institutions/snapshot.test.ts
import { describe, it, expect } from "vitest";
import type { InstitutionProfileSnapshot } from "@/db/schema";
import { createTestDb } from "../helpers/db";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import {
  computeInstitutionSnapshot, diffInstitutionSnapshots, formatInstitutionDiff, type InstitutionSnapshotDiff,
} from "@/institutions/snapshot";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";

const snap = (over: Partial<InstitutionProfileSnapshot> = {}): InstitutionProfileSnapshot => ({
  takenAt: "2026-09-01T00:00:00.000Z", paperCount: 0, authorCount: 0, byYearArea: {}, topAuthors: [], latestYear: null, ...over,
});

describe("computeInstitutionSnapshot — 결정론 지표(§3.1)", () => {
  it("paperCount(링크 수 — 연도 없는 편 포함) · authorCount(소속이 이 기관으로 접힌 distinct 저자) · byYearArea · topAuthors(편수 desc→name asc ≤10) · latestYear", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "Google", g);
    await seedAlias(db, "Google", g).catch(() => undefined); // pk 중복 방어(무시)
    const bob = await seedAuthorRow(db, "bob", { name: "Bob" });
    const amy = await seedAuthorRow(db, "amy", { name: "Amy" });
    const zed = await seedAuthorRow(db, "zed", { name: "Zed" });
    const p1 = await seedPaper(db, { title: "P1", date: "2023-01-01" });
    const p2 = await seedPaper(db, { title: "P2", date: "2024-01-01" });
    const p3 = await seedPaper(db, { title: "P-nodate", date: null });
    await linkAuthor(db, p1, bob, 0, "Google"); await linkAuthor(db, p1, amy, 1, "Google");
    await linkAuthor(db, p2, bob, 0, "Google"); await linkAuthor(db, p2, zed, 1, "Elsewhere"); // zed는 이 기관 저자 아님
    await linkAuthor(db, p3, amy, 0, "Google");
    await rebuildPaperInstitutions(db);
    const s = await computeInstitutionSnapshot(db, g);
    expect(s.paperCount).toBe(3);
    expect(s.authorCount).toBe(2);
    expect(s.byYearArea).toEqual({ "2023": { misc: 1 }, "2024": { misc: 1 } });
    expect(s.topAuthors).toEqual([{ slug: "amy", name: "Amy", papers: 2 }, { slug: "bob", name: "Bob", papers: 2 }]);
    expect(s.latestYear).toBe("2024");
    expect(typeof s.takenAt).toBe("string");
    expect(new Date(s.takenAt).toISOString()).toBe(s.takenAt);
  });

  it("paper_org 링크만 있는 기관 — 편수는 세고 저자는 0(§3.4 author_count 0과 같은 뜻) · 링크 없으면 전부 빈손", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "Google", g, { layer: "paper_org" });
    await seedPaper(db, { title: "P", date: "2022-01-01", org: "Google" });
    await rebuildPaperInstitutions(db);
    const s = await computeInstitutionSnapshot(db, g);
    expect([s.paperCount, s.authorCount, s.topAuthors, s.latestYear]).toEqual([1, 0, [], "2022"]);
    const e = await computeInstitutionSnapshot(db, await seedInstitution(db, "empty"));
    expect([e.paperCount, e.authorCount, e.byYearArea, e.topAuthors, e.latestYear]).toEqual([0, 0, {}, [], null]);
  });
});

describe("diffInstitutionSnapshots — 마지막 갱신 이후 달라진 것(§3.1)", () => {
  it("base null → firstTime·나머지 빈손", () => {
    expect(diffInstitutionSnapshots(null, snap())).toEqual<InstitutionSnapshotDiff>({
      firstTime: true, paperDelta: null, authorDelta: null, newYears: [], enteredTop: [],
    });
  });
  it("편수·저자 delta = now − base · newYears = byYearArea 키 차집합(asc) · enteredTop = topAuthors 신규 name", () => {
    const base = snap({ paperCount: 3, authorCount: 2, byYearArea: { "2023": { lm: 3 } }, topAuthors: [{ slug: "amy", name: "Amy", papers: 3 }] });
    const now = snap({
      paperCount: 6, authorCount: 4, byYearArea: { "2023": { lm: 3 }, "2025": { lm: 1 }, "2024": { misc: 2 } },
      topAuthors: [{ slug: "amy", name: "Amy", papers: 3 }, { slug: "bob", name: "Bob", papers: 2 }],
    });
    expect(diffInstitutionSnapshots(base, now)).toEqual<InstitutionSnapshotDiff>({
      firstTime: false, paperDelta: 3, authorDelta: 2, newYears: ["2024", "2025"], enteredTop: ["Bob"],
    });
  });
});

describe("formatInstitutionDiff — '편수 +3·저자 +2·새 연도 2024/2025·상위 저자 진입 1명'(변화 0이면 빈 문자열)", () => {
  it("항목을 '·'로 잇고 부호를 붙인다", () => {
    expect(formatInstitutionDiff({ firstTime: false, paperDelta: 3, authorDelta: -1, newYears: ["2024", "2025"], enteredTop: ["Bob"] }))
      .toBe("편수 +3·저자 -1·새 연도 2024/2025·상위 저자 진입 1명");
  });
  it("변화 0 · firstTime → ''", () => {
    expect(formatInstitutionDiff({ firstTime: false, paperDelta: 0, authorDelta: 0, newYears: [], enteredTop: [] })).toBe("");
    expect(formatInstitutionDiff(diffInstitutionSnapshots(null, snap()))).toBe("");
  });
});
```
실행 `npx vitest run tests/institutions/snapshot.test.ts` → 모듈 없음 빨강.

- [ ] **Step 12: 구현 `src/institutions/snapshot.ts`**

```ts
/**
 * 기관 프로필 스냅샷(기관 스펙 §3.1 InstitutionProfileSnapshot) — 저자 author-snapshot.ts 동형이되 원천이 다르다:
 * 저자는 C(S2 수확)가 채우는 파생 캐시고, 기관은 **결정론 지표**(paper_institutions·paper_authors·궤적)라 K가
 * 필요할 때(프로필 apply의 마커 갱신 — snapshot_at_refresh ← 지금 계산) 계산한다.
 *   computeInstitutionSnapshot — paperCount(링크 수·연도 없는 편 포함) · authorCount(affiliation이 이 기관으로 접힌
 *                                distinct 저자 — via paper_org 링크는 저자를 세지 않는다, §3.4 author_count 0과 같은 뜻) ·
 *                                byYearArea(institutionTrajectory) · topAuthors(편수 desc → name 코드유닛 asc ≤ 10) ·
 *                                latestYear(링크 논문 최댓값 연도).
 *   diffInstitutionSnapshots  — "마지막 LLM 갱신 이후"(base = profile_snapshot_at_refresh) 달라진 것.
 *   formatInstitutionDiff     — 러너가 refresh 절 제안 reason 앞에 접두하는 한 줄("편수 +3·저자 +2·…"). 변화 0이면 "".
 */
import { eq, inArray } from "drizzle-orm";
import { authors, paperAuthors, paperInstitutions, papers, type InstitutionProfileSnapshot } from "@/db/schema";
import type { Db } from "@/db/client";
import { aliasKey, loadAliasMap } from "./rebuild";
import { institutionTrajectory, resolveInstitutionId } from "./trajectory";

const TOP_AUTHORS = 10;
const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export async function computeInstitutionSnapshot(db: Db, institutionId: string): Promise<InstitutionProfileSnapshot> {
  const target = await resolveInstitutionId(db, institutionId);
  const linked = await db
    .select({ paperId: paperInstitutions.paperId, publicationDate: papers.publicationDate })
    .from(paperInstitutions)
    .innerJoin(papers, eq(papers.id, paperInstitutions.paperId))
    .where(eq(paperInstitutions.institutionId, target));
  const takenAt = new Date().toISOString();
  if (linked.length === 0) {
    return { takenAt, paperCount: 0, authorCount: 0, byYearArea: {}, topAuthors: [], latestYear: null };
  }

  const aliasMap = await loadAliasMap(db);
  const paRows = await db
    .select({ authorId: paperAuthors.authorId, affiliation: paperAuthors.affiliation, slug: authors.slug, name: authors.name })
    .from(paperAuthors)
    .innerJoin(authors, eq(authors.id, paperAuthors.authorId))
    .where(inArray(paperAuthors.paperId, linked.map((l) => l.paperId)));
  const perAuthor = new Map<string, { slug: string; name: string; papers: number }>();
  for (const r of paRows) {
    if (r.affiliation == null || aliasMap.get(aliasKey(r.affiliation)) !== target) continue;
    const cur = perAuthor.get(r.authorId) ?? { slug: r.slug, name: r.name, papers: 0 };
    cur.papers += 1;
    perAuthor.set(r.authorId, cur);
  }
  const topAuthors = [...perAuthor.values()]
    .sort((a, b) => b.papers - a.papers || cmpStr(a.name, b.name))
    .slice(0, TOP_AUTHORS);

  const byYearArea: Record<string, Record<string, number>> = {};
  for (const c of await institutionTrajectory(db, target)) {
    (byYearArea[c.year] ??= {})[c.area] = c.count;
  }
  const years = linked.map((l) => l.publicationDate?.slice(0, 4)).filter((y): y is string => !!y);
  const latestYear = years.length ? years.reduce((m, y) => (y > m ? y : m)) : null;

  return { takenAt, paperCount: linked.length, authorCount: perAuthor.size, byYearArea, topAuthors, latestYear };
}

export type InstitutionSnapshotDiff = {
  firstTime: boolean;
  paperDelta: number | null;
  authorDelta: number | null;
  newYears: string[];     // now.byYearArea 키 − base 키(asc) — "새 연도 칸"
  enteredTop: string[];   // topAuthors에 새로 든 저자 name
};

export function diffInstitutionSnapshots(base: InstitutionProfileSnapshot | null, now: InstitutionProfileSnapshot): InstitutionSnapshotDiff {
  if (!base) return { firstTime: true, paperDelta: null, authorDelta: null, newYears: [], enteredTop: [] };
  const baseYears = new Set(Object.keys(base.byYearArea));
  const baseTop = new Set(base.topAuthors.map((a) => a.slug));
  return {
    firstTime: false,
    paperDelta: now.paperCount - base.paperCount,
    authorDelta: now.authorCount - base.authorCount,
    newYears: Object.keys(now.byYearArea).filter((y) => !baseYears.has(y)).sort(cmpStr),
    enteredTop: now.topAuthors.filter((a) => !baseTop.has(a.slug)).map((a) => a.name),
  };
}

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

/** 변화가 하나도 없거나 firstTime(비교 기준 없음)이면 "" — 호출자는 빈 문자열을 "접두 없음"으로 읽는다(author-snapshot 관례). */
export function formatInstitutionDiff(d: InstitutionSnapshotDiff): string {
  if (d.firstTime) return "";
  const parts: string[] = [];
  if (d.paperDelta) parts.push(`편수 ${signed(d.paperDelta)}`);
  if (d.authorDelta) parts.push(`저자 ${signed(d.authorDelta)}`);
  if (d.newYears.length) parts.push(`새 연도 ${d.newYears.join("/")}`);
  if (d.enteredTop.length) parts.push(`상위 저자 진입 ${d.enteredTop.length}명`);
  return parts.join("·");
}
```
실행 `npx vitest run tests/institutions/snapshot.test.ts` → 초록 6건. `npx tsc --noEmit -p .` → 0. 커밋:
```bash
git add src/institutions/snapshot.ts tests/institutions/snapshot.test.ts
cat > <msg> <<'EOF'
feat: T3 — computeInstitutionSnapshot·diffInstitutionSnapshots·formatInstitutionDiff(저장 없이 계산만 — 저장은 T4) (§3.1)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F <msg>
```

- [ ] **Step 13: 실패 테스트 — normalizeOrg 흡수(query2)** `tests/graph/query2.test.ts` 첫 describe 안에 케이스 추가(import에 `institutions, institutionAliases` 추가):

```ts
  it("orgs는 별칭 원장으로 접는다 — 상위 있으면 상위 name · 없으면 자기 name · 미접힘은 raw trim(기관 스펙 §7 normalizeOrg 흡수)", async () => {
    const db = await createTestDb();
    const [g] = await db.insert(institutions).values({ slug: "google", name: "Google" }).returning({ id: institutions.id });
    const [dm] = await db.insert(institutions).values({ slug: "google-deepmind", name: "Google DeepMind", parentId: g.id }).returning({ id: institutions.id });
    await db.insert(institutionAliases).values({ raw: "DeepMind", institutionId: dm.id, source: "manual", layer: "paper_org", decidedAt: new Date() });
    const [p1] = await db.insert(papers).values({ title: "P1", org: "DeepMind" }).returning({ id: papers.id });
    const [p2] = await db.insert(papers).values({ title: "P2", org: "  Oxford University  " }).returning({ id: papers.id });
    const [p3] = await db.insert(papers).values({ title: "P3", org: null }).returning({ id: papers.id });
    const g2 = await loadGraph2(db);
    const orgsOf = (id: string) => g2.nodes.find((n) => n.id === id)!.orgs;
    expect(orgsOf(p1.id)).toEqual(["Google"]);           // 구 normalizeOrg("DeepMind")="DeepMind"였다 — 이제 상위(모기업) name
    expect(orgsOf(p2.id)).toEqual(["Oxford University"]);
    expect(orgsOf(p3.id)).toEqual([]);
  });
```
실행 `npx vitest run tests/graph/query2.test.ts` → 새 케이스 빨강(받은 값 `["DeepMind"]`·기대 `["Google"]`). (`tests/graph/map-stats.test.ts`는 이 단계에서 **건드리지 않는다** — normalizeOrg 삭제와 짝지어 Step 15에서 함께 지운다.)

- [ ] **Step 14: query2 extractOrgs가 별칭 원장을 읽는다(`src/graph/query2.ts` 한 파일)** — 소비처는 grep으로 query2 한 곳뿐임을 확인했다(`grep -rn normalizeOrg src tests` → map-stats.ts 정의·query2.ts 4곳·tests/graph/map-stats.test.ts만). 이 단계는 query2.ts 세 자리(import·로드·extractOrgs)만 고친다 — map-stats.ts의 `normalizeOrg`는 아직 남아 있어 `tests/graph/map-stats.test.ts` 12건도 그대로 초록이다.

`src/graph/query2.ts:5` 현재 `import { normalizeOrg } from "./map-stats";` → 
```ts
// 기관 스펙 §7: 소속 표기 정규화는 별칭 원장(institution_aliases) 한 벌 — 구 normalizeOrg(부분 문자열 사슬)는 흡수·삭제.
import { aliasDisplayName, loadAliasMap, loadInstitutionsById } from "@/institutions/rebuild";
```
`:103` `] = await Promise.all([ … ]);` 블록 **바로 뒤**(`:180` `// 측정값 존재 = 0이어도 유효` 주석 앞)에:
```ts
  // 기관 별칭 원장(§7 normalizeOrg 흡수) — orgs 표시는 지금처럼 모기업 이름(상위 있으면 상위 name).
  const institutionsById = await loadInstitutionsById(db);
  const aliasMap = await loadAliasMap(db, institutionsById);
```
`:296-318` extractOrgs 블록 현재:
```ts
  // orgs 폴백 체인 헬퍼
  // ① papers.organizations가 비지 않으면 이름 필드 추출
  // ② 비면 paperAuthors.affiliation 사용 (이번에는 로드 미포함 — affiliations는 Task 9에서 actor 모드용)
  //    현재 단계에서는 org(기존 단일 필드)를 normalizeOrg로 정규화해 반환
  function extractOrgs(p: { organizations: unknown; org: string | null }): string[] {
    const orgsRaw = p.organizations;
    if (Array.isArray(orgsRaw) && orgsRaw.length > 0) {
      // organizations가 있으면 name 필드 추출 (방어: name ?? title ?? String(항목))
      return orgsRaw
        .map((item: unknown) => {
          if (item && typeof item === "object") {
            const o = item as Record<string, unknown>;
            const raw = (o.name ?? o.title ?? String(item)) as string;
            return normalizeOrg(raw);
          }
          return normalizeOrg(String(item));
        })
        .filter((s) => s.length > 0);
    }
    // ② 폴백: 기존 org 필드
    if (p.org) return [normalizeOrg(p.org)];
    return [];
  }
```
→ 바뀐 뒤:
```ts
  // orgs 폴백 체인 헬퍼
  // ① papers.organizations가 비지 않으면 이름 필드 추출(실측 2026-09-17: 전부 비어 있음 — 방어 유지)
  // ② 비면 papers.org(CWC 논문 단위 — 모기업 수준)
  //    표기 정규화는 기관 별칭 원장 한 벌(aliasDisplayName — 기관 스펙 §7): 접힌 표기는 상위(모기업) name,
  //    원장에 없으면 raw trim. 구 normalizeOrg(부분 문자열 사슬 — "meta" 함정)는 삭제됐다.
  const display = (raw: string) => aliasDisplayName(aliasMap, institutionsById, raw);
  function extractOrgs(p: { organizations: unknown; org: string | null }): string[] {
    const orgsRaw = p.organizations;
    if (Array.isArray(orgsRaw) && orgsRaw.length > 0) {
      // organizations가 있으면 name 필드 추출 (방어: name ?? title ?? String(항목))
      return orgsRaw
        .map((item: unknown) => {
          if (item && typeof item === "object") {
            const o = item as Record<string, unknown>;
            return display((o.name ?? o.title ?? String(item)) as string);
          }
          return display(String(item));
        })
        .filter((s) => s.length > 0);
    }
    // ② 폴백: 기존 org 필드
    if (p.org) return [display(p.org)].filter((s) => s.length > 0);
    return [];
  }
```
실행:
```bash
npx vitest run tests/graph/query2.test.ts tests/graph/singularity.test.ts   # 초록(Step 13 케이스가 ["Google"]로)
npx tsc --noEmit -p .
git add src/graph/query2.ts tests/graph/query2.test.ts
cat > <msg> <<'EOF'
feat: T3 — query2 extractOrgs가 별칭 원장(aliasDisplayName)을 읽는다 — 표기 규칙 한 벌 (§7)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F <msg>
```

- [ ] **Step 15: 구 normalizeOrg 삭제(`src/graph/map-stats.ts` + 그 순수 테스트)** — 소비처가 Step 14에서 사라졌으니 정의와 그 전용 테스트를 함께 지운다(두 파일 — 삭제만).

`src/graph/map-stats.ts:10-30` 현재 `// normalizeOrg — 소속 기관 별칭 정규화 (폴백 체인에서 호출)` 주석 3줄 + `export function normalizeOrg(raw: string): string { … return raw.trim(); }` 블록을 **통째로 삭제**(그 자리에 한 줄 흔적: `// (구 normalizeOrg 별칭 사슬은 기관 사이클 §7에서 institution_aliases 원장으로 흡수 — institutions/rebuild.ts aliasDisplayName.)`). 파일 헤더 import(`papers, citations, …`)는 무변.
`tests/graph/map-stats.test.ts`: `:5` import를 `import { computeMapStats } from "@/graph/map-stats";`로, `:8-40` `describe("normalizeOrg — 별칭 정규화", …)` 블록(주석 3줄 포함) 삭제(순수 케이스 12건이 함께 사라진다 — 규칙이 원장으로 옮겨 갔으므로 대체 핀은 Step 2의 `aliasDisplayName` 케이스).
실행:
```bash
grep -rn "normalizeOrg" src tests          # 기대: map-stats.ts 흔적 주석 1줄뿐(코드 0)
npx vitest run tests/graph/map-stats.test.ts tests/graph/query2.test.ts   # 초록(map-stats는 computeMapStats 케이스만 남는다)
npx tsc --noEmit -p .
git add src/graph/map-stats.ts tests/graph/map-stats.test.ts
cat > <msg> <<'EOF'
feat: T3 — map-stats normalizeOrg(부분 문자열 사슬) 삭제 — 소비처 0 확인 뒤 정의·순수 테스트 제거 (§7)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F <msg>
```

- [ ] **Step 16: 실패 테스트 — 주간 재수확 뒤 훅** `tests/ops/weekly-steps.test.ts`의 `describe("buildWeeklySteps.cwc …")` 뒤에 추가(import에 `institutions, institutionAliases, paperInstitutions` 추가). 훅 자리 실측: `src/ingest/harvest.ts:70-78`이 paper_authors.affiliation을 다시 쓰고, 그 함수를 배치로 부르는 곳은 `src/ops/weekly-steps.ts:82`(`s2: () => harvestBatch(db, s2HarvestDeps(1100), 10)`)와 `src/app/api/harvest/route.ts:56`(수동) 둘. 스펙 §3.6·§7 "주간 재수확 스텝 끝 — C→K 호출은 weekly-steps에서 순서로만"이라 **O의 s2 스텝**에 1줄(cwc 스텝이 `seedCwcBenchmarks`를 뒤에 잇는 `:64-72` 관례와 같은 자리). harvest.ts(C)는 무접촉. 수동 라우트는 운영자가 시드 CLI를 따로 돌린다(라우트 무접촉 — deps 동일성 핀 `tests/api/harvest-route.test.ts` 무변).

```ts
describe("buildWeeklySteps.s2 — 재수확 뒤 기관 별칭 인입·링크 재구축(기관 스펙 §3.6·§7·§12)", () => {
  it("s2 스텝이 수확 뒤 applySeedAliases를 돌려 새 raw는 pending으로 들어오고 paper_institutions가 다시 만들어진다 — 리포트 형상은 무변", async () => {
    const db = await createTestDb();
    // s2Id 없는 논문 — harvestBatch 대상 선정(isNotNull s2Id)에서 제외돼 외부 콜 0. 재구축 입력만 남는다.
    const [acme] = await db.insert(institutions).values({ slug: "acme", name: "Acme" }).returning({ id: institutions.id });
    await db.insert(institutionAliases).values({ raw: "Acme", institutionId: acme.id, source: "manual", layer: "paper_org", decidedAt: new Date() });
    await db.insert(papers).values({ title: "P1", org: "Acme" });
    await db.insert(papers).values({ title: "P2", org: "Zzz Qqq Nowhere Institute" });
    const report = await buildWeeklySteps(db).s2();
    expect(report).toEqual({ done: 0, skipped: 0, failed: [], remaining: 0 });
    expect(await db.select().from(paperInstitutions)).toHaveLength(1);
    const [pending] = await db.select().from(institutionAliases).where(eq(institutionAliases.raw, "Zzz Qqq Nowhere Institute"));
    expect([pending.source, pending.layer, pending.institutionId]).toEqual(["pending", "paper_org", null]);
  });
});
```
실행 `npx vitest run tests/ops/weekly-steps.test.ts` → 새 케이스 빨강(paper_institutions 0행·pending 행 없음).

- [ ] **Step 17: 훅 1줄 `src/ops/weekly-steps.ts`** — import에 `import { applySeedAliases } from "@/institutions/seed";` 추가(`:14` harvest import 뒤). `:82` 현재:
```ts
    s2: () => harvestBatch(db, s2HarvestDeps(1100), 10),
```
→ 바뀐 뒤:
```ts
    s2: async () => {
      const report = await harvestBatch(db, s2HarvestDeps(1100), 10);
      // 기관 별칭 인입 + paper_institutions 재구축(기관 스펙 §3.6·§7·§12): 재수확이 paper_authors.affiliation을
      // 다시 쓰므로 새 raw를 pending으로 들이고(다음 승격 회차가 잡는다) 파생 링크를 통째로 다시 만든다.
      // C(harvest)가 K를 부르지 않는다 — O가 여기서 순서로 잇는다(cwc 스텝의 seedCwcBenchmarks와 같은 자리).
      // 리포트 형상은 무변(weekly-handler.ts:56 result.s2·job-runs summary가 그대로 읽는다).
      await applySeedAliases(db);
      return report;
    },
```
실행:
```bash
npx vitest run tests/ops/weekly-steps.test.ts tests/api/harvest-route.test.ts   # 초록(라우트 핀은 harvestBatch 호출 수 2 그대로)
npx tsc --noEmit -p . && npx vitest run 2>&1 | tail -5                          # 기대: 이 태스크 전 전량 + 28(rebuild 7·seed 5·movement 6·trajectory 2·snapshot 6·query2 1·weekly 1) − 12(map-stats normalizeOrg) 초록
git add src/ops/weekly-steps.ts tests/ops/weekly-steps.test.ts
cat > <msg> <<'EOF'
feat: T3 — 주간 s2 스텝 뒤 applySeedAliases 훅 1줄(새 raw pending 인입 + 재구축) (§3.6·§7·§12)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F <msg>
```
(기준선 1911은 T1·T2가 더한 수만큼 올라 있다 — 보고는 "직전 전량 + 28 − 12"로.)

**검증 근거**(초안자가 읽고 확인한 파일:줄):
- 스펙 `docs/superpowers/specs/2026-09-17-institution-entity-design.md` §2(실측 4층·normalizeOrg 소비처 query2 한 곳)·§3.1(InstitutionProfileSnapshot 형상·diff)·§3.2(raw = trim만)·§3.4(파생·via·author_count·흡수처 접힘·증분 없음)·§3.6(재수확 뒤 훅 1줄)·§4(applySeedAliases 규칙)·§7 전부·§9(시드 경로 CLI)·§10(재구축·이동·궤적 테스트 항목)·§11(T3 범위·운영)·§12(새 raw pending 인입 완화).
- `src/graph/map-stats.ts:10-30` normalizeOrg 정의(부분 문자열 사슬) · `src/graph/query2.ts:5`(import)·`:84-103`(Promise.all 분해)·`:296-318`(extractOrgs)·`:366`(호출 1곳) · `grep -rn normalizeOrg src tests` → map-stats.ts 정의·query2.ts 4곳·tests/graph/map-stats.test.ts:5,11-39(순수 테스트 12건)뿐 — ARCHITECTURE.md·scripts에는 없음.
- `src/graph/top-authors.ts:27-45` primary task → taskAreaMap → myAreas 조인 선례(미매핑은 제외 — 궤적은 misc로 센다는 차이를 헤더에 적음) · `src/classify/my-areas.ts:40` `MISC_AREA = { slug: "misc", … }` · `:84-94` seedMyAreas(테스트 시드).
- `src/ingest/author-snapshot.ts:1-101`(cmpTitle 코드유닛·delta·signed·formatSnapshotDiff `""` 계약) · `tests/ingest/author-snapshot.test.ts:69-106`(diff·format 테스트 어휘).
- `src/ingest/harvest.ts:70-78`(paper_authors DELETE+INSERT affiliation 재기록) · `:150-185` harvestBatch(대상 술어 `isNotNull(papers.s2Id)` — 테스트에서 s2Id 없는 논문은 외부 콜 0) · 호출처 `src/ops/weekly-steps.ts:82`·`src/app/api/harvest/route.ts:56` · `:64-72` cwc 스텝의 수확 뒤 seedCwcBenchmarks 배선(훅 자리 선례) · `src/ops/weekly-handler.ts:29,56`(s2 반환 unknown — 형상 무변 확인) · `tests/api/harvest-route.test.ts:118-134`(s2 핀: harvestBatch 호출 수 2·deps 동일성 — 훅이 건드리지 않음) · `tests/ops/weekly-steps.test.ts:1-40`(cwc 스텝 테스트 문체).
- `src/classify/section-write.ts:82-87` `applySectionProposals(tx: Db, …)` — Tx = Db · `src/db/client.ts:15` `Db = PgDatabase<PgQueryResultHKT, typeof schema>`(초안의 `:14`는 오차 — D25로 정정) · `src/app/api/authors/[id]/identity/logic.ts:67-93` db.transaction(tx) 관례.
- `src/db/schema.ts:4-29`(papers.title·publicationDate·org)·`:56`(organizations jsonb)·`:165-215`(authors.slug·name·currentAffiliation·s2Affiliations)·`:218-226`(paperAuthors.affiliation)·`:511-521`(paperTasks.isPrimary)·`:632-648`(myAreas.slug·taskAreaMap).
- `tests/helpers/db.ts:1-19`(createTestDb — drizzle/*.sql 전부 적용 → 0047 포함) · `tests/verify/author-fixture.ts:1-50`(시드 헬퍼 문체·returning id 관례).
- `scripts/weekly-run.ts:12-19,55-62,95-97`(전용 풀·`as unknown as Db`·`sql.end`·log 관례) · `package.json` scripts(`"notes:run": "tsx --env-file=.env.local scripts/note-run.ts"` — 블록 마지막 줄) · `git status` → 타 세션 미커밋은 `M package.json`·`?? src/graph/mode-copy.ts`·`?? tests/graph/mode-copy.test.ts` 등 COMMON 목록뿐이고 **`src/graph/query2.ts`·`src/graph/map-stats.ts`·`tests/graph/{query2,map-stats}.test.ts`는 목록 밖**(이 태스크가 정상 수정·커밋한다 — D25).
- `tests/graph/query2.test.ts:1-26`(loadGraph2 노드 org 테스트 문체) · `tests/graph/singularity.test.ts:328-348`(orgs는 matchNodes 검색 재료 — 표시 문자열 계약만).

**계약 이의:** 초안이 냈던 이의 6건은 §0 결정 표에서 전부 닫혔다 — 아래는 **닫힌 형태의 기록**(새 이의 없음).
- `rebuildPaperInstitutions(db: Db)` — **D5·D7로 닫힘**(채택). 표의 `Db | Tx` 표기는 `Db` 하나로 통일한다: `applySectionProposals`의 첫 인자가 `Db`이고, 드리즐 `PgTransaction`은 `PgDatabase`의 하위형이라 호출자가 tx를 그대로 넘겨도 컴파일·동작 모두 성립한다. 안에서 `db.transaction`을 열고, 호출자가 tx를 넘긴 경우 드리즐이 savepoint로 중첩한다.
- `loadAliasMap(db, institutionsById?)` — **D5(C7)로 닫힘**(채택, 하위 호환). movement·query2·snapshot이 기관 맵을 이미 들고 있어 두 번 읽지 않게 하는 선택 인자다. 1인자 호출(`loadAliasMap(db)`)도 동작 동일 — T6은 1인자로 부른다.
- 주간 s2 훅은 `rebuildPaperInstitutions` 직접 호출이 아니라 **`applySeedAliases`**(끝에 재구축 포함) — **D5·D9로 닫힘**(채택). §12 "재수확이 raw를 바꿔 링크가 사라짐 → 새 raw는 pending으로 들어와 다음 승격 회차가 잡는다"는 **인입 없이는 성립하지 않는다**. 씨앗 upsert가 매주 반복돼도 name·parent·merged만 멱등 재기록(§4 — 프로필 마커 무접촉)이라 부작용 없음.
- 추가 수출 6개 — **D5(C9)로 닫힘**(채택). `loadInstitutionsById`·`resolveMerged`·`aliasKey`(rebuild.ts) · `resolveInstitutionId`·`TrajectoryCell`(trajectory.ts) · `SeedApplyResult`(seed.ts). 전부 위 **Interfaces Produces에 정식 등재**했고, 표의 기존 이름·시그니처는 하나도 바꾸지 않았다. `aliasKey`는 T4(`rawOccurrences`)·T6(lens-queries)이 import하는 **원장 키 규칙 한 벌**이다(D22 — T4의 SQL `btrim`은 "ASCII 공백만"이라는 한계를 도크에 적는 선택지로 허용).
- `tests/institutions/fixture.ts`는 T3 산출이자 **T4 픽스처의 원본** — **D17·D22로 닫힘**. T4 `tests/verify/institution-fixture.ts`가 재수출·확장(`seedPendingRaw`·`seedAffiliatedPaper`)하므로 T3는 다섯 헬퍼의 시그니처를 바꾸지 않는다.
- `src/institutions/slug.ts`는 **T3가 만들지 않는다** — **D1로 닫힘**. slug 생성(`institutionSlugBase`·`pickInstitutionSlug`)과 기관 INSERT(소비처 T4 apply·T5 API가 tx 안에서 `pickInstitutionSlug` 뒤 직접 — `createInstitution`·`canParent`는 없는 심볼)·계층 가드(`resolveHierarchy`, D2)는 전부 T4 소유다. T3의 어떤 단계도 `institutions.slug`를 UPDATE 하지 않는다(T7 검문 ②의 "slug 불변" grep이 이것을 핀 — D17).
- `profile_snapshot`·`profile_snapshot_at_refresh`는 **T3가 쓰지 않는다** — **D13으로 닫힘**. 씨앗 upsert의 set 절은 name·parent·merged만이고(Step 5·그 테스트 넷째 케이스가 프로필 마커 무접촉을 핀), `computeInstitutionSnapshot`은 값만 돌려준다(저장은 T4 apply의 가드 UPDATE 한 곳). 화면·프롬프트가 보는 "마지막 갱신 이후 달라진 것"은 T6이 라이브 계산으로 만든다(D19).
- `applySeedAliases`는 rule 판정에 `institution_alias_revisions` 행을 **남기지 않는다** — **D6으로 닫힘**(채택). rule 판정의 증거는 `aliases.source='rule'`·`decided_at`이고, 원장은 결정이 **바뀔 때**의 기록이다(§3.3 action 어휘 promote·reassign·revert·skip에 "초기 규칙 판정" 자리가 없다). actor enum의 `rule` 값은 어휘 보존용이며 생산자가 없다는 사실을 T1 schema 주석이 기록한다. T2 D7(matchSeed는 mergedInto 미해소)과 정합: rule alias는 씨앗 slug의 id를 그대로 들고, 흡수처 접힘은 `loadAliasMap`이 한다(Step 4 둘째 케이스가 그 사실을 핀).
- `package.json` `institutions:seed` 한 줄은 Edit 삽입만·`git add` 금지, **T3 뒤 코디네이터가 `src/app/terms.ts` 한 줄과 함께 한 번에 커밋** — **D24로 닫힘**.


---


### Task 4: V 계약 확장(outcome +promoted 6자리·요약 키 vPromoted) + 기관 검증기 5조각 + 팩토리 등록 (K)

**스펙 절**: §5.1(조립)·§5.2(select 3버킷)·§5.3(프롬프트)·§5.4(파서)·§5.5(apply·어휘 확장)·§5.6(수렴·재시도) · §3.1(slug 충돌 -N·깊이≤2·순환 금지) · §10 "검증기 계약" 테스트 항목 전부.

**제약**: `claude -p`·codex 실행 금지 · 실DB 쓰기 금지(PGlite `createTestDb`만 — 0047은 T1이 생성해 `drizzle/`에 있으므로 자동 적용) · 실 네트워크 금지(httpCheck는 항상 스텁) · 타 세션 미커밋 파일 무접촉(COMMON 목록) · 선행 T1~T3 커밋 위에서 시작(`npx tsc --noEmit -p .` 0 **그리고** `grep -n "INSTITUTION_VERIFY_MAX_ATTEMPTS" src/db/schema.ts` 1건(D21 — T1 상수 묶음)이 출발 조건 · 0건이면 착수 전 코디네이터에 보고, 리터럴 재선언 금지).

**커밋 규율(D26 — 아래 모든 "커밋" 단계에 공통)**: `git add <경로 열거>`(디렉터리 통째 금지) → 메시지 파일을 Bash 히어독으로 만들고(`cat > "$TMP/t4-msg.txt" <<'EOF'` — PowerShell `Set-Content`는 BOM을 남기므로 금지) `git commit -F "$TMP/t4-msg.txt"`. 메시지 = 제목 1줄 + 빈 줄 + `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`. 각 커밋 단계는 제목만 적는다 — 트레일러는 전부 이 규율.

**Files:**
- Modify: `src/verify/verifier.ts:55-57`(VerifyOutcomeKind +promoted)·`:50-53`(도크)·`:28-30`(import)·`:143-146`(VERIFIER_FACTORIES 셋째) · `src/verify/run-verify.ts:72-95`(PassVTally.vPromoted·emptyPassVTally)·`:99-103`(OUTCOME_KEY)·`:125-133`(passVDoneLine)·`:147-151`(라벨 Record) · `src/ops/job-runs.ts:73-74`(NoteRunSummary vPromoted)·`:167-169`(pick)
- Create: `src/institutions/slug.ts`(D1) · `src/institutions/hierarchy-guards.ts`(D2 — `verify/` 아래가 아니라 `institutions/`: T5 API도 쓴다) · `src/verify/institution/select.ts` · `src/verify/institution/prompt.ts` · `src/verify/institution/parse.ts` · `src/verify/institution/apply.ts` · `src/verify/institution/factory.ts`
- Test Modify: `tests/verify/run-verify.test.ts:130-135`(tally 리터럴)·`:229-236`(팩토리 길이 2→3)·`:240-246`(키 목록)·`:264-282`(passVDoneLine t9·승격 칸)·`:284-` (passVTargetLine 승격 라벨) · `tests/ops/job-runs.test.ts:117-129`(트립와이어 vPromoted) · `tests/verify/author-factory.test.ts:22-23`(등록 목록 3)
- Test Create: `tests/institutions/slug.test.ts` · `tests/institutions/hierarchy-guards.test.ts` · `tests/verify/institution-fixture.ts`(공용 시드 — .test 아님 · T3 `tests/institutions/fixture.ts` 재수출+확장, D22) · `tests/verify/institution-select.test.ts` · `tests/verify/institution-parse.test.ts` · `tests/verify/institution-prompt.test.ts` · `tests/verify/institution-apply.test.ts` · `tests/verify/institution-factory.test.ts`

**Interfaces:**
- Consumes(T1 `@/db/schema`): `institutions`(id·slug·name·parentId·mergedIntoId·links·profileCheckedAt·verifyAttempts·profileRefreshRequestedAt·profileSnapshot·profileSnapshotAtRefresh) · `institutionAliases`(raw·institutionId·source·verifyAttempts·decidedAt·layer) · `institutionAliasRevisions`(raw·action·beforeId·afterId·reason·evidence·actor) · `paperInstitutions`(paperId·institutionId·via·authorCount) · `INSTITUTION_ENTITY_MIN_PAPERS`·`INSTITUTION_PROMOTE_BATCH`·`INSTITUTION_MAX_DEPTH`·**`INSTITUTION_VERIFY_MAX_ATTEMPTS`(= 3, D21 — select·T6가 같은 원천을 import)**·`INSTITUTION_LINK_KINDS`·`SECTION_KEYS` · 타입 `InstitutionLink`·`InstitutionProfileSnapshot`·`InstitutionAliasLayer` · `EntityKind`에 `"institution"`(entity_sections enum) · `@/notes/prompts`의 `PASS_D_SECTION_LABELS.institution`(= `INSTITUTION_SECTION_LABEL`).
- Consumes(T3): `rebuildPaperInstitutions(db: Db)`(`@/institutions/rebuild` — D5: Tx 별칭 없음, apply는 `db.transaction`의 `tx`를 그대로 넘긴다 — drizzle `PgTransaction ⊂ PgDatabase`) · `computeInstitutionSnapshot(db, id)`·`diffInstitutionSnapshots(base, now)`·`formatInstitutionDiff(d)`(`@/institutions/snapshot`) · `institutionTrajectory(db, id)`(`@/institutions/trajectory`) · `institutionMovements(db)`·`InstitutionMove`(`@/institutions/movement`) · 테스트 시드 `tests/institutions/fixture.ts`의 `seedInstitution(db, slug, {name?, parentId?, mergedIntoId?}): Promise<string>`·`seedAlias`·`seedPaper(db, {title, date?, org?}): Promise<string>`·`seedAuthorRow(db, slug, {name?, currentAffiliation?}): Promise<string>`·`linkAuthor(db, paperId, authorId, position, affiliation)`(D22 — T4 픽스처가 재수출·확장).
- Consumes(기존): `@/notes/types`의 `extractJson`·`parseLinks<K>(v, kinds)`(**이미 kind 어휘 매개변수화됨** — `src/notes/types.ts:248-251`, 저자 T3에서 일반화. 추가 변경 없음)·`toPassDSection`(`:206`) · `@/classify/section-write`의 `applySectionProposals(tx: Db, {kind, id}, proposals, {reviewedPaperIds, version, sourcePaperId})`·`SectionProposals` · `@/classify/entity-description`의 `loadEntitySections` · `@/verify/verifier`의 `VerifierDeps.httpCheck`(러너 `closeVerifierDeps`가 `defaultHttpCheck`로 항상 닫는다 — `src/verify/run-verify.ts:56-61` 확인, **T4 변경 없음**).
- Produces(T5·T6·T7이 쓴다 — **최종 시그니처**, D1·D2·D3·D4·D18·D21 반영):
```ts
// src/institutions/slug.ts  (D1 — apply·T5 API 한 원천. T3는 만들지 않는다)
export function institutionSlugBase(name: string): string;                              // kebab(lower·비영숫자 연속→'-'·양끝 trim) · 빈 base → "institution"
export function pickInstitutionSlug(name: string, taken: ReadonlySet<string>): string;   // base → base-2 → base-3 … (스펙 §3.1 "-N")
// src/institutions/hierarchy-guards.ts  (D2 — apply는 강등(null + 사유), T5 API PATCH aliases newInstitution·재지정은 demoted.length > 0이면 409 DEPTH_EXCEEDED_ERROR)
export type HierarchyNode = { parentId: string | null; mergedIntoId: string | null };
export type HierarchyDemotion = { field: "parent" | "mergedInto"; reason: "unknown" | "depth" | "cycle" };
export type HierarchyInput = { parentId: string | null; mergedIntoId: string | null };
export type HierarchyResult = HierarchyInput & { demoted: HierarchyDemotion[] };
export function chainDepth(nodes: ReadonlyMap<string, HierarchyNode>, id: string): number;   // 자기 포함 노드 수 · 순환이면 Infinity
export function resolveHierarchy(nodes: ReadonlyMap<string, HierarchyNode>, selfId: string | null, input: HierarchyInput): HierarchyResult;
export function demotionLabel(d: HierarchyDemotion, names: HierarchyInput): string;     // 사람 문구 1벌 — "parent 깊이 초과(deepmind)"·"mergedInto 체인(brain은 이미 흡수됨)" (apply reason·T5 오류 detail)
// src/verify/institution/select.ts  (INSTITUTION_VERIFY_MAX_ATTEMPTS는 여기 선언하지 않는다 — D21: @/db/schema에서 import)
export type InstitutionTarget =
  | { mode: "promote"; batchId: string; raws: string[] }
  | { mode: "initial" | "refresh"; institutionId: string; slug: string; libraryPaperCount: number };
export type PromoteTarget = Extract<InstitutionTarget, { mode: "promote" }>;
export type ProfileTarget = Extract<InstitutionTarget, { mode: "initial" | "refresh" }>;
export function promoteBatchId(raws: readonly string[]): string;                    // "promote-" + sha1(raws.join("\n")) 앞 8자
export async function selectInstitutionTargets(db: Db, limit: number): Promise<VerifierSelection<InstitutionTarget>>;
export async function countInstitutionVerifyTargets(db: Db): Promise<{ promote: number; profile: number }>; // D4: promote = pending **표기 수**(묶음 수 아님 — T7 카드 hint가 ceil(promote / INSTITUTION_PROMOTE_BATCH)로 호출 수를 말한다) · profile = 버킷 2·3 기관 수
// src/verify/institution/parse.ts  (D3 — ctx 유니온·dropped·links | null)
export const INSTITUTION_DECISION_ACTIONS = ["existing", "new", "skip"] as const;
export type InstitutionDecision = { raw: string; action: "existing" | "new" | "skip"; slug: string | null; name: string | null; parent: string | null; mergedInto: string | null; reason: string };
export type InstitutionVerdict =
  | { mode: "promote"; decisions: InstitutionDecision[]; dropped: number }
  | { mode: "initial" | "refresh"; sections: SectionProposals; links: InstitutionLink[] | null; changes: string[] };
export type PromoteVerdict = Extract<InstitutionVerdict, { mode: "promote" }>;
export type ProfileVerdict = Extract<InstitutionVerdict, { mode: "initial" | "refresh" }>;
export type ParseInstitutionVerdictCtx = { mode: "promote"; raws: readonly string[] } | { mode: "initial" | "refresh" };
export function parseInstitutionVerdict(raw: string, ctx: ParseInstitutionVerdictCtx): InstitutionVerdict | null;
// src/verify/institution/prompt.ts
export const INSTITUTION_PROFILE_VERSION = "ip1";
export const INSTITUTION_LIST_CAP = 200;
export async function rawOccurrences(db: Db, raws: readonly string[]): Promise<Map<string, { papers: number; authors: number }>>; // SQL btrim 일치 — ASCII 공백만(D22 한계, 도크에 기록)
export async function buildInstitutionPrompt(db: Db, target: InstitutionTarget): Promise<string>;
// src/verify/institution/apply.ts  (D13·D19 — profile_snapshot·profile_snapshot_at_refresh의 유일한 생산자. 둘 다 감사값 — 화면·프롬프트는 라이브 계산)
export type InstitutionApplyDeps = { httpCheck: (url: string) => Promise<boolean> };
export type InstitutionApplyResult = VerifyOutcome & { mode: InstitutionVerdict["mode"]; existing: number; created: number; skipped: number; demoted: number; requeued: number; omitted: number; dropped: number; links: number; droppedLinks: number; skippedLocked: number; changes: number };
export async function applyInstitutionVerdict(db: Db, target: InstitutionTarget, verdict: InstitutionVerdict, deps: InstitutionApplyDeps): Promise<InstitutionApplyResult>;
export async function noteInstitutionAttempt(db: Db, target: InstitutionTarget): Promise<void>;
// src/verify/institution/factory.ts
export type InstitutionVerifier = { name: string; allowedTools: readonly string[] | undefined; select; buildPrompt; parse(raw: string): InstitutionVerdict | null; apply; applyAutoApprove; applyAutoReject; targetLabel; cardCount; resultLogParts(r: InstitutionApplyResult): string[]; targetNote; noteAttempt };
export function createInstitutionVerifier(deps: VerifierDeps): InstitutionVerifier;     // name "institution" · allowedTools ["WebSearch"]
// resultLogParts(D18): promote = 스펙 3칸 `기존 n·신규 n·기관 아님 n` 고정 + `강등 n·재질문 n·누락 n·폐기 n`은 각각 >0일 때만(관례) · profile = `<mode>` + links/죽은 링크/잠김/changes >0일 때만
// 커널
VerifyOutcomeKind += "promoted" · PassVTally.vPromoted · OUTCOME_KEY.promoted = "vPromoted" · passVDoneLine "·승격 N"(>0) · passVTargetLine 라벨 "승격" · NoteRunSummary.vPromoted · pick("vPromoted", "기관 승격") · VERIFIER_FACTORIES = [benchmark, author, institution]
```

**tsc 6자리(저자 §4.6 동형 — 파일별 3단계(Step 2·3·4)로 나눠 각 단계의 빨강→초록을 보고에 기록)**: Step 2(`verifier.ts` 어휘만) 뒤 tsc 빨강 = ① `run-verify.ts:99-103` OUTCOME_KEY satisfies ② `:147-151` 라벨 Record. Step 3(`run-verify.ts`)에서 ①에 `vPromoted`를 넣으면 ③ `PassVTally`(keyof) ④ `emptyPassVTally`가 빨강 → 같은 단계에서 채워 tsc 0 · ⑤ `passVDoneLine`은 관례 자리(테스트만 잡는다). Step 4(`job-runs.ts`)는 `pick("vPromoted", …)`를 먼저 넣으면 ⑥ `SummarizableKey`(keyof NoteRunSummary)가 빨강 → `NoteRunSummary.vPromoted`를 채워 초록. `...vTally` 전개(note-run.ts:467·run-verify.test.ts satisfies)는 전개 프로퍼티라 과잉 검사가 없다 — 이 자리는 트립와이어 테스트(`tests/ops/job-runs.test.ts`)가 잡는다.

---

- [ ] **Step 1: 커널 어휘 실패 테스트 — `tests/verify/run-verify.test.ts` 의식적 갱신 4자리 + `tests/ops/job-runs.test.ts` 1자리**

`tests/verify/run-verify.test.ts:130-135`의 `toEqual` 리터럴 마지막 줄 뒤에 한 줄:
```ts
      vProfiled: 0, vCorrected: 0, vAmbiguous: 0, // 저자 검증기 칸(저자 스펙 §4.6) — 벤치마크 회차는 0
      vPromoted: 0, // 기관 검증기 칸(기관 스펙 §5.5) — 벤치마크 회차는 0
```
`:240-246` 요약 키 테스트 제목·정렬 목록:
```ts
  it("요약 키: … + 저자 3칸(vProfiled·vCorrected·vAmbiguous) + 기관 1칸(vPromoted) — satisfies 계약 갱신", () => {
    const tally = emptyPassVTally(3);
    expect(Object.keys(tally).sort()).toEqual([
      "doneV", "failedV", "targetsV",
      "vAmbiguous", "vAutoApproved", "vCorrected", "vCreated", "vFolded", "vListRejected",
      "vOriginPaper", "vProfiled", "vPromoted", "vRejected", "vUnparsed",
    ]);
```
(이하 `satisfies NoteRunSummary` 블록 무변 — `...tally` 전개가 새 키를 나른다.)

`:264-270` `t9` 리터럴에 `vPromoted: 0,` 추가(`vProfiled: 0, vCorrected: 0, vAmbiguous: 0,` 뒤). `:279-282` 마지막 단언 뒤에:
```ts
    // 기관 1칸(기관 스펙 §5.5) — 같은 관례(>0일 때만). 순서: 파싱실패 → 프로필 → 교정 → 모호 → 승격.
    expect(passVDoneLine({ ...t9, vUnparsed: 0, vPromoted: 2 }))
      .toBe("검증 9종: 생성 2·접힘 1·원논문 1·거절 1·어휘 1·명부 1·실패 1·승격 2");
    expect(passVDoneLine({ ...t9, vProfiled: 1, vPromoted: 2 }))
      .toBe("검증 9종: 생성 2·접힘 1·원논문 1·거절 1·어휘 1·명부 1·실패 1·파싱실패 1·프로필 1·승격 2");
```
passVTargetLine 저자 라벨 테스트(`:284-`) 뒤에 1건:
```ts
  it("passVTargetLine — 기관 outcome promoted 라벨 '승격'(단위 = 묶음 1 · slug 자리는 batchId)", () => {
    expect(passVTargetLine("institution/promote-abcd1234", { outcome: "promoted", slug: "promote-abcd1234", cards: 20 }, ["기존 3", "신규 2", "기관 아님 1"]))
      .toBe("완료(Pass V) institution/promote-abcd1234 → 승격(promote-abcd1234) — 카드 20장·기존 3·신규 2·기관 아님 1");
  });
```
`tests/ops/job-runs.test.ts:127-128` 단언 뒤에:
```ts
    // 기관 검증기 칸(기관 스펙 §5.5): 라벨은 "기관 승격" — judge 잡의 `promoted`("승격")와 키·라벨이 갈린다(pick("promoted") 무변).
    expect(summarizeRun({ pass: "v", targetsV: 2, doneV: 2, vPromoted: 2 })).toBe("Pass V 2 · 기관 승격 2");
    expect(summarizeRun({ promoted: 1 })).toBe("승격 1");
```
실행 `npx vitest run tests/verify/run-verify.test.ts tests/ops/job-runs.test.ts` → 기대: 요약 키·passVDoneLine·passVTargetLine(tsc: `"promoted"` 어휘 밖)·job-runs 4건 빨강.

- [ ] **Step 2: 커널 어휘 — `src/verify/verifier.ts`(어휘만 · tsc 빨강 확인)**

`src/verify/verifier.ts:55-57` 현재:
```ts
export type VerifyOutcomeKind =
  | "created" | "folded" | "originPaper" | "rejected" | "autoApproved" | "autoRejected" | "failed"
  | "profiled" | "corrected" | "ambiguous";
```
→
```ts
export type VerifyOutcomeKind =
  | "created" | "folded" | "originPaper" | "rejected" | "autoApproved" | "autoRejected" | "failed"
  | "profiled" | "corrected" | "ambiguous"
  | "promoted"; // 기관(기관 스펙 §5.5) — 승격 묶음 1 = 호출 1 = 착지 1 → vPromoted. 프로필은 profiled(vProfiled 공용 — ref `institution/<slug>`)
```
`:50-53` 도크 끝(`어휘 확장의 tsc 자리: run-verify.ts OUTCOME_KEY(satisfies)·passVTargetLine 라벨 Record.` 앞)에 문장 추가: `기관 검증기(기관 스펙 §5.5): promoted→vPromoted(승격 묶음 단위 — 묶음 20 = 호출 1) · 프로필은 profiled→vProfiled 공용(로그 ref institution/<slug>가 kind를 말한다).`
`:28-30` import와 `:143-146` 등록은 **Step 19에서**(팩토리가 아직 없다 — tsc 빨강 방지). 이 단계는 어휘만.

실행 `npx tsc --noEmit -p .` → **빨강 2자리** 기대: ① `run-verify.ts:99-103` OUTCOME_KEY `satisfies Record<Exclude<VerifyOutcomeKind,"failed">, …>`(`promoted` 키 누락) ② `:147-151` 라벨 Record(`promoted` 누락). 보고에 실측 자리를 기록. 커밋 없음(빨강 상태).

- [ ] **Step 3: 커널 집계·로그 — `src/verify/run-verify.ts`(tsc 빨강→초록 · run-verify 테스트 초록)**

`:99-103` 현재 `profiled: "vProfiled", corrected: "vCorrected", ambiguous: "vAmbiguous", // 저자(저자 스펙 §4.6)` 뒤에 한 줄:
```ts
const OUTCOME_KEY = {
  created: "vCreated", folded: "vFolded", originPaper: "vOriginPaper",
  rejected: "vRejected", autoApproved: "vAutoApproved", autoRejected: "vListRejected",
  profiled: "vProfiled", corrected: "vCorrected", ambiguous: "vAmbiguous", // 저자(저자 스펙 §4.6)
  promoted: "vPromoted", // 기관(기관 스펙 §5.5)
} as const satisfies Record<Exclude<VerifyOutcomeKind, "failed">, keyof PassVTally>;
```
이 줄만 넣고 `npx tsc --noEmit -p .` → ①은 `keyof PassVTally`에 `vPromoted`가 없어 **여전히 빨강**(③ 자리) — 실측 기록. 이어서:
`:72-95` — `PassVTally`의 `vAmbiguous: number;` 뒤 `vPromoted: number;` · `emptyPassVTally`의 `vProfiled: 0, vCorrected: 0, vAmbiguous: 0,` → `vProfiled: 0, vCorrected: 0, vAmbiguous: 0, vPromoted: 0,`(④) · 도크(`:68-70`)의 `vUnparsed는 공용 유지(단위 동일 — 로그 ref가 kind를 말한다).` 뒤에 `기관 1칸(vPromoted — 기관 스펙 §5.5, 단위 승격 묶음)도 같은 규율.` 추가.
`:125-133` passVDoneLine — `if (t.vAmbiguous > 0) line += `·모호 ${t.vAmbiguous}`;` 뒤에 `if (t.vPromoted > 0) line += `·승격 ${t.vPromoted}`;`(⑤ — 테스트가 잡는 자리).
`:147-151` 라벨 Record — `profiled: "프로필", corrected: "교정", ambiguous: "모호", // 저자(저자 스펙 §4.6) — kind는 ref가 말한다` 뒤에 `promoted: "승격", // 기관(기관 스펙 §5.5) — slug 자리는 batchId`(②).

실행 `npx tsc --noEmit -p .` 0 → `npx vitest run tests/verify/run-verify.test.ts` 초록(요약 키·passVDoneLine·passVTargetLine·등록 핀은 Step 18까지 2 유지). `npx vitest run tests/ops/job-runs.test.ts`는 아직 빨강(트립와이어 "기관 승격 2" — 다음 단계). 커밋 없음.

- [ ] **Step 4: 요약 키 — `src/ops/job-runs.ts`(tsc 빨강→초록 · 트립와이어 초록 · 커밋)**

`:167-169` 현재 `pick("vAmbiguous", "저자 모호");` 뒤에 **먼저** 한 줄:
```ts
  pick("vPromoted", "기관 승격"); // 기관 검증기(기관 스펙 §5.5) — judge의 pick("promoted","승격")(:147)과 키·라벨 분리
```
`npx tsc --noEmit -p .` → **빨강 1자리**(⑥ `SummarizableKey = keyof NoteRunSummary | …`에 `"vPromoted"` 없음 — `:108-113`). 실측 기록. 이어서 `:73-74` `vProfiled: number; vCorrected: number; vAmbiguous: number;` 뒤:
```ts
  /** 기관 검증기 칸(기관 스펙 §5.5) — 승격 묶음 단위. 프로필은 vProfiled 공용. */
  vPromoted: number;
```
`npx tsc --noEmit -p .` 0 → `npx vitest run tests/verify tests/ops` 초록(등록 핀 2 제외 — Step 18). 보고에 "tsc가 잡은 자리"(①②③④⑥ — 단계별)와 "테스트만 잡은 자리"(⑤·트립와이어)를 실측 기록.
커밋(D26 규율): `git add src/verify/verifier.ts src/verify/run-verify.ts src/ops/job-runs.ts tests/verify/run-verify.test.ts tests/ops/job-runs.test.ts` → `git commit -F "$TMP/t4-msg.txt"` — 제목 `feat: T4 — V 어휘 +promoted·요약 키 vPromoted·passVDoneLine 승격 칸 (§5.5)`.

- [ ] **Step 5: slug 순수 함수 — 실패 테스트** `tests/institutions/slug.test.ts`(D1 — T4가 만든다)
```ts
// 기관 slug(기관 스펙 §3.1) — kebab(name)·충돌 -N. 저자(authorSlug — ingest/authors.ts:13)와 kebab 규칙은 같고 충돌 접미만 다르다(-<id8> vs -N).
import { describe, it, expect } from "vitest";
import { institutionSlugBase, pickInstitutionSlug } from "@/institutions/slug";

describe("institutionSlugBase", () => {
  it("kebab: 소문자·비영숫자 연속→'-'·양끝 trim · 빈 base는 'institution'", () => {
    expect(institutionSlugBase("Google DeepMind")).toBe("google-deepmind");
    expect(institutionSlugBase("Allen Institute for AI (AI2)")).toBe("allen-institute-for-ai-ai2");
    expect(institutionSlugBase("  Meta AI  ")).toBe("meta-ai");
    expect(institutionSlugBase("한국과학기술원")).toBe("institution");
  });
});
describe("pickInstitutionSlug — 충돌 -N(스펙 §3.1)", () => {
  it("점유 없으면 base · 점유면 -2 · -2도 점유면 -3(순서 결정론)", () => {
    expect(pickInstitutionSlug("Meta AI", new Set())).toBe("meta-ai");
    expect(pickInstitutionSlug("Meta AI", new Set(["meta-ai"]))).toBe("meta-ai-2");
    expect(pickInstitutionSlug("Meta AI", new Set(["meta-ai", "meta-ai-2"]))).toBe("meta-ai-3");
    expect(pickInstitutionSlug("Meta AI", new Set(["meta-ai-2"]))).toBe("meta-ai"); // 빈 자리는 base 우선
  });
});
```
`npx vitest run tests/institutions/slug.test.ts` → 모듈 없음 빨강.

- [ ] **Step 6: slug 구현** `src/institutions/slug.ts`
```ts
/**
 * 기관 slug(기관 스펙 §3.1) — kebab(name)·충돌 -N·생성 후 불변. 순수 함수: 점유 집합은 호출자가 넘긴다
 * (승격 apply·T5 aliases PATCH의 새 기관 INSERT가 **한 원천**을 쓴다 — slug 규칙 두 벌 금지). kebab 규칙은
 * authorSlug(src/ingest/authors.ts:13 — lower·비영숫자→'-'·양끝 trim)와 같고, 충돌 접미만 스펙대로 -2·-3…이다
 * (저자는 -<id8> — 백필 0045의 row_number -N 관례를 기관은 신규 행에도 그대로 쓴다: 사람이 읽는 URL이라 짧은 편이 낫다).
 */
export function institutionSlugBase(name: string): string {
  const base = name.normalize("NFC").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return base === "" ? "institution" : base;
}

export function pickInstitutionSlug(name: string, taken: ReadonlySet<string>): string {
  const base = institutionSlugBase(name);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const s = `${base}-${n}`;
    if (!taken.has(s)) return s;
  }
}
```
초록 → 커밋(D26 규율): `git add src/institutions/slug.ts tests/institutions/slug.test.ts` → `git commit -F "$TMP/t4-msg.txt"` — 제목 `feat: T4 — 기관 slug 순수 함수(kebab·충돌 -N — apply·API 한 원천) (§3.1)`.

- [ ] **Step 7: 계층 가드 — 실패 테스트** `tests/institutions/hierarchy-guards.test.ts`(D2 — 모듈은 `src/institutions/`, T5 API가 같은 술어를 쓴다)
```ts
// parent·merged_into 가드(기관 스펙 §3.1·§5.5) — 깊이 ≤ INSTITUTION_MAX_DEPTH(2)·순환 금지·미지 강등. 순수(Map 입력).
// demoted는 구조체 {field, reason}(D2) — apply는 demotionLabel로 사유 문구를 원장 reason에 잇고, T5 API는 length>0이면 409.
import { describe, it, expect } from "vitest";
import { INSTITUTION_MAX_DEPTH } from "@/db/schema";
import { chainDepth, demotionLabel, resolveHierarchy, type HierarchyNode } from "@/institutions/hierarchy-guards";

const nodes = new Map<string, HierarchyNode>([
  ["google", { parentId: null, mergedIntoId: null }],
  ["deepmind", { parentId: "google", mergedIntoId: null }],       // 깊이 2(자기+상위)
  ["brain", { parentId: null, mergedIntoId: "deepmind" }],         // 흡수됨
  ["meta", { parentId: null, mergedIntoId: null }],
]);

describe("chainDepth", () => {
  it("자기 포함 노드 수 · 순환은 Infinity", () => {
    expect(INSTITUTION_MAX_DEPTH).toBe(2);
    expect(chainDepth(nodes, "google")).toBe(1);
    expect(chainDepth(nodes, "deepmind")).toBe(2);
    const cyc = new Map<string, HierarchyNode>([["a", { parentId: "b", mergedIntoId: null }], ["b", { parentId: "a", mergedIntoId: null }]]);
    expect(chainDepth(cyc, "a")).toBe(Infinity);
  });
});
describe("resolveHierarchy — 새 기관(selfId null)", () => {
  it("존재하는 1단 상위·미흡수 흡수처는 통과", () => {
    expect(resolveHierarchy(nodes, null, { parentId: "google", mergedIntoId: null })).toEqual({ parentId: "google", mergedIntoId: null, demoted: [] });
    expect(resolveHierarchy(nodes, null, { parentId: null, mergedIntoId: "meta" })).toEqual({ parentId: null, mergedIntoId: "meta", demoted: [] });
  });
  it("미지 parent → null + unknown · 상위가 이미 2단(deepmind)이면 depth → null", () => {
    expect(resolveHierarchy(nodes, null, { parentId: "nope", mergedIntoId: null })).toEqual({ parentId: null, mergedIntoId: null, demoted: [{ field: "parent", reason: "unknown" }] });
    expect(resolveHierarchy(nodes, null, { parentId: "deepmind", mergedIntoId: null })).toEqual({ parentId: null, mergedIntoId: null, demoted: [{ field: "parent", reason: "depth" }] });
  });
  it("흡수처가 이미 흡수된 기관(brain)이면 체인 금지(depth) → null · 미지 흡수처(unknown) → null · 둘 다 틀리면 demoted 2건(parent 먼저)", () => {
    expect(resolveHierarchy(nodes, null, { parentId: null, mergedIntoId: "brain" })).toEqual({ parentId: null, mergedIntoId: null, demoted: [{ field: "mergedInto", reason: "depth" }] });
    expect(resolveHierarchy(nodes, null, { parentId: null, mergedIntoId: "nope" })).toEqual({ parentId: null, mergedIntoId: null, demoted: [{ field: "mergedInto", reason: "unknown" }] });
    expect(resolveHierarchy(nodes, null, { parentId: "nope", mergedIntoId: "nada" }).demoted).toEqual([{ field: "parent", reason: "unknown" }, { field: "mergedInto", reason: "unknown" }]);
  });
});
describe("resolveHierarchy — 기존 기관(selfId 있음 — T5 재지정 가드용)", () => {
  it("자기 자신(cycle)·순환(상위의 상위가 나 — cycle)·하위 조직 보유 상태의 상위 지정(depth)은 거부(null)", () => {
    expect(resolveHierarchy(nodes, "google", { parentId: "google", mergedIntoId: null })).toMatchObject({ parentId: null, demoted: [{ field: "parent", reason: "cycle" }] });
    expect(resolveHierarchy(nodes, "google", { parentId: "deepmind", mergedIntoId: null })).toMatchObject({ parentId: null, demoted: [{ field: "parent", reason: "cycle" }] });
    // google은 deepmind의 상위 — 여기에 meta를 상위로 붙이면 deepmind 체인이 3 → 거부.
    expect(resolveHierarchy(nodes, "google", { parentId: "meta", mergedIntoId: null })).toMatchObject({ parentId: null, demoted: [{ field: "parent", reason: "depth" }] });
    expect(resolveHierarchy(nodes, "meta", { parentId: null, mergedIntoId: "meta" })).toMatchObject({ mergedIntoId: null, demoted: [{ field: "mergedInto", reason: "cycle" }] });
  });
});
describe("demotionLabel — 사람 문구 1벌(apply 원장 reason·T5 409 detail)", () => {
  it("field·reason별 고정 문구 + names의 slug/id", () => {
    const names = { parentId: "deepmind", mergedIntoId: "brain" };
    expect(demotionLabel({ field: "parent", reason: "unknown" }, names)).toBe("parent 미지 slug 강등: deepmind");
    expect(demotionLabel({ field: "parent", reason: "depth" }, names)).toBe("parent 깊이 초과(deepmind)");
    expect(demotionLabel({ field: "parent", reason: "cycle" }, names)).toBe("parent 순환(deepmind)");
    expect(demotionLabel({ field: "mergedInto", reason: "unknown" }, names)).toBe("mergedInto 미지 slug 강등: brain");
    expect(demotionLabel({ field: "mergedInto", reason: "depth" }, names)).toBe("mergedInto 체인(brain은 이미 흡수됨)");
    expect(demotionLabel({ field: "mergedInto", reason: "cycle" }, names)).toBe("mergedInto 순환(brain)");
  });
});
```
`npx vitest run tests/institutions/hierarchy-guards.test.ts` → 모듈 없음 빨강.

- [ ] **Step 8: 계층 가드 구현** `src/institutions/hierarchy-guards.ts`(D2 경로)
```ts
/**
 * parent·merged_into 가드(기관 스펙 §3.1 "깊이 ≤ 2·순환 금지는 apply·API 가드가 강제" · §5.5 "미지 slug면 null로
 * 강등하고 reason에 기록"). 순수 — 노드 맵(id → parent/merged)은 호출자가 한 번 읽어 넘긴다. 승격 apply(actor llm —
 * 강등 + demotionLabel을 원장 reason에)와 T5 aliases PATCH(actor user — demoted.length > 0이면 **409** DEPTH_EXCEEDED_ERROR,
 * 문구는 T5 소유)가 **같은 술어**를 쓴다(저자 identity-guards.ts 관례: K 안 2벌 금지). 그래서 `verify/` 아래가 아니라
 * `src/institutions/`에 산다(D2 — API가 검증기 디렉터리를 import하지 않는다).
 * 규칙: parent는 존재(unknown)·자기 아님·순환 없음(cycle)·`chainDepth(parent)+1 ≤ INSTITUTION_MAX_DEPTH`·자기에게 하위가 있으면
 * 불가(하위 체인이 3이 된다 — depth). mergedInto는 존재(unknown)·자기 아님(cycle)·**흡수처가 흡수되지 않음**(체인 금지 — 재구축·궤적이
 * 1단만 접는다 — depth). demoted는 구조체 3어휘(D2) — 사람 문구는 demotionLabel 한 벌.
 */
import { INSTITUTION_MAX_DEPTH } from "@/db/schema";

export type HierarchyNode = { parentId: string | null; mergedIntoId: string | null };
export type HierarchyInput = { parentId: string | null; mergedIntoId: string | null };
export type HierarchyDemotion = { field: "parent" | "mergedInto"; reason: "unknown" | "depth" | "cycle" };
export type HierarchyResult = HierarchyInput & { demoted: HierarchyDemotion[] };

export function chainDepth(nodes: ReadonlyMap<string, HierarchyNode>, id: string): number {
  const seen = new Set<string>();
  let cur: string | null = id;
  let depth = 0;
  while (cur != null) {
    if (seen.has(cur)) return Infinity;
    seen.add(cur);
    depth++;
    cur = nodes.get(cur)?.parentId ?? null;
  }
  return depth;
}

function ancestors(nodes: ReadonlyMap<string, HierarchyNode>, id: string): Set<string> {
  const out = new Set<string>();
  let cur: string | null = nodes.get(id)?.parentId ?? null;
  while (cur != null && !out.has(cur)) { out.add(cur); cur = nodes.get(cur)?.parentId ?? null; }
  return out;
}

export function resolveHierarchy(
  nodes: ReadonlyMap<string, HierarchyNode>, selfId: string | null, input: HierarchyInput,
): HierarchyResult {
  const demoted: HierarchyDemotion[] = [];
  let { parentId, mergedIntoId } = input;
  const drop = (field: HierarchyDemotion["field"], reason: HierarchyDemotion["reason"]) => { demoted.push({ field, reason }); };
  if (parentId != null) {
    if (!nodes.has(parentId)) { drop("parent", "unknown"); parentId = null; }
    else if (parentId === selfId) { drop("parent", "cycle"); parentId = null; }                                   // 자기 자신 = 길이 1 순환
    else if (selfId != null && ancestors(nodes, parentId).has(selfId)) { drop("parent", "cycle"); parentId = null; }
    else if (chainDepth(nodes, parentId) + 1 > INSTITUTION_MAX_DEPTH) { drop("parent", "depth"); parentId = null; }
    else if (selfId != null && [...nodes.values()].some((n) => n.parentId === selfId)) { drop("parent", "depth"); parentId = null; } // 하위 조직 보유 — 하위 체인이 3
  }
  if (mergedIntoId != null) {
    const m = nodes.get(mergedIntoId);
    if (!m) { drop("mergedInto", "unknown"); mergedIntoId = null; }
    else if (mergedIntoId === selfId) { drop("mergedInto", "cycle"); mergedIntoId = null; }
    else if (m.mergedIntoId != null) { drop("mergedInto", "depth"); mergedIntoId = null; }                        // 흡수 체인 = 접힘 깊이 2
  }
  return { parentId, mergedIntoId, demoted };
}

/** 사람 문구 1벌 — names에는 호출자가 아는 이름(apply는 LLM이 준 slug, T5는 요청 slug)을 넘긴다(id를 찍지 않는다). */
export function demotionLabel(d: HierarchyDemotion, names: HierarchyInput): string {
  const who = (d.field === "parent" ? names.parentId : names.mergedIntoId) ?? "?";
  if (d.reason === "unknown") return `${d.field} 미지 slug 강등: ${who}`;
  if (d.reason === "cycle") return `${d.field} 순환(${who})`;
  return d.field === "parent" ? `parent 깊이 초과(${who})` : `mergedInto 체인(${who}은 이미 흡수됨)`;
}
```
초록 → 커밋(D26 규율): `git add src/institutions/hierarchy-guards.ts tests/institutions/hierarchy-guards.test.ts` → `git commit -F "$TMP/t4-msg.txt"` — 제목 `feat: T4 — 기관 parent/merged 계층 가드(깊이·순환·미지 강등 — apply·API 공용, src/institutions) (§3.1·§5.5)`.

- [ ] **Step 9: 공용 시드 픽스처** `tests/verify/institution-fixture.ts`(D22 — T3 `tests/institutions/fixture.ts`를 **재수출·확장**. 픽스처 1벌: 행 삽입 원시 함수는 T3 것을 부르고, 검증기 테스트에 필요한 조합만 여기서 만든다. 테스트 5파일이 같은 시드를 쓴다)
```ts
// 기관 검증기 테스트 공용 시드(기관 스펙 §5) — PGlite 실DB(0047 적용). T3 tests/institutions/fixture.ts를 재수출하고
// 검증기 테스트용 조합 3개를 더한다(D22 — 픽스처 1벌). author-fixture.ts 관례.
// seedLibraryInstitution은 paper_institutions를 **직접** 심는다(재구축을 부르지 않는 select·prompt·profile apply용).
// 승격 apply는 끝에 rebuildPaperInstitutions를 부르므로 원천 층(paper_authors.affiliation)은 seedAffiliatedPaper로 심는다.
import { eq } from "drizzle-orm";
import { institutionAliases, institutions, paperInstitutions, papers, type InstitutionAliasLayer } from "@/db/schema";
import type { TestDb } from "../helpers/db";
import { linkAuthor, seedAuthorRow, seedInstitution, seedPaper } from "../institutions/fixture";

export * from "../institutions/fixture"; // seedInstitution·seedAlias·seedPaper·seedAuthorRow·linkAuthor — T3 원시 시드 그대로

export type SeededInstitution = { id: string; slug: string; paperIds: string[] };

/** 기관 1곳(T3 seedInstitution) + 마커·links 등 나머지 열은 UPDATE 1문장(over) + 서재 논문 `papers`편(제목 `${slug}-p${k}` · 연도 2020+k ·
 *  k=0만 venue NeurIPS · via author_affiliation · authorCount 1 — paper_institutions 직접). */
export async function seedLibraryInstitution(
  db: TestDb, slug: string,
  opts: { name?: string; papers?: number; over?: Partial<typeof institutions.$inferInsert> } = {},
): Promise<SeededInstitution> {
  const n = opts.papers ?? 3;
  const { parentId, mergedIntoId, ...rest } = opts.over ?? {};
  const id = await seedInstitution(db, slug, { name: opts.name, parentId: parentId ?? null, mergedIntoId: mergedIntoId ?? null });
  if (Object.keys(rest).length > 0) await db.update(institutions).set(rest).where(eq(institutions.id, id));
  const paperIds: string[] = [];
  for (let k = 0; k < n; k++) {
    const paperId = await seedPaper(db, { title: `${slug}-p${k}`, date: `${2020 + k}-01-01` });
    if (k === 0) await db.update(papers).set({ venue: "NeurIPS" }).where(eq(papers.id, paperId)); // T3 seedPaper는 venue를 받지 않는다 — UPDATE 1문장
    await db.insert(paperInstitutions).values({ paperId, institutionId: id, via: "author_affiliation", authorCount: 1 });
    paperIds.push(paperId);
  }
  return { id, slug, paperIds: paperIds.sort() };
}

/** pending 표기 1건(원장 행) — 승격 버킷 재료. T3 seedAlias는 verify_attempts를 받지 않아 직접 INSERT(decided_at null). */
export async function seedPendingRaw(
  db: TestDb, raw: string,
  opts: { layer?: InstitutionAliasLayer; attempts?: number; over?: Partial<typeof institutionAliases.$inferInsert> } = {},
): Promise<void> {
  await db.insert(institutionAliases).values({ raw, institutionId: null, source: "pending", layer: opts.layer ?? "author_affiliation", verifyAttempts: opts.attempts ?? 0, ...opts.over });
}

/** 논문 1편 + 저자 1명 + paper_authors.affiliation = raw(+ papers.org) — 재구축이 읽는 원천 층(T3 seedPaper·seedAuthorRow·linkAuthor 조합). */
export async function seedAffiliatedPaper(
  db: TestDb, title: string, affiliation: string | null, opts: { org?: string | null; year?: number } = {},
): Promise<{ paperId: string; authorId: string }> {
  const paperId = await seedPaper(db, { title, date: `${opts.year ?? 2024}-01-01`, org: opts.org ?? null });
  const authorId = await seedAuthorRow(db, `author-${title}`, { name: `author ${title}` });
  await linkAuthor(db, paperId, authorId, 0, affiliation);
  return { paperId, authorId };
}
```
(title은 kebab 가능한 문자열만 — `author-${title}`이 authors.slug다. T3 픽스처 시그니처가 위 Consumes 표기와 다르면 코디네이터에 보고 — 이 파일만 맞추고 T3는 건드리지 않는다.)

- [ ] **Step 10: select — 실패 테스트** `tests/verify/institution-select.test.ts`(§5.2 · §10 "select 3버킷 술어·묶음 20·dedup")
```ts
// 기관 검증기 선별(기관 스펙 §5.2) — 순수 읽기 3버킷: 승격 묶음(20) → 갱신 → 최초. auto 2버킷은 항상 [].
// 재시도 상한은 schema 상수 INSTITUTION_VERIFY_MAX_ATTEMPTS 한 원천(D21 — select·T6 배지가 같은 값).
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { INSTITUTION_PROMOTE_BATCH, INSTITUTION_VERIFY_MAX_ATTEMPTS, institutionAliases, institutions, paperInstitutions, papers } from "@/db/schema";
import { countInstitutionVerifyTargets, promoteBatchId, selectInstitutionTargets, type PromoteTarget } from "@/verify/institution/select";
import { seedLibraryInstitution, seedPendingRaw } from "./institution-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const t = (iso: string) => new Date(iso);

describe("selectInstitutionTargets — 승격 묶음", () => {
  it("pending ∧ attempts<3만 · raw 코드유닛 asc · 20개씩 · batchId = 내용 sha1 · 묶음이 프로필 버킷 앞 · 순수 읽기", async () => {
    expect(INSTITUTION_PROMOTE_BATCH).toBe(20); expect(INSTITUTION_VERIFY_MAX_ATTEMPTS).toBe(3);
    for (let i = 24; i >= 0; i--) await seedPendingRaw(db, `raw-${String(i).padStart(2, "0")}`); // 역순 삽입 — 정렬이 select 몫
    await seedPendingRaw(db, "tired", { attempts: INSTITUTION_VERIFY_MAX_ATTEMPTS });
    await db.insert(institutionAliases).values({ raw: "already", institutionId: null, source: "llm", layer: "paper_org" });
    await seedLibraryInstitution(db, "b-inst", { papers: 4 });
    const sel = await selectInstitutionTargets(db, 10);
    expect(sel.autoApprove).toEqual([]); expect(sel.autoReject).toEqual([]);
    expect(sel.verify.map((x) => x.mode)).toEqual(["promote", "promote", "initial"]);
    const [b1, b2] = sel.verify as PromoteTarget[];
    expect(b1.raws).toHaveLength(20); expect(b1.raws[0]).toBe("raw-00"); expect(b1.raws[19]).toBe("raw-19");
    expect(b2.raws).toEqual(["raw-20", "raw-21", "raw-22", "raw-23", "raw-24"]);
    expect(b1.batchId).toBe(promoteBatchId(b1.raws)); expect(b1.batchId).toMatch(/^promote-[0-9a-f]{8}$/);
    expect(b1.batchId).not.toBe(b2.batchId);
    expect((await selectInstitutionTargets(db, 10)).verify).toEqual(sel.verify); // 결정론(두 번 같다)
    const [row] = await db.select().from(institutionAliases).where(eq(institutionAliases.raw, "raw-00"));
    expect(row.source).toBe("pending"); expect(row.decidedAt).toBeNull(); // 순수 읽기
  });
});

describe("selectInstitutionTargets — 프로필 버킷", () => {
  it("갱신(requested asc→slug) → 최초(편수 desc→slug asc) · mode · libraryPaperCount", async () => {
    await seedLibraryInstitution(db, "b-first", { papers: 4 });
    await seedLibraryInstitution(db, "a-second", { papers: 3 });
    await seedLibraryInstitution(db, "c-third", { papers: 3 });
    await seedLibraryInstitution(db, "late", { papers: 1, over: { profileCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-03T00:00:00Z") } });
    await seedLibraryInstitution(db, "early", { papers: 1, over: { profileCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-02T00:00:00Z") } });
    const sel = await selectInstitutionTargets(db, 10);
    expect(sel.verify.map((x) => x.mode === "promote" ? null : [x.slug, x.mode, x.libraryPaperCount])).toEqual([
      ["early", "refresh", 1], ["late", "refresh", 1], ["b-first", "initial", 4], ["a-second", "initial", 3], ["c-third", "initial", 3],
    ]);
  });
  it("자격: 편수<3·이미 checked·attempts≥3·흡수 기관은 최초 버킷 밖 · 갱신 버킷도 attempts≥3·흡수 제외 · 3편 도달은 매 select 카운트", async () => {
    const g = await seedLibraryInstitution(db, "google", { papers: 3 });
    await seedLibraryInstitution(db, "two", { papers: 2 });
    await seedLibraryInstitution(db, "done", { papers: 3, over: { profileCheckedAt: t("2026-09-01T00:00:00Z") } });
    await seedLibraryInstitution(db, "tired", { papers: 3, over: { verifyAttempts: 3 } });
    await seedLibraryInstitution(db, "brain", { papers: 5, over: { mergedIntoId: g.id } });
    await seedLibraryInstitution(db, "r-tired", { papers: 1, over: { profileCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-02T00:00:00Z"), verifyAttempts: 3 } });
    await seedLibraryInstitution(db, "r-merged", { papers: 1, over: { profileCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-02T00:00:00Z"), mergedIntoId: g.id } });
    expect((await selectInstitutionTargets(db, 10)).verify.map((x) => x.mode === "promote" ? null : x.slug)).toEqual(["google"]);
    // 3편 도달 자동 편입 — two에 링크 1행이 더 붙으면 다음 select에 나타난다.
    const [two] = await db.select({ id: institutions.id }).from(institutions).where(eq(institutions.slug, "two"));
    const [p] = await db.insert(papers).values({ title: "third", status: "ready" }).returning({ id: papers.id });
    await db.insert(paperInstitutions).values({ paperId: p.id, institutionId: two.id, via: "paper_org", authorCount: 0 });
    expect((await selectInstitutionTargets(db, 10)).verify.map((x) => x.mode === "promote" ? null : x.slug)).toEqual(["google", "two"]);
  });
  it("같은 기관이 갱신·최초 술어를 동시에 만족할 수 없다(checked 마커) — id dedup은 방어 · limit은 verify만(묶음 1 = 1) · count = {promote: 표기 수, profile: 기관 수}", async () => {
    for (let i = 0; i < 21; i++) await seedPendingRaw(db, `r${String(i).padStart(2, "0")}`);
    await seedLibraryInstitution(db, "r1", { papers: 1, over: { profileCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-02T00:00:00Z") } });
    await seedLibraryInstitution(db, "i1", { papers: 3 });
    expect((await selectInstitutionTargets(db, 2)).verify.map((x) => x.mode)).toEqual(["promote", "promote"]); // 묶음 2개가 예산 2를 다 먹는다
    expect((await selectInstitutionTargets(db, 3)).verify.map((x) => x.mode)).toEqual(["promote", "promote", "refresh"]);
    expect((await selectInstitutionTargets(db, 0)).verify).toEqual([]);
    expect(await countInstitutionVerifyTargets(db)).toEqual({ promote: 21, profile: 2 });
  });
});
```
`npx vitest run tests/verify/institution-select.test.ts` → 모듈 없음 빨강.

- [ ] **Step 11: select 구현** `src/verify/institution/select.ts`
```ts
/**
 * 기관 검증기 — 선별(기관 스펙 §5.2). `Verifier.select` 구현체 — **순수 읽기·결정론**(저자 select.ts 동형).
 * auto 2버킷은 항상 [](기관엔 어휘 일치·거절 명부가 없다). verify 버킷은 셋을 이어 붙인다(limit은 verify만):
 *   1. 승격 — aliases.source='pending' ∧ verify_attempts<3을 raw **코드유닛 asc**로 정렬해 INSTITUTION_PROMOTE_BATCH(20)씩 묶음.
 *      묶음 1 = 호출 1 = 예산 1. batchId는 묶음 내용의 sha1 앞 8자(같은 묶음이면 회차가 달라도 같은 id — 원장 evidence·로그 ref 대조).
 *      정렬을 SQL이 아니라 JS에서 하는 이유: raw는 임의 문자열(공백·대소문자·비라틴)이라 DB collation과 코드유닛이 갈릴 수 있다 — 결정론이 우선.
 *   2. 갱신 — checked ∧ requested ∧ merged null ∧ attempts<3, requested asc → slug asc → refresh
 *   3. 최초 — 서재 편수(paper_institutions) ≥ INSTITUTION_ENTITY_MIN_PAPERS ∧ checked null ∧ merged null ∧ attempts<3, 편수 desc → slug asc → initial
 * 3편 도달 자동 편입 = 매 select의 카운트(별도 플래그 없음). 같은 기관이 2·3에 동시 만족하면 앞 버킷만(id dedup — 마커상 동시 만족은
 * 불가하지만 방어). `verify_attempts < INSTITUTION_VERIFY_MAX_ATTEMPTS`가 세 버킷 공통(aliases·institutions 각자 카운터 — §5.6) —
 * 상수는 schema.ts 한 원천(D21: T6 별칭 표 배지 "자동 처리 3회 실패"·institutionAliasSummary가 같은 값을 import. 여기 재선언 금지).
 */
import { createHash } from "node:crypto";
import { and, asc, desc, eq, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { INSTITUTION_ENTITY_MIN_PAPERS, INSTITUTION_PROMOTE_BATCH, INSTITUTION_VERIFY_MAX_ATTEMPTS, institutionAliases, institutions, paperInstitutions } from "@/db/schema";
import type { Db } from "@/db/client";
import type { VerifierSelection } from "@/verify/verifier";

export type InstitutionTarget =
  | { mode: "promote"; batchId: string; raws: string[] }
  | { mode: "initial" | "refresh"; institutionId: string; slug: string; libraryPaperCount: number };
export type PromoteTarget = Extract<InstitutionTarget, { mode: "promote" }>;
export type ProfileTarget = Extract<InstitutionTarget, { mode: "initial" | "refresh" }>;

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function promoteBatchId(raws: readonly string[]): string {
  return `promote-${createHash("sha1").update(raws.join("\n")).digest("hex").slice(0, 8)}`;
}

/** 서재 편수 — 상관 서브쿼리(paper_institutions 카운트). 최초 버킷 술어·정렬·반환 셋 다 이 식. */
const libraryCount = sql<number>`(select count(*) from ${paperInstitutions} where ${paperInstitutions.institutionId} = ${institutions.id})`;

export async function selectInstitutionTargets(db: Db, limit: number): Promise<VerifierSelection<InstitutionTarget>> {
  // ① 승격 묶음
  const pending = await db.select({ raw: institutionAliases.raw }).from(institutionAliases)
    .where(and(eq(institutionAliases.source, "pending"), lt(institutionAliases.verifyAttempts, INSTITUTION_VERIFY_MAX_ATTEMPTS)));
  const raws = pending.map((r) => r.raw).sort(byCodeUnit);
  const batches: InstitutionTarget[] = [];
  for (let i = 0; i < raws.length; i += INSTITUTION_PROMOTE_BATCH) {
    const chunk = raws.slice(i, i + INSTITUTION_PROMOTE_BATCH);
    batches.push({ mode: "promote", batchId: promoteBatchId(chunk), raws: chunk });
  }

  // ②③ 프로필
  const cols = { id: institutions.id, slug: institutions.slug, libraryPaperCount: sql<number>`(${libraryCount})::int` };
  const attemptsOk = lt(institutions.verifyAttempts, INSTITUTION_VERIFY_MAX_ATTEMPTS);
  const notMerged = isNull(institutions.mergedIntoId);
  const refreshRows = await db.select(cols).from(institutions)
    .where(and(isNotNull(institutions.profileCheckedAt), isNotNull(institutions.profileRefreshRequestedAt), notMerged, attemptsOk))
    .orderBy(asc(institutions.profileRefreshRequestedAt), asc(institutions.slug));
  const initialRows = await db.select(cols).from(institutions)
    .where(and(sql`${libraryCount} >= ${INSTITUTION_ENTITY_MIN_PAPERS}`, isNull(institutions.profileCheckedAt), notMerged, attemptsOk))
    .orderBy(desc(libraryCount), asc(institutions.slug));

  const seen = new Set<string>();
  const profiles: InstitutionTarget[] = [];
  for (const [rows, mode] of [[refreshRows, "refresh"], [initialRows, "initial"]] as const) {
    for (const r of rows) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      profiles.push({ mode, institutionId: r.id, slug: r.slug, libraryPaperCount: Number(r.libraryPaperCount) });
    }
  }
  return { autoApprove: [], autoReject: [], verify: [...batches, ...profiles].slice(0, Math.max(0, limit)) };
}

/** /status "기관 승격 대기 n · 프로필 대기 n" 카드 재료(T7 소비) — promote는 **표기 수**(사람이 훑을 양 — 묶음 수 아님), profile은 기관 수.
 *  D4: 남은 호출 수는 T7 카드 hint가 `Math.ceil(promote / INSTITUTION_PROMOTE_BATCH)`로 말한다 — 여기서 묶음 수를 따로 내지 않는다. */
export async function countInstitutionVerifyTargets(db: Db): Promise<{ promote: number; profile: number }> {
  const { verify } = await selectInstitutionTargets(db, Number.MAX_SAFE_INTEGER);
  let promote = 0;
  let profile = 0;
  for (const x of verify) { if (x.mode === "promote") promote += x.raws.length; else profile++; }
  return { promote, profile };
}
```
초록 확인. 무력화 짝: `notMerged`를 최초 버킷에서 빼면 "자격" 테스트만 빨강(brain 등장) → 복원. `.sort(byCodeUnit)` 제거 → "승격 묶음" 테스트만 빨강(역순 삽입) → 복원.
커밋(D26 규율): `git add src/verify/institution/select.ts tests/verify/institution-select.test.ts tests/verify/institution-fixture.ts` → `git commit -F "$TMP/t4-msg.txt"` — 제목 `feat: T4 — 기관 검증기 select(승격 묶음 20·갱신·최초 3버킷·count — 상한은 schema 상수) + 공용 픽스처(T3 재수출·확장) (§5.2)`.

- [ ] **Step 12: parse — 실패 테스트** `tests/verify/institution-parse.test.ts`(§5.4 · §10 "parse 빈손·항목 폐기" · D3 ctx 유니온·dropped·links | null)
```ts
// 기관 verdict 파서(기관 스펙 §5.4) — 던지지 않는 빈손. promote: 항목 폐기 규칙 · 전체 빈손 null. profile: 저자 파서 조각 재사용.
import { describe, it, expect } from "vitest";
import { parseInstitutionVerdict } from "@/verify/institution/parse";

const raws = ["Google Brain", "DeepMind Ltd", "Independent Researcher"];
const ctx = { mode: "promote" as const, raws };
const good = { decisions: [
  { raw: "Google Brain", action: "existing", slug: "google", reason: "구글 산하" },
  { raw: "DeepMind Ltd", action: "new", name: "Google DeepMind", parent: "google", mergedInto: null, reason: "법인명 표기" },
  { raw: "Independent Researcher", action: "skip", reason: "기관 아님" },
] };

describe("parseInstitutionVerdict — promote", () => {
  it("정상: 3항목 · existing은 slug만·new는 name/parent/mergedInto·skip은 필드 null · dropped 0", () => {
    const v = parseInstitutionVerdict(JSON.stringify(good), ctx);
    expect(v).toEqual({ mode: "promote", dropped: 0, decisions: [
      { raw: "Google Brain", action: "existing", slug: "google", name: null, parent: null, mergedInto: null, reason: "구글 산하" },
      { raw: "DeepMind Ltd", action: "new", slug: null, name: "Google DeepMind", parent: "google", mergedInto: null, reason: "법인명 표기" },
      { raw: "Independent Researcher", action: "skip", slug: null, name: null, parent: null, mergedInto: null, reason: "기관 아님" },
    ] });
  });
  it("항목 폐기(그 항목만): 묶음 밖 raw · 어휘 밖 action · reason 빈 문자열 · existing인데 slug 없음 · new인데 name 없음 · 같은 raw 둘째 항목", () => {
    const v = parseInstitutionVerdict(JSON.stringify({ decisions: [
      ...good.decisions,
      { raw: "Not In Batch", action: "skip", reason: "r" },
      { raw: "Google Brain", action: "merge", reason: "r" },           // 어휘 밖(그리고 중복 raw)
      { raw: "DeepMind Ltd", action: "skip", reason: " " },             // 중복 + reason 빈 문자열
      { raw: "Independent Researcher", action: "existing", reason: "r" }, // 중복(첫 항목 유지)
    ] }), ctx);
    expect(v?.mode === "promote" && v.decisions.map((d) => [d.raw, d.action])).toEqual([["Google Brain", "existing"], ["DeepMind Ltd", "new"], ["Independent Researcher", "skip"]]);
    expect(v?.mode === "promote" && v.dropped).toBe(4);
    const w = parseInstitutionVerdict(JSON.stringify({ decisions: [{ raw: "Google Brain", action: "existing", reason: "slug 없음" }, { raw: "DeepMind Ltd", action: "new", reason: "name 없음" }] }), ctx);
    expect(w).toBeNull(); // 전부 폐기 = 빈손(묶음 raw 각각 attempts+1은 러너 noteAttempt 몫)
  });
  it("빈손: JSON 없음 · decisions 부재/빈 배열 · 최상위 배열(원소 2개)", () => {
    expect(parseInstitutionVerdict("잡담", ctx)).toBeNull();
    expect(parseInstitutionVerdict(JSON.stringify({ decisions: [] }), ctx)).toBeNull();
    expect(parseInstitutionVerdict(JSON.stringify({ foo: 1 }), ctx)).toBeNull();
    expect(parseInstitutionVerdict(JSON.stringify([good, good]), ctx)).toBeNull();
  });
});

describe("parseInstitutionVerdict — initial/refresh(저자 파서 조각 재사용: toPassDSection·parseLinks(INSTITUTION_LINK_KINDS))", () => {
  const valid = {
    sections: { definition: { text: "2010년 설립(출처: 홈페이지)", reason: "첫 프로필" }, usage: "no_change" },
    links: [
      { kind: "homepage", url: "https://deepmind.google", reason: "공식" },
      { kind: "scholar", url: "https://x.org", reason: "저자 어휘 — 기관 어휘 밖" },
      { kind: "github", url: "https://github.com/google-deepmind" },   // reason 없음 → 탈락
    ],
    changes: ["신규 2편", 7, ""],
  };
  it("initial: sections·links(kind 어휘 homepage|research|github, reason 필수) · changes는 항상 []", () => {
    expect(parseInstitutionVerdict(JSON.stringify(valid), { mode: "initial" })).toEqual({
      mode: "initial", sections: { definition: { text: "2010년 설립(출처: 홈페이지)", reason: "첫 프로필" }, usage: "no_change" },
      links: [{ kind: "homepage", url: "https://deepmind.google", reason: "공식" }], changes: [],
    });
  });
  it("refresh: changes[] 문자열만 · sections 없어도 성립(null 절) · links 부재는 null", () => {
    expect(parseInstitutionVerdict(JSON.stringify({ changes: valid.changes }), { mode: "refresh" })).toEqual({
      mode: "refresh", sections: { definition: null, usage: null }, links: null, changes: ["신규 2편"],
    });
    expect(parseInstitutionVerdict("", { mode: "refresh" })).toBeNull();
  });
});
```
→ 모듈 없음 빨강.

- [ ] **Step 13: parse 구현** `src/verify/institution/parse.ts`
```ts
/**
 * 기관 verdict 파서(기관 스펙 §5.4) — **던지지 않고 빈손(null) 착지**(저자 parse.ts·parsePassDOutput 규율). mode(와 promote의
 * 묶음 raw 목록)는 대상마다 다르므로 ctx로 받고 팩토리가 클로저로 닫는다.
 * promote: decisions[] 각 항목 `{raw, action, slug?, name?, parent?, mergedInto?, reason}` — raw가 묶음에 없는 항목·action 어휘 밖·
 * reason 없음·existing인데 slug 없음·new인데 name 없음·같은 raw 둘째 항목은 **그 항목만** 버린다(dropped로 세어 apply 결과 로그에
 * 실린다 — 파서는 로그 의존이 없다). 묶음 전체가 비면 null(→ 러너 unparsed · noteAttempt가 묶음 raw 각각 attempts+1).
 * profile: 저자 파서의 조각을 그대로 재사용한다 — extractJson·toPassDSection(절)·parseLinks(kind 어휘만 INSTITUTION_LINK_KINDS;
 * notes/types.ts:248 — 저자 T3에서 이미 kind 매개변수화). PII 게이트는 **없다**: 저자 §4.4·§13의 게이트는 사람의 연락처를 막는
 * 장치이고 기관은 조직이다(대표 이메일·주소는 공개 정보) — 절 범위 문구(INSTITUTION_SECTION_LABEL "공개 정보 범위")가 프롬프트 쪽 반쪽.
 */
import { INSTITUTION_LINK_KINDS, SECTION_KEYS, type InstitutionLink } from "@/db/schema";
import type { SectionProposals } from "@/classify/section-write";
import { extractJson, parseLinks, toPassDSection } from "@/notes/types";

export const INSTITUTION_DECISION_ACTIONS = ["existing", "new", "skip"] as const;
export type InstitutionDecisionAction = (typeof INSTITUTION_DECISION_ACTIONS)[number];

export type InstitutionDecision = {
  raw: string; action: InstitutionDecisionAction;
  /** existing의 기존 slug(그 외 null). */ slug: string | null;
  /** new의 공식 영문 표기(그 외 null). */ name: string | null;
  /** new의 상위 slug·흡수처 slug — 미지 slug는 apply가 null 강등(§5.5). */ parent: string | null; mergedInto: string | null;
  reason: string;
};
export type InstitutionVerdict =
  | { mode: "promote"; decisions: InstitutionDecision[]; dropped: number }
  | { mode: "initial" | "refresh"; sections: SectionProposals; links: InstitutionLink[] | null; changes: string[] };
export type PromoteVerdict = Extract<InstitutionVerdict, { mode: "promote" }>;
export type ProfileVerdict = Extract<InstitutionVerdict, { mode: "initial" | "refresh" }>;
export type ParseInstitutionVerdictCtx = { mode: "promote"; raws: readonly string[] } | { mode: "initial" | "refresh" };

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);
const strArr = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").map((x) => x.trim()) : [];

function sectionsOf(v: unknown): SectionProposals {
  const src = (v != null && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const out = {} as SectionProposals;
  for (const key of SECTION_KEYS) out[key] = toPassDSection(src[key]);
  return out;
}

export function parseInstitutionVerdict(raw: string, ctx: ParseInstitutionVerdictCtx): InstitutionVerdict | null {
  let j: Record<string, unknown>;
  try {
    j = extractJson(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof j !== "object" || j === null || Array.isArray(j)) return null; // 저자 parse.ts:86-91과 같은 방어

  if (ctx.mode === "promote") {
    const inBatch = new Set(ctx.raws);
    const items = Array.isArray(j.decisions) ? j.decisions : [];
    const seen = new Set<string>();
    const decisions: InstitutionDecision[] = [];
    let dropped = 0;
    for (const it of items) {
      const d = (it != null && typeof it === "object" && !Array.isArray(it) ? it : null) as Record<string, unknown> | null;
      const rawKey = d ? str(d.raw) : null;
      const action = d?.action;
      const reason = d ? str(d.reason) : null;
      const slug = d ? str(d.slug) : null;
      const name = d ? str(d.name) : null;
      const ok = d != null && rawKey != null && inBatch.has(rawKey) && !seen.has(rawKey) && reason != null
        && typeof action === "string" && (INSTITUTION_DECISION_ACTIONS as readonly string[]).includes(action)
        && !(action === "existing" && slug == null) && !(action === "new" && name == null);
      if (!ok) { dropped++; continue; }
      seen.add(rawKey);
      const a = action as InstitutionDecisionAction;
      decisions.push({
        raw: rawKey, action: a, reason,
        slug: a === "existing" ? slug : null, name: a === "new" ? name : null,
        parent: a === "new" ? str(d.parent) : null, mergedInto: a === "new" ? str(d.mergedInto) : null,
      });
    }
    return decisions.length === 0 ? null : { mode: "promote", decisions, dropped };
  }
  return { mode: ctx.mode, sections: sectionsOf(j.sections), links: parseLinks(j.links, INSTITUTION_LINK_KINDS), changes: ctx.mode === "refresh" ? strArr(j.changes) : [] };
}
```
초록 → 커밋(D26 규율): `git add src/verify/institution/parse.ts tests/verify/institution-parse.test.ts` → `git commit -F "$TMP/t4-msg.txt"` — 제목 `feat: T4 — 기관 verdict 파서(promote 항목 폐기·전체 빈손 / profile 저자 조각 재사용) (§5.4)`.

- [ ] **Step 14: prompt — 실패 테스트** `tests/verify/institution-prompt.test.ts`(§5.3)
```ts
// 기관 검증 프롬프트(기관 스펙 §5.3) — 호출 직전 DB 재독·네트워크 0. promote: raw 목록(층·편수)+기존 기관 목록(≤200). profile: 로컬 증거 표.
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, entityRevisions, entitySections, institutionAliases, institutions, papers } from "@/db/schema";
import { computeInstitutionSnapshot, diffInstitutionSnapshots, formatInstitutionDiff } from "@/institutions/snapshot";
import { buildInstitutionPrompt, INSTITUTION_LIST_CAP, INSTITUTION_PROFILE_VERSION, rawOccurrences } from "@/verify/institution/prompt";
import { selectInstitutionTargets } from "@/verify/institution/select";
import { seedAffiliatedPaper, seedLibraryInstitution, seedPendingRaw } from "./institution-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const t = (iso: string) => new Date(iso);
async function targetOf(pick: (x: Awaited<ReturnType<typeof selectInstitutionTargets>>["verify"][number]) => boolean) {
  const f = (await selectInstitutionTargets(db, 50)).verify.find(pick);
  if (!f) throw new Error("선별에 대상 없음");
  return f;
}

describe("buildInstitutionPrompt — promote", () => {
  it("raw 목록(층·논문 편수·저자 수) · 기존 기관 목록(slug·name·상위·흡수) · 규율·JSON 스키마", async () => {
    await seedPendingRaw(db, "Google Brain", { layer: "author_affiliation" });
    await seedPendingRaw(db, "Meta", { layer: "paper_org" });
    await seedAffiliatedPaper(db, "p1", "Google Brain"); await seedAffiliatedPaper(db, "p2", "Google Brain", { org: "Meta" });
    await db.insert(authors).values({ name: "Cur", slug: "cur", currentAffiliation: "Meta" });
    const g = await seedLibraryInstitution(db, "google", { name: "Google", papers: 0 });
    await seedLibraryInstitution(db, "google-deepmind", { name: "Google DeepMind", papers: 0, over: { parentId: g.id } });
    await seedLibraryInstitution(db, "google-brain-old", { name: "Google Brain (old)", papers: 0, over: { mergedIntoId: g.id } });
    const occ = await rawOccurrences(db, ["Google Brain", "Meta"]);
    expect(occ.get("Google Brain")).toEqual({ papers: 2, authors: 0 });
    expect(occ.get("Meta")).toEqual({ papers: 1, authors: 1 });
    const p = await buildInstitutionPrompt(db, await targetOf((x) => x.mode === "promote"));
    expect(p).toContain('"Google Brain" · 층 author_affiliation · 논문 2편 · 저자 0명');
    expect(p).toContain('"Meta" · 층 paper_org · 논문 1편 · 저자 1명');
    expect(p).toContain("- google — Google");
    expect(p).toContain("- google-deepmind — Google DeepMind (상위 google)");
    expect(p).toContain("- google-brain-old — Google Brain (old) (흡수됨 → google)");
    for (const s of ["existing", "new", "skip", "공식 영문 표기", "실재·상위 관계 확인", '"decisions"', '"action": "existing|new|skip"', "기존 기관 3곳"]) expect(p).toContain(s);
    expect(p).not.toContain("…외");
  });
  it("기존 기관 목록은 INSTITUTION_LIST_CAP(200) 뒤 잘라 '…외 N'", async () => {
    await seedPendingRaw(db, "X");
    for (let i = 0; i < INSTITUTION_LIST_CAP + 5; i++) await db.insert(institutions).values({ slug: `i-${String(i).padStart(3, "0")}`, name: `I ${i}` });
    const p = await buildInstitutionPrompt(db, await targetOf((x) => x.mode === "promote"));
    expect(p).toContain("…외 5");
    expect(p).toContain("- i-199 — I 199"); expect(p).not.toContain("- i-200 — I 200");
  });
});

describe("buildInstitutionPrompt — initial/refresh", () => {
  it("initial: 헤더(이름·상위·별칭)·서재 논문 연도별·궤적 표·상위 저자·유입/유출·절 2종(잠금 문법)·규율·스키마(changes 없음)", async () => {
    const g = await seedLibraryInstitution(db, "google", { name: "Google", papers: 0 });
    const a = await seedLibraryInstitution(db, "deepmind", { name: "Google DeepMind", papers: 3, over: { parentId: g.id } });
    await db.insert(institutionAliases).values([{ raw: "DeepMind", institutionId: a.id, source: "rule", layer: "author_affiliation" }, { raw: "Google DeepMind", institutionId: a.id, source: "manual", layer: "paper_org" }]);
    await db.insert(entitySections).values([
      { entityKind: "institution", entityId: a.id, sectionKey: "definition", text: "사용자가 쓴 소개", actor: "user", lockedAt: t("2026-09-01T00:00:00Z") },
      { entityKind: "institution", entityId: a.id, sectionKey: "usage", text: "옛 궤적", actor: "llm" },
    ]);
    const p = await buildInstitutionPrompt(db, await targetOf((x) => x.mode === "initial"));
    for (const s of ["Google DeepMind", "상위: Google", "DeepMind, Google DeepMind", "deepmind-p0", "NeurIPS", "## 연도×영역 궤적", "## 상위 저자", "## 유입", "## 유출", "[잠김]", "사용자가 쓴 소개", "잠긴 절(definition)은 출력에 넣지 마라", "옛 궤적"]) expect(p).toContain(s);
    expect(p).toContain("어떤 곳인가"); // PASS_D_SECTION_LABELS.institution = INSTITUTION_SECTION_LABEL(T1) 단일 원천
    expect(p).toContain('"usage": {"text": string, "reason": string} | "no_change"');
    expect(p).not.toContain('"definition": {"text"');
    expect(p).toContain('"kind": "homepage|research|github"');
    for (const s of ["공개 정보 범위", "추측 URL 금지", "출처 유형", "한국어", "영어 고유명사"]) expect(p).toContain(s);
    expect(p).not.toContain('"changes"');
  });
  it("refresh: '마지막 갱신 이후' 문단(formatInstitutionDiff 재사용) · 최신 llm 행 대비 서재 신규 논문 · 이전 절 본문·작성일 · changes 스키마", async () => {
    const a = await seedLibraryInstitution(db, "meta", { name: "Meta AI", papers: 3, over: { profileCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-05T00:00:00Z") } });
    const now = await computeInstitutionSnapshot(db, a.id);
    const base = { ...now, paperCount: 1, takenAt: "2026-08-01T00:00:00.000Z" };
    await db.update(institutions).set({ profileSnapshotAtRefresh: base }).where(eq(institutions.id, a.id));
    await db.insert(entitySections).values({ entityKind: "institution", entityId: a.id, sectionKey: "definition", text: "이전 소개 본문", actor: "llm", updatedAt: t("2026-08-01T00:00:00Z") });
    await db.insert(entityRevisions).values({ entityKind: "institution", entityId: a.id, sectionKey: "definition", action: "create", after: "이전 소개 본문", reviewedPaperIds: a.paperIds.slice(0, 2), passDVersion: INSTITUTION_PROFILE_VERSION, actor: "llm" });
    const [third] = await db.select({ title: papers.title }).from(papers).where(eq(papers.id, a.paperIds[2]));
    const p = await buildInstitutionPrompt(db, await targetOf((x) => x.mode === "refresh"));
    expect(p).toContain("## 마지막 프로필 갱신 이후 달라진 것(결정론)");
    expect(p).toContain(formatInstitutionDiff(diffInstitutionSnapshots(base, now)) || "지표 변화 없음");
    expect(p).toContain(`서재 신규 논문: ${third.title}`);
    expect(p).toContain("이전 소개 본문"); expect(p).toContain("2026-08-01");
    expect(p).toContain('"changes": [string]');
    expect(INSTITUTION_PROFILE_VERSION).toBe("ip1");
  });
});
```
→ 모듈 없음 빨강.

- [ ] **Step 15: prompt 구현** `src/verify/institution/prompt.ts`
```ts
/**
 * 기관 검증 프롬프트(기관 스펙 §5.3) — **호출 직전 재독·네트워크 0**(verifier.ts buildPrompt 계약). 저자 prompt.ts 골격 동형.
 * promote: 묶음 raw 목록(처음 발견된 층·등장 편수·저자 수) + 기존 기관 목록 전체(slug·name·상위·흡수 — INSTITUTION_LIST_CAP 뒤 "…외 N")
 *   + 규칙(existing/new/skip·공식 영문 표기·웹 검색은 실재·상위 관계 확인에만) + JSON 스키마.
 * initial/refresh: 로컬 증거 표 — institutions 행(상위·별칭·links) · 결정론 스냅샷(computeInstitutionSnapshot — 편수·저자 수·상위 저자) ·
 *   연도×영역 궤적(institutionTrajectory) · 유입/유출 요약(institutionMovements) · 연도별 서재 논문 · 현재 절 2종(잠긴 절은 맥락만·출력
 *   제외 — prompts.ts 잠금 문법) · refresh면 formatInstitutionDiff 문단 + 최신 llm 행 대비 서재 신규 논문.
 * 절 질문 표는 PASS_D_SECTION_LABELS.institution(= INSTITUTION_SECTION_LABEL — 단일 원천). 출력 스키마는 mode별(initial엔 changes 없음).
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { INSTITUTION_LINK_KINDS, SECTION_KEYS, authors, entityRevisions, institutionAliases, institutions, paperAuthors, paperInstitutions, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { loadEntitySections } from "@/classify/entity-description";
import { PASS_D_SECTION_LABELS } from "@/notes/prompts";
import { computeInstitutionSnapshot, diffInstitutionSnapshots, formatInstitutionDiff } from "@/institutions/snapshot";
import { institutionTrajectory } from "@/institutions/trajectory";
import { institutionMovements, type InstitutionMove } from "@/institutions/movement";
import type { InstitutionTarget, ProfileTarget, PromoteTarget } from "./select";

/** 기관 프로필 프롬프트 버전 — entity_revisions.passDVersion에 실린다(저자 AUTHOR_PROFILE_VERSION 'ap1' 동형). */
export const INSTITUTION_PROFILE_VERSION = "ip1";
/** 기존 기관 목록 상한(§5.3 — 현재 ≤ 50, 넘으면 "…외 N"). */
export const INSTITUTION_LIST_CAP = 200;
const MAX_MOVE_ROWS = 5;

const LINK_KIND_LABEL: Record<(typeof INSTITUTION_LINK_KINDS)[number], string> = {
  homepage: "공식 홈페이지", research: "연구 조직·연구 소개 페이지", github: "GitHub 조직",
};
const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
function yearOf(d: string | null): string { const m = d?.match(/^(\d{4})/); return m ? m[1] : "연도 미상"; }

/** raw별 등장 편수(paper_authors.affiliation·papers.org — btrim 정확 일치)·저자 수(authors.current_affiliation). 원장 raw는 trim만 한
 *  원문(§3.2)이라 btrim 조인이 결정론이다. **한계(D22 기록)**: 원장 키 규칙은 T3 `aliasKey`(JS `trim` — 유니코드 공백 포함)인데 SQL
 *  `btrim`은 **ASCII 공백만** 깎는다 — NBSP 등 유니코드 공백이 든 원문은 여기서 0으로 집계된다. 프롬프트 표시용 수치라 허용(판정·원장에
 *  쓰이지 않는다). 정확 일치가 필요해지면 JS에서 `aliasKey`로 접은 뒤 inArray로 바꾼다. */
export async function rawOccurrences(db: Db, raws: readonly string[]): Promise<Map<string, { papers: number; authors: number }>> {
  const out = new Map(raws.map((r) => [r, { papers: 0, authors: 0 }]));
  if (raws.length === 0) return out;
  const list = [...raws];
  const pa = await db.select({ raw: sql<string>`btrim(${paperAuthors.affiliation})`, n: sql<number>`count(distinct ${paperAuthors.paperId})::int` })
    .from(paperAuthors).where(inArray(sql`btrim(${paperAuthors.affiliation})`, list)).groupBy(sql`btrim(${paperAuthors.affiliation})`);
  const po = await db.select({ raw: sql<string>`btrim(${papers.org})`, n: sql<number>`count(*)::int` })
    .from(papers).where(inArray(sql`btrim(${papers.org})`, list)).groupBy(sql`btrim(${papers.org})`);
  const au = await db.select({ raw: sql<string>`btrim(${authors.currentAffiliation})`, n: sql<number>`count(*)::int` })
    .from(authors).where(inArray(sql`btrim(${authors.currentAffiliation})`, list)).groupBy(sql`btrim(${authors.currentAffiliation})`);
  for (const r of pa) out.get(r.raw)!.papers += Number(r.n);
  for (const r of po) out.get(r.raw)!.papers += Number(r.n);
  for (const r of au) out.get(r.raw)!.authors += Number(r.n);
  return out;
}

async function buildPromotePrompt(db: Db, target: PromoteTarget): Promise<string> {
  const rows = await db.select({ raw: institutionAliases.raw, layer: institutionAliases.layer }).from(institutionAliases).where(inArray(institutionAliases.raw, target.raws));
  const layerOf = new Map(rows.map((r) => [r.raw, r.layer]));
  const occ = await rawOccurrences(db, target.raws);
  const rawBlock = target.raws.map((raw, i) => {
    const o = occ.get(raw) ?? { papers: 0, authors: 0 };
    return `[${i + 1}] "${raw}" · 층 ${layerOf.get(raw) ?? "?"} · 논문 ${o.papers}편 · 저자 ${o.authors}명`;
  }).join("\n");

  const inst = await db.select({ id: institutions.id, slug: institutions.slug, name: institutions.name, parentId: institutions.parentId, mergedIntoId: institutions.mergedIntoId })
    .from(institutions).orderBy(asc(institutions.slug));
  const slugOf = new Map(inst.map((r) => [r.id, r.slug]));
  const listed = inst.slice(0, INSTITUTION_LIST_CAP);
  const instBlock = (listed.length === 0 ? "(아직 없음)" : listed.map((r) =>
    `- ${r.slug} — ${r.name}${r.parentId ? ` (상위 ${slugOf.get(r.parentId)})` : ""}${r.mergedIntoId ? ` (흡수됨 → ${slugOf.get(r.mergedIntoId)})` : ""}`).join("\n"))
    + (inst.length > INSTITUTION_LIST_CAP ? `\n…외 ${inst.length - INSTITUTION_LIST_CAP}` : "");

  const schema = `{"decisions": [{"raw": "위 목록의 표기를 따옴표 안 그대로", "action": "existing|new|skip", "slug": "existing일 때 기존 slug", "name": "new일 때 기관의 공식 영문 표기", "parent": "new일 때 상위 조직의 기존 slug 또는 null", "mergedInto": "new일 때 흡수처(합병·개명)의 기존 slug 또는 null", "reason": "판정 근거 한 문장"}]}`;
  return [
    "너는 개인 논문 서재의 기관 페이지를 관리한다. 아래 소속 표기 각각이 어느 기관인지 판정하라. 웹 검색(WebSearch)은 기관의 실재·상위 관계 확인에만 써라. JSON으로만 출력(설명·서문 금지).",
    [
      "## 규율",
      "- 각 raw에 대해 existing(slug) / new(name, parent, mergedInto) / skip(기관이 아님) 중 **하나**. 묶음의 raw 전부에 대해 판정하라(빠진 raw는 재시도 횟수가 오른다).",
      "- raw는 목록의 표기를 따옴표 안 그대로 복사하라 — 다른 표기는 버려진다.",
      "- existing: 기존 기관 목록의 slug만. 목록에 없는 slug를 적으면 그 표기는 다음 회차에 다시 묻는다.",
      "- new: 정본 이름은 기관의 **공식 영문 표기**(Google DeepMind·Meta AI·Allen Institute for AI). 정본 단위는 연구 조직이고, 상위(parent)는 모기업·모대학 수준의 **기존 slug**만(없으면 null — 미지 slug는 null로 강등된다). 합병·개명으로 다른 기관에 흡수된 조직은 mergedInto에 흡수처 slug(없으면 null).",
      "- skip: 기관이 아닌 표기(Independent Researcher·개인·불명)에만.",
      "- reason은 한국어 한 문장(출처 유형을 괄호로 — 홈페이지/위키/서재 논문). 근거 없는 판정은 쓰지 마라.",
    ].join("\n"),
    `출력 형식(JSON): ${schema}`,
    `# 표기 ${target.raws.length}건(묶음 ${target.batchId})\n${rawBlock}`,
    `# 기존 기관 ${inst.length}곳(slug — 정본 이름)\n${instBlock}`,
    "이제 위 출력 형식의 JSON만 출력하라.",
  ].join("\n\n");
}

async function buildProfilePrompt(db: Db, target: ProfileTarget): Promise<string> {
  const [row] = await db.select().from(institutions).where(eq(institutions.id, target.institutionId)).limit(1);
  if (!row) throw new Error(`기관 없음: ${target.slug}`); // 선별~호출 창의 삭제 — 러너 종 단위 try가 failedV로 착지
  const parent = row.parentId ? (await db.select({ name: institutions.name, slug: institutions.slug }).from(institutions).where(eq(institutions.id, row.parentId)))[0] ?? null : null;
  const aliases = await db.select({ raw: institutionAliases.raw }).from(institutionAliases).where(eq(institutionAliases.institutionId, row.id)).orderBy(asc(institutionAliases.raw));

  // ① 헤더 블록.
  const headBlock = [
    `- 정본 이름: ${row.name} (slug: ${row.slug})`,
    `- 상위: ${parent ? `${parent.name} (${parent.slug})` : "(없음)"}`,
    `- 서재 표기(별칭 원장): ${aliases.length > 0 ? aliases.map((a) => a.raw).join(", ") : "(없음)"}`,
    `- 저장된 links: ${row.links && row.links.length > 0 ? row.links.map((l) => `${l.kind} ${l.url}`).join(", ") : "(없음)"}`,
  ].join("\n");

  // ② 결정론 스냅샷·궤적·서재 논문(T3).
  const snap = await computeInstitutionSnapshot(db, row.id);
  const traj = await institutionTrajectory(db, row.id);
  const byYear = new Map<string, { area: string; count: number }[]>();
  for (const c of traj) byYear.set(c.year, [...(byYear.get(c.year) ?? []), { area: c.area, count: c.count }]);
  const trajBlock = byYear.size === 0 ? "(없음)" : [...byYear.entries()].sort(([a], [b]) => byCodeUnit(a, b))
    .map(([year, cells]) => `- ${year}: ${cells.sort((x, y) => y.count - x.count || byCodeUnit(x.area, y.area)).map((c) => `${c.area} ${c.count}`).join(" · ")}`).join("\n");
  const topBlock = snap.topAuthors.length === 0 ? "(없음)" : snap.topAuthors.map((a) => `- ${a.name} (${a.papers}편)`).join("\n");
  const lib = await db.select({ id: papers.id, title: papers.title, date: papers.publicationDate, venue: papers.venue, via: paperInstitutions.via, authorCount: paperInstitutions.authorCount })
    .from(paperInstitutions).innerJoin(papers, eq(papers.id, paperInstitutions.paperId))
    .where(eq(paperInstitutions.institutionId, row.id))
    .orderBy(sql`${papers.publicationDate} asc nulls last`, asc(papers.title));
  const libBlock = lib.length === 0 ? "(없음)" : lib.map((p, i) =>
    `[${i + 1}] ${p.title?.trim() || "(제목 없음)"} (${yearOf(p.date)}${p.venue ? ` · ${p.venue}` : ""}) · ${p.via === "paper_org" ? "논문 기관 표기" : `소속 저자 ${p.authorCount}명`}`).join("\n");

  // ③ 유입·유출 요약(T3 institutionMovements — 전체 이동에서 이 기관 것만).
  const moves = await institutionMovements(db);
  const inbound = moves.filter((m) => m.toId === row.id);
  const outbound = moves.filter((m) => m.fromId === row.id);
  const otherIds = [...new Set([...inbound.map((m) => m.fromId), ...outbound.map((m) => m.toId)])];
  const names = new Map((otherIds.length === 0 ? [] : await db.select({ id: institutions.id, name: institutions.name }).from(institutions).where(inArray(institutions.id, otherIds))).map((r) => [r.id, r.name]));
  const summarize = (list: InstitutionMove[], key: "fromId" | "toId"): string => {
    const by = new Map<string, string[]>();
    for (const m of list) by.set(m[key], [...(by.get(m[key]) ?? []), m.authorName]);
    return by.size === 0 ? "(없음)" : [...by.entries()].sort((a, b) => b[1].length - a[1].length || byCodeUnit(a[0], b[0])).slice(0, MAX_MOVE_ROWS)
      .map(([id, who]) => `- ${names.get(id) ?? id}: ${who.length}명(${[...new Set(who)].slice(0, 3).join(", ")})`).join("\n");
  };

  // ④ 현재 절 2종 — prompts.ts 잠금 문법(저자 prompt.ts:89-100 동형).
  const sections = (await loadEntitySections(db, "institution", [row.id])).get(row.id) ?? {};
  const label = PASS_D_SECTION_LABELS.institution;
  const openKeys = SECTION_KEYS.filter((k) => sections[k]?.lockedAt == null);
  const lockedKeys = SECTION_KEYS.filter((k) => sections[k]?.lockedAt != null);
  const sectionBlock = SECTION_KEYS.map((key) => {
    const cur = sections[key];
    const head = `## ${key} — ${label[key]}`;
    if (cur?.lockedAt != null) return `${head} [잠김]\n(사용자가 직접 쓴 절이다. 맥락으로만 읽고 **출력에 포함하지 마라** — 이 절은 고칠 수 없다.)\n${cur.text}`;
    if (cur == null || cur.text.trim() === "") return `${head}\n(아직 없음 — 이번에 새로 만들 수 있는 자리다. 재료가 없으면 만들지 않아도 된다.)`;
    return `${head} (작성일 ${cur.updatedAt.toISOString().slice(0, 10)})\n${cur.text}`;
  }).join("\n\n");

  // ⑤ refresh 재료 — 결정론 diff + 최신 llm 행 대비 서재 신규 논문.
  let refreshBlock = "";
  if (target.mode === "refresh") {
    const d = diffInstitutionSnapshots(row.profileSnapshotAtRefresh, snap);
    const diffLine = formatInstitutionDiff(d) || "지표 변화 없음";
    const [last] = await db.select({ reviewed: entityRevisions.reviewedPaperIds }).from(entityRevisions)
      .where(and(eq(entityRevisions.entityKind, "institution"), eq(entityRevisions.entityId, row.id), eq(entityRevisions.actor, "llm")))
      .orderBy(desc(entityRevisions.createdAt)).limit(1);
    const seen = new Set(last?.reviewed ?? []);
    const newLib = lib.filter((p) => !seen.has(p.id)).map((p) => p.title?.trim() || "(제목 없음)");
    refreshBlock = ["## 마지막 프로필 갱신 이후 달라진 것(결정론)", diffLine,
      newLib.length > 0 ? `서재 신규 논문: ${newLib.join(" · ")}` : "서재 신규 논문: (없음)"].join("\n");
  }

  const kindVocab = INSTITUTION_LINK_KINDS.join("|");
  const sectionSchema = openKeys.map((k) => `"${k}": {"text": string, "reason": string} | "no_change"`).join(", ");
  const linkSchema = `"links": [{"kind": "${kindVocab}", "url": "https://…", "reason": "이 기관과 어떻게 대응하는가"}]`;
  const schema = target.mode === "initial"
    ? `{"sections": {${sectionSchema}}, ${linkSchema}}`
    : `{"sections": {${sectionSchema}}, "changes": [string], ${linkSchema}}`;

  return [
    `너는 개인 논문 서재의 기관 페이지를 관리한다. 아래 기관의 ${target.mode === "initial" ? "첫 프로필·링크를 작성" : "프로필을 갱신"}하라. 웹 검색(WebSearch)을 쓸 수 있다. JSON으로만 출력(설명·서문 금지).`,
    [
      "## 규율",
      "- definition은 **공개 정보 범위**(설립·상위 조직·연구 분야·대표 그룹·공개 프로젝트)만. 개인의 연락처·사생활은 쓰지 마라.",
      "- usage는 아래 로컬 증거(서재 논문·궤적·저자·이동)만으로 쓴다 — 서재 밖 사실을 섞지 마라.",
      "- 문장마다 출처 유형을 괄호로 표기하라(홈페이지/위키/서재 논문). 근거 없는 서술은 쓰지 마라.",
      `- links 규율: kind는 ${INSTITUTION_LINK_KINDS.map((k) => `${k}(${LINK_KIND_LABEL[k]})`).join("·")} 중에서만. 실제로 확인한 URL만 담고 기억·관례로 URL을 만들지 마라(추측 URL 금지). 각 항목의 reason 필수 — reason 없는 항목은 버려진다.`,
      "- 한국어 문장으로 쓰되 영어 고유명사(기관·논문 제목·인명)는 보존하라.",
      ...(target.mode === "refresh" ? ["- changes에는 마지막 갱신 이후 달라진 사실을 한국어 한 줄씩 담아라(없으면 빈 배열). 절은 바꿀 것이 있는 절만 새 본문을 쓰고 나머지는 \"no_change\"다."] : []),
      ...(lockedKeys.length > 0 ? [`- 잠긴 절(${lockedKeys.join(", ")})은 출력에 넣지 마라 — 넣어도 버려진다.`] : []),
    ].join("\n"),
    `출력 형식(JSON): ${schema}`,
    `# 기관: ${row.name} (slug: ${row.slug}) — 서재 ${snap.paperCount}편 · 저자 ${snap.authorCount}명 · 최근 연도 ${snap.latestYear ?? "미상"}`,
    `## institutions 행(로컬)\n${headBlock}`,
    `## 서재 논문 ${lib.length}편(로컬 — 결정론)\n${libBlock}`,
    `## 연도×영역 궤적\n${trajBlock}`,
    `## 상위 저자\n${topBlock}`,
    `## 유입(다른 기관 → 이 기관)\n${summarize(inbound, "fromId")}`,
    `## 유출(이 기관 → 다른 기관)\n${summarize(outbound, "toId")}`,
    `# 현재 절\n${sectionBlock}`,
    ...(refreshBlock ? [refreshBlock] : []),
    "이제 위 출력 형식의 JSON만 출력하라.",
  ].join("\n\n");
}

export async function buildInstitutionPrompt(db: Db, target: InstitutionTarget): Promise<string> {
  return target.mode === "promote" ? buildPromotePrompt(db, target) : buildProfilePrompt(db, target);
}
```
(T3 시그니처 확인 뒤 필드명이 다르면 — `InstitutionMove.authorName`·`institutionTrajectory`의 `{year, area, count}`·`InstitutionProfileSnapshot.topAuthors[].name/papers` — T3 계약 표 그대로이므로 표에서 벗어난 것만 코디네이터에 보고.) 초록 → 커밋(D26 규율): `git add src/verify/institution/prompt.ts tests/verify/institution-prompt.test.ts` → `git commit -F "$TMP/t4-msg.txt"` — 제목 `feat: T4 — 기관 검증 프롬프트(promote 표기·기존 기관 목록≤200 / profile 로컬 증거 표·궤적·이동·diff) (§5.3)`.

- [ ] **Step 16: apply — 실패 테스트** `tests/verify/institution-apply.test.ts`(§5.5·§5.6 · §10 "apply 가드 0행 failed·new 기관 slug 충돌·미지 parent 강등·순환 거부·재구축 호출·noteAttempt 두 경로·profile 마커 전이")
```ts
// 기관 검증기 인입(기관 스펙 §5.5·§5.6) — 한 트랜잭션·첫 문장 가드 UPDATE·existing/new/skip·강등·원장 행·재구축·프로필 마커 전이.
import { describe, it, expect, beforeEach } from "vitest";
import { asc, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { entityRevisions, entitySections, institutionAliasRevisions, institutionAliases, institutions, paperInstitutions } from "@/db/schema";
import { selectInstitutionTargets, type PromoteTarget, type ProfileTarget } from "@/verify/institution/select";
import type { InstitutionDecision, InstitutionVerdict } from "@/verify/institution/parse";
import { applyInstitutionVerdict, noteInstitutionAttempt } from "@/verify/institution/apply";
import { INSTITUTION_PROFILE_VERSION } from "@/verify/institution/prompt";
import { seedAffiliatedPaper, seedLibraryInstitution, seedPendingRaw } from "./institution-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const t = (iso: string) => new Date(iso);
const httpOk = async () => true;
async function promoteTarget(): Promise<PromoteTarget> {
  const f = (await selectInstitutionTargets(db, 50)).verify.find((x): x is PromoteTarget => x.mode === "promote");
  if (!f) throw new Error("승격 묶음 없음");
  return f;
}
async function profileTarget(slug: string): Promise<ProfileTarget> {
  const f = (await selectInstitutionTargets(db, 50)).verify.find((x): x is ProfileTarget => x.mode !== "promote" && x.slug === slug);
  if (!f) throw new Error(`선별에 대상 없음: ${slug}`);
  return f;
}
const dec = (raw: string, action: InstitutionDecision["action"], over: Partial<InstitutionDecision> = {}): InstitutionDecision =>
  ({ raw, action, slug: null, name: null, parent: null, mergedInto: null, reason: `r:${raw}`, ...over });
const promote = (decisions: InstitutionDecision[], dropped = 0): InstitutionVerdict => ({ mode: "promote", decisions, dropped });
const profile = (mode: "initial" | "refresh", over: Partial<Extract<InstitutionVerdict, { mode: "initial" | "refresh" }>> = {}): InstitutionVerdict => ({
  mode, sections: { definition: { text: "어떤 곳 본문", reason: "첫 프로필" }, usage: { text: "궤적 본문", reason: "첫 궤적" } },
  links: [{ kind: "homepage", url: "https://alive.org", reason: "공식" }, { kind: "github", url: "https://dead.org", reason: "죽음" }], changes: [], ...over,
});
const alias = async (raw: string) => (await db.select().from(institutionAliases).where(eq(institutionAliases.raw, raw)))[0];
const inst = async (slug: string) => (await db.select().from(institutions).where(eq(institutions.slug, slug)))[0];
const ledger = async (raw: string) => db.select().from(institutionAliasRevisions).where(eq(institutionAliasRevisions.raw, raw)).orderBy(asc(institutionAliasRevisions.createdAt));
const links = async () => db.select().from(paperInstitutions);

describe("promote — 가드·판정별 인입·재구축(§5.5)", () => {
  it("🔴 가드 0행: 선별 뒤 사람이 전부 재지정(manual)하면 failed · institutions·원장·링크 무쓰기", async () => {
    await seedPendingRaw(db, "Google Brain");
    const target = await promoteTarget();
    await db.update(institutionAliases).set({ source: "manual" }).where(eq(institutionAliases.raw, "Google Brain"));
    const r = await applyInstitutionVerdict(db, target, promote([dec("Google Brain", "new", { name: "Google Brain" })]), { httpCheck: httpOk });
    expect(r.outcome).toBe("failed"); expect(r.failReason).toContain("사람 우선"); expect(r.cards).toBe(0);
    expect(await db.select().from(institutions)).toEqual([]);
    expect(await ledger("Google Brain")).toEqual([]);
  });
  it("existing/new/skip: alias 전이(llm·decided_at·institution_id) · new INSTERT(parent 기존 slug) · 원장 행(promote|skip, actor llm, evidence.batchId) · 재구축 반영 · outcome promoted·집계", async () => {
    const g = await seedLibraryInstitution(db, "google", { name: "Google", papers: 0 });
    await seedPendingRaw(db, "Google Brain"); await seedPendingRaw(db, "DeepMind Ltd", { layer: "paper_org" }); await seedPendingRaw(db, "Independent Researcher");
    const { paperId } = await seedAffiliatedPaper(db, "p1", "Google Brain");
    const target = await promoteTarget();
    const r = await applyInstitutionVerdict(db, target, promote([
      dec("Google Brain", "existing", { slug: "google" }),
      dec("DeepMind Ltd", "new", { name: "Google DeepMind", parent: "google" }),
      dec("Independent Researcher", "skip"),
    ]), { httpCheck: httpOk });
    expect(r).toMatchObject({ outcome: "promoted", slug: target.batchId, cards: 3, mode: "promote", existing: 1, created: 1, skipped: 1, demoted: 0, requeued: 0, omitted: 0 });
    const gb = await alias("Google Brain");
    expect(gb.source).toBe("llm"); expect(gb.institutionId).toBe(g.id); expect(gb.decidedAt).not.toBeNull();
    const dm = await inst("google-deepmind");
    expect(dm.name).toBe("Google DeepMind"); expect(dm.parentId).toBe(g.id); expect(dm.mergedIntoId).toBeNull(); expect(dm.profileCheckedAt).toBeNull();
    expect((await alias("DeepMind Ltd")).institutionId).toBe(dm.id);
    const ir = await alias("Independent Researcher");
    expect(ir.source).toBe("llm"); expect(ir.institutionId).toBeNull();
    const L = await ledger("Google Brain");
    expect(L).toHaveLength(1);
    expect(L[0]).toMatchObject({ action: "promote", beforeId: null, afterId: g.id, actor: "llm", reason: "r:Google Brain" });
    expect((L[0].evidence as { batchId: string }).batchId).toBe(target.batchId);
    expect((await ledger("Independent Researcher"))[0]).toMatchObject({ action: "skip", afterId: null, actor: "llm" });
    expect(await links()).toEqual([expect.objectContaining({ paperId, institutionId: g.id, via: "author_affiliation", authorCount: 1 })]); // rebuildPaperInstitutions 호출됨
    expect((await selectInstitutionTargets(db, 50)).verify.filter((x) => x.mode === "promote")).toEqual([]); // 수렴 — pending이 빠졌다
  });
  it("new: slug 충돌 -N · 같은 묶음 안 같은 이름 둘째는 첫 행 재사용(existing으로 셈)", async () => {
    await seedLibraryInstitution(db, "meta-ai", { name: "Meta AI (old)", papers: 0 });
    await seedPendingRaw(db, "Meta AI Research"); await seedPendingRaw(db, "FAIR");
    const r = await applyInstitutionVerdict(db, await promoteTarget(), promote([dec("FAIR", "new", { name: "Meta AI" }), dec("Meta AI Research", "new", { name: "Meta AI" })]), { httpCheck: httpOk });
    expect(r).toMatchObject({ outcome: "promoted", created: 1, existing: 1 });
    const created = await inst("meta-ai-2");
    expect(created.name).toBe("Meta AI");
    expect((await alias("FAIR")).institutionId).toBe(created.id); expect((await alias("Meta AI Research")).institutionId).toBe(created.id);
    expect((await ledger("Meta AI Research"))[0].reason).toContain("같은 묶음의 신규 기관 재사용");
  });
  it("🔴 강등: 미지 parent·미지 mergedInto → null + reason 기록 · 상위가 2단(깊이 초과)·흡수된 흡수처(체인) → null · demoted 집계", async () => {
    const g = await seedLibraryInstitution(db, "google", { name: "Google", papers: 0 });
    const dm = await seedLibraryInstitution(db, "deepmind", { name: "Google DeepMind", papers: 0, over: { parentId: g.id } });
    await seedLibraryInstitution(db, "brain", { name: "Google Brain", papers: 0, over: { mergedIntoId: dm.id } });
    await seedPendingRaw(db, "A"); await seedPendingRaw(db, "B"); await seedPendingRaw(db, "C");
    const r = await applyInstitutionVerdict(db, await promoteTarget(), promote([
      dec("A", "new", { name: "Alpha Lab", parent: "nope", mergedInto: "nada" }),
      dec("B", "new", { name: "Beta Lab", parent: "deepmind" }),
      dec("C", "new", { name: "Gamma Lab", mergedInto: "brain" }),
    ]), { httpCheck: httpOk });
    expect(r).toMatchObject({ outcome: "promoted", created: 3, demoted: 3 });
    expect(await inst("alpha-lab")).toMatchObject({ parentId: null, mergedIntoId: null });
    expect(await inst("beta-lab")).toMatchObject({ parentId: null });
    expect(await inst("gamma-lab")).toMatchObject({ mergedIntoId: null });
    expect((await ledger("A"))[0].reason).toContain("parent 미지 slug 강등: nope");
    expect((await ledger("A"))[0].reason).toContain("mergedInto 미지 slug 강등: nada");
    expect((await ledger("B"))[0].reason).toContain("parent 깊이 초과");
    expect((await ledger("C"))[0].reason).toContain("mergedInto 체인");
  });
  it("existing인데 미지 slug → 그 raw만 pending 복귀 + attempts+1 + decided_at null + 원장 행 없음(requeued) · 나머지는 정상", async () => {
    await seedLibraryInstitution(db, "google", { name: "Google", papers: 0 });
    await seedPendingRaw(db, "X"); await seedPendingRaw(db, "Y");
    const r = await applyInstitutionVerdict(db, await promoteTarget(), promote([dec("X", "existing", { slug: "ghost" }), dec("Y", "existing", { slug: "google" })]), { httpCheck: httpOk });
    expect(r).toMatchObject({ outcome: "promoted", existing: 1, requeued: 1, cards: 1 });
    const x = await alias("X");
    expect(x.source).toBe("pending"); expect(x.verifyAttempts).toBe(1); expect(x.decidedAt).toBeNull(); expect(x.institutionId).toBeNull();
    expect(await ledger("X")).toEqual([]);
    expect((await alias("Y")).source).toBe("llm");
  });
  it("판정 누락 raw(LLM이 빠뜨림)는 pending 유지 + attempts+1(omitted) · 부분 가드: 사람이 먼저 손댄 raw는 판정을 무시", async () => {
    await seedLibraryInstitution(db, "google", { name: "Google", papers: 0 });
    await seedPendingRaw(db, "kept"); await seedPendingRaw(db, "omitted"); await seedPendingRaw(db, "raced");
    const target = await promoteTarget();
    await db.update(institutionAliases).set({ source: "manual" }).where(eq(institutionAliases.raw, "raced"));
    const r = await applyInstitutionVerdict(db, target, promote([dec("kept", "existing", { slug: "google" }), dec("raced", "skip")]), { httpCheck: httpOk });
    expect(r).toMatchObject({ outcome: "promoted", existing: 1, skipped: 0, omitted: 1, cards: 1 });
    const o = await alias("omitted");
    expect(o.source).toBe("pending"); expect(o.verifyAttempts).toBe(1);
    expect((await alias("raced")).source).toBe("manual"); expect(await ledger("raced")).toEqual([]);
  });
  it("noteInstitutionAttempt: promote는 묶음 raw 전부 +1 · profile은 기관 행 +1(§5.6)", async () => {
    await seedPendingRaw(db, "A"); await seedPendingRaw(db, "B");
    const i = await seedLibraryInstitution(db, "google", { papers: 3 });
    await noteInstitutionAttempt(db, await promoteTarget());
    expect((await alias("A")).verifyAttempts).toBe(1); expect((await alias("B")).verifyAttempts).toBe(1);
    expect((await inst("google")).verifyAttempts).toBe(0);
    await noteInstitutionAttempt(db, await profileTarget("google"));
    expect((await inst("google")).verifyAttempts).toBe(1);
    void i;
  });
  it("mode 불일치(promote 대상에 profile 판정)는 failed 무쓰기", async () => {
    await seedPendingRaw(db, "A");
    const r = await applyInstitutionVerdict(db, await promoteTarget(), profile("initial"), { httpCheck: httpOk });
    expect(r.outcome).toBe("failed"); expect((await alias("A")).source).toBe("pending");
  });
});

describe("initial/refresh — 프로필 마커 전이·절·links(§5.5 저자 apply 동형)", () => {
  it("initial: 가드가 checked_at·attempts 0·snapshot 2열을 세우고 · 절 2 create(version ip1·reviewedPaperIds=서재) · links는 httpCheck 생존분만 · outcome profiled", async () => {
    const i = await seedLibraryInstitution(db, "google", { papers: 3 });
    const target = await profileTarget("google");
    const measured: string[] = [];
    const r = await applyInstitutionVerdict(db, target, profile("initial"), { httpCheck: async (u) => (measured.push(u), u === "https://alive.org") });
    expect(r).toMatchObject({ outcome: "profiled", slug: "google", cards: 3, mode: "initial", links: 1, droppedLinks: 1, skippedLocked: 0, changes: 0 });
    expect(measured).toEqual(["https://alive.org", "https://dead.org"]);
    const x = await inst("google");
    expect(x.profileCheckedAt).not.toBeNull(); expect(x.verifyAttempts).toBe(0);
    expect(x.profileSnapshot).toMatchObject({ paperCount: 3 }); expect(x.profileSnapshotAtRefresh).toEqual(x.profileSnapshot);
    expect(x.links).toEqual([{ kind: "homepage", url: "https://alive.org", reason: "공식" }]);
    const secs = await db.select().from(entitySections).where(eq(entitySections.entityId, i.id));
    expect(secs.map((s) => [s.sectionKey, s.text, s.passDVersion]).sort()).toEqual([["definition", "어떤 곳 본문", INSTITUTION_PROFILE_VERSION], ["usage", "궤적 본문", INSTITUTION_PROFILE_VERSION]]);
    const revs = await db.select().from(entityRevisions).where(eq(entityRevisions.entityId, i.id)).orderBy(asc(entityRevisions.sectionKey));
    expect(revs.map((v) => v.action)).toEqual(["create", "create"]);
    expect(revs[0].reviewedPaperIds).toEqual(i.paperIds); expect(revs[0].sourcePaperId).toBeNull();
    expect((await selectInstitutionTargets(db, 50)).verify).toEqual([]); // 수렴
  });
  it("🔴 initial 가드 0행: 선별 뒤 checked_at이 먼저 서거나 흡수되면 failed · 절·links 무쓰기 · 실측은 그 전에 끝난다", async () => {
    const g = await seedLibraryInstitution(db, "google", { papers: 0 });
    const i = await seedLibraryInstitution(db, "brain", { papers: 3 });
    const target = await profileTarget("brain");
    await db.update(institutions).set({ mergedIntoId: g.id }).where(eq(institutions.id, i.id)); // 사용자 흡수 설정과 경쟁
    const measured: string[] = [];
    const r = await applyInstitutionVerdict(db, target, profile("initial"), { httpCheck: async (u) => (measured.push(u), true) });
    expect(r.outcome).toBe("failed"); expect(r.failReason).toContain("사람 우선");
    expect(measured).toHaveLength(2);
    expect((await inst("brain")).profileCheckedAt).toBeNull(); expect((await inst("brain")).links).toBeNull();
    expect(await db.select().from(entitySections).where(eq(entitySections.entityId, i.id))).toEqual([]);
  });
  it("refresh: requested null·snapshot_at_refresh ← 현재 스냅샷·attempts 0 · 절 reason에 diff+changes 접두 · links 교체 · 생존 0건이면 기존 links 유지", async () => {
    const i = await seedLibraryInstitution(db, "meta", { papers: 3, over: { profileCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-05T00:00:00Z"), verifyAttempts: 2, links: [{ kind: "homepage", url: "https://old.org", reason: "옛" }] } });
    const target = await profileTarget("meta");
    const r = await applyInstitutionVerdict(db, target, profile("refresh", { sections: { definition: { text: "새 소개", reason: "r" }, usage: "no_change" }, changes: ["연구소 개편"], links: [{ kind: "research", url: "https://dead.org", reason: "죽음" }] }), { httpCheck: async () => false });
    expect(r).toMatchObject({ outcome: "profiled", mode: "refresh", links: 0, droppedLinks: 1, changes: 1 });
    const x = await inst("meta");
    expect(x.profileRefreshRequestedAt).toBeNull(); expect(x.verifyAttempts).toBe(0);
    expect(x.profileSnapshotAtRefresh).toMatchObject({ paperCount: 3 });
    expect(x.links).toEqual([{ kind: "homepage", url: "https://old.org", reason: "옛" }]); // [] 저장 금지 — 기존값 유지
    const revs = await db.select().from(entityRevisions).where(eq(entityRevisions.entityId, i.id)).orderBy(asc(entityRevisions.sectionKey));
    expect(revs.map((v) => v.action)).toEqual(["create", "no_change"]);
    expect(revs[0].reason).toContain("연구소 개편 · r");
  });
  it("refresh 가드 0행: requested null(사용자 요청 취소)이면 failed 무쓰기", async () => {
    const i = await seedLibraryInstitution(db, "meta", { papers: 3, over: { profileCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-05T00:00:00Z") } });
    const target = await profileTarget("meta");
    await db.update(institutions).set({ profileRefreshRequestedAt: null }).where(eq(institutions.id, i.id));
    const r = await applyInstitutionVerdict(db, target, profile("refresh", { sections: { definition: { text: "새", reason: "r" }, usage: "no_change" } }), { httpCheck: httpOk });
    expect(r.outcome).toBe("failed");
    expect(await db.select().from(entityRevisions).where(eq(entityRevisions.entityId, i.id))).toEqual([]);
    expect((await inst("meta")).profileSnapshotAtRefresh).toBeNull();
  });
});
```
→ 모듈 없음 빨강.

- [ ] **Step 17: apply 구현** `src/verify/institution/apply.ts`
```ts
/**
 * 기관 검증기 — 인입 apply(기관 스펙 §5.5·§5.6). 모든 쓰기를 **한 트랜잭션**, 첫 문장은 **전이 가드 UPDATE**(benchmark/apply.ts:69-82
 * "전이 먼저·사람 우선" · 저자 apply.ts:122-136 계승): 0행이면 아무것도 쓰지 않고 failed 착지(noteAttempt 안 부름 — 사람이 이긴 것은 실패가 아니다).
 *
 * promote: 가드 `UPDATE institution_aliases SET source='llm', decided_at=now() WHERE raw IN (판정 있는 raw) AND source='pending'` —
 *   재지정(manual)·되돌리기·repromote API와 러너가 어느 순서로 겹쳐도 뒤 쓰기가 실패한다. 판정이 **없는** raw(LLM이 빠뜨림)는 가드에 안 싣고
 *   pending 유지 + attempts+1(omitted — 무한 재질문은 attempts 상한이 끊는다). 항목별: existing → 기존 slug의 id(미지 slug면 그 raw만
 *   pending 복귀 + attempts+1 — "기관 아님"이 아니라 "다시 묻는다": requeued) · new → institutions INSERT(slug는 pickInstitutionSlug —
 *   충돌 -N · 같은 묶음 안 같은 이름은 첫 행 재사용 · parent·mergedInto는 **기존 slug만**, 미지 slug는 여기서 null(unknown), 깊이·순환·체인
 *   위반은 resolveHierarchy(src/institutions/hierarchy-guards — T5 API와 한 벌, D2)가 null 강등 → 사유 문구는 demotionLabel 한 벌로
 *   원장 reason에 잇는다) · skip → institution_id null. 항목마다 원장 행(action promote|skip · actor llm · evidence
 *   {batchId, decision, demoted}). 끝에 rebuildPaperInstitutions(tx)(파생 전량 재구축 — §3.4). outcome `promoted`(단위 = 묶음 1).
 * initial/refresh: 저자 apply 동형 — 트랜잭션 앞에 결정론 스냅샷(computeInstitutionSnapshot)·links HTTP 실측·서재 논문 id → 가드
 *   (initial: `profile_checked_at is null` / refresh: `profile_refresh_requested_at is not null` — 둘 다 `merged_into_id is null`)가
 *   마커와 snapshot·snapshot_at_refresh(← 지금 스냅샷)·attempts 0을 한 문장으로 세운다 → applySectionProposals(kind institution,
 *   refresh는 reason에 diff+changes 접두) → links는 생존분만(0건이면 기존값 유지 — [] 저장 금지) → outcome `profiled`(vProfiled 공용).
 *   **profile_snapshot·profile_snapshot_at_refresh의 유일한 생산자는 이 가드 UPDATE다(D13 — T3 재구축은 스냅샷을 쓰지 않는다). 둘 다
 *   apply 시점의 감사값이다 — "마지막 갱신 이후 달라진 것"은 화면(T6 page)·프롬프트(buildProfilePrompt) 모두 computeInstitutionSnapshot을
 *   라이브로 불러 snapshot_at_refresh와 diff한다(D19). 저장값끼리 비교하면 영구 공백.**
 */
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { institutionAliasRevisions, institutionAliases, institutions, paperInstitutions, type InstitutionLink } from "@/db/schema";
import type { Db } from "@/db/client";
import { applySectionProposals, type SectionProposals } from "@/classify/section-write";
import { demotionLabel, resolveHierarchy, type HierarchyNode } from "@/institutions/hierarchy-guards";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import { institutionSlugBase, pickInstitutionSlug } from "@/institutions/slug";
import { computeInstitutionSnapshot, diffInstitutionSnapshots, formatInstitutionDiff } from "@/institutions/snapshot";
import type { VerifyOutcome } from "@/verify/verifier";
import type { InstitutionVerdict, ProfileVerdict, PromoteVerdict } from "./parse";
import { INSTITUTION_PROFILE_VERSION } from "./prompt";
import type { InstitutionTarget, ProfileTarget, PromoteTarget } from "./select";

export type InstitutionApplyDeps = {
  /** URL 생사 실측 — 던지지 않는 계약(VerifierDeps.httpCheck). */
  httpCheck: (url: string) => Promise<boolean>;
};

export type InstitutionApplyResult = VerifyOutcome & {
  mode: InstitutionVerdict["mode"];
  /** promote 집계 — resultLogParts `기존 n·신규 n·기관 아님 n`(+강등·재질문·누락·폐기는 >0일 때만). */
  existing: number; created: number; skipped: number; demoted: number; requeued: number; omitted: number; dropped: number;
  /** profile 집계(저자 동형). */
  links: number; droppedLinks: number; skippedLocked: number; changes: number;
};

const ZERO = { existing: 0, created: 0, skipped: 0, demoted: 0, requeued: 0, omitted: 0, dropped: 0, links: 0, droppedLinks: 0, skippedLocked: 0, changes: 0 };
const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export async function noteInstitutionAttempt(db: Db, target: InstitutionTarget): Promise<void> {
  // 롤백된 트랜잭션 밖 단일 문장(§5.6) — promote는 묶음 raw 전부, profile은 기관 행. 세 버킷 술어 < 3이 기아를 끝낸다.
  if (target.mode === "promote") {
    await db.update(institutionAliases).set({ verifyAttempts: sql`${institutionAliases.verifyAttempts} + 1` }).where(inArray(institutionAliases.raw, target.raws));
  } else {
    await db.update(institutions).set({ verifyAttempts: sql`${institutions.verifyAttempts} + 1` }).where(eq(institutions.id, target.institutionId));
  }
}

/** 저장 전 HTTP 실측 — 실패 항목만 버린다(저자 apply.ts measureLinks 동형·순서 보존). */
async function measureLinks(links: readonly InstitutionLink[], httpCheck: InstitutionApplyDeps["httpCheck"]): Promise<{ alive: InstitutionLink[]; dropped: number }> {
  const alive: InstitutionLink[] = [];
  let dropped = 0;
  for (const l of links) (await httpCheck(l.url)) ? alive.push(l) : dropped++;
  return { alive, dropped };
}

export async function applyInstitutionVerdict(db: Db, target: InstitutionTarget, verdict: InstitutionVerdict, deps: InstitutionApplyDeps): Promise<InstitutionApplyResult> {
  if (target.mode === "promote") {
    if (verdict.mode !== "promote") return { ...ZERO, outcome: "failed", slug: target.batchId, cards: 0, mode: verdict.mode, failReason: "판정 mode 불일치(promote 대상에 profile 판정)" };
    return applyPromote(db, target, verdict);
  }
  if (verdict.mode === "promote") return { ...ZERO, outcome: "failed", slug: target.slug, cards: 0, mode: "promote", failReason: "판정 mode 불일치(profile 대상에 promote 판정)" };
  return applyProfile(db, target, verdict, deps);
}

async function applyPromote(db: Db, target: PromoteTarget, verdict: PromoteVerdict): Promise<InstitutionApplyResult> {
  const base = { ...ZERO, slug: target.batchId, mode: "promote" as const, dropped: verdict.dropped };
  const byRaw = new Map(verdict.decisions.map((d) => [d.raw, d]));
  const decided = target.raws.filter((r) => byRaw.has(r)); // 묶음 순서(raw asc) 유지 — 처리 순서·slug 배정이 결정론
  const omitted = target.raws.filter((r) => !byRaw.has(r));

  return db.transaction(async (tx): Promise<InstitutionApplyResult> => {
    // ── 첫 문장: 전이 가드 UPDATE(사람 우선) — 판정 있는 raw·pending만.
    const guarded = decided.length === 0 ? [] : await tx.update(institutionAliases)
      .set({ source: "llm", decidedAt: new Date() })
      .where(and(inArray(institutionAliases.raw, decided), eq(institutionAliases.source, "pending")))
      .returning({ raw: institutionAliases.raw, beforeId: institutionAliases.institutionId });
    if (guarded.length === 0) return { ...base, outcome: "failed", cards: 0, failReason: "사람 우선(재지정·되돌리기와 경쟁) — 전이 가드 0행" };
    if (omitted.length > 0) {
      await tx.update(institutionAliases).set({ verifyAttempts: sql`${institutionAliases.verifyAttempts} + 1` })
        .where(and(inArray(institutionAliases.raw, omitted), eq(institutionAliases.source, "pending")));
    }

    // 기존 기관 한 번 읽기 — slug→id·계층 노드·점유 slug. 같은 묶음 안 신규 행은 여기에 이어 붙인다(뒤 항목이 앞 신규를 parent로 못 쓰는 것은
    // 의도: 프롬프트가 "기존 slug만"이라 했고, 새 slug는 LLM이 모른다).
    const rows = await tx.select({ id: institutions.id, slug: institutions.slug, parentId: institutions.parentId, mergedIntoId: institutions.mergedIntoId }).from(institutions);
    const nodes = new Map<string, HierarchyNode>(rows.map((r) => [r.id, { parentId: r.parentId, mergedIntoId: r.mergedIntoId }]));
    const idBySlug = new Map(rows.map((r) => [r.slug, r.id]));
    const taken = new Set(rows.map((r) => r.slug));
    const createdByBase = new Map<string, string>();
    const beforeOf = new Map(guarded.map((g) => [g.raw, g.beforeId]));

    let existing = 0, created = 0, skipped = 0, demoted = 0, requeued = 0;
    for (const raw of decided) {
      if (!beforeOf.has(raw)) continue; // 가드에서 빠진 raw(사람이 먼저) — 판정 무시
      const d = byRaw.get(raw)!;
      const notes: string[] = [];
      let afterId: string | null = null;
      let action: "promote" | "skip" = "promote";

      if (d.action === "existing") {
        const id = idBySlug.get(d.slug!);
        if (id == null) {
          // 미지 slug — "기관 아님"이라 단정할 근거가 없다: pending 복귀 + attempts+1(다음 묶음이 다시 묻는다). 원장 행 없음.
          await tx.update(institutionAliases).set({ source: "pending", decidedAt: null, verifyAttempts: sql`${institutionAliases.verifyAttempts} + 1` }).where(eq(institutionAliases.raw, raw));
          requeued++;
          continue;
        }
        afterId = id; existing++;
      } else if (d.action === "new") {
        const baseSlug = institutionSlugBase(d.name!);
        const reuse = createdByBase.get(baseSlug);
        if (reuse != null) {
          afterId = reuse; existing++; notes.push("같은 묶음의 신규 기관 재사용");
        } else {
          // slug → id 해소. 미지 slug는 가드에 닿기 전에 null(unknown — LLM이 목록 밖 slug를 지어낸 것) · 문구는 demotionLabel 한 벌.
          const names = { parentId: d.parent, mergedIntoId: d.mergedInto };
          if (d.parent != null && !idBySlug.has(d.parent)) notes.push(demotionLabel({ field: "parent", reason: "unknown" }, names));
          if (d.mergedInto != null && !idBySlug.has(d.mergedInto)) notes.push(demotionLabel({ field: "mergedInto", reason: "unknown" }, names));
          const h = resolveHierarchy(nodes, null, {
            parentId: d.parent != null ? idBySlug.get(d.parent) ?? null : null,
            mergedIntoId: d.mergedInto != null ? idBySlug.get(d.mergedInto) ?? null : null,
          });
          notes.push(...h.demoted.map((x) => demotionLabel(x, names))); // depth·cycle — 가드가 id로 판정, 문구는 LLM이 준 slug로
          const slug = pickInstitutionSlug(d.name!, taken);
          const [ins] = await tx.insert(institutions).values({ slug, name: d.name!, parentId: h.parentId, mergedIntoId: h.mergedIntoId }).returning({ id: institutions.id });
          taken.add(slug); idBySlug.set(slug, ins.id); nodes.set(ins.id, { parentId: h.parentId, mergedIntoId: h.mergedIntoId }); createdByBase.set(baseSlug, ins.id);
          afterId = ins.id; created++;
          if (notes.length > 0) demoted++;
        }
      } else {
        action = "skip"; skipped++;
      }
      await tx.update(institutionAliases).set({ institutionId: afterId }).where(eq(institutionAliases.raw, raw));
      await tx.insert(institutionAliasRevisions).values({
        raw, action, beforeId: beforeOf.get(raw) ?? null, afterId, actor: "llm",
        reason: [d.reason, ...notes].join(" · "),
        evidence: { batchId: target.batchId, decision: d, demoted: notes },
      });
    }
    await rebuildPaperInstitutions(tx); // 파생 전량 재구축(§3.4 — 별칭이 바뀌는 모든 경로가 같은 트랜잭션에서)
    return { ...base, outcome: "promoted", cards: existing + created + skipped, existing, created, skipped, demoted, requeued, omitted: omitted.length };
  });
}

async function applyProfile(db: Db, target: ProfileTarget, verdict: ProfileVerdict, deps: InstitutionApplyDeps): Promise<InstitutionApplyResult> {
  const base = { ...ZERO, slug: target.slug, mode: verdict.mode };
  const failed = (failReason: string): InstitutionApplyResult => ({ ...base, outcome: "failed", cards: 0, failReason });

  // ── 트랜잭션 앞: 읽기(가드 앞 상태 — diff 기준)·결정론 스냅샷·네트워크(실측).
  const [pre] = await db.select().from(institutions).where(eq(institutions.id, target.institutionId)).limit(1);
  if (!pre) return failed("기관 행 없음");
  const snap = await computeInstitutionSnapshot(db, pre.id);
  const diffPrefix = verdict.mode === "refresh" ? formatInstitutionDiff(diffInstitutionSnapshots(pre.profileSnapshotAtRefresh, snap)) : "";
  let alive: InstitutionLink[] = [];
  let dropped = 0;
  if (verdict.links != null && verdict.links.length > 0) ({ alive, dropped } = await measureLinks(verdict.links, deps.httpCheck));
  const paperIds = (await db.select({ id: paperInstitutions.paperId }).from(paperInstitutions).where(eq(paperInstitutions.institutionId, pre.id))).map((r) => r.id).sort(byCodeUnit);

  return db.transaction(async (tx): Promise<InstitutionApplyResult> => {
    // ── 첫 문장: 전이 가드 UPDATE — 마커·attempts·스냅샷 2열을 한 문장으로.
    const guarded = verdict.mode === "initial"
      ? await tx.update(institutions).set({ profileCheckedAt: new Date(), verifyAttempts: 0, profileSnapshot: snap, profileSnapshotAtRefresh: snap })
          .where(and(eq(institutions.id, pre.id), isNull(institutions.profileCheckedAt), isNull(institutions.mergedIntoId))).returning({ id: institutions.id })
      : await tx.update(institutions).set({ profileRefreshRequestedAt: null, verifyAttempts: 0, profileSnapshot: snap, profileSnapshotAtRefresh: snap })
          .where(and(eq(institutions.id, pre.id), isNotNull(institutions.profileCheckedAt), isNotNull(institutions.profileRefreshRequestedAt), isNull(institutions.mergedIntoId))).returning({ id: institutions.id });
    if (guarded.length === 0) return failed("사람 우선(요청 취소·흡수 설정과 경쟁) — 전이 가드 0행");

    const prefix = [diffPrefix, ...verdict.changes].filter((s) => s !== "").join(" · ");
    const proposals = prefix === "" ? verdict.sections : Object.fromEntries(Object.entries(verdict.sections).map(([k, p]) =>
      [k, p != null && p !== "no_change" ? { ...p, reason: `${prefix} · ${p.reason}` } : p])) as SectionProposals;
    const tally = await applySectionProposals(tx, { kind: "institution", id: pre.id }, proposals,
      { reviewedPaperIds: paperIds, version: INSTITUTION_PROFILE_VERSION, sourcePaperId: null });
    if (alive.length > 0) await tx.update(institutions).set({ links: alive }).where(eq(institutions.id, pre.id)); // 생존 0건이면 기존값 유지([] 저장 금지)
    return { ...base, outcome: "profiled", cards: target.libraryPaperCount, links: alive.length, droppedLinks: dropped, skippedLocked: tally.skippedLocked, changes: verdict.changes.length };
  });
}
```
초록 확인. 무력화 짝(각각 실측 후 복원): 가드 WHERE의 `eq(institutionAliases.source, "pending")` 제거 → "가드 0행"·"부분 가드" 두 테스트만 빨강. `rebuildPaperInstitutions(tx)` 호출 삭제 → "existing/new/skip" 테스트의 links 단언만 빨강. `resolveHierarchy` 결과 대신 입력을 그대로 쓰기 → "강등" 테스트만 빨강.
커밋(D26 규율): `git add src/verify/institution/apply.ts tests/verify/institution-apply.test.ts` → `git commit -F "$TMP/t4-msg.txt"` — 제목 `feat: T4 — 기관 검증기 apply(승격 가드·existing/new/skip·slug -N·계층 강등·원장·재구축 / 프로필 마커 전이·절·links) (§5.5·§5.6)`.

- [ ] **Step 18: factory + 등록 — 실패 테스트** `tests/verify/institution-factory.test.ts` + 기존 핀 2곳 갱신
```ts
// 기관 검증기 조립·등록(기관 스펙 §5.1·§5.6) — runVerify에 [createInstitutionVerifier]만 주입해 훅 두 경로(parse null·apply 예외)와
// promoted/profiled 집계를 실DB로 본다. 실 네트워크 0(httpCheck 스텁 — 러너 closeVerifierDeps가 닫는 자리를 테스트가 대신 닫는다).
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { institutionAliases, institutions } from "@/db/schema";
import { countVerifyTargets, runVerify } from "@/verify/run-verify";
import { VERIFIER_FACTORIES, type VerifierDeps } from "@/verify/verifier";
import { createInstitutionVerifier } from "@/verify/institution/factory";
import { selectInstitutionTargets } from "@/verify/institution/select";
import { seedLibraryInstitution, seedPendingRaw } from "./institution-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const deps: VerifierDeps = { httpCheck: async () => true };
const promoteJson = (raw: string) => JSON.stringify({ decisions: [{ raw, action: "existing", slug: "google", reason: "구글" }] });
const profileJson = JSON.stringify({ sections: { definition: { text: "소개(출처: 홈페이지)", reason: "첫 프로필" }, usage: "no_change" }, links: [] });

describe("createInstitutionVerifier", () => {
  it("등록: VERIFIER_FACTORIES = [benchmark, author, institution](목록 순서 = 예산 우선) · name/allowedTools/targetLabel/cardCount/targetNote", async () => {
    expect(VERIFIER_FACTORIES.map((f) => f(deps).name)).toEqual(["benchmark", "author", "institution"]);
    const v = createInstitutionVerifier(deps);
    expect(v.allowedTools).toEqual(["WebSearch"]);
    await seedPendingRaw(db, "Google Brain"); await seedPendingRaw(db, "Meta");
    await seedLibraryInstitution(db, "google", { papers: 4 });
    const [batch, prof] = (await selectInstitutionTargets(db, 5)).verify;
    expect(v.targetLabel(batch)).toMatch(/^promote-[0-9a-f]{8}$/); expect(v.cardCount(batch)).toBe(2); expect(v.targetNote?.(batch)).toBe("promote · 표기 2건");
    expect(v.targetLabel(prof)).toBe("google"); expect(v.cardCount(prof)).toBe(4); expect(v.targetNote?.(prof)).toBe("initial · 서재 4편");
    expect(v.parse(profileJson)).toBeNull(); // buildPrompt 선행 없이는 mode를 몰라 null
  });
  it("🔴 noteAttempt 경로 1: 파싱 실패 ×3 → 묶음 raw 전부 attempts 3 → 4회차 select 제외 · vUnparsed 집계", async () => {
    await seedPendingRaw(db, "A"); await seedPendingRaw(db, "B");
    for (let i = 1; i <= 3; i++) {
      const tally = await runVerify(db, 5, { callLlm: () => "JSON 아님", httpCheck: deps.httpCheck }, [createInstitutionVerifier]);
      expect(tally.vUnparsed).toBe(1);
      for (const raw of ["A", "B"]) expect((await db.select().from(institutionAliases).where(eq(institutionAliases.raw, raw)))[0].verifyAttempts).toBe(i);
    }
    expect(await countVerifyTargets(db, 5, [createInstitutionVerifier])).toBe(0);
    expect((await db.select().from(institutionAliases).where(eq(institutionAliases.raw, "A")))[0].source).toBe("pending"); // 전이 안 됨
  });
  it("🔴 noteAttempt 경로 2: apply 예외(프로필 — httpCheck 스텁이 던짐)도 기관 행 +1 · failedV 집계 · 마커 안 섬", async () => {
    const i = await seedLibraryInstitution(db, "google", { papers: 3 });
    const logs: string[] = [];
    const raw = JSON.stringify({ sections: {}, links: [{ kind: "homepage", url: "https://x.org", reason: "r" }] });
    const tally = await runVerify(db, 5, { callLlm: () => raw, httpCheck: async () => { throw new Error("boom"); }, log: (m) => logs.push(m) }, [createInstitutionVerifier]);
    expect(tally.failedV).toBe(1);
    expect(logs.some((l) => l.startsWith("실패 institution/google"))).toBe(true);
    const [x] = await db.select().from(institutions).where(eq(institutions.id, i.id));
    expect(x.verifyAttempts).toBe(1); expect(x.profileCheckedAt).toBeNull();
  });
  it("정상 경로: 승격 → vPromoted 1 · 결과 로그 '승격(promote-…)'·'기존 1' / 프로필 → vProfiled 1 · 'initial' · 순차(같은 회차에 둘 다)", async () => {
    await seedLibraryInstitution(db, "google", { papers: 3 });
    await seedPendingRaw(db, "Google Brain");
    const logs: string[] = [];
    const tally = await runVerify(db, 5, { callLlm: (p) => (p.includes('"decisions"') ? promoteJson("Google Brain") : profileJson), httpCheck: deps.httpCheck, log: (m) => logs.push(m) }, [createInstitutionVerifier]);
    expect(tally).toMatchObject({ targetsV: 2, doneV: 2, vPromoted: 1, vProfiled: 1, failedV: 0, vUnparsed: 0 });
    expect(logs.some((l) => /완료\(Pass V\) institution\/promote-[0-9a-f]{8} → 승격\(promote-[0-9a-f]{8}\) — 카드 1장·기존 1·신규 0·기관 아님 0$/.test(l))).toBe(true);
    expect(logs.some((l) => l.includes("완료(Pass V) institution/google → 프로필(google) — 카드 3장·initial"))).toBe(true);
    expect(logs.some((l) => l.startsWith("V 큐 선별(institution) — 어휘 0·명부 0·검증 2종"))).toBe(true);
  });
});
```
기존 핀 갱신: `tests/verify/run-verify.test.ts:229-236`
```ts
  it("VERIFIER_FACTORIES 등록: 벤치마크 팩토리가 목록에 실렸다(다음 검증기의 이음새 — E-Task 3 실체화)", () => {
    // …(주석 무변)
    expect(VERIFIER_FACTORIES).toHaveLength(3); // 저자 T5 + 기관 T4: 벤치마크 → 저자 → 기관(목록 순서 = 예산 우선순위)
    expect(VERIFIER_FACTORIES[0]({ httpCheck: httpOk }).name).toBe("benchmark");
    expect(VERIFIER_FACTORIES[1]({ httpCheck: httpOk }).name).toBe("author");
    expect(VERIFIER_FACTORIES[2]({ httpCheck: httpOk }).name).toBe("institution");
  });
```
`tests/verify/author-factory.test.ts:22-23` — 제목 `[benchmark, author, institution]`, `toEqual(["benchmark", "author", "institution"])`.
실행 → factory 모듈 없음·등록 핀 빨강.

- [ ] **Step 19: factory 구현 + 등록** `src/verify/institution/factory.ts` · `src/verify/verifier.ts`
```ts
/**
 * 기관 검증기 조립(팩토리 — 기관 스펙 §5.1). author/factory.ts 관례: ctx(mode·promote면 묶음 raw)를 클로저로 닫아 계약 시그니처
 * parse(raw)로 어댑트하고, 외부 의존(httpCheck)은 여기서 닫는다. 계약 적합 핀은 verifier.ts VERIFIER_FACTORIES 등록(대입 — 메서드
 * 이변성). 저자 **뒤**(셋째)에 꽂힌다 — 목록 순서 = 예산 우선(§5.1: benchmark → author → institution).
 * resultLogParts(D18 — 스펙 §5.5 문언 보강): promote는 스펙 3칸 `기존 n·신규 n·기관 아님 n`을 **항상** 찍고, 확장 관측 `강등·재질문·누락·폐기`는
 * 각각 >0일 때만 잇는다(벤치마크 droppedLinks·저자 관례 — 깨끗한 회차의 로그 바이트를 바꾸지 않는다). profile은 `<mode>` + links/죽은 링크/잠김/changes >0만.
 */
import type { Db } from "@/db/client";
import type { VerifierDeps, VerifierSelection } from "@/verify/verifier";
import { selectInstitutionTargets, type InstitutionTarget } from "./select";
import { buildInstitutionPrompt } from "./prompt";
import { parseInstitutionVerdict, type InstitutionVerdict, type ParseInstitutionVerdictCtx } from "./parse";
import { applyInstitutionVerdict, noteInstitutionAttempt, type InstitutionApplyResult } from "./apply";

export type InstitutionVerifier = {
  name: string;
  allowedTools: readonly string[] | undefined;
  select(db: Db, limit: number): Promise<VerifierSelection<InstitutionTarget>>;
  buildPrompt(db: Db, target: InstitutionTarget): Promise<string>;
  parse(raw: string): InstitutionVerdict | null;
  apply(db: Db, target: InstitutionTarget, verdict: InstitutionVerdict): Promise<InstitutionApplyResult>;
  applyAutoApprove(db: Db, target: InstitutionTarget): Promise<InstitutionApplyResult>;
  applyAutoReject(db: Db, target: InstitutionTarget): Promise<InstitutionApplyResult>;
  targetLabel(target: InstitutionTarget): string;
  cardCount(target: InstitutionTarget): number;
  resultLogParts(result: InstitutionApplyResult): string[];
  targetNote(target: InstitutionTarget): string;
  noteAttempt(db: Db, target: InstitutionTarget, cause: "unparsed" | "failed"): Promise<void>;
};

const labelOf = (t: InstitutionTarget): string => (t.mode === "promote" ? t.batchId : t.slug);

export function createInstitutionVerifier(deps: VerifierDeps): InstitutionVerifier {
  let ctx: ParseInstitutionVerdictCtx | null = null;
  return {
    name: "institution",
    allowedTools: ["WebSearch"], // 프로필·승격 둘 다(승격은 기관 실재·상위 관계 확인용 — §5.1)
    select: (db, limit) => selectInstitutionTargets(db, limit),
    async buildPrompt(db, target) {
      ctx = target.mode === "promote" ? { mode: "promote", raws: target.raws } : { mode: target.mode };
      return buildInstitutionPrompt(db, target);
    },
    parse(raw) {
      if (ctx == null) return null; // buildPrompt 선행 계약 밖의 호출 — mode를 모르면 판독 불가
      return parseInstitutionVerdict(raw, ctx);
    },
    apply: (db, target, verdict) => applyInstitutionVerdict(db, target, verdict, { httpCheck: deps.httpCheck }),
    // auto 2버킷은 select가 항상 []이라 호출되지 않는다 — 오배선은 던져서 failedV로 표면화(저자 동형).
    applyAutoApprove: async (_db, target) => { throw new Error(`기관 검증기에 auto 버킷 없음: ${labelOf(target)}`); },
    applyAutoReject: async (_db, target) => { throw new Error(`기관 검증기에 auto 버킷 없음: ${labelOf(target)}`); },
    targetLabel: labelOf,
    cardCount: (t) => (t.mode === "promote" ? t.raws.length : t.libraryPaperCount), // 도크 "대상의 단위 수" — 묶음은 표기 수, 프로필은 서재 논문 수
    targetNote: (t) => (t.mode === "promote" ? `promote · 표기 ${t.raws.length}건` : `${t.mode} · 서재 ${t.libraryPaperCount}편`),
    noteAttempt: (db, target) => noteInstitutionAttempt(db, target),
    resultLogParts(r) {
      if (r.mode === "promote") {
        const parts = [`기존 ${r.existing}`, `신규 ${r.created}`, `기관 아님 ${r.skipped}`]; // §5.5 3칸 고정
        if (r.demoted > 0) parts.push(`강등 ${r.demoted}`); // 이하 확장 4칸은 >0일 때만(D18)
        if (r.requeued > 0) parts.push(`재질문 ${r.requeued}`);
        if (r.omitted > 0) parts.push(`누락 ${r.omitted}`);
        if (r.dropped > 0) parts.push(`폐기 ${r.dropped}`);
        return parts;
      }
      const parts: string[] = [r.mode];
      if (r.links > 0) parts.push(`links ${r.links}`);
      if (r.droppedLinks > 0) parts.push(`죽은 링크 ${r.droppedLinks} 버림`);
      if (r.skippedLocked > 0) parts.push(`잠김 ${r.skippedLocked}`);
      if (r.changes > 0) parts.push(`changes ${r.changes}`);
      return parts;
    },
  };
}
```
`src/verify/verifier.ts:29` 뒤 `import { createInstitutionVerifier } from "@/verify/institution/factory";` · `:143-146`:
```ts
export const VERIFIER_FACTORIES: readonly VerifierFactory[] = [
  createBenchmarkVerifier,
  createAuthorVerifier, // 저자 사이클 T5 — 벤치마크 뒤(목록 순서 = 예산 우선, 스펙 §4.1)
  createInstitutionVerifier, // 기관 사이클 T4 — 저자 뒤(기관 스펙 §5.1: benchmark → author → institution)
];
```
`:141` 도크 문장 `기관 검증기도 같은 한 줄(스펙 §2 확장성).` → `기관 검증기(2026-09 T4)가 셋째로 꽂혔다 — 같은 한 줄(스펙 §2 확장성 실증 2회).`
(failed 결과에도 러너가 `resultLogParts(r)`를 부른다 — run-verify.ts:279·306 — ZERO 기본값이라 던지지 않는다.)

- [ ] **Step 20: 무력화(factory)·전량·tsc** — `noteAttempt` 멤버 삭제 → "noteAttempt 경로 1·2"만 빨강 → 복원. `VERIFIER_FACTORIES`에서 셋째 제거 → 등록 핀 3곳(institution-factory·run-verify·author-factory)만 빨강 → 복원. `npx vitest run tests/verify tests/ops tests/institutions` 초록 → `npx tsc --noEmit -p .` 0 → `npx vitest run` 전량(기준선 1911 + 이 태스크 신규 ≈ 40건 · 벤치마크·저자 테스트 무변 — 의식적 갱신 4자리 외 diff 0을 `git diff --stat tests/verify/benchmark-* tests/verify/author-*`로 확인: author-factory.test.ts 1줄뿐).

- [ ] **Step 21: 커밋(factory·등록)** — D26 규율: `git add src/verify/institution/factory.ts src/verify/verifier.ts tests/verify/institution-factory.test.ts tests/verify/run-verify.test.ts tests/verify/author-factory.test.ts` → `git commit -F "$TMP/t4-msg.txt"` — 제목 `feat: T4 — 기관 검증기 팩토리 + VERIFIER_FACTORIES 셋째 등록(benchmark→author→institution) (§5.1)`. 보고에 실측: tsc가 잡은 자리 목록(Step 2·3·4 단계별) · 전량 테스트 수 · 무력화 결과 3건 · 커밋 7건(`git log --oneline -7`에 `T4 —` 접두, 각 메시지에 트레일러 1줄 — `git log -7 --format=%B | grep -c Co-Authored-By` = 7).

---

#### 검증 근거(읽고 확인한 파일:줄)
- `src/verify/verifier.ts:55-57`(VerifyOutcomeKind)·`:50-53`(도크)·`:26-29`(import — author/factory는 type이 아닌 값 import, 순환은 factory 쪽 `import type`으로 회피)·`:143-146`(VERIFIER_FACTORIES) · `:109-115`(noteAttempt 훅 계약)·`:118-130`(VerifierDeps.httpCheck 필수·s2AuthorExists 옵셔널).
- `src/verify/run-verify.ts:56-61`(**closeVerifierDeps가 httpCheck를 defaultHttpCheck로 항상 닫는다** — T4 무변)·`:72-95`(PassVTally·emptyPassVTally)·`:99-103`(OUTCOME_KEY satisfies)·`:125-133`(passVDoneLine 칸 순서)·`:147-152`(라벨 Record)·`:279`·`:306`(failed 결과에도 resultLogParts 호출)·`:293-301`(targetNote·noteAttempt 호출 자리).
- `src/ops/job-runs.ts:70-74`(V 칸)·`:147`(judge의 `pick("promoted","승격")` — 키·라벨 충돌 회피 근거)·`:164-169`(pick 순서) · `scripts/note-run.ts:467-471`(`...vTally` 전개 satisfies).
- `tests/verify/run-verify.test.ts:130-135`·`:229-236`·`:240-259`·`:264-282`·`:284-`(핀 4자리+라벨 테스트) · `tests/ops/job-runs.test.ts:117-129` · `tests/verify/author-factory.test.ts:22-23`.
- 저자 선례: `src/verify/author/select.ts:33-101`(cols·상관 서브쿼리·dedup·count) · `prompt.ts:89-100`(잠금 문법)·`:102-118`(refresh 블록)·`:120-152`(스키마·규율) · `parse.ts:64-77`(str/strArr/sectionsOf)·`:79-93`(extractJson·parseLinks 호출) · `apply.ts:61-67`(measureLinks)·`:83-86`(noteAuthorAttempt)·`:88-160`(트랜잭션 앞 실측 → 가드 UPDATE returning → applySectionProposals → links 생존분·[] 저장 금지) · `factory.ts:29-66`(ctx 클로저·auto 버킷 throw·resultLogParts).
- 재사용 조각: `src/notes/types.ts:100-110`(extractJson)·`:206-217`(toPassDSection export)·**`:248-262`(parseLinks<K>(v, kinds) — 이미 kind 어휘 매개변수화, 추가 일반화 불필요)** · `src/classify/section-write.ts:51`(SectionProposals)·`:82-87`(applySectionProposals(tx: Db, …) — Tx 타입 = Db, 저자 apply가 `db.transaction`의 tx를 그대로 넘긴다) · `src/classify/entity-description.ts:63`(EntityKind = entitySections enum 파생 — T1이 institution을 넣으면 kind "institution"이 tsc 통과)·`:98`(loadEntitySections) · `src/notes/prompts.ts:237-251`(AUTHOR_SECTION_LABEL·PASS_D_SECTION_LABELS Record<EntityKind,…> — T1이 institution 키 추가).
- slug 관례: `src/ingest/authors.ts:13-16`(authorSlug kebab 규칙)·`:24-29`(충돌 `-<id8>` — 기관은 스펙 §3.1 "-N"을 따르므로 접미만 다름, 근거를 slug.ts 도크에 기록) · `src/db/schema.ts:170-172`(0045 백필 -N 관례).
- 테스트 인프라: `tests/helpers/db.ts:7-17`(createTestDb — drizzle/*.sql 전량 적용 → 0047 자동 반영) · `tests/verify/author-fixture.ts:3-4`(시드 관례 — schema·TestDb import 두 줄) · `tests/verify/author-{select,parse,prompt,apply,factory}.test.ts`(단언 문체·targetOf 헬퍼·runVerify 주입 패턴) · **T3 초안 Step 1 `tests/institutions/fixture.ts`**(`seedInstitution(db, slug, {name?, parentId?, mergedIntoId?}) → id` · `seedAlias` · `seedPaper(db, {title, date?, org?}) → id`(status ready · venue 없음) · `seedAuthorRow(db, slug, {name?, currentAffiliation?}) → id` · `linkAuthor(db, paperId, authorId, position, affiliation)`) — Step 9 재수출·확장의 근거(D22).
- 벤치마크 가드 선례: `src/verify/benchmark/apply.ts:69-82`(전이 UPDATE returning 명부 → 그 명부에만 쓰기 — promote의 `guarded` 명부 규율의 원천).
- 커널 3분할 근거: `src/ops/job-runs.ts:108-113`(`SummarizableKey = keyof NoteRunSummary | …` — `pick("vPromoted")`가 필드보다 먼저 들어가면 tsc 빨강 = ⑥) · `:134`(`summarizeRun(summary: Record<string, unknown>)` — 테스트 리터럴은 tsc를 못 깨운다 → 트립와이어가 잡는다) · `scripts/note-run.ts:463-471`·`tests/verify/run-verify.test.ts:249-260`(`...vTally`/`...tally` 전개 satisfies — 전개는 과잉 프로퍼티 검사 없음).
- 결정 반영 근거: SECTION0 D1(slug.ts T4 생성)·D2(`src/institutions/hierarchy-guards.ts` · demoted 구조체 · API 409)·D3(ctx 유니온·dropped·links | null)·D4(promote = 표기 수 · hint ceil/20)·D5(`rebuildPaperInstitutions(db: Db)`)·D13(스냅샷 생산자 T4)·D18(resultLogParts 확장 관례)·D19(라이브 계산)·D21(`INSTITUTION_VERIFY_MAX_ATTEMPTS` schema 원천)·D22(픽스처 재수출 · btrim ASCII 한계)·D26(커밋 -F·트레일러·경로 열거) · HEADER 파일 구조 `:35-36`(slug.ts·hierarchy-guards.ts 두 줄 모두 `src/institutions/`) · T1 초안 `:170-172`(상수 묶음 — `INSTITUTION_VERIFY_MAX_ATTEMPTS`는 D21로 T1이 같은 묶음에 1줄 추가; 출발 조건 grep으로 확인).
- 기타: `tests/verify/run-verify-list.test.ts`는 VERIFIER_FACTORIES를 참조하지 않는다(스텁 팩토리 주입) — 무변. `src/db/schema.ts:4-25`(papers.org·publicationDate·title·venue 컬럼).

#### 계약 이의(초안 이의 8건 — 전부 SECTION0 결정으로 닫혔다. 본문은 결정대로 고쳐져 있다)
1. `parseInstitutionVerdict` ctx 유니온(`{mode:"promote"; raws} | {mode:"initial"|"refresh"}`) — **D3으로 닫힘**(채택 — 묶음 밖 raw 폐기는 파서가).
2. promote verdict `dropped: number` — **D3으로 닫힘**(채택 — 폐기 수는 apply 결과 → resultLogParts).
3. profile verdict `links: InstitutionLink[] | null` — **D3으로 닫힘**(채택 — parseLinks 계약 그대로).
4. `countInstitutionVerifyTargets.promote` = pending 표기 수 — **D4로 닫힘**(채택 — T7 hint `ceil(promote / INSTITUTION_PROMOTE_BATCH)`가 호출 수. Step 11 도크 1줄).
5. `src/institutions/slug.ts` 생성자 — **D1로 닫힘**(T4가 `institutionSlugBase`·`pickInstitutionSlug`를 만든다 · T3는 만들지 않는다 · T5 PATCH `newInstitution`은 import만 — 스킵 조건 삭제, Step 5·6 무조건 실행).
6. 계층 가드 한 벌 — **D2로 닫힘**: 경로는 `src/institutions/hierarchy-guards.ts`(API가 `verify/`를 import하지 않는다 — Step 7·8·17·검증 근거·커밋 add 경로 전부 이동) · `demoted`는 구조체 `{field: "parent"|"mergedInto"; reason: "unknown"|"depth"|"cycle"}[]`(사람 문구는 `demotionLabel` 한 벌 — apply 원장 reason·T5 오류 detail) · T5는 `demoted.length > 0`이면 **409**(`DEPTH_EXCEEDED_ERROR` 문구 T5 소유 — 초안의 "400" 정정, D12).
7. `profile_snapshot`·`profile_snapshot_at_refresh` 생산자 = T4 apply만 — **D13·D19로 닫힘**(T3 재구축은 쓰지 않는다 · 둘 다 감사값 — 화면(T6 page)·프롬프트는 `computeInstitutionSnapshot` 라이브 계산. Step 17 도크에 기록).
8. 기관 파서 PII 게이트 없음 — **D13으로 닫힘**(채택).
9. (검사자 지적) `INSTITUTION_VERIFY_MAX_ATTEMPTS` — **D21로 닫힘**: select.ts 자체 선언 삭제, `@/db/schema`에서 import(Step 10·11·Produces 반영).
10. (검사자 지적) 픽스처 2벌·`btrim` 키 규칙 — **D22로 닫힘**: `tests/verify/institution-fixture.ts`는 T3 픽스처 `export *` + `seedLibraryInstitution`(이름 충돌 회피)·`seedPendingRaw`·`seedAffiliatedPaper` 확장 · `rawOccurrences` 도크에 "ASCII 공백만" 한계(Step 15).
11. (검사자 지적) `resultLogParts` 확장 4칸(강등·재질문·누락·폐기 >0일 때만) — **D18로 닫힘**(계약 이의가 아니라 본문 도크 — Step 19 팩토리 도크·Produces 주석).
12. (검사자 지적) Step 2 크기(3파일 8앵커) — 파일별 3단계(Step 2·3·4)로 분할, 각 단계 tsc 빨강→초록 실측 기록. 커밋은 Step 4 끝 1건.
남은 이의: **없음**.


---


### Task 5: 사용자 API 4종 (K API)

스펙 §6 전부. 저자 사용자 API 4종(`src/app/api/authors/[id]/{refresh,identity,identity-revert,reverify}`)이 동형 선례다 —
**route 얇게 + logic.ts 순수 검증 + 자기 트랜잭션**, 테스트는 route가 아니라 logic을 PGlite로 직접 부른다
(tests/api/author-refresh.test.ts:5 "라우트가 아니라 logic … PGlite로").

**Files:**
- Create:
  - `src/app/api/institutions/institution-api.ts`(네 API 공용 재료 — `author-identity.ts` 자리)
  - `src/app/api/institutions/[id]/refresh/{logic,route}.ts`
  - `src/app/api/institutions/aliases/[raw]/{logic,route}.ts`
  - `src/app/api/institutions/aliases/[raw]/revert/{logic,route}.ts`
  - `src/app/api/institutions/aliases/repromote/{logic,route}.ts`
  - Test: `tests/api/institution-refresh.test.ts` · `tests/api/institution-alias-reassign.test.ts` ·
    `tests/api/institution-alias-revert.test.ts` · `tests/api/institution-repromote.test.ts`
- Modify: 없음(T1 스키마·T3 재구축·T4 slug/계층 가드 모듈은 import만 — **기존 파일 무접촉**이 이 태스크의 성질이다).

**Interfaces:**
- Consumes:
  - T1(`@/db/schema`): `institutions` · `institutionAliases` · `institutionAliasRevisions` · `paperInstitutions`.
  - T1(`@/classify/entity-kind-tables`): `ENTITY_NOT_FOUND.institution = "해당 기관이 없습니다"`.
  - T3(`@/institutions/rebuild`): `rebuildPaperInstitutions(db: Db): Promise<{ links: number }>` —
    **D5**: Tx 별칭 없이 `Db` 하나이고 안에서 스스로 `transaction`을 연다(트랜잭션 안에서 부르면 savepoint).
    T5는 항상 자기 트랜잭션 안에서 부른다.
  - **T4(`@/institutions/slug`) — D1**: `pickInstitutionSlug(name: string, taken: ReadonlySet<string>): string`
    (base → `base-2` → `base-3` … 스펙 §3.1). 내부의 `institutionSlugBase(name)`는 T5가 직접 부르지 않는다.
  - **T4(`@/institutions/hierarchy-guards`) — D2**(경로는 `verify/` 아래가 아니라 `institutions/` 아래다 — API도 쓴다):
    ```ts
    export type HierarchyNode = { parentId: string | null; mergedIntoId: string | null };
    export function resolveHierarchy(
      nodes: ReadonlyMap<string, HierarchyNode>, selfId: string | null,
      input: { parentId: string | null; mergedIntoId: string | null },
    ): { parentId: string | null; mergedIntoId: string | null; demoted: /* 사유 목록 */ readonly unknown[] };
    ```
    T4 apply는 강등(`null` + 사유)으로 쓰고 **T5는 `demoted.length > 0`이면 409**(D2·D12 — 저자 identity API의
    409 관례). T5가 의존하는 것은 `.length`뿐이라 `demoted` 원소가 문자열이든 `{field, reason}`이든 무관하다
    (T4 초안의 구현은 `string[]`).
  - 기존(`@/notes/policy-store`): `updatePolicy(tx, { runNowRequested: true })`.
  - 기존(`@/app/api/authors/[id]/author-identity`): `isUuid` · `runNowResponse` · `RunNowResponse` ·
    `VERIFY_BUDGET_ZERO_WARNING` — **재수출**(복사 금지, D8).
- Produces:
```ts
// src/app/api/institutions/institution-api.ts
export { isUuid, runNowResponse, VERIFY_BUDGET_ZERO_WARNING, type RunNowResponse } from "@/app/api/authors/[id]/author-identity";
export type InstitutionRow = Pick<typeof institutions.$inferSelect,
  "id" | "slug" | "name" | "parentId" | "mergedIntoId" | "profileCheckedAt" | "verifyAttempts" | "profileRefreshRequestedAt">;
export function loadInstitution(db: Db, id: string): Promise<InstitutionRow | null>;
export function loadAlias(db: Db, raw: string): Promise<typeof institutionAliases.$inferSelect | null>;
export function aliasRawParam(raw: string): string;   // encodeURIComponent 한 겹 — 서버·테스트 전용(D9)
export const ALIAS_NOT_FOUND = "해당 별칭이 없습니다";
export const MERGED_BLOCKED_ERROR = "흡수된 기관 — 갱신은 흡수처 기관에서 하세요";
export const PROFILE_PENDING_ERROR = "최초 프로필 대기 — 프로필 검증(러너 기관 검증기 initial)이 끝난 뒤 갱신할 수 있습니다";

// [id]/refresh/logic.ts
export type RefreshResult = RunNowResponse | { ok: false; status: 400 | 404 | 409; error: string };
export function requestInstitutionRefresh(db: Db, id: string): Promise<RefreshResult>;
export type CancelRefreshResult = { ok: true } | { ok: false; status: 400 | 404; error: string };
export function cancelInstitutionRefresh(db: Db, id: string): Promise<CancelRefreshResult>;

// aliases/[raw]/logic.ts
export type ReassignBody = { institutionId: string } | { newInstitution: { name: string; parentSlug?: string | null } };
export type ReassignResult =
  | { ok: true; raw: string; institutionId: string; slug: string; revisionId: string; links: number }
  | { ok: false; status: 400 | 404 | 409; error: string };
export function reassignAlias(db: Db, raw: unknown, body: unknown): Promise<ReassignResult>;
export const MERGED_TARGET_ERROR = "흡수된 기관으로는 재지정할 수 없습니다 — 흡수처 기관을 고르세요";
export const DEPTH_EXCEEDED_ERROR = "상위 기관 깊이 초과 — 최대 2단계입니다";

// aliases/[raw]/revert/logic.ts
export type RevertAliasResult =
  | { ok: true; raw: string; revisionId: string; restoredId: string | null; links: number }
  | { ok: false; status: 400 | 404 | 409; error: string };
export function revertAlias(db: Db, raw: unknown): Promise<RevertAliasResult>;
export const NO_REVERTIBLE_ROW = "되돌릴 수 있는 원장 행이 없습니다(아직 되돌리지 않은 promote/reassign/skip 행만)";
export const REVERT_OF_REVERT_ERROR = "되돌리기 행은 다시 되돌릴 수 없습니다 — 새로 재지정하세요";

// aliases/repromote/logic.ts
export type RepromoteResult =
  | { ok: true; count: number }
  | { ok: false; status: 400; error: string }
  | { ok: false; status: 404; error: string; missing: string[] };
export function repromoteAliases(db: Db, raws: unknown): Promise<RepromoteResult>;
```
- T6이 쓰는 것: **네 logic의 결과 타입뿐이다.** `aliasRawParam`·`MERGED_BLOCKED_ERROR`는 T6이 소비하지 않는다
  (D23: `institution-client.ts`는 `encodeURIComponent` 인라인·자체 `MERGED_BLOCKED_TEXT` — 클라 번들이
  `@/db/schema` 값을 끌 수 없고, 저자 선례도 `AMBIGUOUS_BLOCKED_ERROR`(API)와 `_TEXT`(상태기)가 별개다).
  `aliasRawParam`은 **서버·테스트 전용 핀**으로 남는다(D9).
- T6 `canRevert = latest != null ∧ revertedById == null ∧ action !== "revert"`와 **같은 술어**를 이 태스크의
  `revertAlias`가 서버에서 강제한다(D8 — 화면과 API가 같은 말을 한다).

**제약(구현자):** `claude -p`·codex 실행 금지 · 실DB 쓰기 금지 · dev 서버 재시작·실 네트워크 금지(웹 서버는 LLM·S2·HTTP를
직접 부르지 않는다 — 스펙 §6 마지막 문장·저자 §7 관례. 이 태스크의 네 API는 **플래그·원장·재구축만** 만진다.
검문은 T7 통합 검문의 `grep -rn "callProvider\|httpCheck\|fetch(" src/app/api/institutions` → 0건 — D17).
작업 트리 타 세션 미커밋 파일 무접촉(src/app/inbox/* · src/app/papers/[id]/* · src/app/api/palette/route.ts ·
src/app/review/ · src/graph/mode-copy.ts · src/insights/ · package.json · src/app/terms.ts · src/app/nav-back.ts ·
tests/inbox/ · tests/insights/ · tests/review/ · **tests/graph/mode-copy.test.ts** · tests/home/nav-back.test.ts) —
T5는 새 파일만 만드므로 충돌 면적 0이다(D25). `git add`는 경로 열거(디렉터리 통째 금지),
커밋은 `git commit -F <파일>` + 트레일러(D26). `.claude/`·`output/` 커밋 금지.

---

- [ ] **Step 1: refresh 실패 테스트** `tests/api/institution-refresh.test.ts`:

```ts
/**
 * POST/DELETE /api/institutions/[id]/refresh — 기관 프로필 갱신 요청(기관 스펙 §6 표 1행).
 * 저자 refresh(tests/api/author-refresh.test.ts) 동형: 버튼 = 플래그(profile_refresh_requested_at) +
 * runNowRequested true + attempts 0. 409 둘: 흡수된 기관(merged_into_id not null — select 버킷 2·3이
 * 아예 제외한다) · 최초 프로필 대기(profile_checked_at null — refresh 가드 UPDATE 술어가
 * `profile_refresh_requested_at is not null`이라 세워 봐야 initial 버킷이 먼저 집는다).
 * 순서는 **흡수 먼저**(D8) — 흡수된 기관은 profile_checked_at을 세울 길 자체가 없어 "최초 대기"가 오도한다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { institutions, noteRunPolicy } from "@/db/schema";
import { updatePolicy } from "@/notes/policy-store";
import { requestInstitutionRefresh, cancelInstitutionRefresh } from "@/app/api/institutions/[id]/refresh/logic";
import { MERGED_BLOCKED_ERROR, PROFILE_PENDING_ERROR, VERIFY_BUDGET_ZERO_WARNING } from "@/app/api/institutions/institution-api";

const NIL = "00000000-0000-0000-0000-000000000000";
const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

async function seedInst(db: TestDb, v: { slug?: string; checked?: Date | null; attempts?: number; mergedIntoId?: string | null } = {}) {
  const [i] = await db.insert(institutions).values({
    slug: v.slug ?? "google-deepmind", name: "Google DeepMind",
    profileCheckedAt: v.checked === undefined ? at(1) : v.checked,
    verifyAttempts: v.attempts ?? 0, mergedIntoId: v.mergedIntoId ?? null,
  }).returning();
  return i;
}
const instRow = async (db: TestDb, id: string) => (await db.select().from(institutions).where(eq(institutions.id, id)))[0];
const policyRow = async (db: TestDb) => (await db.select().from(noteRunPolicy).where(eq(noteRunPolicy.id, "default")))[0];

describe("requestInstitutionRefresh — 버튼 = 플래그 + runNowRequested", () => {
  it("uuid 형식이 아니면 400 — DB에 묻기 전에 끊는다", async () => {
    const db = await createTestDb();
    expect(await requestInstitutionRefresh(db, "abc")).toEqual({ ok: false, status: 400, error: "id는 uuid 형식이어야 합니다" });
  });

  it("없는 기관은 404 — ENTITY_NOT_FOUND.institution", async () => {
    const db = await createTestDb();
    expect(await requestInstitutionRefresh(db, NIL)).toEqual({ ok: false, status: 404, error: "해당 기관이 없습니다" });
  });

  it("흡수된 기관은 409 — profile_checked_at이 서 있어도 닫힌다(무쓰기·정책 무접촉)", async () => {
    const db = await createTestDb();
    const parent = await seedInst(db, { slug: "alphabet" });
    const merged = await seedInst(db, { slug: "deepmind-old", mergedIntoId: parent.id });
    expect(await requestInstitutionRefresh(db, merged.id)).toEqual({ ok: false, status: 409, error: MERGED_BLOCKED_ERROR });
    expect((await instRow(db, merged.id)).profileRefreshRequestedAt).toBeNull();
    expect(await policyRow(db)).toBeUndefined(); // updatePolicy는 행을 만든다 — 안 불렸다는 증거
  });

  it("흡수 ∧ 최초 대기가 겹치면 '흡수' 문구가 이긴다 — 순서 핀(D8)", async () => {
    const db = await createTestDb();
    const parent = await seedInst(db, { slug: "alphabet" });
    const merged = await seedInst(db, { slug: "dm-old", checked: null, mergedIntoId: parent.id });
    expect((await requestInstitutionRefresh(db, merged.id) as { error: string }).error).toBe(MERGED_BLOCKED_ERROR);
  });

  it("profile_checked_at이 null이면 409 '최초 프로필 대기' — 플래그·정책 모두 무쓰기", async () => {
    const db = await createTestDb();
    const i = await seedInst(db, { checked: null });
    expect(await requestInstitutionRefresh(db, i.id)).toEqual({ ok: false, status: 409, error: PROFILE_PENDING_ERROR });
    expect((await instRow(db, i.id)).profileRefreshRequestedAt).toBeNull();
    expect(await policyRow(db)).toBeUndefined();
  });

  it("정상: requested_at 세팅·verify_attempts 0 리셋·runNowRequested true·예산 0이면 warning", async () => {
    const db = await createTestDb();
    const i = await seedInst(db, { attempts: 3 }); // 3회 실패 뒤 버튼 = 리셋(§5.6)
    expect(await requestInstitutionRefresh(db, i.id)).toEqual({ ok: true, policyVerifyLimit: 0, warning: VERIFY_BUDGET_ZERO_WARNING });
    const row = await instRow(db, i.id);
    expect(row.profileRefreshRequestedAt).toBeInstanceOf(Date);
    expect(row.verifyAttempts).toBe(0);
    expect(row.profileCheckedAt).toEqual(at(1)); // 마커 유지 — 갱신은 최초 버킷과 무관
    expect((await policyRow(db)).runNowRequested).toBe(true);
  });

  it("예산 ≥ 1이면 warning 키 자체가 없다 · 두 번 눌러도 멱등", async () => {
    const db = await createTestDb();
    await updatePolicy(db, { verifyLimitPerRun: 5 });
    const i = await seedInst(db);
    const r = await requestInstitutionRefresh(db, i.id);
    expect(r).toEqual({ ok: true, policyVerifyLimit: 5 });
    expect("warning" in r).toBe(false);
    expect((await requestInstitutionRefresh(db, i.id)).ok).toBe(true);
  });
});

describe("cancelInstitutionRefresh — 상태기 requested의 '요청 취소'", () => {
  it("requested_at만 null로 · runNowRequested는 안 건드린다(false는 러너 몫)", async () => {
    const db = await createTestDb();
    const i = await seedInst(db);
    await requestInstitutionRefresh(db, i.id);
    expect(await cancelInstitutionRefresh(db, i.id)).toEqual({ ok: true });
    expect((await instRow(db, i.id)).profileRefreshRequestedAt).toBeNull();
    expect((await policyRow(db)).runNowRequested).toBe(true);
  });

  it("uuid 아님 400 · 없는 기관 404 · 흡수 기관도 취소는 열려 있다(플래그 내리기는 해롭지 않다)", async () => {
    const db = await createTestDb();
    expect((await cancelInstitutionRefresh(db, "x")).ok).toBe(false);
    expect(await cancelInstitutionRefresh(db, NIL)).toEqual({ ok: false, status: 404, error: "해당 기관이 없습니다" });
    const p = await seedInst(db, { slug: "alphabet" });
    const m = await seedInst(db, { slug: "dm-old", mergedIntoId: p.id });
    expect(await cancelInstitutionRefresh(db, m.id)).toEqual({ ok: true });
  });
});
```
실행 `npx vitest run tests/api/institution-refresh.test.ts` → 기대: `Cannot find module '@/app/api/institutions/[id]/refresh/logic'`로 파일 전체 빨강.

---

- [ ] **Step 2: 공용 재료 + refresh logic 구현** `src/app/api/institutions/institution-api.ts`:

```ts
/**
 * 기관 사용자 API 4종(refresh·aliases PATCH·revert·repromote)의 공용 재료 — 기관 스펙 §6 "route 얇게 +
 * logic 순수 검증 + 트랜잭션". 저자 쪽 `src/app/api/authors/[id]/author-identity.ts`의 자리이고, 같은 규율을
 * 따른다: **쓰기는 여기 없다**(각 logic이 자기 트랜잭션에서 — 원장 행·aliases 갱신·재구축이 한 트랜잭션이
 * 아니면 원장이 일어나지 않은 매핑을 주장한다).
 *
 * uuid 검증·runNow 응답은 kind 중립이라 저자 모듈에서 **재수출**한다(복사 금지 — author-identity.ts:71이
 * `s2IdTakenByOther`를 verify/author에서 재수출하는 것과 같은 수법. 문구가 두 벌이면 T6의
 * EntityRefreshButton이 kind마다 다른 warning을 읽게 된다).
 *
 * 트립와이어: 러너 apply(src/verify/institution/apply.ts — T4)와 이 API는 같은 institution_aliases 행을 두고
 * 경쟁한다. apply의 첫 문장이 `… WHERE source='pending'` 가드 UPDATE라(§5.5), 사용자가 먼저 manual로
 * 재지정했으면 0행 → failed 착지로 사람 판정이 이긴다.
 */
import { eq } from "drizzle-orm";
import { institutionAliases, institutions } from "@/db/schema";
import type { Db } from "@/db/client";

export {
  isUuid, runNowResponse, VERIFY_BUDGET_ZERO_WARNING, type RunNowResponse,
} from "@/app/api/authors/[id]/author-identity";

/** 네 API가 검증에 쓰는 컬럼만(K 소유 마커 층). 스냅샷·links(C·V 소유)는 읽지 않는다. */
export type InstitutionRow = Pick<
  typeof institutions.$inferSelect,
  "id" | "slug" | "name" | "parentId" | "mergedIntoId" | "profileCheckedAt" | "verifyAttempts" | "profileRefreshRequestedAt"
>;

export async function loadInstitution(db: Db, id: string): Promise<InstitutionRow | null> {
  const [row] = await db
    .select({
      id: institutions.id, slug: institutions.slug, name: institutions.name,
      parentId: institutions.parentId, mergedIntoId: institutions.mergedIntoId,
      profileCheckedAt: institutions.profileCheckedAt, verifyAttempts: institutions.verifyAttempts,
      profileRefreshRequestedAt: institutions.profileRefreshRequestedAt,
    })
    .from(institutions).where(eq(institutions.id, id)).limit(1);
  return row ?? null;
}

export async function loadAlias(db: Db, raw: string): Promise<typeof institutionAliases.$inferSelect | null> {
  const [row] = await db.select().from(institutionAliases).where(eq(institutionAliases.raw, raw)).limit(1);
  return row ?? null;
}

/**
 * raw → URL 경로 세그먼트(스펙 §6 마지막 문단). **서버는 디코드하지 않는다** — Next App Router가 params를
 * 이미 한 겹 디코드해서 준다. 여기서 한 번 더 `decodeURIComponent`를 걸면(저자 `[slug]` 페이지의 관례 —
 * src/app/authors/[slug]/page.tsx:32) 슬러그처럼 `%`가 없는 값엔 무해하지만, raw는 원문 소속 문자열이라
 * `%`가 실제로 들어올 수 있다: "50% Institute" → 인코드 "50%25 Institute" → Next 디코드 "50% Institute" →
 * 두 번째 디코드가 URIError로 던진다(500). 그래서 왕복의 정본은 **인코드 한 겹**뿐이고, 이 함수가 그 원천이다.
 *
 * 소비자: 이 모듈의 테스트(왕복 핀)와 서버 쪽 링크 생성뿐이다(D9·D23). T6 클라이언트는 `@/db/schema` 값을
 * 번들에 끌 수 없어 `encodeURIComponent`를 인라인으로 쓴다 — 같은 한 겹이라 규칙은 하나다.
 */
export function aliasRawParam(raw: string): string {
  return encodeURIComponent(raw);
}

export const ALIAS_NOT_FOUND = "해당 별칭이 없습니다";
export const MERGED_BLOCKED_ERROR = "흡수된 기관 — 갱신은 흡수처 기관에서 하세요";
export const PROFILE_PENDING_ERROR = "최초 프로필 대기 — 프로필 검증(러너 기관 검증기 initial)이 끝난 뒤 갱신할 수 있습니다";
```

`src/app/api/institutions/[id]/refresh/logic.ts`:

```ts
/**
 * POST/DELETE /api/institutions/[id]/refresh 본체(기관 스펙 §6 표 1행) — 저자 refresh/logic.ts 동형.
 * 버튼은 **플래그 + runNowRequested**다. 웹은 LLM을 부르지 않는다 — 실제 갱신은 다음 러너 틱의 기관
 * 검증기 refresh 버킷(§5.2 버킷 2)이 한다.
 *
 * 검증 순서: uuid(400) → 존재(404) → merged_into_id IS NULL(409 — 흡수된 기관은 §5.2 버킷 2·3 술어가
 * 아예 제외한다: 플래그를 세워도 영원히 안 집힌다. 탈출구는 흡수처 기관의 갱신 버튼이다) →
 * profile_checked_at NOT NULL(409 — 최초 프로필이 아직이면 initial 버킷의 몫이다).
 * **흡수를 먼저** 보는 이유(D8): 흡수된 기관은 checked_at을 세울 경로 자체가 없어 "최초 대기" 안내가
 * "기다리면 된다"는 거짓을 말한다.
 *
 * 트랜잭션: profile_refresh_requested_at = now · verify_attempts = 0(3회 실패 뒤 버튼이 리셋 — §5.6) ·
 * updatePolicy({ runNowRequested: true })(정책 API "true로만" 규칙 — 저자 refresh와 같은 명시 예외).
 */
import { eq } from "drizzle-orm";
import { institutions } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_NOT_FOUND } from "@/classify/entity-kind-tables";
import { updatePolicy } from "@/notes/policy-store";
import {
  isUuid, loadInstitution, runNowResponse, MERGED_BLOCKED_ERROR, PROFILE_PENDING_ERROR, type RunNowResponse,
} from "../../institution-api";

export type RefreshResult = RunNowResponse | { ok: false; status: 400 | 404 | 409; error: string };

export async function requestInstitutionRefresh(db: Db, institutionId: string): Promise<RefreshResult> {
  if (!isUuid(institutionId)) return { ok: false, status: 400, error: "id는 uuid 형식이어야 합니다" };
  const row = await loadInstitution(db, institutionId);
  if (row == null) return { ok: false, status: 404, error: ENTITY_NOT_FOUND.institution };
  if (row.mergedIntoId != null) return { ok: false, status: 409, error: MERGED_BLOCKED_ERROR };
  if (row.profileCheckedAt == null) return { ok: false, status: 409, error: PROFILE_PENDING_ERROR };

  // 플래그와 runNow가 한 트랜잭션(저자 refresh:41 근거) — 둘 중 하나만 남으면 "죽어 보이는 버튼"이다.
  const policy = await db.transaction(async (tx) => {
    await tx.update(institutions)
      .set({ profileRefreshRequestedAt: new Date(), verifyAttempts: 0 })
      .where(eq(institutions.id, institutionId));
    return updatePolicy(tx, { runNowRequested: true });
  });
  return runNowResponse(policy);
}

export type CancelRefreshResult = { ok: true } | { ok: false; status: 400 | 404; error: string };

/**
 * 상태기 requested 단계의 "요청 취소" — 플래그만 내린다. runNowRequested는 **건드리지 않는다**(웹은
 * false를 못 세운다 — 정책 API 규칙; 러너가 깨어나 대상 0건이면 그냥 끝난다). 흡수 기관도 막지 않는다:
 * 플래그를 내리는 것은 어떤 상태에서도 해롭지 않다(요청 자체를 거둬들이는 행위).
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
실행 `npx vitest run tests/api/institution-refresh.test.ts` → 전부 초록.

---

- [ ] **Step 3: refresh route(얇게) + 타입 + 커밋** `src/app/api/institutions/[id]/refresh/route.ts`:

```ts
/**
 * POST /api/institutions/[id]/refresh — 기관 프로필 갱신 요청(기관 스펙 §6). 저자 refresh route와 같은 얇기:
 * 검증·트랜잭션은 ./logic.ts.
 *
 * POST   → 갱신 요청(플래그 + runNowRequested) → { ok, policyVerifyLimit, warning? }
 * DELETE → 요청 취소(플래그 null — 상태기 requested의 "요청 취소") → { ok }
 *
 * 경로 주의: 형제 세그먼트 `aliases`(정적)가 `[id]`(동적)보다 우선한다 — Next 라우팅 규칙. id는 uuid라
 * "aliases"와 겹칠 수 없어 실제 가림은 없다.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { cancelInstitutionRefresh, requestInstitutionRefresh } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const result = await requestInstitutionRefresh(db, id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const result = await cancelInstitutionRefresh(db, id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}
```
`npx tsc --noEmit -p .` → 0 오류.
커밋(D26 — `-F` 파일 + 트레일러, add 경로 열거):
```
git add src/app/api/institutions/institution-api.ts \
        "src/app/api/institutions/[id]/refresh/logic.ts" \
        "src/app/api/institutions/[id]/refresh/route.ts" \
        tests/api/institution-refresh.test.ts
git commit -F <msg 파일>
```
`<msg 파일>`(BOM 금지) — 제목 `feat: T5 — 기관 갱신 API(플래그+runNow·409 흡수/최초 대기·취소) + 공용 재료 (§6)`,
빈 줄, 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`.

---

- [ ] **Step 4: 재지정 실패 테스트** `tests/api/institution-alias-reassign.test.ts`:

```ts
/**
 * PATCH /api/institutions/aliases/[raw] — 별칭 재지정(기관 스펙 §6 표 2행). body 두 형태:
 * { institutionId } | { newInstitution: { name, parentSlug? } }. 한 트랜잭션에서
 * aliases UPDATE(source=manual·decided_at=now·attempts 0) + revisions(reassign·actor user·before/after)
 * + (새 기관이면) institutions INSERT(pickInstitutionSlug 충돌 -N · resolveHierarchy 깊이 가드)
 * + rebuildPaperInstitutions.
 * manual은 규칙 재적용·LLM이 덮지 않는다(§3.2) — 그래서 이 API의 산출물은 source 하나로 보호된다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, institutionAliases, institutionAliasRevisions, institutions, paperAuthors, paperInstitutions, papers } from "@/db/schema";
import { reassignAlias, DEPTH_EXCEEDED_ERROR, MERGED_TARGET_ERROR } from "@/app/api/institutions/aliases/[raw]/logic";
import { ALIAS_NOT_FOUND, aliasRawParam } from "@/app/api/institutions/institution-api";

const NIL = "00000000-0000-0000-0000-000000000000";
const RAW = "Google DeepMind, London";

async function seedInst(db: TestDb, v: { slug: string; name?: string; parentId?: string | null; mergedIntoId?: string | null }) {
  const [i] = await db.insert(institutions).values({
    slug: v.slug, name: v.name ?? v.slug, parentId: v.parentId ?? null, mergedIntoId: v.mergedIntoId ?? null,
  }).returning();
  return i;
}
async function seedAlias(db: TestDb, raw: string, institutionId: string | null, source: "pending" | "rule" | "llm" | "manual" = "llm") {
  const [a] = await db.insert(institutionAliases).values({ raw, institutionId, source, layer: "author_affiliation" }).returning();
  return a;
}
/** raw를 소속으로 쓰는 논문 1편 — 재구축이 실제로 링크를 만드는지 보려면 원천 행이 있어야 한다. */
async function seedPaperWith(db: TestDb, affiliation: string) {
  const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
  const [a] = await db.insert(authors).values({ name: "A", slug: "a" }).returning();
  await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: 0, affiliation });
  return p;
}
const aliasRow = async (db: TestDb, raw: string) => (await db.select().from(institutionAliases).where(eq(institutionAliases.raw, raw)))[0];
const revRows = async (db: TestDb, raw: string) => db.select().from(institutionAliasRevisions).where(eq(institutionAliasRevisions.raw, raw));

describe("reassignAlias — 입력 검증(무쓰기)", () => {
  it("raw가 빈 문자열이면 400 · body가 두 형태 밖이면 400", async () => {
    const db = await createTestDb();
    expect((await reassignAlias(db, "", { institutionId: NIL })).ok).toBe(false);
    expect(await reassignAlias(db, RAW, {})).toEqual({
      ok: false, status: 400,
      error: "body는 { institutionId } 또는 { newInstitution: { name, parentSlug? } } 하나여야 합니다",
    });
    // 둘 다 실으면 400 — 화이트리스트는 "정확히 하나"다
    expect((await reassignAlias(db, RAW, { institutionId: NIL, newInstitution: { name: "X" } })).ok).toBe(false);
    expect((await reassignAlias(db, RAW, { institutionId: "not-uuid" })).ok).toBe(false);
    expect((await reassignAlias(db, RAW, { newInstitution: { name: "   " } })).ok).toBe(false);
  });

  it("없는 별칭은 404 · 없는 기관은 404 — 별칭을 먼저 본다", async () => {
    const db = await createTestDb();
    const i = await seedInst(db, { slug: "meta" });
    expect(await reassignAlias(db, RAW, { institutionId: i.id })).toEqual({ ok: false, status: 404, error: ALIAS_NOT_FOUND });
    await seedAlias(db, RAW, null, "pending");
    expect(await reassignAlias(db, RAW, { institutionId: NIL })).toEqual({ ok: false, status: 404, error: "해당 기관이 없습니다" });
  });

  it("흡수된 기관으로는 재지정 불가 409(D8) — 재구축이 흡수처로 접어버려 별칭만 죽은 행을 가리킨다", async () => {
    const db = await createTestDb();
    const alive = await seedInst(db, { slug: "alphabet" });
    const dead = await seedInst(db, { slug: "dm-old", mergedIntoId: alive.id });
    await seedAlias(db, RAW, null, "pending");
    expect(await reassignAlias(db, RAW, { institutionId: dead.id })).toEqual({ ok: false, status: 409, error: MERGED_TARGET_ERROR });
    expect((await aliasRow(db, RAW)).source).toBe("pending"); // 무쓰기
    expect(await revRows(db, RAW)).toEqual([]);
  });
});

describe("reassignAlias — 기존 기관으로", () => {
  it("source=manual·decided_at·attempts 0 · revisions(reassign·user·before/after) · 재구축까지 한 트랜잭션", async () => {
    const db = await createTestDb();
    const wrong = await seedInst(db, { slug: "meta", name: "Meta" });
    const right = await seedInst(db, { slug: "google-deepmind", name: "Google DeepMind" });
    await db.insert(institutionAliases).values({ raw: RAW, institutionId: wrong.id, source: "llm", layer: "author_affiliation", verifyAttempts: 2 });
    const paper = await seedPaperWith(db, RAW);

    const r = await reassignAlias(db, RAW, { institutionId: right.id });
    expect(r.ok).toBe(true);
    expect(r).toMatchObject({ raw: RAW, institutionId: right.id, slug: "google-deepmind", links: 1 });

    const alias = await aliasRow(db, RAW);
    expect(alias.institutionId).toBe(right.id);
    expect(alias.source).toBe("manual");
    expect(alias.verifyAttempts).toBe(0);
    expect(alias.decidedAt).toBeInstanceOf(Date);

    const [rev] = await revRows(db, RAW);
    expect(rev).toMatchObject({ action: "reassign", actor: "user", beforeId: wrong.id, afterId: right.id });

    const links = await db.select().from(paperInstitutions).where(eq(paperInstitutions.paperId, paper.id));
    expect(links).toEqual([{ paperId: paper.id, institutionId: right.id, via: "author_affiliation", authorCount: 1 }]);
  });

  it("같은 기관으로 다시 지정해도 통과 — llm 판정을 manual로 고정하는 정당한 행위(before==after 원장 행)", async () => {
    const db = await createTestDb();
    const i = await seedInst(db, { slug: "meta" });
    await seedAlias(db, RAW, i.id, "llm");
    expect((await reassignAlias(db, RAW, { institutionId: i.id })).ok).toBe(true);
    expect((await aliasRow(db, RAW)).source).toBe("manual");
    const [rev] = await revRows(db, RAW);
    expect([rev.beforeId, rev.afterId]).toEqual([i.id, i.id]);
  });
});

describe("reassignAlias — 새 기관 생성", () => {
  it("slug는 pickInstitutionSlug(name, taken)·충돌이면 -2 · parentSlug 연결 · 링크 재구축", async () => {
    const db = await createTestDb();
    await seedInst(db, { slug: "meta", name: "Meta" });        // slug 선점
    const parent = await seedInst(db, { slug: "alphabet", name: "Alphabet" });
    await seedAlias(db, RAW, null, "pending");
    await seedPaperWith(db, RAW);

    const r = await reassignAlias(db, RAW, { newInstitution: { name: "Meta", parentSlug: "alphabet" } });
    expect(r).toMatchObject({ ok: true, slug: "meta-2", links: 1 });
    const [created] = await db.select().from(institutions).where(eq(institutions.slug, "meta-2"));
    expect(created).toMatchObject({ name: "Meta", parentId: parent.id, profileCheckedAt: null, verifyAttempts: 0 });
    const [rev] = await revRows(db, RAW);
    expect(rev).toMatchObject({ action: "reassign", actor: "user", beforeId: null, afterId: created.id });
  });

  it("parentSlug가 없으면 404 · 상위의 상위가 있으면 409 깊이 초과(INSTITUTION_MAX_DEPTH=2) — 둘 다 무쓰기", async () => {
    const db = await createTestDb();
    const root = await seedInst(db, { slug: "alphabet" });
    const mid = await seedInst(db, { slug: "google", parentId: root.id });
    await seedAlias(db, RAW, null, "pending");

    expect(await reassignAlias(db, RAW, { newInstitution: { name: "X", parentSlug: "nope" } }))
      .toEqual({ ok: false, status: 404, error: "상위 기관 slug를 찾을 수 없습니다: nope" });
    // resolveHierarchy(nodes, null, { parentId: google, … }) → chainDepth(google)=2, +1 > 2 → demoted 1건 → 409(D2·D12)
    expect(await reassignAlias(db, RAW, { newInstitution: { name: "X", parentSlug: "google" } }))
      .toEqual({ ok: false, status: 409, error: DEPTH_EXCEEDED_ERROR });
    expect(await db.select().from(institutions).where(eq(institutions.slug, "x"))).toEqual([]);
    expect(await revRows(db, RAW)).toEqual([]);
    expect(mid.parentId).toBe(root.id);
  });

  it("parentSlug 생략·null이면 최상위로 만든다", async () => {
    const db = await createTestDb();
    await seedAlias(db, RAW, null, "pending");
    const r = await reassignAlias(db, RAW, { newInstitution: { name: "Fresh Lab" } });
    expect(r).toMatchObject({ ok: true, slug: "fresh-lab" });
    const [created] = await db.select().from(institutions).where(eq(institutions.slug, "fresh-lab"));
    expect(created.parentId).toBeNull();
  });
});

describe("aliasRawParam — 경로 왕복(스펙 §6 마지막 문단 · D9)", () => {
  it("인코드는 한 겹 · 디코드 한 번이면 원문(서버는 재디코드하지 않는다)", () => {
    for (const raw of ["Google DeepMind, London", "MIT / CSAIL", "50% Institute", "A&B 연구소", "École Normale", "x#y?z"]) {
      expect(decodeURIComponent(aliasRawParam(raw))).toBe(raw);
      expect(aliasRawParam(raw)).not.toContain(" ");
    }
    // 두 번 디코드는 던진다 — 서버가 decodeURIComponent를 한 번 더 걸면 안 되는 이유의 핀
    expect(() => decodeURIComponent(decodeURIComponent(aliasRawParam("50% Institute")))).toThrow();
  });
});
```
실행 `npx vitest run tests/api/institution-alias-reassign.test.ts` → 모듈 없음으로 전체 빨강.

---

- [ ] **Step 5: 재지정 logic 구현** `src/app/api/institutions/aliases/[raw]/logic.ts`:

```ts
/**
 * PATCH /api/institutions/aliases/[raw] 본체(기관 스펙 §6 표 2행) — 사람이 별칭의 귀속을 정한다.
 * LLM 승격(§5.5 promote)의 수동 탈출구이자 교정 경로다.
 *
 * body는 **화이트리스트 두 형태 중 정확히 하나**: { institutionId }(기존 기관) |
 * { newInstitution: { name, parentSlug? } }(새 기관). 둘 다 싣거나 둘 다 없으면 400 —
 * identity/route.ts의 `action은 setS2만 허용됩니다`와 같은 규율(어휘 밖은 DB에 묻기 전에 끊는다).
 *
 * 한 트랜잭션(스펙 §6 "재구축 — 한 트랜잭션"):
 *   ① institutions **전량 1회 읽기** → 계층 노드 맵(id → parent/merged) · 점유 slug 집합 · slug→id.
 *      T4 apply(src/verify/institution/apply.ts Step 15)가 같은 세 자료를 같은 방식으로 만든다 —
 *      **slug 문법도 계층 판정도 한 원천**이다(D1·D2). 두 경로가 제 나름의 slug를 만들면 같은 이름이
 *      `meta-2`와 `meta-3`로 갈라진다.
 *   ② (새 기관이면) `resolveHierarchy(nodes, null, { parentId, mergedIntoId: null })` →
 *      **강등이 하나라도 있으면 409**(사람 입력은 강등하지 않고 거부한다 — apply는 llm 판정이라 강등이 맞고,
 *      여기선 사용자가 고른 상위가 조용히 사라지면 안 된다). 새 행은 자식이 없고 selfId도 없어 자기참조·순환은
 *      구조적으로 불가능하고, parentSlug는 ①의 idBySlug로 이미 존재를 확인했으므로 남는 사유는 **깊이**뿐이다
 *      → 문구는 DEPTH_EXCEEDED_ERROR 하나로 족하다. 이어서 `pickInstitutionSlug(name, taken)` → INSERT.
 *   ③ institution_aliases UPDATE — institution_id · source='manual' · decided_at=now · verify_attempts=0
 *      (manual은 규칙 재적용·LLM이 덮지 않는다 §3.2. attempts 0은 이 행이 repromote로 되돌아올 때
 *       깨끗한 0에서 시작하게 한다 — 승격 버킷 술어는 source='pending'이라 지금은 무해하다)
 *   ④ institution_alias_revisions INSERT — action 'reassign' · actor 'user' · before_id/after_id
 *      (되돌리기의 단위는 **행**이다 — 컬럼 이전값 하나는 2회 이상 재지정의 이력을 잃는다, 저자 §3.2 근거)
 *   ⑤ rebuildPaperInstitutions(tx) — 파생 테이블의 원천은 이 함수 하나다(§3.4 "증분 갱신 없음").
 *      rebuild는 스스로 transaction을 열지만(D5) 여기선 savepoint로 접힌다.
 *
 * 가드 하나 더: 흡수된 기관으로는 재지정 불가(409 — 재구축이 흡수처로 접으므로 별칭만 죽은 행을 가리킨다).
 *
 * 같은 기관으로의 재지정은 **오류가 아니다** — "llm 판정을 manual로 고정"이 정당한 사용자 의도다
 * (before==after 원장 행이 남고, 되돌리기는 그 행을 그대로 되감는다).
 */
import { eq } from "drizzle-orm";
import { institutionAliases, institutionAliasRevisions, institutions } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_NOT_FOUND } from "@/classify/entity-kind-tables";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import { pickInstitutionSlug } from "@/institutions/slug";
import { resolveHierarchy, type HierarchyNode } from "@/institutions/hierarchy-guards";
import { isUuid, loadAlias, ALIAS_NOT_FOUND } from "../../institution-api";

export type ReassignBody = { institutionId: string } | { newInstitution: { name: string; parentSlug?: string | null } };
export type ReassignResult =
  | { ok: true; raw: string; institutionId: string; slug: string; revisionId: string; links: number }
  | { ok: false; status: 400 | 404 | 409; error: string };

export const MERGED_TARGET_ERROR = "흡수된 기관으로는 재지정할 수 없습니다 — 흡수처 기관을 고르세요";
export const DEPTH_EXCEEDED_ERROR = "상위 기관 깊이 초과 — 최대 2단계입니다";
const BODY_SHAPE_ERROR = "body는 { institutionId } 또는 { newInstitution: { name, parentSlug? } } 하나여야 합니다";

/** 화이트리스트 — 정확히 한 형태. 형식 오류는 DB·트랜잭션 앞에서 끊는다. */
function readBody(body: unknown): ReassignBody | null {
  if (typeof body !== "object" || body == null) return null;
  const b = body as { institutionId?: unknown; newInstitution?: unknown };
  const hasId = "institutionId" in b, hasNew = "newInstitution" in b;
  if (hasId === hasNew) return null;                       // 둘 다 또는 둘 다 아님
  if (hasId) return isUuid(b.institutionId) ? { institutionId: b.institutionId } : null;
  const n = b.newInstitution as { name?: unknown; parentSlug?: unknown } | null;
  if (typeof n !== "object" || n == null) return null;
  if (typeof n.name !== "string" || n.name.trim() === "") return null;
  if (n.parentSlug != null && typeof n.parentSlug !== "string") return null;
  return { newInstitution: { name: n.name.trim(), parentSlug: (n.parentSlug as string | null | undefined) ?? null } };
}

export async function reassignAlias(db: Db, raw: unknown, body: unknown): Promise<ReassignResult> {
  if (typeof raw !== "string" || raw.trim() === "") {
    return { ok: false, status: 400, error: "raw는 비어 있지 않은 문자열이어야 합니다" };
  }
  const parsed = readBody(body);
  if (parsed == null) return { ok: false, status: 400, error: BODY_SHAPE_ERROR };

  return db.transaction(async (tx): Promise<ReassignResult> => {
    const alias = await loadAlias(tx, raw);
    if (alias == null) return { ok: false, status: 404, error: ALIAS_NOT_FOUND };

    // ① 기관 전량 1회 읽기 — 대상 조회·계층 노드·점유 slug를 한 스냅샷에서 뽑는다(T4 apply와 같은 조립).
    const rows = await tx
      .select({ id: institutions.id, slug: institutions.slug, parentId: institutions.parentId, mergedIntoId: institutions.mergedIntoId })
      .from(institutions);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const idBySlug = new Map(rows.map((r) => [r.slug, r.id]));
    const nodes = new Map<string, HierarchyNode>(rows.map((r) => [r.id, { parentId: r.parentId, mergedIntoId: r.mergedIntoId }]));
    const taken = new Set(rows.map((r) => r.slug));

    let target: { id: string; slug: string };
    if ("institutionId" in parsed) {
      const row = byId.get(parsed.institutionId);
      if (row == null) return { ok: false, status: 404, error: ENTITY_NOT_FOUND.institution };
      if (row.mergedIntoId != null) return { ok: false, status: 409, error: MERGED_TARGET_ERROR };
      target = { id: row.id, slug: row.slug };
    } else {
      // ② 새 기관 — parentSlug는 **기존 slug만**(§3.1), 깊이는 resolveHierarchy 한 벌이 판정(D2).
      const { name, parentSlug } = parsed.newInstitution;
      let parentId: string | null = null;
      if (parentSlug != null && parentSlug !== "") {
        const found = idBySlug.get(parentSlug);
        if (found == null) return { ok: false, status: 404, error: `상위 기관 slug를 찾을 수 없습니다: ${parentSlug}` };
        parentId = found;
      }
      const h = resolveHierarchy(nodes, null, { parentId, mergedIntoId: null });
      if (h.demoted.length > 0) return { ok: false, status: 409, error: DEPTH_EXCEEDED_ERROR };
      const slug = pickInstitutionSlug(name, taken);
      const [ins] = await tx.insert(institutions)
        .values({ slug, name, parentId: h.parentId, mergedIntoId: h.mergedIntoId })
        .returning({ id: institutions.id });
      target = { id: ins.id, slug };
    }

    // ③ 별칭 — manual로 못 박는다.
    await tx.update(institutionAliases)
      .set({ institutionId: target.id, source: "manual", decidedAt: new Date(), verifyAttempts: 0 })
      .where(eq(institutionAliases.raw, raw));

    // ④ 원장 — 되돌리기의 단위.
    const [rev] = await tx.insert(institutionAliasRevisions).values({
      raw, action: "reassign", beforeId: alias.institutionId, afterId: target.id,
      reason: "사용자 재지정", actor: "user",
      evidence: "newInstitution" in parsed ? { created: { slug: target.slug, name: parsed.newInstitution.name } } : null,
    }).returning({ id: institutionAliasRevisions.id });

    // ⑤ 파생 전량 재구축.
    const { links } = await rebuildPaperInstitutions(tx);
    return { ok: true, raw, institutionId: target.id, slug: target.slug, revisionId: rev.id, links };
  });
}
```
실행 `npx vitest run tests/api/institution-alias-reassign.test.ts` → 전부 초록.

---

- [ ] **Step 6: 재지정 route + 커밋** `src/app/api/institutions/aliases/[raw]/route.ts`:

```ts
/**
 * PATCH /api/institutions/aliases/[raw] — 별칭 재지정(기관 스펙 §6). 얇은 어댑터 — 검증·가드·트랜잭션은 ./logic.ts.
 *
 * **raw는 재디코드하지 않는다**(D9). Next App Router가 동적 세그먼트를 이미 한 겹 디코드해 준다. 저자
 * `[slug]` 페이지(src/app/authors/[slug]/page.tsx:32)는 `decodeURIComponent(slug)`를 한 번 더 거는데,
 * kebab slug에는 `%`가 없어 무해한 항등이다. raw는 원문 소속이라 `%`가 실제로 들어온다 —
 * "50% Institute"는 두 번째 디코드에서 URIError로 500이 된다. 왕복의 정본은 인코드 한 겹
 * (institution-api.ts aliasRawParam — 서버·테스트 전용, 클라는 같은 한 겹을 인라인으로 적는다)이고,
 * 디코드는 프레임워크가 한 번만 한다(트립와이어 테스트:
 * tests/api/institution-alias-reassign.test.ts "aliasRawParam — 경로 왕복").
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { reassignAlias } from "./logic";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, ctx: { params: Promise<{ raw: string }> }) {
  const { raw } = await ctx.params;
  const body = await req.json().catch(() => null);
  const result = await reassignAlias(db, raw, body);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}
```
`npx tsc --noEmit -p .` → 0 오류. 무력화: logic의 `source: "manual"`을 `"llm"`으로 바꿔 → "source=manual…" 1건만 빨강 → 복원.
커밋(D26):
```
git add "src/app/api/institutions/aliases/[raw]/logic.ts" \
        "src/app/api/institutions/aliases/[raw]/route.ts" \
        tests/api/institution-alias-reassign.test.ts
git commit -F <msg 파일>
```
제목 `feat: T5 — 별칭 재지정 API(manual·원장 reassign·새 기관 INSERT·깊이 가드·재구축 한 트랜잭션) (§6)` + 트레일러.

---

- [ ] **Step 7: 되돌리기 실패 테스트** `tests/api/institution-alias-revert.test.ts`:

```ts
/**
 * POST /api/institutions/aliases/[raw]/revert — 별칭 되돌리기(기관 스펙 §6 표 3행 · §3.3).
 * 저자 identity-revert 동형이되 **인자가 raw 하나**다: 대상은 언제나 "그 raw의 최신 원장 행"이라
 * 스택 규율 위반(409 NEWER_ROW_FIRST) 자체가 생기지 않는다.
 *
 * 대상 판정(D16 — **created_at desc 1행**, id 동률 가르기 없음: id는 random uuid라 삽입 순서를 담지 않는다.
 * 한 트랜잭션이 원장 행을 둘 만들지 않으므로 같은 raw의 동시각 두 행은 생기지 않는다):
 *   최신 행 없음            → 404 NO_REVERTIBLE_ROW
 *   최신 행 action='revert' → **409 REVERT_OF_REVERT_ERROR**(D8 — 되돌리기의 되돌리기 금지.
 *                             T6 canRevert(`action !== "revert"`)와 같은 술어다: 화면과 API가 같은 말을 한다)
 *   최신 행 reverted_by_id 있음 → 404 NO_REVERTIBLE_ROW(경쟁 창·찢어진 원장 방어)
 *   그 밖(promote·reassign·skip) → 되돌린다.
 * actor는 **가르지 않는다**(D8 — rule·llm·user 전부).
 * 복원: before_id → aliases.institution_id · source='manual'(§3.3 명문) + revert 행(actor user) +
 * 원 행 reverted_by_id + 재구축.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, institutionAliases, institutionAliasRevisions, institutions, paperAuthors, paperInstitutions, papers } from "@/db/schema";
import { revertAlias, NO_REVERTIBLE_ROW, REVERT_OF_REVERT_ERROR } from "@/app/api/institutions/aliases/[raw]/revert/logic";
import { ALIAS_NOT_FOUND } from "@/app/api/institutions/institution-api";

const RAW = "Google DeepMind, London";
const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

async function seedInst(db: TestDb, slug: string) {
  const [i] = await db.insert(institutions).values({ slug, name: slug }).returning();
  return i;
}
async function seedAlias(db: TestDb, institutionId: string | null, source: "pending" | "rule" | "llm" | "manual") {
  await db.insert(institutionAliases).values({ raw: RAW, institutionId, source, layer: "author_affiliation" });
}
async function rev(db: TestDb, v: { action: "promote" | "reassign" | "skip" | "revert"; beforeId: string | null; afterId: string | null; actor?: "rule" | "llm" | "user"; at: Date }) {
  const [r] = await db.insert(institutionAliasRevisions).values({
    raw: RAW, action: v.action, beforeId: v.beforeId, afterId: v.afterId,
    actor: v.actor ?? "llm", reason: "사유", evidence: null, createdAt: v.at,
  }).returning();
  return r;
}
/** RAW를 소속으로 쓰는 논문 1편 — 재구축 결과를 보려면 원천 행이 필요하다. */
async function seedPaper(db: TestDb) {
  const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
  const [a] = await db.insert(authors).values({ name: "A", slug: "a" }).returning();
  await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: 0, affiliation: RAW });
  return p;
}
const aliasRow = async (db: TestDb) => (await db.select().from(institutionAliases).where(eq(institutionAliases.raw, RAW)))[0];
const revRow = async (db: TestDb, id: string) => (await db.select().from(institutionAliasRevisions).where(eq(institutionAliasRevisions.id, id)))[0];

describe("revertAlias — 검증(무쓰기)", () => {
  it("raw 빈 문자열 400 · 없는 별칭 404 · 원장 행이 하나도 없으면 404", async () => {
    const db = await createTestDb();
    expect((await revertAlias(db, "")).ok).toBe(false);
    expect(await revertAlias(db, RAW)).toEqual({ ok: false, status: 404, error: ALIAS_NOT_FOUND });
    const i = await seedInst(db, "meta");
    await seedAlias(db, i.id, "llm");
    expect(await revertAlias(db, RAW)).toEqual({ ok: false, status: 404, error: NO_REVERTIBLE_ROW });
    expect((await aliasRow(db)).source).toBe("llm");
  });

  it("최신 행이 revert면 409 — 되돌리기의 되돌리기 금지(D8 · T6 canRevert와 같은 술어)", async () => {
    const db = await createTestDb();
    const i = await seedInst(db, "meta");
    await seedAlias(db, i.id, "manual");
    const done = await rev(db, { action: "promote", beforeId: null, afterId: i.id, at: at(1) });
    const back = await rev(db, { action: "revert", beforeId: i.id, afterId: null, actor: "user", at: at(2) });
    await db.update(institutionAliasRevisions).set({ revertedById: back.id }).where(eq(institutionAliasRevisions.id, done.id));

    expect(await revertAlias(db, RAW)).toEqual({ ok: false, status: 409, error: REVERT_OF_REVERT_ERROR });
    expect((await aliasRow(db)).institutionId).toBe(i.id);          // 무쓰기
    expect((await db.select().from(institutionAliasRevisions)).length).toBe(2);
  });

  it("최신 행이 이미 되돌려진 상태(찢어진 원장 — 시계 역전·수동 SQL)면 404", async () => {
    const db = await createTestDb();
    const i = await seedInst(db, "meta");
    await seedAlias(db, i.id, "manual");
    const back = await rev(db, { action: "revert", beforeId: null, afterId: null, actor: "user", at: at(1) });
    const latest = await rev(db, { action: "reassign", beforeId: null, afterId: i.id, actor: "user", at: at(2) });
    await db.update(institutionAliasRevisions).set({ revertedById: back.id }).where(eq(institutionAliasRevisions.id, latest.id));

    expect(await revertAlias(db, RAW)).toEqual({ ok: false, status: 404, error: NO_REVERTIBLE_ROW });
  });
});

describe("revertAlias — 복원", () => {
  it("최신 행의 before_id 복원 · source=manual · revert 행 · 원 행 reverted_by_id · 재구축", async () => {
    const db = await createTestDb();
    const meta = await seedInst(db, "meta");
    const dm = await seedInst(db, "google-deepmind");
    await seedAlias(db, dm.id, "manual");
    const p = await seedPaper(db);
    const older = await rev(db, { action: "promote", beforeId: null, afterId: meta.id, at: at(1) });
    const latest = await rev(db, { action: "reassign", beforeId: meta.id, afterId: dm.id, actor: "user", at: at(2) });

    const r = await revertAlias(db, RAW);
    expect(r).toMatchObject({ ok: true, raw: RAW, restoredId: meta.id, links: 1 });

    const alias = await aliasRow(db);
    expect(alias.institutionId).toBe(meta.id);
    expect(alias.source).toBe("manual");
    expect(alias.decidedAt).toBeInstanceOf(Date);

    expect((await revRow(db, latest.id)).revertedById).toBe((r as { revisionId: string }).revisionId);
    expect((await revRow(db, older.id)).revertedById).toBeNull(); // 아래 행은 그대로 — 한 겹만 벗긴다
    const back = await revRow(db, (r as { revisionId: string }).revisionId);
    expect(back).toMatchObject({ action: "revert", actor: "user", beforeId: dm.id, afterId: meta.id, reason: `사용자 되돌리기 #${latest.id}` });

    const links = await db.select().from(paperInstitutions).where(eq(paperInstitutions.paperId, p.id));
    expect(links).toEqual([{ paperId: p.id, institutionId: meta.id, via: "author_affiliation", authorCount: 1 }]);
  });

  it("바로 다시 부르면 409 — 한 겹만 벗겨진다(다시 손대려면 재지정·repromote가 길이다, D8)", async () => {
    const db = await createTestDb();
    const meta = await seedInst(db, "meta");
    const dm = await seedInst(db, "google-deepmind");
    await seedAlias(db, dm.id, "manual");
    await rev(db, { action: "promote", beforeId: null, afterId: meta.id, at: at(1) });
    await rev(db, { action: "reassign", beforeId: meta.id, afterId: dm.id, actor: "user", at: at(2) });

    expect((await revertAlias(db, RAW) as { restoredId: string | null }).restoredId).toBe(meta.id);
    expect(await revertAlias(db, RAW)).toEqual({ ok: false, status: 409, error: REVERT_OF_REVERT_ERROR });
  });

  it("승격 되돌리기는 before_id null(=미접힘)을 복원하고 링크가 사라진다 · source는 manual로 남는다(§3.3)", async () => {
    const db = await createTestDb();
    const meta = await seedInst(db, "meta");
    await seedAlias(db, meta.id, "llm");
    const p = await seedPaper(db);
    await rev(db, { action: "promote", beforeId: null, afterId: meta.id, at: at(1) });

    const r = await revertAlias(db, RAW);
    expect(r).toMatchObject({ ok: true, restoredId: null, links: 0 });
    const alias = await aliasRow(db);
    expect(alias.institutionId).toBeNull();
    expect(alias.source).toBe("manual"); // 다시 자동 판정을 받으려면 repromote가 필요하다(§6 표 4행)
    expect(await db.select().from(paperInstitutions).where(eq(paperInstitutions.paperId, p.id))).toEqual([]);
  });

  it("actor는 가르지 않는다 — rule 판정 행도 사람이 무를 수 있다(D8)", async () => {
    const db = await createTestDb();
    const meta = await seedInst(db, "meta");
    await seedAlias(db, meta.id, "rule");
    await rev(db, { action: "promote", beforeId: null, afterId: meta.id, actor: "rule", at: at(1) });
    expect((await revertAlias(db, RAW)).ok).toBe(true);
    expect((await aliasRow(db)).institutionId).toBeNull();
  });
});
```
실행 `npx vitest run tests/api/institution-alias-revert.test.ts` → 모듈 없음으로 전체 빨강.

---

- [ ] **Step 8: 되돌리기 logic + route + 커밋** `src/app/api/institutions/aliases/[raw]/revert/logic.ts`:

```ts
/**
 * POST /api/institutions/aliases/[raw]/revert 본체(기관 스펙 §6 표 3행 · §3.3 "되돌리기는 최신 행만").
 * 저자 identity-revert/logic.ts 동형이되 **인자가 raw 하나**다: 대상을 사용자가 지목하지 않고 서버가
 * 최신 행을 고르므로, 저자 쪽의 스택 규율 409(NEWER_ROW_FIRST)가 구조적으로 불필요하다
 * (화면도 최신 1행에만 버튼을 단다 — §8 별칭 표).
 *
 * 대상 = 같은 raw의 원장 **created_at desc 1행**(D16). id는 `defaultRandom()` uuid라 삽입 순서를 담지
 * 않으므로 동률 가르기(`desc(id)`)를 쓰지 않는다 — 한 트랜잭션이 이 raw의 원장 행을 둘 만들지 않으니
 * (재지정 1행·revert 1행) 같은 시각의 두 행이 애초에 생기지 않는다.
 *
 * 그 1행을 놓고 셋으로 갈린다(D8 — T6 `canRevert = latest != null ∧ revertedById == null ∧ action !== "revert"`와
 * 같은 술어를 서버가 강제한다):
 *   · action='revert'  → 409. 되돌리기의 되돌리기는 "무르기"가 아니라 새 지정이다 — 재지정 API가 그 길이고,
 *     자동 판정으로 되돌리고 싶으면 repromote다. (저자 REVERTIBLE_ACTIONS가 'revert'를 뺀 것과 같은 판단이되,
 *     저자는 그 행을 **건너뛰고** 아래 행을 집는 반면 여기선 **막는다** — 별칭의 스택을 한 겹 넘게 되감으면
 *     화면의 "최신 1행" 표시와 서버 상태가 어긋난다.)
 *   · reverted_by_id 있음 → 404. 경쟁 창·찢어진 원장(시계 역전·수동 SQL) 방어.
 *   · promote·reassign·skip → 되돌린다. **actor는 가르지 않는다**: rule·llm·user 어느 결정이든 사람이 무를 수
 *     있어야 별칭 표가 탈출구 노릇을 한다(저자 쪽이 actor='llm'만 허용한 건 authors 정체성 튜플엔 "다시 지정"이라는
 *     더 나은 탈출구가 있어서다).
 *
 * 복원 = before_id 하나(+ source='manual' §3.3 명문). before_id가 null이면 "아직 못 접음"으로 되돌아가는데,
 * source는 manual이라 승격 버킷(source='pending')에 **다시 들어가지 않는다** — 자동 재판정을 원하면
 * repromote(§6 표 4행)가 그 길이다. 이 쌍이 "무르기"와 "다시 묻기"를 가른다.
 * 끝에 rebuildPaperInstitutions(파생의 원천 한 곳 — §3.4).
 */
import { desc, eq } from "drizzle-orm";
import { institutionAliases, institutionAliasRevisions } from "@/db/schema";
import type { Db } from "@/db/client";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import { loadAlias, ALIAS_NOT_FOUND } from "../../../institution-api";

export type RevertAliasResult =
  | { ok: true; raw: string; revisionId: string; restoredId: string | null; links: number }
  | { ok: false; status: 400 | 404 | 409; error: string };

export const NO_REVERTIBLE_ROW = "되돌릴 수 있는 원장 행이 없습니다(아직 되돌리지 않은 promote/reassign/skip 행만)";
export const REVERT_OF_REVERT_ERROR = "되돌리기 행은 다시 되돌릴 수 없습니다 — 새로 재지정하세요";

export async function revertAlias(db: Db, raw: unknown): Promise<RevertAliasResult> {
  if (typeof raw !== "string" || raw.trim() === "") {
    return { ok: false, status: 400, error: "raw는 비어 있지 않은 문자열이어야 합니다" };
  }
  return db.transaction(async (tx): Promise<RevertAliasResult> => {
    const alias = await loadAlias(tx, raw);
    if (alias == null) return { ok: false, status: 404, error: ALIAS_NOT_FOUND };

    const [latest] = await tx.select().from(institutionAliasRevisions)
      .where(eq(institutionAliasRevisions.raw, raw))
      .orderBy(desc(institutionAliasRevisions.createdAt))
      .limit(1);
    if (!latest) return { ok: false, status: 404, error: NO_REVERTIBLE_ROW };
    if (latest.action === "revert") return { ok: false, status: 409, error: REVERT_OF_REVERT_ERROR };
    if (latest.revertedById != null) return { ok: false, status: 404, error: NO_REVERTIBLE_ROW };

    const restoredId = latest.beforeId;
    await tx.update(institutionAliases)
      .set({ institutionId: restoredId, source: "manual", decidedAt: new Date(), verifyAttempts: 0 })
      .where(eq(institutionAliases.raw, raw));

    const [revertRow] = await tx.insert(institutionAliasRevisions).values({
      raw, action: "revert", beforeId: alias.institutionId, afterId: restoredId,
      reason: `사용자 되돌리기 #${latest.id}`, evidence: null, actor: "user",
    }).returning({ id: institutionAliasRevisions.id });
    await tx.update(institutionAliasRevisions)
      .set({ revertedById: revertRow.id })
      .where(eq(institutionAliasRevisions.id, latest.id));

    const { links } = await rebuildPaperInstitutions(tx);
    return { ok: true, raw, revisionId: revertRow.id, restoredId, links };
  });
}
```

`src/app/api/institutions/aliases/[raw]/revert/route.ts`:

```ts
/**
 * POST /api/institutions/aliases/[raw]/revert — 별칭 되돌리기(기관 스펙 §6). 얇은 어댑터 — 술어·복원·
 * 트랜잭션은 ./logic.ts. body 없음(대상은 서버가 최신 행으로 고른다). raw 재디코드 금지는 부모 route 주석 참조.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { revertAlias } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, ctx: { params: Promise<{ raw: string }> }) {
  const { raw } = await ctx.params;
  const result = await revertAlias(db, raw);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json(result);
}
```
실행 `npx vitest run tests/api/institution-alias-revert.test.ts` → 전부 초록. `npx tsc --noEmit -p .` → 0 오류.
커밋(D26):
```
git add "src/app/api/institutions/aliases/[raw]/revert/logic.ts" \
        "src/app/api/institutions/aliases/[raw]/revert/route.ts" \
        tests/api/institution-alias-revert.test.ts
git commit -F <msg 파일>
```
제목 `feat: T5 — 별칭 되돌리기 API(최신 1행·before_id 복원·revert의 revert 409·재구축) (§6·§3.3)` + 트레일러.

---

- [ ] **Step 9: 재시도 실패 테스트** `tests/api/institution-repromote.test.ts`:

```ts
/**
 * POST /api/institutions/aliases/repromote { raws[] } — 승격 재시도(기관 스펙 §6 표 4행).
 * source='pending' · verify_attempts 0 · decided_at null로 되돌려 다음 러너 틱의 승격 버킷(§5.2 버킷 1,
 * 술어 `source='pending' ∧ verify_attempts<3`)에 다시 태운다. 쓰임 둘: llm skip 판정 다시 묻기 ·
 * 3회 실패로 기아 상태가 된 raw 재시도.
 * **전부 아니면 전무** — 하나라도 없는 raw가 있으면 404 + missing 목록, 무쓰기(별칭 표가 체크박스로
 * 묶어 보내므로 부분 성공은 "어느 것이 적용됐나"를 화면이 알 수 없다).
 * 재구축은 부르지 않는다(D8 — institution_id 불변이라 매핑이 안 바뀐다).
 */
import { describe, it, expect } from "vitest";
import { inArray } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { institutionAliases, institutions } from "@/db/schema";
import { repromoteAliases } from "@/app/api/institutions/aliases/repromote/logic";

const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

async function seed(db: TestDb) {
  const [i] = await db.insert(institutions).values({ slug: "meta", name: "Meta" }).returning();
  await db.insert(institutionAliases).values([
    { raw: "Meta AI", institutionId: null, source: "llm", verifyAttempts: 3, decidedAt: at(1), layer: "author_affiliation" },
    { raw: "FAIR", institutionId: i.id, source: "manual", verifyAttempts: 0, decidedAt: at(2), layer: "paper_org" },
    { raw: "Untouched", institutionId: i.id, source: "rule", verifyAttempts: 1, decidedAt: at(3), layer: "author_affiliation" },
  ]);
  return i;
}
const rows = async (db: TestDb, raws: string[]) =>
  db.select().from(institutionAliases).where(inArray(institutionAliases.raw, raws));

describe("repromoteAliases", () => {
  it("raws가 배열이 아니거나 비었으면 400 · 빈 문자열 항목도 400(무쓰기)", async () => {
    const db = await createTestDb();
    await seed(db);
    expect(await repromoteAliases(db, null)).toEqual({ ok: false, status: 400, error: "raws는 비어 있지 않은 문자열 배열이어야 합니다" });
    expect((await repromoteAliases(db, [])).ok).toBe(false);
    expect((await repromoteAliases(db, ["Meta AI", ""])).ok).toBe(false);
    expect((await repromoteAliases(db, ["Meta AI", 3])).ok).toBe(false);
    expect((await rows(db, ["Meta AI"]))[0].source).toBe("llm");
  });

  it("없는 raw가 하나라도 있으면 404 + missing 목록 · 있는 것도 안 바뀐다", async () => {
    const db = await createTestDb();
    await seed(db);
    const r = await repromoteAliases(db, ["Meta AI", "없는 표기", "또 없음"]);
    expect(r).toEqual({
      ok: false, status: 404, error: "없는 별칭이 있습니다: 없는 표기, 또 없음", missing: ["없는 표기", "또 없음"],
    });
    expect((await rows(db, ["Meta AI"]))[0]).toMatchObject({ source: "llm", verifyAttempts: 3 });
  });

  it("정상: source='pending'·attempts 0·decided_at null · institution_id는 유지(대기 중 링크가 끊기지 않는다) · 무관 행 무접촉", async () => {
    const db = await createTestDb();
    const i = await seed(db);
    expect(await repromoteAliases(db, ["Meta AI", "FAIR"])).toEqual({ ok: true, count: 2 });
    const changed = await rows(db, ["Meta AI", "FAIR"]);
    for (const row of changed) {
      expect(row.source).toBe("pending");
      expect(row.verifyAttempts).toBe(0);
      expect(row.decidedAt).toBeNull();
    }
    expect(changed.find((r) => r.raw === "FAIR")!.institutionId).toBe(i.id); // 판정 전까지 링크 유지
    const [untouched] = await rows(db, ["Untouched"]);
    expect(untouched).toMatchObject({ source: "rule", verifyAttempts: 1, decidedAt: at(3) });
  });

  it("중복 raw는 한 번으로 접힌다 · 멱등(두 번 불러도 같은 상태)", async () => {
    const db = await createTestDb();
    await seed(db);
    expect(await repromoteAliases(db, ["Meta AI", "Meta AI"])).toEqual({ ok: true, count: 1 });
    expect(await repromoteAliases(db, ["Meta AI"])).toEqual({ ok: true, count: 1 });
    expect((await rows(db, ["Meta AI"]))[0].source).toBe("pending");
  });
});
```
실행 `npx vitest run tests/api/institution-repromote.test.ts` → 모듈 없음으로 전체 빨강.

---

- [ ] **Step 10: 재시도 logic + route + 커밋** `src/app/api/institutions/aliases/repromote/logic.ts`:

```ts
/**
 * POST /api/institutions/aliases/repromote { raws[] } 본체(기관 스펙 §6 표 4행) — 승격 버킷으로 되돌린다.
 * 쓰임 둘: ① llm이 skip("기관이 아님")으로 판정한 표기를 다시 묻기 ② verify_attempts 3회 소진으로
 * 기아 상태가 된 raw 재시도(§5.6 "버튼이 0으로 리셋"의 별칭판 — 기관 행 쪽 리셋은 refresh API가 한다).
 *
 * **전부 아니면 전무**: 하나라도 없는 raw가 있으면 404 + missing 목록으로 끊고 아무것도 쓰지 않는다.
 * 별칭 표(§8)가 체크박스 묶음으로 보내므로, 부분 성공은 화면이 "어느 것이 적용됐는지" 말할 수 없다.
 *
 * institution_id는 **건드리지 않는다** — 판정이 다시 날 때까지 기존 링크를 끊을 이유가 없고(재구축이
 * aliases를 읽으므로 null로 내리면 그 순간 논문 링크가 사라진다), promote apply가 어차피 덮는다.
 * 그래서 이 API는 **재구축을 부르지 않는다**(D8 — 매핑이 안 바뀐다: §3.4 "원천은 rebuild 하나"의 역).
 * source='manual' 행도 받는다: 사람이 자기 결정을 도로 자동 판정에 맡기는 것은 정당한 의도다.
 * 원장 행도 남기지 않는다 — 귀속이 바뀐 게 아니라 "다시 묻기"다(§3.3 action 어휘에 자리가 없다, D6 정신).
 */
import { inArray } from "drizzle-orm";
import { institutionAliases } from "@/db/schema";
import type { Db } from "@/db/client";

export type RepromoteResult =
  | { ok: true; count: number }
  | { ok: false; status: 400; error: string }
  | { ok: false; status: 404; error: string; missing: string[] };

export async function repromoteAliases(db: Db, raws: unknown): Promise<RepromoteResult> {
  if (!Array.isArray(raws) || raws.length === 0 || raws.some((r) => typeof r !== "string" || r.trim() === "")) {
    return { ok: false, status: 400, error: "raws는 비어 있지 않은 문자열 배열이어야 합니다" };
  }
  const wanted = [...new Set(raws as string[])];
  return db.transaction(async (tx): Promise<RepromoteResult> => {
    const found = await tx.select({ raw: institutionAliases.raw }).from(institutionAliases)
      .where(inArray(institutionAliases.raw, wanted));
    const have = new Set(found.map((f) => f.raw));
    const missing = wanted.filter((r) => !have.has(r));
    if (missing.length > 0) {
      return { ok: false, status: 404, error: `없는 별칭이 있습니다: ${missing.join(", ")}`, missing };
    }
    const updated = await tx.update(institutionAliases)
      .set({ source: "pending", verifyAttempts: 0, decidedAt: null })
      .where(inArray(institutionAliases.raw, wanted))
      .returning({ raw: institutionAliases.raw });
    return { ok: true, count: updated.length };
  });
}
```

`src/app/api/institutions/aliases/repromote/route.ts`:

```ts
/**
 * POST /api/institutions/aliases/repromote { raws: string[] } — 승격 재시도(기관 스펙 §6). 얇은 어댑터.
 *
 * 경로 주의: 정적 세그먼트 `repromote`가 형제 동적 세그먼트 `[raw]`보다 우선한다(Next 라우팅 규칙) —
 * 따라서 문자열이 정확히 "repromote"인 별칭은 PATCH 경로로 닿을 수 없다. 소속 원문에 그런 값은 없고
 * (§2 실측), 있더라도 이 API는 body로 raw를 받으므로 재시도 경로는 막히지 않는다.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { repromoteAliases } from "./logic";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { raws?: unknown } | null;
  const result = await repromoteAliases(db, body?.raws);
  if (!result.ok) {
    const payload = "missing" in result ? { error: result.error, missing: result.missing } : { error: result.error };
    return NextResponse.json(payload, { status: result.status });
  }
  return NextResponse.json(result);
}
```
실행 `npx vitest run tests/api/institution-repromote.test.ts` → 전부 초록.
커밋(D26):
```
git add src/app/api/institutions/aliases/repromote/logic.ts \
        src/app/api/institutions/aliases/repromote/route.ts \
        tests/api/institution-repromote.test.ts
git commit -F <msg 파일>
```
제목 `feat: T5 — 별칭 승격 재시도 API(pending 복귀·attempts 0·전부 아니면 전무 404 목록) (§6)` + 트레일러.

---

- [ ] **Step 11: 검문 5종 + 무력화 실험 3건(커밋 없음)**

1. `npx vitest run tests/api` → 저자 API 4종 무변 초록(이 태스크는 기존 파일을 안 고쳤다 — 회귀가 있으면
   공용 재수출(institution-api.ts)이 author-identity.ts를 잘못 건드렸다는 뜻).
2. `npx vitest run` → 전량 초록. 기준선은 T4까지의 통과 수 + 이 태스크의 신규 테스트만큼 증가
   (T1 착수 전 기준선 1911 — 앞 태스크가 얹은 수는 코디네이터가 배너에 적는다).
3. `npx tsc --noEmit -p .` → 0 오류.
4. `grep -rn "callProvider\|httpCheck\|fetch(" src/app/api/institutions` → **0건**(§6 "웹 서버는 LLM·S2·HTTP를
   직접 부르지 않는다"의 자가 확인 — 같은 grep이 T7 통합 검문에도 있다, D17).
5. 무력화 실험 3건(각각 한 줄 되돌리고 확인):
   - refresh logic의 `row.mergedIntoId != null` 가드 삭제 → "흡수된 기관은 409" + "흡수 ∧ 최초 대기가 겹치면" 빨강.
   - revert logic의 `latest.action === "revert"` 409 가드 삭제 → "최신 행이 revert면 409" + "바로 다시 부르면 409" 빨강.
   - repromote logic의 missing 검사 삭제 → "없는 raw가 하나라도 있으면 404" 빨강.
   전부 복원 후 재실행 초록.

커밋 없음 — Step 3·6·8·10의 네 커밋이 이 태스크의 전부다(빈 커밋 금지, 문서는 T7 몫).

---

#### 검증 근거(읽고 확인한 것)

| 파일:줄 | 확인한 것 |
|---|---|
| `docs/superpowers/specs/2026-09-17-institution-entity-design.md:100-109` | §6 표 4행 전문 · "raw는 encodeURIComponent, 서버는 decode 뒤 정확 일치" · "웹 서버는 LLM·S2·HTTP를 직접 부르지 않는다" |
| 같은 스펙 `:36-57` | §3.1 slug 충돌 -N·깊이 ≤ 2·순환 금지는 "apply·API 가드" · §3.2 alias 컬럼·source 의미(manual은 LLM이 안 덮음) · §3.3 revisions 컬럼·"되돌리기는 최신 행만·before_id 복원(source=manual)" · §3.4 "원천은 rebuild 하나·증분 없음" |
| 같은 스펙 `:79-99` | §5.2 세 버킷 술어(승격 `source='pending' ∧ attempts<3` · 갱신 `checked not null ∧ requested not null ∧ merged is null`) · §5.5 promote 가드 UPDATE(사람 우선) · §5.6 "버튼이 0으로 리셋" |
| 같은 스펙 `:146-160` | §10 "API: 화이트리스트·가드·revert 최신 행만·raw 인코딩 왕복" · §11 T5 범위 |
| `plan-inst/T4.md:50-53` · `:190-295` · `:1229-1275` | **소비 계약의 원천**(D1·D2): `resolveHierarchy(nodes, selfId, input)`의 정확한 시그니처·`demoted` 반환 · `pickInstitutionSlug(name, taken)` · apply가 `rows → nodes/idBySlug/taken`를 조립하는 방식(Step 5가 그대로 따른다) |
| `src/app/api/authors/[id]/refresh/logic.ts:1-68` | 409 순서·문구 형식 · 플래그+updatePolicy 한 트랜잭션(`:43-49`) · cancel은 플래그만(`:59-68`, runNowRequested 무접촉) |
| `src/app/api/authors/[id]/author-identity.ts:20-24,42-55,69-83` | UUID_RE·`isUuid` · `loadAuthorIdentity`의 Pick 컬럼 관례 · **재수출 수법**(`:71` `export { s2IdTakenByOther } from …`) · `runNowResponse`/`VERIFY_BUDGET_ZERO_WARNING`(warning 키는 예산 0일 때만) |
| `src/app/api/authors/[id]/identity-revert/logic.ts:34-131` | REVERTIBLE_ACTIONS에서 'revert' 제외 · `isNull(revertedById)` 술어 · revert 행(actor user·reason `사용자 되돌리기 #<id>`) + 원 행 `revertedById` — **다른 점**: 저자는 revert 행을 건너뛰고 아래 행을 집지만 기관은 409로 막는다(D8) |
| `src/app/api/authors/[id]/identity/logic.ts:29-92`, `identity/route.ts:1-27` | body 화이트리스트를 route가 아니라 어휘로 끊는 관례("action은 setS2만 허용됩니다") · deps 주입 · 트랜잭션에서 원장 행 + 컬럼 갱신 |
| `src/app/api/authors/[id]/refresh/route.ts:13-27`, `identity-revert/route.ts:11-17` | route 얇기의 정본(`dynamic = "force-dynamic"` · `ctx.params` Promise · `!ok → {error}, {status}`) |
| `src/ingest/authors.ts:13-28` | `authorSlug(name, id)` = kebab + `-<id8>` 접미라 충돌 자체가 없다 — 기관은 `-N`(스펙 §3.1)이라 별도 함수가 필요하고, 그것이 T4 `pickInstitutionSlug`다(D1) |
| `src/classify/entity-kind-tables.ts:126-131` | `ENTITY_NOT_FOUND` 형상(T1이 `institution: "해당 기관이 없습니다"` 추가) |
| `src/classify/section-write.ts:82-87` | 트랜잭션 파라미터 타입 관례 — `tx: Db`(별도 Tx 타입 없음). 따라서 T5의 logic도 `db: Db` 하나로 `db.transaction` 안팎을 함께 받는다 |
| `src/db/client.ts:15` | `Db = PgDatabase<PgQueryResultHKT, typeof schema>` — PGlite 테스트 db·실 db·tx가 같은 타입 |
| `src/db/schema.ts:218-227` | `paperAuthors`(paperId·authorId·position notNull·affiliation) — 재구축 검증 시드의 최소 행 |
| `tests/api/author-refresh.test.ts:1-119` | 테스트 문체·seed 헬퍼·`policyRow(db) === undefined`로 "무쓰기" 증명 · 멱등 케이스 |
| `tests/api/author-identity-revert.test.ts:1-80` | 원장 시드 헬퍼(`rev(...)`)·`at(day)` 관례 |
| `tests/helpers/db.ts:7-20` | `createTestDb` = PGlite + `drizzle/*.sql` 전량 적용(0047이 있어야 이 테스트가 돈다 — T1 선행) |
| `src/app/authors/[slug]/page.tsx:32` 등 5곳 | 동적 세그먼트에 `decodeURIComponent`를 한 번 더 거는 기존 관례 — slug에는 무해하지만 raw에는 **URIError**가 된다(→ route에서 재디코드 금지, D9) |
| `package.json:26` | `next ^16.2.10` — App Router가 `params`를 디코드해 전달하는 버전대 |

#### 계약 이의

1. **slug·계층 가드의 자리 — D1·D2로 닫힘.** 초안은 `@/institutions/slug`에서 `institutionSlug`·`createInstitution`·
   `canParent` 셋을 import했으나 **어느 태스크도 낳지 않는 심볼**이었다(CHECK-symbols S8 블로커). 정본은 T4가
   낳는 `pickInstitutionSlug(name, taken)`(`src/institutions/slug.ts`)와 `resolveHierarchy(nodes, selfId, input)`
   (`src/institutions/hierarchy-guards.ts` — D2가 경로를 `verify/` 밖으로 옮겼다)이고, Step 5가 tx 안에서
   전량 읽기 → 조립 → 판정 → INSERT를 **스스로** 한다(T4 apply와 같은 조립 코드 — 두 벌이 아니라 같은 술어를
   같은 입력으로 부른다). 상태 코드는 409(D12). 남는 문구 차이 하나: `demoted` 원소 형상이 T4 초안은
   `string[]`, D2 문언은 `{field; reason}[]`이다 — **T5는 `.length`만 보므로 어느 쪽이든 무변**이다.
2. **`isUuid`·`runNowResponse`·`VERIFY_BUDGET_ZERO_WARNING` 재수출 — D8로 닫힘(재수출 유지).**
   복사하면 T6의 `EntityRefreshButton`(저자·기관 공용)이 kind마다 다른 warning 문구를 읽게 되고, 저자
   테스트는 지금 그 상수를 author-identity에서 import한다(tests/api/author-refresh.test.ts:13). kind 중립
   모듈(`src/app/api/run-now.ts`)로 옮기는 안은 저자 파일 수정이라 T5 범위 밖 — **T6의 EntityRefreshButton
   일반화와 함께 하는 편이 싸다**(이월).
3. **route의 디코드 관례가 기존 `[slug]` 페이지와 다른 것 — D9로 닫힘**(재디코드 없음, 인코드 한 겹이 정본,
   `aliasRawParam`은 서버·테스트 전용). 잔여 위험인 "`/`가 든 raw(예: "MIT / CSAIL")의 세그먼트 매칭 실기 확인"은
   **T7 운영 단계로 이관(D25)** — 실패 시 탈출구는 PATCH/revert가 raw를 body로도 받도록 route만 한 줄 넓히는 것
   (logic 시그니처 무변).
4. **스펙이 답하지 않아 T5가 정한 것 — 전부 D8로 닫힘(채택).**
   ① refresh 409 순서 = 흡수 먼저 ② 재지정 대상이 흡수된 기관이면 409 ③ revert 대상 술어에 actor 제한 없음
   ④ repromote는 재구축을 부르지 않는다(institution_id 불변). 여기에 D8이 하나를 더 못 박았다:
   **revert의 revert 금지**(최신 행 `action='revert'`면 409) — T6 `canRevert`와 같은 술어라 화면과 API가 같은 말을 한다.
5. **되돌리기 대상 판정 — D16으로 닫힘.** `created_at desc` **1행**만 보고, `id`(random uuid) 동률 가르기와
   "동시각이면 id로 가른다" 테스트 케이스는 삭제했다(플레이키·CHECK-coverage B2·P6). 한 트랜잭션이 같은 raw의
   원장 행을 둘 만들지 않으므로 동시각 자체가 생기지 않는다.
6. **T5 → T6 심볼 — D23으로 닫힘.** Interfaces의 "T6이 쓰는 것: `aliasRawParam`·`MERGED_BLOCKED_ERROR`" 두
   항목을 삭제했다(T6는 `encodeURIComponent` 인라인·자체 `MERGED_BLOCKED_TEXT` — 저자 선례와 동형).
7. **"기관 아님(institution_id=null)"을 직접 지정하는 body 셋째 형태** — **스펙 §13 이월로 이관(D25)**.
   지금은 revert로만 도달한다.


---


### Task 6: 화면 — /institutions 목록+소형 그래프 · /institutions/[slug] 상세 · 갱신 버튼 일반화 · 저자 페이지 링크 (E)

스펙 §8 전부. 저자 사이클 §9(8블록 조립)가 동형 선례고, 이 절은 **그 선례를 kind 하나 더 받도록 두 군데만 일반화**한다(갱신 버튼 상태기·클라 래퍼). 나머지는 신설이다.

**Files:**
- Create:
  - `src/app/entity-refresh-state.ts`(저자 `author-refresh-state.ts`의 kind 매개변수화 승격본) · `src/app/entity-refresh-client.ts` · `src/app/entity-refresh-button.tsx`
  - `src/app/institutions/page.tsx` · `src/app/institutions/[slug]/page.tsx`
  - `src/app/institutions/movement-layout.ts`(순수 — 그래프 조립·배치) · `src/app/institutions/institution-labels.ts`(순수 라벨·옵션) · `src/app/institutions/institution-client.ts`(API 클라 래퍼)
  - 블록 컴포넌트 6: `institution-header.tsx` · `institution-profile-section.tsx` · `institution-tables.tsx`(논문·저자·유입유출 3표) · `trajectory-bars.tsx` · `movement-graph.tsx`(클라 — 토글) · `alias-table.tsx`(클라)
- Modify:
  - `src/classify/lens-queries.ts`(말미에 기관 블록 추가 — `authorDetail` 끝 `:775` 뒤 · `AuthorDetail` 타입(`:624-653`)에 `affiliationInstitutions` 1필드 · `authorDetail` 본문 `:745`(identityRevisions 조회) 뒤 조립 · import 보강 `:12`·`:13-34`)
  - `src/app/authors/author-refresh-state.ts:1-54`(전량 → 시ム 재수출) · `src/app/authors/author-refresh-button.tsx:1-80`(전량 → 래퍼) · `src/app/authors/author-client.ts:14-34`(사설 `call` → 공용 `apiCall` 위임)
  - `src/app/authors/author-header.tsx:44-52`(소속 3층 → 기관 링크) · `src/app/authors/author-library-timeline.tsx:10,25`(props +1·소속 링크) · `src/app/authors/[slug]/page.tsx:95`(타임라인 prop 1줄 — **D23**: 갱신 버튼은 `AuthorRefreshButton` 래퍼가 남아 이 파일의 import·호출이 무변이다) · `src/app/authors/page.tsx:79-81`(진입 한 줄) · `src/app/nav-tabs.ts:30`(activePrefixes 한 줄)
  - `tests/home/author-blocks-render.test.tsx:54-77`(픽스처 1줄 + 기관 링크 검사 2줄)
- Test: `tests/classify/lens-queries-institution.test.ts` · `tests/home/entity-refresh-state.test.ts` · `tests/home/institution-movement-layout.test.ts` · `tests/home/institution-labels.test.ts` · `tests/home/institution-blocks-render.test.tsx`
- **무변이어야 하는 기존 테스트(회귀 핀)**: `tests/home/author-refresh-state.test.ts` · `tests/home/author-refresh-button-render.test.tsx` · `tests/api/author-refresh.test.ts` · `tests/api/author-reverify.test.ts` · `tests/api/author-identity*.test.ts` · `tests/classify/lens-queries-author.test.ts` · `tests/home/nav-tabs.test.ts`.

**Interfaces:**
- Consumes —
  - T1(`@/db/schema`): `institutions`·`institutionAliases`·`institutionAliasRevisions`·`paperInstitutions` 테이블 · `InstitutionLink`·`InstitutionLinkKind`·`InstitutionProfileSnapshot`·`InstitutionAliasSource`·`InstitutionAliasLayer` 타입 · `INSTITUTION_VERIFY_MAX_ATTEMPTS`(**D21** — 리터럴 3 두 벌 금지) · `INSTITUTION_ENTITY_MIN_PAPERS` · `ENTITY_PAGE_HREF.institution`·`ENTITY_MARKDOWN.institution` · terms `institutions`.
  - T3: `aliasKey(raw: string): string`(**D22** — 원장 키 규칙 한 벌) · `loadAliasMap(db, institutionsById?): Promise<Map<string,string>>` · `institutionMovements(db): Promise<InstitutionMove[]>` · `collapseToParent(moves, parentOf: Map<string,string|null>): InstitutionMove[]` · `institutionTrajectory(db, institutionId): Promise<TrajectoryCell[]>` · `computeInstitutionSnapshot(db, institutionId)`(**D19** — 상세 page가 라이브 계산) · `diffInstitutionSnapshots(base, now)` · `formatInstitutionDiff(d): string`.
  - T5(HTTP 엔드포인트만 — **D23**: `aliasRawParam`·`MERGED_BLOCKED_ERROR`는 import하지 않는다): `POST/DELETE /api/institutions/[id]/refresh` · `PATCH /api/institutions/aliases/[raw]` · `POST /api/institutions/aliases/[raw]/revert` · `POST /api/institutions/aliases/repromote`.
  - 기존: `EntityLinkCards`(제네릭 — `src/app/entity-link-cards.tsx:20` `Record<K,string>` labels) · `EntitySectionsView`(`:146-160` kind·id·slug·descriptionSource·cwcDescription·sections·view) · `loadEntityHistory`/`latestLlmReview`(`src/classify/entity-history.ts:107,234`) · `loadOrInitPolicy` · `nodeRadius`(`src/graph/force-config.ts:5`) · `authorPositionLabel`(`src/app/authors/author-labels.ts:46`) · `descriptionSourceLabel` · `fmtAbs` · `withFrom`/`backTarget`/`backLabel` · `t`/`tFull`.
- Produces —
  - `institutionList(db: Db): Promise<InstitutionListItem[]>` · `institutionDetail(db: Db, slug: string): Promise<InstitutionDetail | null>` · `institutionAliasSummary(db: Db): Promise<{pending: number; failed: number; notInstitution: number}>`(**D11**로 채택된 계약 표 +1) · 타입 `InstitutionListItem`·`InstitutionDetail`·`InstitutionPaperRow`·`InstitutionAuthorRow`·`InstitutionMoveRow`·`InstitutionAliasRow`.
  - `AuthorDetail.affiliationInstitutions: Record<string, {slug: string; name: string}>`(**D11** — 저자 헤더·타임라인 링크).
  - `entityRefreshState(i: EntityRefreshInput, fmt): EntityRefreshState` · `EntityRefreshButton({kind, entityId, state, lockedSectionCount})` · `apiCall`/`requestEntityRefresh`/`cancelEntityRefresh(kind, id)`.
  - `buildMovementGraph` · `collapseMovementNodes` · `layoutMovementGraph` · `MOVEMENT_MAX_NODES`(순수 — 이 태스크 안에서만 소비. T7 /status는 쓰지 않는다).

**제약(구현자 공통):** `claude -p`·codex 실행 금지 · 실DB 쓰기·마이그레이션 적용·dev 서버 재시작·실 네트워크 금지(테스트는 PGlite `createTestDb`). 타 세션 미커밋 파일 **무접촉**: `src/app/nav-back.ts`·`src/app/terms.ts`·`src/app/api/palette/route.ts`·`src/app/papers/[id]/*`·`src/app/inbox/*`·`src/review/`·`src/app/review/`·`src/insights/`·`src/graph/mode-copy.ts`·`package.json`·`tests/{graph,inbox,insights,review}/`·`tests/home/nav-back.test.ts`. **D26**: 모든 커밋은 `git add` **경로 열거**(디렉터리 통째 금지) + `git commit -F <msg>`(BOM 금지) + 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`. `.claude/`·`output/`·`storage/` 커밋 금지.

---

- [ ] **Step 1: 실패 테스트 — `institutionList`·`institutionAliasSummary`** `tests/classify/lens-queries-institution.test.ts` 신설(`tests/classify/lens-queries-author.test.ts:1-55` 시드 문법 그대로 — `createTestDb` + drizzle insert):

```ts
/**
 * 기관 렌즈 쿼리(lens-queries.ts 말미 — 기관 스펙 §8). institutionList = /institutions 카드 재료,
 * institutionDetail = 상세 9블록 재료. 저자 수는 **paper_authors.affiliation이 이 기관으로 접힌 distinct 저자**가
 * 계약이다(현재 소속 층은 축이 달라 세지 않는다 — 저자 표가 "→ 현재 X"로 따로 말한다).
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { institutionList, institutionDetail, institutionAliasSummary, authorDetail } from "@/classify/lens-queries";
import {
  papers, authors, paperAuthors, institutions, institutionAliases, institutionAliasRevisions,
  paperInstitutions, entitySections, jobRuns, myAreas, tasks, paperTasks, taskAreaMap,
} from "@/db/schema";

// 시드: google(상위) ← google-deepmind(자식·서재 3편) · meta(서재 1편) · old-ai(google에 흡수 — 목록 제외)
async function seedInstitutions(db: TestDb) {
  const [google] = await db.insert(institutions).values({ slug: "google", name: "Google" }).returning();
  const [gdm] = await db.insert(institutions).values({ slug: "google-deepmind", name: "Google DeepMind", parentId: google.id }).returning();
  const [meta] = await db.insert(institutions).values({ slug: "meta", name: "Meta" }).returning();
  const [old] = await db.insert(institutions).values({ slug: "old-ai", name: "Old AI", mergedIntoId: google.id }).returning();

  const [p17] = await db.insert(papers).values({ title: "Attention Is All You Need", publicationDate: "2017-06-12" }).returning();
  const [p21] = await db.insert(papers).values({ title: "Chinchilla", publicationDate: "2021-03-01" }).returning();
  const [p23] = await db.insert(papers).values({ title: "Gemini", publicationDate: "2023-12-01" }).returning();
  const [pm] = await db.insert(papers).values({ title: "Llama", publicationDate: "2023-02-01" }).returning();

  const [alice] = await db.insert(authors).values({ name: "Alice A", slug: "alice-a", currentAffiliation: "Meta AI" }).returning();
  const [bob] = await db.insert(authors).values({ name: "Bob B", slug: "bob-b" }).returning();

  await db.insert(paperAuthors).values([
    { paperId: p17.id, authorId: alice.id, position: 0, affiliation: "Google Brain" },
    { paperId: p21.id, authorId: alice.id, position: 1, affiliation: "DeepMind" },
    { paperId: p23.id, authorId: bob.id, position: 0, affiliation: "Google DeepMind" },
    { paperId: pm.id, authorId: alice.id, position: 0, affiliation: "Meta AI" },
  ]);
  await db.insert(institutionAliases).values([
    { raw: "Google Brain", institutionId: gdm.id, source: "rule", layer: "author_affiliation", decidedAt: new Date("2026-09-17T00:00:00Z") },
    { raw: "DeepMind", institutionId: gdm.id, source: "rule", layer: "author_affiliation" },
    { raw: "Google DeepMind", institutionId: gdm.id, source: "llm", layer: "author_affiliation", verifyAttempts: 3 },
    { raw: "Meta AI", institutionId: meta.id, source: "manual", layer: "current_affiliation" },
    { raw: "Independent Researcher", institutionId: null, source: "llm", layer: "author_affiliation" },
    // D21: 세 칸(대기·실패·기관 아님)이 전부 살아 있는 핀 — pending 1행(미시도) + pending 1행(3회 실패).
    { raw: "Fresh Lab", institutionId: null, source: "pending", layer: "author_affiliation" },
    { raw: "Some Lab, Inc.", institutionId: null, source: "pending", layer: "paper_org", verifyAttempts: 3 },
  ]);
  await db.insert(paperInstitutions).values([
    { paperId: p17.id, institutionId: gdm.id, via: "author_affiliation", authorCount: 1 },
    { paperId: p21.id, institutionId: gdm.id, via: "author_affiliation", authorCount: 1 },
    { paperId: p23.id, institutionId: gdm.id, via: "author_affiliation", authorCount: 1 },
    { paperId: pm.id, institutionId: meta.id, via: "author_affiliation", authorCount: 1 },
  ]);
  return { google, gdm, meta, old, alice, bob, p17, p21, p23, pm };
}

describe("institutionList — 편수 내림 → 이름 오름, 흡수 기관 제외", () => {
  it("상위 이름·편수·저자 수·최근 연도·마커를 준다", async () => {
    const db = await createTestDb();
    const s = await seedInstitutions(db);
    const list = await institutionList(db);
    expect(list.map((r) => r.slug)).toEqual(["google-deepmind", "meta", "google"]); // 3편 · 1편 · 0편(이름 오름 동률)
    expect(list.map((r) => r.slug)).not.toContain("old-ai"); // merged_into는 목록에 없다
    const gdm = list[0];
    expect(gdm.paperCount).toBe(3);
    expect(gdm.authorCount).toBe(2); // alice(Google Brain·DeepMind) + bob(Google DeepMind) — 중복 제거
    expect(gdm.latestYear).toBe("2023");
    expect(gdm.parentSlug).toBe("google");
    expect(gdm.parentName).toBe("Google");
    expect(gdm.parentId).toBe(s.google.id);
    expect(gdm.profileCheckedAt).toBeNull();
  });
});

describe("institutionAliasSummary — 승격 회차 진행 표시(스펙 §11 운영)", () => {
  it("pending·3회 실패·기관 아님을 센다", async () => {
    const db = await createTestDb();
    await seedInstitutions(db);
    expect(await institutionAliasSummary(db)).toEqual({ pending: 1, failed: 1, notInstitution: 1 });
  });
});
```
실행 `npx vitest run tests/classify/lens-queries-institution.test.ts` → 빨강(`institutionList is not a function` / import 실패).

- [ ] **Step 2: `institutionList`·`institutionAliasSummary` 구현** `src/classify/lens-queries.ts` **말미**(`authorDetail` 끝 `:775` 뒤). import 보강: `:12`의 `import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";` → `isNotNull` 추가 · `:13-34` schema import에 `institutions, institutionAliases, institutionAliasRevisions, paperInstitutions, INSTITUTION_VERIFY_MAX_ATTEMPTS, type InstitutionLink, type InstitutionProfileSnapshot` 추가 · 새 import 3줄:
```ts
import { aliasKey, loadAliasMap } from "@/institutions/rebuild";
import { institutionMovements, type InstitutionMove } from "@/institutions/movement";
import { institutionTrajectory } from "@/institutions/trajectory";
```
본문:
```ts
// ── 기관 렌즈(/institutions) — 기관 스펙 §8 ────────────────────────────────
// 저자 블록과 같은 계약: 목록은 카드 재료, 상세는 9블록 재료를 **한 함수에서** 모아 페이지가 조립만 하게 한다.
// "저자 수"의 정의를 여기 한 번 못박는다: paper_authors.affiliation이 이 기관으로 접힌 distinct 저자
// (loadAliasMap이 흡수처까지 해소한다 — T3). authors.current_affiliation 층은 "지금 어디"라 편수와 축이 달라
// 합치지 않는다 — 상세 저자 표가 "→ 현재 X"로 따로 말하는 것이 그 층의 자리다.
// 원장 키는 T3 aliasKey 한 벌(D22) — 여기서 raw.trim()을 다시 적으면 키 규칙이 두 벌이 된다.

export type InstitutionListItem = {
  institutionId: string;
  slug: string;
  name: string;
  parentId: string | null; // collapseToParent(T3)의 parentOf 맵 재료 — 소형 그래프 "상위로 접기"
  parentSlug: string | null;
  parentName: string | null;
  paperCount: number; // paper_institutions 링크 수
  authorCount: number;
  latestYear: string | null;
  profileCheckedAt: Date | null;
  refreshRequestedAt: Date | null;
  verifyAttempts: number;
};

/** 흡수되지 않은 기관 전량, 편수 내림 → 이름 오름(결정론). 편수 0 기관도 준다 — 씨앗만 선 기관이
 *  목록에서 사라지면 승격 회차 뒤 "왜 안 보이나"를 화면이 답할 수 없다(페이지가 0편 묶음을 접어 둔다). */
export async function institutionList(db: Db): Promise<InstitutionListItem[]> {
  const rows = await db.select().from(institutions);
  const byId = new Map(rows.map((r) => [r.id, r]));

  const linkRows = await db
    .select({ institutionId: paperInstitutions.institutionId, publicationDate: papers.publicationDate })
    .from(paperInstitutions)
    .innerJoin(papers, eq(papers.id, paperInstitutions.paperId));
  const paperAgg = new Map<string, { n: number; latest: string | null }>();
  for (const l of linkRows) {
    const cur = paperAgg.get(l.institutionId) ?? { n: 0, latest: null };
    cur.n += 1;
    const y = l.publicationDate?.slice(0, 4) ?? null;
    if (y != null && (cur.latest == null || y > cur.latest)) cur.latest = y;
    paperAgg.set(l.institutionId, cur);
  }

  // 저자 수 — 별칭 원장으로 접은 뒤 distinct(TS 집계, N+1 금지). affiliation 전량은 5천 행 규모(실측 §2)라 안전.
  const aliasMap = await loadAliasMap(db);
  const affRows = await db
    .select({ authorId: paperAuthors.authorId, affiliation: paperAuthors.affiliation })
    .from(paperAuthors)
    .where(isNotNull(paperAuthors.affiliation));
  const authorAgg = new Map<string, Set<string>>();
  for (const r of affRows) {
    const id = aliasMap.get(aliasKey(r.affiliation ?? ""));
    if (id == null) continue;
    const set = authorAgg.get(id) ?? new Set<string>();
    set.add(r.authorId);
    authorAgg.set(id, set);
  }

  return rows
    .filter((r) => r.mergedIntoId == null)
    .map((r) => {
      const parent = r.parentId != null ? byId.get(r.parentId) ?? null : null;
      const agg = paperAgg.get(r.id);
      return {
        institutionId: r.id, slug: r.slug, name: r.name,
        parentId: r.parentId, parentSlug: parent?.slug ?? null, parentName: parent?.name ?? null,
        paperCount: agg?.n ?? 0, authorCount: authorAgg.get(r.id)?.size ?? 0, latestYear: agg?.latest ?? null,
        profileCheckedAt: r.profileCheckedAt, refreshRequestedAt: r.profileRefreshRequestedAt,
        verifyAttempts: r.verifyAttempts,
      };
    })
    .sort((a, b) => b.paperCount - a.paperCount || a.name.localeCompare(b.name));
}

/** 승격 회차 진행 한 줄(스펙 §11 운영 — "pending 수 실측"을 화면이 답한다). 상한은 schema 상수(D21). */
export async function institutionAliasSummary(db: Db): Promise<{ pending: number; failed: number; notInstitution: number }> {
  const rows = await db
    .select({ source: institutionAliases.source, institutionId: institutionAliases.institutionId, verifyAttempts: institutionAliases.verifyAttempts })
    .from(institutionAliases);
  let pending = 0, failed = 0, notInstitution = 0;
  for (const r of rows) {
    if (r.source === "pending") { if (r.verifyAttempts >= INSTITUTION_VERIFY_MAX_ATTEMPTS) failed += 1; else pending += 1; }
    else if (r.source === "llm" && r.institutionId == null) notInstitution += 1;
  }
  return { pending, failed, notInstitution };
}
```
→ `npx vitest run tests/classify/lens-queries-institution.test.ts` 초록(두 describe) · `npx tsc --noEmit -p .`. 커밋:
```
git add src/classify/lens-queries.ts tests/classify/lens-queries-institution.test.ts
git commit -F <msg>
```
`<msg>` 내용:
```
feat: T6 — institutionList·institutionAliasSummary(편수·저자 수·상위·흡수 제외) (§8)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

- [ ] **Step 3: 실패 테스트 — `institutionDetail`** 같은 파일에 추가:
```ts
describe("institutionDetail — 상세 9블록 재료", () => {
  it("없는 slug는 null", async () => {
    const db = await createTestDb();
    expect(await institutionDetail(db, "nope")).toBeNull();
  });

  it("헤더·논문·저자 표·별칭 표·마커", async () => {
    const db = await createTestDb();
    const s = await seedInstitutions(db);
    // entity_sections의 provenance 컬럼은 actor다(schema.ts:811 — 'llm' | 'user'). D21.
    await db.insert(entitySections).values({ entityKind: "institution", entityId: s.gdm.id, sectionKey: "definition", text: "Google의 연구 조직.", actor: "llm" });
    const d = (await institutionDetail(db, "google-deepmind"))!;
    expect(d.name).toBe("Google DeepMind");
    expect(d.parent).toEqual({ slug: "google", name: "Google" });
    expect(d.mergedInto).toBeNull();
    expect(d.paperCount).toBe(3);
    expect(d.authorCount).toBe(2);
    expect(d.description.text).toBe("Google의 연구 조직.");
    // ⑥ 연도 오름 nulls last → 제목 오름 · 이 기관 소속 저자만 순번과 함께
    expect(d.libraryPapers.map((p) => p.year)).toEqual(["2017", "2021", "2023"]);
    expect(d.libraryPapers[0].authors).toEqual([{ slug: "alice-a", name: "Alice A", position: 0, isFirst: true }]);
    // ⑦ 저자 표 — 편수 내림 → 이름 오름 · 현재 소속이 다르면 표시
    expect(d.authorRows.map((a) => [a.slug, a.papers])).toEqual([["alice-a", 2], ["bob-b", 1]]);
    expect(d.authorRows[0].currentAffiliation).toBe("Meta AI");
    expect(d.authorRows[0].currentInstitutionSlug).toBe("meta");
    expect(d.authorRows[0].currentDiffers).toBe(true);
    expect(d.authorRows[1].currentDiffers).toBe(false); // current_affiliation null이면 "다름"이 아니다
    // ⑨ 별칭 표 — 이 기관으로 접힌 raw만, raw 오름
    expect(d.aliases.map((a) => a.raw)).toEqual(["DeepMind", "Google Brain", "Google DeepMind"]);
    expect(d.aliases[2].verifyAttempts).toBe(3);
    expect(d.aliases[0].latestRevision).toBeNull();
    expect(d.aliases[0].canRevert).toBe(false);
  });

  it("흡수된 기관은 흡수처를 가리킨다(페이지가 이동 안내를 세운다)", async () => {
    const db = await createTestDb();
    await seedInstitutions(db);
    const d = (await institutionDetail(db, "old-ai"))!;
    expect(d.mergedInto).toEqual({ slug: "google", name: "Google" });
  });

  it("별칭 원장 최신 행이 있으면 되돌리기 가능 · revert 행 뒤에는 불가", async () => {
    const db = await createTestDb();
    const s = await seedInstitutions(db);
    // D16: 최신 행 판정은 created_at desc 한 열쇠(id는 random uuid — 2차 열쇠가 못 된다). 시각을 갈라 둔다.
    await db.insert(institutionAliasRevisions).values([
      { raw: "DeepMind", action: "promote", beforeId: null, afterId: s.gdm.id, reason: "규칙", actor: "rule", createdAt: new Date("2026-09-16T00:00:00Z") },
      { raw: "DeepMind", action: "reassign", beforeId: s.google.id, afterId: s.gdm.id, reason: "사용자 재지정", actor: "user", createdAt: new Date("2026-09-17T00:00:00Z") },
      { raw: "Google Brain", action: "revert", beforeId: s.gdm.id, afterId: s.gdm.id, reason: "되돌림", actor: "user", createdAt: new Date("2026-09-17T00:00:00Z") },
    ]);
    const d = (await institutionDetail(db, "google-deepmind"))!;
    const dm = d.aliases.find((a) => a.raw === "DeepMind")!;
    expect(dm.latestRevision?.action).toBe("reassign");
    expect(dm.canRevert).toBe(true);
    // D8: revert의 revert 금지 — API 409와 **같은 술어**(action !== "revert")를 화면이 먼저 닫는다.
    expect(d.aliases.find((a) => a.raw === "Google Brain")!.canRevert).toBe(false);
  });

  it("유입·유출과 궤적 — T3 결정론 함수를 이 기관으로 거른다", async () => {
    const db = await createTestDb();
    const s = await seedInstitutions(db);
    // alice: 2017 gdm → 2023(pm, Meta AI) meta → 현재 Meta AI(꼬리) · 유출 1건
    const [area] = await db.insert(myAreas).values({ slug: "llm", name: "LLM", hue: "#7aa2f7", position: 1 }).returning();
    const [task] = await db.insert(tasks).values({ name: "language-modeling", slug: "language-modeling" }).returning();
    await db.insert(taskAreaMap).values({ taskId: task.id, myAreaId: area.id, source: "manual" });
    await db.insert(paperTasks).values({ paperId: s.p17.id, taskId: task.id, isPrimary: true });
    const d = (await institutionDetail(db, "google-deepmind"))!;
    expect(d.movesOut.map((m) => [m.authorSlug, m.otherSlug])).toEqual([["alice-a", "meta"]]);
    expect(d.movesIn).toEqual([]);
    expect(d.trajectory).toContainEqual({ year: "2017", area: "llm", count: 1 });
    expect(d.trajectory.some((t) => t.area === "misc")).toBe(true); // 2021·2023은 영역 없음
    expect(d.areaMeta.llm).toEqual({ name: "LLM", hue: "#7aa2f7", position: 1 });
  });

  it("runnerActiveSinceRequest — 요청 뒤 뜬 미완 notes 러너만 센다(저자 §7과 같은 창)", async () => {
    const db = await createTestDb();
    const s = await seedInstitutions(db);
    await db.update(institutions).set({ profileRefreshRequestedAt: new Date("2026-09-17T01:00:00Z") }).where(eq(institutions.id, s.gdm.id));
    await db.insert(jobRuns).values({ job: "notes", startedAt: new Date("2026-09-17T00:00:00Z") }); // 요청 전 기동 — 다른 회차
    expect((await institutionDetail(db, "google-deepmind"))!.runnerActiveSinceRequest).toBe(false);
    await db.insert(jobRuns).values({ job: "notes", startedAt: new Date("2026-09-17T02:00:00Z") });
    expect((await institutionDetail(db, "google-deepmind"))!.runnerActiveSinceRequest).toBe(true);
  });
});
```
→ `npx vitest run tests/classify/lens-queries-institution.test.ts` 빨강(`institutionDetail is not a function`).

- [ ] **Step 4: `institutionDetail` 구현** `src/classify/lens-queries.ts` 말미에 이어서:
```ts
export type InstitutionPaperRow = {
  id: string;
  title: string | null;
  year: string | null;
  via: (typeof paperInstitutions.$inferSelect)["via"];
  /** 이 논문에서 **이 기관 소속**인 서재 저자(position 오름) — 순번 라벨은 화면이 authorPositionLabel로. */
  authors: { slug: string; name: string; position: number; isFirst: boolean }[];
  authorCount: number; // 그 논문의 저자 총수(순번 라벨 분모)
};

export type InstitutionAuthorRow = {
  authorId: string; slug: string; name: string;
  papers: number; // 이 기관 소속으로 쓴 서재 편수
  currentAffiliation: string | null;
  currentInstitutionSlug: string | null; // 접혔으면 링크 대상
  currentDiffers: boolean; // "→ 현재 X" 표시 여부(현재 소속이 있고 이 기관이 아닐 때만)
};

export type InstitutionMoveRow = {
  authorSlug: string; authorName: string;
  otherSlug: string | null; otherName: string; // 유입이면 이전 기관, 유출이면 다음 기관
  year: string | null; source: InstitutionMove["source"];
};

export type InstitutionAliasRow = {
  raw: string;
  source: (typeof institutionAliases.$inferSelect)["source"];
  layer: (typeof institutionAliases.$inferSelect)["layer"];
  decidedAt: Date | null;
  verifyAttempts: number;
  /** 자동 처리 상한 소진(D21 INSTITUTION_VERIFY_MAX_ATTEMPTS) — 배지 판정을 **서버가** 한다.
   *  라벨 모듈은 클라 번들이라 schema 값을 import하지 않는다(entity-kind-ui.ts 머리주석 규율). */
  attemptsExhausted: boolean;
  latestRevision: { id: string; action: string; actor: string; reason: string | null; createdAt: Date; revertedById: string | null } | null;
  canRevert: boolean;
};

export type InstitutionDetail = {
  institutionId: string; slug: string; name: string;
  parent: { slug: string; name: string } | null;
  mergedInto: { slug: string; name: string } | null;
  links: InstitutionLink[] | null;
  profileCheckedAt: Date | null;
  verifyAttempts: number;
  profileRefreshRequestedAt: Date | null;
  profileSnapshot: InstitutionProfileSnapshot | null;
  profileSnapshotAtRefresh: InstitutionProfileSnapshot | null; // D19 diff의 base(저장값끼리 비교는 금지 — page가 라이브와 뺀다)
  description: ResolvedDescription;
  sections: EntitySectionEntry; // 페이지가 loadEntityHistory에 그대로 넘긴다(이중 로드 회피 — 저자 동형)
  paperCount: number; authorCount: number; latestYear: string | null;
  libraryPapers: InstitutionPaperRow[];
  authorRows: InstitutionAuthorRow[];
  movesIn: InstitutionMoveRow[]; movesOut: InstitutionMoveRow[];
  trajectory: { year: string; area: string; count: number }[];
  areaMeta: Record<string, { name: string; hue: string; position: number }>;
  aliases: InstitutionAliasRow[];
  runnerActiveSinceRequest: boolean;
};

/** 기관 상세: slug 미존재 시 null(page가 notFound). 흡수된 기관도 페이지가 있어야 "흡수처로" 안내가 설 자리가
 *  있다(저자가 ambiguous에도 페이지를 주는 것과 같은 판단 — authorDetail 도크). */
export async function institutionDetail(db: Db, slug: string): Promise<InstitutionDetail | null> {
  const [inst] = await db.select().from(institutions).where(eq(institutions.slug, slug));
  if (!inst) return null;
  const all = await db.select({ id: institutions.id, slug: institutions.slug, name: institutions.name }).from(institutions);
  const metaById = new Map(all.map((r) => [r.id, r]));
  const metaOf = (id: string | null) => (id == null ? null : metaById.get(id) ?? null);

  // ⑥ 서재 논문 — 연도 오름 nulls last → 제목 오름(conceptDetail.usage·authorDetail과 같은 정렬).
  const linkRows = await db
    .select({ paperId: paperInstitutions.paperId, via: paperInstitutions.via, title: papers.title, publicationDate: papers.publicationDate })
    .from(paperInstitutions)
    .innerJoin(papers, eq(papers.id, paperInstitutions.paperId))
    .where(eq(paperInstitutions.institutionId, inst.id))
    .orderBy(sql`${papers.publicationDate} ASC NULLS LAST`, asc(papers.title));
  const paperIds = linkRows.map((r) => r.paperId);

  const paRows = paperIds.length === 0 ? [] : await db
    .select({
      paperId: paperAuthors.paperId, authorId: authors.id, slug: authors.slug, name: authors.name,
      position: paperAuthors.position, affiliation: paperAuthors.affiliation, currentAffiliation: authors.currentAffiliation,
    })
    .from(paperAuthors)
    .innerJoin(authors, eq(authors.id, paperAuthors.authorId))
    .where(inArray(paperAuthors.paperId, paperIds))
    .orderBy(asc(paperAuthors.position));

  const aliasMap = await loadAliasMap(db);
  const foldsHere = (raw: string | null) => raw != null && aliasMap.get(aliasKey(raw)) === inst.id;
  const mineByPaper = new Map<string, InstitutionPaperRow["authors"]>();
  const totalByPaper = new Map<string, number>();
  const authorAgg = new Map<string, InstitutionAuthorRow>();
  for (const r of paRows) {
    totalByPaper.set(r.paperId, (totalByPaper.get(r.paperId) ?? 0) + 1);
    if (!foldsHere(r.affiliation)) continue;
    const list = mineByPaper.get(r.paperId) ?? [];
    list.push({ slug: r.slug, name: r.name, position: r.position, isFirst: r.position === 0 });
    mineByPaper.set(r.paperId, list);
    const curId = r.currentAffiliation != null ? aliasMap.get(aliasKey(r.currentAffiliation)) ?? null : null;
    const prev = authorAgg.get(r.authorId);
    if (prev) prev.papers += 1;
    else authorAgg.set(r.authorId, {
      authorId: r.authorId, slug: r.slug, name: r.name, papers: 1,
      currentAffiliation: r.currentAffiliation,
      currentInstitutionSlug: curId != null ? metaOf(curId)?.slug ?? null : null,
      currentDiffers: r.currentAffiliation != null && curId !== inst.id,
    });
  }
  const libraryPapers: InstitutionPaperRow[] = linkRows.map((r) => ({
    id: r.paperId, title: r.title, year: r.publicationDate?.slice(0, 4) ?? null, via: r.via,
    authors: mineByPaper.get(r.paperId) ?? [], authorCount: totalByPaper.get(r.paperId) ?? 0,
  }));
  const authorRows = [...authorAgg.values()].sort((a, b) => b.papers - a.papers || a.name.localeCompare(b.name));

  // ⑧ 유입·유출 — T3 결정론 함수를 이 기관으로 거른다(그래프 계약과 같은 원천 하나).
  const moves = await institutionMovements(db);
  const toRow = (m: InstitutionMove, otherId: string | null): InstitutionMoveRow => ({
    authorSlug: m.authorSlug, authorName: m.authorName,
    otherSlug: metaOf(otherId)?.slug ?? null, otherName: metaOf(otherId)?.name ?? "(미상)",
    year: m.year, source: m.source,
  });
  const movesIn = moves.filter((m) => m.toId === inst.id).map((m) => toRow(m, m.fromId));
  const movesOut = moves.filter((m) => m.fromId === inst.id).map((m) => toRow(m, m.toId));

  // ⑤ 궤적 + 색 — 영역 hue는 my_areas가 소유(새 색 발명 금지 — lens-queries 머리 주석).
  const trajectory = await institutionTrajectory(db, inst.id);
  const areaRows = await db.select().from(myAreas);
  const areaMeta: InstitutionDetail["areaMeta"] = {};
  for (const a of areaRows) areaMeta[a.slug] = { name: a.name, hue: a.hue, position: a.position };

  // ⑨ 별칭 표 — 이 기관으로 접힌 raw(raw 오름) + 각 raw의 최신 원장 행(D16: created_at desc 한 열쇠).
  const aliasRows = await db.select().from(institutionAliases).where(eq(institutionAliases.institutionId, inst.id)).orderBy(asc(institutionAliases.raw));
  const revRows = aliasRows.length === 0 ? [] : await db
    .select().from(institutionAliasRevisions)
    .where(inArray(institutionAliasRevisions.raw, aliasRows.map((a) => a.raw)))
    .orderBy(desc(institutionAliasRevisions.createdAt));
  const latestByRaw = new Map<string, (typeof revRows)[number]>();
  for (const r of revRows) if (!latestByRaw.has(r.raw)) latestByRaw.set(r.raw, r);
  const aliases: InstitutionAliasRow[] = aliasRows.map((a) => {
    const latest = latestByRaw.get(a.raw) ?? null;
    return {
      raw: a.raw, source: a.source, layer: a.layer, decidedAt: a.decidedAt, verifyAttempts: a.verifyAttempts,
      attemptsExhausted: a.verifyAttempts >= INSTITUTION_VERIFY_MAX_ATTEMPTS,
      latestRevision: latest && { id: latest.id, action: latest.action, actor: latest.actor, reason: latest.reason, createdAt: latest.createdAt, revertedById: latest.revertedById },
      // 되돌리기는 **최신 행 하나**만(§3.3) — 이미 되돌린 행과 revert 행 자신은 제외(D8: API 409와 같은 술어).
      canRevert: latest != null && latest.revertedById == null && latest.action !== "revert",
    };
  });

  // 상태기 running — 저자 §7과 같은 창(요청 전에 뜬 러너는 다른 회차라 세지 않는다).
  let runnerActiveSinceRequest = false;
  if (inst.profileRefreshRequestedAt != null) {
    const running = await db.select({ id: jobRuns.id }).from(jobRuns)
      .where(and(eq(jobRuns.job, "notes"), isNull(jobRuns.finishedAt), gt(jobRuns.startedAt, inst.profileRefreshRequestedAt)))
      .limit(1);
    runnerActiveSinceRequest = running.length > 0;
  }

  const sections = (await loadEntitySections(db, "institution", [inst.id])).get(inst.id) ?? {};
  const parentMeta = metaOf(inst.parentId);
  const mergedMeta = metaOf(inst.mergedIntoId);
  return {
    institutionId: inst.id, slug: inst.slug, name: inst.name,
    parent: parentMeta && { slug: parentMeta.slug, name: parentMeta.name },
    mergedInto: mergedMeta && { slug: mergedMeta.slug, name: mergedMeta.name },
    links: inst.links, profileCheckedAt: inst.profileCheckedAt, verifyAttempts: inst.verifyAttempts,
    profileRefreshRequestedAt: inst.profileRefreshRequestedAt,
    profileSnapshot: inst.profileSnapshot, profileSnapshotAtRefresh: inst.profileSnapshotAtRefresh,
    description: descriptionFromSections({ description: null }, sections), sections,
    paperCount: linkRows.length, authorCount: authorRows.length,
    latestYear: libraryPapers.reduce<string | null>((m, p) => (p.year != null && (m == null || p.year > m) ? p.year : m), null),
    libraryPapers, authorRows, movesIn, movesOut, trajectory, areaMeta, aliases, runnerActiveSinceRequest,
  };
}
```
→ `npx vitest run tests/classify/lens-queries-institution.test.ts` 전부 초록 · `npx tsc --noEmit -p .` 통과. 커밋:
```
git add src/classify/lens-queries.ts tests/classify/lens-queries-institution.test.ts
git commit -F <msg>
```
```
feat: T6 — institutionDetail(헤더·논문·저자·이동·궤적·별칭·러너 창) (§8)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

---

- [ ] **Step 5: 실패 테스트 — 갱신 상태기 일반형** `tests/home/entity-refresh-state.test.ts` 신설. **기존 `tests/home/author-refresh-state.test.ts`는 한 글자도 고치지 않는다**(그 파일이 저자 경로의 회귀 핀이다):
```ts
/**
 * 갱신 상태기 일반형(기관 스펙 §8 — 저자 author-refresh-state의 kind 매개변수화 승격본).
 * 저자 갈래는 tests/home/author-refresh-state.test.ts가 **무변으로** 지킨다 — 여기는 kind 축만 본다:
 *   ① 차단 규칙이 kind별로 다르다(author: identityVerdict ambiguous · institution: 흡수됨) ② 나머지 5상태는 공통.
 */
import { describe, it, expect } from "vitest";
import {
  entityRefreshState, AMBIGUOUS_BLOCKED_TEXT, MERGED_BLOCKED_TEXT, NO_PROFILE_PENDING_TEXT,
  REFRESH_PENDING_HINT, type EntityRefreshInput,
} from "@/app/entity-refresh-state";
import { authorRefreshState } from "@/app/authors/author-refresh-state";

const at = new Date("2026-09-10T03:00:00Z");
const fmt = (d: Date) => `T${d.getTime()}`;
const base: EntityRefreshInput = {
  kind: "institution", checkedAt: at, profileRefreshRequestedAt: null, verifyAttempts: 0,
  runnerActiveSinceRequest: false, latestReview: null, policyVerifyLimit: 5,
};

describe("entityRefreshState — kind 축", () => {
  it("institution: 흡수된 기관은 모든 상태보다 앞서 닫힌다(API 409와 한 쌍)", () => {
    const s = entityRefreshState({ ...base, mergedInto: true, latestReview: { createdAt: at, action: "update", reason: "x" } }, fmt);
    expect(s).toEqual({ state: "idle", text: MERGED_BLOCKED_TEXT, canRequest: false });
    expect(MERGED_BLOCKED_TEXT).toContain("흡수처");
  });
  it("institution: ambiguous 어휘가 없다 — identityVerdict 미지정이 정상 경로", () => {
    expect(entityRefreshState(base, fmt)).toEqual({ state: "idle", text: "아직 프로필 없음", canRequest: true });
    expect(entityRefreshState({ ...base, checkedAt: null }, fmt)).toEqual({ state: "idle", text: NO_PROFILE_PENDING_TEXT, canRequest: false });
  });
  it("author: ambiguous 차단은 일반형에서도 그대로 — 시ム이 같은 값을 돌려준다", () => {
    const via = entityRefreshState({ ...base, kind: "author", identityVerdict: "ambiguous" }, fmt);
    expect(via).toEqual({ state: "idle", text: AMBIGUOUS_BLOCKED_TEXT, canRequest: false });
    expect(authorRefreshState({
      identityCheckedAt: at, identityVerdict: "ambiguous", profileRefreshRequestedAt: null, verifyAttempts: 0,
      runnerActiveSinceRequest: false, latestReview: null, policyVerifyLimit: 5,
    }, fmt)).toEqual(via);
  });
  it("공통 5상태(failed > running > requested > done > idle)는 kind와 무관", () => {
    expect(entityRefreshState({ ...base, profileRefreshRequestedAt: at, verifyAttempts: 3, runnerActiveSinceRequest: true }, fmt).state).toBe("failed");
    expect(entityRefreshState({ ...base, profileRefreshRequestedAt: at, runnerActiveSinceRequest: true }, fmt).state).toBe("running");
    expect(entityRefreshState({ ...base, profileRefreshRequestedAt: at, policyVerifyLimit: 0 }, fmt).state === "requested").toBe(true);
    expect(entityRefreshState({ ...base, latestReview: { createdAt: at, action: "no_change", reason: "x" } }, fmt).state).toBe("done");
  });
  it("최초 대기 안내문은 kind별로 다른 말을 한다(저자는 정체성, 기관은 프로필)", () => {
    expect(REFRESH_PENDING_HINT.author).toContain("정체성");
    expect(REFRESH_PENDING_HINT.institution).toContain("프로필");
  });
});
```
→ `npx vitest run tests/home/entity-refresh-state.test.ts` 빨강(`@/app/entity-refresh-state` 없음).

- [ ] **Step 6: 상태기 승격 + 저자 시ム** 현재 `src/app/authors/author-refresh-state.ts:36-53`의 본문을 **그대로 옮기고** 차단 절만 kind로 가른다. 신설 `src/app/entity-refresh-state.ts`:
```ts
// 프로필 갱신 상태기(저자 스펙 §7 · 기관 스펙 §8) — DB·react 미의존 순수 판정, **kind 매개변수화**.
// 우선순위: 차단(kind별) > failed > running > requested > done > idle. 재료는 각 kind의 detail 쿼리가 읽어 내려준다:
//   running = job_runs "notes" finishedAt null ∧ startedAt > profile_refresh_requested_at
//   done    = latestLlmReview(kind) — no_change 포함 최신 1행
// "즉시 실행"은 없다 — 웹은 플래그만 세우고(F-2 관례) 다음 러너 회차가 처리한다(RUNNER_TIMING_NOTE).
// 차단은 **모든 상태보다 앞선다**: 저자는 정체성 ambiguous(의심스러운 정체성으로 definition·links를 쓰게 된다),
// 기관은 흡수됨(merged_into — 갱신해야 할 정본은 흡수처다). 두 갈래 다 API 409와 한 쌍이고, 탈출구를 문구가 말한다.
// kind가 늘면 Record<RefreshKind, …> 표가 tsc에서 깨진다(entity-kind-ui.ts 전수성 규율 동형).

import type { IdentityVerdict } from "@/app/authors/author-labels";

export type RefreshKind = "author" | "institution";

export type EntityRefreshInput = {
  kind: RefreshKind;
  /** 최초 수렴 마커 — 저자 identity_checked_at · 기관 profile_checked_at. null이면 최초 검증 대기. */
  checkedAt: Date | null;
  /** 저자 전용 — 기관엔 정체성 축이 없다(스펙 §8: 차단 조건이 kind마다 다르다). */
  identityVerdict?: IdentityVerdict | null;
  /** 기관 전용 — merged_into_id not null. */
  mergedInto?: boolean;
  profileRefreshRequestedAt: Date | null;
  verifyAttempts: number;
  runnerActiveSinceRequest: boolean;
  latestReview: { createdAt: Date; action: string; reason: string | null } | null;
  policyVerifyLimit: number;
};

export type EntityRefreshState =
  | { state: "idle"; text: string; canRequest: boolean }
  | { state: "requested"; text: string; requestedAt: Date; warning: string | null }
  | { state: "running"; text: string }
  | { state: "failed"; text: string }
  | { state: "done"; text: string; reason: string | null; canRequest: true };

/** API warning과 같은 문구(저자 requestProfileRefresh · 기관 T5 requestInstitutionRefresh — 두 곳이 같은 말을 한다). */
export const BUDGET_ZERO_WARNING = "검증 예산 0 — /status에서 올려야 실행됩니다";
/** 스펙 §7 지연·소실 창의 정직한 표기 — consumeRunNow가 가드보다 앞이라 실행 중 요청은 다음 창으로 밀린다. */
export const RUNNER_TIMING_NOTE = "다음 러너 회차(최대 60분 · 러너 실행 중이면 다음 시간 창)에 처리됩니다";
/** 저자 차단 문구 — API 409(refresh/logic.ts AMBIGUOUS_BLOCKED_ERROR)와 같은 탈출구를 가리킨다. */
export const AMBIGUOUS_BLOCKED_TEXT = "정체성 미확정 — 갱신 불가(S2 id 지정 또는 재검증 먼저)";
/** 기관 차단 문구 — 흡수된 기관의 정본은 흡수처다(기관 스펙 §6 409 MERGED_BLOCKED_ERROR와 한 쌍). */
export const MERGED_BLOCKED_TEXT = "흡수된 기관 — 갱신 불가(흡수처에서 갱신)";
/** 최초 검증 전 idle 문구(두 kind 공용) — 버튼 안내문 노출이 이 문자열과 같은지로 갈린다. */
export const NO_PROFILE_PENDING_TEXT = "아직 프로필 없음 · 최초 검증 대기";
/** 최초 대기 안내문 — 차단 문구와 **다른 말**이라 겹치면 안 된다(버튼이 하나만 고른다). */
export const REFRESH_PENDING_HINT: Record<RefreshKind, string> = {
  author: "검증기가 정체성을 확인한 뒤 갱신할 수 있습니다",
  institution: "검증기가 최초 프로필을 쓴 뒤 갱신할 수 있습니다",
};

export function entityRefreshState(i: EntityRefreshInput, fmt: (d: Date) => string): EntityRefreshState {
  if (i.kind === "author" && i.identityVerdict === "ambiguous") return { state: "idle", text: AMBIGUOUS_BLOCKED_TEXT, canRequest: false };
  if (i.kind === "institution" && i.mergedInto === true) return { state: "idle", text: MERGED_BLOCKED_TEXT, canRequest: false };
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
  if (i.checkedAt == null) return { state: "idle", text: NO_PROFILE_PENDING_TEXT, canRequest: false };
  return { state: "idle", text: "아직 프로필 없음", canRequest: true };
}
```
(`verifyAttempts >= 3`의 3은 승격 전 `author-refresh-state.ts:41`의 **바이트 이동**이다 — 기관 쪽 상한은 별칭 배지만 D21 `INSTITUTION_VERIFY_MAX_ATTEMPTS`를 쓴다. 두 kind의 상한이 실제로 갈라지는 날 Record로 연다.)

`src/app/authors/author-refresh-state.ts` 전량을 시ム으로 치환(기존 export 이름·형상 유지 — `authorRefreshState`·`AuthorRefreshInput`·`AuthorRefreshState`·`AMBIGUOUS_BLOCKED_TEXT`·`BUDGET_ZERO_WARNING`·`RUNNER_TIMING_NOTE`가 전부 살아 있어야 기존 테스트 2개가 무변으로 돈다):
```ts
// 저자 프로필 갱신 상태기 — **일반형(entity-refresh-state.ts)의 저자 어댑터**(기관 사이클 T6 승격).
// 판정 본문은 일반형 한 곳이고 여기는 저자 필드명(identity_checked_at)만 맞춘다. 이 파일의 export 이름·형상은
// 승격 전과 같다 — tests/home/author-refresh-state.test.ts·author-refresh-button-render.test.tsx가 무변으로 돈다.
import type { IdentityVerdict } from "@/app/authors/author-labels";
import { entityRefreshState, type EntityRefreshInput, type EntityRefreshState } from "@/app/entity-refresh-state";

export { AMBIGUOUS_BLOCKED_TEXT, BUDGET_ZERO_WARNING, RUNNER_TIMING_NOTE } from "@/app/entity-refresh-state";

export type AuthorRefreshState = EntityRefreshState;
export type AuthorRefreshInput =
  Omit<EntityRefreshInput, "kind" | "checkedAt" | "mergedInto" | "identityVerdict">
  & { identityCheckedAt: Date | null; identityVerdict: IdentityVerdict | null };

export function authorRefreshState(i: AuthorRefreshInput, fmt: (d: Date) => string): AuthorRefreshState {
  return entityRefreshState({
    kind: "author", checkedAt: i.identityCheckedAt, identityVerdict: i.identityVerdict,
    profileRefreshRequestedAt: i.profileRefreshRequestedAt, verifyAttempts: i.verifyAttempts,
    runnerActiveSinceRequest: i.runnerActiveSinceRequest, latestReview: i.latestReview,
    policyVerifyLimit: i.policyVerifyLimit,
  }, fmt);
}
```
→ `npx vitest run tests/home/entity-refresh-state.test.ts tests/home/author-refresh-state.test.ts` 둘 다 초록(저자 테스트 파일 **무변**) · `npx tsc --noEmit -p .`. 커밋:
```
git add src/app/entity-refresh-state.ts src/app/authors/author-refresh-state.ts tests/home/entity-refresh-state.test.ts
git commit -F <msg>
```
`<msg>`:
```
refactor: T6 — 갱신 상태기 kind 매개변수화(entityRefreshState·차단 2갈래·저자 어댑터) (§8)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

- [ ] **Step 7: 클라 래퍼 공용층(apiCall) 승격 + 저자 author-client 위임** — 단계 크기 규율로 버튼(Step 8)과 나눈다. 신설 `src/app/entity-refresh-client.ts`(현재 `src/app/authors/author-client.ts:14-25`의 사설 `call`·`JSON_HEADERS`를 **바이트 이동** + method에 `PATCH` 추가):
```ts
/**
 * 엔티티 API 클라 래퍼 공용층 — 직렬화를 타입이 있는 자리에 가둔다(author-client.ts 머리주석 계승).
 * 반환은 throw가 아니라 { ok:false, error }(버튼 옆 인라인 문구). DB를 import하지 않는다(클라 번들).
 */
import type { RefreshKind } from "@/app/entity-refresh-state";

export type EntityApiResult<T> = { ok: true; data: T } | { ok: false; error: string };
/** 저자·기관 refresh 응답의 ok 형상 — warning은 정책 verifyLimitPerRun 0일 때만 온다(키 자체가 없다). */
export type RunNowOk = { ok: true; policyVerifyLimit: number; warning?: string };

const JSON_HEADERS = { "Content-Type": "application/json" };

export async function apiCall<T>(url: string, method: "POST" | "DELETE" | "PATCH", body?: Record<string, unknown>): Promise<EntityApiResult<T>> {
  try {
    const res = await fetch(url, { method, headers: JSON_HEADERS, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) return { ok: false, error: data.error ?? `요청 실패 (HTTP ${res.status})` };
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** kind → refresh 엔드포인트. 경로 조립을 소비처마다 복제하지 않는다(ENTITY_PAGE_HREF와 같은 판단). */
const REFRESH_PATH: Record<RefreshKind, (id: string) => string> = {
  author: (id) => `/api/authors/${id}/refresh`,
  institution: (id) => `/api/institutions/${id}/refresh`,
};
export function requestEntityRefresh(kind: RefreshKind, id: string): Promise<EntityApiResult<RunNowOk>> {
  return apiCall<RunNowOk>(REFRESH_PATH[kind](id), "POST");
}
export function cancelEntityRefresh(kind: RefreshKind, id: string): Promise<EntityApiResult<{ ok: true }>> {
  return apiCall(REFRESH_PATH[kind](id), "DELETE");
}
```
`src/app/authors/author-client.ts:14-34` 치환 — 사설 `call`·`JSON_HEADERS` 삭제, 나머지 4함수는 **시그니처·URL 무변**(머리 주석 `:1-6`은 "공용층 위임" 한 줄만 덧붙여 유지):
```ts
import { apiCall, cancelEntityRefresh, requestEntityRefresh, type EntityApiResult, type RunNowOk } from "@/app/entity-refresh-client";

export type AuthorClientResult<T> = EntityApiResult<T>;
export type { RunNowOk };

/** 프로필 갱신 요청(§7) — 플래그+runNowRequested. 본문 없음. */
export function requestAuthorRefresh(authorId: string) { return requestEntityRefresh("author", authorId); }
/** 요청 취소(§7 requested 상태의 "요청 취소" = profile_refresh_requested_at null). DELETE 같은 경로. */
export function cancelAuthorRefresh(authorId: string) { return cancelEntityRefresh("author", authorId); }
/** 수동 S2 id 지정(§5.3) — { action:"setS2", s2AuthorId }. */
export function setAuthorS2Id(authorId: string, s2AuthorId: string): Promise<AuthorClientResult<{ ok: true }>> {
  return apiCall(`/api/authors/${authorId}/identity`, "POST", { action: "setS2", s2AuthorId });
}
/** 원장 행 단위 되돌리기(§5.3) — { revisionId }. */
export function revertAuthorIdentity(authorId: string, revisionId: string): Promise<AuthorClientResult<{ ok: true }>> {
  return apiCall(`/api/authors/${authorId}/identity-revert`, "POST", { revisionId });
}
/** 정체성 재검증(§5.3) — identity_checked_at null + runNowRequested. 응답은 refresh와 같은 RunNowOk. */
export function reverifyAuthor(authorId: string): Promise<AuthorClientResult<RunNowOk>> {
  return apiCall<RunNowOk>(`/api/authors/${authorId}/reverify`, "POST");
}
```
→ `npx tsc --noEmit -p .` · `npx vitest run tests/api tests/home/author-refresh-button-render.test.tsx` 초록(URL·반환 형상 무변이라 API 테스트가 그 증명). 커밋:
```
git add src/app/entity-refresh-client.ts src/app/authors/author-client.ts
git commit -F <msg>
```
`<msg>`:
```
refactor: T6 — 클라 API 래퍼 공용층(apiCall·requestEntityRefresh) 승격, 저자 클라는 위임 (§8)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

- [ ] **Step 8: 버튼 승격 + 저자 래퍼** 신설 `src/app/entity-refresh-button.tsx` — 현재 `author-refresh-button.tsx:14-79`의 **마크업을 그대로** 옮기고 세 곳만 바꾼다: ① props `{kind, entityId, …}` ② 호출 `requestAuthorRefresh(authorId)` → `requestEntityRefresh(kind, entityId)`(cancel 동형) ③ 안내문 조건 `:66` `state.text !== AMBIGUOUS_BLOCKED_TEXT` → `state.text === NO_PROFILE_PENDING_TEXT`(부정 조건의 긍정형 — 차단 문구가 kind마다 늘어도 안내문이 새지 않는다)와 문구 `REFRESH_PENDING_HINT[kind]`:
```tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { cancelEntityRefresh, requestEntityRefresh } from "@/app/entity-refresh-client";
import {
  NO_PROFILE_PENDING_TEXT, REFRESH_PENDING_HINT, RUNNER_TIMING_NOTE,
  type EntityRefreshState, type RefreshKind,
} from "@/app/entity-refresh-state";

// 프로필 갱신 블록(저자 §7·§9 ⑤ · 기관 §8) — F-2 플래그 관례: 웹은 DB 플래그와 runNowRequested만 세우고
// CLI 러너(60분 틱)가 읽어 처리한다. "즉시"는 없다 — 문구가 정직하게 말한다. 상태 판정은 서버(page → 순수
// 상태기)가 하고 이 컴포넌트는 표시·버튼만. 성공 시 router.refresh()(section-editor.tsx 관례).
// kind 매개변수화(기관 T6): 저자 래퍼는 AuthorRefreshButton으로 남고 렌더 출력은 **바이트 동일**이다
// (tests/home/author-refresh-button-render.test.tsx 무변이 그 증명 — EntityLinkCards 승격과 같은 조건).

export function EntityRefreshButton(props: { kind: RefreshKind; entityId: string; state: EntityRefreshState; lockedSectionCount: number }) {
  const { kind, entityId, state, lockedSectionCount } = props;
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function request() {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    const r = await requestEntityRefresh(kind, entityId);
    setBusy(false);
    if (!r.ok) { setMsg(r.error); return; }
    setMsg(r.data.warning ?? `요청했습니다 — ${RUNNER_TIMING_NOTE}`);
    router.refresh();
  }

  async function cancel() {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    const r = await cancelEntityRefresh(kind, entityId);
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
        {/* idle·요청 불가는 kind마다 갈래가 다르다(상태기 차단 절). 이 안내문은 **최초 검증 대기** 하나의 말이고,
            차단(ambiguous·흡수됨)은 state.text가 이미 탈출구를 말하므로 덧붙이면 서로 다른 말이 겹친다. */}
        {state.state === "idle" && !state.canRequest && state.text === NO_PROFILE_PENDING_TEXT && (
          <span style={{ fontSize: 12, color: "var(--muted)" }}>{REFRESH_PENDING_HINT[kind]}</span>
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
`src/app/authors/author-refresh-button.tsx` 전량 → 래퍼(**D23**: 이 래퍼가 남으므로 `authors/[slug]/page.tsx:16,85`는 이 태스크에서 무변이다):
```tsx
"use client";
import { EntityRefreshButton } from "@/app/entity-refresh-button";
import type { AuthorRefreshState } from "@/app/authors/author-refresh-state";
// 저자 갱신 버튼 — 일반형의 kind="author" 래퍼(AuthorLinkCards가 EntityLinkCards를 감싸는 것과 같은 형태).
// 렌더 출력은 바이트 동일: tests/home/author-refresh-button-render.test.tsx가 무변으로 돈다
// ("검증기가 정체성을 확인한 뒤 갱신할 수 있습니다" 문구는 REFRESH_PENDING_HINT.author에서 같은 문자열로 나온다).
export function AuthorRefreshButton(props: { authorId: string; state: AuthorRefreshState; lockedSectionCount: number }) {
  return <EntityRefreshButton kind="author" entityId={props.authorId} state={props.state} lockedSectionCount={props.lockedSectionCount} />;
}
```
→ `npx vitest run tests/home/author-refresh-button-render.test.tsx` 초록(**무변**) · `npx tsc --noEmit -p .` · 이동이 바이트 동일인지 `git diff --stat -- src/app/authors/author-refresh-button.tsx src/app/entity-refresh-button.tsx` 한 줄로 확인(저자 파일 −66줄 안팎·신설 +80줄 안팎이면 이동, 순증이 크면 마크업을 새로 쓴 것이다). 커밋:
```
git add src/app/entity-refresh-button.tsx src/app/authors/author-refresh-button.tsx
git commit -F <msg>
```
`<msg>`:
```
refactor: T6 — EntityRefreshButton 승격(저자는 kind 래퍼·출력 무변) (§8)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

---

- [ ] **Step 9: 실패 테스트 — 소형 그래프 조립·레이아웃(순수)** `tests/home/institution-movement-layout.test.ts`:
```ts
/**
 * 이동 소형 그래프(기관 스펙 §8) — 서버에서 한 번 돌려 정적 SVG로 내려보내는 레이아웃의 **결정론**이 계약이다.
 * d3-force를 쓰지 않는다(D10 — 스펙 §8 문언 정정): 난수 없는 고정 반복 배치라 같은 입력 = 같은 좌표.
 */
import { describe, it, expect } from "vitest";
import { buildMovementGraph, collapseMovementNodes, layoutMovementGraph, MOVEMENT_MAX_NODES } from "@/app/institutions/movement-layout";

const nodes = [
  { id: "g", slug: "google", name: "Google", papers: 9, parentId: null },
  { id: "d", slug: "google-deepmind", name: "Google DeepMind", papers: 4, parentId: "g" },
  { id: "m", slug: "meta", name: "Meta", papers: 2, parentId: null },
];
const moves = [
  { fromId: "d", toId: "m", authorName: "Alice A" },
  { fromId: "d", toId: "m", authorName: "Bob B" },
  { fromId: "m", toId: "g", authorName: "Carol C" },
  { fromId: "g", toId: "d", authorName: "Dan D" }, // 같은 상위 안 — collapse 뒤 사라진다(간선 접기는 T3)
];

describe("buildMovementGraph", () => {
  it("간선은 (from,to)별 **저자 이름 집합**(툴팁 재료)·이름 오름, 노드는 편수 내림 → 이름 오름", () => {
    const g = buildMovementGraph(nodes, moves);
    expect(g.nodes.map((n) => n.slug)).toEqual(["google", "google-deepmind", "meta"]);
    const dm = g.edges.find((e) => e.from === "d" && e.to === "m")!;
    expect(dm.authors).toEqual(["Alice A", "Bob B"]);
    expect(g.edges.map((e) => `${e.from}>${e.to}`)).toEqual(["d>m", "g>d", "m>g"]); // from·to 오름(결정론)
  });
  it("노드 상한 — 편수 상위 MOVEMENT_MAX_NODES개만, 잘린 노드의 간선도 사라진다", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ id: `n${i}`, slug: `s${i}`, name: `N${String(i).padStart(2, "0")}`, papers: 60 - i, parentId: null }));
    const g = buildMovementGraph(many, [{ fromId: "n0", toId: "n59", authorName: "X" }]);
    expect(MOVEMENT_MAX_NODES).toBe(50);
    expect(g.nodes).toHaveLength(50);
    expect(g.edges).toEqual([]);
  });
  it("자기 간선(from===to)은 이동이 아니다", () => {
    expect(buildMovementGraph(nodes, [{ fromId: "g", toId: "g", authorName: "X" }]).edges).toEqual([]);
  });
});

describe("collapseMovementNodes — '상위로 접기'", () => {
  it("자식 편수를 상위로 합치고 자식 노드를 지운다(간선 접기는 T3 collapseToParent의 몫)", () => {
    const c = collapseMovementNodes(nodes);
    expect(c.map((n) => [n.slug, n.papers])).toEqual([["google", 13], ["meta", 2]]);
  });
  it("상위가 목록 밖이면 자기 자신으로 남는다(상한에 잘린 상위 — 노드가 증발하지 않는다)", () => {
    const orphan = [{ id: "d", slug: "google-deepmind", name: "Google DeepMind", papers: 4, parentId: "zzz" }];
    expect(collapseMovementNodes(orphan)).toEqual(orphan);
  });
});

describe("layoutMovementGraph — 결정론", () => {
  const g = buildMovementGraph(nodes, moves);
  it("같은 입력 = 같은 좌표(두 번 돌려 동일)", () => {
    expect(layoutMovementGraph(g)).toEqual(layoutMovementGraph(g));
  });
  it("좌표는 캔버스 안, 반경은 force-config nodeRadius(편수)", () => {
    const l = layoutMovementGraph(g);
    for (const n of l.nodes) {
      expect(n.x).toBeGreaterThanOrEqual(n.r);
      expect(n.x).toBeLessThanOrEqual(l.width - n.r);
      expect(n.y).toBeGreaterThanOrEqual(n.r);
      expect(n.y).toBeLessThanOrEqual(l.height - n.r);
    }
    expect(l.nodes.find((n) => n.slug === "google")!.r).toBeCloseTo(7 + Math.sqrt(9) * 2, 6);
  });
  it("노드 0개면 빈 레이아웃(페이지가 블록째 생략)", () => {
    expect(layoutMovementGraph({ nodes: [], edges: [] }).nodes).toEqual([]);
  });
});
```
→ `npx vitest run tests/home/institution-movement-layout.test.ts` 빨강(모듈 없음).

- [ ] **Step 10: `movement-layout.ts` 구현** — 순수(react·DB·d3 미의존). `src/app/institutions/movement-layout.ts`:
```ts
/**
 * 이동 소형 그래프의 조립·배치(기관 스펙 §8) — **서버에서 한 번 계산해 정적 SVG로 내려보낸다**.
 * /graph의 노드·간선 계약은 무접촉이고 여기 좌표는 이 블록 전용이다.
 * 왜 자체 배치인가(D10 — 스펙 §8 문언 정정): d3-force는 이 저장소의 선언 의존이 아니고(package.json — 이번
 * 사이클 무접촉 파일), react-force-graph-2d가 끌고 온 d3-force-3d는 타입도 없는 전이 의존이라 서버 코드가
 * 기대면 안 된다. 대신 **난수 없는 고정 반복**(황금각 초기 배치 + 인력/척력 N회)으로 결정론을 얻는다 —
 * 같은 입력 같은 좌표가 테스트 핀이고, 반경 함수만 force-config(nodeRadius)를 재사용한다(반경 문법 한 벌).
 */
import { nodeRadius } from "@/graph/force-config";

export const MOVEMENT_MAX_NODES = 50;

export type MovementNodeInput = { id: string; slug: string; name: string; papers: number; parentId: string | null };
export type MovementMoveInput = { fromId: string; toId: string; authorName: string };
export type MovementEdge = { from: string; to: string; authors: string[] };
export type MovementGraph = { nodes: MovementNodeInput[]; edges: MovementEdge[] };
export type PlacedNode = MovementNodeInput & { x: number; y: number; r: number };
export type MovementLayout = { width: number; height: number; nodes: PlacedNode[]; edges: MovementEdge[] };

/** 자식 편수를 상위로 합치고 자식을 지운다("상위로 접기" 토글의 노드 쪽 — 간선 쪽은 T3 collapseToParent).
 *  상위가 목록에 없으면(상한에 잘림) 자기 자신이 접기 대상이다 — 노드가 증발하지 않는다. */
export function collapseMovementNodes(nodes: readonly MovementNodeInput[]): MovementNodeInput[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const targetOf = (n: MovementNodeInput) => (n.parentId != null && byId.has(n.parentId) ? n.parentId : n.id);
  const sum = new Map<string, number>();
  for (const n of nodes) {
    const tid = targetOf(n);
    sum.set(tid, (sum.get(tid) ?? 0) + n.papers);
  }
  return [...sum.entries()]
    .map(([id, papers]) => ({ ...byId.get(id)!, papers }))
    .sort((a, b) => b.papers - a.papers || a.name.localeCompare(b.name));
}

/** 노드 상한 적용 + 간선 집계(같은 (from,to)의 저자 이름을 모아 툴팁 재료로). 전부 결정론 정렬. */
export function buildMovementGraph(
  nodes: readonly MovementNodeInput[],
  moves: readonly MovementMoveInput[],
  opts: { maxNodes?: number } = {},
): MovementGraph {
  const kept = [...nodes]
    .sort((a, b) => b.papers - a.papers || a.name.localeCompare(b.name))
    .slice(0, opts.maxNodes ?? MOVEMENT_MAX_NODES);
  const ids = new Set(kept.map((n) => n.id));
  const agg = new Map<string, Set<string>>();
  for (const m of moves) {
    if (m.fromId === m.toId || !ids.has(m.fromId) || !ids.has(m.toId)) continue;
    const key = `${m.fromId} ${m.toId}`;
    const s = agg.get(key) ?? new Set<string>();
    s.add(m.authorName);
    agg.set(key, s);
  }
  const edges = [...agg.entries()]
    .map(([key, s]) => {
      const [from, to] = key.split(" ");
      return { from, to, authors: [...s].sort((a, b) => a.localeCompare(b)) };
    })
    .sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
  return { nodes: kept, edges };
}

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** 고정 반복 배치 — 난수 0. 초기 배치는 황금각 나선(편수 큰 노드가 안쪽), 이후 간선 인력·전역 척력·중심 인력. */
export function layoutMovementGraph(
  g: MovementGraph,
  opts: { width?: number; height?: number; iterations?: number } = {},
): MovementLayout {
  const width = opts.width ?? 840;
  const height = opts.height ?? 320;
  const iterations = opts.iterations ?? 240;
  const n = g.nodes.length;
  if (n === 0) return { width, height, nodes: [], edges: g.edges };
  const cx = width / 2, cy = height / 2;
  const spread = Math.min(width, height) / 2 - 30;
  const pos = g.nodes.map((node, i) => {
    const a = i * GOLDEN;
    const rr = spread * Math.sqrt((i + 0.5) / n);
    return { node, x: cx + rr * Math.cos(a), y: cy + rr * Math.sin(a), r: nodeRadius(node.papers) };
  });
  const index = new Map(pos.map((p, i) => [p.node.id, i]));
  const L = 110; // 간선 목표 길이
  for (let it = 0; it < iterations; it++) {
    const alpha = 1 - it / iterations; // 선형 감쇠 — 마지막 회차는 거의 안 움직인다
    // 척력(모든 쌍 — n ≤ 50이라 1,225쌍 × 240회 ≈ 29만 연산, 서버 렌더 1회에 무시할 비용)
    for (let i = 0; i < pos.length; i++) {
      for (let j = i + 1; j < pos.length; j++) {
        let dx = pos[j].x - pos[i].x, dy = pos[j].y - pos[i].y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 1e-6) { dx = (i - j) * 0.01 + 0.01; dy = 0.01; d2 = dx * dx + dy * dy; } // 겹침 탈출도 결정론
        const d = Math.sqrt(d2);
        const f = (2600 / d2) * alpha;
        pos[i].x -= (dx / d) * f; pos[i].y -= (dy / d) * f;
        pos[j].x += (dx / d) * f; pos[j].y += (dy / d) * f;
      }
    }
    // 인력(간선)
    for (const e of g.edges) {
      const a = pos[index.get(e.from)!], b = pos[index.get(e.to)!];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.max(1e-3, Math.hypot(dx, dy));
      const f = ((d - L) / d) * 0.06 * alpha;
      a.x += dx * f; a.y += dy * f; b.x -= dx * f; b.y -= dy * f;
    }
    // 중심 인력(발산 방지)
    for (const p of pos) { p.x += (cx - p.x) * 0.012 * alpha; p.y += (cy - p.y) * 0.012 * alpha; }
  }
  const round = (v: number) => Math.round(v * 100) / 100;
  const nodes = pos.map((p) => ({
    ...p.node,
    x: round(Math.min(width - p.r, Math.max(p.r, p.x))),
    y: round(Math.min(height - p.r, Math.max(p.r, p.y))),
    r: p.r,
  }));
  return { width, height, nodes, edges: g.edges };
}
```
→ `npx vitest run tests/home/institution-movement-layout.test.ts` 초록 · `npx tsc --noEmit -p .`. 커밋:
```
git add src/app/institutions/movement-layout.ts tests/home/institution-movement-layout.test.ts
git commit -F <msg>
```
`<msg>`:
```
feat: T6 — 이동 소형 그래프 조립·결정론 배치(노드 50·반경 편수·상위 접기) (§8)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

---

- [ ] **Step 11: 실패 테스트 — 라벨·별칭 옵션(순수)** `tests/home/institution-labels.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import {
  ALIAS_LAYER_LABEL, ALIAS_SOURCE_LABEL, INSTITUTION_LINK_KIND_LABEL, NEW_INSTITUTION_VALUE,
  aliasReassignOptions, aliasStatusBadge,
} from "@/app/institutions/institution-labels";
import type { InstitutionAliasRow } from "@/classify/lens-queries";

const row = (over: Partial<InstitutionAliasRow> = {}): InstitutionAliasRow => ({
  raw: "Google Brain", source: "rule", layer: "author_affiliation", decidedAt: null, verifyAttempts: 0,
  attemptsExhausted: false, latestRevision: null, canRevert: false, ...over,
});

describe("institution-labels", () => {
  it("라벨 표는 전수(kind·source·layer)", () => {
    expect(Object.keys(INSTITUTION_LINK_KIND_LABEL).sort()).toEqual(["github", "homepage", "research"]);
    expect(ALIAS_SOURCE_LABEL.pending).toBe("자동 처리 대기");
    expect(ALIAS_LAYER_LABEL.current_affiliation).toBe("현재 소속");
  });
  it("재지정 select 옵션 — 이름 오름 전량 + 맨 끝 '새 기관…' 센티넬", () => {
    const opts = aliasReassignOptions([
      { institutionId: "m", name: "Meta" }, { institutionId: "g", name: "Google" },
    ]);
    expect(opts.map((o) => o.value)).toEqual(["g", "m", NEW_INSTITUTION_VALUE]);
    expect(opts[2].label).toBe("새 기관…");
  });
  it("배지 — pending은 '자동 처리 대기', 상한 소진은 재시도 안내, 그 외는 null(배지 없음)", () => {
    expect(aliasStatusBadge(row({ source: "pending" }))).toBe("자동 처리 대기");
    expect(aliasStatusBadge(row({ source: "pending", verifyAttempts: 3, attemptsExhausted: true }))).toBe("3회 실패 — 재시도");
    expect(aliasStatusBadge(row())).toBeNull();
  });
});
```
→ `npx vitest run tests/home/institution-labels.test.ts` 빨강.

- [ ] **Step 12: `institution-labels.ts` + `institution-client.ts`** — 둘 다 클라 안전(schema는 **타입만**). `src/app/institutions/institution-labels.ts`:
```ts
// 기관 화면 라벨·옵션(기관 스펙 §8) — author-labels.ts 동형의 순수 모듈(클라 안전 — schema **값** import 0).
// 상한 숫자(INSTITUTION_VERIFY_MAX_ATTEMPTS)는 여기서 다시 적지 않는다(D21 리터럴 두 벌 금지): 서버가
// lens-queries에서 schema 상수로 판정한 attemptsExhausted를 읽는다 — 클라 번들에 drizzle을 끌고 오지 않으면서
// 숫자 3은 schema 한 곳에만 산다.
import type { InstitutionLinkKind, InstitutionAliasSource, InstitutionAliasLayer } from "@/db/schema";
import type { InstitutionAliasRow } from "@/classify/lens-queries";

export const INSTITUTION_LINK_KIND_LABEL: Record<InstitutionLinkKind, string> = {
  homepage: "홈페이지", research: "연구", github: "GitHub",
};
export const ALIAS_SOURCE_LABEL: Record<InstitutionAliasSource, string> = {
  pending: "자동 처리 대기", rule: "규칙", llm: "자동 판정", manual: "사용자",
};
export const ALIAS_LAYER_LABEL: Record<InstitutionAliasLayer, string> = {
  author_affiliation: "논문 소속", paper_org: "논문 기관", current_affiliation: "현재 소속",
};
/** select의 "새 기관…" 센티넬 — 기관 id(uuid)와 겹치지 않는 값이어야 한다. */
export const NEW_INSTITUTION_VALUE = "__new__";

/** 재지정 대상 목록 → select 옵션(이름 오름 + 맨 끝 센티넬). 대상 집합은 페이지가 고른다(흡수되지 않은 기관). */
export function aliasReassignOptions(list: readonly { institutionId: string; name: string }[]): { value: string; label: string }[] {
  return [
    ...[...list].sort((a, b) => a.name.localeCompare(b.name)).map((i) => ({ value: i.institutionId, label: i.name })),
    { value: NEW_INSTITUTION_VALUE, label: "새 기관…" },
  ];
}
/** pending 배지(§8) — 나머지 source는 표의 '출처' 칸이 이미 말하므로 배지를 겹치지 않는다. */
export function aliasStatusBadge(row: InstitutionAliasRow): string | null {
  if (row.source !== "pending") return null;
  return row.attemptsExhausted ? "3회 실패 — 재시도" : "자동 처리 대기";
}
```
`src/app/institutions/institution-client.ts`(T5 API 4종 — **D23**: raw 인코딩은 여기 `encodeURIComponent` 한 겹으로 인라인하고 `institution-api.ts`를 import하지 않는다. 그 모듈은 drizzle 값을 물어 클라 번들 규율을 깬다. 디코드는 route가 걸지 않는다 — 왕복은 인코드 한 겹뿐, D9):
```ts
/** 기관 API 클라 래퍼(기관 스펙 §6) — 직렬화·경로 인코딩을 여기 가둔다(author-client.ts 동형). */
import { apiCall, cancelEntityRefresh, requestEntityRefresh, type EntityApiResult } from "@/app/entity-refresh-client";

export function requestInstitutionRefresh(id: string) { return requestEntityRefresh("institution", id); }
export function cancelInstitutionRefresh(id: string) { return cancelEntityRefresh("institution", id); }

/** raw → 경로 세그먼트: **인코드 한 겹**(D9). 서버는 디코드하지 않는다(Next가 params를 이미 풀어 준다 —
 *  한 번 더 풀면 "50% Institute" 같은 raw가 URIError로 500이 된다). 공백·/·%가 든 raw가 여기로 온다. */
const aliasPath = (raw: string) => `/api/institutions/aliases/${encodeURIComponent(raw)}`;

/** 재지정 — 기존 기관 또는 새 기관(이름·상위 slug). 서버가 원장 행·aliases·재구축까지 한 트랜잭션(§6). */
export function reassignAlias(
  raw: string,
  body: { institutionId: string } | { newInstitution: { name: string; parentSlug?: string | null } },
): Promise<EntityApiResult<{ ok: true }>> {
  return apiCall(aliasPath(raw), "PATCH", body);
}
/** 되돌리기 — 최신 원장 행만(§3.3 · D8 revert의 revert 금지는 서버 409, 화면은 canRevert로 먼저 닫는다). */
export function revertAlias(raw: string): Promise<EntityApiResult<{ ok: true }>> {
  return apiCall(`${aliasPath(raw)}/revert`, "POST");
}
/** 재시도 — source='pending'·attempts 0으로 되돌려 다음 승격 회차에 다시 묻는다(§6). */
export function repromoteAliases(raws: string[]): Promise<EntityApiResult<{ ok: true; count: number }>> {
  return apiCall(`/api/institutions/aliases/repromote`, "POST", { raws });
}
```
→ `npx vitest run tests/home/institution-labels.test.ts` 초록 · `npx tsc --noEmit -p .`. 커밋:
```
git add src/app/institutions/institution-labels.ts src/app/institutions/institution-client.ts tests/home/institution-labels.test.ts
git commit -F <msg>
```
`<msg>`:
```
feat: T6 — 기관 라벨·별칭 옵션·API 클라 래퍼 4종 (§6·§8)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

---

- [ ] **Step 13: 실패 테스트 — 블록 컴포넌트 렌더(픽스처 = 완전한 `InstitutionDetail` 리터럴)** `tests/home/institution-blocks-render.test.tsx`(`tests/home/author-blocks-render.test.tsx:1-24,53-79` 기법 — `renderToStaticMarkup` + `AppRouterContext` 스텁 + **타입이 강제하는 픽스처**: 필드가 늘면 이 파일이 tsc에서 깨진다):
```tsx
/**
 * 기관 페이지 블록 정적 렌더(기관 스펙 §8) — page.tsx는 async 서버 컴포넌트라 정적 렌더가 안 되고,
 * 블록을 컴포넌트로 분리한 경계가 곧 테스트 경계다(저자 §9와 같은 판단).
 * import 순서 = 구현 순서(Step 14~19). 모듈이 하나씩 생길 때마다 RED 메시지가 다음 모듈로 옮겨간다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { ReactElement } from "react";
import { InstitutionHeader } from "@/app/institutions/institution-header";
import { InstitutionProfileSection } from "@/app/institutions/institution-profile-section";
import { InstitutionPapers, InstitutionAuthors, InstitutionMoves } from "@/app/institutions/institution-tables";
import { TrajectoryBars } from "@/app/institutions/trajectory-bars";
import { MovementGraph } from "@/app/institutions/movement-graph";
import { AliasTable } from "@/app/institutions/alias-table";
import { buildMovementGraph, layoutMovementGraph } from "@/app/institutions/movement-layout";
import { withFrom } from "@/app/nav-back";
import type { InstitutionDetail } from "@/classify/lens-queries";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (el: ReactElement) => renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);

const at = new Date("2026-09-10T03:00:00Z");
const INST_ID = "00000000-0000-4000-8000-0000000000d1";
const P17 = "00000000-0000-4000-8000-000000000010";
const P23 = "00000000-0000-4000-8000-000000000011";
const backPath = "/institutions/google-deepmind";

// ── 픽스처 = institutionDetail 반환 형상 그대로(자리표시자 금지 — 단언이 임의 결과에 기대면 RED가 성립하지 않는다).
const detail: InstitutionDetail = {
  institutionId: INST_ID, slug: "google-deepmind", name: "Google DeepMind",
  parent: { slug: "google", name: "Google" },
  mergedInto: null,
  links: null,
  profileCheckedAt: at,
  verifyAttempts: 0,
  profileRefreshRequestedAt: null,
  profileSnapshot: null,
  profileSnapshotAtRefresh: null,
  description: { text: null, source: null },
  sections: {},
  paperCount: 3, authorCount: 2, latestYear: "2023",
  libraryPapers: [
    {
      id: P17, title: "Attention Is All You Need", year: "2017", via: "author_affiliation",
      authors: [{ slug: "alice-a", name: "Alice A", position: 0, isFirst: true }], authorCount: 3,
    },
    { id: P23, title: "Gemini", year: "2023", via: "paper_org", authors: [], authorCount: 2 },
  ],
  authorRows: [
    {
      authorId: "00000000-0000-4000-8000-00000000000a", slug: "alice-a", name: "Alice A", papers: 2,
      currentAffiliation: "Meta AI", currentInstitutionSlug: "meta", currentDiffers: true,
    },
    {
      authorId: "00000000-0000-4000-8000-00000000000b", slug: "bob-b", name: "Bob B", papers: 1,
      currentAffiliation: null, currentInstitutionSlug: null, currentDiffers: false,
    },
  ],
  movesIn: [],
  movesOut: [{ authorSlug: "alice-a", authorName: "Alice A", otherSlug: "meta", otherName: "Meta", year: "2023", source: "paper" }],
  trajectory: [{ year: "2017", area: "llm", count: 2 }, { year: "2021", area: "misc", count: 1 }],
  areaMeta: { llm: { name: "LLM", hue: "#7aa2f7", position: 1 } },
  aliases: [
    {
      raw: "Google Brain", source: "rule", layer: "author_affiliation", decidedAt: at, verifyAttempts: 0,
      attemptsExhausted: false, latestRevision: null, canRevert: false,
    },
    {
      raw: "DeepMind", source: "pending", layer: "paper_org", decidedAt: null, verifyAttempts: 3,
      attemptsExhausted: true,
      latestRevision: { id: "00000000-0000-4000-8000-0000000000r1", action: "reassign", actor: "user", reason: "재지정", createdAt: at, revertedById: null },
      canRevert: true,
    },
  ],
  runnerActiveSinceRequest: false,
};

describe("InstitutionHeader — ①", () => {
  it("이름·상위 링크·지표 3 · links 카드", () => {
    const html = render(<InstitutionHeader detail={{ ...detail, links: [{ kind: "homepage", url: "https://deepmind.google", reason: "공식" }] }} />);
    expect(html).toContain("Google DeepMind");
    expect(html).toContain('href="/institutions/google"'); // 상위로
    expect(html).toContain("서재 3편");
    expect(html).toContain("저자 2명");
    expect(html).toContain("최근 2023");
    expect(html).toContain("홈페이지 ↗");
    expect(html).not.toContain("프로필 없음");
  });
  it("흡수된 기관은 흡수처 안내(갱신 버튼은 페이지가 상태기로 닫는다) · 프로필 미작성 마커", () => {
    const merged = render(<InstitutionHeader detail={{ ...detail, mergedInto: { slug: "google", name: "Google" } }} />);
    expect(merged).toContain("Google에 흡수됨");
    expect(render(<InstitutionHeader detail={{ ...detail, profileCheckedAt: null }} />)).toContain("프로필 없음");
  });
});

describe("InstitutionProfileSection — ②", () => {
  it("definition 있으면 마크다운 + 출처 배지", () => {
    const html = render(<InstitutionProfileSection detail={{ ...detail, description: { text: "Google의 **연구 조직**.", source: "curated" } }} />);
    expect(html).toContain("<strong>연구 조직</strong>");
    expect(html).toContain("정리됨");
  });
  it("없으면 상태별 문구 — 흡수됨 / 최초 대기 / 그 외", () => {
    expect(render(<InstitutionProfileSection detail={{ ...detail, mergedInto: { slug: "google", name: "Google" } }} />)).toContain("흡수된 기관 — 프로필은 흡수처에");
    expect(render(<InstitutionProfileSection detail={{ ...detail, profileCheckedAt: null }} />)).toContain("서재 3편 이상");
    expect(render(<InstitutionProfileSection detail={detail} />)).toContain("아직 프로필이 없습니다.");
  });
});

describe("InstitutionPapers / InstitutionAuthors / InstitutionMoves — ⑥⑦⑧", () => {
  it("논문은 연도·제목 링크·이 기관 저자 칩·순번 라벨·paper_org 꼬리표", () => {
    const html = render(<InstitutionPapers papers={detail.libraryPapers} backPath={backPath} />);
    expect(html).toContain("2017");
    expect(html).toContain(`href="${withFrom(`/papers/${P17}`, backPath)}"`);
    expect(html).toContain(`href="${withFrom("/authors/alice-a", backPath)}"`);
    expect(html).toContain("1저자");
    expect(html).toContain("논문 단위 기관"); // via paper_org
    expect(render(<InstitutionPapers papers={[]} backPath={backPath} />)).toContain("아직 이 기관의 서재 논문이 없습니다");
  });
  it("저자 표는 편수와 '→ 현재'(다를 때만·접혔으면 기관 링크)", () => {
    const html = render(<InstitutionAuthors rows={detail.authorRows} backPath={backPath} />);
    expect(html).toContain("Alice A");
    expect(html).toContain("Bob B");
    expect((html.match(/→ 현재/g) ?? []).length).toBe(1); // currentDiffers 행만
    expect(html).toContain("Meta AI");
    expect(html).toContain('href="/institutions/meta"'); // 접힌 현재 소속 → 기관 페이지
  });
  it("유입·유출 표는 저자·연도·상대 기관·원천 배지, 0건이면 문구", () => {
    const html = render(<InstitutionMoves movesIn={detail.movesIn} movesOut={detail.movesOut} backPath={backPath} />);
    expect(html).toContain("유입 없음");
    expect(html).toContain("Alice A");
    expect(html).toContain("Meta");
    expect(html).toContain("2023");
    expect(html).toContain("논문"); // source "paper" 배지
  });
});

describe("TrajectoryBars — ⑤", () => {
  it("연도 오름 · 영역 hue · misc는 회색 · 0건이면 블록 생략", () => {
    const html = render(<TrajectoryBars trajectory={detail.trajectory} areaMeta={detail.areaMeta} />);
    expect(html.indexOf("2017")).toBeLessThan(html.indexOf("2021"));
    expect(html).toContain("#7aa2f7");
    expect(html).toContain("var(--muted)"); // misc·미매핑
    expect(render(<TrajectoryBars trajectory={[]} areaMeta={{}} />)).toBe("");
  });
});

describe("MovementGraph — ③", () => {
  it("노드 원·반경·방향 화살 marker·title 툴팁 저자 이름 · 토글 버튼", () => {
    const nodes = [
      { id: "d", slug: "google-deepmind", name: "Google DeepMind", papers: 4, parentId: "g" },
      { id: "m", slug: "meta", name: "Meta", papers: 2, parentId: null },
    ];
    const raw = layoutMovementGraph(buildMovementGraph(nodes, [{ fromId: "d", toId: "m", authorName: "Alice A" }]));
    const html = render(<MovementGraph raw={raw} collapsed={raw} />);
    expect(html).toContain("<svg");
    expect(html).toContain("marker-end");
    expect(html).toContain("<title>Alice A</title>");
    expect(html).toContain("상위로 접기");
    expect(html).toContain('href="/institutions/meta"');
  });
  it("노드 0개면 블록째 생략", () => {
    const empty = layoutMovementGraph({ nodes: [], edges: [] });
    expect(render(<MovementGraph raw={empty} collapsed={empty} />)).toBe("");
  });
});

describe("AliasTable — ⑨", () => {
  it("raw·층·출처·시각 · 재지정 select(기존 + 새 기관…) · 되돌리기는 canRevert일 때만 · pending 배지", () => {
    const html = render(<AliasTable rows={detail.aliases} institutions={[{ institutionId: "g", name: "Google" }]} />);
    expect(html).toContain("Google Brain");
    expect(html).toContain("논문 소속"); // layer 라벨
    expect(html).toContain("규칙"); // source 라벨
    expect(html).toContain("새 기관…");
    expect(html).toContain("3회 실패 — 재시도");
    expect((html.match(/되돌리기/g) ?? []).length).toBe(1); // canRevert 행만
  });
  it("0행이면 표 없이 안내 한 줄", () => {
    const html = render(<AliasTable rows={[]} institutions={[]} />);
    expect(html).toContain("이 기관으로 접힌 표기가 없습니다");
    expect(html).not.toContain("<table");
  });
});
```
→ `npx vitest run tests/home/institution-blocks-render.test.tsx` 빨강(`Failed to resolve import "@/app/institutions/institution-header"`). Step 14~19가 import 순서대로 이 메시지를 한 칸씩 밀어낸다.

- [ ] **Step 14: `institution-header.tsx`** (서버 안전 순수 렌더 — `author-header.tsx:11-55`의 baseline/muted 문법 그대로):
```tsx
// 기관 헤더 ①(기관 스펙 §8) — 이름 · 상위 링크 · 지표 3(편수·저자 수·최근 연도) · 흡수 안내 · links 카드.
// 순수 렌더: 페이지가 detail을 읽어 내려준다(저자 author-header.tsx와 같은 경계 — async 서버 페이지는
// renderToStaticMarkup이 못 돌아서, 이 경계가 곧 렌더 테스트의 경계다).
// links 카드는 EntityLinkCards(이미 제네릭 일반형 — entity-link-cards.tsx:20 Record<K,string>)를 그대로 쓴다.

import Link from "next/link";
import type { InstitutionDetail } from "@/classify/lens-queries";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { EntityLinkCards } from "@/app/entity-link-cards";
import { INSTITUTION_LINK_KIND_LABEL } from "@/app/institutions/institution-labels";

export function InstitutionHeader({ detail: d }: { detail: InstitutionDetail }) {
  const muted: React.CSSProperties = { fontSize: 13, color: "var(--muted)" };
  return (
    <div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <h1 style={{ margin: 0, fontSize: 17 }}>{d.name}</h1>
        {d.parent && (
          <span style={muted}>
            ·{" "}
            <Link href={ENTITY_PAGE_HREF.institution(d.parent.slug)} style={{ color: "var(--link)", textDecoration: "none" }}>
              {d.parent.name}
            </Link>
            {" 산하"}
          </span>
        )}
      </div>
      <div style={{ ...muted, marginTop: 6, display: "flex", gap: 12, flexWrap: "wrap" }}>
        <span>서재 {d.paperCount}편</span>
        <span>저자 {d.authorCount}명</span>
        <span>최근 {d.latestYear ?? "—"}</span>
        {/* 프로필 마커 — 목록 카드와 같은 어휘(검증기가 아직 안 온 기관인지 한눈에). */}
        {d.profileCheckedAt == null && d.mergedInto == null && <span>프로필 없음</span>}
      </div>
      {/* 흡수 안내: 이름과 "에 흡수됨"을 **한 문자열**로 둔다(링크는 뒤에 따로) — 문장이 마크업으로 쪼개지면
          화면에서도 읽기 어렵고 렌더 단언도 못 건다. 갱신 버튼을 닫는 것은 상태기(MERGED_BLOCKED_TEXT)의 몫. */}
      {d.mergedInto && (
        <p style={{ ...muted, marginTop: 6 }}>
          {d.mergedInto.name}에 흡수됨 — 프로필·갱신은{" "}
          <Link href={ENTITY_PAGE_HREF.institution(d.mergedInto.slug)} style={{ color: "var(--link)", textDecoration: "none" }}>
            흡수처 기관
          </Link>
          에서.
        </p>
      )}
      <EntityLinkCards links={d.links} labels={INSTITUTION_LINK_KIND_LABEL} />
    </div>
  );
}
```
→ `npx vitest run tests/home/institution-blocks-render.test.tsx`는 여전히 빨강이지만 메시지가 다음 모듈(`institution-profile-section`)로 **옮겨간다**(이 단계의 RED 진행 표지) · `npx tsc --noEmit -p .` 통과.

- [ ] **Step 15: `institution-profile-section.tsx`** (`author-profile-section.tsx:12-29` 동형 — 본문 없을 때의 문구만 기관 어휘):
```tsx
// "어떤 곳인가" ②(기관 스펙 §8) — definition 절(ENTITY_MARKDOWN.institution = ConceptMarkdown) + 출처 배지.
// 없을 때의 문구는 **왜 없는지**를 말한다: 흡수됨(정본은 흡수처) / 최초 검증 전(임계 편수 미만이면 영영 안 온다)
// / 그 외(검증은 돌았는데 절이 비었다 — 갱신 버튼이 탈출구). 저자 §9 ③의 verdict별 문구와 같은 판단.
import type { InstitutionDetail } from "@/classify/lens-queries";
import { INSTITUTION_ENTITY_MIN_PAPERS } from "@/db/schema";
import { descriptionSourceLabel } from "@/classify/entity-description";
import { ENTITY_MARKDOWN } from "@/app/entity-kind-ui";

export function InstitutionProfileSection({ detail: d }: { detail: InstitutionDetail }) {
  const Markdown = ENTITY_MARKDOWN.institution;
  const sourceLabel = descriptionSourceLabel(d.description.source);
  if (d.description.text) {
    return (
      <div style={{ marginTop: 16, maxWidth: 760 }}>
        {sourceLabel && <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 6 }}>{sourceLabel}</div>}
        <Markdown content={d.description.text} />
      </div>
    );
  }
  const text = d.mergedInto != null
    ? "흡수된 기관 — 프로필은 흡수처에 있습니다."
    : d.profileCheckedAt == null
      ? `아직 프로필이 없습니다(서재 ${INSTITUTION_ENTITY_MIN_PAPERS}편 이상이면 검증기가 씁니다).`
      : "아직 프로필이 없습니다.";
  return <p style={{ fontSize: 14, color: "var(--muted)", marginTop: 16 }}>{text}</p>;
}
```
→ 같은 명령. RED 메시지가 `institution-tables`로 옮겨간다 · `npx tsc --noEmit -p .`.

- [ ] **Step 16: `institution-tables.tsx`(3표)** — 표 문법은 `profile-author-table.tsx:17-47`(13px table)·행 문법은 `author-library-timeline.tsx:19-35`:
```tsx
// 기관 상세 표 3종 ⑥⑦⑧(기관 스펙 §8) — 연도별 서재 논문 · 서재 저자 · 유입/유출.
// 셋을 한 파일에 두는 이유: 같은 13px 표 문법을 공유하고(열 패딩·구분선·muted 색) 전부 순수 렌더라
// 한 렌더 테스트가 함께 닫는다. 링크는 withFrom(backPath)로 복귀 좌표를 싣는다 — 다만 nav-back.ts는
// 이번 사이클 무접촉(D12)이라 "/institutions/..."는 허용 목록에 없어 ?from이 조용히 탈락한다.
// 코디네이터가 그 2줄을 커밋하면 같은 코드가 그날부터 복귀 좌표를 싣는다(withFrom 계약이 그렇게 생겼다).

import Link from "next/link";
import type { InstitutionAuthorRow, InstitutionMoveRow, InstitutionPaperRow } from "@/classify/lens-queries";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { withFrom } from "@/app/nav-back";
import { authorPositionLabel } from "@/app/authors/author-labels";

const H2: React.CSSProperties = { fontSize: 14, color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 };
const TD: React.CSSProperties = { padding: "4px 8px", verticalAlign: "top" };
const TH: React.CSSProperties = { padding: "4px 8px" };
const TABLE: React.CSSProperties = { width: "100%", borderCollapse: "collapse", fontSize: 13 };
const HEAD_ROW: React.CSSProperties = { color: "var(--muted)", textAlign: "left", borderBottom: "1px solid var(--border)" };

/** ⑥ 연도별 서재 논문 — 이 기관 소속으로 참여한 저자를 순번 라벨과 함께 칩으로. */
export function InstitutionPapers(props: { papers: InstitutionPaperRow[]; backPath: string }) {
  const { papers, backPath } = props;
  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={H2}>연도별 서재 논문 {papers.length}편</h2>
      {papers.length === 0 ? (
        <p style={{ fontSize: 13, color: "var(--muted)", margin: 0 }}>아직 이 기관의 서재 논문이 없습니다.</p>
      ) : (
        papers.map((p) => (
          <div key={p.id} style={{ display: "flex", alignItems: "baseline", gap: 10, padding: "0.45rem 0.4rem", borderBottom: "1px solid var(--border)", minWidth: 0, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12, color: "var(--muted)", flex: "0 0 auto", width: 40 }}>{p.year ?? "—"}</span>
            <Link href={withFrom(`/papers/${p.id}`, backPath)} title={p.title ?? undefined} style={{ fontSize: 14, color: "var(--text)", textDecoration: "none", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", flex: 1, minWidth: 0 }}>
              {p.title ?? "(제목 인식 중)"}
            </Link>
            {/* via: author_affiliation은 저자 소속으로 접힌 것, paper_org는 논문 단위 기관 표기(§3.4 보조 규칙). */}
            {p.via === "paper_org" && <span style={{ fontSize: 11, color: "var(--muted)", flex: "0 0 auto" }}>논문 단위 기관</span>}
            {p.authors.map((a) => (
              <span key={a.slug} style={{ display: "inline-flex", alignItems: "baseline", gap: 4, flex: "0 0 auto" }}>
                <Link href={withFrom(ENTITY_PAGE_HREF.author(a.slug), backPath)} style={{ fontSize: 11, color: "var(--link)", border: "1px dashed var(--border)", borderRadius: 999, padding: "1px 8px", textDecoration: "none", whiteSpace: "nowrap" }}>
                  {a.name}
                </Link>
                <span style={{ fontSize: 11, color: "var(--muted)" }}>{authorPositionLabel(a.position, p.authorCount)}</span>
              </span>
            ))}
          </div>
        ))
      )}
    </section>
  );
}

/** ⑦ 서재 저자 — 이 기관 소속으로 쓴 편수 내림. "→ 현재 X"는 현재 소속이 이 기관이 **아닐 때만**(축이 다른 층). */
export function InstitutionAuthors(props: { rows: InstitutionAuthorRow[]; backPath: string }) {
  const { rows, backPath } = props;
  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={H2}>서재 저자 {rows.length}명</h2>
      {rows.length === 0 ? (
        <p style={{ fontSize: 13, color: "var(--muted)", margin: 0 }}>이 기관 소속으로 기록된 서재 저자가 없습니다.</p>
      ) : (
        <table style={TABLE}>
          <thead>
            <tr style={HEAD_ROW}>
              <th style={TH}>저자</th>
              <th style={{ ...TH, textAlign: "right" }}>편수</th>
              <th style={TH}>현재 소속</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.authorId} style={{ borderBottom: "1px solid var(--border)" }}>
                <td style={TD}>
                  <Link href={withFrom(ENTITY_PAGE_HREF.author(r.slug), backPath)} style={{ color: "var(--text)" }}>{r.name}</Link>
                </td>
                <td style={{ ...TD, textAlign: "right" }}>{r.papers}</td>
                <td style={{ ...TD, color: "var(--muted)" }}>
                  {r.currentDiffers ? (
                    <>
                      {"→ 현재 "}
                      {r.currentInstitutionSlug ? (
                        <Link href={ENTITY_PAGE_HREF.institution(r.currentInstitutionSlug)} style={{ color: "var(--link)", textDecoration: "none" }}>
                          {r.currentAffiliation}
                        </Link>
                      ) : (
                        r.currentAffiliation
                      )}
                    </>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function MoveTable(props: { title: string; rows: InstitutionMoveRow[]; emptyText: string; otherLabel: string; backPath: string }) {
  const { title, rows, emptyText, otherLabel, backPath } = props;
  return (
    <div style={{ marginTop: 10 }}>
      <h3 style={{ fontSize: 13, color: "var(--muted)", margin: "0 0 6px" }}>{title} · {rows.length}건</h3>
      {rows.length === 0 ? (
        <p style={{ fontSize: 12, color: "var(--muted)", margin: 0 }}>{emptyText}</p>
      ) : (
        <table style={{ ...TABLE, fontSize: 12 }}>
          <thead>
            <tr style={HEAD_ROW}>
              <th style={TH}>저자</th><th style={TH}>연도</th><th style={TH}>{otherLabel}</th><th style={TH}>원천</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m, i) => (
              <tr key={`${m.authorSlug}:${m.otherSlug ?? "?"}:${m.year ?? "now"}:${i}`} style={{ borderBottom: "1px solid var(--border)" }}>
                <td style={TD}>
                  <Link href={withFrom(ENTITY_PAGE_HREF.author(m.authorSlug), backPath)} style={{ color: "var(--text)" }}>{m.authorName}</Link>
                </td>
                {/* year null = authors.current_affiliation 꼬리(= "지금") — T3 institutionMovements 계약. */}
                <td style={{ ...TD, color: "var(--muted)" }}>{m.year ?? "현재"}</td>
                <td style={TD}>
                  {m.otherSlug ? (
                    <Link href={ENTITY_PAGE_HREF.institution(m.otherSlug)} style={{ color: "var(--link)", textDecoration: "none" }}>{m.otherName}</Link>
                  ) : (
                    <span style={{ color: "var(--muted)" }}>{m.otherName}</span>
                  )}
                </td>
                <td style={{ ...TD, color: "var(--muted)" }}>{m.source === "paper" ? "논문" : "현재 소속"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** ⑧ 유입·유출 — 원천은 T3 institutionMovements 하나(그래프와 같은 재료). 표가 두 개인 이유: 방향이
 *  섞이면 "누가 왔나/갔나"를 읽는 데 매번 화살표를 해석해야 한다(저자 서재 밖 표 2개와 같은 판단). */
export function InstitutionMoves(props: { movesIn: InstitutionMoveRow[]; movesOut: InstitutionMoveRow[]; backPath: string }) {
  const { movesIn, movesOut, backPath } = props;
  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={H2}>저자 유입·유출</h2>
      <MoveTable title="유입" rows={movesIn} emptyText="유입 없음" otherLabel="이전 기관" backPath={backPath} />
      <MoveTable title="유출" rows={movesOut} emptyText="유출 없음" otherLabel="다음 기관" backPath={backPath} />
    </section>
  );
}
```
→ 같은 명령. RED 메시지가 `trajectory-bars`로 옮겨간다 · `npx tsc --noEmit -p .`. **여기까지 서버 순수 렌더 3종**을 커밋한다(테스트 파일은 아직 초록이 아니므로 Step 19의 커밋에 실린다):
```
git add src/app/institutions/institution-header.tsx src/app/institutions/institution-profile-section.tsx src/app/institutions/institution-tables.tsx
git commit -F <msg>
```
`<msg>`:
```
feat: T6 — 기관 상세 서버 블록 3종(헤더·프로필 절·논문/저자/유입유출 표) (§8)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

- [ ] **Step 17: `trajectory-bars.tsx`** (⑤ 궤적 막대 — 순수 렌더, 색은 my_areas가 소유):
```tsx
// 궤적 막대 ⑤(기관 스펙 §8) — 연도(오름) × 내 Area 조각. 폭은 편수 비례, 색은 **my_areas.hue**를 그대로 쓴다
// (새 색 발명 금지 — lens-queries 머리주석). areaMeta에 없는 영역(misc·미매핑)은 테마 회색 var(--muted)로
// 떨어뜨린다: 팔레트에 없는 색을 지어내지 않으면서 "분류 안 된 몫"이 눈에 띄지 않게.
// 0건이면 null — 빈 틀은 정보가 없다(EntityLinkCards와 같은 판단).

import type { InstitutionDetail } from "@/classify/lens-queries";

export function TrajectoryBars(props: { trajectory: InstitutionDetail["trajectory"]; areaMeta: InstitutionDetail["areaMeta"] }) {
  const { trajectory, areaMeta } = props;
  if (trajectory.length === 0) return null;

  const byYear = new Map<string, InstitutionDetail["trajectory"]>();
  for (const c of trajectory) {
    const list = byYear.get(c.year) ?? [];
    list.push(c);
    byYear.set(c.year, list);
  }
  const years = [...byYear.keys()].sort();
  const totalOf = (y: string) => byYear.get(y)!.reduce((s, c) => s + c.count, 0);
  const max = Math.max(...years.map(totalOf));
  const hueOf = (area: string) => areaMeta[area]?.hue ?? "var(--muted)";
  const nameOf = (area: string) => areaMeta[area]?.name ?? "기타";

  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={{ fontSize: 14, color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>연도별 궤적</h2>
      {years.map((y) => {
        // 조각 순서도 결정론: my Area position 오름 → slug 오름(미매핑은 뒤).
        const cells = [...byYear.get(y)!].sort(
          (a, b) => (areaMeta[a.area]?.position ?? 99) - (areaMeta[b.area]?.position ?? 99) || a.area.localeCompare(b.area),
        );
        const total = totalOf(y);
        return (
          <div key={y} style={{ display: "flex", alignItems: "center", gap: 8, padding: "3px 0" }}>
            <span style={{ fontSize: 12, color: "var(--muted)", width: 40, flex: "0 0 auto" }}>{y}</span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: "flex", width: `${(total / max) * 100}%`, height: 12, borderRadius: 3, overflow: "hidden" }}>
                {cells.map((c) => (
                  <span key={c.area} title={`${nameOf(c.area)} ${c.count}편`} style={{ flex: c.count, background: hueOf(c.area) }} />
                ))}
              </span>
            </span>
            <span style={{ fontSize: 11, color: "var(--muted)", flex: "0 0 auto" }}>{total}편</span>
          </div>
        );
      })}
    </section>
  );
}
```
→ `npx vitest run tests/home/institution-blocks-render.test.tsx` — RED 메시지가 `movement-graph`로 옮겨간다 · `npx tsc --noEmit -p .`.

- [ ] **Step 18: `movement-graph.tsx`** (③ 소형 그래프 — 클라. 토글만 상태, 좌표는 **서버가 둘 다** 계산해 내려보냈다):
```tsx
"use client";

import { useState } from "react";
import type { MovementLayout, PlacedNode } from "@/app/institutions/movement-layout";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";

// 기관 간 저자 이동 소형 그래프(기관 스펙 §8) — **정적 SVG**. 좌표는 서버의 layoutMovementGraph 결과고
// (난수 0 — D10), 원본·상위접기 두 레이아웃을 다 받아 두어 토글이 재조회 없이 즉시 바뀐다.
// 노드 반경 = 편수(force-config nodeRadius) · 간선 두께 = 이동 저자 수 · 방향은 화살 marker ·
// 툴팁(<title>)은 그 간선을 만든 저자 이름들. 노드 0개면 블록째 생략한다.

const round = (v: number) => Math.round(v * 100) / 100;

/** 원 가장자리에서 끊고 한쪽으로 휜 2차 베지어 — 왕복 간선(A→B, B→A)이 한 줄로 겹치지 않게. */
function edgePath(a: PlacedNode, b: PlacedNode): string {
  const dx = b.x - a.x, dy = b.y - a.y;
  const d = Math.max(1e-3, Math.hypot(dx, dy));
  const ux = dx / d, uy = dy / d;
  const x1 = a.x + ux * (a.r + 2), y1 = a.y + uy * (a.r + 2);
  const x2 = b.x - ux * (b.r + 7), y2 = b.y - uy * (b.r + 7); // 화살 길이만큼 더 물러난다
  const bow = d * 0.12;
  const mx = (x1 + x2) / 2 - uy * bow, my = (y1 + y2) / 2 + ux * bow;
  return `M ${round(x1)} ${round(y1)} Q ${round(mx)} ${round(my)} ${round(x2)} ${round(y2)}`;
}

export function MovementGraph(props: { raw: MovementLayout; collapsed: MovementLayout }) {
  const { raw, collapsed } = props;
  const [fold, setFold] = useState(false);
  const l = fold ? collapsed : raw;
  if (l.nodes.length === 0) return null;
  const byId = new Map(l.nodes.map((n) => [n.id, n]));

  return (
    <section style={{ marginTop: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
        <h2 style={{ fontSize: 14, color: "var(--muted)", margin: 0, letterSpacing: 0.3 }}>기관 간 저자 이동</h2>
        <button
          onClick={() => setFold(!fold)}
          style={{ fontSize: 12, padding: "0.1rem 0.45rem", borderRadius: 6, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--muted)", cursor: "pointer" }}
        >
          {fold ? "상위 접기 해제" : "상위로 접기"}
        </button>
      </div>
      <svg viewBox={`0 0 ${l.width} ${l.height}`} width="100%" height={l.height} role="img" aria-label="기관 간 저자 이동">
        <defs>
          <marker id="inst-move-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--border)" />
          </marker>
        </defs>
        {l.edges.map((e) => {
          const a = byId.get(e.from), b = byId.get(e.to);
          if (!a || !b) return null; // 상한에 잘린 노드의 간선(buildMovementGraph가 이미 걸러 준다 — 이중 가드)
          return (
            <path
              key={`${e.from}>${e.to}`}
              d={edgePath(a, b)}
              fill="none"
              stroke="var(--border)"
              strokeWidth={Math.min(6, 1 + e.authors.length * 0.8)}
              markerEnd="url(#inst-move-arrow)"
            >
              <title>{e.authors.join(" · ")}</title>
            </path>
          );
        })}
        {l.nodes.map((n) => (
          <a key={n.id} href={ENTITY_PAGE_HREF.institution(n.slug)}>
            {/* 정적 SVG 안이라 next/link가 아니라 일반 앵커다(SVG <a>는 prefetch 대상이 아니다). */}
            <circle cx={n.x} cy={n.y} r={n.r} fill="var(--surface)" stroke="var(--accent-teal)" strokeWidth={1}>
              <title>{`${n.name} · ${n.papers}편`}</title>
            </circle>
            <text x={n.x} y={n.y + n.r + 11} textAnchor="middle" fontSize={10} fill="var(--muted)">{n.name}</text>
          </a>
        ))}
      </svg>
    </section>
  );
}
```
→ 같은 명령. RED 메시지가 `alias-table`로 옮겨간다 · `npx tsc --noEmit -p .`.

- [ ] **Step 19: `alias-table.tsx`** (⑨ 별칭 표 — 클라. 재지정·되돌리기·재시도 3동작):
```tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { InstitutionAliasRow } from "@/classify/lens-queries";
import { reassignAlias, repromoteAliases, revertAlias } from "@/app/institutions/institution-client";
import {
  ALIAS_LAYER_LABEL, ALIAS_SOURCE_LABEL, NEW_INSTITUTION_VALUE, aliasReassignOptions, aliasStatusBadge,
} from "@/app/institutions/institution-labels";
import { fmtAbs } from "@/app/format-time";

// 별칭(표기) 표 ⑨(기관 스펙 §8·§6) — 이 기관으로 접힌 raw 전량 + 사용자 경로 3종.
//   재지정: 기존 기관 select 또는 "새 기관…"(이름 + 상위 slug) → PATCH. 서버가 원장 행·재구축까지 한 트랜잭션.
//   되돌리기: 최신 원장 행 1개(canRevert — 되돌린 행·revert 행은 서버가 먼저 닫는다, D8)·window.confirm 1회
//            (author-identity-controls.tsx:59 관례 — 원장 행이 남는 사용자 명시 행위).
//   재시도: pending(특히 3회 소진) 행을 다음 승격 회차 큐로 되돌린다.
// 실패는 throw가 아니라 **행 옆 인라인 문구**(클라 래퍼 계약), 성공은 router.refresh()(section-editor 관례).

const smallBtn: React.CSSProperties = {
  fontSize: 12, padding: "0.1rem 0.45rem", borderRadius: 6, border: "1px solid var(--border)",
  background: "var(--surface)", color: "var(--muted)", cursor: "pointer",
};
const TD: React.CSSProperties = { padding: "4px 8px", verticalAlign: "top" };
const TH: React.CSSProperties = { padding: "4px 8px" };

function AliasRow(props: { row: InstitutionAliasRow; options: { value: string; label: string }[] }) {
  const { row, options } = props;
  const router = useRouter();
  const [target, setTarget] = useState("");
  const [newName, setNewName] = useState("");
  const [newParent, setNewParent] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const badge = aliasStatusBadge(row);

  async function run(call: () => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    const r = await call();
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    router.refresh();
  }

  function apply() {
    if (target === "") return;
    if (target === NEW_INSTITUTION_VALUE) {
      const name = newName.trim();
      if (name === "") { setError("새 기관 이름을 입력하세요"); return; }
      const parentSlug = newParent.trim();
      void run(() => reassignAlias(row.raw, { newInstitution: { name, parentSlug: parentSlug === "" ? null : parentSlug } }));
      return;
    }
    void run(() => reassignAlias(row.raw, { institutionId: target }));
  }

  function revert() {
    if (!window.confirm("이 표기의 최신 판정을 되돌릴까요? 이전 기관으로 복원되고 원장에 되돌림 행이 남습니다.")) return;
    void run(() => revertAlias(row.raw));
  }

  return (
    <tr style={{ borderBottom: "1px solid var(--border)" }}>
      <td style={TD}>
        {row.raw}
        {badge && <span style={{ marginLeft: 6, fontSize: 11, color: row.attemptsExhausted ? "var(--err)" : "var(--muted)" }}>{badge}</span>}
      </td>
      <td style={{ ...TD, color: "var(--muted)" }}>{ALIAS_LAYER_LABEL[row.layer]}</td>
      <td style={{ ...TD, color: "var(--muted)" }}>
        {ALIAS_SOURCE_LABEL[row.source]}
        {row.latestRevision && <span style={{ marginLeft: 6 }} title={row.latestRevision.reason ?? undefined}>({row.latestRevision.actor})</span>}
      </td>
      <td style={{ ...TD, color: "var(--muted)" }}>{row.decidedAt ? fmtAbs(row.decidedAt) : "—"}</td>
      <td style={TD}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <select
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            style={{ fontSize: 12, padding: "0.1rem 0.3rem", background: "var(--bg, #0d1220)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)" }}
          >
            <option value="">재지정…</option>
            {options.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          {target === NEW_INSTITUTION_VALUE && (
            <>
              <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="새 기관 이름"
                style={{ fontSize: 12, padding: "0.1rem 0.3rem", background: "var(--bg, #0d1220)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)", width: 140 }} />
              <input value={newParent} onChange={(e) => setNewParent(e.target.value)} placeholder="상위 slug(선택)"
                style={{ fontSize: 12, padding: "0.1rem 0.3rem", background: "var(--bg, #0d1220)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)", width: 120 }} />
            </>
          )}
          <button onClick={apply} disabled={busy || target === ""} style={smallBtn}>적용</button>
          {row.canRevert && <button onClick={revert} disabled={busy} style={smallBtn}>되돌리기</button>}
          {row.source === "pending" && (
            <button onClick={() => void run(() => repromoteAliases([row.raw]))} disabled={busy} style={smallBtn}>재시도</button>
          )}
          {error && <span style={{ fontSize: 12, color: "var(--err)" }}>{error}</span>}
        </span>
      </td>
    </tr>
  );
}

export function AliasTable(props: { rows: InstitutionAliasRow[]; institutions: { institutionId: string; name: string }[] }) {
  const { rows, institutions } = props;
  if (rows.length === 0) {
    return <p style={{ fontSize: 13, color: "var(--muted)", margin: 0 }}>이 기관으로 접힌 표기가 없습니다.</p>;
  }
  const options = aliasReassignOptions(institutions);
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
        <thead>
          <tr style={{ color: "var(--muted)", textAlign: "left", borderBottom: "1px solid var(--border)" }}>
            <th style={TH}>표기</th><th style={TH}>층</th><th style={TH}>출처</th><th style={TH}>결정</th><th style={TH}></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => <AliasRow key={r.raw} row={r} options={options} />)}
        </tbody>
      </table>
    </div>
  );
}
```
→ `npx vitest run tests/home/institution-blocks-render.test.tsx` **초록**(6 describe 전부) · `npx tsc --noEmit -p .`. 커밋:
```
git add src/app/institutions/trajectory-bars.tsx src/app/institutions/movement-graph.tsx src/app/institutions/alias-table.tsx tests/home/institution-blocks-render.test.tsx
git commit -F <msg>
```
`<msg>`:
```
feat: T6 — 기관 상세 시각·조작 블록 3종(궤적 막대·이동 그래프·별칭 표) + 블록 렌더 테스트 (§8)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

---

- [ ] **Step 20: `/institutions` 목록 페이지** `src/app/institutions/page.tsx`(`src/app/benchmarks/page.tsx:1-20` 골격 — LensTabs 없음, 이유를 주석에 적는다):
```tsx
import Link from "next/link";
import { db } from "@/db/client";
import { institutionAliasSummary, institutionList } from "@/classify/lens-queries";
import { collapseToParent, institutionMovements } from "@/institutions/movement";
import { tFull } from "@/app/terms";
import { withFrom } from "@/app/nav-back";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { MovementGraph } from "@/app/institutions/movement-graph";
import { buildMovementGraph, collapseMovementNodes, layoutMovementGraph } from "@/app/institutions/movement-layout";

// 기관 목록 /institutions(기관 스펙 §8) — 카드 목록 + 상단 이동 소형 그래프.
// LensTabs가 없는 이유는 /benchmarks와 같다(page.tsx:6-8): 4렌즈 동결 어휘 밖이다. 진입은 nav Explore 활성
// 판정(nav-tabs activePrefixes)과 /authors 설명문 한 줄이 맡는다(⌘K 팔레트 항목은 §13 이월 — palette route는
// 타 세션 미커밋 파일이라 무접촉).
// 두 레이아웃(원본·상위 접기)을 **서버에서 둘 다** 계산해 내려보낸다 — 토글은 클라 상태뿐이라 재조회가 없다.
// 간선 접기는 T3 collapseToParent(§7 소유)를 부른다 — 화면이 "같은 상위면 이동 아님" 규칙을 복제하지 않는다.
export const dynamic = "force-dynamic";

export default async function InstitutionsPage() {
  const list = await institutionList(db);
  const moves = await institutionMovements(db);
  const aliasSummary = await institutionAliasSummary(db);

  const nodes = list.map((r) => ({ id: r.institutionId, slug: r.slug, name: r.name, papers: r.paperCount, parentId: r.parentId }));
  const parentOf = new Map(list.map((r) => [r.institutionId, r.parentId]));
  const toEdgeInput = (m: { fromId: string; toId: string; authorName: string }) => ({ fromId: m.fromId, toId: m.toId, authorName: m.authorName });
  const raw = layoutMovementGraph(buildMovementGraph(nodes, moves.map(toEdgeInput)));
  const collapsed = layoutMovementGraph(
    buildMovementGraph(collapseMovementNodes(nodes), collapseToParent(moves, parentOf).map(toEdgeInput)),
  );

  const withPapers = list.filter((r) => r.paperCount > 0);
  const empty = list.filter((r) => r.paperCount === 0);
  const muted: React.CSSProperties = { fontSize: 13, color: "var(--muted)" };

  const card = (r: (typeof list)[number]) => (
    <div key={r.institutionId} style={{ padding: "0.5rem 0.4rem", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
      <Link href={withFrom(ENTITY_PAGE_HREF.institution(r.slug), "/institutions")} style={{ fontSize: 14, color: "var(--text)", textDecoration: "none" }}>
        {r.name}
      </Link>
      {r.parentName && <span style={{ ...muted, fontSize: 11 }}>{r.parentName} 산하</span>}
      <span style={{ ...muted, flex: 1, minWidth: 0 }}>
        서재 {r.paperCount}편 · 저자 {r.authorCount}명{r.latestYear && ` · 최근 ${r.latestYear}`}
      </span>
      {/* 프로필 마커 — 승격·검증 회차의 진행이 목록에서 보인다(/authors ProfileAuthorTable과 같은 어휘). */}
      {r.profileCheckedAt == null && <span style={{ ...muted, fontSize: 11 }}>프로필 없음</span>}
      {r.refreshRequestedAt && <span style={{ fontSize: 11, color: "var(--accent-teal)" }}>● 갱신 요청됨</span>}
      {r.verifyAttempts >= 3 && <span style={{ fontSize: 11, color: "var(--err)" }}>3회 실패</span>}
    </div>
  );

  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: "1rem" }}>
      <h1 style={{ marginBottom: 4, marginTop: 0 }}>{tFull("institutions")}</h1>
      <p style={{ ...muted, marginTop: 0 }}>
        서재 논문의 소속·기관 표기를 표기 원장으로 접어 세운 기관 {list.length}곳 · 편수 내림차순(흡수된 기관 제외)
      </p>

      <MovementGraph raw={raw} collapsed={collapsed} />

      <section style={{ marginTop: 16 }}>
        <h2 style={{ fontSize: 16, marginBottom: 8 }}>서재 기관 {withPapers.length}곳</h2>
        {withPapers.length === 0 ? (
          <p style={muted}>아직 서재 논문이 걸린 기관이 없습니다 — 씨앗 적용(institutions:seed) 뒤 재구축이 필요합니다.</p>
        ) : (
          withPapers.map(card)
        )}
      </section>

      {/* 편수 0 기관은 접어 둔다 — 씨앗만 선 기관이 목록에서 **사라지면** "왜 안 보이나"를 화면이 답할 수 없다. */}
      {empty.length > 0 && (
        <details style={{ marginTop: 16 }}>
          <summary style={{ ...muted, cursor: "pointer" }}>서재 편수 0인 기관 {empty.length}곳</summary>
          <div style={{ marginTop: 8 }}>{empty.map(card)}</div>
        </details>
      )}

      {/* 승격 회차 진행 한 줄(§11 운영) — /status 카드(T7)와 같은 사실을 여기서도 한 줄로 말한다. */}
      <p style={{ ...muted, marginTop: 16 }}>
        표기: 자동 처리 대기 {aliasSummary.pending} · 3회 실패 {aliasSummary.failed} · 기관 아님 {aliasSummary.notInstitution}
      </p>
    </main>
  );
}
```
→ `npx tsc --noEmit -p .` 통과. 커밋:
```
git add src/app/institutions/page.tsx
git commit -F <msg>
```
`<msg>`:
```
feat: T6 — /institutions 목록 페이지(카드·소형 그래프·0편 접기·표기 요약) (§8)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

- [ ] **Step 21: 진입로 2줄(nav 활성 경로 + /authors 설명문)** `src/app/nav-tabs.ts:30` 현재
`  { term: "explore", href: "/tasks", activePrefixes: ["/tasks", "/concepts", "/venues", "/authors"] },`
→
`  { term: "explore", href: "/tasks", activePrefixes: ["/tasks", "/concepts", "/venues", "/authors", "/institutions"] },`
(**D11**: 탭 **칸은 늘리지 않는다** — `tests/home/nav-tabs.test.ts:9`가 5칸을 못박고 있고, 기관은 벤치마크와 같은 "렌즈 아닌 kind"다.)
`src/app/authors/page.tsx:79-81` 현재
```tsx
      <p style={{ fontSize: 13, marginTop: 0, color: "var(--muted)" }}>
        코퍼스 내 논문 수 기준 상위 10 저자 · 동률은 총 인용 수 우선
      </p>
```
→ (팔레트 항목이 이월이라 정면 진입로 한 줄이 필요하다)
```tsx
      <p style={{ fontSize: 13, marginTop: 0, color: "var(--muted)" }}>
        코퍼스 내 논문 수 기준 상위 10 저자 · 동률은 총 인용 수 우선
        {" · "}
        <Link href={withFrom("/institutions", "/authors")} style={{ color: "var(--link)" }}>기관 보기</Link>
      </p>
```
(`Link`·`withFrom`은 이 파일이 이미 import하고 있다 — `page.tsx:1-10` 확인 후 추가 import 없음.)
→ `npx vitest run tests/home/nav-tabs.test.ts` 초록(**무변** — 칸 수가 그대로다) · `npx tsc --noEmit -p .`. 커밋:
```
git add src/app/nav-tabs.ts src/app/authors/page.tsx
git commit -F <msg>
```
`<msg>`:
```
feat: T6 — /institutions 진입로(nav Explore 활성 경로·저자 페이지 한 줄) (§8)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

- [ ] **Step 22: `/institutions/[slug]` 상세 페이지** `src/app/institutions/[slug]/page.tsx` — 저자 `authors/[slug]/page.tsx:29-103` 조립 동형(조회는 detail 1회 + 이력·최신 llm 행·정책 + 라이브 스냅샷 1회):
```tsx
import { notFound } from "next/navigation";
import Link from "next/link";
import { asc, isNull } from "drizzle-orm";
import { db } from "@/db/client";
import { SECTION_KEYS, institutions } from "@/db/schema";
import { institutionDetail } from "@/classify/lens-queries";
import { latestLlmReview, loadEntityHistory } from "@/classify/entity-history";
import { loadOrInitPolicy } from "@/notes/policy-store";
import { computeInstitutionSnapshot, diffInstitutionSnapshots, formatInstitutionDiff } from "@/institutions/snapshot";
import { EntitySectionsView } from "@/app/entity-sections-view";
import { EntityRefreshButton } from "@/app/entity-refresh-button";
import { entityRefreshState } from "@/app/entity-refresh-state";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { backLabel, backTarget } from "@/app/nav-back";
import { t } from "@/app/terms";
import { fmtAbs } from "@/app/format-time";
import { InstitutionHeader } from "@/app/institutions/institution-header";
import { InstitutionProfileSection } from "@/app/institutions/institution-profile-section";
import { InstitutionAuthors, InstitutionMoves, InstitutionPapers } from "@/app/institutions/institution-tables";
import { TrajectoryBars } from "@/app/institutions/trajectory-bars";
import { AliasTable } from "@/app/institutions/alias-table";

// 기관 상세 /institutions/[slug](기관 스펙 §8 — authors/[slug]/page.tsx 템플릿 동형): 9블록을 조립만 한다.
// ① 헤더(+links 카드) ② 어떤 곳인가 ③ 절 블록(EntitySectionsView kind=institution — 코드 무변 재사용)
// ④ 프로필 갱신(상태기 + "달라진 것" 한 줄) ⑤ 궤적 막대 ⑥ 연도별 서재 논문 ⑦ 서재 저자 ⑧ 유입·유출 ⑨ 표기.
// force-dynamic: 재지정·되돌리기·갱신 요청이 router.refresh()로 이 페이지를 재조회한다(상태기가 그 재조회로 전이).
export const dynamic = "force-dynamic";

export default async function InstitutionDetailPage(props: { params: Promise<{ slug: string }>; searchParams: Promise<{ from?: string }> }) {
  const { slug } = await props.params;
  const { from } = await props.searchParams;
  const detail = await institutionDetail(db, decodeURIComponent(slug));
  if (!detail) notFound();

  const back = backTarget(from, "/institutions");
  const backPath = ENTITY_PAGE_HREF.institution(detail.slug);
  const historyView = await loadEntityHistory(db, "institution", detail.institutionId, detail.sections);
  const latestReview = await latestLlmReview(db, "institution", detail.institutionId);
  const policy = await loadOrInitPolicy(db);
  const refresh = entityRefreshState({
    kind: "institution",
    checkedAt: detail.profileCheckedAt,
    mergedInto: detail.mergedInto != null,
    profileRefreshRequestedAt: detail.profileRefreshRequestedAt,
    verifyAttempts: detail.verifyAttempts,
    runnerActiveSinceRequest: detail.runnerActiveSinceRequest,
    latestReview,
    policyVerifyLimit: policy.verifyLimitPerRun,
  }, fmtAbs);

  // "마지막 갱신 이후 달라진 것"은 **라이브 계산**이다(D19): 저장된 profile_snapshot은 apply 시점의 감사값이라
  // 둘을 빼면 갱신 직후 영구히 0이 된다. 지금 서재를 세어(computeInstitutionSnapshot) 갱신 시점 base와 뺀다.
  const liveSnapshot = await computeInstitutionSnapshot(db, detail.institutionId);
  const diffLine = formatInstitutionDiff(diffInstitutionSnapshots(detail.profileSnapshotAtRefresh, liveSnapshot));

  const lockedSectionCount = SECTION_KEYS.filter((k) => detail.sections[k]?.lockedAt != null).length;

  // 재지정 대상 = 흡수되지 않은 기관 전량(T5 PATCH 가드와 같은 집합 — 흡수된 기관으로는 재지정 409).
  const institutionOptions = await db
    .select({ institutionId: institutions.id, name: institutions.name })
    .from(institutions)
    .where(isNull(institutions.mergedIntoId))
    .orderBy(asc(institutions.name));

  // 백링크 라벨: nav-back.ts는 이번 사이클 무접촉(D12 — 타 세션 미커밋)이라 "/institutions"가 그 표에 없다.
  // ?from이 실린 복귀는 backLabel 그대로고, 폴백 복귀(/institutions)만 여기서 직접 라벨한다.
  // 코디네이터가 그 2줄을 커밋한 뒤에는 이 한 줄이 backLabel(back)으로 줄어든다.
  const label = back === "/institutions" ? `← ${t("institutions")}` : backLabel(back);

  return (
    <main style={{ maxWidth: 860, margin: "0 auto", padding: "1rem" }}>
      <p style={{ fontSize: 13, marginTop: 0 }}>
        <Link href={back} style={{ color: "var(--link)", textDecoration: "none" }}>{label}</Link>
      </p>

      {/* ① 헤더 + links 카드(헤더가 품는다) */}
      <InstitutionHeader detail={detail} />

      {/* ② 어떤 곳인가 */}
      <InstitutionProfileSection detail={detail} />

      {/* ③ 절 블록 — kind institution(코드 무변 재사용 · cwcDescription null: 기관엔 CWC 층이 없다) */}
      <EntitySectionsView
        kind="institution"
        id={detail.institutionId}
        slug={detail.slug}
        descriptionSource={detail.description.source}
        cwcDescription={null}
        sections={detail.sections}
        view={historyView}
      />

      {/* ④ 프로필 갱신 — 저자 §9 ⑤와 같은 블록(EntityRefreshButton kind=institution) */}
      <section style={{ marginTop: 20 }}>
        <h2 style={{ fontSize: 14, color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>프로필 갱신</h2>
        <EntityRefreshButton kind="institution" entityId={detail.institutionId} state={refresh} lockedSectionCount={lockedSectionCount} />
        {refresh.state === "done" && refresh.reason && (
          <p style={{ fontSize: 13, color: "var(--text)", margin: "8px 0 0", maxWidth: 760 }}>마지막 갱신에서 달라진 것: {refresh.reason}</p>
        )}
        {diffLine && (
          <p style={{ fontSize: 12, color: "var(--muted)", margin: "4px 0 0" }}>마지막 프로필 갱신 이후: {diffLine}</p>
        )}
      </section>

      {/* ⑤ 궤적 ⑥ 논문 ⑦ 저자 ⑧ 유입·유출 */}
      <TrajectoryBars trajectory={detail.trajectory} areaMeta={detail.areaMeta} />
      <InstitutionPapers papers={detail.libraryPapers} backPath={backPath} />
      <InstitutionAuthors rows={detail.authorRows} backPath={backPath} />
      <InstitutionMoves movesIn={detail.movesIn} movesOut={detail.movesOut} backPath={backPath} />

      {/* ⑨ 표기(별칭) — 재지정·되돌리기·재시도 */}
      <section style={{ marginTop: 20 }}>
        <h2 style={{ fontSize: 14, color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>표기(별칭)</h2>
        <AliasTable rows={detail.aliases} institutions={institutionOptions} />
      </section>
    </main>
  );
}
```
→ `npx tsc --noEmit -p .` · `npx vitest run` **전량 초록**(기준선 1911 + 이 태스크 추가분). 커밋:
```
git add "src/app/institutions/[slug]/page.tsx"
git commit -F <msg>
```
`<msg>`:
```
feat: T6 — /institutions/[slug] 상세 9블록 조립(절·갱신·궤적·논문·저자·유입유출·표기) (§8)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

---

- [ ] **Step 23: 실패 테스트 — 저자 소속 → 기관(쿼리)** `tests/classify/lens-queries-institution.test.ts`에 1건 추가(시드는 Step 1의 `seedInstitutions` 재사용):
```ts
describe("authorDetail.affiliationInstitutions — 소속 raw → 기관(기관 스펙 §8)", () => {
  it("접힌 raw만 · 흡수처 해소 · 기관 아님 판정은 링크 없음", async () => {
    const db = await createTestDb();
    await seedInstitutions(db);
    const a = (await authorDetail(db, "alice-a"))!;
    expect(a.affiliationInstitutions["Google Brain"]).toEqual({ slug: "google-deepmind", name: "Google DeepMind" });
    expect(a.affiliationInstitutions["Meta AI"]).toEqual({ slug: "meta", name: "Meta" });
    expect(a.affiliationInstitutions["Independent Researcher"]).toBeUndefined();
  });
});
```
→ `npx vitest run tests/classify/lens-queries-institution.test.ts` 빨강(`affiliationInstitutions` 없음 — `undefined` 인덱싱 TypeError).

- [ ] **Step 24: `affiliationInstitutions` 쿼리·타입(+픽스처 1줄)** `src/classify/lens-queries.ts`:
① `AuthorDetail` 타입(`:624-653`)의 `identityRevisions` 줄 옆에 1줄 추가:
```ts
  /** 소속 raw(aliasKey) → 기관 — **접힌 것만**(기관 스펙 §8). 헤더·타임라인이 이 표로만 링크한다. */
  affiliationInstitutions: Record<string, { slug: string; name: string }>;
```
② `authorDetail` 본문 — `identityRevisions` 조회(`:740-745`) 뒤에:
```ts
  // 기관 사이클 §8: 소속 문자열 → 기관 링크. **접힌 raw만**(표기 원장이 정본 — 화면이 이름으로 추측하지 않는다).
  // loadAliasMap이 흡수처까지 해소하므로 흡수된 기관을 가리키는 raw는 흡수처 페이지로 간다.
  // 키는 aliasKey(D22) — 화면도 같은 키로 조회한다(raw.trim()을 화면에서 다시 적으면 규칙이 두 벌).
  const aliasMap = await loadAliasMap(db);
  const rawList = [a.currentAffiliation, latestPaperAffiliation, ...a.s2Affiliations, ...libRows.map((r) => r.affiliation)]
    .filter((x): x is string => x != null)
    .map((x) => aliasKey(x));
  const instIds = [...new Set(rawList.map((r) => aliasMap.get(r)).filter((x): x is string => x != null))];
  const instRows = instIds.length === 0 ? [] : await db
    .select({ id: institutions.id, slug: institutions.slug, name: institutions.name })
    .from(institutions)
    .where(inArray(institutions.id, instIds));
  const instById = new Map(instRows.map((r) => [r.id, { slug: r.slug, name: r.name }]));
  const affiliationInstitutions: Record<string, { slug: string; name: string }> = {};
  for (const raw of rawList) {
    const id = aliasMap.get(raw);
    const meta = id != null ? instById.get(id) : undefined;
    if (meta) affiliationInstitutions[raw] = meta;
  }
```
③ 반환 객체(`:761-775`)의 `identityRevisions, runnerActiveSinceRequest,` 줄에 `affiliationInstitutions,` 추가.
④ `tests/home/author-blocks-render.test.tsx:76`(픽스처 `identityRevisions: [],` 다음 줄)에 1줄 — 타입이 필수 필드를 요구하므로 이 줄이 없으면 tsc가 빨갛다:
```ts
  affiliationInstitutions: { "Google Brain": { slug: "google-deepmind", name: "Google DeepMind" } },
```
→ `npx vitest run tests/classify tests/home/author-blocks-render.test.tsx` 초록 · `npx tsc --noEmit -p .`. 커밋:
```
git add src/classify/lens-queries.ts tests/classify/lens-queries-institution.test.ts tests/home/author-blocks-render.test.tsx
git commit -F <msg>
```
`<msg>`:
```
feat: T6 — authorDetail.affiliationInstitutions(접힌 소속 raw → 기관·흡수처 해소) (§8)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

- [ ] **Step 25: 저자 헤더 소속 3층 → 기관 링크** 먼저 `tests/home/author-blocks-render.test.tsx:94` 현재
`    expect(html).toContain("논문: Google Brain");`
→ 2줄로 교체(소속이 링크가 되면 문자열이 앵커로 쪼개진다 — 링크 자체를 핀으로 바꾼다):
```ts
    expect(html).toContain('href="/institutions/google-deepmind"'); // 접힌 소속만 링크
    expect(html).toContain(">Google Brain</a>");
```
→ 빨강(아직 링크가 없다). 이어서 `src/app/authors/author-header.tsx` — import 2줄 추가(`ENTITY_PAGE_HREF`)와 지역 헬퍼, `:48-50` 3줄 치환:
```tsx
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
```
```tsx
  // 기관 사이클 §8: 소속 문자열이 **표기 원장으로 접힌 경우에만** 기관 페이지로 건다(이름 추측 금지).
  // 세 층의 라벨(LLM/S2/논문)은 그대로다 — 출처를 합치지 않는 것이 이 줄의 계약이다(머리주석).
  const instLink = (raw: string) => {
    const inst = d.affiliationInstitutions[raw.trim()];
    return inst ? (
      <Link href={ENTITY_PAGE_HREF.institution(inst.slug)} style={{ color: "var(--link)", textDecoration: "none" }}>{raw}</Link>
    ) : (
      <>{raw}</>
    );
  };
```
현재 `:48-50`
```tsx
          {d.currentAffiliation && <span>LLM: {d.currentAffiliation}</span>}
          {d.s2Affiliations.length > 0 && <span>S2: {d.s2Affiliations.join(" · ")}</span>}
          {d.latestPaperAffiliation && <span>논문: {d.latestPaperAffiliation}</span>}
```
→
```tsx
          {d.currentAffiliation && <span>LLM: {instLink(d.currentAffiliation)}</span>}
          {d.s2Affiliations.length > 0 && (
            <span>
              S2:{" "}
              {d.s2Affiliations.map((s, i) => (
                <span key={`${s}:${i}`}>{i > 0 && " · "}{instLink(s)}</span>
              ))}
            </span>
          )}
          {d.latestPaperAffiliation && <span>논문: {instLink(d.latestPaperAffiliation)}</span>}
```
(`raw.trim()`은 화면 쪽 조회 키 — 쿼리가 `aliasKey`(= trim, D22)로 넣었으므로 같은 키다. 키 규칙이 갈라지면 `aliasKey`를 import해 쓰는 쪽으로 좁힌다.)
→ `npx vitest run tests/home/author-blocks-render.test.tsx` 초록(기존 "LLM: SSI"·"S2: OpenAI" 단언은 그대로 — 그 둘은 접히지 않아 평문이다) · `npx tsc --noEmit -p .`. 커밋:
```
git add src/app/authors/author-header.tsx tests/home/author-blocks-render.test.tsx
git commit -F <msg>
```
`<msg>`:
```
feat: T6 — 저자 헤더 소속 3층 → 기관 링크(접힌 raw만) (§8)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

- [ ] **Step 26: 타임라인 소속 링크 + 페이지 배선** 먼저 `tests/home/author-blocks-render.test.tsx`의 타임라인 describe(`:123-136`) — 렌더 호출 2곳(`:125`·`:134`)에 prop을 더하고 단언 1줄을 추가한다:
```tsx
    const html = render(<AuthorLibraryTimeline papers={detail.libraryPapers} backPath={backPath} affiliationInstitutions={detail.affiliationInstitutions} />);
```
```ts
    expect(html).toContain('href="/institutions/google-deepmind"'); // 논문별 소속도 접혔으면 기관 링크
```
```tsx
    expect(render(<AuthorLibraryTimeline papers={[]} backPath={backPath} affiliationInstitutions={{}} />)).toContain("아직 서재에 이 저자의 논문이 없습니다");
```
→ 빨강(props에 없는 필드 — tsc/런타임 둘 다).
`src/app/authors/author-library-timeline.tsx` — `:10` props에 1필드, `:25` 한 줄 치환, import 2줄:
```tsx
import type { AuthorDetail, AuthorLibraryPaperRow } from "@/classify/lens-queries";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
```
```tsx
export function AuthorLibraryTimeline(props: {
  papers: AuthorLibraryPaperRow[];
  backPath: string;
  /** 기관 사이클 §8 — 접힌 소속만 기관 링크. 페이지가 detail에서 그대로 내려준다(헤더와 같은 표). */
  affiliationInstitutions: AuthorDetail["affiliationInstitutions"];
}) {
  const { papers, backPath, affiliationInstitutions } = props;
```
현재 `:25`
```tsx
            {p.affiliation && <span style={{ fontSize: 11, color: "var(--muted)", flex: "0 0 auto" }}>{p.affiliation}</span>}
```
→
```tsx
            {p.affiliation && (
              <span style={{ fontSize: 11, color: "var(--muted)", flex: "0 0 auto" }}>
                {affiliationInstitutions[p.affiliation.trim()] ? (
                  <Link href={ENTITY_PAGE_HREF.institution(affiliationInstitutions[p.affiliation.trim()].slug)} style={{ color: "var(--link)", textDecoration: "none" }}>
                    {p.affiliation}
                  </Link>
                ) : (
                  p.affiliation
                )}
              </span>
            )}
```
`src/app/authors/[slug]/page.tsx:95` 현재
```tsx
      <AuthorLibraryTimeline papers={detail.libraryPapers} backPath={backPath} />
```
→
```tsx
      <AuthorLibraryTimeline papers={detail.libraryPapers} backPath={backPath} affiliationInstitutions={detail.affiliationInstitutions} />
```
(**D23**: 이 파일에서 바뀌는 것은 이 한 줄뿐이다 — 갱신 버튼은 `AuthorRefreshButton` 래퍼가 남아 `:16`·`:85`가 무변이다.)
→ `npx vitest run tests/classify tests/home` 초록 · `npx tsc --noEmit -p .` · `npx vitest run` **전량 초록**(기준선 1911 + 추가분). 커밋:
```
git add src/app/authors/author-library-timeline.tsx "src/app/authors/[slug]/page.tsx" tests/home/author-blocks-render.test.tsx
git commit -F <msg>
```
`<msg>`:
```
feat: T6 — 저자 타임라인 소속 → 기관 링크(페이지 prop 배선) (§8)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

---

**검증 근거**(읽고 확인한 파일:줄)
- 스펙 §8 전문 · §9 "페이지 라우트 2"·"terms.ts"·"허브 면제" · §11 T6 행 · §13 이월(논문 페이지 소속 칩·⌘K 팔레트).
- `src/classify/lens-queries.ts`(전체 **775줄**): import 머리 `:12-41`(drizzle 연산자·schema 값·`descriptionFromSections`/`loadEntitySections`/`EntitySectionEntry`/`ResolvedDescription` `:36-38`·`MISC_AREA` `:40`) · `authorList` `:572` · `AuthorDetail` 타입 **`:624-653`** · `authorDetail` `:659-775`(정렬 `sql\`… ASC NULLS LAST\`` · `latestPaperAffiliation` `:701-703` · 서재 밖 inArray 1쿼리 `:705-731` · 원장 `:740-745` · 러너 창 `:747-757` · `loadEntitySections` `:760` · 반환 `:761-775`).
- `src/app/authors/[slug]/page.tsx:1-104`(8블록 조립 · `authorRefreshState` 호출 `:41-49` · diff 한 줄 `:51` · `lockedSectionCount` `:52` · 타임라인 `:95`).
- `src/app/authors/author-refresh-state.ts:1-54`(상태기 전문·우선순위·4상수) · `author-refresh-button.tsx:1-80`(props `:14` · `showRequest` `:42` · 안내문 조건 `:66-68` · npm 힌트 `:74-76`) · `author-client.ts:1-46`(사설 `call` `:16-25`·URL 4종 `:28-45`).
- 블록 문법 선례: `author-header.tsx:11-55`(muted·baseline·3층 소속 `:44-52`) · `author-profile-section.tsx:12-29`(부재 문구 3갈래) · `author-library-timeline.tsx:10-40`(행 문법·칩 `:26-34`) · `author-outside-tables.tsx:11-54`(표 2개 + 캡션) · `profile-author-table.tsx:12-48`(13px table·마커 `:37-41`) · `author-identity-controls.tsx:13-16,51-74`(smallBtn·confirm·인라인 error).
- 기존 테스트 계약: `tests/home/author-blocks-render.test.tsx:1-24`(렌더 스텁)·`:54-78`(완전한 `AuthorDetail` 픽스처 — **이 절의 기관 픽스처가 따른 원형**)·`:92-95`(3층 소속 단언 — Step 25가 `:94`를 링크 핀으로 교체)·`:123-136`(타임라인) · `tests/home/author-refresh-state.test.ts:1-62` · `tests/home/author-refresh-button-render.test.tsx:1-70`("검증기가 정체성을 확인한 뒤…"·npm 힌트) · `tests/home/nav-tabs.test.ts:8-11`(5칸 고정) · `tests/classify/lens-queries-author.test.ts:1-90`(PGlite 시드 문법).
- 재사용 경계: `src/app/entity-link-cards.tsx:18-55`(제네릭 `Record<K,string>` — **이미 일반형이라 무접촉**, `{labels[l.kind]} ↗`) · `src/app/entity-sections-view.tsx:146-166`(props 7개) · `src/classify/entity-history.ts:107,234` · `src/app/entity-kind-ui.ts:1-20,28-47`(클라 안전 규율 머리주석 — **라벨 모듈이 schema 값을 import하지 않는 근거**) · `src/app/authors/author-labels.ts:46-50`(`authorPositionLabel`) · `src/app/authors/author-link-cards.tsx:1-16`(래퍼 선례) · `src/app/terms.ts:42-52`(`t`/`tFull`) · `src/app/format-time.ts:17-20`(`fmtAbs`) · `src/graph/force-config.ts:1-8`(현역은 `nodeRadius`·`nodeRadiusByCitations` 둘뿐 — 옛 `forceConfig`는 제거됨) · `src/db/schema.ts:793-813`(entity_sections — provenance 컬럼 이름이 **`actor`**, `source`가 아니다).
- 무접촉 확인: `src/app/nav-back.ts:15-29,61-75`(ALLOWED_PREFIXES·backLabel KEY에 `/institutions` 없음 — **고치지 않는다**, 폴백 라벨을 페이지가 직접 조립) · `src/app/api/palette/route.ts`(⌘K 항목 — 이월) · `package.json`(**d3-force 없음** · `react-force-graph-2d`만) · `src/app/authors/page.tsx:60-82`(`Link`·`withFrom`·`backLabel` 이미 import — Step 21에 새 import 없음).
- 클라 번들 규율 실측: `grep -rl '"use client"' src/app` 중 `from "@/db/schema"`로 **값**을 가져오는 파일 **0건**(타입 import만) — 기관 라벨 모듈이 `INSTITUTION_VERIFY_MAX_ATTEMPTS`를 직접 물지 않는 근거(계약 이의 1).

**계약 이의**
1. **`INSTITUTION_VERIFY_MAX_ATTEMPTS`의 소비처 한 곳이 D21과 다르다(판정 요청).** D21은 "T4 select·T6 lens-queries·**라벨**이 import"라 적었으나, `institution-labels.ts`는 클라 컴포넌트(`alias-table.tsx`)가 물고 들어가는 모듈이라 schema **값** import가 클라 번들 규율(`entity-kind-ui.ts:15-19` 머리주석 — 실측상 위반 0건)을 깬다. 이 절은 **서버(lens-queries)가 그 상수로 판정한 `InstitutionAliasRow.attemptsExhausted: boolean`을 라벨이 읽는** 형태로 D21의 목적(리터럴 3은 schema 한 곳)을 지켰다. 라벨 모듈의 값 import를 허용한다면 되돌리는 비용은 두 줄이다(필드 삭제 + `aliasStatusBadge`가 직접 비교).
2. **회귀 핀 파일 1줄 의도적 수정**: `tests/home/author-blocks-render.test.tsx:94` `"논문: Google Brain"`은 소속이 앵커로 감싸이면 문자열이 쪼개져 반드시 깨진다 — Step 25가 href 단언 2줄로 교체한다(그 파일은 Files Modify 목록에 있고 무접촉 목록 밖이다). 나머지 회귀 핀 6개는 무변이다.
3. `entity-refresh-state.ts`의 `verifyAttempts >= 3`은 승격 전 `author-refresh-state.ts:41`의 **바이트 이동**이라 숫자를 그대로 뒀다(기관 별칭 상한과는 다른 축 — 저자 프로필 갱신 실패 횟수다). 두 kind의 상한이 실제로 갈라지는 날 `Record<RefreshKind, number>`로 연다.
4. ~~소형 그래프 d3-force 재사용~~ → **D10으로 닫힘**(자체 결정론 배치 `layoutMovementGraph`, 반경만 `nodeRadius` 재사용 · 스펙 §8 문언 정정).
5. ~~lens-queries 수출 +1(`institutionAliasSummary`)~~ → **D11로 닫힘**.
6. ~~`AuthorDetail` 필드 +1(`affiliationInstitutions`)~~ → **D11로 닫힘**(픽스처 1줄 동반).
7. ~~별칭 "되돌리기의 되돌리기" 금지(`canRevert`에 `action !== "revert"`)~~ → **D8로 닫힘**(API 409와 같은 술어).
8. ~~`/institutions`가 `nav-back.ts` 허용 목록에 없다~~ → **D12로 닫힘**(코디네이터 한 줄 커밋 3곳 중 하나 · 그 전까지 상세 백링크 라벨은 페이지가 직접 조립, `withFrom`은 조용히 탈락).
9. ~~nav 탭 칸 증설~~ → **D11로 닫힘**(Explore `activePrefixes` 한 줄만 · `/authors` 설명문이 정면 진입로 · ⌘K 팔레트는 §13 이월).
10. ~~`aliasRawParam` 소비~~ → **D23으로 닫힘**(T6은 `institution-client.ts`에서 `encodeURIComponent` 한 겹을 인라인하고 `institution-api.ts`를 import하지 않는다 — 그 모듈은 drizzle 값을 물어 클라 번들에 들어갈 수 없다. 디코드는 route가 걸지 않는다는 D9와 한 쌍).


---


### Task 7: O·docs·운영 — /status "기관 검증 대기" 카드 · ARCHITECTURE §1/§2/§3/§5 개정 · 운영 절차 (스펙 §9 표·§10 통합 검문·§11 운영·§12·§13 — O·docs · **운영 절차는 코디네이터 전담**)

> **제약**: `claude -p`·codex 실행 금지 · 실DB 쓰기 금지(PGlite 테스트만) · 마이그레이션 생성·적용 금지(생성은 T1·적용은 코디네이터) · dev 서버 재시작 금지 · 실 네트워크 금지 · 작업 트리 **타 세션 미커밋 파일 무접촉**(`src/review/`·`src/app/review/`·`src/app/inbox/*`·`src/app/api/palette/route.ts`·`src/app/graph/graph3-client.tsx`·`src/app/home/revisit-quote.tsx`·`src/app/nav-back.ts`·`src/app/papers/[id]/*`·`src/app/terms.ts`·`package.json`·`src/graph/mode-copy.ts`·`src/insights/`·**`tests/graph/mode-copy.test.ts`**(`tests/graph/` 디렉터리 전체가 아니다 — T3가 같은 디렉터리의 `map-stats.test.ts`·`query2.test.ts`를 고친다, D25)·`tests/inbox/`·`tests/insights/`·`tests/review/`·`tests/home/nav-back.test.ts`) — `git add`는 **경로 지정**(디렉터리 통째 금지, D26), `.claude/`·`storage/`·`output/`·`.superpowers/` 커밋 금지.
> `docs/ARCHITECTURE.md`는 **CRLF 파일**이다 — 편집은 Edit 도구의 **단일 줄 치환만**(old_string = 현재 파일의 한 줄 또는 그 줄 안 고유 부분 문자열), PowerShell `Get-Content`/`Set-Content` 금지(운영 함정 ⑦ 한글 파손)·전체 재저장 금지. 작업 시작 시 `git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md`가 **빈 출력**임을 먼저 확인한다(2026-09-17 실측: 이 파일은 작업 트리에 변경 없음).
>
> **선행 조건**: T1(schema `institutions`·`institutionAliases`·`paperInstitutions`·`INSTITUTION_PROMOTE_BATCH`·`INSTITUTION_ENTITY_MIN_PAPERS`·enum 2곳·`SECTION_LABEL_BY_KIND.institution` · **그리고 `tests/home/entity-feed-render.test.tsx`의 `it("institution 행 …")` 절** — 그 절은 T1 소유다(D20), T7은 같은 파일의 설명문 단언 1줄만 고친다) · T3(`rebuildPaperInstitutions`·`applySeedAliases`·`scripts/institutions-seed.ts`) · T4(`countInstitutionVerifyTargets` — `src/verify/institution/select.ts` · outcome `promoted`·요약 키 `vPromoted`·팩토리 등록) · T6(`/institutions`·`/institutions/[slug]` 라우트 — 별칭 표·되돌리기 버튼)이 커밋되어 있어야 한다.
> **브랜치**: `institution-entity`는 **T1 착수 앞**에 코디네이터가 이미 만들어 두었고(D24), `src/app/terms.ts`·`package.json`(·선택 `src/app/nav-back.ts`)의 한 줄 커밋도 **T3 뒤·T6 앞**에 한 번 끝나 있다. T7 Step 1~12는 그 브랜치 위에서 수행한다.

**Files:**
- Modify `src/ops/status-data.ts`(:17 import 블록 끝 · :48-53 `StatusQueue.authorVerifyPending` 도크 바로 뒤 · :154 `countAuthorVerifyTargets` 호출 뒤 · :222 return queue)
- Modify `src/app/status/page.tsx`(:1-15 import · :123-127 "저자 검증 대기" 카드 **바로 뒤**, :128 `// 성장 임계 카운터` 앞)
- Modify `src/app/status/entity-feed.tsx`(:61 섹션 설명문 1줄)
- Modify `src/app/status/note-policy.tsx`(:289 검증(V) 안내 문구 1줄)
- Modify `docs/ARCHITECTURE.md`(§0 :19 · §1 C :48 · K :65·:67·:69·:73·:74·:77 · E :79·:82·:88 · O :110 · §2 표 :137·:138 · 규약 :145 · 체크리스트 :154·:159·:160·:161·:167·:168·:169 · §3 :181 · §5 :262 앞 배너 삽입·:266)
- Test `tests/ops/status-data.test.ts`(:6-10 import · :260 `});`(저자 검증 대기 절 끝) 뒤 절 1개)
- Test `tests/home/entity-feed-render.test.tsx`(**:67 단언 1줄만** — `institution 행` 절 추가는 T1 소유, D20)

**Interfaces:**
- **Consumes**
  - T4 `countInstitutionVerifyTargets(db: Db): Promise<{ promote: number; profile: number }>` — `@/verify/institution/select`. **단위는 D4로 확정**: `promote` = 승격 버킷의 **원문 표기(raw) 수**(`aliases.source='pending' ∧ verify_attempts<3` — 묶음 수가 **아니다**), `profile` = 프로필 버킷 두 갈래(최초+갱신 요청)의 **기관 수**(스펙 §5.2 버킷 1 / 2·3). 카드 hint가 `ceil(promote / INSTITUTION_PROMOTE_BATCH)`로 남은 호출 수를 함께 말한다.
  - T1 `INSTITUTION_PROMOTE_BATCH`(=20) · `INSTITUTION_ENTITY_MIN_PAPERS`(=3) · 테이블 `institutions`·`institutionAliases`·`paperInstitutions` — `@/db/schema`.
  - T1 `SECTION_LABEL_BY_KIND.institution = { definition: "어떤 곳인가", usage: "서재에서의 궤적" }` · `ENTITY_PAGE_HREF.institution` — **T1이 소유한** 피드 institution 행 렌더 테스트가 소비한다(T7은 그 테스트를 만들지 않는다).
  - T3 `scripts/institutions-seed.ts` · T4 `PassVTally.vPromoted`·`passVDoneLine`의 `·승격 N` 칸 — 운영·통합 검문 단계가 소비.
- **Produces**
  - `StatusQueue.institutionVerifyPending: { promote: number; profile: number }` — `src/ops/status-data.ts`. 뒤 태스크 없음(마지막 태스크).
  - `docs/ARCHITECTURE.md` §2 확장 체크리스트의 **기관 적용 실측표**(5번째 kind 실적) — 다음 사이클(Pass C·기관 병합 UI)의 브리프 재료.

---

- [ ] **Step 1: 테스트 선작성(RED) — /status 큐가 기관 검증 대기를 K 수출 함수로 두 갈래로 센다**

`tests/ops/status-data.test.ts`의 `@/db/schema` import 블록(:6-10)에 테이블 3개만 추가한다(다른 import 줄 — `sourceHashOf`·`PASS_*_VERSION` — 은 건드리지 않는다). 현재 :8-10:

```ts
  methods, tasks, paperMethods, paperTasks, entityRevisions, authors, paperAuthors,
  type AuthorProfileSnapshot,
} from "@/db/schema";
```

바뀐 뒤:

```ts
  methods, tasks, paperMethods, paperTasks, entityRevisions, authors, paperAuthors,
  institutions, institutionAliases, paperInstitutions,
  type AuthorProfileSnapshot,
} from "@/db/schema";
```

`it("저자 검증 대기(countAuthorVerifyTargets 재사용) …")` 절의 닫는 `});`(현재 :260) **바로 뒤**에 삽입(줄 번호 대신 제목 앵커 — 앞 태스크로 좌표가 밀린다):

```ts
  // 기관 사이클 §9 — V 큐 **셋째** 검증기(institution)의 백로그. 저자 카드와 달리 한 숫자로 저장하지
  // 않는 이유: 두 버킷의 **단위가 다르다**(승격은 원문 표기 수 — INSTITUTION_PROMOTE_BATCH건 묶음이
  // 호출 1회 / 프로필은 기관 수 — 1곳이 호출 1회). 합쳐 저장하면 "표기 200"이 "기관 200곳"으로 읽혀
  // 남은 호출 수를 속인다. 계산은 K 수출 countInstitutionVerifyTargets 한 곳(select 3버킷의 순수 읽기
  // 재사용 — 술어 중복 금지, notesPendingD·authorVerifyPending와 같은 관례).
  it("기관 검증 대기(countInstitutionVerifyTargets 재사용) — 승격(pending 표기)·프로필(3편+ 미검증 기관)을 갈라 센다", async () => {
    const db = await createTestDb();
    const P1 = "aaaaaaa1-1111-1111-1111-111111111111";
    const P2 = "aaaaaaa2-2222-2222-2222-222222222222";
    const P3 = "aaaaaaa3-3333-3333-3333-333333333333";
    await db.insert(papers).values([
      { id: P1, title: "P1", status: "ready" },
      { id: P2, title: "P2", status: "ready" },
      { id: P3, title: "P3", status: "ready" },
    ]);
    const [gdm] = await db.insert(institutions).values({ name: "Google DeepMind", slug: "google-deepmind" }).returning();
    const [tiny] = await db.insert(institutions).values({ name: "Tiny Lab", slug: "tiny-lab" }).returning(); // 2편 — 문턱 미달
    const [absorbed] = await db.insert(institutions).values({ name: "DeepMind", slug: "deepmind", mergedIntoId: gdm.id }).returning(); // 흡수 — 3편이어도 대상 아님
    await db.insert(paperInstitutions).values([
      { paperId: P1, institutionId: gdm.id, via: "author_affiliation", authorCount: 2 },
      { paperId: P2, institutionId: gdm.id, via: "author_affiliation", authorCount: 1 },
      { paperId: P3, institutionId: gdm.id, via: "paper_org", authorCount: 0 },
      { paperId: P1, institutionId: tiny.id, via: "author_affiliation", authorCount: 1 },
      { paperId: P2, institutionId: tiny.id, via: "author_affiliation", authorCount: 1 },
      { paperId: P1, institutionId: absorbed.id, via: "author_affiliation", authorCount: 1 },
      { paperId: P2, institutionId: absorbed.id, via: "author_affiliation", authorCount: 1 },
      { paperId: P3, institutionId: absorbed.id, via: "author_affiliation", authorCount: 1 },
    ]);
    await db.insert(institutionAliases).values([
      { raw: "Google Brain", source: "pending", layer: "author_affiliation" },
      { raw: "Meta AI Research", source: "pending", layer: "paper_org" },
      { raw: "Institut Nowhere", source: "pending", layer: "current_affiliation", verifyAttempts: 3 }, // 3회 실패 — 버킷 밖
      { raw: "Google DeepMind", source: "rule", institutionId: gdm.id, layer: "author_affiliation", decidedAt: new Date("2026-09-10T00:00:00Z") }, // 이미 접힘
    ]);

    const data = await loadStatusData(db);
    // 승격 2(attempts 3 제외·rule 제외 — **표기 수 단위**, D4) · 프로필 1(gdm만 — tiny는 2편·absorbed는 흡수)
    expect(data.queue.institutionVerifyPending).toEqual({ promote: 2, profile: 1 });
    expect(data.queue.notesPendingD).toBe(0); // institution kind도 Pass D 큐 밖(ENRICH_SCHEDULE on_demand — §9 짝 단언)
  });
```

실행: `npx vitest run tests/ops/status-data.test.ts` → 기대: 새 테스트 1건만 빨강(`data.queue.institutionVerifyPending` → `undefined` — `expected undefined to deeply equal { promote: 2, profile: 1 }`), 나머지 초록. 이 시점 `npx tsc --noEmit -p .`은 `StatusQueue`에 키가 없어 빨강이어야 정상.

- [ ] **Step 2: 구현 — `src/ops/status-data.ts` 큐 필드 한 칸**

:17(`import { countAuthorVerifyTargets } from "@/verify/author/select";`) 바로 아래에 import 1줄:

```ts
import { countInstitutionVerifyTargets } from "@/verify/institution/select";
```

:53(`  authorVerifyPending: number;`) 바로 아래에 필드 추가:

```ts
  // 기관 검증 대기(기관 사이클 §9 — V 큐 셋째 검증기 institution의 백로그). **두 칸인 채로** 둔다:
  // promote는 아직 어느 기관으로도 못 접은 **원문 표기 수**(INSTITUTION_PROMOTE_BATCH건 묶음 = LLM 호출
  // 1회)이고 profile은 **기관 수**(1곳 = 호출 1회)라, 합쳐 저장하면 남은 호출 수를 속인다(승격 200표기는
  // 호출 10회지 200회가 아니다). 화면이 합을 보여줄지 갈라 보여줄지는 화면 판단 — 로더는 원자료를 준다.
  // 계산은 K 수출 countInstitutionVerifyTargets 한 곳(select 3버킷의 순수 읽기 재사용 — 술어 중복 금지).
  // 이 검증기는 VERIFIER_FACTORIES에서 벤치마크·저자 **뒤**(셋째)라 회당 검증 예산이 앞 둘에 다 먹히면
  // 가장 먼저 굶는다(스펙 §12 "pending 폭주로 예산 점유") — 그 굶김을 사람이 보는 유일한 화면 자리.
  institutionVerifyPending: { promote: number; profile: number };
```

:154(`const authorVerifyPending = await countAuthorVerifyTargets(db);`) 아래에:

```ts
  // 기관 검증 대기 — K의 select 순수 읽기(3버킷 술어 = 러너 선별과 같은 셈). aliases 집계 1회 +
  // paper_institutions 상관 count 1회라 D 스캔(위 도크)과 달리 jsonb payload를 끌어오지 않는다.
  const institutionVerifyPending = await countInstitutionVerifyTargets(db);
```

:222(`      authorVerifyPending,`) 아래 return 객체에:

```ts
      institutionVerifyPending,
```

실행: `npx vitest run tests/ops/status-data.test.ts` → 전부 초록. `npx tsc --noEmit -p .` → 출력 없음.

- [ ] **Step 3: 화면 — `src/app/status/page.tsx` 카드 1장(합 + hint 분리 수치)**

:15(`import { fmtAbs, fmtWhen } from "@/app/format-time";`) 아래에 import 1줄(상수 SSOT — 화면이 20·3을 다시 적지 않는다, §3 "새 색·상수 발명 금지"):

```ts
import { INSTITUTION_ENTITY_MIN_PAPERS, INSTITUTION_PROMOTE_BATCH } from "@/db/schema";
```

:127(`{ label: "저자 검증 대기", … }` 줄) **바로 아래**, :128 주석(`// 성장 임계 카운터`) 앞에 삽입:

```tsx
    // 기관 검증 대기(기관 사이클 §9) — V 큐 셋째 검증기 institution의 백로그. 카드 숫자는 두 갈래의
    // **합**이다: 격자가 한 숫자만 크게 보여주므로 "0인가 아닌가"를 먼저 답하게 하고, 단위가 다른 두
    // 수치(승격=**표기 수** — 묶음 수가 아니다, D4 / 프로필=**기관 수**)는 hint가 갈라서 말한다(합만
    // 보면 남은 호출 수를 오독한다 — 승격 200표기는 호출 10회). 그래서 hint가 표기 수를
    // ceil(promote / INSTITUTION_PROMOTE_BATCH)로 한 번 더 접어 **남은 호출 수**까지 적는다.
    // href가 null인 이유: 승격 백로그를 비우는 수단이 화면이 아니라 러너 회차다(/institutions 별칭 표는
    // **판정 뒤** 훑어보고 되돌리는 자리라 대기열 딥링크가 아니다).
    // 벤치마크·저자 뒤 셋째 순서라 예산이 작으면 가장 먼저 굶으므로 hint가 초기 소진 CLI를 직접 알려준다.
    { label: "기관 검증 대기", n: queue.institutionVerifyPending.promote + queue.institutionVerifyPending.profile, href: null,
      hint: `기관 검증(V 큐 institution) — 승격 대기 ${queue.institutionVerifyPending.promote}표기(아직 어느 기관으로도 못 접은 원문 소속 표기 · ${INSTITUTION_PROMOTE_BATCH}건 묶음이 LLM 호출 1회 = 회차 예산 ${Math.ceil(queue.institutionVerifyPending.promote / INSTITUTION_PROMOTE_BATCH)}) · 프로필 대기 ${queue.institutionVerifyPending.profile}곳(서재 ${INSTITUTION_ENTITY_MIN_PAPERS}편+ 기관의 첫 프로필 + 갱신 요청 — 1곳이 호출 1회). 벤치마크·저자 뒤 순서라 회당 검증(V) 예산이 작으면 가장 먼저 밀린다. 초기 소진: npm run notes:run -- --pass v --verify-limit N` },
```

실행: `npx tsc --noEmit -p .` → 출력 없음. `npx vitest run tests/ops tests/home` → 전부 초록(status 페이지 자체는 async 서버 컴포넌트라 렌더 테스트가 없다 — 카드 데이터는 Step 1 테스트가 고정하고, 페이지 200은 Step 15 curl로 확인).

- [ ] **Step 4: 피드 설명문(RED→GREEN) — `entity-feed.tsx`가 다섯째 엔티티를 안다**

> **범위 주의(D20)**: `tests/home/entity-feed-render.test.tsx`의 `it("institution 행 — …")` 절은 **T1 Step 14 ⑤가 이미 추가했다**(kind 등록 런타임 핀의 소유 자리 — `SECTION_LABEL_BY_KIND.institution`·`ENTITY_PAGE_HREF.institution`이 T1 산출이므로). T7은 **설명문 단언 1줄과 화면 문자열 1줄**만 만진다. T1의 institution 절을 다시 쓰거나 손보지 않는다.

먼저 테스트를 빨갛게. `tests/home/entity-feed-render.test.tsx` :66-67 현재(줄 번호는 T1 착수 전 기준 — T1의 institution 절은 :78 뒤에 붙으므로 :67은 밀리지 않는다. 그래도 문장으로 찾는다):

```ts
    // 섹션 설명문도 네 번째 엔티티를 안다 — "개념·분야·벤치마크 페이지의…"는 저자 사이클부터 반쪽 사실이다.
    expect(html).toContain("개념·분야·벤치마크·저자 페이지의");
```

바뀐 뒤:

```ts
    // 섹션 설명문도 다섯 번째 엔티티를 안다 — 저자 사이클에 이어 기관 사이클에서도 반쪽 사실이 된다.
    expect(html).toContain("개념·분야·벤치마크·저자·기관 페이지의");
```

실행: `npx vitest run tests/home/entity-feed-render.test.tsx` → 기대: `benchmark 행의 href…` 절이 설명문 단언에서 **한 건만** 빨강(`개념·분야·벤치마크·저자·기관 페이지의`를 못 찾음). T1이 넣은 institution 절은 그대로 초록(href·라벨은 T1·T6이 이미 채웠다). 설명문 단언만 빨강인 것이 정상 — 그것이 다음 한 줄의 존재 이유다.

이제 `src/app/status/entity-feed.tsx` :61 현재:

```tsx
        개념·분야·벤치마크·저자 페이지의 절 본문이 실제로 바뀐 기록 — LLM 보강(Pass D · 저자 검증기)과 내 직접 수정.
```

바뀐 뒤:

```tsx
        개념·분야·벤치마크·저자·기관 페이지의 절 본문이 실제로 바뀐 기록 — LLM 보강(Pass D · 저자·기관 검증기)과 내 직접 수정.
```

실행: `npx vitest run tests/home/entity-feed-render.test.tsx` → 전부 초록.

- [ ] **Step 5: 검증 정책 안내 문구 — `note-policy.tsx`**

`src/app/status/note-policy.tsx` :289 현재 문자열 `회당 검증(V)은 신규 벤치마크 제안·저자 프로필` → `회당 검증(V)은 신규 벤치마크 제안·저자 프로필·기관 승격/프로필`(다음 줄 "자동 검증입니다"가 이어져 "…·기관 승격/프로필 자동 검증입니다"가 된다 — 저자 사이클 T8 Step 3과 같은 한 줄 치환).

실행: `npx tsc --noEmit -p .` → 출력 없음. `npx vitest run tests/home tests/ops` → 초록.

- [ ] **Step 6: 무력화(뮤턴트 킬) 실측 2건**

1. `src/ops/status-data.ts`의 `const institutionVerifyPending = await countInstitutionVerifyTargets(db);`를 `const institutionVerifyPending = { promote: 0, profile: 0 };`로 바꾸고 `npx vitest run tests/ops/status-data.test.ts` → **"기관 검증 대기" 테스트만** 빨강(`expected { promote: 0, profile: 0 } to deeply equal { promote: 2, profile: 1 }`) 확인 → 원복.
2. `src/app/status/entity-feed.tsx` :61의 `·기관 페이지의`를 `·저자 페이지의`로 되돌리고 `npx vitest run tests/home/entity-feed-render.test.tsx` → benchmark 절만 빨강 확인 → 원복.

원복 확인: `git diff -- src/ops/status-data.ts | grep -c "promote: 0, profile: 0"` → `0` · `git diff -- src/app/status/entity-feed.tsx | grep -c "벤치마크·저자·기관"` → `1`(추가 줄 1개만).

- [ ] **Step 7: 전량 + tsc + 커밋(코드분)**

```
npx tsc --noEmit -p .
npx vitest run
git add src/ops/status-data.ts src/app/status/page.tsx src/app/status/entity-feed.tsx src/app/status/note-policy.tsx tests/ops/status-data.test.ts tests/home/entity-feed-render.test.tsx
git commit -F <메시지 파일>
```

(`git add`는 위 6경로 **열거**만 — 디렉터리·`-A` 금지, D26. `git status --short --cached`로 타 세션 미커밋 파일이 섞이지 않았는지 확인한 뒤 커밋한다.)

커밋 메시지(BOM 없는 파일로 `-F` · 트레일러 포함, D26):

```
feat: T7 — /status 기관 검증 대기 카드(승격·프로필 두 갈래)·피드 설명문 다섯째 kind·검증 정책 안내 (§9)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

기대: `Tests  N passed`(N = T6 완료 시점 수 + 1 — status-data 1건. entity-feed institution 절은 T1이 이미 더했다) · tsc 출력 없음.

---

**`docs/ARCHITECTURE.md` 개정 — 줄 단위 치환 24건을 네 단계로 나눈다**(Step 8~11 · 단계 크기 규율 CHECK-coverage ③). 각 항목은 Edit 도구 `old_string`(현재 파일의 한 줄, 또는 그 줄 안의 고유 부분 문자열) → `new_string`. **줄 번호는 착수 시점 기준**이며 앞 항목이 줄을 늘리면 밀리므로, 반드시 인용한 원문으로 찾는다. Step 8 시작 전 `git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md` **빈 출력** 확인.

- [ ] **Step 8: ARCHITECTURE (a) — §0 두 축 지도 · §1 소유권 절(①~⑪, 11건)**

**선행 실측 2건**(② ③에 넣을 숫자 — 추정 금지):
```
git ls-files 'src/verify/**/*.ts' 'src/verify/*.ts' | xargs wc -l | tail -1
git ls-files 'src/institutions/*.ts' | xargs wc -l | tail -1
```
아래 ②의 `<V줄수>`·`<I줄수>`를 이 두 값으로 채운다.

---

**① §0 두 축 지도 — E 화면 칸(:19)**

현재:
```
          reconcile·venues 리더·하이라이트                benchmarks·authors·inbox
```
바뀐 뒤:
```
          reconcile·venues 리더·하이라이트                benchmarks·authors·institutions·inbox
```

**② §1 K 소유 코드(:65) — 부분 문자열 치환**

현재(줄 안 부분 문자열):
```
·http-check 추가)·src/classify 중 enrich 계열(enrich-targets·
```
바뀐 뒤:
```
·http-check 추가 · institution/ 기관 검증기 5조각(select·prompt·parse·apply·factory) — <V줄수>)·**src/institutions**(<I줄수> — normalize 순수 씨앗·rebuild·movement·trajectory·snapshot: 파생 전량 재구축의 단일 원천)·src/classify 중 enrich 계열(enrich-targets·
```

**③ §1 K API 목록(:67)**

현재:
```
  entity-sections(절 저장 — 사용자 편집 경로)·authors/[id]/{refresh,identity,identity-revert,reverify}(저자 갱신·정체성 — actor user 경로)
```
바뀐 뒤:
```
  entity-sections(절 저장 — 사용자 편집 경로)·authors/[id]/{refresh,identity,identity-revert,reverify}(저자 갱신·정체성 — actor user 경로)·institutions/[id]/refresh·institutions/aliases/{[raw],[raw]/revert,repromote}(기관 갱신·별칭 재지정·되돌리기·재승격 — actor user 경로 · raw는 encodeURIComponent 왕복) | CLI: scripts/institutions-seed(씨앗 적용+재구축 — LLM 0)
```

**④ §1 K 소유 상태(:69)**

현재:
```
  엔티티 테이블 쓰기(승인 생성·V 검증 생성·D links·**V 저자 검증기의 authors 예외 쓰기** — §2 표)·author_identity_revisions
```
바뀐 뒤:
```
  엔티티 테이블 쓰기(승인 생성·V 검증 생성·D links·**V 저자 검증기의 authors 예외 쓰기** — §2 표)·author_identity_revisions·**institutions·institution_aliases·institution_alias_revisions·paper_institutions**(기관 4종은 C 시드가 없는 **K 단독 소유** — 씨앗은 C 컬럼을 읽기만 하고 정본 행은 K가 만든다)
```

**⑤ §1 K 수출 경계(:73) — 부분 문자열 치환(줄 끝)**

현재(줄 끝 부분 문자열):
```
·Verifier 옵셔널 훅 2(noteAttempt·targetNote)·VerifierDeps.s2AuthorExists
```
바뀐 뒤:
```
·Verifier 옵셔널 훅 2(noteAttempt·targetNote)·VerifierDeps.s2AuthorExists·INSTITUTION_LINK_KINDS·countInstitutionVerifyTargets(O status-data 소비)·rebuildPaperInstitutions(C 주간 재수확 스텝 끝이 호출 — 파생 재구축 단일 원천)·aliasDisplayName/loadAliasMap(**M query2 extractOrgs가 normalizeOrg 대신 소비** — 별칭 규칙 한 벌)·institutionMovements/collapseToParent/institutionTrajectory(E 기관 페이지 소비)
```

**⑥ §1 K 수입(:74)**

현재:
```
- **수입**: papers·fullText(C 읽기)·buildPaperContext(C)·paper_references(V 로컬 증거)·authors 결정론 층(profile_snapshot·s2_affiliations — C 수확물 읽기)·s2AuthorDetails(C — 러너 기본값)
```
바뀐 뒤:
```
- **수입**: papers·fullText(C 읽기)·buildPaperContext(C)·paper_references(V 로컬 증거)·authors 결정론 층(profile_snapshot·s2_affiliations — C 수확물 읽기)·s2AuthorDetails(C — 러너 기본값)·**기관 씨앗 3층 읽기 전용**(authors.current_affiliation·paper_authors.affiliation·papers.org — C 컬럼 무변, 쓰기 0: 기관 사이클은 이 세 열을 단 한 줄도 고치지 않는다)
```

**⑦ §1 K 주의(:77)**

현재:
```
- **주의**: kind 확장(저자·기관)은 K 단독이 아니라 **K+E 공동 사이클**(아래) — 저자 사이클(2026-09)이 첫 실적: K+E 공동 + C 위탁 태스크 1 + O 접촉 2.
```
바뀐 뒤:
```
- **주의**: kind 확장(저자·기관)은 K 단독이 아니라 **K+E 공동 사이클**(아래) — 저자 사이클(2026-09)이 첫 실적: K+E 공동 + C 위탁 태스크 1 + O 접촉 2. 기관 사이클(2026-09)이 둘째 실적이자 **C 위탁 0**의 첫 사례: 씨앗을 C가 이미 수확해 둔 컬럼에서 읽기만 해 K가 홀로 닫았다(대신 M 접촉 1 — normalizeOrg 흡수).
```

**⑧ §1 E 절 제목(:79)**

현재:
```
### E — 엔티티·렌즈 (개념·태스크·벤치마크·저자(·기관 예정)가 페이지로 서는 곳)
```
바뀐 뒤:
```
### E — 엔티티·렌즈 (개념·태스크·벤치마크·저자·기관이 페이지로 서는 곳)
```

**⑨ §1 E 화면(:82)**

현재:
```
  화면: app/tasks·concepts·benchmarks·authors(목록+[slug]·AuthorLinkCards·AuthorRefreshButton)·inbox(1,016)·entity-sections-view 묶음(470)·entity-link-cards(EntityLinkCards — 벤치마크 카드는 래퍼)·lens-markdown
```
바뀐 뒤:
```
  화면: app/tasks·concepts·benchmarks·authors(목록+[slug]·AuthorLinkCards)·institutions(목록+[slug]·movement-graph 정적 SVG·trajectory-bars·alias-table)·inbox(1,016)·entity-sections-view 묶음(470)·entity-link-cards(EntityLinkCards — 벤치마크 카드는 래퍼)·**EntityRefreshButton/entity-refresh-state**(저자 전용이던 것을 kind 매개변수화 — 저자 페이지 동작 바이트 동일)·lens-markdown
```

**⑩ §1 E 세션 독립성(:88)**

현재:
```
  공동**(지난 두 사이클 실증: 스키마→패스→페이지가 한 흐름 — 저자 사이클(2026-09)에서 §2 체크리스트 첫 적용으로 재실증).
```
바뀐 뒤:
```
  공동**(지난 두 사이클 실증: 스키마→패스→페이지가 한 흐름 — 저자 사이클(2026-09)에서 §2 체크리스트 첫 적용, 기관 사이클(2026-09)에서 둘째 적용으로 재실증. 기관에서 얻은 추가 관례: 두 번째 kind가 같은 버튼을 필요로 하면 그때 일반화한다(EntityRefreshButton — 선제 일반화가 아니라 둘째 소비자 발생이 조건, defaultHttpCheck 승격과 같은 규칙)).
```

**⑪ §1 O 수출 경계(:110)**

현재:
```
  status-data 로더. K 경계 소비: selectEnrichTargetsWithStats(기준선 오염·D 대기 동시 산출)·countAuthorVerifyTargets("저자 검증 대기" 카드 — 저자 사이클 O 접촉).
```
바뀐 뒤:
```
  status-data 로더. K 경계 소비: selectEnrichTargetsWithStats(기준선 오염·D 대기 동시 산출)·countAuthorVerifyTargets("저자 검증 대기" 카드 — 저자 사이클 O 접촉)·countInstitutionVerifyTargets("기관 검증 대기" 카드 — 기관 사이클 O 접촉. 반환은 `{promote, profile}` 두 칸: 단위가 표기와 기관으로 달라 로더가 합치지 않고 화면이 합을 보이며 hint가 가른다).
```

확인: `git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md` → **11줄 치환**(`-` 11 / `+` 11)만, 줄바꿈 외 의도치 않은 변경 0.

- [ ] **Step 9: ARCHITECTURE (b) — §2 소유권 표(⑫⑬⑭, 3건 · 표에 2행 추가)**

**⑫ §2 소유권 표 — 엔티티 행(:137) · 5종 → 6종**

현재(줄 머리 부분 문자열):
```
| 엔티티 5종(+authors 프로필 층)·paper_* 링크 | **C**(시드 · 서지 정체성
```
바뀐 뒤:
```
| 엔티티 6종(+authors 프로필 층 · institutions 전체)·paper_* 링크 | **C**(시드 · 서지 정체성
```

**⑬ §2 소유권 표 — 기관 원장 2행 추가(:138 한 줄을 3줄로)**

현재:
```
| author_identity_revisions | **K**(V apply)·사용자(revert/setS2 API) | E(페이지 이력 블록) | 행 단위 되돌리기 원장 |
```
바뀐 뒤(한 번의 치환으로 세 줄):
```
| author_identity_revisions | **K**(V apply)·사용자(revert/setS2 API) | E(페이지 이력 블록) | 행 단위 되돌리기 원장 |
| institutions·paper_institutions | **K**(V 기관 검증기 승격·프로필 apply · 별칭 API · 시드 CLI)·사용자(재지정·되돌리기·갱신 요청 API = K 경로 actor user) | E(목록·상세·궤적·이동)·M(query2 표시 이름) | **C 시드 경로 없음**(씨앗 3층은 C 컬럼 읽기만 — authors.current_affiliation·paper_authors.affiliation·papers.org 무변) · paper_institutions는 **파생 전용**: 증분 갱신 금지, 별칭이 바뀌는 모든 경로가 같은 트랜잭션에서 rebuildPaperInstitutions로 통째 재생성 · 깊이 ≤ 2·순환 금지는 DB 제약이 아니라 apply·API 가드 |
| institution_aliases / institution_alias_revisions | **K**(규칙 INSERT·V 승격 apply)·사용자(재지정·되돌리기·재승격 API) | E(별칭 표)·K(재구축) | 표기→기관 결정의 **단일 원장**(재구축은 읽기만 — 사용자 결정을 덮는 경로가 구조적으로 없다) · 행 삭제 금지(UPDATE + revisions 행) · 되돌리기는 최신 행만(author_identity_revisions 규칙 동형) · source=manual은 규칙·LLM이 덮지 않는다 |
```

**⑭ §2 세션 운영 규약 1(:145) — 부분 문자열 치환(줄 끝)**

현재(줄 끝 부분 문자열):
```
통합 검문 ③에서 K→authors 쓰기는 표의 명시 예외로 통과.
```
바뀐 뒤:
```
통합 검문 ③에서 K→authors 쓰기는 표의 명시 예외로 통과. 실측(기관 사이클 2026-09): K+E 공동 + **C 위탁 0**(씨앗은 기존 C 컬럼 읽기만) + O 접촉 1(status-data 카드) + **M 접촉 1**(map-stats normalizeOrg 삭제 → query2가 K의 별칭 원장을 읽는다) — "규칙 두 벌 금지"가 도메인 경계를 넘는 첫 사례이며, M은 읽기 전용 도메인이라 K 수출 경계 함수를 수입하는 형태로만 닿는다.
```

확인: `git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md` → 누적 `-` 14 / `+` 16(표 2행 추가분 +2). 표 정렬이 깨지지 않았는지(파이프 수 4칸) 눈검수.

- [ ] **Step 10: ARCHITECTURE (c) — §2 확장 체크리스트(⑮~㉑, 7건 · 기관 적용 실측표 삽입)**

**⑮ §2 체크리스트 제목(:154)**

현재:
```
### 확장 체크리스트 — 새 kind·채널·검증기·레인 (E 사이클 컴파일 실험 실측 2026-08-23 · 저자 사이클 첫 적용 실측 2026-09)
```
바뀐 뒤:
```
### 확장 체크리스트 — 새 kind·채널·검증기·레인 (E 사이클 컴파일 실험 실측 2026-08-23 · 저자 사이클 첫 적용 2026-09 · 기관 사이클 **둘째 적용 실측** 2026-09)
```

**⑯ §2 체크리스트 E1 제목(:159)**

현재:
```
**새 엔티티 kind(기관 예정 — E1, 커밋 33bf46e·519738f · 저자 적용 2026-09)**
```
바뀐 뒤:
```
**새 엔티티 kind(E1, 커밋 33bf46e·519738f · 저자 적용 2026-09 · **기관 적용(둘째 실측) 2026-09** — 목록은 이제 예측이 아니라 두 번 통과한 실측이다)**
```

**⑰ §2 체크리스트 E1 tsc 강제(:160) — 부분 문자열 치환(줄 끝)**

현재(줄 끝 부분 문자열):
```
인덱싱 소비처는 저자 실측 **10자리**(TS7053 — enrich-excerpts 1·enrich-targets 2·entity-description 1·entity-history 2·section-edit 1·note-channels 3)이며 테이블을 채우면 자동 소멸. 두 enum(entity_sections/revisions) 동기는 별도 트립와이어.
```
바뀐 뒤:
```
인덱싱 소비처는 저자 실측 **10자리**(TS7053 — enrich-excerpts 1·enrich-targets 2·entity-description 1·entity-history 2·section-edit 1·note-channels 3)이며 테이블을 채우면 자동 소멸. 두 enum(entity_sections/revisions) 동기는 별도 트립와이어. **기관 재실측(2026-09)**: 정의 9자리·인덱싱 10자리 **그대로 재현**(컴파일 실험 = enum에 'institution'만 넣고 9자리 중 하나를 비우면 그 자리만 빨강 — 기관 T1이 자리별로 확인, 10자리는 표를 다 채우자 전량 자동 소멸). 표에서 처음 나온 형태 둘: `link.quotes: null`에 이어 **`aliases: null`**(별칭이 컬럼이 아니라 **원장 테이블**인 kind — dedup 경로가 컬럼 aliases를 전제하지 않는다는 것이 여기서 처음 증명됐다)·`cwcDescription: null`.
```

**⑱ §2 체크리스트 E1 수동(:161) — 줄 치환 + 적용 실측표 삽입**

현재:
```
- 수동: schema enum 2곳+마이그레이션 · paper_X 링크 테이블 실물 · 페이지 라우트 2(목록·상세) · terms.ts 라벨(G-3 사용자 확정) · 벤치마크류 전용 프롬프트 게이트(isBenchmark·parsePassDOutput) · 시드 경로 · 허브(paper-hub-data 쿼리+필드+레인 호출+**래퍼 조건 수동 열거 page.tsx:239** — 빠뜨리면 그 레인만 있는 논문에서 블록 전체 무성 생략) · **레인이 아닌 kind는 허브 항목 면제**(저자 실측: position 순서가 의미인 서지 축은 헤더 저자 줄 링크만 — paper-hub-data·EntityLaneChips·래퍼 조건 무변) · Pass D 밖 kind(on_demand)는 프롬프트 게이트·시드 경로 대신 **검증기 select가 편입 조건**(저자: paper_authors ≥ AUTHOR_ENTITY_MIN_PAPERS — 별도 플래그 없음) · terms.ts 라벨은 기존 항목이 있으면 추가 0(저자 실측).
```
바뀐 뒤(한 번의 치환으로 수동 줄 + 빈 줄 + 표):
```
- 수동: schema enum 2곳+마이그레이션 · paper_X 링크 테이블 실물 · 페이지 라우트 2(목록·상세) · terms.ts 라벨(G-3 사용자 확정) · 벤치마크류 전용 프롬프트 게이트(isBenchmark·parsePassDOutput) · 시드 경로 · 허브(paper-hub-data 쿼리+필드+레인 호출+**래퍼 조건 수동 열거 page.tsx:239** — 빠뜨리면 그 레인만 있는 논문에서 블록 전체 무성 생략) · **레인이 아닌 kind는 허브 항목 면제**(저자 실측: position 순서가 의미인 서지 축은 헤더 저자 줄 링크만 — paper-hub-data·EntityLaneChips·래퍼 조건 무변) · Pass D 밖 kind(on_demand)는 프롬프트 게이트·시드 경로 대신 **검증기 select가 편입 조건**(저자: paper_authors ≥ AUTHOR_ENTITY_MIN_PAPERS · 기관: paper_institutions ≥ INSTITUTION_ENTITY_MIN_PAPERS — 별도 플래그 없음) · terms.ts 라벨은 기존 항목이 있으면 추가 0(저자 실측)이되 **없으면 1줄 추가**(기관 실측: `institutions: {en:"Institutions", ko:"기관"}`).

**기관 적용 실측표(2026-09 · 5번째 kind `institution`)** — 체크리스트 자리별로 실제 무엇을 했는가(다음 kind의 브리프 재료):

| 자리 | 기관에서 실제로 한 일 |
|---|---|
| schema enum 2곳 + 마이그레이션 | `entity_sections.entity_kind`·`entity_revisions.entity_kind`에 `'institution'` · `drizzle/0047_institution_entity.sql`(테이블 4·인덱스 2·자기참조 FK 2 — 이름 63자 절단 NOTICE는 0045와 같은 무해) |
| ENTITY_KIND_TABLES | entity `institutions(id/slug/name)` · link `paper_institutions(paperId/institutionId)` · **quotes null**(paper_authors 동형 — 발췌 폴백 미도달) · **cwcDescription null** · **aliases null**(별칭은 컬럼이 아니라 원장 테이블 — 새 형태) |
| ENTITY_NOT_FOUND | "해당 기관이 없습니다" |
| PASS_D_ALLOWED_TOOLS | `undefined`(on_demand — 도구는 검증기 팩토리가 답한다: `["WebSearch"]`) |
| ENRICH_SCHEDULE | `on_demand` — PeriodicKind 좁힘이 주간 D 경로에서 institution을 tsc로 배제(저자에서 신설한 자리의 둘째 사용) |
| ENTITY_PAGE_HREF · ENTITY_MARKDOWN | `/institutions/${slug}` · ConceptMarkdown(기본) |
| PASS_D_NOUN · PASS_D_SECTION_LABELS · SECTION_LABEL_BY_KIND | "기관" · 절 라벨은 **두 층**(프롬프트 `INSTITUTION_SECTION_LABEL`(prompts.ts — 긴 형, PASS_D_SECTION_LABELS.institution) / 화면 `SECTION_LABEL_BY_KIND.institution`(entity-labels.ts — 짧은 형: 어떤 곳인가 / 서재에서의 궤적)) — 저자 `AUTHOR_SECTION_LABEL` 관례 그대로다. 같은 층 안에서 두 벌을 만들지 않는 것이 규율이지, 프롬프트와 화면이 한 상수를 공유하라는 뜻이 아니다 |
| paper_X 링크 테이블 실물 | `paper_institutions`(via·author_count) — **파생 전용**(증분 금지·전량 재구축) |
| 페이지 라우트 2 | `/institutions`(목록+이동 소형 그래프) · `/institutions/[slug]`(절·궤적·논문·저자·유입유출·별칭 표) |
| terms.ts | `institutions` **신규 1줄**(저자와 달리 기존 항목 없음 — 작업 트리 타 세션 파일이라 코디네이터가 커밋) |
| 시드 경로 | CWC 시드 없음 — `scripts/institutions-seed.ts`(씨앗표 적용 + 재구축, LLM 0, 코디네이터 실행) |
| 허브 | **면제**(레인이 아닌 kind — 저자에서 세운 규칙의 둘째 적용. 논문 페이지 소속 칩은 타 세션 파일이라 §13 이월) |
| 검증기 팩토리 | `VERIFIER_FACTORIES` +1(셋째 — benchmark → author → institution이 곧 예산 우선순위) |
| outcome 어휘 | +`promoted` → **6자리**(OUTCOME_KEY·라벨 Record·job-runs 키·summarizeRun pick·passVDoneLine 칸·트립와이어 테스트) |
| 새 노트 채널 | 해당 없음 |
| O 접촉 | /status "기관 검증 대기" 카드 1장(`{promote, profile}` 두 칸 — 표기 수/기관 수) |
| M 접촉 | `normalizeOrg` 삭제 → query2 extractOrgs가 별칭 원장을 읽는다(**규칙 한 벌** — 도메인 경계를 넘는 첫 SSOT 흡수) |
```

**⑲ §2 체크리스트 E3 제목(:167)**

현재:
```
**새 검증기(기관 예정 — E3, 커밋 d383328·cfd0ef6 · 저자 검증기 등록 2026-09)** — **팩토리 1줄 등록이 전부**(러너·집계·로그·count 자동 수용 — 빈 스텁 실측 → 저자 검증기가 실증). 수렴 마커는 카드 status 전이 **또는 엔티티 행 마커**(authors.identity_checked_at·profile_refresh_requested_at — apply 첫 문장 가드 UPDATE) + 재시도 상한(verify_attempts < 3, noteAttempt 훅).
```
바뀐 뒤:
```
**새 검증기(E3, 커밋 d383328·cfd0ef6 · 저자 검증기 등록 2026-09 · **기관 검증기 등록(셋째) 2026-09**)** — **팩토리 1줄 등록이 전부**(러너·집계·로그·count 자동 수용 — 빈 스텁 실측 → 저자·기관 검증기가 실증). 수렴 마커는 카드 status 전이 **또는 엔티티 행 마커**(authors.identity_checked_at·profile_refresh_requested_at · institutions.profile_checked_at·profile_refresh_requested_at — apply 첫 문장 가드 UPDATE) **또는 원장 행 상태 전이**(institution_aliases.source `pending`→`llm` — 기관 승격에서 처음 나온 셋째 형태: 대상이 엔티티가 아니라 **표기 묶음**이다) + 재시도 상한(verify_attempts < 3, noteAttempt 훅 — 묶음이면 raw 전부 +1).
```

**⑳ §2 체크리스트 E3 tsc 강제(:168) — 부분 문자열 치환**

현재(줄 안 부분 문자열):
```
어휘 확장 시 정확히 2자리(OUTCOME_KEY satisfies·라벨 Record) + 요약 키를 분리하면 job-runs NoteRunSummary·summarizeRun pick·트립와이어 테스트(저자: +3키 vProfiled·vCorrected·vAmbiguous).
```
바뀐 뒤:
```
어휘 확장 시 정확히 2자리(OUTCOME_KEY satisfies·라벨 Record) + 요약 키를 분리하면 job-runs NoteRunSummary·summarizeRun pick·트립와이어 테스트(저자: +3키 vProfiled·vCorrected·vAmbiguous · 기관: +1키 vPromoted — **기관 프로필은 저자와 같은 vProfiled를 공유**한다: 로그 ref `institution/<slug>`가 kind를 말하므로 칸을 또 나누지 않는다. 승격만 단위가 달라(묶음 1 = 표기 N) 분리).
```

**㉑ §2 체크리스트 E3 수동(:169) — 부분 문자열 치환(줄 끝)**

현재(줄 끝 부분 문자열):
```
local-evidence spellings 관례는 저자 미사용(저자 로컬 증거 = `verify/author/local-evidence.ts` overlap k/N — V 스펙 §4 "재사용 가능 유일 조각" 예측은 빗나감, 정직 기록).
```
바뀐 뒤:
```
local-evidence spellings 관례는 저자 미사용(저자 로컬 증거 = `verify/author/local-evidence.ts` overlap k/N — V 스펙 §4 "재사용 가능 유일 조각" 예측은 빗나감, 정직 기록). **기관 추가 실측(2026-09)**: 예산 기아가 3순위에서 현실이 됐다 — 대응은 여전히 단일 노브 + /status 카드 + 초기 소진 CLI(구조 변경 없음) · 로컬 증거는 **또 재사용되지 않았다**(기관 증거 = 편수·연도×영역 궤적·상위 저자·유입유출 — 세 검증기 모두 자기 증거 모듈을 가진다: "검증기의 로컬 증거는 공용화 대상이 아니다"가 이제 3회 실측이다) · 한 검증기가 **두 mode**(promote 묶음 / initial·refresh 기관)를 갖는 첫 사례이며, select가 버킷을 이어 붙이고 target 유니온이 mode를 나르는 형태로 Verifier 계약 변경 **0**.
```

확인: `git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md` → 누적 `-` 21 / `+` 23 + 실측표 블록(빈 줄 1 + 제목 1 + 표 머리 2 + 행 17 = 21줄). 표 정렬·파이프 수 눈검수.

- [ ] **Step 11: ARCHITECTURE (d) — §3 횡단 관례 · §5 실행 제안(㉒㉓㉔, 3건 · 완료 배너 삽입)**

**㉒ §3 레이어 규율 횡단 관례(:181) — 부분 문자열 치환(줄 끝)**

현재(줄 끝 부분 문자열):
```
러너 플래그 `--provider claude|codex`·`--no-fallback`(그 회차만 정책보다 우선).
```
바뀐 뒤:
```
러너 플래그 `--provider claude|codex`·`--no-fallback`(그 회차만 정책보다 우선) / **별칭 규칙은 한 벌만**(기관 사이클 — 표기→정본 매핑의 단일 원천은 `institution_aliases` 원장이다: 규칙·LLM·사용자 결정이 같은 표에 행으로 산다. 코드에 박힌 둘째 벌은 금지 — `map-stats.ts normalizeOrg`(부분 문자열 포함 사슬)를 **삭제**하고 M의 query2 extractOrgs가 원장 조회(`aliasDisplayName`)를 쓰도록 흡수했다. 새 규칙이 필요하면 씨앗표(`SEED_ALIASES`, 순수·테스트 핀)에 넣지 함수를 또 만들지 않는다).
```

**㉓ §5 실행 제안 — 완료 배너 삽입(:262 `### G — 성장 관측` 줄 앞)**

현재:
```
### G — 성장 관측 (카운터만 지금·전환은 임계 도달 시)
```
바뀐 뒤(배너 + 빈 줄 + 원래 줄. 각 `<…>`는 Step 12·16~20·`git log` 실측값으로 **코디네이터가 Step 21에서** 채운다 — 빈칸으로 커밋하지 않는다):
```
### ~~I — 기관 엔티티 사이클~~ **완료(<YYYY-MM-DD> · institution-entity 병합)** — T1~T7 전부 이행
커밋 <n>개(태스크 7 × 본체+리뷰 라운드 + 운영 T7): <해시 목록 — 태스크별>. 테스트 1911→**<N>** · tsc 0 ·
0047 적용(기관 <기관수>곳 · 별칭 <별칭수>행 · paper_institutions <링크수>행) ·
**5번째 kind 'institution'**(§2 체크리스트 둘째 적용 — 정의 9자리·인덱싱 10자리 재현, `aliases: null` 첫 사례) ·
**셋째 검증기 institution**(팩토리 1줄 + mode 2(promote 묶음/profile) + outcome 어휘 +`promoted` 6자리 + 요약 키 +1 vPromoted) ·
정규화 원장(institution_aliases — 규칙·LLM·사용자 결정 한 표, 되돌리기 최신 행만) · normalizeOrg 흡수(별칭 규칙 한 벌) ·
/institutions 궤적·이동 페이지 · **초기 소진 실측**: 씨앗 적용 후 pending <p>표기 → 승격 회차 <r>회(묶음 <b>) →
기존 <e>·신규 <nw>·기관 아님 <sk> · 되돌리기 실기 <rv>건 · 프로필 대상 <pf>곳 → 절 작성 <ok>곳(파싱실패 <uf>) ·
1묶음 ≈ <s1>초 · 1프로필 ≈ <s2>초. 이월: 스펙 §13.

### G — 성장 관측 (카운터만 지금·전환은 임계 도달 시)
```

**㉔ §5 추천 순서(:266) — 부분 문자열 치환**

현재(줄 끝 부분 문자열, :266-267 두 줄에 걸침 — :266의 끝만 잡는다):
```
 → 기관(K+E 공동 사이클
```
바뀐 뒤:
```
 → 기관(**완료 2026-09** — K+E 공동 사이클
```

확인: `git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md | grep -c "^[+-]"` → 변경/추가 줄 수가 24항목의 증감(치환 24줄 + 추가 블록 3개 — 표 2행·실측표 21줄·배너 10줄)과 맞는지 눈검수 · 줄바꿈 외 의도치 않은 변경 0. `git diff --stat -- docs/` → `docs/ARCHITECTURE.md` 한 파일만.

- [ ] **Step 12: 커밋(문서분)**

```
git add docs/ARCHITECTURE.md
git commit -F <메시지 파일>
```

(단일 경로 열거 · `-F` + 트레일러, D26.)

```
docs: T7 — ARCHITECTURE 기관 사이클 개정(소유권 표 6종+원장 2행·체크리스트 둘째 적용 실측표·별칭 규칙 한 벌·E3 mode 2) (§9·§11)

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

---

**이하 Step 13~21 — 코디네이터 전담(서브에이전트 금지 · 실DB·러너·병합)**

- [ ] **Step 13: 선행 확인 — 브랜치·코디네이터 한 줄 커밋(이미 완료)·러너 비활성**
  - **브랜치**: `institution-entity`는 **T1 착수 앞**에 이미 만들었다(D24). 여기서는 `git branch --show-current` → `institution-entity` 확인만.
  - **코디네이터 한 줄 커밋**(D24 — **T3 뒤·T6 앞**에 이미 한 번 했다): `src/app/terms.ts`의 `institutions: { en: "Institutions", ko: "기관" }`(T1이 Edit로 삽입) · `package.json` scripts의 `"institutions:seed": "tsx --env-file=.env.local scripts/institutions-seed.ts"`(T3가 Edit로 삽입) · 선택 `src/app/nav-back.ts` `/institutions` 허용·라벨 2줄. 코디네이터는 **T1·T3가 삽입한 줄을 커밋**했을 뿐 새로 적지 않았다. 여기서는 사후 확인만: `git log --oneline -- src/app/terms.ts package.json | head -3` · `git diff master..institution-entity -- src/app/terms.ts package.json`이 **해당 줄만**인지(다른 세션 미커밋 변경이 딸려 들어가지 않았는지) 확인.
  - 러너 비활성(러너는 체크아웃 브랜치를 돈다): /status "노트 배치 정책" → "활성" 해제 → 저장. 확인: `docker exec ah-db-1 psql -U paperwiki -d paperwiki -c "SELECT enabled, verify_limit_per_run, run_now_requested FROM note_run_policy"` → `f | 5 | f`.

- [ ] **Step 14: 0047 적용(dev 정지 상태에서)**
  - 순서 함정(0043·0045와 동일): T1 코드가 먼저 돌면 `select().from(institutions)`가 없는 테이블을 읽어 500. 반대로 마이그레이션이 먼저면 구 코드는 새 테이블을 모를 뿐 무해 → **dev 정지 → migrate → 새 코드로 기동**.
  - `taskkill //F //T`로 dev 트리 정지(운영 함정 ②; 러너도 꺼져 있어 쓰기 0) → `npm run db:migrate` → `npm run dev`(워커 코드 변경분 반영 — 함정 ⑤). "already exists"로 죽으면 `__drizzle_migrations` 정합(함정 ③).
  - 확인: `docker exec ah-db-1 psql -U paperwiki -d paperwiki -c "\dt institution*"` → 3표 · `"\d paper_institutions"` → pk (paper_id, institution_id) · text-enum이므로 `SELECT DISTINCT entity_kind FROM entity_sections` 무변 확인(기존 행 영향 0).

- [ ] **Step 15: 씨앗 적용 + 재구축 — `npm run institutions:seed`**
  - `npm run institutions:seed`(LLM 0·네트워크 0 — 순수 규칙 + DB 쓰기. Step 13에서 package.json 한 줄이 이미 커밋돼 있으므로 스크립트 별칭이 산다). 출력: `기관 <n>곳 · 별칭 rule <r> / pending <p> · 링크 <l>건`.
  - 확인 SQL(수치는 배너 ㉓에 그대로 들어간다):
    ```sql
    SELECT count(*) FROM institutions;
    SELECT source, count(*) FROM institution_aliases GROUP BY source ORDER BY source;
    SELECT via, count(*) FROM paper_institutions GROUP BY via;
    SELECT count(DISTINCT paper_id) FROM paper_institutions;          -- 스펙 §2 예측 89/103과 대조
    SELECT i.slug, count(*) AS papers FROM paper_institutions pi JOIN institutions i ON i.id=pi.institution_id GROUP BY i.slug HAVING count(*) >= 3 ORDER BY papers DESC;  -- 프로필 최초 대상(예상 10~15곳)
    ```
  - **결정론 핀(실기)**: `npm run institutions:seed`를 한 번 더 돌려 위 4개 수치가 **전부 동일**한지 확인(재구축 멱등 — 테스트가 PGlite로 잡는 것을 실DB에서 한 번 확인).
  - `curl -s -o /dev/null -w "%{http_code}\n" localhost:3000/status` → `200` · `curl -s localhost:3000/status | grep -c "기관 검증 대기"` → `1` · 카드 숫자 = `p + <3편+ 기관 수>`인지 위 SQL과 대조(hint의 "회차 예산"이 `ceil(p/20)`과 맞는지도 눈으로 확인 — D4 단위 핀).

- [ ] **Step 16: 승격 회차 — 묶음 20씩 수동 분할**
  - **선행(운영 함정 — 러너 비활성 중 수동 실행)**: `shouldRunNow`는 `enabled=false`면 돌지 않는다(`src/notes/run-policy.ts:100-106`). 회차마다 /status "지금 실행" 버튼을 누르거나 `docker exec ah-db-1 psql -U paperwiki -d paperwiki -c "UPDATE note_run_policy SET run_now_requested = true"`로 **run_now_requested=true를 먼저 세운다**(러너가 1회 소비하고 false로 내린다 — note-run.ts:296-300).
  - **1묶음 시험(공급자 명시 — 스펙 §11, D17)**: `npm run notes:run -- --pass v --verify-limit 1 --provider claude` → 로그 `검증 1종: … ·승격 1` · `완료(Pass V) institution/<batchId> → 승격 — 기존 n·신규 n·기관 아님 n`. 공급자 이중화 사이클 산출물을 그대로 쓴다(그 회차만 정책보다 우선 — 폴백 경고가 뜨면 사유 한 줄을 이력에 남긴다). 같은 시간에 수확(S2)을 겹치지 않는다(R-d).
  - 판정 품질이 어긋나면 **여기서 프롬프트를 손본다**(초기 소진 전 유일한 기회 — 저자 사이클 Step 11 관례).
  - 이후 `npm run notes:run -- --pass v --verify-limit <b>`로 남은 묶음 소진(b = `ceil(p/20)`을 3~5회로 쪼갠다). 회차마다 /status 카드 숫자가 20×소진만큼 줄어드는지 확인.
  - 회차 사이 검수 SQL:
    ```sql
    SELECT source, count(*) FROM institution_aliases GROUP BY source;                       -- pending → llm 전이
    SELECT raw, action, reason FROM institution_alias_revisions ORDER BY created_at DESC LIMIT 20;
    SELECT slug, name, parent_id IS NOT NULL AS has_parent, merged_into_id IS NOT NULL AS merged FROM institutions ORDER BY created_at DESC LIMIT 20;
    SELECT raw, verify_attempts FROM institution_aliases WHERE verify_attempts >= 3;        -- 재시도 소진(재승격 API 대상)
    ```
  - 이력 요약 줄에 `Pass V N · 기관 승격 <n>`(+ 파싱실패 있으면 `Pass V 파싱실패 d`) 기록.

- [ ] **Step 17: 별칭 표 훑기 + 되돌리기 실기 1건(스펙 §12 완화 수단의 실증)**
  - 브라우저 `/institutions` → 편수 상위 기관 하나의 `/institutions/[slug]` → **별칭 표** 전수 훑기(raw·layer·source·decided_at). 오접 표기를 하나 골라 재지정 select로 다른 기관에 붙이고, 이어서 **[되돌리기]**로 원복한다.
  - **`/`가 든 raw 1건 실기 확인**(D25 · T5 이의 3): 별칭 표에서 `/`(또는 `%`·`#`)가 들어간 raw를 하나 골라 **재지정 → 되돌리기**가 끝까지 도는지 확인한다(경로 세그먼트는 `encodeURIComponent` 한 겹만 — route는 재디코드하지 않는다). 실패하면(404/400) 수정 방향은 정해져 있다: **`aliases/[raw]` route가 body로도 raw를 받게 넓힌다**(클라가 경로 대신 body에 raw를 싣고, logic 시그니처는 그대로). 인코딩 규칙을 두 벌로 늘리지 않는다.
  - 확인: `SELECT raw, institution_id, source FROM institution_aliases WHERE raw = '<그 raw>'` → 되돌린 뒤 `source='manual'` + before 값 복원 · `SELECT action, actor FROM institution_alias_revisions WHERE raw='<그 raw>' ORDER BY created_at` → `reassign(user)` → `revert(user)` 두 행 + 원 행의 `reverted_by_id` 채워짐 · `SELECT count(*) FROM paper_institutions` 가 재지정 직후/되돌린 뒤 각각 재계산되었는지(두 번 다 전량 재구축) 확인.
  - 되돌리기 건수 `<rv>`를 배너에 기록.

- [ ] **Step 18: 프로필 최초 회차**
  - `run_now_requested=true` 선행(Step 16과 같은 이유) → `npm run notes:run -- --pass v --verify-limit <pf>`(pf = Step 15에서 센 3편+ 기관 수, 10~15 예상. 한 번에 다 돌리지 말고 1 → 나머지 순서로).
  - 확인: `SELECT slug, profile_checked_at IS NOT NULL AS done, verify_attempts, jsonb_array_length(coalesce(links,'[]')) AS links FROM institutions WHERE profile_checked_at IS NOT NULL ORDER BY profile_checked_at DESC;` · `SELECT entity_kind, section_key, action FROM entity_revisions WHERE entity_kind='institution' ORDER BY created_at DESC LIMIT 6;` · 브라우저 `/institutions/<slug>`(어떤 곳인가·서재에서의 궤적 절 · 링크 카드 · 궤적 막대 · 유입·유출 표) · /status "페이지 갱신" 피드에 기관 행 1개 이상(설명문 "개념·분야·벤치마크·저자·기관 페이지의") · 이력 요약에 `저자 프로필 <n>`(vProfiled 공용 칸 — 기관도 여기 센다).

- [ ] **Step 19: 통합 검문 4항(ARCHITECTURE §2 규약 3) + tsc가 못 잡는 자리 3항 + grep 3줄(D17)**
  - **① 커널 diff**: `git diff master..institution-entity --stat -- src/db/schema.ts drizzle/ src/app/terms.ts src/app/nav-back.ts src/events src/llm` → `schema.ts`·`drizzle/0047_*`·`terms.ts`(1줄)(·선택 `nav-back.ts` 2줄)만. 전량 스위트는 Step 20으로 이행.
  - **② 수출 경계 시그니처 diff**: `git diff master..institution-entity --stat -- src/verify/verifier.ts src/verify/run-verify.ts src/ops/job-runs.ts src/ops/status-data.ts src/classify/entity-kind-tables.ts src/classify/entity-kind-ui.ts src/classify/entity-labels.ts src/classify/lens-queries.ts src/notes/prompts.ts src/graph/map-stats.ts src/graph/query2.ts src/ops/weekly-steps.ts` → 각 파일의 통보분이 Step 8~11의 ②③④⑤⑥⑪⑰⑳㉑㉒에 적혀 있는지 대조(특히 `map-stats.ts`의 normalizeOrg **삭제**와 `query2.ts`의 소비 전환 = M 도메인 통보).
  - **③ 소유 밖 테이블 쓰기 grep 0**:
    ```
    grep -rn "insert(institutions)\|update(institutions)\|delete(institutions)\|insert(institutionAliases)\|update(institutionAliases)\|insert(institutionAliasRevisions)\|insert(paperInstitutions)\|delete(paperInstitutions)" src/ --include=*.ts --include=*.tsx
    ```
    허용 목록 = `src/institutions/{seed,rebuild}.ts`(K) · `src/verify/institution/apply.ts`(K) · `src/app/api/institutions/**/logic.ts`(K 경로 actor user) · 그 밖 0. 추가로 `grep -rn "update(authors)\|update(paperAuthors)\|update(papers)" src/institutions src/verify/institution src/app/api/institutions` → **0건**(씨앗 3층 읽기 전용 = 표 ⑬의 근거).
  - **③-b 커버리지 보강 grep 3줄(D17 — tsc도 테스트도 못 잡는 자리)**:
    ```
    git diff master..institution-entity --stat -- src/app/papers src/classify/paper-hub-data.ts   # ① 허브 무변 → 출력 0줄(§9 "허브 면제"의 유일한 증거)
    grep -rn "slug:" src/institutions src/verify/institution src/app/api/institutions             # ② slug 불변 → .set({ slug 형태의 UPDATE 0건(INSERT 값 지정은 허용)
    grep -rn "callProvider\|httpCheck\|fetch(" src/app/api/institutions                           # ③ 웹 서버 무호출 → 0건(§6 — LLM·S2·HTTP는 러너·검증기만)
    ```
    셋 다 기대치를 못 맞추면 **여기서 멈추고** 원인을 고친다(허브에 줄이 생겼다면 레인 면제 판단이 깨진 것이고, slug UPDATE가 있으면 §3.1 불변 규칙 위반이며, fetch가 있으면 API가 LLM 경로를 침범한 것이다).
  - **tsc 못 잡는 자리 ①(정의 9자리 컴파일 실험)**: T1이 이미 수행했다 — 여기서는 **결과 인용만** 한다(`npx tsc --noEmit -p .` 출력 0 = 9자리 전부 채움 + 인덱싱 10자리 자동 소멸). 재실험이 필요하면 T1 Step의 절차를 그대로 쓰되 반드시 원복한다.
  - **tsc 못 잡는 자리 ②(passVDoneLine 칸)**: `grep -n "승격" src/verify/run-verify.ts` → `passVDoneLine` 안에 `if (t.vPromoted > 0) line += \`·승격 ${t.vPromoted}\`;` 1건. `npx vitest run tests/verify/run-verify.test.ts` → 초록(칸을 빼면 타입은 통과하고 이 테스트만 빨강 — 그것이 유일한 핀).
  - **tsc 못 잡는 자리 ③(job-runs tally 전개)**: `grep -rn "vPromoted" src/verify/run-verify.ts src/ops/job-runs.ts scripts/note-run.ts tests/verify/run-verify.test.ts` → **네 파일 모두** 히트. job-runs만 히트하고 note-run의 `...vTally` 전개에 안 실리면 초과 속성 검사가 없어 조용히 요약에서 칸이 사라진다.
  - **④ 문서 갱신** = Step 8~12 + 배너(Step 21).

- [ ] **Step 20: 사이클 종료 검증 — 전량·tsc·페이지 200**
  - `npx tsc --noEmit -p .`(출력 없음) · `npx vitest run`(`Tests N passed` — N 기록, 기준선 1911).
  - `curl -s -o /dev/null -w "%{http_code}\n" localhost:3000/status` → `200` · `.../institutions` → `200` · `.../institutions/<slug>` → `200` · `curl -s localhost:3000/status | grep -c "기관 검증 대기"` → `1`(소진 뒤라 카드 숫자는 0 또는 pending 잔량).

- [ ] **Step 21: 정책 복구 → 배너 수치 → 마감 커밋 → master 병합**
  - 러너 복구: /status "노트 배치 정책" → 회당 검증(V) **5** · "활성" 체크 → 저장. 확인 `SELECT enabled, verify_limit_per_run, run_now_requested FROM note_run_policy` → `t | 5 | f`. 다음 OS 틱(60분) 뒤 `SELECT job, ok, summary FROM job_runs WHERE job='notes' ORDER BY started_at DESC LIMIT 1`로 무해 확인(대상 0건이면 기록 없음이 정상).
  - `docs/ARCHITECTURE.md` Step 11 ㉓ 배너의 `<…>` 전부를 Step 15~20·`git log --oneline master..institution-entity` 실측값으로 채운다(Edit 단일 줄 치환 — 빈칸으로 커밋하지 않는다).
  - **커밋 전 자리표시자 잔류 확인(D17 · CHECK-coverage P10)** — 배너 자리표시자가 12개라 눈으로는 놓친다:
    ```
    sed -n '/^### ~~I — 기관 엔티티 사이클/,/^### G — 성장 관측/p' docs/ARCHITECTURE.md | grep -c '<'
    ```
    → **`0`**. 1 이상이면 남은 `<…>`를 채운 뒤 다시 센다(0이 되기 전에는 `git add` 하지 않는다).
  - ```
    git add docs/ARCHITECTURE.md
    git commit -F <메시지 파일>
    git checkout master
    git merge --no-ff institution-entity -F <병합 메시지 파일>
    ```
    두 메시지 모두 BOM 없는 파일 + 트레일러(D26 — `-m` 금지):
    ```
    docs: 기관 엔티티 사이클 마감 — 완료 배너·초기 소진 실측(승격 e/nw/sk·프로필 ok)

    Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
    ```
    ```
    merge: 기관 엔티티 사이클 — 5번째 kind institution·셋째 검증기·정규화 원장·궤적/이동 페이지(T1~T7)

    Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
    ```
    (저자 사이클 7503086 선례 — 사이클 경계를 **병합 커밋**으로 남긴다. 스펙 §11의 "ff 병합" 문언은 선례에 맞춰 `--no-ff`로 정정 — CHECK-coverage 1-A.)
  - 병합 후: `npx vitest run` 초록 재확인 → dev 재시작(워커 핫리로드 안 됨 — 함정 ⑤) → `/status`·`/institutions` 200 확인 → `git diff --ignore-cr-at-eol HEAD~1 -- docs/ARCHITECTURE.md`로 문서 변경이 의도분뿐인지 최종 확인.

---

**검증 근거**(읽고 확인한 파일:줄)

- `src/ops/status-data.ts:17`(`import { countAuthorVerifyTargets } from "@/verify/author/select";`) · `:48-53`(authorVerifyPending 도크 6줄 + 필드) · `:152-154`(호출 지점 + 도크 2줄) · `:222`(return queue) — 기관 칸 3자리가 정확히 동형.
- `src/app/status/page.tsx:1-15`(import 15줄 — `@/db/schema` 미수입 상태 확인) · `:99`(`const queueItems: { label: string; n: number; href: string | null; hint?: string }[] = [`) · `:123-127`(저자 카드 주석 4줄 + 카드 1줄) · `:128`(`// 성장 임계 카운터` — 삽입 하한) · `:163-169`(hint는 비클릭 카드의 `title` 속성으로만 쓰인다 — 동적 문자열 가능).
- `src/app/status/entity-feed.tsx:59-63`(섹션 제목·설명문·행 목록) · `:44`(`SECTION_LABEL_BY_KIND[r.kind][r.sectionKey]` — 기관 절 라벨의 출처).
- `src/app/status/note-policy.tsx:289`(`… 회당 검증(V)은 신규 벤치마크 제안·저자 프로필`) · `:181`(라벨 "회당 검증(V)").
- `tests/ops/status-data.test.ts:6-10`(schema import 블록) · `:229-260`(저자 검증 대기 절 — 주석 4줄 + 시딩 + 단언 2개, 삽입 앵커) · `:214-227`(kind가 Pass D 큐에 안 섞이는 짝 단언 관례).
- `tests/home/entity-feed-render.test.tsx:23-31`(render 헬퍼·`base`) · `:59-68`(benchmark 절 + **설명문 단언 :67 — T7이 고치는 유일한 줄**) · `:70-78`(author 절 — T1이 그 뒤에 institution 절을 더한다. **T7 무접촉**, D20).
- `src/verify/author/select.ts:99-101`(`countAuthorVerifyTargets` 시그니처 — `countInstitutionVerifyTargets`의 선례) · `:12`·`:60`(`AUTHOR_ENTITY_MIN_PAPERS`를 select가 수입하는 관례).
- `src/verify/run-verify.ts:99-103`(OUTCOME_KEY satisfies) · `:125-133`(passVDoneLine — `·승격 N` 칸이 들어갈 자리와 ">0일 때만" 관례) · `src/ops/job-runs.ts:145-178`(pick 목록 — `pick("promoted","승격")`는 **인용 confirm 키**로 이미 존재, `vPromoted`와 이름 충돌 없음).
- `scripts/note-run.ts:286-300`(정책 판정 → runNowRequested 1회 소비) · `src/notes/run-policy.ts:100-116`(`shouldRunNow` — `runNowRequested`를 **먼저** 검사하므로 `enabled=false`여도 수동 회차가 돈다: 러너 비활성 중 승격 회차의 근거).
- `package.json:9-17`(scripts — `notes:run` 형태, `institutions:seed` 추가 자리) · `git status`로 `package.json`·`src/app/terms.ts`가 타 세션 미커밋 변경임을 확인(그래서 삽입은 T1·T3, 커밋은 코디네이터 — D12·D24).
- `docs/ARCHITECTURE.md` — `:19`·`:48`·`:65`·`:67`·`:69`·`:73`·`:74`·`:77`·`:79`·`:82`·`:88`·`:110`·`:130-140`(소유권 표)·`:145`·`:154`·`:159-161`·`:167-169`·`:181`·`:243-252`(저자 배너 형식)·`:254-260`(P 배너)·`:262`·`:266-267`. 파일 성질: `file` → CRLF · `git diff --ignore-cr-at-eol -- docs/ARCHITECTURE.md` **빈 출력**(작업 트리 변경 0).
- 스펙 `docs/superpowers/specs/2026-09-17-institution-entity-design.md` §2(실측 4층·normalizeOrg 소비처 query2 1곳)·§3.1~3.6·§5.1~5.6·§6 표·§7·§8·§9 표 16행·§10·§11 표·§12·§13.
- 선례 `docs/superpowers/plans/2026-09-16-plan-author-entity.md:8124-8256`(T8 전문 — Files/Step 형식·ARCHITECTURE 치환 29건 형식·운영 순서).
- 코디네이터 결정 `SECTION0-draft.md` D4·D15·D17·D20·D24·D25·D26 및 검사 보고 `CHECK-coverage.md`(1-A 3행·P7·P10·③ 단계 크기 T7 Step 8)·`CHECK-symbols.md`(S21/R1·R6·C22·C29·C31·C32·§5 순서 모순) — 이 절은 그 판정을 반영한 **수정본**이다.

**계약 이의**

- **없음**(계약 표의 이름·시그니처를 그대로 쓴다). 초안이 남겼던 이의 2건은 코디네이터 결정으로 닫혔다:
  - `countInstitutionVerifyTargets` 반환의 **단위** — **D4로 닫힘**: `promote` = 승격 버킷의 **원문 표기(raw) 수**(묶음 수 아님), `profile` = 버킷 2·3 합친 **기관 수**. 카드는 합을 보이고 hint가 `ceil(promote / INSTITUTION_PROMOTE_BATCH)`로 남은 호출 수를 함께 말한다(Step 1 기대값 `{promote: 2, profile: 1}`이 이 단위의 핀). T4도 같은 단위를 골랐다(CHECK-symbols S10·C15·C31).
  - `src/app/terms.ts`·`package.json` 한 줄의 소유 — **D12·D24로 닫힘**: 삽입은 T1·T3가 Edit로, **커밋은 코디네이터가 T3 뒤·T6 앞 한 번**. 브랜치 `institution-entity` 생성은 T1 **앞**. T7 Step 13은 "추가"가 아니라 **"T1·T3가 삽입한 줄을 커밋했는지 확인"**만 한다.
- 초안이 잘못 소유하던 것 하나를 넘겼다 — **D20으로 닫힘**: `tests/home/entity-feed-render.test.tsx`의 `it("institution 행 …")`은 **T1 Step 14 ⑤ 소유**(kind 등록 런타임 핀). T7 Step 4는 `:67` 설명문 단언 갱신 + `src/app/status/entity-feed.tsx:61` 치환만 남긴다(T1 이월 메모의 "T6이 '·기관'을 넣는다"도 **T7**으로 정정됨 — R6).
- 문서 문안 하나를 결정에 맞춰 고쳤다 — **D15로 닫힘**: §2 실측표의 절 라벨 칸은 "단일 상수를 두 표가 공유"가 아니라 **"두 층(프롬프트 `INSTITUTION_SECTION_LABEL` / 화면 `SECTION_LABEL_BY_KIND`) — 저자 `AUTHOR_SECTION_LABEL` 관례"**다(T1 구현이 별개 객체 2개 + `not.toBe` 핀이므로, 반대로 적으면 문서가 거짓이 된다 — CHECK-coverage P7).
- 스펙 문언 정정 2건은 코디네이터가 스펙에 반영한다(이 절은 정정된 쪽을 따른다): §11 "ff 병합" → **`--no-ff` 병합 커밋**(저자 7503086 선례) · §9 "SECTION_LABEL도 같은 상수" → **두 층**(D15).


---

