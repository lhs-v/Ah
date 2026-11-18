// 소개(기관 스펙 §17.4 기관 — 머리 바로 아래): definition 절(ENTITY_MARKDOWN.institution = ConceptMarkdown)을 두 줄까지 보이고 `더 보기`로 편다
// (ClampMore). 출처 배지("정리됨" 같은 내부 말)는 여기 두지 않는다 — 출처·편집·수정 이력은 `▸ 관리`의 "자동으로 쓴 소개 전문"이 든다.
// 없을 때의 문구는 **왜 없는지**를 말한다: 아직 자동 소개가 오지 않았다(서재 논문이 문턱 미만이면 오지 않는다).
// (흡수된 기관은 페이지가 흡수처로 redirect해 여기 오지 않는다.)
import type { InstitutionDetail } from "@/classify/lens-queries";
import { INSTITUTION_ENTITY_MIN_PAPERS } from "@/db/schema";
import { ENTITY_MARKDOWN } from "@/app/entity-kind-ui";
// 깊이 읽기(2026-10-07 통일 2묶음): 정의 본문의 글 열 640은 home-scale 정본(옛 760) — 저자 프로필 절과 같은 값.
import { FS, READ_MEASURE_W } from "@/app/home/home-scale";
import { introEmptyText } from "@/institutions/position-words";
import { ClampMore } from "@/app/clamp-more";

export function InstitutionProfileSection({ detail: d }: { detail: InstitutionDetail }) {
  const Markdown = ENTITY_MARKDOWN.institution;
  if (d.description.text) {
    return (
      <div style={{ marginTop: 16, maxWidth: READ_MEASURE_W }}>
        <ClampMore id="institution-intro"><Markdown content={d.description.text} /></ClampMore>
      </div>
    );
  }
  return <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 16 }}>{introEmptyText(INSTITUTION_ENTITY_MIN_PAPERS)}</p>;
}

/** 관리 접힘 안의 소개 전문(마크다운 그대로 — 출처·✎·수정 이력은 그 아래 EntitySectionsView가 잇는다). */
export function InstitutionProfileFull({ detail: d }: { detail: InstitutionDetail }) {
  const Markdown = ENTITY_MARKDOWN.institution;
  if (!d.description.text) return null;
  return <div style={{ maxWidth: READ_MEASURE_W }}><Markdown content={d.description.text} /></div>;
}
