/**
 * publicationDate("2017", "2017-06", "2017-06-12" 류 text) → 연도 한 벌(감사 A71: 사본 약 20벌을 합쳤다).
 *
 * 규칙: 앞 4자리가 전부 숫자일 때만 연도다. "n.d."·"Unknown" 같은 값은 null — 검증 없는 `slice(0, 4)`가
 * 이 값을 "n.d."·"Unkn"년으로 통과시켜 화면마다 연도 칸이 갈리던 것을 막는다. 월·일은 보지 않는다.
 *
 * 순수 모듈 — import 0(클라 컴포넌트에서도 안전).
 */
const YEAR_HEAD = /^(\d{4})/;

/** 연도 문자열(앞 4자리 그대로). 형식 밖·null이면 null. */
export function yearStr(publicationDate: string | null | undefined): string | null {
  if (!publicationDate) return null;
  const m = YEAR_HEAD.exec(publicationDate);
  return m ? m[1] : null;
}

/** 연도 수. 형식 밖·null이면 null. */
export function yearOf(publicationDate: string | null | undefined): number | null {
  const s = yearStr(publicationDate);
  return s == null ? null : Number.parseInt(s, 10);
}
