/**
 * 관측 배너(스펙 §3.1) — 정적 렌더. 잡는 계약 넷:
 *   ① 지배 숫자는 **하나**고 §2 표의 41px로 선다(타일 넷이 같은 크기라 아무 말도 못 하던
 *      RealtimeEventWorld 대시보드의 반성 — 크기가 곧 "무엇이 중요한가"다).
 *   ② 문장은 3줄을 넘지 않는다(Hick) — 넘겨 주면 컴포넌트가 자른다.
 *   ③ 격자는 26주×7 = 182칸 전부가 셀로 존재한다(빈 날도 칸이다 — 고정 크기여야 달력처럼 읽힌다).
 *   ④ 컴포넌트는 값의 의미를 모른다(H2) — props만 그린다. 지표 교체는 loadBannerData의 일.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ObservationBanner from "@/app/home/observation-banner";
import { FS, GRID_CELL, BANNER_MAX_LINES } from "@/app/home/home-scale";
import { buildArrivalGrid } from "@/app/home/arrival-grid";

const NOW = new Date("2026-09-20T12:00:00");
const grid = buildArrivalGrid([new Date("2026-09-19T01:00:00")], new Set(["2026-09-19"]), NOW);
const big = { value: 7, unit: "편", label: "이번 주 정리 노트" };

describe("ObservationBanner", () => {
  it("지배 숫자는 41px 한 개 — 단위·라벨은 그보다 작다", () => {
    const html = renderToStaticMarkup(<ObservationBanner big={big} lines={["논문 3편"]} grid={grid} />);
    expect(html).toContain(`font-size:${FS[4]}px`);
    expect(html).toContain("7");
    expect(html).toContain("편");
    expect(html).toContain("이번 주 정리 노트");
    // 41px는 화면에 딱 한 번 — 두 번째 큰 숫자가 생기면 "하나만 크다"가 깨진다.
    expect(html.split(`font-size:${FS[4]}px`)).toHaveLength(2);
  });

  it("문장은 3줄까지만 — 더 주면 컴포넌트가 자른다(Hick)", () => {
    const lines = ["a줄", "b줄", "c줄", "d줄", "e줄"];
    const html = renderToStaticMarkup(<ObservationBanner big={big} lines={lines} grid={grid} />);
    expect(html).toContain("a줄");
    expect(html).toContain("c줄");
    expect(html).not.toContain("d줄");
    expect(BANNER_MAX_LINES).toBe(3);
  });

  it("문장이 없으면 빈 줄을 그리지 않는다", () => {
    const html = renderToStaticMarkup(<ObservationBanner big={big} lines={[]} grid={grid} />);
    expect(html).not.toContain("<p></p>");
  });

  it("격자는 182칸 전부가 셀 — 도착 편수가 0인 날도 칸으로 남는다", () => {
    const html = renderToStaticMarkup(<ObservationBanner big={big} lines={[]} grid={grid} />);
    expect(html.match(/data-arrival-cell/g) ?? []).toHaveLength(182);
    expect(html).toContain(`width:${GRID_CELL}px`);
  });

  it("그날 노트가 붙은 칸만 done 표시(격자가 싣는 양은 도착 편수 하나)", () => {
    const html = renderToStaticMarkup(<ObservationBanner big={big} lines={[]} grid={grid} />);
    expect(html.match(/data-done="1"/g) ?? []).toHaveLength(1);
  });

  it("주 수가 줄어든 격자도 그대로 그린다 — 컴포넌트는 창 길이를 모른다", () => {
    const small = buildArrivalGrid([], new Set(), NOW, 2);
    const html = renderToStaticMarkup(<ObservationBanner big={big} lines={[]} grid={small} />);
    expect(html.match(/data-arrival-cell/g) ?? []).toHaveLength(14);
  });
});
