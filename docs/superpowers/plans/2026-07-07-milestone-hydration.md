# 이정표 PDF 실물화 (Milestone Hydration) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 이정표(milestone) 논문을 실제 PDF 본문·임베딩·인용 반향·LLM 위키를 가진 진짜 논문으로 채운다 — arXiv 있는 11개는 부팅 시 자동, arXiv 없는 6개는 지정 업로드로 수동.

**Architecture:** 파이프라인 맨 앞에 `fetch_pdf` 스텝을 추가해 arXiv PDF를 다운로드→`pdfPath` 저장→`extract` enqueue한다. `seedMilestones`가 부팅 시 조건부로 `fetch_pdf` 잡을 넣는다(pdfPath 없고 arxivId 있을 때만, idempotent). 수동 경로는 milestone 위키 페이지의 지정 업로드가 기존 레코드의 `pdfPath`를 채우고 `extract`를 건다. `generateWiki`는 slug가 아닌 **paperId 기준** upsert로 바꿔 제목 변경 시 중복 페이지를 막는다.

**Tech Stack:** Next.js 16 App Router, TypeScript ESM, Drizzle ORM + postgres-js, PGlite(테스트), Vitest, unpdf, Ollama.

**참고 — 스키마 주의:** `ingest_jobs.step`은 순수 `text` 컬럼이다. drizzle의 `text({ enum: [...] })`는 **TypeScript 타입 힌트만** 제공하고 DB DDL에는 영향이 없다(0000 마이그레이션에서 `"step" text NOT NULL`로만 생성됨, CHECK 없음). 따라서 `"fetch_pdf"` 추가는 **schema.ts의 TS enum만 확장하면 되고 SQL 마이그레이션은 불필요**하다. `db:generate`를 돌리면 빈 diff가 나온다 — 새 마이그레이션 파일을 만들지 말 것.

---

## File Structure

- **Create** `src/ingest/fetch-pdf.ts` — arXiv PDF 다운로드 순수 함수 `fetchArxivPdf(arxivId): Promise<Uint8Array>`. 네트워크 I/O만 담당(테스트에서 주입 가능하게).
- **Modify** `src/db/schema.ts` — `ingestJobs.step` enum 맨 앞에 `"fetch_pdf"` 추가.
- **Modify** `src/ingest/steps.ts` — `StepDeps`에 `fetchPdf` 추가, `fetch_pdf` 스텝 구현.
- **Modify** `src/ingest/queue.ts` — `StepRegistry` 타입에 `fetch_pdf` 추가.
- **Modify** `src/milestones/seed.ts` — 부팅 시 조건부 `fetch_pdf` enqueue 로직 추가.
- **Modify** `src/wiki/generate.ts` — `upsertPage`/`generateWiki`를 paper 타입일 때 paperId 기준 조회로 변경(rename 처리).
- **Create** `src/ingest/attach-pdf.ts` — 기존 논문(milestone)에 PDF를 붙이는 `attachPdfToPaper(db, paperId, data, storageDir)`.
- **Create** `src/app/api/papers/[id]/attach/route.ts` — 지정 업로드 API 엔드포인트.
- **Modify** `src/app/wiki/[slug]/page.tsx` — pdfPath 없는 milestone paper 페이지에 업로드 UI 노출.
- **Create** `src/app/wiki/[slug]/attach-pdf.tsx` — 클라이언트 업로드 컴포넌트.
- **Test** `tests/ingest/fetch-pdf.test.ts`, `tests/ingest/steps-fetch-pdf.test.ts`, `tests/milestones/seed-hydration.test.ts`, `tests/ingest/attach-pdf.test.ts`, `tests/wiki/generate-rename.test.ts`.

---

## Task 1: (Task 3에 병합됨)

**실행 중 발견:** `ingest_jobs.step` enum을 넓히면 `queue.ts`의 `registry[job.step]`
인덱싱과 `steps` 객체 타입이 즉시 깨진다(`fetch_pdf` 미구현). 따라서 enum 확장은
`fetch_pdf` 스텝 구현과 **같은 커밋**이어야 tsc-green을 유지한다. Task 1의 enum 변경을
Task 3으로 흡수했다.

**또한 발견:** `db:generate`가 0004 스냅샷 메타의 `edges.checkConstraints` 누락 때문에
`edges_ordered` CHECK 재생성 유령 diff를 만들었다. 이는 step 변경과 무관한 기존 결함으로,
0004 스냅샷을 실제 DB와 일치시켜 **선행 커밋으로 해소함**
(`fix(drizzle): 0004 스냅샷에 누락된 edges_ordered CHECK 제약 기록`). step enum 변경
자체는 DDL을 만들지 않음(빈 diff)이 확인됨.

---

## Task 2: arXiv PDF 다운로드 순수 함수

**Files:**
- Create: `src/ingest/fetch-pdf.ts`
- Test: `tests/ingest/fetch-pdf.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/ingest/fetch-pdf.test.ts`:

```ts
import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchArxivPdf } from "@/ingest/fetch-pdf";

afterEach(() => vi.restoreAllMocks());

describe("fetchArxivPdf", () => {
  it("arxiv.org/pdf/{id}에서 PDF 바이트를 받아온다", async () => {
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]); // %PDF
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(bytes, { status: 200, headers: { "content-type": "application/pdf" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const out = await fetchArxivPdf("2005.14165");
    expect(fetchMock).toHaveBeenCalledWith("https://arxiv.org/pdf/2005.14165", expect.anything());
    expect(Array.from(out.slice(0, 4))).toEqual([0x25, 0x50, 0x44, 0x46]);
  });

  it("비-200 응답이면 throw한다", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("nope", { status: 404 })));
    await expect(fetchArxivPdf("9999.99999")).rejects.toThrow(/404/);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `cd C:/Claude/Ah && npx vitest run tests/ingest/fetch-pdf.test.ts`
Expected: FAIL ("Cannot find module '@/ingest/fetch-pdf'").

- [ ] **Step 3: 구현**

`src/ingest/fetch-pdf.ts`:

```ts
/** arXiv PDF를 다운로드해 바이트로 반환한다. 네트워크 I/O만 담당(스텝에서 주입 가능하도록 분리). */
export async function fetchArxivPdf(arxivId: string): Promise<Uint8Array> {
  const url = `https://arxiv.org/pdf/${arxivId}`;
  // arXiv는 UA 없는 요청을 간헐적으로 차단 — 식별 가능한 UA를 붙인다
  const res = await fetch(url, { headers: { "user-agent": "paper-wiki/1.0 (personal research tool)" } });
  if (!res.ok) throw new Error(`arXiv PDF 다운로드 실패 ${arxivId}: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}
```

- [ ] **Step 4: 통과 확인**

Run: `cd C:/Claude/Ah && npx vitest run tests/ingest/fetch-pdf.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
cd C:/Claude/Ah && git add src/ingest/fetch-pdf.ts tests/ingest/fetch-pdf.test.ts && git commit -m "feat: arXiv PDF 다운로드 함수 fetchArxivPdf"
```

---

## Task 3: fetch_pdf 파이프라인 스텝 (+ enum 확장, Task 1 흡수)

**Files:**
- Modify: `src/db/schema.ts:42` (Task 1에서 흡수 — step enum에 `"fetch_pdf"` 추가)
- Modify: `src/ingest/steps.ts`
- Modify: `src/ingest/queue.ts:6-9` (StepRegistry 타입에 `"fetch_pdf"`)
- Test: `tests/ingest/steps-fetch-pdf.test.ts`

**의존성:** Task 2(fetchArxivPdf)가 먼저 완료돼 있어야 한다(steps.ts가 import).

**중요 — 한 커밋으로:** enum 확장(schema)·StepRegistry 타입(queue)·fetch_pdf 스텝 구현
(steps)은 서로 타입으로 얽혀 있어 **반드시 같은 커밋**으로 넣어야 각 커밋이 tsc-green을
유지한다. schema.ts의 step 줄을 다음으로 바꾼다(맨 앞에 `"fetch_pdf"`):

```ts
  step: text("step", { enum: ["fetch_pdf", "extract", "metadata", "embed", "reception", "graph", "wiki"] }).notNull(),
```

(주의: 이 enum은 순수 TS 타입 힌트이며 DB DDL이 없다 — `db:generate`를 돌리지 말 것.
0004 스냅샷 CHECK 정합성은 이미 선행 커밋으로 해소됨.)

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/ingest/steps-fetch-pdf.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { makeSteps } from "@/ingest/steps";
import { papers, ingestJobs } from "@/db/schema";

function makeDeps(overrides: Partial<Parameters<typeof makeSteps>[0]> = {}) {
  return {
    extractPdf: vi.fn(),
    resolve: vi.fn(),
    citations: vi.fn(),
    embed: vi.fn(),
    fetchPdf: vi.fn().mockResolvedValue(new Uint8Array([0x25, 0x50, 0x44, 0x46])),
    storageDir: fs.mkdtempSync(path.join(os.tmpdir(), "pw-fetch-")),
    ...overrides,
  };
}

describe("fetch_pdf 스텝", () => {
  it("pdfPath 없으면 다운로드→pdfPath 저장→extract enqueue", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "milestone", arxivId: "2005.14165" }).returning();
    const deps = makeDeps();
    const steps = makeSteps(deps);
    await steps.fetch_pdf(db, p.id);
    expect(deps.fetchPdf).toHaveBeenCalledWith("2005.14165");
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.pdfPath).toBeTruthy();
    expect(fs.existsSync(after.pdfPath!)).toBe(true);
    const [job] = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, p.id));
    expect(job.step).toBe("extract");
  });

  it("pdfPath 이미 있으면 다운로드 스킵하고 extract만 enqueue", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ kind: "milestone", arxivId: "2005.14165", pdfPath: "/tmp/already.pdf" })
      .returning();
    const deps = makeDeps();
    await makeSteps(deps).fetch_pdf(db, p.id);
    expect(deps.fetchPdf).not.toHaveBeenCalled();
    const [job] = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, p.id));
    expect(job.step).toBe("extract");
  });

  it("arxivId 없으면 throw", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "milestone" }).returning();
    await expect(makeSteps(makeDeps()).fetch_pdf(db, p.id)).rejects.toThrow(/arxivId/);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `cd C:/Claude/Ah && npx vitest run tests/ingest/steps-fetch-pdf.test.ts`
Expected: FAIL (makeSteps에 fetch_pdf/fetchPdf/storageDir 없음).

- [ ] **Step 3: steps.ts 수정 — import 추가**

`src/ingest/steps.ts` 파일 최상단에 이미 `import fs from "node:fs/promises";`가 있다(그대로 재사용). 그 아래에 다음 두 줄을 추가한다:

```ts
import path from "node:path";
import { fetchArxivPdf } from "./fetch-pdf";
```

- [ ] **Step 4: steps.ts — StepDeps에 fetchPdf·storageDir 추가**

`StepDeps` 타입을 확장:

```ts
type StepDeps = {
  extractPdf: typeof extractPdfText;
  resolve: (firstPage: string) => Promise<PaperMeta | null>;
  citations: (s2Id: string, limit: number) => Promise<ReceptionItem[]>;
  embed: (text: string) => Promise<number[]>;
  fetchPdf: (arxivId: string) => Promise<Uint8Array>;
  storageDir: string;
};
```

`makeSteps`의 기본 인자를 확장:

```ts
export function makeSteps(
  deps: StepDeps = {
    extractPdf: extractPdfText,
    resolve: resolveMetadata,
    citations: s2CitationContexts,
    embed: embedText,
    fetchPdf: fetchArxivPdf,
    storageDir: process.env.STORAGE_DIR ?? path.join(process.cwd(), "storage", "pdfs"),
  },
) {
```

- [ ] **Step 5: steps.ts — fetch_pdf 스텝 구현**

`makeSteps`가 반환하는 객체의 `extract` 스텝 **앞에** 다음을 추가한다:

```ts
    async fetch_pdf(db: Db, paperId: string) {
      const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
      if (!paper) throw new Error(`paper ${paperId} not found`);
      // 이미 실물화됨 — 다운로드 스킵(재부팅/중복 잡 idempotent). 곧바로 extract로.
      if (!paper.pdfPath) {
        if (!paper.arxivId) throw new Error(`paper ${paperId} has no arxivId to fetch`);
        const bytes = await deps.fetchPdf(paper.arxivId);
        await fs.mkdir(deps.storageDir, { recursive: true });
        const pdfPath = path.join(deps.storageDir, `${paperId}.pdf`);
        await fs.writeFile(pdfPath, bytes);
        await db.update(papers).set({ pdfPath }).where(eq(papers.id, paperId));
      }
      // 반드시 이 스텝의 마지막 문장 — 재시도 시 extract 잡 중복 생성 방지
      await db.insert(ingestJobs).values({ paperId, step: "extract" });
    },
```

- [ ] **Step 6: queue.ts — StepRegistry 타입에 fetch_pdf 추가**

`src/ingest/queue.ts:6-9`의 `StepRegistry`를 수정:

```ts
export type StepRegistry = Record<
  "fetch_pdf" | "extract" | "metadata" | "embed" | "reception" | "graph" | "wiki",
  (db: Db, paperId: string) => Promise<void>
>;
```

- [ ] **Step 7: 통과 확인 + 타입 체크**

Run: `cd C:/Claude/Ah && npx vitest run tests/ingest/steps-fetch-pdf.test.ts && npx tsc --noEmit`
Expected: PASS (3 tests), tsc PASS.

- [ ] **Step 8: Commit**

```bash
cd C:/Claude/Ah && git add src/db/schema.ts src/ingest/steps.ts src/ingest/queue.ts tests/ingest/steps-fetch-pdf.test.ts && git commit -m "feat: fetch_pdf 파이프라인 스텝 + step enum 확장 (arXiv 다운로드→extract)"
```

---

## Task 4: seedMilestones가 조건부로 fetch_pdf enqueue

**Files:**
- Modify: `src/milestones/seed.ts`
- Test: `tests/milestones/seed-hydration.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/milestones/seed-hydration.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { eq, and, inArray } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { seedMilestones, MILESTONES } from "@/milestones/seed";
import { papers, ingestJobs } from "@/db/schema";

const withArxiv = MILESTONES.filter((m) => m.arxivId).length;

describe("seedMilestones 실물화 enqueue", () => {
  it("arxivId 있고 pdfPath 없는 이정표에 fetch_pdf 잡을 넣는다", async () => {
    const db = await createTestDb();
    await seedMilestones(db);
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "fetch_pdf"));
    expect(jobs.length).toBe(withArxiv);
  });

  it("arxivId 없는 이정표엔 fetch_pdf 잡을 넣지 않는다", async () => {
    const db = await createTestDb();
    await seedMilestones(db);
    const noArxiv = await db
      .select()
      .from(papers)
      .where(and(eq(papers.kind, "milestone")));
    const noArxivIds = noArxiv.filter((p) => !p.arxivId).map((p) => p.id);
    if (noArxivIds.length === 0) return;
    const jobs = await db.select().from(ingestJobs).where(inArray(ingestJobs.paperId, noArxivIds));
    expect(jobs.length).toBe(0);
  });

  it("재실행해도 fetch_pdf 잡이 중복 생성되지 않는다 (idempotent)", async () => {
    const db = await createTestDb();
    await seedMilestones(db);
    await seedMilestones(db);
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "fetch_pdf"));
    expect(jobs.length).toBe(withArxiv);
  });

  it("pdfPath가 이미 있으면 fetch_pdf 잡을 넣지 않는다", async () => {
    const db = await createTestDb();
    await seedMilestones(db); // 1차: 잡 생성
    // 실물화 완료 상황 모사 — 모든 milestone에 pdfPath 채우고 잡 비우기
    await db.update(papers).set({ pdfPath: "/tmp/x.pdf" }).where(eq(papers.kind, "milestone"));
    await db.delete(ingestJobs);
    await seedMilestones(db); // 2차: pdfPath 있으니 잡 없어야
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "fetch_pdf"));
    expect(jobs.length).toBe(0);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `cd C:/Claude/Ah && npx vitest run tests/milestones/seed-hydration.test.ts`
Expected: FAIL (fetch_pdf 잡이 0개 — seed가 아직 enqueue 안 함).

- [ ] **Step 3: seed.ts 수정 — import 추가**

`src/milestones/seed.ts:1-2` import를 수정한다(`inArray` 추가, `ingestJobs` 추가):

```ts
import { eq, and, inArray } from "drizzle-orm";
import { papers, wikiPages, ingestJobs } from "@/db/schema";
```

- [ ] **Step 4: seed.ts — 조건부 enqueue 로직 추가**

`seedMilestones`의 for 루프 안, `paperId`가 결정된 직후(위키 페이지 upsert 블록 뒤, 루프 끝나기 전)에 다음을 추가한다. 정확히는 `for` 루프의 위키 페이지 삽입 `if (!existingPage) {...}` 블록 **다음, 루프 닫는 `}` 앞**에 삽입:

```ts
    // 실물화: arxivId 있고 아직 pdfPath 없고 진행 중 잡이 없으면 fetch_pdf 큐잉.
    // pdfPath가 이미 있으면(이전 부팅 실물화 완료) 아무것도 안 함 → 재부팅 idempotent.
    const [paperRow] = await db.select().from(papers).where(eq(papers.id, paperId));
    if (paperRow?.arxivId && !paperRow.pdfPath) {
      const active = await db
        .select()
        .from(ingestJobs)
        .where(and(eq(ingestJobs.paperId, paperId), inArray(ingestJobs.status, ["pending", "running"])));
      const hasActiveFetchOrExtract = active.some((j) => j.step === "fetch_pdf" || j.step === "extract");
      if (!hasActiveFetchOrExtract) {
        await db.insert(ingestJobs).values({ paperId, step: "fetch_pdf" });
      }
    }
```

(Step 3에서 이미 `inArray`를 import에 추가했다 — 이 블록이 사용한다.)

- [ ] **Step 5: 통과 확인 + 기존 seed 테스트 회귀 확인**

Run: `cd C:/Claude/Ah && npx vitest run tests/milestones/`
Expected: PASS (seed.test.ts 5개 + seed-hydration.test.ts 4개 모두 통과).

- [ ] **Step 6: 타입 체크**

Run: `cd C:/Claude/Ah && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
cd C:/Claude/Ah && git add src/milestones/seed.ts tests/milestones/seed-hydration.test.ts && git commit -m "feat: 부팅 시 arXiv 이정표 fetch_pdf 자동 큐잉 (idempotent)"
```

---

## Task 5: generateWiki를 paperId 기준 upsert로 (중복 페이지 방지)

**Files:**
- Modify: `src/wiki/generate.ts`
- Test: `tests/wiki/generate-rename.test.ts`

**배경:** 이정표 시드 위키 슬러그는 `paper-{slugify(m.title)}`인데, metadata 스텝이 arXiv title로 `papers.title`을 덮어쓰면 `generateWiki`의 슬러그가 달라져 중복 paper 페이지가 생긴다. paper 타입은 slug가 아니라 paperId로 기존 페이지를 찾아 rename하도록 바꾼다.

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/wiki/generate-rename.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { generateWiki } from "@/wiki/generate";
import { papers, wikiPages, wikiLinks } from "@/db/schema";
import type { LlmProvider } from "@/llm/types";

// 논문 페이지 호출(A)엔 섹션 포함 마크다운, 개념 호출(B)엔 빈 pages JSON을 준다
const fakeProvider: LlmProvider = async (req) => {
  const isConcepts = req.prompt.includes("개념/엔티티 페이지를 생성");
  return {
    text: isConcepts
      ? JSON.stringify({ pages: [] })
      : "## TL;DR\n새 요약\n\n## 핵심 기여\nx\n\n## 방법\nx\n\n## 한계\nx\n\n## 평가와 반향\nx",
    provider: "fake",
    model: "fake",
  };
};

describe("generateWiki paperId 기준 upsert", () => {
  it("기존 이정표 페이지를 제목 변경 후에도 rename하여 갱신(중복 미생성)", async () => {
    const db = await createTestDb();
    // 이정표: 시드 제목으로 페이지가 이미 있고, 이후 title이 arXiv 제목으로 바뀐 상태 모사
    const [p] = await db
      .insert(papers)
      .values({ kind: "milestone", title: "New Arxiv Title", status: "ready" })
      .returning();
    await db.insert(wikiPages).values({
      slug: "paper-old-seed-title",
      type: "paper",
      title: "Old Seed Title",
      content: "## TL;DR\n옛 시드",
      paperId: p.id,
      history: [],
    });

    await generateWiki(db, p.id, fakeProvider);

    const paperPages = await db.select().from(wikiPages).where(eq(wikiPages.type, "paper"));
    // 중복이 아니라 1개여야 한다
    expect(paperPages.length).toBe(1);
    expect(paperPages[0].paperId).toBe(p.id);
    expect(paperPages[0].content).toContain("새 요약");
    // slug는 새 제목 기준으로 갱신
    expect(paperPages[0].slug).toBe("paper-new-arxiv-title");
  });

  it("기존 페이지가 없으면 새로 만든다", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ kind: "uploaded", title: "Fresh Paper", status: "ready" })
      .returning();
    await generateWiki(db, p.id, fakeProvider);
    const paperPages = await db.select().from(wikiPages).where(eq(wikiPages.type, "paper"));
    expect(paperPages.length).toBe(1);
    expect(paperPages[0].slug).toBe("paper-fresh-paper");
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `cd C:/Claude/Ah && npx vitest run tests/wiki/generate-rename.test.ts`
Expected: FAIL (첫 테스트: 페이지가 2개 생성됨 — 옛 slug + 새 slug).

- [ ] **Step 3: generate.ts — paper 페이지 조회를 paperId 기준으로**

`src/wiki/generate.ts`에서 `paperSlug`/`existingPaperPage`를 만드는 부분(82-83줄)을 수정한다. slug는 새 제목 기준으로 계산하되, **기존 페이지는 paperId로 찾는다**:

```ts
  const paperSlug = `paper-${slugify(paper.title ?? paperId)}`;
  // paper 페이지는 paperId로 조회 — 제목 변경(예: 이정표 실물화)으로 slug가 바뀌어도
  // 기존 페이지를 찾아 갱신·rename한다(중복 paper 페이지 방지).
  const [existingPaperPage] = await db
    .select()
    .from(wikiPages)
    .where(and(eq(wikiPages.paperId, paperId), eq(wikiPages.type, "paper")))
    .orderBy(desc(wikiPages.updatedAt))
    .limit(1);
```

import에 `and`, `desc`를 추가한다. `src/wiki/generate.ts:1`:

```ts
import { eq, inArray, and, desc } from "drizzle-orm";
```

- [ ] **Step 4: generate.ts — upsertPage에 rename 지원**

`upsertPage` 함수(39-66줄)를 수정한다. paper 타입일 때 넘겨받은 **기존 페이지 id를 우선 사용**해 slug까지 갱신하도록, 시그니처에 선택적 `existingId`를 추가한다:

```ts
async function upsertPage(
  db: Db,
  input: { slug: string; type: "paper" | "concept" | "entity"; title: string; content: string; paperId: string | null },
  note: string,
  existingId?: string, // paper 페이지: paperId로 이미 찾은 기존 행. slug가 달라도 이 행을 rename.
) {
  const [bySlug] = await db.select().from(wikiPages).where(eq(wikiPages.slug, input.slug));
  const existing =
    existingId != null
      ? (await db.select().from(wikiPages).where(eq(wikiPages.id, existingId)))[0]
      : bySlug;
  const oldSlug = existing?.slug;
  const entry = { at: new Date().toISOString(), note };
  if (existing) {
    await db
      .update(wikiPages)
      .set({
        slug: input.slug,
        title: input.title,
        content: input.content,
        history: [...existing.history, entry].slice(-50),
        updatedAt: new Date(),
      })
      .where(eq(wikiPages.id, existing.id));
  } else {
    await db.insert(wikiPages).values({ ...input, history: [entry] });
  }
  // [[링크]] → wiki_links 재구축. slug가 바뀌었으면 옛 slug의 링크도 정리한다.
  if (oldSlug && oldSlug !== input.slug) {
    await db.delete(wikiLinks).where(eq(wikiLinks.fromSlug, oldSlug));
  }
  await db.delete(wikiLinks).where(eq(wikiLinks.fromSlug, input.slug));
  const targets = parseWikiLinks(input.content);
  if (targets.length > 0) {
    await db.insert(wikiLinks).values(targets.map((toSlug) => ({ fromSlug: input.slug, toSlug })));
  }
}
```

- [ ] **Step 5: generate.ts — paper 페이지 upsertPage 호출에 existingId 전달**

논문 페이지 upsertPage 호출(112-116줄)에 `existingPaperPage?.id`를 넘긴다:

```ts
  await upsertPage(
    db,
    { slug: paperSlug, type: "paper", title: paper.title ?? "(제목 미상)", content: callA.text.trim(), paperId },
    `논문 ingestion (${callA.provider}/${callA.model})`,
    existingPaperPage?.id,
  );
```

(개념/엔티티 페이지 호출은 기존대로 4번째 인자 없이 두어 slug 기준 upsert 유지.)

- [ ] **Step 6: 통과 확인**

Run: `cd C:/Claude/Ah && npx vitest run tests/wiki/generate-rename.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 7: 위키 전체 회귀 + 타입 체크**

Run: `cd C:/Claude/Ah && npx vitest run tests/wiki/ && npx tsc --noEmit`
Expected: PASS (기존 위키 테스트가 새 시그니처로도 통과 — existingId는 선택적).

- [ ] **Step 8: Commit**

```bash
cd C:/Claude/Ah && git add src/wiki/generate.ts tests/wiki/generate-rename.test.ts && git commit -m "fix: 위키 paper 페이지를 paperId 기준 upsert (제목 변경 시 중복 방지)"
```

---

## Task 6: 기존 논문에 PDF 붙이기 (attachPdfToPaper)

**Files:**
- Create: `src/ingest/attach-pdf.ts`
- Test: `tests/ingest/attach-pdf.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/ingest/attach-pdf.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { attachPdfToPaper } from "@/ingest/attach-pdf";
import { papers, ingestJobs } from "@/db/schema";

describe("attachPdfToPaper", () => {
  it("기존 milestone에 PDF를 저장하고 extract 잡을 만든다(새 레코드 미생성)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "milestone", title: "Turing" }).returning();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-attach-"));
    const data = new Uint8Array([0x25, 0x50, 0x44, 0x46]);

    await attachPdfToPaper(db, p.id, data, dir);

    const rows = await db.select().from(papers);
    expect(rows.length).toBe(1); // 새 레코드 안 생김
    const [after] = rows;
    expect(after.pdfPath).toBeTruthy();
    expect(fs.existsSync(after.pdfPath!)).toBe(true);
    expect(after.kind).toBe("milestone"); // kind 유지
    const [job] = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, p.id));
    expect(job.step).toBe("extract");
  });

  it("존재하지 않는 paperId면 throw", async () => {
    const db = await createTestDb();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-attach-"));
    await expect(
      attachPdfToPaper(db, "00000000-0000-0000-0000-000000000000", new Uint8Array([1]), dir),
    ).rejects.toThrow(/not found/);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `cd C:/Claude/Ah && npx vitest run tests/ingest/attach-pdf.test.ts`
Expected: FAIL ("Cannot find module '@/ingest/attach-pdf'").

- [ ] **Step 3: 구현**

`src/ingest/attach-pdf.ts`:

```ts
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { papers, ingestJobs } from "@/db/schema";
import type { Db } from "@/db/client";

/**
 * 기존 논문(주로 이정표)에 사용자가 지정 업로드한 PDF를 붙인다.
 * 새 논문 레코드를 만들지 않고 pdfPath만 채워 extract부터 파이프라인을 태운다(중복 노드 방지).
 */
export async function attachPdfToPaper(
  db: Db,
  paperId: string,
  data: Uint8Array,
  storageDir: string,
): Promise<void> {
  const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
  if (!paper) throw new Error(`paper ${paperId} not found`);
  await fs.mkdir(storageDir, { recursive: true });
  const pdfPath = path.join(storageDir, `${paperId}.pdf`);
  await fs.writeFile(pdfPath, data);
  // status를 processing으로 되돌려 파이프라인 진행 상태를 반영(이정표는 seed 시 ready였음)
  await db.update(papers).set({ pdfPath, status: "processing" }).where(eq(papers.id, paperId));
  await db.insert(ingestJobs).values({ paperId, step: "extract" });
}
```

- [ ] **Step 4: 통과 확인**

Run: `cd C:/Claude/Ah && npx vitest run tests/ingest/attach-pdf.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
cd C:/Claude/Ah && git add src/ingest/attach-pdf.ts tests/ingest/attach-pdf.test.ts && git commit -m "feat: 기존 논문에 지정 PDF 업로드 attachPdfToPaper"
```

---

## Task 7: 지정 업로드 API 엔드포인트

**Files:**
- Create: `src/app/api/papers/[id]/attach/route.ts`

**참고:** 이 라우트는 `src/app/api/papers/route.ts`의 업로드 패턴을 그대로 따른다. 라우트 핸들러는 통합 테스트 대상이 아니라(기존 papers/route.ts도 테스트 없음) attachPdfToPaper 유닛 테스트로 로직을 커버한다. E2E는 사용자 브라우저 검증에 맡긴다.

- [ ] **Step 1: 라우트 구현**

`src/app/api/papers/[id]/attach/route.ts`:

```ts
import path from "node:path";
import { db } from "@/db/client";
import { attachPdfToPaper } from "@/ingest/attach-pdf";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".pdf")) {
    return Response.json({ error: "PDF 파일이 필요합니다" }, { status: 400 });
  }
  const data = new Uint8Array(await file.arrayBuffer());
  const storageDir = process.env.STORAGE_DIR ?? path.join(process.cwd(), "storage", "pdfs");
  try {
    await attachPdfToPaper(db, id, data, storageDir);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return Response.json({ error: msg }, { status: 404 });
  }
  return Response.json({ id }, { status: 200 });
}
```

- [ ] **Step 2: 타입 체크 + 빌드 스모크**

Run: `cd C:/Claude/Ah && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
cd C:/Claude/Ah && git add "src/app/api/papers/[id]/attach/route.ts" && git commit -m "feat: 이정표 지정 PDF 업로드 API /api/papers/[id]/attach"
```

---

## Task 8: 이정표 위키 페이지에 업로드 UI

**Files:**
- Create: `src/app/wiki/[slug]/attach-pdf.tsx`
- Modify: `src/app/wiki/[slug]/page.tsx`

- [ ] **Step 1: 클라이언트 업로드 컴포넌트 작성**

`src/app/wiki/[slug]/attach-pdf.tsx`:

```tsx
"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

export function AttachPdf({ paperId }: { paperId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setErr(null);
    const body = new FormData();
    body.append("file", file);
    const res = await fetch(`/api/papers/${paperId}/attach`, { method: "POST", body });
    setBusy(false);
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      setErr(j.error ?? "업로드 실패");
      return;
    }
    router.refresh();
  }

  return (
    <section style={{ border: "1px dashed #bbb", borderRadius: 8, padding: "0.75rem", margin: "1rem 0", background: "#fafafa" }}>
      <p style={{ fontSize: 13, margin: "0 0 0.5rem" }}>
        이 이정표는 아직 원문 PDF가 없습니다. PDF를 올리면 본문·임베딩·LLM 위키가 자동 생성됩니다.
      </p>
      <input type="file" accept="application/pdf" onChange={onChange} disabled={busy} />
      {busy && <span style={{ fontSize: 12, marginLeft: 8 }}>업로드 중…</span>}
      {err && <p style={{ color: "#c00", fontSize: 12 }}>{err}</p>}
    </section>
  );
}
```

- [ ] **Step 2: page.tsx — milestone paper 페이지에 업로드 UI 노출**

`src/app/wiki/[slug]/page.tsx`를 수정한다. paper 타입이고 연결된 논문에 pdfPath가 없는 milestone일 때만 `AttachPdf`를 보여준다.

import 추가(상단):

```ts
import { papers } from "@/db/schema";
import { AttachPdf } from "./attach-pdf";
```

`page` 조회 뒤에 연결 논문을 조회하는 코드를 추가한다(backlinks 조회 근처):

```ts
  const attachable =
    page?.type === "paper" && page.paperId
      ? (await db.select().from(papers).where(eq(papers.id, page.paperId)))[0]
      : undefined;
  const showAttach = attachable?.kind === "milestone" && !attachable.pdfPath;
```

`<h1>{page.title}</h1>` 아래, `<article>` 위에 렌더 추가:

```tsx
          {showAttach && attachable && <AttachPdf paperId={attachable.id} />}
```

- [ ] **Step 3: 타입 체크 + 빌드 스모크**

Run: `cd C:/Claude/Ah && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
cd C:/Claude/Ah && git add "src/app/wiki/[slug]/attach-pdf.tsx" "src/app/wiki/[slug]/page.tsx" && git commit -m "feat: 이정표 위키 페이지에 PDF 지정 업로드 UI"
```

---

## Task 9: 전체 회귀 + 문서·백로그 갱신

**Files:**
- Modify: `docs/superpowers/plans/ROADMAP.md`
- Modify: `.env.example` (STORAGE_DIR 문서화 확인)

- [ ] **Step 1: 전체 테스트 스위트 실행**

Run: `cd C:/Claude/Ah && npm test`
Expected: 기존 147개 + 신규(fetch-pdf 2, steps-fetch-pdf 3, seed-hydration 4, generate-rename 2, attach-pdf 2 = 13개) = 160개 전후 모두 PASS. PGlite 병렬 부하로 느릴 수 있음(~200s) — testTimeout 20000이 커버.

- [ ] **Step 2: .env.example에 STORAGE_DIR 확인/문서화**

`.env.example`에 `STORAGE_DIR`가 없으면 추가한다(fetch_pdf/attach가 사용):

```
# PDF 저장 디렉터리 (미설정 시 ./storage/pdfs)
STORAGE_DIR=
```

- [ ] **Step 3: ROADMAP 백로그 갱신**

`docs/superpowers/plans/ROADMAP.md`의 플랜 4 백로그에서 아래 항목들을 해소됨으로 표시하거나 갱신한다:
- "이정표↔업로드 중복 병합" → 지정 업로드 경로로 원천 차단됨(일반 업로드 자동 병합은 여전히 미해결로 남김 — 명시).
- "이정표는 임베딩·s2Id 없어 그래프 고립점" → arXiv 이정표 11개는 실물화로 해소, arXiv 없는 6개는 지정 업로드 시 해소.

정확한 편집은 현재 ROADMAP 내용을 읽고 해당 줄에 "(2026-07-07 milestone-hydration으로 부분 해소)" 주석을 붙인다.

- [ ] **Step 4: Commit**

```bash
cd C:/Claude/Ah && git add docs/superpowers/plans/ROADMAP.md .env.example && git commit -m "docs: milestone-hydration 백로그 갱신 + STORAGE_DIR 문서화"
```

- [ ] **Step 5: E2E 수동 검증 안내(사용자 몫)**

다음은 라이브 검증이 필요하다(개발 서버 + Ollama + 네트워크). 자동 테스트 범위 밖:
1. `.next` 삭제 후 `npm run dev` — 부팅 시 arXiv 이정표 11개가 fetch_pdf→…→wiki를 타는지 워커 로그로 확인.
2. `/graph`에서 이정표들이 고립점이 아니라 semantic 엣지로 연결되는지.
3. arXiv 없는 이정표(예: Turing) 위키 페이지에서 PDF 업로드 UI가 뜨고, PDF를 올리면 파이프라인이 도는지.

---

## Self-Review 결과

- **스펙 커버리지:** fetch_pdf 스텝(T2,T3), 부팅 자동 enqueue(T4), 지정 업로드(T6,T7,T8), paperId 기준 위키 upsert(T5), enum 확장(T1), 테스트·문서(T9). 스펙 전 섹션 커버됨.
- **마이그레이션:** 스펙은 0005를 언급했으나, 조사 결과 step이 순수 text 컬럼이라 DDL 불필요 — T1에서 명시적으로 확인·문서화(빈 diff). 스펙보다 정확한 결정.
- **타입 일관성:** `StepDeps`(fetchPdf, storageDir), `StepRegistry`(fetch_pdf), `upsertPage`(existingId 선택적 4번째 인자), `attachPdfToPaper` 시그니처가 태스크 간 일치.
- **플레이스홀더:** 없음. 모든 코드 스텝에 완전한 코드 포함.
