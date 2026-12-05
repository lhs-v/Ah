// 저자 소개가 없을 때의 말(2026-11-27 — 소개 본문은 머리 끝 소개 칸 app/entity-leads.tsx가 원문으로 보인다. 관리 안 "자동으로 쓴 소개 전문"은 걷었다 —
// 같은 글을 한 페이지에 두 번 보이지 않는다). 없을 때의 문구는 **왜 없는지**를 쉬운 말로 말한다(§17.1 규칙 3 — 잡·러너 대신).
//   ⚠ "바로잡은 뒤 다음 자동 처리에서 씀"은 **profile_snapshot_at_refresh가 아직 null일 때만** — 그 값이 섰다는 것은 갱신 회차가 이미 돌았다는 뜻이라
//     약속이 거짓이 된다. 그 경우엔 일반 문구로 떨어뜨린다(절이 잠겼거나 변화 없음으로 끝난 것 — 사용자가 갱신 요청을 다시 누를 수 있다).

import type { AuthorDetail } from "@/classify/lens-queries";
import { AUTHOR_ENTITY_MIN_PAPERS } from "@/db/schema";
import { introNoneText } from "@/institutions/position-words";

export const PROFILE_AMBIGUOUS_TEXT = "신원이 모호해 소개를 쓰지 않았습니다.";
export const PROFILE_CORRECTED_TEXT = "신원을 바로잡았습니다 — 다음 자동 처리에서 소개를 씁니다.";

/**
 * 소개 칸이 비었을 때 그 자리에 서는 "왜 없는지" 한 줄(머리 끝 소개 칸 — app/entity-leads.tsx) — 소개가 있으면 null. 서재 3편 이상이면
 * 신원 모호 · 바로잡은 뒤 다음 자동 처리를 먼저 보고, 그 밖은 기관과 같은 말(introNoneText — 문턱 미만이면 문턱 · 넘었으면 아직 없음).
 */
export function introAbsentText(d: AuthorDetail): string | null {
  if (d.description.text) return null;
  const n = d.libraryPapers.length;
  if (n >= AUTHOR_ENTITY_MIN_PAPERS && d.identityVerdict === "ambiguous") return PROFILE_AMBIGUOUS_TEXT;
  if (n >= AUTHOR_ENTITY_MIN_PAPERS && d.identityVerdict === "corrected" && d.profileSnapshotAtRefresh == null) return PROFILE_CORRECTED_TEXT;
  return introNoneText(n, AUTHOR_ENTITY_MIN_PAPERS);
}
