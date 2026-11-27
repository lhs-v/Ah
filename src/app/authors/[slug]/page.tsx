import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { db } from "@/db/client";
import { SECTION_KEYS } from "@/db/schema";
import { authorDetail } from "@/classify/lens-queries";
import { loadAbsorbedAuthors, mergedAuthorRedirectSlug } from "@/authors/merge";
import { loadEntityHistory, latestLlmReview } from "@/classify/entity-history";
import { providerPausedFor } from "@/jobs/manual-request";
import { diffAuthorSnapshots, formatSnapshotDiff } from "@/ingest/author-snapshot";
import { authorPositionsArgs, loadAuthorPositions, type AuthorPositionsView } from "@/institutions/position-view";
import {
  AUTO_UPDATED, BACK_TO_AUTHORS, HISTORY_TITLE, MANAGE, MANAGE_INTRO_EDIT, MANAGE_MERGED, MANAGE_REFRESH, METRICS_REFETCHING, NOW_AFFILIATION_NONE,
  REPRESENTATIVE_NONE, REPRESENTATIVE_TITLE, REPRESENTATIVE_TRUNCATED, historyEmpty, historyHelp, libraryEmpty, libraryPapersText, mapPersonText,
  mergedAuthorText, recentPapersText, representativeCaption, topCitedText,
} from "@/institutions/position-words";
import { EntitySectionsView } from "@/app/entity-sections-view";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { backLabel, backTarget, withFrom } from "@/app/nav-back";
import { fmtDayTimeKo, fmtYmd } from "@/app/format-time";
import { AuthorHeader } from "@/app/authors/author-header";
import { introAbsentText } from "@/app/authors/author-profile-section";
import { EntityLeads } from "@/app/entity-leads";
import { libraryReviewOf } from "@/classify/review-baseline";
import { AuthorRefreshButton } from "@/app/authors/author-refresh-button";
import { authorRefreshState } from "@/app/authors/author-refresh-state";
import { AUTO_FAILED_BADGE } from "@/app/authors/author-labels";
import { AuthorIdentityBlock } from "@/app/authors/author-identity-block";
import { AuthorLibraryPapers, AuthorRepresentativePapers } from "@/app/authors/author-blocks";
import { AuthorMergeUndoButton } from "@/app/authors/author-merge-undo";
import { recentYears, representativeRows } from "@/app/authors/author-view";
import { PositionLines } from "@/app/position-line";
import { MergeNote } from "@/app/position-parts";
import { VisitBeacon } from "@/app/visit-beacon";
// 깊이 읽기 화면(2026-10-07 통일 2묶음): 틀 864·글 열 640은 home-scale 정본(옛 860·760·"1rem").
import { FS, GAP, PAGE_PAD, READ_FRAME_W, READ_MEASURE_W, TOUCH_TARGET } from "@/app/home/home-scale";

// 저자 상세 /authors/[slug] — 기관 스펙 §17.4 저자(방향 A "자리 줄" · 2단계)의 블록 순서:
//   `← 저자 목록` · `지도에서 P 보기 →` → 머리(이름 · `확인 전` · 다른 표기 · `지금 소속: …`(괄호 확인 달을 누르면 그 자리에서 출처) · 밖 링크 ↗) →
//   소개 · 내 서재에서 두 칸(§17.9 — 기관 페이지와 같은 부품) → 소속 이력(자리 줄 — 회사마다 묶음 · 기관 이름 뒤를 누르면 그 줄 바로 아래 출처 · 블록 끝 합쳐진 기관 덧말 한 번)
//   → 서재 논문(행 두 줄: 해 · 제목 / 그때 소속 · 저자 자리 · 함께 쓴 사람) → 대표 논문(Semantic Scholar 기준 · `서재에 있음`) → `▸ 관리`(프로필 갱신 ·
//   신원 확인 기록 · 합친 저자 · 소개 고치기 · 이력).
// 사람·기관·때의 재료는 자리 한 벌(positions.ts §16.6) 하나다 — institutions/position-view.ts loadAuthorPositions가 고르고 말은 position-words.ts(§17.1).
// 옛 세 출처 소속 줄 · "정리됨" 배지 · "서재 논문 궤적" 공저자 칩 · "서재 밖 논문" 두 표 · 러너·잡 문구는 읽는 흐름에서 걷었다(운영은 관리 안으로 —
// 소개·서재 산문은 11-18에 관리 안으로 뺐다가 11-27에 머리 끝 두 칸으로 돌아왔다).
// force-dynamic: 갱신 버튼·되돌리기·재검증·합친 것 되돌리기가 router.refresh()로 이 페이지를 재조회한다.
export const dynamic = "force-dynamic";

const H2: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 };
const H3: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3, fontWeight: 600 };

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
  const label = back === "/authors" ? BACK_TO_AUTHORS : backLabel(back);

  // 자리 한 벌(사람·기관·때) — 머리의 지금 소속 · 소속 이력 · 서재 논문 행. 읽기 실패는 조용히 빈 블록(머리는 "확인된 기록 없음").
  const view: AuthorPositionsView = await loadAuthorPositions(db, authorPositionsArgs(detail)).catch(() => ({ now: { segs: [{ text: NOW_AFFILIATION_NONE }], checked: false, sources: null }, history: [], merged: [], papers: [] }));

  // 대표 논문(Semantic Scholar 기준) — 스냅샷 두 목록 · 머리 곁말(받은 날 · 지표). 교정 뒤 아직 다시 받지 못한 저자는 지표 대신 "다시 받는 중".
  const snap = detail.profileSnapshot;
  const outside = detail.outside;
  const awaitingHarvest = detail.authorFetchedAt == null && (detail.identityVerdict === "corrected" || detail.identityVerdict === "reverted");
  const years = snap ? recentYears(snap) : null;
  const caption = awaitingHarvest ? METRICS_REFETCHING : representativeCaption({
    fetchedAt: snap ? fmtYmd(new Date(snap.fetchedAt)) : null, paperCount: detail.paperCount, citationCount: detail.citationCount, hIndex: detail.hIndex,
  });

  // ── 관리 재료(프로필 갱신 상태기 · 마지막 갱신 뒤 달라진 것 · 신원 확인 기록 · 합친 저자 · 소개 전문 이력) ──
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
  }, fmtDayTimeKo);
  // "마지막 프로필 갱신 뒤로" 한 줄 — refresh 프롬프트와 같은 base(profile_snapshot_at_refresh — §8.4 소비 2곳).
  const diffLine = detail.profileSnapshot ? formatSnapshotDiff(diffAuthorSnapshots(detail.profileSnapshotAtRefresh, detail.profileSnapshot)) : "";
  const lockedSectionCount = SECTION_KEYS.filter((k) => detail.sections[k]?.lockedAt != null).length;
  const autoFailed = detail.verifyAttempts >= 3 && detail.profileRefreshRequestedAt == null;
  const absorbed = await loadAbsorbedAuthors(db, detail.authorId);
  // 지도 링크(§17.5) — 사람 보기 저자 렌즈를 열고 이 사람을 골라 둔다(ent = 저자 id — 지도에 없는 사람이면 렌즈까지). 지도는 캔버스 페이지라 <a>.
  // 내 서재에서 칸의 때 — 마지막 검토와 그 뒤 붙은 서재 논문 수(검증기 다시 쓰기 선별과 같은 차집합 — review-baseline).
  const libraryReview = await libraryReviewOf(db, "author", detail.authorId);
  const mapHref = withFrom(`/graph?${new URLSearchParams({ mode: "entity", lens: "author", ent: detail.authorId }).toString()}`, backPath);

  return (
    <main style={{ maxWidth: READ_FRAME_W, margin: "0 auto", padding: PAGE_PAD }}>
      <VisitBeacon kind="author" id={detail.authorId} />
      <p style={{ fontSize: FS[0], marginTop: 0, display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <Link href={back} style={{ color: "var(--link)", textDecoration: "none" }}>{label}</Link>
        <a href={mapHref} style={{ color: "var(--link)", textDecoration: "none" }}>{mapPersonText(detail.name)}</a>
      </p>

      <AuthorHeader detail={detail} now={view.now} from={backPath} />
      {/* 머리 끝 두 칸 — 소개 · 내 서재에서(2026-11-27 사용자 시안 C → "추천대로 1번으로 해줘" · app/entity-leads.tsx — 기관 페이지와 같은 부품) */}
      <EntityLeads
        kind="author"
        definition={detail.description.text}
        usage={detail.sections.usage?.text ?? null}
        asOf={libraryReview && { ...libraryReview, locked: detail.sections.usage?.lockedAt != null }}
        absent={introAbsentText(detail)}
      />

      {/* 소속 이력 — 자리 줄(저자 페이지는 기관 이름으로 시작 · 회사마다 묶음) · 해의 뜻은 도움말 한 번 · 줄마다 그 자리에서 펴는 출처(사람 카드는 이
          페이지와 겹쳐 쓰지 않는다 — 출처 보이기 B 2026-11-18) · 블록 끝 합쳐진 기관 덧말 한 번(§17.1 규칙 6) */}
      <section id="history" style={{ marginTop: GAP.block, wordBreak: "keep-all" }}>
        <h2 style={H2}>{HISTORY_TITLE}</h2>
        {view.history.length > 0 && <p style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 4px", lineHeight: 1.5 }}>{historyHelp(detail.name)}</p>}
        <PositionLines
          rows={view.history} mode="line" from={backPath} idPrefix="history" label={HISTORY_TITLE}
          empty={<p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>{historyEmpty(detail.name)}</p>}
        />
        <MergeNote facts={view.merged} style={{ marginTop: 8 }} />
      </section>

      <AuthorLibraryPapers title={libraryPapersText(view.papers.length)} rows={view.papers} empty={libraryEmpty(detail.name)} from={backPath} />

      <AuthorRepresentativePapers
        title={REPRESENTATIVE_TITLE}
        caption={caption}
        notes={snap?.truncated ? [REPRESENTATIVE_TRUNCATED] : []}
        topLabel={topCitedText(outside?.topCited.length ?? 0)}
        top={representativeRows(outside?.topCited ?? [])}
        recentLabel={years && outside ? recentPapersText(years.from, years.to, outside.recent.length) : null}
        recent={representativeRows(outside?.recent ?? [])}
        empty={outside == null || snap == null ? REPRESENTATIVE_NONE : null}
        from={backPath}
      />

      {/* ▸ 관리 — 읽는 흐름 밖(감사 §4-9 · 기관 페이지와 같은 자리): 프로필 갱신 · 신원 확인 기록 · 합친 저자 · 소개 고치기 · 이력(본문은 머리 끝 칸). */}
      <details id="manage" style={{ marginTop: GAP.block, borderTop: "1px solid var(--border)", paddingTop: GAP.inner }}>
        <summary className="pl-manage" style={{ fontSize: FS[0], color: "var(--muted)", cursor: "pointer", minHeight: TOUCH_TARGET, display: "flex", alignItems: "center" }}>{MANAGE}</summary>
        <section style={{ marginTop: GAP.inner }}>
          <h3 style={H3}>{MANAGE_REFRESH}</h3>
          <AuthorRefreshButton authorId={detail.authorId} state={refresh} lockedSectionCount={lockedSectionCount} plain />
          {autoFailed && <p style={{ fontSize: FS[0], color: "var(--err)", margin: "8px 0 0" }}>{AUTO_FAILED_BADGE}</p>}
          {refresh.state === "done" && refresh.reason && (
            <p style={{ fontSize: FS[0], color: "var(--text)", margin: "8px 0 0", maxWidth: READ_MEASURE_W }}>마지막 갱신에서 달라진 것: {refresh.reason}</p>
          )}
          {diffLine && (
            <p style={{ fontSize: FS[0], color: "var(--muted)", margin: "4px 0 0" }}>마지막 프로필 갱신 뒤로 Semantic Scholar에서 달라진 것: {diffLine}</p>
          )}
        </section>
        <div style={{ marginTop: GAP.block }}>
          <AuthorIdentityBlock detail={detail} headingStyle={H3} />
        </div>
        {absorbed.length > 0 && (
          <section style={{ marginTop: GAP.block }}>
            <h3 style={H3}>{MANAGE_MERGED}</h3>
            <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {absorbed.map((a) => (
                <li key={a.relationId} style={{ display: "flex", alignItems: "center", gap: GAP.inner * 2, flexWrap: "wrap", fontSize: FS[0], borderBottom: "1px solid var(--border)" }}>
                  <span style={{ color: "var(--text)" }}>
                    {a.name}
                    <span style={{ color: "var(--muted)" }}>{mergedAuthorText(a.papers, fmtYmd(a.at), a.byUser)}</span>
                  </span>
                  <AuthorMergeUndoButton relationId={a.relationId} name={a.name} canonical={detail.name} />
                </li>
              ))}
            </ul>
          </section>
        )}
        <section style={{ marginTop: GAP.block }}>
          <h3 style={H3}>{MANAGE_INTRO_EDIT}</h3>
          {/* 절 블록 — ✎·잠금·인라인 출처·갱신 후보 배너·이력 접이식(개념·분야·벤치마크·기관과 공유). 저자엔 CWC 원천 층이 없다. */}
          <EntitySectionsView
            kind="author"
            id={detail.authorId}
            slug={detail.slug}
            descriptionSource={detail.description.source}
            cwcDescription={null}
            sections={detail.sections}
            view={historyView}
            autoLabel={AUTO_UPDATED}
            textShownAbove={["usage"]}
          />
        </section>
      </details>
    </main>
  );
}
