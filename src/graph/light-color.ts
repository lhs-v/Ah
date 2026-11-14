/**
 * 지도 빛의 색 변주 정본(지도 UX 스펙 2026-10-23 §4.2 — 별 = 점광원·성운·위성 글리프·하늘) — 순수 모듈(DB·react·DOM 무의존, `"use client"` 없음).
 *
 * 전부 **같은 hue의 hsl 변주**이거나 **두 기존 색의 섞음**이다 — 새 색을 만들지 않는다. 형식 밖 입력("#rrggbb"가 아닌 것)은 지어내지 않고
 * 입력을 그대로 돌려준다(성운은 parseHex가 걸러 안개에 넣지 않는다).
 * 소비처: 별 아틀라스(① 코어 towardWhite · ② 중간 번짐 nebulaTint 채도 ↓) · 성운(nebulaTint 채도 ↓·명도 ↑ — nebula.ts가 parseHex로 굽는다) ·
 * 위성 글리프(SAT_COLOR와 --muted의 mixHex) · 하늘(--bg와 가장 차가운 앵커 hue의 mixHex — coldestHue).
 * 앵커 색이 나오는 화면 전부(지도 별 아틀라스 · 별빛 띠 꼭지 · 서재·논문·기관·저자·태스크·앵커·스포트라이트의 점·막대)는 anchorInks 한 벌을 읽는다.
 */
import { RESIDUAL_HUE } from "@/anchors/palette";
import { LIGHT_CORE_WHITE, LIGHT_MID_SAT, LIGHT_RESIDUAL_CORE_WHITE, LIGHT_RESIDUAL_MID_SAT } from "@/graph/fx-scale";

/** "#rrggbb" → [r,g,b]. 형식 밖이면 null(색을 지어내지 않는다). */
export function parseHex(hue: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hue.trim());
  if (!m) return null;
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/** "#rrggbb" → [h(0..360), s(0..1), l(0..1)]. 형식 밖이면 null. */
export function hexToHsl(hue: string): [number, number, number] | null {
  const rgb = parseHex(hue);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0, s = 0;
  if (d > 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return [h, s, l];
}

/** hsl → "#rrggbb"(CSS Color 4 표준식). s·l은 0..1(호출측이 자른다). */
export function hslToHex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r1, g1, b1] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  const hex = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, "0");
  return `#${hex(r1)}${hex(g1)}${hex(b1)}`;
}

/** 같은 hue의 변주: "#rrggbb"를 hsl로 바꿔 채도 × satMul · 명도 + lightAdd(0..1로 자름)한 "#rrggbb". 성운(채도 ↓·명도 ↑ — 별과 구분)과
 *  별 ② 중간 번짐(채도 ↓)이 쓴다. 형식 밖이면 입력 그대로. */
export function nebulaTint(hue: string, satMul: number, lightAdd: number): string {
  const hsl = hexToHsl(hue);
  if (!hsl) return hue;
  const [h, s, l] = hsl;
  return hslToHex(h, Math.min(1, Math.max(0, s * satMul)), Math.min(1, Math.max(0, l + lightAdd)));
}

/** 흰빛 코어: hue를 흰색 쪽으로 t만큼 — 명도 l + t(1 − l) · 채도 s(1 − t). 형식 밖이면 입력 그대로. */
export function towardWhite(hue: string, t: number): string {
  const hsl = hexToHsl(hue);
  if (!hsl) return hue;
  const [h, s, l] = hsl;
  const k = Math.min(1, Math.max(0, t));
  return hslToHex(h, s * (1 - k), l + k * (1 - l));
}

/** 두 "#rrggbb"의 RGB 선형 섞음(a → b로 t). 하나라도 형식 밖이면 a 그대로. */
export function mixHex(a: string, b: string, t: number): string {
  const p = parseHex(a), q = parseHex(b);
  if (!p || !q) return a;
  const k = Math.min(1, Math.max(0, t));
  const hex = (v: number) => Math.round(v).toString(16).padStart(2, "0");
  return `#${hex(p[0] + (q[0] - p[0]) * k)}${hex(p[1] + (q[1] - p[1]) * k)}${hex(p[2] + (q[2] - p[2]) * k)}`;
}

/** 팔레트에서 가장 차가운 색 — hue가 청(240°)에 가장 가까운 것(채도 0인 회색은 제외). 없으면 null. */
export function coldestHue(hues: readonly string[]): string | null {
  let best: string | null = null, bestD = Infinity;
  for (const c of hues) {
    const hsl = hexToHsl(c);
    if (!hsl || hsl[1] === 0) continue;
    const d = Math.abs(hsl[0] - 240);
    if (d < bestD) { bestD = d; best = c; }
  }
  return best;
}

/** 앵커 색의 빛 변주 정본 — 지도 별 아틀라스(star-render)의 ① 코어 · ② 중간 번짐 · ③ 바깥 번짐과 같은 값.
 *  잔여 회색은 지도처럼 코어를 더 희게·중간 채도를 덜. 점은 세 겹을 다(AnchorDot·띠 꼭지), 막대·테두리·칩 채움은 mid를 쓴다
 *  (11-14 사용자 "지도 별 색으로 맞춰 달라" — 다른 화면은 원색을 평평하게 칠해 지도의 빛과 따로 놀았다). 형식 밖 입력은 그대로 돌려준다. */
export function anchorInks(hue: string): { core: string; mid: string; glow: string } {
  const residual = hue === RESIDUAL_HUE;
  return {
    core: towardWhite(hue, residual ? LIGHT_RESIDUAL_CORE_WHITE : LIGHT_CORE_WHITE),
    mid: nebulaTint(hue, residual ? LIGHT_RESIDUAL_MID_SAT : LIGHT_MID_SAT, 0),
    glow: hue,
  };
}
