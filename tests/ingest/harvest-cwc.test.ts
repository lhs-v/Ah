import { describe, it, expect } from "vitest";
import { and, asc, eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { areas, tasks, methods, paperTasks, paperMethods, paperRepos, paperArtifacts, papers, activityLog, entitySections, paperRankHistory } from "@/db/schema";
import { syncCwcTaxonomy, seedCwcMethods, harvestCwcPaper, harvestCwcBatch, countDescriptionChanges, logCwcDescriptionChanges, upsertCwcMethod, type CwcHarvestDeps } from "@/ingest/harvest-cwc";
import type { BenchEval, CwcArea, CwcTask, CwcMethod, CwcPaper } from "@/ingest/cwc";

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
    expect((await seedCwcMethods(db, fetchPage)).methods).toBe(2);
    expect((await seedCwcMethods(db, fetchPage)).methods).toBe(2); // 재실행에도 2행 유지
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

describe("CWC 개념 slug — 예약어(/concepts/proposals 정적 경로)는 사다리로 -2", () => {
  it("시드: upstream slug가 proposals면 proposals-2로 들이고 재실행에도 같은 값(멱등)", async () => {
    const db = await createTestDb();
    const fetchPage = async () => ({ methods: [{ ...METHOD, slug: "proposals" }], nextPage: null });
    await seedCwcMethods(db, fetchPage);
    await seedCwcMethods(db, fetchPage);
    expect((await db.select().from(methods)).map((m) => m.slug)).toEqual(["proposals-2"]);
  });
  it("논문 수확의 lazy upsert도 같은 규칙", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "1706.03762" }).returning();
    await harvestCwcPaper(db, { paper: async () => ({ ...CWC_PAPER, methods: [{ cwcId: "50", name: "Proposals", slug: "proposals" }] }) }, p.id);
    expect((await db.select().from(methods)).map((m) => m.slug)).toEqual(["proposals-2"]);
  });
});

describe("upsertCwcMethod — slug 충돌 두 갈래(2026-10-20 실사고: 노트가 만든 개념과 CWC 메서드가 같은 slug)", () => {
  it("cwc_id 없는 같은 slug 행은 입양(cwc_id만 붙고 이름·origin 그대로) · 다른 cwc_id의 같은 slug면 -cwc-<id> 접미로 새 행 · 같은 cwc_id면 이름 갱신", async () => {
    const db = await createTestDb();
    const [auto] = await db.insert(methods).values({ name: "Test Time Training", slug: "test-time-training", origin: "auto", status: "active" }).returning();
    const adopted = await upsertCwcMethod(db, { cwcId: "1092", name: "Test-Time Training", slug: "test-time-training" });
    expect(adopted).toBe(auto.id);
    let rows = await db.select().from(methods);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ cwcId: "1092", name: "Test Time Training", origin: "auto" });
    // 같은 cwc_id로 다시 — 이름 갱신(CWC 정본 이름), 행 수 그대로
    expect(await upsertCwcMethod(db, { cwcId: "1092", name: "Test-Time Training (TTT)", slug: "test-time-training" })).toBe(auto.id);
    rows = await db.select().from(methods);
    expect(rows[0].name).toBe("Test-Time Training (TTT)");
    // 다른 cwc_id인데 slug가 같으면 결정적 접미
    const other = await upsertCwcMethod(db, { cwcId: "2000", name: "TTT variant", slug: "test-time-training" });
    rows = await db.select().from(methods);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.id === other)?.slug).toBe("test-time-training-cwc-2000");
    expect(await upsertCwcMethod(db, { cwcId: "2000", name: "TTT variant", slug: "test-time-training" })).toBe(other); // 재실행 멱등
  });
});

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

describe("harvestCwcPaper — source 구분: 수동 행 보존 (감사 결함 수정)", () => {
  it("CWC 재수확이 수동 승인 paperTasks 행을 지우지 않는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "1706.03762" }).returning();

    // 수동 승인 태스크 행 선삽입 (source: "manual", isPrimary: true)
    // tasks 테이블에 수동 태스크 하나 upsert
    const [manualTask] = await db.insert(tasks).values({
      cwcId: "manual-999", name: "Agents", slug: "agents-manual",
    }).returning();
    await db.insert(paperTasks).values({
      paperId: p.id, taskId: manualTask.id, isPrimary: true, source: "manual",
    }).onConflictDoNothing();

    // CWC 재수확 (CWC 태스크 2개 반환)
    await harvestCwcPaper(db, { paper: async () => CWC_PAPER }, p.id);

    const pts = await db.select().from(paperTasks);

    // 수동 행이 살아남아야 한다
    const manualRows = pts.filter((x) => (x as any).source === "manual");
    expect(manualRows).toHaveLength(1);
    expect(manualRows[0].taskId).toBe(manualTask.id);

    // CWC 행도 삽입돼야 한다 (2개)
    const cwcRows = pts.filter((x) => (x as any).source === "cwc");
    expect(cwcRows).toHaveLength(2);
  });

  it("수동 primary가 있으면 CWC 첫 태스크에 isPrimary를 부여하지 않는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "1706.03762" }).returning();

    const [manualTask] = await db.insert(tasks).values({
      cwcId: "manual-998", name: "Manual Primary", slug: "manual-primary",
    }).returning();
    await db.insert(paperTasks).values({
      paperId: p.id, taskId: manualTask.id, isPrimary: true, source: "manual",
    }).onConflictDoNothing();

    await harvestCwcPaper(db, { paper: async () => CWC_PAPER }, p.id);

    const pts = await db.select().from(paperTasks);
    const primaryRows = pts.filter((x) => x.isPrimary);
    // primary는 수동 1개만 — CWC는 primary 부여 안 함
    expect(primaryRows).toHaveLength(1);
    expect((primaryRows[0] as any).source).toBe("manual");
  });

  it("CWC 탈락(404)은 cwc 행만 삭제 — 수동 행 보존", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "9999.00002" }).returning();

    // CWC 행 1개
    const [cwcTask] = await db.insert(tasks).values({
      cwcId: "cwc-777", name: "CWC Task", slug: "cwc-task-777",
    }).returning();
    await db.insert(paperTasks).values({
      paperId: p.id, taskId: cwcTask.id, isPrimary: false, source: "cwc",
    }).onConflictDoNothing();

    // 수동 행 1개
    const [manualTask] = await db.insert(tasks).values({
      cwcId: "manual-777", name: "Manual Task", slug: "manual-task-777",
    }).returning();
    await db.insert(paperTasks).values({
      paperId: p.id, taskId: manualTask.id, isPrimary: true, source: "manual",
    }).onConflictDoNothing();

    // CWC 404 — 탈락
    await harvestCwcPaper(db, { paper: async () => null }, p.id);

    const pts = await db.select().from(paperTasks);
    // cwc 행은 삭제됐지만 수동 행은 살아있어야 한다
    expect(pts).toHaveLength(1);
    expect((pts[0] as any).source).toBe("manual");
  });
});

describe("harvestCwcPaper — source 구분: 승인 개념(paper_methods) 보존 (하드닝 A, §6b)", () => {
  it("CWC 재수확이 note(승인) paperMethods 행을 지우지 않는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "1706.03762" }).returning();

    // cwc 행 하나 선삽입 (source: "cwc") — 재수확이 교체할 대상
    const [cwcMethod] = await db.insert(methods).values({
      cwcId: "old-cwc-method", name: "Old CWC Method", slug: "old-cwc-method",
    }).returning();
    await db.insert(paperMethods).values({
      paperId: p.id, methodId: cwcMethod.id, source: "cwc",
    }).onConflictDoNothing();

    // 승인된 note 행 선삽입 (origin: "promoted", source: "note")
    const [noteMethod] = await db.insert(methods).values({
      cwcId: null, name: "Note Approved Method", slug: "note-approved-method",
      origin: "promoted", status: "active",
    }).returning();
    await db.insert(paperMethods).values({
      paperId: p.id, methodId: noteMethod.id, source: "note",
    }).onConflictDoNothing();

    // CWC 재수확 (CWC_PAPER는 methods: [{ cwcId: "50", name: "Attention", slug: "attention" }] 1개 반환)
    await harvestCwcPaper(db, { paper: async () => CWC_PAPER }, p.id);

    const pms = await db.select().from(paperMethods);

    // note 행이 살아남아야 한다
    const noteRows = pms.filter((x) => (x as any).source === "note");
    expect(noteRows).toHaveLength(1);
    expect(noteRows[0].methodId).toBe(noteMethod.id);

    // 기존 cwc 행은 교체되고(새 cwc 행 1개만 남음)
    const cwcRows = pms.filter((x) => (x as any).source === "cwc");
    expect(cwcRows).toHaveLength(1);
    expect(cwcRows[0].methodId).not.toBe(cwcMethod.id);
  });

  it("CWC 탈락(404)은 cwc 행만 삭제 — note(승인) 행 보존", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "9999.00003" }).returning();

    // cwc 행 1개
    const [cwcMethod] = await db.insert(methods).values({
      cwcId: "cwc-888", name: "CWC Method", slug: "cwc-method-888",
    }).returning();
    await db.insert(paperMethods).values({
      paperId: p.id, methodId: cwcMethod.id, source: "cwc",
    }).onConflictDoNothing();

    // note(승인) 행 1개
    const [noteMethod] = await db.insert(methods).values({
      cwcId: null, name: "Note Method 888", slug: "note-method-888",
      origin: "promoted", status: "active",
    }).returning();
    await db.insert(paperMethods).values({
      paperId: p.id, methodId: noteMethod.id, source: "note",
    }).onConflictDoNothing();

    // CWC 404 — 탈락
    await harvestCwcPaper(db, { paper: async () => null }, p.id);

    const pms = await db.select().from(paperMethods);
    // cwc 행은 삭제됐지만 note 행은 살아있어야 한다
    expect(pms).toHaveLength(1);
    expect((pms[0] as any).source).toBe("note");
    expect(pms[0].methodId).toBe(noteMethod.id);
  });
});

describe("harvestCwcPaper — source 구분: note_auto(자동 적용 링크) 보존 (B-1 §5f #1, Task 3 대칭)", () => {
  it("CWC 재수확이 note_auto paperTasks·paperMethods 행을 지우지 않는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "1706.03762" }).returning();

    // cwc 행 각 1개 선삽입(재수확이 교체할 대상)
    const [cwcTask] = await db.insert(tasks).values({
      cwcId: "old-cwc-task", name: "Old CWC Task", slug: "old-cwc-task",
    }).returning();
    await db.insert(paperTasks).values({
      paperId: p.id, taskId: cwcTask.id, isPrimary: false, source: "cwc",
    }).onConflictDoNothing();
    const [cwcMethod] = await db.insert(methods).values({
      cwcId: "old-cwc-method", name: "Old CWC Method", slug: "old-cwc-method",
    }).returning();
    await db.insert(paperMethods).values({
      paperId: p.id, methodId: cwcMethod.id, source: "cwc",
    }).onConflictDoNothing();

    // Pass B 자동 적용(note_auto) 행 선삽입 — §5f #1: isPrimary는 절대 세우지 않는다
    const [autoTask] = await db.insert(tasks).values({
      cwcId: null, name: "Auto Linked Task", slug: "auto-linked-task",
    }).returning();
    await db.insert(paperTasks).values({
      paperId: p.id, taskId: autoTask.id, isPrimary: false, source: "note_auto",
    }).onConflictDoNothing();
    const [autoMethod] = await db.insert(methods).values({
      cwcId: null, name: "Auto Linked Method", slug: "auto-linked-method",
      origin: "promoted", status: "active",
    }).returning();
    await db.insert(paperMethods).values({
      paperId: p.id, methodId: autoMethod.id, source: "note_auto",
    }).onConflictDoNothing();

    // CWC 재수확(CWC_PAPER는 task 2개·method 1개 반환)
    await harvestCwcPaper(db, { paper: async () => CWC_PAPER }, p.id);

    const pts = await db.select().from(paperTasks);
    const pms = await db.select().from(paperMethods);

    // note_auto 행 둘 다 생존
    const autoTaskRows = pts.filter((x) => (x as any).source === "note_auto");
    expect(autoTaskRows).toHaveLength(1);
    expect(autoTaskRows[0].taskId).toBe(autoTask.id);
    const autoMethodRows = pms.filter((x) => (x as any).source === "note_auto");
    expect(autoMethodRows).toHaveLength(1);
    expect(autoMethodRows[0].methodId).toBe(autoMethod.id);

    // 기존 cwc 행은 교체된다(새 cwc 행만 남음 — old-cwc-task/method는 사라짐)
    const cwcTaskRows = pts.filter((x) => (x as any).source === "cwc");
    expect(cwcTaskRows).toHaveLength(2);
    expect(cwcTaskRows.some((x) => x.taskId === cwcTask.id)).toBe(false);
    const cwcMethodRows = pms.filter((x) => (x as any).source === "cwc");
    expect(cwcMethodRows).toHaveLength(1);
    expect(cwcMethodRows[0].methodId).not.toBe(cwcMethod.id);
  });

  it("CWC 탈락(404)은 cwc 행만 삭제 — note_auto 행 보존", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "9999.00004" }).returning();

    // cwc 행 각 1개
    const [cwcTask] = await db.insert(tasks).values({
      cwcId: "cwc-999", name: "CWC Task 999", slug: "cwc-task-999",
    }).returning();
    await db.insert(paperTasks).values({
      paperId: p.id, taskId: cwcTask.id, isPrimary: false, source: "cwc",
    }).onConflictDoNothing();
    const [cwcMethod] = await db.insert(methods).values({
      cwcId: "cwc-method-999", name: "CWC Method 999", slug: "cwc-method-999",
    }).returning();
    await db.insert(paperMethods).values({
      paperId: p.id, methodId: cwcMethod.id, source: "cwc",
    }).onConflictDoNothing();

    // note_auto 행 각 1개
    const [autoTask] = await db.insert(tasks).values({
      cwcId: null, name: "Auto Task 999", slug: "auto-task-999",
    }).returning();
    await db.insert(paperTasks).values({
      paperId: p.id, taskId: autoTask.id, isPrimary: false, source: "note_auto",
    }).onConflictDoNothing();
    const [autoMethod] = await db.insert(methods).values({
      cwcId: null, name: "Auto Method 999", slug: "auto-method-999",
      origin: "promoted", status: "active",
    }).returning();
    await db.insert(paperMethods).values({
      paperId: p.id, methodId: autoMethod.id, source: "note_auto",
    }).onConflictDoNothing();

    // CWC 404 — 탈락
    await harvestCwcPaper(db, { paper: async () => null }, p.id);

    const pts = await db.select().from(paperTasks);
    const pms = await db.select().from(paperMethods);
    // cwc 행은 삭제됐지만 note_auto 행은 살아있어야 한다
    expect(pts).toHaveLength(1);
    expect((pts[0] as any).source).toBe("note_auto");
    expect(pts[0].taskId).toBe(autoTask.id);
    expect(pms).toHaveLength(1);
    expect((pms[0] as any).source).toBe("note_auto");
    expect(pms[0].methodId).toBe(autoMethod.id);
  });
});

describe("harvestCwcPaper — primary 정합: CWC 0번 task가 기존 행이면 승격 (Area 유실 방지, 감사 결함 수정)", () => {
  it("CWC 0번 task가 이미 note_auto 행으로 있으면 그 행을 primary로 승격(Area 유실 방지)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "1706.03762" }).returning();

    // CWC 0번 task와 같은 cwcId로 note_auto 행이 이미 존재(Pass B 자동 적용) — isPrimary:false
    const [t0] = await db.insert(tasks).values({
      cwcId: "6", name: "Machine Translation", slug: "machine-translation",
    }).returning();
    await db.insert(paperTasks).values({
      paperId: p.id, taskId: t0.id, isPrimary: false, source: "note_auto",
    }).onConflictDoNothing();

    // CWC가 이 논문에 대해 동일 task(cwcId "6") 하나만 0번으로 반환
    const meta = { ...CWC_PAPER, tasks: [{ cwcId: "6", name: "Machine Translation", slug: "machine-translation" }] };
    await harvestCwcPaper(db, { paper: async () => meta }, p.id);

    const pts = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, p.id), eq(paperTasks.taskId, t0.id)));
    expect(pts).toHaveLength(1);
    expect(pts[0].isPrimary).toBe(true); // 승격됨
    expect((pts[0] as any).source).toBe("note_auto"); // source는 보존(재수확 삭제 스코프가 cwc뿐이라 유지돼야)
  });

  /**
   * 리뷰 1 #1(Critical) — 원천 우선순위 **manual > cwc > note_auto**. 구 코드는 manual만 세어
   * note_auto primary를 못 봤고, CWC 0번이 **다른** 태스크면 primary가 두 행(note_auto 옛 행 +
   * CWC 0번)이 됐다. Area 파생(paper-hub-data·paperMyArea)은 primary 한 행을 전제로 읽으므로
   * 어느 쪽이 읽힐지가 비결정이 된다.
   */
  it("note_auto primary는 CWC 첫 태스크에 자리를 내준다(primary 1행·옛 링크는 존치)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "1706.03762" }).returning();

    // 노트가 자동으로 세운 primary — CWC 목록에 **없는** 태스크다.
    const [autoTask] = await db.insert(tasks).values({
      cwcId: "auto-1", name: "Auto Primary", slug: "auto-primary",
    }).returning();
    await db.insert(paperTasks).values({
      paperId: p.id, taskId: autoTask.id, isPrimary: true, source: "note_auto",
    }).onConflictDoNothing();

    // CWC는 [A(6), B(5)]를 준다 — A가 primary가 되어야 한다.
    await harvestCwcPaper(db, { paper: async () => CWC_PAPER }, p.id);

    const pts = await db.select().from(paperTasks).where(eq(paperTasks.paperId, p.id));
    const primaryRows = pts.filter((x) => x.isPrimary);
    expect(primaryRows).toHaveLength(1);
    const [a] = await db.select().from(tasks).where(eq(tasks.cwcId, "6"));
    expect(primaryRows[0].taskId).toBe(a.id);
    // 옛 자동 링크는 지워지지 않는다(재수확 삭제 스코프는 source='cwc'뿐) — 자리만 내준다.
    const autoRow = pts.find((x) => x.taskId === autoTask.id);
    expect(autoRow?.isPrimary).toBe(false);
    expect((autoRow as { source?: string } | undefined)?.source).toBe("note_auto");
  });

  it("수동 primary가 이미 있으면 승격하지 않는다(hasManualPrimary 존중)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "1706.03762" }).returning();

    // 수동 승인 primary 행
    const [manualTask] = await db.insert(tasks).values({
      cwcId: "manual-primary-1", name: "Manual Primary", slug: "manual-primary-1",
    }).returning();
    await db.insert(paperTasks).values({
      paperId: p.id, taskId: manualTask.id, isPrimary: true, source: "manual",
    }).onConflictDoNothing();

    // CWC 0번 task와 같은 cwcId로 note_auto 행도 존재
    const [t0] = await db.insert(tasks).values({
      cwcId: "6", name: "Machine Translation", slug: "machine-translation",
    }).returning();
    await db.insert(paperTasks).values({
      paperId: p.id, taskId: t0.id, isPrimary: false, source: "note_auto",
    }).onConflictDoNothing();

    const meta = { ...CWC_PAPER, tasks: [{ cwcId: "6", name: "Machine Translation", slug: "machine-translation" }] };
    await harvestCwcPaper(db, { paper: async () => meta }, p.id);

    const pts = await db.select().from(paperTasks).where(eq(paperTasks.paperId, p.id));
    const t0Row = pts.find((x) => x.taskId === t0.id);
    expect(t0Row?.isPrimary).toBe(false); // 승격 안 됨
    const manualRow = pts.find((x) => x.taskId === manualTask.id);
    expect(manualRow?.isPrimary).toBe(true);
    expect((manualRow as any)?.source).toBe("manual");
  });
});

describe("harvestCwcBatch", () => {
  it("arxivId 없는 논문은 대상 선정·remaining 모두에서 제외된다", async () => {
    // S-Task B3 의식적 갱신: 종전 핀은 "선정 후 스킵 집계"(skipped=1)였으나, remaining만
    // isNotNull(arxivId)이고 대상 선정엔 where가 없어 스킵이 limit을 소모했다 — 대칭 수리.
    const db = await createTestDb();
    await db.insert(papers).values({ title: "no-arxiv" }); // arxivId null
    await db.insert(papers).values({ title: "A", arxivId: "1706.03762" });
    const report = await harvestCwcBatch(db, { paper: async () => CWC_PAPER }, 10);
    expect(report.skipped).toBe(0);
    expect(report.done).toBe(1);
    expect(report.remaining).toBe(0); // arxivId null은 대상 아님
  });

  it("arxivId 없는 논문이 nulls-first 머리에서 limit을 소모하지 않는다 (S-Task B3 예산 누수 핀)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "no-arxiv" }); // cwcFetchedAt null — 정렬 머리
    await db.insert(papers).values({ title: "A", arxivId: "1706.03762", cwcFetchedAt: new Date("2020-01-01") });
    const report = await harvestCwcBatch(db, { paper: async () => CWC_PAPER }, 1);
    expect(report.done).toBe(1); // 예산이 실수확에 쓰인다
    expect(report.skipped).toBe(0);
    expect(report.remaining).toBe(0);
  });

  it("cwcFetchedAt 오래된(null 우선) 순으로 대상을 고른다 — orderBy 핀 (S2 harvestBatch 대응물)", async () => {
    // S2 쪽은 기존 핀(harvest.test.ts "null 우선 순서 검증")이 있었지만 CWC엔 없었다 —
    // orderBy를 지워도 전량 초록이던 공백. 삽입 순서상 과거분이 앞이라 정렬 없이는 old가 뽑힌다.
    const db = await createTestDb();
    await db.insert(papers).values({ title: "old", arxivId: "1111.11111", cwcFetchedAt: new Date("2020-01-01") });
    await db.insert(papers).values({ title: "fresh-null", arxivId: "2222.22222" }); // cwcFetchedAt null
    const seen: string[] = [];
    const report = await harvestCwcBatch(db, { paper: async (arxivId) => { seen.push(arxivId); return CWC_PAPER; } }, 1);
    expect(report.done).toBe(1);
    expect(seen).toEqual(["2222.22222"]); // null(미수확) 우선
  });
});

/**
 * "우리 층은 지금 이 텍스트다"를 **무조건** 성립시키는 시드(아래 불가침 계약 전용).
 *
 * 평범한 insert를 쓰면 안 된다: 재수확이 절을 덮는 결함이 들어온 순간 시드가 PK 충돌로 먼저
 * 터져, 테스트는 빨개지되 이유가 "우리 층이 덮였다"가 아니라 "시드가 충돌했다"가 된다(결함
 * 주입에서 실제로 그렇게 났다). 그러면 다음 사람이 빨간 이유를 오해한다. upsert로 시드하면
 * 절의 사전 존재 여부와 무관하게 **단언이 계약을 말하는 유일한 문장**으로 남는다.
 */
async function putSection(
  db: Awaited<ReturnType<typeof createTestDb>>,
  entityKind: "method" | "task",
  entityId: string,
  text: string,
  actor: "llm" | "user" = "llm",
) {
  await db.insert(entitySections)
    .values({ entityKind, entityId, sectionKey: "definition", text, actor })
    .onConflictDoUpdate({
      target: [entitySections.entityKind, entitySections.entityId, entitySections.sectionKey],
      set: { text, actor },
    });
}

// ── 층 계약: 재수확은 CWC 원천(description)만 덮고 우리 층은 못 건드린다 ──────
// 이 절이 없으면 누군가 harvest-cwc.ts에 entity_sections 쓰기를 끼워 넣는 순간
// 주간 러너가 우리가 쓴 개념 설명을 조용히 지운다(그게 이 층 분리의 이유).
//
// 2026-08-05: 우리 층이 methods/tasks.curatedDescription **컬럼**에서 entity_sections의
// `definition` 절로 옮겨졌다. 계약도 같이 옮긴다 — 컬럼이 사라지면 컬럼을 보던 계약은
// 아무것도 지키지 않게 되기 때문이다(동결된 빈 테이블을 남겨 사고 낸 전례).
//
// ⚠ 이 절의 테스트들은 "쓰지 않는다"를 단언하므로 **가만히 있어도 초록**이다(항등식 위험).
// 그래서 각 테스트는 CWC 원천이 실제로 갱신됐음을 함께 단언한다 — 수확 경로가 돌지 않으면
// 그쪽이 먼저 빨개져서, 절이 안 바뀐 것이 "수확이 아무것도 안 해서"가 아님이 증명된다.
//
// 그 위에, 이 계약이 잡아야 할 결함을 실제로 잡는지 결함 주입으로 확인했다(2026-08-05):
// 세 수확 경로(syncCwcTaxonomy·seedCwcMethods·harvestCwcPaper lazy upsert)에 절을 CWC 값으로
// 덮는 upsert를 임시로 넣자 세 테스트가 모두 빨개졌고, 실패 문구가 정확히 이 층 분리가 막으려는
// 사고였다 — expected '우리가 쓴 분야 설명' / received 'CWC가 바꾼 새 설명'.
describe("재수확 불가침 계약 — entity_sections(우리 층)", () => {
  it("syncCwcTaxonomy: task의 description만 갱신되고 우리 층 절은 불변", async () => {
    const db = await createTestDb();
    await syncCwcTaxonomy(db, async () => ({ areas: [AREA], tasks: [TASK] }));
    const [seeded] = await db.select().from(tasks).where(eq(tasks.cwcId, TASK.cwcId));
    await putSection(db, "task", seeded.id, "우리가 쓴 분야 설명");

    // 같은 cwcId로 다른 description 주입 = 다음 주 일요일 재수확
    await syncCwcTaxonomy(db, async () => ({
      areas: [AREA],
      tasks: [{ ...TASK, description: "CWC가 바꾼 새 설명" }],
    }));

    const [t] = await db.select().from(tasks).where(eq(tasks.cwcId, TASK.cwcId));
    expect(t.description).toBe("CWC가 바꾼 새 설명"); // 원천 층은 갱신된다
    const secs = await db.select().from(entitySections);
    expect(secs).toHaveLength(1);
    expect(secs[0].text).toBe("우리가 쓴 분야 설명"); // 우리 층은 불변
    expect(secs[0].actor).toBe("llm");
  });

  it("seedCwcMethods: method의 description만 갱신되고 우리 층 절은 불변", async () => {
    const db = await createTestDb();
    const one = async () => ({ methods: [METHOD], nextPage: null });
    await seedCwcMethods(db, one);
    const [seeded] = await db.select().from(methods).where(eq(methods.cwcId, METHOD.cwcId));
    await putSection(db, "method", seeded.id, "우리가 쓴 개념 설명");

    await seedCwcMethods(db, async () => ({
      methods: [{ ...METHOD, description: "CWC가 바꾼 새 정의" }],
      nextPage: null,
    }));

    const [m] = await db.select().from(methods).where(eq(methods.cwcId, METHOD.cwcId));
    expect(m.description).toBe("CWC가 바꾼 새 정의"); // 원천 층은 갱신된다
    const secs = await db.select().from(entitySections);
    expect(secs).toHaveLength(1);
    expect(secs[0].text).toBe("우리가 쓴 개념 설명"); // 우리 층은 불변
    expect(secs[0].actor).toBe("llm");
  });

  it("harvestCwcPaper의 lazy upsert도 우리 층 절을 건드리지 않는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "1706.03762" }).returning();
    await harvestCwcPaper(db, { paper: async () => CWC_PAPER }, p.id);
    const [t0] = await db.select().from(tasks).where(eq(tasks.cwcId, "6"));
    const [m0] = await db.select().from(methods).where(eq(methods.cwcId, "50"));
    await putSection(db, "task", t0.id, "우리 분야 설명");
    await putSection(db, "method", m0.id, "우리 개념 설명", "user");

    // 재수확 — lazy upsert가 name을 실제로 갱신하는 응답으로 돌려, 이 경로가 돌았음을 증명한다
    const renamed = {
      ...CWC_PAPER,
      tasks: [
        { cwcId: "6", name: "CWC가 바꾼 분야 이름", slug: "machine-translation" },
        { cwcId: "5", name: "Language Modeling", slug: "language-modeling" },
      ],
      methods: [{ cwcId: "50", name: "CWC가 바꾼 개념 이름", slug: "attention" }],
    };
    await harvestCwcPaper(db, { paper: async () => renamed }, p.id);

    const [t] = await db.select().from(tasks).where(eq(tasks.cwcId, "6"));
    const [m] = await db.select().from(methods).where(eq(methods.cwcId, "50"));
    expect(t.name).toBe("CWC가 바꾼 분야 이름"); // lazy upsert 경로가 실제로 돌았다
    expect(m.name).toBe("CWC가 바꾼 개념 이름");

    const taskSec = await db.select().from(entitySections)
      .where(and(eq(entitySections.entityKind, "task"), eq(entitySections.entityId, t0.id)));
    const methodSec = await db.select().from(entitySections)
      .where(and(eq(entitySections.entityKind, "method"), eq(entitySections.entityId, m0.id)));
    expect(taskSec).toHaveLength(1);
    expect(taskSec[0].text).toBe("우리 분야 설명");
    expect(methodSec).toHaveLength(1);
    expect(methodSec[0].text).toBe("우리 개념 설명");
    expect(methodSec[0].actor).toBe("user"); // 사용자가 쓴 절도 재수확이 actor를 뒤집지 않는다
  });
});

// ── CWC 설명 변경 감지(Task 3) ─────────────────────────────────────────────
// 층이 나뉘기 전엔 재수확이 조용히 덮어써서 upstream이 무엇을 바꿨는지 아무도 몰랐다.
describe("countDescriptionChanges — 첫 수확은 변경이 아니다", () => {
  it("이전이 null이면(첫 수확) 값이 생겨도 변경으로 세지 않는다", () => {
    expect(countDescriptionChanges([{ before: null, after: "새 설명" }])).toBe(0);
  });

  it("같은 값은 변경이 아니다", () => {
    expect(countDescriptionChanges([{ before: "같음", after: "같음" }])).toBe(0);
  });

  it("이전이 있고 값이 달라졌으면 변경이다", () => {
    expect(countDescriptionChanges([{ before: "옛 설명", after: "새 설명" }])).toBe(1);
  });

  it("upstream이 설명을 지운 것(after null)도 변경이다", () => {
    expect(countDescriptionChanges([{ before: "옛 설명", after: null }])).toBe(1);
  });

  it("여러 항목을 합산한다", () => {
    expect(countDescriptionChanges([
      { before: null, after: "a" },   // 첫 수확
      { before: "b", after: "b" },    // 무변화
      { before: "c", after: "c2" },   // 변경
      { before: "d", after: null },   // 삭제
    ])).toBe(2);
  });
});

describe("재수확 설명 변경 집계·기록", () => {
  it("syncCwcTaxonomy: 첫 수확은 0, 다음 수확에서 바뀐 설명만 센다", async () => {
    const db = await createTestDb();
    const first = await syncCwcTaxonomy(db, async () => ({ areas: [AREA], tasks: [TASK] }));
    expect(first.descriptionChanges).toBe(0);

    const second = await syncCwcTaxonomy(db, async () => ({
      areas: [AREA],
      tasks: [{ ...TASK, description: "upstream이 고친 설명" }],
    }));
    expect(second.descriptionChanges).toBe(1);

    const third = await syncCwcTaxonomy(db, async () => ({
      areas: [AREA],
      tasks: [{ ...TASK, description: "upstream이 고친 설명" }],
    }));
    expect(third.descriptionChanges).toBe(0); // 같은 값 재수확은 변경 아님
  });

  it("seedCwcMethods: 첫 수확은 0, 다음 수확에서 바뀐 설명만 센다", async () => {
    const db = await createTestDb();
    const first = await seedCwcMethods(db, async () => ({ methods: [METHOD], nextPage: null }));
    expect(first.methods).toBe(1);
    expect(first.descriptionChanges).toBe(0);

    const second = await seedCwcMethods(db, async () => ({
      methods: [{ ...METHOD, description: "upstream이 고친 정의" }],
      nextPage: null,
    }));
    expect(second.descriptionChanges).toBe(1);
  });

  it("우리 층 값은 변경 판정에 끼어들지 않는다(원천끼리만 비교)", async () => {
    const db = await createTestDb();
    await syncCwcTaxonomy(db, async () => ({ areas: [AREA], tasks: [TASK] }));
    const [seeded] = await db.select().from(tasks).where(eq(tasks.cwcId, TASK.cwcId));
    await putSection(db, "task", seeded.id, "우리 글");
    const again = await syncCwcTaxonomy(db, async () => ({ areas: [AREA], tasks: [TASK] }));
    expect(again.descriptionChanges).toBe(0);
  });

  it("activity_log에 한 줄로 남긴다(새 테이블 없음)", async () => {
    const db = await createTestDb();
    await logCwcDescriptionChanges(db, { methods: 5, tasks: 2 });
    const rows = await db.select().from(activityLog);
    expect(rows).toHaveLength(1);
    expect(rows[0].action).toBe("cwc_update");
    expect(rows[0].detail).toBe("CWC 설명 변경 7건(methods 5·tasks 2)");
  });

  it("변경 0건이면 로그를 남기지 않는다(주간 소음 억제)", async () => {
    const db = await createTestDb();
    await logCwcDescriptionChanges(db, { methods: 0, tasks: 0 });
    expect(await db.select().from(activityLog)).toHaveLength(0);
  });
});

describe("harvestCwcPaper — 순위 관측 이력(paper_rank_history, 0061)", () => {
  const T0 = new Date(Date.UTC(2026, 9, 1, 3));
  const EVAL: BenchEval = {
    datasetId: "d1", taskId: "t1", dataset: "WMT14", datasetSlug: "wmt14", task: "MT",
    rank: 3, metric: "BLEU", value: "28.4", model: "Transformer", additionalData: false, evaluatedOn: null,
  };

  it("수확 한 번 = 한 점(그 회차의 bestRank·benchmarkDataset·benchEvals)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "1706.03762" }).returning();
    await harvestCwcPaper(db, { paper: async () => CWC_PAPER, evalsByPaper: async () => [{ ...EVAL }] }, p.id, T0);
    const rows = await db.select().from(paperRankHistory);
    expect(rows).toEqual([{ paperId: p.id, observedAt: T0, bestRank: 3, benchmarkDataset: "WMT14", benchEvals: [EVAL] }]);
  });

  it("24시간 안 재수확은 점 유지 · 하루 뒤는 둘째 점(벤치 실패 회차는 점의 benchEvals null)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "1706.03762" }).returning();
    await harvestCwcPaper(db, { paper: async () => CWC_PAPER, evalsByPaper: async () => [{ ...EVAL }] }, p.id, T0);
    await harvestCwcPaper(db, { paper: async () => ({ ...CWC_PAPER, bestRank: 2 }) }, p.id, T0); // 같은 시각
    expect(await db.select().from(paperRankHistory)).toHaveLength(1);

    const t1 = new Date(T0.getTime() + 24 * 3600_000);
    const failing: CwcHarvestDeps = { paper: async () => ({ ...CWC_PAPER, bestRank: 1 }), evalsByPaper: async () => { throw new Error("evals 500"); } };
    await harvestCwcPaper(db, failing, p.id, t1);
    const rows = await db.select().from(paperRankHistory).where(eq(paperRankHistory.paperId, p.id)).orderBy(asc(paperRankHistory.observedAt));
    expect(rows.map((r) => [r.observedAt.getTime(), r.bestRank, r.benchEvals])).toEqual([
      [T0.getTime(), 3, [EVAL]],
      [t1.getTime(), 1, null], // papers.bench_evals는 기존값 유지지만 점에는 그 회차에 받은 값(없음)
    ]);
    const [got] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(got.benchEvals).toEqual([EVAL]);
  });

  it("CWC 미발견(null 초기화) 분기는 점을 남기지 않는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", arxivId: "9999.00001" }).returning();
    await harvestCwcPaper(db, { paper: async () => null }, p.id, T0);
    expect(await db.select().from(paperRankHistory)).toHaveLength(0);
  });
});

/**
 * 리더보드 총수 메모의 범위(10-05) — 종전에는 논문 한 편 안에서만 유효해, 같은 (dataset, task)를 가진 논문이 회차 안에 여럿이면
 * 그 수만큼 같은 질문을 했다(실측: 저장된 쌍 508개 중 고유 207개). 배치는 회차 하나의 메모를 쓴다.
 */
describe("리더보드 총수 메모 — 회차 범위", () => {
  const ev = (datasetId: string, taskId: string): BenchEval => ({
    datasetId, taskId, dataset: datasetId, datasetSlug: datasetId, task: taskId,
    rank: 1, metric: "BLEU", value: "1", model: "M", additionalData: false, evaluatedOn: null,
  });
  const totalsOf = async (db: Awaited<ReturnType<typeof createTestDb>>, id: string) =>
    (((await db.select({ e: papers.benchEvals }).from(papers).where(eq(papers.id, id)))[0].e ?? []) as BenchEval[]).map((e) => e.total);

  it("harvestCwcBatch: 두 논문이 같은 (dataset, task)를 가지면 총수 요청은 1번 — 둘 다 그 총수를 받는다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A", arxivId: "2401.00001" }).returning();
    const [b] = await db.insert(papers).values({ title: "B", arxivId: "2401.00002" }).returning();
    const asked: string[] = [];
    const report = await harvestCwcBatch(db, {
      paper: async (arxivId) => ({ ...CWC_PAPER, cwcId: `cwc-${arxivId}` }),
      // A: (d1,t1)·(d2,t1) · B: (d1,t1)·(d3,t1) — 고유 쌍 셋.
      evalsByPaper: async (cwcId) => (cwcId.endsWith("00001") ? [ev("d1", "t1"), ev("d2", "t1")] : [ev("d1", "t1"), ev("d3", "t1")]),
      leaderboardCount: async (d, t) => { asked.push(`${d}|${t}`); return d === "d1" ? 40 : 7; },
    }, 10);
    expect(report.done).toBe(2);
    expect(asked.sort()).toEqual(["d1|t1", "d2|t1", "d3|t1"]);
    expect(await totalsOf(db, a.id)).toEqual([40, 7]);
    expect(await totalsOf(db, b.id)).toEqual([40, 7]);
  });

  it("단건 경로(harvestCwcPaper)는 그 호출 안에서만 — 호출마다 다시 묻는다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A", arxivId: "2401.00001" }).returning();
    let asked = 0;
    const deps: CwcHarvestDeps = {
      paper: async () => CWC_PAPER,
      evalsByPaper: async () => [ev("d1", "t1"), ev("d1", "t1")],
      leaderboardCount: async () => { asked++; return 40; },
    };
    await harvestCwcPaper(db, deps, a.id);
    expect(asked).toBe(1); // 한 편 안의 같은 쌍은 한 번(종전 동작)
    await harvestCwcPaper(db, deps, a.id);
    expect(asked).toBe(2);
  });
});
