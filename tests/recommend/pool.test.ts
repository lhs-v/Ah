/**
 * 후보 풀 보충(추천 스펙 §2 · 브리프 C) — PGlite + 가짜 S2·embed(실 네트워크 0).
 *   ① 세 원천 합집합(빈틈 citers · 피인용 citedBy · S2 추천) · 구조 점수 · 제외 세 갈래(in_library·dismissed·withdrawn — 행은 남긴다)
 *   ② 상세 → 임베딩(초록 없으면 제목만 + title_only) · 같은 회차 두 관측은 덮어쓰기 · 다음 회차 관측은 prev로 밀기 · 임베딩된 후보는 다시 안 받는다
 *   ③ 상위 80 절단(임베딩 있는 후보는 세지 않는다) · 예산 상한(budgetHit) · S2·임베딩 실패는 건너뛰고 보고
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { paperReception, paperReferences, papers, recommendationBatches, recommendationCandidates, recommendations } from "@/db/schema";
import { createTestDb, type TestDb } from "../helpers/db";
import { embedModelName } from "@/embeddings/model";
import { COUNT_BATCH_RESERVE, DETAIL_PER_ROUND, refreshCandidatePool, structuralScore, syncExclusions, type PoolDeps } from "@/recommend/pool";
import { S2_BATCH_MAX, toCandidatePaper, type S2BatchFacts, type S2CandidatePaper } from "@/ingest/semantic-scholar";
import { loadRankCandidates, loadSourceRows, saveBatch } from "@/recommend/store";
import type { RankedPick } from "@/recommend/rank";
import type { InterestProfile } from "@/recommend/types";

const NOW = new Date("2026-10-21T12:00:00Z");
const WEEK = 7 * 86_400_000;

const paper = (s2Id: string, over: Partial<S2CandidatePaper> = {}): S2CandidatePaper =>
  ({ s2Id, title: `T ${s2Id}`, abstract: `A ${s2Id}`, year: 2025, citationCount: null, arxivId: null, firstAuthor: null, ...over });

function profileWithSeed(seedPaperId: string | null): InterestProfile {
  return {
    computedAt: NOW.toISOString(), model: "m", mean: [0, 0],
    centroids: [{ id: "anchor:x", kind: "anchor_task", label: "X", vector: [1, 0], weight: 1, paperIds: [], seedPaperId, at: null }],
  };
}

/** 가짜 deps — 호출을 기록한다. details: s2Id → 상세(없으면 기본 paper()), 'throw'면 던진다. */
function fakeDeps(over: { rec?: S2CandidatePaper[]; details?: Record<string, S2CandidatePaper | null | "throw">; embed?: "throw"; now?: Date; budget?: number } = {}) {
  const calls = { rec: [] as string[], get: [] as string[], embed: [] as string[] };
  const deps: PoolDeps = {
    now: over.now ?? NOW,
    budget: over.budget,
    s2Recommend: async (s2Id) => { calls.rec.push(s2Id); return over.rec ?? []; },
    s2Get: async (s2Id) => {
      calls.get.push(s2Id);
      const d = over.details?.[s2Id];
      if (d === "throw") throw new Error("Semantic Scholar 500");
      return d === undefined ? paper(s2Id) : d;
    },
    embed: async (t) => { calls.embed.push(t); if (over.embed === "throw") throw new Error("ollama down"); return [1, 0]; },
  };
  return { deps, calls };
}

async function world() {
  const db = await createTestDb();
  const [l1] = await db.insert(papers).values({ title: "L1", s2Id: "L1", arxivId: "1111.0001", status: "ready" }).returning();
  const [l2] = await db.insert(papers).values({ title: "L2", s2Id: "L2", status: "ready" }).returning();
  await db.insert(paperReferences).values([
    { paperId: l1.id, citedS2Id: "G1", citedTitle: "Gap one", citedYear: 2024, citedCitationCount: 50 },
    { paperId: l2.id, citedS2Id: "G1", citedTitle: "Gap one", citedYear: 2024, citedCitationCount: 50 },
    { paperId: l1.id, citedS2Id: "G2", citedTitle: "Gap two" },
    { paperId: l1.id, citedS2Id: "L2", citedTitle: "L2" }, // 서재 보유 — citationGaps가 이미 뺀다
    { paperId: l1.id, citedS2Id: "W1", citedTitle: "[Withdrawn] bad paper" },
    { paperId: l1.id, citedArxivId: "2001.0001", citedTitle: "arXiv only" }, // S2 id 없음 — 후보가 못 된다
  ]);
  await db.insert(paperReception).values([
    { paperId: l1.id, source: "s2_context", text: "x", citingS2Id: "R1", citingTitle: "Rec citer" },
    { paperId: l2.id, source: "s2_context", text: "y", citingS2Id: "R1", citingTitle: "Rec citer" },
    { paperId: l1.id, source: "s2_context", text: "z", citingS2Id: "R2", citingTitle: "Self", citingArxivId: "1111.0001" }, // 서재의 arXiv
  ]);
  const [b] = await db.insert(recommendationBatches).values({ trigger: "weekly", profile: { computedAt: NOW.toISOString(), centroids: [] }, poolSize: 1 }).returning();
  await db.insert(recommendations).values({
    batchId: b.id, position: 0, s2Id: "G2", title: "Gap two", slot: "exploit", score: 1, reason: "r", action: "dismissed",
    components: { interest: 0, similarity: 0, structural: 0, velocity: null, centroidId: null, centroidLabel: null, centroidKind: null, sources: { kinds: [], citers: 0, citedBy: 0, seedPaperId: null }, taskAffinity: 0, methodAffinity: 0, titleOnly: false },
  });
  return { db, l1, l2 };
}

describe("toCandidatePaper — S2 응답 → 후보 서지", () => {
  it("arXiv·1저자·빈 칸 null · paperId 없으면 null", () => {
    expect(toCandidatePaper({
      paperId: "abc", title: "T", abstract: "", year: 2024, citationCount: 3, externalIds: { ArXiv: "2401.00001", DOI: "x" }, authors: [{ name: "Kim" }, { name: "Lee" }],
    })).toEqual({ s2Id: "abc", title: "T", abstract: null, year: 2024, citationCount: 3, arxivId: "2401.00001", firstAuthor: "Kim", openAccessPdfUrl: null });
    expect(toCandidatePaper({ title: "no id" })).toBeNull();
    expect(toCandidatePaper({ paperId: "z" })).toEqual({
      s2Id: "z", title: null, abstract: null, year: null, citationCount: null, arxivId: null, firstAuthor: null, openAccessPdfUrl: null,
    });
  });
  it("공개 PDF(0071) — openAccessPdf.url → openAccessPdfUrl · 빈 url·null은 null", () => {
    expect(toCandidatePaper({ paperId: "o", openAccessPdf: { url: "https://x.org/o.pdf", status: "GREEN" } })!.openAccessPdfUrl).toBe("https://x.org/o.pdf");
    expect(toCandidatePaper({ paperId: "o", openAccessPdf: { url: "" } })!.openAccessPdfUrl).toBeNull();
    expect(toCandidatePaper({ paperId: "o", openAccessPdf: null })!.openAccessPdfUrl).toBeNull();
  });
});

const rowsOf = async (db: TestDb) => new Map((await db.select().from(recommendationCandidates)).map((r) => [r.s2Id, r]));

describe("refreshCandidatePool", () => {
  it("세 원천 합집합·구조 점수·제외 세 갈래 → 상세·임베딩", async () => {
    const { db, l1 } = await world();
    const { deps, calls } = fakeDeps({
      rec: [paper("S1", { title: "Rec one", citationCount: 7, arxivId: "2401.0001", firstAuthor: "Kim" }), paper("L2"), paper("G1", { citationCount: 60 })],
      details: { R1: paper("R1", { title: "Rec citer", abstract: null }), G1: paper("G1", { title: "Gap one", abstract: "abs", citationCount: 61, firstAuthor: "Lee" }) },
    });
    const r = await refreshCandidatePool(db, profileWithSeed(l1.id), deps);
    const rows = await rowsOf(db);

    expect([...rows.keys()].sort()).toEqual(["G1", "G2", "L2", "R1", "R2", "S1", "W1"]);
    expect(calls.rec).toEqual(["L1"]); // 대표 논문의 S2 id로 한 번
    expect(rows.get("G1")!.sources).toEqual({ kinds: ["gap", "s2rec"], citers: 2, citedBy: 0, seedPaperId: l1.id });
    expect(rows.get("G1")!.structural).toBeCloseTo(Math.log2(3) + 0.5, 5);
    expect(rows.get("R1")!.sources).toEqual({ kinds: ["reception"], citers: 0, citedBy: 2, seedPaperId: null });
    expect(rows.get("S1")!.structural).toBeCloseTo(0.5, 5);
    expect(structuralScore({ kinds: ["gap", "reception"], citers: 1, citedBy: 3 })).toBeCloseTo(1 + 2, 9);
    // 제외 세 갈래 — 행은 남는다
    expect(Object.fromEntries([...rows].map(([k, v]) => [k, v.excludedReason]))).toEqual({
      G1: null, R1: null, S1: null, G2: "dismissed", W1: "withdrawn", R2: "in_library", L2: "in_library",
    });
    expect(r).toMatchObject({ added: 7, refreshed: 0, excluded: 4, fetched: 3, embedded: 3, s2Calls: 4, budgetHit: false, poolSize: 3, s2Failed: 0, embedFailed: 0 });
    // 상세는 구조 점수 순(G1 2.08 → R1 1.58 → S1 0.5), 제외 행은 안 받는다
    expect(calls.get).toEqual(["G1", "R1", "S1"]);
    // 같은 회차 두 관측(S2 추천 60 → 상세 61)은 덮어쓰기 — prev 없음
    expect(rows.get("G1")).toMatchObject({ citationCount: 61, prevCitationCount: null, abstract: "abs", firstAuthor: "Lee", titleOnly: false, embeddingModel: embedModelName() });
    expect(calls.embed).toContain("Gap one\n\nabs");
    // 초록 없음 = 제목만 + 표지
    expect(rows.get("R1")).toMatchObject({ titleOnly: true, embedding: [1, 0] });
    expect(calls.embed).toContain("Rec citer");
    expect(rows.get("S1")).toMatchObject({ arxivId: "2401.0001", year: 2025, citationCount: 7 });
  });

  it("다음 회차 — 이번에 읽은 인용 수는 앞 관측을 prev로 민다 · 임베딩된 후보는 상세를 다시 받지 않는다 · 그 사이 서재에 들어오면 in_library", async () => {
    const { db, l1 } = await world();
    await refreshCandidatePool(db, profileWithSeed(l1.id), fakeDeps({
      rec: [paper("G1", { citationCount: 60 })], details: { G1: paper("G1", { citationCount: 61 }) },
    }).deps);
    await db.insert(papers).values({ title: "R1 수집됨", s2Id: "R1", status: "processing" });
    const later = new Date(NOW.getTime() + WEEK);
    const { deps, calls } = fakeDeps({ now: later, rec: [paper("G1", { citationCount: 65 })] });
    const r = await refreshCandidatePool(db, profileWithSeed(l1.id), deps);
    const rows = await rowsOf(db);
    expect(rows.get("G1")).toMatchObject({ citationCount: 65, prevCitationCount: 61, prevCountedAt: NOW, countedAt: later });
    expect(rows.get("R1")!.excludedReason).toBe("in_library");
    expect(calls.get).toEqual([]); // G1·S… 모두 이미 상세·임베딩 — R1은 서재로 빠졌다
    expect(r).toMatchObject({ added: 0, fetched: 0, embedded: 0 });
    expect(r.refreshed).toBe(rows.size);
    expect(rows.get("G1")!.lastSeenAt).toEqual(later);
  });

  it("상위 80 절단 — 구조 점수순, 이미 임베딩된 후보는 세지 않는다", async () => {
    const db = await createTestDb();
    const [l1] = await db.insert(papers).values({ title: "L1", s2Id: "L1", status: "ready" }).returning();
    const [l2] = await db.insert(papers).values({ title: "L2", s2Id: "L2", status: "ready" }).returning();
    const ids = Array.from({ length: DETAIL_PER_ROUND + 5 }, (_, i) => `X${String(i).padStart(3, "0")}`);
    await db.insert(paperReferences).values(ids.map((s2) => ({ paperId: l1.id, citedS2Id: s2, citedTitle: s2 })));
    // 끝 둘은 서재 두 편이 인용(구조 점수가 더 높다) — 맨 앞에 받는다
    await db.insert(paperReferences).values(ids.slice(-2).map((s2) => ({ paperId: l2.id, citedS2Id: s2, citedTitle: s2 })));
    // 이미 임베딩된 후보 셋 — 80에 세지 않는다
    await db.insert(recommendationCandidates).values(ids.slice(0, 3).map((s2) => ({
      s2Id: s2, sources: { kinds: ["gap" as const], citers: 1, citedBy: 0, seedPaperId: null }, embedding: [1, 0], embeddingModel: embedModelName(),
    })));
    const { deps, calls } = fakeDeps();
    const r = await refreshCandidatePool(db, profileWithSeed(null), deps);
    expect(calls.rec).toEqual([]); // 대표 논문이 없으면 S2 추천은 부르지 않는다
    expect(calls.get).toHaveLength(DETAIL_PER_ROUND);
    expect(calls.get.slice(0, 2)).toEqual(ids.slice(-2));
    expect(calls.get).not.toContain(ids[0]);
    expect(r).toMatchObject({ fetched: DETAIL_PER_ROUND, s2Calls: DETAIL_PER_ROUND, budgetHit: false, poolSize: DETAIL_PER_ROUND + 3 });
  });

  it("예산 상한 — S2 호출이 budget에 닿으면 멈추고 budgetHit", async () => {
    const { db, l1 } = await world();
    const { deps, calls } = fakeDeps({ budget: 2, rec: [paper("S1")] });
    const r = await refreshCandidatePool(db, profileWithSeed(l1.id), deps);
    expect(calls.rec).toHaveLength(1);
    expect(calls.get).toEqual(["G1"]);
    expect(r).toMatchObject({ s2Calls: 2, budgetHit: true, fetched: 1, embedded: 1 });
  });

  it("검색 원천(2묶음 A) — 과제 중심마다 이름으로 1회(개념·최근은 아님) · 합집합에 search · 구조 = 0.5·log2(1+인용 수) · 초록은 상세 없이 임베딩 · 80에서 뺀다", async () => {
    const { db, l1 } = await world();
    const profile: InterestProfile = {
      ...profileWithSeed(l1.id),
      centroids: [
        ...profileWithSeed(l1.id).centroids,
        { id: "anchor:c", kind: "anchor_concept", label: "Encoder", vector: [0, 1], weight: 1, paperIds: [], seedPaperId: null, at: null },
        { id: "topic:m", kind: "topic", label: "메모리", vector: [0, 1], weight: 1, paperIds: [], seedPaperId: null, at: null },
        { id: "recent", kind: "recent", label: "최근 서재", vector: [1, 1], weight: 0.5, paperIds: [], seedPaperId: null, at: null },
      ],
    };
    const searches: [string, number][] = [];
    const { deps, calls } = fakeDeps();
    deps.s2Search = async (label, yearFrom) => {
      searches.push([label, yearFrom]);
      return label === "X"
        ? [paper("Q1", { title: "Search one", abstract: "qa", citationCount: 15, year: 2026 }), paper("G1", { citationCount: 70, abstract: "ga" })]
        : [paper("Q2", { title: "Search two", abstract: null, citationCount: 0 }), paper("L2")];
    };
    const r = await refreshCandidatePool(db, profile, deps);
    const rows = await rowsOf(db);
    expect(searches).toEqual([["X", 2025], ["메모리", 2025]]); // 과제 중심(앵커 태스크·주제)만, 관심 모델 순서 · 최근 2년(올해 − 1부터)
    expect(r).toMatchObject({ searchCalls: 2, searched: 4, s2Calls: 1 + 2 + calls.get.length });
    expect(rows.get("Q1")!.sources.kinds).toEqual(["search"]);
    expect(rows.get("Q1")!.structural).toBeCloseTo(0.5 * Math.log2(16), 5);
    expect(rows.get("G1")!.sources.kinds).toEqual(["gap", "search"]); // 빈틈과 합집합 — 서재 2편 인용 + 인용 70의 로그 절반
    expect(rows.get("G1")!.structural).toBeCloseTo(Math.log2(3) + 0.5 * Math.log2(71), 5);
    expect(rows.get("L2")!.excludedReason).toBe("in_library");
    // 초록이 온 검색 후보는 상세를 부르지 않고 그 초록으로 임베딩한다(Q1·G1) — 초록 없는 Q2는 상세가 받는다
    expect(calls.get).not.toContain("Q1");
    expect(calls.get).not.toContain("G1");
    expect(calls.get).toContain("Q2");
    expect(calls.embed).toContain("Search one\n\nqa");
    expect(rows.get("Q1")).toMatchObject({ abstract: "qa", citationCount: 15, titleOnly: false, embeddingModel: embedModelName() });
  });

  it("검색 후보의 초록은 상세 80에 든다 — 80편이 검색으로 오면 상세는 0편", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "L1", s2Id: "L1", status: "ready" });
    const { deps, calls } = fakeDeps();
    deps.s2Search = async () => Array.from({ length: DETAIL_PER_ROUND }, (_, i) => paper(`S${String(i).padStart(3, "0")}`, { abstract: "a" }));
    await db.insert(paperReferences).values({ paperId: (await db.select().from(papers))[0].id, citedS2Id: "GX", citedTitle: "gx" });
    const r = await refreshCandidatePool(db, profileWithSeed(null), deps);
    expect(calls.get).toEqual([]);
    expect(r).toMatchObject({ searchCalls: 1, fetched: 0, embedded: DETAIL_PER_ROUND });
  });

  it("검색만 한 보충(2묶음 B 주제 회차) — 빈틈·피인용·S2 추천·상세 0 · 그 중심만 검색 1회 · 기존 행은 원천을 합친다", async () => {
    const { db, l1 } = await world();
    await refreshCandidatePool(db, profileWithSeed(l1.id), fakeDeps().deps); // 첫 전체 보충 — G1(빈틈 citers 2)
    const topic = { id: "topic:m", kind: "topic" as const, label: "메모리", vector: [0, 1], weight: 1, paperIds: [], seedPaperId: null, at: null };
    const { deps, calls } = fakeDeps({ now: new Date(NOW.getTime() + WEEK) });
    const searches: string[] = [];
    deps.s2Search = async (label) => { searches.push(label); return [paper("G1", { citationCount: 80, abstract: "ga" }), paper("N1", { abstract: "na" })]; };
    const r = await refreshCandidatePool(db, profileWithSeed(l1.id), { ...deps, searchOnly: [topic] });
    expect(searches).toEqual(["메모리"]);
    expect(calls.rec).toEqual([]);
    expect(calls.get).toEqual([]);
    expect(r).toMatchObject({ s2Calls: 1, searchCalls: 1, added: 1, fetched: 0 });
    const rows = await rowsOf(db);
    expect(rows.get("G1")!.sources).toEqual({ kinds: ["gap", "search"], citers: 2, citedBy: 0, seedPaperId: null }); // 빈틈 재료가 남는다
    expect(rows.get("R1")!.sources.kinds).toEqual(["reception"]); // 이번에 안 걸린 행은 그대로
    expect(rows.get("N1")).toMatchObject({ abstract: "na", embeddingModel: embedModelName() });
  });

  it("syncExclusions(2묶음 B 소비 회차) — 서재에 들어온 후보는 in_library · [관심 없음]은 dismissed · 그 밖은 그대로", async () => {
    const { db, l1 } = await world();
    await refreshCandidatePool(db, profileWithSeed(l1.id), fakeDeps().deps);
    await db.insert(papers).values({ title: "R1 수집됨", s2Id: "R1", status: "processing" });
    const [b] = await db.select().from(recommendationBatches);
    await db.insert(recommendations).values({
      batchId: b.id, position: 1, s2Id: "G1", title: "Gap one", slot: "exploit", score: 1, reason: "r", action: "dismissed",
      components: { interest: 0, similarity: 0, structural: 0, velocity: null, centroidId: null, centroidLabel: null, centroidKind: null, sources: { kinds: [], citers: 0, citedBy: 0, seedPaperId: null }, taskAffinity: 0, methodAffinity: 0, titleOnly: false },
    });
    expect(await syncExclusions(db)).toBe(2);
    const rows = await rowsOf(db);
    expect(Object.fromEntries([...rows].map(([k, v]) => [k, v.excludedReason]))).toMatchObject({ R1: "in_library", G1: "dismissed", W1: "withdrawn", G2: "dismissed" });
    expect(await syncExclusions(db)).toBe(0); // 다시 불러도 같은 답
  });

  it("인용 수 묶음(2묶음 D) — 순위 대상(제외 아님 ∧ 임베딩) 전부를 500개씩 · 다음 회차 값은 prev로 민다 · 같은 회차는 덮어쓰기 · 검색만 한 보충은 안 한다", async () => {
    const db = await createTestDb();
    const [l1] = await db.insert(papers).values({ title: "L1", s2Id: "L1", arxivId: "1111.0001", status: "ready" }).returning();
    const model = embedModelName();
    const n = S2_BATCH_MAX + 3;
    const ids = Array.from({ length: n }, (_, i) => `E${String(i).padStart(4, "0")}`);
    await db.insert(recommendationCandidates).values(ids.map((s2Id, i) => ({
      s2Id, title: s2Id, sources: { kinds: ["gap" as const], citers: 1, citedBy: 0, seedPaperId: null }, embedding: [1, 0], embeddingModel: model,
      detailFetchedAt: NOW, citationCount: 10, countedAt: new Date(NOW.getTime() - WEEK), openAccessPdfUrl: i === 3 ? "https://old/e3.pdf" : null,
    })));
    await db.insert(recommendationCandidates).values({ s2Id: "X1", title: "[Withdrawn] x", sources: { kinds: [], citers: 0, citedBy: 0, seedPaperId: null }, excludedReason: "withdrawn", embedding: [1, 0], embeddingModel: model });
    const batches: string[][] = [];
    const { deps } = fakeDeps();
    // 기본 = 인용 수만 · E0001 = 서재에 있는 arXiv + 공개 PDF · E0002 = 공개 PDF만(인용 수 없음) · E0003 = 응답에 PDF 없음(기존 값 유지)
    const factOf = (id: string): S2BatchFacts =>
      id === ids[1] ? { citationCount: 25, influentialCitationCount: null, arxivId: "1111.0001", openAccessPdfUrl: "https://b/e1.pdf" }
        : id === ids[2] ? { citationCount: null, influentialCitationCount: null, arxivId: null, openAccessPdfUrl: "https://b/e2.pdf" }
          : { citationCount: 25, influentialCitationCount: null, arxivId: null, openAccessPdfUrl: null };
    deps.s2Batch = async (chunk) => { batches.push([...chunk]); return new Map(chunk.map((id) => [id, factOf(id)])); };
    const r = await refreshCandidatePool(db, profileWithSeed(l1.id), deps);
    expect(batches.map((b) => b.length)).toEqual([S2_BATCH_MAX, 3]);
    expect(batches.flat()).not.toContain("X1");
    expect(r).toMatchObject({ countCalls: 2, recounted: n - 1 });
    const rows = await rowsOf(db);
    expect(rows.get(ids[0])).toMatchObject({ citationCount: 25, prevCitationCount: 10, prevCountedAt: new Date(NOW.getTime() - WEEK), countedAt: NOW });
    // 같은 응답의 수집 경로(0071) — 상세를 이미 받은 후보도 매주 갱신 · 새 arXiv가 서재면 in_library · 응답에 없으면 지우지 않는다
    expect(rows.get(ids[1])).toMatchObject({ arxivId: "1111.0001", openAccessPdfUrl: "https://b/e1.pdf", excludedReason: "in_library" });
    expect(rows.get(ids[2])).toMatchObject({ openAccessPdfUrl: "https://b/e2.pdf", citationCount: 10, prevCitationCount: null });
    expect(rows.get(ids[3])!.openAccessPdfUrl).toBe("https://old/e3.pdf");
    // 검색만 한 보충(주제 회차)은 인용 수 묶음을 부르지 않는다
    batches.length = 0;
    await refreshCandidatePool(db, profileWithSeed(l1.id), { ...deps, searchOnly: [] });
    expect(batches).toEqual([]);
  });

  it("인용 수 묶음 몫 — 상세는 예산에서 COUNT_BATCH_RESERVE를 남기고 멈춘다", async () => {
    const { db, l1 } = await world();
    await db.insert(recommendationCandidates).values({
      s2Id: "E1", title: "E1", sources: { kinds: ["gap" as const], citers: 1, citedBy: 0, seedPaperId: null }, embedding: [1, 0], embeddingModel: embedModelName(),
    });
    const { deps, calls } = fakeDeps({ budget: 3 });
    let batchCalls = 0;
    deps.s2Batch = async (chunk) => { batchCalls++; return new Map(chunk.map((id) => [id, { citationCount: 1, influentialCitationCount: null, arxivId: null, openAccessPdfUrl: null }])); };
    const r = await refreshCandidatePool(db, profileWithSeed(l1.id), deps);
    // 예산 3 = S2 추천 1 + (상세는 3 − 2 = 1까지라 0편) + 인용 수 묶음 1
    expect(calls.rec).toHaveLength(1);
    expect(calls.get).toEqual([]);
    expect(batchCalls).toBe(1);
    expect(r).toMatchObject({ s2Calls: 2, budgetHit: true, countCalls: 1 });
    expect(COUNT_BATCH_RESERVE).toBe(2);
  });

  it("loadSourceRows(2묶음 C — /recommend 원천별 보기) — 그 원천의 제외 아닌 후보만 · 피인용은 서재를 인용한 편수 순 · 검색은 LLM 다른 접근 한 줄", async () => {
    const { db, l1 } = await world();
    const { deps } = fakeDeps();
    deps.s2Search = async () => [paper("Q1", { citationCount: 5 }), paper("Q2", { citationCount: 50 })];
    await refreshCandidatePool(db, profileWithSeed(l1.id), deps);
    await db.update(recommendationCandidates).set({ llmHint: { otherApproach: true, approach: "서재는 A — 이 논문은 B", centroidId: "anchor:x", at: NOW.toISOString() } })
      .where(eq(recommendationCandidates.s2Id, "Q1"));
    expect((await loadSourceRows(db, "reception", 20)).map((r) => [r.s2Id, r.citedBy])).toEqual([["R1", 2]]); // R2는 서재(in_library)
    expect((await loadSourceRows(db, "search", 20)).map((r) => [r.s2Id, r.approach])).toEqual([["Q2", null], ["Q1", "서재는 A — 이 논문은 B"]]);
    expect(await loadSourceRows(db, "search", 1)).toHaveLength(1);
  });

  it("공개 PDF(0071) — 참고문헌 스텁·S2 추천·검색·상세가 준 url을 적는다 · 새 값이 없으면 지우지 않는다 · 순위 재료 → 묶음 행에 복사", async () => {
    const { db, l1 } = await world();
    await db.insert(paperReferences).values({ paperId: l1.id, citedS2Id: "G3", citedTitle: "Gap three", citedOpenAccessPdfUrl: "https://ref/g3.pdf" });
    const { deps } = fakeDeps({
      rec: [paper("S1", { openAccessPdfUrl: "https://rec/s1.pdf" })],
      details: { G1: paper("G1", { openAccessPdfUrl: "https://detail/g1.pdf" }) }, // G3 상세는 url 없음 — 스텁 값을 지우지 않는다
    });
    deps.s2Search = async () => [paper("Q1", { openAccessPdfUrl: "https://search/q1.pdf" })];
    await refreshCandidatePool(db, profileWithSeed(l1.id), deps);
    let rows = await rowsOf(db);
    expect(Object.fromEntries(["G1", "G3", "S1", "Q1", "R1"].map((k) => [k, rows.get(k)!.openAccessPdfUrl]))).toEqual({
      G1: "https://detail/g1.pdf", G3: "https://ref/g3.pdf", S1: "https://rec/s1.pdf", Q1: "https://search/q1.pdf", R1: null,
    });
    // 다음 회차 — S2 추천이 url 없이 다시 줘도 그대로
    await refreshCandidatePool(db, profileWithSeed(l1.id), fakeDeps({ now: new Date(NOW.getTime() + WEEK), rec: [paper("S1")] }).deps);
    rows = await rowsOf(db);
    expect(rows.get("S1")!.openAccessPdfUrl).toBe("https://rec/s1.pdf");
    // 순위 재료가 싣고, 묶음 행이 복사한다(홈·/recommend는 원장만 읽는다)
    const cands = await loadRankCandidates(db);
    const pick = (s2Id: string, position: number): RankedPick => ({
      candidate: cands.find((c) => c.s2Id === s2Id)!, position, slot: "exploit", score: 1, reason: "r",
      components: { interest: 0, similarity: 0, structural: 0, velocity: null, centroidId: null, centroidLabel: null, centroidKind: null, sources: { kinds: [], citers: 0, citedBy: 0, seedPaperId: null }, taskAffinity: 0, methodAffinity: 0, titleOnly: false },
    });
    expect(cands.find((c) => c.s2Id === "Q1")!.openAccessPdfUrl).toBe("https://search/q1.pdf");
    const batchId = await saveBatch(db, { trigger: "weekly", profile: profileWithSeed(l1.id), poolSize: cands.length, picks: [pick("S1", 0), pick("R1", 1)], now: NOW });
    const saved = await db.select().from(recommendations).where(eq(recommendations.batchId, batchId)).orderBy(recommendations.position);
    expect(saved.map((r) => [r.s2Id, r.openAccessPdfUrl])).toEqual([["S1", "https://rec/s1.pdf"], ["R1", null]]);
  });

  it("S2 상세 실패·임베딩 실패는 그 건만 건너뛰고 보고한다(던지지 않는다)", async () => {
    const { db, l1 } = await world();
    const { deps } = fakeDeps({ details: { G1: "throw" }, embed: "throw" });
    const r = await refreshCandidatePool(db, profileWithSeed(l1.id), deps);
    expect(r.s2Failed).toBe(1);
    expect(r.fetched).toBe(1); // R1(G1은 실패)
    expect(r.embedFailed).toBe(1);
    expect(r.embedded).toBe(0);
    expect(r.lastError).toBe("임베딩 R1: ollama down");
    const [g1] = await db.select().from(recommendationCandidates).where(eq(recommendationCandidates.s2Id, "G1"));
    expect(g1.detailFetchedAt).toBeNull(); // 다음 회차가 다시 받는다
  });
});
