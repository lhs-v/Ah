/**
 * 대화 포착이 Claude에게 돌려주는 서재 주소(스펙 §3 출력 url) — **한 곳**. 대화 상대(앱·Code·웹)는 서재 밖이라 상대 경로가 아니라
 * 공개 주소여야 한다. 기본은 운영 호스트(ah.lhs-v.com — Cloudflare Access 뒤라 사람만 연다), env `PUBLIC_BASE_URL`이 있으면 그 값
 * (끝의 `/`는 뗀다). 순수 — process.env만 읽는다.
 */
export const DEFAULT_PUBLIC_BASE_URL = "https://ah.lhs-v.com";

export function publicBaseUrl(): string {
  const raw = process.env.PUBLIC_BASE_URL?.trim();
  return (raw && raw !== "" ? raw : DEFAULT_PUBLIC_BASE_URL).replace(/\/+$/, "");
}

/** 논문 한 편의 서재 주소 `https://ah.lhs-v.com/papers/<id>`. */
export function paperUrl(paperId: string): string {
  return `${publicBaseUrl()}/papers/${paperId}`;
}
