import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { getPdfPath, localPdfPath, paperPdfFile } from "@/papers/pdf-file";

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

describe("paperPdfFile — <보관 폴더>/<논문 id>.pdf", () => {
  it("보관 폴더 밑에 평평하게, 이름은 논문 id", () => {
    expect(paperPdfFile("abc", path.join("data", "pdfs"))).toBe(path.join("data", "pdfs", "abc.pdf"));
  });
});

// pdf_path는 쓴 기기의 절대 경로다(2026-11-11 Mac 이관 · 2026-11-18 넘겨주기) — 다른 기기에서는 저장된 문자열로 파일이 안 열린다.
// 규칙: POSIX의 Windows 꼴 → 보관 폴더 · 보관 폴더의 바로 그 파일 → 그대로 · 그 밖은 저장된 자리에 있으면 그대로, 없으면 보관 폴더.
describe("localPdfPath — 저장된 경로를 이 기기에서 열 경로로(어느 OS·어느 기기에서 쓴 경로든)", () => {
  const ID = "0b7c1f2e-1111-4222-8333-444455556666";
  const WIN = `C:\\Claude\\Ah\\storage\\pdfs\\${ID}.pdf`;
  const MAC = `/Users/lhs/Claude/Ah/storage/pdfs/${ID}.pdf`;
  /** 디스크를 보면 실패하는 확인 — "디스크를 보지 않는다" 갈래의 증명. */
  const noDisk = () => {
    throw new Error("디스크를 보면 안 되는 갈래");
  };
  const nothingExists = () => false;
  const everythingExists = () => true;

  describe("POSIX(macOS·리눅스)", () => {
    const here = { platform: "darwin" as const, storageDir: "/home/bob/ah/storage/pdfs" };

    it("Windows 드라이브·UNC 꼴 → 이 기기 보관 폴더 + 파일 이름(디스크를 보지 않는다 — 있다고 해도 이 기기 파일일 수 없다)", () => {
      expect(localPdfPath(WIN, { ...here, exists: noDisk })).toBe(`/home/bob/ah/storage/pdfs/${ID}.pdf`);
      expect(localPdfPath(`c:/Claude/Ah/storage/pdfs/${ID}.pdf`, { ...here, exists: noDisk })).toBe(`/home/bob/ah/storage/pdfs/${ID}.pdf`);
      expect(localPdfPath(`\\\\nas\\share\\pdfs\\${ID}.pdf`, { ...here, exists: noDisk })).toBe(`/home/bob/ah/storage/pdfs/${ID}.pdf`);
      expect(localPdfPath(WIN, { platform: "linux", storageDir: "/data/pdfs/", exists: noDisk })).toBe(`/data/pdfs/${ID}.pdf`);
    });

    it("다른 기기(다른 Mac 사용자)의 절대 경로 — 이 기기에 없으면 보관 폴더로", () => {
      expect(localPdfPath(MAC, { ...here, exists: nothingExists })).toBe(`/home/bob/ah/storage/pdfs/${ID}.pdf`);
      expect(localPdfPath(MAC, { platform: "linux", storageDir: "/srv/ah/pdfs", exists: nothingExists })).toBe(`/srv/ah/pdfs/${ID}.pdf`);
    });

    it("저장된 자리에 파일이 실제로 있으면 그대로(같은 기기의 다른 폴더·상대 경로)", () => {
      expect(localPdfPath(MAC, { ...here, exists: everythingExists })).toBe(MAC);
      expect(localPdfPath(`storage/pdfs/${ID}.pdf`, { ...here, exists: (p) => p === `storage/pdfs/${ID}.pdf` })).toBe(`storage/pdfs/${ID}.pdf`);
      expect(localPdfPath(`storage/pdfs/${ID}.pdf`, { ...here, exists: nothingExists })).toBe(`/home/bob/ah/storage/pdfs/${ID}.pdf`);
    });

    it("이 기기 보관 폴더의 바로 그 파일이면 그대로 — 디스크를 보지 않는다(정규화 뒤 같은 경로 포함)", () => {
      const mine = { platform: "darwin" as const, storageDir: "/Users/lhs/Claude/Ah/storage/pdfs", exists: noDisk };
      expect(localPdfPath(MAC, mine)).toBe(MAC);
      expect(localPdfPath(`/Users/lhs/Claude/Ah/storage//pdfs/${ID}.pdf`, mine)).toBe(`/Users/lhs/Claude/Ah/storage//pdfs/${ID}.pdf`);
      expect(localPdfPath(MAC, { ...mine, storageDir: "/Users/lhs/Claude/Ah/storage/pdfs/" })).toBe(MAC);
    });
  });

  describe("win32", () => {
    const here = { platform: "win32" as const, storageDir: "D:\\Ah\\storage\\pdfs" };

    it("다른 Windows 기기·드라이브의 경로 — 이 기기에 없으면 보관 폴더로", () => {
      expect(localPdfPath(WIN, { ...here, exists: nothingExists })).toBe(`D:\\Ah\\storage\\pdfs\\${ID}.pdf`);
      expect(localPdfPath(`\\\\nas\\share\\pdfs\\${ID}.pdf`, { ...here, exists: nothingExists })).toBe(`D:\\Ah\\storage\\pdfs\\${ID}.pdf`);
    });

    it("macOS·리눅스에서 쓴 경로 — 이 기기에 없으면 보관 폴더로", () => {
      expect(localPdfPath(MAC, { ...here, exists: nothingExists })).toBe(`D:\\Ah\\storage\\pdfs\\${ID}.pdf`);
      expect(localPdfPath(`/home/alice/ah/storage/pdfs/${ID}.pdf`, { ...here, exists: nothingExists })).toBe(`D:\\Ah\\storage\\pdfs\\${ID}.pdf`);
    });

    it("이 기기 보관 폴더의 그 파일이면 그대로 — 대소문자·구분자가 달라도 같은 경로(디스크를 보지 않는다)", () => {
      expect(localPdfPath(`d:\\ah\\STORAGE\\pdfs\\${ID}.pdf`, { ...here, exists: noDisk })).toBe(`d:\\ah\\STORAGE\\pdfs\\${ID}.pdf`);
      expect(localPdfPath(`D:/Ah/storage/pdfs/${ID}.pdf`, { ...here, exists: noDisk })).toBe(`D:/Ah/storage/pdfs/${ID}.pdf`);
    });

    it("저장된 자리에 실제로 있으면 그대로(옛 폴더에 남은 파일)", () => {
      expect(localPdfPath(WIN, { ...here, exists: (p) => p === WIN })).toBe(WIN);
    });
  });

  it("파일 이름을 뗄 수 없는 값은 손대지 않는다", () => {
    for (const v of ["", ".", "..", "/a/b/.."]) {
      expect(localPdfPath(v, { platform: "darwin", storageDir: "/s", exists: nothingExists })).toBe(v);
    }
  });

  it("기본 확인은 실제 디스크 — 있는 파일은 그 자리, 없는 파일은 보관 폴더", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-pdfpath-"));
    try {
      const other = path.join(dir, "old-place");
      const storage = path.join(dir, "storage");
      fs.mkdirSync(other);
      const there = path.join(other, `${ID}.pdf`);
      fs.writeFileSync(there, "%PDF-1.4");
      expect(localPdfPath(there, { storageDir: storage })).toBe(there);
      const gone = path.join(other, "gone.pdf");
      expect(localPdfPath(gone, { storageDir: storage })).toBe(path.join(storage, "gone.pdf"));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
