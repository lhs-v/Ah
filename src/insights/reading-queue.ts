/**
 * G-2c §4 읽기 큐 순수 정렬 — 홈 큐 서버 로더가 소비.
 *   큐 3단 중 주력(pinned)·나중에(later)만 여기서 정렬한다. "새로 도착" 단은
 *   mapStatus='pending_entry'(구 도착 라운지 데이터 — 여정 큐가 흡수) 몫이라 별도.
 *   정렬: createdAt 내림(최근 먼저)·동률 id 오름 — 결정적(재렌더 안정).
 */
import { cmpStr } from "@/lib/cmp";

export type QueueStateValue = "later" | "pinned" | null;

export type QueueSortable = { id: string; queueState: QueueStateValue; createdAtMs: number };

export function orderQueue<T extends QueueSortable>(rows: T[]): { pinned: T[]; later: T[] } {
  const cmp = (a: T, b: T) => b.createdAtMs - a.createdAtMs || cmpStr(a.id, b.id);
  return {
    pinned: rows.filter((r) => r.queueState === "pinned").sort(cmp),
    later: rows.filter((r) => r.queueState === "later").sort(cmp),
  };
}
