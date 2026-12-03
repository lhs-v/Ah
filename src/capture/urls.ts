/**
 * 대화 포착이 Claude에게 돌려주는 서재 주소(스펙 §3 출력 url) — **한 곳**. 대화 상대(앱·Code·웹)는 서재 밖이라 상대 경로가 아니라
 * 공개 주소여야 한다. env `PUBLIC_BASE_URL`이 있으면 그 값(끝의 `/`는 뗀다), 없으면 새 설치본이 그대로 여는 `http://localhost:3000`.
 * 바깥 주소로 여는 설치본(저장소 관리자 운영 환경 등)은 `.env.local`에 `PUBLIC_BASE_URL`을 둔다(docs/INSTALL.md 6절).
 * 2026-12-03 전에는 기본값이 운영 도메인이라, PUBLIC_BASE_URL을 넣지 않은 새 설치본의 링크가 남의 서재로 나갔다. 순수 — process.env만 읽는다.
 */
export const DEFAULT_PUBLIC_BASE_URL = "http://localhost:3000";

export function publicBaseUrl(): string {
  const raw = process.env.PUBLIC_BASE_URL?.trim();
  return (raw && raw !== "" ? raw : DEFAULT_PUBLIC_BASE_URL).replace(/\/+$/, "");
}

/** 논문 한 편의 서재 주소 `<서재 주소>/papers/<id>`. */
export function paperUrl(paperId: string): string {
  return `${publicBaseUrl()}/papers/${paperId}`;
}
