import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { asc, isNull } from "drizzle-orm";
import { db } from "@/db/client";
import { SECTION_KEYS, institutions } from "@/db/schema";
import { institutionDetail } from "@/classify/lens-queries";
import { latestLlmReview, loadEntityHistory } from "@/classify/entity-history";
import { providerPausedFor } from "@/jobs/manual-request";
import { computeInstitutionSnapshot, diffInstitutionSnapshots, formatInstitutionDiff } from "@/institutions/snapshot";
import { loadPaperAnchors } from "@/anchors/load";
import { loadInstitutionContext } from "@/institutions/rebuild";
import { EntitySectionsView } from "@/app/entity-sections-view";
import { EntityRefreshButton } from "@/app/entity-refresh-button";
import { entityRefreshState } from "@/app/entity-refresh-state";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { backLabel, backTarget } from "@/app/nav-back";
import { EntityMapLink } from "@/app/entity-map-link";
import { fmtAbs } from "@/app/format-time";
import { InstitutionHeader } from "@/app/institutions/institution-header";
import { InstitutionProfileSection } from "@/app/institutions/institution-profile-section";
import { InstitutionAuthors, InstitutionMoves, InstitutionPapers } from "@/app/institutions/institution-tables";
import { TrajectoryBars } from "@/app/institutions/trajectory-bars";
import { AliasTable } from "@/app/institutions/alias-table";
import { VisitBeacon } from "@/app/visit-beacon";

// 기관 상세 /institutions/[slug](기관 스펙 §8 — authors/[slug]/page.tsx 템플릿 동형): 9블록을 조립만 한다.
// ① 헤더(+links 카드) ② 어떤 곳인가 ③ 절 블록(EntitySectionsView kind=institution — 코드 무변 재사용)
// ④ 프로필 갱신(상태기 + "달라진 것" 한 줄) ⑤ 궤적 막대 ⑥ 연도별 서재 논문 ⑦ 서재 저자 ⑧ 유입·유출 ⑨ 표기.
// force-dynamic: 재지정·되돌리기·갱신 요청이 router.refresh()로 이 페이지를 재조회한다(상태기가 그 재조회로 전이).
export const dynamic = "force-dynamic";

export default async function InstitutionDetailPage(props: { params: Promise<{ slug: string }>; searchParams: Promise<{ from?: string }> }) {
  const { slug } = await props.params;
  const { from } = await props.searchParams;
  // 앵커 로더는 요청당 1회(앵커 묶음) — 상세(궤적·areaMeta)와 라이브 스냅샷(byYearArea)이 같은 view를 본다.
  const anchorView = await loadPaperAnchors(db);
  // 기관 전량·별칭 원장도 요청당 1회(감사 A76) — 상세(이동·궤적)와 라이브 스냅샷이 같은 값을 나눠 쓴다.
  const institutionCtx = await loadInstitutionContext(db);
  const detail = await institutionDetail(db, decodeURIComponent(slug), anchorView, institutionCtx);
  if (!detail) notFound();
  // 흡수된 기관 → 흡수처로 redirect(개념 상세 status=merged와 같은 모양 — 한 칸씩: 흡수처도 흡수됐으면 그 페이지가 다시
  // 넘긴다). detail.mergedInto는 merged_into_id의 행이다 — FK라 흡수처 행이 없는 흡수는 없고, 없으면 흡수되지 않은 기관이다.
  if (detail.mergedInto != null) redirect(`/institutions/${detail.mergedInto.slug}`);

  const back = backTarget(from, "/institutions");
  const backPath = ENTITY_PAGE_HREF.institution(detail.slug);
  const historyView = await loadEntityHistory(db, "institution", detail.institutionId, detail.sections);
  const latestReview = await latestLlmReview(db, "institution", detail.institutionId);
  const providerPaused = (await providerPausedFor(db, "verify.institution")) != null; // 받을 공급자 없음 — 데몬과 같은 판정(R22·R33)
  const refresh = entityRefreshState({
    kind: "institution",
    checkedAt: detail.profileCheckedAt,
    mergedInto: detail.mergedInto != null,
    profileRefreshRequestedAt: detail.profileRefreshRequestedAt,
    verifyAttempts: detail.verifyAttempts,
    runnerActiveSinceRequest: detail.runnerActiveSinceRequest,
    latestReview,
    providerPaused,
  }, fmtAbs);

  // "마지막 갱신 이후 달라진 것"은 **라이브 계산**이다(D19): 저장된 profile_snapshot은 apply 시점의 감사값이라
  // 둘을 빼면 갱신 직후 영구히 0이 된다. 지금 서재를 세어(computeInstitutionSnapshot) 갱신 시점 base와 뺀다.
  //   궤적은 상세가 같은 기관·같은 view로 이미 계산했다 — 다시 계산하지 않고 넘긴다.
  const liveSnapshot = await computeInstitutionSnapshot(db, detail.institutionId, anchorView, { ...institutionCtx, trajectory: detail.trajectory });
  const diffLine = formatInstitutionDiff(diffInstitutionSnapshots(detail.profileSnapshotAtRefresh, liveSnapshot));

  const lockedSectionCount = SECTION_KEYS.filter((k) => detail.sections[k]?.lockedAt != null).length;

  // 재지정 대상 = 흡수되지 않은 기관 전량(T5 PATCH 가드와 같은 집합 — 흡수된 기관으로는 재지정 409).
  const institutionOptions = await db
    .select({ institutionId: institutions.id, name: institutions.name })
    .from(institutions)
    .where(isNull(institutions.mergedIntoId))
    .orderBy(asc(institutions.name));

  const label = backLabel(back); // "/institutions"도 nav-back 표에 있다(audit A24)

  return (
    <main style={{ maxWidth: 860, margin: "0 auto", padding: "1rem" }}>
      <VisitBeacon kind="institution" id={detail.institutionId} />
      <p style={{ fontSize: 13, marginTop: 0, display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <Link href={back} style={{ color: "var(--link)", textDecoration: "none" }}>{label}</Link>
        <EntityMapLink lens="institution" from={backPath} />
      </p>

      {/* ① 헤더 + links 카드(헤더가 품는다) */}
      <InstitutionHeader detail={detail} />

      {/* ② 어떤 곳인가 */}
      <InstitutionProfileSection detail={detail} />

      {/* ③ 절 블록 — kind institution(코드 무변 재사용 · cwcDescription null: 기관엔 CWC 층이 없다) */}
      <EntitySectionsView
        kind="institution"
        id={detail.institutionId}
        slug={detail.slug}
        descriptionSource={detail.description.source}
        cwcDescription={null}
        sections={detail.sections}
        view={historyView}
      />

      {/* ④ 프로필 갱신 — 저자 §9 ⑤와 같은 블록(EntityRefreshButton kind=institution) */}
      <section style={{ marginTop: 20 }}>
        <h2 style={{ fontSize: 14, color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>프로필 갱신</h2>
        <EntityRefreshButton kind="institution" entityId={detail.institutionId} state={refresh} lockedSectionCount={lockedSectionCount} />
        {refresh.state === "done" && refresh.reason && (
          <p style={{ fontSize: 13, color: "var(--text)", margin: "8px 0 0", maxWidth: 760 }}>마지막 갱신에서 달라진 것: {refresh.reason}</p>
        )}
        {diffLine && (
          <p style={{ fontSize: 12, color: "var(--muted)", margin: "4px 0 0" }}>마지막 프로필 갱신 이후: {diffLine}</p>
        )}
      </section>

      {/* ⑤ 궤적 ⑥ 논문 ⑦ 저자 ⑧ 유입·유출 */}
      <TrajectoryBars trajectory={detail.trajectory} areaMeta={detail.areaMeta} />
      <InstitutionPapers papers={detail.libraryPapers} backPath={backPath} />
      <InstitutionAuthors rows={detail.authorRows} backPath={backPath} />
      <InstitutionMoves movesIn={detail.movesIn} movesOut={detail.movesOut} backPath={backPath} />

      {/* ⑨ 표기(별칭) — 재지정·되돌리기·재시도 */}
      <section style={{ marginTop: 20 }}>
        <h2 style={{ fontSize: 14, color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>표기(별칭)</h2>
        <AliasTable rows={detail.aliases} institutions={institutionOptions} />
      </section>
    </main>
  );
}
