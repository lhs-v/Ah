/**
 * /status 변경 소식·페이지 갱신 줄의 재료 — 묶기·문구·링크·시각 문자열의 한 자리(2026-11-26). 서버 페이지가 부르고, 화면 부품
 * (change-log.tsx — 클라)은 이 재료(문자열·수)만 받아 그린다. 이 모듈은 서버 전용이다(paper-events가 DB 모듈을 끈다) — 클라는 타입만 가져간다.
 *
 * 왜 재료로 넘기나(2026-11-26 실측 — 사용자 "변경 소식 모두 보기·페이지 갱신 모두 보기가 버벅이거나 안 들어가지고"):
 *   서버가 긴 목록을 줄마다 React 요소로 그리면 React 서버 렌더가 한 덩어리 3,200자를 넘을 때마다 요소를 떼어 나중에 보낸다
 *   (react-server-dom deferTask) — /status/events는 281덩어리, /status/feed는 500덩어리였다. /status에서 같은 구획 안 이동으로
 *   들어가면 받은 뒤 전환이 끝나지 않았다(진짜 클릭 0~3/6 · router.push 0/5 — 서재·인박스에서 오면 10/10). 서재·지도처럼 데이터로
 *   넘기면 응답이 2줄이고 그 고장이 없다.
 *
 * 묶기(사용자 "논문 보다 무엇이 중요하지 않을까?" — 줄의 첫 자리는 무엇이 바뀌었나):
 *   - 변경 소식: 같은 논문·같은 종류의 소식은 한 줄 — 최신 소식 + 지난 소식(펼침). 옛 급증 규칙은 같은 논문을 날마다 다시 냈다
 *     (Constitutional AI 11-21·11-23·11-25 — 2026-11-25 규칙이 28일에 한 번으로 바꿨다).
 *   - 페이지 갱신: 한 페이지를 한 번에 고친 절들(같은 엔티티·같은 주체·틈 FEED_GROUP_GAP_MS 안 · 사이에 다른 엔티티가 끼지 않음)은
 *     한 줄 — 절 보강은 한 엔티티의 절 넷을 한 회차에 쓴다(K Means 넷 줄 → 한 줄).
 */
import type { FeedRow } from "@/classify/entity-history";
import { PAPER_EVENT_KIND_LABEL, PAPER_EVENT_KIND_ORDER, type PaperEventKind, type RecentEvent } from "@/events/paper-events";
import { SECTION_LABEL_BY_KIND, actionLabel } from "@/app/entity-labels";
import { ENTITY_HREF } from "@/lib/entity-href";
import { withFrom } from "@/app/nav-back";
import { fmtAbs, fmtWhen } from "@/app/format-time";

/** 소식의 "무엇" — 생산 쪽 제목은 "<논문 제목> — <무엇>"이다. 논문은 따로 서므로 머리를 뗀다. 머리가 지금 제목과 다르면(제목이 바뀐 옛 소식) 원문 그대로. */
export function eventWhat(e: Pick<RecentEvent, "title" | "paperTitle">): string {
  const head = `${e.paperTitle} — `;
  return e.title.startsWith(head) ? e.title.slice(head.length) : e.title;
}

/** 줄 하나의 때 — 상대(목록 훑기)와 절대(같은 날 여러 건 가르기 · 사용자 요청 08-06)를 서버가 문자열로(수화 때 분 경계가 어긋나지 않게). */
export type When = { when: string; abs: string };
const whenOf = (d: Date, now: number): When => ({ when: fmtWhen(d, now), abs: fmtAbs(d) });

export type EventItem = When & { id: string; what: string };
export type EventGroup = {
  key: string; kind: PaperEventKind; kindLabel: string;
  paperTitle: string; paperHref: string;
  latest: EventItem;
  /** 같은 논문·같은 종류의 지난 소식 — 최신 순. 펼치면 보인다. */
  older: EventItem[];
};

/** 묶기 선택 — 시안 ?group=0(하나씩 보기)은 merge false. 기본은 묶는다. */
export type GroupOpts = { merge?: boolean };

/** 소식 → 줄(논문·종류로 묶음). 입력은 최신 순(loadRecentEvents) — 줄 순서도 각 줄의 최신 소식 순이다. */
export function groupEvents(events: RecentEvent[], now: number, from: string, opts: GroupOpts = {}): EventGroup[] {
  const merge = opts.merge ?? true;
  const byKey = new Map<string, EventGroup>();
  const sorted = [...events].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  for (const e of sorted) {
    const key = merge ? `${e.paperId}|${e.kind}` : e.id;
    const item: EventItem = { id: e.id, what: eventWhat(e), ...whenOf(e.createdAt, now) };
    const g = byKey.get(key);
    if (g) { g.older.push(item); continue; }
    byKey.set(key, {
      key, kind: e.kind, kindLabel: PAPER_EVENT_KIND_LABEL[e.kind],
      paperTitle: e.paperTitle, paperHref: withFrom(`/papers/${e.paperId}`, from), latest: item, older: [],
    });
  }
  return [...byKey.values()];
}

export type KindCount = { kind: PaperEventKind; label: string; n: number };
/** 거르기 칩의 수 — 소식 건수(머리의 "N건"과 같은 범위) · 정해진 순서 · 0건 종류는 뺀다. */
export function eventKindCounts(events: Pick<RecentEvent, "kind">[]): KindCount[] {
  const n = new Map<PaperEventKind, number>();
  for (const e of events) n.set(e.kind, (n.get(e.kind) ?? 0) + 1);
  return PAPER_EVENT_KIND_ORDER.filter((k) => (n.get(k) ?? 0) > 0).map((k) => ({ kind: k, label: PAPER_EVENT_KIND_LABEL[k], n: n.get(k)! }));
}

/** 페이지 갱신 묶음 틈 — 절 보강·검증기는 한 엔티티의 절을 한 회차(수 초)에 쓴다. 10분은 그 회차를 넉넉히 덮고, 같은 엔티티의 다음 회차(시간당 상한)와는 갈린다. */
export const FEED_GROUP_GAP_MS = 10 * 60_000;

export type FeedItem = { section: string; action: string; reason: string | null; source: string | null };
export type FeedGroup = When & {
  key: string; name: string; href: string; actor: FeedRow["actor"];
  /** "절 4개 생성" · "절 3개 생성 · 1개 갱신" — 행위별 수(처음 나온 행위 순). */
  summary: string;
  /** 고친 절 이름 — 쓴 순서(중복 없음). */
  sections: string[];
  /** 근거 논문 — LLM 행만(사람 행은 인과 덧말을 붙이지 않는다 — entity-feed 옛 FeedLine 규칙), 중복 없음. */
  sources: string[];
  items: FeedItem[];
};

function feedSummary(items: FeedItem[]): string {
  const n = new Map<string, number>();
  for (const it of items) n.set(it.action, (n.get(it.action) ?? 0) + 1);
  return [...n].map(([a, c], i) => (i === 0 ? `절 ${c}개 ${a}` : `${c}개 ${a}`)).join(" · ");
}

/** 절 이력 → 줄. 입력은 최신 순(recentEntityRevisions). 바로 앞 줄과 같은 엔티티·주체이고 그 줄의 첫 행과 틈 안이면 그 줄에 붙인다. */
export function groupFeedRows(rows: FeedRow[], now: number, from: string, opts: GroupOpts = {}): FeedGroup[] {
  const merge = opts.merge ?? true;
  const out: FeedGroup[] = [];
  let open: { g: FeedGroup; kindSlug: string; head: number } | null = null;
  for (const r of rows) {
    const kindSlug = `${r.kind}:${r.slug}|${r.actor}`;
    const t = r.createdAt.getTime();
    const item: FeedItem = {
      section: SECTION_LABEL_BY_KIND[r.kind][r.sectionKey],
      action: actionLabel(r.action),
      reason: r.actor === "llm" ? r.reason : null,
      source: r.actor === "llm" ? r.sourcePaperTitle : null,
    };
    if (merge && open && open.kindSlug === kindSlug && Math.abs(open.head - t) <= FEED_GROUP_GAP_MS) {
      open.g.items.push(item);
    } else {
      const g: FeedGroup = {
        key: `${kindSlug}|${r.createdAt.toISOString()}|${out.length}`, name: r.name, href: withFrom(ENTITY_HREF[r.kind](r.slug), from), actor: r.actor,
        summary: "", sections: [], sources: [], items: [item], ...whenOf(r.createdAt, now),
      };
      out.push(g);
      open = { g, kindSlug, head: t };
    }
  }
  for (const g of out) {
    g.summary = feedSummary(g.items);
    g.sections = [...new Set(g.items.map((i) => i.section))];
    g.sources = [...new Set(g.items.map((i) => i.source).filter((s): s is string => s != null))];
  }
  return out;
}
