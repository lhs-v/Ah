import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, edges, wikiPages, wikiLinks, paperReception, citations } from "@/db/schema";
import { loadGraph2, CONCEPT_MIN_PAPERS } from "@/graph/query2";

async function paperPage(db: Awaited<ReturnType<typeof createTestDb>>, paperId: string, slug: string, links: string[]) {
  await db.insert(wikiPages).values({ slug, type: "paper", title: slug, content: "x", paperId, history: [] });
  if (links.length) await db.insert(wikiLinks).values(links.map((toSlug) => ({ fromSlug: slug, toSlug })));
}

describe("loadGraph2", () => {
  it("논문 노드에 레인·시간값·이정표·org가 실린다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({
      title: "GPT-3", publicationDate: "2020-05", fields: ["LLM"], org: "OpenAI", isMilestone: true,
    });
    const g = await loadGraph2(db);
    const n = g.nodes[0];
    expect(n.kind).toBe("paper");
    expect(n.lane).toBe("NLP·LLM");
    expect(n.t).toBeCloseTo(2020 + 4.5 / 12, 3); // 5월 → 연+월 스케일
    expect(n.isMilestone).toBe(true);
    expect(n.org).toBe("OpenAI");
  });

  it("서로 다른 논문 3편+가 링크한 개념만 노드로 승격되고 uses-concept 링크가 생긴다", async () => {
    const db = await createTestDb();
    const rows = [];
    for (let i = 0; i < 4; i++) {
      const [p] = await db.insert(papers).values({ title: `P${i}`, fields: ["LLM"], publicationDate: "2020-01" }).returning();
      rows.push(p);
    }
    await paperPage(db, rows[0].id, "paper-p0", ["transformer", "rare"]);
    await paperPage(db, rows[1].id, "paper-p1", ["transformer"]);
    await paperPage(db, rows[2].id, "paper-p2", ["transformer"]);
    await paperPage(db, rows[3].id, "paper-p3", ["rare"]);
    const g = await loadGraph2(db);
    const concepts = g.nodes.filter((n) => n.kind === "concept");
    expect(concepts).toHaveLength(1); // transformer(3편)만 — rare(2편)는 탈락
    expect(concepts[0].id).toBe("concept:transformer");
    expect(concepts[0].lane).toBe("NLP·LLM"); // 다수결
    const uses = g.links.filter((l) => l.type === "concept");
    expect(uses).toHaveLength(3);
    expect(uses.every((l) => l.target === "concept:transformer")).toBe(true);
  });

  it("fields 없는 논문의 레인은 개념 다수결로 추정된다 (기타 블랙홀 방지)", async () => {
    const db = await createTestDb();
    for (let i = 0; i < 3; i++) {
      const [p] = await db.insert(papers).values({ title: `L${i}`, fields: ["LLM"], publicationDate: "2020-01" }).returning();
      await paperPage(db, p.id, `paper-l${i}`, ["rlhf"]);
    }
    const [upload] = await db.insert(papers).values({ title: "Uploaded", publicationDate: "2021-01" }).returning();
    await paperPage(db, upload.id, "paper-up", ["rlhf"]);
    const g = await loadGraph2(db);
    const up = g.nodes.find((n) => n.id === upload.id)!;
    expect(up.lane).toBe("NLP·LLM"); // rlhf 개념(NLP·LLM)의 레인을 상속
  });

  it("cites 링크는 신논문이 source가 되도록 방향을 도출하고, 동월이면 undirected", async () => {
    const db = await createTestDb();
    const [old] = await db.insert(papers).values({ title: "Old", publicationDate: "2017-06", fields: ["LLM"] }).returning();
    const [neu] = await db.insert(papers).values({ title: "New", publicationDate: "2020-05", fields: ["LLM"] }).returning();
    const [same] = await db.insert(papers).values({ title: "Same", publicationDate: "2017-06", fields: ["LLM"] }).returning();
    const pair1: [string, string] = old.id <= neu.id ? [old.id, neu.id] : [neu.id, old.id];
    const pair2: [string, string] = old.id <= same.id ? [old.id, same.id] : [same.id, old.id];
    await db.insert(edges).values([
      { srcId: pair1[0], dstId: pair1[1], type: "citation", weight: 3 },
      { srcId: pair2[0], dstId: pair2[1], type: "citation", weight: 1 },
    ]);
    const g = await loadGraph2(db);
    const cites = g.links.filter((l) => l.type === "cites");
    const directed = cites.find((l) => l.directed)!;
    expect(directed.source).toBe(neu.id); // 신 → 구
    expect(directed.target).toBe(old.id);
    expect(cites.find((l) => !l.directed)).toBeTruthy(); // 동월 → 무방향
  });

  it("reception·degree·신생 판정용 createdAtMs가 실린다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P", fields: ["LLM"], publicationDate: "2020-01" }).returning();
    await db.insert(paperReception).values({ paperId: p.id, source: "s2_context", text: "c" });
    const g = await loadGraph2(db);
    expect(g.nodes[0].reception).toBe(1);
    expect(g.nodes[0].createdAtMs).toBeGreaterThan(0);
  });

  it("무날짜 논문이 낀 cites는 undirected로 남는다", async () => {
    const db = await createTestDb();
    const [dated] = await db.insert(papers).values({ title: "D", publicationDate: "2020-01", fields: ["LLM"] }).returning();
    const [undated] = await db.insert(papers).values({ title: "U", fields: ["LLM"] }).returning();
    const pair: [string, string] = dated.id <= undated.id ? [dated.id, undated.id] : [undated.id, dated.id];
    await db.insert(edges).values({ srcId: pair[0], dstId: pair[1], type: "citation", weight: 1 });
    const g = await loadGraph2(db);
    expect(g.links.find((l) => l.type === "cites")!.directed).toBe(false);
  });

  it("cites 링크에 tier·grade가 실린다 (citations 조인)", async () => {
    const db = await createTestDb();
    const [neu] = await db.insert(papers).values({ title: "New", publicationDate: "2020-06", fields: ["LLM"] }).returning();
    const [old] = await db.insert(papers).values({ title: "Old", publicationDate: "2017-06", fields: ["LLM"] }).returning();
    const A = neu.id; const B = old.id;
    const pair: [string, string] = A <= B ? [A, B] : [B, A];
    await db.insert(citations).values({ citingId: A, citedId: B, tier: "load", grade: 2, origin: "local", status: "auto", signals: {} });
    await db.insert(edges).values({ srcId: pair[0], dstId: pair[1], type: "citation", weight: 2 });
    const g = await loadGraph2(db);
    const link = g.links.find((l) => l.type === "cites")!;
    expect(link).toMatchObject({ tier: "load", grade: 2, directed: true, source: A, target: B });
  });

  it("citations 행이 없는 citation 엣지는 tier:'nominal', grade:0으로 폴백한다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A", publicationDate: "2019-01", fields: ["LLM"] }).returning();
    const [b] = await db.insert(papers).values({ title: "B", publicationDate: "2021-01", fields: ["LLM"] }).returning();
    const pair: [string, string] = a.id <= b.id ? [a.id, b.id] : [b.id, a.id];
    await db.insert(edges).values({ srcId: pair[0], dstId: pair[1], type: "citation", weight: 1 });
    // citations 행 없음 — 레거시/이관 전 상태
    const g = await loadGraph2(db);
    const link = g.links.find((l) => l.type === "cites")!;
    expect(link.tier).toBe("nominal");
    expect(link.grade).toBe(0);
  });

  it("무필드 논문 레인 = semantic 이웃 top-5 다수결 (기타 블랙홀 해소)", async () => {
    const db = await createTestDb();
    // 레인 확정 이웃 3편: NLP·LLM 2편(weight 70·50), Vision 1편(weight 80)
    const [nlp1] = await db.insert(papers).values({ title: "NLP1", fields: ["LLM"], publicationDate: "2020-01" }).returning();
    const [nlp2] = await db.insert(papers).values({ title: "NLP2", fields: ["LLM"], publicationDate: "2020-01" }).returning();
    const [vis1] = await db.insert(papers).values({ title: "Vis1", fields: ["Vision"], publicationDate: "2020-01" }).returning();
    // 무필드 논문 X — semantic 이웃 다수결로 NLP·LLM 획득
    const [x] = await db.insert(papers).values({ title: "X", publicationDate: "2021-01" }).returning();
    const mkPair = (a: string, b: string): [string, string] => a <= b ? [a, b] : [b, a];
    const [p1, q1] = mkPair(x.id, nlp1.id);
    const [p2, q2] = mkPair(x.id, nlp2.id);
    const [p3, q3] = mkPair(x.id, vis1.id);
    await db.insert(edges).values([
      { srcId: p1, dstId: q1, type: "semantic", weight: 70 },
      { srcId: p2, dstId: q2, type: "semantic", weight: 50 },
      { srcId: p3, dstId: q3, type: "semantic", weight: 80 },
    ]);
    const g = await loadGraph2(db);
    const xNode = g.nodes.find((n) => n.id === x.id)!;
    // NLP·LLM 이웃 2편(최빈) vs Vision 1편 → NLP·LLM 승리(빈도 우선)
    expect(xNode.lane).toBe("NLP·LLM");
  });

  it("무필드 논문 레인 동률 시 weight 합 큰 쪽 선택", async () => {
    const db = await createTestDb();
    // NLP·LLM 1편(weight 60), Vision 1편(weight 90) → 동률이므로 weight 합 큰 Vision 승리
    const [nlp1] = await db.insert(papers).values({ title: "NLP1", fields: ["LLM"], publicationDate: "2020-01" }).returning();
    const [vis1] = await db.insert(papers).values({ title: "Vis1", fields: ["Vision"], publicationDate: "2020-01" }).returning();
    const [x] = await db.insert(papers).values({ title: "X", publicationDate: "2021-01" }).returning();
    const mkPair = (a: string, b: string): [string, string] => a <= b ? [a, b] : [b, a];
    const [p1, q1] = mkPair(x.id, nlp1.id);
    const [p2, q2] = mkPair(x.id, vis1.id);
    await db.insert(edges).values([
      { srcId: p1, dstId: q1, type: "semantic", weight: 60 },
      { srcId: p2, dstId: q2, type: "semantic", weight: 90 },
    ]);
    const g = await loadGraph2(db);
    const xNode = g.nodes.find((n) => n.id === x.id)!;
    expect(xNode.lane).toBe("Vision");
  });

  it("semantic 이웃이 없으면 기존 폴백(개념 다수결→null→OTHER_LANE) 유지", async () => {
    const db = await createTestDb();
    // 무필드·무이웃 논문 → OTHER_LANE
    const [x] = await db.insert(papers).values({ title: "Orphan", publicationDate: "2021-01" }).returning();
    const g = await loadGraph2(db);
    const xNode = g.nodes.find((n) => n.id === x.id)!;
    expect(xNode.lane).toBe("기타");
  });

  it("semantic·wiki 엣지는 타입 그대로 무방향 통과한다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A", publicationDate: "2020-01", fields: ["LLM"] }).returning();
    const [b] = await db.insert(papers).values({ title: "B", publicationDate: "2021-01", fields: ["LLM"] }).returning();
    const pair: [string, string] = a.id <= b.id ? [a.id, b.id] : [b.id, a.id];
    await db.insert(edges).values([
      { srcId: pair[0], dstId: pair[1], type: "semantic", weight: 80 },
      { srcId: pair[0], dstId: pair[1], type: "wiki", weight: 2 },
    ]);
    const g = await loadGraph2(db);
    const types = g.links.map((l) => l.type).sort();
    expect(types).toEqual(["semantic", "wiki"]);
    expect(g.links.every((l) => !l.directed)).toBe(true);
  });
});
