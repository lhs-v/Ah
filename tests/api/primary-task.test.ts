/**
 * 브리프 §4 — POST /api/papers/[id]/primary-task 한 트랜잭션(구 /triage의 축소판).
 *   (a) 404 논문 없음 (b) 400 taskId 형식·누락 (c) 400 이 논문의 태스크가 아님 (d) 전부 false 후 하나 true.
 * 구 부수효과(triage_confirmed_at·why_note·map_status)는 **건드리지 않는다** — 그것이 이 축소의 요지다.
 * 라우트는 얇은 어댑터라 테스트는 로직(setPrimaryTask)에 건다(map-status-route.test.ts 관례).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { papers, tasks, paperTasks } from "@/db/schema";
import { setPrimaryTask } from "@/app/api/papers/[id]/primary-task/logic";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });

const NIL = "00000000-0000-4000-8000-000000000000";

async function seedPaper(title = "P") {
  const [p] = await db.insert(papers).values({ title, status: "ready", mapStatus: "pending_entry" }).returning();
  return p;
}
async function seedTask(slug: string) {
  const [t] = await db.insert(tasks).values({ name: slug, slug }).returning();
  return t;
}
async function paperRow(id: string) {
  const [row] = await db
    .select({ triageConfirmedAt: papers.triageConfirmedAt, whyNote: papers.whyNote, mapStatus: papers.mapStatus })
    .from(papers)
    .where(eq(papers.id, id));
  return row;
}
async function linksOf(paperId: string) {
  return db
    .select({ taskId: paperTasks.taskId, isPrimary: paperTasks.isPrimary, source: paperTasks.source })
    .from(paperTasks)
    .where(eq(paperTasks.paperId, paperId));
}

describe("setPrimaryTask — 가드", () => {
  it("없는 논문 → 404", async () => {
    const r = await setPrimaryTask(db, NIL, { taskId: NIL });
    expect(r).toEqual({ ok: false, status: 404, error: "not_found", message: "논문 없음" });
  });

  it("uuid가 아닌 논문 id → 404(500이 아니다 — 응답 표에 400 URL은 없다)", async () => {
    expect(await setPrimaryTask(db, "not-a-uuid", { taskId: NIL }))
      .toEqual({ ok: false, status: 404, error: "not_found", message: "논문 없음" });
  });

  it("taskId가 없으면 400(빈 요청이 primary를 통째로 내리지 않는다)", async () => {
    const p = await seedPaper();
    const t = await seedTask("lm");
    await db.insert(paperTasks).values({ paperId: p.id, taskId: t.id, isPrimary: true, source: "cwc" });

    expect(await setPrimaryTask(db, p.id, {})).toEqual({ ok: false, status: 400, error: "taskId가 필요합니다" });
    // 기존 배치는 그대로 — 실패한 요청이 primary를 없애면 논문 Area가 통째로 사라진다.
    expect((await linksOf(p.id))[0].isPrimary).toBe(true);
  });

  /** M-3 — uuid가 아닌 id를 그대로 where절에 내리면 Postgres가 던져 **500**이 된다(사용자 잘못을
   *  서버 고장으로 보고하는 셈). events/ack과 같은 isUuid 관문으로 400을 말한다. */
  it("uuid가 아닌 태스크 id → 400(500이 아니다)", async () => {
    const p = await seedPaper();
    expect(await setPrimaryTask(db, p.id, { taskId: "not-a-uuid" }))
      .toEqual({ ok: false, status: 400, error: "taskId는 uuid 형식이어야 합니다" });
  });

  it("이 논문에 안 붙은 태스크면 400(링크 없는 primary를 만들어 주지 않는다)", async () => {
    const p = await seedPaper();
    const mine = await seedTask("lm");
    const other = await seedTask("vision");
    await db.insert(paperTasks).values({ paperId: p.id, taskId: mine.id, isPrimary: true, source: "cwc" });

    const r = await setPrimaryTask(db, p.id, { taskId: other.id });
    expect(r).toEqual({ ok: false, status: 400, error: "이 논문의 태스크가 아님" });
    const links = await linksOf(p.id);
    expect(links).toEqual([{ taskId: mine.id, isPrimary: true, source: "cwc" }]);
  });
});

describe("setPrimaryTask — 바꾸기", () => {
  it("primary는 하나만 참으로 남는다(기존 primary는 내려간다)", async () => {
    const p = await seedPaper();
    const a = await seedTask("a");
    const b = await seedTask("b");
    await db.insert(paperTasks).values([
      { paperId: p.id, taskId: a.id, isPrimary: true, source: "cwc" },
      { paperId: p.id, taskId: b.id, isPrimary: false, source: "note_auto" },
    ]);

    expect(await setPrimaryTask(db, p.id, { taskId: b.id })).toEqual({ ok: true });
    const links = await linksOf(p.id);
    expect(links.filter((l) => l.isPrimary).map((l) => l.taskId)).toEqual([b.id]);
    // source는 배치가 아니라 출처다 — primary를 옮겨도 그대로 남는다(provenance 보존).
    expect(links.find((l) => l.taskId === b.id)?.source).toBe("note_auto");
  });

  it("같은 태스크를 두 번 세워도 멱등이다(확인 시각 같은 멱등 가드가 없어도 안전하다)", async () => {
    const p = await seedPaper();
    const a = await seedTask("a");
    await db.insert(paperTasks).values({ paperId: p.id, taskId: a.id, isPrimary: false, source: "cwc" });

    expect(await setPrimaryTask(db, p.id, { taskId: a.id })).toEqual({ ok: true });
    expect(await setPrimaryTask(db, p.id, { taskId: a.id })).toEqual({ ok: true });
    expect((await linksOf(p.id)).filter((l) => l.isPrimary).length).toBe(1);
  });

  /** 축소의 요지 — 구 /triage가 겸하던 세 부수효과는 전부 다른 주인에게 갔다(§1·§2·§5). */
  it("triage_confirmed_at·why_note·map_status는 무접촉이다", async () => {
    const p = await seedPaper();
    const a = await seedTask("a");
    await db.insert(paperTasks).values({ paperId: p.id, taskId: a.id, isPrimary: false, source: "cwc" });

    await setPrimaryTask(db, p.id, { taskId: a.id });
    expect(await paperRow(p.id)).toEqual({
      triageConfirmedAt: null, whyNote: null, mapStatus: "pending_entry",
    });
  });
});
