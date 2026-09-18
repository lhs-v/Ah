// "어떤 곳인가" ②(기관 스펙 §8) — definition 절(ENTITY_MARKDOWN.institution = ConceptMarkdown) + 출처 배지.
// 없을 때의 문구는 **왜 없는지**를 말한다: 흡수됨(정본은 흡수처) / 최초 검증 전(임계 편수 미만이면 영영 안 온다)
// / 그 외(검증은 돌았는데 절이 비었다 — 갱신 버튼이 탈출구). 저자 §9 ③의 verdict별 문구와 같은 판단.
import type { InstitutionDetail } from "@/classify/lens-queries";
import { INSTITUTION_ENTITY_MIN_PAPERS } from "@/db/schema";
import { descriptionSourceLabel } from "@/classify/entity-description";
import { ENTITY_MARKDOWN } from "@/app/entity-kind-ui";

export function InstitutionProfileSection({ detail: d }: { detail: InstitutionDetail }) {
  const Markdown = ENTITY_MARKDOWN.institution;
  const sourceLabel = descriptionSourceLabel(d.description.source);
  if (d.description.text) {
    return (
      <div style={{ marginTop: 16, maxWidth: 760 }}>
        {sourceLabel && <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 6 }}>{sourceLabel}</div>}
        <Markdown content={d.description.text} />
      </div>
    );
  }
  const text = d.mergedInto != null
    ? "흡수된 기관 — 프로필은 흡수처에 있습니다."
    : d.profileCheckedAt == null
      ? `아직 프로필이 없습니다(서재 ${INSTITUTION_ENTITY_MIN_PAPERS}편 이상이면 검증기가 씁니다).`
      : "아직 프로필이 없습니다.";
  return <p style={{ fontSize: 14, color: "var(--muted)", marginTop: 16 }}>{text}</p>;
}
