/**
 * 첫 문장 자르기 — 지도 카드의 요약·소개 `첫 문장 + 더 보기`(지도 UX 스펙 §12 · 2026-11-26). 순수.
 * 끊는 곳(가장 이른 것): 한국어 서술문 끝 "…다." 등 한글 뒤 마침표 + 빈칸·끝 · 중국어·일본어 "。" · 영어 문장부호(. ! ?) + 빈칸 + 대문자·한글·따옴표.
 * 소수점·버전("3.5B" · "28.4")·약어 뒤 소문자("e.g. width")·이름 머리글자("Tom B. Brown")에서는 끊지 않는다. 바로 뒤의 짧은 괄호 꼬리표(소개 글의 출처 "(서재 논문)" 등)는 그 문장에 붙인다.
 */
// 영어 끝: 소문자·숫자·닫는 괄호·따옴표 뒤, 또는 앞 글자가 영문자인 대문자 뒤(약어 NASA.) — 앞이 빈칸인 대문자 한 글자는 이름 머리글자(Tom B. Brown)라 끊지 않는다.
// 한국어 끝은 "…다." 말고도 출처 괄호를 마침표 앞에 둔 "…다 (서재 논문)." 꼴이 소개 글에 흔하다.
const BOUNDARY = /[가-힣]\.(?=\s|$)|[가-힣]\s*\([^()]{1,20}\)\.(?=\s|$)|。|(?:[a-z0-9)\]"'’”]|(?<=[A-Za-z])[A-Z])[.!?](?=\s+[A-Z가-힣"“]|$)/g;
const TAG = /^\s*\([^()]{1,20}\)/;

export function splitFirstSentence(text: string): { first: string; rest: string } {
  const t = text.trim();
  BOUNDARY.lastIndex = 0;
  const m = BOUNDARY.exec(t);
  if (!m) return { first: t, rest: "" };
  let end = m.index + m[0].length;
  for (let tag = TAG.exec(t.slice(end)); tag; tag = TAG.exec(t.slice(end))) end += tag[0].length;
  return { first: t.slice(0, end).trim(), rest: t.slice(end).trim() };
}
