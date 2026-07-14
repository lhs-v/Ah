import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { areas, tasks, methods, paperTasks, paperMethods, paperRepos, paperArtifacts, papers } from "@/db/schema";
import { syncCwcTaxonomy, seedCwcMethods, harvestCwcPaper, harvestCwcBatch, type CwcHarvestDeps } from "@/ingest/harvest-cwc";
import type { CwcArea, CwcTask, CwcMethod, CwcPaper } from "@/ingest/cwc";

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
  // §1.9 보강 3필드
  organizations: [{ name: "Google Brain", id: "1" }],
  leaderboardRanks: [{ dataset_name: "WMT14", best_rank: 3, best_metric: "BLEU" }],
  predecessors: [{ arxiv_id: "1508.04025", title: "Effective Approaches to Attention" }],
  successors: [{ arxiv_id: "1810.04805", title: "BERT" }],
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
    expect(await db.select().from(paperRepos)).toHaveLength(1);
    expect(await db.select().from(paperMethods)).toHaveLength(1);
    expect(await db.select().from(paperArtifacts)).toHaveLength(1);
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

  it("한때 등록된 논문이 404가 되면 연결·계량이 전부 비워진다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "1706.03762" }).returning();
    await harvestCwcPaper(db, { paper: async () => CWC_PAPER }, p.id);   // 등록
    await harvestCwcPaper(db, { paper: async () => null }, p.id);        // 탈락
    expect(await db.select().from(paperTasks)).toHaveLength(0);
    expect(await db.select().from(paperMethods)).toHaveLength(0);
    expect(await db.select().from(paperRepos)).toHaveLength(0);
    expect(await db.select().from(paperArtifacts)).toHaveLength(0);
    const [got] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(got.cwcId).toBeNull();
    expect(got.bestRank).toBeNull();
    expect(got.cwcFetchedAt).toBeInstanceOf(Date);
  });

  it("연결 저장(tx) 도중 실패하면 cwcFetchedAt 미기록 — 완주 후 원칙", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "1706.03762" }).returning();
    const bad = {
      ...CWC_PAPER,
      repos: [{ url: null as unknown as string, owner: null, name: null, stars: null, isOfficial: false, trendingScore: null }],
    };
    await expect(harvestCwcPaper(db, { paper: async () => bad }, p.id)).rejects.toThrow();
    const [got] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(got.cwcFetchedAt).toBeNull();
    expect(await db.select().from(paperTasks)).toHaveLength(0); // tx 롤백 — 부분 잔재 없음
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
