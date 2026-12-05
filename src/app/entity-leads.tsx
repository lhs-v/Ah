// 엔티티 상세 머리 끝 소개 칸(2026-11-27 — 사용자 "일단 현재 구조로는 C가 좋아보이는데" → "추천대로 1번으로 해줘" ·
// "기관 관련해서도 동일하게 개선해줘"). 저자·기관 페이지가 이 부품 하나를 쓴다.
//   - 2026-12-06 멈춤 — 호출 종류 설계 §4: 이 자리는 소개와 '내 서재에서' 두 칸이었다. '내 서재에서' 글은 더 쓰지 않아 머리에서 내렸다 —
//     저장된 글은 지우지 않고 관리(▸) 안 절 보기(EntitySectionsView)에서 본문 · 출처 · ✎와 함께 본다(설계 §4.4). 머리는 소개 한 칸만 선다.
//   - 원문 마크다운 그대로(ENTITY_MARKDOWN — 출처 링크가 산다: 저자 소개 328개 중 174개가 본문에 링크, 74개는 머리 링크 줄에 없는 주소).
//   - 더 보기 없음 — 지도 카드는 미리보기라 첫 문장 + 더 보기(introLeadOf), 페이지는 그 사람·곳을 알려고 온 곳이라 전문.
//   - 칸 머리는 정본 INTRO_HEAD(지도 카드와 같은 말). 칸 모양은 LeadText(지도 카드·논문 요약과 같은 금색 줄).
//   - 한 칸이라 글 열 폭 READ_MEASURE_W로 묶는다. 소개가 없으면 그 칸에 "왜 없는지" 한 줄(absent)이 서고, 그것도 없으면 아무것도 그리지 않는다.
import { LeadText } from "@/app/graph/lead-text";
import { ENTITY_MARKDOWN } from "@/app/entity-kind-ui";
import { INTRO_HEAD } from "@/app/entity-labels";
import { FS, READ_MEASURE_W } from "@/app/home/home-scale";

const MUTED_LINE: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)", margin: "2px 0 0" };

export function EntityLeads({ kind, definition, absent }: {
  kind: "author" | "institution";
  /** 정의 절 원문(마크다운) — 없으면 null */
  definition: string | null;
  /** 소개가 없을 때 그 칸에 서는 "왜 없는지" 한 줄(저자 introAbsentText · 기관 introNoneText) — null이면 칸을 세우지 않는다 */
  absent: string | null;
}) {
  const Markdown = ENTITY_MARKDOWN[kind];
  const intro = definition
    ? <LeadText head={INTRO_HEAD}><Markdown content={definition} /></LeadText>
    : absent ? <LeadText head={INTRO_HEAD}><p style={MUTED_LINE}>{absent}</p></LeadText> : null;
  if (intro == null) return null;
  return (
    <div className="entity-leads">
      <div className="entity-leads-grid" style={{ maxWidth: READ_MEASURE_W }}>
        {intro}
      </div>
    </div>
  );
}
