/**
 * T9 §7.8 — 수집 파이프라인이 끝나면 웹 서버가 러너를 **깨우기만** 한다(LLM 호출 없음 — 규율 유지).
 * 조건은 "이 잡을 done으로 닫은 뒤 그 논문에 pending·running 잡이 하나도 없을 때"다: 스텝마다
 * 보내면 한 논문이 여덟 번 깨우고, 아예 안 보내면 30초 안전망까지 기다린다.
 * notify는 주입한다 — 실 NOTIFY는 PGlite에 수신자가 없어 관찰할 수 없고, 관찰하고 싶은 것은
 * "언제 부르는가"라는 조건이지 전송 자체가 아니다.
 */
import { describe, it, expect, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs } from "@/db/schema";
import { runNextJob, type StepRegistry } from "@/ingest/queue";

const noop = async () => {};
const registry = (): StepRegistry => ({
  fetch_pdf: vi.fn(noop), extract: vi.fn(noop), metadata: vi.fn(noop), embed: vi.fn(noop),
  reception: vi.fn(noop), references: vi.fn(noop), graph: vi.fn(noop), cwc: vi.fn(noop),
});

describe("runNextJob — paper_ready NOTIFY(§7.8)", () => {
  it("마지막 잡을 done으로 닫으면 paper_ready:<id>를 보낸다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: p.id, step: "graph" });
    const notify = vi.fn(async () => {});

    expect(await runNextJob(db, registry(), { notify })).toBe(true);
    expect(notify).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith(db, `paper_ready:${p.id}`);
  });

  it("같은 논문에 pending 잡이 남아 있으면 보내지 않는다(스텝마다 깨우지 않는다)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: p.id, step: "embed" });
    await db.insert(ingestJobs).values({ paperId: p.id, step: "reception" });
    const notify = vi.fn(async () => {});

    await runNextJob(db, registry(), { notify });
    expect(notify).not.toHaveBeenCalled();

    // 남은 하나를 마저 돌리면 그때 깨운다.
    await runNextJob(db, registry(), { notify });
    expect(notify).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith(db, `paper_ready:${p.id}`);
  });

  it("다른 논문의 잡은 세지 않는다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({}).returning();
    const [b] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: a.id, step: "graph" });
    await db.insert(ingestJobs).values({ paperId: b.id, step: "graph" });
    const notify = vi.fn(async () => {});

    await runNextJob(db, registry(), { notify });
    expect(notify).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith(db, `paper_ready:${a.id}`);
  });

  it("NOTIFY 실패는 삼킨다 — 잡 처리 결과가 달라지지 않는다(30초 안전망이 덮는다)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: p.id, step: "graph" });
    const notify = vi.fn(async () => { throw new Error("connection lost"); });

    await expect(runNextJob(db, registry(), { notify })).resolves.toBe(true);
    const [job] = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, p.id));
    expect(job.status).toBe("done");
  });

  it("스텝이 실패해 잡이 pending으로 되돌아가면 보내지 않는다(아직 안 끝났다)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: p.id, step: "graph" });
    const r = registry();
    r.graph = vi.fn(async () => { throw new Error("boom"); });
    const notify = vi.fn(async () => {});

    await runNextJob(db, r, { notify });
    expect(notify).not.toHaveBeenCalled();
  });
});

/**
 * 자동 입장(2026-09-20 사용자 결정 §2) — 분류 카드가 폐지되며 "지도 입장"을 눌러 줄 사람이 없다.
 * 파이프라인이 그 논문의 마지막 잡을 닫는 그 자리에서 pending_entry(도착 라운지)만 active로 올린다.
 * shelved는 사람이 내린 결정이라 건드리지 않는다.
 */
describe("runNextJob — 자동 입장(map_status)", () => {
  const mapStatusOf = async (db: Awaited<ReturnType<typeof createTestDb>>, id: string) => {
    const [row] = await db.select({ mapStatus: papers.mapStatus }).from(papers).where(eq(papers.id, id));
    return row.mapStatus;
  };

  it("마지막 잡이 닫히면 pending_entry → active(ready만 — needs_review로 멈춘 논문은 세우지 않는다)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ status: "ready", mapStatus: "pending_entry" }).returning();
    await db.insert(ingestJobs).values({ paperId: p.id, step: "graph" });

    await runNextJob(db, registry(), { notify: async () => {} });
    expect(await mapStatusOf(db, p.id)).toBe("active");

    // metadata 해소 실패는 throw 없이 needs_review로 고치고 다음 잡을 인큐하지 않아 같은 "말단"에 닿는다 —
    // 제목도 초록도 없는 점을 지도에 세우지 않는다(성공 경로도 requireReady).
    const [q] = await db.insert(papers).values({ status: "needs_review", mapStatus: "pending_entry" }).returning();
    await db.insert(ingestJobs).values({ paperId: q.id, step: "metadata" });
    await runNextJob(db, registry(), { notify: async () => {} });
    expect(await mapStatusOf(db, q.id)).toBe("pending_entry");
  });

  it("아직 남은 잡이 있으면 입장시키지 않는다(파이프라인 말단 한 번)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ status: "ready", mapStatus: "pending_entry" }).returning();
    await db.insert(ingestJobs).values({ paperId: p.id, step: "embed" });
    await db.insert(ingestJobs).values({ paperId: p.id, step: "reception" });

    await runNextJob(db, registry(), { notify: async () => {} });
    expect(await mapStatusOf(db, p.id)).toBe("pending_entry");
    await runNextJob(db, registry(), { notify: async () => {} });
    expect(await mapStatusOf(db, p.id)).toBe("active");
  });

  /**
   * 리뷰 1 #6 — 말단 스텝(graph·cwc)이 3회 실패하면 남는 잡이 없어 성공 경로의 자동 입장이 영영
   * 안 돈다. 사람에게 물을 카드도 없으므로 여기서 닫되, **읽을 수 있는 논문(ready)만** 들인다.
   */
  it("말단 잡이 영구 실패해도 ready 논문은 입장시킨다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ status: "ready", mapStatus: "pending_entry" }).returning();
    await db.insert(ingestJobs).values({ paperId: p.id, step: "graph", attempts: 2 });
    const r = registry();
    r.graph = vi.fn(async () => { throw new Error("boom"); });

    await runNextJob(db, r, { notify: async () => {} });
    const [job] = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, p.id));
    expect(job.status).toBe("failed");
    expect(await mapStatusOf(db, p.id)).toBe("active");
  });

  it("failed 논문은 들이지 않는다(열 것이 없는 점을 지도에 세우지 않는다)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ status: "processing", mapStatus: "pending_entry" }).returning();
    await db.insert(ingestJobs).values({ paperId: p.id, step: "extract", attempts: 2 });
    const r = registry();
    r.extract = vi.fn(async () => { throw new Error("boom"); });

    await runNextJob(db, r, { notify: async () => {} });
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.status).toBe("failed");         // critical 스텝이라 논문도 failed
    expect(after.mapStatus).toBe("pending_entry");
  });

  it("shelved 논문은 그대로다(사람이 내린 결정을 파이프라인이 뒤집지 않는다)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ mapStatus: "shelved" }).returning();
    await db.insert(ingestJobs).values({ paperId: p.id, step: "graph" });

    await runNextJob(db, registry(), { notify: async () => {} });
    expect(await mapStatusOf(db, p.id)).toBe("shelved");
  });
});
