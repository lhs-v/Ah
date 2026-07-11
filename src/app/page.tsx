import { desc, eq, asc } from "drizzle-orm";
import Link from "next/link";
import { db } from "@/db/client";
import { papers, paperAuthors, authors, milestoneProposals } from "@/db/schema";
import UploadForm from "./upload-form";
import RetryButton from "./retry-button";

export const dynamic = "force-dynamic";

const STATUS_LABEL: Record<string, string> = {
  processing: "처리 중…",
  needs_review: "메타데이터 확인 필요",
  ready: "완료",
  failed: "실패",
};

export default async function Home() {
  const rows = await db.select().from(papers).orderBy(desc(papers.createdAt));
  const authorRows = await db
    .select({ paperId: paperAuthors.paperId, name: authors.name, affiliation: paperAuthors.affiliation })
    .from(paperAuthors)
    .innerJoin(authors, eq(paperAuthors.authorId, authors.id))
    .orderBy(asc(paperAuthors.position));

  const pendingProposals = await db
    .select({ id: milestoneProposals.id })
    .from(milestoneProposals)
    .where(eq(milestoneProposals.status, "pending"));

  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: "1rem" }}>
      <h1>Paper Wiki</h1>
      <p style={{ fontSize: 13 }}>
        <Link href="/wiki">위키 →</Link>
        <Link href="/graph" style={{ marginLeft: 12 }}>그래프 →</Link>
        <Link href="/timeline" style={{ marginLeft: 12 }}>타임라인 →</Link>
        <Link href="/milestones" style={{ marginLeft: 12 }}>
          이정표 제안{pendingProposals.length > 0 ? ` (${pendingProposals.length})` : ""} →
        </Link>
      </p>
      <UploadForm />
      {rows.length === 0 && <p>아직 논문이 없습니다. PDF를 업로드해 보세요.</p>}
      {rows.map((p) => {
        const pAuthors = authorRows.filter((a) => a.paperId === p.id);
        const affiliations = [...new Set(pAuthors.map((a) => a.affiliation).filter(Boolean))];
        return (
          <Link key={p.id} href={`/papers/${p.id}`} style={{ textDecoration: "none", color: "inherit" }}>
            <article style={{ border: "1px solid #ddd", borderRadius: 8, padding: "1rem", marginBottom: "0.75rem" }}>
              <strong>
                {p.isMilestone && <span style={{ color: "#f39c12" }}>★ </span>}
                {p.title ?? "(제목 인식 중)"}
              </strong>
              <div style={{ fontSize: 14, color: "#555" }}>
                {pAuthors.map((a) => a.name).join(", ")}
              </div>
              <div style={{ fontSize: 13, color: "#777" }}>
                {[p.venue, p.publicationDate, ...affiliations].filter(Boolean).join(" · ")}
              </div>
              <div style={{ fontSize: 12, marginTop: 4 }}>
                {STATUS_LABEL[p.status]}
                {p.status === "failed" && <RetryButton paperId={p.id} />}
              </div>
            </article>
          </Link>
        );
      })}
    </main>
  );
}
