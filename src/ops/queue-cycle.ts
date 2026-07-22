// 운영 덱 순환(W2-2, C2) — 덱을 비웠을 때 "다음 대기열 →"로 이어주는 순수 판정.
// 순환 순서 = /status 대기열 표 순서(인용 확인 → 분류 인박스 → 출처 확정). 현재 덱 다음부터
// 시계방향으로 잔량 있는 첫 덱을 고른다. 전부 0이면 null(호출부는 "← 운영 상태로"만 노출).
import type { OpsQueueCounts } from "./status-data";

export type QueueDeck = { key: keyof OpsQueueCounts; href: string; label: string };

export const QUEUE_DECKS: QueueDeck[] = [
  { key: "citations", href: "/reconcile", label: "인용 확인" },
  { key: "classify", href: "/inbox", label: "분류 인박스" },
  { key: "venueCandidates", href: "/venues/confirm", label: "출처 확정" },
];

/** 현재 덱(href) 다음부터 순환하며 잔량 있는 첫 덱을 반환. 없으면 null. 순수. */
export function nextQueueTarget(
  currentHref: string,
  counts: OpsQueueCounts,
): { href: string; label: string; n: number } | null {
  const idx = QUEUE_DECKS.findIndex((d) => d.href === currentHref);
  const start = idx >= 0 ? idx + 1 : 0;
  for (let i = 0; i < QUEUE_DECKS.length; i++) {
    const d = QUEUE_DECKS[(start + i) % QUEUE_DECKS.length];
    if (d.href === currentHref) continue; // 자기 자신은 제외(방금 비운 덱)
    const n = counts[d.key];
    if (n > 0) return { href: d.href, label: d.label, n };
  }
  return null;
}
