// 기관 상세 표 3종 ⑥⑦⑧(기관 스펙 §8) — 연도별 서재 논문 · 서재 저자 · 유입/유출.
// 셋을 한 파일에 두는 이유: 같은 13px 표 문법을 공유하고(열 패딩·구분선·muted 색) 전부 순수 렌더라
// 한 렌더 테스트가 함께 닫는다. 링크는 withFrom(backPath)로 복귀 좌표를 싣는다 — 다만 nav-back.ts는
// 이번 사이클 무접촉(D12)이라 "/institutions/..."는 허용 목록에 없어 ?from이 조용히 탈락한다.
// 코디네이터가 그 2줄을 커밋하면 같은 코드가 그날부터 복귀 좌표를 싣는다(withFrom 계약이 그렇게 생겼다).

import Link from "next/link";
import type { InstitutionAuthorRow, InstitutionMoveRow, InstitutionPaperRow } from "@/classify/lens-queries";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { withFrom } from "@/app/nav-back";
import { authorPositionLabel } from "@/app/authors/author-labels";

const H2: React.CSSProperties = { fontSize: 14, color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 };
const TD: React.CSSProperties = { padding: "4px 8px", verticalAlign: "top" };
const TH: React.CSSProperties = { padding: "4px 8px" };
const TABLE: React.CSSProperties = { width: "100%", borderCollapse: "collapse", fontSize: 13 };
const HEAD_ROW: React.CSSProperties = { color: "var(--muted)", textAlign: "left", borderBottom: "1px solid var(--border)" };

/** ⑥ 연도별 서재 논문 — 이 기관 소속으로 참여한 저자를 순번 라벨과 함께 칩으로. */
export function InstitutionPapers(props: { papers: InstitutionPaperRow[]; backPath: string }) {
  const { papers, backPath } = props;
  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={H2}>연도별 서재 논문 {papers.length}편</h2>
      {papers.length === 0 ? (
        <p style={{ fontSize: 13, color: "var(--muted)", margin: 0 }}>아직 이 기관의 서재 논문이 없습니다.</p>
      ) : (
        papers.map((p) => (
          <div key={p.id} style={{ display: "flex", alignItems: "baseline", gap: 10, padding: "0.45rem 0.4rem", borderBottom: "1px solid var(--border)", minWidth: 0, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12, color: "var(--muted)", flex: "0 0 auto", width: 40 }}>{p.year ?? "—"}</span>
            <Link href={withFrom(`/papers/${p.id}`, backPath)} title={p.title ?? undefined} style={{ fontSize: 14, color: "var(--text)", textDecoration: "none", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", flex: 1, minWidth: 0 }}>
              {p.title ?? "(제목 인식 중)"}
            </Link>
            {/* via: author_affiliation은 저자 소속으로 접힌 것, paper_org는 논문 단위 기관 표기(§3.4 보조 규칙). */}
            {p.via === "paper_org" && <span style={{ fontSize: 11, color: "var(--muted)", flex: "0 0 auto" }}>논문 단위 기관</span>}
            {p.authors.map((a) => (
              <span key={a.slug} style={{ display: "inline-flex", alignItems: "baseline", gap: 4, flex: "0 0 auto" }}>
                <Link href={withFrom(ENTITY_PAGE_HREF.author(a.slug), backPath)} style={{ fontSize: 11, color: "var(--link)", border: "1px dashed var(--border)", borderRadius: 999, padding: "1px 8px", textDecoration: "none", whiteSpace: "nowrap" }}>
                  {a.name}
                </Link>
                <span style={{ fontSize: 11, color: "var(--muted)" }}>{authorPositionLabel(a.position, p.authorCount)}</span>
              </span>
            ))}
          </div>
        ))
      )}
    </section>
  );
}

/** ⑦ 서재 저자 — 이 기관 소속으로 쓴 편수 내림. "→ 현재 X"는 현재 소속이 이 기관이 **아닐 때만**(축이 다른 층). */
export function InstitutionAuthors(props: { rows: InstitutionAuthorRow[]; backPath: string }) {
  const { rows, backPath } = props;
  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={H2}>서재 저자 {rows.length}명</h2>
      {rows.length === 0 ? (
        <p style={{ fontSize: 13, color: "var(--muted)", margin: 0 }}>이 기관 소속으로 기록된 서재 저자가 없습니다.</p>
      ) : (
        <table style={TABLE}>
          <thead>
            <tr style={HEAD_ROW}>
              <th style={TH}>저자</th>
              <th style={{ ...TH, textAlign: "right" }}>편수</th>
              <th style={TH}>현재 소속</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.authorId} style={{ borderBottom: "1px solid var(--border)" }}>
                <td style={TD}>
                  <Link href={withFrom(ENTITY_PAGE_HREF.author(r.slug), backPath)} style={{ color: "var(--text)" }}>{r.name}</Link>
                </td>
                <td style={{ ...TD, textAlign: "right" }}>{r.papers}</td>
                <td style={{ ...TD, color: "var(--muted)" }}>
                  {r.currentDiffers ? (
                    <>
                      {"→ 현재 "}
                      {r.currentInstitutionSlug ? (
                        <Link href={ENTITY_PAGE_HREF.institution(r.currentInstitutionSlug)} style={{ color: "var(--link)", textDecoration: "none" }}>
                          {r.currentAffiliation}
                        </Link>
                      ) : (
                        r.currentAffiliation
                      )}
                    </>
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function MoveTable(props: { title: string; rows: InstitutionMoveRow[]; emptyText: string; otherLabel: string; backPath: string }) {
  const { title, rows, emptyText, otherLabel, backPath } = props;
  return (
    <div style={{ marginTop: 10 }}>
      <h3 style={{ fontSize: 13, color: "var(--muted)", margin: "0 0 6px" }}>{title} · {rows.length}건</h3>
      {rows.length === 0 ? (
        <p style={{ fontSize: 12, color: "var(--muted)", margin: 0 }}>{emptyText}</p>
      ) : (
        <table style={{ ...TABLE, fontSize: 12 }}>
          <thead>
            <tr style={HEAD_ROW}>
              <th style={TH}>저자</th><th style={TH}>연도</th><th style={TH}>{otherLabel}</th><th style={TH}>원천</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m, i) => (
              <tr key={`${m.authorSlug}:${m.otherSlug ?? "?"}:${m.year ?? "now"}:${i}`} style={{ borderBottom: "1px solid var(--border)" }}>
                <td style={TD}>
                  <Link href={withFrom(ENTITY_PAGE_HREF.author(m.authorSlug), backPath)} style={{ color: "var(--text)" }}>{m.authorName}</Link>
                </td>
                {/* year null = authors.current_affiliation 꼬리(= "지금") — T3 institutionMovements 계약. */}
                <td style={{ ...TD, color: "var(--muted)" }}>{m.year ?? "현재"}</td>
                <td style={TD}>
                  {m.otherSlug ? (
                    <Link href={ENTITY_PAGE_HREF.institution(m.otherSlug)} style={{ color: "var(--link)", textDecoration: "none" }}>{m.otherName}</Link>
                  ) : (
                    <span style={{ color: "var(--muted)" }}>{m.otherName}</span>
                  )}
                </td>
                <td style={{ ...TD, color: "var(--muted)" }}>{m.source === "paper" ? "논문" : "현재 소속"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** ⑧ 유입·유출 — 원천은 T3 institutionMovements 하나(그래프와 같은 재료). 표가 두 개인 이유: 방향이
 *  섞이면 "누가 왔나/갔나"를 읽는 데 매번 화살표를 해석해야 한다(저자 서재 밖 표 2개와 같은 판단). */
export function InstitutionMoves(props: { movesIn: InstitutionMoveRow[]; movesOut: InstitutionMoveRow[]; backPath: string }) {
  const { movesIn, movesOut, backPath } = props;
  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={H2}>저자 유입·유출</h2>
      <MoveTable title="유입" rows={movesIn} emptyText="유입 없음" otherLabel="이전 기관" backPath={backPath} />
      <MoveTable title="유출" rows={movesOut} emptyText="유출 없음" otherLabel="다음 기관" backPath={backPath} />
    </section>
  );
}
