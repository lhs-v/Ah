// "어떤 곳인가" ②(기관 스펙 §8) — definition 절(ENTITY_MARKDOWN.institution = ConceptMarkdown) + 출처 배지.
// 없을 때의 문구는 **왜 없는지**를 말한다: 최초 검증 전(임계 편수 미만이면 영영 안 온다) / 그 외(검증은 돌았는데 절이
// 비었다 — 갱신 버튼이 탈출구). 저자 §9 ③의 verdict별 문구와 같은 판단. (흡수된 기관은 페이지가 흡수처로 redirect해 여기 오지 않는다.)
import type { InstitutionDetail } from "@/classify/lens-queries";
import { INSTITUTION_ENTITY_MIN_PAPERS } from "@/db/schema";
import { descriptionSourceLabel } from "@/classify/entity-description";
import { ENTITY_MARKDOWN } from "@/app/entity-kind-ui";
// 깊이 읽기(2026-10-07 통일 2묶음): 정의 본문의 글 열 640은 home-scale 정본(옛 760) — 저자 프로필 절과 같은 값.
import { FS, READ_MEASURE_W } from "@/app/home/home-scale";

export function InstitutionProfileSection({ detail: d }: { detail: InstitutionDetail }) {
  const Markdown = ENTITY_MARKDOWN.institution;
  const sourceLabel = descriptionSourceLabel(d.description.source);
  if (d.description.text) {
    return (
      <div style={{ marginTop: 16, maxWidth: READ_MEASURE_W }}>
        {sourceLabel && <div style={{ fontSize: FS[0], color: "var(--muted)", marginBottom: 6 }}>{sourceLabel}</div>}
        <Markdown content={d.description.text} />
      </div>
    );
  }
  const text = d.profileCheckedAt == null
    ? `아직 프로필이 없습니다(서재 ${INSTITUTION_ENTITY_MIN_PAPERS}편 이상이면 검증기가 씁니다).`
    : "아직 프로필이 없습니다.";
  return <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 16 }}>{text}</p>;
}
