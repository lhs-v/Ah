import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { makeSteps } from "@/ingest/steps";

describe("extract 스텝의 페이지 저장", () => {
  it("pages 배열과 fullText를 함께 저장한다", async () => {
    const db = await createTestDb();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-"));
    const pdfPath = path.join(dir, "a.pdf");
    fs.writeFileSync(pdfPath, new Uint8Array([0x25, 0x50, 0x44, 0x46]));
    const [paper] = await db.insert(papers).values({ pdfPath }).returning();
    const steps = makeSteps({
      extractPdf: vi.fn(async () => ({ firstPage: "P1", fullText: "P1\n\nP2", pages: ["P1", "P2"] })),
      resolve: vi.fn(),
      citations: vi.fn(),
      references: vi.fn(),
      embed: vi.fn(),
      fetchPdf: vi.fn(),
      fetchPdfUrl: vi.fn(),
      storageDir: os.tmpdir(),
    });
    await steps.extract(db, paper.id);
    const [p] = await db.select().from(papers);
    expect(p.pages).toEqual(["P1", "P2"]);
    expect(p.fullText).toBe("P1\n\nP2");
  });
});
