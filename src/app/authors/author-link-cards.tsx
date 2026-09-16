// 저자 링크 카드(저자 스펙 §9 ②) — EntityLinkCards에 저자 라벨 표를 꽂은 래퍼(BenchmarkLinkCards 동형).
// S2 프로필 링크는 여기 없다: links 컬럼에 저장하지 않고(스펙 §3.1) 헤더가 s2AuthorId로 결정론 조립한다
// (author-labels.ts s2AuthorUrl). 라벨 표는 AuthorLinkKind(← schema AUTHOR_LINK_KINDS $type) 전수 Record —
// kind가 늘면 여기가 tsc에서 깨진다. 클라 안전(schema 타입만).

import type { AuthorLink, AuthorLinkKind } from "@/db/schema";
import { EntityLinkCards } from "@/app/entity-link-cards";

/** kind → 화면 라벨(홈페이지/Scholar/GitHub/소속 — 스펙 §9 ②). */
export const AUTHOR_LINK_KIND_LABEL: Record<AuthorLinkKind, string> = {
  homepage: "홈페이지", scholar: "Scholar", github: "GitHub", affiliation: "소속",
};

export function AuthorLinkCards({ links }: { links: AuthorLink[] | null }) {
  return <EntityLinkCards links={links} labels={AUTHOR_LINK_KIND_LABEL} />;
}
