// 출처 검증기 선별 + 누구 차례 술어(2026-10-04 인박스 스펙 §7 verify.venue) — ① 미연결 후보 중 안 본 논문 먼저 ② 출처가 없는 논문 중
// 안 봤거나 90일 지난 논문 · 원문이 바뀐 미연결 후보 · overruled·시도 소진 제외 · 결정론 순서 · 잡 켜짐과 무관(데몬이 꺼진 잡을 돌리지 않는다) ·
// 사람 차례 술어(켜짐/꺼짐).
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { selectVenueTargets } from "@/verify/venue/select";
import {
  VENUE_LLM_MAX_ATTEMPTS, VENUE_RECHECK_DAYS, VENUE_RECHECK_MAX_AGE_YEARS, VENUE_RECHECK_STOP_STREAK,
  venueAwaitingUser, venueLlmTurn, venueRecheckNote, venueRecheckStop, venueUnpublishedStreak, type VenueCheckState,
} from "@/ops/venue-awaiting";
import { saveJobPolicy } from "@/jobs/policy";
import { seedVenuePaper } from "./venue-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });

const NOW = new Date("2026-10-04T00:00:00Z");
const DAY = 86_400_000;
const ago = (d: number) => new Date(NOW.getTime() - d * DAY);
const st = (over: Partial<VenueCheckState> = {}): VenueCheckState =>
  ({ venueCheckedAt: null, venueCheck: null, venueVerifyAttempts: 0, venue: "Proc. ICML", publicationDate: "2025-03-01", ...over });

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
  it("출처가 없는 논문: 첫 확인은 발표 연도와 무관(2016년도 차례) · 재확인은 발표 3년 이내만 — 한 번 본 2019년 논문은 90일 지나도 차례가 아니다(age)", () => {
    expect([VENUE_RECHECK_MAX_AGE_YEARS, VENUE_RECHECK_STOP_STREAK]).toEqual([3, 2]);
    expect(venueLlmTurn("unpublished", st({ publicationDate: "2016-05-01" }), NOW)).toBe(true);
    const seen = (publicationDate: string | null) =>
      st({ publicationDate, venueCheckedAt: ago(200), venueCheck: { verdict: "unsure", reason: "r" } });
    expect(venueRecheckStop(seen("2019-06-01"), NOW)).toBe("age");
    expect(venueLlmTurn("unpublished", seen("2019-06-01"), NOW)).toBe(false);
    expect(venueRecheckStop(seen("2022-12-31"), NOW)).toBe("age");   // 2022 < 2026 − 3
    expect(venueRecheckStop(seen("2023-01-01"), NOW)).toBeNull();    // 경계 — 발표 연도 = 올해 − 3은 아직 본다
    expect(venueLlmTurn("unpublished", seen("2025-03-01"), NOW)).toBe(true);
    // 발표일이 없거나 못 읽으면 나이로는 멈추지 않는다 · 안 본 논문은 멈춤 사유가 없다
    expect(venueRecheckStop(seen(null), NOW)).toBeNull();
    expect(venueRecheckStop(seen("n.d."), NOW)).toBeNull();
    expect(venueRecheckStop(st({ publicationDate: "2016-05-01" }), NOW)).toBeNull();
    // 미연결 후보 갈래는 나이를 보지 않는다(원문이 바뀌면 다시 본다)
    expect(venueLlmTurn("unlinked", st({ publicationDate: "2016-05-01", venue: "ICML", venueCheckedAt: ago(5), venueCheck: { verdict: "unsure", reason: "r", venueText: "arXiv" } }), NOW)).toBe(true);
  });
  it("출처가 없는 논문: '출처 없음' 답이 2회 연속이면 차례가 아니다(streak) — 옛 기록(streak 없음)은 1 · 다른 답은 0 · 나이와 겹치면 streak 먼저", () => {
    const unp = (unpublishedStreak?: number): VenueCheckState["venueCheck"] =>
      ({ verdict: "unpublished", reason: "r", ...(unpublishedStreak !== undefined ? { unpublishedStreak } : {}) });
    expect([venueUnpublishedStreak(null), venueUnpublishedStreak(unp()), venueUnpublishedStreak(unp(2)), venueUnpublishedStreak({ verdict: "unsure", reason: "r" })])
      .toEqual([0, 1, 2, 0]);
    expect(venueLlmTurn("unpublished", st({ venueCheckedAt: ago(200), venueCheck: unp(1) }), NOW)).toBe(true);
    expect(venueRecheckStop(st({ venueCheckedAt: ago(200), venueCheck: unp(2) }), NOW)).toBe("streak");
    expect(venueLlmTurn("unpublished", st({ venueCheckedAt: ago(200), venueCheck: unp(2) }), NOW)).toBe(false);
    expect(venueRecheckStop(st({ publicationDate: "2016-05-01", venueCheckedAt: ago(200), venueCheck: unp(2) }), NOW)).toBe("streak");
  });
  it("venueRecheckNote — 화면 한 마디: 중단 사유(수는 상수에서) · 다음 재확인 날짜(확인 + 90일, 로컬) · 안 본 논문·되돌린 논문은 null", () => {
    const at = new Date(2026, 8, 1, 12); // 로컬 2026-09-01 정오 — + 90일 = 2026-11-30
    const now = new Date(2026, 9, 4, 12);
    expect(venueRecheckNote(st(), now)).toBeNull();
    expect(venueRecheckNote(st({ venueCheckedAt: at, venueCheck: { verdict: "unpublished", reason: "r", unpublishedStreak: 2 } }), now))
      .toBe("재확인 중단 — 2회 연속 출처 없음");
    expect(venueRecheckNote(st({ publicationDate: "2019-06-01", venueCheckedAt: at, venueCheck: { verdict: "unpublished", reason: "r" } }), now))
      .toBe("재확인 안 함 — 발표 3년 경과");
    expect(venueRecheckNote(st({ venueCheckedAt: at, venueCheck: { verdict: "unpublished", reason: "r" } }), now)).toBe("다음 재확인 2026-11-30쯤");
    expect(venueRecheckNote(st({ venueCheckedAt: at, venueCheck: { verdict: "assigned", reason: "r", overruled: true } }), now)).toBeNull();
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

  it("출처가 없는 논문의 재확인 범위: 안 본 2016년 논문은 든다 · 한 번 본 2019년 논문(100일 전)·2연속 출처 없음(100일 전)은 빠진다 · 최근 논문의 재확인은 든다", async () => {
    const first = await seedVenuePaper(db, { title: "2016 안 봄", venue: null, publicationDate: "2016-05-01" });
    await seedVenuePaper(db, { title: "2019 봄", venue: "arXiv", publicationDate: "2019-06-01", checkedAt: ago(100), check: { verdict: "unpublished", reason: "r" } });
    await seedVenuePaper(db, { title: "2연속", venue: "arXiv", publicationDate: "2025-03-01", checkedAt: ago(100), check: { verdict: "unpublished", reason: "r", unpublishedStreak: 2 } });
    const recent = await seedVenuePaper(db, { title: "최근 재확인", venue: "arXiv", publicationDate: "2025-03-01", checkedAt: ago(100), check: { verdict: "unpublished", reason: "r", unpublishedStreak: 1 } });
    expect((await selectVenueTargets(db, 10, NOW)).verify.map((t) => t.paperId)).toEqual([first, recent]);
  });

  it("잡이 꺼져 있어도 선별은 같다(꺼짐은 데몬·사람 대기 술어 몫)", async () => {
    const id = await seedVenuePaper(db);
    await saveJobPolicy(db, "verify.venue", { enabled: false });
    expect((await selectVenueTargets(db, 5, NOW)).verify.map((t) => t.paperId)).toEqual([id]);
  });
});
