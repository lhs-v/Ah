/**
 * "오늘의 하늘"(G-2c §4) 순수 투영 — 홈 시그니처 비주얼(구 미니맵 대체, C4).
 *   입력: /api/sky 경량 행(id·t·hue·milestone·createdAtMs). 출력: 캔버스 별 좌표.
 *   x=시간(t 연+월 연속값) — 지도와 같은 눈금(singularity makeRadialScale — 로그 나이, 2026-11-27)을 가로로 편다(왼쪽=과거), 무날짜=왼쪽 미상 여백.
 *     전엔 직선 눈금이라 서재의 최근 논문이 오른쪽 6% 안쪽에 벽처럼 몰렸다(최근 2년이 폭의 14%) — 사용자 "양 옆으로 좀 잘려 보이는".
 *   fade=가장자리 녹이기(edgeFade) — 띠의 양옆·아래가 직선으로 끊기지 않고 배경에 녹는다(위쪽은 화면의 비니엣이 따로 누른다).
 *   y=id FNV-1a 해시 결정적 jitter(재렌더·재방문 안정 — venue-sky hash01과 동일 알고리즘).
 *   isNew=createdAt 최근 14일(밝은 글로우 대상). 애니메이션 없음 — 정적 스냅숏 전제.
 */

import { makeRadialScale, R_CORE, R_MAX } from "./singularity";

export type SkyRow = {
  id: string;
  t: number | null; // 발표 연+월 연속값(monthValue) — null=무날짜
  hue: string; // 앵커 hue(잔여=회색)
  milestone: boolean; // 이정표 → 금 테두리
  createdAtMs: number; // 수집 시각 — 최근 2주 신규 글로우 판정
};

export type SkyStar = SkyRow & { x: number; y: number; isNew: boolean; fade: number };

/** 최근 2주(ms) — "새로 온 별" 글로우 기준. */
export const SKY_NEW_MS = 14 * 24 * 60 * 60 * 1000;

// 가장자리 패딩 비율(x)·픽셀(y). 미상 존은 시간축 왼쪽 바깥 여백에 단독 배치.
const X_PAD = 0.06;
const UNDATED_X = 0.02;
const Y_PAD = 8;

/** FNV-1a 0~1 해시(id 기반 결정적) — venue-sky hash01과 동일 알고리즘. */
function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

/** 가장자리 녹이기 폭 — 양옆은 폭의 이 비율, 아래는 높이의 이 비율에서 1 → 0(smoothstep). */
const EDGE_X = 0.12;
const EDGE_Y = 0.35;
const smooth = (t: number): number => {
  const c = Math.min(Math.max(t, 0), 1);
  return c * c * (3 - 2 * c);
};

/** 별 투명도 배수(0~1) — 띠 가운데 1, 양옆 끝·아래 끝 0. 위쪽 끝은 화면이 비니엣으로 따로 누른다(sky-field). */
export function edgeFade(x: number, y: number, width: number, height: number): number {
  return smooth(Math.min(x, width - x) / (EDGE_X * width)) * smooth((height - y) / (EDGE_Y * height));
}

export function skyLayout(
  rows: SkyRow[],
  opts: { width: number; height: number; now: number },
): SkyStar[] {
  if (rows.length === 0) return [];
  const { width, height, now } = opts;
  const ts = rows.map((r) => r.t).filter((t): t is number => t != null);
  const minYear = Math.floor(ts.length ? Math.min(...ts) : 0);
  const maxYear = Math.floor(ts.length ? Math.max(...ts) : 0);
  // 지도와 같은 시간 눈금 한 벌 — 반지름 비율(코어 0 → 가장자리 1)을 가로로 편다. 동년 전체여도 makeRadialScale이 지평선을 한 해 앞에 둬 유한하다.
  const scale = makeRadialScale({ minYear, maxYear, horizon: minYear });
  // 날짜가 달 단위라 최근 해를 펴면 같은 달 논문이 한 세로줄(점선 기둥)에 선다 — 그 달 폭(±반 달) 안에서 id로 결정적으로 흩는다.
  const xOf = (r: SkyRow) =>
    r.t == null
      ? UNDATED_X * width
      : (X_PAD + ((scale.radius(r.t + (hash01(r.id + "|month") - 0.5) / 12) - R_CORE) / (R_MAX - R_CORE)) * (1 - 2 * X_PAD)) * width;
  return rows.map((r) => {
    const x = xOf(r);
    const y = Y_PAD + hash01(r.id + "|sky") * (height - 2 * Y_PAD);
    return { ...r, x, y, isNew: now - r.createdAtMs <= SKY_NEW_MS, fade: edgeFade(x, y, width, height) };
  });
}
