// 노트 러너 동시 실행 가드(H-5) — claude -p 구독 한도를 이중 실행으로 태우지 않도록.
// 미완(finishedAt null) 실행이 STALE_MS 내면 잠금, 초과면 좌초(크래시)로 보고 통과.
export const NOTE_RUN_STALE_MS = 2 * 60 * 60 * 1000; // 2h — 편당 ~2분·회당 기본 3편이라 충분한 여유
export function isNoteRunLocked(last: { startedAt: Date; finishedAt: Date | null } | null, now: Date): boolean {
  if (!last || last.finishedAt) return false;
  return now.getTime() - last.startedAt.getTime() < NOTE_RUN_STALE_MS;
}
