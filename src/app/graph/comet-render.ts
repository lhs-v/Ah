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
 */
import {
  LIGHT_SPRITE_PX, LIGHT_OUTER_R, HALO_ALPHA_EPS,
  LIGHT_COMET_SMEAR_N, LIGHT_COMET_SMEAR_DUST_N, LIGHT_COMET_SMEAR_DUST_R, LIGHT_COMET_SMEAR_DUST_ALPHA, LIGHT_COMET_SMEAR_DUST_LEN,
  LIGHT_COMET_SMEAR_WOBBLE, LIGHT_COMET_SMEAR_WOBBLE_STEP, LIGHT_COMET_SMEAR_HEAD0, LIGHT_COMET_ION_ALPHA_MUL,
  LIGHT_COMET_DUST_WIDTH, LIGHT_COMET_DUST_MIN, COMET_DUST_SPEED, COMET_DUST_SPREAD, COMET_DUST_TAIL_SPLIT_DEG,
  smearDots, smearScale,
} from "@/graph/fx-scale";
import { MOTION, BG_ROT_RATE, COMET_FLOW_MS } from "@/graph/motion";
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
