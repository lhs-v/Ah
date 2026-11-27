/**
 * 스포트라이트 저장소(스펙 §2 표 3개 · 잡 spotlight의 저장 규칙) — PGlite.
 * - 0059가 표 3개를 만들고, text enum이 kinds.ts 정본과 같다
 * - upsertCards: 멱등(키 중복 없음) · 노출 칸(seen_count·last_seen_at·clicked_at)과 dismissed를 건드리지 않는다 · expired는 되살린다
 * - expireMissing: 넘긴 kinds 안의 active만 닫는다(실패한 수집기의 종류는 빠져 온다) · dismissed 유지(includeDismissed면 같이 닫는다)
 * - purgeExpired: before보다 오래 닫혀 있던 expired 행만 지운다
 * - markSeen·markClicked·setCardStatus·getCard: 형식이 틀린 id는 DB에 묻지 않는다(uuid 캐스트 500 방지)
 * - bumpPref: ×0.5·×1.5 누적, 0.25~2.0 clamp · bumpVisit 누적 · bumpPaperTabVisit(논문 탭 열람) 누적 · resetRecords
 */
import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { entityVisits, paperTabVisits, spotlightCards, spotlightPrefs } from "@/db/schema";
import { PAPER_TABS } from "@/papers/tabs";
import { createTestDb, type TestDb } from "../helpers/db";
import { CARD_STATUSES, FAMILIES, KIND_IDS, KIND_META, SUBJECT_KINDS, type KindId } from "@/spotlight/kinds";
import type { ScoredDraft } from "@/spotlight/types";
import { nextPref } from "@/spotlight/score";
import {
  bumpPaperTabVisit, bumpPref, bumpVisit, clearPref, expireByKeys, expireCards, expireMissing, getCard, listCards, loadPrefs, loadVisits,
  loadPaperTabVisits, markClicked, markSeen, purgeExpired, resetRecords, setCardStatus, upsertCards, visitKey,
} from "@/spotlight/store";

const T1 = new Date("2026-10-01T00:00:00Z");
const T2 = new Date("2026-10-02T00:00:00Z");
const T3 = new Date("2026-10-03T00:00:00Z");

function draft(key: string, kind: KindId, over: Partial<ScoredDraft> = {}): ScoredDraft {
  return {
    key, kind, family: KIND_META[kind].family, subjectKind: "paper", subjectId: randomUUID(),
    payload: { title: key, citedInLibrary: 3, citations: null }, href: `/papers/${key}`, anchorKey: null,
    occurredAt: T1, magnitudeRaw: 3, verify: 1, paperIds: [], actor: "system", subjectAlive: true,
    factors: { kind: KIND_META[kind].base, magnitude: 1, rarity: 1, distance: 1, verify: 1 },
    baseScore: 0.5,
    ...over,
  };
}
const all = (db: TestDb) => listCards(db, { statuses: [...CARD_STATUSES] });
const byKey = async (db: TestDb, key: string) => (await all(db)).find((c) => c.key === key)!;

describe("표 3개(0059)", () => {
  it("text enum = kinds.ts 정본", () => {
    expect([...spotlightCards.kind.enumValues]).toEqual([...KIND_IDS]);
    expect([...spotlightCards.family.enumValues]).toEqual([...FAMILIES]);
    expect([...spotlightCards.subjectKind.enumValues]).toEqual([...SUBJECT_KINDS]);
    expect([...spotlightCards.status.enumValues]).toEqual([...CARD_STATUSES]);
    expect([...spotlightPrefs.kind.enumValues]).toEqual([...KIND_IDS]);
    expect([...entityVisits.entityKind.enumValues]).toEqual([...SUBJECT_KINDS]);
    expect([...paperTabVisits.tab.enumValues]).toEqual([...PAPER_TABS]); // 논문 탭 열람(0080) — 탭 어휘 정본 @/papers/tabs
  });

  it("기본값(active·노출 0) · key 유일 · prefs 기본 배수 1", async () => {
    const db = await createTestDb();
    const row = {
      key: "unopened_hub:x:1", kind: "unopened_hub" as const, family: "discovery" as const, subjectKind: "external" as const,
      payload: { title: "X", citedInLibrary: 2, citations: null }, href: "/recommend", occurredAt: T1,
      factors: { kind: 0.6, magnitude: 1, rarity: 1, distance: 1, verify: 1 }, baseScore: 0.5,
    };
    const [r] = await db.insert(spotlightCards).values(row).returning();
    expect(r).toMatchObject({ status: "active", seenCount: 0, lastSeenAt: null, clickedAt: null, subjectId: null, anchorKey: null });
    await expect(db.insert(spotlightCards).values(row)).rejects.toThrow();
    const [p] = await db.insert(spotlightPrefs).values({ kind: "unopened_hub" }).returning();
    expect(p.multiplier).toBe(1);
  });
});

describe("upsertCards", () => {
  it("멱등 — 두 번째 회차는 updated, 행 수 그대로", async () => {
    const db = await createTestDb();
    const ds = [draft("unopened_hub:a:1", "unopened_hub"), draft("citation_surge:b:1", "citation_surge")];
    expect(await upsertCards(db, ds, T1)).toEqual({ inserted: 2, updated: 0 });
    expect(await upsertCards(db, ds, T2)).toEqual({ inserted: 0, updated: 2 });
    expect(await all(db)).toHaveLength(2);
  });

  it("노출 칸 보존 · 재료·요인·시각 갱신 · created_at 유지", async () => {
    const db = await createTestDb();
    await upsertCards(db, [draft("unopened_hub:a:1", "unopened_hub")], T1);
    const before = await byKey(db, "unopened_hub:a:1");
    await markSeen(db, [before.id], T2);
    await markClicked(db, before.id, T2);
    await upsertCards(db, [draft("unopened_hub:a:1", "unopened_hub", {
      payload: { title: "a2", citedInLibrary: 9, citations: null }, occurredAt: T2, baseScore: 0.75,
      factors: { kind: 0.6, magnitude: 1.5, rarity: 1, distance: 1, verify: 1 },
    })], T3);
    const after = await byKey(db, "unopened_hub:a:1");
    expect(after).toMatchObject({
      id: before.id, seenCount: 1, lastSeenAt: T2, clickedAt: T2,
      payload: { title: "a2", citedInLibrary: 9, citations: null }, occurredAt: T2, baseScore: 0.75, status: "active",
      createdAt: T1, updatedAt: T3,
    });
    expect(after.factors.magnitude).toBe(1.5);
  });

  it("dismissed는 유지 · expired는 되살린다", async () => {
    const db = await createTestDb();
    await upsertCards(db, [draft("unopened_hub:a:1", "unopened_hub"), draft("unopened_hub:b:1", "unopened_hub")], T1);
    expect(await setCardStatus(db, (await byKey(db, "unopened_hub:a:1")).id, "dismissed")).toBe(true);
    expect(await expireMissing(db, ["unopened_hub:a:1"], ["unopened_hub"], T2)).toBe(1); // b만 닫힌다(a는 dismissed라 active가 아니다)
    expect((await byKey(db, "unopened_hub:b:1")).status).toBe("expired");
    await upsertCards(db, [draft("unopened_hub:a:1", "unopened_hub"), draft("unopened_hub:b:1", "unopened_hub")], T3);
    expect((await byKey(db, "unopened_hub:a:1")).status).toBe("dismissed");
    expect((await byKey(db, "unopened_hub:b:1")).status).toBe("active");
  });

  // 리뷰 I1: author_profile은 키가 비교 기준 시각으로 고정인데 occurredAt(최신 스냅숏 시각)이 매주 앞으로 온다 —
  // 한 번의 변화가 영영 새 소식으로 남지 않게, 재료가 같으면 일어난 시각은 처음 것이다.
  it("일어난 시각 — 재료가 같으면 처음 것 유지 · 재료가 바뀌면 새 시각", async () => {
    const db = await createTestDb();
    await upsertCards(db, [draft("author_profile:a:1", "author_profile", { occurredAt: T1 })], T1);
    await upsertCards(db, [draft("author_profile:a:1", "author_profile", { occurredAt: T2 })], T2);
    expect(await byKey(db, "author_profile:a:1")).toMatchObject({ occurredAt: T1, updatedAt: T2 });
    await upsertCards(db, [draft("author_profile:a:1", "author_profile", { occurredAt: T3, payload: { title: "a2", citedInLibrary: 3, citations: null } })], T3);
    expect((await byKey(db, "author_profile:a:1")).occurredAt).toEqual(T3);
  });

  it("일어난 시각 — expired에서 되살아나면 재료가 같아도 새 시각(다시 일어난 일)", async () => {
    const db = await createTestDb();
    await upsertCards(db, [draft("unopened_hub:a:1", "unopened_hub", { occurredAt: T1 })], T1);
    await expireMissing(db, [], ["unopened_hub"], T2);
    await upsertCards(db, [draft("unopened_hub:a:1", "unopened_hub", { occurredAt: T3 })], T3);
    expect(await byKey(db, "unopened_hub:a:1")).toMatchObject({ status: "active", occurredAt: T3 });
  });

  // 2026-11-27 회차 실패: 카드 4,816장을 INSERT 한 문장에 실었다. 카드 한 장에 값 14개 + 문장에 1개(갱신 시각)라 4,681장부터 값이 65,534개를
  // 넘고, 드라이버(postgres.js)가 "Max number of parameters (65534) exceeded"로 막았다(12:48 마지막 성공 4,678장). 문장마다 나눠 넣는다 —
  // 한 묶음(트랜잭션)이라 홈은 다 끝난 상태만 본다. PGlite도 값 개수 칸이 16비트라 같은 문장에서 실패한다.
  it("카드가 한 문장의 값 한도(4,680장)를 넘어도 저장한다 — 나눠 넣기 · 두 번째 회차는 전부 updated", async () => {
    const db = await createTestDb();
    const many = Array.from({ length: 5000 }, (_, i) => draft(`unopened_hub:${i}:1`, "unopened_hub"));
    expect(await upsertCards(db, many, T1)).toEqual({ inserted: 5000, updated: 0 });
    expect(await upsertCards(db, many, T2)).toEqual({ inserted: 0, updated: 5000 });
    expect(await all(db)).toHaveLength(5000);
  }, 120_000);

  it("빈 입력은 0 · 같은 키가 두 번 오면 뒤의 것", async () => {
    const db = await createTestDb();
    expect(await upsertCards(db, [], T1)).toEqual({ inserted: 0, updated: 0 });
    expect(await upsertCards(db, [draft("unopened_hub:a:1", "unopened_hub", { href: "/1" }), draft("unopened_hub:a:1", "unopened_hub", { href: "/2" })], T1))
      .toEqual({ inserted: 1, updated: 0 });
    expect((await byKey(db, "unopened_hub:a:1")).href).toBe("/2");
  });
});

describe("expireMissing", () => {
  it("kinds 범위의 active만 · keepKeys 제외 · 빈 kinds는 0", async () => {
    const db = await createTestDb();
    await upsertCards(db, [
      draft("unopened_hub:a:1", "unopened_hub"), draft("unopened_hub:b:1", "unopened_hub"), draft("citation_surge:c:1", "citation_surge"),
    ], T1);
    expect(await expireMissing(db, ["unopened_hub:a:1"], [], T2)).toBe(0);
    // citation_surge 수집기가 실패한 회차 — 그 종류는 kinds에서 빠져 오므로 c는 그대로다
    expect(await expireMissing(db, ["unopened_hub:a:1"], ["unopened_hub"], T2)).toBe(1);
    expect((await byKey(db, "unopened_hub:a:1")).status).toBe("active");
    expect(await byKey(db, "unopened_hub:b:1")).toMatchObject({ status: "expired", updatedAt: T2 });
    expect((await byKey(db, "citation_surge:c:1")).status).toBe("active");
    expect(await expireMissing(db, [], ["unopened_hub", "citation_surge"], T3)).toBe(2); // 이미 expired인 b는 다시 세지 않는다
  });

  it("expireCards — 지정한 숨긴 카드만 닫는다(active·expired는 건드리지 않는다) · expireMissing은 숨긴 카드를 닫지 않는다", async () => {
    const db = await createTestDb();
    await upsertCards(db, [draft("unopened_hub:a:1", "unopened_hub"), draft("unopened_hub:b:1", "unopened_hub"), draft("unopened_hub:c:1", "unopened_hub")], T1);
    for (const k of ["unopened_hub:a:1", "unopened_hub:b:1"]) await setCardStatus(db, (await byKey(db, k)).id, "dismissed");
    expect(await expireMissing(db, ["unopened_hub:c:1"], ["unopened_hub"], T2)).toBe(0); // 숨긴 a·b는 그대로
    const a = await byKey(db, "unopened_hub:a:1");
    const c = await byKey(db, "unopened_hub:c:1");
    expect(await expireCards(db, [a.id, c.id], T2)).toBe(1); // c는 active라 닫지 않는다
    expect(await byKey(db, "unopened_hub:a:1")).toMatchObject({ status: "expired", updatedAt: T2 });
    expect((await byKey(db, "unopened_hub:b:1")).status).toBe("dismissed");
    expect((await byKey(db, "unopened_hub:c:1")).status).toBe("active");
    expect(await expireCards(db, [], T2)).toBe(0);
  });
});

// 재료가 사라진 카드를 키로 닫는다(출처 지정 해제가 소식을 지울 때 — src/ingest/venues.ts unassignVenueByUser).
describe("expireByKeys", () => {
  it("넘긴 키의 active·dismissed를 expired로, 다른 키는 그대로, 빈 목록은 0", async () => {
    const db = await createTestDb();
    await upsertCards(db, [draft("venue_rank:a:1", "venue_rank"), draft("venue_rank:b:2", "venue_rank"), draft("venue_rank:c:3", "venue_rank")], T1);
    await setCardStatus(db, (await byKey(db, "venue_rank:b:2")).id, "dismissed");
    expect(await expireByKeys(db, [], T2)).toBe(0);
    expect(await expireByKeys(db, ["venue_rank:a:1", "venue_rank:b:2", "venue_rank:zz:9"], T2)).toBe(2);
    expect((await byKey(db, "venue_rank:a:1")).status).toBe("expired");
    expect((await byKey(db, "venue_rank:b:2")).status).toBe("expired");
    expect((await byKey(db, "venue_rank:c:3")).status).toBe("active");
  });
});

describe("purgeExpired", () => {
  it("before보다 오래 닫힌 expired만 지운다 — 최근 expired·오래된 active·dismissed는 남는다 · 반환 = 지운 행 수", async () => {
    const db = await createTestDb();
    await upsertCards(db, [
      draft("unopened_hub:old:1", "unopened_hub"), draft("unopened_hub:new:1", "unopened_hub"), draft("unopened_hub:live:1", "unopened_hub"), draft("unopened_hub:hid:1", "unopened_hub"),
    ], T1);
    await setCardStatus(db, (await byKey(db, "unopened_hub:hid:1")).id, "dismissed");
    await expireMissing(db, ["unopened_hub:new:1", "unopened_hub:live:1"], ["unopened_hub"], T1); // old만 T1에 닫힌다
    await expireMissing(db, ["unopened_hub:live:1"], ["unopened_hub"], T3); // new는 T3에 닫힌다
    expect(await purgeExpired(db, T2)).toBe(1);
    expect((await all(db)).map((c) => c.key).sort()).toEqual(["unopened_hub:hid:1", "unopened_hub:live:1", "unopened_hub:new:1"]);
    expect(await purgeExpired(db, T2)).toBe(0);
  });
});

describe("노출·클릭·상태·읽기", () => {
  it("markSeen — 누적 · 한 호출 안의 중복 id는 1회 · 형식 오류 id는 무시", async () => {
    const db = await createTestDb();
    await upsertCards(db, [draft("unopened_hub:a:1", "unopened_hub"), draft("unopened_hub:b:1", "unopened_hub")], T1);
    const a = await byKey(db, "unopened_hub:a:1");
    const b = await byKey(db, "unopened_hub:b:1");
    expect(await markSeen(db, [a.id, a.id, b.id, "not-a-uuid"], T2)).toBe(2);
    expect(await markSeen(db, [a.id], T3)).toBe(1);
    expect(await byKey(db, "unopened_hub:a:1")).toMatchObject({ seenCount: 2, lastSeenAt: T3 });
    expect(await byKey(db, "unopened_hub:b:1")).toMatchObject({ seenCount: 1, lastSeenAt: T2 });
    expect(await markSeen(db, [], T3)).toBe(0);
    expect(await markSeen(db, ["bad"], T3)).toBe(0);
  });

  it("markClicked · getCard · setCardStatus — 없는 id·형식 오류는 false/null", async () => {
    const db = await createTestDb();
    await upsertCards(db, [draft("unopened_hub:a:1", "unopened_hub")], T1);
    const a = await byKey(db, "unopened_hub:a:1");
    expect(await markClicked(db, a.id, T2)).toBe(true);
    expect(await getCard(db, a.id)).toMatchObject({ key: "unopened_hub:a:1", clickedAt: T2, kind: "unopened_hub", family: "discovery" });
    for (const id of [randomUUID(), "bad"]) {
      expect(await markClicked(db, id, T2)).toBe(false);
      expect(await getCard(db, id)).toBeNull();
      expect(await setCardStatus(db, id, "dismissed")).toBe(false);
    }
    expect(await setCardStatus(db, a.id, "dismissed")).toBe(true);
    expect((await getCard(db, a.id))!.status).toBe("dismissed");
    expect(await setCardStatus(db, a.id, "active")).toBe(true);
    expect((await getCard(db, a.id))!.status).toBe("active");
  });

  it("listCards — 기본 active만 · statuses로 넓힌다", async () => {
    const db = await createTestDb();
    await upsertCards(db, [draft("unopened_hub:a:1", "unopened_hub"), draft("unopened_hub:b:1", "unopened_hub")], T1);
    await setCardStatus(db, (await byKey(db, "unopened_hub:b:1")).id, "dismissed");
    expect((await listCards(db)).map((c) => c.key)).toEqual(["unopened_hub:a:1"]);
    expect((await listCards(db, { statuses: ["dismissed"] })).map((c) => c.key)).toEqual(["unopened_hub:b:1"]);
    expect(await listCards(db, { statuses: [] })).toEqual([]);
  });
});

describe("조절·방문·초기화", () => {
  it("bumpPref — 덜 ×0.5 · 더 ×1.5 누적, 0.25~2.0 · clearPref", async () => {
    const db = await createTestDb();
    expect(await bumpPref(db, "unopened_hub", "less")).toBe(0.5);
    expect(await bumpPref(db, "unopened_hub", "less")).toBe(0.25);
    expect(await bumpPref(db, "unopened_hub", "less")).toBe(0.25);
    expect(await bumpPref(db, "unopened_hub", "more")).toBe(0.375);
    expect(await bumpPref(db, "why_note", "more")).toBe(1.5);
    expect(await bumpPref(db, "why_note", "more")).toBe(2);
    expect(await bumpPref(db, "why_note", "more")).toBe(2);
    expect(await loadPrefs(db)).toEqual(new Map([["unopened_hub", 0.375], ["why_note", 2]]));
    await clearPref(db, "unopened_hub");
    expect(await loadPrefs(db)).toEqual(new Map([["why_note", 2]]));
  });

  it("bumpPref — 단문 upsert: 누적 결과가 nextPref 연쇄와 같다(첫 삽입 = nextPref(1, …)) · 동시 요청도 갱신을 잃지 않는다", async () => {
    const db = await createTestDb();
    const seq: ("less" | "more")[] = ["more", "less", "more", "more", "less", "more", "more", "more", "less", "less", "more", "less"];
    let expected = 1;
    for (const a of seq) {
      expected = nextPref(expected, a);
      expect(await bumpPref(db, "highlight", a)).toBe(expected);
    }
    expect((await loadPrefs(db)).get("highlight")).toBe(expected);
    // 두 요청이 같은 행을 동시에 — 읽기·계산·쓰기를 나누면 한쪽 갱신이 사라진다(×0.5 한 번 = 0.5).
    await Promise.all([bumpPref(db, "venue_rank", "less"), bumpPref(db, "venue_rank", "less")]);
    expect((await loadPrefs(db)).get("venue_rank")).toBe(0.25);
  });

  it("bumpVisit — 대상별 누적 · 첫 방문 시각 유지 · 형식 오류 id는 무시", async () => {
    const db = await createTestDb();
    const p = randomUUID();
    await bumpVisit(db, "paper", p, T1);
    await bumpVisit(db, "paper", p, T2);
    await bumpVisit(db, "method", p, T2);
    await bumpVisit(db, "paper", "bad", T2);
    await bumpVisit(db, "paper", p, T1); // 늦게 도착한 옛 시각 — 마지막 방문은 뒤로 가지 않는다(greatest)
    const [row] = (await db.select().from(entityVisits)).filter((r) => r.entityKind === "paper");
    expect(row).toMatchObject({ entityId: p, count: 3, firstVisitedAt: T1, lastVisitedAt: T2 });
    expect(await loadVisits(db)).toEqual(new Map([[visitKey("paper", p), 3], [visitKey("method", p), 1]]));
  });

  it("bumpPaperTabVisit — 논문×탭 누적 · 첫 시각 유지 · 마지막 시각은 앞으로만 · 형식 오류 id는 무시 · 상세 방문(entity_visits)은 그대로", async () => {
    const db = await createTestDb();
    const p = randomUUID();
    await bumpPaperTabVisit(db, p, "citedBy", T1);
    await bumpPaperTabVisit(db, p, "citedBy", T2);
    await bumpPaperTabVisit(db, p, "citedBy", T1); // 늦게 도착한 옛 시각
    await bumpPaperTabVisit(db, p, "references", T2);
    await bumpPaperTabVisit(db, "bad", "citedBy", T2);
    const rows = (await loadPaperTabVisits(db)).sort((a, b) => (a.tab < b.tab ? -1 : 1));
    expect(rows).toEqual([
      { paperId: p, tab: "citedBy", count: 3, firstVisitedAt: T1, lastVisitedAt: T2 },
      { paperId: p, tab: "references", count: 1, firstVisitedAt: T2, lastVisitedAt: T2 },
    ]);
    expect((await loadVisits(db)).size).toBe(0);
  });

  it("resetRecords — 노출 칸 0·null · dismissed → active · expired 유지 · 조절·방문 비움", async () => {
    const db = await createTestDb();
    await upsertCards(db, [draft("unopened_hub:a:1", "unopened_hub"), draft("unopened_hub:b:1", "unopened_hub"), draft("unopened_hub:c:1", "unopened_hub")], T1);
    const a = await byKey(db, "unopened_hub:a:1");
    await markSeen(db, [a.id], T2);
    await markClicked(db, a.id, T2);
    await setCardStatus(db, (await byKey(db, "unopened_hub:b:1")).id, "dismissed");
    await expireMissing(db, ["unopened_hub:a:1", "unopened_hub:b:1"], ["unopened_hub"], T2);
    await bumpPref(db, "unopened_hub", "less");
    await bumpVisit(db, "paper", randomUUID(), T2);
    await bumpPaperTabVisit(db, randomUUID(), "citedBy", T2);
    await resetRecords(db);
    expect(await byKey(db, "unopened_hub:a:1")).toMatchObject({ seenCount: 0, lastSeenAt: null, clickedAt: null, status: "active" });
    expect((await byKey(db, "unopened_hub:b:1")).status).toBe("active");
    expect((await byKey(db, "unopened_hub:c:1")).status).toBe("expired");
    expect((await loadPrefs(db)).size).toBe(0);
    expect((await loadVisits(db)).size).toBe(0);
    expect(await loadPaperTabVisits(db)).toEqual([]);
  });
});
