/** arXiv PDF를 다운로드해 바이트로 반환한다. 네트워크 I/O만 담당(스텝에서 주입 가능하도록 분리). */
export async function fetchArxivPdf(arxivId: string): Promise<Uint8Array> {
  // .pdf 확장자를 붙인 정본 URL — 확장자 없는 형태는 arXiv가 리다이렉트하므로 라운드트립이 하나 는다
  const url = `https://arxiv.org/pdf/${arxivId}.pdf`;
  // arXiv는 UA 없는 요청을 간헐적으로 차단 — 식별 가능한 UA를 붙인다
  const res = await fetch(url, { headers: { "user-agent": "paper-wiki/1.0 (personal research tool)" } });
  if (!res.ok) throw new Error(`arXiv PDF 다운로드 실패 ${arxivId}: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** S2 openAccessPdfUrl 등 임의 URL에서 PDF를 다운로드한다(비-arXiv 수집 §3.2).
 * 4xx/5xx는 `pdf url ${status}` 로 throw, content-type에 "pdf" 미포함 시 "not a pdf" 로 throw. */
export async function fetchPdfFromUrl(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { headers: { "user-agent": "paper-wiki/1.0 (personal research tool)" } });
  if (!res.ok) throw new Error(`pdf url ${res.status}`);
  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("pdf")) throw new Error("not a pdf");
  return new Uint8Array(await res.arrayBuffer());
}
