/**
 * 성운(지도 UX 스펙 2026-10-23 §2 첫 화면 = overview) — 앵커별 별 밀도를 가우시안으로 번진 옅은 안개. 순수 모듈(DB·react·DOM 무의존).
 *
 * 그래프 좌표계의 정사각 격자(size×size)에 앵커마다 별을 한 점씩 쌓고(쌍선형 분배) 분리 가우시안으로 번진 뒤,
 * 앵커 hue 층을 알파 합성(source-over)한 RGBA 한 장을 낸다. 층 알파 = alphaMax × (그 앵커 밀도 / 전체 밀도 최댓값)이라
 * 층을 다 겹쳐도 합성 알파 ≤ alphaMax다(1 − Π(1 − aᵢ) ≤ Σaᵢ). 색은 앵커 팔레트 hue뿐(새 색 없음 — 겹친 자리는 합성의 결과).
 * 호출측은 hue를 nebulaTint(채도 ↓·명도 ↑ — 같은 hue의 변주)로 넘겨 별과 구분한다(혜성 2묶음 E).
 * 잔여(어느 앵커에도 미달)는 호출측이 넣지 않는다.
 *
 * 화면 쪽(graph3-client)은 이 RGBA를 오프스크린 캔버스 1장에 한 번 굽고(배치·앵커가 바뀔 때만), 매 프레임 카메라 변환으로 drawImage한다.
 */

export type NebulaStar = { x: number; y: number; hue: string };
export type NebulaBake = {
  /** RGBA(straight alpha) size×size. */
  data: Uint8ClampedArray;
  size: number;
  /** 격자 왼쪽 위의 그래프 좌표와 한 변 길이(그래프 단위). */
  minX: number; minY: number; span: number;
};

/** "#rrggbb" → [r,g,b]. 형식 밖이면 null(그 별은 안개에 넣지 않는다 — 색을 지어내지 않는다). */
export function parseHex(hue: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hue.trim());
  if (!m) return null;
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/** 성운 색(혜성 2묶음 E — 별과 구분): "#rrggbb"를 hsl로 바꿔 채도 × satMul · 명도 + lightAdd(0..1로 자름)한 같은 hue의 변주를
 *  "#rrggbb"로. 형식 밖이면 입력 그대로(parseHex가 걸러 안개에 넣지 않는다 — 색을 지어내지 않는다). */
export function nebulaTint(hue: string, satMul: number, lightAdd: number): string {
  const hsl = hexToHsl(hue);
  if (!hsl) return hue;
  const [h, s, l] = hsl;
  return hslToHex(h, Math.min(1, Math.max(0, s * satMul)), Math.min(1, Math.max(0, l + lightAdd)));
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

// ── 별 = 점광원 시안(`?stars=light`)의 색 변주 — 전부 같은 hue의 hsl 변주·두 기존 색의 섞음(새 색 아님) ───────────────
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

/** 1차원 가우시안 커널(반경 ceil(3σ), 합 1). */
function kernel(sigma: number): Float32Array {
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float32Array(r * 2 + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); k[i + r] = v; s += v; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  return k;
}

/** 분리 가우시안(가로 → 세로), 가장자리는 0으로 본다. */
function blur(src: Float32Array, size: number, k: Float32Array): Float32Array {
  const r = (k.length - 1) / 2;
  const tmp = new Float32Array(size * size);
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let s = 0;
      for (let i = -r; i <= r; i++) { const xx = x + i; if (xx >= 0 && xx < size) s += src[y * size + xx] * k[i + r]; }
      tmp[y * size + x] = s;
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let s = 0;
      for (let i = -r; i <= r; i++) { const yy = y + i; if (yy >= 0 && yy < size) s += tmp[yy * size + x] * k[i + r]; }
      out[y * size + x] = s;
    }
  }
  return out;
}

/** 성운 한 장 굽기. sigmaFrac = 가우시안 σ / 별 범위 한 변(그래프 단위 비율), 격자 가장자리는 3σ 여유.
 *  별이 없으면 null. hue 순서는 처음 나온 순(같은 입력 → 같은 합성 순서 → 같은 그림). */
export function bakeNebula(stars: readonly NebulaStar[], opts: { size: number; sigmaFrac: number; alphaMax: number }): NebulaBake | null {
  const pts = stars.flatMap((s) => {
    const rgb = parseHex(s.hue);
    return rgb && Number.isFinite(s.x) && Number.isFinite(s.y) ? [{ ...s, rgb }] : [];
  });
  if (pts.length === 0) return null;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
  const extent = Math.max(x1 - x0, y1 - y0, 1);
  const sigmaG = extent * opts.sigmaFrac;
  const span = extent + sigmaG * 6;
  const minX = (x0 + x1) / 2 - span / 2, minY = (y0 + y1) / 2 - span / 2;
  const { size } = opts;
  const cell = span / size;
  // 앵커(hue)별 밀도 격자 — 쌍선형 분배(셀 중심 기준).
  const layers = new Map<string, { rgb: [number, number, number]; d: Float32Array }>();
  for (const p of pts) {
    let L = layers.get(p.hue);
    if (!L) { L = { rgb: p.rgb, d: new Float32Array(size * size) }; layers.set(p.hue, L); }
    const gx = (p.x - minX) / cell - 0.5, gy = (p.y - minY) / cell - 0.5;
    const ix = Math.floor(gx), iy = Math.floor(gy), fx = gx - ix, fy = gy - iy;
    const put = (x: number, y: number, w: number) => { if (x >= 0 && y >= 0 && x < size && y < size) L!.d[y * size + x] += w; };
    put(ix, iy, (1 - fx) * (1 - fy)); put(ix + 1, iy, fx * (1 - fy)); put(ix, iy + 1, (1 - fx) * fy); put(ix + 1, iy + 1, fx * fy);
  }
  const k = kernel(Math.max(0.5, sigmaG / cell));
  const blurred = [...layers.values()].map((L) => ({ rgb: L.rgb, d: blur(L.d, size, k) }));
  let maxTotal = 0;
  for (let i = 0; i < size * size; i++) {
    let t = 0;
    for (const L of blurred) t += L.d[i];
    if (t > maxTotal) maxTotal = t;
  }
  const data = new Uint8ClampedArray(size * size * 4);
  if (maxTotal <= 0) return { data, size, minX, minY, span };
  for (let i = 0; i < size * size; i++) {
    // straight-alpha source-over 합성: 층을 순서대로 위에 얹는다.
    let a = 0, r = 0, g = 0, b = 0;
    for (const L of blurred) {
      const la = (opts.alphaMax * L.d[i]) / maxTotal;
      if (la <= 0) continue;
      const na = la + a * (1 - la);
      r = (L.rgb[0] * la + r * a * (1 - la)) / na;
      g = (L.rgb[1] * la + g * a * (1 - la)) / na;
      b = (L.rgb[2] * la + b * a * (1 - la)) / na;
      a = na;
    }
    data[i * 4] = r; data[i * 4 + 1] = g; data[i * 4 + 2] = b; data[i * 4 + 3] = a * 255;
  }
  return { data, size, minX, minY, span };
}
