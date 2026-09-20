/**
 * 관측 배너의 활동 격자(§3.1) — 순수 계산. RealtimeEventWorld `gridHTML`의 원칙을 계승한다:
 * 격자는 **한 양만** 싣는다(= 그날 도착 편수). 노트 유무는 그 위의 점일 뿐 두 번째 양이 아니다.
 * 창은 "오늘로 끝나는 연속 182일"이고, 창 밖 날짜는 세지 않는다(오래된 도착이 격자를 흐리지 않게).
 */
import { describe, it, expect } from "vitest";
import { buildArrivalGrid, dayKey } from "@/app/home/arrival-grid";

const d = (s: string) => new Date(s);
const NOW = d("2026-09-20T12:00:00");

describe("dayKey", () => {
  it("로컬 달력 날짜 YYYY-MM-DD — 같은 날의 다른 시각은 같은 키", () => {
    expect(dayKey(d("2026-09-20T00:00:00"))).toBe("2026-09-20");
    expect(dayKey(d("2026-09-20T23:59:59"))).toBe("2026-09-20");
    expect(dayKey(d("2026-01-05T08:00:00"))).toBe("2026-01-05");
  });
});

describe("buildArrivalGrid", () => {
  it("26주 × 7 = 182셀, 마지막 칸이 오늘", () => {
    const g = buildArrivalGrid([], new Set(), NOW);
    expect(g.weeks).toBe(26);
    expect(g.cells).toHaveLength(182);
    expect(g.cells[181].day).toBe("2026-09-20");
    expect(g.cells[0].day).toBe(dayKey(new Date(NOW.getTime() - 181 * 86_400_000)));
  });

  it("주 수를 줄이면 셀도 함께 줄어든다(7의 배수 유지)", () => {
    const g = buildArrivalGrid([], new Set(), NOW, 2);
    expect(g.cells).toHaveLength(14);
    expect(g.weeks).toBe(2);
  });

  it("같은 날 도착분은 한 칸에 합산된다", () => {
    const g = buildArrivalGrid(
      [d("2026-09-20T01:00:00"), d("2026-09-20T22:00:00"), d("2026-09-19T10:00:00")],
      new Set(),
      NOW,
    );
    const today = g.cells.find((c) => c.day === "2026-09-20")!;
    const yesterday = g.cells.find((c) => c.day === "2026-09-19")!;
    expect(today.n).toBe(2);
    expect(yesterday.n).toBe(1);
  });

  it("도착 없는 날은 0 — 빈 칸도 셀로 존재한다(격자는 고정 크기)", () => {
    const g = buildArrivalGrid([d("2026-09-20T01:00:00")], new Set(), NOW);
    expect(g.cells.filter((c) => c.n === 0)).toHaveLength(181);
  });

  it("그날 도착분 중 노트가 있는 편이 1 이상이면 done", () => {
    const g = buildArrivalGrid([d("2026-09-18T01:00:00"), d("2026-09-17T01:00:00")], new Set(["2026-09-18"]), NOW);
    expect(g.cells.find((c) => c.day === "2026-09-18")!.done).toBe(true);
    expect(g.cells.find((c) => c.day === "2026-09-17")!.done).toBe(false);
  });

  it("창 밖(182일 이전·미래) 날짜는 세지 않는다", () => {
    const old = new Date(NOW.getTime() - 200 * 86_400_000);
    const future = new Date(NOW.getTime() + 86_400_000);
    const g = buildArrivalGrid([old, future], new Set(), NOW);
    expect(g.cells.every((c) => c.n === 0)).toBe(true);
  });
});
