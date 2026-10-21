/**
 * spotlight 잡 러너(홈 스포트라이트 스펙 §2 "잡 spotlight") — runSpotlight 한 회차 = runRound. LLM·외부 호출 0.
 *
 * 왜 batch 모드의 회차 잡인가: 도는 때는 주기가 아니라 일감이 정한다 — hasWork(원천 새 행 ∨ 성공 없음 ∨ 24시간)가 참이면
 * 다음 판정(≤30초)에 돈다(periodicDue는 일 단위라 그 반응을 못 한다). 한 번 돌면 전 종류를 다시 계산하는 것이 회차의 뜻이라
 * runRound다(디스패치는 mode가 아니라 러너 형상이 가른다 — runners/types.ts). unitCount 1 = 링(perHour)에 회차 하나.
 *
 * 실패 규율(curate 임베딩 격리 · 수확 러너의 "결정적 실패는 counters로만"과 같은 결): 수집기 일부 실패는 **ok**로 닫는다 —
 * 그 수집기의 종류는 회차가 이미 건너뛰고 만료에서도 뺐다. 건수는 counters.failedCollectors, 마지막 실패 수집기의 이름·사유는
 * lastError(이력 "마지막 실패:"), 건마다 로그 한 줄. partial로 닫으면 ok가 아니라 1단계 백오프만 받은 채 같은 고장을 다시
 * 두드린다. 수집기가 **전부** 실패하면 failed(회차 잡이라 jobBackoffUntil이 걸린다). runRound는 던지지 않는다.
 *
 * 말단 곁일(2026-10-21 추천 스펙 §5): 성공 회차 끝에 관심 모델(src/recommend/profile.ts)을 다시 계산해 캐시에 쓴다 — 실패는 로그 한 줄뿐,
 * 회차 결과(status·counters)를 바꾸지 않는다.
 */
import { COLLECTORS } from "@/spotlight/collectors";
import { runSpotlight, spotlightHasWork, type SpotlightRunSummary } from "@/spotlight/run";
import { formatRunError } from "@/ops/job-runs";
import { refreshInterestProfile } from "@/recommend/profile";
import type { JobRunners } from "./types";

/** 요약 → 카운터(전부 숫자 — runners/types.ts 계약). 키는 SpotlightRunSummary 그대로(이력 요약 표 summary.ts가 그 keyof에 묶인다). */
export function spotlightCounters(s: SpotlightRunSummary): Record<string, number> {
  return {
    collected: s.collected, kept: s.kept, inserted: s.inserted, updated: s.updated, expired: s.expired,
    failedCollectors: s.failedCollectors.length,
  };
}

export const spotlightRunners: JobRunners = {
  hasWork: async ({ db }) => ((await spotlightHasWork(db, new Date())) ? 1 : 0),

  async runRound(ctx) {
    const failures: { name: string; reason: string }[] = [];
    try {
      const s = await runSpotlight(ctx.db, {
        now: new Date(),
        onCollectorFailure: (name, e) => {
          const reason = formatRunError(e);
          failures.push({ name, reason });
          ctx.log(`스포트라이트 수집기 ${name}: ${reason}`); // 던진 실패(건너뜀)와 선언 밖 종류 버림(run.ts) 둘 다 이 길로 온다
        },
        log: ctx.log, // 오래된 만료 행 정리(counters 밖)
      });
      const counters = spotlightCounters(s);
      const failed = s.failedCollectors.length;
      // 건수는 counters가 싣는다 — 여기는 이름·사유만(요약 80자 절단 안에 들게). 콜백이 안 불린 실패(이름만 남은 요약)도 이름은 남긴다.
      const lastFailure = failures[failures.length - 1]
        ?? (failed > 0 ? { name: s.failedCollectors[failed - 1], reason: "사유 없음" } : null);
      const lastText = lastFailure ? `${lastFailure.name}: ${lastFailure.reason}` : null;
      if (failed > 0 && failed >= COLLECTORS.length) {
        const error = `수집기 전부 실패(${failed}) — ${lastText}`;
        ctx.log(`실패 스포트라이트: ${error}`);
        return { status: "failed", unitCount: 0, counters, error };
      }
      ctx.log(`스포트라이트 완료 — 후보 ${s.collected}·카드 ${s.kept}·새 ${s.inserted}·유지 ${s.updated}·만료 ${s.expired}`
        + (failed > 0 ? `·건너뜀 ${s.failedCollectors.join(", ")}` : ""));
      // 관심 모델 매일 갱신(추천 스펙 §0·§5 — 관심은 하루 단위로 바뀐다). 실패해도 회차는 성공이다 — 로그 한 줄만(다음 회차·recommend 잡이 다시 만든다).
      try { await refreshInterestProfile(ctx.db, new Date(), { embed: ctx.embed }); } catch (e) { ctx.log(`관심 모델 갱신 실패: ${formatRunError(e)}`); }
      return { status: "ok", unitCount: 1, counters, ...(lastText ? { lastError: `수집기 ${lastText}` } : {}) };
    } catch (e) {
      const error = formatRunError(e);
      ctx.log(`실패 스포트라이트: ${error}`);
      return { status: "failed", unitCount: 0, counters: {}, error };
    }
  },
};
