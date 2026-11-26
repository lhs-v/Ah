// 기관 페이지 서버 블록 — 범위 주소(산하를 둔 기관만 — 전환은 머리 줄의 작은 전환, institution-header.tsx)와 산하 기관 표(기관 스펙 §17.4 기관). 논문 목록 둘과 사람 표 한 벌은 고르는 상태가
// 있어 클라 블록(institution-blocks.tsx)이 그린다. 옛 ⑥ 연도별 서재 논문(저자 칩 줄) · ⑦ 서재 저자 표 · ⑧ 유입·유출 표 · '오기 전' 절과 시안
// (?later=·&refs=)은 지웠다 — 사람은 자리 줄 표 한 벌, 논문은 두 목록(감사 §2-2 · §6 방향 A).
// 범위(산하 포함 | X 자체 — ?scope=direct)는 URL 한 칸이다(링크 전환 — 클라 상태 없음). 머리 수·막대·목록·사람 표가 같은 범위를 센다.
// 링크는 withFrom(backPath)로 복귀 좌표를 싣는다("/institutions"는 nav-back 허용 목록에 있다 — audit A24).

import RowLink from "@/app/row-link";
import type { InstitutionFamilyDetail } from "@/classify/lens-queries";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { withFrom } from "@/app/nav-back";
import { FS, GAP } from "@/app/home/home-scale";
import { CHILD_COLUMNS, childrenHead, childrenNote } from "@/institutions/position-words";

const H2: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 };
const TD: React.CSSProperties = { padding: "4px 8px", verticalAlign: "top" };
const TH: React.CSSProperties = { padding: "4px 8px" };
const TABLE: React.CSSProperties = { width: "100%", borderCollapse: "collapse", fontSize: FS[0] };
const HEAD_ROW: React.CSSProperties = { color: "var(--muted)", textAlign: "left", borderBottom: "1px solid var(--border)" };

/** 범위 — 산하를 둔 기관 페이지만 고른다. 기본 = 산하 포함(family), ?scope=direct = 그 기관 자체. */
export type InstitutionPaperScope = "family" | "direct";

/** ?scope= 값 → 범위. "direct"만 그 기관 자체이고 나머지(없음·오타)는 기본 산하 포함. */
export function parsePaperScope(raw: string | string[] | undefined): InstitutionPaperScope {
  return (Array.isArray(raw) ? raw[0] : raw) === "direct" ? "direct" : "family";
}

/** 범위 전환 링크 — 기본(산하 포함)은 맨 주소, 그 기관 자체는 ?scope=direct. from(복귀 좌표)을 싣는다. */
export function paperScopeHref(slug: string, scope: InstitutionPaperScope, from?: string | null): string {
  const base = `${ENTITY_PAGE_HREF.institution(slug)}${scope === "direct" ? "?scope=direct" : ""}`;
  return from ? withFrom(base, from) : base;
}

/** 산하 기관 — 산하를 둔 계열 맨 위 페이지만(family.ts). 편수는 각 기관 자신의 링크라 합이 산하 포함 수보다 클 수 있다 — 두 산하에 함께
 *  적힌 논문을 산하 포함 수는 한 번 센다(그 사실을 표 아래 한 줄로 말한다 — 호버가 아니라 글로). */
export function InstitutionChildren(props: { name: string; family: InstitutionFamilyDetail; directCount: number; backPath: string }) {
  const { name, family, directCount, backPath } = props;
  if (family.children.length === 0) return null;
  return (
    <section id="children" style={{ marginTop: GAP.block, wordBreak: "keep-all" }}>
      <h2 style={H2}>{childrenHead(family.children.length)}</h2>
      <table style={TABLE}>
        <thead>
          <tr style={HEAD_ROW}>
            <th style={TH}>{CHILD_COLUMNS[0]}</th>
            <th style={{ ...TH, textAlign: "right" }}>{CHILD_COLUMNS[1]}</th>
          </tr>
        </thead>
        <tbody>
          {family.children.map((c) => (
            <tr key={c.slug} style={{ borderBottom: "1px solid var(--border)" }}>
              <td style={TD}>
                <RowLink href={withFrom(ENTITY_PAGE_HREF.institution(c.slug), backPath)} style={{ color: "var(--text)", textDecoration: "underline", textDecorationColor: "var(--border)", textUnderlineOffset: 3 }}>{c.name}</RowLink>
              </td>
              <td style={{ ...TD, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{c.papers}편</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p style={{ fontSize: FS[0], color: "var(--muted)", margin: "6px 0 0", lineHeight: 1.5 }}>{childrenNote(name, family.paperCount, directCount)}</p>
    </section>
  );
}
