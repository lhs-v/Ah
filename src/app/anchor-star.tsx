/**
 * 앵커 별 점 = 작은 별 — 지도 별과 같은 세 겹 색(light-color `anchorInks` 정본: 코어 · 중간 · 바깥 번짐)을 CSS 한 벌로 그린다.
 * 서재·논문 허브·기관·저자·태스크·앵커·홈 스포트라이트의 원색 평면 점을 갈음한다(11-14 사용자 "지도 별 색으로 맞춰 달라").
 * 훅 없음 — 서버 컴포넌트에서도 그대로 쓴다. 막대·테두리·칩 채움은 점이 아니라 `anchorInks(hue).mid`를 쓴다.
 * 주 앵커 색점(anchor-dist `AnchorDot`)·앵커 화면 점처럼 역할·이름 속성을 따로 다는 자리는 `anchorStarStyle`로 같은 겉모습을 쓴다.
 */
import type { CSSProperties } from "react";
import { anchorInks } from "@/graph/light-color";
import { ANCHOR_STAR_CORE_FRAC, ANCHOR_STAR_MID_FRAC, ANCHOR_STAR_GLOW_MUL, ANCHOR_BAR_EDGE_FRAC, ANCHOR_BAR_GLOW_PX } from "@/graph/fx-scale";

const pct = (f: number) => Math.round(f * 100);

/** 앵커 막대 = 빛줄기 — 두께 방향으로 앵커 색 → 가운데 옅은 코어 줄 → 앵커 색(지도 별 세 겹을 한 줄로).
 *  axis = 막대가 뻗는 방향(가로 막대는 위아래로, 세로 막대·왼쪽 강조선은 좌우로 칠한다). background 값 하나라 층으로 겹쳐 쓸 수 있다. */
export function anchorTube(hue: string, axis: "h" | "v"): string {
  const { core, mid } = anchorInks(hue);
  const e = pct(ANCHOR_BAR_EDGE_FRAC);
  return `linear-gradient(${axis === "h" ? "to bottom" : "to right"}, ${mid} 0 ${e}%, ${core} 50%, ${mid} ${100 - e}% 100%)`;
}

/** 틀 밖으로 번져도 되는 막대(행 막대) — 빛줄기 + hue 번짐. 잘리는 틀 안의 막대는 anchorTube만 쓴다. */
export function anchorBarStyle(hue: string, axis: "h" | "v"): CSSProperties {
  return { background: anchorTube(hue, axis), boxShadow: `0 0 ${ANCHOR_BAR_GLOW_PX}px ${anchorInks(hue).glow}` };
}

/** 왼쪽 강조선을 빛줄기로 — 테두리는 투명하게 두고 같은 자리에 빛줄기 층을 깐다(테두리에는 그라데이션을 칠할 수 없다). */
export function anchorEdgeStyle(hue: string, width: number, base?: string): CSSProperties {
  return {
    borderLeft: `${width}px solid transparent`,
    background: `${anchorTube(hue, "v")} left top / ${width}px 100% no-repeat border-box${base ? `, ${base}` : ""}`,
  };
}

export function anchorStarStyle(hue: string, size: number): CSSProperties {
  const { core, mid, glow } = anchorInks(hue);
  return {
    display: "inline-block", width: size, height: size, borderRadius: 999, flex: "0 0 auto", boxSizing: "border-box",
    // 옅은 코어는 작은 점 하나 · 바로 앵커 색 고리(11-14 "가운데 옅은 것이 더 작아야 구분된다").
    background: `radial-gradient(circle, ${core} 0 ${pct(ANCHOR_STAR_CORE_FRAC)}%, ${mid} ${pct(ANCHOR_STAR_MID_FRAC)}% 100%)`,
    boxShadow: `0 0 ${(size * ANCHOR_STAR_GLOW_MUL).toFixed(1)}px ${glow}`,
  };
}

export function AnchorStar({ hue, size, style }: { hue: string; size: number; style?: CSSProperties }) {
  return <span aria-hidden style={{ ...anchorStarStyle(hue, size), ...style }} />;
}
