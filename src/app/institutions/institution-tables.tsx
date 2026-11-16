// 기관 상세 표 3종 ⑥⑦⑧(기관 스펙 §8) — 연도별 서재 논문 · 서재 저자 · 유입/유출 + 산하를 둔 기관의 산하 기관 표(§15.6).
// 한 파일에 두는 이유: 같은 13px 표 문법을 공유하고(열 패딩·구분선·muted 색) 전부 순수 렌더라
// 한 렌더 테스트가 함께 닫는다. 링크는 withFrom(backPath)로 복귀 좌표를 싣는다("/institutions"는
// nav-back 허용 목록에 있다 — audit A24).
// 논문 목록 범위(계열 전체 | 직접 — ?scope=direct)는 URL 한 칸이다(렌즈 탭·열 머리 정렬과 같은 링크 전환 — 클라 상태 없음).

import Link from "next/link";
import type { InstitutionAuthorRow, InstitutionFamilyDetail, InstitutionMoveRow, InstitutionPaperRow } from "@/classify/lens-queries";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { withFrom } from "@/app/nav-back";
import { authorPositionLabel } from "@/app/authors/author-labels";
import { PAPER_INSTITUTION_VIA_LABEL } from "@/app/institutions/institution-labels";
import { FS, FS_BADGE } from "@/app/home/home-scale";

const H2: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 };
const TD: React.CSSProperties = { padding: "4px 8px", verticalAlign: "top" };
const TH: React.CSSProperties = { padding: "4px 8px" };
const TABLE: React.CSSProperties = { width: "100%", borderCollapse: "collapse", fontSize: FS[0] };
const HEAD_ROW: React.CSSProperties = { color: "var(--muted)", textAlign: "left", borderBottom: "1px solid var(--border)" };

/** 논문 목록 범위 — 산하를 둔 기관 페이지만 고른다. 기본 = 계열 전체(헤더의 첫 수와 같은 묶음), ?scope=direct = 이 기관 자신의 링크. */
export type InstitutionPaperScope = "family" | "direct";

/** ?scope= 값 → 범위. "direct"만 직접이고 나머지(없음·오타)는 기본 계열 전체. */
export function parsePaperScope(raw: string | string[] | undefined): InstitutionPaperScope {
  return (Array.isArray(raw) ? raw[0] : raw) === "direct" ? "direct" : "family";
}

/** 범위 전환 링크 — 기본(계열 전체)은 맨 주소, 직접은 ?scope=direct. from(복귀 좌표)을 싣고 목록 자리(#papers)로 돌아온다. */
export function paperScopeHref(slug: string, scope: InstitutionPaperScope, from?: string | null): string {
  const base = `${ENTITY_PAGE_HREF.institution(slug)}${scope === "direct" ? "?scope=direct" : ""}#papers`;
  return from ? withFrom(base, from) : base;
}

export type PaperScopeSwitch = {
  value: InstitutionPaperScope;
  familyHref: string; directHref: string;
  familyCount: number; directCount: number;
};

/** 범위 전환 줄 — 렌즈 탭과 같은 링크 칩(현재 = aria-current·굵게·테두리 배경). 수를 칩에 함께 적는다(호버 없이 두 묶음의 크기가 보인다). */
function ScopeSwitch({ scope }: { scope: PaperScopeSwitch }) {
  const chip = (on: boolean): React.CSSProperties => ({
    fontSize: FS[0], padding: "3px 10px", borderRadius: 6, textDecoration: "none", whiteSpace: "nowrap",
    color: on ? "var(--text)" : "var(--muted)", background: on ? "var(--border)" : "transparent", fontWeight: on ? 600 : 400,
  });
  return (
    <nav aria-label="논문 범위" style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap", margin: "0 0 8px" }}>
      <Link href={scope.familyHref} aria-current={scope.value === "family" ? "page" : undefined} style={chip(scope.value === "family")}>
        계열 전체 {scope.familyCount}편
      </Link>
      <Link href={scope.directHref} aria-current={scope.value === "direct" ? "page" : undefined} style={chip(scope.value === "direct")}>
        직접 {scope.directCount}편
      </Link>
    </nav>
  );
}

/** ①′ 산하 기관 — 산하를 둔 계열 맨 위 페이지만(family.ts). 편수는 각 기관 자신의 링크(직접)라 합이 계열 전체보다 클 수 있다 —
 *  두 산하에 걸린 논문을 계열 전체는 한 번 센다(그 사실을 표 아래 한 줄로 말한다 — 호버가 아니라 글로). */
export function InstitutionChildren(props: { family: InstitutionFamilyDetail; directCount: number; backPath: string }) {
  const { family, directCount, backPath } = props;
  if (family.children.length === 0) return null;
  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={H2}>산하 기관 {family.children.length}곳</h2>
      <table style={TABLE}>
        <thead>
          <tr style={HEAD_ROW}>
            <th style={TH}>기관</th>
            <th style={{ ...TH, textAlign: "right" }}>편수</th>
          </tr>
        </thead>
        <tbody>
          {family.children.map((c) => (
            <tr key={c.slug} style={{ borderBottom: "1px solid var(--border)" }}>
              <td style={TD}>
                <Link href={withFrom(ENTITY_PAGE_HREF.institution(c.slug), backPath)} style={{ color: "var(--text)" }}>{c.name}</Link>
              </td>
              <td style={{ ...TD, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{c.papers}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p style={{ fontSize: FS[0], color: "var(--muted)", margin: "6px 0 0" }}>
        계열 전체 {family.paperCount}편 = 이 기관 직접 {directCount}편과 산하 기관 논문을 합친 수 — 두 곳에 함께 걸린 논문은 한 번 셉니다.
      </p>
    </section>
  );
}

/** ⑥ 연도별 서재 논문 — 이 기관 소속으로 참여한 저자를 순번 라벨과 함께 칩으로. scope가 있으면(산하를 둔 기관) 머리 아래 범위 전환 —
 *  papers는 고른 범위의 목록이다(계열 전체면 구성원 어디에 소속이든 칩이 선다). */
export function InstitutionPapers(props: { papers: InstitutionPaperRow[]; backPath: string; scope?: PaperScopeSwitch }) {
  const { papers, backPath, scope } = props;
  return (
    <section id="papers" style={{ marginTop: 20 }}>
      <h2 style={H2}>연도별 서재 논문 {papers.length}편</h2>
      {scope && <ScopeSwitch scope={scope} />}
      {papers.length === 0 ? (
        <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>아직 이 기관의 서재 논문이 없습니다.</p>
      ) : (
        papers.map((p) => (
          <div key={p.id} style={{ display: "flex", alignItems: "baseline", gap: 10, padding: "0.45rem 0.4rem", borderBottom: "1px solid var(--border)", minWidth: 0, flexWrap: "wrap" }}>
            <span style={{ fontSize: FS[0], color: "var(--muted)", flex: "0 0 auto", width: 40 }}>{p.year ?? "—"}</span>
            <Link href={withFrom(`/papers/${p.id}`, backPath)} title={p.title ?? undefined} style={{ fontSize: FS[0], color: "var(--text)", textDecoration: "none", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", flex: 1, minWidth: 0 }}>
              {p.title ?? "(제목 인식 중)"}
            </Link>
            {/* via(기관 스펙 §15.2): author_affiliation = 첫 쪽에 그 저자로 적힌 소속(배지 없음 — 옆 저자 칩이 근거다) ·
                paper_byline = 첫 쪽에 저자 표시 없이 적힌 기관(팀 바이라인) · paper_org = 그 둘이 없을 때 서재에 적어 둔 논문 단위 기관 값.
                저자 칩이 없는 두 근거만 배지를 단다 — 말은 논문 허브와 같은 PAPER_INSTITUTION_VIA_LABEL. */}
            {p.via !== "author_affiliation" && (
              <span style={{ fontSize: FS_BADGE, color: "var(--muted)", flex: "0 0 auto" }}>{PAPER_INSTITUTION_VIA_LABEL[p.via]}</span>
            )}
            {p.authors.map((a) => (
              <span key={a.slug} style={{ display: "inline-flex", alignItems: "baseline", gap: 4, flex: "0 0 auto" }}>
                <Link href={withFrom(ENTITY_PAGE_HREF.author(a.slug), backPath)} style={{ fontSize: FS_BADGE, color: "var(--link)", border: "1px dashed var(--border)", borderRadius: 999, padding: "1px 8px", textDecoration: "none", whiteSpace: "nowrap" }}>
                  {a.name}
                </Link>
                <span style={{ fontSize: FS_BADGE, color: "var(--muted)" }}>{authorPositionLabel(a.position, p.authorCount)}</span>
              </span>
            ))}
          </div>
        ))
      )}
    </section>
  );
}

/** ⑦ 서재 저자 — 이 기관 소속으로 쓴 편수 내림. "→ 현재 X"는 현재 소속이 이 기관이 **아닐 때만**(축이 다른 층).
 *  note: 산하를 둔 기관 페이지에서 이 표가 이 기관 자신의 소속만 센다는 것을 머리에 적는다("직접 소속" — 논문 목록의 계열 전체와 갈리는 수). */
export function InstitutionAuthors(props: { rows: InstitutionAuthorRow[]; backPath: string; note?: string }) {
  const { rows, backPath, note } = props;
  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={H2}>서재 저자 {rows.length}명{note ? ` · ${note}` : ""}</h2>
      {rows.length === 0 ? (
        <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>이 기관 소속으로 기록된 서재 저자가 없습니다.</p>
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
      <h3 style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 6px" }}>{title} · {rows.length}건</h3>
      {rows.length === 0 ? (
        <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>{emptyText}</p>
      ) : (
        <table style={{ ...TABLE, fontSize: FS[0] }}>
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

/** ⑧ 유입·유출 — 원천은 이동 한 규칙(movement.ts flowsOf — 그래프와 같은 재료. 산하를 둔 기관은 계열 단위라 같은 계열 안의 이동이 없다).
 *  표가 두 개인 이유: 방향이 섞이면 "누가 왔나/갔나"를 읽는 데 매번 화살표를 해석해야 한다(저자 서재 밖 표 2개와 같은 판단). */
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
