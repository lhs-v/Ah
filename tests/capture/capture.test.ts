/**
 * 대화 포착 본체(스펙 §4 · §6 단위) — ref 3갈래 · 중복 3단계 · 이유 이어 쓰기 · 재포착 · 되돌린 뒤 exists · unresolved
 * · 2묶음(2026-10-23): 같은 대화 중복 창 · 로컬 먼저(DOI·제목 로컬 일치면 S2 미호출) · 못 찾은 ref 기억(14일).
 * S2는 가짜 deps로 주입한다(실 네트워크 0). 원장은 중복 창만 빼고 status와 무관하게 항상 한 행이다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { ingestJobs, paperCaptures, papers } from "@/db/schema";
import {
  CAPTURE_DEDUPE_MS, DEFAULT_CAPTURE_DEPS, UNRESOLVED_MEMORY_DAYS, capturePaper, findExisting, normalizeTitle, resolveRef, type CaptureDeps,
} from "@/capture/capture";
import type { PaperMeta } from "@/ingest/semantic-scholar";

const NOW = new Date(2026, 9, 19, 14, 0, 0); // 로컬 2026-10-19
const LATER = new Date(2026, 9, 21, 9, 0, 0);
const MIN = 60_000;
const DAY = 86_400_000;
const at = (ms: number) => new Date(NOW.getTime() + ms);

function meta(p: Partial<PaperMeta> & { s2Id: string; title: string }): PaperMeta {
  return {
    abstract: null, venue: null, publicationDate: null, arxivId: null, citationCount: null, influentialCitationCount: null,
    referenceCount: null, fieldsOfStudy: [], tldr: null, doi: null, openAccessPdfUrl: null, publicationVenue: null, authors: [], ...p,
  };
}

/** 부른 기록이 남는 가짜 S2 — 표에 없으면 null(S2 404). */
function fakeDeps(table: { byArxiv?: Record<string, PaperMeta>; byTitle?: Record<string, PaperMeta>; byDoi?: Record<string, PaperMeta> } = {}) {
  const calls: string[] = [];
  const deps: CaptureDeps = {
    s2ByArxivId: async (id) => { calls.push(`arxiv:${id}`); return table.byArxiv?.[id] ?? null; },
    s2MatchByTitle: async (t) => { calls.push(`title:${t}`); return table.byTitle?.[t] ?? null; },
    s2ByDoi: async (d) => { calls.push(`doi:${d}`); return table.byDoi?.[d] ?? null; },
  };
  return { deps, calls };
}

const ledger = (db: TestDb) => db.select().from(paperCaptures);

describe("운영 deps", () => {
  it("arXiv 갈래는 S2를 부르지 않는다(2026-10-19 실측 건당 15~28초의 원인 — 생성에 안 쓰이는 조회) · 제목·DOI 갈래만 S2", () => {
    expect("s2ByArxivId" in DEFAULT_CAPTURE_DEPS).toBe(false);
    expect(typeof DEFAULT_CAPTURE_DEPS.s2MatchByTitle).toBe("function");
    expect(typeof DEFAULT_CAPTURE_DEPS.s2ByDoi).toBe("function");
  });
});

describe("resolveRef — arXiv ID/URL → DOI → 제목", () => {
  it("arXiv ID·URL·arXiv DOI는 arxiv, DOI(접두·끝 구두점 허용)는 doi, 나머지는 제목(공백 접음), 빈 값은 null", () => {
    expect(resolveRef("2312.11805v2")).toEqual({ kind: "arxiv", value: "2312.11805" });
    expect(resolveRef(" https://arxiv.org/abs/1706.03762 ")).toEqual({ kind: "arxiv", value: "1706.03762" });
    expect(resolveRef("https://doi.org/10.48550/arXiv.2401.00001")).toEqual({ kind: "arxiv", value: "2401.00001" });
    expect(resolveRef("10.1145/3292500.3330701")).toEqual({ kind: "doi", value: "10.1145/3292500.3330701" });
    expect(resolveRef("doi:10.18653/v1/N19-1423.")).toEqual({ kind: "doi", value: "10.18653/v1/N19-1423" });
    expect(resolveRef("  Attention   Is All\nYou Need ")).toEqual({ kind: "title", value: "Attention Is All You Need" });
    expect(resolveRef("   ")).toBeNull();
  });

  it("제목 정규화 — 소문자·구두점·연속 공백", () => {
    expect(normalizeTitle("BERT: Pre-training of  Deep Bidirectional Transformers!")).toBe("bert pre training of deep bidirectional transformers");
    expect(normalizeTitle("Self-Attention")).toBe(normalizeTitle("self attention"));
  });
});

describe("capturePaper — 생성", () => {
  it("arXiv ID → 새 external 논문 + fetch_pdf 큐 + why_note 채움 + 원장 1행(resolved_by arxiv · surface · topic)", async () => {
    const db = await createTestDb();
    const { deps } = fakeDeps();
    const r = await capturePaper(db, { ref: "arXiv:2312.11805", why: "  MoE 라우팅을 묻다가 나왔다  ", surface: "app", topic: "MoE" }, deps, NOW);
    expect(r.status).toBe("created");
    expect(r.url).toBe(`https://ah.lhs-v.com/papers/${r.paperId}`);
    const [p] = await db.select().from(papers).where(eq(papers.id, r.paperId!));
    expect(p).toMatchObject({
      kind: "external", status: "processing", arxivId: "2312.11805", whyNote: "MoE 라우팅을 묻다가 나왔다",
      entryVia: "chat_capture", entryBy: "agent", // 입장 경로(0068)
    });
    expect((await db.select().from(ingestJobs)).map((j) => j.step)).toEqual(["fetch_pdf"]);
    expect(await ledger(db)).toEqual([expect.objectContaining({
      id: r.captureId, paperId: r.paperId, refRaw: "arXiv:2312.11805", resolvedBy: "arxiv", why: "MoE 라우팅을 묻다가 나왔다",
      surface: "app", topic: "MoE", capturedAt: NOW, undoneAt: null,
    })]);
  });

  it("제목 → S2 match의 externalIds.ArXiv로 환원해 생성(resolved_by title) · DOI도 같은 길(resolved_by doi)", async () => {
    const db = await createTestDb();
    const { deps, calls } = fakeDeps({
      byTitle: { "Mixtral of Experts": meta({ s2Id: "S-MIX", title: "Mixtral of Experts", arxivId: "2401.04088" }) },
      byDoi: { "10.1000/xyz": meta({ s2Id: "S-DOI", title: "Some Venue Paper", arxivId: "2402.00001v3" }) },
    });
    const a = await capturePaper(db, { ref: "Mixtral of Experts", why: "희소 MoE 비교" }, deps, NOW);
    const b = await capturePaper(db, { ref: "https://doi.org/10.1000/xyz", why: "DOI로 물어봄" }, deps, NOW);
    expect([a.status, b.status]).toEqual(["created", "created"]);
    expect(a.title).toBe("Mixtral of Experts");
    const rows = await db.select({ id: papers.id, arxivId: papers.arxivId }).from(papers);
    expect(rows.map((r) => r.arxivId).sort()).toEqual(["2401.04088", "2402.00001"]);
    expect((await ledger(db)).map((l) => l.resolvedBy).sort()).toEqual(["doi", "title"]);
    expect(calls).toEqual(["title:Mixtral of Experts", "doi:10.1000/xyz"]);
  });
});

describe("capturePaper — 중복 3단계(arxiv_id → s2_id → 정규화 제목)", () => {
  it("① arxiv_id 일치 → exists(생성 없음)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "external", title: "Gemini", arxivId: "2312.11805" }).returning();
    const r = await capturePaper(db, { ref: "2312.11805v1", why: "멀티모달 비교" }, fakeDeps().deps, NOW);
    expect(r).toMatchObject({ status: "exists", paperId: p.id, title: "Gemini" });
    expect(await db.select().from(papers)).toHaveLength(1);
  });

  it("② s2_id 일치 — arXiv ID가 없는 업로드 논문도 S2 레코드로 같은 논문임을 안다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "uploaded", title: "Uploaded copy", s2Id: "S-GEM" }).returning();
    const { deps } = fakeDeps({ byArxiv: { "2312.11805": meta({ s2Id: "S-GEM", title: "Gemini: A Family" }) } });
    const r = await capturePaper(db, { ref: "2312.11805", why: "x" }, deps, NOW);
    expect(r).toMatchObject({ status: "exists", paperId: p.id });
    expect(await db.select().from(papers)).toHaveLength(1);
  });

  it("③ 정규화 제목 완전 일치 — S2가 못 찾아도(또는 던져도) 로컬 제목으로 exists, resolved_by는 갈래(title)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "uploaded", title: "Attention Is All You Need." }).returning();
    const deps: CaptureDeps = {
      s2MatchByTitle: async () => { throw new Error("Semantic Scholar 429"); },
      s2ByDoi: async () => null,
    };
    const r = await capturePaper(db, { ref: "attention is all  you need", why: "트랜스포머 기원" }, deps, NOW);
    expect(r).toMatchObject({ status: "exists", paperId: p.id });
    expect((await ledger(db))[0]).toMatchObject({ paperId: p.id, resolvedBy: "title" });
    expect(await findExisting(db, { title: "Attention — is all you need" })).toMatchObject({ id: p.id });
  });
});

describe("capturePaper — 이유 이어 쓰기 · 재포착", () => {
  it("why_note가 차 있으면 빈 줄 + [날짜 대화] 이유로 덧붙인다 · 같은 이유는 다시 붙이지 않는다 · 재포착도 원장 행을 더한다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "external", title: "Gemini", arxivId: "2312.11805", whyNote: "내가 적은 이유" }).returning();
    const { deps } = fakeDeps();
    await capturePaper(db, { ref: "2312.11805", why: "대화에서 비교 근거로" }, deps, NOW);
    await capturePaper(db, { ref: "2312.11805", why: "대화에서 비교 근거로" }, deps, LATER); // 같은 이유 — 다시 붙이지 않는다
    // 같은 surface·30분 안이면 같은 대화의 반복이라 아무것도 안 쓴다(중복 창) — 다른 대화(한 시간 뒤)로 둔다
    await capturePaper(db, { ref: "https://arxiv.org/abs/2312.11805", why: "다른 질문에서 또" }, deps, new Date(LATER.getTime() + 60 * 60_000));
    const [after] = await db.select({ whyNote: papers.whyNote }).from(papers).where(eq(papers.id, p.id));
    expect(after.whyNote).toBe("내가 적은 이유\n\n[2026-10-19 대화] 대화에서 비교 근거로\n\n[2026-10-21 대화] 다른 질문에서 또");
    const rows = await ledger(db);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.paperId === p.id && r.undoneAt === null)).toBe(true);
  });

  it("비어 있던(공백뿐) why_note는 채운다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "external", arxivId: "2312.11805", whyNote: "   " }).returning();
    await capturePaper(db, { ref: "2312.11805", why: "첫 이유" }, fakeDeps().deps, NOW);
    const [after] = await db.select({ whyNote: papers.whyNote }).from(papers).where(eq(papers.id, p.id));
    expect(after.whyNote).toBe("첫 이유");
  });
});

describe("capturePaper — 되돌린 논문 · unresolved", () => {
  it("원장에 undone_at이 있는 논문은 exists + previouslyUndone — 이유를 보태지 않고 새 행도 되돌려진 채로 남는다", async () => {
    const db = await createTestDb();
    const { deps } = fakeDeps();
    const first = await capturePaper(db, { ref: "2312.11805", why: "처음" }, deps, NOW);
    await db.update(paperCaptures).set({ undoneAt: NOW }).where(eq(paperCaptures.id, first.captureId));
    await db.update(papers).set({ mapStatus: "shelved" }).where(eq(papers.id, first.paperId!));
    const again = await capturePaper(db, { ref: "2312.11805", why: "다시 다룸" }, deps, LATER);
    expect(again).toMatchObject({ status: "exists", paperId: first.paperId, previouslyUndone: true });
    const [p] = await db.select().from(papers).where(eq(papers.id, first.paperId!));
    expect(p).toMatchObject({ whyNote: "처음", mapStatus: "shelved" });
    const rows = await ledger(db);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.id === again.captureId)).toMatchObject({ undoneAt: LATER });
  });

  it("arXiv ID가 없으면(제목 매칭 실패 · S2에 arXiv 없음) paper_id null 행만 — 논문을 만들지 않는다", async () => {
    const db = await createTestDb();
    const { deps } = fakeDeps({ byTitle: { "Venue Only Paper": meta({ s2Id: "S-V", title: "Venue Only Paper" }) } });
    const a = await capturePaper(db, { ref: "Venue Only Paper", why: "학회 논문", surface: "code" }, deps, NOW);
    const b = await capturePaper(db, { ref: "Nothing Matches This", why: "못 찾음" }, deps, NOW);
    expect([a.status, b.status]).toEqual(["unresolved", "unresolved"]);
    expect(a.paperId).toBeUndefined();
    expect(await db.select().from(papers)).toEqual([]);
    const rows = await ledger(db);
    expect(rows.map((r) => [r.refRaw, r.paperId, r.resolvedBy, r.undoneAt])).toEqual(
      expect.arrayContaining([["Venue Only Paper", null, "none", null], ["Nothing Matches This", null, "none", null]]),
    );
  });
});

describe("capturePaper — 같은 대화 중복 창(2묶음)", () => {
  it("같은 surface·30분 안의 재포착은 새 행도 이유도 쓰지 않고 앞 행을 돌려준다 · 창 밖이면 다시 쓴다", async () => {
    expect(CAPTURE_DEDUPE_MS).toBe(30 * MIN);
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "external", title: "WatchHand", arxivId: "2312.11805" }).returning();
    const { deps } = fakeDeps();
    const first = await capturePaper(db, { ref: "2312.11805", why: "첫 이유", surface: "code", topic: "A" }, deps, NOW);
    const again = await capturePaper(db, { ref: "arXiv:2312.11805", why: "같은 대화 둘째 이유", surface: "code", topic: "B" }, deps, at(29 * MIN));
    expect(again).toEqual({
      status: "exists", duplicateOf: first.captureId, captureId: first.captureId, paperId: p.id, title: "WatchHand", url: `https://ah.lhs-v.com/papers/${p.id}`,
    });
    expect(await ledger(db)).toHaveLength(1);
    const [mid] = await db.select({ whyNote: papers.whyNote }).from(papers).where(eq(papers.id, p.id));
    expect(mid.whyNote).toBe("첫 이유");

    // 창은 now − 30분 이후의 행 — 앞 행에서 한 시간 뒤면 다른 대화로 보고 행·이유를 쓴다
    const later = await capturePaper(db, { ref: "2312.11805", why: "다른 대화의 이유", surface: "code" }, deps, at(60 * MIN));
    expect(later.duplicateOf).toBeUndefined();
    expect(later.captureId).not.toBe(first.captureId);
    expect(await ledger(db)).toHaveLength(2);
    const [after] = await db.select({ whyNote: papers.whyNote }).from(papers).where(eq(papers.id, p.id));
    expect(after.whyNote).toBe("첫 이유\n\n[2026-10-19 대화] 다른 대화의 이유");
  });

  it("surface가 다르면(또는 한쪽만 null이면) 창을 보지 않는다 · null끼리는 같은 대화로 본다 · 되돌린 행은 창이 아니다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ kind: "external", title: "G", arxivId: "2312.11805" });
    const { deps } = fakeDeps();
    await capturePaper(db, { ref: "2312.11805", why: "코드", surface: "code" }, deps, NOW);
    const app = await capturePaper(db, { ref: "2312.11805", why: "앱", surface: "app" }, deps, at(MIN));
    const none = await capturePaper(db, { ref: "2312.11805", why: "모름" }, deps, at(2 * MIN));
    const none2 = await capturePaper(db, { ref: "2312.11805", why: "모름 둘째" }, deps, at(3 * MIN));
    expect([app.duplicateOf, none.duplicateOf]).toEqual([undefined, undefined]);
    expect(none2.duplicateOf).toBe(none.captureId);
    expect(await ledger(db)).toHaveLength(3);

    // 되돌린 뒤 같은 창 안에서 다시 — 중복이 아니라 previouslyUndone(되돌린 행은 창의 재료가 아니다)
    await db.update(paperCaptures).set({ undoneAt: at(4 * MIN) });
    const undone = await capturePaper(db, { ref: "2312.11805", why: "되돌린 뒤", surface: "code" }, deps, at(5 * MIN));
    expect(undone).toMatchObject({ status: "exists", previouslyUndone: true });
    expect(undone.duplicateOf).toBeUndefined();
  });
});

describe("capturePaper — 로컬 먼저 · 못 찾은 ref 기억(2묶음)", () => {
  it("DOI ref — papers.doi와 대소문자 무시 일치면 S2를 부르지 않고 exists(resolved_by doi)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "external", title: "Venue Paper", doi: "10.1145/ABC.123", arxivId: "2401.00001" }).returning();
    const { deps, calls } = fakeDeps();
    const r = await capturePaper(db, { ref: "https://doi.org/10.1145/abc.123", why: "DOI로" }, deps, NOW);
    expect(r).toMatchObject({ status: "exists", paperId: p.id, title: "Venue Paper" });
    expect(calls).toEqual([]);
    expect((await ledger(db))[0]).toMatchObject({ paperId: p.id, resolvedBy: "doi" });
  });

  it("제목 ref — 정규화 제목 완전 일치면 S2를 부르지 않고 exists(resolved_by title)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "external", title: "Attention Is All You Need", arxivId: "1706.03762" }).returning();
    const { deps, calls } = fakeDeps();
    const r = await capturePaper(db, { ref: "attention is all you need!", why: "트랜스포머" }, deps, NOW);
    expect(r).toMatchObject({ status: "exists", paperId: p.id });
    expect(calls).toEqual([]);
    expect((await ledger(db))[0]).toMatchObject({ paperId: p.id, resolvedBy: "title" });
  });

  it("못 찾은 ref — 14일 안에 같은 ref_raw(trim)가 미해결이면 S2 없이 unresolved + knownUnresolved(원장 행은 남긴다) · 14일 밖이면 다시 S2", async () => {
    expect(UNRESOLVED_MEMORY_DAYS).toBe(14);
    const db = await createTestDb();
    const { deps, calls } = fakeDeps();
    const a = await capturePaper(db, { ref: "Nothing Matches This", why: "처음" }, deps, NOW);
    expect(a.knownUnresolved).toBeUndefined();
    const b = await capturePaper(db, { ref: "  Nothing Matches This ", why: "다시" }, deps, at(13 * DAY));
    expect(b).toMatchObject({ status: "unresolved", knownUnresolved: true, title: "Nothing Matches This" });
    const d1 = await capturePaper(db, { ref: "10.1000/none", why: "DOI 처음" }, deps, NOW);
    const d2 = await capturePaper(db, { ref: "10.1000/none", why: "DOI 다시" }, deps, at(DAY));
    expect([d1.knownUnresolved, d2.knownUnresolved]).toEqual([undefined, true]);
    expect(calls).toEqual(["title:Nothing Matches This", "doi:10.1000/none"]);
    expect(await ledger(db)).toHaveLength(4);
    expect((await ledger(db)).every((r) => r.paperId === null && r.resolvedBy === "none")).toBe(true);

    // 14일 밖 — 다시 S2에 묻는다(그 사이 arXiv에 올라왔을 수 있다)
    const db2 = await createTestDb();
    const f = fakeDeps();
    await capturePaper(db2, { ref: "Old Ref", why: "처음" }, f.deps, NOW);
    const late = await capturePaper(db2, { ref: "Old Ref", why: "보름 뒤" }, f.deps, at(15 * DAY));
    expect(late.knownUnresolved).toBeUndefined();
    expect(f.calls).toEqual(["title:Old Ref", "title:Old Ref"]);
  });
});
