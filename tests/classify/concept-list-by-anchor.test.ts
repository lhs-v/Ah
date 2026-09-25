/**
 * conceptListByAnchor(/concepts 목록 재설계) — 개념을 링크 논문의 1순위 앵커 최빈값으로 절에 배정한다.
 * 픽스처는 tests/helpers/anchors(축 단위 벡터 → 소속이 손계산으로 확정). 앵커 A(position 0)·B(position 1).
 *   논문: a1·a2·a3 → A(축 0) · b1·b2 → B(축 1) · r1·r2 → 벡터 없음 = 잔여(R3).
 *   개념: Alpha(a1·a2·b1 → A 2:1) · Tie(a3·b2 → 1:1 동률 → position 작은 A) · Solo(b1 → B, 1편) · Resid(r1·r2 → 잔여).
 *   공통: 벡터 보유 논문 11편(위 5 + 링크 없는 채움 f1~f3·g1~g3) × GENERIC_SHARE 0.3 = 3.3 — Gen(a1·a2·a3·b2 = 4편)은
 *   최빈 앵커가 A여도 맨 앞 공통 절에 선다. Alpha(3)는 문턱 아래라 A 절에 남는다.
 *   Pair(a1·a2)는 Alpha와 논문을 공유한다 — 절 편수는 합(3+2+2=7)이 아니라 합집합(a1·a2·a3·b1·b2 = 5)이다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { conceptListByAnchor } from "@/classify/lens-queries";
import { loadPaperAnchors } from "@/anchors/load";
import { methods, paperMethods, papers, paperTasks, tasks } from "@/db/schema";
import { RESIDUAL_ANCHOR, hueForPosition } from "@/anchors/palette";
import { GENERIC_SHARE } from "@/anchors/vocab";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";

async function seed(db: TestDb, opts: { anchors: boolean }) {
  const p: Record<string, string> = {};
  const dates: Record<string, string | null> = {
    a1: "2019-03-01", a2: "2021-06-01", a3: "2023-01-01", b1: "2020", b2: "2025-02-02", r1: "2018", r2: "2024-07-07",
    f1: null, f2: null, f3: null, g1: null, g2: null, g3: null, // 채움 — 벡터만 있고 개념 링크 없음(공통 문턱의 분모)
  };
  for (const [k, d] of Object.entries(dates)) {
    const [row] = await db.insert(papers).values({ title: `Paper ${k}`, publicationDate: d }).returning();
    p[k] = row.id;
  }
  if (opts.anchors) {
    const [ta, tb] = await db.insert(tasks).values([
      { cwcId: "t-a", name: "Task A", slug: "task-a" }, { cwcId: "t-b", name: "Task B", slug: "task-b" },
    ]).returning();
    for (const k of ["a1", "a2", "a3", "f1", "f2", "f3"]) {
      await seedPaperVector(db, p[k], axis(0, 2));
      await db.insert(paperTasks).values({ paperId: p[k], taskId: ta.id, isPrimary: true });
    }
    for (const k of ["b1", "b2", "g1", "g2", "g3"]) {
      await seedPaperVector(db, p[k], axis(1, 2));
      await db.insert(paperTasks).values({ paperId: p[k], taskId: tb.id, isPrimary: true });
    }
  }
  const [alpha, tie, solo, resid, gone, gen, pair] = await db.insert(methods).values([
    { slug: "alpha", name: "Alpha" }, { slug: "tie", name: "Tie" }, { slug: "solo", name: "Solo" },
    { slug: "resid", name: "Resid" }, { slug: "gone", name: "Gone" }, { slug: "gen", name: "Gen" },
    { slug: "pair", name: "Pair" },
  ]).returning();
  const link = async (m: { id: string }, keys: string[]) => {
    for (const k of keys) await db.insert(paperMethods).values({ paperId: p[k], methodId: m.id });
  };
  await link(alpha, ["a1", "a2", "b1"]);
  await link(tie, ["a3", "b2"]);
  await link(solo, ["b1"]);
  await link(resid, ["r1", "r2"]);
  await link(gone, ["a1", "a2"]);
  await link(gen, ["a1", "a2", "a3", "b2"]);
  await link(pair, ["a1", "a2"]);
  await db.update(methods).set({ status: "merged" }).where(eq(methods.id, gone.id)); // 비활성 — 목록 밖
  const A = opts.anchors ? await seedTaskAnchor(db, { slug: "task-a", paperIds: [] }) : null;
  const B = opts.anchors ? await seedTaskAnchor(db, { slug: "task-b", paperIds: [] }) : null;
  return { p, A, B };
}

describe("conceptListByAnchor", () => {
  it("절 = 공통(맨 앞) → 앵커 position 순 → 잔여 꼬리 · 개념은 최빈 앵커(동률은 position 작은 쪽) · 절 안 편수 desc → 이름", async () => {
    const db = await createTestDb();
    const { A, B } = await seed(db, { anchors: true });
    const out = await conceptListByAnchor(db);
    expect(out.anchors.map((a) => [a.id, a.name, a.hue])).toEqual([
      [A!.anchorId, "Task A", hueForPosition(0)], [B!.anchorId, "Task B", hueForPosition(1)],
    ]);
    expect(GENERIC_SHARE * 11).toBeCloseTo(3.3); // 픽스처 전제 — 문턱이 바뀌면 이 파일의 숫자도 다시 잰다
    expect(out.sections.map((s) => [s.key, s.anchorId, s.name, s.hue, s.concepts.map((c) => c.slug)])).toEqual([
      ["common", null, "공통 개념", RESIDUAL_ANCHOR.hue, ["gen"]],
      [A!.anchorId, A!.anchorId, "Task A", hueForPosition(0), ["alpha", "pair", "tie"]],
      [B!.anchorId, B!.anchorId, "Task B", hueForPosition(1), ["solo"]],
      [RESIDUAL_ANCHOR.key, null, RESIDUAL_ANCHOR.name, RESIDUAL_ANCHOR.hue, ["resid"]],
    ]);
  });

  it("행 재료 — paperCount · anchorShare(링크 논문 전체 대비, 나머지 = 잔여) · years · topPaper(최빈 앵커 안 최근)", async () => {
    const db = await createTestDb();
    const { p, A } = await seed(db, { anchors: true });
    const all = (await conceptListByAnchor(db)).sections.flatMap((s) => s.concepts);
    const by = (slug: string) => all.find((c) => c.slug === slug)!;
    expect(by("alpha")).toMatchObject({ name: "Alpha", paperCount: 3, anchorId: A!.anchorId, years: [2019, 2021] });
    expect(by("alpha").anchorShare.map((x) => Math.round(x * 100))).toEqual([67, 33]);
    expect(by("alpha").topPaper).toEqual({ id: p.a2, title: "Paper a2", year: 2021 }); // A 안에서 최근(b1 2020은 B)
    expect(by("tie")).toMatchObject({ anchorId: A!.anchorId, anchorShare: [0.5, 0.5], years: [2023, 2025] });
    expect(by("tie").topPaper).toEqual({ id: p.a3, title: "Paper a3", year: 2023 }); // b2(2025)가 더 최근이어도 최빈 앵커 A 안에서
    expect(by("solo")).toMatchObject({ paperCount: 1, anchorShare: [0, 1], years: [2020, 2020] });
    expect(by("resid")).toMatchObject({ anchorId: null, anchorShare: [0, 0], years: [2018, 2024] });
    expect(by("resid").topPaper).toEqual({ id: p.r2, title: "Paper r2", year: 2024 }); // 잔여면 전체에서 최근
    expect(all.map((c) => c.slug)).not.toContain("gone");
    // 공통: 최빈 앵커(A 3:1)는 그대로 담지만 절은 공통 · 대표 논문은 전체에서 최근(b2 2025)
    expect(by("gen")).toMatchObject({ common: true, anchorId: A!.anchorId, paperCount: 4, anchorShare: [0.75, 0.25] });
    expect(by("gen").topPaper).toEqual({ id: p.b2, title: "Paper b2", year: 2025 });
    expect(by("alpha").common).toBe(false);
  });

  it("절 집계(개념 수·편수 distinct·1편 개념 수)와 상단 요약(전체·2편 이상·공통·앵커 있음·잔여 — 셋의 합 = 전체)", async () => {
    const db = await createTestDb();
    await seed(db, { anchors: true });
    const out = await conceptListByAnchor(db);
    // 절 편수 = 링크 논문 합집합(distinct) — A 절은 Alpha 3 + Pair 2 + Tie 2 = 7이 아니라 5
    expect(out.sections.map((s) => [s.kind, s.conceptCount, s.paperCount, s.singleCount])).toEqual([
      ["common", 1, 4, 0], ["anchor", 3, 5, 0], ["anchor", 1, 1, 1], ["residual", 1, 2, 0],
    ]);
    expect(out.summary).toEqual({ total: 6, multi: 5, common: 1, anchored: 4, residual: 1, papers: 7 }); // papers = 링크 논문 distinct(a1·a2·a3·b1·b2·r1·r2)
  });

  it("view를 넘기면 그 뷰를 쓴다(요청당 로더 1회) — 같은 결과", async () => {
    const db = await createTestDb();
    await seed(db, { anchors: true });
    const view = await loadPaperAnchors(db);
    expect(await conceptListByAnchor(db, view)).toEqual(await conceptListByAnchor(db));
  });

  it("앵커 0·벡터 0이면 잔여 절 하나(분모 0 → 공통 없음) · anchorShare는 빈 배열 · 개념 0이면 절도 0", async () => {
    const db = await createTestDb();
    await seed(db, { anchors: false });
    const out = await conceptListByAnchor(db);
    expect(out.anchors).toEqual([]);
    expect(out.sections.map((s) => s.key)).toEqual([RESIDUAL_ANCHOR.key]);
    expect(out.sections[0].concepts.map((c) => [c.slug, c.anchorId, c.anchorShare])).toEqual([
      ["gen", null, []], ["alpha", null, []], ["pair", null, []], ["resid", null, []], ["tie", null, []], ["solo", null, []],
    ]);
    expect(out.summary).toEqual({ total: 6, multi: 5, common: 0, anchored: 0, residual: 6, papers: 7 });

    const empty = await conceptListByAnchor(await createTestDb());
    expect(empty.sections).toEqual([]);
    expect(empty.summary).toEqual({ total: 0, multi: 0, common: 0, anchored: 0, residual: 0, papers: 0 });
  });
});
