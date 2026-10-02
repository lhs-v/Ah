/**
 * Home 비율 표(2026-09-20 스펙 §2)의 **값 핀**. 여기서 잡는 것은 "숫자가 무엇인가"가 아니라
 * "숫자들 사이의 관계가 근거대로인가"다 — 컴포넌트가 리터럴을 직접 쓰기 시작하면 표와 화면이
 * 조용히 어긋나므로, 표는 이 모듈 하나고 관계는 여기서 계산으로 확인한다.
 *   황금비(열 폭) · 모듈러 스케일 1.333(글자 5단) · 1:3:4(간격) · Fitts(버튼·드롭존) · Miller(피드 5).
 */
import { describe, it, expect } from "vitest";
import {
  GOLDEN, SCALE, FS, GAP, BAND_VH, FEED_MAX, TRIAGE_INLINE_MAX,
  DROPZONE_MIN_H, BUTTON_H, CONTENT_MAX_W, COL_MIN_W, GRID_WEEKS, GRID_CELL, GRID_CELL_GAP,
  CHIP_MIN_H, TWO_COL_MIN_W, BANNER_MAX_LINES, LIST_ROW_H, LIST_TIME_W,
} from "@/app/home/home-scale";

describe("home-scale — §2 비율 표", () => {
  it("황금비 1.618 · 모듈러 스케일 1.333", () => {
    expect(GOLDEN).toBe(1.618);
    expect(SCALE).toBe(1.333);
  });

  it("글자 5단은 13에서 1.333배씩 올라간 반올림값(13→17→23→31→41)", () => {
    expect(FS).toEqual([13, 17, 23, 31, 41]);
    for (let i = 1; i < FS.length; i++) {
      // 반올림 오차 ±0.6 안 — 스케일을 1.25나 1.5로 바꾸면 여기서 빨개진다.
      expect(Math.abs(FS[i] - FS[i - 1] * SCALE)).toBeLessThan(0.6);
    }
  });

  it("지배 숫자는 본문의 2.5~5배(하나만 크다가 성립하는 구간)", () => {
    const ratio = FS[4] / FS[0];
    expect(ratio).toBeGreaterThanOrEqual(2.5);
    expect(ratio).toBeLessThan(5);
  });

  it("간격은 1:3:4(요소 8 · 블록 24 · 열 32)", () => {
    expect(GAP).toEqual({ inner: 8, block: 24, column: 32 });
    expect(GAP.block / GAP.inner).toBe(3);
    expect(GAP.column / GAP.inner).toBe(4);
  });

  it("별지도 띠는 1/3 높이(구 compact 50vh의 후퇴)", () => {
    expect(BAND_VH).toBe(33);
    expect(Math.abs(BAND_VH - 100 / 3)).toBeLessThan(1);
  });

  it("Hick·Miller — 피드 ≤5장 · 인라인 정리 ≤3편 · 배너 문장 ≤3줄", () => {
    expect(FEED_MAX).toBe(5);
    expect(FEED_MAX).toBeLessThanOrEqual(7);
    expect(TRIAGE_INLINE_MAX).toBe(3);
    expect(BANNER_MAX_LINES).toBe(3);
  });

  it("Fitts — 드롭존 120px · 주 버튼 40px · 칩 클릭 영역 32px", () => {
    expect(DROPZONE_MIN_H).toBe(120);
    expect(BUTTON_H).toBe(40);
    expect(BUTTON_H).toBeGreaterThanOrEqual(40);
    expect(CHIP_MIN_H).toBe(32);
  });

  it("본문 폭·열 최소폭·2단 분기(8pt 그리드)", () => {
    expect(CONTENT_MAX_W).toBe(1120);
    expect(COL_MIN_W).toBe(300);
    expect(TWO_COL_MIN_W).toBe(960);
  });

  it("활동 격자 26주 × 7 = 182셀, 셀 10px + 간격 2px = 82px 높이", () => {
    expect(GRID_WEEKS).toBe(26);
    expect(GRID_WEEKS * 7).toBe(182);
    expect(GRID_CELL).toBe(10);
    expect(GRID_CELL_GAP).toBe(2);
    expect(GRID_CELL * 7 + GRID_CELL_GAP * 6).toBe(82);
  });

  it("모든 치수는 8pt 그리드(4의 배수)", () => {
    for (const v of [GAP.inner, GAP.block, GAP.column, DROPZONE_MIN_H, BUTTON_H, CHIP_MIN_H, CONTENT_MAX_W, TWO_COL_MIN_W]) {
      expect(v % 4).toBe(0);
    }
  });

  it("목록 행(스포트라이트 스펙 §5 요소 11) — 48px 두 줄 · 시각 칸 56 고정(정렬 = 훑기)", () => {
    expect(LIST_ROW_H).toBe(48);
    expect(LIST_TIME_W).toBe(56);
    // 두 줄이 본문 13px 행간으로 들어가고(13 × 1.4 × 2 ≈ 36 < 48) 8pt 그리드 위에 선다.
    expect(FS[0] * 1.4 * 2).toBeLessThan(LIST_ROW_H);
    expect(LIST_ROW_H % 4).toBe(0);
    expect(LIST_TIME_W % 4).toBe(0);
  });
});
