/**
 * 위성 렌더(지도 UX 스펙 2026-10-23 §4.2 위성) — 순수 캔버스 함수(react·DB 무의존, `"use client"` 없음). graph3-client는 부르기만 한다.
 *
 * 위성 = 별 주위를 도는 작은 글리프(모양 셋 — 채운 원 레포 · 사각 HF 모델 · 윤곽 원 HF 데이터셋, 색은 SAT_COLOR를 --muted 쪽으로 섞은 차가운 회색).
 * 종류마다 궤도 띠가 다르다(satLaneOrbits — 레포 안쪽 · 모델 중간 · 데이터셋 바깥, 노드 가장자리 기준의 서로 안 겹치는 띠) · 주기도 다르다
 * (레포 = 스타 속도 규칙 satOrbitPeriodMs · 모델 반대 방향 · 데이터셋 가장 느리게). 시작 위상 = id 해시 + 종류 순서 × 120°.
 * 피벗 배율 이상에서 궤도선(옅은 점선 원) · 호스트 쪽 1px 반사광(호스트 색) · 스타 속도 상위 레포 위성은 궤도 접선 뒤로 짧은 무채 꼬리.
 * 기하·수치 정본 satellite-encoding(렌더에 크기 리터럴 없음), 색 섞음 light-color mixHex(새 색 없음).
 */
import {
  SAT_COLOR, SAT_SHAPE, SAT_BASE_RAD, SAT_SQUARE_FACTOR, SAT_ZOOM_PIVOT,
  satRepoBaseRad, satRadius, satRingLineWidth, satOrbitPhase, satTailGeom, satTailAngle, satLaneOrbits,
  SAT_KIND_OF, SAT_KIND_INDEX, SAT_LIGHT_DIR, SAT_LIGHT_PERIOD_MS, SAT_LIGHT_GLYPH_MUL, SAT_LIGHT_INK_MUTED,
  SAT_LIGHT_ORBIT_LINE_ALPHA, SAT_LIGHT_ORBIT_LINE_W, SAT_LIGHT_ORBIT_DASH,
  SAT_TAIL_WAKE_LEN, SAT_TAIL_WAKE_W, SAT_TAIL_WAKE_ALPHA, SAT_TAIL_KNOT_R, SAT_TAIL_KNOT_ALPHA, SAT_TAIL_KNOT_STILL_T,
  type SatShape, type SatKind,
} from "./satellite-encoding";
import { SAT_GLINT_OFFSET, SAT_GLINT_ALPHA, LIGHT_SPRITE_PX, HALO_ALPHA_EPS, COMET_KNOT_FADE_IN } from "@/graph/fx-scale";
import { SAT_KNOT_FLOW_MS } from "@/graph/motion";
import { drawWake } from "./comet-render";
import { mixHex } from "@/graph/light-color";

/** 글리프 알파(꼬리·반사광·궤도선은 각자 알파). */
const SAT_GLYPH_ALPHA = 0.85;

/** 글리프 색 = SAT_COLOR를 --muted 쪽으로 SAT_LIGHT_INK_MUTED 섞은 차가운 회색(두 기존 색의 섞음 — muted가 "#rrggbb"가 아니면 SAT_COLOR 그대로). */
export function satInkOf(muted: string): string {
  return mixHex(SAT_COLOR, muted, SAT_LIGHT_INK_MUTED);
}

export type SatParams = {
  /** 호스트 별 중심(그래프 단위) · 반지름 · 줌 배율. */
  x: number; y: number; r: number; gs: number;
  /** 있는 위성 — 공식 레포 스타 수(없으면 null) · HF 모델 · HF 데이터셋. */
  repoStars: number | null; model: boolean; dataset: boolean;
  /** 시작 위상(id 해시, rad) · 레포 공전 주기(ms — satOrbitPeriodMs) · 지금(ms) · 움직임 줄이기(공전 정지). */
  phase0: number; repoPeriodMs: number; now: number; reduced: boolean;
  /** 레포 꼬리 정규화 속도(0..1 — 없으면 꼬리 없음) · 꼬리 재료(별 혜성과 같은 문법의 축소판 — 자취 = comet-render 자취 스프라이트(SAT_COLOR),
   *  매듭 = 별 아틀라스 ② 칸(SAT_COLOR)). */
  tailNorm: number | null; tail: { wake: HTMLCanvasElement; atlas: HTMLCanvasElement };
  /** 글리프 색(satInkOf) · 호스트 hue(반사광) · 흐림 배율(별자리 밖 별의 위성도 같이 눌린다). */
  ink: string; hostHue: string; dim: number;
};
export type SatHit = { x: number; y: number; rad: number };

/** 반사광 점 버퍼 — 호출마다 비우고 재사용(핫패스 할당 방지). */
const glints: { x: number; y: number }[] = [];

/** 한 별의 위성 전부(궤도선 → 꼬리 → 글리프 → 반사광). 반환 = 위성 자리(그래프 좌표 — 폴드 탭 히트). ctx 상태는 save/restore로 되돌린다. */
export function drawSatellites(ctx: CanvasRenderingContext2D, p: SatParams): SatHit[] {
  const { x, y, gs } = p;
  const sats: { shape: SatShape; rad: number }[] = [];
  if (p.repoStars != null) sats.push({ shape: SAT_SHAPE.repo, rad: satRepoBaseRad(p.repoStars) });
  if (p.model) sats.push({ shape: SAT_SHAPE.model, rad: SAT_BASE_RAD });
  if (p.dataset) sats.push({ shape: SAT_SHAPE.dataset, rad: SAT_BASE_RAD });
  const hits: SatHit[] = [];
  if (sats.length === 0) return hits;
  const gMul = SAT_LIGHT_GLYPH_MUL;
  const lanes = satLaneOrbits(p.r, p.repoStars != null ? satRepoBaseRad(p.repoStars) : null, gs, gMul);
  const laneAngle = (kind: SatKind): number => {
    const period = kind === "repo" ? p.repoPeriodMs : SAT_LIGHT_PERIOD_MS[kind];
    return p.phase0 + (SAT_KIND_INDEX[kind] * 2 * Math.PI) / 3 + (!p.reduced ? SAT_LIGHT_DIR[kind] * satOrbitPhase(p.now, period) : 0);
  };
  ctx.save();
  // 궤도선: 이 별에 있는 종류의 궤도만 — SAT_COLOR 알파 SAT_LIGHT_ORBIT_LINE_ALPHA · 화면 고정 폭 · 점선. 피벗 배율 이상에서만.
  if (gs >= SAT_ZOOM_PIVOT) {
    ctx.save();
    ctx.strokeStyle = SAT_COLOR;
    ctx.globalAlpha = SAT_LIGHT_ORBIT_LINE_ALPHA * p.dim;
    ctx.lineWidth = SAT_LIGHT_ORBIT_LINE_W / gs;
    ctx.setLineDash(SAT_LIGHT_ORBIT_DASH.map((v) => v / gs));
    for (const sat of sats) {
      ctx.beginPath();
      ctx.arc(x, y, lanes[SAT_KIND_OF[sat.shape]], 0, 2 * Math.PI);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.globalAlpha = SAT_GLYPH_ALPHA * p.dim;
  for (const sat of sats) {
    const kind = SAT_KIND_OF[sat.shape];
    const a = laneAngle(kind);
    const orb = lanes[kind];
    const sx = x + Math.cos(a) * orb, sy = y + Math.sin(a) * orb;
    const rad = satRadius(sat.rad * gMul, gs, true);
    if (sat.shape === "disc" && p.tailNorm != null) {
      // 궤도 접선(공전 진행 반대쪽)으로 짧은 무채 꼬리 — 위성 뒤에 먼저(위성이 머리를 덮는다). 자취(고정 — 반경 × WAKE_LEN, 폭 × WAKE_W → 0) +
      //   매듭 1개가 satTailGeom 길이를 SAT_KNOT_FLOW_MS에 흐른다(움직임 줄이기면 STILL_T 자리). lighter.
      const { len } = satTailGeom(rad, p.tailNorm);
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(satTailAngle(a));
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = SAT_TAIL_WAKE_ALPHA * p.dim;
      drawWake(ctx, p.tail.wake, rad * SAT_TAIL_WAKE_LEN, rad * SAT_TAIL_WAKE_W);
      const t = p.reduced ? SAT_TAIL_KNOT_STILL_T : ((((p.now / SAT_KNOT_FLOW_MS) + p.phase0 / (2 * Math.PI)) % 1) + 1) % 1;
      const ka = SAT_TAIL_KNOT_ALPHA * Math.min(1, t / COMET_KNOT_FADE_IN) * (1 - t) * p.dim;
      const kr = rad * SAT_TAIL_KNOT_R, P = LIGHT_SPRITE_PX;
      if (ka > HALO_ALPHA_EPS && kr > 0) {
        ctx.globalAlpha = ka;
        ctx.drawImage(p.tail.atlas, P, 0, P, P, rad + t * Math.max(0, len - rad) - kr, -kr, kr * 2, kr * 2);
      }
      ctx.restore();
    }
    hits.push({ x: sx, y: sy, rad });
    // 반사광: 호스트 쪽 1px 점(호스트 색 — 새 색 없음). 모양 위에 얹도록 위치만 먼저.
    glints.push({ x: sx - Math.cos(a) * rad * SAT_GLINT_OFFSET, y: sy - Math.sin(a) * rad * SAT_GLINT_OFFSET });
    switch (sat.shape) {
      case "disc":
        ctx.fillStyle = p.ink;
        ctx.beginPath();
        ctx.arc(sx, sy, rad, 0, 2 * Math.PI);
        ctx.fill();
        break;
      case "square": {
        // 사각 반변 — 계수는 satellite-encoding 단일 원천(궤도 여유 계산이 같은 값을 봐야 한다)
        const s = rad * SAT_SQUARE_FACTOR;
        ctx.fillStyle = p.ink;
        ctx.fillRect(sx - s, sy - s, s * 2, s * 2);
        break;
      }
      case "ring":
        // 윤곽 원: 채움 없음(채움-윤곽 대비로 디스크와 구분). 선폭은 화면 1px 하한(satRingLineWidth — 완전히 칠해지는 픽셀).
        ctx.strokeStyle = p.ink;
        ctx.lineWidth = satRingLineWidth(rad, gs);
        ctx.beginPath();
        ctx.arc(sx, sy, rad, 0, 2 * Math.PI);
        ctx.stroke();
        break;
      default: {
        // 망라 검사: SAT_SHAPE에 모양이 추가되면 여기서 타입 오류가 나 이 렌더러를 끌고 온다.
        const _exhaustive: never = sat.shape;
        void _exhaustive; // 도달 불가 — 페인트 핫패스에서 throw 하지 않는다
      }
    }
  }
  if (glints.length > 0) {
    const g = 1 / gs; // 1px 화면 고정
    ctx.globalAlpha = SAT_GLINT_ALPHA * p.dim;
    ctx.fillStyle = p.hostHue;
    for (const q of glints) ctx.fillRect(q.x - g / 2, q.y - g / 2, g, g);
    glints.length = 0;
  }
  ctx.restore();
  return hits;
}
