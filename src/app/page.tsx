import { desc, eq, count, sql } from "drizzle-orm";
import Link from "next/link";
import { db } from "@/db/client";
import { papers, paperAuthors, authors, citations, highlights } from "@/db/schema";
import { laneOfFields, OTHER_LANE, type Lane } from "@/graph/lanes";
import { laneHue } from "@/graph/view3";
import UploadForm from "./upload-form";
import RetryButton from "./retry-button";
import { PaperMetaLine } from "./ui";
import LibraryFilters, { type SortKey } from "./library-filters";
import LibraryProgress, { ContinueReading } from "./library-progress";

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

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ sort?: string; q?: string; lane?: string }>;
}) {
  const { sort: sortRaw, q: qRaw, lane: laneRaw } = await searchParams;
  const VALID: SortKey[] = ["added", "citations", "year"];
  const sort: SortKey = VALID.includes(sortRaw as SortKey) ? (sortRaw as SortKey) : "added";
  const q = (qRaw ?? "").trim();
  const lane = (laneRaw ?? "").trim() || null;

  const rows = await db.select().from(papers).orderBy(buildOrderBy(sort));
  // 목록엔 1저자 + 인원수만 필요 — 전체 저자 로드는 대작(Gemini 1,343명)에서 렌더가 폭주한다
  const firstAuthors = await db
    .select({ paperId: paperAuthors.paperId, name: authors.name, affiliation: paperAuthors.affiliation })
    .from(paperAuthors)
    .innerJoin(authors, eq(paperAuthors.authorId, authors.id))
    .where(eq(paperAuthors.position, 0));
  const authorCounts = await db
    .select({ paperId: paperAuthors.paperId, n: count() })
    .from(paperAuthors)
    .groupBy(paperAuthors.paperId);
  // 하이라이트 수 — 논문별 1회 groupBy 집계(행마다 쿼리 금지). 0인 논문은 맵에 없다.
  const highlightCounts = await db
    .select({ paperId: highlights.paperId, n: count() })
    .from(highlights)
    .groupBy(highlights.paperId);
  const firstOf = new Map(firstAuthors.map((a) => [a.paperId, a]));
  const countOf = new Map(authorCounts.map((c) => [c.paperId, Number(c.n)]));
  const highlightOf = new Map(highlightCounts.map((c) => [c.paperId, Number(c.n)]));
  const pendingReconcile = await db.select({ id: citations.citingId }).from(citations).where(eq(citations.status, "pending"));

  // 레인은 fields 후처리라 DB에서 못 거른다 — laneOfFields로 각 행 레인 산출 후 TS 필터.
  // 검색 q도 제목·1저자명 매칭을 firstOf 맵 재사용으로 TS에서 처리(별도 조인 불필요 — 스펙 §3.7).
  const needle = q.toLowerCase();
  const laneOf = (p: (typeof rows)[number]): Lane => laneOfFields(p.fields) ?? OTHER_LANE;
  const filtered = rows.filter((p) => {
    if (lane && laneOf(p) !== lane) return false;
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

  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: "1rem" }}>
      <h1 style={{ marginBottom: 4 }}>내 서재</h1>
      {/* 내비: 지도 · 저자 · 빈틈 · 인용 대사(N) — D-2c 위키 뷰 부활 시 위키 링크 복원 */}
      <p
        style={{
          fontSize: 13,
          marginTop: 0,
          display: "flex",
          alignItems: "center",
          gap: 0,
          flexWrap: "wrap",
        }}
      >
        <Link href="/graph">지도 →</Link>
        <Link href="/authors" style={{ marginLeft: 12 }}>저자 →</Link>
        <Link href="/gaps" style={{ marginLeft: 12 }}>빈틈 →</Link>
        <Link href="/reconcile" style={{ marginLeft: 12 }}>
          인용 대사{pendingReconcile.length > 0 ? ` (${pendingReconcile.length})` : ""} →
        </Link>
        <span style={{ marginLeft: "auto", color: "var(--muted)" }}>논문 {rows.length}편</span>
      </p>
      <UploadForm />
      <ContinueReading titles={titleMap} />
      <LibraryFilters sort={sort} q={q} lane={lane} />
      {rows.length === 0 && <p style={{ color: "var(--muted)" }}>아직 논문이 없습니다. PDF를 업로드해 보세요.</p>}
      {rows.length > 0 && filtered.length === 0 && (
        <p style={{ color: "var(--muted)" }}>조건에 맞는 논문이 없습니다.</p>
      )}
      {filtered.map((p) => {
        const fa = firstOf.get(p.id);
        const nAuthors = countOf.get(p.id) ?? 0;
        const nHighlights = highlightOf.get(p.id) ?? 0;
        const rowLane = laneOf(p);
        const org = p.org ?? fa?.affiliation ?? null;
        const badge = STATUS_BADGE[p.status];
        const year = p.publicationDate?.slice(0, 7) ?? null;
        const summary = p.tldr ?? p.abstract ?? null;
        return (
          <Link key={p.id} href={`/papers/${p.id}`} style={{ textDecoration: "none", color: "inherit", display: "block" }}>
            <article
              style={{
                borderLeft: `2px solid ${laneHue(rowLane)}`,
                borderBottom: "1px solid var(--border)",
                padding: "0.55rem 0.8rem",
                marginBottom: 0,
              }}
            >
              {/* ① 제목 1줄 ellipsis + 우측 인용수 */}
              <div style={{ display: "flex", alignItems: "baseline", gap: 8, minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 15,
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
                  <span style={{ fontSize: 13, color: "var(--muted)", flex: "0 0 auto" }}>
                    {p.citationCount.toLocaleString()}
                  </span>
                )}
              </div>
              {/* ② 색점 + 레인명 + PaperMetaLine */}
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 3, minWidth: 0 }}>
                <span style={{ width: 7, height: 7, borderRadius: 999, background: laneHue(rowLane), flex: "0 0 auto" }} />
                <span style={{ fontSize: 13, color: "var(--muted)", flex: "0 0 auto" }}>{rowLane}</span>
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden" }}>
                  <PaperMetaLine
                    first={fa?.name ?? null}
                    authorCount={nAuthors}
                    year={year}
                    venue={p.venue ?? null}
                    org={org}
                  />
                </span>
              </div>
              {/* ③ 요약(tldr ?? abstract) 1줄 ellipsis + 우측 ✎N·읽기 % */}
              <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 3, minWidth: 0 }}>
                <span
                  style={{
                    fontSize: 11,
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
                  <span style={{ fontSize: 11, color: "var(--muted)", flex: "0 0 auto" }} title={`하이라이트 ${nHighlights}개`}>
                    ✎{nHighlights}
                  </span>
                )}
                <LibraryProgress paperId={p.id} />
              </div>
              {/* 상태 뱃지 — 예외 상태만 (ready 제외) */}
              {badge && (
                <div style={{ fontSize: 12, marginTop: 4 }}>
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
