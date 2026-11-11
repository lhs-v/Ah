import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { getPdfPath, localPdfPath } from "@/papers/pdf-file";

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

// 2026-11-11 Mac 이관: pdf_path는 쓴 기기의 절대 경로라, DB를 다른 OS로 옮기면 저장된 문자열로는 파일이 안 열린다.
describe("localPdfPath — 저장된 경로를 이 기기에서 열 경로로", () => {
  const ID = "0b7c1f2e-1111-4222-8333-444455556666";
  const WIN = `C:\\Claude\\Ah\\storage\\pdfs\\${ID}.pdf`;

  it("win32에서는 무엇이든 저장된 값 그대로(동작 불변)", () => {
    expect(localPdfPath(WIN, { platform: "win32", storageDir: "D:\\elsewhere" })).toBe(WIN);
    expect(localPdfPath(`/Users/lhs/Claude/Ah/storage/pdfs/${ID}.pdf`, { platform: "win32", storageDir: "D:\\x" }))
      .toBe(`/Users/lhs/Claude/Ah/storage/pdfs/${ID}.pdf`);
  });

  it("POSIX: Windows 드라이브·UNC 꼴이면 파일 이름만 떼어 이 기기 보관 폴더 밑으로", () => {
    const o = { platform: "darwin" as const, storageDir: "/Users/lhs/Claude/Ah/storage/pdfs" };
    expect(localPdfPath(WIN, o)).toBe(`/Users/lhs/Claude/Ah/storage/pdfs/${ID}.pdf`);
    expect(localPdfPath(`c:/Claude/Ah/storage/pdfs/${ID}.pdf`, o)).toBe(`/Users/lhs/Claude/Ah/storage/pdfs/${ID}.pdf`);
    expect(localPdfPath(`\\\\nas\\share\\pdfs\\${ID}.pdf`, o)).toBe(`/Users/lhs/Claude/Ah/storage/pdfs/${ID}.pdf`);
    expect(localPdfPath(WIN, { platform: "linux", storageDir: "/data/pdfs/" })).toBe(`/data/pdfs/${ID}.pdf`);
  });

  it("POSIX: 이 기기에서 쓴 경로(절대·상대)는 그대로 — 보관 폴더가 달라도 옮기지 않는다", () => {
    const o = { platform: "darwin" as const, storageDir: "/somewhere/else" };
    expect(localPdfPath(`/Users/lhs/Claude/Ah/storage/pdfs/${ID}.pdf`, o)).toBe(`/Users/lhs/Claude/Ah/storage/pdfs/${ID}.pdf`);
    expect(localPdfPath(`storage/pdfs/${ID}.pdf`, o)).toBe(`storage/pdfs/${ID}.pdf`);
  });
});
