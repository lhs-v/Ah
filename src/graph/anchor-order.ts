/**
 * 하늘의 앵커 순서 — 한 함수(지도 보기 구조 검토 2026-11-18 §4.6 · 사용자 결정 "계보의 인용 기준 순서를 함께 쓴다 · 색은 목록 순서 그대로").
 * 순수 모듈(DB·react 무의존) — 서버(첫 계산·저장 판단 · src/anchors/sky-order-store.ts)와 클라(하늘 칸·앵커 칩·범례·사람 목록 절 정렬)가 같이 읽는다.
 *
 * 자리와 색은 다른 일이다.
 *   - 색 = 앵커 목록 순서(anchors.position — /anchors와 지도 앵커 범례의 ▲▼ "색 순서"). 사용자가 정한다.
 *   - 자리 = 이 모듈의 순서. 이웃한 앵커 사이 서재 인용(하중)의 합이 가장 큰 순서(seriateAreas)다. 잔여 논문이 있으면 잔여 칸이 원을 끊으므로
 *     열린 줄로 고른다(6900d4e4). 잔여는 늘 맨 끝이다(이 목록에는 넣지 않는다 — 소비처가 끝에 붙인다).
 *
 * 안정(검토 §4.6 안정 장치 1): 인용이 늘었다고 순서를 바꾸지 않는다. 앵커 집합(올림·내림·합쳐서 엔티티가 바뀜)이 바뀔 때만 다시 계산한다 —
 * 판단은 decideSkyOrder 한 곳(저장된 집합 서명과 지금 서명을 견준다). 바뀌었으면 그때를 알린다(skyOrderNotice — 한 줄).
 */
import { seriateAreas } from "./singularity";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { cmpStr } from "@/lib/cmp";
import { eulreul, euro, iga } from "@/lib/ko-particle";

export type OrderAnchor = { id: string; name: string };
/** 순서의 재료가 되는 논문 — 지도에 떠 있는 논문(kind paper · mapStatus active)만 넘긴다. anchorId null = 잔여. */
export type OrderPaper = { id: string; anchorId: string | null };
/** 인용 — query2 G2Link 그대로 받는다(react-force-graph가 끝을 객체로 바꿔도 읽는다). 하중(load) cites만 센다. */
export type OrderLink = { source: unknown; target: unknown; type?: string; tier?: string };

const endId = (v: unknown): string => (typeof v === "object" && v != null ? String((v as { id: unknown }).id) : String(v));

/**
 * 인용 기준 순서(앵커 id) — 입력은 이름순(같으면 id순)으로 세운 뒤 seriateAreas에 넘긴다(같은 데이터가 같은 순서를 내게).
 * 흐름 = 두 끝이 서로 다른 (잔여 아닌) 앵커인 하중 인용 수(무방향). 잔여 논문이 하나라도 있으면 열린 줄(closed=false).
 */
export function citationAnchorOrder(anchors: readonly OrderAnchor[], papers: readonly OrderPaper[], links: readonly OrderLink[]): string[] {
  const known = new Set(anchors.map((a) => a.id));
  const areaOf = new Map<string, string>();
  let hasResidual = false;
  for (const p of papers) {
    if (p.anchorId != null && known.has(p.anchorId)) areaOf.set(p.id, p.anchorId);
    else hasResidual = true;
  }
  const flows = new Map<string, number>();
  for (const l of links) {
    if (l.type !== "cites" || l.tier !== "load") continue;
    const a = areaOf.get(endId(l.source)), b = areaOf.get(endId(l.target));
    if (!a || !b || a === b) continue;
    const k = a < b ? `${a}|${b}` : `${b}|${a}`;
    flows.set(k, (flows.get(k) ?? 0) + 1);
  }
  const byName = [...anchors].sort((x, y) => cmpStr(x.name, y.name) || cmpStr(x.id, y.id)).map((a) => a.id);
  return seriateAreas(byName, flows, !hasResidual);
}

/** 앵커 집합의 서명 — 행 id와 가리키는 엔티티(종류·id). 순서(position = 색)는 넣지 않는다: 색만 바꾸면 하늘 자리는 그대로다. */
export function anchorSetKey(slots: readonly { id: string; kind: string; entityId: string }[]): string {
  return slots.map((s) => `${s.id}:${s.kind}:${s.entityId}`).sort(cmpStr).join("|");
}

/** 저장된 하늘 순서 한 행(표 anchor_sky_order — 열 하나에 행 하나). names는 그때의 이름(내려간 앵커도 알림에 이름이 남게). */
export type SkyOrderRow = {
  anchorIds: string[];
  names: string[];
  anchorSet: string;
  /** 바로 앞 순서(id·그때 이름) — 처음 계산이면 null(알릴 것이 없다). */
  previous: OrderAnchor[] | null;
  /** 이 순서를 정한 때. */
  computedAt: Date;
};
/** 순서가 바뀐 사실 — 알림 한 줄의 재료(skyOrderNotice). */
export type SkyOrderChange = { at: Date; before: OrderAnchor[]; after: OrderAnchor[] };
export type SkyOrderDecision = { ids: string[]; write: SkyOrderRow | null; change: SkyOrderChange | null };

/** 저장 순서를 지금 앵커에 맞춘다 — 없는 id는 빼고, 저장 순서에 없는 앵커(서명이 같으면 없다)는 이름순으로 끝에. */
function reconcile(ids: readonly string[], anchors: readonly OrderAnchor[]): string[] {
  const live = new Set(anchors.map((a) => a.id));
  const kept = ids.filter((id) => live.has(id));
  const seen = new Set(kept);
  const rest = anchors.filter((a) => !seen.has(a.id)).sort((x, y) => cmpStr(x.name, y.name) || cmpStr(x.id, y.id)).map((a) => a.id);
  return [...kept, ...rest];
}

/**
 * 하늘 순서 판단 한 곳 — 저장 행과 지금 앵커 집합을 견준다.
 *   · 서명이 같으면 저장 순서를 그대로 쓴다(인용이 늘어도 하늘이 돌지 않는다). 쓰기 없음. 저장 행에 앞 순서가 있으면 그 바뀜을 알린다.
 *   · 다르거나 저장 행이 없으면 compute()로 새로 정하고 저장할 행을 낸다. 앞 행이 있었으면 그 순서를 previous로 남기고 바뀜을 알린다
 *     (처음 계산은 알리지 않는다 — 바뀐 것이 아니다).
 */
export function decideSkyOrder(
  stored: SkyOrderRow | null, anchorSet: string, anchors: readonly OrderAnchor[], compute: () => string[], now: Date,
): SkyOrderDecision {
  const nameOf = new Map(anchors.map((a) => [a.id, a.name] as const));
  const named = (ids: readonly string[], names?: readonly string[]): OrderAnchor[] =>
    ids.map((id, i) => ({ id, name: names?.[i] ?? nameOf.get(id) ?? "" }));
  if (stored && stored.anchorSet === anchorSet) {
    const ids = reconcile(stored.anchorIds, anchors);
    const change = stored.previous ? { at: stored.computedAt, before: stored.previous, after: named(stored.anchorIds, stored.names) } : null;
    return { ids, write: null, change };
  }
  const ids = reconcile(compute(), anchors);
  const write: SkyOrderRow = {
    anchorIds: ids, names: ids.map((id) => nameOf.get(id) ?? ""), anchorSet,
    previous: stored ? named(stored.anchorIds, stored.names) : null, computedAt: now,
  };
  return { ids, write, change: stored ? { at: now, before: write.previous!, after: named(ids) } : null };
}

/** 앵커 키 정렬 열쇠 — 하늘 순서에 있는 키는 그 자리, 잔여는 맨 끝, 순서에 없는 키(순서를 받기 전 등)는 그 사이. */
export function skyRank(order: readonly string[]): (key: string) => number {
  const at = new Map(order.map((id, i) => [id, i] as const));
  return (key) => (key === RESIDUAL_ANCHOR.key ? Number.MAX_SAFE_INTEGER : at.get(key) ?? order.length);
}

/** 하늘 순서로 줄 세우기(사본) — 앵커 칩·범례·사람 목록 절 · 2단계 출처 물줄기. 순서에 없는 것끼리는 들어온 순서를 지킨다(안정 정렬). */
export function bySkyOrder<T>(items: readonly T[], keyOf: (item: T) => string, order: readonly string[]): T[] {
  const rank = skyRank(order);
  return items.map((item, i) => ({ item, i, r: rank(keyOf(item)) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.item);
}

/** 알림 한 줄의 까닭 — 올린 앵커 · 내린 앵커 · 이름이 바뀐 앵커(합쳐져 다른 엔티티를 가리키게 됨). 셋 다 없으면 null(순서만 다시 셈). */
export function skyOrderReason(change: Pick<SkyOrderChange, "before" | "after">): string | null {
  const before = new Map(change.before.map((a) => [a.id, a.name] as const));
  const after = new Map(change.after.map((a) => [a.id, a.name] as const));
  const added = change.after.filter((a) => !before.has(a.id)).map((a) => a.name);
  const removed = change.before.filter((a) => !after.has(a.id)).map((a) => a.name);
  const renamed = change.after.filter((a) => before.has(a.id) && before.get(a.id) !== a.name);
  const list = (names: string[]) => names.join(" · ");
  const parts: string[] = [];
  if (added.length > 0) parts.push(`${list(added)}${eulreul(added[added.length - 1])} 앵커로 올렸고`);
  if (removed.length > 0) parts.push(`${list(removed)}${eulreul(removed[removed.length - 1])} 앵커에서 내렸고`);
  for (const r of renamed) parts.push(`${before.get(r.id)}${iga(before.get(r.id) ?? "")} ${r.name}${euro(r.name)} 바뀌었고`);
  if (parts.length === 0) return null;
  return parts.join(" ").replace(/고$/, "");
}

/**
 * 알림 한 줄(검토 §4.6 안정 장치 2) — 절대 날짜 + 무엇이 바뀌었나. day = 그 날짜를 화면 말로(fmtDayKo).
 * 예: `2026년 11월 18일에 하늘의 앵커 자리를 다시 정했습니다 — Speaker Diarization을 앵커로 올렸습니다. 서로 인용이 많은 앵커끼리 이웃합니다.`
 */
export function skyOrderNotice(change: Pick<SkyOrderChange, "before" | "after">, day: string): string {
  const reason = skyOrderReason(change);
  return `${day}에 하늘의 앵커 자리를 다시 정했습니다${reason ? ` — ${reason}습니다` : ""}. 서로 인용이 많은 앵커끼리 이웃합니다.`;
}
