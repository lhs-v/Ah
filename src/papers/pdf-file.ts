import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";

export async function getPdfPath(db: Db, paperId: string): Promise<string | null> {
  const [paper] = await db
    .select({ pdfPath: papers.pdfPath })
    .from(papers)
    .where(eq(papers.id, paperId));
  return paper?.pdfPath ?? null;
}

/**
 * PDF 보관 폴더 — env STORAGE_DIR, 없으면 <프로젝트>/storage/pdfs. 쓰는 자리(인입 fetch_pdf·업로드·PDF 붙이기·PDF 다시 받기)와
 * 푸는 자리(localPdfPath)가 이 한 벌을 쓴다 — 둘이 다른 폴더를 보면 방금 쓴 파일을 못 찾는다.
 */
export function pdfStorageDir(): string {
  return process.env.STORAGE_DIR ?? path.join(process.cwd(), "storage", "pdfs");
}

/** 논문 한 편의 PDF 자리 = `<보관 폴더>/<논문 id>.pdf`(하위 폴더 없이 평평하게). 파일 이름이 논문 id라는 이 규칙에 localPdfPath가 기댄다. */
export function paperPdfFile(paperId: string, storageDir: string = pdfStorageDir()): string {
  return path.join(storageDir, `${paperId}.pdf`);
}

/** Windows 드라이브(`C:\`·`c:/`)·UNC(`\\server\share`) 꼴 — POSIX 기기에서는 이 꼴의 경로가 이 기기의 파일일 수 없다. */
const WINDOWS_ABSOLUTE = /^(?:[A-Za-z]:[\\/]|\\\\)/;

/**
 * 저장된 `papers.pdf_path`를 **이 기기에서 열 경로**로 바꾼다 — 디스크를 건드리는 자리(PDF 응답·extract·삭제·PDF 다시 받기)가 모두 이 함수를 쓴다.
 *
 * 왜: pdf_path는 **쓴 기기의 절대 경로**다(2026-11 기준 `C:\Claude\Ah\storage\pdfs\<id>.pdf` 360행 · `/Users/lhs/Claude/Ah/storage/pdfs/<id>.pdf`
 * 61행). DB를 다른 기기(다른 OS·다른 사용자·다른 폴더 — 2026-11-11 Mac 이관, 2026-11-18 넘겨주기)로 옮기면 그 문자열로는 파일이 안 열린다.
 * 행을 고치는 대신 읽는 자리에서 푼다 — 파일 이름이 논문 id라(paperPdfFile) 폴더가 달라도 이름 하나로 같은 파일을 가리킨다.
 *
 * 규칙(어느 OS에서 돌든 같다 — `<이름>`은 `\`와 `/`를 모두 구분자로 보고 뗀 파일 이름):
 *   1. POSIX에서 Windows 꼴(`C:\…`·UNC)이면 → `<보관 폴더>/<이름>`. 디스크를 보지 않는다.
 *   2. 이 기기 보관 폴더의 바로 그 파일(`<보관 폴더>/<이름>`)이면 그대로. 디스크를 보지 않는다(이 기기에서 쓴 행 대부분).
 *   3. 그 밖에는 저장된 자리에 파일이 **실제로 있으면** 그대로(같은 기기의 다른 폴더·상대 경로), 없으면 → `<보관 폴더>/<이름>`
 *      (다른 Mac·리눅스의 `/Users/…`·`/home/…`, 다른 드라이브의 `D:\…`, 옮겨진 프로젝트 폴더).
 * 이름을 못 떼면(빈 값·`.`·`..`) 저장된 값을 그대로 돌려준다. 디스크 확인은 3번의 한 번뿐이다(o.exists — 테스트는 바꿔 끼운다).
 */
export function localPdfPath(
  stored: string,
  o: { platform?: NodeJS.Platform; storageDir?: string; exists?: (p: string) => boolean } = {},
): string {
  const win = (o.platform ?? process.platform) === "win32";
  const p = win ? path.win32 : path.posix;
  const name = path.win32.basename(stored); // win32 basename은 `\`와 `/`를 모두 구분자로 끊는다 — 어느 OS에서 쓴 경로든 이름이 나온다
  if (name === "" || name === "." || name === "..") return stored;
  const local = p.join(o.storageDir ?? pdfStorageDir(), name);
  if (!win && WINDOWS_ABSOLUTE.test(stored)) return local;
  if (samePath(p, stored, local, win)) return stored;
  return (o.exists ?? fs.existsSync)(stored) ? stored : local;
}

/** 같은 경로인가 — 그 OS의 정규화 뒤 비교(win32는 대소문자를 가리지 않는다). 디스크는 보지 않는다. */
function samePath(p: typeof path.posix, a: string, b: string, win: boolean): boolean {
  const x = p.normalize(a);
  const y = p.normalize(b);
  return win ? x.toLowerCase() === y.toLowerCase() : x === y;
}
