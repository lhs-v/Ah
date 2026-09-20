/**
 * 배경 별밭 높이(§6.3 "별지도는 높이 절반") — 정적 렌더로 캔버스 style만 핀한다.
 * 별 배치(skyLayout)는 이 파일의 관심이 아니다(tests/graph/sky.test.ts 소유) — 여기서 잡는 것은
 * "compact가 실제로 높이를 절반으로 만드는가" 하나다. 구현이 inset:0(=100vh)으로 되돌아가면
 * 홈은 다시 화면 전체가 별밭이 된다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import SkyField from "@/app/home/sky-field";
import { BAND_VH } from "@/app/home/home-scale";

const styleOf = (html: string) => /<canvas[^>]*style="([^"]*)"/.exec(html)?.[1] ?? "";

describe("SkyField — compact 높이", () => {
  it("기본은 뷰포트 전체 높이(100vh)", () => {
    const style = styleOf(renderToStaticMarkup(<SkyField />));
    expect(style).toContain("height:100vh");
  });

  it("compact면 절반(50vh) — 상단 고정은 유지", () => {
    const style = styleOf(renderToStaticMarkup(<SkyField compact />));
    expect(style).toContain("height:50vh");
    expect(style).toContain("position:fixed");
    expect(style).toContain("top:0");
  });

  // Home 비율 설계 H5: 홈의 첫 고정점은 관측 배너지 별밭이 아니다 — 별지도는 1/3 띠로 더 물러난다.
  // compact(50vh)를 지우지 않는 이유는 다른 화면이 그 높이를 쓸 수 있어서고, 그래서 두 값이
  // 같은 표(home-scale BAND_VH)의 다른 칸임을 여기서 함께 핀한다.
  it("band면 1/3(33vh) — compact보다 더 물러난다", () => {
    const style = styleOf(renderToStaticMarkup(<SkyField band />));
    expect(style).toContain(`height:${BAND_VH}vh`);
    expect(style).toContain("position:fixed");
  });

  it("band와 compact를 함께 주면 band가 이긴다(더 물러난 쪽)", () => {
    expect(styleOf(renderToStaticMarkup(<SkyField band compact />))).toContain(`height:${BAND_VH}vh`);
  });

  it("어느 쪽이든 질감일 뿐 — 클릭을 먹지 않는다", () => {
    for (const html of [renderToStaticMarkup(<SkyField />), renderToStaticMarkup(<SkyField compact />)]) {
      expect(styleOf(html)).toContain("pointer-events:none");
      expect(html).toContain("aria-hidden");
    }
  });
});
