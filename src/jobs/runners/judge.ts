/**
 * judge 잡 러너(실행 구조 리뉴얼 · J5) — 규칙 실패분(needsLlm) 인용의 Ollama 판정 배치.
 *
 * 왜 runRound인가(mode는 batch): judgeBatch가 이미 "대상 조회 → 제목·초록 일괄 로드 → 순차 판정"을 한 덩어리로
 * 하고, 파싱 실패 인용은 needsLlm을 그대로 둬 다음 배치에 다시 뽑힌다 — 1건씩 쪼개면 그 1건이 매 판정 top-1이다.
 * 회차 크기 = min(잡의 시간당 상한 perHour(기본 60), 링 잔여 ctx.rateRemaining) — 주 1회 20건 배치를 매 틱 배치로 바꾼
 * 것(설계 §2 표). 잔여로 자르는 이유(최종 리뷰 m2): 링은 회차의 판정 수(unitCount)만큼 채워지므로 perHour를 통째로
 * 쓰면 한 시간에 두 회차가 돌 때 상한의 두 배까지 판정한다. 수동 회차는 상한을 무시하므로(판정 R14) perHour 그대로.
 *
 * hasWork가 Ollama 가동을 묻는 이유: 미가동이면 judgeBatch는 {skipped}로 즉시 돌아오는데, 대기가 남아 있으면
 * 스케줄러가 매 판정 이 잡을 다시 고른다(단위 0짜리 헛회차 루프). "지금 처리 가능한 단위 수"는 Ollama가 없으면
 * 0이 맞다. 비용: 대기 수는 SQL count 1문장(countJudgeCandidates)이고, 대기 0이면 프로브도 안 한다. 프로브
 * 결과는 OLLAMA_PROBE_TTL_MS 동안 기억한다 — judge는 cheapBacklog 잡이라 웹 상태 표가 렌더(30초)마다 hasWork를
 * 부르는데, Ollama가 꺼져 있으면 매번 로컬 HTTP(최대 2초 타임아웃)를 기다리게 된다.
 * usesProvider=false(claude/codex 정지와 무관 — Ollama)라 callLlm을 쓰지 않고, counters에 LLM 3키도 없다.
 */
import { judgeBatch, countJudgeCandidates, JUDGE_MODEL, JUDGE_BATCH_LIMIT } from "@/citations/llm-judge";
import { ollamaAvailable } from "@/llm/ollama";
import type { LlmProvider } from "@/llm/types";
import { JOB_META } from "@/jobs/registry-meta";
import { formatRunError } from "@/ops/job-runs";
import type { JobRunners, RoundResult } from "./types";

/** Ollama 가동 프로브 기억 시간 — 웹 표 새로고침(30초)의 두 배. */
export const OLLAMA_PROBE_TTL_MS = 60_000;

export type JudgeRunnerDeps = {
  /** Ollama 가동 프로브 — 테스트 스텁 자리(실전 ollamaAvailable). */
  available?: () => Promise<boolean>;
  /** 판정 provider — 주입하면 judgeBatch가 프로브를 생략한다(테스트 목). 실전은 미주입(ollamaProvider(JUDGE_MODEL)). */
  provider?: LlmProvider;
  /** 시계(ms) — 프로브 기억 만료 테스트 자리(실전 Date.now). */
  now?: () => number;
};

const STAMP = { provider: "ollama", model: JUDGE_MODEL } as const;

export function createJudgeRunners(deps: JudgeRunnerDeps = {}): JobRunners {
  const available = deps.available ?? (() => ollamaAvailable());
  const now = deps.now ?? (() => Date.now());
  let probe: { at: number; ok: boolean } | null = null;
  const isUp = async (): Promise<boolean> => {
    const t = now();
    if (probe != null && t - probe.at < OLLAMA_PROBE_TTL_MS) return probe.ok;
    const ok = await available();
    probe = { at: t, ok };
    return ok;
  };
  return {
    async hasWork(ctx) {
      const n = await countJudgeCandidates(ctx.db);
      if (n === 0) return 0;
      return (await isUp()) ? n : 0;
    },

    async runRound(ctx): Promise<RoundResult> {
      const perHour = ctx.policy.perHour ?? JOB_META.judge.defaults.perHour ?? JUDGE_BATCH_LIMIT;
      const limit = ctx.manual ? perHour : Math.max(0, Math.min(perHour, ctx.rateRemaining));
      try {
        const r = await judgeBatch(ctx.db, limit, deps.provider);
        if (r.skipped) {
          probe = { at: now(), ok: false }; // 배치가 본 사실을 기억에 반영 — 다음 hasWork가 헛회차를 다시 고르지 않게
          ctx.log("judge — Ollama 미가동, 건너뜀");
          return { status: "ok", unitCount: 0, counters: { skipped: 1 }, ...STAMP };
        }
        ctx.log(`judge — 판정 ${r.judged}건: 적용 ${r.applied}·승격 ${r.promoted}·파싱실패 ${r.parseFailed}(대기 ${r.candidates})`);
        // 부분 실패 어휘(§5): 파싱 실패가 섞이면 partial, 판정 전부가 파싱 실패면 failed.
        const status: RoundResult["status"] =
          r.parseFailed === 0 ? "ok" : r.parseFailed < r.judged ? "partial" : "failed";
        return {
          status, unitCount: r.judged,
          counters: { candidates: r.candidates, judged: r.judged, applied: r.applied, promoted: r.promoted, parseFailed: r.parseFailed },
          ...STAMP,
        };
      } catch (e) {
        const error = formatRunError(e);
        ctx.log(`실패 judge: ${error}`);
        return { status: "failed", unitCount: 0, counters: {}, ...STAMP, error };
      }
    },
  };
}
