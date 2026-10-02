/**
 * 보여 주면 안 되는 것 제거(스펙 §3 "먼저 빼는 것") — **순수**.
 * 순위와 "보여도 되는가"는 별개다. 여기가 먼저고 점수(score.ts)는 그 뒤다(스펙 §2 — X 파이프라인의 순서).
 * 이 파일은 원천을 몰라도 판정할 수 있는 셋만 맡는다.
 *   user         — 이력 행의 actor='user'(내가 직접 한 변경 — 이미 아는 일)
 *   dead_subject — 목적지가 없다(폐기·흡수된 개념, 지워진 논문 — 눌러도 갈 곳이 없다)
 *   duplicate    — 같은 키(같은 일)가 두 번 나왔다 — occurredAt이 최신인 하나만(동시각은 앞의 것 — 결정론)
 * 일괄 적재분·proposed 제안·되돌려진 변경은 원천 표를 읽어야 판정되므로 수집기가 거른다.
 */
import type { CardDraft } from "./types";

export function filterDrafts(drafts: CardDraft[]): {
  kept: CardDraft[];
  dropped: { key: string; why: "user" | "dead_subject" | "duplicate" }[];
} {
  const dropped: { key: string; why: "user" | "dead_subject" | "duplicate" }[] = [];
  const live: CardDraft[] = [];
  for (const d of drafts) {
    // user가 먼저다 — 내가 한 변경이면 목적지가 살아 있든 없든 이미 아는 일이다.
    if (d.actor === "user") dropped.push({ key: d.key, why: "user" });
    else if (!d.subjectAlive) dropped.push({ key: d.key, why: "dead_subject" });
    else live.push(d);
  }
  // 거른 초안은 중복 경쟁에 끼지 않는다 — user 행이 더 최신이라고 살아 있는 같은 키를 밀어내면 안 된다.
  const winner = new Map<string, CardDraft>();
  for (const d of live) {
    const cur = winner.get(d.key);
    if (!cur || d.occurredAt.getTime() > cur.occurredAt.getTime()) winner.set(d.key, d);
  }
  const kept: CardDraft[] = [];
  for (const d of live) {
    if (winner.get(d.key) === d) kept.push(d);
    else dropped.push({ key: d.key, why: "duplicate" });
  }
  return { kept, dropped };
}
