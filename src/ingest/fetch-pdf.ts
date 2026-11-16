import { arxivGate } from "./arxiv-api";

/** arXiv는 UA 없는 요청을 간헐적으로 차단 — 식별 가능한 UA를 붙인다(정본 PDF·판 PDF·S2 openAccessPdf 공용). */
const USER_AGENT = "paper-wiki/1.0 (personal research tool)";

/** arXiv PDF를 다운로드해 바이트로 반환한다. 네트워크 I/O만 담당(스텝에서 주입 가능하도록 분리). */
export async function fetchArxivPdf(arxivId: string): Promise<Uint8Array> {
  // .pdf 확장자를 붙인 정본 URL — 확장자 없는 형태는 arXiv가 리다이렉트하므로 라운드트립이 하나 는다
  const url = `https://arxiv.org/pdf/${arxivId}.pdf`;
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
  const doFetch = deps.fetch ?? fetch;
  await (deps.gate ?? arxivGate)();
  const url = `https://arxiv.org/pdf/${arxivId}v${version}.pdf`;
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
