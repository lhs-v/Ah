/**
 * PDF 다시 받기(src/papers/refetch-pdfs.ts · scripts/refetch-missing-pdfs.ts의 본체 — 2026-11-18 넘겨주기) — PGlite + 임시 폴더 + 가짜 fetch·시계.
 * 실 네트워크 0: fetch는 주소별로 응답을 지어 내고, 시계는 sleep이 앞으로 돌린다(간격·다시 시도 대기를 기다리지 않고 잰다).
 */
import { afterAll, describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";
import {
  ARXIV_MIN_GAP_MS, hasPdfHeader, refetchBackoffMs, refetchMissingPdfs, stampedArxivVersion, type RefetchDeps,
} from "@/papers/refetch-pdfs";

const pdfBytes = (tag: string) => new TextEncoder().encode(`%PDF-1.7\n% ${tag}\n%%EOF\n`);
// 바디로 ArrayBuffer를 넘긴다 — Uint8Array 바디가 런타임에 따라 빈 버퍼가 되는 걸 피한다(tests/ingest/fetch-pdf.test.ts와 같은 이유).
const pdfRes = (b: Uint8Array) => new Response(b.slice().buffer, { status: 200, headers: { "content-type": "application/pdf" } });
const status = (s: number) => new Response("x", { status: s });

/** 가짜 시계 — sleep이 시계를 그만큼 앞으로 돌리고 대기 길이를 적는다. */
function makeClock() {
  let t = 1_000_000;
  const sleeps: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => { sleeps.push(ms); t += ms; },
    advance: (ms: number) => { t += ms; },
    sleeps,
  };
}

type Call = { url: string; start: number; end: number; ua: string | null };

/** 가짜 fetch — 주소를 받아 응답을 짓는다. transferMs = 요청 하나가 걸리는 시간(시계를 그만큼 돌린다). */
function fakeFetch(clock: ReturnType<typeof makeClock>, handler: (url: string) => Response | Promise<Response>, transferMs = 0) {
  const calls: Call[] = [];
  const f = async (input: unknown, init?: { headers?: Record<string, string> }) => {
    const call: Call = { url: String(input), start: clock.now(), end: clock.now(), ua: init?.headers?.["user-agent"] ?? null };
    calls.push(call);
    const res = await handler(call.url);
    clock.advance(transferMs);
    call.end = clock.now();
    return res;
  };
  return { fetch: f as unknown as typeof fetch, calls };
}

const madeDirs: string[] = [];
const tmpStorage = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "pw-refetch-"));
  madeDirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of madeDirs) fs.rmSync(d, { recursive: true, force: true });
});
const winPath = (id: string) => `C:\\Claude\\Ah\\storage\\pdfs\\${id}.pdf`;
const otherMacPath = (id: string) => `/Users/someone-else/Ah/storage/pdfs/${id}.pdf`;
const stamp = (arxivId: string, v: number) => `Some Title\narXiv:${arxivId}v${v} [cs.CL] 17 Jun 2024\nAbstract …`;

let seq = 0;
async function seedPaper(db: TestDb, o: { arxivId: string | null; pdfPath: ((id: string) => string) | null; firstPage?: string | null; openAccessPdfUrl?: string | null }) {
  const id = randomUUID();
  seq++;
  await db.insert(papers).values({
    id, kind: "external", status: "ready", arxivId: o.arxivId, pdfPath: o.pdfPath ? o.pdfPath(id) : null,
    firstPage: o.firstPage ?? null, openAccessPdfUrl: o.openAccessPdfUrl ?? null, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, seq)),
  });
  return id;
}

const pdfPathOf = async (db: TestDb, id: string) =>
  (await db.select({ p: papers.pdfPath }).from(papers).where(eq(papers.id, id)))[0]?.p ?? null;

function deps(storageDir: string, clock: ReturnType<typeof makeClock>, f: { fetch: typeof fetch }, extra: Partial<RefetchDeps> = {}): RefetchDeps & { lines: string[] } {
  const lines: string[] = [];
  return { storageDir, fetch: f.fetch, now: clock.now, sleep: clock.sleep, log: (l) => lines.push(l), lines, ...extra };
}

describe("stampedArxivVersion — 첫 쪽에 찍힌 그 논문의 판", () => {
  it("`arXiv:<id>v<n> [분류]` 스탬프의 판", () => {
    expect(stampedArxivVersion("Title\narXiv:2312.11805v4 [cs.CL] 17 Jun 2024", "2312.11805")).toBe(4);
    expect(stampedArxivVersion("arXiv:1412.6980v13  [cs.LG]  30 Jan 2017", "1412.6980")).toBe(13);
    expect(stampedArxivVersion("arXiv:2101.00001v2 [physics.comp-ph] 1 Jan 2021", "2101.00001")).toBe(2);
    expect(stampedArxivVersion("arXiv:2101.00001v1 [stat.ML] 1 Jan 2021", "2101.00001")).toBe(1);
  });

  it("스탬프가 없거나 애매하면 null — 판 없는 정본 주소로 간다", () => {
    expect(stampedArxivVersion(null, "2312.11805")).toBeNull();
    expect(stampedArxivVersion("no stamp here", "2312.11805")).toBeNull();
    // 다른 논문의 스탬프
    expect(stampedArxivVersion("arXiv:2401.00001v3 [cs.LG] 1 Jan 2024", "2312.11805")).toBeNull();
    // 더 긴 ID의 앞부분만 맞는 것
    expect(stampedArxivVersion("arXiv:2312.11805v4 [cs.CL] 17 Jun 2024", "2312.1180")).toBeNull();
    // 분류 괄호까지 맞는 서로 다른 판이 둘
    expect(stampedArxivVersion("arXiv:2312.11805v1 [cs.CL] … arXiv:2312.11805v2 [cs.CL]", "2312.11805")).toBeNull();
  });

  it("본문이 자기 옛 판을 인용한 것(분류 괄호 없음)은 스탬프가 아니다", () => {
    expect(stampedArxivVersion("arXiv:2312.11805v4 [cs.CL] 17 Jun 2024 … see arXiv:2312.11805v1.", "2312.11805")).toBe(4);
    expect(stampedArxivVersion("see arXiv:2312.11805v1.", "2312.11805")).toBeNull();
  });
});

describe("hasPdfHeader · refetchBackoffMs", () => {
  it("PDF 머리(%PDF-)는 첫 1024바이트 안 어디든", () => {
    expect(hasPdfHeader(pdfBytes("a"))).toBe(true);
    expect(hasPdfHeader(new TextEncoder().encode(`\n\n  %PDF-1.4`))).toBe(true);
    expect(hasPdfHeader(new TextEncoder().encode("<!doctype html><html>"))).toBe(false);
    expect(hasPdfHeader(new Uint8Array(0))).toBe(false);
    expect(hasPdfHeader(new TextEncoder().encode(`${" ".repeat(1100)}%PDF-1.4`))).toBe(false);
  });

  it("다시 시도 전 대기 10초 → 30초 → 90초, 상한 120초", () => {
    expect([1, 2, 3, 4, 9].map(refetchBackoffMs)).toEqual([10_000, 30_000, 90_000, 120_000, 120_000]);
  });
});

describe("refetchMissingPdfs — 셈만", () => {
  it("네트워크·파일·DB 쓰기 0 — 있음·없음·대상 밖·받을 수 없음을 센다", async () => {
    const db = await createTestDb();
    const storage = tmpStorage();
    const pWinStamped = await seedPaper(db, { arxivId: "2312.11805", pdfPath: winPath, firstPage: stamp("2312.11805", 3) });
    const pOtherMac = await seedPaper(db, { arxivId: "2401.00001", pdfPath: otherMacPath });
    const pLocal = await seedPaper(db, { arxivId: "2401.00002", pdfPath: (id) => path.join(storage, `${id}.pdf`) });
    fs.writeFileSync(path.join(storage, `${pLocal}.pdf`), pdfBytes("local"));
    const pRemapped = await seedPaper(db, { arxivId: "2401.00003", pdfPath: winPath }); // Windows 경로지만 이 기기 보관 폴더에 파일이 있다
    fs.writeFileSync(path.join(storage, `${pRemapped}.pdf`), pdfBytes("remapped"));
    const pHtml = await seedPaper(db, { arxivId: "2401.00004", pdfPath: winPath }); // 자리에 있는 것이 PDF가 아니다(반쪽·HTML)
    fs.writeFileSync(path.join(storage, `${pHtml}.pdf`), "<!doctype html>");
    await seedPaper(db, { arxivId: "2401.00005", pdfPath: null }); // pdf_path 없음 — 대상 밖
    const pNoArxiv = await seedPaper(db, { arxivId: null, pdfPath: winPath });
    const pOldStyle = await seedPaper(db, { arxivId: "hep-th/9901001", pdfPath: winPath });

    const clock = makeClock();
    const f = fakeFetch(clock, () => { throw new Error("셈만은 네트워크를 쓰지 않는다"); });
    const before = fs.readdirSync(storage).sort();
    const d = deps(storage, clock, f);
    const r = await refetchMissingPdfs(db as unknown as Db, { apply: false }, d);

    expect(f.calls).toEqual([]);
    expect(r).toMatchObject({ apply: false, total: 7, withoutPath: 1, present: 2, missing: 5, planned: 3, downloaded: 0, left: 0, requests: 0, stopped: null });
    expect(r.failed.map((x) => x.paperId)).toEqual([pNoArxiv, pOldStyle]);
    expect(r.failed[0].reason).toContain("받을 곳이 없다");
    expect(r.failed[1].reason).toContain("꼴이 아님");
    expect(fs.readdirSync(storage).sort()).toEqual(before);
    expect(await pdfPathOf(db, pWinStamped)).toBe(winPath(pWinStamped));
    expect(await pdfPathOf(db, pOtherMac)).toBe(otherMacPath(pOtherMac));
    // 판 스탬프가 있으면 그 판의 주소, 없으면 정본 주소를 미리 보인다
    expect(d.lines.some((l) => l.includes(pWinStamped) && l.includes("https://arxiv.org/pdf/2312.11805v3.pdf"))).toBe(true);
    expect(d.lines.some((l) => l.includes(pOtherMac) && l.includes("https://arxiv.org/pdf/2401.00001.pdf") && l.includes("스탬프 없음"))).toBe(true);
    expect(d.lines.some((l) => l.includes(pHtml) && l.includes("https://arxiv.org/pdf/2401.00004.pdf"))).toBe(true);
  });
});

describe("refetchMissingPdfs — 받기", () => {
  it("스탬프의 판을 받아 <보관 폴더>/<id>.pdf에 놓고 pdf_path를 이 기기 경로로 — 이미 있는 것은 그대로 · 다시 돌리면 받을 것 0", async () => {
    const db = await createTestDb();
    const storage = tmpStorage();
    const pA = await seedPaper(db, { arxivId: "2312.11805", pdfPath: winPath, firstPage: stamp("2312.11805", 3) });
    const pB = await seedPaper(db, { arxivId: "2401.00001", pdfPath: otherMacPath });
    const pRemapped = await seedPaper(db, { arxivId: "2401.00003", pdfPath: winPath });
    fs.writeFileSync(path.join(storage, `${pRemapped}.pdf`), pdfBytes("kept"));
    // 앞선 실행이 끊겨 남은 것: 반쪽 .part와 PDF가 아닌 파일 — 덮어쓴다
    fs.writeFileSync(path.join(storage, `${pB}.pdf.part`), "half");
    fs.writeFileSync(path.join(storage, `${pB}.pdf`), "garbage");

    const served = new Map([
      ["https://arxiv.org/pdf/2312.11805v3.pdf", pdfBytes("A v3")],
      ["https://arxiv.org/pdf/2401.00001.pdf", pdfBytes("B latest")],
    ]);
    const clock = makeClock();
    const f = fakeFetch(clock, (url) => (served.has(url) ? pdfRes(served.get(url)!) : status(404)), 1234);
    const r = await refetchMissingPdfs(db as unknown as Db, { apply: true }, deps(storage, clock, f));

    expect(r).toMatchObject({ total: 3, present: 1, missing: 2, downloaded: 2, failed: [], left: 0, stopped: null, requests: 2 });
    expect(f.calls.map((c) => c.url)).toEqual(["https://arxiv.org/pdf/2312.11805v3.pdf", "https://arxiv.org/pdf/2401.00001.pdf"]);
    expect(f.calls.every((c) => c.ua?.includes("paper-wiki"))).toBe(true);
    // 앞 요청이 끝난 뒤 3초 이상 쉬고 다음 요청
    expect(f.calls[1].start - f.calls[0].end).toBeGreaterThanOrEqual(ARXIV_MIN_GAP_MS);

    expect(Array.from(fs.readFileSync(path.join(storage, `${pA}.pdf`)))).toEqual(Array.from(served.get("https://arxiv.org/pdf/2312.11805v3.pdf")!));
    expect(Array.from(fs.readFileSync(path.join(storage, `${pB}.pdf`)))).toEqual(Array.from(served.get("https://arxiv.org/pdf/2401.00001.pdf")!));
    expect(fs.readdirSync(storage).filter((n) => n.endsWith(".part"))).toEqual([]);
    expect(await pdfPathOf(db, pA)).toBe(path.join(storage, `${pA}.pdf`));
    expect(await pdfPathOf(db, pB)).toBe(path.join(storage, `${pB}.pdf`));
    expect(await pdfPathOf(db, pRemapped)).toBe(winPath(pRemapped)); // 이미 열리는 파일의 pdf_path는 건드리지 않는다(localPdfPath가 푼다)
    expect(fs.readFileSync(path.join(storage, `${pRemapped}.pdf`), "utf8")).toContain("kept");

    const again = await refetchMissingPdfs(db as unknown as Db, { apply: true }, deps(storage, clock, f));
    expect(again).toMatchObject({ present: 3, missing: 0, downloaded: 0, requests: 0 });
    expect(f.calls).toHaveLength(2);
  });

  it("일시 실패는 쉬고 다시 · 그 판이 없으면(404) 정본 주소로 · PDF가 아닌 몸은 놓지 않는다 · 모든 요청 사이 3초 이상", async () => {
    const db = await createTestDb();
    const storage = tmpStorage();
    const pRetry = await seedPaper(db, { arxivId: "2501.00001", pdfPath: winPath, firstPage: stamp("2501.00001", 2) });
    const pFallback = await seedPaper(db, { arxivId: "2501.00002", pdfPath: winPath, firstPage: stamp("2501.00002", 5) });
    const pHtml = await seedPaper(db, { arxivId: "2501.00003", pdfPath: winPath });

    let retryHits = 0;
    const clock = makeClock();
    const f = fakeFetch(clock, (url) => {
      if (url === "https://arxiv.org/pdf/2501.00001v2.pdf") return ++retryHits === 1 ? status(503) : pdfRes(pdfBytes("retry ok"));
      if (url === "https://arxiv.org/pdf/2501.00002v5.pdf") return status(404);
      if (url === "https://arxiv.org/pdf/2501.00002.pdf") return pdfRes(pdfBytes("fallback ok"));
      // content-type은 pdf인데 몸은 HTML(사람 확인 쪽)
      return new Response("<!doctype html><title>captcha</title>", { status: 200, headers: { "content-type": "application/pdf" } });
    }, 500);
    const r = await refetchMissingPdfs(db as unknown as Db, { apply: true }, deps(storage, clock, f));

    expect(f.calls.map((c) => c.url)).toEqual([
      "https://arxiv.org/pdf/2501.00001v2.pdf", "https://arxiv.org/pdf/2501.00001v2.pdf",
      "https://arxiv.org/pdf/2501.00002v5.pdf", "https://arxiv.org/pdf/2501.00002.pdf",
      "https://arxiv.org/pdf/2501.00003.pdf", "https://arxiv.org/pdf/2501.00003.pdf",
      "https://arxiv.org/pdf/2501.00003.pdf", "https://arxiv.org/pdf/2501.00003.pdf",
    ]);
    for (let i = 1; i < f.calls.length; i++) expect(f.calls[i].start - f.calls[i - 1].end).toBeGreaterThanOrEqual(ARXIV_MIN_GAP_MS);
    // 다시 시도 전 대기: pRetry 1번(10초) · pHtml 3번(10·30·90초)
    expect(clock.sleeps.filter((ms) => ms >= 10_000)).toEqual([10_000, 10_000, 30_000, 90_000]);

    expect(r).toMatchObject({ downloaded: 2, requests: 8, left: 0, stopped: null });
    expect(r.failed).toEqual([{ paperId: pHtml, arxivId: "2501.00003", reason: expect.stringContaining("%PDF-") }]);
    expect(fs.readFileSync(path.join(storage, `${pRetry}.pdf`), "utf8")).toContain("retry ok");
    expect(fs.readFileSync(path.join(storage, `${pFallback}.pdf`), "utf8")).toContain("fallback ok");
    expect(fs.existsSync(path.join(storage, `${pHtml}.pdf`))).toBe(false);
    expect(fs.readdirSync(storage).filter((n) => n.endsWith(".part"))).toEqual([]);
    expect(await pdfPathOf(db, pHtml)).toBe(winPath(pHtml)); // 실패한 논문의 pdf_path는 그대로
  });

  it("연속 5편이 실패하면 멈추고 남은 편은 손대지 않는다(arXiv가 막고 있을 때 두드리지 않는다)", async () => {
    const db = await createTestDb();
    const storage = tmpStorage();
    for (let i = 1; i <= 6; i++) await seedPaper(db, { arxivId: `2502.0000${i}`, pdfPath: winPath });
    const clock = makeClock();
    const f = fakeFetch(clock, () => status(403));
    const r = await refetchMissingPdfs(db as unknown as Db, { apply: true }, deps(storage, clock, f));
    expect(r).toMatchObject({ missing: 6, downloaded: 0, left: 1, requests: 5 });
    expect(r.failed).toHaveLength(5);
    expect(r.failed[0].reason).toContain("HTTP 403");
    expect(r.stopped).toContain("연속 5편 실패");
  });

  it("--limit은 이번에 다룰 편수 · 멈춤 요청은 지금 논문을 마치고 멈춘다", async () => {
    const db = await createTestDb();
    const storage = tmpStorage();
    for (let i = 1; i <= 3; i++) await seedPaper(db, { arxivId: `2503.0000${i}`, pdfPath: winPath });
    const clock = makeClock();
    const f = fakeFetch(clock, () => pdfRes(pdfBytes("ok")));

    const limited = await refetchMissingPdfs(db as unknown as Db, { apply: true, limit: 1 }, deps(storage, clock, f));
    expect(limited).toMatchObject({ missing: 3, downloaded: 1, left: 2, stopped: null });

    let stop = false;
    const d = deps(storage, clock, f, { stopRequested: () => stop, log: () => { stop = true; } });
    const stopped = await refetchMissingPdfs(db as unknown as Db, { apply: true }, d);
    // 첫 로그(대상 셈) 직후 멈춤 요청 → 남은 2편 중 한 편도 시작하지 않는다
    expect(stopped).toMatchObject({ missing: 2, downloaded: 0, left: 2 });
    expect(stopped.stopped).toContain("멈춤 요청");
  });

  it("arXiv 밖 논문은 공개 PDF 주소에서 받는다(수집 입구와 같은 받을 곳 — 2026-11-25) · 막힌 주소는 다시 두드리지 않는다 · 둘 다 없으면 받을 곳 없음", async () => {
    const db = await createTestDb();
    const storage = tmpStorage();
    const OPEN = "https://research-repository.example.edu/a.pdf";
    const pUrl = await seedPaper(db, { arxivId: null, pdfPath: winPath, openAccessPdfUrl: OPEN });
    const pBlocked = await seedPaper(db, { arxivId: null, pdfPath: winPath, openAccessPdfUrl: "https://dl.acm.org/doi/pdf/10.1145/x" });
    const pNone = await seedPaper(db, { arxivId: null, pdfPath: winPath });
    const clock = makeClock();
    const f = fakeFetch(clock, (url) => (url === OPEN ? pdfRes(pdfBytes("open")) : status(403)));

    const dry = deps(storage, clock, f);
    const plan = await refetchMissingPdfs(db as unknown as Db, { apply: false }, dry);
    expect([plan.planned, plan.failed.map((x) => x.paperId), f.calls.length]).toEqual([2, [pNone], 0]);
    expect(dry.lines.some((l) => l.includes(pUrl) && l.includes(OPEN) && l.includes("공개 PDF 주소"))).toBe(true);

    const r = await refetchMissingPdfs(db as unknown as Db, { apply: true }, deps(storage, clock, f));
    expect(r.downloaded).toBe(1);
    expect(fs.readFileSync(path.join(storage, `${pUrl}.pdf`)).toString()).toContain("% open");
    expect(await pdfPathOf(db, pUrl)).toBe(path.join(storage, `${pUrl}.pdf`));
    expect(r.failed.map((x) => x.paperId).sort()).toEqual([pBlocked, pNone].sort());
    expect(r.failed.find((x) => x.paperId === pBlocked)?.reason).toContain("blocked");
    expect(f.calls.filter((c) => c.url.includes("dl.acm.org"))).toHaveLength(1); // 막힘(403)은 다시 시도하지 않는다
    expect(f.calls.every((c) => c.ua != null)).toBe(true); // 인입과 같은 UA
  });

  it("받는 사이 논문이 지워졌으면 받은 파일도 지운다", async () => {
    const db = await createTestDb();
    const storage = tmpStorage();
    const p = await seedPaper(db, { arxivId: "2504.00001", pdfPath: winPath });
    const clock = makeClock();
    const f = fakeFetch(clock, async () => {
      await db.delete(papers).where(eq(papers.id, p));
      return pdfRes(pdfBytes("orphan"));
    });
    const r = await refetchMissingPdfs(db as unknown as Db, { apply: true }, deps(storage, clock, f));
    expect(r.downloaded).toBe(0);
    expect(r.failed).toEqual([{ paperId: p, arxivId: "2504.00001", reason: expect.stringContaining("지워졌다") }]);
    expect(fs.readdirSync(storage)).toEqual([]);
  });
});
