# Paper Wiki Plan 1: Foundation (스캐폴드 + 업로드 + 메타데이터 파이프라인) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** PDF를 업로드하면 백그라운드 잡이 텍스트를 추출하고 Semantic Scholar로 메타데이터(제목/저자/출판일/venue/소속)를 교차 검증해 라이브러리 화면에 보여주는 Next.js 앱의 뼈대를 만든다.

**Architecture:** Next.js(App Router) 단일 앱. Postgres(Docker, pgvector 이미지)에 Drizzle ORM. DB 기반 잡 큐를 `instrumentation.ts`의 인터벌 워커가 소비한다. 파이프라인 스텝은 `extract`(unpdf 텍스트 추출) → `metadata`(arXiv ID 정규식 + 제목 휴리스틱 → Semantic Scholar 조회). 모든 로직 함수는 `db`를 인자로 받아 테스트에서 PGlite(인메모리 Postgres)로 대체한다.

**Tech Stack:** Next.js 15 / React 19 / TypeScript / Drizzle ORM + postgres-js / pgvector Docker 이미지 / unpdf / Vitest + @electric-sql/pglite

**사전 조건:** Node 20+, Docker Desktop 실행 중. 작업 디렉토리 `C:\Claude\Ah` (git 저장소, docs/만 존재).

**참고:** 이 플랜에는 아직 인증·Ollama·Claude API가 등장하지 않는다 (플랜 2~5).
Semantic Scholar API는 키 없이 사용 가능(레이트리밋 100req/5min — 개인 사용에 충분).

---

### Task 1: Next.js + Vitest 스캐폴드

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.ts`, `vitest.config.ts`, `.gitignore`, `src/app/layout.tsx`, `src/app/page.tsx`

- [ ] **Step 1: 패키지 초기화 및 설치**

```powershell
npm init -y
npm install next@latest react@latest react-dom@latest drizzle-orm postgres unpdf
npm install -D typescript @types/node @types/react @types/react-dom vitest drizzle-kit @electric-sql/pglite
```

- [ ] **Step 2: package.json scripts 교체**

`package.json`의 `scripts`를 다음으로 교체 (나머지 필드는 유지):

```json
{
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "start": "next start",
    "test": "vitest run",
    "db:generate": "drizzle-kit generate",
    "db:migrate": "drizzle-kit migrate"
  }
}
```

- [ ] **Step 3: tsconfig.json 작성**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["dom", "dom.iterable", "esnext"],
    "allowJs": true,
    "skipLibCheck": true,
    "strict": true,
    "noEmit": true,
    "esModuleInterop": true,
    "module": "esnext",
    "moduleResolution": "bundler",
    "resolveJsonModule": true,
    "isolatedModules": true,
    "jsx": "preserve",
    "incremental": true,
    "plugins": [{ "name": "next" }],
    "paths": { "@/*": ["./src/*"] }
  },
  "include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
  "exclude": ["node_modules"]
}
```

- [ ] **Step 4: next.config.ts, vitest.config.ts, .gitignore 작성**

`next.config.ts`:

```ts
import type { NextConfig } from "next";

const nextConfig: NextConfig = {};

export default nextConfig;
```

`vitest.config.ts`:

```ts
import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: { environment: "node" },
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
});
```

`.gitignore`:

```
node_modules/
.next/
storage/
.env.local
*.tsbuildinfo
next-env.d.ts
```

- [ ] **Step 5: 최소 앱 페이지 작성**

`src/app/layout.tsx`:

```tsx
export const metadata = { title: "Paper Wiki" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body style={{ fontFamily: "sans-serif", margin: "2rem auto", maxWidth: 900 }}>
        {children}
      </body>
    </html>
  );
}
```

`src/app/page.tsx`:

```tsx
export default function Home() {
  return <h1>Paper Wiki</h1>;
}
```

- [ ] **Step 6: 동작 확인**

Run: `npm run build`
Expected: 빌드 성공 (경고 무시 가능)

Run: `npm test`
Expected: "No test files found" 또는 통과 (테스트 0개 상태 — vitest는 exit 1을 낼 수 있으므로 이 단계에서만 무시)

- [ ] **Step 7: Commit**

```powershell
git add -A
git commit -m "feat: scaffold Next.js app with vitest"
```

---

### Task 2: Postgres(Docker) + Drizzle 스키마 + PGlite 테스트 헬퍼

**Files:**
- Create: `docker-compose.yml`, `.env.local`, `drizzle.config.ts`, `src/db/schema.ts`, `src/db/client.ts`, `tests/helpers/db.ts`
- Test: `tests/db/schema.test.ts`

- [ ] **Step 1: docker-compose.yml 작성**

```yaml
services:
  db:
    image: pgvector/pgvector:pg17
    environment:
      POSTGRES_USER: paperwiki
      POSTGRES_PASSWORD: paperwiki
      POSTGRES_DB: paperwiki
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data
volumes:
  pgdata:
```

- [ ] **Step 2: .env.local 및 drizzle.config.ts 작성**

`.env.local`:

```
DATABASE_URL=postgres://paperwiki:paperwiki@localhost:5432/paperwiki
```

`drizzle.config.ts`:

```ts
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url: process.env.DATABASE_URL ?? "postgres://paperwiki:paperwiki@localhost:5432/paperwiki" },
});
```

- [ ] **Step 3: 스키마 작성**

`src/db/schema.ts`:

```ts
import { pgTable, text, timestamp, integer, uuid, primaryKey } from "drizzle-orm/pg-core";

export const papers = pgTable("papers", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind", { enum: ["uploaded", "external", "milestone"] }).notNull().default("uploaded"),
  status: text("status", { enum: ["processing", "needs_review", "ready", "failed"] })
    .notNull()
    .default("processing"),
  title: text("title"),
  abstract: text("abstract"),
  venue: text("venue"),
  publicationDate: text("publication_date"),
  arxivId: text("arxiv_id"),
  s2Id: text("s2_id"),
  pdfPath: text("pdf_path"),
  firstPage: text("first_page"),
  fullText: text("full_text"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const authors = pgTable("authors", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
});

export const paperAuthors = pgTable(
  "paper_authors",
  {
    paperId: uuid("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    authorId: uuid("author_id").notNull().references(() => authors.id),
    position: integer("position").notNull(),
    affiliation: text("affiliation"),
  },
  (t) => [primaryKey({ columns: [t.paperId, t.authorId] })],
);

export const ingestJobs = pgTable("ingest_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  paperId: uuid("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
  step: text("step", { enum: ["extract", "metadata"] }).notNull(),
  status: text("status", { enum: ["pending", "running", "done", "failed"] })
    .notNull()
    .default("pending"),
  attempts: integer("attempts").notNull().default(0),
  error: text("error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});
```

참고: 스펙의 `organizations` 정규화 테이블은 위키 플랜(플랜 3)에서 도입한다.
플랜 1에서는 소속을 `paper_authors.affiliation` 문자열로 저장한다.

- [ ] **Step 4: DB 클라이언트 작성**

`src/db/client.ts`:

```ts
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

const client = postgres(process.env.DATABASE_URL!);
export const db = drizzle(client, { schema });
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
```

주의: `Db`는 드라이버 중립 타입이어야 한다 — `Omit<typeof db, "$client">`는 postgres-js
전용 HKT가 남아 PGlite 테스트 인스턴스를 받지 못한다.

이후 모든 로직 함수는 `Db` 타입을 인자로 받는다 (테스트에서 PGlite drizzle로 대체 가능).

- [ ] **Step 5: 마이그레이션 생성**

Run: `npm run db:generate`
Expected: `drizzle/0000_*.sql` 생성됨

- [ ] **Step 6: PGlite 테스트 헬퍼 작성**

`tests/helpers/db.ts`:

```ts
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import fs from "node:fs";
import path from "node:path";
import * as schema from "@/db/schema";

export async function createTestDb() {
  const pg = new PGlite();
  const migrationsDir = path.join(process.cwd(), "drizzle");
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) {
      await pg.exec(stmt);
    }
  }
  return drizzle(pg, { schema });
}

export type TestDb = Awaited<ReturnType<typeof createTestDb>>;
```

- [ ] **Step 7: 실패하는 스키마 테스트 작성**

`tests/db/schema.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs } from "@/db/schema";
import { eq } from "drizzle-orm";

describe("schema", () => {
  it("papers 기본값(kind=uploaded, status=processing)으로 삽입된다", async () => {
    const db = await createTestDb();
    const [row] = await db.insert(papers).values({}).returning();
    expect(row.kind).toBe("uploaded");
    expect(row.status).toBe("processing");
  });

  it("ingest_jobs가 paper를 참조한다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "extract" });
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, paper.id));
    expect(jobs).toHaveLength(1);
    expect(jobs[0].status).toBe("pending");
  });
});
```

- [ ] **Step 8: 테스트 실행**

Run: `npm test`
Expected: 2 tests PASS (스키마와 마이그레이션이 이미 있으므로 이 태스크의 테스트는 바로 통과한다 — 통과 확인이 목적)

- [ ] **Step 9: 실 DB 기동 및 마이그레이션 (수동 확인)**

Run: `docker compose up -d`, 이후 `npm run db:migrate`
Expected: 마이그레이션 적용 성공 (drizzle-kit이 .env.local을 읽지 못하면 PowerShell에서 `$env:DATABASE_URL = "postgres://paperwiki:paperwiki@localhost:5432/paperwiki"` 설정 후 재실행)

- [ ] **Step 10: Commit**

```powershell
git add -A
git commit -m "feat: add drizzle schema, docker postgres, pglite test helper"
```

---

### Task 3: PDF 텍스트 추출 + arXiv ID/제목 휴리스틱

**Files:**
- Create: `src/ingest/extract.ts`, `src/ingest/firstpage.ts`
- Test: `tests/ingest/firstpage.test.ts`

- [ ] **Step 1: 실패하는 휴리스틱 테스트 작성**

`tests/ingest/firstpage.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { findArxivId, guessTitle } from "@/ingest/firstpage";

describe("findArxivId", () => {
  it("본문 어딘가의 arXiv:2307.09288 패턴을 찾는다", () => {
    const text = "Llama 2: Open Foundation...\n\narXiv:2307.09288v2 [cs.CL] 19 Jul 2023";
    expect(findArxivId(text)).toBe("2307.09288");
  });

  it("없으면 null", () => {
    expect(findArxivId("no id here")).toBeNull();
  });
});

describe("guessTitle", () => {
  it("첫 비어있지 않은 줄을 제목으로 삼는다", () => {
    const text = "\nAttention Is All You Need\nAshish Vaswani, Noam Shazeer\nGoogle Brain";
    expect(guessTitle(text)).toBe("Attention Is All You Need");
  });

  it("첫 줄이 짧으면(25자 미만) 둘째 줄을 이어붙인다 — 두 줄 제목 대응", () => {
    const text = "Llama 2: Open Foundation\nand Fine-Tuned Chat Models\nHugo Touvron et al.";
    expect(guessTitle(text)).toBe("Llama 2: Open Foundation and Fine-Tuned Chat Models");
  });

  it("빈 텍스트면 null", () => {
    expect(guessTitle("   \n  ")).toBeNull();
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npm test`
Expected: FAIL — `Cannot find module '@/ingest/firstpage'`

- [ ] **Step 3: 구현**

`src/ingest/firstpage.ts`:

```ts
const ARXIV_RE = /arXiv:\s*(\d{4}\.\d{4,5})(v\d+)?/i;

export function findArxivId(firstPageText: string): string | null {
  const m = firstPageText.match(ARXIV_RE);
  return m ? m[1] : null;
}

export function guessTitle(firstPageText: string): string | null {
  const lines = firstPageText
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return null;
  let title = lines[0];
  if (title.length < 25 && lines.length > 1) {
    title = `${title} ${lines[1]}`;
  }
  return title;
}
```

`src/ingest/extract.ts`:

```ts
import { extractText, getDocumentProxy } from "unpdf";

export async function extractPdfText(data: Uint8Array): Promise<{ firstPage: string; fullText: string }> {
  const pdf = await getDocumentProxy(data);
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = text as string[];
  return { firstPage: pages[0] ?? "", fullText: pages.join("\n\n") };
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npm test`
Expected: firstpage 테스트 5개 PASS (extract.ts는 unpdf 얇은 래퍼라 단위 테스트 생략 — Task 8 수동 검증으로 커버)

- [ ] **Step 5: Commit**

```powershell
git add -A
git commit -m "feat: pdf text extraction and first-page heuristics"
```

---

### Task 4: Semantic Scholar 클라이언트

**Files:**
- Create: `src/ingest/semantic-scholar.ts`
- Test: `tests/ingest/semantic-scholar.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/ingest/semantic-scholar.test.ts`:

```ts
import { describe, it, expect, vi, afterEach } from "vitest";
import { s2ByArxivId, s2MatchByTitle, toPaperMeta } from "@/ingest/semantic-scholar";

const S2_PAPER = {
  paperId: "abc123",
  title: "Attention Is All You Need",
  abstract: "The dominant sequence transduction models...",
  venue: "Neural Information Processing Systems",
  publicationDate: "2017-06-12",
  externalIds: { ArXiv: "1706.03762" },
  authors: [
    { name: "Ashish Vaswani", affiliations: ["Google Brain"] },
    { name: "Noam Shazeer", affiliations: [] },
  ],
};

afterEach(() => vi.unstubAllGlobals());

describe("s2ByArxivId", () => {
  it("arXiv ID로 논문을 조회해 매핑한다", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(S2_PAPER))));
    const meta = await s2ByArxivId("1706.03762");
    expect(meta?.title).toBe("Attention Is All You Need");
    expect(meta?.authors[0]).toEqual({ name: "Ashish Vaswani", affiliation: "Google Brain" });
  });

  it("404면 null", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not found", { status: 404 })));
    expect(await s2ByArxivId("0000.00000")).toBeNull();
  });
});

describe("s2MatchByTitle", () => {
  it("타이틀 매치 결과의 첫 항목을 매핑한다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ data: [{ ...S2_PAPER, matchScore: 180 }] }))),
    );
    const meta = await s2MatchByTitle("Attention Is All You Need");
    expect(meta?.s2Id).toBe("abc123");
    expect(meta?.arxivId).toBe("1706.03762");
  });

  it("매치 없음(404)이면 null", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    expect(await s2MatchByTitle("nonexistent paper xyz")).toBeNull();
  });
});

describe("toPaperMeta", () => {
  it("venue/abstract가 없어도 동작한다", () => {
    const meta = toPaperMeta({ paperId: "x", title: "T", authors: [] });
    expect(meta?.venue).toBeNull();
    expect(meta?.publicationDate).toBeNull();
  });

  it("title이 없으면 null (needs_review로 흘러가야 함)", () => {
    expect(toPaperMeta({ paperId: "x", authors: [] })).toBeNull();
  });

  it("name 없는 저자는 걸러낸다", () => {
    const meta = toPaperMeta({ paperId: "x", title: "T", authors: [{ name: null }, { name: "Kim", affiliations: [] }] });
    expect(meta?.authors).toEqual([{ name: "Kim", affiliation: null }]);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npm test`
Expected: FAIL — `Cannot find module '@/ingest/semantic-scholar'`

- [ ] **Step 3: 구현**

`src/ingest/semantic-scholar.ts`:

```ts
const S2_BASE = "https://api.semanticscholar.org/graph/v1";
const FIELDS = "title,abstract,venue,publicationDate,externalIds,authors.name,authors.affiliations";

export type PaperMeta = {
  s2Id: string;
  title: string;
  abstract: string | null;
  venue: string | null;
  publicationDate: string | null;
  arxivId: string | null;
  authors: { name: string; affiliation: string | null }[];
};

export function toPaperMeta(raw: any): PaperMeta | null {
  if (!raw?.paperId || !raw?.title) return null;
  return {
    s2Id: raw.paperId,
    title: raw.title,
    abstract: raw.abstract ?? null,
    venue: raw.venue || null,
    publicationDate: raw.publicationDate ?? null,
    arxivId: raw.externalIds?.ArXiv ?? null,
    authors: (raw.authors ?? [])
      .filter((a: any) => a?.name)
      .map((a: any) => ({
        name: a.name,
        affiliation: a.affiliations?.[0] ?? null,
      })),
  };
}

async function s2Get(path: string): Promise<any | null> {
  const res = await fetch(`${S2_BASE}${path}`);
  if (!res.ok) {
    if (res.status === 404) return null;
    throw new Error(`Semantic Scholar ${res.status}: ${await res.text()}`);
  }
  return res.json();
}

export async function s2ByArxivId(arxivId: string): Promise<PaperMeta | null> {
  const raw = await s2Get(`/paper/arXiv:${arxivId}?fields=${FIELDS}`);
  return raw ? toPaperMeta(raw) : null;
}

export async function s2MatchByTitle(title: string): Promise<PaperMeta | null> {
  const raw = await s2Get(`/paper/search/match?query=${encodeURIComponent(title)}&fields=${FIELDS}`);
  const first = raw?.data?.[0];
  return first ? toPaperMeta(first) : null;
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npm test`
Expected: 전부 PASS

- [ ] **Step 5: Commit**

```powershell
git add -A
git commit -m "feat: semantic scholar client with arxiv-id and title match"
```

---

### Task 5: 메타데이터 resolve 스텝

**Files:**
- Create: `src/ingest/resolve.ts`
- Test: `tests/ingest/resolve.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/ingest/resolve.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import { resolveMetadata } from "@/ingest/resolve";
import type { PaperMeta } from "@/ingest/semantic-scholar";

const META: PaperMeta = {
  s2Id: "abc",
  title: "Attention Is All You Need",
  abstract: null,
  venue: "NeurIPS",
  publicationDate: "2017-06-12",
  arxivId: "1706.03762",
  authors: [{ name: "Ashish Vaswani", affiliation: "Google Brain" }],
};

describe("resolveMetadata", () => {
  it("첫 페이지에 arXiv ID가 있으면 ID 조회를 우선한다", async () => {
    const byId = vi.fn(async () => META);
    const byTitle = vi.fn();
    const meta = await resolveMetadata("Title\narXiv:1706.03762v5", { byId, byTitle });
    expect(byId).toHaveBeenCalledWith("1706.03762");
    expect(byTitle).not.toHaveBeenCalled();
    expect(meta).toEqual(META);
  });

  it("arXiv ID가 없으면 제목 매치로 폴백한다", async () => {
    const byId = vi.fn();
    const byTitle = vi.fn(async () => META);
    const meta = await resolveMetadata("Attention Is All You Need\nVaswani et al.", { byId, byTitle });
    expect(byTitle).toHaveBeenCalledWith("Attention Is All You Need");
    expect(meta).toEqual(META);
  });

  it("ID 조회 실패 시 제목 매치를 시도한다", async () => {
    const byId = vi.fn(async () => null);
    const byTitle = vi.fn(async () => META);
    const meta = await resolveMetadata("Attention Is All You Need\narXiv:9999.99999", { byId, byTitle });
    expect(meta).toEqual(META);
  });

  it("둘 다 실패하면 null (needs_review 대상)", async () => {
    const byId = vi.fn(async () => null);
    const byTitle = vi.fn(async () => null);
    expect(await resolveMetadata("gibberish", { byId, byTitle })).toBeNull();
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npm test`
Expected: FAIL — `Cannot find module '@/ingest/resolve'`

- [ ] **Step 3: 구현**

`src/ingest/resolve.ts`:

```ts
import { findArxivId, guessTitle } from "./firstpage";
import { s2ByArxivId, s2MatchByTitle, type PaperMeta } from "./semantic-scholar";

type Deps = {
  byId: (arxivId: string) => Promise<PaperMeta | null>;
  byTitle: (title: string) => Promise<PaperMeta | null>;
};

const defaultDeps: Deps = { byId: s2ByArxivId, byTitle: s2MatchByTitle };

export async function resolveMetadata(firstPageText: string, deps: Deps = defaultDeps): Promise<PaperMeta | null> {
  const arxivId = findArxivId(firstPageText);
  if (arxivId) {
    const meta = await deps.byId(arxivId);
    if (meta) return meta;
  }
  const title = guessTitle(firstPageText);
  if (title) {
    const meta = await deps.byTitle(title);
    if (meta) return meta;
  }
  return null;
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npm test`
Expected: 전부 PASS

- [ ] **Step 5: Commit**

```powershell
git add -A
git commit -m "feat: metadata resolution with arxiv-id priority and title fallback"
```

---

### Task 6: 잡 큐 + 파이프라인 스텝 + 워커

**Files:**
- Create: `src/ingest/steps.ts`, `src/ingest/queue.ts`, `src/instrumentation.ts`
- Test: `tests/ingest/queue.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/ingest/queue.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs, paperAuthors, authors } from "@/db/schema";
import { runNextJob, type StepRegistry } from "@/ingest/queue";
import { makeSteps } from "@/ingest/steps";
import { eq } from "drizzle-orm";
import type { PaperMeta } from "@/ingest/semantic-scholar";

const META: PaperMeta = {
  s2Id: "abc",
  title: "Attention Is All You Need",
  abstract: "abs",
  venue: "NeurIPS",
  publicationDate: "2017-06-12",
  arxivId: "1706.03762",
  authors: [{ name: "Ashish Vaswani", affiliation: "Google Brain" }],
};

describe("runNextJob", () => {
  it("pending 잡이 없으면 false", async () => {
    const db = await createTestDb();
    expect(await runNextJob(db, {} as StepRegistry)).toBe(false);
  });

  it("스텝 성공 시 잡을 done으로 만든다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "extract" });
    const registry: StepRegistry = { extract: vi.fn(async () => {}), metadata: vi.fn(async () => {}) };
    expect(await runNextJob(db, registry)).toBe(true);
    const [job] = await db.select().from(ingestJobs);
    expect(job.status).toBe("done");
    expect(registry.extract).toHaveBeenCalledWith(db, paper.id);
  });

  it("스텝 실패 시 pending으로 되돌리고, 3회 실패하면 failed + 논문도 failed", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "extract" });
    const registry: StepRegistry = {
      extract: vi.fn(async () => { throw new Error("boom"); }),
      metadata: vi.fn(async () => {}),
    };
    await runNextJob(db, registry);
    let [job] = await db.select().from(ingestJobs);
    expect(job.status).toBe("pending");
    expect(job.attempts).toBe(1);
    await runNextJob(db, registry);
    await runNextJob(db, registry);
    [job] = await db.select().from(ingestJobs);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("boom");
    const [p] = await db.select().from(papers);
    expect(p.status).toBe("failed");
  });
});

describe("metadata step", () => {
  it("resolve 성공 시 논문을 ready로 만들고 저자를 저장한다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ firstPage: "whatever" }).returning();
    const steps = makeSteps({ resolve: vi.fn(async () => META), extractPdf: vi.fn() });
    await steps.metadata(db, paper.id);
    const [p] = await db.select().from(papers);
    expect(p.status).toBe("ready");
    expect(p.title).toBe("Attention Is All You Need");
    expect(p.venue).toBe("NeurIPS");
    const pa = await db.select().from(paperAuthors).where(eq(paperAuthors.paperId, paper.id));
    expect(pa).toHaveLength(1);
    expect(pa[0].affiliation).toBe("Google Brain");
    const [a] = await db.select().from(authors);
    expect(a.name).toBe("Ashish Vaswani");
  });

  it("resolve 실패 시 needs_review", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ firstPage: "x" }).returning();
    const steps = makeSteps({ resolve: vi.fn(async () => null), extractPdf: vi.fn() });
    await steps.metadata(db, paper.id);
    const [p] = await db.select().from(papers);
    expect(p.status).toBe("needs_review");
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npm test`
Expected: FAIL — queue/steps 모듈 없음

- [ ] **Step 3: 스텝 구현**

`src/ingest/steps.ts`:

```ts
import fs from "node:fs/promises";
import { eq } from "drizzle-orm";
import { papers, authors, paperAuthors, ingestJobs } from "@/db/schema";
import type { Db } from "@/db/client";
import { extractPdfText } from "./extract";
import { resolveMetadata } from "./resolve";
import type { PaperMeta } from "./semantic-scholar";

type StepDeps = {
  extractPdf: typeof extractPdfText;
  resolve: (firstPage: string) => Promise<PaperMeta | null>;
};

export function makeSteps(deps: StepDeps = { extractPdf: extractPdfText, resolve: resolveMetadata }) {
  return {
    async extract(db: Db, paperId: string) {
      const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
      if (!paper?.pdfPath) throw new Error(`paper ${paperId} has no pdfPath`);
      const buf = await fs.readFile(paper.pdfPath);
      const { firstPage, fullText } = await deps.extractPdf(new Uint8Array(buf));
      await db.update(papers).set({ firstPage, fullText }).where(eq(papers.id, paperId));
      // 반드시 이 스텝의 마지막 문장이어야 한다 — 뒤에 문장이 생기면 재시도 시 metadata 잡이 중복 생성된다
      await db.insert(ingestJobs).values({ paperId, step: "metadata" });
    },

    async metadata(db: Db, paperId: string) {
      const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
      if (!paper) throw new Error(`paper ${paperId} not found`);
      const meta = await deps.resolve(paper.firstPage ?? "");
      if (!meta) {
        await db.update(papers).set({ status: "needs_review" }).where(eq(papers.id, paperId));
        return;
      }
      await db
        .update(papers)
        .set({
          status: "ready",
          title: meta.title,
          abstract: meta.abstract,
          venue: meta.venue,
          publicationDate: meta.publicationDate,
          arxivId: meta.arxivId,
          s2Id: meta.s2Id,
        })
        .where(eq(papers.id, paperId));
      for (const [i, a] of meta.authors.entries()) {
        const [author] = await db
          .insert(authors)
          .values({ name: a.name })
          .onConflictDoUpdate({ target: authors.name, set: { name: a.name } })
          .returning();
        await db
          .insert(paperAuthors)
          .values({
            paperId,
            authorId: author.id,
            position: i,
            affiliation: a.affiliation,
          })
          .onConflictDoNothing();
      }
    },
  };
}

export const steps = makeSteps();
```

- [ ] **Step 4: 큐 러너 구현**

`src/ingest/queue.ts`:

```ts
import { eq, asc } from "drizzle-orm";
import { ingestJobs, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { steps } from "./steps";

export type StepRegistry = Record<"extract" | "metadata", (db: Db, paperId: string) => Promise<void>>;

const MAX_ATTEMPTS = 3;

export async function resetStaleJobs(db: Db): Promise<void> {
  // 단일 프로세스 앱: 기동 시점에 running인 잡은 전부 크래시 잔재다
  await db.update(ingestJobs).set({ status: "pending" }).where(eq(ingestJobs.status, "running"));
}

export async function runNextJob(db: Db, registry: StepRegistry = steps): Promise<boolean> {
  const [job] = await db
    .select()
    .from(ingestJobs)
    .where(eq(ingestJobs.status, "pending"))
    .orderBy(asc(ingestJobs.createdAt))
    .limit(1);
  if (!job) return false;

  const attempts = job.attempts + 1;
  await db.update(ingestJobs).set({ status: "running", attempts }).where(eq(ingestJobs.id, job.id));
  try {
    await registry[job.step](db, job.paperId);
    await db.update(ingestJobs).set({ status: "done" }).where(eq(ingestJobs.id, job.id));
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    if (attempts >= MAX_ATTEMPTS) {
      await db.update(ingestJobs).set({ status: "failed", error }).where(eq(ingestJobs.id, job.id));
      await db.update(papers).set({ status: "failed" }).where(eq(papers.id, job.paperId));
    } else {
      await db.update(ingestJobs).set({ status: "pending", error }).where(eq(ingestJobs.id, job.id));
    }
  }
  return true;
}
```

`src/instrumentation.ts`:

```ts
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { db } = await import("@/db/client");
    const { runNextJob, resetStaleJobs } = await import("@/ingest/queue");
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

- [ ] **Step 5: 테스트 통과 확인**

Run: `npm test`
Expected: 전부 PASS

- [ ] **Step 6: Commit**

```powershell
git add -A
git commit -m "feat: db-backed job queue, pipeline steps, background worker"
```

---

### Task 7: 업로드 서비스 + API 라우트

**Files:**
- Create: `src/ingest/upload.ts`, `src/app/api/papers/route.ts`
- Test: `tests/ingest/upload.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/ingest/upload.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createTestDb } from "../helpers/db";
import { createPaperFromUpload } from "@/ingest/upload";
import { papers, ingestJobs } from "@/db/schema";

describe("createPaperFromUpload", () => {
  it("PDF를 저장하고 paper + extract 잡을 만든다", async () => {
    const db = await createTestDb();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-"));
    const data = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    const id = await createPaperFromUpload(db, data, dir);
    const [paper] = await db.select().from(papers);
    expect(paper.id).toBe(id);
    expect(paper.status).toBe("processing");
    expect(fs.existsSync(paper.pdfPath!)).toBe(true);
    const [job] = await db.select().from(ingestJobs);
    expect(job.step).toBe("extract");
    expect(job.status).toBe("pending");
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npm test`
Expected: FAIL — `Cannot find module '@/ingest/upload'`

- [ ] **Step 3: 구현**

`src/ingest/upload.ts`:

```ts
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { papers, ingestJobs } from "@/db/schema";
import type { Db } from "@/db/client";

export async function createPaperFromUpload(db: Db, data: Uint8Array, storageDir: string): Promise<string> {
  const id = randomUUID();
  await fs.mkdir(storageDir, { recursive: true });
  const pdfPath = path.join(storageDir, `${id}.pdf`);
  await fs.writeFile(pdfPath, data);
  await db.insert(papers).values({ id, pdfPath });
  await db.insert(ingestJobs).values({ paperId: id, step: "extract" });
  return id;
}
```

`src/app/api/papers/route.ts`:

```ts
import path from "node:path";
import { db } from "@/db/client";
import { createPaperFromUpload } from "@/ingest/upload";

export async function POST(req: Request) {
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".pdf")) {
    return Response.json({ error: "PDF 파일이 필요합니다" }, { status: 400 });
  }
  const data = new Uint8Array(await file.arrayBuffer());
  const storageDir = process.env.STORAGE_DIR ?? path.join(process.cwd(), "storage", "pdfs");
  const id = await createPaperFromUpload(db, data, storageDir);
  return Response.json({ id }, { status: 201 });
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npm test`
Expected: 전부 PASS

- [ ] **Step 5: Commit**

```powershell
git add -A
git commit -m "feat: upload service and papers api route"
```

---

### Task 8: 라이브러리 UI + 업로드 폼 + E2E 수동 검증

**Files:**
- Modify: `src/app/page.tsx`
- Create: `src/app/upload-form.tsx`

- [ ] **Step 1: 업로드 폼 (클라이언트 컴포넌트)**

`src/app/upload-form.tsx`:

```tsx
"use client";

import { useRef, useState, useEffect } from "react";
import { useRouter } from "next/navigation";

export default function UploadForm() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(t);
  }, [router]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const file = inputRef.current?.files?.[0];
    if (!file) return;
    setBusy(true);
    setError(null);
    const form = new FormData();
    form.append("file", file);
    try {
      const res = await fetch("/api/papers", { method: "POST", body: form });
      if (!res.ok) {
        let msg = "업로드 실패";
        try {
          msg = (await res.json()).error ?? msg;
        } catch {
          // 500 등 JSON이 아닌 에러 응답 대응
        }
        setError(msg);
      }
    } catch {
      setError("네트워크 오류 — 서버에 연결할 수 없습니다");
    } finally {
      if (inputRef.current) inputRef.current.value = "";
      setBusy(false);
      router.refresh();
    }
  }

  return (
    <form onSubmit={onSubmit} style={{ marginBottom: "1.5rem" }}>
      <input ref={inputRef} type="file" accept="application/pdf" />
      <button type="submit" disabled={busy}>
        {busy ? "업로드 중…" : "PDF 업로드"}
      </button>
      {error && <p style={{ color: "crimson" }}>{error}</p>}
    </form>
  );
}
```

- [ ] **Step 2: 라이브러리 페이지**

`src/app/page.tsx` 전체 교체:

```tsx
import { desc, eq, asc } from "drizzle-orm";
import { db } from "@/db/client";
import { papers, paperAuthors, authors } from "@/db/schema";
import UploadForm from "./upload-form";

export const dynamic = "force-dynamic";

const STATUS_LABEL: Record<string, string> = {
  processing: "처리 중…",
  needs_review: "메타데이터 확인 필요",
  ready: "완료",
  failed: "실패",
};

export default async function Home() {
  const rows = await db.select().from(papers).orderBy(desc(papers.createdAt));
  const authorRows = await db
    .select({ paperId: paperAuthors.paperId, name: authors.name, affiliation: paperAuthors.affiliation })
    .from(paperAuthors)
    .innerJoin(authors, eq(paperAuthors.authorId, authors.id))
    .orderBy(asc(paperAuthors.position));

  return (
    <main>
      <h1>Paper Wiki</h1>
      <UploadForm />
      {rows.length === 0 && <p>아직 논문이 없습니다. PDF를 업로드해 보세요.</p>}
      {rows.map((p) => {
        const pAuthors = authorRows.filter((a) => a.paperId === p.id);
        const affiliations = [...new Set(pAuthors.map((a) => a.affiliation).filter(Boolean))];
        return (
          <article key={p.id} style={{ border: "1px solid #ddd", borderRadius: 8, padding: "1rem", marginBottom: "0.75rem" }}>
            <strong>{p.title ?? "(제목 인식 중)"}</strong>
            <div style={{ fontSize: 14, color: "#555" }}>
              {pAuthors.map((a) => a.name).join(", ")}
            </div>
            <div style={{ fontSize: 13, color: "#777" }}>
              {[p.venue, p.publicationDate, ...affiliations].filter(Boolean).join(" · ")}
            </div>
            <div style={{ fontSize: 12, marginTop: 4 }}>{STATUS_LABEL[p.status]}</div>
          </article>
        );
      })}
    </main>
  );
}
```

- [ ] **Step 3: 전체 테스트 및 빌드**

Run: `npm test`
Expected: 전부 PASS

Run: `npm run build`
Expected: 빌드 성공

- [ ] **Step 4: E2E 수동 검증**

1. `docker compose up -d` (이미 실행 중이면 생략)
2. `npm run dev`
3. 브라우저에서 `http://localhost:3000` 접속
4. 실제 arXiv 논문 PDF (예: https://arxiv.org/pdf/1706.03762 저장본) 업로드
5. Expected: 카드가 "처리 중…"으로 나타나고, 수 초 내 자동 새로고침으로 제목
   "Attention Is All You Need", 저자, "2017-06-12", venue가 채워지고 상태 "완료"
6. 텍스트가 아닌 파일(예: .txt)을 올리면 "PDF 파일이 필요합니다" 에러 표시

- [ ] **Step 5: Commit**

```powershell
git add -A
git commit -m "feat: library page with upload form and live status"
```

---

## Self-Review 결과

- 스펙 커버리지: 이 플랜은 스펙 2장 목표 1(업로드+메타데이터)과 화면 1(라이브러리)의 기반만 다룬다. 나머지는 ROADMAP.md의 플랜 2~5에 배정 — 의도된 분할.
- organizations 테이블은 플랜 3으로 연기 (Task 2에 명시).
- 타입 일관성: `PaperMeta`(Task 4 정의)를 Task 5·6이 동일하게 사용. `Db` 타입(Task 2)을 Task 6·7이 사용. `StepRegistry`의 스텝 이름은 스키마 enum(`extract`,`metadata`)과 일치.
