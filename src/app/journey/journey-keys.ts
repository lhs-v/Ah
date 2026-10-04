// 키 입력 포커스·수정키 규칙 한 벌(스펙 §6.1 한 편 모드에서 시작 — 2026-10-04 인박스 무대가 이어 쓴다).
// **입력 포커스 중에는 키를 가로채지 않는다** — 팔레트의 ⌘K는 전역 관례라 가로채지만, 무대 키는 카드 안
// 입력칸(arXiv ID·S2 id·게재 연도)의 것을 훔치지 않는다. 인박스 무대 키(src/app/inbox/inbox-stage-logic.ts
// stageKeyAction — 10-04 써 본 뒤 ←/→ 카드 넘기기만 남았다)가 이 두 규칙을 쓴다.
// (구 덱 공용 훅 useDeckKeys·useJourneyKeys와 키 표 journeyKeyAction은 2026-10-04 인박스 태스크 4에서 지웠다 — 그 훅을 쓰던
//  /inbox 여정 큐 한 편 모드와 /venues/confirm 덱이 인박스 무대로 대체됐다.)
// 리더(/papers/[id])의 j/k는 스크롤이라 이 규칙과 무관하다(리더는 읽기 화면이지 덱이 아니다 — 의도된 차이).
// 순수 모듈 — import 0(node 환경에서 그대로 테스트된다).

/** 포커스 대상의 최소 형상 — DOM 타입에 묶지 않아 node 환경에서 그대로 테스트된다. */
export type KeyTargetLike = { tagName?: string; isContentEditable?: boolean } | null;

const TYPING_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);
// Enter가 자기 기본 동작(누르기·따라가기)을 갖는 요소 — 여기 포커스가 있으면 Enter를 가로채지 않는다(audit A28:
// 다른 버튼에 포커스를 두고 Enter를 치면 preventDefault 뒤 [맞음]이 눌렸다). j/k/Esc는 그대로 통한다.
const ENTER_NATIVE_TAGS = new Set(["BUTTON", "A"]);

/**
 * 입력 포커스 규칙 — 이 키를 포커스 대상에게 맡겨야 하면 true(무대가 가로채지 않는다).
 * 입력·textarea·select·contenteditable은 모든 키를, 버튼·링크는 Enter만 가져간다.
 */
export function keyBelongsToTarget(key: string, target: KeyTargetLike): boolean {
  if (!target) return false;
  if (target.isContentEditable === true) return true;
  const tag = target.tagName?.toUpperCase();
  if (tag && TYPING_TAGS.has(tag)) return true;
  return key === "Enter" && tag != null && ENTER_NATIVE_TAGS.has(tag);
}

/** 수정키 규칙 — ⌘·Ctrl·Alt가 눌렸으면 전역 단축키(⌘K 등)의 몫이라 무대는 손대지 않는다. */
export function hasCommandModifier(e: { metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean }): boolean {
  return e.metaKey === true || e.ctrlKey === true || e.altKey === true;
}
