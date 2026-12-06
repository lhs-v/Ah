import Link from "next/link";
import { db } from "@/db/client";
import { loadJobsState, loadRecentRunsByJob } from "@/jobs/view";
import { loadLlmPolicy } from "@/jobs/policy";
import { listProposals } from "@/curate/proposals";
import { backLabel, withFrom } from "@/app/nav-back";
import { tFull, tKo } from "@/app/terms";
import { JOB_IDS, type JobId } from "@/jobs/ids";
import { inboxHref } from "@/inbox/streams";
import { TONE_COLOR } from "@/jobs/status-vocab";
import type { RunView } from "@/jobs/view";
import StatusStrip from "./status-strip";
import LlmPolicyCard from "./llm-policy-card";
import JobsTable from "./jobs-table";
import HistoryTable from "./history-table";
import AutoRefresh from "@/app/auto-refresh";
import { JOBS_REFRESH_MS, RECENT_PER_JOB, headerLine, llmPatchOf } from "./labels";
import { CONTENT_MAX_W, FS, GAP, PAGE_PAD } from "@/app/home/home-scale";

// 잡 관리(실행 구조 리뉴얼 §6) — 데몬이 돌리는 잡 전부(`JOB_IDS` — LLM 그룹 + 수확 그룹 · spotlight 포함 · judge 은퇴)를 한 페이지에서 본다·켠다·당긴다.
// 구 /status가 한 화면에 겹쳐 두던 정책 카드·수동 실행 버튼이 여기로 모였다(/status는 "잘 돌고 있나"만).
// 큐레이터 제안 카드는 인박스 개념 제안 흐름(2026-10-04 — 구 전용 화면 /concepts/proposals는 10-05에 지웠다)에 있다 — 여기는 건수 한 줄과 링크만.
// 호출 종류(설계 §7.2)는 종류가 둘 이상인 잡의 펼침 안 표, 모델 근거(§7.3)는 칩 — 2026-12-06 사용자가 시안에서 골랐다(검색 칸 없음).
// 데이터는 서버 로더를 **직접** 부른다(GET /api/jobs/state와 같은 로더 — HTTP를 한 번 더 타지 않는다). 30초마다 auto-refresh가 이 서버 컴포넌트를 다시 읽는다.
export const dynamic = "force-dynamic";

export default async function JobsPage() {
  const nowDate = new Date();
  const now = nowDate.getTime();
  // 순서대로 — loadJobsState가 llm_policy 행을 없으면 만든다(loadLlmPolicy와 동시에 돌면 pk가 부딪힌다), 그리고
  // 30초마다 도는 화면이 웹 풀(max 8)을 한꺼번에 먹지 않게 한다(loadJobsState가 잡 행을 직렬로 읽는 것과 같은 판단).
  const state = await loadJobsState(db, nowDate);
  const llm = await loadLlmPolicy(db);
  const proposals = await listProposals(db);
  // 잡별 최근 5는 T8 view.ts의 loadRecentRunsByJob(db, jobId, limit) 한 벌을 잡마다 불러 조립한다
  // (R23 — 자체 변환·자체 맵 로더를 두지 않는다. run-lines.ts는 없다). 직렬 for…of(수정 라운드 1 — 위와 같은 풀 규율).
  const recentByJob = {} as Record<JobId, RunView[]>;
  for (const id of JOB_IDS) recentByJob[id] = await loadRecentRunsByJob(db, id, RECENT_PER_JOB);
  const heading: React.CSSProperties = { fontSize: FS[1], fontWeight: 600, marginBottom: 8 };

  return (
    // 견주기(표) 화면 — 폭·여백·블록 간격은 home-scale 한 벌(홈 비율 설계 §2 "견주기(표)" 행; 옛 1000·"1rem"·20).
    <main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD, display: "flex", flexDirection: "column", gap: GAP.block }}>
      <AutoRefresh everyMs={JOBS_REFRESH_MS} />
      <div>
        <Link href="/status" style={{ fontSize: FS[0], color: "var(--link)", textDecoration: "none" }}>
          {backLabel("/status")}
        </Link>
        <h1 style={{ marginBottom: 4 }}>{tFull("jobs")}</h1>
        <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 0 }}>
          데몬 하나가 켜진 잡을 번갈아 한 단위씩 돌립니다(가장 오래 기다린 잡 먼저). 배치 잡은 시간당 상한과 실행
          창을, 주기 잡은 주기를 지키고, [지금 실행]은 그 조건을 무시하고 1단위(주기 잡은 1회차)를 곧바로 돌립니다.
          한도에 걸리면 그 공급자만 멈추고 나머지(다른 공급자의 잡·수확)는 계속 돕니다. 30초마다 새로 고칩니다.
        </p>
        {/* 모델 점검 머리 한 줄(설계 §7.3 3): 다시 볼 종류 수 · 추천을 비교한 날 · 모델 목록 받은 날. */}
        <p data-part="model-line" style={{ fontSize: FS[0], marginTop: 0, color: state.alertsKinds > 0 ? TONE_COLOR.warn : "var(--muted)" }}>
          {headerLine({ alertsKinds: state.alertsKinds, comparedAt: state.comparedAt, listRead: state.modelListRead, fetchedAt: state.modelListFetchedAt })}
        </p>
      </div>

      <section>
        <StatusStrip daemon={state.daemon} providers={state.providers} today={state.today} jobs={state.jobs} now={now} />
      </section>

      <section>
        <h2 style={heading}>LLM 정책(전역)</h2>
        <LlmPolicyCard initial={llmPatchOf(llm)} defaults={state.defaults} />
      </section>

      <section>
        <h2 style={heading}>잡</h2>
        <JobsTable jobs={state.jobs} recentByJob={recentByJob} now={now} since={state.kindsSince} />
      </section>

      {/* 큐레이터 제안(개념 층 §3.2·§5) — curate 잡의 결과물이라 잡 표 바로 아래에 건수 한 줄. 카드는 인박스 개념 제안 흐름
          (2026-10-04 — 구 /concepts/proposals는 10-05에 지웠다). id="curate": 옛 딥링크(#curate — audit A97)가 죽지 않게 앵커를 남긴다. */}
      <section id="curate" style={{ fontSize: FS[0], color: "var(--muted)" }}>
        큐레이터 제안{" "}
        <span style={{ color: proposals.length > 0 ? "var(--accent-gold)" : "var(--ok)", fontWeight: 600 }}>{proposals.length}건</span>
        {" "}
        <Link href={withFrom(inboxHref("concept"), "/status/jobs")} style={{ color: "var(--link)", textDecoration: "none" }}>
          → {tKo("conceptProposals")}
        </Link>
      </section>

      <section>
        <h2 style={heading}>실행 이력</h2>
        <HistoryTable runs={state.recent} now={now} />
      </section>

    </main>
  );
}
