// 저자 화면 순수 라벨·조립(저자 스펙 §9) — 서버·클라 공용, react·DB 미의존(entity-labels.ts와 같은 판단:
// 라벨이 두 벌이면 같은 사실이 화면마다 다르게 읽힌다). schema는 **타입만** 가져온다(클라 번들 규율).

import type { authors, authorIdentityRevisions, IdentitySnapshot } from "@/db/schema";

export type IdentityVerdict = NonNullable<(typeof authors.$inferSelect)["identityVerdict"]>;
export type IdentityAction = (typeof authorIdentityRevisions.$inferSelect)["action"];

/** identity_verdict → 배지. Record가 enum 전수를 강제한다(값이 늘면 여기가 tsc에서 깨진다). */
export const IDENTITY_VERDICT_LABEL: Record<IdentityVerdict, string> = {
  confirmed: "확인됨", corrected: "교정됨", ambiguous: "모호", reverted: "되돌림",
};

/** 원장 action → 라벨(스펙 §9 ⑧ 이력 행). */
export const IDENTITY_ACTION_LABEL: Record<IdentityAction, string> = {
  verify: "검증", correct: "교정", profile_set: "프로필 저장", revert: "되돌림", // 행 라벨(명사) — 버튼 "되돌리기"(동사)와 문자열을 갈라 렌더 단언이 섞이지 않게
};

/** 사람이 "지금 S2 프로필이 맞다"로 확정한 행(action verify · actor user — identity confirm API)의 라벨. */
export const USER_CONFIRM_LABEL = "사람 확인";

/** 사람이 정체성을 확정한 행인가 — actor user ∧ action ≠ revert(사람 확인 verify · 지정 correct). 되돌리기 행은 확정이 아니라
 *  llm 행을 되감은 기록이라 빠진다. 이 행보다 앞선 자동 판정은 되돌릴 수 없다(identity-revert/logic.ts HUMAN_AFTER — 같은 술어). */
export function isHumanDecision(r: { action: IdentityAction; actor: "llm" | "user" }): boolean {
  return r.actor === "user" && r.action !== "revert";
}

/** 정체성 블록의 [되돌리기]를 달 행 — 최신순 목록에서 아직 서 있는 가장 최신 llm 행(verify·correct·profile_set). 단 그보다
 *  뒤에(목록에서 앞에) 사람 확정 행이 있으면 없다(null) — 버튼을 눌러야 409를 아는 일이 없게, 서버(identity-revert)와 같은 규칙. */
export function newestRevertibleRevisionId(
  rowsNewestFirst: readonly { id: string; action: IdentityAction; actor: "llm" | "user"; revertedById: string | null }[],
): string | null {
  for (const r of rowsNewestFirst) {
    if (isHumanDecision(r)) return null;
    if (r.actor === "llm" && r.action !== "revert" && r.revertedById == null) return r.id;
  }
  return null;
}

/** 원장 행 라벨 — action 라벨에 actor를 얹는다: verify를 사람이 남겼으면 검증기 판정이 아니라 사람 확인이다. */
export function identityRowLabel(r: { action: IdentityAction; actor: "llm" | "user" }): string {
  return r.action === "verify" && r.actor === "user" ? USER_CONFIRM_LABEL : IDENTITY_ACTION_LABEL[r.action];
}

/** null(identity_checked_at 전) = 미검증. */
export function identityBadge(verdict: IdentityVerdict | null): string {
  return verdict == null ? "미검증" : IDENTITY_VERDICT_LABEL[verdict];
}

/** 스펙 §4.7 — verify_attempts ≥ 3(요청 없이)일 때 헤더 배지 문구. 버튼이 0으로 리셋한다. */
export const AUTO_FAILED_BADGE = "자동 처리 3회 실패 — 갱신/재검증 버튼으로 재시도";

/**
 * 재검증 버튼의 성공 문구(스펙 §5.3 · §13 "버튼이 죽어 보임") — 응답 warning(공급자 한도 정지 안내)이 있으면
 * **그것이 먼저다**: 다음 회차에 처리된다고 말해 놓고 공급자가 멈춰 아무 일도 안 일어나면 그게 죽어 보이는 버튼이다.
 * warning이 없을 때만 스냅샷 유무로 갈린다(correct 되돌리기 직후엔 profile_snapshot이 null이라 최초 버킷
 * 술어가 스냅샷을 요구해 다음 authors 잡 회차 뒤에 선정된다).
 */
export function reverifyMessage(warning: string | undefined, snapshotPresent: boolean): string {
  const tail = warning
    ?? (snapshotPresent
      ? "다음 러너 회차에 처리됩니다"
      : "재수확 대기(저자 프로필 잡 — 매일 한 회차 · 잡 관리에서 [지금 실행] — 뒤 선정)");
  return `재검증을 요청했습니다 — ${tail}`;
}

/**
 * paper_authors.position(0-base — harvest.ts:74 `position: i`)·저자 수 → 순번 라벨.
 * "교신"은 데이터에 없다(paper_authors에 corresponding 표지 없음) — 말미 저자를 "말미"로만 부른다
 * (교신 관례로 읽는 것은 사용자 몫 — 없는 사실을 라벨로 만들지 않는다).
 */
export function authorPositionLabel(position: number, authorCount: number): string {
  if (position === 0) return "1저자";
  if (authorCount >= 2 && position === authorCount - 1) return "말미";
  return "공저";
}

/** S2 프로필 링크 — links 컬럼에 저장하지 않고 id에서 결정론 조립(스펙 §3.1). */
export function s2AuthorUrl(s2AuthorId: string): string {
  return `https://www.semanticscholar.org/author/${encodeURIComponent(s2AuthorId)}`;
}

/** 서재 밖 논문 표의 제목 링크 — arXiv 우선(원문), 없으면 S2(cited-by-tab.tsx:13-15와 같은 우선순위). */
export function snapPaperUrl(snap: { s2Id: string; arxivId: string | null }): string {
  return snap.arxivId ? `https://arxiv.org/abs/${snap.arxivId}` : `https://www.semanticscholar.org/paper/${snap.s2Id}`;
}

/**
 * 원장 before→after 한 줄 요약(스펙 §9 ⑧) — 바뀐 필드만 "필드 전→후"를 " · "로 잇는다.
 * 비교 대상은 IdentitySnapshot 6키 중 사람이 읽을 4축(S2 id·이름·소속·링크 수). s2IdAliases·aliases는
 * 요약에서 생략(전문은 접이식 JSON이 아니라 evidence 툴팁 — 요약이 길어지면 이력 행이 읽히지 않는다).
 */
export function summarizeIdentityChange(before: IdentitySnapshot | null, after: IdentitySnapshot | null): string {
  if (before == null || after == null) return "(이전 없음)";
  const parts: string[] = [];
  if (before.s2AuthorId !== after.s2AuthorId) parts.push(`S2 ${before.s2AuthorId ?? "—"}→${after.s2AuthorId ?? "—"}`);
  if (before.name !== after.name) parts.push(`이름 ${before.name}→${after.name}`);
  if (before.currentAffiliation !== after.currentAffiliation) parts.push(`소속 ${before.currentAffiliation ?? "—"}→${after.currentAffiliation ?? "—"}`);
  const lb = before.links?.length ?? 0;
  const la = after.links?.length ?? 0;
  if (lb !== la) parts.push(`링크 ${lb}→${la}`);
  return parts.length === 0 ? "변경 없음" : parts.join(" · ");
}
