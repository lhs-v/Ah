/**
 * 별빛 띠(지도 UX 스펙 §10 — 시안, 켜고 끄며 비교 중) — 순수 모듈(DB·react 무의존, `"use client"` 없음).
 *
 * 은유: 천문학자는 별을 옮기지 않고 그 별의 빛을 분광기에 통과시켜 아래 기기 화면에서 읽는다. 지도도 별(논문)을 옮기지 않는다 —
 * 누른 별과 서재 안 직접 관계(하중 1홉 = 점화 집합)의 빛이 시트(폴드)·아래 독(데스크톱)의 띠로 모인다.
 *   가로 = 발표 시기(왼쪽 과거 · 오른쪽 지금) — 하늘의 시간 자(반지름, 감마 압축)를 창으로 잘라 쓰고, 선이 몰린 달은 넓힌다(밀도 이득).
 *   세로 = 그 논문의 인용 수(log10(1 + c), 0 ~ STRIP_LOG_TOP — 모든 논문이 같은 높이 자).
 *   왼쪽 금색 = 받은 빛(이 논문이 인용) · 오른쪽 청록 = 보낸 빛(이 논문을 인용한 서재 논문). 하중 인용은 시간이 거꾸로인 쌍이 0이라 쪽과 색이 늘 맞는다.
 * 관계 수에 따라 띠 단계가 다르다(stripTier): 없음 · 드묾(낮은 띠, 선마다 이름) · 보통 · 빽빽(대표 선만 굵게·이름, 연도마다 편수, 연도를 눌러 그 해만 펼친다).
 */

/** 띠의 선 하나 = 서재 안 하중 관계 하나(anc 받은 빛 · desc 보낸 빛) 또는 서재 밖 토대 하나(out — 점선, 연도 정밀도라 그해 가운데).
 *  t = 연+(월−0.5)/12(G2Node.t), c = S2 인용 수(미수확 null). */
export type StripLine = {
  id: string;
  t: number;
  c: number | null;
  kind: "anc" | "desc" | "out";
  grade: number;
  label: string;
  hue: string;
  /** 앵커 이름(읽기 줄에 색과 함께) — 잔여는 null, 서재 밖 토대는 없음. */
  anchor?: string | null;
};

export type StripTier = "none" | "sparse" | "normal" | "dense";

/** 관계 수 → 띠 단계. 경계는 fx-scale STRIP_SPARSE_MAX·STRIP_DENSE_MIN. */
export function stripTier(n: number, sparseMax: number, denseMin: number): StripTier {
  if (n <= 0) return "none";
  if (n <= sparseMax) return "sparse";
  if (n >= denseMin) return "dense";
  return "normal";
}

/** 보는 기간(t 값). 전체 = 가장 이른 선(또는 이 논문)의 해 첫날 ~ 지금. 펼친 해 = 그 해 첫날 ~ 이듬해 첫날(지금보다 늦으면 지금). */
export type StripWindow = { from: number; to: number };

export function fullWindow(lines: readonly { t: number }[], selfT: number, now: number): StripWindow {
  let lo = selfT;
  for (const l of lines) lo = Math.min(lo, l.t);
  const from = Math.floor(lo);
  return { from, to: Math.max(now, selfT + 1 / 12, from + 1 / 12) };
}

export function yearWindow(year: number, now: number): StripWindow {
  return { from: year, to: Math.max(year + 1 / 12, Math.min(year + 1, now)) };
}

/** 두 기간 사이(전이용, e 0..1). */
export function lerpWindow(a: StripWindow, b: StripWindow, e: number): StripWindow {
  return { from: a.from + (b.from - a.from) * e, to: a.to + (b.to - a.to) * e };
}

/**
 * 가로 자 — 기간 [from, to]를 달 칸으로 나누고, 칸 폭 = 하늘 시간 자 폭(rOf(달 끝) − rOf(달 첫날)) × (1 + gain × 그 달의 선 수).
 * gain 0이면 하늘 자 그대로(하늘 링과 같은 간격). 순서는 늘 지킨다(단조). 기간 밖 t는 가장자리로 붙인다.
 */
export function stripTimeScale(
  lines: readonly { t: number }[], win: StripWindow, x0: number, x1: number, rOf: (t: number) => number, gain: number,
): (t: number) => number {
  const step = 1 / 12;
  const n = Math.max(1, Math.ceil((win.to - win.from) / step - 1e-9));
  const edges: number[] = [];
  for (let i = 0; i <= n; i++) edges.push(Math.min(win.to, win.from + i * step));
  const counts = new Array<number>(n).fill(0);
  for (const l of lines) {
    if (l.t < win.from || l.t > win.to) continue;
    const i = Math.min(n - 1, Math.max(0, Math.floor((l.t - win.from) / step)));
    counts[i] += 1;
  }
  const widths = counts.map((c, i) => Math.max(1e-6, rOf(edges[i + 1]) - rOf(edges[i])) * (1 + gain * c));
  const cum = [0];
  for (const w of widths) cum.push(cum[cum.length - 1] + w);
  const total = cum[n];
  return (t: number) => {
    const tt = Math.min(win.to, Math.max(win.from, t));
    const i = Math.min(n - 1, Math.max(0, Math.floor((tt - win.from) / step)));
    const span = edges[i + 1] - edges[i];
    const frac = span > 0 ? (tt - edges[i]) / span : 0;
    return x0 + ((cum[i] + widths[i] * frac) / total) * (x1 - x0);
  };
}

/** 세로 몫 0..1 — log10(1 + c) / top. 미수확(null)은 null(값을 지어내지 않는다). */
export function logFrac(c: number | null, top: number): number | null {
  if (c == null) return null;
  return Math.min(1, Math.log10(1 + Math.max(0, c)) / top);
}

/** 선의 x — 같은 달(같은 t)의 선은 그 달 칸 가운데 80%에 고르게 벌린다. t는 달 정밀도라 달 안의 자리는 모른다 —
 *  한 점에 포개 놓는 것보다 그 달 칸 안에 나란히 두는 것이 정직하다(선이 몰린 달은 밀도 이득으로 칸이 넓다). 받은 빛이 먼저, 그다음 인용 많은 순. */
export function lineXs(lines: readonly StripLine[], xOf: (t: number) => number): Map<string, number> {
  const byT = new Map<number, StripLine[]>();
  for (const l of lines) { const a = byT.get(l.t) ?? []; a.push(l); byT.set(l.t, a); }
  const out = new Map<string, number>();
  for (const [t, ls] of byT) {
    if (ls.length === 1) { out.set(ls[0].id, xOf(t)); continue; }
    const a = xOf(t - 1 / 24), b = xOf(t + 1 / 24);
    const sorted = [...ls].sort((p, q) =>
      (p.kind === q.kind ? 0 : p.kind === "anc" ? -1 : 1) || (q.c ?? -1) - (p.c ?? -1) || (p.id < q.id ? -1 : 1));
    sorted.forEach((l, i) => out.set(l.id, a + (b - a) * (0.1 + (0.8 * (i + 0.5)) / ls.length)));
  }
  return out;
}

/** 같은 쪽 선 묶음(겹친 선 ×n). x = 묶음 대표(가장 많이 인용된 선)의 자리. */
export type StripGroup = { x: number; kind: StripLine["kind"]; lines: StripLine[]; top: StripLine };

/** 선을 x 순으로 놓고, 같은 쪽 선이 dx보다 가까우면 하나로 묶는다. xOfLine = 선의 x(lineXs). */
export function groupLines(lines: readonly StripLine[], xOfLine: (l: StripLine) => number, dx: number): StripGroup[] {
  const placed = lines.map((l) => ({ l, x: xOfLine(l) })).sort((a, b) => a.x - b.x || (a.l.id < b.l.id ? -1 : 1));
  const out: StripGroup[] = [];
  let lastX = -Infinity;
  for (const p of placed) {
    const g = out[out.length - 1];
    if (g && g.kind === p.l.kind && p.x - lastX < dx) {
      g.lines.push(p.l);
      if ((p.l.c ?? -1) > (g.top.c ?? -1)) { g.top = p.l; g.x = p.x; }
    } else {
      out.push({ x: p.x, kind: p.l.kind, lines: [p.l], top: p.l });
    }
    lastX = p.x;
  }
  return out;
}

/** 손가락·포인터 x에 가장 가까운 묶음. */
export function nearestGroup(groups: readonly StripGroup[], x: number): StripGroup | null {
  let best: StripGroup | null = null;
  let bd = Infinity;
  for (const g of groups) {
    const d = Math.abs(g.x - x);
    if (d < bd) { bd = d; best = g; }
  }
  return best;
}

/** 이 논문과 더 단단히 이어진 순 — 하중 신호 수(grade) 큰 순, 같으면 인용 많은 순, 같으면 id. */
export function emphasisOrder(lines: readonly StripLine[]): StripLine[] {
  return [...lines].sort((a, b) => b.grade - a.grade || (b.c ?? -1) - (a.c ?? -1) || (a.id < b.id ? -1 : 1));
}

/** 이름을 붙일 후보 순서 — 읽는 선 → 방금 온 별 → (빽빽하면 대표 topK만) 단단한 순. 묶음은 대표 선의 순위를 따른다. */
export function labelCandidates(
  groups: readonly StripGroup[], tier: StripTier, topK: number, readId: string | null, cameFromId: string | null,
): StripGroup[] {
  const order = emphasisOrder(groups.flatMap((g) => g.lines));
  const rank = new Map(order.map((l, i) => [l.id, i]));
  const gRank = (g: StripGroup) => Math.min(...g.lines.map((l) => rank.get(l.id) ?? Infinity));
  const has = (g: StripGroup, id: string | null) => id != null && g.lines.some((l) => l.id === id);
  const sorted = [...groups].sort((a, b) =>
    Number(has(b, readId)) - Number(has(a, readId)) || Number(has(b, cameFromId)) - Number(has(a, cameFromId)) || gRank(a) - gRank(b));
  if (tier !== "dense") return sorted;
  const top = new Set(order.slice(0, topK).map((l) => l.id));
  return sorted.filter((g) => has(g, readId) || has(g, cameFromId) || g.lines.some((l) => top.has(l.id)));
}

/** 빽빽할 때 굵게 그릴 대표 선 id(단단한 순 topK). 그 밖 단계는 전부. */
export function emphasizedIds(lines: readonly StripLine[], tier: StripTier, topK: number): Set<string> {
  if (tier !== "dense") return new Set(lines.map((l) => l.id));
  return new Set(emphasisOrder(lines).slice(0, topK).map((l) => l.id));
}

/** 글자 상자 배치 — 후보 순서대로 오른쪽 → 왼쪽 자리를 보고, 이미 놓인 상자·막는 상자와 겹치지 않으면 놓는다.
 *  선 끝 자리가 막히면 같은 x에서 한 줄씩 위로 올려 본다(`yMin`까지 — 선 위쪽은 대개 비어 있다). 올린 이름은 그리는 쪽이 점선으로 선 끝과 잇는다.
 *  위가 막히면(인용이 아주 많아 선 끝이 그림 맨 위에 닿으면) 선 옆으로 한 줄씩 내린다(`yMax`까지 — 선이 이름 옆을 지나므로 점선이 필요 없다). */
export type LabelBox = { x0: number; x1: number; y0: number; y1: number };
export type LabelAsk = {
  key: string; x: number; y: number; w: number; h: number;
  /** 올릴 수 있는 가장 높은 글자 바닥 — 없으면 올리지 않는다. */ yMin?: number;
  /** 내릴 수 있는 가장 낮은 글자 바닥 — 없으면 내리지 않는다. */ yMax?: number;
};
export type LabelPlaced = { key: string; x: number; y: number; anchor: "start" | "end"; raised: boolean };
export function placeStripLabels(asks: readonly LabelAsk[], bounds: LabelBox, blocked: readonly LabelBox[] = [], gap = 3): LabelPlaced[] {
  const taken: LabelBox[] = [...blocked];
  const out: LabelPlaced[] = [];
  const hit = (b: LabelBox) => taken.some((o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0);
  for (const a of asks) {
    const step = a.h + 1;
    const ys = [a.y];
    for (let y = a.y - step; y >= (a.yMin ?? a.y) - 1e-9; y -= step) ys.push(y);
    for (let y = a.y + step; y <= (a.yMax ?? a.y) + 1e-9; y += step) ys.push(y);
    let done = false;
    for (const y of ys) {
      if (done) break;
      for (const anchor of ["start", "end"] as const) {
        const x = anchor === "start" ? a.x + gap : a.x - gap;
        const b: LabelBox = { x0: anchor === "start" ? x : x - a.w, x1: anchor === "start" ? x + a.w : x, y0: y - a.h, y1: y };
        if (b.x0 < bounds.x0 || b.x1 > bounds.x1 || b.y0 < bounds.y0 || b.y1 > bounds.y1) continue;
        if (hit(b)) continue;
        taken.push(b);
        out.push({ key: a.key, x, y, anchor, raised: y < a.y });
        done = true;
        break;
      }
    }
  }
  return out;
}

/** 글자 폭 어림(px) — 한글·전각은 글자 크기의 0.95, 그 밖은 0.56(라벨 겹침 판정용 — 정확한 측정이 아니라 보수적 상자). */
export function approxTextW(s: string, size: number): number {
  let w = 0;
  for (const ch of s) w += ch.charCodeAt(0) > 0x2e80 ? size * 0.95 : size * 0.56;
  return w;
}

/** 해마다 선 수(기간 안). */
export function yearCounts(lines: readonly { t: number }[], win: StripWindow): Map<number, number> {
  const m = new Map<number, number>();
  for (const l of lines) {
    if (l.t < win.from || l.t > win.to) continue;
    const y = Math.floor(l.t);
    m.set(y, (m.get(y) ?? 0) + 1);
  }
  return m;
}

/** 요약 수 — 과거 쪽(받은 빛)·미래 쪽(보낸 빛) 편수, 가장 몰린 해와 그 편수, 발표 뒤 흐른 달 수. */
export type StripSummary = { past: number; future: number; peakYear: number | null; peakCount: number; monthsSince: number };
export function stripSummary(lines: readonly StripLine[], selfT: number, now: number): StripSummary {
  let past = 0, future = 0;
  for (const l of lines) { if (l.kind === "anc") past++; else if (l.kind === "desc") future++; }
  const counts = yearCounts(lines.filter((l) => l.kind !== "out"), { from: -Infinity, to: Infinity });
  let peakYear: number | null = null, peakCount = 0;
  for (const [y, c] of counts) if (c > peakCount || (c === peakCount && peakYear != null && y > peakYear)) { peakYear = y; peakCount = c; }
  return { past, future, peakYear, peakCount, monthsSince: Math.max(0, Math.round((now - selfT) * 12)) };
}

/** t → "2023.10" — G2Node.t(연 + (월 − 0.5)/12)의 달. */
export function monthLabel(t: number): string {
  const y = Math.floor(t);
  const m = Math.min(12, Math.max(1, Math.round((t - y) * 12 + 0.5)));
  return `${y}.${String(m).padStart(2, "0")}`;
}

/** 오늘 → t 값(그 달 가운데 규약과 같게 일 단위). */
export function nowT(d: Date): number {
  const y = d.getUTCFullYear();
  const start = Date.UTC(y, 0, 1), end = Date.UTC(y + 1, 0, 1);
  return y + (d.getTime() - start) / (end - start);
}
