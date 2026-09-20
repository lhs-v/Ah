/**
 * note→suggest 논문 루프 **한 라운드**(최종 리뷰 I-6). 러너(scripts/note-run.ts)의 데몬 drain과
 * `--once` 본문이 각자 갖고 있던 50줄짜리 사본을 여기 한 벌로 합친다.
 *
 * 왜 러너 밖으로 내렸나: 이 루프에 돈이 걸린 판단이 넷이나 산다 —
 *   ① 한도(LimitError)는 논문 단위로 격리하지 **않고** 정책을 일시정지한 뒤 그 회차를 **집계를 실은
 *      blocked**로 닫는다(§8.3 · {error} 금지),
 *   ② 그 밖의 실패만 실패 억제(지수 백오프)에 등록한다(한도까지 걸면 재개 후 그 논문만 더 굶는다),
 *   ③ 논문마다 정책을 다시 읽어 설정 스냅샷을 잡고(§7.7), 비활성·일시정지가 되었으면 **라운드를
 *      중단한다**(최종 리뷰 I-5 — 사람이 끈 뒤에도 그 라운드가 끝까지 돌던 자리),
 *   ④ suggest 큐는 저장된 노트를 복원해 쓰고(note 미호출 = 구독 소모 절반), note 큐만 본문을 넣는다.
 * 러너 안에 있을 때는 callProvider가 execFileSync 직결이라 **이 넷 중 무엇도 테스트가 볼 수 없었다**
 * (run-enrich.ts·run-verify.ts를 내린 것과 같은 논거). 러너에 남는 것은 "어느 입구를 부르는가"뿐이다.
 *
 * 회차 요약(NoteRunSummary)을 여기서 조립하지 않는 이유: 같은 루프를 쓰는 두 입구의 요약 칸이 다르다
 * (데몬 = pass "note→suggest"·배치 큐 0, --once = pass mode·그 회차 D/V 집계). 그래서 이 함수는
 * **논문 루프 몫의 집계(DrainRoundTally)만** 돌려주고, blocked로 닫을 때 실을 전체 요약은 호출부가
 * 준 `summary(tally)`로 만든다(집계 보존 계약은 그대로 지키되 칸 조립은 주인에게 맡긴다).
 */
import { eq } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { pausePolicy } from "@/notes/policy-store";
import {
  formatRunError, BlockedSignal, type NoteRunSummary, type BlockedRunSummary,
} from "@/ops/job-runs";
import { asLimitError, type LimitError } from "@/notes/llm-limit";
import type { FailureCooldown } from "@/notes/failure-cooldown";
import type { RunOpts } from "@/notes/run-opts";
import type { SuggestInput } from "@/notes/suggest-input";
import type { IngestSuggestionsResult } from "@/notes/ingest-note";
import type { NoteTarget } from "@/notes/select-targets";
import type { CurateRunSummary } from "@/curate/run";

/** 루프가 논문 한 편에 대해 아는 것 — 러너가 papers 행에서 좁혀 준다. */
export type DrainPaper = { id: string; title: string | null; pages: string[] | null; fullText: string | null };

/** 이 논문에 어느 단계를 도나. note = 정리 노트만(--once --stage note) · suggest = 저장된 노트로 제안만. */
export type DrainStages = "note" | "note_suggest" | "suggest";
export type DrainJob = { t: NoteTarget; stages: DrainStages };

/** 논문 루프 몫의 집계 — 요약의 나머지 칸(배치 큐·공급자 라벨)은 호출부가 채운다. */
export type DrainRoundTally = {
  doneA: number; doneB: number; failed: number;
  deposited: number; autoApplied: number; skippedRejected: number; skippedUnknown: number;
};

export const emptyDrainTally = (): DrainRoundTally => ({
  doneA: 0, doneB: 0, failed: 0, deposited: 0, autoApplied: 0, skippedRejected: 0, skippedUnknown: 0,
});

export type DrainDeps = {
  /** 정리 노트(본문 전량 투입) — 러너가 callProvider를 닫아 넘긴다. 반환값이 곧 제안 입력이다. */
  runNote: (p: DrainPaper, opts: RunOpts) => Promise<SuggestInput>;
  /** 연결 제안 — suggest 큐는 loadSuggestInput이 복원한 입력으로 온다. */
  runSuggest: (p: DrainPaper, input: SuggestInput, opts: RunOpts) => Promise<IngestSuggestionsResult>;
  /** 저장된 노트에서 제안 입력 복원(stages='suggest' 전용). 노트가 없으면 null → 그 논문은 skip. */
  loadSuggestInput: (paperId: string) => Promise<SuggestInput | null>;
  /**
   * 논문 하나를 시작하기 전에 읽는 설정(§7.7 스냅샷)과 중단 판정(I-5).
   *   데몬  : 정책 한 행을 다시 읽어 `runOptsFromPolicy`를 주고, enabled=false·pausedReason이면
   *           stop에 사유를 실어 돌려준다(그 순간 라운드가 끝난다 — 남은 편은 다음 라운드가 잇는다).
   *   --once: CLI 인자가 섞인 **고정 스냅샷**을 stop:null로 돌려준다(그쪽 게이트는 shouldRunNow가
   *           이미 봤고, run_now는 enabled=false도 이기는 계약이라 여기서 다시 막으면 안 된다).
   */
  readPolicy: () => Promise<{ opts: RunOpts; stop: string | null }>;
  /** 실패 억제(지수 백오프). 한도가 **아닌** 실패만 등록한다. */
  cooldown: FailureCooldown;
  log: (msg: string) => void;
  now: () => Date;
  /** 종료 신호(SIGINT/SIGTERM) — 진행 중 호출을 마치고 남은 대상은 다음 기동이 잇는다(§7.6). */
  shouldStop?: () => boolean;
  /** 그 시점 집계로 **전체 요약**을 만든다 — blocked 회차가 실을 값이다(집계 보존 · {error} 금지). */
  summary: (tally: DrainRoundTally) => NoteRunSummary;
};

/**
 * 한도를 만났다 — 정책을 일시정지하고 그 회차를 **blocked로, 집계를 실어** 닫는다(§8.3).
 *
 * 왜 `LimitError`를 그대로 올리지 않는가: recordRun은 맨 LimitError도 blocked로 닫지만 요약이
 * `{error}`가 되어 /status가 "오류: …"로 그린다(summarizeRun). 같은 blocked인데 화면에서 고장처럼
 * 읽히고, 무엇보다 **막히기 전까지 몇 편을 끝냈는지**가 이력에서 사라진다.
 *
 * 네 입구(데몬 drainNotes·drainBatch·drainCurate·--once)가 전부 이 한 함수를 부른다 — 경로가 넷이라고
 * 사람이 읽는 말이 갈리면 안 된다.
 */
/** blocked 회차가 싣는 집계 — 한도를 만난 큐가 **그때까지 쌓은 숫자들**이다. 큐마다 shape가 다르고
 *  (논문·배치 = NoteRunSummary · 큐레이션 = CurateRunSummary) 어느 쪽이든 job_runs.summary jsonb에
 *  그대로 실린다. 합치지 않는 이유는 요약 도크(job-runs.ts)와 같다 — 단위가 다른 숫자는 갈라 둔다. */
export type BlockableTally = NoteRunSummary | CurateRunSummary;

export async function blockOnLimit(
  db: Db, limit: LimitError, tally: BlockableTally, log: (msg: string) => void,
): Promise<BlockedSignal> {
  const reason = `limit:${limit.provider}`;
  await pausePolicy(db, reason, limit.resetAt);
  log(`한도 감지 — 정책 일시정지(${reason}`
    + `${limit.resetAt ? ` · 재설정 예정 ${limit.resetAt.toISOString()}` : " · 재설정 미상"})`
    + ` · 남은 대상 중단 · /status [재개]로 이어간다`);
  const blocked: BlockedRunSummary = { blockedReason: reason, resetAt: limit.resetAt?.toISOString() ?? null };
  return new BlockedSignal({ ...tally, ...blocked }, `한도로 일시정지 — ${reason}`);
}

/**
 * 논문 루프 한 라운드. 예외로 나가는 것은 **BlockedSignal 하나뿐**이다(한도) — 그 밖의 실패는
 * 논문 단위로 격리돼 failed로 집계된다. job_runs는 여기서 건드리지 않는다(호출부의 recordRun 몫).
 */
export async function drainNotesRound(
  db: Db, jobs: readonly DrainJob[], deps: DrainDeps,
): Promise<DrainRoundTally> {
  const tally = emptyDrainTally();
  for (const { t, stages } of jobs) {
    if (deps.shouldStop?.()) {
      deps.log("종료 요청 — 남은 대상은 다음 기동이 잇는다(대기는 DB 상태에서 계산된다)");
      break;
    }
    // 설정 스냅샷 + 중단 게이트(I-5). 논문 **하나마다** 읽는다: 사람이 /status에서 끄거나 일시정지한
    // 순간이 라운드가 끝난 뒤에야 보이면 "끔"이 끔이 아니다.
    const { opts, stop } = await deps.readPolicy();
    if (stop !== null) { deps.log(`${stop} — 라운드 중단`); break; }
    try {
      const [p] = await db
        .select({ id: papers.id, title: papers.title, pages: papers.pages, fullText: papers.fullText })
        .from(papers)
        .where(eq(papers.id, t.id));
      if (!p?.fullText) { deps.log(`skip ${t.id} — fullText 없음`); continue; }
      if (stages === "note") { // note만 — 분류 제안은 다음 `--stage suggest`에 맡긴다
        await deps.runNote(p, opts);
        tally.doneA++;
        deps.log(`완료(정리 노트만) ${p.title}`);
        continue;
      }
      const input = stages === "suggest" ? await deps.loadSuggestInput(p.id) : await deps.runNote(p, opts);
      if (!input) { deps.log(`skip ${t.id} — 노트 없음(정리 노트를 먼저 돌려야 한다)`); continue; }
      const r = await deps.runSuggest(p, input, opts);
      tally.deposited += r.deposited; tally.autoApplied += r.autoApplied;
      tally.skippedUnknown += r.skippedUnknown; tally.skippedRejected += r.skippedRejected;
      if (stages === "suggest") tally.doneB++; else tally.doneA++;
      // 완료 줄의 꼬리 셋은 조건부라 평소엔 안 보이고, 보이면 "LLM이 무엇을 흘렸나"(미존재 slug)·
      // "무엇을 이미 거절했나"·"상한에 몇 개가 걸렸나"를 말한다(T6이 세운 형태 그대로).
      deps.log(`완료 ${p.title} — 적립 ${r.deposited}건·자동연결 ${r.autoApplied}건`
        + `${r.skippedUnknown > 0 ? `·미존재 slug 드롭 ${r.skippedUnknown}건` : ""}`
        + `${r.skippedRejected > 0 ? `·거절/pending 스킵 ${r.skippedRejected}건` : ""}`
        + `${r.droppedOverCap > 0 ? `·상한 초과 드롭 ${r.droppedOverCap}건` : ""}`);
    } catch (e) {
      // 한도는 논문 단위 격리 대상이 **아니다**(§8.3) — 다음 논문도 같은 벽을 맞는다.
      const limit = asLimitError(e);
      if (limit) throw await blockOnLimit(db, limit, deps.summary(tally), deps.log);
      tally.failed++;
      // 억제 등록은 한도가 **아닌** 실패에만 — 한도는 논문 탓이 아니라 공급자의 벽이고, 그건
      // 정책 일시정지가 받는다(억제까지 걸면 재개 후 그 논문만 더 굶는다).
      deps.cooldown.add(t.id, deps.now());
      deps.log(`실패 ${t.id}: ${formatRunError(e)} · 이 논문은 잠시 건너뛴다`
        + `(실패가 반복될수록 간격이 2배씩 — /status [지금 실행]을 누르면 즉시)`);
    }
  }
  return tally;
}
