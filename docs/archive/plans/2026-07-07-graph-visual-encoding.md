# 그래프 시각 인코딩 개선 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 연관성 그래프의 노드/엣지를 정보성 있게 만든다 — 노드 크기=연결도, 색 농도=반향수, 테두리=kind, 라벨=큰 노드만 별칭 상시 표시; 엣지 hover 툴팁 + 범례에 종류별 개수.

**Architecture:** `loadGraph`가 노드에 `degree`(연결도)·`reception`(반향수)·`alias`(별칭)를 추가로 실어 보낸다. 순수 함수 `nodeAlias(title)`와 지표 계산은 테스트 가능하게 분리. `GraphClient`는 이 값들을 크기/색농도/테두리/라벨로 매핑하고, 엣지 hover 시 종류·가중치를 툴팁으로, 범례에 종류별 개수를 표시한다. 분야 색(밀도 기반 군집)은 이번 범위 밖 — 데이터가 수십~수백 편으로 쌓이면 별도 작업.

**Tech Stack:** Next.js 16 App Router, TypeScript ESM, Drizzle ORM, PGlite(테스트), Vitest, react-force-graph-2d(canvas).

**참고 — 현재 상태(라이브 확인):** 그래프에 노드 17개·엣지 34개(전부 semantic)뿐. citation/wiki 엣지는 원천 데이터는 있으나 매칭이 안 돼 0개(별개 백로그). 이 계획은 "엣지가 뭔지/노드가 뭔지 시각적으로 안 보인다"는 문제를 UI로 해결한다.

---

## File Structure

- **Create** `src/graph/node-alias.ts` — 순수 함수 `nodeAlias(title: string): string`. 제목에서 짧은 별칭 추출(괄호 별칭 우선, 없으면 축약). 라벨 표시에 사용.
- **Modify** `src/graph/query.ts` — `GraphNode`에 `degree`·`reception`·`alias` 필드 추가; `loadGraph`가 엣지로 degree 계산, reception 카운트 조회, alias 부여.
- **Modify** `src/app/graph/graph-client.tsx` — 노드 크기/색농도/테두리/라벨 렌더, 엣지 hover 툴팁, 범례 종류별 개수.
- **Test** `tests/graph/node-alias.test.ts`, `tests/graph/query.test.ts`(기존에 케이스 추가).

---

## Task 1: 별칭 추출 순수 함수

**Files:**
- Create: `src/graph/node-alias.ts`
- Test: `tests/graph/node-alias.test.ts`

**설계:** 별칭 우선순위 — (1) 제목에 괄호 별칭이 있으면 그 안(예: "...(GPT-3)" → "GPT-3", "...(ELMo)" → "ELMo"). (2) 없으면 콜론 앞부분(예: "BERT: Pre-training..." → "BERT", "Adam: A Method..." → "Adam"). (3) 둘 다 없으면 제목을 단어 경계로 22자까지 자르고 넘치면 "…". 빈/미상 제목은 "(미상)".

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/graph/node-alias.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { nodeAlias } from "@/graph/node-alias";

describe("nodeAlias", () => {
  it("괄호 별칭을 우선 추출한다", () => {
    expect(nodeAlias("Language Models are Few-Shot Learners (GPT-3)")).toBe("GPT-3");
    expect(nodeAlias("Deep Contextualized Word Representations (ELMo)")).toBe("ELMo");
  });

  it("괄호가 없으면 콜론 앞부분을 쓴다", () => {
    expect(nodeAlias("BERT: Pre-training of Deep Bidirectional Transformers")).toBe("BERT");
    expect(nodeAlias("Adam: A Method for Stochastic Optimization")).toBe("Adam");
  });

  it("괄호·콜론이 없으면 제목을 22자 이내로 축약한다", () => {
    expect(nodeAlias("Attention Is All You Need")).toBe("Attention Is All You Need");
    const long = nodeAlias("Deep Residual Learning for Image Recognition");
    expect(long.length).toBeLessThanOrEqual(23); // 22자 + …
    expect(long.endsWith("…")).toBe(true);
    expect(long.startsWith("Deep Residual")).toBe(true);
  });

  it("빈/미상 제목은 (미상)", () => {
    expect(nodeAlias("")).toBe("(미상)");
    expect(nodeAlias("(제목 미상)")).toBe("(미상)");
  });

  it("괄호 안이 너무 길면(설명형) 별칭으로 쓰지 않는다", () => {
    // 괄호가 약어가 아니라 부연설명이면 콜론/축약으로 폴백
    expect(nodeAlias("Some Title (a long parenthetical explanation here)")).not.toContain("long parenthetical");
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `cd C:/Claude/Ah && npx vitest run tests/graph/node-alias.test.ts`
Expected: FAIL ("Cannot find module '@/graph/node-alias'").

- [ ] **Step 3: 구현**

`src/graph/node-alias.ts`:

```ts
/**
 * 그래프 노드에 표시할 짧은 별칭을 제목에서 뽑는다.
 * 우선순위: 괄호 약어(≤12자) > 콜론 앞부분 > 22자 축약.
 */
export function nodeAlias(title: string): string {
  const t = (title ?? "").trim();
  if (!t || t === "(제목 미상)") return "(미상)";

  // (1) 괄호 약어: 마지막 괄호 안이 짧으면(≤12자) 별칭으로. 긴 부연설명은 제외.
  const paren = t.match(/\(([^)]{1,12})\)\s*$/);
  if (paren) return paren[1].trim();

  // (2) 콜론 앞부분(짧을 때만 — "A: B" 형태의 약어 제목)
  const colon = t.indexOf(":");
  if (colon > 0 && colon <= 22) return t.slice(0, colon).trim();

  // (3) 22자 축약 (단어 경계 존중)
  if (t.length <= 22) return t;
  const cut = t.slice(0, 22);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 10 ? cut.slice(0, lastSpace) : cut) + "…";
}
```

- [ ] **Step 4: 통과 확인**

Run: `cd C:/Claude/Ah && npx vitest run tests/graph/node-alias.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
cd C:/Claude/Ah && git add src/graph/node-alias.ts tests/graph/node-alias.test.ts && git commit -m "feat: 그래프 노드 별칭 추출 nodeAlias"
```

---

## Task 2: loadGraph에 degree·reception·alias 추가

**Files:**
- Modify: `src/graph/query.ts`
- Test: `tests/graph/query.test.ts` (케이스 추가)

**현재 query.ts 전체:**
```ts
import { papers, edges } from "@/db/schema";
import type { Db } from "@/db/client";

export type GraphNode = { id: string; title: string; kind: string; year: string | null };
export type GraphLink = { source: string; target: string; type: string; weight: number };
export type Graph = { nodes: GraphNode[]; links: GraphLink[] };

export async function loadGraph(db: Db): Promise<Graph> {
  const paperRows = await db
    .select({ id: papers.id, title: papers.title, kind: papers.kind, pub: papers.publicationDate })
    .from(papers);
  const edgeRows = await db.select().from(edges);
  return {
    nodes: paperRows.map((p) => ({
      id: p.id,
      title: p.title ?? "(제목 미상)",
      kind: p.kind,
      year: p.pub ? p.pub.slice(0, 4) : null,
    })),
    links: edgeRows.map((e) => ({ source: e.srcId, target: e.dstId, type: e.type, weight: e.weight })),
  };
}
```

- [ ] **Step 1: 기존 테스트에 케이스 추가 (실패 확인용)**

`tests/graph/query.test.ts`에 다음 테스트를 `describe("loadGraph", ...)` 블록 안 마지막에 추가한다:

```ts
  it("노드에 degree(연결도)·reception(반향수)·alias를 실어 보낸다", async () => {
    const { paperReception } = await import("@/db/schema");
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "BERT: Pre-training of X", kind: "milestone" }).returning();
    const [b] = await db.insert(papers).values({ title: "Attention Is All You Need", kind: "uploaded" }).returning();
    const [c] = await db.insert(papers).values({ title: "Lonely Paper", kind: "uploaded" }).returning();
    // a-b 엣지 1개
    const [src, dst] = [a.id, b.id].sort();
    await db.insert(edges).values({ srcId: src, dstId: dst, type: "semantic", weight: 80 });
    // a에 reception 2건
    await db.insert(paperReception).values([
      { paperId: a.id, source: "s2_context", text: "x" },
      { paperId: a.id, source: "s2_context", text: "y" },
    ]);
    const graph = await loadGraph(db);
    const na = graph.nodes.find((n) => n.id === a.id)!;
    const nb = graph.nodes.find((n) => n.id === b.id)!;
    const nc = graph.nodes.find((n) => n.id === c.id)!;
    expect(na.degree).toBe(1);
    expect(nb.degree).toBe(1);
    expect(nc.degree).toBe(0); // 고립
    expect(na.reception).toBe(2);
    expect(nb.reception).toBe(0);
    expect(na.alias).toBe("BERT"); // 콜론 앞
    expect(nb.alias).toBe("Attention Is All You Need"); // 22자 이내
  });
```

- [ ] **Step 2: 실패 확인**

Run: `cd C:/Claude/Ah && npx vitest run tests/graph/query.test.ts`
Expected: FAIL (degree/reception/alias 프로퍼티 없음 → 타입/런타임 에러 또는 undefined).

- [ ] **Step 3: query.ts 구현**

`src/graph/query.ts` 전체를 다음으로 교체:

```ts
import { sql } from "drizzle-orm";
import { papers, edges, paperReception } from "@/db/schema";
import type { Db } from "@/db/client";
import { nodeAlias } from "./node-alias";

export type GraphNode = {
  id: string;
  title: string;
  kind: string;
  year: string | null;
  degree: number; // 이 노드에 붙은 엣지 수 (그래프 중심성 → 크기)
  reception: number; // paper_reception 수 (학문적 반향 → 색 농도)
  alias: string; // 라벨에 쓸 짧은 별칭
};
export type GraphLink = { source: string; target: string; type: string; weight: number };
export type Graph = { nodes: GraphNode[]; links: GraphLink[] };

export async function loadGraph(db: Db): Promise<Graph> {
  const paperRows = await db
    .select({ id: papers.id, title: papers.title, kind: papers.kind, pub: papers.publicationDate })
    .from(papers);
  const edgeRows = await db.select().from(edges);

  // 노드별 reception 수 (한 번의 group by)
  const receptionRows = await db
    .select({ paperId: paperReception.paperId, n: sql<number>`count(*)::int` })
    .from(paperReception)
    .groupBy(paperReception.paperId);
  const receptionMap = new Map(receptionRows.map((r) => [r.paperId, r.n]));

  // 노드별 degree (엣지 양끝 카운트)
  const degreeMap = new Map<string, number>();
  for (const e of edgeRows) {
    degreeMap.set(e.srcId, (degreeMap.get(e.srcId) ?? 0) + 1);
    degreeMap.set(e.dstId, (degreeMap.get(e.dstId) ?? 0) + 1);
  }

  return {
    nodes: paperRows.map((p) => {
      const title = p.title ?? "(제목 미상)";
      return {
        id: p.id,
        title,
        kind: p.kind,
        year: p.pub ? p.pub.slice(0, 4) : null,
        degree: degreeMap.get(p.id) ?? 0,
        reception: receptionMap.get(p.id) ?? 0,
        alias: nodeAlias(title),
      };
    }),
    links: edgeRows.map((e) => ({ source: e.srcId, target: e.dstId, type: e.type, weight: e.weight })),
  };
}
```

- [ ] **Step 4: 통과 확인 + 그래프 전체 회귀**

Run: `cd C:/Claude/Ah && npx vitest run tests/graph/ && npx tsc --noEmit`
Expected: 기존 query/edges/timeline 테스트 + 새 케이스 모두 PASS, tsc PASS.

- [ ] **Step 5: Commit**

```bash
cd C:/Claude/Ah && git add src/graph/query.ts tests/graph/query.test.ts && git commit -m "feat: loadGraph에 degree·reception·alias 노드 지표 추가"
```

---

## Task 3: GraphClient 시각 인코딩 렌더

**Files:**
- Modify: `src/app/graph/graph-client.tsx`

**참고:** react-force-graph-2d는 `nodeCanvasObject`로 노드를 직접 그릴 수 있다(원 + 테두리 + 라벨). 색 농도는 reception을 0~1로 정규화해 파란 계열 명도로. 크기는 degree 기반 반지름. 라벨은 degree 상위(또는 degree≥임계) 노드만. 엣지 hover는 `linkLabel`로 종류·가중치 툴팁. 범례는 종류별 개수 표시.

이 태스크는 테스트가 없다(canvas 렌더는 유닛 테스트 대상 아님 — 기존 graph-client.tsx도 테스트 없음). tsc + 개발 서버 육안 확인으로 검증한다. loadGraph 유닛 테스트가 데이터 계약을 보장한다.

- [ ] **Step 1: graph-client.tsx 전체 교체**

`src/app/graph/graph-client.tsx`를 다음으로 교체:

```tsx
"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import type { Graph } from "@/graph/query";

// react-force-graph는 canvas 기반이라 SSR 불가
const ForceGraph2D = dynamic(() => import("react-force-graph-2d"), { ssr: false }) as any;

const EDGE_COLOR: Record<string, string> = {
  citation: "#e74c3c", // 빨강: 인용
  semantic: "#3498db", // 파랑: 의미 유사
  wiki: "#2ecc71", // 초록: 위키 공동참조
};
const EDGE_LABEL: Record<string, string> = { citation: "인용", semantic: "의미 유사", wiki: "위키 공동참조" };

// reception(0~max)을 파란 계열 명도로 — 반향 클수록 진한 파랑, 없으면 옅은 회청색
function receptionColor(reception: number, max: number): string {
  const t = max > 0 ? Math.min(1, reception / max) : 0; // 0~1
  // 옅은 회청색(230,238,245) → 진한 파랑(30,90,170) 보간
  const lerp = (a: number, b: number) => Math.round(a + (b - a) * t);
  return `rgb(${lerp(226, 30)},${lerp(238, 90)},${lerp(245, 170)})`;
}

export default function GraphClient({ graph }: { graph: Graph }) {
  const router = useRouter();
  const [enabled, setEnabled] = useState<Record<string, boolean>>({
    citation: true,
    semantic: true,
    wiki: true,
  });

  // 색 농도 정규화 기준 + 라벨 표시 임계(상위 degree만 상시 라벨)
  const maxReception = useMemo(
    () => Math.max(1, ...graph.nodes.map((n) => n.reception)),
    [graph],
  );
  const labelThreshold = useMemo(() => {
    const degrees = graph.nodes.map((n) => n.degree).sort((a, b) => b - a);
    // 상위 약 1/3(최소 degree 3)만 상시 라벨 — 헤어볼에서 큰 노드만 이름 노출
    const idx = Math.floor(degrees.length / 3);
    return Math.max(3, degrees[idx] ?? 3);
  }, [graph]);

  const linkCounts = useMemo(() => {
    const c: Record<string, number> = { citation: 0, semantic: 0, wiki: 0 };
    for (const l of graph.links) c[l.type] = (c[l.type] ?? 0) + 1;
    return c;
  }, [graph]);

  const filtered = useMemo(
    () => ({
      nodes: graph.nodes,
      links: graph.links.filter((l) => enabled[l.type]),
    }),
    [graph, enabled],
  );

  return (
    <div style={{ flex: 1, position: "relative" }}>
      <div style={{ position: "absolute", zIndex: 1, top: 8, left: 8, background: "rgba(255,255,255,0.92)", padding: 8, borderRadius: 6, fontSize: 13, lineHeight: 1.6 }}>
        {(["citation", "semantic", "wiki"] as const).map((t) => (
          <label key={t} style={{ display: "block", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={enabled[t]}
              onChange={(e) => setEnabled((s) => ({ ...s, [t]: e.target.checked }))}
            />
            <span style={{ color: EDGE_COLOR[t], marginLeft: 4 }}>■</span> {EDGE_LABEL[t]} ({linkCounts[t]})
          </label>
        ))}
        <hr style={{ margin: "6px 0", border: "none", borderTop: "1px solid #eee" }} />
        <div style={{ fontSize: 11, color: "#666" }}>
          크기=연결 수 · 색=반향(인용)<br />
          테두리 <span style={{ color: "#f39c12" }}>■</span>이정표 <span style={{ color: "#888" }}>■</span>업로드
        </div>
      </div>
      <ForceGraph2D
        graphData={filtered}
        nodeLabel={(n: { title?: string; year?: string | null; degree?: number; reception?: number }) =>
          `${n.title ?? ""}${n.year ? ` (${n.year})` : ""} — 연결 ${n.degree ?? 0} · 반향 ${n.reception ?? 0}`
        }
        linkColor={(l: { type?: string }) => EDGE_COLOR[l.type ?? ""] ?? "#ccc"}
        linkWidth={(l: { weight?: number; type?: string }) =>
          l.type === "semantic" ? Math.max(1, (l.weight ?? 50) / 40) : Math.max(1, (l.weight ?? 1))
        }
        linkLabel={(l: { type?: string; weight?: number }) => {
          if (l.type === "semantic") return `의미 유사 · 유사도 ${((l.weight ?? 0) / 100).toFixed(2)}`;
          if (l.type === "citation") return `인용 · 가중치 ${l.weight ?? 1}`;
          return `위키 공동참조 · 공유 개념 ${l.weight ?? 1}`;
        }}
        nodeCanvasObject={(
          n: { x?: number; y?: number; kind?: string; degree?: number; reception?: number; alias?: string },
          ctx: CanvasRenderingContext2D,
          globalScale: number,
        ) => {
          const x = n.x ?? 0;
          const y = n.y ?? 0;
          const r = 4 + Math.sqrt(n.degree ?? 0) * 2.5; // 연결도 → 반지름
          // 채움: 반향 농도
          ctx.beginPath();
          ctx.arc(x, y, r, 0, 2 * Math.PI);
          ctx.fillStyle = receptionColor(n.reception ?? 0, maxReception);
          ctx.fill();
          // 테두리: kind
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = n.kind === "milestone" ? "#f39c12" : "#888";
          ctx.stroke();
          // 라벨: 큰 노드만 상시
          if ((n.degree ?? 0) >= labelThreshold && n.alias) {
            const fontSize = Math.max(10, 12 / globalScale);
            ctx.font = `${fontSize}px sans-serif`;
            ctx.textAlign = "center";
            ctx.textBaseline = "top";
            ctx.fillStyle = "#222";
            ctx.fillText(n.alias, x, y + r + 1);
          }
        }}
        nodePointerAreaPaint={(
          n: { x?: number; y?: number; degree?: number },
          color: string,
          ctx: CanvasRenderingContext2D,
        ) => {
          // 커스텀 노드 렌더 시 클릭/hover 히트 영역을 노드 원과 동일하게 그려준다
          const r = 4 + Math.sqrt(n.degree ?? 0) * 2.5;
          ctx.beginPath();
          ctx.arc(n.x ?? 0, n.y ?? 0, r, 0, 2 * Math.PI);
          ctx.fillStyle = color;
          ctx.fill();
        }}
        onNodeClick={(n: { id?: string }) => {
          if (n.id) router.push(`/papers/${n.id}`);
        }}
      />
    </div>
  );
}
```

- [ ] **Step 2: 타입 체크 + 빌드 스모크**

Run: `cd C:/Claude/Ah && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 3: 프로덕션 빌드 스모크**

Run: `cd C:/Claude/Ah && npx next build 2>&1 | tail -8`
Expected: "Compiled successfully", /graph 라우트가 목록에 있음.

- [ ] **Step 4: Commit**

```bash
cd C:/Claude/Ah && git add "src/app/graph/graph-client.tsx" && git commit -m "feat: 그래프 노드 시각 인코딩(크기=연결도·색=반향·테두리=kind·라벨) + 엣지 툴팁·범례 개수"
```

---

## Task 4: 백로그 기록 (분야 색)

**Files:**
- Modify: `docs/superpowers/plans/ROADMAP.md`

- [ ] **Step 1: ROADMAP에 분야 색 백로그 추가**

`docs/superpowers/plans/ROADMAP.md`의 백로그 섹션(어디든 그래프 관련 백로그 근처 또는 파일 끝)에 다음을 추가한다:

```markdown
- **그래프 분야 색(밀도 기반 군집)**: 노드 색을 "분야"로 칠하려면 임베딩 밀도 군집(HDBSCAN 등)이
  적합("커지면 쪼개짐"이 내장, k 불필요). 단 소규모(수십 편 이하)에선 밀도가 안 나와 대부분 미분류(회색)로
  뜨므로, 논문이 50~80편 이상 쌓이면 활성화. 그 전엔 색=반향 농도 유지. 재군집 시 색이 흔들리지 않도록
  색 안정화(군집↔색 매핑 고정) 보정 필요. citation/wiki 엣지 0 문제(매칭 로직)와 함께 그래프 2차 개선에서 다룰 것.
```

- [ ] **Step 2: Commit**

```bash
cd C:/Claude/Ah && git add docs/superpowers/plans/ROADMAP.md && git commit -m "docs: 그래프 분야 색(밀도 군집) 백로그 기록"
```

---

## Self-Review 결과

- **커버리지:** 별칭(T1), degree·reception·alias 데이터(T2), 크기·색·테두리·라벨·엣지툴팁·범례개수 렌더(T3), 분야색 백로그(T4). 결정된 설계 전부 커버.
- **타입 일관성:** `GraphNode`에 degree·reception·alias 추가(T2) → graph-client이 동일 이름으로 소비(T3). `nodeAlias` 시그니처 T1↔T2 일치.
- **플레이스홀더:** 없음. 모든 코드 스텝에 완전한 코드.
- **범위:** 분야 색·citation/wiki 엣지 매칭은 명시적으로 범위 밖(백로그). 단일 계획으로 적정.
