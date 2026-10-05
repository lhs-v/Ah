/**
 * single 묶음은 **변화가 있을 때만** 다시 싣는다(2026-10-05 감사 결론: 답이 바뀔 수 없으면 다시 묻지 않는다) — 회차를 실제로 굴려 본다.
 *
 * 선별 규칙(tests/curate/candidates.test.ts)과 도장(tests/curate/run.test.ts)은 각자 핀이 있지만, 이 기능의 약속은 둘이 **맞물려야** 선다:
 * "한 번 서고 조용해진다"는 선별이 읽는 지문과 도장이 적는 지문이 같은 좌표일 때만 참이다. 그래서 여기서는 아무것도 목으로 바꾸지 않고
 * runCurate를 PGlite 위에서 여러 회차 돌린다(가짜는 주입 지점 둘뿐 — 임베딩과 LLM 호출). 무엇이 실렸는지는 **LLM에 나간 프롬프트**에서 읽는다.
 *
 * 종전 single은 "논문 1편 ∧ 이미 실림"을 매주 30종씩 돌렸다. 그냥 없애면 생기는 구멍 넷(쌍 카드로만 실린 개념 · 본문이 바뀐 개념 ·
 * 임베딩 없는 개념 · 이 기록 이전의 행)이 아래 c·b·d·e다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { curatePairVerdicts, methodEmbeddings, methods, paperMethods, papers } from "@/db/schema";
import { NO_TEXT_HASH } from "@/curate/candidates";
import { runCurate } from "@/curate/run";

const SEEN = new Date("2026-09-10T00:00:00Z");

/** 개념 한 개 + 논문 링크 n편. 반환은 id. */
async function seedConcept(
  db: TestDb, slug: string, o: { links?: number; curatedAt?: Date | null; curatedTextHash?: string | null } = {},
): Promise<string> {
  const [m] = await db.insert(methods)
    .values({ name: slug, slug, curatedAt: o.curatedAt ?? null, curatedTextHash: o.curatedTextHash ?? null })
    .returning();
  await addPapers(db, m.id, slug, o.links ?? 1);
  return m.id;
}
async function addPapers(db: TestDb, methodId: string, tag: string, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    const [p] = await db.insert(papers).values({ title: `${tag}-paper-${i}-${Math.random()}`, status: "ready" }).returning();
    await db.insert(paperMethods).values({ paperId: p.id, methodId, source: "note" });
  }
}

/**
 * 한 회차를 돌리고 **LLM에 실제로 나간 카드**를 묶음별 slug 목록으로 돌려준다(프롬프트 한 장에는 한 묶음만 실린다 — runCurate).
 *   · 임베딩: 이름이 "twin-"으로 시작하는 개념은 전부 같은 벡터(쌍이 된다), 나머지는 텍스트마다 다른 축(쌍이 안 된다).
 *     `embedFails`의 이름은 500을 낸다(그 개념은 임베딩 행이 안 생긴다 — 한 건의 실패는 그 개념만 건너뛴다).
 *   · LLM: 기본은 정상 빈 답 `{}`. `garbage`면 못 읽는 출력.
 */
const axisByText = new Map<string, number>();
async function round(db: TestDb, o: { embedFails?: string[]; garbage?: boolean } = {}) {
  const prompts: string[] = [];
  const summary = await runCurate(db, {
    embed: async (text) => {
      if (o.embedFails?.some((name) => text.startsWith(name))) throw new Error("ollama embed 500");
      const v = Array.from({ length: 64 }, () => 0);
      if (text.startsWith("twin-")) { v[0] = 1; return v; }
      if (!axisByText.has(text)) axisByText.set(text, 1 + (axisByText.size % 63));
      v[axisByText.get(text)!] = 1;
      return v;
    },
    callLlm: async (prompt) => { prompts.push(prompt); return o.garbage ? "모르겠다" : "{}"; },
  });
  const shown = { fresh: [] as string[], single: [] as string[], pairs: [] as string[] };
  for (const p of prompts) {
    const slugs = Array.from(p.matchAll(/\(slug: ([^)]+)\)/g), (m) => m[1]).sort();
    if (/오른 적 없는 개념 [1-9]\d*종/.test(p)) shown.fresh.push(...slugs);
    else if (/본문이 바뀐 것 [1-9]\d*종/.test(p)) shown.single.push(...slugs);
    else if (/비슷한 이름 쌍 [1-9]\d*건/.test(p)) shown.pairs.push(...slugs);
    else throw new Error("어느 묶음의 프롬프트인지 못 읽었다 — 묶음 제목(src/curate/prompt.ts)이 바뀌었는가");
  }
  return { shown, calls: summary.calls, unreadable: summary.unreadable };
}
const QUIET = { shown: { fresh: [], single: [], pairs: [] }, calls: 0, unreadable: 0 };

const stampOf = async (db: TestDb, id: string) =>
  (await db.select({ curatedAt: methods.curatedAt, hash: methods.curatedTextHash }).from(methods).where(eq(methods.id, id)))[0];
const embedHashOf = async (db: TestDb, id: string) =>
  (await db.select({ h: methodEmbeddings.textHash }).from(methodEmbeddings).where(eq(methodEmbeddings.methodId, id)))[0]?.h;

describe("single 묶음 — 변화가 있을 때만 다시 싣는다(회차를 굴려 본다)", () => {
  it("a. fresh로 개별 판정을 받은 1편짜리 개념은 본문이 그대로면 다음 회차 single에 없다", async () => {
    const db = await createTestDb();
    const id = await seedConcept(db, "lone");

    expect(await round(db)).toEqual({ shown: { fresh: ["lone"], single: [], pairs: [] }, calls: 1, unreadable: 0 });
    // 개별 카드 도장 = 그 카드가 보여 준 본문의 지문(임베딩 text_hash와 같은 좌표).
    expect((await stampOf(db, id)).hash).toBe(await embedHashOf(db, id));
    expect((await stampOf(db, id)).hash).not.toBe(NO_TEXT_HASH);

    // 종전에는 여기서 single 1종 · 호출 1회가 매주 나갔다.
    expect(await round(db)).toEqual(QUIET);
    expect(await round(db)).toEqual(QUIET);
  });

  it("b. 본문 지문이 바뀌면 single에 한 번 서고, 그 뒤 다시 조용해진다", async () => {
    const db = await createTestDb();
    const id = await seedConcept(db, "rewritten");
    await round(db); // fresh로 한 번 봤다
    const before = (await stampOf(db, id)).hash;

    // 보강이 정의를 다시 쓴 것과 같은 효과 — 임베딩 입력 텍스트가 달라진다(다음 회차 ①이 재임베딩한다).
    await db.update(methods).set({ description: "보강이 새로 쓴 정의" }).where(eq(methods.id, id));

    expect(await round(db)).toEqual({ shown: { fresh: [], single: ["rewritten"], pairs: [] }, calls: 1, unreadable: 0 });
    const after = (await stampOf(db, id)).hash;
    expect(after).not.toBe(before);
    expect(after).toBe(await embedHashOf(db, id));
    expect(await round(db)).toEqual(QUIET);
  });

  it("c. 쌍 카드로만 실린 1편짜리 개념은 다음 회차 single에 한 번 선다 — 쌍 카드는 개념 하나를 보지 않았다", async () => {
    const db = await createTestDb();
    const a = await seedConcept(db, "twin-a");
    const b = await seedConcept(db, "twin-b");

    // 1회차: 둘은 쌍 카드에 서고(회차 내 배제로 fresh에는 안 선다), "다르다"로 기억된다.
    expect(await round(db)).toEqual({ shown: { fresh: [], single: [], pairs: ["twin-a", "twin-b"] }, calls: 1, unreadable: 0 });
    expect(await db.select().from(curatePairVerdicts)).toHaveLength(1);
    for (const id of [a, b]) {
      const s = await stampOf(db, id);
      expect(s.curatedAt).toBeInstanceOf(Date); // 쌍 도장 — fresh가 아니게 된다
      expect(s.hash).toBeNull();                // 개별 기록은 없다
    }

    // 2회차: 쌍은 기억으로 빠지고, 둘 다 개별로는 처음이라 single에 선다.
    expect(await round(db)).toEqual({ shown: { fresh: [], single: ["twin-a", "twin-b"], pairs: [] }, calls: 1, unreadable: 0 });
    expect(await round(db)).toEqual(QUIET);
  });

  it("d. 임베딩 없는 1편짜리: 한 번 서고('' 기록) 조용 — 나중에 임베딩이 생기면 한 번 더 선다", async () => {
    const db = await createTestDb();
    const id = await seedConcept(db, "no-vec", { curatedAt: SEEN }); // 이미 실린 적 있고 개별 기록은 없다
    const fails = { embedFails: ["no-vec"] };

    expect(await round(db, fails)).toEqual({ shown: { fresh: [], single: ["no-vec"], pairs: [] }, calls: 1, unreadable: 0 });
    expect(await embedHashOf(db, id)).toBeUndefined();
    expect((await stampOf(db, id)).hash).toBe(NO_TEXT_HASH);
    expect(await round(db, fails)).toEqual(QUIET); // 임베딩이 계속 없으면 계속 조용하다

    // 임베딩이 생겼다 — 지문이 "" → 값으로 바뀌어 한 번 더 서고, 다시 조용해진다.
    expect(await round(db)).toEqual({ shown: { fresh: [], single: ["no-vec"], pairs: [] }, calls: 1, unreadable: 0 });
    expect((await stampOf(db, id)).hash).toBe(await embedHashOf(db, id));
    expect(await round(db)).toEqual(QUIET);
  });

  it("e. 기존 데이터(curated_text_hash null ∧ 이미 실림 ∧ 1편)는 한 번 서고 조용해진다 — 백필 없이", async () => {
    const db = await createTestDb();
    await seedConcept(db, "legacy-1", { curatedAt: SEEN });
    await seedConcept(db, "legacy-2", { curatedAt: SEEN });

    expect(await round(db)).toEqual({ shown: { fresh: [], single: ["legacy-1", "legacy-2"], pairs: [] }, calls: 1, unreadable: 0 });
    expect(await round(db)).toEqual(QUIET);
  });

  it("f. 못 읽은 묶음은 지문도 도장도 안 찍혀 다음 회차에 그대로 다시 선다", async () => {
    const db = await createTestDb();
    const id = await seedConcept(db, "unread", { curatedAt: SEEN });

    expect(await round(db, { garbage: true })).toEqual({ shown: { fresh: [], single: ["unread"], pairs: [] }, calls: 1, unreadable: 1 });
    expect(await stampOf(db, id)).toEqual({ curatedAt: SEEN, hash: null });

    expect(await round(db)).toEqual({ shown: { fresh: [], single: ["unread"], pairs: [] }, calls: 1, unreadable: 0 });
    expect(await round(db)).toEqual(QUIET);
  });

  it("g. 논문이 2편 이상이 되면 single이 아니다 — 본문이 바뀌어도, 개별 기록이 없어도", async () => {
    const db = await createTestDb();
    const seen = await seedConcept(db, "grew");
    await round(db); // fresh로 한 번 봤다(1편)
    await addPapers(db, seen, "grew-more", 1);
    await db.update(methods).set({ description: "논문이 늘면서 정의도 바뀌었다" }).where(eq(methods.id, seen));
    await seedConcept(db, "two-legacy", { links: 2, curatedAt: SEEN });

    expect(await round(db)).toEqual(QUIET);
  });
});
