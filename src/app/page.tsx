import { desc, eq, count } from "drizzle-orm";
import Link from "next/link";
import { db } from "@/db/client";
import { papers, paperAuthors, authors, citations } from "@/db/schema";
import { laneOfFields, OTHER_LANE } from "@/graph/lanes";
import { laneHue } from "@/graph/view3";
import UploadForm from "./upload-form";
import RetryButton from "./retry-button";

export const dynamic = "force-dynamic";

// ready는 정상 상태라 뱃지를 달지 않는다 — 예외 상태만 시각화 (정보 위계, 2026-07-13 개편)
const STATUS_BADGE: Record<string, { label: string; color: string }> = {
  processing: { label: "처리 중…", color: "#5b8cff" },
  needs_review: { label: "메타데이터 확인 필요", color: "#f2994a" },
  failed: { label: "실패", color: "#e05d5d" },
};

export default async function Home() {
  const rows = await db.select().from(papers).orderBy(desc(papers.createdAt));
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
      <p style={{ fontSize: 13, marginTop: 0 }}>
        <Link href="/wiki">위키 →</Link>
        <Link href="/graph" style={{ marginLeft: 12 }}>그래프 →</Link>
        <Link href="/reconcile" style={{ marginLeft: 12 }}>
          인용 대사{pendingReconcile.length > 0 ? ` (${pendingReconcile.length})` : ""} →
        </Link>
        <Link href="/authors" style={{ marginLeft: 12 }}>저자 →</Link>
        <Link href="/gaps" style={{ marginLeft: 12 }}>빈틈 →</Link>
        <span style={{ marginLeft: 12, color: "#8a94ad" }}>논문 {rows.length}편</span>
      </p>
      <UploadForm />
      {rows.length === 0 && <p>아직 논문이 없습니다. PDF를 업로드해 보세요.</p>}
      {rows.map((p) => {
        const fa = firstOf.get(p.id);
        const nAuthors = countOf.get(p.id) ?? 0;
        const lane = laneOfFields(p.fields) ?? OTHER_LANE;
        const org = p.org ?? fa?.affiliation ?? null;
        const badge = STATUS_BADGE[p.status];
        const meta = [p.publicationDate?.slice(0, 7), p.venue, org, p.citationCount != null ? `인용 ${p.citationCount.toLocaleString()}` : null].filter(Boolean).join(" · ");
        const authorLine = fa ? `${fa.name}${nAuthors > 1 ? ` 외 ${nAuthors - 1}명` : ""}` : "";
        return (
          <Link key={p.id} href={`/papers/${p.id}`} style={{ textDecoration: "none", color: "inherit" }}>
            <article style={{ border: "1px solid #e2e5ec", borderRadius: 8, padding: "0.65rem 0.9rem", marginBottom: 8 }}>
              <strong
                style={{
                  display: "-webkit-box",
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: "vertical",
                  overflow: "hidden",
                  lineHeight: 1.35,
                }}
              >
                {p.title ?? "(제목 인식 중)"}
              </strong>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: 13,
                  color: "#61708f",
                  marginTop: 4,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                }}
              >
                <span style={{ width: 8, height: 8, borderRadius: 999, background: laneHue(lane), flex: "0 0 auto" }} />
                <span style={{ color: "#7c87a3", flex: "0 0 auto" }}>{lane}</span>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                  {authorLine}
                  {authorLine && meta ? " · " : ""}
                  {meta}
                </span>
              </div>
              {badge && (
                <div style={{ fontSize: 12, marginTop: 6 }}>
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
