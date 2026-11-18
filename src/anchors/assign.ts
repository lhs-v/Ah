/**
 * 앵커 소속 계산(스펙 §2 · A2·A3·A7·A8·A9) — **순수 함수, DB·네트워크 0**. 호출자는 src/anchors/load.ts(요청당 1회).
 *
 * 왜 저장하지 않고 매번 계산하나(A7 · 가드레일 ①): 앵커를 바꾸는 순간 모든 논문의 소속·색·위치가 통째로 바뀐다.
 * 저장하면 "앵커는 바꿨는데 색은 옛것"인 창이 생기고, 그 창을 메우는 잡이 필요해진다. 96편×6×1024 계산은 ms 단위다.
 * 왜 centered인가(A8 · §1 탐침): 서재 논문끼리 plain cosine이 0.8 이상이라 모든 앵커가 비슷해 보인다. 서재 평균 μ를
 * 빼야 "이 서재 안에서 어느 쪽으로 치우쳤나"가 남는다.
 *
 * ⚠ 중심 공식 트립와이어(R8): 중심 = **가중 평균** `(Σ링크 + 3·def)/(n + 3) − μ`다. normalize가 아니다.
 * §1 탐침 C행이 이 식으로 쟀다. μ는 원 척도의 평균이라 중심도 같은 척도에 있어야 빼기가 뜻을 갖는다.
 * 문턱 0.2와 애매 여유 0.05도 이 식에서 잰 값이다. 식을 바꾸면 tests/anchors/assign.test.ts의 중심 공식 it가 먼저 깨진다.
 *
 * ⚠ 인덱스 계약(R24): PaperAssignment.top·second는 **앵커 인덱스**다. sims 배열의 위치이고 out.anchors의 위치와 같다.
 * 유사도 값이 아니며, 유사도는 sims[top]으로 읽는다. 소비처(별 카드 앵커 맞춤 load.ts fitOf · 앵커 점검 review.ts)는 이 인덱스로 앵커와 열을 찾는다.
 *
 * 규칙:
 * - sims 열은 anchors.position 오름차순이다(R2).
 * - 재료가 0인 앵커는 열 값을 0으로 두고 argmax에서 뺀다(R4).
 * - 논문 벡터가 없는 논문은 입력에 없으므로 byPaper에도 없다(R3). 로더의 paperAnchorOf가 잔여 기본값을 준다.
 * - 차원 일치는 로더의 모델 필터(R12)가 맡는다.
 */
import { cosineSimilarity } from "@/embeddings/model";
import { AMBIGUOUS_MARGIN, ANCHOR_THRESHOLD, DEF_PRIOR_WEIGHT, OVERLAP_WARN, type AnchorKind } from "./vocab";
import { hueForPosition } from "./palette";

export type AnchorInput = { id: string; kind: AnchorKind; entityId: string; name: string; slug: string; position: number;
  linkedPaperIds: readonly string[]; defVector: number[] | null };
/**
 * top·second는 1·2순위 **앵커 인덱스**다. 위치는 sims와 AssignOutput.anchors가 공유한다. 재료 있는 앵커가 없거나 2순위가 없으면 null이다.
 * margin은 sims[top] − sims[second]다. 2순위가 없으면 sims[top](2순위를 0으로 본 값 — 유한이라 JSON에서 null이 되지 않는다, R29),
 * 재료 있는 앵커가 0이면 0이다.
 * 잔여면 anchorId는 null이다. top은 그래도 가장 가까운 앵커를 가리킨다.
 */
export type PaperAssignment = { anchorId: string | null; top: number | null; second: number | null; sims: number[]; margin: number; residual: boolean };
export type AnchorStat = { id: string; name: string; slug: string; kind: AnchorKind; position: number; hue: string; count: number; ambiguous: number; noMaterial: boolean };
export type AssignOutput = { byPaper: Map<string, PaperAssignment>; anchors: AnchorStat[]; overlaps: { a: string; b: string; sim: number }[]; residualIds: string[] };

/** 두 벡터는 이미 μ가 빠져 있다. 계산은 논문 임베딩 코사인 한 벌(model.ts)을 쓴다. 차원이 다르면 비교할 수 없으므로 0을 돌려준다(NaN 방지). */
export function centeredCosine(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;
  return cosineSimilarity(a, b);
}

/** 서재 평균 μ(원 척도). 차원이 다른 벡터는 건너뛴다. 승격 미리보기(preview.ts)가 후보 중심을 같은 μ로 재려고 쓴다. */
export function meanOf(vectors: Iterable<number[]>): number[] {
  let sum: number[] | null = null;
  let n = 0;
  for (const v of vectors) {
    sum ??= new Array<number>(v.length).fill(0);
    if (v.length !== sum.length) continue;
    for (let i = 0; i < v.length; i++) sum[i] += v[i];
    n++;
  }
  return sum ? sum.map((x) => x / n) : [];
}

/** (Σ링크 + DEF_PRIOR_WEIGHT·def) / (n + DEF_PRIOR_WEIGHT·[def 있음]) − μ(R8 가중 평균). 벡터 없는 링크는 건너뛴다. 재료가 0이면 null. */
export function anchorCentroid(a: AnchorInput, vectors: Map<string, number[]>, mean: number[]): number[] | null {
  const links = [...new Set(a.linkedPaperIds)].flatMap((id) => { const v = vectors.get(id); return v ? [v] : []; });
  const def = a.defVector && a.defVector.length > 0 ? a.defVector : null;
  if (links.length === 0 && !def) return null;
  const dim = (links[0] ?? def!).length;
  const acc = new Array<number>(dim).fill(0);
  for (const v of links) for (let i = 0; i < dim; i++) acc[i] += v[i] ?? 0;
  if (def) for (let i = 0; i < dim; i++) acc[i] += DEF_PRIOR_WEIGHT * (def[i] ?? 0);
  const weight = links.length + (def ? DEF_PRIOR_WEIGHT : 0);
  return acc.map((x, i) => x / weight - (mean[i] ?? 0));
}

export function assignAnchors(input: { anchors: AnchorInput[]; paperVectors: Map<string, number[]> }): AssignOutput {
  const ordered = [...input.anchors].sort((x, y) => x.position - y.position || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  const mean = meanOf(input.paperVectors.values());
  const centers = ordered.map((a) => anchorCentroid(a, input.paperVectors, mean));
  const live = centers.flatMap((c, k) => (c ? [k] : []));
  const count = ordered.map(() => 0);
  const ambiguous = ordered.map(() => 0);
  const byPaper = new Map<string, PaperAssignment>();
  const residualIds: string[] = [];

  for (const [paperId, v] of input.paperVectors) {
    const centered = v.map((x, i) => x - (mean[i] ?? 0));
    const sims = centers.map((c) => (c ? centeredCosine(centered, c) : 0));
    let topK = -1;
    let secondK = -1;
    for (const k of live) { // 엄격 > 비교 — 동률이면 앞 position이 이긴다(결정론)
      if (topK < 0 || sims[k] > sims[topK]) { secondK = topK; topK = k; }
      else if (secondK < 0 || sims[k] > sims[secondK]) secondK = k;
    }
    const margin = topK < 0 ? 0 : secondK < 0 ? sims[topK] : sims[topK] - sims[secondK];
    const residual = topK < 0 || sims[topK] < ANCHOR_THRESHOLD;
    if (residual) residualIds.push(paperId);
    else {
      count[topK]++;
      if (margin < AMBIGUOUS_MARGIN) ambiguous[topK]++; // 애매는 소속 논문만 센다(잔여의 작은 margin은 세지 않는다)
    }
    byPaper.set(paperId, {
      anchorId: residual ? null : ordered[topK].id,
      top: topK < 0 ? null : topK,
      second: secondK < 0 ? null : secondK,
      sims, margin, residual,
    });
  }

  const overlaps: AssignOutput["overlaps"] = [];
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    const sim = centeredCosine(centers[live[i]]!, centers[live[j]]!);
    if (sim >= OVERLAP_WARN) overlaps.push({ a: ordered[live[i]].id, b: ordered[live[j]].id, sim });
  }

  const anchors: AnchorStat[] = ordered.map((a, k) => ({
    id: a.id, name: a.name, slug: a.slug, kind: a.kind, position: a.position, hue: hueForPosition(a.position),
    count: count[k], ambiguous: ambiguous[k], noMaterial: centers[k] === null,
  }));
  return { byPaper, anchors, overlaps, residualIds: residualIds.sort() };
}
