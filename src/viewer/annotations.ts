// 하이라이트 2.0 순수 로직 — 선택→rects 산출·히트테스트.
// 참조 구현 C:\Claude\Pdfreader\js\features\annotate.js(selectionInfo의 rects 산출·
// 페이지 클릭 히트테스트)의 로직 시멘틱을 TS로 포팅. 외부 의존은 textmap(Task 2 완료)만.
//
// 참조 구현과 의도적으로 다른 지점:
//  1) 좌표계: 참조 구현은 rects를 scale=1 CSS px로 저장하고 paintPage에서 페이지 폭·높이로
//     나눠 %로 배치했다(App.pages[].viewport1.width/height). 여기선 저장 시점에 이미 % 비율
//     (0~1)로 정규화한다 — 오버레이는 % 배치라 줌 무관, DB에도 배율 독립 좌표를 남긴다.
//     rectsForRange의 CSS px 값을 pageW/pageH로 나눈다(참조 paintPage 산식의 저장 이관).
//  2) rects 산출 위임: 참조는 range.getClientRects()+mergeLineRects로 브라우저 rect를 병합했다.
//     여기선 textmap.rectsForRange가 아이템별 비율 크롭·줄 병합을 이미 수행한다(오프셋 기반 —
//     DOM Range 무관, 테스트 가능). 소비자(annotation-layer)가 selection→오프셋 매핑을 한 뒤
//     이 함수에 넘긴다.
//  3) 히트테스트 좌표: 참조는 클릭 px를 scale로 나눠 CSS px로 비교했다. 오버레이가 %인 신 모델은
//     클릭 지점도 % (xPct/yPct 0~1)로 받아 % rect와 비교한다. pad(경계 관용)는 % 단위 인자로
//     노출(참조 구현 pad=2px를 소비자가 페이지 크기로 환산해 넘긴다). "뒤에 그린 것 우선"은
//     참조 구현이 z-순(나중 append가 위)이므로 배열을 뒤에서부터 훑어 마지막 일치를 준다.

import type { TextMap } from "@/viewer/textmap";

/** 저장·복원 단위. rects는 페이지 폭/높이 대비 % 비율(0~1) — 줌 무관. anchorText는 선택 원문
 *  일부(선택 오프셋 재매핑·검증용, 참조 구현 a.text 동형). */
export type HighlightRects = {
  page: number;
  rects: { x: number; y: number; w: number; h: number }[];
  anchorText: string;
};

/** [start, end) 문자 범위의 사각형들을 페이지 폭·높이 대비 % 비율(0~1)로 낸다.
 *  textmap.rectsForRange(CSS px)에 위임 후 정규화. 폭/높이가 0 이하면 나눗셈 방어로 빈 배열
 *  (참조 구현 selectionInfo의 rects 필터 + paintPage 정규화의 결합·이관). */
export function selectionToRects(
  tm: TextMap,
  start: number,
  end: number,
  pageW: number,
  pageH: number,
): HighlightRects["rects"] {
  if (pageW <= 0 || pageH <= 0) return [];
  const px = tm.rectsForRange(start, end);
  const out: HighlightRects["rects"] = [];
  for (const r of px) {
    // 참조 구현 selectionInfo의 잡음 필터(w>1,h>2 CSS px)를 % 환산 전에 적용.
    if (r.w <= 1 || r.h <= 2) continue;
    out.push({ x: r.x / pageW, y: r.y / pageH, w: r.w / pageW, h: r.h / pageH });
  }
  return out;
}

/** 페이지 내 % 좌표(xPct/yPct 0~1)가 어느 하이라이트의 rect 안인지 — 뒤에 그린 것(배열 뒤) 우선.
 *  일치 없으면 null. pad는 경계 관용 여유(% 단위, 참조 구현 pad=2px를 소비자가 환산해 전달).
 *  참조 구현 document 클릭 핸들러의 annots.find(...rects.some...) 동형이되, z-순 우선을 위해
 *  뒤에서부터 탐색한다(참조는 append 순서가 곧 z-순 — 나중 것이 위). */
export function hitTest(
  annots: { id: string; page: number; rects: { x: number; y: number; w: number; h: number }[] }[],
  page: number,
  xPct: number,
  yPct: number,
  pad = 0,
): string | null {
  for (let i = annots.length - 1; i >= 0; i--) {
    const a = annots[i];
    if (a.page !== page) continue;
    const hit = a.rects.some(
      (r) =>
        xPct >= r.x - pad &&
        xPct <= r.x + r.w + pad &&
        yPct >= r.y - pad &&
        yPct <= r.y + r.h + pad,
    );
    if (hit) return a.id;
  }
  return null;
}
