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
import { trajectoryOfPapers } from "@/institutions/trajectory";
import { loadInstitutionPositions, ownPaperInputs, type InstitutionPositionsView } from "@/institutions/position-view";
import {
  AUTO_UPDATED, BACK_TO_LIST, EMPTY_CELL, MANAGE, MANAGE_ALIASES, MANAGE_INTRO_EDIT, MANAGE_REFRESH, MAP_MOVES_TEXT, PEOPLE_EMPTY, PEOPLE_VIEWS,
  beforePapersNote, beforePapersText, mapInstitutionText, ownPapersEmpty, ownPapersText, peopleColumns, peopleViewText, scopeName, teamPeopleNote,
  yearsHelp,
  introNoneText,
} from "@/institutions/position-words";
import { EntitySectionsView } from "@/app/entity-sections-view";
import { EntityRefreshButton } from "@/app/entity-refresh-button";
import { entityRefreshState } from "@/app/entity-refresh-state";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { backLabel, backTarget, withFrom } from "@/app/nav-back";
import { entityUrl } from "@/app/graph/entity-map-ui";
import { movesLensHref } from "@/app/graph/moves-lens";
import { fmtDayTimeKo } from "@/app/format-time";
import { InstitutionHeader } from "@/app/institutions/institution-header";
import { EntityLeads } from "@/app/entity-leads";
import { libraryReviewOf } from "@/classify/review-baseline";
import { INSTITUTION_ENTITY_MIN_PAPERS } from "@/db/schema";
import { InstitutionChildren, paperScopeHref, parsePaperScope } from "@/app/institutions/institution-tables";
import { InstitutionPaperLists, InstitutionPeople } from "@/app/institutions/institution-blocks";
import { TrajectoryBars } from "@/app/institutions/trajectory-bars";
import { AliasSections } from "@/app/institutions/alias-table";
import { VisitBeacon } from "@/app/visit-beacon";
// 깊이 읽기 화면(2026-10-07 통일 2묶음): 틀 864·글 열 640은 home-scale 정본(옛 860·760·"1rem").
import { FS, GAP, PAGE_PAD, READ_FRAME_W, READ_MEASURE_W, TOUCH_TARGET } from "@/app/home/home-scale";

// 기관 상세 /institutions/[slug] — 기관 스펙 §17.4 기관(방향 A "자리 줄" · 2026-11-16 사용자 승인)의 블록 순서:
//   `← 기관 목록` · `지도에서 X 보기 →` → 머리(이름 · 상위 · 산하 수 · 서재 논문 · 논문에 적힌 사람 · 해 · 밖 링크 — 수는 아래 블록과 같은 셈)
//   → (산하를 둔 기관) 범위 고르기 → 소개 · 내 서재에서 두 칸(§17.9 — 원문 전문 · 때 줄) → 해마다 막대(범례 글) → 논문(고르기 둘) → 사람(고르기 넷 +
//   표 한 벌 + 흐름 요약 + `지도에서 오간 사람 보기 →`) → 산하 기관 → `▸ 관리`(프로필 갱신 · 표기 · 소개 고치기 · 이력).
// 사람·기관·때의 재료는 자리 한 벌(positions.ts §16.6) 하나다 — institutions/position-view.ts가 고르고 말은 position-words.ts(§17.1 용어집).
// 서재 산문은 11-18에 관리 안으로 뺐다가("서재에서의 궤적" — 수가 구조 블록과 달랐다) 11-27에 내 서재에서로 머리 끝에 돌아왔다(새 서재 논문이 붙으면 다시 쓴다).
// 서재 저자 표·유입·유출 표·'오기 전' 절과 ?later=·&refs= 시안은 지웠다.
// force-dynamic: 재지정·되돌리기·갱신 요청이 router.refresh()로 이 페이지를 재조회한다(상태기가 그 재조회로 전이).
export const dynamic = "force-dynamic";

const H3: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3, fontWeight: 600 };

export default async function InstitutionDetailPage(props: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ from?: string; scope?: string }>;
}) {
  const { slug } = await props.params;
  const { from, scope: scopeRaw } = await props.searchParams;
  // 앵커 로더는 요청당 1회(앵커 묶음) — 상세(궤적·areaMeta)·막대·라이브 스냅샷이 같은 view를 본다.
  const anchorView = await loadPaperAnchors(db);
  // 기관 전량·별칭 원장도 요청당 1회(감사 A76) — 상세·자리 한 벌·라이브 스냅샷이 같은 값을 나눠 쓴다.
  const institutionCtx = await loadInstitutionContext(db);
  const detail = await institutionDetail(db, decodeURIComponent(slug), anchorView, institutionCtx);
  if (!detail) notFound();
  // 흡수된 기관 → 흡수처로 redirect(개념 상세 status=merged와 같은 모양 — 한 칸씩: 흡수처도 흡수됐으면 그 페이지가 다시
  // 넘긴다). detail.mergedInto는 merged_into_id의 행이다 — FK라 흡수처 행이 없는 흡수는 없고, 없으면 흡수되지 않은 기관이다.
  if (detail.mergedInto != null) redirect(`/institutions/${detail.mergedInto.slug}`);

  const back = backTarget(from, "/institutions");
  const backPath = ENTITY_PAGE_HREF.institution(detail.slug);
  const label = back === "/institutions" ? BACK_TO_LIST : backLabel(back);

  // 범위 — 산하를 둔 기관만 고른다(잎·산하 기관은 늘 그 기관 자신). 머리 수·막대·논문·사람이 같은 범위를 센다.
  const fam = detail.family;
  const scope = fam ? parsePaperScope(scopeRaw) : "family";
  const ownRows = fam && scope === "family" ? fam.papers : detail.libraryPapers;
  // 자리 한 벌(사람·기관·때) — 논문 목록 둘 · 사람 표 · 머리 수. 읽기 실패는 조용히 빈 블록(머리는 링크 수로).
  const view: InstitutionPositionsView = await loadInstitutionPositions(db, {
    institutionId: detail.institutionId, name: detail.name, scope,
    ownPapers: ownPaperInputs(ownRows),
  }, institutionCtx).catch(() => ({
    name: detail.name, level: "family", ownPapers: [], beforePapers: [], teamOnlyPapers: 0, people: [],
    counts: { printed: 0, arrived: 0, departed: 0, confirmed: 0 }, flows: { departed: null, arrived: null },
    header: { papers: ownRows.length, people: 0, years: null, allTeamOnly: false },
  }));
  const x = detail.name;
  // 범위를 따르는 이름(사용자 11-18) — 산하를 둔 기관의 기본 범위면 `Google과 산하 기관`, 그 기관만이면 `Google`. 논문 고르기·막대 제목이 쓴다.
  //   사람 고르기는 X 그대로(§17.1 — 산하는 같은 기관으로 접는다).
  const xs = scopeName(x, fam != null && scope === "family");
  const trajectory = trajectoryOfPapers(ownRows.map((p) => ({ paperId: p.id, year: p.year })), anchorView);

  // ── 관리 재료(프로필 갱신 상태기 · 마지막 갱신 뒤 달라진 것 · 표기 · 소개 전문 이력) ──
  const historyView = await loadEntityHistory(db, "institution", detail.institutionId, detail.sections);
  // 내 서재에서 칸의 때 — 마지막 검토와 그 뒤 붙은 서재 논문 수(검증기 다시 쓰기 선별과 같은 차집합 — review-baseline).
  const libraryReview = await libraryReviewOf(db, "institution", detail.institutionId);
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
  }, fmtDayTimeKo);
  // "마지막 갱신에서 달라진 것"은 **라이브 계산**이다(D19): 저장된 profile_snapshot은 apply 시점의 감사값이라 둘을 빼면 갱신 직후 영구히 0이
  // 된다. 지금 서재를 세어(computeInstitutionSnapshot) 갱신 시점 base와 뺀다. 궤적은 상세가 이미 계산했다 — 다시 계산하지 않고 넘긴다.
  const liveSnapshot = await computeInstitutionSnapshot(db, detail.institutionId, anchorView, { ...institutionCtx, trajectory: detail.trajectory });
  const diffLine = formatInstitutionDiff(diffInstitutionSnapshots(detail.profileSnapshotAtRefresh, liveSnapshot));
  const lockedSectionCount = SECTION_KEYS.filter((k) => detail.sections[k]?.lockedAt != null).length;
  // 재지정 대상 = 흡수되지 않은 기관 전량(T5 PATCH 가드와 같은 집합 — 흡수된 기관으로는 재지정 409). 목록 로더 한 벌.
  const institutionOptions = await aliasReassignTargets(db);

  const anyMove = view.counts.arrived + view.counts.departed > 0;
  const flows = [view.flows.departed, view.flows.arrived].filter((f): f is NonNullable<typeof f> => f != null);
  // 지도 링크(§17.5) — 절마다 하나, 목적지가 다르면 말도 다르다: 머리는 기관·저자 찾기에서 이 기관을 골라 둔 지도(ent=slug — 지도 보기 구조
  //   2026-11-18: ent=가 slug도 받는다 · 산하로 접힌 기관은 지도에 노드가 없어 목록까지), 사람 절은 이 기관으로 거른 `오간 사람` 렌즈. 지도는 캔버스 페이지라 <a>(하드 네비).
  const mapQuery = entityUrl("institution", "time");
  mapQuery.set("ent", detail.slug);
  const mapHref = withFrom(`/graph?${mapQuery.toString()}`, backPath);

  return (
    <main style={{ maxWidth: READ_FRAME_W, margin: "0 auto", padding: PAGE_PAD }}>
      <VisitBeacon kind="institution" id={detail.institutionId} />
      <p style={{ fontSize: FS[0], marginTop: 0, display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <Link href={back} style={{ color: "var(--link)", textDecoration: "none" }}>{label}</Link>
        <a href={mapHref} style={{ color: "var(--link)", textDecoration: "none" }}>{mapInstitutionText(x)}</a>
      </p>

      <InstitutionHeader
        detail={detail} counts={view.header} childCount={fam?.children.length ?? 0}
        scope={fam ? { value: scope, familyHref: paperScopeHref(detail.slug, "family", from), directHref: paperScopeHref(detail.slug, "direct", from) } : undefined}
      />
      {/* 머리 끝 두 칸 — 소개 · 내 서재에서(2026-11-27 사용자 "기관 관련해서도 동일하게 개선해줘" · app/entity-leads.tsx — 저자 페이지와 같은 부품).
          옛 "소개 두 줄 + 더 보기"는 걷었다 — 페이지는 전문(카드는 미리보기). */}
      <EntityLeads
        kind="institution"
        definition={detail.description.text}
        usage={detail.sections.usage?.text ?? null}
        asOf={libraryReview && { ...libraryReview, locked: detail.sections.usage?.lockedAt != null }}
        absent={detail.description.text ? null : introNoneText(detail.libraryPaperCount, INSTITUTION_ENTITY_MIN_PAPERS)}
      />

      <TrajectoryBars name={xs} trajectory={trajectory} areaMeta={detail.areaMeta} />

      <InstitutionPaperLists
        ownLabel={ownPapersText(xs, view.ownPapers.length)}
        own={view.ownPapers}
        ownEmpty={ownPapersEmpty(xs)}
        beforeLabel={beforePapersText(xs, view.beforePapers.length)}
        before={view.beforePapers}
        beforeNote={beforePapersNote(xs)}
        from={backPath}
      />

      <InstitutionPeople
        options={PEOPLE_VIEWS.map((v) => ({ key: v, text: peopleViewText(v, x, view.counts[v]) }))}
        columns={peopleColumns(x)}
        help={yearsHelp(x)}
        rows={view.people}
        // 수는 첫째 논문 목록(범위를 따른다)에서 셌다 — 이름도 범위를 따른다("Google과 산하 기관이 소속으로 적힌 논문 중 6편")
        teamNote={view.teamOnlyPapers > 0 ? teamPeopleNote(xs, view.teamOnlyPapers, view.header.allTeamOnly) : null}
        flows={flows}
        mapHref={anyMove ? movesLensHref({ ent: detail.slug }) : null}
        mapText={MAP_MOVES_TEXT}
        empty={PEOPLE_EMPTY}
        from={backPath}
      />

      {fam && <InstitutionChildren name={x} family={fam} directCount={detail.paperCount} backPath={backPath} />}

      {/* ▸ 관리 — 읽는 흐름 밖(감사 §4-9): 프로필 갱신 · 표기 · 소개 고치기 · 이력(본문은 머리 끝 칸 — 되풀이하지 않는다). 접힌 채로 선다. */}
      <details id="manage" style={{ marginTop: GAP.block, borderTop: "1px solid var(--border)", paddingTop: GAP.inner }}>
        <summary className="pl-manage" style={{ fontSize: FS[0], color: "var(--muted)", cursor: "pointer", minHeight: TOUCH_TARGET, display: "flex", alignItems: "center" }}>{MANAGE}</summary>
        <section style={{ marginTop: GAP.inner }}>
          <h3 style={H3}>{MANAGE_REFRESH}</h3>
          <EntityRefreshButton kind="institution" entityId={detail.institutionId} state={refresh} lockedSectionCount={lockedSectionCount} plain />
          {refresh.state === "done" && refresh.reason && (
            <p style={{ fontSize: FS[0], color: "var(--text)", margin: "8px 0 0", maxWidth: READ_MEASURE_W }}>마지막 갱신에서 달라진 것: {refresh.reason}</p>
          )}
          {diffLine && (
            <p style={{ fontSize: FS[0], color: "var(--muted)", margin: "4px 0 0" }}>마지막 프로필 갱신 뒤로 서재에서 달라진 것: {diffLine}</p>
          )}
        </section>
        <section style={{ marginTop: GAP.block }}>
          <h3 style={H3}>{MANAGE_ALIASES}</h3>
          <AliasSections rows={detail.aliases} institutions={institutionOptions} />
        </section>
        <section style={{ marginTop: GAP.block }}>
          <h3 style={H3}>{MANAGE_INTRO_EDIT}</h3>
          <EntitySectionsView
            kind="institution"
            id={detail.institutionId}
            slug={detail.slug}
            descriptionSource={detail.description.source}
            cwcDescription={null}
            sections={detail.sections}
            view={historyView}
            autoLabel={AUTO_UPDATED}
            textShownAbove={["usage"]}
          />
          {!detail.description.text && <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>{EMPTY_CELL}</p>}
        </section>
      </details>
    </main>
  );
}
