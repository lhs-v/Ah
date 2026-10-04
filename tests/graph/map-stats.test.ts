import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, citations, paperReception, paperReferences, paperTasks, tasks, areas } from "@/db/schema";
import { computeMapStats } from "@/graph/map-stats";
import { loadInboxCounts } from "@/inbox/counts";
import { eq } from "drizzle-orm";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";

// ---------------------------------------------------------------------------
// computeMapStats DB 통합 테스트
// ---------------------------------------------------------------------------
describe("computeMapStats — 6키 통계 집계 (PGlite)", () => {
  async function seedDb() {
    const db = await createTestDb();

    // areas/tasks 심기
    const [areaA] = await db.insert(areas).values({ cwcId: "area-a", name: "NLP" }).returning();
    const [areaB] = await db.insert(areas).values({ cwcId: "area-b", name: "Vision" }).returning();
    const [taskT1] = await db.insert(tasks).values({
      cwcId: "task-t1", name: "Translation", slug: "translation", areaCwcId: "area-a",
    }).returning();
    const [taskT2] = await db.insert(tasks).values({
      cwcId: "task-t2", name: "Detection", slug: "detection", areaCwcId: "area-b",
    }).returning();

    // 논문 4편 심기 (연도: 2020, 2021, 2022, 2023)
    // divergence 동률 제거: world rank와 internal rank가 교차해 p2 괴리가 유일하게 1위
    // worldRanks: p1(100)→1, p2(80)→2, p3(10)→3, p4(5)→4
    // internalRanks: p1(2)→1, p3(1)→2, p2(0)→3.5(동), p4(0)→3.5(동)
    // divergence: p1=0, p2=|3.5-2|=1.5★, p3=|2-3|=1, p4=|3.5-4|=0.5
    // G-1: mapStatus를 명시한다 — 컬럼 기본값이 pending_entry(미입장)라서 생략하면 "지도에 없는 논문"이
    //   되고 areaCounts(활성 논문 전량 기준)가 0이 된다. 이 시드의 뜻은 "지도에 떠 있는 논문 4편".
    const [p1] = await db.insert(papers).values({
      title: "Paper 2020", publicationDate: "2020-06", citationCount: 100, fields: ["LLM"], mapStatus: "active",
    }).returning();
    const [p2] = await db.insert(papers).values({
      title: "Paper 2021", publicationDate: "2021-03", citationCount: 80, fields: ["LLM"], mapStatus: "active",
    }).returning();
    const [p3] = await db.insert(papers).values({
      title: "Paper 2022", publicationDate: "2022-09", citationCount: 10, fields: ["Vision"], mapStatus: "active",
    }).returning();
    const [p4] = await db.insert(papers).values({
      title: "Paper 2023", publicationDate: "2023-01", citationCount: 5, fields: ["Vision"], mapStatus: "active",
    }).returning();

    // primaryTask 매핑
    await db.insert(paperTasks).values([
      { paperId: p1.id, taskId: taskT1.id, isPrimary: true },
      { paperId: p2.id, taskId: taskT1.id, isPrimary: true },
      { paperId: p3.id, taskId: taskT2.id, isPrimary: true },
      { paperId: p4.id, taskId: taskT2.id, isPrimary: true },
    ]);

    // 앵커 묶음: 소속은 링크 + 벡터에서 읽을 때 계산 — Translation 축(p1·p2) · Detection 축(p3·p4). μ = (0.5, 0.5).
    for (const p of [p1, p2]) await seedPaperVector(db, p.id, axis(0, 2));
    for (const p of [p3, p4]) await seedPaperVector(db, p.id, axis(1, 2));
    const { anchorId: anchorT1 } = await seedTaskAnchor(db, { slug: "translation", paperIds: [] }); // 링크는 위 paperTasks
    const { anchorId: anchorT2 } = await seedTaskAnchor(db, { slug: "detection", paperIds: [] });

    // 서재 내 citations: p1=2회·p3=1회 피인용, p2·p4=0회
    // internalRanks: p1(2)→1, p3(1)→2, p2(0)→3.5(동), p4(0)→3.5(동)
    await db.insert(citations).values([
      { citingId: p2.id, citedId: p1.id, tier: "load", grade: 2, origin: "local", status: "auto", signals: {} },
      { citingId: p3.id, citedId: p1.id, tier: "nominal", grade: 0, origin: "local", status: "auto", signals: {} },
      { citingId: p4.id, citedId: p3.id, tier: "nominal", grade: 0, origin: "local", status: "auto", signals: {} },
      // pending(3층 퍼지 회색지대) 1건 — pendingCitations 집계 검증용
      { citingId: p4.id, citedId: p1.id, tier: "nominal", grade: 0, origin: "local", status: "pending", signals: {} },
    ]);

    // paperReception (intent)
    await db.insert(paperReception).values([
      { paperId: p1.id, source: "s2_context", text: "uses method X", intent: "methodology" },
      { paperId: p1.id, source: "s2_context", text: "result comparison", intent: "result" },
      { paperId: p2.id, source: "s2_context", text: "novel method", intent: "methodology" },
    ]);

    // paperReferences — citedYear로 generationDepth 계산
    // p1 references: citedYear 2015, 2016 → median 2015.5, depth = 2020 - 2015.5 = 4.5
    // p2 references: citedYear 2018, 2020 → median 2019, depth = 2021 - 2019 = 2
    // p3 references: (코퍼스 밖 스텁) citedArxivId가 있고 citedS2Id 없음
    await db.insert(paperReferences).values([
      { paperId: p1.id, citedYear: 2015, citedTitle: "Ref A" },
      { paperId: p1.id, citedYear: 2016, citedTitle: "Ref B" },
      { paperId: p2.id, citedYear: 2018, citedTitle: "Ref C" },
      { paperId: p2.id, citedYear: 2020, citedTitle: "Ref D" },
      // 코퍼스 밖 참조 (citedS2Id 없음, citedArxivId 있음) — stubTop 대상
      { paperId: p1.id, citedArxivId: "1706.03762", citedTitle: "Attention Is All You Need", citedYear: 2017 },
      { paperId: p2.id, citedArxivId: "1706.03762", citedTitle: "Attention Is All You Need", citedYear: 2017 },
      { paperId: p3.id, citedArxivId: "1706.03762", citedTitle: "Attention Is All You Need", citedYear: 2017 },
    ]);

    return { db, p1, p2, p3, p4, areaA, areaB, taskT1, taskT2, anchorT1, anchorT2 };
  }

  it("yearHistogram — 연도별 카운트", async () => {
    const { db } = await seedDb();
    const stats = await computeMapStats(db);
    expect(stats.yearHistogram.get(2020)).toBe(1);
    expect(stats.yearHistogram.get(2021)).toBe(1);
    expect(stats.yearHistogram.get(2022)).toBe(1);
  });

  it("areaCounts — 1순위 앵커(anchorId)별 활성 논문 수(앵커 묶음 §3 · R17)", async () => {
    const { db, anchorT1, anchorT2 } = await seedDb();
    const stats = await computeMapStats(db);
    // Translation 앵커: p1·p2 = 2편, Detection 앵커: p3·p4 = 2편 — 잔여 0
    expect(stats.areaCounts.get(anchorT1)).toBe(2);
    expect(stats.areaCounts.get(anchorT2)).toBe(2);
    expect(stats.areaCounts.get(RESIDUAL_ANCHOR.key)).toBeUndefined();
    // 구 CWC area명("NLP")으로는 집계되지 않는다
    expect(stats.areaCounts.get("NLP")).toBeUndefined();
  });

  it("divergenceTop — 서재 vs 세계 인용 순위 괴리 상위 + 방향 필드", async () => {
    const { db, p2 } = await seedDb();
    const stats = await computeMapStats(db);
    // 4논문 시드(동률 제거 설계):
    //   world  ranks: p1(100)→1, p2(80)→2, p3(10)→3, p4(5)→4
    //   internal ranks: p1(2)→1, p3(1)→2, p2(0)→3.5(동), p4(0)→3.5(동)
    //   signed = worldRank − internalRank:
    //     p1: 1−1=0, p2: 2−3.5=−1.5★(세계>서재 → direction "world"), p3: 3−2=1, p4: 4−3.5=0.5
    //   divergence(절댓값): p2=1.5★, p3=1, p4=0.5, p1=0
    // → p2가 유일하게 최대 괴리(1.5)를 가짐
    expect(Array.isArray(stats.divergenceTop)).toBe(true);
    expect(stats.divergenceTop.length).toBeGreaterThan(0);
    expect(stats.divergenceTop[0].paperId).toBe(p2.id);
    // signed 부호: p2는 세계 순위(2)가 내부 순위(3.5)보다 높으므로 signed<0 → direction "world"
    expect(stats.divergenceTop[0].signed).toBeCloseTo(-1.5, 5);
    expect(stats.divergenceTop[0].direction).toBe("world");
    // p3: signed = 3−2 = 1 > 0 → direction "library"
    const p3Entry = stats.divergenceTop.find((e) => e.title === "Paper 2022");
    expect(p3Entry).toBeDefined();
    expect(p3Entry!.signed).toBeCloseTo(1, 5);
    expect(p3Entry!.direction).toBe("library");
    // divergence 필드는 절댓값(정렬 기준)
    expect(stats.divergenceTop[0].divergence).toBeCloseTo(1.5, 5);
  });

  it("intentProfile — 논문별 methodology 비율", async () => {
    const { db, p1, p2 } = await seedDb();
    const stats = await computeMapStats(db);
    // p1: methodology 1 / total 2 = 0.5
    const p1Intent = stats.intentProfile.get(p1.id);
    expect(p1Intent).toBeCloseTo(0.5, 5);
    // p2: methodology 1 / total 1 = 1.0
    const p2Intent = stats.intentProfile.get(p2.id);
    expect(p2Intent).toBeCloseTo(1.0, 5);
  });

  it("generationDepth — 발행연도 - median(citedYear)", async () => {
    const { db, p1, p2 } = await seedDb();
    const stats = await computeMapStats(db);
    // p1: year 2020, citedYears [2015, 2016, 2017(stub)], median = 2016 → depth 4
    const p1Depth = stats.generationDepth.get(p1.id);
    expect(p1Depth).toBeCloseTo(4.0, 5);
    // p2: year 2021, citedYears [2018, 2020, 2017(stub)] sorted=[2017,2018,2020], median = 2018 → depth 3
    const p2Depth = stats.generationDepth.get(p2.id);
    expect(p2Depth).toBeCloseTo(3.0, 5);
  });

  it("stubTop — 코퍼스 밖 참조 상위 (citedTitle + 건수)", async () => {
    const { db } = await seedDb();
    const stats = await computeMapStats(db);
    // "Attention Is All You Need" — 3편이 인용(p1, p2, p3)
    expect(Array.isArray(stats.stubTop)).toBe(true);
    expect(stats.stubTop.length).toBeGreaterThan(0);
    const top = stats.stubTop[0];
    expect(top.citedTitle).toBe("Attention Is All You Need");
    expect(top.citers).toBe(3);
  });

  it("pendingCitations — 인박스 인용 확인 대기와 같은 술어(pending 중 사람 차례 — 인박스 스펙 §7)", async () => {
    const { db } = await seedDb();
    // 시드에 pending 1건(p4→p1) — LLM이 아직 안 봤으니 기계 차례(인용 검증 잡 기본 켜짐) → 0
    expect((await computeMapStats(db)).pendingCitations).toBe(0);
    // LLM이 못 정함 → 사람 차례
    await db.update(citations).set({ signals: { identityLlm: { verdict: "unsure", reason: "r" } } }).where(eq(citations.status, "pending"));
    const stats = await computeMapStats(db);
    expect(stats.pendingCitations).toBe(1);
    expect(stats.pendingCitations).toBe((await loadInboxCounts(db)).citation);
  });
});
