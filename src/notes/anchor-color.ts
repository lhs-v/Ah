// 노트 앵커 섹션색(H-1d) — 정리 섹션(연구 배경·프레임워크 등)마다 결정론적 색을 매핑한다.
// 목적: PDF 원문에 그린 앵커 밑줄과 개요 탭의 앵커 칩이 "같은 섹션 = 같은 색"으로 읽히게 하는 단일 원천.
//
// 설계(스펙 §설계 제약):
//  · 지도 LANE_HUE(view3.ts)처럼 key→색 결정론 매핑 — 상수 테이블 1곳(추측·해시 없음, 안정).
//  · NOTE_SECTIONS 11키를 전부 커버(누락 시 폴백 대신 명시적 색 — 섹션은 고정 집합이라 전수 매핑 가능).
//  · 사용자 하이라이트 4색(HIGHLIGHT_COLOR_CSS: yellow/green/pink/blue)과 겹치지 않게 — 앵커는
//    형광펜과 시각적으로 구별돼야 한다(밑줄 + 다른 hue). 충돌 방지는 anchor-color.test.ts가 assert.
//  · 앵커는 밑줄류(link-layer 코퍼스 마킹 동형) — 여기서 주는 건 "선 색"이지 배경색이 아니다.

import type { NoteSectionKey } from "./types";

// 섹션→앵커 밑줄색. 11섹션에 걸쳐 hue를 고르게 분산(categorical 식별성) + 다크 배경(#0b0e1a·흰 PDF
// 페이지 위 오버레이 둘 다에서 판독되도록 중간 채도·중간 명도). 사용자 하이라이트 4색과 hue가 다르게
// 배치했다(노랑/연두/분홍/하늘 → 앵커는 청록·보라·주황·자홍·청록끼 등으로 회피). 밝은 원색은 형광펜과
// 혼동되므로 살짝 낮춘 채도를 쓴다(밑줄이라 얇게 보여 채도가 낮아도 색 구별은 유지).
export const ANCHOR_SECTION_COLOR: Record<NoteSectionKey, string> = {
  background: "#5eb0d6", // 시안블루 — 연구 배경·동기
  prior_limits: "#c98fd6", // 라일락 — 기존 접근법 한계
  problems: "#e08a6b", // 테라코타 — 핵심 문제
  framework: "#4fbfa8", // 청록그린 — 프레임워크
  principles: "#d6a94f", // 머스터드 — 핵심 원리
  components: "#8a9be0", // 인디고 — 주요 구성요소
  flow: "#5ec6a0", // 민트 — 전체 프로세스 흐름
  experiments: "#d67f9e", // 로즈 — 실험 결과·성능·비용
  comparison: "#a0b34f", // 올리브 — 기존 방법 비교·ablation
  use_cases: "#7fb3d6", // 스틸블루 — 실제 use case
  limitations: "#b98a8a", // 더스티로즈 — 한계
};

/** 섹션 key → 앵커 밑줄색(hex). 미지 key는 중립 회청(--hold 계열)으로 폴백(런타임 방어 — 정상 경로는 전수 매핑). */
export function anchorSectionColor(key: NoteSectionKey | string): string {
  return ANCHOR_SECTION_COLOR[key as NoteSectionKey] ?? "#8a94b8";
}
