import { cmpStr } from "@/lib/cmp";
import { desc, eq, count, sql, max } from "drizzle-orm";
import Link from "next/link";
import { db } from "@/db/client";
import {
  papers,
  paperAuthors,
  authors,
  highlights,
  paperRepos,
  paperArtifacts,
  venues,
} from "@/db/schema";
import { venueLabel, metaSourceBadge } from "../display-helpers";
import { NONE_SLUG, UNPUBLISHED } from "@/insights/venue-constants";
import { loadPaperAnchors } from "@/anchors/load";
import { loadPaperOrgs, orgLine } from "@/institutions/display";
import { libraryAnchors } from "../library-anchors";
import { ANCHOR_PARAM, readAnchorParam } from "../anchor-param";
import { UploadAtHomeHint } from "./upload-hint";
import { LibraryRefreshWhileProcessing } from "./processing-refresh";
import RetryButton from "../retry-button";
import { PaperMetaLine } from "../ui";
import LibraryFilters, { type SortKey, type VenueOption } from "../library-filters";
import LibraryProgress, { ContinueReading } from "../library-progress";
import LibraryMapStatus from "../library-map-status";
import QueueStateButtons from "../queue-state-buttons";
import { withFrom } from "../nav-back";
import { tFull } from "../terms";
import { CONTENT_MAX_W, FS, FS_BADGE, PAGE_PAD } from "../home/home-scale";
import { AnchorStar, anchorEdgeStyle } from "../anchor-star";
import { BIBLIO_ONLY, isBibliographyOnly, noPdfReasonLine } from "@/papers/no-pdf";
import { fmtDayKo } from "../format-time";

// 앵커 묶음: 서재 칩·행 색은 앵커(요청당 로더 1회 — 소속은 저장하지 않고 읽기 시 계산). 어느 앵커에도 안 든 논문은 잔여(회색).

export const dynamic = "force-dynamic";

// ready는 정상 상태라 뱃지를 달지 않는다 — 예외 상태만 시각화 (정보 위계, 2026-07-13 개편)
const STATUS_BADGE: Record<string, { label: string; color: string }> = {
  processing: { label: "처리 중…", color: "var(--link)" },
  needs_review: { label: "메타데이터 확인 필요", color: "#f2994a" },
  failed: { label: "실패", color: "#e05d5d" },
};

function buildOrderBy(sort: SortKey) {
  if (sort === "citations") {
    // null을 마지막으로 — NULLS LAST
    return sql`${papers.citationCount} DESC NULLS LAST`;
  }
  if (sort === "year") {
    return sql`${papers.publicationDate} DESC NULLS LAST`;
  }
  // default: added (createdAt desc)
  return desc(papers.createdAt);
}

export default async function LibraryPage({
  searchParams,
}: {
  searchParams: Promise<{ sort?: string; q?: string; anchor?: string; lane?: string; venue?: string }>;
}) {
  const sp = await searchParams;
  const { sort: sortRaw, q: qRaw, venue: venueRaw } = sp;
  const VALID: SortKey[] = ["added", "citations", "year"];
  const sort: SortKey = VALID.includes(sortRaw as SortKey) ? (sortRaw as SortKey) : "added";
  const q = (qRaw ?? "").trim();
  // 앵커 필터 ?anchor=(anchorId | "residual" — library-anchors.ts). 옛 ?lane=은 한 사이클 읽기 호환(anchor-param.ts).
  const area = readAnchorParam(sp);

  // W2-1(?from= 규약): 서재발 링크의 from = 현재 쿼리스트링 포함 — 복귀 시 필터·정렬이 그대로 보존된다.
  //   검증된 값만 재조립(원 searchParams 그대로 싣지 않음 — 미지 파라미터 주입 방지).
  const selfQs = new URLSearchParams();
  if (sort !== "added") selfQs.set("sort", sort);
  if (q) selfQs.set("q", q);
  if (area) selfQs.set(ANCHOR_PARAM, area);
  if ((venueRaw ?? "").trim()) selfQs.set("venue", (venueRaw ?? "").trim());
  const selfQsStr = selfQs.toString();
  const selfPath = selfQsStr ? `/library?${selfQsStr}` : "/library";

  const rows = await db.select().from(papers).orderBy(buildOrderBy(sort));
  // §9 venue 정본 약칭 맵(행마다 쿼리 금지 — 정본 테이블은 소규모 전량 로드)
  const venueRows = await db.select({ id: venues.id, shortName: venues.shortName, slug: venues.slug }).from(venues);
  const venueShortOf = new Map(venueRows.map((v) => [v.id, v.shortName]));
  // ?venue= 필터(§9 소비자 — 출처 이동 카드 범례 딥링크): slug 또는 "none"(미게재).
  const venueParam = (venueRaw ?? "").trim() || null;
  const venueFilterRow = venueParam && venueParam !== NONE_SLUG ? venueRows.find((v) => v.slug === venueParam) ?? null : null;
  // 목록엔 1저자 + 인원수만 필요 — 전체 저자 로드는 대작(Gemini 1,343명)에서 렌더가 폭주한다
  const firstAuthors = await db
    .select({ paperId: paperAuthors.paperId, name: authors.name })
    .from(paperAuthors)
    .innerJoin(authors, eq(paperAuthors.authorId, authors.id))
    .where(eq(paperAuthors.position, 0));
  // 행 메타의 기관 = 지도·팔레트·논문 머리와 같은 한 규칙(institutions/display.ts — paper_institutions를 상위로 접은 첫 이름,
  //   기관 스펙 §15). 로더 1회(행마다 쿼리 금지). 구 "papers.org → 1저자 소속" 사슬은 지웠다.
  const orgsOf = await loadPaperOrgs(db);
  const authorCounts = await db
    .select({ paperId: paperAuthors.paperId, n: count() })
    .from(paperAuthors)
    .groupBy(paperAuthors.paperId);
  // 하이라이트 수 — 논문별 1회 groupBy 집계(행마다 쿼리 금지). 0인 논문은 맵에 없다.
  const highlightCounts = await db
    .select({ paperId: highlights.paperId, n: count() })
    .from(highlights)
    .groupBy(highlights.paperId);
  // 행 마이크로 뱃지 데이터(서버 조인 — 행마다 쿼리 금지):
  //   ★스타 = 공식 저장소 중 최대 스타 / 모델 수 = kind='model' 아티팩트 수.
  const officialStarRows = await db
    .select({ paperId: paperRepos.paperId, stars: max(paperRepos.stars) })
    .from(paperRepos)
    .where(eq(paperRepos.isOfficial, true))
    .groupBy(paperRepos.paperId);
  const modelCountRows = await db
    .select({ paperId: paperArtifacts.paperId, n: count() })
    .from(paperArtifacts)
    .where(eq(paperArtifacts.kind, "model"))
    .groupBy(paperArtifacts.paperId);
  const firstOf = new Map(firstAuthors.map((a) => [a.paperId, a]));
  const countOf = new Map(authorCounts.map((c) => [c.paperId, Number(c.n)]));
  const highlightOf = new Map(highlightCounts.map((c) => [c.paperId, Number(c.n)]));
  const officialStarOf = new Map(officialStarRows.map((r) => [r.paperId, Number(r.stars ?? 0)]));
  const modelCountOf = new Map(modelCountRows.map((r) => [r.paperId, Number(r.n)]));
  // (구 pendingReconcile 카운트 쿼리는 G-3에서 "인용 확인" 링크 제거와 함께 삭제 — nav 뱃지가 합산 전담.)

  // 앵커 묶음: 논문 → 앵커(로더 1회). 칩·행 라벨·빈 상태는 한 벌(library-anchors — 칩과 행이 갈라지지 않게).
  const anchorLib = libraryAnchors(await loadPaperAnchors(db), rows.map((p) => p.id));

  // 출처 셀렉트 옵션(07-18 사용자: 필터는 서재 안에서 직접) — 편수 있는 정본만 + 미게재.
  //   /venues와 같은 규칙(편수순·미게재는 나란한 옵션·키 "none").
  const venueCount = new Map<string, number>(); // key = venueId 또는 NONE_SLUG(미게재)
  for (const p of rows) {
    const k = p.venueId ?? NONE_SLUG;
    venueCount.set(k, (venueCount.get(k) ?? 0) + 1);
  }
  const noneSelectable = (venueCount.get(NONE_SLUG) ?? 0) > 0; // 미게재 0편이면 필터도 미적용(셀렉트 표시와 합치)
  const venueOptions: VenueOption[] = [
    ...venueRows
      .filter((v) => (venueCount.get(v.id) ?? 0) > 0)
      .map((v) => ({ slug: v.slug, shortName: v.shortName, n: venueCount.get(v.id)! })),
    ...(noneSelectable ? [{ slug: NONE_SLUG, shortName: UNPUBLISHED, n: venueCount.get(NONE_SLUG)! }] : []),
  ].sort((a, b) => b.n - a.n || cmpStr(a.shortName, b.shortName));

  // 검색 q도 제목·1저자명 매칭을 firstOf 맵 재사용으로 TS에서 처리(별도 조인 불필요 — 스펙 §3.7).
  const needle = q.toLowerCase();
  const filtered = rows.filter((p) => {
    if (area && anchorLib.labelOf(p.id).key !== area) return false;
    // venue 필터: NONE_SLUG=미게재(venueId null), slug=해당 정본만. 미지 slug·미게재 0편은
    // 무필터(셀렉트도 "전체 출처" 표시 — 합치, 07-19 리뷰).
    if (venueParam === NONE_SLUG && noneSelectable && p.venueId != null) return false;
    if (venueFilterRow && p.venueId !== venueFilterRow.id) return false;
    if (needle) {
      const title = (p.title ?? "").toLowerCase();
      const first = (firstOf.get(p.id)?.name ?? "").toLowerCase();
      if (!title.includes(needle) && !first.includes(needle)) return false;
    }
    return true;
  });

  // "이어 읽기" 배너용 제목 맵 — 클라 부품이 localStorage의 paperId를 이 맵으로 해석한다(필터와 무관 전체).
  const titleMap: Record<string, string> = {};
  for (const p of rows) titleMap[p.id] = p.title ?? "(제목 인식 중)";

  // 폭·여백은 앱 공통(10-07 통일 — 훑어 고르기 화면은 홈 표의 CONTENT_MAX_W 1120·PAGE_PAD, 옛 900·"1rem").
  return (
    <main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD }}>
      {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가, terms.ts 단일 원천). */}
      <h1 style={{ marginBottom: 4 }}>{tFull("library")}</h1>
      {/* G-3 F(규약 2 — 목적지당 정면 진입로는 nav 1곳): 구 "저자 →"·"빈틈 →" 제거
          (저자 정면=Explore 렌즈 탭, 빈틈 정면=/status 대기열). "지도 →"는 venueParam이 있을 때만
          생존 — 같은 ?venue= 필터를 지도에 그대로 운반하는 컨텍스트 링크(규약 2의 모범 적용:
          nav Graph 탭과 목적지는 같아도 "필터째 이동"이라는 다른 역할을 갖는다). */}
      <p
        style={{
          fontSize: FS[0],
          marginTop: 0,
          display: "flex",
          alignItems: "center",
          gap: 0,
          flexWrap: "wrap",
        }}
      >
        {venueParam && (
          <Link href={withFrom(`/graph?venue=${encodeURIComponent(venueParam)}`, selfPath)}>이 출처를 지도에서 →</Link>
        )}
        <span style={{ marginLeft: "auto", color: "var(--muted)" }}>논문 {rows.length}편</span>
      </p>
      <UploadAtHomeHint />
      {/* 처리 중 행이 있을 때만 3초 새로 고침(구 업로드 폼의 폴링 — 폼 삭제 뒤 행이 멈춰 보였다) */}
      <LibraryRefreshWhileProcessing processing={rows.some((p) => p.status === "processing")} />
      <ContinueReading titles={titleMap} />
      {/* 출처 상태 표시·해제는 필터 바의 출처 셀렉트가 전담(구 별도 칩 줄은 중복이라 제거, 07-18 사용자). */}
      <LibraryFilters sort={sort} q={q} anchor={area} areas={anchorLib.chips} venue={venueParam} venueOptions={venueOptions} />
      {anchorLib.emptyHint && (
        <p style={{ fontSize: FS[0], color: "var(--muted)", margin: "6px 0 10px" }}>
          {anchorLib.emptyHint}{" "}
          <Link href={withFrom("/graph", selfPath)} style={{ color: "var(--link)" }}>지도 범례 →</Link>
        </p>
      )}
      {rows.length === 0 && <p style={{ color: "var(--muted)" }}>아직 논문이 없습니다. 홈에서 PDF나 arXiv 번호를 올려 보세요.</p>}
      {rows.length > 0 && filtered.length === 0 && (
        <p style={{ color: "var(--muted)" }}>조건에 맞는 논문이 없습니다.</p>
      )}
      {filtered.map((p) => {
        const fa = firstOf.get(p.id);
        const nAuthors = countOf.get(p.id) ?? 0;
        const nHighlights = highlightOf.get(p.id) ?? 0;
        const rowArea = anchorLib.labelOf(p.id);
        const org = orgLine(orgsOf.get(p.id));
        const badge = STATUS_BADGE[p.status];
        const year = p.publicationDate?.slice(0, 7) ?? null;
        const summary = p.tldr ?? p.abstract ?? null;
        // 마이크로 뱃지: 공식 저장소 최대 스타·모델 수·혜성(trendingScore>0). 없으면 생략(행 높이 불변).
        const stars = officialStarOf.get(p.id) ?? 0;
        const nModels = modelCountOf.get(p.id) ?? 0;
        const isComet = p.trendingScore != null && p.trendingScore > 0;
        // 서지 출처 배지(2026-09-20 폴백 사슬) — S2 밖 경로(arxiv_api·pdf_only)만. 문구는
        // 논문 페이지 헤더와 같은 원천(display-helpers metaSourceBadge).
        const metaBadge = metaSourceBadge(p.metaSource);
        // 서지만 있는 논문(2026-11-25 — 본문 PDF 없음, src/papers/no-pdf.ts 한 술어): 앵커 별 점이 지도와 같은 속이 빈 옅은 별 + 표지 한 마디(title = 까닭·확인한 날).
        const biblioOnly = isBibliographyOnly(p) && p.noPdfReason != null;
        return (
          <Link key={p.id} href={withFrom(`/papers/${p.id}`, selfPath)} style={{ textDecoration: "none", color: "inherit", display: "block" }}>
            <article
              style={{
                ...anchorEdgeStyle(rowArea.hue, 2), // 왼쪽 강조선 = 앵커 빛줄기
                borderBottom: "1px solid var(--border)",
                padding: "0.55rem 0.8rem",
                marginBottom: 0,
              }}
            >
              {/* ① 제목 1줄 ellipsis + 우측 인용수 */}
              <div style={{ display: "flex", alignItems: "baseline", gap: 8, minWidth: 0 }}>
                <div
                  style={{
                    fontSize: FS[1],
                    fontWeight: 600,
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    lineHeight: 1.35,
                    flex: 1,
                    minWidth: 0,
                  }}
                >
                  {p.title ?? "(제목 인식 중)"}
                </div>
                {p.citationCount != null && (
                  <span style={{ fontSize: FS[0], color: "var(--muted)", flex: "0 0 auto" }}>
                    {p.citationCount.toLocaleString()}
                  </span>
                )}
              </div>
              {/* ② 색점 + 레인명 + PaperMetaLine */}
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 3, minWidth: 0 }}>
                <AnchorStar hue={rowArea.hue} size={7} hollow={biblioOnly} />
                <span style={{ fontSize: FS[0], color: "var(--muted)", flex: "0 0 auto" }}>{rowArea.name}</span>
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden" }}>
                  <PaperMetaLine
                    first={fa?.name ?? null}
                    authorCount={nAuthors}
                    year={year}
                    venue={venueLabel({
                      shortName: p.venueId ? venueShortOf.get(p.venueId) ?? null : null,
                      venueYear: p.venueYear,
                      venueNote: p.venueNote,
                      fallbackVenue: p.venue,
                    })}
                    org={org}
                  />
                </span>
                {/* 마이크로 뱃지(11px muted) — 서지만 있는 논문·서지 출처·공식 저장소 ★·모델 수·혜성 */}
                {biblioOnly && (
                  <span
                    data-no-pdf=""
                    style={{ fontSize: FS_BADGE, color: "var(--muted)", flex: "0 0 auto", whiteSpace: "nowrap" }}
                    title={`본문(PDF) 없음 — ${noPdfReasonLine(p.noPdfReason!, p.noPdfAt ? fmtDayKo(p.noPdfAt) : null)}`}
                  >
                    {BIBLIO_ONLY}
                  </span>
                )}
                {metaBadge && (
                  <span
                    style={{
                      fontSize: FS_BADGE,
                      color: metaBadge.tone === "gold" ? "var(--accent-gold)" : "var(--muted)",
                      flex: "0 0 auto",
                    }}
                    title="서지가 어느 경로로 붙었는지(papers.meta_source)"
                  >
                    {metaBadge.label}
                  </span>
                )}
                {stars > 0 && (
                  <span style={{ fontSize: FS_BADGE, color: "var(--muted)", flex: "0 0 auto" }} title="공식 저장소 스타">
                    ★{stars.toLocaleString()}
                  </span>
                )}
                {nModels > 0 && (
                  <span style={{ fontSize: FS_BADGE, color: "var(--muted)", flex: "0 0 auto" }} title="HF 모델">
                    ⬡{nModels}
                  </span>
                )}
                {isComet && (
                  <span style={{ fontSize: FS_BADGE, color: "var(--accent-teal)", flex: "0 0 auto" }} title="급상승(트렌딩)">
                    ☄
                  </span>
                )}
                {/* 읽기 큐 액션(G-2c §4): 홈 큐와 같은 PATCH API — 주력/나중에 토글. */}
                <QueueStateButtons paperId={p.id} state={p.queueState} />
                {/* 지도 상태 컨트롤(F-1 §6.6): active↔shelved 토글·pending_entry 입장(딥링크). Link 내부라 클릭 전파 차단. */}
                <LibraryMapStatus paperId={p.id} status={p.mapStatus} />
              </div>
              {/* ③ 요약(tldr ?? abstract) 1줄 ellipsis + 우측 ✎N·읽기 % */}
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 3, minWidth: 0 }}>
                <span
                  style={{
                    fontSize: FS_BADGE,
                    color: "var(--muted)",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    flex: 1,
                    minWidth: 0,
                  }}
                >
                  {summary ?? ""}
                </span>
                {nHighlights > 0 && (
                  <span style={{ fontSize: FS_BADGE, color: "var(--muted)", flex: "0 0 auto" }} title={`하이라이트 ${nHighlights}개`}>
                    ✎{nHighlights}
                  </span>
                )}
                <LibraryProgress paperId={p.id} />
              </div>
              {/* 상태 뱃지 — 예외 상태만 (ready 제외) */}
              {badge && (
                <div style={{ fontSize: FS[0], marginTop: 4 }}>
                  <span style={{ color: badge.color, fontWeight: 600 }}>{badge.label}</span>
                  {p.status === "failed" && <RetryButton paperId={p.id} />}
                </div>
              )}
            </article>
          </Link>
        );
      })}
    </main>
  );
}
