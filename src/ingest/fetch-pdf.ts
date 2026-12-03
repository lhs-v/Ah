import { arxivGate } from "./arxiv-api";
import type { NoPdfReason } from "@/papers/no-pdf";

/** arXiv는 UA 없는 요청을 간헐적으로 차단 — 식별 가능한 UA를 붙인다(정본 PDF·판 PDF·S2 openAccessPdf 공용). */
const USER_AGENT = "paper-wiki/1.0 (personal research tool)";

/**
 * arXiv PDF 주소 한 벌 — 판(version)이 있으면 그 판(`<id>v<n>.pdf`), 없으면 판 없는 정본(그때의 최신 판, `<id>.pdf`). 호스트는 arxiv.org 고정.
 * .pdf 확장자를 붙인 꼴이다 — 확장자 없는 주소는 arXiv가 리다이렉트하므로 왕복이 하나 는다.
 */
export function arxivPdfUrl(arxivId: string, version: number | null = null): string {
  return `https://arxiv.org/pdf/${arxivId}${version == null ? "" : `v${version}`}.pdf`;
}

/** arXiv PDF를 다운로드해 바이트로 반환한다 — 인입 fetch_pdf 단계(스텝에서 주입 가능하도록 분리). 판·정본 받기와 같은 한 벌
 *  (fetchArxivPdfChecked — arXiv 관문 호출 간 3초 · 시간 상한 · PDF가 아닌 응답은 실패)을 타고, 실패면 던진다(인입이 다시 해 본다).
 *  2026-12-03 새 설치 리허설 전에는 이 경로만 관문·시간 상한 없이 돌아 기본 코퍼스 50편을 17초에 받았다. */
export async function fetchArxivPdf(arxivId: string, deps: ArxivVersionDeps = {}): Promise<Uint8Array> {
  const r = await fetchArxivPdfChecked(arxivPdfUrl(arxivId), deps);
  if (r.ok) return r.bytes;
  throw new Error(`arXiv PDF 다운로드 실패 ${arxivId}: ${r.error}`);
}

/**
 * 공개 PDF 주소가 PDF를 주지 않았다 — **다시 해도 같은** 거절(2026-11-25 서지만 있는 논문). 인입 fetch_pdf가 이 오류만 골라 논문을 서지만 있는 논문으로
 * 적고(papers.no_pdf_reason — reason) 서지(metadata)로 잇는다. 잠깐의 실패(시간 초과·망·408·429·5xx)는 이 오류가 아니라 보통 Error다 — 인입 재시도가 맡는다.
 * detail = 로그·잡 기록용 원인(HTTP 403 · PDF가 아닌 응답 …) — 화면 말이 아니다(화면은 reason의 한 마디 — src/papers/no-pdf.ts).
 */
export class NoPdfError extends Error {
  constructor(readonly reason: Exclude<NoPdfReason, "no_open_pdf">, readonly detail: string) {
    super(`공개 PDF를 받지 못함(${reason}): ${detail}`);
    this.name = "NoPdfError";
  }
}

/** PDF 머리 — 첫 1,024바이트 안에 `%PDF-`(PDF 1.7 명세 — 앞에 공백·BOM이 붙은 파일이 있다). content-type은 믿지 않는다(octet-stream으로 오는 PDF ·
 *  pdf라고 하면서 HTML을 주는 차단 쪽이 둘 다 있다 — 2026-11-25 공개 PDF 80편 실측: 받아 보니 진짜 PDF는 15편). */
export function looksLikePdf(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 1024);
  for (let i = 0; i + 4 < head.length; i++) {
    if (head[i] === 0x25 && head[i + 1] === 0x50 && head[i + 2] === 0x44 && head[i + 3] === 0x46 && head[i + 4] === 0x2d) return true;
  }
  return false;
}

/** 공개 PDF 응답의 갈래(순수) — 받은 상태·본문으로 PDF · 다시 해 볼 실패 · 다시 해도 같은 거절을 가른다. fetchPdfFromUrl 한 벌. */
export type PdfUrlOutcome = { ok: true } | { ok: false; transient: true; detail: string } | { ok: false; transient: false; reason: "blocked" | "gone"; detail: string };
export function classifyPdfResponse(status: number, body: Uint8Array | null): PdfUrlOutcome {
  if (status === 408 || status === 429 || status >= 500) return { ok: false, transient: true, detail: `HTTP ${status}` };
  if (status === 404 || status === 410) return { ok: false, transient: false, reason: "gone", detail: `HTTP ${status}` };
  if (status >= 400) return { ok: false, transient: false, reason: "blocked", detail: `HTTP ${status}` }; // 401·403(봇 차단) · 그 밖의 거절
  if (body == null || !looksLikePdf(body)) return { ok: false, transient: false, reason: "blocked", detail: "PDF가 아닌 응답(웹 페이지)" };
  return { ok: true };
}

/** 공개 PDF 한 건의 시간 상한 — 응답 없는 사이트가 인입 워커(직렬)를 붙잡지 않게. 넘기면 잠깐의 실패(재시도). */
const PDF_URL_TIMEOUT_MS = 60_000;

/** S2 openAccessPdfUrl 등 임의 URL에서 PDF를 다운로드한다(비-arXiv 수집 §3.2). 리다이렉트는 따라간다(fetch 기본).
 * 갈래(classifyPdfResponse): PDF면 바이트 · 다시 해도 같은 거절(401·403·404·410·그 밖의 4xx·PDF 머리 없는 본문)이면 NoPdfError ·
 * 잠깐의 실패(시간 초과·망·408·429·5xx)면 `pdf url …` Error(인입 재시도). */
export async function fetchPdfFromUrl(url: string, doFetch: typeof fetch = fetch): Promise<Uint8Array> {
  const res = await doFetch(url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(PDF_URL_TIMEOUT_MS) });
  const body = res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
  if (!res.ok) await res.body?.cancel().catch(() => {}); // 읽지 않는 거절 본문은 놓아 연결을 돌려준다
  const out = classifyPdfResponse(res.status, body);
  if (out.ok) return body!;
  if (out.transient) throw new Error(`pdf url ${out.detail}`);
  throw new NoPdfError(out.reason, out.detail);
}

/**
 * 판 하나의 PDF 받기 결과(기관 스펙 §16 — 소속 읽기 잡의 v1 첫 쪽). transient = 다음에 다시 해 볼 실패(망·시간 초과·408·429·5xx·PDF가 아닌
 * 응답 — arXiv가 사람 확인 쪽을 200으로 줄 때가 있다)라 시도로 세지 않는다 · 그 밖의 4xx(404·410 — 그 판이 없다)는 transient false.
 */
export type ArxivVersionPdf = { ok: true; bytes: Uint8Array } | { ok: false; transient: boolean; error: string };

export type ArxivVersionDeps = {
  /** 테스트 목 주입점(실 네트워크 금지). */
  fetch?: typeof fetch;
  /** 3초 전역 관문(arxiv-api.ts arxivGate) 우회용(테스트). */
  gate?: () => Promise<void>;
  timeoutMs?: number;
};

const VERSION_TIMEOUT_MS = 60_000;

/**
 * https://arxiv.org/pdf/<id>v<n>.pdf 받기 — arXiv 관문(arxivGate, 호출 간 3초 — 메타 API와 같은 관문 하나)을 지나고 정본 PDF와 같은 UA를
 * 붙인다. **던지지 않는다** — 실패는 갈래(transient)와 사유로 돌려준다(잡이 시도 수를 가른다).
 */
export async function fetchArxivVersionPdf(arxivId: string, version: number, deps: ArxivVersionDeps = {}): Promise<ArxivVersionPdf> {
  return fetchArxivPdfChecked(arxivPdfUrl(arxivId, version), deps);
}

/**
 * 판 없는 정본 주소(https://arxiv.org/pdf/<id>.pdf — 지금의 최신 판) 받기 — fetchArxivVersionPdf와 같은 관문·UA·시간 상한·실패 갈래이고
 * **던지지 않는다**. PDF 다시 받기(src/papers/refetch-pdfs.ts)가 첫 쪽에서 판을 못 읽었거나 그 판이 없을 때 쓴다.
 */
export async function fetchArxivLatestPdf(arxivId: string, deps: ArxivVersionDeps = {}): Promise<ArxivVersionPdf> {
  return fetchArxivPdfChecked(arxivPdfUrl(arxivId), deps);
}

/** 관문 → GET(UA·시간 상한) → 갈래 판정. 판 PDF·정본 PDF 받기의 한 벌(위 두 함수). */
async function fetchArxivPdfChecked(url: string, deps: ArxivVersionDeps): Promise<ArxivVersionPdf> {
  const doFetch = deps.fetch ?? fetch;
  await (deps.gate ?? arxivGate)();
  try {
    const res = await doFetch(url, {
      headers: { "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(deps.timeoutMs ?? VERSION_TIMEOUT_MS),
    });
    if (!res.ok) {
      const transient = res.status === 408 || res.status === 429 || res.status >= 500;
      return { ok: false, transient, error: `HTTP ${res.status}` };
    }
    const contentType = res.headers.get("content-type") ?? "";
    if (!contentType.includes("pdf")) return { ok: false, transient: true, error: `PDF가 아닌 응답(${contentType || "content-type 없음"})` };
    return { ok: true, bytes: new Uint8Array(await res.arrayBuffer()) };
  } catch (e) {
    return { ok: false, transient: true, error: e instanceof Error ? e.message : String(e) };
  }
}
