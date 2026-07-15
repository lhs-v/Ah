import Link from "next/link";
import { desc } from "drizzle-orm";
import { db } from "@/db/client";
import { milestoneProposals, evaluationRuns, papers } from "@/db/schema";
import { Controls, DecideButtons } from "./controls";

export const dynamic = "force-dynamic";

const ACTION_LABEL: Record<string, string> = { promote: "승격", demote: "강등", add: "신규 수집" };
const RUN_LABEL: Record<string, string> = { pending: "대기 중", running: "평가 중…", done: "완료", failed: "실패" };

export default async function MilestonesPage() {
  const proposals = await db.select().from(milestoneProposals).orderBy(desc(milestoneProposals.createdAt));
  const pending = proposals.filter((p) => p.status === "pending");
  const decided = proposals.filter((p) => p.status !== "pending").slice(0, 20);
  const [lastRun] = await db.select().from(evaluationRuns).orderBy(desc(evaluationRuns.createdAt)).limit(1);
  const paperRows = await db.select({ id: papers.id, title: papers.title }).from(papers);
  const titleOf = (id: string | null) => paperRows.find((r) => r.id === id)?.title ?? null;

  const evidenceSummary = (p: (typeof proposals)[number]) => {
    const ev = p.evidence as Record<string, unknown>;
    if (p.action === "add") return `arXiv ${ev.arxivId} · ${ev.year}`;
    return `연결 ${ev.degree ?? 0} · 반향 ${ev.reception ?? 0} (전체 ${ev.nodeCount ?? "?"}편 시점)`;
  };

  return (
    <main style={{ maxWidth: 760, margin: "0 auto", padding: "1rem" }}>
      <Link href="/library" style={{ fontSize: 13 }}>← 라이브러리</Link>
      <h1>이정표 제안</h1>
      <Controls
        runActive={lastRun?.status === "pending" || lastRun?.status === "running"}
        lastRunLabel={
          lastRun
            ? `마지막 평가: ${RUN_LABEL[lastRun.status]} (${(lastRun.finishedAt ?? lastRun.createdAt).toISOString().slice(0, 16).replace("T", " ")})`
            : "아직 평가 이력이 없습니다"
        }
      />
      <h2 style={{ fontSize: 17 }}>대기 중 ({pending.length})</h2>
      {pending.length === 0 && <p style={{ color: "#777" }}>대기 중인 제안이 없습니다.</p>}
      {pending.map((p) => (
        <article key={p.id} style={{ border: "1px solid #ddd", borderRadius: 8, padding: "0.75rem", marginBottom: "0.5rem" }}>
          <strong>[{ACTION_LABEL[p.action]}]</strong>{" "}
          {p.paperId ? (
            <Link href={`/papers/${p.paperId}`}>{titleOf(p.paperId) ?? p.paperId}</Link>
          ) : (
            <span>{String((p.evidence as Record<string, unknown>).title ?? "")}</span>
          )}
          <div style={{ fontSize: 13, color: "#555", margin: "4px 0" }}>{p.llmReason}</div>
          <div style={{ fontSize: 12, color: "#999" }}>{evidenceSummary(p)}</div>
          <DecideButtons proposalId={p.id} />
        </article>
      ))}
      <h2 style={{ fontSize: 17, marginTop: "1.5rem" }}>처리 이력 (최근 20)</h2>
      {decided.length === 0 && <p style={{ color: "#777" }}>아직 처리한 제안이 없습니다.</p>}
      {decided.map((p) => (
        <div key={p.id} style={{ fontSize: 13, color: "#666", padding: "4px 0", borderBottom: "1px solid #eee" }}>
          {p.status === "approved" ? "✅" : "❌"} [{ACTION_LABEL[p.action]}] {titleOf(p.paperId) ?? String((p.evidence as Record<string, unknown>).title ?? "")} — {p.llmReason}
        </div>
      ))}
    </main>
  );
}
