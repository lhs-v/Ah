/**
 * 경로 id 관문(감사 A74) — [id] 라우트 15곳(18 핸들러)이 형식이 틀린 id를 DB에 묻기 전에 404
 * `{ error: "not_found" }`로 끊는다(전엔 PG uuid 캐스트가 던져 500이 되거나 라우트마다 제각각이었다).
 * 라우트는 @/db/client 싱글턴을 쓰므로 vi.mock으로 PGlite를 끼운다(tests/anchors/api.test.ts 관례).
 */
import { describe, it, expect, vi } from "vitest";
import { papers } from "@/db/schema";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import * as paper from "@/app/api/papers/[id]/route";
import * as mapStatus from "@/app/api/papers/[id]/map-status/route";
import * as queueState from "@/app/api/papers/[id]/queue-state/route";
import * as retry from "@/app/api/papers/[id]/retry/route";
import * as metaConfirm from "@/app/api/papers/[id]/meta-confirm/route";
import * as attach from "@/app/api/papers/[id]/attach/route";
import * as ask from "@/app/api/papers/[id]/ask/route";
import * as explain from "@/app/api/papers/[id]/explain/route";
import * as paperHighlights from "@/app/api/papers/[id]/highlights/route";
import * as lineage from "@/app/api/papers/[id]/lineage/route";
import * as pdf from "@/app/api/papers/[id]/pdf/route";
import * as references from "@/app/api/papers/[id]/references/route";
import * as highlight from "@/app/api/highlights/[id]/route";
import * as highlightAnswers from "@/app/api/highlights/[id]/answers/route";
import * as answer from "@/app/api/answers/[id]/route";

type Handler = (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
const HANDLERS: [string, Handler][] = [
  ["papers/[id] GET", paper.GET], ["papers/[id] DELETE", paper.DELETE],
  ["map-status POST", mapStatus.POST], ["queue-state PATCH", queueState.PATCH], ["retry POST", retry.POST],
  ["meta-confirm POST", metaConfirm.POST], ["attach POST", attach.POST], ["ask POST", ask.POST],
  ["explain POST", explain.POST], ["papers/[id]/highlights GET", paperHighlights.GET],
  ["papers/[id]/highlights POST", paperHighlights.POST], ["lineage GET", lineage.GET], ["pdf GET", pdf.GET],
  ["references GET", references.GET], ["highlights/[id] PATCH", highlight.PATCH],
  ["highlights/[id] DELETE", highlight.DELETE], ["highlights/[id]/answers POST", highlightAnswers.POST],
  ["answers/[id] DELETE", answer.DELETE],
];
const req = () => new Request("http://localhost/api/x", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

describe("[id] 라우트 관문 — 형식 오류 id = 404 not_found", () => {
  it.each(HANDLERS)("%s", async (_name, h) => {
    const r = await h(req(), ctx("not-a-uuid"));
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ error: "not_found" });
  });

  it("정상 uuid는 관문을 통과해 본래 처리로 간다(있는 논문 → 200 미리보기, 없는 논문 → 라우트 자체 404)", async () => {
    const db = await dbPromise;
    const [p] = await db.insert(papers).values({ title: "Gate" }).returning();
    const ok = await paper.GET(req(), ctx(p.id));
    expect(ok.status).toBe(200);
    const missing = await lineage.GET(req(), ctx("123e4567-e89b-12d3-a456-426614174000"));
    expect([missing.status, await missing.json()]).toEqual([404, { error: "not_found", message: "논문 없음" }]);
  });
});
