# 엔티티 지도(기관|저자 렌즈) 사이클 — 설계 스펙

작성 2026-09-24 · 전제: 기관 사이클(2026-09-19, institutions·paper_institutions·이동 `institutionMovements`) · 기관 §13 후속 3건(2026-09-24, `paper_authors.affiliations`) · 앵커 묶음(2026-09-24, `loadPaperAnchors`·앵커 색 6) · 정본 `docs/ARCHITECTURE.md`. 대상: /graph의 **행위자 모드를 대체**한다 — 현 행위자 모드는 논문을 `orgs[0]` 문자열로 묶어 껍질·번들만 그리고(저자는 노드가 아님), 새 지도는 **기관 또는 저자가 노드**다. 레퍼런스 조사 2편(기능·UX, 각주)과 실DB 탐침(§1)을 반영했다.

> 지도(`/graph`) 전체의 **연출·관측 기록 순회·폴드 터치 레이아웃**은 지도 UX 스펙(`2026-10-23-graph-ux-design.md`, 10-23)이 정본이다 — 이 스펙은 엔티티 지도 모드만.

## §0 결정(사용자, 2026-09-24)

| # | 결정 | 근거 |
|---|---|---|
| E1 | **엔진 하나, 렌즈 둘**(기관 \| 저자). 노드 = 엔티티, 크기 = 편수, 색 = 앵커 분포, 실선 = load 인용 흐름, 점선 = 이동(기관) / 공저(저자) | 행위자 모드 대체. 저자 지도도 같은 그림 문법으로 |
| E2 | **배치 토글**: 시간축×앵커 극점 \| 관계(힘 배치). 노드·선·색은 같고 위치만 바뀌며 애니메이션으로 잇는다 | 1(축)과 2(관계)를 자연스럽게 분리해 보여 달라는 요청. 혼합 배치는 세로축 의미가 사라져 기각 |
| E3 | ego 포커스 뷰(클릭한 노드 중심 재배치)는 **이월** — 카드 버튼 자리만 예약 | "3번도 좋아 보임" — 1번 먼저 |
| E4 | 노드 문턱 **기관 2편·저자 3편**, 미달은 "그 외 N" 한 덩어리(클릭 → 이름 목록), 문턱은 슬라이더로 조절, **상위 기관 기본 접힘**(전역 토글) | 점구름 방지. 실측 기관 22·저자 113 |
| E5 | 선 규칙: **분수 계수 가중치 + 노드당 상위 2(유출·유입) ∪ 전체 상위 2N**, 나머지는 호버·클릭 때만. 굵기·카드 = 원시 편수, 힘 배치 스프링 = 정규화(관측÷기대) | §1 실측 — "편수 ≥2" 문턱은 기관 22개에 181선·저자 113명에 6,330선(헤어볼). 원인은 저자 수백 명 기술 보고서 20편[^frac] |
| E6 | 공저 가중 = Σ 1/(저자수−1) | VOSviewer fractional 정의[^vos] |
| E7 | 인용 흐름 = **load 인용만**(status auto·approved), 범례에 정의 한 줄. 자기 인용(같은 엔티티 안)은 선 없이 카드 숫자 | nominal은 유명세 지도가 된다. S2 "Highly Influential"(≈15%) 선례[^s2] |
| E8 | 껍질: **저자 렌즈·관계 배치·토글 기본 꺼짐**. 그룹 자석으로 모은 뒤 **볼록한 둥근 윤곽선 + 상단 고정 라벨(기관명·인원)**, 보이는 저자 3명 이상 그룹만. 기관 렌즈 껍질 없음 | 현 껍질(볼록 다각형 α0.05, 배치와 무관)은 "직관적이지 않다". 그룹 오버레이는 과제 정확도 −25%(토글 근거)[^hull] |
| E9 | 연도 슬라이더 = **범위 필터, 위치 고정**. 범위 안 논문만으로 크기·색·선을 재계산, 범위 밖은 흐림(0.15). 기본 전체 | mental map 안정성·VOSviewer 오버레이 관례[^dyn] |
| E10 | 클릭 = **카드 + 선 강조 유지**(CardShell 재사용), 호버 = 일시 이웃 강조. Esc·빈 곳 클릭 해제 | Kumu showcase/focus 구분[^kumu] |
| E11 | 노드 색 = **주 앵커 채움 + 바깥 링을 앵커 비율로 분할**(RGB 혼합 금지). 화면 반지름 6px 미만은 단색 | 섞은 색은 범례로 되읽을 수 없다 |
| E12 | 시간축 x = **중앙값 연도**, 활동 구간(첫~마지막 연도) 얇은 막대 | 평균은 오래 활동한 기관을 중간에 잘못 놓는다 |
| E13 | 방향 = **화살촉 대신 가늘어지는 선**(출발 굵고 도착 가늘게) | Holten & van Wijk 2009[^taper] |
| E14 | 라벨 = ~~화면 100px 격자~~ **충돌 기반 배치**(09-25 시인성 묶음): 후보 R→T→B→L, 노드 원·다른 라벨·캔버스 밖과 겹치면 다음 후보, 전부 막히면 생략(선택·호버·중심만 R 강제), 반지름 6px 미만 생략, 우선순위 껍질 라벨 → 선택·호버·이웃 → 편수 · 후광 3px·12px·110px 말줄임·위계 2단 | sigma.js·Gephi avoidOverlap·Vega label[^sigma] |
| E15 | 전환 = 2단 약 1초(선 페이드아웃 200 → 노드 이동 700 → 선 페이드인 200), 렌즈 전환 크로스페이드 300, `prefers-reduced-motion`이면 즉시 | Heer & Robertson 2007·GraphDiaries[^heer] |
| E16 | 하지 않음: 별칭 병합표(기관 별칭 원장·저자 정체성 검증기가 그 역할), 표 뷰, 키보드 노드 순회, 버스트 탐지, 상위 기관 component/associate 구분(parentId 하나·5건 → 단순 합산), 노드별 펼침 애니메이션 | 범위 절제 |
| E17 | 기관 없는 논문 10편은 채우지 않는다(사용자 "굳이 필요 없음") — 기관 렌즈에서 그 논문은 재료가 아니다 | 기관 후속 결정 그대로 |

## §1 탐침 실측(2026-09-24, `output/probe-entity-map.mts` — 읽기 전용, 96편) (탐침 스크립트는 감사 B1에서 삭제 — 결과는 이 절에 기록)

연도 분포 2013:1 … 2022:10 2023:13 2024:12 2025:11. 기관 노드 전체 53 · ≥2편 22 · ≥3편 13 · 상위 있음 5(Google 20·Google DeepMind 14·OpenAI 12·Meta AI (FAIR) 10·Stanford 9 …). 저자 노드 전체 3,997 · ≥2편 882 · ≥3편 113 · ≥4편 32. load 인용 쌍 498/645. 이동 5건(전부 현재 소속 꼬리). 저자 노드 113명의 소속 재료: current_affiliation 54 · 논문 소속 5. 저자 >30명 논문 20편(Gemini 1,343 · Llama 3 500 · Gemini 2.5 499 · GPT-4 279 …).

| 선 | 편수 ≥2 | 분수 가중 ≥1 | 분수 ≥2 | 노드당 상위 3(유출∪유입) |
|---|---|---|---|---|
| 기관 흐름(22개 사이) | 181 | 69 | 37 | 106 |
| 저자 흐름(113명 사이) | 6,330 | 0(최대 0.17) | 0 | 645 |
| 공저(113명 사이, 1/(k−1)) | 1,376 | ≥0.1: 123 · ≥0.2: 19 | — | — |

결론: 편수 문턱은 헤어볼, 분수 계수는 거대 저자 논문을 자연히 누른다. 저자 흐름은 절대값이 작아도 **노드당 상대 순위**로 고르면 된다(E5). 예상 엣지 수: 기관 ≈44 · 저자 ≈226(전체 2N 상한).

## §2 데이터와 계산 (`src/entity-map/`, 순수 — DB·네트워크 0)

**`vocab.ts`** 상수 한 벌: `INST_MIN_PAPERS 2` · `AUTHOR_MIN_PAPERS 3` · `EDGE_TOPK_PER_NODE 2` · `EDGE_GLOBAL_FACTOR 2` · `HULL_MIN_MEMBERS 3` · `LABEL_BOX_PAD 3`·`LABEL_NODE_PAD 2`(격자 폐지) · `LABEL_MIN_R 6` · `MAP_W 1200` · `MAP_H 720` · `MAP_PAD 60` · `FORCE_ITER 300` · `COLLIDE_ITER 50` · `T_EDGE_FADE 200` · `T_MOVE 700` · `T_STAGGER 5`(노드당 ms, 최대 200) · `T_CROSSFADE 300` · `T_SLIDER_FADE 250` · `T_HOVER 150` · `DIM_NONNEIGHBOR 0.3` · `DIM_OUT_OF_RANGE 0.15` · `EDGE_W_MAX`(굵기 상한). 노드 반지름은 `nodeRadius(papers)`(`src/graph/force-config.ts` 7+2√n) 재사용 — 반경 문법 한 벌.

**`types.ts`**
```ts
type Lens = "institution" | "author";
type EntityNode = { id: string; kind: Lens; slug: string; name: string;
  papers: number; fractional: number; paperIds: string[]; years: number[];
  medianYear: number | null; span: [number, number] | null;
  anchorShare: number[];           // anchors.position 순, 합 1 (앵커 있는 논문 기준) · 전부 잔여면 []
  dominant: number | null;         // anchorShare argmax · 잔여 null
  parentId: string | null; hullGroup: string | null; // 저자 렌즈: 현재 소속 기관 id(별칭 원장으로 해소) · 없으면 null
  selfCites: number; inLoad: number; outLoad: number };
type EntityEdge = { source: string; target: string; kind: "cite" | "move" | "coauthor";
  count: number; weight: number; norm: number; shown: boolean;
  evidence: { citing: string; cited: string }[] | { paper: string }[] | { paper: string; authorSlug: string; authorName: string }[] };  // cite: 논문 쌍 · coauthor: 논문 · move: 누가·근거 논문
type EntityMap = { lens: Lens; collapsed: boolean; nodes: EntityNode[]; edges: EntityEdge[];
  others: { count: number; list: { name: string; slug: string; papers: number }[] }; // 편수 desc → 이름
  years: { min: number; max: number; histogram: Record<number, number> };
  anchors: { id: string; name: string; hue: string }[];
  papers: Record<string, { title: string; year: number | null; slug: string; anchorIdx: number | null }>; // slug = id(papers 표에 slug 없음) · anchorIdx = anchors 위치, 잔여 null(슬라이더 색 재계산 재료)
  layouts: { time: Record<string, XY>; force: Record<string, XY> };
  hulls: { group: string; name: string; members: string[]; path: XY[] }[] };
```
`anchorShare`는 논문별 1순위 앵커(`paperAnchorOf(...).anchorId`)의 편수 비율. 앵커 비율·연도·편수는 **전체 기간** 값이고, 슬라이더 재계산은 클라이언트가 `paperIds`·`evidence`·`papers` 사전으로 한다(서버 재요청 없음).

**`edges.ts`**
- 인용: load 인용(citing p → cited q)마다 S = p의 노드 엔티티 집합, T = q의 노드 엔티티 집합(문턱 미달·"그 외"는 제외, 접기면 상위로 치환). 각 (s,t), s≠t에 `weight += 1/(|S_all|·|T_all|)`(분모는 **문턱과 무관한 전체 인원** — 노드가 아닌 저자도 몫을 가져간다), `count += 1`, evidence에 (p,q). s = t는 `selfCites`.
- 공저: 논문마다 노드 저자 쌍에 `weight += 1/(k−1)`(k = 전체 저자 수), `count += 1`.
- 이동: `institutionMovements` → 접기 시 `collapseToParent` → (from,to)별 count·근거(authorSlug·논문). 전부 shown(실측 5건).
- 정규화 `norm = weight·W / (s_i·s_j)`(W = 전체 weight 합, s = 노드의 weight 합), 최대값으로 0~1.
- 선택 `shown`: 노드마다 weight 상위 `EDGE_TOPK_PER_NODE`(유출·유입 각각) 후보 합집합 → 전체 weight 상위 `EDGE_GLOBAL_FACTOR × N`. 동률은 count desc → source slug → target slug.

**`build.ts`** `buildEntityMap(input, { lens, collapseParents })`: **접기 → 문턱**(상위 기관의 합산 편수로 문턱을 잰다 — E4 "기본 접힘"이 뜻을 가지려면 이 순서다; 접기 = 자식 편수·논문·앵커를 상위로 합산, 상위가 목록에 없으면 자기 자신) → "그 외"(count·이름 목록 전부) → 노드 통계(median·span·anchorShare·dominant·hullGroup) → `edges` → 두 배치 → 껍질. 결정론: 노드 순서 = 편수 desc → slug asc.

## §3 배치

두 배치는 같은 상자(`MAP_W`×`MAP_H`, 여백 `MAP_PAD`). 난수 0, 동률 slug asc, 반복 횟수 고정.

**시간축 `time-layout.ts`**: x = pad + (medianYear − years.min)/(years.max − years.min)·(W−2pad) — 축은 서재 전체 연도 범위로 고정(슬라이더 무관). y = 앵커 k개를 position 순으로 위→아래 등간격 극점 y_i에 놓고 `Σ share_i·y_i`; anchorShare가 []면 잔여 띠 y = H − pad/2. 겹침: x 정렬 뒤 원(최소 거리 1.2·(rᵢ+rⱼ)+2·NODE_MARGIN)이 겹치는 쌍을 **세로만** 대칭 밀어내기 `COLLIDE_ITER`회, [pad, H−pad] 클램프. 활동 막대: x(span[0])~x(span[1]), 한 해면 없음. 앵커 0이면 극점 없이 y 한 줄(범례 안내).

**관계 `force-layout.ts`**: 초기 = 편수 desc 황금각 나선(`movement-layout.ts` 방식). `FORCE_ITER`회, 단계 폭 선형 냉각. 힘: ① 척력 전 쌍(1/d², 상한) ② 스프링 = norm·(d − L0), **shown 여부와 무관하게 후보 엣지 전부** ③ 중심 중력 약하게 ④ 저자 렌즈만 hullGroup 무게중심 자석(멤버 ≥ `HULL_MIN_MEMBERS`). 상자 클램프. 고립 노드는 척력만 받아 바깥으로 — 범례 주의문 "위치의 중심은 중요도가 아닙니다".

**껍질 `hull.ts`**: 멤버 원을 (r + pad)만큼 키운 8방향 점들의 볼록 껍질(`view3.ts convexHull` 재사용) → 꼭짓점을 호로 잇는 둥근 경로(폴리라인 근사, 클라 `ctx` 직접 그림). 라벨 기준점 = 최상단 점.

## §4 렌더·인터랙션 (`src/app/graph/entity-map-client.tsx` + 순수 `entity-map-ui.ts`)

**기준 뷰포트(2026-09-25 추가, 사용자 결정)**: 데스크톱 1440×900(캔버스 ≈ 창 − 패널 260px = 1160×760, 지도 단위 1 ≈ 1px) · 최소 지원 1024×700(라벨 수만 줄어든다) · 1920 이상은 라벨이 자동으로 는다 · 모바일은 대상 아님. 모든 px 상수는 이 기준의 CSS px이며 DPR은 캔버스가 처리한다(`vocab.ts REF_VIEWPORT`·`MIN_VIEWPORT`). 시인성 원칙(레퍼런스 조사 ref-legibility): "덜 보여주되 온전하게" — 라벨 후광·충돌 기반 라벨 배치(격자 폐지)·노드 여백 1.2·(rᵢ+rⱼ)+2·8·엣지 기본 알파 0.15·라벨 위계 2단·포커스 중 비이웃 라벨 숨김.

자체 `<canvas>` + rAF(react-force-graph-2d 미사용 — 배치가 이미 있고 가늘어지는 선·비율 링·둥근 껍질을 직접 그린다). 그리기 순서: 연도 격자·극점 라벨(시간축) → 껍질(관계·토글) → 활동 막대(시간축) → 비강조 엣지 → 강조 엣지 → 노드(채움+링) → 선택 링 → 껍질 라벨 → 노드 라벨.

- 노드: 주 앵커 hue 채움, 바깥 링 = anchorShare 분할(범례 6색 1:1), 화면 반지름 < `LABEL_MIN_R`면 링 생략. 잔여 = `RESIDUAL_HUE`. 범위 밖 = `DIM_OUT_OF_RANGE`·링 생략.
- 엣지: cite = 사다리꼴(출발 폭 = 굵기, 도착 폭 = 1px), move = 같은 형태 + 점선, coauthor = 균일 점선. 굵기 = 1 + √count, 상한 `EDGE_W_MAX`. 새 색 없음 — 엣지는 기존 지도의 엣지 색 토큰(계보 모드 인용 선과 같은 중립 톤)을 재사용해 노드 색과 충돌하지 않게 한다.
- 라벨: 충돌 기반 배치(E14), 말줄임, 전체 이름은 카드.
- 호버: `T_HOVER` 페이드, 이웃·그 엣지 밝게(숨은 엣지도 임시 표시), 나머지 `DIM_NONNEIGHBOR`. 선택 중에는 보조 강조만.
- 클릭: 선택 링 + 카드 + 이웃 강조 유지. 재클릭·빈 곳·Esc·카드 닫기 해제. URL 무변(선택은 일시).
- 전환: 배치 토글 = 엣지 페이드아웃 → 노드 이동(ease-in-out, 정렬 순 `T_STAGGER`) → 엣지 페이드인, 전환 중 클릭 무시(기존 모드 전환 잠금 문법), 껍질 윤곽은 이동 뒤 표시. 렌즈 전환·접기·문턱 = `T_CROSSFADE`(선택·호버 해제, 연도 범위·배치 유지). reduced-motion 즉시.
- 슬라이더: 양끝 손잡이 + 연도별 편수 히스토그램(전체 고정). 드래그 중 즉시, 놓으면 `T_SLIDER_FADE`. 범위 안 편수 0 노드 = 흐림, 범위 안 근거 0 엣지 = 숨김.
- 카드 `entity-map-card.tsx`(CardShell·CardHead·CardSection·CardRow): 머리(종류·이름·엔티티 페이지 링크) → 숫자(편수 전체·분수, load 유입·유출, 자기 인용, 활동 연도) → 앵커 막대 → 인용 상위 5(방향 표기, 클릭 = 그 노드 선택) → 이동/공저 상위 5(이동은 근거 두 줄) → 논문 목록(연도순, 링크) → 버튼(상위 기관 펼치기/접기 = 전역 토글 · ego 자리 예약은 주석만). "그 외 N" 칩 클릭 = 이름·편수 목록 카드.
- 범례 `entity-map-legend.tsx`: 기존 컨트롤 창 자리·다크 토큰·btn 문법. 렌즈 · 배치 · 선 레이어(인용 / 이동 또는 공저) · 껍질 · 상위 접기 · 문턱 슬라이더 · 연도 슬라이더 · 앵커 색 목록(`anchor-legend` 색 표 읽기 전용) · "그 외 N" 칩 · 표시 N/전체 M · 주의문 · "인용 흐름 = load 인용 편수".
- 빈 상태: 노드 < 3 → 이유 + 문턱 낮추기 안내 · 범위 안 0 → "범위 넓히기" · 앵커 0 → "앵커를 지정하면 세로축이 생깁니다".
- 기본값: 기관 렌즈 · 시간축 · 이동 점선 켬 · 공저 점선 켬 · 껍질 끔 · 접기 켬 · 전체 연도.

## §5 화면·API·파일

- `GET /api/graph/entity?lens=institution|author&collapse=0|1` (`export const dynamic = "force-dynamic"`, `/api/graph/cluster` 관례) → `EntityMap` JSON. lens 오류 400.
- `src/entity-map/load.ts` `loadEntityMap(db, lens, { collapseParents })`: papers(ready·연도) · paper_institutions · paper_authors(+논문별 전체 저자 수) · citations(load, auto/approved) · institutions(parentId·mergedIntoId — 흡수 기관 제외) · authors(current_affiliation → `loadAliasMap`으로 기관 id) · `institutionMovements` · `loadPaperAnchors` → `buildEntityMap`.
- /graph 통합: `GraphMode` `actor` → `entity`, `GRAPH_MODE_COPY.entity = { label: "기관·저자", description: "기관과 저자를 노드로 본 인용 흐름·이동·공저 지도" }`. `graph3-client.tsx`는 `mode === "entity"`일 때 ForceGraph2D·논문 컨트롤 대신 `<EntityMapClient>` 렌더(분기 하나). URL `?mode=entity&lens=&layout=`. `loadGraph2`·`/graph/page.tsx` 무접촉. (2026-10-21 추가) 모드 세그먼트 줄 끝에 **"일지" 링크**(모드 아님 — 점선 테두리, `/graph/journal?from=/graph`, 관측 일지 스펙 `2026-10-21-journal-design.md`) — 두 지도(논문·엔티티)가 같은 `modeSegment`를 쓰므로 양쪽에 선다.
- 삭제: `singularity.ts` `actorLayout`, graph3-client의 `actorPos`·`actorOrgGroups`·조직 hull/번들 그리기 블록·`"actor"` 분기, 관련 테스트 케이스. `bundleGroups`는 계보 모드 area 번들이 쓰므로 **유지**(플랜 검사 정정), `convexHull`(view3)은 개념 모드가 쓰므로 유지.
- 새 파일: `src/entity-map/{vocab,types,edges,build,time-layout,force-layout,hull,load}.ts` · `src/app/api/graph/entity/route.ts` · `src/app/graph/{entity-map-client.tsx,entity-map-ui.ts,entity-map-legend.tsx,entity-map-card.tsx}` · 테스트 `tests/entity-map/*.test.ts` · `tests/home/entity-map-{card,legend}-render.test.tsx` · `tests/api/entity-map-route.test.ts`.

## §6 테스트

- 순수: `edges`(거대 저자 논문 두 편 상호 인용의 가중치가 소형 논문 한 쌍보다 작다 · 분모는 전체 인원 · 상위 2∪2N · 자기 인용 제외 · 공저 1/(k−1) · 동률 규칙) · `build`(문턱·그 외·접기 합산과 같은 상위끼리 엣지 소멸·hullGroup·median·span·anchorShare) · `time-layout`(축 고정·반반이면 극점 중간·잔여 띠·겹침 없음·결정론) · `force-layout`(결정론·상자 안·고립 노드가 더 바깥·자석이 그룹을 좁힌다) · `hull`(볼록·멤버 포함·라벨 최상단) · `entity-map-ui`(격자·6px·예외·타이밍·reduced-motion·히트·사다리꼴·링 각도 합 2π·슬라이더 재계산).
- PGlite: `load`(픽스처 기관 3·저자 5·load 인용·이동 1·앵커 2 → 두 렌즈 형상·두 배치·논문 사전·근거) · API 라우트(400·collapse·force-dynamic).
- 렌더: 카드(숫자·막대·이동 근거·그 외 목록) · 범례(토글 상태·빈 상태 3종).
- 회귀: `loadGraph2` 무접촉 → `mode-regression`·`query2` 그대로 · `mode-copy` 갱신 · `retired-names`에 `actorLayout`·`actorOrgGroups`·`actorPos` 토큰 추가. 전량 `npx vitest run --maxWorkers=4` + `npx tsc --noEmit`(`.next/types` 2줄 무시), 기준선 3363/326에서 증가만.

## §7 운영

스키마 무변·마이그레이션 없음·데몬 무관. 병합 뒤 dev 서버 재시작(라우트 추가). 실측: 두 렌즈 응답 시간·엣지 수(기관 ≈44·저자 ≈226)·라벨 수·전환 프레임·껍질 그룹 수(현재 소속 54/113). 정본 ARCHITECTURE §5에 "M — 엔티티 지도" 배너, 행위자 모드 서술 정정.

## §8 이월

ego 포커스 뷰(E3) · 키보드 노드 순회·ARIA 목록 · 표 뷰 · 노드별 상위 기관 펼침 애니메이션 · 저자 논문 소속 재료 보강(5/113 — 첫 페이지 추출기는 사용자 "굳이 필요 없음". → 기관 스펙 §15가 대체, 2026-11-15: 첫 쪽 소속 읽기 잡 `affiliations`) · 두 연도 나란히 보기 · 상위 기관 component/associate 구분 · 이동 판정 강화(연속 논문에서 바뀌고 이전 소속이 다시 안 나올 때만).

## §9 사람 보기 — 리뉴얼 시안(2026-11-15, master의 토글 — graph-spread는 2026-11-25 master에 합쳤다) → **찾기 `기관·저자로 찾기`(2026-11-18)**

> **2026-11-18 지도 보기 구조(사용자 결정 S1 — 지도 UX 스펙 §12 · 검토 `docs/2026-11-18-map-views-review/README.md` §2.3·§4.3)**: 사람 보기는 배치가
> 아니라 **찾기**다(VOSviewer "지도 하나에는 항목 종류 하나" · Inciteful의 저자·기관 목록). 탭 줄의 `기관·저자`를 걷고 왼쪽 창 찾기 묶음의
> `기관·저자로 찾기`(폴드 칩 `기관·저자`)가 같은 목록·카드를 연다. 달라진 것:
> - **두 배치 모두**: 계보에서는 고른 별을 별자리 선으로 잇고, 출처(은하수)에서는 선 없이 밝히기만 한다. 배치를 바꿔도 찾기를 닫지 않는다(옛 `closePeople`).
>   출처의 물줄기 카드가 열려 있으면 그 카드가 먼저다(오른쪽 카드 자리는 한 번에 하나).
> - **다른 찾기와 교집합**: 검색 · 출처 거르기 · 앵커만 · 개념 찾기와 함께 켜면 모두 맞는 별만(지도 UX §12.3).
> - **별을 누르면**: 논문 카드가 먼저(그대로) — 이제 카드 맨 위에 **맥락 한 줄**이 선다: `이 별의 OpenAI 저자 · Alec Radford 외 2명 · OpenAI 별 15개 중 5번째 ‹ ›`
>   (저자 찾기 `Alec Radford의 별 9개 중 2번째` · 오간 사람 `이 별의 오간 사람 · Dario Amodei 외 1명 · OpenAI → Anthropic 오간 사람의 별 12개 중 3번째`).
>   ‹ ›는 그 엔티티의 별 사이를 발표 시기 순으로 옮긴다. 하늘은 인용 점화로 덮이지 않는다 — 찾은 별 밖으로 가는 관계선은 숨기고(카드의 `모두 보기`로 켠다)
>   그 관계 별은 한 단계 흐리게 둔다. 앞말의 재료는 기관 렌즈 응답의 `EntityNode.leads`(논문마다 그 기관 — 접으면 계열 — 소속으로 `paper_authors.affiliations`에
>   적힌 저자 중 저자 순서 맨 앞 이름 + 나머지 수 · `src/entity-map/load.ts` · 테스트 `tests/entity-map/load.test.ts`).
> - **주소**: 찾기 = `lens=`(+ `ent=`) · 출처 위면 `mode=venue&lens=…` · 옛 `?mode=entity&lens=&ent=`는 계보 위 이 찾기를 연다. **`ent=`는 id와 slug를 다 받는다**
>   (`?mode=entity&ent=openai`가 조용히 무시되던 버그 — `people-lens.ts pickEntity`) · 찾아지면 주소에 slug로 적는다. 기관 페이지 `지도에서 X 보기 →`는 `ent=<slug>`로
>   그 기관을 골라 둔다(산하로 접힌 기관은 지도에 노드가 없어 목록까지).
> - **목록의 앵커 절 순서** = 하늘의 앵커 순서(`src/graph/anchor-order.ts` — 계보의 인용 기준 순서 한 벌, 지도 UX §12.5) 뒤에 잔여. 카드의 앵커 줄(편수 많은 순)은 그대로.
> - 머리 글: kindLabel `기관·저자로 찾기`(옛 "사람 보기") · 메타 "… · 고르면 그 별들이 지도에서 켜집니다(계보에서는 별자리로 잇습니다)". 옛 설명 상수 `PEOPLE_MODE_DESCRIPTION`은 걷었다.

사용자 11-14~15: "기관·저자는 아예 새로 리뉴얼하는 게 좋아 보인다" → "기존 구조는 아닌 것 같다 — 무엇을 직관적으로 보여 주려는지 모르겠다" → 질문 넷 중 추천(①·③ 중심)으로 "한번 진행해 봐". 원인: 이 지도는 노드 크기·색 고리·두 배치·인용 흐름·이동·공저·껍질·슬라이더 여덟 신호를 한 그림에 겹쳐 어느 질문의 답인지가 흐렸고, 데스크톱 1440×900 기준이라 폴드는 대상도 아니었다(§4).

### 9.1 답하는 질문
| 질문 | 보이는 곳 | 근거 |
|---|---|---|
| ① 내 앵커마다 어느 기관·누가 이끄나 | 목록 — 앵커 줄마다 상위 `PEOPLE_TOP_N`(5): 그 앵커가 1순위인 논문 수 → 서재 인용 → 이름, 넘으면 "그 외 n". 줄 글 `이 앵커 N편`(순위) · `전체 M편`(더 많을 때만) · 떠오름 `올해 K편` · `서재 인용 C` — 뒤 셋은 그 엔티티 전체(카드와 같은 수). 서재 인용 = 그 엔티티 논문(접으면 계열)을 인용한 서재 논문 수 — 확정 인용이면 하중·명목 모두 · 자기 논문 제외(`citations/library-cited-by.ts` — 홈의 논문 "서재 인용"과 한 셈). 2026-11-26 전엔 이름 없는 `N편`(앵커 기준)과 옛 지도 선 합계 inLoad(하중 인용 한 건마다 인용한 논문의 노드 저자 수만큼 — Alec Radford 2,688, 이 정의로 162)를 적었다 | 순위 과제는 표·막대가 노드-링크보다 낫다(Ghoniem·Fekete·Castagliola 2004 — 정점 약 20 넘으면 대부분 과제에서 행렬 우세 · LineUp 2013 · Nobre 외 2019 "기법은 과제를 따라") · 도구들도 표로 보인다(Dimensions·Inciteful) · 편수만으로 세우지 않는다(Dimensions 안내서의 929편·인용 20 저자) |
| ② 요즘 누가 떠오르나 | 줄의 표시 "올해 n편" — 그 엔티티 전체 논문 중 올해 논문 `RISING_MIN`(2)편 이상이고 절반 이상(카드와 같은 셈) · 줄에서는 `전체 M편` 곁. 2026-11-26: 이름 없는 `N편`(앵커) 곁에 붙어 "1편 · 올해 2편"으로 읽혔다 → 앵커로 좁혀 보았다가 사용자 "전체 논문으로 올해 논문이 더 가치"(앵커 한 줄은 대개 1~3편이라 떠오름이 거의 서지 않는다) — 전체 기준 + 자리·이름으로 범위를 밝힌다 | 떠오름 ≠ 이끎(SciVal Prominence "중요도를 뜻하지 않는다") · 늘어난 양과 기간을 적는다(GitHub Trending · Scholar 최근 인용) |
| ③ 그 기관·사람이 내 하늘 어디에 빛을 남겼나 | 고르면 계보 하늘에서 그 논문 별만 별자리로(최소 신장 트리 — 관측 기록 별자리와 같은 선·끝 끊김), 나머지는 흐림(숨기지 않음), 구도 = 그 별 전체 | 고른 별자리만 보이기(Stellarium) · 가는 선, 윤곽·채움 없음(Star Walk) · 초점 하나에서 시작해 맥락만(van Ham & Perer 2009) |
| ④ 누가 누구와 일하고 어디로 옮겼나 | 고른 엔티티 카드 안 목록 — 함께 쓴 저자 / 오간 사람이 있는 기관 · 서재 안에서 오간 인용, 상위 5. 오간 인용의 편수 = 인용한 논문 수(확정 인용 전부 · 인용받는 쪽 자기 논문 제외 — 노드 `citeRelations`, `citations/library-cited-by.ts` libraryCitesBetween · 2026-11-26 전엔 하중 선의 논문 쌍 수: Meta → Google 59편, 이 정의로 19편) | 연결 질문만 노드-링크가 낫다(Okoe·Jianu·Kobourov 2017) — 작게, 고른 것 중심으로 |

### 9.2 화면
| 자리 | 데스크톱 | 폴드 |
|---|---|---|
| 들어가기 | ~~모드 `기관·저자`~~ → 왼쪽 창 찾기 `기관·저자로 찾기`(2026-11-18) — 하늘은 지금 배치 그대로(계보 · 출처 — 배치·별빛 띠·점화 재사용), 주소 `lens=&ent=`(옛 `?mode=entity&lens=&ent=`도 연다) | 칩 `기관·저자` |
| 목록 | 오른쪽 카드 자리(`CardShell` side) | 아래 시트 half·full — 지도와 같이 쓰는 비모달(HIG Sheets · Material 표준 시트) |
| 카드 | 같은 자리가 고른 엔티티 카드로: (저자) 소속(저자 페이지 머리의 지금 소속 + 소속 이력 최근 3줄) · 소개(정의 절 첫 문장 + 더 보기) · 내 하늘에 남긴 빛(논문·지도의 별·서재 인용·활동·떠오름) · 앵커(작은 별 점 + 번지는 막대) · (기관) 사람(기관 페이지 사람 표 첫 보기의 앞 5명) · 논문(연도순, 누르면 지도에서 그 별) · 함께 쓴 저자/오간 사람이 있는 기관 · 서재 안에서 오간 인용. 소속·소개·사람의 자리와 근거는 지도 UX 스펙 §12(2026-11-26). 목록의 저자 줄은 이름 아래 소속 한 마디 | 같음 |
| 해제 | `← 목록` · Esc(논문 카드가 없을 때) · 닫기 = 사람 보기 끝 | 시트 닫기 = 끝 |
| 별을 고르면 | 논문 카드가 먼저(사람 선택·별자리는 그대로), 닫으면 사람 카드로 | 논문 시트가 먼저 |
관측 기록 순회는 사람 보기 동안 멈추고(`tourBlocked`), 사람 별자리가 떠 있으면 관측 기록 별자리·이름은 쉰다(`peopleOn`).

### 9.3 데이터
`GET /api/graph/entity?lens=`(옛 지도 응답 그대로 — 노드 문턱 기관 2편·저자 3편, E4). 11-15 실측: 기관 노드 45(미달 68) · 저자 346(미달 7,076). 큰 앵커는 순위가 선다(추론: Google 14 · Meta 7 · MIT 5 · 강화학습: OpenAI 5 · Google 4). 작은 앵커(Agent Memory)는 기관마다 1편씩이라 얕다 — 앵커 단위 문턱은 이월.
**받기 상태(2026-12-02 — 사용자 "그래프에서 저자 목록 열면 불러오는 중으로 계속 로딩")**: 목록은 `불러오는 중` · `목록을 불러오지 못했습니다. [다시 불러오기]` · 목록 셋(`PeopleLoad` — 렌즈 셋이 응답 한 벌을 나눠 읽어 `오간 사람`도 같다). 실패 줄은 계보 카드 `관계`와 한 부품(`card-shell.tsx` `LoadFailedLine`). 저자 렌즈 응답이 500이던 동안(2026-11-28부터 웹 기록 10번) 실패 갈래가 없어 `불러오는 중`에 멈춰 있었다 — 원인은 선 정규화의 `Math.max(...raw)`가 저자 인용 선 283,497개를 인자로 펼쳐 V8 인자 한도(약 12만)를 넘은 것(RangeError: Maximum call stack size exceeded). 선은 노드 저자 쌍이라 팀 보고서끼리의 인용 한 건이 13만 쌍이다(Gemini 2.5 → Gemini 1.5 = 426 × 315) — 최댓값은 한 바퀴로 구한다(`edges.ts` normalize). 응답 무게 실측(12-02, 고친 뒤): 저자 2.6~2.9초 · 8MB(노드 797 · 보내는 선 12,845 · CPU 절반이 힘 배치) · 기관 0.2초 · 1.2MB — 줄이는 일은 이월.

### 9.4 코드·시안 토글
순수 `src/graph/people-lens.ts`(`peopleByAnchor`(+ 하늘 순서 `order`)·`risingOf`·`anchorCountsOf`·`relatedOf`·`entityStars`·`pickEntity` — 테스트 `tests/graph/people-lens.test.ts`) · 화면 `src/app/graph/people-view.tsx`(`PeopleList`·`PeopleCard`) · 지도 `graph3-client`(`people`·`peopleSel` 상태, `constellationOf` 사람 갈래, `drawPeopleConstellation`(계보만), `composePeople`, 찾기 단추 `togglePeopleFind`, 맥락 줄 `cardContext`, 주소) · 말 `mode-copy` `FIND_COPY`(옛 `PEOPLE_MODE_DESCRIPTION`은 2026-11-18에 걷었다). 토글 `?people=0` = 옛 엔티티 지도(비교용). 정식 때 지울 것: `peopleDefault`·`?people=`·`EntityMapClient` 조기 반환과 옛 지도 파일(entity-map-client·legend·card·ui, `src/entity-map`의 배치·껍질 — API의 layouts·hulls 계산 포함).

### 9.5 하지 않음·이월
줄마다 연도별 스파크라인(Tufte · Javed 외 2010 · 폰은 선형이 빠르다 — Brehmer 외 2019) · 두 엔티티 비교 고정(Stellarium 쌓기) · 앵커 단위 문턱 · 하늘 위 엔티티 이름 글씨 · ~~지도의 별에서 그 논문의 기관·저자로 들어가기~~(2026-11-18 맥락 줄이 반쯤 맡는다 — 이 별의 그 기관 저자 · 몇 번째 · ‹ ›). 레퍼런스 23건 = `reports/graph-ux/2026-11-15-people-view/research-sources.md`.

### 9.6 셋째 렌즈 `오간 사람` — 시안(2026-11-16, sources §3-3 A · 사용자 폴드 비교 대기)
근거 = `reports/institutions/2026-11-16-later-affiliation-ux/sources.md`(참고 번호는 화면의 `근거` 토글이 요소 옆에 보인다). 이동 규칙은 기관 스펙 §15.6
(칸 원천 셋 · 함께 적힘 · 두 근거 사이).
- **목록**: 렌즈 세그먼트 `기관 | 저자 | 오간 사람`. 무리 = 같은 출발·도착 계열(family 접기 — 같은 계열 안의 부서 이동은 무리가 아니다)로 옮긴 사람들.
  `moves=year`(기본 — 도착 쪽 첫 근거의 해마다 절, 최근 해 먼저 · 해 안에서 사람 수 → 가장 늦은 근거) | `moves=pair`(해를 가리지 않는 쌍 — 사람 수 →
  가장 늦은 근거). 무리 줄 `OpenAI에서 Anthropic으로 · 7명 · 2020~2026년 사이`(사람 수 = 서로 다른 저자, 사이 해 = 출발 근거 해 최솟값 ~ 도착
  근거 해 최댓값). 맨 끝 절 `함께 적힘 · 옮김으로 세지 않음`(뒤 판 첫 쪽이 주 소속 곁에 새 기관을 함께 적은 사람 — 누르면 그 논문 별). `ent=`(기관
  slug·id)면 그 계열이 출발·도착인 무리만(`Google 쪽 무리만 · 전체 보기`).
- **카드**(무리를 고르면): 사람마다 이름(누르면 하늘에 그 사람의 선만 — `who=`) · `확인 전`(신원 검증 전) · 접기 전 기관으로 `A에서 B로` · 두 근거 사이
  (`2017년 1월과 2020년 11월 사이` — 같은 달이면 그 달 하나, 확인한 날을 모르면 `…과 확인한 날(날짜 모름) 사이`) · 근거 줄 `출발 근거 · 2017년 1월
  v9 첫 쪽 · Adam…` / `도착 근거 · 2026년 9월 확인` · 함께 적힘 · `도착 쪽 서재 논문 없음` · 링크(저자 페이지 · 두 기관 페이지). 하늘 범례 한 줄.
  말 규칙(사용자 11-16): 맨 상대 시간 말 없음 · 개념 이름은 낱말 "이동" 하나가 아니라 `오간 사람`(sources §4-6) · 이름 옆 기호 없음(§4-4).
- **하늘**(고른 무리·사람): 출발 쪽 별자리와 도착 쪽 별자리(각각 최소 신장 트리 — 사람 보기 별자리와 같은 선) + 사람마다 "출발 쪽 마지막 별 →
  도착 쪽 첫 별"을 조금 휜 선 하나와 가운데 작은 화살촉(Jenny 외 — sources 32 · 휜 정도 0.12). 도착 쪽 서재 논문이 없으면 출발 별에 짧은 방향
  표시(도착 별자리 쪽, 없으면 출발 별자리 바깥쪽 — sources 35). 별 = 그 끝 무리의 논문 칸뿐(관찰·확인 칸은 그 논문의 별이 논문 당시 자리에 이미
  있다). 나머지 별은 흐리게 두되 숨기지 않는다. 새 색 없음 — 선 = `--text` 알파, 별자리 = `--muted`(LIGHT_CST_*), 방향은 화살과 낱말뿐(금·청록은
  인용 방향 몫 — §4-2). 별에 꼬리를 달지 않는다(혜성 = 인용 속도). 같은 까닭으로 기관 카드의 `오간 사람이 있는 기관` 줄도 금·청록을 뺐다.
- **주소**: `/graph?mode=entity&lens=moves[&moves=pair][&ent=<기관 slug>][&grp=<무리 키 — year "2022:openai~anthropic" · pair "openai~anthropic">]
  [&who=<저자 slug>][&refs=1]`(`movesLensHref`). 들어오는 길: /institutions 그림 머리와 목록 줄의 `지도에서 보기 →`(쌍 무리 · 출발 기관으로 거름) ·
  기관 카드 `오간 사람에서 X 보기 →`. 기관 페이지 ⑧ 머리의 링크는 그 화면의 다음 손.
- **데이터**: 기관 렌즈 응답(`GET /api/graph/entity?lens=institution`)에 `moveLog`(`src/entity-map/moves.ts buildMoveLog` — 이동 · 함께 적힘 · 무리 두 벌 ·
  이름 사전)를 싣는다. 두 렌즈가 응답 한 벌을 나눈다(새 라우트 없음).
- **시안 막대**(`moves-proto-bar.tsx`): 하늘 위에 떠 있는 작은 막대 — `시안 · 해마다 | 쌍마다 · 근거`(누르는 높이 44 · 데스크톱 = 컨트롤 창 오른쪽
  아래, 폴드 = 칩 줄 아래 · 논문 카드가 열리면 쉰다). 정식이 되면 막대·`refs`를 지운다.
- **폴드**: 목록·카드는 사람 시트(half·full), 누르는 것은 TOUCH_TARGET. 폴드 칩 줄의 `기관·저자`가 데스크톱 모드 줄과 같은 규칙으로 사람 보기를
  연다(전엔 옛 엔티티 지도를 열어 사람 보기가 주소로만 열렸다).
- **/institutions 그림**: 옮긴 사람 이름을 그림 아래 목록에 글로 둔다(`A에서 B로 · n명` + 이름 · 앞 8쌍, 나머지는 펼침 — 전엔 SVG `<title>`뿐이라
  호버 전용, sources §4-3). 절 이름 `기관 사이를 오간 사람`.

[^frac]: Perianes-Rodriguez, Waltman, van Eck 2016 "Constructing bibliometric networks: A comparison between full and fractional counting" https://arxiv.org/abs/1607.02452 — 분수 계수가 대부분 용도에서 낫다.
[^vos]: VOSviewer Manual 1.6.20 §"Normalization"·"Counting method" https://www.vosviewer.com/documentation/Manual_VOSviewer_1.6.20.pdf — 기본 association strength, 무정규화는 비권장, 기본 선 0개·상위 N개.
[^s2]: Semantic Scholar "Highly Influential Citations"(Valenzuela et al. 2015) https://www.semanticscholar.org/faq — 전체의 약 15%.
[^hull]: Jianu et al. 2014 "How to display group information on node-link diagrams" https://openaccess.city.ac.uk/id/eprint/15379/ — 그룹 오버레이 과제 정확도 약 25% 하락, 큰 라벨은 기억에 도움.
[^dyn]: Archambault, Purchase, Pinaud 2011 · aggregation 배치 안정성 https://arxiv.org/abs/1709.00372.
[^kumu]: Kumu Showcase/Focus https://docs.kumu.io/guides/showcase — 호버 = 흐림, 선택 = 유지, Esc 복귀.
[^taper]: Holten & van Wijk 2009 "A user study on visualizing directed edges in graphs" https://dl.acm.org/doi/10.1145/1518701.1519054.
[^sigma]: sigma.js settings `labelRenderedSizeThreshold 6`·`labelGridCellSize 100` https://github.com/jacomyal/sigma.js/blob/main/packages/sigma/src/settings.ts.
[^heer]: Heer & Robertson 2007 "Animated Transitions in Statistical Data Graphics" https://idl.cs.washington.edu/files/2007-AnimatedTransitions-InfoVis.pdf(약 1초·단순 staging·stagger) · Bach et al. 2014 GraphDiaries(300/600/300ms).
