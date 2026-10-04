/**
 * POST /api/venues/unassign 본체 — unassignVenueByUser(src/ingest/venues.ts). 인박스 출처 흐름의 되돌리기(스펙 §2 venue 행).
 *   ① 사용자 지정(assignVenueByUser)을 풀면 venue_id·venue_year·venue_note·venue_source가 원상 null, 그 지정의 venue_change 소식도 지운다
 *   ② 자동 채널(s2 등)이 쓴 출처·미연결 논문은 409 — 손대지 않는다 ③ 없는 논문 404
 *   ④ 지운 소식은 그 지정의 것 한 건뿐 — 다른 논문·다른 출처·자동 채널 소식은 남는다
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { paperEvents, papers, venues } from "@/db/schema";
import { applyVenue, assignVenueByUser, unassignVenueByUser, VENUE_NOT_USER_ERROR } from "@/ingest/venues";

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

    expect(await unassignVenueByUser(db, p.id)).toEqual({ ok: true, removedEvent: true });

    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect([after.venueId, after.venueYear, after.venueNote, after.venueSource]).toEqual([null, null, null, null]);
    expect(await db.select().from(paperEvents).where(eq(paperEvents.paperId, p.id))).toEqual([]);
  });

  it("새로 만든 출처로 지정한 것도 푼다(출처 행은 남는다 — 다른 논문이 쓸 수 있다)", async () => {
    const { db, p } = await seed();
    await assignVenueByUser(db, { paperId: p.id, create: { shortName: "TMLR", kind: "journal" } });
    expect((await unassignVenueByUser(db, p.id)).ok).toBe(true);
    expect(await db.select().from(venues).where(eq(venues.slug, "tmlr"))).toHaveLength(1);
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

  it("소식 없이 지정된 경우(새 논문 — 소식 게이트 밖)도 풀고 removedEvent=false", async () => {
    const { db, icml } = await seed();
    const [fresh] = await db.insert(papers).values({ title: "새 논문", venue: "ICML" }).returning();
    await assignVenueByUser(db, { paperId: fresh.id, venueId: icml.id });
    expect(await unassignVenueByUser(db, fresh.id)).toEqual({ ok: true, removedEvent: false });
  });
});
