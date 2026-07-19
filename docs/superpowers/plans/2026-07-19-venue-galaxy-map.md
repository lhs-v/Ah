# 출처 지도(은하수) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 지도에 5번째 모드 "출처(venue)"를 추가한다 — 논문 노드가 출처 레인×시간축(은하수 띠)으로 흐르고, 출처 클릭 시 인사이트 카드, 동적 효과 4종.

**Architecture:** 순수 배치 함수(`venueLayout`)를 `singularity.ts`에 추가하고(actorLayout·conceptLayout과 동형), `graph3-client.tsx`의 기존 모드 시스템을 확장(mode 유니온·modeTargets·직교 draw 분기)한다. 노드는 논문 유지(id 연속성 → 기존 전이 lerp 재사용). 데이터는 노드 기존 필드(venueSlug·t) + 클라 매 렌더 재집계(저장·캐시 0). 새 파일은 순수 로직 2개(레인 구성·클릭 카드 집계)뿐.

**Tech Stack:** Next.js 16·React·react-force-graph-2d(캔버스 2D)·Drizzle(읽기 재사용)·Vitest.

**절대 조건 (스펙):** ① 파편화 금지(기존 파일 확장·복제 0) ② 기존 4모드 무손상(회귀 테스트) ③ 진화 안전(Area/method 읽기만·매 렌더 재집계·캐시 0). 스펙: `docs/superpowers/specs/2026-07-19-venue-galaxy-map-design.md`.

---

## File Structure

**신규 (순수 로직 + 테스트):**
- `src/graph/venue-lanes.ts` — 레인 구성 순수 함수(`buildVenueLanes`): 편수 임계로 명명/소수/미게재 3구분·동적 승격. + `src/graph/venue-lanes.test.ts`.
- `src/insights/venue-card.ts` — 출처 클릭 카드 집계 순수 함수(`buildVenueCard`): 편수·연도범위·하중·대표작·오가는 출처. + `tests/insights/venue-card.test.ts`.
- `venueLayout`은 `src/graph/singularity.ts`에 **함수 추가**(파일 신규 아님) + `tests/graph/venue-layout.test.ts`.

**확장:**
- `src/graph/singularity.ts` — `venueLayout` 추가.
- `src/app/graph/graph3-client.tsx` — mode 유니온에 "venue"·셀렉터·venuePos·modeTargets·직교 draw 분기·좌측 라벨·시간축·동적 효과 4종·출처 클릭 카드.
- `src/graph/query2.ts` — (필요 시만) 노드 필드 확인. venueSlug·t 이미 있음 → 확장 최소.

**재사용(수정 없이):** 전이 엔진(modeTransitionRef)·점화·검색·Area 격리·`venue-lens.ts`(loadPct 참고).

---

## Task 1: 레인 구성 순수 함수 (buildVenueLanes)

논문 목록 → 3레인 동적 구성. 편수 임계 ≥3편=명명(각 자기 레인)·1~2편=소수 기타(한 레인)·null=미게재(맨 아래). 하드코딩 0.

**Files:**
- Create: `src/graph/venue-lanes.ts`
- Test: `src/graph/venue-lanes.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// src/graph/venue-lanes.test.ts
import { describe, it, expect } from "vitest";
import { buildVenueLanes, NAMED_LANE_MIN } from "./venue-lanes";

type P = { id: string; venueSlug: string | null; venueShort: string | null };
const mk = (slug: string | null, short: string | null, n: number, base = 0): P[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${slug ?? "none"}-${base + i}`, venueSlug: slug, venueShort: short }));

describe("buildVenueLanes", () => {
  it("편수 임계 3+ 는 명명 레인(각 자기 레인), 편수순", () => {
    const lanes = buildVenueLanes([...mk("neurips", "NeurIPS", 5), ...mk("iclr", "ICLR", 3)]);
    const named = lanes.filter((l) => l.kind === "named");
    expect(named.map((l) => l.slug)).toEqual(["neurips", "iclr"]);
    expect(named[0].count).toBe(5);
  });
  it("1~2편은 소수 기타 한 레인으로 묶고 개별 출처 보존", () => {
    const lanes = buildVenueLanes([...mk("cvpr", "CVPR", 2), ...mk("emnlp", "EMNLP", 1)]);
    const minor = lanes.find((l) => l.kind === "minor")!;
    expect(minor.count).toBe(3);
    expect(minor.members.map((m) => m.slug).sort()).toEqual(["cvpr", "emnlp"]);
    expect(lanes.some((l) => l.kind === "named")).toBe(false);
  });
  it("미게재(null)는 항상 맨 아래 레인", () => {
    const lanes = buildVenueLanes([...mk("neurips", "NeurIPS", 4), ...mk(null, null, 6)]);
    expect(lanes[lanes.length - 1].kind).toBe("unpublished");
    expect(lanes[lanes.length - 1].count).toBe(6);
  });
  it("동적 승격/강등: 2편이면 minor, 3편이면 named로 이동", () => {
    expect(buildVenueLanes(mk("x", "X", 2)).find((l) => l.slug === "x")).toBeUndefined(); // named 아님
    expect(buildVenueLanes(mk("x", "X", 2)).find((l) => l.kind === "minor")!.members[0].slug).toBe("x");
    expect(buildVenueLanes(mk("x", "X", 3)).find((l) => l.kind === "named")!.slug).toBe("x");
  });
  it("빈 입력·전부 미게재도 안전", () => {
    expect(buildVenueLanes([])).toEqual([]);
    const all = buildVenueLanes(mk(null, null, 3));
    expect(all).toHaveLength(1);
    expect(all[0].kind).toBe("unpublished");
  });
  it("NAMED_LANE_MIN 은 3(임계 단일 원천)", () => {
    expect(NAMED_LANE_MIN).toBe(3);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/graph/venue-lanes.test.ts`
Expected: FAIL — "buildVenueLanes is not a function" (모듈 없음)

- [ ] **Step 3: Write minimal implementation**

```typescript
// src/graph/venue-lanes.ts
/** 출처 레인 동적 구성(스펙 §레인 구성, 07-19) — 하드코딩 0, 매 렌더 재집계.
 * 편수 임계 ≥3편=명명(각 자기 레인)·1~2편=소수 기타(한 레인)·null=미게재(맨 아래). */

/** 명명 레인 편수 임계 — 이 값 이상이면 자기 레인, 미만이면 소수 기타로 강등(단일 원천). */
export const NAMED_LANE_MIN = 3;

export type VenuePaper = { id: string; venueSlug: string | null; venueShort: string | null };
export type VenueLane =
  | { kind: "named"; slug: string; short: string; count: number; ids: string[] }
  | { kind: "minor"; count: number; members: { slug: string; short: string; count: number }[]; ids: string[] }
  | { kind: "unpublished"; count: number; ids: string[] };

export function buildVenueLanes(papers: VenuePaper[]): VenueLane[] {
  const byVenue = new Map<string, VenuePaper[]>(); // slug → papers (게재만)
  const unpublished: VenuePaper[] = [];
  for (const p of papers) {
    if (p.venueSlug == null) { unpublished.push(p); continue; }
    const arr = byVenue.get(p.venueSlug) ?? [];
    arr.push(p);
    byVenue.set(p.venueSlug, arr);
  }
  const named: VenueLane[] = [];
  const minorMembers: { slug: string; short: string; count: number }[] = [];
  const minorIds: string[] = [];
  for (const [slug, ps] of byVenue) {
    const short = ps[0].venueShort ?? slug;
    if (ps.length >= NAMED_LANE_MIN) {
      named.push({ kind: "named", slug, short, count: ps.length, ids: ps.map((p) => p.id) });
    } else {
      minorMembers.push({ slug, short, count: ps.length });
      minorIds.push(...ps.map((p) => p.id));
    }
  }
  // 명명 레인 편수 내림차순(동률은 slug 오름 — 결정적)
  named.sort((a, b) => (b as { count: number }).count - (a as { count: number }).count || (a as { slug: string }).slug.localeCompare((b as { slug: string }).slug));
  const lanes: VenueLane[] = [...named];
  if (minorMembers.length > 0) {
    minorMembers.sort((a, b) => b.count - a.count || a.slug.localeCompare(b.slug));
    lanes.push({ kind: "minor", count: minorIds.length, members: minorMembers, ids: minorIds });
  }
  if (unpublished.length > 0) {
    lanes.push({ kind: "unpublished", count: unpublished.length, ids: unpublished.map((p) => p.id) }); // 항상 맨 아래
  }
  return lanes;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run src/graph/venue-lanes.test.ts`
Expected: PASS (6 tests)

- [ ] **Step 5: Commit**

```bash
git add src/graph/venue-lanes.ts src/graph/venue-lanes.test.ts
# 커밋은 프로젝트 관례(Write로 .git/CM → python 바이트 검사 → git commit -F). 메시지:
# "feat: 출처 레인 동적 구성 순수 함수 (venue-lanes)"
```

---

## Task 2: 배치 순수 함수 (venueLayout)

레인 구성 + 논문 목록 → 각 논문의 {x,y}. x=시간 정규화, y=레인 위치. actorLayout·conceptLayout과 동형.

**Files:**
- Modify: `src/graph/singularity.ts` (함수 추가 — 파일 끝, conceptLayout 다음)
- Test: `tests/graph/venue-layout.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/graph/venue-layout.test.ts
import { describe, it, expect } from "vitest";
import { venueLayout } from "@/graph/singularity";
import { buildVenueLanes } from "@/graph/venue-lanes";

type N = { id: string; venueSlug: string | null; venueShort: string | null; t: number | null };
const n = (id: string, slug: string | null, t: number | null): N => ({ id, venueSlug: slug, venueShort: slug, t });

describe("venueLayout", () => {
  it("모든 논문에 좌표를 준다(폴백 미진입 보장)", () => {
    const nodes = [n("a", "neurips", 2020), n("b", "neurips", 2021), n("c", "neurips", 2022), n("d", null, 2023)];
    const lanes = buildVenueLanes(nodes);
    const pos = venueLayout(nodes, lanes, { timeMin: 2020, timeMax: 2023, width: 1000, height: 600 });
    for (const nd of nodes) expect(pos.has(nd.id)).toBe(true);
  });
  it("x는 시간에 단조 증가(과거 왼쪽·최신 오른쪽)", () => {
    const nodes = [n("old", "neurips", 2015), n("mid", "neurips", 2020), n("new", "neurips", 2025)];
    const lanes = buildVenueLanes([...nodes, n("p2", "neurips", 2016)]); // neurips 4편→named
    const pos = venueLayout([...nodes, n("p2", "neurips", 2016)], lanes, { timeMin: 2015, timeMax: 2025, width: 1000, height: 600 });
    expect(pos.get("old")!.x).toBeLessThan(pos.get("mid")!.x);
    expect(pos.get("mid")!.x).toBeLessThan(pos.get("new")!.x);
  });
  it("t 없는 논문은 왼쪽 미상 존(timeMin보다 왼쪽)", () => {
    const nodes = [n("dated", "neurips", 2020), n("p2", "neurips", 2021), n("p3", "neurips", 2022), n("undated", "neurips", null)];
    const lanes = buildVenueLanes(nodes);
    const pos = venueLayout(nodes, lanes, { timeMin: 2020, timeMax: 2022, width: 1000, height: 600 });
    expect(pos.get("undated")!.x).toBeLessThan(pos.get("dated")!.x);
  });
  it("전 논문 동일 시점도 0 나눗셈 없이 유한 좌표", () => {
    const nodes = [n("a", "neurips", 2020), n("b", "neurips", 2020), n("c", "neurips", 2020)];
    const lanes = buildVenueLanes(nodes);
    const pos = venueLayout(nodes, lanes, { timeMin: 2020, timeMax: 2020, width: 1000, height: 600 });
    for (const nd of nodes) { const p = pos.get(nd.id)!; expect(Number.isFinite(p.x)).toBe(true); expect(Number.isFinite(p.y)).toBe(true); }
  });
  it("미게재 레인 논문은 y가 가장 아래(최대)", () => {
    const nodes = [n("np", "neurips", 2020), n("np2", "neurips", 2021), n("np3", "neurips", 2022), n("u", null, 2023)];
    const lanes = buildVenueLanes(nodes);
    const pos = venueLayout(nodes, lanes, { timeMin: 2020, timeMax: 2023, width: 1000, height: 600 });
    expect(pos.get("u")!.y).toBeGreaterThan(pos.get("np")!.y);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/graph/venue-layout.test.ts`
Expected: FAIL — "venueLayout is not exported"

- [ ] **Step 3: Write minimal implementation**

`src/graph/singularity.ts` 끝(conceptLayout 함수 다음)에 추가. 파일 상단에 이미 `type XY = { x: number; y: number }`가 있으면 재사용, 없으면 `{ x: number; y: number }` 인라인.

```typescript
// src/graph/singularity.ts 끝에 추가
import { type VenueLane } from "./venue-lanes";

const VENUE_UNDATED_X = -0.06; // 미상 존: 정규화 0~1 밖 왼쪽

/** 출처 지도 배치(스펙 §venueLayout, 07-19) — 순수·결정적. x=시간 정규화, y=레인 위치.
 * 레인 높이는 편수 비례(큰 레인 두껍게). 같은 레인·시점 논문은 y 소분산(id 해시 — 좌표 안정). */
export function venueLayout(
  nodes: { id: string; venueSlug: string | null; t: number | null }[],
  lanes: VenueLane[],
  opts: { timeMin: number; timeMax: number; width: number; height: number },
): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  if (lanes.length === 0) return out;
  const { timeMin, timeMax, width, height } = opts;
  const span = Math.max(1e-9, timeMax - timeMin); // 0 나눗셈 방어
  const totalCount = lanes.reduce((s, l) => s + l.count, 0) || 1;

  // 레인별 세로 구간(편수 비례 높이). 위→아래 순서(lanes 배열 순 — 미게재는 마지막).
  let yCursor = 0;
  const laneBand = new Map<VenueLane, { top: number; h: number }>();
  for (const lane of lanes) {
    const h = (lane.count / totalCount) * height;
    laneBand.set(lane, { top: yCursor, h });
    yCursor += h;
  }
  // id → 좌표
  const hash01 = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return ((h >>> 0) % 100000) / 100000; };
  const xOf = (t: number | null) => t == null ? VENUE_UNDATED_X * width : (((t - timeMin) / span) * 0.92 + 0.04) * width; // 좌우 4% 여백
  for (const lane of lanes) {
    const band = laneBand.get(lane)!;
    for (const id of lane.ids) {
      const node = nodes.find((x) => x.id === id);
      const t = node?.t ?? null;
      const jitter = (hash01(id) - 0.5) * band.h * 0.8; // 레인 안 세로 소분산
      out.set(id, { x: xOf(t), y: band.top + band.h / 2 + jitter });
    }
  }
  return out;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/graph/venue-layout.test.ts`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
git add src/graph/singularity.ts tests/graph/venue-layout.test.ts
# 메시지: "feat: 출처 지도 배치 순수 함수 venueLayout (레인×시간)"
```

---

## Task 3: 출처 클릭 카드 집계 (buildVenueCard)

출처 slug + 노드·링크 → 카드 데이터(편수·연도범위·하중 공급·대표작·오가는 출처). 순수 함수, 매 렌더/클릭 재집계.

**Files:**
- Create: `src/insights/venue-card.ts`
- Test: `tests/insights/venue-card.test.ts`

- [ ] **Step 1: Write the failing test**

```typescript
// tests/insights/venue-card.test.ts
import { describe, it, expect } from "vitest";
import { buildVenueCard } from "@/insights/venue-card";

type N = { id: string; title: string; venueSlug: string | null; venueShort: string | null; t: number | null; citationCount: number | null };
type L = { source: string; target: string; type: string; tier?: string };
const N = (id: string, slug: string | null, t: number, cc: number): N => ({ id, title: id.toUpperCase(), venueSlug: slug, venueShort: slug, t, citationCount: cc });

describe("buildVenueCard", () => {
  const nodes: N[] = [
    N("a", "neurips", 2017, 100), N("b", "neurips", 2020, 50), N("c", "neurips", 2023, 10),
    N("x", "iclr", 2019, 30), N("u", null, 2024, 5),
  ];
  const links: L[] = [
    { source: "x", target: "a", type: "cites", tier: "load" },   // iclr→neurips
    { source: "u", target: "a", type: "cites", tier: "load" },   // 미게재→neurips
    { source: "a", target: "x", type: "cites", tier: "load" },   // neurips→iclr
  ];
  it("편수·연도범위·최초/최신 논문", () => {
    const card = buildVenueCard("neurips", nodes, links)!;
    expect(card.count).toBe(3);
    expect(card.yearMin).toBe(2017);
    expect(card.yearMax).toBe(2023);
    expect(card.earliest.id).toBe("a");
    expect(card.latest.id).toBe("c");
  });
  it("대표작 = 피인용 top(citationCount 내림)", () => {
    const card = buildVenueCard("neurips", nodes, links)!;
    expect(card.topPapers[0].id).toBe("a"); // cc 100
  });
  it("오가는 출처: 순유입(받는)·순유출(주는) 집계", () => {
    const card = buildVenueCard("neurips", nodes, links)!;
    // neurips가 받는 load: iclr·미게재 각 1 = inflow. neurips가 주는: iclr 1 = outflow.
    expect(card.inflow.find((f) => f.slug === "iclr")!.n).toBe(1);
    expect(card.inflow.find((f) => f.slug === null)!.n).toBe(1); // 미게재
    expect(card.outflow.find((f) => f.slug === "iclr")!.n).toBe(1);
  });
  it("논문 없는 출처는 null", () => {
    expect(buildVenueCard("nonexistent", nodes, links)).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/insights/venue-card.test.ts`
Expected: FAIL — "buildVenueCard is not a function"

- [ ] **Step 3: Write minimal implementation**

```typescript
// src/insights/venue-card.ts
/** 출처 클릭 카드 집계(스펙 §출처 클릭, 07-19) — 순수·매 렌더/클릭 재집계, 캐시 0.
 * 편수·연도범위·최초/최신·대표작(피인용 top)·오가는 출처(load 간선 유입/유출). */

export type VenueCardNode = { id: string; title: string; venueSlug: string | null; venueShort: string | null; t: number | null; citationCount: number | null };
export type VenueCardLink = { source: string; target: string; type: string; tier?: string };
export type VenueFlow = { slug: string | null; short: string | null; n: number };
export type VenueCard = {
  slug: string;
  count: number;
  yearMin: number | null;
  yearMax: number | null;
  earliest: { id: string; title: string };
  latest: { id: string; title: string };
  topPapers: { id: string; title: string; citationCount: number | null }[];
  inflow: VenueFlow[];  // 이 출처를 인용하는(받는) 출처 top
  outflow: VenueFlow[]; // 이 출처가 인용하는(주는) 출처 top
};

export function buildVenueCard(slug: string, nodes: VenueCardNode[], links: VenueCardLink[]): VenueCard | null {
  const mine = nodes.filter((n) => n.venueSlug === slug);
  if (mine.length === 0) return null;
  const venueOf = new Map(nodes.map((n) => [n.id, n.venueSlug] as const));
  const shortOf = new Map(nodes.map((n) => [n.venueSlug, n.venueShort] as const));
  const dated = mine.filter((n) => n.t != null).sort((a, b) => (a.t! - b.t!));
  const byCite = [...mine].sort((a, b) => (b.citationCount ?? -1) - (a.citationCount ?? -1));

  // 오가는 출처: load 간선만. 이 출처 논문이 target이면 inflow(받음), source면 outflow(줌).
  const inflow = new Map<string | null, number>();
  const outflow = new Map<string | null, number>();
  const mineIds = new Set(mine.map((n) => n.id));
  for (const l of links) {
    if (l.type !== "cites" || l.tier !== "load") continue;
    if (mineIds.has(l.target)) { const s = venueOf.get(l.source) ?? null; if (s !== slug) inflow.set(s, (inflow.get(s) ?? 0) + 1); }
    if (mineIds.has(l.source)) { const s = venueOf.get(l.target) ?? null; if (s !== slug) outflow.set(s, (outflow.get(s) ?? 0) + 1); }
  }
  const toFlow = (m: Map<string | null, number>): VenueFlow[] =>
    [...m.entries()].map(([s, n]) => ({ slug: s, short: shortOf.get(s) ?? null, n })).sort((a, b) => b.n - a.n).slice(0, 3);

  return {
    slug,
    count: mine.length,
    yearMin: dated.length ? Math.floor(dated[0].t!) : null,
    yearMax: dated.length ? Math.floor(dated[dated.length - 1].t!) : null,
    earliest: dated.length ? { id: dated[0].id, title: dated[0].title } : { id: mine[0].id, title: mine[0].title },
    latest: dated.length ? { id: dated[dated.length - 1].id, title: dated[dated.length - 1].title } : { id: mine[0].id, title: mine[0].title },
    topPapers: byCite.slice(0, 3).map((n) => ({ id: n.id, title: n.title, citationCount: n.citationCount })),
    inflow: toFlow(inflow),
    outflow: toFlow(outflow),
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/insights/venue-card.test.ts`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add src/insights/venue-card.ts tests/insights/venue-card.test.ts
# 메시지: "feat: 출처 클릭 카드 집계 순수 함수 venue-card"
```

---

## Task 4: 모드 등록 — "venue" 5번째 모드 배선

graph3-client에 mode "venue" 추가·셀렉터·venuePos·modeTargets 배선. 아직 렌더는 geneology 폴백(직교 draw는 Task 5).

**Files:**
- Modify: `src/app/graph/graph3-client.tsx` (mode 유니온 675·?mode= 시딩 686·modeTargets 817~828·셀렉터)

- [ ] **Step 1: mode 유니온·시딩 확장**

`graph3-client.tsx:675` mode 타입에 `"venue"` 추가:
```typescript
const [mode, setMode] = useState<"geneology" | "cluster" | "actor" | "concept" | "venue">("geneology");
```
`:686` ?mode= 시딩에 venue 추가:
```typescript
    if (m === "concept" || m === "cluster" || m === "actor" || m === "venue") setMode(m);
```

- [ ] **Step 2: venuePos useMemo 추가**

`conceptPos` useMemo(`:764~769`) 다음에 추가. import는 파일 상단에 `import { buildVenueLanes } from "@/graph/venue-lanes";` 추가, singularity import에 `venueLayout` 추가.
```typescript
  // 출처 배치(스펙 §venueLayout, 07-19): 레인 구성 + venueLayout. active 논문만(§6.6 ①).
  const venueLanes = useMemo(() => {
    const papers = graph.nodes.filter((n) => n.kind === "paper" && n.mapStatus === "active");
    return buildVenueLanes(papers.map((n) => ({ id: n.id, venueSlug: n.venueSlug, venueShort: n.venueShort })));
  }, [graph]);
  const venuePos = useMemo(() => {
    const papers = graph.nodes.filter((n) => n.kind === "paper" && n.mapStatus === "active");
    const ts = papers.map((n) => n.t).filter((t): t is number => t != null);
    const timeMin = ts.length ? Math.min(...ts) : 2010, timeMax = ts.length ? Math.max(...ts) : 2025;
    return venueLayout(
      papers.map((n) => ({ id: n.id, venueSlug: n.venueSlug, t: n.t })),
      venueLanes,
      { timeMin, timeMax, width: 1600, height: 1000 }, // 그래프 좌표계(기존 R_MAX 900 스케일 감안 — 여유)
    );
  }, [graph, venueLanes]);
```

- [ ] **Step 3: modeTargets에 venue 추가**

`:819` src 선택에 venue 추가:
```typescript
    const src = mode === "cluster" ? clusterPos : mode === "actor" ? actorPos : mode === "venue" ? venuePos : conceptPos;
```
`:828` deps에 venuePos 추가: `[mode, clusterPos, actorPos, conceptPos, venuePos, graph, layout]`

- [ ] **Step 4: 모드 셀렉터에 "출처" 항목 추가**

모드 셀렉터 UI(기존 계보·군집·행위자·개념 버튼/셀렉트가 있는 곳)에 venue 항목 추가. grep으로 위치 확인:
Run: `grep -n "actor" src/app/graph/graph3-client.tsx | grep -i "행위자\|개념\|군집"`
찾은 셀렉터 목록에 `{ v: "venue", label: "출처" }` 형태로 한 항목 추가(기존 문법 그대로).

- [ ] **Step 5: 타입·SSR 확인 후 커밋**

Run: `npx tsc --noEmit` → EXIT 0
Run: dev 서버에서 `/graph?mode=venue` 200 확인(논문이 레인 위치로 흐르되 아직 직교 draw·라벨 없음 — geneology 캔버스에 좌표만 venue)
```bash
git add src/app/graph/graph3-client.tsx
# 메시지: "feat: 지도 venue 모드 등록·venuePos 배선 (직교 draw는 후속)"
```

---

## Task 5: 직교 캔버스 분기 — 회전 끔·코어 숨김·시간축·좌측 라벨

venue 모드일 때 draw 루프 분기. 회전 정지·배경 코어 숨김·시간축 눈금(하단)·좌측 고정 라벨+리더 라인.

**Files:**
- Modify: `src/app/graph/graph3-client.tsx` (프레임 루프 회전·배경 draw·onRenderFramePre/Post)

- [ ] **Step 1: 유휴 회전 끔**

프레임 루프의 회전 적용부(grep `회전` 또는 `rotation`)에 `modeRef.current !== "venue"` 가드 추가. 회전 각도를 좌표에 곱하는 지점에서 venue면 0(무회전).

- [ ] **Step 2: 배경 코어(블랙홀)·지평선 숨김**

배경 draw(코어 원·지평선 그리는 곳, grep `코어\|horizon\|지평선`)에 `if (modeRef.current === "venue") return;` 조기 반환 또는 조건 스킵.

- [ ] **Step 3: 시간축 눈금 + 좌측 라벨 draw**

`onRenderFramePost`(노드 위에 오버레이 그리는 훅) 또는 배경 draw에 venue 전용 블록 추가:
```typescript
    if (modeRef.current === "venue") {
      // 시간축 눈금(하단): venueLanes의 timeMin~timeMax를 tickLevels 어휘로.
      // 좌측 고정 라벨: named 레인만 화면 좌측 y에 출처명, 리더 선을 레인 발원지(최좌측 y)로.
      // (구현: ctx.fillText로 라벨, ctx.strokeStyle 얇은 선으로 리더. 좌표는 venuePos 최좌측 논문 y 평균.)
      drawVenueChrome(ctx, venueLanes, venuePos, { timeMin, timeMax });
    }
```
`drawVenueChrome`는 같은 파일 내 헬퍼 함수로(파편화 방지 — 별도 파일 X). named 레인마다: 좌측 x에 `lane.short` fillText + 그 레인 논문들의 최좌측 논문 좌표로 얇은 리더 라인. 하단에 연도 눈금.

- [ ] **Step 4: 검증**

Run: `npx tsc --noEmit` → EXIT 0
dev에서 `/graph?mode=venue`: 회전 없음·코어 없음·좌측 출처 라벨·하단 연도 눈금·논문이 레인에 배치 확인(육안).

- [ ] **Step 5: Commit**

```bash
git add src/app/graph/graph3-client.tsx
# 메시지: "feat: venue 모드 직교 캔버스(회전끔·코어숨김·시간축·좌측라벨)"
```

---

## Task 6: 출처 간 지식 흐름 간선 (레인 사이 곡선·상위만+토글)

load 간선을 venue쌍으로 집계해 레인 사이 곡선. 상위만 기본 + "전체 흐름" 토글. 무방향.

**Files:**
- Modify: `src/app/graph/graph3-client.tsx`

- [ ] **Step 1: venue쌍 흐름 집계 useMemo**

```typescript
  const venueFlows = useMemo(() => {
    const venueOf = new Map<string, string | null>();
    for (const n of graph.nodes) if (n.kind === "paper" && n.mapStatus === "active") venueOf.set(n.id, n.venueSlug);
    const pair = new Map<string, number>(); // "a|b"(정렬) → n
    for (const l of graph.links) {
      if (l.type !== "cites" || l.tier !== "load") continue;
      const s = venueOf.get(l.source), t = venueOf.get(l.target);
      if (s === undefined || t === undefined || s === t) continue;
      const [x, y] = [s ?? "∅", t ?? "∅"].sort();
      pair.set(`${x}|${y}`, (pair.get(`${x}|${y}`) ?? 0) + 1);
    }
    return [...pair.entries()].map(([k, n]) => ({ pair: k.split("|"), n })).sort((a, b) => b.n - a.n);
  }, [graph]);
  const [venueFlowAll, setVenueFlowAll] = useState(false); // 전체 흐름 토글(기본 상위만)
```

- [ ] **Step 2: 흐름 곡선 draw (venue 모드에서만)**

`drawVenueChrome` 안 또는 인접에서, `venueFlows`의 상위 N(기본 8, 토글 시 전체)을 레인 중심 사이 2차 베지어 곡선으로. 두께 = `2 * Math.log2(1 + n)`(bundleGroups 규격). 무방향(화살표 없음).

- [ ] **Step 3: "전체 흐름" 토글 버튼**

표시 그룹(내 흔적·통계 버튼 있는 곳)에 venue 모드 전용 토글 추가: `{modeRef.current === "venue" && <button onClick={() => setVenueFlowAll(v => !v)}>흐름 {venueFlowAll ? "전체" : "상위"}</button>}`.

- [ ] **Step 4: 검증**

dev `/graph?mode=venue`: 레인 사이 곡선(상위만), 토글 시 전체. tsc EXIT 0.

- [ ] **Step 5: Commit**

```bash
git add src/app/graph/graph3-client.tsx
# 메시지: "feat: venue 모드 출처 간 지식 흐름 간선(상위+토글·무방향)"
```

---

## Task 7: 출처 클릭 → 인사이트 카드

레인 라벨/배경 클릭 시 buildVenueCard로 카드 표시.

**Files:**
- Modify: `src/app/graph/graph3-client.tsx`

- [ ] **Step 1: 클릭 판정 + 카드 상태**

venue 모드에서 배경 클릭 시 y좌표로 레인 판정(venueLanes 밴드 역산) 또는 좌측 라벨 클릭. 상태 `const [venueCardSlug, setVenueCardSlug] = useState<string | null>(null);`. named 레인 클릭 시 그 slug 세팅.

- [ ] **Step 2: 카드 렌더**

`venueCardSlug`가 있으면 `buildVenueCard(slug, nodes, links)`로 계산해 패널 렌더(기존 노드 클릭 카드와 같은 위치 문법). 편수·연도범위·최초/최신·하중 공급%(venue-lens loadPct 참고)·대표작·오가는 출처(inflow/outflow)·읽은 비율 배지(localStorage). 소규모(minor)는 헤더+대표작만.

- [ ] **Step 3: 검증**

dev: 레인 클릭 → 카드 표시, 다른 레인 클릭 전환, 배경 클릭 해제. tsc EXIT 0.

- [ ] **Step 4: Commit**

```bash
git add src/app/graph/graph3-client.tsx
# 메시지: "feat: venue 모드 출처 클릭 인사이트 카드"
```

---

## Task 8: 동적 효과 4종 (개별 on/off)

별 표류·해류 입자·세력 맥동·시간 스윕. venue 모드 한정·저비용·개별 토글.

**Files:**
- Modify: `src/app/graph/graph3-client.tsx`

- [ ] **Step 1: 효과 토글 상태**

```typescript
  const [venueFx, setVenueFx] = useState({ drift: true, particles: true, pulse: true, sweep: true });
```

- [ ] **Step 2: 4종 draw (venue 모드·해당 토글 ON일 때만)**

프레임 루프/오버레이에서:
- **drift**: 별 좌표에 `Math.sin(now/1000 + hash)*소량` 미세 표류 + 알파 반짝임.
- **particles**: venueFlows 곡선 위에 진행 파라미터 `(now/2000) % 1` 위치 입자(굵은 흐름=입자 다수).
- **pulse**: 레인 밴드 높이/알파를 `1 + Math.sin(now/1500)*0.03` 맥동, 하중 큰 레인 밝게.
- **sweep**: 유휴 시 세로선 x=`((now/8000)%1)*width`가 지나며 근처 별 잠깐 밝힘.
- 성능: venue 모드에서만·입자 수 상한(흐름당 ≤3)·표류 진폭 소. now는 프레임 루프 시각 재사용.

- [ ] **Step 3: 효과 토글 UI**

표시 그룹에 venue 전용 4개 체크(별 표류·해류 입자·세력 맥동·시간 스윕). 기본 전부 ON.

- [ ] **Step 4: 검증**

dev `/graph?mode=venue`: 4종 동작·개별 끄기·성능(끊김 없음). tsc EXIT 0.

- [ ] **Step 5: Commit**

```bash
git add src/app/graph/graph3-client.tsx
# 메시지: "feat: venue 모드 동적 효과 4종(표류·입자·맥동·스윕·개별 토글)"
```

---

## Task 9: 기존 4모드 무손상 회귀 테스트 + 전체 검증

계보·군집·행위자·개념이 venue 추가 후에도 동일 동작. loadGraph2 반환 불변.

**Files:**
- Test: `tests/graph/mode-regression.test.ts` (또는 기존 관련 테스트 확인)

- [ ] **Step 1: 회귀 테스트 작성**

```typescript
// tests/graph/mode-regression.test.ts
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { loadGraph2 } from "@/graph/query2";
import { papers } from "@/db/schema";

describe("venue 모드 추가 후 기존 파이프라인 무손상", () => {
  it("loadGraph2 노드에 venue 노드가 추가되지 않는다(kind는 paper/concept/stub만)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([{ title: "P", status: "ready" }]);
    const g = await loadGraph2(db);
    for (const n of g.nodes) expect(["paper", "concept", "stub"]).toContain(n.kind);
  });
  it("노드에 venueSlug 필드가 존재(venue 배치 입력)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([{ title: "P", status: "ready" }]);
    const g = await loadGraph2(db);
    const paper = g.nodes.find((n) => n.kind === "paper")!;
    expect("venueSlug" in paper).toBe(true);
  });
});
```

- [ ] **Step 2: 회귀 테스트 실행**

Run: `npx vitest run tests/graph/mode-regression.test.ts`
Expected: PASS

- [ ] **Step 3: 전체 검증**

Run: `npx tsc --noEmit` → EXIT 0
Run: `npx vitest run` → 전량 PASS
dev 육안: `/graph`에서 계보·군집·행위자·개념·출처 5모드 전환이 부드럽게(논문 흐름), 각 모드 정상. `/graph?mode=venue` 진입·해제.

- [ ] **Step 4: 스펙·ROADMAP 이력 동기 + 커밋**

스펙 §, ROADMAP 결정 대기 4①을 "구현 완료"로 갱신.
```bash
git add tests/graph/mode-regression.test.ts docs/
# 메시지: "test: venue 모드 기존 파이프라인 무손상 회귀 + 스펙 이력 동기"
```

---

## Self-Review (계획 작성 후 점검)

- **스펙 커버리지**: 은하수 배치(T2)·동적 레인 3구분(T1)·노드=논문 흐름(T4)·직교 draw·회전끔·코어숨김·좌측라벨·시간축(T5)·지식 흐름 간선(T6)·출처 클릭 카드(T7)·동적 효과 4종(T8)·기존 모드 무손상(T9)·진화 안전(전 Task 매 렌더 재집계·저장0). **커버됨.** 분야 색 토글(기본 OFF)은 스펙상 "기본 색=안정 축"이라 T8 이후 선택 구현 — 별도 후속(MVP 제외 명시).
- **플레이스홀더**: 순수 함수 3개(T1~3)는 완전 코드. T5~8의 draw 세부는 캔버스 로직이라 헬퍼 시그니처·계산식 제시(TDD 대상 아닌 시각 — 육안 검증). "add error handling"류 없음.
- **타입 일관성**: `VenueLane`(T1)·`venueLayout`(T2)·`buildVenueCard`(T3) 시그니처가 T4~7 소비와 일치. `venueSlug`·`venueShort`·`t`는 query2 G2Node 기존 필드(조사 확인).
