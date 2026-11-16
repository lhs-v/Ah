"use client";
/**
 * `오간 사람` 시안 막대(2026-11-16 — 실제 경로에서 고르는 시안) — 하늘 위에 떠 있는 작은 막대 하나: 무리 기준 `해마다 | 쌍마다`(주소 `moves=`)
 * · `근거`(sources.md 참고 번호를 요소 옆에 보인다 — 주소 `refs=1`). 저장소의 시안 토글 문법(컨트롤 창 `겹침 개선 ·켜짐`·폴드 칩 줄 —
 * 주소 시딩 + 화면 토글, `?spread=0`·`?cam=0`)을 따르되, 사람 보기 카드·시트 위에서도 손이 닿게 하늘 위에 띄운다.
 * 누르는 높이 TOUCH_TARGET(폴드) · 새 색 없음(seg·toggle·PANEL 그대로) · 호버 전용 없음. 정식이 되면 지운다.
 */
import type React from "react";
import { FS_BADGE, GAP, TOUCH_TARGET } from "@/app/home/home-scale";
import { PANEL, seg, toggle } from "./panel-style";
import type { MovesView } from "./moves-lens";

export function MovesProtoBar({ view, onView, style }: {
  view: MovesView; onView: (patch: Partial<MovesView>) => void; style: React.CSSProperties;
}) {
  const sized = (s: React.CSSProperties): React.CSSProperties =>
    ({ ...s, flex: "0 0 auto", minHeight: TOUCH_TARGET, padding: `0 ${GAP.inner}px`, fontSize: FS_BADGE, whiteSpace: "nowrap" });
  return (
    <div
      role="toolbar"
      aria-label="오간 사람 시안"
      style={{
        position: "absolute", zIndex: 6, display: "flex", alignItems: "center", gap: 4, padding: 4, boxSizing: "border-box",
        background: PANEL.background, border: PANEL.border, borderRadius: PANEL.borderRadius, maxWidth: `calc(100% - ${GAP.inner * 2}px)`,
        ...style,
      }}
    >
      <span style={{ fontSize: FS_BADGE, color: "var(--muted)", padding: `0 ${GAP.inner / 2}px` }}>시안</span>
      <button type="button" aria-pressed={view.by === "year"} onClick={() => onView({ by: "year" })} style={sized(seg(view.by === "year"))}>해마다</button>
      <button type="button" aria-pressed={view.by === "pair"} onClick={() => onView({ by: "pair" })} style={sized(seg(view.by === "pair"))}>쌍마다</button>
      <button type="button" aria-pressed={view.refs} onClick={() => onView({ refs: !view.refs })} style={sized(toggle(view.refs))}>근거</button>
    </div>
  );
}
