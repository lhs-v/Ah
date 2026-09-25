/**
 * 서재(/library)의 앵커 칩·행 라벨·빈 상태 — 앵커 묶음 §3 "서재 칩 = 앵커". 페이지에서 떼어 낸 이유는 테스트다
 * (서버 컴포넌트는 db 싱글턴을 물어 PGlite로 못 돌린다 — 로더 결과(view)만 받는 조립이면 돈다).
 * 칩 키 = anchorId(R17 — 개념·태스크 앵커가 같은 slug여도 갈라진다), 잔여 = RESIDUAL_ANCHOR.key. URL ?anchor= 값도 이 키다(감사 B5 A101 — 구 ?lane=)
 * (파라미터 이름 lane은 E-3 이래 유지). 행 색·라벨도 같은 labelOf 한 벌 — 칩과 행이 갈라지지 않게.
 * 서버 전용(load.ts 값 import) — "use client" 필터 바와는 AreaChip **타입**만 공유한다.
 */
import { paperAnchorOf, type AnchorsView } from "@/anchors/load";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import type { AreaChip } from "./library-filters";

/** 앵커 0 · 논문 ≥1일 때 필터 바 아래 한 줄(스펙 §3 빈 상태). */
export const LIBRARY_NO_ANCHOR_HINT = "앵커가 아직 없어 모든 논문이 잔여입니다 — 지도 범례의 제안이나 개념·태스크 페이지에서 앵커를 올리세요.";

export type LibraryAnchors = { chips: AreaChip[]; labelOf: (paperId: string) => AreaChip; emptyHint: string | null };

const RESIDUAL_CHIP: AreaChip = { key: RESIDUAL_ANCHOR.key, name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue };

export function libraryAnchors(view: AnchorsView, paperIds: readonly string[]): LibraryAnchors {
  const byId = new Map(view.anchors.map((a) => [a.id, { key: a.id, name: a.name, hue: a.hue }] as const));
  const labelOf = (paperId: string): AreaChip => {
    const id = paperAnchorOf(view, paperId).anchorId;
    return (id != null ? byId.get(id) : undefined) ?? RESIDUAL_CHIP;
  };
  const present = new Set(paperIds.map((id) => labelOf(id).key));
  const chips = [...byId.values(), RESIDUAL_CHIP].filter((c) => present.has(c.key));
  return { chips, labelOf, emptyHint: view.anchors.length === 0 && paperIds.length > 0 ? LIBRARY_NO_ANCHOR_HINT : null };
}
