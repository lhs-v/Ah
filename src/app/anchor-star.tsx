/**
 * 앵커 별 점 = 작은 별 — 지도 별과 같은 세 겹 색(light-color `anchorInks` 정본: 코어 · 중간 · 바깥 번짐)을 CSS 한 벌로 그린다.
 * 서재·논문 허브·기관·저자·태스크·앵커·홈 스포트라이트의 원색 평면 점을 갈음한다(11-14 사용자 "지도 별 색으로 맞춰 달라").
 * 훅 없음 — 서버 컴포넌트에서도 그대로 쓴다. 막대·테두리·칩 채움은 점이 아니라 `anchorInks(hue).mid`를 쓴다.
 * 주 앵커 색점(anchor-dist `AnchorDot`)·앵커 화면 점처럼 역할·이름 속성을 따로 다는 자리는 `anchorStarStyle`로 같은 겉모습을 쓴다.
 */
import type { CSSProperties } from "react";
import { anchorInks } from "@/graph/light-color";
import { ANCHOR_STAR_CORE_FRAC, ANCHOR_STAR_GLOW_MUL } from "@/graph/fx-scale";

export function anchorStarStyle(hue: string, size: number): CSSProperties {
  const { core, mid, glow } = anchorInks(hue);
  return {
    display: "inline-block", width: size, height: size, borderRadius: 999, flex: "0 0 auto", boxSizing: "border-box",
    background: `radial-gradient(circle, ${core} 0 ${Math.round(ANCHOR_STAR_CORE_FRAC * 100)}%, ${mid} 100%)`,
    boxShadow: `0 0 ${(size * ANCHOR_STAR_GLOW_MUL).toFixed(1)}px ${glow}`,
  };
}

export function AnchorStar({ hue, size, style }: { hue: string; size: number; style?: CSSProperties }) {
  return <span aria-hidden style={{ ...anchorStarStyle(hue, size), ...style }} />;
}
