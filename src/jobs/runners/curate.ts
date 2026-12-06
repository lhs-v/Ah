/**
 * curate 잡 러너(실행 구조 리뉴얼) — 큐레이터 한 회차 = runRound(묶음별 호출 — 안 본 개념의 장 수는 candidates.ts freshBatchesFor — 은 runCurate 소관).
 *
 * 무엇을 옮겼나: 구 drainCurate 몸통 — runCurate 배선(embed·callLlm·shouldStop)·완료 줄·한도 시 0칸 요약
 * (called=true: 부르다 막힌 것이지 안 부른 게 아니다 — CurateRunSummary.calls 도크).
 * 무엇을 버렸나: curateDueNow(주기·연속 실패 백오프 → 스케줄러) · "0건이어도 이력" 규율(주기 잡은 데몬이
 * 회차마다 기록한다) · recordRun·정책 일시정지(데몬).
 * hasWork가 1인 이유: 후보 수집은 임베딩 최신화(Ollama)를 동반해 판정마다 부를 수 없고, 주기(intervalDays)가
 * 이미 "언제 또 돌까"를 답한다 — 후보 0이면 회차가 호출 0으로 곧 끝난다(§3.1 일감이 호출 수를 정한다).
 */
import { runCurate, type CurateRunSummary } from "@/curate/run";
import { countFreshBacklog } from "@/curate/candidates";
import type { EmbedFailure } from "@/curate/embed";
import { asLimitError } from "@/notes/llm-limit";
import { formatRunError } from "@/ops/job-runs";
import { trackLlm, blockedFields } from "./common";
import type { JobRunners } from "./types";

/** 요약 → 카운터(Record<string, number>) — called는 **숫자 0/1**(counters는 전부 숫자 — 이력 요약이 boolean을
 *  기대하지 않는다). 키는 CurateRunSummary 그대로(이력 요약 어휘). */
export function curateCounters(s: CurateRunSummary): Record<string, number> {
  return {
    candidates: s.candidates, called: s.called ? 1 : 0, calls: s.calls, unreadable: s.unreadable,
    merged: s.merged, renamed: s.renamed, proposed: s.proposed, skipped: s.skipped, embedFailed: s.embedFailed,
    freshRemaining: s.freshRemaining,
  };
}

/** 한도로 막힌 회차의 칸 — 후보 수·몇 번째 묶음인지는 예외에 실려 오지 않는다(구 drainCurate와 같은 규율).
 *  embedFailed는 ①이 이미 끝난 뒤라 러너가 센 값으로, freshRemaining은 그 자리에서 DB를 다시 세어 덮는다(runRound —
 *  막히기 전 묶음이 찍은 도장까지 반영된 실제 수). */
const BLOCKED_SUMMARY: CurateRunSummary = {
  candidates: 0, called: true, calls: 0, unreadable: 0, merged: 0, renamed: 0, proposed: 0, skipped: 0, embedFailed: 0,
  freshRemaining: 0,
};

/** 임베딩 서버가 안 떠 있어 생긴 실패(B4)의 회차 사유 — 화면 이력 "오류:"·로그가 같은 말. */
export const EMBED_DOWN_REASON = "임베딩 서버(Ollama) 연결 안 됨";

/**
 * 연결 거부인가 — Node fetch(undici)는 서버가 없으면 `TypeError: fetch failed`(cause.code ECONNREFUSED)를 던진다. 그 둘만 가른다:
 * 응답이 온 실패(`ollama embed 500: …` — 서버는 떠 있다)·빈 임베딩·시간 초과는 여기 들지 않는다(종전대로 failed — 고장은 고장이다).
 */
export function isConnectionRefused(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e);
  const cause = (e as { cause?: { code?: unknown; message?: unknown } } | null)?.cause;
  return msg === "fetch failed" || msg.includes("ECONNREFUSED") || cause?.code === "ECONNREFUSED"
    || (typeof cause?.message === "string" && cause.message.includes("ECONNREFUSED"));
}

/** 건너뛴 임베딩 한 건의 사람 말 — 로그 줄과 회차 lastError 칸이 같은 문구를 쓴다. */
function describeEmbedFailure(f: EmbedFailure): string {
  return `${f.kind === "method" ? "개념" : "태스크 앵커"} ${f.name}: ${f.error}`;
}

export const curateRunners: JobRunners = {
  hasWork: async () => 1,

  /**
   * 임베딩을 건너뛴 회차(embed-fix)는 **ok**로 닫는다 — partial이 아니다. partial은 ok가 아니라 주기(7일)가
   * 계속 도래한 채 1단계 대기(1h — backoff.ts)만 받으므로, 영구히 실패하는 개념 하나가 매시간 LLM 회차를
   * 다시 연다. 수확 러너의 "결정적 실패는 counters로만 남기고 ok"(runners/harvest.ts 머리주석)와 같은 판단이다.
   * 건너뛴 개념은 다음 주기 회차가 다시 시도하고, 건수는 counters.embedFailed, 마지막 건의 이름·사유는 회차
   * lastError(이력 줄 "마지막 실패:" — error는 행 전체 예외 전용)·건마다 로그 줄로 남는다. 임베딩이 연속 3회 실패하면 runCurate가 던진다 —
   * 그 예외가 연결 거부(서버가 안 떠 있음 — fetch failed·ECONNREFUSED)면 blocked(막힘, blocker "embed" — 2026-10-19 B4), 그 밖은 failed다.
   */
  async runRound(ctx) {
    const llm = trackLlm(ctx);
    const embedFailures: EmbedFailure[] = [];
    /** 임베딩 호출이 던진 마지막 예외 — 회차를 끝낸 예외가 바로 이것이면(연속 상한 — embedFailureGuard가 원 예외를 다시 던진다) 원인이 임베딩이다. */
    let lastEmbedError: unknown = undefined;
    ctx.log("큐레이션 — 후보 수집 → 묶음별 호출 → 적용");
    try {
      const s = await runCurate(ctx.db, {
        embed: async (t) => {
          try { return await ctx.embed(t); } catch (e) { lastEmbedError = e; throw e; }
        },
        callLlm: (prompt) => llm.text("curate", prompt),
        shouldStop: ctx.shouldStop,
        log: ctx.log,
        onEmbedFailure: (f) => {
          embedFailures.push(f);
          ctx.log(`임베딩 건너뜀 — ${describeEmbedFailure(f)}`);
        },
      });
      ctx.log(s.called
        ? `큐레이션 완료 — 후보 ${s.candidates}·호출 ${s.calls}·병합 ${s.merged}·개명 ${s.renamed}`
          + `·제안 ${s.proposed}·건너뜀 ${s.skipped}·안 본 개념 남음 ${s.freshRemaining}`
        : "큐레이션 — 후보 0건(호출 없음)");
      // 건수는 counters.embedFailed("임베딩 건너뜀 N")가 이미 싣는다 — 여기는 이름·사유만(80자 절단 안에 들게).
      const last = embedFailures[embedFailures.length - 1];
      llm.markUnreadable("curate", s.unreadable); // 못 읽은 묶음 출력(파서 unreadable) — 다시 물을 칸이 없는 종류라 첫 답이 최종 답이다. 회차는 ok(그 묶음은 다음 회차가 다시 본다)
      return {
        status: "ok", unitCount: s.calls, counters: { ...curateCounters(s), ...llm.counters() }, ...llm.stamp(), kinds: llm.kinds("ok"), // 회차 하나가 한 단위(종류별 기록 — 설계 §6)
        ...(last ? { lastError: describeEmbedFailure(last) } : {}),
      };
    } catch (e) {
      const limit = asLimitError(e);
      if (limit) {
        // 안 본 개념 남은 수 — 못 세면(DB 오류) 칸을 싣지 않는다(0으로 지어내지 않는다).
        const freshRemaining = await countFreshBacklog(ctx.db).catch(() => null);
        const { freshRemaining: _unknown, ...blocked } = curateCounters({ ...BLOCKED_SUMMARY, embedFailed: embedFailures.length });
        return {
          status: "blocked", unitCount: 0,
          counters: { ...blocked, ...(freshRemaining == null ? {} : { freshRemaining }), ...llm.counters() },
          kinds: llm.kinds("blocked"), ...blockedFields(limit),
        };
      }
      const error = formatRunError(e);
      if (e === lastEmbedError && isConnectionRefused(e)) {
        // 임베딩 서버(Ollama)가 안 떠 있다(2026-10-19 B4 — 아침 8시대 4회가 failed로 쌓였다) — 회차의 고장이 아니라 바깥 서버의 부재라
        // "막힘"이다(한도 정지와 같은 어휘). LLM 공급자는 멀쩡하므로 정지하지 않고(blocker — loop.ts limitOf), 백오프는 1단계 대기(backoff.ts).
        const { freshRemaining: _unknown, ...counters } = curateCounters({ ...BLOCKED_SUMMARY, called: false, embedFailed: embedFailures.length });
        ctx.log(`막힘 큐레이션: ${EMBED_DOWN_REASON} — ${error}`);
        return {
          status: "blocked", unitCount: 0, counters: { ...counters, ...llm.counters() }, ...llm.stamp(), kinds: llm.kinds("blocked"),
          blocker: "embed", error: `${EMBED_DOWN_REASON} — ${error}`,
        };
      }
      ctx.log(`실패 큐레이션: ${error}`);
      return { status: "failed", unitCount: 0, counters: llm.counters(), ...llm.stamp(), kinds: llm.kinds("failed"), error };
    }
  },
};
