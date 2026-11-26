/**
 * 서재 목록의 거르기·정렬·주소 — 한 벌(2026-11-26 사용자 "앵커를 눌렀을 때 리스트가 바뀌는 부분에 부하"). 서버 첫 그림(library-list의 서버 렌더)과
 * 클라 전환이 같은 함수를 쓴다. 전엔 칩·정렬·출처·검색을 바꿀 때마다 router.replace → 서버가 papers 전 칸을 다시 읽고(85MB · 242ms) 622행을 다시 그려
 * 보냈다(실측 약 0.3초 + 117~650KB). 이제 재료는 페이지를 열 때 한 번(library-data.ts loadLibrary), 전환은 이 모듈로 브라우저 안에서만.
 * 순수 모듈(서버·클라 공용) — 값 import는 순수 모듈뿐.
 */
import { cmpStr } from "@/lib/cmp";
import { NONE_SLUG } from "@/insights/venue-constants";
import { ANCHOR_PARAM } from "../anchor-param";
import type { SortKey } from "../library-filters";
import type { QueueState } from "../queue-state-buttons";

/** 요약 한 줄의 글자 수 상한 — 화면은 한 줄 말줄임(FS_BADGE 11px · 최대 폭 CONTENT_MAX_W 1120)이라 라틴 글자 약 180자 너머는 보이지 않는다.
 *  초록 전문(평균 1,000자 안팎)을 행마다 싣지 않는다. */
export const SUMMARY_MAX = 240;

const SORTS: readonly SortKey[] = ["added", "citations", "year"];

/** 목록 한 행 — 화면이 그릴 값만(서버 loadLibrary가 표시 값까지 만들어 보낸다 — 클라는 서버 전용 부품을 부르지 않는다). */
export type LibraryRow = {
  id: string;
  title: string | null;
  citations: number | null;
  /** 출판일 YYYY-MM-DD(연도순) — 표시는 앞 7자. */
  date: string | null;
  /** 서재에 들어온 시각(epoch ms — 최신 추가순·동률 가르기). */
  addedAt: number;
  /** 앵커 칩 키(anchorId | residual — library-anchors.ts labelOf). 이름·색은 칩 목록에서 찾는다. */
  anchor: string;
  /** 출처 정본 slug(null = 미게재) — 출처 필터. */
  venueSlug: string | null;
  /** 표시용 출처(display-helpers venueLabel — 정본 약칭·연도·꼬리). */
  venueText: string | null;
  first: string | null;
  authors: number;
  /** 기관 한 줄(institutions/display orgLine). */
  org: string | null;
  /** tldr ?? abstract의 앞 SUMMARY_MAX자. */
  summary: string | null;
  highlights: number;
  /** 공식 저장소 최대 ★(없으면 0). */
  stars: number;
  /** HF 모델 수. */
  models: number;
  /** 급상승(trendingScore > 0). */
  comet: boolean;
  /** 서지 출처 표지(display-helpers metaSourceBadge). */
  metaBadge: { label: string; tone: "muted" | "gold" } | null;
  /** 서지만 있는 논문이면 표지의 title(본문 없음 — 까닭·확인한 날), 아니면 null. */
  noPdf: string | null;
  status: string;
  queueState: QueueState;
  mapStatus: "pending_entry" | "active" | "shelved";
};

export type LibraryQuery = { sort: SortKey; q: string; anchor: string | null; venue: string | null };

/** 주소 값 → 질의(검증 — 모르는 정렬은 최신 추가순, 공백은 떼고, 빈 값은 null). anchor는 readAnchorParam 결과(옛 이름 호환 포함)를 그대로 받는다. */
export function libraryQuery(sp: { sort?: string; q?: string; venue?: string }, anchor: string | null): LibraryQuery {
  const sort = SORTS.includes(sp.sort as SortKey) ? (sp.sort as SortKey) : "added";
  return { sort, q: (sp.q ?? "").trim(), anchor, venue: (sp.venue ?? "").trim() || null };
}

/** 주소의 검색 부분 — 검증된 값만, 기본값은 빼고, 순서 sort·q·anchor·venue. 서재 복귀(행 링크 from — W2-1)와 주소 동기화가 같은 한 벌. */
export function libraryQueryString(q: LibraryQuery): string {
  const qs = new URLSearchParams();
  for (const [k, v] of [["sort", q.sort === "added" ? "" : q.sort], ["q", q.q.trim()], [ANCHOR_PARAM, q.anchor], ["venue", q.venue]] as const) {
    if (v) qs.set(k, v);
  }
  return qs.toString();
}

export function libraryPath(q: LibraryQuery): string {
  const s = libraryQueryString(q);
  return s ? `/library?${s}` : "/library";
}

/** 출처 필터가 실제로 걸리는 값 — 셀렉트가 보여 주는 값과 같은 잣대(편수 있는 정본 slug · 미게재는 미게재 행이 있을 때만). 모르는 값은 null(무필터 — 07-19 리뷰 "합치"). */
export function activeVenue(venue: string | null, options: readonly { slug: string }[]): string | null {
  return venue != null && options.some((o) => o.slug === venue) ? venue : null;
}

/** 값 없음은 끝(둘 다 없으면 0) · 둘 다 있으면 null(값으로 가른다). */
function nullsLast(a: unknown, b: unknown): number | null {
  if (a == null) return b == null ? 0 : 1;
  return b == null ? -1 : null;
}

/** 정렬 기준 하나 — 인용수·연도(출판일 YYYY-MM-DD — 문자열 비교가 곧 날짜 순서)는 큰 것 먼저. 최신 추가순은 동률 가르기(addedAt)가 곧 기준이다. */
function bySort(sort: SortKey, a: LibraryRow, b: LibraryRow): number {
  if (sort === "citations") return nullsLast(a.citations, b.citations) ?? b.citations! - a.citations!;
  if (sort === "year") return nullsLast(a.date, b.date) ?? cmpStr(b.date!, a.date!);
  return 0;
}

/** 거르기(앵커 · 출처 · 검색 — 제목·1저자, 대소문자 무시) → 정렬(최신 추가 · 인용수 · 연도 내림차순, 값 없음은 끝, 동률은 최신 추가 → id). 입력은 건드리지 않는다. */
export function viewRows(rows: readonly LibraryRow[], q: LibraryQuery, venueOptions: readonly { slug: string }[]): LibraryRow[] {
  const venue = activeVenue(q.venue, venueOptions);
  const needle = q.q.trim().toLowerCase();
  const kept = rows.filter((r) => {
    if (q.anchor != null && r.anchor !== q.anchor) return false;
    if (venue === NONE_SLUG ? r.venueSlug != null : venue != null && r.venueSlug !== venue) return false;
    if (needle && !(r.title ?? "").toLowerCase().includes(needle) && !(r.first ?? "").toLowerCase().includes(needle)) return false;
    return true;
  });
  return kept.sort((a, b) => bySort(q.sort, a, b) || b.addedAt - a.addedAt || cmpStr(a.id, b.id));
}
