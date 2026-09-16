/**
 * 저자 형상의 로컬 증거(스펙 §4.3) — **결정론 겹침**: 서재 논문(s2Id/arxivId) ∩ 스냅샷(topCited ∪ recent).
 * 벤치마크의 spellings 채널(각주 URL·참고문헌)은 저자에 재사용하지 않는다(스펙 §10 체크리스트 실측 —
 * "저자 재사용 가능 유일 조각" 예측은 빗나갔다). DB·LLM을 모른다 — 입력은 키 목록과 스냅샷뿐.
 * 소비 2곳: 프롬프트(k/N·"오해소 의심" 굵게) · apply 사전 확인 (iii)(truncated=false 또는 k≠0).
 */
import type { AuthorProfileSnapshot } from "@/db/schema";

export type OverlapResult = {
  k: number;
  n: number;
  /** 스냅샷 부재·절단(응답 길이 == limit)·서재 0편 — 0/N을 "오해소 의심"으로 읽으면 안 되는 경우. */
  undecidable: boolean;
};

/** arXiv id 정규화 — 버전 접미(v2) 제거·소문자. S2 externalIds.ArXiv는 버전 없이 오고 papers.arxivId는 섞여 있다. */
function arxivKey(id: string | null): string | null {
  const s = id?.trim().toLowerCase().replace(/v\d+$/, "");
  return s ? `arxiv:${s}` : null;
}
function s2Key(id: string | null): string | null {
  const s = id?.trim();
  return s ? `s2:${s}` : null;
}

export function computeOverlap(
  libraryKeys: readonly { s2Id: string | null; arxivId: string | null }[],
  snapshot: AuthorProfileSnapshot | null,
): OverlapResult {
  const n = libraryKeys.length;
  if (snapshot == null || n === 0) return { k: 0, n, undecidable: true };
  const snapKeys = new Set<string>();
  for (const p of [...snapshot.topCited, ...snapshot.recent]) {
    const a = s2Key(p.s2Id); if (a) snapKeys.add(a);
    const b = arxivKey(p.arxivId); if (b) snapKeys.add(b);
  }
  let k = 0;
  for (const l of libraryKeys) {
    const a = s2Key(l.s2Id), b = arxivKey(l.arxivId);
    if ((a && snapKeys.has(a)) || (b && snapKeys.has(b))) k++;
  }
  return { k, n, undecidable: snapshot.truncated };
}
