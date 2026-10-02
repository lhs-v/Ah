"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import type { ProposalRow } from "@/curate/proposals";
import type { JobRunStatus } from "@/jobs/ids";
import { doneStatusView } from "@/app/status/jobs/labels";
import { SEG_ON_BG } from "@/app/graph/panel-style";
import { apiCall, serverError } from "@/app/api-call";

/**
 * /concepts/proposals "개념 제안"(개념 층 §3.2·§5 · 실행 구조 리뉴얼 §6-4에서 /status → /status/jobs, 2026-10 사용자 결정으로
 * 전용 화면 — 논문을 한 장씩 넘기는 운영 덱 순환과 성질이 달라 따로 본다) — 병합·개명은
 * 보통 **자동**이라 여기 안 뜬다(원장으로 되돌릴 수 있다). 분리·폐기는 손실이 커서 항상 사람이 누른다(K3).
 * 다만 병합·개명도 안전장치(`userTouched`·CWC끼리)에 걸리면 자동 적용 대신 여기로 **강등**된다(R1) — 그 행은
 * `guard`가 채워져 있고, 카드는 "왜 자동이 아니었나"를 그 값으로 말한다(R15 — evidence.guard가 사람이
 * 읽는 자리까지 닿는 마지막 구간). 행의 [적용]/[무시]는 T6 API 한 곳
 * (POST /api/concepts/proposals/[revisionId])으로 가고, 이 파일은 표시·버튼만 안다.
 *
 * [지금 큐레이션]은 잡 표의 curate 행 [지금 실행]과 같은 라우트(POST /api/jobs/curate/run — T8 requestJobRun
 * 경유, 수동 실행의 유일한 입구 R20)를 부른다(웹은 LLM을 안 부른다 — §7.8). 그래서 문구가 "완료"가 아니라 "요청했습니다"다.
 * 202 본문의 providerPaused가 있으면(그 공급자가 정지 상태) 안내에 경고를 덧붙인다(R42).
 * 제안 목록 바로 옆에 두는 이유: 제안을 비운 사람이 "다시 돌려 보자"를 같은 자리에서 누른다.
 */

const ACTION_LABEL: Record<ProposalCard["action"], string> = {
  merge: "병합", rename: "개명", split: "분리", discard: "폐기",
};

/** guard(R15) — 강등 사유의 사람이 읽는 말. split·discard 행은 guard가 null이라 이 맵을 안 거친다. */
const GUARD_LABEL: Record<NonNullable<ProposalCard["guard"]>, string> = {
  user_touched: "사용자가 손댄 개념이라 제안으로",
  cwc_pair: "CWC 개념끼리라 제안으로",
};

/** 이 카드가 실제로 쓰는 칸만(서버 → 클라 경계). `after`(jsonb 전문)·`methodId`·`createdAt`은
 *  화면이 안 쓰는데 넘기면 그대로 HTML에 직렬화돼 나간다 — 분리 제안의 `after`는 개념 여러 벌의
 *  본문이 될 수 있다. 좁히는 자리는 page.tsx(서버)이고 여기는 그 모양을 계약으로 적는다. */
export type ProposalCard = Pick<ProposalRow, "revisionId" | "methodName" | "methodSlug" | "action" | "reason" | "guard">;

export function CurateProposals(props: {
  proposals: ProposalCard[];
  /** 마지막 회차(잡 표 curate 행의 "마지막"과 같은 값) — 서버에서 미리 포맷해 내린다(요약 문법은 @/jobs/summary summarizeRun 한 원천). */
  lastRun: { when: string; summary: string; status: JobRunStatus } | null;
}) {
  const { proposals, lastRun } = props;
  // "마지막"은 종결 회차다(잡 표 curate 행과 같은 값) — 실패·막힘을 성공처럼 요약만 적지 않도록 상태 라벨·색을 붙인다.
  const lastStatus = lastRun ? doneStatusView(lastRun.status) : null;
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const btn = (active: boolean): React.CSSProperties => ({
    fontSize: 12,
    padding: "0.3rem 0.7rem",
    minHeight: 32,
    borderRadius: 6,
    border: "1px solid var(--border)",
    background: active ? SEG_ON_BG : "var(--surface)",
    color: active ? "var(--accent-teal)" : "var(--text)",
    cursor: busy ? "default" : "pointer",
    opacity: busy && !active ? 0.5 : 1,
  });

  async function decide(revisionId: string, verb: "apply" | "dismiss") {
    if (busy) return;
    setBusy(revisionId);
    setMsg(verb === "apply" ? "적용 중…" : "무시 중…");
    try {
      const r = await apiCall(`/api/concepts/proposals/${revisionId}`, "POST", verb === "apply" ? { apply: true } : { dismiss: true });
      if (!r.ok && r.status === 0) {
        setMsg(`오류: ${r.error}`);
        return;
      }
      setMsg(r.ok
        ? verb === "apply" ? "적용했습니다." : "무시했습니다."
        : `실패: ${String(serverError(r) ?? r.status).slice(0, 120)}`);
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  async function curateNow() {
    if (busy) return;
    setBusy("curate-now");
    setMsg("데몬에 요청 중…");
    try {
      const r = await apiCall<{ providerPaused?: string }>("/api/jobs/curate/run", "POST");
      if (!r.ok && r.status === 0) {
        setMsg(`오류: ${r.error}`);
        return;
      }
      // 실패면 본문의 error를 그대로 보여 준다 — 상태 코드만 쓰면 "왜 못 보냈나"가 그 자리에서 사라진다.
      // 202 = 받았다(끝났다가 아니다). 요청은 job_policy.manual_requested_at에 남으므로 데몬이 꺼져 있어도
      // 다음 기동 때 돈다(스펙 §4 — NOTIFY 유실 대비). 구 큐레이션 신호 라우트의 "플래그 없음" 단서는 더는 참이 아니다.
      // providerPaused(R42)가 있으면 그 공급자가 정지 상태임을 안내에 덧붙인다.
      const paused = r.ok ? r.data.providerPaused : undefined;
      setMsg(r.status === 202
        ? `데몬에 큐레이션을 요청했습니다 — 끝나면 이 목록이 채워집니다(데몬이 꺼져 있으면 다음 기동 때 돕니다).${paused ? ` ${paused} 공급자가 정지 상태라 재개 후에 처리됩니다.` : ""}`
        : `요청 실패: ${String((r.ok ? null : serverError(r)) ?? r.status).slice(0, 120)}`);
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <button type="button" onClick={curateNow} disabled={busy != null} style={{ ...btn(busy === "curate-now"), fontWeight: 600 }}>
          지금 큐레이션
        </button>
        {lastRun && lastStatus ? (
          <span style={{ fontSize: 11, color: "var(--muted)" }}>
            마지막 {lastRun.when} · <span style={{ color: lastStatus.color }}>{lastStatus.label}</span> · {lastRun.summary}
          </span>
        ) : (
          <span style={{ fontSize: 11, color: "var(--muted)" }}>아직 큐레이션 회차가 없습니다</span>
        )}
      </div>
      {proposals.length === 0 ? (
        // 빈 상태(막다른 화면 금지 — nav-back 관례): 무엇이 여기 올라오는지 + 개념 목록으로 돌아가는 길.
        <p style={{ fontSize: 13, color: "var(--muted)", margin: 0, lineHeight: 1.6 }}>
          판단을 기다리는 제안이 없습니다. 큐레이터가 개념을 정리하다 자동으로 확정하지 못한 것 — 분리·폐기, 그리고 사용자가 손댄
          개념이나 CWC 개념끼리라 안전장치에 걸린 병합·개명 — 이 여기 올라옵니다. 나머지 병합·개명은 자동으로 적용되고 개념 페이지
          &quot;변경 이력&quot;에서 되돌릴 수 있습니다.{" "}
          <Link href="/concepts" style={{ color: "var(--link)" }}>개념 목록으로 →</Link>
        </p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {proposals.map((p) => (
            <div key={p.revisionId} style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, padding: "0.6rem 0.8rem", display: "flex", alignItems: "baseline", gap: 8, minWidth: 0 }}>
              {/* 개념명 → 개념 페이지(audit A97 — 판단 전에 그 개념을 볼 길이 없었다). from은 이 화면으로 복귀. */}
              <Link href={withFrom(`/concepts/${encodeURIComponent(p.methodSlug)}`, "/concepts/proposals")} style={{ flex: "0 0 auto", fontSize: 13, color: "var(--link)", textDecoration: "none" }}>{p.methodName}</Link>
              <span style={{ flex: "0 0 auto", fontSize: 12, color: "var(--accent-gold)" }}>{ACTION_LABEL[p.action]}</span>
              <span style={{ flex: "1 1 auto", minWidth: 0, fontSize: 12, color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={p.reason ?? ""}>
                {p.reason ?? ""}
              </span>
              {p.guard && (
                // R15 — 병합·개명이 자동을 못 탄 이유(evidence.guard)를 말로. split·discard는 guard가
                // null이라 이 자리가 안 뜬다(애초에 자동 후보가 아니었으니 "왜 강등됐나"를 말할 게 없다).
                <span style={{ flex: "0 0 auto", fontSize: 11, color: "var(--muted)", fontStyle: "italic" }}>
                  {GUARD_LABEL[p.guard]}
                </span>
              )}
              <span style={{ flex: "0 0 auto", display: "flex", gap: 6 }}>
                <button type="button" onClick={() => decide(p.revisionId, "apply")} disabled={busy != null} style={btn(busy === p.revisionId)}>적용</button>
                <button type="button" onClick={() => decide(p.revisionId, "dismiss")} disabled={busy != null} style={btn(false)}>무시</button>
              </span>
            </div>
          ))}
        </div>
      )}
      {msg && <div role="status" style={{ fontSize: 12, color: busy ? "var(--accent-gold)" : "var(--muted)" }}>{msg}</div>}
    </div>
  );
}
