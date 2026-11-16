// 기관 상세 표 3종 ⑥⑦⑧(기관 스펙 §8) — 연도별 서재 논문 · 서재 저자 · 유입/유출 + 산하를 둔 기관의 산하 기관 표(§15.6).
// 한 파일에 두는 이유: 같은 13px 표 문법을 공유하고(열 패딩·구분선·muted 색) 전부 순수 렌더라
// 한 렌더 테스트가 함께 닫는다. 링크는 withFrom(backPath)로 복귀 좌표를 싣는다("/institutions"는
// nav-back 허용 목록에 있다 — audit A24).
// 논문 목록 범위(계열 전체 | 직접 — ?scope=direct)는 URL 한 칸이다(렌즈 탭·열 머리 정렬과 같은 링크 전환 — 클라 상태 없음).
// 저자 소속 기록(2026-11-16 시안 — 기관 스펙 §16 "이후 소속" · afterwards.ts · ?later=): 첫 쪽엔 이 기관이 없는데 저자가 그 뒤 날짜에 이 기관에
// 있던 기록으로 이어진 논문 — 이 기관 논문으로 세지 않고(머리 수·궤적·순위·⑥의 편수) 다른 표시로만 보인다. 시안 셋:
// section ⑥ 뒤 따로 선 절(InstitutionLaterPapers — 조사 §3-2 B) · inline ⑥ 목록 안에 낱말 꼬리표·흐린 제목(§3-2 A) · authors ⑧ 들어온
// 사람 단위(§3-2 C). 말은 afterwards.ts 한 벌(날짜·근거·누구 — 상대 시간 낱말만으로 쓰지 않는다 · 저자 이름 옆 기호 없음).

import Link from "next/link";
import type { InstitutionAuthorRow, InstitutionFamilyDetail, InstitutionMoveRow, InstitutionPaperRow } from "@/classify/lens-queries";
import type { InstitutionArrivalView, InstitutionLaterRowView, InstitutionLaterView } from "@/institutions/afterwards";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { withFrom } from "@/app/nav-back";
import { authorPositionLabel } from "@/app/authors/author-labels";
import { PAPER_INSTITUTION_VIA_LABEL } from "@/app/institutions/institution-labels";
import { ProtoRefTag } from "@/app/institutions/[slug]/later-proto";
import { FS, FS_BADGE, TOUCH_TARGET } from "@/app/home/home-scale";
import { cmpStr } from "@/lib/cmp";
import { betweenText, endText } from "@/app/graph/moves-words";
import { movesLensHref } from "@/app/graph/moves-lens";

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

/** 범위 전환 링크 — 기본(계열 전체)은 맨 주소, 직접은 ?scope=direct. from(복귀 좌표)을 싣고 목록 자리(#papers)로 돌아온다.
 *  keep = 전환해도 남길 검색 칸(시안 ?later=·?refs= — 범위를 바꿔도 보던 시안이 그대로). */
export function paperScopeHref(slug: string, scope: InstitutionPaperScope, from?: string | null, keep?: Record<string, string>): string {
  const q = new URLSearchParams(scope === "direct" ? { scope: "direct" } : {});
  for (const [k, v] of Object.entries(keep ?? {})) q.set(k, v);
  const s = q.toString();
  const base = `${ENTITY_PAGE_HREF.institution(slug)}${s ? `?${s}` : ""}#papers`;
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

/** 저자 소속 기록 행의 꼬리 — 사람마다 이름(→ 저자 페이지) + ", 2017년 1월 v9에 OpenAI"(앞 둘 · 나머지는 수). 이름 옆에 기호를 달지 않는다. */
function LaterTail({ row, backPath }: { row: InstitutionLaterRowView; backPath: string }) {
  return (
    <span style={{ fontSize: FS_BADGE, color: "var(--muted)", flex: "0 1 auto", minWidth: 0 }}>
      {row.persons.map((p, i) => (
        <span key={p.slug}>
          {i > 0 && " · "}
          <Link href={withFrom(ENTITY_PAGE_HREF.author(p.slug), backPath)} style={{ color: "var(--link)", textDecoration: "none" }}>{p.short}</Link>
          {`, ${p.rest}`}
        </span>
      ))}
      {row.more > 0 && ` · 외 ${row.more}명`}
    </span>
  );
}

const ROW: React.CSSProperties = { display: "flex", alignItems: "baseline", gap: 10, padding: "0.45rem 0.4rem", borderBottom: "1px solid var(--border)", minWidth: 0, flexWrap: "wrap" };
const ROW_TITLE: React.CSSProperties = { fontSize: FS[0], textDecoration: "none", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", flex: 1, minWidth: 0 };

/** 저자 소속 기록 한 행 — 해 · (inline이면 낱말 꼬리표) · 제목 · 꼬리. inline은 제목을 흐린다(이 기관 논문 행과 갈라 읽히게 — 색만이 아니라 꼬리표 낱말도). */
function LaterRow({ row, backPath, inline }: { row: InstitutionLaterRowView; backPath: string; inline: boolean }) {
  return (
    <div style={ROW} data-later-row="">
      <span style={{ fontSize: FS[0], color: "var(--muted)", flex: "0 0 auto", width: 40 }}>{row.year}</span>
      {/* 꼬리표(조사 19·20 — 누르지 않는 짧은 낱말 · 색만으로 가르지 않는다) */}
      {inline && <span style={{ fontSize: FS_BADGE, color: "var(--muted)", flex: "0 0 auto" }}>저자 기록</span>}
      <Link href={withFrom(`/papers/${row.paperId}`, backPath)} style={{ ...ROW_TITLE, color: inline ? "var(--muted)" : "var(--text)" }}>
        {row.title ?? "(제목 인식 중)"}
      </Link>
      <LaterTail row={row} backPath={backPath} />
    </div>
  );
}

/** inline 시안 — ⑥ 목록 사이에 해 자리로 끼운다(⑥은 해 오름 · 같은 해면 이 기관 논문 뒤). */
type PaperListItem = { kind: "own"; row: InstitutionPaperRow } | { kind: "later"; row: InstitutionLaterRowView };
export function mergeLaterRows(own: readonly InstitutionPaperRow[], later: readonly InstitutionLaterRowView[]): PaperListItem[] {
  const out: PaperListItem[] = own.map((row) => ({ kind: "own", row }));
  const sorted = [...later].sort((a, b) => cmpStr(a.date, b.date) || cmpStr(a.paperId, b.paperId));
  for (const row of sorted) {
    // 이 행보다 늦은 해의 첫 이 기관 논문(해 없는 행은 끝) 앞 — 같은 해의 끼운 행끼리는 날짜 오름
    const at = out.findIndex((it) => it.kind === "own" && (it.row.year == null || cmpStr(it.row.year, row.year) > 0));
    out.splice(at < 0 ? out.length : at, 0, { kind: "later", row });
  }
  return out;
}

/** ⑥ 연도별 서재 논문 — 이 기관 소속으로 참여한 저자를 순번 라벨과 함께 칩으로. scope가 있으면(산하를 둔 기관) 머리 아래 범위 전환 —
 *  papers는 고른 범위의 목록이다(계열 전체면 구성원 어디에 소속이든 칩이 선다).
 *  later(inline 시안) = 저자 소속 기록 행을 해 자리에 끼우되 머리 수(papers.length)에는 넣지 않는다 — 머리 곁말이 그 사실을 말한다.
 *  laterJump(section 시안) = 머리 곁말로 따로 선 절(#later-papers)을 가리킨다(절이 페이지 아래라 지나치지 않게 — 조사 §3-2 B 위험). */
export function InstitutionPapers(props: {
  papers: InstitutionPaperRow[]; backPath: string; scope?: PaperScopeSwitch;
  later?: { rows: InstitutionLaterRowView[]; refs?: string | null };
  laterJump?: { text: string; href: string };
}) {
  const { papers, backPath, scope, later, laterJump } = props;
  const items: PaperListItem[] = later && later.rows.length > 0 ? mergeLaterRows(papers, later.rows) : papers.map((row) => ({ kind: "own", row }));
  return (
    <section id="papers" style={{ marginTop: 20 }}>
      <h2 style={H2}>
        연도별 서재 논문 {papers.length}편
        {later && later.rows.length > 0 && (
          <span style={{ fontWeight: 400 }}>
            {` · 저자 기록으로 이어진 ${later.rows.length}편은 세지 않음`}
            <ProtoRefTag text={later.refs} />
          </span>
        )}
        {laterJump && (
          <span style={{ fontWeight: 400 }}>
            {" · "}
            <a href={laterJump.href} style={{ color: "var(--link)", textDecoration: "none" }}>{laterJump.text}</a>
          </span>
        )}
      </h2>
      {scope && <ScopeSwitch scope={scope} />}
      {items.length === 0 ? (
        <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>아직 이 기관의 서재 논문이 없습니다.</p>
      ) : (
        items.map((it) => it.kind === "later"
          ? <LaterRow key={`later:${it.row.paperId}`} row={it.row} backPath={backPath} inline />
          : <OwnPaperRow key={it.row.id} p={it.row} backPath={backPath} />)
      )}
    </section>
  );
}

/** ⑥ 이 기관 논문 한 행 — 해 · 제목 · via 배지 · 이 기관 저자 칩과 순번. */
function OwnPaperRow({ p, backPath }: { p: InstitutionPaperRow; backPath: string }) {
  return (
    <div style={ROW}>
      <span style={{ fontSize: FS[0], color: "var(--muted)", flex: "0 0 auto", width: 40 }}>{p.year ?? "—"}</span>
      <Link href={withFrom(`/papers/${p.id}`, backPath)} title={p.title ?? undefined} style={{ ...ROW_TITLE, color: "var(--text)" }}>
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
  );
}

/** 기관 페이지 section 시안의 앞 몇 행 — 나머지는 접는다(다수가 꼭 볼 정보가 아니라 접어도 된다 — 조사 §3-2 B · 이전 근거 GOV.UK details). */
export const LATER_SECTION_ROWS = 10;

/** section 시안(§3-2 B) — ⑥ 바로 뒤, ⑦ 앞의 따로 선 절. 머리가 세는 규칙을 밝힌다(첫 쪽엔 이 기관 없음 · 이 기관 편수·궤적·순위에 세지 않음 —
 *  조사 15·17·18). 행 문법은 ⑥과 같다(해 · 제목 · 사람 꼬리). 논문 날짜 내림. */
export function InstitutionLaterPapers(props: { view: InstitutionLaterView; backPath: string; refs?: string | null; countRefs?: string | null }) {
  const { view, backPath } = props;
  const shown = view.rows.slice(0, LATER_SECTION_ROWS);
  const rest = view.rows.slice(LATER_SECTION_ROWS);
  return (
    <section id="later-papers" style={{ marginTop: 20 }}>
      <h2 style={H2}>
        {view.head}
        <ProtoRefTag text={props.refs} />
      </h2>
      <p style={{ fontSize: FS_BADGE, color: "var(--muted)", margin: "-4px 0 8px" }}>
        이 기관 편수·궤적·순위에 세지 않습니다
        <ProtoRefTag text={props.countRefs} />
      </p>
      {shown.map((r) => <LaterRow key={r.paperId} row={r} backPath={backPath} inline={false} />)}
      {rest.length > 0 && (
        <details>
          <summary style={{ display: "flex", alignItems: "center", minHeight: TOUCH_TARGET, fontSize: FS[0], color: "var(--link)", cursor: "pointer" }}>
            그 외 {rest.length}편
          </summary>
          {rest.map((r) => <LaterRow key={r.paperId} row={r} backPath={backPath} inline={false} />)}
        </details>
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
              <th style={TH}>저자</th><th style={TH}>옮긴 때</th><th style={TH}>{otherLabel}</th><th style={TH}>근거</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m, i) => (
              <tr key={`${m.authorSlug}:${m.otherSlug ?? "?"}:${m.year ?? "now"}:${i}`} style={{ borderBottom: "1px solid var(--border)" }}>
                <td style={TD}>
                  <Link href={withFrom(ENTITY_PAGE_HREF.author(m.authorSlug), backPath)} style={{ color: "var(--text)" }}>{m.authorName}</Link>
                </td>
                {/* 옮긴 날은 모른다 — 출발 쪽 마지막 근거와 도착 쪽 첫 근거의 "사이"(오간 사람 렌즈와 같은 말 — moves-words betweenText). */}
                <td style={{ ...TD, color: "var(--muted)" }}>{betweenText(m.from, m.to)}</td>
                <td style={TD}>
                  {m.otherSlug ? (
                    <Link href={ENTITY_PAGE_HREF.institution(m.otherSlug)} style={{ color: "var(--link)", textDecoration: "none" }}>{m.otherName}</Link>
                  ) : (
                    <span style={{ color: "var(--muted)" }}>{m.otherName}</span>
                  )}
                </td>
                <td style={{ ...TD, color: "var(--muted)" }}>{endText(m.to)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** authors 시안(§3-2 C) — 들어온 사람 단위: 사람 행이 이 기관 첫 기록(날짜·근거)과 그 기록 날짜 전에 쓴 서재 논문을 품는다(조사 26·31 — 사람마다
 *  날짜·기관이 붙은 한 행). 첫 논문은 늘 보이고 나머지만 접는다. 이동 표(이동 한 규칙 — movement.ts)와 섞지 않는 따로 선 표다. */
function ArrivalsTable(props: { head: string; rows: InstitutionArrivalView[]; recordLabel: string; backPath: string; refs?: string | null }) {
  const { rows, backPath } = props;
  return (
    <div style={{ marginTop: 10 }} id="later-arrivals">
      <h3 style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 6px" }}>
        {props.head}
        <ProtoRefTag text={props.refs} />
      </h3>
      <table style={TABLE}>
        <thead>
          <tr style={HEAD_ROW}>
            <th style={TH}>저자</th><th style={TH}>{props.recordLabel}</th><th style={TH}>그 전 서재 논문</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => {
            const [first, ...more] = a.papers;
            const paperLink = (p: InstitutionArrivalView["papers"][number]) => (
              <Link href={withFrom(`/papers/${p.paperId}`, backPath)} style={{ color: "var(--text)" }}>{`${p.year} ${p.title ?? "(제목 인식 중)"}`}</Link>
            );
            return (
              <tr key={a.slug} style={{ borderBottom: "1px solid var(--border)" }}>
                <td style={TD}>
                  <Link href={withFrom(ENTITY_PAGE_HREF.author(a.slug), backPath)} style={{ color: "var(--text)" }}>{a.name}</Link>
                </td>
                <td style={{ ...TD, color: "var(--muted)" }}>{a.record}{a.more > 0 ? ` 외 ${a.more}건` : ""}</td>
                <td style={TD}>
                  {first && paperLink(first)}
                  {more.length > 0 && (
                    <details>
                      <summary style={{ display: "flex", alignItems: "center", minHeight: TOUCH_TARGET, color: "var(--link)", cursor: "pointer" }}>외 {more.length}편</summary>
                      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                        {more.map((p) => <li key={p.paperId}>{paperLink(p)}</li>)}
                      </ul>
                    </details>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** ⑧ 유입·유출 — 원천은 이동 한 규칙(movement.ts flowsOf — 그래프와 같은 재료. 산하를 둔 기관은 계열 단위라 같은 계열 안의 이동이 없다).
 *  표가 두 개인 이유: 방향이 섞이면 "누가 왔나/갔나"를 읽는 데 매번 화살표를 해석해야 한다(저자 서재 밖 표 2개와 같은 판단).
 *  arrivals(authors 시안) = 유입 표 아래 들어온 사람 단위 표(ArrivalsTable). */
export function InstitutionMoves(props: {
  movesIn: InstitutionMoveRow[]; movesOut: InstitutionMoveRow[]; backPath: string;
  /** 이 기관 slug — 머리의 "지도에서 보기"가 `오간 사람` 렌즈를 이 기관으로 걸러 연다(엔티티 지도 스펙 §9.6). */
  slug: string;
  arrivals?: { head: string; rows: InstitutionArrivalView[]; recordLabel: string; refs?: string | null };
}) {
  const { movesIn, movesOut, backPath, arrivals } = props;
  const anyMove = movesIn.length + movesOut.length > 0;
  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={{ ...H2, display: "flex", gap: 10, alignItems: "baseline" }}>
        <span>저자 유입·유출</span>
        {anyMove && (
          <Link href={withFrom(movesLensHref({ ent: props.slug }), backPath)} style={{ fontSize: FS_BADGE, color: "var(--link)", letterSpacing: 0 }}>지도에서 보기 →</Link>
        )}
      </h2>
      <MoveTable title="유입" rows={movesIn} emptyText="유입 없음" otherLabel="이전 기관" backPath={backPath} />
      {arrivals && arrivals.rows.length > 0 && <ArrivalsTable {...arrivals} backPath={backPath} />}
      <MoveTable title="유출" rows={movesOut} emptyText="유출 없음" otherLabel="다음 기관" backPath={backPath} />
    </section>
  );
}
