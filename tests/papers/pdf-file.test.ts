import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { getPdfPath } from "@/papers/pdf-file";

describe("getPdfPath", () => {
  it("paper의 pdfPath를 돌려준다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ pdfPath: "C:\\tmp\\x.pdf" }).returning();
    expect(await getPdfPath(db, paper.id)).toBe("C:\\tmp\\x.pdf");
  });

  it("paper가 없으면 null", async () => {
    const db = await createTestDb();
    expect(await getPdfPath(db, randomUUID())).toBeNull();
  });
});
