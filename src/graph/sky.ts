/**
 * "오늘의 하늘"(G-2c §4) 순수 투영 — 홈 시그니처 비주얼(구 미니맵 대체, C4).
 *   입력: /api/sky 경량 행(id·t·hue·milestone·createdAtMs). 출력: 캔버스 별 좌표.
 *   x=시간(t 연+월 연속값) 선형 스케일(왼쪽=과거), 무날짜=왼쪽 미상 여백.
 *   y=id FNV-1a 해시 결정적 jitter(재렌더·재방문 안정 — venueLayout hash01과 동일 알고리즘).
 *   isNew=createdAt 최근 14일(밝은 글로우 대상). 애니메이션 없음 — 정적 스냅숏 전제.
 */

export type SkyRow = {
  id: string;
  t: number | null; // 발표 연+월 연속값(monthValue) — null=무날짜
  hue: string; // 내 Area hue(미분류=회색)
  milestone: boolean; // 이정표 → 금 테두리
  createdAtMs: number; // 수집 시각 — 최근 2주 신규 글로우 판정
};

export type SkyStar = SkyRow & { x: number; y: number; isNew: boolean };

/** 최근 2주(ms) — "새로 온 별" 글로우 기준. */
export const SKY_NEW_MS = 14 * 24 * 60 * 60 * 1000;

// 가장자리 패딩 비율(x)·픽셀(y). 미상 존은 시간축 왼쪽 바깥 여백에 단독 배치.
const X_PAD = 0.06;
const UNDATED_X = 0.02;
const Y_PAD = 8;

/** FNV-1a 0~1 해시(id 기반 결정적) — singularity venueLayout의 hash01과 동일 알고리즘. */
function hash01(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

export function skyLayout(
  rows: SkyRow[],
  opts: { width: number; height: number; now: number },
): SkyStar[] {
  if (rows.length === 0) return [];
  const { width, height, now } = opts;
  const ts = rows.map((r) => r.t).filter((t): t is number => t != null);
  const tMin = ts.length ? Math.min(...ts) : 0;
  const tMax = ts.length ? Math.max(...ts) : 1;
  const span = Math.max(1e-9, tMax - tMin); // 동년 전체(span 0) 0 나눗셈 방어 — 중앙 근처로 수렴
  const xOf = (t: number | null) =>
    t == null ? UNDATED_X * width : (X_PAD + ((t - tMin) / span) * (1 - 2 * X_PAD)) * width;
  return rows.map((r) => ({
    ...r,
    x: xOf(r.t),
    y: Y_PAD + hash01(r.id + "|sky") * (height - 2 * Y_PAD),
    isNew: now - r.createdAtMs <= SKY_NEW_MS,
  }));
}
