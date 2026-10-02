/**
 * 수집기 — 바깥 변화 4종(홈 스포트라이트 스펙 §3 world 4행). paper_events 한 질의가 surge·milestone·venue_rank를 내고,
 * author_profile은 서재 3편 이상 저자의 "마지막 LLM 갱신 이후" 스냅숏 차이다. absorbed_duplicate는 카드가 아니다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, citations, paperAuthors, paperEvents, papers, type AuthorProfileSnapshot } from "@/db/schema";
import { DAY_MS, buildCollectCtx, lookbackStart, lookbackStartOf } from "@/spotlight/collectors/ctx";
import { WORLD_COLLECTORS, eventLine } from "@/spotlight/collectors/world";
import { COLLECTORS } from "@/spotlight/collectors";
import { KIND_IDS, KIND_META, type KindId } from "@/spotlight/kinds";
import type { CardDraft } from "@/spotlight/types";
import { cmpStr } from "@/lib/cmp";

const NOW = new Date();
const ago = (days: number) => new Date(NOW.getTime() - days * DAY_MS);

async function collect(db: TestDb): Promise<CardDraft[]> {
  const ctx = await buildCollectCtx(db, NOW);
  const out: CardDraft[] = [];
  for (const c of WORLD_COLLECTORS) out.push(...(await c.collect(ctx)));
  return out;
}
const only = (ds: CardDraft[], kind: KindId) => ds.filter((d) => d.kind === kind);
async function paper(db: TestDb, title: string) {
  const [p] = await db.insert(papers).values({ title, createdAt: ago(30) }).returning();
  return p;
}

describe("eventLine — 완성문에서 논문 제목을 뗀 변화 부분(마지막 ' — ' 뒤)", () => {
  it("마지막 구분자 뒤 · 방출 뒤 제목이 바뀌었거나 null(\"논문 — …\")이어도 같은 규칙 · 구분자가 없으면 그대로", () => {
    expect(eventLine("Big Paper — ICLR 2025 게재 확인")).toBe("ICLR 2025 게재 확인");
    expect(eventLine("Old Title — ImageNet #3 → #1")).toBe("ImageNet #3 → #1");
    expect(eventLine("논문 — NeurIPS 2024 라벨 해제(수락 목록 제외)")).toBe("NeurIPS 2024 라벨 해제(수락 목록 제외)");
    expect(eventLine("구분자 없음")).toBe("구분자 없음");
  });
  it("제목에 ' — '가 들어 있어도 변화 부분만(방출 문구는 변화 부분에 구분자를 쓰지 않는다)", () => {
    expect(eventLine("Mamba — Linear-Time Sequence Modeling — ICLR 2025 게재 확인")).toBe("ICLR 2025 게재 확인");
  });
  it("화살표 양옆 공백을 한 칸으로 맞춘다(R42 — 방출 문구 '#3→#1'도 '#3 → #1')", () => {
    expect(eventLine("Big Paper — ImageNet #3→#1")).toBe("ImageNet #3 → #1");
    expect(eventLine("Big Paper — COCO #5  →#2")).toBe("COCO #5 → #2");
  });
});

describe("paper_events — citation_surge · citation_milestone · venue_rank", () => {
  it("세 종류의 재료·크기·키 · absorbed_duplicate와 창 밖(17일+) 소식은 빠진다", async () => {
    const db = await createTestDb();
    const p = await paper(db, "Big Paper");
    const c1 = await paper(db, "citer 1");
    const c2 = await paper(db, "citer 2");
    await db.insert(citations).values([
      { citingId: c1.id, citedId: p.id, origin: "local", status: "auto" },
      { citingId: c2.id, citedId: p.id, origin: "local", status: "auto" },
    ]);
    const fromAt = ago(8).toISOString(); // 이전 값을 읽은 시각(방출 detail) — 새 값의 시각은 이벤트 createdAt
    const [surge] = await db.insert(paperEvents).values({
      paperId: p.id, kind: "citation_surge", title: "Big Paper — 피인용 1,000→1,300 (+300)", detail: { from: 1000, to: 1300, fromAt }, createdAt: ago(1),
    }).returning();
    const [ms] = await db.insert(paperEvents).values({
      paperId: p.id, kind: "citation_milestone", title: "Big Paper — 피인용 10,000 돌파 (9,000→12,000)",
      detail: { threshold: 10_000, from: 9_000, to: 12_000, fromAt }, createdAt: ago(1),
    }).returning();
    const [venue] = await db.insert(paperEvents).values({
      paperId: p.id, kind: "venue_change", title: "Big Paper — ICLR 2025 게재 확인", createdAt: ago(2),
    }).returning();
    const [rank] = await db.insert(paperEvents).values({
      paperId: p.id, kind: "rank_change", title: "Big Paper — ImageNet #3→#1", detail: { from: 3, to: 1, dataset: "ImageNet" }, createdAt: ago(2),
    }).returning();
    await db.insert(paperEvents).values([
      { paperId: p.id, kind: "absorbed_duplicate", title: "흡수", createdAt: ago(1) },
      { paperId: p.id, kind: "citation_surge", title: "옛 급증", detail: { from: 1, to: 200 }, createdAt: ago(20) },
    ]);

    const ds = await collect(db);
    expect(only(ds, "citation_surge")).toEqual([expect.objectContaining({
      key: `citation_surge:${p.id}:${surge.id}`, subjectKind: "paper", subjectId: p.id, href: `/papers/${p.id}`,
      payload: {
        title: "Big Paper", from: 1000, to: 1300, citedInLibrary: 2, fromAt, toAt: surge.createdAt.toISOString(),
      }, actor: "system", subjectAlive: true,
      occurredAt: surge.createdAt, paperIds: [p.id], anchorKey: "residual", verify: 1.0,
    })]);
    expect(only(ds, "citation_surge")[0].magnitudeRaw).toBeCloseTo(30, 9); // 증가분 ÷ 이전 값 × 100(R5·R28)
    expect(only(ds, "citation_milestone")).toEqual([expect.objectContaining({
      key: `citation_milestone:${p.id}:${ms.id}`, magnitudeRaw: 4, // 문턱 자릿수
      payload: { title: "Big Paper", threshold: 10_000, to: 12_000, fromAt, toAt: ms.createdAt.toISOString() },
    })]);
    expect(only(ds, "venue_rank").map((d) => [d.key, d.payload, d.magnitudeRaw]).sort()).toEqual([
      [`venue_rank:${p.id}:${rank.id}`, { title: "Big Paper", line: "ImageNet #3 → #1", citedInLibrary: 2 }, 1],
      [`venue_rank:${p.id}:${venue.id}`, { title: "Big Paper", line: "ICLR 2025 게재 확인", citedInLibrary: 2 }, 1],
    ].sort());
    expect(ds).toHaveLength(4);
  });

  it("급증의 이전 값 0은 크기 100 · 서재 인용이 없으면 citedInLibrary 0 · 재료가 깨진 행은 숫자를 지어내지 않고 뺀다", async () => {
    const db = await createTestDb();
    const p = await paper(db, "Zero");
    const [zero] = await db.insert(paperEvents).values({
      paperId: p.id, kind: "citation_surge", title: "Zero — 피인용 0→150 (+150)", detail: { from: 0, to: 150 }, createdAt: ago(1),
    }).returning();
    await db.insert(paperEvents).values([
      { paperId: p.id, kind: "citation_surge", title: "깨진 급증", detail: { from: "x", to: 10 }, createdAt: ago(1) },
      { paperId: p.id, kind: "citation_milestone", title: "깨진 갱신", detail: null, createdAt: ago(1) },
    ]);
    const ds = await collect(db);
    expect(ds).toHaveLength(1);
    expect(ds[0]).toMatchObject({
      key: `citation_surge:${p.id}:${zero.id}`, magnitudeRaw: 100,
      // fromAt 기록이 없는 옛 이벤트 — 기간을 지어내지 않는다(null)
      payload: { title: "Zero", from: 0, to: 150, citedInLibrary: 0, fromAt: null, toAt: zero.createdAt.toISOString() },
    });
  });

  it("fromAt이 문자열이 아니면 null — 기간은 방출 때 남긴 기록만 쓴다", async () => {
    const db = await createTestDb();
    const p = await paper(db, "Odd");
    await db.insert(paperEvents).values([
      { paperId: p.id, kind: "citation_surge", title: "x", detail: { from: 10, to: 200, fromAt: 123 }, createdAt: ago(1) },
      { paperId: p.id, kind: "citation_milestone", title: "y", detail: { threshold: 1_000, from: 900, to: 1_100 }, createdAt: ago(1) },
    ]);
    const ds = await collect(db);
    expect(ds.map((d) => (d.payload as { fromAt: string | null }).fromAt)).toEqual([null, null]);
  });

  it("같은 DB면 같은 순서로 낸다(결정론)", async () => {
    const db = await createTestDb();
    const p = await paper(db, "P");
    const at = ago(1);
    await db.insert(paperEvents).values([
      { paperId: p.id, kind: "venue_change", title: "P — A 게재 확인", createdAt: at },
      { paperId: p.id, kind: "venue_change", title: "P — B 게재 확인", createdAt: at },
      { paperId: p.id, kind: "rank_change", title: "P — X #2→#1", createdAt: ago(2) },
    ]);
    const a = await collect(db);
    const b = await collect(db);
    expect(a).toHaveLength(3);
    expect(b).toEqual(a);
    expect(a[0].kind).toBe("venue_rank");
    expect((a[0].payload as { line: string }).line).toBe("X #2 → #1"); // 오래된 것 먼저
    // 같은 createdAt의 두 행은 id 오름차순(uuid 비교 = 소문자 16진 문자열의 코드유닛 비교)
    const tied = (await db.select({ id: paperEvents.id }).from(paperEvents).where(eq(paperEvents.createdAt, at))).map((r) => r.id).sort(cmpStr);
    expect(a.slice(1).map((d) => d.key)).toEqual(tied.map((id) => `venue_rank:${p.id}:${id}`));
  });

  it("lookbackStartOf — 여러 종류의 창 중 가장 이른 값, 하나라도 창이 없으면(null) 창 없음", () => {
    expect(lookbackStartOf(["citation_surge", "concept_merge"], NOW)).toEqual(lookbackStart("concept_merge", NOW)); // library 5일 > world 3일
    expect(lookbackStartOf(["citation_surge", "citation_milestone", "venue_rank"], NOW)).toEqual(lookbackStart("venue_rank", NOW));
    expect(lookbackStartOf(["citation_surge", "gap"], NOW)).toBeNull(); // 발견 갈래 — 반감기 없음
  });

  it("되돌아볼 창 = 세 종류 창 중 가장 이른 값(world 셋 다 반감기 3일 → 약 16.9일)", async () => {
    const db = await createTestDb();
    const p = await paper(db, "W");
    await db.insert(paperEvents).values([
      { paperId: p.id, kind: "venue_change", title: "W — 안 게재 확인", createdAt: ago(16) },
      { paperId: p.id, kind: "venue_change", title: "W — 밖 게재 확인", createdAt: ago(18) },
    ]);
    const ds = await collect(db);
    expect(ds.map((d) => (d.payload as { line: string }).line)).toEqual(["안 게재 확인"]);
  });
});

describe("author_profile — 서재 3편 이상 저자 · 마지막 LLM 갱신 이후 변화", () => {
  const snap = (fetchedAt: string, hIndex: number, top: string[]): AuthorProfileSnapshot => ({
    fetchedAt, hIndex, paperCount: 50, citationCount: 1000, truncated: false,
    topCited: top.map((s2Id) => ({ s2Id, arxivId: null, title: `T-${s2Id}`, year: 2024, venue: null, citationCount: 10 })),
    recent: [],
  });
  const BASE_AT = "2026-09-20T00:00:00.000Z";
  async function author(db: TestDb, slug: string, nPapers: number, base: AuthorProfileSnapshot | null, latest: AuthorProfileSnapshot | null) {
    const [a] = await db.insert(authors).values({ name: slug.toUpperCase(), slug, profileSnapshot: latest, profileSnapshotAtRefresh: base }).returning();
    for (let i = 0; i < nPapers; i++) {
      const p = await paper(db, `${slug}-${i}`);
      await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: 0 });
    }
    return a;
  }

  it("h-index·새 논문·상위 10 진입 — 상위 10에 새로 든 논문은 진입으로만 센다 · 2편 저자·비교 기준 없음(firstTime)·변화 없음은 빠진다", async () => {
    const db = await createTestDb();
    const latestAt = new Date(NOW.getTime() - DAY_MS).toISOString();
    const base = snap(BASE_AT, 10, ["a", "b"]);
    const latest = snap(latestAt, 12, ["a", "b", "c"]);
    const ada = await author(db, "ada", 3, base, latest);
    await author(db, "two", 2, base, latest);
    await author(db, "fresh", 3, null, latest);
    await author(db, "same", 3, base, snap(latestAt, 10, ["a", "b"]));

    const ds = only(await collect(db), "author_profile");
    expect(ds).toHaveLength(1);
    expect(ds[0]).toMatchObject({
      key: `author_profile:${ada.id}:${BASE_AT}`, subjectKind: "author", subjectId: ada.id, href: "/authors/ada",
      // c는 새 논문이면서 상위 10 진입 — 같은 논문을 두 번 세지 않는다(newPapers 0 · enteredTop10 1)
      payload: { name: "ADA", hIndexDelta: 2, newPapers: 0, enteredTop10: 1, papers: 3 },
      magnitudeRaw: 2, actor: "system", subjectAlive: true, occurredAt: new Date(latestAt),
    });
    expect(ds[0].paperIds).toHaveLength(3);
  });

  it("h-index 하락만 있으면 카드가 아니다(S2 동일인 정리 잡음) · 하락이 다른 변화와 같이 오면 카드, 크기에는 증가분만", async () => {
    const db = await createTestDb();
    const latestAt = new Date(NOW.getTime() - DAY_MS).toISOString();
    const base = snap(BASE_AT, 10, ["a", "b"]);
    const recent = (ids: string[]) => ids.map((s2Id) => ({ s2Id, arxivId: null, title: `T-${s2Id}`, year: 2025, venue: null, citationCount: 0 }));
    await author(db, "drop", 3, base, snap(latestAt, 8, ["a", "b"]));
    const mixed = await author(db, "mixed", 3, base, { ...snap(latestAt, 9, ["a", "b"]), recent: recent(["n1", "n2"]) });
    const ds = only(await collect(db), "author_profile");
    expect(ds).toHaveLength(1);
    expect(ds[0]).toMatchObject({
      subjectId: mixed.id, payload: { name: "MIXED", hIndexDelta: -1, newPapers: 2, enteredTop10: 0 }, magnitudeRaw: 2,
    });
  });

  it("상위 10 진입만 있으면 크기 바닥 1 · 지금 스냅숏이 창 밖(17일+)이면 빠진다", async () => {
    const db = await createTestDb();
    const base = snap(BASE_AT, 10, ["a", "b"]);
    // 새 논문 없이 상위 10에만 든다: base.recent에 c가 있었다
    const baseWithRecent: AuthorProfileSnapshot = { ...base, recent: [{ s2Id: "c", arxivId: null, title: "T-c", year: 2024, venue: null, citationCount: 1 }] };
    const latestAt = new Date(NOW.getTime() - DAY_MS).toISOString();
    await author(db, "top", 3, baseWithRecent, snap(latestAt, 10, ["a", "b", "c"]));
    await author(db, "stale", 3, base, snap(ago(20).toISOString(), 15, ["a", "b"]));
    const ds = only(await collect(db), "author_profile");
    expect(ds).toHaveLength(1);
    expect(ds[0]).toMatchObject({ payload: { name: "TOP", hIndexDelta: 0, newPapers: 0, enteredTop10: 1 }, magnitudeRaw: 1 });
  });
});

describe("수집기 목록", () => {
  it("WORLD_COLLECTORS의 kinds가 바깥 변화 갈래 4종을 정확히 한 번씩 덮는다", () => {
    const covered = WORLD_COLLECTORS.flatMap((c) => c.kinds).sort();
    const world = KIND_IDS.filter((k) => KIND_META[k].family === "world").sort();
    expect(world).toHaveLength(4);
    expect(covered).toEqual(world);
  });
  it("COLLECTORS는 서재가 바뀜 → 바깥 변화 순서이고 종류가 겹치지 않는다", () => {
    const families = COLLECTORS.flatMap((c) => c.kinds.map((k) => KIND_META[k].family));
    expect(families.indexOf("world")).toBeGreaterThan(families.lastIndexOf("library"));
    const kinds = COLLECTORS.flatMap((c) => c.kinds);
    expect(new Set(kinds).size).toBe(kinds.length);
  });
});
