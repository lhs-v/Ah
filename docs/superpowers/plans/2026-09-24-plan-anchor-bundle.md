# 앵커 묶음(cluster) 사이클 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 서재의 최상위 축을 사용자가 고른 개념·태스크 엔티티 ≤6(앵커)으로 두고, 논문 소속·색·그래프 배치·잔여·승격 제안을 저장 없이 순수 함수 하나에서 파생해 26개 화면 소비처가 한 규칙을 읽게 한다. 구 내 Area 층(my_areas·task_area_map·구 인박스 kind)은 은퇴.

**Architecture:** `anchors` 표(≤6행) 하나 + 순수 `src/anchors/{assign,proposals,layout}.ts`(중심 = (Σ링크 논문 벡터 + 3·정의 벡터)/(n+3) − 서재 평균 · centered cosine · 문턱 0.2 · 애매 0.05 · 겹침 경고 0.8 · softmax 극점 배치) + 서버 로더 `loadPaperAnchors(db)`(요청당 1회) + API `/api/anchors{,/[id],/order}` + 엔티티 페이지 토글 + /graph 범례 패널·cluster 배치. 큐레이터 병합·폐기가 앵커 참조를 따라 옮기고, 큐레이션 회차 ①이 태스크 앵커의 정의 임베딩을 채운다. 마이그레이션 2단계(0053 신설 → 0054 DROP).

**Tech Stack:** Next.js 16 App Router · Drizzle + Postgres 17(PGlite 테스트) · Vitest `--maxWorkers=4` · mxbai 임베딩(Ollama — 러너만) · claude/codex CLI(잡 정책 경로, 이 사이클은 LLM 호출 0).

**Spec:** docs/superpowers/specs/2026-09-24-anchor-bundle-design.md

## Global Constraints
- `claude -p`·codex·데몬 실행·`register-task`·dev 서버 재시작·실 네트워크·실DB 쓰기 금지 — PGlite(`tests/helpers/db.ts` `createTestDb`) + 주입 목. 마이그레이션은 `npm run db:generate -- --name <이름>`(**생성만**, `db:migrate` 금지 — 0053 `anchor_bundle`·0054 `drop_my_areas`). Ollama `embed`는 러너만 부른다(`src/curate/embed.ts` 머리 규율) — 웹·테스트는 주입 목.
- 커밋: `git add` 경로 열거(`.claude/`·`storage/`·`output/`·`.superpowers/` 금지), `git commit -F <file>`(BOM 금지 — 파일은 `.superpowers/sdd/2026-09-24-anchor-bundle/cm-*.txt`), 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`.
- `docs/ARCHITECTURE.md`는 Edit 단일 줄 치환만(CRLF — 커밋 전 `file docs/ARCHITECTURE.md`로 확인). PowerShell `Get/Set-Content` 소스 편집 금지.
- 전량 검증 `npx vitest run --maxWorkers=4` + `npx tsc --noEmit`(`.next/types` 낡은 산출물 2줄은 무시). 기준선은 각 태스크 Step 0에서 **실측**해 적는다(2026-09-24 커밋 08fa455 기준 310 files / 3259 tests) — 은퇴 테스트는 삭제·갱신, 나머지는 증가만.
- 색은 새로 발명하지 않는다: 팔레트 6색은 `src/classify/my-areas.ts`의 `HUE`(view3.ts `LANE_HUE`와 동기) 값을 **그대로** `src/anchors/palette.ts`로 옮긴다. 잔여 회색 `#6b7280` = `RESIDUAL_ANCHOR.hue`.
- 상수 한 벌 `src/anchors/vocab.ts`: `ANCHOR_MAX = 6` · `ANCHOR_THRESHOLD = 0.2` · `AMBIGUOUS_MARGIN = 0.05` · `OVERLAP_WARN = 0.8` · `DEF_PRIOR_WEIGHT = 3` · `CLUSTER_TAU = 0.15` · `RESIDUAL_RADIUS = 1.15` · `PROPOSAL_LIMIT = 3` · `ANCHOR_KINDS = ["method","task"] as const`. 다른 파일에 숫자를 다시 적지 않는다. 표시 어휘(잔여 키·이름·색)는 `palette.ts` `RESIDUAL_ANCHOR = { key: "residual", slug: "residual", name: "잔여", hue }`.
- 파생 사본 금지(가드레일 ①): 소속·색·유사도는 **저장하지 않는다**. 표는 `anchors` 하나(≤6행)뿐. 화면·API는 `loadPaperAnchors(db)` 한 로더를 요청당 1회 부른다. 로더는 `embeddings.model = embedModelName()` 행만 읽는다.
- 소비처의 앵커 **키는 `anchorId`**(slug 아님 — 개념·태스크가 같은 slug일 때 합쳐지지 않게). 잔여 키 `RESIDUAL_ANCHOR.key`. URL만 kind+slug(`/concepts/<slug>`·`/tasks/<slug>`).
- 클라 번들 규율: `"use client"` 파일이 import하는 것은 순수 상수·타입(`vocab.ts`·`palette.ts`·`assign.ts` 타입·`src/app/anchor-ui.ts`)뿐 — `load.ts`·`store.ts`(DB)는 서버 전용.
- 은퇴 이름 트립와이어(`tests/jobs/retired-names.test.ts`, T9): FORBIDDEN `myAreas|taskAreaMap|seedMyAreas|paperMyArea|MY_AREA_SEED|seedRuleArea|myAreaName|myAreaHue|myAreaSlug` · gone `src/classify/my-areas.ts`·`tests/classify/my-areas.test.ts`·`tests/api/classify-seed-route.test.ts`. 화면 문구 "내 Area"는 "앵커"로.
- 잡 레지스트리는 **바꾸지 않는다**(잡 13종 그대로 — 새 잡 없음). 큐레이션 러너 ① 단계만 T4가 확장한다.

## File Structure
- 순수: `src/anchors/{vocab,palette,assign,proposals,layout}.ts` · `src/app/anchor-ui.ts`(토글 상태·API 래퍼·오류 문구 — 서버·클라 공용) · `src/graph/anchor-cluster.ts`(배치 페이로드)
- 서버: `src/anchors/{store,load}.ts` · `src/app/api/anchors/route.ts`(GET 상태·POST) · `src/app/api/anchors/[id]/route.ts`(DELETE) · `src/app/api/anchors/order/route.ts`(PATCH)
- 화면: `src/app/anchor-toggle.tsx`("use client" 토글 — concepts/[slug]·tasks/[slug]) · `src/app/graph/anchor-legend.tsx`(범례 관리 패널) · `graph3-client.tsx`
- 이전(T6 소유): `src/graph/{query2,singularity,area-legend,map-stats}.ts` · `src/insights/venue-card.ts` · `src/app/graph/venue-card.tsx` · `src/app/command-palette.tsx`(86행) · 테스트 5
- 이전(T8 소유): `src/graph/{top-authors,view3,lanes}.ts` · `src/ingest/harvest.ts` · `src/app/{authors/page,library/page,tasks/page,tasks/[slug]/page,command-palette}.tsx` · `src/app/papers/[id]/{page.tsx,paper-hub-data.ts}` · `src/app/api/{sky,palette}/route.ts` · `src/classify/lens-queries.ts` · `src/institutions/{trajectory,snapshot}.ts` · `src/verify/institution/prompt.ts` · `src/notes/{merge-method,primary-successor,unlink-auto-link}.ts`(주석) · 테스트 8
- 은퇴(T9): 0054 · `src/classify/my-areas.ts` · `my_areas`·`task_area_map` 표 · `classifyInbox.kind` 구 5값 · `src/notes/note-channels.ts` · `/api/classify {seed}` 갈래 · 구 kind 픽스처 테스트 6 · 트립와이어
- 문서(T10): `docs/ARCHITECTURE.md` §5 "N — 앵커 묶음 사이클" 배너·§1 소유 상태 두 줄·§2 소유권 표 anchors 행·단계 이름 대응표 한 줄 · 스펙 정정 각주 5곳 · 운영 절차(코디네이터·사용자)

## Interfaces(태스크 간 계약 — 이름·시그니처 정본. 각 태스크 절의 Interfaces 블록이 이것을 구체화한다)
- **T1** `src/db/schema.ts` `anchors`(id·kind enum ANCHOR_KINDS·entity_id(FK 없음)·position·def_vector jsonb·def_model·created_at, unique(kind, entity_id)) · `AnchorRow` · 0053 = 신설 + classify_inbox 구 kind 5값 행 DELETE · `src/anchors/vocab.ts` 상수 · `src/anchors/palette.ts` `ANCHOR_HUES`·`RESIDUAL_HUE`·`hueForPosition(i)`·`RESIDUAL_ANCHOR`·`anchorLabelOf(...)`(→ `{ key, slug, name, hue }`).
- **T2** `assignAnchors({ anchors: AnchorInput[]; paperVectors: Map }): AssignOutput` — `PaperAssignment = { anchorId, top: number|null(앵커 **인덱스**), second, sims[], margin, residual }` · `AnchorStat = { id, name, slug, kind, position, hue, count, ambiguous, noMaterial }` · `overlaps[]` · `residualIds[]` · `anchorCentroid(a, vectors, mean)` = (Σ링크 + 3·def)/(n+3) − μ · `centeredCosine` · `promotionProposals(residualIds, links, anchors, limit)` · `anchorPoleLayout(out: AssignOutput, order: string[]) → { poles, papers }`(앵커 0 또는 전부 noMaterial → 빈 Map = PCA 폴백 신호).
- **T3** `store.ts` `listAnchors`·`addAnchor`(limit|duplicate|not_found)·`removeAnchor`·`reorderAnchors`(mismatch)·`moveAnchorEntity`(moved|dropped|none)·`dropAnchorEntity`·`setTaskAnchorDef(db, id, vector, model)`(anchors 표 쓰기는 store.ts뿐) · `load.ts` `loadPaperAnchors(db): AnchorsView = { anchors: AnchorStat[], byPaper: Map<paperId, PaperAnchor>, overlaps, proposals, residualCount, paperCount, assign: AssignOutput }` · `paperAnchorOf(view, id)` · API `GET /api/anchors` · `POST`(201|400|404|409 limit/duplicate) · `DELETE /api/anchors/[id]`(204|404) · `PATCH /api/anchors/order {ids}`(200|400).
- **T4** `applyCurateDecision`·`proposals.ts` merge 성공 직후(같은 트랜잭션) `moveAnchorEntity(db,"method",from,to)` · discard → `dropAnchorEntity` · 원장 `before.anchor`/`before.anchorTo` 표지 · `revertMethodRevision` 복원 · `runCurate` ① 뒤 `refreshTaskAnchorDefs`(embed 주입 → `setTaskAnchorDef`).
- **T5** `src/app/anchor-ui.ts`(순수: `anchorToggleState(...)`·API 래퍼·오류 문구) · `src/app/anchor-toggle.tsx` `AnchorToggleProps = { kind, entityId, anchorId|null, full }` · concepts/[slug]·tasks/[slug] 서버 계산.
- **T6** query2 `G2Node` 칸 `anchorId: string|null`·`anchorSlug`·`anchorName`·`anchorHue`·`anchorSims` · `src/graph/anchor-cluster.ts` `anchorClusterPayload(view, order)`(빈 pos → PCA 폴백) · graph3-client 집계·격리·도넛·출처 카드 키 = anchorId(`areaNameOf`) · singularity 검색 anchorName · area-legend·map-stats·venue-card anchorId 키 · `tests/helpers/anchors.ts` `axis`·`seedPaperVector`(model: embedModelName())·`seedTaskAnchor`·`seedMethodAnchor`.
- **T7** `src/app/graph/anchor-legend.tsx`(GET `/api/anchors`·▲▼ PATCH·[내리기]·제안 [올리기]·겹침 경고·애매 편수·삭제된 대상은 "[삭제된 개념] 내리기"만·앵커 0 안내·router.refresh) + graph3-client 삽입.
- **T8** 나머지 소비처 → `loadPaperAnchors`+`paperAnchorOf`, 키 anchorId, 잔여 `RESIDUAL_ANCHOR.key`, `PaperArea.kind`로 URL 분기, 서재 빈 상태 안내, 기관 snapshot·prompt(버전 `ip1` 유지), 주석 현행화.
- **T9** 0054(자식 표 먼저 DROP, CASCADE 없음) · schema `myAreas`/`taskAreaMap` 삭제 · `classifyInbox.kind` 3값 + `NOTE_INBOX_KINDS` 동기 it(같은 커밋) · `/api/classify {seed}` 갈래·`seedMyAreas` 삭제 · `git rm` 3파일 · 구 kind 픽스처 6테스트 · 트립와이어 · `tests/db/anchor-schema.test.ts` 0054 뒤 표 없음.
- **T10** ARCHITECTURE Edit(패턴 `^> \*\*단계 이름 대응표`) · 스펙 각주 5곳(R1 FK 없음·R7 0053/0054·R8 가중 평균·R10 `/api/anchors`·§4·§5) · 운영 단계는 "코디네이터·사용자 운영 — 구현 서브에이전트 실행 금지".

## 코디네이터 판정(초안·검사 뒤 — 구현자·리뷰어 기준. 골격·스펙과 어긋나면 이것이 이긴다)
- R1 `anchors.entity_id`에 FK를 걸지 않는다(병합 이전이 먼저 도는 순서 보장이 어렵다). 로더가 존재하지 않는·비활성 엔티티의 앵커 행을 `noMaterial: true`·`slug: ""`로 표시하고 범례는 "[삭제된 개념] 내리기"만 보인다(엔티티는 살아 있는데 재료만 0이면 링크 유지 + "재료 없음").
- R2 sims 순서 = `anchors.position` 오름차순, `AnchorStat[]`도 같은 순서. 색 = `hueForPosition(position)`.
- R3 논문 벡터가 없는 논문은 `byPaper`에 없다 → `paperAnchorOf`가 잔여 기본값. 편수 집계엔 안 들어간다.
- R4 재료 0인 앵커는 `noMaterial: true`, 그 열의 sims는 0, argmax에서 제외.
- R5 `/api/classify`의 `{seed:true}` 갈래 삭제로 `tests/api/classify-seed-route.test.ts`는 gone(T9).
- R6 `areas`(CWC area 표)·`tasks.area_cwc_id`는 무접촉(§6 이월).
- R7 마이그레이션 2단계: 0053(T1) 신설+구 kind 행 삭제 / 0054(T9) DROP·enum 좁힘.
- R8 중심 공식 = 탐침과 동일한 가중 평균 `(Σ링크 + 3·def)/(n+3) − μ`.
- R9 `AnchorsView.assign: AssignOutput` — T6 배치가 그대로 쓴다(재조립 금지).
- R10 GET 경로 `/api/anchors`(스펙 `/api/anchors/state`는 T10 각주로 정정).
- R11 `src/notes/note-channels.ts`·`src/ingest/harvest.ts`·`src/app/papers/[id]/page.tsx`·`tests/insights/venue-card.test.ts`·`src/app/graph/venue-card.tsx`·`src/institutions/snapshot.ts`·`src/verify/institution/prompt.ts` 수용(골격 목록 밖).
- R12 로더는 `embeddings.model = embedModelName()` 행만.
- R13 API 응답 400/404/409 초안 그대로.
- R14 트레일러 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>` 하나.
- R15·R23 잔여 표시 어휘 `RESIDUAL_ANCHOR{key,slug,name,hue}`는 T1 `palette.ts`.
- R16 R11과 동일(수용).
- R17 소비처 키는 `anchorId`, 잔여 `"residual"`, URL만 kind+slug.
- R18·R25 최종 태스크 10개(T7 소비처/은퇴 분할, T6 노드 칸·배치/범례 분할).
- R19 ARCHITECTURE 다중 줄 삽입 허용(old_string 한 줄, 실제 줄바꿈), 커밋 전 CRLF 확인.
- R20 T4는 `src/curate/proposals.ts` 포함, 이전 시점은 병합 성공 직후 같은 트랜잭션.
- R21 `src/app/anchor-ui.ts` 신설(순수).
- R22 area-legend·map-stats·singularity·venue-card(+테스트)는 T6 소유.
- R24 `PaperAssignment.top`/`second`는 앵커 인덱스.
- R26 기관 프롬프트 궤적 라벨이 slug→앵커 이름으로 바뀌어도 `INSTITUTION_PROFILE_VERSION`("ip1")은 **올리지 않는다**(전 기관 재프로필을 유발할 만큼의 의미 변화가 아니다).
- R27 graph3-client의 "내 Area" JSX 문구(115·141행)는 **T6**이 고친다(T8 마지막 grep이 잔여를 잡는다).
- R28 T8 헬퍼 시그니처(`axis`·`seedPaperVector`·`seedTaskAnchor({ slug, name?, paperIds, primary? })`)는 T6 최종 절과 일치 — 조립 확인 완료.

---

### Task 1: 스키마·마이그레이션 0053·팔레트·어휘(+ 잔여 라벨 한 벌)

스펙 §2(표 `anchors`·삭제 목록)·A1·A8·A9, skeleton Interfaces T1, 판정 R7·R15·R23을 옮긴다. 이 사이클의 **커널**이다. `anchors` 표가 없으면 T3 저장소·로더가 설 자리가 없다. `vocab.ts`·`palette.ts`가 없으면 T2 계산에 숫자와 색이 없고, T6·T7·T8은 잔여 라벨을 받을 곳이 없다.

> **구현자 제약(Global Constraints 재기재):** `claude -p`·codex·데몬·`register-task`·dev 서버 재시작·실 네트워크·실DB 쓰기 금지. 테스트는 PGlite(`createTestDb`)만 쓴다. 마이그레이션은 `npm run db:generate -- --name anchor_bundle`로 **생성만** 하고(`db:migrate` 금지), 손편집은 정리 문장 덧대기뿐이다. `git add`는 경로를 열거한다(`.claude/`·`storage/`·`output/`·`.superpowers/` 금지). 커밋은 `git commit -F <파일>`(메시지 파일은 Write 도구로 — BOM 금지), 트레일러는 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`. PowerShell `Get/Set-Content`로 소스를 편집하지 않는다. 전량 vitest는 `--maxWorkers=4`.
>
> **완료 조건:** `npx tsc --noEmit` 0 오류 · `tests/db/anchor-schema.test.ts` 초록(10 it) · 전량 vitest = **Step 0 실측 + 10 tests / + 1 file** · 재 `npm run db:generate`가 "No schema changes" · 커밋 2개.

**0053의 범위(R7):** 0053은 `anchors` CREATE, 유니크 인덱스, `cleanup(0053)` 구 kind 5값 행 DELETE만 한다. `my_areas`·`task_area_map` DROP, `classifyInbox.kind` enum 좁힘, `myAreas`/`taskAreaMap` export 삭제, 트립와이어는 소비처가 옮겨진 뒤 **0054(T9)**가 맡는다. 이 태스크는 그중 어느 것도 건드리지 않으므로 T1 뒤에도 tsc와 기존 테스트는 초록이다. 은퇴 마감 단계(0054·export 삭제·enum 3값·`git rm`·retired-names)는 T9로 이관했다(R7·R18·R25).

**Files:**
- Create: `src/anchors/vocab.ts`(순수 상수, import 0) · `src/anchors/palette.ts`(순수, import 0 — `RESIDUAL_ANCHOR`·`anchorLabelOf` 포함) · `drizzle/0053_anchor_bundle.sql`(+ `drizzle/meta/0053_snapshot.json` · `drizzle/meta/_journal.json` idx 53) · `tests/db/anchor-schema.test.ts`
- Modify: `src/db/schema.ts`. 세 곳을 고친다. ① `:2` pg-core import에 `uniqueIndex` 추가 ② `import { CODEX_MODELS, LLM_PROVIDERS } from "../jobs/llm-vocab";` 줄 다음에 `../anchors/vocab` import 1줄 ③ 앵커 문자열 `// ── E-3 §1.10 — 내 Area 진화 레이어 ──` **바로 앞**에 `anchors` 블록 삽입(줄 번호가 아니라 앵커 문자열이 정본이다).
- 일부러 건드리지 않는 것: `myAreas`·`taskAreaMap`·`classifyInbox.kind` enum·`src/classify/my-areas.ts`·`tests/jobs/retired-names.test.ts`(→ T9)

**Interfaces:**
- Consumes: `createTestDb`(`tests/helpers/db.ts`) · 팔레트 값 `src/classify/my-areas.ts` `HUE`(= `src/graph/view3.ts` `LANE_HUE`, 값이 같음을 실측으로 확인)
- Produces:
  - `src/anchors/vocab.ts`: `ANCHOR_KINDS`·`type AnchorKind`·`ANCHOR_MAX 6`·`ANCHOR_THRESHOLD 0.2`·`AMBIGUOUS_MARGIN 0.05`·`OVERLAP_WARN 0.8`·`DEF_PRIOR_WEIGHT 3`·`CLUSTER_TAU 0.15`·`RESIDUAL_RADIUS 1.15`·`PROPOSAL_LIMIT 3`
  - `src/anchors/palette.ts`: `ANCHOR_HUES`(6) · `RESIDUAL_HUE` · `hueForPosition(i)` · `RESIDUAL_ANCHOR = { key: "residual", slug: "residual", name: "잔여", hue: RESIDUAL_HUE } as const`(R15·R23) · `type AnchorLabel = { key; anchorId; slug; name; hue }` · `anchorLabelOf(a)`
    - `anchorLabelOf`는 `PaperAnchor`의 구조 부분형을 받는다. 잔여이거나 이름·id가 없으면 `key = RESIDUAL_ANCHOR.key`·`anchorId null`을 돌려주고, 소속이면 `key = anchorId`를 돌려준다(R17 — 집계 키는 `anchorId`, 잔여는 `"residual"` 고정 키).
    - T6·T7·T8은 잔여 표시를 `RESIDUAL_ANCHOR.key`·`.name`·`.hue`와 `anchorLabelOf`로만 받는다. `vocab.ts`에 `RESIDUAL_KEY/LABEL`을 따로 두지 않는다.
  - `src/db/schema.ts`: `anchors`·`type AnchorRow`. `ANCHOR_KINDS`는 schema가 import만 하고 재수출하지 않는다. 소비처는 `@/anchors/vocab`에서 읽는다.

---

- [ ] **Step 0: 기준선 실측**

```bash
git branch --show-current            # master면 → git switch -c anchor-bundle (사이클 전체 한 브랜치)
git status --short                   # 기대: "?? .claude/" "?? output/" 둘뿐
npx tsc --noEmit                     # 기대: 출력 없음(.next/types 낡은 2줄은 무시)
npx vitest run --maxWorkers=4 2>&1 | tail -6   # 기록: <N tests> passed / <F files> — 이 수치가 이 사이클의 기준선
tail -c 200 drizzle/meta/_journal.json         # 기대: 마지막 tag "0052_drop_note_run_policy"
ls src/anchors 2>&1                            # 기대: No such file or directory
mkdir -p .superpowers/sdd/2026-09-24-anchor-bundle   # 커밋 메시지 파일 자리(git add 대상 아님)
```

skeleton의 "3259 tests / 310 files"는 참고값이다. 리포의 `tests/**/*.test.*`는 309개로 집계된다. 이후 모든 기대치는 여기서 기록한 N·F를 기준으로 적는다.

- [ ] **Step 1: 실패 테스트 — 어휘·팔레트·잔여 라벨 핀**

`tests/db/anchor-schema.test.ts`를 새로 만든다. Step 4에서 표·마이그레이션 describe를 덧붙인다.

```ts
/**
 * 앵커 묶음 0053(스펙 §2) — 어휘·팔레트·잔여 라벨 핀 + anchors 표 왕복 + 구 인박스 kind 정리.
 *
 * 어휘를 핀하는 이유: 문턱·여유·겹침·τ는 §1 탐침으로 잰 값이다. 범례의 편수와 지도의 색이 **같은 숫자**를 봐야
 * 한다(한 벌: src/anchors/vocab.ts). 팔레트를 리터럴로 핀하는 이유는 "새 색 발명 금지"다(구 my-areas HUE·view3
 * LANE_HUE 6색을 그대로 옮김). 원천 파일은 T9에서 사라지므로 비교 대상을 import하지 않고 값을 따로 적는다.
 * 잔여 라벨을 핀하는 이유: 도넛·범례·칩·궤적·저자 절·/tasks가 같은 이름·같은 키를 봐야 버킷이 둘로 갈라지지
 * 않는다(구 MISC_AREA가 G-1에서 막은 결함). 키는 anchorId 자리에 들어가는 "residual" 하나다(R17·R23).
 * 순수성(import 0)을 보는 이유: schema.ts가 vocab.ts를 상대 경로로 읽고(drizzle-kit은 @/를 못 푼다 — src/jobs/ids.ts
 * 전례), "use client" 범례·토글·지도가 둘 다 읽는다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import {
  ANCHOR_KINDS, ANCHOR_MAX, ANCHOR_THRESHOLD, AMBIGUOUS_MARGIN, OVERLAP_WARN,
  DEF_PRIOR_WEIGHT, CLUSTER_TAU, RESIDUAL_RADIUS, PROPOSAL_LIMIT,
} from "@/anchors/vocab";
import { ANCHOR_HUES, RESIDUAL_ANCHOR, RESIDUAL_HUE, anchorLabelOf, hueForPosition } from "@/anchors/palette";

describe("앵커 어휘(src/anchors/vocab.ts)", () => {
  it("상수 한 벌 — 스펙 §2·§3 값 그대로", () => {
    expect([...ANCHOR_KINDS]).toEqual(["method", "task"]);
    expect({ ANCHOR_MAX, ANCHOR_THRESHOLD, AMBIGUOUS_MARGIN, OVERLAP_WARN, DEF_PRIOR_WEIGHT, CLUSTER_TAU, RESIDUAL_RADIUS, PROPOSAL_LIMIT })
      .toEqual({ ANCHOR_MAX: 6, ANCHOR_THRESHOLD: 0.2, AMBIGUOUS_MARGIN: 0.05, OVERLAP_WARN: 0.8, DEF_PRIOR_WEIGHT: 3, CLUSTER_TAU: 0.15, RESIDUAL_RADIUS: 1.15, PROPOSAL_LIMIT: 3 });
  });

  it("vocab.ts·palette.ts는 import가 0개다(drizzle-kit·클라 번들 양쪽이 읽는다)", () => {
    for (const f of ["vocab.ts", "palette.ts"]) {
      const src = fs.readFileSync(path.join(process.cwd(), "src", "anchors", f), "utf8");
      expect(src).not.toMatch(/^\s*import\s/m);
      expect(src).not.toMatch(/\brequire\(/);
    }
  });
});

describe("앵커 팔레트(src/anchors/palette.ts)", () => {
  it("6색 = 구 HUE/LANE_HUE 순서(lm·vision·generative·rl-agents·multimodal·foundations) · 잔여 회색", () => {
    expect([...ANCHOR_HUES]).toEqual(["#6f9dff", "#5ecb8a", "#f2994a", "#b07cff", "#e07aa8", "#8a9bb5"]);
    expect(ANCHOR_HUES).toHaveLength(ANCHOR_MAX); // 앵커 상한과 색 수가 같아야 6번째 앵커도 제 색을 받는다
    expect(RESIDUAL_HUE).toBe("#6b7280");
    expect(ANCHOR_HUES).not.toContain(RESIDUAL_HUE);
  });

  it("hueForPosition — 0..5는 순서대로, 범위 밖·비정수는 잔여 회색(색을 지어내지 않는다)", () => {
    expect([0, 1, 2, 3, 4, 5].map(hueForPosition)).toEqual([...ANCHOR_HUES]);
    for (const bad of [-1, 6, 99, 1.5, Number.NaN]) expect(hueForPosition(bad)).toBe(RESIDUAL_HUE);
  });

  it("RESIDUAL_ANCHOR — 키·slug residual · 이름 잔여 · 색 RESIDUAL_HUE(소비처 폴백의 단일 원천)", () => {
    expect(RESIDUAL_ANCHOR).toEqual({ key: "residual", slug: "residual", name: "잔여", hue: RESIDUAL_HUE });
  });

  it("anchorLabelOf — 소속은 key = anchorId, 잔여·이름 없음은 RESIDUAL_ANCHOR(anchorId null)", () => {
    const residual = { key: "residual", anchorId: null, slug: "residual", name: "잔여", hue: RESIDUAL_HUE };
    expect(anchorLabelOf({ anchorId: null, slug: null, name: null, hue: RESIDUAL_HUE, residual: true })).toEqual(residual);
    expect(anchorLabelOf({ anchorId: "a1", slug: "rl", name: "RL", hue: hueForPosition(0), residual: false }))
      .toEqual({ key: "a1", anchorId: "a1", slug: "rl", name: "RL", hue: hueForPosition(0) });
    // residual 표지가 이기면 이름·id가 있어도 잔여다 — 로더 구현이 1순위 id를 실어도 버킷이 갈라지지 않는다.
    expect(anchorLabelOf({ anchorId: "a1", slug: "rl", name: "RL", hue: "#000000", residual: true })).toEqual(residual);
    // 이름이 비어 있으면(방어) 잔여로 접는다 — 이름 없는 버킷을 만들지 않는다.
    expect(anchorLabelOf({ anchorId: "a2", slug: "x", name: null, hue: "#000000", residual: false })).toEqual(residual);
  });
});
```

- [ ] **Step 2: 실행 → 빨강**

```bash
npx vitest run --maxWorkers=4 tests/db/anchor-schema.test.ts
# 기대: FAIL — Failed to resolve import "@/anchors/vocab"
```

- [ ] **Step 3: 최소 구현 — vocab·palette → 초록 → 커밋 #1**

`src/anchors/vocab.ts`:

```ts
/**
 * 앵커 묶음 어휘 정본(스펙 §2 · A1·A8·A9 · §3 cluster) — **순수 상수 모듈, import 0개**.
 *
 * 왜 여기 한 벌인가: 문턱(0.2)·애매 여유(0.05)·겹침 경고(0.8)·정의 가중(3)은 §1 탐침(C행)으로 잰 값이다.
 * 계산(assign), 범례(anchor-legend, 클라), 배치(layout), API가 같은 숫자를 봐야 편수와 색이 갈라지지 않는다.
 * 다른 파일에 숫자를 다시 적지 않는다.
 * 왜 import 0인가: schema.ts가 ANCHOR_KINDS를 상대 경로("../anchors/vocab")로 읽는다. drizzle-kit은 schema를 번들할 때
 * `@/` 별칭을 못 푼다(src/jobs/ids.ts 전례). "use client" 파일도 이 모듈을 읽는다(tests/db/anchor-schema.test.ts 핀).
 */

/** 앵커가 될 수 있는 엔티티 종류 — method=개념(methods) · task=태스크(tasks). anchors.kind의 TS enum(DDL은 text). */
export const ANCHOR_KINDS = ["method", "task"] as const;
export type AnchorKind = (typeof ANCHOR_KINDS)[number];

/** 동시 앵커 상한(A1). DB 제약이 아니라 API 검증이다(store.addAnchor) — 팔레트 6색과 같은 수. */
export const ANCHOR_MAX = 6;
/** 1순위 centered cosine이 이 값 미만이면 잔여(A3·A8 — 탐침 C: 0.2에서 잔여 6/96). */
export const ANCHOR_THRESHOLD = 0.2;
/** 1·2순위 차가 이 값 미만이면 "애매"로 센다(A9 — 범례의 앵커별 애매 편수). */
export const AMBIGUOUS_MARGIN = 0.05;
/** 두 앵커 중심의 centered cosine이 이 값 이상이면 겹침 경고(A9 — 막지 않는다). */
export const OVERLAP_WARN = 0.8;
/** 중심 = (Σ링크 벡터 + 이 가중·정의 벡터)/(n + 가중) − μ, 곧 가중 평균(A8·R8). 링크가 적은 앵커에서만 눈에 띄게 작동한다(탐침: Agents 4↔9편). */
export const DEF_PRIOR_WEIGHT = 3;
/** cluster 배치 softmax 온도(§3 — 논문 위치 = Σ softmax(sims/τ)·극점). */
export const CLUSTER_TAU = 0.15;
/** 잔여 논문이 놓이는 바깥 띠 반지름(극점 원 = 1). */
export const RESIDUAL_RADIUS = 1.15;
/** 승격 제안 개수(A4 — 잔여 논문이 가장 많이 걸린 개념·태스크 상위 N). */
export const PROPOSAL_LIMIT = 3;
```

`src/anchors/palette.ts`:

```ts
/**
 * 앵커 색 팔레트와 잔여 표시 라벨(스펙 §2 "색" · A3) — **순수 상수, import 0개**("use client" 범례·지도가 읽는다).
 *
 * 새 색 발명 금지: 값은 구 src/classify/my-areas.ts `HUE`(= src/graph/view3.ts `LANE_HUE`) 6색을 **순서째 그대로**
 * 옮긴 것이다(lm·vision·generative·rl-agents·multimodal·foundations). 앵커는 슬러그가 아니라 `anchors.position`으로
 * 색을 받는다. 순서를 바꾸면 색이 따라 바뀐다(스펙 §3 범례 ▲▼). 잔여(어느 앵커에도 미달)는 구 misc 회색이다.
 *
 * 잔여 라벨이 여기 있는 이유(R15·R23): 잔여는 군집이 아니라 상태 하나다(A3). 그래도 도넛·칩·궤적·저자 절·/tasks처럼
 * "이름 칸"이나 "그룹 키"가 있는 자리는 글자 하나까지 같아야 한다. 다르면 구 MISC_AREA가 G-1에서 막았던 "버킷 둘"이
 * 다시 생긴다. 그래서 표시 어휘(palette)에 한 벌만 두고, T6 노드 칸·T7 범례·T8 소비처가 모두 이것을 읽는다.
 *   key  — 집계·필터 키. 소속 논문은 이 자리에 anchorId가 들어간다(R17: slug 키를 쓰면 같은 slug의 개념·태스크
 *          앵커가 한 그룹으로 합쳐진다). 잔여는 고정 키 "residual"이다. Record 키·URL 필터 값(?lane=·?area=)으로도 쓰인다.
 *   slug — slug 칸이 필요한 표시 자리의 값. 잔여에는 엔티티 페이지가 없으므로 링크를 만들지 않는다.
 */
export const ANCHOR_HUES: readonly string[] = ["#6f9dff", "#5ecb8a", "#f2994a", "#b07cff", "#e07aa8", "#8a9bb5"];

export const RESIDUAL_HUE = "#6b7280";

/** position → 색. 범위 밖(저장소 버그로 position이 벌어진 경우 포함)은 잔여 회색 — 색을 지어내지 않는다. */
export function hueForPosition(i: number): string {
  return Number.isInteger(i) && i >= 0 && i < ANCHOR_HUES.length ? ANCHOR_HUES[i] : RESIDUAL_HUE;
}

/** 잔여(문턱 미달·벡터 없음)의 표시 라벨 단일 원천. */
export const RESIDUAL_ANCHOR = { key: "residual", slug: "residual", name: "잔여", hue: RESIDUAL_HUE } as const;

/** 소비처가 논문 하나에 붙이는 표시 라벨. key = anchorId | RESIDUAL_ANCHOR.key. */
export type AnchorLabel = { key: string; anchorId: string | null; slug: string; name: string; hue: string };

/**
 * PaperAnchor(src/anchors/load.ts)나 그 부분 형상 → 표시 라벨. 구조 타입으로 받아서 load.ts(서버·DB)를 import하지
 * 않는다(클라 번들 규율 · 이 파일 import 0). residual 표지가 이기고, id·slug·이름 중 하나라도 비면 잔여로 접는다.
 */
export function anchorLabelOf(a: { anchorId: string | null; slug: string | null; name: string | null; hue: string; residual: boolean }): AnchorLabel {
  if (a.residual || a.anchorId == null || a.slug == null || a.name == null) {
    return { key: RESIDUAL_ANCHOR.key, anchorId: null, slug: RESIDUAL_ANCHOR.slug, name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue };
  }
  return { key: a.anchorId, anchorId: a.anchorId, slug: a.slug, name: a.name, hue: a.hue };
}
```

```bash
npx vitest run --maxWorkers=4 tests/db/anchor-schema.test.ts   # 기대: 6 passed
npx tsc --noEmit                                               # 기대: 출력 없음
```

`.superpowers/sdd/2026-09-24-anchor-bundle/cm-T1-1.txt`(Write 도구):

```
feat(anchors): 앵커 어휘·팔레트·잔여 라벨 정본 — 상수 한 벌 · 6색은 구 HUE 그대로 · RESIDUAL_ANCHOR 한 벌

상수: 문턱 0.2 · 애매 0.05 · 겹침 0.8 · 정의×3 · τ 0.15 · 잔여 띠 1.15 · 제안 3.
schema(drizzle-kit, 상대 경로)와 클라 범례가 함께 읽으므로 import 0개 순수 모듈로 둔다.
색은 position으로 받는다. 순서를 바꾸면 색이 따라간다. 잔여는 구 misc 회색이다.
잔여 표시(키 residual · 이름 잔여 · 회색)와 anchorLabelOf를 palette 한 곳에 둔다.
도넛·범례·칩·궤적이 같은 버킷을 보게 하려는 것이다. 집계 키는 anchorId, 잔여는 고정 키다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/anchors/vocab.ts src/anchors/palette.ts tests/db/anchor-schema.test.ts
git commit -F .superpowers/sdd/2026-09-24-anchor-bundle/cm-T1-1.txt
```

- [ ] **Step 4: 실패 테스트 — anchors 표 왕복 + 0053 정리 문장**

`tests/db/anchor-schema.test.ts`의 머리 import 블록 끝에 다음을 덧붙인다.

```ts
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { randomUUID } from "node:crypto";
import * as schema from "@/db/schema";
import { anchors } from "@/db/schema";
import { createTestDb } from "../helpers/db";
```

파일 끝에 describe 두 개를 추가한다.

```ts
describe("anchors 표(0053)", () => {
  it("kind enum = ANCHOR_KINDS · 기본값(position 0·def null·created_at) · jsonb 벡터 왕복", async () => {
    expect([...anchors.kind.enumValues]).toEqual([...ANCHOR_KINDS]);
    const db = await createTestDb();
    const [m] = await db.insert(anchors).values({ kind: "method", entityId: randomUUID() }).returning();
    expect(m).toMatchObject({ kind: "method", position: 0, defVector: null, defModel: null });
    expect(m.createdAt).toBeInstanceOf(Date);
    const [t] = await db.insert(anchors).values({
      kind: "task", entityId: randomUUID(), position: 1, defVector: [0.25, -0.5, 1], defModel: "mxbai-embed-large",
    }).returning();
    expect(t.defVector).toEqual([0.25, -0.5, 1]);
  });

  it("(kind, entity_id) 유니크 — 같은 쌍 거절, 같은 id라도 kind가 다르면 별개 · FK 없음(R1: 없는 엔티티 id도 들어간다)", async () => {
    const db = await createTestDb();
    const id = randomUUID(); // methods·tasks 어디에도 없는 id — FK가 있으면 여기서 깨진다
    await db.insert(anchors).values({ kind: "method", entityId: id });
    await expect(db.insert(anchors).values({ kind: "method", entityId: id })).rejects.toThrow();
    await db.insert(anchors).values({ kind: "task", entityId: id });
    expect(await db.select().from(anchors)).toHaveLength(2);
  });
});

/**
 * 정리 문장은 0053을 적용하는 순간 한 번 도는 DELETE다. createTestDb(빈 DB) 경로에서는 지울 행이 없다. 그래서
 * 0052까지만 적용한 DB(= 0053 직전 실DB 모양)에 구 kind 행을 심고 0053 **파일을 통째로** 적용한다(job-runner-schema
 * 관례). 문장을 복사해 쓰면 SQL을 고쳐도 테스트가 옛 문장으로 통과한다. 시드는 raw SQL이라 T9가 enum을 좁힌 뒤에도 돈다.
 */
const MIGRATIONS_DIR = path.join(process.cwd(), "drizzle");
const THIS_MIGRATION = "0053_anchor_bundle.sql";
const CLEANUP_MARK = "cleanup(0053)";
const OLD_KINDS = ["unmapped_task", "unclassified_paper", "split_proposal", "merge_proposal", "note_area_suggest"];
const LINK_KINDS = ["note_benchmark_link", "note_concept_link", "note_task_link"];

async function applyFile(pg: PGlite, file: string): Promise<void> {
  const text = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
  for (const stmt of text.split("--> statement-breakpoint")) await pg.exec(stmt);
}

describe("0053 정리 — classify_inbox 구 kind 5값 행 삭제(스펙 §2 — 실측 unclassified_paper rejected 25행)", () => {
  it("마커 문장은 정확히 1개(DELETE) · 0053에 DROP 없음(DROP은 T9의 0054 — R7)", () => {
    const text = fs.readFileSync(path.join(MIGRATIONS_DIR, THIS_MIGRATION), "utf8");
    const marked = text.split("--> statement-breakpoint").filter((s) => s.includes(CLEANUP_MARK));
    expect(marked).toHaveLength(1);
    expect(marked[0]).toMatch(/DELETE FROM "classify_inbox"/);
    expect(text).not.toMatch(/DROP TABLE/);
  });

  it("구 5값 행은 사라지고 링크 3종 행은 상태와 무관하게 남는다", async () => {
    const pg = new PGlite();
    for (const f of fs.readdirSync(MIGRATIONS_DIR).filter((x) => x.endsWith(".sql")).sort()) {
      if (f >= THIS_MIGRATION) break;
      await applyFile(pg, f);
    }
    const values = [...OLD_KINDS, ...LINK_KINDS].map((k, i) => `('${k}', '{}', '${i % 2 ? "rejected" : "pending"}')`);
    await pg.exec(`INSERT INTO "classify_inbox" ("kind", "payload", "status") VALUES ${values.join(", ")}`);
    await applyFile(pg, THIS_MIGRATION);
    const db = drizzle(pg, { schema });
    const rows = await db.select({ kind: schema.classifyInbox.kind }).from(schema.classifyInbox);
    expect(rows.map((r) => r.kind).sort()).toEqual(LINK_KINDS);
  });
});
```

```bash
npx vitest run --maxWorkers=4 tests/db/anchor-schema.test.ts
# 기대: FAIL — "anchors" is not exported by "@/db/schema"(vite 해석 오류)
```

- [ ] **Step 5: schema.ts — anchors 블록**

`:2` pg-core import 끝의 `index, type AnyPgColumn }`을 `index, uniqueIndex, type AnyPgColumn }`으로 바꾼다. `import { CODEX_MODELS, LLM_PROVIDERS } from "../jobs/llm-vocab";` 다음 줄에 다음을 넣는다.

```ts
// 앵커 종류 어휘 정본(앵커 묶음 §2). 상대 경로인 이유는 위 ../jobs/ids와 같다(drizzle-kit이 `@/`를 못 푼다).
import { ANCHOR_KINDS } from "../anchors/vocab";
```

`// ── E-3 §1.10 — 내 Area 진화 레이어 ──` 줄 **바로 앞**에 다음을 넣는다.

```ts
// ── 앵커 묶음(2026-09-24 스펙 §2) — 사용자가 고른 개념·태스크 ≤6(A1). 이 표가 **유일한 저장**이다 ──
// 소속·색·유사도는 저장하지 않는다(A7 · 가드레일 ① 파생 사본 금지). src/anchors/load.ts가 읽을 때마다 계산한다.
// entity_id에 FK를 걸지 않는 이유(R1·A10): 큐레이터 병합이 앵커 개념을 삼키면 anchors 행을 to로 옮겨야 한다.
// 그 이전은 병합과 같은 트랜잭션에서 병합 직후에 돈다(T4). FK/cascade를 걸면 그 순서를 DB가 대신 정해 버린다.
// 대상이 사라진 행은 로더가 noMaterial로 보이고, 범례가 [내리기]를 준다. 상한 6은 DB 제약이 아니라 API 검증이다(store.addAnchor).
// def_vector = task 앵커의 이름+설명 임베딩이다. 큐레이션 회차 ①이 store.setTaskAnchorDef로 채우고, 웹은 Ollama를 부르지 않는다.
// method 앵커는 null로 두고 method_embeddings를 읽는다(같은 사실 두 벌 금지). def_model이 논문 임베딩 모델과 다르면 로더가 무시한다.
export const anchors = pgTable("anchors", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind", { enum: ANCHOR_KINDS }).notNull(),
  entityId: uuid("entity_id").notNull(),
  // 0..5 연속(저장소가 삭제 시 당긴다). 색 = hueForPosition(position)이고, sims 열 순서도 이 값 오름차순이다(R2).
  position: integer("position").notNull().default(0),
  defVector: jsonb("def_vector").$type<number[]>(),
  defModel: text("def_model"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("anchors_kind_entity_uq").on(t.kind, t.entityId)]);
export type AnchorRow = typeof anchors.$inferSelect;
```

```bash
npx tsc --noEmit   # 기대: 출력 없음
```

- [ ] **Step 6: 마이그레이션 생성(생성만) + 정리 문장 손편집**

```bash
npm run db:generate -- --name anchor_bundle
# 기대: drizzle/0053_anchor_bundle.sql · drizzle/meta/0053_snapshot.json · _journal.json idx 53.
#       표 추가만 하므로 rename 질문이 나오지 않는다(나오면 멈추고 보고).
```

생성물 기대는 다음과 같다(다르면 멈추고 보고).

```sql
CREATE TABLE "anchors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"def_vector" jsonb,
	"def_model" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "anchors_kind_entity_uq" ON "anchors" USING btree ("kind","entity_id");
```

파일 끝에 Edit로 덧붙인다(앞 문장 끝에서 줄을 바꾼 뒤).

```sql
--> statement-breakpoint
-- cleanup(0053) classify_inbox 구 kind 5값 행 삭제(스펙 §2). 이 kind들의 생산은 인박스 여정(§6.1)과 2026-09-20 결정으로
--   이미 끊겼고, 승인 요청은 /api/classify가 400으로 거절해 왔다. 남은 행은 화면 어디에도 안 나오는 고아다(실측 2026-09-24:
--   unclassified_paper rejected 25행). note_area_suggest 거절 행은 노트 프롬프트 거절 피드에서도 빠진다(area 제안
--   자체가 폐지 — 스펙 §2). TS enum을 3값으로 좁히는 일과 my_areas·task_area_map DROP은 소비처가 걷힌 뒤 T9의 0054가 한다(R7).
DELETE FROM "classify_inbox" WHERE "kind" IN ('unmapped_task', 'unclassified_paper', 'split_proposal', 'merge_proposal', 'note_area_suggest');
```

```bash
npm run db:generate -- --name anchor_bundle_check   # 기대: "No schema changes, nothing to migrate"(파일 생성 없음)
npx vitest run --maxWorkers=4 tests/db/anchor-schema.test.ts   # 기대: 10 passed
```

- [ ] **Step 7: 전량 검증 → 커밋 #2**

```bash
npx tsc --noEmit                               # 기대: 출력 없음
npx vitest run --maxWorkers=4 2>&1 | tail -6   # 기대: Step 0 실측 N + 10 passed / F + 1 files
git status --short                             # 기대: 아래 git add 5경로 외에 추적 변경 없음
```

`.superpowers/sdd/2026-09-24-anchor-bundle/cm-T1-2.txt`(Write 도구):

```
feat(db): anchors 표(0053) — 사용자 앵커 ≤6의 유일한 저장 · 구 인박스 kind 5값 행 정리

소속·색·유사도는 저장하지 않는다. 읽을 때 계산한다(파생 사본 금지).
entity_id에는 FK를 걸지 않는다. 큐레이터 병합이 같은 트랜잭션에서 앵커를 옮겨야 하기 때문이다(A10).
상한 6은 API가 검증한다.
0053은 표 추가와 구 kind 행 DELETE만 한다. my_areas·task_area_map DROP과 classify_inbox enum 좁힘은
소비처를 옮긴 뒤 0054(T9)에서 한다. 그래서 이 커밋 뒤에도 tsc와 기존 테스트는 초록이다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/db/schema.ts drizzle/0053_anchor_bundle.sql drizzle/meta/0053_snapshot.json drizzle/meta/_journal.json tests/db/anchor-schema.test.ts
git commit -F .superpowers/sdd/2026-09-24-anchor-bundle/cm-T1-2.txt
```


### Task 2: 순수 소속 계산·승격 제안·배치

이 태스크는 스펙 §2(`assignAnchors`와 부산물)·§3(cluster 배치)·§4 첫 줄·A2·A3·A4·A8·A9와 skeleton R2·R3·R4를 옮기고, 판정 R8(중심 = 가중 평균)·R24(top/second = 앵커 인덱스)를 따른다. 세 파일 모두 **DB·네트워크를 쓰지 않는** 순수 모듈이다. T3 로더가 요청마다 한 번 부르고, T6 그래프가 `view.assign`으로 배치를 부른다. 테스트는 PGlite 없이 2~3차원 목 벡터로 한다.

> **구현자 제약(Global Constraints 재기재):**
> - 실 네트워크·실DB·Ollama를 쓰지 않는다(이 태스크는 DB도 안 쓴다).
> - 숫자는 `src/anchors/vocab.ts`에서만 읽고 다른 곳에 다시 적지 않는다.
> - `git add`는 경로를 열거한다. 커밋은 `git commit -F <파일>`로 한다(메시지 파일은 Write 도구로 쓰고 BOM을 넣지 않는다).
> - 트레일러는 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`이다.
> - 전량 vitest는 `--maxWorkers=4`로 돌린다.
>
> **완료 조건:**
> - tsc 0 오류.
> - `tests/anchors/{assign,proposals,layout}.test.ts` 초록(8 + 3 + 5 = 16 it).
> - 전량 = T1 완료 시점 수치 + 16 tests / + 3 files.
> - 커밋 3개.

**Files:**
- Create: `src/anchors/assign.ts` · `src/anchors/proposals.ts` · `src/anchors/layout.ts` · `tests/anchors/assign.test.ts` · `tests/anchors/proposals.test.ts` · `tests/anchors/layout.test.ts`

**Interfaces:**
- Consumes:
  - T1 `src/anchors/vocab.ts`: `ANCHOR_THRESHOLD`·`AMBIGUOUS_MARGIN`·`OVERLAP_WARN`·`DEF_PRIOR_WEIGHT`·`CLUSTER_TAU`·`RESIDUAL_RADIUS`·`PROPOSAL_LIMIT`·`AnchorKind`
  - T1 `src/anchors/palette.ts`: `hueForPosition`
  - `cosineSimilarity`(`src/embeddings/model.ts`). `src/curate/embed.ts`처럼 코사인 계산은 이 한 벌을 재사용한다.
- Produces(skeleton 이름 그대로):
  - `AnchorInput`·`PaperAssignment`·`AnchorStat`·`AssignOutput`·`centeredCosine`·`anchorCentroid`·`assignAnchors`
  - `EntityLink`·`Proposal`·`promotionProposals`
  - `XY`·`anchorPoleLayout`
- 필드 뜻(R24):
  - `PaperAssignment.top`·`second`는 **앵커 인덱스**다. `sims` 배열의 위치이며, `AssignOutput.anchors`의 위치와 같다(둘 다 position 오름차순).
  - 유사도 값은 `sims[top]`·`sims[second]`로 읽는다.
  - `margin`은 `sims[top] − sims[second]`다. 2순위가 없으면 `sims[top]`(유한 — 판정 R29: +Infinity는 JSON에서 null이 된다)이고, 재료 있는 앵커가 0개면 0이다.
  - `anchorId`는 잔여면 null이다. 잔여여도 `top`은 가장 가까운 앵커 인덱스를 담는다(배치의 방향 재료).
- 중심 공식(R8): `(Σ링크 + DEF_PRIOR_WEIGHT·def)/(n + DEF_PRIOR_WEIGHT·[def 있음]) − μ`. 가중 평균이며 normalize가 아니다. skeleton `anchorCentroid` 주석의 normalize 표기는 R8로 정정됐다.

---

- [ ] **Step 1: 실패 테스트 — assign**

`tests/anchors/assign.test.ts`. 목 서재 μ는 [0.4, 0.45, 0.25]다. 기대 수치는 수정 시점에 스크래치 스크립트로 다시 계산해 확인했다.

```ts
/**
 * 앵커 소속 계산(스펙 §2·§4)을 검사한다.
 * - 중심 공식(가중 평균 − μ, R8)과 centered cosine
 * - 문턱·margin·잔여
 * - top/second = 앵커 인덱스(R24 — 유사도는 sims[top])
 * - 부산물: 편수·애매·겹침
 * - 앵커 0·1·6개, 재료 없는 앵커(R4), 정의 벡터 유무
 * 2~3차원 목을 쓴다. assign은 차원을 강제하지 않는다(실DB는 1024차원).
 */
import { describe, it, expect } from "vitest";
import { assignAnchors, anchorCentroid, centeredCosine, type AnchorInput } from "@/anchors/assign";
import { ANCHOR_HUES } from "@/anchors/palette";

const anchor = (id: string, position: number, linkedPaperIds: string[], defVector: number[] | null = null): AnchorInput =>
  ({ id, kind: "task", entityId: `e-${id}`, name: id.toUpperCase(), slug: id, position, linkedPaperIds, defVector });

// 3차원 목 서재 — μ = [0.4, 0.45, 0.25]. pD는 A·B 사이.
const LIB = new Map<string, number[]>([["pA", [1, 0, 0]], ["pB", [0, 1, 0]], ["pC", [0, 0, 1]], ["pD", [0.6, 0.8, 0]]]);

describe("centeredCosine / anchorCentroid", () => {
  it("centeredCosine = 이미 μ가 빠진 두 벡터의 코사인 · 영벡터·차원 불일치는 0", () => {
    expect(centeredCosine([1, 0], [2, 0])).toBeCloseTo(1);
    expect(centeredCosine([1, 0], [-1, 0])).toBeCloseTo(-1);
    expect(centeredCosine([1, 0], [0, 1])).toBeCloseTo(0);
    expect(centeredCosine([0, 0], [1, 0])).toBe(0);
    expect(centeredCosine([1, 0], [1, 0, 0])).toBe(0);
  });

  it("중심 = (Σ링크 + 3·def)/(n + 3) − μ(가중 평균, R8) · 벡터 없는 링크는 건너뜀 · 재료 0이면 null", () => {
    const vecs = new Map([["p1", [1, 0, 0]], ["p2", [0, 1, 0]]]);
    const mu = [0.2, 0.2, 0.2];
    const close = (got: number[] | null, want: number[]) => want.forEach((w, i) => expect(got![i]).toBeCloseTo(w));
    close(anchorCentroid(anchor("x", 0, ["p1", "p2"], [0, 0, 1]), vecs, mu), [0, 0, 0.4]); // (1,1,3)/5 − μ
    close(anchorCentroid(anchor("x", 0, ["p1", "p2"]), vecs, mu), [0.3, 0.3, -0.2]);
    close(anchorCentroid(anchor("x", 0, ["p1", "ghost"]), vecs, mu), [0.8, -0.2, -0.2]);
    close(anchorCentroid(anchor("x", 0, [], [0, 0, 1]), vecs, mu), [-0.2, -0.2, 0.8]);
    expect(anchorCentroid(anchor("x", 0, ["ghost"]), vecs, mu)).toBeNull();
    expect(anchorCentroid(anchor("x", 0, [], []), vecs, mu)).toBeNull(); // 빈 def는 없는 것
  });
});

describe("assignAnchors", () => {
  it("링크만 — position 순서 고정(R2)·top/second는 인덱스·유사도는 sims[top]·문턱 0.2·잔여·색·편수", () => {
    const out = assignAnchors({ anchors: [anchor("y", 1, ["pB"]), anchor("x", 0, ["pA"])], paperVectors: LIB });
    expect(out.anchors.map((a) => [a.id, a.hue, a.count, a.ambiguous, a.noMaterial]))
      .toEqual([["x", ANCHOR_HUES[0], 1, 0, false], ["y", ANCHOR_HUES[1], 2, 0, false]]);
    const a = out.byPaper.get("pA")!;
    expect(a).toMatchObject({ anchorId: "x", top: 0, second: 1, residual: false });
    expect(a.sims[a.top!]).toBeCloseTo(1);
    expect(a.sims[1]).toBeCloseTo(-0.7419, 4);
    const c = out.byPaper.get("pC")!; // 둘 다 음수 — 가까운 쪽(x, 인덱스 0)이 top이지만 문턱 미달
    expect(c).toMatchObject({ anchorId: null, residual: true, top: 0, second: 1 });
    expect(c.sims[c.top!]).toBeCloseTo(-0.2959, 4);
    expect(c.sims[c.second!]).toBeCloseTo(-0.3946, 4);
    const d = out.byPaper.get("pD")!;
    expect(d).toMatchObject({ anchorId: "y", top: 1, second: 0 });
    expect(d.sims[d.top!]).toBeCloseTo(0.5092, 4);
    expect(d.margin).toBeCloseTo(d.sims[d.top!] - d.sims[d.second!], 10); // margin = sims[top] − sims[second]
    expect(d.margin).toBeCloseTo(0.4425, 4);
    expect(out.residualIds).toEqual(["pC"]);
    expect(out.overlaps).toEqual([]); // x↔y −0.74
  });

  it("정의 프라이어(×3)가 링크 적은 앵커를 끌어당긴다 — pC는 y로, pD는 잔여로", () => {
    const out = assignAnchors({ anchors: [anchor("x", 0, ["pA"]), anchor("y", 1, ["pB"], [0, 0.6, 0.8])], paperVectors: LIB });
    const c = out.byPaper.get("pC")!;
    expect(c).toMatchObject({ anchorId: "y", top: 1, second: 0 });
    expect(c.sims[c.top!]).toBeCloseTo(0.5488, 4);
    const d = out.byPaper.get("pD")!;
    expect(d).toMatchObject({ anchorId: null, residual: true, top: 0 });
    expect(d.sims[d.top!]).toBeCloseTo(0.0667, 4);
    expect(out.residualIds).toEqual(["pD"]);
  });

  it("애매(margin < 0.05)는 1순위 앵커의 애매 편수로 센다 — 2차원 목", () => {
    const lib2 = new Map([["p1", [1, 0]], ["p2", [0, 1]], ["p3", [-1, -1]], ["m", [0.62, 0.6]]]);
    const out = assignAnchors({ anchors: [anchor("x", 0, ["p1"]), anchor("y", 1, ["p2"])], paperVectors: lib2 });
    const m = out.byPaper.get("m")!;
    expect(m).toMatchObject({ anchorId: "x", top: 0, second: 1 });
    expect(m.margin).toBeCloseTo(0.0308, 3); // 0.5860 − 0.5552
    expect(out.anchors.map((a) => [a.count, a.ambiguous])).toEqual([[2, 1], [1, 0]]);
    expect(out.residualIds).toEqual(["p3"]); // 잔여 논문의 작은 margin(0.0074)은 애매로 세지 않는다
  });

  it("앵커 0 — 전부 잔여·sims []·부산물 빈 배열 / 앵커 1 — 2순위 없으면 second null·margin = sims[top](R29)", () => {
    const none = assignAnchors({ anchors: [], paperVectors: LIB });
    expect(none.anchors).toEqual([]);
    expect(none.residualIds).toEqual(["pA", "pB", "pC", "pD"]);
    expect(none.byPaper.get("pA")).toEqual({ anchorId: null, top: null, second: null, sims: [], margin: 0, residual: true });
    const one = assignAnchors({ anchors: [anchor("x", 0, ["pA"])], paperVectors: LIB });
    expect(one.byPaper.get("pA")!).toMatchObject({ anchorId: "x", top: 0, second: null, margin: Number.POSITIVE_INFINITY });
    expect(one.residualIds).toEqual(["pB", "pC", "pD"]); // pD 0.0667 < 0.2
  });

  it("앵커 6 — sims 6열·색 6개가 position 순서", () => {
    const links = ["pA", "pB", "pC", "pD", "pA", "pB"];
    const out = assignAnchors({ anchors: links.map((p, i) => anchor(`a${i}`, i, [p])), paperVectors: LIB });
    expect(out.anchors.map((a) => a.hue)).toEqual([...ANCHOR_HUES]);
    for (const a of out.byPaper.values()) expect(a.sims).toHaveLength(6);
  });

  it("재료 없는 앵커(R4) — noMaterial·그 열은 0·argmax와 겹침에서 제외 / 같은 재료 두 앵커 → 겹침 경고 + 동률은 앞 position", () => {
    const out = assignAnchors({ anchors: [anchor("x", 0, ["pA"]), anchor("z", 1, [])], paperVectors: LIB });
    expect(out.anchors[1]).toMatchObject({ id: "z", noMaterial: true, count: 0 });
    const c = out.byPaper.get("pC")!; // z 열 0이 x(−0.30)보다 크지만 argmax 대상이 아니다
    expect(c.sims[1]).toBe(0);
    expect(c).toMatchObject({ top: 0, second: null });
    expect(c.sims[c.top!]).toBeCloseTo(-0.2959, 4);
    expect(out.overlaps).toEqual([]);

    const twin = assignAnchors({ anchors: [anchor("x", 0, ["pA"]), anchor("w", 1, ["pA"])], paperVectors: LIB });
    expect(twin.overlaps).toHaveLength(1);
    expect(twin.overlaps[0]).toMatchObject({ a: "x", b: "w" });
    expect(twin.overlaps[0].sim).toBeCloseTo(1);
    expect(twin.byPaper.get("pA")!).toMatchObject({ anchorId: "x", top: 0, second: 1, margin: 0 });
    expect(twin.anchors[0].ambiguous).toBe(1);
  });
});
```

```bash
npx vitest run --maxWorkers=4 tests/anchors/assign.test.ts   # 기대: FAIL — Failed to resolve import "@/anchors/assign"
```

- [ ] **Step 2: 구현 — `src/anchors/assign.ts` → 초록 → 커밋 #1**

```ts
/**
 * 앵커 소속 계산(스펙 §2 · A2·A3·A7·A8·A9) — **순수 함수, DB·네트워크 0**. 호출자는 src/anchors/load.ts(요청당 1회).
 *
 * 왜 저장하지 않고 매번 계산하나(A7 · 가드레일 ①): 앵커를 바꾸는 순간 모든 논문의 소속·색·위치가 통째로 바뀐다.
 * 저장하면 "앵커는 바꿨는데 색은 옛것"인 창이 생기고, 그 창을 메우는 잡이 필요해진다. 96편×6×1024 계산은 ms 단위다.
 * 왜 centered인가(A8 · §1 탐침): 서재 논문끼리 plain cosine이 0.8 이상이라 모든 앵커가 비슷해 보인다. 서재 평균 μ를
 * 빼야 "이 서재 안에서 어느 쪽으로 치우쳤나"가 남는다.
 *
 * ⚠ 중심 공식 트립와이어(R8): 중심 = **가중 평균** `(Σ링크 + 3·def)/(n + 3) − μ`다. normalize가 아니다.
 * §1 탐침 C행이 이 식으로 쟀다. μ는 원 척도의 평균이라 중심도 같은 척도에 있어야 빼기가 뜻을 갖는다.
 * 문턱 0.2와 애매 여유 0.05도 이 식에서 잰 값이다. 식을 바꾸면 tests/anchors/assign.test.ts의 중심 공식 it가 먼저 깨진다.
 *
 * ⚠ 인덱스 계약(R24): PaperAssignment.top·second는 **앵커 인덱스**다. sims 배열의 위치이고 out.anchors의 위치와 같다.
 * 유사도 값이 아니며, 유사도는 sims[top]으로 읽는다. 소비처(T6 anchorPoleLayout 등)는 이 인덱스로 극점과 열을 찾는다.
 *
 * 규칙:
 * - sims 열은 anchors.position 오름차순이다(R2).
 * - 재료가 0인 앵커는 열 값을 0으로 두고 argmax에서 뺀다(R4).
 * - 논문 벡터가 없는 논문은 입력에 없으므로 byPaper에도 없다(R3). 로더의 paperAnchorOf가 잔여 기본값을 준다.
 * - 차원 일치는 로더의 모델 필터(R12)가 맡는다.
 */
import { cosineSimilarity } from "@/embeddings/model";
import { AMBIGUOUS_MARGIN, ANCHOR_THRESHOLD, DEF_PRIOR_WEIGHT, OVERLAP_WARN, type AnchorKind } from "./vocab";
import { hueForPosition } from "./palette";

export type AnchorInput = { id: string; kind: AnchorKind; entityId: string; name: string; slug: string; position: number;
  linkedPaperIds: readonly string[]; defVector: number[] | null };
/**
 * top·second는 1·2순위 **앵커 인덱스**다. 위치는 sims와 AssignOutput.anchors가 공유한다. 재료 있는 앵커가 없거나 2순위가 없으면 null이다.
 * margin은 sims[top] − sims[second]다. 2순위가 없으면 sims[top](유한 — R29), 재료 있는 앵커가 0이면 0이다.
 * 잔여면 anchorId는 null이다. top은 그래도 가장 가까운 앵커를 가리킨다.
 */
export type PaperAssignment = { anchorId: string | null; top: number | null; second: number | null; sims: number[]; margin: number; residual: boolean };
export type AnchorStat = { id: string; name: string; slug: string; kind: AnchorKind; position: number; hue: string; count: number; ambiguous: number; noMaterial: boolean };
export type AssignOutput = { byPaper: Map<string, PaperAssignment>; anchors: AnchorStat[]; overlaps: { a: string; b: string; sim: number }[]; residualIds: string[] };

/** 두 벡터는 이미 μ가 빠져 있다. 계산은 논문 임베딩 코사인 한 벌(model.ts)을 쓴다. 차원이 다르면 비교할 수 없으므로 0을 돌려준다(NaN 방지). */
export function centeredCosine(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;
  return cosineSimilarity(a, b);
}

function meanOf(vectors: Iterable<number[]>): number[] {
  let sum: number[] | null = null;
  let n = 0;
  for (const v of vectors) {
    sum ??= new Array<number>(v.length).fill(0);
    if (v.length !== sum.length) continue;
    for (let i = 0; i < v.length; i++) sum[i] += v[i];
    n++;
  }
  return sum ? sum.map((x) => x / n) : [];
}

/** (Σ링크 + DEF_PRIOR_WEIGHT·def) / (n + DEF_PRIOR_WEIGHT·[def 있음]) − μ(R8 가중 평균). 벡터 없는 링크는 건너뛴다. 재료가 0이면 null. */
export function anchorCentroid(a: AnchorInput, vectors: Map<string, number[]>, mean: number[]): number[] | null {
  const links = [...new Set(a.linkedPaperIds)].flatMap((id) => { const v = vectors.get(id); return v ? [v] : []; });
  const def = a.defVector && a.defVector.length > 0 ? a.defVector : null;
  if (links.length === 0 && !def) return null;
  const dim = (links[0] ?? def!).length;
  const acc = new Array<number>(dim).fill(0);
  for (const v of links) for (let i = 0; i < dim; i++) acc[i] += v[i] ?? 0;
  if (def) for (let i = 0; i < dim; i++) acc[i] += DEF_PRIOR_WEIGHT * (def[i] ?? 0);
  const weight = links.length + (def ? DEF_PRIOR_WEIGHT : 0);
  return acc.map((x, i) => x / weight - (mean[i] ?? 0));
}

export function assignAnchors(input: { anchors: AnchorInput[]; paperVectors: Map<string, number[]> }): AssignOutput {
  const ordered = [...input.anchors].sort((x, y) => x.position - y.position || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  const mean = meanOf(input.paperVectors.values());
  const centers = ordered.map((a) => anchorCentroid(a, input.paperVectors, mean));
  const live = centers.flatMap((c, k) => (c ? [k] : []));
  const count = ordered.map(() => 0);
  const ambiguous = ordered.map(() => 0);
  const byPaper = new Map<string, PaperAssignment>();
  const residualIds: string[] = [];

  for (const [paperId, v] of input.paperVectors) {
    const centered = v.map((x, i) => x - (mean[i] ?? 0));
    const sims = centers.map((c) => (c ? centeredCosine(centered, c) : 0));
    let topK = -1;
    let secondK = -1;
    for (const k of live) { // 엄격 > 비교 — 동률이면 앞 position이 이긴다(결정론)
      if (topK < 0 || sims[k] > sims[topK]) { secondK = topK; topK = k; }
      else if (secondK < 0 || sims[k] > sims[secondK]) secondK = k;
    }
    const margin = topK < 0 ? 0 : secondK < 0 ? Number.POSITIVE_INFINITY : sims[topK] - sims[secondK];
    const residual = topK < 0 || sims[topK] < ANCHOR_THRESHOLD;
    if (residual) residualIds.push(paperId);
    else {
      count[topK]++;
      if (margin < AMBIGUOUS_MARGIN) ambiguous[topK]++; // 애매는 소속 논문만 센다(잔여의 작은 margin은 세지 않는다)
    }
    byPaper.set(paperId, {
      anchorId: residual ? null : ordered[topK].id,
      top: topK < 0 ? null : topK,
      second: secondK < 0 ? null : secondK,
      sims, margin, residual,
    });
  }

  const overlaps: AssignOutput["overlaps"] = [];
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    const sim = centeredCosine(centers[live[i]]!, centers[live[j]]!);
    if (sim >= OVERLAP_WARN) overlaps.push({ a: ordered[live[i]].id, b: ordered[live[j]].id, sim });
  }

  const anchors: AnchorStat[] = ordered.map((a, k) => ({
    id: a.id, name: a.name, slug: a.slug, kind: a.kind, position: a.position, hue: hueForPosition(a.position),
    count: count[k], ambiguous: ambiguous[k], noMaterial: centers[k] === null,
  }));
  return { byPaper, anchors, overlaps, residualIds: residualIds.sort() };
}
```

```bash
npx vitest run --maxWorkers=4 tests/anchors/assign.test.ts   # 기대: 8 passed
npx tsc --noEmit                                             # 기대: 출력 없음
```

`.superpowers/sdd/2026-09-24-anchor-bundle/cm-T2-1.txt`(Write 도구):

```
feat(anchors): 순수 소속 계산 assignAnchors — 서재 평균 제거 코사인 · 중심 = (링크 합 + 정의×3) 가중 평균 − μ · 문턱·애매·겹침·재료 없음

소속은 저장하지 않고 읽을 때 계산한다(A7). 앵커를 바꾸면 색·위치가 즉시 따라간다.
중심은 §1 탐침 C행과 같은 가중 평균이다(normalize 아님, R8). 문턱 0.2·애매 0.05가 이 식에서 잰 값이다.
top·second는 앵커 인덱스다(sims·anchors 위치, R24). 유사도는 sims[top]으로 읽는다.
sims 열은 position 순서다. 재료 없는 앵커는 열을 0으로 두고 argmax·겹침에서 뺀다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/anchors/assign.ts tests/anchors/assign.test.ts
git commit -F .superpowers/sdd/2026-09-24-anchor-bundle/cm-T2-1.txt
```

- [ ] **Step 3: 실패 테스트 → 구현 — 승격 제안 → 커밋 #2**

`tests/anchors/proposals.test.ts`:

```ts
/** 승격 제안(A4) — 잔여 논문이 가장 많이 걸린 개념·태스크 상위 N(결정론, LLM 0). 이미 앵커인 것은 뺀다. 동률은 이름 순이다. */
import { describe, it, expect } from "vitest";
import { promotionProposals, type EntityLink } from "@/anchors/proposals";
import type { AnchorInput } from "@/anchors/assign";

const L = (paperId: string, kind: EntityLink["kind"], entityId: string, name: string): EntityLink => ({ paperId, kind, entityId, name, slug: name.toLowerCase() });
const LINKS: EntityLink[] = [
  L("p1", "task", "t1", "Beta"), L("p2", "task", "t1", "Beta"),
  L("p1", "method", "m1", "Alpha"), L("p2", "method", "m1", "Alpha"),
  L("p3", "method", "m2", "Gamma"), L("p3", "task", "t3", "Delta"),
  L("p9", "task", "t2", "Aardvark"), L("p9", "task", "t2", "Aardvark"), // 잔여 아님 → 0편
];
const anchorOf = (kind: AnchorInput["kind"], entityId: string): AnchorInput =>
  ({ id: `a-${entityId}`, kind, entityId, name: "", slug: "", position: 0, linkedPaperIds: [], defVector: null });

describe("promotionProposals", () => {
  it("잔여 편수 내림 → 이름 오름 · 기본 상한 3 · 잔여 밖 링크는 안 센다", () => {
    expect(promotionProposals(["p1", "p2", "p3"], LINKS, [])).toEqual([
      { kind: "method", entityId: "m1", name: "Alpha", slug: "alpha", residualCount: 2 },
      { kind: "task", entityId: "t1", name: "Beta", slug: "beta", residualCount: 2 },
      { kind: "task", entityId: "t3", name: "Delta", slug: "delta", residualCount: 1 },
    ]);
  });

  it("이미 앵커인 (kind, entityId)는 빠진다 — 같은 id라도 kind가 다르면 별개 · limit 인자", () => {
    const got = promotionProposals(["p1", "p2", "p3"], LINKS, [anchorOf("method", "m1"), anchorOf("method", "t1")], 2);
    expect(got.map((p) => p.entityId)).toEqual(["t1", "t3"]);
  });

  it("잔여 0 또는 링크 0 → 빈 배열", () => {
    expect(promotionProposals([], LINKS, [])).toEqual([]);
    expect(promotionProposals(["p1"], [], [])).toEqual([]);
  });
});
```

```bash
npx vitest run --maxWorkers=4 tests/anchors/proposals.test.ts   # 기대: FAIL — Failed to resolve import "@/anchors/proposals"
```

`src/anchors/proposals.ts`:

```ts
/**
 * 승격 제안(스펙 §2 부산물 · A4) — 순수 함수. "잔여 논문이 가장 많이 걸린 개념·태스크 상위 3"이 곧 다음 앵커 후보다.
 * 이름은 그 엔티티 이름을 그대로 쓴다(A3 — 잔여에 따로 이름을 붙이지 않는다). LLM을 쓰지 않고, 결과는 결정론이다(동률은 이름 → kind → id 순).
 * 링크 집합(paper_methods의 활성 개념·paper_tasks)을 모으는 일은 로더(load.ts)가 한다. 이 파일은 세기만 한다.
 */
import { PROPOSAL_LIMIT, type AnchorKind } from "./vocab";
import type { AnchorInput } from "./assign";

export type EntityLink = { paperId: string; kind: AnchorKind; entityId: string; name: string; slug: string };
export type Proposal = { kind: AnchorKind; entityId: string; name: string; slug: string; residualCount: number };

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function promotionProposals(
  residualIds: readonly string[], links: readonly EntityLink[], anchors: readonly AnchorInput[], limit = PROPOSAL_LIMIT,
): Proposal[] {
  const residual = new Set(residualIds);
  const taken = new Set(anchors.map((a) => `${a.kind}:${a.entityId}`));
  const acc = new Map<string, { p: Omit<Proposal, "residualCount">; papers: Set<string> }>();
  for (const l of links) {
    const key = `${l.kind}:${l.entityId}`;
    if (!residual.has(l.paperId) || taken.has(key)) continue;
    const e = acc.get(key) ?? { p: { kind: l.kind, entityId: l.entityId, name: l.name, slug: l.slug }, papers: new Set<string>() };
    e.papers.add(l.paperId); // 같은 링크가 두 번 와도 논문은 한 번만 센다
    acc.set(key, e);
  }
  return [...acc.values()]
    .map(({ p, papers }) => ({ ...p, residualCount: papers.size }))
    .sort((a, b) => b.residualCount - a.residualCount || cmp(a.name, b.name) || cmp(a.kind, b.kind) || cmp(a.entityId, b.entityId))
    .slice(0, limit);
}
```

```bash
npx vitest run --maxWorkers=4 tests/anchors/proposals.test.ts   # 기대: 3 passed
npx tsc --noEmit
```

`.superpowers/sdd/2026-09-24-anchor-bundle/cm-T2-2.txt`(Write 도구):

```
feat(anchors): 승격 제안 — 잔여 논문이 가장 많이 걸린 개념·태스크 상위 3(결정론)

잔여에 따로 이름을 붙이지 않는다(A3). 다음 앵커 후보는 기존 엔티티 이름 그대로다(A4).
이미 앵커인 (kind, entityId)는 뺀다. 동률은 이름 → kind → id 순이다. LLM은 쓰지 않는다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/anchors/proposals.ts tests/anchors/proposals.test.ts
git commit -F .superpowers/sdd/2026-09-24-anchor-bundle/cm-T2-2.txt
```

- [ ] **Step 4: 실패 테스트 — 극점 배치**

`tests/anchors/layout.test.ts`. 좌표계는 화면 기준(y가 아래)이다. 12시 = (0, −1), 3시 = (1, 0).

```ts
/** cluster 배치(스펙 §3). 극점은 단위원 위에 order 순으로, 12시부터 시계방향 등간격으로 놓는다. 논문 = Σ softmax(sims/τ)·극점. 잔여는 같은 방향, 반지름 1.15. */
import { describe, it, expect } from "vitest";
import { anchorPoleLayout, type XY } from "@/anchors/layout";
import type { AssignOutput, AnchorStat, PaperAssignment } from "@/anchors/assign";

function outOf(ids: string[], papers: Record<string, { sims: number[]; residual: boolean }>, noMaterial: string[] = []): AssignOutput {
  const anchors: AnchorStat[] = ids.map((id, i) => ({ id, name: id, slug: id, kind: "task", position: i, hue: "", count: 0, ambiguous: 0, noMaterial: noMaterial.includes(id) }));
  const byPaper = new Map<string, PaperAssignment>(Object.entries(papers).map(([pid, p]) => [pid, { anchorId: null, top: null, second: null, margin: 0, ...p }]));
  return { anchors, byPaper, overlaps: [], residualIds: [] };
}
const near = (p: XY | undefined, x: number, y: number) => { expect(p!.x).toBeCloseTo(x, 4); expect(p!.y).toBeCloseTo(y, 4); };

describe("anchorPoleLayout", () => {
  it("극점 — order 순 12시부터 시계방향 등간격(order가 position과 달라도 order를 따른다)", () => {
    const { poles } = anchorPoleLayout(outOf(["a", "b", "c"], {}), ["b", "a", "c"]);
    near(poles.get("b"), 0, -1);
    near(poles.get("a"), 0.8660, 0.5);
    near(poles.get("c"), -0.8660, 0.5);
  });

  it("논문 = Σ softmax(sims/0.15)·극점 — 극 둘 사이, 차 0.3이면 y = −tanh(1)", () => {
    const { papers } = anchorPoleLayout(outOf(["a", "b"], {
      even: { sims: [0.5, 0.5], residual: false }, lean: { sims: [0.6, 0.3], residual: false },
    }), ["a", "b"]);
    near(papers.get("even"), 0, 0);
    near(papers.get("lean"), 0, -Math.tanh(1));
  });

  it("잔여 — 같은 방향·반지름 1.15 · 합이 0이면 1순위 극 방향", () => {
    const { papers } = anchorPoleLayout(outOf(["a", "b"], {
      r1: { sims: [0.1, 0.05], residual: true }, r0: { sims: [0.1, 0.1], residual: true },
    }), ["a", "b"]);
    near(papers.get("r1"), 0, -1.15);
    near(papers.get("r0"), 0, -1.15);
  });

  it("재료 없는 앵커는 극점은 있되 softmax에서 빠진다", () => {
    const { poles, papers } = anchorPoleLayout(outOf(["a", "z"], { p: { sims: [0.3, 0], residual: false } }, ["z"]), ["a", "z"]);
    expect(poles.has("z")).toBe(true);
    near(papers.get("p"), 0, -1);
  });

  it("앵커 0 · 전부 재료 없음 → 빈 Map 둘(화면은 PCA 배치로 폴백)", () => {
    for (const out of [outOf([], { p: { sims: [], residual: true } }), outOf(["z"], { p: { sims: [0], residual: true } }, ["z"])]) {
      const r = anchorPoleLayout(out, out.anchors.map((a) => a.id));
      expect(r.poles.size + r.papers.size).toBe(0);
    }
  });
});
```

```bash
npx vitest run --maxWorkers=4 tests/anchors/layout.test.ts   # 기대: FAIL — Failed to resolve import "@/anchors/layout"
```

- [ ] **Step 5: 구현 — `src/anchors/layout.ts` → 초록 → 전량 → 커밋 #3**

```ts
/**
 * 앵커 극점 배치(스펙 §3 "그래프 cluster 모드") — 순수 함수. T6 그래프가 로더의 view.assign을 그대로 넘겨 부른다(R9).
 * 결과가 비어 있으면 화면은 PCA 배치로 폴백한다.
 *
 * 왜 벡터 전체로 놓나(A2): 색·그룹은 1순위로 정하지만 위치는 sims 전체로 정한다. 그래서 교차 분야 논문은 두 극 사이에,
 * 문턱에 못 미친 논문도 가까운 쪽 근처(바깥 띠)에 놓인다. 좌표계는 화면 기준(y가 아래)이다. 12시 = (0, −1)이고, 시계방향으로 등간격이다.
 * 열 찾기: 앵커 id → out.anchors의 인덱스 = sims의 열(R24 인덱스 계약 — assign.ts 머리).
 * 재료 없는 앵커(R4)는 극점(이름 라벨 자리)은 두지만 softmax에서는 뺀다. 열 값 0이 논문을 빈 극으로 끌어가지 않게 하려는 것이다.
 * 재료 있는 앵커가 하나도 없으면 빈 Map 둘을 돌려준다. 호출자는 papers.size === 0을 폴백 신호로 읽는다.
 */
import { CLUSTER_TAU, RESIDUAL_RADIUS } from "./vocab";
import type { AssignOutput } from "./assign";

export type XY = { x: number; y: number };

export function anchorPoleLayout(out: AssignOutput, order: readonly string[]): { poles: Map<string, XY>; papers: Map<string, XY> } {
  const col = new Map(out.anchors.map((a, i) => [a.id, i]));
  const live = [...new Set(order)].filter((id) => col.has(id));
  const usable = live.filter((id) => !out.anchors[col.get(id)!].noMaterial);
  if (usable.length === 0) return { poles: new Map(), papers: new Map() };

  const poles = new Map<string, XY>(live.map((id, k) => {
    const t = (2 * Math.PI * k) / live.length;
    return [id, { x: Math.sin(t), y: -Math.cos(t) }];
  }));

  const papers = new Map<string, XY>();
  for (const [paperId, a] of out.byPaper) {
    if (a.sims.length === 0) continue;
    const s = usable.map((id) => a.sims[col.get(id)!] ?? 0);
    const max = Math.max(...s);
    const w = s.map((v) => Math.exp((v - max) / CLUSTER_TAU)); // max를 빼서 넘침을 막는다. softmax 값은 그대로다.
    const z = w.reduce((p, q) => p + q, 0);
    let x = 0;
    let y = 0;
    usable.forEach((id, k) => { const p = poles.get(id)!; x += (w[k] / z) * p.x; y += (w[k] / z) * p.y; });
    if (a.residual) {
      const len = Math.hypot(x, y);
      // 합이 0이면(대칭) 방향이 없다. 1순위 극 방향으로 둔다(동률이면 앞 order — 결정론).
      const dir = len > 1e-9 ? { x: x / len, y: y / len } : poles.get(usable[s.indexOf(max)])!;
      x = dir.x * RESIDUAL_RADIUS;
      y = dir.y * RESIDUAL_RADIUS;
    }
    papers.set(paperId, { x, y });
  }
  return { poles, papers };
}
```

```bash
npx vitest run --maxWorkers=4 tests/anchors/   # 기대: 16 passed(assign 8 · proposals 3 · layout 5)
npx tsc --noEmit                               # 기대: 출력 없음
npx vitest run --maxWorkers=4 2>&1 | tail -6   # 기대: T1 완료 수치 + 16 passed / + 3 files
```

`.superpowers/sdd/2026-09-24-anchor-bundle/cm-T2-3.txt`(Write 도구):

```
feat(anchors): cluster 극점 배치 — softmax(sims/τ) 가중 · 잔여는 바깥 띠 1.15

극점은 order 순으로 12시부터 시계방향 등간격이다. 논문 위치는 sims 전체의 softmax 가중합이다(A2).
그래서 교차 분야 논문은 두 극 사이에 놓인다. 잔여는 같은 방향의 바깥 띠에 놓는다.
재료 없는 앵커는 극점만 두고 가중에서 뺀다. 쓸 앵커가 없으면 빈 Map을 돌려 화면이 PCA로 폴백하게 한다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/anchors/layout.ts tests/anchors/layout.test.ts
git commit -F .superpowers/sdd/2026-09-24-anchor-bundle/cm-T2-3.txt
```


### Task 3: 저장소·로더·API

이 태스크는 스펙 §2(서버 로더, 상한 6은 API 검증)·§3(`POST`·`DELETE`·`PATCH order`·범례 state)·§4(로더 PGlite·API)와 skeleton R1·R3·R4를 옮긴다. 판정 R9(`AnchorsView.assign`)·R10(GET 경로 `/api/anchors`)·R12(같은 모델 벡터만)·R13(오류 형상)을 따른다.

- `store.ts`는 anchors 표의 **유일한 쓰기 입구**다. T4 큐레이터의 병합 이전·폐기와 태스크 정의 임베딩 채움(`setTaskAnchorDef`)도 이 파일을 거친다.
- `load.ts`는 화면·API가 요청마다 한 번 부르는 **유일한 읽기 입구**다.
- 둘 다 서버 전용(DB)이다. `"use client"` 파일은 이 둘을 import하지 않는다.

> **구현자 제약(Global Constraints 재기재):**
> - 실DB·실 네트워크·Ollama·dev 서버 재시작은 금지다.
> - DB 테스트는 PGlite(`createTestDb`)로 하고, 라우트 테스트는 `vi.mock("@/db/client")`를 쓴다(`tests/api/jobs-routes.test.ts` 관례).
> - 로더는 `embed`를 부르지 않는다. 모델 **이름**만 `embedModelName()`으로 읽는다(순수 함수).
> - 숫자·색은 vocab/palette에서만 가져온다.
> - `git add`는 경로를 열거한다.
> - 커밋은 `git commit -F <파일>`로 한다. 메시지 파일은 Write 도구로 쓰고 BOM을 넣지 않는다.
> - 트레일러는 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`이다.
> - 전량 vitest는 `--maxWorkers=4`로 돌린다.
>
> **완료 조건:**
> - tsc 0 오류
> - `tests/anchors/{store,load,api}.test.ts` 초록(7 + 4 + 5 = 16 it)
> - 전량 = T2 완료 수치 + 16 tests / + 3 files
> - 커밋 3개

**Files:**
- Create:
  - `src/anchors/store.ts` · `src/anchors/load.ts`
  - `src/app/api/anchors/validate.ts`(순수 — db/client를 import하지 않는다, `reconcile/validate.ts` 관례)
  - `src/app/api/anchors/route.ts`(GET·POST) · `src/app/api/anchors/[id]/route.ts`(DELETE) · `src/app/api/anchors/order/route.ts`(PATCH)
  - `tests/anchors/store.test.ts` · `tests/anchors/load.test.ts` · `tests/anchors/api.test.ts`

**Interfaces:**
- Consumes:
  - T1: `anchors`·`AnchorRow`(`@/db/schema`), `ANCHOR_MAX`·`ANCHOR_KINDS`·`AnchorKind`(vocab), `RESIDUAL_HUE`(palette)
  - T2: `assignAnchors`·`AnchorInput`·`AnchorStat`·`AssignOutput`·`promotionProposals`·`EntityLink`·`Proposal`
  - 기존 표: `embeddings`·`methodEmbeddings`·`methods`(status)·`tasks`·`paperMethods`·`paperTasks`(`src/db/schema.ts`)
  - `embedModelName()`(`src/embeddings/model.ts`) · `Db`(`src/db/client.ts`)
- Produces(skeleton 이름 그대로 + 판정 보강):
  - store: `listAnchors`·`addAnchor`·`removeAnchor`·`reorderAnchors`·`moveAnchorEntity`·`dropAnchorEntity` · 보강 `type AddAnchorResult` · **`setTaskAnchorDef(db, id, vector, model): Promise<boolean>`**
    - `setTaskAnchorDef`는 task 행만 쓴다. method 행이나 없는 id는 false를 돌려준다.
    - T4 `refreshTaskAnchorDefs`는 `db.update(anchors)`를 직접 부르지 않고 이 함수를 쓴다. 이렇게 해서 "anchors 쓰기는 store.ts뿐" 계약을 지킨다.
  - load: `PaperAnchor` · `AnchorsView = { anchors; byPaper; overlaps; proposals; residualCount; paperCount; assign: AssignOutput }`(R9) · `loadPaperAnchors` · `paperAnchorOf`
    - T6은 `anchorPoleLayout(view.assign, view.anchors.map((a) => a.id))`를 그대로 부른다. 인덱스 재조립은 금지다.
  - 대상 없는 앵커(R1·R12): 엔티티가 없거나 비활성(merged·discarded·pending) 개념이면 로더가 다음처럼 싣는다.
    - `name`: 자리표시 `"(삭제된 개념)"` / `"(삭제된 태스크)"`
    - `slug: ""`
    - `noMaterial: true`
    - 범례 처리는 **T7 몫**이다. `slug === ""`이면 엔티티 링크 대신 텍스트로 보이고 [내리기]를 강조한다. 빈 `/concepts/` 링크를 만들지 않는다.
  - API(R10·R13):
    - `GET /api/anchors` → `{ anchors, overlaps, proposals, residualCount, paperCount }`. `byPaper`·`assign`은 싣지 않는다.
    - `POST /api/anchors {kind, entityId}` → 201 `{row}` | 400(본문 형식) | 404 `{error:"not_found"}` | 409 `{error:"limit"|"duplicate"}`
    - `DELETE /api/anchors/[id]` → 204 | 404(없거나 uuid 형식 밖)
    - `PATCH /api/anchors/order {ids}` → 200 `{ok:true}` | 400(형식 또는 `{error:"mismatch"}`)
    - 스펙 §3의 `/api/anchors/state` 표기는 R10에 따라 조립 때 각주로 정정한다.
  - validate: `isUuid`·`parseAnchorPost`·`parseAnchorOrder`

---

- [ ] **Step 1: 실패 테스트 — 저장소**

`tests/anchors/store.test.ts`:

```ts
/**
 * anchors 저장소(스펙 §2) 테스트.
 * - 상한 6은 여기(API 검증)가 지킨다.
 * - position은 0..n−1 연속이다(색 = position).
 * - 순서 PATCH는 현재 집합과 정확히 같아야 한다.
 * - 큐레이터 연동 입구: moveAnchorEntity·dropAnchorEntity는 T4가 병합·폐기 트랜잭션에서 부른다.
 *   setTaskAnchorDef는 T4 큐레이션 ①이 부르며 task 행에만 쓴다.
 */
import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { anchors, methods, tasks } from "@/db/schema";
import { createTestDb, type TestDb } from "../helpers/db";
import {
  addAnchor, dropAnchorEntity, listAnchors, moveAnchorEntity, removeAnchor, reorderAnchors, setTaskAnchorDef,
} from "@/anchors/store";

async function seed(db: TestDb, n: number) {
  const ts = await db.insert(tasks).values(Array.from({ length: n }, (_, i) => ({ name: `T${i}`, slug: `t${i}` }))).returning();
  return ts.map((t) => t.id);
}
const shape = async (db: TestDb) => (await listAnchors(db)).map((r) => [r.entityId, r.position]);

describe("anchors 저장소", () => {
  it("addAnchor — position = max+1 · 중복 · 엔티티 없음(삭제·비활성 개념 포함) · 상한 6", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ slug: "cot", name: "CoT" }).returning();
    const [merged] = await db.insert(methods).values({ slug: "old", name: "Old", status: "merged" }).returning();
    const r1 = await addAnchor(db, "method", m.id);
    expect(r1.ok && r1.row).toMatchObject({ kind: "method", entityId: m.id, position: 0, defVector: null });
    expect(await addAnchor(db, "method", m.id)).toEqual({ ok: false, reason: "duplicate" });
    expect(await addAnchor(db, "task", m.id)).toEqual({ ok: false, reason: "not_found" }); // kind가 다르면 다른 표를 본다
    expect(await addAnchor(db, "method", merged.id)).toEqual({ ok: false, reason: "not_found" });
    expect(await addAnchor(db, "method", randomUUID())).toEqual({ ok: false, reason: "not_found" });
    const t = await seed(db, 6);
    for (const id of t.slice(0, 5)) expect((await addAnchor(db, "task", id)).ok).toBe(true);
    expect(await addAnchor(db, "task", t[5])).toEqual({ ok: false, reason: "limit" });
    expect((await shape(db)).map(([, p]) => p)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("removeAnchor — 뒤 position을 당긴다 · 없는 id는 false", async () => {
    const db = await createTestDb();
    const t = await seed(db, 3);
    for (const id of t) await addAnchor(db, "task", id);
    const rows = await listAnchors(db);
    expect(await removeAnchor(db, rows[0].id)).toBe(true);
    expect(await shape(db)).toEqual([[t[1], 0], [t[2], 1]]);
    expect(await removeAnchor(db, rows[0].id)).toBe(false);
  });

  it("reorderAnchors — ids 순서가 곧 position · 부분집합·모르는 id·중복은 mismatch(아무것도 안 바뀜)", async () => {
    const db = await createTestDb();
    const t = await seed(db, 3);
    for (const id of t) await addAnchor(db, "task", id);
    const ids = (await listAnchors(db)).map((r) => r.id);
    for (const bad of [ids.slice(0, 2), [...ids.slice(0, 2), randomUUID()], [ids[0], ids[0], ids[1]]])
      expect(await reorderAnchors(db, bad)).toEqual({ ok: false, reason: "mismatch" });
    expect(await shape(db)).toEqual([[t[0], 0], [t[1], 1], [t[2], 2]]);
    expect(await reorderAnchors(db, [...ids].reverse())).toEqual({ ok: true });
    expect(await shape(db)).toEqual([[t[2], 0], [t[1], 1], [t[0], 2]]);
  });

  it("moveAnchorEntity — from만 앵커면 moved(자리·position 유지, def 비움) · to도 앵커면 from 행 삭제(dropped) · from 아님 none", async () => {
    const db = await createTestDb();
    const [a, b, c] = await db.insert(methods).values([{ slug: "a", name: "A" }, { slug: "b", name: "B" }, { slug: "c", name: "C" }]).returning();
    await addAnchor(db, "method", a.id);
    await addAnchor(db, "method", c.id);
    await db.update(anchors).set({ defVector: [1], defModel: "m" }); // 옮기면 옛 엔티티의 정의 벡터는 뜻을 잃는다
    expect(await moveAnchorEntity(db, "method", a.id, b.id)).toBe("moved");
    const [moved] = await listAnchors(db);
    expect(moved).toMatchObject({ entityId: b.id, position: 0, defVector: null, defModel: null });
    expect(await moveAnchorEntity(db, "method", c.id, b.id)).toBe("dropped");
    expect(await shape(db)).toEqual([[b.id, 0]]);
    expect(await moveAnchorEntity(db, "method", a.id, b.id)).toBe("none");
    expect(await moveAnchorEntity(db, "task", b.id, a.id)).toBe("none"); // kind가 다르면 남의 행
  });

  it("dropAnchorEntity — 있으면 삭제 + 당김 true · 없으면 false", async () => {
    const db = await createTestDb();
    const t = await seed(db, 2);
    for (const id of t) await addAnchor(db, "task", id);
    expect(await dropAnchorEntity(db, "task", t[0])).toBe(true);
    expect(await shape(db)).toEqual([[t[1], 0]]);
    expect(await dropAnchorEntity(db, "task", t[0])).toBe(false);
  });

  it("setTaskAnchorDef — task 행만 def_vector·def_model을 쓴다 · method 행·없는 id는 false(개념 정의는 method_embeddings)", async () => {
    const db = await createTestDb();
    const [t] = await seed(db, 1);
    const [m] = await db.insert(methods).values({ slug: "cot", name: "CoT" }).returning();
    const ta = await addAnchor(db, "task", t);
    const ma = await addAnchor(db, "method", m.id);
    if (!ta.ok || !ma.ok) throw new Error("seed");
    expect(await setTaskAnchorDef(db, ta.row.id, [0.1, 0.2], "mxbai-embed-large")).toBe(true);
    expect(await setTaskAnchorDef(db, ma.row.id, [0.3, 0.4], "mxbai-embed-large")).toBe(false);
    expect(await setTaskAnchorDef(db, randomUUID(), [1], "m")).toBe(false);
    expect((await listAnchors(db)).map((r) => [r.kind, r.position, r.defVector, r.defModel])).toEqual([
      ["task", 0, [0.1, 0.2], "mxbai-embed-large"], ["method", 1, null, null],
    ]);
  });

  it("listAnchors — position 오름차순(삽입 순서와 무관)", async () => {
    const db = await createTestDb();
    const t = await seed(db, 2);
    await db.insert(anchors).values([{ kind: "task", entityId: t[0], position: 1 }, { kind: "task", entityId: t[1], position: 0 }]);
    expect(await shape(db)).toEqual([[t[1], 0], [t[0], 1]]);
  });
});
```

```bash
npx vitest run --maxWorkers=4 tests/anchors/store.test.ts   # 기대: FAIL — Failed to resolve import "@/anchors/store"
```

- [ ] **Step 2: 구현 — `src/anchors/store.ts` → 초록 → 커밋 #1**

```ts
/**
 * anchors 표의 **유일한 쓰기 입구**(스펙 §2·§3 · A1·A10) — 서버 전용(DB). "use client" 파일은 import하지 않는다.
 * anchors에 쓰는 코드는 이 파일에만 있다. 큐레이터 병합·폐기(T4 apply·revert·proposals)도, 큐레이션 회차 ①의 태스크 정의
 * 임베딩 채움(T4 refreshTaskAnchorDefs → setTaskAnchorDef)도 이 파일의 함수를 거친다. 다른 파일이 db.update(anchors)를
 * 직접 부르면 아래 불변식을 우회하게 된다.
 *
 * 불변식 둘:
 * ① 동시 앵커 ≤ ANCHOR_MAX. DB 제약이 아니라 여기(addAnchor)가 지킨다(정책 표 관례 — 화면이 스위치를 두 벌 갖지 않게).
 * ② position은 0..n−1 연속이다. 색이 hueForPosition(position)이라(R2) 구멍이 생기면 색이 건너뛴다. 그래서 행을 지우는
 *    세 경로(remove·move dropped·drop)가 모두 compactAfter를 거친다.
 * 큐레이터 연동(T4): 병합이 앵커 개념을 삼키면 moveAnchorEntity(from→to)를, 폐기면 dropAnchorEntity를 부른다. to가 이미
 * 앵커면 from 행을 지운다(6 상한 유지 · 같은 엔티티 두 행 금지). 트랜잭션 핸들(tx)을 Db로 받아도 된다. 안쪽 transaction은
 * savepoint로 내려간다(curate/apply.ts가 mergeMethod에 tx를 넘기는 것과 같은 경로).
 * 동시성: 두 요청이 동시에 5→6을 넘는 경합은 막지 않는다(단일 사용자다. 유니크 인덱스는 중복만 막는다).
 */
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { anchors, methods, tasks, type AnchorRow } from "@/db/schema";
import type { Db } from "@/db/client";
import { ANCHOR_MAX, type AnchorKind } from "./vocab";

export type AddAnchorResult = { ok: true; row: AnchorRow } | { ok: false; reason: "limit" | "duplicate" | "not_found" };

export async function listAnchors(db: Db): Promise<AnchorRow[]> {
  return db.select().from(anchors).orderBy(asc(anchors.position), asc(anchors.id));
}

/** 개념은 활성(active)만 본다. merged·discarded·pending은 앵커가 될 수 없다. 태스크에는 status가 없다. */
async function entityExists(db: Db, kind: AnchorKind, entityId: string): Promise<boolean> {
  const rows = kind === "method"
    ? await db.select({ id: methods.id }).from(methods).where(and(eq(methods.id, entityId), eq(methods.status, "active")))
    : await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, entityId));
  return rows.length > 0;
}

async function compactAfter(tx: Db, removedPosition: number): Promise<void> {
  await tx.update(anchors).set({ position: sql`${anchors.position} - 1` }).where(gt(anchors.position, removedPosition));
}

export async function addAnchor(db: Db, kind: AnchorKind, entityId: string): Promise<AddAnchorResult> {
  if (!(await entityExists(db, kind, entityId))) return { ok: false, reason: "not_found" };
  return db.transaction(async (tx): Promise<AddAnchorResult> => {
    const rows = await tx.select().from(anchors);
    // 중복을 상한보다 먼저 본다. 이미 앵커인 것을 다시 올리면 "꽉 찼다"보다 "이미 있다"가 맞는 답이다.
    if (rows.some((r) => r.kind === kind && r.entityId === entityId)) return { ok: false, reason: "duplicate" };
    if (rows.length >= ANCHOR_MAX) return { ok: false, reason: "limit" };
    const position = rows.reduce((m, r) => Math.max(m, r.position + 1), 0);
    const [row] = await tx.insert(anchors).values({ kind, entityId, position })
      .onConflictDoNothing({ target: [anchors.kind, anchors.entityId] }).returning();
    return row ? { ok: true, row } : { ok: false, reason: "duplicate" };
  });
}

export async function removeAnchor(db: Db, id: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [gone] = await tx.delete(anchors).where(eq(anchors.id, id)).returning();
    if (!gone) return false;
    await compactAfter(tx, gone.position);
    return true;
  });
}

export async function reorderAnchors(db: Db, ids: readonly string[]): Promise<{ ok: true } | { ok: false; reason: "mismatch" }> {
  return db.transaction(async (tx): Promise<{ ok: true } | { ok: false; reason: "mismatch" }> => {
    const current = new Set((await tx.select({ id: anchors.id }).from(anchors)).map((r) => r.id));
    if (ids.length !== current.size || new Set(ids).size !== ids.length || ids.some((id) => !current.has(id))) {
      return { ok: false, reason: "mismatch" };
    }
    for (const [i, id] of ids.entries()) await tx.update(anchors).set({ position: i }).where(eq(anchors.id, id));
    return { ok: true };
  });
}

export async function moveAnchorEntity(db: Db, kind: AnchorKind, fromId: string, toId: string): Promise<"moved" | "dropped" | "none"> {
  if (fromId === toId) return "none";
  return db.transaction(async (tx): Promise<"moved" | "dropped" | "none"> => {
    const [from] = await tx.select().from(anchors).where(and(eq(anchors.kind, kind), eq(anchors.entityId, fromId)));
    if (!from) return "none";
    const [to] = await tx.select({ id: anchors.id }).from(anchors).where(and(eq(anchors.kind, kind), eq(anchors.entityId, toId)));
    if (to) {
      await tx.delete(anchors).where(eq(anchors.id, from.id));
      await compactAfter(tx, from.position);
      return "dropped";
    }
    // 자리(position = 색)는 유지한다. 사용자에게는 "같은 앵커의 이름이 바뀐 것"으로 보인다. 정의 벡터는 옛 엔티티 것이라 비운다
    // (태스크 앵커는 다음 큐레이션 ①이 다시 채운다).
    await tx.update(anchors).set({ entityId: toId, defVector: null, defModel: null }).where(eq(anchors.id, from.id));
    return "moved";
  });
}

export async function dropAnchorEntity(db: Db, kind: AnchorKind, entityId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [gone] = await tx.delete(anchors).where(and(eq(anchors.kind, kind), eq(anchors.entityId, entityId))).returning();
    if (!gone) return false;
    await compactAfter(tx, gone.position);
    return true;
  });
}

/**
 * 태스크 앵커 정의 임베딩(이름+설명)을 쓴다. 부르는 쪽은 큐레이션 회차 ①(T4 refreshTaskAnchorDefs)뿐이다. 웹은 Ollama를 부르지 않는다.
 * task 행만 쓴다. method 앵커의 정의는 method_embeddings가 원천이라 여기에 두 벌을 두지 않는다(false를 돌려준다).
 * model은 논문 임베딩과 같은 embedModelName()이어야 로더가 읽는다(R12 — 다르면 무시된다).
 */
export async function setTaskAnchorDef(db: Db, id: string, vector: number[], model: string): Promise<boolean> {
  const rows = await db.update(anchors).set({ defVector: vector, defModel: model })
    .where(and(eq(anchors.id, id), eq(anchors.kind, "task"))).returning({ id: anchors.id });
  return rows.length > 0;
}
```

```bash
npx vitest run --maxWorkers=4 tests/anchors/store.test.ts   # 기대: 7 passed
npx tsc --noEmit                                            # 기대: 출력 없음
```

`.superpowers/sdd/2026-09-24-anchor-bundle/cm-T3-1.txt`(Write 도구):

```
feat(anchors): 저장소 — 추가(상한 6·중복·엔티티 검사)·내리기·순서·큐레이터 연동 입구(move·drop·태스크 정의 쓰기)

anchors 표에 쓰는 코드는 이 파일에만 둔다. 큐레이션 회차의 태스크 정의 임베딩도 setTaskAnchorDef로 들어온다.
position은 0..n−1 연속으로 유지한다(색 = position). 행을 지우는 세 경로가 모두 뒤 position을 당긴다.
병합 이전은 자리를 유지하고 옛 정의 벡터를 비운다. to가 이미 앵커면 from 행을 지운다.
상한 6은 DB 제약이 아니라 여기서 검증한다(A1).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/anchors/store.ts tests/anchors/store.test.ts
git commit -F .superpowers/sdd/2026-09-24-anchor-bundle/cm-T3-1.txt
```

- [ ] **Step 3: 실패 테스트 — 로더**

`tests/anchors/load.test.ts`. T2 assign 테스트와 같은 3차원 목을 쓰므로 기대값이 같다(μ = [0.4, 0.45, 0.25]).

```ts
/**
 * loadPaperAnchors(스펙 §2 서버 로더 · §4) 테스트.
 * - 조인 재료: anchors, embeddings(같은 모델만 — R12), 링크, 개념 임베딩
 * - assign은 1회 부른다. 그 결과를 view.assign으로 그대로 싣는지 본다(R9).
 * - Map 형상 · 태스크 def_vector가 null이거나 모델이 다른 경로
 * - 대상 없는 앵커(R1 — slug "" · noMaterial) · 벡터 없는 논문(R3)
 * - 앵커 0이면 전부 잔여 + 제안
 */
import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { anchors, embeddings, methodEmbeddings, methods, paperMethods, papers, paperTasks, tasks } from "@/db/schema";
import { createTestDb } from "../helpers/db";
import { embedModelName } from "@/embeddings/model";
import { loadPaperAnchors, paperAnchorOf } from "@/anchors/load";
import { ANCHOR_HUES, RESIDUAL_HUE } from "@/anchors/palette";

const VEC: Record<string, number[]> = { pA: [1, 0, 0], pB: [0, 1, 0], pC: [0, 0, 1], pD: [0.6, 0.8, 0] };

async function world() {
  const db = await createTestDb();
  const model = embedModelName(); // 로더가 읽는 모델과 같은 이름 — 다른 이름으로 심으면 전부 byPaper 밖이다(R12)
  const id: Record<string, string> = {};
  for (const k of [...Object.keys(VEC), "noVec", "otherModel"]) {
    const [p] = await db.insert(papers).values({ title: k, status: "ready" }).returning();
    id[k] = p.id;
  }
  for (const [k, v] of Object.entries(VEC)) await db.insert(embeddings).values({ paperId: id[k], model, vector: v });
  await db.insert(embeddings).values({ paperId: id.otherModel, model: "other-model", vector: [9, 9] }); // 차원도 다르다 — 섞이면 NaN
  const [alpha, gamma] = await db.insert(methods).values([{ slug: "alpha", name: "Alpha" }, { slug: "gamma", name: "Gamma" }]).returning();
  const [beta] = await db.insert(tasks).values({ slug: "beta", name: "Beta" }).returning();
  await db.insert(paperMethods).values([{ paperId: id.pA, methodId: alpha.id }, { paperId: id.pC, methodId: gamma.id }]);
  await db.insert(paperTasks).values({ paperId: id.pB, taskId: beta.id });
  return { db, model, id, alpha, gamma, beta };
}

describe("loadPaperAnchors", () => {
  it("앵커 0 — 벡터 있는 논문 전부 잔여(회색)·제안 = 링크 편수 → 이름 순 · 다른 모델·벡터 없는 논문은 byPaper 밖", async () => {
    const { db, id } = await world();
    const v = await loadPaperAnchors(db);
    expect(v).toMatchObject({ anchors: [], overlaps: [], paperCount: 4, residualCount: 4 });
    expect(v.assign.byPaper.size).toBe(4);
    expect(v.byPaper.get(id.pA)).toEqual({ anchorId: null, name: null, slug: null, hue: RESIDUAL_HUE, sims: [], residual: true });
    expect(v.byPaper.has(id.noVec) || v.byPaper.has(id.otherModel)).toBe(false);
    expect(v.proposals.map((p) => [p.name, p.residualCount])).toEqual([["Alpha", 1], ["Beta", 1], ["Gamma", 1]]);
    expect(paperAnchorOf(v, id.noVec)).toEqual({ anchorId: null, name: null, slug: null, hue: RESIDUAL_HUE, sims: [], residual: true });
  });

  it("개념·태스크 앵커 — 1순위 이름·slug·색(position) · 잔여 논문의 링크만 제안 · def null이면 링크 합 · view.assign은 assign 원본(R9)", async () => {
    const { db, id, alpha, beta } = await world();
    const [a0] = await db.insert(anchors).values({ kind: "method", entityId: alpha.id, position: 0 }).returning();
    const [a1] = await db.insert(anchors).values({ kind: "task", entityId: beta.id, position: 1 }).returning();
    const v = await loadPaperAnchors(db);
    expect(v.anchors.map((a) => [a.id, a.name, a.slug, a.hue, a.count])).toEqual([
      [a0.id, "Alpha", "alpha", ANCHOR_HUES[0], 1], [a1.id, "Beta", "beta", ANCHOR_HUES[1], 2],
    ]);
    expect(v.byPaper.get(id.pA)).toMatchObject({ anchorId: a0.id, name: "Alpha", hue: ANCHOR_HUES[0], residual: false });
    expect(v.byPaper.get(id.pD)).toMatchObject({ anchorId: a1.id, slug: "beta", hue: ANCHOR_HUES[1] });
    expect(v.byPaper.get(id.pC)).toMatchObject({ anchorId: null, hue: RESIDUAL_HUE, residual: true });
    expect(v.byPaper.get(id.pC)!.sims).toHaveLength(2);
    expect(v.residualCount).toBe(1);
    expect(v.proposals.map((p) => [p.kind, p.name])).toEqual([["method", "Gamma"]]);
    // R9 — 배치(T6)가 쓰는 원본. 범례 칸과 같은 배열이고, 인덱스 계약(top = sims 위치)을 그대로 싣는다.
    expect(v.assign.anchors).toEqual(v.anchors);
    expect(v.assign.byPaper.size).toBe(v.paperCount);
    expect(v.assign.byPaper.get(id.pD)).toMatchObject({ anchorId: a1.id, top: 1, second: 0 });
    expect(v.assign.byPaper.get(id.pD)!.sims).toBe(v.byPaper.get(id.pD)!.sims); // 같은 배열 — 사본을 만들지 않는다
  });

  it("태스크 정의 벡터 — 같은 모델이면 ×3 프라이어(pC → Beta, pD 잔여) · 모델이 다르면 무시", async () => {
    const { db, model, id, alpha, beta } = await world();
    await db.insert(anchors).values({ kind: "method", entityId: alpha.id, position: 0 });
    const [t] = await db.insert(anchors).values({ kind: "task", entityId: beta.id, position: 1, defVector: [0, 0.6, 0.8], defModel: model }).returning();
    const v = await loadPaperAnchors(db);
    expect(v.byPaper.get(id.pC)!.anchorId).toBe(t.id);
    expect(v.byPaper.get(id.pD)!.residual).toBe(true);
    await db.update(anchors).set({ defModel: "old-model" }).where(eq(anchors.id, t.id));
    const w = await loadPaperAnchors(db);
    expect(w.byPaper.get(id.pC)!.residual).toBe(true);
    expect(w.byPaper.get(id.pD)!.anchorId).toBe(t.id);
  });

  it("재료 판정 — 대상 없음·비활성 개념은 자리표시 이름 + slug \"\" + noMaterial(R1·R12) · 링크 0이어도 개념 임베딩(같은 모델)이 있으면 재료", async () => {
    const { db, model } = await world();
    const [merged] = await db.insert(methods).values({ slug: "old", name: "Old", status: "merged" }).returning();
    const [lonely] = await db.insert(methods).values({ slug: "lonely", name: "Lonely" }).returning();
    await db.insert(methodEmbeddings).values({ methodId: lonely.id, model, vector: [0, 0, 1], textHash: "h" });
    await db.insert(anchors).values([
      { kind: "method", entityId: randomUUID(), position: 0 },
      { kind: "method", entityId: merged.id, position: 1 },
      { kind: "method", entityId: lonely.id, position: 2 },
      { kind: "task", entityId: randomUUID(), position: 3 },
    ]);
    const v = await loadPaperAnchors(db);
    expect(v.anchors.map((a) => [a.name, a.slug, a.noMaterial])).toEqual([
      ["(삭제된 개념)", "", true], ["(삭제된 개념)", "", true], ["Lonely", "lonely", false], ["(삭제된 태스크)", "", true],
    ]);
  });
});
```

```bash
npx vitest run --maxWorkers=4 tests/anchors/load.test.ts   # 기대: FAIL — Failed to resolve import "@/anchors/load"
```

- [ ] **Step 4: 구현 — `src/anchors/load.ts` → 초록 → 커밋 #2**

```ts
/**
 * 앵커 소속 로더(스펙 §2 · A7) — 화면·API의 **유일한 읽기 입구**, 서버 전용이다. 요청당 1회 부르고 캐시하지 않는다
 * (1,000편까지 수십 ms이고, 앵커 교체가 즉시 반영돼야 한다). 계산은 전부 assign.ts가 한다. 여기서는 조인과 재료 모으기만 한다.
 *
 * 재료 규칙(R12):
 * - 논문 벡터는 embeddings 중 **현재 모델(embedModelName)** 행만 쓴다. 모델이 섞이면 차원·척도가 달라 μ와 코사인이 뜻을 잃는다
 *   (큐레이터 curate/embed.ts와 같은 규율).
 * - 개념 앵커의 정의는 method_embeddings(같은 모델)에서 읽는다.
 * - 태스크 앵커의 정의는 anchors.def_vector다. def_model이 같을 때만 쓴다. 큐레이션 회차가 채우기 전이라 null이면 링크 합만 쓴다(스펙 §2).
 * - 링크는 활성 개념(paper_methods ⋈ methods active)과 태스크(paper_tasks)다. 이 집합이 곧 승격 제안의 모집단이다.
 *
 * 대상 없는 앵커(R1 — FK 없음): 엔티티가 없거나 비활성(merged·discarded·pending) 개념인 행도 자리는 지킨다.
 * - 이름은 자리표시 "(삭제된 개념)"/"(삭제된 태스크)"다.
 * - slug는 ""다. 엔티티 페이지가 없으므로 slug를 지어내지 않는다.
 * - 재료가 비어 noMaterial: true가 된다.
 * 범례(T7)는 slug === ""을 보고 링크 대신 텍스트와 강조된 [내리기]를 보인다.
 * 이 행은 argmax에서 빠지므로(R4) 어느 논문도 이 앵커에 속하지 않는다.
 *
 * 벡터 없는 논문은 byPaper에 없다(R3). paperAnchorOf가 잔여 기본값을 준다. Ollama는 부르지 않는다(모델 이름만 읽는다).
 * view.assign(R9)은 assignAnchors 결과 원본이다. T6 배치는 anchorPoleLayout(view.assign, order)로 이것을 그대로 쓴다.
 * top/second가 앵커 인덱스라는 계약(R24)이 여기서 끊기지 않게, 소비처가 sims로 재조립하는 것을 금지한다.
 */
import { and, eq, inArray } from "drizzle-orm";
import { embeddings, methodEmbeddings, methods, paperMethods, paperTasks, tasks } from "@/db/schema";
import type { Db } from "@/db/client";
import { embedModelName } from "@/embeddings/model";
import { assignAnchors, type AnchorInput, type AnchorStat, type AssignOutput } from "./assign";
import { promotionProposals, type EntityLink, type Proposal } from "./proposals";
import { RESIDUAL_HUE } from "./palette";
import { listAnchors } from "./store";

export type PaperAnchor = { anchorId: string | null; name: string | null; slug: string | null; hue: string; sims: number[]; residual: boolean };
export type AnchorsView = {
  anchors: AnchorStat[];
  byPaper: Map<string, PaperAnchor>;
  overlaps: AssignOutput["overlaps"];
  proposals: Proposal[];
  residualCount: number;
  paperCount: number;
  /** assignAnchors 결과 원본(R9). anchors는 위 anchors와 같은 배열이다. 배치(T6)가 쓴다. API 응답에는 싣지 않는다. */
  assign: AssignOutput;
};

const MISSING_NAME = { method: "(삭제된 개념)", task: "(삭제된 태스크)" } as const;

export async function loadPaperAnchors(db: Db): Promise<AnchorsView> {
  const model = embedModelName();
  const rows = await listAnchors(db);
  const methodIds = rows.filter((r) => r.kind === "method").map((r) => r.entityId);
  const taskIds = rows.filter((r) => r.kind === "task").map((r) => r.entityId);

  const [embRows, methodLinks, taskLinks] = await Promise.all([
    db.select({ paperId: embeddings.paperId, vector: embeddings.vector }).from(embeddings).where(eq(embeddings.model, model)),
    db.select({ paperId: paperMethods.paperId, entityId: paperMethods.methodId, name: methods.name, slug: methods.slug })
      .from(paperMethods).innerJoin(methods, eq(methods.id, paperMethods.methodId)).where(eq(methods.status, "active")),
    db.select({ paperId: paperTasks.paperId, entityId: paperTasks.taskId, name: tasks.name, slug: tasks.slug })
      .from(paperTasks).innerJoin(tasks, eq(tasks.id, paperTasks.taskId)),
  ]);
  const methodRows = methodIds.length === 0 ? [] : await db.select({ id: methods.id, name: methods.name, slug: methods.slug })
    .from(methods).where(and(inArray(methods.id, methodIds), eq(methods.status, "active")));
  const taskRows = taskIds.length === 0 ? [] : await db.select({ id: tasks.id, name: tasks.name, slug: tasks.slug })
    .from(tasks).where(inArray(tasks.id, taskIds));
  const methodDefs = methodIds.length === 0 ? [] : await db.select({ methodId: methodEmbeddings.methodId, vector: methodEmbeddings.vector })
    .from(methodEmbeddings).where(and(inArray(methodEmbeddings.methodId, methodIds), eq(methodEmbeddings.model, model)));

  const links: EntityLink[] = [
    ...methodLinks.map((l) => ({ ...l, kind: "method" as const })),
    ...taskLinks.map((l) => ({ ...l, kind: "task" as const })),
  ];
  const linked = new Map<string, string[]>();
  for (const l of links) {
    const key = `${l.kind}:${l.entityId}`;
    linked.set(key, [...(linked.get(key) ?? []), l.paperId]);
  }
  const entity = new Map<string, { name: string; slug: string }>([
    ...methodRows.map((r) => [`method:${r.id}`, r] as const),
    ...taskRows.map((r) => [`task:${r.id}`, r] as const),
  ]);
  const methodDef = new Map(methodDefs.map((d) => [d.methodId, d.vector]));

  const inputs: AnchorInput[] = rows.map((r) => {
    const key = `${r.kind}:${r.entityId}`;
    const e = entity.get(key);
    const base = { id: r.id, kind: r.kind, entityId: r.entityId, position: r.position };
    // 대상 없음·비활성(R1): 재료를 비워 noMaterial로 만들고, slug는 ""로 둔다(범례 T7이 링크 대신 텍스트로 보인다).
    if (!e) return { ...base, name: MISSING_NAME[r.kind], slug: "", linkedPaperIds: [], defVector: null };
    const defVector = r.kind === "method" ? methodDef.get(r.entityId) ?? null : r.defModel === model ? r.defVector ?? null : null;
    return { ...base, name: e.name, slug: e.slug, linkedPaperIds: linked.get(key) ?? [], defVector };
  });

  const paperVectors = new Map<string, number[]>();
  for (const r of embRows) if (Array.isArray(r.vector) && r.vector.length > 0) paperVectors.set(r.paperId, r.vector);

  const out = assignAnchors({ anchors: inputs, paperVectors });
  const stat = new Map(out.anchors.map((a) => [a.id, a]));
  const byPaper = new Map<string, PaperAnchor>();
  for (const [paperId, a] of out.byPaper) {
    const s = a.anchorId ? stat.get(a.anchorId) : undefined;
    byPaper.set(paperId, { anchorId: s?.id ?? null, name: s?.name ?? null, slug: s?.slug ?? null, hue: s?.hue ?? RESIDUAL_HUE, sims: a.sims, residual: a.residual });
  }
  return {
    anchors: out.anchors, byPaper, overlaps: out.overlaps,
    proposals: promotionProposals(out.residualIds, links, inputs),
    residualCount: out.residualIds.length, paperCount: paperVectors.size,
    assign: out,
  };
}

/** 논문 하나의 앵커. 벡터 없는 논문(R3)이나 모르는 id에는 잔여 기본값(회색·이름 없음)을 준다. 호출자가 고쳐도 번지지 않게 매번 새 객체를 만든다. */
export function paperAnchorOf(view: AnchorsView, paperId: string): PaperAnchor {
  return view.byPaper.get(paperId) ?? { anchorId: null, name: null, slug: null, hue: RESIDUAL_HUE, sims: [], residual: true };
}
```

```bash
npx vitest run --maxWorkers=4 tests/anchors/load.test.ts   # 기대: 4 passed
npx tsc --noEmit                                           # 기대: 출력 없음
```

`.superpowers/sdd/2026-09-24-anchor-bundle/cm-T3-2.txt`(Write 도구):

```
feat(anchors): 로더 loadPaperAnchors — 같은 모델 벡터·링크·정의 재료로 assign 1회 · view.assign 원본 · 앵커 0이면 전부 잔여 + 제안

논문 벡터는 현재 임베딩 모델 행만 읽는다(R12). 모델이 섞이면 μ와 코사인이 뜻을 잃는다.
태스크 정의 벡터는 def_model이 같을 때만 쓴다. 개념 정의는 method_embeddings에서 읽는다.
대상이 없거나 비활성인 앵커는 자리표시 이름·slug ""·noMaterial로 싣는다. 범례가 [내리기]를 준다.
assign 결과 원본을 view.assign으로 함께 돌려준다(R9). 배치는 이것을 그대로 쓰고 재조립하지 않는다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/anchors/load.ts tests/anchors/load.test.ts
git commit -F .superpowers/sdd/2026-09-24-anchor-bundle/cm-T3-2.txt
```

- [ ] **Step 5: 실패 테스트 — API**

`tests/anchors/api.test.ts`:

```ts
/**
 * /api/anchors 라우트 테스트(스펙 §3 · R10 경로 · R13 오류 형상 { error }).
 * - GET: 범례 state
 * - POST: 201 / 400 / 404 / 409
 * - DELETE: 204 / 404
 * - PATCH order: 200 / 400
 * 라우트는 @/db/client 싱글턴을 쓰므로 vi.mock으로 PGlite를 끼운다(jobs-routes.test.ts 관례 — 실 모듈 로드 자체를 막는다).
 * 파일 하나가 DB 하나를 공유하므로 매 it 앞에서 anchors를 비운다(순서 의존 차단).
 */
import { beforeEach, describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { anchors, methods, tasks } from "@/db/schema";
import { parseAnchorOrder, parseAnchorPost } from "@/app/api/anchors/validate";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { GET, POST } from "@/app/api/anchors/route";
import { DELETE } from "@/app/api/anchors/[id]/route";
import { PATCH } from "@/app/api/anchors/order/route";

const req = (method: string, body: unknown) =>
  new Request("http://localhost/api/anchors", { method, headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(async () => { await (await dbPromise).delete(anchors); });

describe("validate(순수)", () => {
  it("POST 본문 — kind ∈ {method, task} ∧ entityId uuid · order — uuid 배열·중복 없음·최대 6", () => {
    const u = randomUUID();
    expect(parseAnchorPost({ kind: "task", entityId: u })).toEqual({ kind: "task", entityId: u });
    for (const bad of [null, [], { kind: "area", entityId: u }, { kind: "method", entityId: "x" }, { kind: "method" }]) expect(parseAnchorPost(bad)).toBeNull();
    expect(parseAnchorOrder({ ids: [u] })).toEqual([u]);
    for (const bad of [null, { ids: "x" }, { ids: [u, u] }, { ids: ["nope"] }, { ids: Array.from({ length: 7 }, () => randomUUID()) }]) expect(parseAnchorOrder(bad)).toBeNull();
  });
});

describe("/api/anchors", () => {
  it("POST 201 {row} · 409 duplicate · 404 not_found · 400 본문 · 409 limit", async () => {
    const db = await dbPromise;
    const [t] = await db.insert(tasks).values({ name: "Reasoning", slug: `reasoning-${randomUUID()}` }).returning();
    const ok = await POST(req("POST", { kind: "task", entityId: t.id }));
    expect(ok.status).toBe(201);
    expect((await ok.json()).row).toMatchObject({ kind: "task", entityId: t.id, position: 0 });
    const dup = await POST(req("POST", { kind: "task", entityId: t.id }));
    expect([dup.status, await dup.json()]).toEqual([409, { error: "duplicate" }]);
    const nf = await POST(req("POST", { kind: "method", entityId: randomUUID() }));
    expect([nf.status, await nf.json()]).toEqual([404, { error: "not_found" }]);
    for (const bad of ["{", { kind: "method", entityId: "x" }]) expect((await POST(req("POST", bad))).status).toBe(400);
    await db.insert(anchors).values(Array.from({ length: 5 }, (_, i) => ({ kind: "task" as const, entityId: randomUUID(), position: i + 1 })));
    const [m] = await db.insert(methods).values({ name: "CoT", slug: `cot-${randomUUID()}` }).returning();
    const full = await POST(req("POST", { kind: "method", entityId: m.id }));
    expect([full.status, await full.json()]).toEqual([409, { error: "limit" }]);
  });

  it("GET 200 — 범례 state 형상(anchors·overlaps·proposals·residualCount·paperCount — byPaper·assign은 싣지 않는다)", async () => {
    const db = await dbPromise;
    const [t] = await db.insert(tasks).values({ name: "Agents", slug: `agents-${randomUUID()}` }).returning();
    await POST(req("POST", { kind: "task", entityId: t.id }));
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(["anchors", "overlaps", "paperCount", "proposals", "residualCount"]);
    expect(body.anchors[0]).toMatchObject({ name: "Agents", position: 0, count: 0, noMaterial: true });
  });

  it("DELETE 204 → 두 번째 404 · 비-uuid 404", async () => {
    const db = await dbPromise;
    const [a] = await db.insert(anchors).values({ kind: "task", entityId: randomUUID() }).returning();
    expect((await DELETE(req("DELETE", null), ctx(a.id))).status).toBe(204);
    expect((await DELETE(req("DELETE", null), ctx(a.id))).status).toBe(404);
    expect((await DELETE(req("DELETE", null), ctx("not-a-uuid"))).status).toBe(404);
  });

  it("PATCH order 200 {ok} → position 반영 · 집합 불일치 400 {error: mismatch} · 형식 400", async () => {
    const db = await dbPromise;
    const rows = await db.insert(anchors).values([0, 1, 2].map((position) => ({ kind: "task" as const, entityId: randomUUID(), position }))).returning();
    const ids = rows.map((r) => r.id).reverse();
    const ok = await PATCH(req("PATCH", { ids }));
    expect([ok.status, await ok.json()]).toEqual([200, { ok: true }]);
    const after = await db.select().from(anchors);
    expect(ids.map((id) => after.find((r) => r.id === id)!.position)).toEqual([0, 1, 2]);
    const mis = await PATCH(req("PATCH", { ids: ids.slice(0, 2) }));
    expect([mis.status, await mis.json()]).toEqual([400, { error: "mismatch" }]);
    expect((await PATCH(req("PATCH", { ids: "x" }))).status).toBe(400);
  });
});
```

```bash
npx vitest run --maxWorkers=4 tests/anchors/api.test.ts   # 기대: FAIL — Failed to resolve import "@/app/api/anchors/validate"
```

- [ ] **Step 6: 구현 — validate·라우트 3 → 초록 → 전량 → 커밋 #3**

`src/app/api/anchors/validate.ts`:

```ts
/** 앵커 API 본문 검증. db/client를 import하지 않는 순수 파일이다(reconcile/validate.ts 관례 — 테스트가 연결을 열지 않게).
 *  uuid 형식은 DB에 묻기 전에 끊는다. 형식 밖 문자열을 uuid 컬럼에 넣으면 PG가 500을 던진다(entity-sections/logic.ts와
 *  같은 판단이고 정규식도 같다). */
import { ANCHOR_KINDS, ANCHOR_MAX, type AnchorKind } from "@/anchors/vocab";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}

const asRecord = (b: unknown) => (b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : null);

export function parseAnchorPost(body: unknown): { kind: AnchorKind; entityId: string } | null {
  const b = asRecord(body);
  if (!b || !(ANCHOR_KINDS as readonly unknown[]).includes(b.kind) || !isUuid(b.entityId)) return null;
  return { kind: b.kind as AnchorKind, entityId: b.entityId };
}

/** 순서 PATCH 본문. 여기서는 형식만 본다(uuid·중복 없음·최대 ANCHOR_MAX). "현재 집합과 같은가"는 저장소(reorderAnchors)가 DB와 대조한다. */
export function parseAnchorOrder(body: unknown): string[] | null {
  const ids = asRecord(body)?.ids;
  if (!Array.isArray(ids) || ids.length > ANCHOR_MAX || !ids.every(isUuid) || new Set(ids).size !== ids.length) return null;
  return ids as string[];
}
```

`src/app/api/anchors/route.ts`:

```ts
/**
 * GET /api/anchors — /graph 범례 state를 돌려준다(로더 부산물 그대로 · 스펙 §3).
 *   경로는 R10에 따라 /api/anchors다. 스펙 §3의 /api/anchors/state 표기는 조립 때 각주로 정정한다.
 *   T5 토글·T7 범례가 이 경로를 쓴다.
 *   byPaper·assign은 싣지 않는다. 둘 다 논문 수만큼 커지고, 노드 색·배치는 서버 렌더가 같은 로더에서 직접 읽는다.
 * POST /api/anchors {kind, entityId}
 *   → 201 {row} · 400 본문 · 404 {error:"not_found"} · 409 {error:"limit"|"duplicate"}
 * 얇은 어댑터다. 검증은 ./validate, 규칙은 @/anchors/store(상한·중복·엔티티 검사 한 벌)에 있다.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadPaperAnchors } from "@/anchors/load";
import { addAnchor } from "@/anchors/store";
import { parseAnchorPost } from "./validate";

export const dynamic = "force-dynamic";

export async function GET() {
  const v = await loadPaperAnchors(db);
  return NextResponse.json({ anchors: v.anchors, overlaps: v.overlaps, proposals: v.proposals, residualCount: v.residualCount, paperCount: v.paperCount });
}

export async function POST(req: Request) {
  const input = parseAnchorPost(await req.json().catch(() => null));
  if (!input) return NextResponse.json({ error: "kind(method|task)와 entityId(uuid)가 필요합니다" }, { status: 400 });
  const r = await addAnchor(db, input.kind, input.entityId);
  if (r.ok) return NextResponse.json({ row: r.row }, { status: 201 });
  return NextResponse.json({ error: r.reason }, { status: r.reason === "not_found" ? 404 : 409 });
}
```

`src/app/api/anchors/[id]/route.ts`:

```ts
/** DELETE /api/anchors/[id] — 앵커를 내린다(뒤 position 당김은 저장소가 한다). 204를 돌려주고, 없거나 uuid 형식 밖이면 404다(자원이 없다). */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { removeAnchor } from "@/anchors/store";
import { isUuid } from "../validate";

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!isUuid(id) || !(await removeAnchor(db, id))) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return new Response(null, { status: 204 });
}
```

`src/app/api/anchors/order/route.ts`:

```ts
/** PATCH /api/anchors/order {ids} — 순서를 바꾼다. 순서가 곧 색이다(스펙 §3 ▲▼). 200 {ok:true} · 400 형식 · 400 {error:"mismatch"}(현재 집합과 다름). */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { reorderAnchors } from "@/anchors/store";
import { parseAnchorOrder } from "../validate";

export async function PATCH(req: Request) {
  const ids = parseAnchorOrder(await req.json().catch(() => null));
  if (!ids) return NextResponse.json({ error: "ids는 uuid 배열(중복 없음·최대 6)이어야 합니다" }, { status: 400 });
  const r = await reorderAnchors(db, ids);
  if (!r.ok) return NextResponse.json({ error: r.reason }, { status: 400 });
  return NextResponse.json({ ok: true });
}
```

```bash
npx vitest run --maxWorkers=4 tests/anchors/   # 기대: T2 16 + store 7 + load 4 + api 5 = 32 passed
npx tsc --noEmit                               # 기대: 출력 없음
npx vitest run --maxWorkers=4 2>&1 | tail -6   # 기대: T2 완료 수치 + 16 passed / + 3 files
```

`.superpowers/sdd/2026-09-24-anchor-bundle/cm-T3-3.txt`(Write 도구):

```
feat(api): /api/anchors — 범례 state GET · 올리기 POST(201/400/404/409) · 내리기 DELETE(204/404) · 순서 PATCH(200/400)

GET 경로는 /api/anchors다(R10). byPaper·assign은 응답에 싣지 않는다. 노드 색과 배치는 서버 렌더가 로더에서 직접 읽는다.
본문 검증은 db/client import 없는 순수 validate.ts가 맡는다. uuid 형식 밖 값은 DB에 묻기 전에 400/404로 끊는다.
상한·중복·엔티티 검사는 저장소 한 벌을 쓴다. 라우트는 상태 코드만 매핑한다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/app/api/anchors/validate.ts src/app/api/anchors/route.ts "src/app/api/anchors/[id]/route.ts" src/app/api/anchors/order/route.ts tests/anchors/api.test.ts
git commit -F .superpowers/sdd/2026-09-24-anchor-bundle/cm-T3-3.txt
```


### Task 4: 큐레이터 연동·태스크 정의 임베딩

**목표:** 큐레이터가 앵커 개념을 병합하거나 폐기해도 앵커가 조용히 사라지지 않게 한다(A10). 병합이면 `anchors` 행이 to로 따라가고, 폐기면 행이 빠지며, 병합을 되돌리면 앵커도 되돌아간다. 원장 `before`에 앵커 표지를 남겨, 되돌리기가 재계산 없이 "그때 무엇이 일어났나"를 읽게 한다. 큐레이션 회차 ①이 태스크 앵커의 정의 임베딩(`def_vector`)을 채운다(웹은 Ollama를 부르지 않는다). 쓰기는 전부 T3 저장소(`src/anchors/store.ts`)를 거친다.

**Files:**
- Modify: `src/curate/apply.ts` — 머리 import(69~74행) · 원장 형상 주석(55행 아래) · `renameAliases`(140~147행) 뒤에 `anchorMark` 신설 · merge 자동 적용 트랜잭션(226~229행)
- Modify: `src/curate/proposals.ts` — 머리 주석(25행 아래) · import(38행) · `applyProposal` merge 갈래(185~191행) · split/discard 갈래(206·248·252행) · 원장 굳히기(257~259행)
- Modify: `src/curate/revert.ts` — 머리 주석(12행 아래) · import(26행 아래) · merge 갈래 ④ 뒤(163행 다음)
- Modify: `src/curate/embed.ts` — import(15~16행) · `embeddingTextFor`(37행) 뒤에 `taskEmbeddingText`·`refreshTaskAnchorDefs` 신설
- Modify: `src/curate/run.ts` — 머리 주석 1줄 · import(18행) · ① 루프 뒤(105행 다음)
- Modify: `src/notes/merge-method.ts` — 25행 주석(은퇴 이름 `taskAreaMap` 언급 제거)
- Test (Create): `tests/curate/anchor-link.test.ts`(8 it)
- Test (Modify): `tests/curate/embed.test.ts`(import 2줄 + 파일 끝 describe 1개 · 3 it) · `tests/curate/run.test.ts`(import 3줄 + 파일 끝 describe 1개 · 1 it)

**Interfaces:**
- Consumes(T1): `anchors` 표 · `AnchorRow`(`@/db/schema`).
- Consumes(T3, `@/anchors/store`): `listAnchors(db): Promise<AnchorRow[]>`(position asc) · `addAnchor(db, kind, entityId)` · `moveAnchorEntity(db, kind, fromId, toId): Promise<"moved"|"dropped"|"none">`("moved"는 같은 행의 entity_id만 바꾸고 id·position을 보존하며 def를 비운다) · `dropAnchorEntity(db, kind, entityId): Promise<boolean>` · `setTaskAnchorDef(db, id, vector, model)`(m27 — `def_vector`·`def_model` 쓰기 입구. 반환값은 쓰지 않는다). 모두 첫 인자로 드리즐 트랜잭션 핸들(`tx`)을 받는다. 안쪽 `transaction`은 savepoint로 내려간다(apply.ts 머리 주석의 PGlite 실측).
- Produces: `anchorMark(move): { anchor?: true; anchorTo?: true }`(`src/curate/apply.ts` — 원장 표지 계산 한 벌, proposals.ts가 import) · `taskEmbeddingText(t: { name: string; description: string | null }): string` · `refreshTaskAnchorDefs(db, deps: { embed; model; shouldStop? }): Promise<number>`(`src/curate/embed.ts`).
- 원장 형상(R8 확장): merge applied `before = { fromName, fromSlug, toName, anchor?: true, anchorTo?: true }`. 두 키는 **앵커였을 때만** 붙는다. 앵커가 아니었으면 기존 R8 형상과 바이트가 같다(`tests/curate/apply.test.ts`의 `toEqual`은 그대로). discard 또는 split(→discarded) applied `before = { name, aliases, status, anchor?: true }`.

**결정 기록:**
- R20: 앵커 이전은 `mergeMethod`가 **성공한 직후, 같은 트랜잭션** 안에서 한다. 트랜잭션 콜백의 실패 갈래는 throw가 아니라 `return { ok: false }`라서 **커밋된다**. 이전을 병합 앞에 두면 `merge_failed` 회차에 병합 없이 앵커만 to로 옮겨진다.
- R20: `src/curate/proposals.ts`(사람이 제안을 적용하는 경로)도 고친다. discard는 apply.ts에서 **언제나 제안**(K3)이라 실제 폐기는 `applyProposal`에서만 일어나고, 강등된 merge도 사람이 거기서 적용한다.
- `mergeMethod`(원자 기계)는 앵커를 모른다. 원장 표지가 이전 결과를 알아야 하고, 트리거는 apply(자동)와 proposals(사람 적용) 둘뿐이다. 표지 계산은 `anchorMark` 한 벌이다(R11 규율 — 두 경로가 서로 다른 사본을 쓰면 되돌리기가 경로마다 갈린다).
- 되돌리기: 표지가 `anchor`만이면 `moveAnchorEntity(to→from)`로 같은 행을 되돌린다. 사람이 그 사이 내렸으면 "none"이라 아무 일도 하지 않는다. `anchor+anchorTo`면 to 행은 두고 `addAnchor(from)`로 from만 새로 올린다. to 행을 from으로 옮기면 병합 전부터 있던 to 앵커가 사라지기 때문이다. 그 사이 6개가 찼으면 `limit`이 나고 조용히 건너뛴다(되돌리기 자체는 성공). 새로 올린 from은 끝 position에 붙는다. 원래 position은 원장에 없으므로 색이 바뀔 수 있다.
- discard 되돌리기는 기존대로 불가다(`UNSUPPORTED_ACTION_ERROR`). 표지는 "앵커였다"는 기록일 뿐이다(스펙 §2).
- split이 원 개념을 `discarded`로 내리는 갈래(링크 0)도 앵커를 내린다. discarded 개념은 `addAnchor`가 받지 않는 상태라, 행을 남기면 로더가 재료 없는 앵커를 영구히 그린다.
- 태스크 정의 임베딩 대상 = `kind='task'` ∧ (`def_vector is null` ∨ `def_model ≠ 회차 모델`). T3 로더가 `def_model = embedModelName()`일 때만 def를 쓰므로(R12), 모델이 바뀐 회차에 다시 채워야 def가 살아난다. `refreshMethodEmbedding`(embed.ts 74~77행)과 같은 이유다. 텍스트는 `embeddingTextFor({ name, description, definition: null })`이다(이름 + CWC description · 설명이 공백이면 이름만).
- `anchors` 쓰기는 store 한 입구다(m27). embed.ts는 `listAnchors`로 읽고 `setTaskAnchorDef`로 쓴다. 표를 직접 update하지 않는다.

---

- [ ] **Step 0: T1·T3 전제 확인(없으면 멈추고 보고)**

```bash
grep -n "export const anchors\|def_vector\|def_model\|export type AnchorRow" src/db/schema.ts
grep -n "export async function listAnchors\|export async function addAnchor\|export async function moveAnchorEntity\|export async function dropAnchorEntity\|export async function setTaskAnchorDef" src/anchors/store.ts
```
Expected: 표, 두 컬럼, `AnchorRow`가 보인다. store 함수 다섯 개가 보인다.

- [ ] **Step 1: 연동 실패 테스트 작성** — `tests/curate/anchor-link.test.ts`

```ts
/**
 * 큐레이터 ↔ 앵커 연동(앵커 묶음 A10 · 스펙 §2 "큐레이터 연동") — PGlite 왕복.
 *
 * 잡는 계약: ① 병합이 앵커 개념을 삼키면 anchors 행이 to로 **같은 행째** 따라간다 ② to도 이미 앵커면
 * from 행만 빠진다(6 상한 유지) ③ 병합이 거절되면 앵커는 무접촉 ④ 원장 before의 표지(anchor·anchorTo)가
 * 그 두 경우를 가른다 ⑤ 되돌리기가 표지대로 되감는다(to 앵커를 빼앗지 않고, 6개가 찼으면 건너뛴다)
 * ⑥ 사람이 누른 제안 적용(merge·discard)도 같은 규칙이다.
 */
import { describe, it, expect } from "vitest";
import { asc, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { createTestDb, type TestDb } from "../helpers/db";
import { anchors, methodRevisions, methods } from "@/db/schema";
import { applyCurateDecision } from "@/curate/apply";
import { applyProposal } from "@/curate/proposals";
import { revertMethodRevision } from "@/curate/revert";
import type { CurateDecision } from "@/curate/parse";

const decision = (over: Partial<CurateDecision>): CurateDecision =>
  ({ merge: [], rename: [], split: [], discard: [], ...over });
async function seedMethod(db: TestDb, slug: string) {
  // origin 'auto' — 둘 다 cwc면 cwc_pair 강등이라 자동 적용 경로를 못 탄다(apply.ts 머리주석).
  const [m] = await db.insert(methods).values({ slug, name: slug.toUpperCase(), origin: "auto" }).returning();
  return m;
}
const anchorRows = (db: TestDb) => db.select().from(anchors).orderBy(asc(anchors.position));
const onlyRevision = async (db: TestDb) => (await db.select().from(methodRevisions))[0];

describe("applyCurateDecision merge — 앵커 이전", () => {
  it("from이 앵커면 같은 행이 to로 따라간다 · 원장 before에 anchor 표지", async () => {
    const db = await createTestDb();
    const from = await seedMethod(db, "mla");
    const to = await seedMethod(db, "multi-latent-attention");
    const [a] = await db.insert(anchors).values({ kind: "method", entityId: from.id, position: 0 }).returning();

    const report = await applyCurateDecision(db, decision({ merge: [{ from: from.id, to: to.id, reason: "약어" }] }));
    expect(report.merged).toBe(1);
    expect((await anchorRows(db)).map((r) => [r.id, r.kind, r.entityId])).toEqual([[a.id, "method", to.id]]);
    expect((await onlyRevision(db)).before).toEqual({
      fromName: "MLA", fromSlug: "mla", toName: "MULTI-LATENT-ATTENTION", anchor: true,
    });
  });

  it("to도 앵커면 from 행만 빠진다 · 표지 anchor+anchorTo", async () => {
    const db = await createTestDb();
    const from = await seedMethod(db, "cot");
    const to = await seedMethod(db, "chain-of-thought");
    await db.insert(anchors).values([
      { kind: "method", entityId: from.id, position: 0 },
      { kind: "method", entityId: to.id, position: 1 },
    ]);
    await applyCurateDecision(db, decision({ merge: [{ from: from.id, to: to.id, reason: "같은 것" }] }));
    expect((await anchorRows(db)).map((r) => [r.entityId, r.position])).toEqual([[to.id, 0]]); // 뒤 position 당김(T3 compact)
    expect((await onlyRevision(db)).before).toMatchObject({ anchor: true, anchorTo: true });
  });

  it("병합이 거절되면(to가 merged) 앵커는 무접촉 · 원장 없음", async () => {
    const db = await createTestDb();
    const from = await seedMethod(db, "a");
    const dead = await seedMethod(db, "d");
    await db.update(methods).set({ status: "merged" }).where(eq(methods.id, dead.id));
    await db.insert(anchors).values({ kind: "method", entityId: from.id, position: 0 });
    const report = await applyCurateDecision(db, decision({ merge: [{ from: from.id, to: dead.id, reason: "r" }] }));
    expect(report.skipped[0].why).toMatch(/^merge_failed:/);
    expect((await anchorRows(db)).map((r) => r.entityId)).toEqual([from.id]);
    expect(await db.select().from(methodRevisions)).toHaveLength(0);
  });
});

describe("revertMethodRevision — 앵커도 되감는다", () => {
  it("anchor 표지: to로 갔던 행이 from으로 돌아온다(같은 행)", async () => {
    const db = await createTestDb();
    const from = await seedMethod(db, "mla");
    const to = await seedMethod(db, "mla-full");
    const [a] = await db.insert(anchors).values({ kind: "method", entityId: from.id, position: 0 }).returning();
    await applyCurateDecision(db, decision({ merge: [{ from: from.id, to: to.id, reason: "r" }] }));

    expect(await revertMethodRevision(db, (await onlyRevision(db)).id)).toEqual({ ok: true });
    expect((await anchorRows(db)).map((r) => [r.id, r.entityId])).toEqual([[a.id, from.id]]);
  });

  it("anchor+anchorTo 표지: to 앵커는 그대로, from을 다시 올린다", async () => {
    const db = await createTestDb();
    const from = await seedMethod(db, "cot");
    const to = await seedMethod(db, "chain-of-thought");
    await db.insert(anchors).values([
      { kind: "method", entityId: from.id, position: 0 },
      { kind: "method", entityId: to.id, position: 1 },
    ]);
    await applyCurateDecision(db, decision({ merge: [{ from: from.id, to: to.id, reason: "r" }] }));
    expect(await revertMethodRevision(db, (await onlyRevision(db)).id)).toEqual({ ok: true });
    expect((await anchorRows(db)).map((r) => r.entityId)).toEqual([to.id, from.id]); // from은 끝 position
  });

  it("그 사이 6개가 찼으면 from을 올리지 않는다 — 되돌리기는 성공(상한은 되돌리기도 넘지 않는다)", async () => {
    const db = await createTestDb();
    const from = await seedMethod(db, "cot");
    const to = await seedMethod(db, "chain-of-thought");
    await db.insert(anchors).values([
      { kind: "method", entityId: from.id, position: 0 },
      { kind: "method", entityId: to.id, position: 1 },
      ...[2, 3, 4, 5].map((position) => ({ kind: "task" as const, entityId: randomUUID(), position })),
    ]);
    await applyCurateDecision(db, decision({ merge: [{ from: from.id, to: to.id, reason: "r" }] }));
    // 병합 뒤 5행(0..4) — 사람이 빈자리를 채웠다
    await db.insert(anchors).values({ kind: "task", entityId: randomUUID(), position: 5 });
    expect(await revertMethodRevision(db, (await onlyRevision(db)).id)).toEqual({ ok: true });
    const rows = await anchorRows(db);
    expect(rows).toHaveLength(6);
    expect(rows.map((r) => r.entityId)).not.toContain(from.id);
  });
});

describe("applyProposal — 사람이 누른 적용도 같은 규칙", () => {
  it("merge 제안 적용: 앵커 이전 + applied before 표지", async () => {
    const db = await createTestDb();
    const from = await seedMethod(db, "flashattn");
    const to = await seedMethod(db, "flash-attention");
    await db.insert(anchors).values({ kind: "method", entityId: from.id, position: 0 });
    const [rev] = await db.insert(methodRevisions).values({
      methodId: from.id, action: "merge", status: "proposed", actor: "llm",
      before: { fromName: "FLASHATTN", fromSlug: "flashattn", toName: "FLASH-ATTENTION" },
      after: { to: to.id, toName: "FLASH-ATTENTION" }, reason: "r", evidence: { guard: "user_touched" },
    }).returning();
    expect(await applyProposal(db, rev.id)).toEqual({ ok: true });
    expect((await anchorRows(db)).map((r) => r.entityId)).toEqual([to.id]);
    expect((await onlyRevision(db)).before).toMatchObject({ anchor: true });
  });

  it("discard 제안 적용: 앵커 행 삭제 + before.anchor 표지", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "noise");
    await db.insert(anchors).values({ kind: "method", entityId: m.id, position: 0 });
    const [rev] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "discard", status: "proposed", actor: "llm", after: {}, reason: "논문 이름", evidence: {},
    }).returning();
    expect(await applyProposal(db, rev.id)).toEqual({ ok: true });
    expect(await anchorRows(db)).toHaveLength(0);
    expect((await onlyRevision(db)).before).toEqual({ name: "NOISE", aliases: [], status: "active", anchor: true });
  });
});
```

- [ ] **Step 2: 실패 확인**

```bash
npx vitest run tests/curate/anchor-link.test.ts
```
Expected: FAIL. 앵커 행이 from에 남아 있고(이전 코드 없음) before에 `anchor` 키가 없다. 거절 갈래 it 1개만 PASS한다.

- [ ] **Step 3: `src/curate/apply.ts` — 표지 계산 + 자동 병합 이전**

머리 import의 `import { mergeMethod } from "@/notes/merge-method";` 다음 줄에 추가한다.

```ts
import { moveAnchorEntity } from "@/anchors/store";
```

원장 형상 주석 55행 `//   merge applied/proposed  before={fromName, fromSlug, toName} · after={to, toName}` 바로 아래에 두 줄을 추가한다.

```ts
//     └ applied면 앵커 표지가 붙을 수 있다: anchor(from이 앵커였다) · anchorTo(to도 앵커라 from 행이 빠졌다).
//       앵커가 아니었으면 키 자체가 없다(구 형상과 동일). 되돌리기(revert.ts ⑤)가 이 둘로 갈래를 고른다.
```

`renameAliases` 함수 끝(147행 `}`) 다음에 신설한다.

```ts

/**
 * 병합이 앵커에 한 일(`moveAnchorEntity` 결과) → 원장 before 표지(앵커 묶음 A10). **계산은 한 벌**이다 —
 * 자동 경로(아래)와 사람 적용 경로(proposals.ts `applyProposal`)가 함께 쓴다(R11 규율: 사본이 갈리면 되돌리기가
 * 병합 경로마다 달라진다). 앵커가 아니었으면 빈 객체라 before가 구 R8 형상 그대로다.
 */
export function anchorMark(move: "moved" | "dropped" | "none"): { anchor?: true; anchorTo?: true } {
  if (move === "moved") return { anchor: true };
  if (move === "dropped") return { anchor: true, anchorTo: true };
  return {};
}
```

merge 트랜잭션(226~229행)에서 아래 네 줄을 찾는다.

```ts
      const res = await mergeMethod(tx, m.from, m.to);
      if (!res.ok) return { ok: false as const, error: res.error };
      await tx.insert(methodRevisions).values({
        methodId: m.from, action: "merge", status: "applied", actor: "llm",
        before: { fromName: from.name, fromSlug: from.slug, toName: to.name },
```
다음으로 바꾼다. 뒤의 `after`·`reason`·`evidence` 줄은 그대로 둔다. `before:` 줄은 강등 갈래(212행)에도 같은 문자열이 있으므로, Edit old_string에 위 다섯 줄 전체를 넣어 유일하게 만든다.

```ts
      const res = await mergeMethod(tx, m.from, m.to);
      if (!res.ok) return { ok: false as const, error: res.error };
      // 앵커 이전(A10 · R20)은 병합 **성공 직후**다 — 위 실패 갈래는 throw가 아니라 return이라 트랜잭션이 커밋된다.
      // 앞에 두면 merge_failed 회차에 병합 없이 앵커만 to로 옮겨진다.
      const anchorMove = await moveAnchorEntity(tx, "method", m.from, m.to);
      await tx.insert(methodRevisions).values({
        methodId: m.from, action: "merge", status: "applied", actor: "llm",
        before: { fromName: from.name, fromSlug: from.slug, toName: to.name, ...anchorMark(anchorMove) },
```

- [ ] **Step 4: `src/curate/proposals.ts` — 사람 적용 경로**

머리 주석 25행 `*   · discard → 링크 전량 삭제 + status 'discarded'.` 아래에 추가한다.

```ts
 *   · 앵커(앵커 묶음 A10): merge는 병합 성공 직후 `moveAnchorEntity`로 앵커 행을 to로 옮기고 before에 `anchorMark`
 *     표지(apply.ts 한 벌) · discard와 링크 0이 된 split은 `dropAnchorEntity`로 행을 내리고 before에 `anchor: true`
 *     (되돌리기 불가 — 기록만).
```

38행 `import { collectMergeEvidence, renameAliases } from "./apply"; // R11·m2 — …`를 교체한다.

```ts
import { anchorMark, collectMergeEvidence, renameAliases } from "./apply"; // R11·m2·A10 — 계산은 apply.ts 한 벌, 여기선 부르기만 한다
import { dropAnchorEntity, moveAnchorEntity } from "@/anchors/store";
```

merge 갈래(186~187행)의 아래 두 줄을 찾는다.

```ts
      const merged = await mergeMethod(tx, row.methodId, to);
      if (!merged.ok) return { ok: false, status: 409, error: MERGE_TARGET_INVALID };
```
다음으로 바꾼다.

```ts
      const merged = await mergeMethod(tx, row.methodId, to);
      if (!merged.ok) return { ok: false, status: 409, error: MERGE_TARGET_INVALID };
      const anchorMove = await moveAnchorEntity(tx, "method", row.methodId, to); // 병합 성공 직후(apply.ts와 같은 순서 규칙 — R20)
```

이어지는 원장 update의 `before: { fromName: target.name, fromSlug: target.slug, toName: toRow.name },`를 교체한다.

```ts
          before: { fromName: target.name, fromSlug: target.slug, toName: toRow.name, ...anchorMark(anchorMove) },
```

206행 `    if (row.action === "rename") {` 바로 위에 한 줄을 넣는다.

```ts
    let droppedAnchor = false; // discard·링크 0 split이 앵커를 내렸는가 → before.anchor 표지
```

split 갈래 247~249행을 찾는다.

```ts
        // 흡수처가 없으니 merged가 아니라 discarded다(§3.2 — 카탈로그에서 내린다).
        await tx.update(methods).set({ status: "discarded" }).where(eq(methods.id, row.methodId));
      }
```
다음으로 바꾼다.

```ts
        // 흡수처가 없으니 merged가 아니라 discarded다(§3.2 — 카탈로그에서 내린다).
        await tx.update(methods).set({ status: "discarded" }).where(eq(methods.id, row.methodId));
        droppedAnchor = await dropAnchorEntity(tx, "method", row.methodId); // discarded 개념은 앵커일 수 없다
      }
```

discard 갈래 251~253행을 찾는다.

```ts
      await tx.delete(paperMethods).where(eq(paperMethods.methodId, row.methodId));
      await tx.update(methods).set({ status: "discarded" }).where(eq(methods.id, row.methodId));
    }
```
다음으로 바꾼다.

```ts
      await tx.delete(paperMethods).where(eq(paperMethods.methodId, row.methodId));
      await tx.update(methods).set({ status: "discarded" }).where(eq(methods.id, row.methodId));
      droppedAnchor = await dropAnchorEntity(tx, "method", row.methodId);
    }
```

마지막 원장 굳히기의 `      .set({ status: "applied", actor: "user", before })`를 교체한다.

```ts
      .set({ status: "applied", actor: "user", before: droppedAnchor ? { ...before, anchor: true } : before })
```

- [ ] **Step 5: `src/curate/revert.ts` — 앵커 되감기**

머리 주석 12행 `*   · 이력(entity_revisions)은 **옮기지 않는다**(이관된 채 둔다) — 스펙 §3.3. 인과는 되쓰지 않는다.` 아래에 추가한다.

```ts
 *   · 앵커(앵커 묶음 A10): 원장 before의 표지대로 — anchor면 to로 갔던 앵커 행을 from으로 되돌리고(같은 행),
 *     anchor+anchorTo면 to 행은 두고 from을 addAnchor로 다시 올린다(상한 6이 차 있으면 건너뛴다).
```

26행 `import { isUuid } from "@/app/api/authors/[id]/author-identity";` 다음 줄에 추가한다.

```ts
import { addAnchor, moveAnchorEntity } from "@/anchors/store";
```

④(163행) `      await tx.update(methods).set({ status: "active", mergedIntoId: null }).where(eq(methods.id, fromId));` 바로 뒤에 추가한다.

```ts

      // ⑤ 앵커 되돌리기 — 원장 before 표지가 병합 때 일어난 일을 말한다(apply.ts anchorMark).
      //   anchor만: from 앵커 행이 to로 옮겨졌다 → 그 행을 from으로. 사람이 그 사이 내렸으면 "none"(무동작 —
      //     되돌리기가 사람의 내림을 되살리지 않는다, ① 링크 규율과 같다).
      //   anchor+anchorTo: to가 원래 앵커라 from 행이 지워졌다 → to 행을 옮기면 병합 전부터 있던 to 앵커를
      //     빼앗으므로 from만 새로 올린다. addAnchor가 상한·중복·active를 본다 — ④ 뒤에 두는 이유(from이 방금
      //     active가 됐다). limit이면 조용히 건너뛴다: 상한은 API 규칙이고 되돌리기도 그 밖으로 나가지 않는다.
      const mark = (row.before ?? {}) as { anchor?: unknown; anchorTo?: unknown };
      if (mark.anchor === true) {
        if (mark.anchorTo === true) await addAnchor(tx, "method", fromId);
        else await moveAnchorEntity(tx, "method", toId, fromId);
      }
```

- [ ] **Step 6: 통과 확인**

```bash
npx vitest run tests/curate/anchor-link.test.ts tests/curate/apply.test.ts tests/curate/proposals.test.ts tests/curate/revert.test.ts
npx tsc --noEmit
```
Expected: 전부 PASS(anchor-link 8 · 기존 세 파일은 앵커 행이 없으므로 before가 구 형상 그대로다). tsc 출력 없음(`.next/types` 낡은 2줄은 무시).

- [ ] **Step 7: 커밋 #1**

`.superpowers/sdd/2026-09-24-anchor-bundle/cm-T4-1.txt`(Write 도구 — BOM 없음):

```
feat(curate): 큐레이터 병합·폐기가 앵커를 따라 옮기고 되돌리기도 앵커를 되감는다(A10)

병합이 앵커 개념을 삼키면 anchors 행이 to로 따라가고(to도 앵커면 from 행만 빠짐), 원장 before에
anchor·anchorTo 표지를 남겨 되돌리기가 재계산 없이 갈래를 고른다. 이전 시점은 mergeMethod 성공 직후,
같은 트랜잭션이다 — 실패 갈래가 return이라 커밋되므로 앞에 두면 병합 없이 앵커만 옮겨진다. 사람이
누르는 제안 적용(proposals.ts)도 같은 규칙이고, discard·링크 0 split은 앵커를 내린다. 표지 계산은
apply.ts anchorMark 한 벌(자동·사람 적용 공용).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/curate/apply.ts src/curate/proposals.ts src/curate/revert.ts tests/curate/anchor-link.test.ts
git commit -F .superpowers/sdd/2026-09-24-anchor-bundle/cm-T4-1.txt
```

- [ ] **Step 8: 태스크 정의 임베딩 실패 테스트**

`tests/curate/embed.test.ts` 머리 import 4~5행을 교체한다.

```ts
import { anchors, entitySections, methodEmbeddings, methods, tasks } from "@/db/schema";
import { cosine, embeddingTextFor, refreshMethodEmbedding, refreshTaskAnchorDefs, taskEmbeddingText } from "@/curate/embed";
```

파일 끝에 추가한다.

```ts
describe("태스크 앵커 정의 임베딩(앵커 묶음 §2)", () => {
  const MODEL = "mxbai-embed-large";

  it("taskEmbeddingText = embeddingTextFor(정의 절 없이) — 이름 + CWC description, 공백 설명이면 이름만", () => {
    expect(taskEmbeddingText({ name: "Reasoning", description: "다단계 추론" })).toBe("Reasoning\n\n다단계 추론");
    expect(taskEmbeddingText({ name: "Agents", description: "  " })).toBe("Agents");
  });

  it("빈 def·다른 모델만 다시 임베딩 · 개념 앵커·사라진 태스크는 건너뛴다", async () => {
    const db = await createTestDb();
    const [t1] = await db.insert(tasks).values({ name: "Reasoning", slug: "reasoning", description: "다단계 추론" }).returning();
    const [t2] = await db.insert(tasks).values({ name: "Agents", slug: "agents", description: null }).returning();
    const [t3] = await db.insert(tasks).values({ name: "Image generation", slug: "image-generation", description: null }).returning();
    await db.insert(anchors).values([
      { kind: "task", entityId: t1.id, position: 0 },                                               // 빈 def
      { kind: "task", entityId: t2.id, position: 1, defVector: [9, 9, 9], defModel: "old-model" },  // 모델 바뀜
      { kind: "task", entityId: t3.id, position: 2, defVector: [7, 7, 7], defModel: MODEL },        // 최신
      { kind: "task", entityId: "00000000-0000-4000-8000-00000000dead", position: 3 },              // 태스크 없음(FK 없음 — R1)
      { kind: "method", entityId: "00000000-0000-4000-8000-00000000beef", position: 4 },            // 개념은 method_embeddings
    ]);
    const embed = vi.fn(async (_t: string) => [0, 1, 0]);
    expect(await refreshTaskAnchorDefs(db, { embed, model: MODEL })).toBe(2);
    expect(embed.mock.calls.map((c) => c[0])).toEqual(["Reasoning\n\n다단계 추론", "Agents"]);
    const byEntity = new Map((await db.select().from(anchors)).map((r) => [r.entityId, r]));
    expect(byEntity.get(t1.id)).toMatchObject({ defVector: [0, 1, 0], defModel: MODEL });
    expect(byEntity.get(t2.id)).toMatchObject({ defVector: [0, 1, 0], defModel: MODEL });
    expect(byEntity.get(t3.id)).toMatchObject({ defVector: [7, 7, 7], defModel: MODEL });
    expect(byEntity.get("00000000-0000-4000-8000-00000000beef")).toMatchObject({ defVector: null, defModel: null });
  });

  it("빈 벡터는 저장하지 않고 던진다 · 종료 요청이면 멈춘다", async () => {
    const db = await createTestDb();
    const [t] = await db.insert(tasks).values({ name: "Agents", slug: "agents" }).returning();
    await db.insert(anchors).values({ kind: "task", entityId: t.id, position: 0 });
    await expect(refreshTaskAnchorDefs(db, { embed: async () => [], model: MODEL })).rejects.toThrow("빈 임베딩");
    expect((await db.select().from(anchors))[0].defVector).toBeNull();
    const embed = vi.fn(async (_t: string) => [1]);
    expect(await refreshTaskAnchorDefs(db, { embed, model: MODEL, shouldStop: () => true })).toBe(0);
    expect(embed).not.toHaveBeenCalled();
  });
});
```

`tests/curate/run.test.ts` 머리를 보강한다. `import { describe, it, expect, vi, beforeEach } from "vitest";` 다음 줄에 첫 블록 두 줄을 넣고, 10행 schema import를 둘째 블록으로 바꾼다.

```ts
import { asc } from "drizzle-orm";
import { embedModelName } from "@/embeddings/model";
```
```ts
import { anchors, curatePairVerdicts, jobRuns, methods, methodEmbeddings, tasks } from "@/db/schema";
```

파일 끝에 추가한다.

```ts
describe("runCurate ① — 태스크 앵커 정의 임베딩(앵커 묶음 §2)", () => {
  it("개념 최신화 뒤 빈 def의 태스크 앵커를 채운다 — def_model은 회차 모델 · 다음 회차는 부르지 않는다", async () => {
    const db = await createTestDb();
    const [t] = await db.insert(tasks).values({ name: "Reasoning", slug: "reasoning", description: "다단계 추론" }).returning();
    await db.insert(methods).values({ id: mid(9), name: "CoT", slug: "cot" });
    await db.insert(anchors).values([
      { kind: "task", entityId: t.id, position: 0 },
      { kind: "method", entityId: mid(9), position: 1 },
    ]);
    const d = deps();
    await runCurate(db, d);
    expect(d.embed.mock.calls.map((c) => c[0])).toEqual(["CoT", "Reasoning\n\n다단계 추론"]); // 개념 먼저, 태스크 앵커 뒤
    const rows = await db.select().from(anchors).orderBy(asc(anchors.position));
    expect(rows[0]).toMatchObject({ defVector: [1, 0, 0], defModel: embedModelName() });
    expect(rows[1].defVector).toBeNull();

    const d2 = deps();
    await runCurate(db, d2);
    expect(d2.embed).not.toHaveBeenCalled();
  });
});
```

```bash
npx vitest run tests/curate/embed.test.ts tests/curate/run.test.ts
```
Expected: FAIL. `refreshTaskAnchorDefs`·`taskEmbeddingText` export가 없다.

- [ ] **Step 9: 구현 — `src/curate/embed.ts`·`src/curate/run.ts`·merge-method 주석**

`src/curate/embed.ts` import 15~16행을 교체한다.

```ts
import { and, eq, inArray, ne } from "drizzle-orm";
import { methodEmbeddings, methods, tasks } from "@/db/schema";
// anchors 표는 저장소 한 입구로만 읽고 쓴다(앵커 묶음 — store.ts 머리 계약).
import { listAnchors, setTaskAnchorDef } from "@/anchors/store";
```

`embeddingTextFor`(37행 닫는 `}`) 다음에 신설한다.

```ts

/**
 * 태스크 앵커의 정의 임베딩 입력(앵커 묶음 §2) — 개념의 `embeddingTextFor`와 **같은 규칙**(이름 + 본문,
 * 공백 본문은 없는 것으로)이고 정의 절 자리만 비운다: 스펙이 정한 재료가 이름 + CWC description이다.
 * 한 벌을 그대로 부르는 이유는 두 임베딩이 같은 텍스트 문법이어야 개념 앵커·태스크 앵커의 중심이 같은
 * 척도에서 비교되기 때문이다.
 */
export function taskEmbeddingText(t: { name: string; description: string | null }): string {
  return embeddingTextFor({ name: t.name, description: t.description, definition: null });
}

/**
 * 태스크 앵커의 `def_vector`를 채운다 — 대상은 kind='task' ∧ (def 없음 ∨ def_model이 회차 모델과 다름).
 * 웹(앵커 지정 API)은 Ollama를 부르지 않으므로 지정 시점엔 null이고, 그 사이 로더의 중심은 링크 합뿐이다
 * (스펙 §1 A'≈C). 모델 조건은 로더가 def_model = 현재 모델일 때만 def를 쓰기 때문이다(R12 — `refreshMethodEmbedding`의
 * 해시∧모델 조건과 같은 이유). 태스크 행이 없는 앵커(FK 없음 — 판정 R1)는 건너뛴다(로더가 noMaterial로 그린다).
 * 읽기는 listAnchors, 쓰기는 setTaskAnchorDef — anchors 표를 여기서 직접 만지지 않는다. 반환 = 갱신한 행 수.
 * 개념 앵커는 대상이 아니다(method_embeddings — 위 ① 루프가 갱신한다).
 */
export async function refreshTaskAnchorDefs(
  db: Db,
  deps: { embed: (t: string) => Promise<number[]>; model: string; shouldStop?: () => boolean },
): Promise<number> {
  const rows = (await listAnchors(db)).filter((r) => r.kind === "task"); // position asc
  if (rows.length === 0) return 0;
  const taskRows = await db.select({ id: tasks.id, name: tasks.name, description: tasks.description })
    .from(tasks).where(inArray(tasks.id, rows.map((r) => r.entityId)));
  const taskById = new Map(taskRows.map((t) => [t.id, t]));
  let updated = 0;
  for (const r of rows) {
    if (deps.shouldStop?.()) break; // 남은 행은 다음 회차가 잇는다(① 루프와 같은 규율)
    const t = taskById.get(r.entityId);
    if (!t) continue;
    if (r.defVector != null && r.defModel === deps.model) continue;
    const vector = await deps.embed(taskEmbeddingText(t));
    // 빈 벡터는 저장하지 않는다 — refreshMethodEmbedding의 같은 가드(영벡터는 조용히 "재료 있음"이 된다).
    if (vector.length === 0) throw new Error(`빈 임베딩 응답(task anchor ${r.id})`);
    await setTaskAnchorDef(db, r.id, vector, deps.model);
    updated++;
  }
  return updated;
}
```

`src/curate/run.ts`:
- 머리 주석 2행 ` * 큐레이터 한 회차(개념 층 설계 §3.1·§3.2) — 임베딩 최신화 → 규칙 후보 → **묶음별** LLM 판정 → 적용.` 다음 줄에 ` * ①에는 태스크 앵커의 정의 임베딩(앵커 묶음 §2)도 함께 든다 — 웹이 Ollama를 못 부르는 자리를 러너가 채운다.`를 추가한다.
- 18행 `import { refreshMethodEmbedding } from "./embed";` → `import { refreshMethodEmbedding, refreshTaskAnchorDefs } from "./embed";`
- 105행(① 루프의 닫는 `}`) 다음에 추가한다.

```ts
  // ①' 태스크 앵커의 정의 임베딩(앵커 묶음 §2) — 대상은 def 없음·모델 다름뿐이라 보통 0회 호출이다.
  //    개념 앵커는 위 루프가 갱신한 method_embeddings를 로더가 그대로 읽으므로 여기 대상이 아니다.
  //    종료 요청이 이미 왔으면 건너뛴다(① 루프가 멈춘 회차에 새 스윕을 시작하지 않는다).
  if (!deps.shouldStop?.()) await refreshTaskAnchorDefs(db, { embed: deps.embed, model, shouldStop: deps.shouldStop });
```

`src/notes/merge-method.ts` 25행을 교체한다.
기존: `// Area executeMerge(taskAreaMap 재지정) 동형. 트리거(큐레이터 merge 판정 src/curate/apply · 수동)는 별도 — 여긴 원자 기계만.`

```ts
// 트리거(큐레이터 merge 판정 src/curate/apply · 사람 적용 src/curate/proposals)는 별도 — 여긴 원자 기계만.
// 앵커 행 이전(anchors.entity_id — 앵커 묶음 A10)도 트리거 층이 병합 성공 직후 같은 트랜잭션에서 한다:
// 원장 표지가 이전 결과를 알아야 하기 때문이다(apply.ts anchorMark). 이 파일은 앵커를 모른다.
```

- [ ] **Step 10: 통과·전량·커밋 #2**

```bash
npx vitest run tests/curate
npx vitest run --maxWorkers=4
npx tsc --noEmit
grep -n "taskAreaMap" src/notes/merge-method.ts
```
Expected: tests/curate 전부 PASS. 전량은 기준선 대비 **+12 it · +1 파일**(anchor-link 8 · embed 3 · run 1)이고 실패 0. tsc 출력 없음. grep 0줄.

`.superpowers/sdd/2026-09-24-anchor-bundle/cm-T4-2.txt`:

```
feat(curate): 큐레이션 ①이 태스크 앵커의 정의 임베딩을 채운다

웹(앵커 지정 API)은 Ollama를 부르지 않아 지정 시점 def_vector는 null이다 — 러너의 회차 ①이
def 없음·모델 다름인 태스크 앵커를 이름 + CWC description(embeddingTextFor 한 벌)으로 채운다.
읽기·쓰기는 저장소 입구(listAnchors·setTaskAnchorDef)만 거친다. merge-method 머리 주석의
은퇴 이름 언급을 앵커 이전의 자리(트리거 층)로 바꿨다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/curate/embed.ts src/curate/run.ts src/notes/merge-method.ts tests/curate/embed.test.ts tests/curate/run.test.ts
git commit -F .superpowers/sdd/2026-09-24-anchor-bundle/cm-T4-2.txt
```


### Task 5: 엔티티 페이지 토글

**목표:** 개념(`/concepts/[slug]`)·태스크(`/tasks/[slug]`) 페이지 머리에 [앵커로 올리기]/[앵커에서 내리기] 토글을 둔다(A6 — 앵커는 엔티티를 보면서 고른다). 상태는 서버가 `listAnchors`로 계산해 props로 넘긴다. 클라 버튼은 POST 또는 DELETE를 보낸 뒤 `router.refresh()`만 한다(entity-refresh-button.tsx 관례). 앵커가 6개 차 있으면 버튼을 비활성으로 두고 "/graph 범례에서 하나 내리세요"를 보인다.

**Files:**
- Create: `src/app/anchor-ui.ts` — 순수 모듈(서버·클라 공용, R21): 토글 props 계산 · 표시 상태 · API 오류 문구 · 클라 API 래퍼(POST·DELETE). DB import 0. T7이 이 파일 끝에 범례용 순수 함수와 GET·PATCH 래퍼를 더한다.
- Create: `src/app/anchor-toggle.tsx` — `"use client"` 토글 컴포넌트
- Modify: `src/app/concepts/[slug]/page.tsx` — import(10행 뒤) · `Promise.all`(36~46행) · 백링크 `<p>`(50~52행)
- Modify: `src/app/tasks/[slug]/page.tsx` — import(14행 뒤) · `Promise.all`(39~44행) · 백링크 `<p>`(51~54행)
- Test (Create): `tests/home/anchor-ui.test.ts`(6 it) · `tests/home/anchor-toggle-render.test.tsx`(3 it)

**Interfaces:**
- Consumes(T1, `@/anchors/vocab` — 순수): `ANCHOR_MAX` · `type AnchorKind`.
- Consumes(T3): `listAnchors(db): Promise<AnchorRow[]>`(`@/anchors/store` — **서버 페이지에서만** 부른다) · API `POST /api/anchors {kind, entityId}` → 201 `{row}` | 400 `{error}` | 404 `{error:"not_found"}` | 409 `{error:"limit"|"duplicate"}` · `DELETE /api/anchors/[id]` → 204 | 404 `{error:"not_found"}`. 상태 조회 GET은 `/api/anchors`다(R10). 이 태스크는 GET을 쓰지 않고, T7 범례가 쓴다.
- Consumes(기존): `apiCall`·`type EntityApiResult`(`@/app/entity-refresh-client` — fetch 래퍼, DB 무의존. 204 빈 본문은 `res.json().catch(() => ({}))`로 ok 처리된다).
- Produces(`src/app/anchor-ui.ts`): `type AnchorToggleProps = { kind: AnchorKind; entityId: string; anchorId: string | null; full: boolean }`(골격 정본) · `anchorToggleProps(rows, kind, entityId): AnchorToggleProps` · `type AnchorToggleView = { action: "add" | "remove"; label: string; disabled: boolean; hint: string | null }` · `anchorToggleView(p): AnchorToggleView` · `ANCHOR_FULL_HINT: string` · `anchorErrorText(code: string): string` · `anchorAdd(kind, entityId)` · `anchorRemove(id)`. `src/app/anchor-toggle.tsx`: `AnchorToggle(props: AnchorToggleProps)`와 `export type { AnchorToggleProps }` 재수출(골격이 이 파일에서 그 이름을 찾는다). **T7 범례**가 `anchorErrorText`·`anchorAdd`·`anchorRemove`를 그대로 쓴다.

**결정 기록:**
- R21: 순수 계산은 `anchor-toggle.tsx`가 아니라 별도 `anchor-ui.ts`에 둔다. 서버 컴포넌트(페이지)가 `"use client"` 모듈의 함수를 부르면 클라 참조가 되어 서버에서 실행되지 않는다. props 계산은 서버가, 표시는 클라가 하되, 둘 다 같은 파일의 같은 규칙을 읽는다.
- 토글은 백링크 줄 오른쪽(페이지 머리)에 둔다. `ConceptWiki`(정적 렌더 테스트 경계 — tests/home/concept-blocks-render)의 props는 늘리지 않는다.
- "full"은 `rows.length >= ANCHOR_MAX`로 판정하고 숫자 6을 이 파일에 다시 적지 않는다. 이미 앵커인 엔티티는 full이어도 [내리기]가 살아 있다.
- 오류 문구는 API 코드(`limit`·`duplicate`·`not_found`·그 밖)를 사람 말로 바꾸는 한 벌(`anchorErrorText`)로 둔다. 서버와 화면 사이에 경쟁(다른 탭이 먼저 6개를 채움)이 있으면 활성 버튼도 409를 받을 수 있다.
- `tasks/[slug]/page.tsx`의 제목 줄(`detail.area` 색점·링크, 56~66행)은 T8이 `lens-queries.taskDetail`과 함께 앵커로 옮긴다. 이 태스크는 백링크 줄과 `Promise.all`만 바꿔 충돌 면을 줄인다.
- 토글에는 앵커의 색이나 편수를 싣지 않는다. 엔티티 페이지에 로더(`loadPaperAnchors`) 1회 비용을 얹지 않으려고 `listAnchors`(≤6행)만 부른다.

---

- [ ] **Step 0: 전제 확인(없으면 멈추고 보고)**

```bash
grep -n "ANCHOR_MAX\|export type AnchorKind" src/anchors/vocab.ts
grep -n "export async function listAnchors" src/anchors/store.ts
ls src/app/api/anchors/route.ts "src/app/api/anchors/[id]/route.ts"
```

- [ ] **Step 1: 순수층 실패 테스트** — `tests/home/anchor-ui.test.ts`

```ts
/**
 * 앵커 토글의 순수층(앵커 묶음 §3 엔티티 페이지 토글) — 서버가 props를 계산하고(listAnchors 행 → 상태 3),
 * 클라가 같은 규칙으로 라벨·비활성·안내를 고른다. 캔버스·fetch 없음.
 */
import { describe, it, expect } from "vitest";
import { ANCHOR_MAX } from "@/anchors/vocab";
import { ANCHOR_FULL_HINT, anchorErrorText, anchorToggleProps, anchorToggleView } from "@/app/anchor-ui";

const row = (i: number, kind: "method" | "task" = "task") =>
  ({ id: `a${i}`, kind, entityId: `e${i}` });

describe("anchorToggleProps — listAnchors 행 → 토글 상태", () => {
  it("이 엔티티의 앵커 행이 있으면 anchorId · kind까지 같아야 같은 앵커다(같은 uuid의 다른 kind는 남)", () => {
    const rows = [row(1, "method"), { id: "a2", kind: "task" as const, entityId: "e1" }];
    expect(anchorToggleProps(rows, "method", "e1")).toEqual({ kind: "method", entityId: "e1", anchorId: "a1", full: false });
    expect(anchorToggleProps(rows, "task", "e9")).toEqual({ kind: "task", entityId: "e9", anchorId: null, full: false });
  });
  it(`행이 ${ANCHOR_MAX}개면 full`, () => {
    const rows = Array.from({ length: ANCHOR_MAX }, (_, i) => row(i));
    expect(anchorToggleProps(rows, "task", "zz").full).toBe(true);
    expect(anchorToggleProps(rows.slice(1), "task", "zz").full).toBe(false);
  });
});

describe("anchorToggleView — 상태 3", () => {
  it("앵커 아님·여유 → 올리기(활성·안내 없음)", () => {
    expect(anchorToggleView({ kind: "task", entityId: "e", anchorId: null, full: false }))
      .toEqual({ action: "add", label: "앵커로 올리기", disabled: false, hint: null });
  });
  it("앵커임 → 내리기(full이어도 활성)", () => {
    expect(anchorToggleView({ kind: "method", entityId: "e", anchorId: "a1", full: true }))
      .toEqual({ action: "remove", label: "앵커에서 내리기", disabled: false, hint: null });
  });
  it("앵커 아님·full → 올리기 비활성 + /graph 안내", () => {
    const v = anchorToggleView({ kind: "task", entityId: "e", anchorId: null, full: true });
    expect(v).toEqual({ action: "add", label: "앵커로 올리기", disabled: true, hint: ANCHOR_FULL_HINT });
    expect(ANCHOR_FULL_HINT).toBe(`앵커 ${ANCHOR_MAX}개 — /graph 범례에서 하나 내리세요`);
  });
});

describe("anchorErrorText — API 코드 → 사람 말", () => {
  it("limit·duplicate·not_found는 고정 문구, 그 밖은 그대로", () => {
    expect(anchorErrorText("limit")).toBe(ANCHOR_FULL_HINT);
    expect(anchorErrorText("duplicate")).toBe("이미 앵커입니다");
    expect(anchorErrorText("not_found")).toBe("대상을 찾지 못했습니다 — 병합·폐기됐거나 이미 내려졌을 수 있습니다");
    expect(anchorErrorText("요청 실패 (HTTP 500)")).toBe("요청 실패 (HTTP 500)");
  });
});
```

- [ ] **Step 2: 실패 확인**

```bash
npx vitest run tests/home/anchor-ui.test.ts
```
Expected: FAIL. `@/app/anchor-ui` 모듈이 없다.

- [ ] **Step 3: `src/app/anchor-ui.ts` 구현**

```ts
/**
 * 앵커 관리 화면의 순수층(앵커 묶음 A6 · 스펙 §3 · 판정 R21) — 엔티티 페이지 토글(T5)과 /graph 범례(T7)가 같은
 * 규칙·문구·API 래퍼를 읽는 한 벌. **서버·클라 공용**이라 DB를 import하지 않는다: 페이지(서버)는 `listAnchors` 행을
 * 받아 `anchorToggleProps`로 상태를 만들고, 클라 버튼은 `anchorToggleView`로 라벨·비활성을 고른다. 이 계산을
 * "use client" 파일에 두지 않는 이유 — 서버 컴포넌트가 부르면 클라 참조가 되어 실행되지 않는다.
 *
 * 경로: POST /api/anchors · DELETE /api/anchors/[id](여기) · GET /api/anchors·PATCH /api/anchors/order(범례 — T7이
 * 이 파일 끝에 더한다. 상태 조회 경로는 `/api/anchors` 하나다 — R10).
 * 상한(ANCHOR_MAX)은 vocab 한 벌만 읽는다. 409 경쟁(다른 탭이 먼저 6개를 채움)이 있어 활성 버튼도 limit를
 * 받을 수 있다 — 문구는 anchorErrorText 한 곳에서 사람 말로 바꾼다.
 */
import { ANCHOR_MAX, type AnchorKind } from "@/anchors/vocab";
import { apiCall, type EntityApiResult } from "@/app/entity-refresh-client";

export type AnchorToggleProps = { kind: AnchorKind; entityId: string; anchorId: string | null; full: boolean };
export type AnchorToggleView = { action: "add" | "remove"; label: string; disabled: boolean; hint: string | null };

export const ANCHOR_FULL_HINT = `앵커 ${ANCHOR_MAX}개 — /graph 범례에서 하나 내리세요`;

/** 서버(페이지)가 부른다 — `listAnchors` 행(구조만 받는다: DB 타입 비의존)에서 이 엔티티의 토글 상태. */
export function anchorToggleProps(
  rows: readonly { id: string; kind: AnchorKind; entityId: string }[],
  kind: AnchorKind,
  entityId: string,
): AnchorToggleProps {
  const mine = rows.find((r) => r.kind === kind && r.entityId === entityId);
  return { kind, entityId, anchorId: mine?.id ?? null, full: rows.length >= ANCHOR_MAX };
}

/** 상태 3: 앵커임 → 내리기 · 앵커 아님·여유 → 올리기 · 앵커 아님·full → 올리기 비활성 + 안내. */
export function anchorToggleView(p: AnchorToggleProps): AnchorToggleView {
  if (p.anchorId != null) return { action: "remove", label: "앵커에서 내리기", disabled: false, hint: null };
  if (p.full) return { action: "add", label: "앵커로 올리기", disabled: true, hint: ANCHOR_FULL_HINT };
  return { action: "add", label: "앵커로 올리기", disabled: false, hint: null };
}

/** API 오류 코드(T3 라우트 본문 `error`) → 화면 문구. 어휘 밖(400 형식 문구·네트워크·HTTP 문구)은 그대로 보인다. */
export function anchorErrorText(code: string): string {
  if (code === "limit") return ANCHOR_FULL_HINT;
  if (code === "duplicate") return "이미 앵커입니다";
  if (code === "not_found") return "대상을 찾지 못했습니다 — 병합·폐기됐거나 이미 내려졌을 수 있습니다";
  return code;
}

/** POST /api/anchors — 201 {row} · 400 · 404 {error:"not_found"} · 409 {error:"limit"|"duplicate"}. */
export function anchorAdd(kind: AnchorKind, entityId: string): Promise<EntityApiResult<{ row: { id: string } }>> {
  return apiCall<{ row: { id: string } }>("/api/anchors", "POST", { kind, entityId });
}

/** DELETE /api/anchors/[id] — 204(빈 본문은 apiCall이 {}로 읽는다) · 404 {error:"not_found"}. */
export function anchorRemove(id: string): Promise<EntityApiResult<Record<string, never>>> {
  return apiCall<Record<string, never>>(`/api/anchors/${id}`, "DELETE");
}
```

```bash
npx vitest run tests/home/anchor-ui.test.ts
```
Expected: PASS(6).

- [ ] **Step 4: 토글 렌더 실패 테스트** — `tests/home/anchor-toggle-render.test.tsx`

```tsx
/**
 * AnchorToggle(클라 컴포넌트) 정적 렌더 — 상태 3의 버튼·비활성·안내(스펙 §3). useRouter 때문에 AppRouterContext
 * 스텁(author-refresh-button-render와 같은 기법). 클릭 없음 — fetch는 호출되지 않는다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { AnchorToggle, type AnchorToggleProps } from "@/app/anchor-toggle";
import { ANCHOR_FULL_HINT } from "@/app/anchor-ui";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (p: AnchorToggleProps) => renderToStaticMarkup(
  <AppRouterContext.Provider value={routerStub}><AnchorToggle {...p} /></AppRouterContext.Provider>,
);
const id = "00000000-0000-4000-8000-000000000001";

describe("AnchorToggle", () => {
  it("앵커 아님·여유 — 활성 [앵커로 올리기], 안내 없음", () => {
    const html = render({ kind: "task", entityId: id, anchorId: null, full: false });
    expect(html).toContain(">앵커로 올리기<");
    expect(html).not.toContain("disabled");
    expect(html).not.toContain(ANCHOR_FULL_HINT);
  });
  it("앵커임 — [앵커에서 내리기]", () => {
    const html = render({ kind: "method", entityId: id, anchorId: "a1", full: true });
    expect(html).toContain(">앵커에서 내리기<");
    expect(html).not.toContain("disabled");
  });
  it("앵커 아님·full — 비활성 + /graph 안내 링크", () => {
    const html = render({ kind: "task", entityId: id, anchorId: null, full: true });
    expect(html).toMatch(/<button[^>]*disabled/);
    expect(html).toContain(ANCHOR_FULL_HINT);
    expect(html).toContain('href="/graph"');
  });
});
```

```bash
npx vitest run tests/home/anchor-toggle-render.test.tsx
```
Expected: FAIL. `@/app/anchor-toggle`이 없다.

- [ ] **Step 5: `src/app/anchor-toggle.tsx` 구현**

```tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { anchorAdd, anchorErrorText, anchorRemove, anchorToggleView, type AnchorToggleProps } from "@/app/anchor-ui";

export type { AnchorToggleProps } from "@/app/anchor-ui";

// 엔티티 페이지 앵커 토글(앵커 묶음 A6 · 스펙 §3) — 상태는 서버(page → anchorToggleProps)가 계산하고 이 컴포넌트는
// 표시·버튼만 한다(entity-refresh-button.tsx 관례). 성공 시 router.refresh() — 페이지가 force-dynamic이라 listAnchors를
// 다시 읽어 버튼이 반대 상태로 선다. import는 순수 모듈(anchor-ui → vocab·entity-refresh-client)뿐이다(클라 번들 규율).
// full 안내의 /graph는 <a>(하드 네비) — 지도는 캔버스 페이지라 concept-header의 "지도에서" 링크와 같은 문법.
export function AnchorToggle(props: AnchorToggleProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const view = anchorToggleView(props);

  async function toggle() {
    if (busy || view.disabled) return;
    setBusy(true);
    setMsg(null);
    const r = props.anchorId != null ? await anchorRemove(props.anchorId) : await anchorAdd(props.kind, props.entityId);
    setBusy(false);
    if (!r.ok) { setMsg(anchorErrorText(r.error)); return; }
    router.refresh();
  }

  const btn: React.CSSProperties = {
    fontSize: 12, padding: "0.25rem 0.8rem", borderRadius: 999,
    border: `1px solid ${view.action === "remove" ? "var(--border)" : "var(--accent-teal)"}`,
    background: "var(--surface)", color: view.action === "remove" ? "var(--muted)" : "var(--accent-teal)",
    cursor: busy || view.disabled ? "default" : "pointer", opacity: view.disabled ? 0.5 : 1,
  };
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
      <button onClick={toggle} disabled={busy || view.disabled} data-anchor-action={view.action} style={btn}>{view.label}</button>
      {view.hint && (
        <span style={{ fontSize: 12, color: "var(--muted)" }}>
          {view.hint} · <a href="/graph" style={{ color: "var(--link)", textDecoration: "none" }}>/graph 열기</a>
        </span>
      )}
      {msg && <span style={{ fontSize: 12, color: "var(--accent-gold)" }}>{msg}</span>}
    </span>
  );
}
```

```bash
npx vitest run tests/home/anchor-toggle-render.test.tsx
```
Expected: PASS(3).

- [ ] **Step 6: 페이지 배선 — 개념**

`src/app/concepts/[slug]/page.tsx` 10행 `import { t } from "@/app/terms";` 다음에 추가한다.

```ts
import { listAnchors } from "@/anchors/store";
import { AnchorToggle } from "@/app/anchor-toggle";
import { anchorToggleProps } from "@/app/anchor-ui";
```

36행 `  const [cwcDescription, lineage, timeline, related, knownSlugs] = await Promise.all([`를 교체한다.

```ts
  const [cwcDescription, lineage, timeline, related, knownSlugs, anchorRows] = await Promise.all([
```

같은 `Promise.all`의 끝 두 줄 `    activeConceptSlugs(db),` / `  ]);`를 교체한다.

```ts
    activeConceptSlugs(db),
    // 앵커 토글 상태(앵커 묶음 §3) — ≤6행이라 페이지마다 읽는다(캐시 없음 — 토글 뒤 router.refresh가 곧 재조회).
    listAnchors(db),
  ]);
```

백링크 `<p>`(50~52행)를 교체한다.

```tsx
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", fontSize: 13, marginBottom: 12 }}>
        <Link href="/concepts" style={{ color: "var(--link)", textDecoration: "none" }}>← {t("concepts")}</Link>
        <AnchorToggle {...anchorToggleProps(anchorRows, "method", detail.methodId)} />
      </div>
```

- [ ] **Step 7: 페이지 배선 — 태스크**

`src/app/tasks/[slug]/page.tsx` 14행 `import { EntitySectionsView } from "@/app/entity-sections-view";` 다음에 추가한다.

```ts
import { listAnchors } from "@/anchors/store";
import { AnchorToggle } from "@/app/anchor-toggle";
import { anchorToggleProps } from "@/app/anchor-ui";
```

`Promise.all`(39~44행)을 교체한다.

```ts
  const [historyView, cwcDescription, anchorRows] = await Promise.all([
    loadEntityHistory(db, "task", detail.taskId, sectionEntry),
    detail.description.source === "curated"
      ? loadCwcDescription(db, "task", detail.taskId)
      : detail.description.text,
    listAnchors(db), // 앵커 토글 상태(앵커 묶음 §3)
  ]);
```

백링크 `<p>`(51~54행)를 교체한다. 감사 G-3 주석은 그대로 안에 둔다.

```tsx
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", fontSize: 13, marginBottom: 12 }}>
        {/* 감사 G-3: 백링크 라벨 하드코딩 잔존 — terms 단일 원천으로(영어 Base 규약) */}
        <Link href="/tasks" style={linkStyle}>← {t("fields")}</Link>
        <AnchorToggle {...anchorToggleProps(anchorRows, "task", detail.taskId)} />
      </div>
```

제목 줄의 `detail.area` 색점·링크(56~66행)는 손대지 않는다(T8 소유).

- [ ] **Step 8: 통과·전량·커밋**

```bash
npx vitest run tests/home/anchor-ui.test.ts tests/home/anchor-toggle-render.test.tsx tests/home/concept-blocks-render.test.tsx
npx vitest run --maxWorkers=4
npx tsc --noEmit
```
Expected: 새 9 it PASS, concept-blocks-render는 무변 PASS. 전량은 기준선 대비 **+9 it · +2 파일**이고 실패 0. tsc 출력 없음(`.next/types` 낡은 2줄은 무시).

`.superpowers/sdd/2026-09-24-anchor-bundle/cm-T5.txt`(Write 도구 — BOM 없음):

```
feat(anchors): 개념·태스크 페이지 머리에 앵커 토글(올리기·내리기·6개 안내)

앵커는 엔티티를 보면서 고른다(A6). 상태는 서버가 listAnchors로 계산해 props로 넘기고, 클라 버튼은
POST/DELETE 뒤 router.refresh만 한다. 순수 계산·문구·API 래퍼는 anchor-ui.ts 한 벌이다 — 서버 페이지가
"use client" 모듈 함수를 부를 수 없어서 나눴고, /graph 범례도 같은 래퍼를 쓴다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/app/anchor-ui.ts src/app/anchor-toggle.tsx "src/app/concepts/[slug]/page.tsx" "src/app/tasks/[slug]/page.tsx" tests/home/anchor-ui.test.ts tests/home/anchor-toggle-render.test.tsx
git commit -F .superpowers/sdd/2026-09-24-anchor-bundle/cm-T5.txt
```


### Task 6: 지도 노드 칸·cluster 극점 배치·집계 키

**목표:** 지도 노드가 색과 상위 그룹을 **앵커 소속**으로 들고 오게 한다. `G2Node.myArea*` 칸을 `anchor*` 칸으로 바꾸고, 로더(`loadPaperAnchors`)는 요청당 1회 부른다. 집계(지도 섹터·범례 분야색·통계 도넛·출처 카드)의 그룹 키는 **anchorId**로 하고(R17·M9), 잔여는 `RESIDUAL_ANCHOR.key`로 한다. 화면 글자는 앵커 이름이다. cluster 모드는 재료 있는 앵커가 1개 이상이면 극점 배치(`anchorPoleLayout`)를 쓰고, 아니면 현행 PCA를 쓴다. 범례 관리 패널(`anchor-legend.tsx`)은 T7이 맡는다(R25·M18). 이 태스크가 끝나면 tsc와 전량 테스트가 범례 없이 초록이어야 한다.

**Files:**
- Create: `tests/helpers/anchors.ts` — 앵커 픽스처(T6·T8 공용, m30)
- Modify: `src/graph/query2.ts` — 2·7~9·22~26·94~95·137~138·180 뒤·213~219·221·224·234~236·287·348·354~356·459~461·511~513행
- Modify: `src/graph/singularity.ts` — 97행 앞 소섹터 키 2함수 · 217행 `CLUSTER_R_MAX` export · 646·651·658~659·668·673·687행
- Modify: `src/graph/area-legend.ts`(7 뒤·9~10·12~34·61행) · `src/graph/map-stats.ts`(5·8·33~34·81~83·106~108·115~127·138~151행)
- Modify: `src/insights/venue-card.ts`(1~4·21~23·53~57행) · `src/app/graph/venue-card.tsx`(5·50·55행) · `src/app/command-palette.tsx`(86행 한 키 — 중간 상태, m28)
- Create: `src/graph/anchor-cluster.ts`
- Modify: `src/app/api/graph/cluster/route.ts` · `src/app/graph/graph3-client.tsx`(Step 9 표)
- Test (Create): `tests/graph/anchor-cluster.test.ts`(3 it)
- Test (Modify): `tests/graph/query2.test.ts`(1~52행 — it 3 → 2) · `tests/graph/area-legend.test.ts`(1~8·69·78·104~216행 — it +1) · `tests/graph/map-stats.test.ts`(1~6·25~32·60 뒤·94·105~113행) · `tests/graph/singularity.test.ts`(6·359·383~384행 + describe 1 — it +1) · `tests/insights/venue-card.test.ts`(1~6·68~80행 + it 1)

**Interfaces:**
- Consumes(T1): `RESIDUAL_ANCHOR = { key: "residual", slug: "residual", name: "잔여", hue: RESIDUAL_HUE }`(`@/anchors/palette` — 순수, R23) · `RESIDUAL_RADIUS`(`@/anchors/vocab`).
- Consumes(T2): `type AnchorStat`·`type AssignOutput`·`type PaperAssignment`(`@/anchors/assign` — `top`/`second`는 앵커 인덱스, R24) · `anchorPoleLayout(out, order)`·`type XY`(`@/anchors/layout` — 재료 있는 앵커가 0이면 빈 Map 둘).
- Consumes(T3): `loadPaperAnchors(db)`·`paperAnchorOf(view, paperId)`·`type AnchorsView`(`assign: AssignOutput` 칸 포함 — R9)·`type PaperAnchor`(`@/anchors/load` — 서버만) · `addAnchor(db, kind, entityId)`(`@/anchors/store` — 테스트 헬퍼만).
- Produces:
  - `G2Node` 칸 `anchorId: string | null; anchorSlug: string | null; anchorName: string | null; anchorHue: string; anchorSims: number[]`(골격 칸 + M9 `anchorId`). 잔여와 스텁은 id·slug·name이 null이고 hue는 `RESIDUAL_ANCHOR.hue`, sims는 `[]`다.
  - 집계 키 규칙 한 벌: `anchorId ?? RESIDUAL_ANCHOR.key`. `areaCountsFromNodes(nodes: { kind; mapStatus; anchorId: string | null }[])` · `MapStats.areaCounts`(키 = 같은 규칙) · `AreaCount = { key?: string; name; hue; count }`(key 추가 — 순수 픽스처는 생략 가능).
  - `VenueCardNode` 칸 `anchorId/anchorName/anchorHue` · `VenueCard.areaBreakdown: { key; name; hue; count }[]`(slug → key).
  - `MatchableNode.anchorName?` · `dockItems` 입력 칸 `anchorHue` · `export const CLUSTER_R_MAX` · `sectorTaskKey(groupKey, taskSlug)`·`sectorTaskSlug(key)`(singularity).
  - `ClusterPole`·`anchorClusterPayload(view)`(`src/graph/anchor-cluster.ts`) · `/api/graph/cluster` 응답 `{ pos, poles: ClusterPole[] }`.
  - 테스트 헬퍼(`tests/helpers/anchors.ts`): `axis(i, dim)` · `seedPaperVector(db, paperId, vector)`(`model: embedModelName()` — C4·C5) · `seedTaskAnchor(db, { slug, name?, paperIds, primary? })` · `seedMethodAnchor(db, { slug, name?, paperIds })`.

**결정 기록:**
- **노드 칸을 바꾸면 타입 소비처를 한 커밋에 옮긴다.** query2의 필드를 바꾸면 singularity(dockItems·matchNodes)·area-legend·venue-card·command-palette(MatchableNode 리터럴)·graph3-client가 같이 깨진다. area-legend.test의 **범례 ≡ 도넛 동일성 계약**(G-1 회귀 가드)은 map-stats.areaCounts를 query2와 같은 규칙으로 묶는다. 그래서 map-stats의 areaCounts도 여기서 로더로 옮긴다(R22).
- **집계 키 = anchorId(M9·R17).** 이름을 키로 쓰면 이름이 같은 개념 앵커와 태스크 앵커(예: "Reasoning")가 한 섹터·한 도넛 조각으로 합쳐진다. graph3-client는 그룹 키를 들고 다니고, 화면 글자는 `areaNameOf(key)`로, 색은 `areaHueOf(key)`로 읽는다. 둘 다 노드가 들고 온 `anchorName`·`anchorHue`에서 만든다. `/api/graph/stats`의 areaCounts도 키가 anchorId라, 통계 패널은 같은 `areaNameOf`로 이름을 붙인다.
- **계보 소섹터 키 = (그룹 키, 태스크) 쌍(`sectorTaskKey`).** 구 `taskAreaMap`은 태스크→Area가 1:1이었다. 이제 소속은 논문별 임베딩 계산이라 한 태스크의 논문이 여러 앵커에 흩어진다. 태스크 단독 키면 "첫 노드의 앵커"가 태스크 전체를 가져가 섹터와 앵커가 어긋난다. `?task=` 딥링크는 그 태스크의 소섹터 중 가장 넓은 것의 그룹을 격리한다.
- **잔여 키·라벨·색은 T1 `RESIDUAL_ANCHOR` 한 벌을 소비한다(C7·R23).** vocab은 편집하지 않는다. graph3-client의 `MISC_AREA_NAME`·`MISC_AREA_HUE` 리터럴 사본도 없앤다(`@/anchors/palette`는 순수 모듈이라 클라 번들에 안전하다).
- **cluster 좌표는 서버(`/api/graph/cluster`)가 계산한다.** 지금도 임베딩 원본을 클라에 싣지 않는 자리다. 배치 입력은 로더 뷰의 `view.assign`을 그대로 쓴다(R9 — 재조립 금지, C3). 극점 스케일은 `CLUSTER_R_MAX / RESIDUAL_RADIUS`다. 이렇게 하면 잔여 띠가 PCA 외곽과 같은 반지름에 와서 모드 전이와 줌 문법이 그대로다(두 상수의 비라 새 숫자가 없다). 극점 라벨은 post 층 월드 좌표에 그린다.
- **폴백(M13).** 앵커가 0개면 null을 돌려준다. 앵커가 있어도 모두 `noMaterial`이면 `anchorPoleLayout`이 빈 Map을 주므로 역시 null을 돌려준다(빈 `pos`를 보내면 모든 노드가 군집 좌표를 잃는다). 호출자는 null이면 현행 PCA(`clusterLayout`)를 쓴다.
- 군집 좌표 fetch 가드를 "한 번"에서 "이 graph에 대해 한 번"으로 바꾼다. T7 범례가 앵커를 바꾸면 `router.refresh()`로 새 `graph`가 오고, 새 앵커의 극점을 다시 받는다.
- **command-palette 86행은 중간 상태다(m28).** 이 태스크는 `MatchableNode` 키만 `anchorName`으로 바꾸고 값은 `it.myAreaName`을 그대로 읽는다. `PaletteItem.myAreaName`과 `/api/palette` 조인은 T8이 개명한다. T8 절에도 같은 줄이 다시 나온다.
- **테스트 픽스처는 헬퍼 한 벌이다(m30).** 로더는 `embeddings.model = embedModelName()` 행만 읽는다(R12). 헬퍼가 그 모델 이름으로 심으므로 T6·T8 테스트가 모델 오류로 전부 잔여에 떨어지지 않는다. 벡터는 축 단위 벡터만 쓴다. 서재 평균을 뺀 코사인이 "같은 축 = 1, 다른 축 = 음수"로 손계산에서 바로 확정돼, 문턱 0.2와 여유 0.05 근처에서 흔들리지 않는다.

---

- [ ] **Step 0: 전제 확인(없으면 멈추고 보고)**

```bash
grep -n "RESIDUAL_ANCHOR" src/anchors/palette.ts
grep -n "RESIDUAL_RADIUS" src/anchors/vocab.ts
grep -n "export function anchorPoleLayout\|export type XY" src/anchors/layout.ts
grep -n "export async function loadPaperAnchors\|export function paperAnchorOf\|export type AnchorsView\|export type PaperAnchor\|assign: AssignOutput" src/anchors/load.ts
grep -n "export async function addAnchor" src/anchors/store.ts
```
Expected: 각 줄이 보인다. `assign: AssignOutput`(R9 — m29)가 없으면 멈춘다.

- [ ] **Step 1: 테스트 헬퍼** — `tests/helpers/anchors.ts`

```ts
/**
 * 앵커 픽스처(앵커 묶음 T6·T8 공용 — 판정 m30) — 구 seedMyAreas + task_area_map 시드를 대신하는 한 벌.
 * 소속은 저장되지 않고 loadPaperAnchors가 읽을 때 계산하므로(가드레일 ①) 시드는 재료 셋이다:
 *   ① embeddings(논문 벡터) ② paper_tasks·paper_methods 링크 ③ anchors 행(addAnchor — position = 삽입 순서).
 * ⚠ 모델: 로더는 embeddings.model = embedModelName() 행만 읽는다(판정 R12). 다른 이름으로 심으면 벡터가 0개라
 *   모든 논문이 잔여로 떨어진다 — 그래서 모델 이름은 여기 한 곳에서만 정한다.
 * 벡터는 축 단위 벡터(axis)만 쓴다: 서재 평균을 뺀 코사인에서 "같은 축 = 그 앵커 1.0, 다른 축 = 음수"가 손계산으로
 * 확정돼 문턱(0.2)·애매 여유 근처에서 흔들리지 않는다. 벡터 없는 논문은 잔여(R3).
 * 경계값 검사는 tests/anchors/*의 몫 — 여기는 소비처 회귀용(깨끗한 소속)만.
 */
import { eq } from "drizzle-orm";
import { embeddings, methods, paperMethods, paperTasks, tasks } from "@/db/schema";
import { embedModelName } from "@/embeddings/model";
import { addAnchor } from "@/anchors/store";
import type { TestDb } from "./db";

export const axis = (i: number, dim: number): number[] => Array.from({ length: dim }, (_, k) => (k === i ? 1 : 0));

export async function seedPaperVector(db: TestDb, paperId: string, vector: number[]): Promise<void> {
  await db.insert(embeddings).values({ paperId, model: embedModelName(), vector });
}

/** 태스크(slug로 찾고 없으면 생성) + 논문 링크 + 앵커 행. */
export async function seedTaskAnchor(
  db: TestDb, opts: { slug: string; name?: string; paperIds: readonly string[]; primary?: boolean },
): Promise<{ taskId: string; anchorId: string }> {
  let [t] = await db.select().from(tasks).where(eq(tasks.slug, opts.slug));
  if (!t) [t] = await db.insert(tasks).values({ cwcId: `t-${opts.slug}`, name: opts.name ?? opts.slug, slug: opts.slug }).returning();
  for (const paperId of opts.paperIds) {
    await db.insert(paperTasks).values({ paperId, taskId: t.id, isPrimary: opts.primary ?? true }).onConflictDoNothing();
  }
  const r = await addAnchor(db, "task", t.id);
  if (!r.ok) throw new Error(`seedTaskAnchor(${opts.slug}): ${r.reason}`);
  return { taskId: t.id, anchorId: r.row.id };
}

/** 활성 개념(slug로 찾고 없으면 생성) + 논문 링크 + 앵커 행. */
export async function seedMethodAnchor(
  db: TestDb, opts: { slug: string; name?: string; paperIds: readonly string[] },
): Promise<{ methodId: string; anchorId: string }> {
  let [m] = await db.select().from(methods).where(eq(methods.slug, opts.slug));
  if (!m) [m] = await db.insert(methods).values({ name: opts.name ?? opts.slug, slug: opts.slug, origin: "auto" }).returning();
  for (const paperId of opts.paperIds) {
    await db.insert(paperMethods).values({ paperId, methodId: m.id }).onConflictDoNothing();
  }
  const r = await addAnchor(db, "method", m.id);
  if (!r.ok) throw new Error(`seedMethodAnchor(${opts.slug}): ${r.reason}`);
  return { methodId: m.id, anchorId: r.row.id };
}
```

- [ ] **Step 2: 노드 칸 실패 테스트** — `tests/graph/query2.test.ts`

1~6행 import를 교체한다(`eq`·`myAreas`·`taskAreaMap`·`seedMyAreas` 삭제).

```ts
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, edges, paperReception, citations, paperRepos, tasks, paperTasks, authors, paperAuthors, institutions, institutionAliases } from "@/db/schema";
import { loadGraph2 } from "@/graph/query2";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";
```

9~52행(앞의 `it` 3개)을 다음 2개로 교체한다.

```ts
  it("논문 노드에 앵커 칸·시간값·이정표·org가 실린다 — 앵커 0이면 잔여(id·slug·이름 null · 회색 · sims [])", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({
      title: "GPT-3", publicationDate: "2020-05", fields: ["LLM"], org: "OpenAI", isMilestone: true,
    });
    const n = (await loadGraph2(db)).nodes[0];
    expect(n.kind).toBe("paper");
    expect([n.anchorId, n.anchorSlug, n.anchorName, n.anchorHue, n.anchorSims]).toEqual([null, null, null, RESIDUAL_ANCHOR.hue, []]);
    expect((n as Record<string, unknown>).myAreaName).toBeUndefined(); // 은퇴 칸
    expect((n as Record<string, unknown>).lane).toBeUndefined();
    expect(n.t).toBeCloseTo(2020 + 4.5 / 12, 3); // 5월 → 연+월 스케일
    expect(n.isMilestone).toBe(true);
    expect(n.org).toBe("OpenAI");
  });

  it("앵커가 있으면 1순위 앵커의 id·slug·name·hue·sims(position 순) · 문턱 미달·임베딩 없음은 잔여", async () => {
    const db = await createTestDb();
    const mk = async (title: string) => (await db.insert(papers).values({ title, publicationDate: "2021-01" }).returning())[0];
    const p1 = await mk("P1"), p2 = await mk("P2"), p3 = await mk("P3"), p4 = await mk("P4 무임베딩");
    // μ = (1/3,1/3,1/3). lm 중심 = p1 − μ(p4는 벡터 없어 빠짐) · vis 중심 = p2 − μ · p3는 두 중심과 −0.5 → 잔여.
    await seedPaperVector(db, p1.id, axis(0, 3));
    await seedPaperVector(db, p2.id, axis(1, 3));
    await seedPaperVector(db, p3.id, axis(2, 3));
    const lm = await seedTaskAnchor(db, { slug: "language-modeling", name: "Language Modeling", paperIds: [p1.id, p4.id] });
    const vis = await seedTaskAnchor(db, { slug: "object-detection", name: "Object Detection", paperIds: [p2.id] });
    const g = await loadGraph2(db);
    const node = (id: string) => g.nodes.find((x) => x.id === id)!;
    expect([node(p1.id).anchorId, node(p1.id).anchorSlug, node(p1.id).anchorName])
      .toEqual([lm.anchorId, "language-modeling", "Language Modeling"]);
    expect([node(p2.id).anchorId, node(p2.id).anchorName]).toEqual([vis.anchorId, "Object Detection"]);
    expect(node(p1.id).anchorHue).not.toBe(node(p2.id).anchorHue); // position 0·1 → 팔레트 두 색
    expect(node(p1.id).anchorSims).toHaveLength(2);
    expect(node(p1.id).anchorSims[0]).toBeCloseTo(1, 6);
    expect(node(p1.id).anchorSims[1]).toBeCloseTo(-0.5, 6);
    expect([node(p3.id).anchorId, node(p3.id).anchorName, node(p3.id).anchorHue]).toEqual([null, null, RESIDUAL_ANCHOR.hue]);
    expect([node(p4.id).anchorId, node(p4.id).anchorSims]).toEqual([null, []]); // R3 — 벡터 없으면 byPaper 밖
  });
```

```bash
npx vitest run tests/graph/query2.test.ts
```
Expected: FAIL. `anchorId` 등의 칸이 undefined다.

- [ ] **Step 3: `src/graph/query2.ts`**

- 2행 schema import에서 `myAreas, taskAreaMap, `를 지운다.
- 7~9행(`// E-3 §1.10: lane 철거 …`·`//   MISC_AREA는 …`·`import { MISC_AREA } from "@/classify/my-areas";`)을 교체한다.

```ts
// 앵커 묶음(스펙 §3): 노드의 색·상위 그룹은 앵커 소속이 든다 — loadPaperAnchors를 요청당 1회(A7 저장 없음).
//   잔여(문턱 미달·임베딩 없음)·스텁 = id/slug/name null + RESIDUAL_ANCHOR.hue. 통계 도넛(map-stats)도 같은 로더를 읽는다(G-1).
import { loadPaperAnchors, paperAnchorOf } from "@/anchors/load";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
```

- 22~26행(G2Node의 내 Area 주석 2줄 + 칸 3줄)을 교체한다.

```ts
  // 앵커 소속(앵커 묶음 §3) — 서버가 loadPaperAnchors로 계산해 싣는다. 잔여·스텁 = id/slug/name null + 회색.
  //   집계 키는 anchorId(판정 R17 — 같은 이름의 개념·태스크 앵커가 합쳐지지 않게), 화면 글자는 anchorName.
  anchorId: string | null;    // 1순위 앵커 행 id · 잔여 null(집계는 RESIDUAL_ANCHOR.key로 읽는다)
  anchorSlug: string | null;  // 1순위 앵커 엔티티 slug(개념·태스크) · 잔여 null
  anchorName: string | null;  // 1순위 앵커 이름(섹터 라벨·검색) · 잔여 null(화면은 RESIDUAL_ANCHOR.name)
  anchorHue: string;          // hueForPosition(position) · 잔여 RESIDUAL_ANCHOR.hue — 전 모드 노드 채움색
  anchorSims: number[];       // 앵커 전체에 대한 centered cosine(anchors.position 순 — R2) · 앵커 0·임베딩 없음 = []
```

- 구조 분해 94~95행 `    myAreaRows,`·`    taskAreaRows,`를 지운다. `Promise.all` 137~138행 `    db.select().from(myAreas),`·`    db.select().from(taskAreaMap),`를 지운다.
- 180행 `  const aliasMap = await loadAliasMap(db, institutionsById);` 다음 줄에 추가한다.

```ts
  const anchorView = await loadPaperAnchors(db); // 앵커 소속 — 요청당 1회(Global Constraints — 파생 사본 금지)
```

- 213~219행(`  // E-3 §1.10: 내 Area 조인 맵 …` ~ 닫는 `}`, 7줄)을 지운다. 221행 주석 `  // primaryTask 슬러그·CWC area맵(참조용) + 내 Area(색·상위 그룹). 태스크 없음/미매핑=misc.`를 `  // primaryTask 슬러그·CWC area맵(참조용).`로 바꾼다. 224행 `  const myAreaByPaper = new Map<string, { slug: string; name: string; hue: string }>();`를 지운다. 234~236행(`    // 내 Area: …`·`    const ma = myAreaByTaskId.get(pt.taskId);`·`    if (ma) myAreaByPaper.set(…);`)을 지운다.
- 287행 주석 `  //  노드 색·상위 그룹은 이제 myArea(primary task 조인)가 든다. 개념·스텁·미매핑은 misc 기본.)`을 `  //  노드 색·상위 그룹은 앵커 소속(loadPaperAnchors)이 든다. 스텁·잔여는 회색.)`으로 바꾼다.
- 348행 `      const ma = myAreaByPaper.get(p.id) ?? MISC_AREA;`를 `      const an = paperAnchorOf(anchorView, p.id);`로 바꾸고, 354~356행 세 칸을 교체한다.

```ts
        anchorId: an.anchorId,
        anchorSlug: an.slug,
        anchorName: an.name,
        anchorHue: an.hue,
        anchorSims: an.sims,
```

- 스텁 두 곳(459~461·511~513행)의 `myAreaSlug: MISC_AREA.slug,`·`myAreaName: MISC_AREA.name,`·`myAreaHue: MISC_AREA.hue,` 세 줄을 각각 교체한다(두 곳 들여쓰기가 같으므로 Edit `replace_all`).

```ts
      anchorId: null,
      anchorSlug: null,
      anchorName: null,
      anchorHue: RESIDUAL_ANCHOR.hue,
      anchorSims: [],
```

```bash
npx vitest run tests/graph/query2.test.ts
```
Expected: PASS(이 파일 전체).

- [ ] **Step 4: 타입 소비처 — singularity·area-legend·venue-card·command-palette**

`src/graph/singularity.ts`:
- 97행 `export type SectorSpan = { start: number; span: number; areaName: string };` 바로 위에 추가한다.

```ts
/** 계보 소섹터 키(앵커 묶음 §3) — 상위 그룹이 논문별 앵커가 되면서 한 태스크의 논문이 여러 앵커에 흩어진다(구 태스크→Area
 *  1:1 표는 은퇴). 소섹터를 (그룹 키, 태스크 slug) 쌍으로 세워 "섹터 = 앵커"를 지킨다. 구분자는 id·slug에 나오지 않는 제어
 *  문자, 라벨은 sectorTaskSlug로 태스크 slug만 되읽는다. (SectorSpan.areaName 칸에는 그룹 키가 든다 — 이름은 호출자가 붙인다.) */
const SECTOR_SEP = "\u0001";
export const sectorTaskKey = (group: string, taskSlug: string): string => `${group}${SECTOR_SEP}${taskSlug}`;
export const sectorTaskSlug = (key: string): string => key.slice(key.indexOf(SECTOR_SEP) + 1);
```
- 217행 `const CLUSTER_R_MAX = R_MAX * 0.85; // 군집 반지름 상한(프런티어 여백 — 라벨·hull 잘림 방지)`을 교체한다.

```ts
export const CLUSTER_R_MAX = R_MAX * 0.85; // 군집 반지름 상한(프런티어 여백 — 라벨·hull 잘림 방지) · 앵커 극점 배치(anchor-cluster.ts)가 잔여 띠를 여기에 맞춘다
```
- 646·651행의 `myAreaHue`를 `anchorHue`로 바꾼다(두 곳). 668행 `  myAreaName?: string | null;`을 `  anchorName?: string | null;`로, 687행 `      has(n.myAreaName) ||`를 `      has(n.anchorName) ||`로 바꾼다.
- 658행 주석의 `내 Area(myAreaName)`를 `앵커 이름(anchorName)`으로, 659행 전체를 `//   앵커 묶음: 노드 상위 그룹 = 1순위 앵커 → anchorName 매치(구 areaName은 CWC 참조로 유지).`로, 673행의 `myAreaName`을 `anchorName`으로 바꾼다.

`src/graph/area-legend.ts`:
- 7행(머리 주석 끝 ` */`) 다음 줄에 import를 넣는다(순수 상수 — graph3-client 번들 안전).

```ts
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
```
- 9~10행(`/** 범례 한 줄의 재료 …` 주석과 `export type AreaCount = { name: string; hue: string; count: number };`)을 교체한다.

```ts
/** 범례 한 줄의 재료 — 이름·색점·편수. key = 집계 키(anchorId | RESIDUAL_ANCHOR.key — 판정 R17): 이름이 같은 개념·태스크
 *  앵커가 한 줄로 합쳐지지 않게 React key·조회는 key로, 화면 글자는 name으로 한다. 키가 따로 없는 입력(순수 픽스처)은 생략. */
export type AreaCount = { key?: string; name: string; hue: string; count: number };
```
- 12~34행(`areaCountsFromNodes` 도크 + 본문)을 교체한다.

```ts
/**
 * 앵커 집계 키(anchorId, 잔여 = RESIDUAL_ANCHOR.key) → 활성 논문 수. 범례("분야색" 절)의 입력이자, 통계 도넛
 * (map-stats.areaCounts)이 반드시 일치해야 하는 상대편이다.
 *
 * 왜 여기 있나: 이 집계가 graph3-client의 layout useMemo 안에만 있었을 때, 계약 테스트는 그 루프를
 * 손으로 베껴 map-stats와 비교할 수밖에 없었다 — 즉 클라 규칙의 *사본*에 대고 검증하는 것이라
 * 진짜 루프를 고치면 테스트는 초록인 채 화면만 갈라진다. topAreaLabels를 이 모듈로 뽑은 이유와 같다.
 *
 * 키가 이름이 아니라 anchorId인 이유(앵커 묶음 R17): 개념 앵커와 태스크 앵커는 이름이 같을 수 있다.
 * 이름은 소비처가 노드의 anchorName으로 붙인다(graph3-client areaNameOf).
 * 세는 대상 = 지도에 실제로 떠 있는 논문(kind='paper' ∧ mapStatus='active').
 * 필터를 호출자에게 맡기지 않고 여기서 드는 이유: map-stats가 고정하는 계약이 바로 이 모집단이라,
 * 모집단 판정이 규칙 밖에 있으면 공유되는 것이 절반뿐이다.
 * (노드 타입을 G2Node로 좁히지 않는다 — showsAreaKey가 mode를 유니온으로 좁히지 않는 것과 같은 이유.)
 */
export function areaCountsFromNodes(
  nodes: readonly { kind: string; mapStatus: string; anchorId: string | null }[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const n of nodes) {
    if (n.kind !== "paper" || n.mapStatus !== "active") continue;
    const key = n.anchorId ?? RESIDUAL_ANCHOR.key;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}
```
- 61행 주석 ` *   · cluster·actor·concept: 채움이 항상 myAreaHue → 항상 표시.`의 `myAreaHue`를 `anchorHue`로 바꾼다.

`src/insights/venue-card.ts`:
- 2행(머리 주석 끝) 다음 줄에 `import { RESIDUAL_ANCHOR } from "@/anchors/palette"; // 순수 상수 — graph3-client 번들 안전`을 넣는다.
- 4행 `VenueCardNode`의 끝 `myAreaSlug: string; myAreaName: string; myAreaHue: string };`를 `anchorId: string | null; anchorName: string | null; anchorHue: string };`로 바꾼다.
- 21~23행을 교체한다.

```ts
  /** 이 출처 논문들의 앵커 구성(편수 내림차순, 잔여 포함) — 출처 카드 상단 분야 막대. key = anchorId | RESIDUAL_ANCHOR.key
   *  (판정 R17 — 이름이 같은 두 앵커가 한 조각으로 합쳐지지 않게). 비율은 소비처에서 count/전체(card.count)로 계산
   *  (반올림 합 100 보정은 렌더에서). */
  areaBreakdown: { key: string; name: string; hue: string; count: number }[];
```
- 53~57행(`const areaCounts = …` ~ 루프 닫는 `}`)을 교체한다.

```ts
  const areaCounts = new Map<string, { key: string; name: string; hue: string; count: number }>();
  for (const n of mine) {
    const key = n.anchorId ?? RESIDUAL_ANCHOR.key;
    let e = areaCounts.get(key);
    if (!e) { e = { key, name: n.anchorName ?? RESIDUAL_ANCHOR.name, hue: n.anchorHue, count: 0 }; areaCounts.set(key, e); }
    e.count += 1;
  }
```

`src/app/graph/venue-card.tsx`: 5행 주석의 `내 Area 색`을 `앵커 색`으로 바꾼다. 50·55행의 `key={a.slug}`를 `key={a.key}`로 바꾼다(두 곳).

`src/app/command-palette.tsx` 86행 `      myAreaName: it.myAreaName,`를 교체한다.

```ts
      anchorName: it.myAreaName, // 중간 상태(m28): MatchableNode 키만 앵커로. 값 칸 PaletteItem.myAreaName은 T8이 /api/palette와 함께 개명한다
```

- [ ] **Step 5: 동일성 계약·소비처 테스트 갱신**

`tests/graph/area-legend.test.ts`:
- 1~8행 import를 교체한다.

```ts
import { describe, it, expect } from "vitest";
import { eq, sql } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { loadGraph2 } from "@/graph/query2";
import { computeMapStats } from "@/graph/map-stats";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { axis, seedMethodAnchor, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";
import { topAreaLabels, showsAreaKey, areaCountsFromNodes, type AreaCount } from "@/graph/area-legend";
```
- 69행 주석 `  // 노드 채움 = myAreaHue(graph3-client drawHue)는 …`의 `myAreaHue`를 `anchorHue`로, 78행 it 제목 `"군집·행위자·개념은 항상 표시한다(채움이 무조건 myAreaHue)"`의 `myAreaHue`를 `anchorHue`로 바꾼다.
- 105~107행 `toObj` 도크 `/** Map을 이름순 평민 객체로 — …` 의 `이름순`을 `키순`으로 바꾼다.
- 109~168행(`seedMixed` 도크 + 함수)을 교체한다.

```ts
  /**
   * 의도적 혼합 시드(앵커 묶음 — 소속은 링크 + 벡터에서 읽을 때 계산):
   *   활성 5편 = LM 앵커 2 · Vision 앵커 1 · 벡터는 있으나 두 앵커와 다른 축 1 · 벡터 없음 1(R3)
   *   비활성 2편 = shelved 1(LM 축) · pending_entry 1(Vision 축) — 양쪽 모두에서 빠져야 한다
   * μ = (3,2,1)/6. LM 중심 = (1,0,0) − μ · Vision 중심 = (0,1,0) − μ. 다른 축(0,0,1) 논문은 두 중심과 음수 → 잔여.
   */
  async function seedMixed() {
    const db = await createTestDb();
    const mk = async (title: string, mapStatus: "active" | "shelved" | "pending_entry") =>
      (await db.insert(papers).values({ title, publicationDate: "2021-01", mapStatus }).returning())[0];

    const pLm1 = await mk("LM 1", "active");
    const pLm2 = await mk("LM 2", "active");
    const pVision = await mk("Vision 1", "active");
    const pOffAxis = await mk("Off-axis", "active");
    await mk("No vector at all", "active"); // 임베딩 없음 → 잔여(R3)
    const pShelved = await mk("Shelved", "shelved");
    const pPending = await mk("Pending entry", "pending_entry");

    for (const p of [pLm1, pLm2, pShelved]) await seedPaperVector(db, p.id, axis(0, 3));
    for (const p of [pVision, pPending]) await seedPaperVector(db, p.id, axis(1, 3));
    await seedPaperVector(db, pOffAxis.id, axis(2, 3));
    const lm = await seedTaskAnchor(db, { slug: "language-modeling", name: "Language Modeling", paperIds: [pLm1.id, pLm2.id, pShelved.id] });
    const vision = await seedTaskAnchor(db, { slug: "object-detection", name: "Object Detection", paperIds: [pVision.id, pPending.id] });

    // activeCount는 세지 않고 DB에 되묻는다 — 시드에 논문을 더해도 기대값이 어긋나지 않게(독립 경로라
    //   두 집계와 같은 코드를 타지 않는다 = 동어반복이 아니다).
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(papers)
      .where(eq(papers.mapStatus, "active"));
    return { db, activeCount: Number(n), lm: lm.anchorId, vision: vision.anchorId };
  }
```
- 200~205행("기타(회색)에 …" it)을 교체한다.

```ts
  it("잔여(회색)에 다른 축·벡터 없는 활성 논문이 담긴다 — 지도가 실제로 칠하는 색", async () => {
    const { db, lm, vision } = await seedMixed();
    const stats = await computeMapStats(db);
    // 낱개 get()이 아니라 맵 전체를 못박는다 — 예상 밖의 버킷이 하나 더 생기면 실패해야 한다.
    expect(toObj(stats.areaCounts)).toEqual(toObj(new Map([[RESIDUAL_ANCHOR.key, 2], [lm, 2], [vision, 1]])));
  });
```
- 207~216행(shelved it)을 교체한다.

```ts
  it("shelved·pending_entry 논문은 양쪽 모두에서 빠진다(지도에 없는 것은 세지 않는다)", async () => {
    const { db, lm, vision } = await seedMixed();
    const legend = await legendAreaCounts(db);
    const stats = await computeMapStats(db);
    // shelved는 LM 축, pending_entry는 Vision 축에 붙어 있다 — 새어들면 3·2가 된다.
    expect(legend.get(lm)).toBe(2);
    expect(stats.areaCounts.get(lm)).toBe(2);
    expect(legend.get(vision)).toBe(1);
    expect(stats.areaCounts.get(vision)).toBe(1);
  });

  it("이름이 같은 개념 앵커와 태스크 앵커는 다른 키다 — 섹터·도넛이 한 조각으로 합치지 않는다(R17)", async () => {
    const db = await createTestDb();
    const mk = async (title: string) =>
      (await db.insert(papers).values({ title, publicationDate: "2021-01", mapStatus: "active" }).returning())[0];
    const pA = await mk("A");
    const pB = await mk("B");
    await seedPaperVector(db, pA.id, axis(0, 2));
    await seedPaperVector(db, pB.id, axis(1, 2));
    const concept = await seedMethodAnchor(db, { slug: "reasoning", name: "Reasoning", paperIds: [pA.id] });
    const task = await seedTaskAnchor(db, { slug: "reasoning", name: "Reasoning", paperIds: [pB.id] });
    const g = await loadGraph2(db);
    expect(g.nodes.filter((n) => n.kind === "paper").map((n) => n.anchorName)).toEqual(["Reasoning", "Reasoning"]);
    const legend = areaCountsFromNodes(g.nodes);
    expect(toObj(legend)).toEqual(toObj(new Map([[concept.anchorId, 1], [task.anchorId, 1]])));
    expect(toObj((await computeMapStats(db)).areaCounts)).toEqual(toObj(legend));
  });
```

`tests/graph/map-stats.test.ts`:
- 1~6행 import를 교체한다(`eq`·`myAreas`·`taskAreaMap`·`seedMyAreas` 삭제).

```ts
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, citations, paperReception, paperReferences, paperTasks, tasks, areas } from "@/db/schema";
import { computeMapStats } from "@/graph/map-stats";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";
```
- 25~32행(`// E-3 §1.10: 내 Area 시드 …` ~ `]);`)을 지운다.
- 60행(paperTasks insert를 닫는 `    ]);`) 다음에 추가한다. `    ]);`는 파일에 여러 번 나오므로 Edit old_string은 59~60행(`      { paperId: p4.id, taskId: taskT2.id, isPrimary: true },` + `    ]);`)으로 잡는다.

```ts

    // 앵커 묶음: 소속은 링크 + 벡터에서 읽을 때 계산 — Translation 축(p1·p2) · Detection 축(p3·p4). μ = (0.5, 0.5).
    for (const p of [p1, p2]) await seedPaperVector(db, p.id, axis(0, 2));
    for (const p of [p3, p4]) await seedPaperVector(db, p.id, axis(1, 2));
    const { anchorId: anchorT1 } = await seedTaskAnchor(db, { slug: "translation", paperIds: [] }); // 링크는 위 paperTasks
    const { anchorId: anchorT2 } = await seedTaskAnchor(db, { slug: "detection", paperIds: [] });
```
- 94행 `    return { db, p1, p2, p3, p4, areaA, areaB, taskT1, taskT2 };`를 `    return { db, p1, p2, p3, p4, areaA, areaB, taskT1, taskT2, anchorT1, anchorT2 };`로 바꾼다.
- 105~113행 it를 교체한다.

```ts
  it("areaCounts — 1순위 앵커(anchorId)별 활성 논문 수(앵커 묶음 §3 · R17)", async () => {
    const { db, anchorT1, anchorT2 } = await seedDb();
    const stats = await computeMapStats(db);
    // Translation 앵커: p1·p2 = 2편, Detection 앵커: p3·p4 = 2편 — 잔여 0
    expect(stats.areaCounts.get(anchorT1)).toBe(2);
    expect(stats.areaCounts.get(anchorT2)).toBe(2);
    expect(stats.areaCounts.get(RESIDUAL_ANCHOR.key)).toBeUndefined();
    // 구 CWC area명("NLP")으로는 집계되지 않는다
    expect(stats.areaCounts.get("NLP")).toBeUndefined();
  });
```

`tests/graph/singularity.test.ts`:
- 6행 `import { matchNodes, dockItems } from "@/graph/singularity";`를 `import { matchNodes, dockItems, sectorTaskKey, sectorTaskSlug } from "@/graph/singularity";`로 바꾼다.
- 359행 `    myAreaHue: "#8b6be0", ...over,`를 `    anchorHue: "#8b6be0", ...over,`로 바꾼다. 383행 it 제목의 `hue는 내 Area 색 전달`을 `hue는 앵커 색 전달`로, 384행의 `myAreaHue: "#4ececb"`를 `anchorHue: "#4ececb"`로 바꾼다.
- 파일 끝에 추가한다.

```ts

describe("sectorTaskKey — 계보 소섹터 = (앵커 그룹 키, 태스크) 쌍", () => {
  it("같은 태스크도 그룹이 다르면 다른 키 · slug는 되읽힌다", () => {
    const a = sectorTaskKey("00000000-0000-4000-8000-00000000000a", "math-word-problems");
    const b = sectorTaskKey("residual", "math-word-problems");
    expect(a).not.toBe(b);
    expect([sectorTaskSlug(a), sectorTaskSlug(b)]).toEqual(["math-word-problems", "math-word-problems"]);
  });
});
```

`tests/insights/venue-card.test.ts`:
- 2행 다음에 `import { RESIDUAL_ANCHOR } from "@/anchors/palette";`를 넣는다.
- 4행 타입 N의 끝 `myAreaSlug: string; myAreaName: string; myAreaHue: string };`를 `anchorId: string | null; anchorName: string | null; anchorHue: string };`로 바꾼다.
- 6행 기본값의 `myAreaSlug: "unknown", myAreaName: "Unknown", myAreaHue: "#888888"`를 `anchorId: "unknown", anchorName: "Unknown", anchorHue: "#888888"`로 바꾼다.
- 68~80행 it를 교체하고 그 뒤에 it 하나를 더한다.

```ts
  it("areaBreakdown — 이 출처 논문의 앵커 구성(편수 내림차순·anchorId 키잉)", () => {
    const nodes = [
      { id: "a", title: "A", venueSlug: "neurips", venueShort: "NeurIPS", t: 2020, citationCount: 10, anchorId: "lm", anchorName: "NLP·LLM", anchorHue: "#5b8cff" },
      { id: "b", title: "B", venueSlug: "neurips", venueShort: "NeurIPS", t: 2021, citationCount: 5, anchorId: "lm", anchorName: "NLP·LLM", anchorHue: "#5b8cff" },
      { id: "c", title: "C", venueSlug: "neurips", venueShort: "NeurIPS", t: 2022, citationCount: 3, anchorId: "vision", anchorName: "Vision", anchorHue: "#5ecb8a" },
    ];
    const card = buildVenueCard("neurips", nodes, []);
    expect(card).not.toBeNull();
    expect(card!.areaBreakdown).toEqual([
      { key: "lm", name: "NLP·LLM", hue: "#5b8cff", count: 2 },
      { key: "vision", name: "Vision", hue: "#5ecb8a", count: 1 },
    ]);
  });
  it("areaBreakdown — 잔여(anchorId null)는 RESIDUAL_ANCHOR 한 조각으로 접힌다", () => {
    const base = { venueSlug: "neurips", venueShort: "NeurIPS", citationCount: 1, anchorId: null, anchorName: null, anchorHue: RESIDUAL_ANCHOR.hue };
    const card = buildVenueCard("neurips", [{ id: "a", title: "A", t: 2020, ...base }, { id: "b", title: "B", t: 2021, ...base }], [])!;
    expect(card.areaBreakdown).toEqual([
      { key: RESIDUAL_ANCHOR.key, name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue, count: 2 },
    ]);
  });
```

- [ ] **Step 6: `src/graph/map-stats.ts` 이전 + 통과 확인**

- 5행 import에서 `paperTasks, myAreas, taskAreaMap`을 지운다(`import { papers, citations, paperReception, paperReferences } from "@/db/schema";`).
- 7~8행(`// G-1: 미분류 폴백은 …`·`import { MISC_AREA } from "@/classify/my-areas";`)을 교체한다.

```ts
// G-1·앵커 묶음: 논문 → 앵커 소속은 query2(지도 노드)와 같은 로더 한 벌 — 규칙이 두 곳에서 갈라지지 않게.
import { loadPaperAnchors, paperAnchorOf } from "@/anchors/load";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
```
- 33~34행 주석을 교체한다.

```ts
  // G-1·앵커 묶음 §3: 앵커 집계 키(anchorId, 잔여 = RESIDUAL_ANCHOR.key)별 **활성(active) 논문 수** — 지도 통계 도넛 소스.
  //   지도가 실제로 칠하는 것과 같은 모집단·같은 폴백(문턱 미달·벡터 없음 = 잔여). 이름은 클라가 노드의 anchorName으로 붙인다.
```
- 구조 분해 81~83행 `    paperTaskRows,`·`    myAreaRows,`·`    taskAreaRows,`를 지운다. `Promise.all` 106~108행 `    db.select().from(paperTasks),`·`    db.select().from(myAreas),`·`    db.select().from(taskAreaMap),`를 지운다.
- 115~127행(`  // ── E-3 §1.10: primaryTask → 내 Area …` ~ 루프 닫는 `}`)을 교체한다.

```ts
  // ── 앵커 소속(앵커 묶음 §3) — query2와 **같은 로더 한 벌**(요청당 1회). 잔여(문턱 미달·벡터 없음)는
  //    아래 areaCounts에서 RESIDUAL_ANCHOR.key로 센다(버리지 않는다 — G-1). ──
  const anchorView = await loadPaperAnchors(db);
```
- 139~141행 주석 `  //   ① 기타 폴백: primary task가 없거나 taskAreaMap에 미매핑인 논문도 센다. 규칙은 query2의` / `  //      \`myAreaByPaper.get(p.id) ?? MISC_AREA\`와 **같은 상수·같은 뜻** — 지도는 이들을 회색 기타로`를 교체한다(142행 이하는 그대로).

```ts
  //   ① 잔여 폴백: 어느 앵커에도 문턱 미달이거나 벡터가 없는 논문도 센다. 규칙은 query2의
  //      `paperAnchorOf(...)`(잔여 → anchorId null)와 **같은 로더·같은 뜻** — 지도는 이들을 회색 잔여로
```
- 150행 `    const areaName = primaryAreaByPaper.get(p.id) ?? MISC_AREA.name;`와 151행을 교체한다.

```ts
    const key = paperAnchorOf(anchorView, p.id).anchorId ?? RESIDUAL_ANCHOR.key;
    areaCounts.set(key, (areaCounts.get(key) ?? 0) + 1);
```

```bash
npx vitest run tests/graph/query2.test.ts tests/graph/area-legend.test.ts tests/graph/map-stats.test.ts tests/graph/singularity.test.ts tests/insights/venue-card.test.ts
```
Expected: PASS. graph3-client는 아직 옛 칸을 읽으므로 tsc는 Step 9 뒤에 본다.

- [ ] **Step 7: 극점 배치 실패 테스트** — `tests/graph/anchor-cluster.test.ts`

```ts
/** 군집 모드 앵커 극점 조립(앵커 묶음 §3) — 스케일·순서·잔여 띠·폴백(앵커 0 · 전부 재료 없음). 배치 수학은 T2 layout 테스트 몫. */
import { describe, it, expect } from "vitest";
import type { AnchorsView } from "@/anchors/load";
import type { AnchorStat, PaperAssignment } from "@/anchors/assign";
import { RESIDUAL_RADIUS } from "@/anchors/vocab";
import { CLUSTER_R_MAX } from "@/graph/singularity";
import { anchorClusterPayload } from "@/graph/anchor-cluster";

const stat = (id: string, name: string, position: number, over: Partial<AnchorStat> = {}): AnchorStat =>
  ({ id, name, slug: name.toLowerCase(), kind: "task", position, hue: "#6f9dff", count: 1, ambiguous: 0, noMaterial: false, ...over });
/** R24: top·second = 앵커 인덱스(sims 위치) — 유사도 값은 sims[top]. */
const pa = (anchorId: string | null, top: number | null, second: number | null, sims: number[], residual: boolean): PaperAssignment =>
  ({ anchorId, top, second, sims, margin: top != null && second != null ? sims[top] - sims[second] : 0, residual });
/** R9: 로더 뷰는 assign(AssignOutput)을 그대로 싣는다 — 배치는 그것만 읽는다. */
function view(anchors: AnchorStat[], papers: [string, PaperAssignment][]): AnchorsView {
  const residualIds = papers.filter(([, p]) => p.residual).map(([id]) => id);
  return {
    anchors,
    byPaper: new Map(papers.map(([id, p]) => [id, { anchorId: p.anchorId, name: null, slug: null, hue: "#6b7280", sims: p.sims, residual: p.residual }])),
    overlaps: [], proposals: [], residualCount: residualIds.length, paperCount: papers.length,
    assign: { byPaper: new Map(papers), anchors, overlaps: [], residualIds },
  };
}

describe("anchorClusterPayload", () => {
  it("앵커 0이면 null — 호출자는 현행 PCA", () => {
    expect(anchorClusterPayload(view([], [["p", pa(null, null, null, [], true)]]))).toBeNull();
  });

  it("앵커가 모두 재료 없음이면 null — 빈 pos로 모든 노드가 군집 좌표를 잃지 않게(M13)", () => {
    const out = anchorClusterPayload(view(
      [stat("a", "Gone", 0, { noMaterial: true }), stat("b", "Empty", 1, { noMaterial: true })],
      [["p1", pa(null, null, null, [0, 0], true)]],
    ));
    expect(out).toBeNull();
  });

  it("극점은 position 순·이름·색을 싣고, 반지름은 CLUSTER_R_MAX/RESIDUAL_RADIUS · 잔여는 PCA 외곽(CLUSTER_R_MAX)", () => {
    const out = anchorClusterPayload(view(
      [stat("a", "Reasoning", 0, { hue: "#6f9dff" }), stat("b", "Vision", 1, { hue: "#5ecb8a" })],
      [["p1", pa("a", 0, 1, [0.8, 0.1], false)], ["p2", pa(null, 0, 1, [0.1, 0.05], true)]],
    ))!;
    const k = CLUSTER_R_MAX / RESIDUAL_RADIUS;
    expect(out.poles.map((p) => [p.id, p.name, p.hue])).toEqual([["a", "Reasoning", "#6f9dff"], ["b", "Vision", "#5ecb8a"]]);
    for (const p of out.poles) expect(Math.hypot(p.x, p.y)).toBeCloseTo(k, 6);
    const p1 = out.pos.get("p1")!, p2 = out.pos.get("p2")!;
    expect(Math.hypot(p1.x, p1.y)).toBeLessThanOrEqual(k + 1e-9); // 극점들의 볼록 결합 — 원 안
    expect(Math.hypot(p2.x, p2.y)).toBeCloseTo(CLUSTER_R_MAX, 6);
  });
});
```

```bash
npx vitest run tests/graph/anchor-cluster.test.ts
```
Expected: FAIL. 모듈이 없다.

- [ ] **Step 8: `src/graph/anchor-cluster.ts` + 군집 라우트**

```ts
/**
 * 군집 모드의 앵커 극점 조립(앵커 묶음 §3) — /api/graph/cluster가 부른다(서버). 재료 있는 앵커가 ≥1이면
 * anchorPoleLayout(T2) 좌표를 지도 좌표계로 늘리고 극점 라벨 재료(이름·색)를 붙인다. 아니면 null — 호출자는 현행
 * PCA(clusterLayout).
 *
 * 배치 입력은 로더 뷰의 `assign`(AssignOutput)을 **그대로** 넘긴다(판정 R9 — 뷰에서 다시 조립하지 않는다. top·second는
 * 앵커 인덱스라 sims에서 되만들면 계약이 갈린다, R24).
 * 스케일 = CLUSTER_R_MAX / RESIDUAL_RADIUS: 잔여 띠가 PCA 배치 외곽과 같은 반지름에 오게 해서 두 배치가 같은 화면 크기를
 * 쓴다(모드 전이 lerp·줌 문법 무변). 두 상수의 비라 새 숫자는 없다.
 * 폴백 둘(M13): 앵커 0 · 앵커가 있어도 전부 noMaterial(anchorPoleLayout이 빈 Map) — 둘 다 null. 빈 pos를 보내면 클라가
 * PCA 대신 "좌표 없음"을 받아 모든 노드가 계보 폴백 좌표로 주저앉는다.
 * DB·네트워크 0. `AnchorsView`는 type import라 이 모듈은 순수하다.
 */
import type { AnchorsView } from "@/anchors/load";
import { anchorPoleLayout, type XY } from "@/anchors/layout";
import { RESIDUAL_RADIUS } from "@/anchors/vocab";
import { CLUSTER_R_MAX } from "./singularity";

export type ClusterPole = { id: string; name: string; hue: string; x: number; y: number };

export function anchorClusterPayload(view: AnchorsView): { pos: Map<string, XY>; poles: ClusterPole[] } | null {
  if (view.anchors.length === 0) return null;
  // AnchorStat[]는 position 오름차순(R2) — 극점 순서 = 색 순서.
  const { poles, papers } = anchorPoleLayout(view.assign, view.anchors.map((a) => a.id));
  if (papers.size === 0) return null;
  const k = CLUSTER_R_MAX / RESIDUAL_RADIUS;
  const pos = new Map<string, XY>();
  for (const [id, p] of papers) pos.set(id, { x: p.x * k, y: p.y * k });
  const out: ClusterPole[] = [];
  for (const a of view.anchors) {
    const p = poles.get(a.id);
    if (p) out.push({ id: a.id, name: a.name, hue: a.hue, x: p.x * k, y: p.y * k });
  }
  return { pos, poles: out };
}
```

`src/app/api/graph/cluster/route.ts`:
- 5행 `import { clusterLayout } from "@/graph/singularity";` 다음에 추가한다.

```ts
import { loadPaperAnchors } from "@/anchors/load";
import { anchorClusterPayload } from "@/graph/anchor-cluster";
```
- 머리 도크 마지막 줄 ` * 클라는 군집 모드 진입 시 1회 fetch해 lerp 목표 좌표로 사용. */`를 교체한다.

```ts
 * 클라는 군집 모드 진입 시(graph마다) 1회 fetch해 lerp 목표 좌표로 사용.
 * 앵커 묶음(§3): 재료 있는 앵커가 ≥1이면 극점 배치(anchorClusterPayload)와 극점 라벨(poles)을, 아니면 현행 PCA와 poles []. */
```
- `export async function GET() {` 다음 줄에 추가한다.

```ts
  const anchored = anchorClusterPayload(await loadPaperAnchors(db));
  if (anchored) return NextResponse.json({ pos: Object.fromEntries(anchored.pos), poles: anchored.poles });
```
- 마지막 `  return NextResponse.json({ pos: Object.fromEntries(pos) });`를 `  return NextResponse.json({ pos: Object.fromEntries(pos), poles: [] });`로 바꾼다.

```bash
npx vitest run tests/graph/anchor-cluster.test.ts
```
Expected: PASS(3).

- [ ] **Step 9: `src/app/graph/graph3-client.tsx` 소비 지점**

아래 표와 블록 A·A2·B·C를 적용한다. 줄 번호는 편집 전 기준이다. 문자열이 유일하지 않은 곳은 비고에 적었다.

| 줄 | 바꿀 것 |
|---|---|
| 16 | `  venueLayout, VENUE_UNDATED_X, VENUE_UNDATED_BIN,` → `  venueLayout, VENUE_UNDATED_X, VENUE_UNDATED_BIN, sectorTaskKey, sectorTaskSlug,` |
| 40 다음 | 두 줄 추가: `import { RESIDUAL_ANCHOR } from "@/anchors/palette"; // 순수 상수(클라 번들 안전 — 잔여 키·이름·색 한 벌)` · `import type { ClusterPole } from "@/graph/anchor-cluster";` (`AnchorLegend` import는 T7) |
| 99 | 주석의 `노드 채움이 myAreaHue인데` → `노드 채움이 anchorHue인데` |
| 115 | `label="별 = 논문(분야색 토글=내 Area색)"` → `label="별 = 논문(분야색 토글=앵커색)"` |
| 121 | 주석의 `drawHue = n.myAreaHue` → `drawHue = n.anchorHue` |
| 141 | `분야색 = 내 Area(편수 상위)` → `분야색 = 앵커(편수 상위)` |
| 143 | `<LegendRow key={a.name} color={a.hue} label={a.name} />` → `<LegendRow key={a.key ?? a.name} color={a.hue} label={a.name} />` |
| 165~172 | 주석 6줄 + `const MISC_AREA_NAME = "기타";`·`const MISC_AREA_HUE = "#6b7280";`를 한 줄로 교체: `// 앵커 묶음 §3: 상위 그룹 = 1순위 앵커(키 anchorId · 잔여 RESIDUAL_ANCHOR.key, 항상 최후미) — 키·이름·색은 palette 한 벌(순수 import, 사본 없음).` |
| 411~451 | 블록 A로 교체(`// E-3 §1.10: 상위 그룹 = 내 Area …` ~ `const { areas, tasks } = buildSectors(areaOrder, taskMap);`) |
| 484 | `const miscSector = areas.get(MISC_AREA_NAME);` → `const miscSector = areas.get(RESIDUAL_ANCHOR.key);` |
| 499 | `area: MISC_AREA_NAME, absorbed: false` → `area: RESIDUAL_ANCHOR.key, absorbed: false` |
| 502~510 | 블록 A2로 교체(`return { pos, areas, tasks, areaOrder, areaHueByName, areaCounts };` ~ `legendAreas` 닫는 `}));`) |
| 707 | 주석 `제목·연도·내 Area·인용` → `제목·연도·앵커·인용` |
| 722 | 주석 `실물=연도·내 Area·인용수` → `실물=연도·앵커·인용수` |
| 725 | `n.myAreaName,` → `n.anchorName ?? RESIDUAL_ANCHOR.name,` |
| 1052 | 주석 `venue 모드 별을 myAreaHue로` → `venue 모드 별을 anchorHue로` |
| 1070 | `myAreaSlug: n.myAreaSlug, myAreaName: n.myAreaName, myAreaHue: n.myAreaHue` → `anchorId: n.anchorId, anchorName: n.anchorName, anchorHue: n.anchorHue` |
| 1283~1301 | 블록 B로 교체(`// cluster 배치(§1.6): 임베딩 PCA …` ~ 그 useEffect의 `}, [mode]);`) |
| 1573 | 주석 `그 태스크의 내 Area 격리 on` → `그 태스크의 앵커 그룹 격리 on` |
| 1580 | `    const sector = layout.tasks.get(taskSlug);` → 블록 C |
| 1619 | 주석 `내 Area(myAreaName)` → `앵커(anchorName)` |
| 1985 | 칩 글자 `{area}` → `{areaNameOf(area)}`(Edit old_string은 1984~1985행 두 줄 — `background: areaHueOf(area) }} />` 줄을 포함해야 유일) |
| 2277 | 주석 `라벨색=내 Area hue(노드 소유)` → `라벨색=앵커 hue(노드 소유) · 글자=areaNameOf(키)` |
| 2287 | `ctx.fillText(name, Math.cos(mid) * rLabel, Math.sin(mid) * rLabel);` → `ctx.fillText(areaNameOf(name), Math.cos(mid) * rLabel, Math.sin(mid) * rLabel);` |
| 2292 | `for (const [slug, tsec] of layout.tasks) {` → `for (const [key, tsec] of layout.tasks) {` |
| 2295 | `ctx.fillText(slug, Math.cos(tmid) * tr, Math.sin(tmid) * tr);` → `ctx.fillText(sectorTaskSlug(key), Math.cos(tmid) * tr, Math.sin(tmid) * tr);` |
| 2506 | `if (mode === "venue") drawVenueLabels(…);` 다음 줄 추가: `          if (mode === "cluster" && modeTransitionRef.current == null) drawClusterPoles(ctx, globalScale); // 앵커 극점 라벨(월드 좌표 — 전이 중엔 숨김)` |
| 2678 | 주석 `채움은 항상 내 Area색(노드가 든 myAreaHue)` → `채움은 항상 앵커색(노드가 든 anchorHue)` |
| 2680 | `: n.myAreaHue;` → `: n.anchorHue;` |
| 3043 | `          areaHueOf={areaHueOf}` 다음 줄 추가: `          areaNameOf={areaNameOf}` |
| 3094 · 3110 | `selected.myAreaHue` → `selected.anchorHue`(두 곳 — Edit `replace_all`) |
| 3151 | `  stats, unreadPct, areaHueOf, onClose, onStubClick,` → `  stats, unreadPct, areaHueOf, areaNameOf, onClose, onStubClick,` |
| 3161 | `  areaHueOf: (name: string) => string;` → `  areaHueOf: (key: string) => string;` 와 다음 줄 `  areaNameOf: (key: string) => string;` |
| 3170~3173 | 블록 D로 교체(`const areaTop = useMemo(` ~ `);`) |
| 3205 | 주석 `도넛 색은 항목의 내 Area hue(areaHueOf)` → `도넛 색은 항목(앵커 키)의 hue(areaHueOf)` |
| 3268 | 주석 `("기타"는 실제 Area명(MISC_AREA_NAME)이라` → `("잔여"는 실제 그룹명(RESIDUAL_ANCHOR.name)이라` |
| 3273 | `<div key={a.name} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11 }}>` → `<div key={a.key ?? a.name} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11 }}>` |

블록 A(layout 집계 — 411~451행 교체):

```ts
    // 앵커 묶음 §3: 상위 그룹 = 1순위 앵커. 그룹 **키**는 anchorId(잔여 = RESIDUAL_ANCHOR.key — 판정 R17: 이름이 같은
    //   개념·태스크 앵커가 한 섹터로 합쳐지지 않게), 화면 글자는 areaNameOf(키)·색은 areaHueOf(키)로 읽는다.
    //   소섹터 = (그룹 키, CWC Task) 쌍(sectorTaskKey) — 소속이 논문별 임베딩 계산이라 한 태스크의 논문이 여러 앵커에
    //   흩어질 수 있고, 태스크 단독 키면 "첫 노드의 앵커"가 태스크 전체를 가져가 섹터 = 앵커가 깨진다.
    // 1) task 집계: 소섹터 키 → {areaName = 그룹 키, count}. slug 없으면 가상 태스크 _misc.
    const taskMap = new Map<string, { areaName: string; count: number }>();
    const taskOfNode = new Map<string, string>(); // nodeId → 소섹터 키(가상 포함)
    const areaByNode = new Map<string, string>();  // nodeId → 그룹 키
    // 그룹 키 → 이름·색(노드가 든 anchorName·anchorHue). 잔여는 처음부터 palette 한 벌로 채운다.
    const areaMeta = new Map<string, { name: string; hue: string }>([
      [RESIDUAL_ANCHOR.key, { name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue }],
    ]);
    // 범례 Top-N 입력(G-1). 위 루프에 끼워 넣지 않고 area-legend의 공유 규칙에 맡긴다 — 통계 도넛
    //   (map-stats.areaCounts)과 같은 규칙임을 계약 테스트가 사본이 아닌 실물로 검증할 수 있게.
    //   노드 ~100개에 대한 2회차 O(n) 순회 비용으로 "두 범례가 다른 말을 하지 않게"를 산다.
    const areaCounts = areaCountsFromNodes(graph.nodes);
    for (const n of papers) {
      const area = n.anchorId ?? RESIDUAL_ANCHOR.key;
      const key = sectorTaskKey(area, n.primaryTaskSlug ?? MISC_TASK);
      taskOfNode.set(n.id, key);
      areaByNode.set(n.id, area);
      if (!areaMeta.has(area)) areaMeta.set(area, { name: n.anchorName ?? RESIDUAL_ANCHOR.name, hue: n.anchorHue });
      const t = taskMap.get(key);
      if (t) t.count += 1;
      else taskMap.set(key, { areaName: area, count: 1 });
    }
    // 2) 앵커 그룹 목록 — 잔여는 항상 최후미. seriate는 잔여 제외 후 부착. 입력은 이름순(키는 uuid라 뜻 없는 순서 —
    //    같은 데이터가 같은 섹터 순서를 내게), 이름이 같으면 키순.
    const areaSet = new Set<string>();
    for (const t of taskMap.values()) areaSet.add(t.areaName);
    const nameOfKey = (k: string): string => areaMeta.get(k)?.name ?? RESIDUAL_ANCHOR.name;
    const realAreas = [...areaSet]
      .filter((a) => a !== RESIDUAL_ANCHOR.key)
      .sort((a, b) => nameOfKey(a).localeCompare(nameOfKey(b), "ko") || (a < b ? -1 : a > b ? 1 : 0));
    // 3) 앵커 그룹 간 load flow 집계(seriate 입력) — 두 끝점의 그룹 키 쌍(무방향).
    const areaOf = (id: string): string => areaByNode.get(id) ?? RESIDUAL_ANCHOR.key;
    const flows = new Map<string, number>();
    for (const l of graph.links) {
      if (l.type !== "cites" || l.tier !== "load") continue;
      const sa = areaOf(l.source), ta = areaOf(l.target);
      if (!sa || !ta || sa === ta || sa === RESIDUAL_ANCHOR.key || ta === RESIDUAL_ANCHOR.key) continue;
      const k = sa < ta ? `${sa}|${ta}` : `${ta}|${sa}`;
      flows.set(k, (flows.get(k) ?? 0) + 1);
    }
    const seriated = seriateAreas(realAreas, flows);
    const hasMisc = [...taskMap.values()].some((t) => t.areaName === RESIDUAL_ANCHOR.key);
    const areaOrder = hasMisc ? [...seriated, RESIDUAL_ANCHOR.key] : seriated;
    // 4) 섹터 배치
    const { areas, tasks } = buildSectors(areaOrder, taskMap);
```

블록 A2(502~510행 교체):

```ts
    return { pos, areas, tasks, areaOrder, areaMeta, areaCounts };
  }, [graph, radial, maxYear]);
  // 그룹 키(anchorId | 잔여) → 색·이름 조회(노드가 들고 온 anchorHue·anchorName). 섹터·칩·라벨·도넛이 소비.
  const areaHueOf = (key: string): string => layout.areaMeta.get(key)?.hue ?? RESIDUAL_ANCHOR.hue;
  const areaNameOf = (key: string): string => layout.areaMeta.get(key)?.name ?? RESIDUAL_ANCHOR.name;
  // 범례 분야색 절 입력(G-1) — 칩 행과 같은 원천(areaOrder·areaHueOf)에 활성 편수만 얹는다.
  //   Top-N 선별·0편 제외는 topAreaLabels가 한다(여기서 걸러 두 규칙이 갈라지지 않게).
  const legendAreas: AreaCount[] = layout.areaOrder.map((key) => ({
    key, name: areaNameOf(key), hue: areaHueOf(key), count: layout.areaCounts.get(key) ?? 0,
  }));
```

블록 B(군집 fetch — 1283~1301행 교체):

```ts
  // cluster 배치(§1.6 · 앵커 묶음 §3): 서버(/api/graph/cluster)가 재료 있는 앵커 ≥1이면 극점 배치 + 극점, 아니면 PCA를 준다.
  //   실패·미로드면 빈 맵 → 프레임 루프가 geneology 좌표 폴백. 가드는 "이 graph에 대해 한 번" — 범례(T7)가 앵커를
  //   바꾸면 router.refresh로 새 graph가 오고 좌표·극점도 다시 받는다.
  const [clusterPos, setClusterPos] = useState<Map<string, { x: number; y: number }>>(new Map());
  const [clusterPoles, setClusterPoles] = useState<ClusterPole[]>([]);
  const [clusterFailed, setClusterFailed] = useState(false); // 실패 시 좌상단 배지 표시(M-4)
  const clusterFetchedForRef = useRef<Graph2 | null>(null);
  useEffect(() => {
    if (mode !== "cluster" || clusterFetchedForRef.current === graph) return;
    clusterFetchedForRef.current = graph;
    let cancelled = false;
    fetch("/api/graph/cluster")
      .then((r) => r.json())
      .then((d: { pos?: Record<string, { x: number; y: number }>; poles?: ClusterPole[] }) => {
        if (cancelled) return;
        if (!d.pos) { setClusterFailed(true); return; }
        setClusterFailed(false);
        setClusterPos(new Map(Object.entries(d.pos)));
        setClusterPoles(d.poles ?? []);
      })
      .catch(() => { if (!cancelled) setClusterFailed(true); });
    return () => { cancelled = true; };
  }, [mode, graph]);
  // 앵커 극점 라벨 — post 초입(월드 변환 층)에서 극점 바깥 8%에 앵커 색으로. 글자 문법은 계보 섹터 라벨(⑤)과 같다.
  const drawClusterPoles = (ctx: CanvasRenderingContext2D, globalScale: number) => {
    if (clusterPoles.length === 0) return;
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `${Math.max(11, 15 / globalScale)}px sans-serif`;
    ctx.globalAlpha = 0.8;
    for (const p of clusterPoles) {
      ctx.fillStyle = p.hue;
      ctx.fillText(p.name, p.x * 1.08, p.y * 1.08);
    }
    ctx.restore();
  };
```

블록 C(`?task=` 딥링크 — 1580행 교체):

```ts
    // 소섹터가 (앵커 그룹, 태스크) 쌍이라 한 태스크가 여러 소섹터일 수 있다 — 가장 넓은(= 편수 많은) 소섹터의 그룹을 격리한다.
    const sector = [...layout.tasks].filter(([k]) => sectorTaskSlug(k) === taskSlug).map(([, s]) => s)
      .sort((a, b) => b.span - a.span)[0];
```

블록 D(StatsPanel 도넛 라벨 — 3170~3173행 교체):

```ts
  const areaTop = useMemo(
    () => (stats ? topAreaLabels(Object.entries(stats.areaCounts).map(([key, count]) => ({ key, name: areaNameOf(key), hue: areaHueOf(key), count }))) : null),
    [stats, areaHueOf, areaNameOf],
  );
```

```bash
npx tsc --noEmit
grep -n "myArea\|MISC_AREA\|내 Area" src/app/graph/graph3-client.tsx src/graph/query2.ts src/graph/singularity.ts src/graph/area-legend.ts src/graph/map-stats.ts src/insights/venue-card.ts src/app/graph/venue-card.tsx
```
Expected: tsc 출력 없음(`.next/types` 낡은 2줄은 무시). grep 0줄. 범례 import와 삽입은 T7 몫이므로 이 시점의 graph3-client는 anchor-legend를 모른다.

- [ ] **Step 10: 통과·전량·커밋**

```bash
npx vitest run tests/graph tests/insights/venue-card.test.ts
npx vitest run --maxWorkers=4
npx tsc --noEmit
```
Expected: 전부 PASS. 전량은 기준선(T5 직후) 대비 **+5 it · +1 파일**이다(query2 −1 · area-legend +1 · singularity +1 · venue-card +1 · anchor-cluster +3). 실패 0, tsc 출력 없음.

`.superpowers/sdd/2026-09-24-anchor-bundle/cm-T6.txt`(Write 도구 — BOM 없음):

```
feat(graph): 지도 노드가 앵커 소속을 든다 — 집계 키 anchorId · cluster 극점 배치

G2Node myArea* → anchorId/anchorSlug/anchorName/anchorHue/anchorSims(loadPaperAnchors 1회). 섹터·범례
분야색·통계 도넛·출처 카드의 그룹 키는 anchorId(잔여 RESIDUAL_ANCHOR.key)라, 이름이 같은 개념·태스크
앵커가 합쳐지지 않는다. 통계 도넛(map-stats)도 같은 로더라 범례≡도넛 계약이 유지된다. 계보 소섹터는
(앵커, 태스크) 쌍이다 — 한 태스크의 논문이 여러 앵커에 흩어져도 섹터 = 앵커. cluster 모드는 재료 있는
앵커가 ≥1이면 극점 배치(잔여 띠 = PCA 외곽 반지름)와 극점 라벨, 아니면 현행 PCA. 테스트 픽스처는
tests/helpers/anchors.ts 한 벌(현재 임베딩 모델로 심는다).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add tests/helpers/anchors.ts src/graph/query2.ts src/graph/singularity.ts src/graph/area-legend.ts src/graph/map-stats.ts src/graph/anchor-cluster.ts src/insights/venue-card.ts src/app/graph/venue-card.tsx src/app/command-palette.tsx src/app/api/graph/cluster/route.ts src/app/graph/graph3-client.tsx tests/graph/query2.test.ts tests/graph/area-legend.test.ts tests/graph/map-stats.test.ts tests/graph/singularity.test.ts tests/graph/anchor-cluster.test.ts tests/insights/venue-card.test.ts
git commit -F .superpowers/sdd/2026-09-24-anchor-bundle/cm-T6.txt
```


### Task 7: /graph 앵커 범례 패널

**목표:** /graph 컨트롤 창에 앵커 관리 범례를 둔다(A6 — 순서와 색은 결과가 보이는 그래프에서 고른다). 앵커를 position 순으로 보이고, 행마다 색견본·이름(엔티티 링크)·편수·애매 수를 싣는다. ▲▼로 순서를 바꾸고(PATCH — 색이 따라 바뀐다), [내리기](DELETE)로 뺀다. 겹침 경고와 승격 제안 [올리기](POST)도 보인다. 앵커가 0개면 안내 한 줄을 보인다. 대상이 사라진 앵커(`slug === ""`)는 링크 없이 "[삭제된 개념]"·"[삭제된 태스크]"와 [내리기]만 보인다(M21). 데이터는 `GET /api/anchors` 한 번이다(R10 — 로더 부산물을 그대로 쓰고 클라는 계산하지 않는다, A7). 앵커를 바꾼 뒤에는 범례를 다시 읽고 `router.refresh()`를 부른다. 그러면 서버가 노드 색·섹터·군집 좌표를 다시 계산한다(T6 블록 B의 "graph마다 한 번" 가드가 새 극점을 받는다).

**Files:**
- Modify: `src/app/anchor-ui.ts` — 머리 import 2줄 · 파일 끝에 범례용 순수 함수와 GET·PATCH 래퍼(R21 — T5 파일 확장)
- Create: `src/app/graph/anchor-legend.tsx` — `"use client"` 범례(표시 `AnchorLegendView` + 상태 `AnchorLegend`)
- Modify: `src/app/graph/graph3-client.tsx` — import 1줄(T6가 넣은 `import type { ClusterPole } …` 다음) · `<LegendPanel …/>` 바로 위에 `<AnchorLegend />` 삽입(M18)
- Test (Modify): `tests/home/anchor-ui.test.ts`(import 교체 + describe 1개 · 3 it)
- Test (Create): `tests/home/anchor-legend-render.test.tsx`(3 it)

**Interfaces:**
- Consumes(T1, `@/anchors/vocab` — 순수): `ANCHOR_MAX` · `AMBIGUOUS_MARGIN` · `OVERLAP_WARN` · `type AnchorKind`.
- Consumes(T2 — 타입만): `type AnchorStat`·`type AssignOutput`(`@/anchors/assign`) · `type Proposal`(`@/anchors/proposals`).
- Consumes(T3 API): `GET /api/anchors` → 200 `{ anchors: AnchorStat[], overlaps, proposals: Proposal[], residualCount, paperCount }` · `PATCH /api/anchors/order {ids}` → 200 `{ok:true}` | 400 `{error}` · `POST /api/anchors` · `DELETE /api/anchors/[id]`. 대상이 사라진 앵커는 로더가 `slug: ""`·`noMaterial: true`·자리표시 이름으로 싣는다(R1·R12).
- Consumes(T5, `@/app/anchor-ui`): `anchorAdd` · `anchorRemove` · `anchorErrorText`.
- Consumes(기존): `apiCall`·`type EntityApiResult`(`@/app/entity-refresh-client` — PATCH 지원, GET은 없어 직접 fetch한다).
- Produces(`src/app/anchor-ui.ts` 추가분): `type AnchorsState` · `anchorStateFetch(): Promise<EntityApiResult<AnchorsState>>` · `anchorReorder(ids)` · `moveInOrder(ids, id, dir)` · `overlapLines(state)` · `anchorEntityHref(kind, slug): string | null`(slug가 `""`이면 null) · `ANCHOR_GONE_LABEL: Record<AnchorKind, string>` · `legendRowState(a): "gone" | "empty" | "live"`.
- Produces(`src/app/graph/anchor-legend.tsx`): `AnchorLegendView(props)`(표시 — 정적 렌더 테스트 경계) · `AnchorLegend()`(fetch·상태·refresh).

**결정 기록:**
- 표시(`AnchorLegendView`)와 상태(`AnchorLegend`)를 나눈다. 표시는 props만 받아 router도 fetch도 없으므로 정적 렌더로 테스트한다.
- 행 상태는 셋이다(`legendRowState`). `gone`은 `slug === ""`(엔티티가 없거나 비활성이라 로더가 자리표시를 실은 행 — R1·R12)이다. 링크를 만들지 않고(`/concepts/` 빈 경로 금지 — M21) "[삭제된 개념]"을 보이며, ▲▼와 편수 없이 강조한 [내리기]만 둔다. `empty`는 엔티티는 살아 있으나 재료가 0인 행(링크 논문 0 ∧ 정의 임베딩 대기)이다. 링크를 두고 "재료 없음"을 보인다. `live`는 나머지다.
- ▲는 첫 행에서, ▼는 끝 행에서 비활성이다. 이웃과 자리를 바꾼 전체 id 목록을 PATCH한다(T3 `reorderAnchors`는 현재 집합과 정확히 같은 목록만 받는다).
- 승격 제안 [올리기]는 앵커가 6개면 비활성이다. 경쟁으로 409가 오면 `anchorErrorText`가 문구를 바꾼다.
- 빈 상태 안내는 "앵커를 정하세요 — 아래 제안 또는 개념·태스크 페이지에서"다(스펙 §3 앵커 0). 서재 쪽 안내 한 줄은 T8 몫이다(M15).
- 범례는 모드와 무관하게 컨트롤 창에 늘 있다. 기본은 펼침(`<details open>`)이다. 아래 기존 `LegendPanel`(인코딩 범례, 기본 접힘)과 겹치지 않는다.
- 색은 새로 만들지 않는다. 색견본은 로더가 준 `a.hue`(= `hueForPosition`)이고, 나머지는 기존 CSS 변수와 컨트롤 창 리터럴(`#cbd2ea`)을 쓴다.

---

- [ ] **Step 0: 전제 확인(없으면 멈추고 보고)**

```bash
grep -n "export function anchorAdd\|export function anchorRemove\|export function anchorErrorText" src/app/anchor-ui.ts
grep -n "export async function GET" src/app/api/anchors/route.ts
ls src/app/api/anchors/order/route.ts
grep -n "import type { ClusterPole }\|<LegendPanel mode={mode}" src/app/graph/graph3-client.tsx
```
Expected: T5 래퍼 셋, GET 라우트, order 라우트, T6가 넣은 `ClusterPole` import와 `LegendPanel` 줄이 보인다.

- [ ] **Step 1: 범례 순수층 실패 테스트** — `tests/home/anchor-ui.test.ts`

머리 import `import { ANCHOR_FULL_HINT, anchorErrorText, anchorToggleProps, anchorToggleView } from "@/app/anchor-ui";`를 교체한다.

```ts
import {
  ANCHOR_FULL_HINT, ANCHOR_GONE_LABEL, anchorEntityHref, anchorErrorText, anchorToggleProps, anchorToggleView,
  legendRowState, moveInOrder, overlapLines,
} from "@/app/anchor-ui";
import type { AnchorStat } from "@/anchors/assign";
```

파일 끝에 추가한다.

```ts

describe("범례 순수층(T7)", () => {
  const stat = (over: Partial<AnchorStat>): AnchorStat =>
    ({ id: "a", name: "Reasoning", slug: "reasoning", kind: "task", position: 0, hue: "#6f9dff", count: 3, ambiguous: 0, noMaterial: false, ...over });

  it("moveInOrder — 이웃과 자리 바꿈, 끝에서 밖으로·모르는 id는 그대로", () => {
    expect(moveInOrder(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moveInOrder(["a", "b", "c"], "b", 1)).toEqual(["a", "c", "b"]);
    expect(moveInOrder(["a", "b"], "a", -1)).toEqual(["a", "b"]);
    expect(moveInOrder(["a", "b"], "zz", 1)).toEqual(["a", "b"]);
  });

  it("overlapLines — 앵커 이름 쌍 + 소수 2자리", () => {
    const anchors = [stat({ id: "x", name: "Reasoning" }), stat({ id: "y", name: "LLM" })];
    expect(overlapLines({ anchors, overlaps: [{ a: "x", b: "y", sim: 0.912 }] })).toEqual(["Reasoning ↔ LLM 거의 같은 축(0.91)"]);
  });

  it("anchorEntityHref·legendRowState — 삭제된 대상(slug '')은 링크 없음·gone, 재료 0은 empty(M21)", () => {
    expect(anchorEntityHref("method", "cot")).toBe("/concepts/cot");
    expect(anchorEntityHref("task", "reasoning")).toBe("/tasks/reasoning");
    expect(anchorEntityHref("method", "")).toBeNull();
    expect(legendRowState(stat({ slug: "", name: "(삭제된 개념)", kind: "method", noMaterial: true, count: 0 }))).toBe("gone");
    expect(legendRowState(stat({ noMaterial: true, count: 0 }))).toBe("empty");
    expect(legendRowState(stat({}))).toBe("live");
    expect(ANCHOR_GONE_LABEL).toEqual({ method: "[삭제된 개념]", task: "[삭제된 태스크]" });
  });
});
```

```bash
npx vitest run tests/home/anchor-ui.test.ts
```
Expected: FAIL. 새 export가 없다(T5 it 6개는 import 실패로 함께 빨갛다).

- [ ] **Step 2: `src/app/anchor-ui.ts` — 범례 몫 추가**

머리 import 두 줄(`import { ANCHOR_MAX, type AnchorKind } …`·`import { apiCall, …} …`) 다음에 추가한다(타입만 — 클라 번들 규율).

```ts
import type { AnchorStat, AssignOutput } from "@/anchors/assign";
import type { Proposal } from "@/anchors/proposals";
```

파일 끝에 추가한다.

```ts

// ── /graph 범례(T7) 몫 ─────────────────────────────────────────────────────────

/** GET /api/anchors 응답 = 로더 부산물 그대로(A7 — 클라는 계산하지 않는다). 경로는 이것 하나다(R10). */
export type AnchorsState = {
  anchors: AnchorStat[]; overlaps: AssignOutput["overlaps"]; proposals: Proposal[]; residualCount: number; paperCount: number;
};

/** GET /api/anchors — apiCall은 GET을 받지 않아(POST·DELETE·PATCH 전용) 같은 반환 형상으로 직접 부른다. */
export async function anchorStateFetch(): Promise<EntityApiResult<AnchorsState>> {
  try {
    const res = await fetch("/api/anchors", { cache: "no-store" });
    const data = (await res.json().catch(() => ({}))) as AnchorsState & { error?: string };
    if (!res.ok) return { ok: false, error: data.error ?? `요청 실패 (HTTP ${res.status})` };
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** PATCH /api/anchors/order — ids는 현재 집합과 정확히 같아야 한다(T3 400 mismatch). 순서 = 색(R2). */
export function anchorReorder(ids: readonly string[]): Promise<EntityApiResult<{ ok: true }>> {
  return apiCall<{ ok: true }>("/api/anchors/order", "PATCH", { ids: [...ids] });
}

/** 순서 한 칸 이동 — 끝 밖·모르는 id는 그대로(범례 버튼은 끝에서 비활성이라 도달하지 않는다). */
export function moveInOrder(ids: readonly string[], id: string, dir: -1 | 1): string[] {
  const out = [...ids];
  const i = out.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= out.length) return out;
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** 겹침 경고 줄(A9 — 막지 않고 경고). 문턱(OVERLAP_WARN)은 로더가 이미 걸렀다. */
export function overlapLines(state: Pick<AnchorsState, "anchors" | "overlaps">): string[] {
  const name = new Map(state.anchors.map((a) => [a.id, a.name]));
  return state.overlaps.map((o) => `${name.get(o.a) ?? "?"} ↔ ${name.get(o.b) ?? "?"} 거의 같은 축(${o.sim.toFixed(2)})`);
}

/** 엔티티 페이지 경로. slug가 빈 문자열(대상이 사라진 앵커 — 판정 R1·R12)이면 null: 빈 경로 링크를 만들지 않는다(M21). */
export function anchorEntityHref(kind: AnchorKind, slug: string): string | null {
  if (slug === "") return null;
  return kind === "method" ? `/concepts/${slug}` : `/tasks/${slug}`;
}

/** 대상이 사라진 앵커 행의 표시(로더의 자리표시 이름 대신 — 범례가 [내리기]를 권한다). */
export const ANCHOR_GONE_LABEL: Record<AnchorKind, string> = { method: "[삭제된 개념]", task: "[삭제된 태스크]" };

/**
 * 범례 행 상태 셋. gone = 대상 엔티티가 없거나 비활성(로더가 slug ""로 싣는다 — 링크·순서 없이 [내리기]만) ·
 * empty = 엔티티는 살아 있으나 재료 0(링크 논문 0 ∧ 정의 임베딩 대기 — 다음 큐레이션 회차가 채울 수 있다) · live.
 */
export function legendRowState(a: Pick<AnchorStat, "slug" | "noMaterial">): "gone" | "empty" | "live" {
  if (a.slug === "") return "gone";
  return a.noMaterial ? "empty" : "live";
}
```

```bash
npx vitest run tests/home/anchor-ui.test.ts
```
Expected: PASS(9 — T5 6 + 이번 3).

- [ ] **Step 3: 범례 렌더 실패 테스트** — `tests/home/anchor-legend-render.test.tsx`

```tsx
/** AnchorLegendView 정적 렌더(앵커 묶음 §3 /graph 범례) — 상태만 받는 표시층이라 router·fetch 없음. */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AnchorLegendView } from "@/app/graph/anchor-legend";
import type { AnchorsState } from "@/app/anchor-ui";

const noop = () => {};
const render = (state: AnchorsState) => renderToStaticMarkup(
  <AnchorLegendView state={state} busy={false} msg={null} onMove={noop} onRemove={noop} onPromote={noop} />,
);
const stat = (id: string, name: string, position: number, over: Partial<AnchorsState["anchors"][number]> = {}) =>
  ({ id, name, slug: name.toLowerCase(), kind: "task" as const, position, hue: "#6f9dff", count: 10, ambiguous: 0, noMaterial: false, ...over });
const proposal = { kind: "method" as const, entityId: "m1", name: "Chain of Thought", slug: "cot", residualCount: 4 };
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

describe("AnchorLegendView", () => {
  it("앵커 0 — 안내 한 줄 + 제안 [올리기](엔티티 링크)", () => {
    const html = render({ anchors: [], overlaps: [], proposals: [proposal], residualCount: 96, paperCount: 96 });
    expect(html).toContain("앵커를 정하세요");
    expect(html).toContain("앵커 0/6");
    expect(html).toContain('href="/concepts/cot"');
    expect(html).toContain("Chain of Thought");
    expect(html).toContain(">올리기<");
  });

  it("행 = 색견본·이름(엔티티 링크)·편수·애매 · 첫 행 ▲·끝 행 ▼ 비활성 · 재료 없음 · 겹침 경고", () => {
    const html = render({
      anchors: [stat("a", "Reasoning", 0, { ambiguous: 3 }), stat("b", "Agents", 1, { noMaterial: true, count: 0 })],
      overlaps: [{ a: "a", b: "b", sim: 0.9 }], proposals: [], residualCount: 6, paperCount: 96,
    });
    expect(html).toContain('href="/tasks/reasoning"');
    expect(html).toContain("10편");
    expect(html).toContain("애매 3");
    expect(html).toContain('href="/tasks/agents"'); // 재료 0이어도 엔티티는 살아 있다 — 링크 유지
    expect(html).toContain("재료 없음");
    expect(html).toContain("Reasoning ↔ Agents 거의 같은 축(0.90)");
    expect(count(html, /aria-label="위로" disabled/g)).toBe(1);
    expect(count(html, /aria-label="아래로" disabled/g)).toBe(1);
  });

  it("대상이 사라진 앵커(slug '') — 링크·순서 버튼 없이 [삭제된 개념]과 [내리기]만(M21)", () => {
    const html = render({
      anchors: [stat("c", "(삭제된 개념)", 0, { kind: "method", slug: "", noMaterial: true, count: 0 })],
      overlaps: [], proposals: [], residualCount: 96, paperCount: 96,
    });
    expect(html).toContain("[삭제된 개념]");
    expect(html).toContain(">내리기<");
    expect(html).not.toContain("href=");
    expect(html).not.toContain('aria-label="위로"');
    expect(html).not.toContain("0편");
  });
});
```

```bash
npx vitest run tests/home/anchor-legend-render.test.tsx
```
Expected: FAIL. `@/app/graph/anchor-legend`이 없다.

- [ ] **Step 4: `src/app/graph/anchor-legend.tsx`**

```tsx
"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AMBIGUOUS_MARGIN, ANCHOR_MAX, OVERLAP_WARN, type AnchorKind } from "@/anchors/vocab";
import {
  ANCHOR_GONE_LABEL, anchorAdd, anchorEntityHref, anchorErrorText, anchorRemove, anchorReorder, anchorStateFetch,
  legendRowState, moveInOrder, overlapLines, type AnchorsState,
} from "@/app/anchor-ui";
import type { EntityApiResult } from "@/app/entity-refresh-client";

// /graph 앵커 범례(앵커 묶음 A6 · 스펙 §3) — 순서·색은 결과가 보이는 그래프에서 고른다. 앵커 순서대로 색견본·이름·편수·애매,
// ▲▼ 순서(PATCH — 색이 따라 바뀐다) · [내리기] · 겹침 경고 · 승격 제안 [올리기] · 앵커 0 안내. 데이터는 GET /api/anchors
// (로더 부산물 그대로 — 클라 계산 없음 A7). 갱신 뒤 router.refresh(): 노드 색·섹터·군집 좌표는 서버가 다시 계산한다.
// 대상이 사라진 앵커(slug "" — 판정 R1·R12)는 링크 없이 [삭제된 개념]과 [내리기]만(M21 — 빈 경로 링크 금지).
// 표시(AnchorLegendView)와 상태(AnchorLegend)를 나눈 것은 정적 렌더 테스트 경계다. import는 순수 모듈뿐(클라 번들 규율).

export function AnchorLegendView(props: {
  state: AnchorsState; busy: boolean; msg: string | null;
  onMove: (id: string, dir: -1 | 1) => void; onRemove: (id: string) => void; onPromote: (kind: AnchorKind, entityId: string) => void;
}) {
  const { state, busy, msg, onMove, onRemove, onPromote } = props;
  const muted: React.CSSProperties = { color: "var(--muted)" };
  const gold: React.CSSProperties = { color: "var(--accent-gold)" };
  const mini: React.CSSProperties = {
    fontSize: 10, padding: "0 5px", borderRadius: 4, border: "1px solid var(--border)", background: "transparent",
    color: "#cbd2ea", cursor: busy ? "default" : "pointer",
  };
  const strong: React.CSSProperties = { ...mini, border: "1px solid var(--accent-gold)", color: "var(--accent-gold)" };
  const link: React.CSSProperties = {
    flex: 1, minWidth: 0, color: "inherit", textDecoration: "none", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
  };
  const full = state.anchors.length >= ANCHOR_MAX;
  const last = state.anchors.length - 1;
  const warnings = overlapLines(state);
  return (
    <details open style={{ marginTop: 6, fontSize: 11, color: "#cbd2ea" }}>
      <summary style={{ cursor: "pointer", listStyle: "revert" }}>
        앵커 {state.anchors.length}/{ANCHOR_MAX} <span style={muted}>· 잔여 {state.residualCount}/{state.paperCount}편</span>
      </summary>
      <div style={{ display: "flex", flexDirection: "column", gap: 3, marginTop: 5 }}>
        {state.anchors.length === 0 && (
          <div style={muted}>앵커를 정하세요 — 아래 제안 또는 개념·태스크 페이지에서</div>
        )}
        {state.anchors.map((a, i) => {
          const row = legendRowState(a);
          const href = anchorEntityHref(a.kind, a.slug);
          return (
            <div key={a.id} style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <span style={{ flex: "0 0 8px", width: 8, height: 8, borderRadius: "50%", background: a.hue }} />
              {row === "gone" || href == null
                ? <span style={{ ...link, ...gold }} title={a.name}>{ANCHOR_GONE_LABEL[a.kind]}</span>
                : <a href={href} style={link} title={a.name}>{a.name}</a>}
              {row === "empty" && <span style={gold} title="링크 논문 0 · 정의 임베딩 대기(다음 큐레이션 회차)">재료 없음</span>}
              {row === "live" && <span style={muted}>{a.count}편</span>}
              {row === "live" && a.ambiguous > 0 && (
                <span style={muted} title={`1·2순위 차 < ${AMBIGUOUS_MARGIN}`}>애매 {a.ambiguous}</span>
              )}
              {row !== "gone" && (
                <>
                  <button aria-label="위로" disabled={busy || i === 0} onClick={() => onMove(a.id, -1)} style={mini}>▲</button>
                  <button aria-label="아래로" disabled={busy || i === last} onClick={() => onMove(a.id, 1)} style={mini}>▼</button>
                </>
              )}
              <button disabled={busy} onClick={() => onRemove(a.id)} style={row === "gone" ? strong : mini}>내리기</button>
            </div>
          );
        })}
        {warnings.map((w) => (
          <div key={w} style={gold} title={`centered cosine ≥ ${OVERLAP_WARN}`}>⚠ {w}</div>
        ))}
        {state.proposals.length > 0 && <div style={{ ...muted, marginTop: 3 }}>승격 제안(잔여에 많이 걸린 순)</div>}
        {state.proposals.map((p) => {
          const href = anchorEntityHref(p.kind, p.slug);
          return (
            <div key={`${p.kind}:${p.entityId}`} style={{ display: "flex", alignItems: "center", gap: 5 }}>
              {href ? <a href={href} style={link}>{p.name}</a> : <span style={link}>{p.name}</span>}
              <span style={muted}>{p.kind === "method" ? "개념" : "태스크"} · 잔여 {p.residualCount}편</span>
              <button disabled={busy || full} onClick={() => onPromote(p.kind, p.entityId)} style={mini}>올리기</button>
            </div>
          );
        })}
        {msg && <div style={gold}>{msg}</div>}
      </div>
    </details>
  );
}

export function AnchorLegend() {
  const router = useRouter();
  const [state, setState] = useState<AnchorsState | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const reload = useCallback(async () => {
    const r = await anchorStateFetch();
    if (r.ok) setState(r.data);
    else setMsg(anchorErrorText(r.error));
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  async function run(op: () => Promise<EntityApiResult<unknown>>) {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    const r = await op();
    setBusy(false);
    if (!r.ok) { setMsg(anchorErrorText(r.error)); return; }
    await reload();
    router.refresh(); // 서버가 loadGraph2(→ loadPaperAnchors)를 다시 불러 노드 색·섹터·군집 좌표가 새로 온다
  }

  if (!state) return msg ? <div style={{ fontSize: 11, color: "var(--accent-gold)", marginTop: 6 }}>{msg}</div> : null;
  return (
    <AnchorLegendView
      state={state} busy={busy} msg={msg}
      onMove={(id, dir) => void run(() => anchorReorder(moveInOrder(state.anchors.map((a) => a.id), id, dir)))}
      onRemove={(id) => void run(() => anchorRemove(id))}
      onPromote={(kind, entityId) => void run(() => anchorAdd(kind, entityId))}
    />
  );
}
```

```bash
npx vitest run tests/home/anchor-legend-render.test.tsx
```
Expected: PASS(3).

- [ ] **Step 5: `src/app/graph/graph3-client.tsx` — 범례 삽입(M18)**

T6가 넣은 `import type { ClusterPole } from "@/graph/anchor-cluster";` 다음 줄에 추가한다.

```ts
import { AnchorLegend } from "./anchor-legend";
```

컨트롤 창의 `        <LegendPanel mode={mode} areas={legendAreas} venueFieldColor={venueFieldColor} />` 줄(편집 전 2101행 부근)을 교체한다.

```tsx
        {/* 앵커 범례(앵커 묶음 A6) — 순서·내리기·경고·승격 제안. 모드 무관 상시, 기본 펼침. */}
        <AnchorLegend />
        <LegendPanel mode={mode} areas={legendAreas} venueFieldColor={venueFieldColor} />
```

```bash
npx tsc --noEmit
grep -n "AnchorLegend" src/app/graph/graph3-client.tsx
```
Expected: tsc 출력 없음(`.next/types` 낡은 2줄은 무시). grep 2줄(import·삽입).

- [ ] **Step 6: 통과·전량·커밋**

```bash
npx vitest run tests/home/anchor-ui.test.ts tests/home/anchor-legend-render.test.tsx tests/home/anchor-toggle-render.test.tsx
npx vitest run --maxWorkers=4
npx tsc --noEmit
```
Expected: 전부 PASS. 전량은 기준선(T6 직후) 대비 **+6 it · +1 파일**이고 실패 0. tsc 출력 없음.

`.superpowers/sdd/2026-09-24-anchor-bundle/cm-T7.txt`(Write 도구 — BOM 없음):

```
feat(graph): /graph 컨트롤 창에 앵커 범례 — 순서·내리기·겹침 경고·승격 제안

순서와 색은 결과가 보이는 그래프에서 고른다(A6). GET /api/anchors(로더 부산물 그대로)로 앵커별
색견본·이름·편수·애매를 보이고, ▲▼는 PATCH /api/anchors/order, [내리기]는 DELETE, 승격 제안
[올리기]는 POST다. 앵커 0이면 안내 한 줄. 대상이 사라진 앵커는 링크 없이 [삭제된 개념]과
[내리기]만 보인다. 바꾼 뒤 router.refresh로 노드 색·섹터·군집 극점을 서버가 다시 계산한다.
순수 몫(상태 형상·GET/PATCH 래퍼·순서 이동·경고 줄·행 상태)은 anchor-ui.ts에 더했다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```

```bash
git add src/app/anchor-ui.ts src/app/graph/anchor-legend.tsx src/app/graph/graph3-client.tsx tests/home/anchor-ui.test.ts tests/home/anchor-legend-render.test.tsx
git commit -F .superpowers/sdd/2026-09-24-anchor-bundle/cm-T7.txt
```


### Task 8: 소비처 이전 — 내 Area 조인 → `loadPaperAnchors` (저자·기관·/tasks·허브·서재·하늘·⌘K·팔레트 사본)

T1~T7이 끝난 상태(anchors 표·순수 소속 계산·로더·큐레이터 연동·토글·노드 칸·범례)에서, 그래프 **밖**의 서버 소비처가 아직 읽는 `task_area_map → my_areas` 조인을 전부 앵커 로더로 옮긴다. 표·enum·`src/classify/my-areas.ts`는 **이 태스크에서 지우지 않는다**(R7 — 0054·enum 좁힘·트립와이어는 T9). 끝나면 `@/classify/my-areas`를 import하는 자리는 T9가 지울 셋(`src/app/api/classify/route.ts`·`tests/classify/my-areas.test.ts`·`tests/api/classify-seed-route.test.ts`)만 남는다.

원칙 넷:
1. 논문 → 앵커는 **요청당 `loadPaperAnchors(db)` 1회 + `paperAnchorOf`**(파생 사본 금지). 한 요청에서 로더를 두 함수가 쓰면 호출자가 부르고 `view`를 넘긴다(`institutionTrajectory`·`computeInstitutionSnapshot`·`institutionDetail`·`taskTree`의 선택 인자 `view?`).
2. **키는 `anchorId`**(R17 — 개념·태스크 앵커가 같은 slug여도 갈라진다). 잔여 키는 `RESIDUAL_ANCHOR.key`("residual"). 표시는 `name`, 엔티티 **링크**만 kind+slug(`ENTITY_PAGE_HREF[kind](slug)`), 필터 **파라미터**(`/library?lane=`·`/tasks?area=`)는 anchorId.
3. 잔여는 이름 없는 상태 하나 — 이름·색이 필요한 자리만 `RESIDUAL_ANCHOR.name`·`.hue`를 읽는다(숫자·색 리터럴 금지).
4. 화면 문구 "내 Area" → "앵커".

**Files:**
- Modify: `src/graph/top-authors.ts` · `src/app/authors/page.tsx` · `src/ingest/harvest.ts`(주석 2·코드 1) · `src/institutions/trajectory.ts` · `src/institutions/snapshot.ts`(M11) · `src/verify/institution/prompt.ts`(M11) · `src/classify/lens-queries.ts`(taskTree·taskDetail·institutionDetail) · `src/app/institutions/trajectory-bars.tsx` · `src/app/institutions/[slug]/page.tsx` · `src/db/schema.ts`(InstitutionProfileSnapshot 주석 2줄만) · `src/app/tasks/page.tsx` · `src/app/tasks/[slug]/page.tsx`(56~66행 — M12) · `src/app/papers/[id]/paper-hub-data.ts` · `src/app/papers/[id]/page.tsx` · `src/app/library/page.tsx` · `src/app/library-filters.tsx` · `src/app/api/sky/route.ts` · `src/graph/sky.ts`(주석) · `src/app/api/palette/route.ts` · `src/app/command-palette.tsx`(86행) · `src/graph/view3.ts` · `src/graph/lanes.ts`(주석) · `src/notes/primary-successor.ts`·`src/notes/unlink-auto-link.ts`(주석 — m33)
- Create: `src/app/library-anchors.ts`(서재 칩·행 라벨·빈 상태 순수 조립 — M15) · `tests/papers/paper-hub-anchor.test.ts` · `tests/home/library-anchors.test.ts`
- Test(이전): `tests/graph/top-authors.test.ts` · `tests/institutions/{trajectory,snapshot}.test.ts` · `tests/classify/{lens-queries,lens-queries-institution}.test.ts` · `tests/verify/institution-prompt.test.ts` · `tests/home/institution-blocks-render.test.tsx` · `tests/graph/satellite-encoding.test.ts`
- **무접촉(T6 소유 — R22)**: `src/graph/{area-legend,map-stats,singularity,query2}.ts`·`src/insights/venue-card.ts`·`src/app/graph/graph3-client.tsx`와 그 테스트. **무접촉(T9)**: `src/classify/my-areas.ts`·`src/app/api/classify/route.ts`·`src/notes/note-channels.ts`·schema의 `myAreas`/`taskAreaMap`/enum.

**Interfaces:**
- Consumes: `loadPaperAnchors(db): Promise<AnchorsView>`·`paperAnchorOf(view, paperId): PaperAnchor`·`type AnchorsView`(T3 `@/anchors/load` — 잔여면 `anchorId/name/slug` null, `hue` = `RESIDUAL_HUE`) · `listAnchors(db)`(T3 `@/anchors/store`) · `RESIDUAL_ANCHOR = { key: "residual", slug: "residual", name: "잔여", hue: RESIDUAL_HUE }`·`ANCHOR_HUES`·`RESIDUAL_HUE`·`hueForPosition`(T1 `@/anchors/palette`) · `ANCHOR_MAX`·`type AnchorKind`(T1 `@/anchors/vocab`) · `AnchorStat`(T2 — `{ id, name, slug, kind, position, hue, … }`) · 테스트 헬퍼 `axis(i, dim)`·`seedPaperVector(db, paperId, vector)`·`seedTaskAnchor(db, { slug, name?, paperIds, primary? }) → { taskId, anchorId }`(**T6이 만든** `tests/helpers/anchors.ts` — 벡터 행 `model: embedModelName()`, C5) · T6 중간 상태 `command-palette.tsx` 86행 `anchorName: it.myAreaName,`(m28).
- Produces: `TopAuthors.byAnchor`·`.anchorMeta`(키 anchorId | "residual", 앵커 0이면 둘 다 `{}`) · `institutionTrajectory(db, id, view?)`(area = anchorId | "residual", 정렬 year → 앵커 position, residual 꼬리) · `computeInstitutionSnapshot(db, id, view?)` · `institutionDetail(db, slug, view?)`(`areaMeta` 키 anchorId) · `TaskTreeArea = { key, anchorId, name, hue, count, tasks }` · `taskTree(db, view?)` · `TaskDetail.area: { anchorId, name, hue } | null`(태스크가 앵커 자신일 때만) · `PaperArea = { anchorId, kind, name, slug, hue }` · `PaperTaskChip.anchorId/anchorName` · `AreaChip = { key, name, hue }` · `libraryAnchors(view, paperIds)`·`LIBRARY_NO_ANCHOR_HINT` · `PaletteItem.anchorName`.

커밋 관례(모든 커밋 공통): 적힌 경로만 `git add` → 메시지 파일 `.superpowers/sdd/2026-09-24-anchor-bundle/cm-T8-k.txt`(Write 도구 — UTF-8 BOM 없음) → `git commit -F <그 파일>`. `.superpowers/`는 add하지 않는다.

---

- [ ] **Step 0: 전제 확인(읽기만)**

```bash
grep -n "export const RESIDUAL_ANCHOR" src/anchors/palette.ts                                    # T1 — 1줄(key 칸 포함)
grep -n "export async function loadPaperAnchors\|export function paperAnchorOf\|assign: AssignOutput" src/anchors/load.ts   # T3 — 3줄
grep -nE "export (const axis|async function seedPaperVector|async function seedTaskAnchor)" tests/helpers/anchors.ts # T6 — 3줄
grep -n "embedModelName" tests/helpers/anchors.ts                                                  # C5 — 1줄 이상("test-embed"·"m" 리터럴이면 중단)
grep -n "anchorName: it.myAreaName," src/app/command-palette.tsx                                    # T6 중간 상태 — 1줄
npx tsc --noEmit                                                                                  # 출력 없음(.next/types 낡은 2줄 무시)
npx vitest run --maxWorkers=4 2>&1 | tail -4                                                      # 기준 N tests / F files 기록
```
하나라도 어긋나면 멈추고 코디네이터에 보고한다(앞 태스크 미완).

- [ ] **Step 1: 저자 Top — 실패 테스트**

`tests/graph/top-authors.test.ts`: 2행 `import { eq } from "drizzle-orm";` 삭제, 5~6행을
```ts
import { papers, authors, paperAuthors } from "@/db/schema";
import { RESIDUAL_ANCHOR, hueForPosition } from "@/anchors/palette";
import { ANCHOR_MAX } from "@/anchors/vocab";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";
```
로 바꾸고 8~22행 `mapPaperToArea` 헬퍼를 통째로 삭제한다. 첫 it("전역 목록…")의 마지막 단언 뒤에 한 줄:
```ts
    expect(result.byAnchor).toEqual({}); // 앵커 0 → 잔여 절 = 전역과 같은 목록이라 싣지 않는다
```
`it("byMyArea: …")` 전체를 교체:
```ts
  it("byAnchor: 앵커별 top은 그 앵커 소속 논문 저자만 · 키 = anchorId · 잔여는 'residual' 절(앵커 ≥1일 때) · anchorMeta는 앵커 순서", async () => {
    const db = await createTestDb();
    const mk = async (title: string) => (await db.insert(papers).values({ title, status: "ready" }).returning())[0];
    const pNlp1 = await mk("NLP1"); const pNlp2 = await mk("NLP2"); const pVis = await mk("Vis1"); const pOther = await mk("Other");
    // 축 단위 벡터 — 같은 축 = 그 앵커 1.0, 다른 축 = 음수(평균 제거 코사인). pOther는 어느 앵커와도 문턱 미달 → 잔여.
    for (const p of [pNlp1, pNlp2]) await seedPaperVector(db, p.id, axis(0, 3));
    await seedPaperVector(db, pVis.id, axis(1, 3));
    await seedPaperVector(db, pOther.id, axis(2, 3));
    const lm = await seedTaskAnchor(db, { slug: "language-modeling", name: "Language Modeling", paperIds: [pNlp1.id, pNlp2.id] });
    const vis = await seedTaskAnchor(db, { slug: "image-classification", name: "Image Classification", paperIds: [pVis.id] });
    const [aA] = await db.insert(authors).values({ name: "Author A", slug: "author-a", s2AuthorId: "s2a", citationCount: 1000 }).returning();
    const [aB] = await db.insert(authors).values({ name: "Author B", slug: "author-b", s2AuthorId: "s2b", citationCount: 500 }).returning();
    const [aC] = await db.insert(authors).values({ name: "Author C", slug: "author-c" }).returning();
    await db.insert(paperAuthors).values([
      { paperId: pNlp1.id, authorId: aA.id, position: 0 }, { paperId: pNlp2.id, authorId: aA.id, position: 0 },
      { paperId: pNlp1.id, authorId: aB.id, position: 1 }, { paperId: pVis.id, authorId: aB.id, position: 0 },
      { paperId: pOther.id, authorId: aC.id, position: 0 },
    ]);
    const r = await topAuthors(db);
    expect(r.byAnchor[lm.anchorId].map((x) => [x.authorId, x.papers])).toEqual([[aA.id, 2], [aB.id, 1]]);
    expect(r.byAnchor[vis.anchorId].map((x) => x.authorId)).toEqual([aB.id]);
    expect(r.byAnchor[RESIDUAL_ANCHOR.key].map((x) => x.authorId)).toEqual([aC.id]);
    expect(r.anchorMeta[lm.anchorId]).toEqual({ name: "Language Modeling", hue: hueForPosition(0), position: 0 });
    expect(r.anchorMeta[vis.anchorId].hue).toBe(hueForPosition(1));
    expect(r.anchorMeta[RESIDUAL_ANCHOR.key]).toEqual({ name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue, position: ANCHOR_MAX });
  });
```
Run: `npx vitest run tests/graph/top-authors.test.ts` → FAIL(`byAnchor` 없음).

- [ ] **Step 2: top-authors·저자 페이지·수확 구현 → 통과 → 커밋**

`src/graph/top-authors.ts` 전체를 교체:
```ts
import { authors, paperAuthors } from "@/db/schema";
import type { Db } from "@/db/client";
import { loadPaperAnchors, paperAnchorOf } from "@/anchors/load";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { ANCHOR_MAX } from "@/anchors/vocab";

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

export type TopAuthors = {
  global: TopAuthorRow[];
  // 앵커 묶음: 구 byMyArea(내 Area slug 키)를 대체. 키 = anchorId | RESIDUAL_ANCHOR.key — slug가 아닌 이유는
  // 개념 앵커와 태스크 앵커가 같은 slug를 가질 수 있어서다(R17). 잔여는 앵커가 1개 이상일 때만 한 절로 싣는다
  // (앵커 0이면 모든 논문이 잔여라 그 절이 전역과 같은 목록 — 싣지 않는다).
  byAnchor: Record<string, TopAuthorRow[]>;
  // 키 → 표시명·색·순서(페이지 헤더 라벨·색점). 잔여는 position = ANCHOR_MAX(앵커 뒤 꼬리).
  anchorMeta: Record<string, { name: string; hue: string; position: number }>;
};

/** 저자 Top10(전역+앵커별) — §2.2 소비.
 * paperAuthors·authors 전량 + 앵커 로더 1회(loadPaperAnchors — 소속은 저장하지 않고 읽기 시 계산) 뒤 TS 집계.
 * 논문의 앵커 = paperAnchorOf(평균 제거 코사인 1순위, 문턱 미달·벡터 없음 = 잔여).
 * 정렬: 코퍼스 논문 수 내림차순 → 동률은 authors.citationCount(null=0) 내림차순 → 이름 오름차순(결정성). */
export async function topAuthors(db: Db, limit = 10): Promise<TopAuthors> {
  const allPaperAuthors = await db.select().from(paperAuthors);
  const allAuthors = await db.select().from(authors);
  const authorMap = new Map(allAuthors.map((a) => [a.id, a]));
  const view = await loadPaperAnchors(db);
  const keyOf = (paperId: string) => paperAnchorOf(view, paperId).anchorId ?? RESIDUAL_ANCHOR.key;

  // 저자별 코퍼스 논문 수 집계 (전역)
  const globalCount = new Map<string, number>();
  for (const pa of allPaperAuthors) {
    globalCount.set(pa.authorId, (globalCount.get(pa.authorId) ?? 0) + 1);
  }

  // 앵커별 저자 논문 수 집계: 앵커 키 → authorId → count (잔여도 한 키)
  const anchorCount = new Map<string, Map<string, number>>();
  for (const pa of allPaperAuthors) {
    const key = keyOf(pa.paperId);
    if (!anchorCount.has(key)) anchorCount.set(key, new Map());
    const m = anchorCount.get(key)!;
    m.set(pa.authorId, (m.get(pa.authorId) ?? 0) + 1);
  }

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

  // 정렬 함수: 논문 수 내림차순 → citationCount 내림차순 → 이름 오름차순
  function sortRows(rows: TopAuthorRow[]): TopAuthorRow[] {
    return rows.sort((a, b) => {
      if (b.papers !== a.papers) return b.papers - a.papers;
      const aCC = a.citationCount ?? 0;
      const bCC = b.citationCount ?? 0;
      if (bCC !== aCC) return bCC - aCC;
      return a.name.localeCompare(b.name);
    });
  }

  const globalRows = sortRows(
    [...globalCount.entries()].map(([authorId, count]) => toRow(authorId, count))
  ).slice(0, limit);

  // 앵커별 Top — 앵커 position 순(결정적) + 잔여 꼬리. 저자 있는 절만.
  const byAnchor: Record<string, TopAuthorRow[]> = {};
  const anchorMeta: TopAuthors["anchorMeta"] = {};
  if (view.anchors.length === 0) return { global: globalRows, byAnchor, anchorMeta };
  const ordered = [
    ...view.anchors.map((a) => ({ key: a.id, name: a.name, hue: a.hue, position: a.position })),
    { key: RESIDUAL_ANCHOR.key, name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue, position: ANCHOR_MAX },
  ];
  for (const g of ordered) {
    const m = anchorCount.get(g.key);
    if (!m) continue;
    const rows = sortRows([...m.entries()].map(([authorId, count]) => toRow(authorId, count))).slice(0, limit);
    if (rows.length > 0) {
      byAnchor[g.key] = rows;
      anchorMeta[g.key] = { name: g.name, hue: g.hue, position: g.position };
    }
  }
  return { global: globalRows, byAnchor, anchorMeta };
}
```

`src/app/authors/page.tsx`: 9행 `import { MISC_AREA } from "@/classify/my-areas";` → `import { RESIDUAL_ANCHOR } from "@/anchors/palette";`. 98행 주석부터 `.map` 블록이 닫히는 `})}`(`</main>` 바로 위)까지를 교체:
```tsx
      {/* 앵커 묶음: 내 Area별 → 앵커별(잔여 꼬리). 키 = anchorId | "residual", 색·라벨·순서는 topAuthors.anchorMeta. */}
      {Object.keys(result.byAnchor)
        .sort((a, b) => (result.anchorMeta[a]?.position ?? 99) - (result.anchorMeta[b]?.position ?? 99))
        .map((key) => {
          const meta = result.anchorMeta[key];
          return (
            <section key={key} style={{ marginBottom: "2rem" }}>
              <h2 style={{ fontSize: 16, marginBottom: 8, display: "flex", alignItems: "center", gap: 8 }}>
                <span
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: "50%",
                    background: meta?.hue ?? RESIDUAL_ANCHOR.hue,
                    display: "inline-block",
                    flexShrink: 0,
                  }}
                />
                {meta?.name ?? RESIDUAL_ANCHOR.name}
              </h2>
              <AuthorTable rows={result.byAnchor[key]} />
            </section>
          );
        })}
```

`src/ingest/harvest.ts`: Edit `replace_all` — `전역+내 Area별` → `전역+앵커별`(104·125행 두 곳). 110행 `for (const row of [top.global, ...Object.values(top.byMyArea)].flat()) {` → `for (const row of [top.global, ...Object.values(top.byAnchor)].flat()) {`. (앵커 0이면 `byAnchor`가 `{}`라 수확 대상 = 전역 Top ∪ 서재 3편+ — 기존 harvest 테스트의 대상 집합 불변.)

```bash
npx vitest run --maxWorkers=4 tests/graph/top-authors.test.ts tests/ingest/harvest.test.ts tests/jobs/harvest-runner.test.ts tests/api/harvest-route.test.ts   # PASS
npx tsc --noEmit                                                                                                                                                # 이 세 파일 관련 0
```

`cm-T8-1.txt`:
```
refactor(authors): 저자 Top 앵커별로 — byMyArea → byAnchor(키 anchorId · 잔여 꼬리)

소속은 loadPaperAnchors 1회에서 읽는다(저장 없음). 키가 slug가 아니라 anchorId인 이유:
개념·태스크 앵커가 같은 slug를 가질 수 있다. 앵커 0이면 잔여 절이 전역과 같아 싣지 않는다
— 수확 대상(authorProfileTargets)은 앵커가 생기기 전과 같다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```
```bash
git add src/graph/top-authors.ts src/app/authors/page.tsx src/ingest/harvest.ts tests/graph/top-authors.test.ts
git commit -F .superpowers/sdd/2026-09-24-anchor-bundle/cm-T8-1.txt
```

- [ ] **Step 3: 기관 궤적·스냅샷·상세·프롬프트 — 실패 테스트**

`tests/institutions/trajectory.test.ts` 1~16행(import·`areaTask` 헬퍼)과 두 it를 교체(파일 전체):
```ts
// tests/institutions/trajectory.test.ts
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { paperTasks } from "@/db/schema";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import { institutionTrajectory } from "@/institutions/trajectory";
import { loadPaperAnchors } from "@/anchors/load";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";

describe("institutionTrajectory — 연도 × 앵커(anchorId · 잔여 = residual 꼬리) (§7)", () => {
  it("키 = anchorId · 비primary 링크도 소속 재료 · 벡터 없음·문턱 미달 = residual · 연도 asc → 앵커 position asc(residual 꼬리) · view 주입 = 자체 로드", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "Google", g);
    const a = await seedAuthorRow(db, "a");
    const mk = async (title: string, date: string | null) => { const p = await seedPaper(db, { title, date }); await linkAuthor(db, p, a, 0, "Google"); return p; };
    const p1 = await mk("P1", "2023-01-01"); const p2 = await mk("P2", "2023-05-01"); const p3 = await mk("P3", "2023-06-01");
    const p4 = await mk("P4", "2024-01-01"); const p5 = await mk("P5", "2024-02-01");
    await mk("P6", "2024-03-01");     // 벡터 없음 → residual(R3)
    await mk("P-nodate", null);        // 연도 없음 → 궤적 제외
    for (const p of [p1, p2, p5]) await seedPaperVector(db, p, axis(0, 3));
    await seedPaperVector(db, p3, axis(1, 3));
    await seedPaperVector(db, p4, axis(2, 3));  // 어느 앵커와도 문턱 미달 → residual
    const lm = await seedTaskAnchor(db, { slug: "language-modeling", paperIds: [p1, p2] });    // position 0
    await db.insert(paperTasks).values({ paperId: p5, taskId: lm.taskId, isPrimary: false });  // 비primary도 링크 재료
    const ic = await seedTaskAnchor(db, { slug: "image-classification", paperIds: [p3] });     // position 1
    await rebuildPaperInstitutions(db);
    const expected = [
      { year: "2023", area: lm.anchorId, count: 2 },
      { year: "2023", area: ic.anchorId, count: 1 },
      { year: "2024", area: lm.anchorId, count: 1 },
      { year: "2024", area: RESIDUAL_ANCHOR.key, count: 2 },
    ];
    expect(await institutionTrajectory(db, g)).toEqual(expected);
    expect(await institutionTrajectory(db, g, await loadPaperAnchors(db))).toEqual(expected);
  });

  it("흡수된 기관 id로 물으면 흡수처의 궤적(합산) · 앵커 0이면 전부 residual · 링크 없는 기관은 []", async () => {
    const db = await createTestDb();
    const meta = await seedInstitution(db, "meta");
    const fair = await seedInstitution(db, "fair", { mergedIntoId: meta });
    await seedAlias(db, "FAIR", fair);
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, await seedPaper(db, { title: "P", date: "2022-01-01" }), a, 0, "FAIR");
    await rebuildPaperInstitutions(db);
    expect(await institutionTrajectory(db, fair)).toEqual([{ year: "2022", area: RESIDUAL_ANCHOR.key, count: 1 }]);
    expect(await institutionTrajectory(db, meta)).toEqual([{ year: "2022", area: RESIDUAL_ANCHOR.key, count: 1 }]);
    expect(await institutionTrajectory(db, await seedInstitution(db, "empty"))).toEqual([]);
  });
});
```

`tests/institutions/snapshot.test.ts`: 34행 → `expect(s.byYearArea).toEqual({ "2023": { residual: 1 }, "2024": { residual: 1 } }); // 앵커 0 → 전부 잔여(RESIDUAL_ANCHOR.key)`. 첫 describe 끝(둘째 it 뒤)에 추가(import에 `import { loadPaperAnchors } from "@/anchors/load";`·`import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";`):
```ts
  it("byYearArea 안쪽 키 = anchorId(앵커 묶음) · 넘긴 view와 스스로 부른 로더가 같은 결과", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "Google", g);
    const bob = await seedAuthorRow(db, "bob", { name: "Bob" });
    const p1 = await seedPaper(db, { title: "P1", date: "2023-01-01" });
    const p2 = await seedPaper(db, { title: "P2", date: "2023-02-01" });
    await linkAuthor(db, p1, bob, 0, "Google"); await linkAuthor(db, p2, bob, 0, "Google");
    await seedPaperVector(db, p1, axis(0, 2)); await seedPaperVector(db, p2, axis(1, 2));
    const lm = await seedTaskAnchor(db, { slug: "language-modeling", paperIds: [p1] });
    await rebuildPaperInstitutions(db);
    const s = await computeInstitutionSnapshot(db, g);
    expect(s.byYearArea).toEqual({ "2023": { [lm.anchorId]: 1, residual: 1 } });
    expect((await computeInstitutionSnapshot(db, g, await loadPaperAnchors(db))).byYearArea).toEqual(s.byYearArea);
  });
```
(파일 머리 import에 `seedAlias`·`seedAuthorRow`·`seedPaper`·`linkAuthor`·`seedInstitution`·`rebuildPaperInstitutions`가 이미 있다 — 없으면 첫 it과 같은 출처에서 더한다.)

`tests/classify/lens-queries-institution.test.ts`: 11~12행 import에서 `myAreas, tasks, paperTasks, taskAreaMap` 삭제(`paperInstitutions, entitySections, jobRuns,`로 끝), 아래 두 줄 추가:
```ts
import { RESIDUAL_ANCHOR, hueForPosition } from "@/anchors/palette";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";
```
`it("유입·유출과 궤적 …")`의 143~146행(myAreas·tasks·taskAreaMap·paperTasks 4줄)과 150~152행 단언 3줄을 교체:
```ts
    // 앵커 묶음: 소속은 벡터+링크에서 읽기 시 계산 — p17만 LLM 앵커 축, 나머지는 문턱 미달(잔여).
    for (const [i, p] of [s.p17, s.p21, s.p23, s.pm].entries()) await seedPaperVector(db, p.id, axis(i, 4));
    const llm = await seedTaskAnchor(db, { slug: "language-modeling", name: "LLM", paperIds: [s.p17.id] });
```
```ts
    expect(d.trajectory).toContainEqual({ year: "2017", area: llm.anchorId, count: 1 });
    expect(d.trajectory.some((t) => t.area === RESIDUAL_ANCHOR.key)).toBe(true); // 2021·2023은 잔여
    expect(d.areaMeta[llm.anchorId]).toEqual({ name: "LLM", hue: hueForPosition(0), position: 0 });
```

`tests/verify/institution-prompt.test.ts`: import에 `papers`는 이미 있다 — `import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";` 추가. `describe("buildInstitutionPrompt — initial/refresh", …)` 끝(refresh it 뒤)에 추가:
```ts
  it("궤적 줄은 앵커 **이름**으로 싣는다 — anchorId(uuid)·'residual' 키는 프롬프트에 없다(앵커 묶음)", async () => {
    const g = await seedLibraryInstitution(db, "google", { name: "Google", papers: 0 });
    const a = await seedLibraryInstitution(db, "deepmind", { name: "Google DeepMind", papers: 3, over: { parentId: g.id } });
    const [other] = await db.insert(papers).values({ title: "other" }).returning();  // 평균 제거가 퇴화하지 않게 다른 축 1편
    for (const id of a.paperIds) await seedPaperVector(db, id, axis(0, 2));
    await seedPaperVector(db, other.id, axis(1, 2));
    const lm = await seedTaskAnchor(db, { slug: "language-modeling", name: "Language Modeling", paperIds: a.paperIds });
    const p = await buildInstitutionPrompt(db, await targetOf((x) => x.mode === "initial"));
    expect(p).toContain("- 2020: Language Modeling 1");
    expect(p).not.toContain(lm.anchorId);
    expect(p).not.toContain("residual");
  });
```

`tests/home/institution-blocks-render.test.tsx`: 62행 `{ year: "2021", area: "misc", count: 1 }` → `{ year: "2021", area: "residual", count: 1 }`. TrajectoryBars it: 제목 `"연도 오름 · 영역 hue · 잔여는 회색·'잔여' 라벨 · 0건이면 블록 생략"`, `// misc·미매핑` 주석 → `// 잔여(areaMeta 밖)`, 그 줄 뒤에 `expect(html).toContain("잔여 1편"); // 조각 title = RESIDUAL_ANCHOR.name`.

Run: `npx vitest run --maxWorkers=4 tests/institutions tests/classify/lens-queries-institution.test.ts tests/verify/institution-prompt.test.ts tests/home/institution-blocks-render.test.tsx` → FAIL(`area`가 slug·"misc", "잔여 1편" 없음, 프롬프트에 "residual").

- [ ] **Step 4: 궤적·스냅샷·상세·막대·기관 페이지·프롬프트 구현 → 통과 → 커밋**

`src/institutions/trajectory.ts` 전체 교체:
```ts
/**
 * 기관 궤적(기관 스펙 §7 institutionTrajectory — D1 "연구 방향 궤적" 재료): paper_institutions × 논문 연도 ×
 * **앵커 소속**(loadPaperAnchors — 저장 없음·읽기 시 계산, 앵커 묶음 A7). 영역 키 = anchorId(R17 — 개념·태스크
 * 앵커가 같은 slug여도 갈라진다), 문턱 미달·벡터 없는 편은 RESIDUAL_ANCHOR.key("residual")로 센다(궤적 막대는 지도
 * 도넛처럼 전량을 설명해야 한다). 연도 없는 편은 축에 놓을 수 없어 제외(paperCount에는 든다 — snapshot.ts).
 * 흡수된 기관 id로 물으면 흡수처의 궤적(재구축이 이미 흡수처로 접었으므로 id만 해소).
 * 정렬: year asc → 앵커 position asc, residual 꼬리(결정론 — 막대·스냅샷 byYearArea·프롬프트가 같은 순서를 본다).
 * view: 한 요청에서 로더를 이미 부른 호출자(institutionDetail·기관 페이지·검증 프롬프트)는 넘겨서 요청당 1회를 지킨다.
 */
import { eq } from "drizzle-orm";
import { paperInstitutions, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { loadPaperAnchors, paperAnchorOf, type AnchorsView } from "@/anchors/load";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { loadInstitutionsById, resolveMerged } from "./rebuild";

export type TrajectoryCell = { year: string; area: string; count: number };

const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** 흡수처 해소된 기관 id — snapshot.ts도 같은 해소를 쓴다. */
export async function resolveInstitutionId(db: Db, institutionId: string): Promise<string> {
  const insts = await loadInstitutionsById(db);
  return resolveMerged(institutionId, new Map([...insts.values()].map((i) => [i.id, i.mergedIntoId] as const)));
}

export async function institutionTrajectory(db: Db, institutionId: string, view?: AnchorsView): Promise<TrajectoryCell[]> {
  const target = await resolveInstitutionId(db, institutionId);
  const linked = await db
    .select({ paperId: paperInstitutions.paperId, publicationDate: papers.publicationDate })
    .from(paperInstitutions)
    .innerJoin(papers, eq(papers.id, paperInstitutions.paperId))
    .where(eq(paperInstitutions.institutionId, target));
  if (linked.length === 0) return [];
  const v = view ?? (await loadPaperAnchors(db));
  const rank = new Map(v.anchors.map((a, i) => [a.id, i] as const));
  const rankOf = (area: string) => rank.get(area) ?? v.anchors.length; // residual(과 모르는 키)는 꼬리

  const counts = new Map<string, TrajectoryCell>();
  for (const l of linked) {
    const year = l.publicationDate?.slice(0, 4);
    if (!year) continue;
    const area = paperAnchorOf(v, l.paperId).anchorId ?? RESIDUAL_ANCHOR.key;
    const key = `${year}|${area}`;
    const cell = counts.get(key) ?? { year, area, count: 0 };
    cell.count += 1;
    counts.set(key, cell);
  }
  return [...counts.values()].sort((a, b) => cmpStr(a.year, b.year) || rankOf(a.area) - rankOf(b.area) || cmpStr(a.area, b.area));
}
```

`src/institutions/snapshot.ts`:
- 7행 ` *                                byYearArea(institutionTrajectory) · topAuthors(편수 desc → name 코드유닛 asc ≤ 10) ·` → ` *                                byYearArea(institutionTrajectory — 안쪽 키 anchorId|"residual": 앵커를 바꾸면 바뀌지만 diff는 바깥 키(연도)만 본다) · topAuthors(편수 desc → name 코드유닛 asc ≤ 10) ·`
- 16행 뒤에 `import type { AnchorsView } from "@/anchors/load";`
- 21행 → `export async function computeInstitutionSnapshot(db: Db, institutionId: string, view?: AnchorsView): Promise<InstitutionProfileSnapshot> {`
- 51행 → `  for (const c of await institutionTrajectory(db, target, view)) {`

`src/db/schema.ts` 339~340행(InstitutionProfileSnapshot 도크 — 이 두 줄만 만진다):
- old ` *  paper_institutions·paper_authors·my_areas에서 계산 — T3). byYearArea의 안쪽 키는 areaSlug 또는 "misc".`
- new ` *  paper_institutions·paper_authors·앵커 소속(loadPaperAnchors)에서 계산 — T3). byYearArea의 안쪽 키는 anchorId 또는 "residual"(앵커 묶음 —`
  ` *  앵커를 바꾸면 안쪽 키가 바뀐다. diffInstitutionSnapshots는 바깥 키(연도)만 비교하므로 잡음이 없고, 저장된 옛 행의 slug·"misc" 키도 같은 이유로 무해).`

`src/classify/lens-queries.ts`(기관 부분만 — taskTree·taskDetail은 Step 6):
- import: 51행 `import { institutionTrajectory } from "@/institutions/trajectory";` 뒤에 `import { loadPaperAnchors, type AnchorsView } from "@/anchors/load";`(Step 6이 `paperAnchorOf`를 이 줄에 더한다)
- 1044행 → `export async function institutionDetail(db: Db, slug: string, view?: AnchorsView): Promise<InstitutionDetail | null> {`
- 1106~1111행을 교체:
```ts
  // ⑤ 궤적 + 색 — 앵커 로더 1회(호출자가 넘기면 재사용 — 기관 페이지가 라이브 스냅샷과 같은 view를 쓴다). 키 = anchorId(R17),
  //   색 = 앵커 position 팔레트(AnchorStat.hue — 새 색 발명 금지). 잔여("residual")는 areaMeta에 싣지 않는다 — 막대가 muted 회색·
  //   RESIDUAL_ANCHOR.name으로 떨군다(trajectory-bars).
  const anchorView = view ?? (await loadPaperAnchors(db));
  const trajectory = await institutionTrajectory(db, inst.id, anchorView);
  const areaMeta: InstitutionDetail["areaMeta"] = {};
  for (const a of anchorView.anchors) areaMeta[a.id] = { name: a.name, hue: a.hue, position: a.position };
```
(`myAreas` import 삭제는 Step 6에서 taskTree와 함께 — 이 커밋에서는 taskTree가 아직 쓴다.)

`src/app/institutions/trajectory-bars.tsx`: 1~3행 주석을
```ts
// 궤적 막대 ⑤(기관 스펙 §8) — 연도(오름) × 앵커 조각(키 anchorId). 폭은 편수 비례, 색은 **앵커 hue**(areaMeta — 앵커 position
// 팔레트, 새 색 발명 금지). areaMeta에 없는 조각(잔여 "residual")은 테마 회색 var(--muted)·RESIDUAL_ANCHOR.name으로
// 떨어뜨린다: 팔레트에 없는 색을 지어내지 않으면서 "어느 앵커에도 안 든 몫"이 눈에 띄지 않게.
```
로, 5행 뒤에 `import { RESIDUAL_ANCHOR } from "@/anchors/palette";`(순수 상수), 22행 → `  const nameOf = (area: string) => areaMeta[area]?.name ?? RESIDUAL_ANCHOR.name;`, 28행 주석 → `        // 조각 순서도 결정론: 앵커 position 오름 → 키 오름(잔여는 뒤).`

`src/app/institutions/[slug]/page.tsx`: 9행 뒤에 `import { loadPaperAnchors } from "@/anchors/load";`. 32행을 교체:
```ts
  // 앵커 로더는 요청당 1회(앵커 묶음) — 상세(궤적·areaMeta)와 라이브 스냅샷(byYearArea)이 같은 view를 본다.
  const anchorView = await loadPaperAnchors(db);
  const detail = await institutionDetail(db, decodeURIComponent(slug), anchorView);
```
53행 → `  const liveSnapshot = await computeInstitutionSnapshot(db, detail.institutionId, anchorView);`

`src/verify/institution/prompt.ts`: 17행 뒤에 `import { loadPaperAnchors } from "@/anchors/load";`·`import { RESIDUAL_ANCHOR } from "@/anchors/palette";`. 103~108행(`// ② 결정론 스냅샷·궤적·서재 논문(T3).`부터 `const trajBlock = …` 두 줄까지)을 교체:
```ts
  // ② 결정론 스냅샷·궤적·서재 논문(T3). 앵커 로더는 1회 — 스냅샷(byYearArea)과 궤적이 같은 view를 본다(앵커 묶음).
  //    궤적 키는 anchorId(R17)라 프롬프트엔 **이름**으로 싣는다(uuid는 모델에게 뜻이 없다) — 잔여는 RESIDUAL_ANCHOR.name.
  const anchorView = await loadPaperAnchors(db);
  const snap = await computeInstitutionSnapshot(db, row.id, anchorView);
  const traj = await institutionTrajectory(db, row.id, anchorView);
  const anchorNameOf = new Map(anchorView.anchors.map((a) => [a.id, a.name] as const));
  const areaLabel = (key: string) => anchorNameOf.get(key) ?? RESIDUAL_ANCHOR.name;
  const byYear = new Map<string, { label: string; count: number }[]>();
  for (const c of traj) byYear.set(c.year, [...(byYear.get(c.year) ?? []), { label: areaLabel(c.area), count: c.count }]);
  const trajBlock = byYear.size === 0 ? "(없음)" : [...byYear.entries()].sort(([a], [b]) => byCodeUnit(a, b))
    .map(([year, cells]) => `- ${year}: ${cells.sort((x, y) => y.count - x.count || byCodeUnit(x.label, y.label)).map((c) => `${c.label} ${c.count}`).join(" · ")}`).join("\n");
```
(`INSTITUTION_PROFILE_VERSION`은 건드리지 않는다 — 아래 미결 1.)

```bash
npx vitest run --maxWorkers=4 tests/institutions tests/classify/lens-queries-institution.test.ts tests/verify tests/home/institution-blocks-render.test.tsx   # PASS
npx tsc --noEmit                                                                                                                                  # 출력 없음
```

`cm-T8-2.txt`:
```
refactor(institutions): 궤적·스냅샷·상세·검증 프롬프트를 앵커로 — 키 anchorId · 잔여 꼬리 · 로더 요청당 1회

institutionTrajectory·computeInstitutionSnapshot·institutionDetail이 view?를 받아 기관 페이지와
검증 프롬프트가 로더를 한 번만 부른다. 궤적 정렬은 앵커 position(잔여 꼬리). 프롬프트는
uuid 대신 앵커 이름으로 궤적을 싣는다. 스냅샷 diff는 연도 키만 보므로 안쪽 키 교체는 잡음이 없다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```
```bash
git add src/institutions/trajectory.ts src/institutions/snapshot.ts src/db/schema.ts src/classify/lens-queries.ts src/app/institutions/trajectory-bars.tsx "src/app/institutions/[slug]/page.tsx" src/verify/institution/prompt.ts tests/institutions/trajectory.test.ts tests/institutions/snapshot.test.ts tests/classify/lens-queries-institution.test.ts tests/verify/institution-prompt.test.ts tests/home/institution-blocks-render.test.tsx
git commit -F .superpowers/sdd/2026-09-24-anchor-bundle/cm-T8-2.txt
```

- [ ] **Step 5: /tasks 트리·태스크 상세 — 실패 테스트**

`tests/classify/lens-queries.test.ts`: 7행 `import { seedMyAreas } from "@/classify/my-areas";` 삭제, 20~21행 `taskAreaMap,`·`myAreas,` 삭제, import 끝에 추가:
```ts
import { RESIDUAL_ANCHOR, hueForPosition } from "@/anchors/palette";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";
```
`seedTree`(33~62행) 교체:
```ts
// 공통 시드: rl 태스크(논문 2편) + lm 태스크(논문 1편) — 둘 다 앵커(rl position 0 · lm position 1). 벡터는 축 단위.
async function seedTree(db: TestDb) {
  const [rlTask] = await db.insert(tasks).values({
    cwcId: "t-rl", name: "reinforcement learning", slug: "reinforcement-learning",
    level: 0, description: "RL description [related](/tasks/policy-gradient).",
  }).returning();
  const [lmTask] = await db.insert(tasks).values({
    cwcId: "t-lm", name: "language modeling", slug: "language-modeling",
    level: 0, description: "LM description.",
  }).returning();

  // rl 논문 2편(피인용 100·50) — 대표작=100편
  const [rlHi] = await db.insert(papers).values({ title: "RL High", citationCount: 100, publicationDate: "2022-05-01" }).returning();
  const [rlLo] = await db.insert(papers).values({ title: "RL Low", citationCount: 50, publicationDate: "2023-01-01" }).returning();
  await db.insert(paperTasks).values({ paperId: rlHi.id, taskId: rlTask.id, isPrimary: true });
  await db.insert(paperTasks).values({ paperId: rlLo.id, taskId: rlTask.id, isPrimary: true });

  // lm 논문 1편
  const [lm1] = await db.insert(papers).values({ title: "LM One", citationCount: 10, publicationDate: "2021-01-01" }).returning();
  await db.insert(paperTasks).values({ paperId: lm1.id, taskId: lmTask.id, isPrimary: true });

  // 앵커 묶음: 소속은 벡터+링크에서 읽기 시 계산(링크는 위 paperTasks가 이미 있다 — 헬퍼엔 빈 paperIds).
  for (const p of [rlHi, rlLo]) await seedPaperVector(db, p.id, axis(0, 2));
  await seedPaperVector(db, lm1.id, axis(1, 2));
  const rlA = await seedTaskAnchor(db, { slug: "reinforcement-learning", paperIds: [] });
  const lmA = await seedTaskAnchor(db, { slug: "language-modeling", paperIds: [] });
  return { rlTask, lmTask, rlHi, rlLo, lm1, rlA, lmA };
}
```
taskTree describe(64~93행) 교체:
```ts
describe("taskTree — 앵커(position順) 절 → 그 앵커 소속 논문의 태스크 · 잔여 절은 꼬리", () => {
  it("절 순서 = 앵커 position · 절 키 = anchorId", async () => {
    const db = await createTestDb();
    const s = await seedTree(db);
    expect((await taskTree(db)).map((a) => a.key)).toEqual([s.rlA.anchorId, s.lmA.anchorId]);
  });

  it("태스크 편수·대표작(피인용 최대)·절 편수(distinct)·절 색", async () => {
    const db = await createTestDb();
    const s = await seedTree(db);
    const rl = (await taskTree(db)).find((a) => a.anchorId === s.rlA.anchorId)!;
    expect([rl.name, rl.hue, rl.count]).toEqual(["reinforcement learning", hueForPosition(0), 2]);
    expect(rl.tasks).toHaveLength(1);
    expect(rl.tasks[0].count).toBe(2);
    expect(rl.tasks[0].topTitle).toBe("RL High"); // 피인용 100 > 50
  });

  it("앵커에 못 든 논문(벡터 없음)의 태스크는 잔여 절(맨 끝)", async () => {
    const db = await createTestDb();
    await seedTree(db);
    const [seg] = await db.insert(tasks).values({ cwcId: "t-seg", name: "image segmentation", slug: "image-segmentation" }).returning();
    const [px] = await db.insert(papers).values({ title: "Seg" }).returning();
    await db.insert(paperTasks).values({ paperId: px.id, taskId: seg.id, isPrimary: true });
    const tree = await taskTree(db);
    const last = tree[tree.length - 1];
    expect({ key: last.key, anchorId: last.anchorId, name: last.name, hue: last.hue })
      .toEqual({ key: RESIDUAL_ANCHOR.key, anchorId: null, name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue });
    expect(last.tasks.map((t) => t.slug)).toEqual(["image-segmentation"]);
  });

  it("논문 없는 태스크는 어느 절에도 없다 · 앵커 0이면 잔여 한 절", async () => {
    const db = await createTestDb();
    await db.insert(tasks).values({ cwcId: "t-empty", name: "empty", slug: "empty-task" });
    const [t] = await db.insert(tasks).values({ cwcId: "t-x", name: "x", slug: "x-task" }).returning();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    await db.insert(paperTasks).values({ paperId: p.id, taskId: t.id, isPrimary: true });
    const tree = await taskTree(db);
    expect(tree.map((a) => a.key)).toEqual([RESIDUAL_ANCHOR.key]);
    expect(tree.flatMap((a) => a.tasks).map((x) => x.slug)).toEqual(["x-task"]);
  });
});
```
taskDetail describe: "존재하지 않는 slug는 null" it의 `await seedMyAreas(db);` 줄 삭제. "설명·내 Area·논문 목록" it: 제목 `"설명·앵커 표지·논문 목록(연도 내림)을 반환한다"`, `const s = await seedTree(db);`로 받고 `expect(d!.area?.slug).toBe("rl-agents");` → `expect(d!.area).toEqual({ anchorId: s.rlA.anchorId, name: "reinforcement learning", hue: hueForPosition(0) });`. 그 it 뒤에 추가:
```ts
  it("앵커가 아닌 태스크는 area null — 소속은 논문 단위라 태스크엔 '대표 앵커'가 없다", async () => {
    const db = await createTestDb();
    await seedTree(db);
    const [seg] = await db.insert(tasks).values({ cwcId: "t-seg", name: "image segmentation", slug: "image-segmentation" }).returning();
    const [px] = await db.insert(papers).values({ title: "Seg" }).returning();
    await db.insert(paperTasks).values({ paperId: px.id, taskId: seg.id, isPrimary: true });
    expect((await taskDetail(db, "image-segmentation"))!.area).toBeNull();
  });
```
Run: `npx vitest run tests/classify/lens-queries.test.ts` → FAIL(`key`·`anchorId` 칸 없음).

- [ ] **Step 6: taskTree·taskDetail·/tasks·/tasks/[slug] 구현 → 통과 → 커밋**

`src/classify/lens-queries.ts`:
- 5행 ` *   - taskTree: 내 Area(position順) → 그 Area의 태스크(내 논문 1편+만) · 편수 · 대표작.` → ` *   - taskTree: 앵커(position順) 절 → 그 앵커 소속 논문의 태스크(내 논문 1편+만) · 편수 · 대표작 · 잔여 절 꼬리.`
- 9행 ` * 정렬은 전부 결정론(nulls 명시). 색은 내 Area(myAreas.hue) — 새 색 발명 금지.` → ` * 정렬은 전부 결정론(nulls 명시). 색은 앵커 position 팔레트(src/anchors/palette.ts) — 새 색 발명 금지.`
- import 17~18행 `  taskAreaMap,`·`  myAreas,` 삭제. 48행 `import { MISC_AREA } from "@/classify/my-areas";` 삭제. Step 4에서 넣은 줄을 `import { loadPaperAnchors, paperAnchorOf, type AnchorsView } from "@/anchors/load";`로 바꾸고 그 뒤에 `import { listAnchors } from "@/anchors/store";`·`import { RESIDUAL_ANCHOR, hueForPosition } from "@/anchors/palette";`.
- 53~54행(`// S-Task C2: 미매핑 폴백 색은 …`·`const MISC_HUE = MISC_AREA.hue;`)과 뒤 빈 줄 삭제.
- `export type TaskTreeArea = {`부터 taskTree 함수가 닫히는 `}`(`// ── taskDetail ──` 줄 바로 위)까지 교체:
```ts
export type TaskTreeArea = {
  key: string;             // anchorId | RESIDUAL_ANCHOR.key — /tasks?area= 필터 값·React key(R17: slug가 아니다)
  anchorId: string | null; // null = 잔여 절(어느 앵커에도 문턱 미달·벡터 없음 — A3: 군집·이름 없음, 라벨만 RESIDUAL_ANCHOR)
  name: string;
  hue: string;
  count: number; // 이 절 소속 내 논문 편수(distinct — 한 논문이 태스크 둘에 걸려도 1)
  tasks: TaskTreeItem[];
};

/**
 * 앵커(position順) 절 → 그 앵커 소속 **논문**의 태스크. 소속은 논문 단위라 한 태스크가 두 절에 나란히 설 수 있다(교차, A2).
 * - 절은 소속 논문이 있는 것만(빈 앵커 생략) · 잔여 절은 꼬리.
 * - 태스크는 편수 내림 → 이름 오름(결정론) · 대표작 = 그 절 안 그 태스크 논문 중 citationCount 최대(동률 제목 오름).
 * view: 로더를 이미 부른 호출자가 넘긴다(요청당 1회).
 */
export async function taskTree(db: Db, view?: AnchorsView): Promise<TaskTreeArea[]> {
  // 1) 내 논문이 걸린 (taskId, paperId, citationCount, title) 전량 — primary 무관(태스크 소속 = paperTasks).
  const rows = await db
    .select({
      taskId: paperTasks.taskId,
      slug: tasks.slug,
      name: tasks.name,
      paperId: papers.id,
      citationCount: papers.citationCount,
      title: papers.title,
    })
    .from(paperTasks)
    .innerJoin(tasks, eq(tasks.id, paperTasks.taskId))
    .innerJoin(papers, eq(papers.id, paperTasks.paperId));

  // 2) 논문 → 앵커(로더 1회). 절 순서 = view.anchors 순서(position asc), 잔여는 그 뒤.
  const v = view ?? (await loadPaperAnchors(db));
  const statById = new Map(v.anchors.map((a, i) => [a.id, { a, order: i }] as const));

  // 3) 절 × 태스크 집계
  type Agg = { taskId: string; slug: string; name: string; papers: Set<string>; top: { cc: number; title: string | null } | null };
  type Sec = { key: string; anchorId: string | null; name: string; hue: string; order: number; papers: Set<string>; tasks: Map<string, Agg> };
  const secs = new Map<string, Sec>();
  for (const r of rows) {
    const hit = statById.get(paperAnchorOf(v, r.paperId).anchorId ?? "");
    const key = hit ? hit.a.id : RESIDUAL_ANCHOR.key;
    let s = secs.get(key);
    if (!s) {
      s = hit
        ? { key, anchorId: hit.a.id, name: hit.a.name, hue: hit.a.hue, order: hit.order, papers: new Set(), tasks: new Map() }
        : { key, anchorId: null, name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue, order: v.anchors.length, papers: new Set(), tasks: new Map() };
      secs.set(key, s);
    }
    s.papers.add(r.paperId);
    let a = s.tasks.get(r.taskId);
    if (!a) {
      a = { taskId: r.taskId, slug: r.slug, name: r.name, papers: new Set(), top: null };
      s.tasks.set(r.taskId, a);
    }
    a.papers.add(r.paperId);
    const cc = r.citationCount ?? -1;
    // 대표작 = 피인용 최대(동률은 제목 오름 — 결정론)
    if (a.top == null || cc > a.top.cc || (cc === a.top.cc && (r.title ?? "") < (a.top.title ?? ""))) {
      a.top = { cc, title: r.title };
    }
  }

  // 4) 정렬: 절은 앵커 순서(잔여 꼬리), 태스크는 편수 내림 → 이름 오름
  return [...secs.values()]
    .sort((x, y) => x.order - y.order)
    .map((s) => ({
      key: s.key,
      anchorId: s.anchorId,
      name: s.name,
      hue: s.hue,
      count: s.papers.size,
      tasks: [...s.tasks.values()]
        .map((a) => ({ taskId: a.taskId, slug: a.slug, name: a.name, count: a.papers.size, topTitle: a.top?.title ?? null }))
        .sort((x, y) => y.count - x.count || x.name.localeCompare(y.name)),
    }));
}
```
- `TaskDetail`의 `area: { slug: string; name: string; hue: string } | null;` → 
```ts
  // 이 태스크가 **앵커 자신**이면 그 앵커(색점·/tasks?area= 필터 키) — 아니면 null. 소속은 논문 단위라 태스크엔 대표 앵커가 없다.
  area: { anchorId: string; name: string; hue: string } | null;
```
- taskDetail 187~193행(`// 내 Area(있으면)`부터 `const area = …` 줄까지) 교체:
```ts
  // 이 태스크가 앵커 자신인가(listAnchors ≤6행 — 소속 계산이 필요 없어 로더 대신). 색 = hueForPosition(position)(AnchorStat.hue와 같은 규칙).
  const anchorRow = (await listAnchors(db)).find((a) => a.kind === "task" && a.entityId === task.id);
  const area = anchorRow ? { anchorId: anchorRow.id, name: task.name, hue: hueForPosition(anchorRow.position) } : null;
```

`src/app/tasks/page.tsx`:
- 7~8행 주석 → `// 분야 렌즈 /tasks (E-3 §4 · 앵커 묶음): 앵커 절(색점·이름·편수) → Task 행(이름·편수·대표작) · 잔여 절 꼬리.` / `// ?area=<anchorId | residual> 필터(논문 허브·태스크 상세 딥링크 — R17 키). 행 클릭 = /tasks/[slug].`
- 20행 → `  const shown = areaFilter ? tree.filter((a) => a.key === areaFilter) : tree;`
- 30행 → `        내 서재의 태스크를 앵커별로 모았습니다(어느 앵커에도 안 든 논문은 잔여).`
- 38행 → `        <p style={{ color: "var(--muted)" }}>아직 태스크에 걸린 논문이 없습니다.</p>`
- 41행 → `        <p style={{ color: "var(--muted)" }}>해당 앵커에 태스크가 없습니다.</p>`
- 45행 → `        <section key={a.key} style={{ marginBottom: 22 }}>`, 46행 주석 → `{/* 앵커 절 헤더: 색점 + 이름 + 편수 */}`

`src/app/tasks/[slug]/page.tsx` 56~66행(T5가 위쪽 백링크·`Promise.all`만 바꿨으므로 이 블록은 원문 그대로다) 교체:
```tsx
      {/* 제목 + 앵커 표지(이 태스크가 앵커 자신일 때만 — 소속은 논문 단위) + 편수 */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        {detail.area && (
          <span aria-hidden style={{ width: 10, height: 10, borderRadius: 999, background: detail.area.hue, flex: "0 0 auto" }} />
        )}
        <h1 style={{ margin: 0, fontSize: 17 }}>{detail.name}</h1>
        {detail.area && (
          <Link href={`/tasks?area=${detail.area.anchorId}`} style={{ fontSize: 12, color: "var(--muted)", textDecoration: "none" }}>
            앵커 절 →
          </Link>
        )}
```
(다음 줄 `<span …>· {detail.papers.length}편</span>`·`</div>`는 그대로.)

```bash
npx vitest run --maxWorkers=4 tests/classify/lens-queries.test.ts tests/classify/lens-queries-institution.test.ts   # PASS
npx tsc --noEmit                                                                                                  # 출력 없음
```

`cm-T8-3.txt`:
```
refactor(tasks): /tasks 트리를 앵커 절 + 잔여 절로 — 키 anchorId · 태스크 상세 앵커 표지

소속은 논문 단위라 한 태스크가 두 앵커 절에 설 수 있다. 절 편수는 distinct 논문 수.
/tasks?area= 값은 anchorId(개념·태스크 앵커 slug 충돌 방지). 태스크 상세의 색점은
그 태스크가 앵커 자신일 때만 뜬다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```
```bash
git add src/classify/lens-queries.ts src/app/tasks/page.tsx "src/app/tasks/[slug]/page.tsx" tests/classify/lens-queries.test.ts
git commit -F .superpowers/sdd/2026-09-24-anchor-bundle/cm-T8-3.txt
```

- [ ] **Step 7: 논문 허브·서재 — 실패 테스트**

`tests/papers/paper-hub-anchor.test.ts`:
```ts
/**
 * 논문 허브 칩(앵커 묶음 §3) — 논문 앵커 칩(paperArea)과 태스크 칩의 앵커 표지.
 * paperArea = 그 논문의 앵커(벡터 유사도 1순위 — primary task와 무관) · kind를 실어 링크가 개념/태스크 페이지로 갈린다(m32).
 * 태스크 칩의 anchorId = 그 태스크가 **앵커 자신**일 때만(교차 표지 재료 — R17 키로 비교).
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, tasks, paperTasks, methods, paperMethods } from "@/db/schema";
import { loadPaperHubData } from "@/app/papers/[id]/paper-hub-data";
import { addAnchor } from "@/anchors/store";
import { RESIDUAL_HUE, hueForPosition } from "@/anchors/palette";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";

describe("loadPaperHubData — 앵커 칩", () => {
  it("논문 앵커 = paperArea(kind task) · 태스크 칩: 같은 앵커·다른 앵커(교차 재료)·앵커 아님(회색)", async () => {
    const db = await createTestDb();
    const mk = async (t: string) => (await db.insert(papers).values({ title: t }).returning())[0];
    const p = await mk("P"); const q = await mk("Q"); const r = await mk("R");
    await seedPaperVector(db, p.id, axis(0, 3)); await seedPaperVector(db, q.id, axis(1, 3)); await seedPaperVector(db, r.id, axis(2, 3));
    const a = await seedTaskAnchor(db, { slug: "task-a", name: "Task A", paperIds: [p.id] });   // position 0
    const b = await seedTaskAnchor(db, { slug: "task-b", name: "Task B", paperIds: [q.id] });   // position 1
    await db.insert(paperTasks).values({ paperId: p.id, taskId: b.taskId, isPrimary: false });  // p도 task-b에 걸린다(교차)
    const [c] = await db.insert(tasks).values({ name: "Task C", slug: "task-c" }).returning();
    await db.insert(paperTasks).values({ paperId: p.id, taskId: c.id, isPrimary: false });
    const hub = await loadPaperHubData(db, p.id);
    expect(hub.paperArea).toEqual({ anchorId: a.anchorId, kind: "task", name: "Task A", slug: "task-a", hue: hueForPosition(0) });
    const bySlug = new Map(hub.taskChips.map((t) => [t.slug, t]));
    expect([bySlug.get("task-a")!.anchorId, bySlug.get("task-a")!.hue]).toEqual([a.anchorId, hueForPosition(0)]);
    expect([bySlug.get("task-b")!.anchorId, bySlug.get("task-b")!.anchorName, bySlug.get("task-b")!.hue]).toEqual([b.anchorId, "Task B", hueForPosition(1)]);
    expect([bySlug.get("task-c")!.anchorId, bySlug.get("task-c")!.hue]).toEqual([null, RESIDUAL_HUE]);
  });

  it("개념 앵커 논문은 paperArea.kind = method(링크가 /concepts/<slug>로 간다)", async () => {
    const db = await createTestDb();
    const [x] = await db.insert(papers).values({ title: "X" }).returning();
    const [y] = await db.insert(papers).values({ title: "Y" }).returning();
    await seedPaperVector(db, x.id, axis(0, 2)); await seedPaperVector(db, y.id, axis(1, 2));
    const [m] = await db.insert(methods).values({ name: "Attention", slug: "attention" }).returning();
    await db.insert(paperMethods).values({ paperId: x.id, methodId: m.id });
    const res = await addAnchor(db, "method", m.id);
    if (!res.ok) throw new Error(res.reason);
    expect((await loadPaperHubData(db, x.id)).paperArea).toMatchObject({ anchorId: res.row.id, kind: "method", slug: "attention" });
  });

  it("잔여 논문(벡터 없음)은 paperArea null — 잔여는 이름 칩을 달지 않는다(A3)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    expect((await loadPaperHubData(db, p.id)).paperArea).toBeNull();
  });
});
```

`tests/home/library-anchors.test.ts`:
```ts
/** 서재 칩·행 라벨·빈 상태(앵커 묶음 §3 — 서재 칩 = 앵커, 앵커 0이면 안내 한 줄: M15). 서버 페이지 대신 순수 조립을 검사한다. */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { loadPaperAnchors } from "@/anchors/load";
import { RESIDUAL_ANCHOR, hueForPosition } from "@/anchors/palette";
import { libraryAnchors, LIBRARY_NO_ANCHOR_HINT } from "@/app/library-anchors";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";

const RESIDUAL_CHIP = { key: RESIDUAL_ANCHOR.key, name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue };

describe("libraryAnchors", () => {
  it("앵커 0 → 칩은 잔여 하나 · 모든 행 잔여 · 안내 한 줄(논문 0편이면 안내 없음 — 업로드 안내가 먼저)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    const view = await loadPaperAnchors(db);
    const lib = libraryAnchors(view, [p.id]);
    expect(lib.chips).toEqual([RESIDUAL_CHIP]);
    expect(lib.labelOf(p.id)).toEqual(RESIDUAL_CHIP);
    expect(lib.emptyHint).toBe(LIBRARY_NO_ANCHOR_HINT);
    expect(libraryAnchors(view, []).emptyHint).toBeNull();
  });

  it("칩 키 = anchorId · 순서 = 앵커 position · 서재에 소속 논문이 있는 앵커만 · 잔여 꼬리 · 안내 없음", async () => {
    const db = await createTestDb();
    const mk = async (t: string) => (await db.insert(papers).values({ title: t }).returning())[0];
    const a1 = await mk("A1"); const b1 = await mk("B1"); const r1 = await mk("R1");
    await seedPaperVector(db, a1.id, axis(0, 3)); await seedPaperVector(db, b1.id, axis(1, 3)); await seedPaperVector(db, r1.id, axis(2, 3));
    const a = await seedTaskAnchor(db, { slug: "alpha", name: "Alpha", paperIds: [a1.id] });
    const b = await seedTaskAnchor(db, { slug: "beta", name: "Beta", paperIds: [b1.id] });
    await seedTaskAnchor(db, { slug: "gamma", name: "Gamma", paperIds: [] });   // 재료 0 → 소속 논문 없음 → 칩 없음
    const lib = libraryAnchors(await loadPaperAnchors(db), [a1.id, b1.id, r1.id]);
    expect(lib.chips.map((c) => c.key)).toEqual([a.anchorId, b.anchorId, RESIDUAL_ANCHOR.key]);
    expect(lib.labelOf(b1.id)).toEqual({ key: b.anchorId, name: "Beta", hue: hueForPosition(1) });
    expect(lib.labelOf(r1.id)).toEqual(RESIDUAL_CHIP);
    expect(lib.emptyHint).toBeNull();
  });
});
```
Run: `npx vitest run tests/papers/paper-hub-anchor.test.ts tests/home/library-anchors.test.ts` → FAIL(모듈·칸 없음).

- [ ] **Step 8: 허브·서재·하늘·⌘K 구현 → 통과 → 커밋**

`src/app/papers/[id]/paper-hub-data.ts`:
- 2~15행 import를 교체:
```ts
import {
  paperTasks,
  tasks,
  paperMethods,
  methods,
  paperRepos,
  paperArtifacts,
  paperBenchmarks,
  benchmarks,
} from "@/db/schema";
import type { Db } from "@/db/client";
import { loadPaperAnchors, paperAnchorOf } from "@/anchors/load";
import { RESIDUAL_HUE } from "@/anchors/palette";
import type { AnchorKind } from "@/anchors/vocab";
```
- 17~22행 주석·`MISC_HUE` 상수를 교체:
```ts
// 허브 헤더·개요 자원 블록 데이터 (E-3 §3). 논문 1편 스코프라 단순 select — N+1 없이 편당 소수 쿼리 + 앵커 로더 1회.
// 색은 앵커 position 팔레트 — 새 색 발명 금지. 논문 칩 = 그 논문의 앵커(잔여면 칩 없음 — A3). 태스크 칩 색 = 그 태스크가
// **앵커 자신**일 때만 앵커 색(교차 표지 재료), 아니면 잔여 회색(RESIDUAL_HUE).
```
- `PaperTaskChip`의 37~39행 → 
```ts
  hue: string; // 이 태스크가 앵커 자신이면 그 앵커 색, 아니면 잔여 회색
  anchorId: string | null; // 이 태스크가 앵커 자신일 때 그 앵커 id(교차 판별 — R17 키) — 아니면 null
  anchorName: string | null;
```
- 42행 → `export type PaperArea = { anchorId: string; kind: AnchorKind; name: string; slug: string; hue: string };`
- 66~67행 주석 → `  // 논문 1편당 앵커 1개(서재·지도와 같은 로더 — 벡터 유사도 1순위). 잔여(문턱 미달·벡터 없음)면 null.`
- 78~117행(태스크 칩 select부터 `paperArea` 계산 끝까지) 교체:
```ts
  // ── 태스크 칩: paperTasks → tasks(이름·slug). isPrimary 우선, 그다음 출처(cwc→…→note_auto), 그다음 이름 — 결정론. ──
  const ptRows = await db
    .select({
      taskId: paperTasks.taskId,
      isPrimary: paperTasks.isPrimary,
      source: paperTasks.source,
      slug: tasks.slug,
      name: tasks.name,
    })
    .from(paperTasks)
    .innerJoin(tasks, eq(tasks.id, paperTasks.taskId))
    .where(eq(paperTasks.paperId, paperId))
    .orderBy(desc(paperTasks.isPrimary), SOURCE_RANK_SQL(paperTasks.source), asc(tasks.name));
  // 앵커(로더 1회). 태스크 앵커는 tasks.slug가 유일하므로 kind='task' 안에서 slug로 짝짓는다(AnchorStat엔 entityId가 없다).
  const view = await loadPaperAnchors(db);
  const taskAnchorBySlug = new Map(view.anchors.filter((a) => a.kind === "task").map((a) => [a.slug, a] as const));
  const taskChips: PaperTaskChip[] = ptRows.map((r) => {
    const a = taskAnchorBySlug.get(r.slug);
    return {
      taskId: r.taskId,
      slug: r.slug,
      name: r.name,
      isPrimary: r.isPrimary,
      source: r.source,
      hue: a?.hue ?? RESIDUAL_HUE,
      anchorId: a?.id ?? null,
      anchorName: a?.name ?? null,
    };
  });
  // 논문 앵커(primary task와 무관 — 소속은 벡터 유사도). 잔여면 null(칩을 달지 않는다).
  const pa = paperAnchorOf(view, paperId);
  const stat = pa.anchorId ? view.anchors.find((a) => a.id === pa.anchorId) : undefined;
  const paperArea: PaperArea | null = stat
    ? { anchorId: stat.id, kind: stat.kind, name: stat.name, slug: stat.slug, hue: stat.hue }
    : null;
```

`src/app/papers/[id]/page.tsx`:
- 287행 주석 `Area 리드 칩(라벨 없음)` → `앵커 리드 칩(라벨 없음 — 앵커 엔티티 페이지로)`.
- 294~297행 →
```tsx
                        <Link
                          href={ENTITY_PAGE_HREF[hub.paperArea.kind](hub.paperArea.slug)}
                          title={`${hub.paperArea.name} 앵커`}
                          aria-label={`${hub.paperArea.name} 앵커`}
```
- 328~332행·340행: 
```tsx
                          // 교차 신호: 이 task가 **다른** 앵커 자신일 때만 색점 — 평소엔 무점(defect ⓑ 해소 유지).
                          // 비교 키는 anchorId(R17). title도 교차 분기 전용 — 개념·벤치마크와 달리 접미가 없다(비대칭).
                          const crossDomain = !!(hub.paperArea && t.anchorId && t.anchorId !== hub.paperArea.anchorId);
```
  (`const unmapped = !t.areaSlug;` 줄 삭제) · `title: crossDomain ? \`${t.name} · ${t.anchorName} 앵커(교차)\` : t.name,`

`src/app/library-anchors.ts`(신설):
```ts
/**
 * 서재(/library)의 앵커 칩·행 라벨·빈 상태 — 앵커 묶음 §3 "서재 칩 = 앵커". 페이지에서 떼어 낸 이유는 테스트다
 * (서버 컴포넌트는 db 싱글턴을 물어 PGlite로 못 돌린다 — 로더 결과(view)만 받는 조립이면 돈다).
 * 칩 키 = anchorId(R17 — 개념·태스크 앵커가 같은 slug여도 갈라진다), 잔여 = RESIDUAL_ANCHOR.key. URL ?lane= 값도 이 키다
 * (파라미터 이름 lane은 E-3 이래 유지). 행 색·라벨도 같은 labelOf 한 벌 — 칩과 행이 갈라지지 않게.
 * 서버 전용(load.ts 값 import) — "use client" 필터 바와는 AreaChip **타입**만 공유한다.
 */
import { paperAnchorOf, type AnchorsView } from "@/anchors/load";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import type { AreaChip } from "./library-filters";

/** 앵커 0 · 논문 ≥1일 때 필터 바 아래 한 줄(스펙 §3 빈 상태). */
export const LIBRARY_NO_ANCHOR_HINT = "앵커가 아직 없어 모든 논문이 잔여입니다 — 지도 범례의 제안이나 개념·태스크 페이지에서 앵커를 올리세요.";

export type LibraryAnchors = { chips: AreaChip[]; labelOf: (paperId: string) => AreaChip; emptyHint: string | null };

const RESIDUAL_CHIP: AreaChip = { key: RESIDUAL_ANCHOR.key, name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue };

export function libraryAnchors(view: AnchorsView, paperIds: readonly string[]): LibraryAnchors {
  const byId = new Map(view.anchors.map((a) => [a.id, { key: a.id, name: a.name, hue: a.hue }] as const));
  const labelOf = (paperId: string): AreaChip => {
    const id = paperAnchorOf(view, paperId).anchorId;
    return (id != null ? byId.get(id) : undefined) ?? RESIDUAL_CHIP;
  };
  const present = new Set(paperIds.map((id) => labelOf(id).key));
  const chips = [...byId.values(), RESIDUAL_CHIP].filter((c) => present.has(c.key));
  return { chips, labelOf, emptyHint: view.anchors.length === 0 && paperIds.length > 0 ? LIBRARY_NO_ANCHOR_HINT : null };
}
```

`src/app/library-filters.tsx`: 3행 `…·내 Area 칩·정렬.` → `…·앵커 칩·정렬.`, 5행 → `// 앵커 묶음: 칩 = 앵커(+잔여) — URL 파라미터 이름은 lane 유지, 값은 anchorId | "residual"(R17).`, 19~20행 →
```ts
// 앵커 칩 데이터(서버 library-anchors.ts가 조립 — 서재에 소속 논문이 있는 앵커만 + 잔여) — key=필터 값, name=라벨, hue=활성 색.
export type AreaChip = { key: string; name: string; hue: string };
```
151~155행: `const active = lane === a.key;` · `key={a.key}` · `onClick={() => apply({ lane: active ? "" : a.key })}`.

`src/app/library/page.tsx`:
- import 10~12행 `  paperTasks,`·`  taskAreaMap,`·`  myAreas,` 삭제. 19행 `import { MISC_AREA } from "@/classify/my-areas";` → `import { loadPaperAnchors } from "@/anchors/load";` + `import { libraryAnchors } from "../library-anchors";`
- 30~32행 주석 3줄 → `// 앵커 묶음: 서재 칩·행 색은 앵커(요청당 로더 1회 — 소속은 저장하지 않고 읽기 시 계산). 어느 앵커에도 안 든 논문은 잔여(회색).`
- 64행 주석 → `  // lane URL 파라미터는 유지하되 값은 앵커 키(anchorId | "residual" — library-anchors.ts).`
- 118~132행(`// E-3 §1.10: 논문 → 내 Area.`부터 `areaChips` 끝까지) 교체:
```ts
  // 앵커 묶음: 논문 → 앵커(로더 1회). 칩·행 라벨·빈 상태는 한 벌(library-anchors — 칩과 행이 갈라지지 않게).
  const anchorLib = libraryAnchors(await loadPaperAnchors(db), rows.map((p) => p.id));
```
- 152행 → `    if (area && anchorLib.labelOf(p.id).key !== area) return false;`
- 195행을 교체:
```tsx
      <LibraryFilters sort={sort} q={q} lane={area} areas={anchorLib.chips} venue={venueParam} venueOptions={venueOptions} />
      {anchorLib.emptyHint && (
        <p style={{ fontSize: 12, color: "var(--muted)", margin: "6px 0 10px" }}>
          {anchorLib.emptyHint}{" "}
          <Link href={withFrom("/graph", selfPath)} style={{ color: "var(--link)" }}>지도 범례 →</Link>
        </p>
      )}
```
- 204행 → `        const rowArea = anchorLib.labelOf(p.id);`(`.hue`·`.name` 소비는 그대로)

`src/app/api/sky/route.ts` 전체 교체:
```ts
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { papers } from "@/db/schema";
import { monthValue } from "@/graph/query2";
import type { SkyRow } from "@/graph/sky";
import { loadPaperAnchors, paperAnchorOf } from "@/anchors/load";

/**
 * GET /api/sky — "오늘의 하늘" 경량 투영(G-2c §4, C4 처방).
 *   구 미니맵의 /api/graph 전량 로드(loadGraph2 — 인용·저자·스텁 전부) 대체.
 *   papers 컬럼 투영 select + 앵커 로더 1회(색은 저장이 아니라 읽기 시 계산 — 잔여는 로더가 RESIDUAL_HUE) — loadGraph2 호출 금지.
 *   대상: mapStatus='active'(지도 실물과 동일 — shelved·pending_entry 제외).
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const rows = await db
    .select({
      id: papers.id,
      publicationDate: papers.publicationDate,
      isMilestone: papers.isMilestone,
      createdAt: papers.createdAt,
    })
    .from(papers)
    .where(eq(papers.mapStatus, "active"));

  const view = await loadPaperAnchors(db);
  const stars: SkyRow[] = rows.map((p) => ({
    id: p.id,
    t: monthValue(p.publicationDate),
    hue: paperAnchorOf(view, p.id).hue,
    milestone: p.isMilestone,
    createdAtMs: p.createdAt.getTime(),
  }));
  return Response.json({ stars });
}
```
`src/graph/sky.ts` 12행 주석 `// 내 Area hue(미분류=회색)` → `// 앵커 hue(잔여=회색)`.

`src/app/api/palette/route.ts`:
- 3행 `…org·myArea)…` → `…org·앵커)…`; 14~15행 `  taskAreaMap,`·`  myAreas,` 삭제; 6행 뒤(import 블록 끝, `@/app/terms` 다음)에 `import { loadPaperAnchors, paperAnchorOf } from "@/anchors/load";`
- 38행 `  myAreaName?: string | null;` → `  anchorName?: string | null; // 논문의 앵커 이름(잔여 null) — matchNodes의 anchorName 필드`
- 48행 주석 `// ── 논문: 제목·1저자·org·myArea ──` → `// ── 논문: 제목·1저자·org·주 태스크·앵커 ──`
- 59~67행 교체:
```ts
  // 논문 → 주 태스크 slug(primaryTaskSlug 매칭 — 구 조인은 내 Area 매핑된 주 태스크만 실었다; 이제 주 태스크 전부).
  const primaryRows = await db
    .select({ paperId: paperTasks.paperId, taskSlug: tasks.slug })
    .from(paperTasks)
    .innerJoin(tasks, eq(tasks.id, paperTasks.taskId))
    .where(eq(paperTasks.isPrimary, true));
  const primaryOf = new Map(primaryRows.map((r) => [r.paperId, r.taskSlug]));
  // 논문 → 앵커 이름(로더 1회 — 잔여는 null).
  const anchorView = await loadPaperAnchors(db);
```
- 73행 `    const area = areaOf.get(p.id);` 삭제. 86~87행 → `      primaryTaskSlug: primaryOf.get(p.id) ?? null,` / `      anchorName: paperAnchorOf(anchorView, p.id).name,`

`src/app/command-palette.tsx` 86행 `      anchorName: it.myAreaName,` → `      anchorName: it.anchorName,`(T6이 키만 바꾼 중간 상태의 값 쪽 마감 — m28).

```bash
npx vitest run --maxWorkers=4 tests/papers tests/home/library-anchors.test.ts tests/graph/singularity.test.ts   # PASS
npx tsc --noEmit                                                                                                # 출력 없음
```

`cm-T8-4.txt`:
```
refactor(anchors): 허브·서재·하늘·⌘K를 앵커 로더로 — 칩 키 anchorId · 서재 빈 상태 안내

허브 리드 칩은 앵커 엔티티 페이지로(개념 앵커면 /concepts). 태스크 칩 교차 표지는 그 태스크가
다른 앵커 자신일 때만. 서재 칩·행 라벨은 library-anchors.ts 한 벌이고, 앵커 0이면 필터 아래
안내 한 줄을 띄운다. /api/sky·/api/palette는 로더 1회.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```
```bash
git add "src/app/papers/[id]/paper-hub-data.ts" "src/app/papers/[id]/page.tsx" src/app/library-anchors.ts src/app/library/page.tsx src/app/library-filters.tsx src/app/api/sky/route.ts src/graph/sky.ts src/app/api/palette/route.ts src/app/command-palette.tsx tests/papers/paper-hub-anchor.test.ts tests/home/library-anchors.test.ts
git commit -F .superpowers/sdd/2026-09-24-anchor-bundle/cm-T8-4.txt
```

- [ ] **Step 9: 팔레트 의도 사본 해소(view3·lanes·satellite-encoding) + 낡은 주석 2줄 → 커밋**

T9가 `src/classify/my-areas.ts`를 지우기 **전에** `MY_AREA_SEED`·`AREA_PALETTE` 소비처를 걷는 단계다(T9 Step 0 전제).

`tests/graph/satellite-encoding.test.ts` 15행 `import { AREA_PALETTE, MY_AREA_SEED } from "@/classify/my-areas";` → `import { ANCHOR_HUES, RESIDUAL_HUE } from "@/anchors/palette";`. 26~36행(`/** Area hue의 두 원천을 모두 덮는다` 주석부터 `AREA_HUES` IIFE 끝까지) 교체:
```ts
/** Area(앵커) hue 원천 = 앵커 팔레트 6색 + 잔여 회색 — src/anchors/palette.ts 한 벌(앵커 묶음이 구 MY_AREA_SEED·AREA_PALETTE
 *  두 선언을 흡수했다. view3 LANE_HUE는 이제 그 파생이라 따로 순회할 원천이 아니다). */
const AREA_HUES: { hue: string; src: string }[] = [
  ...ANCHOR_HUES.map((h, i) => ({ hue: h.toLowerCase(), src: `ANCHOR_HUES[${i}]` })),
  { hue: RESIDUAL_HUE.toLowerCase(), src: "RESIDUAL_HUE" },
];
```
첫 it(`"두 hue 원천(시드·분화 팔레트)을 모두 순회한다"`) 교체:
```ts
  it("앵커 팔레트 6색 + 잔여 회색을 모두 순회한다", () => {
    // 계약의 커버리지 자체를 못박는다 — 팔레트가 늘거나 순회가 빠지면 여기서 먼저 깨진다.
    expect(AREA_HUES).toHaveLength(ANCHOR_HUES.length + 1);
    expect(new Set(AREA_HUES.map((a) => a.hue)).size).toBe(ANCHOR_HUES.length + 1);
  });
```

`src/graph/view3.ts`: 2행 뒤에 `import { ANCHOR_HUES, RESIDUAL_HUE } from "@/anchors/palette";`(순수 상수 — graph3-client 번들 안전). 38~50행(`// ── E-3 §1.10 lane 철거 이후:` 주석 4줄 + `LANE_HUE` 리터럴) 교체:
```ts
// ── 앵커 묶음 이후: 팔레트 소유자는 src/anchors/palette.ts(import 0개 순수 상수 — 클라 번들 안전)다. LANE_HUE는 그
//    **파생**이라 구 my-areas.ts ↔ 여기 의도 사본의 동기 의무가 사라졌다(값은 순서째 같다 — 팔레트가 이 표에서 왔다).
//    지도 소비 0(노드가 anchorHue를 든다) — view3.test의 laneHue 핀만 남는다. ──
export const LANE_HUE: Record<string, string> = {
  "NLP·LLM": ANCHOR_HUES[0],
  "Vision": ANCHOR_HUES[1],
  "Generative": ANCHOR_HUES[2],
  "RL·Agent": ANCHOR_HUES[3],
  "Multimodal·Audio": ANCHOR_HUES[4],
  "Architecture": ANCHOR_HUES[5],
  "기타": RESIDUAL_HUE,
};
```
55~57행 주석 →
```ts
// (구 AREA_HUE·AREA_PALETTE·areaHue·OTHER_AREA(E-2 §1.5 위치 팔레트)는 07-19 잔재 청소로 제거 —
//  노드가 anchorHue를 직접 들고 온다(앵커 묶음 — 로더가 position 팔레트로 칠한다). 지도 소비 0.)
```
`src/graph/lanes.ts` 19행 → `//  LANES·Lane·OTHER_LANE은 view3 LANE_HUE 키로만 존속 — 색 원천은 src/anchors/palette.ts.)`

주석 현행화(m33 — 코드 무변):
- `src/notes/primary-successor.ts` 6행 ` * Area를 잃고(paperMyArea·paper-hub-data가 primary 행에서 Area를 판다) 화면 어디에도 "왜 빈칸인가"가` → ` * 섹터를 잃고(query2 primaryTaskSlug·⌘K 주 태스크 매칭이 primary 행을 읽는다 — 앵커 소속은 벡터라 무관) 화면 어디에도 "왜 빈칸인가"가`
- `src/notes/unlink-auto-link.ts` 90행 `      // 지도 Area를 잃는다(paperMyArea·paper-hub-data가 primary 행에서 Area를 판다). 같은 트랜잭션` → `      // 지도 섹터를 잃는다(query2 primaryTaskSlug가 primary 행을 읽는다 — 앵커 소속은 벡터라 무관). 같은 트랜잭션`

```bash
npx vitest run --maxWorkers=4 tests/graph/satellite-encoding.test.ts tests/graph/view3.test.ts tests/graph/lanes.test.ts tests/notes   # PASS
```

`cm-T8-5.txt`:
```
refactor(graph): LANE_HUE를 앵커 팔레트 파생으로 — 의도 사본 해소 · 색 예산 계약이 palette.ts를 순회

satellite-encoding 계약 테스트가 구 MY_AREA_SEED·AREA_PALETTE 대신 ANCHOR_HUES + RESIDUAL_HUE를
본다(my-areas.ts 은퇴 전 마지막 소비처). primary 승계 주석 2줄 현행화.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```
```bash
git add src/graph/view3.ts src/graph/lanes.ts tests/graph/satellite-encoding.test.ts src/notes/primary-successor.ts src/notes/unlink-auto-link.ts
git commit -F .superpowers/sdd/2026-09-24-anchor-bundle/cm-T8-5.txt
```

- [ ] **Step 10: 전량 검증(커밋 없음)**

```bash
npx tsc --noEmit                                     # 출력 없음(.next/types 낡은 2줄 무시)
npx vitest run --maxWorkers=4 2>&1 | tail -4         # 기대: Step 0의 N + 9 tests / F + 2 files, 실패 0
grep -rn 'from "@/classify/my-areas"' src scripts tests
#   기대 정확히 2줄: src/app/api/classify/route.ts · tests/classify/my-areas.test.ts — 둘 다 T9가 지운다
grep -rnE "\b(myAreas|taskAreaMap)\b" src --include=*.ts --include=*.tsx | grep -vE "^[^:]+:[0-9]+:\s*(//|/\*|\*)"
#   기대: src/db/schema.ts(정의 2)·src/classify/my-areas.ts·src/app/api/classify/route.ts만
grep -rn "내 Area" src --include=*.tsx | grep -vE "^[^:]+:[0-9]+:\s*(//|\*|\{/\*)"
#   기대: 0줄(JSX 문구). graph3-client.tsx 범례 문구가 걸리면 T6 소유 — 고치지 말고 코디네이터에 보고(미결 2)
```
증가분 내역(+9 its / +2 files): 저자 0(교체) · 궤적 0 · 스냅샷 +1 · 기관 상세 0 · 기관 프롬프트 +1 · taskTree +1(3→4) · taskDetail +1 · 허브 +3(신규 파일) · 서재 +2(신규 파일). 수치가 다르면 어느 it이 빠졌는지 확인한 뒤 진행한다.

**코디네이터 판정 반영(초안 미결 3건 해소)**: ① `INSTITUTION_PROFILE_VERSION`은 올리지 않는다(R26). ② graph3-client 115·141행 "내 Area" 문구는 T6이 고친다(R27) — Step 10 grep이 잔여를 잡으면 T6 누락이므로 코디네이터에 보고. ③ 헬퍼 시그니처는 T6 최종 절과 일치 확인(R28).


### Task 9: 은퇴 — 0054(`my_areas`·`task_area_map` DROP) · 인박스 kind enum 3종 · `{seed}` 갈래 · `my-areas.ts` · 트립와이어

T8까지 소비처가 전부 앵커 로더로 옮겨졌다. 이제 내 Area 층을 **한 커밋에** 걷는다(R7 — job-runner 0051/0052 전례: 추가는 앞 태스크, 삭제·좁힘은 소비처가 걷힌 뒤). 이 태스크의 모든 단계는 **커밋 하나**다 — 중간 단계에서는 tsc가 빨갛다(schema에서 `myAreas`를 지우는 순간 `my-areas.ts`가 깨지고, `git rm`으로 닫힌다).

**Files:**
- Create: `drizzle/0054_drop_my_areas.sql`(생성 후 손질) · `drizzle/meta/0054_snapshot.json` · (`drizzle/meta/_journal.json` idx 54 — Modify)
- Modify: `src/db/schema.ts`(`myAreas`·`taskAreaMap` 블록 삭제 · `classifyInbox.kind` enum 3종 · 주석) · `src/notes/note-channels.ts`(`NOTE_INBOX_KINDS` 3종·`KIND_OF`·`NoteChannelKey`·주석) · `src/notes/ingest-note.ts`(주석) · `src/notes/context-package.ts`(주석) · `src/app/api/classify/route.ts`(`{seed}` 갈래·`note_area_suggest` 분기 삭제)
- Delete(`git rm`): `src/classify/my-areas.ts` · `tests/classify/my-areas.test.ts` · `tests/api/classify-seed-route.test.ts`
- Test: `tests/jobs/retired-names.test.ts`(FORBIDDEN 9토큰·gone 3파일·표 부재 it) · `tests/db/anchor-schema.test.ts`(0054 describe) · `tests/api/classify-route-dispatch.test.ts`(은퇴 갈래 2 it — 삭제되는 classify-seed-route의 "폐지 승인 400" 계약을 이어받는다) · `tests/notes/context-package.test.ts`(NOTE_INBOX_KINDS ≡ enum it) · 구 kind 픽스처: `tests/ops/status-data.test.ts`·`tests/corpus/{delete-paper,backfill-link-quotes}.test.ts`·`tests/notes/{prompts,ingest-note}.test.ts`
- 무접촉(의도): `scripts/backfill-pending-concepts.ts`의 raw SQL `'unclassified_paper'`(0053이 행을 지워 0행 no-op, FORBIDDEN 토큰 아님 — 스크립트 은퇴는 범위 밖) · `src/notes/merge-method.ts` 25행 주석(T4 소유) · `drizzle/0053_anchor_bundle.sql`(역사).

**Interfaces:**
- Consumes: T1 `anchors` 표·0053(구 kind 5값 행 DELETE — 이 태스크의 enum 좁힘이 안전한 이유) · T8 완료 상태(아래 Step 0 전제).
- Produces: `classifyInbox.kind.enumValues` = `["note_task_link","note_concept_link","note_benchmark_link"]` · `NOTE_INBOX_KINDS`(같은 3종, 순서 동일) · `KIND_OF = { task, concept, benchmark }` · `NoteChannelKey = keyof typeof KIND_OF` · 0054 이후 DB에 `my_areas`·`task_area_map` 없음 · 트립와이어 9토큰.

커밋 관례: 적힌 경로만 `git add`(삭제분은 `git rm`이 스테이징) → `.superpowers/sdd/2026-09-24-anchor-bundle/cm-T9-1.txt`(Write — BOM 없음) → `git commit -F`.

---

- [ ] **Step 0: 전제·기준선(읽기만)**

T8 Step 9가 `view3`·`lanes`·`satellite-encoding`의 `MY_AREA_SEED`·`AREA_PALETTE` 소비를 이미 걷었어야 한다 — `my-areas.ts`를 지우는 이 태스크의 전제다.
```bash
grep -rn 'from "@/classify/my-areas"' src scripts tests
#   기대 정확히 2줄: src/app/api/classify/route.ts · tests/classify/my-areas.test.ts
grep -rnE "\b(myAreas|taskAreaMap|seedMyAreas|paperMyArea|MY_AREA_SEED|seedRuleArea|myAreaName|myAreaHue|myAreaSlug|MISC_AREA|AREA_PALETTE|byMyArea)\b" src scripts tests --include=*.ts --include=*.tsx \
  | grep -vE "^[^:]+:[0-9]+:\s*(//|/\*|\*)"
#   기대 파일: src/db/schema.ts · src/classify/my-areas.ts · src/app/api/classify/route.ts · tests/classify/my-areas.test.ts ·
#             tests/api/classify-seed-route.test.ts · tests/notes/context-package.test.ts — 그 밖 파일이 나오면 중단(T6/T8 미완).
#   ⚠ `{/* … myAreaName … */}`처럼 `{/*`로 시작하는 JSX 주석 줄은 트립와이어가 **코드로 센다**(isCommentLine은 //·/*·*만) — 나오면 중단·보고.
npx vitest run --maxWorkers=4 tests/classify/my-areas.test.ts tests/api/classify-seed-route.test.ts 2>&1 | tail -4
#   삭제될 it 수 실측(m34) — 초안 시점 grep 기준 16 + 2 = 18 tests / 2 files. 실측값 D를 기록한다.
npx tsc --noEmit                                     # 출력 없음
npx vitest run --maxWorkers=4 2>&1 | tail -4         # 기준 N tests / F files 기록
tail -c 200 drizzle/meta/_journal.json               # 마지막 tag "0053_anchor_bundle"
```

- [ ] **Step 1: 실패 테스트 — 트립와이어·0054·은퇴 갈래·enum 동일성**

`tests/jobs/retired-names.test.ts`:
- `const FORBIDDEN =` 줄 바로 위에 주석 한 줄 추가: `// 앵커 묶음 T9가 더한 9개 — 내 Area 층(my_areas·task_area_map 표 · 시드 · 노드 칸 이름). 소속은 anchors + 읽기 시 계산(src/anchors/load.ts)이다.`
- FORBIDDEN 정규식의 `|ANTHROPIC_API_KEY)\b|weekly-run` → `|ANTHROPIC_API_KEY|myAreas|taskAreaMap|seedMyAreas|paperMyArea|MY_AREA_SEED|seedRuleArea|myAreaName|myAreaHue|myAreaSlug)\b|weekly-run`
- `gone` 배열의 `"tests/home/note-policy-options.test.ts", "tests/home/note-policy-paused-render.test.tsx",` 줄 뒤에:
```ts
      // 2026-09-24 앵커 묶음 — 내 Area 층(시드 8종·팔레트 사본·seedRuleArea·paperMyArea)과 /api/classify {seed} 갈래. 팔레트는 src/anchors/palette.ts.
      "src/classify/my-areas.ts", "tests/classify/my-areas.test.ts", "tests/api/classify-seed-route.test.ts",
```
- 파일 끝 `note_run_policy` 표 부재 it 뒤에:
```ts
  it("전 마이그레이션 적용 뒤 my_areas·task_area_map 표가 없다(0054 DROP — 앵커 묶음: 소속은 anchors + 읽기 시 계산)", async () => {
    const db = await createTestDb();
    const r = await db.execute<{ table_name: string }>(
      sql`select table_name from information_schema.tables where table_name in ('my_areas', 'task_area_map')`,
    );
    expect(r.rows).toEqual([]);
  });
```

`tests/db/anchor-schema.test.ts` 파일 끝에(T1이 만든 `MIGRATIONS_DIR`·`applyFile` 재사용):
```ts
/**
 * 0054 — 내 Area 층 은퇴(앵커 묶음 R7). 0053이 anchors를 더하고 구 kind 행을 지운 뒤, 소비처가 전부 앵커 로더로 옮겨진 다음에야
 * 표를 지운다(job-runner 0051/0052 전례). 파일은 생성 뒤 손질한다: 자식(task_area_map → my_areas FK) 먼저, CASCADE 없이 —
 * 예상 밖 의존(뷰·다른 FK)이 생겼으면 조용히 끌려 지워지지 말고 적용이 실패해야 한다.
 */
const DROP_MIGRATION = "0054_drop_my_areas.sql";

describe("0054 — my_areas·task_area_map DROP", () => {
  it("파일은 DROP 두 문장뿐 — 자식 먼저, CASCADE 없음", () => {
    const text = fs.readFileSync(path.join(MIGRATIONS_DIR, DROP_MIGRATION), "utf8");
    const stmts = text.split("--> statement-breakpoint")
      .map((s) => s.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").trim())
      .filter(Boolean);
    expect(stmts).toEqual(['DROP TABLE "task_area_map";', 'DROP TABLE "my_areas";']);
  });

  it("0053 뒤 모양(행 있음)에 0054를 적용하면 두 표만 사라지고 anchors·classify_inbox·tasks는 남는다", async () => {
    const pg = new PGlite();
    for (const f of fs.readdirSync(MIGRATIONS_DIR).filter((x) => x.endsWith(".sql")).sort()) {
      if (f >= DROP_MIGRATION) break;
      await applyFile(pg, f);
    }
    await pg.exec(`INSERT INTO "my_areas" ("slug", "name", "hue") VALUES ('lm', '언어모델', '#6f9dff')`);
    await pg.exec(`INSERT INTO "tasks" ("name", "slug") VALUES ('lm task', 'lm-task')`);
    await pg.exec(`INSERT INTO "task_area_map" ("task_id", "my_area_id") SELECT t.id, a.id FROM "tasks" t, "my_areas" a`);
    await applyFile(pg, DROP_MIGRATION);
    const r = await pg.query<{ table_name: string }>(
      `select table_name from information_schema.tables where table_name in ('my_areas', 'task_area_map', 'anchors', 'classify_inbox', 'tasks') order by 1`,
    );
    expect(r.rows.map((x) => x.table_name)).toEqual(["anchors", "classify_inbox", "tasks"]);
  });
});
```

`tests/api/classify-route-dispatch.test.ts`: 16행 `import { eq } from "drizzle-orm";` → `import { eq, sql } from "drizzle-orm";`. 파일 끝에:
```ts
// 앵커 묶음 T9 — tests/api/classify-seed-route.test.ts(삭제)의 계약 둘을 이어받는다.
describe("POST /api/classify — 은퇴 갈래", () => {
  const post = (body: unknown) => POST(new Request("http://localhost/api/classify", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }));

  it("{seed:true}는 더 이상 갈래가 아니다 — 400(내 Area 층 은퇴, 앵커는 /api/anchors)", async () => {
    expect((await post({ seed: true })).status).toBe(400);
  });

  it("enum 밖 잔존 kind 행(0053 전 DB 가정)의 승인은 400 · 행은 pending 그대로(조용한 approved 금지)", async () => {
    const db = await dbPromise;
    // TS enum은 3종이라 drizzle insert로는 못 심는다 — 컬럼은 text라 raw SQL로 과거 행을 흉내 낸다.
    const r = await db.execute<{ id: string }>(sql`insert into classify_inbox (kind, payload, status) values ('unmapped_task', '{}'::jsonb, 'pending') returning id`);
    const id = r.rows[0].id;
    expect((await post({ approve: id })).status).toBe(400);
    const [after] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, id));
    expect(after.status).toBe("pending");
  });
});
```

`tests/notes/context-package.test.ts`: 3행 import에서 `myAreas, ` 삭제, 4행 뒤에 `import { NOTE_INBOX_KINDS } from "@/notes/note-channels";`. 21~34행 it(`"buildSystemPackage: 거절 피드… 내 Area 층은 더 이상 싣지 않는다(T6 §5)"`)을 교체:
```ts
  it("buildSystemPackage: 거절 피드(해당 논문 note_* rejected)를 담고, 분야 층은 싣지 않는다(T6 §5 — 앵커 주입은 앵커 묶음 A11 이월)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(classifyInbox).values({
      kind: "note_task_link", status: "rejected",
      payload: { paperId: p.id, slug: "vision", reason: "오판" },
    });
    const pkg = await buildSystemPackage(db, p.id);
    expect(pkg).not.toHaveProperty("areas");
    expect(pkg).not.toHaveProperty("anchors");
    expect(pkg.rejectedRecent).toEqual([{ kind: "note_task_link", slug: "vision" }]);
  });

  it("NOTE_INBOX_KINDS는 classify_inbox.kind enum과 정확히 같다(앵커 묶음 — 0053이 구 5종 행을 지우고 T9가 enum을 좁혔다)", () => {
    expect([...NOTE_INBOX_KINDS]).toEqual([...classifyInbox.kind.enumValues]);
  });
```

```bash
npx vitest run --maxWorkers=4 tests/jobs/retired-names.test.ts tests/db/anchor-schema.test.ts tests/api/classify-route-dispatch.test.ts tests/notes/context-package.test.ts
# 기대 FAIL: retired-names(FORBIDDEN이 schema.ts·my-areas.ts·classify route에서 걸림 · gone 3파일 존재 · 표 존재) ·
#   anchor-schema(0054 파일 없음 — ENOENT) · dispatch "{seed:true} 400"(현재 200) · context-package enum(4 대 8).
#   dispatch "enum 밖 잔존 kind 400"은 지금도 초록이다(현행 말단 400의 회귀 핀 — 갈래를 지운 뒤에도 초록이어야 한다).
```

- [ ] **Step 2: `schema.ts` — 내 Area 블록 삭제 · enum 3종**

`src/db/schema.ts`:
- `// ── E-3 §1.10 — 내 Area 진화 레이어 ──…` 줄부터 `taskAreaMap`의 닫는 `});`까지(주석 3줄 + `myAreas` + 빈 줄 + 주석 3줄 + `taskAreaMap`, 뒤 빈 줄 1개 포함)를 삭제한다. 줄 번호는 T1이 `anchors` 블록을 그 앞에 넣어 밀렸다 — 앵커 문자열로 찾는다.
- `classifyInbox` 바로 위 주석 3줄(`// 분류 인박스: 지금 살아 있는 것은 …`)과 `kind` enum을 교체:
```ts
// 분류 인박스: kind는 **노트 연결 제안 3종**(note_task/concept/benchmark_link)뿐이다 — 정본 목록은 src/notes/note-channels.ts
// NOTE_INBOX_KINDS(context-package.test가 이 enum과의 동일성을 핀). 구 5종(unmapped_task·unclassified_paper·split/merge_proposal·
// note_area_suggest)은 앵커 묶음에서 은퇴: 0053이 행을 지우고 T9가 enum을 좁혔다(text enum이라 DDL 없음 — 0054는 표 DROP만).
export const classifyInbox = pgTable("classify_inbox", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind", {
    enum: ["note_task_link", "note_concept_link", "note_benchmark_link"],
  }).notNull(),
```
(`payload`부터 끝까지는 그대로.)

- [ ] **Step 3: 인박스 kind 소비처 — note-channels·ingest-note·context-package**

`src/notes/note-channels.ts`:
- 36행 머리 주석의 부분 문자열 ` — note_area_suggest만 제외하는 notInArray)는` → `)는` (그 뒤 로드가 NOTE_CHANNELS 파생으로 바뀌어 이미 낡은 구절이다 — 줄의 나머지는 그대로)
- 72~92행(`/** note_* 인박스 kind 4종 …`부터 `export type NoteLinkInboxKind = …;`까지) 교체:
```ts
/** note_* 인박스 kind 3종 — 단일 원천(SSOT) = classify_inbox.kind enum **전부**(앵커 묶음: 0053이 구 5종 행을 지우고 T9가 enum을
 *  이 3종으로 좁혔다 — tests/notes/context-package.test.ts가 두 배열의 동일성을 핀). 쓰임: 적립(ingestSuggestions) · 거절 피드
 *  조회 집합(context-package) · 논문 삭제 청소 집합(corpus/delete-paper) · 여정 카드 묶음(journey/card-data).
 *  (E-Task 2에서 ingest-note.ts → 여기로 이사 — 채널 축의 집이 이 모듈이다. ingest-note가 재수출한다.)
 *  구 note_area_suggest는 인박스 여정 T6(§5)에서 생산이 끊겼고 앵커 묶음에서 값째 은퇴했다 — 되살리는 코드는 enum이 tsc로 막는다. */
export const NOTE_INBOX_KINDS = ["note_task_link", "note_concept_link", "note_benchmark_link"] as const;

/** kind별 이름 접근자 — 값의 단일 원천은 NOTE_INBOX_KINDS. 승인분 백필(corpus/backfill-link-quotes.ts)이
 *  같은 문자열을 재타이핑하지 않도록 여기서 export한다(어긋나면 백필이 조용히 0건이 된다). */
export const KIND_OF = { task: NOTE_INBOX_KINDS[0], concept: NOTE_INBOX_KINDS[1], benchmark: NOTE_INBOX_KINDS[2] } as const;

/** 채널 축 키 — KIND_OF에서 파생(구 area 키 제외 규칙은 area kind 은퇴로 사라졌다). KIND_OF에 키가 늘면 여기가 늘고,
 *  아래 전수성 트립와이어가 새 기술자를 강제한다. */
export type NoteChannelKey = keyof typeof KIND_OF;
export type NoteLinkInboxKind = (typeof KIND_OF)[NoteChannelKey];
```
- 333행 주석 `/** 임의 인박스 kind 문자열 → 채널(비채널 kind는 null) — 라우트가 8종 kind를 들고 오는 자리용. */` → `/** 임의 인박스 kind 문자열 → 채널(비채널 kind는 null) — 라우트가 DB 행 kind(enum 3종 + 0053 전 잔존 값 가정)를 들고 오는 자리용. */`

`src/notes/ingest-note.ts` 113~114행:
- old `  // NoteLinkInboxKind로 좁힌 것이 그 폐지의 **타입 층 못** 이다 — note_area_suggest를 다시 밀어 넣는`
  `  // 코드는 tsc에서 빨개진다. kind enum·표·표시 경로는 무접촉(사이클 2에서 정리 — 스펙 §0·§13).`
- new `  // NoteLinkInboxKind로 좁힌 것이 그 폐지의 **타입 층 못** 이었고, 앵커 묶음이 kind enum 자체를 3종으로 좁혀`
  `  // (0053 행 삭제 · T9 enum) 구 area kind 값은 이제 어디에도 쓸 수 없다.`

`src/notes/context-package.ts` 7행:
- old `// 내 Area 주입은 인박스 여정 T6(§5)에서 폐지 — 내 Area 표·행은 무접촉이고 끊은 것은 프롬프트 주입뿐이다(사이클 2 앵커 자리).`
- new `// 분야 층(구 내 Area) 주입은 인박스 여정 T6(§5)에서 폐지됐고 그 표는 앵커 묶음 0054로 사라졌다 — 앵커 주입은 앵커 묶음 스펙 A11 이월(프롬프트 버전 게이트 판단 별도).`

- [ ] **Step 4: `/api/classify` — `{seed}` 갈래·area 분기 삭제**

`src/app/api/classify/route.ts` 전체 교체:
```ts
/**
 * POST /api/classify
 *   { approve: id }        → classifyInbox 행 approved 처리 (**note 링크 채널 3종** — kind enum이 곧 그 3종이다.
 *                            enum 밖 잔존 행(0053 전 DB 가정)은 400)
 *   { reject: id }         → classifyInbox 행 rejected 처리
 *
 * (구 { seed: true } 갈래 — 내 Area 8종 upsert — 는 앵커 묶음에서 은퇴: my_areas·task_area_map이 0054로 사라졌고 앵커는
 *  사용자가 /api/anchors로 고른다. {seed}는 이제 말단 400 — tests/api/classify-route-dispatch.test.ts. 구 GET은 S-Task C에서
 *  제거 — 여정 큐의 잔량·단계 계산은 src/journey/queue.ts가 단일 원천이다.)
 *
 * 로직은 전부 위임한다(notes의 승인·거절) — 이 라우트는 얇은 HTTP 어댑터만.
 */
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { classifyInbox } from "@/db/schema";
import { approveNoteLink, rejectSuggestion } from "@/notes/approve-suggestion";
import { noteChannelOfInboxKind } from "@/notes/note-channels";
import { parseApproveOverride } from "./parse-approve-override";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;

  // (구 refineName 갈래 — Ollama로 Area 이름 다듬기 — 는 2026-09-24 은퇴: 화면 호출처 0·내 Area 층 동결.)

  // ── 승인 ───────────────────────────────────────────────────────────────
  if (typeof body?.approve === "string") {
    const id = body.approve;
    const rows = await db.select().from(classifyInbox).where(eq(classifyInbox.id, id));
    if (rows.length === 0) {
      return NextResponse.json({ error: "인박스 행 없음" }, { status: 404 });
    }
    const row = rows[0];
    if (row.status !== "pending") {
      return NextResponse.json({ error: "이미 처리된 행" }, { status: 409 });
    }

    // note 링크 채널 3종(구 kind 3분기 삼항 — E-Task 2에서 채널 기술자 조회로 수렴: 채널이 늘면
    // NOTE_CHANNEL_BY_INBOX_KIND satisfies가 기술자를 강제하고 이 분기는 자동 수용된다).
    // ⚠ 트립와이어: tests/api/classify-route-dispatch.test.ts — 이 분기가 빠지면 카드가 아래
    // 말단으로 떨어져 부작용 없이 거절된다(그 테스트의 존재 이유).
    const noteChannel = noteChannelOfInboxKind(row.kind);
    if (noteChannel) {
      // E-1: 승인 시점 slug·표시명 교정(§9) — body.slug/name 없으면 override undefined(기존 동작 보존).
      // 세 채널이 같은 override 관문을 지난다 — 교정 규칙이 kind별로 갈리면 안 된다.
      const overrideResult = parseApproveOverride(body);
      if (!overrideResult.ok) return NextResponse.json({ error: overrideResult.error }, { status: 400 });
      const res = await approveNoteLink(db, noteChannel, id, overrideResult.override);
      if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 });
      return NextResponse.json({ ok: true, approved: id });
    }

    // 말단 — 여기 오는 kind는 enum 밖 **잔존 행**뿐이다(0053이 구 5종 행을 지웠으므로 정상 경로에선 0 — 0053 전 행이 남은
    // DB의 방어). 구 generic-approve처럼 조용히 approved로 삼키지 않고 거절한다 — 부작용 없는 승인이 "처리됐다"고 속이는
    // 것이 이 코드베이스의 금지 패턴이다(그 자리가 note_benchmark_link 누락을 감춘 전례가 있다 — 위 트립와이어).
    return NextResponse.json({ error: "폐지된 카드 종류입니다" }, { status: 400 });
  }

  // ── 거부 ───────────────────────────────────────────────────────────────
  if (typeof body?.reject === "string") {
    const res = await rejectSuggestion(db, body.reject, typeof body.reason === "string" ? body.reason : undefined);
    if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
    return NextResponse.json({ ok: true, rejected: body.reject });
  }

  return NextResponse.json({ error: "approve, reject 중 하나를 지정하세요" }, { status: 400 });
}
```

- [ ] **Step 5: 구 kind 픽스처 테스트 갱신(tsc가 enum 밖 리터럴을 거부한다)**

- `tests/ops/status-data.test.ts` 53~54행 `kind: "unmapped_task"` 두 곳 → `kind: "note_task_link"`(주석 `// 제외` 유지). 330~332행 →
```ts
      { kind: "note_task_link", payload: {}, status: "pending" },
      { kind: "note_task_link", payload: {}, status: "approved" }, // 대기열에선 빠지지만 성장 축에선 센다
      { kind: "note_concept_link", payload: {}, status: "rejected" }, // 상태 불문 — 행은 행이다
```
  (단언 `inboxTotal 3`·`classify 0`은 그대로 — 총 행수 축이라 kind와 무관.)
- `tests/corpus/delete-paper.test.ts` 70~71행 →
```ts
  // 논문 몫 인박스 행(jsonb payload.paperId — FK 아님)도 이 논문 몫이면 같이 지워야 고아가 안 남는다.
  await db.insert(classifyInbox).values({ kind: "note_task_link", payload: { paperId: P }, status: "pending" });
```
- `tests/corpus/backfill-link-quotes.test.ts` 79~80행 →
```ts
      // 벤치마크 채널은 링크 인용 백필 대상 kind가 아니다(task·concept만) — approved라도 무시.
      { kind: "note_benchmark_link", status: "approved", payload: { paperId: p.id, slug: "vision", reason: "r", quotes: ["bench 근거"], isNew: false } },
```
- `tests/notes/prompts.test.ts` 76행 → `        rejectedRecent: [{ kind: "note_concept_link", slug: "vision" }], // 거절 피드`
- `tests/notes/ingest-note.test.ts` 72행 주석 → `    // 구 버전은 이 자리를 note_area_suggest로 셨다 — area kind는 앵커 묶음에서 은퇴했으므로 링크 채널로 옮긴다`, 113~114행 주석 → `  // T6(§5) — area 제안 폐지. 앵커 묶음이 그 kind 값을 enum에서 지웠다(0053 행 삭제 · T9 enum) — 이 it은 구 프롬프트 출력`/`  // 필드(areaSuggest)가 와도 카드가 0임을 핀한다.`, 124행 주석 → `    expect(rows).toHaveLength(0); // 구 area 카드가 아예 안 생긴다`

- [ ] **Step 6: 마이그레이션 0054 생성(생성만) + 손질**

```bash
npm run db:generate -- --name drop_my_areas
# 기대: drizzle/0054_drop_my_areas.sql · drizzle/meta/0054_snapshot.json · _journal.json idx 54.
#   rename 질문 없음(표 추가가 없다). 생성물 기대(순서는 drizzle-kit 임의):
#     DROP TABLE "my_areas" CASCADE;--> statement-breakpoint
#     DROP TABLE "task_area_map" CASCADE;
#   그 밖 문장(ALTER·CREATE)이 섞여 나오면 멈추고 보고한다 — T1~T8이 schema를 예상 밖으로 바꿨다는 뜻이다.
```
생성된 `drizzle/0054_drop_my_areas.sql` 내용을 Write로 **통째로** 바꾼다(끝 개행 없음 — 생성물 관례):
```sql
-- retire(0054) 내 Area 층 은퇴(앵커 묶음 R7). 소비처는 T8까지 전부 앵커 로더(src/anchors/load.ts)로 옮겨졌다 — 소속은
--   anchors 표 + 읽기 시 계산이라 이 두 표의 값은 이전하지 않는다(파생 사본 금지). 자식(task_area_map → my_areas FK) 먼저,
--   CASCADE 없이: 예상 밖 의존이 생겼으면 조용히 끌려 지워지지 말고 적용이 실패해야 한다.
DROP TABLE "task_area_map";--> statement-breakpoint
DROP TABLE "my_areas";
```
```bash
npm run db:generate -- --name drop_my_areas_check   # 기대: "No schema changes, nothing to migrate" (파일 생성 없음)
```

- [ ] **Step 7: `git rm` 3파일 → 통과 확인**

```bash
git rm src/classify/my-areas.ts tests/classify/my-areas.test.ts tests/api/classify-seed-route.test.ts
npx tsc --noEmit                                                                     # 출력 없음
npx vitest run --maxWorkers=4 tests/jobs/retired-names.test.ts tests/db/anchor-schema.test.ts tests/api tests/notes tests/ops tests/corpus   # PASS
```

- [ ] **Step 8: 전량 검증 → 커밋**

```bash
npx tsc --noEmit                                     # 출력 없음(.next/types 낡은 2줄 무시)
npx vitest run --maxWorkers=4 2>&1 | tail -4
#   기대: (N − D + 6) tests / (F − 2) files, 실패 0. D = Step 0 실측(초안 기준 18).
#   +6 = retired-names 1 · anchor-schema 2 · classify-route-dispatch 2 · context-package 1.
grep -rn "내 Area" src --include=*.tsx | grep -vE "^[^:]+:[0-9]+:\s*(//|\*|\{/\*)"   # 0줄
git status --short                                   # 아래 add 목록 + ?? .claude/ ?? output/ 외 없음
```

`cm-T9-1.txt`:
```
retire(anchors): 내 Area 층 은퇴 — 0054(my_areas·task_area_map DROP) · 인박스 kind 3종 · {seed} 갈래 · my-areas.ts

소비처가 T8까지 앵커 로더로 옮겨진 뒤 한 커밋에 걷는다(0053 추가·행 삭제 → 0054 DROP, job-runner
0051/0052 전례). 0054는 자식 먼저·CASCADE 없음. classify_inbox.kind enum은 note 링크 3종 =
NOTE_INBOX_KINDS(동일성 핀). /api/classify {seed}는 말단 400. 트립와이어 9토큰·gone 3파일·
표 부재 it. 팔레트는 src/anchors/palette.ts가 이미 소유한다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```
```bash
git add src/db/schema.ts drizzle/0054_drop_my_areas.sql drizzle/meta/0054_snapshot.json drizzle/meta/_journal.json \
  src/notes/note-channels.ts src/notes/ingest-note.ts src/notes/context-package.ts src/app/api/classify/route.ts \
  tests/jobs/retired-names.test.ts tests/db/anchor-schema.test.ts tests/api/classify-route-dispatch.test.ts \
  tests/notes/context-package.test.ts tests/notes/ingest-note.test.ts tests/notes/prompts.test.ts \
  tests/ops/status-data.test.ts tests/corpus/delete-paper.test.ts tests/corpus/backfill-link-quotes.test.ts
git commit -F .superpowers/sdd/2026-09-24-anchor-bundle/cm-T9-1.txt
```
(`git rm` 3파일은 Step 7에서 이미 스테이징됐다.)


### Task 10: 문서·운영 — ARCHITECTURE 현행화 + N 배너 + 스펙 정정 각주 · (운영) 0053·0054 적용·재시작·실측

이 태스크는 두 부분이다.
- **구현 단계(Step 1~8)** — 코드 무변. `docs/ARCHITECTURE.md`(CRLF·UTF-8)와 스펙 `docs/superpowers/specs/2026-09-24-anchor-bundle-design.md`(LF)만 **Edit**로 고친다. PowerShell `Get/Set-Content`·`sed -i` 금지(인코딩·줄끝이 깨진다). ARCHITECTURE의 `old_string`은 늘 **한 줄**(또는 한 줄의 부분 문자열)이고, 새 줄을 끼우는 두 자리(Step 3 표 행·Step 6 배너)만 `new_string`이 여러 줄이다 — 이때 `\n` 이스케이프가 아니라 **실제 줄바꿈**으로 쓰고 Step 7에서 CRLF 유지를 확인한다(R19). 실측 칸은 `<…>` 자리표시로 둔다.
- **운영 단계(Op 1~7)** — **코디네이터·사용자 운영 — 구현 서브에이전트 실행 금지.** 실DB 읽기·`db:migrate`·dev 서버·데몬 재시작은 Global Constraints가 구현자에게 금지한 행위다. 사용자 확인 뒤 코디네이터가 돌리고, 끝에 배너 실측 줄을 채우는 커밋 하나를 더한다.

**Files:**
- Modify: `docs/ARCHITECTURE.md`(83·96·135·264·327·356·361행 근처 — 줄 번호는 초안 시점, 앵커 문자열이 정본) · `docs/superpowers/specs/2026-09-24-anchor-bundle-design.md`(정정 각주 5곳)
- Create(운영 전용·커밋 금지): `output/probe-anchor-state.mts`

**Interfaces:**
- Consumes: T1(0053 `drizzle/0053_anchor_bundle.sql` · `anchors` 표 · `RESIDUAL_ANCHOR`) · T2(`vocab.ts` 상수 · 가중 평균 중심 — R8) · T3(`loadPaperAnchors` · API 4 — GET `/api/anchors`, R10) · T4(큐레이터 연동 — 병합 성공 직후 같은 트랜잭션, R20) · T5(토글) · T6(노드 칸·cluster 배치) · T7(범례) · T8(소비처 이전 — 키 anchorId, R17) · T9(0054 `drizzle/0054_drop_my_areas.sql` · enum 3종 · 트립와이어 9토큰) · 최종 스위트 수치.
- Produces: 문서 계약 — §1 E·M "소유 상태" · §2 소유권 표 `anchors` 행·`classify_inbox` 어휘 3종 · §5 단계 이름 대응표(Pass C → N) · J 이월 정리 · **N 배너** · 추천 순서 · 스펙 정정 각주(R1·R7·R8·R10).

---

## 구현 단계(구현 서브에이전트)

- [ ] **Step 1: 편집 대상 줄 확인(읽기만)**

```bash
grep -n "paper_\* 링크·my_areas·task_area_map" docs/ARCHITECTURE.md       # 83
grep -n "edges·papers·venues·my_areas를 읽기만" docs/ARCHITECTURE.md     # 96
grep -n "^| classify_inbox |" docs/ARCHITECTURE.md                       # 135
grep -n '^> \*\*단계 이름 대응표' docs/ARCHITECTURE.md                    # 264 (본문 인용 2곳과 구분 — m35)
grep -n 'Pass C 대체 `cluster`' docs/ARCHITECTURE.md                     # 327
grep -n "^### G — 성장 관측" docs/ARCHITECTURE.md                         # 356
grep -n '앵커 묶음(cluster) 사이클\*\*(인박스 여정' docs/ARCHITECTURE.md   # 361
file docs/ARCHITECTURE.md                                                # "... with CRLF line terminators"
tr -cd '\r' < docs/ARCHITECTURE.md | wc -c; wc -l < docs/ARCHITECTURE.md # 두 수가 같다(기록)
```
각 grep이 **정확히 1줄**이어야 한다(0 또는 2+면 중단하고 코디네이터에 보고 — 다른 태스크가 문서를 건드렸다).

- [ ] **Step 2: §1 E·M 도메인 "소유 상태" 2줄**

Edit ① (83행)
- old: `- **소유 상태**: areas·tasks·methods·benchmarks·paper_* 링크·my_areas·task_area_map — 단 **쓰기는`
- new: `- **소유 상태**: areas·tasks·methods·benchmarks·paper_* 링크·**anchors**(앵커 ≤6 — 2026-09 N 사이클이 my_areas·task_area_map을 대체 · 코드 \`src/anchors\` · 쓰기 경로는 §2 소유권 표) — 단 **쓰기는`

Edit ② (96행)
- old: `- **소유 상태**: 없음(무상태 — edges·papers·venues·my_areas를 읽기만).`
- new: `- **소유 상태**: 없음(무상태 — edges·papers·venues·anchors·embeddings를 읽기만. 앵커 소속·색은 저장이 아니라 \`loadPaperAnchors\`가 요청당 1회 계산한다 — query2 노드 \`anchor*\` 칸·cluster 극점 배치 \`src/anchors/layout.ts\`).`

(위와 아래 모든 Edit의 `\`` 표기는 이 플랜 안의 이스케이프다 — 문서에는 백틱 그대로 쓴다.)

- [ ] **Step 3: §2 소유권 표 — classify_inbox 어휘 + anchors 행 신설**

Edit ③ (135행 — 한 줄을 두 줄로)
- old: `| classify_inbox | **K**(적립·전이)·사용자(API) | E(인박스 화면)·O(잔량) | kind 어휘 8종 |`
- new(실제 줄바꿈 2줄):
```
| classify_inbox | **K**(적립·전이)·사용자(API) | E(인박스 화면)·O(잔량) | kind 어휘 **3종**(note 링크 채널 — 정본 `NOTE_INBOX_KINDS`, enum과 동일성 핀) · 구 5종(unmapped_task·unclassified_paper·split/merge_proposal·note_area_suggest)은 N 사이클에서 은퇴 — 0053이 행째 지우고 0054 커밋(T9)이 TS enum을 좁혔다 |
| anchors | **E**(사용자 — `POST /api/anchors`·`DELETE /api/anchors/[id]`·`PATCH /api/anchors/order`, 화면은 엔티티 페이지 토글·/graph 범례(읽기 `GET /api/anchors`))·**K**(명시 예외 2: 큐레이터 병합·폐기 적용이 병합 성공 직후 같은 트랜잭션에서 `moveAnchorEntity`/`dropAnchorEntity`로 따라간다 — 되돌리기 복원 포함 · 큐레이션 회차 ①이 task 앵커 `def_vector`·`def_model`을 채운다) | E(토글·/tasks·서재·허브·저자·기관)·M(범례·cluster 배치·노드 색)·K(큐레이터) | ≤6행 — 상한은 **API 검증**(DB 제약 아님) · **소속·색·유사도는 저장하지 않는다**(가드레일 ① — 순수 `assignAnchors` + 로더 `loadPaperAnchors` 한 벌, 요청당 1회) · `entity_id`에 FK 없음(병합 이전이 먼저 도는 순서 — A10·R1, 없는 엔티티는 로더가 `noMaterial`로 표시) · 색 = `position` 순 팔레트(`src/anchors/palette.ts` — 새 색 발명 금지) · paper_notes의 "앵커"(노트 인용 좌표)와 **이름만 같은 별개 개념** |
```

- [ ] **Step 4: §5 단계 이름 대응표(264행)**

Edit ④
- old: `> **단계 이름 대응표**: 구 Pass A/B/D/V = \`note\`·\`suggest\`·\`enrich\`·\`verify\`(2026-09-19 이름 정리 — 본문의 옛 표기는 이 표로 읽는다). 코드 심볼·컬럼·CLI(\`--job <jobId>\`·\`--once\` — 실행 구조 리뉴얼(L) 사이클에서 구 \`--stage\`를 대체, 값은 잡 id 14종)·화면 문구는 신 이름만 쓰고, 아래 배너·§2 실측표의 옛 표기는 그 사이클의 역사 기록이라 존치한다. 구 Pass C는 구현된 적이 없고 사이클 2의 \`cluster\`로 흡수된다.`
- new: `> **단계 이름 대응표**: 구 Pass A/B/D/V = \`note\`·\`suggest\`·\`enrich\`·\`verify\`(2026-09-19 이름 정리 — 본문의 옛 표기는 이 표로 읽는다). 코드 심볼·컬럼·CLI(\`--job <jobId>\`·\`--once\` — 실행 구조 리뉴얼(L) 사이클에서 구 \`--stage\`를 대체, 값은 잡 id 13종 — 09-24 judge 은퇴)·화면 문구는 신 이름만 쓰고, 아래 배너·§2 실측표의 옛 표기는 그 사이클의 역사 기록이라 존치한다. **Pass C → 앵커 묶음(N)**: 구 Pass C는 잡·단계로 구현된 적이 없고 N 사이클의 **읽기 시 계산**(\`src/anchors/assign.ts\` 소속 · \`layout.ts\` cluster 극점 배치)으로 흡수됐다 — 잡 레지스트리에 cluster 잡은 없다. 옛 "내 Area"(my_areas)는 "앵커"로 읽는다.`

- [ ] **Step 5: J 배너 이월 목록 정리(327행 — 부분 문자열 치환)**

Edit ⑤
- old: `이월: 스펙 §13 — 앵커 ≤6(임베딩 중심)·잔여 자동 군집·/graph 승격 제안·앵커 설명 한 줄·suggest 컨텍스트에 앵커 주입·Pass C 대체 \`cluster\`·my_areas/task_area_map/구 kind 4종 삭제·그래프 색 "상위 6 + 회색"`
- new: `이월: 스펙 §13 — ~~앵커 ≤6(임베딩 중심)~~·~~잔여 자동 군집~~(A3 기각 — 잔여는 상태 하나)·~~/graph 승격 제안~~·~~앵커 설명 한 줄~~(A5 — 정의 절이 곧 설명)·suggest 컨텍스트에 앵커 주입(A11 이월)·~~Pass C 대체 \`cluster\`~~·~~my_areas/task_area_map/구 kind 4종 삭제~~(+note_area_suggest — 0053 행 삭제·0054 DROP)·~~그래프 색 "상위 6 + 회색"~~ **(N 앵커 묶음 사이클에서 처리)**`

- [ ] **Step 6: §5 N 배너 삽입(G 절 앞)**

Edit ⑥ (356행 — 한 줄을 배너 + 빈 줄 + 원래 줄로, 실제 줄바꿈)
- old: `### G — 성장 관측 (카운터만 지금·전환은 임계 도달 시)`
- new:
```
### ~~N — 앵커 묶음(cluster) 사이클~~ **완료(<YYYY-MM-DD> · anchor-bundle 병합, master <sha>)** — Task 1~Task 10 전부 이행
커밋 <n>개(범위 `<first>..<last>`). 테스트 <기준 tests>/<기준 files>→**<tests>/<files>** · tsc 0 · 마이그레이션 2단계(R7 — job-runner 0051/0052 전례): **0053**(`anchors` 신설 + classify_inbox 구 kind 5종 행 DELETE) → 소비처 이전 → **0054**(`task_area_map`·`my_areas` DROP — 자식 먼저·CASCADE 없음, 같은 커밋에서 TS enum을 note 링크 3종으로 좁힘) — 실DB 적용은 아래 실측 줄 ·
**앵커 = 사용자가 고른 개념·태스크 ≤6**(A1 — `anchors` 표 하나, `position` = 색 순서, `entity_id` FK 없음) · **소속은 저장하지 않는다**(A7 — 순수 `assignAnchors`(`src/anchors/assign.ts`): 중심 = **가중 평균** `(Σ링크 논문 벡터 + 3·정의 벡터)/(n+3) − μ`(§1 탐침과 같은 공식 — 문턱·여유가 이 공식으로 잰 값, R8), 유사도 = 서재 평균을 뺀 코사인, 문턱 0.2·애매 여유 0.05·겹침 경고 0.8·τ 0.15·잔여 띠 1.15 — 상수 한 벌 `vocab.ts`) · 서버 로더 `loadPaperAnchors`(`load.ts` — 같은 임베딩 모델 벡터만) 요청당 1회 · 잔여 = 상태 하나(A3 — 라벨 "잔여"·회색 `#6b7280`, `RESIDUAL_ANCHOR`) · 승격 제안 = 잔여 논문이 가장 많이 걸린 개념·태스크 상위 3(A4, LLM 0) ·
**화면·API**: 엔티티 페이지 토글(`src/app/anchor-toggle.tsx` — /concepts·/tasks 머리, 6개면 비활성) · /graph 범례 관리(`anchor-legend.tsx` — 순서 ▲▼·내리기·편수·애매·겹침 경고·제안 [올리기]) · cluster 모드 = 앵커 극점 원주 배치 + softmax 위치 + 잔여 바깥 띠(앵커 0이면 PCA) · `GET /api/anchors`(범례 상태)·`POST /api/anchors`·`DELETE /api/anchors/[id]`·`PATCH /api/anchors/order` ·
**소비처 이전**(키 = anchorId — 개념·태스크 slug 충돌 방지, R17): query2 노드 `anchor*` 칸 · 범례·도넛(같은 잔여 이름 — G-1 계약 유지) · 서재 칩(`?lane=` = anchorId · 앵커 0이면 안내 한 줄) · 논문 허브 칩(개념 앵커면 /concepts) · /tasks(앵커 절 + 잔여 절 · `?area=` = anchorId) · 저자 Top `byAnchor` · 기관 궤적·스냅샷·검증 프롬프트(프롬프트엔 앵커 이름) · 출처 카드 · 하늘 · ⌘K · view3 `LANE_HUE`는 palette 파생 · 화면 문구 "내 Area" → "앵커" ·
**큐레이터 연동**(A10): 병합이 앵커 개념을 삼키면 병합 성공 직후 같은 트랜잭션에서 `anchors` 행이 to로 따라가고(to가 이미 앵커면 from 행 삭제 — 6 상한) 되돌리기가 복원 · 폐기는 행 삭제(원장 `before.anchor` 표지) · 큐레이션 회차 ①이 task 앵커 정의 임베딩을 채운다(웹은 Ollama 0) · 잡 레지스트리 무변(13) ·
**은퇴**: `src/classify/my-areas.ts`(팔레트는 `src/anchors/palette.ts`로 이사) · `my_areas`·`task_area_map` · classify_inbox 구 kind 5종 · `/api/classify {seed}` 갈래 — 트립와이어 `tests/jobs/retired-names.test.ts`(코드 토큰 9·gone 3파일·0054 뒤 표 없음) ·
실측(코디네이터·사용자 운영 절차 — 스펙 §5): 0053·0054 적용(`db:migrate` 1회) → dev 서버 재시작 → 데몬 재시작 → 앵커 지정 → **실측(<YYYY-MM-DD HH:MM> KST)**: 적용 전 classify_inbox 구 kind <n>행 → 0 · tables <anchors만> · 앵커 <kind·이름·편수·애매 ×k> · 잔여 <n>/<벡터 보유 편수> · 겹침 경고 <쌍·값 | 없음> · 승격 제안 <3개> · cluster 배치 <관찰> · 서재 칩·저자/기관 집계 <관찰> · 큐레이션 ① def_vector <채움/전체>.

이월: 스펙 §6 — suggest 컨텍스트 앵커 주입(A11 — 프롬프트 버전 게이트 판단) · 잔여 자동 군집·이름(서재 수백 편에서 재평가) · 앵커 개념 개명 즉시 재임베딩(현재 ≤7일) · 다중 소속 표시(2순위는 sims에 이미 있음) · 앵커 소속 캐시(만 단위 편수) · `areas`(CWC area)·`tasks.area_cwc_id` 정리 여부 / 사이클 중 발견 — <…>.

### G — 성장 관측 (카운터만 지금·전환은 임계 도달 시)
```

- [ ] **Step 7: 추천 순서(361행 — 부분 문자열 치환)**

Edit ⑦
- old: `→ **앵커 묶음(cluster) 사이클**(인박스 여정 스펙 2026-09-19 §13이 브레인스토밍 입력: 앵커 ≤6·잔여 자동 군집·/graph 승격 제안·my_areas/task_area_map 폐지 — 구 Pass C는 구현된 적 없이 여기로 흡수됐다(위 단계 이름 대응표), 2026-09-24 "→ Pass C" 잔재 정정)`
- new: `→ **앵커 묶음(cluster) 사이클(완료 <YYYY-MM-DD> — N, 앵커 ≤6·읽기 시 소속 계산·/graph 범례·my_areas/task_area_map 폐지, 구 Pass C 흡수 — 위 단계 이름 대응표)** → 다음 사이클 <미정 — 사용자 결정>`

- [ ] **Step 8: 스펙 정정 각주(m37 — 조립 판정을 스펙 본문 옆에 남긴다)**

`docs/superpowers/specs/2026-09-24-anchor-bundle-design.md`(LF — 한 줄 Edit):
- §2 표 설명(39행 근처) 부분 문자열 `` `entity_id uuid`(kind별 FK — method→methods(cascade는 걸지 않는다: 병합 시 A10 이전이 먼저) / task→tasks) `` → `` `entity_id uuid`(FK 없음 — 플랜 판정 R1: 병합 시 A10 이전이 먼저 돌아야 해서 FK·cascade 둘 다 걸지 않는다. 없는 엔티티는 로더가 "재료 없음"으로 표시) ``
- §2 계산(45행) 부분 문자열 `앵커 중심 = normalize(Σ 링크 논문 벡터 + 3·정의 벡터) − μ (정의 벡터 없으면 링크 합만` → `앵커 중심 = (Σ 링크 논문 벡터 + 3·정의 벡터)/(n+3) − μ — **가중 평균**(정정: 플랜 판정 R8 — §1 탐침 C가 쓴 공식이 이것이고 문턱 0.2·여유 0.05가 이 공식으로 잰 값이다. normalize 표기는 오기) (정의 벡터 없으면 링크 평균만`
- §3 범례(61행) 부분 문자열 `` `GET /api/anchors/state` = 로더 부산물 그대로. `` → `` `GET /api/anchors` = 로더 부산물 그대로(정정: 플랜 판정 R10 — `/state` 접미 없이 POST와 같은 경로). ``
- §4(72행) 부분 문자열 `은퇴 트립와이어 + gone 파일 + 0053 뒤 표 없음.` → `은퇴 트립와이어 + gone 파일 + 0054 뒤 표 없음(정정: 플랜 판정 R7 — DROP은 소비처 이전 뒤 0054).`
- §5(75행) 부분 문자열 `- 0053 적용(실DB my_areas/task_area_map 0행 — 백필 없음)` → `- 0053·0054 적용(db:migrate 1회 — 정정: 플랜 판정 R7의 2단계. 실DB my_areas/task_area_map 0행 — 백필 없음)`

각 old 문자열이 파일에 정확히 1회인지 Edit 전에 `grep -c`로 확인한다(0이면 스펙이 이미 바뀐 것 — 멈추고 보고).

- [ ] **Step 9: 검증(R19 CRLF) → 커밋**

```bash
file docs/ARCHITECTURE.md                                           # 여전히 "with CRLF line terminators"("CRLF, LF" 혼합이면 실패)
tr -cd '\r' < docs/ARCHITECTURE.md | wc -c; wc -l < docs/ARCHITECTURE.md   # 두 수가 같다(Step 1 값 + 삽입 줄 수: 표 1 + 배너 11)
grep -c $'\r\r' docs/ARCHITECTURE.md                                # 0 (CR 중복 없음)
git diff --stat -- docs/                                            # 2 files
grep -n "my_areas" docs/ARCHITECTURE.md                             # 역사 기록(J 배너·N 배너·대응표·추천 순서)만 — §1·§2 현재형 0
file docs/superpowers/specs/2026-09-24-anchor-bundle-design.md      # CRLF 표기 없음(LF 유지)
```
CRLF 검사 중 하나라도 어긋나면 **커밋하지 말고** 코디네이터에 보고한다(Edit 도구가 삽입 줄에 LF를 썼다는 뜻 — 소스 편집 금지 규칙상 스크립트로 고치지 않는다).

`cm-T10-1.txt`:
```
docs: ARCHITECTURE 앵커 묶음 현행화 — §1 E·M 소유 상태 · §2 anchors 행·classify_inbox 3종 · 대응표 Pass C→N · J 이월 정리 · N 배너(실측 자리) · 스펙 정정 각주

스펙 정정은 플랜 판정 5건: FK 없음(R1) · 마이그레이션 2단계 0053/0054(R7) · 중심 = 가중 평균(R8)
· GET /api/anchors(R10). 배너 실측 칸은 운영 절차 뒤 채운다.

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```
```bash
git add docs/ARCHITECTURE.md docs/superpowers/specs/2026-09-24-anchor-bundle-design.md
git commit -F .superpowers/sdd/2026-09-24-anchor-bundle/cm-T10-1.txt
```

---

## 운영 단계 — 코디네이터·사용자 운영 — 구현 서브에이전트 실행 금지

(스펙 §5. 전부 사용자 확인 뒤. 브랜치 병합 여부와 무관하게 dev 서버·데몬이 도는 코드 = 이 사이클의 코드여야 한다.)

- [ ] **Op 1: 실측 스크립트 작성(코디네이터 · `output/` — 커밋 금지)** — `output/probe-anchor-state.mts`(읽기 전용 — 실DB 쓰기 0·잡 실행 0·Ollama 0):
```ts
/** 앵커 묶음 실측(읽기 전용) — 0053·0054 전후 비교와 N 배너 실측 줄 재료.
 *  실행: npx tsx --env-file=.env.local output/probe-anchor-state.mts */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "@/db/schema";
import { PG_CONNECTION } from "@/db/pg-options";

const sqlc = postgres(process.env.DATABASE_URL!, { max: 1, connection: PG_CONNECTION });
const tables = await sqlc<{ table_name: string }[]>`select table_name from information_schema.tables
  where table_schema = 'public' and table_name in ('anchors', 'my_areas', 'task_area_map') order by 1`;
console.log("tables:", tables.map((t) => t.table_name).join(",") || "(없음)");
console.log("classify_inbox:", await sqlc`select kind, status, count(*)::int n from classify_inbox group by 1, 2 order by 1, 2`);
if (tables.some((t) => t.table_name === "anchors")) {
  const { loadPaperAnchors } = await import("@/anchors/load");
  const v = await loadPaperAnchors(drizzle(sqlc, { schema }));
  const nameOf = new Map(v.anchors.map((a) => [a.id, a.name] as const));
  console.log("anchors:", v.anchors.map((a) => `${a.position}:${a.kind}:${a.name} 편수 ${a.count} 애매 ${a.ambiguous}${a.noMaterial ? " (재료 없음)" : ""}`));
  console.log("residual:", v.residualCount, "/ 벡터 보유:", v.paperCount);
  console.log("overlaps:", v.overlaps.map((o) => `${nameOf.get(o.a)}↔${nameOf.get(o.b)} ${o.sim.toFixed(2)}`));
  console.log("proposals:", v.proposals.map((p) => `${p.kind}:${p.name} ${p.residualCount}`));
  console.log("task def_vector:", await sqlc`select count(*) filter (where def_vector is not null)::int filled, count(*)::int total from anchors where kind = 'task'`);
}
await sqlc.end();
```

- [ ] **Op 2: 적용 전 기록** — `npx tsx --env-file=.env.local output/probe-anchor-state.mts` → tables `my_areas,task_area_map`(anchors 없음) · classify_inbox 구 kind 행 수(스펙 실측 2026-09-24: `unclassified_paper` rejected 25) 기록.

- [ ] **Op 3: 0053·0054 적용** — `npm run db:migrate`(한 번에 둘) → Op 1 스크립트 재실행 → tables `anchors`만 · 구 kind 0행 · anchors 0.

- [ ] **Op 4: dev 서버 재시작**(새 라우트 `/api/anchors/**`·토글·범례): 실행 중인 `next dev` 종료 → `npm run dev` → `/graph`(범례 "앵커를 정하세요" 안내·제안 3) · `/library`(칩 = 잔여 하나 + 안내 한 줄) · `/tasks`(잔여 한 절) · `/authors`(앵커 절 없음) 렌더 확인.

- [ ] **Op 5: 데몬 재시작**(큐레이션 ① def_vector 확장): cmd에서 `schtasks /End /TN Ah-NotesRunner` → 남은 node 트리 `taskkill /T /F /PID <루트 pid>`(J·L 사이클 고아 프로세스 함정) → `schtasks /Run /TN Ah-NotesRunner` → 로그 기동 줄 확인.

- [ ] **Op 6: 앵커 지정(사용자) → 실측** — /graph 제안 [올리기] 또는 `/concepts/[slug]`·`/tasks/[slug]` 토글로 ≤6(스펙 §1 후보: Agents·Reinforcement Learning·Reasoning·Image generation·Image Classification·Language Modeling이 출발점). 관찰: 범례 편수·애매·겹침 경고(Reasoning↔LM 0.62 수준이면 경고 없음 — §1) · cluster 배치(극점·교차 논문이 두 극 사이 — Llama 2 표본) · 잔여 편수(§1 C 방식 0.2 → 6편 근처) · 서재 칩 필터(`?lane=` anchorId) · `/authors` 앵커 절 · 기관 궤적 막대 · Op 1 스크립트 재실행(task def_vector는 다음 curate 회차 뒤 채워짐 — `/status/jobs`에서 curate [지금 실행]은 사용자 결정).

- [ ] **Op 7: 배너 실측 채움 → 커밋(코디네이터)** — Step 6 배너의 첫 두 줄 `<…>`와 `실측(…)` 줄, Step 7의 `<YYYY-MM-DD>`를 Edit 단일 줄 치환(old = 현재 줄 전체)으로 채운다 → Step 9의 CRLF 검사 3줄 재실행 → `cm-T10-2.txt`:
```
docs: ARCHITECTURE N 배너 실측 채움 — 0053·0054 적용·재시작·앵커 지정 실측

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
```
→ `git add docs/ARCHITECTURE.md` → `git commit -F .superpowers/sdd/2026-09-24-anchor-bundle/cm-T10-2.txt`.

