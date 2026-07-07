/** arXiv PDF를 다운로드해 바이트로 반환한다. 네트워크 I/O만 담당(스텝에서 주입 가능하도록 분리). */
export async function fetchArxivPdf(arxivId: string): Promise<Uint8Array> {
  // .pdf 확장자를 붙인 정본 URL — 확장자 없는 형태는 arXiv가 리다이렉트하므로 라운드트립이 하나 는다
  const url = `https://arxiv.org/pdf/${arxivId}.pdf`;
  // arXiv는 UA 없는 요청을 간헐적으로 차단 — 식별 가능한 UA를 붙인다
  const res = await fetch(url, { headers: { "user-agent": "paper-wiki/1.0 (personal research tool)" } });
  if (!res.ok) throw new Error(`arXiv PDF 다운로드 실패 ${arxivId}: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}
