import Link from "next/link";
import { db } from "@/db/client";
import { loadJobsState, loadRecentRunsByJob } from "@/jobs/view";
import { loadLlmPolicy } from "@/jobs/policy";
import { listProposals } from "@/curate/proposals";
import { CLAUDE_MODELS, CLAUDE_EFFORTS, CODEX_MODELS, CODEX_EFFORTS } from "@/notes/llm-provider";
import { fmtAbs } from "@/app/format-time";
import { backLabel } from "@/app/nav-back";
import { JOB_IDS, type JobId } from "@/jobs/ids";
import type { RunView } from "@/jobs/view";
import StatusStrip from "./status-strip";
import LlmPolicyCard from "./llm-policy-card";
import JobsTable from "./jobs-table";
import HistoryTable from "./history-table";
import AutoRefresh from "./auto-refresh";
import { CurateProposals } from "./curate-proposals";
import { RECENT_PER_JOB, llmPatchOf, type LlmOptions } from "./labels";

// 잡 관리(실행 구조 리뉴얼 §6) — 데몬이 돌리는 잡 14개(LLM 8 + 수확 6)를 한 페이지에서 본다·켠다·당긴다.
// 구 /status가 한 화면에 겹쳐 두던 정책 카드·수동 실행 버튼·큐레이터 제안이 여기로 모였다(/status는
// "잘 돌고 있나"만). 데이터는 서버 로더를 **직접** 부른다(GET /api/jobs/state와 같은 로더 — HTTP를 한 번 더
// 타지 않는다). 30초마다 auto-refresh가 이 서버 컴포넌트를 다시 읽는다.
export const dynamic = "force-dynamic";

// 모델·effort 선택지 — 허용 어휘 표 한 벌(@/notes/llm-provider, T2가 신설·재수출 — 저장 검증
// validateLlmPolicyPatch와 같은 표). 서버에서 읽어 props로 내린다(클라가 그 모듈을 import하면 drizzle이
// 번들에 실린다 — labels.ts LlmOptions 도크).
const LLM_OPTIONS: LlmOptions = {
  claude: { models: CLAUDE_MODELS, efforts: CLAUDE_EFFORTS },
  codex: { models: CODEX_MODELS, efforts: CODEX_EFFORTS },
};

export default async function JobsPage() {
  const nowDate = new Date();
  const now = nowDate.getTime();
  // 잡별 최근 5는 T8 view.ts의 loadRecentRunsByJob(db, jobId, limit) 한 벌을 잡마다 불러 조립한다
  // (R23 — 자체 변환·자체 맵 로더를 두지 않는다. run-lines.ts는 없다).
  const [state, llm, proposals, recentLists] = await Promise.all([
    loadJobsState(db, nowDate),
    loadLlmPolicy(db),
    listProposals(db),
    Promise.all(JOB_IDS.map((id) => loadRecentRunsByJob(db, id, RECENT_PER_JOB))),
  ]);
  const recentByJob = Object.fromEntries(JOB_IDS.map((id, i) => [id, recentLists[i]])) as Record<JobId, RunView[]>;
  const curate = state.jobs.find((j) => j.id === "curate");
  const heading: React.CSSProperties = { fontSize: 15, fontWeight: 600, marginBottom: 8 };

  return (
    <main style={{ maxWidth: 1000, margin: "0 auto", padding: "1rem", display: "flex", flexDirection: "column", gap: 20 }}>
      <AutoRefresh />
      <div>
        <Link href="/status" style={{ fontSize: 12, color: "var(--link)", textDecoration: "none" }}>
          {backLabel("/status")}
        </Link>
        <h1 style={{ marginBottom: 4 }}>잡 관리</h1>
        <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0 }}>
          데몬 하나가 켜진 잡을 번갈아 한 단위씩 돌립니다(가장 오래 기다린 잡 먼저). 배치 잡은 시간당 상한과 실행
          창을, 주기 잡은 주기를 지키고, [지금 실행]은 그 조건을 무시하고 1단위(주기 잡은 1회차)를 곧바로 돌립니다.
          한도에 걸리면 그 공급자만 멈추고 나머지(판정·수확)는 계속 돕니다. 30초마다 새로 고칩니다.
        </p>
      </div>

      <section>
        <StatusStrip daemon={state.daemon} providers={state.providers} today={state.today} now={now} />
      </section>

      <section>
        <h2 style={heading}>LLM 정책(전역)</h2>
        <LlmPolicyCard initial={llmPatchOf(llm)} options={LLM_OPTIONS} />
      </section>

      <section>
        <h2 style={heading}>잡</h2>
        <JobsTable jobs={state.jobs} recentByJob={recentByJob} options={LLM_OPTIONS} now={now} />
      </section>

      {/* 큐레이터 제안(개념 층 §3.2·§5) — 사람이 비워야 하는 덱이라 잡 표 바로 아래(curate 잡의 결과물). */}
      <section>
        <h2 style={heading}>
          큐레이터 제안{" "}
          <span style={{ color: proposals.length > 0 ? "var(--accent-gold)" : "var(--ok)" }}>{proposals.length}</span>
        </h2>
        <CurateProposals
          // 화면이 쓰는 칸만 내린다(ProposalCard) — after jsonb 전문은 RSC 페이로드에 싣지 않는다.
          proposals={proposals.map((p) => ({
            revisionId: p.revisionId, methodName: p.methodName, action: p.action, reason: p.reason, guard: p.guard,
          }))}
          lastRun={curate?.last ? { when: fmtAbs(new Date(curate.last.at)), summary: curate.last.summary } : null}
        />
      </section>

      <section>
        <h2 style={heading}>실행 이력</h2>
        <HistoryTable runs={state.recent} now={now} />
      </section>
    </main>
  );
}
