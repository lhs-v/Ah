/**
 * 지도 컨트롤 창·버튼 스타일 한 벌(감사 A78) — 논문 지도(graph3-client) 컨트롤 창과 엔티티 지도 범례 창이 따로
 * 들고 있던 다크 토큰·btn 리터럴을 여기로 옮겼다. **새 색 없음**: 값은 두 사본에 있던 리터럴 그대로다.
 *
 * 순수 모듈 — `import type`만(클라 컴포넌트에서 안전, react 런타임 미의존).
 */
import type { CSSProperties } from "react";
// 글자 크기는 home-scale 표의 단(순수 상수 모듈 — 런타임 의존 없음).
import { FS, FS_BADGE } from "@/app/home/home-scale";

/** 창 글자색(다크 패널 위 본문). */
export const PANEL_INK = "#cbd2ea";
/** 세그먼트 활성 배경(모드 세그먼트·출처 선택·Area 칩·통계). */
export const SEG_ON_BG = "#1e2a52";
/** 켬/끔 토글 활성 배경(리플레이·내 흔적·엔티티 지도 레이어). */
export const TOGGLE_ON_BG = "#123a38";

/**
 * 좌상단 컨트롤 창 컨테이너. maxHeight·overflowY·boxSizing은 엔티티 지도 창에서 먼저 고친 잘림 방지(낮은 뷰포트에서
 * 창 하단이 캔버스 밖으로 잘리던 것) — 이제 논문 지도 창도 같은 값을 쓴다.
 */
export const PANEL: CSSProperties = {
  position: "absolute", zIndex: 2, top: 8, left: 8,
  background: "rgba(12,16,32,0.92)", color: PANEL_INK, padding: 10, borderRadius: 8,
  fontSize: FS[0], lineHeight: 1.8, width: 260, maxWidth: "calc(100vw - 32px)", border: "1px solid #1e2540",
  maxHeight: "calc(100% - 16px)", overflowY: "auto", boxSizing: "border-box",
};

/** 창 안 기본 버튼(터치 타깃 32px). */
export const BTN: CSSProperties = {
  background: "var(--surface)", color: PANEL_INK, border: "1px solid var(--border)", borderRadius: 6,
  padding: "6px 10px", fontSize: FS[0], cursor: "pointer", minHeight: 32,
};

/** 소형 버튼(통계 패널). */
export const BTN_SM: CSSProperties = {
  background: "var(--surface)", color: PANEL_INK, border: "1px solid var(--border)", borderRadius: 6,
  padding: "4px 8px", fontSize: FS_BADGE, cursor: "pointer",
};

/** 그룹 구분선 — 그룹 사이 1px var(--border). */
export const GROUP_DIVIDER: CSSProperties = { borderTop: "1px solid var(--border)", margin: "8px 0" };

/** 세그먼트 버튼(활성 = SEG_ON_BG · 청록 테두리·글자). */
export function seg(on: boolean): CSSProperties {
  return {
    ...BTN, flex: 1, padding: "6px 4px", fontSize: FS_BADGE,
    background: on ? SEG_ON_BG : BTN.background,
    border: `1px solid ${on ? "var(--accent-teal)" : "var(--border)"}`,
    color: on ? "var(--accent-teal)" : BTN.color,
  };
}

/** 켬/끔 토글 버튼(활성 = onBg · 청록 테두리·글자). 통계 버튼은 onBg = SEG_ON_BG로 부른다. */
export function toggle(on: boolean, onBg: string = TOGGLE_ON_BG): CSSProperties {
  return {
    ...BTN, flex: 1,
    background: on ? onBg : BTN.background,
    border: `1px solid ${on ? "var(--accent-teal)" : "var(--border)"}`,
    color: on ? "var(--accent-teal)" : BTN.color,
  };
}
