/**
 * PDF 다시 받기(2026-11-18 넘겨주기) — 이 기기에 없는 논문 PDF를 arXiv(또는 arXiv 밖 논문의 공개 PDF 주소)에서 받아 보관 폴더에 놓는다. CLI는 scripts/refetch-missing-pdfs.ts.
 *
 * 왜: PDF(약 2.2GB, `<보관 폴더>/<논문 id>.pdf`)는 DB 덤프에 실리지 않는다. 서재를 넘겨받은 쪽(또는 PDF 폴더 없이 DB만 옮긴 기기)은
 * 본문·메타·노트는 DB에 다 있는데 PDF만 없다 — 논문 페이지의 PDF 칸이 "pdf file missing"이 된다.
 *
 * 대상: pdf_path가 있는 논문 중 이 기기에서 PDF가 안 열리는 것 — localPdfPath(src/papers/pdf-file.ts)로 푼 자리에 PDF 머리(`%PDF-`)로
 *   시작하는 파일이 없다(없음·빈 파일·반쪽·HTML이 다 여기 든다). pdf_path가 빈 논문은 대상이 아니다 — 원래 PDF가 없던 논문이고
 *   인입 파이프라인(복구 흐름)의 몫이다.
 * 받는 곳: 수집 입구·인입 fetch_pdf와 같은 규칙(collect-rule pdfSourceOf — arXiv 정본 → 공개 PDF 주소 → 없음, 2026-11-25 arXiv 밖 논문).
 *   공개 PDF 주소는 인입과 같은 fetchPdfFromUrl(UA·시간 상한·%PDF- 판정) — 막힘·없어짐(NoPdfError)은 다시 두드리지 않는다. 둘 다 없으면 받을 곳이 없다
 *   (사람이 올린 PDF — 원래 기기의 파일을 손으로 옮긴다). 아래는 arXiv 갈래:
 *   인입 fetch_pdf와 같은 arXiv 주소·UA·실패 판정(src/ingest/fetch-pdf.ts). arXiv ID는 업로드 독과 같은 규칙(parseArxivInput —
 *   arxiv.org 주소·`YYMM.NNNNN` 꼴)으로 확인하고, 어긋나면 받지 않는다. **판을 고른다**: 첫 쪽 글(papers.first_page)에 찍힌 arXiv 스탬프
 *   (`arXiv:2312.11805v4 [cs.CL] 17 Jun 2024`)가 그 논문을 처음 받을 때의 판이다 — 그 판(`…v4.pdf`)을 받아야 DB에 든 쪽 글(first_page·
 *   pages·full_text)과 PDF가 어긋나지 않는다(판 없는 주소는 **지금의** 최신 판이라, 그 사이 새 판이 나왔으면 쪽이 달라진다). 스탬프가 없거나
 *   애매하거나 그 판이 없다(404·410)면 판 없는 정본 주소로 받는다.
 * 하지 않는 것: extract·metadata·LLM 스텝(본문·메타·노트는 이미 DB에 있다). 파일을 놓고 pdf_path를 이 기기 경로로 고칠 뿐이다 — 이미 있는
 *   파일의 pdf_path는 건드리지 않는다(localPdfPath가 푼다).
 *
 * arXiv 예의(이용 안내 — 요청 사이 3초): 요청은 하나씩, 앞 요청이 **끝난 뒤** 3초 이상 쉬고 다음을 보낸다(ARXIV_MIN_GAP_MS — 더 줄일 수 없다).
 * 일시 실패(408·429·5xx·시간 초과·PDF 아닌 응답)는 10초·30초·90초 쉬고 다시(한 주소에 REFETCH_MAX_ATTEMPTS번). 연속 REFETCH_STOP_AFTER편이
 * 실패하면 멈춘다 — arXiv가 막고 있을 때 계속 두드리지 않는다.
 * 다시 돌려도 안전하다(멱등·이어 받기): 이미 있는 PDF는 건너뛰고, 파일은 `<id>.pdf.part`에 다 쓴 뒤 이름을 바꿔 놓는다(중간에 끊겨도 반쪽
 * PDF가 `<id>.pdf`로 남지 않는다 — 남은 .part는 다음 실행이 덮어쓴다). 셈만(apply false)은 네트워크·파일·DB 쓰기가 0이다.
 */
import fs, { type FileHandle } from "node:fs/promises";
import { asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { parseArxivInput } from "@/ingest/arxiv-input";
import { pdfSourceOf } from "@/ingest/collect-rule";
import { arxivPdfUrl, fetchArxivLatestPdf, fetchArxivVersionPdf, fetchPdfFromUrl, NoPdfError, type ArxivVersionPdf } from "@/ingest/fetch-pdf";
import { localPdfPath, paperPdfFile } from "@/papers/pdf-file";

/** arXiv 요청 사이 최소 간격 — 앞 요청이 끝난 시각부터 잰다. deps.minGapMs로 늘릴 수는 있어도 이보다 줄일 수는 없다. */
export const ARXIV_MIN_GAP_MS = 3000;
/** 한 주소에 보내는 요청 수 상한(첫 시도 포함) — 일시 실패만 다시 보낸다. */
export const REFETCH_MAX_ATTEMPTS = 4;
/** 요청 하나의 시간 상한 — 큰 PDF(수십 MB)도 느린 망에서 받게 넉넉히. 넘으면 일시 실패로 다시. */
export const REFETCH_TIMEOUT_MS = 180_000;
/** 연속으로 이만큼의 논문이 (다시 시도까지 다 하고) 실패하면 멈춘다. */
export const REFETCH_STOP_AFTER = 5;
/** 두 벌이 동시에 받으면 arXiv 간격이 깨진다 — CLI의 --apply가 쥐는 advisory 잠금 키(7101은 잡 러너 데몬). */
export const REFETCH_PDFS_LOCK_KEY = 7102;
/** 셈만에서 논문별 줄을 이만큼만 찍는다(나머지는 수만) — 400편 목록이 로그를 덮지 않게. */
const DRY_RUN_SHOW = 20;

/** n번째 다시 시도 전에 쉬는 시간(n ≥ 1): 10초 → 30초 → 90초, 상한 120초. */
export function refetchBackoffMs(retry: number): number {
  return Math.min(10_000 * 3 ** Math.max(0, retry - 1), 120_000);
}

/**
 * 첫 쪽 글에 찍힌 그 논문의 arXiv 판 — `arXiv:<id>v<n> [분류]` 스탬프(arXiv가 TeX로 만든 PDF의 왼쪽 여백에 찍는다). 분류 괄호까지 맞아야
 * 스탬프로 본다(본문이 다른 판을 인용한 `arXiv:<id>v2`에 속지 않게). 없거나 서로 다른 판이 둘 이상이면 null(→ 판 없는 정본 주소).
 * arxivId는 정규화된 ID(parseArxivInput)여야 한다.
 */
export function stampedArxivVersion(firstPage: string | null, arxivId: string): number | null {
  if (!firstPage) return null;
  const re = new RegExp(`arXiv:${arxivId.replace(/\./g, "\\.")}v(\\d{1,3})\\s*\\[[A-Za-z][A-Za-z.\\-]*\\]`, "g");
  const versions = new Set<number>();
  for (const m of firstPage.matchAll(re)) versions.add(Number(m[1]));
  if (versions.size !== 1) return null;
  const [v] = versions;
  return v >= 1 ? v : null;
}

/** PDF 파일 머리 — 표준은 첫 1024바이트 안 어디든 허용한다(앞에 쓰레기 바이트를 두는 생성기가 있다). */
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"
const PDF_MAGIC_WINDOW = 1024;

export function hasPdfHeader(bytes: Uint8Array): boolean {
  const end = Math.min(bytes.length, PDF_MAGIC_WINDOW) - PDF_MAGIC.length;
  for (let i = 0; i <= end; i++) {
    if (PDF_MAGIC.every((c, k) => bytes[i + k] === c)) return true;
  }
  return false;
}

/** 그 자리에 PDF로 보이는 파일이 있나 — 첫 1KB만 읽는다. 없음·폴더·읽기 실패는 false. */
async function isPdfFile(file: string): Promise<boolean> {
  let fh: FileHandle | undefined;
  try {
    fh = await fs.open(file, "r");
    const buf = new Uint8Array(PDF_MAGIC_WINDOW);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    return hasPdfHeader(buf.subarray(0, bytesRead));
  } catch {
    return false;
  } finally {
    await fh?.close().catch(() => {});
  }
}

const mb = (n: number): string => `${(n / 1024 / 1024).toFixed(1)}MB`;

export type RefetchFailure = { paperId: string; arxivId: string | null; reason: string };

export type RefetchReport = {
  apply: boolean;
  /** pdf_path가 있는 논문 = 대상 */
  total: number;
  /** pdf_path가 빈 논문 — 대상 밖(원래 PDF가 없던 논문 · 인입 파이프라인 몫) */
  withoutPath: number;
  /** 이 기기에서 이미 열리는 PDF */
  present: number;
  /** 없어서 받아야 하는 논문 = downloaded + planned + failed + left */
  missing: number;
  downloaded: number;
  downloadedBytes: number;
  /** 셈만: 받을 논문 */
  planned: number;
  failed: RefetchFailure[];
  /** --limit·멈춤으로 이번에 손대지 않은 논문 */
  left: number;
  /** 멈춘 사유(연속 실패·사람이 멈춤) — 끝까지 갔으면 null */
  stopped: string | null;
  /** 보낸 요청 수(arXiv · 공개 PDF 주소 — 다시 시도 포함) */
  requests: number;
};

export type RefetchOptions = {
  /** false = 셈만(네트워크·파일·DB 쓰기 0) */
  apply: boolean;
  /** 이번에 다룰 없는 논문 수 상한(처음 몇 편으로 시험할 때) — null이면 전부 */
  limit?: number | null;
};

export type RefetchDeps = {
  /** 보관 폴더(절대 경로 권장 — pdf_path에 그대로 적힌다). 실전 pdfStorageDir(). */
  storageDir: string;
  /** 테스트 목 주입점(실 네트워크 금지) — 없으면 전역 fetch. */
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** 밀리초 시계(간격 재기) — 테스트는 가짜 시계. */
  now?: () => number;
  log?: (line: string) => void;
  /** true면 지금 논문을 마치고 멈춘다(Ctrl-C). */
  stopRequested?: () => boolean;
  /** 조정·테스트용 — minGapMs는 ARXIV_MIN_GAP_MS 아래로 내려가지 않는다. */
  minGapMs?: number;
  maxAttempts?: number;
  stopAfter?: number;
  timeoutMs?: number;
};

type Row = { id: string; arxivId: string | null; pdfPath: string; firstPage: string | null; openAccessPdfUrl: string | null };

export async function refetchMissingPdfs(db: Db, opts: RefetchOptions, deps: RefetchDeps): Promise<RefetchReport> {
  const log = deps.log ?? (() => {});
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? Date.now;
  const minGap = Math.max(ARXIV_MIN_GAP_MS, deps.minGapMs ?? ARXIV_MIN_GAP_MS);
  const maxAttempts = Math.max(1, deps.maxAttempts ?? REFETCH_MAX_ATTEMPTS);
  const stopAfter = Math.max(1, deps.stopAfter ?? REFETCH_STOP_AFTER);

  const rows = (await db
    .select({ id: papers.id, arxivId: papers.arxivId, pdfPath: papers.pdfPath, firstPage: papers.firstPage, openAccessPdfUrl: papers.openAccessPdfUrl })
    .from(papers)
    .where(isNotNull(papers.pdfPath))
    .orderBy(asc(papers.createdAt), asc(papers.id))) as Row[];
  const [{ n: withoutPath }] = await db.select({ n: sql<number>`count(*)::int` }).from(papers).where(isNull(papers.pdfPath));

  const report: RefetchReport = {
    apply: opts.apply, total: rows.length, withoutPath: Number(withoutPath), present: 0, missing: 0,
    downloaded: 0, downloadedBytes: 0, planned: 0, failed: [], left: 0, stopped: null, requests: 0,
  };

  // 1) 이 기기에 있나 — 디스크만 본다(네트워크 0).
  const missing: Row[] = [];
  for (const r of rows) {
    if (await isPdfFile(localPdfPath(r.pdfPath, { storageDir: deps.storageDir }))) report.present++;
    else missing.push(r);
  }
  report.missing = missing.length;
  log(`대상 ${rows.length}편(pdf_path 있음) · 이 기기에 있음 ${report.present} · 없음 ${missing.length}`
    + (report.withoutPath > 0 ? ` · pdf_path가 빈 논문 ${report.withoutPath}편은 대상 밖` : "")
    + ` — ${opts.apply ? "받는다" : "셈만(받지 않는다)"} · 보관 폴더 ${deps.storageDir}`);

  // 2) arXiv 관문 — 앞 요청이 끝난 뒤 minGap 이상 쉬고 보낸다(시작–시작이 아니라 끝–시작: 느린 응답 뒤에도 서버가 보는 간격이 3초 이상).
  let lastEndAt = Number.NEGATIVE_INFINITY;
  const gate = async () => {
    const wait = lastEndAt + minGap - now();
    if (wait > 0) await sleep(wait);
  };
  const fetchDeps = { fetch: deps.fetch, gate, timeoutMs: deps.timeoutMs ?? REFETCH_TIMEOUT_MS };
  const requestOnce = async (arxivId: string, version: number | null): Promise<ArxivVersionPdf> => {
    report.requests++;
    try {
      const r = version == null ? await fetchArxivLatestPdf(arxivId, fetchDeps) : await fetchArxivVersionPdf(arxivId, version, fetchDeps);
      // content-type이 pdf여도 몸이 PDF가 아니면(사람 확인 쪽·잘린 응답) 쓰지 않는다 — 일시 실패로 다시.
      if (r.ok && !hasPdfHeader(r.bytes)) return { ok: false, transient: true, error: "PDF가 아닌 내용(%PDF- 머리 없음)" };
      return r;
    } finally {
      lastEndAt = now();
    }
  };
  // 공개 PDF 주소(arXiv 밖 논문) — 인입과 같은 fetchPdfFromUrl. 같은 관문(앞 요청이 끝난 뒤 minGap)으로 하나씩 보낸다.
  const requestUrlOnce = async (url: string): Promise<ArxivVersionPdf> => {
    report.requests++;
    await gate();
    try {
      return { ok: true, bytes: await fetchPdfFromUrl(url, deps.fetch ?? fetch) };
    } catch (e) {
      // 막힘·없어짐은 다시 해도 같은 거절이다(인입이 서지만 있는 논문으로 남기는 갈래) · 그 밖(시간 초과·5xx·망)은 일시 실패
      if (e instanceof NoPdfError) return { ok: false, transient: false, error: e.message };
      return { ok: false, transient: true, error: e instanceof Error ? e.message : String(e) };
    } finally {
      lastEndAt = now();
    }
  };
  const requestWithRetry = async (tag: string, once: () => Promise<ArxivVersionPdf>): Promise<ArxivVersionPdf> => {
    let last: ArxivVersionPdf = { ok: false, transient: true, error: "요청 없음" };
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      last = await once();
      if (last.ok || !last.transient) return last;
      if (attempt < maxAttempts) {
        const wait = refetchBackoffMs(attempt);
        log(`${tag} 일시 실패(${last.error}) — ${Math.round(wait / 1000)}초 쉬고 다시(${attempt + 1}/${maxAttempts})`);
        await sleep(wait);
      }
    }
    return last;
  };

  let handled = 0;
  let consecutiveFails = 0;
  const fail = (r: Row, reason: string) => report.failed.push({ paperId: r.id, arxivId: r.arxivId, reason });

  for (const [i, r] of missing.entries()) {
    if (opts.limit != null && handled >= opts.limit) break;
    if (deps.stopRequested?.()) {
      report.stopped = "멈춤 요청(Ctrl-C) — 지금까지 받은 것은 그대로 남는다";
      break;
    }
    handled++;
    const tag = `(${i + 1}/${missing.length}) ${r.id}`;
    const target = paperPdfFile(r.id, deps.storageDir);
    // 받을 곳 — 수집 입구·인입 fetch_pdf와 같은 규칙(collect-rule pdfSourceOf): arXiv 정본 → 공개 PDF 주소 → 없음.
    const source = pdfSourceOf(r);
    let res: ArxivVersionPdf;
    let from: string;
    if (source === null) {
      const reason = "받을 곳이 없다 — arXiv ID도 공개 PDF 주소도 없다(원래 기기의 PDF를 손으로 옮긴다)";
      fail(r, reason);
      log(`${tag} 받을 수 없음: ${reason}`);
      continue; // 받는 쪽 탓이 아니다 — 연속 실패로 세지 않는다
    } else if (source === "url") {
      from = r.openAccessPdfUrl!;
      if (!opts.apply) {
        report.planned++;
        if (report.planned <= DRY_RUN_SHOW) log(`${tag} 없음 → ${from} (공개 PDF 주소 — arXiv 밖 논문)`);
        continue;
      }
      res = await requestWithRetry(tag, () => requestUrlOnce(from));
    } else {
      const arxivId = parseArxivInput(r.arxivId!);
      if (!arxivId) {
        const reason = `arXiv ID 꼴이 아님(${r.arxivId}) — 받지 않는다`;
        fail(r, reason);
        log(`${tag} 받을 수 없음: ${reason}`);
        continue; // arXiv 탓이 아니다 — 연속 실패로 세지 않는다
      }
      const version = stampedArxivVersion(r.firstPage, arxivId);
      if (!opts.apply) {
        report.planned++;
        if (report.planned <= DRY_RUN_SHOW) {
          log(`${tag} 없음 → ${arxivPdfUrl(arxivId, version)}${version == null ? " (첫 쪽에 판 스탬프 없음 — 지금의 최신 판)" : ""}`);
        }
        continue;
      }
      res = await requestWithRetry(tag, () => requestOnce(arxivId, version));
      let used = version;
      if (!res.ok && !res.transient && version != null) {
        log(`${tag} v${version} 받기 실패(${res.error}) — 판 없는 정본 주소로`);
        res = await requestWithRetry(tag, () => requestOnce(arxivId, null));
        used = null;
      }
      from = arxivPdfUrl(arxivId, used);
    }
    if (!res.ok) {
      fail(r, `${from} — ${res.error}${res.transient ? ` (${maxAttempts}번 시도)` : ""}`);
      log(`${tag} 실패: ${res.error}`);
      if (++consecutiveFails >= stopAfter) {
        report.stopped = `연속 ${consecutiveFails}편 실패 — arXiv(또는 그 사이트)가 막고 있을 수 있다. 시간을 두고 다시 돌리면 남은 것만 받는다`;
        break;
      }
      continue;
    }

    // 놓기: .part에 다 쓴 뒤 이름 바꾸기(원자적) → pdf_path를 이 기기 경로로.
    const part = `${target}.part`;
    try {
      await fs.mkdir(deps.storageDir, { recursive: true });
      await fs.writeFile(part, res.bytes);
      await fs.rename(part, target);
    } catch (e) {
      await fs.rm(part, { force: true }).catch(() => {});
      fail(r, `파일 쓰기 실패: ${e instanceof Error ? e.message : String(e)}`);
      log(`${tag} 파일 쓰기 실패: ${e instanceof Error ? e.message : String(e)}`);
      if (++consecutiveFails >= stopAfter) {
        report.stopped = `연속 ${consecutiveFails}편 실패 — 보관 폴더(${deps.storageDir})의 권한·남은 공간을 확인한다`;
        break;
      }
      continue;
    }
    if (r.pdfPath !== target) {
      const updated = await db.update(papers).set({ pdfPath: target }).where(eq(papers.id, r.id)).returning({ id: papers.id });
      if (updated.length === 0) {
        await fs.rm(target, { force: true }).catch(() => {});
        fail(r, "받는 사이 논문이 지워졌다 — 받은 파일도 지웠다");
        log(`${tag} 받는 사이 논문이 지워졌다 — 받은 파일을 지웠다`);
        continue;
      }
    }
    consecutiveFails = 0;
    report.downloaded++;
    report.downloadedBytes += res.bytes.length;
    log(`${tag} 받음 ${from} · ${mb(res.bytes.length)}`);
  }

  if (!opts.apply && report.planned > DRY_RUN_SHOW) log(`… 받을 것 ${report.planned - DRY_RUN_SHOW}편 더(줄은 처음 ${DRY_RUN_SHOW}편만)`);
  report.left = report.missing - report.downloaded - report.planned - report.failed.length;
  return report;
}
