/**
 * 수집기 — 서재 안 발견 4종(홈 스포트라이트 스펙 §3 discovery 행 — 2026-10-21 추천 2묶음 C에서 수집 후보 gap이 은퇴하고 이번 주 추천
 * weekly_pick이 목록 끝에 섰다). 발견은 "지금 서재가 이렇다"는 계산이라 사실이 같으면 키가 같아야 한다(다시 돌아도 같은 카드).
 * 재료는 기존 정의 재사용: 서재 내부 피인용 · institutionMovements · 앵커 소속(loadPaperAnchors)·분포(entityAnchorShare) · 추천 묶음.
 * 발견 갈래는 감쇠·만료가 없어 카드를 닫는 것은 "수집기가 더 내지 않음"뿐이다 — 조건이 풀린 대상(다 처리한 묶음·연 허브)은
 * 내지 않아야 한다(R4·R27).
 */
import { describe, it, expect, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";
import {
  authors, citations, embeddings, institutionAliases, institutions, methods, paperAuthors, paperEvents, paperMethods, paperReferences, papers,
  recommendationBatches, recommendations,
} from "@/db/schema";
import { GENERIC_SHARE } from "@/anchors/vocab";
import { cmpStr } from "@/lib/cmp";
import { buildCollectCtx, internalCites } from "@/spotlight/collectors/ctx";
import { WORLD_COLLECTORS } from "@/spotlight/collectors/world";
import { internalCitationCounts } from "@/insights/next-read";
import {
  ANCHOR_BRIDGE_MAX_GAP, ANCHOR_BRIDGE_MIN_PAIR_SHARE, ANCHOR_BRIDGE_MIN_PAPERS, AUTHOR_MOVE_MIN_PAPERS, DISCOVERY_COLLECTORS, DISCOVERY_TOP,
  UNOPENED_HUB_MIN_CITED,
} from "@/spotlight/collectors/discovery";
import { weeklyPickPayload } from "@/spotlight/collectors/recommend";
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
  it("값 그대로 · 수집기는 발견 갈래 4종을 한 번씩(이번 주 추천이 목록 끝 — 옛 gap 자리)", () => {
    expect({ DISCOVERY_TOP, UNOPENED_HUB_MIN_CITED, AUTHOR_MOVE_MIN_PAPERS, ANCHOR_BRIDGE_MAX_GAP, ANCHOR_BRIDGE_MIN_PAPERS, ANCHOR_BRIDGE_MIN_PAIR_SHARE })
      .toEqual({
        DISCOVERY_TOP: 10, UNOPENED_HUB_MIN_CITED: 2, AUTHOR_MOVE_MIN_PAPERS: 2,
        ANCHOR_BRIDGE_MAX_GAP: 0.15, ANCHOR_BRIDGE_MIN_PAPERS: 4, ANCHOR_BRIDGE_MIN_PAIR_SHARE: 0.7,
      });
    const kinds = DISCOVERY_COLLECTORS.flatMap((c) => c.kinds);
    expect(kinds).toEqual(["unopened_hub", "author_move", "anchor_bridge", "weekly_pick"]);
    for (const k of kinds) expect(KIND_META[k].family).toBe("discovery");
  });
});

// 이번 주 추천(2026-10-21 추천 2묶음 C) — 옛 수집 후보(gap)를 대신한다. 수집기는 collectors/recommend.ts(발견 목록 끝).
describe("weekly_pick — 최신 추천 묶음 하나가 한 장(미처리 편이 있는 동안)", () => {
  const comp = (kind: "anchor_task" | "topic" | "recent" | null) => ({
    interest: 0.5, similarity: 0.5, structural: 1, velocity: null, centroidId: kind ? `c:${kind}` : null, centroidLabel: null, centroidKind: kind,
    sources: { kinds: ["gap" as const], citers: 1, citedBy: 0, seedPaperId: null }, taskAffinity: 0, methodAffinity: 0, titleOnly: false,
  });
  async function batch(db: TestDb, createdAt: Date, actions: ("collected" | "dismissed" | null)[] = [null, null, null, null, null]) {
    const [b] = await db.insert(recommendationBatches).values({ trigger: "weekly", profile: { computedAt: createdAt.toISOString(), centroids: [] }, poolSize: 9, createdAt })
      .returning();
    const slots = ["exploit", "exploit", "exploit", "other_method", "momentum"] as const;
    const kinds = ["anchor_task", "anchor_task", "topic", "anchor_task", "recent"] as const;
    await db.insert(recommendations).values(slots.map((slot, i) => ({
      batchId: b.id, position: i, s2Id: `s${i}`, title: `Pick ${i}`, slot, score: 1, reason: "r", components: comp(kinds[i]), action: actions[i],
    })));
    return b;
  }

  it("키 = weekly_pick:<묶음 id> · 대상 external · 목적지 /recommend · 재료 = 자리·중심 종류별 수·남은 편·첫 편 제목 · 크기 = 남은 편", async () => {
    const db = await createTestDb();
    await batch(db, new Date(NOW.getTime() - 86_400_000));
    const b = await batch(db, new Date(NOW.getTime() - 60_000), [null, "collected", null, null, null]);
    const ds = only(await collect(db), "weekly_pick");
    expect(ds).toHaveLength(1); // 최신 묶음만
    expect(ds[0]).toMatchObject({
      key: `weekly_pick:${b.id}`, subjectKind: "external", subjectId: null, href: "/recommend", anchorKey: null, paperIds: [],
      occurredAt: b.createdAt, magnitudeRaw: 4, actor: "system", subjectAlive: true, verify: 1,
      payload: { picks: 5, anchor: 2, topic: 1, recent: 0, behavior: 0, none: 0, otherMethod: 1, momentum: 1, open: 4, firstTitle: "Pick 0", trigger: "weekly" },
    });
  });

  it("묶음을 다 처리하면(또는 묶음이 없으면) 더 내지 않는다 — 감쇠가 없어 카드를 닫는 길은 이것뿐", async () => {
    const db = await createTestDb();
    expect(only(await collect(db), "weekly_pick")).toEqual([]);
    await batch(db, NOW, ["collected", "dismissed", "dismissed", "dismissed", "collected"]);
    expect(only(await collect(db), "weekly_pick")).toEqual([]);
  });

  it("weeklyPickPayload(순수) — 대체 자리(slotFallback)는 활용으로 · 중심 없음은 구조(none) · 첫 편은 position 순", () => {
    const rows = [
      { slot: "exploit" as const, components: comp(null), action: null, title: "B", position: 1 },
      { slot: "exploit" as const, components: { ...comp("recent"), slotFallback: "momentum" as const }, action: "dismissed" as const, title: "A", position: 0 },
    ];
    expect(weeklyPickPayload(rows, "consumed")).toEqual({
      picks: 2, anchor: 0, topic: 0, recent: 1, behavior: 0, none: 1, otherMethod: 0, momentum: 0, open: 1, firstTitle: "A", trigger: "consumed",
    });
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

  it("동률(같은 서재 내 피인용)은 논문 id 오름차순 — 회차마다 같은 10장이 같은 순서로", async () => {
    const db = await createTestDb();
    const citers = [await paper(db, "c1"), await paper(db, "c2")];
    const hubs: string[] = [];
    for (let i = 0; i < 12; i++) hubs.push((await paper(db, `h${i}`)).id);
    await db.insert(citations).values(
      hubs.flatMap((citedId) => citers.map((c) => ({ citingId: c.id, citedId, origin: "local" as const, status: "auto" as const }))),
    );
    const ids = only(await collect(db), "unopened_hub").map((d) => d.subjectId);
    expect(ids).toEqual([...hubs].sort(cmpStr).slice(0, DISCOVERY_TOP));
  });
});

describe("author_move — 기관을 옮긴 저자(서재 2편 이상 · 도착이 자리 잡은 이동만)", () => {
  // 소속 열 = 논문 첫 소속(연도순)만 — 현재 소속 꼬리(LLM 출처)는 근거가 아니다. 테스트 논문은 해가 모두 달라 같은 해 제목 정렬이 끼지 않는다.
  async function seedMoves(db: TestDb) {
    const inst: Record<string, string> = {};
    for (const [slug, name] of [["alpha-lab", "Alpha Lab"], ["beta-univ", "Beta Univ"], ["gamma-inst", "Gamma Inst"]]) {
      const [row] = await db.insert(institutions).values({ slug, name }).returning();
      inst[name] = row.id;
      await db.insert(institutionAliases).values({ raw: name, institutionId: row.id, source: "rule", layer: "author_affiliation" });
    }
    let n = 0;
    const author = async (slug: string, currentAffiliation?: string) =>
      (await db.insert(authors).values({ name: slug, slug, currentAffiliation }).returning())[0];
    /** 저자 한 명의 열 — [연도, 소속] 순서대로 논문을 하나씩 심는다. 돌려준 id는 그 논문들. */
    const column = async (authorId: string, cells: [number, string][]) => {
      const ids: string[] = [];
      for (const [year, aff] of cells) {
        const p = await paper(db, `p${n++}`, { publicationDate: `${year}-01-01` });
        await db.insert(paperAuthors).values({ paperId: p.id, authorId, position: 0, affiliation: aff, affiliations: [aff] });
        ids.push(p.id);
      }
      return ids;
    };
    return { inst, author, column };
  }
  const yearOf = (d: CardDraft) => (d.payload as { year: string | null }).year;

  it("가장 최근 이동 하나 · 도착 기관이 2칸 이상 이어질 때 · 키에 전·후 기관 · 도착 연도 · 서재 1편 저자는 빠진다", async () => {
    const db = await createTestDb();
    const { inst, author, column } = await seedMoves(db);
    const zed = await author("zed");
    // Gamma(2018) → Alpha(2020) → Beta(2023) → Beta(2024) — 가장 최근 이동은 Alpha → Beta(2023), 도착이 두 칸
    const zedPapers = await column(zed.id, [[2018, "Gamma Inst"], [2020, "Alpha Lab"], [2023, "Beta Univ"], [2024, "Beta Univ"]]);
    const solo = await author("solo", "Beta Univ");
    await column(solo.id, [[2021, "Alpha Lab"]]);
    const ds = only(await collect(db), "author_move");
    expect(ds).toEqual([expect.objectContaining({
      key: `author_move:${zed.id}:${inst["Alpha Lab"]}:${inst["Beta Univ"]}`, subjectKind: "author", subjectId: zed.id, href: "/authors/zed",
      payload: { name: "zed", fromInst: "Alpha Lab", toInst: "Beta Univ", papers: 4, year: "2023" }, magnitudeRaw: 4, actor: "system",
      occurredAt: NOW, paperIds: [...zedPapers].sort(),
    })]);
  });

  it("왕복(A → B → A)은 내지 않는다 — 논문 칸으로 돌아오면", async () => {
    const db = await createTestDb();
    const { author, column } = await seedMoves(db);
    const rob = await author("rob");
    await column(rob.id, [[2019, "Alpha Lab"], [2020, "Beta Univ"], [2021, "Alpha Lab"], [2022, "Alpha Lab"]]);
    expect(only(await collect(db), "author_move")).toEqual([]);
  });

  it("도착이 한 칸뿐이면(뒤에 논문이 없으면) 내지 않는다 — 다음 논문이 이어지면 그때 낸다", async () => {
    const db = await createTestDb();
    const { inst, author, column } = await seedMoves(db);
    const una = await author("una");
    await column(una.id, [[2019, "Alpha Lab"], [2020, "Alpha Lab"], [2021, "Beta Univ"]]);
    expect(only(await collect(db), "author_move")).toEqual([]);
    await column(una.id, [[2022, "Beta Univ"]]);
    expect(only(await collect(db), "author_move").map((d) => [d.key, yearOf(d)]))
      .toEqual([[`author_move:${una.id}:${inst["Alpha Lab"]}:${inst["Beta Univ"]}`, "2021"]]);
  });

  it("현재 소속 꼬리(LLM이 준 current_affiliation)만으로 도착한 이동은 내지 않는다 — 논문 칸이 뒷받침하는 이동만", async () => {
    const db = await createTestDb();
    const { inst, author, column } = await seedMoves(db);
    // 논문은 전부 Alpha — 이동은 현재 소속 꼬리(Beta)뿐이다
    const cur = await author("cur", "Beta Univ");
    await column(cur.id, [[2019, "Alpha Lab"], [2020, "Alpha Lab"]]);
    expect(only(await collect(db), "author_move")).toEqual([]);
    // 논문 이동(Gamma → Alpha)이 자리 잡았고 현재 소속이 다른 곳(Beta)을 말해도 — 꼬리는 무시하고 논문 이동을 낸다
    const mix = await author("mix", "Beta Univ");
    await column(mix.id, [[2018, "Gamma Inst"], [2021, "Alpha Lab"], [2022, "Alpha Lab"]]);
    // 현재 소속 꼬리로 "되돌아온" 것도 왕복으로 세지 않는다(꼬리는 근거가 아니다)
    const cora = await author("cora", "Alpha Lab");
    await column(cora.id, [[2019, "Alpha Lab"], [2020, "Beta Univ"], [2021, "Beta Univ"]]);
    const ds = only(await collect(db), "author_move");
    expect(ds.map((d) => [d.key, yearOf(d)])).toEqual([
      [`author_move:${mix.id}:${inst["Gamma Inst"]}:${inst["Alpha Lab"]}`, "2021"],
      [`author_move:${cora.id}:${inst["Alpha Lab"]}:${inst["Beta Univ"]}`, "2020"],
    ]);
  });

  it("최근 이동이 먼저(도착 연도 내림 → 서재 편수 내림) · 연도는 늘 있다 · 다시 돌아도 같은 키", async () => {
    const db = await createTestDb();
    const { author, column } = await seedMoves(db);
    const old = await author("old");
    await column(old.id, [[2015, "Gamma Inst"], [2016, "Alpha Lab"], [2017, "Alpha Lab"]]);
    const new3 = await author("new3");
    await column(new3.id, [[2020, "Gamma Inst"], [2022, "Beta Univ"], [2023, "Beta Univ"]]);
    const new4 = await author("new4");
    await column(new4.id, [[2021, "Gamma Inst"], [2022, "Alpha Lab"], [2023, "Alpha Lab"], [2024, "Alpha Lab"]]);
    const first = only(await collect(db), "author_move");
    expect(first.map((d) => [d.subjectId, yearOf(d), d.magnitudeRaw])).toEqual([
      [new4.id, "2022", 4], [new3.id, "2022", 3], [old.id, "2016", 3],
    ]);
    const second = only(await collect(db), "author_move");
    expect(second.map((d) => d.key)).toEqual(first.map((d) => d.key));
  });

  // 이동 한 규칙(movement.ts — 11-16 행위 변경): 같은 해 안의 칸 순서는 발행일이다(전엔 제목순 — 같은 해의 늦은 논문이 제목 때문에 앞섰다).
  it("같은 해 안의 순서는 발행일 — 3월 Beta(제목 Z…) → 11월 Alpha(제목 A…) → 다음 해 Alpha가 자리 잡은 이동이다(제목순이면 왕복이라 빠졌다)", async () => {
    const db = await createTestDb();
    const { inst, author } = await seedMoves(db);
    const ann = await author("ann");
    for (const [date, title, aff] of [["2020-03-01", "Zeta paper", "Beta Univ"], ["2020-11-01", "Alpha paper", "Alpha Lab"], ["2021-01-01", "Later", "Alpha Lab"]] as const) {
      const p = await paper(db, title, { publicationDate: date });
      await db.insert(paperAuthors).values({ paperId: p.id, authorId: ann.id, position: 0, affiliation: aff, affiliations: [aff] });
    }
    expect(only(await collect(db), "author_move").map((d) => [d.key, yearOf(d)]))
      .toEqual([[`author_move:${ann.id}:${inst["Beta Univ"]}:${inst["Alpha Lab"]}`, "2020"]]);
  });

  it("흡수된 상위도 계열 한 규칙으로 접는다(family.ts — 흡수처 해소 뒤 상위): 흡수된 옛 모기업 산하 → 흡수처 계열 안의 이동은 카드가 아니다", async () => {
    const db = await createTestDb();
    const { author, column } = await seedMoves(db);
    const [alphabet] = await db.insert(institutions).values({ slug: "alphabet", name: "Alphabet" }).returning();
    const [oldParent] = await db.insert(institutions).values({ slug: "old-google", name: "Old Google", mergedIntoId: alphabet.id }).returning();
    for (const [slug, name, parentId] of [["x-lab", "X Lab", oldParent.id], ["y-lab", "Y Lab", alphabet.id]] as const) {
      const [row] = await db.insert(institutions).values({ slug, name, parentId }).returning();
      await db.insert(institutionAliases).values({ raw: name, institutionId: row.id, source: "rule", layer: "author_affiliation" });
    }
    // X Lab의 상위는 흡수된 Old Google → Alphabet. 옛 한 칸 접기는 Old Google ≠ Alphabet이라 "Old Google → Alphabet" 카드를 냈다.
    const xy = await author("xy");
    await column(xy.id, [[2019, "X Lab"], [2020, "X Lab"], [2022, "Y Lab"], [2023, "Y Lab"]]);
    expect(only(await collect(db), "author_move")).toEqual([]);
  });

  it("상위 기관으로 접어 센다(기관 스펙 §15 — 첫 쪽 소속은 부서 표기) · 같은 회사 안의 부서 차이는 이동이 아니다 · 꼬리도 접은 열 · 키·이름은 접은 기관", async () => {
    const db = await createTestDb();
    const { inst, author, column } = await seedMoves(db);
    const [google] = await db.insert(institutions).values({ slug: "google", name: "Google" }).returning();
    for (const [slug, name] of [["google-research", "Google Research"], ["google-deepmind", "Google DeepMind"]]) {
      const [row] = await db.insert(institutions).values({ slug, name, parentId: google.id }).returning();
      await db.insert(institutionAliases).values({ raw: name, institutionId: row.id, source: "rule", layer: "author_affiliation" });
    }
    // 부서만 바뀐 저자 — 접지 않으면 "Google Research → Google DeepMind" 카드였다
    const div = await author("div");
    await column(div.id, [[2019, "Google Research"], [2020, "Google Research"], [2022, "Google DeepMind"], [2023, "Google DeepMind"]]);
    // 밖에서 Google 부서들로 — 도착 꼬리는 접으면 Google 두 칸(Research · DeepMind)이라 자리 잡은 이동이다(접지 않으면 DeepMind 한 칸뿐)
    const out = await author("out");
    await column(out.id, [[2018, "Alpha Lab"], [2021, "Google Research"], [2022, "Google DeepMind"]]);
    const ds = only(await collect(db), "author_move");
    expect(ds.map((d) => [d.key, d.payload])).toEqual([
      [`author_move:${out.id}:${inst["Alpha Lab"]}:${google.id}`, { name: "out", fromInst: "Alpha Lab", toInst: "Google", papers: 3, year: "2021" }],
    ]);
  });
});

describe("anchor_bridge — 두 앵커에 걸친 개념·논문(1·2위 차 ≤ 0.15 · 두 앵커가 분포를 지배)", () => {
  // 6차원 축 벡터: A* = 축0(alpha), B* = 축1(beta), C* = 축2(gamma 또는 앵커 없음), F0~F14 = 축3~5(앵커 없음 — 잔여), X = (1,1,0,…).
  // 채움 논문 15편은 범용 판정(연결 논문 ÷ 벡터 보유 논문 ≥ GENERIC_SHARE)의 분모다: 22편 중 4~6편 연결은 범용이 아니고 7편부터 범용.
  // 서재 평균을 빼면 X의 alpha·beta 중심 코사인이 둘 다 ≈ 0.64(≥ 소속 문턱 0.2)로 같아 비중 0.5·0.5, C*·F*는 두 앵커 모두 음수(잔여).
  const DIM = 6;
  const vec = (...xs: number[]) => [...xs, ...Array<number>(DIM - xs.length).fill(0)];
  async function seedBridge(db: TestDb, opts: { gamma?: boolean; extra?: Record<string, number[]> } = {}) {
    const vectors: Record<string, number[]> = {
      A1: axis(0, DIM), A2: axis(0, DIM), B1: axis(1, DIM), B2: axis(1, DIM), C1: axis(2, DIM), C2: axis(2, DIM), X: vec(1, 1),
      ...Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`F${i}`, axis(3 + (i % 3), DIM)])),
      ...opts.extra,
    };
    const ps: Record<string, string> = {};
    for (const [t, v] of Object.entries(vectors)) {
      ps[t] = (await paper(db, t)).id;
      await seedPaperVector(db, ps[t], v);
    }
    const alpha = await seedTaskAnchor(db, { slug: "alpha", name: "Alpha", paperIds: [ps.A1, ps.A2] });
    const beta = await seedTaskAnchor(db, { slug: "beta", name: "Beta", paperIds: [ps.B1, ps.B2] });
    const gamma = opts.gamma ? await seedTaskAnchor(db, { slug: "gamma", name: "Gamma", paperIds: [ps.C1, ps.C2] }) : null;
    return { ps, alpha: alpha.anchorId, beta: beta.anchorId, gamma: gamma?.anchorId ?? null };
  }
  /** 키의 앵커 쌍은 순위가 아니라 id 정렬(cmpStr) — 1·2위가 뒤집혀도 같은 키. */
  const pairOf = (x: string, y: string) => [x, y].sort(cmpStr).join(":");
  async function concept(db: TestDb, name: string, paperIds: string[]) {
    const [m] = await db.insert(methods).values({ name, slug: name.toLowerCase() }).returning();
    await db.insert(paperMethods).values(paperIds.map((paperId) => ({ paperId, methodId: m.id })));
    return m;
  }
  const bridges = async (db: TestDb, subjectKind: "method" | "paper") =>
    only(await collect(db), "anchor_bridge").filter((d) => d.subjectKind === subjectKind);

  it("개념: 앵커 있는 연결 논문 4편 이상 ∧ 반반 → 카드(papers = 연결 논문 수) · 3편짜리는 빠진다", async () => {
    const db = await createTestDb();
    const { ps, alpha, beta } = await seedBridge(db);
    const bridge = await concept(db, "Bridge", ["A1", "A2", "B1", "B2"].map((t) => ps[t]));
    await concept(db, "Small", ["A1", "B1", "C1"].map((t) => ps[t]));
    expect(await bridges(db, "method")).toEqual([expect.objectContaining({
      key: `anchor_bridge:${bridge.id}:${pairOf(alpha, beta)}`, subjectId: bridge.id, href: "/concepts/bridge", anchorKey: alpha,
      payload: { name: "Bridge", subject: "method", anchorA: "Alpha", anchorB: "Beta", shareA: 0.5, shareB: 0.5, papers: 4 },
      magnitudeRaw: 4, actor: "system", occurredAt: NOW,
    })]);
  });

  it("개념: 1·2위 차가 문턱을 넘으면(3:1) 빠진다", async () => {
    const db = await createTestDb();
    const { ps } = await seedBridge(db, { extra: { A3: axis(0, DIM) } });
    // alpha 3 : beta 1 = 0.75 : 0.25 — 차 0.5 > 0.15
    await concept(db, "Lean", [ps.A1, ps.A2, ps.A3, ps.B1]);
    expect(await bridges(db, "method")).toEqual([]);
  });

  it("개념: 세 앵커에 고루 퍼지면(2:2:2 — 1·2위 합 0.67 < 0.7) 빠지고, 두 앵커가 지배하면(2:2:1 — 합 0.8) 나온다", async () => {
    const db = await createTestDb();
    const { ps, alpha, beta } = await seedBridge(db, { gamma: true });
    await concept(db, "Even", ["A1", "A2", "B1", "B2", "C1", "C2"].map((t) => ps[t]));
    const pair = await concept(db, "Pair", ["A1", "A2", "B1", "B2", "C1"].map((t) => ps[t]));
    const ds = await bridges(db, "method");
    expect(ds.map((d) => d.key)).toEqual([`anchor_bridge:${pair.id}:${pairOf(alpha, beta)}`]);
    expect(ds[0].payload).toMatchObject({ shareA: 0.4, shareB: 0.4, papers: 5 });
  });

  it("개념: 범용 개념(벡터 보유 논문의 GENERIC_SHARE 이상에 연결 — 승격 제안과 같은 판정)은 반반이어도 빠진다", async () => {
    const db = await createTestDb();
    const { ps } = await seedBridge(db);
    // Everywhere: 앵커 있는 연결은 A1·A2·B1·B2(반반) + 잔여 F 셋 = 벡터 보유 7/22 ≥ 0.3 · Bridge: 4/22 < 0.3
    expect(7 / 22).toBeGreaterThanOrEqual(GENERIC_SHARE);
    expect(4 / 22).toBeLessThan(GENERIC_SHARE);
    await concept(db, "Everywhere", ["A1", "A2", "B1", "B2", "F0", "F1", "F2"].map((t) => ps[t]));
    const bridge = await concept(db, "Bridge", ["A1", "A2", "B1", "B2"].map((t) => ps[t]));
    expect((await bridges(db, "method")).map((d) => d.subjectId)).toEqual([bridge.id]);
  });

  it("논문: 1·2순위가 둘 다 소속 문턱 이상이고 비중 차 ≤ 0.15 → 카드(크기·papers = 서재 내 피인용) · 한쪽 앵커에만 붙은 논문은 빠진다", async () => {
    const db = await createTestDb();
    const { ps, alpha, beta } = await seedBridge(db);
    await db.insert(citations).values([
      { citingId: ps.A1, citedId: ps.X, origin: "local", status: "auto" },
      { citingId: ps.B1, citedId: ps.X, origin: "local", status: "auto" },
    ]);
    const ds = await bridges(db, "paper");
    expect(ds).toHaveLength(1);
    expect(ds[0]).toMatchObject({
      key: `anchor_bridge:${ps.X}:${pairOf(alpha, beta)}`, subjectId: ps.X, href: `/papers/${ps.X}`, anchorKey: alpha,
      payload: { name: "X", subject: "paper", anchorA: "Alpha", anchorB: "Beta", shareA: 0.5, shareB: 0.5, papers: 2 },
      magnitudeRaw: 2, paperIds: [ps.X],
    });
  });

  it("논문 경계: 비중 차는 통과해도(≈0.56:0.44) 2순위 유사도가 소속 문턱 미만(≈0.196)이면 빠진다", async () => {
    const db = await createTestDb();
    // W = (1, 0.9, 1.7, 0…) — alpha ≈ 0.250(소속) · beta ≈ 0.196(문턱 0.2 미만) · 비중 차 ≈ 0.12 ≤ 0.15
    const { ps } = await seedBridge(db, { extra: { W: vec(1, 0.9, 1.7) } });
    const ids = (await bridges(db, "paper")).map((d) => d.subjectId);
    expect(ids).toContain(ps.X);
    expect(ids).not.toContain(ps.W);
  });

  it("논문: 세 앵커에 고루 걸치면(양의 유사도 합 중 1·2위 몫 ≈ 0.67 < 0.7) 빠진다 — 두 앵커에만 걸친 X는 남는다", async () => {
    const db = await createTestDb();
    // Y = (1,1,1,0…) — alpha·beta ≈ 0.404 · gamma ≈ 0.415: 1·2위 비중 차는 작지만 셋째도 같은 크기다
    const { ps } = await seedBridge(db, { gamma: true, extra: { Y: vec(1, 1, 1) } });
    expect((await bridges(db, "paper")).map((d) => d.subjectId)).toEqual([ps.X]);
  });

  it("키의 앵커 쌍은 정규 순서 — 같은 논문의 1·2위가 뒤집혀도 같은 키(anchorKey·anchorA/B만 순위대로 바뀐다)", async () => {
    const db = await createTestDb();
    // P = (1, 0.9) → alpha ≈ 0.653 > beta ≈ 0.562 · 벡터를 (0.9, 1)로 바꾸면 거울상으로 뒤집힌다
    const { ps, alpha, beta } = await seedBridge(db, { extra: { P: vec(1, 0.9) } });
    const before = (await bridges(db, "paper")).find((d) => d.subjectId === ps.P)!;
    await db.update(embeddings).set({ vector: vec(0.9, 1) }).where(eq(embeddings.paperId, ps.P));
    const after = (await bridges(db, "paper")).find((d) => d.subjectId === ps.P)!;
    expect(before.key).toBe(`anchor_bridge:${ps.P}:${pairOf(alpha, beta)}`);
    expect(after.key).toBe(before.key);
    expect([before.anchorKey, before.payload]).toEqual([alpha, expect.objectContaining({ anchorA: "Alpha", anchorB: "Beta" })]);
    expect([after.anchorKey, after.payload]).toEqual([beta, expect.objectContaining({ anchorA: "Beta", anchorB: "Alpha" })]);
  });

  it("상위 DISCOVERY_TOP = 개념 절반 + 논문 절반 — 크기가 큰 개념 다리가 논문 다리를 밀어내지 않는다", async () => {
    const db = await createTestDb();
    // 논문 다리 6편(X·X2~X6, 서재 인용 0 — 크기 0) · 개념 다리 6개(연결 4편 — 크기 4)
    const copies = ["X2", "X3", "X4", "X5", "X6"];
    const { ps } = await seedBridge(db, { extra: Object.fromEntries(copies.map((t) => [t, vec(1, 1)])) });
    for (let i = 0; i < 6; i++) await concept(db, `Bridge${i}`, ["A1", "A2", "B1", "B2"].map((t) => ps[t]));
    const ds = only(await collect(db), "anchor_bridge");
    expect(ds).toHaveLength(DISCOVERY_TOP);
    expect(ds.filter((d) => d.subjectKind === "method")).toHaveLength(DISCOVERY_TOP / 2);
    // 같은 크기 안에서는 키 오름차순으로 잘린다 — 논문 다리 6편 중 id가 가장 큰 하나가 빠진다
    const paperIds = ds.filter((d) => d.subjectKind === "paper").map((d) => d.subjectId!);
    expect([...paperIds].sort(cmpStr)).toEqual([ps.X, ...copies.map((t) => ps[t])].sort(cmpStr).slice(0, DISCOVERY_TOP / 2));
  });

  it("한쪽이 모자라면 다른 쪽이 채운다 — 논문 다리 1편 + 개념 다리 9개", async () => {
    const db = await createTestDb();
    const { ps } = await seedBridge(db);
    for (let i = 0; i < 12; i++) await concept(db, `Bridge${i}`, ["A1", "A2", "B1", "B2"].map((t) => ps[t]));
    const ds = only(await collect(db), "anchor_bridge");
    expect(ds).toHaveLength(DISCOVERY_TOP);
    expect(ds.filter((d) => d.subjectKind === "paper").map((d) => d.subjectId)).toEqual([ps.X]);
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
    expect(first.map((d) => d.key).sort()).toEqual([`unopened_hub:${c.id}`]);
  });
});
