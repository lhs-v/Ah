import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createTestDb } from "../helpers/db";
import { createPaperFromUpload } from "@/ingest/upload";
import { papers, ingestJobs } from "@/db/schema";

describe("createPaperFromUpload", () => {
  it("PDF를 저장하고 paper + extract 잡을 만든다", async () => {
    const db = await createTestDb();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-"));
    const data = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    const id = await createPaperFromUpload(db, data, dir);
    const [paper] = await db.select().from(papers);
    expect(paper.id).toBe(id);
    expect(paper.status).toBe("processing");
    expect(paper.kind).toBe("uploaded");
    expect(paper.entryVia).toBe("dock_pdf"); // 입장 경로(0068)
    expect(paper.entryBy).toBe("user");
    expect(fs.existsSync(paper.pdfPath!)).toBe(true);
    const [job] = await db.select().from(ingestJobs);
    expect(job.step).toBe("extract");
    expect(job.status).toBe("pending");
  });
});
