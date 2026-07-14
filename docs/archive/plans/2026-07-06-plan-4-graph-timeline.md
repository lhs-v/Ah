# 플랜 4: 임베딩 + 연관성 그래프 + 히스토리 타임라인 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 업로드된 논문에 임베딩을 붙이고, 인용/의미유사도/위키공동참조 3종 엣지로 논문 연관성 그래프를 그리며, 튜링 1950부터의 이정표 시드가 놓인 히스토리 타임라인에 논문을 배치한다.

**Architecture:** ingestion 파이프라인에 `embed` 스텝을 추가(mxbai-embed-large, 1024차원, Ollama)하고, `edges` 테이블을 3종 엣지로 채우는 `graph` 스텝을 추가한다. 유사도 검색은 pgvector가 아닌 **JS 코사인 유사도**로 구현한다 — 소규모(논문 수백 편) 스케일에서 충분하고, PGlite 테스트 환경에서 실제 로직을 검증할 수 있기 때문이다(pgvector는 PGlite 미지원). 벡터는 `jsonb`(number[])로 저장한다. 그래프 뷰(`/graph`)와 타임라인(`/timeline`)은 서버에서 노드·엣지·이정표를 조립해 클라이언트 컴포넌트에 넘긴다. 이정표는 PDF 없는 `kind:"milestone"` 논문 레코드 + 위키 페이지로 시드한다.

**Tech Stack:** Next.js 16 App Router, Drizzle ORM + postgres-js, PGlite(테스트), Ollama `/api/embeddings`(mxbai-embed-large), Vitest, react-force-graph-2d(그래프), 순수 SVG(타임라인).

---

## 설계 입력 반영 (ROADMAP "플랜 4 설계 입력" 4건)

이 플랜은 `docs/superpowers/plans/ROADMAP.md`의 필수 입력을 다음과 같이 반영한다:

1. **paper_reception에 citing 식별자 컬럼 추가** → Task 1에서 `citingS2Id`, `citingArxivId` 컬럼 추가 + S2 매핑 수정(Task 2). 인용 엣지의 노드 조인 원천.
2. **reception의 intent를 인용 엣지 가중치 신호로** → Task 11에서 citation 엣지 가중치에 intent(methodology > result > background) 반영.
3. **wiki_links가 위키 공동참조 엣지 원천** → Task 12에서 wiki_links를 공동참조로 변환. (슬러그 드리프트 정리는 백로그 유지 — 엣지는 현 슬러그 기준으로 생성하되, 드리프트가 그래프를 오염시키지 않도록 Task 12에서 slugify 재정규화를 한 번 적용.)
4. **activity_log.action enum 표준화** → Task 3에서 `action`을 enum(`wiki_update`/`graph_update`/`embed`)으로 좁히고 스키마 문서화.

## 결정된 파라미터 (사용자 확인 완료)

- **임베딩 모델**: `mxbai-embed-large` (Ollama, 실측 1024차원, 이미 pull 완료)
- **이정표 시드**: 스펙대로 15~20개 (튜링 1950 ~ InstructGPT 2022)
- **범위**: 한 플랜에 전부 (임베딩 → 엣지 3종 → 그래프 뷰 → 타임라인+시드)

---

## 파일 구조

**새로 만드는 파일:**
- `src/embeddings/model.ts` — Ollama 임베딩 어댑터(`embed(text): Promise<number[]>`) + 코사인 유사도
- `src/embeddings/store.ts` — 논문 임베딩 저장/조회, top-k 유사 논문 계산
- `src/graph/edges.ts` — 3종 엣지 빌더(`rebuildEdgesForPaper`)
- `src/graph/query.ts` — 그래프 뷰용 노드+엣지 조회(`loadGraph`)
- `src/graph/timeline.ts` — 타임라인용 논문+이정표 조회(`loadTimeline`)
- `src/milestones/seed.ts` — 이정표 시드 데이터(배열) + `seedMilestones(db)` (idempotent)
- `src/app/graph/page.tsx` — 그래프 뷰 서버 컴포넌트
- `src/app/graph/graph-client.tsx` — react-force-graph 클라이언트 래퍼
- `src/app/timeline/page.tsx` — 타임라인 서버 컴포넌트
- `src/app/timeline/timeline-client.tsx` — SVG 타임라인 클라이언트
- `drizzle/0004_*.sql` — 마이그레이션(자동 생성)
- 테스트: `tests/embeddings/model.test.ts`, `tests/embeddings/store.test.ts`, `tests/graph/edges.test.ts`, `tests/graph/query.test.ts`, `tests/graph/timeline.test.ts`, `tests/milestones/seed.test.ts`

**수정하는 파일:**
- `src/db/schema.ts` — `embeddings` 테이블 추가, `edges` 테이블 추가, `paperReception`에 citing 식별자 2컬럼, `activityLog.action` enum화, `ingestJobs.step`에 `embed`/`graph` 추가
- `src/ingest/semantic-scholar.ts` — `ReceptionItem`에 citing 식별자, `s2CitationContexts` fields+매핑
- `src/ingest/steps.ts` — `embed`, `graph` 스텝 추가, 파이프라인 연결(metadata→embed→reception→graph→wiki 순서 변경)
- `src/ingest/queue.ts` — `StepRegistry`에 `embed`/`graph` 추가
- `src/app/page.tsx` / `src/app/wiki/page.tsx` — 상단 네비에 그래프/타임라인 링크
- `.env.example` — `OLLAMA_EMBED_MODEL` 문서화

---

## Task 1: 스키마 확장 — embeddings, edges, reception 식별자, action enum, step 확장

**Files:**
- Modify: `src/db/schema.ts`
- Create: `drizzle/0004_*.sql` (drizzle-kit generate로 자동 생성)
- Test: `tests/db/schema.test.ts` (기존 파일에 추가) — 아래 Task 4에서 별도로 다룸

- [ ] **Step 1: 스키마에 embeddings, edges 테이블과 컬럼 추가**

`src/db/schema.ts`의 맨 아래(activityLog 정의 뒤)에 추가하고, 기존 정의 3곳을 수정한다.

먼저 `paperReception`에 citing 식별자 2컬럼 추가 (기존 정의 수정):

```ts
export const paperReception = pgTable("paper_reception", {
  id: uuid("id").primaryKey().defaultRandom(),
  paperId: uuid("paper_id")
    .notNull()
    .references(() => papers.id, { onDelete: "cascade" }),
  source: text("source", { enum: ["s2_context"] }).notNull(),
  text: text("text").notNull(),
  intent: text("intent"),
  citingTitle: text("citing_title"),
  // 인용 엣지의 노드 조인 원천 (S2 응답에 이미 포함 — 추가 API 비용 없음)
  citingS2Id: text("citing_s2_id"),
  citingArxivId: text("citing_arxiv_id"),
  url: text("url"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});
```

`activityLog`의 `action`을 enum으로 좁힘 (기존 정의 수정):

```ts
export const activityLog = pgTable("activity_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  action: text("action", { enum: ["wiki_update", "graph_update", "embed"] }).notNull(),
  detail: text("detail").notNull(),
  paperId: uuid("paper_id").references(() => papers.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});
```

`ingestJobs`의 `step` enum에 `embed`, `graph` 추가 (기존 정의 수정):

```ts
  step: text("step", { enum: ["extract", "metadata", "embed", "reception", "graph", "wiki"] }).notNull(),
```

맨 아래에 두 테이블 추가:

```ts
export const embeddings = pgTable("embeddings", {
  id: uuid("id").primaryKey().defaultRandom(),
  paperId: uuid("paper_id")
    .notNull()
    .references(() => papers.id, { onDelete: "cascade" })
    .unique(),
  model: text("model").notNull(),
  // pgvector 대신 jsonb(number[]) — PGlite 테스트 호환 + 소규모(수백 편)엔 JS 코사인으로 충분
  vector: jsonb("vector").$type<number[]>().notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const edges = pgTable(
  "edges",
  {
    // paper↔paper 무방향 엣지. srcId < dstId로 정규화해 중복 방지(Task 11 참조)
    srcId: uuid("src_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    dstId: uuid("dst_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    type: text("type", { enum: ["citation", "semantic", "wiki"] }).notNull(),
    weight: integer("weight").notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.srcId, t.dstId, t.type] })],
);
```

- [ ] **Step 2: 마이그레이션 생성**

Run: `npm run db:generate`
Expected: `drizzle/0004_*.sql` 생성. 파일에 `CREATE TABLE "embeddings"`, `CREATE TABLE "edges"`, `ALTER TABLE "paper_reception" ADD COLUMN "citing_s2_id"`, `ADD COLUMN "citing_arxiv_id"`가 포함되어야 함.

- [ ] **Step 3: 생성된 마이그레이션 확인 (PGlite 호환 점검)**

생성된 `drizzle/0004_*.sql`을 열어 확인한다. `vector` 컬럼이 `jsonb`로 나와야 한다(pgvector 타입이 아님). `edges`의 PK가 `(src_id, dst_id, type)`인지 확인.

만약 drizzle이 `embeddings.paperId`의 `.unique()`를 별도 `ALTER TABLE ... ADD CONSTRAINT ... UNIQUE`가 아닌 인라인으로 냈다면 그대로 두어도 PGlite에서 동작한다. 문제 없으면 다음 단계로.

- [ ] **Step 4: 마이그레이션을 실 DB에 적용**

Run: `npm run db:migrate`
Expected: `[✓] migrations applied` 류 출력. 에러 없이 완료.

- [ ] **Step 5: 커밋**

```bash
git add src/db/schema.ts drizzle/
git commit -m "feat: add embeddings/edges tables, reception citing ids, action enum, embed/graph steps"
```

---

## Task 2: S2 인용 응답에서 citing 논문 식별자 매핑

**Files:**
- Modify: `src/ingest/semantic-scholar.ts`
- Test: `tests/ingest/semantic-scholar.test.ts`

- [ ] **Step 1: 실패 테스트 작성**

`tests/ingest/semantic-scholar.test.ts`의 `s2CitationContexts` describe 블록 안(기존 `"영향력 있는 인용을 앞세워..."` 테스트 아래)에 추가한다. 먼저 기존 `CITATIONS` 픽스처의 `citingPaper`에 `paperId`를 넣어야 하므로, 새 픽스처를 테스트 내부에 정의한다:

```ts
  it("citing 논문의 s2Id/arxivId를 매핑한다 (인용 엣지 노드 조인용)", async () => {
    const withIds = {
      data: [
        {
          isInfluential: true,
          contexts: ["We adopt [1]."],
          intents: ["methodology"],
          citingPaper: { paperId: "s2-citing-1", title: "Follow-up A", externalIds: { ArXiv: "2001.00001" } },
        },
      ],
    };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(withIds))));
    const items = await s2CitationContexts("abc123", 10);
    expect(items[0].citingS2Id).toBe("s2-citing-1");
    expect(items[0].citingArxivId).toBe("2001.00001");
  });

  it("citing paperId가 없으면 null (조인 불가 항목도 컨텍스트는 보존)", async () => {
    const noId = {
      data: [{ isInfluential: true, contexts: ["c"], intents: [], citingPaper: { title: "X" } }],
    };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(noId))));
    const items = await s2CitationContexts("abc123", 10);
    expect(items[0].citingS2Id).toBeNull();
    expect(items[0].citingArxivId).toBeNull();
  });
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `npm test -- semantic-scholar`
Expected: FAIL — `items[0].citingS2Id`가 `undefined`(타입 에러 또는 런타임 undefined).

- [ ] **Step 3: ReceptionItem 타입과 매핑 수정**

`src/ingest/semantic-scholar.ts`에서 `ReceptionItem` 타입에 두 필드를 추가하고, `s2CitationContexts`의 fields 쿼리와 매핑을 수정한다.

`ReceptionItem` 타입 (기존 정의 수정):

```ts
export type ReceptionItem = {
  source: "s2_context";
  text: string;
  intent: string | null;
  citingTitle: string | null;
  citingS2Id: string | null;
  citingArxivId: string | null;
  url: string | null;
};
```

`s2CitationContexts` 함수 (fields에 `citingPaper.paperId` 추가, 매핑에 두 필드 추가):

```ts
export async function s2CitationContexts(s2Id: string, limit: number): Promise<ReceptionItem[]> {
  const raw = await s2Get(
    // S2가 관련도순으로 주는 인용 페이지 크기(100) — 출력 개수 limit 파라미터와는 별개
    `/paper/${s2Id}/citations?fields=contexts,intents,isInfluential,citingPaper.paperId,citingPaper.title,citingPaper.externalIds&limit=100`,
  );
  const data: any[] = raw?.data ?? [];
  data.sort((a, b) => Number(b.isInfluential) - Number(a.isInfluential));
  const items: ReceptionItem[] = [];
  for (const c of data) {
    for (const ctx of c.contexts ?? []) {
      if (!ctx?.trim()) continue;
      const arxiv = c.citingPaper?.externalIds?.ArXiv;
      items.push({
        source: "s2_context",
        text: ctx,
        intent: c.intents?.[0] ?? null,
        citingTitle: c.citingPaper?.title ?? null,
        citingS2Id: c.citingPaper?.paperId ?? null,
        citingArxivId: arxiv ?? null,
        url: arxiv ? `https://arxiv.org/abs/${arxiv}` : null,
      });
      if (items.length >= limit) return items;
    }
  }
  return items;
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npm test -- semantic-scholar`
Expected: PASS (전체 semantic-scholar 테스트).

- [ ] **Step 5: reception 스텝이 새 필드를 저장하는지 확인**

`src/ingest/steps.ts`의 `reception` 스텝은 `items.map((i) => ({ ...i, paperId }))`로 저장하므로 새 필드가 자동 포함된다. 별도 수정 불필요. `tests/ingest/reception.test.ts`의 기존 `ITEMS` 픽스처가 새 필수 필드(`citingS2Id`, `citingArxivId`)를 빠뜨려 타입 에러가 나므로 픽스처를 수정한다:

```ts
const ITEMS: ReceptionItem[] = [
  { source: "s2_context", text: "We adopt [1].", intent: "methodology", citingTitle: "A", citingS2Id: "s2-a", citingArxivId: null, url: null },
  { source: "s2_context", text: "Building on [1].", intent: null, citingTitle: "B", citingS2Id: "s2-b", citingArxivId: "1", url: "https://arxiv.org/abs/1" },
];
```

- [ ] **Step 6: 전체 테스트 통과 확인**

Run: `npm test -- semantic-scholar reception`
Expected: PASS.

- [ ] **Step 7: 커밋**

```bash
git add src/ingest/semantic-scholar.ts tests/ingest/semantic-scholar.test.ts tests/ingest/reception.test.ts
git commit -m "feat: map citing paper s2Id/arxivId from S2 citation contexts"
```

---

## Task 3: 임베딩 모델 어댑터 + 코사인 유사도

**Files:**
- Create: `src/embeddings/model.ts`
- Test: `tests/embeddings/model.test.ts`

- [ ] **Step 1: 실패 테스트 작성**

```ts
import { describe, it, expect, vi, afterEach } from "vitest";
import { embed, cosineSimilarity } from "@/embeddings/model";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("embed", () => {
  it("ollama /api/embeddings를 호출하고 벡터를 반환한다", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ embedding: [0.1, 0.2, 0.3] })));
    vi.stubGlobal("fetch", fetchMock);
    const vec = await embed("transformer attention");
    expect(vec).toEqual([0.1, 0.2, 0.3]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [unknown, RequestInit];
    expect(String(url)).toContain("/api/embeddings");
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ model: "mxbai-embed-large", prompt: "transformer attention" });
  });

  it("OLLAMA_EMBED_MODEL 환경변수로 모델을 바�During다", async () => {
    vi.stubEnv("OLLAMA_EMBED_MODEL", "nomic-embed-text");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ embedding: [1] })));
    vi.stubGlobal("fetch", fetchMock);
    await embed("x");
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [unknown, RequestInit])[1].body as string);
    expect(body.model).toBe("nomic-embed-text");
  });

  it("빈 임베딩이면 throw", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ embedding: [] }))));
    await expect(embed("x")).rejects.toThrow(/빈 임베딩/);
  });

  it("비정상 응답이면 throw", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("busy", { status: 500 })));
    await expect(embed("x")).rejects.toThrow(/ollama embed 500/);
  });
});

describe("cosineSimilarity", () => {
  it("동일 벡터는 1", () => {
    expect(cosineSimilarity([1, 2, 3], [1, 2, 3])).toBeCloseTo(1, 6);
  });

  it("직교 벡터는 0", () => {
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 6);
  });

  it("반대 벡터는 -1", () => {
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1, 6);
  });

  it("영벡터는 0을 반환한다 (0 나눗셈 방지)", () => {
    expect(cosineSimilarity([0, 0], [1, 1])).toBe(0);
  });
});
```

주의: 위 테스트 2번째 `it` 제목에 오타(`바�During다`)가 있다 — 구현 전에 `"OLLAMA_EMBED_MODEL 환경변수로 모델을 바꾼다"`로 고쳐서 작성하라.

- [ ] **Step 2: 테스트 실패 확인**

Run: `npm test -- embeddings/model`
Expected: FAIL — `@/embeddings/model` 모듈 없음.

- [ ] **Step 3: 구현**

`src/embeddings/model.ts` 생성:

```ts
const DEFAULT_MODEL = "mxbai-embed-large";

/** Ollama /api/embeddings로 텍스트 하나를 임베딩한다. */
export async function embed(text: string): Promise<number[]> {
  const model = process.env.OLLAMA_EMBED_MODEL ?? DEFAULT_MODEL;
  const base = process.env.OLLAMA_BASE_URL ?? "http://localhost:11434";
  const res = await fetch(`${base}/api/embeddings`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model, prompt: text }),
  });
  if (!res.ok) throw new Error(`ollama embed ${res.status}: ${await res.text()}`);
  const json = await res.json();
  const vec = json.embedding;
  if (!Array.isArray(vec) || vec.length === 0) throw new Error("빈 임베딩 응답");
  return vec;
}

/** 코사인 유사도. 영벡터는 0. */
export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npm test -- embeddings/model`
Expected: PASS.

- [ ] **Step 5: 커밋**

```bash
git add src/embeddings/model.ts tests/embeddings/model.test.ts
git commit -m "feat: ollama embedding adapter and cosine similarity"
```

---

## Task 4: 임베딩 저장/조회 + top-k 유사 논문

**Files:**
- Create: `src/embeddings/store.ts`
- Test: `tests/embeddings/store.test.ts`

- [ ] **Step 1: 실패 테스트 작성**

```ts
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { upsertEmbedding, getEmbedding, topKSimilar } from "@/embeddings/store";

describe("upsertEmbedding / getEmbedding", () => {
  it("임베딩을 저장하고 다시 읽는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    await upsertEmbedding(db, p.id, "mxbai-embed-large", [0.1, 0.2, 0.3]);
    const got = await getEmbedding(db, p.id);
    expect(got).toEqual([0.1, 0.2, 0.3]);
  });

  it("재저장하면 덮어쓴다 (중복 없음)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    await upsertEmbedding(db, p.id, "m", [1, 0]);
    await upsertEmbedding(db, p.id, "m", [0, 1]);
    expect(await getEmbedding(db, p.id)).toEqual([0, 1]);
  });

  it("없으면 null", async () => {
    const db = await createTestDb();
    const { randomUUID } = await import("node:crypto");
    expect(await getEmbedding(db, randomUUID())).toBeNull();
  });
});

describe("topKSimilar", () => {
  it("자기 자신을 제외하고 유사도 내림차순 top-k를 반환한다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    const [c] = await db.insert(papers).values({ title: "C" }).returning();
    await upsertEmbedding(db, a.id, "m", [1, 0, 0]);
    await upsertEmbedding(db, b.id, "m", [0.9, 0.1, 0]); // a와 가까움
    await upsertEmbedding(db, c.id, "m", [0, 0, 1]); // a와 멂
    const result = await topKSimilar(db, a.id, 5);
    expect(result.map((r) => r.paperId)).toEqual([b.id, c.id]);
    expect(result[0].score).toBeGreaterThan(result[1].score);
    expect(result.find((r) => r.paperId === a.id)).toBeUndefined();
  });

  it("임베딩이 없는 논문이면 빈 배열", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    expect(await topKSimilar(db, a.id, 5)).toEqual([]);
  });

  it("k로 개수를 제한한다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    await upsertEmbedding(db, a.id, "m", [1, 0]);
    for (let i = 0; i < 5; i++) {
      const [p] = await db.insert(papers).values({ title: `P${i}` }).returning();
      await upsertEmbedding(db, p.id, "m", [1, i * 0.1]);
    }
    expect(await topKSimilar(db, a.id, 3)).toHaveLength(3);
  });
});
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `npm test -- embeddings/store`
Expected: FAIL — 모듈 없음.

- [ ] **Step 3: 구현**

`src/embeddings/store.ts` 생성:

```ts
import { eq, ne } from "drizzle-orm";
import { embeddings } from "@/db/schema";
import type { Db } from "@/db/client";
import { cosineSimilarity } from "./model";

export async function upsertEmbedding(
  db: Db,
  paperId: string,
  model: string,
  vector: number[],
): Promise<void> {
  await db
    .insert(embeddings)
    .values({ paperId, model, vector })
    .onConflictDoUpdate({ target: embeddings.paperId, set: { model, vector, createdAt: new Date() } });
}

export async function getEmbedding(db: Db, paperId: string): Promise<number[] | null> {
  const [row] = await db.select().from(embeddings).where(eq(embeddings.paperId, paperId));
  return row?.vector ?? null;
}

export type Similar = { paperId: string; score: number };

/** paperId와 코사인 유사도가 높은 다른 논문 top-k. 소규모용 브루트포스(JS). */
export async function topKSimilar(db: Db, paperId: string, k: number): Promise<Similar[]> {
  const self = await getEmbedding(db, paperId);
  if (!self) return [];
  const others = await db.select().from(embeddings).where(ne(embeddings.paperId, paperId));
  return others
    .map((o) => ({ paperId: o.paperId, score: cosineSimilarity(self, o.vector) }))
    .sort((x, y) => y.score - x.score)
    .slice(0, k);
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npm test -- embeddings/store`
Expected: PASS.

- [ ] **Step 5: 커밋**

```bash
git add src/embeddings/store.ts tests/embeddings/store.test.ts
git commit -m "feat: embedding store with brute-force top-k cosine similarity"
```

---

## Task 5: embed 파이프라인 스텝

**Files:**
- Modify: `src/ingest/steps.ts`
- Modify: `src/ingest/queue.ts`
- Test: `tests/ingest/embed-step.test.ts` (신규)

파이프라인 순서를 `extract → metadata → embed → reception → graph → wiki`로 바꾼다. embed는 metadata 뒤(초록·본문 확보 후), graph는 reception 뒤(인용 식별자 확보 후), wiki는 맨 마지막이다.

- [ ] **Step 1: 실패 테스트 작성**

`tests/ingest/embed-step.test.ts` 생성:

```ts
import { describe, it, expect, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs, embeddings } from "@/db/schema";
import { makeSteps } from "@/ingest/steps";

describe("embed step", () => {
  it("논문 본문을 임베딩해 저장하고 reception 잡을 enqueue한다", async () => {
    const db = await createTestDb();
    const [paper] = await db
      .insert(papers)
      .values({ title: "T", abstract: "abs text", fullText: "body text" })
      .returning();
    const embedFn = vi.fn(async () => [0.1, 0.2, 0.3]);
    const steps = makeSteps({ extractPdf: vi.fn(), resolve: vi.fn(), citations: vi.fn(), embed: embedFn });
    await steps.embed(db, paper.id);
    expect(embedFn).toHaveBeenCalledOnce();
    // 초록이 있으면 초록 우선으로 임베딩
    expect(embedFn.mock.calls[0][0]).toContain("abs text");
    const rows = await db.select().from(embeddings).where(eq(embeddings.paperId, paper.id));
    expect(rows).toHaveLength(1);
    expect(rows[0].vector).toEqual([0.1, 0.2, 0.3]);
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "reception"));
    expect(jobs).toHaveLength(1);
  });

  it("초록이 없으면 fullText로 임베딩한다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ title: "T", fullText: "only body" }).returning();
    const embedFn = vi.fn(async () => [1]);
    const steps = makeSteps({ extractPdf: vi.fn(), resolve: vi.fn(), citations: vi.fn(), embed: embedFn });
    await steps.embed(db, paper.id);
    expect(embedFn.mock.calls[0][0]).toContain("only body");
  });

  it("임베딩할 텍스트가 전혀 없으면 저장 없이 reception으로 넘어간다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ title: "T" }).returning();
    const embedFn = vi.fn(async () => [1]);
    const steps = makeSteps({ extractPdf: vi.fn(), resolve: vi.fn(), citations: vi.fn(), embed: embedFn });
    await steps.embed(db, paper.id);
    expect(embedFn).not.toHaveBeenCalled();
    const rows = await db.select().from(embeddings).where(eq(embeddings.paperId, paper.id));
    expect(rows).toHaveLength(0);
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "reception"));
    expect(jobs).toHaveLength(1);
  });

  it("paper가 없으면 throw", async () => {
    const db = await createTestDb();
    const { randomUUID } = await import("node:crypto");
    const steps = makeSteps({ extractPdf: vi.fn(), resolve: vi.fn(), citations: vi.fn(), embed: vi.fn() });
    await expect(steps.embed(db, randomUUID())).rejects.toThrow(/not found/);
  });
});
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `npm test -- embed-step`
Expected: FAIL — `makeSteps`가 `embed` deps를 받지 않고, `steps.embed`가 없음.

- [ ] **Step 3: steps.ts에 embed 스텝 추가 + 파이프라인 재배선**

`src/ingest/steps.ts` 수정. import에 embeddings store와 model을 추가:

```ts
import fs from "node:fs/promises";
import { eq } from "drizzle-orm";
import { papers, authors, paperAuthors, ingestJobs, paperReception } from "@/db/schema";
import type { Db } from "@/db/client";
import { extractPdfText } from "./extract";
import { resolveMetadata } from "./resolve";
import { s2CitationContexts, type ReceptionItem } from "./semantic-scholar";
import type { PaperMeta } from "./semantic-scholar";
import { generateWiki } from "@/wiki/generate";
import { embed as embedText } from "@/embeddings/model";
import { upsertEmbedding } from "@/embeddings/store";
import { rebuildEdgesForPaper } from "@/graph/edges";
```

`StepDeps` 타입에 embed 추가:

```ts
type StepDeps = {
  extractPdf: typeof extractPdfText;
  resolve: (firstPage: string) => Promise<PaperMeta | null>;
  citations: (s2Id: string, limit: number) => Promise<ReceptionItem[]>;
  embed: (text: string) => Promise<number[]>;
};
```

`makeSteps`의 기본 deps에 embed 추가:

```ts
export function makeSteps(
  deps: StepDeps = {
    extractPdf: extractPdfText,
    resolve: resolveMetadata,
    citations: s2CitationContexts,
    embed: embedText,
  },
) {
```

`metadata` 스텝의 마지막 enqueue를 `reception`에서 `embed`로 변경 (기존 마지막 문장 교체):

```ts
      // 반드시 이 스텝의 마지막 문장이어야 한다 — 재시도 시 embed 잡 중복 생성 방지
      await db.insert(ingestJobs).values({ paperId, step: "embed" });
```

새 `embed` 스텝을 `metadata`와 `reception` 사이에 추가:

```ts
    async embed(db: Db, paperId: string) {
      const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
      if (!paper) throw new Error(`paper ${paperId} not found`);
      // 초록이 있으면 초록 우선(밀도 높음), 없으면 본문 앞부분. 임베딩 입력은 8K자로 절단.
      const source = (paper.abstract?.trim() || paper.fullText?.trim() || "").slice(0, 8_000);
      if (source) {
        const vec = await deps.embed(source);
        await upsertEmbedding(db, paperId, process.env.OLLAMA_EMBED_MODEL ?? "mxbai-embed-large", vec);
      }
      // 반드시 이 스텝의 마지막 문장이어야 한다 — 재시도 시 reception 잡 중복 생성 방지
      await db.insert(ingestJobs).values({ paperId, step: "reception" });
    },
```

- [ ] **Step 4: reception 스텝의 다음 잡을 wiki에서 graph로 변경**

`reception` 스텝의 마지막 enqueue를 `wiki`에서 `graph`로 변경 (기존 마지막 문장과 주석 교체):

```ts
      // 반드시 이 스텝의 마지막 문장이어야 한다 — 재시도 시 graph 잡 중복 생성 방지
      // (여기서 크래시하면 재시도가 graph 잡을 하나 더 만들 수 있다 — graph는 idempotent라 무해)
      await db.insert(ingestJobs).values({ paperId, step: "graph" });
```

- [ ] **Step 5: graph 스텝 추가 (reception과 wiki 사이)**

`reception` 스텝 뒤에 추가:

```ts
    async graph(db: Db, paperId: string) {
      await rebuildEdgesForPaper(db, paperId);
      // 반드시 이 스텝의 마지막 문장이어야 한다 — 재시도 시 wiki 잡 중복 생성 방지
      await db.insert(ingestJobs).values({ paperId, step: "wiki" });
    },
```

주의: 이 시점에 `@/graph/edges`의 `rebuildEdgesForPaper`가 아직 없다. Task 11에서 만든다. **이 Task는 Task 11 이후에 실행하거나**, 임시로 `rebuildEdgesForPaper`를 no-op 스텁으로 두고 Task 11에서 채운다. subagent-driven 실행 시 순서 의존이 있으므로, **Task 11을 Task 5보다 먼저 실행**하는 것을 권장한다(아래 실행 순서 노트 참조).

- [ ] **Step 6: queue.ts의 StepRegistry에 embed/graph 추가**

`src/ingest/queue.ts`의 `StepRegistry` 타입 수정:

```ts
export type StepRegistry = Record<
  "extract" | "metadata" | "embed" | "reception" | "graph" | "wiki",
  (db: Db, paperId: string) => Promise<void>
>;
```

- [ ] **Step 7: 기존 큐 테스트의 registry 목에 embed/graph 추가**

`tests/ingest/queue.test.ts`와 `tests/ingest/reception.test.ts`에서 `makeSteps({...})`와 `StepRegistry` 목을 쓰는 곳에 `embed`/`graph`를 추가한다.

`tests/ingest/queue.test.ts`의 registry 목들(4곳)에 `embed: vi.fn(async () => {}), graph: vi.fn(async () => {})`를 추가한다. 예: 첫 번째 목:

```ts
    const registry: StepRegistry = { extract: vi.fn(async () => {}), metadata: vi.fn(async () => {}), embed: vi.fn(async () => {}), reception: vi.fn(async () => {}), graph: vi.fn(async () => {}), wiki: vi.fn(async () => {}) };
```

`makeSteps({...})` 호출들(queue.test.ts, reception.test.ts)에 `embed: vi.fn()`을 추가한다. 예:

```ts
    const steps = makeSteps({
      extractPdf: vi.fn(async () => ({ firstPage: "x", fullText: "y", pages: ["y"] })),
      resolve: vi.fn(async () => null),
      citations: vi.fn(),
      embed: vi.fn(),
    });
```

또한 `reception.test.ts`의 `"s2Id가 있으면 컨텍스트를 저장하고 wiki 잡을 enqueue한다"` 테스트는 이제 reception이 **graph** 잡을 enqueue하므로, 검증 대상을 바꾼다:

```ts
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "graph"));
    expect(jobs).toHaveLength(1);
```

같은 파일의 다른 두 테스트(`"재실행해도..."`, `"s2Id가 없으면..."`)도 `wiki` → `graph`로 검증 대상을 바꾼다. `"재실행해도..."`의 `wikiJobs`도 `graphJobs`로:

```ts
    const graphJobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "graph"));
    expect(graphJobs).toHaveLength(2); // 재실행마다 enqueue — 단일 워커 + idempotent라 허용
```

또한 `tests/ingest/queue.test.ts`의 `"metadata 잡을 정확히 하나만 큐에 넣는다"`(extract step 테스트)는 그대로 두고, metadata step 테스트의 `"resolve 성공 시 reception 잡을 정확히 1개 enqueue한다"`는 이제 metadata가 **embed**를 enqueue하므로 바꾼다:

```ts
  it("resolve 성공 시 embed 잡을 정확히 1개 enqueue한다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ firstPage: "x" }).returning();
    const steps = makeSteps({ resolve: vi.fn(async () => META), extractPdf: vi.fn(), citations: vi.fn(), embed: vi.fn() });
    await steps.metadata(db, paper.id);
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "embed"));
    expect(jobs).toHaveLength(1);
  });
```

- [ ] **Step 8: 테스트 통과 확인**

Run: `npm test -- embed-step queue reception`
Expected: PASS. (Task 11이 먼저 실행돼 `rebuildEdgesForPaper`가 존재해야 함.)

- [ ] **Step 9: 커밋**

```bash
git add src/ingest/steps.ts src/ingest/queue.ts tests/ingest/
git commit -m "feat: add embed and graph pipeline steps, rewire ingest order"
```

---

## Task 6: 이정표 시드 데이터 + seedMilestones

**Files:**
- Create: `src/milestones/seed.ts`
- Test: `tests/milestones/seed.test.ts`

- [ ] **Step 1: 실패 테스트 작성**

```ts
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, wikiPages } from "@/db/schema";
import { MILESTONES, seedMilestones } from "@/milestones/seed";

describe("MILESTONES 데이터", () => {
  it("15~20개의 이정표를 담는다", () => {
    expect(MILESTONES.length).toBeGreaterThanOrEqual(15);
    expect(MILESTONES.length).toBeLessThanOrEqual(20);
  });

  it("튜링 1950을 가장 이른 이정표로 포함한다", () => {
    const sorted = [...MILESTONES].sort((a, b) => a.publicationDate.localeCompare(b.publicationDate));
    expect(sorted[0].publicationDate.startsWith("1950")).toBe(true);
    expect(sorted[0].title).toContain("Computing Machinery");
  });

  it("모든 이정표에 제목·연도·한 줄 요약이 있다", () => {
    for (const m of MILESTONES) {
      expect(m.title).toBeTruthy();
      expect(m.publicationDate).toMatch(/^\d{4}/);
      expect(m.summary.length).toBeGreaterThan(5);
    }
  });
});

describe("seedMilestones", () => {
  it("milestone 논문과 위키 페이지를 만든다", async () => {
    const db = await createTestDb();
    await seedMilestones(db);
    const rows = await db.select().from(papers).where(eq(papers.kind, "milestone"));
    expect(rows.length).toBe(MILESTONES.length);
    expect(rows[0].status).toBe("ready");
    const pages = await db.select().from(wikiPages).where(eq(wikiPages.type, "paper"));
    expect(pages.length).toBe(MILESTONES.length);
  });

  it("두 번 실행해도 중복되지 않는다 (idempotent)", async () => {
    const db = await createTestDb();
    await seedMilestones(db);
    await seedMilestones(db);
    const rows = await db.select().from(papers).where(eq(papers.kind, "milestone"));
    expect(rows.length).toBe(MILESTONES.length);
    const pages = await db.select().from(wikiPages).where(eq(wikiPages.type, "paper"));
    expect(pages.length).toBe(MILESTONES.length);
  });
});
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `npm test -- milestones/seed`
Expected: FAIL — 모듈 없음.

- [ ] **Step 3: 구현**

`src/milestones/seed.ts` 생성. 이정표는 17개(튜링 1950 ~ InstructGPT 2022). arXiv ID는 검증된 값만 넣는다.

```ts
import { eq, and } from "drizzle-orm";
import { papers, wikiPages } from "@/db/schema";
import type { Db } from "@/db/client";
import { slugify } from "@/wiki/slug";

export type Milestone = {
  title: string;
  publicationDate: string; // YYYY 또는 YYYY-MM-DD
  authors: string;
  venue: string;
  arxivId: string | null;
  summary: string; // 한 줄 요약 (위키 페이지 TL;DR 시드)
};

/** AI 연구 계보의 이정표. 시작점은 코드가 아닌 데이터 — 이후 전사(前史) 추가 가능. */
export const MILESTONES: Milestone[] = [
  {
    title: "Computing Machinery and Intelligence",
    publicationDate: "1950",
    authors: "Alan M. Turing",
    venue: "Mind",
    arxivId: null,
    summary: "'기계는 생각할 수 있는가'를 묻고 튜링 테스트(모방 게임)를 제안한 AI의 출발점.",
  },
  {
    title: "The Perceptron: A Probabilistic Model for Information Storage",
    publicationDate: "1958",
    authors: "Frank Rosenblatt",
    venue: "Psychological Review",
    arxivId: null,
    summary: "가중치를 학습해 패턴을 분류하는 최초의 신경망 퍼셉트론.",
  },
  {
    title: "Learning Representations by Back-Propagating Errors",
    publicationDate: "1986",
    authors: "David E. Rumelhart, Geoffrey E. Hinton, Ronald J. Williams",
    venue: "Nature",
    arxivId: null,
    summary: "다층 신경망 학습을 실용화한 역전파(backpropagation) 알고리즘.",
  },
  {
    title: "Long Short-Term Memory",
    publicationDate: "1997",
    authors: "Sepp Hochreiter, Jürgen Schmidhuber",
    venue: "Neural Computation",
    arxivId: null,
    summary: "장기 의존성을 다루는 순환 신경망 LSTM. 음성·번역의 기반.",
  },
  {
    title: "ImageNet Classification with Deep Convolutional Neural Networks",
    publicationDate: "2012",
    authors: "Alex Krizhevsky, Ilya Sutskever, Geoffrey E. Hinton",
    venue: "NeurIPS",
    arxivId: null,
    summary: "AlexNet. ImageNet에서 압도적 성능으로 딥러닝 붐을 촉발.",
  },
  {
    title: "Efficient Estimation of Word Representations in Vector Space",
    publicationDate: "2013-01",
    authors: "Tomas Mikolov, Kai Chen, Greg Corrado, Jeffrey Dean",
    venue: "ICLR Workshop",
    arxivId: "1301.3781",
    summary: "Word2Vec. 단어를 의미 공간의 벡터로 학습하는 임베딩의 대중화.",
  },
  {
    title: "Generative Adversarial Networks",
    publicationDate: "2014-06",
    authors: "Ian J. Goodfellow, et al.",
    venue: "NeurIPS",
    arxivId: "1406.2661",
    summary: "생성자와 판별자를 경쟁시키는 GAN. 생성 모델의 새 패러다임.",
  },
  {
    title: "Adam: A Method for Stochastic Optimization",
    publicationDate: "2014-12",
    authors: "Diederik P. Kingma, Jimmy Ba",
    venue: "ICLR",
    arxivId: "1412.6980",
    summary: "적응적 학습률 최적화기 Adam. 딥러닝 표준 옵티마이저.",
  },
  {
    title: "Deep Residual Learning for Image Recognition",
    publicationDate: "2015-12",
    authors: "Kaiming He, Xiangyu Zhang, Shaoqing Ren, Jian Sun",
    venue: "CVPR",
    arxivId: "1512.03385",
    summary: "ResNet. 잔차 연결로 초심층 신경망 학습을 가능케 함.",
  },
  {
    title: "Attention Is All You Need",
    publicationDate: "2017-06",
    authors: "Ashish Vaswani, et al.",
    venue: "NeurIPS",
    arxivId: "1706.03762",
    summary: "Transformer. 어텐션만으로 시퀀스를 처리, 현대 LLM의 토대.",
  },
  {
    title: "Deep Contextualized Word Representations (ELMo)",
    publicationDate: "2018-02",
    authors: "Matthew E. Peters, et al.",
    venue: "NAACL",
    arxivId: "1802.05365",
    summary: "문맥에 따라 달라지는 단어 표현 ELMo. 사전학습 표현의 전환점.",
  },
  {
    title: "BERT: Pre-training of Deep Bidirectional Transformers",
    publicationDate: "2018-10",
    authors: "Jacob Devlin, Ming-Wei Chang, Kenton Lee, Kristina Toutanova",
    venue: "NAACL",
    arxivId: "1810.04805",
    summary: "양방향 Transformer 사전학습 BERT. NLP 벤치마크를 갈아치움.",
  },
  {
    title: "Language Models are Unsupervised Multitask Learners (GPT-2)",
    publicationDate: "2019-02",
    authors: "Alec Radford, et al.",
    venue: "OpenAI",
    arxivId: null,
    summary: "GPT-2. 대규모 언어모델의 제로샷 다중작업 능력을 보임.",
  },
  {
    title: "Scaling Laws for Neural Language Models",
    publicationDate: "2020-01",
    authors: "Jared Kaplan, et al.",
    venue: "OpenAI",
    arxivId: "2001.08361",
    summary: "모델·데이터·연산과 성능의 멱법칙 관계(스케일링 법칙).",
  },
  {
    title: "Language Models are Few-Shot Learners (GPT-3)",
    publicationDate: "2020-05",
    authors: "Tom B. Brown, et al.",
    venue: "NeurIPS",
    arxivId: "2005.14165",
    summary: "GPT-3. 175B 파라미터로 few-shot 인컨텍스트 학습을 실증.",
  },
  {
    title: "Learning Transferable Visual Models From Natural Language (CLIP)",
    publicationDate: "2021-02",
    authors: "Alec Radford, et al.",
    venue: "ICML",
    arxivId: "2103.00020",
    summary: "CLIP. 이미지-텍스트 대조학습으로 멀티모달 표현을 학습.",
  },
  {
    title: "Training Language Models to Follow Instructions (InstructGPT)",
    publicationDate: "2022-03",
    authors: "Long Ouyang, et al.",
    venue: "NeurIPS",
    arxivId: "2203.02155",
    summary: "RLHF로 지시를 따르도록 정렬한 InstructGPT. ChatGPT의 직접 전신.",
  },
];

function milestoneSlug(m: Milestone): string {
  return `paper-${slugify(m.title)}`;
}

function milestonePageContent(m: Milestone): string {
  return [
    "## TL;DR",
    m.summary,
    "## 핵심 기여",
    `${m.authors} (${m.venue}, ${m.publicationDate}). AI 연구 계보의 이정표.`,
    "## 방법",
    "(역사적 이정표 — 원문 참조)",
    "## 한계",
    "(원문 참조)",
    "## 평가와 반향",
    "후속 연구가 이 성과 위에 쌓였다.",
  ].join("\n\n");
}

/** 이정표를 milestone 논문 + 위키 페이지로 시드한다. arxivId 또는 (arxivId 없으면) title로 idempotent. */
export async function seedMilestones(db: Db): Promise<void> {
  for (const m of MILESTONES) {
    // 이미 있으면 건너뛴다 (arxivId 우선, 없으면 title+milestone)
    const existing = m.arxivId
      ? await db.select().from(papers).where(eq(papers.arxivId, m.arxivId))
      : await db.select().from(papers).where(and(eq(papers.title, m.title), eq(papers.kind, "milestone")));
    let paperId: string;
    if (existing.length > 0) {
      paperId = existing[0].id;
    } else {
      const [inserted] = await db
        .insert(papers)
        .values({
          kind: "milestone",
          status: "ready",
          title: m.title,
          publicationDate: m.publicationDate,
          arxivId: m.arxivId,
          venue: m.venue,
        })
        .returning();
      paperId = inserted.id;
    }
    // 위키 페이지 (slug 유니크로 idempotent)
    const slug = milestoneSlug(m);
    const [existingPage] = await db.select().from(wikiPages).where(eq(wikiPages.slug, slug));
    if (!existingPage) {
      await db.insert(wikiPages).values({
        slug,
        type: "paper",
        title: m.title,
        content: milestonePageContent(m),
        paperId,
        history: [{ at: new Date().toISOString(), note: "이정표 시드" }],
      });
    }
  }
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npm test -- milestones/seed`
Expected: PASS.

- [ ] **Step 5: 커밋**

```bash
git add src/milestones/seed.ts tests/milestones/seed.test.ts
git commit -m "feat: milestone seed data (Turing 1950 to InstructGPT 2022) + idempotent seeder"
```

---

## Task 7: 부팅 시 이정표 시드 (instrumentation)

**Files:**
- Modify: `src/instrumentation.ts`
- Test: 없음 (부팅 부수효과 — Task 6에서 seedMilestones 자체는 검증됨)

- [ ] **Step 1: instrumentation에서 시드 호출**

`src/instrumentation.ts` 수정. 워커 기동 직전에 이정표를 시드한다(한 번, idempotent):

```ts
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { db } = await import("@/db/client");
    const { runNextJob, resetStaleJobs } = await import("@/ingest/queue");
    const { seedMilestones } = await import("@/milestones/seed");
    await seedMilestones(db); // idempotent — 이정표 논문/위키 페이지 보장
    await resetStaleJobs(db);
    let running = false;
    setInterval(async () => {
      if (running) return;
      running = true;
      try {
        while (await runNextJob(db)) {
          /* drain */
        }
      } catch (e) {
        console.error("[worker]", e);
      } finally {
        running = false;
      }
    }, 2000);
    console.log("[worker] ingest worker started");
  }
}
```

- [ ] **Step 2: 타입 체크**

Run: `npx tsc --noEmit`
Expected: 에러 없음.

- [ ] **Step 3: 커밋**

```bash
git add src/instrumentation.ts
git commit -m "feat: seed milestones on server boot"
```

---

## Task 8: 인용 엣지 빌더 (citation)

**Files:**
- Create: `src/graph/edges.ts` (citation 부분 먼저)
- Test: `tests/graph/edges.test.ts`

**엣지 정규화 규약**: 모든 엣지는 무방향. `srcId`, `dstId`를 문자열 비교로 정렬해 `srcId <= dstId`가 되도록 저장한다. 이렇게 하면 (A,B)와 (B,A)가 같은 PK가 되어 중복되지 않는다.

- [ ] **Step 1: 실패 테스트 작성 (citation)**

`tests/graph/edges.test.ts` 생성:

```ts
import { describe, it, expect } from "vitest";
import { eq, and } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, paperReception, edges, wikiPages, wikiLinks } from "@/db/schema";
import { upsertEmbedding } from "@/embeddings/store";
import { rebuildEdgesForPaper, orderedPair } from "@/graph/edges";

describe("orderedPair", () => {
  it("두 id를 문자열 순으로 정렬한다", () => {
    expect(orderedPair("b", "a")).toEqual(["a", "b"]);
    expect(orderedPair("a", "b")).toEqual(["a", "b"]);
  });
});

describe("rebuildEdgesForPaper — citation", () => {
  it("reception의 citing_s2_id가 업로드된 논문과 매칭되면 citation 엣지를 만든다", async () => {
    const db = await createTestDb();
    const [target] = await db.insert(papers).values({ title: "Target", s2Id: "s2-target" }).returning();
    const [citing] = await db.insert(papers).values({ title: "Citing", s2Id: "s2-citing" }).returning();
    // citing 논문이 target을 인용한 컨텍스트 (target의 reception에 저장됨)
    await db.insert(paperReception).values({
      paperId: target.id,
      source: "s2_context",
      text: "We use Target [1].",
      intent: "methodology",
      citingS2Id: "s2-citing",
    });
    await rebuildEdgesForPaper(db, target.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(1);
    const [a, b] = [target.id, citing.id].sort();
    expect(rows[0].srcId).toBe(a);
    expect(rows[0].dstId).toBe(b);
  });

  it("citing_arxiv_id로도 매칭한다", async () => {
    const db = await createTestDb();
    const [target] = await db.insert(papers).values({ title: "Target", s2Id: "s2-t" }).returning();
    const [citing] = await db.insert(papers).values({ title: "Citing", arxivId: "2001.00001" }).returning();
    await db.insert(paperReception).values({
      paperId: target.id,
      source: "s2_context",
      text: "c",
      citingArxivId: "2001.00001",
    });
    await rebuildEdgesForPaper(db, target.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(1);
  });

  it("intent가 methodology면 가중치가 background보다 크다", async () => {
    const db = await createTestDb();
    const [target] = await db.insert(papers).values({ title: "T", s2Id: "s2-t" }).returning();
    const [m] = await db.insert(papers).values({ title: "M", s2Id: "s2-m" }).returning();
    await db.insert(paperReception).values([
      { paperId: target.id, source: "s2_context", text: "x", intent: "methodology", citingS2Id: "s2-m" },
    ]);
    await rebuildEdgesForPaper(db, target.id);
    const [methEdge] = await db.select().from(edges).where(and(eq(edges.type, "citation")));
    expect(methEdge.weight).toBeGreaterThanOrEqual(3);
  });

  it("매칭되는 업로드 논문이 없으면 citation 엣지 없음 (미업로드 인용은 무시)", async () => {
    const db = await createTestDb();
    const [target] = await db.insert(papers).values({ title: "T", s2Id: "s2-t" }).returning();
    await db.insert(paperReception).values({
      paperId: target.id, source: "s2_context", text: "x", citingS2Id: "s2-unknown",
    });
    await rebuildEdgesForPaper(db, target.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(0);
  });

  it("자기 자신은 매칭에서 제외 (자기루프 방지)", async () => {
    const db = await createTestDb();
    const [target] = await db.insert(papers).values({ title: "T", s2Id: "s2-self" }).returning();
    await db.insert(paperReception).values({
      paperId: target.id, source: "s2_context", text: "x", citingS2Id: "s2-self",
    });
    await rebuildEdgesForPaper(db, target.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(0);
  });
});
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `npm test -- graph/edges`
Expected: FAIL — `@/graph/edges` 없음.

- [ ] **Step 3: edges.ts 구현 (citation만, semantic/wiki는 다음 Task에서 채움)**

`src/graph/edges.ts` 생성. 이 Task에서는 citation만 구현하고, semantic/wiki는 Task 9/10에서 같은 파일에 추가한다. 단, `rebuildEdgesForPaper`는 이 논문 관련 엣지를 **전량 교체**하는 구조로 처음부터 짠다.

```ts
import { eq, or, inArray } from "drizzle-orm";
import { papers, paperReception, embeddings, edges, wikiLinks, wikiPages } from "@/db/schema";
import type { Db } from "@/db/client";
import { cosineSimilarity } from "@/embeddings/model";

/** 무방향 엣지 정규화: 문자열 순으로 정렬해 (A,B)==(B,A) 보장 */
export function orderedPair(x: string, y: string): [string, string] {
  return x <= y ? [x, y] : [y, x];
}

// 인용 의도별 가중치 (methodology가 가장 강한 관계 신호)
const INTENT_WEIGHT: Record<string, number> = { methodology: 3, result: 2, background: 1 };

type EdgeRow = { srcId: string; dstId: string; type: "citation" | "semantic" | "wiki"; weight: number };

const SEMANTIC_TOP_K = 5;
const SEMANTIC_MIN_SCORE = 0.6; // 이 미만 유사도는 엣지로 만들지 않는다 (노이즈 컷)

async function citationEdges(db: Db, paperId: string): Promise<EdgeRow[]> {
  const receptions = await db.select().from(paperReception).where(eq(paperReception.paperId, paperId));
  const s2Ids = receptions.map((r) => r.citingS2Id).filter((v): v is string => !!v);
  const arxivIds = receptions.map((r) => r.citingArxivId).filter((v): v is string => !!v);
  if (s2Ids.length === 0 && arxivIds.length === 0) return [];
  // citing 식별자로 업로드된 논문을 찾는다
  const matched = await db
    .select()
    .from(papers)
    .where(
      or(
        s2Ids.length > 0 ? inArray(papers.s2Id, s2Ids) : undefined,
        arxivIds.length > 0 ? inArray(papers.arxivId, arxivIds) : undefined,
      ),
    );
  const edgeMap = new Map<string, EdgeRow>();
  for (const r of receptions) {
    const citing = matched.find(
      (p) => (r.citingS2Id && p.s2Id === r.citingS2Id) || (r.citingArxivId && p.arxivId === r.citingArxivId),
    );
    if (!citing || citing.id === paperId) continue; // 자기루프 제외
    const [src, dst] = orderedPair(paperId, citing.id);
    const key = `${src}|${dst}`;
    const w = INTENT_WEIGHT[r.intent ?? ""] ?? 1;
    const prev = edgeMap.get(key);
    // 같은 쌍의 여러 인용 컨텍스트 중 가장 강한 intent 가중치를 취한다
    if (!prev || w > prev.weight) edgeMap.set(key, { srcId: src, dstId: dst, type: "citation", weight: w });
  }
  return [...edgeMap.values()];
}

/** 이 논문과 연결된 모든 엣지(3종)를 재계산해 전량 교체한다. idempotent. */
export async function rebuildEdgesForPaper(db: Db, paperId: string): Promise<void> {
  const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
  if (!paper) throw new Error(`paper ${paperId} not found`);

  const citation = await citationEdges(db, paperId);
  const all: EdgeRow[] = [...citation];

  // 이 논문이 걸린 기존 엣지를 지우고 새로 넣는다 (전량 교체)
  await db.delete(edges).where(or(eq(edges.srcId, paperId), eq(edges.dstId, paperId)));
  if (all.length > 0) {
    // 같은 (src,dst,type) 중복은 위에서 이미 제거됨
    await db.insert(edges).values(all).onConflictDoNothing();
  }
}
```

주의: 위 import에 `embeddings`, `wikiLinks`, `wikiPages`, `cosineSimilarity`가 지금은 안 쓰이지만 Task 9/10에서 쓴다. lint가 미사용 import로 실패하면, 해당 import를 Task 9/10에서 추가하도록 이 단계에서는 빼둔다:

이 단계의 실제 import 줄:

```ts
import { eq, or, inArray } from "drizzle-orm";
import { papers, paperReception, edges } from "@/db/schema";
import type { Db } from "@/db/client";
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npm test -- graph/edges`
Expected: PASS (citation 관련 테스트만 이 시점에 존재).

- [ ] **Step 5: 커밋**

```bash
git add src/graph/edges.ts tests/graph/edges.test.ts
git commit -m "feat: citation edges from reception citing ids with intent weights"
```

---

## Task 9: 의미 유사도 엣지 (semantic)

**Files:**
- Modify: `src/graph/edges.ts`
- Test: `tests/graph/edges.test.ts` (추가)

- [ ] **Step 1: 실패 테스트 추가**

`tests/graph/edges.test.ts`에 새 describe 블록 추가:

```ts
describe("rebuildEdgesForPaper — semantic", () => {
  it("임베딩 유사도 상위 논문과 semantic 엣지를 만든다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    await upsertEmbedding(db, a.id, "m", [1, 0, 0]);
    await upsertEmbedding(db, b.id, "m", [0.95, 0.05, 0]); // 매우 유사
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "semantic"));
    expect(rows).toHaveLength(1);
    const [src, dst] = [a.id, b.id].sort();
    expect(rows[0].srcId).toBe(src);
    expect(rows[0].dstId).toBe(dst);
  });

  it("유사도가 임계값 미만이면 엣지를 만들지 않는다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    await upsertEmbedding(db, a.id, "m", [1, 0, 0]);
    await upsertEmbedding(db, b.id, "m", [0, 1, 0]); // 직교(유사도 0)
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "semantic"));
    expect(rows).toHaveLength(0);
  });

  it("이 논문에 임베딩이 없으면 semantic 엣지 없음", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    await upsertEmbedding(db, b.id, "m", [1, 0, 0]);
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "semantic"));
    expect(rows).toHaveLength(0);
  });
});
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `npm test -- graph/edges`
Expected: FAIL — semantic 엣지가 아직 생성되지 않음.

- [ ] **Step 3: semantic 엣지 구현**

`src/graph/edges.ts` 수정. import에 embeddings와 cosineSimilarity 추가:

```ts
import { eq, or, inArray, ne } from "drizzle-orm";
import { papers, paperReception, embeddings, edges } from "@/db/schema";
import type { Db } from "@/db/client";
import { cosineSimilarity } from "@/embeddings/model";
```

`semanticEdges` 함수 추가 (citationEdges 뒤):

```ts
async function semanticEdges(db: Db, paperId: string): Promise<EdgeRow[]> {
  const [self] = await db.select().from(embeddings).where(eq(embeddings.paperId, paperId));
  if (!self) return [];
  const others = await db.select().from(embeddings).where(ne(embeddings.paperId, paperId));
  return others
    .map((o) => ({ id: o.paperId, score: cosineSimilarity(self.vector, o.vector) }))
    .filter((o) => o.score >= SEMANTIC_MIN_SCORE)
    .sort((x, y) => y.score - x.score)
    .slice(0, SEMANTIC_TOP_K)
    .map((o) => {
      const [src, dst] = orderedPair(paperId, o.id);
      // 유사도(0~1)를 1~100 정수 가중치로 (엣지 굵기 표현용)
      return { srcId: src, dstId: dst, type: "semantic" as const, weight: Math.round(o.score * 100) };
    });
}
```

`rebuildEdgesForPaper`의 `all` 조립에 semantic 추가:

```ts
  const citation = await citationEdges(db, paperId);
  const semantic = await semanticEdges(db, paperId);
  const all: EdgeRow[] = [...citation, ...semantic];
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npm test -- graph/edges`
Expected: PASS.

- [ ] **Step 5: 커밋**

```bash
git add src/graph/edges.ts tests/graph/edges.test.ts
git commit -m "feat: semantic edges from embedding cosine similarity (top-k, threshold)"
```

---

## Task 10: 위키 공동참조 엣지 (wiki)

**Files:**
- Modify: `src/graph/edges.ts`
- Test: `tests/graph/edges.test.ts` (추가)

**정의**: 두 논문 페이지가 **같은 개념/엔티티 페이지를 [[링크]]**하면 두 논문은 wiki 엣지로 연결된다(공동참조). 논문 페이지의 slug는 `paper-<title>`이고 `wiki_pages.paperId`로 논문과 연결된다. 공유 대상 slug 수가 가중치.

- [ ] **Step 1: 실패 테스트 추가**

`tests/graph/edges.test.ts`에 추가:

```ts
describe("rebuildEdgesForPaper — wiki 공동참조", () => {
  it("같은 개념을 링크한 두 논문 페이지를 wiki 엣지로 잇는다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "Paper A" }).returning();
    const [b] = await db.insert(papers).values({ title: "Paper B" }).returning();
    // 두 논문의 위키 페이지
    await db.insert(wikiPages).values([
      { slug: "paper-a", type: "paper", title: "Paper A", content: "[[transformer]]", paperId: a.id },
      { slug: "paper-b", type: "paper", title: "Paper B", content: "[[transformer]]", paperId: b.id },
    ]);
    // 둘 다 transformer를 링크
    await db.insert(wikiLinks).values([
      { fromSlug: "paper-a", toSlug: "transformer" },
      { fromSlug: "paper-b", toSlug: "transformer" },
    ]);
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "wiki"));
    expect(rows).toHaveLength(1);
    const [src, dst] = [a.id, b.id].sort();
    expect(rows[0].srcId).toBe(src);
    expect(rows[0].dstId).toBe(dst);
    expect(rows[0].weight).toBe(1); // 공유 개념 1개
  });

  it("공유 개념 수가 가중치가 된다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "Paper A" }).returning();
    const [b] = await db.insert(papers).values({ title: "Paper B" }).returning();
    await db.insert(wikiPages).values([
      { slug: "paper-a", type: "paper", title: "A", content: "x", paperId: a.id },
      { slug: "paper-b", type: "paper", title: "B", content: "x", paperId: b.id },
    ]);
    await db.insert(wikiLinks).values([
      { fromSlug: "paper-a", toSlug: "transformer" },
      { fromSlug: "paper-a", toSlug: "attention" },
      { fromSlug: "paper-b", toSlug: "transformer" },
      { fromSlug: "paper-b", toSlug: "attention" },
    ]);
    await rebuildEdgesForPaper(db, a.id);
    const [row] = await db.select().from(edges).where(eq(edges.type, "wiki"));
    expect(row.weight).toBe(2);
  });

  it("공유 개념이 없으면 wiki 엣지 없음", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    await db.insert(wikiPages).values([
      { slug: "paper-a", type: "paper", title: "A", content: "x", paperId: a.id },
      { slug: "paper-b", type: "paper", title: "B", content: "x", paperId: b.id },
    ]);
    await db.insert(wikiLinks).values([
      { fromSlug: "paper-a", toSlug: "rnn" },
      { fromSlug: "paper-b", toSlug: "cnn" },
    ]);
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "wiki"));
    expect(rows).toHaveLength(0);
  });

  it("이 논문에 위키 페이지가 없으면 wiki 엣지 없음", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "wiki"));
    expect(rows).toHaveLength(0);
  });
});
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `npm test -- graph/edges`
Expected: FAIL — wiki 엣지 미구현.

- [ ] **Step 3: wiki 엣지 구현**

`src/graph/edges.ts` 수정. import에 wikiLinks, wikiPages 추가:

```ts
import { papers, paperReception, embeddings, edges, wikiLinks, wikiPages } from "@/db/schema";
```

`wikiCorefEdges` 함수 추가:

```ts
async function wikiCorefEdges(db: Db, paperId: string): Promise<EdgeRow[]> {
  // 이 논문의 위키 페이지(paper 타입) slug
  const [selfPage] = await db
    .select()
    .from(wikiPages)
    .where(eq(wikiPages.paperId, paperId));
  if (!selfPage) return [];
  // 이 논문 페이지가 링크한 대상들 (slugify 재정규화로 드리프트 흡수)
  const selfLinks = await db.select().from(wikiLinks).where(eq(wikiLinks.fromSlug, selfPage.slug));
  const selfTargets = new Set(selfLinks.map((l) => slugify(l.toSlug)));
  if (selfTargets.size === 0) return [];

  // 다른 논문 페이지들 (paper 타입, paperId 있음, 자기 제외)
  const otherPages = await db
    .select()
    .from(wikiPages)
    .where(and(eq(wikiPages.type, "paper"), ne(wikiPages.id, selfPage.id)));
  const out: EdgeRow[] = [];
  for (const op of otherPages) {
    if (!op.paperId || op.paperId === paperId) continue;
    const opLinks = await db.select().from(wikiLinks).where(eq(wikiLinks.fromSlug, op.slug));
    const shared = new Set(opLinks.map((l) => slugify(l.toSlug)).filter((s) => selfTargets.has(s)));
    if (shared.size > 0) {
      const [src, dst] = orderedPair(paperId, op.paperId);
      out.push({ srcId: src, dstId: dst, type: "wiki", weight: shared.size });
    }
  }
  return out;
}
```

import에 `and`와 `slugify`도 추가:

```ts
import { eq, or, inArray, ne, and } from "drizzle-orm";
import { papers, paperReception, embeddings, edges, wikiLinks, wikiPages } from "@/db/schema";
import type { Db } from "@/db/client";
import { cosineSimilarity } from "@/embeddings/model";
import { slugify } from "@/wiki/slug";
```

`rebuildEdgesForPaper`의 `all` 조립에 wiki 추가:

```ts
  const citation = await citationEdges(db, paperId);
  const semantic = await semanticEdges(db, paperId);
  const wiki = await wikiCorefEdges(db, paperId);
  const all: EdgeRow[] = [...citation, ...semantic, ...wiki];
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npm test -- graph/edges`
Expected: PASS (전체 edges 테스트).

- [ ] **Step 5: 커밋**

```bash
git add src/graph/edges.ts tests/graph/edges.test.ts
git commit -m "feat: wiki co-reference edges from shared concept links"
```

---

## Task 11: 그래프 조회 (loadGraph)

**Files:**
- Create: `src/graph/query.ts`
- Test: `tests/graph/query.test.ts`

- [ ] **Step 1: 실패 테스트 작성**

`tests/graph/query.test.ts` 생성:

```ts
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, edges } from "@/db/schema";
import { loadGraph } from "@/graph/query";

describe("loadGraph", () => {
  it("노드(논문)와 엣지를 함께 반환한다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A", kind: "uploaded" }).returning();
    const [b] = await db.insert(papers).values({ title: "B", kind: "milestone" }).returning();
    const [src, dst] = [a.id, b.id].sort();
    await db.insert(edges).values({ srcId: src, dstId: dst, type: "semantic", weight: 80 });
    const graph = await loadGraph(db);
    expect(graph.nodes).toHaveLength(2);
    expect(graph.nodes.find((n) => n.id === a.id)?.title).toBe("A");
    expect(graph.nodes.find((n) => n.id === b.id)?.kind).toBe("milestone");
    expect(graph.links).toHaveLength(1);
    expect(graph.links[0]).toMatchObject({ source: src, target: dst, type: "semantic", weight: 80 });
  });

  it("엣지가 없는 고립 노드도 포함한다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "Lonely" }).returning();
    const graph = await loadGraph(db);
    expect(graph.nodes).toHaveLength(1);
    expect(graph.links).toHaveLength(0);
  });

  it("제목 없는 논문은 '(제목 미상)'으로 표시한다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({}).returning();
    const graph = await loadGraph(db);
    expect(graph.nodes[0].title).toBe("(제목 미상)");
  });
});
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `npm test -- graph/query`
Expected: FAIL — 모듈 없음.

- [ ] **Step 3: 구현**

`src/graph/query.ts` 생성:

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

- [ ] **Step 4: 테스트 통과 확인**

Run: `npm test -- graph/query`
Expected: PASS.

- [ ] **Step 5: 커밋**

```bash
git add src/graph/query.ts tests/graph/query.test.ts
git commit -m "feat: loadGraph — nodes and links for graph view"
```

---

## Task 12: 타임라인 조회 (loadTimeline)

**Files:**
- Create: `src/graph/timeline.ts`
- Test: `tests/graph/timeline.test.ts`

- [ ] **Step 1: 실패 테스트 작성**

`tests/graph/timeline.test.ts` 생성:

```ts
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { loadTimeline } from "@/graph/timeline";

describe("loadTimeline", () => {
  it("출판일 오름차순으로 논문을 반환한다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "Newer", publicationDate: "2020-05", kind: "uploaded" });
    await db.insert(papers).values({ title: "Older", publicationDate: "1950", kind: "milestone" });
    const items = await loadTimeline(db);
    expect(items.map((i) => i.title)).toEqual(["Older", "Newer"]);
    expect(items[0].year).toBe(1950);
    expect(items[0].kind).toBe("milestone");
  });

  it("출판일이 없는 논문은 제외한다 (타임라인에 배치 불가)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "No date" });
    await db.insert(papers).values({ title: "Dated", publicationDate: "2017-06" });
    const items = await loadTimeline(db);
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe("Dated");
  });

  it("연도만 있는 값과 YYYY-MM 값을 모두 파싱한다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "YearOnly", publicationDate: "1986" });
    await db.insert(papers).values({ title: "YearMonth", publicationDate: "2012-09-30" });
    const items = await loadTimeline(db);
    expect(items.find((i) => i.title === "YearOnly")?.year).toBe(1986);
    expect(items.find((i) => i.title === "YearMonth")?.year).toBe(2012);
  });
});
```

- [ ] **Step 2: 테스트 실패 확인**

Run: `npm test -- graph/timeline`
Expected: FAIL — 모듈 없음.

- [ ] **Step 3: 구현**

`src/graph/timeline.ts` 생성:

```ts
import { isNotNull, asc } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";

export type TimelineItem = {
  id: string;
  title: string;
  year: number;
  publicationDate: string;
  kind: string;
  venue: string | null;
};

export async function loadTimeline(db: Db): Promise<TimelineItem[]> {
  const rows = await db
    .select({
      id: papers.id,
      title: papers.title,
      pub: papers.publicationDate,
      kind: papers.kind,
      venue: papers.venue,
    })
    .from(papers)
    .where(isNotNull(papers.publicationDate))
    .orderBy(asc(papers.publicationDate));
  return rows
    .filter((r) => r.pub && /^\d{4}/.test(r.pub))
    .map((r) => ({
      id: r.id,
      title: r.title ?? "(제목 미상)",
      year: parseInt(r.pub!.slice(0, 4), 10),
      publicationDate: r.pub!,
      kind: r.kind,
      venue: r.venue,
    }));
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npm test -- graph/timeline`
Expected: PASS.

- [ ] **Step 5: 커밋**

```bash
git add src/graph/timeline.ts tests/graph/timeline.test.ts
git commit -m "feat: loadTimeline — papers ordered by publication date"
```

---

## Task 13: react-force-graph 설치 + 그래프 뷰 UI

**Files:**
- Modify: `package.json` (react-force-graph-2d 추가)
- Create: `src/app/graph/page.tsx`, `src/app/graph/graph-client.tsx`
- Test: 없음 (UI — 로직은 Task 11에서 검증)

- [ ] **Step 1: 의존성 설치**

Run: `npm install react-force-graph-2d`
Expected: `package.json`에 `react-force-graph-2d` 추가. 설치 성공.

주의: `react-force-graph-2d`는 내부적으로 canvas를 쓰며 SSR 불가다. 클라이언트 컴포넌트에서 `dynamic(() => import(...), { ssr: false })`로 로드해야 한다.

- [ ] **Step 2: 그래프 서버 페이지**

`src/app/graph/page.tsx` 생성:

```tsx
import Link from "next/link";
import { db } from "@/db/client";
import { loadGraph } from "@/graph/query";
import GraphClient from "./graph-client";

export const dynamic = "force-dynamic";

export default async function GraphPage() {
  const graph = await loadGraph(db);
  return (
    <main style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
      <header style={{ padding: "0.5rem 1rem", borderBottom: "1px solid #ddd" }}>
        <Link href="/" style={{ fontSize: 13 }}>← 라이브러리</Link>
        <Link href="/timeline" style={{ fontSize: 13, marginLeft: 12 }}>타임라인 →</Link>
        <strong style={{ marginLeft: 12 }}>연관성 그래프</strong>
        <span style={{ marginLeft: 8, fontSize: 12, color: "#777" }}>
          노드 {graph.nodes.length} · 엣지 {graph.links.length}
        </span>
      </header>
      {graph.nodes.length === 0 ? (
        <p style={{ padding: "1rem" }}>아직 논문이 없습니다.</p>
      ) : (
        <GraphClient graph={graph} />
      )}
    </main>
  );
}
```

- [ ] **Step 3: 그래프 클라이언트 컴포넌트**

`src/app/graph/graph-client.tsx` 생성:

```tsx
"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import type { Graph } from "@/graph/query";

// react-force-graph는 canvas 기반이라 SSR 불가
const ForceGraph2D = dynamic(() => import("react-force-graph-2d"), { ssr: false });

const EDGE_COLOR: Record<string, string> = {
  citation: "#e74c3c", // 빨강: 인용
  semantic: "#3498db", // 파랑: 의미 유사
  wiki: "#2ecc71", // 초록: 위키 공동참조
};

const EDGE_LABEL: Record<string, string> = { citation: "인용", semantic: "의미 유사", wiki: "위키 공동참조" };

export default function GraphClient({ graph }: { graph: Graph }) {
  const router = useRouter();
  const [enabled, setEnabled] = useState<Record<string, boolean>>({
    citation: true,
    semantic: true,
    wiki: true,
  });

  const filtered = useMemo(
    () => ({
      nodes: graph.nodes,
      links: graph.links.filter((l) => enabled[l.type]),
    }),
    [graph, enabled],
  );

  return (
    <div style={{ flex: 1, position: "relative" }}>
      <div style={{ position: "absolute", zIndex: 1, top: 8, left: 8, background: "rgba(255,255,255,0.9)", padding: 8, borderRadius: 6, fontSize: 13 }}>
        {(["citation", "semantic", "wiki"] as const).map((t) => (
          <label key={t} style={{ display: "block", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={enabled[t]}
              onChange={(e) => setEnabled((s) => ({ ...s, [t]: e.target.checked }))}
            />
            <span style={{ color: EDGE_COLOR[t], marginLeft: 4 }}>■</span> {EDGE_LABEL[t]}
          </label>
        ))}
      </div>
      <ForceGraph2D
        graphData={filtered}
        nodeLabel={(n: { title?: string; year?: string | null }) => `${n.title ?? ""}${n.year ? ` (${n.year})` : ""}`}
        nodeColor={(n: { kind?: string }) => (n.kind === "milestone" ? "#f39c12" : "#555")}
        nodeRelSize={6}
        linkColor={(l: { type?: string }) => EDGE_COLOR[l.type ?? ""] ?? "#ccc"}
        linkWidth={(l: { weight?: number; type?: string }) =>
          l.type === "semantic" ? Math.max(1, (l.weight ?? 50) / 40) : Math.max(1, (l.weight ?? 1))
        }
        onNodeClick={(n: { id?: string }) => {
          if (n.id) router.push(`/papers/${n.id}`);
        }}
      />
    </div>
  );
}
```

- [ ] **Step 4: 빌드 확인 (SSR 오류 없이 컴파일)**

Run: `npx tsc --noEmit`
Expected: 타입 에러 없음.

주의: react-force-graph-2d의 타입 정의가 완전하지 않을 수 있다. 콜백 파라미터에 위처럼 인라인 타입을 주어 `any` 회피. 만약 `dynamic(...)`이 타입 에러를 내면 `const ForceGraph2D = dynamic(() => import("react-force-graph-2d"), { ssr: false }) as any;`로 좁힌다(UI 컴포넌트 경계이므로 허용).

- [ ] **Step 5: 커밋**

```bash
git add package.json package-lock.json src/app/graph/
git commit -m "feat: force-directed graph view with edge-type toggles"
```

---

## Task 14: 타임라인 UI (SVG)

**Files:**
- Create: `src/app/timeline/page.tsx`, `src/app/timeline/timeline-client.tsx`
- Test: 없음 (UI — 로직은 Task 12에서 검증)

- [ ] **Step 1: 타임라인 서버 페이지**

`src/app/timeline/page.tsx` 생성:

```tsx
import Link from "next/link";
import { db } from "@/db/client";
import { loadTimeline } from "@/graph/timeline";
import TimelineClient from "./timeline-client";

export const dynamic = "force-dynamic";

export default async function TimelinePage() {
  const items = await loadTimeline(db);
  return (
    <main style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <header style={{ padding: "0.5rem 1rem", borderBottom: "1px solid #ddd" }}>
        <Link href="/" style={{ fontSize: 13 }}>← 라이브러리</Link>
        <Link href="/graph" style={{ fontSize: 13, marginLeft: 12 }}>그래프 →</Link>
        <strong style={{ marginLeft: 12 }}>히스토리 타임라인</strong>
      </header>
      {items.length === 0 ? (
        <p style={{ padding: "1rem" }}>표시할 논문이 없습니다.</p>
      ) : (
        <TimelineClient items={items} />
      )}
    </main>
  );
}
```

- [ ] **Step 2: 타임라인 클라이언트 (SVG 시간축)**

`src/app/timeline/timeline-client.tsx` 생성. x축=연도, milestone과 uploaded를 색으로 구분, 노드 클릭 시 논문 페이지로 이동:

```tsx
"use client";

import { useRouter } from "next/navigation";
import type { TimelineItem } from "@/graph/timeline";

export default function TimelineClient({ items }: { items: TimelineItem[] }) {
  const router = useRouter();
  const years = items.map((i) => i.year);
  const minYear = Math.min(...years);
  const maxYear = Math.max(...years);
  const span = Math.max(1, maxYear - minYear);

  const width = 1000;
  const leftPad = 60;
  const rightPad = 40;
  const usable = width - leftPad - rightPad;
  const x = (year: number) => leftPad + ((year - minYear) / span) * usable;

  // 같은 연도 다수 배치: 연도별로 세로로 쌓는다
  const byYear = new Map<number, TimelineItem[]>();
  for (const it of items) {
    const arr = byYear.get(it.year) ?? [];
    arr.push(it);
    byYear.set(it.year, arr);
  }

  const rowHeight = 26;
  let maxRows = 0;
  for (const arr of byYear.values()) maxRows = Math.max(maxRows, arr.length);
  const height = 80 + maxRows * rowHeight;
  const axisY = height - 40;

  // 눈금: 10년 단위
  const ticks: number[] = [];
  for (let y = Math.floor(minYear / 10) * 10; y <= maxYear; y += 10) ticks.push(y);

  return (
    <div style={{ overflowX: "auto", padding: "1rem" }}>
      <svg width={width} height={height} style={{ fontSize: 12 }}>
        {/* 축 */}
        <line x1={leftPad} y1={axisY} x2={width - rightPad} y2={axisY} stroke="#999" />
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(t)} y1={axisY - 4} x2={x(t)} y2={axisY + 4} stroke="#999" />
            <text x={x(t)} y={axisY + 20} textAnchor="middle" fill="#777">{t}</text>
          </g>
        ))}
        {/* 노드 */}
        {[...byYear.entries()].flatMap(([year, arr]) =>
          arr.map((it, idx) => {
            const cx = x(year);
            const cy = axisY - 20 - idx * rowHeight;
            const color = it.kind === "milestone" ? "#f39c12" : "#3498db";
            return (
              <g
                key={it.id}
                style={{ cursor: "pointer" }}
                onClick={() => router.push(`/papers/${it.id}`)}
              >
                <line x1={cx} y1={cy} x2={cx} y2={axisY} stroke="#ddd" />
                <circle cx={cx} cy={cy} r={5} fill={color} />
                <text x={cx + 8} y={cy + 4} fill="#333">
                  {it.title.length > 28 ? it.title.slice(0, 28) + "…" : it.title}
                </text>
              </g>
            );
          }),
        )}
      </svg>
      <p style={{ fontSize: 12, color: "#777" }}>
        <span style={{ color: "#f39c12" }}>●</span> 이정표 &nbsp;
        <span style={{ color: "#3498db" }}>●</span> 업로드 논문 &nbsp;— 클릭하면 논문 페이지로 이동
      </p>
    </div>
  );
}
```

- [ ] **Step 3: 타입 체크**

Run: `npx tsc --noEmit`
Expected: 에러 없음.

- [ ] **Step 4: 커밋**

```bash
git add src/app/timeline/
git commit -m "feat: SVG history timeline with milestone/uploaded distinction"
```

---

## Task 15: 네비게이션 링크 + .env.example

**Files:**
- Modify: `src/app/page.tsx`
- Modify: `src/app/wiki/page.tsx`
- Modify: `.env.example`
- Test: 없음

- [ ] **Step 1: 라이브러리 상단에 그래프/타임라인 링크 추가**

`src/app/page.tsx`의 `<p style={{ fontSize: 13 }}>` 블록(위키 링크가 있는 곳)을 수정:

```tsx
      <p style={{ fontSize: 13 }}>
        <Link href="/wiki">위키 →</Link>
        <Link href="/graph" style={{ marginLeft: 12 }}>그래프 →</Link>
        <Link href="/timeline" style={{ marginLeft: 12 }}>타임라인 →</Link>
      </p>
```

- [ ] **Step 2: 위키 index 상단에도 링크 추가**

`src/app/wiki/page.tsx`의 `<a href="/" style={{ fontSize: 13 }}>← 라이브러리</a>` 줄을 수정:

```tsx
      <div style={{ fontSize: 13 }}>
        <a href="/">← 라이브러리</a>
        <a href="/graph" style={{ marginLeft: 12 }}>그래프 →</a>
        <a href="/timeline" style={{ marginLeft: 12 }}>타임라인 →</a>
      </div>
```

- [ ] **Step 3: .env.example에 임베딩 모델 문서화**

`.env.example`을 읽고, `OLLAMA_MODEL` 줄 근처에 추가:

```
# 임베딩 모델 (Ollama, 기본 mxbai-embed-large — 1024차원)
OLLAMA_EMBED_MODEL=mxbai-embed-large
```

- [ ] **Step 4: 타입 체크 + 커밋**

Run: `npx tsc --noEmit`
Expected: 에러 없음.

```bash
git add src/app/page.tsx src/app/wiki/page.tsx .env.example
git commit -m "feat: nav links to graph/timeline, document OLLAMA_EMBED_MODEL"
```

---

## Task 16: 전체 테스트 + 회귀 확인

**Files:** 없음 (검증만)

- [ ] **Step 1: 전체 테스트 실행**

Run: `npm test`
Expected: 모든 테스트 PASS. 플랜 3 이후 100개 + 이번에 추가된 테스트(약 40개) 모두 통과.

- [ ] **Step 2: 타입 체크**

Run: `npx tsc --noEmit`
Expected: 에러 없음.

- [ ] **Step 3: 빌드 확인 (선택 — 시간 여유 시)**

Run: `npm run build`
Expected: 빌드 성공. react-force-graph-2d의 SSR 비활성화가 정상 동작(빌드 시 canvas import 오류 없음)하는지 확인. 실패하면 Task 13 Step 4의 `as any` 폴백 또는 `dynamic` import 설정을 점검.

- [ ] **Step 4: 커밋 (필요 시 — 앞 단계에서 이미 커밋됨)**

수정 없으면 생략.

---

## Task 17: 실 E2E 검증 (Ollama + Docker DB)

**Files:** 없음 (수동 검증)

전제: Docker `ah-db-1` 실행 중, Ollama 실행 중(`mxbai-embed-large`, `qwen3.5:9b` 존재), 마이그레이션 0004 적용됨.

- [ ] **Step 1: 개발 서버 재기동 (워커 코드 변경 → .next 삭제 필수)**

메모리 교훈: Turbopack이 instrumentation(워커) 스테일 캐시를 서빙할 수 있음. 워커·스텝 코드가 바뀌었으므로 `.next`를 지우고 재기동한다.

Run (PowerShell):
```powershell
Remove-Item -Recurse -Force .next -ErrorAction SilentlyContinue
npm run dev
```
Expected: `[worker] ingest worker started` 로그. 시드가 처음이면 이정표 17개가 papers/wiki_pages에 생성됨.

- [ ] **Step 2: 이정표 시드 확인**

브라우저에서 `http://localhost:3000/timeline` — 튜링 1950부터 InstructGPT 2022까지 17개 이정표가 시간축에 배치되어야 함. 노드 클릭 시 해당 이정표의 논문 페이지로 이동.

`http://localhost:3000/graph` — 이정표 노드들이 보임(엣지는 업로드 논문이 없으면 이정표끼리는 없음).

- [ ] **Step 3: 논문 2편 업로드 후 파이프라인 확인**

Attention/GPT-3 같은 관련 논문 PDF 2편을 `http://localhost:3000`에서 업로드. 파이프라인이 `extract → metadata → embed → reception → graph → wiki` 순으로 도는지 확인. DB에서:

```powershell
docker exec ah-db-1 psql -U paperwiki -d paperwiki -c "SELECT step, status FROM ingest_jobs ORDER BY created_at;"
docker exec ah-db-1 psql -U paperwiki -d paperwiki -c "SELECT count(*) FROM embeddings;"
docker exec ah-db-1 psql -U paperwiki -d paperwiki -c "SELECT type, count(*) FROM edges GROUP BY type;"
```
Expected: 모든 잡 done, embeddings 2행, edges에 semantic(관련 논문이면) 또는 citation/wiki 엣지.

- [ ] **Step 4: 그래프·타임라인에 업로드 논문 반영 확인**

`http://localhost:3000/graph` — 업로드한 2편이 노드로 나타나고, 관련이 있으면 엣지로 연결됨. 엣지 타입 토글(인용/의미/위키) 동작 확인.

`http://localhost:3000/timeline` — 업로드 논문이 출판연도 위치에 파란 점으로 배치됨.

- [ ] **Step 5: 결과 기록**

관측된 엣지 종류·개수, 임베딩 유사도가 실제 관련 논문을 이어주는지, 이정표 배치가 자연스러운지 메모. 품질 이슈(예: 유사도 임계값 0.6이 너무 높거나 낮음)는 백로그에 기록.

---

## 실행 순서 노트 (subagent-driven 실행 시 중요)

Task 간 코드 의존성 때문에 **번호 순서를 그대로 따르되, 다음 예외에 주의**:

- **Task 5(embed/graph 스텝)**는 `@/graph/edges`의 `rebuildEdgesForPaper`를 import한다. 이 함수는 **Task 8**에서 처음 만들어진다. 따라서 실행 순서를 **Task 8 → Task 9 → Task 10 → Task 5**로 하거나, Task 5 Step 5에서 `rebuildEdgesForPaper`를 임시 no-op 스텁으로 만들고 Task 8~10에서 실제 구현으로 대체한다. **권장: Task 1~4 → Task 8~10(edges 전체) → Task 5(스텝 배선) → Task 6~7(시드) → Task 11~17.**
- Task 3(model), Task 4(store)는 Task 8~10(edges)의 선행이다(edges가 cosineSimilarity·embeddings를 씀).
- 최종 정리: 이 순서는 각 Task가 "그 시점에 컴파일되는" 상태를 유지한다.

정리한 실제 실행 순서:
1. Task 1 (스키마)
2. Task 2 (S2 매핑)
3. Task 3 (임베딩 모델)
4. Task 4 (임베딩 저장/유사도)
5. Task 8 (citation 엣지)
6. Task 9 (semantic 엣지)
7. Task 10 (wiki 엣지)
8. Task 5 (embed/graph 스텝 배선)
9. Task 6 (이정표 시드)
10. Task 7 (부팅 시드)
11. Task 11 (그래프 조회)
12. Task 12 (타임라인 조회)
13. Task 13 (그래프 UI)
14. Task 14 (타임라인 UI)
15. Task 15 (네비 + env)
16. Task 16 (전체 테스트)
17. Task 17 (E2E)

---

## Self-Review

**1. Spec coverage (스펙 §4/5/6/7):**
- §4 임베딩·개념 태깅 Ollama 고정 → Task 3~4 (mxbai-embed-large) ✅
- §5.4 임베딩 단계 → Task 5 (embed 스텝) ✅
- §5.7 그래프 엣지 갱신(citation/semantic/wiki) → Task 8~10 ✅
- §6 데이터 모델: embeddings, edges → Task 1 ✅
- §7.4 그래프 뷰(react-force-graph, 엣지 토글, 노드 클릭) → Task 13 ✅
- §7.5 타임라인(x=출판일, 이정표 시드 15~20, 업로드 논문 배치) → Task 6/12/14 ✅
- 이정표도 위키 페이지를 가진다(§7.5) → Task 6 (milestonePageContent) ✅

**2. Placeholder scan:** 모든 코드 스텝에 실제 코드 포함. "적절히 처리" 류 없음. Task 3 Step 1의 의도적 오타(`바�During다`)는 Step에서 명시적으로 교정 지시. ✅

**3. Type consistency:**
- `rebuildEdgesForPaper(db, paperId)` — Task 5/8/9/10 일관 ✅
- `EdgeRow` 타입 — Task 8에서 정의, 9/10에서 재사용 ✅
- `orderedPair` — Task 8 정의, 8/9/10 사용 ✅
- `Graph`/`GraphNode`/`GraphLink` — Task 11 정의, Task 13에서 import ✅
- `TimelineItem` — Task 12 정의, Task 14에서 import ✅
- `StepDeps.embed`, `StepRegistry`의 embed/graph — Task 5 일관 ✅
- `ReceptionItem`의 citingS2Id/citingArxivId — Task 2 정의, Task 8에서 사용 ✅
- `embeddings.vector` jsonb number[] — Task 1 정의, Task 4에서 사용 ✅

**주의 사항 (실행자 참고):**
- PGlite는 pgvector 미지원 → 벡터를 jsonb로 저장, JS 코사인 유사도 사용 (설계 결정, 소규모 스케일에 적합)
- Ollama num_ctx 제약은 임베딩엔 무관(임베딩 입력 8K자로 절단)
- Turbopack 스테일 캐시 → E2E 전 `.next` 삭제 (Task 17 Step 1)
