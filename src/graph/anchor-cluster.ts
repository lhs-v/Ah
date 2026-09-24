/**
 * 군집 모드의 앵커 극점 조립(앵커 묶음 §3) — /api/graph/cluster가 부른다(서버). 재료 있는 앵커가 ≥1이면
 * anchorPoleLayout(T2) 좌표를 지도 좌표계로 늘리고 극점 라벨 재료(이름·색)를 붙인다. 아니면 null — 호출자는 현행
 * PCA(clusterLayout).
 *
 * 배치 입력은 로더 뷰의 `assign`(AssignOutput)을 **그대로** 넘긴다(판정 R9 — 뷰에서 다시 조립하지 않는다. top·second는
 * 앵커 인덱스라 sims에서 되만들면 계약이 갈린다, R24).
 * 스케일 = CLUSTER_R_MAX / RESIDUAL_RADIUS: 잔여 띠가 PCA 배치 외곽과 같은 반지름에 오게 해서 두 배치가 같은 화면 크기를
 * 쓴다(모드 전이 lerp·줌 문법 무변). 두 상수의 비라 새 숫자는 없다.
 * 폴백 둘(M13): 앵커 0 · 앵커가 있어도 전부 noMaterial(anchorPoleLayout이 빈 Map) — 둘 다 null. 빈 pos를 보내면 클라가
 * PCA 대신 "좌표 없음"을 받아 모든 노드가 계보 폴백 좌표로 주저앉는다.
 * DB·네트워크 0. `AnchorsView`는 type import라 이 모듈은 순수하다.
 */
import type { AnchorsView } from "@/anchors/load";
import { anchorPoleLayout, type XY } from "@/anchors/layout";
import { RESIDUAL_RADIUS } from "@/anchors/vocab";
import { CLUSTER_R_MAX } from "./singularity";

export type ClusterPole = { id: string; name: string; hue: string; x: number; y: number };

export function anchorClusterPayload(view: AnchorsView): { pos: Map<string, XY>; poles: ClusterPole[] } | null {
  if (view.anchors.length === 0) return null;
  // AnchorStat[]는 position 오름차순(R2) — 극점 순서 = 색 순서.
  const { poles, papers } = anchorPoleLayout(view.assign, view.anchors.map((a) => a.id));
  if (papers.size === 0) return null;
  const k = CLUSTER_R_MAX / RESIDUAL_RADIUS;
  const pos = new Map<string, XY>();
  for (const [id, p] of papers) pos.set(id, { x: p.x * k, y: p.y * k });
  const out: ClusterPole[] = [];
  for (const a of view.anchors) {
    const p = poles.get(a.id);
    if (p) out.push({ id: a.id, name: a.name, hue: a.hue, x: p.x * k, y: p.y * k });
  }
  return { pos, poles: out };
}
