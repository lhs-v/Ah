/**
 * affiliations 잡 러너(기관 스펙 §15.3) — 첫 쪽 소속 읽기 한 회차 = runRound. 논문 한 편 = LLM 호출 1회(도구 없음 — 재료가 첫 쪽 글과
 * 서재 저자 목록뿐이다). 프롬프트·파서·적용은 src/institutions/printed.ts 한 벌이고, 여기는 대상 선별·호출·실패 규율·씨앗 적용만 한다.
 *
 * 왜 batch 모드의 회차 잡인가: 도는 때는 데이터 조건(hasWork)이 정한다(spotlight·recommend와 같은 결). 회차 크기 = min(시간당 상한 perHour,
 * 링 잔여 ctx.rateRemaining) — 링은 회차의 처리 수(unitCount)만큼 채워지므로 perHour를 통째로 쓰면 한 시간에 두 회차가 상한의 두 배를
 * 부른다(구 judge 최종 리뷰 m2와 같은 규칙). 수동 회차는 상한을 무시하므로 perHour 그대로.
 *
 * 대상: first_page가 PRINTED_MIN_FIRST_PAGE자 이상 ∧ (printed_affiliations null ∨ 실패 기록 attempts < PRINTED_MAX_ATTEMPTS) ∧ 저자 행이
 * 서기 전의 인입 스텝(fetch_pdf·extract·metadata)이 대기·실행 중이 아님, 새 논문(created_at 내림차순, 같으면 id) 먼저. 인입 조건의 이유:
 * extract가 first_page를 쓰고 metadata가 저자를 넣기까지 틈이 있는데, 새 논문 먼저라 막 올린 논문이 그 틈에 저자 0명 목록으로 읽힌다
 * (헛 호출 — metadata가 저자를 넣으며 그 읽기 원본을 비운다). S2 재수확이 저자 목록을 바꾼 논문은 읽기 원본이 비워져
 * (ingest/paper-authors.ts) 다시 대상이 된다. 단위 억제(cooldown.ts — 키 = 논문 id)에 걸린 논문은 뺀다. hasWork도 같은 술어다 — 억제된
 * 논문만 남았을 때 빈 회차가 판정마다 다시 열리지 않게.
 *
 * 호출 사이의 경합: 호출(30~120초) 동안 S2 재수확·인입 metadata가 저자 목록을 갈아 끼울 수 있다. 프롬프트에 실은 목록(위치·저자 id)과 전체
 * 저자 수를 expect로 넘기면 applyPrintedRead가 논문 행을 잠근 뒤 다시 대조해, 다르거나 그사이 읽혔으면 아무것도 쓰지 않는다(stale). 못 읽은
 * 답의 실패 기록도 그사이 읽기가 섰으면 덮지 않는다(recorded false). 둘 다 stale로 세고 로그 한 줄만 남긴다 — 시도로 세지 않고(실패 기록
 * 없음) 단위 실패도 아니다(공급자는 답했다). 목록이 바뀐 논문은 읽기 원본이 null인 채라 다음 회차가 새 목록으로 다시 읽는다.
 *
 * 실패 규율 — 무엇이 논문의 시도를 태우나(verify/attempt.ts와 같은 판단):
 *   · 못 읽은 답(parsePrintedAnswer 실패 — 형식·종류 어휘·이름 길이) → recordPrintedFailure(attempts+1). 답이 왔는데 못 읽은 것이라 논문 몫으로
 *     세고, PRINTED_MAX_ATTEMPTS회면 더 묻지 않는다. 회차는 ok다(판정 없음 ≠ 실패 — 요약의 "읽기 실패" 칸이 말한다).
 *   · 호출 실패(공급자 오류·로그인 만료·시간 초과 — 폴백까지 실패한 것) → 시도를 태우지 않는다: 공급자 고장 세 번에 논문이 영구 탈락하면
 *     되살릴 길이 없다(읽기 원본을 비우는 버튼이 없다). 그 논문은 단위 억제로 잠시 빼고(연속 UNIT_FAILURE_GIVE_UP회면 포기 — [지금 실행]은 다시
 *     시도한다), 연속 CALL_FAIL_STOP회면 남은 논문을 다음 회차로 넘긴다(고장 난 공급자를 회차 끝까지 두드리지 않는다). 회차는 partial,
 *     답이 하나도 없었으면 failed.
 *   · 한도(LimitError) → 그 자리에서 멈추고 blocked(공급자 정지는 데몬 몫 — 그 논문은 시도도 억제도 없다).
 *   · 그 밖의 예외(DB) → failed.
 *
 * 씨앗 적용(새 표기 → 원장 pending · rule, 이어서 재구축 — applySeedAliases 한 트랜잭션)은 **읽기를 적용할 때마다** 한다. 회차 끝 한 번이 아닌
 * 이유: 데몬 재시작은 SIGTERM 뒤 20초에 SIGKILL이고 그 순간은 대개 30~120초짜리 LLM 호출 한가운데라, 회차 끝으로 미루면 이미 적용한 읽기가
 * 링크 없이 남는다(남은 대상이 없으면 hasWork 0이라 다음 회차도 안 열린다). 씨앗 적용이 던지면 기억하고 이어 간다 — 같은 회차의 다음 씨앗
 * 적용이 성공하면 지운다(재구축은 전량이라 앞 읽기의 링크도 그때 선다). 회차의 마지막 씨앗 적용이 실패였으면 partial이다(읽기는 남는다 —
 * 다음 회차나 s2 회차의 씨앗 적용이 링크를 잇는다). 합계(규칙·승격 대기·링크)는 회차 끝에 한 줄, 실패만 그 자리에서 적는다.
 *
 * 저자 목록 불일치(authorListMatches false — GAN처럼 S2가 다른 논문의 저자를 붙였을 때): 읽기는 그대로 적용하되 저자별로 펼치지 않는다
 * (printed-shape paperTimeNamesByPosition이 빈 지도 — 위치를 믿지 않아 그 논문 저자 행은 비고, 논문 당시 기관은 전부 바이라인으로만 링크된다).
 * s2_id가 있으면 applyPrintedRead(refetchOnMismatch)가 같은 트랜잭션에서 s2_fetched_at을 비워 다음 s2 회차가 그 논문을 다시 받게 한다
 * (applied.refetch). 저자 목록이 바뀌어 오면 읽기 원본이 비워져 이 잡이 다시 읽고, 같은 목록이 오면 읽은 값이 그대로라 되풀이하지 않는다.
 *
 * counters(전부 숫자 — summary.ts 요약 표가 이 이름을 읽는다): read(적용한 읽기) · noInfo(그중 첫 쪽에 논문 당시 소속이 하나도 없던 것) ·
 * mismatch(그중 저자 목록이 다르다고 읽힌 것) · refetch(그래서 s2_fetched_at을 비운 논문) · stale(호출 사이 저자 목록이 바뀌었거나 그사이 읽혀
 * 쓰지 않은 답) · failed(못 읽은 답 — 실패 기록) · gaveUp(그 실패로 시도 상한에 닿은 논문) · callFailed(호출 실패 — 시도로 세지 않음) ·
 * aliasesPending(이 회차 씨앗 적용들이 새로 들인 승격 대기 표기의 합) · llmClaude·llmCodex·llmFallbacks(trackLlm). unitCount = 호출한 논문 수
 * (답이 왔거나 호출이 실패한 것 — 한도로 막힌 호출은 뺀다. stale도 답이 왔으므로 든다). runRound는 던지지 않는다.
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { authors, ingestJobs, paperAuthors, papers } from "@/db/schema";
import {
  PRINTED_AUTHOR_LIST_MAX, PRINTED_MAX_ATTEMPTS, PRINTED_PROMPT_VERSION, applyPrintedRead, buildPrintedPrompt, parsePrintedAnswer,
  printedPositions, recordPrintedFailure, type PrintedExpect,
} from "@/institutions/printed";
import { PRINTED_MIN_FIRST_PAGE } from "@/institutions/printed-shape";
import { applySeedAliases, type SeedApplyResult } from "@/institutions/seed";
import { JOB_META } from "@/jobs/registry-meta";
import { asLimitError, type LimitError } from "@/notes/llm-limit";
import { formatRunError } from "@/ops/job-runs";
import { noteUnitFailure, noteUnitSuccess, unitSkipIds } from "./cooldown";
import { limitReason, replyLabel, trackLlm } from "./common";
import type { JobRunners, LlmReply, RoundResult } from "./types";

const JOB = "affiliations" as const;

/** 회차 안에서 호출 실패가 이만큼 이어지면 남은 논문을 다음 회차로 넘긴다. 2인 이유: 한 번은 그 논문의 문제(시간 초과)일 수 있고, 두 논문이
 *  잇달아 죽으면 공급자 쪽 고장으로 본다. 데몬의 회로 차단(loop.ts PROVIDER_FAIL_STREAK)은 회차 하나를 걸음 하나로 세서 회차 안을 못 본다. */
export const CALL_FAIL_STOP = 2;

/** 저자 행이 서기 전의 인입 스텝(대상 술어 — 머리주석). 이 스텝 잡이 pending·running인 논문은 아직 읽지 않는다. */
const PRE_AUTHOR_STEPS = ["fetch_pdf", "extract", "metadata"] as const;

export type AffiliationsRunnerDeps = {
  /** 읽기를 적용할 때마다의 씨앗 적용(새 표기 → 원장 pending · rule, 이어서 재구축) — 테스트 주입 자리. 실전 applySeedAliases. */
  seed: (db: Db) => Promise<SeedApplyResult>;
  now: () => Date;
};
const REAL_DEPS: AffiliationsRunnerDeps = { seed: applySeedAliases, now: () => new Date() };

type Target = { id: string; title: string | null; firstPage: string };
type ListedAuthor = { position: number; name: string; authorId: string };
/** 회차 counters의 잡 칸(머리주석) — 요약 표(summary.ts)가 Vocab<AffiliationsCounters>로 키를 이 형상에 묶는다(LLM 3키는 trackLlm 몫). */
export type AffiliationsCounters = {
  read: number; noInfo: number; mismatch: number; refetch: number; stale: number;
  failed: number; gaveUp: number; callFailed: number; aliasesPending: number;
};
const emptyTally = (): AffiliationsCounters => ({
  read: 0, noInfo: 0, mismatch: 0, refetch: 0, stale: 0, failed: 0, gaveUp: 0, callFailed: 0, aliasesPending: 0,
});

/** 대상 술어 — 회차 선별과 hasWork가 같은 한 벌을 쓴다. skip = 단위 억제 중 ∪ 포기된 논문 id(cooldown unitSkipIds — 수동 회차는 빈 목록). */
function targetWhere(skip: readonly string[]): SQL | undefined {
  const printed = papers.printedAffiliations;
  return and(
    isNotNull(papers.firstPage),
    sql`length(${papers.firstPage}) >= ${PRINTED_MIN_FIRST_PAGE}`,
    or(
      isNull(printed),
      sql`(${printed} ->> 'status' = 'failed' and (${printed} ->> 'attempts')::int < ${PRINTED_MAX_ATTEMPTS})`,
    ),
    sql`not exists (select 1 from ${ingestJobs} where ${ingestJobs.paperId} = ${papers.id}
      and ${inArray(ingestJobs.step, [...PRE_AUTHOR_STEPS])} and ${inArray(ingestJobs.status, ["pending", "running"])})`,
    notInArray(papers.id, [...skip]),
  );
}

/** 지금 읽을 논문 수(억제 제외) — hasWork(웹 상태 표가 렌더마다 부른다 — count 한 문장). */
export async function countAffiliationTargets(db: Db, skip: readonly string[] = []): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(papers).where(targetWhere(skip));
  return Number(r?.n ?? 0);
}

async function selectTargets(db: Db, limit: number, skip: readonly string[]): Promise<Target[]> {
  if (limit <= 0) return [];
  const rows = await db
    .select({ id: papers.id, title: papers.title, firstPage: papers.firstPage })
    .from(papers)
    .where(targetWhere(skip))
    .orderBy(desc(papers.createdAt), asc(papers.id))
    .limit(limit);
  return rows.map((r) => ({ ...r, firstPage: r.firstPage ?? "" })); // 술어가 null을 걸렀다 — 형만 좁힌다
}

/** 프롬프트에 싣는 저자 — 위치순(같으면 저자 id순 — 적용 직전 대조와 같은 순서) 앞 PRINTED_AUTHOR_LIST_MAX명(큰 팀 보고서의 1,000여 행을 다
 *  읽지 않는다)과 전체 수. 저자 id는 프롬프트에 싣지 않고 적용 직전 대조(PrintedExpect)에만 쓴다. */
async function loadAuthorList(db: Db, paperId: string): Promise<{ listed: ListedAuthor[]; authorCount: number }> {
  const listed = await db
    .select({ position: paperAuthors.position, name: authors.name, authorId: paperAuthors.authorId })
    .from(paperAuthors)
    .innerJoin(authors, eq(authors.id, paperAuthors.authorId))
    .where(eq(paperAuthors.paperId, paperId))
    .orderBy(asc(paperAuthors.position), asc(paperAuthors.authorId))
    .limit(PRINTED_AUTHOR_LIST_MAX);
  const [c] = await db.select({ n: sql<number>`count(*)::int` }).from(paperAuthors).where(eq(paperAuthors.paperId, paperId));
  return { listed, authorCount: Number(c?.n ?? 0) };
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}…` : s);
/** 로그·마지막 실패 칸의 논문 이름 — 요약은 마지막 실패를 80자에서 자르므로 제목을 짧게 둔다. */
const refOf = (t: Target): string => clip(t.title?.trim() || t.id, 40);

export function createAffiliationsRunners(deps: AffiliationsRunnerDeps = REAL_DEPS): JobRunners {
  return {
    hasWork: async (ctx) => countAffiliationTargets(ctx.db, await unitSkipIds(ctx.db, JOB, deps.now(), { log: ctx.log })),

    async runRound(ctx): Promise<RoundResult> {
      const llm = trackLlm(ctx);
      const tally = emptyTally();
      /** 호출한 논문 수 — 답이 왔거나 호출이 실패한 것(링 단위 · unitCount). */
      let attempted = 0;
      /** 회차가 격리하고 이어 간 실패 중 마지막(못 읽은 답·연속이 아닌 호출 실패) — 요약 "마지막 실패:". */
      let lastError: string | undefined;
      /** 회차를 멈춘 사유 — 한도 · 호출 실패 연속 · 예상 밖 예외. */
      let stop: { kind: "limit"; limit: LimitError } | { kind: "calls" | "error"; error: string } | null = null;
      /** 씨앗 적용 합계(회차 끝 한 줄) — 규칙·링크(링크는 마지막 재구축의 전체 수). 승격 대기의 합은 tally.aliasesPending. */
      const seeds = { runs: 0, rule: 0, links: 0 };
      /** 마지막 씨앗 적용의 실패 사유 — 뒤 씨앗 적용이 성공하면 지운다(머리주석). */
      let seedError: string | null = null;
      /** 읽기 하나를 적용한 직후의 씨앗 적용 — 성공이면 null(합계에 더한다), 실패면 사유(그 자리에서 한 줄 적는다). */
      const seedAfterRead = async (ref: string): Promise<string | null> => {
        try {
          const s = await deps.seed(ctx.db);
          seeds.runs++;
          seeds.rule += s.aliases.rule;
          seeds.links = s.links;
          tally.aliasesPending += s.aliases.pending;
          return null;
        } catch (e) {
          const error = formatRunError(e);
          ctx.log(`씨앗 적용 실패(${ref} 읽은 뒤): ${error} — 읽기는 남는다(다음 씨앗 적용이 링크를 잇는다)`);
          return error;
        }
      };
      const perHour = ctx.policy.perHour ?? JOB_META.affiliations.defaults.perHour ?? 1;
      const size = ctx.manual ? perHour : Math.max(0, Math.min(perHour, ctx.rateRemaining));

      try {
        const skip = await unitSkipIds(ctx.db, JOB, deps.now(), { manual: ctx.manual, log: ctx.log });
        const targets = await selectTargets(ctx.db, size, skip);
        if (targets.length === 0) { // 판정과 실행 사이에 대상이 사라졌다(다른 경로가 읽음·억제) — 빈 회차
          ctx.log("첫 쪽 소속 읽기 — 대상 없음");
          return { status: "ok", unitCount: 0, counters: { ...tally, ...llm.counters() } };
        }
        ctx.log(`첫 쪽 소속 읽기 — ${targets.length}편(회차 상한 ${size})`);
        let callStreak = 0;
        for (const t of targets) {
          if (ctx.shouldStop()) break; // 종료 신호 — 남은 논문은 다음 기동이 잇는다(적용한 읽기는 이미 씨앗 적용까지 마쳤다)
          const ref = refOf(t);
          const { listed, authorCount } = await loadAuthorList(ctx.db, t.id);
          // 첫 쪽 자르기(PRINTED_FIRST_PAGE_MAX)는 buildPrintedPrompt가 한다 — 잘렸다는 표시도 그쪽이 붙인다.
          const prompt = buildPrintedPrompt({ title: t.title, firstPage: t.firstPage, authors: listed, authorCount });
          let reply: LlmReply;
          try {
            reply = await llm.call(prompt); // 도구 없음(allowedTools undefined — 플래그 자체가 안 붙는다)
          } catch (e) {
            const limit = asLimitError(e);
            if (limit) { stop = { kind: "limit", limit }; break; }
            const error = formatRunError(e);
            attempted++;
            tally.callFailed++;
            callStreak++;
            ctx.log(`실패 ${ref}: ${error} — 시도로 세지 않고 이 논문은 잠시 건너뛴다`);
            await noteUnitFailure(ctx.db, JOB, t.id, error, deps.now(), ctx.log);
            if (callStreak >= CALL_FAIL_STOP) {
              stop = { kind: "calls", error: `호출 실패 연속 ${callStreak}회 — 남은 논문은 다음 회차: ${error}` };
              break;
            }
            lastError = `${ref}: ${error}`;
            continue;
          }
          attempted++;
          callStreak = 0;
          // 공급자가 답했다 — 이 논문의 호출 실패 연속은 끊긴다(답을 못 읽었어도: 그쪽 몫은 실패 기록의 attempts가 센다).
          await noteUnitSuccess(ctx.db, JOB, t.id, ctx.log);
          const parsed = parsePrintedAnswer(reply.text, printedPositions(listed));
          if (!parsed.ok) {
            const { attempts, recorded } = await recordPrintedFailure(ctx.db, t.id, parsed.error, deps.now());
            if (!recorded) { // 그사이 읽기가 섰다(다른 회차·백필) — 읽은 값을 실패로 덮지 않는다
              tally.stale++;
              ctx.log(`건너뜀 ${ref}: 못 읽은 답(${parsed.error})이지만 그사이 읽혀 실패로 남기지 않는다`);
              continue;
            }
            const spent = attempts >= PRINTED_MAX_ATTEMPTS;
            tally.failed++;
            if (spent) tally.gaveUp++;
            lastError = `${ref}: ${parsed.error}`;
            ctx.log(`읽기 실패 ${ref}(${attempts}/${PRINTED_MAX_ATTEMPTS}회): ${parsed.error}${spent ? " — 더 묻지 않는다" : ""}`);
            continue;
          }
          const v = parsed.value;
          const expect: PrintedExpect = { authors: listed.map((a) => ({ position: a.position, authorId: a.authorId })), authorCount };
          const applied = await applyPrintedRead(
            ctx.db, t.id, v,
            { source: "llm", model: replyLabel(reply), readAt: deps.now(), promptVersion: PRINTED_PROMPT_VERSION },
            { expect, refetchOnMismatch: true },
          );
          if (applied.status === "stale") {
            tally.stale++;
            ctx.log(`건너뜀 ${ref}: ${applied.reason} — 쓰지 않는다(아직 대상이면 다음 회차가 지금 목록으로 다시 읽는다)`);
            continue;
          }
          tally.read++;
          if (!v.hasInfo) tally.noInfo++;
          if (v.authorListMatches === false) tally.mismatch++;
          if (applied.refetch) tally.refetch++;
          ctx.log(`읽음 ${ref} — 기관 ${v.institutions.length}·소속 못 찾은 저자 ${v.unassigned.length}`
            + (v.hasInfo ? "" : " · 첫 쪽에 소속 없음")
            + (v.authorListMatches === false ? ` · 저자 목록 다름${applied.refetch ? " → 다음 S2 회차가 저자를 다시 받는다" : ""}` : ""));
          // 성공이면 앞서 실패한 씨앗 적용의 기억을 지운다 — 재구축은 전량이라 그 읽기의 링크도 여기서 선다.
          seedError = await seedAfterRead(ref);
        }
      } catch (e) {
        stop = { kind: "error", error: formatRunError(e) };
        ctx.log(`실패 첫 쪽 소속 읽기: ${stop.error}`);
      }

      if (seeds.runs > 0) {
        ctx.log(`씨앗 적용 ${seeds.runs}회 — 새 표기 규칙 ${seeds.rule}·승격 대기 ${tally.aliasesPending} · 링크 ${seeds.links}`);
      }
      const counters = { ...tally, ...llm.counters() };
      ctx.log(`첫 쪽 소속 읽기 끝 — 읽음 ${tally.read}(소속 없음 ${tally.noInfo}·저자 목록 다름 ${tally.mismatch})`
        + `·저자 목록 바뀜 ${tally.stale}·읽기 실패 ${tally.failed}·호출 실패 ${tally.callFailed}`);
      if (stop?.kind === "limit") {
        return {
          status: "blocked", unitCount: attempted, counters,
          provider: stop.limit.provider, resetAt: stop.limit.resetAt, error: limitReason(stop.limit),
        };
      }
      const answered = attempted - tally.callFailed;
      let status: RoundResult["status"] = "ok";
      let error: string | undefined;
      if (stop?.kind === "error") {
        status = "failed";
        error = stop.error;
      } else if (tally.callFailed > 0) {
        status = answered > 0 ? "partial" : "failed";
        error = stop?.kind === "calls" ? stop.error : answered > 0 ? undefined : lastError;
      }
      if (seedError != null) { // 마지막 씨앗 적용이 실패로 끝났다 — 읽기는 남지만 링크가 아직 안 섰다
        if (status === "ok") status = "partial";
        error = error ? `${error} · 씨앗 적용 실패: ${seedError}` : `씨앗 적용 실패: ${seedError}`;
      }
      return {
        status, unitCount: attempted, counters, ...llm.stamp(),
        ...(error === undefined ? {} : { error }),
        ...(lastError === undefined || lastError === error ? {} : { lastError }),
      };
    },
  };
}

export const affiliationsRunners: JobRunners = createAffiliationsRunners();
