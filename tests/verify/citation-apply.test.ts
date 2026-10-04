// 인용 검증 인입(2026-10-04 인박스 스펙 §7) — 한 트랜잭션 · 쌍마다 pending 가드(사람 우선) · same→approved / different→rejected는
// 사람 판정과 같은 signals.prev(기존 undo가 되돌린다) + identityLlm·decidedBy "llm" · unsure는 pending 유지 · 답 없는 쌍은 attempts+1.
// 되돌리면 overruled → LLM이 다시 판정하지 않고 사람 대기로. 리뷰 반영: 대조 키가 틀린 판정은 어떤 쌍에도 붙지 않는다 · 선별 뒤 발췌가 바뀐
// 쌍의 판정은 버린다 · 호출 실패(cause failed)는 시도를 태우지 않는다.
import { describe, it, expect } from "vitest";
import { and, count, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { citations } from "@/db/schema";
import { applyCitationVerdict, noteCitationAttempt } from "@/verify/citation/apply";
import { excerptHashOf, selectCitationTargets } from "@/verify/citation/select";
import { undoCitationDecision, parseCitationPrev } from "@/citations/decide";
import { citationAwaitingUser } from "@/citations/awaiting";
import { decision, seedPair, targetOf, type SeededPair } from "./citation-fixture";

const NOW = new Date("2026-10-04T09:00:00.000Z");
const read = async (db: TestDb, p: SeededPair) =>
  (await db.select().from(citations).where(and(eq(citations.citingId, p.citingId), eq(citations.citedId, p.citedId))))[0];
const sig = (r: { signals: unknown }) => r.signals as Record<string, unknown>;
const userCount = async (db: TestDb) => Number((await db.select({ n: count() }).from(citations).where(citationAwaitingUser(true)))[0].n);
const pairsOf = (t: { pairs: { citingId: string; citedId: string }[] }) => t.pairs.map(({ citingId, citedId }) => ({ citingId, citedId }));

describe("applyCitationVerdict", () => {
  it("same → approved · different → rejected(prev 저장 — 사람 판정과 같은 모양) · unsure → pending · 답 없음 → 시도 +1", async () => {
    const db = await createTestDb();
    const [a, b, c, d] = [await seedPair(db), await seedPair(db), await seedPair(db), await seedPair(db, { signals: { excerpt: "e", identityLlm: { attempts: 1 } } })];
    const target = await targetOf(db, "cite-t", [a, b, c, d]);
    const r = await applyCitationVerdict(db, target, {
      decisions: [
        decision(target, 1, "same", "제목·저자·연도 일치"),
        decision(target, 2, "different", "같은 저자의 후속작"),
        decision(target, 3, "unsure", "발췌가 잘렸다"),
      ],
      dropped: 1,
    }, NOW);
    expect(r).toMatchObject({
      outcome: "citationsChecked", slug: "cite-t", cards: 2, same: 1, different: 1, unsure: 1, unread: 1, skipped: 0, stale: 0, dropped: 1,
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
    expect((await selectCitationTargets(db, 5)).verify.flatMap(pairsOf)).toEqual([d]);
  });

  it("🔴 대조 키가 다른 쌍의 것인 판정(번호를 헷갈린 답)은 어떤 쌍에도 붙지 않고 못 읽음(+1)이 된다", async () => {
    const db = await createTestDb();
    const a = await seedPair(db);
    const b = await seedPair(db);
    const target = await targetOf(db, "cite-k", [a, b]);
    // P1 자리에 P2의 키를 단 판정 — 파서를 우회해 인입이 직접 받아도 막힌다
    const wrong = { ...decision(target, 1, "different"), key: decision(target, 2, "same").key };
    const r = await applyCitationVerdict(db, target, { decisions: [wrong], dropped: 0 }, NOW);
    expect(r).toMatchObject({ same: 0, different: 0, unread: 2, cards: 0 });
    expect((await read(db, a)).status).toBe("pending");
    expect((await read(db, b)).status).toBe("pending");
    expect(sig(await read(db, a)).identityLlm).toEqual({ attempts: 1 });
  });

  it("선별 뒤 재구축이 발췌를 바꾼 쌍의 판정은 버린다(stale — 시도도 안 센다) · 다음 회차에 새 발췌로 다시 선별된다", async () => {
    const db = await createTestDb();
    const a = await seedPair(db, { signals: { excerpt: "옛 발췌" } });
    const b = await seedPair(db);
    const target = await targetOf(db, "cite-s", [a, b]);
    await db.update(citations).set({ signals: { excerpt: "새 발췌" } }).where(eq(citations.citingId, a.citingId));
    const r = await applyCitationVerdict(db, target, { decisions: [decision(target, 1, "same"), decision(target, 2, "same")], dropped: 0 }, NOW);
    expect(r).toMatchObject({ outcome: "citationsChecked", same: 1, stale: 1 });
    expect(await read(db, a)).toMatchObject({ status: "pending", signals: { excerpt: "새 발췌" } });
    const [again] = (await selectCitationTargets(db, 5)).verify;
    expect(pairsOf(again)).toEqual([a]);
    expect(again.pairs[0].excerptHash).toBe(excerptHashOf("새 발췌"));
  });

  it("사람이 먼저 판정한 쌍은 건드리지 않는다(skipped) · 묶음 전부가 그러면 던지지 않는 failed", async () => {
    const db = await createTestDb();
    const a = await seedPair(db);
    const b = await seedPair(db);
    const t1 = await targetOf(db, "cite-u", [a, b]);
    await db.update(citations).set({ status: "rejected", signals: { mine: true } }).where(eq(citations.citingId, a.citingId));
    const r = await applyCitationVerdict(db, t1, { decisions: [decision(t1, 1, "same"), decision(t1, 2, "same")], dropped: 0 }, NOW);
    expect(r).toMatchObject({ outcome: "citationsChecked", same: 1, skipped: 1 });
    expect(await read(db, a)).toMatchObject({ status: "rejected", signals: { mine: true } });

    await db.update(citations).set({ status: "approved" }).where(eq(citations.citingId, b.citingId));
    const all = await applyCitationVerdict(db, t1, { decisions: [decision(t1, 1, "different")], dropped: 0 }, NOW);
    expect(all).toMatchObject({ outcome: "failed", skipped: 2, cards: 0, failReason: expect.stringContaining("사람 우선") });
  });

  it("undo → overruled → 기계 차례에서 빠지고 사람 대기로(다시 판정하지 않는다)", async () => {
    const db = await createTestDb();
    const a = await seedPair(db);
    const t = await targetOf(db, "cite-w", [a]);
    await applyCitationVerdict(db, t, { decisions: [decision(t, 1, "different")], dropped: 0 }, NOW);
    expect(await userCount(db)).toBe(0);
    expect(await undoCitationDecision(db, a.citingId, a.citedId)).toBe("pending");
    const r = await read(db, a);
    expect(r.status).toBe("pending");
    expect(sig(r).identityLlm).toMatchObject({ verdict: "different", overruled: true });
    expect(sig(r).decidedBy).toBeUndefined();
    expect((await selectCitationTargets(db, 5)).verify).toEqual([]);
    expect(await userCount(db)).toBe(1);
  });

  it("noteCitationAttempt — 파싱 실패(unparsed)만 pending 쌍 시도 +1 · 호출 실패(failed)는 시도를 태우지 않는다 · 3회면 사람 대기", async () => {
    const db = await createTestDb();
    const a = await seedPair(db);
    const b = await seedPair(db, { status: "approved" });
    const t = await targetOf(db, "cite-z", [a, b]);
    await noteCitationAttempt(db, t, "failed"); // 공급자 오류·OAuth 만료 — 쌍 탓이 아니다
    expect(sig(await read(db, a)).identityLlm).toBeUndefined();
    for (let i = 1; i <= 3; i++) await noteCitationAttempt(db, t, "unparsed");
    expect(sig(await read(db, a)).identityLlm).toEqual({ attempts: 3 });
    expect(sig(await read(db, b)).identityLlm).toBeUndefined();
    expect((await selectCitationTargets(db, 5)).verify).toEqual([]);
    expect(await userCount(db)).toBe(1);
  });
});
