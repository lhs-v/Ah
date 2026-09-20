/**
 * 관측 배너의 활동 격자(스펙 §3.1) — 순수 계산. DB도 React도 모른다.
 *
 * 원칙(RealtimeEventWorld `gridHTML` 계승): 격자는 **한 양만** 싣는다 = 그날 도착한 논문 편수.
 * `done`(그날 도착분 중 노트가 붙은 편이 1 이상)은 두 번째 양이 아니라 그 칸 위의 점이다 —
 * 명도 5단계로 편수를 말하고, 점으로 "여기까지 읽었다"를 말한다.
 *
 * 창은 **오늘로 끝나는 연속 weeks×7일**이다. 빈 날도 셀로 남긴다(격자가 고정 크기여야 밀도의
 * 변화가 보인다). 창 밖(더 오래된 도착·미래 시각)은 세지 않는다.
 *
 * ⚠ 이것은 **달력이 아니다**: 182일을 인덱스로 7씩 끊어 세로로 쌓을 뿐이라 한 열의 첫 칸이
 * 일요일이 아니고, 열은 "주"가 아니라 7일 묶음이다. 배경 질감으로서 "반년의 결"은 이걸로 읽히지만
 * "지난 화요일"처럼 특정 요일을 지목하는 소비처가 생기면 요일 정렬을 먼저 넣어야 한다.
 */
import { GRID_WEEKS } from "./home-scale";

export type ArrivalCell = { day: string; n: number; done: boolean };
export type ArrivalGrid = { cells: ArrivalCell[]; weeks: number };

/**
 * 로컬 달력 날짜 키 YYYY-MM-DD. 격자·노트 집계·`todaySeed`(home-data)가 **같은 규칙**을 쓴다 —
 * 두 벌로 적으면 한쪽이 UTC로 새어 격자가 하루씩 밀린다.
 */
export function dayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function buildArrivalGrid(
  days: Date[],
  hasNote: Set<string>,
  now: Date,
  weeks: number = GRID_WEEKS,
): ArrivalGrid {
  const span = weeks * 7;
  const counts = new Map<string, number>();
  for (const d of days) counts.set(dayKey(d), (counts.get(dayKey(d)) ?? 0) + 1);

  const cells: ArrivalCell[] = [];
  for (let i = span - 1; i >= 0; i--) {
    // 날짜 산술은 ms 감산 + 로컬 키 — DST가 있는 지역에서 한 칸이 겹치거나 빌 수 있으나,
    // 격자는 "대략 반년의 결"을 보여주는 배경이라 그 오차가 읽기를 바꾸지 않는다(정확한 집계는 lines).
    const day = dayKey(new Date(now.getTime() - i * 86_400_000));
    cells.push({ day, n: counts.get(day) ?? 0, done: hasNote.has(day) });
  }
  return { cells, weeks };
}
