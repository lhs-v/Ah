// 엔티티 상세 머리 끝 두 칸 — 소개 · 내 서재에서(2026-11-27 — 사용자 "일단 현재 구조로는 C가 좋아보이는데" → "추천대로 1번으로 해줘" ·
// "기관 관련해서도 동일하게 개선해줘"). 저자·기관 페이지가 이 부품 하나를 쓴다.
//   - 원문 마크다운 그대로(ENTITY_MARKDOWN — 출처 링크가 산다: 저자 소개 328개 중 174개가 본문에 링크, 74개는 머리 링크 줄에 없는 주소).
//   - 더 보기 없음 — 지도 카드는 미리보기라 첫 문장 + 더 보기(introLeadOf), 페이지는 그 사람·곳을 알려고 온 곳이라 전문.
//   - 칸 머리는 정본: 소개 INTRO_HEAD(지도 카드와 같은 말) · 내 서재에서 SECTION_LABEL_BY_KIND[kind].usage. 칸 모양은 LeadText(지도 카드·논문 요약과 같은 금색 줄).
//   - 칸 폭 600 이상이면 나란히, 좁으면 위아래(globals.css .entity-leads — 기기 폭이 아니라 칸 폭으로 접는다). 한 칸이면 글 열 폭 READ_MEASURE_W.
//   - 내 서재에서 아래 "언제 기준" 줄(position-words libraryAsOfText) — 재료는 review-baseline libraryReviewOf(검증기 다시 쓰기 선별과 같은 차집합).
//   - 관리(▸)는 같은 글을 되풀이하지 않는다 — 출처·✎·고친 이력만(EntitySectionsView textShownAbove).
import { LeadText } from "@/app/graph/lead-text";
import { ENTITY_MARKDOWN } from "@/app/entity-kind-ui";
import { INTRO_HEAD, SECTION_LABEL_BY_KIND } from "@/app/entity-labels";
import { libraryAsOfText } from "@/institutions/position-words";
import { fmtDayKo } from "@/app/format-time";
import { FS, FS_BADGE, READ_MEASURE_W } from "@/app/home/home-scale";

/** 내 서재에서 칸의 때 — 마지막 LLM 검토 시각 · 그 뒤 붙은 서재 논문 수 · 사람이 고친 글(잠김)인가. 검토 기록이 없으면 null(줄을 세우지 않는다). */
export type LibraryAsOf = { reviewedAt: Date; fresh: number; locked: boolean };

const MUTED_LINE: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)", margin: "2px 0 0" };
const AS_OF_LINE: React.CSSProperties = { fontSize: FS_BADGE, color: "var(--muted)", margin: "4px 0 0" };

export function EntityLeads({ kind, definition, usage, asOf, absent }: {
  kind: "author" | "institution";
  /** 정의 절 원문(마크다운) — 없으면 null */
  definition: string | null;
  /** usage 절 원문(마크다운) — 없으면 null */
  usage: string | null;
  asOf: LibraryAsOf | null;
  /** 소개가 없을 때 그 칸에 서는 "왜 없는지" 한 줄(저자 introAbsentText · 기관 introEmptyText) — null이면 칸을 세우지 않는다 */
  absent: string | null;
}) {
  const Markdown = ENTITY_MARKDOWN[kind];
  const intro = definition
    ? <LeadText head={INTRO_HEAD}><Markdown content={definition} /></LeadText>
    : absent ? <LeadText head={INTRO_HEAD}><p style={MUTED_LINE}>{absent}</p></LeadText> : null;
  const library = usage ? (
    <LeadText head={SECTION_LABEL_BY_KIND[kind].usage}>
      <Markdown content={usage} />
      {asOf && <p style={AS_OF_LINE}>{libraryAsOfText({ reviewedOn: fmtDayKo(asOf.reviewedAt), fresh: asOf.fresh, locked: asOf.locked })}</p>}
    </LeadText>
  ) : null;
  if (intro == null && library == null) return null;
  const two = intro != null && library != null;
  // 한 칸이면 글 열 폭(READ_MEASURE_W 640)으로 묶는다 — 두 칸이면 칸마다 틀(864)의 반이라 이미 그 안이다.
  return (
    <div className="entity-leads">
      <div className={`entity-leads-grid${two ? " two" : ""}`} style={two ? undefined : { maxWidth: READ_MEASURE_W }}>
        {intro}
        {library}
      </div>
    </div>
  );
}
