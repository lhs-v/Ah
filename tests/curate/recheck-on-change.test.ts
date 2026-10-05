/**
 * 다시 볼 개념(recheck — 구 single) 묶음은 **변화가 있을 때만** 다시 싣는다(2026-10-05 감사 결론: 답이 바뀔 수 없으면 다시 묻지 않는다)
 * — 회차를 실제로 굴려 본다.
 *
 * 선별 규칙(tests/curate/candidates.test.ts)과 도장(tests/curate/run.test.ts)은 각자 핀이 있지만, 이 기능의 약속은 둘이 **맞물려야** 선다:
 * "한 번 서고 조용해진다"는 선별이 읽는 지문과 도장이 적는 지문이 같은 좌표일 때만 참이다. 그래서 여기서는 아무것도 목으로 바꾸지 않고
 * runCurate를 PGlite 위에서 여러 회차 돌린다(가짜는 주입 지점 둘뿐 — 임베딩과 LLM 호출). 무엇이 실렸는지는 **LLM에 나간 프롬프트**에서 읽는다.
 *
 * 종전 단일 묶음(single)은 "논문 1편 ∧ 이미 실림"을 매주 30종씩 돌렸다. 그냥 없애면 생기는 구멍 넷(쌍 카드로만 실린 개념 · 본문이 바뀐
 * 개념 · 임베딩 없는 개념 · 이 기록 이전의 행)이 아래 c·b·d·e다. 그 뒤 편수 조건도 뺐다(10-05 레퍼런스 조사: 다시 보는 계기는 근거 수가
 * 아니라 내용의 변화) — 논문 0편·2편 이상인 개념이 쌍 카드로만 실리면 개별 판정을 영영 못 받던 구멍이 g·c2이고, 편수가 풀리면서 필요해진
 * 여러 장·안전판이 h·i다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { curatePairVerdicts, methodEmbeddings, methods, paperMethods, papers } from "@/db/schema";
import { CURATE_BATCH_MAX, CURATE_RECHECK_MAX_BATCHES, NO_TEXT_HASH } from "@/curate/candidates";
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
/** 이미 실렸고 개별 기록은 없는 개념 n종을 한 번에(논문 0편) — 여러 장·안전판 테스트의 재료. `at(i)` = i번째의 curated_at. */
async function seedLegacyMany(db: TestDb, prefix: string, n: number, at: (i: number) => Date): Promise<string[]> {
  const slugs = Array.from({ length: n }, (_, i) => `${prefix}-${String(i + 1).padStart(3, "0")}`);
  await db.insert(methods).values(slugs.map((slug, i) => ({ name: slug, slug, curatedAt: at(i) })));
  return slugs;
}

/**
 * 한 회차를 돌리고 **LLM에 실제로 나간 카드**를 묶음별 slug 목록으로 돌려준다(프롬프트 한 장에는 한 묶음만 실린다 — runCurate).
 *   · 임베딩: 이름이 "twin-"으로 시작하는 개념은 전부 같은 벡터(쌍이 된다), 나머지는 텍스트마다 다른 두 축(서로 겹쳐야 한 축 —
 *     코사인 ≤ 0.5라 쌍이 안 된다). `embedFails`의 이름은 500을 낸다(그 개념은 임베딩 행이 안 생긴다 — 한 건의 실패는 그 개념만 건너뛴다).
 *   · LLM: 기본은 정상 빈 답 `{}`. `garbage`면 못 읽는 출력.
 */
const indexByText = new Map<string, number>();
async function round(db: TestDb, o: { embedFails?: string[]; garbage?: boolean } = {}) {
  const prompts: string[] = [];
  const summary = await runCurate(db, {
    embed: async (text) => {
      if (o.embedFails?.some((name) => text.startsWith(name))) throw new Error("ollama embed 500");
      const v = Array.from({ length: 129 }, () => 0);
      if (text.startsWith("twin-")) { v[0] = 1; return v; }
      if (!indexByText.has(text)) indexByText.set(text, indexByText.size);
      const i = indexByText.get(text)!;
      v[1 + (i % 61)] = 1;
      v[62 + (Math.floor(i / 61) % 67)] = 1;
      return v;
    },
    callLlm: async (prompt) => { prompts.push(prompt); return o.garbage ? "모르겠다" : "{}"; },
  });
  const shown = { fresh: [] as string[], recheck: [] as string[], pairs: [] as string[] };
  /** 묶음별 **장마다** 실린 수 — 여러 장으로 갈렸는지 본다. */
  const sheets = { fresh: [] as number[], recheck: [] as number[], pairs: [] as number[] };
  for (const p of prompts) {
    const slugs = Array.from(p.matchAll(/\(slug: ([^)]+)\)/g), (m) => m[1]).sort();
    const key = /오른 적 없는 개념 [1-9]\d*종/.test(p) ? "fresh"
      : /본문이 바뀐 것 [1-9]\d*종/.test(p) ? "recheck"
      : /비슷한 이름 쌍 [1-9]\d*건/.test(p) ? "pairs"
      : null;
    if (key == null) throw new Error("어느 묶음의 프롬프트인지 못 읽었다 — 묶음 제목(src/curate/prompt.ts)이 바뀌었는가");
    shown[key].push(...slugs);
    sheets[key].push(slugs.length);
  }
  return { shown, sheets, calls: summary.calls, unreadable: summary.unreadable };
}
/** 장 구성까지는 안 보는 단언용 — 묶음별 slug·호출 수·못 읽은 수만. */
async function roundBrief(db: TestDb, o: Parameters<typeof round>[1] = {}) {
  const { shown, calls, unreadable } = await round(db, o);
  return { shown, calls, unreadable };
}
const QUIET = { shown: { fresh: [], recheck: [], pairs: [] }, calls: 0, unreadable: 0 };

const stampOf = async (db: TestDb, id: string) =>
  (await db.select({ curatedAt: methods.curatedAt, hash: methods.curatedTextHash }).from(methods).where(eq(methods.id, id)))[0];
const embedHashOf = async (db: TestDb, id: string) =>
  (await db.select({ h: methodEmbeddings.textHash }).from(methodEmbeddings).where(eq(methodEmbeddings.methodId, id)))[0]?.h;

describe("다시 볼 개념 묶음 — 변화가 있을 때만 다시 싣는다(회차를 굴려 본다)", () => {
  it("a. fresh로 개별 판정을 받은 개념은 본문이 그대로면 다음 회차에 다시 서지 않는다 — 논문이 몇 편이든", async () => {
    const db = await createTestDb();
    const id = await seedConcept(db, "lone");
    await seedConcept(db, "none", { links: 0 });
    await seedConcept(db, "many", { links: 3 });

    expect(await roundBrief(db)).toEqual({ shown: { fresh: ["lone", "many", "none"], recheck: [], pairs: [] }, calls: 1, unreadable: 0 });
    // 개별 카드 도장 = 그 카드가 보여 준 본문의 지문(임베딩 text_hash와 같은 좌표).
    expect((await stampOf(db, id)).hash).toBe(await embedHashOf(db, id));
    expect((await stampOf(db, id)).hash).not.toBe(NO_TEXT_HASH);

    // 종전에는 여기서 1편짜리 "lone"이 매주 다시 나갔다.
    expect(await roundBrief(db)).toEqual(QUIET);
    expect(await roundBrief(db)).toEqual(QUIET);
  });

  it("b. 본문 지문이 바뀌면 한 번 서고, 그 뒤 다시 조용해진다", async () => {
    const db = await createTestDb();
    const id = await seedConcept(db, "rewritten");
    await round(db); // fresh로 한 번 봤다
    const before = (await stampOf(db, id)).hash;

    // 보강이 정의를 다시 쓴 것과 같은 효과 — 임베딩 입력 텍스트가 달라진다(다음 회차 ①이 재임베딩한다).
    await db.update(methods).set({ description: "보강이 새로 쓴 정의" }).where(eq(methods.id, id));

    expect(await roundBrief(db)).toEqual({ shown: { fresh: [], recheck: ["rewritten"], pairs: [] }, calls: 1, unreadable: 0 });
    const after = (await stampOf(db, id)).hash;
    expect(after).not.toBe(before);
    expect(after).toBe(await embedHashOf(db, id));
    expect(await roundBrief(db)).toEqual(QUIET);
  });

  it("c. 쌍 카드로만 실린 개념은 다음 회차에 한 번 선다 — 쌍 카드는 개념 하나를 보지 않았다", async () => {
    const db = await createTestDb();
    const a = await seedConcept(db, "twin-a");
    const b = await seedConcept(db, "twin-b");

    // 1회차: 둘은 쌍 카드에 서고(회차 내 배제로 fresh에는 안 선다), "다르다"로 기억된다.
    expect(await roundBrief(db)).toEqual({ shown: { fresh: [], recheck: [], pairs: ["twin-a", "twin-b"] }, calls: 1, unreadable: 0 });
    expect(await db.select().from(curatePairVerdicts)).toHaveLength(1);
    for (const id of [a, b]) {
      const s = await stampOf(db, id);
      expect(s.curatedAt).toBeInstanceOf(Date); // 쌍 도장 — fresh가 아니게 된다
      expect(s.hash).toBeNull();                // 개별 기록은 없다
    }

    // 2회차: 쌍은 기억으로 빠지고, 둘 다 개별로는 처음이라 다시 볼 개념에 선다.
    expect(await roundBrief(db)).toEqual({ shown: { fresh: [], recheck: ["twin-a", "twin-b"], pairs: [] }, calls: 1, unreadable: 0 });
    expect(await roundBrief(db)).toEqual(QUIET);
  });

  it("c2. 쌍 카드로만 실린 **2편짜리·0편짜리** 개념도 다음 회차에 선다 — 구 single(1편만)은 이 둘을 영영 개별로 못 봤다", async () => {
    const db = await createTestDb();
    await seedConcept(db, "twin-two", { links: 2 });
    await seedConcept(db, "twin-zero", { links: 0 });

    expect(await roundBrief(db)).toEqual({ shown: { fresh: [], recheck: [], pairs: ["twin-two", "twin-zero"].sort() }, calls: 1, unreadable: 0 });
    expect(await roundBrief(db)).toEqual({ shown: { fresh: [], recheck: ["twin-two", "twin-zero"].sort(), pairs: [] }, calls: 1, unreadable: 0 });
    expect(await roundBrief(db)).toEqual(QUIET);
  });

  it("d. 임베딩 없는 개념: 한 번 서고('' 기록) 조용 — 나중에 임베딩이 생기면 한 번 더 선다", async () => {
    const db = await createTestDb();
    const id = await seedConcept(db, "no-vec", { curatedAt: SEEN }); // 이미 실린 적 있고 개별 기록은 없다
    const fails = { embedFails: ["no-vec"] };

    expect(await roundBrief(db, fails)).toEqual({ shown: { fresh: [], recheck: ["no-vec"], pairs: [] }, calls: 1, unreadable: 0 });
    expect(await embedHashOf(db, id)).toBeUndefined();
    expect((await stampOf(db, id)).hash).toBe(NO_TEXT_HASH);
    expect(await roundBrief(db, fails)).toEqual(QUIET); // 임베딩이 계속 없으면 계속 조용하다

    // 임베딩이 생겼다 — 지문이 "" → 값으로 바뀌어 한 번 더 서고, 다시 조용해진다.
    expect(await roundBrief(db)).toEqual({ shown: { fresh: [], recheck: ["no-vec"], pairs: [] }, calls: 1, unreadable: 0 });
    expect((await stampOf(db, id)).hash).toBe(await embedHashOf(db, id));
    expect(await roundBrief(db)).toEqual(QUIET);
  });

  it("e. 기존 데이터(curated_text_hash null ∧ 이미 실림)는 편수와 무관하게 한 번 서고 조용해진다 — 백필 없이", async () => {
    const db = await createTestDb();
    await seedConcept(db, "legacy-1", { curatedAt: SEEN });
    await seedConcept(db, "legacy-2", { curatedAt: SEEN, links: 2 });
    await seedConcept(db, "legacy-0", { curatedAt: SEEN, links: 0 });

    expect(await roundBrief(db)).toEqual({ shown: { fresh: [], recheck: ["legacy-0", "legacy-1", "legacy-2"], pairs: [] }, calls: 1, unreadable: 0 });
    expect(await roundBrief(db)).toEqual(QUIET);
  });

  it("f. 못 읽은 묶음은 지문도 도장도 안 찍혀 다음 회차에 그대로 다시 선다", async () => {
    const db = await createTestDb();
    const id = await seedConcept(db, "unread", { curatedAt: SEEN });

    expect(await roundBrief(db, { garbage: true })).toEqual({ shown: { fresh: [], recheck: ["unread"], pairs: [] }, calls: 1, unreadable: 1 });
    expect(await stampOf(db, id)).toEqual({ curatedAt: SEEN, hash: null });

    expect(await roundBrief(db)).toEqual({ shown: { fresh: [], recheck: ["unread"], pairs: [] }, calls: 1, unreadable: 0 });
    expect(await roundBrief(db)).toEqual(QUIET);
  });

  it("g. 다시 보는 계기는 편수가 아니라 변화다 — 논문이 늘기만 하면 조용하고, 2편 이상이어도 본문이 바뀌면 한 번 선다", async () => {
    const db = await createTestDb();
    const id = await seedConcept(db, "grew");
    await round(db); // fresh로 한 번 봤다(1편)

    // 논문만 늘었다(1편 → 2편) — 본문이 그대로라 다시 묻지 않는다.
    await addPapers(db, id, "grew-more", 1);
    expect(await roundBrief(db)).toEqual(QUIET);

    // 2편인 채로 본문이 바뀌었다 — 구 single은 "2편 이상"이라며 영영 안 봤다. 이제 한 번 서고 조용해진다.
    await db.update(methods).set({ description: "논문이 늘면서 정의도 바뀌었다" }).where(eq(methods.id, id));
    expect(await roundBrief(db)).toEqual({ shown: { fresh: [], recheck: ["grew"], pairs: [] }, calls: 1, unreadable: 0 });
    expect(await roundBrief(db)).toEqual(QUIET);
  });

  it("h. 31종 이상이면 30종씩 여러 장으로 순서대로 호출한다 — 가장 오래 안 본 것부터, 한 회차에 다 싣고 조용해진다", async () => {
    const db = await createTestDb();
    // 처음 적용 때의 모양: 이미 본 개념 65종이 한꺼번에 선다. curated_at을 1초씩 벌려 순서를 결정적으로 만든다.
    const slugs = await seedLegacyMany(db, "legacy", 65, (i) => new Date(SEEN.getTime() + i * 1000));

    const r = await round(db);
    expect(r.calls).toBe(3);
    expect(r.sheets).toEqual({ fresh: [], recheck: [30, 30, 5], pairs: [] });
    expect(r.shown.recheck).toEqual(slugs);
    expect(await roundBrief(db)).toEqual(QUIET);
  });

  it("i. 안전판(10장 = 300종)에 닿으면 넘친 것은 다음 회차에 선다 — 가장 오래 안 본 순이라 굶지 않는다", async () => {
    const db = await createTestDb();
    const max = CURATE_RECHECK_MAX_BATCHES * CURATE_BATCH_MAX;
    const slugs = await seedLegacyMany(db, "legacy", max + 2, (i) => new Date(SEEN.getTime() + i * 1000));

    const first = await round(db);
    expect(first.calls).toBe(CURATE_RECHECK_MAX_BATCHES);
    expect(first.sheets.recheck).toEqual(Array.from({ length: CURATE_RECHECK_MAX_BATCHES }, () => CURATE_BATCH_MAX));
    expect(first.shown.recheck).toEqual(slugs.slice(0, max));

    // 넘친 둘(가장 최근에 실렸던 것)이 다음 회차의 전부다 — 앞 300종은 지문이 찍혀 조용하다.
    expect(await roundBrief(db)).toEqual({ shown: { fresh: [], recheck: slugs.slice(max), pairs: [] }, calls: 1, unreadable: 0 });
    expect(await roundBrief(db)).toEqual(QUIET);
  }, 120_000);
});
