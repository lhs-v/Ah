/**
 * POST /api/papers/arxiv(스펙 §4) — 업로드 독의 arXiv 경로. route는 얇고 검증·쓰기는 logic이다
 * (meta-confirm 관례). 서버도 parseArxivInput으로 **다시** 정규화한다: 클라만 믿으면 API를 직접
 * 부르는 쪽(스크립트·재시도)이 아무 문자열로 유령 행을 만든다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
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
    expect(rows[0].entryVia).toBe("dock_arxiv"); // 입장 경로(0068)
    expect(rows[0].entryBy).toBe("user");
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

  /** 브리프 §5b — 묶음 한 칸의 "왜 보는가"가 ID마다 같이 붙는다. */
  it("whyNote를 정규화해 저장한다(trim·2000자 절단·빈 문자열은 null)", async () => {
    const db = await createTestDb();
    await createArxivPaper(db, { arxivId: "2312.11805", whyNote: "  장기 기억 축으로 본다  " });
    const [one] = await db.select().from(papers);
    expect(one.whyNote).toBe("장기 기억 축으로 본다");

    const r = await createArxivPaper(db, { arxivId: "2401.00001", whyNote: "가".repeat(2001) });
    const [two] = await db.select().from(papers).where(eq(papers.id, (r.body as { id: string }).id));
    expect(two.whyNote).toHaveLength(2000);

    const r3 = await createArxivPaper(db, { arxivId: "2401.00002", whyNote: "   " });
    const [three] = await db.select().from(papers).where(eq(papers.id, (r3.body as { id: string }).id));
    expect(three.whyNote).toBeNull();
  });

  /**
   * 같은 ID를 다시 넣는 것은 생성이 아니라 조회다(200 existing) — 그 자리에서 예전 이유를 덮으면
   * 사람이 적어 둔 문장이 두 번째 추가로 조용히 사라진다. 비어 있을 때만 채운다.
   */
  it("이미 있는 논문의 whyNote는 **비어 있을 때만** 채운다", async () => {
    const db = await createTestDb();
    const first = await createArxivPaper(db, { arxivId: "2312.11805", whyNote: "첫 이유" });
    const id = (first.body as { id: string }).id;

    await createArxivPaper(db, { arxivId: "2312.11805", whyNote: "둘째 이유" });
    const [after] = await db.select().from(papers).where(eq(papers.id, id));
    expect(after.whyNote).toBe("첫 이유");

    // 비어 있던 논문은 재추가 때 채워진다(첫 추가에서 이유를 안 적은 경우).
    const empty = await createArxivPaper(db, { arxivId: "2401.00001" });
    const emptyId = (empty.body as { id: string }).id;
    await createArxivPaper(db, { arxivId: "2401.00001", whyNote: "나중에 적은 이유" });
    const [filled] = await db.select().from(papers).where(eq(papers.id, emptyId));
    expect(filled.whyNote).toBe("나중에 적은 이유");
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
