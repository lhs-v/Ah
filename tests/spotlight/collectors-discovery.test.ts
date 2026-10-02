/**
 * 수집기 — 서재 안 발견 4종(홈 스포트라이트 스펙 §3 discovery 4행). 발견은 "지금 서재가 이렇다"는 계산이라
 * 사실이 같으면 키가 같아야 한다(다시 돌아도 같은 카드). 재료는 기존 정의 재사용: citationGaps · 서재 내부 피인용 ·
 * institutionMovements · 앵커 소속(loadPaperAnchors)·분포(entityAnchorShare).
 * 발견 갈래는 감쇠·만료가 없어 카드를 닫는 것은 "수집기가 더 내지 않음"뿐이다 — 조건이 풀린 대상(서재에 들어온 바깥
 * 논문·연 허브)은 내지 않아야 한다(R4·R27).
 */
import { describe, it, expect, vi } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";
import {
  authors, citations, institutionAliases, institutions, methods, paperAuthors, paperEvents, paperMethods, paperReferences, papers,
} from "@/db/schema";
import { buildCollectCtx, internalCites } from "@/spotlight/collectors/ctx";
import { WORLD_COLLECTORS } from "@/spotlight/collectors/world";
import { internalCitationCounts } from "@/insights/next-read";
import {
  ANCHOR_BRIDGE_MAX_GAP, ANCHOR_BRIDGE_MIN_PAPERS, AUTHOR_MOVE_MIN_PAPERS, DISCOVERY_COLLECTORS, DISCOVERY_TOP,
  GAP_MIN_CITERS, UNOPENED_HUB_MIN_CITED,
} from "@/spotlight/collectors/discovery";
import { bumpVisit } from "@/spotlight/store";
import { KIND_META, type KindId } from "@/spotlight/kinds";
import type { CardDraft } from "@/spotlight/types";

// 서재 내 피인용 집계의 호출 수를 세려고 감싼다(동작은 실제 구현 그대로).
vi.mock("@/insights/next-read", async (importOriginal) => {
  const m = await importOriginal<typeof import("@/insights/next-read")>();
  return { ...m, internalCitationCounts: vi.fn(m.internalCitationCounts) };
});

const NOW = new Date();

async function collect(db: TestDb): Promise<CardDraft[]> {
  const ctx = await buildCollectCtx(db, NOW);
  const out: CardDraft[] = [];
  for (const c of DISCOVERY_COLLECTORS) out.push(...(await c.collect(ctx)));
  return out;
}
const only = (ds: CardDraft[], kind: KindId) => ds.filter((d) => d.kind === kind);
async function paper(db: TestDb, title: string, over: Partial<typeof papers.$inferInsert> = {}) {
  const [p] = await db.insert(papers).values({ title, ...over }).returning();
  return p;
}

describe("문턱 상수(R15 — 스펙에 없는 값이라 이름 붙은 상수)", () => {
  it("값 그대로 · 수집기는 발견 갈래 4종을 한 번씩", () => {
    expect({ DISCOVERY_TOP, GAP_MIN_CITERS, UNOPENED_HUB_MIN_CITED, AUTHOR_MOVE_MIN_PAPERS, ANCHOR_BRIDGE_MAX_GAP, ANCHOR_BRIDGE_MIN_PAPERS })
      .toEqual({ DISCOVERY_TOP: 10, GAP_MIN_CITERS: 2, UNOPENED_HUB_MIN_CITED: 2, AUTHOR_MOVE_MIN_PAPERS: 2, ANCHOR_BRIDGE_MAX_GAP: 0.15, ANCHOR_BRIDGE_MIN_PAPERS: 4 });
    const kinds = DISCOVERY_COLLECTORS.flatMap((c) => c.kinds);
    expect([...kinds].sort()).toEqual(["anchor_bridge", "author_move", "gap", "unopened_hub"]);
    for (const k of kinds) expect(KIND_META[k].family).toBe("discovery");
  });
});

describe("gap — 서재가 많이 인용하는데 없는 논문", () => {
  it("인용한 서재 논문 2편 이상만 · 서재에 있는 논문은 빠진다 · 대상은 external(id 없음) · 키 = gap:<S2 id>", async () => {
    const db = await createTestDb();
    const a = await paper(db, "A", { s2Id: "s2-a" });
    const b = await paper(db, "B", { s2Id: "s2-b" });
    await db.insert(paperReferences).values([
      { paperId: a.id, citedS2Id: "ext-1", citedTitle: "Outside Classic" },
      { paperId: b.id, citedS2Id: "ext-1", citedTitle: "Outside Classic" },
      { paperId: a.id, citedS2Id: "ext-2", citedTitle: "Cited Once" },
      { paperId: a.id, citedS2Id: "s2-b", citedTitle: "B" }, // 서재 보유 — gap 아님
      { paperId: b.id, citedArxivId: "2401.00001", citedTitle: "Arxiv Only" },
      { paperId: a.id, citedArxivId: "2401.00001", citedTitle: "Arxiv Only" },
    ]);
    const ds = only(await collect(db), "gap");
    expect(ds.map((d) => d.key).sort()).toEqual(["gap:arxiv:2401.00001", "gap:ext-1"]);
    expect(ds.find((d) => d.key === "gap:ext-1")).toMatchObject({
      subjectKind: "external", subjectId: null, href: "/gaps", payload: { title: "Outside Classic", citedBy: 2 },
      magnitudeRaw: 2, actor: "system", subjectAlive: true, occurredAt: NOW, verify: 1,
    });
    expect(ds.find((d) => d.key === "gap:ext-1")!.paperIds).toEqual([a.id, b.id].sort());
  });

  it("바깥 논문이 서재에 들어오면 더 내지 않는다(감쇠가 없어 카드를 닫는 길은 이것뿐)", async () => {
    const db = await createTestDb();
    const a = await paper(db, "A");
    const b = await paper(db, "B");
    await db.insert(paperReferences).values([
      { paperId: a.id, citedS2Id: "ext-1", citedTitle: "E" },
      { paperId: b.id, citedS2Id: "ext-1", citedTitle: "E" },
    ]);
    expect(only(await collect(db), "gap")).toHaveLength(1);
    await paper(db, "E", { s2Id: "ext-1" });
    expect(only(await collect(db), "gap")).toEqual([]);
  });

  it("상위 DISCOVERY_TOP장 — 인용한 서재 논문 수 내림차순(동률은 바깥 피인용 → 키)", async () => {
    const db = await createTestDb();
    const citers = [await paper(db, "c1"), await paper(db, "c2"), await paper(db, "c3")];
    const refs: (typeof paperReferences.$inferInsert)[] = [];
    // ext-00 ~ ext-11: 12건 모두 2편이 인용 · ext-11만 3편 · ext-10은 바깥 피인용이 커서 동률 중 앞
    for (let i = 0; i < 12; i++) {
      const id = `ext-${String(i).padStart(2, "0")}`;
      const n = i === 11 ? 3 : 2;
      for (let k = 0; k < n; k++) refs.push({ paperId: citers[k].id, citedS2Id: id, citedTitle: id, citedCitationCount: i === 10 ? 999 : 1 });
    }
    await db.insert(paperReferences).values(refs);
    const keys = only(await collect(db), "gap").map((d) => d.key);
    expect(keys).toHaveLength(DISCOVERY_TOP);
    expect(keys.slice(0, 3)).toEqual(["gap:ext-11", "gap:ext-10", "gap:ext-00"]);
    expect(keys).not.toContain("gap:ext-09");
  });
});

describe("unopened_hub — 서재 내 피인용 상위 ∧ 방문 0회", () => {
  it("서재 2편 이상이 인용한 논문 · 한 번이라도 열었으면 빠진다", async () => {
    const db = await createTestDb();
    const hub = await paper(db, "Hub", { citationCount: 5000 });
    const opened = await paper(db, "Opened");
    const once = await paper(db, "Once");
    const c1 = await paper(db, "c1");
    const c2 = await paper(db, "c2");
    await db.insert(citations).values([
      { citingId: c1.id, citedId: hub.id, origin: "local", status: "auto" },
      { citingId: c2.id, citedId: hub.id, origin: "local", status: "auto" },
      { citingId: c1.id, citedId: opened.id, origin: "local", status: "auto" },
      { citingId: c2.id, citedId: opened.id, origin: "local", status: "auto" },
      { citingId: c1.id, citedId: once.id, origin: "local", status: "auto" },
    ]);
    await bumpVisit(db, "paper", opened.id, NOW);
    const ds = only(await collect(db), "unopened_hub");
    expect(ds).toEqual([expect.objectContaining({
      key: `unopened_hub:${hub.id}`, subjectKind: "paper", subjectId: hub.id, href: `/papers/${hub.id}`,
      payload: { title: "Hub", citedInLibrary: 2, citations: 5000 }, magnitudeRaw: 2, actor: "system", paperIds: [hub.id],
      occurredAt: NOW, subjectAlive: true,
    })]);
  });

  it("상위 DISCOVERY_TOP장 — 서재 내 피인용 내림차순", async () => {
    const db = await createTestDb();
    const citers = [await paper(db, "c1"), await paper(db, "c2"), await paper(db, "c3")];
    const hubs = [];
    for (let i = 0; i < 12; i++) hubs.push(await paper(db, `h${i}`));
    const rows: (typeof citations.$inferInsert)[] = [];
    hubs.forEach((h, i) => {
      const n = i === 0 ? 3 : 2;
      for (let k = 0; k < n; k++) rows.push({ citingId: citers[k].id, citedId: h.id, origin: "local", status: "auto" });
    });
    await db.insert(citations).values(rows);
    const ds = only(await collect(db), "unopened_hub");
    expect(ds).toHaveLength(DISCOVERY_TOP);
    expect(ds[0].subjectId).toBe(hubs[0].id);
  });
});

describe("author_move — 기관을 옮긴 저자(서재 2편 이상)", () => {
  it("가장 최근 이동 하나 · 키에 이동 사실(전·후 기관)이 든다 · 서재 1편 저자는 빠진다", async () => {
    const db = await createTestDb();
    const [alpha] = await db.insert(institutions).values({ slug: "alpha-lab", name: "Alpha Lab" }).returning();
    const [beta] = await db.insert(institutions).values({ slug: "beta-univ", name: "Beta Univ" }).returning();
    const [gamma] = await db.insert(institutions).values({ slug: "gamma-inst", name: "Gamma Inst" }).returning();
    await db.insert(institutionAliases).values([
      { raw: "Alpha Lab", institutionId: alpha.id, source: "rule", layer: "author_affiliation" },
      { raw: "Beta Univ", institutionId: beta.id, source: "rule", layer: "author_affiliation" },
      { raw: "Gamma Inst", institutionId: gamma.id, source: "rule", layer: "author_affiliation" },
    ]);
    const p0 = await paper(db, "p0", { publicationDate: "2018-01-01" });
    const p1 = await paper(db, "p1", { publicationDate: "2020-01-01" });
    const p2 = await paper(db, "p2", { publicationDate: "2023-01-01" });
    const p3 = await paper(db, "p3", { publicationDate: "2021-01-01" });
    const [zed] = await db.insert(authors).values({ name: "Zed", slug: "zed" }).returning();
    const [solo] = await db.insert(authors).values({ name: "Solo", slug: "solo", currentAffiliation: "Beta Univ" }).returning();
    await db.insert(paperAuthors).values([
      // Zed: Gamma(2018) → Alpha(2020) → Beta(2023) — 가장 최근 이동은 Alpha → Beta
      { paperId: p0.id, authorId: zed.id, position: 0, affiliation: "Gamma Inst", affiliations: ["Gamma Inst"] },
      { paperId: p1.id, authorId: zed.id, position: 0, affiliation: "Alpha Lab", affiliations: ["Alpha Lab"] },
      { paperId: p2.id, authorId: zed.id, position: 0, affiliation: "Beta Univ", affiliations: ["Beta Univ"] },
      { paperId: p3.id, authorId: solo.id, position: 0, affiliation: "Alpha Lab", affiliations: ["Alpha Lab"] },
    ]);
    const ds = only(await collect(db), "author_move");
    expect(ds).toEqual([expect.objectContaining({
      key: `author_move:${zed.id}:${alpha.id}:${beta.id}`, subjectKind: "author", subjectId: zed.id, href: "/authors/zed",
      payload: { name: "Zed", fromInst: "Alpha Lab", toInst: "Beta Univ", papers: 3 }, magnitudeRaw: 3, actor: "system",
      occurredAt: NOW, paperIds: [p0.id, p1.id, p2.id].sort(),
    })]);
  });
});

describe("anchor_bridge — 두 앵커에 걸친 개념·논문(1·2위 차 ≤ 0.15)", () => {
  // 3차원 축 벡터: A* = 축0(alpha), B* = 축1(beta), C* = 축2(앵커 없음), X = (1,1,0). 서재 평균 (3,3,2)/7을 빼면
  // X의 alpha·beta 중심 코사인이 둘 다 ≈ 0.247(≥ 소속 문턱 0.2)로 같아 비중 0.5·0.5가 된다.
  async function seedBridge(db: TestDb) {
    const ps: Record<string, string> = {};
    for (const t of ["A1", "A2", "B1", "B2", "C1", "C2", "X"]) ps[t] = (await paper(db, t)).id;
    for (const t of ["A1", "A2"]) await seedPaperVector(db, ps[t], axis(0, 3));
    for (const t of ["B1", "B2"]) await seedPaperVector(db, ps[t], axis(1, 3));
    for (const t of ["C1", "C2"]) await seedPaperVector(db, ps[t], axis(2, 3));
    await seedPaperVector(db, ps.X, [1, 1, 0]);
    const alpha = await seedTaskAnchor(db, { slug: "alpha", name: "Alpha", paperIds: [ps.A1, ps.A2] });
    const beta = await seedTaskAnchor(db, { slug: "beta", name: "Beta", paperIds: [ps.B1, ps.B2] });
    return { ps, alpha: alpha.anchorId, beta: beta.anchorId };
  }

  it("개념: 앵커 있는 연결 논문 4편 이상 ∧ 반반 → 카드(papers = 연결 논문 수) · 3편짜리는 빠진다", async () => {
    const db = await createTestDb();
    const { ps, alpha, beta } = await seedBridge(db);
    const [bridge] = await db.insert(methods).values({ name: "Bridge", slug: "bridge" }).returning();
    const [small] = await db.insert(methods).values({ name: "Small", slug: "small" }).returning();
    await db.insert(paperMethods).values([
      ...["A1", "A2", "B1", "B2"].map((t) => ({ paperId: ps[t], methodId: bridge.id })),
      ...["A1", "B1", "C1"].map((t) => ({ paperId: ps[t], methodId: small.id })),
    ]);
    const ds = only(await collect(db), "anchor_bridge").filter((d) => d.subjectKind === "method");
    expect(ds).toEqual([expect.objectContaining({
      key: `anchor_bridge:${bridge.id}:${alpha}:${beta}`, subjectId: bridge.id, href: "/concepts/bridge", anchorKey: alpha,
      payload: { name: "Bridge", subject: "method", anchorA: "Alpha", anchorB: "Beta", shareA: 0.5, shareB: 0.5, papers: 4 },
      magnitudeRaw: 4, actor: "system", occurredAt: NOW,
    })]);
  });

  it("개념: 1·2위 차가 문턱을 넘으면(3:1) 빠진다", async () => {
    const db = await createTestDb();
    const { ps } = await seedBridge(db);
    const a3 = await paper(db, "A3");
    await seedPaperVector(db, a3.id, axis(0, 3)); // alpha 축 — X(동률 논문)를 넣지 않아 1순위가 흔들리지 않는다
    const [lean] = await db.insert(methods).values({ name: "Lean", slug: "lean" }).returning();
    await db.insert(paperMethods).values([ps.A1, ps.A2, a3.id, ps.B1].map((paperId) => ({ paperId, methodId: lean.id })));
    // alpha 3 : beta 1 = 0.75 : 0.25 — 차 0.5 > 0.15
    expect(only(await collect(db), "anchor_bridge").filter((d) => d.subjectKind === "method")).toEqual([]);
  });

  it("논문: 1·2순위가 둘 다 소속 문턱 이상이고 비중 차 ≤ 0.15 → 카드(papers = 서재 내 피인용) · 한쪽 앵커에만 붙은 논문은 빠진다", async () => {
    const db = await createTestDb();
    const { ps, alpha, beta } = await seedBridge(db);
    await db.insert(citations).values([
      { citingId: ps.A1, citedId: ps.X, origin: "local", status: "auto" },
      { citingId: ps.B1, citedId: ps.X, origin: "local", status: "auto" },
    ]);
    const ds = only(await collect(db), "anchor_bridge").filter((d) => d.subjectKind === "paper");
    expect(ds).toHaveLength(1);
    expect(ds[0]).toMatchObject({
      key: `anchor_bridge:${ps.X}:${alpha}:${beta}`, subjectId: ps.X, href: `/papers/${ps.X}`, anchorKey: alpha,
      payload: { name: "X", subject: "paper", anchorA: "Alpha", anchorB: "Beta", shareA: 0.5, shareB: 0.5, papers: 2 },
      magnitudeRaw: 1, paperIds: [ps.X],
    });
  });

  it("서재 내 피인용 집계는 한 회차(ctx)에 한 번만 질의한다 — paper_events·unopened_hub·anchor_bridge가 나눠 쓴다", async () => {
    const db = await createTestDb();
    const { ps } = await seedBridge(db);
    await db.insert(citations).values([
      { citingId: ps.A1, citedId: ps.X, origin: "local", status: "auto" },
      { citingId: ps.B1, citedId: ps.X, origin: "local", status: "auto" },
    ]);
    await db.insert(paperEvents).values({ paperId: ps.X, kind: "venue_change", title: "X — ICLR 2025 게재 확인" });
    const spy = vi.mocked(internalCitationCounts);
    spy.mockClear();
    const ctx = await buildCollectCtx(db, NOW);
    const ds: CardDraft[] = [];
    for (const c of [...WORLD_COLLECTORS, ...DISCOVERY_COLLECTORS]) ds.push(...(await c.collect(ctx)));
    // 세 수집기가 모두 그 집계를 실제로 쓰는 갈래를 탔다
    expect(ds.find((d) => d.kind === "venue_rank")?.payload).toMatchObject({ citedInLibrary: 2 });
    expect(ds.find((d) => d.kind === "unopened_hub")?.payload).toMatchObject({ citedInLibrary: 2 });
    expect(ds.find((d) => d.kind === "anchor_bridge" && d.subjectKind === "paper")?.payload).toMatchObject({ papers: 2 });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await internalCites(ctx)).toBe(await internalCites(ctx));
    expect(spy).toHaveBeenCalledTimes(1);
    await internalCites(await buildCollectCtx(db, NOW)); // 다음 회차는 새로 센다
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("앵커가 둘 미만이면 아무것도 없다", async () => {
    const db = await createTestDb();
    const a = await paper(db, "A");
    await seedPaperVector(db, a.id, axis(0, 2));
    await seedTaskAnchor(db, { slug: "solo", paperIds: [a.id] });
    expect(only(await collect(db), "anchor_bridge")).toEqual([]);
  });
});

describe("발견 갈래 키 — 사실이 같으면 같은 키", () => {
  it("같은 서재를 두 번 계산하면 초안이 occurredAt 말고는 같다", async () => {
    const db = await createTestDb();
    const a = await paper(db, "A", { s2Id: "s2-a" });
    const b = await paper(db, "B", { s2Id: "s2-b" });
    const c = await paper(db, "C");
    await db.insert(paperReferences).values([
      { paperId: a.id, citedS2Id: "ext-1", citedTitle: "E" },
      { paperId: b.id, citedS2Id: "ext-1", citedTitle: "E" },
    ]);
    await db.insert(citations).values([
      { citingId: a.id, citedId: c.id, origin: "local", status: "auto" },
      { citingId: b.id, citedId: c.id, origin: "local", status: "auto" },
    ]);
    const strip = (ds: CardDraft[]) => ds.map(({ occurredAt: _t, ...rest }) => rest).sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
    const first = strip(await collect(db));
    const second = strip(await collect(db));
    expect(second).toEqual(first);
    expect(first.map((d) => d.key).sort()).toEqual(["gap:ext-1", `unopened_hub:${c.id}`].sort());
  });
});
