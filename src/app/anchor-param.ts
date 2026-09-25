/**
 * 앵커 필터 URL 파라미터 한 이름(감사 B5 A101 — 사용자 판정 2026-09-25): `?anchor=<anchorId | residual>`.
 * 전엔 같은 키를 서재는 `?lane=`, 태스크 목록은 `?area=`로 받았다("레인"은 지도·허브에서 또 다른 뜻이다).
 *
 * 옛 이름은 **한 사이클 동안 읽기만 호환**한다 — 리다이렉트하지 않고 수신 시 anchor로 해석한다(anchor가 있으면 anchor 우선).
 * 기한: 다음 감사 사이클(audit-b5 병합 뒤 첫 사이클)에서 LEGACY_ANCHOR_PARAMS와 그 읽기를 지운다. 발신은 이미 전부 anchor다.
 * 순수 모듈(서버·클라 공용).
 */
export const ANCHOR_PARAM = "anchor";
/** 읽기 호환 전용 옛 이름(서재 lane · 태스크 area) — 다음 사이클 제거. 필터를 바꿀 때는 이 키들도 지워 옛 값이 되살아나지 않게 한다. */
export const LEGACY_ANCHOR_PARAMS = ["lane", "area"] as const;

type Params = Record<string, string | string[] | undefined>;

/** searchParams에서 앵커 필터 값 — anchor 우선, 없으면 옛 이름(lane·area). 공백·빈 값은 null. */
export function readAnchorParam(sp: Params): string | null {
  for (const key of [ANCHOR_PARAM, ...LEGACY_ANCHOR_PARAMS]) {
    const raw = sp[key];
    const v = (Array.isArray(raw) ? raw[0] : raw)?.trim();
    if (v) return v;
  }
  return null;
}

/** 필터 바가 URL을 고칠 때 쓰는 patch — anchor를 정하고 옛 이름은 지운다(빈 값 = 삭제 규약). */
export function anchorPatch(value: string | null): Record<string, string> {
  const patch: Record<string, string> = { [ANCHOR_PARAM]: value ?? "" };
  for (const k of LEGACY_ANCHOR_PARAMS) patch[k] = "";
  return patch;
}
