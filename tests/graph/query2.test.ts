import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, edges, paperReception, citations, paperRepos, authors, paperAuthors, institutions, institutionAliases, paperInstitutions } from "@/db/schema";
import { loadGraph2 } from "@/graph/query2";
import { matchNodes } from "@/graph/singularity";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";

describe("loadGraph2", () => {
  it("논문 노드에 앵커 칸·시간값·이정표·org가 실린다 — 앵커 0이면 잔여(id·slug·이름 null · 회색 · sims [])", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({
      title: "GPT-3", publicationDate: "2020-05", fields: ["LLM"], org: "OpenAI", isMilestone: true,
    });
    const n = (await loadGraph2(db)).nodes[0];
    expect(n.kind).toBe("paper");
    expect([n.anchorId, n.anchorSlug, n.anchorName, n.anchorHue, n.anchorSims]).toEqual([null, null, null, RESIDUAL_ANCHOR.hue, []]);
    expect((n as Record<string, unknown>).myAreaName).toBeUndefined(); // 은퇴 칸
    expect((n as Record<string, unknown>).lane).toBeUndefined();
    expect(n.t).toBeCloseTo(2020 + 4.5 / 12, 3); // 5월 → 연+월 스케일
    expect(n.isMilestone).toBe(true);
    expect(n.org).toBe("OpenAI"); // 기관 링크가 없는 논문 — papers.org 폴백(원장에 없으면 원문 trim, display.ts)
  });

  it("앵커가 있으면 1순위 앵커의 id·slug·name·hue·sims(position 순) · 문턱 미달·임베딩 없음은 잔여", async () => {
    const db = await createTestDb();
    const mk = async (title: string) => (await db.insert(papers).values({ title, publicationDate: "2021-01" }).returning())[0];
    const p1 = await mk("P1"), p2 = await mk("P2"), p3 = await mk("P3"), p4 = await mk("P4 무임베딩");
    // μ = (1/3,1/3,1/3). lm 중심 = p1 − μ(p4는 벡터 없어 빠짐) · vis 중심 = p2 − μ · p3는 두 중심과 −0.5 → 잔여.
    await seedPaperVector(db, p1.id, axis(0, 3));
    await seedPaperVector(db, p2.id, axis(1, 3));
    await seedPaperVector(db, p3.id, axis(2, 3));
    const lm = await seedTaskAnchor(db, { slug: "language-modeling", name: "Language Modeling", paperIds: [p1.id, p4.id] });
    const vis = await seedTaskAnchor(db, { slug: "object-detection", name: "Object Detection", paperIds: [p2.id] });
    const g = await loadGraph2(db);
    const node = (id: string) => g.nodes.find((x) => x.id === id)!;
    expect([node(p1.id).anchorId, node(p1.id).anchorSlug, node(p1.id).anchorName])
      .toEqual([lm.anchorId, "language-modeling", "Language Modeling"]);
    expect([node(p2.id).anchorId, node(p2.id).anchorName]).toEqual([vis.anchorId, "Object Detection"]);
    expect(node(p1.id).anchorHue).not.toBe(node(p2.id).anchorHue); // position 0·1 → 팔레트 두 색
    expect(node(p1.id).anchorSims).toHaveLength(2);
    expect(node(p1.id).anchorSims[0]).toBeCloseTo(1, 6);
    expect(node(p1.id).anchorSims[1]).toBeCloseTo(-0.5, 6);
    expect([node(p3.id).anchorId, node(p3.id).anchorName, node(p3.id).anchorHue]).toEqual([null, null, RESIDUAL_ANCHOR.hue]);
    expect([node(p4.id).anchorId, node(p4.id).anchorSims]).toEqual([null, []]); // R3 — 벡터 없으면 byPaper 밖
    // 앵커 맞춤(지도 보기 구조 2026-11-18 — 별 카드 한 줄): p1은 분명히 lm(차 1.5) · p3는 잔여 — 가장 가까운 앵커(동률이면 앞 position) · p4 벡터 없음 null
    expect(node(p1.id).anchorFit).toBeNull();
    expect(node(p3.id).anchorFit).toEqual({ kind: "far", nearest: "Language Modeling" });
    expect(node(p4.id).anchorFit).toBeNull();
    // 앵커 목록(position 순 — 논문 0편 앵커까지) — 하늘의 앵커 순서 재료
    expect(g.anchors?.map((a) => a.name)).toEqual(["Language Modeling", "Object Detection"]);
  });

  it("orgs는 별칭 원장으로 접는다 — 상위 있으면 상위 name · 없으면 자기 name · 미접힘은 raw trim(기관 스펙 §7 normalizeOrg 흡수)", async () => {
    const db = await createTestDb();
    const [g] = await db.insert(institutions).values({ slug: "google", name: "Google" }).returning({ id: institutions.id });
    const [dm] = await db.insert(institutions).values({ slug: "google-deepmind", name: "Google DeepMind", parentId: g.id }).returning({ id: institutions.id });
    await db.insert(institutionAliases).values({ raw: "DeepMind", institutionId: dm.id, source: "manual", layer: "paper_org", decidedAt: new Date() });
    const [p1] = await db.insert(papers).values({ title: "P1", org: "DeepMind" }).returning({ id: papers.id });
    const [p2] = await db.insert(papers).values({ title: "P2", org: "  Oxford University  " }).returning({ id: papers.id });
    const [p3] = await db.insert(papers).values({ title: "P3", org: null }).returning({ id: papers.id });
    const g2 = await loadGraph2(db);
    const orgsOf = (id: string) => g2.nodes.find((n) => n.id === id)!.orgs;
    expect(orgsOf(p1.id)).toEqual(["Google"]);           // 구 normalizeOrg("DeepMind")="DeepMind"였다 — 이제 상위(모기업) name
    expect(orgsOf(p2.id)).toEqual(["Oxford University"]);
    expect(orgsOf(p3.id)).toEqual([]);
  });

  it("기관 링크가 있으면 orgs·org는 그 한 원천(display.ts — 기관 스펙 §15) · CWC organizations·papers.org는 읽지 않는다 · org = 접기 전 이름(검색)", async () => {
    const db = await createTestDb();
    const [g] = await db.insert(institutions).values({ slug: "google", name: "Google" }).returning({ id: institutions.id });
    const [dm] = await db.insert(institutions).values({ slug: "google-deepmind", name: "Google DeepMind", parentId: g.id }).returning({ id: institutions.id });
    const [st] = await db.insert(institutions).values({ slug: "stanford", name: "Stanford University" }).returning({ id: institutions.id });
    // 옛 사슬의 두 칸(CWC organizations → papers.org)을 일부러 다른 기관으로 채운다 — 지도가 이걸 보이면 논문 페이지와 갈라진다
    const [p] = await db.insert(papers).values({ title: "P", org: "OpenAI", organizations: [{ name: "Meta" }] }).returning({ id: papers.id });
    await db.insert(paperInstitutions).values([
      { paperId: p.id, institutionId: st.id, via: "author_affiliation", authorCount: 1 },
      { paperId: p.id, institutionId: dm.id, via: "author_affiliation", authorCount: 3 },
    ]);
    const n = (await loadGraph2(db)).nodes.find((x) => x.id === p.id)!;
    expect(n.orgs).toEqual(["Google", "Stanford University"]); // 소속 저자 수 내림 · 상위로 접음 — 카드 메타(orgs[0]) = "Google"
    expect(n.org).toBe("Google DeepMind, Stanford University");
    // 지도 검색(matchNodes)은 접은 이름과 접기 전 이름으로 찾고, 옛 CWC 값으로는 찾지 않는다
    expect(matchNodes([n], "deepmind")).toEqual(new Set([p.id]));
    expect(matchNodes([n], "google")).toEqual(new Set([p.id]));
    expect(matchNodes([n], "openai").size).toBe(0);
    expect(matchNodes([n], "meta").size).toBe(0);
  });

  // (구 "3편+가 링크한 개념만 노드로 승격" 케이스는 08-04 제거 — 승격 원천 wiki_pages·wiki_links가
  //  동결로 0행이라 승격 코드를 걷어냈다. 위키 행이 있어도 승격되지 않음은 tests/graph/wiki-freeze.test.ts.)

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
    await db.insert(citations).values({ citingId: A, citedId: B, tier: "load", grade: 2, origin: "local", status: "auto", signals: {} });
    // (W1-E22: 구 citation 캐시 행 동반 삽입 제거 — enum에서 citation 소멸, cites 원천은 citations 단독)
    const g = await loadGraph2(db);
    const link = g.links.find((l) => l.type === "cites")!;
    expect(link).toMatchObject({ tier: "load", grade: 2, directed: true, source: A, target: B });
  });

  // (구 "잔존 citation 캐시 행 무시" 케이스는 W1-E22로 시나리오 자체가 타입상 불가능 — 삭제.)

  // (구 케이스명 "semantic·wiki" — 08-04 enum에서 "wiki"가 빠져 edges 잔여 1종.)
  it("semantic 엣지는 타입 그대로 무방향 통과한다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A", publicationDate: "2020-01", fields: ["LLM"] }).returning();
    const [b] = await db.insert(papers).values({ title: "B", publicationDate: "2021-01", fields: ["LLM"] }).returning();
    const pair: [string, string] = a.id <= b.id ? [a.id, b.id] : [b.id, a.id];
    await db.insert(edges).values([
      { srcId: pair[0], dstId: pair[1], type: "semantic", weight: 80 },
    ]);
    const g = await loadGraph2(db);
    const types = g.links.map((l) => l.type).sort();
    expect(types).toEqual(["semantic"]);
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

  // 혜성 2묶음(10-23): 구 혜성 점수(trendingScore·출처 칸 — gh 스타/시간 → CWC trending 폴백)는 은퇴. 속도 둘은 query2-velocity.test.ts.
  it("CWC trending은 지도에서 더 읽지 않는다 — 구 칸 없음, 비공식 레포만 있으면 starVelocity null", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "Trending", publicationDate: "2023-01", fields: ["LLM"], trendingScore: 9 }).returning();
    await db.insert(paperRepos).values([
      { paperId: p.id, url: "https://github.com/b/trending", owner: "b", name: "trending", stars: 500, isOfficial: false, trendingScore: 1.5 },
    ]);
    const g = await loadGraph2(db);
    const n = g.nodes.find((n) => n.id === p.id)! as Record<string, unknown>;
    expect(n.trendingScore).toBeUndefined();
    expect(n.trendingSource).toBeUndefined();
    expect(n.starVelocity).toBeNull();
  });

  // Task 2: 저자 조인 — G2Node.firstAuthorName(position=0)·authorCount(총 저자 수). 카드 메타 줄 원천.
  it("논문 노드에 제1저자명(position 0)·총 저자 수가 실린다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P", publicationDate: "2021-01", fields: ["LLM"] }).returning();
    const [a0] = await db.insert(authors).values({ name: "Alice First", slug: "alice-first" }).returning();
    const [a1] = await db.insert(authors).values({ name: "Bob Second", slug: "bob-second" }).returning();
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
