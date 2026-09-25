// 운영 덱 순환(W2-2) + 뱃지 합산 — 순수 함수 검증.
import { describe, expect, it } from "vitest";
import { nextQueueTarget } from "@/ops/queue-cycle";
import { opsBadgeTotal } from "@/ops/status-data";

describe("nextQueueTarget", () => {
  it("현재 덱 다음부터 순환해 잔량 있는 첫 덱을 고른다", () => {
    expect(nextQueueTarget("/reconcile", { citations: 0, inbox: 3, venue: 5, curate: 0 }))
      .toEqual({ href: "/inbox", label: "인박스 여정", n: 3 });
    expect(nextQueueTarget("/inbox", { citations: 0, inbox: 0, venue: 5, curate: 0 }))
      .toEqual({ href: "/venues/confirm", label: "출처 확정", n: 5 });
    // 순환: venues/confirm 다음은 reconcile로 감아 돈다
    expect(nextQueueTarget("/venues/confirm", { citations: 2, inbox: 0, venue: 0, curate: 0 }))
      .toEqual({ href: "/reconcile", label: "인용 확인", n: 2 });
  });
  it("자기 자신은 제외한다(방금 비운 덱의 스테일 카운트 무시)", () => {
    expect(nextQueueTarget("/reconcile", { citations: 9, inbox: 0, venue: 0, curate: 0 })).toBeNull();
  });
  it("전부 0이면 null — 호출부는 '← 운영 상태로'만", () => {
    expect(nextQueueTarget("/inbox", { citations: 0, inbox: 0, venue: 0, curate: 0 })).toBeNull();
  });
});

describe("opsBadgeTotal", () => {
  it("사람 몫 3덱 합산(venue 제외 — §6.1 · 큐레이터 제안 포함 — audit A97)", () => {
    expect(opsBadgeTotal({ citations: 1, inbox: 2, venue: 3, curate: 4 })).toBe(7);
    expect(opsBadgeTotal({ citations: 1, inbox: 2, venue: 3, curate: 0 })).toBe(3);
    expect(opsBadgeTotal({ citations: 0, inbox: 0, venue: 0, curate: 0 })).toBe(0);
  });
});
