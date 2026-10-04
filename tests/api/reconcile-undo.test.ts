/**
 * POST /api/reconcile/undo — 인용 판정 되돌리기(2026-10-04 인박스 스펙 §2 citation 행 "되돌림(대기로) — 신설").
 * 판정이 signals.prev = { status, tier, signals? }에 직전 상태를 남기고, 되돌리기가 그것으로 복원한다(decided_at null · prev 제거).
 * 재구축과의 맞물림: rejected는 재구축이 건드리지 않아 prev가 남고, approved는 재구축이 prev를 옮겨 싣는다.
 * 되돌린 행은 다시 pending/auto라 재구축의 일반 대상이다.
 */
import { describe, it, expect } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { citations, papers } from "@/db/schema";
import { decideCitation, decideCitationIdentity, undoCitationDecision, parseCitationPrev } from "@/citations/decide";
import { parseReconcileUndo } from "@/app/api/reconcile/validate";
import { buildCitationsForCorpus } from "@/citations/build";

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";
const bodyA = [
  "1 Introduction", "Prior art exists.", "3 Method", "We adopt the attention of [2]. It scales.", "References",
  "[1] Someone. Other work. 2015.", "[2] A. Vaswani et al. Attention is all you need. arXiv:1706.03762, 2017.",
].join("\n");

async function seed(db: TestDb, row: { status: "pending" | "auto"; tier: "load" | "nominal"; signals?: Record<string, unknown> }) {
  await db.insert(papers).values([
    { id: A, title: "citing", publicationDate: "2022-06" },
    { id: B, title: "cited", publicationDate: "2020-03" },
  ]);
  await db.insert(citations).values({ citingId: A, citedId: B, origin: "local", grade: 1, signals: {}, ...row });
}
const read = async (db: TestDb) =>
  (await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B))))[0];
const sig = (r: { signals: unknown }) => r.signals as Record<string, unknown>;

describe("parseReconcileUndo", () => {
  it("쌍 두 칸만 받는다", () => {
    expect(parseReconcileUndo({ citingId: "a", citedId: "b" })).toEqual({ citingId: "a", citedId: "b" });
    expect(parseReconcileUndo({ citingId: "a", citedId: "a" })).toBeNull();
    expect(parseReconcileUndo({ citingId: "a" })).toBeNull();
    expect(parseReconcileUndo({ citingId: "", citedId: "b" })).toBeNull();
    expect(parseReconcileUndo(null)).toBeNull();
  });
});

describe("판정이 prev를 남긴다", () => {
  it("신원 승인 — prev = 판정 직전 status·tier(신호 키는 덮지 않으니 없음)", async () => {
    const db = await createTestDb();
    await seed(db, { status: "pending", tier: "load", signals: { excerpt: "…Vaswani…" } });
    expect(await decideCitation(db, A, B, true)).toBe("approved");
    const r = await read(db);
    expect(sig(r).prev).toEqual({ status: "pending", tier: "load" });
    expect(sig(r).excerpt).toBe("…Vaswani…"); // 기존 신호는 그대로
  });
  it("성격 확정 — prev.signals = 덮어쓴 키 중 있던 것만", async () => {
    const db = await createTestDb();
    await seed(db, { status: "auto", tier: "nominal", signals: { needsLlm: true, mentionCount: 0 } });
    await decideCitation(db, A, B, "load");
    expect(parseCitationPrev(sig(await read(db)).prev)).toEqual({ status: "auto", tier: "nominal", signals: { needsLlm: true } });
  });
});

/**
 * 읽기(select)가 끝난 직후 `after`를 돌리는 db — 판정의 "읽고 쓰는 사이"에 재구축이 신호를 쓰는 경합을 재현한다. 판정 함수가 트랜잭션을
 * 열면(되돌리기 — 카드 닫기와 한 트랜잭션) 그 tx도 같은 감시를 받고, `after`는 읽기가 돈 핸들(tx)을 받는다(PGlite는 연결 하나라 tx 밖
 * 쓰기는 tx가 끝날 때까지 기다린다 — 같은 핸들로 써야 "사이"에 낀다).
 */
function racing(db: TestDb, after: (h: TestDb) => Promise<unknown>): TestDb {
  let fired = false;
  const wrap = (b: object, h: TestDb): object => new Proxy(b, {
    get(t, p, r) {
      const v = Reflect.get(t, p, r) as unknown;
      if (p === "then" && typeof v === "function") {
        return (res: (x: unknown) => unknown, rej: (e: unknown) => unknown) =>
          (v as (a: unknown, b: unknown) => Promise<unknown>).call(t, async (x: unknown) => { if (!fired) { fired = true; await after(h); } return x; }, undefined).then(res, rej);
      }
      if (typeof v !== "function") return v;
      return (...a: unknown[]) => {
        const out = (v as (...x: unknown[]) => unknown).apply(t, a);
        return out && typeof out === "object" ? wrap(out, h) : out;
      };
    },
  });
  const watch = (h: TestDb): TestDb => new Proxy(h, {
    get(t, p, r) {
      const v = Reflect.get(t, p, r) as unknown;
      if (p === "select" && typeof v === "function") return (...a: unknown[]) => wrap((v as (...x: unknown[]) => object).apply(t, a), t as TestDb);
      if (p === "transaction" && typeof v === "function") {
        return (cb: (tx: TestDb) => Promise<unknown>, ...rest: unknown[]) =>
          (v as (...x: unknown[]) => Promise<unknown>).call(t, (tx: TestDb) => cb(watch(tx)), ...rest);
      }
      return v;
    },
  }) as TestDb;
  return watch(db);
}

describe("판정·되돌리기는 바꾸는 키만 병합한다(리뷰 8 — 읽고 쓰는 사이 재구축이 쓴 신호를 덮지 않는다)", () => {
  it("신원 판정은 읽기 없는 한 문장 — 경합 창이 없다 · 다른 신호 키는 그대로", async () => {
    const db = await createTestDb();
    await seed(db, { status: "pending", tier: "nominal", signals: { excerpt: "…", mentionCount: 2 } });
    let fired = false;
    expect(await decideCitation(racing(db, async () => { fired = true; }), A, B, true)).toBe("approved");
    expect(fired).toBe(false);
    expect(sig(await read(db))).toEqual({ excerpt: "…", mentionCount: 2, prev: { status: "pending", tier: "nominal" } });
  });

  it("성격 확정: 읽은 뒤 재구축이 쓴 신호(mentionCount·needsLlm)·tier가 살아남고, prev는 판정 직전(지금) 값", async () => {
    const db = await createTestDb();
    await seed(db, { status: "auto", tier: "nominal", signals: { needsLlm: true } });
    const rebuild = () => db.update(citations).set({ tier: "load", signals: { needsLlm: true, mentionCount: 9 } });
    expect(await decideCitation(racing(db, rebuild), A, B, "nominal")).toBe("approved");
    const r = await read(db);
    expect(sig(r)).toMatchObject({
      mentionCount: 9, needsLlm: false, userTier: "nominal",
      prev: { status: "auto", tier: "load", signals: { needsLlm: true } },
    });
    expect(await undoCitationDecision(db, A, B)).toBe("auto");
    expect(await read(db)).toMatchObject({ tier: "load", signals: { needsLlm: true, mentionCount: 9 } });
  });

  it("되돌리기: 읽은 뒤 재구축이 쓴 신호가 살아남고, LLM 판정이면 identityLlm은 지금 행 값에 overruled만 얹는다", async () => {
    const db = await createTestDb();
    await seed(db, { status: "pending", tier: "nominal" });
    await decideCitationIdentity(db, A, B, true, { identityLlm: { verdict: "same", reason: "r" }, decidedBy: "llm" });
    const rebuild = async (h: TestDb) => {
      const cur = sig(await read(h));
      await h.update(citations).set({ signals: { ...cur, mentionCount: 4, identityLlm: { verdict: "same", reason: "r", attempts: 1 } } });
    };
    expect(await undoCitationDecision(racing(db, rebuild), A, B)).toBe("pending");
    const s = sig(await read(db));
    expect(s).toMatchObject({ mentionCount: 4, identityLlm: { verdict: "same", reason: "r", attempts: 1, overruled: true } });
    expect(s.prev).toBeUndefined();
    expect(s.decidedBy).toBeUndefined();
  });
});

describe("undoCitationDecision", () => {
  it("신원 승인 되돌리기 → pending · tier 복원 · decided_at null · prev 제거, 다시 판정할 수 있다", async () => {
    const db = await createTestDb();
    await seed(db, { status: "pending", tier: "nominal" });
    await decideCitation(db, A, B, true);
    expect(await undoCitationDecision(db, A, B)).toBe("pending");
    const r = await read(db);
    expect(r).toMatchObject({ status: "pending", tier: "nominal", decidedAt: null });
    expect(sig(r).prev).toBeUndefined();
    expect(await undoCitationDecision(db, A, B)).toBe("not_found"); // 판정이 없다
    expect(await decideCitation(db, A, B, false)).toBe("rejected");
  });

  it("거절 되돌리기 → pending(지도 간선 억제가 풀린다)", async () => {
    const db = await createTestDb();
    await seed(db, { status: "pending", tier: "load" });
    await decideCitation(db, A, B, false);
    expect(await undoCitationDecision(db, A, B)).toBe("pending");
    expect(await read(db)).toMatchObject({ status: "pending", tier: "load", decidedAt: null });
  });

  it("성격 확정 되돌리기 → auto · 컬럼 tier · needsLlm 복원 · userTier 제거(중요도 카드에 다시 뜬다), 이력 키는 보존", async () => {
    const db = await createTestDb();
    await seed(db, { status: "auto", tier: "nominal", signals: { needsLlm: true, mentionCount: 0, llmTier: "nominal" } });
    await decideCitation(db, A, B, "load");
    expect(await undoCitationDecision(db, A, B)).toBe("auto");
    const r = await read(db);
    expect(r).toMatchObject({ status: "auto", tier: "nominal", decidedAt: null });
    expect(sig(r)).toEqual({ needsLlm: true, mentionCount: 0, llmTier: "nominal" });
  });

  it("성격 확정 전 needsLlm이 없던 행 → 되돌린 뒤에도 없다(없던 키는 없음으로)", async () => {
    const db = await createTestDb();
    await seed(db, { status: "pending", tier: "load", signals: { matchKey: "fuzzy" } });
    await decideCitation(db, A, B, "nominal");
    await undoCitationDecision(db, A, B);
    expect(sig(await read(db))).toEqual({ matchKey: "fuzzy" });
  });

  it("LLM 판정(decidedBy llm — verify.citation이 같은 함수로 낸 것)을 되돌리면 → pending · identityLlm.overruled · decidedBy 제거", async () => {
    const db = await createTestDb();
    await seed(db, { status: "pending", tier: "nominal", signals: { excerpt: "…Vaswani…" } });
    const identityLlm = { verdict: "same", reason: "제목·저자 일치", at: "2026-10-04T00:00:00.000Z", excerptHash: "abc", attempts: 1 };
    expect(await decideCitationIdentity(db, A, B, true, { identityLlm, decidedBy: "llm" })).toBe("approved");
    expect(sig(await read(db))).toMatchObject({ decidedBy: "llm", identityLlm, prev: { status: "pending", tier: "nominal" } });
    expect(await undoCitationDecision(db, A, B)).toBe("pending");
    const r = sig(await read(db));
    expect(r.identityLlm).toEqual({ ...identityLlm, overruled: true }); // 판정 기록은 남기고 표지만
    expect(r.decidedBy).toBeUndefined();
    expect(r.excerpt).toBe("…Vaswani…");
  });

  it("사람 판정 되돌리기는 overruled를 세우지 않는다(LLM이 못 정한 쌍을 사람이 판정했다가 무른 경우)", async () => {
    const db = await createTestDb();
    await seed(db, { status: "pending", tier: "nominal", signals: { identityLlm: { verdict: "unsure", reason: "r", at: "x", excerptHash: "h", attempts: 1 } } });
    await decideCitation(db, A, B, true);
    await undoCitationDecision(db, A, B);
    expect((sig(await read(db)).identityLlm as Record<string, unknown>).overruled).toBeUndefined();
  });

  it("prev 없는 판정(이 기능 전의 승인) · 미판정 행 · 없는 쌍 → not_found", async () => {
    const db = await createTestDb();
    await seed(db, { status: "pending", tier: "load" });
    expect(await undoCitationDecision(db, A, B)).toBe("not_found"); // 미판정
    await db.update(citations).set({ status: "approved" });
    expect(await undoCitationDecision(db, A, B)).toBe("not_found"); // prev 없음
    expect(await read(db)).toMatchObject({ status: "approved" });
    expect(await undoCitationDecision(db, B, A)).toBe("not_found");
  });
});

describe("재구축과의 맞물림(src/citations/build.ts)", () => {
  async function corpus() {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: bodyA },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready" },
    ]);
    await buildCitationsForCorpus(db);
    // 신원 질문을 만들려고 pending으로 내린다(arXiv 확정 쌍이라 재구축은 auto로 다시 만든다).
    await db.update(citations).set({ status: "pending" });
    return db;
  }

  it("approved 행: 재구축이 signals를 새로 짜도 prev를 옮겨 싣는다 → 재구축 뒤에도 되돌릴 수 있다", async () => {
    const db = await corpus();
    await decideCitation(db, A, B, true);
    await buildCitationsForCorpus(db);
    const r = await read(db);
    expect(r.status).toBe("approved");
    expect(parseCitationPrev(sig(r).prev)).toMatchObject({ status: "pending" });
    expect(await undoCitationDecision(db, A, B)).toBe("pending");
  });

  it("approved 행: 판정 때의 대조 재료(excerpt·matchEvidence)를 재구축이 잇는다 → 되돌린 신원 카드에 발췌가 남는다", async () => {
    const db = await corpus();
    const ev = { surname: "Vaswani", year: 2017, titleTokensHit: 3, titleTokensTotal: 4 };
    await db.update(citations).set({ signals: { ...sig(await read(db)), excerpt: "[2] A. Vaswani et al.", matchEvidence: ev } });
    await decideCitation(db, A, B, true);
    await buildCitationsForCorpus(db);
    expect(sig(await read(db))).toMatchObject({ excerpt: expect.any(String), matchEvidence: expect.anything() });
    await undoCitationDecision(db, A, B);
    expect(sig(await read(db)).excerpt).toEqual(expect.any(String));
  });

  it("rejected 행: 재구축이 건너뛰므로 prev가 그대로 → 되돌릴 수 있다", async () => {
    const db = await corpus();
    await decideCitation(db, A, B, false);
    await buildCitationsForCorpus(db);
    expect(parseCitationPrev(sig(await read(db)).prev)).toMatchObject({ status: "pending" });
    expect(await undoCitationDecision(db, A, B)).toBe("pending");
  });

  it("되돌린 행은 다시 재구축 대상 — 신호가 정한 상태로 갱신되고 prev·decided_at은 남지 않는다", async () => {
    const db = await corpus();
    await decideCitation(db, A, B, true);
    await undoCitationDecision(db, A, B);
    await buildCitationsForCorpus(db);
    const r = await read(db);
    expect(r).toMatchObject({ status: "auto", decidedAt: null }); // arXiv 1층 확정 → auto
    expect(sig(r).prev).toBeUndefined();
  });
});
