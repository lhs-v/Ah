// 출처 검증 인입(2026-10-04 인박스 스펙 §7 verify.venue) — 근거 URL 실측(주입 httpCheck — 실 네트워크 0) → applyVenue(원천 llm) ·
// 새 출처는 upsertVenue(약칭이 겹치면 기존으로 접힘) · 모든 답은 venue_check · 사람·수확 우선 가드 · 시도 기록.
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { paperEvents, papers, venues } from "@/db/schema";
import { applyVenueVerdict, noteVenueAttempt } from "@/verify/venue/apply";
import type { VenueTarget } from "@/verify/venue/select";
import type { VenueVerdict } from "@/verify/venue/parse";
import { seedVenuePaper, seedVenueRow } from "./venue-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });

const NOW = new Date("2026-10-04T00:00:00Z");
const OLD = new Date(Date.now() - 30 * 86_400_000); // 소식 게이트(논문 나이 7일+)를 넘는 논문
const ok = { httpCheck: async () => true };
const dead = { httpCheck: async () => false };
const target = (paperId: string): VenueTarget => ({ paperId, section: "unlinked", title: "P", venueText: "Proc. ICML", recheck: false });
const assigned = (venue: Extract<VenueVerdict, { verdict: "assigned" }>["venue"], over: Partial<Extract<VenueVerdict, { verdict: "assigned" }>> = {}): VenueVerdict =>
  ({ verdict: "assigned", venue, year: 2023, note: "oral", url: "https://icml.cc/p", reason: "accepted 목록", ...over });
const row = async (id: string) => (await db.select().from(papers).where(eq(papers.id, id)))[0];

describe("applyVenueVerdict — assigned", () => {
  it("기존 출처 · URL 열림 → 원천 llm으로 출처·연도·비고 · venue_check(답·사유·URL) · 확인 시각 · 시도 0 · venue_change 소식(원천 llm)", async () => {
    const icml = await seedVenueRow(db, "ICML");
    const id = await seedVenuePaper(db, { createdAt: OLD, attempts: 2 });
    const r = await applyVenueVerdict(db, target(id), assigned({ kind: "existing", id: "icml" }), ok, NOW);
    expect(r).toMatchObject({ outcome: "venueAssigned", slug: id, cards: 1, venueLabel: "ICML 2023 oral", createdVenue: false, demoted: null });
    const p = await row(id);
    expect([p.venueId, p.venueYear, p.venueNote, p.venueSource]).toEqual([icml, 2023, "oral", "llm"]);
    expect(p.venueCheck).toEqual({ verdict: "assigned", reason: "accepted 목록", url: "https://icml.cc/p" });
    expect(p.venueCheckedAt).toEqual(NOW);
    expect(p.venueVerifyAttempts).toBe(0);
    const [ev] = await db.select().from(paperEvents).where(eq(paperEvents.paperId, id));
    expect(ev.kind).toBe("venue_change");
    expect((ev.detail as { source: string }).source).toBe("llm");
  });

  it("근거 URL이 열리지 않으면 못 정함으로 강등 — 출처는 붙이지 않고 사유 앞에 그 사실 · URL은 남긴다", async () => {
    await seedVenueRow(db, "ICML");
    const id = await seedVenuePaper(db);
    const r = await applyVenueVerdict(db, target(id), assigned({ kind: "existing", id: "icml" }), dead, NOW);
    expect(r).toMatchObject({ outcome: "venueUnsure", venueLabel: null, demoted: "근거 URL이 열리지 않음" });
    const p = await row(id);
    expect(p.venueId).toBeNull();
    expect(p.venueCheck).toEqual({ verdict: "unsure", reason: "근거 URL이 열리지 않음 — accepted 목록", url: "https://icml.cc/p" });
  });

  it("새 출처 — 출처 행을 만들고 createdVenue를 남긴다 · 약칭이 기존과 겹치면 기존 행으로 접힌다(createdVenue 없음)", async () => {
    const a = await seedVenuePaper(db);
    const r = await applyVenueVerdict(db, target(a), assigned({ kind: "new", shortName: "TMLR", name: "Transactions on ML Research", venueKind: "journal" }, { year: null, note: null }), ok, NOW);
    expect(r).toMatchObject({ outcome: "venueAssigned", venueLabel: "TMLR", createdVenue: true });
    const [tmlr] = await db.select().from(venues).where(eq(venues.slug, "tmlr"));
    expect(tmlr).toMatchObject({ shortName: "TMLR", fullName: "Transactions on ML Research", kind: "journal" });
    expect((await row(a)).venueCheck).toMatchObject({ verdict: "assigned", createdVenue: true });

    const b = await seedVenuePaper(db);
    const r2 = await applyVenueVerdict(db, target(b), assigned({ kind: "new", shortName: "T.M.L.R", name: "x", venueKind: "journal" }), ok, NOW);
    expect(r2).toMatchObject({ createdVenue: false, venueLabel: "TMLR 2023 oral" });
    expect((await row(b)).venueId).toBe(tmlr.id);
    expect(await db.select().from(venues)).toHaveLength(1);
  });

  it("쓸 수 없는 새 약칭(arXiv류·빈 slug·미게재 예약 키)은 못 정함으로 강등 — 출처 행을 만들지 않는다", async () => {
    for (const shortName of ["arXiv", "한국어만", "None"]) {
      const id = await seedVenuePaper(db);
      const r = await applyVenueVerdict(db, target(id), assigned({ kind: "new", shortName, name: shortName, venueKind: "other" }), ok, NOW);
      expect(r, shortName).toMatchObject({ outcome: "venueUnsure", demoted: "새 출처 약칭을 쓸 수 없다" });
    }
    expect(await db.select().from(venues)).toEqual([]);
  });
});

describe("applyVenueVerdict — unpublished · unsure", () => {
  it("답만 남긴다(출처 없음) — 확인 시각·URL(있으면)·시도 0", async () => {
    const id = await seedVenuePaper(db, { venue: "arXiv", attempts: 1 });
    expect(await applyVenueVerdict(db, target(id), { verdict: "unpublished", url: null, reason: "프리프린트뿐" }, ok, NOW))
      .toMatchObject({ outcome: "venueUnpublished", cards: 1 });
    expect(await row(id)).toMatchObject({ venueId: null, venueCheckedAt: NOW, venueVerifyAttempts: 0, venueCheck: { verdict: "unpublished", reason: "프리프린트뿐" } });
    const id2 = await seedVenuePaper(db);
    await applyVenueVerdict(db, target(id2), { verdict: "unsure", url: "https://dblp.org/x", reason: "두 학회" }, ok, NOW);
    expect((await row(id2)).venueCheck).toEqual({ verdict: "unsure", reason: "두 학회", url: "https://dblp.org/x" });
  });
});

describe("applyVenueVerdict — 사람·수확 우선 가드(던지지 않는 failed · 아무것도 쓰지 않음)", () => {
  it("그 사이 출처가 생겼다(사람 지정) · 사람이 LLM 지정을 되돌린 논문 · 논문이 사라짐", async () => {
    const icml = await seedVenueRow(db, "ICML");
    const id = await seedVenuePaper(db);
    await db.update(papers).set({ venueId: icml, venueSource: "user" }).where(eq(papers.id, id));
    expect(await applyVenueVerdict(db, target(id), { verdict: "unsure", url: null, reason: "r" }, ok, NOW))
      .toMatchObject({ outcome: "failed", failReason: "그 사이 출처가 생겼다(사람·학회 수확 우선)" });
    expect((await row(id)).venueCheck).toBeNull();

    const o = await seedVenuePaper(db, { check: { verdict: "assigned", reason: "r", overruled: true } });
    expect((await applyVenueVerdict(db, target(o), assigned({ kind: "existing", id: "icml" }), ok, NOW)).outcome).toBe("failed");
    expect((await row(o)).venueId).toBeNull();

    expect((await applyVenueVerdict(db, target("00000000-0000-0000-0000-000000000000"), { verdict: "unsure", url: null, reason: "r" }, ok, NOW)).outcome).toBe("failed");
  });

  it("더 강한 원천이 출처 칸을 쥐고 있으면(applyVenue 거부) 트랜잭션째 되돌린다 — 새 출처 행도 남지 않는다", async () => {
    const id = await seedVenuePaper(db);
    await db.update(papers).set({ venueSource: "conferences" }).where(eq(papers.id, id)); // venue_id null인 채 원천만 남은 행(인위)
    const r = await applyVenueVerdict(db, target(id), assigned({ kind: "new", shortName: "TMLR", name: "TMLR", venueKind: "journal" }), ok, NOW);
    expect(r).toMatchObject({ outcome: "failed", failReason: "더 강한 원천이 출처를 쥐고 있다(사람·학회 수확 우선)" });
    expect(await db.select().from(venues)).toEqual([]);
    expect((await row(id)).venueCheck).toBeNull();
  });
});

describe("noteVenueAttempt", () => {
  it("출처가 없는 논문의 시도 + 1 — 출처가 생긴 논문은 건드리지 않는다", async () => {
    const icml = await seedVenueRow(db, "ICML");
    const a = await seedVenuePaper(db, { attempts: 1 });
    const b = await seedVenuePaper(db);
    await db.update(papers).set({ venueId: icml, venueSource: "s2" }).where(eq(papers.id, b));
    await noteVenueAttempt(db, target(a));
    await noteVenueAttempt(db, target(b));
    expect((await row(a)).venueVerifyAttempts).toBe(2);
    expect((await row(b)).venueVerifyAttempts).toBe(0);
  });
});
