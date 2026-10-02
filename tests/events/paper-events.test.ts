/** 변경 소식(§9 소비자) — 임계·나이 게이트·왕복. */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import {
  isCitationSurge, paperOlderThan, emitPaperEvent, loadRecentEvents, citationSurgeHighWater,
  crossedMilestone, citationMilestoneHighWater, CITATION_MILESTONES,
} from "@/events/paper-events";
import { papers, paperEvents } from "@/db/schema";

const A = "11111111-1111-1111-1111-111111111111";

describe("isCitationSurge — Δ≥100 ∨ (Δ≥30 ∧ Δ/prev≥10%)", () => {
  it("첫 관측(prev null)은 비방출", () => {
    expect(isCitationSurge(null, 5000)).toBe(false);
  });
  it("절대 임계 100", () => {
    expect(isCitationSurge(1000, 1099)).toBe(false); // Δ99·9.9% — 둘 다 미달
    expect(isCitationSurge(1000, 1100)).toBe(true); // Δ100
  });
  it("비율 임계 — 소형 논문의 30+·10%+", () => {
    expect(isCitationSurge(100, 135)).toBe(true); // Δ35·35%
    expect(isCitationSurge(300, 335)).toBe(true); // Δ35·11.7%
    expect(isCitationSurge(400, 435)).toBe(false); // Δ35·8.8%
    expect(isCitationSurge(0, 40)).toBe(false); // prev 0 — 비율 정의 불가·Δ<100
  });
});

describe("paperOlderThan — 백필 소음 게이트", () => {
  it("7일 기준", () => {
    const now = new Date("2026-07-18T00:00:00Z");
    expect(paperOlderThan(new Date("2026-07-12T00:00:00Z"), 7, now)).toBe(false);
    expect(paperOlderThan(new Date("2026-07-10T00:00:00Z"), 7, now)).toBe(true);
    expect(paperOlderThan(null, 7, now)).toBe(false);
  });
});

describe("emit·loadRecentEvents 왕복", () => {
  it("방출 후 논문 제목 조인으로 읽힌다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "News Paper", status: "ready" });
    await emitPaperEvent(db, { paperId: A, kind: "citation_surge", title: "News Paper — 피인용 100→250 (+150)", detail: { from: 100, to: 250 } });
    const events = await loadRecentEvents(db);
    expect(events).toHaveLength(1);
    expect(events[0].paperTitle).toBe("News Paper");
    expect(events[0].kind).toBe("citation_surge");
  });
  it("citationSurgeHighWater — 과거 급증 도달값(하락 후 복원의 거짓 급증 게이트)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "P", status: "ready" });
    expect(await citationSurgeHighWater(db, A)).toBeNull();
    await emitPaperEvent(db, { paperId: A, kind: "citation_surge", title: "x", detail: { from: 400, to: 500 } });
    expect(await citationSurgeHighWater(db, A)).toBe(500);
  });

  it("emit은 절대 throw하지 않는다(존재하지 않는 paperId — FK 위반 삼킴)", async () => {
    const db = await createTestDb();
    await expect(
      emitPaperEvent(db, { paperId: "99999999-9999-9999-9999-999999999999", kind: "rank_change", title: "x" }),
    ).resolves.toBeUndefined();
  });
});

describe("crossedMilestone — 이전 값 < 문턱 ≤ 새 값인 가장 큰 문턱 하나", () => {
  it("문턱 표는 스펙 그대로(1천·5천·1만·5만·10만·50만·100만)", () => {
    expect([...CITATION_MILESTONES]).toEqual([1_000, 5_000, 10_000, 50_000, 100_000, 500_000, 1_000_000]);
  });
  it("경계 — 문턱에 정확히 닿으면 넘긴 것 · 이미 그 문턱이었으면 아니다", () => {
    expect(crossedMilestone(999, 1_000)).toBe(1_000);
    expect(crossedMilestone(1_000, 1_500)).toBeNull();
    expect(crossedMilestone(900, 1_200)).toBe(1_000);
  });
  it("한 번에 여러 문턱을 넘으면 가장 큰 것 하나(카드 한 장)", () => {
    expect(crossedMilestone(4_000, 12_000)).toBe(10_000);
    expect(crossedMilestone(9_000, 120_000)).toBe(100_000);
  });
  it("첫 관측(prev null)·하락·변화 없음·마지막 문턱 너머는 null", () => {
    expect(crossedMilestone(null, 5_000)).toBeNull();
    expect(crossedMilestone(6_000, 4_000)).toBeNull();
    expect(crossedMilestone(6_000, 6_000)).toBeNull();
    expect(crossedMilestone(2_000_000, 3_000_000)).toBeNull();
    expect(crossedMilestone(5_000, null)).toBeNull();
  });
  it("이전 값이 0 이하면 null — 첫 관측과 같은 취급(S2의 일시적 0 글리치가 복원될 때 문턱을 '넘는' 것이 아니다)", () => {
    expect(crossedMilestone(0, 5_000)).toBeNull();
    expect(crossedMilestone(-1, 1_000)).toBeNull();
    expect(crossedMilestone(1, 1_000)).toBe(1_000); // 0보다 크면 판정한다
  });
});

describe("citationMilestoneHighWater — 과거에 낸 가장 큰 문턱", () => {
  it("이력이 없으면 null · 있으면 detail.threshold 최댓값(급증 이벤트는 세지 않는다)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "P", status: "ready" });
    expect(await citationMilestoneHighWater(db, A)).toBeNull();
    await emitPaperEvent(db, { paperId: A, kind: "citation_milestone", title: "x", detail: { threshold: 5_000, from: 4_000, to: 5_100 } });
    await emitPaperEvent(db, { paperId: A, kind: "citation_milestone", title: "y", detail: { threshold: 1_000, from: 900, to: 1_100 } });
    await emitPaperEvent(db, { paperId: A, kind: "citation_surge", title: "z", detail: { from: 5_100, to: 90_000 } });
    expect(await citationMilestoneHighWater(db, A)).toBe(5_000);
  });
  it("새 kind도 loadRecentEvents가 그대로 읽는다(/status 변경 소식이 깨지지 않는다)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "P", status: "ready" });
    await emitPaperEvent(db, { paperId: A, kind: "citation_milestone", title: "P — 피인용 1,000 돌파 (900→1,100)", detail: { threshold: 1_000, from: 900, to: 1_100 } });
    const [ev] = await loadRecentEvents(db);
    expect(ev.kind).toBe("citation_milestone");
  });
  it("흡수 알림(absorbed_duplicate)은 변경 소식이 아니다 — 질의에서 빠진다(인박스 흡수 알림 몫, 스펙 §1)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "P", status: "ready" });
    await db.insert(paperEvents).values({ paperId: A, kind: "absorbed_duplicate", title: "이미 있는 논문이라 흡수했습니다 — P" });
    await emitPaperEvent(db, { paperId: A, kind: "rank_change", title: "P — 순위 #3 → #1" });
    const events = await loadRecentEvents(db);
    expect(events.map((e) => e.kind)).toEqual(["rank_change"]);
  });
});
