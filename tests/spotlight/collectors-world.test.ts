/**
 * 수집기 — 바깥 변화 4종(홈 스포트라이트 스펙 §3 world 4행). paper_events 한 질의가 surge·milestone·venue_rank를 내고,
 * author_profile은 서재 3편 이상 저자의 스포트라이트 자체 기준선 이후 스냅숏 차이다(기준선은 첫 회차에 삼고, 연속으로 전한 지
 * 창이 지나고 지금 스냅숏까지 전한 뒤에 옮기며, s2 id가 바뀌면 새로 삼는다). absorbed_duplicate는 카드가 아니다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import {
  authors, citations, paperAuthors, paperEvents, papers, spotlightAuthorBaselines, type AuthorProfileSnapshot,
} from "@/db/schema";
import { DAY_MS, buildCollectCtx, lookbackStart, lookbackStartOf } from "@/spotlight/collectors/ctx";
import { WORLD_COLLECTORS, eventLine } from "@/spotlight/collectors/world";
import { filterDrafts } from "@/spotlight/filters";
import { COLLECTORS } from "@/spotlight/collectors";
import { KIND_IDS, KIND_META, type KindId } from "@/spotlight/kinds";
import type { CardDraft } from "@/spotlight/types";
import { cmpStr } from "@/lib/cmp";

const NOW = new Date();
const ago = (days: number) => new Date(NOW.getTime() - days * DAY_MS);

async function collect(db: TestDb, now: Date = NOW): Promise<CardDraft[]> {
  const ctx = await buildCollectCtx(db, now);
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

  it("출처 지정의 원천이 LLM(detail.source='llm')이면 byLlm·actor llm — 그 밖 원천·원천 없는 행은 키 없음·system", async () => {
    const db = await createTestDb();
    const p = await paper(db, "P");
    const [llm] = await db.insert(paperEvents).values({
      paperId: p.id, kind: "venue_change", title: "P — ICML 2023 게재 확인", detail: { source: "llm", toVenueId: "v" }, createdAt: ago(1),
    }).returning();
    const [s2] = await db.insert(paperEvents).values({
      paperId: p.id, kind: "venue_change", title: "P — NeurIPS 2022 게재 확인", detail: { source: "s2" }, createdAt: ago(2),
    }).returning();
    const [rank] = await db.insert(paperEvents).values({
      paperId: p.id, kind: "rank_change", title: "P — X #2→#1", detail: { source: "llm" }, createdAt: ago(3), // 순위 소식은 원천을 읽지 않는다
    }).returning();
    const byKey = new Map((await collect(db)).map((d) => [d.key, d]));
    expect(byKey.get(`venue_rank:${p.id}:${llm.id}`)).toMatchObject({
      actor: "llm", payload: { title: "P", line: "ICML 2023 게재 확인", citedInLibrary: 0, byLlm: true },
    });
    for (const id of [s2.id, rank.id]) {
      const d = byKey.get(`venue_rank:${p.id}:${id}`)!;
      expect(d.actor).toBe("system");
      expect(d.payload).not.toHaveProperty("byLlm");
    }
  });

  it("사람이 직접 한 출처 지정(detail.source='user')은 actor user — 거르기가 'user'로 빼서 카드가 되지 않는다 · LLM·S2 소식은 남는다", async () => {
    const db = await createTestDb();
    const p = await paper(db, "P");
    const [user] = await db.insert(paperEvents).values({
      paperId: p.id, kind: "venue_change", title: "P — TMLR 2024 게재 확인", detail: { source: "user", toVenueId: "v" }, createdAt: ago(1),
    }).returning();
    const [llm] = await db.insert(paperEvents).values({
      paperId: p.id, kind: "venue_change", title: "P — ICML 2023 게재 확인", detail: { source: "llm" }, createdAt: ago(1),
    }).returning();
    const [s2] = await db.insert(paperEvents).values({
      paperId: p.id, kind: "venue_change", title: "P — NeurIPS 2022 게재 확인", detail: { source: "s2" }, createdAt: ago(2),
    }).returning();
    const ds = await collect(db);
    const userKey = `venue_rank:${p.id}:${user.id}`;
    expect(ds.find((d) => d.key === userKey)).toMatchObject({ actor: "user" });
    expect(ds.find((d) => d.key === userKey)!.payload).not.toHaveProperty("byLlm");
    const { kept, dropped } = filterDrafts(ds);
    expect(dropped).toEqual([{ key: userKey, why: "user" }]);
    expect(kept.map((d) => [d.key, d.actor]).sort()).toEqual([
      [`venue_rank:${p.id}:${llm.id}`, "llm"], [`venue_rank:${p.id}:${s2.id}`, "system"],
    ].sort());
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
    expect(lookbackStartOf(["citation_surge", "weekly_pick"], NOW)).toBeNull(); // 발견 갈래 — 반감기 없음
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

describe("author_profile — 서재 3편 이상 저자 · 스포트라이트 자체 기준선(spotlight_author_baselines) 이후 변화", () => {
  const snap = (fetchedAt: string, hIndex: number, top: string[]): AuthorProfileSnapshot => ({
    fetchedAt, hIndex, paperCount: 50, citationCount: 1000, truncated: false,
    topCited: top.map((s2Id) => ({ s2Id, arxivId: null, title: `T-${s2Id}`, year: 2024, venue: null, citationCount: 10 })),
    recent: [],
  });
  const BASE_AT = "2026-09-20T00:00:00.000Z";
  const at = (days: number) => ago(days).toISOString();
  // profile_snapshot_at_refresh는 늘 null — 수집기가 그 열을 읽지 않는다(옛 조건이 사라졌음을 아래 한 건이 따로 핀).
  async function author(db: TestDb, slug: string, nPapers: number, latest: AuthorProfileSnapshot | null, s2AuthorId: string | null = null) {
    const [a] = await db.insert(authors).values({ name: slug.toUpperCase(), slug, s2AuthorId, profileSnapshot: latest }).returning();
    for (let i = 0; i < nPapers; i++) {
      const p = await paper(db, `${slug}-${i}`);
      await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: 0 });
    }
    return a;
  }
  async function baseline(
    db: TestDb, authorId: string, base: AuthorProfileSnapshot, s2AuthorId: string | null = null,
    marks: { notedAt?: Date | null; reportedAt?: Date | null } = {},
  ) {
    await db.insert(spotlightAuthorBaselines).values({ authorId, s2AuthorId, snapshot: base, takenAt: new Date(base.fetchedAt), ...marks });
  }
  async function baselineOf(db: TestDb, authorId: string) {
    const [b] = await db.select().from(spotlightAuthorBaselines).where(eq(spotlightAuthorBaselines.authorId, authorId));
    return b;
  }
  const setSnap = (db: TestDb, authorId: string, s: AuthorProfileSnapshot) =>
    db.update(authors).set({ profileSnapshot: s }).where(eq(authors.id, authorId));
  const profileCards = async (db: TestDb, now: Date = NOW) => only(await collect(db, now), "author_profile");

  it("h-index·새 논문·상위 10 진입 — 상위 10에 새로 든 논문은 진입으로만 센다 · 2편 저자·변화 없음은 빠진다", async () => {
    const db = await createTestDb();
    const latestAt = at(1);
    const base = snap(BASE_AT, 10, ["a", "b"]);
    const latest = snap(latestAt, 12, ["a", "b", "c"]);
    const ada = await author(db, "ada", 3, latest);
    await baseline(db, ada.id, base);
    const two = await author(db, "two", 2, latest);
    await baseline(db, two.id, base);
    const same = await author(db, "same", 3, snap(latestAt, 10, ["a", "b"]));
    await baseline(db, same.id, base);

    const ds = await profileCards(db);
    expect(ds).toHaveLength(1);
    expect(ds[0]).toMatchObject({
      key: `author_profile:${ada.id}:${BASE_AT}`, subjectKind: "author", subjectId: ada.id, href: "/authors/ada",
      // c는 새 논문이면서 상위 10 진입 — 같은 논문을 두 번 세지 않는다(newPapers 0 · enteredTop10 1)
      payload: { name: "ADA", hIndexDelta: 2, newPapers: 0, enteredTop10: 1, papers: 3 },
      magnitudeRaw: 2, actor: "system", subjectAlive: true, occurredAt: new Date(latestAt),
    });
    expect(ds[0].paperIds).toHaveLength(3);
    // 변화 없음 → 기준은 옮기지 않는다
    expect((await baselineOf(db, same.id)).takenAt).toEqual(new Date(BASE_AT));
  });

  it("h-index 하락만 있으면 카드가 아니다(S2 동일인 정리 잡음) · 하락이 다른 변화와 같이 오면 카드, 크기에는 증가분만", async () => {
    const db = await createTestDb();
    const latestAt = at(1);
    const base = snap(BASE_AT, 10, ["a", "b"]);
    const recent = (ids: string[]) => ids.map((s2Id) => ({ s2Id, arxivId: null, title: `T-${s2Id}`, year: 2025, venue: null, citationCount: 0 }));
    const drop = await author(db, "drop", 3, snap(latestAt, 8, ["a", "b"]));
    await baseline(db, drop.id, base);
    const mixed = await author(db, "mixed", 3, { ...snap(latestAt, 9, ["a", "b"]), recent: recent(["n1", "n2"]) });
    await baseline(db, mixed.id, base);
    const ds = await profileCards(db);
    expect(ds).toHaveLength(1);
    expect(ds[0]).toMatchObject({
      subjectId: mixed.id, payload: { name: "MIXED", hIndexDelta: -1, newPapers: 2, enteredTop10: 0 }, magnitudeRaw: 2,
    });
    // 하락만 — 기준을 옮기지 않는다(하락 뒤 복원이 "증가"로 보이지 않게)
    expect((await baselineOf(db, drop.id)).snapshot.hIndex).toBe(10);
  });

  it("상위 10 진입만 있으면 크기 바닥 1 · 지금 스냅숏이 창 밖(17일+)이면 빠진다", async () => {
    const db = await createTestDb();
    const base = snap(BASE_AT, 10, ["a", "b"]);
    // 새 논문 없이 상위 10에만 든다: base.recent에 c가 있었다
    const baseWithRecent: AuthorProfileSnapshot = { ...base, recent: [{ s2Id: "c", arxivId: null, title: "T-c", year: 2024, venue: null, citationCount: 1 }] };
    const top = await author(db, "top", 3, snap(at(1), 10, ["a", "b", "c"]));
    await baseline(db, top.id, baseWithRecent);
    const stale = await author(db, "stale", 3, snap(at(20), 15, ["a", "b"]));
    const staleBase = snap(at(30), 10, ["a", "b"]); // 지금 스냅숏(20일 전)보다 앞선 기준 — 같은 스냅숏 갈래로 새지 않게
    await baseline(db, stale.id, staleBase, null, { notedAt: ago(5), reportedAt: ago(25) });
    const ds = await profileCards(db);
    expect(ds).toHaveLength(1);
    expect(ds[0]).toMatchObject({ payload: { name: "TOP", hIndexDelta: 0, newPapers: 0, enteredTop10: 1 }, magnitudeRaw: 1 });
    // 창 밖이라 빠진 회차는 "전하지 않은 회차" — 기준은 그대로, 연속(notedAt)만 끊긴다
    expect(await baselineOf(db, stale.id)).toMatchObject({ takenAt: new Date(staleBase.fetchedAt), notedAt: null });
  });

  it("첫 회차 — 기준선이 없으면 카드 없이 지금 스냅숏을 기준으로 삼는다 · 다음 회차의 상향 변화가 그 기준의 키로 카드가 된다", async () => {
    const db = await createTestDb();
    const s1 = snap(at(2), 10, ["a", "b"]);
    const ada = await author(db, "ada", 3, s1, "S2-ada");
    expect(await profileCards(db)).toEqual([]);
    expect(await baselineOf(db, ada.id)).toMatchObject({
      s2AuthorId: "S2-ada", snapshot: s1, takenAt: new Date(s1.fetchedAt), notedAt: null, reportedAt: null, updatedAt: NOW,
    });

    const s2 = snap(at(1), 12, ["a", "b"]);
    await setSnap(db, ada.id, s2);
    const ds = await profileCards(db);
    expect(ds).toHaveLength(1);
    expect(ds[0]).toMatchObject({ key: `author_profile:${ada.id}:${s1.fetchedAt}`, payload: { hIndexDelta: 2 }, magnitudeRaw: 2 });
    // 전하는 동안 기준은 그대로 — 처음 전한 회차와 실은 스냅숏만 적는다
    expect(await baselineOf(db, ada.id)).toMatchObject({
      snapshot: s1, takenAt: new Date(s1.fetchedAt), notedAt: NOW, reportedAt: new Date(s2.fetchedAt),
    });
  });

  it("기준 이동 — 연속으로 전한 지 창(≈16.9일)이 지나고 지금 스냅숏까지 전했으면 옮긴다 · 그 뒤의 변화는 새 키", async () => {
    const db = await createTestDb();
    const T0 = ago(40); // 회차 시각들을 과거에 둔다 — 마지막 회차(+32일)도 지금보다 앞
    const day = (n: number) => new Date(T0.getTime() + n * DAY_MS);
    const harvest = (n: number) => new Date(day(n).getTime() - 3_600_000).toISOString(); // 회차 1시간 전 수확
    const f1 = harvest(0);
    const f2 = harvest(7);
    const f4 = harvest(14);
    const f6 = harvest(32);
    const ada = await author(db, "ada", 3, snap(f1, 10, ["a", "b"]));
    const keyOf = (takenAt: string) => `author_profile:${ada.id}:${takenAt}`;
    const deltas = (ds: CardDraft[]) => ds.map((d) => [d.key, (d.payload as { hIndexDelta: number }).hIndexDelta]);

    // 회차1 — 기준만 삼는다
    expect(await profileCards(db, day(0))).toEqual([]);
    // 회차2(+7일) h+2 — 처음 전한다
    await setSnap(db, ada.id, snap(f2, 12, ["a", "b"]));
    expect(deltas(await profileCards(db, day(7)))).toEqual([[keyOf(f1), 2]]);
    expect(await baselineOf(db, ada.id)).toMatchObject({ takenAt: new Date(f1), notedAt: day(7), reportedAt: new Date(f2) });
    // 회차3(+8일) 같은 스냅숏 — 다시 낸다, 기준선은 손대지 않는다
    const before3 = await baselineOf(db, ada.id);
    expect(deltas(await profileCards(db, day(8)))).toEqual([[keyOf(f1), 2]]);
    expect(await baselineOf(db, ada.id)).toEqual(before3);
    // 회차4(+14일) 새 수확 h+3 — 같은 키의 재료만 갱신, 연속 시작(notedAt)은 그대로
    await setSnap(db, ada.id, snap(f4, 13, ["a", "b"]));
    expect(deltas(await profileCards(db, day(14)))).toEqual([[keyOf(f1), 3]]);
    expect(await baselineOf(db, ada.id)).toMatchObject({ takenAt: new Date(f1), notedAt: day(7), reportedAt: new Date(f4) });
    // 회차5(+25일) 같은 스냅숏 — notedAt이 18일 전(창 밖)이고 지금 스냅숏은 이미 전했다 → 옮기고 카드 없음
    expect(await profileCards(db, day(25))).toEqual([]);
    expect(await baselineOf(db, ada.id)).toMatchObject({
      snapshot: snap(f4, 13, ["a", "b"]), takenAt: new Date(f4), notedAt: null, reportedAt: null, updatedAt: day(25),
    });
    // 회차6(+32일) h+1 — 새 기준의 키로
    await setSnap(db, ada.id, snap(f6, 14, ["a", "b"]));
    expect(deltas(await profileCards(db, day(32)))).toEqual([[keyOf(f4), 1]]);
  });

  it("창이 지났어도 지금 스냅숏을 아직 안 전했으면(수확 직후 회차) 옮기지 않고 초안을 낸다 — 반감기만큼 실은 뒤에 옮긴다", async () => {
    const db = await createTestDb();
    const base = snap(at(30), 10, ["a", "b"]);
    const latest = snap(at(1), 13, ["a", "b"]);
    const ada = await author(db, "ada", 3, latest);
    await baseline(db, ada.id, base, null, { notedAt: ago(20), reportedAt: ago(21) });
    const ds = await profileCards(db);
    expect(ds.map((d) => d.key)).toEqual([`author_profile:${ada.id}:${base.fetchedAt}`]);
    expect(ds[0].payload).toMatchObject({ hIndexDelta: 3 }); // 막 들어온 증분이 전해진다
    expect(await baselineOf(db, ada.id)).toMatchObject({
      takenAt: new Date(base.fetchedAt), notedAt: ago(20), reportedAt: new Date(latest.fetchedAt),
    });

    // 다음 날(스냅숏 2일째): 전했지만 반감기(3일)만큼 싣지 않았다 — 아직 옮기지 않고 같은 키로 다시 낸다
    const next = new Date(NOW.getTime() + DAY_MS);
    expect((await profileCards(db, next)).map((d) => d.key)).toEqual([`author_profile:${ada.id}:${base.fetchedAt}`]);
    expect(await baselineOf(db, ada.id)).toMatchObject({ takenAt: new Date(base.fetchedAt), notedAt: ago(20) });
    // 스냅숏 4일째: 반감기를 넘겨 실었다 — 옮긴다
    const later = new Date(NOW.getTime() + 3 * DAY_MS);
    expect(await profileCards(db, later)).toEqual([]);
    expect(await baselineOf(db, ada.id)).toMatchObject({ takenAt: new Date(latest.fetchedAt), notedAt: null, reportedAt: null });
  });

  it("상향 변화가 없는 회차(하락만 포함)는 연속을 끊는다(notedAt null, 기준 유지) · 그 뒤 상승이면 같은 키로 다시 전하며 창을 새로 센다", async () => {
    const db = await createTestDb();
    const base = snap(at(10), 10, ["a", "b"]);
    const ada = await author(db, "ada", 3, snap(at(2), 8, ["a", "b"])); // 하락만
    await baseline(db, ada.id, base, null, { notedAt: ago(5), reportedAt: ago(6) });
    expect(await profileCards(db)).toEqual([]);
    expect(await baselineOf(db, ada.id)).toMatchObject({ takenAt: new Date(base.fetchedAt), notedAt: null, updatedAt: NOW });

    const up = snap(at(1), 12, ["a", "b"]);
    await setSnap(db, ada.id, up);
    expect((await profileCards(db)).map((d) => d.key)).toEqual([`author_profile:${ada.id}:${base.fetchedAt}`]);
    expect(await baselineOf(db, ada.id)).toMatchObject({
      takenAt: new Date(base.fetchedAt), notedAt: NOW, reportedAt: new Date(up.fetchedAt),
    });
  });

  it("s2_author_id가 기준선과 다르면(정체성 교정 — 남의 스냅숏) 기준을 지금으로 교체하고 카드 없음", async () => {
    const db = await createTestDb();
    const latest = snap(at(1), 30, ["x", "y"]);
    const ada = await author(db, "ada", 3, latest, "S2-new");
    await baseline(db, ada.id, snap(BASE_AT, 10, ["a", "b"]), "S2-old");
    expect(await profileCards(db)).toEqual([]);
    expect(await baselineOf(db, ada.id)).toMatchObject({ s2AuthorId: "S2-new", snapshot: latest, takenAt: new Date(latest.fetchedAt) });
  });

  it("같은 스냅숏(fetchedAt ≤ 기준)의 재수집은 아무것도 바꾸지 않는다", async () => {
    const db = await createTestDb();
    const ada = await author(db, "ada", 3, snap(at(1), 10, ["a", "b"]));
    expect(await profileCards(db)).toEqual([]); // 첫 회차 — 기준을 삼는다
    const first = await baselineOf(db, ada.id);
    expect(await profileCards(db)).toEqual([]);
    expect(await baselineOf(db, ada.id)).toEqual(first); // updated_at까지 그대로 — 쓰지 않았다
  });

  it("profile_snapshot_at_refresh와 무관하다 — 그 열이 null이어도 카드가 나고, 값이 있어도 비교 기준이 아니다", async () => {
    const db = await createTestDb();
    const base = snap(BASE_AT, 10, ["a", "b"]);
    const latest = snap(at(1), 12, ["a", "b"]);
    const ada = await author(db, "ada", 3, latest);
    await baseline(db, ada.id, base);
    // 지금과 같은 스냅숏을 갱신 기준으로 둔 저자 — 옛 규칙이면 변화 없음
    const bob = await author(db, "bob", 3, latest);
    await db.update(authors).set({ profileSnapshotAtRefresh: latest }).where(eq(authors.id, bob.id));
    await baseline(db, bob.id, base);
    const ds = await profileCards(db);
    expect(ds.map((d) => d.subjectId)).toEqual([ada.id, bob.id]); // slug 순
    expect(ds.map((d) => d.key)).toEqual([`author_profile:${ada.id}:${BASE_AT}`, `author_profile:${bob.id}:${BASE_AT}`]);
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
