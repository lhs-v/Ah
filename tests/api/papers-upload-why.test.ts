/**
 * POST /api/papers (multipart) — 선택 필드 whyNote(브리프 §5a).
 *
 * 라우트 **실물**을 관통하는 이유: 검증할 것이 "form 필드 하나를 읽어 저장하는가"라서 로직 함수
 * 단위로는 아무것도 못 본다(정규화 자체는 corpus/why-note.ts의 순수 함수 테스트가 가진다).
 * 기법은 classify-route-dispatch.test.ts와 같다 — 라우트는 `@/db/client` 싱글턴을 쓰므로(DI 없음)
 * vi.mock으로 그 모듈을 PGlite 테스트 DB로 바꿔친다(실 모듈은 import 시점에 DATABASE_URL을
 * 요구하므로 mock이 로드를 대체하는 것이 실DB 무접촉의 보장이기도 하다).
 */
import { describe, it, expect, vi, beforeAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { papers } from "@/db/schema";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { POST } from "@/app/api/papers/route";

beforeAll(() => {
  process.env.STORAGE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "pw-why-"));
});

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46]);

async function upload(name: string, whyNote?: string) {
  const form = new FormData();
  form.append("file", new File([PDF], name, { type: "application/pdf" }));
  if (whyNote !== undefined) form.append("whyNote", whyNote);
  const res = await POST(new Request("http://localhost/api/papers", { method: "POST", body: form }));
  const body = (await res.json()) as { id?: string; error?: string };
  return { status: res.status, body };
}

describe("POST /api/papers — whyNote", () => {
  it("보내면 저장하고, 안 보내면 null이다(선택 필드)", async () => {
    const db = await dbPromise;
    const withNote = await upload("a.pdf", "  장기 기억 축으로 본다  ");
    expect(withNote.status).toBe(201);
    const [one] = await db.select().from(papers);
    expect(one.whyNote).toBe("장기 기억 축으로 본다"); // trim

    const without = await upload("b.pdf");
    expect(without.status).toBe(201);
    const rows = await db.select().from(papers);
    expect(rows.find((r) => r.id === without.body.id)?.whyNote).toBeNull();
  });

  it("빈 문자열은 null · 2001자는 2000자로 절단(정규화는 한 벌 — corpus/why-note)", async () => {
    const db = await dbPromise;
    const blank = await upload("c.pdf", "   ");
    const long = await upload("d.pdf", "가".repeat(2001));
    const rows = await db.select().from(papers);
    expect(rows.find((r) => r.id === blank.body.id)?.whyNote).toBeNull();
    expect(rows.find((r) => r.id === long.body.id)?.whyNote).toHaveLength(2000);
  });

  it("PDF가 아니면 400 — whyNote만 보내도 논문이 생기지 않는다", async () => {
    const db = await dbPromise;
    const before = (await db.select().from(papers)).length;
    const form = new FormData();
    form.append("whyNote", "이유만 있음");
    const res = await POST(new Request("http://localhost/api/papers", { method: "POST", body: form }));
    expect(res.status).toBe(400);
    expect((await db.select().from(papers)).length).toBe(before);
  });
});
