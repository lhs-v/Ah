/**
 * 재구축 × LLM 인용 확인 기록(2026-10-04 인박스 스펙 §7 "재구축과의 맞물림") — src/citations/build.ts carryIdentityLlm.
 *   ① pending 행을 다시 써도 발췌가 같으면 identityLlm을 잇는다(판정·사유·시도 수)
 *   ② 발췌가 바뀌면 지운다 — LLM이 다시 본다(기계 차례로 돌아온다). 단 사람이 뒤집은 표지(overruled)는 남는다
 *   ③ approved(LLM 판정) 행은 identityLlm·decidedBy를 판정 이력으로 잇는다 → 재구축 뒤에도 되돌리면 overruled
 */
import { describe, it, expect } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, citations, paperAuthors, papers } from "@/db/schema";
import { buildCitationsForCorpus } from "@/citations/build";
import { decideCitationIdentity, undoCitationDecision } from "@/citations/decide";
import { CITATION_AWAITING_LLM } from "@/citations/awaiting";

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";
const REFS_1 = "References\nVaswani, A., et al. Attentlon is a1l you need (OCR). 2017.";
const REFS_2 = "References\nVaswani, A., Shazeer, N., et al. Attentlon is a1l you need — revised scan (OCR). 2017.";

async function fuzzyCorpus(): Promise<TestDb> {
  const db = await createTestDb();
  await db.insert(papers).values([
    { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: REFS_1 },
    { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", status: "ready" },
  ]);
  const [au] = await db.insert(authors).values({ name: "Ashish Vaswani", slug: "ashish-vaswani" }).returning();
  await db.insert(paperAuthors).values({ paperId: B, authorId: au.id, position: 0 });
  await buildCitationsForCorpus(db);
  return db;
}
const read = async (db: TestDb) =>
  (await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B))))[0];
const sig = (r: { signals: unknown }) => r.signals as Record<string, unknown>;
const setLlm = async (db: TestDb, identityLlm: Record<string, unknown>) =>
  db.update(citations).set({ signals: { ...sig(await read(db)), identityLlm } });
/** `citations`를 읽는 첫 select가 끝난 직후 `after`를 한 번 돌리는 db(재구축의 스냅숏 ↔ upsert 사이 경합 재현). */
function afterCitationsRead(db: TestDb, after: () => Promise<unknown>): TestDb {
  let fired = false;
  const wrap = (b: object, armed: boolean): object => new Proxy(b, {
    get(t, p, r) {
      const v = Reflect.get(t, p, r) as unknown;
      if (armed && p === "then" && typeof v === "function") {
        return (res: (x: unknown) => unknown, rej: (e: unknown) => unknown) =>
          (v as (a: unknown) => Promise<unknown>).call(t, async (x: unknown) => { if (!fired) { fired = true; await after(); } return x; }).then(res, rej);
      }
      if (typeof v !== "function") return v;
      return (...a: unknown[]) => {
        const out = (v as (...x: unknown[]) => unknown).apply(t, a);
        return out && typeof out === "object" ? wrap(out, armed || (p === "from" && a[0] === citations)) : out;
      };
    },
  });
  return new Proxy(db, {
    get(t, p, r) {
      const v = Reflect.get(t, p, r) as unknown;
      if (p === "select" && typeof v === "function") return (...a: unknown[]) => wrap((v as (...x: unknown[]) => object).apply(t, a), false);
      return typeof v === "function" ? (v as (...x: unknown[]) => unknown).bind(t) : v;
    },
  }) as TestDb;
}
const awaitingLlm = async (db: TestDb) => (await db.select().from(citations).where(CITATION_AWAITING_LLM)).length;

describe("buildCitationsForCorpus — identityLlm 잇기", () => {
  it("① 발췌가 같으면 pending 행의 identityLlm을 그대로 잇는다(사람 차례 유지)", async () => {
    const db = await fuzzyCorpus();
    const r0 = await read(db);
    expect(r0.status).toBe("pending");
    expect(sig(r0).excerpt).toEqual(expect.any(String));
    const llm = { verdict: "unsure", reason: "발췌 잘림", at: "2026-10-04T00:00:00.000Z", excerptHash: "h", attempts: 1 };
    await setLlm(db, llm);
    await buildCitationsForCorpus(db);
    expect(sig(await read(db)).identityLlm).toEqual(llm);
    expect(await awaitingLlm(db)).toBe(0);
  });

  it("② 발췌가 바뀌면 지운다 → 다시 기계 차례 · overruled 표지는 남긴다(사람이 이긴 쌍은 기계로 돌아가지 않는다)", async () => {
    const db = await fuzzyCorpus();
    const before = sig(await read(db)).excerpt;
    await setLlm(db, { verdict: "unsure", reason: "r", attempts: 1 });
    await db.update(papers).set({ fullText: REFS_2 }).where(eq(papers.id, A));
    await buildCitationsForCorpus(db);
    const r1 = await read(db);
    expect(r1.status).toBe("pending");
    expect(sig(r1).excerpt).not.toBe(before); // 전제: 발췌가 실제로 바뀌었다
    expect(sig(r1).identityLlm).toBeUndefined();
    expect(await awaitingLlm(db)).toBe(1);

    await setLlm(db, { verdict: "same", reason: "r", attempts: 1, overruled: true });
    await db.update(papers).set({ fullText: REFS_1 }).where(eq(papers.id, A));
    await buildCitationsForCorpus(db);
    expect(sig(await read(db)).identityLlm).toEqual({ overruled: true });
    expect(await awaitingLlm(db)).toBe(0);
  });

  it("④ 스냅숏이 아니라 지금 행에서 잇는다 — 재구축이 citations를 읽은 뒤 검증기가 적은 판정·시도가 살아남는다(리뷰 8)", async () => {
    const db = await fuzzyCorpus();
    const llm = { verdict: "unsure", reason: "검증기가 방금 적음", attempts: 1 };
    // citations 스냅숏 읽기가 끝난 직후에 검증기 인입이 끼어든다
    const racing = afterCitationsRead(db, () => setLlm(db, llm));
    await buildCitationsForCorpus(racing);
    expect(sig(await read(db)).identityLlm).toEqual(llm);
  });

  it("⑤ approved 행도 지금 행에서 잇는다 — 재구축이 스냅숏을 읽은 뒤 사람이 LLM 판정을 취소하고 다시 승인하면 decidedBy 'llm'·옛 prev가 되살아나지 않는다", async () => {
    const db = await fuzzyCorpus();
    const identityLlm = { verdict: "same", reason: "같은 논문", at: "2026-10-04T00:00:00.000Z", excerptHash: "h", attempts: 1 };
    expect(await decideCitationIdentity(db, A, B, true, { identityLlm, decidedBy: "llm" })).toBe("approved");
    const llmPrevTier = (sig(await read(db)).prev as { tier: "load" | "nominal" }).tier;
    const humanPrevTier = llmPrevTier === "load" ? "nominal" : "load"; // 사람 판정의 prev를 LLM 판정의 prev와 가려 보려고 tier를 바꿔 둔다
    // 스냅숏(approved · decidedBy llm · LLM의 prev)을 읽은 직후: 사람이 LLM 판정을 취소(→ pending · overruled)하고 사람 판정으로 다시 승인
    const racing = afterCitationsRead(db, async () => {
      expect(await undoCitationDecision(db, A, B)).toBe("pending");
      await db.update(citations).set({ tier: humanPrevTier }).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
      expect(await decideCitationIdentity(db, A, B, true)).toBe("approved");
    });
    await buildCitationsForCorpus(racing);
    const r = await read(db);
    expect(r.status).toBe("approved");
    expect(sig(r).decidedBy).toBeUndefined(); // 스냅숏의 "llm"이 되살아나지 않는다 — 인박스 scope=llm 목록·스포트라이트에서 빠진다
    expect(sig(r).identityLlm).toMatchObject({ verdict: "same", overruled: true });
    expect(sig(r).prev).toEqual({ status: "pending", tier: humanPrevTier }); // 사람 판정의 prev(되돌리면 사람 판정 직전으로)
  });

  it("③ LLM이 승인한 행 — 재구축이 identityLlm·decidedBy를 잇고, 그 뒤 되돌리면 overruled로 사람 대기", async () => {
    const db = await fuzzyCorpus();
    const identityLlm = { verdict: "same", reason: "같은 논문", at: "2026-10-04T00:00:00.000Z", excerptHash: "h", attempts: 1 };
    expect(await decideCitationIdentity(db, A, B, true, { identityLlm, decidedBy: "llm" })).toBe("approved");
    await buildCitationsForCorpus(db);
    const r = await read(db);
    expect(r.status).toBe("approved");
    expect(sig(r)).toMatchObject({ identityLlm, decidedBy: "llm", prev: { status: "pending" } });
    expect(await undoCitationDecision(db, A, B)).toBe("pending");
    expect(sig(await read(db)).identityLlm).toMatchObject({ overruled: true });
    await buildCitationsForCorpus(db); // 되돌린 행은 재구축 일반 대상 — overruled는 남는다(발췌 그대로)
    expect(sig(await read(db)).identityLlm).toMatchObject({ verdict: "same", overruled: true });
    expect(await awaitingLlm(db)).toBe(0);
  });
});
