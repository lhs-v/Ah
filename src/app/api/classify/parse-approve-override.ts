// E-1: /api/classify approve 바디에서 slug·name override를 안전하게 추출(refine-name.ts와 같은
// 패턴 — 라우트는 얇게, 검증 로직은 옆 모듈로). 승인 API가 override의 유일한 진입점이므로 여기서
// 형식을 걸러야 잘못된 slug가 카탈로그에 박히는 걸 막는다 — override가 dedup 게이트의 우회로가
// 되지 않게 하는 첫 관문. body에 slug/name이 없으면(undefined) override 없음 — 기존 동작 100% 보존.
const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_LEN = 100;

export type ApproveOverride = { slug?: string; name?: string };
export type ParseApproveOverrideResult = { ok: true; override?: ApproveOverride } | { ok: false; error: string };

export function parseApproveOverride(body: Record<string, unknown> | null): ParseApproveOverrideResult {
  const override: ApproveOverride = {};

  if (typeof body?.slug === "string") {
    const slug = body.slug.trim().slice(0, MAX_LEN);
    if (slug !== "") {
      if (!SLUG_RE.test(slug)) return { ok: false, error: "잘못된 slug 형식(소문자·숫자·하이픈만)" };
      override.slug = slug;
    }
  }

  if (typeof body?.name === "string") {
    const name = body.name.trim().slice(0, MAX_LEN);
    if (name !== "") override.name = name;
  }

  return { ok: true, override: Object.keys(override).length > 0 ? override : undefined };
}
