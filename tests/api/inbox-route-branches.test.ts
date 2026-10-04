/**
 * 인박스 행동이 부르는 라우트의 본문 분기(logic 테스트는 함수만 본다 — 라우트가 본문을 어느 갈래로 보내는지는 여기서 핀한다).
 *   identity: {action:"confirm"} → 확정 · {action:"setS2"} → 지정 · 그 밖 → 400
 *   meta-confirm: 본문 없음/{} → 확인 · {undo:true} → 확인 시각 비움
 *   venues/assign → {venueId, createdVenue} · venues/unassign {createdVenueId} → 빈 새 출처 삭제 · 형식 오류 400
 * 라우트는 @/db/client 싱글턴을 쓰므로 vi.mock으로 PGlite를 끼운다(tests/api/id-gate.test.ts 관례).
 */
import { describe, it, expect, vi } from "vitest";
import { eq } from "drizzle-orm";
import { authors, papers, venues } from "@/db/schema";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import * as identity from "@/app/api/authors/[id]/identity/route";
import * as metaConfirm from "@/app/api/papers/[id]/meta-confirm/route";
import * as assign from "@/app/api/venues/assign/route";
import * as unassign from "@/app/api/venues/unassign/route";

const post = (body?: unknown) =>
  new Request("http://localhost/api/x", { method: "POST", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

describe("POST /api/authors/[id]/identity 분기", () => {
  it("confirm → 확정, setS2 → 지정, 그 밖 → 400", async () => {
    const db = await dbPromise;
    const [a] = await db.insert(authors).values({
      name: "A", slug: "route-a", s2AuthorId: "111", identityVerdict: "ambiguous", identityCheckedAt: new Date(),
    }).returning();

    const bad = await identity.POST(post({ action: "nope" }), ctx(a.id));
    expect(bad.status).toBe(400);

    const ok = await identity.POST(post({ action: "confirm" }), ctx(a.id));
    expect(ok.status).toBe(200);
    expect((await db.select().from(authors).where(eq(authors.id, a.id)))[0].identityVerdict).toBe("confirmed");

    const set = await identity.POST(post({ action: "setS2", s2AuthorId: "222" }), ctx(a.id));
    expect(set.status).toBe(200);
    expect((await db.select().from(authors).where(eq(authors.id, a.id)))[0].s2AuthorId).toBe("222");
  });
});

describe("POST /api/papers/[id]/meta-confirm 분기", () => {
  it("본문 없음 → 확인, {undo:true} → 확인 시각 비움", async () => {
    const db = await dbPromise;
    const [p] = await db.insert(papers).values({ status: "ready", pdfPath: "/x.pdf", metaSource: "title_match" }).returning();
    const at = async () => (await db.select().from(papers).where(eq(papers.id, p.id)))[0].metaConfirmedAt;

    expect((await metaConfirm.POST(post(), ctx(p.id))).status).toBe(200);
    expect(await at()).not.toBeNull();
    expect((await metaConfirm.POST(post({ undo: true }), ctx(p.id))).status).toBe(200);
    expect(await at()).toBeNull();
    expect((await metaConfirm.POST(post({ undo: true }), ctx(p.id))).status).toBe(409); // 되돌릴 것 없음
  });
});

describe("POST /api/venues/assign · unassign", () => {
  it("새 출처 지정은 createdVenue를 알리고, 그 id로 해제하면 빈 출처 행도 지운다", async () => {
    const db = await dbPromise;
    const [p] = await db.insert(papers).values({ title: "V", venue: "Route Venue" }).returning();
    const res = await assign.POST(post({ paperId: p.id, create: { shortName: "RouteVenue", kind: "journal" } }) as never);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, createdVenue: true });

    expect((await unassign.POST(post({ paperId: p.id, createdVenueId: "not-uuid" }) as never)).status).toBe(400);
    expect((await unassign.POST(post({ paperId: p.id, createdVenueId: body.venueId }) as never)).status).toBe(200);
    expect(await db.select().from(venues).where(eq(venues.id, body.venueId))).toEqual([]);
    expect((await unassign.POST(post({ paperId: p.id }) as never)).status).toBe(409); // 이미 풀렸다
  });
});
