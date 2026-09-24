# 엔티티 지도(기관|저자 렌즈) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** /graph 행위자 모드를 "엔티티 지도"(기관|저자 렌즈, 시간축|관계 배치 토글)로 대체한다.

**Architecture:** 서버 순수 모듈 `src/entity-map/`이 분수 계수 엣지·문턱·접기·두 배치·껍질까지 한 응답(`EntityMap`)으로 조립하고 `GET /api/graph/entity`가 낸다. 클라이언트 `entity-map-client.tsx`는 자체 canvas로 보간·그리기·상호작용만 한다. 기존 논문 지도(`graph3-client.tsx`·`loadGraph2`)는 모드 분기 하나만 더하고 actor 코드는 삭제한다.

**Tech Stack:** Next.js 16(App Router) · React 19 · Drizzle + Postgres 17(테스트는 PGlite `createTestDb`) · Vitest · canvas 2D(라이브러리 없음).

**Spec:** `docs/superpowers/specs/2026-09-24-entity-map-design.md`

## Global Constraints

- 실행 금지: `claude -p`·codex·데몬(`notes:run`)·`register-task`·`schtasks`·dev 서버 재시작·실 네트워크·실DB 쓰기. 테스트 DB는 `createTestDb()`(`tests/helpers/db`)뿐. 마이그레이션 없음(스키마 무변).
- 커밋: `git add` 경로 열거(`.claude/`·`storage/`·`output/`·`.superpowers/` 절대 금지) · `git commit -F <파일>`(BOM 금지 — bash `printf`/heredoc) · 마지막 줄 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`.
- 소스 편집은 Read/Edit/Write 도구 또는 bash(python)만 — PowerShell Get/Set-Content 금지(BOM·CRLF 훼손). `docs/ARCHITECTURE.md`는 무접촉(코디네이터 몫).
- 검증: 태스크 관련 파일 `npx vitest run <경로>` + 마지막에 전량 `npx vitest run --maxWorkers=4`(백그라운드·로그 파일) + `npx tsc --noEmit`(`.next/types` 2줄은 무시). 기준선 3363 테스트/326 파일 — 증가만.
- 새 색·새 상수 발명 금지: 색은 `src/anchors/palette.ts`(`ANCHOR_HUES`·`RESIDUAL_HUE`)·기존 CSS 변수·`CARD`·graph3-client의 `C` 토큰만, 상수는 전부 `src/entity-map/vocab.ts` 한 곳. 노드 반지름은 `nodeRadius`(`src/graph/force-config.ts`) 재사용.
- `"use client"` 파일은 순수 모듈·타입만 import(DB·서버 모듈 금지). 서버 순수 모듈(`src/entity-map/*` load 제외)은 DB·네트워크·`Math.random` 0.
- 서브에이전트(구현자)는 하위 에이전트를 띄우지 않는다. 리뷰는 코디네이터가 보낸다.
- 결정론: 동률은 UTF-16 코드유닛 비교(`(a < b ? -1 : a > b ? 1 : 0)`), `localeCompare` 금지.


**실행 순서:** Task 1 → 2 → 3 → 4 → 5 → 6 → **8 → 7** → 9 → 10 (Task 7이 Task 8의 범례·카드를 import). 플랜 검사(2026-09-25)와 코디네이터 판정은 `.superpowers/sdd/2026-09-24-plan-entity-map/inspection.md`·`progress.md`.

---

## 파일 지도

| 파일 | 책임 | 태스크 |
|---|---|---|
| `src/entity-map/vocab.ts` | 상수 한 벌(스펙 §2) | 1 |
| `src/entity-map/types.ts` | `Lens`·`XY`·`EntityNode`·`EntityEdge`·`EntityMap`(스펙 §2) | 1 |
| `src/entity-map/edges.ts` | 인용 분수 계수·공저·이동 엣지, 정규화, 상위 k 선택 | 1 |
| `src/entity-map/time-layout.ts` | 시간축×앵커 극점 배치 + 세로 밀어내기 | 2 |
| `src/entity-map/hull.ts` | 둥근 볼록 윤곽 경로 | 2 |
| `src/entity-map/force-layout.ts` | 결정론 힘 배치(+그룹 자석) | 3 |
| `src/entity-map/build.ts` | 문턱·그 외·접기·통계·엣지·배치·껍질 조립 | 4 |
| `src/entity-map/load.ts` | DB 읽기 → `buildEntityMap` | 5 |
| `src/app/api/graph/entity/route.ts` | `GET ?lens=&collapse=&min=` | 5 |
| `src/app/graph/entity-map-ui.ts` | 순수 클라 헬퍼(라벨 격자·전환·히트·사다리꼴·링·범위 재계산·이웃) | 6 |
| `src/app/graph/entity-map-client.tsx` | canvas 지도(fetch·상태·그리기·상호작용·전환·URL) | 7 |
| `src/app/graph/entity-map-legend.tsx` | 컨트롤 창(렌즈·배치·레이어·껍질·접기·문턱·연도 슬라이더·앵커 색·그 외·주의문) | 8 |
| `src/app/graph/entity-map-card.tsx` | 선택 카드·그 외 목록 카드(CardShell 재사용) | 8 |
| `src/graph/mode-copy.ts` · `src/app/graph/graph3-client.tsx` · `src/graph/singularity.ts` | `actor`→`entity` 분기, actor 코드 삭제 | 9 |
| `tests/jobs/retired-names.test.ts` · `tests/graph/mode-copy.test.ts` · `tests/graph/singularity.test.ts` | 은퇴 토큰·모드 카피 갱신 | 9 |
| 전량 검증·tsc | | 10 |

테스트 파일: `tests/entity-map/{edges,time-layout,hull,force-layout,build,load}.test.ts` · `tests/api/entity-map-route.test.ts` · `tests/home/entity-map-ui.test.ts` · `tests/home/entity-map-card-render.test.tsx` · `tests/home/entity-map-legend-render.test.tsx`.

---

# 엔티티 지도 플랜 초안 — Task 1~3(vocab·types·edges / time-layout·hull / force-layout)

> 초안 검증: 아래 소스·테스트 전문을 스크래치 사본으로 옮겨 `vitest`(24 it 초록 — edges 10·time-layout 6·hull 3·force-layout 5)와 `tsc`(0 오류)를 실제로 돌렸다. 저장소 `src/`·`tests/`는 건드리지 않았다.

- 골격 정정: 시간축 클램프는 스펙 문언 `[MAP_PAD, MAP_H − MAP_PAD]`이 아니라 `[MAP_PAD/2, MAP_H − MAP_PAD/2]`다. 스펙이 정한 잔여 띠 y = `MAP_H − MAP_PAD/2`(690)를 앞의 클램프가 660으로 지워 버리므로, 스펙 안의 두 문장이 충돌할 때 띠 쪽을 살렸다.
- 골격 정정(해석): `normalize`·`selectShown`은 **종류별로 따로** 돈다(cite·coauthor 각각 W·s·상한 2N). `move`는 그대로 통과한다(norm 1·shown). 무방향인 coauthor에서 "유출·유입 각각"은 "맞닿은 선 전체에서 상위 k"로 읽는다.
- 골격 정정(해석): `inLoad`/`outLoad` = 노드별 인용 **선 count 합**이다(자기 인용 제외). 그래서 Σ outLoad = Σ inLoad = Σ count가 성립한다. 같은 (citing, cited) 쌍이 중복으로 들어오면 한 번만 센다.
- 골격 정정(해석): `hullPath`는 8방향 점을 `r + HULL_PAD`에 찍고, 꼭짓점을 반지름 `HULL_ROUND`인 호로 둥글린다(다각형 ⊕ 원판). 실제 여백은 ≈ `HULL_PAD + HULL_ROUND`다. 원이 1개면 반지름 `r + HULL_PAD + HULL_ROUND`로 16점을 찍는다. 좌표는 반올림하지 않는다(작은 호에서 볼록이 깨짐 — 실측).
- 골격 추가 상수(Task 1 vocab에 포함): `HULL_DIRS 8` · `HULL_ROUND 6` · `HULL_ARC_POINTS 4` · `HULL_CIRCLE_POINTS 16` · `COLLIDE_GAP 2` · `FORCE_REPULSE 6000` · `FORCE_REPULSE_MAX 40` · `FORCE_SPRING 0.08` · `FORCE_GRAVITY 0.005`(0.01에서는 고립 노드 테스트가 실패했다 — 실측) · `FORCE_MAGNET 0.06` · `FORCE_STEP_MAX 24`.
- 검사관 반영(코디네이터 판정): `PaperMembers = { allCount: number; nodes: string[] }`(분모는 숫자, 자리표시 id 패딩 폐지 — `coauthorEdges`도 `allCount`를 받는다) · `EntityMap.papers[id].anchorIdx: number | null`(E9 색 재계산 재료) · Task 7·8의 클라 그리기 상수 18개(`EDGE_INK`~`HIST_H`)를 이 태스크의 vocab에 처음부터 넣는다(vocab은 Task 1이 한 번에 만든다 — Task 8의 vocab 덧붙이기 단계는 없다).
- 3차 판정 반영(검사관): `MoveEvidence.paper: string | null` — null = 도착이 저자의 현재 소속이고 서재 논문이 없다(실DB 이동 5건 전부). `moveEdges` 입력 `papers: (string | null)[]`, null 근거는 논문 id 근거들 뒤에 둔다.
- 2차 판정 반영(검사관): 이동 근거 = `MoveEvidence { paper; authorSlug; authorName }`(`moveEdges` 입력에 `authorName` 추가) · `EntityMap.others = { count; list: { name; slug; papers }[] }`(상한 없음, 편수 desc → 이름 asc) · vocab `OTHERS_SAMPLE` 삭제.
- 골격 추가 export: `types.ts` `CiteEvidence`·`PaperEvidence` · `time-layout.ts` `yearX(year, years)`·`poleY(i, anchorCount)`(Task 7이 연도 격자·극점 라벨을 같은 식으로 그린다). `forceLayout`은 `nodes[].hullGroup`을 읽지 않고 `groups`만 본다(Pick 시그니처는 골격 그대로). norm 0 엣지에는 스프링이 없다. 두 배치 좌표는 0.01 단위로 반올림한다.

---

### Task 1: vocab · types · edges

스펙 §2(vocab·types·edges) · E4·E5·E6·E7을 옮긴다. 이 사이클의 **커널**이다. 상수 한 벌·응답 형상·선 계산이 없으면 Task 2~4의 배치·조립이 설 자리가 없다. Task 2~3이 쓸 배치 상수(척력·중력·자석·껍질 둥글기)와 Task 7·8이 쓸 클라 그리기·범례 상수(`EDGE_INK`·줌·라벨 글자 등)도 이 태스크의 vocab에 **미리** 넣는다. 상수가 한 파일에만 있게 하려는 것이다.

**Files:**
- Create: `src/entity-map/vocab.ts`(순수 상수, import 0) · `src/entity-map/types.ts`(순수 타입, import 0) · `src/entity-map/edges.ts` · `tests/entity-map/edges.test.ts`

**Interfaces:**
- Consumes: 없음(순수)
- Produces:
  - `src/entity-map/vocab.ts`: 골격 상수 26개(`INST_MIN_PAPERS 2` … `CARD_TOP 5`, `OTHERS_SAMPLE`은 2차 판정으로 삭제) + 골격 추가 상수 11개(`HULL_DIRS`·`HULL_ROUND`·`HULL_ARC_POINTS`·`HULL_CIRCLE_POINTS`·`COLLIDE_GAP`·`FORCE_REPULSE`·`FORCE_REPULSE_MAX`·`FORCE_SPRING`·`FORCE_GRAVITY`·`FORCE_MAGNET`·`FORCE_STEP_MAX`) + 클라 그리기·범례 상수 18개(`EDGE_INK`·`EDGE_ALPHA_BASE`·`EDGE_ALPHA_HI`·`EDGE_DASH`·`RING_W`·`SPAN_BAR_ALPHA`·`HULL_ALPHA`·`GRID_ALPHA`·`LABEL_FONT_PX`·`LABEL_MAX_CHARS`·`LABEL_PAD_PX`·`YEAR_LABEL_GAP_PX`·`ZOOM_MIN`·`ZOOM_MAX`·`ZOOM_STEP`·`DRAG_PX`·`MIN_PAPERS_MAX`·`HIST_H` — Task 7·8 소비)
  - `src/entity-map/types.ts`: `Lens` · `LayoutKind = "time" | "force"` · `XY` · `EntityNode` · `CiteEvidence` · `PaperEvidence` · `MoveEvidence` · `EntityEdge` · `EntityMap`(스펙 §2 그대로 + 판정: `papers[id].anchorIdx: number | null` — `anchors` 배열의 위치 인덱스, null = 잔여 · 2차 판정: `others.list` 전체 목록)
  - `src/entity-map/edges.ts`:
    ```ts
    export const cmpStr: (a: string, b: string) => number;
    export type PaperMembers = { allCount: number; nodes: string[] }; // allCount = 분모(문턱 무관 전체 엔티티 수), nodes = 그중 노드
    export function citationEdges(cites: { citing: string; cited: string }[], memberOf: Map<string, PaperMembers>):
      { edges: EntityEdge[]; selfCites: Map<string, number>; inLoad: Map<string, number>; outLoad: Map<string, number> };
    export function coauthorEdges(papers: { paperId: string; allCount: number; nodeAuthorIds: string[] }[]): EntityEdge[]; // weight += 1/(allCount−1)
    export function moveEdges(moves: { fromId: string; toId: string; authorSlug: string; authorName: string; papers: (string | null)[] }[]): EntityEdge[];
    export function normalize(edges: EntityEdge[]): EntityEdge[];
    export function selectShown(edges: EntityEdge[], nodeCount: number): EntityEdge[];
    ```
  - 계약(Task 4가 기대는 것):
    - 출력 엣지는 source → target(cmpStr) 순으로 정렬된다.
    - cite·coauthor는 `norm 0`·`shown false`로 나온다. move는 `weight = count`·`norm 1`·`shown true`다.
    - coauthor는 source < target(코드유닛)이다.
    - evidence는 cite면 citing → cited 순, coauthor면 paperId 순, move면 `{ paper, authorSlug, authorName }`을 논문 id(null = 현재 소속, 맨 뒤) → authorSlug 순으로 중복 없이 담는다(누가 옮겼나 — 2·3차 판정).
    - `normalize`·`selectShown`은 입력 순서를 지키고 입력을 바꾸지 않는다(새 객체).

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/entity-map/edges.test.ts`:

```ts
/**
 * 엔티티 지도 선 계산(스펙 §2 edges · E5·E6·E7 · §6)을 검사한다.
 * - 인용 분수 계수: 분모는 문턱 무관 전체 엔티티 · 거대 저자 논문이 저절로 눌린다
 * - 자기 인용은 선이 아니라 selfCites · inLoad/outLoad = 인용 선 count 합
 * - 공저 1/(k−1) · 이동 묶음
 * - normalize(관측÷기대, 최대 1) · selectShown(노드당 2 ∪ 전체 2N · 동률 규칙)
 * - 결정론(같은 입력 두 번·입력 순서 뒤섞기)
 */
import { describe, it, expect } from "vitest";
import {
  citationEdges, coauthorEdges, moveEdges, normalize, selectShown, cmpStr, type PaperMembers,
} from "@/entity-map/edges";
import type { EntityEdge } from "@/entity-map/types";

const mem = (entries: [string, PaperMembers][]) => new Map(entries);
const find = (edges: EntityEdge[], s: string, t: string) => edges.find((e) => e.source === s && e.target === t);
const cite = (source: string, target: string, weight: number, count = 1): EntityEdge =>
  ({ source, target, kind: "cite", count, weight, norm: 0, shown: false, evidence: [] });

describe("cmpStr", () => {
  it("UTF-16 코드유닛 비교(대문자 < 소문자)", () => {
    expect(cmpStr("B", "a")).toBe(-1);
    expect(cmpStr("a", "a")).toBe(0);
    expect(cmpStr("b", "a")).toBe(1);
  });
});

describe("citationEdges — 분수 계수(E5·E7)", () => {
  it("거대 저자 논문 두 편의 상호 인용 가중치 < 소형 논문 한 쌍", () => {
    const memberOf = mem([
      ["big1", { allCount: 500, nodes: ["a"] }],
      ["big2", { allCount: 400, nodes: ["b"] }],
      ["s1", { allCount: 2, nodes: ["c"] }],
      ["s2", { allCount: 1, nodes: ["d"] }],
    ]);
    const { edges } = citationEdges(
      [{ citing: "big1", cited: "big2" }, { citing: "big2", cited: "big1" }, { citing: "s1", cited: "s2" }],
      memberOf,
    );
    const mutual = find(edges, "a", "b")!.weight + find(edges, "b", "a")!.weight;
    expect(mutual).toBeCloseTo(2 / (500 * 400), 12);
    expect(find(edges, "c", "d")!.weight).toBeCloseTo(1 / 2, 12);
    expect(mutual).toBeLessThan(find(edges, "c", "d")!.weight);
  });

  it("분모는 노드가 아닌 엔티티도 센다", () => {
    const memberOf = mem([
      ["p1", { allCount: 3, nodes: ["a"] }], // a + 노드가 아닌 둘
      ["p2", { allCount: 2, nodes: ["b"] }],
    ]);
    const { edges } = citationEdges([{ citing: "p1", cited: "p2" }], memberOf);
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ source: "a", target: "b", kind: "cite", count: 1, shown: false });
    expect(edges[0].weight).toBeCloseTo(1 / 6, 12);
    expect(edges[0].evidence).toEqual([{ citing: "p1", cited: "p2" }]);
  });

  it("자기 인용은 엣지가 아니라 selfCites", () => {
    const memberOf = mem([
      ["p1", { allCount: 1, nodes: ["a"] }],
      ["p2", { allCount: 2, nodes: ["a", "b"] }],
    ]);
    const { edges, selfCites } = citationEdges([{ citing: "p1", cited: "p2" }], memberOf);
    expect(edges.map((e) => `${e.source}>${e.target}`)).toEqual(["a>b"]);
    expect(find(edges, "a", "b")!.weight).toBeCloseTo(1 / 2, 12);
    expect(selfCites.get("a")).toBe(1);
    expect(find(edges, "a", "a")).toBeUndefined();
  });

  it("inLoad·outLoad 합", () => {
    const memberOf = mem([
      ["p1", { allCount: 1, nodes: ["a"] }],
      ["p2", { allCount: 1, nodes: ["b"] }],
      ["p3", { allCount: 2, nodes: ["b", "c"] }],
      ["p4", { allCount: 1, nodes: [] }], // 노드 없는 논문 — 선도 load도 없다
    ]);
    const { edges, selfCites, inLoad, outLoad } = citationEdges(
      [
        { citing: "p1", cited: "p2" }, { citing: "p1", cited: "p3" }, { citing: "p2", cited: "p3" },
        { citing: "p4", cited: "p1" }, { citing: "ghost", cited: "p1" },
      ],
      memberOf,
    );
    expect(edges.map((e) => [e.source, e.target, e.count])).toEqual([["a", "b", 2], ["a", "c", 1], ["b", "c", 1]]);
    expect(selfCites.get("b")).toBe(1);
    expect([outLoad.get("a"), outLoad.get("b"), outLoad.get("c") ?? 0]).toEqual([3, 1, 0]);
    expect([inLoad.get("a") ?? 0, inLoad.get("b"), inLoad.get("c")]).toEqual([0, 2, 2]);
    const total = edges.reduce((s, e) => s + e.count, 0);
    expect([...outLoad.values()].reduce((s, v) => s + v, 0)).toBe(total);
    expect([...inLoad.values()].reduce((s, v) => s + v, 0)).toBe(total);
  });
});

describe("coauthorEdges · moveEdges", () => {
  it("공저 1/(k−1)", () => {
    const edges = coauthorEdges([
      { paperId: "P2", allCount: 2, nodeAuthorIds: ["b", "a"] },
      { paperId: "P1", allCount: 4, nodeAuthorIds: ["a", "b"] },
      { paperId: "P3", allCount: 1, nodeAuthorIds: ["a"] }, // 단독 저자 — 선 없음
    ]);
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({ source: "a", target: "b", kind: "coauthor", count: 2, shown: false });
    expect(edges[0].weight).toBeCloseTo(1 / 3 + 1, 12);
    expect(edges[0].evidence).toEqual([{ paper: "P1" }, { paper: "P2" }]);
  });

  it("이동은 (from,to)로 묶고 전부 shown·norm 1 · 같은 곳 이동은 버린다", () => {
    const edges = moveEdges([
      { fromId: "i2", toId: "i1", authorSlug: "kim", authorName: "Kim", papers: ["p9", "p1"] },
      { fromId: "i2", toId: "i1", authorSlug: "lee", authorName: "Lee", papers: ["p1"] },
      { fromId: "i2", toId: "i1", authorSlug: "choi", authorName: "Choi", papers: [null] }, // 현재 소속 도착 — 서재 논문 없음
      { fromId: "i3", toId: "i3", authorSlug: "park", authorName: "Park", papers: ["p2"] },
    ]);
    expect(edges).toEqual([
      { source: "i2", target: "i1", kind: "move", count: 3, weight: 3, norm: 1, shown: true,
        evidence: [
          { paper: "p1", authorSlug: "kim", authorName: "Kim" },
          { paper: "p1", authorSlug: "lee", authorName: "Lee" },
          { paper: "p9", authorSlug: "kim", authorName: "Kim" },
          { paper: null, authorSlug: "choi", authorName: "Choi" }, // null 근거는 맨 뒤
        ] },
    ]);
  });
});

describe("normalize · selectShown(E5)", () => {
  it("normalize 관측÷기대·최대 1", () => {
    // s_A = 3, s_B = 1, s_C = 1, s_D = 3, W = 4 → raw: AB 4/3 · CD 4/3 · AD 8/9 → ÷ 4/3
    const out = normalize([cite("A", "B", 1), cite("C", "D", 1), cite("A", "D", 2)]);
    expect(out.map((e) => e.norm)).toEqual([expect.closeTo(1, 12), expect.closeTo(1, 12), expect.closeTo(2 / 3, 12)]);
    expect(Math.max(...out.map((e) => e.norm))).toBeCloseTo(1, 12);
    expect(normalize([])).toEqual([]);
    const mv = moveEdges([{ fromId: "i1", toId: "i2", authorSlug: "kim", authorName: "Kim", papers: [] }]);
    expect(normalize([...mv, cite("A", "B", 1)]).map((e) => e.norm)).toEqual([1, 1]); // 종류별 · move는 그대로
  });

  it("selectShown 노드당 2 ∪ 전체 2N·동률 규칙", () => {
    // x→y는 x의 유출 3위이자 y의 유입 3위 — 어느 노드의 상위 2에도 못 든다
    const edges = [cite("x", "p", 5), cite("x", "q", 4), cite("x", "y", 1), cite("r", "y", 3), cite("s", "y", 2)];
    const all = selectShown(edges, 6); // 상한 12 — 후보 4개 전부
    expect(all.filter((e) => e.shown).map((e) => `${e.source}>${e.target}`)).toEqual(["x>p", "x>q", "r>y", "s>y"]);
    const capped = selectShown(edges, 1); // 상한 2 — weight 상위 2
    expect(capped.filter((e) => e.shown).map((e) => `${e.source}>${e.target}`)).toEqual(["x>p", "x>q"]);
    // 동률: weight 같으면 count desc → source → target
    const ties = selectShown([cite("b", "z", 1, 1), cite("a", "z", 1, 1), cite("c", "y", 1, 3)], 1);
    expect(ties.map((e) => e.shown)).toEqual([false, true, true]);
    // move는 상한과 무관하게 shown · 입력은 건드리지 않는다
    const mv = moveEdges([{ fromId: "i1", toId: "i2", authorSlug: "kim", authorName: "Kim", papers: [] }]);
    expect(selectShown([...mv, ...edges], 0).map((e) => e.shown)).toEqual([true, false, false, false, false, false]);
    expect(edges.every((e) => e.shown === false)).toBe(true);
  });
});

describe("결정론", () => {
  it("결정론(두 번 같은 결과)", () => {
    const memberOf = mem([
      ["p1", { allCount: 3, nodes: ["a", "b"] }],
      ["p2", { allCount: 1, nodes: ["c"] }],
      ["p3", { allCount: 2, nodes: ["c", "b"] }],
    ]);
    const cites = [{ citing: "p1", cited: "p2" }, { citing: "p3", cited: "p1" }, { citing: "p2", cited: "p3" }, { citing: "p1", cited: "p3" }];
    const run = (cs: typeof cites) => {
      const r = citationEdges(cs, memberOf);
      return { ...r, shown: selectShown(normalize(r.edges), 3) };
    };
    const first = run(cites);
    expect(run(cites)).toEqual(first);
    expect(run([...cites].reverse())).toEqual(first); // 입력 순서도 결과를 바꾸지 않는다
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/entity-map/edges.test.ts`
Expected: FAIL — `Failed to resolve import "@/entity-map/edges"`(파일 없음).

- [ ] **Step 3: 최소 구현**

`src/entity-map/vocab.ts`:

```ts
/**
 * 엔티티 지도 어휘 정본(스펙 §2 vocab · E4·E5·E8·E14·E15 · §3 배치) — **순수 상수 모듈, import 0개**.
 *
 * 왜 여기 한 벌인가: 문턱(기관 2·저자 3)·선 선택(노드당 2 ∪ 전체 2N)은 §1 탐침으로 잰 값이고, 상자 크기·반복 횟수·
 * 전환 타이밍은 서버 배치(time-layout·force-layout·hull)와 클라 그리기(entity-map-client·entity-map-ui)가 같은 숫자를
 * 봐야 좌표와 애니메이션이 어긋나지 않는다. 다른 파일에 숫자를 다시 적지 않는다.
 * 왜 import 0인가: "use client" 파일(entity-map-ui·legend·client)이 이 모듈을 읽는다 — 서버 모듈이 끌려오면 안 된다.
 */

// ── 노드 문턱(E4) — "그 외"는 상한 없는 전체 목록이라 상수가 없다 ──
/** 기관 렌즈 노드 문턱(편수). 실측 ≥2편 22개. */
export const INST_MIN_PAPERS = 2;
/** 저자 렌즈 노드 문턱(편수). 실측 ≥3편 113명. */
export const AUTHOR_MIN_PAPERS = 3;

// ── 선 선택(E5) ──
/** 노드마다 weight 상위 k(유출·유입 각각 — 무방향 공저는 맞닿은 선 전체에서 k). */
export const EDGE_TOPK_PER_NODE = 2;
/** 전체 상한 = 이 배수 × 노드 수(종류별). */
export const EDGE_GLOBAL_FACTOR = 2;
/** 엣지 굵기 상한·하한(px, 굵기 = 1 + √count). */
export const EDGE_W_MAX = 8;
export const EDGE_W_MIN = 1;

// ── 껍질(E8) ──
/** 껍질을 그리는(그리고 관계 배치에서 자석을 거는) 최소 멤버 수. */
export const HULL_MIN_MEMBERS = 3;
/** 멤버 원을 이만큼(px) 키운 뒤 볼록 껍질을 뜬다. */
export const HULL_PAD = 18;
/** 멤버 원 하나를 대신하는 방향 점 개수(8방향). */
export const HULL_DIRS = 8;
/** 껍질 꼭짓점을 둥글리는 호의 반지름(px) — 꼭짓점마다 HULL_ARC_POINTS개 점으로 근사. */
export const HULL_ROUND = 6;
export const HULL_ARC_POINTS = 4;
/** 멤버가 원 하나뿐일 때 원을 근사하는 점 개수. */
export const HULL_CIRCLE_POINTS = 16;

// ── 라벨(E14) ──
/** 화면 격자 칸 크기(px) — 칸당 편수 최대 노드 1개만 라벨. */
export const LABEL_GRID_PX = 100;
/** 화면 반지름이 이보다 작으면 라벨·비율 링 생략(px). */
export const LABEL_MIN_R = 6;

// ── 배치 상자·반복(§3) ──
export const MAP_W = 1200;
export const MAP_H = 720;
export const MAP_PAD = 60;
/** 관계 배치 반복 횟수(고정 — 결정론). */
export const FORCE_ITER = 300;
/** 시간축 배치 세로 밀어내기 반복 횟수. */
export const COLLIDE_ITER = 50;
/** 시간축 밀어내기에서 반지름에 더하는 틈(px, 스펙 §3 "반지름 + 2px"). */
export const COLLIDE_GAP = 2;
/** 관계 배치 스프링의 쉼 길이(px). */
export const FORCE_L0 = 140;
/** 척력 상수(힘 = FORCE_REPULSE / d²) · 한 쌍이 한 회차에 내는 힘 상한(px). */
export const FORCE_REPULSE = 6000;
export const FORCE_REPULSE_MAX = 40;
/** 스프링 계수(힘 = FORCE_SPRING · norm · (d − L0)). */
export const FORCE_SPRING = 0.08;
/** 중심 중력 계수(약하게 — 발산 방지). */
export const FORCE_GRAVITY = 0.005;
/** 그룹 무게중심 자석 계수(저자 렌즈 hullGroup). */
export const FORCE_MAGNET = 0.06;
/** 한 회차 이동 폭 상한(px) — 회차마다 선형으로 0까지 식는다. */
export const FORCE_STEP_MAX = 24;

// ── 전환·인터랙션 타이밍(ms, E15) ──
export const T_EDGE_FADE = 200;
export const T_MOVE = 700;
/** 노드당 이동 지연(정렬 순) · 지연 상한. */
export const T_STAGGER = 5;
export const T_STAGGER_MAX = 200;
export const T_CROSSFADE = 300;
export const T_SLIDER_FADE = 250;
export const T_HOVER = 150;

// ── 흐림(E9·호버) ──
export const DIM_NONNEIGHBOR = 0.3;
export const DIM_OUT_OF_RANGE = 0.15;

// ── 카드 ──
/** 카드의 인용·이동/공저 상위 목록 길이. */
export const CARD_TOP = 5;

// ── 클라 그리기·범례(Task 7·8 소비). 색은 EDGE_INK 하나뿐이고 새 색이 아니다. ──
/** 엣지 잉크 — src/app/graph/graph3-client.tsx paintSpiralEdge의 상시 잉크(크림, 같은 파일 LEGEND.ambient)
 *  "rgba(235,225,200,1)" 사본. 계보 인용 선과 같은 중립 톤이라 앵커 색 노드와 부딪히지 않는다(스펙 §4). */
export const EDGE_INK = "rgba(235,225,200,1)";
export const EDGE_ALPHA_BASE = 0.35;   // 비강조 엣지 알파
export const EDGE_ALPHA_HI = 0.9;      // 강조(선택·호버 이웃) 엣지 알파
export const EDGE_DASH = 4;            // 점선 dash = gap(px)
export const RING_W = 2.5;             // 앵커 비율 링·선택 링·활동 막대 두께(px)
export const SPAN_BAR_ALPHA = 0.35;    // 활동 막대 알파
export const HULL_ALPHA = 0.45;        // 껍질 윤곽선 알파
export const GRID_ALPHA = 0.6;         // 연도 격자선 알파(색은 --border)
export const LABEL_FONT_PX = 11;       // 캔버스 라벨 글자 크기
export const LABEL_MAX_CHARS = 18;     // 라벨 말줄임 길이(전체 이름은 카드)
export const LABEL_PAD_PX = 4;         // 라벨·노드 간격
export const YEAR_LABEL_GAP_PX = 40;   // 연도 라벨 최소 간격(좁으면 n년마다)
export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 8;
export const ZOOM_STEP = 1.1;          // 휠 한 칸 배율
export const DRAG_PX = 3;              // 클릭/드래그 구분 문턱(px)
export const MIN_PAPERS_MAX = 10;      // 문턱 슬라이더 상한(편)
export const HIST_H = 28;              // 연도 히스토그램 높이(px)
```

`src/entity-map/types.ts`:

```ts
/**
 * 엔티티 지도 응답 계약(스펙 §2 types) — **순수 타입, import 0개**.
 * 서버(build·load·API)와 클라(entity-map-client·ui·legend·card)가 같은 형상을 본다. 앵커 비율·연도·편수는
 * 전체 기간 값이고, 연도 슬라이더 재계산은 클라가 paperIds·evidence·papers 사전으로 한다(서버 재요청 없음).
 */

export type Lens = "institution" | "author";
export type LayoutKind = "time" | "force";
export type XY = { x: number; y: number };

export type EntityNode = {
  id: string; kind: Lens; slug: string; name: string;
  papers: number; fractional: number; paperIds: string[]; years: number[];
  medianYear: number | null; span: [number, number] | null;
  /** anchors.position 순, 합 1(앵커 있는 논문 기준) · 전부 잔여면 [] */
  anchorShare: number[];
  /** anchorShare argmax · 잔여 null */
  dominant: number | null;
  parentId: string | null;
  /** 저자 렌즈: 현재 소속 기관 id(별칭 원장으로 해소) · 없으면 null */
  hullGroup: string | null;
  selfCites: number; inLoad: number; outLoad: number;
};

export type CiteEvidence = { citing: string; cited: string };
export type PaperEvidence = { paper: string };
/** 이동 근거 — 누가(authorSlug·authorName) 어느 논문(도착 기관 논문)으로 옮겼나. paper null = 도착이 현재 소속(서재 논문 없음). */
export type MoveEvidence = { paper: string | null; authorSlug: string; authorName: string };

export type EntityEdge = {
  source: string; target: string; kind: "cite" | "move" | "coauthor";
  count: number; weight: number; norm: number; shown: boolean;
  /** cite: 논문 쌍 · coauthor: 논문 · move: 근거 논문 + 옮긴 저자 */
  evidence: CiteEvidence[] | PaperEvidence[] | MoveEvidence[];
};

export type EntityMap = {
  lens: Lens; collapsed: boolean; nodes: EntityNode[]; edges: EntityEdge[];
  /** 문턱 미달 엔티티 전부(상한 없음) — 편수 desc → 이름 asc(코드유닛). slug는 엔티티 페이지 링크용. */
  others: { count: number; list: { name: string; slug: string; papers: number }[] };
  years: { min: number; max: number; histogram: Record<number, number> };
  anchors: { id: string; name: string; hue: string }[];
  /** 논문 사전(노드 논문 ∪ 근거 논문). slug = id. anchorIdx = 1순위 앵커의 `anchors` 위치 인덱스, null = 잔여(연도 범위 색 재계산 재료 — E9). */
  papers: Record<string, { title: string; year: number | null; slug: string; anchorIdx: number | null }>;
  layouts: { time: Record<string, XY>; force: Record<string, XY> };
  hulls: { group: string; name: string; members: string[]; path: XY[] }[];
};
```

`src/entity-map/edges.ts`:

```ts
/**
 * 엔티티 지도의 선 계산(스펙 §2 edges · E5·E6·E7) — 순수(DB·네트워크·난수 0).
 *
 * - 인용: load 인용 p→q마다 p의 노드 엔티티 s × q의 노드 엔티티 t에 weight += 1/(|p 전체 엔티티|·|q 전체 엔티티|).
 *   분모가 **문턱과 무관한 전체 인원**이라 저자 수백 명 기술 보고서끼리의 상호 인용이 저절로 눌린다(§1 실측 — 편수 문턱은 헤어볼).
 *   s = t는 선이 아니라 selfCites(카드 숫자). inLoad/outLoad = 노드별 인용 선 count 합(자기 인용 제외).
 * - 공저: 논문마다 노드 저자 쌍에 weight += 1/(k−1)(k = allCount = 전체 저자 수, VOSviewer fractional).
 * - 이동: (from,to)별 묶음, 전부 shown·norm 1(실측 5건). 근거는 (논문, 옮긴 저자) 쌍이다.
 * - normalize: 종류별로 norm = weight·W/(s_i·s_j)(관측÷기대) → 최대값으로 0~1. 이동은 그대로 둔다.
 * - selectShown: 종류별로 노드당 상위 EDGE_TOPK_PER_NODE(유출·유입 각각) 합집합 → 전체 상위 EDGE_GLOBAL_FACTOR·N.
 * 결정론: 입력을 먼저 정렬해 합산 순서까지 고정하고, 동률은 UTF-16 코드유닛 비교(cmpStr)로 가른다.
 */
import { EDGE_GLOBAL_FACTOR, EDGE_TOPK_PER_NODE } from "./vocab";
import type { CiteEvidence, EntityEdge, MoveEvidence, PaperEvidence } from "./types";

/** 동률 가르기 — UTF-16 코드유닛 비교(`localeCompare` 금지: 로케일이 좌표·선택을 바꾼다). */
export const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** allCount = 분모(문턱 무관 전체 엔티티 수 — 기관: 접은 뒤 중복 제거한 기관 수 · 저자: 전체 저자 수), nodes = 그중 노드(접기 치환 후·중복 제거) */
export type PaperMembers = { allCount: number; nodes: string[] };

const pairKey = (s: string, t: string) => `${s}\u0000${t}`;

function bump(m: Map<string, number>, k: string, by: number) {
  m.set(k, (m.get(k) ?? 0) + by);
}

export function citationEdges(
  cites: { citing: string; cited: string }[],
  memberOf: Map<string, PaperMembers>,
): { edges: EntityEdge[]; selfCites: Map<string, number>; inLoad: Map<string, number>; outLoad: Map<string, number> } {
  const sorted = [...cites].sort((a, b) => cmpStr(a.citing, b.citing) || cmpStr(a.cited, b.cited));
  const agg = new Map<string, { source: string; target: string; count: number; weight: number; evidence: CiteEvidence[] }>();
  const selfCites = new Map<string, number>();
  const inLoad = new Map<string, number>();
  const outLoad = new Map<string, number>();
  let prev: { citing: string; cited: string } | null = null;
  for (const c of sorted) {
    if (prev && prev.citing === c.citing && prev.cited === c.cited) continue; // 같은 논문 쌍 중복은 한 번
    prev = c;
    const S = memberOf.get(c.citing);
    const T = memberOf.get(c.cited);
    if (!S || !T || S.allCount <= 0 || T.allCount <= 0) continue;
    const w = 1 / (S.allCount * T.allCount);
    const sNodes = [...new Set(S.nodes)].sort(cmpStr);
    const tNodes = [...new Set(T.nodes)].sort(cmpStr);
    for (const s of sNodes) {
      for (const t of tNodes) {
        if (s === t) {
          bump(selfCites, s, 1);
          continue;
        }
        const k = pairKey(s, t);
        const e = agg.get(k) ?? { source: s, target: t, count: 0, weight: 0, evidence: [] };
        e.count += 1;
        e.weight += w;
        e.evidence.push({ citing: c.citing, cited: c.cited });
        agg.set(k, e);
        bump(outLoad, s, 1);
        bump(inLoad, t, 1);
      }
    }
  }
  const edges: EntityEdge[] = [...agg.values()]
    .sort((a, b) => cmpStr(a.source, b.source) || cmpStr(a.target, b.target))
    .map((e) => ({ ...e, kind: "cite", norm: 0, shown: false }));
  return { edges, selfCites, inLoad, outLoad };
}

export function coauthorEdges(papers: { paperId: string; allCount: number; nodeAuthorIds: string[] }[]): EntityEdge[] {
  const sorted = [...papers].sort((a, b) => cmpStr(a.paperId, b.paperId));
  const agg = new Map<string, { source: string; target: string; count: number; weight: number; evidence: PaperEvidence[] }>();
  for (const p of sorted) {
    const k = p.allCount;
    if (k < 2) continue;
    const w = 1 / (k - 1);
    const ids = [...new Set(p.nodeAuthorIds)].sort(cmpStr);
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const key = pairKey(ids[i], ids[j]); // 무방향 — source < target(코드유닛)
        const e = agg.get(key) ?? { source: ids[i], target: ids[j], count: 0, weight: 0, evidence: [] };
        e.count += 1;
        e.weight += w;
        e.evidence.push({ paper: p.paperId });
        agg.set(key, e);
      }
    }
  }
  return [...agg.values()]
    .sort((a, b) => cmpStr(a.source, b.source) || cmpStr(a.target, b.target))
    .map((e) => ({ ...e, kind: "coauthor", norm: 0, shown: false }));
}

export function moveEdges(
  moves: { fromId: string; toId: string; authorSlug: string; authorName: string; papers: (string | null)[] }[],
): EntityEdge[] {
  const agg = new Map<string, { source: string; target: string; count: number; evidence: Map<string, MoveEvidence> }>();
  for (const m of moves) {
    if (m.fromId === m.toId) continue;
    const key = pairKey(m.fromId, m.toId);
    const e = agg.get(key) ?? { source: m.fromId, target: m.toId, count: 0, evidence: new Map<string, MoveEvidence>() };
    e.count += 1;
    for (const p of m.papers) e.evidence.set(pairKey(p ?? "", m.authorSlug), { paper: p, authorSlug: m.authorSlug, authorName: m.authorName });
    agg.set(key, e);
  }
  return [...agg.values()]
    .sort((a, b) => cmpStr(a.source, b.source) || cmpStr(a.target, b.target))
    .map((e) => ({
      source: e.source, target: e.target, kind: "move", count: e.count, weight: e.count, norm: 1, shown: true,
      evidence: [...e.evidence.values()].sort((a, b) =>
        Number(a.paper === null) - Number(b.paper === null) || cmpStr(a.paper ?? "", b.paper ?? "") || cmpStr(a.authorSlug, b.authorSlug)),
    }));
}

/** 종류별 관측÷기대(association strength) → 최대값으로 0~1. move는 그대로(norm 1). 입력 순서 유지·비파괴. */
export function normalize(edges: EntityEdge[]): EntityEdge[] {
  const normOf = new Map<EntityEdge, number>();
  for (const kind of ["cite", "coauthor"] as const) {
    const group = edges.filter((e) => e.kind === kind);
    if (group.length === 0) continue;
    let W = 0;
    const strength = new Map<string, number>();
    for (const e of group) {
      W += e.weight;
      bump(strength, e.source, e.weight);
      bump(strength, e.target, e.weight);
    }
    const raw = group.map((e) => {
      const denom = (strength.get(e.source) ?? 0) * (strength.get(e.target) ?? 0);
      return denom > 0 ? (e.weight * W) / denom : 0;
    });
    const max = Math.max(...raw);
    group.forEach((e, i) => normOf.set(e, max > 0 ? raw[i] / max : 0));
  }
  return edges.map((e) => (normOf.has(e) ? { ...e, norm: normOf.get(e)! } : { ...e }));
}

/** weight desc → count desc → source → target(코드유닛). */
const rank = (a: EntityEdge, b: EntityEdge) =>
  b.weight - a.weight || b.count - a.count || cmpStr(a.source, b.source) || cmpStr(a.target, b.target);

/** 종류별: 노드당 상위 k(cite는 유출·유입 각각, coauthor는 맞닿은 선) 합집합 → 전체 상위 FACTOR·N. move는 전부 shown. */
export function selectShown(edges: EntityEdge[], nodeCount: number): EntityEdge[] {
  const shown = new Set<EntityEdge>();
  for (const kind of ["cite", "coauthor"] as const) {
    const group = edges.filter((e) => e.kind === kind);
    const slots = new Map<string, EntityEdge[]>();
    const put = (slot: string, e: EntityEdge) => {
      const list = slots.get(slot) ?? [];
      list.push(e);
      slots.set(slot, list);
    };
    for (const e of group) {
      if (kind === "cite") {
        put(`out:${e.source}`, e);
        put(`in:${e.target}`, e);
      } else {
        put(`inc:${e.source}`, e);
        put(`inc:${e.target}`, e);
      }
    }
    const candidates = new Set<EntityEdge>();
    for (const list of slots.values()) {
      for (const e of [...list].sort(rank).slice(0, EDGE_TOPK_PER_NODE)) candidates.add(e);
    }
    const cap = EDGE_GLOBAL_FACTOR * Math.max(0, nodeCount);
    for (const e of [...candidates].sort(rank).slice(0, cap)) shown.add(e);
  }
  return edges.map((e) => ({ ...e, shown: e.kind === "move" ? true : shown.has(e) }));
}
```

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run tests/entity-map/edges.test.ts`
Expected: PASS — 10 tests(cmpStr 1 · citationEdges 4 · coauthor·move 2 · normalize·selectShown 2 · 결정론 1).

Run: `npx tsc --noEmit`
Expected: 0 오류(`.next/types` 2줄은 무시).

- [ ] **Step 5: 커밋**

```bash
mkdir -p .superpowers/sdd/2026-09-24-plan-entity-map
printf '%s\n' \
  'feat(entity-map): vocab·types·edges — 분수 계수·정규화·상위 k 선택' \
  '' \
  '상수 한 벌(문턱 기관 2·저자 3 · 노드당 2 ∪ 전체 2N · 상자 1200×720 · 전환 200/700/200 · 배치 힘 계수 · 클라 그리기)과' \
  '응답 형상(EntityNode·EntityEdge·EntityMap)을 import 0 순수 모듈로 둔다(클라가 읽는다).' \
  '인용 선은 1/(|p 전체 엔티티|·|q 전체 엔티티|) 분수 계수 — 거대 저자 논문이 저절로 눌린다(스펙 §1).' \
  '자기 인용은 selfCites, 공저는 1/(k−1), 이동은 전부 shown. normalize·selectShown은 종류별.' \
  '결정론: 입력 정렬 뒤 합산, 동률은 UTF-16 코드유닛 비교.' \
  '' \
  'Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>' \
  > .superpowers/sdd/2026-09-24-plan-entity-map/cm-T1.txt
git add src/entity-map/vocab.ts src/entity-map/types.ts src/entity-map/edges.ts tests/entity-map/edges.test.ts
git commit -F .superpowers/sdd/2026-09-24-plan-entity-map/cm-T1.txt
```

---

### Task 2: time-layout · hull

스펙 §3 "시간축"·"껍질" · E8·E12를 옮긴다. 시간축 배치는 x를 서재 전체 연도 범위에 고정한다. 겹침은 **세로로만** 푼다(x가 곧 시간이다). 껍질은 view3 `convexHull`을 재사용하고 꼭짓점을 호로 둥글린다.

**Files:**
- Create: `src/entity-map/time-layout.ts` · `src/entity-map/hull.ts` · `tests/entity-map/time-layout.test.ts` · `tests/entity-map/hull.test.ts`

**Interfaces:**
- Consumes: Task 1 `vocab`(`MAP_W`·`MAP_H`·`MAP_PAD`·`COLLIDE_ITER`·`COLLIDE_GAP`·`HULL_PAD`·`HULL_DIRS`·`HULL_ROUND`·`HULL_ARC_POINTS`·`HULL_CIRCLE_POINTS`) · Task 1 `cmpStr`·`EntityNode`·`XY` · `nodeRadius`(`src/graph/force-config.ts`) · `convexHull`(`src/graph/view3.ts` — `Pt = { x; y }`는 `XY`와 구조가 같다)
- Produces:
  ```ts
  export function yearX(year: number | null, years: { min: number; max: number }): number;          // 골격 추가
  export function poleY(i: number, anchorCount: number): number;                                    // 골격 추가
  export function timeLayout(nodes: Pick<EntityNode, "id" | "slug" | "papers" | "medianYear" | "anchorShare">[], years: { min: number; max: number }, anchorCount: number): Map<string, XY>;
  export function activitySpanX(span: [number, number] | null, years: { min: number; max: number }): [number, number] | null;
  export function hullPath(circles: { x: number; y: number; r: number }[]): XY[];
  export function hullLabelAnchor(path: XY[]): XY;
  ```
  - 계약:
    - `timeLayout`의 Map은 x asc(동률 slug) 순이고 좌표는 0.01 단위로 반올림한다. y는 `[MAP_PAD/2, MAP_H − MAP_PAD/2]` 안에 있다.
    - `hullPath`는 반시계(Andrew) 볼록 폴리라인이고 닫는 점을 반복하지 않는다. 빈 입력이면 `[]`다.
    - `hullLabelAnchor([])`는 `{ x: 0, y: 0 }`이다.

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/entity-map/time-layout.test.ts`:

```ts
/**
 * 시간축 × 앵커 극점 배치(스펙 §3 "시간축" · E12 · §6)를 검사한다.
 * - x는 서재 전체 연도 범위로 고정(노드들의 범위가 아니다) · 한 해 범위·연도 없음은 가운데
 * - y = Σ share·극점 · 잔여는 바닥 띠 · 앵커 1개면 가운데
 * - 세로 밀어내기 뒤 원이 겹치지 않고 x는 그대로 · 결정론
 * - 활동 막대 구간(한 해면 null)
 */
import { describe, it, expect } from "vitest";
import { timeLayout, activitySpanX, yearX, poleY } from "@/entity-map/time-layout";
import { MAP_H, MAP_PAD, MAP_W } from "@/entity-map/vocab";
import { nodeRadius } from "@/graph/force-config";

type N = { id: string; slug: string; papers: number; medianYear: number | null; anchorShare: number[] };
const node = (id: string, medianYear: number | null, anchorShare: number[], papers = 2): N =>
  ({ id, slug: id, papers, medianYear, anchorShare });
const YEARS = { min: 2013, max: 2025 };

describe("timeLayout — 축과 극점", () => {
  it("축은 서재 전체 범위로 고정", () => {
    const pos = timeLayout([node("a", 2013, [1]), node("b", 2019, [1]), node("c", 2025, [1])], YEARS, 1);
    expect(pos.get("a")!.x).toBeCloseTo(MAP_PAD, 6);
    expect(pos.get("b")!.x).toBeCloseTo(MAP_PAD + (6 / 12) * (MAP_W - 2 * MAP_PAD), 6);
    expect(pos.get("c")!.x).toBeCloseTo(MAP_W - MAP_PAD, 6);
    // 노드가 2020~2021에만 있어도 축은 서재 범위(2013~2025)를 쓴다
    const narrow = timeLayout([node("d", 2020, [1]), node("e", 2021, [1])], YEARS, 1);
    expect(narrow.get("d")!.x).toBeCloseTo(yearX(2020, YEARS), 6);
    expect(narrow.get("d")!.x).toBeGreaterThan(MAP_PAD);
    // 한 해뿐인 서재·연도 없는 노드는 가운데
    expect(timeLayout([node("f", 2020, [1])], { min: 2020, max: 2020 }, 1).get("f")!.x).toBe(MAP_W / 2);
    expect(timeLayout([node("g", null, [1])], YEARS, 1).get("g")!.x).toBe(MAP_W / 2);
  });

  it("두 앵커 반반이면 극점 중간", () => {
    const y = (share: number[], k: number) => timeLayout([node("a", 2020, share)], YEARS, k).get("a")!.y;
    expect(poleY(0, 2)).toBe(MAP_PAD);
    expect(poleY(1, 2)).toBe(MAP_H - MAP_PAD);
    expect(y([1, 0], 2)).toBeCloseTo(MAP_PAD, 6);
    expect(y([0, 1], 2)).toBeCloseTo(MAP_H - MAP_PAD, 6);
    expect(y([0.5, 0.5], 2)).toBeCloseTo(MAP_H / 2, 6);
    expect(y([0, 1, 0], 3)).toBeCloseTo(MAP_H / 2, 6);
    expect(y([1], 1)).toBeCloseTo(MAP_H / 2, 6); // 앵커 하나 — 극점이 가운데
  });

  it("앵커 없음은 잔여 띠", () => {
    const pos = timeLayout([node("r", 2020, []), node("a", 2014, [1, 0])], YEARS, 2);
    expect(pos.get("r")!.y).toBeCloseTo(MAP_H - MAP_PAD / 2, 6);
    expect(pos.get("r")!.y).toBeGreaterThan(pos.get("a")!.y);
  });
});

describe("timeLayout — 겹침·결정론", () => {
  const crowd = [
    node("n1", 2020, [0.5, 0.5], 9), node("n2", 2020, [0.5, 0.5], 4), node("n3", 2020, [0.5, 0.5], 1),
    node("n4", 2020, [0.4, 0.6], 16), node("n5", 2021, [0.5, 0.5], 2), node("n6", 2019, [0.5, 0.5], 3),
  ];

  it("밀어내기 뒤 원이 겹치지 않고 x는 불변", () => {
    const pos = timeLayout(crowd, YEARS, 2);
    for (const n of crowd) expect(pos.get(n.id)!.x).toBeCloseTo(yearX(n.medianYear, YEARS), 1);
    for (let i = 0; i < crowd.length; i++) {
      for (let j = i + 1; j < crowd.length; j++) {
        const a = pos.get(crowd[i].id)!, b = pos.get(crowd[j].id)!;
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        expect(d).toBeGreaterThanOrEqual(nodeRadius(crowd[i].papers) + nodeRadius(crowd[j].papers));
      }
    }
    for (const p of pos.values()) {
      expect(p.y).toBeGreaterThanOrEqual(MAP_PAD / 2);
      expect(p.y).toBeLessThanOrEqual(MAP_H - MAP_PAD / 2);
    }
  });

  it("결정론", () => {
    const first = timeLayout(crowd, YEARS, 2);
    expect(timeLayout(crowd, YEARS, 2)).toEqual(first);
    expect(timeLayout([...crowd].reverse(), YEARS, 2)).toEqual(first); // 입력 순서와 무관(x asc → slug)
  });
});

describe("activitySpanX", () => {
  it("첫~마지막 연도의 x 구간 · 한 해·null이면 null", () => {
    expect(activitySpanX([2013, 2025], YEARS)).toEqual([MAP_PAD, MAP_W - MAP_PAD]);
    expect(activitySpanX([2020, 2020], YEARS)).toBeNull();
    expect(activitySpanX(null, YEARS)).toBeNull();
  });
});
```

`tests/entity-map/hull.test.ts`:

```ts
/**
 * 저자 렌즈 껍질 윤곽(스펙 §3 "껍질" · E8 · §6)을 검사한다.
 * - 볼록(반시계, 모든 모서리 회전이 같은 방향) · 멤버 원 전부 포함(HULL_PAD 여유)
 * - 라벨 기준점 = 최상단 · 원 1개면 원 근사 · 빈 입력 안전 · 결정론
 */
import { describe, it, expect } from "vitest";
import { hullPath, hullLabelAnchor } from "@/entity-map/hull";
import { HULL_CIRCLE_POINTS, HULL_PAD } from "@/entity-map/vocab";
import type { XY } from "@/entity-map/types";

const cross = (o: XY, a: XY, b: XY) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
/** 반시계 볼록 다각형 안쪽에서 변까지의 거리(음수면 바깥). */
const insideDist = (path: XY[], p: XY) =>
  Math.min(...path.map((a, i) => {
    const b = path[(i + 1) % path.length];
    return cross(a, b, p) / Math.hypot(b.x - a.x, b.y - a.y);
  }));

const CIRCLES = [
  { x: 300, y: 300, r: 11 }, { x: 420, y: 280, r: 9 }, { x: 360, y: 400, r: 15 }, { x: 350, y: 330, r: 8 },
];

describe("hullPath · hullLabelAnchor", () => {
  it("볼록·멤버 원 전부 포함·라벨 최상단", () => {
    const path = hullPath(CIRCLES);
    expect(path.length).toBeGreaterThan(8);
    for (let i = 0; i < path.length; i++) {
      const turn = cross(path[i], path[(i + 1) % path.length], path[(i + 2) % path.length]);
      expect(turn).toBeGreaterThanOrEqual(-1e-6); // 반시계 볼록
    }
    for (const c of CIRCLES) expect(insideDist(path, c)).toBeGreaterThanOrEqual(c.r + HULL_PAD * 0.9);
    const top = hullLabelAnchor(path);
    expect(top.y).toBe(Math.min(...path.map((p) => p.y)));
    expect(top.y).toBeLessThan(Math.min(...CIRCLES.map((c) => c.y - c.r)));
    const tied = path.filter((p) => p.y === top.y);
    expect(top.x).toBe(Math.min(...tied.map((p) => p.x)));
  });

  it("원 1개면 원 근사 16점 · 빈 입력은 빈 경로", () => {
    const one = hullPath([{ x: 100, y: 100, r: 10 }]);
    expect(one).toHaveLength(HULL_CIRCLE_POINTS);
    for (const p of one) expect(Math.hypot(p.x - 100, p.y - 100)).toBeGreaterThan(10 + HULL_PAD);
    expect(hullPath([])).toEqual([]);
    expect(hullLabelAnchor([])).toEqual({ x: 0, y: 0 });
  });

  it("결정론", () => {
    expect(hullPath(CIRCLES)).toEqual(hullPath(CIRCLES));
    expect(hullPath([...CIRCLES].reverse())).toEqual(hullPath(CIRCLES)); // convexHull이 정렬한다
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/entity-map/time-layout.test.ts tests/entity-map/hull.test.ts`
Expected: FAIL — `Failed to resolve import "@/entity-map/time-layout"` / `"@/entity-map/hull"`.

- [ ] **Step 3: 최소 구현**

`src/entity-map/time-layout.ts`:

```ts
/**
 * 시간축 × 앵커 극점 배치(스펙 §3 "시간축" · E2·E12) — 순수(DB·네트워크·난수 0).
 *
 * x = 중앙값 연도를 **서재 전체 연도 범위**에 선형 투영(슬라이더와 무관하게 축 고정 — mental map 안정).
 * y = 앵커 k개를 position 순으로 위→아래 등간격 극점에 놓고 Σ share_i·극점_i(반반이면 두 극점 가운데).
 *     anchorShare가 [](전부 잔여)면 바닥 잔여 띠 MAP_H − MAP_PAD/2.
 * 겹침은 **세로로만** 푼다 — x가 곧 시간이라 가로로 밀면 연도가 거짓말을 한다. x asc(동률 slug) 순서로
 * COLLIDE_ITER회, 반지름 nodeRadius(papers) + COLLIDE_GAP이 겹치는 쌍을 위아래로 대칭 밀어낸다.
 * 클램프는 [MAP_PAD/2, MAP_H − MAP_PAD/2] — 스펙 문언 [pad, H−pad]는 잔여 띠(H − pad/2)를 지우므로 띠까지 넓혔다.
 * yearX·poleY는 클라가 연도 격자·극점 라벨을 같은 식으로 그리도록 내보낸다(식 한 벌).
 */
import { nodeRadius } from "@/graph/force-config";
import { COLLIDE_GAP, COLLIDE_ITER, MAP_H, MAP_PAD, MAP_W } from "./vocab";
import { cmpStr } from "./edges";
import type { EntityNode, XY } from "./types";

type TimeNode = Pick<EntityNode, "id" | "slug" | "papers" | "medianYear" | "anchorShare">;

/** 연도 → x. 범위가 한 해뿐이거나 연도가 없으면 가운데. */
export function yearX(year: number | null, years: { min: number; max: number }): number {
  if (year == null || years.max === years.min) return MAP_W / 2;
  return MAP_PAD + ((year - years.min) / (years.max - years.min)) * (MAP_W - 2 * MAP_PAD);
}

/** i번째 앵커 극점의 y(position 순, 위→아래 등간격). 앵커 1개면 가운데. */
export function poleY(i: number, anchorCount: number): number {
  if (anchorCount <= 1) return MAP_H / 2;
  return MAP_PAD + (i * (MAP_H - 2 * MAP_PAD)) / (anchorCount - 1);
}

const Y_MIN = MAP_PAD / 2;
const Y_MAX = MAP_H - MAP_PAD / 2;
const clampY = (y: number) => Math.min(Y_MAX, Math.max(Y_MIN, y));

export function timeLayout(nodes: TimeNode[], years: { min: number; max: number }, anchorCount: number): Map<string, XY> {
  const placed = nodes
    .map((n) => {
      const x = yearX(n.medianYear, years);
      const y = n.anchorShare.length === 0
        ? MAP_H - MAP_PAD / 2
        : n.anchorShare.reduce((s, share, i) => s + share * poleY(i, anchorCount), 0);
      return { id: n.id, slug: n.slug, x, y: clampY(y), r: nodeRadius(n.papers) + COLLIDE_GAP };
    })
    .sort((a, b) => a.x - b.x || cmpStr(a.slug, b.slug));

  for (let it = 0; it < COLLIDE_ITER; it++) {
    let moved = false;
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i], b = placed[j];
        const minD = a.r + b.r;
        const dx = b.x - a.x; // x asc 정렬이라 dx ≥ 0 — minD 이상 벌어지면 뒤로는 볼 필요 없다
        if (dx >= minD) break;
        const dy = b.y - a.y;
        if (dx * dx + dy * dy >= minD * minD) continue;
        const need = Math.sqrt(minD * minD - dx * dx); // 세로만으로 떨어져야 하는 거리
        const push = (need - Math.abs(dy)) / 2;
        const dir = dy < 0 ? -1 : 1; // 같은 높이면 정렬 뒤쪽이 아래로(결정론)
        a.y = clampY(a.y - dir * push);
        b.y = clampY(b.y + dir * push);
        moved = true;
      }
    }
    if (!moved) break;
  }

  const round = (v: number) => Math.round(v * 100) / 100;
  return new Map(placed.map((p) => [p.id, { x: round(p.x), y: round(p.y) }]));
}

/** 활동 막대의 x 구간(첫~마지막 연도). 한 해뿐이거나 구간이 없으면 null. */
export function activitySpanX(span: [number, number] | null, years: { min: number; max: number }): [number, number] | null {
  if (span == null || span[0] === span[1]) return null;
  return [yearX(span[0], years), yearX(span[1], years)];
}
```

`src/entity-map/hull.ts`:

```ts
/**
 * 저자 렌즈 껍질의 둥근 볼록 윤곽(스펙 §3 "껍질" · E8) — 순수(DB·네트워크·난수 0).
 *
 * 멤버 원마다 반지름 r + HULL_PAD 원 위의 HULL_DIRS(8)방향 점을 뜨고, 그 점들의 볼록 껍질(view3 `convexHull` 재사용 —
 * 개념 모드와 같은 구현 한 벌)을 구한다. 꼭짓점은 반지름 HULL_ROUND 호로 둥글린다: 꼭짓점을 중심으로 앞 변의
 * 바깥 법선에서 뒤 변의 바깥 법선까지 HULL_ARC_POINTS개 점(= 다각형 ⊕ 원판, 그래서 볼록·포함이 유지된다).
 * 멤버가 하나면 원 근사 HULL_CIRCLE_POINTS점. 경로는 폴리라인이고 클라가 ctx로 직접 닫아 그린다.
 * 좌표를 반올림하지 않는다 — 작은 회전의 호는 점 간격이 0.1px 미만이라 반올림하면 변 방향이 틀어져 볼록이 깨진다.
 * 라벨 기준점 = 최상단 점(y 최소, 동률 x 최소) — 라벨이 껍질 위에 고정되어 배치가 흔들려도 읽힌다.
 */
import { convexHull } from "@/graph/view3";
import { HULL_ARC_POINTS, HULL_CIRCLE_POINTS, HULL_DIRS, HULL_PAD, HULL_ROUND } from "./vocab";
import type { XY } from "./types";

export function hullPath(circles: { x: number; y: number; r: number }[]): XY[] {
  if (circles.length === 0) return [];
  if (circles.length === 1) {
    const c = circles[0];
    const R = c.r + HULL_PAD + HULL_ROUND;
    return Array.from({ length: HULL_CIRCLE_POINTS }, (_, k) => {
      const a = (2 * Math.PI * k) / HULL_CIRCLE_POINTS;
      return { x: c.x + R * Math.cos(a), y: c.y + R * Math.sin(a) };
    });
  }
  const pts: XY[] = [];
  for (const c of circles) {
    for (let k = 0; k < HULL_DIRS; k++) {
      const a = (2 * Math.PI * k) / HULL_DIRS;
      pts.push({ x: c.x + (c.r + HULL_PAD) * Math.cos(a), y: c.y + (c.r + HULL_PAD) * Math.sin(a) });
    }
  }
  const hull = convexHull(pts); // Andrew 단조 사슬 — 수학 좌표계 반시계, 공선 점 제거
  const n = hull.length;
  const out: XY[] = [];
  for (let i = 0; i < n; i++) {
    const prev = hull[(i - 1 + n) % n], v = hull[i], next = hull[(i + 1) % n];
    // 반시계 다각형에서 변 방향 (dx, dy)의 바깥 법선은 (dy, −dx)
    const a1 = Math.atan2(-(v.x - prev.x), v.y - prev.y);
    const a2 = Math.atan2(-(next.x - v.x), next.y - v.y);
    let turn = a2 - a1;
    while (turn < 0) turn += 2 * Math.PI;
    while (turn >= 2 * Math.PI) turn -= 2 * Math.PI;
    for (let k = 0; k < HULL_ARC_POINTS; k++) {
      const a = a1 + (turn * k) / (HULL_ARC_POINTS - 1);
      out.push({ x: v.x + HULL_ROUND * Math.cos(a), y: v.y + HULL_ROUND * Math.sin(a) });
    }
  }
  return out;
}

/** 껍질 라벨 기준점 — 최상단(y 최소, 동률 x 최소). 빈 경로는 원점. */
export function hullLabelAnchor(path: XY[]): XY {
  if (path.length === 0) return { x: 0, y: 0 };
  let best = path[0];
  for (const p of path) if (p.y < best.y || (p.y === best.y && p.x < best.x)) best = p;
  return { x: best.x, y: best.y };
}
```

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run tests/entity-map/time-layout.test.ts tests/entity-map/hull.test.ts`
Expected: PASS — 9 tests(time-layout 6 · hull 3).

Run: `npx tsc --noEmit`
Expected: 0 오류(`.next/types` 2줄은 무시).

- [ ] **Step 5: 커밋**

```bash
printf '%s\n' \
  'feat(entity-map): 시간축×앵커 극점 배치·둥근 볼록 껍질' \
  '' \
  'x = 중앙값 연도(서재 전체 범위에 고정), y = Σ share·극점(position 순 등간격), 잔여는 바닥 띠.' \
  '겹침은 세로로만 대칭 밀어내기(x가 곧 시간) · 클램프는 잔여 띠를 살리려 [pad/2, H−pad/2].' \
  '껍질은 멤버 원 8방향 점의 볼록 껍질(view3 convexHull 재사용) + 꼭짓점 호 · 라벨은 최상단 점.' \
  'yearX·poleY를 내보내 클라가 연도 격자·극점 라벨을 같은 식으로 그린다.' \
  '' \
  'Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>' \
  > .superpowers/sdd/2026-09-24-plan-entity-map/cm-T2.txt
git add src/entity-map/time-layout.ts src/entity-map/hull.ts tests/entity-map/time-layout.test.ts tests/entity-map/hull.test.ts
git commit -F .superpowers/sdd/2026-09-24-plan-entity-map/cm-T2.txt
```

---

### Task 3: force-layout

스펙 §3 "관계" · E2·E8을 옮긴다. 결정론 힘 배치다. 황금각 나선에서 시작해 고정 횟수만큼 돌리고, 이동 폭은 선형으로 식힌다. 스프링에는 shown 여부와 무관하게 **후보 엣지 전부**가 들어간다. 저자 렌즈 껍질을 위한 그룹 자석도 여기서 건다. 척력·중력·자석 계수는 Task 1 vocab에 이미 있다(실측으로 맞춘 값 — 중력 0.01에서는 고립 노드 테스트가 실패했다).

**Files:**
- Create: `src/entity-map/force-layout.ts` · `tests/entity-map/force-layout.test.ts`

**Interfaces:**
- Consumes: Task 1 `vocab`(`MAP_W`·`MAP_H`·`MAP_PAD`·`FORCE_ITER`·`FORCE_L0`·`FORCE_REPULSE`·`FORCE_REPULSE_MAX`·`FORCE_SPRING`·`FORCE_GRAVITY`·`FORCE_MAGNET`·`FORCE_STEP_MAX`·`HULL_MIN_MEMBERS`) · Task 1 `cmpStr`·`EntityNode`·`EntityEdge`·`XY`
- Produces:
  ```ts
  export function forceLayout(nodes: Pick<EntityNode, "id" | "slug" | "papers" | "hullGroup">[], edges: Pick<EntityEdge, "source" | "target" | "norm">[], groups: Map<string, string[]>): Map<string, XY>;
  ```
  - 계약:
    - Map은 papers desc → slug asc 순이다. 좌표는 0.01 단위로 반올림하고 `[MAP_PAD, W − MAP_PAD] × [MAP_PAD, H − MAP_PAD]` 안에 있다.
    - 없는 노드를 가리키는 엣지와 자기 루프는 무시한다. norm ≤ 0 엣지는 스프링이 없다.
    - 멤버가 `HULL_MIN_MEMBERS` 미만인 그룹은 자석이 없다(좌표가 groups 없는 배치와 같다).
    - `nodes[].hullGroup`은 읽지 않는다 — Task 4가 hullGroup으로 `groups`를 만들어 넘긴다.

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/entity-map/force-layout.test.ts`:

```ts
/**
 * 관계(힘) 배치(스펙 §3 "관계" · §6)를 검사한다.
 * - 결정론(두 번·입력 순서 뒤섞기) · 상자 안([MAP_PAD, W−PAD]×[MAP_PAD, H−PAD])
 * - 고립 노드는 척력만 받아 연결 노드보다 바깥 · 그룹 자석은 멤버를 모은다(3명 미만 그룹은 자석 없음)
 * - 빈 입력·없는 노드를 가리키는 엣지 안전
 */
import { describe, it, expect } from "vitest";
import { forceLayout } from "@/entity-map/force-layout";
import { MAP_H, MAP_PAD, MAP_W } from "@/entity-map/vocab";
import type { XY } from "@/entity-map/types";

type N = { id: string; slug: string; papers: number; hullGroup: string | null };
const node = (id: string, papers = 3, hullGroup: string | null = null): N => ({ id, slug: id, papers, hullGroup });
const edge = (source: string, target: string, norm = 1) => ({ source, target, norm });
const center = { x: MAP_W / 2, y: MAP_H / 2 };
const dist = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);

const MANY = Array.from({ length: 30 }, (_, i) => node(`n${String(i).padStart(2, "0")}`, 1 + (i % 7)));
const MANY_EDGES = MANY.slice(1).map((nd, i) => edge(MANY[i].id, nd.id, ((i % 4) + 1) / 4));

describe("forceLayout", () => {
  it("결정론", () => {
    const first = forceLayout(MANY, MANY_EDGES, new Map());
    expect(forceLayout(MANY, MANY_EDGES, new Map())).toEqual(first);
    expect(forceLayout([...MANY].reverse(), [...MANY_EDGES].reverse(), new Map())).toEqual(first);
  });

  it("상자 안", () => {
    const pos = forceLayout(MANY, MANY_EDGES, new Map());
    expect(pos.size).toBe(MANY.length);
    for (const p of pos.values()) {
      expect(p.x).toBeGreaterThanOrEqual(MAP_PAD);
      expect(p.x).toBeLessThanOrEqual(MAP_W - MAP_PAD);
      expect(p.y).toBeGreaterThanOrEqual(MAP_PAD);
      expect(p.y).toBeLessThanOrEqual(MAP_H - MAP_PAD);
    }
  });

  it("고립 노드가 연결 노드보다 중심에서 멀다", () => {
    const nodes = [node("a", 9), node("b", 8), node("c", 7), node("d", 6), node("z", 5)];
    const edges = [edge("a", "b"), edge("b", "c"), edge("c", "d"), edge("d", "a"), edge("a", "c")];
    const pos = forceLayout(nodes, edges, new Map());
    const connected = ["a", "b", "c", "d"].map((id) => dist(pos.get(id)!, center));
    expect(dist(pos.get("z")!, center)).toBeGreaterThan(Math.max(...connected));
  });

  it("자석 그룹은 자석 없이보다 무게중심 거리 합이 작다", () => {
    const members = ["n03", "n11", "n19", "n27"];
    const spread = (pos: Map<string, XY>) => {
      const pts = members.map((id) => pos.get(id)!);
      const c = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
      return pts.reduce((s, p) => s + dist(p, c), 0);
    };
    const without = forceLayout(MANY, MANY_EDGES, new Map());
    const withMagnet = forceLayout(MANY, MANY_EDGES, new Map([["g1", members]]));
    expect(spread(withMagnet)).toBeLessThan(spread(without));
    // 3명 미만 그룹은 자석이 없다 — 좌표가 자석 없는 배치와 같다
    const small = forceLayout(MANY, MANY_EDGES, new Map([["g2", ["n03", "n11"]]]));
    expect(small).toEqual(without);
  });

  it("빈 입력 안전", () => {
    expect(forceLayout([], [], new Map()).size).toBe(0);
    const one = forceLayout([node("solo")], [edge("solo", "ghost"), edge("solo", "solo")], new Map([["g", ["ghost"]]]));
    expect(one.size).toBe(1);
    const p = one.get("solo")!;
    expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/entity-map/force-layout.test.ts`
Expected: FAIL — `Failed to resolve import "@/entity-map/force-layout"`.

- [ ] **Step 3: 최소 구현**

`src/entity-map/force-layout.ts`:

```ts
/**
 * 관계(힘) 배치(스펙 §3 "관계" · E2·E8) — 순수(DB·네트워크·난수 0), 같은 입력 같은 좌표.
 *
 * 초기 = 편수 desc(동률 slug) 황금각 나선(큰 노드가 안쪽 — src/app/institutions/movement-layout.ts와 같은 발상, 코드는 별개).
 * FORCE_ITER회 고정 반복, 회차마다 힘을 모아 한 번에 옮기되 이동 폭 상한 FORCE_STEP_MAX를 선형으로 식힌다.
 * 힘: ① 척력 전 쌍 FORCE_REPULSE/d²(쌍당 FORCE_REPULSE_MAX 상한) ② 스프링 FORCE_SPRING·norm·(d − FORCE_L0) —
 * shown 여부와 무관하게 **후보 엣지 전부**(숨은 선도 위치에는 기여) ③ 중심 중력 FORCE_GRAVITY(약하게)
 * ④ groups(멤버 ≥ HULL_MIN_MEMBERS)의 무게중심 자석 FORCE_MAGNET — 저자 렌즈 껍질 재료. 마지막에 상자 클램프.
 * 고립 노드는 척력만 받아 바깥으로 밀린다 — 범례 주의문 "위치의 중심은 중요도가 아닙니다"의 이유.
 * nodes의 hullGroup은 build가 groups를 만드는 재료이고, 이 함수는 groups만 본다(자석 대상 = groups 한 벌).
 */
import {
  FORCE_GRAVITY, FORCE_ITER, FORCE_L0, FORCE_MAGNET, FORCE_REPULSE, FORCE_REPULSE_MAX, FORCE_SPRING,
  FORCE_STEP_MAX, HULL_MIN_MEMBERS, MAP_H, MAP_PAD, MAP_W,
} from "./vocab";
import { cmpStr } from "./edges";
import type { EntityEdge, EntityNode, XY } from "./types";

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

export function forceLayout(
  nodes: Pick<EntityNode, "id" | "slug" | "papers" | "hullGroup">[],
  edges: Pick<EntityEdge, "source" | "target" | "norm">[],
  groups: Map<string, string[]>,
): Map<string, XY> {
  const order = [...nodes].sort((a, b) => b.papers - a.papers || cmpStr(a.slug, b.slug));
  const n = order.length;
  if (n === 0) return new Map();
  const cx = MAP_W / 2, cy = MAP_H / 2;
  const spread = Math.min(MAP_W, MAP_H) / 2 - MAP_PAD;
  const x = order.map((_, i) => cx + spread * Math.sqrt((i + 0.5) / n) * Math.cos(i * GOLDEN));
  const y = order.map((_, i) => cy + spread * Math.sqrt((i + 0.5) / n) * Math.sin(i * GOLDEN));
  const index = new Map(order.map((node, i) => [node.id, i]));

  const springs = edges
    .filter((e) => e.source !== e.target && index.has(e.source) && index.has(e.target) && e.norm > 0)
    .map((e) => ({ a: index.get(e.source)!, b: index.get(e.target)!, k: FORCE_SPRING * e.norm }))
    .sort((p, q) => p.a - q.a || p.b - q.b);
  const magnets = [...groups.entries()]
    .sort((p, q) => cmpStr(p[0], q[0]))
    .map(([, ids]) => [...new Set(ids)].filter((id) => index.has(id)).map((id) => index.get(id)!).sort((p, q) => p - q))
    .filter((members) => members.length >= HULL_MIN_MEMBERS);

  const fx = new Float64Array(n), fy = new Float64Array(n);
  for (let it = 0; it < FORCE_ITER; it++) {
    fx.fill(0);
    fy.fill(0);
    // ① 척력(전 쌍)
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let dx = x[j] - x[i], dy = y[j] - y[i];
        let d2 = dx * dx + dy * dy;
        if (d2 < 1e-6) { dx = (j - i) * 0.01; dy = 0.01; d2 = dx * dx + dy * dy; } // 겹침 탈출도 결정론
        const d = Math.sqrt(d2);
        const f = Math.min(FORCE_REPULSE / d2, FORCE_REPULSE_MAX);
        fx[i] -= (dx / d) * f; fy[i] -= (dy / d) * f;
        fx[j] += (dx / d) * f; fy[j] += (dy / d) * f;
      }
    }
    // ② 스프링(후보 엣지 전부, norm 가중)
    for (const s of springs) {
      const dx = x[s.b] - x[s.a], dy = y[s.b] - y[s.a];
      const d = Math.max(1e-3, Math.hypot(dx, dy));
      const f = s.k * (d - FORCE_L0);
      fx[s.a] += (dx / d) * f; fy[s.a] += (dy / d) * f;
      fx[s.b] -= (dx / d) * f; fy[s.b] -= (dy / d) * f;
    }
    // ③ 중심 중력
    for (let i = 0; i < n; i++) {
      fx[i] += (cx - x[i]) * FORCE_GRAVITY;
      fy[i] += (cy - y[i]) * FORCE_GRAVITY;
    }
    // ④ 그룹 무게중심 자석
    for (const members of magnets) {
      let mx = 0, my = 0;
      for (const i of members) { mx += x[i]; my += y[i]; }
      mx /= members.length; my /= members.length;
      for (const i of members) {
        fx[i] += (mx - x[i]) * FORCE_MAGNET;
        fy[i] += (my - y[i]) * FORCE_MAGNET;
      }
    }
    // 이동 — 폭 상한을 선형 냉각 · 상자 클램프
    const cap = FORCE_STEP_MAX * (1 - it / FORCE_ITER);
    for (let i = 0; i < n; i++) {
      const len = Math.hypot(fx[i], fy[i]);
      const scale = len > cap ? cap / len : 1;
      x[i] = Math.min(MAP_W - MAP_PAD, Math.max(MAP_PAD, x[i] + fx[i] * scale));
      y[i] = Math.min(MAP_H - MAP_PAD, Math.max(MAP_PAD, y[i] + fy[i] * scale));
    }
  }

  const round = (v: number) => Math.round(v * 100) / 100;
  return new Map(order.map((node, i) => [node.id, { x: round(x[i]), y: round(y[i]) }]));
}
```

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run tests/entity-map/`
Expected: PASS — 24 tests / 4 files(edges 10 · time-layout 6 · hull 3 · force-layout 5).

Run: `npx tsc --noEmit`
Expected: 0 오류(`.next/types` 2줄은 무시).

- [ ] **Step 5: 커밋**

```bash
printf '%s\n' \
  'feat(entity-map): 결정론 힘 배치 — 황금각 나선·선형 냉각·그룹 자석' \
  '' \
  '난수 0 · 고정 300회 · 이동 폭 상한을 선형으로 식힌다. 척력 1/d²(상한) · 스프링 norm·(d − L0)은' \
  'shown과 무관하게 후보 엣지 전부 · 약한 중심 중력 · 멤버 3명 이상 그룹의 무게중심 자석 · 상자 클램프.' \
  '고립 노드는 척력만 받아 바깥으로 간다(범례 주의문 "위치의 중심은 중요도가 아닙니다").' \
  '' \
  'Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>' \
  > .superpowers/sdd/2026-09-24-plan-entity-map/cm-T3.txt
git add src/entity-map/force-layout.ts tests/entity-map/force-layout.test.ts
git commit -F .superpowers/sdd/2026-09-24-plan-entity-map/cm-T3.txt
```

---

# 엔티티 지도 플랜 초안 — Task 4 · 5 · 6

> 골격 정정·가정(조립 시 코디네이터 확인):
> - 골격 정정: `papers` 표에 slug 컬럼이 없다. 그래서 논문 slug는 id로 둔다(`/papers/[id]` 관례). `BuildInput.papers[].slug`와 `EntityMap.papers[].slug`에는 id가 들어간다.
> - 골격 정정: 스펙 §2 build 한 줄에는 "문턱 → … → 접기" 순서로 적혀 있다. 이 초안은 골격과 코디네이터 지시대로 **접기 → 문턱** 순서를 쓴다. 이유: 접힌 상위의 합산 편수로 문턱을 재야 E4의 "상위 기관 기본 접힘"이 뜻을 가진다. 자식 1편은 상위에 합쳐진 뒤에 문턱을 잰다.
> - 골격 정정: 스펙 §5는 라우트 테스트 파일명을 `tests/api/entity-map.test.ts`로 적는다. 이 초안은 골격 이름 `tests/api/entity-map-route.test.ts`를 쓴다.
> - 가정(Task 1 계약): `normalize`·`selectShown`은 받은 엣지 **전부**를 돌려주고 `norm`·`shown` 값만 세운다. build는 둘을 **종류별로** 부른다(인용 따로, 공저 따로). 이동은 `moveEdges`가 준 `norm = 1`·`shown = true`를 그대로 쓴다. 종류가 다르면 가중치 척도가 다르다. 한 번에 정규화하면 공저가 인용의 기대값을 흔든다.
> - 가정(Task 1 계약): `XY = { x: number; y: number }`.
> - 판정 반영(검사관): 분모는 `PaperMembers.allCount`(숫자)다. 기관 렌즈 = 접은 뒤 중복 제거한 그 논문의 기관 수, 저자 렌즈 = `authorCountOf.get(paperId) ?? 멤버십 저자 수`. 자리표시 id 패딩은 없다. citationEdges·coauthorEdges(`allCount`)·fractional(`Σ 1/allCount`)이 같은 k를 쓴다.
> - 3차 판정 반영(검사관): 이동 입력 `papers: (string | null)[]`. 로더는 `source === "current"` 이동(도착이 현재 소속)에 근거 한 줄 `papers: [null]`을 싣는다. build는 null을 그대로 통과시키고 논문 사전·`rangeStats`는 null을 논문으로 세지 않는다(연도 없음 — 전체 범위일 때만 센다).
> - 2차 판정 반영(검사관): 이동 입력에 `authorName`을 싣고(Task 4 `BuildInput.moves` · Task 5 로더 — `institutionMovements`가 준다) 이동 근거는 `{ paper, authorSlug, authorName }`이다. "그 외"는 `others.list`(전체, 편수 desc → 이름 asc, slug 포함)이고 `OTHERS_SAMPLE`은 없다.
> - 판정 반영(검사관): `EntityMap.papers[id]`에 `anchorIdx: number | null`(`anchors` 위치 인덱스, null = 잔여)을 싣는다(Task 4). `rangeStats`는 `shareByNode`(범위 안 논문만으로 다시 센 앵커 비율, 앵커 있는 논문 0이면 [])도 돌려주고, `dominantOf(share)`를 export한다(Task 6 — Task 7이 범위 색에 쓴다).
> - 추가 상수(파생값, vocab 밖): `TRANSITION_TOTAL = T_EDGE_FADE + T_STAGGER_MAX + T_MOVE + T_EDGE_FADE`(1300ms)를 `entity-map-ui.ts`에서 export한다. 선 페이드인은 최대 지연이 끝난 뒤 한 번에 시작한다(선 알파는 노드와 무관한 전역 값).
> - 추가: 라우트는 `lens`가 없어도 400 `{ error: "lens" }`를 낸다. `collapse`가 "0"/"1"이 아니면 400 `{ error: "collapse" }`, `min`이 1~9999 정수가 아니면 400 `{ error: "min" }`를 낸다.
> - 추가: `rangeStats`는 연도 없는 논문을 범위가 전체(`[years.min, years.max]` 이상)일 때만 센다.

---

### Task 4: build — 문턱·접기·통계·엣지·배치 조립

**Files:**
- Create: `src/entity-map/build.ts`
- Test: `tests/entity-map/build.test.ts`

**Interfaces:**
- Consumes (Task 1~3 — 골격 시그니처 그대로):
  - `import { citationEdges, coauthorEdges, moveEdges, normalize, selectShown, cmpStr, type PaperMembers } from "./edges"`
  - `import { timeLayout } from "./time-layout"` · `import { forceLayout } from "./force-layout"` · `import { hullPath } from "./hull"`
  - `import { AUTHOR_MIN_PAPERS, HULL_MIN_MEMBERS, INST_MIN_PAPERS } from "./vocab"`
  - `import type { EntityEdge, EntityMap, EntityNode, XY } from "./types"` · `import { nodeRadius } from "@/graph/force-config"`
- Produces:
```ts
export type BuildInput = {
  lens: Lens; collapseParents: boolean; minPapers?: number;
  papers: { id: string; slug: string; title: string; year: number | null; anchorId: string | null }[];
  anchors: { id: string; name: string; hue: string }[];
  entities: { id: string; slug: string; name: string; parentId: string | null; hullGroup: string | null }[];
  memberships: { paperId: string; entityId: string }[];
  authorCountOf?: Map<string, number>;
  cites: { citing: string; cited: string }[];
  moves?: { authorSlug: string; authorName: string; fromId: string; toId: string; year: string | null; papers: (string | null)[] }[];
  hullNames?: Map<string, string>;
};
export function buildEntityMap(input: BuildInput): EntityMap;
```

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/entity-map/build.test.ts`:

```ts
/**
 * buildEntityMap(엔티티 지도 스펙 §2 build · 골격 Task 4). 손으로 짠 작은 입력으로 조립 계약을 핀한다.
 * 다루는 것: 누가 노드가 되나, 접기가 무엇을 합치고 무엇을 지우나, 노드 통계, 동봉물(두 배치·논문 사전·히스토그램), 결정론.
 * 엣지 가중치의 세부(분수 계수·정규화·선택)는 edges.test.ts가 본다. 좌표의 세부는 time-layout·force-layout·hull 테스트가 본다.
 */
import { describe, it, expect } from "vitest";
import { buildEntityMap, type BuildInput } from "@/entity-map/build";
import { AUTHOR_MIN_PAPERS, HULL_MIN_MEMBERS, INST_MIN_PAPERS, MAP_H, MAP_W } from "@/entity-map/vocab";
import { ANCHOR_HUES } from "@/anchors/palette";
import type { EntityMap } from "@/entity-map/types";

type P = BuildInput["papers"][number];
type E = BuildInput["entities"][number];
const paper = (id: string, year: number | null = 2020, anchorId: string | null = null): P => ({ id, slug: id, title: `T-${id}`, year, anchorId });
const ent = (id: string, over: Partial<E> = {}): E => ({ id, slug: id, name: `N-${id}`, parentId: null, hullGroup: null, ...over });
const mem = (paperId: string, ...entityIds: string[]) => entityIds.map((entityId) => ({ paperId, entityId }));
const input = (over: Partial<BuildInput>): BuildInput => ({
  lens: "institution", collapseParents: true, papers: [], anchors: [], entities: [], memberships: [], cites: [], ...over,
});
const node = (m: EntityMap, id: string) => {
  const n = m.nodes.find((x) => x.id === id);
  if (!n) throw new Error(`node ${id} 없음`);
  return n;
};
const ids = (m: EntityMap) => m.nodes.map((n) => n.id);
const pairs = (m: EntityMap, kind: "cite" | "move" | "coauthor") => m.edges.filter((e) => e.kind === kind).map((e) => [e.source, e.target]);

const SMALL = ["c", "d", "x1", "x2", "x3", "x4", "x5"];
/** a 3편 · b 2편 · SMALL 각 1편 · zero 0편 → 기관 문턱 2에서 노드 a·b, 그 외 7(0편은 세지 않는다). */
function thresholdWorld(over: Partial<BuildInput> = {}): BuildInput {
  return input({
    papers: ["p1", "p2", "p3", ...SMALL.map((s) => `q-${s}`)].map((id) => paper(id)),
    entities: [ent("a"), ent("b"), ...SMALL.map((s) => ent(s)), ent("zero")],
    memberships: [...mem("p1", "a", "b"), ...mem("p2", "a", "b"), ...mem("p3", "a"), ...SMALL.flatMap((s) => mem(`q-${s}`, s))],
    ...over,
  });
}

/** g ← gd(자식) · o. 인용 p2→p1(gd→g) · p3→p2(o→gd). 이동 gd→g(x) · o→gd(y). */
function collapseWorld(collapseParents: boolean): BuildInput {
  return input({
    collapseParents,
    papers: ["p1", "p2", "p3", "p4", "p5"].map((id, i) => paper(id, 2019 + i, i % 2 === 0 ? "A0" : "A1")),
    anchors: [{ id: "A0", name: "Zero", hue: ANCHOR_HUES[0] }, { id: "A1", name: "One", hue: ANCHOR_HUES[1] }],
    entities: [ent("g"), ent("gd", { parentId: "g" }), ent("o")],
    memberships: [...mem("p1", "g"), ...mem("p2", "gd"), ...mem("p3", "o"), ...mem("p4", "o"), ...mem("p5", "gd")],
    cites: [{ citing: "p2", cited: "p1" }, { citing: "p3", cited: "p2" }],
    moves: [
      { authorSlug: "x", authorName: "X", fromId: "gd", toId: "g", year: "2019", papers: ["p1"] },
      { authorSlug: "y", authorName: "Y", fromId: "o", toId: "gd", year: "2021", papers: ["p2"] },
    ],
  });
}

describe("buildEntityMap", () => {
  it("문턱과 그 외 — 문턱 이상만 노드(편수 desc → slug asc) · 미달은 count와 전체 목록(편수 desc → 이름 asc, 상한 없음) · 0편 엔티티는 어디에도 없다", () => {
    expect(INST_MIN_PAPERS).toBe(2);
    const m = buildEntityMap(thresholdWorld());
    expect(ids(m)).toEqual(["a", "b"]);
    expect(m.others.count).toBe(SMALL.length);
    expect(m.others.list).toEqual(SMALL.map((s) => ({ name: `N-${s}`, slug: s, papers: 1 }))); // 7개 전부 — 상한 없음
    expect(node(m, "a").papers).toBe(3);
    expect(node(m, "a").paperIds).toEqual(["p1", "p2", "p3"]);
  });

  it("접기 합산·같은 상위끼리 인용 소멸·이동 소멸 — 접으면 자식 편수가 상위로 합쳐지고 gd→g 인용은 selfCites, gd→g 이동은 사라진다", () => {
    const on = buildEntityMap(collapseWorld(true));
    expect(on.collapsed).toBe(true);
    expect(ids(on)).toEqual(["g", "o"]);
    expect(node(on, "g").papers).toBe(3);
    expect(node(on, "g").paperIds).toEqual(["p1", "p2", "p5"]);
    expect(node(on, "g").selfCites).toBe(1);
    expect(on.edges.every((e) => e.source !== e.target)).toBe(true);
    expect(pairs(on, "cite")).toEqual([["o", "g"]]);
    expect(on.edges.find((e) => e.kind === "cite")!.evidence).toEqual([{ citing: "p3", cited: "p2" }]);
    expect(pairs(on, "move")).toEqual([["o", "g"]]);
    expect(on.edges.find((e) => e.kind === "move")!.evidence).toEqual([{ paper: "p2", authorSlug: "y", authorName: "Y" }]);

    const off = buildEntityMap(collapseWorld(false));
    expect(off.collapsed).toBe(false);
    expect(ids(off)).toEqual(["gd", "o"]);          // g는 1편 — 그 외
    expect(off.others).toEqual({ count: 1, list: [{ name: "N-g", slug: "g", papers: 1 }] });
    expect(node(off, "gd").parentId).toBe("g");
    expect(pairs(off, "cite")).toEqual([["o", "gd"]]); // p2→p1은 g가 노드가 아니라 선이 없다
    expect(pairs(off, "move")).toEqual([["o", "gd"]]); // gd→g는 끝점이 노드가 아니라 버린다
  });

  it("hullGroup·hulls(3명 미만 없음) — 저자 렌즈에서 보이는 멤버가 HULL_MIN_MEMBERS 이상인 그룹만 껍질 · 이름은 hullNames · 기관 렌즈는 껍질 없음", () => {
    expect(HULL_MIN_MEMBERS).toBe(3);
    const world = input({
      lens: "author", minPapers: 1,
      papers: [paper("p1"), paper("p2"), paper("p3")],
      entities: [
        ent("a1", { hullGroup: "i1" }), ent("a2", { hullGroup: "i1" }), ent("a3", { hullGroup: "i1" }),
        ent("a4", { hullGroup: "i2" }), ent("a5", { hullGroup: "i2" }), ent("a6"),
      ],
      memberships: [...mem("p1", "a1", "a2", "a3"), ...mem("p2", "a4", "a5"), ...mem("p3", "a1", "a4", "a6")],
      hullNames: new Map([["i1", "Inst One"], ["i2", "Inst Two"]]),
    });
    const m = buildEntityMap(world);
    expect(node(m, "a4").hullGroup).toBe("i2");
    expect(node(m, "a6").hullGroup).toBeNull();
    expect(m.hulls.map((h) => [h.group, h.name, [...h.members].sort()])).toEqual([["i1", "Inst One", ["a1", "a2", "a3"]]]);
    expect(m.hulls[0].path.length).toBeGreaterThanOrEqual(3);
    expect(buildEntityMap({ ...world, lens: "institution" }).hulls).toEqual([]);
  });

  it("median·span·anchorShare·dominant — 짝수 개는 가운데 둘의 평균 · 연도 없음은 null · 잔여만이면 [] · 동률은 앞 position", () => {
    const anchors = [{ id: "A0", name: "Zero", hue: ANCHOR_HUES[0] }, { id: "A1", name: "One", hue: ANCHOR_HUES[1] }];
    const m = buildEntityMap(input({
      anchors,
      papers: [
        paper("p1", 2019, "A0"), paper("p2", 2021, "A1"), paper("p3", 2022, "A1"),
        paper("p4", 2020), paper("p5", 2023),
        paper("p6", null, "A0"), paper("p7", null, "A0"),
        paper("p8", 2020, "A0"), paper("p9", 2020, "A1"),
      ],
      entities: [ent("a"), ent("b"), ent("c"), ent("d")],
      memberships: [
        ...mem("p1", "a"), ...mem("p2", "a"), ...mem("p3", "a"),
        ...mem("p4", "b"), ...mem("p5", "b"),
        ...mem("p6", "c"), ...mem("p7", "c"),
        ...mem("p8", "d"), ...mem("p9", "d"),
      ],
    }));
    const a = node(m, "a");
    expect(a.years).toEqual([2019, 2021, 2022]);
    expect(a.medianYear).toBe(2021);
    expect(a.span).toEqual([2019, 2022]);
    expect(a.anchorShare[0]).toBeCloseTo(1 / 3);
    expect(a.anchorShare[1]).toBeCloseTo(2 / 3);
    expect(a.dominant).toBe(1);
    const b = node(m, "b");
    expect(b.medianYear).toBe(2021.5);
    expect(b.span).toEqual([2020, 2023]);
    expect(b.anchorShare).toEqual([]);
    expect(b.dominant).toBeNull();
    const c = node(m, "c");
    expect([c.medianYear, c.span, c.years]).toEqual([null, null, []]);
    expect(c.anchorShare).toEqual([1, 0]);
    expect(c.dominant).toBe(0);
    expect(node(m, "d").anchorShare).toEqual([0.5, 0.5]);
    expect(node(m, "d").dominant).toBe(0);
    // 논문 사전의 anchorIdx = anchors 위치 인덱스 · 앵커 없음은 null(클라 범위 색 재계산 재료 — E9)
    expect([m.papers.p1.anchorIdx, m.papers.p2.anchorIdx, m.papers.p4.anchorIdx]).toEqual([0, 1, null]);
  });

  it("fractional = Σ 1/allCount — 분모는 논문의 전체 엔티티 수(문턱 미달 포함) · 저자 렌즈는 authorCountOf(공저 가중도 같은 k)", () => {
    const inst = buildEntityMap(input({
      papers: [paper("p1"), paper("p2"), paper("p3")],
      entities: [ent("a"), ent("b"), ent("c")],
      memberships: [...mem("p1", "a", "b", "c"), ...mem("p2", "a"), ...mem("p3", "b")],
    }));
    expect(ids(inst)).toEqual(["a", "b"]);            // c는 1편 — 노드가 아니지만 p1의 몫 1/3을 가져간다
    expect(node(inst, "a").fractional).toBeCloseTo(1 / 3 + 1);
    expect(node(inst, "b").fractional).toBeCloseTo(1 / 3 + 1);

    const auth = buildEntityMap(input({
      lens: "author", minPapers: 1,
      papers: [paper("p1"), paper("p2"), paper("p3")],
      entities: [ent("x"), ent("y")],
      memberships: [...mem("p1", "x", "y"), ...mem("p2", "x", "y"), ...mem("p3", "x")],
      authorCountOf: new Map([["p1", 4], ["p2", 2]]),  // p1은 저자 4명 중 둘만 멤버십으로 왔다 · p3은 없으면 멤버십 수
    }));
    expect(node(auth, "x").fractional).toBeCloseTo(1 / 4 + 1 / 2 + 1);
    expect(node(auth, "y").fractional).toBeCloseTo(1 / 4 + 1 / 2);
    const co = auth.edges.filter((e) => e.kind === "coauthor");
    expect(co).toHaveLength(1);
    expect([co[0].source, co[0].target].sort()).toEqual(["x", "y"]);
    expect(co[0].weight).toBeCloseTo(1 / 3 + 1);      // p1: 1/(4−1) · p2: 1/(2−1)
    expect(co[0].count).toBe(2);
  });

  it("두 배치 동봉·papers 사전·histogram — 좌표는 노드마다 상자 안 · 사전은 노드 논문과 근거 논문만 · 히스토그램·범위는 전체 논문", () => {
    const base = thresholdWorld();
    const m = buildEntityMap({ ...base, papers: [...base.papers, paper("p9", 2015), paper("p10", null)] });
    for (const kind of ["time", "force"] as const) {
      expect(Object.keys(m.layouts[kind]).sort()).toEqual(ids(m).slice().sort());
      for (const p of Object.values(m.layouts[kind])) {
        expect(p.x).toBeGreaterThanOrEqual(0); expect(p.x).toBeLessThanOrEqual(MAP_W);
        expect(p.y).toBeGreaterThanOrEqual(0); expect(p.y).toBeLessThanOrEqual(MAP_H);
      }
    }
    expect(m.papers.p1).toEqual({ title: "T-p1", year: 2020, slug: "p1", anchorIdx: null });
    expect(Object.keys(m.papers).sort()).toEqual(["p1", "p2", "p3"]);   // q-*·p9·p10은 노드도 근거도 아니다
    expect(m.years).toEqual({ min: 2015, max: 2020, histogram: { 2015: 1, 2020: 3 + SMALL.length } });
    expect(m.anchors).toEqual([]);
    expect(m.lens).toBe("institution");
  });

  it("minPapers 덮어쓰기 — 넘기면 렌즈 기본 문턱 대신 쓴다 · 저자 렌즈 기본은 AUTHOR_MIN_PAPERS", () => {
    expect(ids(buildEntityMap(thresholdWorld({ minPapers: 1 })))).toEqual(["a", "b", ...SMALL]);
    expect(ids(buildEntityMap(thresholdWorld({ minPapers: 3 })))).toEqual(["a"]);
    expect(AUTHOR_MIN_PAPERS).toBe(3);
    const author = buildEntityMap(thresholdWorld({ lens: "author" }));
    expect(ids(author)).toEqual(["a"]);
    expect(author.nodes[0].kind).toBe("author");
  });

  it("빈 입력 안전 — 노드·엣지·껍질 0 · 연도 범위 0~0", () => {
    const m = buildEntityMap(input({}));
    expect(m).toMatchObject({ nodes: [], edges: [], hulls: [], others: { count: 0, list: [] }, years: { min: 0, max: 0, histogram: {} }, papers: {} });
    expect(m.layouts).toEqual({ time: {}, force: {} });
  });

  it("결정론(두 번 같은 결과·입력 순서를 뒤집어도 같은 결과)", () => {
    const w = collapseWorld(true);
    const once = JSON.stringify(buildEntityMap(w));
    expect(JSON.stringify(buildEntityMap(w))).toBe(once);
    const reversed: BuildInput = {
      ...w,
      papers: [...w.papers].reverse(), entities: [...w.entities].reverse(), memberships: [...w.memberships].reverse(),
      cites: [...w.cites].reverse(), moves: [...(w.moves ?? [])].reverse(),
    };
    expect(JSON.stringify(buildEntityMap(reversed))).toBe(once);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/entity-map/build.test.ts`
Expected: FAIL — `Failed to resolve import "@/entity-map/build"`(파일 없음).

- [ ] **Step 3: 최소 구현**

`src/entity-map/build.ts`:

```ts
/**
 * 엔티티 지도 조립(엔티티 지도 스펙 §2 build · §3 · 골격 Task 4). **순수 함수**라 DB·네트워크·Math.random을 쓰지 않는다.
 * 호출자는 load.ts이고 요청당 1회 부른다.
 *
 * 순서(골격 Task 4):
 * 접기 → 엔티티별 논문 집합 → 문턱 → "그 외" → 노드 통계 → memberOf → 엣지(인용 + 공저|이동) → 정규화 → 표시 선택
 * → 두 배치·껍질 → 연도 → 논문 사전.
 * 노드 통계 중 selfCites·inLoad·outLoad만 인용 엣지 계산 뒤에 채운다(값의 원천이 citationEdges다).
 *
 * 규칙:
 * - 접기는 문턱보다 먼저다. 상위(parentId)가 entities에 있으면 상위로 치환하고, 없으면 자기 자신이다. 깊이 ≤ 2라 한 단계면 된다.
 *   이동은 같은 규칙으로 from·to를 치환한다. 둘이 같아지면 이동이 아니다(movement.ts collapseToParent와 같은 뜻).
 * - 분모 allCount는 문턱과 무관하다. 기관 렌즈에서는 접은 뒤 중복 제거한 그 논문의 기관 수이고,
 *   저자 렌즈에서는 authorCountOf.get(paperId) ?? 멤버십 저자 수다.
 *   그래서 인용 분수 계수·공저 1/(k−1)·fractional(Σ 1/allCount)이 같은 k를 쓴다.
 * - 정규화와 표시 선택은 종류별로 따로 한다(인용 한 벌, 공저 한 벌). 종류가 다르면 가중치 척도가 다르다.
 *   이동은 moveEdges의 norm 1·shown true를 그대로 쓴다. 끝점이 노드가 아닌 이동은 버린다(엣지는 노드끼리만).
 * - 껍질은 저자 렌즈에만 있다. 관계(force) 좌표 위에 그리고, 보이는 멤버가 HULL_MIN_MEMBERS 이상인 hullGroup만 만든다.
 *   힘 배치의 자석도 같은 그룹만 받는다.
 * - 연도 범위·히스토그램은 input.papers 전체 기준이다(노드 밖 논문 포함). 연도가 하나도 없으면 0~0이다.
 * - 논문 사전은 노드 paperIds와 엣지 근거 논문의 합집합이다(클라 슬라이더 재계산·카드 목록 재료).
 *   anchorIdx = 그 논문 1순위 앵커의 anchors 위치 인덱스(null = 잔여) — 클라가 범위 안 논문만으로 색을 다시 센다(E9).
 * - 결정론: 노드는 편수 desc → slug asc → id asc 순이다. 논문 목록은 연도 asc(null 뒤) → id 순이다.
 *   인용·공저·이동 입력과 최종 엣지는 id 코드유닛 순으로 정렬한다.
 */
import { nodeRadius } from "@/graph/force-config";
import { citationEdges, coauthorEdges, cmpStr, moveEdges, normalize, selectShown, type PaperMembers } from "./edges";
import { forceLayout } from "./force-layout";
import { hullPath } from "./hull";
import { timeLayout } from "./time-layout";
import type { EntityEdge, EntityMap, EntityNode, Lens, XY } from "./types";
import { AUTHOR_MIN_PAPERS, HULL_MIN_MEMBERS, INST_MIN_PAPERS } from "./vocab";

export type BuildInput = {
  lens: Lens; collapseParents: boolean; minPapers?: number;                    // minPapers 없으면 렌즈 기본(INST/AUTHOR_MIN_PAPERS)
  papers: { id: string; slug: string; title: string; year: number | null; anchorId: string | null }[];
  anchors: { id: string; name: string; hue: string }[];                           // position 순
  entities: { id: string; slug: string; name: string; parentId: string | null; hullGroup: string | null }[]; // 흡수 기관 제외
  memberships: { paperId: string; entityId: string }[];                            // paper_institutions 또는 paper_authors
  authorCountOf?: Map<string, number>;                                            // 저자 렌즈: 논문별 전체 저자 수
  cites: { citing: string; cited: string }[];                                     // load·auto/approved
  moves?: { authorSlug: string; authorName: string; fromId: string; toId: string; year: string | null; papers: (string | null)[] }[]; // 기관 렌즈
  hullNames?: Map<string, string>;                                                // 저자 렌즈: 기관 id → 이름
};

function addTo(map: Map<string, Set<string>>, key: string, value: string): void {
  let s = map.get(key);
  if (!s) { s = new Set(); map.set(key, s); }
  s.add(value);
}

/** 정렬된 연도 배열의 중앙값. 짝수 개면 가운데 둘의 평균이고, 비었으면 null이다. */
function median(sorted: number[]): number | null {
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** 배치 결과에서 노드 좌표를 꺼낸다. 배치 모듈은 받은 노드 전부에 좌표를 줘야 하므로, 없으면 계약 위반으로 크게 실패시킨다. */
function pick(pos: Map<string, XY>, id: string, what: string): XY {
  const p = pos.get(id);
  if (!p) throw new Error(`${what} 배치에 노드 ${id}가 없다`);
  return p;
}

export function buildEntityMap(input: BuildInput): EntityMap {
  const { lens } = input;
  const minPapers = input.minPapers ?? (lens === "institution" ? INST_MIN_PAPERS : AUTHOR_MIN_PAPERS);
  const paperById = new Map(input.papers.map((p) => [p.id, p] as const));
  const entityById = new Map(input.entities.map((e) => [e.id, e] as const));

  // ① 접기 — 상위가 목록에 있으면 상위로, 없으면 자기 자신(흡수 기관은 load가 이미 뺐다)
  const top = (id: string): string => {
    if (!input.collapseParents) return id;
    const parent = entityById.get(id)?.parentId;
    return parent != null && entityById.has(parent) ? parent : id;
  };

  // ② 엔티티별 논문 집합(중복 제거)과 그 역(논문별 엔티티)
  const papersOf = new Map<string, Set<string>>();
  const entitiesOf = new Map<string, Set<string>>();
  for (const m of input.memberships) {
    if (!paperById.has(m.paperId) || !entityById.has(m.entityId)) continue;
    const e = top(m.entityId);
    addTo(papersOf, e, m.paperId);
    addTo(entitiesOf, m.paperId, e);
  }

  // ③ 문턱 · ④ 그 외 — 편수 desc → slug asc → id asc
  const ranked = [...papersOf.entries()]
    .map(([id, set]) => ({ id, n: set.size, slug: entityById.get(id)!.slug }))
    .sort((a, b) => b.n - a.n || cmpStr(a.slug, b.slug) || cmpStr(a.id, b.id));
  const kept = ranked.filter((r) => r.n >= minPapers);
  const rest = ranked.filter((r) => r.n < minPapers);
  const nodeSet = new Set(kept.map((r) => r.id));
  const others = {
    count: rest.length,
    list: rest
      .map((r) => ({ name: entityById.get(r.id)!.name, slug: entityById.get(r.id)!.slug, papers: r.n }))
      .sort((a, b) => b.papers - a.papers || cmpStr(a.name, b.name) || cmpStr(a.slug, b.slug)), // 전부(상한 없음) — 편수 desc → 이름 asc
  };

  // 분모 k(문턱 무관) — 기관: 접은 뒤 중복 제거한 기관 수 · 저자: authorCountOf ?? 멤버십 수
  const denomOf = (paperId: string): number => {
    const k = entitiesOf.get(paperId)?.size ?? 0;
    return lens === "author" ? input.authorCountOf?.get(paperId) ?? k : k;
  };

  // ⑤ 노드 통계(selfCites·inLoad·outLoad는 ⑦ 뒤에 채운다)
  const byYearThenId = (a: string, b: string): number => {
    const ya = paperById.get(a)!.year;
    const yb = paperById.get(b)!.year;
    if (ya !== yb) {
      if (ya == null) return 1;
      if (yb == null) return -1;
      return ya - yb;
    }
    return cmpStr(a, b);
  };
  const anchorIdx = new Map(input.anchors.map((a, i) => [a.id, i] as const));
  const baseNodes = kept.map(({ id }) => {
    const e = entityById.get(id)!;
    const paperIds = [...papersOf.get(id)!].sort(byYearThenId);
    const years = paperIds.flatMap((p) => {
      const y = paperById.get(p)!.year;
      return y == null ? [] : [y];
    }).sort((a, b) => a - b);
    let fractional = 0;
    for (const p of paperIds) fractional += 1 / Math.max(1, denomOf(p));
    const counts = input.anchors.map(() => 0);
    let anchored = 0;
    for (const p of paperIds) {
      const aid = paperById.get(p)!.anchorId;
      const k = aid == null ? undefined : anchorIdx.get(aid);
      if (k === undefined) continue;
      counts[k]++;
      anchored++;
    }
    const anchorShare = anchored === 0 ? [] : counts.map((c) => c / anchored);
    let dominant: number | null = null;
    for (let i = 0; i < anchorShare.length; i++) if (dominant === null || anchorShare[i] > anchorShare[dominant]) dominant = i;
    return {
      id, kind: lens, slug: e.slug, name: e.name,
      papers: paperIds.length, fractional, paperIds, years,
      medianYear: median(years),
      span: years.length === 0 ? null : ([years[0], years[years.length - 1]] as [number, number]),
      anchorShare, dominant,
      parentId: e.parentId, hullGroup: e.hullGroup,
    };
  });

  // ⑥ memberOf — allCount = 분모 k(문턱 무관) · nodes = 접은 뒤 엔티티 중 노드
  const memberOf = new Map<string, PaperMembers>();
  for (const pid of [...entitiesOf.keys()].sort(cmpStr)) {
    const nodes = [...entitiesOf.get(pid)!].sort(cmpStr).filter((id) => nodeSet.has(id));
    memberOf.set(pid, { allCount: denomOf(pid), nodes });
  }

  // ⑦ 엣지 — 인용(양쪽 논문이 재료일 때만, 중복 제거·정렬) + 공저(저자) | 이동(기관)
  const citeByKey = new Map<string, { citing: string; cited: string }>();
  for (const c of input.cites) {
    if (!memberOf.has(c.citing) || !memberOf.has(c.cited)) continue;
    citeByKey.set(`${c.citing}>${c.cited}`, { citing: c.citing, cited: c.cited });
  }
  const cites = [...citeByKey.values()].sort((a, b) => cmpStr(a.citing, b.citing) || cmpStr(a.cited, b.cited));
  const cite = citationEdges(cites, memberOf);

  // ⑧ 정규화 · ⑨ 표시 선택 — 종류별
  const citeEdges = selectShown(normalize(cite.edges), kept.length);
  let otherEdges: EntityEdge[];
  if (lens === "author") {
    const co = coauthorEdges([...memberOf.entries()].map(([paperId, m]) => ({ paperId, allCount: m.allCount, nodeAuthorIds: m.nodes })));
    otherEdges = selectShown(normalize(co), kept.length);
  } else {
    const moves = (input.moves ?? [])
      .map((m) => ({ authorSlug: m.authorSlug, authorName: m.authorName, fromId: top(m.fromId), toId: top(m.toId), year: m.year, papers: m.papers }))
      .filter((m) => m.fromId !== m.toId && nodeSet.has(m.fromId) && nodeSet.has(m.toId))
      .sort((a, b) => cmpStr(a.fromId, b.fromId) || cmpStr(a.toId, b.toId) || cmpStr(a.authorSlug, b.authorSlug) || cmpStr(a.year ?? "", b.year ?? ""))
      .map((m) => ({ authorSlug: m.authorSlug, authorName: m.authorName, fromId: m.fromId, toId: m.toId, papers: m.papers.filter((p) => p === null || paperById.has(p)) }));
    otherEdges = moveEdges(moves);
  }
  const edges = [...citeEdges, ...otherEdges]
    .sort((a, b) => cmpStr(a.kind, b.kind) || cmpStr(a.source, b.source) || cmpStr(a.target, b.target));

  const nodes: EntityNode[] = baseNodes.map((n) => ({
    ...n,
    selfCites: cite.selfCites.get(n.id) ?? 0,
    inLoad: cite.inLoad.get(n.id) ?? 0,
    outLoad: cite.outLoad.get(n.id) ?? 0,
  }));
  const nodeById = new Map(nodes.map((n) => [n.id, n] as const));

  // ⑪ 연도(전체 논문 기준) — 배치의 시간축이 이 범위로 고정된다
  const allYears = input.papers.flatMap((p) => (p.year == null ? [] : [p.year]));
  const histogram: Record<number, number> = {};
  for (const y of allYears) histogram[y] = (histogram[y] ?? 0) + 1;
  const years = allYears.length === 0
    ? { min: 0, max: 0, histogram }
    : { min: allYears.reduce((a, b) => Math.min(a, b)), max: allYears.reduce((a, b) => Math.max(a, b)), histogram };

  // ⑩ 두 배치·껍질 — 자석 그룹 = 저자 렌즈의 hullGroup 중 보이는 멤버 ≥ HULL_MIN_MEMBERS
  const grouped = new Map<string, string[]>();
  if (lens === "author") {
    for (const n of nodes) {
      if (n.hullGroup == null) continue;
      const arr = grouped.get(n.hullGroup) ?? [];
      arr.push(n.id);
      grouped.set(n.hullGroup, arr);
    }
  }
  const groups = new Map(
    [...grouped.entries()]
      .filter(([, members]) => members.length >= HULL_MIN_MEMBERS)
      .sort((a, b) => b[1].length - a[1].length || cmpStr(a[0], b[0])),
  );
  const timePos = timeLayout(nodes, { min: years.min, max: years.max }, input.anchors.length);
  const forcePos = forceLayout(nodes, edges, groups);
  const hulls = [...groups.entries()].map(([group, members]) => ({
    group,
    name: input.hullNames?.get(group) ?? group,
    members,
    path: hullPath(members.map((id) => {
      const p = pick(forcePos, id, "force");
      return { x: p.x, y: p.y, r: nodeRadius(nodeById.get(id)!.papers) };
    })),
  }));

  // ⑫ 논문 사전 — 노드 논문 ∪ 근거 논문
  const used = new Set<string>();
  for (const n of nodes) for (const p of n.paperIds) used.add(p);
  for (const e of edges) {
    for (const ev of e.evidence) {
      if ("citing" in ev) { used.add(ev.citing); used.add(ev.cited); }
      else if (ev.paper != null) used.add(ev.paper); // 이동 근거 null = 현재 소속(논문 없음)
    }
  }
  const papers: EntityMap["papers"] = {};
  for (const id of [...used].sort(cmpStr)) {
    const p = paperById.get(id);
    if (p) papers[id] = { title: p.title, year: p.year, slug: p.slug, anchorIdx: p.anchorId == null ? null : anchorIdx.get(p.anchorId) ?? null };
  }

  return {
    lens,
    collapsed: input.collapseParents,
    nodes,
    edges,
    others,
    years,
    anchors: input.anchors,
    papers,
    layouts: {
      time: Object.fromEntries(nodes.map((n) => [n.id, pick(timePos, n.id, "time")])),
      force: Object.fromEntries(nodes.map((n) => [n.id, pick(forcePos, n.id, "force")])),
    },
    hulls,
  };
}
```

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run tests/entity-map/build.test.ts tests/entity-map/edges.test.ts tests/entity-map/time-layout.test.ts tests/entity-map/force-layout.test.ts tests/entity-map/hull.test.ts`
Expected: PASS(build 9건 + Task 1~3 스위트 그대로 초록).

Run: `npx tsc --noEmit`
Expected: `.next/types` 2줄 외 오류 0.

- [ ] **Step 5: 커밋**

```bash
printf '%s\n' \
  "feat(entity-map): build — 문턱·접기·통계·엣지·배치 조립" \
  "" \
  "접기를 문턱보다 먼저 한다. 상위의 합산 편수로 문턱을 재야 '상위 기관 기본 접힘'이 뜻을 가진다." \
  "분모 allCount는 문턱과 무관하다(기관 = 접은 뒤 기관 수 · 저자 = authorCountOf). 인용·공저·fractional이 같은 k를 쓴다." \
  "정규화·표시 선택은 종류별(인용·공저)로 하고, 이동은 전부 표시한다. 끝점이 노드가 아닌 이동은 버린다." \
  "껍질은 저자 렌즈·관계 좌표·멤버 3명 이상만. 논문 사전 = 노드 논문 ∪ 근거 논문(+ anchorIdx). 노드 순서 편수 desc → slug asc." \
  "" \
  "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>" \
  > .superpowers/sdd/2026-09-24-plan-entity-map/cm-T4.txt
git add src/entity-map/build.ts tests/entity-map/build.test.ts
git commit -F .superpowers/sdd/2026-09-24-plan-entity-map/cm-T4.txt
```

---

### Task 5: load · API — DB 읽기와 `GET /api/graph/entity`

**Files:**
- Create: `src/entity-map/load.ts`
- Create: `src/app/api/graph/entity/route.ts`
- Test: `tests/entity-map/load.test.ts`
- Test: `tests/api/entity-map-route.test.ts`

**Interfaces:**
- Consumes: `buildEntityMap`·`BuildInput`(Task 4) · `cmpStr`(Task 1) · `Lens`·`EntityMap`(Task 1) · `loadPaperAnchors`·`paperAnchorOf`(`src/anchors/load.ts`) · `institutionMovements`(`src/institutions/movement.ts`) · `aliasKey`·`loadAliasMap`·`loadInstitutionsById`·`resolveMerged`·`InstitutionRow`(`src/institutions/rebuild.ts`)
- Produces:
```ts
export function yearOf(publicationDate: string | null): number | null;
export async function loadEntityMap(db: Db, lens: Lens, opts: { collapseParents: boolean; minPapers?: number }): Promise<EntityMap>;
// route.ts
export const dynamic = "force-dynamic";
export async function GET(req: Request): Promise<Response>; // ?lens=institution|author&collapse=0|1&min=N
```

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/entity-map/load.test.ts`:

```ts
/**
 * loadEntityMap(엔티티 지도 스펙 §5 · 골격 Task 5). PGlite 실DB 픽스처로 두 렌즈의 형상을 본다.
 * 픽스처:
 * - 기관 3(DeepMind의 상위 Google) · 저자 5
 * - ready 논문 4 + processing 1(제외)
 * - load 인용 2(auto·approved) + nominal 1·pending 1·processing 인용 1(모두 제외)
 * - 이동 재료(paper_authors.affiliation·current_affiliation) · 앵커 2(anchors 표 + 임베딩 — tests/anchors/load.test.ts 관례)
 * 기관 링크는 rebuildPaperInstitutions로 만든다. 그 링크의 유일한 원천이므로 손으로 심지 않는다.
 *
 * 저자 소속(affiliation):
 *   P1(2020) alice·bob·carol @Google
 *   P2(2021) alice@Google · bob@DeepMind · carol@Google · dan@OpenAI
 *   P3(2022) alice@OpenAI · bob@DeepMind · carol@Google · eve@OpenAI
 *   P4(2023) dan@OpenAI · eve@OpenAI · carol@Google
 *   PX(2019, processing) alice@Google
 * 이동: alice Google→OpenAI(2022) · bob Google→DeepMind(2021) · eve OpenAI→Google(current)
 */
import { describe, it, expect } from "vitest";
import { anchors, citations, embeddings, methods, paperMethods, papers, paperTasks, tasks } from "@/db/schema";
import { embedModelName } from "@/embeddings/model";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import { ANCHOR_HUES } from "@/anchors/palette";
import { loadEntityMap, yearOf } from "@/entity-map/load";
import type { EntityMap } from "@/entity-map/types";
import { createTestDb } from "../helpers/db";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "../institutions/fixture";

async function world() {
  const db = await createTestDb();
  const g = await seedInstitution(db, "google", { name: "Google" });
  const d = await seedInstitution(db, "deepmind", { name: "DeepMind", parentId: g });
  const o = await seedInstitution(db, "openai", { name: "OpenAI" });
  await seedAlias(db, "Google", g); await seedAlias(db, "DeepMind", d); await seedAlias(db, "OpenAI", o);
  const alice = await seedAuthorRow(db, "alice", { currentAffiliation: "OpenAI" });
  const bob = await seedAuthorRow(db, "bob", { currentAffiliation: "DeepMind" });
  const carol = await seedAuthorRow(db, "carol", { currentAffiliation: "Google" });
  const dan = await seedAuthorRow(db, "dan");
  const eve = await seedAuthorRow(db, "eve", { currentAffiliation: "Google" });
  const p1 = await seedPaper(db, { title: "P1", date: "2020-03-01" });
  const p2 = await seedPaper(db, { title: "P2", date: "2021-03-01" });
  const p3 = await seedPaper(db, { title: "P3", date: "2022-03-01" });
  const p4 = await seedPaper(db, { title: "P4", date: "2023-03-01" });
  const [{ id: px }] = await db.insert(papers).values({ title: "PX", status: "processing", publicationDate: "2019-01-01" }).returning({ id: papers.id });
  await linkAuthor(db, p1, alice, 0, "Google"); await linkAuthor(db, p1, bob, 1, "Google"); await linkAuthor(db, p1, carol, 2, "Google");
  await linkAuthor(db, p2, alice, 0, "Google"); await linkAuthor(db, p2, bob, 1, "DeepMind");
  await linkAuthor(db, p2, carol, 2, "Google"); await linkAuthor(db, p2, dan, 3, "OpenAI");
  await linkAuthor(db, p3, alice, 0, "OpenAI"); await linkAuthor(db, p3, bob, 1, "DeepMind");
  await linkAuthor(db, p3, carol, 2, "Google"); await linkAuthor(db, p3, eve, 3, "OpenAI");
  await linkAuthor(db, p4, dan, 0, "OpenAI"); await linkAuthor(db, p4, eve, 1, "OpenAI"); await linkAuthor(db, p4, carol, 2, "Google");
  await linkAuthor(db, px, alice, 0, "Google");
  await rebuildPaperInstitutions(db);
  await db.insert(citations).values([
    { citingId: p3, citedId: p1, tier: "load", origin: "local", status: "auto" },
    { citingId: p4, citedId: p2, tier: "load", origin: "local", status: "approved" },
    { citingId: p2, citedId: p1, tier: "nominal", origin: "local", status: "auto" },   // nominal — 제외
    { citingId: p4, citedId: p1, tier: "load", origin: "local", status: "pending" },   // 판정 전 — 제외
    { citingId: px, citedId: p1, tier: "load", origin: "local", status: "auto" },      // ready 아님 — 제외
  ]);
  // 앵커 2 — P1·P2 → Alpha(position 0), P3·P4 → Beta(position 1). 모델 이름은 로더와 같아야 한다(R12).
  const model = embedModelName();
  await db.insert(embeddings).values([
    { paperId: p1, model, vector: [1, 0, 0] }, { paperId: p2, model, vector: [1, 0, 0] },
    { paperId: p3, model, vector: [0, 1, 0] }, { paperId: p4, model, vector: [0, 1, 0] },
  ]);
  const [alpha] = await db.insert(methods).values({ slug: "alpha", name: "Alpha" }).returning();
  const [beta] = await db.insert(tasks).values({ slug: "beta", name: "Beta" }).returning();
  await db.insert(paperMethods).values({ paperId: p1, methodId: alpha.id });
  await db.insert(paperTasks).values({ paperId: p3, taskId: beta.id });
  const [a0] = await db.insert(anchors).values({ kind: "method", entityId: alpha.id, position: 0 }).returning();
  const [a1] = await db.insert(anchors).values({ kind: "task", entityId: beta.id, position: 1 }).returning();
  return { db, g, d, o, alice, bob, carol, dan, eve, p1, p2, p3, p4, px, a0, a1 };
}

const slugs = (m: EntityMap) => m.nodes.map((n) => n.slug);
const bySlug = (m: EntityMap, slug: string) => {
  const n = m.nodes.find((x) => x.slug === slug);
  if (!n) throw new Error(`node ${slug} 없음`);
  return n;
};
/** 엣지를 [kind, sourceSlug, targetSlug]로 — uuid 대신 slug로 읽는다. */
const edgeSlugs = (m: EntityMap, kind: "cite" | "move" | "coauthor") => {
  const slug = new Map(m.nodes.map((n) => [n.id, n.slug]));
  return m.edges.filter((e) => e.kind === kind).map((e) => `${slug.get(e.source)}>${slug.get(e.target)}`).sort();
};

describe("yearOf", () => {
  it("publicationDate 앞 4자리 정수 · 없거나 숫자가 아니면 null", () => {
    expect(yearOf("2021-03-01")).toBe(2021);
    expect(yearOf("2021")).toBe(2021);
    expect(yearOf(null)).toBeNull();
    expect(yearOf("n.d.")).toBeNull();
  });
});

describe("loadEntityMap", () => {
  it("기관 렌즈·접기 — DeepMind가 Google로 합쳐진다 · load(auto·approved) 인용만 근거 · 이동은 접은 뒤 같은 상위면 사라진다", async () => {
    const w = await world();
    const m = await loadEntityMap(w.db, "institution", { collapseParents: true });
    expect(m.lens).toBe("institution");
    expect(m.collapsed).toBe(true);
    expect(slugs(m)).toEqual(["google", "openai"]);
    const g = bySlug(m, "google");
    expect(g.name).toBe("Google");
    expect(g.papers).toBe(4);
    expect(g.fractional).toBeCloseTo(1 + 0.5 + 0.5 + 0.5);   // P1 {G} · P2·P3·P4 {G,O}
    expect(g.medianYear).toBe(2021.5);
    expect(g.span).toEqual([2020, 2023]);
    expect(g.anchorShare).toEqual([0.5, 0.5]);
    expect(g.dominant).toBe(0);
    expect(g.selfCites).toBe(2);                               // P3→P1 · P4→P2 각각 G→G
    const o = bySlug(m, "openai");
    expect(o.anchorShare[0]).toBeCloseTo(1 / 3);
    expect(o.dominant).toBe(1);

    expect(edgeSlugs(m, "cite")).toEqual(["google>openai", "openai>google"]);
    const og = m.edges.find((e) => e.kind === "cite" && e.source === o.id)!;
    expect(og.count).toBe(2);
    expect(og.evidence).toEqual(expect.arrayContaining([{ citing: w.p3, cited: w.p1 }, { citing: w.p4, cited: w.p2 }]));
    const allEvidence = m.edges.filter((e) => e.kind === "cite").flatMap((e) => e.evidence as { citing: string; cited: string }[]);
    expect(allEvidence.some((ev) => ev.citing === w.p2 && ev.cited === w.p1)).toBe(false); // nominal
    expect(allEvidence.some((ev) => ev.citing === w.p4 && ev.cited === w.p1)).toBe(false); // pending
    expect(allEvidence.some((ev) => ev.citing === w.px)).toBe(false);                       // processing

    expect(edgeSlugs(m, "move")).toEqual(["google>openai", "openai>google"]);                // bob G→D는 접혀서 사라짐
    const aliceMove = m.edges.find((e) => e.kind === "move" && e.source === g.id)!;
    expect(aliceMove.evidence).toEqual([{ paper: w.p3, authorSlug: "alice", authorName: "alice" }]); // alice의 OpenAI 논문(픽스처 이름 = slug)
    const eveMove = m.edges.find((e) => e.kind === "move" && e.source === o.id)!;
    expect(eveMove.evidence).toEqual([{ paper: null, authorSlug: "eve", authorName: "eve" }]); // current 꼬리 — 도착 = 현재 소속

    expect(m.anchors).toEqual([
      { id: w.a0.id, name: "Alpha", hue: ANCHOR_HUES[0] },
      { id: w.a1.id, name: "Beta", hue: ANCHOR_HUES[1] },
    ]);
    expect(m.years).toEqual({ min: 2020, max: 2023, histogram: { 2020: 1, 2021: 1, 2022: 1, 2023: 1 } });
    expect(m.papers[w.p1]).toEqual({ title: "P1", year: 2020, slug: w.p1, anchorIdx: 0 });
    expect(m.papers[w.px]).toBeUndefined();
    for (const kind of ["time", "force"] as const) expect(Object.keys(m.layouts[kind]).sort()).toEqual([g.id, o.id].sort());
    expect(m.hulls).toEqual([]);
  });

  it("기관 렌즈·펼침 — DeepMind가 자기 노드(parentId = Google) · bob의 Google→DeepMind 이동이 보인다", async () => {
    const w = await world();
    const m = await loadEntityMap(w.db, "institution", { collapseParents: false });
    expect(m.collapsed).toBe(false);
    expect(slugs(m)).toEqual(["google", "openai", "deepmind"]);   // 4 · 3 · 2
    expect(bySlug(m, "deepmind").parentId).toBe(w.g);
    expect(edgeSlugs(m, "move")).toEqual(["google>deepmind", "google>openai", "openai>google"]);
    const bobMove = m.edges.find((e) => e.kind === "move" && e.target === w.d)!;
    expect((bobMove.evidence as { paper: string }[]).map((x) => x.paper).sort()).toEqual([w.p2, w.p3].sort());
  });

  it("저자 렌즈 — 문턱 3편 · 그 외 dan·eve · hullGroup = current_affiliation을 별칭 원장으로 접은 기관 · 공저 엣지 · 이동 없음", async () => {
    const w = await world();
    const m = await loadEntityMap(w.db, "author", { collapseParents: true });
    expect(m.lens).toBe("author");
    expect(slugs(m)).toEqual(["carol", "alice", "bob"]);           // 4 · 3 · 3(slug asc)
    expect(m.others).toEqual({ count: 2, list: [{ name: "dan", slug: "dan", papers: 2 }, { name: "eve", slug: "eve", papers: 2 }] });
    expect(bySlug(m, "alice").hullGroup).toBe(w.o);
    expect(bySlug(m, "bob").hullGroup).toBe(w.d);
    expect(bySlug(m, "carol").hullGroup).toBe(w.g);
    expect(bySlug(m, "carol").fractional).toBeCloseTo(1 / 3 + 1 / 4 + 1 / 4 + 1 / 3); // 분모 = 논문의 전체 저자 수
    expect(m.edges.some((e) => e.kind === "move")).toBe(false);
    const co = m.edges.filter((e) => e.kind === "coauthor");
    const ab = co.find((e) => [e.source, e.target].sort().join() === [w.alice, w.bob].sort().join())!;
    expect(ab.count).toBe(3);                                        // P1·P2·P3
    expect(m.hulls).toEqual([]);                                     // 그룹마다 보이는 멤버 1명

    const low = await loadEntityMap(w.db, "author", { collapseParents: true, minPapers: 2 });
    expect(slugs(low)).toEqual(["carol", "alice", "bob", "dan", "eve"]);
    expect(bySlug(low, "dan").hullGroup).toBeNull();
    expect(bySlug(low, "eve").hullGroup).toBe(w.g);
  });
});
```

`tests/api/entity-map-route.test.ts`:

```ts
/**
 * GET /api/graph/entity(엔티티 지도 스펙 §5 · 골격 Task 5). 라우트 **실물**을 부른다.
 * 기법(tests/api 관례): 라우트는 `@/db/client` 싱글턴을 쓰므로 vi.mock으로 그 모듈을 PGlite 테스트 DB로 바꾼다.
 * 실 모듈은 import 시점에 DATABASE_URL을 요구한다. mock이 로드 자체를 대체하므로 실DB에 닿지 않는다.
 * 픽스처: Google ← DeepMind(자식). 저자 a가 Google 1편, DeepMind 2편을 쓴다.
 */
import { describe, it, expect, vi } from "vitest";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import type { EntityMap } from "@/entity-map/types";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "../institutions/fixture";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { GET, dynamic } from "@/app/api/graph/entity/route";

let seeded: Promise<void> | null = null;
function seed(): Promise<void> {
  seeded ??= (async () => {
    const db = await dbPromise;
    const g = await seedInstitution(db, "google", { name: "Google" });
    const d = await seedInstitution(db, "deepmind", { name: "DeepMind", parentId: g });
    await seedAlias(db, "Google", g); await seedAlias(db, "DeepMind", d);
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, await seedPaper(db, { title: "P1", date: "2020-01-01" }), a, 0, "Google");
    await linkAuthor(db, await seedPaper(db, { title: "P2", date: "2021-01-01" }), a, 0, "DeepMind");
    await linkAuthor(db, await seedPaper(db, { title: "P3", date: "2022-01-01" }), a, 0, "DeepMind");
    await rebuildPaperInstitutions(db);
  })();
  return seeded;
}

async function call(qs: string): Promise<{ status: number; body: unknown }> {
  await seed();
  const res = await GET(new Request(`http://localhost/api/graph/entity${qs}`));
  return { status: res.status, body: await res.json() };
}
const slugsOf = (body: unknown) => (body as EntityMap).nodes.map((n) => n.slug);

describe("GET /api/graph/entity", () => {
  it("force-dynamic(/api/graph/cluster 관례)", () => {
    expect(dynamic).toBe("force-dynamic");
  });

  it("lens 누락·오타 → 400 { error: \"lens\" }", async () => {
    expect(await call("")).toEqual({ status: 400, body: { error: "lens" } });
    expect(await call("?lens=actor")).toEqual({ status: 400, body: { error: "lens" } });
  });

  it("collapse 기본 1 — DeepMind가 Google로 접혀 Google 3편 한 노드", async () => {
    const r = await call("?lens=institution");
    expect(r.status).toBe(200);
    expect((r.body as EntityMap).collapsed).toBe(true);
    expect(slugsOf(r.body)).toEqual(["google"]);
    expect((r.body as EntityMap).nodes[0].papers).toBe(3);
  });

  it("collapse=0 — 펼치면 Google 1편은 그 외 · min=1이면 둘 다 노드", async () => {
    const off = await call("?lens=institution&collapse=0");
    expect((off.body as EntityMap).collapsed).toBe(false);
    expect(slugsOf(off.body)).toEqual(["deepmind"]);
    expect((off.body as EntityMap).others.count).toBe(1);
    expect(slugsOf((await call("?lens=institution&collapse=0&min=1")).body)).toEqual(["deepmind", "google"]);
  });

  it("collapse·min 형식 오류 → 400", async () => {
    expect(await call("?lens=institution&collapse=yes")).toEqual({ status: 400, body: { error: "collapse" } });
    expect(await call("?lens=institution&min=0")).toEqual({ status: 400, body: { error: "min" } });
    expect(await call("?lens=institution&min=abc")).toEqual({ status: 400, body: { error: "min" } });
  });

  it("lens=author — 저자 a 3편(저자 문턱 3)", async () => {
    const r = await call("?lens=author");
    expect(r.status).toBe(200);
    expect((r.body as EntityMap).lens).toBe("author");
    expect(slugsOf(r.body)).toEqual(["a"]);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/entity-map/load.test.ts tests/api/entity-map-route.test.ts`
Expected: FAIL — `Failed to resolve import "@/entity-map/load"`와 `"@/app/api/graph/entity/route"`(파일 없음).

- [ ] **Step 3: 최소 구현**

`src/entity-map/load.ts`:

```ts
/**
 * 엔티티 지도 로더(엔티티 지도 스펙 §5 · 골격 Task 5). DB 읽기만 하고 계산은 전부 build.ts가 한다.
 * 요청당 1회 부르고 캐시하지 않는다. 앵커·별칭 교체가 즉시 반영돼야 한다(anchors/load.ts 관례).
 *
 * 읽는 것:
 * - papers(status ready)
 * - paper_institutions 또는 paper_authors
 * - citations(tier load · status auto/approved)
 * - institutions(흡수 제외)
 * - authors(current_affiliation)
 * - 별칭 원장(loadAliasMap)
 * - institutionMovements · loadPaperAnchors
 *
 * 규칙:
 * - 논문 연도는 publicationDate 앞 4자리 정수이고, 없거나 숫자가 아니면 null이다.
 * - 논문 slug는 id다. papers에 slug 컬럼이 없고, 링크는 /papers/[id]다.
 * - 흡수 기관(merged_into_id not null)은 엔티티가 아니다. parentId는 resolveMerged로 흡수처까지 따라간다.
 * - 저자 렌즈 hullGroup은 current_affiliation을 별칭 원장으로 접은 기관 id다(loadAliasMap이 흡수처까지 해소한다). 없으면 null이다.
 *   저자 엔티티는 ready 논문 멤버십이 있는 저자만이다(4천 명 전량을 build에 넘기지 않는다).
 * - 이동 근거 papers는 그 저자의 도착 기관 ready 논문 전부다. source "current"(도착 = 현재 소속) 이동은 [null] 한 줄이다(3차 판정).
 *   판정 기준은 paper_authors.affiliation이 별칭 원장으로 도착 기관에 접히는지다(institutionMovements와 같은 첫 소속 규칙).
 *   current 꼬리 이동은 도착 논문이 대개 없어 []이다. 단순함을 위해 이동 연도로 거르지 않는다.
 */
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { authors, citations, paperAuthors, paperInstitutions, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { loadPaperAnchors, paperAnchorOf } from "@/anchors/load";
import { institutionMovements } from "@/institutions/movement";
import { aliasKey, loadAliasMap, loadInstitutionsById, resolveMerged, type InstitutionRow } from "@/institutions/rebuild";
import { buildEntityMap, type BuildInput } from "./build";
import { cmpStr } from "./edges";
import type { EntityMap, Lens } from "./types";

export function yearOf(publicationDate: string | null): number | null {
  const head = publicationDate?.slice(0, 4);
  if (!head || !/^\d{4}$/.test(head)) return null;
  return Number.parseInt(head, 10);
}

type Material = Pick<BuildInput, "entities" | "memberships" | "moves" | "authorCountOf" | "hullNames">;

async function institutionMaterial(db: Db, insts: Map<string, InstitutionRow>, ready: Set<string>): Promise<Material> {
  const mergedInto = new Map([...insts.values()].map((i) => [i.id, i.mergedIntoId] as const));
  const entities = [...insts.values()]
    .filter((i) => i.mergedIntoId == null)
    .map((i) => ({
      id: i.id, slug: i.slug, name: i.name,
      parentId: i.parentId == null ? null : resolveMerged(i.parentId, mergedInto),
      hullGroup: null,
    }))
    .sort((a, b) => cmpStr(a.slug, b.slug));
  const [links, rawMoves, aliasMap, affRows] = await Promise.all([
    db.select({ paperId: paperInstitutions.paperId, entityId: paperInstitutions.institutionId }).from(paperInstitutions),
    institutionMovements(db),
    loadAliasMap(db, insts),
    db.select({ authorId: paperAuthors.authorId, paperId: paperAuthors.paperId, affiliation: paperAuthors.affiliation })
      .from(paperAuthors).where(isNotNull(paperAuthors.affiliation)),
  ]);
  const memberships = links.filter((l) => ready.has(l.paperId));
  // (저자, 기관) → 그 기관 소속으로 쓴 ready 논문 — 이동 근거
  const at = new Map<string, string[]>();
  for (const r of affRows) {
    if (!ready.has(r.paperId)) continue;
    const inst = aliasMap.get(aliasKey(r.affiliation!));
    if (!inst) continue;
    const key = `${r.authorId}|${inst}`;
    at.set(key, [...(at.get(key) ?? []), r.paperId]);
  }
  const moves = rawMoves.map((m) => ({
    authorSlug: m.authorSlug, authorName: m.authorName, fromId: m.fromId, toId: m.toId, year: m.year,
    // current 꼬리(도착 = 현재 소속)는 서재 논문이 없다 — 근거 한 줄 null(3차 판정). paper 도착은 그 기관 소속 논문들.
    papers: m.source === "current" ? [null] : [...(at.get(`${m.authorId}|${m.toId}`) ?? [])].sort(cmpStr),
  }));
  return { entities, memberships, moves };
}

async function authorMaterial(db: Db, insts: Map<string, InstitutionRow>, ready: Set<string>): Promise<Material> {
  const [links, authorRows, aliasMap] = await Promise.all([
    db.select({ paperId: paperAuthors.paperId, entityId: paperAuthors.authorId }).from(paperAuthors),
    db.select({ id: authors.id, slug: authors.slug, name: authors.name, currentAffiliation: authors.currentAffiliation }).from(authors),
    loadAliasMap(db, insts),
  ]);
  const memberships = links.filter((l) => ready.has(l.paperId));
  const authorCountOf = new Map<string, number>();
  for (const m of memberships) authorCountOf.set(m.paperId, (authorCountOf.get(m.paperId) ?? 0) + 1);
  const active = new Set(memberships.map((m) => m.entityId));
  const entities = authorRows
    .filter((a) => active.has(a.id))
    .map((a) => ({
      id: a.id, slug: a.slug, name: a.name, parentId: null,
      hullGroup: a.currentAffiliation ? aliasMap.get(aliasKey(a.currentAffiliation)) ?? null : null,
    }))
    .sort((a, b) => cmpStr(a.slug, b.slug));
  const hullNames = new Map([...insts.values()].map((i) => [i.id, i.name] as const));
  return { entities, memberships, authorCountOf, hullNames };
}

export async function loadEntityMap(db: Db, lens: Lens, opts: { collapseParents: boolean; minPapers?: number }): Promise<EntityMap> {
  const [paperRows, view, insts, citeRows] = await Promise.all([
    db.select({ id: papers.id, title: papers.title, publicationDate: papers.publicationDate }).from(papers).where(eq(papers.status, "ready")),
    loadPaperAnchors(db),
    loadInstitutionsById(db),
    db.select({ citing: citations.citingId, cited: citations.citedId }).from(citations)
      .where(and(eq(citations.tier, "load"), inArray(citations.status, ["auto", "approved"]))),
  ]);
  const ready = new Set(paperRows.map((p) => p.id));
  const paperList: BuildInput["papers"] = paperRows
    .map((p) => ({ id: p.id, slug: p.id, title: p.title ?? "", year: yearOf(p.publicationDate), anchorId: paperAnchorOf(view, p.id).anchorId }))
    .sort((a, b) => cmpStr(a.id, b.id));
  const material = lens === "institution" ? await institutionMaterial(db, insts, ready) : await authorMaterial(db, insts, ready);
  return buildEntityMap({
    lens,
    collapseParents: opts.collapseParents,
    minPapers: opts.minPapers,
    papers: paperList,
    anchors: view.anchors.map((a) => ({ id: a.id, name: a.name, hue: a.hue })), // assignAnchors가 position 순으로 준다
    cites: citeRows.filter((c) => ready.has(c.citing) && ready.has(c.cited)),
    ...material,
  });
}
```

`src/app/api/graph/entity/route.ts`:

```ts
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadEntityMap } from "@/entity-map/load";

export const dynamic = "force-dynamic";

/**
 * 엔티티 지도(엔티티 지도 스펙 §5 · 골격 Task 5). 요청은 GET ?lens=institution|author&collapse=0|1&min=N이고 응답은 EntityMap JSON이다.
 * 파라미터:
 * - lens: 필수. 누락·오타면 400 { error: "lens" }.
 * - collapse: 기본 "1"(상위 기관 접힘 — E4). "0"/"1" 외 값이면 400 { error: "collapse" }.
 * - min: 선택. 문턱 덮어쓰기이고 1~9999 정수여야 한다. 아니면 400 { error: "min" }. 없으면 렌즈 기본 문턱이다.
 * 계산은 전부 서버 순수 모듈(build.ts)이 한다. 클라는 보간·그리기·범위 재계산만 한다.
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const lens = q.get("lens");
  if (lens !== "institution" && lens !== "author") return NextResponse.json({ error: "lens" }, { status: 400 });
  const collapse = q.get("collapse") ?? "1";
  if (collapse !== "0" && collapse !== "1") return NextResponse.json({ error: "collapse" }, { status: 400 });
  const minRaw = q.get("min");
  if (minRaw != null && !/^[1-9]\d{0,3}$/.test(minRaw)) return NextResponse.json({ error: "min" }, { status: 400 });
  const map = await loadEntityMap(db, lens, {
    collapseParents: collapse === "1",
    minPapers: minRaw == null ? undefined : Number(minRaw),
  });
  return NextResponse.json(map);
}
```

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run tests/entity-map/load.test.ts tests/api/entity-map-route.test.ts tests/institutions/movement.test.ts tests/anchors/load.test.ts`
Expected: PASS(load 4건 + 라우트 6건 · 기존 movement·anchors load 스위트 그대로).

Run: `npx tsc --noEmit`
Expected: `.next/types` 2줄 외 오류 0.

- [ ] **Step 5: 커밋**

```bash
printf '%s\n' \
  "feat(entity-map): load·GET /api/graph/entity — DB 읽기와 라우트" \
  "" \
  "로더는 ready 논문·기관|저자 링크·load(auto/approved) 인용·흡수 제외 기관·별칭 원장·이동·앵커를 읽기만 하고 buildEntityMap에 넘긴다." \
  "논문 slug = id(papers에 slug 컬럼 없음). 저자 hullGroup = current_affiliation을 별칭 원장으로 접은 기관." \
  "이동 근거 = 그 저자의 도착 기관 ready 논문(첫 소속 규칙 — institutionMovements와 같다)." \
  "라우트: force-dynamic · lens 필수(400 lens) · collapse 기본 1(400 collapse) · min 1~9999(400 min)." \
  "" \
  "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>" \
  > .superpowers/sdd/2026-09-24-plan-entity-map/cm-T5.txt
git add src/entity-map/load.ts src/app/api/graph/entity/route.ts tests/entity-map/load.test.ts tests/api/entity-map-route.test.ts
git commit -F .superpowers/sdd/2026-09-24-plan-entity-map/cm-T5.txt
```

---

### Task 6: entity-map-ui — 순수 클라 헬퍼

**Files:**
- Create: `src/app/graph/entity-map-ui.ts`
- Test: `tests/home/entity-map-ui.test.ts`

**Interfaces:**
- Consumes: `vocab`(`LABEL_GRID_PX`·`LABEL_MIN_R`·`T_EDGE_FADE`·`T_MOVE`·`T_STAGGER`·`T_STAGGER_MAX`·`EDGE_W_MIN`·`EDGE_W_MAX`) · `cmpStr`(`@/entity-map/edges`) · 타입 `EntityEdge`·`EntityMap`·`LayoutKind`·`Lens`·`XY`(`@/entity-map/types`). 셋 다 DB 0이므로 클라 import가 안전하다.
- Produces:
```ts
export type ScreenNode = { id: string; x: number; y: number; r: number; papers: number };
export const TRANSITION_TOTAL: number;   // T_EDGE_FADE + T_STAGGER_MAX + T_MOVE + T_EDGE_FADE
export function labelSet(nodes: ScreenNode[], always: Iterable<string>): Set<string>;
export function transitionAt(elapsedMs: number, order: number, reduced: boolean): { edgeAlpha: number; move: number; done: boolean };
export function easeInOut(t: number): number;
export function taperedQuad(s: XY, t: XY, wStart: number, wEnd: number): [XY, XY, XY, XY];
export function edgeWidth(count: number): number;
export function ringArcs(share: number[]): { idx: number; start: number; end: number }[];
export function hitTest(nodes: ScreenNode[], px: number, py: number): string | null;
export function rangeStats(map: EntityMap, range: [number, number]): { papersByNode: Map<string, number>; countByEdge: Map<string, number>; shareByNode: Map<string, number[]> };
export function dominantOf(share: number[]): number | null; // argmax(동률 앞 index) · [] → null
export function neighborsOf(edges: Pick<EntityEdge, "source" | "target">[], id: string): Set<string>;
export function edgeKey(e: Pick<EntityEdge, "source" | "target" | "kind">): string;
export function entityUrl(lens: Lens, layout: LayoutKind): URLSearchParams;
export function parseEntityUrl(search: string): { lens: Lens; layout: LayoutKind };
export function emptyState(map: EntityMap, inRange: number): string | null;
```

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/home/entity-map-ui.test.ts`:

```ts
/**
 * 엔티티 지도 순수 클라 헬퍼(엔티티 지도 스펙 §4 · 골격 Task 6). canvas·fetch·DOM 없이 규칙만 본다(anchor-ui.test.ts 관례).
 * 다루는 규칙: 라벨 격자(E14) · 전환 타이밍(E15) · 사다리꼴 선(E13) · 비율 링(E11) · 히트 · 연도 범위 재계산(E9) · URL · 빈 상태.
 */
import { describe, it, expect } from "vitest";
import {
  EDGE_W_MAX, EDGE_W_MIN, LABEL_GRID_PX, LABEL_MIN_R, T_EDGE_FADE, T_MOVE, T_STAGGER, T_STAGGER_MAX,
} from "@/entity-map/vocab";
import type { EntityEdge, EntityMap, EntityNode } from "@/entity-map/types";
import {
  TRANSITION_TOTAL, dominantOf, easeInOut, edgeKey, edgeWidth, emptyState, entityUrl, hitTest, labelSet, neighborsOf, parseEntityUrl,
  rangeStats, ringArcs, taperedQuad, transitionAt, type ScreenNode,
} from "@/app/graph/entity-map-ui";

const sn = (id: string, x: number, y: number, r: number, papers: number): ScreenNode => ({ id, x, y, r, papers });
const node = (id: string, paperIds: string[] = []): EntityNode => ({
  id, kind: "institution", slug: id, name: id, papers: paperIds.length, fractional: paperIds.length, paperIds,
  years: [], medianYear: null, span: null, anchorShare: [], dominant: null, parentId: null, hullGroup: null,
  selfCites: 0, inLoad: 0, outLoad: 0,
});
const edge = (kind: EntityEdge["kind"], source: string, target: string, evidence: EntityEdge["evidence"]): EntityEdge => ({
  source, target, kind, count: evidence.length, weight: 1, norm: 1, shown: true, evidence,
});
const mapOf = (over: Partial<EntityMap>): EntityMap => ({
  lens: "institution", collapsed: true, nodes: [], edges: [], others: { count: 0, list: [] },
  years: { min: 2020, max: 2021, histogram: {} }, anchors: [], papers: {}, layouts: { time: {}, force: {} }, hulls: [],
  ...over,
});
/** -0을 0으로 바꾸고 소수 셋째 자리에서 반올림(toEqual은 -0과 0을 가른다). */
const round = (p: { x: number; y: number }) => ({ x: Math.round(p.x * 1000) / 1000 + 0, y: Math.round(p.y * 1000) / 1000 + 0 });

describe("labelSet — 격자 칸당 1개(E14)", () => {
  it("같은 칸이면 편수 큰 것 하나 · 반지름 < LABEL_MIN_R 생략 · 다른 칸은 각자", () => {
    expect(LABEL_GRID_PX).toBe(100);
    expect(LABEL_MIN_R).toBe(6);
    const nodes = [sn("a", 10, 10, 10, 5), sn("b", 50, 50, 10, 3), sn("c", 150, 10, 5, 9), sn("e", 250, 250, 7, 1)];
    expect([...labelSet(nodes, [])].sort()).toEqual(["a", "e"]);
  });

  it("격자 예외 — always(선택·호버·이웃)는 칸이 차도, 반지름이 작아도 붙고 다른 노드의 칸을 뺏지 않는다", () => {
    const nodes = [sn("a", 10, 10, 10, 5), sn("d", 60, 60, 8, 1), sn("c", 150, 10, 5, 9)];
    expect([...labelSet(nodes, ["d", "c"])].sort()).toEqual(["a", "c", "d"]);
    expect([...labelSet(nodes, ["zz"])].sort()).toEqual(["a"]);   // 화면에 없는 id는 무시
  });

  it("동률(편수 같음)은 반지름 큰 쪽 → id asc", () => {
    expect([...labelSet([sn("b", 10, 10, 9, 2), sn("a", 20, 20, 9, 2), sn("c", 30, 30, 12, 2)], [])]).toEqual(["c"]);
    expect([...labelSet([sn("b", 10, 10, 9, 2), sn("a", 20, 20, 9, 2)], [])]).toEqual(["a"]);
  });
});

describe("easeInOut · transitionAt — 200 페이드아웃 → 700 이동 → 200 페이드인(E15)", () => {
  it("easeInOut: 0→0 · 0.5→0.5 · 1→1 · 범위 밖은 자른다 · 앞쪽은 느리다", () => {
    expect(easeInOut(0)).toBe(0);
    expect(easeInOut(0.5)).toBeCloseTo(0.5);
    expect(easeInOut(1)).toBe(1);
    expect(easeInOut(-1)).toBe(0);
    expect(easeInOut(2)).toBe(1);
    expect(easeInOut(0.25)).toBeLessThan(0.25);
    expect(easeInOut(0.75)).toBeGreaterThan(0.75);
  });

  it("상수 핀과 총 길이", () => {
    expect([T_EDGE_FADE, T_MOVE, T_STAGGER, T_STAGGER_MAX]).toEqual([200, 700, 5, 200]);
    expect(TRANSITION_TOTAL).toBe(1300);
  });

  it("선 알파: 0~200 1→0 · 이동 중 0 · 최대 지연 뒤 이동 끝(1100)부터 200 동안 0→1", () => {
    expect(transitionAt(0, 0, false).edgeAlpha).toBe(1);
    expect(transitionAt(100, 0, false).edgeAlpha).toBeCloseTo(0.5);
    expect(transitionAt(200, 0, false).edgeAlpha).toBe(0);
    expect(transitionAt(900, 0, false).edgeAlpha).toBe(0);
    expect(transitionAt(1100, 0, false).edgeAlpha).toBe(0);
    expect(transitionAt(1200, 7, false).edgeAlpha).toBeCloseTo(0.5);   // 선 알파는 order와 무관
    expect(transitionAt(1300, 0, false)).toEqual({ edgeAlpha: 1, move: 1, done: true });
    expect(transitionAt(1299, 0, false).done).toBe(false);
  });

  it("이동: 페이드아웃 뒤 order·T_STAGGER 지연(상한 T_STAGGER_MAX)부터 T_MOVE 동안 ease-in-out", () => {
    expect(transitionAt(200, 0, false).move).toBe(0);
    expect(transitionAt(550, 0, false).move).toBeCloseTo(0.5);
    expect(transitionAt(900, 0, false).move).toBe(1);
    expect(transitionAt(250, 10, false).move).toBe(0);                  // 지연 50
    expect(transitionAt(600, 10, false).move).toBeCloseTo(0.5);
    expect(transitionAt(399, 1000, false).move).toBe(0);               // 지연 상한 200
    expect(transitionAt(1100, 1000, false).move).toBe(1);
  });

  it("reduced-motion이면 경과와 무관하게 즉시 끝", () => {
    expect(transitionAt(0, 0, true)).toEqual({ edgeAlpha: 1, move: 1, done: true });
    expect(transitionAt(0, 500, true)).toEqual({ edgeAlpha: 1, move: 1, done: true });
  });
});

describe("taperedQuad · edgeWidth — 가늘어지는 선(E13)", () => {
  it("출발 폭 wStart, 도착 폭 wEnd인 사다리꼴 네 꼭짓점(s+ → t+ → t− → s−)", () => {
    const q = taperedQuad({ x: 0, y: 0 }, { x: 10, y: 0 }, 4, 2).map(round);
    expect(q).toEqual([{ x: 0, y: 2 }, { x: 10, y: 1 }, { x: 10, y: -1 }, { x: 0, y: -2 }]);
    const v = taperedQuad({ x: 0, y: 0 }, { x: 0, y: 10 }, 2, 0).map(round);
    expect(v).toEqual([{ x: -1, y: 0 }, { x: 0, y: 10 }, { x: 0, y: 10 }, { x: 1, y: 0 }]);
  });

  it("길이 0이면 퇴화(점 넷) — NaN 없음", () => {
    const q = taperedQuad({ x: 3, y: 4 }, { x: 3, y: 4 }, 4, 1);
    expect(q.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
  });

  it("굵기 = EDGE_W_MIN + √count, [EDGE_W_MIN, EDGE_W_MAX]로 자름", () => {
    expect(edgeWidth(0)).toBe(EDGE_W_MIN);
    expect(edgeWidth(4)).toBe(EDGE_W_MIN + 2);
    expect(edgeWidth(10_000)).toBe(EDGE_W_MAX);
    expect(edgeWidth(-3)).toBe(EDGE_W_MIN);
  });
});

describe("ringArcs — 앵커 비율 링(E11)", () => {
  it("각도 합 2π · 0 비율 생략 · 12시 방향에서 시작", () => {
    const arcs = ringArcs([0.5, 0, 0.25, 0.25]);
    expect(arcs.map((a) => a.idx)).toEqual([0, 2, 3]);
    expect(arcs.reduce((s, a) => s + (a.end - a.start), 0)).toBeCloseTo(2 * Math.PI);
    expect(arcs[0].start).toBeCloseTo(-Math.PI / 2);
    expect(arcs[0].end).toBeCloseTo(Math.PI / 2);
    expect(arcs[2].end).toBeCloseTo(1.5 * Math.PI);
  });

  it("합이 1이 아니어도 비율로 나눈다 · 빈 배열·전부 0은 []", () => {
    const arcs = ringArcs([2, 2]);
    expect(arcs[0].end - arcs[0].start).toBeCloseTo(Math.PI);
    expect(ringArcs([])).toEqual([]);
    expect(ringArcs([0, 0])).toEqual([]);
  });
});

describe("hitTest", () => {
  it("가장 위(마지막에 그린) 노드 우선 · 경계 포함 · 빈 곳은 null", () => {
    const nodes = [sn("a", 0, 0, 10, 1), sn("b", 5, 0, 10, 1)];
    expect(hitTest(nodes, 4, 0)).toBe("b");
    expect(hitTest(nodes, -9, 0)).toBe("a");
    expect(hitTest(nodes, -10, 0)).toBe("a");
    expect(hitTest(nodes, 100, 100)).toBeNull();
  });
});

describe("rangeStats — 연도 범위 재계산(E9)", () => {
  const map = mapOf({
    anchors: [{ id: "A0", name: "Zero", hue: "#6f9dff" }, { id: "A1", name: "One", hue: "#5ecb8a" }],
    nodes: [node("n1", ["p1", "p2", "p3"]), node("n2", ["p2"])],
    edges: [
      edge("cite", "n1", "n2", [{ citing: "p2", cited: "p1" }, { citing: "p3", cited: "p1" }]),
      edge("coauthor", "n1", "n2", [{ paper: "p2" }]),
    ],
    papers: {
      p1: { title: "P1", year: 2020, slug: "p1", anchorIdx: 0 },
      p2: { title: "P2", year: 2021, slug: "p2", anchorIdx: 1 },
      p3: { title: "P3", year: null, slug: "p3", anchorIdx: null },
    },
  });

  it("전체 범위 — 연도 없는 논문도 센다", () => {
    const s = rangeStats(map, [2020, 2021]);
    expect(Object.fromEntries(s.papersByNode)).toEqual({ n1: 3, n2: 1 });
    expect(Object.fromEntries(s.countByEdge)).toEqual({ "cite:n1>n2": 2, "coauthor:n1>n2": 1 });
    expect(Object.fromEntries(s.shareByNode)).toEqual({ n1: [0.5, 0.5], n2: [0, 1] }); // 잔여(p3)는 분모에서 빠진다
  });

  it("좁힌 범위 — cite는 인용하는 논문 연도, coauthor·move는 논문 연도 · 연도 없는 논문은 빠진다", () => {
    const a = rangeStats(map, [2020, 2020]);
    expect(Object.fromEntries(a.papersByNode)).toEqual({ n1: 1, n2: 0 });
    expect(Object.fromEntries(a.countByEdge)).toEqual({ "cite:n1>n2": 0, "coauthor:n1>n2": 0 });
    expect(Object.fromEntries(a.shareByNode)).toEqual({ n1: [1, 0], n2: [] }); // 범위 안 논문만으로 색을 다시 센다 · 없으면 []
    const b = rangeStats(map, [2021, 2021]);
    expect(Object.fromEntries(b.papersByNode)).toEqual({ n1: 1, n2: 1 });
    expect(Object.fromEntries(b.countByEdge)).toEqual({ "cite:n1>n2": 1, "coauthor:n1>n2": 1 });
    expect(Object.fromEntries(b.shareByNode)).toEqual({ n1: [0, 1], n2: [0, 1] });
  });

  it("dominantOf — argmax · 동률은 앞 index · [] → null", () => {
    expect(dominantOf([0.25, 0.75])).toBe(1);
    expect(dominantOf([0.5, 0.5])).toBe(0);
    expect(dominantOf([])).toBeNull();
  });
});

describe("neighborsOf · edgeKey", () => {
  it("방향 무관 이웃 집합 · 자기 자신 제외 · 없으면 빈 집합", () => {
    const edges = [{ source: "a", target: "b" }, { source: "c", target: "a" }, { source: "b", target: "c" }];
    expect([...neighborsOf(edges, "a")].sort()).toEqual(["b", "c"]);
    expect(neighborsOf(edges, "d").size).toBe(0);
  });

  it("edgeKey = kind:source>target(같은 쌍의 다른 종류·반대 방향은 다른 키)", () => {
    expect(edgeKey({ kind: "cite", source: "a", target: "b" })).toBe("cite:a>b");
    expect(edgeKey({ kind: "cite", source: "b", target: "a" })).not.toBe("cite:a>b");
    expect(edgeKey({ kind: "move", source: "a", target: "b" })).toBe("move:a>b");
  });
});

describe("entityUrl · parseEntityUrl", () => {
  it("기본값(institution·time)은 생략 · mode=entity는 항상", () => {
    expect(entityUrl("institution", "time").toString()).toBe("mode=entity");
    expect(entityUrl("author", "force").toString()).toBe("mode=entity&lens=author&layout=force");
    expect(entityUrl("institution", "force").toString()).toBe("mode=entity&layout=force");
  });

  it("읽기 — 선행 ? 허용 · 모르는 값·누락은 기본값 · 왕복", () => {
    expect(parseEntityUrl("?mode=entity&lens=author&layout=force")).toEqual({ lens: "author", layout: "force" });
    expect(parseEntityUrl("")).toEqual({ lens: "institution", layout: "time" });
    expect(parseEntityUrl("lens=actor&layout=grid")).toEqual({ lens: "institution", layout: "time" });
    for (const lens of ["institution", "author"] as const) for (const layout of ["time", "force"] as const) {
      expect(parseEntityUrl(entityUrl(lens, layout).toString())).toEqual({ lens, layout });
    }
  });
});

describe("emptyState — 스펙 §4 빈 상태", () => {
  const three = [node("a"), node("b"), node("c")];
  const anchors = [{ id: "A0", name: "Zero", hue: "#6f9dff" }];
  it("노드 < 3 → 문턱 낮추기 안내(렌즈별 단위)", () => {
    expect(emptyState(mapOf({ nodes: [node("a"), node("b")], anchors }), 5)).toContain("문턱");
    expect(emptyState(mapOf({ nodes: [node("a")], anchors }), 5)).toContain("1곳");
    expect(emptyState(mapOf({ lens: "author", nodes: [], anchors }), 5)).toContain("0명");
  });
  it("범위 안 0 → 범위 넓히기 · 앵커 0 → 세로축 안내 · 아니면 null", () => {
    expect(emptyState(mapOf({ nodes: three, anchors }), 0)).toContain("범위");
    expect(emptyState(mapOf({ nodes: three, anchors: [] }), 5)).toContain("앵커");
    expect(emptyState(mapOf({ nodes: three, anchors }), 5)).toBeNull();
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/home/entity-map-ui.test.ts`
Expected: FAIL — `Failed to resolve import "@/app/graph/entity-map-ui"`(파일 없음).

- [ ] **Step 3: 최소 구현**

`src/app/graph/entity-map-ui.ts`:

```ts
/**
 * 엔티티 지도 클라이언트의 순수층(엔티티 지도 스펙 §4 · 골격 Task 6). canvas 컴포넌트(entity-map-client.tsx)·범례·카드가
 * 같은 규칙을 읽는 한 벌이다. DOM·canvas·fetch·시계가 없다(시간은 호출자가 elapsedMs로 넘긴다).
 * 그래서 노드 환경 단위 테스트로 전부 검증한다(anchor-ui.ts 관례).
 * "use client" 파일이 아니다. 클라 컴포넌트가 import하는 평범한 모듈이고, import는 vocab·types·edges.cmpStr뿐이다(셋 다 DB 0).
 *
 * - 라벨(E14): 화면 LABEL_GRID_PX 격자 칸당 편수 최대 1개를 붙인다. 화면 반지름이 LABEL_MIN_R 미만이면 생략한다.
 *   always(선택·호버·이웃)는 격자와 무관하게 항상 붙고, 칸을 차지하지 않는다.
 * - 전환(E15): 선 페이드아웃 T_EDGE_FADE → 노드 이동 T_MOVE → 선 페이드인 T_EDGE_FADE 순이다.
 *   노드 이동은 ease-in-out이고 노드별 지연은 min(order·T_STAGGER, T_STAGGER_MAX)이다.
 *   선 알파는 노드와 무관한 전역 값이다. 그래서 페이드인은 최대 지연 기준으로 모든 노드가 도착한 뒤 한 번에 시작한다.
 *   reduced-motion이면 즉시 끝낸다.
 * - 선(E13): 화살촉 대신 출발 굵고 도착 가는 사다리꼴이다. 굵기는 EDGE_W_MIN + √count를 [EDGE_W_MIN, EDGE_W_MAX]로 자른 값이다.
 * - 링(E11): anchorShare를 12시에서 시계 방향으로 나눈다. 0 비율은 호를 만들지 않는다.
 * - 연도 범위(E9): 범위 안 논문만으로 노드 편수·엣지 근거 수·앵커 비율(papers[id].anchorIdx)을 다시 센다. cite는 인용하는 논문 연도, coauthor·move는 그 논문 연도로 판단한다.
 *   연도 없는 논문은 범위가 전체일 때만 센다(기본 전체 보기에서 숫자가 서버 값과 같게).
 */
import { EDGE_W_MAX, EDGE_W_MIN, LABEL_GRID_PX, LABEL_MIN_R, T_EDGE_FADE, T_MOVE, T_STAGGER, T_STAGGER_MAX } from "@/entity-map/vocab";
import { cmpStr } from "@/entity-map/edges";
import type { EntityEdge, EntityMap, LayoutKind, Lens, XY } from "@/entity-map/types";

export type ScreenNode = { id: string; x: number; y: number; r: number; papers: number }; // 화면 좌표·화면 반지름

/** 전환 전체 길이 — 페이드아웃 + 최대 지연 + 이동 + 페이드인(vocab 값에서 파생). */
export const TRANSITION_TOTAL = T_EDGE_FADE + T_STAGGER_MAX + T_MOVE + T_EDGE_FADE;

export function labelSet(nodes: ScreenNode[], always: Iterable<string>): Set<string> {
  const keep = new Set(always);
  const out = new Set<string>();
  for (const n of nodes) if (keep.has(n.id)) out.add(n.id);
  const taken = new Set<string>();
  const order = [...nodes].sort((a, b) => b.papers - a.papers || b.r - a.r || cmpStr(a.id, b.id));
  for (const n of order) {
    if (out.has(n.id) || n.r < LABEL_MIN_R) continue;
    const cell = `${Math.floor(n.x / LABEL_GRID_PX)}:${Math.floor(n.y / LABEL_GRID_PX)}`;
    if (taken.has(cell)) continue;
    taken.add(cell);
    out.add(n.id);
  }
  return out;
}

/** 3차 ease-in-out. 입력은 [0, 1]로 자른다. */
export function easeInOut(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function transitionAt(elapsedMs: number, order: number, reduced: boolean): { edgeAlpha: number; move: number; done: boolean } {
  if (reduced) return { edgeAlpha: 1, move: 1, done: true };
  const t = Math.max(0, elapsedMs);
  const delay = Math.min(Math.max(0, order) * T_STAGGER, T_STAGGER_MAX);
  const move = easeInOut((t - T_EDGE_FADE - delay) / T_MOVE);
  const fadeInStart = T_EDGE_FADE + T_STAGGER_MAX + T_MOVE;
  const edgeAlpha = t < T_EDGE_FADE
    ? 1 - t / T_EDGE_FADE
    : t < fadeInStart ? 0 : Math.min(1, (t - fadeInStart) / T_EDGE_FADE);
  return { edgeAlpha, move, done: t >= TRANSITION_TOTAL };
}

/** 출발 s(폭 wStart) → 도착 t(폭 wEnd) 사다리꼴 [s+, t+, t−, s−]. 법선은 (−dy, dx)/len이고, 길이 0이면 법선 0(퇴화). */
export function taperedQuad(s: XY, t: XY, wStart: number, wEnd: number): [XY, XY, XY, XY] {
  const dx = t.x - s.x;
  const dy = t.y - s.y;
  const len = Math.hypot(dx, dy);
  const nx = len === 0 ? 0 : -dy / len;
  const ny = len === 0 ? 0 : dx / len;
  const hs = wStart / 2;
  const he = wEnd / 2;
  return [
    { x: s.x + nx * hs, y: s.y + ny * hs },
    { x: t.x + nx * he, y: t.y + ny * he },
    { x: t.x - nx * he, y: t.y - ny * he },
    { x: s.x - nx * hs, y: s.y - ny * hs },
  ];
}

export function edgeWidth(count: number): number {
  return Math.min(EDGE_W_MAX, Math.max(EDGE_W_MIN, EDGE_W_MIN + Math.sqrt(Math.max(0, count))));
}

export function ringArcs(share: number[]): { idx: number; start: number; end: number }[] {
  const total = share.reduce((s, v) => s + (v > 0 ? v : 0), 0);
  if (total <= 0) return [];
  const START = -Math.PI / 2;
  const TAU = 2 * Math.PI;
  const out: { idx: number; start: number; end: number }[] = [];
  let acc = 0;
  share.forEach((v, idx) => {
    if (!(v > 0)) return;
    const start = START + (acc / total) * TAU;
    acc += v;
    out.push({ idx, start, end: START + (acc / total) * TAU });
  });
  return out;
}

/** 그린 순서의 역순으로 찾는다(마지막에 그린 노드가 위에 있다). 경계(거리 = r)는 맞은 것으로 본다. */
export function hitTest(nodes: ScreenNode[], px: number, py: number): string | null {
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    const dx = px - n.x;
    const dy = py - n.y;
    if (dx * dx + dy * dy <= n.r * n.r) return n.id;
  }
  return null;
}

export function rangeStats(
  map: EntityMap, range: [number, number],
): { papersByNode: Map<string, number>; countByEdge: Map<string, number>; shareByNode: Map<string, number[]> } {
  const [lo, hi] = range;
  const full = lo <= map.years.min && hi >= map.years.max;
  const inRange = (paperId: string): boolean => {
    const y = map.papers[paperId]?.year ?? null;
    return y == null ? full : y >= lo && y <= hi;
  };
  const K = map.anchors.length;
  const papersByNode = new Map<string, number>();
  const shareByNode = new Map<string, number[]>();
  for (const n of map.nodes) {
    let c = 0;
    let anchored = 0;
    const counts = new Array<number>(K).fill(0);
    for (const p of n.paperIds) {
      if (!inRange(p)) continue;
      c++;
      const k = map.papers[p]?.anchorIdx ?? null;
      if (k != null && k >= 0 && k < K) {
        counts[k]++;
        anchored++;
      }
    }
    papersByNode.set(n.id, c);
    shareByNode.set(n.id, anchored === 0 ? [] : counts.map((x) => x / anchored)); // build의 anchorShare와 같은 규칙
  }
  const countByEdge = new Map<string, number>();
  for (const e of map.edges) {
    let c = 0;
    for (const ev of e.evidence) {
      const pid = "citing" in ev ? ev.citing : ev.paper;
      if (pid == null ? full : inRange(pid)) c++; // 이동 근거 null(현재 소속)은 연도가 없다 — 전체 범위일 때만
    }
    countByEdge.set(edgeKey(e), c);
  }
  return { papersByNode, countByEdge, shareByNode };
}

/** 앵커 비율의 argmax(동률은 앞 index — build의 dominant와 같은 규칙). 빈 배열은 null(잔여). */
export function dominantOf(share: number[]): number | null {
  let best: number | null = null;
  for (let i = 0; i < share.length; i++) if (best === null || share[i] > share[best]) best = i;
  return best;
}

export function neighborsOf(edges: Pick<EntityEdge, "source" | "target">[], id: string): Set<string> {
  const out = new Set<string>();
  for (const e of edges) {
    if (e.source === id && e.target !== id) out.add(e.target);
    else if (e.target === id && e.source !== id) out.add(e.source);
  }
  return out;
}

export function edgeKey(e: Pick<EntityEdge, "source" | "target" | "kind">): string {
  return `${e.kind}:${e.source}>${e.target}`;
}

/** /graph URL 조각. mode=entity는 항상 넣고, 기본값(institution·time)은 생략한다. */
export function entityUrl(lens: Lens, layout: LayoutKind): URLSearchParams {
  const q = new URLSearchParams({ mode: "entity" });
  if (lens !== "institution") q.set("lens", lens);
  if (layout !== "time") q.set("layout", layout);
  return q;
}

/** location.search(선행 ? 허용)에서 렌즈·배치를 읽는다. 모르는 값이나 누락은 기본값이다. */
export function parseEntityUrl(search: string): { lens: Lens; layout: LayoutKind } {
  const q = new URLSearchParams(search);
  return {
    lens: q.get("lens") === "author" ? "author" : "institution",
    layout: q.get("layout") === "force" ? "force" : "time",
  };
}

const FEW: Record<Lens, (n: number) => string> = {
  institution: (n) => `표시할 기관이 ${n}곳뿐입니다 — 문턱(최소 편수)을 낮춰 보세요`,
  author: (n) => `표시할 저자가 ${n}명뿐입니다 — 문턱(최소 편수)을 낮춰 보세요`,
};

/** 빈 상태 문구(스펙 §4). 우선순위는 노드 < 3 → 범위 안 논문 0 → 앵커 0 순이다. 해당 없으면 null이다. inRange = 범위 안 편수가 1 이상인 노드 수(Task 7이 넘긴다 — 0이면 범위 안내). */
export function emptyState(map: EntityMap, inRange: number): string | null {
  if (map.nodes.length < 3) return FEW[map.lens](map.nodes.length);
  if (inRange === 0) return "선택한 연도 범위에 논문이 없습니다 — 범위를 넓혀 보세요";
  if (map.anchors.length === 0) return "앵커를 지정하면 세로축이 생깁니다";
  return null;
}
```

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run tests/home/entity-map-ui.test.ts`
Expected: PASS(23건 — rangeStats describe에 dominantOf 1건 추가).

Run: `npx tsc --noEmit`
Expected: `.next/types` 2줄 외 오류 0.

- [ ] **Step 5: 커밋**

```bash
printf '%s\n' \
  "feat(entity-map): entity-map-ui — 라벨 격자·전환 타이밍·선·링·히트·범위 재계산 순수 헬퍼" \
  "" \
  "canvas·fetch·DOM 없는 한 벌이라 노드 환경 테스트로 전부 검증한다. import는 vocab·types·edges.cmpStr뿐이다." \
  "라벨: 100px 격자 칸당 편수 최대 1 · 반지름 6 미만 생략 · 선택·호버·이웃은 예외(칸을 차지하지 않는다)." \
  "전환: 선 200 페이드아웃 → 노드 700 ease-in-out(지연 min(order·5, 200)) → 모든 노드 도착 뒤 선 200 페이드인 · reduced 즉시." \
  "범위 재계산: cite는 인용하는 논문 연도, coauthor·move는 논문 연도 · 앵커 비율도 범위 안 논문으로(shareByNode) · 연도 없는 논문은 전체 범위일 때만 센다." \
  "" \
  "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>" \
  > .superpowers/sdd/2026-09-24-plan-entity-map/cm-T6.txt
git add src/app/graph/entity-map-ui.ts tests/home/entity-map-ui.test.ts
git commit -F .superpowers/sdd/2026-09-24-plan-entity-map/cm-T6.txt
```

---

# 초안 — Task 7~10 (엔티티 지도 플랜)

**실행 순서(코디네이터 판정): 1 → 2 → 3 → 4 → 5 → 6 → 8 → 7 → 9 → 10.** 번호는 그대로 두고 Task 8을 Task 7보다 먼저 디스패치한다.

골격 정정: **실행 순서 Task 8 → Task 7.** Task 7(`entity-map-client.tsx`)이 Task 8의 `EntityMapLegend`·`EntityMapCard`·`OthersCard`를 import한다. 두 파일이 쓰는 그리기 상수는 Task 1 vocab에 처음부터 들어 있다(검사관 — Task 8의 vocab 덧붙이기 단계 삭제). 8은 7에 의존하지 않는다.
골격 정정: `EntityMapClient` props의 `onModeExit?` → `modeSegment?: React.ReactNode`. 모드 세그먼트는 graph3-client가 소유하되, 엔티티 모드에서는 엔티티 범례 창 머리에 끼운다(좌상단 창이 둘로 겹치지 않게). `onModeExit`은 쓰는 곳이 없다.
골격 정정: `EntityMapLegend` props에 `notice?: string | null` 추가(빈 상태·로딩·오류 문구 — `emptyState` 결과를 부모가 넘긴다).
골격 정정: 반환 타입 `JSX.Element` → `React.JSX.Element`(React 19 타입에는 전역 `JSX` 네임스페이스가 없다).
골격 정정: **`bundleGroups`는 삭제하지 않는다.** `grep -rn bundleGroups src` 결과 graph3-client 525~535행 `bundles` memo(계보 모드 L0 Area 번들, 2289행에서 그림)가 계속 쓴다. 스펙 §5의 "(다른 소비처 없음 확인)" 전제가 틀렸다. retired-names FORBIDDEN에도 넣지 않고, 대신 `actorPos`를 더한다. `tests/graph/singularity.test.ts`의 `bundleGroups` describe도 그대로 둔다.
판정 반영(스펙 E9 전부 충족): Task 4가 `papers[id].anchorIdx`를 싣고 Task 6 `rangeStats`가 `shareByNode`(범위 안 논문만의 앵커 비율)를 돌려준다. Task 7은 범위가 전체가 아니면 채움·링·활동 막대 색을 `shareByNode`로(`dominantOf`), 전체면 `node.anchorShare`로 그린다. 카드의 앵커 막대도 같은 비율(`share` prop)을 따른다(2차 판정).
3차 판정 반영(검사관): ① 포인터 드래그 중에는 흐림까지 전부 즉시(`dimRange`가 `range`를 바로 따른다), `onRangeEnd()`의 T_SLIDER_FADE 페이드는 드래그가 아닌 변경("전체 연도" 버튼·키보드 화살표)에만 — prop 이름은 그대로 ② 이동 근거 `paper: null`(현재 소속) — 카드 행 "이름 · 현재 소속".
2차 판정 반영(검사관): ① 연도 슬라이더 = 스펙대로 — 범례 `onRange`는 input마다(크기·색·선 즉시), 새 prop `onRangeEnd()`는 pointerup·keyup·"전체 연도" 때(흐림 T_SLIDER_FADE 시작) ② 이동 근거 `{ paper, authorSlug, authorName }` — 카드 행 "이름 · 논문 제목" ③ 그 외 카드 = `others.list` 전체(엔티티 페이지 링크) ④ 카드 앵커 막대 = `share`(범위 안 비율, 섹션 이름 "앵커 분포 · 범위 안") ⑤ Task 9에 `src/app/terms.ts` 주석 정정 단계.
골격 추가 상수(Task 1 vocab에 정의 — 검사관이 Task 8에서 옮김): `EDGE_INK`(= graph3-client.tsx 230행 `paintSpiralEdge` 상시 잉크, 63행 `LEGEND.ambient`의 `"rgba(235,225,200,1)"` 사본) · `EDGE_ALPHA_BASE` · `EDGE_ALPHA_HI` · `EDGE_DASH` · `RING_W` · `SPAN_BAR_ALPHA` · `HULL_ALPHA` · `GRID_ALPHA` · `LABEL_FONT_PX` · `LABEL_MAX_CHARS` · `LABEL_PAD_PX` · `YEAR_LABEL_GAP_PX` · `ZOOM_MIN` · `ZOOM_MAX` · `ZOOM_STEP` · `DRAG_PX` · `MIN_PAPERS_MAX` · `HIST_H`. 색은 `EDGE_INK` 하나뿐이다. 캔버스 글자·격자·선택 링은 기존 CSS 변수(`--text`·`--border`·`--accent-teal`)를 마운트 때 읽어 쓴다.

---

### Task 7: entity-map-client(canvas)

> 선행: Task 2(`yearX`·`poleY`·`hullLabelAnchor`) · Task 6(`entity-map-ui.ts`) · **Task 8**(legend·card). 그리기 상수는 Task 1 vocab에 있다. 이 파일은 렌더 테스트 대상이 아니다. 순수 부분은 Task 6이 검증하고, 여기서는 `tsc`와 코디네이터 브라우저 실측(Step 4)으로 확인한다. 실측은 Task 9에서 /graph에 연결한 뒤에 한다.

**Files:**
- Create: `src/app/graph/entity-map-client.tsx`

**Interfaces:**
- Consumes: `EntityMap`·`EntityEdge`·`Lens`·`LayoutKind`·`XY`(`@/entity-map/types`) · vocab 상수(`@/entity-map/vocab`, Task 1) · `yearX`·`poleY`(`@/entity-map/time-layout`, Task 2 — 배치와 같은 식 한 벌) · `hullLabelAnchor`(`@/entity-map/hull`, Task 2) · `nodeRadius`(`@/graph/force-config`) · `RESIDUAL_ANCHOR`·`RESIDUAL_HUE`(`@/anchors/palette`) · `dominantOf`·`edgeKey`·`edgeWidth`·`emptyState`·`entityUrl`·`hitTest`·`labelSet`·`neighborsOf`·`rangeStats`(`shareByNode` 포함)·`ringArcs`·`taperedQuad`·`transitionAt`·`ScreenNode`(`./entity-map-ui`, Task 6) · `EntityMapLegend`(`./entity-map-legend`) · `EntityMapCard`·`OthersCard`(`./entity-map-card`) · `GET /api/graph/entity?lens=&collapse=&min=`(Task 5)
- Produces: `export function EntityMapClient(p: { initialLens: Lens; initialLayout: LayoutKind; modeSegment?: React.ReactNode }): React.JSX.Element` · `export type EntityMapClientProps`

- [ ] **Step 1: 클라이언트 파일 작성**

`src/app/graph/entity-map-client.tsx`:

```tsx
"use client";

// 엔티티 지도 canvas(엔티티 지도 T7 · 스펙 §4) — 기관|저자가 노드인 지도. 서버(GET /api/graph/entity)가 두 배치·엣지·
// 껍질까지 조립해 보내고, 이 컴포넌트는 보간·그리기·상호작용만 한다. react-force-graph-2d는 쓰지 않는다 — 배치가 이미 있고
// 가늘어지는 선·비율 링·둥근 껍질을 직접 그린다.
//   · 그리기: 상태가 바뀌면 한 프레임, 전환(배치 이동·크로스페이드·호버 페이드·연도 흐림)이 도는 동안만 rAF를 잇는다.
//     유휴 상태에서 60fps로 도는 루프는 두지 않는다(drawRef가 "아직 움직이는 중"을 돌려줄 때만 다음 프레임 예약).
//   · 좌표계: 월드 = MAP_W×MAP_H 상자(서버 배치 그대로) → 화면 맞춤 배율 s0·가운데 정렬 → 사용자 줌·팬 {k, tx, ty}.
//   · 순수 계산(라벨 격자·전환 시각·히트·사다리꼴·링·범위 재계산·이웃·URL)은 entity-map-ui.ts가 하고 테스트한다.
//   · import는 순수 모듈·타입뿐(클라 번들 규율). graph3-client에서는 아무것도 가져오지 않는다(3천 줄 클라 파일).
//   · 색: 앵커 hue(서버가 palette로 준 값)·RESIDUAL_HUE·EDGE_INK(계보 인용 선 잉크 사본)·기존 CSS 변수만. 새 색 없음.
//     연도 범위가 전체가 아니면 채움·링·활동 막대 색을 범위 안 논문의 앵커 비율(rangeStats.shareByNode)로 다시 센다(E9).

import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EntityEdge, EntityMap, LayoutKind, Lens, XY } from "@/entity-map/types";
import {
  AUTHOR_MIN_PAPERS, DIM_NONNEIGHBOR, DIM_OUT_OF_RANGE, DRAG_PX, EDGE_ALPHA_BASE, EDGE_ALPHA_HI, EDGE_DASH, EDGE_INK,
  EDGE_W_MIN, GRID_ALPHA, HULL_ALPHA, INST_MIN_PAPERS, LABEL_FONT_PX, LABEL_MAX_CHARS, LABEL_MIN_R, LABEL_PAD_PX,
  MAP_H, MAP_PAD, MAP_W, RING_W, SPAN_BAR_ALPHA, T_CROSSFADE, T_HOVER, T_SLIDER_FADE, YEAR_LABEL_GAP_PX,
  ZOOM_MAX, ZOOM_MIN, ZOOM_STEP,
} from "@/entity-map/vocab";
import { poleY, yearX } from "@/entity-map/time-layout";
import { hullLabelAnchor } from "@/entity-map/hull";
import { nodeRadius } from "@/graph/force-config";
import { RESIDUAL_ANCHOR, RESIDUAL_HUE } from "@/anchors/palette";
import {
  dominantOf, edgeKey, edgeWidth, emptyState, entityUrl, hitTest, labelSet, neighborsOf, rangeStats, ringArcs, taperedQuad,
  transitionAt, type ScreenNode,
} from "./entity-map-ui";
import { EntityMapLegend } from "./entity-map-legend";
import { EntityMapCard, OthersCard } from "./entity-map-card";

export type EntityMapClientProps = { initialLens: Lens; initialLayout: LayoutKind; modeSegment?: React.ReactNode };

type View = { k: number; tx: number; ty: number };
type LayoutAnim = { start: number; from: Map<string, XY> };      // 배치 토글 2단 전환(from = 시작 순간의 월드 좌표)
type Cross = { prev: EntityMap; layout: LayoutKind; start: number }; // 렌즈·접기·문턱 크로스페이드(옛 지도를 1−p로)
type Fade = { from: number; to: number; t0: number };
type Ink = { text: string; teal: string; border: string };        // 캔버스용 CSS 변수 값(마운트 때 1회 읽기)

type Scene = {
  m: EntityMap;
  layout: LayoutKind;
  pos: Map<string, XY>;                   // 월드 좌표(전환 중이면 보간값)
  chromeAlpha: number;                    // 엣지·격자·활동 막대 알파 — 배치 전환 2단 페이드(이동 중 0)
  settled: boolean;                       // 배치 이동이 끝났나(껍질은 이동 뒤에만 — 스펙 §4)
  toScreen: (p: XY) => XY;
  scale: number;                          // 월드 → 화면 배율(s0·k) — 노드 반지름에 곱한다
  papersOf: (id: string) => number;       // 범위 안 편수(전체 범위면 node.papers)
  edgeCount: (e: EntityEdge) => number;   // 범위 안 근거 수(전체 범위면 e.count)
  shareOf: (id: string) => number[];      // 범위 안 앵커 비율(전체 범위면 node.anchorShare) — 채움·링·활동 막대 색
  rangeAlpha: (id: string) => number;     // 범위 흐림(1 ↔ DIM_OUT_OF_RANGE, T_SLIDER_FADE 보간)
  layers: { cite: boolean; dotted: boolean };
  hull: boolean;
  focus: string | null;                   // 선택 ?? 호버(이웃 강조 기준)
  focusAmt: number;                       // 0~1 — 호버 페이드 진행(선택이면 1)
  neighbors: Set<string>;
  selected: string | null;
  hover: string | null;
  ink: Ink;
  alpha: number;                          // 장면 전체 알파(크로스페이드)
};

const defaultMin = (l: Lens) => (l === "institution" ? INST_MIN_PAPERS : AUTHOR_MIN_PAPERS);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;

function fadeAt(f: Fade, now: number, dur: number, reduced: boolean): number {
  if (reduced || dur <= 0) return f.to;
  return lerp(f.from, f.to, clamp((now - f.t0) / dur, 0, 1));
}

function ellipsize(s: string): string {
  return s.length > LABEL_MAX_CHARS ? `${s.slice(0, LABEL_MAX_CHARS - 1)}…` : s;
}

/** 기존 CSS 변수 값(캔버스는 var()를 못 읽는다). 비면 엣지 잉크로 대신한다(새 색 없음). */
function cssVar(name: string): string {
  if (typeof document === "undefined") return EDGE_INK;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || EDGE_INK;
}

/** 앵커 비율 → 주 앵커 hue(동률 앞 position · [] = 잔여). 범위 재계산 비율과 전체 기간 비율에 같은 규칙. */
function nodeHue(m: EntityMap, share: number[]): string {
  const d = dominantOf(share);
  return d == null ? RESIDUAL_HUE : (m.anchors[d]?.hue ?? RESIDUAL_HUE);
}

/** 월드 좌표 — 배치 전환 중이면 노드별 지연(transitionAt, 정렬 순 T_STAGGER)으로 from → to 보간. */
function worldPositions(
  m: EntityMap, layout: LayoutKind, anim: LayoutAnim | null, now: number, reduced: boolean,
): { pos: Map<string, XY>; edgeAlpha: number; done: boolean } {
  const to = m.layouts[layout];
  const pos = new Map<string, XY>();
  if (!anim) {
    for (const n of m.nodes) {
      const p = to[n.id];
      if (p) pos.set(n.id, p);
    }
    return { pos, edgeAlpha: 1, done: true };
  }
  const el = now - anim.start;
  m.nodes.forEach((n, i) => {
    const p = to[n.id];
    if (!p) return;
    const f = anim.from.get(n.id) ?? p;
    const { move } = transitionAt(el, i, reduced);
    pos.set(n.id, { x: lerp(f.x, p.x, move), y: lerp(f.y, p.y, move) });
  });
  // 엣지 페이드와 종료 판정은 마지막 노드(지연 최대) 기준 — 모든 노드가 도착한 뒤에 선이 다시 나타난다.
  const last = transitionAt(el, Math.max(0, m.nodes.length - 1), reduced);
  return { pos, edgeAlpha: last.edgeAlpha, done: last.done };
}

function fillQuad(ctx: CanvasRenderingContext2D, q: [XY, XY, XY, XY]): void {
  ctx.beginPath();
  ctx.moveTo(q[0].x, q[0].y);
  for (let i = 1; i < 4; i++) ctx.lineTo(q[i].x, q[i].y);
  ctx.closePath();
  ctx.fill();
}

/** 엣지 한 줄(화면 좌표). cite = 사다리꼴(출발 굵고 도착 EDGE_W_MIN, E13) · move = 같은 사다리꼴을 dash 조각으로 잘라 채움
 *  (setLineDash는 채움에 안 먹는다) · coauthor = 균일 점선. */
function drawEdge(ctx: CanvasRenderingContext2D, kind: EntityEdge["kind"], a: XY, b: XY, w: number): void {
  if (kind === "coauthor") {
    ctx.lineWidth = w;
    ctx.setLineDash([EDGE_DASH, EDGE_DASH]);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.setLineDash([]);
    return;
  }
  if (kind === "cite") {
    fillQuad(ctx, taperedQuad(a, b, w, EDGE_W_MIN));
    return;
  }
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  for (let d = 0; d < len; d += 2 * EDGE_DASH) {
    const u0 = d / len;
    const u1 = Math.min(1, (d + EDGE_DASH) / len);
    fillQuad(ctx, taperedQuad(
      { x: lerp(a.x, b.x, u0), y: lerp(a.y, b.y, u0) },
      { x: lerp(a.x, b.x, u1), y: lerp(a.y, b.y, u1) },
      lerp(w, EDGE_W_MIN, u0),
      lerp(w, EDGE_W_MIN, u1),
    ));
  }
}

/** 한 장면을 그리고, 히트 테스트용 화면 노드(그린 순서 = 큰 노드 먼저)를 돌려준다. 순서는 스펙 §4 그대로. */
function drawScene(ctx: CanvasRenderingContext2D, s: Scene): ScreenNode[] {
  const { m, pos, toScreen } = s;
  const setA = (a: number) => { ctx.globalAlpha = clamp(s.alpha * a, 0, 1); };
  const at = (id: string): XY | null => {
    const p = pos.get(id);
    return p ? toScreen(p) : null;
  };
  ctx.save();
  ctx.font = `${LABEL_FONT_PX}px sans-serif`;

  // ① 연도 격자·극점 라벨(시간축). 축은 서재 전체 연도로 고정(슬라이더 무관 — 스펙 §3).
  if (s.layout === "time" && s.chromeAlpha > 0) {
    const { min, max } = m.years;
    const top = toScreen({ x: 0, y: MAP_PAD / 2 }).y;
    const bottom = toScreen({ x: 0, y: MAP_H - MAP_PAD / 2 }).y;
    const pxPerYear = max > min ? ((MAP_W - 2 * MAP_PAD) / (max - min)) * s.scale : Infinity;
    const every = Number.isFinite(pxPerYear) ? Math.max(1, Math.ceil(YEAR_LABEL_GAP_PX / pxPerYear)) : 1;
    ctx.lineWidth = EDGE_W_MIN;
    ctx.strokeStyle = s.ink.border;
    ctx.fillStyle = s.ink.text;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    for (let y = min; y <= max; y++) {
      const x = toScreen({ x: yearX(y, m.years), y: 0 }).x;
      setA(GRID_ALPHA * s.chromeAlpha);
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, bottom);
      ctx.stroke();
      if ((y - min) % every === 0) ctx.fillText(String(y), x, top - LABEL_PAD_PX);
    }
    // 극점 라벨: 앵커 k개를 position 순으로 위→아래(앵커 0이면 없음 — 범례 안내가 대신)
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const k = m.anchors.length;
    m.anchors.forEach((a, i) => {
      const p = toScreen({ x: 0, y: poleY(i, k) });
      ctx.fillStyle = a.hue;
      setA(s.chromeAlpha);
      ctx.fillText(ellipsize(a.name), p.x + LABEL_PAD_PX, p.y);
    });
    if (k > 0) {
      const p = toScreen({ x: 0, y: MAP_H - MAP_PAD / 2 });
      ctx.fillStyle = RESIDUAL_HUE;
      setA(s.chromeAlpha);
      ctx.fillText(RESIDUAL_ANCHOR.name, p.x + LABEL_PAD_PX, p.y);
    }
  }

  // ② 껍질 — 저자 렌즈·관계 배치·토글 켬·이동이 끝난 뒤. 윤곽선만(채움 없음, E8). 서버가 준 둥근 폴리라인을 그대로.
  const hullDrawn = s.hull && s.layout === "force" && s.settled && m.hulls.length > 0;
  if (hullDrawn) {
    ctx.strokeStyle = EDGE_INK;
    ctx.lineWidth = EDGE_W_MIN;
    setA(HULL_ALPHA);
    for (const h of m.hulls) {
      if (h.path.length < 2) continue;
      ctx.beginPath();
      h.path.forEach((p, i) => {
        const q = toScreen(p);
        if (i === 0) ctx.moveTo(q.x, q.y);
        else ctx.lineTo(q.x, q.y);
      });
      ctx.closePath();
      ctx.stroke();
    }
  }

  // ③ 활동 막대(시간축) — 첫~마지막 연도, 한 해면 없음(E12). 노드 색·얇게.
  if (s.layout === "time" && s.chromeAlpha > 0) {
    ctx.lineWidth = RING_W;
    ctx.lineCap = "round";
    for (const n of m.nodes) {
      if (!n.span || n.span[0] === n.span[1]) continue;
      const c = at(n.id);
      if (!c) continue;
      const x0 = toScreen({ x: yearX(n.span[0], m.years), y: 0 }).x;
      const x1 = toScreen({ x: yearX(n.span[1], m.years), y: 0 }).x;
      ctx.strokeStyle = nodeHue(m, s.shareOf(n.id));
      setA(SPAN_BAR_ALPHA * s.chromeAlpha * s.rangeAlpha(n.id));
      ctx.beginPath();
      ctx.moveTo(x0, c.y);
      ctx.lineTo(x1, c.y);
      ctx.stroke();
    }
    ctx.lineCap = "butt";
  }

  // ④⑤ 엣지 — 비강조(shown) 먼저, 강조(초점에 닿는 선 — 숨은 선 포함) 나중. 범위 안 근거 0이면 숨김(스펙 §4 슬라이더).
  const layerOn = (e: EntityEdge) => (e.kind === "cite" ? s.layers.cite : s.layers.dotted);
  const dimOthers = s.focus != null ? lerp(1, DIM_NONNEIGHBOR, s.focusAmt) : 1;
  if (s.chromeAlpha > 0) {
    const hi: EntityEdge[] = [];
    ctx.fillStyle = EDGE_INK;
    ctx.strokeStyle = EDGE_INK;
    for (const e of m.edges) {
      if (!layerOn(e)) continue;
      const n = s.edgeCount(e);
      if (n <= 0) continue;
      if (s.focus != null && (e.source === s.focus || e.target === s.focus)) {
        hi.push(e);
        continue;
      }
      if (!e.shown) continue;
      const a = at(e.source);
      const b = at(e.target);
      if (!a || !b) continue;
      setA(EDGE_ALPHA_BASE * dimOthers * s.chromeAlpha);
      drawEdge(ctx, e.kind, a, b, edgeWidth(n));
    }
    for (const e of hi) {
      const a = at(e.source);
      const b = at(e.target);
      if (!a || !b) continue;
      setA(lerp(e.shown ? EDGE_ALPHA_BASE : 0, EDGE_ALPHA_HI, s.focusAmt) * s.chromeAlpha);
      drawEdge(ctx, e.kind, a, b, edgeWidth(s.edgeCount(e)));
    }
  }

  // ⑥ 노드 — 주 앵커 채움 + 바깥 링(앵커 비율 분할, RGB 혼합 금지 E11). 화면 반지름 < LABEL_MIN_R이거나 범위 밖이면 링 생략.
  //   비율은 s.shareOf — 연도 범위가 좁혀지면 범위 안 논문만으로 다시 센 값(E9), 범위 안 앵커 논문이 없으면 잔여색.
  //   m.nodes 순서(편수 desc)대로 그린다 → 작은 노드가 위. 히트 테스트도 같은 배열(마지막 그린 것 우선).
  const screen: ScreenNode[] = [];
  const alphaOf = new Map<string, number>();
  for (const n of m.nodes) {
    const c = at(n.id);
    if (!c) continue;
    const inR = s.papersOf(n.id);
    const r = nodeRadius(inR > 0 ? inR : n.papers) * s.scale;
    const focusDim = s.focus != null && n.id !== s.focus && !s.neighbors.has(n.id) ? dimOthers : 1;
    const a = s.rangeAlpha(n.id) * focusDim;
    alphaOf.set(n.id, a);
    setA(a);
    const share = s.shareOf(n.id);
    ctx.fillStyle = nodeHue(m, share);
    ctx.beginPath();
    ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
    ctx.fill();
    if (r >= LABEL_MIN_R && inR > 0 && share.length > 0) {
      ctx.lineWidth = RING_W;
      for (const arc of ringArcs(share)) {
        ctx.strokeStyle = m.anchors[arc.idx]?.hue ?? RESIDUAL_HUE;
        ctx.beginPath();
        ctx.arc(c.x, c.y, r + RING_W, arc.start, arc.end);
        ctx.stroke();
      }
    }
    screen.push({ id: n.id, x: c.x, y: c.y, r: r + RING_W, papers: inR });
  }

  // ⑦ 선택 링(청록 — 컨트롤 창 선택 토큰) · 호버 링(글자색, 얇게)
  const ringOf = (id: string | null, color: string, w: number) => {
    if (!id) return;
    const sn = screen.find((x) => x.id === id);
    if (!sn) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    setA(1);
    ctx.beginPath();
    ctx.arc(sn.x, sn.y, sn.r + RING_W, 0, Math.PI * 2);
    ctx.stroke();
  };
  ringOf(s.selected, s.ink.teal, RING_W);
  if (s.hover !== s.selected) ringOf(s.hover, s.ink.text, EDGE_W_MIN);

  // ⑧ 껍질 라벨 — 최상단 점(동률 x 최소) 위에 "기관명 · N명"(E8 상단 고정 라벨)
  if (hullDrawn) {
    ctx.fillStyle = s.ink.text;
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    setA(1);
    for (const h of m.hulls) {
      if (h.path.length === 0) continue;
      const q = toScreen(hullLabelAnchor(h.path)); // Task 2 — 최상단(동률 x 최소)
      ctx.fillText(`${ellipsize(h.name)} · ${h.members.length}명`, q.x, q.y - LABEL_PAD_PX);
    }
  }

  // ⑨ 노드 라벨 — 100px 격자 칸당 편수 최대 1개·반지름 6px 미만 생략, 선택·호버·이웃은 예외(E14). 말줄임, 전체 이름은 카드.
  const always = new Set<string>();
  if (s.selected) always.add(s.selected);
  if (s.hover) always.add(s.hover);
  if (s.focus) for (const id of s.neighbors) always.add(id);
  const shownLabels = labelSet(screen, always);
  const nameOf = new Map(m.nodes.map((n) => [n.id, n.name] as const));
  ctx.fillStyle = s.ink.text;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  for (const sn of screen) {
    if (!shownLabels.has(sn.id)) continue;
    setA(alphaOf.get(sn.id) ?? 1);
    ctx.fillText(ellipsize(nameOf.get(sn.id) ?? sn.id), sn.x + sn.r + LABEL_PAD_PX, sn.y);
  }

  ctx.restore();
  return screen;
}

export function EntityMapClient({ initialLens, initialLayout, modeSegment }: EntityMapClientProps): React.JSX.Element {
  // ── 상태 — 기본값(스펙 §4): 기관 렌즈·시간축·이동/공저 점선 켬·껍질 끔·접기 켬·전체 연도 ──
  const [lens, setLens] = useState<Lens>(initialLens);
  const [layout, setLayout] = useState<LayoutKind>(initialLayout);
  const [collapse, setCollapse] = useState(true);
  const [minPapers, setMinPapers] = useState(() => defaultMin(initialLens));
  const [map, setMap] = useState<EntityMap | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<[number, number] | null>(null); // null = 전체 연도 — 드래그 중 input마다 갱신(크기·색·선 즉시)
  const [dimRange, setDimRange] = useState<[number, number] | null>(null); // 흐림 기준 범위 — 포인터 드래그 중엔 range를 바로 따르고, 버튼·키보드는 onRangeEnd에 확정
  const [layers, setLayers] = useState({ cite: true, dotted: true });
  const [hull, setHull] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [othersOpen, setOthersOpen] = useState(false);
  const [reduced] = useState<boolean>(
    () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
  );

  // ── 프레임 루프가 읽는 ref(매 프레임 setState 금지) ──
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });
  const viewRef = useRef<View>({ k: 1, tx: 0, ty: 0 });
  const animRef = useRef<LayoutAnim | null>(null);
  const crossRef = useRef<Cross | null>(null);
  const hoverFxRef = useRef<{ id: string | null; fade: Fade }>({ id: null, fade: { from: 0, to: 0, t0: 0 } });
  const rangeFxRef = useRef<Map<string, Fade>>(new Map());
  const rangeRef = useRef<[number, number] | null>(null); // 마지막 onRange 값 — onRangeEnd가 dimRange로 확정한다
  const sliderDragRef = useRef(false);  // 범례의 range input을 포인터로 누르고 있는 동안 true(창 pointerup·cancel에 내린다)
  const dimInstantRef = useRef(false);  // 다음 흐림 갱신을 페이드 없이 즉시(포인터 드래그 경로)
  const screenRef = useRef<ScreenNode[]>([]);
  const posRef = useRef<Map<string, XY>>(new Map()); // 마지막 프레임 월드 좌표 — 배치 토글 시 from 스냅샷
  const inkRef = useRef<Ink>({ text: EDGE_INK, teal: EDGE_INK, border: EDGE_INK });
  const mapRef = useRef<EntityMap | null>(null);
  const layoutRef = useRef<LayoutKind>(initialLayout);
  const rafRef = useRef<number | null>(null);
  const drawRef = useRef<(now: number) => boolean>(() => false);
  const dragRef = useRef<{ x: number; y: number; tx: number; ty: number; onNode: boolean; moved: boolean } | null>(null);

  // rAF 한 번 예약 — drawRef가 true(아직 전환 중)를 돌려주는 동안만 이어진다.
  const kick = useCallback(() => {
    if (rafRef.current != null) return;
    const step = (now: number) => {
      rafRef.current = null;
      if (drawRef.current(now)) rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
  }, []);

  // ── 파생: 연도 범위(클램프)·범위 안 편수/근거 수·표시 노드 수. 전체 범위면 rangeStats를 부르지 않는다(연도 없는 논문 포함) ──
  const derived = useMemo(() => {
    if (!map) return null;
    const { min, max } = map.years;
    const lo = clamp(range?.[0] ?? min, min, max);
    const hi = clamp(range?.[1] ?? max, lo, max);
    const full = lo <= min && hi >= max;
    const stats = full ? null : rangeStats(map, [lo, hi]);
    const nodeById = new Map(map.nodes.map((n) => [n.id, n] as const));
    const papersOf = (id: string): number =>
      stats ? (stats.papersByNode.get(id) ?? 0) : (nodeById.get(id)?.papers ?? 0);
    const edgeCount = (e: EntityEdge): number => (stats ? (stats.countByEdge.get(edgeKey(e)) ?? 0) : e.count);
    const shareOf = (id: string): number[] =>
      (stats ? stats.shareByNode.get(id) : undefined) ?? nodeById.get(id)?.anchorShare ?? [];
    const inRangeNodes = map.nodes.filter((n) => papersOf(n.id) > 0).length;
    return { range: [lo, hi] as [number, number], full, nodeById, papersOf, edgeCount, shareOf, inRangeNodes };
  }, [map, range]);

  // ── fetch — 렌즈·접기·문턱이 바뀔 때. 이전 요청은 AbortController로 취소. 새 지도는 옛 지도와 크로스페이드 ──
  useEffect(() => {
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    const q = new URLSearchParams({ lens, collapse: collapse ? "1" : "0", min: String(minPapers) });
    fetch(`/api/graph/entity?${q.toString()}`, { signal: ac.signal })
      .then((r) => (r.ok ? (r.json() as Promise<EntityMap>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((m) => {
        const prev = mapRef.current;
        crossRef.current = prev && !reduced ? { prev, layout: layoutRef.current, start: performance.now() } : null;
        animRef.current = null; // 진행 중이던 배치 이동은 버린다(새 지도는 크로스페이드로 들어온다)
        setMap(m);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (ac.signal.aborted) return;
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      });
    return () => ac.abort();
  }, [lens, collapse, minPapers, reduced]);

  useEffect(() => {
    mapRef.current = map;
    layoutRef.current = layout;
  }, [map, layout]);

  // ── URL: ?mode=entity&lens=&layout=(기본값 생략 — entityUrl). 다른 파라미터는 보존. 언마운트 때 lens·layout 제거 ──
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete("lens");
    url.searchParams.delete("layout");
    entityUrl(lens, layout).forEach((v, k) => url.searchParams.set(k, v));
    window.history.replaceState(null, "", url.toString());
  }, [lens, layout]);
  // 슬라이더 포인터 드래그 종료 — 창 수준에서 내린다(React 핸들러·input의 onPointerUp(onRangeEnd)보다 뒤에 돈다)
  useEffect(() => {
    const up = () => { sliderDragRef.current = false; };
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, []);
  useEffect(() => () => {
    if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    // 다른 모드로 나가면 lens·layout을 지운다. mode 파라미터는 graph3-client의 동기화 effect가 이어서 고친다.
    const url = new URL(window.location.href);
    url.searchParams.delete("lens");
    url.searchParams.delete("layout");
    window.history.replaceState(null, "", url.toString());
  }, []);

  // ── 캔버스 크기(컨테이너 × devicePixelRatio) · CSS 변수 잉크 1회 읽기 ──
  useEffect(() => {
    const wrap = wrapRef.current;
    const cv = canvasRef.current;
    if (!wrap || !cv) return;
    inkRef.current = { text: cssVar("--text"), teal: cssVar("--accent-teal"), border: cssVar("--border") };
    const fit = () => {
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      sizeRef.current = { w, h, dpr };
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      cv.style.width = `${w}px`;
      cv.style.height = `${h}px`;
      kick();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [kick]);

  // ── 휠 줌(커서 중심). React onWheel은 passive라 preventDefault가 안 먹는다 → 직접 등록 ──
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = cv.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const v = viewRef.current;
      const k = clamp(v.k * (e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP), ZOOM_MIN, ZOOM_MAX);
      if (k === v.k) return;
      viewRef.current = { k, tx: px - (px - v.tx) * (k / v.k), ty: py - (py - v.ty) * (k / v.k) };
      kick();
    };
    cv.addEventListener("wheel", onWheel, { passive: false });
    return () => cv.removeEventListener("wheel", onWheel);
  }, [kick]);

  // ── Esc: 선택·그 외 카드 해제(입력칸 포커스 중이면 무시 — graph3-client 관례) ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      if (e.key === "Escape") {
        setSelected(null);
        setOthersOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ── 호버 페이드(T_HOVER). 다른 노드로 바로 옮기면 흐림 정도를 이어받는다(깜빡임 방지) ──
  useEffect(() => {
    const fx = hoverFxRef.current;
    const now = performance.now();
    const cur = fadeAt(fx.fade, now, T_HOVER, reduced);
    if (hover != null) {
      fx.id = hover;
      fx.fade = { from: cur, to: 1, t0: now };
    } else {
      fx.fade = { from: cur, to: 0, t0: now }; // id는 남겨 페이드아웃 동안 같은 이웃을 흐리게 유지
    }
  }, [hover, reduced]);

  // ── 연도 범위 흐림(스펙 §4 · 3차 판정) — 크기·색·선은 range(input마다)로 derived가 즉시 다시 센다.
  //    흐림 목표(범위 안 1 / 밖 DIM_OUT_OF_RANGE)는 dimRange 기준이다. 포인터 드래그 중에는 dimRange가 range를 바로 따르고
  //    페이드 없이 즉시 바뀐다(dimInstantRef). 버튼·키보드 변경은 onRangeEnd에 확정되고 현재 값에서 T_SLIDER_FADE 동안 보간한다.
  useEffect(() => {
    if (!map) return;
    const now = performance.now();
    const rf = rangeFxRef.current;
    const { min, max } = map.years;
    const lo = clamp(dimRange?.[0] ?? min, min, max);
    const hi = clamp(dimRange?.[1] ?? max, lo, max);
    const stats = lo <= min && hi >= max ? null : rangeStats(map, [lo, hi]);
    for (const n of map.nodes) {
      const inR = stats ? (stats.papersByNode.get(n.id) ?? 0) : n.papers;
      const target = inR > 0 ? 1 : DIM_OUT_OF_RANGE;
      const f = rf.get(n.id);
      if (!f || dimInstantRef.current) rf.set(n.id, { from: target, to: target, t0: now });
      else if (f.to !== target) rf.set(n.id, { from: fadeAt(f, now, T_SLIDER_FADE, reduced), to: target, t0: now });
    }
    dimInstantRef.current = false;
  }, [map, dimRange, reduced]);

  // ── 한 프레임 그리기. true = 아직 전환 중(다음 프레임 필요) ──
  const draw = (now: number): boolean => {
    const cv = canvasRef.current;
    const { w, h, dpr } = sizeRef.current;
    if (!cv || w === 0 || h === 0) return false;
    const ctx = cv.getContext("2d");
    if (!ctx) return false;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!map || !derived) return false;
    let animating = false;
    const v = viewRef.current;
    const s0 = Math.min(w / MAP_W, h / MAP_H);
    const ox = (w - MAP_W * s0) / 2;
    const oy = (h - MAP_H * s0) / 2;
    const toScreen = (p: XY): XY => ({ x: v.tx + (ox + p.x * s0) * v.k, y: v.ty + (oy + p.y * s0) * v.k });
    const scale = s0 * v.k;
    const ink = inkRef.current;

    // 크로스페이드(렌즈·접기·문턱 — T_CROSSFADE): 옛 지도를 (1−p)로 먼저, 새 지도를 p로 위에.
    let p = 1;
    const cross = crossRef.current;
    if (cross) {
      p = reduced ? 1 : clamp((now - cross.start) / T_CROSSFADE, 0, 1);
      if (p < 1) {
        animating = true;
        const prevPapers = new Map(cross.prev.nodes.map((n) => [n.id, n.papers] as const));
        const prevShare = new Map(cross.prev.nodes.map((n) => [n.id, n.anchorShare] as const));
        drawScene(ctx, {
          m: cross.prev, layout: cross.layout, pos: worldPositions(cross.prev, cross.layout, null, now, reduced).pos,
          chromeAlpha: 1, settled: true, toScreen, scale,
          papersOf: (id) => prevPapers.get(id) ?? 0, edgeCount: (e) => e.count, shareOf: (id) => prevShare.get(id) ?? [],
          rangeAlpha: () => 1,
          layers, hull, focus: null, focusAmt: 0, neighbors: new Set<string>(), selected: null, hover: null, ink, alpha: 1 - p,
        });
      } else {
        crossRef.current = null;
      }
    }

    // 배치 전환(2단 — 엣지 페이드아웃 → 노드 이동(stagger) → 엣지 페이드인)
    const wp = worldPositions(map, layout, animRef.current, now, reduced);
    if (animRef.current) {
      if (wp.done) animRef.current = null;
      else animating = true;
    }
    posRef.current = wp.pos;

    // 호버 페이드 · 초점(선택이 호버보다 우선 — 선택 중 호버는 링·라벨 보조 강조만)
    const hf = hoverFxRef.current;
    const hAmt = fadeAt(hf.fade, now, T_HOVER, reduced);
    if (hAmt !== hf.fade.to) animating = true;
    const hoverShown = hAmt > 0 ? hf.id : null;
    const focus = selected ?? hoverShown;
    const focusAmt = selected ? 1 : hAmt;
    const neighbors = focus
      ? neighborsOf(
          map.edges.filter((e) => (e.kind === "cite" ? layers.cite : layers.dotted) && derived.edgeCount(e) > 0),
          focus,
        )
      : new Set<string>();

    // 연도 범위 흐림 보간
    const rf = rangeFxRef.current;
    const rangeAlpha = (id: string): number => {
      const f = rf.get(id);
      if (!f) return 1;
      const val = fadeAt(f, now, T_SLIDER_FADE, reduced);
      if (val !== f.to) animating = true;
      return val;
    };

    screenRef.current = drawScene(ctx, {
      m: map, layout, pos: wp.pos, chromeAlpha: wp.edgeAlpha, settled: animRef.current == null, toScreen, scale,
      papersOf: derived.papersOf, edgeCount: derived.edgeCount, shareOf: derived.shareOf, rangeAlpha, layers, hull,
      focus, focusAmt, neighbors, selected, hover, ink, alpha: p,
    });
    return animating;
  };

  // 렌더마다 최신 draw를 걸고 한 프레임 — 상태 변화 = 한 번 그리기(전환 중이면 draw가 스스로 이어 간다).
  //   반드시 마지막 effect(위 ref 갱신 effect들이 먼저 돈다).
  useEffect(() => {
    drawRef.current = draw;
    kick();
  });

  // ── 조작 ──
  const clearFocus = () => {
    setSelected(null);
    setHover(null);
    setOthersOpen(false);
  };
  const onLens = (l: Lens) => {
    if (l === lens) return;
    clearFocus();
    setLens(l);
    setMinPapers(defaultMin(l)); // 문턱은 렌즈 기본값으로(기관 2·저자 3) — 연도 범위·배치는 유지
  };
  const onLayout = (l: LayoutKind) => {
    if (l === layout || animRef.current) return; // 전환 중 재토글 무시(기존 모드 전환 잠금 문법)
    if (map && !reduced) animRef.current = { start: performance.now(), from: new Map(posRef.current) };
    setLayout(l);
  };
  const onCollapse = (on: boolean) => {
    clearFocus();
    setCollapse(on);
  };
  const onMin = (n: number) => {
    clearFocus();
    setMinPapers(n);
  };

  const local = (e: React.PointerEvent<HTMLCanvasElement>): XY => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = local(e);
    const v = viewRef.current;
    dragRef.current = { x: p.x, y: p.y, tx: v.tx, ty: v.ty, onNode: hitTest(screenRef.current, p.x, p.y) != null, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = local(e);
    const d = dragRef.current;
    if (d) {
      if (!d.moved && Math.hypot(p.x - d.x, p.y - d.y) > DRAG_PX) d.moved = true;
      if (d.moved && !d.onNode) {
        viewRef.current = { ...viewRef.current, tx: d.tx + p.x - d.x, ty: d.ty + p.y - d.y }; // 빈 곳 드래그 = 팬
        kick();
      }
      return;
    }
    if (animRef.current) return; // 전환 중 호버 잠금
    const id = hitTest(screenRef.current, p.x, p.y);
    e.currentTarget.style.cursor = id ? "pointer" : "grab";
    if (id !== hover) setHover(id);
  };
  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d || d.moved) return;
    if (animRef.current) return; // 전환 중 클릭 무시
    const p = local(e);
    const id = hitTest(screenRef.current, p.x, p.y);
    setOthersOpen(false);
    setSelected((cur) => (id == null || cur === id ? null : id)); // 빈 곳·재클릭 = 해제
  };
  const onPointerLeave = () => {
    if (!dragRef.current) setHover(null);
  };

  const notice = error
    ? `불러오기 실패 — ${error}`
    : loading
      ? "불러오는 중…"
      : map && derived
        ? emptyState(map, derived.inRangeNodes)
        : null;
  const selectedNode = selected && derived ? (derived.nodeById.get(selected) ?? null) : null;

  return (
    <div ref={wrapRef} style={{ position: "absolute", inset: 0, background: "var(--bg)", overflow: "hidden" }}>
      <canvas
        ref={canvasRef}
        style={{ position: "absolute", left: 0, top: 0, touchAction: "none", cursor: "grab" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerLeave}
      />
      {/* 컨트롤 창 — graph3-client 컨트롤 창과 같은 자리·다크 토큰(사본). 머리 = 모드 세그먼트(부모가 준 JSX). */}
      <div
        onPointerDownCapture={(e) => {
          const t = e.target as HTMLInputElement;
          if (t.tagName === "INPUT" && t.type === "range") sliderDragRef.current = true; // 연도·문턱 슬라이더 포인터 드래그 시작
        }}
        style={{
          position: "absolute", zIndex: 2, top: 8, left: 8,
          background: "rgba(12,16,32,0.92)", color: "#cbd2ea", padding: 10, borderRadius: 8,
          fontSize: 13, lineHeight: 1.8, width: 260, maxWidth: "calc(100vw - 32px)", border: "1px solid #1e2540",
          maxHeight: "calc(100% - 16px)", overflowY: "auto", boxSizing: "border-box",
        }}
      >
        {modeSegment}
        {modeSegment != null && <div style={{ borderTop: "1px solid var(--border)", margin: "8px 0" }} />}
        {map && derived ? (
          <EntityMapLegend
            lens={lens} layout={layout} layers={layers} hull={hull} collapse={collapse} minPapers={minPapers}
            range={derived.range} years={map.years} anchors={map.anchors} others={map.others}
            shown={derived.inRangeNodes} total={map.nodes.length + map.others.count} notice={notice}
            onLens={onLens}
            onLayout={onLayout}
            onLayer={(k, on) => setLayers((cur) => ({ ...cur, [k]: on }))}
            onHull={setHull}
            onCollapse={onCollapse}
            onMin={onMin}
            onRange={(r) => {
              rangeRef.current = r;
              setRange(r); // 즉시 — 크기·색·선
              if (sliderDragRef.current) {
                dimInstantRef.current = true; // 포인터 드래그 — 흐림도 페이드 없이 즉시
                setDimRange(r);
              }
            }}
            onRangeEnd={() => {
              if (!sliderDragRef.current) setDimRange(rangeRef.current); // 버튼·키보드 — 흐림 T_SLIDER_FADE 페이드
            }}
            onOthers={() => {
              setSelected(null);
              setOthersOpen(true);
            }}
          />
        ) : (
          <div style={{ fontSize: 11, lineHeight: 1.4, color: error ? "var(--accent-gold)" : "var(--muted)" }}>{notice}</div>
        )}
      </div>
      {selectedNode && map && derived && (
        <EntityMapCard
          node={selectedNode}
          map={map}
          range={derived.range}
          share={derived.shareOf(selectedNode.id)}
          onSelect={(id) => {
            setOthersOpen(false);
            setSelected(id);
          }}
          onClose={() => setSelected(null)}
          onToggleCollapse={() => onCollapse(!collapse)}
        />
      )}
      {othersOpen && map && <OthersCard others={map.others} lens={map.lens} onClose={() => setOthersOpen(false)} />}
    </div>
  );
}
```

- [ ] **Step 2: 타입 검사**

Run: `npx tsc --noEmit 2>&1 | grep -v "^.next/types"`
Expected: 출력 없음(이미 알려진 `.next/types` 2줄은 grep이 걸러 낸다). Task 8이 먼저 끝났으므로 `./entity-map-legend`·`./entity-map-card`의 TS2307은 나오지 않는다. `entity-map-ui` 시그니처가 골격과 다르면 여기서 드러난다. 그때는 이 파일을 Task 6 실제 export에 맞추고 차이를 보고에 적는다.

- [ ] **Step 3: 결정론·금지 토큰 점검**

Run: `grep -n "localeCompare\|Math.random\|^import.*\(graph3-client\|@/db\|drizzle\|@/entity-map/load\)" src/app/graph/entity-map-client.tsx`
Expected: 출력 없음(주석 속 "graph3-client" 언급은 import 줄이 아니라 걸리지 않는다)

- [ ] **Step 4: 수동 점검 목록(코디네이터 — Task 9 연결 뒤 브라우저 실측, dev 서버는 사용자가 재시작한 상태에서)**

구현자는 이 단계를 실행하지 않는다. 보고에 "수동 점검 대기"라고 적는다. 코디네이터가 /graph에서 확인할 항목:
1. 모드 세그먼트 "기관·저자"를 누르면 → 기관 렌즈·시간축으로 열린다. 노드 약 22개, 연도 세로 격자 + 위쪽 연도 라벨, 왼쪽에 앵커 극점 라벨(앵커 색)과 "잔여", 노드 뒤에 활동 막대가 보인다.
2. 네트워크: `/api/graph/entity?lens=institution&collapse=1&min=2` 1회. 렌즈를 빠르게 두 번 바꾸면 앞 요청이 canceled로 표시된다.
3. 배치 토글(시간축 ↔ 관계): 선이 사라진다(200ms) → 노드가 정렬 순서대로 조금씩 늦게 이동한다(700ms) → 선이 다시 나타난다(200ms). 전환 중 클릭·호버는 무시된다. 끝난 뒤 저자 렌즈에서 껍질을 켜면 윤곽선과 "기관명 · N명" 라벨이 보이고, 이동 중에는 윤곽이 없다.
4. 렌즈·접기·문턱 전환: 300ms 크로스페이드, 선택·호버 해제, 연도 범위·배치 유지. 문턱 슬라이더를 끌면 요청이 연달아 나가도 마지막 응답만 반영된다.
5. 호버: 150ms에 걸쳐 이웃과 그 선이 밝아지고(숨은 선도 잠시 보인다) 나머지는 0.3으로 흐려진다. 클릭하면 청록 선택 링과 우측 카드가 뜨고 강조가 유지된다. 같은 노드 재클릭·빈 곳 클릭·Esc·카드 × 중 무엇으로도 해제된다.
6. 휠 줌은 커서를 중심으로 0.5~8배 사이에서 움직인다. 빈 곳을 드래그하면 팬, 노드 위에서 드래그하면 팬하지 않는다. 드래그 뒤에 떼어도 클릭으로 처리되지 않는다.
7. 연도 슬라이더를 포인터로 끄는 동안 범위 안 근거가 0인 선이 즉시 사라지고, 노드 크기·색(채움·링 — 범위 안 논문의 앵커 비율)·범위 밖 흐림(0.15)과 카드(범위 안 편수·상위 목록·"앵커 분포 · 범위 안" 막대)가 모두 즉시 바뀐다(페이드 없음). "전체 연도" 버튼·키보드 화살표로 바꾸면 흐림이 250ms에 걸쳐 바뀐다. 위치는 그대로다.
8. 라벨은 100px 칸마다 하나씩만 나온다. 줌 인하면 라벨이 늘고, 선택·호버·이웃 라벨은 항상 보인다.
9. DevTools Rendering → `prefers-reduced-motion: reduce` 에뮬레이트 후 새로고침: 배치·크로스페이드·호버·흐림이 모두 즉시 바뀐다.
10. URL: 저자·관계로 바꾸면 `?mode=entity&lens=author&layout=force`가 되고, 새로고침하면 같은 상태로 돌아온다. 계보로 나가면 `lens`·`layout`·`mode`가 모두 사라진다.
11. 유휴 상태 rAF: Performance 탭에서 3초 녹화 — 조작이 없을 때 Animation Frame Fired가 0이어야 한다(전환 직후 1초 안쪽만 있음).
12. 창 크기 변경·브라우저 줌(DPR 2): 캔버스가 컨테이너를 채우고 흐릿하지 않다.
13. 빈 상태: 문턱을 10으로 올려 노드가 3개 미만이 되면 범례 금색 문구가 보인다. 연도 범위에 논문이 없으면 "범위" 안내가 보인다.
14. 기관·저자 → 계보로 돌아오면 계보 지도가 정상이다(회전·점화·줌 동작, 힘 시뮬레이션이 노드를 흔들지 않음 — Task 9 fgReady 처리 확인). 모드 버튼 "기관·저자"가 260px 창에서 두 줄로 접히는지도 본다(접히면 보고만 — 문구는 스펙 결정).

- [ ] **Step 5: 커밋**

```bash
printf '%s\n' \
  "feat(graph): 엔티티 지도 canvas 클라이언트 — 두 배치 전환·크로스페이드·호버/선택·연도 범위·줌/팬" \
  "" \
  "자체 canvas + 전환 중에만 rAF(유휴 루프 없음). 그리기 순서 스펙 §4, 사다리꼴 인용선·점선 이동/공저·앵커 비율 링·" \
  "껍질 윤곽(저자·관계·토글). fetch는 AbortController, URL은 ?mode=entity&lens=&layout= replaceState." \
  "" \
  "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>" \
  > .superpowers/sdd/2026-09-24-plan-entity-map/cm-T7.txt
git add src/app/graph/entity-map-client.tsx
git commit -F .superpowers/sdd/2026-09-24-plan-entity-map/cm-T7.txt
```

---

### Task 8: legend · card

> **Task 7보다 먼저 실행한다**(골격 정정 — Task 7이 이 태스크의 export를 import한다). 선행: Task 1(types·vocab — 그리기 상수 `HIST_H`·`MIN_PAPERS_MAX`·`CARD_TOP` 포함·edges `cmpStr`) · Task 6(`rangeStats`·`edgeKey`·`emptyState`).

**Files:**
- Create: `src/app/graph/entity-map-legend.tsx`
- Create: `src/app/graph/entity-map-card.tsx`
- Test: `tests/home/entity-map-legend-render.test.tsx`
- Test: `tests/home/entity-map-card-render.test.tsx`

**Interfaces:**
- Consumes: `EntityMap`·`EntityNode`·`EntityEdge`·`Lens`·`LayoutKind`(types) · `CARD_TOP`·`HIST_H`·`MIN_PAPERS_MAX`(vocab, Task 1) · `cmpStr`(`@/entity-map/edges`) · `RESIDUAL_ANCHOR`·`RESIDUAL_HUE`(palette) · `CardShell`·`CardHead`·`CardSection`·`CardRow`·`SigChip`·`CARD`·`clamp2`(`./card-shell`) · `rangeStats`·`edgeKey`·`emptyState`(`./entity-map-ui`) · `withFrom`·`currentPathWithQuery`(`@/app/nav-back`)
- Produces:
  - `export function EntityMapLegend(p: EntityMapLegendProps): React.JSX.Element` — 골격 props + `notice?: string | null` + `onRangeEnd(): void`(2차 판정 — 손을 뗄 때)
  - `export function EntityMapCard(p: { node: EntityNode; map: EntityMap; range: [number, number]; share: number[]; onSelect(id: string): void; onClose(): void; onToggleCollapse(): void }): React.JSX.Element` — `share` = 앵커 막대 비율(2차 판정)
  - `export function OthersCard(p: { others: EntityMap["others"]; lens: Lens; onClose(): void }): React.JSX.Element`
  - `export const LENS_LABEL`·`LAYOUT_LABEL`·`DOTTED_LABEL`·`ENTITY_BTN`(legend — 카드가 재사용)

- [ ] **Step 1: 범례 렌더 테스트 작성(실패 확인용)**

`tests/home/entity-map-legend-render.test.tsx`:

```tsx
/** 엔티티 지도 범례 정적 렌더(엔티티 지도 T8 · 스펙 §4) — 상태는 부모가 들고 범례는 표시·콜백만(fetch·router 없음). */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { EntityMapLegend } from "@/app/graph/entity-map-legend";
import { emptyState } from "@/app/graph/entity-map-ui";
import type { EntityMap, EntityNode } from "@/entity-map/types";

const noop = () => {};
const anchors = [
  { id: "a1", name: "Reasoning", hue: "#6f9dff" },
  { id: "a2", name: "Agents", hue: "#5ecb8a" },
];
const base = {
  lens: "institution" as const,
  layout: "time" as const,
  layers: { cite: true, dotted: true },
  hull: false,
  collapse: true,
  minPapers: 2,
  range: [2019, 2024] as [number, number],
  years: { min: 2019, max: 2024, histogram: { 2019: 1, 2020: 2, 2021: 4, 2023: 3, 2024: 1 } as Record<number, number> },
  anchors,
  others: { count: 12, list: [{ name: "KAIST", slug: "kaist", papers: 1 }, { name: "Tsinghua", slug: "tsinghua", papers: 1 }] }, // 범례는 count만 읽는다
  shown: 7,
  total: 19,
  onLens: noop, onLayout: noop, onLayer: noop, onHull: noop, onCollapse: noop, onMin: noop, onRange: noop, onRangeEnd: noop, onOthers: noop,
};
type Over = Partial<Omit<typeof base, "lens" | "layout">> & { lens?: "institution" | "author"; layout?: "time" | "force"; notice?: string | null };
const render = (over: Over = {}) => renderToStaticMarkup(<EntityMapLegend {...base} {...over} />);
const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");

/** emptyState 입력용 최소 지도 — 노드 수·앵커 수만 바꾼다. */
function mapWith(nodeCount: number, anchorCount: number): EntityMap {
  const nodes: EntityNode[] = Array.from({ length: nodeCount }, (_, i) => ({
    id: `n${i}`, kind: "institution", slug: `inst-${i}`, name: `Inst ${i}`,
    papers: 2, fractional: 1, paperIds: [`p${i}`], years: [2021], medianYear: 2021, span: [2021, 2021],
    anchorShare: anchorCount > 0 ? [1, ...Array<number>(anchorCount - 1).fill(0)] : [],
    dominant: anchorCount > 0 ? 0 : null, parentId: null, hullGroup: null, selfCites: 0, inLoad: 0, outLoad: 0,
  }));
  const papers: EntityMap["papers"] = {};
  for (let i = 0; i < nodeCount; i++) papers[`p${i}`] = { title: `Paper ${i}`, year: 2021, slug: `paper-${i}`, anchorIdx: anchorCount > 0 ? 0 : null };
  return {
    lens: "institution", collapsed: true, nodes, edges: [], others: { count: 0, list: [] },
    years: { min: 2019, max: 2024, histogram: { 2021: nodeCount } }, anchors: anchors.slice(0, anchorCount), papers,
    layouts: { time: {}, force: {} }, hulls: [],
  };
}

describe("EntityMapLegend", () => {
  it("렌즈·배치 세그먼트 — 선택된 쪽만 aria-pressed=true", () => {
    const html = render();
    expect(html).toMatch(/aria-pressed="true"[^>]*>기관<\/button>/);
    expect(html).toMatch(/aria-pressed="false"[^>]*>저자<\/button>/);
    expect(html).toMatch(/aria-pressed="true"[^>]*>시간축<\/button>/);
    expect(html).toMatch(/aria-pressed="false"[^>]*>관계<\/button>/);
    const author = render({ lens: "author", layout: "force" });
    expect(author).toMatch(/aria-pressed="true"[^>]*>저자<\/button>/);
    expect(author).toMatch(/aria-pressed="true"[^>]*>관계<\/button>/);
  });

  it("점선 레이어 라벨은 렌즈별(기관=이동·저자=공저) · 기관은 상위 접기, 저자는 껍질 토글", () => {
    const inst = render({ layers: { cite: true, dotted: false } });
    expect(inst).toMatch(/aria-pressed="true"[^>]*>인용<\/button>/);
    expect(inst).toMatch(/aria-pressed="false"[^>]*>이동<\/button>/);
    expect(inst).toContain("상위 기관 접기 켜짐");
    expect(inst).not.toContain("껍질");
    const author = render({ lens: "author", layout: "force", hull: true });
    expect(author).toMatch(/aria-pressed="true"[^>]*>공저<\/button>/);
    expect(author).toContain("껍질(현재 소속 기관) 켜짐");
    expect(author).not.toContain("상위 기관 접기");
    // 시간축에서는 껍질을 그리지 않는다 — 토글은 보이되 안내 title
    expect(render({ lens: "author", layout: "time" })).toContain('title="관계 배치에서만 그립니다"');
  });

  it("정의·주의문 — 인용 흐름 정의는 항상, 중심 주의문은 관계 배치, 축 설명은 시간축", () => {
    const time = render();
    expect(time).toContain("인용 흐름 = load 인용 편수");
    expect(time).toContain("가로 = 중앙값 연도");
    expect(time).not.toContain("위치의 중심은 중요도가 아닙니다");
    const force = render({ layout: "force" });
    expect(force).toContain("인용 흐름 = load 인용 편수");
    expect(force).toContain("위치의 중심은 중요도가 아닙니다");
  });

  it("문턱·표시 N / 전체 M·그 외 K·히스토그램·연도 범위", () => {
    const html = render();
    expect(html).toContain("문턱 2편 이상");
    expect(html).toContain("표시 7 / 전체 19");
    expect(html).toContain("그 외 12");
    expect(html).toContain('title="2021년 4편"');
    expect(html).toContain('title="2022년 0편"'); // 빈 해도 막대 자리(높이 0)
    expect(html).toContain("연도 2019–2024 · 전체");
    expect(html).not.toContain(">전체 연도<");
    const narrow = render({ range: [2020, 2021] });
    expect(narrow).toContain("연도 2020–2021");
    expect(narrow).toContain(">전체 연도<");
    expect(narrow).toContain('aria-label="시작 연도"');
    expect(narrow).toContain('aria-label="끝 연도"');
  });

  it("앵커 색 목록(읽기 전용) + 잔여", () => {
    const html = render();
    expect(html).toContain("Reasoning");
    expect(html).toContain("background:#6f9dff");
    expect(html).toContain("Agents");
    expect(html).toContain("잔여");
    expect(html).toContain("background:#6b7280");
    expect(html).toContain("채움 = 주 앵커 · 바깥 고리 = 앵커 비율");
    expect(html).not.toContain(">내리기<"); // 순서·내리기는 논문 지도 앵커 범례 몫
  });

  it("빈 상태 3종 — emptyState 문구를 그대로 보인다(노드 < 3 · 범위 안 0 · 앵커 0)", () => {
    const few = emptyState(mapWith(2, 2), 2);
    const none = emptyState(mapWith(5, 2), 0);
    const noAnchor = emptyState(mapWith(5, 0), 5);
    expect(few).toContain("문턱");
    expect(none).toContain("범위");
    expect(noAnchor).toContain("앵커를 지정하면 세로축이 생깁니다");
    for (const n of [few, none, noAnchor]) {
      expect(n).not.toBeNull();
      expect(render({ notice: n })).toContain(`role="status"`);
      expect(render({ notice: n })).toContain(esc(n!));
    }
    expect(render({ notice: null })).not.toContain(`role="status"`);
  });
});
```

Run: `npx vitest run tests/home/entity-map-legend-render.test.tsx`
Expected: FAIL — `Failed to resolve import "@/app/graph/entity-map-legend"`

- [ ] **Step 2: 범례 구현**

`src/app/graph/entity-map-legend.tsx`:

```tsx
"use client";

// 엔티티 지도 범례 창(엔티티 지도 T8 · 스펙 §4) — 기존 /graph 컨트롤 창 자리·다크 토큰·btn 문법.
//   렌즈 · 배치 · 선 레이어(인용 / 이동|공저) · 껍질(저자) · 상위 접기(기관) · 문턱 · 연도 범위(히스토그램 + 두 손잡이) ·
//   앵커 색(읽기 전용 — 순서·내리기는 논문 지도의 앵커 범례 몫) · 표시 N / 전체 M · 그 외 K · 정의·주의문 · 빈 상태 문구.
//   상태는 부모(entity-map-client)가 들고, 이 파일은 표시와 콜백만 한다. 정적 렌더 테스트 경계라서다(anchor-legend View와 같은 이유).
//   graph3-client의 스타일 리터럴은 import하지 않고 사본으로 둔다(3천 줄 클라 파일 의존 금지). 기존 토큰만 쓰고 새 색은 없다.

import type React from "react";
import type { EntityMap, LayoutKind, Lens } from "@/entity-map/types";
import { HIST_H, MIN_PAPERS_MAX } from "@/entity-map/vocab";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";

export const LENS_LABEL: Record<Lens, string> = { institution: "기관", author: "저자" };
export const LAYOUT_LABEL: Record<LayoutKind, string> = { time: "시간축", force: "관계" };
export const DOTTED_LABEL: Record<Lens, string> = { institution: "이동", author: "공저" };

/** graph3-client 컨트롤 창 `btn` 사본(같은 값). 카드 버튼도 이것을 쓴다. */
export const ENTITY_BTN: React.CSSProperties = {
  background: "var(--surface)", color: "#cbd2ea", border: "1px solid var(--border)", borderRadius: 6,
  padding: "6px 10px", fontSize: 12, cursor: "pointer", minHeight: 32,
};
const groupDivider: React.CSSProperties = { borderTop: "1px solid var(--border)", margin: "8px 0" };
const note: React.CSSProperties = { marginTop: 4, fontSize: 11, lineHeight: 1.4, color: "var(--muted)" };
const dot: React.CSSProperties = { flex: "0 0 8px", width: 8, height: 8, borderRadius: "50%" };

/** 세그먼트(모드 세그먼트와 같은 활성 표기 — #1e2a52 · 청록 테두리). */
function seg(on: boolean): React.CSSProperties {
  return {
    ...ENTITY_BTN, flex: 1, padding: "6px 4px", fontSize: 11,
    background: on ? "#1e2a52" : ENTITY_BTN.background,
    border: `1px solid ${on ? "var(--accent-teal)" : "var(--border)"}`,
    color: on ? "var(--accent-teal)" : ENTITY_BTN.color,
  };
}
/** 켬/끔 토글(내 흔적 버튼과 같은 활성 표기 — #123a38 · 청록 테두리). */
function toggle(on: boolean): React.CSSProperties {
  return {
    ...ENTITY_BTN, flex: 1,
    background: on ? "#123a38" : ENTITY_BTN.background,
    border: `1px solid ${on ? "var(--accent-teal)" : "var(--border)"}`,
    color: on ? "var(--accent-teal)" : ENTITY_BTN.color,
  };
}

export type EntityMapLegendProps = {
  lens: Lens; layout: LayoutKind; layers: { cite: boolean; dotted: boolean }; hull: boolean; collapse: boolean; minPapers: number;
  range: [number, number]; years: EntityMap["years"]; anchors: EntityMap["anchors"]; others: EntityMap["others"];
  shown: number; total: number;
  notice?: string | null; // 골격 정정 — 빈 상태(emptyState)·로딩·오류 문구
  onLens(l: Lens): void; onLayout(l: LayoutKind): void; onLayer(k: "cite" | "dotted", on: boolean): void; onHull(on: boolean): void;
  onCollapse(on: boolean): void; onMin(n: number): void; onRange(r: [number, number]): void; onOthers(): void;
  onRangeEnd(): void; // 손잡이를 놓을 때(pointerup·keyup)·"전체 연도". 부모는 포인터 드래그가 아닌 변경(버튼·키보드)에만 흐림 페이드를 건다(3차 판정)
};

export function EntityMapLegend(p: EntityMapLegendProps): React.JSX.Element {
  const { min, max, histogram } = p.years;
  const [lo, hi] = p.range;
  const full = lo <= min && hi >= max;
  const ys: number[] = [];
  for (let y = min; y <= max; y++) ys.push(y);
  const maxC = ys.reduce((acc, y) => Math.max(acc, histogram[y] ?? 0), 1);
  const hullOff = p.layout !== "force";
  return (
    <div style={{ fontSize: 12, color: "#cbd2ea" }}>
      {/* [1] 렌즈 · 배치 */}
      <div style={{ display: "flex", gap: 4 }}>
        {(["institution", "author"] as const).map((l) => (
          <button key={l} aria-pressed={p.lens === l} onClick={() => { if (l !== p.lens) p.onLens(l); }} style={seg(p.lens === l)}>
            {LENS_LABEL[l]}
          </button>
        ))}
      </div>
      <div style={{ display: "flex", gap: 4, marginTop: 4 }}>
        {(["time", "force"] as const).map((l) => (
          <button key={l} aria-pressed={p.layout === l} onClick={() => { if (l !== p.layout) p.onLayout(l); }} style={seg(p.layout === l)}>
            {LAYOUT_LABEL[l]}
          </button>
        ))}
      </div>
      <div style={note}>
        {p.layout === "time"
          ? "가로 = 중앙값 연도 · 세로 = 앵커 극점(위에서 아래로 앵커 순)"
          : "위치의 중심은 중요도가 아닙니다 — 연결된 노드끼리 모일 뿐, 고립 노드는 바깥으로 밀립니다"}
      </div>

      <div style={groupDivider} />

      {/* [2] 선 레이어 · 껍질(저자) / 상위 접기(기관) · 문턱 */}
      <div style={{ display: "flex", gap: 4 }}>
        <button aria-pressed={p.layers.cite} onClick={() => p.onLayer("cite", !p.layers.cite)} style={toggle(p.layers.cite)}>
          인용
        </button>
        <button aria-pressed={p.layers.dotted} onClick={() => p.onLayer("dotted", !p.layers.dotted)} style={toggle(p.layers.dotted)}>
          {DOTTED_LABEL[p.lens]}
        </button>
      </div>
      <div style={note}>
        {`인용 흐름 = load 인용 편수 · 굵은 쪽이 인용한 쪽 · 점선 = ${p.lens === "institution" ? "저자 이동(굵은 쪽이 떠난 기관)" : "공저"}`}
      </div>
      {p.lens === "author" ? (
        <button
          aria-pressed={p.hull}
          onClick={() => p.onHull(!p.hull)}
          title={hullOff ? "관계 배치에서만 그립니다" : undefined}
          style={{ ...toggle(p.hull), width: "100%", marginTop: 4, opacity: hullOff ? 0.45 : 1 }}
        >
          {`껍질(현재 소속 기관) ${p.hull ? "켜짐" : "꺼짐"}`}
        </button>
      ) : (
        <button
          aria-pressed={p.collapse}
          onClick={() => p.onCollapse(!p.collapse)}
          style={{ ...toggle(p.collapse), width: "100%", marginTop: 4 }}
        >
          {`상위 기관 접기 ${p.collapse ? "켜짐" : "꺼짐"}`}
        </button>
      )}
      <label style={{ display: "block", marginTop: 6 }}>
        {`문턱 ${p.minPapers}편 이상`}
        <input
          type="range" min={1} max={MIN_PAPERS_MAX} value={p.minPapers}
          onChange={(e) => p.onMin(Number(e.target.value))}
          style={{ width: "100%" }}
        />
      </label>

      <div style={groupDivider} />

      {/* [3] 연도 범위 — 히스토그램(서재 전체 고정) + 양끝 손잡이 두 개. 위치는 안 바뀌고 흐림·크기·선만(E9). */}
      <div>{`연도 ${lo}–${hi}${full ? " · 전체" : ""}`}</div>
      <div aria-hidden={true} style={{ display: "flex", alignItems: "flex-end", gap: 1, height: HIST_H, marginTop: 2 }}>
        {ys.map((y) => {
          const c = histogram[y] ?? 0;
          const inR = y >= lo && y <= hi;
          return (
            <div
              key={y}
              title={`${y}년 ${c}편`}
              style={{
                flex: 1, height: Math.round((HIST_H * c) / maxC), minHeight: c > 0 ? 1 : 0,
                background: inR ? "var(--accent-teal)" : "var(--border)",
              }}
            />
          );
        })}
      </div>
      <input
        type="range" aria-label="시작 연도" min={min} max={max} value={lo}
        onChange={(e) => p.onRange([Math.min(Number(e.target.value), hi), hi])}
        onPointerUp={() => p.onRangeEnd()}
        onKeyUp={() => p.onRangeEnd()}
        style={{ width: "100%" }}
      />
      <input
        type="range" aria-label="끝 연도" min={min} max={max} value={hi}
        onChange={(e) => p.onRange([lo, Math.max(Number(e.target.value), lo)])}
        onPointerUp={() => p.onRangeEnd()}
        onKeyUp={() => p.onRangeEnd()}
        style={{ width: "100%" }}
      />
      {!full && (
        <button onClick={() => { p.onRange([min, max]); p.onRangeEnd(); }} style={{ ...ENTITY_BTN, width: "100%" }}>
          전체 연도
        </button>
      )}
      <div style={note}>범위 밖 노드는 흐려지고 크기·색·선은 범위 안 논문으로 다시 셉니다 — 위치는 그대로(전체 기간 배치)</div>

      <div style={groupDivider} />

      {/* [4] 앵커 색(anchor-legend 색 표 읽기 전용) + 잔여 */}
      <div style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
        {p.anchors.map((a) => (
          <div key={a.id} style={{ display: "flex", alignItems: "center", gap: 5 }}>
            <span style={{ ...dot, background: a.hue }} />
            <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={a.name}>
              {a.name}
            </span>
          </div>
        ))}
        <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
          <span style={{ ...dot, background: RESIDUAL_ANCHOR.hue }} />
          <span>{RESIDUAL_ANCHOR.name}</span>
        </div>
      </div>
      <div style={note}>채움 = 주 앵커 · 바깥 고리 = 앵커 비율</div>

      <div style={groupDivider} />

      {/* [5] 표시 N / 전체 M · 그 외 K · 빈 상태 */}
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11 }}>
        <span>{`표시 ${p.shown} / 전체 ${p.total}`}</span>
        <button
          onClick={p.onOthers}
          disabled={p.others.count === 0}
          style={{ ...ENTITY_BTN, padding: "2px 8px", fontSize: 11, minHeight: 24 }}
        >
          {`그 외 ${p.others.count}`}
        </button>
      </div>
      {p.notice && (
        <div role="status" style={{ ...note, color: "var(--accent-gold)" }}>
          {p.notice}
        </div>
      )}
    </div>
  );
}
```

Run: `npx vitest run tests/home/entity-map-legend-render.test.tsx`
Expected: PASS(6 tests). "빈 상태 3종"이 문구 때문에 실패하면(Task 6 `emptyState`가 스펙 §4 문구 "앵커를 지정하면 세로축이 생깁니다"·"범위 넓히기"·"문턱 낮추기" 안내와 다르면) 범례를 고치지 말고 차이를 보고한다. 스펙 문구를 따를지는 코디네이터가 정한다.

- [ ] **Step 3: 카드 렌더 테스트 작성(실패 확인용)**

`tests/home/entity-map-card-render.test.tsx`:

```tsx
/** 엔티티 지도 카드 정적 렌더(엔티티 지도 T8 · 스펙 §4) — 숫자·앵커 막대·인용/이동/공저 상위·이동 근거·논문 목록·그 외 목록. */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { EntityMapCard, OthersCard } from "@/app/graph/entity-map-card";
import type { EntityEdge, EntityMap, EntityNode } from "@/entity-map/types";

const noop = () => {};
const anchors = [
  { id: "a1", name: "Reasoning", hue: "#6f9dff" },
  { id: "a2", name: "Agents", hue: "#5ecb8a" },
];
const papers: EntityMap["papers"] = {
  p1: { title: "Paper One", year: 2019, slug: "paper-one", anchorIdx: 0 },
  p2: { title: "Paper Two", year: 2021, slug: "paper-two", anchorIdx: 0 },
  p3: { title: "Paper Three", year: 2024, slug: "paper-three", anchorIdx: 1 },
  p4: { title: "Paper Four", year: 2020, slug: "paper-four", anchorIdx: 1 },
  p5: { title: "Paper Five", year: 2023, slug: "paper-five", anchorIdx: null },
};
/** 그 외 7곳 — 예전 상한(5)보다 많아 "상한 없음"을 본다. 편수 desc → 이름 asc. */
const others = {
  count: 7,
  list: [
    { name: "Berkeley", slug: "berkeley", papers: 1 }, { name: "CMU", slug: "cmu", papers: 1 }, { name: "EPFL", slug: "epfl", papers: 1 },
    { name: "KAIST", slug: "kaist", papers: 1 }, { name: "MIT", slug: "mit", papers: 1 }, { name: "Tsinghua", slug: "tsinghua", papers: 1 },
    { name: "UCL", slug: "ucl", papers: 1 },
  ],
};
const years = { min: 2019, max: 2024, histogram: { 2019: 1, 2020: 1, 2021: 1, 2023: 1, 2024: 1 } as Record<number, number> };

function node(over: Partial<EntityNode> & Pick<EntityNode, "id" | "slug" | "name">): EntityNode {
  return {
    kind: "institution", papers: 1, fractional: 1, paperIds: [], years: [], medianYear: null, span: null,
    anchorShare: [], dominant: null, parentId: null, hullGroup: null, selfCites: 0, inLoad: 0, outLoad: 0, ...over,
  };
}

/** 기관 렌즈: Google(3편) → Meta AI 인용 3건, OpenAI → Google 인용 1건, Google → OpenAI 이동 1건(근거 p3·p5). */
function instMap(): EntityMap {
  const g = node({
    id: "g", slug: "google", name: "Google", papers: 3, fractional: 1.5, paperIds: ["p3", "p1", "p2"],
    years: [2019, 2021, 2024], medianYear: 2021, span: [2019, 2024], anchorShare: [0.75, 0.25], dominant: 0,
    selfCites: 2, inLoad: 4, outLoad: 3,
  });
  const m = node({ id: "m", slug: "meta-ai", name: "Meta AI", paperIds: ["p4"], years: [2020], medianYear: 2020, span: [2020, 2020], anchorShare: [0, 1], dominant: 1 });
  const o = node({ id: "o", slug: "openai", name: "OpenAI", paperIds: ["p5"], years: [2023], medianYear: 2023, span: [2023, 2023] });
  const edges: EntityEdge[] = [
    { source: "g", target: "m", kind: "cite", count: 3, weight: 1, norm: 1, shown: true,
      evidence: [{ citing: "p1", cited: "p4" }, { citing: "p2", cited: "p4" }, { citing: "p3", cited: "p4" }] },
    { source: "o", target: "g", kind: "cite", count: 1, weight: 0.5, norm: 0.5, shown: false,
      evidence: [{ citing: "p5", cited: "p1" }] },
    { source: "g", target: "o", kind: "move", count: 1, weight: 1, norm: 1, shown: true,
      evidence: [{ paper: "p3", authorSlug: "dana", authorName: "Dana" }, { paper: "p5", authorSlug: "eli", authorName: "Eli" }] },
    { source: "m", target: "g", kind: "move", count: 1, weight: 1, norm: 1, shown: true,
      evidence: [{ paper: null, authorSlug: "fay", authorName: "Fay" }] }, // 도착 = 현재 소속(서재 논문 없음)
  ];
  return {
    lens: "institution", collapsed: true, nodes: [g, m, o], edges, others, years, anchors, papers,
    layouts: { time: {}, force: {} }, hulls: [],
  };
}

/** 저자 렌즈: Alice–Bob 공저 2편. */
function authorMap(): EntityMap {
  const a = node({ id: "a", kind: "author", slug: "alice", name: "Alice", papers: 3, paperIds: ["p1", "p2", "p3"], years: [2019, 2021, 2024], medianYear: 2021, span: [2019, 2024], anchorShare: [1, 0], dominant: 0 });
  const b = node({ id: "b", kind: "author", slug: "bob", name: "Bob", papers: 3, paperIds: ["p1", "p2", "p4"], years: [2019, 2020, 2021], medianYear: 2020, span: [2019, 2021] });
  const edges: EntityEdge[] = [
    { source: "a", target: "b", kind: "coauthor", count: 2, weight: 1, norm: 1, shown: true, evidence: [{ paper: "p1" }, { paper: "p2" }] },
  ];
  return {
    lens: "author", collapsed: true, nodes: [a, b], edges, others, years, anchors, papers,
    layouts: { time: {}, force: {} }, hulls: [],
  };
}

const card = (map: EntityMap, id: string, range: [number, number] = [2019, 2024], share?: number[]) => {
  const node = map.nodes.find((n) => n.id === id)!;
  return renderToStaticMarkup(
    <EntityMapCard node={node} map={map} range={range} share={share ?? node.anchorShare} onSelect={noop} onClose={noop} onToggleCollapse={noop} />,
  );
};
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length;

describe("EntityMapCard", () => {
  it("머리·숫자·앵커 막대(전체 기간) + 상위 기관 펼치기 버튼", () => {
    const html = card(instMap(), "g");
    expect(html).toContain(">기관<");
    expect(html).toContain(">Google<");
    expect(html).toContain('href="/institutions/google?from=');
    expect(html).toContain("기관 페이지 →");
    expect(html).toContain("중앙값 2021년");
    expect(html).toMatch(/편수<\/div><div[^>]*>3</);
    expect(html).toContain("분수 1.5");
    expect(html).toMatch(/load 유입<\/div><div[^>]*>4</);
    expect(html).toMatch(/load 유출<\/div><div[^>]*>3</);
    expect(html).toContain("자기 인용 2 · 활동 2019–2024");
    expect(html).not.toContain("범위 2019"); // 전체 범위면 "범위 안" 줄 없음
    expect(html).toContain(">앵커 분포<"); // 전체 범위면 섹션 이름에 "범위 안"이 없다
    expect(html).toContain("Reasoning 75%");
    expect(html).toContain("Agents 25%");
    expect(html).toContain("background:#6f9dff");
    expect(html).toContain("상위 기관 펼치기"); // map.collapsed = true
  });

  it("인용 상위 — 방향(→ 인용 금 · ← 피인용 청록)·편수 · 이동 상위 — 근거 두 줄", () => {
    const html = card(instMap(), "g");
    expect(html).toContain("인용 흐름 상위 5");
    expect(html).toContain("이동 상위 5");
    expect(count(html, />→</g)).toBe(2); // Meta AI 인용 · OpenAI 이동
    expect(count(html, />←</g)).toBe(2); // OpenAI의 피인용 · Meta AI에서 온 이동
    expect(html.indexOf("Meta AI")).toBeLessThan(html.indexOf("OpenAI")); // 편수 desc
    expect(html).toContain(">3편<");
    expect(html).toContain(">1편<");
    expect(html).toContain(">1건<");
    expect(html).toContain("Eli · Paper Five"); // 이름 · 논문 제목(연도순 — 2023이 먼저)
    expect(html).toContain("Dana · Paper Three");
    expect(html.indexOf("Eli · Paper Five")).toBeLessThan(html.indexOf("Dana · Paper Three"));
    expect(html).toContain("Fay · 현재 소속"); // paper null = 도착이 현재 소속
  });

  it("논문 목록은 연도순·논문 링크", () => {
    const html = card(instMap(), "g");
    expect(html).toContain("논문 3편");
    const i1 = html.indexOf('href="/papers/p1?from=');
    const i2 = html.indexOf('href="/papers/p2?from=');
    const i3 = html.indexOf('href="/papers/p3?from=');
    expect(i1).toBeGreaterThan(-1);
    expect(i1).toBeLessThan(i2);
    expect(i2).toBeLessThan(i3);
  });

  it("연도 범위 — 범위 안 편수 줄 · 범위 안 근거 0인 행은 빠진다", () => {
    const html = card(instMap(), "g", [2020, 2021], [1, 0]); // 부모(Task 7)가 넘기는 범위 안 비율
    expect(html).toContain("범위 2020–2021 안 1편");
    expect(html).toContain("앵커 분포 · 범위 안");
    expect(html).toContain("Reasoning 100%");
    expect(html).not.toContain("Agents 25%");
    expect(html).toContain(">1편<"); // Meta AI 인용 3건 중 citing 연도 2021 하나
    expect(count(html, />←</g)).toBe(0); // OpenAI 인용(2023)은 범위 밖
    expect(html).not.toContain("Eli · "); // 이동 근거 p3(2024)·p5(2023) 모두 밖
    expect(html).not.toContain("Dana · ");
    expect(html).not.toContain("Fay · "); // 현재 소속 근거는 연도가 없다 — 좁힌 범위에서는 빠진다
    expect(html).toContain(">없음<");
  });

  it("저자 렌즈 — 공저 상위·저자 페이지 링크, 상위 기관 버튼 없음", () => {
    const html = card(authorMap(), "a");
    expect(html).toContain(">저자<");
    expect(html).toContain('href="/authors/alice?from=');
    expect(html).toContain("공저 상위 5");
    expect(html).toContain(">공저<");
    expect(html).toContain("Bob");
    expect(html).toContain(">2편<");
    expect(html).not.toContain("상위 기관");
  });
});

describe("OthersCard", () => {
  it("그 외 N — 전체 목록(상한 없음·받은 순서 = 편수 desc → 이름 asc)·렌즈별 엔티티 페이지 링크", () => {
    const html = renderToStaticMarkup(<OthersCard others={others} lens="institution" onClose={noop} />);
    expect(html).toContain("그 외 7");
    expect(html).toContain(">기관<");
    for (const o of others.list) expect(html).toContain(`href="/institutions/${o.slug}?from=`);
    expect(count(html, />1편</g)).toBe(7);
    expect(html.indexOf(">KAIST<")).toBeLessThan(html.indexOf(">Tsinghua<"));
    expect(html).toContain("문턱을 낮추면 지도에 나타납니다");
    const author = renderToStaticMarkup(<OthersCard others={others} lens="author" onClose={noop} />);
    expect(author).toContain('href="/authors/ucl?from=');
    expect(author).toContain(">저자<");
  });
});
```

Run: `npx vitest run tests/home/entity-map-card-render.test.tsx`
Expected: FAIL — `Failed to resolve import "@/app/graph/entity-map-card"`

- [ ] **Step 4: 카드 구현**

`src/app/graph/entity-map-card.tsx`:

```tsx
"use client";

// 엔티티 지도 카드(엔티티 지도 T8 · 스펙 §4) — 선택 노드 카드와 "그 외 N" 목록 카드. CardShell 조립(lineage-card와 같은 셸).
//   머리(종류·이름·엔티티 페이지 링크) → 숫자(편수·분수, load 유입·유출, 자기 인용, 활동 연도) → 앵커 막대 → 인용 상위 5(방향) →
//   이동(근거 두 줄)/공저 상위 5 → 논문 목록(연도순·링크) → 상위 기관 펼치기/접기(전역 토글).
//   숫자는 EntityNode(전체 기간) 값이다. 상위 목록은 연도 범위 안 근거 수로 다시 센다(rangeStats — 지도 선과 같은 규칙).
//   앵커 막대는 부모가 넘기는 share(범위가 좁으면 범위 안 비율 — 지도 노드 색과 같은 값)를 그린다.
//   행 클릭 = 그 노드 선택(onSelect). 선택은 URL에 남기지 않는다(일시 상태).

import type React from "react";
import type { EntityEdge, EntityMap, EntityNode, Lens, MoveEvidence } from "@/entity-map/types";
import { CARD_TOP } from "@/entity-map/vocab";
import { cmpStr } from "@/entity-map/edges";
import { RESIDUAL_HUE } from "@/anchors/palette";
import { currentPathWithQuery, withFrom } from "@/app/nav-back";
import { CARD, CardHead, CardRow, CardSection, CardShell, SigChip, clamp2 } from "./card-shell";
import { edgeKey, rangeStats } from "./entity-map-ui";
import { ENTITY_BTN, LENS_LABEL } from "./entity-map-legend";

type Row = { edge: EntityEdge; otherId: string; other: string; out: boolean; n: number };

const pct = (s: number) => Math.round(s * 100);
const spanText = (span: [number, number] | null) =>
  span == null ? "연도 없음" : span[0] === span[1] ? `${span[0]}` : `${span[0]}–${span[1]}`;
const entityHref = (n: EntityNode) => `/${n.kind === "institution" ? "institutions" : "authors"}/${n.slug}`;

function hueOf(map: EntityMap, node: EntityNode): string {
  return node.dominant == null ? RESIDUAL_HUE : (map.anchors[node.dominant]?.hue ?? RESIDUAL_HUE);
}

/** 이 노드에 닿는 kind 엣지 — 범위 안 근거 수 desc → 상대 이름(코드유닛) → 나가는 쪽 먼저, 상위 CARD_TOP. */
function topRows(node: EntityNode, map: EntityMap, kind: EntityEdge["kind"], countOf: (e: EntityEdge) => number): Row[] {
  const nameOf = new Map(map.nodes.map((n) => [n.id, n.name] as const));
  const rows: Row[] = [];
  for (const e of map.edges) {
    if (e.kind !== kind) continue;
    const out = e.source === node.id;
    if (!out && e.target !== node.id) continue;
    const n = countOf(e);
    if (n <= 0) continue;
    const otherId = out ? e.target : e.source;
    rows.push({ edge: e, otherId, other: nameOf.get(otherId) ?? otherId, out, n });
  }
  rows.sort((a, b) => b.n - a.n || cmpStr(a.other, b.other) || Number(b.out) - Number(a.out));
  return rows.slice(0, CARD_TOP);
}

/** 이동 근거 두 줄 — evidence(범위 안만) 연도순 앞 둘. "이름 · 논문 제목", paper null이면 "이름 · 현재 소속"(3차 판정). */
function movementEvidence(e: EntityEdge, map: EntityMap, inRange: (pid: string | null) => boolean): string[] {
  const rows: MoveEvidence[] = [];
  for (const x of e.evidence) if ("authorName" in x && inRange(x.paper)) rows.push(x);
  const yearOfRow = (x: MoveEvidence) => (x.paper == null ? 9999 : (map.papers[x.paper]?.year ?? 9999));
  rows.sort((a, b) =>
    yearOfRow(a) - yearOfRow(b) || cmpStr(a.paper ?? "", b.paper ?? "") || cmpStr(a.authorSlug, b.authorSlug));
  return rows.slice(0, 2).map((x) =>
    `${x.authorName} · ${x.paper == null ? "현재 소속" : (map.papers[x.paper]?.title ?? x.paper)}`);
}

function Stat({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return (
    <div>
      <div style={{ fontSize: 10, color: CARD.muted }}>{label}</div>
      <div style={{ fontSize: 16, fontWeight: 600 }}>{value}</div>
      {sub != null && <div style={{ fontSize: 10, color: CARD.muted }}>{sub}</div>}
    </div>
  );
}

function Empty() {
  return <div style={{ fontSize: 11, color: CARD.muted }}>없음</div>;
}

/** 앵커 막대 — share(앵커 비율)를 앵커 색 구간으로(RGB 혼합 없음, 범례 색과 1:1). 전부 잔여면 회색 한 줄. */
function AnchorBar({ share, map }: { share: number[]; map: EntityMap }) {
  if (share.length === 0) {
    return (
      <div>
        <div style={{ height: 8, borderRadius: 4, background: RESIDUAL_HUE }} />
        <div style={{ fontSize: 11, color: CARD.muted, marginTop: 4 }}>앵커 없음 — 전부 잔여</div>
      </div>
    );
  }
  const parts = share.map((s, i) => ({ s, i })).filter((x) => x.s > 0);
  return (
    <div>
      <div style={{ display: "flex", height: 8, borderRadius: 4, overflow: "hidden" }}>
        {parts.map(({ s, i }) => (
          <span key={i} style={{ flex: `0 0 ${pct(s)}%`, background: map.anchors[i]?.hue ?? RESIDUAL_HUE }} />
        ))}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "2px 10px", fontSize: 11, marginTop: 4 }}>
        {parts.map(({ s, i }) => (
          <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <span style={{ width: 8, height: 8, borderRadius: "50%", background: map.anchors[i]?.hue ?? RESIDUAL_HUE }} />
            {`${map.anchors[i]?.name ?? ""} ${pct(s)}%`}
          </span>
        ))}
      </div>
    </div>
  );
}

export function EntityMapCard({ node, map, range, share, onSelect, onClose, onToggleCollapse }: {
  node: EntityNode; map: EntityMap; range: [number, number]; share: number[];
  onSelect(id: string): void; onClose(): void; onToggleCollapse(): void;
}): React.JSX.Element {
  const full = range[0] <= map.years.min && range[1] >= map.years.max;
  const stats = full ? null : rangeStats(map, range);
  const countOf = (e: EntityEdge) => (stats ? (stats.countByEdge.get(edgeKey(e)) ?? 0) : e.count);
  const yearOf = (pid: string) => map.papers[pid]?.year ?? null;
  const inRange = (pid: string | null) => {
    if (full) return true;
    if (pid == null) return false; // 현재 소속 이동 근거 — 연도가 없어 좁힌 범위 밖
    const y = yearOf(pid);
    return y != null && y >= range[0] && y <= range[1];
  };
  const from = currentPathWithQuery("/graph?mode=entity");
  const kindLabel = LENS_LABEL[node.kind];
  const cites = topRows(node, map, "cite", countOf);
  const dottedKind: EntityEdge["kind"] = node.kind === "institution" ? "move" : "coauthor";
  const dotted = topRows(node, map, dottedKind, countOf);
  const paperIds = [...node.paperIds].sort((a, b) => {
    const ya = yearOf(a);
    const yb = yearOf(b);
    if (ya !== yb) return ya == null ? 1 : yb == null ? -1 : ya - yb;
    return cmpStr(a, b);
  });
  const inRangeCount = node.paperIds.filter(inRange).length;

  return (
    <CardShell stripHue={hueOf(map, node)} onClose={onClose}>
      <CardHead
        kindLabel={kindLabel}
        title={node.name}
        meta={
          <>
            <a href={withFrom(entityHref(node), from)} style={{ color: CARD.teal, textDecoration: "none" }}>{`${kindLabel} 페이지 →`}</a>
            {node.medianYear != null ? ` · 중앙값 ${node.medianYear}년` : ""}
          </>
        }
      />

      <CardSection label="숫자">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
          <Stat label="편수" value={node.papers} sub={`분수 ${node.fractional.toFixed(1)}`} />
          <Stat label="load 유입" value={node.inLoad} />
          <Stat label="load 유출" value={node.outLoad} />
        </div>
        <div style={{ fontSize: 11, color: CARD.muted, marginTop: 6 }}>{`자기 인용 ${node.selfCites} · 활동 ${spanText(node.span)}`}</div>
        {!full && (
          <div style={{ fontSize: 11, color: CARD.neutral, marginTop: 2 }}>{`범위 ${range[0]}–${range[1]} 안 ${inRangeCount}편`}</div>
        )}
      </CardSection>

      <CardSection label={full ? "앵커 분포" : "앵커 분포 · 범위 안"}>
        <AnchorBar share={share} map={map} />
      </CardSection>

      <CardSection label={`인용 흐름 상위 ${CARD_TOP}`} aside="load">
        {cites.length === 0 ? <Empty /> : cites.map((r) => (
          <CardRow
            key={edgeKey(r.edge)}
            dir={r.out ? "→" : "←"}
            dirColor={r.out ? CARD.gold : CARD.teal}
            title={r.other}
            insight={r.out ? `${node.name}이(가) ${r.other}을(를) 인용` : `${r.other}이(가) ${node.name}을(를) 인용`}
            signals={<SigChip on>{`${r.n}편`}</SigChip>}
            onClick={() => onSelect(r.otherId)}
          />
        ))}
      </CardSection>

      <CardSection label={`${node.kind === "institution" ? "이동" : "공저"} 상위 ${CARD_TOP}`}>
        {dotted.length === 0 ? <Empty /> : dotted.map((r) =>
          node.kind === "institution" ? (
            <CardRow
              key={edgeKey(r.edge)}
              dir={r.out ? "→" : "←"}
              dirColor={r.out ? CARD.gold : CARD.teal}
              title={r.other}
              insight={r.out ? `${node.name}에서 ${r.other}(으)로 이동` : `${r.other}에서 ${node.name}(으)로 이동`}
              signals={
                <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                  <SigChip on>{`${r.n}건`}</SigChip>
                  {movementEvidence(r.edge, map, inRange).map((line, i) => (
                    <span key={i} style={{ fontSize: 11, color: CARD.muted, ...clamp2 }}>{line}</span>
                  ))}
                </div>
              }
              onClick={() => onSelect(r.otherId)}
            />
          ) : (
            <CardRow
              key={edgeKey(r.edge)}
              dir="공저"
              title={r.other}
              signals={<SigChip on>{`${r.n}편`}</SigChip>}
              onClick={() => onSelect(r.otherId)}
            />
          ),
        )}
      </CardSection>

      <CardSection label={`논문 ${node.paperIds.length}편`} aside="연도순">
        {paperIds.map((pid) => {
          const p = map.papers[pid];
          return (
            <div
              key={pid}
              style={{
                display: "flex", gap: 8, alignItems: "baseline", padding: "5px 0",
                borderTop: `1px solid ${CARD.rowBorder}`, opacity: inRange(pid) ? 1 : 0.45, // 0.45 = graph3 컨트롤 비활성 불투명도 사본
              }}
            >
              <span style={{ flex: "0 0 34px", fontSize: 11, color: CARD.muted }}>{p?.year ?? "—"}</span>
              <a
                href={withFrom(`/papers/${pid}`, from)}
                title={p?.title ?? pid}
                style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: "inherit", textDecoration: "none", ...clamp2 }}
              >
                {p?.title ?? pid}
              </a>
            </div>
          );
        })}
      </CardSection>

      {node.kind === "institution" && (
        <CardSection>
          <button onClick={onToggleCollapse} style={{ ...ENTITY_BTN, width: "100%" }}>
            {map.collapsed ? "상위 기관 펼치기" : "상위 기관으로 접기"}
          </button>
          <div style={{ fontSize: 11, color: CARD.muted, marginTop: 4 }}>전역 토글 — 모든 기관에 적용</div>
        </CardSection>
      )}
      {/* ego 포커스 뷰(E3) 버튼 자리 — 이월(스펙 §8). "이 노드 중심으로" 버튼이 여기 온다. */}
    </CardShell>
  );
}

export function OthersCard({ others, lens, onClose }: {
  others: EntityMap["others"]; lens: Lens; onClose(): void;
}): React.JSX.Element {
  // 전체 목록(상한 없음 — 2차 판정). 순서는 서버가 정한 편수 desc → 이름 asc 그대로. 행 = 엔티티 페이지 링크.
  const from = currentPathWithQuery("/graph?mode=entity");
  const base = lens === "institution" ? "/institutions" : "/authors";
  return (
    <CardShell stripHue={RESIDUAL_HUE} onClose={onClose}>
      <CardHead kindLabel={LENS_LABEL[lens]} title={`그 외 ${others.count}`} meta={`문턱 미만 — 지도에 노드로 그리지 않은 ${LENS_LABEL[lens]}`} />
      <CardSection label="전체 목록" aside="편수순">
        {others.list.length === 0 ? <Empty /> : others.list.map((s) => (
          <div
            key={s.slug}
            style={{ display: "flex", gap: 8, alignItems: "baseline", padding: "5px 0", borderTop: `1px solid ${CARD.rowBorder}` }}
          >
            <a
              href={withFrom(`${base}/${s.slug}`, from)}
              title={s.name}
              style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: "inherit", textDecoration: "none", ...clamp2 }}
            >
              {s.name}
            </a>
            <SigChip on>{`${s.papers}편`}</SigChip>
          </div>
        ))}
        <div style={{ fontSize: 11, color: CARD.muted, marginTop: 6 }}>문턱을 낮추면 지도에 나타납니다</div>
      </CardSection>
    </CardShell>
  );
}
```

Run: `npx vitest run tests/home/entity-map-card-render.test.tsx tests/home/entity-map-legend-render.test.tsx`
Expected: PASS(12 tests). "연도 범위" 케이스는 Task 6 `rangeStats`의 셈 규칙(cite = citing 논문 연도, move/coauthor = paper 연도)에 기댄다. 이 케이스만 실패하면 `rangeStats` 구현을 먼저 확인한다.

- [ ] **Step 5: 타입 검사**

Run: `npx tsc --noEmit 2>&1 | grep -v "^.next/types"`
Expected: 출력 없음

- [ ] **Step 6: 커밋**

```bash
printf '%s\n' \
  "feat(graph): 엔티티 지도 범례·카드(CardShell) + 정적 렌더 테스트" \
  "" \
  "범례: 렌즈·배치·선 레이어·껍질/상위 접기·문턱·연도 히스토그램+범위·앵커 색·표시 N/전체 M·그 외 K·빈 상태(notice)." \
  "카드: 숫자·앵커 막대·인용/이동(근거 두 줄)/공저 상위 5(연도 범위 재계산)·논문 목록·상위 기관 전역 토글 · 그 외 목록 카드." \
  "" \
  "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>" \
  > .superpowers/sdd/2026-09-24-plan-entity-map/cm-T8.txt
git add src/app/graph/entity-map-legend.tsx src/app/graph/entity-map-card.tsx \
  tests/home/entity-map-legend-render.test.tsx tests/home/entity-map-card-render.test.tsx
git commit -F .superpowers/sdd/2026-09-24-plan-entity-map/cm-T8.txt
```

---

### Task 9: /graph 통합 · actor 삭제

> 선행: Task 6(`parseEntityUrl`) · Task 7(`EntityMapClient`). **graph3-client는 3,365줄이다. 아래 국소 Edit만 하고 리팩터하지 않는다.** CRLF 파일(graph3-client·singularity·area-legend·그 테스트·retired-names)은 Edit 도구로 고친다(줄끝 보존). 긴 블록 삭제는 python으로 고유 표지 사이를 잘라 낸다(`newline=""`로 CRLF 보존). PowerShell Get/Set-Content는 쓰지 않는다.

**Files:**
- Modify: `src/graph/mode-copy.ts`
- Modify: `src/app/graph/graph3-client.tsx`
- Modify: `src/graph/singularity.ts`(`actorLayout`·`ACTOR_BAND_*` 삭제 — `bundleGroups`는 존치, 골격 정정)
- Modify: `src/graph/area-legend.ts`(주석 한 줄)
- Modify: `src/app/terms.ts`(주석 한 줄 — 지도 모드명 "행위자" → "기관·저자", 2차 판정)
- Test: `tests/graph/mode-copy.test.ts`
- Test: `tests/graph/singularity.test.ts`
- Test: `tests/graph/area-legend.test.ts`
- Test: `tests/jobs/retired-names.test.ts`

**Interfaces:**
- Consumes: `EntityMapClient`(Task 7, prop `modeSegment`) · `parseEntityUrl`(Task 6)
- Produces: `GraphMode = "geneology" | "cluster" | "entity" | "concept" | "venue"` · `GRAPH_MODE_COPY.entity = { label: "기관·저자", description: "기관과 저자를 노드로 본 인용 흐름·이동·공저 지도" }` · `/graph?mode=entity&lens=&layout=`

- [ ] **Step 1: 소비처 확인 grep(삭제 범위 결정)**

Run: `grep -rn "bundleGroups\|actorLayout\|actorOrgGroups\|actorPos" src tests scripts`
Expected(작성 시점 실측):
```
src/app/graph/graph3-client.tsx:14:  ... spiralPath, bundleGroups,
src/app/graph/graph3-client.tsx:15:  ... assignAngles, actorLayout, conceptLayout, ...
src/app/graph/graph3-client.tsx:534:    return bundleGroups(links); // [{pair, n, width}]
src/app/graph/graph3-client.tsx:932:  const actorPos = useMemo(() => {
src/app/graph/graph3-client.tsx:938:    return actorLayout(...)
src/app/graph/graph3-client.tsx:1331:  const actorOrgGroups = useMemo(() => {
src/app/graph/graph3-client.tsx:1343:    // ... (bundleGroups 재사용).
src/app/graph/graph3-client.tsx:1351:    return { byOrg, bundles: bundleGroups(links) };
src/app/graph/graph3-client.tsx:1358:    ... mode === "actor" ? actorPos : ...
src/app/graph/graph3-client.tsx:1367:  }, [mode, clusterPos, actorPos, venuePos, conceptPos, graph, layout]);
src/app/graph/graph3-client.tsx:2340:            for (const [org, ids] of actorOrgGroups.byOrg) {
src/app/graph/graph3-client.tsx:2368:            for (const g of actorOrgGroups.bundles) {
src/graph/singularity.ts:208:export function bundleGroups(...)
src/graph/singularity.ts:313:export function actorLayout(
tests/graph/singularity.test.ts:4,5,179,181,236,238,248,262,272
```
판정: `bundleGroups`는 534행(계보 L0 번들 `bundles` memo → 2289행에서 그림)이 계속 쓰므로 **존치**한다. `actorLayout`은 actorPos 한 곳만 쓰므로 삭제한다. `tests/graph/mode-regression.test.ts`는 actor를 언급하지 않는다(`grep -n actor tests/graph/mode-regression.test.ts` → 출력 없음). 수정 대상이 아니다.

- [ ] **Step 2: mode-copy 테스트 갱신(실패 확인용)**

`tests/graph/mode-copy.test.ts` 전체를 교체한다(LF 파일):

```ts
import { describe, expect, it } from "vitest";
import { GRAPH_MODE_COPY, type GraphMode } from "@/graph/mode-copy";

describe("GRAPH_MODE_COPY", () => {
  it("documents every graph mode as a distinct relationship lens", () => {
    const modes: GraphMode[] = ["geneology", "cluster", "entity", "concept", "venue"];
    for (const mode of modes) {
      expect(GRAPH_MODE_COPY[mode].label.length).toBeGreaterThan(0);
      expect(GRAPH_MODE_COPY[mode].description.length).toBeGreaterThan(0);
    }
    expect(GRAPH_MODE_COPY.geneology.description).toContain("인용");
    expect(GRAPH_MODE_COPY.cluster.description).toContain("유사");
  });

  it("엔티티 지도가 행위자 모드를 대체한다 — 라벨 기관·저자, 노드가 기관·저자임을 말한다(스펙 §5)", () => {
    expect(GRAPH_MODE_COPY.entity).toEqual({ label: "기관·저자", description: "기관과 저자를 노드로 본 인용 흐름·이동·공저 지도" });
    expect(Object.keys(GRAPH_MODE_COPY)).toEqual(["geneology", "cluster", "entity", "concept", "venue"]);
  });
});
```

Run: `npx vitest run tests/graph/mode-copy.test.ts`
Expected: FAIL — `TypeError: Cannot read properties of undefined (reading 'label')`(entity 키 없음)

- [ ] **Step 3: mode-copy 수정**

`src/graph/mode-copy.ts` Edit 두 곳:

old:
```ts
export type GraphMode = "geneology" | "cluster" | "actor" | "concept" | "venue";
```
new:
```ts
export type GraphMode = "geneology" | "cluster" | "entity" | "concept" | "venue";
```

old:
```ts
  actor: { label: "행위자", description: "저자·기관을 중심으로 본 연구 연결" },
```
new:
```ts
  entity: { label: "기관·저자", description: "기관과 저자를 노드로 본 인용 흐름·이동·공저 지도" },
```

Run: `npx vitest run tests/graph/mode-copy.test.ts`
Expected: PASS(2 tests)

- [ ] **Step 4: singularity — actorLayout 삭제 + 주석 정정**

python으로 `const ACTOR_BAND_MID`부터 `const CONCEPT_HUB_R` 직전까지 잘라 낸다(밴드 상수·JSDoc·함수 본문·뒤 빈 줄):

```bash
PYTHONIOENCODING=utf-8 python - <<'PY'
p = "src/graph/singularity.ts"
s = open(p, encoding="utf-8", newline="").read()
a, b = "const ACTOR_BAND_MID", "const CONCEPT_HUB_R"
assert s.count(a) == 1 and s.count(b) == 1, (s.count(a), s.count(b))
i, j = s.index(a), s.index(b)
assert i < j
s = s[:i] + s[j:]
open(p, "w", encoding="utf-8", newline="").write(s)
print("ok")
PY
```

Edit 두 곳(구획 머리 주석):

old:
```ts
// 모드 배치 3종 (E-2 §1.6) — 전부 순수·결정적. geneology(기본)는 buildSectors/assignAngles가,
// cluster·actor·concept는 아래 함수가 사전 계산해 Map<id,{x,y}>로 고정 좌표를 낸다. 전환은 클라가 lerp.
```
new:
```ts
// 모드 배치 2종 (E-2 §1.6) — 전부 순수·결정적. geneology(기본)는 buildSectors/assignAngles가,
// cluster·concept는 아래 함수가 사전 계산해 Map<id,{x,y}>로 고정 좌표를 낸다. 전환은 클라가 lerp.
// (행위자 배치 actorLayout은 엔티티 지도가 대체하며 은퇴 — src/entity-map/*, 2026-09-24.)
```

Run: `grep -n "actor\|ACTOR" src/graph/singularity.ts`
Expected: `(행위자 배치 actorLayout은 엔티티 지도가 대체하며 은퇴 …)` 주석 한 줄만

- [ ] **Step 5: singularity 테스트 — actor 케이스 삭제**

Edit(import 줄):

old:
```ts
import { clusterLayout, actorLayout, conceptLayout } from "@/graph/singularity";
```
new:
```ts
import { clusterLayout, conceptLayout } from "@/graph/singularity";
```

python으로 `describe("actorLayout`부터 `describe("conceptLayout` 직전까지 잘라 낸다(4 케이스):

```bash
PYTHONIOENCODING=utf-8 python - <<'PY'
p = "tests/graph/singularity.test.ts"
s = open(p, encoding="utf-8", newline="").read()
a, b = 'describe("actorLayout', 'describe("conceptLayout'
assert s.count(a) == 1 and s.count(b) == 1, (s.count(a), s.count(b))
i, j = s.index(a), s.index(b)
assert i < j
s = s[:i] + s[j:]
open(p, "w", encoding="utf-8", newline="").write(s)
print("ok")
PY
```

Run: `npx vitest run tests/graph/singularity.test.ts`
Expected: PASS(삭제 전보다 4 tests 적다. `bundleGroups — Area 쌍 집계` describe는 그대로 통과)

- [ ] **Step 6: graph3-client — import**

Edit:

old:
```tsx
  seriateAreas, buildSectors, assignAngles, actorLayout, conceptLayout, matchNodes, dockItems,
```
new:
```tsx
  seriateAreas, buildSectors, assignAngles, conceptLayout, matchNodes, dockItems,
```

Edit:

old:
```tsx
import { AnchorLegend } from "./anchor-legend";
```
new:
```tsx
import { AnchorLegend } from "./anchor-legend";
import { EntityMapClient } from "./entity-map-client"; // 엔티티 지도(T9) — mode === "entity" 조기 반환에서만 렌더
import { parseEntityUrl } from "./entity-map-ui";
```

- [ ] **Step 7: graph3-client — 모드 주석·?mode= 시딩**

Edit:

old:
```tsx
  // ── 모드 4종(§1.6 Task 9): 계보(기본)·군집·행위자·개념 ──
  //   비계보 모드는 사전 배치(actor/conceptLayout 순수 함수·cluster는 API)로 고정 좌표를 낸다.
```
new:
```tsx
  // ── 모드 5종(§1.6 Task 9 · 엔티티 지도 T9): 계보(기본)·군집·기관·저자(entity)·개념·출처 ──
  //   비계보 논문 모드는 사전 배치(conceptLayout 순수 함수·cluster는 API)로 고정 좌표를 낸다.
  //   entity는 논문 노드가 없는 별개 지도다 — 아래 return 직전 조기 반환이 EntityMapClient 하나만 그린다.
```

Edit:

old:
```tsx
  //   조합 순서 mode→task→focus 중 첫 단계 — task 격리는 geneology 전제라 concept/cluster/actor만 반영한다.
```
new:
```tsx
  //   조합 순서 mode→task→focus 중 첫 단계 — task 격리는 geneology 전제라 concept/cluster/entity/venue만 반영한다.
```

Edit:

old:
```tsx
    if (m === "concept" || m === "cluster" || m === "actor" || m === "venue") setMode(m);
```
new:
```tsx
    if (m === "concept" || m === "cluster" || m === "entity" || m === "venue") setMode(m);
```

- [ ] **Step 8: graph3-client — actor 메모 두 개와 그리기 블록 삭제(python, 고유 표지 사이)**

세 표지 쌍은 작성 시점에 각각 정확히 1회 나타난다(`grep -cF`로 확인함). 블록이 수십 줄이라 Edit old 문자열로 옮겨 적지 않고 표지 사이를 잘라 낸다.

```bash
PYTHONIOENCODING=utf-8 python - <<'PY'
p = "src/app/graph/graph3-client.tsx"
s = open(p, encoding="utf-8", newline="").read()
cuts = [
    # actorPos useMemo(조직 각도 평균·피인용 밴드) — 다음 블록 concept 배치 주석 직전까지
    ("  // actor 배치(§1.6): 조직 각도=", "  // concept 배치(§1.6)"),
    # actorOrgGroups useMemo(조직 hull·조직 간 번들) — modeTargets 주석 직전까지
    ("  // 조직 hull·조직 간 번들(actor 모드 전용", "  // 현 모드의 목표 좌표(id→{x,y})"),
    # onRenderFramePre의 행위자 모드 크롬(조직 hull·번들·라벨) — 개념 모드 크롬 직전까지
    ("          // ── 행위자 모드 크롬(§1.6 Step 3)", "          // ── 개념 모드 크롬(§1.6 Step 3)"),
]
for a, b in cuts:
    assert s.count(a) == 1 and s.count(b) == 1, (a, s.count(a), b, s.count(b))
    i, j = s.index(a), s.index(b)
    assert i < j, (a, b)
    s = s[:i] + s[j:]
open(p, "w", encoding="utf-8", newline="").write(s)
print("ok")
PY
```

Expected: `ok`. `convexHull` import는 존치한다(개념/군집 크롬이 계속 쓴다 — `grep -n "convexHull(" src/app/graph/graph3-client.tsx`에 한 줄 이상 남는다).

- [ ] **Step 9: graph3-client — modeTargets·전환 effect**

Edit:

old:
```tsx
    if (mode === "geneology") return null;
    const src = mode === "cluster" ? clusterPos : mode === "actor" ? actorPos : mode === "venue" ? venuePos : conceptPos;
```
new:
```tsx
    if (mode === "geneology" || mode === "entity") return null; // entity는 ForceGraph2D 자체가 없다(T9 조기 반환)
    const src = mode === "cluster" ? clusterPos : mode === "venue" ? venuePos : conceptPos;
```

Edit:

old:
```tsx
  }, [mode, clusterPos, actorPos, venuePos, conceptPos, graph, layout]);
```
new:
```tsx
  }, [mode, clusterPos, venuePos, conceptPos, graph, layout]);
```

Edit(모드 전환 감지 effect 머리):

old:
```tsx
    if (prevModeRef.current === mode) return;
    prevModeRef.current = mode;
    if (reducedMotion) { modeTransitionRef.current = null; return; }
```
new:
```tsx
    if (prevModeRef.current === mode) return;
    const prevMode = prevModeRef.current;
    prevModeRef.current = mode;
    // 엔티티 지도(T9)는 논문 노드가 없다 — 들고 날 때 lerp 없이 즉시, 전환 잠금도 풀어 둔다.
    //   들어갈 때 fgReady를 내린다: ForceGraph2D가 언마운트되고, 돌아와 새 인스턴스가 마운트되면 ref 콜백이
    //   다시 true로 올려 힘 해제 effect([graph, fgReady, layout])가 새 인스턴스에 다시 돈다(기본 d3 힘 잔존 방지).
    if (mode === "entity") setFgReady(false);
    if (reducedMotion || mode === "entity" || prevMode === "entity") {
      modeTransitionRef.current = null;
      interactionLockedRef.current = false;
      return;
    }
```

- [ ] **Step 10: graph3-client — 모드 세그먼트를 JSX 상수로 빼고, entity면 조기 반환**

Edit A(컨트롤 창 안 [1] 블록 → 상수 참조):

old:
```tsx
        {/* [1] 모드 세그먼트(§1.6 Task 9): 계보·군집·행위자·개념. 전환 시 800ms lerp·상호작용 잠금. */}
        <div style={{ display: "flex", gap: 4 }}>
          {(["geneology", "cluster", "actor", "concept", "venue"] as const).map((m) => (
            <button
              key={m}
              onClick={() => { if (m !== mode) { markPointer(); setMode(m); } }}
              style={{
                ...btn, flex: 1, padding: "6px 4px", fontSize: 11,
                background: mode === m ? "#1e2a52" : btn.background,
                border: `1px solid ${mode === m ? "var(--accent-teal)" : "var(--border)"}`,
                color: mode === m ? "var(--accent-teal)" : btn.color,
              }}
            >
              {GRAPH_MODE_COPY[m].label}
            </button>
          ))}
        </div>
        <div style={{ marginTop: 5, fontSize: 11, lineHeight: 1.35, color: "var(--muted)" }}>
          {GRAPH_MODE_COPY[mode].description}
        </div>
```
new:
```tsx
        {/* [1] 모드 세그먼트(§1.6 Task 9): 계보·군집·기관·저자·개념·출처. 전환 시 800ms lerp·상호작용 잠금. JSX는 modeSegment 상수. */}
        {modeSegment}
```

Edit B(메인 `return (` 직전 — `centerFirstMatch` 끝과 붙어 있어 유일하다):

old:
```tsx
    markPointer();
  };

  return (
    <div
      style={{ flex: 1, position: "relative" }}
```
new:
```tsx
    markPointer();
  };

  // 모드 세그먼트 + 설명(엔티티 지도 T9) — 논문 지도 컨트롤 창 [1]과 엔티티 지도 범례 창 머리가 같은 JSX를 쓴다.
  //   값·스타일은 T9 전 [1] 블록 그대로(세 번째 버튼이 entity로 바뀐 것만 다르다).
  const modeSegment = (
    <>
      <div style={{ display: "flex", gap: 4 }}>
        {(["geneology", "cluster", "entity", "concept", "venue"] as const).map((m) => (
          <button
            key={m}
            onClick={() => { if (m !== mode) { markPointer(); setMode(m); } }}
            style={{
              ...btn, flex: 1, padding: "6px 4px", fontSize: 11,
              background: mode === m ? "#1e2a52" : btn.background,
              border: `1px solid ${mode === m ? "var(--accent-teal)" : "var(--border)"}`,
              color: mode === m ? "var(--accent-teal)" : btn.color,
            }}
          >
            {GRAPH_MODE_COPY[m].label}
          </button>
        ))}
      </div>
      <div style={{ marginTop: 5, fontSize: 11, lineHeight: 1.35, color: "var(--muted)" }}>
        {GRAPH_MODE_COPY[mode].description}
      </div>
    </>
  );

  // 엔티티 지도(스펙 §5): 기관|저자가 노드인 별개 지도 — ForceGraph2D·논문 컨트롤·카드·통계·도크 대신 EntityMapClient 하나.
  //   훅은 전부 이 위에서 이미 불렸다(조기 반환은 이 자리여야 한다 — 훅 순서 불변, 이 아래 JSX에는 훅이 없다).
  //   lens·layout 초기값은 URL(?lens=&layout=)에서. SSR 첫 렌더는 mode가 geneology라 이 분기에 오지 않는다.
  if (mode === "entity") {
    const init = parseEntityUrl(typeof window === "undefined" ? "" : window.location.search);
    return (
      <div style={{ flex: 1, position: "relative" }}>
        <EntityMapClient initialLens={init.lens} initialLayout={init.layout} modeSegment={modeSegment} />
      </div>
    );
  }

  return (
    <div
      style={{ flex: 1, position: "relative" }}
```

훅 순서 불변식 확인:

Run: `awk '/^  const modeSegment = \(/{f=1} f && /^}/{exit} f && /use(State|Effect|Memo|Ref|Callback|LayoutEffect|Router)\(/ {print NR": "$0}' src/app/graph/graph3-client.tsx`
Expected: 출력 없음(modeSegment부터 Graph3Client 닫는 `}`까지 훅 호출 0 — 조기 반환이 훅 순서를 바꾸지 않는다)

- [ ] **Step 11: graph3-client — 잔여 actor 0 확인**

Run: `grep -n "actor\|행위자\|actorPos\|actorOrgGroups" src/app/graph/graph3-client.tsx`
Expected: 출력 없음

Run: `grep -rn '"actor"' src --include=*.ts --include=*.tsx`
Expected: `src/db/schema.ts`의 `text("actor", …)` 줄과 `src/app/concepts/concept-change-log.tsx`의 `TimelineRow["actor"]`만(감사 원장 열 이름 — 모드와 무관)

- [ ] **Step 12: area-legend 주석·테스트의 actor 언급 정정**

`src/graph/area-legend.ts` Edit:

old:
```ts
 *   · cluster·actor·concept: 채움이 항상 anchorHue → 항상 표시.
```
new:
```ts
 *   · cluster·concept: 채움이 항상 anchorHue → 항상 표시. (entity는 논문 범례를 그리지 않는다 — 자체 범례 entity-map-legend.)
```

`tests/graph/area-legend.test.ts` Edit 세 곳:

old:
```ts
  // 모드 목록은 graph3-client의 mode 유니온(geneology·cluster·actor·concept·venue)을 반영한다.
```
new:
```ts
  // 모드 목록은 graph3-client의 mode 유니온(geneology·cluster·entity·concept·venue)을 반영한다 — entity는 이 범례를 그리지 않는다.
```

old:
```ts
  it("군집·행위자·개념은 항상 표시한다(채움이 무조건 anchorHue)", () => {
    for (const m of ["cluster", "actor", "concept"]) {
```
new:
```ts
  it("군집·개념은 항상 표시한다(채움이 무조건 anchorHue)", () => {
    for (const m of ["cluster", "concept"]) {
```

- [ ] **Step 13: terms.ts 주석의 낡은 모드명 정정(2차 판정)**

`src/app/terms.ts`는 CRLF 파일이다 — Edit 도구로 한 줄만 고친다(6행, JSDoc 머리 주석).

old:
```ts
 *   행위자·개념·출처)은 지도 안 콘텐츠 어휘(은유·컨셉 자산)라 이번 범위에서 영어화하지 않는다.
```
new:
```ts
 *   기관·저자·개념·출처)은 지도 안 콘텐츠 어휘(은유·컨셉 자산)라 이번 범위에서 영어화하지 않는다.
```

Run: `grep -n "행위자" src/app/terms.ts`
Expected: 출력 없음

- [ ] **Step 14: retired-names에 은퇴 토큰 추가**

`tests/jobs/retired-names.test.ts` Edit 두 곳:

old:
```ts
// 앵커 묶음 T9가 더한 9개 — 내 Area 층(my_areas·task_area_map 표 · 시드 · 노드 칸 이름). 소속은 anchors + 읽기 시 계산(src/anchors/load.ts)이다.
```
new:
```ts
// 앵커 묶음 T9가 더한 9개 — 내 Area 층(my_areas·task_area_map 표 · 시드 · 노드 칸 이름). 소속은 anchors + 읽기 시 계산(src/anchors/load.ts)이다.
// 엔티티 지도 T9가 더한 3개 — 행위자 모드(actorLayout 배치 · actorPos · actorOrgGroups 조직 hull/번들). 대체는 src/entity-map/*·entity-map-client.
// bundleGroups는 넣지 않는다 — 계보 모드 L0 Area 번들(graph3-client bundles memo)이 계속 쓴다.
```

old:
```ts
myAreaName|myAreaHue|myAreaSlug)\b|weekly-run
```
new:
```ts
myAreaName|myAreaHue|myAreaSlug|actorLayout|actorOrgGroups|actorPos)\b|weekly-run
```

- [ ] **Step 15: 관련 테스트·타입 검사**

Run: `npx vitest run tests/graph tests/jobs/retired-names.test.ts tests/home/entity-map-legend-render.test.tsx tests/home/entity-map-card-render.test.tsx tests/home/entity-map-ui.test.ts`
Expected: 전부 PASS. `src·scripts의 코드에 은퇴 이름이 0건`이 초록이어야 한다. 남은 `actorLayout` 언급은 singularity 주석 줄뿐이고 주석 줄은 세지 않는다(R41).

Run: `npx tsc --noEmit 2>&1 | grep -v "^.next/types"`
Expected: 출력 없음. 흔한 실패와 원인: `"actor"`가 남은 리터럴 배열(TS2322) → Step 7·10을 다시 본다. `actorPos` 미정의 → Step 8·9를 다시 본다.

- [ ] **Step 16: 커밋**

```bash
printf '%s\n' \
  "feat(graph): 행위자 모드 → 엔티티 지도(기관·저자) 분기 + actor 배치·조직 껍질·번들 삭제" \
  "" \
  "GraphMode actor → entity(라벨 기관·저자). mode === entity면 graph3-client가 return 직전 조기 반환으로" \
  "EntityMapClient 하나만 그린다(모드 세그먼트는 modeSegment 상수로 공유). 진입·이탈은 lerp 없이 즉시, fgReady를" \
  "내려 복귀 시 힘 해제 effect를 다시 돌린다. actorLayout·actorPos·actorOrgGroups 은퇴(retired-names 토큰 추가)." \
  "bundleGroups는 계보 L0 번들이 계속 써서 존치." \
  "" \
  "Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>" \
  > .superpowers/sdd/2026-09-24-plan-entity-map/cm-T9.txt
git add src/graph/mode-copy.ts src/app/graph/graph3-client.tsx src/graph/singularity.ts src/graph/area-legend.ts src/app/terms.ts \
  tests/graph/mode-copy.test.ts tests/graph/singularity.test.ts tests/graph/area-legend.test.ts tests/jobs/retired-names.test.ts
git commit -F .superpowers/sdd/2026-09-24-plan-entity-map/cm-T9.txt
```

- [ ] **Step 17: 수동 점검 넘김**

구현자는 보고에 "Task 7 Step 4 수동 점검 목록(14항목) 대기 — /graph 연결 완료"라고 적는다. dev 서버 재시작(라우트 추가)은 사용자 몫이다(Global Constraints).

---

### Task 10: 전량 검증

**Files:** 없음(검증만. 실패하면 원인 파일이 속한 태스크로 돌아가 고친다)

**Interfaces:** 없음

- [ ] **Step 1: 전량 테스트(백그라운드·로그 파일)**

Run(백그라운드): `npx vitest run --maxWorkers=4 > /tmp/vitest-full.log 2>&1`
끝나면 Run: `tail -n 20 /tmp/vitest-full.log`
Expected:
- `Test Files  N passed (N)`, 실패 0. N = 326(기준선) + 10(신규: `tests/entity-map/{edges,time-layout,hull,force-layout,build,load}.test.ts` 6 · `tests/api/entity-map-route.test.ts` · `tests/home/entity-map-ui.test.ts` · `tests/home/entity-map-{legend,card}-render.test.tsx` 2) = **336**(다른 초안이 파일을 더 만들었으면 그만큼 더)
- `Tests  M passed (M)`, 실패 0. M = 3363 − 4(actorLayout 케이스 삭제) + 1(mode-copy entity 케이스) + 12(Task 8 렌더) + Task 1~6 신규 수. 따라서 **M > 3363**(증가만)이다.
- 실패가 있으면 `grep -n "FAIL\|✗\|×" /tmp/vitest-full.log | head -40`으로 파일을 특정하고 해당 태스크의 단계로 돌아간다. PGlite 타임아웃처럼 인프라가 원인으로 보이면 그 파일만 `npx vitest run <경로>`로 다시 돌려 재현 여부부터 가린다.

- [ ] **Step 2: 타입 검사**

Run: `npx tsc --noEmit 2>&1 | grep -v "^.next/types"`
Expected: 출력 없음(`npx tsc --noEmit` 원출력은 이미 알려진 `.next/types` 2줄뿐)

- [ ] **Step 3: 결정론·클라 번들 규율·은퇴 토큰 grep**

Run: `grep -rn "localeCompare\|Math.random" src/entity-map src/app/graph/entity-map-*.ts src/app/graph/entity-map-*.tsx`
Expected: 출력 없음

Run: `grep -n "^import" src/app/graph/entity-map-client.tsx src/app/graph/entity-map-legend.tsx src/app/graph/entity-map-card.tsx src/app/graph/entity-map-ui.ts | grep -v "react\|@/entity-map/types\|@/entity-map/vocab\|@/entity-map/edges\|@/entity-map/time-layout\|@/entity-map/hull\|@/graph/force-config\|@/anchors/palette\|@/app/nav-back\|\./entity-map-\|\./card-shell"`
Expected: 출력 없음(클라 파일은 DB·서버 모듈(`@/entity-map/load`·`@/entity-map/build`·`@/db/*`)을 import하지 않는다. `time-layout`·`hull`은 DB 0 순수 모듈이라 허용 — Task 7이 `yearX`·`poleY`·`hullLabelAnchor`를 읽는다)

Run: `grep -rn "actorLayout\|actorOrgGroups\|actorPos" src scripts | grep -v "^\S*:\s*//"`
Expected: 출력 없음(singularity의 은퇴 기록 주석 한 줄은 grep -v가 거른다)

- [ ] **Step 4: 작업 트리 확인**

Run: `git status --short src tests`
Expected: 출력 없음(Task 7~9 변경이 모두 커밋됨). `.claude/`·`output/`·`.superpowers/`·`docs/superpowers/plans/…`는 추적하지 않는 파일로 남아도 되고 add하지 않는다.

- [ ] **Step 5: (고친 것이 있을 때만) 커밋**

Step 1~3에서 고친 파일이 있을 때만 커밋한다. 없으면 이 단계는 건너뛴다. 고쳤다면 Task 1~9 커밋과 같은 형식을 지킨다:
1. 메시지 파일 `.superpowers/sdd/2026-09-24-plan-entity-map/cm-T10.txt`를 bash `printf '%s\n'`로 쓴다 — 첫 줄 `fix(entity-map): `(원인 요약 한 줄), 빈 줄, 무엇이 왜 깨졌고 어떻게 고쳤는지 두세 줄, 빈 줄, 마지막 줄 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`.
2. `git add`에 고친 파일 경로를 하나씩 적는다(`.`·`-A` 금지, `.claude/`·`storage/`·`output/`·`.superpowers/` 금지).
3. `git commit -F .superpowers/sdd/2026-09-24-plan-entity-map/cm-T10.txt`.

- [ ] **Step 6: 보고**

코디네이터에게 보고할 내용: 테스트 파일 수·테스트 수(`tail`의 두 줄 그대로), tsc 결과, Step 3 grep 결과, 수동 점검 목록(Task 7 Step 4) 대기, dev 서버 재시작 필요(라우트 `/api/graph/entity` 추가). ARCHITECTURE §5 배너는 코디네이터 몫이라 건드리지 않는다.
