// 노트 앵커 섹션색(H-1d) — 정리 섹션(연구 배경·프레임워크 등)마다 결정론적 색을 매핑한다.
// 목적: PDF 원문에 그린 앵커 밑줄과 개요 탭의 앵커 칩이 "같은 섹션 = 같은 색"으로 읽히게 하는 단일 원천.
//
// 설계(스펙 §설계 제약):
//  · 구 지도 레인 색 표(view3.ts, 09-25 제거)처럼 key→색 결정론 매핑 — 상수 테이블 1곳(추측·해시 없음, 안정).
//  · NOTE_SECTIONS 11키를 전부 커버(누락 시 폴백 대신 명시적 색 — 섹션은 고정 집합이라 전수 매핑 가능).
//  · 사용자 하이라이트 4색(HIGHLIGHT_COLOR_CSS: yellow/green/pink/blue)과 겹치지 않게 — 앵커는
//    형광펜과 시각적으로 구별돼야 한다(밑줄 + 다른 hue). 충돌 방지는 anchor-color.test.ts가 assert.
//  · 앵커는 밑줄류(link-layer 코퍼스 마킹 동형) — 여기서 주는 건 "선 색"이지 배경색이 아니다.

import { NOTE_SECTIONS, SUMMARY_KEY, getNoteSummary, type NoteAnchor, type NoteSectionKey, type NoteSections, type AnchorMatch } from "./types";

// 색 배정표(C-1②, 07-25): 손으로 적은 이전 팔레트가 "hue 겹치지 않게" 의도에 못 미쳐 ΔE2000 실측
//   4.6~5.0(밑줄 알파 0.24로 흰 배경 합성 후 식별 불가)인 3쌍이 나왔다(_summary↔principles·
//   background↔use_cases·framework↔flow). 아래는 hue를 12등분(≈30°, 원 위 균등 재배치)해 다시 뽑은
//   좌표다 — anchor-color.test.ts의 "hue 최소 22° 간격" 계약이 이 표를 검증한다.
//   채도 48%·명도 60%로 통일(기존 톤 범위 S25~65·L51~71 안 — 급변 없음). 앱 토큰(--link #5b8cff[실측,
//   globals.css:21 — 계획서의 #6f9dff는 my-areas.ts 코드시드 값과의 혼동]·--accent-gold #ffd166·
//   --warn-soft #b89968)·하이라이트 4색(yellow/green/pink/blue)과 hue 15°+ 벌림을
//   목표했으나, forbidden zone(토큰 15° 버퍼) 총합 143.7°가 12점×22° 최소 간격 요구와 기하학적으로
//   양립 불가(허용 호 216.3°의 최대 수용량은 11점 — 증명: 호별 capacity=⌊width/22⌋+1의 합이 11).
//   불가피하게 problems 1건만 하이라이트 green(hue 117.1°)과 10.25°(<15°) — 다른 11색은 모두 15°+ 확보.
//   hue 오름차순: summary 18.98° → background 66.73° → prior_limits 97.35° → problems 127.35°(예외) →
//   framework 150.61° → principles 173.88° → components 196.53° → flow 238.78° → experiments 262.65° →
//   comparison 288.37° → use_cases 311.63° → limitations 354.49°.
const SUMMARY_COLOR = "#ca8768"; // 앰버오렌지(hue≈19°) — 리드 accent 바에도 쓰여 눈에 띄는 hue로 배정

// 섹션→앵커 밑줄색(hue 12등분 표는 위 주석 참조). 다크 배경(#0b0e1a)·흰 PDF 페이지 오버레이 둘 다에서
// 판독되도록 중간 채도(48%)·중간 명도(60%)로 통일.
export const ANCHOR_SECTION_COLOR: Record<NoteSectionKey, string> = {
  background: "#bfca68", // 옐로그린(hue≈67°) — 연구 배경·동기
  prior_limits: "#8dca68", // 그린(hue≈97°) — 기존 접근법 한계
  problems: "#68ca74", // 스프링그린(hue≈127°, 하이라이트 green과 10° — 유일한 15° 미달 예외) — 핵심 문제
  framework: "#68ca9a", // 청록그린(hue≈151°) — 프레임워크
  principles: "#68cac0", // 틸(hue≈174°) — 핵심 원리
  components: "#68afca", // 스카이블루(hue≈197°) — 주요 구성요소
  flow: "#686aca", // 인디고블루(hue≈239°) — 전체 프로세스 흐름
  experiments: "#8d68ca", // 바이올렛(hue≈263°) — 실험 결과·성능·비용
  comparison: "#b768ca", // 퍼플(hue≈288°) — 기존 방법 비교·ablation
  use_cases: "#ca68b7", // 마젠타(hue≈312°) — 실제 use case
  limitations: "#ca6871", // 로즈레드(hue≈354°) — 한계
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
