/**
 * Home 비율 표(2026-09-20 스펙 §2 · 2026-10-02 홈 재설계 §5)의 **값 핀**. 여기서 잡는 것은 "숫자가 무엇인가"가 아니라
 * "숫자들 사이의 관계가 근거대로인가"다 — 컴포넌트가 리터럴을 직접 쓰기 시작하면 표와 화면이
 * 조용히 어긋나므로, 표는 이 모듈 하나고 관계는 여기서 계산으로 확인한다.
 *   황금비(열 폭) · 모듈러 스케일 1.333(글자 5단) · 1:3:4(간격) · Fitts(버튼·드롭존) · 시안 D 치수(스포트라이트·목록·판단 대기).
 */
import { describe, it, expect } from "vitest";
import * as scale from "@/app/home/home-scale";
import {
  GOLDEN, SCALE, FS, GAP, BAND_VH, TRIAGE_INLINE_MAX,
  DROPZONE_MIN_H, BUTTON_H, CONTENT_MAX_W, COL_MIN_W,
  CHIP_MIN_H, TWO_COL_MIN_W, LIST_ROW_H, LIST_TIME_W, RADIUS,
  SPOTLIGHT_H, PROSE_LINE_H, PROSE_LINES, PENDING_ROW_H, PENDING_COUNT_W, CTRL, ALERT_H,
  BAR_W, TAG_RADIUS, DOT_D, ROW_BAR_ALPHA, RAIL_W, INBOX_RAIL_W, PAGE_PAD,
  READ_FRAME_W, READ_MEASURE_W, FS_READ, READ_LINE_H, TABLE_ROW_H,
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

  it("Hick — 인라인 정리 ≤3편", () => {
    expect(TRIAGE_INLINE_MAX).toBe(3);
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

// 2026-10-02 홈 재설계(스포트라이트 모듈) 스펙 §5 — 시안 D의 치수. 값은 스펙 표 그대로, 관계는 Fitts·WCAG·8pt 그리드.
// (목록 행 LIST_ROW_H·시각 칸 LIST_TIME_W는 위 "목록 행" it가 본다 — /spotlight 표와 같이 Task 8이 먼저 넣었다.)
describe("home-scale — 시안 D(2026-10-02 스펙 §5)", () => {
  it("스포트라이트 352(리드 요약 전체 10줄) · 판단 대기 행 40(수 칸 40) · 조작 28 · 경보 40", () => {
    // 352(10-07 2차 — 고정 높이에 리드 요약 전체): 내용 영역 = 높이 − 패딩 GAP.inner×2 양쪽 − 테두리 1×2 = 318.
    //   머리말 17 · 대상 17×1.3×2 · 본문 13×1.5×10 · 메타 줄 28 · 간격 8×3 = 308.2 → 8pt 격자 344는 여유 1.8이라 한 칸 더(352, 여유 ≈ GAP.inner).
    expect(SPOTLIGHT_H).toBe(352);
    expect({ PROSE_LINE_H, PROSE_LINES }).toEqual({ PROSE_LINE_H: 1.5, PROSE_LINES: 10 });
    const content = SPOTLIGHT_H - GAP.inner * 2 * 2 - 2;
    expect(content).toBe(318);
    const need = 17 + FS[1] * 1.3 * 2 + FS[0] * PROSE_LINE_H * PROSE_LINES + CTRL + GAP.inner * 3; // 머리말 · 대상 2줄 · 본문 10줄 · 메타 줄 · 간격 3
    expect(need).toBeCloseTo(308.2, 6);
    expect(need).toBeLessThanOrEqual(content - GAP.inner); // 여유 한 칸(8) 이상
    expect(Math.ceil((need + GAP.inner * 2 * 2 + 2) / 8) * 8 + 8).toBe(SPOTLIGHT_H); // 격자 올림 + 머리말 흔들림 한 칸
    // 인용 블록 카드(17px 5줄 + 서명 줄 한 줄)도 같은 높이 안에 든다 — 한 값만 쓴다
    expect(17 + FS[1] * 1.3 * 2 + FS[1] * 1.3 * 5 + FS[0] * 1.3 + CTRL + GAP.inner * 4).toBeLessThan(content);
    expect(PENDING_ROW_H).toBe(40);
    expect(PENDING_COUNT_W).toBe(40);
    expect(CTRL).toBe(28);
    expect(ALERT_H).toBe(40);
  });

  it("판단 대기 행·경보 줄은 주 버튼과 같은 표적 높이(Fitts) · 조작 버튼은 WCAG 2.5.8의 24px 이상", () => {
    expect(PENDING_ROW_H).toBe(BUTTON_H);
    expect(ALERT_H).toBe(BUTTON_H);
    expect(CTRL).toBeGreaterThanOrEqual(24);
  });

  it("새 배치 치수도 8pt 그리드(4의 배수)", () => {
    for (const v of [SPOTLIGHT_H, LIST_ROW_H, LIST_TIME_W, PENDING_ROW_H, PENDING_COUNT_W, CTRL, ALERT_H]) {
      expect(v % 4).toBe(0);
    }
  });

  it("가는 선과 표 밖 값 — 막대 3 · 태그 모서리 = RADIUS의 절반 · 점 8 · 목록 막대 불투명도 0.6", () => {
    expect(BAR_W).toBe(3);
    expect(TAG_RADIUS).toBe(RADIUS / 2);
    expect(DOT_D).toBe(8);
    expect(ROW_BAR_ALPHA).toBe(0.6);
  });
});

// 2026-10-07 목적 기반 레이아웃 통일 1묶음 — 폭·레일·분기는 홈 표가 앱 공통 정본(스펙 §2 표 "앱 공통" 행). "같은 일 = 같은 값".
describe("home-scale — 앱 공통 레이아웃(2026-10-07 통일 1묶음)", () => {
  it("레일 240(Atlassian LEFT_SIDEBAR) · 인박스 이름은 별칭 · 레일-본문 간격은 1:3:4의 열 간격 32", () => {
    expect(RAIL_W).toBe(240);
    expect(INBOX_RAIL_W).toBe(RAIL_W);
    expect(GAP.column).toBe(32);
    expect(RAIL_W % 8).toBe(0);
  });

  it("인박스 레일 산식(흐름 줄 ≈ 197)은 240에도 성립하고, 본문은 레일+간격을 빼고도 640 이상 남는다(1120 − 272 = 848)", () => {
    const row = BAR_W + GAP.inner * 2 + 13 * 10 + GAP.inner + PENDING_COUNT_W; // 막대 · 여백 · "수집 복구·메타 확인" · 간격 · 수 칸
    expect(row).toBe(197);
    expect(row).toBeLessThan(RAIL_W);
    expect(CONTENT_MAX_W - (RAIL_W + GAP.column)).toBe(848);
    expect(CONTENT_MAX_W - (RAIL_W + GAP.column)).toBeGreaterThanOrEqual(640);
  });

  it("페이지 여백 16은 8pt 두 칸(옛 '1rem'과 같은 값) · 분기는 960 하나(TWO_COL_MIN_W — 레일·2열·리더가 같이 쓴다)", () => {
    expect(PAGE_PAD).toBe(16);
    expect(PAGE_PAD).toBe(GAP.inner * 2);
    expect(TWO_COL_MIN_W).toBe(960);
    expect(TWO_COL_MIN_W).toBeGreaterThan(RAIL_W + GAP.column + 640); // 분기 바로 위에서도 본문 640 이상
  });
});

// 2026-10-07 목적 기반 레이아웃 통일 2묶음 — 깊이 읽기 화면(엔티티 상세 5면·/review·노트 열)의 틀·글 열·본문 글자(스펙 §2 표 "깊이 읽기" 행).
describe("home-scale — 깊이 읽기(2026-10-07 통일 2묶음)", () => {
  it("틀 864는 8pt(Atlassian fixed-narrow) · 글 열 640은 틀 안에 들고 틀보다 좁다", () => {
    expect(READ_FRAME_W).toBe(864);
    expect(READ_FRAME_W % 8).toBe(0);
    expect(READ_MEASURE_W).toBe(640);
    expect(READ_MEASURE_W % 8).toBe(0);
    expect(READ_MEASURE_W).toBeLessThan(READ_FRAME_W);
    expect(READ_FRAME_W).toBeLessThan(CONTENT_MAX_W); // 읽기 틀은 훑어 고르기 틀보다 좁다
    // 레일이 있는 화면의 본문(1120 − 272 = 848)도 글 열 640을 품는다(1묶음 산식과 이어진다)
    expect(CONTENT_MAX_W - (RAIL_W + GAP.column)).toBeGreaterThanOrEqual(READ_MEASURE_W);
  });

  it("본문 15는 FS 5단 밖의 유일한 예외 — 스케일이 아니라 글 열에서 도출: 640/15 ≈ 42.7자(WCAG 1.4.8 CJK 40 근접, 45 이하) · 영문 환산 ≤ 90", () => {
    expect(FS_READ).toBe(15);
    expect((FS as readonly number[]).includes(FS_READ)).toBe(false); // 5단의 값이 아니다
    expect(FS_READ).toBeGreaterThan(FS[0]);
    expect(FS_READ).toBeLessThan(FS[1]); // 13과 17 사이 — 표 밖 크기를 하나만 더 둔다
    const cjkChars = READ_MEASURE_W / FS_READ;
    expect(cjkChars).toBeCloseTo(42.67, 1);
    expect(cjkChars).toBeGreaterThanOrEqual(40);
    expect(cjkChars).toBeLessThanOrEqual(45);
    // 영문 환산(한글 1자 ≈ 영문 ~1.9자 — 42.7 × 1.92 ≈ 82) — WCAG 80 상한 근접, Butterick 45~90 안
    const latinChars = cjkChars * 1.92;
    expect(latinChars).toBeGreaterThanOrEqual(45);
    expect(latinChars).toBeLessThanOrEqual(90);
  });

  it("행간 1.7 — WCAG 1.4.8의 1.5 이상, 홈 prose 1.5보다 넉넉(장문)", () => {
    expect(READ_LINE_H).toBe(1.7);
    expect(READ_LINE_H).toBeGreaterThanOrEqual(1.5);
    expect(READ_LINE_H).toBeGreaterThan(PROSE_LINE_H);
  });
});

// 2026-10-07 목적 기반 레이아웃 통일 3묶음 — 견주기(표) 화면(/spotlight·/status/jobs·/recommend(옛 /gaps))의 행 높이(스펙 §2 표 "견주기(표)" 행).
describe("home-scale — 견주기(표)(2026-10-07 통일 3묶음)", () => {
  it("표 행 32는 8pt 네 칸(Carbon UI shell 링크 행) · 본문 13 한 줄(13 × 1.4 ≈ 18)이 여유를 두고 든다 · 행 안 조작은 칩 표적 높이와 같다", () => {
    expect(TABLE_ROW_H).toBe(32);
    expect(TABLE_ROW_H % 8).toBe(0);
    expect(FS[0] * 1.4).toBeLessThan(TABLE_ROW_H - GAP.inner); // 한 줄 + 위아래 여유 한 칸
    expect(TABLE_ROW_H).toBe(CHIP_MIN_H); // 체크박스·[지금 실행]이 행 높이 안에서 Fitts 하한을 지킨다
  });

  it("한 줄 32 · 두 줄 48 — LIST_ROW_H(홈 목록·/spotlight 카드 행)는 표 행보다 한 줄(GAP.inner 두 칸)만큼 높다", () => {
    expect(TABLE_ROW_H).toBeLessThan(LIST_ROW_H);
    expect(LIST_ROW_H - TABLE_ROW_H).toBe(GAP.inner * 2);
    expect(FS[0] * 1.4 * 2).toBeLessThan(LIST_ROW_H); // 두 줄은 48에 든다(목록 행 it와 같은 식)
    expect(FS[0] * 1.4 * 2).toBeGreaterThan(TABLE_ROW_H); // 두 줄은 32에 안 든다 — 두 줄 행은 48을 써야 한다
  });
});

describe("은퇴 상수(2026-10-02 — 배너·도착 격자·오늘의 관측 피드가 홈에서 내려갔다 · 카드 진행 막대도 사용자 판단으로 뺐다)", () => {
  it("FEED_MAX(→ src/spotlight/select DECK_MAX)·BANNER_MAX_LINES·GRID_*·PROGRESS_*가 표에 없다", () => {
    for (const k of [
      "FEED_MAX", "BANNER_MAX_LINES", "GRID_WEEKS", "GRID_CELL", "GRID_CELL_GAP", "GRID_CELL_RADIUS", "PROGRESS_H", "PROGRESS_ALPHA",
    ]) {
      expect({ k, present: k in scale }).toEqual({ k, present: false });
    }
  });
});
