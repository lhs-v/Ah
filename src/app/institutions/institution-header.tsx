// 기관 머리(기관 스펙 §17.4 기관) — 이름 · `Alibaba 산하` · `산하 기관 4곳` · `서재 논문 15편 · 논문에 적힌 사람 103명 · 2017–2025` · 밖 링크 ↗.
// 수는 아래 블록과 **같은 셈**이다(감사 §2-2: 머리 15편·98명과 산문 16편·104명이 갈렸다) — 페이지가 자리 줄 재료(institutions/position-view.ts
// header: 서재 논문 = 첫째 목록 · 사람 = 사람 표 기본 고르기 · 해 = 첫째 목록의 해)를 그대로 넘긴다. 팀 이름으로만 적힌 논문뿐인 기관(Qwen Team)은
// "논문에 적힌 사람 0명"이 뜻을 거꾸로 전해서(감사 §2-2) `8편 모두 팀 이름으로만 적힘`이라 쓴다. 밖 링크는 글 링크 `홈페이지 ↗`(같은 이름이
// 둘이면 주소의 호스트를 괄호로 붙인다). 순수 렌더 — 렌더 테스트의 경계.

import Link from "next/link";
import type { InstitutionDetail } from "@/classify/lens-queries";
import type { InstitutionPositionsView } from "@/institutions/position-view";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { INSTITUTION_LINK_KIND_LABEL } from "@/app/institutions/institution-labels";
import { CHIP_MIN_H, FS, RADIUS } from "@/app/home/home-scale";
import {
  PARENT_SUFFIX, allTeamOnlyText, childrenCountText, directToggleText, familyToggleText, libraryPapersText, printedPeopleCountText,
} from "@/institutions/position-words";

/** 범위 전환(산하를 둔 기관 — 사용자 11-18: 고르기 둘이 겹쳐 보였다) — 머리 줄 맨 앞의 작은 두 칸 `Google과 산하 기관 4곳 | Google만`.
 *  링크 전환(?scope=direct · 클라 상태 없음) · 고른 칸 = aria-current + 글 색 + 바탕(색만으로 가르지 않는다) · 누르는 높이 CHIP_MIN_H 32. */
export type HeaderScope = { value: "family" | "direct"; familyHref: string; directHref: string };
function ScopeToggle({ name, childCount, scope }: { name: string; childCount: number; scope: HeaderScope }) {
  const item = (on: boolean): React.CSSProperties => ({
    display: "inline-flex", alignItems: "center", minHeight: CHIP_MIN_H, padding: "0 10px", textDecoration: "none", whiteSpace: "nowrap",
    color: on ? "var(--text)" : "var(--link)", fontWeight: on ? 600 : 400, background: on ? "var(--surface)" : "transparent",
  });
  return (
    <nav aria-label="범위 고르기" style={{ display: "inline-flex", border: "1px solid var(--border)", borderRadius: RADIUS, overflow: "hidden", verticalAlign: "middle" }}>
      <Link href={scope.familyHref} aria-current={scope.value === "family" ? "page" : undefined} style={item(scope.value === "family")}>{familyToggleText(name, childCount)}</Link>
      <Link href={scope.directHref} aria-current={scope.value === "direct" ? "page" : undefined} style={{ ...item(scope.value === "direct"), borderLeft: "1px solid var(--border)" }}>{directToggleText(name)}</Link>
    </nav>
  );
}

const hostOf = (url: string): string => {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
};

/** 밖 링크 이름 — 종류 라벨, 같은 라벨이 둘 이상이면 `연구(qwen.readthedocs.io)`(머리 줄의 ` · ` 구분과 겹치지 않게 괄호). */
export function externalLinkLabels(links: readonly { kind: keyof typeof INSTITUTION_LINK_KIND_LABEL; url: string }[]): string[] {
  const count = new Map<string, number>();
  for (const l of links) count.set(l.kind, (count.get(l.kind) ?? 0) + 1);
  return links.map((l) => {
    const label = INSTITUTION_LINK_KIND_LABEL[l.kind];
    return (count.get(l.kind) ?? 0) > 1 ? `${label}(${hostOf(l.url)})` : label;
  });
}

export function InstitutionHeader(props: { detail: InstitutionDetail; counts: InstitutionPositionsView["header"]; childCount: number; scope?: HeaderScope }) {
  const { detail: d, counts, childCount, scope } = props;
  const links = (d.links ?? []).filter((l) => INSTITUTION_LINK_KIND_LABEL[l.kind] != null);
  const labels = externalLinkLabels(links);
  const parts: React.ReactNode[] = [];
  if (d.parent) {
    parts.push(
      <span key="parent">
        <Link href={ENTITY_PAGE_HREF.institution(d.parent.slug)} style={{ color: "var(--text)", textDecoration: "underline", textDecorationColor: "var(--border)", textUnderlineOffset: 3 }}>
          {d.parent.name}
        </Link>
        {PARENT_SUFFIX}
      </span>,
    );
  }
  if (childCount > 0) parts.push(scope ? <ScopeToggle key="scope" name={d.name} childCount={childCount} scope={scope} /> : <span key="children">{childrenCountText(childCount)}</span>);
  parts.push(<span key="papers">{libraryPapersText(counts.papers)}</span>);
  parts.push(<span key="people">{counts.allTeamOnly ? allTeamOnlyText(counts.papers) : printedPeopleCountText(counts.people)}</span>);
  if (counts.years) parts.push(<span key="years">{counts.years}</span>);
  links.forEach((l, i) => parts.push(
    <a key={`link:${i}`} href={l.url} target="_blank" rel="noopener noreferrer" style={{ color: "var(--link)", textDecoration: "none", whiteSpace: "nowrap" }}>{labels[i]} ↗</a>,
  ));
  return (
    <div>
      <h1 style={{ margin: 0, fontSize: FS[1] }}>{d.name}</h1>
      <div style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 6, lineHeight: 1.6, wordBreak: "keep-all" }}>
        {parts.map((p, i) => <span key={i}>{i > 0 ? " · " : ""}{p}</span>)}
      </div>
    </div>
  );
}
