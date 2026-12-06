// 인용 검증기 조립·잡 러너 한 회차(2026-10-04 인박스 스펙 §7) — 잡 러너 verify.citation(실 VERIFIER_FACTORIES에서 이름으로 고른다)에
// 주입 callLlm으로 한 단위: 묶음 1 = 호출 1 · 도구 없음 · counters(vCitationBatches + 쌍 4칸 — `...tally` 전개 핀) · 결과 로그 ·
// 파싱 실패 ×3 → 시도 소진 → hasWork 0 · 사람 대기로. 실 LLM·실 네트워크 0.
import { describe, it, expect, beforeEach } from "vitest";
import { count, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { citations } from "@/db/schema";
import { createVerifyRunners } from "@/jobs/runners/verify";
import { clearUnitCooldowns } from "@/jobs/runners/cooldown";
import type { CallLlm } from "@/jobs/runners/types";
import { mkCtx, reply, scriptedLlm } from "../jobs/runners/ctx-fixture";
import { createCitationVerifier } from "@/verify/citation/factory";
import { allowedToolsFor } from "@/jobs/call-kinds";
import { pairCheckKeyOf, selectCitationTargets } from "@/verify/citation/select";
import { citationAwaitingUser } from "@/citations/awaiting";
import { seedPair } from "./citation-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); clearUnitCooldowns(); });
const runner = () => createVerifyRunners("citation", { httpCheck: async () => true });
const userCount = async () => Number((await db.select({ n: count() }).from(citations).where(citationAwaitingUser(true)))[0].n);

describe("createCitationVerifier", () => {
  it("name·kindOf(도구 없음)·targetLabel(batchId)·cardCount(쌍 수)·targetNote · buildPrompt 선행 없이는 parse null", async () => {
    const v = createCitationVerifier({ httpCheck: async () => true });
    expect(v.name).toBe("citation");
    await seedPair(db); await seedPair(db);
    const [batch] = (await selectCitationTargets(db, 5)).verify;
    expect(v.kindOf(batch)).toBe("citation-verify");
    expect(allowedToolsFor(v.kindOf(batch))).toBeUndefined(); // 도구 없음 — 재료가 서재에 다 있다
    expect(v.targetLabel(batch)).toMatch(/^cite-[0-9a-f]{8}$/);
    expect(v.cardCount(batch)).toBe(2);
    expect(v.targetNote(batch)).toBe("인용 2쌍");
    expect(v.parse(JSON.stringify({ pairs: [{ id: "P1", key: pairCheckKeyOf(batch.pairs[0]), verdict: "same", reason: "r" }] }))).toBeNull();
    expect(v.resultLogParts({ outcome: "citationsChecked", slug: "b", cards: 1, same: 1, different: 0, unsure: 0, unread: 1, skipped: 2, stale: 1, dropped: 0 }))
      .toEqual(["확인 1", "아님 0", "못 정함 0", "못 읽음 1", "건너뜀 2", "발췌 바뀜 1"]);
  });
});

describe("verify.citation 잡 러너 — 주입 callLlm 한 회차", () => {
  it("정상: 호출 1(도구 없음) · counters(묶음 1 + 쌍 4칸 + 공급자 칸) · 결과 로그 · 일부만 읽힌 묶음은 그 쌍만 적용", async () => {
    const at = (s: number) => new Date(Date.UTC(2026, 9, 1, 0, 0, s)); // 묶음 순서(P1·P2·P3)를 고정
    const a = await seedPair(db, { createdAt: at(1) });
    const b = await seedPair(db, { createdAt: at(2) });
    const c = await seedPair(db, { createdAt: at(3) });
    const llm = scriptedLlm(reply(JSON.stringify({ pairs: [
      { id: "P1", key: pairCheckKeyOf(a), verdict: "same", reason: "같은 논문" },
      { id: "P2", key: pairCheckKeyOf(b), verdict: "unsure", reason: "발췌 잘림" },
      { id: "P3", key: pairCheckKeyOf(a), verdict: "different", reason: "다른 쌍의 키 — 버려진다" },
    ] })));
    const ctx = mkCtx(db, "verify.citation", { callLlm: llm.fn });
    expect(await runner().hasWork(ctx)).toBe(1);
    const u = await runner().runOne!(ctx);
    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0].allowedTools).toBeUndefined();
    expect(llm.kindsCalled).toEqual(["citation-verify"]);
    expect(llm.calls[0].prompt).toContain("# 인용 쌍 3건");
    expect(u.status).toBe("ok");
    expect(u.unitId).toMatch(/^citation\/cite-[0-9a-f]{8}$/);
    // 러너 counters의 `...tally` 전개 — 인용 칸이 실제 단위 결과에 실린다(tsc가 못 잡는 자리의 핀)
    expect(u.counters).toMatchObject({
      targetsV: 1, doneV: 1, vCitationBatches: 1, vSame: 1, vDifferent: 0, vUnsure: 1, vUnread: 1, failedV: 0, vUnparsed: 0, llmClaude: 1,
    });
    expect(ctx.logs.some((l) => /^Pass V: citation\/cite-[0-9a-f]{8} — 인용 3쌍$/.test(l))).toBe(true);
    expect(ctx.logs.some((l) => /완료\(Pass V\) citation\/cite-[0-9a-f]{8} → 인용 확인\(cite-[0-9a-f]{8}\) — 카드 1장·확인 1·아님 0·못 정함 1·못 읽음 1·폐기 1$/.test(l))).toBe(true);
    const status = async (p: typeof a) => (await db.select().from(citations).where(eq(citations.citingId, p.citingId)))[0].status;
    expect([await status(a), await status(b), await status(c)]).toEqual(["approved", "pending", "pending"]);
    expect(await userCount()).toBe(1); // b(unsure) — c는 시도 1이라 아직 기계 몫
    expect(await runner().hasWork(mkCtx(db, "verify.citation", { manual: true }))).toBe(1); // c 한 쌍짜리 묶음
  });

  it("파싱 실패 ×3 → 묶음 쌍 전부 시도 3 → hasWork 0 · 전부 사람 대기 · vUnparsed 집계", async () => {
    await seedPair(db); await seedPair(db);
    const r = runner();
    const llm: CallLlm = scriptedLlm(reply("JSON 아님")).fn;
    for (let i = 1; i <= 3; i++) {
      const u = await r.runOne!(mkCtx(db, "verify.citation", { callLlm: llm, manual: true }));
      expect(u.counters).toMatchObject({ vUnparsed: 1, doneV: 0 });
    }
    expect(await r.hasWork(mkCtx(db, "verify.citation", { manual: true }))).toBe(0);
    expect(await userCount()).toBe(2);
  });

  it("공급자 장애(callLlm 던짐 — OAuth 만료 등)는 시도를 태우지 않는다 · failedV · 쌍은 기계 차례 그대로", async () => {
    const a = await seedPair(db);
    const r = runner();
    const llm = scriptedLlm(() => { throw new Error("OAuth token expired"); });
    for (let i = 1; i <= 3; i++) {
      const u = await r.runOne!(mkCtx(db, "verify.citation", { callLlm: llm.fn, manual: true }));
      expect(u).toMatchObject({ status: "failed", counters: { failedV: 1 } });
    }
    const [row] = await db.select().from(citations).where(eq(citations.citingId, a.citingId));
    expect((row.signals as Record<string, unknown>).identityLlm).toBeUndefined();
    // 러너의 단위 억제가 재시도 빈도를 묶는다(hasWork는 억제 중인 묶음을 세지 않는다) — 쌍은 여전히 기계 차례다
    expect((await selectCitationTargets(db, 5)).verify).toHaveLength(1);
    expect(await userCount()).toBe(0);
  });
});
