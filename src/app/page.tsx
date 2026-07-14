import { desc, eq, count, sql } from "drizzle-orm";
import Link from "next/link";
import { db } from "@/db/client";
import { papers, paperAuthors, authors, citations } from "@/db/schema";
import { laneOfFields, OTHER_LANE } from "@/graph/lanes";
import { laneHue } from "@/graph/view3";
import UploadForm from "./upload-form";
import RetryButton from "./retry-button";
import { PaperMetaLine } from "./ui";
import SortSelect, { type SortKey } from "./sort-select";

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
  searchParams: Promise<{ sort?: string }>;
}) {
  const { sort: sortRaw } = await searchParams;
  const VALID: SortKey[] = ["added", "citations", "year"];
  const sort: SortKey = VALID.includes(sortRaw as SortKey) ? (sortRaw as SortKey) : "added";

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
  const firstOf = new Map(firstAuthors.map((a) => [a.paperId, a]));
  const countOf = new Map(authorCounts.map((c) => [c.paperId, Number(c.n)]));
  const pendingReconcile = await db.select({ id: citations.citingId }).from(citations).where(eq(citations.status, "pending"));

  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: "1rem" }}>
      <h1 style={{ marginBottom: 4 }}>Paper Wiki</h1>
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
        <span style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ color: "var(--muted)" }}>논문 {rows.length}편</span>
          <SortSelect current={sort} />
        </span>
      </p>
      <UploadForm />
      {rows.length === 0 && <p style={{ color: "var(--muted)" }}>아직 논문이 없습니다. PDF를 업로드해 보세요.</p>}
      {rows.map((p) => {
        const fa = firstOf.get(p.id);
        const nAuthors = countOf.get(p.id) ?? 0;
        const lane = laneOfFields(p.fields) ?? OTHER_LANE;
        const org = p.org ?? fa?.affiliation ?? null;
        const badge = STATUS_BADGE[p.status];
        const year = p.publicationDate?.slice(0, 7) ?? null;
        return (
          <Link key={p.id} href={`/papers/${p.id}`} style={{ textDecoration: "none", color: "inherit", display: "block" }}>
            <article
              style={{
                borderLeft: `2px solid ${laneHue(lane)}`,
                borderBottom: "1px solid var(--border)",
                padding: "0.55rem 0.8rem",
                marginBottom: 0,
              }}
            >
              {/* 제목 1줄 ellipsis — 행 높이 고정 목적 (2줄 클램프 제거) */}
              <div
                style={{
                  fontSize: 15,
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  lineHeight: 1.35,
                }}
              >
                {p.title ?? "(제목 인식 중)"}
              </div>
              {/* 메타 줄: 색점+레인명 | PaperMetaLine | 인용수 우측 */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  marginTop: 3,
                  minWidth: 0,
                }}
              >
                {/* 색점 + 레인명 — 메타 줄 맨 앞 (기존 관례 유지) */}
                <span style={{ width: 7, height: 7, borderRadius: 999, background: laneHue(lane), flex: "0 0 auto" }} />
                <span style={{ fontSize: 13, color: "var(--muted)", flex: "0 0 auto" }}>{lane}</span>
                {/* PaperMetaLine은 flex 1로 남은 공간 채우고 overflow ellipsis */}
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden" }}>
                  <PaperMetaLine
                    first={fa?.name ?? null}
                    authorCount={nAuthors}
                    year={year}
                    venue={p.venue ?? null}
                    org={org}
                  />
                </span>
                {/* 인용수 우측 정렬 — null이면 미표시 */}
                {p.citationCount != null && (
                  <span style={{ fontSize: 13, color: "var(--muted)", flex: "0 0 auto", marginLeft: 8 }}>
                    {p.citationCount.toLocaleString()}
                  </span>
                )}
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
