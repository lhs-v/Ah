// 앵커 결정론 검증(H-1 §4-2) — 모델 없음. "본문에 없으면 없다"를 코드로 강제:
// 생성된 quote가 원문에 실존해야 verified. 실패 앵커는 버리지 않고 false로 남긴다
// (세상의 밑줄 국소화 5.9% 교훈 — 못 찾은 것도 정보다). 공백·개행 정규화만 허용, 퍼지 매칭 금지
// (Elicit 결측 날조 교훈 — 관대한 매칭은 날조를 통과시킨다).
import type { NoteAnchor } from "./types";

export function normalizeForMatch(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

export function verifyAnchors(
  anchors: NoteAnchor[],
  pages: string[] | null,
  fullText: string | null,
): NoteAnchor[] {
  const normPages = pages?.map(normalizeForMatch) ?? null;
  const normFull = fullText != null ? normalizeForMatch(fullText) : null;
  return anchors.map((a) => {
    const q = normalizeForMatch(a.quote);
    if (q.length < 8) return { ...a, page: null, verified: false, yRatio: undefined }; // 너무 짧은 인용은 우연 일치 위험 — 미배치 처리
    if (normPages) {
      for (let idx = 0; idx < normPages.length; idx++) {
        const at = normPages[idx].indexOf(q);
        if (at >= 0) {
          // yRatio(H-1b): 페이지 내 문자 오프셋 비율 — 리더 점프의 대략 위치(정밀 렌더 높이 아님, 상/중/하 근사).
          const yRatio = normPages[idx].length > 0 ? at / normPages[idx].length : 0;
          return { ...a, page: idx + 1, verified: true, yRatio };
        }
      }
    }
    if (normFull?.includes(q)) return { ...a, page: null, verified: true, yRatio: undefined };
    return { ...a, page: null, verified: false, yRatio: undefined };
  });
}
