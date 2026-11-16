/**
 * `오간 사람` 렌즈의 말(엔티티 지도 스펙 §9.6) — 순수(DB·react 0). 목록·카드·/institutions 이동 그래프가 같은 말을 쓴다.
 * 낱말 규칙(사용자 결정 2026-11-16): 맨 상대 시간 말("나중에"·"이전"·날짜 없는 "지금")을 쓰지 않는다 — 절대 날짜 + 그 날짜가 무엇인가
 * (첫 쪽 · v9 첫 쪽 · 각주 · 확인) + 누구. 옮긴 날은 모르니 두 근거의 날짜 "사이"로 쓴다(마지막 근거 at 출발 ~ 첫 근거 at 도착).
 * 방향은 색이 아니라 낱말("에서 … 로")과 하늘의 화살로만 가른다(sources §4-2 — 금·청록은 인용 방향 몫). 이름 옆에 기호를 붙이지 않는다(§4-4).
 */
import type { MoveBasis, MoveEnd } from "@/entity-map/types";
import { euro } from "@/lib/ko-particle";

/** 조사 로/으로 — 공용 한 벌(lib/ko-particle.ts euro — 논문 페이지 뒤 기록 줄과 같은 규칙. DeepSeek·Inc처럼 끝 철자가 k·c여도 읽는 소리가 홀소리면 "로"). */
export function roParticle(name: string): "로" | "으로" {
  return euro(name);
}

/** "OpenAI에서 Anthropic으로" — 출발·도착을 낱말로. */
export function fromToText(from: string, to: string): string {
  return `${from}에서 ${to}${roParticle(to)}`;
}

/** 날짜 글 — "2014년 12월"(YYYY-MM…) · "2022년"(연도뿐) · 모르면 null. */
export function dateText(date: string | null | undefined): string | null {
  if (!date) return null;
  const m = /^(\d{4})(?:-(\d{2}))?/.exec(date);
  if (!m) return null;
  return m[2] ? `${m[1]}년 ${Number(m[2])}월` : `${m[1]}년`;
}

/** 그 날짜가 무엇의 날짜인가 — 첫 쪽 · v9 첫 쪽 · 각주 · 확인. */
export function basisText(basis: MoveBasis, version: string | null): string {
  if (basis === "first_page") return "첫 쪽";
  if (basis === "later_page") return `${version ?? "뒤 판"} 첫 쪽`;
  if (basis === "footnote") return "각주";
  return "확인";
}

/** 한 끝의 근거 한 마디 — "2017년 1월 v9 첫 쪽" · 확인한 날을 모르면 "확인(날짜 모름)". */
export function endText(e: Pick<MoveEnd, "date" | "basis" | "version">): string {
  const d = dateText(e.date);
  return d ? `${d} ${basisText(e.basis, e.version)}` : `${basisText(e.basis, e.version)}(날짜 모름)`;
}

/**
 * 두 근거 사이 — "2014년 12월과 2017년 1월 사이"(날짜는 늘 년·월로 끝나 받침 — 조사는 "과"). 두 끝이 같은 달이면 그 달 하나
 * (같은 첫 쪽의 각주처럼 한 쪽이 두 사실을 말할 때). 도착 날짜를 모르면 "2023년 5월과 확인한 날(날짜 모름) 사이".
 */
export function betweenText(from: Pick<MoveEnd, "date">, to: Pick<MoveEnd, "date">): string {
  const a = dateText(from.date);
  const b = dateText(to.date);
  if (a && b) return a === b ? a : `${a}과 ${b} 사이`;
  if (a) return `${a}과 확인한 날(날짜 모름) 사이`;
  if (b) return `${b} 전`;
  return "날짜 모름";
}

/** 무리의 사이 해 — "2020~2022년 사이" · 한 해면 "2022년" · 모르면 null. */
export function spanText(span: [number, number] | null): string | null {
  if (span == null) return null;
  return span[0] === span[1] ? `${span[0]}년` : `${span[0]}~${span[1]}년 사이`;
}

/** 무리 한 줄 — "OpenAI에서 Anthropic으로 · 7명 · 2020~2022년 사이". */
export function groupLine(fromName: string, toName: string, people: number, span: [number, number] | null): string {
  const s = spanText(span);
  return [fromToText(fromName, toName), `${people}명`, ...(s ? [s] : [])].join(" · ");
}

/** 사람 한 줄 — "Kingma · University of Amsterdam에서 Google로 · 2017년 1월과 2020년 11월 사이". */
export function personLine(name: string, fromName: string, toName: string, from: Pick<MoveEnd, "date">, to: Pick<MoveEnd, "date">): string {
  return [name, fromToText(fromName, toName), betweenText(from, to)].join(" · ");
}
