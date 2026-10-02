/**
 * 엔티티의 앵커 분포(앵커 분포 레일 — 2단계 2026-09-30) — **순수**. 엔티티 지도(entity-map/build.ts)와
 * /benchmarks·/authors·/institutions·/venues 레일이 같은 한 벌을 쓴다.
 *
 * 규칙(엔티티 지도와 같다): 엔티티에 링크된 논문(distinct)마다 1순위 앵커(paperAnchorOf — 벡터 없음·문턱 미달 = 잔여)를
 * 세고, **앵커 있는 논문 수(anchored)**로 나눈다. 그래서 anchored > 0이면 share 합이 1이고, anchored = 0이면 share = [].
 * share 인덱스 = anchors 배열 순(= position 순). dominant = share 최대 인덱스(동률은 앞 = position 작은 쪽), 없으면 null.
 * 앵커 목록 밖 anchorId(삭제 직후 등)는 앵커 있는 논문으로 세지 않는다(엔티티 지도 anchorIdx 규칙 그대로).
 */
import { RESIDUAL_ANCHOR } from "./palette";
import { paperAnchorOf, type AnchorsView } from "./load";

export type EntityAnchorShare = { share: number[]; dominant: number | null; anchored: number; total: number };

/** 핵심 — anchorOf(논문 → 1순위 anchorId | null)만 받는다. 엔티티 지도처럼 AnchorsView 없이 논문 표를 가진 호출자용. */
export function anchorShareBy(
  paperIds: readonly string[],
  anchorIds: readonly string[],
  anchorOf: (paperId: string) => string | null,
): EntityAnchorShare {
  const idx = new Map(anchorIds.map((id, i) => [id, i] as const));
  const counts = anchorIds.map(() => 0);
  const unique = new Set(paperIds);
  let anchored = 0;
  for (const p of unique) {
    const aid = anchorOf(p);
    const k = aid == null ? undefined : idx.get(aid);
    if (k === undefined) continue;
    counts[k]++;
    anchored++;
  }
  const share = anchored === 0 ? [] : counts.map((c) => c / anchored);
  let dominant: number | null = null;
  for (let i = 0; i < share.length; i++) if (dominant === null || share[i] > share[dominant]) dominant = i;
  return { share, dominant, anchored, total: unique.size };
}

/** 로더(요청당 1회 loadPaperAnchors)의 view로 — 1순위 앵커는 paperAnchorOf. */
export function entityAnchorShare(paperIds: readonly string[], view: AnchorsView): EntityAnchorShare {
  return anchorShareBy(paperIds, view.anchors.map((a) => a.id), (p) => paperAnchorOf(view, p).anchorId);
}

/** share → 주 앵커 키(anchorId | "residual"). 동률은 position 작은 쪽, 전부 0·빈 배열이면 잔여. ?anchor= 필터 값과 같은 어휘. */
export function dominantAnchorKey(share: readonly number[], anchors: readonly { id: string }[]): string {
  let k: number | null = null;
  for (let i = 0; i < share.length && i < anchors.length; i++) if (share[i] > 0 && (k === null || share[i] > share[k])) k = i;
  return k === null ? RESIDUAL_ANCHOR.key : anchors[k].id;
}

/** 레일 필터 술어 한 벌(?anchor= — 주 앵커가 그것인 항목만, null = 거르지 않음). 분포 목록(anchor-dist anchorDistRows)과
 *  /authors Top 10(top-authors dominantAnchor)이 같은 이것을 써서 목록에 남은 항목과 Top 10의 모집단이 어긋나지 않는다. */
export function dominantMatches(dominantKey: string | null, anchor: string | null): boolean {
  return anchor == null || dominantKey === anchor;
}

/** 목록 항목에 붙는 분포 칸(로더 4곳 공용) — paperIds(distinct)·anchorShare(분모 = 앵커 있는 논문)·anchored(그 편수)·
 *  dominantKey·lastYear(연도 최대, 없으면 null). 화면 막대·앵커 열 정렬은 rowShare(분모 = 링크 논문 전체)로 다시 잰다. */
export type AnchorDistFields = { paperIds: string[]; anchorShare: number[]; anchored: number; dominantKey: string; lastYear: number | null };

export function anchorDistFields(paperIds: Iterable<string>, years: Iterable<number | null>, view: AnchorsView): AnchorDistFields {
  const ids = [...new Set(paperIds)];
  const { share, anchored } = entityAnchorShare(ids, view);
  return { paperIds: ids, anchorShare: share, anchored, dominantKey: dominantAnchorKey(share, view.anchors), lastYear: maxYear(years) };
}

/**
 * 목록 행의 비율(/concepts 규칙) — 앵커 있는 논문 기준 share를 링크 논문 **전체** 기준으로 바꾼다: share × anchored / total.
 * 합이 1보다 작으면 나머지가 잔여(막대의 회색 구간)다. 1/20편 항목이 9/10편 항목보다 "그 앵커 비율"이 높게 서지 않게 한다.
 * 주 앵커(argmax)는 분모와 무관해 dominantKey는 그대로다. 엔티티 지도(앵커 있는 논문 기준 고리)는 이것을 쓰지 않는다.
 */
export function rowShare(share: readonly number[], anchored: number, total: number): number[] {
  if (total <= 0 || anchored <= 0) return [];
  return share.map((s) => (s * anchored) / total);
}

/** 연도 최대(null 건너뜀) — 없으면 null. 목록 "연도" 열(링크 논문의 최근 게재 연도)의 값·정렬 키. */
export function maxYear(years: Iterable<number | null>): number | null {
  let out: number | null = null;
  for (const y of years) if (y != null && (out === null || y > out)) out = y;
  return out;
}
