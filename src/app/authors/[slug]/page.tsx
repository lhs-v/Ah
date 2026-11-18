import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { db } from "@/db/client";
import { SECTION_KEYS } from "@/db/schema";
import { authorDetail } from "@/classify/lens-queries";
import { mergedAuthorRedirectSlug } from "@/authors/merge";
import { loadEntityHistory, latestLlmReview } from "@/classify/entity-history";
import { providerPausedFor } from "@/jobs/manual-request";
import { diffAuthorSnapshots, formatSnapshotDiff } from "@/ingest/author-snapshot";
import { EntitySectionsView } from "@/app/entity-sections-view";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { backLabel, backTarget, withFrom } from "@/app/nav-back";
import { EntityMapLink } from "@/app/entity-map-link";
import { fmtAbs } from "@/app/format-time";
import { AuthorHeader } from "@/app/authors/author-header";
import { AuthorLinkCards } from "@/app/authors/author-link-cards";
import { AuthorProfileSection } from "@/app/authors/author-profile-section";
import { AuthorRefreshButton } from "@/app/authors/author-refresh-button";
import { authorRefreshState } from "@/app/authors/author-refresh-state";
import { AuthorLibraryTimeline } from "@/app/authors/author-library-timeline";
import { AuthorOutsideTables } from "@/app/authors/author-outside-tables";
import { AuthorIdentityBlock } from "@/app/authors/author-identity-block";
import { VisitBeacon } from "@/app/visit-beacon";
// 깊이 읽기 화면(2026-10-07 통일 2묶음): 틀 864·글 열 640은 home-scale 정본(옛 860·760·"1rem").
import { FS, PAGE_PAD, READ_FRAME_W, READ_MEASURE_W } from "@/app/home/home-scale";

// 저자 상세 /authors/[slug](저자 스펙 §9 — benchmarks/[slug]/page.tsx 템플릿 동형): 8블록 IA를 컴포넌트 단위로
// 조립만 한다 — ① 헤더 ② 링크 카드 ③ 누구인가 ④ 절 블록(EntitySectionsView kind=author — 코드 무변 재사용)
// ⑤ 프로필 갱신(상태기 §7) ⑥ 서재 논문 궤적 ⑦ 서재 밖 논문 표 2개 ⑧ 정체성 블록. 조회는 authorDetail 1회 +
// 이력·최신 llm 행·정책 — 절 스냅샷은 detail.sections를 이력 로더에 그대로 넘겨 이중 로드를 피한다.
// force-dynamic: 갱신 버튼·되돌리기·재검증이 router.refresh()로 이 페이지를 재조회한다(상태기가 그 재조회로 전이).
export const dynamic = "force-dynamic";

export default async function AuthorDetailPage(props: { params: Promise<{ slug: string }>; searchParams: Promise<{ from?: string }> }) {
  const { slug } = await props.params;
  const { from } = await props.searchParams;
  // 합쳐진 행(저자 스펙 §17 — 같은 사람의 다른 행)은 정본 페이지로(기관 상세의 흡수처 redirect와 같은 모양 · ?from= 유지).
  const mergedTo = await mergedAuthorRedirectSlug(db, decodeURIComponent(slug));
  if (mergedTo != null) redirect(from ? withFrom(ENTITY_PAGE_HREF.author(mergedTo), from) : ENTITY_PAGE_HREF.author(mergedTo));
  const detail = await authorDetail(db, decodeURIComponent(slug));
  if (!detail) notFound();

  // W2-1(?from= 규약): 허브·/status·/authors에서 온 경우 그리로 1단계 복귀 — 무효/부재면 /authors.
  const back = backTarget(from, "/authors");
  const backPath = ENTITY_PAGE_HREF.author(detail.slug);
  const historyView = await loadEntityHistory(db, "author", detail.authorId, detail.sections);
  const latestReview = await latestLlmReview(db, "author", detail.authorId);
  const providerPaused = (await providerPausedFor(db, "verify.author")) != null; // 받을 공급자 없음 — 데몬과 같은 판정(R22·R33)
  const refresh = authorRefreshState({
    identityCheckedAt: detail.identityCheckedAt,
    identityVerdict: detail.identityVerdict,
    profileRefreshRequestedAt: detail.profileRefreshRequestedAt,
    verifyAttempts: detail.verifyAttempts,
    runnerActiveSinceRequest: detail.runnerActiveSinceRequest,
    latestReview,
    providerPaused,
  }, fmtAbs);
  // "마지막 프로필 갱신 이후" 한 줄 — refresh 프롬프트와 같은 base(profile_snapshot_at_refresh — §8.4 소비 2곳).
  const diffLine = detail.profileSnapshot ? formatSnapshotDiff(diffAuthorSnapshots(detail.profileSnapshotAtRefresh, detail.profileSnapshot)) : "";
  const lockedSectionCount = SECTION_KEYS.filter((k) => detail.sections[k]?.lockedAt != null).length;
  const latestIdentityReason = detail.identityRevisions[0]?.reason ?? null;

  return (
    <main style={{ maxWidth: READ_FRAME_W, margin: "0 auto", padding: PAGE_PAD }}>
      <VisitBeacon kind="author" id={detail.authorId} />
      <p style={{ fontSize: FS[0], marginTop: 0, display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <Link href={back} style={{ color: "var(--link)", textDecoration: "none" }}>{backLabel(back)}</Link>
        <EntityMapLink lens="author" from={backPath} />
      </p>

      {/* ① 헤더 — 배지 툴팁은 최신 원장 사유 */}
      <AuthorHeader detail={detail} latestReason={latestIdentityReason} />

      {/* ② 링크 카드 — null(미탐색/못 찾음)이면 컴포넌트가 스스로 생략 */}
      <AuthorLinkCards links={detail.links} />

      {/* ③ 누구인가 — definition 절 + 출처 배지 / verdict별 부재 문구 */}
      <AuthorProfileSection detail={detail} />

      {/* ④ 절 블록 — ✎·잠금·인라인 출처·갱신 후보 배너·이력 접이식(개념·분야·벤치마크와 공유, 코드 무변).
          cwcDescription null: 저자엔 CWC 원천 층이 없다(벤치마크 동형 — ENTITY_KIND_TABLES.author.cwcDescription null). */}
      <EntitySectionsView
        kind="author"
        id={detail.authorId}
        slug={detail.slug}
        descriptionSource={detail.description.source}
        cwcDescription={null}
        sections={detail.sections}
        view={historyView}
      />

      {/* ⑤ 프로필 갱신 — 결정 5: 주기 없음·버튼만. 상태기(§7) + 마지막 갱신에서 달라진 것 + 결정론 diff 한 줄 */}
      <section style={{ marginTop: 20 }}>
        <h2 style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>프로필 갱신</h2>
        <AuthorRefreshButton authorId={detail.authorId} state={refresh} lockedSectionCount={lockedSectionCount} />
        {refresh.state === "done" && refresh.reason && (
          <p style={{ fontSize: FS[0], color: "var(--text)", margin: "8px 0 0", maxWidth: READ_MEASURE_W }}>마지막 갱신에서 달라진 것: {refresh.reason}</p>
        )}
        {diffLine && (
          <p style={{ fontSize: FS[0], color: "var(--muted)", margin: "4px 0 0" }}>마지막 프로필 갱신 이후: {diffLine}</p>
        )}
      </section>

      {/* ⑥ 서재 논문 궤적 */}
      <AuthorLibraryTimeline papers={detail.libraryPapers} backPath={backPath} affiliationInstitutions={detail.affiliationInstitutions} />

      {/* ⑦ 서재 밖 논문 표 2개 */}
      <AuthorOutsideTables outside={detail.outside} snapshot={detail.profileSnapshot} backPath={backPath} />

      {/* ⑧ 정체성 블록(접이식) */}
      <AuthorIdentityBlock detail={detail} />
    </main>
  );
}
