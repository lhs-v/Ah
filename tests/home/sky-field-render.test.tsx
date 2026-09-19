/**
 * 배경 별밭 높이(§6.3 "별지도는 높이 절반") — 정적 렌더로 캔버스 style만 핀한다.
 * 별 배치(skyLayout)는 이 파일의 관심이 아니다(tests/graph/sky.test.ts 소유) — 여기서 잡는 것은
 * "compact가 실제로 높이를 절반으로 만드는가" 하나다. 구현이 inset:0(=100vh)으로 되돌아가면
 * 홈은 다시 화면 전체가 별밭이 된다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import SkyField from "@/app/home/sky-field";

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

  it("어느 쪽이든 질감일 뿐 — 클릭을 먹지 않는다", () => {
    for (const html of [renderToStaticMarkup(<SkyField />), renderToStaticMarkup(<SkyField compact />)]) {
      expect(styleOf(html)).toContain("pointer-events:none");
      expect(html).toContain("aria-hidden");
    }
  });
});
