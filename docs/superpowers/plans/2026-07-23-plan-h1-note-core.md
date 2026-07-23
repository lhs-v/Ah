# H-1 노트 코어 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 논문 1편당 근거 앵커 정리 노트(Pass A)와 분류 제안(Pass B)을 로컬 `claude -p` 배치로 생성·검증·저장하고 허브 개요 탭(예약석)에 렌더한다.

**Architecture:** 2패스 — Pass A(PDF 원문+사실 패키지→구조화 노트 JSON), Pass B(노트 신호+체계 패키지→제안 JSON, 같은 배치 연속). 앵커는 저장 전 결정론 검증(원문 실존). 판단 제안은 classifyInbox 적립만(표시·승인은 H-2). "노트 없는 ready 논문"이 곧 큐(무저장 파생 — 가드레일 ④), 무효화=sourceHash 불일치.

**Tech Stack:** Next.js 16·TS strict ESM·Drizzle+postgres-js·PGlite 테스트·Vitest·`claude` CLI(headless -p)·tsx 러너(weekly-run.ts 패턴).

**스펙:** `docs/superpowers/specs/2026-07-23-h-paper-agent-design.md` (§0 2패스·§1 입력·§2 콘텐츠·§3 스키마·§4 파이프라인·§4b 모델·§5d 피드백)

**엄수(이 저장소 실사고 이력):** 커밋 = Write로 `.git/CM` 작성 → bash `head -c1 .git/CM | od -An -tu1` 첫바이트 239면 재작성 → `git commit -F .git/CM` → rm. 트레일러 `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`. PowerShell Get/Set-Content 소스 치환 금지(Edit/python utf-8만). 마이그레이션은 sql+journal+snapshot 셋 다 커밋. dev·build 동시 금지. **db:migrate는 실행하되 Docker(ah-db-1) 기동 확인 선행.**

**브랜치:** `feat/h1-note-core` (master에서 분기)

---

## File Structure

- Create: `src/notes/types.ts` — 섹션 11종 상수·Anchor/NoteSections/NoteSignals 타입·파서(수동 검증·throw)
- Create: `src/notes/verify-anchors.ts` — 앵커 결정론 검증(순수)
- Create: `src/notes/context-package.ts` — 사실 패키지(A용)·체계 패키지(B용) 빌더
- Create: `src/notes/prompts.ts` — Pass A/B 프롬프트 조립(순수)·PROMPT_VERSION
- Create: `src/notes/ingest-note.ts` — 파스→검증→저장(A)·파스→가드→인박스 적립(B)
- Create: `src/notes/select-targets.ts` — 생성 대상 선정(무저장 큐 — 순수+쿼리)
- Create: `scripts/note-run.ts` — claude -p 러너(weekly-run 패턴·전용 풀)
- Create: `src/app/papers/[id]/note-view.tsx` — 허브 개요 예약석의 노트 렌더
- Modify: `src/db/schema.ts` — paperNotes 테이블·classifyInbox kind 3종 추가(TS-only)
- Modify: `src/app/papers/[id]/page.tsx` — 노트 로드·overview 주입
- Modify: `package.json` — `notes:run` 스크립트
- Test: `tests/notes/{types,verify-anchors,context-package,prompts,ingest-note,select-targets}.test.ts`

---

### Task 1: paperNotes 스키마 + 마이그레이션 0029

**Files:**
- Modify: `src/db/schema.ts` (classifyInbox 부근·paperNotes 신설)
- Create: `drizzle/0029_*.sql` + `drizzle/meta/_journal.json`(idx 29) + `drizzle/meta/0029_snapshot.json` (drizzle-kit generate가 생성)

- [ ] **Step 1: schema.ts에 paperNotes 추가** — classifyInbox 테이블 정의 아래에:

```ts
// ── H-1 §3 — 논문 정리 노트(가드레일 §6.5 ④의 명문화된 예외: 비싼 산출물 캐시, attentionCross 전례) ──
// 페이지=뷰 원칙: 저장은 구조화 섹션+앵커뿐, 렌더는 조립(note-view). 원문 변경 감지=sourceHash,
// 체계 스냅숏=contextSnapshot(§1 — 부분 무효화 판정 재료). "노트 없는 ready 논문"이 곧 생성 큐(무저장 파생).
export const paperNotes = pgTable("paper_notes", {
  paperId: uuid("paper_id")
    .primaryKey()
    .references(() => papers.id, { onDelete: "cascade" }),
  sections: jsonb("sections").notNull(), // NoteSections — 섹션 11종 {md, anchors[], status}
  signals: jsonb("signals").notNull(), // NoteSignals — Pass B 입력(개념·방법 후보·핵심 문제 요약)
  contextSnapshot: jsonb("context_snapshot").notNull(), // {areaSlugs, taskCount, conceptCount} 등 체계 요약
  model: text("model").notNull(), // 생성 모델(§4b — 재현성·하향 실측 재료)
  promptVersion: text("prompt_version").notNull(), // 프롬프트 개정 시 재생성 판정(§7)
  sourceHash: text("source_hash").notNull(), // fullText sha256 — 원문 변경 무효화
  createdAt: timestamp("created_at").notNull().defaultNow(),
});
```

- [ ] **Step 2: classifyInbox kind 3종 추가** — 기존 enum 배열을 확장(drizzle text enum은 TS-only — DDL 없음, 마이그레이션 불요. G 감사·07-09 실측 전례):

```ts
  kind: text("kind", {
    enum: [
      "unmapped_task", "unclassified_paper", "split_proposal", "merge_proposal",
      // H-1 Pass B(§0 판단 계층) — 적립만, 표시·승인 동작은 H-2. inbox-data가 아직 노출하지 않는다.
      "note_area_suggest", "note_task_link", "note_concept_link",
    ],
  }).notNull(),
```

- [ ] **Step 3: 마이그레이션 생성** — Run: `npx drizzle-kit generate` → `drizzle/0029_*.sql`에 `CREATE TABLE paper_notes`만 있는지 확인(classifyInbox 변경은 diff 없어야 정상 — TS-only 검증)
- [ ] **Step 4: DB 적용** — Run: `docker exec ah-db-1 pg_isready -U paperwiki && npm run db:migrate` → "migrations applied successfully". Docker 다운이면 적용 보류를 보고에 명시
- [ ] **Step 5: tsc+테스트** — Run: `npx tsc --noEmit && npx vitest run` → 전건 통과(PGlite가 0029 재생)
- [ ] **Step 6: Commit** — `feat: paper_notes 스키마(0029) + 인박스 note kind 3종 (H-1 §3)`

---

### Task 2: 노트 타입·파서 (src/notes/types.ts)

**Files:** Create: `src/notes/types.ts` · Test: `tests/notes/types.test.ts`

- [ ] **Step 1: 실패 테스트 작성**

```ts
import { describe, it, expect } from "vitest";
import { NOTE_SECTIONS, parsePassAOutput, parsePassBOutput } from "@/notes/types";

describe("notes/types", () => {
  it("섹션 키 11종·한국어 라벨을 노출한다", () => {
    expect(NOTE_SECTIONS).toHaveLength(11);
    expect(NOTE_SECTIONS[0]).toEqual({ key: "background", label: "연구 배경·동기" });
  });

  it("parsePassAOutput: 정상 JSON을 NoteSections+NoteSignals로 파싱한다", () => {
    const raw = JSON.stringify({
      sections: {
        background: { md: "GPT 이후 **scaling law** 탐구.", anchors: [{ quote: "scaling laws" }], status: "ok" },
      },
      signals: { concepts: ["scaling law"], methods: ["transformer"], problems: ["장문 일반화"] },
    });
    const out = parsePassAOutput(raw);
    expect(out.sections.background.status).toBe("ok");
    expect(out.signals.concepts).toEqual(["scaling law"]);
    // 미제출 섹션은 na로 채워진다(§2 정직 표기 — 누락≠오류)
    expect(out.sections.limitations.status).toBe("na");
  });

  it("parsePassAOutput: 코드펜스 감싼 JSON도 허용, 깨진 JSON은 throw", () => {
    expect(parsePassAOutput("```json\n{\"sections\":{},\"signals\":{}}\n```").sections.background.status).toBe("na");
    expect(() => parsePassAOutput("not json")).toThrow();
  });

  it("parsePassBOutput: 제안 배열을 파싱하고 빈 근거는 걸러낸다", () => {
    const raw = JSON.stringify({
      areaSuggest: { slug: "lm", reason: "LLM 사전학습", quotes: ["language model pretraining"] },
      taskLinks: [{ slug: "language-modelling", reason: "", quotes: [] }],
      conceptLinks: [{ slug: "scaling-law", isNew: false, reason: "핵심 주제", quotes: ["scaling laws"] }],
    });
    const out = parsePassBOutput(raw);
    expect(out.areaSuggest?.slug).toBe("lm");
    expect(out.taskLinks).toHaveLength(0); // 근거 없는 제안은 버린다(블랙박스 금지)
    expect(out.conceptLinks[0].slug).toBe("scaling-law");
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/notes/types.test.ts` → FAIL(모듈 없음)
- [ ] **Step 3: 구현**

```ts
// 노트 타입·파서(H-1 §2·§3) — LLM 출력의 수동 검증(zod 미사용 — 저장소 관례: 검증 실패는 throw→재시도).
// 용어 규칙(§2): 연구 용어 영어 보존은 프롬프트(§ Task 4) 책임 — 파서는 구조만 검증한다.

export const NOTE_SECTIONS = [
  { key: "background", label: "연구 배경·동기" },
  { key: "prior_limits", label: "기존 접근법 한계" },
  { key: "problems", label: "핵심 문제" },
  { key: "framework", label: "프레임워크" },
  { key: "principles", label: "핵심 원리" },
  { key: "components", label: "주요 구성요소" },
  { key: "flow", label: "전체 프로세스 흐름" },
  { key: "experiments", label: "실험 결과·성능·비용" },
  { key: "comparison", label: "기존 방법 비교·ablation" },
  { key: "use_cases", label: "실제 use case" },
  { key: "limitations", label: "한계" },
] as const;
export type NoteSectionKey = (typeof NOTE_SECTIONS)[number]["key"];

export type NoteAnchor = { quote: string; page: number | null; verified: boolean };
export type NoteSection = { md: string; anchors: NoteAnchor[]; status: "ok" | "insufficient" | "na" };
export type NoteSections = Record<NoteSectionKey, NoteSection>;
export type NoteSignals = { concepts: string[]; methods: string[]; problems: string[] };

export type PassAOutput = { sections: NoteSections; signals: NoteSignals };
export type NoteProposal = { slug: string; reason: string; quotes: string[]; isNew?: boolean };
export type PassBOutput = { areaSuggest: NoteProposal | null; taskLinks: NoteProposal[]; conceptLinks: NoteProposal[] };

const EMPTY_SECTION: NoteSection = { md: "", anchors: [], status: "na" };

/** 코드펜스·전후 잡담 허용 — 첫 { 부터 마지막 } 까지를 JSON으로 시도(기존 stripJsonFences 계열 관례). */
function extractJson(raw: string): unknown {
  const s = raw.indexOf("{");
  const e = raw.lastIndexOf("}");
  if (s < 0 || e <= s) throw new Error("노트 출력에서 JSON을 찾지 못했다");
  return JSON.parse(raw.slice(s, e + 1));
}

const strArr = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : [];

export function parsePassAOutput(raw: string): PassAOutput {
  const j = extractJson(raw) as { sections?: Record<string, unknown>; signals?: Record<string, unknown> };
  if (typeof j !== "object" || j === null || typeof j.sections !== "object" || j.sections === null)
    throw new Error("Pass A 출력에 sections가 없다");
  const sections = {} as NoteSections;
  for (const { key } of NOTE_SECTIONS) {
    const s = (j.sections as Record<string, unknown>)[key] as
      | { md?: unknown; anchors?: unknown; status?: unknown }
      | undefined;
    if (!s || typeof s.md !== "string" || s.md.trim() === "") {
      sections[key] = EMPTY_SECTION; // 미제출·빈 섹션 = na(§2 정직 표기)
      continue;
    }
    const anchors: NoteAnchor[] = Array.isArray(s.anchors)
      ? (s.anchors as Array<{ quote?: unknown }>)
          .filter((a) => typeof a?.quote === "string" && (a.quote as string).trim() !== "")
          .map((a) => ({ quote: (a.quote as string).trim(), page: null, verified: false }))
      : [];
    const status = s.status === "insufficient" ? "insufficient" : "ok";
    sections[key] = { md: s.md, anchors, status };
  }
  const sig = (j.signals ?? {}) as Record<string, unknown>;
  return { sections, signals: { concepts: strArr(sig.concepts), methods: strArr(sig.methods), problems: strArr(sig.problems) } };
}

/** 근거(quotes 또는 reason) 없는 제안은 버린다 — 블랙박스 금지(§0). */
function toProposal(v: unknown): NoteProposal | null {
  const p = v as { slug?: unknown; reason?: unknown; quotes?: unknown; isNew?: unknown } | null;
  if (!p || typeof p.slug !== "string" || p.slug.trim() === "") return null;
  const reason = typeof p.reason === "string" ? p.reason.trim() : "";
  const quotes = strArr(p.quotes);
  if (reason === "" && quotes.length === 0) return null;
  return { slug: p.slug.trim(), reason, quotes, isNew: p.isNew === true };
}

export function parsePassBOutput(raw: string): PassBOutput {
  const j = extractJson(raw) as { areaSuggest?: unknown; taskLinks?: unknown; conceptLinks?: unknown };
  const arr = (v: unknown) => (Array.isArray(v) ? v.map(toProposal).filter((x): x is NoteProposal => x !== null) : []);
  return { areaSuggest: toProposal(j.areaSuggest), taskLinks: arr(j.taskLinks), conceptLinks: arr(j.conceptLinks) };
}
```

- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/notes/types.test.ts` → PASS
- [ ] **Step 5: Commit** — `feat: 노트 타입·Pass A/B 출력 파서 (H-1 §2)`

---

### Task 3: 앵커 결정론 검증기 (src/notes/verify-anchors.ts)

**Files:** Create: `src/notes/verify-anchors.ts` · Test: `tests/notes/verify-anchors.test.ts`

- [ ] **Step 1: 실패 테스트**

```ts
import { describe, it, expect } from "vitest";
import { verifyAnchors, normalizeForMatch } from "@/notes/verify-anchors";

const pages = ["We study scaling laws for language models.", "Results:  attention   is all you need."];

describe("verifyAnchors", () => {
  it("공백 차이를 무시하고 원문 실존 인용을 페이지와 함께 verified 처리한다", () => {
    const out = verifyAnchors([{ quote: "attention is all\nyou need", page: null, verified: false }], pages, null);
    expect(out[0]).toEqual({ quote: "attention is all\nyou need", page: 2, verified: true });
  });
  it("원문에 없는 인용은 verified:false 유지(버리지 않는다 — §4 미배치 정직 표기)", () => {
    const out = verifyAnchors([{ quote: "made up sentence", page: null, verified: false }], pages, null);
    expect(out[0].verified).toBe(false);
    expect(out[0].page).toBeNull();
  });
  it("pages 없이 fullText만 있으면 page는 null, verified만 판단", () => {
    const out = verifyAnchors([{ quote: "scaling laws" }] as never, null, "big scaling  laws text");
    expect(out[0]).toEqual({ quote: "scaling laws", page: null, verified: true });
  });
  it("normalizeForMatch: 연속 공백·개행을 단일 공백으로, 소문자화", () => {
    expect(normalizeForMatch("A  b\nC")).toBe("a b c");
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/notes/verify-anchors.test.ts` → FAIL
- [ ] **Step 3: 구현**

```ts
// 앵커 결정론 검증(H-1 §4-2) — 모델 없음. "본문에 없으면 없다"를 코드로 강제:
// 생성된 quote가 원문에 실존해야 verified. 실패 앵커는 버리지 않고 false로 남긴다
// (세상의 밑줄 국소화 5.9% 교훈 — 못 찾은 것도 정보다). 공백·개행 정규화만 허용, 퍼지 매칭 금지
// (Elicit 결측 날조 교훈 — 관대한 매칭은 날조를 통과시킨다).
import type { NoteAnchor } from "./types";

export function normalizeForMatch(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

export function verifyAnchors(
  anchors: NoteAnchor[],
  pages: string[] | null,
  fullText: string | null,
): NoteAnchor[] {
  const normPages = pages?.map(normalizeForMatch) ?? null;
  const normFull = fullText != null ? normalizeForMatch(fullText) : null;
  return anchors.map((a) => {
    const q = normalizeForMatch(a.quote);
    if (q.length < 8) return { ...a, page: null, verified: false }; // 너무 짧은 인용은 우연 일치 위험 — 미배치 처리
    if (normPages) {
      const idx = normPages.findIndex((p) => p.includes(q));
      if (idx >= 0) return { ...a, page: idx + 1, verified: true };
    }
    if (normFull?.includes(q)) return { ...a, page: null, verified: true };
    return { ...a, page: null, verified: false };
  });
}
```

- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/notes/verify-anchors.test.ts` → PASS
- [ ] **Step 5: Commit** — `feat: 앵커 결정론 검증기 — 실존 인용만 verified·미배치 보존 (H-1 §4)`

---

### Task 4: 컨텍스트 패키지 빌더 (src/notes/context-package.ts)

**Files:** Create: `src/notes/context-package.ts` · Test: `tests/notes/context-package.test.ts` (PGlite — `tests/helpers/db.ts`의 createTestDb 관례)

- [ ] **Step 1: 실패 테스트** — PGlite에 논문 3편·citations 1쌍·my_areas 시드·classifyInbox rejected 1건을 심고:

```ts
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, citations, myAreas, classifyInbox } from "@/db/schema";
import { buildFactPackage, buildSystemPackage } from "@/notes/context-package";

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => { db = await createTestDb(); });

describe("context-package", () => {
  it("buildFactPackage: 직계 인용 이웃(양방향)을 제목·연도·방향으로 반환한다", async () => {
    const [a] = await db.insert(papers).values({ title: "A", status: "ready", publicationDate: "2020-01" }).returning();
    const [b] = await db.insert(papers).values({ title: "B", status: "ready", publicationDate: "2022-05" }).returning();
    // B가 A를 인용(citing=B, cited=A — §6b 방향 규약)
    await db.insert(citations).values({ citingId: b.id, citedId: a.id, tier: "load", grade: 1, origin: "local", status: "auto", signals: {} });
    const pkgB = await buildFactPackage(db, b.id);
    expect(pkgB.neighbors).toEqual([{ title: "A", year: "2020-01", relation: "cites" }]);
    const pkgA = await buildFactPackage(db, a.id);
    expect(pkgA.neighbors).toEqual([{ title: "B", year: "2022-05", relation: "cited_by" }]);
  });

  it("buildSystemPackage: Area 전체·거절 피드(해당 논문 note_* rejected)를 담는다", async () => {
    await db.insert(myAreas).values({ slug: "lm", name: "NLP·LLM", hue: "#6f9dff" });
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(classifyInbox).values({
      kind: "note_area_suggest", status: "rejected",
      payload: { paperId: p.id, slug: "vision", reason: "오판" },
    });
    const pkg = await buildSystemPackage(db, p.id);
    expect(pkg.areas).toEqual([{ slug: "lm", name: "NLP·LLM" }]);
    expect(pkg.rejectedRecent).toEqual([{ kind: "note_area_suggest", slug: "vision" }]);
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/notes/context-package.test.ts` → FAIL
- [ ] **Step 3: 구현**

```ts
// 컨텍스트 패키지(H-1 §1) — 분리 기준 "사실은 A로, 체계는 B로"(§0 2패스).
// FactPackage(Pass A): 서재 인용 이웃(결정론 사실 — citations 직읽기, §6b 방향: citing이 cites).
// SystemPackage(Pass B): Area 전체 리스트·Task slug·개념 slug(현행 원천: 동결 wikiPages concept —
//   H-3에서 개념층으로 교체 예정 주석)·거절 피드(§5d — 해당 논문 note_* rejected).
// 전량 로드 금지 — 컬럼 투영·상한. 예산: 이웃 ≤12·거절 ≤10.
import { and, desc, eq, inArray, or } from "drizzle-orm";
import { papers, citations, myAreas, tasks, wikiPages, classifyInbox } from "@/db/schema";
import type { Db } from "@/db/client";

const NEIGHBOR_CAP = 12;

export type FactPackage = { neighbors: Array<{ title: string; year: string | null; relation: "cites" | "cited_by" }> };
export type SystemPackage = {
  areas: Array<{ slug: string; name: string }>;
  taskSlugs: string[];
  conceptSlugs: string[];
  rejectedRecent: Array<{ kind: string; slug: string }>;
};

export async function buildFactPackage(db: Db, paperId: string): Promise<FactPackage> {
  const rows = await db
    .select({ citingId: citations.citingId, citedId: citations.citedId })
    .from(citations)
    .where(and(or(eq(citations.citingId, paperId), eq(citations.citedId, paperId)), inArray(citations.status, ["auto", "approved"])));
  const ids = [...new Set(rows.map((r) => (r.citingId === paperId ? r.citedId : r.citingId)))].slice(0, NEIGHBOR_CAP);
  if (ids.length === 0) return { neighbors: [] };
  const metas = await db
    .select({ id: papers.id, title: papers.title, year: papers.publicationDate })
    .from(papers)
    .where(inArray(papers.id, ids));
  const metaOf = new Map(metas.map((m) => [m.id, m]));
  const neighbors = rows
    .map((r) => {
      const otherId = r.citingId === paperId ? r.citedId : r.citingId;
      const m = metaOf.get(otherId);
      if (!m) return null;
      return { title: m.title ?? "(무제)", year: m.year, relation: (r.citingId === paperId ? "cites" : "cited_by") as const };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .slice(0, NEIGHBOR_CAP);
  return { neighbors };
}

export async function buildSystemPackage(db: Db, paperId: string): Promise<SystemPackage> {
  const [areaRows, taskRows, conceptRows, rejectedRows] = await Promise.all([
    db.select({ slug: myAreas.slug, name: myAreas.name }).from(myAreas),
    db.select({ slug: tasks.slug }).from(tasks),
    // 개념 목록 현행 원천 = 동결 wikiPages(type concept) — 중복 개념 제안 방지용 대조 목록으로만 사용.
    // H-3 위키층에서 개념층 테이블로 교체한다(스펙 §5b).
    db.select({ slug: wikiPages.slug }).from(wikiPages).where(eq(wikiPages.type, "concept")),
    db
      .select({ kind: classifyInbox.kind, payload: classifyInbox.payload })
      .from(classifyInbox)
      .where(and(eq(classifyInbox.status, "rejected"), inArray(classifyInbox.kind, ["note_area_suggest", "note_task_link", "note_concept_link"])))
      .orderBy(desc(classifyInbox.createdAt))
      .limit(50),
  ]);
  const rejectedRecent = rejectedRows
    .filter((r) => (r.payload as { paperId?: string })?.paperId === paperId)
    .slice(0, 10)
    .map((r) => ({ kind: r.kind, slug: ((r.payload as { slug?: string })?.slug ?? "") }));
  return {
    areas: areaRows,
    taskSlugs: taskRows.map((t) => t.slug ?? "").filter(Boolean),
    conceptSlugs: conceptRows.map((c) => c.slug).filter(Boolean),
    rejectedRecent,
  };
}
```

- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/notes/context-package.test.ts` → PASS (스키마 실제 컬럼명과 다르면 — citations 시드 필수 컬럼·papers status enum — 테스트 시드를 스키마에 맞춰 조정하되 검증 의미는 유지)
- [ ] **Step 5: Commit** — `feat: 컨텍스트 패키지 빌더 — 사실(A)/체계(B) 분리·거절 피드 (H-1 §1·§5d)`

---

### Task 5: Pass A/B 프롬프트 (src/notes/prompts.ts)

**Files:** Create: `src/notes/prompts.ts` · Test: `tests/notes/prompts.test.ts`

- [ ] **Step 1: 실패 테스트**

```ts
import { describe, it, expect } from "vitest";
import { buildPassAPrompt, buildPassBPrompt, PROMPT_VERSION } from "@/notes/prompts";

describe("prompts", () => {
  it("PROMPT_VERSION은 h1- 접두 문자열", () => {
    expect(PROMPT_VERSION.startsWith("h1-")).toBe(true);
  });
  it("Pass A: 용어 보존·JSON-only·섹션 키·원문·이웃이 프롬프트에 들어간다", () => {
    const p = buildPassAPrompt({
      title: "Scaling Laws",
      context: "본문본문",
      fact: { neighbors: [{ title: "GPT-3", year: "2020-05", relation: "cited_by" }] },
    });
    for (const s of ["연구 용어", "JSON", "background", "limitations", "본문본문", "GPT-3", "cited_by"])
      expect(p).toContain(s);
    expect(p).toContain("본문에 없으면"); // 날조 금지 지시(§2)
  });
  it("Pass B: 체계 목록·거절 피드·제안 JSON 형식이 들어간다", () => {
    const p = buildPassBPrompt({
      title: "Scaling Laws",
      signals: { concepts: ["scaling law"], methods: [], problems: [] },
      sectionsDigest: "핵심 문제: 장문 일반화",
      system: { areas: [{ slug: "lm", name: "NLP·LLM" }], taskSlugs: ["language-modelling"], conceptSlugs: ["attention"], rejectedRecent: [{ kind: "note_area_suggest", slug: "vision" }] },
    });
    for (const s of ["lm", "language-modelling", "attention", "vision", "재상정하지", "areaSuggest"]) expect(p).toContain(s);
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/notes/prompts.test.ts` → FAIL
- [ ] **Step 3: 구현**

```ts
// Pass A/B 프롬프트(H-1 §2·§4b) — 순수 문자열 조립. 스키마 문서(Karpathy ③)의 실현체가 이 주입이다(§5b).
// 개정 시 PROMPT_VERSION을 올려야 재생성 판정이 작동한다(§7 리스크 3).
import { NOTE_SECTIONS, type NoteSignals } from "./types";
import type { FactPackage, SystemPackage } from "./context-package";

export const PROMPT_VERSION = "h1-1";

const TERM_RULE =
  "연구 용어(모델명·기법·지표 — 예: transformer, attention, ablation, BLEU)는 영어 원형을 보존하고 번역하지 마라. 설명 문장은 한국어로 쓴다.";
const NO_FABRICATION =
  "각 섹션의 anchors에는 본문에서 그대로 옮긴 원문 인용(영어)을 담아라. 본문에 없으면 만들지 말고 해당 섹션 status를 \"insufficient\" 또는 \"na\"로 표기하라 — 본문에 없으면 없다고 하는 것이 정답이다.";

export function buildPassAPrompt(input: { title: string; context: string; fact: FactPackage }): string {
  const sectionList = NOTE_SECTIONS.map((s) => `- ${s.key}: ${s.label}`).join("\n");
  const neighbors =
    input.fact.neighbors.length > 0
      ? input.fact.neighbors.map((n) => `- [${n.relation}] ${n.title} (${n.year ?? "?"})`).join("\n")
      : "(없음)";
  return [
    `너는 AI 논문 정리 전문가다. 아래 논문을 깊게 읽고 구조화 정리 노트를 JSON으로만 출력하라(설명·서문 금지).`,
    TERM_RULE,
    NO_FABRICATION,
    `서재 인용 이웃(사실 — "기존 접근법 한계"에서 해당되면 실명으로 언급 가능):\n${neighbors}`,
    `출력 형식(JSON): {"sections": {<key>: {"md": string, "anchors": [{"quote": string}], "status": "ok"|"insufficient"|"na"}}, "signals": {"concepts": string[], "methods": string[], "problems": string[]}}`,
    `sections의 key는 다음 11종만 사용:\n${sectionList}`,
    `signals는 Pass B(분류 제안)의 입력이다 — 이 논문의 핵심 개념·방법·문제를 영어 소문자 슬러그 스타일로.`,
    `# 논문: ${input.title}`,
    `# 본문:\n${input.context}`,
  ].join("\n\n");
}

export function buildPassBPrompt(input: {
  title: string;
  signals: NoteSignals;
  sectionsDigest: string;
  system: SystemPackage;
}): string {
  const areas = input.system.areas.map((a) => `- ${a.slug}: ${a.name}`).join("\n");
  const rejected =
    input.system.rejectedRecent.length > 0
      ? input.system.rejectedRecent.map((r) => `- ${r.kind}: ${r.slug}`).join("\n")
      : "(없음)";
  return [
    `너는 논문 분류 보조자다. 아래 노트 요약을 근거로 분류·연결을 제안하라. JSON으로만 출력(설명 금지).`,
    `규칙: 확신 없으면 제안하지 마라(빈 값 허용). 모든 제안에 reason(한국어 한 줄)과 quotes(노트 anchors에서 재인용)를 달아라.`,
    `기존에 거절된 제안(아래 목록)은 근거가 새로 생기지 않았다면 재상정하지 마라:\n${rejected}`,
    `내 Area 전체 목록(이 중에서만 areaSuggest 선택):\n${areas}`,
    `Task slug 목록(이 중에서만 taskLinks 선택): ${input.system.taskSlugs.join(", ") || "(없음)"}`,
    `기존 개념 slug 목록(같은 개념이면 기존 slug 재사용, 정말 새로우면 isNew:true): ${input.system.conceptSlugs.join(", ") || "(없음)"}`,
    `출력 형식: {"areaSuggest": {"slug","reason","quotes"}|null, "taskLinks": [{"slug","reason","quotes"}], "conceptLinks": [{"slug","reason","quotes","isNew"}]}`,
    `# 논문: ${input.title}`,
    `# 노트 신호: ${JSON.stringify(input.signals)}`,
    `# 노트 요약:\n${input.sectionsDigest}`,
  ].join("\n\n");
}
```

- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/notes/prompts.test.ts` → PASS
- [ ] **Step 5: Commit** — `feat: Pass A/B 프롬프트 — 용어 보존·날조 금지·거절 피드 주입 (H-1 §2·§5d)`

---

### Task 6: 파스→검증→저장 (src/notes/ingest-note.ts)

**Files:** Create: `src/notes/ingest-note.ts` · Test: `tests/notes/ingest-note.test.ts` (PGlite)

- [ ] **Step 1: 실패 테스트**

```ts
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, paperNotes, classifyInbox } from "@/db/schema";
import { eq } from "drizzle-orm";
import { ingestPassA, ingestPassB, sourceHashOf } from "@/notes/ingest-note";

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => { db = await createTestDb(); });

const RAW_A = JSON.stringify({
  sections: { background: { md: "**scaling law** 연구.", anchors: [{ quote: "scaling laws" }], status: "ok" } },
  signals: { concepts: ["scaling law"], methods: [], problems: [] },
});

describe("ingest-note", () => {
  it("ingestPassA: 파스→앵커 검증→upsert, 재실행 시 교체(중복 행 없음)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "we study scaling laws." }).returning();
    await ingestPassA(db, p.id, RAW_A, { model: "opus", contextSnapshot: { areaSlugs: ["lm"] } });
    await ingestPassA(db, p.id, RAW_A, { model: "opus", contextSnapshot: { areaSlugs: ["lm"] } });
    const rows = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(rows).toHaveLength(1);
    const bg = (rows[0].sections as Record<string, { anchors: Array<{ verified: boolean }> }>).background;
    expect(bg.anchors[0].verified).toBe(true); // fullText 실존 → verified
    expect(rows[0].sourceHash).toBe(sourceHashOf("we study scaling laws."));
  });

  it("ingestPassB: 제안을 인박스에 적립하고, rejected 동일 제안은 재상정 가드로 스킵", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(classifyInbox).values({ kind: "note_area_suggest", status: "rejected", payload: { paperId: p.id, slug: "vision" } });
    const raw = JSON.stringify({
      areaSuggest: { slug: "vision", reason: "재상정 시도", quotes: ["x"] }, // 거절된 것 — 스킵돼야
      taskLinks: [{ slug: "language-modelling", reason: "LM task", quotes: ["language model"] }],
      conceptLinks: [],
    });
    const n = await ingestPassB(db, p.id, raw);
    expect(n).toBe(1); // taskLink 1건만 적립
    const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
    expect(pend).toHaveLength(1);
    expect(pend[0].kind).toBe("note_task_link");
    expect((pend[0].payload as { paperId: string }).paperId).toBe(p.id);
  });

  it("ingestPassB: 같은 pending 제안이 이미 있으면 중복 적립하지 않는다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const raw = JSON.stringify({ areaSuggest: { slug: "lm", reason: "r", quotes: ["q"] }, taskLinks: [], conceptLinks: [] });
    await ingestPassB(db, p.id, raw);
    await ingestPassB(db, p.id, raw);
    const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
    expect(pend).toHaveLength(1);
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/notes/ingest-note.test.ts` → FAIL
- [ ] **Step 3: 구현**

```ts
// 파스→검증→저장(H-1 §4) — Pass A는 paper_notes 전량 교체 upsert(트랜잭션),
// Pass B는 인박스 적립만(§0 판단 계층 — 표시·승인은 H-2). 재상정 가드(§5d)는 결정론:
// 같은 (paperId, kind, slug)의 rejected/pending 이 있으면 스킵. LLM 판단이 아니라 대조다.
import { createHash } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { papers, paperNotes, classifyInbox } from "@/db/schema";
import type { Db } from "@/db/client";
import { parsePassAOutput, parsePassBOutput, type NoteSections } from "./types";
import { verifyAnchors } from "./verify-anchors";

export function sourceHashOf(fullText: string | null): string {
  return createHash("sha256").update(fullText ?? "").digest("hex").slice(0, 32);
}

export async function ingestPassA(
  db: Db,
  paperId: string,
  raw: string,
  meta: { model: string; contextSnapshot: unknown },
): Promise<void> {
  const [paper] = await db.select({ pages: papers.pages, fullText: papers.fullText }).from(papers).where(eq(papers.id, paperId));
  if (!paper) throw new Error(`paper ${paperId} not found`);
  const out = parsePassAOutput(raw);
  const sections = {} as NoteSections;
  for (const [key, s] of Object.entries(out.sections))
    (sections as Record<string, unknown>)[key] = { ...s, anchors: verifyAnchors(s.anchors, paper.pages as string[] | null, paper.fullText) };
  const { PROMPT_VERSION } = await import("./prompts"); // 순환 없는 지연 참조(prompts→types만 의존)
  const values = {
    paperId,
    sections,
    signals: out.signals,
    contextSnapshot: meta.contextSnapshot,
    model: meta.model,
    promptVersion: PROMPT_VERSION,
    sourceHash: sourceHashOf(paper.fullText),
  };
  await db.insert(paperNotes).values(values).onConflictDoUpdate({ target: paperNotes.paperId, set: values });
}

const KIND_OF = { area: "note_area_suggest", task: "note_task_link", concept: "note_concept_link" } as const;

/** 적립 건수 반환. 재상정 가드: (paperId, kind, slug) 기존 rejected/pending 존재 시 스킵. */
export async function ingestPassB(db: Db, paperId: string, raw: string): Promise<number> {
  const out = parsePassBOutput(raw);
  const candidates = [
    ...(out.areaSuggest ? [{ kind: KIND_OF.area, p: out.areaSuggest }] : []),
    ...out.taskLinks.map((p) => ({ kind: KIND_OF.task, p })),
    ...out.conceptLinks.map((p) => ({ kind: KIND_OF.concept, p })),
  ];
  if (candidates.length === 0) return 0;
  const existing = await db
    .select({ kind: classifyInbox.kind, payload: classifyInbox.payload, status: classifyInbox.status })
    .from(classifyInbox)
    .where(and(inArray(classifyInbox.kind, Object.values(KIND_OF)), inArray(classifyInbox.status, ["pending", "rejected"])));
  const seen = new Set(
    existing
      .filter((e) => (e.payload as { paperId?: string })?.paperId === paperId)
      .map((e) => `${e.kind}:${(e.payload as { slug?: string })?.slug ?? ""}`),
  );
  let n = 0;
  for (const c of candidates) {
    if (seen.has(`${c.kind}:${c.p.slug}`)) continue;
    await db.insert(classifyInbox).values({
      kind: c.kind,
      status: "pending",
      payload: { paperId, slug: c.p.slug, reason: c.p.reason, quotes: c.p.quotes, isNew: c.p.isNew === true },
    });
    n++;
  }
  return n;
}
```

- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/notes/ingest-note.test.ts` → PASS
- [ ] **Step 5: inbox-data 노출 가드 확인** — `src/app/inbox/inbox-data.ts`가 kind 4종 명시 필터인지 grep. 명시 필터가 아니면(전량 조회) note_* 3종을 제외하는 1줄 추가 + 주석 `// H-1: note_* kind는 적립만 — 표시·승인은 H-2에서`. Run: `npx vitest run` 전건
- [ ] **Step 6: Commit** — `feat: 노트 저장·제안 적립 — 앵커 검증 결합·재상정 가드·중복 방지 (H-1 §4·§5d)`

---

### Task 7: 대상 선정 + claude -p 러너

**Files:** Create: `src/notes/select-targets.ts`, `scripts/note-run.ts` · Modify: `package.json` · Test: `tests/notes/select-targets.test.ts`

- [ ] **Step 1: 실패 테스트 (select-targets)**

```ts
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, paperNotes } from "@/db/schema";
import { selectNoteTargets } from "@/notes/select-targets";
import { sourceHashOf } from "@/notes/ingest-note";

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => { db = await createTestDb(); });

describe("selectNoteTargets", () => {
  it("노트 없는 ready+active+fullText 논문만, pinned 우선, limit 적용", async () => {
    const mk = (t: string, extra: object = {}) =>
      db.insert(papers).values({ title: t, status: "ready", mapStatus: "active", fullText: "x", ...extra }).returning();
    const [plain] = await mk("plain");
    const [pinned] = await mk("pinned", { queueState: "pinned" });
    await mk("no-text", { fullText: null }); // 제외
    const [noted] = await mk("noted");
    await db.insert(paperNotes).values({
      paperId: noted.id, sections: {}, signals: {}, contextSnapshot: {},
      model: "m", promptVersion: "h1-1", sourceHash: sourceHashOf("x"),
    }); // 최신 노트 있음 — 제외
    const out = await selectNoteTargets(db, 10);
    expect(out.map((o) => o.id)).toEqual([pinned.id, plain.id]); // pinned 우선
    expect(await selectNoteTargets(db, 1)).toHaveLength(1);
  });

  it("sourceHash 불일치(원문 변경) 논문은 재생성 대상", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", mapStatus: "active", fullText: "new text" }).returning();
    await db.insert(paperNotes).values({
      paperId: p.id, sections: {}, signals: {}, contextSnapshot: {},
      model: "m", promptVersion: "h1-1", sourceHash: sourceHashOf("old text"),
    });
    expect((await selectNoteTargets(db, 10)).map((o) => o.id)).toEqual([p.id]);
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/notes/select-targets.test.ts` → FAIL
- [ ] **Step 3: 구현 (select-targets.ts)**

```ts
// 생성 대상 선정(H-1 §3) — "노트 없는(또는 무효화된) ready 논문"이 곧 큐: 무저장 파생(가드레일 ④).
// 우선순위: pinned(주력 — §4-1) → 최신 추가순. promptVersion 불일치도 무효화로 친다(§7).
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { papers, paperNotes } from "@/db/schema";
import type { Db } from "@/db/client";
import { sourceHashOf } from "./ingest-note";
import { PROMPT_VERSION } from "./prompts";

export type NoteTarget = { id: string; title: string };

export async function selectNoteTargets(db: Db, limit: number): Promise<NoteTarget[]> {
  const rows = await db
    .select({
      id: papers.id, title: papers.title, fullText: papers.fullText, queueState: papers.queueState,
      createdAt: papers.createdAt, noteHash: paperNotes.sourceHash, notePv: paperNotes.promptVersion,
    })
    .from(papers)
    .leftJoin(paperNotes, eq(paperNotes.paperId, papers.id))
    .where(and(eq(papers.status, "ready"), eq(papers.mapStatus, "active"), isNotNull(papers.fullText)))
    .orderBy(desc(papers.createdAt));
  return rows
    .filter((r) => r.noteHash == null || r.noteHash !== sourceHashOf(r.fullText) || r.notePv !== PROMPT_VERSION)
    .sort((a, b) => (a.queueState === "pinned" ? 0 : 1) - (b.queueState === "pinned" ? 0 : 1))
    .slice(0, limit)
    .map((r) => ({ id: r.id, title: r.title ?? "(무제)" }));
}
```

- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/notes/select-targets.test.ts` → PASS
- [ ] **Step 5: 러너 작성 (scripts/note-run.ts)** — weekly-run.ts의 풀·DB 대기 패턴을 그대로 차용:

```ts
/**
 * H-1 노트 러너 — dev 서버 없이 tsx로 직접 실행. Pass A→B를 논문당 연속 실행(§0).
 * 실행: `npm run notes:run`(기본 3편) · `npm run notes:run -- --limit 5` · `-- --paper <id>` · `-- --model sonnet`
 * 모델(§4b): 기본 = claude CLI 기본 모델(Opus). 한도 압박 시 --model sonnet 폴백.
 * claude -p는 stdin으로 프롬프트를 받는다(긴 프롬프트 — 인자 길이 한계 회피).
 */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { execFileSync } from "node:child_process";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { buildPaperContext } from "@/papers/context";
import { buildFactPackage, buildSystemPackage } from "@/notes/context-package";
import { buildPassAPrompt, buildPassBPrompt } from "@/notes/prompts";
import { ingestPassA, ingestPassB } from "@/notes/ingest-note";
import { selectNoteTargets } from "@/notes/select-targets";
import { NOTE_SECTIONS, parsePassAOutput } from "@/notes/types";

function log(msg: string) { console.log(`[note-run ${new Date().toISOString()}] ${msg}`); }

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
}

/** claude -p 호출 — stdin 프롬프트·stdout 텍스트. 실패는 throw(호출부가 논문 단위로 격리). */
function claudeP(prompt: string, model: string | null): string {
  const args = ["-p"];
  if (model) args.push("--model", model);
  return execFileSync("claude", args, { input: prompt, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 15 * 60_000 });
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL 없음 — --env-file=.env.local 확인");
  const sql = postgres(url, { max: 2 });
  const db = drizzle(sql, { schema }) as unknown as Db;
  try {
    const model = arg("model"); // null이면 CLI 기본(Opus)
    const paperArg = arg("paper");
    const limit = paperArg ? 1 : Number(arg("limit") ?? 3);
    const targets = paperArg
      ? [{ id: paperArg, title: "(지정)" }]
      : await selectNoteTargets(db, limit);
    log(`대상 ${targets.length}편 (limit ${limit}${model ? `, model ${model}` : ""})`);
    for (const t of targets) {
      try {
        const [p] = await db.select().from(papers).where(eq(papers.id, t.id));
        if (!p?.fullText) { log(`skip ${t.id} — fullText 없음`); continue; }
        const fact = await buildFactPackage(db, p.id);
        const context = buildPaperContext({ pages: p.pages as string[] | null, fullText: p.fullText });
        log(`Pass A: ${p.title}`);
        const rawA = claudeP(buildPassAPrompt({ title: p.title ?? "(무제)", context, fact }), model);
        const system = await buildSystemPackage(db, p.id);
        await ingestPassA(db, p.id, rawA, {
          model: model ?? "cli-default",
          contextSnapshot: { areaSlugs: system.areas.map((a) => a.slug), taskCount: system.taskSlugs.length, conceptCount: system.conceptSlugs.length },
        });
        // Pass B — A 출력(신호+요약)을 입력으로 같은 배치 연속(§0). 요약 = 섹션별 첫 200자.
        const a = parsePassAOutput(rawA);
        const digest = NOTE_SECTIONS
          .map((s) => ({ s, sec: a.sections[s.key] }))
          .filter(({ sec }) => sec.status !== "na")
          .map(({ s, sec }) => `## ${s.label}\n${sec.md.slice(0, 200)}`)
          .join("\n");
        log(`Pass B: ${p.title}`);
        const rawB = claudeP(buildPassBPrompt({ title: p.title ?? "(무제)", signals: a.signals, sectionsDigest: digest, system }), model);
        const n = await ingestPassB(db, p.id, rawB);
        log(`완료 ${p.title} — 제안 ${n}건 적립`);
      } catch (e) {
        log(`실패 ${t.id}: ${(e instanceof Error ? e.message : String(e)).replace(/ /g, "").slice(0, 300)}`); // 논문 단위 격리 — 다음으로
      }
    }
  } finally {
    await sql.end();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
```

- [ ] **Step 6: package.json 스크립트** — `"notes:run": "tsx --env-file=.env.local scripts/note-run.ts"` (ops:weekly 옆에)
- [ ] **Step 7: 정적 검증** — Run: `npx tsc --noEmit && npx vitest run` → 전건 통과. (claude CLI 실호출은 여기서 하지 않는다 — 최종 E2E 단계에서 1편 실측)
- [ ] **Step 8: Commit** — `feat: 노트 대상 선정 + claude -p 러너 — pinned 우선·논문 단위 격리 (H-1 §4)`

---

### Task 8: 허브 노트 뷰 (개요 탭 예약석)

**Files:** Create: `src/app/papers/[id]/note-view.tsx` · Modify: `src/app/papers/[id]/page.tsx`

- [ ] **Step 1: note-view.tsx 작성** — 서버 컴포넌트. paper-tabs 주석의 예약석 규약("위키 뷰가 붙으면 overview prop을 교체")을 따르되, **노트가 없으면 기존 개요를 그대로** 쓴다:

```tsx
// 정리 노트 뷰(H-1 §5) — 허브 개요 탭 예약석(paper-tabs 주석: "D-2c 위키 뷰의 예약석")의 실현.
// 페이지=뷰: paper_notes.sections를 조립 렌더. 앵커는 인용문+p.N 표기(verified=false는 "미배치" 뱃지 —
// §4 정직 표기). 앵커→리더 페이지 점프·대조 패널은 H-2. ReactMarkdown+KaTeX는 wiki 페이지 전례.
import ReactMarkdown from "react-markdown";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { NOTE_SECTIONS, type NoteSections, type NoteAnchor } from "@/notes/types";

function AnchorChips({ anchors }: { anchors: NoteAnchor[] }) {
  if (anchors.length === 0) return null;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
      {anchors.map((a, i) => (
        <span
          key={i}
          title={a.quote}
          style={{
            fontSize: 10.5, padding: "1px 8px", borderRadius: 999,
            border: `1px solid ${a.verified ? "var(--border)" : "var(--err)"}`,
            color: a.verified ? "var(--muted)" : "var(--err)",
            maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
          }}
        >
          {a.verified ? `“${a.quote.slice(0, 40)}…”${a.page != null ? ` · p.${a.page}` : ""}` : "미배치 인용"}
        </span>
      ))}
    </div>
  );
}

export default function NoteView({ sections, model, createdAt }: { sections: NoteSections; model: string; createdAt: Date }) {
  const visible = NOTE_SECTIONS.filter((s) => sections[s.key]?.status !== "na");
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <p style={{ margin: 0, fontSize: 11, color: "var(--muted)" }}>
        정리 노트 · {model} · {createdAt.toISOString().slice(0, 10)} — 인용 칩에 마우스를 올리면 원문 발췌
      </p>
      {visible.map((s) => {
        const sec = sections[s.key];
        return (
          <section key={s.key}>
            <h3 style={{ fontSize: 13, fontWeight: 600, margin: "0 0 4px", color: "var(--text)" }}>
              {s.label}
              {sec.status === "insufficient" && (
                <span style={{ marginLeft: 8, fontSize: 10.5, color: "var(--muted)" }}>(본문 근거 부족)</span>
              )}
            </h3>
            <div style={{ fontSize: 13, lineHeight: 1.65 }}>
              <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>{sec.md}</ReactMarkdown>
            </div>
            <AnchorChips anchors={sec.anchors} />
          </section>
        );
      })}
    </div>
  );
}
```

- [ ] **Step 2: page.tsx 주입** — 노트 로드 후 overview prop 앞단에 배치(노트 있으면 노트가 개요의 본문, 기존 초록 블록은 노트 아래 유지 — 기존 개요 구성은 삭제하지 않는다):

```tsx
// page.tsx 데이터 로드부에 추가:
import { paperNotes } from "@/db/schema";
import NoteView from "./note-view";
import type { NoteSections } from "@/notes/types";
// ...기존 병렬 로드에:
const [note] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, id));
// ...overview JSX(기존 초록·수용 블록)를 감싸는 자리에서:
overview={
  <>
    {note ? (
      <NoteView sections={note.sections as NoteSections} model={note.model} createdAt={note.createdAt} />
    ) : (
      <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>
        정리 노트 없음 — <code>npm run notes:run</code>으로 생성(H-1). 자동 트리거는 H-5.
      </p>
    )}
    {/* 기존 개요(초록 등)는 노트 아래 그대로 */}
    {기존_overview_JSX}
  </>
}
```

(정확한 기존 JSX 구조는 구현 시 page.tsx를 읽고 그 자리에서 감싼다 — 기존 요소 삭제 금지.)

- [ ] **Step 3: 검증** — Run: `npx tsc --noEmit && npx vitest run` 전건 + dev 서버 SSR: `curl -s http://localhost:3000/papers/<실존id> | grep -o "정리 노트 없음"` → 1건(아직 노트 미생성 상태)
- [ ] **Step 4: Commit** — `feat: 허브 개요 탭 노트 뷰 — 예약석 실현·미배치 정직 표기 (H-1 §5)`

---

### Task 9: E2E 1편 실측 + 문서

**Files:** Modify: `docs/superpowers/specs/2026-07-23-h-paper-agent-design.md`(§9)·`docs/superpowers/plans/ROADMAP.md`

- [ ] **Step 1: 실측 준비 확인** — Run: `claude --version`(CLI 존재), `docker exec ah-db-1 pg_isready -U paperwiki`, dev 서버 3000 응답
- [ ] **Step 2: 1편 실행** — Run: `npm run notes:run -- --limit 1` → 로그에 "Pass A → Pass B → 완료 · 제안 N건". 실패 시 원인(로그 300자)을 보고에 그대로 싣는다 — **성공 조작 금지**
- [ ] **Step 3: 결과 검증 SQL** —
  `docker exec ah-db-1 psql -U paperwiki -d paperwiki -c "select paper_id, model, prompt_version, length(sections::text) from paper_notes"` → 1행.
  `... -c "select kind, status from classify_inbox where kind like 'note_%'"` → pending N행.
  앵커 verified 비율: `... -c "select sections::text from paper_notes"`에서 verified true/false 수를 보고에 기록(§4-4 실측 데이터의 첫 표본)
- [ ] **Step 4: 허브 육안 재료** — 해당 논문 허브 URL을 보고에 적시(사용자 검수용)
- [ ] **Step 5: 문서** — 스펙 §9에 H-1 완료 기록(커밋·테스트 수·실측 결과 요약), ROADMAP G 항목 아래 H-1 한 줄
- [ ] **Step 6: Commit** — `docs: H-1 완료 기록 — 1편 실측 결과 포함`

---

## Self-Review 결과

- **스펙 커버리지**: §3 스키마(Task 1)·§2 콘텐츠/용어(Task 2·5)·§4-2 앵커 검증(Task 3)·§1 패키지(Task 4)·§5d 거절 피드(Task 4·5·6)·§4-1 생성/우선순위(Task 7)·§5 허브 탭(Task 8)·§4b 모델(Task 7 --model). **비스코프 확인**: 트리거 자동화(H-5)·인박스 표시/승인(H-2)·리더 대조 패널(H-2)·Pass C(H-3)는 이 플랜에 없음이 맞다.
- **타입 일관성**: NoteAnchor·NoteSections·PROMPT_VERSION·sourceHashOf가 Task 2·3·6·7에서 동일 시그니처.
- **주의**: 테스트 시드의 papers/citations 필수 컬럼이 실제 스키마와 다를 수 있음 — 구현자는 시드를 스키마에 맞추되 검증 의미(assert 대상)는 유지할 것.
