# Plan 2: 논문 뷰어 + 하이라이트 + AI 질문 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 논문 카드를 클릭하면 열리는 PDF 뷰어 페이지 — 하이라이트/코멘트 저장·복원, 하이라이트 기반 AI 질문(Claude ↔ Ollama env 전환).

**Architecture:** PDF는 `/api/papers/[id]/pdf` 스트리밍 라우트로만 서빙(절대경로 비노출). 하이라이트는 react-pdf-highlighter의 ScaledPosition을 jsonb로 저장. AI 질문은 `src/llm/` 프로바이더 추상화(`complete()` 인터페이스 + claude/ollama 어댑터)를 거치며, 이 레이어는 플랜 3의 위키 생성이 재사용한다. extract 스텝이 페이지별 텍스트(`papers.pages` jsonb)를 저장해 하이라이트 페이지 문맥을 프롬프트에 넣는다.

**Tech Stack:** react-pdf-highlighter 8.0.0-rc.0 (pdfjs-dist 4.4.168 내장, peer react>=18 → React 19 OK), Ollama HTTP API (`localhost:11434`), Claude Messages API (raw fetch, SDK 미사용), 기존 스택(Next.js 16, Drizzle, PGlite 테스트).

**전제 (플랜 1 완료 상태):** `papers/authors/paper_authors/ingest_jobs` 테이블, `Db` 드라이버 중립 타입, PGlite 테스트 헬퍼(`tests/helpers/db.ts`), 잡 큐 + extract/metadata 스텝, 업로드 API, 라이브러리 페이지. 테스트 28개 통과.

**로드맵 설계 입력 반영표:**
1. PDF 서빙 라우트 → Task 3
2. fullText 페이지 구조 → Task 1(스키마) + Task 2(extract)
3. 뷰어 페이지 캐싱 별도 결정 → Task 7 (force-dynamic, 하이라이트 신선도 때문 — 코드 주석 명기)
4. pdf.js 이중화 → 서버 unpdf 유지, 클라이언트는 react-pdf-highlighter 내장 pdfjs-dist만 사용. **pdfjs-dist를 package.json에 직접 추가하지 말 것** (버전 이중화 방지)
5. STORAGE_DIR — 변경 없음 (Task 8 E2E에서 .env.local 확인만)
6. LLM 프로바이더 추상화 → Task 4 (env: `LLM_PROVIDER_QA` 기본 claude, `OLLAMA_MODEL` 기본 qwen3.5:9b, `CLAUDE_MODEL` 기본 claude-sonnet-4-6)

**주의:** 외부 네트워크(Ollama/Claude/실제 PDF)를 치는 테스트는 금지. 모든 테스트는 PGlite + fetch stub. 실 연동은 Task 8 E2E에서.

---

### Task 1: 스키마 — papers.pages + highlights 테이블

**Files:**
- Modify: `src/db/schema.ts`
- Create: `drizzle/0001_*.sql` (자동 생성)
- Test: `tests/db/schema.test.ts` (추가)

- [ ] **Step 1: 실패하는 테스트 추가** — `tests/db/schema.test.ts`의 기존 describe 아래에 추가:

```ts
describe("plan 2 schema", () => {
  it("papers.pages에 페이지 배열을 저장/복원한다", async () => {
    const db = await createTestDb();
    const [row] = await db.insert(papers).values({ pages: ["p1 text", "p2 text"] }).returning();
    expect(row.pages).toEqual(["p1 text", "p2 text"]);
  });

  it("highlights가 paper에 속하고 코멘트는 선택이다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    const [h] = await db
      .insert(highlights)
      .values({ paperId: paper.id, page: 3, position: { rects: [] }, selectedText: "attention is all you need" })
      .returning();
    expect(h.comment).toBeNull();
    expect(h.page).toBe(3);
  });

  it("paper 삭제 시 highlights도 cascade 삭제된다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    await db.insert(highlights).values({ paperId: paper.id, page: 1, position: {}, selectedText: "x" });
    await db.delete(papers).where(eq(papers.id, paper.id));
    expect(await db.select().from(highlights)).toHaveLength(0);
  });
});
```

파일 상단 import에 `highlights`와 `eq` 추가:

```ts
import { papers, ingestJobs, highlights } from "@/db/schema";
import { eq } from "drizzle-orm";
```

- [ ] **Step 2: 실패 확인** — Run: `npm test` / Expected: FAIL (`highlights` export 없음)

- [ ] **Step 3: 스키마 구현** — `src/db/schema.ts`:

import 줄을 다음으로 교체:

```ts
import { pgTable, text, timestamp, integer, uuid, jsonb, primaryKey } from "drizzle-orm/pg-core";
```

`papers`의 `fullText` 줄 아래에 추가:

```ts
  pages: jsonb("pages").$type<string[]>(),
```

파일 끝에 추가:

```ts
export const highlights = pgTable("highlights", {
  id: uuid("id").primaryKey().defaultRandom(),
  paperId: uuid("paper_id")
    .notNull()
    .references(() => papers.id, { onDelete: "cascade" }),
  page: integer("page").notNull(),
  // react-pdf-highlighter의 ScaledPosition 원본 그대로 (복원에 필요한 전부)
  position: jsonb("position").$type<Record<string, unknown>>().notNull(),
  selectedText: text("selected_text").notNull(),
  comment: text("comment"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});
```

- [ ] **Step 4: 마이그레이션 생성** — Run (PowerShell):

```powershell
$env:DATABASE_URL = "postgres://paperwiki:paperwiki@localhost:5432/paperwiki"; npm run db:generate
```

Expected: `drizzle/0001_*.sql` 생성 (기존 0000은 절대 수정/삭제 금지 — 이미 실 DB에 적용됨). 생성된 SQL에 `ALTER TABLE "papers" ADD COLUMN "pages" jsonb`와 `CREATE TABLE "highlights"`(cascade FK 포함)가 있는지 눈으로 확인.

- [ ] **Step 5: 테스트 통과 확인** — Run: `npm test` / Expected: 31 passed (28 + 3). PGlite 헬퍼는 drizzle/*.sql을 정렬 순회하므로 0001이 자동 반영됨.

- [ ] **Step 6: tsc + 커밋**

```powershell
npx tsc --noEmit
git add -A
git commit -m "feat: papers.pages column and highlights table"
```

---

### Task 2: extract 스텝이 페이지별 텍스트 저장

**Files:**
- Modify: `src/ingest/extract.ts`, `src/ingest/steps.ts`
- Modify(테스트 갱신): `tests/ingest/queue.test.ts`
- Test: `tests/ingest/extract-pages.test.ts` (신규)

- [ ] **Step 1: 실패하는 테스트** — `tests/ingest/extract-pages.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { makeSteps } from "@/ingest/steps";

describe("extract 스텝의 페이지 저장", () => {
  it("pages 배열과 fullText를 함께 저장한다", async () => {
    const db = await createTestDb();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-"));
    const pdfPath = path.join(dir, "a.pdf");
    fs.writeFileSync(pdfPath, new Uint8Array([0x25, 0x50, 0x44, 0x46]));
    const [paper] = await db.insert(papers).values({ pdfPath }).returning();
    const steps = makeSteps({
      extractPdf: vi.fn(async () => ({ firstPage: "P1", fullText: "P1\n\nP2", pages: ["P1", "P2"] })),
      resolve: vi.fn(),
    });
    await steps.extract(db, paper.id);
    const [p] = await db.select().from(papers);
    expect(p.pages).toEqual(["P1", "P2"]);
    expect(p.fullText).toBe("P1\n\nP2");
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npm test` / Expected: FAIL — `extractPdf` mock 타입 에러(tsc) 또는 `p.pages`가 null.

- [ ] **Step 3: 구현** — `src/ingest/extract.ts` 전체를 다음으로 교체:

```ts
import { extractText, getDocumentProxy } from "unpdf";

export async function extractPdfText(
  data: Uint8Array,
): Promise<{ firstPage: string; fullText: string; pages: string[] }> {
  const pdf = await getDocumentProxy(data);
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = text as string[];
  return { firstPage: pages[0] ?? "", fullText: pages.join("\n\n"), pages };
}
```

`src/ingest/steps.ts`의 extract 내부 두 줄을 다음으로 교체:

```ts
      const { firstPage, fullText, pages } = await deps.extractPdf(new Uint8Array(buf));
      await db.update(papers).set({ firstPage, fullText, pages }).where(eq(papers.id, paperId));
```

- [ ] **Step 4: 기존 테스트 mock 갱신** — `tests/ingest/queue.test.ts`에서 `extractPdf: vi.fn()`을 쓰는 "extract는 metadata 잡을 정확히 1개 enqueue한다" 테스트의 mock을 다음으로 교체 (반환 타입에 pages 추가):

```ts
      extractPdf: vi.fn(async () => ({ firstPage: "x", fullText: "y", pages: ["y"] })),
```

(`makeSteps({ resolve: ..., extractPdf: vi.fn() })` 형태로 값을 반환하지 않는 mock은 그대로 둔다 — 호출되지 않으므로.)

- [ ] **Step 5: 통과 확인** — Run: `npm test` → 32 passed. `npx tsc --noEmit` → clean.

- [ ] **Step 6: 커밋**

```powershell
git add -A
git commit -m "feat: extract step stores per-page text"
```

---

### Task 3: PDF 스트리밍 라우트

**Files:**
- Create: `src/papers/pdf-file.ts`, `src/app/api/papers/[id]/pdf/route.ts`
- Test: `tests/papers/pdf-file.test.ts`

- [ ] **Step 1: 실패하는 테스트** — `tests/papers/pdf-file.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { getPdfPath } from "@/papers/pdf-file";

describe("getPdfPath", () => {
  it("paper의 pdfPath를 돌려준다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ pdfPath: "C:\\tmp\\x.pdf" }).returning();
    expect(await getPdfPath(db, paper.id)).toBe("C:\\tmp\\x.pdf");
  });

  it("paper가 없으면 null", async () => {
    const db = await createTestDb();
    expect(await getPdfPath(db, randomUUID())).toBeNull();
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npm test` / Expected: FAIL (module not found)

- [ ] **Step 3: 구현** — `src/papers/pdf-file.ts`:

```ts
import { eq } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";

export async function getPdfPath(db: Db, paperId: string): Promise<string | null> {
  const [paper] = await db
    .select({ pdfPath: papers.pdfPath })
    .from(papers)
    .where(eq(papers.id, paperId));
  return paper?.pdfPath ?? null;
}
```

`src/app/api/papers/[id]/pdf/route.ts` (Next 16: params는 Promise):

```ts
import fs from "node:fs/promises";
import { db } from "@/db/client";
import { getPdfPath } from "@/papers/pdf-file";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  // 잘못된 uuid는 DB 에러 → null 취급
  const pdfPath = await getPdfPath(db, id).catch(() => null);
  if (!pdfPath) return new Response("not found", { status: 404 });
  let buf: Buffer;
  try {
    buf = await fs.readFile(pdfPath);
  } catch {
    return new Response("pdf file missing", { status: 404 });
  }
  return new Response(new Uint8Array(buf), {
    headers: {
      "content-type": "application/pdf",
      "cache-control": "private, max-age=3600",
    },
  });
}
```

- [ ] **Step 4: 통과 확인** — `npm test` → 34 passed. `npx tsc --noEmit` clean. `npm run build` 성공 + 라우트 테이블에 `ƒ /api/papers/[id]/pdf`.

- [ ] **Step 5: 커밋**

```powershell
git add -A
git commit -m "feat: pdf streaming route"
```

---

### Task 4: LLM 프로바이더 레이어 (claude | ollama)

**Files:**
- Create: `src/llm/types.ts`, `src/llm/ollama.ts`, `src/llm/claude.ts`, `src/llm/index.ts`
- Test: `tests/llm/providers.test.ts`

- [ ] **Step 1: 실패하는 테스트** — `tests/llm/providers.test.ts`:

```ts
import { describe, it, expect, vi, afterEach } from "vitest";
import { ollamaProvider } from "@/llm/ollama";
import { claudeProvider } from "@/llm/claude";
import { getProvider } from "@/llm";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("ollamaProvider", () => {
  it("generate API를 think=false, stream=false로 호출하고 응답을 매핑한다", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ response: "답변" })));
    vi.stubGlobal("fetch", fetchMock);
    const result = await ollamaProvider("test-model")({ prompt: "질문", maxTokens: 100 });
    expect(result).toEqual({ text: "답변", provider: "ollama", model: "test-model" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/api/generate");
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ model: "test-model", prompt: "질문", stream: false, think: false });
    expect(body.options).toEqual({ num_predict: 100 });
  });

  it("비정상 응답이면 throw", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("busy", { status: 500 })));
    await expect(ollamaProvider("m")({ prompt: "q" })).rejects.toThrow(/ollama 500/);
  });
});

describe("claudeProvider", () => {
  it("Messages API를 호출하고 text 블록을 이어붙인다", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ content: [{ type: "text", text: "안" }, { type: "text", text: "녕" }] })),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await claudeProvider("claude-test")({ prompt: "q", system: "s" });
    expect(result.text).toBe("안녕");
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://api.anthropic.com/v1/messages");
    expect(init.headers["x-api-key"]).toBe("sk-test");
    const body = JSON.parse(init.body);
    expect(body.system).toBe("s");
    expect(body.messages).toEqual([{ role: "user", content: "q" }]);
  });

  it("API 키가 없으면 throw", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    await expect(claudeProvider("m")({ prompt: "q" })).rejects.toThrow(/ANTHROPIC_API_KEY/);
  });
});

describe("getProvider", () => {
  it("LLM_PROVIDER_QA=ollama면 ollama 프로바이더를 쓴다", async () => {
    vi.stubEnv("LLM_PROVIDER_QA", "ollama");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ response: "ok" })));
    vi.stubGlobal("fetch", fetchMock);
    const result = await getProvider("qa")({ prompt: "q" });
    expect(result.provider).toBe("ollama");
  });

  it("알 수 없는 프로바이더면 throw", () => {
    vi.stubEnv("LLM_PROVIDER_QA", "gpt");
    expect(() => getProvider("qa")).toThrow(/알 수 없는/);
  });
});
```

- [ ] **Step 2: 실패 확인** — `npm test` → FAIL (module not found)

- [ ] **Step 3: 구현** — `src/llm/types.ts`:

```ts
export type CompleteRequest = { system?: string; prompt: string; maxTokens?: number };
export type CompleteResult = { text: string; provider: string; model: string };
export type LlmProvider = (req: CompleteRequest) => Promise<CompleteResult>;
```

`src/llm/ollama.ts`:

```ts
import type { LlmProvider } from "./types";

export function ollamaProvider(model?: string): LlmProvider {
  const resolvedModel = model ?? process.env.OLLAMA_MODEL ?? "qwen3.5:9b";
  const base = process.env.OLLAMA_BASE_URL ?? "http://localhost:11434";
  return async ({ system, prompt, maxTokens }) => {
    const res = await fetch(`${base}/api/generate`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: resolvedModel,
        system,
        prompt,
        stream: false,
        think: false,
        options: maxTokens ? { num_predict: maxTokens } : undefined,
      }),
    });
    if (!res.ok) throw new Error(`ollama ${res.status}: ${await res.text()}`);
    const json = await res.json();
    return { text: json.response, provider: "ollama", model: resolvedModel };
  };
}
```

`src/llm/claude.ts`:

```ts
import type { LlmProvider } from "./types";

export function claudeProvider(model?: string): LlmProvider {
  const resolvedModel = model ?? process.env.CLAUDE_MODEL ?? "claude-sonnet-4-6";
  return async ({ system, prompt, maxTokens }) => {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY가 설정되지 않았습니다 (또는 LLM_PROVIDER_QA=ollama로 전환)");
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: resolvedModel,
        max_tokens: maxTokens ?? 1024,
        system,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (!res.ok) throw new Error(`claude ${res.status}: ${await res.text()}`);
    const json = await res.json();
    const text = (json.content ?? [])
      .filter((b: any) => b.type === "text")
      .map((b: any) => b.text)
      .join("");
    return { text, provider: "claude", model: resolvedModel };
  };
}
```

`src/llm/index.ts`:

```ts
import { claudeProvider } from "./claude";
import { ollamaProvider } from "./ollama";
import type { LlmProvider } from "./types";

export type LlmTask = "qa" | "wiki";

export function getProvider(task: LlmTask): LlmProvider {
  const envKey = task === "qa" ? process.env.LLM_PROVIDER_QA : process.env.LLM_PROVIDER_WIKI;
  const name = envKey ?? "claude";
  if (name === "ollama") return ollamaProvider();
  if (name === "claude") return claudeProvider();
  throw new Error(`알 수 없는 LLM 프로바이더: ${name} (claude | ollama)`);
}

export type { CompleteRequest, CompleteResult, LlmProvider } from "./types";
```

- [ ] **Step 4: 통과 확인** — `npm test` → 40 passed. `npx tsc --noEmit` clean.

- [ ] **Step 5: 커밋**

```powershell
git add -A
git commit -m "feat: llm provider layer with claude and ollama adapters"
```

---

### Task 5: AI 질문 서비스 + ask 라우트

**Files:**
- Create: `src/qa/ask-about-paper.ts`, `src/app/api/papers/[id]/ask/route.ts`
- Test: `tests/qa/ask-about-paper.test.ts`

- [ ] **Step 1: 실패하는 테스트** — `tests/qa/ask-about-paper.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { buildAskPrompt, askAboutPaper } from "@/qa/ask-about-paper";

describe("buildAskPrompt", () => {
  it("제목, 문맥, 하이라이트(페이지), 질문을 포함한다", () => {
    const prompt = buildAskPrompt({
      title: "T", contextText: "본문", highlightText: "강조", page: 3, question: "왜?",
    });
    expect(prompt).toContain('논문 "T"');
    expect(prompt).toContain("본문");
    expect(prompt).toContain("(p.3)");
    expect(prompt).toContain('"강조"');
    expect(prompt).toContain("질문: 왜?");
  });

  it("문맥이 60000자를 넘으면 자르고 표식을 남긴다", () => {
    const prompt = buildAskPrompt({
      title: null, contextText: "a".repeat(70000), highlightText: "h", page: null, question: "q",
    });
    expect(prompt.length).toBeLessThan(62000);
    expect(prompt).toContain("[... 이하 생략 ...]");
  });
});

describe("askAboutPaper", () => {
  it("pages가 있으면 [p.N] 표식 문맥으로 프롬프트를 만든다", async () => {
    const db = await createTestDb();
    const [paper] = await db
      .insert(papers)
      .values({ title: "T", pages: ["one", "two"], fullText: "one\n\ntwo" })
      .returning();
    const provider = vi.fn(async () => ({ text: "답", provider: "ollama", model: "m" }));
    const result = await askAboutPaper(
      db,
      { paperId: paper.id, highlightText: "h", page: 2, question: "q" },
      provider,
    );
    expect(result.text).toBe("답");
    const prompt = provider.mock.calls[0][0].prompt;
    expect(prompt).toContain("[p.1]\none");
    expect(prompt).toContain("[p.2]\ntwo");
  });

  it("pages가 없으면 fullText로 폴백한다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ fullText: "legacy text" }).returning();
    const provider = vi.fn(async () => ({ text: "답", provider: "ollama", model: "m" }));
    await askAboutPaper(db, { paperId: paper.id, highlightText: "h", page: null, question: "q" }, provider);
    expect(provider.mock.calls[0][0].prompt).toContain("legacy text");
  });

  it("paper가 없으면 throw", async () => {
    const db = await createTestDb();
    const provider = vi.fn();
    await expect(
      askAboutPaper(db, { paperId: randomUUID(), highlightText: "h", page: null, question: "q" }, provider),
    ).rejects.toThrow(/not found/);
  });
});
```

- [ ] **Step 2: 실패 확인** — `npm test` → FAIL (module not found)

- [ ] **Step 3: 구현** — `src/qa/ask-about-paper.ts`:

```ts
import { eq } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { getProvider } from "@/llm";
import type { CompleteResult, LlmProvider } from "@/llm/types";

const MAX_CONTEXT_CHARS = 60_000;

export function buildAskPrompt(input: {
  title: string | null;
  contextText: string;
  highlightText: string;
  page: number | null;
  question: string;
}): string {
  const ctx =
    input.contextText.length > MAX_CONTEXT_CHARS
      ? `${input.contextText.slice(0, MAX_CONTEXT_CHARS)}\n\n[... 이하 생략 ...]`
      : input.contextText;
  const where = input.page ? ` (p.${input.page})` : "";
  return [
    `다음은 논문 "${input.title ?? "제목 미상"}"의 본문이다:`,
    "",
    ctx,
    "",
    "---",
    `독자가 하이라이트한 문구${where}: "${input.highlightText}"`,
    "",
    `질문: ${input.question}`,
    "",
    "논문 내용에 근거해서 한국어로 답하라. 논문에 없는 내용이면 없다고 답하라.",
  ].join("\n");
}

export async function askAboutPaper(
  db: Db,
  input: { paperId: string; highlightText: string; page: number | null; question: string },
  provider: LlmProvider = getProvider("qa"),
): Promise<CompleteResult> {
  const [paper] = await db.select().from(papers).where(eq(papers.id, input.paperId));
  if (!paper) throw new Error(`paper ${input.paperId} not found`);
  // some(p => p.trim()): 스캔본 PDF는 pages가 ["","",...]로 오므로 length 체크만으로는 부족
  const contextText = paper.pages?.some((p) => p.trim())
    ? paper.pages.map((p, i) => `[p.${i + 1}]\n${p}`).join("\n\n")
    : (paper.fullText ?? "");
  const prompt = buildAskPrompt({
    title: paper.title,
    contextText,
    highlightText: input.highlightText,
    page: input.page,
    question: input.question,
  });
  return provider({ prompt, maxTokens: 1024 });
}
```

`src/app/api/papers/[id]/ask/route.ts`:

```ts
import { db } from "@/db/client";
import { askAboutPaper } from "@/qa/ask-about-paper";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let body: { question?: unknown; highlightText?: unknown; page?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "잘못된 요청 본문" }, { status: 400 });
  }
  if (typeof body.question !== "string" || !body.question.trim() || typeof body.highlightText !== "string") {
    return Response.json({ error: "question과 highlightText가 필요합니다" }, { status: 400 });
  }
  const page = typeof body.page === "number" ? body.page : null;
  const started = Date.now();
  try {
    const result = await askAboutPaper(db, {
      paperId: id,
      highlightText: body.highlightText,
      page,
      question: body.question,
    });
    return Response.json({ answer: result.text, provider: result.provider, model: result.model, ms: Date.now() - started });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // 프로바이더 에러(예: ollama "model not found")를 논문 404로 오분류하지 않도록 정확히 매칭
    if (/^paper .+ not found$/.test(message)) return Response.json({ error: message }, { status: 404 });
    return Response.json({ error: message }, { status: 502 });
  }
}
```

- [ ] **Step 4: 통과 확인** — `npm test` → 45 passed. `npx tsc --noEmit` clean. `npm run build` 성공.

- [ ] **Step 5: 커밋**

```powershell
git add -A
git commit -m "feat: highlight-based ai question service and route"
```

---

### Task 6: 하이라이트 서비스 + CRUD 라우트

**Files:**
- Create: `src/highlights/service.ts`, `src/app/api/papers/[id]/highlights/route.ts`, `src/app/api/highlights/[id]/route.ts`
- Test: `tests/highlights/service.test.ts`

- [ ] **Step 1: 실패하는 테스트** — `tests/highlights/service.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import {
  listHighlights, createHighlight, updateHighlightComment, deleteHighlight,
} from "@/highlights/service";

async function seedPaper(db: Awaited<ReturnType<typeof createTestDb>>) {
  const [paper] = await db.insert(papers).values({}).returning();
  return paper;
}

describe("highlights service", () => {
  it("생성하고 생성순으로 나열한다", async () => {
    const db = await createTestDb();
    const paper = await seedPaper(db);
    await createHighlight(db, { paperId: paper.id, page: 1, position: { a: 1 }, selectedText: "첫째" });
    await createHighlight(db, { paperId: paper.id, page: 2, position: { b: 2 }, selectedText: "둘째", comment: "메모" });
    const list = await listHighlights(db, paper.id);
    expect(list.map((h) => h.selectedText)).toEqual(["첫째", "둘째"]);
    expect(list[1].comment).toBe("메모");
  });

  it("코멘트를 수정하고 수정된 행을 돌려준다", async () => {
    const db = await createTestDb();
    const paper = await seedPaper(db);
    const created = await createHighlight(db, { paperId: paper.id, page: 1, position: {}, selectedText: "x" });
    const updated = await updateHighlightComment(db, created.id, "새 코멘트");
    expect(updated?.comment).toBe("새 코멘트");
    expect(await updateHighlightComment(db, randomUUID(), "없음")).toBeNull();
  });

  it("삭제하면 true, 없는 id면 false", async () => {
    const db = await createTestDb();
    const paper = await seedPaper(db);
    const created = await createHighlight(db, { paperId: paper.id, page: 1, position: {}, selectedText: "x" });
    expect(await deleteHighlight(db, created.id)).toBe(true);
    expect(await deleteHighlight(db, created.id)).toBe(false);
    expect(await listHighlights(db, paper.id)).toHaveLength(0);
  });
});
```

- [ ] **Step 2: 실패 확인** — `npm test` → FAIL (module not found)

- [ ] **Step 3: 구현** — `src/highlights/service.ts`:

```ts
import { asc, eq } from "drizzle-orm";
import { highlights } from "@/db/schema";
import type { Db } from "@/db/client";

export async function listHighlights(db: Db, paperId: string) {
  return db.select().from(highlights).where(eq(highlights.paperId, paperId)).orderBy(asc(highlights.createdAt));
}

export async function createHighlight(
  db: Db,
  input: { paperId: string; page: number; position: Record<string, unknown>; selectedText: string; comment?: string },
) {
  const [row] = await db
    .insert(highlights)
    .values({
      paperId: input.paperId,
      page: input.page,
      position: input.position,
      selectedText: input.selectedText,
      comment: input.comment ?? null,
    })
    .returning();
  return row;
}

export async function updateHighlightComment(db: Db, id: string, comment: string | null) {
  const [row] = await db.update(highlights).set({ comment }).where(eq(highlights.id, id)).returning();
  return row ?? null;
}

export async function deleteHighlight(db: Db, id: string): Promise<boolean> {
  const rows = await db.delete(highlights).where(eq(highlights.id, id)).returning({ id: highlights.id });
  return rows.length > 0;
}
```

`src/app/api/papers/[id]/highlights/route.ts`:

```ts
import { db } from "@/db/client";
import { listHighlights, createHighlight } from "@/highlights/service";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const rows = await listHighlights(db, id).catch(() => []);
  return Response.json(rows);
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let body: { page?: unknown; position?: unknown; selectedText?: unknown; comment?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "잘못된 요청 본문" }, { status: 400 });
  }
  if (
    typeof body.page !== "number" ||
    typeof body.position !== "object" || body.position === null ||
    typeof body.selectedText !== "string" || !body.selectedText
  ) {
    return Response.json({ error: "page, position, selectedText가 필요합니다" }, { status: 400 });
  }
  try {
    const row = await createHighlight(db, {
      paperId: id,
      page: body.page,
      position: body.position as Record<string, unknown>,
      selectedText: body.selectedText,
      comment: typeof body.comment === "string" && body.comment ? body.comment : undefined,
    });
    return Response.json(row, { status: 201 });
  } catch {
    return Response.json({ error: "저장 실패 (paper가 존재하는지 확인)" }, { status: 404 });
  }
}
```

`src/app/api/highlights/[id]/route.ts`:

```ts
import { db } from "@/db/client";
import { updateHighlightComment, deleteHighlight } from "@/highlights/service";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let body: { comment?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "잘못된 요청 본문" }, { status: 400 });
  }
  const comment = typeof body.comment === "string" ? body.comment : null;
  const row = await updateHighlightComment(db, id, comment).catch(() => null);
  if (!row) return Response.json({ error: "not found" }, { status: 404 });
  return Response.json(row);
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const ok = await deleteHighlight(db, id).catch(() => false);
  if (!ok) return Response.json({ error: "not found" }, { status: 404 });
  return new Response(null, { status: 204 });
}
```

- [ ] **Step 4: 통과 확인** — `npm test` → 48 passed. `npx tsc --noEmit` clean. `npm run build` 성공.

- [ ] **Step 5: 커밋**

```powershell
git add -A
git commit -m "feat: highlights service and crud routes"
```

---

### Task 7: 뷰어 UI (react-pdf-highlighter)

**Files:**
- Modify: `src/app/layout.tsx`, `src/app/page.tsx`
- Create: `src/app/papers/[id]/page.tsx`, `src/app/papers/[id]/viewer-shell.tsx`, `src/app/papers/[id]/pdf-viewer.tsx`
- Test: 없음 (UI 통합 — 검증은 `npm run build` + tsc + Task 8 E2E. PDF.js는 브라우저 전용이라 vitest node 환경에서 의미 있는 테스트 불가)

- [ ] **Step 1: 라이브러리 설치**

```powershell
npm install react-pdf-highlighter
```

Expected: `react-pdf-highlighter@8.0.0-rc.0` 추가 (peer react>=18 → React 19에서 경고 없이 설치). **pdfjs-dist를 직접 설치하지 말 것** — react-pdf-highlighter가 4.4.168을 끌고 오며, 별도 설치 시 뷰어와 워커 버전이 어긋난다.

- [ ] **Step 2: 레이아웃 폭 조정** — 뷰어는 전체 폭이 필요하다. `src/app/layout.tsx`의 body 스타일에서 `maxWidth: 900, margin: "0 auto"`를 제거:

```tsx
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body style={{ fontFamily: "sans-serif", margin: 0 }}>{children}</body>
    </html>
  );
}
```

`src/app/page.tsx`의 `<main>`을 `<main style={{ maxWidth: 900, margin: "0 auto", padding: "1rem" }}>`로 바꿔 라이브러리 페이지 폭을 유지한다.

- [ ] **Step 3: 라이브러리 카드에 링크** — `src/app/page.tsx` 상단에 `import Link from "next/link";` 추가, `<article key={p.id} ...>`를 다음 구조로 감싼다:

```tsx
        return (
          <Link key={p.id} href={`/papers/${p.id}`} style={{ textDecoration: "none", color: "inherit" }}>
            <article style={{ border: "1px solid #ddd", borderRadius: 8, padding: "1rem", marginBottom: "0.75rem" }}>
              {/* 기존 카드 내용 그대로 (strong/저자/venue/상태 div들), key는 Link로 이동 */}
            </article>
          </Link>
        );
```

- [ ] **Step 4: 논문 페이지 (서버 컴포넌트)** — `src/app/papers/[id]/page.tsx`:

```tsx
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { papers, paperAuthors, authors } from "@/db/schema";
import { listHighlights } from "@/highlights/service";
import ViewerShell from "./viewer-shell";

// 하이라이트/코멘트가 실시간으로 변하므로 캐싱하지 않는다 (로드맵 설계 입력 #3의 의도적 결정)
export const dynamic = "force-dynamic";

export default async function PaperPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const [paper] = await db.select().from(papers).where(eq(papers.id, id)).catch(() => []);
  if (!paper) notFound();
  const authorRows = await db
    .select({ name: authors.name })
    .from(paperAuthors)
    .innerJoin(authors, eq(paperAuthors.authorId, authors.id))
    .where(eq(paperAuthors.paperId, id))
    .orderBy(asc(paperAuthors.position));
  const initialHighlights = await listHighlights(db, id);

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh" }}>
      <header style={{ padding: "0.5rem 1rem", borderBottom: "1px solid #ddd" }}>
        <a href="/" style={{ fontSize: 13 }}>← 라이브러리</a>
        <strong style={{ marginLeft: 12 }}>{paper.title ?? "(제목 인식 중)"}</strong>
        <span style={{ marginLeft: 8, fontSize: 13, color: "#555" }}>
          {authorRows.map((a) => a.name).join(", ")}
        </span>
        <span style={{ marginLeft: 8, fontSize: 12, color: "#777" }}>
          {[paper.venue, paper.publicationDate].filter(Boolean).join(" · ")}
        </span>
      </header>
      <ViewerShell
        paperId={id}
        initialHighlights={initialHighlights.map((h) => ({
          id: h.id,
          page: h.page,
          position: h.position,
          selectedText: h.selectedText,
          comment: h.comment,
        }))}
      />
    </div>
  );
}
```

- [ ] **Step 5: ViewerShell (클라이언트, 상태 소유)** — `src/app/papers/[id]/viewer-shell.tsx`:

```tsx
"use client";

import { useState } from "react";
import dynamicImport from "next/dynamic";

// PDF.js는 브라우저 전용 — SSR 제외
const PdfViewer = dynamicImport(() => import("./pdf-viewer"), { ssr: false });

export type HighlightRow = {
  id: string;
  page: number;
  position: Record<string, unknown>;
  selectedText: string;
  comment: string | null;
};

export default function ViewerShell({
  paperId,
  initialHighlights,
}: {
  paperId: string;
  initialHighlights: HighlightRow[];
}) {
  const [items, setItems] = useState<HighlightRow[]>(initialHighlights);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<{ text: string; meta: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function addHighlight(input: { page: number; position: Record<string, unknown>; selectedText: string; comment?: string }) {
    const res = await fetch(`/api/papers/${paperId}/highlights`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
    if (res.ok) {
      const row = (await res.json()) as HighlightRow;
      setItems((prev) => [...prev, row]);
    }
  }

  async function saveComment(id: string, comment: string) {
    const res = await fetch(`/api/highlights/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ comment }),
    });
    if (res.ok) setItems((prev) => prev.map((h) => (h.id === id ? { ...h, comment } : h)));
  }

  async function removeHighlight(id: string) {
    const res = await fetch(`/api/highlights/${id}`, { method: "DELETE" });
    if (res.ok || res.status === 404) {
      setItems((prev) => prev.filter((h) => h.id !== id));
      if (selectedId === id) setSelectedId(null);
    }
  }

  async function ask(h: HighlightRow) {
    setAsking(true);
    setError(null);
    setAnswer(null);
    try {
      const res = await fetch(`/api/papers/${paperId}/ask`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question, highlightText: h.selectedText, page: h.page }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error ?? `요청 실패 (${res.status})`);
      } else {
        setAnswer({ text: json.answer, meta: `${json.provider}/${json.model} · ${(json.ms / 1000).toFixed(1)}s` });
      }
    } catch {
      setError("네트워크 오류 — 서버에 연결할 수 없습니다");
    } finally {
      setAsking(false);
    }
  }

  const selected = items.find((h) => h.id === selectedId) ?? null;

  return (
    <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
      <div style={{ flex: "1 1 65%", position: "relative", borderRight: "1px solid #ddd" }}>
        <PdfViewer
          pdfUrl={`/api/papers/${paperId}/pdf`}
          highlights={items}
          onCreate={addHighlight}
          onSelect={setSelectedId}
        />
      </div>
      <aside style={{ flex: "1 1 35%", overflowY: "auto", padding: "1rem" }}>
        <h3 style={{ marginTop: 0 }}>하이라이트 {items.length}개</h3>
        {items.length === 0 && <p style={{ fontSize: 14, color: "#777" }}>본문에서 문구를 드래그해 하이라이트를 만들어 보세요.</p>}
        {items.map((h) => (
          <div
            key={h.id}
            onClick={() => setSelectedId(h.id)}
            style={{
              border: `1px solid ${h.id === selectedId ? "#f90" : "#ddd"}`,
              borderRadius: 6,
              padding: "0.5rem",
              marginBottom: "0.5rem",
              cursor: "pointer",
            }}
          >
            <div style={{ fontSize: 13, background: "#fff7d6", padding: 4 }}>
              p.{h.page} — {h.selectedText.length > 120 ? `${h.selectedText.slice(0, 120)}…` : h.selectedText}
            </div>
            <textarea
              defaultValue={h.comment ?? ""}
              placeholder="코멘트…"
              onClick={(e) => e.stopPropagation()}
              onBlur={(e) => {
                if (e.target.value !== (h.comment ?? "")) void saveComment(h.id, e.target.value);
              }}
              style={{ width: "100%", marginTop: 4, fontSize: 13, minHeight: 40 }}
            />
            <button onClick={(e) => { e.stopPropagation(); void removeHighlight(h.id); }} style={{ fontSize: 12 }}>
              삭제
            </button>
          </div>
        ))}
        {selected && (
          <div style={{ borderTop: "2px solid #f90", paddingTop: "0.75rem", marginTop: "1rem" }}>
            <h4 style={{ margin: 0 }}>AI에게 질문</h4>
            <p style={{ fontSize: 12, color: "#777" }}>선택된 하이라이트: "{selected.selectedText.slice(0, 60)}…"</p>
            <textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="이 부분이 왜 중요한가요?"
              style={{ width: "100%", fontSize: 13, minHeight: 50 }}
            />
            <button disabled={asking || !question.trim()} onClick={() => void ask(selected)}>
              {asking ? "생각 중…" : "질문하기"}
            </button>
            {error && <p style={{ color: "crimson", fontSize: 13 }}>{error}</p>}
            {answer && (
              <div style={{ background: "#f6f8fa", borderRadius: 6, padding: "0.75rem", marginTop: 8 }}>
                <div style={{ whiteSpace: "pre-wrap", fontSize: 14 }}>{answer.text}</div>
                <div style={{ fontSize: 11, color: "#999", marginTop: 6 }}>{answer.meta}</div>
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
```

- [ ] **Step 6: PdfViewer (react-pdf-highlighter 통합)** — `src/app/papers/[id]/pdf-viewer.tsx`:

```tsx
"use client";

import { PdfLoader, PdfHighlighter, Highlight, Popup } from "react-pdf-highlighter";
import type { IHighlight, ScaledPosition } from "react-pdf-highlighter";
import "react-pdf-highlighter/dist/style.css";
import { GlobalWorkerOptions } from "pdfjs-dist";
import type { HighlightRow } from "./viewer-shell";

// react-pdf-highlighter가 내장한 pdfjs-dist(4.4.168)와 같은 해석 경로의 워커를 쓴다
GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();

function toIHighlight(h: HighlightRow): IHighlight {
  return {
    id: h.id,
    position: h.position as unknown as ScaledPosition & { pageNumber: number },
    content: { text: h.selectedText },
    comment: { text: h.comment ?? "", emoji: "" },
  } as IHighlight;
}

export default function PdfViewer({
  pdfUrl,
  highlights,
  onCreate,
  onSelect,
}: {
  pdfUrl: string;
  highlights: HighlightRow[];
  onCreate: (input: { page: number; position: Record<string, unknown>; selectedText: string; comment?: string }) => void;
  onSelect: (id: string) => void;
}) {
  const ihighlights = highlights.map(toIHighlight);

  return (
    <PdfLoader url={pdfUrl} beforeLoad={<div style={{ padding: "2rem" }}>PDF 불러오는 중…</div>}>
      {(pdfDocument) => (
        <PdfHighlighter
          pdfDocument={pdfDocument}
          enableAreaSelection={() => false}
          onScrollChange={() => {}}
          scrollRef={() => {}}
          onSelectionFinished={(position, content, hideTipAndSelection) => (
            <button
              style={{ background: "#333", color: "#fff", padding: "4px 10px", borderRadius: 4 }}
              onClick={() => {
                const pageNumber =
                  (position as ScaledPosition & { pageNumber?: number }).pageNumber ??
                  position.boundingRect?.pageNumber ?? 1;
                onCreate({
                  page: pageNumber,
                  position: position as unknown as Record<string, unknown>,
                  selectedText: content.text ?? "",
                });
                hideTipAndSelection();
              }}
            >
              하이라이트 저장
            </button>
          )}
          highlightTransform={(highlight, _index, _setTip, _hideTip, _viewportToScaled, _screenshot, isScrolledTo) => (
            <Popup popupContent={<div style={{ padding: 4, fontSize: 12 }}>{highlight.comment?.text || "코멘트 없음"}</div>}
              onMouseOver={() => {}} onMouseOut={() => {}} key={highlight.id}>
              <div onClick={() => onSelect(String(highlight.id))}>
                <Highlight isScrolledTo={isScrolledTo} position={highlight.position} comment={highlight.comment} />
              </div>
            </Popup>
          )}
          highlights={ihighlights}
        />
      )}
    </PdfLoader>
  );
}
```

**API 편차 허용 지침 (이 스텝에 한함):** react-pdf-highlighter 8.0.0-rc.0의 실제 export/prop 시그니처가 위와 다르면(예: `Tip` 사용 방식, `highlightTransform` 인자 수, `IHighlight` 필드), `node_modules/react-pdf-highlighter/dist/*.d.ts`를 열어 확인하고 **최소한으로** 조정하라. 조정 내용은 보고서에 반드시 명시. 동작 목표는 불변: (1) 저장된 하이라이트가 위치에 렌더링, (2) 드래그 선택 → "하이라이트 저장" 팁 → onCreate 호출, (3) 하이라이트 클릭 → onSelect 호출.

- [ ] **Step 7: 검증** — `npm test` → 48 passed (변화 없음). `npx tsc --noEmit` clean. `npm run build` 성공 + 라우트 테이블에 `ƒ /papers/[id]`. 빌드가 pdfjs worker/css에서 실패하면: (1) css import를 `viewer-shell.tsx`로 옮겨보기, (2) 그래도 실패 시 `node_modules/pdfjs-dist/build/pdf.worker.min.mjs`를 `public/pdf.worker.min.mjs`로 복사하고 `GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs"`로 교체 (복사 명령을 package.json `postinstall` 스크립트로 추가: `"postinstall": "node -e \"require('node:fs').copyFileSync(require.resolve('pdfjs-dist/build/pdf.worker.min.mjs'), 'public/pdf.worker.min.mjs')\""`).

- [ ] **Step 8: 커밋**

```powershell
git add -A
git commit -m "feat: pdf viewer page with highlights and ai question panel"
```

---

### Task 8: E2E 검증 (실 DB + Ollama)

**Files:**
- Modify: `.env.local` (커밋 안 됨 — 디스크에만)

전제: Docker Desktop 실행 중 (`docker compose up -d`), Ollama 실행 중 (qwen3.5:9b 설치됨).

- [ ] **Step 1: .env.local에 LLM 설정 추가** — 기존 내용 유지하고 아래 추가:

```
LLM_PROVIDER_QA=ollama
OLLAMA_MODEL=qwen3.5:9b
# Claude로 전환하려면: LLM_PROVIDER_QA=claude + ANTHROPIC_API_KEY=sk-ant-...
```

- [ ] **Step 2: 마이그레이션 적용**

```powershell
$env:DATABASE_URL = "postgres://paperwiki:paperwiki@localhost:5432/paperwiki"; npm run db:migrate
```

Expected: `migrations applied successfully` (0001 적용).

- [ ] **Step 3: dev 서버 기동** — `.env.local`의 `LLM_PROVIDER_QA`는 Next가 자동 로드. 서버 기동 후 새 PDF 1건 업로드(기존 Attention 논문은 pages가 null이라 fullText 폴백 경로가 됨 — 둘 다 확인 가치 있음):

```powershell
$env:DATABASE_URL = "postgres://paperwiki:paperwiki@localhost:5432/paperwiki"; npm run dev
# 별도 셸에서:
curl.exe -s -F "file=@<아무 arXiv PDF>;type=application/pdf" http://localhost:3000/api/papers
```

- [ ] **Step 4: API 레벨 검증 (curl)**

```powershell
# PDF 스트리밍 (paper id는 업로드 응답 또는 라이브러리에서)
curl.exe -sI http://localhost:3000/api/papers/<id>/pdf   # → 200, content-type: application/pdf
# 하이라이트 생성/조회
curl.exe -s -X POST -H "content-type: application/json" -d "{\"page\":1,\"position\":{\"boundingRect\":{}},\"selectedText\":\"test\"}" http://localhost:3000/api/papers/<id>/highlights   # → 201
curl.exe -s http://localhost:3000/api/papers/<id>/highlights   # → 배열에 1건
# AI 질문 (ollama 경유 — 응답 수 초)
curl.exe -s -X POST -H "content-type: application/json" -d "{\"question\":\"이 논문의 핵심 기여는?\",\"highlightText\":\"abstract\",\"page\":1}" http://localhost:3000/api/papers/<id>/ask
# → {"answer":"...","provider":"ollama","model":"qwen3.5:9b","ms":...}
```

- [ ] **Step 5: 브라우저 검증 (사람)** — http://localhost:3000 →
  1. 논문 카드 클릭 → 뷰어 열림, PDF 렌더링
  2. 문구 드래그 → "하이라이트 저장" → 우측 목록에 나타남
  3. 새로고침 → 하이라이트가 같은 위치에 복원됨
  4. 코멘트 입력 → 새로고침 후 유지
  5. 하이라이트 클릭 → AI 질문 → 수 초 내 한국어 답변 + `ollama/qwen3.5:9b · N.Ns` 표기
  6. 하이라이트 삭제 → 목록/뷰어에서 사라짐

- [ ] **Step 6: 커밋 없음** (코드 변경이 없어야 정상. 검증 중 수정이 생겼다면 해당 Task로 돌아가 수정 커밋)

---

## Self-Review 체크

- 스펙 커버: 목표 2번(뷰어+하이라이트+AI 질문) 전체, 로드맵 설계 입력 6건 반영표에 매핑됨
- 타입 일관성: `HighlightRow`(shell) ↔ service 반환 행 ↔ API JSON 직렬화 일치, `LlmProvider` 시그니처를 Task 4~5가 공유, `pages: string[]`을 Task 1(스키마)/2(extract)/5(ask)가 공유
- 자리표시자 없음: 전 스텝 실제 코드/명령 포함
- 테스트 수 추적: 28 → 31 → 32 → 34 → 40 → 45 → 48
