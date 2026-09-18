// 기관 헤더 ①(기관 스펙 §8) — 이름 · 상위 링크 · 지표 3(편수·저자 수·최근 연도) · 흡수 안내 · links 카드.
// 순수 렌더: 페이지가 detail을 읽어 내려준다(저자 author-header.tsx와 같은 경계 — async 서버 페이지는
// renderToStaticMarkup이 못 돌아서, 이 경계가 곧 렌더 테스트의 경계다).
// links 카드는 EntityLinkCards(이미 제네릭 일반형 — entity-link-cards.tsx:20 Record<K,string>)를 그대로 쓴다.

import Link from "next/link";
import type { InstitutionDetail } from "@/classify/lens-queries";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { EntityLinkCards } from "@/app/entity-link-cards";
import { INSTITUTION_LINK_KIND_LABEL } from "@/app/institutions/institution-labels";

export function InstitutionHeader({ detail: d }: { detail: InstitutionDetail }) {
  const muted: React.CSSProperties = { fontSize: 13, color: "var(--muted)" };
  return (
    <div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <h1 style={{ margin: 0, fontSize: 17 }}>{d.name}</h1>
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
        <span>서재 {d.paperCount}편</span>
        <span>저자 {d.authorCount}명</span>
        <span>최근 {d.latestYear ?? "—"}</span>
        {/* 프로필 마커 — 목록 카드와 같은 어휘(검증기가 아직 안 온 기관인지 한눈에). */}
        {d.profileCheckedAt == null && d.mergedInto == null && <span>프로필 없음</span>}
      </div>
      {/* 흡수 안내: 이름과 "에 흡수됨"을 **한 문자열**로 둔다(링크는 뒤에 따로) — 문장이 마크업으로 쪼개지면
          화면에서도 읽기 어렵고 렌더 단언도 못 건다. 갱신 버튼을 닫는 것은 상태기(MERGED_BLOCKED_TEXT)의 몫. */}
      {d.mergedInto && (
        <p style={{ ...muted, marginTop: 6 }}>
          {d.mergedInto.name}에 흡수됨 — 프로필·갱신은{" "}
          <Link href={ENTITY_PAGE_HREF.institution(d.mergedInto.slug)} style={{ color: "var(--link)", textDecoration: "none" }}>
            흡수처 기관
          </Link>
          에서.
        </p>
      )}
      <EntityLinkCards links={d.links} labels={INSTITUTION_LINK_KIND_LABEL} />
    </div>
  );
}
