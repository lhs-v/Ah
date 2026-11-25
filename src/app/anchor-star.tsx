/**
 * 앵커 별 점 = 작은 별 — 지도 별과 같은 세 겹 색(light-color `anchorInks` 정본: 코어 · 중간 · 바깥 번짐)을 CSS 한 벌로 그린다.
 * 서재·논문 허브·기관·저자·태스크·앵커·홈 스포트라이트의 원색 평면 점을 갈음한다(11-14 사용자 "지도 별 색으로 맞춰 달라").
 * 훅 없음 — 서버 컴포넌트에서도 그대로 쓴다. 막대·테두리·칩 채움은 점이 아니라 `anchorInks(hue).mid`를 쓴다.
 * 주 앵커 색점(anchor-dist `AnchorDot`)·앵커 화면 점처럼 역할·이름 속성을 따로 다는 자리는 `anchorStarStyle`로 같은 겉모습을 쓴다.
 */
import type { CSSProperties } from "react";
import { anchorInks, parseHex } from "@/graph/light-color";
import { RESIDUAL_HUE } from "@/anchors/palette";
import {
  ANCHOR_STAR_CORE_FRAC, ANCHOR_STAR_MID_FRAC, ANCHOR_STAR_GLOW_MUL, ANCHOR_BAR_GLOW_PX, ANCHOR_BAR_GLOW_ALPHA, ANCHOR_RESIDUAL_RING_PX,
  ANCHOR_BIBLIO_ALPHA,
} from "@/graph/fx-scale";

const pct = (f: number) => Math.round(f * 100);
const glowOf = (hue: string) => {
  const rgb = parseHex(anchorInks(hue).glow);
  return rgb ? `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${ANCHOR_BAR_GLOW_ALPHA})` : hue;
};
/** 잔여(어느 앵커에도 들지 않음)는 빛이 없다 — 빈 고리 점 · 번지지 않는 막대(11-14, 6번째 앵커 회청색과 모양으로 가른다). */
export const isResidualHue = (hue: string) => hue === RESIDUAL_HUE;
/** 이어 붙은 막대의 번짐 층에 칠할 색 — 잔여 조각은 번지지 않게 비운다. */
export const anchorGlowInk = (hue: string) => (isResidualHue(hue) ? "transparent" : hue);

/** 앵커 막대 = 별처럼 번지는 빛 — 몸은 또렷한 중간 색, 둘레만 앵커 색으로 옅게 번진다(끝이 또렷해 길이 읽기에 지장 없다).
 *  홀로 선 막대·행 막대·활성 칩이 쓴다. 여러 앵커가 이어 붙은 분포 막대는 번짐 없이 `anchorInks(hue).mid`만(이웃 번짐이 섞인다). */
export function anchorBarStyle(hue: string): CSSProperties {
  if (isResidualHue(hue)) return { background: anchorInks(hue).mid }; // 잔여는 번지지 않는다
  return { background: anchorInks(hue).mid, boxShadow: `0 0 ${ANCHOR_BAR_GLOW_PX}px ${glowOf(hue)}` };
}

/** 여러 앵커가 이어 붙은 막대(분포 띠·기관 궤적)의 번짐 층 — 같은 조각을 앵커 색(hue)으로 깔고 통째로 흐린다. 몸(중간 색 조각)은
 *  그 위에 또렷하게 얹는다. 조각마다 그림자를 주면 이웃 조각 위로 번져 경계가 섞인다 — 층을 아래에 두면 몸 안은 또렷하고 둘레만 번진다.
 *  blur = 그림자 blur의 절반(CSS blur는 표준편차, box-shadow blur는 그 두 배) · 알파 같은 값. */
export function anchorGlowLayer(radius: number): CSSProperties {
  return {
    position: "absolute", inset: 0, display: "flex", borderRadius: radius, overflow: "hidden", pointerEvents: "none",
    filter: `blur(${ANCHOR_BAR_GLOW_PX / 2}px)`, opacity: ANCHOR_BAR_GLOW_ALPHA,
  };
}

/** 왼쪽 강조선 — 선은 중간 색, 바깥(왼쪽)으로만 옅게 번진다(음수 퍼짐 그림자 — 상자 전체가 번지지 않게). base = 바탕색. */
export function anchorEdgeStyle(hue: string, width: number, base?: string): CSSProperties {
  const g = ANCHOR_BAR_GLOW_PX;
  return {
    borderLeft: `${width}px solid ${anchorInks(hue).mid}`,
    ...(isResidualHue(hue) ? {} : { boxShadow: `-${g / 2}px 0 ${g * 1.5}px -${g / 2}px ${glowOf(hue)}` }), // 잔여는 번지지 않는다
    ...(base ? { background: base } : {}),
  };
}

/** hollow = 서지만 있는 별(2026-11-25 — 본문 PDF가 없는 논문): 지도와 같은 **속이 빈 옅은 별** — 앵커 색 빈 고리 + 알파 ANCHOR_BIBLIO_ALPHA(번지지 않는다).
 *  잔여는 원래 빈 고리라 hollow면 거기에 옅음만 더한다. */
export function anchorStarStyle(hue: string, size: number, hollow = false): CSSProperties {
  const { core, mid, glow } = anchorInks(hue);
  if (isResidualHue(hue) || hollow) {
    return {
      display: "inline-block", width: size, height: size, borderRadius: 999, flex: "0 0 auto", boxSizing: "border-box",
      background: "transparent", border: `${ANCHOR_RESIDUAL_RING_PX}px solid ${mid}`, ...(hollow ? { opacity: ANCHOR_BIBLIO_ALPHA } : {}),
    };
  }
  return {
    display: "inline-block", width: size, height: size, borderRadius: 999, flex: "0 0 auto", boxSizing: "border-box",
    // 옅은 코어는 작은 점 하나 · 바로 앵커 색 고리(11-14 "가운데 옅은 것이 더 작아야 구분된다").
    background: `radial-gradient(circle, ${core} 0 ${pct(ANCHOR_STAR_CORE_FRAC)}%, ${mid} ${pct(ANCHOR_STAR_MID_FRAC)}% 100%)`,
    boxShadow: `0 0 ${(size * ANCHOR_STAR_GLOW_MUL).toFixed(1)}px ${glow}`,
  };
}

export function AnchorStar({ hue, size, style, hollow = false }: { hue: string; size: number; style?: CSSProperties; hollow?: boolean }) {
  return <span aria-hidden style={{ ...anchorStarStyle(hue, size, hollow), ...style }} />;
}
