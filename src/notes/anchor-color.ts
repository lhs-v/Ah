// 노트 앵커 섹션색(H-1d) — 정리 섹션(연구 배경·프레임워크 등)마다 결정론적 색을 매핑한다.
// 목적: PDF 원문에 그린 앵커 밑줄과 개요 탭의 앵커 칩이 "같은 섹션 = 같은 색"으로 읽히게 하는 단일 원천.
//
// 설계(스펙 §설계 제약):
//  · 지도 LANE_HUE(view3.ts)처럼 key→색 결정론 매핑 — 상수 테이블 1곳(추측·해시 없음, 안정).
//  · NOTE_SECTIONS 11키를 전부 커버(누락 시 폴백 대신 명시적 색 — 섹션은 고정 집합이라 전수 매핑 가능).
//  · 사용자 하이라이트 4색(HIGHLIGHT_COLOR_CSS: yellow/green/pink/blue)과 겹치지 않게 — 앵커는
//    형광펜과 시각적으로 구별돼야 한다(밑줄 + 다른 hue). 충돌 방지는 anchor-color.test.ts가 assert.
//  · 앵커는 밑줄류(link-layer 코퍼스 마킹 동형) — 여기서 주는 건 "선 색"이지 배경색이 아니다.

import { NOTE_SECTIONS, SUMMARY_KEY, getNoteSummary, type NoteAnchor, type NoteSectionKey, type NoteSections, type AnchorMatch } from "./types";

// 리드 요약(h1-4 A) 앵커색 — 섹션색과 구별되는 금색 계열(리드 블록의 좌측 accent 바와 통일). 11섹션색과
//   hue가 겹치지 않게(머스터드 principles와 달리 더 밝은 금). 칩·(만약 PDF에 그린다면) 밑줄 단일 원천.
const SUMMARY_COLOR = "#d9b64e";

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

/** 섹션 key → 앵커 밑줄색(hex). 리드 요약(_summary)은 금색, 미지 key는 중립 회청 폴백(정상 경로는 전수 매핑). */
export function anchorSectionColor(key: NoteSectionKey | string): string {
  if (key === SUMMARY_KEY) return SUMMARY_COLOR;
  return ANCHOR_SECTION_COLOR[key as NoteSectionKey] ?? "#8a94b8";
}

/** #rrggbb + 알파(0~1) → rgba(). 앵커 밴드 옅은 채움용(밑줄 border는 진하게 유지). */
export function hexWithAlpha(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

// PDF 오버레이가 그릴 앵커 1건 — 섹션 소속·색·매칭등급을 함께 실어 리더로 넘긴다(오버레이 레이어 입력).
// page(null)·match "none"은 원문 무위치라 오버레이 대상이 아니다 → flattenNoteAnchors가 걸러낸다.
export type ReaderAnchor = {
  quote: string;
  page: number; // 1-based(none·null 제외 후라 항상 존재)
  yRatio: number; // 검증기 근사(리더 textmap 재탐색이 정밀 위치 — 이건 폴백/정렬용)
  match: Exclude<AnchorMatch, "none">; // "exact" | "near"
  sectionKey: NoteSectionKey | typeof SUMMARY_KEY;
  color: string; // anchorSectionColor(sectionKey) — 프리컴퓨트해 리더가 색 로직을 몰라도 되게
};

/** NoteSections → PDF에 그릴 수 있는 앵커 목록(평탄화). match "none"·page null은 위치가 없어 제외.
 *  각 앵커에 섹션 key·색을 부착한다(칩과 밑줄이 같은 색을 쓰는 단일 원천). 섹션 순서는 NOTE_SECTIONS. */
export function flattenNoteAnchors(sections: NoteSections): ReaderAnchor[] {
  const out: ReaderAnchor[] = [];
  const push = (key: NoteSectionKey | typeof SUMMARY_KEY, anchors: NoteAnchor[]) => {
    for (const a of anchors) {
      const match = a.match ?? (a.verified ? "exact" : "none");
      if (match === "none" || a.page == null) continue; // 원문 무위치 — 그릴 수 없음
      out.push({
        quote: a.quote,
        page: a.page,
        yRatio: a.yRatio ?? 0,
        match,
        sectionKey: key,
        color: anchorSectionColor(key),
      });
    }
  };
  // 리드 요약(_summary)은 NOTE_SECTIONS 순회 대상이 아니므로 별도 패스(types.ts:48 규약) — note-view와
  //   동일 게이트(getNoteSummary)를 써서, md 빈 구 노트에서 밑줄만 생기고 역점프 목적지가 없는 불일치를 막는다.
  const summary = getNoteSummary(sections);
  if (summary) push(SUMMARY_KEY, summary.anchors);
  for (const { key } of NOTE_SECTIONS) {
    const sec = sections[key];
    if (sec) push(key, sec.anchors);
  }
  return out;
}
