// 운영 덱 순환(W2-2, C2) — 덱을 비웠을 때 "다음 대기열 →"로 이어주는 순수 판정.
// 순환 순서 = /status 대기열 표 순서(인용 확인 → 인박스 여정 → 출처 확정). 현재 덱 다음부터
// 시계방향으로 잔량 있는 첫 덱을 고른다. 전부 0이면 null(호출부는 "← 운영 상태로"만 노출).
// 수는 인박스 흐름 수(loadInboxCounts — src/inbox/counts.ts)를 키로 읽는다(2026-10-04 인박스 태스크 1의 최소 연결 —
// 이 모듈은 인박스 레일이 대신하면 지운다). 클라(ops-next-queue)가 import하므로 타입은 순수 모듈(streams)에서 받는다.
import type { StreamKey } from "@/inbox/streams";
import { tKo } from "@/app/terms";

export type QueueDeck = { key: StreamKey; href: string; label: string };

export const QUEUE_DECKS: QueueDeck[] = [
  // 라벨은 terms.ts 단일 원천(감사 B5 A98 — 구 하드코딩이 terms의 "게재처 확정"과 갈렸다).
  { key: "citation", href: "/reconcile", label: tKo("citationReview") },
  { key: "repair", href: "/inbox", label: `${tKo("inbox")} 여정` },
  { key: "venue", href: "/venues/confirm", label: tKo("venueConfirm") },
];

/** 현재 덱(href) 다음부터 순환하며 잔량 있는 첫 덱을 반환. 없으면 null. 순수. */
export function nextQueueTarget(
  currentHref: string,
  counts: Record<StreamKey, number>,
):{ href: string; label: string; n: number } | null {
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
