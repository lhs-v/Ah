import { describe, it, expect } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, citations, citationMentions } from "@/db/schema";
import { judgeBatch, parseVerdict, buildJudgePrompt, JUDGE_APPLY_CONFIDENCE } from "@/citations/llm-judge";
import type { LlmProvider } from "@/llm/types";

/** 고정 판정을 내리는 목 provider — 프롬프트 무관, 지정 verdict를 JSON으로 반환. 호출 수 기록. */
function mockProvider(verdict: { tier: "load" | "nominal"; confidence: number } | string): LlmProvider & { calls: number } {
  const fn = async () => {
    tracked.calls++;
    const text = typeof verdict === "string" ? verdict : JSON.stringify(verdict);
    return { text, provider: "mock", model: "mock" };
  };
  const tracked = Object.assign(fn, { calls: 0 });
  return tracked;
}

async function seedGrayCitation(db: Awaited<ReturnType<typeof createTestDb>>) {
  const [a] = await db.insert(papers).values({ title: "Citing Paper", publicationDate: "2020-06" }).returning();
  const [b] = await db.insert(papers).values({ title: "Cited Paper", publicationDate: "2016-06" }).returning();
  // 회색지대: needsLlm=true, auto 상태(빗변 없음·신호 없음 가정)
  await db.insert(citations).values({
    citingId: a.id, citedId: b.id, tier: "nominal", grade: 0, origin: "local", status: "auto",
    signals: { needsLlm: true, intents: ["background"], mentionCount: 1, sections: ["related"] },
  });
  await db.insert(citationMentions).values({ citingId: a.id, citedId: b.id, ord: 0, sentence: "We follow the setup of prior work.", section: "related" });
  return { a, b };
}

describe("parseVerdict — 방어적 파싱", () => {
  it("정상 JSON을 파싱한다", () => {
    expect(parseVerdict('{"tier":"load","confidence":0.9}')).toEqual({ tier: "load", confidence: 0.9 });
  });
  it("코드펜스·산문 감싸기를 벗겨낸다", () => {
    expect(parseVerdict('```json\n{"tier":"nominal","confidence":0.3}\n```')).toEqual({ tier: "nominal", confidence: 0.3 });
    expect(parseVerdict('Here: {"tier":"load","confidence":0.8} done')).toEqual({ tier: "load", confidence: 0.8 });
  });
  it("비 JSON·스키마 이탈은 null", () => {
    expect(parseVerdict("not json")).toBeNull();
    expect(parseVerdict('{"tier":"maybe","confidence":0.9}')).toBeNull();
    expect(parseVerdict('{"tier":"load"}')).toBeNull();
  });
  it("confidence를 0~1로 클램프한다", () => {
    expect(parseVerdict('{"tier":"load","confidence":1.5}')?.confidence).toBe(1);
    expect(parseVerdict('{"tier":"load","confidence":-0.2}')?.confidence).toBe(0);
  });
  it("문자열 confidence는 숫자로 코어션, 파싱 불가는 null (07-19 하드닝)", () => {
    // LLM이 confidence를 따옴표로 감싸 주는 경우 — 숫자로 강제.
    expect(parseVerdict('{"tier":"load","confidence":"0.9"}')).toEqual({ tier: "load", confidence: 0.9 });
    // 숫자로 못 바꾸는 문자열(NaN)은 유효 판정 아님 → null(적용 안 됨).
    expect(parseVerdict('{"tier":"load","confidence":"abc"}')).toBeNull();
    // confidence 필드 누락(undefined→NaN)도 null.
    expect(parseVerdict('{"tier":"load"}')).toBeNull();
  });
});

describe("buildJudgePrompt — 영어 프롬프트", () => {
  it("제목·멘션·intents를 담고 strict JSON을 지시한다", () => {
    const p = buildJudgePrompt({ citingTitle: "A", citedTitle: "B", mentions: ["s1", "s2"], intents: ["methodology"] });
    expect(p).toContain('"A"');
    expect(p).toContain('"B"');
    expect(p).toContain("methodology");
    expect(p).toContain("strict JSON");
    // 한국어 금지 — ASCII 지시문
    expect(/[가-힣]/.test(p)).toBe(false);
  });
  it("멘션 없으면 참고문헌 매칭만 있었음을 명시한다", () => {
    const p = buildJudgePrompt({ citingTitle: "A", citedTitle: "B", mentions: [], intents: [] });
    expect(p).toContain("No in-text sentences");
  });
});

describe("judgeBatch — 적용 분기·signals 기록·멱등", () => {
  it("conf≥0.7이면 tier 확정·llmJudged·needsLlm 해제(status auto 유지)", async () => {
    const db = await createTestDb();
    const { a, b } = await seedGrayCitation(db);
    const prov = mockProvider({ tier: "load", confidence: 0.9 });

    const res = await judgeBatch(db, 20, prov);
    expect(res.skipped).toBeUndefined();
    expect(res.candidates).toBe(1);
    expect(res.judged).toBe(1);
    expect(res.applied).toBe(1);
    expect(res.promoted).toBe(0);
    expect(prov.calls).toBe(1);

    const [row] = await db.select().from(citations).where(and(eq(citations.citingId, a.id), eq(citations.citedId, b.id)));
    expect(row.tier).toBe("load");
    expect(row.status).toBe("auto"); // 적용은 status 불변
    const sig = row.signals as Record<string, unknown>;
    expect(sig.needsLlm).toBe(false);
    expect(sig.llmJudged).toBe(true);
    expect(sig.llmTier).toBe("load");
    expect(sig.llmConfidence).toBe(0.9);
  });

  it("load conf<0.7이면 status='pending' 승격(사람 몫), needsLlm 유지·판정 흔적 기록", async () => {
    const db = await createTestDb();
    const { a, b } = await seedGrayCitation(db);
    const prov = mockProvider({ tier: "load", confidence: 0.5 });

    const res = await judgeBatch(db, 20, prov);
    expect(res.applied).toBe(0);
    expect(res.promoted).toBe(1);

    const [row] = await db.select().from(citations).where(and(eq(citations.citingId, a.id), eq(citations.citedId, b.id)));
    expect(row.status).toBe("pending");
    expect(row.tier).toBe("nominal"); // 미적용 — 컬럼 불변
    const sig = row.signals as Record<string, unknown>;
    expect(sig.llmJudged).toBe(true);
    expect(sig.llmConfidence).toBe(0.5);
    // 승격은 needsLlm을 지우지 않는다(사람 검토 전까지 해소 안 됨)
    expect(sig.needsLlm).toBe(true);
  });

  it("nominal 판정은 확신이 낮아도 적용(2026-09-24) — 기본값과 같아 사람에게 보낼 것이 없다", async () => {
    const db = await createTestDb();
    const { a, b } = await seedGrayCitation(db);
    const prov = mockProvider({ tier: "nominal", confidence: 0.3 });

    const res = await judgeBatch(db, 20, prov);
    expect(res.applied).toBe(1);
    expect(res.promoted).toBe(0);

    const [row] = await db.select().from(citations).where(and(eq(citations.citingId, a.id), eq(citations.citedId, b.id)));
    expect(row.status).toBe("auto");
    expect(row.tier).toBe("nominal");
    const sig = row.signals as Record<string, unknown>;
    expect(sig).toMatchObject({ llmJudged: true, llmTier: "nominal", llmConfidence: 0.3, needsLlm: false });
  });

  it("파싱 실패(비 JSON)는 parseFailed로 세고 행을 건드리지 않는다", async () => {
    const db = await createTestDb();
    const { a, b } = await seedGrayCitation(db);
    const prov = mockProvider("garbage not json");

    const res = await judgeBatch(db, 20, prov);
    expect(res.judged).toBe(1);
    expect(res.parseFailed).toBe(1);
    expect(res.applied).toBe(0);
    expect(res.promoted).toBe(0);

    const [row] = await db.select().from(citations).where(and(eq(citations.citingId, a.id), eq(citations.citedId, b.id)));
    expect(row.tier).toBe("nominal"); // 불변
    expect(row.status).toBe("auto");
  });

  it("needsLlm=false 인용은 후보에 들지 않는다(멱등: 재실행 시 no-op)", async () => {
    const db = await createTestDb();
    const { a, b } = await seedGrayCitation(db);
    const prov = mockProvider({ tier: "load", confidence: 0.95 });

    const first = await judgeBatch(db, 20, prov);
    expect(first.applied).toBe(1);
    // 두 번째 실행: needsLlm이 false로 해제됐으므로 후보 0
    const second = await judgeBatch(db, 20, prov);
    expect(second.candidates).toBe(0);
    expect(second.judged).toBe(0);
    expect(prov.calls).toBe(1); // 두 번째는 provider 미호출

    void a; void b;
  });

  it("approved/rejected 인용은 needsLlm이어도 대상에서 제외한다(사용자 판정 존중)", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "C", publicationDate: "2020-06" }).returning();
    const [b] = await db.insert(papers).values({ title: "D", publicationDate: "2016-06" }).returning();
    await db.insert(citations).values({
      citingId: a.id, citedId: b.id, tier: "nominal", grade: 0, origin: "local", status: "rejected",
      signals: { needsLlm: true },
    });
    const prov = mockProvider({ tier: "load", confidence: 0.95 });
    const res = await judgeBatch(db, 20, prov);
    expect(res.candidates).toBe(0);
    expect(prov.calls).toBe(0);
  });

  it("JUDGE_APPLY_CONFIDENCE 경계(정확히 0.7)는 적용된다", async () => {
    const db = await createTestDb();
    await seedGrayCitation(db);
    const prov = mockProvider({ tier: "load", confidence: JUDGE_APPLY_CONFIDENCE });
    const res = await judgeBatch(db, 20, prov);
    expect(res.applied).toBe(1);
    expect(res.promoted).toBe(0);
  });
});
