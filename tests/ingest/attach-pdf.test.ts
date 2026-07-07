import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { attachPdfToPaper } from "@/ingest/attach-pdf";
import { papers, ingestJobs } from "@/db/schema";

describe("attachPdfToPaper", () => {
  it("기존 milestone에 PDF를 저장하고 extract 잡을 만든다(새 레코드 미생성)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ kind: "milestone", title: "Turing" }).returning();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-attach-"));
    const data = new Uint8Array([0x25, 0x50, 0x44, 0x46]);

    await attachPdfToPaper(db, p.id, data, dir);

    const rows = await db.select().from(papers);
    expect(rows.length).toBe(1); // 새 레코드 안 생김
    const [after] = rows;
    expect(after.pdfPath).toBeTruthy();
    expect(fs.existsSync(after.pdfPath!)).toBe(true);
    expect(Array.from(fs.readFileSync(after.pdfPath!))).toEqual(Array.from(data)); // 실제 바이트가 저장됨
    expect(after.kind).toBe("milestone"); // kind 유지
    expect(after.status).toBe("processing"); // 파이프라인 진행 상태로
    const [job] = await db.select().from(ingestJobs).where(eq(ingestJobs.paperId, p.id));
    expect(job.step).toBe("extract");
  });

  it("존재하지 않는 paperId면 throw", async () => {
    const db = await createTestDb();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-attach-"));
    await expect(
      attachPdfToPaper(db, "00000000-0000-0000-0000-000000000000", new Uint8Array([1]), dir),
    ).rejects.toThrow(/not found/);
  });
});
