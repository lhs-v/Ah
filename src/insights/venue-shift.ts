/** 출처 이동(§9 소비자, 07-18) — "내 관심 논문이 최근 어디서 나오나"의 직답.
 * 동등 비교 원칙: 미게재(arXiv 직행)도 학회들과 나란한 하나의 출처 범주(이항 대비 아님).
 * 순수 빌더 — 로더는 rows만 뽑고 조립·문구는 여기서(테스트 가능). */
import { desc, eq, sql } from "drizzle-orm";
import { papers, venues, citations } from "@/db/schema";
import type { Db } from "@/db/client";
import { UNPUBLISHED } from "./venue-constants";

export { UNPUBLISHED }; // 정의는 venue-constants(클라 안전 단일 원천) — 기존 소비처 호환 재수출.
const TOP_VENUES = 4; // 연도 스택 버킷: 상위 학회 4 + 미게재 + 기타
const RECENT_MONTHS = 24;

// ym = year*12 + (month-1) — "최근 24개월"을 월 단위로 정확히(연 단위 절삭은 24~35개월 왜곡, 07-18 리뷰).
export type VenueShiftRow = { year: number; ym: number; venueShort: string | null }; // null = 미게재
export type LoadShareRow = { venueShort: string | null; n: number };

export type YearStack = { year: number; total: number; buckets: { label: string; n: number }[] };
export type VenueShift = {
  years: YearStack[]; // 연도 오름차순
  bucketLabels: string[]; // 스택 순서(색 매핑용): 상위 학회…·미게재·기타
  headline: string;
  loadShares: { label: string; pct: number }[]; // 하중 간선 공급원 점유율 상위(§9 중요도 줄)
};

/** 연도×버킷 조립 + 헤드라인(최근 24개월 서술형 — 이항 대비 금지, 07-18 사용자). */
export function buildVenueShift(rows: VenueShiftRow[], loads: LoadShareRow[], now: Date = new Date()): VenueShift {
  const label = (v: string | null) => v ?? UNPUBLISHED;
  const nowYm = now.getFullYear() * 12 + now.getMonth();
  const isRecent = (r: VenueShiftRow) => nowYm - r.ym < RECENT_MONTHS;
  // 상위 학회 4 — 최근 24개월 빈도 우선, 전 기간 빈도 보조(07-18 리뷰: 전기간 기준은 최근
  // 부상 학회를 '기타'로 뭉개 "이동" 카드의 목적과 역행 — 헤드라인과 스택이 어긋난다).
  const freqAll = new Map<string, number>();
  const freqRecent = new Map<string, number>();
  for (const r of rows) {
    if (!r.venueShort) continue;
    freqAll.set(r.venueShort, (freqAll.get(r.venueShort) ?? 0) + 1);
    if (isRecent(r)) freqRecent.set(r.venueShort, (freqRecent.get(r.venueShort) ?? 0) + 1);
  }
  const top = [...freqAll.keys()]
    .sort((a, b) => (freqRecent.get(b) ?? 0) - (freqRecent.get(a) ?? 0) || (freqAll.get(b) ?? 0) - (freqAll.get(a) ?? 0) || a.localeCompare(b))
    .slice(0, TOP_VENUES);
  const bucketOf = (v: string | null) => (v == null ? UNPUBLISHED : top.includes(v) ? v : "기타");
  const bucketLabels = [...top, UNPUBLISHED, "기타"];

  const byYear = new Map<number, Map<string, number>>();
  for (const r of rows) {
    const m = byYear.get(r.year) ?? new Map<string, number>();
    const b = bucketOf(r.venueShort);
    m.set(b, (m.get(b) ?? 0) + 1);
    byYear.set(r.year, m);
  }
  const years: YearStack[] = [...byYear.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([year, m]) => ({
      year,
      total: [...m.values()].reduce((a, b) => a + b, 0),
      buckets: bucketLabels.map((l) => ({ label: l, n: m.get(l) ?? 0 })).filter((b) => b.n > 0),
    }));

  // 헤드라인: 최근 24개월(월 단위 창) 최다 출처 + 학회 중 최다(서술형 — arXiv 직행도 한 범주로 나란히)
  const recent = rows.filter(isRecent);
  let headline = "표본이 아직 적습니다";
  if (recent.length >= 5) {
    const cnt = new Map<string, number>();
    for (const r of recent) cnt.set(label(r.venueShort), (cnt.get(label(r.venueShort)) ?? 0) + 1);
    const sorted = [...cnt.entries()].sort((a, b) => b[1] - a[1]);
    const [topLabel, topN] = sorted[0];
    const topConf = sorted.find(([l]) => l !== UNPUBLISHED);
    const pct = Math.round((topN / recent.length) * 100);
    headline = `최근 ${RECENT_MONTHS}개월(${recent.length}편) 최다 출처: ${topLabel} ${pct}%`;
    if (topConf && topConf[0] !== topLabel) headline += ` · 학회 최다: ${topConf[0]} ${Math.round((topConf[1] / recent.length) * 100)}%`;
  }

  // 하중 공급원 점유율(§9 중요도 줄) — 편수가 아니라 load 간선의 피인용측 venue
  const loadTotal = loads.reduce((a, r) => a + r.n, 0);
  const loadShares = loads
    .map((r) => ({ label: label(r.venueShort), pct: loadTotal ? Math.round((r.n / loadTotal) * 100) : 0 }))
    .sort((a, b) => b.pct - a.pct)
    .slice(0, TOP_VENUES);

  return { years, bucketLabels, headline, loadShares };
}

/** 로더 — 출판연월×venue 약칭 rows + load 간선 피인용측 venue 집계. */
export async function loadVenueShift(db: Db, now: Date = new Date()): Promise<VenueShift> {
  const paperRows = await db
    .select({ pub: papers.publicationDate, venueShort: venues.shortName })
    .from(papers)
    .leftJoin(venues, eq(venues.id, papers.venueId));
  const rows: VenueShiftRow[] = [];
  for (const r of paperRows) {
    if (!r.pub || !/^\d{4}/.test(r.pub)) continue;
    const year = parseInt(r.pub.slice(0, 4), 10);
    const month = /^\d{4}-\d{2}/.test(r.pub) ? parseInt(r.pub.slice(5, 7), 10) : 1;
    rows.push({ year, ym: year * 12 + (month - 1), venueShort: r.venueShort ?? null });
  }
  // load 간선의 피인용측 venue 집계(§9 문언: 하중 간선 기준 개인화 중요도)
  const loadRows = await db
    .select({ venueShort: venues.shortName, n: sql<number>`count(*)::int` })
    .from(citations)
    .innerJoin(papers, eq(papers.id, citations.citedId))
    .leftJoin(venues, eq(venues.id, papers.venueId))
    .where(sql`${citations.tier} = 'load' and ${citations.status} in ('auto','approved')`)
    .groupBy(venues.shortName)
    .orderBy(desc(sql`count(*)`));
  return buildVenueShift(rows, loadRows.map((r) => ({ venueShort: r.venueShort ?? null, n: r.n })), now);
}
