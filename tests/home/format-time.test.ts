import { describe, expect, it } from "vitest";
import { fmtAbs, fmtDate, fmtRecent, fmtSpan, fmtWhen, fmtYmd, RECENT_REL_MS } from "@/app/format-time";

// 경과 길이(브리프 B1 — 30초 맥박은 분 해상도의 fmtWhen이면 늘 "방금"이라 초까지 말한다).
describe("fmtSpan — 경과 길이", () => {
  it("1분 미만은 초 · 그 위는 fmtWhen과 같은 문턱(분·시간·일)", () => {
    expect(fmtSpan(0)).toBe("0초");
    expect(fmtSpan(12_000)).toBe("12초");
    expect(fmtSpan(59_000)).toBe("59초");
    expect(fmtSpan(4 * 60_000)).toBe("4분");
    expect(fmtSpan(2 * 3_600_000)).toBe("2시간");
    expect(fmtSpan(3 * 86_400_000)).toBe("3일");
  });
  it("1분 이상은 fmtWhen의 낱말에서 ' 전'만 뗀 것과 같다(두 표기가 갈라질 수 없다)", () => {
    const now = Date.parse("2026-10-02T12:00:00Z");
    for (const ms of [60_000, 89_000, 3_599_000, 3_600_000, 86_399_000, 86_400_000 * 9]) {
      expect(`${fmtSpan(ms)} 전`).toBe(fmtWhen(new Date(now - ms), now));
    }
  });
  it("음수(시계 어긋남)는 0초", () => {
    expect(fmtSpan(-5_000)).toBe("0초");
  });
});

// 날짜 표기 한 벌(감사 A72) — UTC ISO를 자르던 6곳(toISOString().slice)이 로컬 표기로 합쳐졌다.
describe("fmtYmd — 로컬 연-월-일", () => {
  it("로컬 구성요소로 만든 시각을 그대로 YYYY-MM-DD로(0 패딩)", () => {
    expect(fmtYmd(new Date(2026, 0, 2, 3, 4))).toBe("2026-01-02");
    expect(fmtYmd(new Date(2026, 8, 25, 23, 59))).toBe("2026-09-25");
  });
  it("fmtAbs·fmtDate와 같은 달·날을 쓴다(표기가 갈라질 수 없다)", () => {
    const d = new Date(2026, 8, 5, 1, 30);
    expect(fmtYmd(d).slice(5)).toBe(fmtDate(d));
    expect(fmtAbs(d).startsWith(fmtYmd(d).slice(5))).toBe(true);
  });
  it("로컬 자정 직후(KST 새벽 행 상황)도 그 로컬 날짜다 — UTC 자르기는 전날을 냈다", () => {
    const d = new Date(2026, 8, 25, 0, 30); // 로컬 09-25 00:30
    expect(fmtYmd(d)).toBe("2026-09-25");
  });
});

// 감사 B6(이월 3) — 선택 인자 tz(IANA). 테스트 기계의 로컬 시간대와 무관하게 KST 경계를 단언한다.
describe("tz 인자 — Asia/Seoul", () => {
  const d = new Date("2026-09-24T18:30:00Z"); // KST 09-25 03:30
  it("UTC 2026-09-24T18:30Z → 2026-09-25(옛 UTC 자르기면 09-24)", () => {
    expect(fmtYmd(d, "Asia/Seoul")).toBe("2026-09-25");
    expect(d.toISOString().slice(0, 10)).toBe("2026-09-24"); // 대조: UTC 자르기
  });
  it("fmtAbs·fmtDate도 같은 부품 — 시·분 0 패딩, 자정 = 00(24 아님)", () => {
    expect(fmtAbs(d, "Asia/Seoul")).toBe("09-25 03:30");
    expect(fmtDate(d, "Asia/Seoul")).toBe("09-25");
    expect(fmtAbs(new Date("2026-12-31T15:05:00Z"), "Asia/Seoul")).toBe("01-01 00:05");
    expect(fmtYmd(new Date("2026-12-31T15:05:00Z"), "Asia/Seoul")).toBe("2027-01-01");
  });
  it("tz 없으면 현행 로컬 그대로", () => {
    const local = new Date(2026, 8, 25, 0, 30);
    expect(fmtYmd(local)).toBe("2026-09-25");
    expect(fmtAbs(local)).toBe("09-25 00:30");
  });
});

// 카드·목록 시각(스포트라이트 스펙 §5 요소 5·11) — 7일 이내 상대, 넘으면 날짜, title에는 절대 시각.
describe("fmtRecent — 최근이면 상대, 아니면 날짜", () => {
  const now = Date.parse("2026-10-02T12:00:00Z");
  it("7일 이내(경계 포함)는 fmtWhen과 같은 상대 낱말", () => {
    expect(RECENT_REL_MS).toBe(7 * 86_400_000);
    const d = new Date(now - 2 * 86_400_000);
    expect(fmtRecent(d, now)).toEqual({ text: fmtWhen(d, now), abs: fmtAbs(d) });
    expect(fmtRecent(new Date(now - RECENT_REL_MS), now).text).toBe("7일 전");
  });
  it("7일을 넘으면 MM-DD(fmtDate) — 상대 낱말이 길어지면 비교가 안 된다", () => {
    const d = new Date(now - RECENT_REL_MS - 60_000);
    expect(fmtRecent(d, now)).toEqual({ text: fmtDate(d), abs: fmtAbs(d) });
  });
  it("미래 시각(시계 어긋남)은 상대 낱말 '방금'", () => {
    expect(fmtRecent(new Date(now + 60_000), now).text).toBe("방금");
  });
});
