/**
 * 앵커 색 팔레트와 잔여 표시 라벨(스펙 §2 "색" · A3) — **순수 상수, import 0개**("use client" 범례·지도가 읽는다).
 *
 * 새 색 발명 금지: 값은 구 src/classify/my-areas.ts `HUE`(= src/graph/view3.ts `LANE_HUE`) 6색을 **순서째 그대로**
 * 옮긴 것이다(lm·vision·generative·rl-agents·multimodal·foundations). 앵커는 슬러그가 아니라 `anchors.position`으로
 * 색을 받는다. 순서를 바꾸면 색이 따라 바뀐다(스펙 §3 범례 ▲▼). 잔여(어느 앵커에도 미달)는 구 misc 회색이다.
 *
 * 잔여 라벨이 여기 있는 이유(R15·R23): 잔여는 군집이 아니라 상태 하나다(A3). 그래도 도넛·칩·궤적·저자 절·/tasks처럼
 * "이름 칸"이나 "그룹 키"가 있는 자리는 글자 하나까지 같아야 한다. 다르면 구 MISC_AREA가 G-1에서 막았던 "버킷 둘"이
 * 다시 생긴다. 그래서 표시 어휘(palette)에 한 벌만 두고, T6 노드 칸·T7 범례·T8 소비처가 모두 이것을 읽는다.
 *   key  — 집계·필터 키. 소속 논문은 이 자리에 anchorId가 들어간다(R17: slug 키를 쓰면 같은 slug의 개념·태스크
 *          앵커가 한 그룹으로 합쳐진다). 잔여는 고정 키 "residual"이다. Record 키·URL 필터 값(?lane=·?area=)으로도 쓰인다.
 *   slug — slug 칸이 필요한 표시 자리의 값. 잔여에는 엔티티 페이지가 없으므로 링크를 만들지 않는다.
 */
export const ANCHOR_HUES: readonly string[] = ["#6f9dff", "#5ecb8a", "#f2994a", "#b07cff", "#e07aa8", "#8a9bb5"];

export const RESIDUAL_HUE = "#6b7280";

/** position → 색. 범위 밖(저장소 버그로 position이 벌어진 경우 포함)은 잔여 회색 — 색을 지어내지 않는다. */
export function hueForPosition(i: number): string {
  return Number.isInteger(i) && i >= 0 && i < ANCHOR_HUES.length ? ANCHOR_HUES[i] : RESIDUAL_HUE;
}

/** 잔여(문턱 미달·벡터 없음)의 표시 라벨 단일 원천. */
export const RESIDUAL_ANCHOR = { key: "residual", slug: "residual", name: "잔여", hue: RESIDUAL_HUE } as const;

/** 소비처가 논문 하나에 붙이는 표시 라벨. key = anchorId | RESIDUAL_ANCHOR.key. */
export type AnchorLabel = { key: string; anchorId: string | null; slug: string; name: string; hue: string };

/**
 * PaperAnchor(src/anchors/load.ts)나 그 부분 형상 → 표시 라벨. 구조 타입으로 받아서 load.ts(서버·DB)를 import하지
 * 않는다(클라 번들 규율 · 이 파일 import 0). residual 표지가 이기고, id·slug·이름 중 하나라도 비면 잔여로 접는다.
 */
export function anchorLabelOf(a: { anchorId: string | null; slug: string | null; name: string | null; hue: string; residual: boolean }): AnchorLabel {
  if (a.residual || a.anchorId == null || a.slug == null || a.name == null) {
    return { key: RESIDUAL_ANCHOR.key, anchorId: null, slug: RESIDUAL_ANCHOR.slug, name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue };
  }
  return { key: a.anchorId, anchorId: a.anchorId, slug: a.slug, name: a.name, hue: a.hue };
}
