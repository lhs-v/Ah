/**
 * POST /api/venues/unassign 본체 — unassignVenueByUser(src/ingest/venues.ts). 인박스 출처 흐름의 되돌리기(스펙 §2 venue 행).
 *   ① 사용자 지정(assignVenueByUser)을 풀면 venue_id·venue_year·venue_note·venue_source가 원상 null, 그 지정의 venue_change 소식도 지운다
 *   ② 자동 채널(s2 등)이 쓴 출처·미연결 논문은 409 — 손대지 않는다 ③ 없는 논문 404
 *   ④ 지운 소식은 그 지정의 것 한 건뿐 — 다른 논문·다른 출처·자동 채널 소식은 남는다
 *   ⑤ 지운 소식의 스포트라이트 카드(venue_rank)를 바로 닫는다 ⑥ 이번 지정이 새로 만든 빈 출처는 행도 지운다 ⑦ 한 트랜잭션
 */
import { describe, it, expect } from "vitest";
import { eq, sql } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { paperEvents, papers, spotlightCards, venues } from "@/db/schema";
import { applyVenue, assignVenueByUser, assignVenueByUserResult, unassignVenueByUser, VENUE_NOT_USER_ERROR } from "@/ingest/venues";
import { KIND_META, paperEventCardKey } from "@/spotlight/kinds";
import { upsertCards } from "@/spotlight/store";

const OLD = new Date(Date.now() - 30 * 86_400_000); // 소식 게이트(논문 나이 7일+)를 넘는 논문

async function seed() {
  const db = await createTestDb();
  const [icml, nips] = await db.insert(venues).values([
    { slug: "icml", shortName: "ICML", fullName: "ICML", kind: "conference" },
    { slug: "neurips", shortName: "NeurIPS", fullName: "NeurIPS", kind: "conference" },
  ]).returning();
  const [p, q] = await db.insert(papers).values([
    { title: "P", venue: "Proc. ICML", createdAt: OLD },
    { title: "Q", venue: "NeurIPS", createdAt: OLD },
  ]).returning();
  return { db, icml, nips, p, q };
}

describe("unassignVenueByUser", () => {
  it("사용자 지정을 원상(null)으로 되돌리고 그 지정의 venue_change 소식을 지운다", async () => {
    const { db, icml, p } = await seed();
    expect(await assignVenueByUser(db, { paperId: p.id, venueId: icml.id, year: 2023, note: "oral" })).toBe(true);
    expect(await db.select().from(paperEvents).where(eq(paperEvents.paperId, p.id))).toHaveLength(1);

    expect(await unassignVenueByUser(db, p.id)).toEqual({ ok: true, removedEvent: true, removedVenue: null });

    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect([after.venueId, after.venueYear, after.venueNote, after.venueSource]).toEqual([null, null, null, null]);
    expect(await db.select().from(paperEvents).where(eq(paperEvents.paperId, p.id))).toEqual([]);
  });

  it("지운 소식의 스포트라이트 카드(venue_rank — active·숨김)를 바로 닫는다, 다른 카드는 그대로", async () => {
    const { db, icml, p, q } = await seed();
    await assignVenueByUser(db, { paperId: p.id, venueId: icml.id });
    await assignVenueByUser(db, { paperId: q.id, venueId: icml.id });
    const evOf = async (id: string) => (await db.select().from(paperEvents).where(eq(paperEvents.paperId, id)))[0].id;
    const keyP = paperEventCardKey("venue_rank", p.id, await evOf(p.id));
    const keyQ = paperEventCardKey("venue_rank", q.id, await evOf(q.id));
    const card = (key: string, subjectId: string) => ({
      key, kind: "venue_rank" as const, family: KIND_META.venue_rank.family, subjectKind: "paper" as const, subjectId,
      payload: { title: key }, href: `/papers/${subjectId}`, anchorKey: null, occurredAt: OLD, magnitudeRaw: 1, verify: 1,
      paperIds: [], actor: "system" as const, subjectAlive: true,
      factors: { kind: 1, magnitude: 1, rarity: 1, distance: 1, verify: 1 }, baseScore: 0.5,
    });
    await upsertCards(db, [card(keyP, p.id), card(keyQ, q.id)] as never, OLD);

    expect((await unassignVenueByUser(db, p.id)).ok).toBe(true);

    const status = async (key: string) => (await db.select().from(spotlightCards).where(eq(spotlightCards.key, key)))[0].status;
    expect(await status(keyP)).toBe("expired");
    expect(await status(keyQ)).toBe("active");
  });

  it("이번 지정이 새로 만든 출처(createdVenueId)이고 해제 뒤 0편이면 출처 행도 지운다", async () => {
    const { db, p } = await seed();
    const done = await assignVenueByUserResult(db, { paperId: p.id, create: { shortName: "TMLR", kind: "journal" } });
    expect(done?.createdVenue).toBe(true);
    expect(await unassignVenueByUser(db, p.id, { createdVenueId: done!.venueId }))
      .toEqual({ ok: true, removedEvent: true, removedVenue: { shortName: "TMLR", fullName: "TMLR", kind: "journal" } });
    expect(await db.select().from(venues).where(eq(venues.slug, "tmlr"))).toEqual([]);
  });

  it("새로 만들었어도 다른 논문이 그 출처를 쓰고 있으면, 또는 createdVenueId가 없으면 출처 행은 남는다", async () => {
    const { db, p, q } = await seed();
    const done = await assignVenueByUserResult(db, { paperId: p.id, create: { shortName: "TMLR", kind: "journal" } });
    const again = await assignVenueByUserResult(db, { paperId: q.id, create: { shortName: "TMLR" } });
    expect(again).toEqual({ venueId: done!.venueId, createdVenue: false }); // 이미 있던 출처 — 새로 만든 게 아니다
    expect(await unassignVenueByUser(db, p.id, { createdVenueId: done!.venueId })).toMatchObject({ ok: true, removedVenue: null });
    expect(await unassignVenueByUser(db, q.id)).toMatchObject({ ok: true, removedVenue: null });
    expect(await db.select().from(venues).where(eq(venues.slug, "tmlr"))).toHaveLength(1);
  });

  it("한 트랜잭션 — 소식 지우기가 실패하면 논문 해제도 남지 않는다", async () => {
    const { db, icml, p } = await seed();
    await assignVenueByUser(db, { paperId: p.id, venueId: icml.id });
    // 트랜잭션 중간 실패를 만든다: 소식 표를 지울 수 없게 하는 트리거.
    await db.execute(sql`create function no_del() returns trigger language plpgsql as $$ begin raise exception 'blocked'; end $$`);
    await db.execute(sql`create trigger no_del before delete on paper_events for each row execute function no_del()`);
    await expect(unassignVenueByUser(db, p.id)).rejects.toThrow();
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect([after.venueId, after.venueSource]).toEqual([icml.id, "user"]);
  });

  it("자동 채널(s2)이 쓴 출처는 409 — 그대로 둔다", async () => {
    const { db, nips, q } = await seed();
    await applyVenue(db, q.id, { venueId: nips.id, source: "s2" });
    expect(await unassignVenueByUser(db, q.id)).toEqual({ ok: false, status: 409, error: VENUE_NOT_USER_ERROR });
    const [after] = await db.select().from(papers).where(eq(papers.id, q.id));
    expect([after.venueId, after.venueSource]).toEqual([nips.id, "s2"]);
    expect(await db.select().from(paperEvents).where(eq(paperEvents.paperId, q.id))).toHaveLength(1); // s2 소식은 남는다
  });

  it("미연결 논문은 409, 없는 논문은 404", async () => {
    const { db, p } = await seed();
    expect((await unassignVenueByUser(db, p.id)) as { status: number }).toMatchObject({ status: 409 });
    expect(await unassignVenueByUser(db, "00000000-0000-0000-0000-000000000000"))
      .toEqual({ ok: false, status: 404, error: "not_found", message: "논문 없음" });
  });

  it("지우는 소식은 그 지정의 최근 한 건뿐 — 이전 출처로 간 사용자 소식·다른 논문 소식은 남는다", async () => {
    const { db, icml, nips, p, q } = await seed();
    await assignVenueByUser(db, { paperId: p.id, venueId: nips.id });              // 앞선 지정(NeurIPS)
    await assignVenueByUser(db, { paperId: p.id, venueId: icml.id, year: 2024 });  // 다시 지정(ICML) — 되돌릴 대상
    await assignVenueByUser(db, { paperId: q.id, venueId: icml.id });
    expect((await unassignVenueByUser(db, p.id)).ok).toBe(true);
    const left = await db.select({ paperId: paperEvents.paperId, detail: paperEvents.detail }).from(paperEvents);
    expect(left.filter((e) => e.paperId === p.id).map((e) => (e.detail as { toVenueId: string }).toVenueId)).toEqual([nips.id]);
    expect(left.filter((e) => e.paperId === q.id)).toHaveLength(1);
  });

  it("LLM 지정(llm 원천 — 인박스 스펙 §7)도 풀고 venue_check.overruled를 세운다(답 기록은 남는다) · 그 LLM 소식만 지운다", async () => {
    const { db, icml, p } = await seed();
    await db.update(papers).set({ venueCheck: { verdict: "assigned", reason: "학회 페이지", url: "https://icml.cc/x" } }).where(eq(papers.id, p.id));
    expect(await applyVenue(db, p.id, { venueId: icml.id, source: "llm", year: 2023 })).toBe(true);
    expect(await unassignVenueByUser(db, p.id)).toEqual({ ok: true, removedEvent: true, removedVenue: null });
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect([after.venueId, after.venueYear, after.venueSource]).toEqual([null, null, null]);
    expect(after.venueCheck).toEqual({ verdict: "assigned", reason: "학회 페이지", url: "https://icml.cc/x", overruled: true });
    expect(await db.select().from(paperEvents).where(eq(paperEvents.paperId, p.id))).toEqual([]);
  });

  it("LLM 지정이 새로 만든 출처(venue_check.createdVenue)는 해제 뒤 0편이면 행도 지운다 — 호출자가 createdVenueId를 몰라도", async () => {
    const { db, p } = await seed();
    const [tmlr] = await db.insert(venues).values({ slug: "tmlr", shortName: "TMLR", fullName: "Transactions on ML Research", kind: "journal" }).returning();
    await db.update(papers).set({ venueCheck: { verdict: "assigned", reason: "r", createdVenue: true } }).where(eq(papers.id, p.id));
    await applyVenue(db, p.id, { venueId: tmlr.id, source: "llm", year: 2024 });
    // removedVenue = 지운 행의 재료(약칭·정식 이름·종류) — 카드가 해제를 무를 때 같은 출처를 새로 만든다(지운 id는 FK 오류)
    expect(await unassignVenueByUser(db, p.id)).toMatchObject({
      ok: true, removedVenue: { shortName: "TMLR", fullName: "Transactions on ML Research", kind: "journal" },
    });
    expect(await db.select().from(venues).where(eq(venues.slug, "tmlr"))).toEqual([]);
    // 그 재료로 다시 사람 지정 — 새 출처 행이 생기고(createdVenue) FK 오류가 없다
    const again = await assignVenueByUserResult(db, {
      paperId: p.id, create: { shortName: "TMLR", fullName: "Transactions on ML Research", kind: "journal" }, year: 2024,
    });
    expect(again?.createdVenue).toBe(true);
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect([after.venueId, after.venueSource, after.venueYear]).toEqual([again!.venueId, "user", 2024]);
  });

  it("소식 없이 지정된 경우(새 논문 — 소식 게이트 밖)도 풀고 removedEvent=false", async () => {
    const { db, icml } = await seed();
    const [fresh] = await db.insert(papers).values({ title: "새 논문", venue: "ICML" }).returning();
    await assignVenueByUser(db, { paperId: fresh.id, venueId: icml.id });
    expect(await unassignVenueByUser(db, fresh.id)).toEqual({ ok: true, removedEvent: false, removedVenue: null });
  });
});
