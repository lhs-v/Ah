/**
 * loadEntityMap(엔티티 지도 스펙 §5 · 골격 Task 5). PGlite 실DB 픽스처로 두 렌즈의 형상을 본다.
 * 픽스처:
 * - 기관 3(DeepMind의 상위 Google) · 저자 5
 * - ready 논문 4 + processing 1(제외)
 * - load 인용 2(auto·approved) + nominal 1·pending 1·processing 인용 1(모두 제외)
 * - 이동 재료(paper_authors.affiliation·current_affiliation) · 앵커 2(anchors 표 + 임베딩 — tests/anchors/load.test.ts 관례)
 * 기관 링크는 rebuildPaperInstitutions로 만든다. 그 링크의 유일한 원천이므로 손으로 심지 않는다.
 *
 * 저자 소속(affiliation):
 *   P1(2020) alice·bob·carol @Google
 *   P2(2021) alice@Google · bob@DeepMind · carol@Google · dan@OpenAI
 *   P3(2022) alice@OpenAI · bob@DeepMind · carol@Google · eve@OpenAI
 *   P4(2023) dan@OpenAI · eve@OpenAI · carol@Google
 *   PX(2019, processing) alice@Google
 * 이동: alice Google→OpenAI(2022) · bob Google→DeepMind(2021) · eve OpenAI→Google(current)
 */
import { describe, it, expect } from "vitest";
import { anchors, citations, embeddings, methods, paperMethods, papers, paperTasks, tasks } from "@/db/schema";
import { embedModelName } from "@/embeddings/model";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import { ANCHOR_HUES } from "@/anchors/palette";
import { loadEntityMap } from "@/entity-map/load";
import type { EntityMap } from "@/entity-map/types";
import { createTestDb } from "../helpers/db";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "../institutions/fixture";

async function world() {
  const db = await createTestDb();
  const g = await seedInstitution(db, "google", { name: "Google" });
  const d = await seedInstitution(db, "deepmind", { name: "DeepMind", parentId: g });
  const o = await seedInstitution(db, "openai", { name: "OpenAI" });
  await seedAlias(db, "Google", g); await seedAlias(db, "DeepMind", d); await seedAlias(db, "OpenAI", o);
  const alice = await seedAuthorRow(db, "alice", { currentAffiliation: "OpenAI" });
  const bob = await seedAuthorRow(db, "bob", { currentAffiliation: "DeepMind" });
  const carol = await seedAuthorRow(db, "carol", { currentAffiliation: "Google" });
  const dan = await seedAuthorRow(db, "dan");
  const eve = await seedAuthorRow(db, "eve", { currentAffiliation: "Google" });
  const p1 = await seedPaper(db, { title: "P1", date: "2020-03-01" });
  const p2 = await seedPaper(db, { title: "P2", date: "2021-03-01" });
  const p3 = await seedPaper(db, { title: "P3", date: "2022-03-01" });
  const p4 = await seedPaper(db, { title: "P4", date: "2023-03-01" });
  const [{ id: px }] = await db.insert(papers).values({ title: "PX", status: "processing", publicationDate: "2019-01-01" }).returning({ id: papers.id });
  await linkAuthor(db, p1, alice, 0, "Google"); await linkAuthor(db, p1, bob, 1, "Google"); await linkAuthor(db, p1, carol, 2, "Google");
  await linkAuthor(db, p2, alice, 0, "Google"); await linkAuthor(db, p2, bob, 1, "DeepMind");
  await linkAuthor(db, p2, carol, 2, "Google"); await linkAuthor(db, p2, dan, 3, "OpenAI");
  await linkAuthor(db, p3, alice, 0, "OpenAI"); await linkAuthor(db, p3, bob, 1, "DeepMind");
  await linkAuthor(db, p3, carol, 2, "Google"); await linkAuthor(db, p3, eve, 3, "OpenAI");
  await linkAuthor(db, p4, dan, 0, "OpenAI"); await linkAuthor(db, p4, eve, 1, "OpenAI"); await linkAuthor(db, p4, carol, 2, "Google");
  await linkAuthor(db, px, alice, 0, "Google");
  await rebuildPaperInstitutions(db);
  await db.insert(citations).values([
    { citingId: p3, citedId: p1, tier: "load", origin: "local", status: "auto" },
    { citingId: p4, citedId: p2, tier: "load", origin: "local", status: "approved" },
    { citingId: p2, citedId: p1, tier: "nominal", origin: "local", status: "auto" },   // nominal — 제외
    { citingId: p4, citedId: p1, tier: "load", origin: "local", status: "pending" },   // 판정 전 — 제외
    { citingId: px, citedId: p1, tier: "load", origin: "local", status: "auto" },      // ready 아님 — 제외
  ]);
  // 앵커 2 — P1·P2 → Alpha(position 0), P3·P4 → Beta(position 1). 모델 이름은 로더와 같아야 한다(R12).
  const model = embedModelName();
  await db.insert(embeddings).values([
    { paperId: p1, model, vector: [1, 0, 0] }, { paperId: p2, model, vector: [1, 0, 0] },
    { paperId: p3, model, vector: [0, 1, 0] }, { paperId: p4, model, vector: [0, 1, 0] },
  ]);
  const [alpha] = await db.insert(methods).values({ slug: "alpha", name: "Alpha" }).returning();
  const [beta] = await db.insert(tasks).values({ slug: "beta", name: "Beta" }).returning();
  await db.insert(paperMethods).values({ paperId: p1, methodId: alpha.id });
  await db.insert(paperTasks).values({ paperId: p3, taskId: beta.id });
  const [a0] = await db.insert(anchors).values({ kind: "method", entityId: alpha.id, position: 0 }).returning();
  const [a1] = await db.insert(anchors).values({ kind: "task", entityId: beta.id, position: 1 }).returning();
  return { db, g, d, o, alice, bob, carol, dan, eve, p1, p2, p3, p4, px, a0, a1 };
}

const slugs = (m: EntityMap) => m.nodes.map((n) => n.slug);
const bySlug = (m: EntityMap, slug: string) => {
  const n = m.nodes.find((x) => x.slug === slug);
  if (!n) throw new Error(`node ${slug} 없음`);
  return n;
};
/** 엣지를 [kind, sourceSlug, targetSlug]로 — uuid 대신 slug로 읽는다. */
const edgeSlugs = (m: EntityMap, kind: "cite" | "move" | "coauthor") => {
  const slug = new Map(m.nodes.map((n) => [n.id, n.slug]));
  return m.edges.filter((e) => e.kind === kind).map((e) => `${slug.get(e.source)}>${slug.get(e.target)}`).sort();
};

// yearOf 단위 테스트는 tests/lib/year.test.ts로 옮겼다(감사 A71 — 연도 파싱 한 벌 @/lib/year).

describe("loadEntityMap", () => {
  it("기관 렌즈·접기 — DeepMind가 Google로 합쳐진다 · load(auto·approved) 인용만 근거 · 이동은 접은 뒤 같은 상위면 사라진다", async () => {
    const w = await world();
    const m = await loadEntityMap(w.db, "institution", { collapseParents: true });
    expect(m.lens).toBe("institution");
    expect(m.collapsed).toBe(true);
    expect(slugs(m)).toEqual(["google", "openai"]);
    const g = bySlug(m, "google");
    expect(g.name).toBe("Google");
    expect(g.papers).toBe(4);
    expect(g.fractional).toBeCloseTo(1 + 0.5 + 0.5 + 0.5);   // P1 {G} · P2·P3·P4 {G,O}
    expect(g.medianYear).toBe(2021.5);
    expect(g.span).toEqual([2020, 2023]);
    expect(g.anchorShare).toEqual([0.5, 0.5]);
    expect(g.dominant).toBe(0);
    expect(g.selfCites).toBe(2);                               // P3→P1 · P4→P2 각각 G→G
    const o = bySlug(m, "openai");
    expect(o.anchorShare[0]).toBeCloseTo(1 / 3);
    expect(o.dominant).toBe(1);

    expect(edgeSlugs(m, "cite")).toEqual(["google>openai", "openai>google"]);
    const og = m.edges.find((e) => e.kind === "cite" && e.source === o.id)!;
    expect(og.count).toBe(2);
    expect(og.evidence).toEqual(expect.arrayContaining([{ citing: w.p3, cited: w.p1 }, { citing: w.p4, cited: w.p2 }]));
    const allEvidence = m.edges.filter((e) => e.kind === "cite").flatMap((e) => e.evidence as { citing: string; cited: string }[]);
    expect(allEvidence.some((ev) => ev.citing === w.p2 && ev.cited === w.p1)).toBe(false); // nominal
    expect(allEvidence.some((ev) => ev.citing === w.p4 && ev.cited === w.p1)).toBe(false); // pending
    expect(allEvidence.some((ev) => ev.citing === w.px)).toBe(false);                       // processing

    expect(edgeSlugs(m, "move")).toEqual(["google>openai", "openai>google"]);                // bob G→D는 접혀서 사라짐
    const aliceMove = m.edges.find((e) => e.kind === "move" && e.source === g.id)!;
    expect(aliceMove.evidence).toEqual([{ paper: w.p3, authorSlug: "alice", authorName: "alice" }]); // alice의 OpenAI 논문(픽스처 이름 = slug)
    const eveMove = m.edges.find((e) => e.kind === "move" && e.source === o.id)!;
    expect(eveMove.evidence).toEqual([{ paper: null, authorSlug: "eve", authorName: "eve" }]); // current 꼬리 — 도착 = 현재 소속

    expect(m.anchors).toEqual([
      { id: w.a0.id, name: "Alpha", hue: ANCHOR_HUES[0] },
      { id: w.a1.id, name: "Beta", hue: ANCHOR_HUES[1] },
    ]);
    expect(m.years).toEqual({ min: 2020, max: 2023, histogram: { 2020: 1, 2021: 1, 2022: 1, 2023: 1 } });
    expect(m.papers[w.p1]).toEqual({ title: "P1", year: 2020, slug: w.p1, anchorIdx: 0 });
    expect(m.papers[w.px]).toBeUndefined();
    for (const kind of ["time", "force"] as const) expect(Object.keys(m.layouts[kind]).sort()).toEqual([g.id, o.id].sort());
    expect(m.hulls).toEqual([]);
  });

  it("기관 렌즈·펼침 — DeepMind가 자기 노드(parentId = Google) · bob의 Google→DeepMind 이동이 보인다", async () => {
    const w = await world();
    const m = await loadEntityMap(w.db, "institution", { collapseParents: false });
    expect(m.collapsed).toBe(false);
    expect(slugs(m)).toEqual(["google", "openai", "deepmind"]);   // 4 · 3 · 2
    expect(bySlug(m, "deepmind").parentId).toBe(w.g);
    expect(edgeSlugs(m, "move")).toEqual(["google>deepmind", "google>openai", "openai>google"]);
    const bobMove = m.edges.find((e) => e.kind === "move" && e.target === w.d)!;
    expect((bobMove.evidence as { paper: string }[]).map((x) => x.paper).sort()).toEqual([w.p2, w.p3].sort());
  });

  it("기관 렌즈 leads — 논문마다 그 기관(접으면 계열) 소속으로 적힌 저자: 저자 순서가 가장 앞인 이름 + 나머지 수(지도 찾기 맥락 줄 재료)", async () => {
    const w = await world();
    const folded = await loadEntityMap(w.db, "institution", { collapseParents: true });
    const google = bySlug(folded, "google");
    expect(google.leads?.[w.p2]).toEqual({ first: "alice", more: 2 }); // alice@Google 0 · bob@DeepMind 1(계열) · carol@Google 2
    expect(google.leads?.[w.p3]).toEqual({ first: "bob", more: 1 }); // alice는 이 논문에서 OpenAI
    expect(bySlug(folded, "openai").leads?.[w.p4]).toEqual({ first: "dan", more: 1 });
    const open = await loadEntityMap(w.db, "institution", { collapseParents: false });
    expect(bySlug(open, "deepmind").leads?.[w.p2]).toEqual({ first: "bob", more: 0 }); // 펼치면 그 기관 자신만
    expect(bySlug(open, "google").leads?.[w.p2]).toEqual({ first: "alice", more: 1 });
    const authorsLens = await loadEntityMap(w.db, "author", { collapseParents: true });
    expect(authorsLens.nodes.every((n) => n.leads === undefined)).toBe(true); // 저자 렌즈엔 싣지 않는다
  });

  it("저자 렌즈 — 문턱 3편 · 그 외 dan·eve · hullGroup = current_affiliation을 별칭 원장으로 접은 기관 · 공저 엣지 · 이동 없음", async () => {
    const w = await world();
    const m = await loadEntityMap(w.db, "author", { collapseParents: true });
    expect(m.lens).toBe("author");
    expect(slugs(m)).toEqual(["carol", "alice", "bob"]);           // 4 · 3 · 3(slug asc)
    expect(m.others).toEqual({ count: 2, list: [{ name: "dan", slug: "dan", papers: 2 }, { name: "eve", slug: "eve", papers: 2 }] });
    expect(bySlug(m, "alice").hullGroup).toBe(w.o);
    expect(bySlug(m, "bob").hullGroup).toBe(w.d);
    expect(bySlug(m, "carol").hullGroup).toBe(w.g);
    expect(bySlug(m, "carol").fractional).toBeCloseTo(1 / 3 + 1 / 4 + 1 / 4 + 1 / 3); // 분모 = 논문의 전체 저자 수
    expect(m.edges.some((e) => e.kind === "move")).toBe(false);
    const co = m.edges.filter((e) => e.kind === "coauthor");
    const ab = co.find((e) => [e.source, e.target].sort().join() === [w.alice, w.bob].sort().join())!;
    expect(ab.count).toBe(3);                                        // P1·P2·P3
    expect(m.hulls).toEqual([]);                                     // 그룹마다 보이는 멤버 1명

    const low = await loadEntityMap(w.db, "author", { collapseParents: true, minPapers: 2 });
    expect(slugs(low)).toEqual(["carol", "alice", "bob", "dan", "eve"]);
    expect(bySlug(low, "dan").hullGroup).toBeNull();
    expect(bySlug(low, "eve").hullGroup).toBe(w.g);
  });

  // 서재 인용(지도 `기관·저자로 찾기` 줄·카드) = 그 논문들을 인용한 서재 논문 수 — 홈 다음 읽기의 논문 "서재 인용"과 같은 술어(확정 인용 · 하중·명목 모두).
  it("서재 인용(citedBy) — 확정 인용이면 하중·명목 모두 · 판정 전·거절·처리 중 논문은 빼고 · 자기 논문끼리는 세지 않는다 · 선은 하중만", async () => {
    const w = await world();
    await w.db.insert(citations).values([
      { citingId: w.p3, citedId: w.p2, tier: "nominal", origin: "local", status: "auto" },   // 명목도 센다 — dan ← p3
      { citingId: w.p1, citedId: w.p4, tier: "load", origin: "local", status: "rejected" },  // 거절 — 제외
    ]);
    const m = await loadEntityMap(w.db, "author", { collapseParents: true, minPapers: 2 });
    expect(Object.fromEntries(m.nodes.map((n) => [n.slug, n.citedBy]))).toEqual({ carol: 0, alice: 1, bob: 1, dan: 1, eve: 0 });
    // alice·bob ← p4(p4→p2) 하나 — 처리 중 PX→P1이 세였다면 2 · dan ← p3(명목) — 거절 p1→p4까지 세였다면 2 · carol은 모두 자기 논문
    // 카드 `서재 안에서 오간 인용`도 같은 재료 — dan ← alice·bob·carol·eve(p3 명목) · dan → alice·bob(p4가 P2를 인용 · carol은 P4 저자라 자기 인용)
    expect(bySlug(m, "dan").citeRelations).toEqual([
      { id: w.alice, out: true, papers: 1 }, { id: w.alice, out: false, papers: 1 },
      { id: w.bob, out: true, papers: 1 }, { id: w.bob, out: false, papers: 1 },
      { id: w.carol, out: false, papers: 1 },
    ]);
    const inst = await loadEntityMap(w.db, "institution", { collapseParents: true });
    expect([bySlug(inst, "google").citedBy, bySlug(inst, "openai").citedBy]).toEqual([0, 0]);
    expect(edgeSlugs(inst, "cite")).toEqual(["google>openai", "openai>google"]); // 명목 p3→p2는 선이 되지 않는다
  });
});
