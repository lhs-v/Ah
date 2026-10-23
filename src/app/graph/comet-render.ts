/**
 * 혜성 꼬리 렌더(지도 UX 스펙 2026-10-23 §4.2 혜성 · §7.1 R16) — 순수 캔버스 함수(react·DB 무의존, `"use client"` 없음). graph3-client는
 * 방향·길이·화면 밖 판정까지 하고(그래프·카메라를 아는 쪽) 꼬리 한 벌은 여기서 그린다. 코마(별 쪽 확대·숨·활꼴)는 star-render drawStar.
 *
 * 꼬리 = 번짐: 별의 ③ 바깥 번짐 칸(같은 앵커 hue)을 꼬리 방향으로 등간격 겹쳐 찍는다(띠 스프라이트는 "꼬깔콘"으로 읽혀 걷었다).
 * 먼지(N = LIGHT_COMET_SMEAR_DUST_N, 끝으로 갈수록 배경 회전 방향으로 휨 · 이온에서 COMET_DUST_TAIL_SPLIT_DEG 벌어짐) 먼저, 이온(N = LIGHT_COMET_SMEAR_N, 곧게)
 * 위에. 점들은 머리 → 끝으로 COMET_FLOW_MS에 한 바퀴 흐른다(끝에서 사라지고 머리에서 새로 난다 — 움직이는 착시, 움직임 줄이기면 정지).
 * 점마다 수직 흔들림(id 해시 고정 — 직선 가장자리 없이). 머리 겹침 합 ≤ LIGHT_COMET_SMEAR_CAP(smearScale — 정지 배치로 재서 출렁이지 않게).
 * 먼지 입자(1px, 혜성색)는 먼지 꼬리 안에서 LONG에 한 번 머리 → 끝으로 흘러가며 사라진다(총량 상한은 호출측 예산).
 * 다음 묶음(혜성 재작업 — 스펙 §6)에서 이 파일만 바뀌도록 경계를 둔다: 입력 = 머리 화면 좌표·꼬리 각·길이, 출력 = 쓴 입자 수.
 *
 * 혜성 v3 시안(`?comet=v3` — "그 별이 움직이는 느낌", 아래 drawComet3·createComet3Sprites·createCometDustTrails): 번짐 꼬리(가늘고 옅게) +
 * 바로 뒤 자취(wake 스프라이트 1장) + 흘러가는 매듭 + 스쳐 가는 먼지(자기 궤적 선 — 그래프 좌표 링 버퍼). 오프스크린 잔상 레이어는 걷었다
 * (배경과 대비돼 네모로 드러났다). 머리(늘어난 코어·앞 점)는 star-render drawStar.
 * 수치 fx-scale COMET3_*, 시간 motion COMET_FLOW_MS·COMET_DUST_PASS_MS. 먼지 꼬리·먼지 입자(위)는 v3에 없다.
 */
import {
  LIGHT_SPRITE_PX, LIGHT_OUTER_R, HALO_ALPHA_EPS, LIGHT_CORE_R, LIGHT_CORE_MAX_PX, LIGHT_CORE_FLAT, LIGHT_STOPS,
  LIGHT_COMET_SMEAR_N, LIGHT_COMET_SMEAR_DUST_N, LIGHT_COMET_SMEAR_DUST_R, LIGHT_COMET_SMEAR_DUST_ALPHA, LIGHT_COMET_SMEAR_DUST_LEN,
  LIGHT_COMET_SMEAR_WOBBLE, LIGHT_COMET_SMEAR_WOBBLE_STEP, LIGHT_COMET_SMEAR_HEAD0, LIGHT_COMET_ION_ALPHA_MUL, LIGHT_COMET_SMEAR_ALPHA,
  LIGHT_COMET_DUST_WIDTH, LIGHT_COMET_DUST_MIN, COMET_DUST_SPEED, COMET_DUST_SPREAD, COMET_DUST_TAIL_SPLIT_DEG,
  COMET3_CORE_MUL, COMET3_FRONT_WHITE, COMET3_WAKE_LEN, COMET3_WAKE_W, COMET3_WAKE_ALPHA, COMET3_WAKE_WHITE,
  COMET3_WAKE_SPRITE_W, COMET3_WAKE_SPRITE_H, COMET3_WAKE_BLUR_PX, COMET3_SMEAR_R0, COMET3_SMEAR_R_SLOPE, COMET3_SMEAR_ALPHA,
  COMET3_KNOT_N, COMET3_KNOT_R, COMET3_KNOT_ALPHA, COMET3_KNOT_FADE_IN,
  COMET3_DUST_FROM, COMET3_DUST_TO, COMET3_DUST_ARC_DEG, COMET3_DUST_ALPHA, COMET3_DUST_MIN, COMET3_DUST_MAX,
  COMET3_DUST_WHITE, COMET3_DUST_TRAIL_N, COMET3_DUST_LINE_W,
  smearDots, smearScale, type SmearDot,
} from "@/graph/fx-scale";
import { MOTION, BG_ROT_RATE, COMET_FLOW_MS, COMET_DUST_PASS_MS } from "@/graph/motion";
import { towardWhite } from "@/graph/light-color";
import { cometColor, COMET_DUST_ALPHA, COMET_TAIL_BEND } from "./comet-color";

const COMET_FULL = cometColor(1);
/** 먼지 입자 흩뿌림 해시 상수(결정적 — 같은 혜성은 늘 같은 자리). */
const DUST_HASH = 12.9898;

export type CometTailParams = {
  /** 머리 화면 좌표(device px) · 꼬리 방향 각(화면, rad) · 꼬리 길이(device px). */
  sx: number; sy: number; ang: number; len: number;
  /** ③ 바깥 번짐 반경의 기준 — 별 반지름(그래프 단위) × 그래프 단위 → device px 배율. */
  rW: number; toDev: number;
  /** 정규화 속도(0..1 — 먼지 입자 수). */
  norm: number;
  /** 지금(ms) · 움직임 줄이기 · id 해시 위상(rad — 흐름 어긋남·흔들림) · id 해시 ±3(입자 위상·흩뿌림) · 1 CSS px의 device px. */
  now: number; reduced: boolean; seed: number; drift: { dx: number; dy: number }; dpr: number;
  /** 이 혜성이 쓸 수 있는 먼지 입자 수(호출측 총량 상한에서 남은 것). */
  dustBudget: number;
};

/** 혜성 꼬리 하나(번짐 먼지 → 번짐 이온 → 먼지 입자). 합성은 lighter. ctx 변환·상태는 save/restore로 되돌린다. 반환 = 쓴 먼지 입자 수. */
export function drawCometTail(ctx: CanvasRenderingContext2D, atlas: HTMLCanvasElement, p: CometTailParams): number {
  const { sx, sy, ang, len: L } = p;
  const bend = COMET_TAIL_BEND * Math.sign(BG_ROT_RATE);
  const split = (COMET_DUST_TAIL_SPLIT_DEG * Math.PI / 180) * Math.sign(BG_ROT_RATE); // 먼지 꼬리가 이온에서 벌어지는 각(회전 방향 = 지역 +y 쪽)
  const r3 = p.rW * LIGHT_OUTER_R * p.toDev; // ③ 반경(device px)
  const Ld = L * LIGHT_COMET_SMEAR_DUST_LEN, W = r3 * LIGHT_COMET_DUST_WIDTH;
  const flow = p.reduced ? 0 : (((p.now % COMET_FLOW_MS) / COMET_FLOW_MS + p.seed / (2 * Math.PI)) % 1);
  const ion = smearDots(LIGHT_COMET_SMEAR_N, L, r3, 1, LIGHT_COMET_ION_ALPHA_MUL, flow);
  const dust = smearDots(LIGHT_COMET_SMEAR_DUST_N, Ld, r3, LIGHT_COMET_SMEAR_DUST_R, LIGHT_COMET_SMEAR_DUST_ALPHA, flow);
  const k = smearScale(r3 * LIGHT_COMET_SMEAR_HEAD0,
    smearDots(LIGHT_COMET_SMEAR_N, L, r3, 1, LIGHT_COMET_ION_ALPHA_MUL),
    smearDots(LIGHT_COMET_SMEAR_DUST_N, Ld, r3, LIGHT_COMET_SMEAR_DUST_R, LIGHT_COMET_SMEAR_DUST_ALPHA));
  const P = LIGHT_SPRITE_PX;
  const wob = (i: number) => r3 * LIGHT_COMET_SMEAR_WOBBLE * Math.sin(i * LIGHT_COMET_SMEAR_WOBBLE_STEP + p.seed);
  const dustFrame = () => ctx.setTransform(Math.cos(ang + split), Math.sin(ang + split), -Math.sin(ang + split), Math.cos(ang + split), sx, sy);
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  // 지역 x = 꼬리 방향, +y = 수직(회전 방향 접선). 번짐 점은 정원.
  dustFrame();
  dust.forEach((d, i) => {
    if (d.a * k <= HALO_ALPHA_EPS || !(d.r > 0)) return;
    ctx.globalAlpha = d.a * k;
    ctx.drawImage(atlas, 2 * P, 0, P, P, d.along - d.r, bend * W * d.t * d.t + wob(i) - d.r, d.r * 2, d.r * 2);
  });
  ctx.setTransform(Math.cos(ang), Math.sin(ang), -Math.sin(ang), Math.cos(ang), sx, sy);
  ion.forEach((d, i) => {
    if (d.a * k <= HALO_ALPHA_EPS || !(d.r > 0)) return;
    ctx.globalAlpha = d.a * k;
    ctx.drawImage(atlas, 2 * P, 0, P, P, d.along - d.r, wob(i) - d.r, d.r * 2, d.r * 2);
  });
  // 먼지 입자 — 먼지 꼬리 안(휜 중심선 기준, 그 자리 남은 반폭의 COMET_DUST_SPREAD 안). 나이 = 진행 비율(LONG에 한 번), 위상 = id 해시.
  const count = Math.max(0, Math.min(p.dustBudget, LIGHT_COMET_DUST_MIN + Math.round(COMET_DUST_SPEED * p.norm)));
  if (count > 0) {
    dustFrame();
    ctx.fillStyle = COMET_FULL;
    const s = p.dpr; // 1 CSS px
    for (let q = 0; q < count; q++) {
      const a = (((p.now / MOTION.LONG) + q / count + (p.drift.dx + 3) / 6) % 1 + 1) % 1;
      const ly = bend * W * a * a + Math.sin(q * DUST_HASH + p.drift.dy) * (W / 2) * (1 - a) * COMET_DUST_SPREAD;
      ctx.globalAlpha = COMET_DUST_ALPHA * (1 - a);
      ctx.fillRect(a * Ld - s / 2, ly - s / 2, s, s);
    }
  }
  ctx.restore();
  return count;
}

// ── 혜성 v3 시안(`?comet=v3`) ──────────────────────────────────────────────────────────────────────────────────

/** 스쳐 가는 먼지 — 지날 때마다 다른 수직 자리를 고르는 해시 상수(회차 × 이 값 + 알 번호). */
const DUST_CYC_HASH = 7.31;
/** 흰→투명 마스크 정지점(마스크 색은 화면에 안 나온다 — star-render 아틀라스와 같은 방식). */
const maskStop = (a: number) => `rgba(255,255,255,${a})`;

/** v3 스프라이트(hue별 캐시 — 매 프레임 그라데이션 없음): 앞 가장자리 점(코어 감쇠 모양, hue를 흰 쪽으로 COMET3_FRONT_WHITE) ·
 *  자취(wake — 머리 쪽 전폭 → 끝 0으로 좁아지는 가는 띠, 알파 1 → 0, 가장자리 blur, hue를 흰 쪽으로 COMET3_WAKE_WHITE) ·
 *  먼지 색(hue를 흰 쪽으로 COMET3_DUST_WHITE). 위성 꼬리도 SAT_COLOR로 같은 자취를 쓴다. */
export type Comet3Sprites = {
  front: (hue: string) => HTMLCanvasElement;
  wake: (hue: string) => HTMLCanvasElement;
  dustInk: (hue: string) => string;
};
export function createComet3Sprites(): Comet3Sprites {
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
    g.fillStyle = towardWhite(hue, COMET3_FRONT_WHITE);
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
    const W = COMET3_WAKE_SPRITE_W, H = COMET3_WAKE_SPRITE_H, m = COMET3_WAKE_BLUR_PX * 2;
    c = document.createElement("canvas");
    c.width = W; c.height = H;
    const g = c.getContext("2d")!;
    g.filter = `blur(${COMET3_WAKE_BLUR_PX}px)`;
    g.fillStyle = towardWhite(hue, COMET3_WAKE_WHITE);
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
    if (s == null) { s = towardWhite(hue, COMET3_DUST_WHITE); inks.set(hue, s); }
    return s;
  };
  return { front, wake, dustInk };
}

/** 자취 스프라이트를 (0, 0)에서 +x로 길이 len · 띠 폭 w(마름모 높이가 w로 오게 — blur 여백 보정)로. 합성·알파는 호출측. */
export function drawWake(ctx: CanvasRenderingContext2D, sprite: HTMLCanvasElement, len: number, w: number): void {
  if (!(len > 0) || !(w > 0)) return;
  const H = COMET3_WAKE_SPRITE_H, band = H / (H - COMET3_WAKE_BLUR_PX * 4);
  ctx.drawImage(sprite, 0, -(w * band) / 2, len, w * band);
}

/** 스쳐 가는 먼지 궤적 — 먼지 알(혜성 id × 알 번호)마다 최근 위치 COMET3_DUST_TRAIL_N개 링 버퍼(**그래프 좌표** — 카메라가 움직이면 같이 움직인다).
 *  회차(cyc — 먼지가 다시 나면 바뀐다)가 바뀌면 비운다. 오프스크린 잔상 레이어는 없다(배경과 대비돼 네모로 드러났다 — 사용자 폴드 피드백). */
type DustTrail = { cyc: number; n: number; head: number; xs: Float64Array; ys: Float64Array };
export type CometDustTrails = Map<string, DustTrail>;
export function createCometDustTrails(): CometDustTrails {
  return new Map();
}

export type Comet3Params = CometTailParams & {
  /** 혜성 별 id(먼지 궤적 버퍼 키) · 앵커 hue(자취·먼지 색 — 같은 hue의 변주). */
  id: string; hue: string;
};

/** 혜성 v3 꼬리 하나 — 번짐 꼬리(가늘고 옅게) → 자취(wake) → 매듭 → 스쳐 가는 먼지(자기 궤적 선). 전부 lighter, 전부 ctx에 직접.
 *  ctx 변환·상태는 save/restore로 되돌린다. 반환 = 쓴 먼지 알 수(호출측 총량 상한 COMET_DUST_CAP).
 *  drawImage = 번짐 ≤ N + 자취 1 + 매듭 ≤ KNOT_N · 선 = 먼지 ≤ DUST_MAX × (TRAIL_N − 1) 세그먼트. */
export function drawComet3(
  ctx: CanvasRenderingContext2D, trails: CometDustTrails, atlas: HTMLCanvasElement, sprites: Comet3Sprites, p: Comet3Params,
): number {
  const { sx, sy, ang, len: L } = p;
  const G = ctx.getTransform(); // 그래프 → device(먼지 궤적은 그래프 좌표로 저장)
  const Gi = G.inverse();
  const co = Math.cos(ang), si = Math.sin(ang);
  const r3 = p.rW * LIGHT_OUTER_R * p.toDev; // ③ 반경(device px)
  const core = Math.min(p.rW * LIGHT_CORE_R * p.toDev, LIGHT_CORE_MAX_PX * p.dpr) * COMET3_CORE_MUL; // ① 코어 반경(device px)
  const flow = p.reduced ? 0 : (((p.now % COMET_FLOW_MS) / COMET_FLOW_MS + p.seed / (2 * Math.PI)) % 1);
  const P = LIGHT_SPRITE_PX;
  // 번짐 점 — smearDots(흐름·페이드인·머리 밝힘 그대로)에 반지름만 ③ × (R0 − R_SLOPE·t)로, 알파는 COMET3_SMEAR_ALPHA 기준.
  const aMul = COMET3_SMEAR_ALPHA / LIGHT_COMET_SMEAR_ALPHA;
  const dots3 = (phase: number): SmearDot[] =>
    smearDots(LIGHT_COMET_SMEAR_N, L, r3, 1, aMul, phase).map((d) => ({ ...d, r: r3 * (COMET3_SMEAR_R0 - COMET3_SMEAR_R_SLOPE * d.t) }));
  const dots = dots3(flow);
  const k = smearScale(r3 * LIGHT_COMET_SMEAR_HEAD0, dots3(0));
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
  ctx.globalAlpha = COMET3_WAKE_ALPHA;
  drawWake(ctx, sprites.wake(p.hue), core * COMET3_WAKE_LEN, core * COMET3_WAKE_W);
  // 매듭 — 꼬리 흐름과 같은 위상(머리 → 끝), 등간격. 궤적 없음.
  const head0 = r3 * LIGHT_COMET_SMEAR_HEAD0, span = Math.max(0, L - head0);
  const R = r3 * COMET3_KNOT_R;
  for (let j = 0; j < COMET3_KNOT_N; j++) {
    const t = (((j / COMET3_KNOT_N + flow) % 1) + 1) % 1;
    const a = COMET3_KNOT_ALPHA * Math.min(1, t / COMET3_KNOT_FADE_IN) * (1 - t);
    if (a <= HALO_ALPHA_EPS || !(R > 0)) continue;
    ctx.globalAlpha = a;
    ctx.drawImage(atlas, P, 0, P, P, head0 + t * span - R, -R, R * 2, R * 2);
  }
  // 스쳐 가는 먼지 — 머리 앞 ③ × FROM에서 꼬리 쪽 ③ × TO까지, 수명 COMET_DUST_PASS_MS. 지날 때마다 수직 자리(±③ × SPREAD)가 바뀐다.
  //   궤적은 먼지 자신이 긋는다: 최근 위치 TRAIL_N개(그래프 좌표 링 버퍼)를 잇는 1 CSS px 선, 세그먼트 알파 = 최신 쪽 DUST_ALPHA → 가장 오래된 쪽 0
  //   선형(× 수명 페이드 1 − a), round cap. 다시 나면(회차가 바뀌면) 버퍼를 비운다.
  const count = p.reduced ? 0 : Math.max(0, Math.min(p.dustBudget, COMET3_DUST_MAX,
    COMET3_DUST_MIN + Math.round((COMET3_DUST_MAX - COMET3_DUST_MIN) * p.norm)));
  if (count > 0) {
    const N = COMET3_DUST_TRAIL_N;
    // 시작 자리 = 머리 앞 보이지 않는 반원(반지름 ③ × FROM) 위의 한 점(각도 ±ARC_DEG, 회차마다 해시) — 거기서 꼬리 축과 나란히 뒤로 간다
    //   (사용자 폴드 피드백: 직선 출발선 대신 반원, 더 당겨서, 산만하지 않게).
    const arc = (COMET3_DUST_ARC_DEG * Math.PI) / 180;
    const s = p.dpr * COMET3_DUST_LINE_W; // 1 CSS px
    const ink = sprites.dustInk(p.hue);
    ctx.setTransform(1, 0, 0, 1, 0, 0); // device px — 궤적 점은 그래프 → device로 바꿔 긋는다
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    ctx.lineWidth = s;
    ctx.lineCap = "round";
    const devX = (gx: number, gy: number) => G.a * gx + G.c * gy + G.e;
    const devY = (gx: number, gy: number) => G.b * gx + G.d * gy + G.f;
    for (let q = 0; q < count; q++) {
      const u = p.now / COMET_DUST_PASS_MS + q / count + (p.drift.dx + 3) / 6;
      const a = ((u % 1) + 1) % 1, cyc = Math.floor(u);
      const th = Math.sin((cyc * DUST_CYC_HASH + q) * DUST_HASH + p.drift.dy) * arc; // 반원 위 각도(앞 방향 기준 ±ARC_DEG)
      const x0 = -COMET3_DUST_FROM * r3 * Math.cos(th), run = (COMET3_DUST_TO + COMET3_DUST_FROM * Math.cos(th)) * r3;
      const lx = x0 + a * run;
      const ly = COMET3_DUST_FROM * r3 * Math.sin(th);
      const dx = sx + lx * co - ly * si, dy = sy + lx * si + ly * co; // 지금 자리(device)
      const key = `${p.id}|${q}`;
      let tr = trails.get(key);
      if (!tr) { tr = { cyc, n: 0, head: 0, xs: new Float64Array(N), ys: new Float64Array(N) }; trails.set(key, tr); }
      if (tr.cyc !== cyc) { tr.cyc = cyc; tr.n = 0; tr.head = 0; }
      tr.xs[tr.head] = Gi.a * dx + Gi.c * dy + Gi.e; // 그래프 좌표로 저장
      tr.ys[tr.head] = Gi.b * dx + Gi.d * dy + Gi.f;
      tr.head = (tr.head + 1) % N;
      tr.n = Math.min(N, tr.n + 1);
      const life = COMET3_DUST_ALPHA * (1 - a);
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
  return count;
}
