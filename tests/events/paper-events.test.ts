/** 변경 소식(§9 소비자) — 임계·나이 게이트·왕복. */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { isCitationSurge, paperOlderThan, emitPaperEvent, loadRecentEvents, citationSurgeHighWater } from "@/events/paper-events";
import { papers } from "@/db/schema";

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
