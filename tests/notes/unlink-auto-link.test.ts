/**
 * 자동 링크 해제 한 건(개념 층 §5) — 구 /api/classify/batch의 unlink 갈래가 남은 자리.
 *   1부: 채널 기술자 unlinkAuto(3채널 전부 — note_auto 행만 지운다). 구 classify-batch.test.ts에서
 *        바이트 그대로 옮겼다(계약이 바뀌지 않았다는 뜻).
 *   2부: unlinkAutoLink — 재상정 가드 행·멱등·404/400·주 태스크 승계.
 * 승인·거절·동반 승인은 정리 카드와 함께 폐지됐다(새 개념은 인입에서 자동 승인 — §2.1).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import {
  benchmarks, classifyInbox, methods, paperBenchmarks, paperMethods, paperTasks, papers, tasks,
} from "@/db/schema";
import { NOTE_CHANNELS, type NoteChannelKey } from "@/notes/note-channels";
import { unlinkAutoLink } from "@/notes/unlink-auto-link";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });

const NIL = "00000000-0000-4000-8000-000000000000";

async function seedPaper(title = "P") {
  const [p] = await db.insert(papers).values({ title, status: "ready" }).returning();
  return p;
}

/** 채널별 엔티티·링크 픽스처 — 테이블·컬럼이 갈리는 자리만 여기서 갈린다(approve-suggestion.test.ts 관례). */
type Fx = {
  seedEntity: (slug: string) => Promise<string>;
  insertLink: (paperId: string, entityId: string, source: string) => Promise<void>;
  links: (paperId: string) => Promise<Array<{ entityId: string; source: string }>>;
};
const FX: Record<NoteChannelKey, Fx> = {
  task: {
    seedEntity: async (slug) => (await db.insert(tasks).values({ name: slug, slug }).returning())[0].id,
    insertLink: async (paperId, entityId, source) => {
      await db.insert(paperTasks).values({ paperId, taskId: entityId, isPrimary: false, source: source as "note_auto" });
    },
    links: async (paperId) =>
      db.select({ entityId: paperTasks.taskId, source: paperTasks.source }).from(paperTasks).where(eq(paperTasks.paperId, paperId)),
  },
  concept: {
    seedEntity: async (slug) => (await db.insert(methods).values({ name: slug, slug }).returning())[0].id,
    insertLink: async (paperId, entityId, source) => {
      await db.insert(paperMethods).values({ paperId, methodId: entityId, source: source as "note_auto" });
    },
    links: async (paperId) =>
      db.select({ entityId: paperMethods.methodId, source: paperMethods.source }).from(paperMethods).where(eq(paperMethods.paperId, paperId)),
  },
  benchmark: {
    seedEntity: async (slug) => (await db.insert(benchmarks).values({ name: slug, slug, origin: "promoted" }).returning())[0].id,
    insertLink: async (paperId, entityId, source) => {
      await db.insert(paperBenchmarks).values({ paperId, benchmarkId: entityId, source: source as "note_auto" });
    },
    links: async (paperId) =>
      db.select({ entityId: paperBenchmarks.benchmarkId, source: paperBenchmarks.source }).from(paperBenchmarks).where(eq(paperBenchmarks.paperId, paperId)),
  },
};

// ── 1부: 채널 기술자 unlinkAuto(구 classify-batch.test.ts에서 그대로 옮긴다) ─────────
describe.each(NOTE_CHANNELS.map((c) => [c.key, c] as const))("unlinkAuto — %s 채널", (key, ch) => {
  const fx = () => FX[key];

  it("source='note_auto' 링크를 지우고 true", async () => {
    const p = await seedPaper();
    const id = await fx().seedEntity("alpha");
    await fx().insertLink(p.id, id, "note_auto");

    expect(await ch.unlinkAuto(db, { paperId: p.id, entityId: id })).toBe(true);
    expect(await fx().links(p.id)).toHaveLength(0);
  });

  it("사람 승인 링크(cwc 등)는 지우지 않고 false — 해제는 자동 링크에만 쓴다", async () => {
    const p = await seedPaper();
    const id = await fx().seedEntity("alpha");
    await fx().insertLink(p.id, id, "cwc");

    expect(await ch.unlinkAuto(db, { paperId: p.id, entityId: id })).toBe(false);
    expect(await fx().links(p.id)).toHaveLength(1);
  });

  it("다른 논문의 같은 엔티티 링크는 건드리지 않는다", async () => {
    const mine = await seedPaper("mine");
    const other = await seedPaper("other");
    const id = await fx().seedEntity("alpha");
    await fx().insertLink(mine.id, id, "note_auto");
    await fx().insertLink(other.id, id, "note_auto");

    expect(await ch.unlinkAuto(db, { paperId: mine.id, entityId: id })).toBe(true);
    expect(await fx().links(other.id)).toHaveLength(1);
  });

  it("지울 행이 없으면 false(멱등 — 두 번 해제해도 오류가 아니다)", async () => {
    const p = await seedPaper();
    const id = await fx().seedEntity("alpha");
    expect(await ch.unlinkAuto(db, { paperId: p.id, entityId: id })).toBe(false);
  });
});

// ── 2부: unlinkAutoLink ────────────────────────────────────────────────────
describe("unlinkAutoLink — 개념 해제(POST /api/concepts/[id]/unlink 본체)", () => {
  it("자동 링크를 지우고 재상정 가드 행을 남긴다(다음 suggest가 되살리지 못하게)", async () => {
    const p = await seedPaper();
    const id = await FX.concept.seedEntity("adam");
    await FX.concept.insertLink(p.id, id, "note_auto");

    const res = await unlinkAutoLink(db, { paperId: p.id, kind: "concept", entityId: id });

    expect(res).toEqual({ ok: true, unlinked: true });
    expect(await FX.concept.links(p.id)).toEqual([]);
    const [guard] = await db.select().from(classifyInbox).where(eq(classifyInbox.kind, "note_concept_link"));
    expect(guard.status).toBe("rejected");
    expect(guard.payload).toEqual({ paperId: p.id, slug: "adam", reason: "unlinked", quotes: [], isNew: false });
  });

  it("두 번 눌러도 안전하다 — 링크가 없으면 unlinked=false, 가드 행은 하나뿐", async () => {
    const p = await seedPaper();
    const id = await FX.concept.seedEntity("adam");
    await FX.concept.insertLink(p.id, id, "note_auto");
    await unlinkAutoLink(db, { paperId: p.id, kind: "concept", entityId: id });
    const again = await unlinkAutoLink(db, { paperId: p.id, kind: "concept", entityId: id });

    expect(again).toEqual({ ok: true, unlinked: false });
    expect(await db.select().from(classifyInbox)).toHaveLength(1);
  });

  it("사람 손이 닿은 링크(cwc·manual·note)는 지우지 않는다 — 카드가 보여 준 적 없는 행이다", async () => {
    const p = await seedPaper();
    const id = await FX.concept.seedEntity("sgd");
    await FX.concept.insertLink(p.id, id, "cwc");

    expect(await unlinkAutoLink(db, { paperId: p.id, kind: "concept", entityId: id })).toEqual({ ok: true, unlinked: false });
    expect(await FX.concept.links(p.id)).toEqual([{ entityId: id, source: "cwc" }]);
  });

  it("없는 논문·없는 개념·uuid 아닌 id는 404(개념·태스크 명사로 말한다)", async () => {
    const p = await seedPaper();
    const id = await FX.concept.seedEntity("adam");
    expect(await unlinkAutoLink(db, { paperId: NIL, kind: "concept", entityId: id }))
      .toEqual({ ok: false, status: 404, error: "not_found", message: "논문 없음" });
    expect(await unlinkAutoLink(db, { paperId: p.id, kind: "concept", entityId: NIL }))
      .toEqual({ ok: false, status: 404, error: "not_found", message: "개념 없음" });
    expect(await unlinkAutoLink(db, { paperId: p.id, kind: "concept", entityId: "not-a-uuid" }))
      .toEqual({ ok: false, status: 404, error: "not_found", message: "개념 없음" });
    expect(await unlinkAutoLink(db, { paperId: "not-a-uuid", kind: "concept", entityId: id }))
      .toEqual({ ok: false, status: 404, error: "not_found", message: "논문 없음" });
    expect(await unlinkAutoLink(db, { paperId: p.id, kind: "task", entityId: NIL }))
      .toEqual({ ok: false, status: 404, error: "not_found", message: "태스크 없음" });
  });

  it("가드 행이 이미 있으면(pending·rejected) 새로 쌓지 않는다", async () => {
    const p = await seedPaper();
    const id = await FX.concept.seedEntity("adam");
    await FX.concept.insertLink(p.id, id, "note_auto");
    await db.insert(classifyInbox).values({
      kind: "note_concept_link", status: "pending",
      payload: { paperId: p.id, slug: "adam", reason: "r", quotes: [], isNew: true },
    });

    await unlinkAutoLink(db, { paperId: p.id, kind: "concept", entityId: id });

    const rows = await db.select().from(classifyInbox).where(and(
      eq(classifyInbox.kind, "note_concept_link"), eq(classifyInbox.status, "pending"),
    ));
    expect(await db.select().from(classifyInbox)).toHaveLength(1);
    expect(rows).toHaveLength(1);   // 기존 pending 행 그대로(가드는 둘 다 읽으므로 한 행이면 충분)
  });
});
