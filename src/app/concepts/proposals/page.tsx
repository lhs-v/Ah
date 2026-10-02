import Link from "next/link";
import { db } from "@/db/client";
import { listProposals } from "@/curate/proposals";
import { loadRecentRunsByJob } from "@/jobs/view";
import { fmtAbs } from "@/app/format-time";
import { backLabel, backTarget } from "@/app/nav-back";
import { tFull } from "@/app/terms";
import { JOBS_REFRESH_MS, RECENT_PER_JOB } from "@/app/status/jobs/labels";
import AutoRefresh from "@/app/auto-refresh";
import { CurateProposals } from "./curate-proposals";

// 개념 제안 /concepts/proposals(2026-10 사용자 결정) — 큐레이터가 자동 확정하지 못한 개념 정리(분리·폐기 + 안전장치에 걸린
// 병합·개명)를 사람이 [적용]/[무시]한다. 논문을 한 장씩 넘기는 운영 덱(인용 확인·인박스 여정·출처 확정)과 성질이 달라 그 순환에
// 넣지 않고 전용 화면으로 둔다(구 거처 잡 관리의 #curate 절은 한 줄 요약 + 여기로 가는 링크만 남았다).
// 정적 세그먼트라 /concepts/[slug]보다 먼저 맞는다(Next App Router) — 그래서 "proposals"는 개념 slug 예약어다
// (@/notes/reserved-concept-slugs — 개념 생성처 넷이 점유된 slug로 읽는다).
// 머리: 대기 건수 + 마지막 큐레이션 회차(잡 표 curate 행 "마지막"과 같은 재료 — 종결 행만, 요약은 toRunView의 summarizeRun 한 원천).
// force-dynamic: 적용·무시 뒤 router.refresh()가 이 페이지를 다시 읽는다 — 그리고 잡 관리와 같은 주기(AutoRefresh)로도:
// [지금 큐레이션]은 요청만 하고 회차는 데몬이 돌리므로, 주기 새로고침이 없으면 끝난 회차의 제안이 손으로 새로 고칠 때까지 안 뜬다.
// loading/error는 루트(app/loading·error) 관례 그대로.
export const dynamic = "force-dynamic";

export default async function ConceptProposalsPage(props: { searchParams: Promise<{ from?: string }> }) {
  // ?from= 수신(nav-back 규약) — /status 대기열·/concepts 레일·덱 빈 상태에서 온 곳으로 1단계 복귀, 없으면 개념 목록.
  const back = backTarget((await props.searchParams).from, "/concepts");
  const proposals = await listProposals(db);
  // 미완 행은 "도는 중"이지 회차 결과가 아니다 — 잡 표와 같은 규칙으로 종결 행만(최근 RECENT_PER_JOB행 안에서).
  const last = (await loadRecentRunsByJob(db, "curate", RECENT_PER_JOB)).find((r) => r.finishedAt != null) ?? null;

  return (
    <main style={{ maxWidth: 1000, margin: "0 auto", padding: "1rem", display: "flex", flexDirection: "column", gap: 12 }}>
      <AutoRefresh everyMs={JOBS_REFRESH_MS} />
      <div>
        <Link href={back} style={{ fontSize: 12, color: "var(--link)", textDecoration: "none" }}>
          {backLabel(back)}
        </Link>
        <h1 style={{ marginBottom: 4 }}>
          {tFull("conceptProposals")}{" "}
          <span style={{ color: proposals.length > 0 ? "var(--accent-gold)" : "var(--ok)" }}>{proposals.length}</span>
        </h1>
        <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0 }}>
          큐레이터가 개념을 정리하다 자동으로 확정하지 못한 것을 사람이 판단합니다 — 분리·폐기는 늘 여기로, 병합·개명은 안전장치(사용자가
          손댄 개념·CWC 개념끼리)에 걸렸을 때만. 나머지 병합·개명은 자동으로 적용되고 개념 페이지 &quot;변경 이력&quot;에서 되돌릴 수
          있습니다. 논문을 한 장씩 넘기는 운영 덱과는 따로 봅니다. 30초마다 새로 고칩니다.
        </p>
      </div>
      <CurateProposals
        // 화면이 쓰는 칸만 내린다(ProposalCard) — after jsonb 전문은 RSC 페이로드에 싣지 않는다.
        proposals={proposals.map((p) => ({
          revisionId: p.revisionId, methodName: p.methodName, methodSlug: p.methodSlug, action: p.action, reason: p.reason, guard: p.guard,
        }))}
        lastRun={last ? { when: fmtAbs(new Date(last.startedAt)), summary: last.summary, status: last.status } : null}
      />
    </main>
  );
}
