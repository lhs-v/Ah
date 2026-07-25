// 앵커 결정론 검증(H-1 §4-2·H-1c 3단계) — 모델 없음. 학술 인용은 원문을 그대로 안 옮기므로
// 표현 변형이 정상이다: 완전일치=exact, 표현만 바뀐 근사=near(주의), 무매칭=none(미배치=할루시네이션 후보).
// near는 결정론 n-gram 유사도(퍼지 매칭이되 임계 이상만 — Elicit 결측 날조 교훈: 관대함이 날조를 통과시키지
// 않게 임계를 높게). LLM 유사도 판단은 쓰지 않는다(§0 결정론 우선).
import type { NoteAnchor, AnchorMatch } from "./types";
// D-1: 정규화 단일 원천화 — 자체 normalizeForMatch(공백만)를 삭제하고 공용 모듈 것을 쓴다.
// 기존 import 경로(@/notes/verify-anchors에서 normalizeForMatch를 가져가는 소비처·테스트)와의
// 호환을 위해 재수출한다.
import { normalizeForMatch } from "@/citations/text-normalize";
export { normalizeForMatch };

const NEAR_MIN_LEN = 20; // near 판정은 이 길이 이상 인용에만(짧으면 n-gram 겹침이 우연으로 높아짐)
const NEAR_THRESHOLD = 0.6; // 3-gram Dice 계수 임계 — 표현 변형은 통과, 무관 문장은 탈락

/** 문자 3-gram 집합의 Dice 계수(0~1) — 순서 완화·표현 변형에 관대하되 무관 텍스트엔 낮다. */
function triGramDice(a: string, b: string): number {
  const grams = (s: string): Set<string> => {
    const g = new Set<string>();
    for (let i = 0; i < s.length - 2; i++) g.add(s.slice(i, i + 3));
    return g;
  };
  const ga = grams(a);
  const gb = grams(b);
  if (ga.size === 0 || gb.size === 0) return 0;
  let inter = 0;
  for (const g of ga) if (gb.has(g)) inter++;
  return (2 * inter) / (ga.size + gb.size);
}

/** 페이지 안에서 quote와 가장 유사한 같은 길이 창의 Dice·시작 오프셋. 슬라이딩(스텝=길이/4로 비용 절감). */
function bestWindow(page: string, q: string): { dice: number; at: number } {
  if (page.length < q.length) return { dice: triGramDice(page, q), at: 0 };
  const step = Math.max(1, Math.floor(q.length / 4));
  let best = { dice: 0, at: 0 };
  for (let i = 0; i + q.length <= page.length; i += step) {
    const d = triGramDice(page.slice(i, i + q.length), q);
    if (d > best.dice) best = { dice: d, at: i };
  }
  return best;
}

function decide(a: NoteAnchor, page: number | null, at: number, pageLen: number, match: AnchorMatch, score?: number): NoteAnchor {
  const yRatio = match !== "none" && page != null && pageLen > 0 ? at / pageLen : undefined;
  // score(H-1e): near만 유사도 보존(exact=완전일치라 1 자명, none=무매칭이라 무의미).
  return { ...a, page: match === "none" ? null : page, verified: match !== "none", match, yRatio, score: match === "near" ? score : undefined };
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
    if (q.length === 0) return decide(a, null, 0, 0, "none"); // 빈 인용은 매칭 대상 없음
    // 1단계: exact(완전일치, 공백 정규화) — 페이지 우선(위치·yRatio 확보).
    //   H-1e: 짧은 인용도 exact(정확 문자열 포함)는 시도한다 — 원문에 그대로 있는 짧은 인용("MLA","4e-4")을
    //   길이만으로 미배치 오낙인하던 버그 수정. 우연 일치 위험은 퍼지(near)에만 해당하므로 exact는 길이 무관.
    if (normPages) {
      for (let idx = 0; idx < normPages.length; idx++) {
        const at = normPages[idx].indexOf(q);
        if (at >= 0) return decide(a, idx + 1, at, normPages[idx].length, "exact");
      }
    }
    if (normFull?.includes(q)) return decide(a, null, 0, 0, "exact");
    // 2단계: near(표현 변형 — 결정론 n-gram). 짧은 인용은 near 제외(우연 높음 — 이 가드가 near 전용).
    if (q.length >= NEAR_MIN_LEN && normPages) {
      let best = { dice: 0, at: 0, page: 0, len: 0 };
      for (let idx = 0; idx < normPages.length; idx++) {
        const w = bestWindow(normPages[idx], q);
        if (w.dice > best.dice) best = { dice: w.dice, at: w.at, page: idx + 1, len: normPages[idx].length };
      }
      if (best.dice >= NEAR_THRESHOLD) return decide(a, best.page, best.at, best.len, "near", best.dice);
    }
    // 3단계: none(미배치 — 무매칭, 할루시네이션 후보).
    return decide(a, null, 0, 0, "none");
  });
}
