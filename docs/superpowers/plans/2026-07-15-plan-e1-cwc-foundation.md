# E-1 · CWC 연동 기반 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 새 CWC(paperswithcode.co) API에서 논문별 코드 저장소·태스크·메서드·HF 아티팩트·계량을 수확해 로컬 1급 데이터로 저장한다 (스펙 §2).

**Architecture:** S2 수확과 동형의 "저장 수확" 패턴 — 전역 레이트 게이트+백오프를 가진 `cwcGet`, 순수 매핑 함수(TDD), 멱등 전량 교체 수확(`cwcFetchedAt` 완주 후 기록), `/api/harvest` 분기. CWC 미등록(404)은 실패가 아니라 "없음 확정"으로 완료 처리한다.

**Tech Stack:** Next.js 16 App Router, Drizzle+postgres-js(운영)/PGlite(테스트), Vitest.

---

## 실행 규약 (이 저장소 필수 관례)

- **브랜치**: master에서 `plan-e1-cwc-foundation` 분기.
- **커밋 프로토콜(BOM 사고 3회 재발 방지)**: 커밋 메시지는 반드시 Write 도구로 `.git/CM` 작성 →
  `head -c1 .git/CM | od -An -tu1` 값이 **102**인지 확인(239면 BOM=실패, 재작성) →
  `git commit -F .git/CM`. 트레일러: `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`.
- **금지**: NUL 리터럴, jsonb에 JSON.stringify 문자열(원시 객체만), `git commit -m`(한글 깨짐).
- drizzle `desc()`는 NULLS FIRST — 정렬은 `` sql`... asc nulls first` `` 형태로 명시.
- 테스트 DB(`tests/helpers/db.ts`)는 `drizzle/*.sql`을 그대로 실행 — 마이그레이션 생성만 하면 자동 반영.

## 사전 확보된 API 사실 (2026-07-15 실측 — 서브에이전트는 재조사 불필요)

- Base: `https://paperswithcode.co/api/v1` — 무인증 공개 읽기. **기본 curl UA는 403** —
  브라우저형 UA(`Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126` 확인됨) 필요. Task 1에서 확정.
- `GET /papers/arxiv/{arxivId}?include_resources=true` → 200 JSON:
  `id`(문자열 숫자), `arxiv_id`, `url_abs`, `url_pdf`, `thumbnail_url`, `title`, `abstract`,
  `authors`(문자열 배열), `published`, `tldr`, `semantic_scholar_id`, `trending_score`,
  `repositories[]`{`url`,`owner`,`name`,`num_stars`,`is_official`,`source`,`trending_score`},
  `tasks[]`{`id`,`name`,`slug`}, `methods[]`{`id`,`name`,`slug`}, `successor_papers`,
  `project_pages`, `best_rank`?, `best_metric`?, `dataset_slug`?/`dataset_name`?,
  HF 아티팩트 필드(정확 형태는 Task 1 프로브로 확정 — `hf_username` 흔적 있음). 미등록 arXiv ID → 404.
- `GET /areas/with-tasks/` → `{results:[{id,name,description,tasks:[{id,name,slug,description,
  keywords,parent_id,area_id,level,paper_count,...}]}]}`.
- `GET /methods/?page=N&page_size=100` → `{count:214,next_page,previous_page,results:[{id,name,slug,
  full_name,description,keywords,area_id,introduced_year,source_paper_id,source_url("/paper/1312.4400"
  형태 — arXiv ID 추출 가능),code_snippet_url,image_url}]}`.

## File Structure

- Modify: `src/db/schema.ts` — areas·tasks·paperTasks·methods·paperMethods·paperRepos·paperArtifacts + papers 7컬럼.
- Create: `src/ingest/cwc.ts` — cwcGet(게이트·백오프·UA)+매핑 순수 함수+API 함수. (semantic-scholar.ts와 동형 책임)
- Create: `src/ingest/harvest-cwc.ts` — syncCwcTaxonomy·seedCwcMethods·harvestCwcPaper·harvestCwcBatch.
- Modify: `src/app/api/harvest/route.ts` — `{cwcSync:true}`·`{cwc:true}` 분기.
- Create: `tests/fixtures/cwc/` — 실응답 픽스처 3종(Task 1 산출).
- Test: `tests/ingest/cwc.test.ts`, `tests/ingest/harvest-cwc.test.ts`.

---

### Task 1: 실지 프로브 — UA 확정·픽스처 확보

**Files:** Create: `tests/fixtures/cwc/paper-attention.json`, `tests/fixtures/cwc/areas.json`, `tests/fixtures/cwc/methods-p1.json`

- [ ] **Step 1: 브랜치 생성**

```bash
git checkout master && git checkout -b plan-e1-cwc-foundation
```

- [ ] **Step 2: UA 2종 테스트** — 정직한 UA가 통하면 그것을, 403이면 브라우저형을 채택

```bash
mkdir -p tests/fixtures/cwc
curl -s -o /dev/null -w "%{http_code}\n" -A "PaperWiki/0.1 (personal research library)" "https://paperswithcode.co/api/v1/areas/with-tasks/"
curl -s -o /dev/null -w "%{http_code}\n" -A "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36" "https://paperswithcode.co/api/v1/areas/with-tasks/"
```

Expected: 각각 200 또는 403 — **200이 나온 UA를 기록**하고 이후 모든 요청·`CWC_UA` 상수에 사용.

- [ ] **Step 3: 픽스처 3종 저장** (UA는 Step 2 확정값)

```bash
UA="<Step2에서 200 나온 UA>"
curl -s -A "$UA" "https://paperswithcode.co/api/v1/papers/arxiv/1706.03762?include_resources=true" -o tests/fixtures/cwc/paper-attention.json
curl -s -A "$UA" "https://paperswithcode.co/api/v1/areas/with-tasks/" -o tests/fixtures/cwc/areas.json
curl -s -A "$UA" "https://paperswithcode.co/api/v1/methods/?page=1&page_size=100" -o tests/fixtures/cwc/methods-p1.json
head -c 300 tests/fixtures/cwc/paper-attention.json
```

Expected: 세 파일 모두 유효 JSON(`{"` 시작), paper-attention에 `"repositories":[` 포함.

- [ ] **Step 4: HF 아티팩트 실스키마 확인·기록**

```bash
grep -oE '"(hf_artifacts|artifacts|hf_models|hf_datasets)"[^]]{0,300}' tests/fixtures/cwc/paper-attention.json | head -5
```

Expected: 실제 필드명·형태 출력. **출력을 Task 3의 `toCwcArtifacts` 매핑에 반영**(없거나 빈 배열이면 방어 매핑 그대로 두고 raw 보존).

- [ ] **Step 5: 커밋** — `.git/CM`에 `test: CWC 실응답 픽스처 3종 — UA 확정·아티팩트 스키마 실측` + 트레일러, BOM 확인 후 `git add tests/fixtures/cwc && git commit -F .git/CM`.

### Task 2: 스키마 확장 + 마이그레이션

**Files:** Modify: `src/db/schema.ts`(말미에 추가, papers 테이블에 컬럼 추가) · Test: `tests/db/schema.test.ts`(추가)

- [ ] **Step 1: 실패 테스트 작성** — `tests/db/schema.test.ts`의 기존 describe 아래에 추가:

```ts
describe("CWC 테이블 (E-1 §2)", () => {
  it("tasks·paperTasks·methods·paperRepos·paperArtifacts 왕복", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "1706.03762" }).returning();
    const [area] = await db.insert(areas).values({ cwcId: "6", name: "Audio" }).returning();
    const [task] = await db.insert(tasks).values({
      cwcId: "259", name: "Audio Classification", slug: "audio-classification",
      areaCwcId: "6", level: 0, cwcPaperCount: 63,
    }).returning();
    await db.insert(paperTasks).values({ paperId: p.id, taskId: task.id, isPrimary: true });
    const [m] = await db.insert(methods).values({
      cwcId: "50", name: "Attention", slug: "attention", origin: "cwc", status: "active",
      introducedYear: 2017, sourcePaperArxivId: "1706.03762",
    }).returning();
    await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id, source: "cwc" });
    await db.insert(paperRepos).values({
      paperId: p.id, url: "https://github.com/tensorflow/tensor2tensor",
      owner: "tensorflow", name: "tensor2tensor", stars: 16826, isOfficial: true,
    });
    await db.insert(paperArtifacts).values({
      paperId: p.id, kind: "model", hfId: "org/model-x", url: "https://huggingface.co/org/model-x",
      raw: { anything: true },
    });
    await db.update(papers).set({
      cwcId: "755", thumbnailUrl: "/t.jpg", trendingScore: 1.5,
      bestRank: 3, bestMetric: "BLEU", benchmarkDataset: "WMT14", cwcFetchedAt: new Date(),
    }).where(eq(papers.id, p.id));
    const [got] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(got.cwcId).toBe("755");
    expect(got.bestRank).toBe(3);
    const pt = await db.select().from(paperTasks);
    expect(pt[0].isPrimary).toBe(true);
    const ar = await db.select().from(paperArtifacts);
    expect(ar[0].raw).toEqual({ anything: true });
  });
});
```

임포트에 `areas, tasks, paperTasks, methods, paperMethods, paperRepos, paperArtifacts` 추가.

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/db/schema.test.ts` · Expected: FAIL (`areas` export 없음).

- [ ] **Step 3: 스키마 구현** — `src/db/schema.ts` papers 테이블 안에 추가(기존 계량 컬럼들 근처):

```ts
  // ── CWC(paperswithcode.co) 연동 (E-1 §2) — null=미수확 ──
  cwcId: text("cwc_id"),
  thumbnailUrl: text("thumbnail_url"),
  trendingScore: doublePrecision("trending_score"),
  bestRank: integer("best_rank"),
  bestMetric: text("best_metric"),
  benchmarkDataset: text("benchmark_dataset"),
  cwcFetchedAt: timestamp("cwc_fetched_at"),
```

파일 말미에 테이블 추가(기존 import에 `doublePrecision`·`primaryKey` 등 필요분 보강):

```ts
// ── CWC 분류·자원 (E-1 §2). 계층은 cwcId 문자열로 연결(스냅샷 동기화 대상). ──
export const areas = pgTable("areas", {
  id: uuid("id").primaryKey().defaultRandom(),
  cwcId: text("cwc_id").notNull().unique(),
  name: text("name").notNull(),
  description: text("description"),
});

export const tasks = pgTable("tasks", {
  id: uuid("id").primaryKey().defaultRandom(),
  cwcId: text("cwc_id").notNull().unique(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  description: text("description"),
  areaCwcId: text("area_cwc_id"),
  parentCwcId: text("parent_cwc_id"),
  level: integer("level").notNull().default(0),
  cwcPaperCount: integer("cwc_paper_count"),
});

export const paperTasks = pgTable("paper_tasks", {
  paperId: uuid("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
  taskId: uuid("task_id").notNull().references(() => tasks.id, { onDelete: "cascade" }),
  isPrimary: boolean("is_primary").notNull().default(false), // 지도 섹터 배치용 — CWC 응답 첫 태스크
}, (t) => [primaryKey({ columns: [t.paperId, t.taskId] })]);

// origin=promoted(mentions 승격, E-3)는 cwcId null — CWC 시드와 공존.
export const methods = pgTable("methods", {
  id: uuid("id").primaryKey().defaultRandom(),
  cwcId: text("cwc_id").unique(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  fullName: text("full_name"),
  description: text("description"),
  areaCwcId: text("area_cwc_id"),
  introducedYear: integer("introduced_year"),
  sourcePaperArxivId: text("source_paper_arxiv_id"),
  codeSnippetUrl: text("code_snippet_url"),
  imageUrl: text("image_url"),
  origin: text("origin", { enum: ["cwc", "promoted"] }).notNull().default("cwc"),
  status: text("status", { enum: ["active", "pending"] }).notNull().default("active"),
});

export const paperMethods = pgTable("paper_methods", {
  paperId: uuid("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
  methodId: uuid("method_id").notNull().references(() => methods.id, { onDelete: "cascade" }),
  source: text("source", { enum: ["cwc", "mentions"] }).notNull().default("cwc"),
}, (t) => [primaryKey({ columns: [t.paperId, t.methodId] })]);

export const paperRepos = pgTable("paper_repos", {
  id: uuid("id").primaryKey().defaultRandom(),
  paperId: uuid("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  owner: text("owner"),
  name: text("name"),
  stars: integer("stars"),
  isOfficial: boolean("is_official").notNull().default(false),
  trendingScore: doublePrecision("trending_score"),
});

// HF 아티팩트 — 실스키마 유동(Task 1 실측 반영). raw에 원문 전체 보존.
export const paperArtifacts = pgTable("paper_artifacts", {
  id: uuid("id").primaryKey().defaultRandom(),
  paperId: uuid("paper_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
  kind: text("kind"),
  hfId: text("hf_id"),
  url: text("url"),
  raw: jsonb("raw"),
});
```

- [ ] **Step 4: 마이그레이션 생성** — Run: `npm run db:generate` · Expected: `drizzle/0012_*.sql` 생성. 내용에 7테이블+papers 7컬럼 확인.

- [ ] **Step 5: 테스트 통과 확인** — Run: `npx vitest run tests/db/schema.test.ts` · Expected: PASS (PGlite가 0012 자동 실행).

- [ ] **Step 6: 운영 DB 적용** — Run: `npm run db:migrate` · Expected: 에러 없음.

- [ ] **Step 7: 커밋** — `feat: CWC 스키마 — areas·tasks·methods·repos·artifacts 7테이블+papers 확장 (E-1)`.

### Task 3: cwc.ts 매핑 순수 함수 (픽스처 TDD)

**Files:** Create: `src/ingest/cwc.ts` · Test: `tests/ingest/cwc.test.ts`

- [ ] **Step 1: 실패 테스트 작성** — `tests/ingest/cwc.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { toCwcPaper, toCwcTaxonomy, toCwcMethod, arxivIdFromSourceUrl } from "@/ingest/cwc";

const fx = (f: string) =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), "tests/fixtures/cwc", f), "utf8"));

describe("toCwcPaper — 실응답 매핑 (E-1 §2)", () => {
  it("Attention 픽스처에서 계량·저장소·태스크·메서드를 뽑는다", () => {
    const p = toCwcPaper(fx("paper-attention.json"))!;
    expect(p.cwcId).toBe("755");
    expect(p.arxivId).toBe("1706.03762");
    expect(p.title).toBe("Attention Is All You Need");
    expect(p.repos.length).toBeGreaterThan(0);
    const t2t = p.repos.find((r) => r.name === "tensor2tensor")!;
    expect(t2t.stars).toBeGreaterThan(10000);
    expect(t2t.isOfficial).toBe(true);
    expect(p.tasks.map((t) => t.slug)).toContain("machine-translation");
    expect(p.methods.length).toBeGreaterThan(0);
    expect(p.thumbnailUrl).toMatch(/^\/api\/thumbnails|^https?:/);
  });
  it("paperId 없으면 null", () => {
    expect(toCwcPaper({ title: "x" })).toBeNull();
  });
});

describe("toCwcTaxonomy", () => {
  it("areas 픽스처에서 area·task 평탄 리스트를 만든다", () => {
    const { areas, tasks } = toCwcTaxonomy(fx("areas.json"));
    expect(areas.length).toBeGreaterThan(3);
    const audio = areas.find((a) => a.name === "Audio")!;
    expect(audio.cwcId).toBe("6");
    const ac = tasks.find((t) => t.slug === "audio-classification")!;
    expect(ac.areaCwcId).toBe("6");
    expect(typeof ac.cwcPaperCount).toBe("number");
  });
});

describe("toCwcMethod·arxivIdFromSourceUrl", () => {
  it("methods 픽스처 첫 페이지를 매핑한다", () => {
    const page = fx("methods-p1.json");
    const m = toCwcMethod(page.results[0])!;
    expect(m.cwcId).toBeTruthy();
    expect(m.slug).toBeTruthy();
  });
  it("source_url에서 arXiv ID를 뽑는다", () => {
    expect(arxivIdFromSourceUrl("/paper/1312.4400")).toBe("1312.4400");
    expect(arxivIdFromSourceUrl(null)).toBeNull();
    expect(arxivIdFromSourceUrl("/paper/some-slug-name")).toBeNull(); // 숫자.숫자 형태만
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/ingest/cwc.test.ts` · Expected: FAIL (모듈 없음).

- [ ] **Step 3: 구현** — `src/ingest/cwc.ts`:

```ts
// 새 CWC(paperswithcode.co — HF 재구축) 연동. S2(semantic-scholar.ts)와 동형 책임:
// 게이트+백오프 cwcGet / 순수 매핑 / API 함수. 스펙 §2.
export type CwcRepo = {
  url: string; owner: string | null; name: string | null;
  stars: number | null; isOfficial: boolean; trendingScore: number | null;
};
export type CwcArtifact = { kind: string | null; hfId: string | null; url: string | null; raw: unknown };
export type CwcRef = { cwcId: string; name: string; slug: string };
export type CwcPaper = {
  cwcId: string; arxivId: string | null; title: string; abstract: string | null;
  tldr: string | null; published: string | null; thumbnailUrl: string | null;
  trendingScore: number | null; bestRank: number | null; bestMetric: string | null;
  benchmarkDataset: string | null; semanticScholarId: string | null; urlPdf: string | null;
  repos: CwcRepo[]; tasks: CwcRef[]; methods: CwcRef[]; artifacts: CwcArtifact[];
};

export function toCwcPaper(raw: any): CwcPaper | null {
  if (!raw?.id || !raw?.title) return null;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const repos: CwcRepo[] = (raw.repositories ?? [])
    .filter((r: any) => r?.url)
    .map((r: any) => ({
      url: r.url, owner: r.owner ?? null, name: r.name ?? null,
      stars: num(r.num_stars), isOfficial: !!r.is_official, trendingScore: num(r.trending_score),
    }));
  const refs = (xs: any[]): CwcRef[] =>
    (xs ?? []).filter((t: any) => t?.id && t?.slug).map((t: any) => ({
      cwcId: String(t.id), name: t.name ?? t.slug, slug: t.slug,
    }));
  // HF 아티팩트 — 필드명 유동(Task 1 실측 반영 지점). 후보 키를 순서대로 시도, 원문 보존.
  const artSrc = raw.hf_artifacts ?? raw.artifacts ?? [];
  const artifacts: CwcArtifact[] = (Array.isArray(artSrc) ? artSrc : []).map((a: any) => ({
    kind: a?.type ?? a?.kind ?? null,
    hfId: a?.hf_id ?? a?.id ?? a?.name ?? null,
    url: a?.url ?? null,
    raw: a,
  }));
  return {
    cwcId: String(raw.id), arxivId: raw.arxiv_id ?? null, title: raw.title,
    abstract: raw.abstract ?? null, tldr: raw.tldr ?? null, published: raw.published ?? null,
    thumbnailUrl: raw.thumbnail_url ?? null, trendingScore: num(raw.trending_score),
    bestRank: num(raw.best_rank), bestMetric: raw.best_metric ?? null,
    benchmarkDataset: raw.dataset_name ?? raw.dataset_slug ?? null,
    semanticScholarId: raw.semantic_scholar_id ?? null, urlPdf: raw.url_pdf ?? null,
    repos, tasks: refs(raw.tasks), methods: refs(raw.methods), artifacts,
  };
}

export type CwcArea = { cwcId: string; name: string; description: string | null };
export type CwcTask = {
  cwcId: string; name: string; slug: string; description: string | null;
  areaCwcId: string | null; parentCwcId: string | null; level: number; cwcPaperCount: number | null;
};

export function toCwcTaxonomy(raw: any): { areas: CwcArea[]; tasks: CwcTask[] } {
  const areas: CwcArea[] = []; const tasks: CwcTask[] = [];
  for (const a of raw?.results ?? []) {
    if (!a?.id || !a?.name) continue;
    areas.push({ cwcId: String(a.id), name: a.name, description: a.description ?? null });
    for (const t of a.tasks ?? []) {
      if (!t?.id || !t?.slug) continue;
      tasks.push({
        cwcId: String(t.id), name: t.name ?? t.slug, slug: t.slug,
        description: t.description ?? null,
        areaCwcId: t.area_id != null ? String(t.area_id) : String(a.id),
        parentCwcId: t.parent_id != null ? String(t.parent_id) : null,
        level: typeof t.level === "number" ? t.level : 0,
        cwcPaperCount: typeof t.paper_count === "number" ? t.paper_count : null,
      });
    }
  }
  return { areas, tasks };
}

export function arxivIdFromSourceUrl(sourceUrl: string | null | undefined): string | null {
  const m = sourceUrl?.match(/^\/paper\/(\d{4}\.\d{4,5})(v\d+)?$/);
  return m ? m[1] : null;
}

export type CwcMethod = {
  cwcId: string; name: string; slug: string; fullName: string | null; description: string | null;
  areaCwcId: string | null; introducedYear: number | null; sourcePaperArxivId: string | null;
  codeSnippetUrl: string | null; imageUrl: string | null;
};

export function toCwcMethod(raw: any): CwcMethod | null {
  if (!raw?.id || !raw?.slug) return null;
  return {
    cwcId: String(raw.id), name: raw.name ?? raw.slug, slug: raw.slug,
    fullName: raw.full_name ?? null, description: raw.description ?? null,
    areaCwcId: raw.area_id != null ? String(raw.area_id) : null,
    introducedYear: typeof raw.introduced_year === "number" ? raw.introduced_year : null,
    sourcePaperArxivId: arxivIdFromSourceUrl(raw.source_url),
    codeSnippetUrl: raw.code_snippet_url ?? null, imageUrl: raw.image_url ?? null,
  };
}
```

- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/ingest/cwc.test.ts` · Expected: PASS. (아티팩트 후보 키가 픽스처 실측과 다르면 여기서 매핑을 실측에 맞게 수정.)

- [ ] **Step 5: 커밋** — `feat: CWC 매핑 순수 함수 — paper·taxonomy·method (실응답 픽스처 TDD)`.

### Task 4: cwcGet + API 함수

**Files:** Modify: `src/ingest/cwc.ts`(말미 추가) · Test: `tests/ingest/cwc.test.ts`(추가)

- [ ] **Step 1: 실패 테스트 추가** — `tests/ingest/cwc.test.ts` 말미:

```ts
import { vi, afterEach } from "vitest";
import { cwcPaperByArxiv, cwcAreasWithTasks, cwcMethodsPage } from "@/ingest/cwc";

afterEach(() => vi.unstubAllGlobals());

describe("cwcGet 계열 — UA·404·경로", () => {
  it("cwcPaperByArxiv가 UA를 붙이고 매핑해 돌려준다", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify(fx("paper-attention.json"))));
    vi.stubGlobal("fetch", fetchMock);
    const p = await cwcPaperByArxiv("1706.03762");
    expect(p?.cwcId).toBe("755");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/papers/arxiv/1706.03762?include_resources=true");
    expect((init.headers as Record<string, string>)["User-Agent"]).toBeTruthy();
  });
  it("404면 null (CWC 미등록 — 정상 상태)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nf", { status: 404 })));
    expect(await cwcPaperByArxiv("0000.00000")).toBeNull();
  });
  it("403은 즉시 throw (UA 문제 — 재시도 무의미)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("forbidden", { status: 403 })));
    await expect(cwcPaperByArxiv("1706.03762")).rejects.toThrow("CWC 403");
  });
  it("cwcMethodsPage가 페이지를 매핑한다", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx("methods-p1.json")))));
    const page = await cwcMethodsPage(1);
    expect(page.methods.length).toBeGreaterThan(0);
    expect(page.nextPage === null || typeof page.nextPage === "number").toBe(true);
  });
  it("cwcAreasWithTasks가 계층을 매핑한다", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx("areas.json")))));
    const { areas, tasks } = await cwcAreasWithTasks();
    expect(areas.length).toBeGreaterThan(0);
    expect(tasks.length).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/ingest/cwc.test.ts` · Expected: FAIL (export 없음).

- [ ] **Step 3: 구현** — `src/ingest/cwc.ts` 상단 import·말미 추가:

```ts
import { makeRateGate, retryDelayMs } from "./semantic-scholar";

const CWC_BASE = "https://paperswithcode.co/api/v1";
// 기본 curl UA는 403(07-15 실측) — Task 1에서 확정한 UA로 교체할 것.
const CWC_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
// 문서화된 리밋 없음 — 예의상 ~3rps + 429/5xx 백오프(S2 곡선 재사용).
const cwcGate = makeRateGate(350);
const CWC_MAX_RETRIES = 5;

async function cwcGet(path: string): Promise<any | null> {
  for (let attempt = 0; ; attempt++) {
    await cwcGate();
    const res = await fetch(`${CWC_BASE}${path}`, { headers: { "User-Agent": CWC_UA } });
    if (res.ok) return res.json();
    if (res.status === 404) return null;
    const body = await res.text().catch(() => "");
    if ((res.status === 429 || res.status >= 500) && attempt < CWC_MAX_RETRIES) {
      await new Promise((r) => setTimeout(r, retryDelayMs(attempt)));
      continue;
    }
    throw new Error(`CWC ${res.status}: ${body.slice(0, 200)}`);
  }
}

export async function cwcPaperByArxiv(arxivId: string): Promise<CwcPaper | null> {
  const raw = await cwcGet(`/papers/arxiv/${encodeURIComponent(arxivId)}?include_resources=true`);
  return raw ? toCwcPaper(raw) : null;
}

export async function cwcAreasWithTasks(): Promise<{ areas: CwcArea[]; tasks: CwcTask[] }> {
  const raw = await cwcGet(`/areas/with-tasks/`);
  return toCwcTaxonomy(raw ?? {});
}

export async function cwcMethodsPage(page: number): Promise<{ methods: CwcMethod[]; nextPage: number | null }> {
  const raw = await cwcGet(`/methods/?page=${page}&page_size=100`);
  const methods = ((raw?.results ?? []) as any[])
    .map(toCwcMethod).filter((m): m is CwcMethod => m !== null);
  return { methods, nextPage: typeof raw?.next_page === "number" ? raw.next_page : null };
}
```

`semantic-scholar.ts`의 `retryDelayMs`가 export인지 확인(이미 export — 07-14 백오프 커밋).

- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/ingest/cwc.test.ts` · Expected: PASS.

- [ ] **Step 5: 커밋** — `feat: cwcGet(게이트 350ms·백오프)·arXiv 조회·계층·메서드 페이지 (E-1)`.

### Task 5: 분류 동기화 + 메서드 시드

**Files:** Create: `src/ingest/harvest-cwc.ts` · Test: `tests/ingest/harvest-cwc.test.ts`

- [ ] **Step 1: 실패 테스트 작성** — `tests/ingest/harvest-cwc.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { areas, tasks, methods } from "@/db/schema";
import { syncCwcTaxonomy, seedCwcMethods } from "@/ingest/harvest-cwc";
import type { CwcArea, CwcTask, CwcMethod } from "@/ingest/cwc";

const AREA: CwcArea = { cwcId: "6", name: "Audio", description: "d" };
const TASK: CwcTask = {
  cwcId: "259", name: "Audio Classification", slug: "audio-classification",
  description: "d", areaCwcId: "6", parentCwcId: null, level: 0, cwcPaperCount: 63,
};
const METHOD: CwcMethod = {
  cwcId: "12", name: "1x1 Convolution", slug: "1x1-convolution", fullName: "1x1 Convolution",
  description: "d", areaCwcId: "1", introducedYear: 2013, sourcePaperArxivId: "1312.4400",
  codeSnippetUrl: null, imageUrl: null,
};

describe("syncCwcTaxonomy — upsert 멱등 (E-1 §2)", () => {
  it("두 번 돌려도 1행씩, 이름 변경은 갱신된다", async () => {
    const db = await createTestDb();
    await syncCwcTaxonomy(db, async () => ({ areas: [AREA], tasks: [TASK] }));
    await syncCwcTaxonomy(db, async () => ({
      areas: [{ ...AREA, name: "Audio2" }],
      tasks: [{ ...TASK, cwcPaperCount: 64 }],
    }));
    const as = await db.select().from(areas);
    expect(as).toHaveLength(1);
    expect(as[0].name).toBe("Audio2");
    const ts = await db.select().from(tasks);
    expect(ts).toHaveLength(1);
    expect(ts[0].cwcPaperCount).toBe(64);
  });
});

describe("seedCwcMethods — 페이지네이션·upsert", () => {
  it("전 페이지를 소진하고 멱등이다", async () => {
    const db = await createTestDb();
    const pages: Record<number, { methods: CwcMethod[]; nextPage: number | null }> = {
      1: { methods: [METHOD], nextPage: 2 },
      2: { methods: [{ ...METHOD, cwcId: "13", slug: "conv-13" }], nextPage: null },
    };
    const fetchPage = async (p: number) => pages[p];
    expect(await seedCwcMethods(db, fetchPage)).toBe(2);
    expect(await seedCwcMethods(db, fetchPage)).toBe(2); // 재실행에도 2행 유지
    const ms = await db.select().from(methods);
    expect(ms).toHaveLength(2);
    expect(ms.every((m) => m.origin === "cwc" && m.status === "active")).toBe(true);
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/ingest/harvest-cwc.test.ts` · Expected: FAIL (모듈 없음).

- [ ] **Step 3: 구현** — `src/ingest/harvest-cwc.ts`:

```ts
import { eq, isNull, and, isNotNull, sql as dsql } from "drizzle-orm";
import {
  papers, areas, tasks, methods, paperTasks, paperMethods, paperRepos, paperArtifacts,
} from "@/db/schema";
import type { Db } from "@/db/client";
import type { CwcArea, CwcTask, CwcMethod, CwcPaper } from "./cwc";

/** Area>Task 스냅샷 동기화 — cwcId 기준 upsert, 삭제는 하지 않는다(참조 안정). */
export async function syncCwcTaxonomy(
  db: Db,
  fetchTaxonomy: () => Promise<{ areas: CwcArea[]; tasks: CwcTask[] }>,
): Promise<{ areas: number; tasks: number }> {
  const { areas: as, tasks: ts } = await fetchTaxonomy();
  for (const a of as) {
    await db.insert(areas).values(a).onConflictDoUpdate({
      target: areas.cwcId,
      set: { name: a.name, description: a.description },
    });
  }
  for (const t of ts) {
    await db.insert(tasks).values(t).onConflictDoUpdate({
      target: tasks.cwcId,
      set: {
        name: t.name, slug: t.slug, description: t.description, areaCwcId: t.areaCwcId,
        parentCwcId: t.parentCwcId, level: t.level, cwcPaperCount: t.cwcPaperCount,
      },
    });
  }
  return { areas: as.length, tasks: ts.length };
}

/** CWC 메서드 214종 시드 — cwcId 기준 upsert(promoted는 cwcId null이라 불가침). 반환=총 upsert 수. */
export async function seedCwcMethods(
  db: Db,
  fetchPage: (page: number) => Promise<{ methods: CwcMethod[]; nextPage: number | null }>,
): Promise<number> {
  let page: number | null = 1;
  let total = 0;
  while (page != null) {
    const { methods: ms, nextPage } = await fetchPage(page);
    for (const m of ms) {
      await db.insert(methods).values({ ...m, origin: "cwc", status: "active" }).onConflictDoUpdate({
        target: methods.cwcId,
        set: {
          name: m.name, slug: m.slug, fullName: m.fullName, description: m.description,
          areaCwcId: m.areaCwcId, introducedYear: m.introducedYear,
          sourcePaperArxivId: m.sourcePaperArxivId, codeSnippetUrl: m.codeSnippetUrl,
          imageUrl: m.imageUrl,
        },
      });
      total++;
    }
    page = nextPage;
  }
  return total;
}
```

- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/ingest/harvest-cwc.test.ts` · Expected: PASS.

- [ ] **Step 5: 커밋** — `feat: CWC 분류 동기화·메서드 시드 — cwcId upsert 멱등 (E-1)`.

### Task 6: 논문 수확 (전량 교체·404=완료·cwcFetchedAt 완주 후)

**Files:** Modify: `src/ingest/harvest-cwc.ts` · Test: `tests/ingest/harvest-cwc.test.ts`(추가)

- [ ] **Step 1: 실패 테스트 추가**:

```ts
import { paperTasks, paperMethods, paperRepos, paperArtifacts, papers } from "@/db/schema";
import { harvestCwcPaper, harvestCwcBatch, type CwcHarvestDeps } from "@/ingest/harvest-cwc";
import type { CwcPaper } from "@/ingest/cwc";

const CWC_PAPER: CwcPaper = {
  cwcId: "755", arxivId: "1706.03762", title: "Attention Is All You Need",
  abstract: "a", tldr: "t", published: "2017-06-12", thumbnailUrl: "/thumb.jpg",
  trendingScore: 2.5, bestRank: 3, bestMetric: "BLEU", benchmarkDataset: "WMT14",
  semanticScholarId: "s2x", urlPdf: "https://arxiv.org/pdf/1706.03762",
  repos: [{ url: "https://github.com/tensorflow/tensor2tensor", owner: "tensorflow",
    name: "tensor2tensor", stars: 16826, isOfficial: true, trendingScore: 1.1 }],
  tasks: [
    { cwcId: "6", name: "Machine Translation", slug: "machine-translation" },
    { cwcId: "5", name: "Language Modeling", slug: "language-modeling" },
  ],
  methods: [{ cwcId: "50", name: "Attention", slug: "attention" }],
  artifacts: [{ kind: "model", hfId: "org/m", url: "https://huggingface.co/org/m", raw: { x: 1 } }],
};

describe("harvestCwcPaper (E-1 §2)", () => {
  it("전량 교체·첫 태스크 isPrimary·완주 후 cwcFetchedAt", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "1706.03762" }).returning();
    await harvestCwcPaper(db, { paper: async () => CWC_PAPER }, p.id);
    const [got] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(got.cwcId).toBe("755");
    expect(got.bestRank).toBe(3);
    expect(got.cwcFetchedAt).toBeInstanceOf(Date);
    const pts = await db.select().from(paperTasks);
    expect(pts).toHaveLength(2);
    const prim = pts.filter((x) => x.isPrimary);
    expect(prim).toHaveLength(1); // 응답 첫 태스크만 primary
    expect((await db.select().from(paperRepos))).toHaveLength(1);
    expect((await db.select().from(paperMethods))).toHaveLength(1);
    expect((await db.select().from(paperArtifacts))[0].raw).toEqual({ x: 1 });
    // 재수확 멱등 — 행 수 불변
    await harvestCwcPaper(db, { paper: async () => CWC_PAPER }, p.id);
    expect((await db.select().from(paperTasks))).toHaveLength(2);
  });

  it("404(CWC 미등록)는 실패가 아니라 완료 — cwcFetchedAt 기록·연결 비움", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "9999.00001" }).returning();
    await harvestCwcPaper(db, { paper: async () => null }, p.id);
    const [got] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(got.cwcFetchedAt).toBeInstanceOf(Date);
    expect(got.cwcId).toBeNull();
  });

  it("연결 저장 실패 시 cwcFetchedAt 미기록 (완주 후 원칙)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "1706.03762" }).returning();
    // slug 불변 조건 위반을 강제하기 어렵므로 deps가 던지는 경우로 검증
    const deps: CwcHarvestDeps = { paper: async () => { throw new Error("CWC 500"); } };
    await expect(harvestCwcPaper(db, deps, p.id)).rejects.toThrow("CWC 500");
    const [got] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(got.cwcFetchedAt).toBeNull();
  });
});

describe("harvestCwcBatch", () => {
  it("arxivId 없는 논문은 skipped·remaining에서 제외", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "no-arxiv" }); // arxivId null
    await db.insert(papers).values({ title: "A", arxivId: "1706.03762" });
    const report = await harvestCwcBatch(db, { paper: async () => CWC_PAPER }, 10);
    expect(report.skipped).toBe(1);
    expect(report.done).toBe(1);
    expect(report.remaining).toBe(0); // arxivId null은 대상 아님
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/ingest/harvest-cwc.test.ts` · Expected: FAIL.

- [ ] **Step 3: 구현** — `harvest-cwc.ts` 말미 추가:

```ts
export type CwcHarvestDeps = { paper: (arxivId: string) => Promise<CwcPaper | null> };
export type CwcHarvestReport = {
  done: number; skipped: number; failed: { id: string; error: string }[]; remaining: number;
};

/** 한 논문의 CWC 전량 재수확 — 멱등(전량 교체). 404=미등록 확정(완료로 기록).
 * cwcFetchedAt은 연결 저장까지 전부 성공한 뒤에만(S2 수확과 동일 원칙). */
export async function harvestCwcPaper(db: Db, deps: CwcHarvestDeps, paperId: string): Promise<void> {
  const [p] = await db.select().from(papers).where(eq(papers.id, paperId));
  if (!p?.arxivId) throw new Error("no arxivId");
  const meta = await deps.paper(p.arxivId);
  if (!meta) {
    // CWC에 없는 논문 — 정상 상태. 연결을 비우고 완료로 기록해 재수확 큐에서 뺀다.
    await db.transaction(async (tx) => {
      await tx.delete(paperTasks).where(eq(paperTasks.paperId, paperId));
      await tx.delete(paperMethods).where(eq(paperMethods.paperId, paperId));
      await tx.delete(paperRepos).where(eq(paperRepos.paperId, paperId));
      await tx.delete(paperArtifacts).where(eq(paperArtifacts.paperId, paperId));
      await tx.update(papers).set({ cwcFetchedAt: new Date() }).where(eq(papers.id, paperId));
    });
    return;
  }
  await db.update(papers).set({
    cwcId: meta.cwcId, thumbnailUrl: meta.thumbnailUrl, trendingScore: meta.trendingScore,
    bestRank: meta.bestRank, bestMetric: meta.bestMetric, benchmarkDataset: meta.benchmarkDataset,
  }).where(eq(papers.id, paperId));
  // 태스크·메서드 lazy upsert(동기화 선행이 전제지만 신규 항목 방어) 후 id 확보
  const taskIds: string[] = [];
  for (const t of meta.tasks) {
    const [row] = await db.insert(tasks)
      .values({ cwcId: t.cwcId, name: t.name, slug: t.slug })
      .onConflictDoUpdate({ target: tasks.cwcId, set: { name: t.name } })
      .returning({ id: tasks.id });
    taskIds.push(row.id);
  }
  const methodIds: string[] = [];
  for (const m of meta.methods) {
    const [row] = await db.insert(methods)
      .values({ cwcId: m.cwcId, name: m.name, slug: m.slug, origin: "cwc", status: "active" })
      .onConflictDoUpdate({ target: methods.cwcId, set: { name: m.name } })
      .returning({ id: methods.id });
    methodIds.push(row.id);
  }
  await db.transaction(async (tx) => {
    await tx.delete(paperTasks).where(eq(paperTasks.paperId, paperId));
    for (const [i, tid] of taskIds.entries()) {
      await tx.insert(paperTasks).values({ paperId, taskId: tid, isPrimary: i === 0 })
        .onConflictDoNothing();
    }
    await tx.delete(paperMethods).where(eq(paperMethods.paperId, paperId));
    for (const mid of methodIds) {
      await tx.insert(paperMethods).values({ paperId, methodId: mid, source: "cwc" })
        .onConflictDoNothing();
    }
    await tx.delete(paperRepos).where(eq(paperRepos.paperId, paperId));
    if (meta.repos.length) {
      await tx.insert(paperRepos).values(meta.repos.map((r) => ({ ...r, paperId })));
    }
    await tx.delete(paperArtifacts).where(eq(paperArtifacts.paperId, paperId));
    if (meta.artifacts.length) {
      await tx.insert(paperArtifacts).values(meta.artifacts.map((a) => ({ ...a, paperId })));
    }
    await tx.update(papers).set({ cwcFetchedAt: new Date() }).where(eq(papers.id, paperId));
  });
}

/** cwcFetchedAt 오래된(null 우선) 순 — arxivId 보유 논문만 대상. 재호출 수렴. */
export async function harvestCwcBatch(db: Db, deps: CwcHarvestDeps, limit: number): Promise<CwcHarvestReport> {
  const targets = await db
    .select({ id: papers.id, arxivId: papers.arxivId })
    .from(papers)
    .orderBy(dsql`${papers.cwcFetchedAt} asc nulls first`)
    .limit(limit);
  const report: CwcHarvestReport = { done: 0, skipped: 0, failed: [], remaining: 0 };
  for (const t of targets) {
    if (!t.arxivId) { report.skipped++; continue; }
    try {
      await harvestCwcPaper(db, deps, t.id);
      report.done++;
    } catch (e) {
      report.failed.push({ id: t.id, error: String(e).slice(0, 200) });
    }
  }
  const [{ n }] = await db
    .select({ n: dsql<number>`count(*)::int` })
    .from(papers)
    .where(and(isNull(papers.cwcFetchedAt), isNotNull(papers.arxivId)));
  report.remaining = n;
  return report;
}
```

- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/ingest/harvest-cwc.test.ts` · Expected: PASS.

- [ ] **Step 5: 커밋** — `feat: CWC 논문 수확 — 전량 교체·404=미등록 확정·cwcFetchedAt 완주 후 (E-1)`.

### Task 7: /api/harvest 분기 + 백필 실행 + 검증

**Files:** Modify: `src/app/api/harvest/route.ts`

- [ ] **Step 1: 분기 추가** — import에 `syncCwcTaxonomy, seedCwcMethods, harvestCwcBatch`(from `@/ingest/harvest-cwc`)와 `cwcAreasWithTasks, cwcMethodsPage, cwcPaperByArxiv`(from `@/ingest/cwc`) 추가. `authors` 분기 아래에:

```ts
    if (body?.cwcSync === true) {
      const taxonomy = await syncCwcTaxonomy(db, cwcAreasWithTasks);
      const methodsSeeded = await seedCwcMethods(db, cwcMethodsPage);
      return NextResponse.json({ ...taxonomy, methodsSeeded });
    }

    if (body?.cwc === true) {
      const limit = typeof body?.limit === "number" ? body.limit : 20;
      const report = await harvestCwcBatch(db, { paper: cwcPaperByArxiv }, limit);
      return NextResponse.json(report);
    }
```

- [ ] **Step 2: 타입·전체 테스트** — Run: `npx tsc --noEmit && npx vitest run` · Expected: 클린·전부 PASS.

- [ ] **Step 3: 커밋** — `feat: /api/harvest cwcSync·cwc 분기 (E-1)`.

- [ ] **Step 4: 분류 동기화 실행** (dev 서버 기동 상태에서)

```bash
curl -s -X POST http://localhost:3000/api/harvest -H 'content-type: application/json' -d '{"cwcSync":true}'
```

Expected: `{"areas":<수>,"tasks":<수백>,"methodsSeeded":214}` 근방.

- [ ] **Step 5: 96편 백필** — remaining 0까지 반복:

```bash
curl -s -X POST http://localhost:3000/api/harvest -H 'content-type: application/json' -d '{"cwc":true,"limit":30}'
```

Expected: 3~4회 호출로 `"remaining":0`. failed가 남으면 재호출(멱등)·에러 확인.

- [ ] **Step 6: 검증 SQL**

```bash
docker exec ah-db-1 psql -U paperwiki -d paperwiki -c "
SELECT count(*) FILTER (WHERE cwc_fetched_at IS NOT NULL) AS harvested,
       count(*) FILTER (WHERE cwc_id IS NOT NULL) AS on_cwc,
       count(*) FILTER (WHERE thumbnail_url IS NOT NULL) AS with_thumb
FROM papers WHERE arxiv_id IS NOT NULL;
SELECT (SELECT count(*) FROM paper_repos) repos,
       (SELECT count(*) FROM paper_tasks) ptasks,
       (SELECT count(*) FROM paper_methods) pmethods,
       (SELECT count(*) FROM paper_artifacts) artifacts,
       (SELECT count(*) FROM tasks) tasks,
       (SELECT count(*) FROM methods) methods;
SELECT p.title, r.name, r.stars, r.is_official FROM paper_repos r
JOIN papers p ON p.id = r.paper_id ORDER BY r.stars DESC NULLS LAST LIMIT 5;"
```

Expected: harvested=arXiv 보유 전수, repos·ptasks 수백 행, 스팟체크 스타 수가 실제와 유사.

- [ ] **Step 7: ROADMAP 갱신 + 최종 커밋** — ROADMAP "현재 상태"에 CWC 수확 완료 한 줄, 논의 대기의 E-1을 완료 표시. 커밋 `feat: E-1 백필 완료 — CWC 코드·태스크·메서드·아티팩트 실데이터 (검증 SQL 통과)`.

---

## Self-Review 결과

- 스펙 §2 커버리지: 수확 스텝(T3·4·6)·계층 동기화(T5)·테이블(T2)·papers 확장(T2)·HF 보강 2순위(스코프 밖 명시)·크론 편입(E-4 몫, ROADMAP 기록) — 갭 없음.
- 타입 일관성: `CwcPaper`·`CwcHarvestDeps`·`cwcPaperByArxiv` 명칭 전 태스크 일치 확인.
- UA·아티팩트 스키마 유동 지점은 Task 1 실측이 Task 3·4를 확정 — 플레이스홀더 아님(방어 매핑+raw 보존 코드 제공).
