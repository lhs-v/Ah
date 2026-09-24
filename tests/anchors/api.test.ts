/**
 * /api/anchors 라우트 테스트(스펙 §3 · R10 경로 · R13 오류 형상 { error }).
 * - GET: 범례 state
 * - POST: 201 / 400 / 404 / 409
 * - DELETE: 204 / 404
 * - PATCH order: 200 / 400
 * 라우트는 @/db/client 싱글턴을 쓰므로 vi.mock으로 PGlite를 끼운다(jobs-routes.test.ts 관례 — 실 모듈 로드 자체를 막는다).
 * 파일 하나가 DB 하나를 공유하므로 매 it 앞에서 anchors를 비운다(순서 의존 차단).
 */
import { beforeEach, describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { anchors, methods, tasks } from "@/db/schema";
import { parseAnchorOrder, parseAnchorPost } from "@/app/api/anchors/validate";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { GET, POST, dynamic as rootDynamic } from "@/app/api/anchors/route";
import { DELETE, dynamic as idDynamic } from "@/app/api/anchors/[id]/route";
import { PATCH, dynamic as orderDynamic } from "@/app/api/anchors/order/route";

const req = (method: string, body: unknown) =>
  new Request("http://localhost/api/anchors", { method, headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(async () => { await (await dbPromise).delete(anchors); });

describe("라우트 세그먼트 설정", () => {
  it("세 라우트 모두 force-dynamic(다른 API 라우트 관례 — 캐시된 앵커 상태를 내지 않게)", () => {
    expect([rootDynamic, idDynamic, orderDynamic]).toEqual(["force-dynamic", "force-dynamic", "force-dynamic"]);
  });
});

describe("validate(순수)", () => {
  it("POST 본문 — kind ∈ {method, task} ∧ entityId uuid · order — uuid 배열·중복 없음·최대 6", () => {
    const u = randomUUID();
    expect(parseAnchorPost({ kind: "task", entityId: u })).toEqual({ kind: "task", entityId: u });
    for (const bad of [null, [], { kind: "area", entityId: u }, { kind: "method", entityId: "x" }, { kind: "method" }]) expect(parseAnchorPost(bad)).toBeNull();
    expect(parseAnchorOrder({ ids: [u] })).toEqual([u]);
    for (const bad of [null, { ids: "x" }, { ids: [u, u] }, { ids: ["nope"] }, { ids: Array.from({ length: 7 }, () => randomUUID()) }]) expect(parseAnchorOrder(bad)).toBeNull();
  });
});

describe("/api/anchors", () => {
  it("POST 201 {row} · 409 duplicate · 404 not_found · 400 본문 · 409 limit", async () => {
    const db = await dbPromise;
    const [t] = await db.insert(tasks).values({ name: "Reasoning", slug: `reasoning-${randomUUID()}` }).returning();
    const ok = await POST(req("POST", { kind: "task", entityId: t.id }));
    expect(ok.status).toBe(201);
    expect((await ok.json()).row).toMatchObject({ kind: "task", entityId: t.id, position: 0 });
    const dup = await POST(req("POST", { kind: "task", entityId: t.id }));
    expect([dup.status, await dup.json()]).toEqual([409, { error: "duplicate" }]);
    const nf = await POST(req("POST", { kind: "method", entityId: randomUUID() }));
    expect([nf.status, await nf.json()]).toEqual([404, { error: "not_found" }]);
    for (const bad of ["{", { kind: "method", entityId: "x" }]) expect((await POST(req("POST", bad))).status).toBe(400);
    await db.insert(anchors).values(Array.from({ length: 5 }, (_, i) => ({ kind: "task" as const, entityId: randomUUID(), position: i + 1 })));
    const [m] = await db.insert(methods).values({ name: "CoT", slug: `cot-${randomUUID()}` }).returning();
    const full = await POST(req("POST", { kind: "method", entityId: m.id }));
    expect([full.status, await full.json()]).toEqual([409, { error: "limit" }]);
  });

  it("GET 200 — 범례 state 형상(anchors·overlaps·proposals·residualCount·paperCount — byPaper·assign은 싣지 않는다)", async () => {
    const db = await dbPromise;
    const [t] = await db.insert(tasks).values({ name: "Agents", slug: `agents-${randomUUID()}` }).returning();
    await POST(req("POST", { kind: "task", entityId: t.id }));
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(["anchors", "overlaps", "paperCount", "proposals", "residualCount"]);
    expect(body.anchors[0]).toMatchObject({ name: "Agents", position: 0, count: 0, noMaterial: true });
  });

  it("DELETE 204 → 두 번째 404 · 비-uuid 404", async () => {
    const db = await dbPromise;
    const [a] = await db.insert(anchors).values({ kind: "task", entityId: randomUUID() }).returning();
    expect((await DELETE(req("DELETE", null), ctx(a.id))).status).toBe(204);
    expect((await DELETE(req("DELETE", null), ctx(a.id))).status).toBe(404);
    expect((await DELETE(req("DELETE", null), ctx("not-a-uuid"))).status).toBe(404);
  });

  it("PATCH order 200 {ok} → position 반영 · 집합 불일치 400 {error: mismatch} · 형식 400", async () => {
    const db = await dbPromise;
    const rows = await db.insert(anchors).values([0, 1, 2].map((position) => ({ kind: "task" as const, entityId: randomUUID(), position }))).returning();
    const ids = rows.map((r) => r.id).reverse();
    const ok = await PATCH(req("PATCH", { ids }));
    expect([ok.status, await ok.json()]).toEqual([200, { ok: true }]);
    const after = await db.select().from(anchors);
    expect(ids.map((id) => after.find((r) => r.id === id)!.position)).toEqual([0, 1, 2]);
    const mis = await PATCH(req("PATCH", { ids: ids.slice(0, 2) }));
    expect([mis.status, await mis.json()]).toEqual([400, { error: "mismatch" }]);
    expect((await PATCH(req("PATCH", { ids: "x" }))).status).toBe(400);
  });
});
