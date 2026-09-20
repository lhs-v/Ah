/**
 * 업로드 독의 한 입력(스펙 §3.2·§4) — 사람이 붙여넣는 여러 모양을 **하나의 정규화 arXiv ID**로 접는다.
 *
 * 받는 모양: `2312.11805` · `2312.11805v2` · `arXiv:2312.11805` · `arxiv.org/abs/…`(스킴 생략 허용) ·
 *           `https://arxiv.org/pdf/….pdf`. 버전 접미(`v2`)는 떼어 **판본 없는 ID**로 만든다 —
 *           논문 한 편의 동일성 키가 arxiv_id이고(papers.arxiv_id 멱등), 판본은 수집이 정한다.
 *
 * 관대하면 안 되는 이유: 여기를 통과한 문자열은 그대로 external 논문 행이 된다. arXiv에 없는 ID로
 * 만든 행은 fetch_pdf가 실패해 "복구" 단계에 영원히 서 있는 유령이 된다. 그래서 호스트(arxiv.org)와
 * 경로(abs|pdf)와 자릿수(`\d{4}\.\d{4,5}`)를 모두 확인하고, 하나라도 어긋나면 null이다.
 * DOI·출판사 PDF 일반화는 이월(스펙 §5).
 *
 * 순수 함수 — 클라이언트(업로드 독)와 서버(POST /api/papers/arxiv)가 **같은 규칙**을 쓴다.
 */

/** 2007년 이후 arXiv 식별자 — YYMM.NNNN(N). 구식(`hep-th/9901001`)은 이번 범위 밖. */
const ID_RE = /^(\d{4}\.\d{4,5})(v\d+)?$/;

export function parseArxivInput(text: string): string | null {
  const raw = text.trim();
  if (raw === "") return null;

  // ① 맨 ID(또는 arXiv: 접두)
  const bare = raw.replace(/^arxiv:/i, "").trim();
  const direct = ID_RE.exec(bare);
  if (direct) return direct[1];

  // ② 링크 — 스킴이 없으면 붙여서 URL로 읽는다("arxiv.org/abs/…" 붙여넣기가 흔하다).
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host !== "arxiv.org" && host !== "export.arxiv.org") return null;

  const seg = url.pathname.replace(/^\/+/, "").split("/");
  if (seg.length !== 2 || (seg[0] !== "abs" && seg[0] !== "pdf")) return null;
  const last = seg[1].replace(/\.pdf$/i, "");
  const fromPath = ID_RE.exec(last);
  return fromPath ? fromPath[1] : null;
}

/**
 * 여러 개를 한 칸에(브리프 §5) — 줄바꿈·공백·쉼표로 끊고 **같은 규칙**(parseArxivInput)으로 접는다.
 *
 * 왜 같은 규칙인가: 한 개짜리 칸과 여러 개짜리 칸이 서로 다른 것을 받으면 사람은 어느 모양이
 * 통하는지 매번 시험해야 한다. 여기는 끊기만 하고 판정은 한 벌에 맡긴다 — 못 읽는 조각은 조용히
 * 버린다(칸 하나에 "2312.11805, 2401.00001"과 빈 줄이 섞이는 것이 정상 입력이다).
 *
 * 중복 제거: 같은 ID를 두 번 적어도 한 번만 보낸다(판본 접미가 달라도 parseArxivInput이 같은
 * ID로 접으므로 `2312.11805`와 `2312.11805v2`는 한 편이다). **순서는 사람이 적은 순서**다.
 */
export function parseArxivList(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const piece of text.split(/[\s,]+/)) {
    if (piece === "") continue;
    const id = parseArxivInput(piece);
    if (id === null || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}
