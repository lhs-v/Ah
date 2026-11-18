# 앵커 묶음(cluster) 사이클 — 설계 스펙

작성 2026-09-24 · 전제: 인박스 여정 스펙(2026-09-19) §13 "사이클 2 브레인스토밍 입력" · 개념 층 사이클(2026-09-20, 큐레이터·개념 임베딩) · 실행 구조 리뉴얼(2026-09-23, 잡 13종·단일 데몬) · LLM 스택 통합·judge 은퇴(2026-09-24). 구 "Pass C"는 구현 없이 이 사이클로 흡수됐다(ARCHITECTURE 단계 이름 대응표).

## §0 결정(사용자, 2026-09-24)

| # | 결정 | 근거 |
|---|---|---|
| A1 | 앵커 = **사용자가 고른 개념·태스크 엔티티 ≤6**, 사용자 소유, 언제든 추가·제거·교체·순서 변경 | 결정론 우선·이름이 곧 화면의 색·그룹이라 흔들리면 안 된다. 96편에서 6개 고르는 데 5분 |
| A2 | 소속 = **단일(1순위) + 문턱**, 파생값은 **모든 앵커에 대한 유사도 벡터** | 색·그룹은 1순위, **위치는 벡터 전체**(교차 분야는 두 극 사이 · 문턱 미달도 가까운 쪽 근처에 놓인다) |
| A3 | 잔여(문턱 미달)는 **군집·이름 없음** — 상태 하나("어느 앵커에도 미달")만 | 잔여는 앵커 조합의 그림자라 조합을 바꾸면 통째로 바뀐다. 이름을 붙이면 사라질 이름이다 |
| A4 | 승격 제안 = **잔여 논문이 가장 많이 걸린 개념·태스크 상위 3**(결정론, LLM 0) | 이름은 그 엔티티 이름 |
| A5 | 앵커 설명 표 **없음** — 엔티티의 정의 절(entity_sections definition)이 곧 설명 | 같은 사실이 두 곳에 살지 않게. LLM 초안·갱신 이력도 절 편집 이력이 담당 |
| A6 | 관리 화면 = **엔티티 페이지 토글(올리기/내리기) + /graph 범례(순서·내리기·경고·승격 제안)** | 고르는 행위는 엔티티를 보며, 순서·색은 결과가 보이는 그래프에서. 페이지 신설 없음 |
| A7 | 소속은 **저장하지 않고 읽기 시 순수 계산** — 잡·표·신호 없음 | 가드레일 ① 파생 사본 금지. 96×6×1024는 ms 단위, 1,000편도 수십 ms. 앵커 교체 즉시 반영 |
| A8 | 중심 = **링크 논문 벡터 합 + 정의 임베딩×3**, 유사도 = **서재 평균을 뺀 코사인(centered)**, 초기 문턱 **0.2** | §1 탐침 실측 — 평균 제거 없이는 모든 논문이 모든 앵커와 0.8+라 구분 불가 |
| A9 | 앵커끼리 거의 같은 축(centered cosine ≥0.8)은 **막지 않고 경고** + 앵커별 **애매 편수** 표시 | 실측 Reasoning↔LLM 0.91, Reasoning↔CoT 0.90. 사용자 의도일 수 있어 규칙으로 막지 않는다 |
| A10 | 개념 임베딩 갱신은 큐레이션 회차(7일)의 기존 최신화에 맡긴다(최대 7일 지연 수용) · 큐레이터 **병합이 앵커 개념을 삼키면 anchors 행이 to로 따라가고 되돌리기도 같이** | 앵커 중심의 주 재료는 링크 논문이라 정의 1주 지연의 영향이 작다 |
| A11 | suggest 프롬프트 앵커 주입(§13 항목)은 **이번 범위 밖** | 연결 제안 프롬프트 변경은 노트 프롬프트 버전 게이트(prompts.ts 머리)가 전편 재생성을 유발할 수 있다 — 별도 판단 |

## §1 탐침 실측(2026-09-24, `output/probe-anchors.mts`·`probe-anchor-overlap.mts` — 읽기 전용) (탐침 스크립트는 감사 B1에서 삭제 — 결과는 이 절에 기록)

후보 앵커 6(태스크): Agents 7편 · Reinforcement Learning 20 · Reasoning 24 · Image generation 8 · Image Classification 16 · Language Modeling 40. 논문 96편, 임베딩 1024차원(mxbai), 전부 보유.

| 방식 | top1 유사도 p10/p50/p90 | 1·2순위 여유 p50 | 애매(여유<0.03) | 문턱별 잔여 |
|---|---|---|---|---|
| A 링크 평균 · plain cosine | 0.82/0.87/0.90 | 0.04 | 38편 | 0.7에도 0편 |
| B 이름 임베딩 · plain | 0.64/0.70/0.75 | 0.12 | 12편 | LM이 55편 독식, Agents 0 |
| A' 링크 평균 · centered | 0.23/0.44/0.67 | 0.21 | 8편 | 0.2→8 · 0.3→19 · 0.4→38 |
| **C 링크 합+정의×3 · centered** | 0.23/0.41/0.66 | 0.25 | 7편 | 0.2→6 · 0.3→24 · 0.4→45 |

표본(C): Chain of Thought → Reasoning 0.68 · Llama 2 → LM 0.58(Reasoning 0.36 — 사이에 놓임) · wav2vec 2.0 → 0.07(잔여). 링크 논문이 자기 앵커를 top1로 76/115 — 태스크 2개+ 논문이 한 앵커만 고르는 단일 소속의 상한. 정의 프라이어는 링크 적은 Agents(7)에서만 눈에 띄게 작동(4↔9편).

앵커 후보 간 centered cosine: Reasoning↔LLM(개념) 0.91 · Reasoning↔CoT 0.90 · LLM↔CoT 0.83 · LM↔Transformer 0.74 · Reasoning↔LM 0.62(상하위 — 12/40으로 깔끔히 갈림) · Image Classification↔Reasoning −0.75.

## §2 데이터와 계산

**표 `anchors`**(마이그레이션 0053, 6행 이하)
- `id uuid pk` · `kind text enum('method','task')` · `entity_id uuid`(FK 없음 — 플랜 판정 R1: 병합 시 A10 이전이 먼저 돌아야 해서 FK·cascade 둘 다 걸지 않는다. 없는 엔티티는 로더가 "재료 없음"으로 표시) · `position int`(0..5, 색 배정 순서) · `created_at` · `def_vector jsonb null`(태스크 앵커의 이름+설명 임베딩 — 개념은 method_embeddings를 읽으므로 null) · `def_model text null`.
- 유니크 `(kind, entity_id)` · 상한 6은 **API 검증**(DB 제약 아님 — 화면이 두 스위치를 갖지 않게 정책 표 관례와 동형).
- 색: `position` 순서로 기존 팔레트 6색(`LANE_HUE`/`HUE` — 새 색 발명 금지) 재매핑, 잔여 = 회색(`#6b7280`).

**순수 함수 `assignAnchors(input)`** — `src/anchors/assign.ts`, DB·네트워크 0
- 입력: 앵커 목록(순서·중심 재료) · 논문 벡터 Map · 링크(paper_methods·paper_tasks) · 개념 임베딩 Map.
- 서재 평균 μ = 논문 벡터 평균. 앵커 중심 = (Σ 링크 논문 벡터 + 3·정의 벡터)/(n+3) − μ — **가중 평균**(정정: 플랜 판정 R8 — §1 탐침 C가 쓴 공식이 이것이고 문턱 0.2·여유 0.05가 이 공식으로 잰 값이다. normalize 표기는 오기) (정의 벡터 없으면 링크 평균만 — 링크도 0이면 그 앵커는 "재료 없음"으로 표시하고 소속 0).
- 논문마다: `sims[]`(centered cosine, 앵커 순서) · `top`(argmax) · `second` · `margin` · `residual = sims[top] < ANCHOR_THRESHOLD(0.2)`.
- 부산물: 앵커별 편수·애매 편수(margin < 0.05) · 앵커 쌍 유사도(≥0.8 경고) · 승격 제안(잔여 논문에 걸린 개념·태스크 상위 3, 이미 앵커인 것 제외).
- 상수는 `src/anchors/vocab.ts` 한 벌: `ANCHOR_MAX 6` · `ANCHOR_THRESHOLD 0.2` · `AMBIGUOUS_MARGIN 0.05` · `OVERLAP_WARN 0.8` · `DEF_PRIOR_WEIGHT 3`.

**서버 로더 `loadPaperAnchors(db)`** — `src/anchors/load.ts`: anchors·embeddings·paper_methods/paper_tasks·method_embeddings를 읽어 `assignAnchors`를 한 번 부르고 `Map<paperId, {anchorId|null, hue, name, sims, residual}>` + 부산물을 돌려준다. 요청당 1회(캐시 없음 — 1,000편까지 수십 ms, 그 뒤 필요하면 프로세스 메모).

**태스크 앵커의 정의 임베딩**: 지정 시점에는 null(웹은 Ollama를 부르지 않는다 — curate/embed.ts 규율). 큐레이션 회차 ①(임베딩 최신화)이 `anchors.def_vector is null and kind='task'`를 함께 채운다(텍스트 = 이름 + CWC description, `def_model` 기록). 그 사이 중심 = 링크 합(§1 A'≈C).

**삭제**: `my_areas`·`task_area_map` 표(0053 DROP — 실DB 0행) · `src/classify/my-areas.ts`(seed 룰·HUE는 `src/anchors/palette.ts`로 이사) · `classify_inbox.kind` 구 4종(`unmapped_task`·`unclassified_paper`·`split_proposal`·`merge_proposal`) + `note_area_suggest` enum 값 제거(실DB 실측 2026-09-24: `unclassified_paper` rejected 25행뿐 — 0053이 그 행을 지운 뒤 enum을 좁힌다) · `/api/classify {seed}` 갈래 · 은퇴 이름 트립와이어에 `myAreas|taskAreaMap|seedMyAreas|paperMyArea|MY_AREA_SEED` 추가.

**큐레이터 연동**: `applyCurateDecision`의 merge(from→to)에서 `anchors.entity_id = from`이면 to로 갱신(to가 이미 앵커면 from 행 삭제 — 6 상한 유지) · `revertMethodRevision`의 merge 역연산에서 복원. discard가 앵커 개념을 폐기하면 anchors 행 삭제 + 되돌리기 시 복원 불가(원장 `before`에 anchor 표지 기록).

## §3 화면·API

- **엔티티 페이지 토글**(`/concepts/[slug]`·`/tasks/[slug]` 머리): [앵커로 올리기]/[앵커에서 내리기]. 6개 차 있으면 비활성 + "앵커 6개 — /graph 범례에서 하나 내리세요". `POST /api/anchors {kind, entityId}`(409 상한·409 중복·404 엔티티) · `DELETE /api/anchors/[id]`.
- **/graph 범례**: 앵커 순서대로 색견본·이름·소속 편수·애매 편수 · 위/아래로 순서 변경(`PATCH /api/anchors/order {ids}` — 색이 따라 바뀜) · [내리기] · 겹침 경고 한 줄 · 승격 제안 3([올리기] = POST) · 앵커 0개면 "앵커를 정하세요 — 제안 3 또는 개념·태스크 페이지에서". `GET /api/anchors` = 로더 부산물 그대로(정정: 플랜 판정 R10 — `/state` 접미 없이 POST와 같은 경로).
  **2026-11-18(§7)**: ▲▼ 목록 머리 `색 순서 — ▲▼로 색을 바꿉니다` · 겹침 경고 말 `A와 B는 거의 같은 주제입니다`(수는 title) · 승격 제안 머리·줄은 관리 페이지와 같은 말. 작은 조종 칸으로 남고 점검 목록은 관리 페이지에만.
- ~~**그래프 cluster 모드**: 앵커 극점을 원주에 순서대로 놓고 논문 위치 = Σ softmax(sims/τ)·극점(τ 상수 vocab) + 잔여는 바깥 띠(반지름 1.15)·회색. 앵커 0개면 현행 PCA 배치. 색 = 1순위 hue.~~ — 2026-11-18 군집 탭을 걷었다(§7.3).
- **소비처 이전(22파일)**: taskAreaMap/myAreas 조인을 `loadPaperAnchors`로 — `graph/query2.ts`(노드 myArea* 칸 → anchor*)·`graph3-client.tsx`(집계·격리·범례)·`graph/area-legend.ts`·`graph/lanes.ts`·`graph/view3.ts`·`graph/singularity.ts`(검색 매치 myAreaName→anchorName)·`graph/map-stats.ts`·`graph/top-authors.ts`·`app/authors/page.tsx`·`app/library/page.tsx`·`app/papers/[id]/paper-hub-data.ts`·`app/api/sky`·`app/api/palette`·`app/command-palette.tsx`·`classify/lens-queries.ts`(/tasks 트리: Area→앵커, 앵커 없는 태스크는 "잔여" 절)·`insights/venue-card.ts`·`institutions/trajectory.ts`·`notes/merge-method.ts`(주석)·`notes/anchor-color.ts`(무관 — 노트 섹션색, 이름만 겹침·무접촉)·`app/api/classify/route.ts`. 화면 문구 "내 Area" → "앵커". 테스트 11파일 동반 이전.
- **빈 상태**: 앵커 0 = 전부 회색(현행과 같음) + 서재·/graph 안내 한 줄.

## §4 테스트
- `assignAnchors` 순수(PGlite 없음): 중심 공식·centered cosine·문턱·margin·residual·부산물(편수·애매·겹침 경고·승격 제안) · 앵커 0·1·6 · 재료 없는 앵커 · 정의 벡터 유무.
- 로더(PGlite): anchors+embeddings+링크 조인 → Map 형상 · 태스크 def_vector null 경로.
- API: 상한 6·중복·404·순서 PATCH·state 형상.
- 큐레이터 연동: merge from=앵커 → to로 이전 · to도 앵커면 삭제 · revert 복원 · discard.
- 소비처 회귀: 기존 11 테스트를 앵커 시드로 옮겨 통과(집계·색·격리) · 그래프 cluster 배치 순수(극점·softmax·잔여 띠).
- 은퇴 트립와이어 + gone 파일 + 0054 뒤 표 없음(정정: 플랜 판정 R7 — DROP은 소비처 이전 뒤 0054).

## §5 운영
- 0053·0054 적용(db:migrate 1회 — 정정: 플랜 판정 R7의 2단계. 실DB my_areas/task_area_map 0행 — 백필 없음) → dev 서버 재시작(새 라우트) → 데몬 재시작(큐레이션 ① 확장) → 사용자가 /graph 제안 3 또는 엔티티 페이지에서 앵커 지정 → 실측: 소속 분포·애매·겹침 경고·cluster 배치·서재 칩·저자/기관 집계.

## §6 이월
- suggest 컨텍스트 앵커 주입(A11) · 잔여 자동 군집·이름(서재가 수백 편이 되면 재평가) · 앵커 개념 개명 즉시 재임베딩(현재 ≤7일) · 다중 소속 표시(2순위는 파생값에 이미 있음) · 앵커 소속 캐시(만 단위 편수 때) · `areas`(CWC area) 표 정리 여부.

## §7 하늘 순서 · 색 순서 · 앵커 관리 점검(2026-11-18 — 지도 보기 구조, 사용자 결정 · 검토 `docs/2026-11-18-map-views-review/README.md` §4.4·§4.6)

### 7.1 자리와 색은 다른 일이다
- **색 순서** = `anchors.position`(사용자가 ▲▼로 정한다 — A6 그대로). 화면 머리: 지도 범례 `색 순서 — ▲▼로 색을 바꿉니다` · /anchors `현재 앵커 · 색 순서` + `▲▼로 바꾸면 앵커 색이 바뀝니다. 하늘의 자리는 인용으로 정해 따로 둡니다.`
- **하늘 순서** = 계보의 인용 기준 순서 **한 벌**(`src/graph/anchor-order.ts citationAnchorOrder` — 이웃 앵커 사이 서재 하중 인용 합 최대, 입력 이름순, 잔여 논문이 있으면 열린 줄 · 잔여는 늘 끝).
  앵커가 순서대로 늘어선 자리가 모두 이것을 쓴다: 계보 칸 · 지도 `앵커만` 칩 · 범례 앵커색 줄 · 통계 도넛 · 기관·저자 찾기 목록의 앵커 절 · 2단계 출처 물줄기. /anchors는 `하늘에서 이웃한 순서: A → B → … → 잔여 — 서로 인용이 많은 앵커끼리 이웃합니다.` 한 줄로 보인다.
  (/tasks·/concepts의 앵커 절 칩 줄은 아직 색 순서다 — 지도 밖이라 이번 범위 밖, 이월.)

### 7.2 안정 — 앵커 집합이 바뀔 때만 다시 정한다
- 표 `anchor_sky_order`(마이그레이션 **0077** — 더하기만, 행 하나 `slot = "sky"`): `anchor_ids jsonb`(하늘 순서) · `names jsonb`(그때 이름) · `anchor_set text`(행 id·종류·엔티티 id의 서명 — position은 넣지 않는다) · `previous jsonb`(바로 앞 순서 id·이름 — 알림 재료) · `computed_at`.
- 판단 `decideSkyOrder`(순수): 서명이 같으면 저장 순서 그대로(인용이 늘어도 · 색 순서를 바꿔도 하늘이 돌지 않는다) · 다르면(올림 · 내림 · 큐레이터 합침으로 엔티티가 바뀜) 새로 정하고 앞 순서를 `previous`로 남긴다 · 처음 계산은 알리지 않는다.
- 쓰기 = `src/anchors/sky-order-store.ts` 한 곳(`loadSkyOrder`) — /graph를 읽을 때(그래프 재료)와 /anchors·`GET /api/anchors?detail=1`을 읽을 때(`skyOrderMaterialFor` — 지도와 같은 사실: map_status active 논문의 1순위 앵커 · citations auto/approved 중 load). 어느 길로 앵커가 바뀌어도(API · 큐레이터 회차 · 손) 다음 읽기가 따라잡는다. 베스트 에포트 — 표가 없거나(0077 적용 전) 읽기 전용이면 계산한 순서를 그대로 낸다(같은 데이터 → 같은 순서).
- 알림 한 줄(지도 배치 묶음 아래): `2026년 11월 18일에 하늘의 앵커 자리를 다시 정했습니다 — Speaker Diarization을 앵커로 올렸습니다. 서로 인용이 많은 앵커끼리 이웃합니다.` + `닫기`(이 브라우저 localStorage — 보는 사람의 편의). 이득 문턱으로 저절로 바꾸는 규칙은 두지 않는다(실측 전 — 빌린 수 금지).

### 7.3 군집 탭을 걷으며 옮긴 것 — 앵커 관리 페이지(/anchors)의 두 칸을 넓혔다(새 페이지·새 칸 없음)
사용자 11-18 "앵커 관리는 따로 페이지가 있는 거로 기억하는데 파편화 없이 하는 거 맞지?" — 그 페이지의 **기존 두 칸**(현재 앵커 · 후보)에 넣었고, 지도 범례는 작은 조종 칸(▲▼ · 내리기 · 경고 · 제안 · `앵커 관리 →`)으로 남긴다.
- **현재 앵커 칸**: 머리 `현재 앵커 · 색 순서` · 하늘에서 이웃한 순서 한 줄 · **거의 같은 앵커**(옛 겹침 경고 줄 — OVERLAP_WARN 이상, 말 `A와 B는 거의 같은 주제입니다 · 두 앵커 사이 별 N편 — 합칠지 살펴보세요`) · **애매한 별 N편 — 두 앵커 사이에 걸친 별**(소속 논문 중 1·2순위 차 < AMBIGUOUS_MARGIN — 앵커 행의 "애매"와 같은 셈 · 두 앵커 쌍마다 접힘 · 줄 = `연도 · 제목` → `/graph?focus=<id>`).
- **후보 칸**: 승격 제안을 **잔여에 든 비율 순**으로(아래) · **잔여 구성 — 어느 앵커에도 들지 않은 논문 N편의 주 태스크**(주 태스크별 편수 — 계보 잔여 칸 안의 작은 칸과 같은 열쇠 · 줄 = `/graph?task=<slug>`, 주 태스크 없음은 `_misc` · 앞 SECTION_ROW_LIMIT줄 뒤 접기).
- 재료: `src/anchors/review.ts anchorReview`(순수) · `src/anchors/load.ts loadAnchorReview`(주 태스크·제목) — `GET /api/anchors?detail=1`과 /anchors 서버 렌더에만 싣는다(지도 범례 응답에는 없다).
- **별 카드 한 줄**(지도): `두 앵커 사이: Agents · Agent Memory`(위와 같은 애매) · 잔여면 `어느 앵커에도 들지 않음 · 가장 가까운 앵커는 Reasoning`. 재료 `PaperAnchor.fit`(`fitOf` — top·second는 앵커 인덱스 R24, sims로 다시 짜지 않는다) → `G2Node.anchorFit`.
- 걷은 것: `/api/graph/cluster` · `src/graph/anchor-cluster.ts` · `src/anchors/layout.ts`(anchorPoleLayout) · vocab `CLUSTER_TAU`·`RESIDUAL_RADIUS` · singularity `clusterLayout`·`CLUSTER_R_MAX`(은퇴 트립와이어 `FORBIDDEN_MAP_VIEWS`).

### 7.4 승격 제안 — 빈도가 아니라 특유성
- 실측(11-18): 편수 순이면 질문 응답 33/87(38% — 여러 앵커에 두루 걸친 범용 태스크)이 화자 나누기 30/30(100%) 앞에 섰다. 비율만으로 세우면 1/1·2/2 태스크가 맨 앞에 선다(잔여에 걸린 태스크 63개 중 29개가 2편 이하).
- 규칙(`proposals.ts` — focus가 있을 때): 태스크 먼저(그대로) → **잔여에 든 비율의 아래 한계**(윌슨 점수 구간 하한 `shareFloor`, z = 1.96 — 95% 신뢰의 관례값을 빌렸다) → 잔여 편수 → 이름. 범용 제외(GENERIC_SHARE)는 그대로.
  11-18 상위 3 = Speaker Diarization 30/30 · Automatic Speech Recognition 28/31 · Text classification 17/19(옛: 질문 응답 33 · 화자 나누기 30 · 음성 인식 28).
- 말: 머리 `승격 제안(태스크 먼저 · 잔여에 든 비율 순 · 편수가 적으면 낮춰 셈)` · 줄 `태스크 · 잔여 30/30편`(title `X가 걸린 논문 30편 중 30편이 어느 앵커에도 들지 않았습니다`) — 지도 범례와 /anchors가 같은 상수(`anchor-ui.ts PROPOSALS_HEAD·proposalShareText`).

