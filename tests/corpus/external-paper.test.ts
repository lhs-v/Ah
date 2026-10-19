/**
 * createExternalPaper(스펙 §3.2) — 시드(seedCorpus)와 업로드 독의 arXiv 경로가 **같은 함수**로
 * external 행을 만든다. 규칙을 두 벌 적으면 한쪽만 fetch_pdf를 큐잉하거나 한쪽만 중복을 막는다.
 * 멱등 키는 arxiv_id다: 같은 ID가 이미 있으면 새 행을 만들지 않고 existing으로 그 행을 돌려준다
 * (§3.2 "흡수 아님 — 생성 자체를 안 함").
 * 입장 경로(entry — 0068)는 필수 인자이고 새 행에만 적는다(기존 행은 덮지 않는다).
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs } from "@/db/schema";
import { createExternalPaper } from "@/corpus/external-paper";

const ENTRY = { via: "dock_arxiv", by: "user" } as const;

describe("createExternalPaper", () => {
  it("새 arxivId면 external·processing 행 + fetch_pdf 잡 1건 · 입장 경로를 적는다", async () => {
    const db = await createTestDb();
    const r = await createExternalPaper(db, { arxivId: "2312.11805", entry: ENTRY });

    expect(r.existing).toBe(false);
    const rows = await db.select().from(papers);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(r.id);
    expect(rows[0].kind).toBe("external");
    expect(rows[0].status).toBe("processing");
    expect(rows[0].arxivId).toBe("2312.11805");
    expect(rows[0].entryVia).toBe("dock_arxiv");
    expect(rows[0].entryBy).toBe("user");
    const jobs = await db.select().from(ingestJobs);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].step).toBe("fetch_pdf");
    expect(jobs[0].paperId).toBe(r.id);
  });

  it("제목을 주면 싣고, 없으면 null(수집이 채운다)", async () => {
    const db = await createTestDb();
    const a = await createExternalPaper(db, { arxivId: "2312.11805", title: "Gemini", entry: ENTRY });
    const b = await createExternalPaper(db, { arxivId: "1706.03762", entry: ENTRY });
    const [ra] = await db.select().from(papers).where(eq(papers.id, a.id));
    const [rb] = await db.select().from(papers).where(eq(papers.id, b.id));
    expect(ra.title).toBe("Gemini");
    expect(rb.title).toBeNull();
  });

  it("같은 arxivId를 다시 부르면 새 행 없이 existing — 잡도 늘지 않는다(멱등) · 입장 경로도 덮지 않는다", async () => {
    const db = await createTestDb();
    const first = await createExternalPaper(db, { arxivId: "2312.11805", entry: ENTRY });
    const again = await createExternalPaper(db, { arxivId: "2312.11805", title: "다른 제목", entry: { via: "chat_capture", by: "agent" } });

    expect(again.existing).toBe(true);
    expect(again.id).toBe(first.id);
    expect(await db.select().from(papers)).toHaveLength(1);
    expect(await db.select().from(ingestJobs)).toHaveLength(1);
    // 기존 행의 메타는 덮어쓰지 않는다 — 재요청은 생성이 아니라 조회다.
    const [row] = await db.select().from(papers).where(eq(papers.id, first.id));
    expect(row.title).toBeNull();
    expect(row.entryVia).toBe("dock_arxiv");
    expect(row.entryBy).toBe("user");
  });

  it("이미 PDF가 붙은 논문에는 fetch_pdf를 큐잉하지 않는다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ kind: "external", status: "ready", arxivId: "2312.11805", pdfPath: "/tmp/x.pdf" });
    const r = await createExternalPaper(db, { arxivId: "2312.11805", entry: ENTRY });
    expect(r.existing).toBe(true);
    expect(await db.select().from(ingestJobs)).toHaveLength(0);
  });

  it("진행 중 fetch_pdf/extract 잡이 있으면 재큐잉하지 않는다", async () => {
    const db = await createTestDb();
    const r = await createExternalPaper(db, { arxivId: "2312.11805", entry: ENTRY });
    await createExternalPaper(db, { arxivId: "2312.11805", entry: ENTRY });
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, r.id));
    expect(jobs).toHaveLength(1);
  });
});
