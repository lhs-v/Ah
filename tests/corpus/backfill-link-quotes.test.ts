import { describe, it, expect, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, classifyInbox, tasks, paperTasks, methods, paperMethods } from "@/db/schema";
import { backfillLinkQuotes } from "@/corpus/backfill-link-quotes";

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => { db = await createTestDb(); });

async function seedPaper() {
  const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
  return p;
}

async function methodLink(paperId: string, slug: string, quotes: string[] | null = null, status: "active" | "merged" = "active") {
  const [m] = await db.insert(methods).values({ name: slug, slug, status }).returning();
  await db.insert(paperMethods).values({ paperId, methodId: m.id, source: "note", quotes });
  return m;
}

async function taskLink(paperId: string, slug: string, quotes: string[] | null = null) {
  const [t] = await db.insert(tasks).values({ name: slug, slug }).returning();
  await db.insert(paperTasks).values({ paperId, taskId: t.id, source: "manual", quotes });
  return t;
}

const methodQuotes = async (paperId: string, methodId: string) =>
  (await db.select({ quotes: paperMethods.quotes }).from(paperMethods)
    .where(and(eq(paperMethods.paperId, paperId), eq(paperMethods.methodId, methodId))))[0].quotes;

const taskQuotes = async (paperId: string, taskId: string) =>
  (await db.select({ quotes: paperTasks.quotes }).from(paperTasks)
    .where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.taskId, taskId))))[0].quotes;

describe("backfillLinkQuotes (승인분 일회성 백필 — 잡 큐 밖·idempotent)", () => {
  it("승인 카드의 payload quotes를 note 링크에 채운다 — approvedAs 교정 slug 우선", async () => {
    const p = await seedPaper();
    const x = await methodLink(p.id, "x");
    // E-1 교정 승인: 원 제안 'wrong'이 'right'로 교정 — 실제 링크는 right에 있다.
    // wrong에도 링크를 심어 둔다: 교정 카드가 원 slug를 건드리면 안 된다는 것까지 못박는다.
    const right = await methodLink(p.id, "right");
    const wrong = await methodLink(p.id, "wrong");
    await db.insert(classifyInbox).values([
      { kind: "note_concept_link", status: "approved", payload: { paperId: p.id, slug: "x", reason: "r", quotes: ["x의 근거"], isNew: false } },
      {
        kind: "note_concept_link", status: "approved",
        payload: { paperId: p.id, slug: "wrong", reason: "r", quotes: ["교정 근거"], isNew: false, approvedAs: { slug: "right", name: "Right" } },
      },
    ]);
    const res = await backfillLinkQuotes(db);
    expect(res).toEqual({ filled: 2, skippedHasQuotes: 0, skippedEmpty: 0, noLink: 0 });
    expect(await methodQuotes(p.id, x.id)).toEqual(["x의 근거"]);
    expect(await methodQuotes(p.id, right.id)).toEqual(["교정 근거"]); // 교정 slug의 링크가 채워진다
    expect(await methodQuotes(p.id, wrong.id)).toBeNull(); // 원 slug는 손대지 않는다
  });

  it("idempotent — 두 번 돌려도 같고, 이미 quotes 있는 링크는 안 덮는다(skippedHasQuotes)", async () => {
    const p = await seedPaper();
    const a = await methodLink(p.id, "a"); // null → 채워질 대상
    const b = await methodLink(p.id, "b", ["원본"]); // note_auto 선충전 등 — 덮으면 안 된다
    await db.insert(classifyInbox).values([
      { kind: "note_concept_link", status: "approved", payload: { paperId: p.id, slug: "a", reason: "r", quotes: ["채움"], isNew: false } },
      { kind: "note_concept_link", status: "approved", payload: { paperId: p.id, slug: "b", reason: "r", quotes: ["새것"], isNew: false } },
    ]);
    const first = await backfillLinkQuotes(db);
    expect(first).toEqual({ filled: 1, skippedHasQuotes: 1, skippedEmpty: 0, noLink: 0 });
    const second = await backfillLinkQuotes(db); // 재실행 — 1회차가 채운 것도 이제 '이미 있음'
    expect(second).toEqual({ filled: 0, skippedHasQuotes: 2, skippedEmpty: 0, noLink: 0 });
    expect(await methodQuotes(p.id, a.id)).toEqual(["채움"]);
    expect(await methodQuotes(p.id, b.id)).toEqual(["원본"]);
  });

  it("rejected·pending 카드는 건드리지 않는다(approved 외 status·다른 kind 무시)", async () => {
    const p = await seedPaper();
    const c = await methodLink(p.id, "c");
    await db.insert(classifyInbox).values([
      { kind: "note_concept_link", status: "rejected", payload: { paperId: p.id, slug: "c", reason: "r", quotes: ["거절된 근거"], isNew: false } },
      { kind: "note_concept_link", status: "pending", payload: { paperId: p.id, slug: "c", reason: "r", quotes: ["대기 근거"], isNew: false } },
      // 벤치마크 채널은 링크 인용 백필 대상 kind가 아니다(task·concept만) — approved라도 무시.
      { kind: "note_benchmark_link", status: "approved", payload: { paperId: p.id, slug: "vision", reason: "r", quotes: ["bench 근거"], isNew: false } },
    ]);
    const res = await backfillLinkQuotes(db);
    expect(res).toEqual({ filled: 0, skippedHasQuotes: 0, skippedEmpty: 0, noLink: 0 });
    expect(await methodQuotes(p.id, c.id)).toBeNull();
  });

  it("링크가 없는 승인 카드(수동 삭제·merged 개념 등)는 noLink로 세고 계속 진행한다", async () => {
    const p = await seedPaper();
    // ghost: 엔티티는 있으나 링크 행이 없다(수동 삭제).
    await db.insert(methods).values({ name: "ghost", slug: "ghost", status: "active" });
    // merged-one: 링크는 있으나 개념이 non-active — 해소는 active만(승인 경로와 같은 규칙).
    const merged = await methodLink(p.id, "merged-one", null, "merged");
    const ok = await methodLink(p.id, "ok");
    await db.insert(classifyInbox).values([
      { kind: "note_concept_link", status: "approved", payload: { paperId: p.id, slug: "ghost", reason: "r", quotes: ["g"], isNew: false } },
      { kind: "note_concept_link", status: "approved", payload: { paperId: p.id, slug: "merged-one", reason: "r", quotes: ["m"], isNew: false } },
      { kind: "note_concept_link", status: "approved", payload: { paperId: p.id, slug: "ok", reason: "r", quotes: ["살아남는 근거"], isNew: false } },
    ]);
    const res = await backfillLinkQuotes(db);
    expect(res).toEqual({ filled: 1, skippedHasQuotes: 0, skippedEmpty: 0, noLink: 2 });
    expect(await methodQuotes(p.id, ok.id)).toEqual(["살아남는 근거"]); // 앞의 noLink가 진행을 막지 않는다
    expect(await methodQuotes(p.id, merged.id)).toBeNull(); // merged는 죽은 포인터 — 백필이 되살리지 않는다
  });

  it("quotes 빈 카드는 쓰지 않는다(skippedEmpty — 링크 null 유지 = 재실행 복구 기회 보존) · 비문자열 원소는 걸러 문자열만 저장", async () => {
    const p = await seedPaper();
    const e1 = await methodLink(p.id, "e1"); // quotes: [] 카드
    const e2 = await methodLink(p.id, "e2"); // 문자열+쓰레기 혼재 카드
    const e3 = await methodLink(p.id, "e3"); // 전부 비문자열 카드
    await db.insert(classifyInbox).values([
      { kind: "note_concept_link", status: "approved", payload: { paperId: p.id, slug: "e1", reason: "r", quotes: [], isNew: false } },
      // 백필은 파서(parseSuggestOutput)를 거치지 않는 유일한 쓰기 경로 — 비문자열 방어가 여기 있어야 한다.
      { kind: "note_concept_link", status: "approved", payload: { paperId: p.id, slug: "e2", reason: "r", quotes: ["실제 인용", 42, null, { bad: true }], isNew: false } },
      { kind: "note_concept_link", status: "approved", payload: { paperId: p.id, slug: "e3", reason: "r", quotes: [123, false], isNew: false } },
    ]);
    const res = await backfillLinkQuotes(db);
    expect(res).toEqual({ filled: 1, skippedHasQuotes: 0, skippedEmpty: 2, noLink: 0 });
    // []를 그대로 쓰면 coalesce가 non-null로 봐서 SUGGEST_PROMPT_VERSION 재실행 복구가 영구히 막힌다 — null 유지가 계약.
    expect(await methodQuotes(p.id, e1.id)).toBeNull();
    expect(await methodQuotes(p.id, e2.id)).toEqual(["실제 인용"]);
    expect(await methodQuotes(p.id, e3.id)).toBeNull();
  });

  it("task kind도 동형이다 — 채움·approvedAs 우선·빈 quotes 건너뜀·선충전 안 덮음", async () => {
    const p = await seedPaper();
    const tx = await taskLink(p.id, "tx");
    const tright = await taskLink(p.id, "tright");
    const twrong = await taskLink(p.id, "twrong");
    const tempty = await taskLink(p.id, "tempty");
    // 선충전 링크 — 리뷰 무력화 E가 잡은 구멍: task 쪽 skippedHasQuotes 선판정을 지워도
    // 이 케이스 없이는 전부 초록이었다(집계만 왜곡 — filled 오산). method 쪽과 동형으로 문다.
    const tfull = await taskLink(p.id, "tfull", ["선충전"]);
    await db.insert(classifyInbox).values([
      { kind: "note_task_link", status: "approved", payload: { paperId: p.id, slug: "tx", reason: "r", quotes: ["t 근거"], isNew: false } },
      {
        kind: "note_task_link", status: "approved",
        payload: { paperId: p.id, slug: "twrong", reason: "r", quotes: ["t 교정 근거"], isNew: false, approvedAs: { slug: "tright", name: "TRight" } },
      },
      { kind: "note_task_link", status: "approved", payload: { paperId: p.id, slug: "tempty", reason: "r", quotes: [], isNew: false } },
      { kind: "note_task_link", status: "approved", payload: { paperId: p.id, slug: "tfull", reason: "r", quotes: ["새 값"], isNew: false } },
    ]);
    const res = await backfillLinkQuotes(db);
    expect(res).toEqual({ filled: 2, skippedHasQuotes: 1, skippedEmpty: 1, noLink: 0 });
    expect(await taskQuotes(p.id, tx.id)).toEqual(["t 근거"]);
    expect(await taskQuotes(p.id, tright.id)).toEqual(["t 교정 근거"]);
    expect(await taskQuotes(p.id, twrong.id)).toBeNull();
    expect(await taskQuotes(p.id, tempty.id)).toBeNull();
    expect(await taskQuotes(p.id, tfull.id)).toEqual(["선충전"]);
  });
});
