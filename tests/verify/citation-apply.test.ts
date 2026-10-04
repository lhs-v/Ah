// 인용 검증 인입(2026-10-04 인박스 스펙 §7) — 한 트랜잭션 · 쌍마다 pending 가드(사람 우선) · same→approved / different→rejected는
// 사람 판정과 같은 signals.prev(기존 undo가 되돌린다) + identityLlm·decidedBy "llm" · unsure는 pending 유지 · 답 없는 쌍은 attempts+1.
// 되돌리면 overruled → LLM이 다시 판정하지 않고 사람 대기로.
import { describe, it, expect } from "vitest";
import { and, count, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { citations } from "@/db/schema";
import { applyCitationVerdict, excerptHashOf, noteCitationAttempt } from "@/verify/citation/apply";
import { selectCitationTargets } from "@/verify/citation/select";
import { undoCitationDecision, parseCitationPrev } from "@/citations/decide";
import { citationAwaitingUser } from "@/citations/awaiting";
import { seedPair, type SeededPair } from "./citation-fixture";

const NOW = new Date("2026-10-04T09:00:00.000Z");
const read = async (db: TestDb, p: SeededPair) =>
  (await db.select().from(citations).where(and(eq(citations.citingId, p.citingId), eq(citations.citedId, p.citedId))))[0];
const sig = (r: { signals: unknown }) => r.signals as Record<string, unknown>;
const userCount = async (db: TestDb) => Number((await db.select({ n: count() }).from(citations).where(citationAwaitingUser(true)))[0].n);

describe("applyCitationVerdict", () => {
  it("same → approved · different → rejected(prev 저장 — 사람 판정과 같은 모양) · unsure → pending · 답 없음 → 시도 +1", async () => {
    const db = await createTestDb();
    const [a, b, c, d] = [await seedPair(db), await seedPair(db), await seedPair(db), await seedPair(db, { signals: { excerpt: "e", identityLlm: { attempts: 1 } } })];
    const target = { batchId: "cite-t", pairs: [a, b, c, d] };
    const r = await applyCitationVerdict(db, target, {
      decisions: [
        { index: 1, verdict: "same", reason: "제목·저자·연도 일치" },
        { index: 2, verdict: "different", reason: "같은 저자의 후속작" },
        { index: 3, verdict: "unsure", reason: "발췌가 잘렸다" },
      ],
      dropped: 1,
    }, NOW);
    expect(r).toMatchObject({
      outcome: "citationsChecked", slug: "cite-t", cards: 2, same: 1, different: 1, unsure: 1, unread: 1, skipped: 0, dropped: 1,
      items: { same: 1, different: 1, unsure: 1, unread: 1 },
    });

    const ra = await read(db, a);
    expect(ra.status).toBe("approved");
    expect(ra.decidedAt).not.toBeNull();
    expect(parseCitationPrev(sig(ra).prev)).toEqual({ status: "pending", tier: "nominal" });
    expect(sig(ra)).toMatchObject({
      decidedBy: "llm",
      identityLlm: { verdict: "same", reason: "제목·저자·연도 일치", at: NOW.toISOString(), excerptHash: excerptHashOf(sig(ra).excerpt), attempts: 1 },
    });
    expect(sig(ra).excerpt).toEqual(expect.any(String)); // 대조 재료는 그대로

    const rb = await read(db, b);
    expect(rb.status).toBe("rejected");
    expect(sig(rb)).toMatchObject({ decidedBy: "llm", identityLlm: { verdict: "different" } });

    const rc = await read(db, c);
    expect(rc.status).toBe("pending");
    expect(rc.decidedAt).toBeNull();
    expect(sig(rc).identityLlm).toMatchObject({ verdict: "unsure", reason: "발췌가 잘렸다", attempts: 1 });
    expect(sig(rc).decidedBy).toBeUndefined();

    const rd = await read(db, d);
    expect(rd.status).toBe("pending");
    expect(sig(rd)).toEqual({ excerpt: "e", identityLlm: { attempts: 2 } }); // 다른 키는 그대로, 시도만 +1

    // 사람 차례: unsure(c)만 — d는 아직 기계 몫(시도 2 < 3)
    expect(await userCount(db)).toBe(1);
    expect((await selectCitationTargets(db, 5)).verify.flatMap((t) => t.pairs)).toEqual([d]);
  });

  it("사람이 먼저 판정한 쌍은 건드리지 않는다(skipped) · 묶음 전부가 그러면 던지지 않는 failed", async () => {
    const db = await createTestDb();
    const a = await seedPair(db);
    const b = await seedPair(db);
    await db.update(citations).set({ status: "rejected", signals: { mine: true } }).where(eq(citations.citingId, a.citingId));
    const r = await applyCitationVerdict(db, { batchId: "cite-u", pairs: [a, b] }, {
      decisions: [{ index: 1, verdict: "same", reason: "r" }, { index: 2, verdict: "same", reason: "r" }], dropped: 0,
    }, NOW);
    expect(r).toMatchObject({ outcome: "citationsChecked", same: 1, skipped: 1 });
    expect(await read(db, a)).toMatchObject({ status: "rejected", signals: { mine: true } });

    await db.update(citations).set({ status: "approved" }).where(eq(citations.citingId, b.citingId));
    const all = await applyCitationVerdict(db, { batchId: "cite-v", pairs: [a, b] }, {
      decisions: [{ index: 1, verdict: "different", reason: "r" }], dropped: 0,
    }, NOW);
    expect(all).toMatchObject({ outcome: "failed", skipped: 2, cards: 0, failReason: expect.stringContaining("사람 우선") });
  });

  it("undo → overruled → 기계 차례에서 빠지고 사람 대기로(다시 판정하지 않는다)", async () => {
    const db = await createTestDb();
    const a = await seedPair(db);
    await applyCitationVerdict(db, { batchId: "cite-w", pairs: [a] }, { decisions: [{ index: 1, verdict: "different", reason: "r" }], dropped: 0 }, NOW);
    expect(await userCount(db)).toBe(0);
    expect(await undoCitationDecision(db, a.citingId, a.citedId)).toBe("pending");
    const r = await read(db, a);
    expect(r.status).toBe("pending");
    expect(sig(r).identityLlm).toMatchObject({ verdict: "different", overruled: true });
    expect(sig(r).decidedBy).toBeUndefined();
    expect((await selectCitationTargets(db, 5)).verify).toEqual([]);
    expect(await userCount(db)).toBe(1);
  });

  it("noteCitationAttempt — 묶음의 pending 쌍만 시도 +1(사람이 판정한 쌍은 세지 않는다) · 3회면 사람 대기", async () => {
    const db = await createTestDb();
    const a = await seedPair(db);
    const b = await seedPair(db, { status: "approved" });
    for (let i = 1; i <= 3; i++) await noteCitationAttempt(db, { batchId: "cite-z", pairs: [a, b] });
    expect(sig(await read(db, a)).identityLlm).toEqual({ attempts: 3 });
    expect(sig(await read(db, b)).identityLlm).toBeUndefined();
    expect((await selectCitationTargets(db, 5)).verify).toEqual([]);
    expect(await userCount(db)).toBe(1);
  });
});
