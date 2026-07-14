# D-2b 확장 루프·뷰어 2.0(1군) 구현 플랜

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 참고문헌 탭·인용 따라 수집·빈틈 패널(스펙 §3·§5)과 뷰어 2.0 1군(§3.4·§3.5 — textmap·인용 팝오버·참조 미리보기·지도 점화 링크)을 구현해 "원문에서 주변으로 확장" 루프를 완성한다.

**Architecture:** 데이터 뷰 함수(TDD) → API 라우트(rebuild/reconcile 관례) → 서버 컴포넌트 UI → 뷰어 오버레이(수동 E2E 관행). 수집은 기존 fetch_pdf 파이프라인 재사용(+URL 폴백). 뷰어는 `C:\Claude\Pdfreader`(참조 구현 — features/links.js·textmap.js)를 로직 원천으로 React 포팅.

**Tech Stack:** Next.js 16 · react-pdf-highlighter 8.0.0-rc.0(pdfjs-dist 4.4.168) · Drizzle · PGlite(Vitest).

**실행 전제:** D-2a(plan-d2a-harvest-entities) master 병합 후 새 브랜치 `plan-d2b-collect-viewer`에서. 수확(§2.5)이 부분 상태여도 전 태스크 실행 가능 — 실체 데이터 없는 항목은 "표시만"으로 자연 강등, 수확이 차오르면 자동으로 풍성해진다.

**공통 규율:** 커밋 메시지는 Write 도구로 `.git/CM` 작성 → `git commit -F .git/CM`, 첫 바이트 102 확인(**239면 BOM=실패, 재작성**), 트레일러 `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`. jsonb 파라미터는 원시 값/sql.json만.

---

### Task 1: 참고문헌 뷰 함수 + GET /api/papers/[id]/references (TDD)

**Files:**
- Create: `src/citations/references-view.ts`, `src/app/api/papers/[id]/references/route.ts`
- Test: `tests/citations/references-view.test.ts`

- [ ] **Step 1: 실패하는 테스트** (PGlite, tests/helpers/db.ts):

```ts
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, paperReferences, citations } from "@/db/schema";
import { paperReferencesView } from "@/citations/references-view";

describe("paperReferencesView — 3상태·코퍼스 매칭·티어 동반 (§3.1)", () => {
  it("코퍼스 보유(in_corpus, 티어 동반) > 수집 가능 > 표시만 순으로 정렬한다", async () => {
    const db = await createTestDb();
    const [reader] = await db.insert(papers).values({ title: "Reader", s2Id: "R", publicationDate: "2020-06" }).returning();
    const [known] = await db.insert(papers).values({ title: "Known", s2Id: "K", arxivId: "1706.03762", publicationDate: "2017-06" }).returning();
    await db.insert(citations).values({ citingId: reader.id, citedId: known.id, tier: "load", grade: 2, origin: "local", status: "auto", signals: { mentionCount: 4 } });
    await db.insert(paperReferences).values([
      { paperId: reader.id, citedS2Id: "K", citedTitle: "Known", citedCitationCount: 100 },
      { paperId: reader.id, citedS2Id: "X1", citedTitle: "Collectable OA", citedCitationCount: 900, citedOpenAccessPdfUrl: "https://oa/x1" },
      { paperId: reader.id, citedS2Id: "X2", citedArxivId: "2001.00001", citedTitle: "Collectable arXiv", citedCitationCount: 50 },
      { paperId: reader.id, citedS2Id: "X3", citedTitle: "Info only", citedCitationCount: 5000 },
    ]);
    const rows = await paperReferencesView(db, reader.id);
    expect(rows.map((r) => r.state)).toEqual(["in_corpus", "collectable", "collectable", "info_only"]);
    expect(rows[0]).toMatchObject({ corpusPaperId: known.id, tier: "load", grade: 2, mentionCount: 4 });
    // 수집 가능끼리는 인용수 내림차순 (OA 900 > arXiv 50)
    expect(rows[1].citedTitle).toBe("Collectable OA");
  });
  it("citedArxivId로도 코퍼스 매칭한다(S2 ID 불일치 대비)", async () => { /* known을 arxivId로만 매칭시키는 변형 */ });
});
```

- [ ] **Step 2: FAIL 확인** → **Step 3: 구현**:

```ts
import { eq } from "drizzle-orm";
import { papers, paperReferences, citations } from "@/db/schema";
import type { Db } from "@/db/client";

export type RefState = "in_corpus" | "collectable" | "info_only";
export type ReferenceRow = {
  citedS2Id: string | null; citedArxivId: string | null;
  citedTitle: string | null; citedYear: number | null; citedAuthors: string[];
  citedCitationCount: number | null; citedOpenAccessPdfUrl: string | null;
  state: RefState;
  corpusPaperId: string | null;                       // in_corpus일 때
  tier: "load" | "nominal" | null; grade: number; mentionCount: number; // citations 동반(§3.4 팝오버 뱃지)
};

/** 논문의 참고문헌을 3상태로 (§3.1). 정렬: in_corpus → 나머지 인용수 내림차순(동률은 collectable 우선). */
export async function paperReferencesView(db: Db, paperId: string): Promise<ReferenceRow[]> {
  const refs = await db.select().from(paperReferences).where(eq(paperReferences.paperId, paperId));
  const corpus = await db.select({ id: papers.id, s2Id: papers.s2Id, arxivId: papers.arxivId }).from(papers);
  const byS2 = new Map(corpus.filter((p) => p.s2Id).map((p) => [p.s2Id!, p.id]));
  const byArxiv = new Map(corpus.filter((p) => p.arxivId).map((p) => [p.arxivId!, p.id]));
  const cites = await db.select().from(citations).where(eq(citations.citingId, paperId));
  const citeOf = new Map(cites.map((c) => [c.citedId, c]));
  const rows = refs.map((r) => {
    const matched = (r.citedS2Id && byS2.get(r.citedS2Id)) || (r.citedArxivId && byArxiv.get(r.citedArxivId)) || null;
    const c = matched ? citeOf.get(matched) : undefined;
    const sig = (c?.signals ?? {}) as Record<string, unknown>;
    const state: RefState = matched ? "in_corpus" : (r.citedArxivId || r.citedOpenAccessPdfUrl) ? "collectable" : "info_only";
    return {
      citedS2Id: r.citedS2Id, citedArxivId: r.citedArxivId, citedTitle: r.citedTitle, citedYear: r.citedYear,
      citedAuthors: r.citedAuthors ?? [], citedCitationCount: r.citedCitationCount,
      citedOpenAccessPdfUrl: r.citedOpenAccessPdfUrl, state,
      corpusPaperId: matched, tier: c?.tier ?? null, grade: c?.grade ?? 0,
      mentionCount: typeof sig.mentionCount === "number" ? sig.mentionCount : 0,
    };
  });
  const rank = { in_corpus: 0, collectable: 1, info_only: 1 } as const; // 미보유끼리는 인용수 우선
  return rows.sort((a, b) => rank[a.state] - rank[b.state]
    || (b.citedCitationCount ?? -1) - (a.citedCitationCount ?? -1)
    || (a.state === "collectable" ? -1 : 0) - (b.state === "collectable" ? -1 : 0));
}
```

라우트: GET → `paperReferencesView(db, params.id)` JSON, try/catch 500 (reconcile GET 관례).
- [ ] **Step 4:** 전체 vitest·tsc 그린 → 커밋 `feat: 참고문헌 3상태 뷰 — 코퍼스 매칭·티어 동반 (§3.1)`

---

### Task 2: 수집 코어 + POST /api/papers/collect (TDD)

**Files:**
- Create: `src/ingest/collect.ts`, `src/app/api/papers/collect/route.ts`
- Test: `tests/ingest/collect.test.ts`

- [ ] **Step 1: 실패하는 테스트**: (a) arXiv 후보 → papers 행(kind external·status processing·arxivId·제목 스텁) + fetch_pdf 잡 생성, 반환 "queued"+paperId (b) 이미 코퍼스(s2Id 일치) → "exists"+기존 id, 행 미생성 (c) openAccessPdfUrl만 있는 후보 → openAccessPdfUrl 저장+queued (d) 식별자 없음 → "not_collectable".
- [ ] **Step 2: 구현**:

```ts
import { eq, or } from "drizzle-orm";
import { papers, ingestJobs } from "@/db/schema";
import type { Db } from "@/db/client";

export type CollectInput = { s2Id?: string | null; arxivId?: string | null; title?: string | null; openAccessPdfUrl?: string | null };
export type CollectResult = { result: "queued" | "exists" | "not_collectable"; paperId?: string };

/** 인용 따라 수집(§3.2): 중복이면 기존을 가리키고, 수집 가능하면 external 논문 + fetch_pdf 잡을 만든다.
 * PDF 원천은 arXiv 또는 S2 openAccessPdf뿐(§3.3 저작권). 제목은 스텁 — metadata 스텝이 S2로 확정한다. */
export async function collectPaper(db: Db, input: CollectInput): Promise<CollectResult> {
  const conds = [];
  if (input.arxivId) conds.push(eq(papers.arxivId, input.arxivId));
  if (input.s2Id) conds.push(eq(papers.s2Id, input.s2Id));
  if (conds.length) {
    const [dup] = await db.select({ id: papers.id }).from(papers).where(conds.length > 1 ? or(...conds) : conds[0]);
    if (dup) return { result: "exists", paperId: dup.id };
  }
  if (!input.arxivId && !input.openAccessPdfUrl) return { result: "not_collectable" };
  const [row] = await db.insert(papers).values({
    kind: "external", status: "processing",
    title: input.title ?? null, arxivId: input.arxivId ?? null, s2Id: input.s2Id ?? null,
    openAccessPdfUrl: input.openAccessPdfUrl ?? null,
  }).returning();
  await db.insert(ingestJobs).values({ paperId: row.id, step: "fetch_pdf" });
  return { result: "queued", paperId: row.id };
}
```

라우트: POST body=CollectInput(간단 검증: 문자열 or null) → collectPaper, "not_collectable"은 400. 
- [ ] **Step 3:** 전체 그린 → 커밋 `feat: 인용 따라 수집 — collectPaper·/api/papers/collect (§3.2)`

---

### Task 3: fetch_pdf URL 폴백 (openAccessPdf 수집)

**Files:**
- Modify: `src/ingest/steps.ts`(fetch_pdf), `src/ingest/fetch-pdf.ts`(또는 신규 fetchPdfFromUrl)
- Test: `tests/ingest/steps-fetch-pdf.test.ts` (추가)

- [ ] **Step 1: 실패하는 테스트**: arxivId null·openAccessPdfUrl 보유 논문 → fetch_pdf 스텝이 deps.fetchPdfUrl(url) 경로로 저장·extract 큐잉. 둘 다 없으면 기존대로 throw.
- [ ] **Step 2: 구현**: StepDeps에 `fetchPdfUrl: (url: string) => Promise<Uint8Array>` 추가(실구현: fetch → 4xx/5xx throw → Uint8Array; content-type이 pdf가 아니면 throw "not a pdf"). fetch_pdf 스텝: `paper.arxivId ? deps.fetchPdf(paper.arxivId) : paper.openAccessPdfUrl ? deps.fetchPdfUrl(paper.openAccessPdfUrl) : throw`. makeSteps 실 deps 배선.
- [ ] **Step 3:** 전체 그린 → 커밋 `feat: fetch_pdf openAccessPdf URL 폴백 — 비-arXiv 수집 (§3.2)`

---

### Task 4: 참고문헌 탭 UI + 빈틈 패널 (§3.1·§5.1)

**Files:**
- Create: `src/app/papers/[id]/references-tab.tsx`(클라 — [+수집] 버튼 상태), `src/citations/gaps.ts`, `src/app/gaps/page.tsx`
- Modify: `src/app/papers/[id]/page.tsx`(탭 섹션), `src/app/page.tsx`(내비 "빈틈 →")
- Test: `tests/citations/gaps.test.ts`

- [ ] **Step 1(빈틈 TDD)**: `citationGaps(db, limit=10)` — 코퍼스 밖(cited_s2_id·cited_arxiv_id 모두 코퍼스 미매칭) 참고문헌을 cited_s2_id로 group by, `citers`=distinct paper_id 수 내림차순, 대표 필드(max citedTitle 등) 동반. 테스트: 3편이 공통 인용하는 X가 1위, 코퍼스 보유 K는 제외.
- [ ] **Step 2(UI)**: references-tab.tsx — `ReferenceRow[]`를 받아 렌더: in_corpus는 `<Link>`+티어 뱃지(계보 카드 뱃지와 동일 스타일: 하중×N/명목/본문 N회), collectable은 [+ 수집] 버튼(POST /api/papers/collect → "queued"면 "수집 중…" 비활성, "exists"면 링크로 교체), info_only는 회색. papers/[id]/page.tsx가 paperReferencesView 결과를 내려줌(섹션 제목 "참고문헌 N"). /gaps 페이지: citationGaps 표(제목·연도·인용수·"코퍼스 N편이 인용")+[+수집](같은 버튼 컴포넌트 재사용), 홈 내비 링크.
- [ ] **Step 3:** 전체 그린 + curl로 두 페이지 200 → 커밋 `feat: 참고문헌 탭·빈틈 패널 — 3상태·[+수집] (§3.1·§5.1)`

---

### Task 5: textmap 포팅 (뷰어 기초 인덱스, TDD)

**Files:**
- Create: `src/viewer/textmap.ts`
- Test: `tests/viewer/textmap.test.ts`

- [ ] **Step 1:** 참조 구현 `C:\Claude\Pdfreader\textmap.js`를 **읽고** TS로 포팅(외부 의존 0 유지). 공개 계약: `buildTextMap(items: TextItem[]): TextMap` — TextItem={str, x, y, w, h}(pdfjs getTextContent 항목에서 호출부가 변환), TextMap={text, flat, lower, items(오프셋 부여), itemAt(offset), rectsForRange(start,end), sentences()}.
- [ ] **Step 2: 테스트**(합성 items로): 오프셋 연속성·itemAt 이진탐색 경계·rectsForRange 다중 줄·sentences 약어("et al.") 미분리. 4케이스+.
- [ ] **Step 3:** 전체 그린 → 커밋 `feat: viewer textmap — Pdfreader 텍스트 인덱스 TS 포팅 (§3.5 1군)`

---

### Task 6: 뷰어 인용 팝오버 (§3.4 — 수동 E2E 관행)

**Files:**
- Create: `src/app/papers/[id]/citation-popover.tsx`, `src/app/papers/[id]/link-layer.tsx`
- Modify: `src/app/papers/[id]/pdf-viewer.tsx`(오버레이 장착), `src/app/papers/[id]/viewer-shell.tsx`(references 데이터 전달)

> 캔버스/DOM은 수동 E2E 관행 — 게이트: tsc + 기존 테스트 + 근거 주석 + curl 스모크.
> **참조 구현 필독**: C:\Claude\Pdfreader\features\links.js (wireInternalLink·isInReferences·entryForPosition·showCitationCard). 로직 시멘틱을 유지하며 React로 포팅한다.

- [ ] **Step 1(링크 수집)**: link-layer.tsx — 페이지 렌더 후 `pdfDocument.getPage(n)` → `page.getAnnotations()` → Link 서브타입 중 내부 dest 보유만 절대배치 `<a>` 오버레이(viewport 좌표 변환은 links.js 방식). 외부 URL 링크는 기본 동작 유지.
- [ ] **Step 2(참고문헌 판정·항목 추출)**: 클릭 시 `pdfDocument.getDestination`/`getPageIndex`로 목적지 해석 → 목적지 페이지 textContent(textmap)에서 "References" 헤딩 이후인지 판정(links.js isInReferences 동형) → 목적지 y 이하의 항목 텍스트 블록 추출(entryForPosition 동형: 다음 항목 시작 전까지).
- [ ] **Step 3(매칭·카드)**: 추출 텍스트를 (a) 번호 `[n]`이면 references 배열 인덱스 대응 시도 (b) 아니면 제목 지문 포함 매칭(normalizeFingerprint 재사용 — citedTitle들과 대조). 매칭 결과로 citation-popover.tsx 렌더:
  - in_corpus: 제목·연도 + **티어 뱃지(하중×grade/명목·본문 N회 — Task 1 데이터)** + "논문 보기"(/papers/id) + "지도에서 점화"(/graph?focus=id — Task 8)
  - collectable: 제목·연도·저자·인용수 + [+ 수집](Task 4 버튼 재사용) + 원문 링크(arXiv abs 또는 oa URL)
  - info_only: 실체 표시만. 매칭 실패: 추출 원문 텍스트 그대로 + "식별 불가" 표기.
  - 팝오버는 클릭 위치 기준 고정 배치, 외부 클릭/Esc로 닫힘. 기본 점프 동작은 팝오버 열림으로 대체(§3.4 — 스캔본 등 주석 없는 PDF는 자연히 미적용).
- [ ] **Step 4:** tsc·기존 테스트 그린, dev 서버에서 arXiv 논문 1편 열어 팝오버 콘솔 오류 없음 확인(육안 최종 검증은 사용자 E2E 목록에 등재) → 커밋 `feat: 뷰어 인용 팝오버 — 티어 뱃지·실체 카드·[+수집] (§3.4)`

---

### Task 7: 참조 미리보기 — Figure/Table 호버 미니 렌더 (§3.5 1군 ③)

**Files:**
- Modify: `src/app/papers/[id]/link-layer.tsx`

- [ ] links.js showRegionPreview 동형 포팅: 내부 링크 중 참고문헌 구간이 **아닌** 목적지(Figure/Table/식/섹션)는 320ms 호버 시 대상 영역을 오프스크린 캔버스에 2x 렌더·크롭(최대 높이 300px)해 미니 프리뷰 표시, 캐시(Map, 상한 50 clear). 클릭은 기존 점프 유지.
- [ ] tsc·기존 테스트 그린 → 커밋 `feat: 참조 미리보기 — Figure·Table 호버 미니 렌더 (§3.5)`

---

### Task 8: /graph focus 파라미터 — "지도에서 점화" 진입점

**Files:**
- Modify: `src/app/graph/page.tsx`(searchParams 전달), `src/app/graph/graph3-client.tsx`

- [ ] graph3-client에 `initialFocusId?: string` prop: 마운트 후 좌표 준비(fgReady+엔진 안정) 시 해당 노드를 `setSelected`(점화)하고 `centerAt(x, y, 800)`. 노드 부재 시 무시. page.tsx가 `searchParams.focus`를 내려줌.
- [ ] tsc·기존 테스트 그린, curl `/graph?focus=<실존id>` 200 → 커밋 `feat: /graph?focus= — 외부 진입 점화 (§3.4 연동)`

---

### Task 9: 문서·메모리

- [ ] ROADMAP: D-2b 행(구현 완료)·사용자 E2E 목록에 뷰어 항목 추가(팝오버 3상태·미리보기·focus 진입), D-2c가 다음임을 명시.
- [ ] 메모리: D-2b 요약(함정·실측), MEMORY.md 갱신.
- [ ] 커밋 `docs: ROADMAP — D-2b 완료(확장 루프·뷰어 1군)`

---

## Self-Review 결과

**스펙 커버리지**: §3.1(탭)→Task 1·4 / §3.2(수집)→Task 2·3 / §3.3(저작권)→Task 2 주석·원천 제한 /
§3.4(팝오버)→Task 6(+8 지도 진입) / §3.5 1군→Task 5·6·7 / §5.1(빈틈)→Task 4. §5.2(recommendations)는
후순위 명시대로 제외(D-2c 또는 후속). 2군(피인용 하이라이트·약어→mentions)은 D-2c 몫 — 범위 밖.

**플레이스홀더 스캔**: Task 6·7은 참조 구현 파일을 로직 원천으로 명시(캔버스·DOM 수동 E2E 관행 — D-1
Task 14~17 전례). 나머지 태스크는 실코드/실테스트.

**타입 일관성**: ReferenceRow(Task 1) ↔ 탭·팝오버 소비(Task 4·6) / CollectInput·CollectResult(Task 2) ↔
버튼(Task 4)·라우트 / textmap 계약(Task 5) ↔ Task 6 소비. citations 뱃지 스타일은 lineage-card.tsx의
기존 뱃지와 동일 문법 재사용.

**의존 순서**: 1→2→3→4(1·2 소비), 5→6(5 소비)→7(6의 레이어 확장), 8 독립, 9 마지막.
