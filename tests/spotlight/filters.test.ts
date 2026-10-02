/**
 * 보여 주면 안 되는 것 제거(스펙 §3 "먼저 빼는 것" 중 범용 셋) — 순수.
 * 순위와 "보여도 되는가"는 별개다. 거르기가 먼저고 점수는 그 뒤다(스펙 §2).
 * - actor=user(내가 한 변경 — 이미 안다) · subjectAlive=false(목적지 없음) · 같은 키 중복(occurredAt 최신 하나)
 * - 일괄 적재분·proposed·되돌려진 변경은 원천을 아는 수집기가 거른다(여기 아님)
 */
import { describe, it, expect } from "vitest";
import type { CardDraft } from "@/spotlight/types";
import { filterDrafts } from "@/spotlight/filters";

const T1 = new Date("2026-10-01T00:00:00Z");
const T2 = new Date("2026-10-02T00:00:00Z");
function draft(key: string, over: Partial<CardDraft> = {}): CardDraft {
  return {
    key, kind: "concept_merge", subjectKind: "method", subjectId: key,
    payload: { fromName: "A", toName: "B", papers: 1 }, href: `/concepts/${key}`, anchorKey: null,
    occurredAt: T1, magnitudeRaw: 1, verify: 1, paperIds: [], actor: "llm", subjectAlive: true, ...over,
  };
}

describe("filterDrafts", () => {
  it("user 제거 · 목적지 없음 제거 · 같은 키는 최신 하나 — kept는 입력 순서, dropped는 user·dead 먼저 그다음 duplicate", () => {
    const x1 = draft("x", { occurredAt: T1, href: "/x1" });
    const x2 = draft("x", { occurredAt: T2, href: "/x2" });
    const x3 = draft("x", { occurredAt: T1, href: "/x3" });
    const y = draft("y");
    const { kept, dropped } = filterDrafts([
      draft("u", { actor: "user" }), x1, draft("dead", { subjectAlive: false }), x2, y, x3,
    ]);
    expect(kept).toEqual([x2, y]);
    expect(dropped).toEqual([
      { key: "u", why: "user" }, { key: "dead", why: "dead_subject" },
      { key: "x", why: "duplicate" }, { key: "x", why: "duplicate" },
    ]);
  });

  it("user이면서 목적지 없음은 user로 센다 · 거른 초안은 중복 경쟁에 끼지 않는다", () => {
    const keep = draft("k", { occurredAt: T1 });
    const { kept, dropped } = filterDrafts([draft("k", { actor: "user", occurredAt: T2, subjectAlive: false }), keep]);
    expect(kept).toEqual([keep]);
    expect(dropped).toEqual([{ key: "k", why: "user" }]);
  });

  it("같은 키·같은 시각은 앞의 것 · system 행위자는 남긴다 · 빈 입력", () => {
    const a = draft("z", { href: "/a", actor: "system" });
    const b = draft("z", { href: "/b" });
    expect(filterDrafts([a, b]).kept).toEqual([a]);
    expect(filterDrafts([a, b]).kept[0]).toBe(a); // 같은 객체(복사하지 않는다)
    expect(filterDrafts([])).toEqual({ kept: [], dropped: [] });
  });
});
