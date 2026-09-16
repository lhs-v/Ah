// "누구인가" ③(저자 스펙 §9) — definition 절(ENTITY_MARKDOWN.author = ConceptMarkdown) + 출처 배지. 없으면
// verdict별 문구: ambiguous(정체성 미확정 — 절 미저장이 계약 §5.1) · corrected(교정 회차는 절을 쓰지 않는다 —
// 버킷 2가 스냅샷 후 첫 프로필을 자동 작성) · 그 외 "아직 프로필이 없습니다". 벤치마크 상세 정의 블록 동형.

import type { AuthorDetail } from "@/classify/lens-queries";
import { descriptionSourceLabel } from "@/classify/entity-description";
import { ENTITY_MARKDOWN } from "@/app/entity-kind-ui";

export function AuthorProfileSection({ detail: d }: { detail: AuthorDetail }) {
  const Markdown = ENTITY_MARKDOWN.author;
  const sourceLabel = descriptionSourceLabel(d.description.source);
  if (d.description.text) {
    return (
      <div style={{ marginTop: 16, maxWidth: 760 }}>
        {sourceLabel && <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 6 }}>{sourceLabel}</div>}
        <Markdown content={d.description.text} />
      </div>
    );
  }
  const text = d.identityVerdict === "ambiguous"
    ? "정체성 미확정 — 프로필 생략"
    : d.identityVerdict === "corrected"
      ? "교정됨 — 다음 주간 수확 후 자동 작성"
      : "아직 프로필이 없습니다.";
  return <p style={{ fontSize: 14, color: "var(--muted)", marginTop: 16 }}>{text}</p>;
}
