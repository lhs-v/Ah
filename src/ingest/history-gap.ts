// 관측 이력 표(repo_star_history·paper_rank_history, 0061)의 점 간격 — 두 수확(github·cwc)이 한 벌을 쓴다.
// 점은 수확 회차마다 생긴다(논문은 주 1회 전부, 레포는 토큰 없으면 50개씩 이틀마다라 나흘에 한 번). 수동 수확 연타가 하루에 점을 여러 개
// 남기면 시계열이 흐려진다 — 24시간 안의 재관측은 점을 더하지 않는다. github.ts의 MIN_WINDOW_MS(2점 창 회전 하한)와는 목적이 달라 따로 둔다.
export const MIN_POINT_GAP_MS = 24 * 3600_000;

/** 마지막 점이 없거나(첫 관측) MIN_POINT_GAP_MS 이상 지났으면 새 점을 남길 차례다. */
export function dueForPoint(last: Date | null | undefined, now: Date): boolean {
  if (!last) return true;
  return now.getTime() - last.getTime() >= MIN_POINT_GAP_MS;
}
