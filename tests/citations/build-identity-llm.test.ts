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
