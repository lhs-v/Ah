/**
 * 대화 포착 본체(스펙 §4 · §6 단위) — ref 3갈래 · 중복 3단계 · 이유 이어 쓰기 · 재포착 · 되돌린 뒤 exists · unresolved
 * · 2묶음(2026-10-23): 같은 대화 중복 창 · 로컬 먼저(DOI·제목 로컬 일치면 S2 미호출) · 못 찾은 ref 기억(14일)
 * · 제목 매칭 대조(2026-11-07): S2 match 첫 결과를 ref 제목과 대조 — 표의 ref·근접 쌍은 실제 원장·서재의 제목이고(문턱 근거, 스펙 §9), 손으로 만든 변형은 표 안 주석에 적었다.
 * · S2가 답하지 못한 ref 다시 묻기(2026-11-08): 던짐(429·5xx·망)은 "없다"는 답과 다르다 — 단위 실패 기억에 남기고 s2 회차가 다시 묻는다.
 *   표의 ref는 운영 원장에서 실제로 429를 맞고 미해결로 남은 것들이다(17건 중 일부).
 * S2는 가짜 deps로 주입한다(실 네트워크 0). 원장은 중복 창만 빼고 status와 무관하게 항상 한 행이다.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { ingestJobs, jobUnitFailures, paperCaptures, papers } from "@/db/schema";
import {
  CAPTURE_DEDUPE_MS, DEFAULT_CAPTURE_DEPS, RECAPTURE_JOB, TITLE_MATCH_MIN, UNRESOLVED_MEMORY_DAYS, captureS2Record, capturePaper, findExisting,
  normalizeTitle, recaptureTransient, recaptureUnitId, refMatchesTitle, resolveRef, stripCitationTail, titleSimilarity, type CaptureDeps,
} from "@/capture/capture";
import { countUnresolvedCaptures } from "@/capture/ledger";
import { UNIT_FAILURE_GIVE_UP, clearUnitCooldowns } from "@/jobs/runners/cooldown";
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
/** 가짜 S2 제목 맞추기 — 표의 열쇠는 ref 원문이어도 된다(포착은 출처 꼬리를 뗀 제목으로 묻는다 — capture.ts identify, 2026-11-24). */
const byTitleKey = (table: Record<string, PaperMeta> | undefined, t: string): PaperMeta | null =>
  table?.[t] ?? Object.entries(table ?? {}).find(([k]) => stripCitationTail(k) === t)?.[1] ?? null;
function fakeDeps(table: { byArxiv?: Record<string, PaperMeta>; byTitle?: Record<string, PaperMeta>; byDoi?: Record<string, PaperMeta> } = {}) {
  const calls: string[] = [];
  const deps: CaptureDeps = {
    s2ByArxivId: async (id) => { calls.push(`arxiv:${id}`); return table.byArxiv?.[id] ?? null; },
    s2MatchByTitle: async (t) => { calls.push(`title:${t}`); return byTitleKey(table.byTitle, t); },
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
    expect(r.url).toBe(`http://localhost:3000/papers/${r.paperId}`);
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

  it("S2가 모르면(제목 매칭 실패) paper_id null 행만 · S2가 알아본 arXiv 밖 논문은 수집 입구로 들인다(공개 PDF가 없으면 서지만 있는 논문 — 2026-11-25)", async () => {
    const db = await createTestDb();
    const { deps } = fakeDeps({ byTitle: { "Venue Only Paper": meta({ s2Id: "S-V", title: "Venue Only Paper" }) } });
    const a = await capturePaper(db, { ref: "Venue Only Paper", why: "학회 논문", surface: "code" }, deps, NOW);
    const b = await capturePaper(db, { ref: "Nothing Matches This", why: "못 찾음" }, deps, NOW);
    expect([a.status, b.status]).toEqual(["created", "unresolved"]);
    expect(a).toMatchObject({ notOnArxiv: true, bibliographyOnly: true, title: "Venue Only Paper" });
    expect(b.paperId).toBeUndefined();
    const [p] = await db.select().from(papers);
    expect(p).toMatchObject({
      kind: "external", status: "processing", s2Id: "S-V", arxivId: null, title: "Venue Only Paper", noPdfReason: "no_open_pdf", noPdfAt: NOW,
      entryVia: "chat_capture", entryBy: "agent", whyNote: "학회 논문",
    });
    expect((await db.select().from(ingestJobs)).map((j) => j.step)).toEqual(["metadata"]); // 받을 PDF가 없다 — 서지부터
    const rows = await ledger(db);
    expect(rows.map((r) => [r.refRaw, r.paperId, r.resolvedBy, r.undoneAt])).toEqual(
      expect.arrayContaining([["Venue Only Paper", p.id, "title", null], ["Nothing Matches This", null, "none", null]]),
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
      status: "exists", duplicateOf: first.captureId, captureId: first.captureId, paperId: p.id, title: "WatchHand", url: `http://localhost:3000/papers/${p.id}`,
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

describe("stripCitationTail — 끝의 출처 꼬리(원장의 실제 ref 모양)", () => {
  it.each([
    // 저자·연도
    ["Mixture Density Networks (Bishop, 1994)", "Mixture Density Networks"],
    ["Postural Hand Synergies for Tool Use (Santello, Flanders, Soechting, 1998)", "Postural Hand Synergies for Tool Use"],
    ["Ten Simple Rules for Reproducible Computational Research (Sandve et al., 2013)", "Ten Simple Rules for Reproducible Computational Research"],
    ["Designing Calm Technology (Mark Weiser, John Seely Brown, 1995)", "Designing Calm Technology"],
    ["Hearing thresholds for pure tones above 16 kHz (Ashihara, JASA 2007)", "Hearing thresholds for pure tones above 16 kHz"],
    // 학회·연도 — 가운데 괄호는 제목이라 남는다
    ["SoundWave: Using the Doppler Effect to Sense Gestures (CHI 2012)", "SoundWave: Using the Doppler Effect to Sense Gestures"],
    [
      "Near-Ultrasound Inaudible Trojan (NUIT): Exploiting Your Speaker to Attack Your Microphone (USENIX Security 2023)",
      "Near-Ultrasound Inaudible Trojan (NUIT): Exploiting Your Speaker to Attack Your Microphone",
    ],
    // 별칭·저자·학회·연도
    ["Device-Free Gesture Tracking Using Acoustic Signals (LLAP, MobiCom 2016)", "Device-Free Gesture Tracking Using Acoustic Signals"],
    ["Smooth and efficient zooming and panning (van Wijk, Nuij, InfoVis 2003)", "Smooth and efficient zooming and panning"],
    // 괄호 안 괄호(권·호)
    ["Using Smartwatches to Detect Face Touching (Sensors 2021, 21(19), 6528)", "Using Smartwatches to Detect Face Touching"],
    ["TextTiling: Segmenting Text into Multi-paragraph Subtopic Passages (Hearst 1997, Computational Linguistics 23(1))", "TextTiling: Segmenting Text into Multi-paragraph Subtopic Passages"],
    // 꼬리 뒤 URL
    ["Dust: Pretraining Transformers Without Backpropagation (Dahal, Mandal, Gülbahar, Vegesna, Q Labs 2026) https://qlabs.sh/research/dust", "Dust: Pretraining Transformers Without Backpropagation"],
    // 끝 구두점 · 전각 괄호 · 연도 접미 · 붙여 쓴 연도
    ["Mixture Density Networks (Bishop, 1994).", "Mixture Density Networks"],
    ["Mixture Density Networks （Bishop, 1994）", "Mixture Density Networks"],
    ["Mixture Density Networks (Bishop, 1994a)", "Mixture Density Networks"],
    ["Mixture Density Networks (NIPS1994)", "Mixture Density Networks"],
  ])("%s → 꼬리를 뗀다", (ref, bare) => {
    expect(stripCitationTail(ref)).toBe(bare);
  });

  it.each([
    ["연도 없는 괄호는 제목일 수 있다", "Near-Ultrasound Inaudible Trojan (NUIT)"],
    ["연도 없는 끝 괄호", "BAT: Learning to Reason (Extended Abstract)"],
    ["괄호가 끝이 아니면 꼬리가 아니다(검색어 모양 ref)", "UltraPoser (UIST 2025) smartphone smartwatch ultrasonic pose ZC-OFDM interleaved subcarriers"],
    ["권·호뿐이고 연도가 없다", "Hearst 1997 TextTiling: Segmenting Text into Multi-paragraph Subtopic Passages (Computational Linguistics 23(1), ACL J97-1003)"],
    ["꼬리뿐이면 뗀 뒤 남는 것이 없으므로 원문", "(Bishop, 1994)"],
  ])("%s", (_why, ref) => {
    expect(stripCitationTail(ref)).toBe(ref);
  });
});

/** 2026-11-07 실사례 — 원장의 ref 원문과 그때 S2 match가 돌려준 첫 결과. */
const BUBBLE = "The Bubble Cursor: Enhancing Target Acquisition by Dynamic Resizing of the Cursor's Activation Area (Grossman, Balakrishnan, 2005)";
const SAMIG = "[Abstracts of the XV Annual Congress of the SAMIG (Argentine Society of General Internal Medicine), 28-29 October 2005, Buenos Aires, Argentina].";

describe("refMatchesTitle — ref 제목 ↔ S2 제목 대조", () => {
  const sim = (a: string, b: string) => titleSimilarity(normalizeTitle(a), normalizeTitle(b));

  it("문턱은 실제 쌍의 틈 안에 있다 — 서재의 다른 논문 최고(0.875) < 문턱 < 같은 논문 표기 잡음 최저(0.980)", () => {
    expect(sim("Qwen2.5 Technical Report", "Qwen3 Technical Report")).toBeCloseTo(0.875, 3);
    expect(sim("LoRA: Low-Rank Adaptation of Large Lan-guage Models", "LoRA: Low-Rank Adaptation of Large Language Models")).toBeCloseTo(0.98, 3);
    expect(TITLE_MATCH_MIN).toBeGreaterThan(0.875);
    expect(TITLE_MATCH_MIN).toBeLessThan(0.98);
  });

  it("유사도 — 같으면 1 · 전혀 다르면 0 · 빈 문자열은 0(나눗셈 없음)", () => {
    expect(titleSimilarity("abc def", "abc def")).toBe(1);
    expect(titleSimilarity("abc", "xyz")).toBe(0);
    expect(titleSimilarity("", "abc")).toBe(0);
    expect(titleSimilarity("", "")).toBe(0);
  });

  it.each([
    // 인쇄된 제목 ↔ S2 제목(같은 논문임은 arXiv ID가 보증 — 줄바꿈 하이픈이 남은 실제 표기 잡음)
    ["LoRA: Low-Rank Adaptation of Large Lan-guage Models", "LoRA: Low-Rank Adaptation of Large Language Models"],
    ["ReAc-T: Synergizing Reasoning and Acting in Language Models", "ReAct: Synergizing Reasoning and Acting in Language Models"],
    ["Can Agents Forget When Asked? A Bench-mark for Memory Unlearning in LLM Agents", "Can Agents Forget When Asked? A Benchmark for Memory Unlearning in LLM Agents"],
    // 대소문자·구두점만 다르다(서재의 실제 S2 제목)
    ["Attention Is All You Need", "Attention is All you Need"],
    ["Gemini 2.5: Pushing the Frontier with Advanced Reasoning, Multimodality, Long Context, and Next Generation Agentic Capabilities", "Gemini 2.5: Pushing the Frontier with Advanced Reasoning, Multimodality, Long Context, and Next Generation Agentic Capabilities."],
    // 꼬리가 붙은 원장의 실제 ref(S2 쪽은 그 논문의 제목)
    ["Attention Is All You Need (Vaswani et al., 2017)", "Attention is All you Need"],
    ["The Sensemaking Process and Leverage Points for Analyst Technology as Identified Through Cognitive Task Analysis (Pirolli & Card, 2005)", "The sensemaking process and leverage points for analyst technology as identified through cognitive task analysis"],
    ["Near-Ultrasound Inaudible Trojan (NUIT): Exploiting Your Speaker to Attack Your Microphone (USENIX Security 2023)", "Near-Ultrasound Inaudible Trojan (NUIT): Exploiting Your Speaker to Attack Your Microphone"],
    ["Dust: Pretraining Transformers Without Backpropagation (Dahal, Mandal, Gülbahar, Vegesna, Q Labs 2026) https://qlabs.sh/research/dust", "Dust: Pretraining Transformers Without Backpropagation"],
    // 자잘한 표기 차이(손으로 만든 변형)
    ["Pre-training Deep Bidirectional Transformers for Language Understanding", "Pretraining Deep Bidirectional Transformers for Language Understanding"],
    ["Optimisation of Neural Networks at Scale", "Optimization of Neural Networks at Scale"],
    // 제목 자체가 연도 괄호로 끝나면 뗀 쪽이 아니라 원문으로 맞는다(손으로 만든 변형)
    ["SemEval-2017 Task 1: Semantic Textual Similarity (SemEval 2017)", "SemEval-2017 Task 1: Semantic Textual Similarity (SemEval 2017)"],
  ])("같은 논문: %s", (ref, title) => {
    expect(refMatchesTitle(ref, title)).toBe(true);
  });

  it.each([
    // 실사례
    [BUBBLE, SAMIG],
    // 서재의 서로 다른 논문 — 유사도 상위(41,328쌍 전수의 최고 근처)
    ["Qwen2.5 Technical Report", "Qwen3 Technical Report"],
    ["Qwen3-TTS Technical Report", "Qwen3 Technical Report"],
    ["Are Emergent Abilities of Large Language Models a Mirage?", "Emergent Abilities of Large Language Models"],
    ["Latent Spatial Memory for Video World Models", "Addressable Memory for Video World Models"],
    ["Language Models are Few-Shot Learners", "Finetuned Language Models Are Zero-Shot Learners"],
    // 원장의 실제 ref ↔ 서재의 다른 논문(토큰 Dice 0.909 — 낱말이 거의 겹쳐도 다른 논문이다)
    ["Smooth and efficient zooming and panning (van Wijk, Nuij, InfoVis 2003)", "Smooth, Efficient, and Interruptible Zooming and Panning"],
    // 서재 밖의 실제 근접 쌍 — 부정·개선판
    ["Attention Is Not All You Need", "Attention Is All You Need"],
    ["Improved Denoising Diffusion Probabilistic Models", "Denoising Diffusion Probabilistic Models"],
    // 비arXiv URL은 제목 갈래로 온다 — S2가 무엇을 돌려줘도 제목이 아니다
    ["https://aclanthology.org/2026.acl-long.27/", "Attention is All you Need"],
    // 문자가 없는 ref
    [":::", "Attention is All you Need"],
  ])("다른 논문: %s ↔ %s", (ref, title) => {
    expect(refMatchesTitle(ref, title)).toBe(false);
  });

  it("버전 번호만 다른 제목 — 유사도는 문턱을 넘지만 숫자가 다르면 다른 논문이다(새 판을 S2가 아직 모를 때 옛 판이 온다)", () => {
    expect(sim("DeepSeek-V2 Technical Report", "DeepSeek-V3 Technical Report")).toBeGreaterThan(TITLE_MATCH_MIN);
    expect(refMatchesTitle("DeepSeek-V2 Technical Report", "DeepSeek-V3 Technical Report")).toBe(false);
    expect(refMatchesTitle("Qwen4 Technical Report", "Qwen3 Technical Report")).toBe(false);
    // 숫자 표기만 다른 것은 같다(3D ↔ 3-D)
    expect(refMatchesTitle("Real-time 3D Human Pose Estimation", "Real-time 3-D Human Pose Estimation")).toBe(true);
  });

  it("알고 있는 놓침(안전한 쪽) — 부제가 한쪽에만 있으면 기각되어 사람에게 간다", () => {
    // 서재의 실제 쌍 — S2 제목이 "TransPose"뿐인 레코드(같은 논문임은 arXiv ID가 보증)
    expect(refMatchesTitle("TransPose: Real-time 3D Human Translation and Pose Estimation with Six Inertial Sensors", "TransPose")).toBe(false);
    // 원장의 실제 ref 모양 — 이름만 준 ref(오른쪽 제목은 손으로 만든 예)
    expect(refMatchesTitle("GalaxyPPG", "GalaxyPPG: A Dataset for PPG-Based Stress Prediction")).toBe(false);
  });
});

describe("capturePaper — 제목 매칭 대조(2026-11-07 실사례: S2 match 첫 결과가 엉뚱한 논문)", () => {
  it("오매칭 · arXiv ID 없음 — unresolved · 응답 title은 ref(엉뚱한 제목이 나가지 않는다) · 원장엔 ref_raw만", async () => {
    const db = await createTestDb();
    const { deps, calls } = fakeDeps({ byTitle: { [BUBBLE]: meta({ s2Id: "S-SAMIG", title: SAMIG }) } });
    const r = await capturePaper(db, { ref: BUBBLE, why: "커서 확장 근거", surface: "code" }, deps, NOW);
    expect(r.status).toBe("unresolved");
    expect(r.title).toBe(BUBBLE);
    expect(r.paperId).toBeUndefined();
    expect(calls).toEqual([`title:${stripCitationTail(BUBBLE)}`]);
    expect(await db.select().from(papers)).toEqual([]);
    expect(await ledger(db)).toEqual([expect.objectContaining({ id: r.captureId, paperId: null, refRaw: BUBBLE, resolvedBy: "none", undoneAt: null })]);
  });

  it("오매칭 · arXiv ID 있음 — 엉뚱한 논문을 만들지 않는다(인입 큐도 없음)", async () => {
    const db = await createTestDb();
    const { deps } = fakeDeps({ byTitle: { [BUBBLE]: meta({ s2Id: "S-SAMIG", title: SAMIG, arxivId: "2501.00001" }) } });
    const r = await capturePaper(db, { ref: BUBBLE, why: "커서 확장 근거" }, deps, NOW);
    expect(r).toMatchObject({ status: "unresolved", title: BUBBLE });
    expect(r.paperId).toBeUndefined();
    expect(await db.select().from(papers)).toEqual([]);
    expect(await db.select().from(ingestJobs)).toEqual([]);
    expect(await ledger(db)).toEqual([expect.objectContaining({ paperId: null, resolvedBy: "none" })]);
  });

  it.each([
    ["s2_id", { s2Id: "S-SAMIG", title: "Uploaded Copy Of Something Else" }],
    ["arxiv_id", { arxivId: "2501.00001", title: "Uploaded Copy Of Something Else" }],
    ["정규화 제목", { title: "Abstracts of the XV Annual Congress of the SAMIG (Argentine Society of General Internal Medicine) 28-29 October 2005 Buenos Aires Argentina" }],
  ])("오매칭 레코드의 %s가 서재의 다른 논문과 같아도 — 그 논문에 잇지 않고 이유도 덧붙이지 않는다", async (_key, row) => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "uploaded", whyNote: "내가 적은 이유", ...row }).returning();
    const { deps } = fakeDeps({ byTitle: { [BUBBLE]: meta({ s2Id: "S-SAMIG", title: SAMIG, arxivId: "2501.00001" }) } });
    const r = await capturePaper(db, { ref: BUBBLE, why: "커서 확장 근거" }, deps, NOW);
    expect(r).toMatchObject({ status: "unresolved", title: BUBBLE });
    expect(r.paperId).toBeUndefined();
    expect(await db.select().from(papers)).toHaveLength(1);
    const [after] = await db.select({ whyNote: papers.whyNote }).from(papers).where(eq(papers.id, p.id));
    expect(after.whyNote).toBe("내가 적은 이유");
    expect(await ledger(db)).toEqual([expect.objectContaining({ paperId: null, resolvedBy: "none" })]);
  });

  it("근접 오답 — 버전 번호만 다른 실제 논문은 arXiv ID가 있어도 만들지 않는다", async () => {
    const db = await createTestDb();
    const { deps } = fakeDeps({ byTitle: { "DeepSeek-V2 Technical Report": meta({ s2Id: "S-V3", title: "DeepSeek-V3 Technical Report", arxivId: "2412.19437" }) } });
    const r = await capturePaper(db, { ref: "DeepSeek-V2 Technical Report", why: "MoE 비교" }, deps, NOW);
    expect(r).toMatchObject({ status: "unresolved", title: "DeepSeek-V2 Technical Report" });
    expect(await db.select().from(papers)).toEqual([]);
  });

  it("기각도 못 찾은 ref로 기억한다 — 14일 안에 같은 ref를 S2에 다시 묻지 않는다", async () => {
    const db = await createTestDb();
    const { deps, calls } = fakeDeps({ byTitle: { [BUBBLE]: meta({ s2Id: "S-SAMIG", title: SAMIG }) } });
    await capturePaper(db, { ref: BUBBLE, why: "처음" }, deps, NOW);
    const again = await capturePaper(db, { ref: BUBBLE, why: "다시" }, deps, at(DAY));
    expect(again).toMatchObject({ status: "unresolved", knownUnresolved: true, title: BUBBLE });
    expect(calls).toEqual([`title:${stripCitationTail(BUBBLE)}`]);
  });

  it("올바른 매칭 · arXiv ID 있음 — 꼬리·대소문자가 달라도 생성(resolved_by title) · 응답 title은 S2 제목", async () => {
    const db = await createTestDb();
    const ref = "Attention Is All You Need (Vaswani et al., 2017)";
    const { deps } = fakeDeps({ byTitle: { [ref]: meta({ s2Id: "S-ATT", title: "Attention is All you Need", arxivId: "1706.03762" }) } });
    const r = await capturePaper(db, { ref, why: "트랜스포머 기원" }, deps, NOW);
    expect(r).toMatchObject({ status: "created", title: "Attention is All you Need" });
    const [p] = await db.select().from(papers).where(eq(papers.id, r.paperId!));
    expect(p).toMatchObject({ arxivId: "1706.03762", whyNote: "트랜스포머 기원" });
    expect(await ledger(db)).toEqual([expect.objectContaining({ paperId: r.paperId, refRaw: ref, resolvedBy: "title" })]);
  });

  it("올바른 매칭 · s2_id가 서재 논문과 같음 — exists로 잇고 이유를 덧붙인다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "uploaded", title: "attention-is-all-you-need.pdf", s2Id: "S-ATT" }).returning();
    const ref = "Attention Is All You Need (Vaswani et al., 2017)";
    const { deps } = fakeDeps({ byTitle: { [ref]: meta({ s2Id: "S-ATT", title: "Attention is All you Need" }) } });
    const r = await capturePaper(db, { ref, why: "트랜스포머 기원" }, deps, NOW);
    expect(r).toMatchObject({ status: "exists", paperId: p.id });
    const [after] = await db.select({ whyNote: papers.whyNote }).from(papers).where(eq(papers.id, p.id));
    expect(after.whyNote).toBe("트랜스포머 기원");
    expect(await ledger(db)).toEqual([expect.objectContaining({ paperId: p.id, resolvedBy: "title" })]);
  });

  it("올바른 매칭 · arXiv ID 없음 — 수집 입구로 들인다(응답 title은 S2 제목 · 2026-11-25)", async () => {
    const db = await createTestDb();
    const ref = "Mixture Density Networks (Bishop, 1994)";
    const { deps } = fakeDeps({ byTitle: { [ref]: meta({ s2Id: "S-MDN", title: "Mixture density networks" }) } });
    const r = await capturePaper(db, { ref, why: "MDN 기원" }, deps, NOW);
    expect(r).toMatchObject({ status: "created", title: "Mixture density networks", notOnArxiv: true, bibliographyOnly: true });
    expect((await db.select().from(papers)).map((p) => p.s2Id)).toEqual(["S-MDN"]);
  });

  it("꼬리 붙은 ref — 서재에 같은 제목이 있으면 S2 없이 exists(로컬 먼저 · S2가 틀린 답을 줘도 카드가 서지 않는다)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "external", title: "Attention is All you Need", arxivId: "1706.03762" }).returning();
    const { deps, calls } = fakeDeps({ byTitle: { "Attention Is All You Need (Vaswani et al., 2017)": meta({ s2Id: "S-X", title: SAMIG }) } });
    const r = await capturePaper(db, { ref: "Attention Is All You Need (Vaswani et al., 2017)", why: "트랜스포머 기원" }, deps, NOW);
    expect(r).toMatchObject({ status: "exists", paperId: p.id, title: "Attention is All you Need" });
    expect(calls).toEqual([]);
    expect((await ledger(db))[0]).toMatchObject({ paperId: p.id, resolvedBy: "title" });
  });
});

// ── S2가 답하지 못한 ref — 다시 묻기(2026-11-08) ─────────────────────────────────────────────
/** 실 클라이언트가 재시도를 다 쓰고 던지는 문장(semantic-scholar.ts s2Request) — 운영 로그의 포착 429 줄(11-03·11-07)과 같은 머리. */
const S2_429 = 'Semantic Scholar 429: {"message": "Too Many Requests. Please wait and try again or apply for a key for higher rate limits."}';
/** S2가 답하지 못하는 가짜 — 제목·DOI 모두 던진다. 부른 기록이 남는다. */
function silentDeps(message = S2_429) {
  const calls: string[] = [];
  const deps: CaptureDeps = {
    s2MatchByTitle: async (t) => { calls.push(`title:${t}`); throw new Error(message); },
    s2ByDoi: async (d) => { calls.push(`doi:${d}`); throw new Error(message); },
  };
  return { deps, calls };
}
const memory = async (db: TestDb) => (await db.select().from(jobUnitFailures)).map((r) => [r.job, r.unitId, r.failures]);
const byTime = <T extends { capturedAt: Date }>(rows: T[]) => [...rows].sort((a, b) => a.capturedAt.getTime() - b.capturedAt.getTime());
const HOUR = 60 * MIN;

describe("capturePaper — S2가 답하지 못하면 다시 묻기로 남긴다(2026-11-08)", () => {
  beforeEach(() => clearUnitCooldowns());

  it("제목·DOI ref에 S2가 던지면 unresolved + retryLater · 단위 실패 기억(s2 · capture:<trim한 ref>)에 1과 사유", async () => {
    const db = await createTestDb();
    const { deps } = silentDeps();
    const t = await capturePaper(db, { ref: "  A Multi-Level Typology of Abstract Visualization Tasks ", why: "시각화 과업 분류" }, deps, NOW);
    expect(t).toMatchObject({ status: "unresolved", retryLater: true, title: "A Multi-Level Typology of Abstract Visualization Tasks" });
    expect(t.knownUnresolved).toBeUndefined();
    const d = await capturePaper(db, { ref: "10.1145/2971648.2971736", why: "DOI 논문" }, deps, NOW);
    expect(d).toMatchObject({ status: "unresolved", retryLater: true });
    expect(RECAPTURE_JOB).toBe("s2");
    expect(recaptureUnitId("  A Multi-Level Typology of Abstract Visualization Tasks ")).toBe("capture:A Multi-Level Typology of Abstract Visualization Tasks");
    const mem = await memory(db);
    expect(mem).toHaveLength(2);
    expect(mem).toEqual(expect.arrayContaining([
      ["s2", "capture:A Multi-Level Typology of Abstract Visualization Tasks", 1],
      ["s2", "capture:10.1145/2971648.2971736", 1],
    ]));
    const [row] = await db.select().from(jobUnitFailures).where(eq(jobUnitFailures.unitId, "capture:10.1145/2971648.2971736"));
    expect(row.lastError).toBe(S2_429);
    expect((await ledger(db)).every((r) => r.paperId === null && r.resolvedBy === "none")).toBe(true);
  });

  it("S2가 '없다'고 답했거나(404 → null) 제목 대조로 기각했으면 기억에 안 남는다 — 종전의 못 찾은 ref", async () => {
    const db = await createTestDb();
    const { deps } = fakeDeps({ byTitle: { [BUBBLE]: meta({ s2Id: "S-SAMIG", title: SAMIG }) } });
    const a = await capturePaper(db, { ref: "Nothing Matches This", why: "없음" }, deps, NOW);
    const b = await capturePaper(db, { ref: BUBBLE, why: "기각" }, deps, NOW);
    expect([a.retryLater, b.retryLater]).toEqual([undefined, undefined]);
    expect(await memory(db)).toEqual([]);
  });

  it("다시 묻기를 기다리는 ref는 14일 기억으로 막지 않는다 — 다시 언급되면 S2에 다시 묻고, 또 못 답하면 연속 실패가 는다", async () => {
    const db = await createTestDb();
    const ref = "WordRecorder: Accurate Acoustic-based Handwriting Recognition Using Deep Learning";
    const s = silentDeps();
    await capturePaper(db, { ref, why: "처음" }, s.deps, NOW);
    const again = await capturePaper(db, { ref, why: "다음 날" }, s.deps, at(DAY));
    expect(again).toMatchObject({ status: "unresolved", retryLater: true });
    expect(again.knownUnresolved).toBeUndefined();
    expect(s.calls).toEqual([`title:${stripCitationTail(ref)}`, `title:${stripCitationTail(ref)}`]);
    expect(await memory(db)).toEqual([["s2", `capture:${ref}`, 2]]);
  });

  it("다시 언급에서 찾으면 그 ref의 앞 미해결 행까지 그 논문에 잇고(이유도 이어 쓴다) 기억을 지운다", async () => {
    const db = await createTestDb();
    const ref = "VSkin: Sensing Touch Gestures on Surfaces of Mobile Devices Using Acoustic Signals";
    await capturePaper(db, { ref, why: "처음 — 429" }, silentDeps().deps, NOW);
    const { deps } = fakeDeps({ byTitle: { [ref]: meta({ s2Id: "S-VSKIN", title: ref, arxivId: "2401.00077" }) } });
    const r = await capturePaper(db, { ref, why: "다음 날" }, deps, at(DAY));
    expect(r.status).toBe("created");
    expect(byTime(await ledger(db)).map((x) => [x.paperId, x.resolvedBy])).toEqual([[r.paperId, "title"], [r.paperId, "title"]]);
    const [p] = await db.select({ whyNote: papers.whyNote }).from(papers).where(eq(papers.id, r.paperId!));
    expect(p.whyNote).toContain("다음 날");
    expect(p.whyNote).toContain("처음 — 429");
    expect(await memory(db)).toEqual([]);
  });

  it("ref가 서재 논문에 닿으면 같은 ref의 앞 미해결 행도 잇는다 — DOI ref는 인입의 제목 잇기(linkUnresolvedCaptures)가 못 잇는 자리", async () => {
    const db = await createTestDb();
    const doi = "10.1145/3544548.3580801";
    await capturePaper(db, { ref: doi, why: "처음 — S2가 없다고" }, fakeDeps().deps, NOW);
    const [p] = await db.insert(papers).values({ kind: "external", title: "Venue Paper", doi, arxivId: "2302.00001" }).returning();
    const r = await capturePaper(db, { ref: doi, why: "다시" }, fakeDeps().deps, at(DAY));
    expect(r).toMatchObject({ status: "exists", paperId: p.id });
    expect(byTime(await ledger(db)).map((x) => [x.paperId, x.resolvedBy])).toEqual([[p.id, "doi"], [p.id, "doi"]]);
  });
});

describe("recaptureTransient — s2 회차가 S2가 답하지 못한 ref를 다시 묻는다(2026-11-08)", () => {
  beforeEach(() => clearUnitCooldowns());
  const ROUND = at(2 * DAY); // 다음 날 s2 회차 — 마지막 실패의 억제(1시간)가 풀린 뒤

  it("arXiv ID가 오면 논문을 만들고(입장 chat_capture · agent) 그 ref의 미해결 행을 전부 잇는다 · 이유를 이어 쓴다 · 기억을 지운다", async () => {
    const db = await createTestDb();
    const ref = "Device-Free Gesture Tracking Using Acoustic Signals";
    await capturePaper(db, { ref, why: "첫 대화" }, silentDeps().deps, NOW);
    await capturePaper(db, { ref: ` ${ref} `, why: "둘째 대화" }, silentDeps().deps, at(DAY));
    const { deps, calls } = fakeDeps({ byTitle: { [ref]: meta({ s2Id: "S-LLAP", title: ref, arxivId: "2401.12345" }) } });
    const report = await recaptureTransient(db, deps, { limit: 10, now: ROUND });
    expect(report).toEqual({ tried: 1, resolved: 1, notFound: 0, cleared: 0, skipped: 0, failed: [] });
    expect(calls).toEqual([`title:${stripCitationTail(ref)}`]);
    const [p] = await db.select().from(papers);
    expect(p).toMatchObject({ arxivId: "2401.12345", entryVia: "chat_capture", entryBy: "agent" });
    expect(p.whyNote).toContain("첫 대화");
    expect(p.whyNote).toContain("둘째 대화");
    expect(byTime(await ledger(db)).map((x) => [x.paperId, x.resolvedBy])).toEqual([[p.id, "title"], [p.id, "title"]]);
    expect(await memory(db)).toEqual([]);
  });

  it("또 답하지 못하면 기억이 하나 늘고 행은 그대로 — 사유를 돌려준다(러너가 일시 실패로 센다)", async () => {
    const db = await createTestDb();
    const ref = "10.1109/infocom42981.2021.9488881";
    await capturePaper(db, { ref, why: "x" }, silentDeps().deps, NOW);
    const report = await recaptureTransient(db, silentDeps().deps, { limit: 10, now: ROUND });
    expect(report).toEqual({ tried: 1, resolved: 0, notFound: 0, cleared: 0, skipped: 0, failed: [S2_429] });
    expect(await memory(db)).toEqual([["s2", `capture:${ref}`, 2]]);
    expect((await ledger(db)).map((x) => x.paperId)).toEqual([null]);
  });

  it("S2가 '없다'고 답하면 기억을 지워 보통의 못 찾은 ref로 돌린다 — 그 뒤엔 14일 기억이 S2를 막는다", async () => {
    const db = await createTestDb();
    const ref = "Simultaneous measurement of impulse response and distortion with a swept-sine technique";
    await capturePaper(db, { ref, why: "x" }, silentDeps().deps, NOW);
    const report = await recaptureTransient(db, fakeDeps().deps, { limit: 10, now: ROUND });
    expect(report).toEqual({ tried: 1, resolved: 0, notFound: 1, cleared: 0, skipped: 0, failed: [] });
    expect(await memory(db)).toEqual([]);
    const f = fakeDeps();
    const again = await capturePaper(db, { ref, why: "다시" }, f.deps, at(3 * DAY));
    expect(again).toMatchObject({ status: "unresolved", knownUnresolved: true });
    expect(f.calls).toEqual([]);
  });

  it("그 ref의 미해결 행이 남아 있지 않으면(무시했거나 사람이 풀었다) S2 없이 기억만 지운다 — 포기한 ref도", async () => {
    const db = await createTestDb();
    await capturePaper(db, { ref: "Ignored By Human", why: "x" }, silentDeps().deps, NOW);
    await db.update(paperCaptures).set({ undoneAt: at(HOUR) }); // 인박스 [무시]
    await capturePaper(db, { ref: "Given Up Long Ago", why: "y" }, fakeDeps().deps, NOW);
    await db.update(paperCaptures).set({ undoneAt: at(HOUR) }).where(eq(paperCaptures.refRaw, "Given Up Long Ago"));
    await db.insert(jobUnitFailures).values({ job: "s2", unitId: recaptureUnitId("Given Up Long Ago"), failures: UNIT_FAILURE_GIVE_UP, lastFailedAt: NOW, lastError: S2_429 });
    const { deps, calls } = fakeDeps();
    const report = await recaptureTransient(db, deps, { limit: 10, now: ROUND });
    expect(report).toEqual({ tried: 0, resolved: 0, notFound: 0, cleared: 2, skipped: 0, failed: [] });
    expect(calls).toEqual([]);
    expect(await memory(db)).toEqual([]);
  });

  it("그 사이 서재에 생겼으면 S2 없이 잇는다(resolved_by는 ref의 갈래)", async () => {
    const db = await createTestDb();
    const doi = "10.1038/s42003-021-01824-9";
    await capturePaper(db, { ref: doi, why: "x" }, silentDeps().deps, NOW);
    const [p] = await db.insert(papers).values({ kind: "external", title: "Ear Canal", doi, arxivId: "2101.00009" }).returning();
    const { deps, calls } = fakeDeps();
    const report = await recaptureTransient(db, deps, { limit: 10, now: ROUND });
    expect(report).toEqual({ tried: 0, resolved: 1, notFound: 0, cleared: 0, skipped: 0, failed: [] });
    expect(calls).toEqual([]);
    expect((await ledger(db)).map((x) => [x.paperId, x.resolvedBy])).toEqual([[p.id, "doi"]]);
    expect(await memory(db)).toEqual([]);
  });

  it("억제 중(마지막 실패에서 1시간 안)·포기(연속 5회)인 ref는 건너뛴다 — 수동 회차는 한 번 더 묻는다", async () => {
    const db = await createTestDb();
    await capturePaper(db, { ref: "Fresh Failure", why: "x" }, silentDeps().deps, NOW);
    await capturePaper(db, { ref: "Given Up", why: "y" }, fakeDeps().deps, NOW);
    await db.insert(jobUnitFailures).values({ job: "s2", unitId: recaptureUnitId("Given Up"), failures: UNIT_FAILURE_GIVE_UP, lastFailedAt: NOW, lastError: S2_429 });
    const soon = fakeDeps();
    expect(await recaptureTransient(db, soon.deps, { limit: 10, now: at(10 * MIN) })).toEqual({ tried: 0, resolved: 0, notFound: 0, cleared: 0, skipped: 2, failed: [] });
    expect(soon.calls).toEqual([]);
    const later = fakeDeps();
    expect(await recaptureTransient(db, later.deps, { limit: 10, now: at(2 * HOUR) })).toMatchObject({ tried: 1, notFound: 1, skipped: 1 });
    expect(later.calls).toEqual(["title:Fresh Failure"]);
    const manual = fakeDeps();
    expect(await recaptureTransient(db, manual.deps, { limit: 10, now: at(3 * HOUR), manual: true })).toMatchObject({ tried: 1, notFound: 1, skipped: 0 });
    expect(manual.calls).toEqual(["title:Given Up"]);
  });

  it("회차당 limit개까지만 묻는다(오래 기다린 ref부터) · shouldStop이면 묻기 전에 멈춘다", async () => {
    const db = await createTestDb();
    for (const [i, ref] of ["Ref One", "Ref Two", "Ref Three"].entries()) {
      await capturePaper(db, { ref, why: "x" }, silentDeps().deps, at(i * MIN));
    }
    const stopped = fakeDeps();
    expect(await recaptureTransient(db, stopped.deps, { limit: 10, now: ROUND, shouldStop: () => true })).toMatchObject({ tried: 0 });
    expect(stopped.calls).toEqual([]);
    const { deps, calls } = fakeDeps();
    expect(await recaptureTransient(db, deps, { limit: 2, now: ROUND })).toMatchObject({ tried: 2, notFound: 2 });
    expect(calls).toEqual(["title:Ref One", "title:Ref Two"]);
    expect(await memory(db)).toEqual([["s2", "capture:Ref Three", 1]]);
  });

  it("되돌린 논문에 닿으면 행을 잇되 되돌린 채로 둔다 — 살리지 않고 이유도 안 쓴다", async () => {
    const db = await createTestDb();
    // 제목이 아직 없는 논문(수집 전에 되돌림) — 로컬 제목 일치로는 안 잡히고 S2의 arXiv ID로만 닿는다.
    const [p] = await db.insert(papers).values({ kind: "external", title: null, arxivId: "2402.00002", mapStatus: "shelved" }).returning();
    await db.insert(paperCaptures).values({ paperId: p.id, refRaw: "2402.00002", resolvedBy: "arxiv", why: "예전", capturedAt: NOW, undoneAt: NOW });
    const ref = "Undone Paper";
    await capturePaper(db, { ref, why: "새 이유" }, silentDeps().deps, at(MIN));
    const { deps } = fakeDeps({ byTitle: { [ref]: meta({ s2Id: "S-UNDONE", title: ref, arxivId: "2402.00002" }) } });
    const report = await recaptureTransient(db, deps, { limit: 10, now: ROUND });
    expect(report).toMatchObject({ tried: 1, resolved: 1 });
    const rows = await db.select().from(paperCaptures).where(eq(paperCaptures.refRaw, ref));
    expect(rows).toEqual([expect.objectContaining({ paperId: p.id, resolvedBy: "title", undoneAt: ROUND })]);
    const [after] = await db.select({ whyNote: papers.whyNote, mapStatus: papers.mapStatus }).from(papers).where(eq(papers.id, p.id));
    expect(after).toEqual({ whyNote: null, mapStatus: "shelved" });
  });
});

// ── 서재 밖 논문 — S2의 답을 원장에 남긴다(2026-11-24 · 0078) ─────────────────────────────────────────────
/** 운영 원장의 실제 모양 — ACM DOI ref(S2가 알고 arXiv 판이 없다)·제목 ref. 서지는 손으로 만든 값. */
const ACM_DOI = "10.1145/238386.238530";
const ACM = meta({
  s2Id: "S-ACM", title: "The Information Visualizer, an Information Workspace", doi: ACM_DOI, venue: "CHI", publicationDate: "1991-03-01",
  openAccessPdfUrl: "https://example.org/iv.pdf",
});
const ACM_RECORD = {
  s2Id: "S-ACM", title: "The Information Visualizer, an Information Workspace", year: 1991, venue: "CHI", doi: ACM_DOI, openPdfUrl: "https://example.org/iv.pdf",
};

describe("captureS2Record — S2 레코드 → 원장의 S2 서지", () => {
  it("연도는 S2 year, 없으면 publicationDate 앞 넷, 둘 다 없으면 null · 출처·DOI·공개 PDF는 그대로", () => {
    expect(captureS2Record(ACM)).toEqual(ACM_RECORD);
    expect(captureS2Record({ ...ACM, year: 1990 }).year).toBe(1990);
    expect(captureS2Record({ ...ACM, publicationDate: null }).year).toBeNull();
    expect(captureS2Record({ ...ACM, openAccessPdfUrl: null, doi: null, venue: null })).toMatchObject({ openPdfUrl: null, doi: null, venue: null });
  });
});

describe("capturePaper — S2가 알아본 arXiv 밖 논문은 수집 입구로 서재에(2026-11-25 · 옛 \"서재 밖 논문\")", () => {
  beforeEach(() => clearUnitCooldowns());
  const jobs = async (db: TestDb) => (await db.select().from(ingestJobs)).map((j) => j.step);

  it("DOI ref · 공개 PDF 있음 — collectPaper로 만들고(fetch_pdf — 받아 본다, 아직 서지만이 아니다) 원장 행을 잇는다 · S2의 답도 그 행에 · 대기 수 0", async () => {
    const db = await createTestDb();
    const r = await capturePaper(db, { ref: ACM_DOI, why: "정보 시각화 역사", surface: "app" }, fakeDeps({ byDoi: { [ACM_DOI]: ACM } }).deps, NOW);
    expect(r).toMatchObject({ status: "created", notOnArxiv: true, title: ACM_RECORD.title });
    expect(r.bibliographyOnly).toBeUndefined();
    const [p] = await db.select().from(papers);
    expect(p).toMatchObject({
      s2Id: "S-ACM", doi: ACM_DOI, arxivId: null, openAccessPdfUrl: ACM_RECORD.openPdfUrl, noPdfReason: null, entryVia: "chat_capture", whyNote: "정보 시각화 역사",
    });
    expect(r.paperId).toBe(p.id);
    expect(await jobs(db)).toEqual(["fetch_pdf"]);
    expect(await ledger(db)).toEqual([expect.objectContaining({ refRaw: ACM_DOI, paperId: p.id, resolvedBy: "doi", s2CheckedAt: NOW, s2Record: ACM_RECORD })]);
    expect(await countUnresolvedCaptures(db)).toBe(0);
  });

  it("공개 PDF가 없으면 그 자리에서 서지만 있는 논문 — bibliographyOnly · 까닭 no_open_pdf · metadata부터", async () => {
    const db = await createTestDb();
    const r = await capturePaper(db, { ref: ACM_DOI, why: "a" }, fakeDeps({ byDoi: { [ACM_DOI]: { ...ACM, openAccessPdfUrl: null } } }).deps, NOW);
    expect(r).toMatchObject({ status: "created", notOnArxiv: true, bibliographyOnly: true });
    expect((await db.select().from(papers))[0]).toMatchObject({ noPdfReason: "no_open_pdf", noPdfAt: NOW, openAccessPdfUrl: null });
    expect(await jobs(db)).toEqual(["metadata"]);
  });

  it("같은 ref의 앞 미해결 행(S2가 답하지 못했던 행)도 그 논문에 잇고 이유를 이어 쓴다 · 다시 묻기 기억을 지운다", async () => {
    const db = await createTestDb();
    await capturePaper(db, { ref: ACM_DOI, why: "처음 — 429" }, silentDeps().deps, NOW);
    expect(await memory(db)).toEqual([["s2", `capture:${ACM_DOI}`, 1]]);
    const r = await capturePaper(db, { ref: ACM_DOI, why: "다음 날" }, fakeDeps({ byDoi: { [ACM_DOI]: ACM } }).deps, at(DAY));
    expect(r).toMatchObject({ status: "created", notOnArxiv: true });
    expect(byTime(await ledger(db)).map((x) => x.paperId)).toEqual([r.paperId, r.paperId]);
    expect(await memory(db)).toEqual([]);
    expect((await db.select().from(papers))[0].whyNote).toContain("처음 — 429");
  });

  it("14일 기억이 S2를 막아도 지난 답이 알아본 논문이면(0079 전의 옛 행) 그 서지로 들인다 — S2 0회 · 공개 PDF가 arXiv 주소면 arXiv 논문", async () => {
    const db = await createTestDb();
    // 옛 행(11-24 — 그때는 서재 밖 논문으로 원장에만 남았다): 하나는 보통 서지, 하나는 공개 PDF가 arXiv 주소(EarDynamic 실례 — S2 externalIds에 ArXiv가 없었다).
    const EAR = { s2Id: "S-EAR", title: "EarDynamic: An Ear Canal Deformation Based Continuous User Authentication", year: 2021, venue: "ArXiv", doi: null, openPdfUrl: "https://arxiv.org/pdf/2108.05432" };
    await db.insert(paperCaptures).values([
      { refRaw: ACM_DOI, resolvedBy: "none", why: "옛 행", capturedAt: NOW, s2CheckedAt: NOW, s2Record: ACM_RECORD },
      { refRaw: EAR.title, resolvedBy: "none", why: "옛 행 2", capturedAt: NOW, s2CheckedAt: NOW, s2Record: EAR },
    ]);
    const f = fakeDeps();
    const a = await capturePaper(db, { ref: ACM_DOI, why: "다른 대화" }, f.deps, at(3 * DAY));
    const b = await capturePaper(db, { ref: EAR.title, why: "다른 대화 2" }, f.deps, at(3 * DAY));
    expect(f.calls).toEqual([]);
    expect(a).toMatchObject({ status: "created", notOnArxiv: true });
    expect(b.status).toBe("created");
    expect(b.notOnArxiv).toBeUndefined();
    const ps = await db.select().from(papers);
    // arXiv 입구도 S2가 알아본 신원을 함께 적는다 — 서지 단계가 첫 쪽 제목 검색 대신 그 신원으로 묻는다(EarDynamic 실사고: 제목 검색이 다른 논문에 붙였다)
    expect(ps.map((p) => [p.s2Id, p.arxivId]).sort()).toEqual([["S-ACM", null], ["S-EAR", "2108.05432"]]);
    expect((await ledger(db)).every((x) => x.paperId != null)).toBe(true);
  });

  it("S2가 이번엔 던져도 그 ref의 지난 답이 알아본 논문이면 그 서지로 들인다 — 다시 묻기 기억을 남기지 않는다", async () => {
    const db = await createTestDb();
    await db.insert(paperCaptures).values({ refRaw: ACM_DOI, resolvedBy: "none", why: "옛 행", capturedAt: NOW, s2CheckedAt: NOW, s2Record: ACM_RECORD });
    const r = await capturePaper(db, { ref: ACM_DOI, why: "보름 뒤 — 429" }, silentDeps().deps, at(15 * DAY));
    expect(r).toMatchObject({ status: "created", notOnArxiv: true });
    expect(r.retryLater).toBeUndefined();
    expect(await memory(db)).toEqual([]);
    expect((await ledger(db)).map((x) => x.paperId)).toEqual([r.paperId, r.paperId]);
  });

  it("같은 논문을 DOI로도 제목으로도 포착하면 논문은 한 편 — 둘째는 exists(s2_id 중복)", async () => {
    const db = await createTestDb();
    const title = "The Information Visualizer, an Information Workspace (Card, Robertson, Mackinlay, CHI 1991)";
    const { deps } = fakeDeps({ byDoi: { [ACM_DOI]: ACM }, byTitle: { [title]: ACM } });
    const a = await capturePaper(db, { ref: ACM_DOI, why: "DOI로" }, deps, NOW);
    const b = await capturePaper(db, { ref: title, why: "제목으로" }, deps, at(DAY));
    expect([a.status, b.status]).toEqual(["created", "exists"]);
    expect(b.paperId).toBe(a.paperId);
    expect(await db.select().from(papers)).toHaveLength(1);
  });

  it("서재에 같은 DOI 논문이 있으면(PDF 업로드) 그 논문에 잇는다 — 새로 만들지 않는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "uploaded", title: "다른 제목으로 올린 PDF", doi: ACM_DOI.toUpperCase() }).returning();
    const r = await capturePaper(db, { ref: "The Information Visualizer (Card 1991)", why: "올린 뒤" }, fakeDeps({ byTitle: { "The Information Visualizer (Card 1991)": { ...ACM, title: "The Information Visualizer" } } }).deps, at(DAY));
    expect(r).toMatchObject({ status: "exists", paperId: p.id });
    expect(await db.select().from(papers)).toHaveLength(1);
  });
});

describe("recaptureTransient — 다시 물어 S2가 알아본 arXiv 밖 논문이면 들인다(2026-11-25)", () => {
  beforeEach(() => clearUnitCooldowns());

  it("알아본 논문이면 수집 입구로 들이고 그 ref의 미해결 행 전부를 잇는다(resolved) · 모르는 논문이면 답한 시각만(notFound) · 기억을 지운다", async () => {
    const db = await createTestDb();
    await capturePaper(db, { ref: ACM_DOI, why: "a" }, silentDeps().deps, NOW);
    await capturePaper(db, { ref: ` ${ACM_DOI} `, why: "b" }, silentDeps().deps, at(HOUR));
    await capturePaper(db, { ref: "Unknown To S2", why: "c" }, silentDeps().deps, NOW);
    const report = await recaptureTransient(db, fakeDeps({ byDoi: { [ACM_DOI]: ACM } }).deps, { limit: 10, now: at(2 * DAY) });
    expect(report).toEqual({ tried: 2, resolved: 1, notFound: 1, cleared: 0, skipped: 0, failed: [] });
    expect(await memory(db)).toEqual([]);
    const [p] = await db.select().from(papers);
    expect(p).toMatchObject({ s2Id: "S-ACM", entryVia: "chat_capture", entryBy: "agent" });
    const rows = await ledger(db);
    expect(rows.filter((x) => x.refRaw.trim() === ACM_DOI).map((x) => x.paperId)).toEqual([p.id, p.id]);
    expect(rows.find((x) => x.refRaw === "Unknown To S2")).toMatchObject({ s2CheckedAt: at(2 * DAY), s2Record: null, paperId: null });
    expect(await countUnresolvedCaptures(db)).toBe(1);
  });
});
