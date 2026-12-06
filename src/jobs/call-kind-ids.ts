/**
 * 호출 종류 id 정본(호출 종류 설계 §3 — 잡 아래 한 단계) — **순수 상수 모듈, import 0개**(src/jobs/ids.ts · llm-vocab.ts와 같은 이유).
 *
 * 왜 여기 따로 두나: 종류의 뜻(화면 이름·웹 검색·집 잡)은 call-kinds.ts가 갖고, 레지스트리 메타(클라 번들)가 이 id 타입을 쓴다.
 * 그런데 id는 DB 정책 칸의 enum으로도 쓰여야 한다 — schema.ts가 상대 경로로 읽으면 drizzle-kit이 따라가 번들하는데 경로
 * 별칭(`@/`)을 풀지 못한다. 그래서 id 배열만 아무것도 import하지 않는 이 파일에 두고 뜻은 call-kinds.ts에 둔다
 * (tests/jobs/call-kinds.test.ts가 import 0개를 핀한다).
 */

/** 현행 호출 종류 전부(설계 §3 표 순서 — 정리 노트 → 연결 제안 → 절 보강 → 검증 잡 순 → 첫 쪽 소속 → 큐레이션 → 추천).
 *  id를 바꾸면 저장된 정책 행이 고아가 되므로 이름은 한 번 정하면 옮기지 않는다. */
export const CALL_KIND_IDS = [
  "note", "suggest", "concept-sections", "author-identity", "author-affiliation",
  "institution-promote", "institution-profile", "benchmark-verify", "citation-verify", "venue-place", "venue-year",
  "first-page", "curate", "recommend-approach",
] as const;
export type CallKindId = (typeof CALL_KIND_IDS)[number];

/** API·저장 행처럼 **밖에서 온 문자열**을 종류 id로 받을 때의 유일한 가드(isJobId와 같은 역할). */
export function isCallKindId(v: unknown): v is CallKindId {
  return typeof v === "string" && (CALL_KIND_IDS as readonly string[]).includes(v);
}
