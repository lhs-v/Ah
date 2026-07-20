import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, edges, wikiPages, wikiLinks, paperReception, citations, paperRepos, tasks, paperTasks, myAreas, taskAreaMap, authors, paperAuthors } from "@/db/schema";
import { loadGraph2, CONCEPT_MIN_PAPERS } from "@/graph/query2";
import { seedMyAreas } from "@/classify/my-areas";

async function paperPage(db: Awaited<ReturnType<typeof createTestDb>>, paperId: string, slug: string, links: string[]) {
  await db.insert(wikiPages).values({ slug, type: "paper", title: slug, content: "x", paperId, history: [] });
  if (links.length) await db.insert(wikiLinks).values(links.map((toSlug) => ({ fromSlug: slug, toSlug })));
}

describe("loadGraph2", () => {
  it("논문 노드에 내 Area·시간값·이정표·org가 실린다 (E-3 §1.10 lane 철거)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({
      title: "GPT-3", publicationDate: "2020-05", fields: ["LLM"], org: "OpenAI", isMilestone: true,
    });
    const g = await loadGraph2(db);
    const n = g.nodes[0];
    expect(n.kind).toBe("paper");
    // 태스크 매핑 없으면 misc(회색) 기본 — lane 필드는 제거됨
    expect(n.myAreaSlug).toBe("misc");
    expect(n.myAreaName).toBe("기타");
    expect(n.myAreaHue).toBe("#6b7280");
    expect((n as Record<string, unknown>).lane).toBeUndefined();
    expect(n.t).toBeCloseTo(2020 + 4.5 / 12, 3); // 5월 → 연+월 스케일
    expect(n.isMilestone).toBe(true);
    expect(n.org).toBe("OpenAI");
  });

  it("primary task가 taskAreaMap에 매핑되면 그 내 Area(slug·name·hue)가 실린다", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    const [area] = await db.select().from(myAreas).where(eq(myAreas.slug, "lm"));
    const [task] = await db.insert(tasks).values({ cwcId: "t-lm", name: "Language Modeling", slug: "language-modeling" }).returning();
    await db.insert(taskAreaMap).values({ taskId: task.id, myAreaId: area.id, source: "seed" });
    const [p] = await db.insert(papers).values({ title: "P", publicationDate: "2021-01", fields: ["LLM"] }).returning();
    await db.insert(paperTasks).values({ paperId: p.id, taskId: task.id, isPrimary: true });
    const g = await loadGraph2(db);
    const n = g.nodes.find((x) => x.id === p.id)!;
    expect(n.myAreaSlug).toBe("lm");
    expect(n.myAreaName).toBe("언어모델");
    expect(n.myAreaHue).toBe("#5b8cff");
  });

  it("primary task가 미매핑이면 misc 폴백 (인박스 수집 태스크)", async () => {
    const db = await createTestDb();
    await seedMyAreas(db);
    // taskAreaMap에 넣지 않은 태스크 — 미매핑
    const [task] = await db.insert(tasks).values({ cwcId: "t-x", name: "Weird Task", slug: "weird-task" }).returning();
    const [p] = await db.insert(papers).values({ title: "P", publicationDate: "2021-01" }).returning();
    await db.insert(paperTasks).values({ paperId: p.id, taskId: task.id, isPrimary: true });
    const g = await loadGraph2(db);
    const n = g.nodes.find((x) => x.id === p.id)!;
    expect(n.myAreaSlug).toBe("misc");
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
    expect(concepts[0].myAreaSlug).toBe("misc"); // 개념 노드는 misc 기본(§1.10 lane 철거)
    const uses = g.links.filter((l) => l.type === "concept");
    expect(uses).toHaveLength(3);
    expect(uses.every((l) => l.target === "concept:transformer")).toBe(true);
  });

  it("cites 링크는 citations의 방향쌍 그대로 — 인용자(신)→피인용(구), 07-18 단일 원천화", async () => {
    const db = await createTestDb();
    const [old] = await db.insert(papers).values({ title: "Old", publicationDate: "2017-06", fields: ["LLM"] }).returning();
    const [neu] = await db.insert(papers).values({ title: "New", publicationDate: "2020-05", fields: ["LLM"] }).returning();
    await db.insert(citations).values({ citingId: neu.id, citedId: old.id, tier: "load", grade: 3, origin: "local", status: "auto", signals: {} });
    const g = await loadGraph2(db);
    const cites = g.links.filter((l) => l.type === "cites");
    expect(cites).toHaveLength(1);
    expect(cites[0]).toMatchObject({ source: neu.id, target: old.id, directed: true, weight: 3 });
  });

  it("reception·degree·신생 판정용 createdAtMs가 실린다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P", fields: ["LLM"], publicationDate: "2020-01" }).returning();
    await db.insert(paperReception).values({ paperId: p.id, source: "s2_context", text: "c" });
    const g = await loadGraph2(db);
    expect(g.nodes[0].reception).toBe(1);
    expect(g.nodes[0].createdAtMs).toBeGreaterThan(0);
  });

  it("무날짜 논문이 껴도 방향은 citations 고유(월값 재판정 폐지 — build 시간 게이트가 원천 보장)", async () => {
    const db = await createTestDb();
    const [dated] = await db.insert(papers).values({ title: "D", publicationDate: "2020-01", fields: ["LLM"] }).returning();
    const [undated] = await db.insert(papers).values({ title: "U", fields: ["LLM"] }).returning();
    await db.insert(citations).values({ citingId: dated.id, citedId: undated.id, tier: "nominal", grade: 0, origin: "local", status: "auto", signals: {} });
    const g = await loadGraph2(db);
    const link = g.links.find((l) => l.type === "cites")!;
    expect(link.directed).toBe(true);
    expect(link.source).toBe(dated.id);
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

  it("잔존 citation 캐시 행은 무시된다 — citations 없으면 cites 링크 0(이중 링크 방지)", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A", publicationDate: "2019-01", fields: ["LLM"] }).returning();
    const [b] = await db.insert(papers).values({ title: "B", publicationDate: "2021-01", fields: ["LLM"] }).returning();
    const pair: [string, string] = a.id <= b.id ? [a.id, b.id] : [b.id, a.id];
    await db.insert(edges).values({ srcId: pair[0], dstId: pair[1], type: "citation", weight: 1 }); // 0024 정리 전 잔존 재현
    const g = await loadGraph2(db);
    expect(g.links.filter((l) => l.type === "cites")).toHaveLength(0);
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

  it("hasOfficialRepo는 상위 3뿐 아니라 전체 레포 기준으로 판정된다 (M-1 통일)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P", publicationDate: "2020-01", fields: ["LLM"] }).returning();
    // 비공식 레포 3개(상위 3에 들어감) + 공식 레포 1개(4번째, 상위 3 밖)
    await db.insert(paperRepos).values([
      { paperId: p.id, url: "https://github.com/a/r1", owner: "a", name: "r1", stars: 1000, isOfficial: false },
      { paperId: p.id, url: "https://github.com/a/r2", owner: "a", name: "r2", stars: 900, isOfficial: false },
      { paperId: p.id, url: "https://github.com/a/r3", owner: "a", name: "r3", stars: 800, isOfficial: false },
      { paperId: p.id, url: "https://github.com/a/official", owner: "a", name: "official", stars: 100, isOfficial: true },
    ]);
    const g = await loadGraph2(db);
    const n = g.nodes.find((n) => n.id === p.id)!;
    // 공식 레포가 상위 3 밖이어도 allRepos 기준이므로 true여야 한다
    expect(n.hasOfficialRepo).toBe(true);
    expect(n.officialRepoStars).toBe(100);
  });

  it("trendingScore 폴백: papers 점수 0·레포 1.5 → 1.5", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "Trending", publicationDate: "2023-01", fields: ["LLM"] }).returning();
    // papers.trendingScore는 null(기본값), 레포에 trending_score 1.5
    await db.insert(paperRepos).values([
      { paperId: p.id, url: "https://github.com/b/trending", owner: "b", name: "trending", stars: 500, isOfficial: false, trendingScore: 1.5 },
    ]);
    const g = await loadGraph2(db);
    const n = g.nodes.find((n) => n.id === p.id)!;
    expect(n.trendingScore).toBeCloseTo(1.5);
  });

  // Task 2: 저자 조인 — G2Node.firstAuthorName(position=0)·authorCount(총 저자 수). 카드 메타 줄 원천.
  it("논문 노드에 제1저자명(position 0)·총 저자 수가 실린다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P", publicationDate: "2021-01", fields: ["LLM"] }).returning();
    const [a0] = await db.insert(authors).values({ name: "Alice First" }).returning();
    const [a1] = await db.insert(authors).values({ name: "Bob Second" }).returning();
    await db.insert(paperAuthors).values([
      { paperId: p.id, authorId: a0.id, position: 0 },
      { paperId: p.id, authorId: a1.id, position: 1 },
    ]);
    const g = await loadGraph2(db);
    const n = g.nodes.find((x) => x.id === p.id)!;
    expect(n.firstAuthorName).toBe("Alice First");
    expect(n.authorCount).toBe(2);
  });

  it("저자 없는 논문은 firstAuthorName null·authorCount 0", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "NoAuthors", publicationDate: "2021-02", fields: ["LLM"] }).returning();
    const g = await loadGraph2(db);
    const n = g.nodes.find((x) => x.id === p.id)!;
    expect(n.firstAuthorName).toBeNull();
    expect(n.authorCount).toBe(0);
  });

  // F-1 §6.6: 지도 멤버십 — G2Node.mapStatus 전량 전달(active·shelved·pending_entry). 필터는 클라 몫.
  it("mapStatus가 노드에 실린다 (active·shelved·pending_entry 전량 전달)", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "Active", publicationDate: "2022-01", mapStatus: "active" }).returning();
    const [s] = await db.insert(papers).values({ title: "Shelved", publicationDate: "2022-02", mapStatus: "shelved" }).returning();
    const [p] = await db.insert(papers).values({ title: "Pending", publicationDate: "2023-01", mapStatus: "pending_entry" }).returning();
    const g = await loadGraph2(db);
    // 전량 전달 — 유령(shelved)·통계 대비. 렌더·레이아웃 필터(active만)는 graph3-client.
    expect(g.nodes.find((n) => n.id === a.id)?.mapStatus).toBe("active");
    expect(g.nodes.find((n) => n.id === s.id)?.mapStatus).toBe("shelved");
    expect(g.nodes.find((n) => n.id === p.id)?.mapStatus).toBe("pending_entry");
  });
});
