/**
 * POST /api/concepts/[id]/revert · POST /api/concepts/proposals/[revisionId] — 얇은 어댑터의 **상태 코드 핀**
 * (개념 층 스펙 §5 표 1·2행). 본체는 src/curate/{revert,proposals}.ts에서 따로 검증하므로 여기서 보는 것은
 * 라우트만 답할 수 있는 것들이다: **경로 id가 그 행의 주인이 아닐 때 400** · 본문 형식 400 · 결과 status 전달.
 *
 * "주인"은 **둘**이다(R7·R20): 병합된 `from`(`method_id`)과 그것을 흡수한 `to`(`after.to`). 병합 뒤 from 페이지는
 * 리다이렉트로 사라지므로 화면의 [되돌리기]는 **보고 있는 개념**(= to) id로 부른다 — 그래서 둘 다 200이어야 하고,
 * 그 밖의 개념 id만 400이다. 이 describe의 두 it가 그 두 입구를 각각 못박는다.
 *
 * 기법: 라우트는 `@/db/client`의 싱글턴 db를 쓰므로(DI 없음) vi.mock으로 그 모듈을 PGlite 테스트 DB로
 * 바꿔친다(tests/api/classify-route-dispatch.test.ts 관례). 실 모듈은 import 시점에 DATABASE_URL을 요구하므로
 * mock이 로드 자체를 대체하는 것이 실DB 무접촉의 보장이기도 하다.
 */
import { describe, it, expect, vi } from "vitest";
import { eq } from "drizzle-orm";
import { methodRevisions, methods, paperMethods, papers } from "@/db/schema";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { POST as revertPOST } from "@/app/api/concepts/[id]/revert/route";
import { POST as proposalPOST } from "@/app/api/concepts/proposals/[revisionId]/route";
import { REVISION_NOT_FOUND } from "@/curate/revert";
import { PROPOSAL_NOT_FOUND } from "@/curate/proposals";

const NIL = "00000000-0000-0000-0000-000000000000";
const post = (url: string, body: unknown) =>
  new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const revertUrl = "http://localhost/api/concepts/x/revert";
const revertCtx = (id: string) => ({ params: Promise.resolve({ id }) });

describe("POST /api/concepts/[id]/revert", () => {
  it("from 페이지 id로 되돌리기 200 · 두 번째 409 · **남의** 개념 id면 400 · 없는 행 404 · 본문 형식 400 · 경로 id 형식 404", async () => {
    const db = await dbPromise;
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [to] = await db.insert(methods).values({ slug: "to-1", name: "To", aliases: ["from-1"] }).returning();
    const [from] = await db.insert(methods).values({
      slug: "from-1", name: "From", status: "merged", mergedIntoId: to.id,
    }).returning();
    const [other] = await db.insert(methods).values({ slug: "other-1", name: "Other" }).returning(); // 이 행의 주인이 아니다
    await db.insert(paperMethods).values({ paperId: p.id, methodId: to.id, source: "note", quotes: null });
    const [rev] = await db.insert(methodRevisions).values({
      methodId: from.id, action: "merge", status: "applied", actor: "llm",
      // R8 정본 형상 — `after.mergedIntoId`는 금지 키다. 라우트의 id 검증도 `after.to`를 읽는다(R20).
      before: { fromName: "From", fromSlug: "from-1", toName: "To" },
      after: { to: to.id, toName: "To" }, reason: "r",
      evidence: { paperIds: [p.id], sectionKeys: [], aliasesAdded: ["from-1"] },
    }).returning();

    expect((await revertPOST(post(revertUrl, { revisionId: "" }), revertCtx(from.id))).status).toBe(400);
    const badPath = await revertPOST(post(revertUrl, { revisionId: rev.id }), revertCtx("x")); // 경로 id 형식 오류 = 404(감사 A74)
    expect([badPath.status, await badPath.json()]).toEqual([404, { error: "not_found" }]);
    expect((await revertPOST(post(revertUrl, { revisionId: rev.id }), revertCtx(other.id))).status).toBe(400); // 주인 둘 중 어느 쪽도 아니다
    const missingRev = await revertPOST(post(revertUrl, { revisionId: NIL }), revertCtx(from.id));
    expect([missingRev.status, await missingRev.json()]).toEqual([404, { error: "not_found", message: REVISION_NOT_FOUND }]); // 오류 계약(감사 B6)
    expect((await revertPOST(post(revertUrl, { revisionId: rev.id }), revertCtx(from.id))).status).toBe(200);
    expect((await revertPOST(post(revertUrl, { revisionId: rev.id }), revertCtx(from.id))).status).toBe(409);

    expect((await db.select().from(methods).where(eq(methods.id, from.id)))[0].status).toBe("active");
  });

  it("병합 to 페이지 id로 되돌리기 200 — 화면은 **보고 있는 개념**(흡수한 쪽) id로 부른다(R7·R20)", async () => {
    const db = await dbPromise;
    const [p] = await db.insert(papers).values({ title: "P2", status: "ready" }).returning();
    const [to] = await db.insert(methods).values({ slug: "to-2", name: "To2", aliases: ["from-2"] }).returning();
    const [from] = await db.insert(methods).values({
      slug: "from-2", name: "From2", status: "merged", mergedIntoId: to.id,
    }).returning();
    await db.insert(paperMethods).values({ paperId: p.id, methodId: to.id, source: "note", quotes: null });
    const [rev] = await db.insert(methodRevisions).values({
      methodId: from.id, action: "merge", status: "applied", actor: "llm",
      before: { fromName: "From2", fromSlug: "from-2", toName: "To2" },
      after: { to: to.id, toName: "To2" }, reason: "r",
      evidence: { paperIds: [p.id], sectionKeys: [], aliasesAdded: ["from-2"] },
    }).returning();

    // 이 행의 method_id는 from인데 경로 id는 to다 — methodId 하나만 비교하면 병합 되돌리기가 **항상 400**이었다.
    expect((await revertPOST(post(revertUrl, { revisionId: rev.id }), revertCtx(to.id))).status).toBe(200);

    expect((await db.select().from(methods).where(eq(methods.id, from.id)))[0].status).toBe("active");
    expect((await db.select().from(paperMethods).where(eq(paperMethods.methodId, from.id)))).toHaveLength(1);
  });

  it("after.to가 없는 옛 형상 행도 to 페이지 id로 200 — 가드가 본체와 같은 mergedIntoId 폴백을 쓴다", async () => {
    const db = await dbPromise;
    const [p] = await db.insert(papers).values({ title: "P3", status: "ready" }).returning();
    const [to] = await db.insert(methods).values({ slug: "to-3", name: "To3", aliases: ["from-3"] }).returning();
    const [from] = await db.insert(methods).values({
      slug: "from-3", name: "From3", status: "merged", mergedIntoId: to.id,
    }).returning();
    await db.insert(paperMethods).values({ paperId: p.id, methodId: to.id, source: "note", quotes: null });
    const [rev] = await db.insert(methodRevisions).values({
      methodId: from.id, action: "merge", status: "applied", actor: "llm",
      before: { fromName: "From3", fromSlug: "from-3" },
      after: {}, // to·toName 누락 — 옛 행·손수 심은 행의 정상 형상(T9 타임라인도 같은 사정을 폴백으로 푼다)
      evidence: { paperIds: [p.id], sectionKeys: [], aliasesAdded: ["from-3"] },
    }).returning();

    // 본체는 살아 있는 포인터(methods.merged_into_id)로 이 행을 되돌릴 수 있다 — 가드가 after.to 하나만
    // 보면 그 200을 400으로 막는다(누를 수 있는 버튼이 안 눌린다).
    expect((await revertPOST(post(revertUrl, { revisionId: rev.id }), revertCtx(to.id))).status).toBe(200);
    expect((await db.select().from(methods).where(eq(methods.id, from.id)))[0].status).toBe("active");
  });
});

describe("POST /api/concepts/proposals/[revisionId]", () => {
  it("apply 200 · 재적용 409 · dismiss 200 · 본문 둘 다/둘 다 없음 400 · 없는 행 404", async () => {
    const db = await dbPromise;
    const [m] = await db.insert(methods).values({ slug: "prop-1", name: "Prop" }).returning();
    const [discard] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "discard", status: "proposed", actor: "llm", reason: "r",
    }).returning();
    const [split] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "split", status: "proposed", actor: "llm",
      after: { into: [{ name: "Prop A", paperIds: [] }] }, reason: "r",
    }).returning();

    const ctx = (revisionId: string) => ({ params: Promise.resolve({ revisionId }) });
    const url = "http://localhost/api/concepts/proposals/x";

    expect((await proposalPOST(post(url, { apply: true, dismiss: true }), ctx(discard.id))).status).toBe(400);
    expect((await proposalPOST(post(url, {}), ctx(discard.id))).status).toBe(400);
    const missing = await proposalPOST(post(url, { apply: true }), ctx(NIL));
    expect([missing.status, await missing.json()]).toEqual([404, { error: "not_found", message: PROPOSAL_NOT_FOUND }]); // 오류 계약(감사 B6)
    expect((await proposalPOST(post(url, { apply: true }), ctx(discard.id))).status).toBe(200);
    expect((await proposalPOST(post(url, { apply: true }), ctx(discard.id))).status).toBe(409);
    expect((await proposalPOST(post(url, { dismiss: true }), ctx(split.id))).status).toBe(200);

    expect((await db.select().from(methodRevisions).where(eq(methodRevisions.id, split.id)))[0].status).toBe("dismissed");
  });

  it("undismiss 200(dismissed → proposed) · 두 번째 409 · 다른 키와 함께면 400 — 인박스 무시 되돌리기", async () => {
    const db = await dbPromise;
    const [m] = await db.insert(methods).values({ slug: "prop-2", name: "Prop2" }).returning();
    const [split] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "split", status: "proposed", actor: "llm",
      after: { into: [{ name: "Prop2 A", paperIds: [] }] }, reason: "r",
    }).returning();
    const ctx = (revisionId: string) => ({ params: Promise.resolve({ revisionId }) });
    const url = "http://localhost/api/concepts/proposals/x";

    expect((await proposalPOST(post(url, { dismiss: true }), ctx(split.id))).status).toBe(200);
    expect((await proposalPOST(post(url, { dismiss: true, undismiss: true }), ctx(split.id))).status).toBe(400);
    expect((await proposalPOST(post(url, { undismiss: true }), ctx(split.id))).status).toBe(200);
    expect((await db.select().from(methodRevisions).where(eq(methodRevisions.id, split.id)))[0].status).toBe("proposed");
    expect((await proposalPOST(post(url, { undismiss: true }), ctx(split.id))).status).toBe(409);
  });
});
