/**
 * curate 잡 러너(실행 구조 리뉴얼) — 큐레이터 한 회차 = runRound(묶음별 호출 ≤3은 runCurate 소관).
 *
 * 무엇을 옮겼나: 구 drainCurate 몸통 — runCurate 배선(embed·callLlm·shouldStop)·완료 줄·한도 시 0칸 요약
 * (called=true: 부르다 막힌 것이지 안 부른 게 아니다 — CurateRunSummary.calls 도크).
 * 무엇을 버렸나: curateDueNow(주기·연속 실패 백오프 → 스케줄러) · "0건이어도 이력" 규율(주기 잡은 데몬이
 * 회차마다 기록한다) · recordRun·정책 일시정지(데몬).
 * hasWork가 1인 이유: 후보 수집은 임베딩 최신화(Ollama)를 동반해 판정마다 부를 수 없고, 주기(intervalDays)가
 * 이미 "언제 또 돌까"를 답한다 — 후보 0이면 회차가 호출 0으로 곧 끝난다(§3.1 일감이 호출 수를 정한다).
 */
import { runCurate, type CurateRunSummary } from "@/curate/run";
import { asLimitError } from "@/notes/llm-limit";
import { formatRunError } from "@/ops/job-runs";
import { trackLlm, limitReason } from "./common";
import type { JobRunners } from "./types";

/** 요약 → 카운터(Record<string, number>) — called는 **숫자 0/1**(counters는 전부 숫자 — 이력 요약이 boolean을
 *  기대하지 않는다). 키는 CurateRunSummary 그대로(이력 요약 어휘). */
export function curateCounters(s: CurateRunSummary): Record<string, number> {
  return {
    candidates: s.candidates, called: s.called ? 1 : 0, calls: s.calls, unreadable: s.unreadable,
    merged: s.merged, renamed: s.renamed, proposed: s.proposed, skipped: s.skipped,
  };
}

/** 한도로 막힌 회차의 칸 — 후보 수·몇 번째 묶음인지는 예외에 실려 오지 않는다(구 drainCurate와 같은 규율). */
const BLOCKED_SUMMARY: CurateRunSummary = {
  candidates: 0, called: true, calls: 0, unreadable: 0, merged: 0, renamed: 0, proposed: 0, skipped: 0,
};

export const curateRunners: JobRunners = {
  hasWork: async () => 1,

  async runRound(ctx) {
    const llm = trackLlm(ctx);
    ctx.log("큐레이션 — 후보 수집 → 묶음별 호출(≤3) → 적용");
    try {
      const s = await runCurate(ctx.db, {
        embed: ctx.embed,
        callLlm: (prompt) => llm.text(prompt),
        shouldStop: ctx.shouldStop,
      });
      ctx.log(s.called
        ? `큐레이션 완료 — 후보 ${s.candidates}·호출 ${s.calls}·병합 ${s.merged}·개명 ${s.renamed}`
          + `·제안 ${s.proposed}·건너뜀 ${s.skipped}`
        : "큐레이션 — 후보 0건(호출 없음)");
      return { status: "ok", unitCount: s.calls, counters: { ...curateCounters(s), ...llm.counters() }, ...llm.stamp() };
    } catch (e) {
      const limit = asLimitError(e);
      if (limit) {
        return {
          status: "blocked", unitCount: 0,
          counters: { ...curateCounters(BLOCKED_SUMMARY), ...llm.counters() },
          provider: limit.provider, resetAt: limit.resetAt, error: limitReason(limit),
        };
      }
      const error = formatRunError(e);
      ctx.log(`실패 큐레이션: ${error}`);
      return { status: "failed", unitCount: 0, counters: llm.counters(), ...llm.stamp(), error };
    }
  },
};
