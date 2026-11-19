/**
 * 출처 은하수(출처 배치 — 출처 스펙 v8 · 지도 UX 스펙 §13, 2026-11-18 사용자 결정 안 ①·②) — 순수 모듈(DB·react·DOM 무의존, `"use client"` 없음).
 *
 * 은유는 그대로다 — 계보(블랙홀)와 같은 우주의 다른 크기, 왼쪽 옛날에서 오른쪽 최근으로 흐르는 은하수(출처 스펙 2026-07-19).
 *   물줄기 = 학회·저널(두께 = 그해 편수) · 아래 성간 가스 = 아직 게재 전(arXiv에만 있는 논문 — 새 별이 태어나는 곳, ESA Gaia "stellar nurseries") ·
 *   빛줄기 = arXiv에 먼저 나온 뒤 해를 넘겨 학회·저널에 실린 논문이 가스에서 제 물줄기로 올라간 길(은하수의 '흐름'이 출판 과정이 된다).
 * 가로는 시간 자 한 벌(venueRuler) — 별빛 띠(§10)와 같은 함수(stripTimeScale)·같은 규칙("선이 몰린 달은 넓힌다", STRIP_DENSITY_GAIN):
 *   발표 시기를 그대로 쓰되 별이 몰린 달을 넓힌다(검토 §4.7 안 1). 그래서 2025–26년(서재의 절반)이 띠 끝 벽이 아니라 띠의 절반 가까이를 흐르고,
 *   별이 드문 옛 해는 좁아진다 — 계보가 과거를 반지름에서 눌러 담는 것과 같은 방향.
 * 이 모듈이 별 자리와 그리는 기하(물줄기 정점 · 가스 층 · 빛줄기 · 테두리 상자)를 함께 낸다 — 배치와 렌더가 같은 산식을 두 번 쓰지 않는다
 *   (옛 venueLayout + graph3-client venueGeom 이중 구현 — 출처 스펙 v6 "v6.1 후보"를 여기서 끝냈다).
 */
import { cmpStr } from "@/lib/cmp";
import { stripTimeScale } from "./starlight-strip";
import type { VenueLane } from "./venue-lanes";

// ── 배치 치수(그래프 단위 — 계보 R_MAX 900과 같은 눈금) ─────────────────────────────────────────────
/** 띠 가로 폭(시간 자 x0..x1 = −W/2..+W/2 — 계보 원점과 같은 중심에서 전환이 제자리로 펼쳐진다). */
export const VENUE_SKY_W = 1600;
/** 물줄기 묶음이 가장 두꺼운 해의 두께(한 해 편수 최댓값이 이 두께 — perPaper = 이 값 ÷ 그 편수). 은하수는 길고 가는 띠다 — 가스까지 합쳐
 *  폭의 0.4 안팎(1440 첫 구도가 폭으로 맞는다 · 첫 시안의 700은 띠가 덩어리로 보였다). */
export const VENUE_SKY_H = 420;
/** 가스가 가장 두꺼운 해의 두께 — 가스는 √(그해 편수) 자다(구름은 면적이 편수를 읽게 하지 않는다 · 수는 글로 적는다 — 검토 §4.7 안 2). */
export const VENUE_GAS_H = 210;
/** 물줄기 아랫선과 가스 윗선 사이(perPaper 배수) — 가스 별이 맨 아래 물줄기 별로 읽히지 않을 만큼. */
export const VENUE_GAS_GAP = 1;
/** 날짜 없는 별의 열 — 시간 자 왼쪽 바깥(폭 비율). */
export const VENUE_UNDATED_GAP = 0.04;
/** 같은 달(또는 같은 학회 해) 별을 그 칸 가운데 이 몫에 벌린다 — 달 안 자리는 모른다(별빛 띠 lineXs와 같은 정직). */
export const VENUE_SPREAD = 0.8;
/** 날짜 없는 별의 bin 키(실연도와 겹치지 않는 표지). */
export const UNDATED = Number.NEGATIVE_INFINITY;

/** FNV-1a 0..1 해시(id 기반 결정적 — 같은 논문은 늘 같은 자리). sky.ts와 같은 알고리즘. */
export function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967295;
}

// ── 시간 자 ────────────────────────────────────────────────────────────────────────────────
/** t(연 + (월 − 0.5)/12 — G2Node.t)가 든 달의 첫날·끝. */
export const monthStart = (t: number): number => Math.floor(t * 12 + 1e-9) / 12;
export const monthEnd = (t: number): number => monthStart(t) + 1 / 12;

export type VenueRuler = {
  /** 시간 → 그래프 x(단조 · 기간 밖은 가장자리로 붙는다). */
  xOf: (t: number) => number;
  /** 보는 기간 — 가장 이른 별의 해 첫날 ~ 가장 늦은 별의 달 끝. */
  from: number; to: number;
  x0: number; x1: number;
};

/**
 * 띠의 가로 자 — 별빛 띠와 같은 stripTimeScale: 기간을 달 칸으로 나누고 칸 폭 = 그 달의 시간(한 달) × (1 + gain × 그 달의 별 수). 별이 많은 달은
 * 넓고 빈 해는 좁다(2026-11-18 실측, gain 2: 2013–22년 114편 = 띠의 34% · 2023–24년 94편 = 21% · 2025년 83편 = 18% · 2026년 130편 = 27% —
 * 직선 자에서는 72·14·7·7%. 별 하나가 차지하는 폭은 옛 해 1.9 ~ 2026년 0.87배로 고르다). 바탕 자로 하늘 시간 자(계보 반지름 1.35제곱)를
 * 쓰면 2013–17년이 띠의 6.6%로 눌려 그해 고전들의 빛이 한 덩어리로 하얗게 겹쳤다(첫 시안 실측) — 바탕은 시간 그대로다.
 */
export function venueRuler(ts: readonly number[], x0: number, x1: number, gain: number, windowTs: readonly number[] = []): VenueRuler {
  const fin = ts.filter((t) => Number.isFinite(t));
  if (fin.length === 0) {
    const from = 2020, to = 2021;
    return { from, to, x0, x1, xOf: (t) => x0 + ((Math.min(to, Math.max(from, t)) - from) / (to - from)) * (x1 - x0) };
  }
  let lo = Infinity, hi = -Infinity;
  // 기간은 별의 시기 + windowTs(빛줄기가 시작하는 arXiv 달 — 그 자리에는 별이 없으니 칸을 넓히지는 않는다)
  for (const t of [...fin, ...windowTs.filter((t) => Number.isFinite(t))]) { lo = Math.min(lo, t); hi = Math.max(hi, monthEnd(t)); }
  const from = Math.floor(lo);
  const to = Math.max(hi, from + 1 / 12);
  const xOf = stripTimeScale(fin.map((t) => ({ t })), { from, to }, x0, x1, (t) => t, gain);
  return { xOf, from, to, x0, x1 };
}

/** 해 Y가 띠에서 차지하는 x 구간(기간으로 자른다). */
export function yearSpan(ruler: VenueRuler, year: number): { a: number; b: number } {
  return { a: ruler.xOf(Math.max(year, ruler.from)), b: ruler.xOf(Math.min(year + 1, ruler.to)) };
}

/** 기간에 든 해들(첫 해 ~ 마지막 해). */
export function rulerYears(ruler: VenueRuler): number[] {
  const out: number[] = [];
  for (let y = Math.floor(ruler.from); y < ruler.to - 1e-9; y++) out.push(y);
  return out;
}

// ── 곡선(물줄기 경계 — 렌더와 별 자리가 같은 함수) ──────────────────────────────────────────────
/** 경계 곡선의 임의 x에서 y — drawVenueStreams의 렌더 곡선과 **문자 그대로 동일**(출처 스펙 v7 단일 원천, 옛 singularity venueStreamEdgeYAt).
 *  렌더 곡선: moveTo(pts[0]) → i=1..n-1: quadraticCurveTo(제어=pts[i-1], 끝=mid(i-1,i)) → lineTo(pts[n-1]). x는 단조 증가 전제.
 *  범위 밖은 양끝 y로 붙는다. 정점 사이는 2차 베지어 x(s)를 풀어 같은 s의 y. */
export function streamEdgeYAt(pts: readonly { x: number; y: number }[], x: number): number {
  const n = pts.length;
  if (n === 0) return 0;
  if (n === 1) return pts[0].y;
  if (x <= pts[0].x) return pts[0].y;
  if (x >= pts[n - 1].x) return pts[n - 1].y;
  const mid = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const bezYAtX = (p0: { x: number; y: number }, pc: { x: number; y: number }, p1: { x: number; y: number }, xq: number) => {
    const a = p0.x - 2 * pc.x + p1.x;
    const b = 2 * (pc.x - p0.x);
    const c = p0.x - xq;
    let s: number;
    if (Math.abs(a) < 1e-9) s = Math.abs(b) < 1e-9 ? 0 : -c / b;
    else {
      const sq = Math.sqrt(Math.max(0, b * b - 4 * a * c));
      const s1 = (-b + sq) / (2 * a), s2 = (-b - sq) / (2 * a);
      s = s1 >= -1e-6 && s1 <= 1 + 1e-6 ? s1 : s2;
    }
    s = Math.max(0, Math.min(1, s));
    const u = 1 - s;
    return u * u * p0.y + 2 * u * s * pc.y + s * s * p1.y;
  };
  const m01 = mid(pts[0], pts[1]);
  if (x <= m01.x) return bezYAtX(pts[0], pts[0], m01, x);
  for (let i = 1; i <= n - 2; i++) {
    const mL = mid(pts[i - 1], pts[i]);
    const mR = mid(pts[i], pts[i + 1]);
    if (x >= mL.x && x <= mR.x) return bezYAtX(mL, pts[i], mR, x);
  }
  const mLast = mid(pts[n - 2], pts[n - 1]);
  const last = pts[n - 1];
  const tt = last.x > mLast.x ? (x - mLast.x) / (last.x - mLast.x) : 0;
  return mLast.y + (last.y - mLast.y) * Math.max(0, Math.min(1, tt));
}

// ── 배치 ──────────────────────────────────────────────────────────────────────────────────
export type VenueSkyPaper = {
  id: string;
  venueSlug: string | null;
  /** 발표 시기(G2Node.t — 대개 arXiv에 처음 올라온 달). */
  t: number | null;
  /** arXiv에 처음 올라온 달(arXiv id의 연월) — 빛줄기의 시작. 없으면 t. */
  arxivT?: number | null;
  /** 학회·저널에 실린 해(papers.venue_year — 알 때만). */
  venueYear?: number | null;
  /** 1순위 앵커 키(잔여 = "residual") — 가스 안 세로 자리(하늘의 앵커 순서). */
  anchorKey: string;
  /** 별 반지름(그래프 단위 — 인용 수). 코어(× coreFrac)가 면적 안에 들게 자리를 물린다. */
  r?: number;
};

/** 물줄기·가스 층의 한 정점 — bin = 해(또는 UNDATED) · cap = 띠 끝의 평평한 마개(그 끝 해와 같은 두께). */
export type SkyBand = { x: number; yTop: number; yBot: number; cy: number; count: number; bin: number; cap: boolean };
export type SkyLane = { key: string; lane: Exclude<VenueLane, { kind: "unpublished" }>; bands: SkyBand[] };
export type SkyStratum = { key: string; count: number; bands: SkyBand[] };
export type SkyStar = { x: number; y: number; r: number; gas: boolean; bin: number };
export type CondensePath = { id: string; from: { x: number; y: number }; to: { x: number; y: number }; arxivT: number; venueYear: number };
export type GasYear = { year: number; count: number; total: number; x: number; y: number; thick: number };
export type SkyBox = { x0: number; y0: number; x1: number; y1: number };
export type VenueSky = {
  ruler: VenueRuler;
  pos: Map<string, SkyStar>;
  /** 물줄기(명명 + 기타) — 위 → 아래(편수 순 · 기타 끝). 미게재는 물줄기가 아니다(가스). */
  lanes: SkyLane[];
  /** 가스 층 — 하늘의 앵커 순서(잔여 끝). 그리는 쪽은 면을 칠하지 않고 별 밀도 성운으로 그린다. */
  strata: SkyStratum[];
  /** 가스 윗선(물줄기 아랫선 + 틈)·아랫선 — 정점 열(물줄기와 같은 x). 가스가 없으면 빈 배열. */
  gasTop: { x: number; y: number }[];
  gasBot: { x: number; y: number }[];
  /** 해마다 게재 전 편수 · 그해 논문 수(발표 시기 기준) · 가스 그 해 정점(이름 자리). */
  gasYears: GasYear[];
  gasCount: number;
  paths: CondensePath[];
  box: SkyBox;
  perPaper: number;
  undatedX: number | null;
};

export type VenueSkyOpts = {
  width: number;
  height: number;
  gasHeight: number;
  /** 물줄기 아랫선과 가스 윗선 사이(perPaper 배수). */
  gasGap: number;
  /** 시간 자 밀도 이득(STRIP_DENSITY_GAIN — 별빛 띠와 같은 값). */
  gain: number;
  /** 가스 층 순서 — 하늘의 앵커 순서(지도 보기 구조 §12.5 · 잔여 끝). 없는 키는 그 뒤 이름순. */
  anchorOrder: readonly string[];
  /** 별을 면적 안에 묶는 반지름 비 — 점광원 코어(LIGHT_CORE_R). 번짐은 빛이라 물줄기 밖으로 번져도 된다. */
  coreFrac: number;
};

const laneKeyOf = (l: VenueLane): string => (l.kind === "named" ? `named:${l.slug}` : l.kind);
export { laneKeyOf as venueLaneKey };

/** 학회 해가 arXiv 해보다 늦은 학회·저널 논문 — 빛줄기를 그린다(별은 그 해 물줄기에, 길은 가스의 arXiv 달에서). 같은 해·이른 해·모름은 아니다. */
export function condenseOf(p: Pick<VenueSkyPaper, "venueSlug" | "t" | "arxivT" | "venueYear">): { arxivT: number; venueYear: number } | null {
  if (p.venueSlug == null || p.venueYear == null) return null;
  const at = p.arxivT ?? p.t;
  if (at == null || !Number.isFinite(at)) return null;
  return p.venueYear > Math.floor(at) ? { arxivT: at, venueYear: p.venueYear } : null;
}

/**
 * 출처 은하수 한 벌. lanes = buildVenueLanes(같은 논문) — 명명·기타는 물줄기, 미게재는 가스.
 *  1. 빛줄기(condenseOf) 별은 학회 해 bin에 둔다(그해 편수로 센다) — x는 그 해 칸 가운데 80%에 고르게(달은 모른다).
 *  2. 시간 자 = 놓이는 모든 별(물줄기 · 가스)의 시기로 venueRuler.
 *  3. 그 밖 별의 x = 제 달 칸 가운데 80%에 해시 순으로(같은 달 별이 한 세로줄에 서지 않게 — 출처 스펙 v5 "세로 일직선" 교훈).
 *  4. 물줄기 = 해마다 레인 편수를 위 → 아래로 쌓고(경계 공유 — 빈 틈 0, 겹침 0) 그해 묶음을 원점 가운데로. 정점 = 그 해 칸 가운데,
 *     양끝은 끝 해 두께 그대로의 마개(띠가 시간 자 끝까지 흐른다).
 *  5. 가스 = 물줄기 아랫선 + 틈에서 아래로. 그 해 두께 = gasHeight × √(그해 게재 전 편수 ÷ 가장 많은 해) — 그 두께를 앵커 층이 그해 편수 몫으로 나눈다.
 *     가스는 물줄기를 밀지 않는다(검토 §4.7 깨짐 4 — 2026년 가스 93편이 물줄기를 밀어 올렸다).
 *  6. 별 y = 제 층 곡선(streamEdgeYAt — 렌더와 같은 곡선) 사이의 슬롯(id 순) + 해시 소분산, 코어가 면적 안에 들게 물린다.
 *  7. 빛줄기 = 가스 안 arXiv 달 자리(그 x의 가스 가운데 ± 해시) → 물줄기의 별.
 */
export function venueSky(papers: readonly VenueSkyPaper[], lanes: readonly VenueLane[], o: VenueSkyOpts): VenueSky {
  const byId = new Map(papers.map((p) => [p.id, p] as const));
  const streamLanes = lanes.filter((l): l is Exclude<VenueLane, { kind: "unpublished" }> => l.kind !== "unpublished");
  const gasIds = (lanes.find((l) => l.kind === "unpublished")?.ids ?? []).filter((id) => byId.has(id));
  const streamIds = streamLanes.flatMap((l) => l.ids).filter((id) => byId.has(id));

  // 1) 빛줄기
  const condensed = new Map<string, { arxivT: number; venueYear: number }>();
  for (const id of streamIds) {
    const c = condenseOf(byId.get(id)!);
    if (c) condensed.set(id, c);
  }
  let maxPlainT = -Infinity;
  for (const id of [...streamIds, ...gasIds]) {
    const t = byId.get(id)!.t;
    if (!condensed.has(id) && t != null) maxPlainT = Math.max(maxPlainT, t);
  }
  // 빛줄기 별의 시기(자·창 계산용) — 그 해 가운데. 학회 해가 서재의 마지막 달을 넘으면(아직 열리지 않은 학회) 그 해 첫 달.
  const condensedT = (y: number) => Math.min(y + 0.5, Math.max(y + 1 / 24, maxPlainT));
  const starT = (id: string): number | null => {
    const c = condensed.get(id);
    return c ? condensedT(c.venueYear) : byId.get(id)?.t ?? null;
  };

  // 2) 시간 자
  const allIds = [...streamIds, ...gasIds];
  const ts: number[] = [];
  for (const id of allIds) { const t = starT(id); if (t != null) ts.push(t); }
  const ruler = venueRuler(ts, -o.width / 2, o.width / 2, o.gain, [...condensed.values()].map((c) => c.arxivT));
  const hasUndated = allIds.some((id) => starT(id) == null);
  const undatedX = hasUndated ? ruler.x0 - o.width * VENUE_UNDATED_GAP : null;

  // 3) 별 x
  const xs = new Map<string, number>();
  const spreadIn = (ids: string[], a: number, b: number, salt: string) => {
    ids.sort((p, q) => hash01(p + salt) - hash01(q + salt) || cmpStr(p, q));
    ids.forEach((id, i) => xs.set(id, a + (b - a) * ((1 - VENUE_SPREAD) / 2 + (VENUE_SPREAD * (i + 0.5)) / ids.length)));
  };
  const byMonth = new Map<number, string[]>();
  const byVenueYear = new Map<number, string[]>();
  for (const id of allIds) {
    const c = condensed.get(id);
    if (c) { const a = byVenueYear.get(c.venueYear) ?? []; a.push(id); byVenueYear.set(c.venueYear, a); continue; }
    const t = byId.get(id)!.t;
    if (t == null) { xs.set(id, undatedX ?? ruler.x0); continue; }
    const m = Math.floor(t * 12 + 1e-9);
    const a = byMonth.get(m) ?? []; a.push(id); byMonth.set(m, a);
  }
  for (const [m, ids] of byMonth) spreadIn(ids, ruler.xOf(m / 12), ruler.xOf((m + 1) / 12), "|m");
  for (const [y, ids] of byVenueYear) { const s = yearSpan(ruler, y); spreadIn(ids, s.a, s.b, "|v"); }

  // 4) bin · 정점
  const binOf = (id: string): number => {
    const c = condensed.get(id);
    if (c) return c.venueYear;
    const t = byId.get(id)!.t;
    return t == null ? UNDATED : Math.floor(t);
  };
  const years = ts.length > 0 ? rulerYears(ruler) : [];
  const verts: { x: number; bin: number; cap: boolean }[] = [];
  if (undatedX != null) verts.push({ x: undatedX, bin: UNDATED, cap: false });
  if (years.length > 0) {
    if (undatedX == null) verts.push({ x: ruler.x0, bin: years[0], cap: true });
    for (const y of years) { const s = yearSpan(ruler, y); verts.push({ x: (s.a + s.b) / 2, bin: y, cap: false }); }
    verts.push({ x: ruler.x1, bin: years[years.length - 1], cap: true });
  }

  // 레인·층별 bin 편수
  const countIn = (groups: { key: string; ids: string[] }[]) => {
    const m = new Map<string, Map<number, string[]>>();
    for (const g of groups) {
      const byBin = new Map<number, string[]>();
      for (const id of g.ids) { const b = binOf(id); const a = byBin.get(b) ?? []; a.push(id); byBin.set(b, a); }
      for (const ids of byBin.values()) ids.sort(cmpStr);
      m.set(g.key, byBin);
    }
    return m;
  };
  const streamGroups = streamLanes.map((l) => ({ key: laneKeyOf(l), ids: l.ids.filter((id) => byId.has(id)) }));
  const streamBins = countIn(streamGroups);
  const binTotal = new Map<number, number>();
  for (const byBin of streamBins.values()) for (const [b, ids] of byBin) binTotal.set(b, (binTotal.get(b) ?? 0) + ids.length);
  let maxTotal = 0;
  for (const c of binTotal.values()) maxTotal = Math.max(maxTotal, c);
  const perPaper = o.height / Math.max(1, maxTotal);

  // 물줄기 정점(원점 가운데 · 위 → 아래 쌓기 · 경계 공유)
  const laneBands = new Map<string, SkyBand[]>();
  for (const g of streamGroups) laneBands.set(g.key, []);
  const bandBottom: { x: number; y: number }[] = [];
  for (const v of verts) {
    const total = binTotal.get(v.bin) ?? 0;
    const top = -(total * perPaper) / 2;
    let above = 0;
    for (const g of streamGroups) {
      const cnt = streamBins.get(g.key)?.get(v.bin)?.length ?? 0;
      const yTop = top + above * perPaper, yBot = yTop + cnt * perPaper;
      laneBands.get(g.key)!.push({ x: v.x, yTop, yBot, cy: (yTop + yBot) / 2, count: cnt, bin: v.bin, cap: v.cap });
      above += cnt;
    }
    bandBottom.push({ x: v.x, y: top + total * perPaper });
  }

  // 5) 가스 층
  const gasByAnchor = new Map<string, string[]>();
  for (const id of gasIds) { const k = byId.get(id)!.anchorKey; const a = gasByAnchor.get(k) ?? []; a.push(id); gasByAnchor.set(k, a); }
  const orderIdx = new Map(o.anchorOrder.map((k, i) => [k, i] as const));
  const gasKeys = [...gasByAnchor.keys()].sort((a, b) =>
    (orderIdx.get(a) ?? Infinity) - (orderIdx.get(b) ?? Infinity) || cmpStr(a, b));
  const gasGroups = gasKeys.map((key) => ({ key, ids: gasByAnchor.get(key)! }));
  const gasBins = countIn(gasGroups);
  const gasTotal = new Map<number, number>();
  for (const byBin of gasBins.values()) for (const [b, ids] of byBin) gasTotal.set(b, (gasTotal.get(b) ?? 0) + ids.length);
  let maxGas = 0;
  for (const c of gasTotal.values()) maxGas = Math.max(maxGas, c);
  const gasThick = (bin: number) => (maxGas > 0 ? o.gasHeight * Math.sqrt((gasTotal.get(bin) ?? 0) / maxGas) : 0);
  const stratumBands = new Map<string, SkyBand[]>();
  for (const g of gasGroups) stratumBands.set(g.key, []);
  const gasTop: { x: number; y: number }[] = [];
  const gasBot: { x: number; y: number }[] = [];
  if (gasGroups.length > 0) {
    verts.forEach((v, i) => {
      const top = bandBottom[i].y + o.gasGap * perPaper;
      const thick = gasThick(v.bin);
      const total = gasTotal.get(v.bin) ?? 0;
      let above = 0;
      for (const g of gasGroups) {
        const cnt = gasBins.get(g.key)?.get(v.bin)?.length ?? 0;
        const yTop = top + (total > 0 ? (above / total) * thick : 0);
        const yBot = top + (total > 0 ? ((above + cnt) / total) * thick : 0);
        stratumBands.get(g.key)!.push({ x: v.x, yTop, yBot, cy: (yTop + yBot) / 2, count: cnt, bin: v.bin, cap: v.cap });
        above += cnt;
      }
      gasTop.push({ x: v.x, y: top });
      gasBot.push({ x: v.x, y: top + thick });
    });
  }

  // 6) 별 y — 제 층 곡선 사이 슬롯 + 소분산, 코어가 면적 안에
  const pos = new Map<string, SkyStar>();
  const place = (groups: { key: string; ids: string[] }[], bins: Map<string, Map<number, string[]>>, bandsOf: Map<string, SkyBand[]>, gas: boolean) => {
    for (const g of groups) {
      const bands = bandsOf.get(g.key)!;
      const topPts = bands.map((b) => ({ x: b.x, y: b.yTop }));
      const botPts = bands.map((b) => ({ x: b.x, y: b.yBot }));
      for (const ids of bins.get(g.key)!.values()) {
        ids.forEach((id, i) => {
          const x = xs.get(id) ?? ruler.x0;
          const cTop = streamEdgeYAt(topPts, x), cBot = streamEdgeYAt(botPts, x);
          const seg = cBot - cTop;
          const slot = seg / Math.max(1, ids.length);
          const want = cTop + (i + 0.5) * slot + (hash01(id) - 0.5) * slot * 0.5;
          const r = byId.get(id)!.r ?? 0;
          const rc = Math.min(r * o.coreFrac, Math.max(0, seg / 2));
          const lo = cTop + rc, hi = cBot - rc;
          const y = lo <= hi ? Math.max(lo, Math.min(hi, want)) : (cTop + cBot) / 2;
          pos.set(id, { x, y, r, gas, bin: binOf(id) });
        });
      }
    }
  };
  place(streamGroups, streamBins, laneBands, false);
  place(gasGroups, gasBins, stratumBands, true);

  // 7) 빛줄기 — 가스 안 arXiv 달 자리 → 물줄기의 별
  const paths: CondensePath[] = [];
  for (const [id, c] of condensed) {
    const to = pos.get(id);
    if (!to) continue;
    const fx = ruler.xOf(c.arxivT);
    let fy: number;
    if (gasTop.length > 0) {
      const top = streamEdgeYAt(gasTop, fx), bot = streamEdgeYAt(gasBot, fx);
      fy = top + (bot - top) * (0.5 + (hash01(id + "|g") - 0.5) * 0.6);
    } else {
      fy = streamEdgeYAt(bandBottom, fx) + o.gasGap * perPaper;
    }
    paths.push({ id, from: { x: fx, y: fy }, to: { x: to.x, y: to.y }, arxivT: c.arxivT, venueYear: c.venueYear });
  }
  paths.sort((a, b) => a.arxivT - b.arxivT || cmpStr(a.id, b.id));

  // 해마다 게재 전 편수 · 그해 논문 수(발표 시기 기준 — 빛줄기 별도 arXiv 해로 센다)
  const yearTotal = new Map<number, number>();
  for (const id of allIds) {
    const t = byId.get(id)!.t;
    if (t != null) { const y = Math.floor(t); yearTotal.set(y, (yearTotal.get(y) ?? 0) + 1); }
  }
  const gasYears: GasYear[] = [];
  if (gasTop.length > 0) {
    verts.forEach((v, i) => {
      if (v.cap || v.bin === UNDATED) return;
      const count = gasTotal.get(v.bin) ?? 0;
      if (count === 0) return;
      gasYears.push({
        year: v.bin, count, total: yearTotal.get(v.bin) ?? count,
        x: v.x, y: (gasTop[i].y + gasBot[i].y) / 2, thick: gasBot[i].y - gasTop[i].y,
      });
    });
  }

  // 테두리 상자
  let y0 = Infinity, y1 = -Infinity;
  const firstLane = streamGroups[0] ? laneBands.get(streamGroups[0].key)! : [];
  for (const b of firstLane) y0 = Math.min(y0, b.yTop);
  for (const p of bandBottom) y1 = Math.max(y1, p.y);
  for (const p of gasBot) y1 = Math.max(y1, p.y);
  for (const s of pos.values()) { y0 = Math.min(y0, s.y); y1 = Math.max(y1, s.y); }
  if (!Number.isFinite(y0)) { y0 = -o.height / 2; y1 = o.height / 2; }
  const box: SkyBox = { x0: Math.min(ruler.x0, undatedX ?? Infinity), y0, x1: ruler.x1, y1 };

  return {
    ruler, pos, perPaper, undatedX, box, paths, gasYears, gasCount: gasIds.length,
    lanes: streamLanes.map((lane) => ({ key: laneKeyOf(lane), lane, bands: laneBands.get(laneKeyOf(lane))! })),
    strata: gasGroups.map((g) => ({ key: g.key, count: g.ids.length, bands: stratumBands.get(g.key)! })),
    gasTop, gasBot,
  };
}

// ── 이름 자리 ─────────────────────────────────────────────────────────────────────────────
/** 물줄기 이름 후보 — 그 물줄기가 가장 굵은 해부터(같으면 늦은 해). 마개·빈 해는 빼고, 그 해 칸 가운데(정점)에 띠 안쪽으로. */
export type LaneSpot = { x: number; y: number; thick: number; bin: number };
export function laneSpots(bands: readonly SkyBand[]): LaneSpot[] {
  return bands
    .filter((b) => !b.cap && b.count > 0)
    .map((b) => ({ x: b.x, y: b.cy, thick: b.yBot - b.yTop, bin: b.bin }))
    .sort((a, b) => b.thick - a.thick || b.bin - a.bin);
}

/** 물줄기 이름 자리(화면 px) — laneSpots 가운데 화면에서 물줄기가 minThickPx(글자 높이 × VENUE_NAME_FIT) 이상 굵은 곳만, 가장 굵은 곳부터.
 *  이름을 실을 만큼 굵은 물줄기에만 이름이 선다 — 줄이면(Z0) 큰 물줄기 이름만, 당기면(Z1·Z2) 작은 물줄기 이름이 차례로 나온다(단계 문턱 없이 한 규칙).
 *  sx·sy = 그래프 → 화면 · k = 줌(그래프 1 = 화면 k px). */
export function laneLabelSpots(
  bands: readonly SkyBand[], sx: (gx: number) => number, sy: (gy: number) => number, k: number, minThickPx: number,
): { x: number; y: number }[] {
  return laneSpots(bands).filter((sp) => sp.thick * k >= minThickPx).map((sp) => ({ x: sx(sp.x), y: sy(sp.y) }));
}

export type ScreenRect = { x0: number; y0: number; x1: number; y1: number };
/** 글자 하나의 자리 요청 — 후보 가운데(화면 px)를 앞에서부터 본다. */
export type SpotAsk = { key: string; priority: number; w: number; h: number; spots: readonly { x: number; y: number }[] };
export type SpotPlaced = { x: number; y: number; spot: number; rect: ScreenRect };

/**
 * 글자 자리 정하기(greedy) — 우선순위가 높은 글자부터(같으면 들어온 순) 후보 자리를 차례로 보고, 영역 안이고 이미 놓인 글자·막는 상자와
 * pad 안에서 겹치지 않는 첫 자리에 둔다. 자리가 없으면 그 글자는 숨는다. 놓인 글자끼리는 절대 겹치지 않는다(constellation placeLabels와 같은 규칙에
 * 후보 여럿을 더했다 — 물줄기 이름은 가장 굵은 곳부터, 별 이름은 아래 → 오른쪽 → 왼쪽 → 위).
 */
export function placeAtSpots(asks: readonly SpotAsk[], opts: { bounds: ScreenRect; blocked?: readonly ScreenRect[]; pad?: number }): Map<string, SpotPlaced> {
  const pad = opts.pad ?? 0;
  const taken: ScreenRect[] = [...(opts.blocked ?? [])];
  const out = new Map<string, SpotPlaced>();
  const order = asks.map((_, i) => i).sort((a, b) => asks[b].priority - asks[a].priority || a - b);
  const { bounds } = opts;
  for (const i of order) {
    const a = asks[i];
    if (out.has(a.key)) continue;
    for (let s = 0; s < a.spots.length; s++) {
      const p = a.spots[s];
      const r = { x0: p.x - a.w / 2, y0: p.y - a.h / 2, x1: p.x + a.w / 2, y1: p.y + a.h / 2 };
      if (r.x0 < bounds.x0 || r.x1 > bounds.x1 || r.y0 < bounds.y0 || r.y1 > bounds.y1) continue;
      if (taken.some((t) => r.x0 < t.x1 + pad && r.x1 > t.x0 - pad && r.y0 < t.y1 + pad && r.y1 > t.y0 - pad)) continue;
      taken.push(r);
      out.set(a.key, { x: p.x, y: p.y, spot: s, rect: r });
      break;
    }
  }
  return out;
}

// ── 시간 눈금 ─────────────────────────────────────────────────────────────────────────────
export type AxisMark = { t: number; x: number; kind: "year" | "month" };
export type AxisLabel = { t: number; x: number; text: string; kind: "year" | "month" };
/**
 * 시간 눈금(화면 px) — 해 경계마다 큰 눈금, 칸이 minTickPx보다 넓은 달은 작은 눈금. 글자는 시간 축의 관례대로 눈금 자리에(해 = 그 해 1월 눈금,
 * 달 = 그 달 첫날 눈금 — d3 시간 축 · 지도 앱 타임라인과 같다). 눈금 사이가 해마다 다르다는 것(별이 많은 해가 넓다)은 간격이 말한다 —
 * 검토 §4.7 "연도 눈금은 그대로 적어 길이가 달라진 것을 알린다". 당겨 본 화면에 해의 1월 눈금이 없으면 그 해 이름을 화면 왼쪽 끝에 붙여 둔다
 * ("6월 7월"이 몇 년인지 늘 읽힌다). 자리가 모자라면 해 이름(마지막 해 → 5의 배수 → 늦은 해) > 분기 첫 달 > 나머지 달 순으로 남긴다.
 * sx = 그래프 x → 화면 x · view = 보이는 화면 x 범위.
 */
export function axisMarks(
  ruler: VenueRuler, sx: (gx: number) => number, view: { left: number; right: number },
  o: { yearW: number; monthW: number; minTickPx: number; gap: number; monthText: (month: number) => string },
): { marks: AxisMark[]; labels: AxisLabel[] } {
  const marks: AxisMark[] = [];
  const asks: SpotAsk[] = [];
  const years = rulerYears(ruler);
  const lastYear = years[years.length - 1];
  for (const y of years) {
    const s = yearSpan(ruler, y);
    const a = sx(s.a), b = sx(s.b);
    if (b < view.left || a > view.right) continue;
    marks.push({ t: Math.max(y, ruler.from), x: a, kind: "year" });
    const pri = (y === lastYear ? 3 : y % 5 === 0 ? 2 : 1) * 10000 + y; // 마지막 해 → 5의 배수 → 늦은 해
    // 1월 눈금이 화면 왼쪽 밖이고 그 해가 아직 화면 왼쪽을 넉넉히 차지하면(다음 해 눈금이 이름 두 개 너비보다 멀면) 화면 왼쪽 끝에 붙인다 —
    // 진짜 눈금 이름보다 한 단계 낮게(바로 옆에 다음 해 1월 눈금이 있으면 그 이름이 선다), 달 이름보다는 높게.
    const sticky = a < view.left && b - view.left > o.yearW * 2;
    if (a >= view.left || sticky) asks.push({ key: `y${y}`, priority: a >= view.left ? pri : 5000 + y, w: o.yearW, h: 1, spots: [{ x: a >= view.left ? a : view.left + o.yearW / 2, y: 0 }] });
    for (let m = 1; m < 12; m++) {
      const t0 = y + m / 12;
      if (t0 <= ruler.from + 1e-9 || t0 >= ruler.to - 1e-9) continue;
      const ma = sx(ruler.xOf(t0)), mb = sx(ruler.xOf(Math.min(t0 + 1 / 12, ruler.to))), mp = sx(ruler.xOf(t0 - 1 / 12));
      // 이 달 눈금은 앞뒤 달 칸이 minTickPx보다 넓을 때만(작은 눈금이 빗살처럼 붙지 않게)
      if (Math.min(mb - ma, ma - mp) < o.minTickPx || ma < view.left || ma > view.right) continue;
      marks.push({ t: t0, x: ma, kind: "month" });
      asks.push({ key: `m${y}-${m}`, priority: (m % 3 === 0 ? 2 : 1) * 100 + m, w: o.monthW, h: 1, spots: [{ x: ma, y: 0 }] });
    }
  }
  const placed = placeAtSpots(asks, { bounds: { x0: view.left - o.yearW, y0: -1, x1: view.right + o.yearW, y1: 1 }, pad: o.gap / 2 });
  const labels: AxisLabel[] = [];
  for (const [key, p] of placed) {
    if (key.startsWith("y")) { const y = Number(key.slice(1)); labels.push({ t: y, x: p.x, text: String(y), kind: "year" }); }
    else { const [y, m] = key.slice(1).split("-").map(Number); labels.push({ t: y + m / 12, x: p.x, text: o.monthText(m + 1), kind: "month" }); }
  }
  labels.sort((a, b) => a.x - b.x);
  return { marks, labels };
}

// ── 확대 단계 ─────────────────────────────────────────────────────────────────────────────
/** 출처의 확대 단계 — 첫 구도(은하수 전체) 줌에 견준 배율로(화면마다 첫 줌이 달라 계보의 절대 문턱은 맞지 않는다).
 *  Z0 은하수 전체(물줄기의 빛 · 굵은 물줄기 이름) · Z1 몇 해(이름 + 밝은 별 이름) · Z2 가까이(별 제목). */
export function venueStageOf(k: number, kHome: number, z1: number, z2: number): 0 | 1 | 2 {
  const r = kHome > 0 ? k / kHome : 1;
  return r >= z2 ? 2 : r >= z1 ? 1 : 0;
}

// ── 가스 안 별의 확인 결과(v8.8 · 2026-11-19) ───────────────────────────────────────────────────────────
/** 가스(아직 게재 전) 별을 확인 결과로 나눈 수 — none 찾아봤지만 출처 없음 · unsure 출처 못 정함 · unchecked 아직 찾아보지 않음. stateOf는 별마다
 *  G2Node.venueGas.state(서버가 venue-awaiting venueGasState로 정한다) — 모르면(없음) unchecked로 센다("출처 없음"이라고 말할 근거가 없다).
 *  범례 줄·가스 카드가 같은 수를 읽는다. 순수. */
export function gasSplitOf(
  ids: readonly string[], stateOf: (id: string) => "none" | "unsure" | "unchecked" | null | undefined,
): { none: number; unsure: number; unchecked: number } {
  const out = { none: 0, unsure: 0, unchecked: 0 };
  for (const id of ids) out[stateOf(id) ?? "unchecked"] += 1;
  return out;
}

// ── 폴드 목록(이름표의 짝) ────────────────────────────────────────────────────────────────────
export type VenueListRow = {
  key: string;
  kind: VenueLane["kind"];
  /** 물줄기 이름 — 학회·저널 약칭 · 기타 N곳 · 아직 게재 전(arXiv) */
  name: string;
  count: number;
  /** 해마다 편수(yearFrom부터 빈 해 0 포함) — 행의 작은 물줄기 그림. 빛줄기 별은 학회 해로 센다(지도와 같은 bin). */
  years: number[];
  yearFrom: number;
  yearMin: number | null; yearMax: number | null;
  /** 최근 논문(발표 시기 늦은 순). */
  recent: { id: string; title: string; t: number | null }[];
  /** 기타 물줄기의 학회 수. */
  members?: number;
};

/** 폴드·폰의 물줄기 목록 — 지도와 같은 순서(편수 순 물줄기 → 기타 → 아직 게재 전). 학회를 보는 표준 형식인 목록(검토 R24 · R4)이 이름표를 대신한다. */
export function venueListRows(
  lanes: readonly VenueLane[],
  papers: readonly { id: string; title: string; t: number | null; venueSlug: string | null; arxivT?: number | null; venueYear?: number | null }[],
  o: { recentN: number; unpublishedName: string; minorName: (n: number) => string },
): VenueListRow[] {
  const byId = new Map(papers.map((p) => [p.id, p] as const));
  const binYear = (p: (typeof papers)[number]): number | null => condenseOf(p)?.venueYear ?? (p.t != null ? Math.floor(p.t) : null);
  let yFrom = Infinity, yTo = -Infinity;
  for (const p of papers) { const y = binYear(p); if (y != null) { yFrom = Math.min(yFrom, y); yTo = Math.max(yTo, y); } }
  if (!Number.isFinite(yFrom)) { yFrom = 0; yTo = -1; }
  return lanes.map((lane) => {
    const ps = lane.ids.map((id) => byId.get(id)).filter((p): p is (typeof papers)[number] => p != null);
    const years = new Array<number>(Math.max(0, yTo - yFrom + 1)).fill(0);
    let yMin: number | null = null, yMax: number | null = null;
    for (const p of ps) {
      const y = binYear(p);
      if (y == null) continue;
      years[y - yFrom] += 1;
      yMin = yMin == null ? y : Math.min(yMin, y);
      yMax = yMax == null ? y : Math.max(yMax, y);
    }
    const recent = [...ps]
      .sort((a, b) => (b.t ?? -Infinity) - (a.t ?? -Infinity) || cmpStr(a.id, b.id))
      .slice(0, o.recentN)
      .map((p) => ({ id: p.id, title: p.title, t: p.t }));
    const name = lane.kind === "named" ? lane.short : lane.kind === "minor" ? o.minorName(lane.members.length) : o.unpublishedName;
    return {
      key: laneKeyOf(lane), kind: lane.kind, name, count: lane.count, years, yearFrom: yFrom, yearMin: yMin, yearMax: yMax, recent,
      ...(lane.kind === "minor" ? { members: lane.members.length } : {}),
    };
  });
}
