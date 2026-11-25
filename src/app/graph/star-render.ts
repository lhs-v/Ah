/**
 * 별 렌더(지도 UX 스펙 2026-10-23 §4.2 별 — 별 = 점광원) — 순수 캔버스 함수(react·DB 무의존, `"use client"` 없음). graph3-client는 부르기만 한다.
 *
 * 별은 가장자리 또렷한 원이 아니라 세 겹의 빛이다: ③ 바깥 번짐(hue) → ② 중간 번짐(hue 채도 ↓, 가우시안) → ① 코어(hue를 흰색 쪽으로).
 * 전부 `lighter`·stroke 없음. 인용 수(반지름 r)는 ②③의 반경·알파(lightSpread)에 — 코어는 r × LIGHT_CORE_R에 화면 상한 LIGHT_CORE_MAX_PX.
 * 세 겹은 (색별) 아틀라스 한 장(가로 3칸 × LIGHT_SPRITE_PX)에 한 번 굽고 칸마다 drawImage(스케일·알파)만 — 매 프레임 그라데이션 없음.
 * 수치 정본 fx-scale(LIGHT_*), 색 변주 정본 light-color, 떨림·글린트 계산 scintillation. 새 색 없음(같은 hue의 변주·역할색 교차만).
 */
import {
  LIGHT_SPRITE_PX, LIGHT_CORE_FLAT, LIGHT_MID_SIGMA, LIGHT_STOPS, LIGHT_CORE_R, LIGHT_CORE_MAX_PX,
  LIGHT_MID_R, LIGHT_MID_ALPHA, LIGHT_OUTER_R, LIGHT_OUTER_ALPHA, LIGHT_INFLUENCE_ADD, lightSpread,
  LIGHT_RESIDUAL_CORE_R, LIGHT_RESIDUAL_CORE_MAX_PX, LIGHT_RESIDUAL_RING_W, LIGHT_BIBLIO_K,
  LIGHT_SELECT_RING_W, LIGHT_SELECT_RING_ALPHA,
  LIGHT_COMA_CORE_MUL, LIGHT_COMA_MID_MUL, LIGHT_COMA_OUTER_MUL, LIGHT_CST_MID_MUL, LIGHT_CST_OUTER_MUL, LIGHT_CST_CORE_MUL,
  LIGHT_SPIKE_W, LIGHT_SPIKE_LEN_LONG, LIGHT_SPIKE_LEN_SHORT, LIGHT_SPIKE_ALPHA, LIGHT_SPIKE_SPRITE_W, LIGHT_SPIKE_SPRITE_H,
  COMET_CORE_MUL, COMET_CORE_STRETCH, COMET_CORE_SHIFT, COMET_MID_MUL, COMET_OUTER_MUL,
  COMET_FRONT_AT, COMET_FRONT_R, COMET_FRONT_ALPHA,
  HALO_ALPHA_EPS, HALO_MY_SKY, HALO_CAUGHT, SPIKE_BLUR_PX, lightSizeMul, type SpikeTier,
} from "@/graph/fx-scale";
import { anchorInks } from "@/graph/light-color";
import { scintOf, twinkleAt, type Scint, type Twinkle } from "@/graph/scintillation";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";

/** 색별 스프라이트 둘 — 아틀라스(①②③ 가로 3칸)·빛살 막대. 캐시는 이 객체 안(지도 인스턴스 하나에 하나). */
export type StarSprites = { atlas: (hue: string) => HTMLCanvasElement; spike: (hue: string) => HTMLCanvasElement };

/** 아틀라스: 칸마다 알파 1 기준(그릴 때 globalAlpha·크기만 바꾼다). 칸 그라데이션 반경 = 반 변 − 1(이웃 칸으로 번지지 않게).
 *  ① 평탄한 중심(LIGHT_CORE_FLAT까지 1) + 부드러운 가장자리 · ② 가우시안(σ = 반경 × LIGHT_MID_SIGMA) · ③ (1 − t)². 잔여(회색) 별은 코어 흰 쪽·중간 채도가
 *  _RESIDUAL 값(회색은 흰 쪽을 줄여도 앵커 구분이 생기지 않는다).
 *  빛살 막대: 중심이 가장 넓은 마름모(위아래 여백 = blur 자리)를 hue로 채워 blur, 가로 그라데이션 마스크(중심 1 → 양 끝 0). */
export function createStarSprites(): StarSprites {
  const atlases = new Map<string, HTMLCanvasElement>();
  const spikes = new Map<string, HTMLCanvasElement>();
  const atlas = (hue: string): HTMLCanvasElement => {
    let c = atlases.get(hue);
    if (c) return c;
    const P = LIGHT_SPRITE_PX, h = P / 2;
    c = document.createElement("canvas");
    c.width = P * 3; c.height = P;
    const g = c.getContext("2d")!;
    // 코어·중간 색 = 앵커 색 정본(light-color anchorInks — 띠 꼭지·화면 곳곳의 앵커 점과 같은 값).
    const ink = anchorInks(hue);
    const cells: [string, (t: number) => number][] = [
      [ink.core, (t) => (t < LIGHT_CORE_FLAT ? 1 : (1 - t) / (1 - LIGHT_CORE_FLAT))],
      [ink.mid, (t) => (t >= 1 ? 0 : Math.exp(-(t * t) / (2 * LIGHT_MID_SIGMA * LIGHT_MID_SIGMA)))],
      [hue, (t) => (1 - t) * (1 - t)],
    ];
    cells.forEach(([color, fall], i) => {
      const t0 = document.createElement("canvas");
      t0.width = t0.height = P;
      const tg = t0.getContext("2d")!;
      tg.fillStyle = color;
      tg.fillRect(0, 0, P, P);
      tg.globalCompositeOperation = "destination-in"; // 흰→투명 마스크(마스크 색은 화면에 안 나온다)
      const gr = tg.createRadialGradient(h, h, 0, h, h, h - 1);
      for (let s = 0; s <= LIGHT_STOPS; s++) gr.addColorStop(s / LIGHT_STOPS, `rgba(255,255,255,${fall(s / LIGHT_STOPS)})`);
      tg.fillStyle = gr;
      tg.fillRect(0, 0, P, P);
      g.drawImage(t0, i * P, 0);
    });
    atlases.set(hue, c);
    return c;
  };
  const spike = (hue: string): HTMLCanvasElement => {
    let c = spikes.get(hue);
    if (c) return c;
    const W = LIGHT_SPIKE_SPRITE_W, H = LIGHT_SPIKE_SPRITE_H, m = SPIKE_BLUR_PX * 2;
    c = document.createElement("canvas");
    c.width = W; c.height = H;
    const g = c.getContext("2d")!;
    g.filter = `blur(${SPIKE_BLUR_PX}px)`;
    g.fillStyle = hue;
    g.beginPath();
    g.moveTo(0, H / 2); g.lineTo(W / 2, m); g.lineTo(W, H / 2); g.lineTo(W / 2, H - m);
    g.closePath();
    g.fill();
    g.filter = "none";
    g.globalCompositeOperation = "destination-in"; // 흰→투명 마스크(마스크 색은 화면에 안 나온다)
    const gr = g.createLinearGradient(0, 0, W, 0);
    gr.addColorStop(0, "rgba(255,255,255,0)");
    gr.addColorStop(0.5, "rgba(255,255,255,1)");
    gr.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, W, H);
    spikes.set(hue, c);
    return c;
  };
  return { atlas, spike };
}

/** 아틀라스 칸 하나(0 코어 · 1 중간 · 2 바깥)를 중심 (x, y) 반경 R(그래프 단위)·알파 a로. 합성은 호출측(lighter). */
export function drawLight(ctx: CanvasRenderingContext2D, atlas: HTMLCanvasElement, cell: 0 | 1 | 2, x: number, y: number, R: number, a: number): void {
  if (a <= HALO_ALPHA_EPS || !(R > 0)) return;
  const P = LIGHT_SPRITE_PX;
  ctx.globalAlpha = Math.min(1, a);
  ctx.drawImage(atlas, cell * P, 0, P, P, x - R, y - R, R * 2, R * 2);
}

/** 빛살 `+` — 중심 (x, y), 반길이 L, 중심 폭 w(그래프 단위), 알파 a. 막대 한 장을 가로 한 번·90° 돌려 한 번. 합성은 호출측(lighter). */
export function drawLightSpike(ctx: CanvasRenderingContext2D, sprite: HTMLCanvasElement, x: number, y: number, L: number, w: number, a: number): void {
  if (a <= HALO_ALPHA_EPS || !(L > 0) || !(w > 0)) return;
  const H = LIGHT_SPIKE_SPRITE_H, band = H / (H - SPIKE_BLUR_PX * 4); // 스프라이트 마름모 높이(H − 2m)가 w로 오게
  ctx.globalAlpha = Math.min(1, a);
  ctx.drawImage(sprite, x - L, y - (w * band) / 2, L * 2, w * band);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(sprite, -L, -(w * band) / 2, L * 2, w * band);
  ctx.restore();
}

// 떨림 리듬 캐시(id × 별자리 안/밖 — 리듬은 id 해시라 결정적, 매 프레임 해시 재계산 없음).
const scintCache = new Map<string, Scint>();
/** 별 id가 now에 갖는 떨림·글린트 배율(scintillation.ts twinkleAt). 별자리 별(inside)은 진폭이 크고 늘 글린트한다. 움직임 줄이기면 STILL. */
export function scintillation(now: number, id: string, inside: boolean, reduced = false): Twinkle {
  const key = inside ? `c|${id}` : id;
  let sc = scintCache.get(key);
  if (!sc) { sc = scintOf(id, inside); scintCache.set(key, sc); }
  return twinkleAt(sc, now, inside, reduced);
}

export type StarParams = {
  /** 중심(그래프 단위) · 반지름(인용 — nodeRadiusByCitations, 호버·점화 확대 포함) · 줌 배율. */
  x: number; y: number; r: number; gs: number;
  /** 그리는 hue(앵커색 — 출처 모드 중립색일 수 있다). */
  hue: string;
  /** 흐림·점화 비율(지금 알파 / 본래 알파, ≤ 1) — 세 겹 모두에 곱한다. */
  k: number;
  /** 수용 밝기(영향력 인용 log 단계, 0..1) — ③ 알파 가산. */
  bright: number;
  /** 내 하늘(열어 본 별·하이라이트) — ③ 알파 가산. */
  mine: boolean;
  /** 별자리 별 — ①②③ 밝힘. caught = 잡힘 반짝임(0..1, SHORT) — ② 알파 가산. */
  inside: boolean; caught: number;
  /** 별 혜성 — 숨(①② 알파 배율) · 꼬리 방향(그래프 단위 벡터) · 앞 가장자리 점 스프라이트(comet-render createCometSprites). 혜성 별엔 빛살이 없다.
   *  꼬리 방향이 있으면 머리(① 진행 방향으로 늘이고 앞으로 옮김 · 앞 점 · ②③ COMET_* 배율), 없으면 둥근 코마(①②③ LIGHT_COMA_* 확대). */
  comet: { breath: number; tail: { x: number; y: number } | undefined; front: HTMLCanvasElement } | null;
  /** 빛살 단(밝은 별) — 없으면 null. */
  spike: SpikeTier | null;
  /** 점화 역할색(금·청) 교차 — ②③ hue를 m(0..1)만큼 역할색으로. */
  role: { hue: string; m: number } | null;
  /** 떨림·글린트 배율(scintillation). */
  tw: Twinkle;
  /** 선택 링(가장자리가 없으니 선택·카드 호버만 테두리 — ② 반경에 color 1px) — 없으면 null. */
  ring: { color: string; alpha: number } | null;
  /** 별 크기 기준 줌(구도 카메라 §9). 있으면 이보다 확대해도 ①②③이 커지지 않고, 축소하면 코어까지 지도와 같은 비율로 준다(코어·번짐 비가 줌과 무관). 없으면 코어만 화면 상한. */
  sizeRef?: number | null;
  /** 서지만 있는 별(2026-11-25 — 본문 PDF가 없는 논문, G2Node.noPdf): 속이 빈 옅은 별 — 코어는 앵커 색 빈 고리, 세 겹 알파 × LIGHT_BIBLIO_K, 빛살 없음. 계보·출처 같은 한 벌. */
  bodiless?: boolean;
};

/** 별 하나: ③ → ② → 빛살 → ① 코어(혜성 머리면 늘어난 코어 + 앞 점), 전부 lighter. 그다음 선택 링(source-over). ctx 상태는 save/restore로 되돌린다.
 *  ② 알파 = min(떨림 상한, (MID_ALPHA × spread × 별자리 배율 + 잡힘) × k × 숨) × 떨림 배율 · ③ 알파 = (OUTER_ALPHA × spread + 영향력 + 내 하늘) × 별자리 배율 × k ·
 *  ① 알파 = k × 숨 × 떨림 코어 알파. 반지름 — ① min(r × CORE_R, 상한 px / gs) × 코마 × 별자리 · ② r × MID_R × 코마 × 글린트 · ③ r × OUTER_R × 코마. */
export function drawStar(ctx: CanvasRenderingContext2D, sprites: StarSprites, p: StarParams): void {
  const { x, y, r, gs, hue, inside, comet, tw } = p;
  const residual = hue === RESIDUAL_ANCHOR.hue;
  // 빈 고리 코어 = 잔여(회색 — 빛이 없다) · 서지만 있는 별(앵커 색 — 몸이 없다). 서지만은 세 겹을 다 옅게(k에 곱 — 흐림·점화 비율과 같은 자리).
  const hollow = residual || p.bodiless === true;
  const k = p.bodiless ? p.k * LIGHT_BIBLIO_K : p.k;
  const spread = lightSpread(r);
  const breath = comet ? comet.breath : 1;
  const head = comet?.tail ? { tail: comet.tail, front: comet.front } : null; // 혜성 머리(방향 있을 때만 — 없으면 둥근 코마)
  const size = p.sizeRef ? lightSizeMul(gs, p.sizeRef) : 1;
  const coreR = Math.min(r * (residual ? LIGHT_RESIDUAL_CORE_R : LIGHT_CORE_R), (residual ? LIGHT_RESIDUAL_CORE_MAX_PX : LIGHT_CORE_MAX_PX) / (p.sizeRef ?? gs)) * size
    * (head ? COMET_CORE_MUL : comet ? LIGHT_COMA_CORE_MUL : 1) * (inside ? LIGHT_CST_CORE_MUL : 1);
  const midR = r * size * LIGHT_MID_R * (head ? COMET_MID_MUL : comet ? LIGHT_COMA_MID_MUL : 1);
  const outR0 = r * size * LIGHT_OUTER_R; // 빛살 길이의 기준(코마 확대 전)
  const outR = outR0 * (head ? COMET_OUTER_MUL : comet ? LIGHT_COMA_OUTER_MUL : 1);
  const aMid = Math.min(tw.midCap, (LIGHT_MID_ALPHA * spread * (inside ? LIGHT_CST_MID_MUL : 1) + (inside ? HALO_CAUGHT * p.caught : 0)) * k * breath) * tw.midMul;
  const aOut = (LIGHT_OUTER_ALPHA * spread + LIGHT_INFLUENCE_ADD * p.bright + (p.mine ? HALO_MY_SKY : 0)) * (inside ? LIGHT_CST_OUTER_MUL : 1) * k;
  const m = p.role ? p.role.m : 0;
  const atlas = sprites.atlas(hue);
  const ra = p.role && m > 0 ? sprites.atlas(p.role.hue) : null;
  const midRx = midR * tw.midRMul; // 글린트 동안 ② 확대
  const layer = (cell: 1 | 2, R: number, a: number) => {
    drawLight(ctx, atlas, cell, x, y, R, a * (1 - m));
    if (ra) drawLight(ctx, ra, cell, x, y, R, a * m);
  };
  ctx.save();
  ctx.shadowBlur = 0;
  ctx.globalCompositeOperation = "lighter";
  layer(2, outR, aOut);
  layer(1, midRx, aMid);
  // 빛살(밝은 별 — 영향력 인용 상위 5%, 상위 2% 길게): 중심 폭 = 코어 × LIGHT_SPIKE_W · 길이 = ③ 반경(코마 확대 전) × LIGHT_SPIKE_LEN_* ·
  //   중심 알파 LIGHT_SPIKE_ALPHA. 코어 아래 층. 혜성 별에는 붙이지 않는다.
  if (p.spike && !comet && !p.bodiless) {
    const L = outR0 * (p.spike === "long" ? LIGHT_SPIKE_LEN_LONG : LIGHT_SPIKE_LEN_SHORT);
    drawLightSpike(ctx, sprites.spike(hue), x, y, L, coreR * LIGHT_SPIKE_W, LIGHT_SPIKE_ALPHA * k);
  }
  if (head) {
    // 혜성 머리(장노출 유성): ① 코어를 진행 방향(머리 = 꼬리 반대)으로 × STRETCH, 중심을 앞쪽 코어 × SHIFT로 ·
    //   앞 가장자리(코어 × FRONT_AT)에 흰 쪽 작은 점(코어 × FRONT_R, 알파 FRONT_ALPHA) — "앞이 밝다".
    const hx = -head.tail.x, hy = -head.tail.y;
    ctx.save();
    ctx.translate(x + hx * coreR * COMET_CORE_SHIFT, y + hy * coreR * COMET_CORE_SHIFT);
    ctx.rotate(Math.atan2(hy, hx));
    if (hollow) {
      // 잔여 혜성도 빈 고리 — 늘어난 코어 모양 그대로 테두리만(11-14 사용자 "잔여는 뚫었는데 혜성은 안이 채워져 있다"). 서지만 있는 혜성도 같다.
      const w = coreR * LIGHT_RESIDUAL_RING_W;
      ctx.globalAlpha = Math.min(1, k * breath * tw.coreA);
      ctx.strokeStyle = anchorInks(hue).core;
      ctx.lineWidth = w;
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.max(w / 2, coreR * COMET_CORE_STRETCH - w / 2), Math.max(w / 2, coreR - w / 2), 0, 0, 2 * Math.PI);
      ctx.stroke();
    } else {
      ctx.scale(COMET_CORE_STRETCH, 1);
      drawLight(ctx, atlas, 0, 0, 0, coreR, k * breath * tw.coreA);
    }
    ctx.restore();
    const fr = coreR * COMET_FRONT_R, fd = coreR * COMET_FRONT_AT, fa = COMET_FRONT_ALPHA * k;
    if (fa > HALO_ALPHA_EPS && fr > 0) {
      ctx.globalAlpha = Math.min(1, fa);
      ctx.drawImage(head.front, x + hx * fd - fr, y + hy * fd - fr, fr * 2, fr * 2);
    }
  } else if (hollow) {
    // 잔여 = 빈 고리(11-14 — 6번째 앵커(회청색)와 색으로는 갈리지 않아 화면 전체와 같이 모양으로). 번짐(②③)은 그대로 둔다 —
    //  번짐 크기가 뜻하는 중요도는 잔여도 같다(Attention도 잔여). 코어 자리에 흰 쪽 고리 하나(lighter 그대로 — 번짐 위에 더해진다).
    //  서지만 있는 별(2026-11-25)도 같은 고리 — 색은 그 앵커의 코어 색이고 세 겹이 옅다(k × LIGHT_BIBLIO_K): 속이 빈 옅은 별 = 본문이 없다.
    const w = coreR * LIGHT_RESIDUAL_RING_W;
    ctx.globalAlpha = Math.min(1, k * breath * tw.coreA);
    ctx.strokeStyle = anchorInks(hue).core;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(w / 2, coreR - w / 2), 0, 2 * Math.PI);
    ctx.stroke();
  } else {
    drawLight(ctx, atlas, 0, x, y, coreR, k * breath * tw.coreA);
  }
  ctx.restore();
  if (p.ring && p.ring.alpha > 0) {
    ctx.save();
    ctx.globalAlpha = LIGHT_SELECT_RING_ALPHA * p.ring.alpha;
    ctx.strokeStyle = p.ring.color;
    ctx.lineWidth = LIGHT_SELECT_RING_W / gs;
    ctx.beginPath();
    ctx.arc(x, y, midR, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.restore();
  }
}
