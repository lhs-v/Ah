/**
 * 스펙 §4.C·§10 — POST /api/papers/[id]/triage 한 트랜잭션.
 *   (a) 404 논문 없음 (b) 409 이미 확인 (c) skip은 (e)만 (d) primary 갱신 또는 후보 승인 (e) 확인 시각·
 *   whyNote·mapStatus='active'.
 * 라우트는 얇은 어댑터라 테스트는 로직(triagePaper)에 건다(map-status-route.test.ts 관례).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { papers, tasks, paperTasks, classifyInbox } from "@/db/schema";
import { triagePaper } from "@/app/api/papers/[id]/triage/logic";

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

describe("triagePaper — 가드", () => {
  it("없는 논문 → 404", async () => {
    const r = await triagePaper(db, NIL, { skip: true });
    expect(r).toEqual({ ok: false, status: 404, error: "논문 없음" });
  });

  it("이미 확인된 논문 → 409(두 번째 호출은 아무것도 바꾸지 않는다)", async () => {
    const p = await seedPaper();
    expect(await triagePaper(db, p.id, { skip: true, whyNote: "첫 확인" })).toEqual({ ok: true });
    const r = await triagePaper(db, p.id, { skip: true, whyNote: "둘째 확인" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(409);
    expect((await paperRow(p.id)).whyNote).toBe("첫 확인");   // 409는 덮어쓰지 않는다
  });

  /** M-3 — uuid가 아닌 id를 그대로 where절에 내리면 Postgres가 던져 **500**이 된다(사용자 잘못을
   *  서버 고장으로 보고하는 셈). events/ack과 같은 isUuid 관문으로 400을 말한다. */
  it("uuid가 아닌 태스크 id → 400(500이 아니다)", async () => {
    const p = await seedPaper();
    expect(await triagePaper(db, p.id, { primaryTaskId: "not-a-uuid" }))
      .toEqual({ ok: false, status: 400, error: "primaryTaskId는 uuid 형식이어야 합니다" });
    expect(await triagePaper(db, p.id, { candidateTaskId: "42" }))
      .toEqual({ ok: false, status: 400, error: "candidateTaskId는 uuid 형식이어야 합니다" });
    expect((await paperRow(p.id)).triageConfirmedAt).toBe(null); // 확인도 찍히지 않는다
  });

  /** M-4 — 건너뛰기도 아니고 고를 것도 안 보낸 요청은 아무 일도 안 하면서 확인 시각만 찍었다.
   *  그 논문은 카드가 다시 뜨지 않아(멱등 409) 사람이 고칠 손잡이를 잃는다. */
  it("skip도 아니고 태스크도 없으면 400(빈 확인이 논문을 잠그지 않는다)", async () => {
    const p = await seedPaper();
    const r = await triagePaper(db, p.id, { whyNote: "그냥 궁금해서" });
    expect(r).toEqual({ ok: false, status: 400, error: "태스크를 고르거나 건너뛰기를 선택해야 합니다" });
    expect((await paperRow(p.id)).triageConfirmedAt).toBe(null);
    // skip:true는 그대로 통과한다(확인을 겸한 입장 — §3.3)
    expect(await triagePaper(db, p.id, { skip: true })).toEqual({ ok: true });
  });
});

describe("triagePaper — primary 경로", () => {
  it("primary는 하나만 참으로 남는다(기존 primary는 내려간다)", async () => {
    const p = await seedPaper();
    const t1 = await seedTask("nlp");
    const t2 = await seedTask("vision");
    await db.insert(paperTasks).values([
      { paperId: p.id, taskId: t1.id, isPrimary: true, source: "cwc" },
      { paperId: p.id, taskId: t2.id, isPrimary: false, source: "cwc" },
    ]);

    expect(await triagePaper(db, p.id, { primaryTaskId: t2.id })).toEqual({ ok: true });

    const links = await linksOf(p.id);
    expect(links.filter((l) => l.isPrimary).map((l) => l.taskId)).toEqual([t2.id]);
    expect(links).toHaveLength(2);                      // 링크를 새로 만들지도 지우지도 않는다
    expect(links.every((l) => l.source === "cwc")).toBe(true);   // source는 건드리지 않는다
  });

  it("그 논문의 태스크가 아니면 400(링크를 만들어 주지 않는다)", async () => {
    const p = await seedPaper();
    const t1 = await seedTask("nlp");
    const other = await seedTask("audio");
    await db.insert(paperTasks).values({ paperId: p.id, taskId: t1.id, isPrimary: true, source: "cwc" });

    const r = await triagePaper(db, p.id, { primaryTaskId: other.id });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(400);

    expect(await linksOf(p.id)).toHaveLength(1);
    expect((await paperRow(p.id)).triageConfirmedAt).toBeNull();   // 롤백 — 확인 시각도 안 찍힌다
    expect((await paperRow(p.id)).mapStatus).toBe("pending_entry");
  });
});

describe("triagePaper — 후보(0개) 경로", () => {
  it("pending unclassified_paper 행을 approveUnclassifiedPaper로 승인한다(링크 생성·primary·인박스 approved)", async () => {
    const p = await seedPaper();
    const t = await seedTask("nlp");
    const [card] = await db
      .insert(classifyInbox)
      .values({ kind: "unclassified_paper", status: "pending", payload: { paperId: p.id, candidateTaskId: t.id } })
      .returning();

    expect(await triagePaper(db, p.id, { candidateTaskId: t.id })).toEqual({ ok: true });

    const links = await linksOf(p.id);
    expect(links).toEqual([{ taskId: t.id, isPrimary: true, source: "manual" }]);
    const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, card.id));
    expect(row.status).toBe("approved");
  });

  it("pending unclassified_paper 행이 없으면 400 — 링크를 직접 삽입하지 않는다", async () => {
    const p = await seedPaper();
    const t = await seedTask("nlp");
    const r = await triagePaper(db, p.id, { candidateTaskId: t.id });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(400);
    expect(await linksOf(p.id)).toHaveLength(0);
    expect((await paperRow(p.id)).triageConfirmedAt).toBeNull();
  });

  it("실존하지 않는 태스크면 400(approveUnclassifiedPaper 검증 그대로)·인박스 행은 pending으로 남는다", async () => {
    const p = await seedPaper();
    const [card] = await db
      .insert(classifyInbox)
      .values({ kind: "unclassified_paper", status: "pending", payload: { paperId: p.id } })
      .returning();

    const r = await triagePaper(db, p.id, { candidateTaskId: NIL });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(400);
    const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, card.id));
    expect(row.status).toBe("pending");
  });

  it("다른 논문의 pending 행을 집지 않는다(payload.paperId로 좁힌다)", async () => {
    const mine = await seedPaper("mine");
    const other = await seedPaper("other");
    const t = await seedTask("nlp");
    await db
      .insert(classifyInbox)
      .values({ kind: "unclassified_paper", status: "pending", payload: { paperId: other.id } });

    const r = await triagePaper(db, mine.id, { candidateTaskId: t.id });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(400);
    expect(await linksOf(other.id)).toHaveLength(0);
  });
});

describe("triagePaper — 확인 시각·whyNote·mapStatus", () => {
  it("skip: true는 분류를 건드리지 않고 확인·입장만 한다", async () => {
    const p = await seedPaper();
    const t = await seedTask("nlp");
    await db.insert(paperTasks).values({ paperId: p.id, taskId: t.id, isPrimary: false, source: "cwc" });

    expect(await triagePaper(db, p.id, { skip: true })).toEqual({ ok: true });

    const row = await paperRow(p.id);
    expect(row.triageConfirmedAt).toBeInstanceOf(Date);
    expect(row.mapStatus).toBe("active");               // 건너뛰기도 입장한다(§3.3)
    expect((await linksOf(p.id))[0].isPrimary).toBe(false);   // primary를 만들어 주지 않는다
  });

  it("whyNote는 trim·300자 절단·빈 문자열은 null", async () => {
    const a = await seedPaper("a");
    expect(await triagePaper(db, a.id, { skip: true, whyNote: "   왜 보는가   " })).toEqual({ ok: true });
    expect((await paperRow(a.id)).whyNote).toBe("왜 보는가");

    const b = await seedPaper("b");
    expect(await triagePaper(db, b.id, { skip: true, whyNote: "가".repeat(400) })).toEqual({ ok: true });
    expect((await paperRow(b.id)).whyNote).toHaveLength(300);

    const c = await seedPaper("c");
    expect(await triagePaper(db, c.id, { skip: true, whyNote: "   " })).toEqual({ ok: true });
    expect((await paperRow(c.id)).whyNote).toBeNull();
  });

  it("shelved 논문도 확인하면 active로 입장한다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", mapStatus: "shelved" }).returning();
    expect(await triagePaper(db, p.id, { skip: true })).toEqual({ ok: true });
    expect((await paperRow(p.id)).mapStatus).toBe("active");
  });
});
