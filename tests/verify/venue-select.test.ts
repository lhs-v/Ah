// 출처 검증기 선별 + 누구 차례 술어(2026-10-04 인박스 스펙 §7 verify.venue) — ① 미연결 후보 중 안 본 논문 먼저 ② 출처가 없는 논문 중
// 안 봤거나 90일 지난 논문 · 원문이 바뀐 미연결 후보 · overruled·시도 소진 제외 · 결정론 순서 · 잡 켜짐과 무관(데몬이 꺼진 잡을 돌리지 않는다) ·
// 사람 차례 술어(켜짐/꺼짐).
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { selectVenueTargets } from "@/verify/venue/select";
import {
  VENUE_LLM_MAX_ATTEMPTS, VENUE_RECHECK_DAYS, venueAwaitingUser, venueLlmTurn, type VenueCheckState,
} from "@/ops/venue-awaiting";
import { saveJobPolicy } from "@/jobs/policy";
import { seedVenuePaper } from "./venue-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });

const NOW = new Date("2026-10-04T00:00:00Z");
const DAY = 86_400_000;
const ago = (d: number) => new Date(NOW.getTime() - d * DAY);
const st = (over: Partial<VenueCheckState> = {}): VenueCheckState =>
  ({ venueCheckedAt: null, venueCheck: null, venueVerifyAttempts: 0, venue: "Proc. ICML", ...over });

describe("venueLlmTurn · venueAwaitingUser — 술어 한 벌(순수)", () => {
  it("미연결 후보: 안 본 것만 기계 차례 — 본 적이 있으면(어떤 답이든) 다시 보지 않는다", () => {
    expect(venueLlmTurn("unlinked", st(), NOW)).toBe(true);
    expect(venueLlmTurn("unlinked", st({ venueCheckedAt: ago(400), venueCheck: { verdict: "unsure", reason: "r" } }), NOW)).toBe(false);
  });
  it("미연결 후보의 원문 출처 문자열이 판정 때와 다르면 다시 기계 차례(앞뒤 공백은 같다고 본다) · 옛 답(venueText 없음)은 비교하지 않는다 · overruled는 그대로 사람", () => {
    const seen = (venueText: string | undefined, over: Partial<VenueCheckState> = {}) =>
      st({ venueCheckedAt: ago(5), venueCheck: { verdict: "unsure", reason: "r", ...(venueText !== undefined ? { venueText } : {}) }, ...over });
    expect(venueLlmTurn("unlinked", seen("arXiv", { venue: "ICML 2023" }), NOW)).toBe(true);
    expect(venueLlmTurn("unlinked", seen("ICML 2023", { venue: "  ICML 2023 " }), NOW)).toBe(false);
    expect(venueLlmTurn("unlinked", seen(undefined, { venue: "ICML 2023" }), NOW)).toBe(false);
    const over = st({ venueCheckedAt: ago(5), venueCheck: { verdict: "assigned", reason: "r", overruled: true, venueText: "x" }, venue: "ICML" });
    expect(venueLlmTurn("unlinked", over, NOW)).toBe(false);
    expect(venueAwaitingUser(seen("arXiv", { venue: "ICML 2023" }), true)).toBe(false); // 기계가 다시 본다 — 사람 대기에서 빠진다
  });
  it("출처가 없는 논문: 안 봤거나 VENUE_RECHECK_DAYS일 지난 것", () => {
    expect(VENUE_RECHECK_DAYS).toBe(90);
    expect(venueLlmTurn("unpublished", st(), NOW)).toBe(true);
    expect(venueLlmTurn("unpublished", st({ venueCheckedAt: ago(89), venueCheck: { verdict: "unpublished", reason: "r" } }), NOW)).toBe(false);
    expect(venueLlmTurn("unpublished", st({ venueCheckedAt: ago(90), venueCheck: { verdict: "unpublished", reason: "r" } }), NOW)).toBe(true);
  });
  it("overruled·시도 소진은 어느 갈래든 기계 차례가 아니다", () => {
    const over = st({ venueCheckedAt: ago(200), venueCheck: { verdict: "assigned", reason: "r", overruled: true } });
    expect(venueLlmTurn("unlinked", over, NOW)).toBe(false);
    expect(venueLlmTurn("unpublished", over, NOW)).toBe(false);
    expect(venueLlmTurn("unlinked", st({ venueVerifyAttempts: VENUE_LLM_MAX_ATTEMPTS }), NOW)).toBe(false);
    expect(venueLlmTurn("unlinked", st({ venueVerifyAttempts: VENUE_LLM_MAX_ATTEMPTS - 1 }), NOW)).toBe(true);
  });
  it("사람 차례(미연결 후보): 잡 켜짐 = ¬기계 차례 · 꺼짐 = 전부", () => {
    expect(venueAwaitingUser(st(), true)).toBe(false);
    expect(venueAwaitingUser(st(), false)).toBe(true);
    expect(venueAwaitingUser(st({ venueCheckedAt: ago(1), venueCheck: { verdict: "unsure", reason: "r" } }), true)).toBe(true);
    expect(venueAwaitingUser(st({ venueVerifyAttempts: 3 }), true)).toBe(true);
    expect(venueAwaitingUser(st({ venueCheck: { verdict: "assigned", reason: "r", overruled: true } }), true)).toBe(true);
  });
});

describe("selectVenueTargets", () => {
  it("① 미연결 후보(안 본 것) 먼저, 수집 순 → ② 출처가 없는 논문(안 본 것 → 오래전에 본 것) · 제외: 본 후보·90일 안·overruled·소진·지도 밖", async () => {
    const u2 = await seedVenuePaper(db, { title: "후보 둘", createdAt: ago(5) });
    const u1 = await seedVenuePaper(db, { title: "후보 하나", createdAt: ago(10) });
    await seedVenuePaper(db, { title: "후보 봄", checkedAt: ago(1), check: { verdict: "unsure", reason: "r" } });
    await seedVenuePaper(db, { title: "후보 되돌림", check: { verdict: "assigned", reason: "r", overruled: true } });
    await seedVenuePaper(db, { title: "후보 소진", attempts: 3 });
    await seedVenuePaper(db, { title: "지도 밖", mapStatus: "pending_entry" });
    const a100 = await seedVenuePaper(db, { title: "arXiv 100일", venue: "arXiv", checkedAt: ago(100), check: { verdict: "unpublished", reason: "r" } });
    const aNew = await seedVenuePaper(db, { title: "arXiv 안 봄", venue: null, createdAt: ago(1) });
    await seedVenuePaper(db, { title: "arXiv 10일", venue: "arXiv.org", checkedAt: ago(10), check: { verdict: "unpublished", reason: "r" } });

    const sel = await selectVenueTargets(db, 10, NOW);
    expect(sel.autoApprove).toEqual([]);
    expect(sel.autoReject).toEqual([]);
    expect(sel.verify.map((t) => t.paperId)).toEqual([u1, u2, aNew, a100]);
    expect(sel.verify[0]).toEqual({ paperId: u1, section: "unlinked", title: "후보 하나", venueText: "Proc. ICML", recheck: false });
    expect(sel.verify[3]).toMatchObject({ section: "unpublished", venueText: "arXiv", recheck: true });
    expect((await selectVenueTargets(db, 2, NOW)).verify.map((t) => t.paperId)).toEqual([u1, u2]); // limit = 논문 수
    expect((await selectVenueTargets(db, 0, NOW)).verify).toEqual([]);
  });

  it("잡이 꺼져 있어도 선별은 같다(꺼짐은 데몬·사람 대기 술어 몫)", async () => {
    const id = await seedVenuePaper(db);
    await saveJobPolicy(db, "verify.venue", { enabled: false });
    expect((await selectVenueTargets(db, 5, NOW)).verify.map((t) => t.paperId)).toEqual([id]);
  });
});
