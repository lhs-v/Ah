/**
 * 경로 id 관문(감사 A74) — [id] 라우트 15곳(18 핸들러)이 형식이 틀린 id를 DB에 묻기 전에 404
 * `{ error: "not_found" }`로 끊는다(전엔 PG uuid 캐스트가 던져 500이 되거나 라우트마다 제각각이었다).
 * 라우트는 @/db/client 싱글턴을 쓰므로 vi.mock으로 PGlite를 끼운다(tests/anchors/api.test.ts 관례).
 */
import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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

// 관문 다음 — 정상 uuid인데 논문이 없을 때의 본문 형태(오류 계약 감사 B6: 404 = { error: "not_found", message }).
// ask·explain은 논문 조회가 LLM 호출 앞이라(qa/*의 첫 줄) 공급자를 부르지 않고 여기서 끝난다.
describe("없는 논문 404 본문 · attach의 그 밖 실패는 500", () => {
  const MISSING = "123e4567-e89b-12d3-a456-426614174000";
  const json = (body: unknown) => new Request("http://localhost/api/x", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const pdfForm = () => {
    const form = new FormData();
    form.set("file", new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], "x.pdf", { type: "application/pdf" }));
    return new Request("http://localhost/api/x", { method: "POST", body: form });
  };
  const NOT_FOUND = { error: "not_found", message: "논문 없음" };

  it("ask·explain — { error: not_found, message: 논문 없음 }", async () => {
    const a = await ask.POST(json({ question: "q", highlightText: "h" }), ctx(MISSING));
    expect([a.status, await a.json()]).toEqual([404, NOT_FOUND]);
    const e = await explain.POST(json({ selection: "s", context: "c" }), ctx(MISSING));
    expect([e.status, await e.json()]).toEqual([404, NOT_FOUND]);
  });

  it("attach — 논문 없음은 404(파일을 쓰기 전에 끊긴다)", async () => {
    const r = await attach.POST(pdfForm(), ctx(MISSING));
    expect([r.status, await r.json()]).toEqual([404, NOT_FOUND]);
  });

  it("attach — 논문은 있는데 파일 쓰기가 실패하면 404가 아니라 500(\"없음\"으로 보고하지 않는다)", async () => {
    const db = await dbPromise;
    const [p] = await db.insert(papers).values({ title: "Attach" }).returning();
    // STORAGE_DIR을 **파일** 밑으로 — mkdir이 실패한다(실 storage 무접촉).
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "attach-"));
    const blocker = path.join(tmp, "not-a-dir");
    fs.writeFileSync(blocker, "x");
    const prev = process.env.STORAGE_DIR;
    process.env.STORAGE_DIR = path.join(blocker, "pdfs");
    try {
      const r = await attach.POST(pdfForm(), ctx(p.id));
      expect(r.status).toBe(500);
      const body = await r.json();
      expect(body.error).not.toBe("not_found");
      expect(typeof body.error).toBe("string");
    } finally {
      if (prev === undefined) delete process.env.STORAGE_DIR; else process.env.STORAGE_DIR = prev;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
