/**
 * "왜 보는가" 한 줄의 **순수 규칙**(브리프 §5) — 상한과 정규화만. DB도 drizzle도 모른다.
 *
 * 서버 쓰기(corpus/why-note.ts)에서 이 조각을 떼어 낸 이유는 **클라 번들 규율**이다: 업로드 독과
 * 논문 페이지 헤더 편집("use client")이 상한 하나를 쓰려고 drizzle 테이블 실물을 든 모듈을
 * import하면 스키마가 통째로 브라우저 번들에 실린다(journey/stage.ts·entity-kind-tables.ts가 지키는
 * 같은 분리 규율). 그래서 클라는 이 파일만 보고, DB 쓰기는 옆 파일이 가진다.
 *
 * ⚠ 이 파일은 `drizzle-orm`·`@/db/*`를 import하지 않는다(트립와이어: tests/home/why-note-rules.test.ts).
 *
 * 규칙: 앞뒤 공백 trim(가운데 줄바꿈은 그대로) → WHY_NOTE_MAX자 절단 → 빈 문자열은 **null**(DB에 빈 문자열을 남기지 않는다:
 * 화면이 "왜 보나요? +" 링크를 보일지 말지를 null 하나로 판단한다). 상한은 DB 제약이 아니라 API 검증이다(schema.ts why_note 도크).
 *
 * 상한 2000(2026-10-19 — 대화 포착 스펙 §8 우려): 300일 때는 대화 포착이 이유를 `\n\n[YYYY-MM-DD 대화] 이유`로 두 번 이어 쓴 뒤
 * 사람이 논문 페이지에서 고쳐 저장하면 한 줄 입력칸이 줄바꿈을 지우고 서버가 300자에서 뒤를 잘랐다. 서버(정규화)·클라(입력칸
 * maxLength)가 이 상수 하나를 import한다 — 두 값이 갈리면 사람은 적은 것과 다른 줄을 본다.
 */

export const WHY_NOTE_MAX = 2000;

/** 임의 입력 → 저장형(문자열 또는 null). 문자열이 아닌 값(누락·숫자·null)은 전부 null이다. 가운데 줄바꿈은 보존한다(trim은 앞뒤만). */
export function normalizeWhyNote(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().slice(0, WHY_NOTE_MAX);
  return trimmed === "" ? null : trimmed;
}
