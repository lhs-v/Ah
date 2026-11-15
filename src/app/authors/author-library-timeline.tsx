// 서재 논문 궤적 ⑥(저자 스펙 §9) — 연도순 타임라인(벤치마크 사용 타임라인 행 문법) + 저자 순번(1저자/말미/공저)·
// paper_authors.affiliation(그 논문 첫 쪽에 이 저자로 적힌 첫 소속 — 기관 스펙 §15.1)·서재 공저자 칩(→ /authors/[slug], withFrom backPath).

import Link from "next/link";
import type { AuthorDetail, AuthorLibraryPaperRow } from "@/classify/lens-queries";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { withFrom } from "@/app/nav-back";
import { authorPositionLabel } from "@/app/authors/author-labels";
import { aliasKey } from "@/institutions/rebuild";
import { FS, FS_BADGE } from "@/app/home/home-scale";

export function AuthorLibraryTimeline(props: {
  papers: AuthorLibraryPaperRow[];
  backPath: string;
  /** 기관 사이클 §8 — 접힌 소속만 기관 링크. 페이지가 detail에서 그대로 내려준다(헤더와 같은 표). */
  affiliationInstitutions: AuthorDetail["affiliationInstitutions"];
}) {
  const { papers, backPath, affiliationInstitutions } = props;
  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>서재 논문 궤적</h2>
      {papers.length === 0 ? (
        <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>아직 서재에 이 저자의 논문이 없습니다.</p>
      ) : (
        papers.map((p) => (
          <div key={p.id} style={{ display: "flex", alignItems: "baseline", gap: 10, padding: "0.45rem 0.4rem", borderBottom: "1px solid var(--border)", minWidth: 0, flexWrap: "wrap" }}>
            <span style={{ fontSize: FS[0], color: "var(--muted)", flex: "0 0 auto", width: 40 }}>{p.year ?? "—"}</span>
            <Link href={withFrom(`/papers/${p.id}`, backPath)} title={p.title ?? undefined} style={{ fontSize: FS[0], color: "var(--text)", textDecoration: "none", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", flex: 1, minWidth: 0 }}>
              {p.title ?? "(제목 인식 중)"}
            </Link>
            <span style={{ fontSize: FS_BADGE, color: "var(--muted)", flex: "0 0 auto" }}>{authorPositionLabel(p.position, p.authorCount)}</span>
            {/* 조회 키는 T3 aliasKey 한 벌(D22) — 헤더와 같은 표·같은 키다. */}
            {p.affiliation && (
              <span style={{ fontSize: FS_BADGE, color: "var(--muted)", flex: "0 0 auto" }}>
                {affiliationInstitutions[aliasKey(p.affiliation)] ? (
                  <Link href={ENTITY_PAGE_HREF.institution(affiliationInstitutions[aliasKey(p.affiliation)].slug)} style={{ color: "var(--link)", textDecoration: "none" }}>
                    {p.affiliation}
                  </Link>
                ) : (
                  p.affiliation
                )}
              </span>
            )}
            {p.coauthors.length > 0 && (
              <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap", flex: "0 0 auto" }}>
                {p.coauthors.map((c) => (
                  <Link key={c.authorId} href={withFrom(ENTITY_PAGE_HREF.author(c.slug), backPath)} style={{ fontSize: FS_BADGE, color: "var(--link)", border: "1px dashed var(--border)", borderRadius: 999, padding: "1px 8px", textDecoration: "none", whiteSpace: "nowrap" }}>
                    {c.name}
                  </Link>
                ))}
              </span>
            )}
          </div>
        ))
      )}
    </section>
  );
}
