// 운영 덱 순환(W2-2) — 순수 함수 검증. 수는 인박스 흐름 수(loadInboxCounts)를 키로 읽는다(2026-10-04 인박스 태스크 1 최소 연결).
// (뱃지 합산은 인박스 여섯 흐름의 합 — tests/inbox/counts.test.ts의 inboxTotal.)
import { describe, expect, it } from "vitest";
import { nextQueueTarget } from "@/ops/queue-cycle";
import type { InboxCounts } from "@/inbox/counts";

const counts = (o: Partial<InboxCounts>): InboxCounts => ({ repair: 0, author: 0, alias: 0, citation: 0, venue: 0, concept: 0, ...o });

describe("nextQueueTarget", () => {
  it("현재 덱 다음부터 순환해 잔량 있는 첫 덱을 고른다", () => {
    expect(nextQueueTarget("/reconcile", counts({ repair: 3, venue: 5 })))
      .toEqual({ href: "/inbox", label: "인박스 여정", n: 3 });
    expect(nextQueueTarget("/inbox", counts({ venue: 5 })))
      .toEqual({ href: "/venues/confirm", label: "출처 확정", n: 5 });
    // 순환: venues/confirm 다음은 reconcile로 감아 돈다
    expect(nextQueueTarget("/venues/confirm", counts({ citation: 2 })))
      .toEqual({ href: "/reconcile", label: "인용 확인", n: 2 });
  });
  it("자기 자신은 제외한다(방금 비운 덱의 스테일 카운트 무시)", () => {
    expect(nextQueueTarget("/reconcile", counts({ citation: 9 }))).toBeNull();
  });
  it("전부 0이면 null — 호출부는 '← 운영 상태로'만", () => {
    expect(nextQueueTarget("/inbox", counts({}))).toBeNull();
  });
  it("순환 밖 흐름(저자·표기·개념)은 다음 대기열이 되지 않는다", () => {
    expect(nextQueueTarget("/inbox", counts({ author: 4, alias: 1, concept: 2 }))).toBeNull();
  });
});
