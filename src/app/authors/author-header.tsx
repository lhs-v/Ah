// 저자 헤더 ①(저자 스펙 §9) — name·aliases·지표 3·S2 앵커(결정론 조립)·정체성 배지(최신 원장 사유 툴팁)·
// **소속 세 출처 병기**(기관 스펙 §15.1): LLM = 저자 검증이 확인한 현 소속(current_affiliation) / S2 프로필 = authors.s2_affiliations
// (저자가 S2에 적은 날짜 없는 값 — 표시만, 논문-기관 링크·이동·씨앗에 안 쓴다) / 논문 첫 쪽 = 최신 서재 논문 첫 쪽에 이 저자로 적힌
// 첫 소속(paper_authors.affiliation)·서재 검색 링크(구 W1-A5 탈출).
// 순수 렌더 — 페이지가 detail·latestReason을 읽어 내려준다.

import Link from "next/link";
import type { AuthorDetail } from "@/classify/lens-queries";
import { fmtAbs } from "@/app/format-time";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { aliasKey } from "@/institutions/rebuild";
import { variantsLine } from "@/authors/aliases";
import { AUTO_FAILED_BADGE, identityBadge, s2AuthorUrl } from "@/app/authors/author-labels";
import { FS, FS_BADGE } from "@/app/home/home-scale";

export function AuthorHeader(props: { detail: AuthorDetail; latestReason: string | null }) {
  const { detail: d, latestReason } = props;
  const muted: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)" };
  // 교정·되돌리기는 C 컬럼(지표·스냅샷)을 null로만 만든다(스펙 §5.1) — 그 뒤 authors 잡(매일 한 회차 — 미수확 저자가 맨 앞) 회차 전까지 "재수확 대기".
  const awaitingHarvest = d.authorFetchedAt == null && (d.identityVerdict === "corrected" || d.identityVerdict === "reverted");
  const autoFailed = d.verifyAttempts >= 3 && d.profileRefreshRequestedAt == null;
  // 기관 사이클 §8: 소속 문자열이 **표기 원장으로 접힌 경우에만** 기관 페이지로 건다(이름 추측 금지). 링크는 논문 첫 쪽 소속과
  // LLM 현 소속(current_affiliation)에만 선다 — S2 프로필 값은 같은 표기가 다른 층에서 접혀 있어도 **평문**이다(기관 스펙 §15.6:
  // 날짜 없는 저자 입력이라 11-16 감사에서 그 값으로만 선 링크 215건(188명)이 첫 쪽 소속과 달랐다 — 논문이 말하지 않는 소속을 단정한다).
  // 세 출처의 라벨(LLM/S2 프로필/논문 첫 쪽)은 그대로다 — 출처를 합치지 않는 것이 이 줄의 계약이다(머리주석).
  // 조회 키는 T3 aliasKey 한 벌(D22) — 쿼리가 그 키로 넣었으므로 화면이 trim을 다시 적으면 규칙이 두 벌이 된다.
  const instLink = (raw: string) => {
    const inst = d.affiliationInstitutions[aliasKey(raw)];
    return inst ? (
      <Link href={ENTITY_PAGE_HREF.institution(inst.slug)} style={{ color: "var(--link)", textDecoration: "none" }}>{raw}</Link>
    ) : (
      <>{raw}</>
    );
  };
  return (
    <div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <h1 style={{ margin: 0, fontSize: FS[1] }}>{d.name}</h1>
        {/* 다른 표기 — 표기마다 그 이름으로 적힌 서재 논문 수(저자 스펙 §17.3 · 기관 스펙 §17.1 용어집 "다른 표기: X (논문 N편)") */}
        {variantsLine(d.variants) != null && <span style={muted}>{variantsLine(d.variants)}</span>}
        <span style={muted}>· 서재 {d.libraryPapers.length}편</span>
        <span style={{ ...muted, fontSize: FS_BADGE, border: "1px solid var(--border)", borderRadius: 999, padding: "1px 8px" }} title={latestReason ?? undefined}>
          {identityBadge(d.identityVerdict)}
        </span>
        {autoFailed && <span style={{ fontSize: FS_BADGE, color: "var(--err)" }}>{AUTO_FAILED_BADGE}</span>}
      </div>
      <div style={{ ...muted, marginTop: 6, display: "flex", gap: 12, flexWrap: "wrap" }}>
        {awaitingHarvest ? (
          <span>지표 재수확 대기(저자 프로필 잡 — 매일 한 회차 · 잡 관리에서 [지금 실행])</span>
        ) : (
          <>
            <span>h {d.hIndex ?? "—"}</span>
            <span>논문 {d.paperCount ?? "—"}</span>
            <span>인용 {d.citationCount != null ? d.citationCount.toLocaleString() : "—"}</span>
            {d.authorFetchedAt && <span>· 수확 {fmtAbs(d.authorFetchedAt)}</span>}
          </>
        )}
        {d.s2AuthorId && (
          <a href={s2AuthorUrl(d.s2AuthorId)} target="_blank" rel="noopener noreferrer" style={{ color: "var(--link)", textDecoration: "none" }}>S2 프로필 ↗</a>
        )}
        <Link href={`/library?q=${encodeURIComponent(d.name)}`} style={{ color: "var(--link)", textDecoration: "none" }}>서재에서 검색</Link>
      </div>
      {/* 세 출처 병기 — 어느 출처도 없으면 줄 자체 생략. 라벨이 출처(provenance)다: 화면이 셋을 합쳐 하나로 말하지 않는다. */}
      {(d.currentAffiliation || d.s2Affiliations.length > 0 || d.latestPaperAffiliation) && (
        <div style={{ ...muted, marginTop: 4, display: "flex", gap: 12, flexWrap: "wrap" }}>
          <span>소속</span>
          {d.currentAffiliation && <span>LLM: {instLink(d.currentAffiliation)}</span>}
          {d.s2Affiliations.length > 0 && (
            // S2 프로필 값은 늘 평문(기관 링크 없음 — 위 주석). 회귀 핀 tests/home/author-blocks-render.test.tsx의 "S2 프로필(날짜 없음): OpenAI".
            <span>S2 프로필(날짜 없음): {d.s2Affiliations.join(" · ")}</span>
          )}
          {d.latestPaperAffiliation && <span>논문 첫 쪽: {instLink(d.latestPaperAffiliation)}</span>}
        </div>
      )}
    </div>
  );
}
