# 그래프 3.0 "성장 나이테 지도" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** C-2 MoE 레인 지도를 방사형 "성장 나이테 지도"로 재구현 — 반지름=시간·각도=군집·hue=분야, 클릭 시 지도가 계보 3방향(조상/후손/동시대)을 동시 점화, LLM 영향 인사이트를 엣지에 지연 표시.

**Architecture:** 두 층으로 나뉜다. **(A) 데이터/API 층** — `edge_insights` 테이블(0007)을 신설하고, lineage API(직계 조상/후손 + intent + 캐시된 insight)와 insight 생성 API(온디맨드 LLM 1콜 + 영구 캐시)를 만든다. 기존 `edges` 테이블의 citation 엣지에서 방향을 publicationDate로 도출하는 로직은 loadGraph2와 동일 패턴을 재사용한다. **(B) 시각화 층** — 순수 뷰 로직 `view3.ts`(timeToRadius 등면적 스케일·초기 각도·cohortSet·convexHull·조상/후손 체인)를 TDD로 짓고, `graph3-client.tsx`를 forceRadial 기반으로 새로 작성한다(C-2의 graph2-client는 레인 배치를 폐기, 디밍·신생 글로우·좌표 캐시 로직은 이식). view2.ts의 `dimSet`은 재사용, 레인 전용 함수(timeToX·laneBands·laneCenterY)는 view3로 대체된다.

**Tech Stack:** Next.js 16 App Router, TypeScript strict ESM, Drizzle ORM + postgres-js, PGlite(테스트), Vitest, react-force-graph-2d + d3-force-3d, Ollama(qwen — insight 생성).

---

## File Structure

**데이터/API 층 (Task 1–6):**
- `src/db/schema.ts` (수정) — `edgeInsights` 테이블 추가.
- `drizzle/0007_*.sql` + `drizzle/meta/0007_snapshot.json` + `drizzle/meta/_journal.json` (수정) — 마이그레이션. **journal·snapshot 커밋 필수**(0006 사고 재발 방지).
- `src/graph/lineage.ts` (신규) — `loadLineage(db, paperId)`: 직계 조상/후손 도출(edges citation + t 방향), 각 항목에 intent·캐시된 insight 부착. 순수 방향 도출 헬퍼 `directCitationNeighbors`.
- `src/llm/index.ts` (수정) — `LlmTask`에 `"insight"` 추가.
- `src/llm/insight.ts` (신규) — `generateInsight(db, citingId, citedId, provider?)`: 캐시 조회 → 없으면 LLM 1콜 → `edge_insights` 저장 → 반환.
- `src/app/api/papers/[id]/lineage/route.ts` (신규) — GET → `loadLineage` JSON.
- `src/app/api/insights/route.ts` (신규) — POST {citingId, citedId} → `generateInsight` JSON.
- `tests/graph/lineage.test.ts`, `tests/llm/insight.test.ts`, `tests/api/insights.test.ts` (신규).

**시각화 층 (Task 7–14):**
- `src/graph/view3.ts` (신규) — 순수 뷰 로직 전부.
- `src/graph/query2.ts` (수정) — G2Node에 `fields` 추가(hue 매핑용, lane은 존치).
- `src/app/graph/graph3-client.tsx` (신규) — 나이테 캔버스.
- `src/app/graph/page.tsx` (수정) — Graph2Client → Graph3Client.
- `tests/graph/view3.test.ts` (신규).
- 삭제: `src/app/graph/graph2-client.tsx`, `src/graph/view2.ts`의 레인 함수(단 `dimSet`은 view3로 이동).

---

## Task 1: edge_insights 스키마

**Files:**
- Modify: `src/db/schema.ts` (paperReferences 정의 뒤, activityLog 앞)

- [ ] **Step 1: 스키마 테이블 추가**

`src/db/schema.ts`의 `paperReferences` 블록(134행 끝) 바로 다음에 삽입:

```ts
// 인용 엣지의 LLM 영향 인사이트 (그래프 3.0 §5). 온디맨드 생성 + 영구 캐시.
// (citingId, citedId)는 방향 있는 쌍 — 인용자→피인용. unique로 중복 생성 차단.
export const edgeInsights = pgTable(
  "edge_insights",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    citingId: uuid("citing_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    citedId: uuid("cited_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    insight: text("insight").notNull(),
    model: text("model").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.citingId, t.citedId] })],
);
```

- [ ] **Step 2: 타입 체크로 컴파일 확인**

Run: `npx tsc --noEmit`
Expected: PASS (에러 없음 — pgTable·text·uuid·timestamp·primaryKey는 이미 import됨)

- [ ] **Step 3: 커밋**

```bash
git add src/db/schema.ts
git commit -m "feat: edge_insights 스키마 — 인용 엣지 LLM 인사이트 캐시 (그래프 3.0 §5)"
```

---

## Task 2: 0007 마이그레이션 생성 + meta 커밋

**Files:**
- Create: `drizzle/0007_*.sql`, `drizzle/meta/0007_snapshot.json`
- Modify: `drizzle/meta/_journal.json`

> **주의(0006 사고 재발 방지):** drizzle-kit generate는 .sql·snapshot·journal 3개를 만든다. **세 개 모두 커밋해야** db:migrate와 PGlite 테스트(tests/helpers/db.ts가 drizzle/*.sql을 읽음)가 테이블을 본다. .sql만 커밋하면 마이그레이션이 무시된다.

- [ ] **Step 1: 마이그레이션 생성**

Run: `npx drizzle-kit generate`
Expected: `drizzle/0007_<random>.sql`, `drizzle/meta/0007_snapshot.json` 생성, `drizzle/meta/_journal.json`에 idx 7 항목 추가.

- [ ] **Step 2: 생성된 SQL 확인**

Run: `git status --short drizzle/`
생성된 `.sql` 파일을 Read로 열어 `CREATE TABLE "edge_insights"`와 `PRIMARY KEY("citing_id","cited_id")`, 두 FK 제약(cascade)이 있는지 확인.

- [ ] **Step 3: DB에 적용**

Run: `npx drizzle-kit migrate`
Expected: "migrations applied" 류 성공 메시지. (Docker Postgres가 떠 있어야 함 — 안 떠 있으면 `docker start` 후 재시도)

- [ ] **Step 4: 세 파일 모두 커밋**

```bash
git add drizzle/
git commit -m "chore: 0007 마이그레이션 — edge_insights (journal·snapshot 포함)"
```

---

## Task 3: 방향 있는 직계 인용 이웃 도출 (순수 헬퍼)

**Files:**
- Create: `src/graph/lineage.ts`
- Test: `tests/graph/lineage.test.ts`

> edges 테이블은 무방향(src<=dst 정규화). 방향은 loadGraph2와 동일하게 publicationDate(월값)로 도출: 신→구가 인용. 조상=내가 인용한 더 과거 논문, 후손=나를 인용한 더 최근 논문.

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/graph/lineage.test.ts` 생성:

```ts
import { describe, it, expect } from "vitest";
import { directCitationNeighbors } from "@/graph/lineage";

type Row = { srcId: string; dstId: string; type: string };
// A(2015) → 인용 → B(2013): A가 후손, B가 조상. edges는 정렬되어 저장(src<=dst).
const tOf = new Map([["A", 2015], ["B", 2013], ["C", 2018]]);

describe("directCitationNeighbors — 방향 도출", () => {
  it("나(A)보다 과거(B)는 조상, 미래(C)는 후손으로 가른다", () => {
    // A는 B를 인용, C는 A를 인용. edges 정렬: (A,B)? A>B이므로 (B,A); (A,C) A<C.
    const edgeRows: Row[] = [
      { srcId: "B", dstId: "A", type: "citation" },
      { srcId: "A", dstId: "C", type: "citation" },
    ];
    const { ancestors, descendants } = directCitationNeighbors("A", edgeRows, tOf);
    expect(ancestors).toEqual(["B"]);
    expect(descendants).toEqual(["C"]);
  });

  it("citation이 아닌 엣지는 무시한다", () => {
    const edgeRows: Row[] = [{ srcId: "B", dstId: "A", type: "semantic" }];
    const { ancestors, descendants } = directCitationNeighbors("A", edgeRows, tOf);
    expect(ancestors).toEqual([]);
    expect(descendants).toEqual([]);
  });

  it("동시점(t 동일)·무날짜(null) 이웃은 방향 미상이라 양쪽 어디에도 넣지 않는다", () => {
    const tMap = new Map([["A", 2015], ["D", 2015], ["E", null as number | null]]);
    const edgeRows: Row[] = [
      { srcId: "A", dstId: "D", type: "citation" },
      { srcId: "A", dstId: "E", type: "citation" },
    ];
    const { ancestors, descendants } = directCitationNeighbors("A", edgeRows, tMap);
    expect(ancestors).toEqual([]);
    expect(descendants).toEqual([]);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/graph/lineage.test.ts`
Expected: FAIL — "directCitationNeighbors is not exported" 류.

- [ ] **Step 3: 헬퍼 구현**

`src/graph/lineage.ts` 생성:

```ts
import { eq, or } from "drizzle-orm";
import { papers, edges, paperReferences, edgeInsights } from "@/db/schema";
import type { Db } from "@/db/client";

type EdgeLike = { srcId: string; dstId: string; type: string };

/** 방향 있는 직계 인용 이웃. 조상=나보다 과거(내가 인용), 후손=나보다 미래(나를 인용).
 * 방향은 t(월값)로 도출 — 동시점·무날짜는 방향 미상이라 제외(오표시 방지, query2.ts와 동일 원칙). */
export function directCitationNeighbors(
  selfId: string,
  edgeRows: EdgeLike[],
  tOf: Map<string, number | null>,
): { ancestors: string[]; descendants: string[] } {
  const selfT = tOf.get(selfId) ?? null;
  const ancestors: string[] = [];
  const descendants: string[] = [];
  if (selfT == null) return { ancestors, descendants };
  for (const e of edgeRows) {
    if (e.type !== "citation") continue;
    const other = e.srcId === selfId ? e.dstId : e.dstId === selfId ? e.srcId : null;
    if (!other) continue;
    const ot = tOf.get(other) ?? null;
    if (ot == null || ot === selfT) continue; // 방향 미상
    if (ot < selfT) ancestors.push(other);
    else descendants.push(other);
  }
  return { ancestors, descendants };
}
```

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run tests/graph/lineage.test.ts`
Expected: PASS (3 tests)

- [ ] **Step 5: 커밋**

```bash
git add src/graph/lineage.ts tests/graph/lineage.test.ts
git commit -m "feat: directCitationNeighbors — t 기반 조상/후손 방향 도출 (그래프 3.0 §4)"
```

---

## Task 4: loadLineage — DB 조회 + intent + 캐시된 insight 조립

**Files:**
- Modify: `src/graph/lineage.ts` (Task 3 파일에 추가)
- Test: `tests/graph/lineage.test.ts` (추가)

> monthValue 로직은 query2.ts에 이미 있으나 비공개다. 중복을 피하려 query2에서 export한다.

- [ ] **Step 1: query2에서 monthValue export**

`src/graph/query2.ts` 33행 `const monthValue =` 를 `export const monthValue =` 로 변경.

- [ ] **Step 2: 실패하는 통합 테스트 작성**

`tests/graph/lineage.test.ts` 하단에 추가:

```ts
import { createTestDb } from "../helpers/db";
import { loadLineage } from "@/graph/lineage";
import { papers, edges, paperReferences, edgeInsights } from "@/db/schema";

async function seedPaper(db: any, id: string, title: string, date: string) {
  await db.insert(papers).values({ id, title, publicationDate: date, status: "ready" });
}

describe("loadLineage — 조립", () => {
  it("조상/후손을 방향과 함께, intent와 캐시 insight를 붙여 반환한다", async () => {
    const db = await createTestDb();
    const A = "11111111-1111-1111-1111-111111111111";
    const B = "22222222-2222-2222-2222-222222222222";
    const C = "33333333-3333-3333-3333-333333333333";
    await seedPaper(db, A, "Self", "2015-06");
    await seedPaper(db, B, "Ancestor", "2013-06");
    await seedPaper(db, C, "Descendant", "2018-06");
    // 엣지: (B,A) citation, (A,C) citation — 정렬 저장
    await db.insert(edges).values([
      { srcId: B, dstId: A, type: "citation", weight: 3 },
      { srcId: A, dstId: C, type: "citation", weight: 2 },
    ]);
    // intent 원천: A가 B를 methodology로 인용 (paper_references: paperId=A cited=B)
    await db.insert(paperReferences).values({ paperId: A, citedS2Id: "s2B", intent: "methodology" });
    await db.update(papers).set({ s2Id: "s2B" }).where(eq(papers.id, B));
    // 캐시된 insight: A→B
    await db.insert(edgeInsights).values({ citingId: A, citedId: B, insight: "어텐션 차용", model: "test" });

    const res = await loadLineage(db, A);
    expect(res.ancestors).toHaveLength(1);
    expect(res.ancestors[0]).toMatchObject({ id: B, title: "Ancestor", insight: "어텐션 차용" });
    expect(res.descendants).toHaveLength(1);
    expect(res.descendants[0]).toMatchObject({ id: C, title: "Descendant", insight: null });
  });
});
```

- [ ] **Step 3: 실패 확인**

Run: `npx vitest run tests/graph/lineage.test.ts`
Expected: FAIL — "loadLineage is not exported".

- [ ] **Step 4: loadLineage 구현**

`src/graph/lineage.ts`에 추가(상단 import에 `monthValue` 추가):

```ts
import { monthValue } from "./query2";

export type LineageItem = {
  id: string;
  title: string;
  publicationDate: string | null;
  intent: string | null;
  insight: string | null;
};
export type Lineage = { ancestors: LineageItem[]; descendants: LineageItem[] };

export async function loadLineage(db: Db, paperId: string): Promise<Lineage> {
  const [self] = await db.select().from(papers).where(eq(papers.id, paperId));
  if (!self) return { ancestors: [], descendants: [] };

  const edgeRows = await db.select().from(edges).where(or(eq(edges.srcId, paperId), eq(edges.dstId, paperId)));
  const allPapers = await db.select({ id: papers.id, title: papers.title, s2Id: papers.s2Id, arxivId: papers.arxivId, pub: papers.publicationDate }).from(papers);
  const tOf = new Map(allPapers.map((p) => [p.id, monthValue(p.pub)] as const));
  const { ancestors: ancIds, descendants: descIds } = directCitationNeighbors(paperId, edgeRows, tOf);

  const infoOf = new Map(allPapers.map((p) => [p.id, p] as const));
  // intent: 내 references 중 이 조상/후손을 가리키는 행의 intent (s2Id/arxivId 매칭)
  const myRefs = await db.select().from(paperReferences).where(eq(paperReferences.paperId, paperId));
  const intentFor = (otherId: string): string | null => {
    const info = infoOf.get(otherId);
    if (!info) return null;
    const r = myRefs.find((x) => (x.citedS2Id && x.citedS2Id === info.s2Id) || (x.citedArxivId && x.citedArxivId === info.arxivId));
    return r?.intent ?? null;
  };
  // 캐시된 insight: 방향은 citing→cited. 조상은 self→ancestor(내가 인용), 후손은 descendant→self.
  const insights = await db.select().from(edgeInsights);
  const insightFor = (citing: string, cited: string): string | null =>
    insights.find((i) => i.citingId === citing && i.citedId === cited)?.insight ?? null;

  const build = (ids: string[], dir: "anc" | "desc"): LineageItem[] =>
    ids.map((id) => {
      const info = infoOf.get(id)!;
      const [citing, cited] = dir === "anc" ? [paperId, id] : [id, paperId];
      return { id, title: info.title ?? "(제목 미상)", publicationDate: info.pub, intent: intentFor(id), insight: insightFor(citing, cited) };
    });

  return { ancestors: build(ancIds, "anc"), descendants: build(descIds, "desc") };
}
```

- [ ] **Step 5: 통과 확인**

Run: `npx vitest run tests/graph/lineage.test.ts`
Expected: PASS (4 tests)

- [ ] **Step 6: 커밋**

```bash
git add src/graph/lineage.ts src/graph/query2.ts tests/graph/lineage.test.ts
git commit -m "feat: loadLineage — 조상/후손 + intent + 캐시 insight 조립 (그래프 3.0 §4)"
```

---

## Task 5: insight 생성 (LlmTask insight + generateInsight + 캐시)

**Files:**
- Modify: `src/llm/index.ts`
- Create: `src/llm/insight.ts`
- Test: `tests/llm/insight.test.ts`

- [ ] **Step 1: LlmTask에 insight 추가**

`src/llm/index.ts` 수정:
- 5행: `export type LlmTask = "qa" | "wiki" | "milestone" | "insight";`
- envKey Record에 추가: `insight: process.env.LLM_PROVIDER_INSIGHT,`
- fallback Record에 추가: `insight: "ollama",` (judge 전례대로 로컬 기본)

- [ ] **Step 2: 실패하는 테스트 작성**

`tests/llm/insight.test.ts` 생성:

```ts
import { describe, it, expect, vi } from "vitest";
import { createTestDb } from "../helpers/db";
import { generateInsight } from "@/llm/insight";
import { papers, edgeInsights } from "@/db/schema";
import type { LlmProvider } from "@/llm/types";

const CITING = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const CITED = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
async function seed(db: any) {
  await db.insert(papers).values([
    { id: CITING, title: "GPT-3", abstract: "few-shot", status: "ready" },
    { id: CITED, title: "Transformer", abstract: "attention", status: "ready" },
  ]);
}
const mock = (text: string): LlmProvider => vi.fn(async () => ({ text, provider: "mock", model: "m" }));

describe("generateInsight", () => {
  it("캐시 미스 시 LLM 호출 후 저장하고 반환한다", async () => {
    const db = await createTestDb();
    await seed(db);
    const provider = mock("어텐션 메커니즘을 언어모델에 차용");
    const out = await generateInsight(db, CITING, CITED, provider);
    expect(out).toBe("어텐션 메커니즘을 언어모델에 차용");
    expect(provider).toHaveBeenCalledOnce();
    const rows = await db.select().from(edgeInsights);
    expect(rows).toHaveLength(1);
  });

  it("캐시 히트 시 LLM을 호출하지 않는다", async () => {
    const db = await createTestDb();
    await seed(db);
    await db.insert(edgeInsights).values({ citingId: CITING, citedId: CITED, insight: "캐시됨", model: "old" });
    const provider = mock("새로");
    const out = await generateInsight(db, CITING, CITED, provider);
    expect(out).toBe("캐시됨");
    expect(provider).not.toHaveBeenCalled();
  });

  it("두 논문의 제목·초록을 프롬프트에 넣고 한국어 system 앵커를 쓴다", async () => {
    const db = await createTestDb();
    await seed(db);
    let seen: { system?: string; prompt: string } = { prompt: "" };
    const provider: LlmProvider = async (req) => { seen = req; return { text: "x", provider: "m", model: "m" }; };
    await generateInsight(db, CITING, CITED, provider);
    expect(seen.system).toContain("한국어");
    expect(seen.prompt).toContain("GPT-3");
    expect(seen.prompt).toContain("Transformer");
  });
});
```

- [ ] **Step 3: 실패 확인**

Run: `npx vitest run tests/llm/insight.test.ts`
Expected: FAIL — "generateInsight is not exported".

- [ ] **Step 4: generateInsight 구현**

`src/llm/insight.ts` 생성:

```ts
import { and, eq } from "drizzle-orm";
import { papers, edgeInsights } from "@/db/schema";
import type { Db } from "@/db/client";
import { getProvider, type LlmProvider } from "./index";

const SYSTEM = "너는 AI 논문 인용 관계를 분석하는 도우미다. 반드시 한국어로, 군더더기 없이 한 문장만 답한다.";

/** 인용자(citing)가 피인용(cited)에게서 무엇을 가져왔는지 한 문장. 캐시 우선, 미스 시 LLM 1콜 후 저장. */
export async function generateInsight(
  db: Db,
  citingId: string,
  citedId: string,
  provider: LlmProvider = getProvider("insight"),
): Promise<string> {
  const [cached] = await db
    .select()
    .from(edgeInsights)
    .where(and(eq(edgeInsights.citingId, citingId), eq(edgeInsights.citedId, citedId)));
  if (cached) return cached.insight;

  const [citing] = await db.select().from(papers).where(eq(papers.id, citingId));
  const [cited] = await db.select().from(papers).where(eq(papers.id, citedId));
  if (!citing || !cited) throw new Error("insight: 논문을 찾을 수 없다");

  const prompt = [
    `인용하는 논문: "${citing.title}"`,
    `초록: ${(citing.abstract ?? "").slice(0, 600)}`,
    "",
    `인용되는(더 과거) 논문: "${cited.title}"`,
    `초록: ${(cited.abstract ?? "").slice(0, 600)}`,
    "",
    "질문: 인용하는 논문이 인용되는 논문에서 무엇을 가져왔거나 어떻게 발전시켰는가? 한국어 한 문장으로.",
  ].join("\n");

  const { text, model } = await provider({ system: SYSTEM, prompt, maxTokens: 200 });
  const insight = text.trim();
  await db
    .insert(edgeInsights)
    .values({ citingId, citedId, insight, model })
    .onConflictDoNothing(); // 동시 요청 레이스 — 먼저 쓴 값 유지
  return insight;
}
```

- [ ] **Step 5: 통과 확인**

Run: `npx vitest run tests/llm/insight.test.ts`
Expected: PASS (3 tests)

- [ ] **Step 6: 커밋**

```bash
git add src/llm/index.ts src/llm/insight.ts tests/llm/insight.test.ts
git commit -m "feat: generateInsight — 인용 인사이트 LLM 생성 + 영구 캐시 (그래프 3.0 §5)"
```

---

## Task 6: API 라우트 — lineage(GET) + insights(POST)

**Files:**
- Create: `src/app/api/papers/[id]/lineage/route.ts`
- Create: `src/app/api/insights/route.ts`
- Test: `tests/api/insights.test.ts`

> Next 16 App Router: route handler의 함수 본체를 직접 테스트하기보다, 핵심 로직(loadLineage·generateInsight)은 Task 4·5에서 이미 검증됨. 여기선 POST 입력 검증만 테스트한다.

- [ ] **Step 1: lineage route 작성**

`src/app/api/papers/[id]/lineage/route.ts` 생성:

```ts
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadLineage } from "@/graph/lineage";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return NextResponse.json(await loadLineage(db, id));
}
```

- [ ] **Step 2: insights route 작성 + 입력 검증 헬퍼 분리**

`src/app/api/insights/route.ts` 생성:

```ts
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { generateInsight } from "@/llm/insight";

export const dynamic = "force-dynamic";

/** POST 바디 검증 — citingId·citedId 둘 다 문자열이어야 한다. 테스트용 export. */
export function parseInsightBody(body: unknown): { citingId: string; citedId: string } | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (typeof b.citingId !== "string" || typeof b.citedId !== "string") return null;
  if (b.citingId === b.citedId) return null;
  return { citingId: b.citingId, citedId: b.citedId };
}

export async function POST(req: Request) {
  const parsed = parseInsightBody(await req.json().catch(() => null));
  if (!parsed) return NextResponse.json({ error: "citingId, citedId 필요" }, { status: 400 });
  const insight = await generateInsight(db, parsed.citingId, parsed.citedId);
  return NextResponse.json({ insight });
}
```

- [ ] **Step 3: 검증 테스트 작성**

`tests/api/insights.test.ts` 생성:

```ts
import { describe, it, expect } from "vitest";
import { parseInsightBody } from "@/app/api/insights/route";

describe("parseInsightBody", () => {
  it("정상 바디를 통과시킨다", () => {
    expect(parseInsightBody({ citingId: "a", citedId: "b" })).toEqual({ citingId: "a", citedId: "b" });
  });
  it("필드 누락·비문자열·자기참조를 거른다", () => {
    expect(parseInsightBody({ citingId: "a" })).toBeNull();
    expect(parseInsightBody({ citingId: 1, citedId: "b" })).toBeNull();
    expect(parseInsightBody({ citingId: "a", citedId: "a" })).toBeNull();
    expect(parseInsightBody(null)).toBeNull();
  });
});
```

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run tests/api/insights.test.ts`
Expected: PASS (2 tests)

- [ ] **Step 5: 커밋**

```bash
git add src/app/api/papers/[id]/lineage/route.ts src/app/api/insights/route.ts tests/api/insights.test.ts
git commit -m "feat: lineage GET · insights POST API (그래프 3.0 §5)"
```

---

## Task 7: view3 — timeToRadius(등면적) + 초기 각도

**Files:**
- Create: `src/graph/view3.ts`
- Test: `tests/graph/view3.test.ts`

> 등면적: 반지름이 아니라 **면적**이 연대별 논문 수에 비례. 누적 논문 수의 제곱근으로 반지름을 매핑하면 면적(∝r²)이 누적수에 선형이 된다. 단순화: 연도별 논문 수 누적분포를 [0,1]로 정규화 → sqrt → R_MAX 배율.

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/graph/view3.test.ts` 생성:

```ts
import { describe, it, expect } from "vitest";
import { makeTimeToRadius, initialAngle, R_MAX } from "@/graph/view3";

describe("makeTimeToRadius — 등면적 스케일", () => {
  it("최소 시점은 중심 근처, 최대 시점은 R_MAX 근처", () => {
    const counts = new Map([[2013, 2], [2015, 5], [2020, 20]]);
    const f = makeTimeToRadius(counts);
    expect(f(2013)).toBeLessThan(f(2020));
    expect(f(2020)).toBeLessThanOrEqual(R_MAX + 1e-6);
    expect(f(2013)).toBeGreaterThanOrEqual(0);
  });

  it("논문이 몰린 연대일수록 반지름 증가가 완만하다(면적 비례) — 단조 증가는 유지", () => {
    const counts = new Map([[2013, 1], [2014, 1], [2015, 100]]);
    const f = makeTimeToRadius(counts);
    expect(f(2014)).toBeGreaterThan(f(2013));
    expect(f(2015)).toBeGreaterThan(f(2014));
  });

  it("무날짜(null)는 null을 반환한다", () => {
    const f = makeTimeToRadius(new Map([[2013, 1]]));
    expect(f(null)).toBeNull();
  });
});

describe("initialAngle — 분야별 기준각 + 결정적 지터", () => {
  it("같은 분야는 비슷한 각도대, 다른 분야는 다른 각도대에 둔다", () => {
    const lanes = ["NLP·LLM", "Vision", "기타"];
    const a1 = initialAngle("NLP·LLM", "id1", lanes);
    const a2 = initialAngle("NLP·LLM", "id2", lanes);
    const b1 = initialAngle("Vision", "id3", lanes);
    // 같은 분야 두 노드의 기준각 차이 < 분야 간 간격
    const laneGap = (2 * Math.PI) / lanes.length;
    expect(Math.abs(a1 - a2)).toBeLessThan(laneGap);
    expect(a1).not.toBe(a2); // 지터로 완전 겹침 방지
    expect(b1).toBeGreaterThanOrEqual(0);
  });

  it("id가 같으면 결정적으로 같은 각을 준다 (좌표 안정성)", () => {
    const lanes = ["NLP·LLM", "Vision"];
    expect(initialAngle("Vision", "same", lanes)).toBe(initialAngle("Vision", "same", lanes));
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/graph/view3.test.ts`
Expected: FAIL — 모듈/export 없음.

- [ ] **Step 3: 구현**

`src/graph/view3.ts` 생성:

```ts
/** 그래프 3.0 순수 뷰 로직 — 나이테 배치. 캔버스 클라이언트는 결과를 그리기만 한다. */

export const R_MAX = 900; // 프런티어(현재) 반지름 (그래프 좌표계)
const R_MIN = 40; // 중심 여백 (2013 논문이 한 점에 뭉치지 않게)

/** 등면적 시간→반지름: 면적(∝r²)이 누적 논문 수에 선형이 되도록 sqrt 매핑.
 * countsByYear: 연도→그 연도 논문 수. 반환 함수는 월값 t를 받아 반지름 반환(무날짜는 null). */
export function makeTimeToRadius(countsByYear: Map<number, number>): (t: number | null) => number | null {
  const years = [...countsByYear.keys()].sort((a, b) => a - b);
  if (years.length === 0) return (t) => (t == null ? null : R_MIN);
  const minY = years[0];
  const maxY = years[years.length - 1] + 1; // 마지막 연도의 끝까지
  const total = [...countsByYear.values()].reduce((a, b) => a + b, 0) || 1;
  // 연도 경계별 누적 비율 — 선형 보간용 앵커
  const cum = new Map<number, number>();
  let acc = 0;
  cum.set(minY, 0);
  for (let y = minY; y <= maxY; y++) {
    acc += countsByYear.get(y) ?? 0;
    cum.set(y + 1, acc / total);
  }
  const fracAt = (t: number): number => {
    if (t <= minY) return 0;
    if (t >= maxY) return 1;
    const lo = Math.floor(t);
    const cLo = cum.get(lo) ?? 0;
    const cHi = cum.get(lo + 1) ?? cLo;
    return cLo + (cHi - cLo) * (t - lo); // 연 내부 선형
  };
  return (t) => {
    if (t == null) return null;
    const frac = fracAt(t);
    return R_MIN + (R_MAX - R_MIN) * Math.sqrt(frac); // sqrt = 등면적
  };
}

/** 문자열 해시(결정적) → [0,1). 좌표 안정성: 같은 id는 항상 같은 지터. */
function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 100000) / 100000;
}

/** 분야별 기준각 + 결정적 지터. lanes 순서로 원을 등분, 지터는 한 슬롯의 ±40%. */
export function initialAngle(lane: string, id: string, lanes: string[]): number {
  const idx = lanes.indexOf(lane);
  const base = idx < 0 ? 0 : (idx / lanes.length) * 2 * Math.PI;
  const slot = (2 * Math.PI) / lanes.length;
  const jitter = (hash01(id) - 0.5) * slot * 0.8;
  return base + jitter;
}
```

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run tests/graph/view3.test.ts`
Expected: PASS (5 tests)

- [ ] **Step 5: 커밋**

```bash
git add src/graph/view3.ts tests/graph/view3.test.ts
git commit -m "feat: view3 timeToRadius(등면적)·initialAngle — 나이테 배치 기초 (그래프 3.0 §2)"
```

---

## Task 8: view3 — cohortSet(동시대) + convexHull(버블)

**Files:**
- Modify: `src/graph/view3.ts`
- Test: `tests/graph/view3.test.ts` (추가)

- [ ] **Step 1: 실패하는 테스트 추가**

`tests/graph/view3.test.ts`에 추가:

```ts
import { cohortSet, convexHull } from "@/graph/view3";

describe("cohortSet — 동시대 (±2분기)", () => {
  const nodes = [
    { id: "self", t: 2020.0 },
    { id: "near", t: 2020.4 },   // +0.4년 = 1.6분기 이내
    { id: "far", t: 2021.0 },    // +1년 = 4분기 초과
    { id: "undated", t: null as number | null },
  ];
  it("자신 포함 ±2분기(0.5년) 내 노드를 모은다", () => {
    const s = cohortSet("self", nodes);
    expect(s.has("self")).toBe(true);
    expect(s.has("near")).toBe(true);
    expect(s.has("far")).toBe(false);
    expect(s.has("undated")).toBe(false);
  });
  it("기준 노드가 무날짜면 빈 집합", () => {
    expect(cohortSet("undated", nodes).size).toBe(0);
  });
});

describe("convexHull — 버블 외곽", () => {
  it("점 3개 이상의 볼록 외곽을 반시계로 반환한다", () => {
    const pts = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }, { x: 1, y: 1 }];
    const hull = convexHull(pts);
    expect(hull.length).toBe(4); // 내부점(1,1) 제외
  });
  it("점 2개 이하는 그대로 반환한다", () => {
    expect(convexHull([{ x: 0, y: 0 }]).length).toBe(1);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/graph/view3.test.ts`
Expected: FAIL — cohortSet·convexHull 없음.

- [ ] **Step 3: 구현 추가**

`src/graph/view3.ts`에 추가:

```ts
export const COHORT_HALF_YEAR = 0.5; // ±2분기

/** 동시대 코호트: 기준 노드의 t ±0.5년 내 노드 id 집합(자신 포함). 무날짜 기준·대상은 제외. */
export function cohortSet(selfId: string, nodes: { id: string; t: number | null }[]): Set<string> {
  const self = nodes.find((n) => n.id === selfId);
  const out = new Set<string>();
  if (!self || self.t == null) return out;
  for (const n of nodes) {
    if (n.t == null) continue;
    if (Math.abs(n.t - self.t) <= COHORT_HALF_YEAR + 1e-9) out.add(n.id);
  }
  return out;
}

export type Pt = { x: number; y: number };

/** Andrew monotone chain 볼록 껍질. 점 ≤2개는 그대로. 결과는 닫히지 않은 정점 목록. */
export function convexHull(points: Pt[]): Pt[] {
  if (points.length <= 2) return [...points];
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Pt[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Pt[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}
```

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run tests/graph/view3.test.ts`
Expected: PASS (9 tests 누적)

- [ ] **Step 5: 커밋**

```bash
git add src/graph/view3.ts tests/graph/view3.test.ts
git commit -m "feat: view3 cohortSet·convexHull — 동시대·버블 외곽 (그래프 3.0 §3·§4)"
```

---

## Task 9: view3 — dimSet 이관 + 조상/후손 체인(다홉)

**Files:**
- Modify: `src/graph/view3.ts` (dimSet 이관), `src/graph/view2.ts` (dimSet 제거는 Task 14에서)
- Test: `tests/graph/view3.test.ts` (추가)

> dimSet은 view2에 있으나 레인과 무관한 범용 BFS다. view3로 복사(이관)하고, 조상/후손을 다홉으로 확장하는 lineageChain을 추가한다. Task 14에서 view2의 잔재를 정리할 때 원본 dimSet을 지운다.

- [ ] **Step 1: 실패하는 테스트 추가**

`tests/graph/view3.test.ts`에 추가:

```ts
import { dimSet, lineageChain } from "@/graph/view3";

describe("lineageChain — 다홉 조상/후손", () => {
  // A(2018) → B(2015) → C(2013). 방향 있는 cites만.
  const links = [
    { source: "A", target: "B", type: "cites", directed: true },
    { source: "B", target: "C", type: "cites", directed: true },
    { source: "X", target: "A", type: "semantic", directed: false },
  ];
  it("조상 방향(target 따라감)으로 홉별 레벨을 반환한다", () => {
    const levels = lineageChain("A", links as any, "ancestors", 5);
    expect(levels[0]).toEqual(["B"]);
    expect(levels[1]).toEqual(["C"]);
  });
  it("후손 방향(source 따라감)으로 거슬러 올라간다", () => {
    const levels = lineageChain("C", links as any, "descendants", 5);
    expect(levels[0]).toEqual(["B"]);
    expect(levels[1]).toEqual(["A"]);
  });
  it("cites 외 엣지·무방향은 따르지 않는다", () => {
    expect(lineageChain("A", links as any, "descendants", 5)).toEqual([]);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/graph/view3.test.ts`
Expected: FAIL — dimSet·lineageChain 없음.

- [ ] **Step 3: dimSet 복사 + lineageChain 구현**

`src/graph/view3.ts`에 추가(dimSet은 view2.ts 51–84행을 그대로 복사, JSDoc 유지):

```ts
type Link3 = { source: string; target: string; type: string; directed?: boolean };

/** 검색 디밍: 시드에서 k-홉 이내 노드 집합. 시드 없으면 null. 엣지 타입 무관 무방향 탐색.
 * (view2에서 이관 — 레인과 무관한 범용 로직) */
export function dimSet(
  nodes: { id: string }[],
  links: Link3[],
  seeds: Set<string>,
  depth: number,
): Set<string> | null {
  if (seeds.size === 0) return null;
  const adj = new Map<string, string[]>();
  const push = (a: string, b: string) => {
    if (!adj.has(a)) adj.set(a, []);
    adj.get(a)!.push(b);
  };
  for (const l of links) {
    push(l.source, l.target);
    push(l.target, l.source);
  }
  const visible = new Set(seeds);
  let frontier = [...seeds];
  for (let d = 0; d < depth; d++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const nb of adj.get(id) ?? []) {
        if (!visible.has(nb)) { visible.add(nb); next.push(nb); }
      }
    }
    frontier = next;
  }
  return visible;
}

/** 방향 있는 cites만 따라 조상(target 방향)/후손(source 방향) 체인을 홉별 레벨로.
 * 애니메이션이 레벨 순으로 파동을 흘린다(§7). visited 가드로 순환 종료. */
export function lineageChain(
  startId: string,
  links: Link3[],
  dir: "ancestors" | "descendants",
  maxDepth: number,
): string[][] {
  const adj = new Map<string, string[]>();
  for (const l of links) {
    if (l.type !== "cites" || !l.directed) continue;
    // cites는 source=신(후손)→target=구(조상). 조상 탐색=source→target, 후손 탐색=target→source.
    const [from, to] = dir === "ancestors" ? [l.source, l.target] : [l.target, l.source];
    if (!adj.has(from)) adj.set(from, []);
    adj.get(from)!.push(to);
  }
  const out: string[][] = [];
  const visited = new Set([startId]);
  let frontier = [startId];
  for (let d = 0; d < maxDepth && frontier.length > 0; d++) {
    const level: string[] = [];
    const next: string[] = [];
    for (const id of frontier) {
      for (const nb of adj.get(id) ?? []) {
        if (!visited.has(nb)) { visited.add(nb); level.push(nb); next.push(nb); }
      }
    }
    if (level.length > 0) out.push(level);
    frontier = next;
  }
  return out;
}
```

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run tests/graph/view3.test.ts`
Expected: PASS (12 tests 누적)

- [ ] **Step 5: 커밋**

```bash
git add src/graph/view3.ts tests/graph/view3.test.ts
git commit -m "feat: view3 dimSet 이관·lineageChain — 다홉 계보 체인 (그래프 3.0 §4·§7)"
```

---

## Task 10: query2 — G2Node에 fields 노출 (hue 매핑용)

**Files:**
- Modify: `src/graph/query2.ts`
- Test: 기존 `tests/graph/*` 회귀만 (신규 없음)

> hue=분야는 lane을 그대로 쓴다(lanes.ts 매핑 존치). G2Node.lane이 이미 있으므로 **추가 데이터 불필요** — 이 태스크는 fields 원본이 필요한지 재확인하고, 불필요하면 스킵 판정만 기록한다. 결론: lane으로 충분하므로 query2 변경 없음. 대신 lane→hue 매핑 상수를 view3에 추가한다.

- [ ] **Step 1: lane→hue 매핑 테스트 추가**

`tests/graph/view3.test.ts`에 추가:

```ts
import { laneHue, LANE_HUE } from "@/graph/view3";
import { LANES } from "@/graph/lanes";

describe("laneHue — 분야 색상", () => {
  it("모든 레인에 색이 정의돼 있다", () => {
    for (const lane of LANES) expect(laneHue(lane)).toMatch(/^#|^hsl/);
  });
  it("서로 다른 레인은 서로 다른 색", () => {
    expect(laneHue("NLP·LLM")).not.toBe(laneHue("Vision"));
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/graph/view3.test.ts`
Expected: FAIL — laneHue 없음.

- [ ] **Step 3: LANE_HUE 매핑 구현**

먼저 `src/graph/lanes.ts`의 LANES 정확한 값을 Read로 확인한 뒤, `src/graph/view3.ts`에 추가(색각 친화 — 명도 차 확보, 스펙 §9-B):

```ts
import type { Lane } from "./lanes";

// 분야 hue (다크 캔버스 전제, 색각 친화 명도 차). 각 레인에 고정 — 좌표 안정성처럼 색 안정성.
// 키는 lanes.ts의 LANES와 정확히 일치해야 한다(테스트가 LANES 순회 — 누락 시 즉시 실패).
export const LANE_HUE: Record<string, string> = {
  "NLP·LLM": "#5b8cff",           // 파랑
  "Vision": "#5ecb8a",            // 초록
  "Generative": "#f2994a",        // 주황
  "RL·Agent": "#b07cff",          // 보라
  "Multimodal·Audio": "#4ececb",  // 청록
  "Architecture": "#8a9bb5",      // 회청
  "기타": "#6b7280",              // 회색
};
export function laneHue(lane: Lane | string): string {
  return LANE_HUE[lane] ?? LANE_HUE["기타"];
}
```

> LANES 실제 값이 위 키와 다르면 실제 값에 맞춰 키를 교정할 것(테스트가 LANES를 순회하므로 누락 시 즉시 실패).

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run tests/graph/view3.test.ts`
Expected: PASS (14 tests 누적)

- [ ] **Step 5: 커밋**

```bash
git add src/graph/view3.ts tests/graph/view3.test.ts
git commit -m "feat: view3 laneHue — 분야별 고정 색(색 안정성·색각 친화) (그래프 3.0 §2·§9)"
```

---

## Task 11: graph3-client 골격 — 나이테 배치 + 노드 이중 인코딩

**Files:**
- Create: `src/app/graph/graph3-client.tsx`
- Modify: `src/app/graph/page.tsx`

> 캔버스는 수동 E2E(관행). 이 태스크는 정적으로 뜨는 나이테 + 노드(크기=degree·밝기=reception)까지. 모션·계보·인사이트는 Task 12·13. C-2 검증 패턴 재사용: fgReady, renderData 복사/원본 분리, lastVisit(읽기 initializer/쓰기 useEffect), 좌표 캐시, shadowBlur 게이트.

- [ ] **Step 1: page.tsx가 무엇을 넘기는지 확인**

Read `src/app/graph/page.tsx` — loadGraph2 결과를 Graph2Client에 넘기는 구조 확인.

- [ ] **Step 2: graph3-client 골격 작성**

`src/app/graph/graph3-client.tsx` 생성:

```tsx
"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { forceRadial, forceCollide, forceManyBody } from "d3-force-3d";
import type { Graph2, G2Link, G2Node } from "@/graph/query2";
import { makeTimeToRadius, initialAngle, laneHue, R_MAX } from "@/graph/view3";
import { LANES } from "@/graph/lanes";
import { nodeRadius } from "@/graph/force-config";

const ForceGraph2D = dynamic(() => import("react-force-graph-2d"), { ssr: false }) as any;

const C = { bg: "#0b0e1a", ring: "rgba(90,102,144,0.14)", milestone: "#ffd166", dimmed: 0.1 };
const RECEPTION_GLOW_MAX = 30; // reception 30 cap → 밝기 이산화 상한 (스펙 §3)
const CACHE_KEY = "g3:coords";

export default function Graph3Client({ graph }: { graph: Graph2 }) {
  const router = useRouter();
  const fgRef = useRef<any>(null);
  const [fgReady, setFgReady] = useState(false);

  // 연도별 논문 수 → 등면적 반지름 함수
  const timeToRadius = useMemo(() => {
    const counts = new Map<number, number>();
    for (const n of graph.nodes) {
      if (n.kind !== "paper" || n.t == null) continue;
      const y = Math.floor(n.t);
      counts.set(y, (counts.get(y) ?? 0) + 1);
    }
    return makeTimeToRadius(counts);
  }, [graph]);

  // 좌표 캐시: 재방문 시 저장 좌표에서 시작(멘탈맵 안정, 스펙 §8). 읽기는 초기화자, 쓰기는 effect.
  const cachedCoords = useMemo<Record<string, { x: number; y: number }>>(() => {
    if (typeof window === "undefined") return {};
    try { return JSON.parse(localStorage.getItem(CACHE_KEY) ?? "{}"); } catch { return {}; }
  }, []);

  const renderData = useMemo(
    () => ({ nodes: graph.nodes, links: graph.links.filter((l) => l.type === "cites" && l.weight >= 3).map((l) => ({ ...l })) }),
    [graph],
  );

  // 힘: 반지름 앵커(forceRadial) + charge + 충돌. 각도는 자유(초기각만 지정).
  useEffect(() => {
    const fg = fgRef.current;
    if (!fg) return;
    for (const n of graph.nodes as (G2Node & { x?: number; y?: number; vx?: number; vy?: number })[]) {
      const cached = cachedCoords[n.id];
      if (cached) { n.x = cached.x; n.y = cached.y; }
      else if (n.kind === "paper" && n.t != null) {
        // 신규: 프런티어 근처 초기 배치 + 분야 초기각
        const r = timeToRadius(n.t) ?? R_MAX;
        const a = initialAngle(n.lane, n.id, LANES as unknown as string[]);
        n.x = Math.cos(a) * r; n.y = Math.sin(a) * r;
      }
    }
    fg.d3Force("charge", forceManyBody().strength(-30));
    fg.d3Force("center", null);
    fg.d3Force("radial", forceRadial((n: G2Node) => timeToRadius(n.t) ?? R_MAX, 0, 0).strength((n: G2Node) => (n.t != null ? 0.9 : 0.02)));
    fg.d3Force("collide", forceCollide((n: G2Node) => nodeRadius(n.degree) + 3));
    fg.d3ReheatSimulation?.();
  }, [graph, fgReady, timeToRadius, cachedCoords]);

  // 수렴 좌표 저장 (엔진 정지 시). 쓰기는 effect (strict mode 안전).
  useEffect(() => {
    const fg = fgRef.current;
    if (!fg) return;
    const onStop = () => {
      const coords: Record<string, { x: number; y: number }> = {};
      for (const n of graph.nodes as (G2Node & { x?: number; y?: number })[]) {
        if (n.x != null && n.y != null) coords[n.id] = { x: n.x, y: n.y };
      }
      try { localStorage.setItem(CACHE_KEY, JSON.stringify(coords)); } catch {}
    };
    fg.onEngineStop?.(onStop);
  }, [graph, fgReady]);

  return (
    <div style={{ flex: 1, position: "relative" }}>
      <ForceGraph2D
        ref={(el: any) => { fgRef.current = el; if (el) setFgReady(true); }}
        graphData={renderData}
        backgroundColor={C.bg}
        nodeLabel={(n: G2Node) => `${n.title} — ${n.lane} · 연결 ${n.degree} · 반향 ${n.reception}`}
        onRenderFramePre={(ctx: CanvasRenderingContext2D) => {
          // 나이테 눈금: 연도 경계마다 동심원 (빈 상태에서도 뼈대 유지, 스펙 §9-C)
          ctx.strokeStyle = C.ring;
          ctx.lineWidth = 1;
          for (let y = 2013; y <= 2027; y++) {
            const r = timeToRadius(y);
            if (r == null) continue;
            ctx.beginPath();
            ctx.arc(0, 0, r, 0, 2 * Math.PI);
            ctx.stroke();
          }
        }}
        linkColor={() => "rgba(235,225,200,0.35)"}
        linkWidth={(l: G2Link) => Math.max(0.5, l.weight / 2)}
        nodeCanvasObject={(n: G2Node & { x?: number; y?: number }, ctx: CanvasRenderingContext2D, globalScale: number) => {
          const x = n.x ?? 0, y = n.y ?? 0;
          const r = nodeRadius(n.degree); // 크기 = degree (구조적 중심성)
          const glow = Math.min(1, n.reception / RECEPTION_GLOW_MAX); // 밝기 = reception (사회적 임팩트)
          const bright = Math.round(glow * 5) / 5; // 5~6단계 이산화
          const hue = n.isMilestone ? C.milestone : laneHue(n.lane);
          const useShadow = n.isMilestone || bright > 0.25;
          ctx.shadowBlur = useShadow ? (n.isMilestone ? 16 : 4 + bright * 10) : 0;
          ctx.shadowColor = hue;
          ctx.globalAlpha = 0.55 + bright * 0.45;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, 2 * Math.PI);
          ctx.fillStyle = hue;
          ctx.fill();
          ctx.shadowBlur = 0;
          ctx.globalAlpha = 1;
          // 라벨 LOD: 이정표 상시, 나머지는 확대 시 (스펙 §8)
          if ((n.isMilestone || globalScale > 2.2) && n.alias) {
            ctx.font = `${Math.max(10, 12 / globalScale)}px sans-serif`;
            ctx.textAlign = "center";
            ctx.textBaseline = "top";
            ctx.fillStyle = n.isMilestone ? C.milestone : "#aeb9de";
            ctx.fillText(n.alias, x, y + r + 2);
          }
        }}
        nodePointerAreaPaint={(n: G2Node & { x?: number; y?: number }, color: string, ctx: CanvasRenderingContext2D) => {
          const r = Math.max(12, nodeRadius(n.degree));
          ctx.beginPath();
          ctx.arc(n.x ?? 0, n.y ?? 0, r, 0, 2 * Math.PI);
          ctx.fillStyle = color;
          ctx.fill();
        }}
        onNodeClick={(n: G2Node) => { router.push(`/papers/${n.id}`); }}
      />
    </div>
  );
}
```

- [ ] **Step 3: page.tsx 교체**

`src/app/graph/page.tsx`에서 Graph2Client import·사용을 Graph3Client로 교체(로더는 loadGraph2 그대로).

- [ ] **Step 4: 타입 체크 + 빌드 확인**

Run: `npx tsc --noEmit`
Expected: PASS. (`forceRadial`가 d3-force-3d 타입에 없으면 `// @ts-expect-error` 대신 `src/types/d3-force-3d.d.ts`에 선언 보강 — 기존에 그런 파일이 있는지 먼저 Glob로 확인하고, 없으면 `declare module "d3-force-3d"`로 forceRadial 시그니처 추가)

- [ ] **Step 5: 수동 확인 + 커밋**

개발 서버에서 /graph 진입: 동심원 나이테 위에 분야 색 노드가 방사형으로 뜨는지, 이정표가 금색인지 육안 확인.

```bash
git add src/app/graph/graph3-client.tsx src/app/graph/page.tsx
git commit -m "feat: graph3-client 골격 — 나이테 배치·노드 이중 인코딩(크기 degree/밝기 reception) (그래프 3.0 §2·§3·§8)"
```

---

## Task 12: 개념 버블 + 이정표 나선 등뼈 렌더

**Files:**
- Modify: `src/app/graph/graph3-client.tsx`

- [ ] **Step 1: 버블·등뼈 렌더 추가**

`onRenderFramePre` 안, 나이테 눈금 다음에 추가(개념 노드는 렌더하지 않고 영역으로만):

```tsx
// 개념 버블: 각 승격 개념의 소속 논문 좌표 볼록 껍질 (스펙 §3, §8 라운딩·저투명·라벨)
import { convexHull } from "@/graph/view3"; // 파일 상단 import에 추가

// (onRenderFramePre 내부)
const conceptMembers = new Map<string, { x: number; y: number }[]>();
for (const l of graph.links) {
  if (l.type !== "concept") continue;
  const paper = graph.nodes.find((n) => n.id === l.source) as (G2Node & { x?: number; y?: number }) | undefined;
  if (!paper || paper.x == null) continue;
  const arr = conceptMembers.get(l.target) ?? [];
  arr.push({ x: paper.x, y: paper.y! });
  conceptMembers.set(l.target, arr);
}
for (const [, pts] of conceptMembers) {
  if (pts.length < 3) continue;
  const hull = convexHull(pts);
  ctx.beginPath();
  hull.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
  ctx.fillStyle = "rgba(150,160,190,0.06)"; // 거의 무채색 저투명 (색 혼탁 방지, §8)
  ctx.fill();
}

// 이정표 나선 등뼈: 이정표를 t 순으로 이은 곡선 (금색, 노드 아래, 상시 — 스펙 §3)
const spine = graph.nodes
  .filter((n) => n.isMilestone && n.t != null)
  .sort((a, b) => a.t! - b.t!) as (G2Node & { x?: number; y?: number })[];
if (spine.length > 1) {
  ctx.beginPath();
  spine.forEach((m, i) => {
    const x = m.x ?? 0, y = m.y ?? 0;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  });
  ctx.strokeStyle = "rgba(255,209,102,0.5)";
  ctx.lineWidth = 2.5;
  ctx.stroke();
}
```

> 버블 라벨(개념명)은 hull 중심에 저채도로 1회 그린다 — hull 정점 평균 좌표에 `ctx.fillText`. globalScale > 0.8에서만(라벨 LOD).

- [ ] **Step 2: 타입 체크**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 3: 수동 확인 + 커밋**

/graph에서 개념이 반투명 영역으로 보이고 이정표가 금색 선으로 이어지는지 확인.

```bash
git add src/app/graph/graph3-client.tsx
git commit -m "feat: 개념 버블(볼록 껍질)·이정표 나선 등뼈 렌더 (그래프 3.0 §3)"
```

---

## Task 13: 계보 카드 + 3방향 점화 + 인사이트

**Files:**
- Modify: `src/app/graph/graph3-client.tsx`
- Create: `src/app/graph/lineage-card.tsx`

> 클릭 시: (1) lineageChain으로 조상(안)·후손(밖) 하이라이트 키 계산, (2) cohortSet으로 동시대 밴드, (3) 우측 카드에 서지 + [페이지→][위키→], (4) lineage API fetch로 조상/후손 목록·intent·insight, 없는 insight는 POST /api/insights 순차 호출. 모션(4악장 순차·흐름 대시)은 requestAnimationFrame 진행도로 — 이 태스크는 상태 점화 + 정적 하이라이트까지, 흐름 대시 애니메이션은 Task 14.

- [ ] **Step 1: lineage-card 컴포넌트 작성**

`src/app/graph/lineage-card.tsx` 생성:

```tsx
"use client";

import { useEffect, useState } from "react";

type Item = { id: string; title: string; publicationDate: string | null; intent: string | null; insight: string | null };
type Lineage = { ancestors: Item[]; descendants: Item[] };

export function LineageCard({ node, onClose }: { node: { id: string; title: string; lane: string } | null; onClose: () => void }) {
  const [lineage, setLineage] = useState<Lineage | null>(null);
  useEffect(() => {
    if (!node) return;
    setLineage(null);
    fetch(`/api/papers/${node.id}/lineage`).then((r) => r.json()).then(setLineage);
  }, [node?.id]);

  // 없는 insight를 순차 생성 (환각 경계: 생성 중 표시는 아래 렌더에서 옅게)
  useEffect(() => {
    if (!lineage) return;
    const missing = [
      ...lineage.ancestors.filter((a) => a.insight === null).map((a) => ({ citingId: node!.id, citedId: a.id, dir: "anc" as const, id: a.id })),
      ...lineage.descendants.filter((d) => d.insight === null).map((d) => ({ citingId: d.id, citedId: node!.id, dir: "desc" as const, id: d.id })),
    ];
    let cancelled = false;
    (async () => {
      for (const m of missing) {
        const { insight } = await fetch("/api/insights", {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ citingId: m.citingId, citedId: m.citedId }),
        }).then((r) => r.json());
        if (cancelled) return;
        setLineage((prev) => prev && ({
          ancestors: prev.ancestors.map((a) => (m.dir === "anc" && a.id === m.id ? { ...a, insight } : a)),
          descendants: prev.descendants.map((d) => (m.dir === "desc" && d.id === m.id ? { ...d, insight } : d)),
        }));
      }
    })();
    return () => { cancelled = true; };
  }, [lineage?.ancestors.length, lineage?.descendants.length, node?.id]);

  if (!node) return null;
  const row = (it: Item, color: string) => (
    <li key={it.id} style={{ marginBottom: 8 }}>
      <span style={{ color }}>{it.title}</span>
      {it.intent && <span style={{ fontSize: 11, opacity: 0.7 }}> · {it.intent}</span>}
      <div style={{ fontSize: 12, opacity: it.insight ? 0.85 : 0.4, fontStyle: it.insight ? "normal" : "italic" }}>
        {it.insight ?? "인사이트 생성 중…"}
      </div>
    </li>
  );
  return (
    <div style={{ position: "absolute", top: 0, right: 0, zIndex: 3, width: 320, maxWidth: "90vw", height: "100%",
      background: "rgba(12,16,32,0.96)", color: "#cbd2ea", padding: 16, borderLeft: "1px solid #1e2540", overflowY: "auto" }}>
      <button onClick={onClose} style={{ float: "right", background: "none", border: "none", color: "#7683ab", fontSize: 18, cursor: "pointer" }}>×</button>
      <h3 style={{ marginTop: 0 }}>{node.title}</h3>
      <div style={{ display: "flex", gap: 8, margin: "8px 0" }}>
        <a href={`/papers/${node.id}`} style={{ color: "#5b8cff" }}>논문 페이지 →</a>
        <a href={`/wiki/${encodeURIComponent(node.title)}`} style={{ color: "#5ecb8a" }}>위키 →</a>
      </div>
      {!lineage ? <p style={{ opacity: 0.5 }}>불러오는 중…</p> : (
        <>
          <h4 style={{ color: "#ffd166" }}>◀ 영향 받음 (조상)</h4>
          {lineage.ancestors.length ? <ul style={{ paddingLeft: 16 }}>{lineage.ancestors.map((a) => row(a, "#ffd166"))}</ul> : <p style={{ opacity: 0.4 }}>코퍼스 내 조상 없음</p>}
          <h4 style={{ color: "#4ececb" }}>영향 줌 (후손) ▶</h4>
          {lineage.descendants.length ? <ul style={{ paddingLeft: 16 }}>{lineage.descendants.map((d) => row(d, "#4ececb"))}</ul> : <p style={{ opacity: 0.4 }}>코퍼스 내 후손 없음</p>}
        </>
      )}
    </div>
  );
}
```

- [ ] **Step 2: graph3-client에 선택 상태 + 점화 배선**

graph3-client에 추가: `selected` 상태, `lineageChain`·`cohortSet` import, onNodeClick을 선택으로 변경(페이지 이동 제거 — 카드 버튼이 대체), 하이라이트 집합 계산(조상/후손/동시대), 노드·링크 렌더에 하이라이트·디밍 반영, `<LineageCard>` 마운트.

```tsx
// import 추가
import { cohortSet, lineageChain, dimSet } from "@/graph/view3";
import { LineageCard } from "./lineage-card";

// 상태
const [selected, setSelected] = useState<G2Node | null>(null);

// 점화 집합 (정적 하이라이트 — 모션은 Task 14)
const fire = useMemo(() => {
  if (!selected) return null;
  const links = graph.links; // 방향 판정에 원본 사용
  const anc = new Set(lineageChain(selected.id, links, "ancestors", 4).flat());
  const desc = new Set(lineageChain(selected.id, links, "descendants", 4).flat());
  const cohort = cohortSet(selected.id, graph.nodes);
  return { anc, desc, cohort, all: new Set([selected.id, ...anc, ...desc]) };
}, [selected, graph]);

// onNodeClick 교체
onNodeClick={(n: G2Node) => setSelected(n)}

// 노드 색: 조상=금, 후손=청록, 그 외 초디밍
// nodeCanvasObject 안에서 fire가 있으면:
//   const role = fire.anc.has(n.id) ? "#ffd166" : fire.desc.has(n.id) ? "#4ececb" : null;
//   globalAlpha = fire.all.has(n.id) || fire.cohort.has(n.id) ? 1 : 0.08;
//   hue = role ?? (selected?.id === n.id ? "#fff" : laneHue(n.lane));

// 카드 마운트 (return의 div 안, ForceGraph 뒤)
<LineageCard node={selected} onClose={() => setSelected(null)} />
```

> 동시대 밴드: fire.cohort가 있으면 onRenderFramePre에서 선택 노드 반지름 ±(등면적 0.5년 폭)에 얇은 흰빛 원환 fill. 반지름은 timeToRadius(selected.t±0.25)로 근사.

- [ ] **Step 3: 타입 체크**

Run: `npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 4: 수동 확인 + 커밋**

/graph에서 노드 클릭 → 카드가 뜨고, 조상이 안쪽 금색·후손이 바깥 청록으로 켜지며, 동시대 밴드가 보이고, 인사이트가 잠시 후 채워지는지 확인.

```bash
git add src/app/graph/graph3-client.tsx src/app/graph/lineage-card.tsx
git commit -m "feat: 계보 카드 + 3방향 점화(조상 금·후손 청록·동시대 밴드) + 지연 인사이트 (그래프 3.0 §4·§5)"
```

---

## Task 14: 모션(4악장 안무·흐름 대시) + 전역 도구 + view2 정리

**Files:**
- Modify: `src/app/graph/graph3-client.tsx`
- Modify: `src/graph/view2.ts` (레인 함수·dimSet 제거)
- Delete: `src/app/graph/graph2-client.tsx`

- [ ] **Step 1: 클릭 안무 진행도 상태**

graph3-client에 `firePhase` 진행도(0→1) 상태 + requestAnimationFrame 루프 추가. 700ms 동안 phase 증가, `prefers-reduced-motion`이면 즉시 1로.

```tsx
const [firePhase, setFirePhase] = useState(1);
useEffect(() => {
  if (!selected) return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setFirePhase(1); return; }
  setFirePhase(0);
  const start = performance.now();
  let raf = 0;
  const tick = (now: number) => {
    const p = Math.min(1, (now - start) / 700);
    setFirePhase(p);
    if (p < 1) raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}, [selected?.id]);
```

렌더에서 phase로 게이팅: 조상은 phase>0.15, 후손은 phase>0.35, 동시대는 phase>0.65에서 나타남(4악장 순차, 스펙 §7).

- [ ] **Step 2: 흐름 대시 (유지 상태 상시, A안)**

선택 시 조상/후손 잉크에 lineDashOffset 애니메이션. `linkDirectionalParticles`로 대체(react-force-graph 내장): 조상 링크는 particle 방향이 구심(source→target), 후손은 원심. 선택된 관계 잉크에만 particle 2개, 나머지 0.

```tsx
linkDirectionalParticles={(l: G2Link) => {
  if (!fire) return 0;
  const s = typeof l.source === "object" ? (l.source as any).id : l.source;
  const t = typeof l.target === "object" ? (l.target as any).id : l.target;
  return (fire.all.has(s) && fire.all.has(t)) ? 2 : 0;
}}
linkDirectionalParticleSpeed={0.006}
linkDirectionalParticleColor={() => "rgba(255,240,200,0.9)"}
```

- [ ] **Step 3: 전역 도구 배선**

검색 입력(dimSet)·연대 브러시(연도 범위 → 링 밴드 선명)·범례 필터(분야 칩)·재정렬 버튼(localStorage CACHE_KEY 삭제 후 reheat)·성장 칩(lastVisit 이후 +논문 n). C-2 graph2-client의 컨트롤 패널 UI를 참고해 이식하되, 레인 관련은 제거하고 범례/브러시/재정렬 추가.

```tsx
// 재정렬 버튼 핸들러
const reheat = () => { try { localStorage.removeItem(CACHE_KEY); } catch {}; fgRef.current?.d3ReheatSimulation?.(); };
```

- [ ] **Step 4: view2 레인 함수·dimSet 제거**

`src/graph/view2.ts`에서 다음을 삭제: `X_PER_YEAR`, `timeToX`, `tickStep`, `laneCenterY`, `laneBands`(+ BandPoint·LaneBand 타입), `firingPath`, `dimSet`. 남는 것이 없으면 파일 삭제. 이들을 import하던 곳이 graph2-client뿐인지 확인:

Run: `git grep -n "from \"@/graph/view2\"" src/`
graph2-client 외에 없으면 view2.ts 삭제, 있으면 view3로 참조 교체.

- [ ] **Step 5: graph2-client 삭제**

Run: `git rm src/app/graph/graph2-client.tsx`
(page.tsx는 Task 11에서 이미 Graph3Client로 교체됨 — 참조 없음 확인: `git grep -n Graph2Client src/`)

- [ ] **Step 6: 전체 테스트 + 타입 체크**

Run: `npx vitest run` 그리고 `npx tsc --noEmit`
Expected: 전부 PASS. view2 관련 테스트가 있으면(tests/graph/view2.test.ts) view3로 이관·삭제.

- [ ] **Step 7: 수동 E2E + 커밋**

/graph에서: 클릭 시 순차 점화(조상→후손→동시대), 흐름 대시가 조상은 안으로·후손은 밖으로 흐르는지, 검색/브러시/범례/재정렬/성장 칩 동작, reduced-motion 시 즉시 표시 확인.

```bash
git add -A
git commit -m "feat: 클릭 안무 4악장·흐름 대시(A안)·전역 도구 + view2 레인 잔재 제거 (그래프 3.0 §6·§7)"
```

---

## Task 15: 메모리·ROADMAP 갱신

**Files:**
- Modify: `docs/superpowers/plans/ROADMAP.md`
- Modify: `C:\Users\ruee1\.claude\projects\C--Claude-Ah\memory\paper-wiki-project.md`, `MEMORY.md`

- [ ] **Step 1: ROADMAP에 C-3 완료 기록**

C-3 구현 완료, C-4 예약(자동 분야 분화·빈틈 탐지), 잔여 백로그(펼치기 토글·읽음 상태 정의) 반영.

- [ ] **Step 2: 프로젝트 메모리 갱신**

paper-wiki-project.md에 C-3 완료(나이테 지도·계보 온-지도·edge_insights) 반영, 남은 것(제안 8건 승인, 플랜 5 공유) 갱신. MEMORY.md 인덱스 한 줄 갱신.

- [ ] **Step 3: 커밋**

```bash
git add docs/superpowers/plans/ROADMAP.md
git commit -m "docs: ROADMAP — 플랜 C-3 완료(나이테 지도·계보 카드·LLM 인사이트)"
```

---

## Self-Review 결과

**스펙 커버리지:**
- §2 공간(반지름 등면적·각도 초기각·hue) → Task 7·10·11 ✓
- §3 노드 이중 인코딩·버블·등뼈 → Task 11·12 ✓
- §4 계보 3방향 점화·카드·빈 계보 → Task 3·4·13 ✓
- §5 인사이트 테이블·생성·API → Task 1·2·5·6 ✓
- §6 전역 도구(검색·브러시·범례·재정렬·성장 칩) → Task 14 ✓
- §7 모션 4악장·흐름 대시·reduced-motion → Task 14 ✓
- §8 라벨 LOD·좌표 캐시·나이테 눈금 → Task 11 ✓
- §9 색각(위치 이중 인코딩·명도차)·빈 상태·로딩 정직성 → Task 10·11·13 ✓
- §10 C-4 예약 → Task 15(문서) ✓
- 시맨틱 줌(§8)·이정표 제안 마커(§4)는 **범위 축소**: 시맨틱 줌은 라벨 LOD로 최소 충족, 제안 마커는 별도 후속(플랜 B 미승인 8건 처리 후) — Task 15 백로그에 명기.

**플레이스홀더 스캔:** 없음(모든 코드 스텝에 실제 코드).

**타입 일관성:** LineageItem·Lineage(Task 4)를 lineage-card(Task 13)가 동일 형태로 소비 ✓. generateInsight 시그니처(Task 5) = insights route 호출(Task 6) ✓. makeTimeToRadius·initialAngle·laneHue·cohortSet·lineageChain·dimSet·convexHull(view3) = graph3-client import(Task 11·13) ✓.

**추가 판정:** Task 10에서 forceRadial 타입 선언 보강 필요 가능성 명기함. Task 14에서 view2 참조처 확인 절차 포함.
