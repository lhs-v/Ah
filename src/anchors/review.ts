/**
 * 앵커 점검 — 앵커 관리 페이지(/anchors)의 재료(지도 보기 구조 2026-11-18 §4.4 · 사용자 결정: 군집 탭을 걷고 그 보기만의 정보를 앵커를 고치는 자리로).
 * **순수 함수**(DB·네트워크 0). 재료는 로더가 모은다(src/anchors/load.ts loadAnchorReview). 모집단은 앵커 소속과 같다(벡터 있는 논문 —
 * 머리의 "잔여 N/M편"·앵커 행의 "애매 N"과 같은 셈).
 *
 *   잔여 구성 — 잔여 논문을 주 태스크별로 센다(지도 계보의 잔여 칸 안 작은 칸과 같은 열쇠 — 주 태스크가 없으면 한 칸). 많은 순 → 이름.
 *   두 앵커 사이 별 — 소속 논문 중 1·2순위 차가 AMBIGUOUS_MARGIN 미만인 별(=앵커 행의 "애매")을 두 앵커 쌍마다 묶는다(쌍은 방향 없음 —
 *     이름은 색 순서로 앞뒤). 많은 순 → 이름. 쌍 안의 별은 연도 → 제목.
 * top·second는 앵커 인덱스(R24) — 앵커는 assign.anchors[인덱스]로 찾는다(sims로 다시 짜지 않는다).
 */
import type { AssignOutput } from "./assign";
import { AMBIGUOUS_MARGIN } from "./vocab";
import { cmpStr } from "@/lib/cmp";

export type ResidualTask = { slug: string | null; name: string | null; count: number };
export type BetweenStar = { id: string; title: string; year: number | null };
/** a·b = 두 앵커 id(색 순서로 앞 · 뒤). */
export type BetweenGroup = { a: string; b: string; papers: BetweenStar[] };
export type AnchorReview = { residualByTask: ResidualTask[]; between: BetweenGroup[] };

export function anchorReview(input: {
  assign: Pick<AssignOutput, "byPaper" | "anchors" | "residualIds">;
  /** 논문 id → 주 태스크(paper_tasks.is_primary) — 없으면 그 논문은 "주 태스크 없음" 칸. */
  primaryTask: ReadonlyMap<string, { slug: string; name: string }>;
  /** 논문 id → 제목·연도(별 목록의 글). 없는 id는 목록에 세우지 않는다. */
  papers: ReadonlyMap<string, { title: string; year: number | null }>;
}): AnchorReview {
  const { assign, primaryTask, papers } = input;
  const byTask = new Map<string, ResidualTask>();
  for (const id of assign.residualIds) {
    const t = primaryTask.get(id) ?? null;
    const key = t?.slug ?? "";
    const row = byTask.get(key) ?? { slug: t?.slug ?? null, name: t?.name ?? null, count: 0 };
    row.count += 1;
    byTask.set(key, row);
  }
  const residualByTask = [...byTask.values()].sort((x, y) =>
    y.count - x.count || Number(x.slug == null) - Number(y.slug == null) || cmpStr(x.name ?? "", y.name ?? ""));

  const pairs = new Map<string, BetweenGroup>();
  for (const [id, a] of assign.byPaper) {
    if (a.residual || a.top == null || a.second == null || a.margin >= AMBIGUOUS_MARGIN) continue;
    const p = papers.get(id);
    const top = assign.anchors[a.top], second = assign.anchors[a.second];
    if (!p || !top || !second) continue;
    const [first, last] = top.position <= second.position ? [top, second] : [second, top];
    const key = `${first.id}|${last.id}`;
    const g = pairs.get(key) ?? { a: first.id, b: last.id, papers: [] };
    g.papers.push({ id, title: p.title, year: p.year });
    pairs.set(key, g);
  }
  const posOf = new Map(assign.anchors.map((x) => [x.id, x.position] as const));
  const between = [...pairs.values()]
    .map((g) => ({ ...g, papers: [...g.papers].sort((x, y) => (x.year ?? 9999) - (y.year ?? 9999) || cmpStr(x.title, y.title) || cmpStr(x.id, y.id)) }))
    .sort((x, y) => y.papers.length - x.papers.length || (posOf.get(x.a) ?? 0) - (posOf.get(y.a) ?? 0) || (posOf.get(x.b) ?? 0) - (posOf.get(y.b) ?? 0));
  return { residualByTask, between };
}
