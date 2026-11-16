import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { db } from "@/db/client";
import { SECTION_KEYS } from "@/db/schema";
import { aliasReassignTargets, institutionDetail } from "@/classify/lens-queries";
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
import {
  InstitutionAuthors, InstitutionChildren, InstitutionLaterPapers, InstitutionMoves, InstitutionPapers, paperScopeHref, parsePaperScope,
} from "@/app/institutions/institution-tables";
import { institutionLaterView, loadInstitutionAfterwards } from "@/institutions/afterwards";
import {
  INSTITUTION_LATER_VARIANTS, LATER_REFS, LaterProtoBar, institutionLaterStatus, parseLaterVariant, protoHref, type InstitutionLaterVariant,
} from "@/app/institutions/[slug]/later-proto";
import { TrajectoryBars } from "@/app/institutions/trajectory-bars";
import { AliasSections } from "@/app/institutions/alias-table";
import { VisitBeacon } from "@/app/visit-beacon";
// 깊이 읽기 화면(2026-10-07 통일 2묶음): 틀 864·글 열 640은 home-scale 정본(옛 860·760·"1rem").
import { FS, PAGE_PAD, READ_FRAME_W, READ_MEASURE_W } from "@/app/home/home-scale";

// 기관 상세 /institutions/[slug](기관 스펙 §8 — authors/[slug]/page.tsx 템플릿 동형): 9블록을 조립만 한다.
// ① 헤더(+links 카드) ② 어떤 곳인가 ③ 절 블록(EntitySectionsView kind=institution — 코드 무변 재사용)
// ④ 프로필 갱신(상태기 + "달라진 것" 한 줄) ⑤ 궤적 막대 ⑥ 연도별 서재 논문 ⑦ 서재 저자 ⑧ 유입·유출 ⑨ 표기.
// 산하를 둔 기관(family.ts — §15.6)은 ①′ 산하 기관 표가 헤더 아래 서고, ⑥은 범위 전환(계열 전체 | 직접 — ?scope=direct)을 단다.
//   기본은 계열 전체(헤더 첫 수와 같은 묶음). ⑤·⑦은 이 기관 자신의 값이라(프로필 스냅샷과 같은 묶음) 머리에 "직접"을 적는다.
//   ⑧은 계열 단위다(같은 계열 안의 이동은 유입·유출이 아니다 — movement.ts flowsOf). 잎 기관은 전과 같다.
// force-dynamic: 재지정·되돌리기·갱신 요청이 router.refresh()로 이 페이지를 재조회한다(상태기가 그 재조회로 전이).
export const dynamic = "force-dynamic";

export default async function InstitutionDetailPage(props: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ from?: string; scope?: string; later?: string; refs?: string }>;
}) {
  const { slug } = await props.params;
  const searchParams = await props.searchParams;
  const { from, scope: scopeRaw } = searchParams;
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

  // 재지정 대상 = 흡수되지 않은 기관 전량(T5 PATCH 가드와 같은 집합 — 흡수된 기관으로는 재지정 409). 목록 로더 한 벌.
  const institutionOptions = await aliasReassignTargets(db);

  const label = backLabel(back); // "/institutions"도 nav-back 표에 있다(audit A24)

  // 저자 소속 기록(2026-11-16 시안 — 기관 스펙 §16 "이후 소속" · afterwards.ts): 첫 쪽엔 이 기관이 없는데 저자가 그 뒤 날짜에 이 기관에 있던
  //   기록으로 이어진 논문. 이 기관 논문으로 세지 않고(머리 수·궤적·순위·⑥ 편수 무변) 다른 표시로만 보인다 — ?later=section(기본 · ⑥ 뒤 따로 선
  //   절)|inline(⑥ 안 꼬리표)|authors(⑧ 들어온 사람 단위)|off(지금) · ?refs=1이면 요소 곁에 조사 번호. 범위는 ⑥과 같다(산하를 둔 기관의 계열 전체 |
  //   직접). 고르면 고른 것만 남기고 나머지와 막대(later-proto)는 지운다. 읽기 실패는 조용히 없음.
  const laterVariant: InstitutionLaterVariant = parseLaterVariant(searchParams.later, INSTITUTION_LATER_VARIANTS, "section");
  const refsOn = searchParams.refs === "1";
  const keep: Record<string, string> = {
    ...(searchParams.later ? { later: laterVariant } : {}),
    ...(refsOn ? { refs: "1" } : {}),
  };

  // 논문 목록 범위 — 산하를 둔 기관만 고른다(잎은 늘 이 기관 자신의 목록). 전환 링크는 ?from을 그대로 싣는다(백링크가 남게).
  const fam = detail.family;
  const scope = parsePaperScope(scopeRaw);
  const papers = fam && scope === "family" ? fam.papers : detail.libraryPapers;
  const scopeSwitch = fam ? {
    value: scope,
    familyHref: paperScopeHref(detail.slug, "family", from, keep),
    directHref: paperScopeHref(detail.slug, "direct", from, keep),
    familyCount: fam.paperCount,
    directCount: detail.paperCount,
  } : undefined;
  const afterwards = await loadInstitutionAfterwards(db, detail.institutionId, scope, institutionCtx).catch(() => null);
  const laterView = afterwards ? institutionLaterView(afterwards) : null;
  const protoParams: Record<string, string | undefined> = { ...searchParams };

  return (
    <main style={{ maxWidth: READ_FRAME_W, margin: "0 auto", padding: PAGE_PAD }}>
      <VisitBeacon kind="institution" id={detail.institutionId} />
      <p style={{ fontSize: FS[0], marginTop: 0, display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <Link href={back} style={{ color: "var(--link)", textDecoration: "none" }}>{label}</Link>
        <EntityMapLink lens="institution" from={backPath} />
      </p>

      {/* ① 헤더 + links 카드(헤더가 품는다) · ①′ 산하 기관(산하를 둔 기관만 — 헤더의 "계열 전체"가 무엇을 합친 수인지) */}
      <InstitutionHeader detail={detail} />
      {fam && <InstitutionChildren family={fam} directCount={detail.paperCount} backPath={backPath} />}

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
        <h2 style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>프로필 갱신</h2>
        <EntityRefreshButton kind="institution" entityId={detail.institutionId} state={refresh} lockedSectionCount={lockedSectionCount} />
        {refresh.state === "done" && refresh.reason && (
          <p style={{ fontSize: FS[0], color: "var(--text)", margin: "8px 0 0", maxWidth: READ_MEASURE_W }}>마지막 갱신에서 달라진 것: {refresh.reason}</p>
        )}
        {diffLine && (
          <p style={{ fontSize: FS[0], color: "var(--muted)", margin: "4px 0 0" }}>마지막 프로필 갱신 이후: {diffLine}</p>
        )}
      </section>

      {/* ⑤ 궤적 ⑥ 논문 ⑦ 저자 ⑧ 유입·유출 */}
      <TrajectoryBars trajectory={detail.trajectory} areaMeta={detail.areaMeta} note={fam ? `직접 ${detail.paperCount}편` : undefined} />
      <InstitutionPapers
        papers={papers}
        backPath={backPath}
        scope={scopeSwitch}
        later={laterView && laterVariant === "inline" ? { rows: laterView.rows, refs: refsOn ? LATER_REFS.inline : null } : undefined}
        laterJump={laterView && laterVariant === "section" ? { text: `${laterView.title} ↓`, href: "#later-papers" } : undefined}
      />
      {laterView && laterVariant === "section" && (
        <InstitutionLaterPapers view={laterView} backPath={backPath} refs={refsOn ? LATER_REFS.section : null} countRefs={refsOn ? LATER_REFS.count : null} />
      )}
      <InstitutionAuthors rows={detail.authorRows} backPath={backPath} note={fam ? "직접 소속" : undefined} />
      <InstitutionMoves
        movesIn={detail.movesIn}
        movesOut={detail.movesOut}
        backPath={backPath}
        slug={detail.slug}
        arrivals={laterView && laterVariant === "authors" ? {
          head: laterView.arrivalsHead, rows: laterView.arrivals, recordLabel: laterView.recordLabel, refs: refsOn ? LATER_REFS.authors : null,
        } : undefined}
      />

      {/* ⑨ 표기(별칭) — 재지정·되돌리기·재시도 · 지금 쓰이지 않는 옛 표기는 접힘(§15.6) */}
      <section style={{ marginTop: 20 }}>
        <h2 style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>표기(별칭)</h2>
        <AliasSections rows={detail.aliases} institutions={institutionOptions} />
      </section>

      {/* 시안 막대(저자 소속 기록 — later-proto.tsx): 고르는 동안 늘 보인다. 고르면 막대와 나머지 시안을 지운다. */}
      <LaterProtoBar
        title="저자 소속 기록"
        options={INSTITUTION_LATER_VARIANTS.map((v) => ({
          key: v,
          label: { section: "따로 선 절(기본)", inline: "목록 안", authors: "사람 단위", off: "끄기" }[v],
          href: protoHref(backPath, protoParams, { later: v }),
        }))}
        current={laterVariant}
        refsOn={refsOn}
        refsHref={protoHref(backPath, protoParams, { refs: refsOn ? null : "1" })}
        status={institutionLaterStatus(afterwards)}
      />
    </main>
  );
}
