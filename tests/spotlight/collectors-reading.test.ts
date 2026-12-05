/**
 * 수집기 — 읽을 거리 8종(2026-10-07 시안 C → 2차 · 스펙 §3 reading 행). 지도 위(map_status=active) 논문·저자·개념의 내용이 카드다 — md는 원문 그대로(clip 없음).
 *   paper_claim        리드 요약 **전체**(insufficient 제외) · 키 = md 해시(요약이 바뀌면 새 카드) · 앵커 인용은 더 필요 없다(사용자 결정 1)
 *   note_*             네 절(background·problems·limitations·use_cases) — status ok ∧ md 있음 · 한 수집기(note_sections)가 네 종류 · 키 = 절 md 해시
 *   paper_reception    논문당 한 건 — citing_title ∧ 60~300자 ∧ 코드·표 조각 아님, 영향력 → 의도 → 150자 근접 → 문장 · 맞는 행 없으면 카드 없음
 *                      + 보조 문맥 summary = 리드 요약 첫 문단 평문(summaryLead, insufficient 제외) · 키에는 없다
 *                      · 키 = 문장 해시(2026-11-26 — 다시 받아 행 id가 바뀌어도 같은 문장은 같은 카드) · 목적지 = 피인용 탭(?tab=citedBy)
 *   author_intro       definition 절만(usage '내 서재에서'는 싣지 않는다 — 2026-12-06 멈춤) · 서재 논문 1편 이상 · /authors/<slug> · 대상 author
 *   concept_definition definition 절(+usage) · status active 개념만 · /concepts/<slug> · 대상 method · 0편도 카드
 * 여덟 종류 모두 actor system · verify 1 · 반감기 없음 · 크기 = 본문 글자 ÷ 종류 중앙값(상한 1, 남들은 어떻게 쓰나만 1.0/0.6).
 * 벤치마크 대결(bench_contrast)은 없다 — 은퇴 이름은 tests/jobs/retired-names.test.ts가 막는다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, entitySections, methods, paperAuthors, paperMethods, paperNotes, paperReception, papers } from "@/db/schema";
import { SUMMARY_KEY, noteSectionElementId } from "@/notes/types";
import { buildCollectCtx } from "@/spotlight/collectors/ctx";
import {
  NOTE_SECTION_KINDS, READING_COLLECTORS, READING_MEDIAN_CHARS, RECEPTION_MAX_CHARS, RECEPTION_MIN_CHARS, isReadableReception, joinSections,
  summaryHash, summaryLead,
} from "@/spotlight/collectors/reading";
import { filterDrafts } from "@/spotlight/filters";
import { KIND_IDS, KIND_META, type KindId } from "@/spotlight/kinds";
import type { CardDraft, PayloadOf } from "@/spotlight/types";

const NOW = new Date("2026-10-07T03:00:00Z");

async function collect(db: TestDb): Promise<CardDraft[]> {
  const ctx = await buildCollectCtx(db, NOW);
  const out: CardDraft[] = [];
  for (const c of READING_COLLECTORS) out.push(...(await c.collect(ctx)));
  return out;
}
const only = (ds: CardDraft[], kind: KindId) => ds.filter((d) => d.kind === kind);

async function paper(db: TestDb, title: string | null, over: Partial<typeof papers.$inferInsert> = {}) {
  const [p] = await db.insert(papers).values({ title, mapStatus: "active", ...over }).returning();
  return p;
}
const SUMMARY_MD = "이 논문은 **Latent Diffusion Model(LDM)** 으로 3.5B 규모의 비용 문제를 푼다. 둘째 문장도 카드에 있다.\n\n셋째 문단.";
type Sec = { md: string; status?: "ok" | "insufficient" | "na" };
/** 노트 한 벌 — 요약(선택)과 절들(키 → md·status). 적지 않은 절은 na·빈 md. */
function note(paperId: string, opts: { summary?: Sec; sections?: Partial<Record<string, Sec>> }) {
  const sections: Record<string, unknown> = {};
  for (const [key, s] of Object.entries(opts.sections ?? {})) sections[key] = { md: s!.md, anchors: [], status: s!.status ?? "ok" };
  if (opts.summary) sections[SUMMARY_KEY] = { md: opts.summary.md, anchors: [], status: opts.summary.status ?? "ok" };
  return { paperId, sections, signals: {}, contextSnapshot: {}, model: "m", promptVersion: "v", sourceHash: `h-${paperId}` };
}

describe("summaryHash — md 본문의 지문(카드 키의 판별자)", () => {
  it("같은 본문은 같은 8자, 다른 본문은 다른 값", () => {
    expect(summaryHash(SUMMARY_MD)).toMatch(/^[0-9a-f]{8}$/);
    expect(summaryHash(SUMMARY_MD)).toBe(summaryHash(SUMMARY_MD));
    expect(summaryHash(SUMMARY_MD)).not.toBe(summaryHash(`${SUMMARY_MD} `));
  });
});

describe("paper_claim — 리드 요약 전체", () => {
  it("요약이 있는 지도 위 논문 전부(앵커 불필요) · md 원문 그대로 · insufficient·요약 없음·지도 밖·제목 없음은 제외 · 키 = md 해시 · occurredAt = 노트 갱신 · 거르기 통과", async () => {
    const db = await createTestDb();
    const p = await paper(db, "LDM Paper");
    const long = await paper(db, "Long Lead");
    const noSummary = await paper(db, "No Summary");
    const weak = await paper(db, "Insufficient");
    const shelved = await paper(db, "Shelved", { mapStatus: "shelved" });
    const untitled = await paper(db, null);
    const updatedAt = new Date("2026-10-01T00:00:00Z");
    const longMd = "가".repeat(READING_MEDIAN_CHARS.paper_claim * 2);
    await db.insert(paperNotes).values([
      { ...note(p.id, { summary: { md: SUMMARY_MD } }), updatedAt },
      note(long.id, { summary: { md: longMd } }),
      note(noSummary.id, { sections: { principles: { md: "원리" } } }),
      note(weak.id, { summary: { md: "근거 부족 요약.", status: "insufficient" } }),
      note(shelved.id, { summary: { md: "지도 밖." } }),
      note(untitled.id, { summary: { md: "제목 없음." } }),
    ]);
    const ds = only(await collect(db), "paper_claim");
    expect(ds.map((d) => d.subjectId).sort()).toEqual([p.id, long.id].sort());
    const main = ds.find((d) => d.subjectId === p.id)!;
    expect(main).toMatchObject({
      key: `paper_claim:${p.id}:${summaryHash(SUMMARY_MD)}`, subjectKind: "paper", href: `/papers/${p.id}`, occurredAt: updatedAt,
      payload: { title: "LDM Paper", md: SUMMARY_MD }, // 접지도 자르지도 않는다 — 줄바꿈·강조가 md 구조다
      verify: 1, actor: "system", subjectAlive: true, paperIds: [p.id],
    });
    expect(Object.keys(main.payload)).toEqual(["title", "md"]); // 1차의 summary·quote·page는 없다
    // 크기 = 글자 수 ÷ 중앙값(590), 상한 1
    expect(main.magnitudeRaw).toBeCloseTo([...SUMMARY_MD].length / READING_MEDIAN_CHARS.paper_claim, 6);
    expect(ds.find((d) => d.subjectId === long.id)!.magnitudeRaw).toBe(1);
    expect(filterDrafts(ds).kept).toHaveLength(2);
  });

  it("요약이 다시 생성되면 키가 바뀐다(옛 키는 expireMissing 몫)", async () => {
    const db = await createTestDb();
    const p = await paper(db, "Regen");
    await db.insert(paperNotes).values(note(p.id, { summary: { md: "요약 문장." } }));
    const [first] = only(await collect(db), "paper_claim");
    await db.update(paperNotes).set({ sections: note(p.id, { summary: { md: "새 요약 문장." } }).sections });
    const [again] = only(await collect(db), "paper_claim");
    expect(again.key).not.toBe(first.key);
    expect(again.key).toBe(`paper_claim:${p.id}:${summaryHash("새 요약 문장.")}`);
  });
});

describe("note_sections — 노트 절 네 종류(한 수집기)", () => {
  it("status ok ∧ md 있음인 절만 한 장씩 · insufficient·na·빈 md·적지 않은 절은 없음 · payload = 제목·절 키·md 원문 · 키 = 절 md 해시", async () => {
    const db = await createTestDb();
    const p = await paper(db, "ELMo");
    const updatedAt = new Date("2026-09-30T00:00:00Z");
    const limits = "- **민감도**: $\\gamma$가 없으면 실패\n- task마다 다른 설정";
    await db.insert(paperNotes).values({
      ...note(p.id, {
        summary: { md: "요약." },
        sections: {
          background: { md: "배경 md" }, problems: { md: "   ", status: "ok" }, limitations: { md: limits, status: "insufficient" },
          use_cases: { md: "use case md" }, experiments: { md: "실험 2,500자 — 카드 아님" },
        },
      }),
      updatedAt,
    });
    const ds = (await collect(db)).filter((d) => d.kind in NOTE_SECTION_KINDS);
    expect(ds.map((d) => d.kind).sort()).toEqual(["note_background", "note_use_cases"]);
    const bg = ds.find((d) => d.kind === "note_background")!;
    expect(bg).toMatchObject({
      // 목적지 = 논문 페이지의 그 절(note-view 절 id — noteSectionElementId 계약, 개요 탭이 기본)
      key: `note_background:${p.id}:${summaryHash("배경 md")}`, subjectKind: "paper", subjectId: p.id, href: `/papers/${p.id}#${noteSectionElementId("background")}`, occurredAt: updatedAt,
      payload: { title: "ELMo", section: "background", md: "배경 md" }, verify: 1, actor: "system", subjectAlive: true, paperIds: [p.id],
    });
    expect(bg.magnitudeRaw).toBeCloseTo([...("배경 md")].length / READING_MEDIAN_CHARS.note_background, 6);
    expect((ds.find((d) => d.kind === "note_use_cases")!.payload as PayloadOf["note_use_cases"]).section).toBe("use_cases");
    expect(filterDrafts(ds).kept).toHaveLength(2);
    // 한계 절이 ok로 다시 생성되면 그 종류가 생기고, 키는 md의 해시다
    await db.update(paperNotes).set({ sections: note(p.id, { sections: { limitations: { md: limits } } }).sections });
    const lim = only(await collect(db), "note_limitations");
    expect(lim).toHaveLength(1);
    expect(lim[0].key).toBe(`note_limitations:${p.id}:${summaryHash(limits)}`);
    expect(lim[0].href).toBe(`/papers/${p.id}#note-sec-limitations`);
    expect((lim[0].payload as PayloadOf["note_limitations"]).md).toBe(limits); // LaTeX·목록 그대로
  });

  it("NOTE_SECTION_KINDS — 네 종류 ↔ 절 키 · 실험 결과 절은 없다 · 중앙값 표는 md 종류 일곱 전부를 덮는다", () => {
    expect(NOTE_SECTION_KINDS).toEqual({ note_background: "background", note_problems: "problems", note_limitations: "limitations", note_use_cases: "use_cases" });
    expect(Object.values(NOTE_SECTION_KINDS)).not.toContain("experiments");
    expect(Object.keys(READING_MEDIAN_CHARS).sort()).toEqual(
      KIND_IDS.filter((k) => KIND_META[k].family === "reading" && k !== "paper_reception").sort(),
    );
    for (const v of Object.values(READING_MEDIAN_CHARS)) expect(v).toBeGreaterThan(0);
  });
});

describe("paper_reception — 논문당 한 건의 인용 문장", () => {
  const OK = "They used traditional machine learning models along with a transfer learning approach called ULMFiT to classify incident reports.";
  it("isReadableReception — 길이 창(60~300) · 코드·표·URL 조각 · 영문자+공백 비율 0.8", () => {
    expect(isReadableReception(OK)).toBe(true);
    expect(isReadableReception("short sentence here.")).toBe(false);
    expect(isReadableReception("a".repeat(RECEPTION_MIN_CHARS))).toBe(true);
    expect(isReadableReception("a".repeat(RECEPTION_MAX_CHARS + 1))).toBe(false);
    for (const mark of ["// comment", "{ x }", "a; b", "col | col", "see http://x"]) {
      expect(isReadableReception(`${OK} ${mark}`)).toBe(false);
    }
    expect(isReadableReception(`${"x = 1 + 2 * (3 - 4) / 5 ^ 6 % 7 & 8 # 9 @ 0 ".repeat(2)}words`)).toBe(false); // 기호 밀도
  });

  it("citing_title ∧ 읽을 만한 본문 중 영향력 → 의도 → 150자 근접 → 문장 · 맞는 행 없으면 카드 없음 · 지도 밖 논문 제외 · 키 = 문장 해시 · 목적지 = 피인용 탭", async () => {
    const db = await createTestDb();
    const p = await paper(db, "ULMFiT");
    const bare = await paper(db, "Only Fragments");
    const shelved = await paper(db, "Shelved", { mapStatus: "pending_entry" });
    const near150 = `${OK} ${"and more words ".repeat(2)}`.slice(0, 150); // 150자
    const rows = await db.insert(paperReception).values([
      { paperId: p.id, source: "s2_context", text: `${OK} plain one`, citingTitle: "Plain A", intent: null, isInfluential: false },
      { paperId: p.id, source: "s2_context", text: near150, citingTitle: "Influential no intent", intent: null, isInfluential: true },
      { paperId: p.id, source: "s2_context", text: `${OK} ${"x".repeat(100)}`, citingTitle: "Influential far", intent: "methodology", isInfluential: true },
      { paperId: p.id, source: "s2_context", text: OK, citingTitle: " Influential near ", intent: "background", isInfluential: true },
      { paperId: p.id, source: "s2_context", text: `${OK} ${OK}`, citingTitle: null, intent: "result", isInfluential: true }, // 제목 없음
      { paperId: p.id, source: "s2_context", text: `${OK} { code }`, citingTitle: "Code", intent: "result", isInfluential: true }, // 코드 조각
      { paperId: bare.id, source: "s2_context", text: "see [6].", citingTitle: "Too short", intent: null, isInfluential: true },
      { paperId: shelved.id, source: "s2_context", text: OK, citingTitle: "Shelved citer", intent: null, isInfluential: true },
    ]).returning();
    const ds = only(await collect(db), "paper_reception");
    expect(ds).toHaveLength(1);
    const pick = rows.find((r) => r.citingTitle === " Influential near ")!; // 영향력 ∧ 의도 있음 ∧ |len−150| 최소
    expect(ds[0]).toMatchObject({
      key: `paper_reception:${p.id}:${summaryHash(OK)}`, subjectKind: "paper", subjectId: p.id, href: `/papers/${p.id}?tab=citedBy`, occurredAt: pick.createdAt,
      payload: { title: "ULMFiT", citingTitle: "Influential near", intent: "background", text: OK, influential: true, summary: null }, // 정리 노트 없음 → 보조 문맥 없음
      magnitudeRaw: 1, verify: 1, actor: "system", subjectAlive: true, paperIds: [p.id],
    });
    expect(filterDrafts(ds).kept).toHaveLength(1);
  });

  it("summaryLead — 첫 문단(빈 줄 전까지)만 · 강조·제목 표식·백틱·링크 대괄호·한 줄 수식 울타리를 뗀 평문 · 줄바꿈은 한 칸 · 기호뿐이면 null", () => {
    expect(summaryLead(SUMMARY_MD)).toBe("이 논문은 Latent Diffusion Model(LDM) 으로 3.5B 규모의 비용 문제를 푼다. 둘째 문장도 카드에 있다.");
    expect(summaryLead("## 제목\n`code`와 [latent space](/concepts/latent-diffusion)를 [6]에서\n__strong__ 쓴다.\n\n둘째 문단.")).toBe("제목 code와 latent space를 6에서 strong 쓴다.");
    expect(summaryLead("모델 크기 $N$·데이터 $D$에 대해 power-law를 따른다.")).toBe("모델 크기 N·데이터 D에 대해 power-law를 따른다."); // 실DB 요약 꼴(scaling laws)
    expect(summaryLead("  \n\n첫 문단은 앞의 빈 줄을 건너뛴 것.  \n\n둘째.")).toBe("첫 문단은 앞의 빈 줄을 건너뛴 것.");
    expect(summaryLead("![그림](a.png)")).toBe("그림");
    expect(summaryLead("**`**")).toBeNull();
    expect(summaryLead("   ")).toBeNull();
  });

  it("보조 문맥 — 리드 요약이 있으면 payload.summary = 첫 문단 평문, insufficient면 null · 키(재료 해시)에는 들어가지 않는다(요약이 바뀌어도 같은 키)", async () => {
    const db = await createTestDb();
    const p = await paper(db, "With Summary");
    const weak = await paper(db, "Weak Summary");
    await db.insert(paperReception).values([
      { paperId: p.id, source: "s2_context", text: OK, citingTitle: "Citer A", intent: "background", isInfluential: true },
      { paperId: weak.id, source: "s2_context", text: OK, citingTitle: "Citer B", intent: "background", isInfluential: true },
    ]);
    await db.insert(paperNotes).values([
      note(p.id, { summary: { md: SUMMARY_MD } }),
      note(weak.id, { summary: { md: "근거 부족 요약.", status: "insufficient" } }),
    ]);
    const ds = only(await collect(db), "paper_reception");
    const by = Object.fromEntries(ds.map((d) => [d.subjectId, d]));
    expect(by[p.id]).toMatchObject({
      key: `paper_reception:${p.id}:${summaryHash(OK)}`,
      payload: { citingTitle: "Citer A", text: OK, summary: summaryLead(SUMMARY_MD) },
    });
    expect(by[weak.id]).toMatchObject({ key: `paper_reception:${weak.id}:${summaryHash(OK)}`, payload: { citingTitle: "Citer B", summary: null } });
    // 요약이 바뀌어도 키는 그대로(인용 카드가 새로 뜨지 않는다) — 재료만 바뀐다
    await db.update(paperNotes).set(note(p.id, { summary: { md: "다시 쓴 **요약**.\n\n둘째." } })).where(eq(paperNotes.paperId, p.id));
    const again = only(await collect(db), "paper_reception").find((d) => d.subjectId === p.id)!;
    expect(again.key).toBe(`paper_reception:${p.id}:${summaryHash(OK)}`);
    expect((again.payload as PayloadOf["paper_reception"]).summary).toBe("다시 쓴 요약.");
  });

  it("영향력 인용이 없으면 의도 있는 행, 그것도 없으면 150자에 가장 가까운 행 — 크기는 0.6", async () => {
    const db = await createTestDb();
    const p = await paper(db, "P");
    const near = `${OK} ${"word ".repeat(5)}`.slice(0, 152);
    await db.insert(paperReception).values([
      { paperId: p.id, source: "s2_context", text: `${OK} ${"word ".repeat(20)}`.slice(0, 220), citingTitle: "far", intent: null, isInfluential: false },
      { paperId: p.id, source: "s2_context", text: near, citingTitle: "near", intent: null, isInfluential: false },
    ]);
    const [d] = only(await collect(db), "paper_reception");
    expect(d.key).toBe(`paper_reception:${p.id}:${summaryHash(near.trim())}`);
    expect(d.magnitudeRaw).toBe(0.6);
    await db.insert(paperReception).values({ paperId: p.id, source: "s2_context", text: `${OK} ${"word ".repeat(20)}`.slice(0, 240), citingTitle: "intent", intent: "result", isInfluential: false });
    expect((only(await collect(db), "paper_reception")[0].payload as PayloadOf["paper_reception"]).citingTitle).toBe("intent");
  });

  it("다시 받아 행 id가 바뀌어도 같은 문장이면 같은 키(같은 카드 — 본 기록이 이어진다) · 동률은 행 id가 아니라 문장으로 가른다", async () => {
    const db = await createTestDb();
    const p = await paper(db, "Refetched");
    const A = `Alpha ${OK}`;
    const B = `Bravo ${OK}`; // A와 같은 길이 · 둘 다 영향력 ∧ 의도 — 앞 세 기준이 같다
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
    const rowsOf = (idA: string, idB: string) => [
      { id: idA, paperId: p.id, source: "s2_context" as const, text: A, citingTitle: "Citer A", intent: "background", isInfluential: true },
      { id: idB, paperId: p.id, source: "s2_context" as const, text: B, citingTitle: "Citer B", intent: "background", isInfluential: true },
    ];
    await db.insert(paperReception).values(rowsOf(id(2), id(1))); // 첫 수확: B의 id가 앞선다
    const [first] = only(await collect(db), "paper_reception");
    // 다시 받기(harvest.ts — 지우고 새로 넣는다): 같은 문장, 새 id — 이번엔 A의 id가 앞선다
    await db.delete(paperReception).where(eq(paperReception.paperId, p.id));
    await db.insert(paperReception).values(rowsOf(id(3), id(4)));
    const [second] = only(await collect(db), "paper_reception");
    expect(first.key).toBe(`paper_reception:${p.id}:${summaryHash(A)}`);
    expect(second.key).toBe(first.key);
    expect((second.payload as PayloadOf["paper_reception"]).citingTitle).toBe("Citer A");
  });
});

describe("joinSections — definition(+usage) 본문", () => {
  const t0 = new Date("2026-09-01T00:00:00Z");
  const t1 = new Date("2026-09-20T00:00:00Z");
  it("definition만이면 그대로 · usage가 있으면 빈 줄 하나 뒤에 · 공백뿐인 usage는 없는 절 · definition이 비면 null · 시각 = 늦은 갱신", () => {
    expect(joinSections({ text: " 정의 ", updatedAt: t0 }, undefined)).toEqual({ md: "정의", updatedAt: t0 });
    expect(joinSections({ text: "정의", updatedAt: t0 }, { text: "쓰임", updatedAt: t1 })).toEqual({ md: "정의\n\n쓰임", updatedAt: t1 });
    expect(joinSections({ text: "정의", updatedAt: t1 }, { text: "쓰임", updatedAt: t0 })).toEqual({ md: "정의\n\n쓰임", updatedAt: t1 });
    expect(joinSections({ text: "정의", updatedAt: t0 }, { text: "  \n ", updatedAt: t1 })).toEqual({ md: "정의", updatedAt: t0 });
    expect(joinSections({ text: "   ", updatedAt: t0 }, { text: "쓰임", updatedAt: t1 })).toBeNull();
    expect(joinSections(undefined, { text: "쓰임", updatedAt: t1 })).toBeNull();
  });
});

async function section(db: TestDb, kind: "author" | "method", entityId: string, key: "definition" | "usage" | "history", text: string, updatedAt = NOW) {
  await db.insert(entitySections).values({ entityKind: kind, entityId, sectionKey: key, text, actor: "llm", updatedAt });
}

describe("author_intro — 저자는 누구인가", () => {
  it("definition 절 ∧ 서재 논문 1편 이상인 저자만 · usage가 있어도 소개 절만(2026-12-06 멈춤) · 대상 author · /authors/<slug> · papers = 서재 편수 · 키 = 소개 해시 · 시각 = 소개 갱신 · 다른 kind의 절은 섞이지 않는다", async () => {
    const db = await createTestDb();
    const p1 = await paper(db, "P1");
    const p2 = await paper(db, "P2");
    const [a] = await db.insert(authors).values({ name: "Alec Radford", slug: "alec-radford" }).returning();
    const [usageOnly] = await db.insert(authors).values({ name: "Usage Only", slug: "usage-only" }).returning();
    const [noPapers] = await db.insert(authors).values({ name: "No Papers", slug: "no-papers" }).returning();
    const [blank] = await db.insert(authors).values({ name: "Blank", slug: "blank" }).returning();
    const t0 = new Date("2026-09-01T00:00:00Z");
    const t1 = new Date("2026-09-20T00:00:00Z");
    await section(db, "author", a.id, "definition", "OpenAI의 연구자.", t0);
    await section(db, "author", a.id, "usage", "서재에서는 GPT 계열의 첫 저자다.", t1);
    await section(db, "author", a.id, "history", "이력 — 소개에 넣지 않는다");
    await section(db, "author", usageOnly.id, "usage", "쓰임만");
    await section(db, "author", noPapers.id, "definition", "소개는 있으나 서재 논문이 없다");
    await section(db, "author", blank.id, "definition", "   ");
    await section(db, "method", a.id, "definition", "같은 id의 개념 절(다형 표) — 저자 소개가 아니다");
    await db.insert(paperAuthors).values([
      { paperId: p1.id, authorId: a.id, position: 0 }, { paperId: p2.id, authorId: a.id, position: 1 }, { paperId: p1.id, authorId: usageOnly.id, position: 1 },
    ]);
    const ds = only(await collect(db), "author_intro");
    expect(ds).toHaveLength(1);
    // 소개 절(t0)만 — 더 늦게 갱신된 usage(t1)의 글도 시각도 카드에 들지 않는다
    const md = "OpenAI의 연구자.";
    expect(ds[0]).toMatchObject({
      key: `author_intro:${a.id}:${summaryHash(md)}`, subjectKind: "author", subjectId: a.id, href: "/authors/alec-radford", occurredAt: t0,
      payload: { name: "Alec Radford", md, papers: 2 }, verify: 1, actor: "system", subjectAlive: true,
    });
    expect([...ds[0].paperIds].sort()).toEqual([p1.id, p2.id].sort());
    expect(ds[0].magnitudeRaw).toBeCloseTo([...md].length / READING_MEDIAN_CHARS.author_intro, 6);
    expect(filterDrafts(ds).kept).toHaveLength(1);
  });

  it("usage가 없던 저자의 카드 키는 바뀌지 않는다 — 키는 소개 본문의 해시이고, 뒤늦게 usage가 생겨도 같다", async () => {
    const db = await createTestDb();
    const p1 = await paper(db, "P1");
    const [a] = await db.insert(authors).values({ name: "Alec Radford", slug: "alec-radford" }).returning();
    await db.insert(paperAuthors).values({ paperId: p1.id, authorId: a.id, position: 0 });
    const t0 = new Date("2026-09-01T00:00:00Z");
    await section(db, "author", a.id, "definition", " OpenAI의 연구자.\n", t0);
    const [before] = only(await collect(db), "author_intro");
    // 바꾸기 전(definition + usage를 잇던 때)에도 usage 없는 저자의 키는 다듬은 소개 본문의 해시였다 — 그 키가 그대로다
    expect(before.key).toBe(`author_intro:${a.id}:${summaryHash("OpenAI의 연구자.")}`);
    expect(before.payload).toMatchObject({ md: "OpenAI의 연구자." });
    expect(before.occurredAt).toEqual(t0);
    await section(db, "author", a.id, "usage", "서재에서는 GPT 계열의 첫 저자다.", new Date("2026-09-20T00:00:00Z"));
    const [after] = only(await collect(db), "author_intro");
    expect(after.key).toBe(before.key);
    expect(after.payload).toEqual(before.payload);
    expect(after.occurredAt).toEqual(t0);
  });
});

describe("concept_definition — 개념 정의", () => {
  it("활성 개념의 definition 절(+usage)만 · pending·merged·discarded 제외 · 0편도 카드(papers 0) · 대상 method · /concepts/<slug>", async () => {
    const db = await createTestDb();
    const p1 = await paper(db, "P1");
    const [moe] = await db.insert(methods).values({ name: "Mixture of Experts", slug: "mixture-of-experts" }).returning();
    const [lonely] = await db.insert(methods).values({ name: "Lonely", slug: "lonely" }).returning();
    const [pending] = await db.insert(methods).values({ name: "Pending", slug: "pending", status: "pending" }).returning();
    const [merged] = await db.insert(methods).values({ name: "Merged", slug: "merged", status: "merged" }).returning();
    const [cwcOnly] = await db.insert(methods).values({ name: "CWC Only", slug: "cwc-only", description: "CWC 원문만 — 우리 층 정의 없음" }).returning();
    await section(db, "method", moe.id, "definition", "조건부 계산.");
    await section(db, "method", moe.id, "usage", "GShard가 쓴다.");
    await section(db, "method", lonely.id, "definition", "연결 논문이 없는 정의");
    await section(db, "method", pending.id, "definition", "대기 개념");
    await section(db, "method", merged.id, "definition", "병합된 개념");
    await db.insert(paperMethods).values({ paperId: p1.id, methodId: moe.id });
    const ds = only(await collect(db), "concept_definition");
    expect(ds.map((d) => d.subjectId).sort()).toEqual([moe.id, lonely.id].sort());
    expect(cwcOnly.id).not.toBe(moe.id);
    const d = ds.find((x) => x.subjectId === moe.id)!;
    expect(d).toMatchObject({
      key: `concept_definition:${moe.id}:${summaryHash("조건부 계산.\n\nGShard가 쓴다.")}`, subjectKind: "method", href: "/concepts/mixture-of-experts",
      payload: { name: "Mixture of Experts", md: "조건부 계산.\n\nGShard가 쓴다.", papers: 1 }, paperIds: [p1.id], verify: 1, actor: "system", subjectAlive: true,
    });
    expect(ds.find((x) => x.subjectId === lonely.id)!).toMatchObject({ payload: { papers: 0 }, paperIds: [], anchorKey: null });
    expect(filterDrafts(ds).kept).toHaveLength(2);
  });
});

describe("READING_COLLECTORS", () => {
  it("수집기 다섯 — 요약 · 노트 절 넷(한 질의) · 인용 맥락 · 저자 · 개념 — 전부 읽을 거리 갈래, 벤치마크 대결 없음", () => {
    expect(READING_COLLECTORS.map((c) => [c.name, c.kinds])).toEqual([
      ["paper_claim", ["paper_claim"]],
      ["note_sections", ["note_background", "note_problems", "note_limitations", "note_use_cases"]],
      ["paper_reception", ["paper_reception"]],
      ["author_intro", ["author_intro"]],
      ["concept_definition", ["concept_definition"]],
    ]);
    for (const c of READING_COLLECTORS) for (const k of c.kinds) expect(KIND_META[k].family).toBe("reading");
    expect(READING_COLLECTORS.flatMap((c) => c.kinds).sort()).toEqual(KIND_IDS.filter((k) => KIND_META[k].family === "reading").sort());
  });
});
