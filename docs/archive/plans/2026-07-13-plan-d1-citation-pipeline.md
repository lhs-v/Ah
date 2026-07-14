# 플랜 D-1: 결정론 인용 파이프라인 + 나이테 잉크 3.1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 인용의 신원을 결정론 3층 키로 로컬 확정(S2 공백 10편 해소)하고, 신호 스택으로 하중/명목 2티어를 판정하며, 나이테 지도가 시간 존중 라우팅·테이퍼·시대 띠·3층 눈금·링 슬라이드로 인용을 그리게 한다.

**Architecture:** 두 층. **(A) 데이터** — `src/citations/` 신설(구조화 층→탐지→마커→티어→빌더 순수 사슬 + DB 통합), 스키마 0008(citations·citation_mentions·isInfluential·intents[]), edges의 citation 소스를 citations로 교체, 대사 인박스(/reconcile). **(B) 시각** — view3에 극좌표 라우팅·테이퍼·눈금 순수 기하 추가, graph3-client의 링크 렌더 전면 교체(linkCanvasObject 상시화)·호버 0악장·시대 띠·드래그 투영. 데이터 층을 먼저 완성해 시각이 tier를 바로 소비한다(스펙 §10 순서).

**Tech Stack:** Next.js 16, TypeScript strict ESM, Drizzle+postgres-js, PGlite(테스트), Vitest, react-force-graph-2d, S2 Graph API(신호 보강), qwen(회색지대 — 이 플랜에선 큐 적립까지만).

**스펙:** `docs/superpowers/specs/2026-07-13-citation-wiki-redesign.md` §2(파이프라인)·§3~5(시각)·§8(인박스·뱃지)

---

## File Structure

**데이터 층 (Task 1–12):**
- `src/db/schema.ts` (수정) — `citations`·`citationMentions` 신설, `paperReferences`에 `intents jsonb`·`isInfluential`, `paperReception`에 `isInfluential`.
- `drizzle/0008_*.sql` + meta 2종 (신규) — **3파일 전부 커밋**(0006 사고 방지).
- `src/ingest/semantic-scholar.ts` (수정) — references fields에 `isInfluential` 추가, `ReferenceItem`이 intents 배열·isInfluential 운반, `ReceptionItem`에 isInfluential.
- `src/ingest/steps.ts` (수정) — references·reception 저장에 새 필드 반영.
- `src/citations/structure.ts` (신규) — 본문 구조화 층: References 구역 위치·제목 지문 정규화·문장 분할·섹션 판정. **위키 2.0(플랜 D-2)과 공유되는 주춧돌.**
- `src/citations/detect.ts` (신규) — 3층 키 탐지(arXiv ID > 제목 지문 > 퍼지+성+연도).
- `src/citations/markers.ts` (신규) — 마커 매핑(번호식 세그먼트·저자-연도 역탐지)·멘션 문장 수집.
- `src/citations/tier.ts` (신규) — 신호→하중/명목 판정·등급(1~3)·삼각형 이중조건 할인.
- `src/citations/build.ts` (신규) — 코퍼스 배치 빌더(탐지→citations upsert→마커→멘션→신호 조인→티어).
- `src/graph/edges.ts` (수정) — citationEdges를 citations(auto|approved) 소스로 교체.
- `src/graph/query2.ts` (수정) — G2Link에 `tier`·`grade` 노출.
- `src/app/api/citations/rebuild/route.ts` (신규) — 배치 빌더 트리거(운영용 POST).
- `src/app/api/reconcile/route.ts` + `validate.ts` (신규) — probable 목록 GET·승인/거절 POST.
- `src/app/reconcile/page.tsx` (신규) — 대사 인박스.
- `scripts/refetch-references.mjs` (신규) — S2 references 96편 재수집(intents[]·isInfluential 백필).
- 테스트: `tests/citations/{structure,detect,markers,tier,build}.test.ts`, `tests/api/reconcile.test.ts`, 기존 `tests/graph/*`·`tests/ingest/*` 보정.

**시각 층 (Task 13–18):**
- `src/graph/view3.ts` (수정) — `routeCitationPath`·`pathPointAt`·`taperWidths`·`tickLevels`·`projectToRing` 순수 기하.
- `src/app/graph/graph3-client.tsx` (수정) — 링크 렌더 전면 교체·호버·시대 띠·눈금 3층·드래그.
- `src/graph/lineage.ts` + `src/app/graph/lineage-card.tsx` (수정) — 신호 뱃지.
- `tests/graph/view3.test.ts` (추가).

**문서 (Task 19):** ROADMAP·메모리.

---

## Task 1: 스키마 0008 — citations·citation_mentions + 신호 컬럼

**Files:**
- Modify: `src/db/schema.ts` (paperReferences 블록 교체 + edgeInsights 앞에 신설 2테이블, paperReception에 1컬럼)

- [ ] **Step 1: paperReferences·paperReception에 신호 컬럼 추가**

`src/db/schema.ts`의 `paperReferences` 정의에서 `intent: text("intent"),` 다음에 추가:

```ts
  // S2 신호 보강(스펙 §2.4): intents 배열 전체 보존(구 intent 단수는 호환 유지 — intents[0]와 동치),
  // isInfluential은 S2 영향력 인용 분류기 출력(references fields에 추가 요청, 2.6절 백필).
  intents: jsonb("intents").$type<string[]>().notNull().default([]),
  isInfluential: boolean("is_influential").notNull().default(false),
```

`paperReception`의 `intent: text("intent"),` 다음에 추가:

```ts
  // 인바운드 영향력 신호 — 종전엔 상위 30 샘플 정렬에만 쓰고 버렸다(스펙 §2.4 개선)
  isInfluential: boolean("is_influential").notNull().default(false),
```

- [ ] **Step 2: citations·citation_mentions 테이블 신설**

`edgeInsights` 정의 **앞**에 삽입:

```ts
// 방향 있는 인용 쌍의 1급 진실 (스펙 §2.7). edges의 citation 타입은 여기서 파생 재계산된다.
// 신원(citing→cited)은 결정론 3층 키로 확정 — LLM 무관. 복합 PK가 쌍 중복을 차단(서로게이트 id 금지
// — 이중 PK DDL 사고 전례).
export const citations = pgTable(
  "citations",
  {
    citingId: uuid("citing_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    citedId: uuid("cited_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    tier: text("tier", { enum: ["load", "nominal"] }).notNull().default("nominal"),
    // 하중 근거 신호 스냅숏 { influential, intents, mentionCount, sections, triangleImplied, matchKey, llmVerdict? }
    signals: jsonb("signals").$type<Record<string, unknown>>().notNull().default({}),
    origin: text("origin", { enum: ["local", "s2", "both"] }).notNull(),
    // auto=1·2층 키 확정 / pending=3층(퍼지) 제안 대기 / approved·rejected=사용자 판정 (§2.2)
    status: text("status", { enum: ["auto", "pending", "approved", "rejected"] }).notNull(),
    grade: integer("grade").notNull().default(0), // 하중 신호 개수 0~3 (시각 3등급, §3.3)
    createdAt: timestamp("created_at").notNull().defaultNow(),
    decidedAt: timestamp("decided_at"),
  },
  (t) => [primaryKey({ columns: [t.citingId, t.citedId] })],
);

// 마커 매핑 증거 문장 (스펙 §2.3). 실패는 행 부재로 표현 — 연결(citations)은 독립 유지.
export const citationMentions = pgTable(
  "citation_mentions",
  {
    citingId: uuid("citing_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    citedId: uuid("cited_id").notNull().references(() => papers.id, { onDelete: "cascade" }),
    ord: integer("ord").notNull(), // 본문 등장 순서
    sentence: text("sentence").notNull(),
    section: text("section").notNull(), // method|experiment|related|intro|other (structure.ts 판정)
  },
  (t) => [primaryKey({ columns: [t.citingId, t.citedId, t.ord] })],
);
```

- [ ] **Step 3: 마이그레이션 생성·적용·3파일 확인**

Run: `npx drizzle-kit generate` 후 생성된 `drizzle/0008_*.sql`을 Read로 열어
`CREATE TABLE "citations"`(PRIMARY KEY 절이 **1개**인지!)·`"citation_mentions"`·ALTER 4건을 확인.
Run: `npx drizzle-kit migrate`
Expected: 적용 성공. `git status --short drizzle/`에 sql+snapshot+journal 3파일.

- [ ] **Step 4: 타입 체크 + 커밋**

Run: `npx tsc --noEmit` → PASS.

```bash
git add src/db/schema.ts drizzle/
git commit -m "feat: 0008 citations·citation_mentions + isInfluential·intents[] (인용 재설계 §2.7)"
```

---

## Task 2: S2 수집 확장 — isInfluential·intents 배열 보존

**Files:**
- Modify: `src/ingest/semantic-scholar.ts:64-95`
- Modify: `src/ingest/steps.ts` (references 스텝의 저장·reception 스텝의 저장)
- Test: 기존 `tests/ingest/*` 관련 테스트 보정 (references/reception 파싱 테스트가 있으면 필드 추가)

- [ ] **Step 1: ReferenceItem·s2References 확장**

`semantic-scholar.ts`에서:

```ts
export type ReferenceItem = {
  citedS2Id: string | null;
  citedArxivId: string | null;
  intent: string | null;        // 호환: intents[0]
  intents: string[];            // 배열 전체 보존 (§2.4 — 구현은 첫 값만 취하던 유실 수리)
  isInfluential: boolean;
};

export async function s2References(s2Id: string): Promise<ReferenceItem[]> {
  const raw = await s2Get(
    `/paper/${s2Id}/references?fields=intents,isInfluential,citedPaper.paperId,citedPaper.externalIds&limit=1000`,
  );
  const data: any[] = raw?.data ?? [];
  return data
    .filter((r) => r?.citedPaper?.paperId || r?.citedPaper?.externalIds?.ArXiv)
    .map((r) => ({
      citedS2Id: r.citedPaper?.paperId ?? null,
      citedArxivId: r.citedPaper?.externalIds?.ArXiv ?? null,
      intent: r.intents?.[0] ?? null,
      intents: Array.isArray(r.intents) ? r.intents : [],
      isInfluential: !!r.isInfluential,
    }));
}
```

`ReceptionItem` 타입에 `isInfluential: boolean;` 추가, `s2CitationContexts`의 map에
`isInfluential: !!c.isInfluential,` 추가(이미 fields에 요청 중 — 정렬에만 쓰고 버리던 값 저장).

- [ ] **Step 2: steps.ts 저장 반영**

references 스텝의 insert(150행 부근 `items.map((i) => ({ ...i, paperId }))`)는 스프레드라
새 필드가 자동 저장된다 — **확인만**. reception 스텝의 insert에 `isInfluential: item.isInfluential,`
추가(reception 스텝 본문에서 items 매핑부를 Read로 확인 후 반영).

- [ ] **Step 3: 전체 테스트 + 타입**

Run: `npx tsc --noEmit` 그리고 `npx vitest run`
Expected: 기존 ingest 테스트 중 ReferenceItem 형태를 단언하는 곳이 있으면 새 필드 기본값으로 보정. 전부 PASS.

- [ ] **Step 4: 커밋**

```bash
git add src/ingest/semantic-scholar.ts src/ingest/steps.ts tests/
git commit -m "feat: S2 신호 보강 — references isInfluential 요청·intents 배열 보존·reception 영향력 저장 (§2.4)"
```

---

## Task 3: 본문 구조화 층 (structure.ts) — 공유 주춧돌

**Files:**
- Create: `src/citations/structure.ts`
- Test: `tests/citations/structure.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
import { describe, it, expect } from "vitest";
import { locateReferences, normalizeFingerprint, splitSentences, sectionAt, buildSectionMap } from "@/citations/structure";

describe("locateReferences — 마지막 References 헤딩 이후", () => {
  it("본문 중간의 'references' 언급이 아니라 마지막 헤딩을 잡는다", () => {
    const t = "intro references are cited...\nMethod...\nReferences\n[1] A. B. Title one. 2020.";
    const start = locateReferences(t);
    expect(t.slice(start)).toContain("[1] A. B.");
    expect(t.slice(start)).not.toContain("Method");
  });
  it("헤딩이 없으면 null", () => {
    expect(locateReferences("no refs section at all")).toBeNull();
  });
});

describe("normalizeFingerprint — 제목 지문", () => {
  it("소문자·비영숫자 제거·공백 접기", () => {
    expect(normalizeFingerprint("Attention Is All You Need!")).toBe("attentionisallyouneed");
  });
  it("하이픈 줄바꿈 접합 (PDF 추출 아티팩트)", () => {
    expect(normalizeFingerprint("Trans- former Networks")).toBe("transformernetworks");
  });
  it("악센트 아티팩트에 관용 (Man´e → mane)", () => {
    expect(normalizeFingerprint("Man´e")).toBe("mane");
  });
});

describe("splitSentences", () => {
  it("마침표·물음표 경계로 나누되 약어(et al.)는 안 자른다", () => {
    const s = splitSentences("We adopt X (Qi et al., 2023). It works well. Why? Because.");
    expect(s).toHaveLength(4);
    expect(s[0]).toContain("Qi et al., 2023");
  });
});

describe("sectionAt — 위치→섹션", () => {
  const text = "Abstract\nblah\n1 Introduction\nintro text\n3 Method\nwe adopt\n5 Experiments\nresults\nReferences\n[1] x";
  const map = buildSectionMap(text);
  it("방법·실험·서론을 가른다", () => {
    expect(sectionAt(map, text.indexOf("we adopt"))).toBe("method");
    expect(sectionAt(map, text.indexOf("results"))).toBe("experiment");
    expect(sectionAt(map, text.indexOf("intro text"))).toBe("intro");
  });
  it("헤딩 불검출 구간은 other", () => {
    expect(sectionAt(buildSectionMap("plain text only"), 3)).toBe("other");
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/citations/structure.test.ts`
Expected: FAIL — 모듈 없음.

- [ ] **Step 3: 구현**

`src/citations/structure.ts`:

```ts
/** 본문 구조화 층 — 인용 파이프라인(§2)과 위키 2.0 멘션(§6)이 공유하는 주춧돌.
 * 전부 순수 함수: fullText는 PDF 추출물이라 지저분함을 전제로 관용적으로 판정한다. */

export type Section = "intro" | "method" | "experiment" | "related" | "other";
export type SectionMap = { start: number; section: Section }[]; // start 오름차순

/** 마지막 'References' 헤딩의 직후 인덱스. 없으면 null. (역방향 탐색 — 본문 언급 오탐 방지) */
export function locateReferences(fullText: string): number | null {
  const idx = fullText.toLowerCase().lastIndexOf("references");
  if (idx < 0) return null;
  return idx + "references".length;
}

/** 제목 지문: 하이픈 줄바꿈 접합 → 소문자 → 유니코드 결합부호·비영숫자 제거 → 공백 제거.
 * 대조는 지문 부분열 포함으로 한다(2층 키, §2.1). */
export function normalizeFingerprint(s: string): string {
  return s
    .replace(/-\s+/g, "") // "Trans- former" → "Transformer"
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

const ABBREV = /\b(et al|e\.g|i\.e|cf|vs|fig|eq|sec|no|vol|pp)\.$/i;

/** 문장 분할 — 약어 뒤 마침표는 경계로 보지 않는다. 완벽할 필요 없음(증거 문장 추출용). */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  let buf = "";
  for (const piece of text.split(/(?<=[.?!])\s+/)) {
    buf = buf ? `${buf} ${piece}` : piece;
    if (ABBREV.test(buf.trimEnd())) continue; // 약어로 끝났으면 다음 조각과 이어붙임
    out.push(buf.trim());
    buf = "";
  }
  if (buf.trim()) out.push(buf.trim());
  return out.filter(Boolean);
}

const SECTION_HEADINGS: [RegExp, Section][] = [
  [/^\s*(\d+\.?\s*)?(introduction)\b/im, "intro"],
  [/^\s*(\d+\.?\s*)?(related works?|background)\b/im, "related"],
  [/^\s*(\d+\.?\s*)?(methods?|approach|model|architecture)\b/im, "method"],
  [/^\s*(\d+\.?\s*)?(experiments?|results|evaluation)\b/im, "experiment"],
];

/** 헤딩 위치를 모아 구간 지도를 만든다. 헤딩이 하나도 없으면 전체 other. */
export function buildSectionMap(fullText: string): SectionMap {
  const marks: SectionMap = [{ start: 0, section: "other" }];
  for (const [re, section] of SECTION_HEADINGS) {
    // 같은 헤딩이 여러 번(목차 등) 나올 수 있어 전역 탐색 — 각 등장을 구간 시작으로
    const g = new RegExp(re.source, "gim");
    for (const m of fullText.matchAll(g)) marks.push({ start: m.index!, section });
  }
  return marks.sort((a, b) => a.start - b.start);
}

export function sectionAt(map: SectionMap, pos: number): Section {
  let cur: Section = "other";
  for (const m of map) {
    if (m.start > pos) break;
    cur = m.section;
  }
  return cur;
}
```

- [ ] **Step 4: 통과 확인 + 커밋**

Run: `npx vitest run tests/citations/structure.test.ts` → PASS (8 tests)

```bash
git add src/citations/structure.ts tests/citations/structure.test.ts
git commit -m "feat: 본문 구조화 층 — References 위치·제목 지문·문장 분할·섹션 지도 (§2.3 공유 주춧돌)"
```

---

## Task 4: 3층 키 탐지 (detect.ts)

**Files:**
- Create: `src/citations/detect.ts`
- Test: `tests/citations/detect.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
import { describe, it, expect } from "vitest";
import { detectCitation, type CorpusPaperKey } from "@/citations/detect";

const transformer: CorpusPaperKey = {
  id: "T", title: "Attention Is All You Need", arxivId: "1706.03762",
  firstAuthorSurname: "Vaswani", year: 2017,
};
const nerf: CorpusPaperKey = { id: "N", title: "NeRF", arxivId: "2003.08934", firstAuthorSurname: "Mildenhall", year: 2020 };

describe("detectCitation — 결정론 3층 키", () => {
  it("1층: 항목 내 arXiv ID면 certain (스타일 무관)", () => {
    const refs = "J. Doe. Some survey. arXiv preprint arXiv:1706.03762, 2017.";
    expect(detectCitation(transformer, refs)).toMatchObject({ hit: true, key: "arxiv", certainty: "certain" });
  });
  it("2층: 정규화 제목 지문 부분열이면 certain (줄바꿈 하이픈 관용)", () => {
    const refs = "A. Vaswani et al. Attention is all\nyou need. In NeurIPS, 2017.";
    expect(detectCitation(transformer, refs)).toMatchObject({ hit: true, key: "title", certainty: "certain" });
  });
  it("3층: 지문이 깨져도 성+연도 동반이면 probable", () => {
    const refs = "Vaswani, A., et al. Attentlon is a1l you need (OCR 오염). 2017."; // 지문 불일치 유도
    const r = detectCitation(transformer, refs);
    expect(r).toMatchObject({ hit: true, key: "fuzzy", certainty: "probable" });
  });
  it("짧은 제목은 지문 단독 통과 금지 — 성+연도 없으면 미탐", () => {
    const refs = "Nerf guns are fun toys. 1999."; // 'nerf' 부분열이지만 무관
    expect(detectCitation(nerf, refs).hit).toBe(false);
  });
  it("아무 키도 없으면 미탐", () => {
    expect(detectCitation(transformer, "Unrelated entry. 2010.").hit).toBe(false);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/citations/detect.test.ts` → FAIL

- [ ] **Step 3: 구현**

`src/citations/detect.ts`:

```ts
import { normalizeFingerprint } from "./structure";

export type CorpusPaperKey = {
  id: string;
  title: string;
  arxivId: string | null;
  firstAuthorSurname: string | null;
  year: number | null; // 출판 연도 (publicationDate 앞 4자리)
};
export type DetectResult =
  | { hit: false }
  | { hit: true; key: "arxiv" | "title" | "fuzzy"; certainty: "certain" | "probable" };

const SHORT_FP = 12; // 지문이 이보다 짧으면(예: "nerf") 단독 통과 금지 — 오탐 폭탄 방지(§2.1 실측 근거)

/** refsText(References 구역 전체)에서 코퍼스 논문 1편의 인용 여부를 판정한다.
 * 파싱이 아니라 탐지: 항목 경계를 몰라도 된다(§2.1). */
export function detectCitation(paper: CorpusPaperKey, refsText: string): DetectResult {
  // 1층: arXiv ID — 문자열 동등성, 오탐 0
  if (paper.arxivId && refsText.includes(paper.arxivId)) return { hit: true, key: "arxiv", certainty: "certain" };

  const fp = normalizeFingerprint(paper.title);
  const refsFp = normalizeFingerprint(refsText);
  const surname = paper.firstAuthorSurname ? normalizeFingerprint(paper.firstAuthorSurname) : null;
  const hasSurname = !!surname && refsFp.includes(surname);
  const hasYear = paper.year != null && refsText.includes(String(paper.year));

  // 2층: 제목 지문 부분열 — 짧은 지문은 성+연도 동반 필수(certain 유지: 3중 일치는 사실상 확정)
  if (fp.length > 0 && refsFp.includes(fp)) {
    if (fp.length >= SHORT_FP) return { hit: true, key: "title", certainty: "certain" };
    if (hasSurname && hasYear) return { hit: true, key: "title", certainty: "certain" };
    return { hit: false };
  }

  // 3층: 퍼지 — 제목 토큰 다수 일치 + 성 + 연도 전부 동반해야 probable(제안 큐행)
  if (hasSurname && hasYear && fuzzyTitleHit(paper.title, refsText)) {
    return { hit: true, key: "fuzzy", certainty: "probable" };
  }
  return { hit: false };
}

/** 제목 단어(4자+) 중 70% 이상이 근처에 등장하는지 — 조잡해도 됨(최종 판정은 사용자, §2.2) */
function fuzzyTitleHit(title: string, refsText: string): boolean {
  const words = title.toLowerCase().split(/\W+/).filter((w) => w.length >= 4);
  if (words.length === 0) return false;
  const hay = refsText.toLowerCase();
  const hits = words.filter((w) => hay.includes(w.slice(0, Math.max(4, w.length - 2)))).length; // 어미 관용
  return hits / words.length >= 0.7;
}
```

- [ ] **Step 4: 통과 확인 + 커밋**

Run: `npx vitest run tests/citations/detect.test.ts` → PASS (5 tests)

```bash
git add src/citations/detect.ts tests/citations/detect.test.ts
git commit -m "feat: 결정론 3층 키 인용 탐지 — arXiv ID·제목 지문·퍼지+성+연도 (§2.1)"
```

---

## Task 5: 마커 매핑 (markers.ts)

**Files:**
- Create: `src/citations/markers.ts`
- Test: `tests/citations/markers.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
import { describe, it, expect } from "vitest";
import { findNumericRefNumber, numericMarkerRegex, authorYearRegex, collectMentions } from "@/citations/markers";
import { buildSectionMap } from "@/citations/structure";

describe("findNumericRefNumber — 번호식 항목 번호 역추출", () => {
  const refs = "[1] A. Layer norm. 2016. [2] B. Vaswani et al. Attention is all you need. 2017. [3] C. Other.";
  it("지문이 든 항목의 번호를 찾는다 (브래킷식)", () => {
    expect(findNumericRefNumber(refs, "attentionisallyouneed")).toBe(2);
  });
  it("마침표식(LNCS '2.')도 지원", () => {
    const lncs = "1. Abadi, M. TensorFlow. 2016. 2. Vaswani, A. Attention is all you need. 2017.";
    expect(findNumericRefNumber(lncs, "attentionisallyouneed")).toBe(2);
  });
  it("없으면 null", () => {
    expect(findNumericRefNumber(refs, "notthere")).toBeNull();
  });
});

describe("numericMarkerRegex — 본문 [n] 계열", () => {
  it("[12]·[3, 12]·[10–14] 전부 매치", () => {
    const re = numericMarkerRegex(12);
    expect("as in [12]").toMatch(re);
    expect("works [3, 12] show").toMatch(re);
    expect("range [10–14] and [10-14]").toMatch(re);
    expect("not [121]").not.toMatch(numericMarkerRegex(12) /* 121 오탐 금지 */);
  });
});

describe("authorYearRegex — 저자-연도 역탐지", () => {
  it("(Vaswani et al., 2017)·Vaswani et al. (2017)·접미사 2023a", () => {
    const re = authorYearRegex("Vaswani", 2017);
    expect("shown in (Vaswani et al., 2017)").toMatch(re);
    expect("Vaswani et al. (2017) propose").toMatch(re);
    const reSuffix = authorYearRegex("Qi", 2023, "a");
    expect("PP (Qi et al., 2023a)").toMatch(reSuffix);
    expect("(Qi et al., 2023b)").not.toMatch(reSuffix);
  });
});

describe("collectMentions — 마커 등장 문장 수집(섹션 태그)", () => {
  const body = "1 Introduction\nPrior work [2] exists. 3 Method\nWe adopt attention [2]. It scales. 5 Experiments\nWe beat [2].";
  it("문장·섹션·순서를 모은다", () => {
    const map = buildSectionMap(body);
    const out = collectMentions(body, map, numericMarkerRegex(2));
    expect(out).toHaveLength(3);
    expect(out[1]).toMatchObject({ section: "method" });
    expect(out[1].sentence).toContain("We adopt attention");
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/citations/markers.test.ts` → FAIL

- [ ] **Step 3: 구현**

`src/citations/markers.ts`:

```ts
import { normalizeFingerprint, splitSentences, sectionAt, type SectionMap, type Section } from "./structure";

export type Mention = { sentence: string; section: Section; ord: number };

/** 번호식 References에서 지문이 든 항목의 번호. 브래킷 [n]과 마침표 n. 둘 다 지원.
 * 항목 경계 = 다음 번호 토큰 직전까지. 못 찾으면 null(저자-연도식이거나 세그먼트 실패). */
export function findNumericRefNumber(refsText: string, titleFp: string): number | null {
  const tokens = [...refsText.matchAll(/\[(\d{1,3})\]|(?:^|\s)(\d{1,3})\.\s+(?=[A-Z])/g)];
  if (tokens.length < 2) return null; // 번호식이 아니라고 판단
  for (let i = 0; i < tokens.length; i++) {
    const n = parseInt(tokens[i][1] ?? tokens[i][2], 10);
    const start = tokens[i].index!;
    const end = i + 1 < tokens.length ? tokens[i + 1].index! : refsText.length;
    if (normalizeFingerprint(refsText.slice(start, end)).includes(titleFp)) return n;
  }
  return null;
}

/** 본문 마커: [12] · [3, 12] · [10–14]/[10-14] 범위 포함. 자리수 경계로 121 오탐 방지. */
export function numericMarkerRegex(n: number): RegExp {
  // 나열: [ 앞뒤 아무 조합에서 \b n \b / 범위: [a–b]에 n이 포함되는지는 collectMentions에서 확장
  return new RegExp(`\\[[^\\]]*\\b${n}\\b[^\\]]*\\]`);
}

/** 저자-연도: (Surname et al., 2017[a]) · Surname et al. (2017[a]) · (Surname, 2017) 관용. */
export function authorYearRegex(surname: string, year: number, suffix = ""): RegExp {
  const s = surname.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const y = `${year}${suffix}`;
  return new RegExp(
    `(\\(${s}(?:\\s+et\\s+al\\.?,?|,)\\s*${y}(?![a-z0-9])\\)|${s}\\s+et\\s+al\\.?\\s*\\(${y}(?![a-z0-9])\\))`,
    "i",
  );
}

/** 마커가 등장하는 문장 수집. 범위 마커([10–14])는 정규식이 못 잡으므로 여기서 확장 검사한다. */
export function collectMentions(bodyText: string, map: SectionMap, marker: RegExp): Mention[] {
  const out: Mention[] = [];
  let pos = 0;
  let ord = 0;
  for (const sentence of splitSentences(bodyText)) {
    const at = bodyText.indexOf(sentence, pos);
    pos = at >= 0 ? at + sentence.length : pos;
    if (marker.test(sentence) || rangeHit(sentence, marker)) {
      out.push({ sentence, section: sectionAt(map, Math.max(0, at)), ord: ord++ });
    }
  }
  return out;
}

/** [10–14]·[10-14] 범위 안에 marker의 번호가 드는지 — marker 소스에서 번호를 복원해 검사 */
function rangeHit(sentence: string, marker: RegExp): boolean {
  const nMatch = marker.source.match(/\\b(\d+)\\b/);
  if (!nMatch) return false;
  const n = parseInt(nMatch[1], 10);
  for (const m of sentence.matchAll(/\[(\d{1,3})\s*[–-]\s*(\d{1,3})\]/g)) {
    const a = parseInt(m[1], 10), b = parseInt(m[2], 10);
    if (n >= Math.min(a, b) && n <= Math.max(a, b)) return true;
  }
  return false;
}
```

- [ ] **Step 4: 통과 확인 + 커밋**

Run: `npx vitest run tests/citations/markers.test.ts` → PASS (6 tests)

```bash
git add src/citations/markers.ts tests/citations/markers.test.ts
git commit -m "feat: 마커 매핑 — 번호식 세그먼트·저자-연도 역탐지·멘션 문장 수집 (§2.3)"
```

---

## Task 6: 티어 판정 (tier.ts)

**Files:**
- Create: `src/citations/tier.ts`
- Test: `tests/citations/tier.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
import { describe, it, expect } from "vitest";
import { decideTier, computeTriangleImplied, MENTION_STRONG_COUNT } from "@/citations/tier";

const base = { influential: false, intents: [] as string[], mentionCount: 0, sections: [] as string[], triangleImplied: false };

describe("decideTier — 하중/명목 판정식 (§2.4)", () => {
  it("isInfluential 단독으로 하중 (grade 1)", () => {
    expect(decideTier({ ...base, influential: true })).toMatchObject({ tier: "load", grade: 1, needsLlm: false });
  });
  it("methodology intent로 하중", () => {
    expect(decideTier({ ...base, intents: ["methodology", "background"] }).tier).toBe("load");
  });
  it("멘션 강함: 방법 섹션 등장 또는 횟수≥임계", () => {
    expect(decideTier({ ...base, mentionCount: 1, sections: ["method"] }).tier).toBe("load");
    expect(decideTier({ ...base, mentionCount: MENTION_STRONG_COUNT, sections: ["intro"] }).tier).toBe("load");
  });
  it("신호 3개 전부면 grade 3", () => {
    const r = decideTier({ influential: true, intents: ["methodology"], mentionCount: 5, sections: ["method"], triangleImplied: true });
    expect(r).toMatchObject({ tier: "load", grade: 3 });
  });
  it("삼각형 할인은 이중 조건 — 빗변이어도 신호 있으면 하중 유지", () => {
    expect(decideTier({ ...base, influential: true, triangleImplied: true }).tier).toBe("load");
  });
  it("빗변 + 신호 전무 = 명목 확정(LLM 불필요 — 구조·증거 모두 부정)", () => {
    expect(decideTier({ ...base, triangleImplied: true })).toMatchObject({ tier: "nominal", needsLlm: false });
  });
  it("빗변 아님 + 신호 전무 + 멘션 증거도 없음 = 명목이되 회색지대 표시", () => {
    expect(decideTier(base)).toMatchObject({ tier: "nominal", needsLlm: true });
  });
});

describe("computeTriangleImplied", () => {
  it("A→C가 A→B→C로 도달 가능하면 빗변", () => {
    const pairs = [["A", "B"], ["B", "C"], ["A", "C"]] as [string, string][];
    const tri = computeTriangleImplied(pairs);
    expect(tri.has("A|C")).toBe(true);
    expect(tri.has("A|B")).toBe(false);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/citations/tier.test.ts` → FAIL

- [ ] **Step 3: 구현**

`src/citations/tier.ts`:

```ts
export const MENTION_STRONG_COUNT = 3; // 초기값 — 운용 보정 대상 (스펙 §11)

export type TierSignals = {
  influential: boolean;
  intents: string[];
  mentionCount: number;
  sections: string[]; // citation_mentions의 section 집합
  triangleImplied: boolean;
};
export type TierResult = { tier: "load" | "nominal"; grade: number; needsLlm: boolean };

/** 하중 = influential ∨ methodology ∨ 멘션 강함. grade = 성립 신호 수(1~3, 시각 §3.3).
 * 삼각형은 단독 판정 금지(이중 조건): 빗변 && 신호 전무일 때만 명목 확정.
 * needsLlm: 신호도 없고 구조 증거(빗변)도 없어 판단 근거가 진공인 회색지대만 true. */
export function decideTier(s: TierSignals): TierResult {
  const sigInfluential = s.influential;
  const sigMethod = s.intents.includes("methodology");
  const sigMention = s.sections.some((x) => x === "method" || x === "experiment") || s.mentionCount >= MENTION_STRONG_COUNT;
  const grade = [sigInfluential, sigMethod, sigMention].filter(Boolean).length;
  if (grade > 0) return { tier: "load", grade, needsLlm: false };
  // 신호 전무: 빗변이면 명목 확정(구조+증거 모두 부정 — §2.4 이중 조건 충족), 아니면 회색지대
  return { tier: "nominal", grade: 0, needsLlm: !s.triangleImplied };
}

/** 방향쌍 목록에서 "A→C가 A→B→C 2홉으로도 도달되는" 빗변 집합("citing|cited" 키). */
export function computeTriangleImplied(pairs: [string, string][]): Set<string> {
  const out = new Set<string>();
  const outAdj = new Map<string, Set<string>>();
  for (const [a, b] of pairs) {
    if (!outAdj.has(a)) outAdj.set(a, new Set());
    outAdj.get(a)!.add(b);
  }
  for (const [a, c] of pairs) {
    for (const b of outAdj.get(a) ?? []) {
      if (b !== c && outAdj.get(b)?.has(c)) { out.add(`${a}|${c}`); break; }
    }
  }
  return out;
}
```

- [ ] **Step 4: 통과 확인 + 커밋**

Run: `npx vitest run tests/citations/tier.test.ts` → PASS (8 tests)

```bash
git add src/citations/tier.ts tests/citations/tier.test.ts
git commit -m "feat: 인용 티어 판정 — 신호 3종·grade·삼각형 이중조건·회색지대 표시 (§2.4)"
```

---

## Task 7: 배치 빌더 (build.ts) + rebuild API

**Files:**
- Create: `src/citations/build.ts`
- Create: `src/app/api/citations/rebuild/route.ts`
- Test: `tests/citations/build.test.ts` (PGlite 통합)

- [ ] **Step 1: 실패하는 통합 테스트 작성**

```ts
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { buildCitationsForCorpus } from "@/citations/build";
import { papers, citations, citationMentions, paperReferences } from "@/db/schema";
import { eq, and } from "drizzle-orm";

const A = "11111111-1111-1111-1111-111111111111"; // 신논문 (인용자)
const B = "22222222-2222-2222-2222-222222222222"; // 구논문 (피인용)
const bodyA = [
  "1 Introduction",
  "Prior art exists.",
  "3 Method",
  "We adopt the attention of [2]. It scales.",
  "References",
  "[1] Someone. Other work. 2015.",
  "[2] A. Vaswani et al. Attention is all you need. arXiv:1706.03762, 2017.",
].join("\n");

describe("buildCitationsForCorpus — 탐지→기록→마커→티어 (§2.1~2.4)", () => {
  it("arXiv ID 1층 키로 auto 확정 + 멘션·티어를 쓴다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: bodyA },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready" },
    ]);
    const report = await buildCitationsForCorpus(db);
    const [row] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    expect(row).toMatchObject({ status: "auto", origin: "local", tier: "load" }); // method 섹션 멘션 → 하중
    const mentions = await db.select().from(citationMentions).where(eq(citationMentions.citingId, A));
    expect(mentions.length).toBeGreaterThan(0);
    expect(mentions[0].section).toBe("method");
    expect(report.auto).toBe(1);
  });

  it("S2 신호(isInfluential)가 로컬 미탐이어도 s2 origin으로 병합된다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: "no refs here" },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", s2Id: "s2B", arxivId: "1706.03762", status: "ready" },
    ]);
    await db.insert(paperReferences).values({ paperId: A, citedS2Id: "s2B", intent: "methodology", intents: ["methodology"], isInfluential: true });
    await buildCitationsForCorpus(db);
    const [row] = await db.select().from(citations).where(eq(citations.citingId, A));
    expect(row).toMatchObject({ origin: "s2", tier: "load", status: "auto" });
  });

  it("동월 쌍은 방향 미상 — citations를 만들지 않는다 (기존 원칙 유지)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "Same Month A", publicationDate: "2020-06", status: "ready", fullText: "References\n[1] Same Month B. arXiv:9999.00001, 2020." },
      { id: B, title: "Same Month B", publicationDate: "2020-06", arxivId: "9999.00001", status: "ready" },
    ]);
    await buildCitationsForCorpus(db);
    expect(await db.select().from(citations)).toHaveLength(0);
  });

  it("재실행은 idempotent — 사용자 판정(approved/rejected)을 덮지 않는다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: bodyA },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready" },
    ]);
    await buildCitationsForCorpus(db);
    await db.update(citations).set({ status: "rejected" }).where(eq(citations.citingId, A));
    await buildCitationsForCorpus(db);
    const [row] = await db.select().from(citations).where(eq(citations.citingId, A));
    expect(row.status).toBe("rejected"); // 거절 영구 억제 (§2.2)
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/citations/build.test.ts` → FAIL

- [ ] **Step 3: 구현**

`src/citations/build.ts`:

```ts
import { and, eq } from "drizzle-orm";
import { papers, paperReferences, citations, citationMentions, paperAuthors, authors } from "@/db/schema";
import type { Db } from "@/db/client";
import { monthValue } from "@/graph/query2";
import { locateReferences, buildSectionMap, normalizeFingerprint } from "./structure";
import { detectCitation, type CorpusPaperKey } from "./detect";
import { findNumericRefNumber, numericMarkerRegex, authorYearRegex, collectMentions, type Mention } from "./markers";
import { decideTier, computeTriangleImplied } from "./tier";

export type BuildReport = { auto: number; pending: number; skippedSameMonth: number; s2Only: number };

/** 코퍼스 전 쌍 인용 재구축 (§2.8). LLM 0콜·S2 0콜(신호는 저장분 사용).
 * idempotent: approved/rejected는 신원 불변(사용자 판정 존중), auto/pending은 신호·티어 갱신. */
export async function buildCitationsForCorpus(db: Db): Promise<BuildReport> {
  const rows = await db
    .select({ id: papers.id, title: papers.title, arxivId: papers.arxivId, s2Id: papers.s2Id, pub: papers.publicationDate, fullText: papers.fullText })
    .from(papers);
  const report: BuildReport = { auto: 0, pending: 0, skippedSameMonth: 0, s2Only: 0 };

  // 1저자 성: paper_authors position=0 — 한 번에 로드
  const fa = await db
    .select({ paperId: paperAuthors.paperId, name: authors.name })
    .from(paperAuthors)
    .innerJoin(authors, eq(paperAuthors.authorId, authors.id))
    .where(eq(paperAuthors.position, 0));
  const surnameOf = new Map(fa.map((r) => [r.paperId, r.name.trim().split(/\s+/).pop() ?? null] as const));

  const keys: CorpusPaperKey[] = rows.map((p) => ({
    id: p.id,
    title: p.title ?? "",
    arxivId: p.arxivId,
    firstAuthorSurname: surnameOf.get(p.id) ?? null,
    year: p.pub && /^\d{4}/.test(p.pub) ? parseInt(p.pub.slice(0, 4), 10) : null,
  }));
  const tOf = new Map(rows.map((p) => [p.id, monthValue(p.pub)] as const));
  const s2IdOf = new Map(rows.map((p) => [p.id, p.s2Id] as const));

  // S2 references를 (citingId → citedPaperId) 매칭 맵으로 (신호 병합용)
  const refs = await db.select().from(paperReferences);
  const byS2 = new Map(rows.filter((p) => p.s2Id).map((p) => [p.s2Id!, p.id] as const));
  const byArxiv = new Map(rows.filter((p) => p.arxivId).map((p) => [p.arxivId!, p.id] as const));
  const s2Signal = new Map<string, { intents: string[]; influential: boolean }>();
  for (const r of refs) {
    const cited = (r.citedS2Id && byS2.get(r.citedS2Id)) || (r.citedArxivId && byArxiv.get(r.citedArxivId)) || null;
    if (!cited) continue;
    s2Signal.set(`${r.paperId}|${cited}`, { intents: r.intents ?? (r.intent ? [r.intent] : []), influential: r.isInfluential ?? false });
  }

  // 1패스: 신원 확정(로컬 탐지 ∪ S2 매칭) + 멘션 수집
  type Found = { citing: string; cited: string; origin: "local" | "s2" | "both"; certainty: "certain" | "probable"; matchKey: string; mentions: Mention[] };
  const found: Found[] = [];
  for (const citing of rows) {
    const t = citing.fullText ?? "";
    const refStart = t ? locateReferences(t) : null;
    const refsText = refStart != null ? t.slice(refStart) : "";
    const bodyText = refStart != null ? t.slice(0, refStart) : t;
    const map = buildSectionMap(bodyText);
    const tC = tOf.get(citing.id);
    for (const key of keys) {
      if (key.id === citing.id) continue;
      const tD = tOf.get(key.id);
      // 방향 원칙: 인용자(신) > 피인용(구). 동월·무날짜는 제외 (§2.1)
      if (tC == null || tD == null || tC <= tD) {
        if (tC != null && tD != null && tC === tD && (refsText && detectCitation(key, refsText).hit)) report.skippedSameMonth++;
        continue;
      }
      const local = refsText ? detectCitation(key, refsText) : ({ hit: false } as const);
      const s2 = s2Signal.has(`${citing.id}|${key.id}`);
      if (!local.hit && !s2) continue;
      // 멘션: 번호식 항목 번호 → 마커, 실패 시 저자-연도 역탐지 (§2.3)
      let mentions: Mention[] = [];
      if (local.hit && bodyText) {
        const fp = normalizeFingerprint(key.title);
        const num = refsText ? findNumericRefNumber(refsText, fp) : null;
        const marker = num != null ? numericMarkerRegex(num)
          : key.firstAuthorSurname && key.year ? authorYearRegex(key.firstAuthorSurname, key.year) : null;
        if (marker) mentions = collectMentions(bodyText, map, marker);
      }
      found.push({
        citing: citing.id, cited: key.id,
        origin: local.hit && s2 ? "both" : local.hit ? "local" : "s2",
        certainty: local.hit ? local.certainty : "certain", // S2 매칭은 ID 기반 — certain
        matchKey: local.hit ? local.key : "s2",
        mentions,
      });
      if (!local.hit && s2) report.s2Only++;
    }
  }

  // 2패스: 삼각형 → 티어 → upsert (사용자 판정 존중)
  const tri = computeTriangleImplied(found.map((f) => [f.citing, f.cited] as [string, string]));
  const existing = await db.select({ citingId: citations.citingId, citedId: citations.citedId, status: citations.status }).from(citations);
  const decided = new Set(existing.filter((e) => e.status === "approved" || e.status === "rejected").map((e) => `${e.citingId}|${e.citedId}`));

  for (const f of found) {
    const pk = `${f.citing}|${f.cited}`;
    if (decided.has(pk)) continue; // 거절 영구 억제·승인 신원 불변 (§2.2)
    const sig = s2Signal.get(pk);
    const sections = [...new Set(f.mentions.map((m) => m.section))];
    const tierIn = {
      influential: sig?.influential ?? false,
      intents: sig?.intents ?? [],
      mentionCount: f.mentions.length,
      sections,
      triangleImplied: tri.has(pk),
    };
    const t = decideTier(tierIn);
    const status = f.certainty === "certain" ? "auto" : "pending";
    await db
      .insert(citations)
      .values({
        citingId: f.citing, citedId: f.cited, tier: t.tier, grade: t.grade,
        signals: { ...tierIn, matchKey: f.matchKey, needsLlm: t.needsLlm },
        origin: f.origin, status,
      })
      .onConflictDoUpdate({
        target: [citations.citingId, citations.citedId],
        set: { tier: t.tier, grade: t.grade, signals: { ...tierIn, matchKey: f.matchKey, needsLlm: t.needsLlm }, origin: f.origin, status },
      });
    await db.delete(citationMentions).where(and(eq(citationMentions.citingId, f.citing), eq(citationMentions.citedId, f.cited)));
    if (f.mentions.length > 0) {
      await db.insert(citationMentions).values(f.mentions.map((m) => ({ citingId: f.citing, citedId: f.cited, ord: m.ord, sentence: m.sentence.slice(0, 2000), section: m.section })));
    }
    if (status === "auto") report.auto++; else report.pending++;
  }
  return report;
}
```

- [ ] **Step 4: rebuild API**

`src/app/api/citations/rebuild/route.ts`:

```ts
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { buildCitationsForCorpus } from "@/citations/build";

export const dynamic = "force-dynamic";

/** 운영용 전량 재구축(§2.8). 로컬 단일 사용자 전제 — 인증 없음. LLM·S2 호출 없음. */
export async function POST() {
  const report = await buildCitationsForCorpus(db);
  return NextResponse.json(report);
}
```

- [ ] **Step 5: 통과 확인 + 커밋**

Run: `npx vitest run tests/citations/build.test.ts` → PASS (4 tests). `npx tsc --noEmit` → PASS.

```bash
git add src/citations/build.ts src/app/api/citations/rebuild tests/citations/build.test.ts
git commit -m "feat: 인용 배치 빌더 — 탐지→기록→멘션→티어, 판정 존중 idempotent + rebuild API (§2.8)"
```

---

## Task 8: edges의 citation 소스를 citations로 교체

**Files:**
- Modify: `src/graph/edges.ts` (citationEdges 함수 본체)
- Test: `git grep -l "citationEdges\|paper_references" tests/` 로 기존 rebuild 테스트를 찾아 시드를 citations로 교체

- [ ] **Step 1: 기존 테스트를 새 계약으로 바꾼다 (RED)**

기존 edges rebuild 테스트에서 `paperReferences` 시드로 citation 엣지를 기대하던 케이스를
citations 시드로 교체(예시 — 실제 파일의 시드부만 바꾼다):

```ts
await db.insert(citations).values({
  citingId: A, citedId: B, tier: "load", grade: 2, origin: "local", status: "auto", signals: {},
});
// rejected는 엣지가 되지 않는다는 케이스 추가
await db.insert(citations).values({
  citingId: A, citedId: C, tier: "nominal", grade: 0, origin: "local", status: "rejected", signals: {},
});
const rows = await rebuildEdgesForPaper(db, A).then(() => db.select().from(edges));
expect(rows.filter((e) => e.type === "citation")).toHaveLength(1);
expect(rows[0].weight).toBe(2); // weight = grade(≥1 클램프) — 구 intent 가중을 대체
```

Run: 해당 테스트 → FAIL(아직 구현 전).

- [ ] **Step 2: citationEdges 교체**

`src/graph/edges.ts`의 `citationEdges` 본체를 다음으로 교체(myRefs·INTENT_WEIGHT 로직 삭제,
`paperReferences` import 제거, `citations` import 추가):

```ts
async function citationEdges(db: Db, paperId: string): Promise<EdgeRow[]> {
  // 1급 진실 citations(auto|approved)에서 파생 (§2.7). weight=grade(하중 신호 수, 최소 1) —
  // 구 INTENT_WEIGHT(1~3)를 대체하되 스케일 호환(기존 렌더·테스트의 1~3 가정 유지).
  const rows = await db
    .select()
    .from(citations)
    .where(
      and(
        or(eq(citations.citingId, paperId), eq(citations.citedId, paperId)),
        inArray(citations.status, ["auto", "approved"]),
      ),
    );
  return rows.map((r) => {
    const [src, dst] = orderedPair(r.citingId, r.citedId);
    return { srcId: src, dstId: dst, type: "citation" as const, weight: Math.max(1, r.grade) };
  });
}
```

- [ ] **Step 3: 전체 테스트 + 커밋**

Run: `npx vitest run` → 전부 PASS (`npx tsc --noEmit` 포함).

```bash
git add src/graph/edges.ts tests/
git commit -m "feat: citation 엣지를 citations(1급 진실)에서 파생 — intent 가중 폐지·grade 승계 (§2.7)"
```

---

## Task 9: loadGraph2 — G2Link에 tier·grade 노출

**Files:**
- Modify: `src/graph/query2.ts:24-30` (G2Link 타입), `:40-60`(citations 로드), `:157-172`(linksOut)
- Test: `tests/graph/query2*.test.ts` (기존 파일에 케이스 추가)

- [ ] **Step 1: 실패하는 테스트 추가**

기존 loadGraph2 테스트 파일에 추가:

```ts
it("cites 링크에 tier·grade가 실린다 (citations 조인)", async () => {
  const db = await createTestDb();
  // A(2020)→B(2017) 하중 grade2. edges는 Task 8 파생 결과를 시드로 재현.
  await seedPaper(db, A, "New", "2020-06");
  await seedPaper(db, B, "Old", "2017-06");
  await db.insert(citations).values({ citingId: A, citedId: B, tier: "load", grade: 2, origin: "local", status: "auto", signals: {} });
  await db.insert(edges).values({ srcId: orderedPair(A, B)[0], dstId: orderedPair(A, B)[1], type: "citation", weight: 2 });
  const g = await loadGraph2(db);
  const link = g.links.find((l) => l.type === "cites")!;
  expect(link).toMatchObject({ tier: "load", grade: 2, directed: true, source: A, target: B });
});
```

Run → FAIL (tier 없음).

- [ ] **Step 2: 구현**

`G2Link`에 필드 추가:

```ts
export type G2Link = {
  source: string;
  target: string;
  type: "cites" | "concept" | "semantic" | "wiki";
  weight: number;
  directed: boolean;
  tier?: "load" | "nominal"; // cites 전용 (§3.3 — 상시 잉크 필터)
  grade?: number;            // 하중 신호 수 1~3 (§3.3 — 3등급 잉크)
};
```

`loadGraph2`의 Promise.all에 `db.select().from(citations).where(inArray(citations.status, ["auto", "approved"]))`
추가 → `tierMap = new Map(rows.map(r => [orderedPair(r.citingId, r.citedId).join("|"), r]))`.
linksOut의 citation 분기에서:

```ts
const meta = tierMap.get(orderedPair(e.srcId, e.dstId).join("|"));
linksOut.push({ source: src, target: dst, type: "cites", weight: e.weight, directed: true,
  tier: meta?.tier ?? "nominal", grade: meta?.grade ?? 0 });
```

(무방향 분기도 동일 부착. `citations`·`inArray`·`orderedPair` import 추가 — orderedPair는 `./edges`.)

- [ ] **Step 3: 통과 + 커밋**

Run: `npx vitest run tests/graph` → PASS.

```bash
git add src/graph/query2.ts tests/graph/
git commit -m "feat: G2Link tier·grade — 시각층이 하중/명목을 직접 소비 (§3.3 준비)"
```

---

## Task 10: 대사(reconcile) API — probable 승인/거절

**Files:**
- Modify: `src/citations/build.ts` (probable에 excerpt 저장 1줄)
- Create: `src/app/api/reconcile/route.ts`, `src/app/api/reconcile/validate.ts`
- Test: `tests/api/reconcile.test.ts`

- [ ] **Step 1: build.ts에 발췌 저장 추가**

`found.push({...})` 직전, probable일 때 인박스 증거용 발췌를 만든다:

```ts
// 제안 큐 증거(§2.2): 성(또는 연도) 주변 ±150자 발췌 — 인박스가 원문 근거를 보여준다
const anchor = key.firstAuthorSurname ?? String(key.year ?? "");
const at = anchor ? refsText.indexOf(anchor) : -1;
const excerpt = at >= 0 ? refsText.slice(Math.max(0, at - 150), at + 150).replace(/\s+/g, " ") : "";
```

`signals`에 `excerpt`(probable일 때만) 포함. build 테스트에 probable 케이스 1건 추가
(퍼지 시드 → status pending + signals.excerpt 비어있지 않음 단언).

- [ ] **Step 2: 검증기 + 라우트 (실패 테스트 먼저)**

`tests/api/reconcile.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { parseReconcileDecision } from "@/app/api/reconcile/validate";

describe("parseReconcileDecision", () => {
  it("정상 바디", () => {
    expect(parseReconcileDecision({ citingId: "a", citedId: "b", approve: true }))
      .toEqual({ citingId: "a", citedId: "b", approve: true });
  });
  it("누락·비불리언·자기참조 거부", () => {
    expect(parseReconcileDecision({ citingId: "a", citedId: "b" })).toBeNull();
    expect(parseReconcileDecision({ citingId: "a", citedId: "a", approve: true })).toBeNull();
    expect(parseReconcileDecision(null)).toBeNull();
  });
});
```

`src/app/api/reconcile/validate.ts`:

```ts
/** POST 바디 검증 — db/client import 없는 순수 파일(테스트 시 연결 방지 관례). */
export function parseReconcileDecision(body: unknown): { citingId: string; citedId: string; approve: boolean } | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (typeof b.citingId !== "string" || typeof b.citedId !== "string" || typeof b.approve !== "boolean") return null;
  if (b.citingId === b.citedId) return null;
  return { citingId: b.citingId, citedId: b.citedId, approve: b.approve };
}
```

`src/app/api/reconcile/route.ts`:

```ts
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { citations, papers } from "@/db/schema";
import { rebuildEdgesForPaper } from "@/graph/edges";
import { parseReconcileDecision } from "./validate";

export const dynamic = "force-dynamic";

/** pending(3층 퍼지) 목록 — 인박스가 제목·근거·발췌를 보여준다 (§2.2·§8) */
export async function GET() {
  const rows = await db.select().from(citations).where(eq(citations.status, "pending"));
  const ids = [...new Set(rows.flatMap((r) => [r.citingId, r.citedId]))];
  const titleRows = ids.length
    ? await db.select({ id: papers.id, title: papers.title }).from(papers)
    : [];
  const titleOf = new Map(titleRows.map((p) => [p.id, p.title ?? "(제목 미상)"]));
  return NextResponse.json(
    rows.map((r) => ({
      citingId: r.citingId, citedId: r.citedId,
      citingTitle: titleOf.get(r.citingId), citedTitle: titleOf.get(r.citedId),
      signals: r.signals,
    })),
  );
}

export async function POST(req: Request) {
  const parsed = parseReconcileDecision(await req.json().catch(() => null));
  if (!parsed) return NextResponse.json({ error: "citingId, citedId, approve 필요" }, { status: 400 });
  const [updated] = await db
    .update(citations)
    .set({ status: parsed.approve ? "approved" : "rejected", decidedAt: new Date() })
    .where(and(eq(citations.citingId, parsed.citingId), eq(citations.citedId, parsed.citedId), eq(citations.status, "pending")))
    .returning();
  if (!updated) return NextResponse.json({ error: "pending 상태의 해당 쌍 없음" }, { status: 404 });
  await rebuildEdgesForPaper(db, parsed.citingId); // 승인 즉시 지도 반영 (거절도 엣지 제거 반영)
  return NextResponse.json({ ok: true, status: updated.status });
}
```

- [ ] **Step 3: 통과 + 커밋**

Run: `npx vitest run tests/api/reconcile.test.ts tests/citations/build.test.ts` → PASS.

```bash
git add src/app/api/reconcile src/citations/build.ts tests/
git commit -m "feat: 대사 API — probable 인용 목록·승인/거절(거절 영구 억제)·즉시 엣지 반영 (§2.2)"
```

---

## Task 11: /reconcile 인박스 UI + 라이브러리 링크

**Files:**
- Create: `src/app/reconcile/page.tsx`
- Modify: `src/app/page.tsx` (헤더 링크 + pending 수)

- [ ] **Step 1: 인박스 페이지**

`src/app/reconcile/page.tsx` (클라이언트 fetch 패턴 — 구 이정표 인박스 관례):

```tsx
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

type Item = { citingId: string; citedId: string; citingTitle: string; citedTitle: string; signals: { matchKey?: string; excerpt?: string } };

export default function ReconcilePage() {
  const [items, setItems] = useState<Item[] | null>(null);
  const load = () => fetch("/api/reconcile").then((r) => r.json()).then(setItems);
  useEffect(() => { load(); }, []);

  const decide = async (it: Item, approve: boolean) => {
    await fetch("/api/reconcile", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ citingId: it.citingId, citedId: it.citedId, approve }),
    });
    load();
  };

  return (
    <main style={{ maxWidth: 800, margin: "0 auto", padding: "1rem" }}>
      <h1>인용 대사</h1>
      <p style={{ fontSize: 13 }}><Link href="/">← 라이브러리</Link></p>
      <p style={{ fontSize: 13, color: "#667" }}>
        퍼지 매칭(3층 키)만 여기로 온다 — 승인하면 지도에 반영되고, 거절은 영구 억제된다.
      </p>
      {items === null ? <p>불러오는 중…</p> : items.length === 0 ? <p>대기 중인 제안이 없습니다.</p> : (
        items.map((it) => (
          <article key={`${it.citingId}|${it.citedId}`} style={{ border: "1px solid #ddd", borderRadius: 8, padding: "0.8rem", marginBottom: 8 }}>
            <div><strong>{it.citingTitle}</strong> → {it.citedTitle}</div>
            <div style={{ fontSize: 12, color: "#777", margin: "6px 0" }}>근거: {it.signals.matchKey ?? "fuzzy"} · 발췌: “…{it.signals.excerpt ?? "(없음)"}…”</div>
            <button onClick={() => decide(it, true)} style={{ marginRight: 8 }}>승인</button>
            <button onClick={() => decide(it, false)}>거절</button>
          </article>
        ))
      )}
    </main>
  );
}
```

- [ ] **Step 2: 라이브러리 헤더 링크**

`src/app/page.tsx` 헤더의 그래프 링크 다음에(서버 컴포넌트 쿼리로 pending 수):

```tsx
// 쿼리 추가 (citations import)
const pendingReconcile = await db.select({ id: citations.citingId }).from(citations).where(eq(citations.status, "pending"));
// 링크
<Link href="/reconcile" style={{ marginLeft: 12 }}>
  인용 대사{pendingReconcile.length > 0 ? ` (${pendingReconcile.length})` : ""} →
</Link>
```

- [ ] **Step 3: 게이트 + 커밋**

Run: `npx tsc --noEmit` → PASS. (UI는 수동 E2E 관행 — Task 12에서 실데이터로 확인)

```bash
git add src/app/reconcile src/app/page.tsx
git commit -m "feat: 인용 대사 인박스 — 발췌·근거 제시, 승인/거절 (§8)"
```

---

## Task 12: 운영 백필 — S2 신호 재수집 + 전량 재구축 + 교차 검증

**Files:**
- Create: `scripts/refetch-references.mjs`
- 운영 스텝(코드 아님): rebuild 실행·검증 쿼리

- [ ] **Step 1: S2 references 재수집 스크립트**

`scripts/refetch-references.mjs` (fix-gemini-metadata.mjs 전례 — node+postgres-js 직결, .env.local 파싱):

```js
// S2 references 전량 재수집 — intents[]·isInfluential 백필 (스펙 §2.4·§2.8). 1.1s 페이싱(키 1rps).
// 사용: node scripts/refetch-references.mjs
import fs from "node:fs";
import postgres from "postgres";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^"|"$/g, "")]),
);
const sql = postgres(env.DATABASE_URL, { max: 1 });
const KEY = env.S2_API_KEY ?? "";

const rows = await sql`select id, s2_id from papers where s2_id is not null`;
let ok = 0, empty = 0, fail = 0;
for (const p of rows) {
  try {
    const res = await fetch(
      `https://api.semanticscholar.org/graph/v1/paper/${p.s2_id}/references?fields=intents,isInfluential,citedPaper.paperId,citedPaper.externalIds&limit=1000`,
      { headers: KEY ? { "x-api-key": KEY } : {} },
    );
    if (!res.ok) throw new Error(`S2 ${res.status}`);
    const data = (await res.json())?.data ?? [];
    const items = data
      .filter((r) => r?.citedPaper?.paperId || r?.citedPaper?.externalIds?.ArXiv)
      .map((r) => ({
        paper_id: p.id,
        cited_s2_id: r.citedPaper?.paperId ?? null,
        cited_arxiv_id: r.citedPaper?.externalIds?.ArXiv ?? null,
        intent: r.intents?.[0] ?? null,
        intents: JSON.stringify(Array.isArray(r.intents) ? r.intents : []),
        is_influential: !!r.isInfluential,
      }));
    await sql.begin(async (tx) => {
      await tx`delete from paper_references where paper_id = ${p.id}`;
      for (const it of items) {
        await tx`insert into paper_references (paper_id, cited_s2_id, cited_arxiv_id, intent, intents, is_influential)
                 values (${it.paper_id}, ${it.cited_s2_id}, ${it.cited_arxiv_id}, ${it.intent}, ${it.intents}::jsonb, ${it.is_influential})`;
      }
    });
    items.length === 0 ? empty++ : ok++;
  } catch (e) {
    fail++;
    console.error(p.id, String(e));
  }
  await new Promise((r) => setTimeout(r, 1100));
}
console.log(`재수집: 데이터 ${ok} · 빈 응답 ${empty}(S2 커버리지 공백 — 예상 ~10) · 실패 ${fail}`);
await sql.end();
```

Run: `node scripts/refetch-references.mjs`
Expected: `빈 응답 ~10`(대형 리포트 — 알려진 공백), 실패 0~2(429는 재실행).

- [ ] **Step 2: 전량 재구축 + 교차 검증 (dev 서버 필요)**

```bash
curl -s -X POST http://localhost:3000/api/citations/rebuild
```
Expected: `{"auto": 400~600, "pending": 0~40, "skippedSameMonth": n, "s2Only": m}` — 로컬 탐지가
S2 매칭(구 468)을 포괄+초과해야 정상(공백 10편의 아웃바운드가 새로 잡힘).

검증 쿼리(psql):

```sql
-- 구 S2 전용 시대에 있었는데 로컬이 못 찾은 쌍(회귀 의심 — 0에 가깝어야 정상)
select count(*) from citations where origin = 's2';
-- S2 공백 10편이 인용자로 등장하는지 (전에는 0이었다)
select count(distinct citing_id) from citations c join papers p on p.id = c.citing_id
 where p.title in ('GPT-4 Technical Report', 'DeepSeek-V3 Technical Report', 'The Llama 3 Herd of Models');
-- 티어 분포
select tier, grade, count(*) from citations group by tier, grade order by tier, grade;
```

/reconcile에서 pending 표본 2~3건 육안 확인(발췌가 진짜 그 논문인지) 후 승인/거절 동작 확인.

- [ ] **Step 3: 커밋**

```bash
git add scripts/refetch-references.mjs
git commit -m "chore: S2 references 재수집 스크립트 — intents[]·isInfluential 백필 (§2.8)"
```

---

## Task 13: view3 기하 — 라우팅·테이퍼·눈금·투영 (순수, TDD)

**Files:**
- Modify: `src/graph/view3.ts`
- Test: `tests/graph/view3.test.ts` (추가)

- [ ] **Step 1: 실패하는 테스트 추가**

```ts
import { routeCitationPath, pathPointAt, taperWidths, tickLevels, projectToRing } from "@/graph/view3";

describe("routeCitationPath — 시간 존중 라우팅 (§3.1)", () => {
  it("모든 점의 반지름이 피인용 링(rt) 이상이고, 시작·끝이 정확하다", () => {
    const pts = routeCitationPath({ x: 0, y: 500 }, { x: 300, y: 0 }); // rs=500, rt=300
    expect(pts[0]).toEqual({ x: 0, y: 500 });
    expect(pts[pts.length - 1].x).toBeCloseTo(300, 0);
    const rMin = Math.min(...pts.map((p) => Math.hypot(p.x, p.y)));
    expect(rMin).toBeGreaterThanOrEqual(300 - 1e-6);
  });
  it("같은 각도(Δθ≈0)면 순수 방사 하강 — 원호 구간 소멸", () => {
    const pts = routeCitationPath({ x: 0, y: 500 }, { x: 0, y: 300 });
    for (const p of pts) expect(Math.abs(p.x)).toBeLessThan(1e-6);
  });
  it("반대편(Δθ=π)이라도 중심을 침범하지 않는다", () => {
    const pts = routeCitationPath({ x: 0, y: 500 }, { x: 0, y: -300 });
    expect(Math.min(...pts.map((p) => Math.hypot(p.x, p.y)))).toBeGreaterThanOrEqual(300 - 1e-6);
  });
});

describe("pathPointAt — 호길이 비례 보간 (draw-on 스윕용)", () => {
  const pts = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }];
  it("t=0 시작·t=1 끝·t=0.5 중간", () => {
    expect(pathPointAt(pts, 0)).toEqual({ x: 0, y: 0 });
    expect(pathPointAt(pts, 1)).toEqual({ x: 10, y: 10 });
    expect(pathPointAt(pts, 0.5)).toEqual({ x: 10, y: 0 });
  });
});

describe("taperWidths — 인용자 굵게→피인용 가늘게 (§3.2)", () => {
  it("선형 감소 n분절", () => {
    const w = taperWidths(4, 2.2, 0.5);
    expect(w).toHaveLength(4);
    expect(w[0]).toBeCloseTo(2.2);
    expect(w[3]).toBeCloseTo(0.5);
    expect(w[1]).toBeGreaterThan(w[2]);
  });
});

describe("tickLevels — 눈금 3층 (§5)", () => {
  it("줌아웃=5년만, 기본=연, 확대=분기", () => {
    expect(tickLevels(0.3)).toMatchObject({ five: true, yearly: false, quarterly: false });
    expect(tickLevels(1.0)).toMatchObject({ five: true, yearly: true, quarterly: false });
    expect(tickLevels(3.0)).toMatchObject({ five: true, yearly: true, quarterly: true });
  });
});

describe("projectToRing — 드래그 링 슬라이드 (§5)", () => {
  it("임의 좌표를 반지름 r 원 위로 투영 (각도 보존)", () => {
    const p = projectToRing(3, 4, 10); // r=5 방향 유지 → 확대
    expect(Math.hypot(p.x, p.y)).toBeCloseTo(10);
    expect(p.x / p.y).toBeCloseTo(3 / 4);
  });
  it("원점은 각도 미상 — 12시 방향 폴백", () => {
    const p = projectToRing(0, 0, 10);
    expect(Math.hypot(p.x, p.y)).toBeCloseTo(10);
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/graph/view3.test.ts` → FAIL

- [ ] **Step 3: 구현 (view3.ts에 추가)**

```ts
/** 시간 존중 라우팅(§3.1): 인용자 각도 방사 하강 → 피인용 링 원호. 불변식 min r = rt.
 * 폴리라인 점열로 반환 — 렌더는 lineJoin round로 모서리를 부드럽게 처리한다. */
export function routeCitationPath(s: Pt, t: Pt): Pt[] {
  const rs = Math.hypot(s.x, s.y);
  const rt = Math.hypot(t.x, t.y);
  const thetaS = Math.atan2(s.y, s.x);
  const thetaT = Math.atan2(t.y, t.x);
  let dTheta = thetaT - thetaS;
  while (dTheta > Math.PI) dTheta -= 2 * Math.PI;   // 짧은 쪽 원호
  while (dTheta < -Math.PI) dTheta += 2 * Math.PI;
  const pts: Pt[] = [];
  const N_RAD = 8;
  for (let i = 0; i <= N_RAD; i++) {
    const r = rs + (rt - rs) * (i / N_RAD);
    pts.push({ x: Math.cos(thetaS) * r, y: Math.sin(thetaS) * r });
  }
  const arcLen = Math.abs(dTheta) * rt;
  const N_ARC = Math.min(24, Math.max(0, Math.ceil(arcLen / 20)));
  for (let i = 1; i <= N_ARC; i++) {
    const a = thetaS + dTheta * (i / N_ARC);
    pts.push({ x: Math.cos(a) * rt, y: Math.sin(a) * rt });
  }
  // 끝점을 정확히 목표에 고정(수치 오차 방지)
  pts[pts.length - 1] = { x: t.x, y: t.y };
  return pts;
}

/** 폴리라인 위 호길이 비례 t(0~1) 지점 — draw-on 스윕·대시 위상의 공통 파라미터 */
export function pathPointAt(pts: Pt[], t: number): Pt {
  if (pts.length === 0) return { x: 0, y: 0 };
  if (t <= 0) return pts[0];
  if (t >= 1) return pts[pts.length - 1];
  const seg: number[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    seg.push(d);
    total += d;
  }
  let want = t * total;
  for (let i = 0; i < seg.length; i++) {
    if (want <= seg[i]) {
      const k = seg[i] === 0 ? 0 : want / seg[i];
      return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * k, y: pts[i].y + (pts[i + 1].y - pts[i].y) * k };
    }
    want -= seg[i];
  }
  return pts[pts.length - 1];
}

/** 테이퍼 n분절 선폭 (인용자 w0 → 피인용 w1 선형, §3.2) */
export function taperWidths(n: number, w0: number, w1: number): number[] {
  return Array.from({ length: n }, (_, i) => w0 + (w1 - w0) * (n === 1 ? 1 : i / (n - 1)));
}

/** 눈금 3층 (§5): 5년 상시 · 연 zoom≥0.7 · 분기 zoom≥2.5 */
export function tickLevels(zoom: number): { five: boolean; yearly: boolean; quarterly: boolean } {
  return { five: true, yearly: zoom >= 0.7, quarterly: zoom >= 2.5 };
}

/** 드래그 좌표를 반지름 r 원 위로 투영(각도 보존) — 링 슬라이드(§5). 원점은 12시 폴백. */
export function projectToRing(x: number, y: number, r: number): Pt {
  const d = Math.hypot(x, y);
  if (d < 1e-9) return { x: 0, y: -r };
  return { x: (x / d) * r, y: (y / d) * r };
}
```

- [ ] **Step 4: 통과 + 커밋**

Run: `npx vitest run tests/graph/view3.test.ts` → PASS (누적 +11 tests).

```bash
git add src/graph/view3.ts tests/graph/view3.test.ts
git commit -m "feat: view3 기하 — 시간 존중 라우팅·테이퍼·눈금 3층·링 투영 (§3.1·§3.2·§5)"
```

---

## Task 14: 상시 잉크 렌더 전면 교체 (linkCanvasObject)

**Files:**
- Modify: `src/app/graph/graph3-client.tsx` — renderData 필터, paintFireDash → paintCitationPath 개편, linkCanvasObject 상시화, linkColor/linkWidth 제거

> 캔버스는 수동 E2E 관행 — 게이트는 tsc + 기존 테스트 + 렌더 근거 주석. 핵심 계약:
> ① 상시 잉크 = `tier === "load"`만(renderData 필터를 weight≥3에서 교체) ② 경로 = routeCitationPath
> ③ 테이퍼 6분절(taperWidths 2.2→0.5, /globalScale) ④ 등급별 α: grade1 0.22 / 2 0.28 / 3 0.34
> ⑤ directed=false(동월)는 균일 얇은 실선 ⑥ 밀도 발광은 저α 중첩의 자연 효과 — 별도 코드 없음
> ⑦ fire 시 같은 경로에 역할색·대시 위상(pathPointAt 파라미터)을 얹는다(별도 직선 금지).

- [ ] **Step 1: renderData 필터 교체**

```ts
const renderData = useMemo(
  () => ({
    nodes: graph.nodes.filter((n) => n.kind !== "concept"),
    // 상시 잉크 = 하중 티어만 (§3.3). 명목은 fire 시 extraFireLinks 오버레이(직계 한정)로만.
    links: graph.links.filter((l) => l.type === "cites" && l.tier === "load").map((l) => ({ ...l })),
  }),
  [graph],
);
```

- [ ] **Step 2: 공용 페인터 — paintFireDash를 경로 기반으로 개편**

`paintFireDash(ctx, sx, sy, tx, ty, ...)`를 `paintCitationPath`로 교체(호출부 2곳 동반 수정):

```ts
type PaintOpts = {
  grade: number;                 // 1~3 → 두께·알파
  directed: boolean;             // false(동월) = 균일 실선
  role?: "anc" | "desc" | null;  // fire 역할색 — null이면 평상 잉크색
  progress?: number;             // draw-on 스윕 0~1 (경로 앞에서부터 노출)
  dashPhase?: number | null;     // 흐름 대시 위상(하중 fire 전용) — null이면 대시 없음
  hairline?: boolean;            // 명목 직계(4악장) — 무테이퍼·저α
};

function paintCitationPath(ctx: CanvasRenderingContext2D, s: Pt, t: Pt, globalScale: number, o: PaintOpts) {
  const pts = routeCitationPath(s, t);
  const upto = o.progress == null ? pts.length : Math.max(2, Math.ceil(pts.length * o.progress));
  const alphaBase = o.hairline ? 0.14 : [0, 0.22, 0.28, 0.34][Math.max(1, Math.min(3, o.grade))] ?? 0.22;
  const color = o.role ? (o.role === "anc" ? C.anc : C.desc) : "rgba(235,225,200,1)";
  const widths = o.hairline || !o.directed
    ? Array(SEG).fill(0.6)
    : taperWidths(SEG, 2.2 + 0.3 * o.grade, 0.5); // 등급이 굵기에도 미세 반영
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = color;
  ctx.globalAlpha = o.role ? Math.min(1, alphaBase + 0.45) : alphaBase;
  if (o.dashPhase != null) { ctx.setLineDash([6 / globalScale, 6 / globalScale]); ctx.lineDashOffset = o.dashPhase / globalScale; }
  // 테이퍼: 경로를 SEG 구간으로 나눠 구간별 lineWidth — 표준 6분절 기법(§3.2)
  const per = Math.max(1, Math.floor(upto / SEG));
  for (let sI = 0; sI < SEG; sI++) {
    const from = sI * per;
    const to = sI === SEG - 1 ? upto - 1 : Math.min(upto - 1, (sI + 1) * per);
    if (to <= from) break;
    ctx.lineWidth = widths[sI] / globalScale;
    ctx.beginPath();
    ctx.moveTo(pts[from].x, pts[from].y);
    for (let i = from + 1; i <= to; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  }
  ctx.restore();
}
const SEG = 6;
```

- [ ] **Step 3: 상시화 배선**

`linkCanvasObjectMode={() => "replace"}` (renderData는 이제 하중 cites뿐이라 무조건 커스텀),
`linkCanvasObject`에서: fire면 역할·대시·progress(악장 게이트), 아니면 평상 잉크.
동월(directed=false)은 균일선. `linkColor`·`linkWidth` prop 삭제.
`extraFireLinks`(이제 = 명목·비-renderData 잉크)는 onRenderFramePre에서
`paintCitationPath(..., { hairline: true, role, progress: gate(phase, T_COHORT) })`로,
**선택 노드의 직계만**(`fire.self`가 끝점인 쌍만 필터, §3.3).

- [ ] **Step 4: 게이트 + 커밋**

Run: `npx tsc --noEmit` && `npx vitest run` → PASS (캔버스 로직 무테스트 관행).

```bash
git add src/app/graph/graph3-client.tsx
git commit -m "feat: 상시 잉크 전면 교체 — 라우팅·테이퍼·등급 α·명목 직계 헤어라인 (§3.1~3.4)"
```

---

## Task 15: 호버 0악장 + 드래그 링 슬라이드

**Files:**
- Modify: `src/app/graph/graph3-client.tsx`

- [ ] **Step 1: 호버 상태 + 0악장**

```ts
const [hoverId, setHoverId] = useState<string | null>(null); // state — 리렌더→접근자 갱신→리페인트 체인
// ForceGraph2D props
onNodeHover={(n: G2Node | null) => setHoverId(n?.id ?? null)}
```
linkCanvasObject에서 fire가 아닐 때: 링크의 양 끝에 hoverId가 있으면 α를 0.8로 승격(§3.5).
nodeCanvasObject에서 hover 노드는 r×1.06(§9-E 어포던스).

- [ ] **Step 2: 드래그 링 슬라이드 (§5)**

```ts
onNodeDrag={(n: any) => {
  // 반지름은 성역: 드래그를 노드의 시간 링 위 슬라이드로 투영 — 시간 인코딩 왜곡 방지
  const r = n.t != null ? timeToRadius(n.t) : null;
  if (r != null) { const p = projectToRing(n.x, n.y, r); n.fx = p.x; n.fy = p.y; }
  dragIdRef.current = n.id;
}}
onNodeDragEnd={(n: any) => {
  dragIdRef.current = null;
  // 수동 배치 영속(§5): fx/fy 유지(핀) + 캐시 병합 저장 — 재방문에도 내 배치
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "{}");
    cached[n.id] = { x: n.x, y: n.y };
    localStorage.setItem(CACHE_KEY, JSON.stringify(cached));
  } catch {}
}}
```
`const dragIdRef = useRef<string | null>(null);` — 드래그 중 시각 피드백:
onRenderFramePre에서 dragId 노드의 시대 띠(반지름 r±폭 6/scale 흰 α0.10)+연도 태그를 그리고,
linkCanvasObject에서 hover와 동일하게 dragId 인접 하중 엣지 α0.8.

- [ ] **Step 3: 게이트 + 커밋**

Run: `npx tsc --noEmit` → PASS.

```bash
git add src/app/graph/graph3-client.tsx
git commit -m "feat: 호버 0악장·드래그 링 슬라이드(시간 성역·배치 영속·시대 띠 피드백) (§3.5·§5)"
```

---

## Task 16: 시대 띠·연도 태그 + 안무 경로 스윕

**Files:**
- Modify: `src/app/graph/graph3-client.tsx` (onRenderFramePre·fire 배선)

- [ ] **Step 1: fire에 시대(링) 집계 추가**

fire useMemo에서 조상/후손의 연도별 링 집합을 만든다:

```ts
// 활성 시대(§5): 잉크가 도착하는 링들 — 회랑 발광 밴드+연도 태그의 근거
const eraOf = (ids: Set<string>) => {
  const eras = new Map<number, number>(); // 연도 → 도착 수
  for (const id of ids) {
    const n = nodeById.get(id);
    if (n?.t != null) { const y = Math.floor(n.t); eras.set(y, (eras.get(y) ?? 0) + 1); }
  }
  return eras;
};
// fire 반환에 ancEras: eraOf(anc), descEras: eraOf(desc) 포함
```

- [ ] **Step 2: onRenderFramePre — 시대 띠 통일 문법**

동시대 밴드 블록을 확장(같은 문법의 두 변주, §5):

```ts
// 회랑 시대 띠: 조상(금)·후손(청록) 잉크가 도착한 링에 옅은 밴드 + 연도 태그(호 상단 자오선 근처)
const drawEraBand = (year: number, color: string, g: number, label = true) => {
  const r = timeToRadius(year + 0.5); // 연 중앙 링
  if (r == null || g <= 0) return;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, 2 * Math.PI);
  ctx.strokeStyle = color;
  ctx.globalAlpha = 0.06 * g;
  ctx.lineWidth = 12 / globalScale;
  ctx.stroke();
  if (label) {
    ctx.globalAlpha = 0.75 * g;
    ctx.font = `${Math.max(9, 11 / globalScale)}px sans-serif`;
    ctx.textAlign = "center";
    ctx.fillStyle = color;
    ctx.fillText(String(year), 0, -r - 4 / globalScale); // 12시 자오선 위 태그(§5 눈금과 정렬)
  }
  ctx.globalAlpha = 1;
};
if (fire) {
  for (const [y] of fire.ancEras) drawEraBand(y, C.anc, gate(firePhaseRef.current, T_ANC));
  for (const [y] of fire.descEras) drawEraBand(y, C.desc, gate(firePhaseRef.current, T_DESC));
  // 코호트 = 전둘레 흰 특수형(기존 밴드 유지) + 연도 태그 추가
  if (selected?.t != null) drawEraBand(Math.floor(selected.t), "#ffffff", gate(firePhaseRef.current, T_COHORT));
}
```

- [ ] **Step 3: 안무 경로 스윕**

linkCanvasObject의 fire 분기에서 progress를 악장 창에 매핑(§4 — 잉크가 경로를 낭독):

```ts
// 조상: phase 0.15→0.50 동안 경로가 자라남(하강→링→수렴). 후손도 자기 창에서 동일.
const win = kind === "anc" ? [T_ANC, 0.5] : [T_DESC, 0.7];
const progress = reducedMotion ? 1 : Math.max(0, Math.min(1, (firePhaseRef.current - win[0]) / (win[1] - win[0])));
paintCitationPath(ctx, src, tgt, globalScale, { grade, directed: true, role: kind, progress, dashPhase: flowPhase(kind) });
```
`flowPhase(kind)` = 기존 offset 식(조상 −·후손 +, 주기 12, reduced-motion 시 null 반환 → 대시 없음
대신 실선). **후손 경로는 시각 문법상 역방향이므로** desc는 `routeCitationPath(t, s)` 순서로 그려
"링에서 출발해 상승"이 되게 한다(§4 3악장 — paintCitationPath 호출 시 s/t 스왑).

- [ ] **Step 4: 게이트 + 커밋**

Run: `npx tsc --noEmit` → PASS.

```bash
git add src/app/graph/graph3-client.tsx
git commit -m "feat: 시대 띠 통일 문법(회랑·코호트+연도 태그)·안무 경로 스윕 (§4·§5)"
```

---

## Task 17: 연도 눈금 3층 — 위계 링·자오선·지브라

**Files:**
- Modify: `src/app/graph/graph3-client.tsx` (onRenderFramePre의 나이테 눈금 블록 교체)

- [ ] **Step 1: 눈금 블록 교체**

기존 "나이테 눈금" 루프를 다음으로 교체(§5 — tickLevels 사용, 노드 아래 레이어 유지):

```ts
const levels = tickLevels(globalScale);
// ① 지브라: 짝수 연 대역 1.2% 명도 채움 — 링 폭=그 해 논문 수가 면으로 읽힌다
for (let y = 2013; y <= 2027; y += 2) {
  const r0 = timeToRadius(y), r1 = timeToRadius(y + 1);
  if (r0 == null || r1 == null) continue;
  ctx.beginPath();
  ctx.arc(0, 0, r1, 0, 2 * Math.PI);
  ctx.arc(0, 0, r0, 0, 2 * Math.PI, true);
  ctx.fillStyle = "rgba(255,255,255,0.012)";
  ctx.fill();
}
// ② 위계 링: 5년 굵게 · 연 옅게 · 분기(확대 시)
for (let y = 2013; y <= 2027; y++) {
  const r = timeToRadius(y);
  if (r == null) continue;
  const isFive = y % 5 === 0;
  if (!isFive && !levels.yearly) continue;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, 2 * Math.PI);
  ctx.strokeStyle = isFive ? "rgba(120,132,175,0.30)" : C.ring;
  ctx.lineWidth = (isFive ? 1.8 : 1) / globalScale;
  ctx.stroke();
  if (levels.quarterly) {
    for (const q of [0.25, 0.5, 0.75]) {
      const rq = timeToRadius(y + q);
      if (rq == null) continue;
      ctx.beginPath();
      ctx.arc(0, 0, rq, 0, 2 * Math.PI);
      ctx.strokeStyle = "rgba(90,102,144,0.07)";
      ctx.lineWidth = 0.6 / globalScale;
      ctx.stroke();
    }
  }
}
// ③ 눈금 자오선(12시): 가는 안내선 + 연도 숫자 — 어느 줌에서든 "이 링=몇 년" 즉독
ctx.beginPath();
ctx.moveTo(0, -(timeToRadius(2013) ?? 0));
ctx.lineTo(0, -(timeToRadius(2027) ?? 0));
ctx.strokeStyle = "rgba(120,132,175,0.10)";
ctx.lineWidth = 0.8 / globalScale;
ctx.stroke();
ctx.font = `${Math.max(9, 10 / globalScale)}px sans-serif`;
ctx.textAlign = "left";
ctx.fillStyle = "rgba(140,152,190,0.55)";
for (let y = 2013; y <= 2027; y++) {
  if (!(y % 5 === 0 || levels.yearly)) continue;
  const r = timeToRadius(y);
  if (r != null) ctx.fillText(String(y), 3 / globalScale, -r - 2 / globalScale);
}
```

- [ ] **Step 2: 게이트 + 커밋**

Run: `npx tsc --noEmit` → PASS.

```bash
git add src/app/graph/graph3-client.tsx
git commit -m "feat: 연도 눈금 3층 — 위계 링·12시 자오선 연도·지브라 밴드 (§5)"
```

---

## Task 18: 계보 카드 신호 뱃지

**Files:**
- Modify: `src/graph/lineage.ts` (LineageItem에 신호), `src/app/graph/lineage-card.tsx` (뱃지 렌더)
- Test: `tests/graph/lineage.test.ts` (추가)

- [ ] **Step 1: 실패하는 테스트 추가**

```ts
it("계보 항목에 인용 신호(tier·grade·influential·멘션 요약)가 실린다 (§3.3 뱃지)", async () => {
  const db = await createTestDb();
  await seedPaper(db, A, "Self", "2015-06");
  await seedPaper(db, B, "Ancestor", "2013-06");
  await db.insert(edges).values({ srcId: orderedPair(A, B)[0], dstId: orderedPair(A, B)[1], type: "citation", weight: 2 });
  await db.insert(citations).values({
    citingId: A, citedId: B, tier: "load", grade: 2, origin: "local", status: "auto",
    signals: { influential: true, mentionCount: 4, sections: ["method"] },
  });
  const res = await loadLineage(db, A);
  expect(res.ancestors[0]).toMatchObject({ tier: "load", grade: 2, influential: true, mentionCount: 4 });
});
```

- [ ] **Step 2: loadLineage 확장**

`LineageItem`에 `tier: "load" | "nominal" | null; grade: number; influential: boolean; mentionCount: number; sections: string[];`
추가. loadLineage에서 citations를 (citing,cited) 방향쌍으로 조회(조상=self→id, 후손=id→self —
insight 방향과 동일 규칙)해 signals에서 채운다. 없으면 tier null·기본값.

- [ ] **Step 3: 카드 뱃지 렌더**

`lineage-card.tsx`의 row에 intent 뱃지 옆:

```tsx
{it.tier === "load" && <span style={{ fontSize: 10, color: "#ffd166", border: "1px solid #6a5a2a", borderRadius: 8, padding: "0 5px", marginLeft: 4 }}>하중{it.grade > 1 ? ` ×${it.grade}` : ""}</span>}
{it.influential && <span style={{ fontSize: 10, marginLeft: 4 }}>⚡영향력</span>}
{it.mentionCount > 0 && <span style={{ fontSize: 10, color: "#8fa0d0", marginLeft: 4 }}>본문 {it.mentionCount}회{it.sections.includes("method") ? "·방법§" : ""}</span>}
{it.tier === "nominal" && <span style={{ fontSize: 10, color: "#7683ab", marginLeft: 4 }}>명목</span>}
```

- [ ] **Step 4: 통과 + 커밋**

Run: `npx vitest run tests/graph/lineage.test.ts` → PASS. `npx tsc --noEmit` → PASS.

```bash
git add src/graph/lineage.ts src/app/graph/lineage-card.tsx tests/graph/lineage.test.ts
git commit -m "feat: 계보 카드 신호 뱃지 — 하중×grade·영향력·본문 멘션·명목 (§3.3·§8)"
```

---

## Task 19: 문서·메모리 갱신

**Files:**
- Modify: `docs/superpowers/plans/ROADMAP.md`, 메모리 파일(리포 밖)

- [ ] **Step 1: ROADMAP** — 플랜 D-1 행 추가(구현 완료), "플랜 C-3 이후 백로그"에서 이번에 해소된 항목
갱신(시맨틱 줌 일부는 눈금·티어로 부분 해소 — 잔여만 남김), 위키 2.0(플랜 D-2)이 다음임을 명시.

- [ ] **Step 2: 메모리** — paper-wiki-project.md에 D-1 완료 요약(핵심 함정·실측), MEMORY.md 인덱스 갱신.

- [ ] **Step 3: 커밋**

```bash
git add docs/superpowers/plans/ROADMAP.md
git commit -m "docs: ROADMAP — 플랜 D-1 완료(결정론 인용 파이프라인·잉크 3.1)"
```

---

## Self-Review 결과

**스펙 커버리지:**
- §2.1 3층 키 → Task 4 ✓ / §2.2 제안 큐 → Task 7(status)·10·11 ✓ / §2.3 마커·구조화 층 → Task 3·5 ✓
- §2.4 신호·티어·삼각형 → Task 2(수집)·6(판정) ✓ / §2.5 LLM 회색지대 → needsLlm 표시(Task 6·7)까지 —
  **판정 실행은 플랜 D-2의 Claude 루틴 큐 소진에 위임**(스펙 §7과 일치, D-1은 큐 적립까지)
- §2.6 S2 재정의 → Task 2·8·12 ✓ / §2.7 스키마 → Task 1 ✓ / §2.8 백필·교차 검증 → Task 12 ✓
- §3.1~3.5 → Task 13·14·15 ✓ / §4 안무 → Task 16 ✓ / §5 시대·눈금·드래그 → Task 15·16·17 ✓
- §8 인박스·카드 뱃지 → Task 11·18 ✓ (위키 index 재구성은 D-2)
- NeRF류 제목 보강(§2.6)은 Task 12 운영 중 발견 시 수동 처리로 축소 — 전용 태스크 없음을 명기(YAGNI:
  실측 1건뿐, detect의 SHORT_FP 가드가 오탐을 이미 방어)

**플레이스홀더 스캔:** 코드 스텝 전부 실코드. Task 8 Step 1과 Task 9 Step 1은 기존 테스트 파일명을
git grep으로 특정하는 절차 포함(파일명이 세션마다 확정 불가한 유일 지점 — 검색 명령을 명시했으므로 허용).

**타입 일관성:** citations 스키마(Task 1) ↔ build(Task 7) ↔ edges(Task 8) ↔ query2 tier/grade(Task 9)
↔ 렌더 소비(Task 14) ↔ 카드(Task 18) 필드명 대조 완료. routeCitationPath/pathPointAt/taperWidths/
tickLevels/projectToRing(Task 13) = 클라이언트 호출(Task 14~17) 시그니처 일치. paintCitationPath의
PaintOpts는 Task 14 정의를 16이 그대로 사용.

**실행 메모:** 전 태스크 완료 후 수동 E2E는 컨트롤러가 일괄(관행) — Task 12의 운영 스텝만 예외적으로
dev 서버 필요. 위키 동결·이정표 동결과 무충돌(이 플랜은 wiki 스텝을 건드리지 않는다).
