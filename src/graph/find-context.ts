/**
 * 찾기(지도 보기 구조 2026-11-18 §4.2·§4.3 · 사용자 결정 S1 "배치 2개 + 찾기 + 겹쳐 보기") — 순수 모듈(DB·react 무의존).
 *
 * 찾기 넷 — 검색 · 기관·저자 · 출처 거르기 · 앵커만 — 은 하늘(별의 자리)을 바꾸지 않고 별을 켠다(나머지는 흐리게). 개념 페이지의 `지도에서 이 개념 찾기 →`
 * (`?concept=<slug>` — 개념 탭을 걷고 들인 찾기, 검토 §4.5)도 같은 찾기다. 둘 이상 켜면 **모두 만족하는 별만**
 * 켠다(교집합 — 거르기는 좁혀 가는 문법이다, NN/g "Filters vs. Facets"). 두 배치(계보 · 출처) 모두에서 같다.
 * 별을 누르면 카드는 언제나 그 논문 카드다(Stellarium — 고르는 것은 천체, 묶음은 층). 찾기가 켜져 있으면 카드 맨 위에 맥락 한 줄을 두고,
 * 그 줄의 ‹ ›로 찾은 별 사이를 옮겨 다닌다. 말은 기관 스펙 §17.1 용어집(지도 구조 절)에 먼저 올렸다.
 */
import { eulreul, gwa } from "@/lib/ko-particle";
import { cmpStr } from "@/lib/cmp";

/** 켜진 찾기 하나 — 맥락 줄의 말 재료. */
export type FindPart =
  | { kind: "search"; query: string }
  | { kind: "venue"; label: string }
  | { kind: "anchor"; label: string; residual: boolean }
  | { kind: "concept"; name: string }
  | { kind: "institution"; name: string }
  | { kind: "author"; name: string }
  | { kind: "moves"; from: string; to: string; who: string | null };

/** 찾기 하나를 짧은 이름으로(여럿이 켜졌을 때 줄 끝에 잇는 말). */
export function findPartLabel(p: FindPart): string {
  switch (p.kind) {
    case "search": return `검색 '${p.query}'`;
    case "venue": return p.label;
    case "anchor": return p.residual ? "어느 앵커에도 들지 않은 별" : `${p.label} 앵커`;
    case "concept": return `개념 ${p.name}`;
    case "institution": return p.name;
    case "author": return p.name;
    case "moves": return p.who ? `${p.who}의 ${p.from} → ${p.to}` : `${p.from} → ${p.to} 오간 사람`;
  }
}

/** 찾기가 하나일 때 그 별 묶음의 이름 — "OpenAI 별" · "검색 'memory'와 맞는 별" · "Agents 앵커 별". */
function setNoun(p: FindPart): string {
  switch (p.kind) {
    case "search": return `검색 '${p.query}'${gwa(p.query)} 맞는 별`;
    case "venue": return `${p.label} 별`;
    case "anchor": return p.residual ? "어느 앵커에도 들지 않은 별" : `${p.label} 앵커 별`;
    case "concept": return `개념 ${p.name}${eulreul(p.name)} 쓴 별`;
    case "institution": return `${p.name} 별`;
    case "author": return `${p.name}의 별`;
    case "moves": return p.who ? `${p.who}의 ${p.from} → ${p.to} 별` : `${p.from} → ${p.to} 오간 사람의 별`;
  }
}

/**
 * 맥락 줄의 수 부분 — 찾은 별 total개 중 이 별의 자리(index 0-base, 찾은 별이 아니면 null).
 *   하나: `OpenAI 별 15개 중 5번째` · 여럿: `찾은 별 5개 중 2번째 — OpenAI · NeurIPS · 검색 'memory'`
 *   이 별이 찾은 별이 아니면: `이 별은 OpenAI 별 15개에 들지 않습니다` · `이 별은 찾은 별 5개에 들지 않습니다 — …`
 */
export function findCountText(parts: readonly FindPart[], total: number, index: number | null): string {
  if (parts.length === 0) return "";
  const many = parts.length > 1;
  const noun = many ? "찾은 별" : setNoun(parts[0]);
  const tail = many ? ` — ${parts.map(findPartLabel).join(" · ")}` : "";
  if (index == null) return `이 별은 ${noun} ${total}개에 들지 않습니다${tail}`;
  return `${noun} ${total}개 중 ${index + 1}번째${tail}`;
}

/** 맥락 줄의 앞말 — 이 별에서 그 찾기가 무엇인가. 기관: `이 별의 OpenAI 저자 · Alec Radford 외 2명` · 오간 사람: `이 별의 오간 사람 · Dario Amodei 외 1명`.
 *  재료가 없으면 null(저자 찾기는 수 부분이 이미 그 사람 이름이다). */
export function findLeadText(p: FindPart, lead: { first: string; more: number } | null): string | null {
  if (!lead) return null;
  const who = lead.more > 0 ? `${lead.first} 외 ${lead.more}명` : lead.first;
  if (p.kind === "institution") return `이 별의 ${p.name} 저자 · ${who}`;
  if (p.kind === "moves") return `이 별의 오간 사람 · ${who}`;
  return null;
}

/** 찾은 별의 줄 — 발표 시기(t) 오름 → 제목 → id(‹ ›가 걷는 순서 · 시기 없는 별은 끝). 논문 별만(스텁은 카드가 없다). */
export function orderFound(nodes: readonly { id: string; kind: string; t: number | null; title: string }[], found: ReadonlySet<string>): string[] {
  return nodes
    .filter((n) => n.kind === "paper" && found.has(n.id))
    .sort((a, b) => (a.t ?? Infinity) - (b.t ?? Infinity) || cmpStr(a.title, b.title) || cmpStr(a.id, b.id))
    .map((n) => n.id);
}

/** ‹ › 한 걸음 — 찾은 별이 아니면 › = 첫 별 · ‹ = 마지막 별, 끝에서는 반대쪽 끝으로 돈다. 찾은 별이 없으면 null. */
export function stepFound(order: readonly string[], current: string | null, dir: -1 | 1): string | null {
  if (order.length === 0) return null;
  const i = current == null ? -1 : order.indexOf(current);
  if (i < 0) return dir > 0 ? order[0] : order[order.length - 1];
  return order[(i + dir + order.length) % order.length];
}

/** 찾은 별 밖으로 이어진 인용 — 점화(별을 누름)가 찾기와 함께일 때 지도에서 숨긴 인용 수의 말. */
export function hiddenRelationsText(n: number, shown: boolean): string {
  return shown ? `찾은 별 밖으로 이어진 인용 ${n}개도 보입니다` : `찾은 별 밖으로 이어진 인용 ${n}개는 지도에서 숨겼습니다`;
}

/** 별 카드의 앵커 맞춤 한 줄(군집 탭에서 옮겨 온 정보 — 검토 §4.3·§4.4). own = 이 별의 앵커 이름. */
export function anchorFitText(fit: { kind: "between"; other: string } | { kind: "far"; nearest: string } | null, own: string | null): string | null {
  if (!fit) return null;
  if (fit.kind === "between") return own ? `두 앵커 사이: ${own} · ${fit.other}` : null;
  return `어느 앵커에도 들지 않음 · 가장 가까운 앵커는 ${fit.nearest}`;
}

/** 찾기를 모두 푸는 단추 옆의 말 — "찾은 별 N개". */
export const foundTotalText = (n: number): string => `찾은 별 ${n}개`;
