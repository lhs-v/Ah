/**
 * enrich 잡 러너(실행 구조 리뉴얼) — 개념·분야·벤치마크 **1종**이 한 단위(호출 1회).
 *
 * 무엇을 옮겼나: 구 drainBatch의 enrich 루프 몸통(runEnrich → addEnrichResult → enrichDoneLine → 절 집계
 * 불일치 경고 · 한도는 격리하지 않음)이다. 선별은 selectEnrichTargetsWithStats(순위 = 신선/버전 교대)
 * 그대로이고, 회차 예산(enrichLimitPerRun)은 시간당 상한(스케줄러)으로 대체됐다.
 *
 * 억제 키가 `kind:id`인 이유: 선별 순위가 결정론이라 결정적으로 실패하는 1종이 매 판정 top-1로 다시
 * 뽑힌다(cooldown.ts 헤더). 억제 중 k종을 빼도 대상을 찾으려면 top-(k+1)만 보면 충분하다 — 억제된 것은
 * 최대 k개이므로 그 안에 적어도 1종은 살아 있다(전체가 k+1 이상이면).
 */
import { selectEnrichTargetsWithStats, type EnrichTarget } from "@/classify/enrich-targets";
import {
  runEnrich, emptyEnrichTally, addEnrichResult, addEnrichFailure, addEnrichUnanswered, enrichDoneLine,
} from "@/notes/run-enrich";
import { asLimitError } from "@/notes/llm-limit";
import { formatRunError } from "@/ops/job-runs";
import { noteUnitFailure, noteUnitSuccess, unitSkipIds } from "./cooldown";
import { trackLlm, blockedUnit, emptyUnit } from "./common";
import type { JobRunners } from "./types";

const JOB = "enrich" as const;
/** 이 잡의 호출 종류 — 개념·태스크·벤치마크 어느 종(target.kind)이든 하나다(call-kinds.ts). 도구는 종 단위로 run-enrich.ts enrichAllowedTools가 정한다(벤치마크만 웹 검색 — 종류 값으로는 못 가린다). */
const CALL_KIND = "concept-sections" as const;

/** hasWork가 셀 때 쓰는 "전부" — rankEnrichTargets는 두 큐가 빌 때 멈추므로 상한이 곧 전량이다. */
const COUNT_ALL = Number.MAX_SAFE_INTEGER;

const keyOf = (t: Pick<EnrichTarget, "kind" | "id">) => `${t.kind}:${t.id}`;

export const enrichRunners: JobRunners = {
  async hasWork(ctx) {
    const skip = new Set(await unitSkipIds(ctx.db, JOB, new Date(), { log: ctx.log }));
    const { targets } = await selectEnrichTargetsWithStats(ctx.db, COUNT_ALL);
    return targets.filter((t) => !skip.has(keyOf(t))).length;
  },

  async runOne(ctx) {
    // 억제 중 ∪ 포기된 종을 뺀다(수동 회차는 빈 목록 — cooldown.ts).
    const skip = new Set(await unitSkipIds(ctx.db, JOB, new Date(), { manual: ctx.manual, log: ctx.log }));
    const { targets } = await selectEnrichTargetsWithStats(ctx.db, skip.size + 1);
    const target = targets.find((t) => !skip.has(keyOf(t)));
    if (target === undefined) { ctx.log("enrich — 대상 없음"); return emptyUnit(); }

    const unitId = `${target.kind}/${target.slug}`;
    const llm = trackLlm(ctx);
    try {
      const r = await runEnrich(ctx.db, target, {
        callLlm: (prompt, allowedTools) => llm.text(CALL_KIND, prompt, allowedTools),
        ...(llm.canEscalate(CALL_KIND) ? { callStrong: async (prompt: string, allowedTools?: readonly string[]) => (await llm.callStrong(CALL_KIND, prompt, allowedTools)).text } : {}),
        log: ctx.log,
      });
      // 마지막으로 쓴 답을 파서가 못 읽었다 — 종류별 기록의 못 읽은 답이다. 글이 다 찬 개념은 전 절 unparsed로, 처음 쓰는 칸이 있는 개념은 아래 빈 칸을 비운 답으로도 나온다(두 칸이 같이 선다).
      // 읽힌 채 칸을 비운 답(no_change)이나 일부 절만 틀린 답은 아니다. 단위 상태는 둘 다 ok라 unitsFailed는 서지 않는다.
      if (r.unreadable) llm.markUnreadable(CALL_KIND);
      if (r.unanswered.length > 0) {
        // 빈 칸을 비운 답(2026-12-02 — run-enrich.ts RunEnrichResult): 기록하지 않았다. 판정 없음 ≠ 실패라 회차는 ok(검증 잡의 파싱 실패와 같은 꼴),
        // 그 종은 잠시 건너뛴다(단위 억제 1·2·4·8·16시간 — 연속 5회면 포기, cooldown.ts).
        ctx.log(`빈 칸을 비운 답 ${unitId} — 기록하지 않고 잠시 건너뛴다(${r.unanswered.join(", ")})`);
        await noteUnitFailure(ctx.db, JOB, keyOf(target), `빈 칸을 비운 답: ${r.unanswered.join(", ")}`, new Date(), ctx.log);
        return { status: "ok", unitId, counters: { ...addEnrichUnanswered(emptyEnrichTally(1)), ...llm.counters() }, ...llm.stamp(), kinds: llm.kinds("ok") };
      }
      const tally = addEnrichResult(emptyEnrichTally(1), r);
      ctx.log(enrichDoneLine(target, r));
      if (tally.dSectionSumMismatch > 0) ctx.log(`⚠ 절 집계 불일치 ${unitId}`);
      await noteUnitSuccess(ctx.db, JOB, keyOf(target), ctx.log);
      return { status: "ok", unitId, counters: { ...tally, ...llm.counters() }, ...llm.stamp(), kinds: llm.kinds("ok") };
    } catch (e) {
      const limit = asLimitError(e); // 개념 단위 격리 대상이 아니다 — 다음 종도 같은 벽을 맞는다
      if (limit) return blockedUnit(unitId, limit, { ...emptyEnrichTally(1), ...llm.counters() }, llm.kinds("blocked"));
      const error = formatRunError(e);
      await noteUnitFailure(ctx.db, JOB, keyOf(target), error, new Date(), ctx.log);
      ctx.log(`실패 ${unitId}: ${error} · 이 종은 잠시 건너뛴다`);
      return {
        status: "failed", unitId,
        counters: { ...addEnrichFailure(emptyEnrichTally(1)), ...llm.counters() },
        ...llm.stamp(), kinds: llm.kinds("failed"), error,
      };
    }
  },
};
