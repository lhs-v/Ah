"use client";
import { EntityRefreshButton } from "@/app/entity-refresh-button";
import type { AuthorRefreshState } from "@/app/authors/author-refresh-state";
// 저자 갱신 버튼 — 일반형의 kind="author" 래퍼(AuthorLinkCards가 EntityLinkCards를 감싸는 것과 같은 형태).
// 렌더 출력은 바이트 동일: tests/home/author-refresh-button-render.test.tsx가 무변으로 돈다
// ("검증기가 정체성을 확인한 뒤 갱신할 수 있습니다" 문구는 REFRESH_PENDING_HINT.author에서 같은 문자열로 나온다).
// plain(저자 `▸ 관리` — 2단계 · 기관 스펙 §17.1 규칙 3): 시점 안내·한도 경고를 쉬운 말로(러너·잡·LLM 없이) — 기관 관리와 같은 판.
export function AuthorRefreshButton(props: { authorId: string; state: AuthorRefreshState; lockedSectionCount: number; plain?: boolean }) {
  return <EntityRefreshButton kind="author" entityId={props.authorId} state={props.state} lockedSectionCount={props.lockedSectionCount} plain={props.plain} />;
}
