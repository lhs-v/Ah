import { arxivGate } from "./arxiv-api";

/** arXiv는 UA 없는 요청을 간헐적으로 차단 — 식별 가능한 UA를 붙인다(정본 PDF·판 PDF·S2 openAccessPdf 공용). */
const USER_AGENT = "paper-wiki/1.0 (personal research tool)";

/**
 * arXiv PDF 주소 한 벌 — 판(version)이 있으면 그 판(`<id>v<n>.pdf`), 없으면 판 없는 정본(그때의 최신 판, `<id>.pdf`). 호스트는 arxiv.org 고정.
 * .pdf 확장자를 붙인 꼴이다 — 확장자 없는 주소는 arXiv가 리다이렉트하므로 왕복이 하나 는다.
 */
export function arxivPdfUrl(arxivId: string, version: number | null = null): string {
  return `https://arxiv.org/pdf/${arxivId}${version == null ? "" : `v${version}`}.pdf`;
}

/** arXiv PDF를 다운로드해 바이트로 반환한다. 네트워크 I/O만 담당(스텝에서 주입 가능하도록 분리). */
export async function fetchArxivPdf(arxivId: string): Promise<Uint8Array> {
  const url = arxivPdfUrl(arxivId);
  const res = await fetch(url, { headers: { "user-agent": USER_AGENT } });
  if (!res.ok) throw new Error(`arXiv PDF 다운로드 실패 ${arxivId}: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** S2 openAccessPdfUrl 등 임의 URL에서 PDF를 다운로드한다(비-arXiv 수집 §3.2).
 * 4xx/5xx는 `pdf url ${status}` 로 throw, content-type에 "pdf" 미포함 시 "not a pdf" 로 throw. */
export async function fetchPdfFromUrl(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { headers: { "user-agent": USER_AGENT } });
  if (!res.ok) throw new Error(`pdf url ${res.status}`);
  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("pdf")) throw new Error("not a pdf");
  return new Uint8Array(await res.arrayBuffer());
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
