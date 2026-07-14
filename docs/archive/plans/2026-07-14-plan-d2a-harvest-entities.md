# D-2a 수확·실체 구현 플랜

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** S2 수확을 전면 확장해 논문 계량(실제 인용수·수용 곡선)·저자 정체성(s2AuthorId)·참고문헌 실체(이름·연도·인용수)를 저장하고, 노드 스케일·라이브러리·상세·Top10 뷰가 이를 소비하게 한다.

**Architecture:** 스키마 확장(0009·0010) → S2 모듈 확장(순수 매핑 TDD) → 저자 정체성 해소기(resolveAuthor, PGlite TDD) → metadata·references 스텝 배선 → 배치 수확 루트(/api/harvest, 커서·재개 가능) → 소비(노드 스케일·계량 노출·Top10). 스펙 `docs/superpowers/specs/2026-07-14-d2-harvest-collect-wiki2.md` §2·§9의 D-2a 절반.

**Tech Stack:** Next.js 16 · TS strict ESM · Drizzle+postgres-js · PGlite(Vitest) · S2 Graph API.

**실행 메모:**
- 마이그레이션 적용(`npm run db:migrate`) 전에 dev 서버를 내릴 것(좀비 포트 루틴: Get-NetTCPConnection 3000 → taskkill). 적용 후 재기동.
- drizzle 커밋에 meta(_journal.json·스냅숏) 포함 필수(누락 사고 2회 전례).
- jsonb 파라미터는 원시 배열/객체 또는 sql.json만 — JSON.stringify 문자열 금지(이중 인코딩 사고 07-14).
- 커밋 메시지는 Write 도구로 .git/CM 작성 → `git commit -F .git/CM`, 첫 바이트 102 확인(239면 BOM=실패).

---

### Task 1: 스키마 0009 — papers·paper_references 계량 컬럼 (가법만)

**Files:**
- Modify: `src/db/schema.ts`
- Create: `drizzle/0009_*.sql` + meta (db:generate)
- Test: `tests/db/schema.test.ts` (추가)

- [ ] **Step 1: 실패하는 테스트** — tests/db/schema.test.ts에 추가:

```ts
it("papers 계량·paper_references 실체 컬럼이 존재한다 (D-2a §2.1·§2.3)", async () => {
  const db = await createTestDb();
  const [p] = await db.insert(papers).values({
    citationCount: 120000, influentialCitationCount: 9000, referenceCount: 40,
    fieldsOfStudy: ["Computer Science"], tldr: "요약", doi: "10.1/x",
    openAccessPdfUrl: "https://x/pdf", citationYears: { 2018: 100, 2019: 900 },
    s2FetchedAt: new Date(),
  }).returning();
  expect(p.citationCount).toBe(120000);
  expect(p.citationYears).toEqual({ 2018: 100, 2019: 900 });
  const [r] = await db.insert(paperReferences).values({
    paperId: p.id, citedS2Id: "abc", citedTitle: "Layer Normalization", citedYear: 2016,
    citedAuthors: ["J. Ba", "J. Kiros", "G. Hinton"], citedCitationCount: 30000,
    citedOpenAccessPdfUrl: null, citedDoi: null,
  }).returning();
  expect(r.citedTitle).toBe("Layer Normalization");
});
```

- [ ] **Step 2: 실패 확인** — `npx vitest run tests/db/schema.test.ts` → FAIL(컬럼 부재)

- [ ] **Step 3: schema.ts 확장** — papers에:

```ts
  // D-2a §2.1 실체 계량 — 수확(/api/harvest)·주기 루틴이 채움. null=미수확.
  citationCount: integer("citation_count"),
  influentialCitationCount: integer("influential_citation_count"),
  referenceCount: integer("reference_count"),
  fieldsOfStudy: jsonb("fields_of_study").$type<string[]>().notNull().default([]),
  tldr: text("tldr"),
  doi: text("doi"),
  openAccessPdfUrl: text("open_access_pdf_url"),
  // 수용 곡선 {연도: 인용 유입수} — 대형 논문은 상위 1만 표본(§2.4)
  citationYears: jsonb("citation_years").$type<Record<string, number>>(),
  s2FetchedAt: timestamp("s2_fetched_at"),
```

paperReferences에:

```ts
  // §2.3 실체화 — 코퍼스 밖 스텁(이름·연도·인용수). 반정규화(빈틈 탐지는 group by cited_s2_id).
  citedTitle: text("cited_title"),
  citedYear: integer("cited_year"),
  citedAuthors: jsonb("cited_authors").$type<string[]>().notNull().default([]),
  citedCitationCount: integer("cited_citation_count"),
  citedOpenAccessPdfUrl: text("cited_open_access_pdf_url"),
  citedDoi: text("cited_doi"),
```

- [ ] **Step 4:** `npm run db:generate` → 0009 생성 확인(가법 ALTER만인지 SQL 눈검)
- [ ] **Step 5:** `npx vitest run tests/db/schema.test.ts` → PASS, 전체 vitest·tsc 그린
- [ ] **Step 6: 커밋** — `feat: 0009 papers 계량·references 실체 컬럼 (§2.1·§2.3)` (drizzle meta 포함)

---

### Task 2: S2 모듈 확장 — 매핑·히스토그램·저자 상세 (TDD)

**Files:**
- Modify: `src/ingest/semantic-scholar.ts`
- Test: `tests/ingest/semantic-scholar.test.ts` (추가)

- [ ] **Step 1: 실패하는 테스트** (기존 파일 패턴 — 순수 매핑 함수 위주):

```ts
it("toPaperMeta가 계량·tldr·doi·openAccessPdf·authorId를 매핑한다 (§2.1·§2.2)", () => {
  const meta = toPaperMeta({
    paperId: "s2x", title: "T", citationCount: 120000, influentialCitationCount: 9000,
    referenceCount: 40, fieldsOfStudy: ["Computer Science"], tldr: { text: "한줄" },
    externalIds: { ArXiv: "1706.03762", DOI: "10.1/x" }, openAccessPdf: { url: "https://x/pdf" },
    authors: [{ authorId: "1741101", name: "Ashish Vaswani", affiliations: [] }],
  })!;
  expect(meta.citationCount).toBe(120000);
  expect(meta.tldr).toBe("한줄");
  expect(meta.doi).toBe("10.1/x");
  expect(meta.openAccessPdfUrl).toBe("https://x/pdf");
  expect(meta.authors[0].authorId).toBe("1741101");
});
it("toPaperMeta는 계량 부재 시 null·빈 배열로 안전하다", () => {
  const meta = toPaperMeta({ paperId: "a", title: "T" })!;
  expect(meta.citationCount).toBeNull();
  expect(meta.fieldsOfStudy).toEqual([]);
  expect(meta.authors).toEqual([]);
});
it("toReferenceItem이 cited 실체 필드를 매핑한다 (§2.3)", () => {
  const r = toReferenceItem({
    intents: ["methodology"], isInfluential: true,
    citedPaper: { paperId: "p1", title: "LayerNorm", year: 2016, citationCount: 30000,
      authors: [{ name: "A" }, { name: "B" }, { name: "C" }, { name: "D" }],
      openAccessPdf: { url: "https://oa/p1" }, externalIds: { ArXiv: "1607.06450", DOI: "10.2/y" } },
  })!;
  expect(r.citedTitle).toBe("LayerNorm");
  expect(r.citedYear).toBe(2016);
  expect(r.citedAuthors).toEqual(["A", "B", "C"]); // 표시용 상위 3인
  expect(r.citedCitationCount).toBe(30000);
  expect(r.citedOpenAccessPdfUrl).toBe("https://oa/p1");
});
it("histogramFromYears가 연도 배열을 {연도:수}로 집계한다 (§2.4)", () => {
  expect(histogramFromYears([2018, 2019, 2019, null, 2019])).toEqual({ "2018": 1, "2019": 3 });
});
```

- [ ] **Step 2: 실패 확인** — `npx vitest run tests/ingest/semantic-scholar.test.ts` → FAIL

- [ ] **Step 3: 구현** — semantic-scholar.ts:

```ts
const FIELDS = "title,abstract,venue,publicationDate,externalIds,authors.authorId,authors.name,authors.affiliations,citationCount,influentialCitationCount,referenceCount,fieldsOfStudy,tldr,openAccessPdf";

export type PaperMeta = {
  s2Id: string; title: string; abstract: string | null; venue: string | null;
  publicationDate: string | null; arxivId: string | null;
  citationCount: number | null; influentialCitationCount: number | null; referenceCount: number | null;
  fieldsOfStudy: string[]; tldr: string | null; doi: string | null; openAccessPdfUrl: string | null;
  authors: { name: string; affiliation: string | null; authorId: string | null }[];
};
// toPaperMeta 확장: citationCount: raw.citationCount ?? null (나머지 동형),
// fieldsOfStudy: Array.isArray(raw.fieldsOfStudy) ? raw.fieldsOfStudy : [],
// tldr: raw.tldr?.text ?? null, doi: raw.externalIds?.DOI ?? null,
// openAccessPdfUrl: raw.openAccessPdf?.url ?? null, authors[].authorId: a.authorId ?? null.

export type ReferenceItem = {
  citedS2Id: string | null; citedArxivId: string | null;
  intent: string | null; intents: string[]; isInfluential: boolean;
  citedTitle: string | null; citedYear: number | null; citedAuthors: string[];
  citedCitationCount: number | null; citedOpenAccessPdfUrl: string | null; citedDoi: string | null;
};
/** references 항목 1건 매핑 — s2References가 사용, 테스트는 이 순수 함수를 직접 찌른다. */
export function toReferenceItem(r: any): ReferenceItem | null {
  const cp = r?.citedPaper;
  if (!cp?.paperId && !cp?.externalIds?.ArXiv) return null;
  return {
    citedS2Id: cp.paperId ?? null, citedArxivId: cp.externalIds?.ArXiv ?? null,
    intent: r.intents?.[0] ?? null, intents: Array.isArray(r.intents) ? r.intents : [],
    isInfluential: !!r.isInfluential,
    citedTitle: cp.title ?? null, citedYear: typeof cp.year === "number" ? cp.year : null,
    citedAuthors: (cp.authors ?? []).map((a: any) => a?.name).filter(Boolean).slice(0, 3),
    citedCitationCount: cp.citationCount ?? null,
    citedOpenAccessPdfUrl: cp.openAccessPdf?.url ?? null, citedDoi: cp.externalIds?.DOI ?? null,
  };
}
// s2References: fields=intents,isInfluential,citedPaper.paperId,citedPaper.externalIds,citedPaper.title,citedPaper.year,citedPaper.authors,citedPaper.citationCount,citedPaper.openAccessPdf
// 본문은 data.map(toReferenceItem).filter(Boolean)로 교체.

/** 연도 배열 → {연도: 수} (null·비수치 제외). 순수 — 페이지네이션 루프와 분리해 TDD. */
export function histogramFromYears(years: (number | null | undefined)[]): Record<string, number> {
  const h: Record<string, number> = {};
  for (const y of years) if (typeof y === "number") h[String(y)] = (h[String(y)] ?? 0) + 1;
  return h;
}
/** 인용 유입 연도 수집(§2.4) — offset 페이지네이션, S2 상한(offset+limit≤10000) 준수. */
export async function s2CitationYears(s2Id: string): Promise<Record<string, number>> {
  const years: (number | null)[] = [];
  let offset: number | null = 0;
  while (offset != null && offset <= 9000) {
    const raw = await s2Get(`/paper/${s2Id}/citations?fields=citingPaper.year&limit=1000&offset=${offset}`);
    for (const c of raw?.data ?? []) years.push(c?.citingPaper?.year ?? null);
    offset = typeof raw?.next === "number" ? raw.next : null;
  }
  return histogramFromYears(years);
}
export type AuthorDetails = { hIndex: number | null; paperCount: number | null; citationCount: number | null };
export async function s2AuthorDetails(authorId: string): Promise<AuthorDetails | null> {
  const raw = await s2Get(`/author/${authorId}?fields=hIndex,paperCount,citationCount`);
  return raw ? { hIndex: raw.hIndex ?? null, paperCount: raw.paperCount ?? null, citationCount: raw.citationCount ?? null } : null;
}
```

- [ ] **Step 4:** 테스트 PASS + 전체 vitest·tsc 그린 (기존 toPaperMeta 소비자 컴파일 오류는 이 태스크에서 함께 수선 — steps.ts의 meta 저장부는 Task 4가 확장하므로 여기선 타입만 통과시킬 것)
- [ ] **Step 5: 커밋** — `feat: S2 수확 확장 — 계량·tldr·oa·authorId·cited 실체·연도 히스토그램 (§2)`

---

### Task 3: 저자 정체성 — 0010(제약 교체) + resolveAuthor (PGlite TDD)

**Files:**
- Modify: `src/db/schema.ts` (authors), Create: `drizzle/0010_*.sql` + meta
- Create: `src/ingest/authors.ts`
- Test: `tests/ingest/authors.test.ts` (신규)

- [ ] **Step 1: schema.ts authors 교체**:

```ts
export const authors = pgTable("authors", {
  id: uuid("id").primaryKey().defaultRandom(),
  // §2.2 정체성 = s2AuthorId(unique, null 허용 — S2 미매칭 저자는 name 기반 잔존).
  // name unique는 해제: 동명이인은 s2AuthorId로 갈라진다. 표기 변형은 aliases에 흡수.
  name: text("name").notNull(),
  s2AuthorId: text("s2_author_id").unique(),
  aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
  hIndex: integer("h_index"),
  paperCount: integer("paper_count"),
  citationCount: integer("citation_count"),
  authorFetchedAt: timestamp("author_fetched_at"),
});
```

`npm run db:generate` → 0010이 `DROP CONSTRAINT authors_name_unique` + ADD COLUMN들 + s2_author_id UNIQUE를 담는지 눈검(constraint 이름은 생성 SQL 기준으로 확인).

- [ ] **Step 2: 실패하는 테스트** — tests/ingest/authors.test.ts:

```ts
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { resolveAuthor } from "@/ingest/authors";
import { authors } from "@/db/schema";
import { eq } from "drizzle-orm";

describe("resolveAuthor — s2AuthorId 정체성 해소 (§2.2)", () => {
  it("authorId 최초 등장은 신규 행", async () => {
    const db = await createTestDb();
    const id = await resolveAuthor(db, { name: "Ilya Sutskever", authorId: "1701686" });
    const [a] = await db.select().from(authors).where(eq(authors.id, id));
    expect(a.s2AuthorId).toBe("1701686");
  });
  it("같은 authorId·다른 표기는 같은 행 + aliases 축적 (분열 해소)", async () => {
    const db = await createTestDb();
    const id1 = await resolveAuthor(db, { name: "Ilya Sutskever", authorId: "1701686" });
    const id2 = await resolveAuthor(db, { name: "I. Sutskever", authorId: "1701686" });
    expect(id2).toBe(id1);
    const [a] = await db.select().from(authors).where(eq(authors.id, id1));
    expect(a.aliases).toContain("I. Sutskever");
  });
  it("기존 name-only 행은 authorId 도착 시 승격(새 행 아님)", async () => {
    const db = await createTestDb();
    const [legacy] = await db.insert(authors).values({ name: "Ashish Vaswani" }).returning();
    const id = await resolveAuthor(db, { name: "Ashish Vaswani", authorId: "1741101" });
    expect(id).toBe(legacy.id);
    const [a] = await db.select().from(authors).where(eq(authors.id, legacy.id));
    expect(a.s2AuthorId).toBe("1741101");
  });
  it("authorId 없으면 name 매칭(s2 보유 행 우선), 없으면 신규", async () => {
    const db = await createTestDb();
    await db.insert(authors).values({ name: "Kim", s2AuthorId: "9" });
    await db.insert(authors).values({ name: "Kim" });
    const id = await resolveAuthor(db, { name: "Kim", authorId: null });
    const [a] = await db.select().from(authors).where(eq(authors.id, id));
    expect(a.s2AuthorId).toBe("9"); // 정체성 있는 행 우선
  });
});
```

- [ ] **Step 3: 실패 확인** → **Step 4: 구현** — src/ingest/authors.ts:

```ts
import { and, eq, isNull, desc } from "drizzle-orm";
import { authors } from "@/db/schema";
import type { Db } from "@/db/client";

/** 저자 정체성 해소(§2.2): s2AuthorId 우선, 레거시 name-only 행 승격, 표기 변형은 aliases 축적.
 * 단일 워커 전제(레이스는 onConflict 재조회로 수렴). 반환: authors.id */
export async function resolveAuthor(
  db: Db, a: { name: string; authorId: string | null },
): Promise<string> {
  if (a.authorId) {
    const [byS2] = await db.select().from(authors).where(eq(authors.s2AuthorId, a.authorId));
    if (byS2) {
      if (byS2.name !== a.name && !byS2.aliases.includes(a.name)) {
        await db.update(authors).set({ aliases: [...byS2.aliases, a.name] }).where(eq(authors.id, byS2.id));
      }
      return byS2.id;
    }
    // 레거시 승격: 같은 이름·s2 미보유 행에 정체성 부여(기존 paper_authors 연결 보존)
    const [byName] = await db.select().from(authors)
      .where(and(eq(authors.name, a.name), isNull(authors.s2AuthorId)));
    if (byName) {
      await db.update(authors).set({ s2AuthorId: a.authorId }).where(eq(authors.id, byName.id));
      return byName.id;
    }
    const [ins] = await db.insert(authors).values({ name: a.name, s2AuthorId: a.authorId })
      .onConflictDoNothing({ target: authors.s2AuthorId }).returning();
    if (ins) return ins.id;
    const [again] = await db.select().from(authors).where(eq(authors.s2AuthorId, a.authorId));
    return again.id;
  }
  // authorId 없음: name 매칭 — 정체성(s2AuthorId) 보유 행 우선(동률이면 임의 1행)
  const candidates = await db.select().from(authors).where(eq(authors.name, a.name))
    .orderBy(desc(authors.s2AuthorId));
  if (candidates[0]) return candidates[0].id;
  const [ins] = await db.insert(authors).values({ name: a.name }).returning();
  return ins.id;
}
```

- [ ] **Step 5:** 테스트 PASS. **주의**: steps.ts의 구 upsert(`onConflictDoUpdate(target: authors.name)`)는 name unique 해제로 **런타임 파손** — 이 태스크에서 metadata 스텝의 저자 루프를 resolveAuthor 호출로 교체(전량 교체 방식: 해당 논문 paperAuthors delete 후 재삽입 — 재수확 시 position·소속 갱신 보장):

```ts
      const authorIds: string[] = [];
      for (const a of meta.authors) authorIds.push(await resolveAuthor(db, { name: a.name, authorId: a.authorId }));
      await db.delete(paperAuthors).where(eq(paperAuthors.paperId, paperId));
      for (const [i, a] of meta.authors.entries()) {
        await db.insert(paperAuthors)
          .values({ paperId, authorId: authorIds[i], position: i, affiliation: a.affiliation })
          .onConflictDoNothing(); // 동일 저자 중복 표기 방어(같은 논문에 두 번)
      }
```

- [ ] **Step 6:** 전체 vitest·tsc 그린(업로드·metadata-dedup 테스트가 새 경로로 통과하는지 확인)
- [ ] **Step 7: 커밋** — `feat: 저자 정체성 s2AuthorId — 0010·resolveAuthor·metadata 배선 (§2.2)` (meta 포함)

---

### Task 4: metadata 스텝 — 계량 저장 + s2Id 중복 키 보강 (§2.1·§2.6)

**Files:**
- Modify: `src/ingest/steps.ts`
- Test: `tests/ingest/metadata-dedup.test.ts` (추가)

- [ ] **Step 1: 실패하는 테스트**:

```ts
it("비-arXiv 논문도 s2Id 일치로 병합된다 (§2.6)", async () => {
  // 기존 dedup 테스트 픽스처 관례를 따르되: 기존 논문 s2Id="S1"(arxivId null),
  // 새 업로드의 resolve 결과도 s2Id="S1", arxivId null → mergePaperPair 경로 확인
});
it("metadata가 계량 필드를 저장한다 (§2.1)", async () => {
  // resolve 목이 citationCount 등 포함 PaperMeta 반환 → papers 행에 저장 확인
});
```

(정확한 목·헬퍼는 기존 tests/ingest/metadata-dedup.test.ts·upload.test.ts 패턴을 읽고 동형으로 작성 — deps.resolve 주입 방식 유지.)

- [ ] **Step 2: 구현** — steps.ts metadata:

```ts
      // 중복 병합(§2.6): arxivId ∨ s2Id 일치 — 비-arXiv 논문(둘 다 S2만 아는 경우) 방어 추가
      const dupWhere = meta.arxivId
        ? and(ne(papers.id, paperId), or(eq(papers.arxivId, meta.arxivId), eq(papers.s2Id, meta.s2Id)))
        : and(ne(papers.id, paperId), eq(papers.s2Id, meta.s2Id));
      const [dup] = await db.select({ id: papers.id }).from(papers).where(dupWhere);
      if (dup) { await mergePaperPair(db, dup.id, paperId); return; }
```

update .set에 추가: `citationCount: meta.citationCount, influentialCitationCount: meta.influentialCitationCount, referenceCount: meta.referenceCount, fieldsOfStudy: meta.fieldsOfStudy, tldr: meta.tldr, doi: meta.doi, openAccessPdfUrl: meta.openAccessPdfUrl, s2FetchedAt: new Date()`. (citationYears는 배치 전용 — 업로드 파이프라인에서 미수집, §2.4 주기 갱신이 채움. 주석으로 명시.)

- [ ] **Step 3:** 테스트 PASS·전체 그린 → **Step 4: 커밋** — `feat: metadata 계량 저장·s2Id 중복 키 (§2.1·§2.6)`

---

### Task 5: references 저장 실체화 + refetch 스크립트 정합 (§2.3)

**Files:**
- Modify: `src/ingest/steps.ts`(references 스텝 — spread 저장이라 무변경일 수 있음, 확인), `scripts/refetch-references.mjs`
- Test: `tests/ingest/references-step.test.ts` (추가)

- [ ] **Step 1: 실패하는 테스트** — references 스텝이 citedTitle 등 실체 필드를 영속하는지(주입 deps.references가 확장 ReferenceItem 반환 → paper_references 행 확인).
- [ ] **Step 2:** 스텝은 `{...i, paperId}` spread라 자동 운반 — 통과 확인만. refetch-references.mjs의 fields·INSERT 컬럼을 §2.3 확장분과 동기화(intents는 sql.json 유지):

```js
// fields=intents,isInfluential,citedPaper.paperId,citedPaper.externalIds,citedPaper.title,citedPaper.year,citedPaper.authors,citedPaper.citationCount,citedPaper.openAccessPdf
// insert 컬럼 추가: cited_title, cited_year, cited_authors(sql.json 상위3), cited_citation_count, cited_open_access_pdf_url, cited_doi
```

- [ ] **Step 3:** 전체 그린 → 커밋 `feat: references 실체 영속·refetch 동기화 (§2.3)`

---

### Task 6: 배치 수확 — src/ingest/harvest.ts + POST /api/harvest (PGlite TDD)

**Files:**
- Create: `src/ingest/harvest.ts`, `src/app/api/harvest/route.ts`
- Test: `tests/ingest/harvest.test.ts`

- [ ] **Step 1: 실패하는 테스트**:

```ts
it("harvestPaper가 계량·저자·refs·reception·citationYears를 갱신한다", async () => {
  // 씨앗 논문 1(s2Id 보유) + deps 목(paper/refs/reception/years 반환) → 호출 후
  // papers.citationCount·citationYears·s2FetchedAt, authors s2AuthorId, paper_references citedTitle,
  // paper_reception isInfluential 반영 확인
});
it("s2Id 없는 논문은 스킵 보고", async () => {});
it("harvestBatch는 s2FetchedAt 오래된 순으로 limit개 처리하고 남은 수를 보고한다", async () => {});
```

- [ ] **Step 2: 구현** — harvest.ts:

```ts
import { asc, eq, isNull, sql as dsql } from "drizzle-orm";
import { papers, paperReferences, paperReception, paperAuthors } from "@/db/schema";
import type { Db } from "@/db/client";
import { resolveAuthor } from "./authors";
import {
  s2ByArxivId, s2MatchByTitle, s2References, s2CitationContexts, s2CitationYears,
  type PaperMeta, type ReferenceItem, type ReceptionItem,
} from "./semantic-scholar";

export type HarvestDeps = {
  paper: (s2Id: string) => Promise<PaperMeta | null>;   // /paper/{s2Id}?fields=FIELDS
  references: (s2Id: string) => Promise<ReferenceItem[]>;
  reception: (s2Id: string, limit: number) => Promise<ReceptionItem[]>;
  years: (s2Id: string) => Promise<Record<string, number>>;
  paceMs: number; // 1100 운영 / 0 테스트
};
export type HarvestReport = { done: number; skipped: number; failed: { id: string; error: string }[]; remaining: number };
const RECEPTION_LIMIT = 30;

/** 한 논문의 S2 전량 재수확(§2.5) — 멱등(전량 교체·덮어쓰기). */
export async function harvestPaper(db: Db, deps: HarvestDeps, paperId: string): Promise<void> {
  const [p] = await db.select().from(papers).where(eq(papers.id, paperId));
  if (!p?.s2Id) throw new Error("no s2Id");
  const meta = await deps.paper(p.s2Id);
  if (!meta) throw new Error("S2 paper miss");
  await db.update(papers).set({
    citationCount: meta.citationCount, influentialCitationCount: meta.influentialCitationCount,
    referenceCount: meta.referenceCount, fieldsOfStudy: meta.fieldsOfStudy, tldr: meta.tldr,
    doi: meta.doi, openAccessPdfUrl: meta.openAccessPdfUrl,
    venue: meta.venue ?? p.venue, publicationDate: meta.publicationDate ?? p.publicationDate,
    s2FetchedAt: new Date(),
  }).where(eq(papers.id, paperId));
  // 저자 재구축(정체성 해소 — 레거시 병합은 resolveAuthor가 수행)
  const ids: string[] = [];
  for (const a of meta.authors) ids.push(await resolveAuthor(db, { name: a.name, authorId: a.authorId }));
  await db.delete(paperAuthors).where(eq(paperAuthors.paperId, paperId));
  for (const [i, a] of meta.authors.entries()) {
    await db.insert(paperAuthors).values({ paperId, authorId: ids[i], position: i, affiliation: a.affiliation }).onConflictDoNothing();
  }
  const refs = await deps.references(p.s2Id);
  await db.transaction(async (tx) => {
    await tx.delete(paperReferences).where(eq(paperReferences.paperId, paperId));
    if (refs.length) await tx.insert(paperReferences).values(refs.map((r) => ({ ...r, paperId })));
  });
  const rec = await deps.reception(p.s2Id, RECEPTION_LIMIT);
  await db.transaction(async (tx) => {
    await tx.delete(paperReception).where(eq(paperReception.paperId, paperId));
    if (rec.length) await tx.insert(paperReception).values(rec.map((r) => ({ ...r, paperId })));
  });
  const years = await deps.years(p.s2Id);
  await db.update(papers).set({ citationYears: years }).where(eq(papers.id, paperId));
}

/** s2FetchedAt 오래된(null 우선) 순 limit개 — 커서 없이 재호출만으로 전량 순회(§2.5). */
export async function harvestBatch(db: Db, deps: HarvestDeps, limit: number): Promise<HarvestReport> {
  const targets = await db.select({ id: papers.id, s2Id: papers.s2Id }).from(papers)
    .orderBy(dsql`${papers.s2FetchedAt} asc nulls first`).limit(limit);
  const report: HarvestReport = { done: 0, skipped: 0, failed: [], remaining: 0 };
  for (const t of targets) {
    if (!t.s2Id) { report.skipped++; continue; }
    try { await harvestPaper(db, deps, t.id); report.done++; }
    catch (e) { report.failed.push({ id: t.id, error: String(e).slice(0, 200) }); }
    if (deps.paceMs) await new Promise((r) => setTimeout(r, deps.paceMs));
  }
  const [{ n }] = await db.select({ n: dsql<number>`count(*)::int` }).from(papers).where(isNull(papers.s2FetchedAt));
  report.remaining = n;
  return report;
}
```

route.ts (rebuild 패턴 동형): POST body `{ limit?: number }`(기본 10) → `harvestBatch(db, 실 S2 deps, limit)` JSON 반환, try/catch 500. 실 deps의 `paper:`는 `/paper/{s2Id}?fields=FIELDS` 헬퍼(semantic-scholar.ts에 `export async function s2ById(s2Id)` 추가 — s2ByArxivId와 동형 1줄).

- [ ] **Step 3:** 테스트 PASS·전체 그린 → 커밋 `feat: 배치 수확 harvest — 계량·저자·refs·reception·수용곡선 (§2.5)`

---

### Task 7: 운영 — 전량 수확 실행 + 검증 (dev 서버 필요)

- [ ] **Step 1:** 좀비 포트 루틴 → `npm run db:migrate`(0009·0010 적용 — 서버 내린 상태에서) → dev 서버 기동.
- [ ] **Step 2:** `curl.exe -s -X POST http://localhost:3000/api/harvest -H "content-type: application/json" -d "{\"limit\":10}"` 를 remaining 0까지 반복(96편 × paper+refs+reception+years — 대형 논문 years 페이지네이션 포함 총 20~40분, 429 발생 시 65s 대기 후 재개. 배치 리포트 전부 기록).
- [ ] **Step 3: 검증 SQL**:

```sql
select count(*) filter (where citation_count is not null) as with_cc,
       count(*) filter (where citation_years is not null) as with_years,
       count(*) filter (where tldr is not null) as with_tldr from papers;             -- 기대 ≥90
select count(*) from authors where s2_author_id is not null;                          -- 기대 수백+
select count(*) from authors a where not exists (select 1 from paper_authors pa where pa.author_id = a.id); -- 고아(정리 후보) 보고만
select count(*) filter (where cited_title is not null) from paper_references;         -- 기대 ≥5000
select count(*) filter (where is_influential) from paper_reception;                   -- 기대 >0 (구 0)
```

S2 429 잔여 4편(Genie·Llama 2·Illusion of Thinking·YOLO)이 이번에 채워졌는지 개별 확인. 실패 잔여는 s2FetchedAt null로 남아 재호출로 수렴 — 보고.
- [ ] **Step 4:** `POST /api/citations/rebuild` 1회(새 refs 신호로 티어 재계산) — auto·load 분포 보고.
- [ ] **Step 5:** 커밋 없음(운영) — 보고만.

---

### Task 8: 노드 스케일 — citationCount log (§2.1 소비)

**Files:**
- Modify: `src/graph/force-config.ts`, `src/graph/query2.ts`, `src/app/graph/graph3-client.tsx`
- Test: `tests/graph/force-config.test.ts` (추가)

- [ ] **Step 1: 실패하는 테스트**:

```ts
it("nodeRadiusByCitations — log 스케일, 미수확은 degree 폴백", () => {
  expect(nodeRadiusByCitations(null, 4)).toBeCloseTo(nodeRadius(4)); // 폴백
  expect(nodeRadiusByCitations(0, 0)).toBeCloseTo(4);
  const r100 = nodeRadiusByCitations(100, 0), r10k = nodeRadiusByCitations(10000, 0);
  expect(r10k).toBeGreaterThan(r100);
  expect(nodeRadiusByCitations(150000, 0)).toBeLessThanOrEqual(22); // 상한
});
```

- [ ] **Step 2: 구현** — force-config.ts:

```ts
/** 실제 영향력 스케일(§2.1): 4 + log10(1+인용수)×3.5, 상한 22. 미수확(null)은 구 degree 스케일 폴백. */
export function nodeRadiusByCitations(citationCount: number | null, degree: number): number {
  if (citationCount == null) return nodeRadius(degree);
  return Math.min(22, 4 + Math.log10(1 + Math.max(0, citationCount)) * 3.5);
}
```

query2: G2Node에 `citationCount: number | null` + `influentialCitationCount: number | null` 추가(papers select 확장, concept 노드는 null). graph3-client: `nodeRadius(n.degree)` 3곳(paint·pointerArea) → `nodeRadiusByCitations(n.citationCount, n.degree)`, collide 힘도 동일 함수. 발광(RECEPTION_GLOW_MAX 기반)은 `Math.min(1, Math.log10(1 + (n.influentialCitationCount ?? 0)) / 4)` 로 교체(구 reception/30 — 표본 상한 가짜 스케일 제거, 주석 명시).

- [ ] **Step 3:** 전체 그린 → 커밋 `feat: 노드 스케일 = 실제 인용수 log — 표본 상한 가짜 스케일 제거 (§2.1)`

---

### Task 9: 계량 노출 — 라이브러리·논문 상세 (§2.1·§2.4 소비)

**Files:**
- Modify: `src/app/page.tsx`, `src/app/papers/[id]/page.tsx`
- Create: `src/app/papers/[id]/citation-sparkline.tsx`

- [ ] **Step 1:** page.tsx 메타 줄에 인용수 추가(있을 때만): `p.citationCount != null && \`인용 ${p.citationCount.toLocaleString()}\`` 를 meta join 배열에 삽입.
- [ ] **Step 2:** citation-sparkline.tsx (서버 렌더 가능한 순수 SVG):

```tsx
/** 수용 곡선(§2.4): {연도:수} → 40px 높이 미니 막대. 대형 논문은 상위 1만 표본임을 title로 고지. */
export function CitationSparkline({ years }: { years: Record<string, number> }) {
  const entries = Object.entries(years).map(([y, n]) => [Number(y), n] as const).sort((a, b) => a[0] - b[0]);
  if (entries.length === 0) return null;
  const max = Math.max(...entries.map(([, n]) => n));
  const w = 6, gap = 2;
  return (
    <svg width={entries.length * (w + gap)} height={48} title="연도별 인용 유입(대형 논문은 상위 1만 표본)">
      {entries.map(([y, n], i) => (
        <g key={y}>
          <rect x={i * (w + gap)} y={40 - (n / max) * 36} width={w} height={(n / max) * 36} fill="#5b8cff" />
          {(y % 5 === 0 || i === entries.length - 1) && (
            <text x={i * (w + gap)} y={48} fontSize={7} fill="#8a94ad">{String(y).slice(2)}</text>
          )}
        </g>
      ))}
    </svg>
  );
}
```

papers/[id]/page.tsx: 제목 아래 계량 블록 — `인용 N (영향력 M) · 참고문헌 K` + tldr(있으면 인용 블록 스타일) + `<CitationSparkline years={paper.citationYears ?? {}} />`. 기존 페이지 레이아웃·스타일 관례(인라인 스타일)를 읽고 맞출 것.
- [ ] **Step 3:** tsc·전체 그린, dev 서버로 실논문 1편 육안(curl HTML에 값 존재 확인) → 커밋 `feat: 계량 노출 — 라이브러리 인용수·상세 tldr·수용 곡선 (§2.1·§2.4)`

---

### Task 10: 저자 Top10 — /authors (전역+분야별) + 수확 hIndex 패스 (§2.2 소비)

**Files:**
- Create: `src/graph/top-authors.ts`, `src/app/authors/page.tsx`
- Modify: `src/ingest/harvest.ts`(+route), `src/app/page.tsx`(내비 링크)
- Test: `tests/graph/top-authors.test.ts`

- [ ] **Step 1: 실패하는 테스트**:

```ts
it("topAuthors — 코퍼스 논문 수 내림차순(동률은 저자 citationCount), 분야별도 동일 규칙", async () => {
  // 씨앗: 논문 3편(fields로 레인 상이) × 저자 배정 → 전역 top·레인별 top 검증
});
```

- [ ] **Step 2: 구현** — top-authors.ts: paperAuthors⋈authors⋈papers 로드 → TS 집계
  `{ global: Row[], byLane: Record<Lane, Row[]> }`, Row=`{ authorId, name, s2AuthorId, papers: number, hIndex, citationCount }`,
  레인은 laneOfFields(p.fields) ?? OTHER_LANE, 각 목록 상위 10. authors/page.tsx: 서버 컴포넌트로
  전역 표(순위·이름·코퍼스 논문 수·hIndex·총인용) + 레인별 섹션(레인 점 색 = laneHue). page.tsx 내비에 `저자 →`.
- [ ] **Step 3: hIndex 패스** — harvest.ts에 추가:

```ts
/** Top 저자(전역+레인별 합집합 ~80명)만 저자 상세 수확 — 전 저자 크롤 금지(§2.2). */
export async function harvestTopAuthors(db: Db, details: (authorId: string) => Promise<AuthorDetails | null>, paceMs: number): Promise<number>
```

topAuthors 결과의 s2AuthorId 보유자에 s2AuthorDetails → authors.hIndex/paperCount/citationCount/authorFetchedAt 갱신, 처리 수 반환. route: body `{ authors: true }`면 이 패스 실행. 운영: Task 7 완료 후 `curl -d "{\"authors\":true}"` 1회(80콜 ≈ 2분).
- [ ] **Step 4:** 전체 그린·/authors 육안 → 커밋 `feat: 저자 Top10 전역·분야별 + hIndex 수확 패스 (§2.2)`

---

### Task 11: 레인 폴백 — 임베딩 이웃 다수결 (§2.1 보완, 스펙 이탈 명기)

**스펙 이탈(승인 필요 없음 — 근거)**: 스펙 §2.1은 fieldsOfStudy를 레인 힌트로 지목했으나 실측상 S2 분야는
"Computer Science" 수준으로 조야해 7레인 매핑 불가. fieldsOfStudy는 저장·표시만 하고, 레인 폴백은
**semantic 이웃 top-5 다수결**(결정론·기보유 임베딩)로 대체한다.

**Files:**
- Modify: `src/graph/query2.ts` (2패스 레인 추정 — 기존 개념 다수결 자리가 위키 동결로 죽어 있음)
- Test: `tests/graph/query2.test.ts` (추가)

- [ ] **Step 1: 실패하는 테스트** — fields 빈 논문이 semantic 엣지 이웃(top-5 가중 최다 레인)으로 레인을 얻는지.
- [ ] **Step 2: 구현** — loadGraph2 2패스에서 개념 다수결(현재 항상 공집합) 앞에 semantic 이웃 다수결 추가:
  edges(type=semantic)에서 해당 논문의 이웃 상위 5(weight 내림차순)의 레인 최빈값. 개념 다수결 로직은 D-2c까지 잔존(주석).
- [ ] **Step 3:** 전체 그린 → 커밋 `feat: 무필드 논문 레인 = semantic 이웃 다수결 (기타 블랙홀 해소)`

---

### Task 12: 문서·메모리

- [ ] ROADMAP: D-2a 행(구현 완료)·D-2b가 다음임을 명시, D-1 백로그의 "S2 429 잔여 4편"(Task 7 해소 시) 취소선.
- [ ] 메모리 paper-wiki-project.md: D-2a 요약(수치·함정), MEMORY.md 인덱스 갱신.
- [ ] 커밋 `docs: ROADMAP — D-2a 완료(수확·실체)`

---

## Self-Review 결과

**스펙 커버리지(§2 전 항목)**: 2.1→Task 1·2·4·8·9 / 2.2→Task 3·10 / 2.3→Task 1·2·5 / 2.4→Task 2·6·9 /
2.5→Task 6·7(+위생은 실행 메모) / 2.6→Task 4. §9의 "노드 스케일·계량 노출·Top10" 소비 전부 배정.
주기 갱신 *루틴 등록*(크론)은 D-2c §7 몫 — /api/harvest가 그 루틴이 때릴 엔드포인트(여기선 수동).

**플레이스홀더 스캔**: Task 4·5·9의 "기존 패턴을 읽고 동형" 지시는 목 주입 방식·페이지 레이아웃이
세션마다 확정 불가한 지점에 한정(검색 대상 파일 명시) — 허용. 그 외 전 스텝 실코드.

**타입 일관성**: PaperMeta(Task 2) ↔ steps 저장(Task 4)·harvest(Task 6) / ReferenceItem(Task 2) ↔
스텝 spread(Task 5) ↔ 0009 컬럼(Task 1) 명칭 대조 완료. resolveAuthor(Task 3) 시그니처를 Task 6이
그대로 사용. nodeRadiusByCitations(Task 8)만 신설 export — 소비 3곳 명시.

**의존 순서**: 1→2→3→4→5→6→7(운영)→8~11(소비, 상호 독립)→12.
