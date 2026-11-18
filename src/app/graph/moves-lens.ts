/**
 * `오간 사람` 렌즈(사람 보기 셋째 렌즈 — 엔티티 지도 스펙 §9.6 · sources §3-3 A) — 순수 계산(DB·react 0). 목록·카드(people-view)와 하늘
 * (graph3-client)이 같은 고르기를 읽는다.
 *   - 무리: 서버가 낸 두 벌(moveLog.groups.year | pair — 주소 `moves=`)에서 고른다. `ent`(기관 slug·id — /institutions·기관 페이지의
 *     "지도에서 보기")면 그 기관의 계열이 출발·도착인 무리만.
 *   - 고르기: 무리 하나(`grp` — 무리 키) · 그 안의 사람 하나(`who` — 저자 slug). 하늘 = 출발 쪽 별자리 + 도착 쪽 별자리(각각 최소 신장
 *     트리 — 사람 보기 별자리와 같은 선) + 사람마다 "출발 쪽 마지막 별 → 도착 쪽 첫 별"을 조금 휜 선 하나와 가운데 작은 화살촉(Jenny 외
 *     2018 — 휜 흐름·화살촉이 가늘어지는 폭보다 방향을 잘 전한다, sources 32). 도착 쪽 서재 논문이 없으면 선 대신 출발 별에 짧은 방향 표시
 *     (sources 35). 나머지 별은 흐리게 두되 숨기지 않는다. 별에 꼬리를 달지 않는다(꼬리는 혜성 — 인용 속도의 문법).
 * 색: 새 색 없음 — 선은 --muted·--text, 방향은 화살과 낱말뿐(금·청록은 인용 방향 몫 — sources §4-2).
 * 묶음 행(기관 스펙 §17.4 지도 오간 사람 · 2단계): `OpenAI → Anthropic · 7명 · 2021–2022년` / `Dario Amodei · … 외 4명 · 옮긴 해를 모름 1명` —
 *   지도 두 보기와 /institutions 오간 사람 절이 같은 조각(groupRowSegs)을 그린다. 해는 옮긴 해(MoveEntry.year)의 범위 · 사람 순서는 옮긴 해 오름(모름은 끝)
 *   → 도착 날짜 → 이름(peopleOf — 카드의 사람 줄도 같은 순서).
 */
import type { CoListingEntry, MoveEntry, MoveGroup, MoveLog } from "@/entity-map/types";
import type { Seg } from "@/institutions/position-view";
import { morePeople, unknownYearPeople, yearSpan } from "@/institutions/position-words";
import { cmpStr } from "@/lib/cmp";

export type MovesBy = "year" | "pair";
/** 주소·화면 상태 — moves(보기 전환 `옮긴 해별로 | 어디서 어디로`) · ent(기관 거르기) · grp(고른 묶음) · who(사람). 옛 시안 주소 refs=는 걷었다. */
export type MovesView = { by: MovesBy; ent: string | null; grp: string | null; who: string | null };
export const MOVES_VIEW_DEFAULT: MovesView = { by: "year", ent: null, grp: null, who: null };

/** 주소 읽기 — 모르는 값은 기본값. */
export function parseMovesView(q: URLSearchParams): MovesView {
  return {
    by: q.get("moves") === "pair" ? "pair" : "year",
    ent: q.get("ent") || null,
    grp: q.get("grp") || null,
    who: q.get("who") || null,
  };
}

/** 주소 쓰기(사람 보기 `lens=moves` 일 때) — 기본값은 지운다. 다른 칸은 그대로 둔다(옛 시안 칸 refs는 늘 지운다). */
export function writeMovesView(q: URLSearchParams, v: MovesView): void {
  const set = (k: string, val: string | null) => (val == null ? q.delete(k) : q.set(k, val));
  set("moves", v.by === "pair" ? "pair" : null);
  set("ent", v.ent);
  set("grp", v.grp);
  set("who", v.who);
  q.delete("refs");
}

/** 렌즈로 가는 주소 — /graph?mode=entity&lens=moves[&moves=pair][&ent=<slug>][&grp=<무리 키>]. */
export function movesLensHref(p: { ent?: string | null; grp?: string | null; by?: MovesBy } = {}): string {
  const q = new URLSearchParams({ mode: "entity", lens: "moves" });
  writeMovesView(q, { ...MOVES_VIEW_DEFAULT, by: p.by ?? "year", ent: p.ent ?? null, grp: p.grp ?? null });
  return `/graph?${q.toString()}`;
}

/** 계열 쌍의 pair 무리 키(서버 moves.ts와 같은 모양 — slug~slug). */
export const pairGroupKey = (fromSlug: string, toSlug: string): string => `${fromSlug}~${toSlug}`;

/** 무리 기준을 바꿀 때 고른 무리를 잇는다 — year 키 "2022:a~b" ↔ pair 키 "a~b". pair → year는 그 쌍의 가장 최근 해 무리. 없으면 null. */
export function groupKeyFor(log: MoveLog, key: string | null, by: MovesBy): string | null {
  if (!key) return null;
  const colon = key.indexOf(":");
  const pair = colon >= 0 ? key.slice(colon + 1) : key;
  if (by === "pair") return log.groups.pair.some((g) => g.key === pair) ? pair : null;
  return log.groups.year.find((g) => g.key.slice(g.key.indexOf(":") + 1) === pair)?.key ?? null;
}

/** ent(slug 또는 id) → 계열 맨 위 id. 사전에 없거나 이동에 닿지 않는 기관이면 null. 접기 전 기관이면 이동이 그 계열을 알려 준다. */
export function entFamily(log: MoveLog, ent: string | null): string | null {
  if (!ent) return null;
  const idOf = Object.entries(log.institutions).find(([id, i]) => id === ent || i.slug === ent)?.[0];
  if (!idOf) return null;
  for (const m of log.moves) {
    for (const e of [m.from, m.to]) if (e.familyId === idOf || e.instId === idOf) return e.familyId;
  }
  for (const c of log.coListings) {
    if (c.withFamilyId === idOf || c.withInstId === idOf) return c.withFamilyId;
    if (c.familyId != null && (c.familyId === idOf || c.instId === idOf)) return c.familyId;
  }
  return null;
}

/** 지금 무리 목록 — 기준(by) · 기관 거르기(ent의 계열이 출발·도착인 무리). */
export function visibleGroups(log: MoveLog, v: Pick<MovesView, "by" | "ent">): MoveGroup[] {
  const groups = log.groups[v.by];
  const fam = entFamily(log, v.ent);
  return fam == null ? groups : groups.filter((g) => g.fromId === fam || g.toId === fam);
}

/** 기관 거르기 안의 함께 적힘(그 계열이 주 소속이거나 함께 적힌 쪽인 것). 거르기가 없으면 전부. */
export function visibleCoListings(log: MoveLog, ent: string | null): CoListingEntry[] {
  const fam = entFamily(log, ent);
  return fam == null ? log.coListings : log.coListings.filter((c) => c.withFamilyId === fam || c.familyId === fam);
}

/** 무리 안의 사람(서로 다른 저자) · 사람마다 그 무리의 이동들과 그 사람의 함께 적힘. */
export type MovePerson = {
  authorId: string; authorSlug: string; authorName: string; verified: boolean;
  moves: MoveEntry[]; coListings: CoListingEntry[];
};
/** 사람 순서 — 옮긴 해 오름(그 사람의 가장 이른 해 · 모름은 끝) → 도착 날짜 오름(모름은 끝) → 이름(코드유닛). 묶음 행 둘째 줄과 카드가 같은 순서다. */
function personOrder(a: MovePerson, b: MovePerson): number {
  const year = (p: MovePerson) => p.moves.map((m) => m.year).filter((y): y is string => y != null).sort(cmpStr)[0] ?? null;
  const date = (p: MovePerson) => p.moves.map((m) => m.to.date).filter((d): d is string => d != null).sort(cmpStr)[0] ?? null;
  const ya = year(a), yb = year(b), da = date(a), db = date(b);
  return Number(ya == null) - Number(yb == null) || cmpStr(ya ?? "", yb ?? "")
    || Number(da == null) - Number(db == null) || cmpStr(da ?? "", db ?? "") || cmpStr(a.authorName, b.authorName);
}
export function peopleOf(log: MoveLog, group: MoveGroup): MovePerson[] {
  const out: MovePerson[] = [];
  for (const i of group.moves) {
    const m = log.moves[i];
    if (!m) continue;
    let p = out.find((x) => x.authorId === m.authorId);
    if (!p) {
      p = {
        authorId: m.authorId, authorSlug: m.authorSlug, authorName: m.authorName, verified: m.verified, moves: [],
        coListings: log.coListings.filter((c) => c.authorId === m.authorId),
      };
      out.push(p);
    }
    p.moves.push(m);
  }
  return out.sort(personOrder);
}

/** 묶음의 옮긴 해 범위(MoveEntry.year — 새 기관 소속으로 논문에 처음 적힌 해) · 해를 하나도 모르면 null. 옛 무리 "사이 해"(출발 쪽 해까지)와 다르다. */
export function moveYearSpan(log: MoveLog, group: MoveGroup): [string, string] | null {
  const ys = group.moves.map((i) => log.moves[i]?.year).filter((y): y is string => y != null).sort(cmpStr);
  return ys.length === 0 ? null : [ys[0], ys[ys.length - 1]];
}

/** 묶음 행 둘째 줄의 이름 수. */
export const GROUP_ROW_PEOPLE = 3;
const DOT: Seg = { text: "\u00a0· ", tone: "muted" };

/**
 * 묶음 행 한 꼴(기관 스펙 §17.1 · §17.4) — 첫 줄 `A → B · N명 · 2021–2022년` · 둘째 줄 `사람 셋 외 N명 · 옮긴 해를 모름 N명`.
 * showYears = 첫 줄에 해 범위(해별 보기는 칸 이름이 해를 말하므로 false) · showUnknown = 둘째 줄의 해 모름 수(해 모름 칸에서는 false) ·
 * links = 이름이 기관·저자 페이지 링크(/institutions — 지도에서는 행 전체가 고르는 단추라 링크를 두지 않는다).
 */
export function groupRowSegs(
  log: MoveLog, group: MoveGroup, opts: { showYears: boolean; showUnknown: boolean; links: boolean },
): { first: Seg[]; second: Seg[] } {
  const inst = (id: string): Seg => {
    const i = log.institutions[id];
    return { text: i?.name ?? "", href: opts.links && i ? `/institutions/${i.slug}` : undefined, tone: "text" };
  };
  const first: Seg[] = [inst(group.fromId), { text: " → ", tone: "muted" }, inst(group.toId), DOT, { text: `${group.people}명`, tone: "muted", unit: true }];
  const span = opts.showYears ? moveYearSpan(log, group) : null;
  if (span) first.push(DOT, { text: `${yearSpan(span[0], span[1])}년`, tone: "muted", unit: true });
  const people = peopleOf(log, group);
  const second: Seg[] = [];
  people.slice(0, GROUP_ROW_PEOPLE).forEach((p, i) => {
    if (i > 0) second.push(DOT);
    second.push({ text: p.authorName, href: opts.links ? `/authors/${p.authorSlug}` : undefined, tone: "text" });
  });
  if (people.length > GROUP_ROW_PEOPLE) second.push({ text: morePeople(people.length - GROUP_ROW_PEOPLE), tone: "muted" });
  if (opts.showUnknown && group.unknownYear > 0) second.push(DOT, { text: unknownYearPeople(group.unknownYear), tone: "muted", unit: true });
  return { first, second };
}

/** 고른 것 — 무리(grp가 그 기준의 무리에 없으면 null · 기관 거르기 밖이어도 고른 무리는 연다 — 주소로 온 쌍) · 그 무리의 사람(who가 없으면
 *  null) · 하늘에 그릴 이동(사람을 골랐으면 그 사람 것만). */
export type MovesPick = { group: MoveGroup | null; person: MovePerson | null; people: MovePerson[]; moves: MoveEntry[] };
export function pickOf(log: MoveLog | null, v: MovesView): MovesPick {
  const none: MovesPick = { group: null, person: null, people: [], moves: [] };
  if (!log || !v.grp) return none;
  const group = log.groups[v.by].find((g) => g.key === v.grp) ?? null;
  if (!group) return none;
  const people = peopleOf(log, group);
  const person = v.who ? people.find((p) => p.authorSlug === v.who) ?? null : null;
  return { group, person, people, moves: person ? person.moves : people.flatMap((p) => p.moves) };
}

/** 하늘 재료 — 출발 쪽 별·도착 쪽 별(보이는 것만, 첫 등장 순) · 사람마다 선 하나(from = 출발 쪽 마지막 별, to = 도착 쪽 첫 별 · 도착 별이
 *  없으면 null — 짧은 방향 표시). 출발 별이 하나도 보이지 않는 이동은 선이 없다(카드가 글로 말한다). */
export type MovesSky = { fromStars: string[]; toStars: string[]; arrows: { from: string; to: string | null; key: string }[] };
export function skyOf(moves: readonly MoveEntry[], visible: ReadonlySet<string>): MovesSky {
  const fromStars: string[] = [];
  const toStars: string[] = [];
  const arrows: MovesSky["arrows"] = [];
  const add = (list: string[], id: string) => { if (!list.includes(id)) list.push(id); };
  for (const m of moves) {
    const f = m.from.stars.filter((s) => visible.has(s));
    const t = m.to.stars.filter((s) => visible.has(s));
    f.forEach((s) => add(fromStars, s));
    t.forEach((s) => add(toStars, s));
    const from = f[f.length - 1];
    if (from == null) continue;
    const to = t[0] ?? null;
    if (to === from) continue; // 같은 별(한 논문이 두 끝) — 선을 긋지 않는다
    const key = `${m.authorId}|${from}|${to ?? ""}`;
    if (!arrows.some((a) => a.key === key)) arrows.push({ from, to, key });
  }
  return { fromStars, toStars, arrows };
}

// ── 그리기 수치(CSS px — 화면 배율로 나눠 월드에 그린다). 새 색 없음: 선 = --text 알파, 별자리 = 사람 보기와 같은 LIGHT_CST_*. ──
/** 휜 정도 — 선 길이에 대한 가운데 조절점의 옆 거리 비(/institutions 이동 그래프 edgePath와 같은 0.12). */
export const MOVE_ARROW_BOW = 0.12;
/** 선 굵기(CSS px) · 알파. */
export const MOVE_ARROW_LINE_W = 1.2;
export const MOVE_ARROW_ALPHA = 0.7;
/** 가운데 화살촉 길이·반폭(CSS px). */
export const MOVE_ARROW_HEAD_L = 7;
export const MOVE_ARROW_HEAD_W = 3.5;
/** 도착 쪽 별이 없을 때 출발 별에 다는 짧은 방향 표시 길이(CSS px). */
export const MOVE_MARK_LEN = 22;

type P = { x: number; y: number };
/** 휜 선 — 두 끝 사이 2차 베지어의 조절점(진행 방향의 왼쪽으로 bow·길이) · 가운데 점(t=0.5) · 가운데의 진행 방향(단위 벡터). */
export function bowedCurve(a: P, b: P, bow = MOVE_ARROW_BOW): { c: P; mid: P; dir: P } {
  const dx = b.x - a.x, dy = b.y - a.y;
  const d = Math.max(1e-9, Math.hypot(dx, dy));
  const c = { x: (a.x + b.x) / 2 - (dy / d) * bow * d, y: (a.y + b.y) / 2 + (dx / d) * bow * d };
  const mid = { x: 0.25 * a.x + 0.5 * c.x + 0.25 * b.x, y: 0.25 * a.y + 0.5 * c.y + 0.25 * b.y };
  return { c, mid, dir: { x: dx / d, y: dy / d } }; // 2차 베지어의 t=0.5 접선은 b − a 방향
}
