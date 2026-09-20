/**
 * POST /api/papers/arxiv(스펙 §4) — 업로드 독의 arXiv 경로. route는 얇고 검증·쓰기는 logic이다
 * (meta-confirm 관례). 서버도 parseArxivInput으로 **다시** 정규화한다: 클라만 믿으면 API를 직접
 * 부르는 쪽(스크립트·재시도)이 아무 문자열로 유령 행을 만든다.
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { createArxivPaper } from "@/app/api/papers/arxiv/logic";

describe("createArxivPaper", () => {
  it("맨 ID → 201 { id }", async () => {
    const db = await createTestDb();
    const r = await createArxivPaper(db, { arxivId: "2312.11805" });
    expect(r.status).toBe(201);
    expect(r.body).toEqual({ id: expect.any(String) });
    const rows = await db.select().from(papers);
    expect(rows).toHaveLength(1);
    expect(rows[0].arxivId).toBe("2312.11805");
  });

  it("링크·버전 접미도 정규화해 받는다(서버 재검증)", async () => {
    const db = await createTestDb();
    const r = await createArxivPaper(db, { arxivId: "https://arxiv.org/pdf/2312.11805v2.pdf" });
    expect(r.status).toBe(201);
    const rows = await db.select().from(papers);
    expect(rows[0].arxivId).toBe("2312.11805");
  });

  it("이미 있는 arxivId면 200 { id, existing: true } — 새 행을 만들지 않는다", async () => {
    const db = await createTestDb();
    const first = await createArxivPaper(db, { arxivId: "2312.11805" });
    const again = await createArxivPaper(db, { arxivId: "arxiv.org/abs/2312.11805v3" });

    expect(again.status).toBe(200);
    expect(again.body).toEqual({ id: (first.body as { id: string }).id, existing: true });
    expect(await db.select().from(papers)).toHaveLength(1);
  });

  it("형식 밖 입력은 400 — 행도 잡도 만들지 않는다", async () => {
    const db = await createTestDb();
    for (const bad of [{ arxivId: "hello" }, { arxivId: "" }, { arxivId: 123 }, {}, null]) {
      const r = await createArxivPaper(db, bad as never);
      expect(r.status).toBe(400);
      expect((r.body as { error: string }).error).toBeTruthy();
    }
    expect(await db.select().from(papers)).toHaveLength(0);
  });
});
