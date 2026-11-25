/**
 * 추천 행동 API(2026-10-21 추천 스펙 §4 · 브리프 F) — 라우트는 @/db/client 싱글턴을 쓰므로 PGlite를 끼운다(visits-route 관례).
 *   POST /api/papers/collect { …, entryVia: "recommend", recommendationId } — 논문(입장 경로 recommend/user) + 원장 collected·paper_id(한 트랜잭션)
 *     · 이미 서재에 있으면 그 논문으로 collected · PDF가 없으면 서지만 있는 논문으로 collected · not_collectable(신원 없음)이면 원장 그대로 · 형식 오류 400 · recommendationId 없으면 종전(gap_collect)
 *   POST /api/recommend/[id]/dismiss — 200 · 다시 누르면 409 · 형식 오류·없는 id 404
 */
import { describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { papers, recommendationBatches, recommendations } from "@/db/schema";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { POST as collect } from "@/app/api/papers/collect/route";
import { POST as dismiss } from "@/app/api/recommend/[id]/dismiss/route";

const COMPONENTS = {
  interest: 0.5, similarity: 0.5, structural: 1, velocity: null, centroidId: null, centroidLabel: null, centroidKind: null,
  sources: { kinds: [], citers: 0, citedBy: 0, seedPaperId: null }, taskAffinity: 0, methodAffinity: 0, titleOnly: false,
};

async function pick(over: { s2Id: string; arxivId?: string | null }) {
  const db = await dbPromise;
  const [b] = await db.insert(recommendationBatches).values({ trigger: "weekly", profile: { computedAt: "x", centroids: [] }, poolSize: 1 }).returning();
  const [r] = await db.insert(recommendations).values({
    batchId: b.id, position: 0, s2Id: over.s2Id, arxivId: over.arxivId ?? null, title: `T ${over.s2Id}`, slot: "exploit", score: 1, components: COMPONENTS, reason: "r",
  }).returning();
  return r;
}
const rowOf = async (id: string) => (await (await dbPromise).select().from(recommendations).where(eq(recommendations.id, id)))[0];
const post = (url: string, body: unknown) =>
  new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });

describe("POST /api/papers/collect — 추천 한 편", () => {
  it("queued — 입장 경로 recommend/user · 원장 collected·paper_id·acted_at", async () => {
    const r = await pick({ s2Id: "RQ", arxivId: "2501.00001" });
    const res = await collect(post("http://localhost/api/papers/collect", { s2Id: "RQ", arxivId: "2501.00001", title: "T", entryVia: "recommend", recommendationId: r.id }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result).toBe("queued");
    const [p] = await (await dbPromise).select().from(papers).where(eq(papers.id, body.paperId));
    expect(p).toMatchObject({ entryVia: "recommend", entryBy: "user", arxivId: "2501.00001", s2Id: "RQ" });
    expect(await rowOf(r.id)).toMatchObject({ action: "collected", paperId: body.paperId });
    expect((await rowOf(r.id)).actedAt).toBeInstanceOf(Date);
  });

  it("exists — 이미 서재에 있으면 그 논문으로 collected(새 논문 없음)", async () => {
    const db = await dbPromise;
    const [existing] = await db.insert(papers).values({ title: "있음", s2Id: "REX", status: "ready" }).returning();
    const r = await pick({ s2Id: "REX", arxivId: "2501.00002" });
    const res = await collect(post("http://localhost/api/papers/collect", { s2Id: "REX", arxivId: "2501.00002", entryVia: "recommend", recommendationId: r.id }));
    expect(await res.json()).toEqual({ result: "exists", paperId: existing.id });
    expect(await rowOf(r.id)).toMatchObject({ action: "collected", paperId: existing.id });
  });

  it("arXiv·OA PDF 없음 — 서지만 있는 논문으로 들이고(noPdf no_open_pdf · 2026-11-25) 원장은 collected · 신원이 하나도 없으면 400(원장 그대로)", async () => {
    const r = await pick({ s2Id: "RNC" });
    const res = await collect(post("http://localhost/api/papers/collect", { s2Id: "RNC", entryVia: "recommend", recommendationId: r.id }));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body).toMatchObject({ result: "queued", noPdf: "no_open_pdf" });
    expect(await rowOf(r.id)).toMatchObject({ action: "collected", paperId: body.paperId });
    const r2 = await pick({ s2Id: "RNC2" });
    const bad = await collect(post("http://localhost/api/papers/collect", { title: "제목만", entryVia: "recommend", recommendationId: r2.id }));
    expect(bad.status).toBe(400);
    expect((await rowOf(r2.id)).action).toBeNull();
  });

  it("형식 오류 400 — entryVia 어휘 밖 · recommendationId가 UUID 아님", async () => {
    for (const body of [{ arxivId: "2501.00003", entryVia: "seed" }, { arxivId: "2501.00003", recommendationId: "r1" }]) {
      const res = await collect(post("http://localhost/api/papers/collect", body));
      expect(res.status).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
  });

  it("recommendationId 없이 entryVia만 recommend · 둘 다 없으면 종전 gap_collect", async () => {
    const db = await dbPromise;
    const a = await (await collect(post("http://localhost/api/papers/collect", { arxivId: "2501.00004", entryVia: "recommend" }))).json();
    const b = await (await collect(post("http://localhost/api/papers/collect", { arxivId: "2501.00005" }))).json();
    const [pa] = await db.select().from(papers).where(eq(papers.id, a.paperId));
    const [pb] = await db.select().from(papers).where(eq(papers.id, b.paperId));
    expect([pa.entryVia, pb.entryVia]).toEqual(["recommend", "gap_collect"]);
  });
});

describe("POST /api/recommend/[id]/dismiss", () => {
  it("200 → action dismissed · 다시 누르면 409 · 수집한 행도 409", async () => {
    const r = await pick({ s2Id: "RD" });
    const ok = await dismiss(post(`http://localhost/api/recommend/${r.id}/dismiss`, {}), idCtx(r.id));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true });
    expect(await rowOf(r.id)).toMatchObject({ action: "dismissed" });
    const again = await dismiss(post(`http://localhost/api/recommend/${r.id}/dismiss`, {}), idCtx(r.id));
    expect(again.status).toBe(409);
    expect((await again.json()).error).toBe("already_acted");
  });

  it("404 — 형식 오류·없는 id", async () => {
    for (const id of ["nope", randomUUID()]) {
      const res = await dismiss(post(`http://localhost/api/recommend/${id}/dismiss`, {}), idCtx(id));
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "not_found" });
    }
  });
});
