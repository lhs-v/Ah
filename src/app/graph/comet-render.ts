/**
 * 혜성 꼬리 렌더(지도 UX 스펙 2026-10-23 §4.2 혜성 — 혜성 v3 정식 "그 별이 움직이는 느낌") — 순수 캔버스 함수(react·DB 무의존, `"use client"` 없음).
 * graph3-client는 방향·길이·화면 밖 판정까지 하고(그래프·카메라를 아는 쪽) 꼬리 한 벌은 여기서 그린다. 머리(늘어난 코어·앞 점, 방향 없으면
 * 둥근 코마)는 star-render drawStar.
 *
 * 꼬리 = 번짐 꼬리(별의 ③ 칸을 꼬리 방향으로 겹쳐 찍기 — 가늘고 옅게, 머리 → 끝으로 COMET_FLOW_MS에 흐름) + 바로 뒤 자취(wake 스프라이트 1장, 고정) +
 * 흘러가는 매듭(② 칸, 꼬리 흐름과 같은 위상) + 스쳐 가는 먼지(머리 앞 보이지 않는 반원에서 나서 뒤로 지나가며 제 궤적을 긋는다 — 그래프 좌표 링 버퍼).
 * 전부 lighter. 오프스크린 잔상 레이어는 없다(배경과 대비돼 네모로 드러났다). 수치 fx-scale LIGHT_COMET_SMEAR_*·COMET_*, 시간 motion,
 * 순수 기하 src/graph/comet-geom.ts. 움직임 줄이기면 흐름 정지·먼지 없음.
 */
import {
  LIGHT_SPRITE_PX, LIGHT_OUTER_R, HALO_ALPHA_EPS, LIGHT_CORE_R, LIGHT_CORE_MAX_PX, LIGHT_CORE_FLAT, LIGHT_STOPS,
  LIGHT_COMET_SMEAR_N, LIGHT_COMET_SMEAR_WOBBLE, LIGHT_COMET_SMEAR_WOBBLE_STEP, LIGHT_COMET_SMEAR_HEAD0,
  COMET_CORE_MUL, COMET_FRONT_WHITE, COMET_WAKE_LEN, COMET_WAKE_W, COMET_WAKE_ALPHA, COMET_WAKE_WHITE,
  COMET_WAKE_SPRITE_W, COMET_WAKE_SPRITE_H, COMET_WAKE_BLUR_PX, COMET_KNOT_R,
  COMET_DUST_ALPHA, COMET_DUST_WHITE, COMET_DUST_TRAIL_N, COMET_DUST_LINE_W,
  smearDots, smearScale, lightSizeMul,
} from "@/graph/fx-scale";
import { cometFlow, cometKnots, cometDustCount, cometDust } from "@/graph/comet-geom";
import { towardWhite } from "@/graph/light-color";

/** 흰→투명 마스크 정지점(마스크 색은 화면에 안 나온다 — star-render 아틀라스와 같은 방식). */
const maskStop = (a: number) => `rgba(255,255,255,${a})`;

/** 혜성 스프라이트(hue별 캐시 — 매 프레임 그라데이션 없음): 앞 가장자리 점(코어 감쇠 모양, hue를 흰 쪽으로 COMET_FRONT_WHITE) ·
 *  자취(wake — 머리 쪽 전폭 → 끝 0으로 좁아지는 가는 띠, 알파 1 → 0, 가장자리 blur, hue를 흰 쪽으로 COMET_WAKE_WHITE) ·
 *  먼지 색(hue를 흰 쪽으로 COMET_DUST_WHITE). 위성 꼬리도 SAT_COLOR로 같은 자취를 쓴다. 지도 인스턴스 하나에 하나. */
export type CometSprites = {
  front: (hue: string) => HTMLCanvasElement;
  wake: (hue: string) => HTMLCanvasElement;
  dustInk: (hue: string) => string;
};
export function createCometSprites(): CometSprites {
  const fronts = new Map<string, HTMLCanvasElement>();
  const wakes = new Map<string, HTMLCanvasElement>();
  const inks = new Map<string, string>();
  const front = (hue: string): HTMLCanvasElement => {
    let c = fronts.get(hue);
    if (c) return c;
    const P = LIGHT_SPRITE_PX, h = P / 2;
    c = document.createElement("canvas");
    c.width = c.height = P;
    const g = c.getContext("2d")!;
    g.fillStyle = towardWhite(hue, COMET_FRONT_WHITE);
    g.fillRect(0, 0, P, P);
    g.globalCompositeOperation = "destination-in";
    const gr = g.createRadialGradient(h, h, 0, h, h, h - 1);
    for (let s = 0; s <= LIGHT_STOPS; s++) {
      const t = s / LIGHT_STOPS;
      gr.addColorStop(t, maskStop(t < LIGHT_CORE_FLAT ? 1 : (1 - t) / (1 - LIGHT_CORE_FLAT)));
    }
    g.fillStyle = gr;
    g.fillRect(0, 0, P, P);
    fronts.set(hue, c);
    return c;
  };
  const wake = (hue: string): HTMLCanvasElement => {
    let c = wakes.get(hue);
    if (c) return c;
    const W = COMET_WAKE_SPRITE_W, H = COMET_WAKE_SPRITE_H, m = COMET_WAKE_BLUR_PX * 2;
    c = document.createElement("canvas");
    c.width = W; c.height = H;
    const g = c.getContext("2d")!;
    g.filter = `blur(${COMET_WAKE_BLUR_PX}px)`;
    g.fillStyle = towardWhite(hue, COMET_WAKE_WHITE);
    g.beginPath();
    g.moveTo(0, m); g.lineTo(W, H / 2); g.lineTo(0, H - m);
    g.closePath();
    g.fill();
    g.filter = "none";
    g.globalCompositeOperation = "destination-in";
    const gr = g.createLinearGradient(0, 0, W, 0);
    gr.addColorStop(0, maskStop(1));
    gr.addColorStop(1, maskStop(0));
    g.fillStyle = gr;
    g.fillRect(0, 0, W, H);
    wakes.set(hue, c);
    return c;
  };
  const dustInk = (hue: string): string => {
    let s = inks.get(hue);
    if (s == null) { s = towardWhite(hue, COMET_DUST_WHITE); inks.set(hue, s); }
    return s;
  };
  return { front, wake, dustInk };
}

/** 자취 스프라이트를 (0, 0)에서 +x로 길이 len · 띠 폭 w(마름모 높이가 w로 오게 — blur 여백 보정)로. 합성·알파는 호출측. */
export function drawWake(ctx: CanvasRenderingContext2D, sprite: HTMLCanvasElement, len: number, w: number): void {
  if (!(len > 0) || !(w > 0)) return;
  const H = COMET_WAKE_SPRITE_H, band = H / (H - COMET_WAKE_BLUR_PX * 4);
  ctx.drawImage(sprite, 0, -(w * band) / 2, len, w * band);
}

/** 스쳐 가는 먼지 궤적 — 먼지 알(혜성 id × 알 번호)마다 최근 위치 COMET_DUST_TRAIL_N개 링 버퍼(**그래프 좌표** — 카메라가 움직이면 같이 움직인다).
 *  회차(cyc — 먼지가 다시 나면 바뀐다)가 바뀌면 비운다. 지도 인스턴스 하나에 하나. */
type DustTrail = { cyc: number; n: number; head: number; xs: Float64Array; ys: Float64Array };
export type CometDustTrails = Map<string, DustTrail>;
export function createCometDustTrails(): CometDustTrails {
  return new Map();
}

export type CometTailParams = {
  /** 머리 화면 좌표(device px) · 꼬리 방향 각(화면, rad) · 꼬리 길이(device px). */
  sx: number; sy: number; ang: number; len: number;
  /** ③ 바깥 번짐 반경의 기준 — 별 반지름(그래프 단위) × 그래프 단위 → device px 배율. */
  rW: number; toDev: number;
  /** 정규화 속도(0..1 — 먼지 알 수). */
  norm: number;
  /** 지금(ms) · 움직임 줄이기 · id 해시 위상(rad — 흐름 어긋남·흔들림) · id 해시 ±3(먼지 위상·자리) · 1 CSS px의 device px. */
  now: number; reduced: boolean; seed: number; drift: { dx: number; dy: number }; dpr: number;
  /** 혜성 별 id(먼지 궤적 버퍼 키) · 앵커 hue(자취·먼지 색 — 같은 hue의 변주). */
  id: string; hue: string;
  /** 별 크기 기준 줌(구도 카메라 §9 — star-render sizeRef와 같은 값). 없으면 지금 줌 기준. */
  sizeRef?: number | null;
};

/** 혜성 꼬리 하나 — 번짐 꼬리 → 자취(wake) → 매듭 → 스쳐 가는 먼지(자기 궤적 선). 전부 lighter, 전부 ctx에 직접.
 *  ctx 변환·상태는 save/restore로 되돌린다. drawImage = 번짐 ≤ N + 자취 1 + 매듭 ≤ KNOT_N · 선 = 먼지 ≤ N_MAX × (TRAIL_N − 1) 세그먼트. */
export function drawCometTail(
  ctx: CanvasRenderingContext2D, trails: CometDustTrails, atlas: HTMLCanvasElement, sprites: CometSprites, p: CometTailParams,
): void {
  const { sx, sy, ang, len: L } = p;
  const G = ctx.getTransform(); // 그래프 → device(먼지 궤적은 그래프 좌표로 저장)
  const Gi = G.inverse();
  const co = Math.cos(ang), si = Math.sin(ang);
  const gs = p.toDev / p.dpr; // 줌
  const size = p.sizeRef ? lightSizeMul(gs, p.sizeRef) : 1;
  const r3 = p.rW * size * LIGHT_OUTER_R * p.toDev; // ③ 반경(device px)
  const core = Math.min(p.rW * LIGHT_CORE_R, LIGHT_CORE_MAX_PX / (p.sizeRef ?? gs)) * size * p.toDev * COMET_CORE_MUL; // ① 코어 반경(device px) — star-render와 같은 규칙
  const flow = cometFlow(p.now, p.seed, p.reduced);
  const P = LIGHT_SPRITE_PX;
  // 번짐 점(smearDots — 흐름·페이드인·머리 밝힘). 머리 겹침 합 ≤ CAP 계수는 정지 배치로 재서 출렁이지 않게.
  const dots = smearDots(LIGHT_COMET_SMEAR_N, L, r3, flow);
  const k = smearScale(r3 * LIGHT_COMET_SMEAR_HEAD0, smearDots(LIGHT_COMET_SMEAR_N, L, r3));
  const wob = (i: number) => r3 * LIGHT_COMET_SMEAR_WOBBLE * Math.sin(i * LIGHT_COMET_SMEAR_WOBBLE_STEP + p.seed);
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.setTransform(co, si, -si, co, sx, sy); // 지역 x = 꼬리 방향
  dots.forEach((d, i) => {
    if (d.a * k <= HALO_ALPHA_EPS || !(d.r > 0)) return;
    ctx.globalAlpha = d.a * k;
    ctx.drawImage(atlas, 2 * P, 0, P, P, d.along - d.r, wob(i) - d.r, d.r * 2, d.r * 2);
  });
  // 자취(wake) — 코어 중심에서 꼬리 쪽으로 코어 × WAKE_LEN, 폭 코어 × WAKE_W → 0. 고정(흐름 없음) — 움직임의 "현재".
  ctx.globalAlpha = COMET_WAKE_ALPHA;
  drawWake(ctx, sprites.wake(p.hue), core * COMET_WAKE_LEN, core * COMET_WAKE_W);
  // 매듭 — 꼬리 흐름과 같은 위상(머리 → 끝), 등간격. 궤적 없음.
  const head0 = r3 * LIGHT_COMET_SMEAR_HEAD0, span = Math.max(0, L - head0);
  const R = r3 * COMET_KNOT_R;
  for (const { t, a } of cometKnots(flow)) {
    if (a <= HALO_ALPHA_EPS || !(R > 0)) continue;
    ctx.globalAlpha = a;
    ctx.drawImage(atlas, P, 0, P, P, head0 + t * span - R, -R, R * 2, R * 2);
  }
  // 스쳐 가는 먼지 — 머리 앞 보이지 않는 반원(③ × FROM, ±ARC_DEG) 위 한 점에서 나서 꼬리 축과 나란히 ③ × TO까지(comet-geom cometDust).
  //   궤적은 먼지 자신이 긋는다: 최근 위치 TRAIL_N개(그래프 좌표 링 버퍼)를 잇는 1 CSS px 선, 세그먼트 알파 = 최신 쪽 DUST_ALPHA → 가장 오래된 쪽 0
  //   선형(× 수명 페이드 1 − a), round cap. 다시 나면(회차가 바뀌면) 버퍼를 비운다.
  const count = cometDustCount(p.norm, p.reduced);
  if (count > 0) {
    const N = COMET_DUST_TRAIL_N;
    const s = p.dpr * COMET_DUST_LINE_W; // 1 CSS px
    const ink = sprites.dustInk(p.hue);
    ctx.setTransform(1, 0, 0, 1, 0, 0); // device px — 궤적 점은 그래프 → device로 바꿔 긋는다
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    ctx.lineWidth = s;
    ctx.lineCap = "round";
    const devX = (gx: number, gy: number) => G.a * gx + G.c * gy + G.e;
    const devY = (gx: number, gy: number) => G.b * gx + G.d * gy + G.f;
    for (let q = 0; q < count; q++) {
      const { a, cyc, x: lx, y: ly } = cometDust(q, count, p.now, p.drift, r3);
      const dx = sx + lx * co - ly * si, dy = sy + lx * si + ly * co; // 지금 자리(device)
      const key = `${p.id}|${q}`;
      let tr = trails.get(key);
      if (!tr) { tr = { cyc, n: 0, head: 0, xs: new Float64Array(N), ys: new Float64Array(N) }; trails.set(key, tr); }
      if (tr.cyc !== cyc) { tr.cyc = cyc; tr.n = 0; tr.head = 0; }
      tr.xs[tr.head] = Gi.a * dx + Gi.c * dy + Gi.e; // 그래프 좌표로 저장
      tr.ys[tr.head] = Gi.b * dx + Gi.d * dy + Gi.f;
      tr.head = (tr.head + 1) % N;
      tr.n = Math.min(N, tr.n + 1);
      const life = COMET_DUST_ALPHA * (1 - a);
      if (tr.n === 1) {
        ctx.globalAlpha = life;
        ctx.fillRect(dx - s / 2, dy - s / 2, s, s);
        continue;
      }
      // 점 나이 g(0 = 최신 … N − 1 = 가장 오래된) → 무게 1 − g/(N − 1). 세그먼트 알파 = 두 끝 무게의 평균 × life.
      for (let g = 0; g < tr.n - 1; g++) {
        const i1 = (tr.head - 1 - g + 2 * N) % N, i0 = (tr.head - 2 - g + 2 * N) % N;
        const w = 1 - (g + 0.5) / (N - 1);
        if (life * w <= HALO_ALPHA_EPS) continue;
        ctx.globalAlpha = life * w;
        ctx.beginPath();
        ctx.moveTo(devX(tr.xs[i1], tr.ys[i1]), devY(tr.xs[i1], tr.ys[i1]));
        ctx.lineTo(devX(tr.xs[i0], tr.ys[i0]), devY(tr.xs[i0], tr.ys[i0]));
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}
