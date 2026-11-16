// 기관 헤더 ①(기관 스펙 §8) — 이름 · 상위 링크 · 지표 3(편수·저자 수·최근 연도 — 산하를 둔 기관은 편수가 "계열 전체 · 직접" 두 수, §15.6) · links 카드.
// 순수 렌더: 페이지가 detail을 읽어 내려준다(저자 author-header.tsx와 같은 경계 — async 서버 페이지는
// renderToStaticMarkup이 못 돌아서, 이 경계가 곧 렌더 테스트의 경계다).
// links 카드는 EntityLinkCards(이미 제네릭 일반형 — entity-link-cards.tsx:20 Record<K,string>)를 그대로 쓴다.

import Link from "next/link";
import type { InstitutionDetail } from "@/classify/lens-queries";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { EntityLinkCards } from "@/app/entity-link-cards";
import { INSTITUTION_LINK_KIND_LABEL } from "@/app/institutions/institution-labels";
import { FS } from "@/app/home/home-scale";

export function InstitutionHeader({ detail: d }: { detail: InstitutionDetail }) {
  const muted: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)" };
  return (
    <div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <h1 style={{ margin: 0, fontSize: FS[1] }}>{d.name}</h1>
        {d.parent && (
          <span style={muted}>
            ·{" "}
            <Link href={ENTITY_PAGE_HREF.institution(d.parent.slug)} style={{ color: "var(--link)", textDecoration: "none" }}>
              {d.parent.name}
            </Link>
            {" 산하"}
          </span>
        )}
      </div>
      <div style={{ ...muted, marginTop: 6, display: "flex", gap: 12, flexWrap: "wrap" }}>
        {/* 산하를 둔 기관(family.ts)은 계열 전체가 첫 수, 이 기관 자신의 링크가 둘째 수 — 목록 카드·팔레트·사람 보기와 같은 두 수.
            뒤의 저자·최근은 이 기관 자신의 값이다(직접 다음에 둔다). 잎은 전과 같은 "서재 N편". */}
        {d.family ? (
          <>
            <span>계열 전체 {d.family.paperCount}편</span>
            <span>직접 {d.paperCount}편</span>
          </>
        ) : (
          <span>서재 {d.paperCount}편</span>
        )}
        <span>저자 {d.authorCount}명</span>
        <span>최근 {d.latestYear ?? "—"}</span>
        {/* 프로필 마커 — 목록 카드와 같은 어휘(검증기가 아직 안 온 기관인지 한눈에). */}
        {d.profileCheckedAt == null && <span>프로필 없음</span>}
      </div>
      {/* 흡수 안내는 없다 — 흡수된 기관의 페이지는 흡수처로 redirect한다(10-04, [slug]/page.tsx). */}
      <EntityLinkCards links={d.links} labels={INSTITUTION_LINK_KIND_LABEL} />
    </div>
  );
}
