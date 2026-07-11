import { eq, asc, desc, sql } from "drizzle-orm";
import { papers, milestoneProposals, evaluationRuns, activityLog } from "@/db/schema";
import type { Db } from "@/db/client";
import type { LlmProvider } from "@/llm/types";
import { collectSignals } from "./signals";
import { prefilter } from "./prefilter";
import { judgeCandidates } from "./judge";
import { fetchArxivMeta as realFetchArxivMeta, titleRoughlyMatches, type ArxivMeta } from "./arxiv-check";
import type { SignalEvidence, AddEvidence } from "./types";

export const AUTO_TRIGGER_DELTA = 5; // ready +5마다 자동 평가 (스펙 §4.3)

export type EvalDeps = {
  provider?: LlmProvider;
  fetchArxivMeta?: (arxivId: string) => Promise<ArxivMeta | null>;
};

/** 부팅 시 running 런은 크래시 잔재 — failed로 정리 (ingest의 resetStaleJobs와 같은 원리). */
export async function resetStaleEvaluationRuns(db: Db): Promise<void> {
  await db
    .update(evaluationRuns)
    .set({ status: "failed", finishedAt: new Date() })
    .where(eq(evaluationRuns.status, "running"));
}

async function readyCount(db: Db): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(papers)
    .where(eq(papers.status, "ready"));
  return row.n;
}

/** 워커 인터벌이 매 틱 호출한다. 실행했으면 true.
 * 우선순위: running 있으면 아무것도 안 함 → pending 수동 런 → auto 조건(+5). */
export async function maybeRunEvaluation(db: Db, deps: EvalDeps = {}): Promise<boolean> {
  const running = await db.select().from(evaluationRuns).where(eq(evaluationRuns.status, "running"));
  if (running.length > 0) return false;

  let [run] = await db
    .select()
    .from(evaluationRuns)
    .where(eq(evaluationRuns.status, "pending"))
    .orderBy(asc(evaluationRuns.createdAt))
    .limit(1);

  if (!run) {
    const ready = await readyCount(db);
    const [lastDone] = await db
      .select()
      .from(evaluationRuns)
      .where(eq(evaluationRuns.status, "done"))
      .orderBy(desc(evaluationRuns.finishedAt))
      .limit(1);
    const baseline = Number((lastDone?.stats as { readyCount?: number } | null)?.readyCount ?? 0);
    if (ready - baseline < AUTO_TRIGGER_DELTA) return false;
    [run] = await db.insert(evaluationRuns).values({ trigger: "auto" }).returning();
  }

  await runEvaluation(db, run.id, deps);
  return true;
}

export async function runEvaluation(db: Db, runId: string, deps: EvalDeps = {}): Promise<void> {
  await db.update(evaluationRuns).set({ status: "running" }).where(eq(evaluationRuns.id, runId));
  try {
    const signals = await collectSignals(db);
    const history = await db.select().from(milestoneProposals);
    const { promote, demote } = prefilter(signals, history);

    const decisions = await judgeCandidates(
      {
        promote,
        demote,
        corpusTitles: signals.map((s) => `${s.title} (${s.year ?? "?"})`),
        total: signals.length,
        milestoneCount: signals.filter((s) => s.isMilestone).length,
      },
      deps.provider,
    );

    const fetchMeta = deps.fetchArxivMeta ?? realFetchArxivMeta;
    let created = 0;
    for (const d of decisions) {
      if (d.action === "add") {
        const meta = await fetchMeta(d.arxivId);
        if (!meta || !titleRoughlyMatches(meta.title, d.title)) continue; // 환각 ID·제목 불일치 차단
        const dup = await db.select().from(papers).where(eq(papers.arxivId, d.arxivId));
        if (dup.length > 0) continue;
        const pendingAdd = history.some(
          (h) => h.action === "add" && h.status === "pending" && (h.evidence as AddEvidence).arxivId === d.arxivId,
        );
        if (pendingAdd) continue;
        const evidence: AddEvidence = { arxivId: d.arxivId, title: meta.title, year: meta.year };
        await db.insert(milestoneProposals).values({ action: "add", llmReason: d.reason, evidence });
        created++;
      } else {
        const s = signals.find((x) => x.id === d.paperId);
        if (!s) continue;
        const evidence: SignalEvidence = {
          degree: s.degree, reception: s.reception, nodeCount: signals.length, corpusAxis: s.corpusAxis,
        };
        await db.insert(milestoneProposals).values({ paperId: d.paperId, action: d.action, llmReason: d.reason, evidence });
        created++;
      }
    }

    await db
      .update(evaluationRuns)
      .set({
        status: "done",
        finishedAt: new Date(),
        stats: { readyCount: await readyCount(db), candidates: promote.length + demote.length, proposals: created },
      })
      .where(eq(evaluationRuns.id, runId));
    if (created > 0) {
      await db.insert(activityLog).values({ action: "milestone_propose", detail: `이정표 제안 ${created}건 생성` });
    }
  } catch (e) {
    // 평가는 파이프라인 밖 — 실패해도 ingest에 영향 없다 (스펙 §7). 다음 트리거에서 자연 재시도.
    await db
      .update(evaluationRuns)
      .set({ status: "failed", finishedAt: new Date(), stats: { error: e instanceof Error ? e.message : String(e) } })
      .where(eq(evaluationRuns.id, runId));
  }
}
