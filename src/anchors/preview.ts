/**
 * 승격 미리보기(앵커 공간 /anchors) — **순수 함수, DB·네트워크 0**. "이 개념·태스크를 앵커로 올리면?"을 저장 전에 보인다.
 * 계산은 assign.ts 한 벌이다: 현재 앵커 입력(view.inputs) + 후보(position = 끝)로 assignAnchors를 한 번 더 돌린다.
 * 후보를 끝에 세우는 이유: 실제 POST(store.addAnchor)도 끝 자리에 넣는다. 동률은 앞 position이 이기므로(assign 결정론)
 * 끝 자리여야 기존 앵커의 소속이 미리보기에서 흔들리지 않는다.
 *
 * - candidateCount: 후보에 속하게 될 편수. residualBefore → residualAfter: 잔여 편수 변화.
 * - overlaps: 후보 중심과 기존 앵커 중심(재료 있는 것만)의 centered cosine, sim 내림차순. warn = sim ≥ OVERLAP_WARN(A9 — 막지 않는다).
 *   assign의 overlaps는 문턱 이상만 싣기 때문에 여기서 같은 μ·같은 중심 공식(anchorCentroid)으로 전부 잰다.
 * - full: 이미 ANCHOR_MAX개(올리기 불가 — 숫자는 그래도 센다). noMaterial: 후보 재료 0(링크 0 · 정의 없음 — 중심을 못 만든다).
 */
import { anchorCentroid, assignAnchors, centeredCosine, meanOf, type AnchorInput } from "./assign";
import { ANCHOR_MAX, OVERLAP_WARN } from "./vocab";
import type { AnchorsView } from "./load";

export type PromotionOverlap = { withId: string; withName: string; sim: number; warn: boolean };
export type PromotionPreview = {
  candidateCount: number; residualBefore: number; residualAfter: number; overlaps: PromotionOverlap[]; full: boolean; noMaterial: boolean;
};

export function previewPromotion(
  view: Pick<AnchorsView, "inputs" | "residualCount">, candidate: AnchorInput, vectors: Map<string, number[]>,
): PromotionPreview {
  const end = view.inputs.reduce((m, a) => Math.max(m, a.position + 1), 0);
  const cand: AnchorInput = { ...candidate, position: end };
  const out = assignAnchors({ anchors: [...view.inputs, cand], paperVectors: vectors });
  const stat = out.anchors.find((a) => a.id === cand.id);
  const mean = meanOf(vectors.values());
  const center = anchorCentroid(cand, vectors, mean);
  const overlaps: PromotionOverlap[] = center == null ? [] : view.inputs.flatMap((a) => {
    const c = anchorCentroid(a, vectors, mean);
    if (c == null) return [];
    const sim = centeredCosine(center, c);
    return [{ withId: a.id, withName: a.name, sim, warn: sim >= OVERLAP_WARN }];
  }).sort((x, y) => y.sim - x.sim);
  return {
    candidateCount: stat?.count ?? 0,
    residualBefore: view.residualCount,
    residualAfter: out.residualIds.length,
    overlaps,
    full: view.inputs.length >= ANCHOR_MAX,
    noMaterial: center == null,
  };
}
