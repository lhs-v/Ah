# 플랜 C-1 — 관계 복구 + 이정표 수리 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** citation·wiki 엣지 0을 복구(references 수집 + wiki 후 재계산)하고 이정표 판정의 제안 0건을 수리(후보 번호 매핑 + 드랍 카운트)한다.

**Architecture:** 스펙 `docs/superpowers/specs/2026-07-11-graph2-moe-neural-map-design.md` §3·§7·§8. 새 파이프라인 스텝 `references`(S2 참고문헌 → `paper_references` 테이블)를 reception과 graph 사이에 삽입, citationEdges를 references 기반으로 재작성, wiki 스텝 말미에 엣지 직접 재계산. 기존 97편은 부팅 시 fire-and-forget 백필(잡 큐 밖 — graph→wiki 체인을 타면 위키 97편이 재생성되므로 금지). judge는 후보를 [1..N] 번호로 제시해 UUID 에코 의존을 제거.

**Tech Stack:** Next.js 16 / Drizzle / PGlite 테스트 / S2 Graph API(references)

**브랜치:** `feature/plan-c1-relations` (master에서 분기)

**주의(이 코드베이스의 함정):**
- drizzle `text({enum})`은 TS 힌트뿐 — step enum 확장은 DDL 없음. 단 **새 테이블(paper_references)은 실제 DDL** → 0006 마이그레이션 생성됨.
- 각 스텝의 "마지막 문장이 다음 잡 enqueue" 불변식(재시도 안전) 유지.
- `npm test` 전체 ~50초. 태스크 중엔 해당 파일만.
- 커밋: 한국어 conventional + `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>` 트레일러.

---

### Task 1: 0006 마이그레이션 — paper_references + step enum

**Files:**
- Modify: `src/db/schema.ts`
- Create: `drizzle/0006_*.sql` (drizzle-kit 생성)
- Test: `tests/db/references-schema.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/db/references-schema.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, paperReferences } from "@/db/schema";

describe("0006 paper_references 스키마", () => {
  it("참고문헌 행을 저장하고 논문 삭제 시 cascade된다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    await db.insert(paperReferences).values({
      paperId: p.id,
      citedS2Id: "abc123",
      citedArxivId: "1706.03762",
      intent: "methodology",
    });
    const rows = await db.select().from(paperReferences);
    expect(rows).toHaveLength(1);
    expect(rows[0].citedArxivId).toBe("1706.03762");
    const { eq } = await import("drizzle-orm");
    await db.delete(papers).where(eq(papers.id, p.id));
    expect(await db.select().from(paperReferences)).toHaveLength(0);
  });

  it("citedS2Id·citedArxivId·intent는 null 허용 (S2 응답 결손 대응)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    await db.insert(paperReferences).values({ paperId: p.id });
    const [row] = await db.select().from(paperReferences);
    expect(row.citedS2Id).toBeNull();
    expect(row.citedArxivId).toBeNull();
    expect(row.intent).toBeNull();
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/db/references-schema.test.ts`
Expected: FAIL — `paperReferences` export 없음

- [ ] **Step 3: schema.ts 수정**

(a) ingestJobs step enum에 "references" 추가:

```ts
  step: text("step", { enum: ["fetch_pdf", "extract", "metadata", "embed", "reception", "references", "graph", "wiki"] }).notNull(),
```

(b) paperReception 테이블 아래에 새 테이블:

```ts
// 이 논문이 인용한 참고문헌 (S2 /references — 그래프 2.0 스펙 §3.1).
// citation 엣지의 원천: reception(무명 인용자 샘플)과 달리 코퍼스 내부 매칭이 실제로 잡힌다.
export const paperReferences = pgTable("paper_references", {
  id: uuid("id").primaryKey().defaultRandom(),
  paperId: uuid("paper_id")
    .notNull()
    .references(() => papers.id, { onDelete: "cascade" }),
  citedS2Id: text("cited_s2_id"),
  citedArxivId: text("cited_arxiv_id"),
  intent: text("intent"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});
```

- [ ] **Step 4: 마이그레이션 생성 + 검증**

Run: `npm run db:generate`
Expected: `drizzle/0006_*.sql` 생성 — 내용은 `CREATE TABLE "paper_references"`(FK cascade 포함) **하나뿐**이어야 한다. step enum 변경은 DDL을 만들지 않는다. 다른 문장이 섞이면 스냅숏 드리프트 — BLOCKED 보고.

- [ ] **Step 5: 테스트 통과 + 회귀**

Run: `npx vitest run tests/db/references-schema.test.ts tests/db/schema.test.ts tests/db/corpus-schema.test.ts && npx tsc --noEmit`
Expected: 전부 PASS. tsc는 queue.ts StepRegistry가 아직 "references"를 모르면 에러가 날 수 있다 — 그 경우 Task 2에서 고치므로 여기서는 schema.ts와 테스트만 커밋하고 tsc 에러를 보고에 명시 (에러가 나면 Task 2와 같은 브랜치에서 즉시 이어지므로 허용). tsc가 깨끗하면 그대로 진행.

- [ ] **Step 6: Commit**

```bash
git add src/db/schema.ts drizzle/ tests/db/references-schema.test.ts
git commit -m "feat: 0006 — paper_references 테이블 + references 스텝 enum"
```

---

### Task 2: s2References 래퍼 + references 스텝 + 파이프라인 재배선

**Files:**
- Modify: `src/ingest/semantic-scholar.ts`, `src/ingest/steps.ts`, `src/ingest/queue.ts`
- Test: `tests/ingest/references-step.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/ingest/references-step.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import os from "node:os";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs, paperReferences } from "@/db/schema";
import { makeSteps } from "@/ingest/steps";

const REFS = [
  { citedS2Id: "s2-transformer", citedArxivId: "1706.03762", intent: "methodology" },
  { citedS2Id: "s2-resnet", citedArxivId: null, intent: null },
];

function stepsWith(referencesFn: (s2Id: string) => Promise<typeof REFS>) {
  return makeSteps({
    extractPdf: vi.fn(), resolve: vi.fn(), citations: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(),
    references: vi.fn(referencesFn),
    storageDir: os.tmpdir(),
  });
}

describe("references 스텝", () => {
  it("s2Id가 있으면 참고문헌을 전량 교체 저장하고 graph를 큐잉한다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "GPT-3", s2Id: "s2-gpt3" }).returning();
    // 재실행 안전(전량 교체) 검증용 기존 행
    await db.insert(paperReferences).values({ paperId: p.id, citedS2Id: "stale" });
    const steps = stepsWith(async () => REFS);
    await steps.references(db, p.id);
    const rows = await db.select().from(paperReferences).where(eq(paperReferences.paperId, p.id));
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.citedS2Id).sort()).toEqual(["s2-resnet", "s2-transformer"]);
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "graph"));
    expect(jobs).toHaveLength(1);
  });

  it("s2Id가 없으면 수집 없이 graph만 큐잉한다 (needs_review 논문 통과)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "NoS2" }).returning();
    const fn = vi.fn(async () => REFS);
    const steps = stepsWith(fn);
    await steps.references(db, p.id);
    expect(fn).not.toHaveBeenCalled();
    expect(await db.select().from(paperReferences)).toHaveLength(0);
    expect(await db.select().from(ingestJobs).where(eq(ingestJobs.step, "graph"))).toHaveLength(1);
  });
});

describe("reception 스텝 재배선", () => {
  it("reception의 다음 스텝은 이제 references다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    const steps = makeSteps({
      extractPdf: vi.fn(), resolve: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(), references: vi.fn(),
      citations: vi.fn(async () => []),
      storageDir: os.tmpdir(),
    });
    await steps.reception(db, p.id);
    const jobs = await db.select().from(ingestJobs);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].step).toBe("references");
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/ingest/references-step.test.ts`
Expected: FAIL — makeSteps deps에 `references` 없음 / steps.references 없음

- [ ] **Step 3: semantic-scholar.ts에 s2References 추가**

파일 끝에:

```ts
export type ReferenceItem = { citedS2Id: string | null; citedArxivId: string | null; intent: string | null };

/** 이 논문이 인용한 참고문헌 목록 (그래프 2.0 §3.1 — citation 엣지의 원천).
 * reception(인용자 샘플)과 달리 유한(~수십 개)하고 코퍼스 선배 논문을 확실히 포함한다. */
export async function s2References(s2Id: string): Promise<ReferenceItem[]> {
  const raw = await s2Get(
    `/paper/${s2Id}/references?fields=intents,citedPaper.paperId,citedPaper.externalIds&limit=1000`,
  );
  const data: any[] = raw?.data ?? [];
  return data
    .filter((r) => r?.citedPaper?.paperId || r?.citedPaper?.externalIds?.ArXiv)
    .map((r) => ({
      citedS2Id: r.citedPaper?.paperId ?? null,
      citedArxivId: r.citedPaper?.externalIds?.ArXiv ?? null,
      intent: r.intents?.[0] ?? null,
    }));
}
```

- [ ] **Step 4: steps.ts 수정**

(a) import에 `paperReferences` 추가, `s2References`·`ReferenceItem` import:

```ts
import { papers, authors, paperAuthors, ingestJobs, paperReception, paperReferences } from "@/db/schema";
import { s2CitationContexts, s2References, type ReceptionItem, type ReferenceItem } from "./semantic-scholar";
```

(b) StepDeps에 추가:

```ts
  references: (s2Id: string) => Promise<ReferenceItem[]>;
```

기본값(makeSteps 기본 deps)에 `references: s2References,` 추가.

(c) reception 스텝의 마지막 enqueue를 교체:

```ts
      // 반드시 이 스텝의 마지막 문장이어야 한다 — 재시도 시 references 잡 중복 생성 방지
      await db.insert(ingestJobs).values({ paperId, step: "references" });
```

(d) reception 스텝 뒤에 새 스텝:

```ts
    async references(db: Db, paperId: string) {
      const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
      if (!paper) throw new Error(`paper ${paperId} not found`);
      if (paper.s2Id) {
        const items = await deps.references(paper.s2Id);
        // 재실행 안전: 전량 교체
        await db.delete(paperReferences).where(eq(paperReferences.paperId, paperId));
        if (items.length > 0) {
          await db.insert(paperReferences).values(items.map((i) => ({ ...i, paperId })));
        }
      }
      // 반드시 이 스텝의 마지막 문장이어야 한다 — 재시도 시 graph 잡 중복 생성 방지
      await db.insert(ingestJobs).values({ paperId, step: "graph" });
    },
```

- [ ] **Step 5: queue.ts StepRegistry에 "references" 추가**

```ts
export type StepRegistry = Record<
  "fetch_pdf" | "extract" | "metadata" | "embed" | "reception" | "references" | "graph" | "wiki",
  (db: Db, paperId: string) => Promise<void>
>;
```

(references는 PAPER_CRITICAL_STEPS에 넣지 않는다 — 참고문헌 실패는 등록을 막지 않는다, 스펙 §8 원칙.)

- [ ] **Step 6: 기존 테스트의 registry mock 수정**

`grep -rn "reception: vi.fn" tests` 로 StepRegistry/makeSteps mock을 쓰는 테스트를 찾아 `references: vi.fn()` (registry mock) 또는 deps `references: vi.fn()` 을 추가한다 (tsc가 알려준다). tests/ingest/queue.test.ts의 registry 객체들, steps-fetch-pdf.test.ts, reception.test.ts 등.
reception.test.ts에 "다음 스텝 graph" 검증이 있으면 "references"로 갱신.

- [ ] **Step 7: 테스트 통과 + tsc**

Run: `npx vitest run tests/ingest && npx tsc --noEmit`
Expected: 전부 PASS, tsc 클린

- [ ] **Step 8: Commit**

```bash
git add src/ingest/semantic-scholar.ts src/ingest/steps.ts src/ingest/queue.ts tests/ingest/
git commit -m "feat: references 수집 스텝 — S2 참고문헌 저장, 파이프라인 reception→references→graph"
```

---

### Task 3: citationEdges 재작성 (references 기반)

**Files:**
- Modify: `src/graph/edges.ts`
- Test: `tests/graph/edges.test.ts` (citation 부분 재작성)

- [ ] **Step 1: 실패하는 테스트 작성 — 기존 citation 테스트를 교체**

`tests/graph/edges.test.ts`에서 citation 관련 기존 테스트(paperReception 기반)를 삭제하고 다음으로 교체 (semantic·wiki 테스트는 유지):

```ts
describe("citationEdges (references 기반 — 그래프 2.0 §3.1)", () => {
  it("아웃바운드: 내 references가 DB 논문과 arxivId로 매칭되면 엣지가 생긴다", async () => {
    const db = await createTestDb();
    const [gpt3] = await db.insert(papers).values({ title: "GPT-3", s2Id: "s2-gpt3", publicationDate: "2020-05" }).returning();
    const [transformer] = await db.insert(papers).values({ title: "Transformer", arxivId: "1706.03762", publicationDate: "2017-06" }).returning();
    await db.insert(paperReferences).values({ paperId: gpt3.id, citedArxivId: "1706.03762", intent: "methodology" });
    await rebuildEdgesForPaper(db, gpt3.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(1);
    expect(rows[0].weight).toBe(3); // methodology
    const pair = [rows[0].srcId, rows[0].dstId].sort();
    expect(pair).toEqual([gpt3.id, transformer.id].sort());
  });

  it("인바운드: 남의 references가 내 s2Id를 가리키면 엣지가 생긴다", async () => {
    const db = await createTestDb();
    const [transformer] = await db.insert(papers).values({ title: "Transformer", s2Id: "s2-tr" }).returning();
    const [bert] = await db.insert(papers).values({ title: "BERT" }).returning();
    await db.insert(paperReferences).values({ paperId: bert.id, citedS2Id: "s2-tr", intent: "background" });
    await rebuildEdgesForPaper(db, transformer.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(1);
    expect(rows[0].weight).toBe(1); // background
  });

  it("같은 쌍의 여러 인용 중 가장 강한 intent 가중치를 취한다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A", s2Id: "s2-a", arxivId: "2001.00001" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    await db.insert(paperReferences).values([
      { paperId: b.id, citedS2Id: "s2-a", intent: "background" },
      { paperId: b.id, citedArxivId: "2001.00001", intent: "methodology" },
    ]);
    await rebuildEdgesForPaper(db, a.id);
    const rows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(rows).toHaveLength(1);
    expect(rows[0].weight).toBe(3);
  });

  it("DB에 없는 참고문헌은 엣지를 만들지 않는다 (자기루프 포함)", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A", s2Id: "s2-a", arxivId: "2001.00001" }).returning();
    await db.insert(paperReferences).values([
      { paperId: a.id, citedArxivId: "9999.99999" }, // DB 밖
      { paperId: a.id, citedS2Id: "s2-a" }, // 자기 자신 (데이터 오염 방어)
    ]);
    await rebuildEdgesForPaper(db, a.id);
    expect(await db.select().from(edges).where(eq(edges.type, "citation"))).toHaveLength(0);
  });
});
```

(테스트 파일 상단 import에 `paperReferences` 추가. 기존 paperReception 기반 citation 테스트는 삭제 — 원천 교체가 스펙 결정임.)

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/graph/edges.test.ts`
Expected: 새 citation 테스트 FAIL (기존 구현은 reception을 읽음)

- [ ] **Step 3: edges.ts의 citationEdges 교체**

import에서 `paperReception` → `paperReferences` 로 바꾸고 함수 본문 교체:

```ts
async function citationEdges(db: Db, paperId: string): Promise<EdgeRow[]> {
  const [self] = await db
    .select({ id: papers.id, s2Id: papers.s2Id, arxivId: papers.arxivId })
    .from(papers)
    .where(eq(papers.id, paperId));
  if (!self) return [];

  const edgeMap = new Map<string, EdgeRow>();
  const add = (otherId: string, intent: string | null) => {
    if (!otherId || otherId === paperId) return; // 자기루프 제외
    const [src, dst] = orderedPair(paperId, otherId);
    const key = `${src}|${dst}`;
    const w = INTENT_WEIGHT[intent ?? ""] ?? 1;
    const prev = edgeMap.get(key);
    // 같은 쌍의 여러 인용 중 가장 강한 intent 가중치를 취한다
    if (!prev || w > prev.weight) edgeMap.set(key, { srcId: src, dstId: dst, type: "citation", weight: w });
  };

  // (a) 아웃바운드: 내 references에서 DB 논문 매칭 (그래프 2.0 §3.1 — reception 기반은
  // 인용자 표본이 코퍼스 밖이라 매칭 0이 실측돼 폐기)
  const myRefs = await db.select().from(paperReferences).where(eq(paperReferences.paperId, paperId));
  const refS2 = myRefs.map((r) => r.citedS2Id).filter((v): v is string => !!v);
  const refArxiv = myRefs.map((r) => r.citedArxivId).filter((v): v is string => !!v);
  if (refS2.length > 0 || refArxiv.length > 0) {
    const cited = await db
      .select({ id: papers.id, s2Id: papers.s2Id, arxivId: papers.arxivId })
      .from(papers)
      .where(
        or(
          refS2.length > 0 ? inArray(papers.s2Id, refS2) : undefined,
          refArxiv.length > 0 ? inArray(papers.arxivId, refArxiv) : undefined,
        ),
      );
    for (const r of myRefs) {
      const match = cited.find(
        (p) => (r.citedS2Id && p.s2Id === r.citedS2Id) || (r.citedArxivId && p.arxivId === r.citedArxivId),
      );
      if (match) add(match.id, r.intent);
    }
  }

  // (b) 인바운드: 남의 references가 나를 인용
  const inConds = [];
  if (self.s2Id) inConds.push(eq(paperReferences.citedS2Id, self.s2Id));
  if (self.arxivId) inConds.push(eq(paperReferences.citedArxivId, self.arxivId));
  if (inConds.length > 0) {
    const inbound = await db.select().from(paperReferences).where(or(...inConds));
    for (const r of inbound) add(r.paperId, r.intent);
  }

  return [...edgeMap.values()];
}
```

- [ ] **Step 4: 테스트 통과 + tsc**

Run: `npx vitest run tests/graph/edges.test.ts && npx tsc --noEmit`
Expected: PASS, tsc 클린

- [ ] **Step 5: Commit**

```bash
git add src/graph/edges.ts tests/graph/edges.test.ts
git commit -m "feat: citationEdges를 references 기반으로 재작성 — 코퍼스 내부 인용이 실제로 매칭됨"
```

---

### Task 4: wiki 후 엣지 재계산 + 기존 논문 references 백필

**Files:**
- Modify: `src/ingest/steps.ts` (wiki 스텝), `src/instrumentation.ts`
- Create: `src/ingest/backfill-references.ts`
- Test: `tests/ingest/wiki-edges-rebuild.test.ts`, `tests/ingest/backfill-references.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성 (wiki 후 재계산)**

`tests/ingest/wiki-edges-rebuild.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import os from "node:os";
import { createTestDb } from "../helpers/db";
import { papers, wikiPages, wikiLinks, edges } from "@/db/schema";
import { makeSteps } from "@/ingest/steps";

// generateWiki를 모킹해 위키 생성 자체는 건너뛰고, wiki 스텝이 말미에 엣지를 재계산하는지만 본다
vi.mock("@/wiki/generate", () => ({ generateWiki: vi.fn(async () => {}) }));

describe("wiki 스텝 말미 엣지 재계산 (그래프 2.0 §3.2 — 순서 버그 수리)", () => {
  it("위키 페이지가 이미 있으면 wiki 스텝 후 공동참조 엣지가 생긴다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    // 두 논문의 위키 페이지가 같은 개념을 링크 (실제로는 generateWiki가 만들지만 여기선 시드)
    await db.insert(wikiPages).values([
      { slug: "paper-a", type: "paper", title: "A", content: "x", paperId: a.id, history: [] },
      { slug: "paper-b", type: "paper", title: "B", content: "x", paperId: b.id, history: [] },
    ]);
    await db.insert(wikiLinks).values([
      { fromSlug: "paper-a", toSlug: "transformer" },
      { fromSlug: "paper-b", toSlug: "transformer" },
    ]);
    const steps = makeSteps({
      extractPdf: vi.fn(), resolve: vi.fn(), citations: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(),
      references: vi.fn(async () => []),
      storageDir: os.tmpdir(),
    });
    await steps.wiki(db, a.id); // graph 스텝이 아니라 wiki 스텝이 엣지를 만든다
    const rows = await db.select().from(edges);
    expect(rows).toHaveLength(1);
    expect(rows[0].type).toBe("wiki");
    expect(rows[0].weight).toBe(1); // 공유 개념 1개
  });
});
```

- [ ] **Step 2: 실패하는 테스트 작성 (백필)**

`tests/ingest/backfill-references.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, paperReferences, ingestJobs, edges } from "@/db/schema";
import { backfillMissingReferences } from "@/ingest/backfill-references";

describe("backfillMissingReferences (일회성·idempotent — 잡 큐 밖: 위키 재생성 방지)", () => {
  it("s2Id 있고 references 없는 논문만 수집하고 엣지를 재계산한다 (wiki 잡 미생성)", async () => {
    const db = await createTestDb();
    const [gpt3] = await db.insert(papers).values({ title: "GPT-3", s2Id: "s2-gpt3" }).returning();
    const [tr] = await db.insert(papers).values({ title: "Transformer", arxivId: "1706.03762" }).returning();
    const fetchRefs = vi.fn(async () => [{ citedS2Id: null, citedArxivId: "1706.03762", intent: "methodology" }]);
    const n = await backfillMissingReferences(db, fetchRefs);
    expect(n).toBe(1); // gpt3만 (tr은 s2Id 없음)
    expect(await db.select().from(paperReferences).where(eq(paperReferences.paperId, gpt3.id))).toHaveLength(1);
    const edgeRows = await db.select().from(edges).where(eq(edges.type, "citation"));
    expect(edgeRows).toHaveLength(1); // 백필이 엣지까지 재계산
    expect(await db.select().from(ingestJobs)).toHaveLength(0); // 잡 큐 무접촉 — 위키 재생성 없음
    void tr;
  });

  it("이미 references가 있는 논문은 스킵한다 (idempotent)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P", s2Id: "s2-p" }).returning();
    await db.insert(paperReferences).values({ paperId: p.id, citedS2Id: "x" });
    const fetchRefs = vi.fn(async () => []);
    const n = await backfillMissingReferences(db, fetchRefs);
    expect(n).toBe(0);
    expect(fetchRefs).not.toHaveBeenCalled();
  });

  it("references 잡이 pending인 논문은 스킵한다 (워커와 경합 방지)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P", s2Id: "s2-p" }).returning();
    await db.insert(ingestJobs).values({ paperId: p.id, step: "references" });
    const fetchRefs = vi.fn(async () => []);
    expect(await backfillMissingReferences(db, fetchRefs)).toBe(0);
    expect(fetchRefs).not.toHaveBeenCalled();
  });

  it("개별 논문 실패는 건너뛰고 나머지를 계속한다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "Bad", s2Id: "s2-bad" });
    await db.insert(papers).values({ title: "Good", s2Id: "s2-good" });
    const fetchRefs = vi.fn(async (s2Id: string) => {
      if (s2Id === "s2-bad") throw new Error("S2 500");
      return [];
    });
    const n = await backfillMissingReferences(db, fetchRefs);
    expect(n).toBe(1); // good만 성공
  });
});
```

- [ ] **Step 3: 실패 확인**

Run: `npx vitest run tests/ingest/wiki-edges-rebuild.test.ts tests/ingest/backfill-references.test.ts`
Expected: FAIL — 모듈/동작 없음

- [ ] **Step 4: wiki 스텝 수정 (steps.ts)**

```ts
    async wiki(db: Db, paperId: string) {
      await generateWiki(db, paperId);
      // 그래프 2.0 §3.2: graph 스텝 시점엔 이 논문의 위키가 없어 공동참조가 항상 비었다(순서 버그).
      // 위키 생성 직후 엣지를 직접 재계산한다 — 잡 재큐잉이 아니라 함수 호출(graph→wiki 무한루프 방지).
      await rebuildEdgesForPaper(db, paperId);
    },
```

- [ ] **Step 5: backfill-references.ts 작성**

`src/ingest/backfill-references.ts`:

```ts
import { eq, and, isNull, notInArray, inArray } from "drizzle-orm";
import { papers, paperReferences, ingestJobs } from "@/db/schema";
import type { Db } from "@/db/client";
import { s2References, type ReferenceItem } from "./semantic-scholar";
import { rebuildEdgesForPaper } from "@/graph/edges";

const THROTTLE_MS = 1_100; // S2 1 rps 준수 (키 보유 기준)

/** 기존 논문의 참고문헌 일회성 백필 (그래프 2.0 §3.1). 부팅 시 fire-and-forget으로 호출.
 * 잡 큐를 쓰지 않는 이유: references→graph→wiki 체인을 타면 전 논문 위키가 LLM으로
 * 재생성된다(수 시간 낭비 + 덮어쓰기). 여기선 수집+엣지 재계산만 하고 위키는 건드리지 않는다.
 * idempotent: 이미 references가 있거나 관련 잡이 걸린 논문은 스킵. 개별 실패는 로그 후 계속. */
export async function backfillMissingReferences(
  db: Db,
  fetchRefs: (s2Id: string) => Promise<ReferenceItem[]> = s2References,
): Promise<number> {
  const withRefs = db.select({ id: paperReferences.paperId }).from(paperReferences);
  const withJobs = db
    .select({ id: ingestJobs.paperId })
    .from(ingestJobs)
    .where(and(eq(ingestJobs.step, "references"), inArray(ingestJobs.status, ["pending", "running"])));
  const targets = await db
    .select({ id: papers.id, s2Id: papers.s2Id })
    .from(papers)
    .where(and(notInArray(papers.id, withRefs), notInArray(papers.id, withJobs)));

  let done = 0;
  for (const t of targets) {
    if (!t.s2Id) continue;
    try {
      const items = await fetchRefs(t.s2Id);
      await db.delete(paperReferences).where(eq(paperReferences.paperId, t.id));
      if (items.length > 0) {
        await db.insert(paperReferences).values(items.map((i) => ({ ...i, paperId: t.id })));
      }
      await rebuildEdgesForPaper(db, t.id);
      done++;
    } catch (e) {
      console.error(`[backfill-references] ${t.id} 실패:`, e instanceof Error ? e.message : e);
    }
    if (fetchRefs === s2References) await new Promise((r) => setTimeout(r, THROTTLE_MS));
  }
  if (done > 0) console.log(`[backfill-references] ${done}편 수집·엣지 재계산 완료`);
  return done;
}
```

(참고: `isNull` import는 불필요하면 제거. `notInArray(papers.id, subquery)` 는 drizzle 서브쿼리 지원 — 컴파일 에러 시 두 서브쿼리를 먼저 배열로 material화해서 `notInArray(papers.id, [...ids])`로, 빈 배열이면 조건 생략. PGlite에서 실제로 도는 형태를 테스트가 강제한다.)

- [ ] **Step 6: instrumentation.ts에 fire-and-forget 연결**

`await resetStaleEvaluationRuns(db);` 다음 줄에:

```ts
    const { backfillMissingReferences } = await import("@/ingest/backfill-references");
    // 일회성 백필: 부팅을 막지 않도록 대기하지 않는다(fail-fast 예외 — 실패해도 앱은 뜬다).
    void backfillMissingReferences(db).catch((e) => console.error("[backfill-references]", e));
```

- [ ] **Step 7: 테스트 통과 + tsc**

Run: `npx vitest run tests/ingest/wiki-edges-rebuild.test.ts tests/ingest/backfill-references.test.ts && npx tsc --noEmit`
Expected: PASS, tsc 클린

- [ ] **Step 8: Commit**

```bash
git add src/ingest/steps.ts src/ingest/backfill-references.ts src/instrumentation.ts tests/ingest/wiki-edges-rebuild.test.ts tests/ingest/backfill-references.test.ts
git commit -m "feat: wiki 후 엣지 재계산 + 기존 논문 references 백필(잡 큐 밖·위키 무접촉)"
```

---

### Task 5: judge 후보 번호 매핑 + 드랍 카운트

**Files:**
- Modify: `src/milestones/judge.ts`, `src/milestones/evaluate.ts`
- Test: `tests/milestones/judge.test.ts` (재작성), `tests/milestones/evaluate.test.ts` (일부 수정)

- [ ] **Step 1: judge 테스트 재작성 (번호 기반)**

`tests/milestones/judge.test.ts`의 parseDecisions/judgeCandidates 테스트를 번호 기반으로 교체한다. 핵심 변경: 판정은 `paperId` 대신 `ref`(1-based 번호). 후보 목록 순서 = promote 배열 다음 demote 배열. 반환은 `{ decisions, dropped }`.

```ts
import { describe, it, expect } from "vitest";
import { judgeCandidates, parseDecisions } from "@/milestones/judge";
import type { PaperSignal } from "@/milestones/types";
import type { LlmProvider } from "@/llm/types";

function sig(over: Partial<PaperSignal> & { id: string }): PaperSignal {
  return {
    title: over.id, year: "2020", venue: null, org: null, corpusAxis: null, corpusReason: null,
    isMilestone: false, degree: 0, reception: 0, ...over,
  };
}
const mockProvider = (texts: string[]): LlmProvider => {
  let i = 0;
  return async () => ({ text: texts[Math.min(i++, texts.length - 1)], provider: "mock", model: "mock" });
};
const candidates = {
  promote: [sig({ id: "p1", degree: 9 }), sig({ id: "p2", degree: 5 })], // ref 1, 2
  demote: [sig({ id: "m1", isMilestone: true })], // ref 3
};
const input = { ...candidates, corpusTitles: ["A (2020)"], total: 10, milestoneCount: 1 };

describe("parseDecisions — 번호 매핑 (그래프 2.0 §7: UUID 에코 의존 제거)", () => {
  it("ref 번호를 paperId로 매핑하고 keep은 버린다", () => {
    const text = JSON.stringify({
      decisions: [
        { action: "promote", ref: 1, reason: "허브" },
        { action: "keep", ref: 3, reason: "유지" },
        { action: "add", arxivId: "2401.00001", title: "Missing", reason: "누락" },
      ],
    });
    const { decisions, dropped } = parseDecisions(text, candidates);
    expect(decisions).toHaveLength(2);
    expect(decisions[0]).toMatchObject({ action: "promote", paperId: "p1" });
    expect(decisions[1]).toMatchObject({ action: "add", arxivId: "2401.00001" });
    expect(Object.values(dropped).reduce((a, b) => a + b, 0)).toBe(0);
  });

  it("promote 번호가 demote 구간을 가리키면 드랍하고 카운트한다 (구간 검증)", () => {
    const text = JSON.stringify({ decisions: [{ action: "promote", ref: 3, reason: "x" }] });
    const { decisions, dropped } = parseDecisions(text, candidates);
    expect(decisions).toHaveLength(0);
    expect(dropped.wrong_section).toBe(1);
  });

  it("범위 밖·비정수 ref는 드랍하고 카운트한다", () => {
    const text = JSON.stringify({
      decisions: [
        { action: "promote", ref: 99, reason: "x" },
        { action: "demote", ref: "m1", reason: "x" },
      ],
    });
    const { decisions, dropped } = parseDecisions(text, candidates);
    expect(decisions).toHaveLength(0);
    expect(dropped.invalid_ref).toBe(2);
  });

  it("형식 불량 add는 bad_add로, 4번째 add부터는 add_capped로 카운트한다", () => {
    const adds = [
      { action: "add", arxivId: "abc/123", title: "T", reason: "x" },
      ...Array.from({ length: 4 }, (_, i) => ({ action: "add", arxivId: `2401.0000${i}`, title: `T${i}`, reason: "x" })),
    ];
    const { decisions, dropped } = parseDecisions(JSON.stringify({ decisions: adds }), candidates);
    expect(decisions.filter((d) => d.action === "add")).toHaveLength(3);
    expect(dropped.bad_add).toBe(1);
    expect(dropped.add_capped).toBe(1);
  });

  it("같은 ref 중복 판정은 첫 번째만 남기고 duplicate로 카운트한다", () => {
    const text = JSON.stringify({
      decisions: [
        { action: "promote", ref: 1, reason: "첫째" },
        { action: "promote", ref: 1, reason: "둘째" },
      ],
    });
    const { decisions, dropped } = parseDecisions(text, candidates);
    expect(decisions).toHaveLength(1);
    expect(dropped.duplicate).toBe(1);
  });

  it("decisions 배열이 없으면 throw한다 (재시도 트리거)", () => {
    expect(() => parseDecisions(JSON.stringify({ foo: 1 }), candidates)).toThrow();
  });
});

describe("judgeCandidates", () => {
  it("1차 불량 → 1회 재시도 후 성공", async () => {
    const good = JSON.stringify({ decisions: [{ action: "promote", ref: 1, reason: "허브" }] });
    const { decisions } = await judgeCandidates(input, mockProvider(["JSON 아님", good]));
    expect(decisions[0]).toMatchObject({ action: "promote", paperId: "p1" });
  });

  it("2회 연속 불량이면 throw", async () => {
    await expect(judgeCandidates(input, mockProvider(["x", "y"]))).rejects.toThrow();
  });

  it("system 프롬프트로 역할·한국어를 앵커한다", async () => {
    let seenSystem: string | undefined;
    const spy: LlmProvider = async (req) => {
      seenSystem = req.system;
      return { text: JSON.stringify({ decisions: [] }), provider: "mock", model: "mock" };
    };
    await judgeCandidates(input, spy);
    expect(seenSystem).toContain("한국어");
  });

  it("프롬프트에 후보가 [번호]로 제시된다", async () => {
    let seenPrompt = "";
    const spy: LlmProvider = async (req) => {
      seenPrompt = req.prompt;
      return { text: JSON.stringify({ decisions: [] }), provider: "mock", model: "mock" };
    };
    await judgeCandidates(input, spy);
    expect(seenPrompt).toContain("[1]");
    expect(seenPrompt).toContain("[3]"); // demote 후보는 promote 다음 번호
    expect(seenPrompt).not.toContain("p1"); // UUID/id는 프롬프트에 안 나감
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/milestones/judge.test.ts`
Expected: FAIL

- [ ] **Step 3: judge.ts 재작성 (번호 기반)**

시그니처·형식 변경 요지 (기존 구조 유지, 다음만 교체):

```ts
export type JudgeDecision =
  | { action: "promote" | "demote"; paperId: string; reason: string }
  | { action: "add"; arxivId: string; title: string; reason: string };

export type DroppedCounts = Record<"invalid_ref" | "wrong_section" | "bad_add" | "add_capped" | "duplicate" | "unknown_action", number>;
export type JudgeResult = { decisions: JudgeDecision[]; dropped: DroppedCounts };

export type JudgeCandidates = { promote: PaperSignal[]; demote: PaperSignal[] };
export type JudgeInput = JudgeCandidates & { corpusTitles: string[]; total: number; milestoneCount: number };

const JUDGE_FORMAT = {
  type: "object",
  properties: {
    decisions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["promote", "demote", "keep", "add"] },
          ref: { type: "integer" },
          arxivId: { type: "string" },
          title: { type: "string" },
          reason: { type: "string" },
        },
        required: ["action", "reason"],
      },
    },
  },
  required: ["decisions"],
};
```

`line`은 번호를 받는다: `function line(s: PaperSignal, n: number): string` → `- [${n}] ${...}` (UUID 미노출). buildJudgePrompt에서 promote는 1부터, demote는 `promote.length + 1`부터 번호 부여. 출력 지시문을 `{"action":"promote|demote|keep|add","ref":후보 번호,...}`로 갱신.

parseDecisions 교체:

```ts
export function parseDecisions(text: string, candidates: JudgeCandidates): JudgeResult {
  const parsed = parseJsonLoose(text) as { decisions?: unknown };
  if (!Array.isArray(parsed?.decisions)) throw new Error("decisions 배열 없음");
  const promoteCount = candidates.promote.length;
  const all = [...candidates.promote, ...candidates.demote]; // ref 1..N 순서
  const dropped: DroppedCounts = { invalid_ref: 0, wrong_section: 0, bad_add: 0, add_capped: 0, duplicate: 0, unknown_action: 0 };
  const out: JudgeDecision[] = [];
  const seen = new Set<string>();
  let adds = 0;
  for (const d of parsed.decisions as any[]) {
    if (d?.action === "add") {
      if (typeof d.arxivId !== "string" || !/^\d{4}\.\d{4,5}$/.test(d.arxivId) || typeof d.title !== "string" || !d.title.trim()) {
        dropped.bad_add++;
        continue;
      }
      const key = `add:${d.arxivId}`;
      if (seen.has(key)) { dropped.duplicate++; continue; }
      if (adds >= MAX_ADD_PER_RUN) { dropped.add_capped++; continue; }
      seen.add(key);
      adds++;
      out.push({ action: "add", arxivId: d.arxivId, title: d.title.trim(), reason: String(d.reason ?? "").slice(0, 500) });
    } else if (d?.action === "promote" || d?.action === "demote") {
      if (!Number.isInteger(d.ref) || d.ref < 1 || d.ref > all.length) { dropped.invalid_ref++; continue; }
      const isPromoteRef = d.ref <= promoteCount;
      if ((d.action === "promote") !== isPromoteRef) { dropped.wrong_section++; continue; } // 구간 검증
      const target = all[d.ref - 1];
      const key = `${d.action}:${d.ref}`;
      if (seen.has(key)) { dropped.duplicate++; continue; }
      seen.add(key);
      out.push({ action: d.action, paperId: target.id, reason: String(d.reason ?? "").slice(0, 500) });
    } else if (d?.action !== "keep") {
      dropped.unknown_action++;
    }
    // keep은 제안을 만들지 않으므로 조용히 버린다 (카운트 안 함)
  }
  return { decisions: out, dropped };
}
```

judgeCandidates는 `Promise<JudgeResult>` 반환으로 변경(파싱 성공 시 그 결과 그대로).

- [ ] **Step 4: evaluate.ts 수정**

`judgeCandidates` 호출부: `const { decisions, dropped } = await judgeCandidates({...}, deps.provider);` (promote/demote는 그대로 전달 — 번호 부여는 judge 내부). done stats에 dropped 병합:

```ts
        stats: {
          readyCount: await readyCount(db),
          candidates: promote.length + demote.length,
          proposals: created,
          dropped,
        },
```

evaluate.test.ts에서 provider mock의 decisions를 번호 기반으로 수정: "promote 판정이 evidence..." 테스트는 target을 ref 1로 지정해야 하므로 target의 신호를 유일 최강으로 만든다 —

```ts
    const rows = await seedReady(db, 5);
    const target = rows[0];
    await db.insert(paperReception).values({ paperId: target.id, source: "s2_context", text: "c" }); // strength 1 → 확정 ref 1
    const provider = providerReturning({
      decisions: [{ action: "promote", ref: 1, reason: "현대 LLM의 토대" }],
    });
```

(파일 상단 import에 `paperReception` 추가. evidence 기대값도 `reception: 1`로 갱신.) add 관련 테스트는 ref 불필요 — 그대로 두되 provider 출력의 promote가 없으므로 무변경. "LLM 2회 불량" 테스트 무변경.

- [ ] **Step 5: 테스트 통과 + tsc + 전체**

Run: `npx vitest run tests/milestones && npx tsc --noEmit && npm test` (timeout 300000)
Expected: milestones 전부 PASS, tsc 클린, 전체 PASS

- [ ] **Step 6: Commit**

```bash
git add src/milestones/judge.ts src/milestones/evaluate.ts tests/milestones/
git commit -m "fix: judge 후보 번호 매핑(UUID 에코 제거) + 드랍 사유 카운트 — 제안 0건 수리"
```

---

### Task 6: 병합 + 운영 E2E (메인 세션)

**Files:** 코드 변경 없음 (운영)

- [ ] **Step 1: 최종 통합 리뷰** — 브랜치 전체(base: master 분기점) opus 리뷰. Critical/Important 수정 후 재리뷰.

- [ ] **Step 2: master 병합** (finishing-a-development-branch 절차, 기존 관행대로 병합+브랜치 삭제)

- [ ] **Step 3: LLM 라우팅 설정** — `.env.local`에 `LLM_PROVIDER_MILESTONE=claude` 추가 (스펙 §8). 선행 확인: `.env.local`에 `ANTHROPIC_API_KEY` 존재(뷰어 QA가 claude 기본으로 작동해왔으므로 있을 것). 없으면 사용자에게 요청.

- [ ] **Step 4: 재기동 + 백필 관찰** — `.next` 삭제 후 dev 기동. 부팅 로그에서 `[backfill-references] N편` 확인 (97편 × 1.1초 ≈ 2분). 이후:

```bash
docker exec ah-db-1 psql -U paperwiki -d paperwiki -c "select type, count(*) from edges group by type;" -c "select count(*) from paper_references;"
```

Expected: citation·wiki 엣지가 0에서 유의미한 수로 증가.

- [ ] **Step 5: 재평가 E2E** — /milestones에서 [지금 재평가] → 런 done 후 pending 제안 생성 확인 (claude judge + 번호 매핑). stats의 dropped로 드랍 현황 확인. 제안 몇 건 승인 → 그래프 금테·라이브러리 ★ 반영 확인.

- [ ] **Step 6: 문서·메모리 갱신** — ROADMAP에 플랜 C-1 완료 기록.

---

## 셀프 리뷰 결과 (작성 시 반영 완료)

- 스펙 §3.1(references 스텝·테이블·방향은 렌더 시 도출 — C-2에서 사용)·§3.2(wiki 말미 재계산)·백필(잡 큐 밖 — 위키 재생성 방지 근거 명시)·§7(번호 매핑·드랍 카운트)·§8(claude 라우팅은 운영 스텝) 모두 태스크에 매핑.
- 타입 일관성: ReferenceItem(Task 2) ↔ backfill fetchRefs(Task 4) 일치, JudgeResult/JudgeCandidates(Task 5) ↔ evaluate 사용 일치, paperReferences(Task 1) ↔ Task 2·3·4 사용 일치.
- notInArray 서브쿼리는 drizzle 버전에 따라 다를 수 있어 Task 4에 폴백 지침 명시(플레이스홀더 아닌 구체 대안).
- 함정 명시: 백필이 잡 큐를 타면 위키 97편 재생성(금지 근거), 스텝 마지막 문장 불변식, PAPER_CRITICAL 미포함 결정.
