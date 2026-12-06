/**
 * note·suggest 잡 러너(실행 구조 리뉴얼) — 논문 **한 편**이 한 단위다.
 *
 * 무엇을 옮겼나: 구 러너(scripts/note-run.ts)의 runNote·runSuggest 본문과 구 배치 소진(drainNotesRound — Task 10에서 삭제)의 논문 1편 몸통
 * (fullText 가드 → note → suggest 이어 붙임 → 완료 줄 → 실패 억제 · 한도는 격리하지 않음)이다.
 * 무엇을 버렸나: 라운드 캡·논문마다 정책 재독·비활성/일시정지 중단 게이트(스케줄러가 단위마다 판정한다) ·
 * 정책 일시정지·BlockedSignal·회차 요약 조립(데몬·이력 요약 몫) · 모듈 상태 호출 집계(단위 지역 trackLlm으로 —
 * counters의 LLM 3키가 호출 수의 유일한 원천이다).
 *
 * note 잡이 suggest를 이어 붙이는 이유(설계 §2): note→suggest는 **유일한 진짜 의존**이다. 노트가 막 생긴
 * 논문을 suggest 큐에 넘기면 라운드로빈이 그 사이에 다른 잡을 끼워 넣어 한 편의 여정이 쪼개진다. 그래서
 * note 단위 = note+suggest(호출 2), suggest 단위 = 저장된 노트로 제안만(호출 1)이다.
 * 호출은 종류로 부른다(호출 종류 설계 §3): 노트는 "note", 제안은 어느 잡이 부르든 "suggest" — 모델·폴백·큰 모델로 다시가 종류의 칸을 따르므로
 * 정리 노트 잡이 이어 붙인 제안도 연결 제안 잡의 칸으로 간다(노트 잡의 칸은 노트에만 닿는다).
 *
 * counters 키(단위당): note = doneA(1)·deposited·autoApplied·skippedRejected·skippedUnknown·failed(실패 시 1) + LLM 3키 ·
 * suggest = doneB(1)·같은 넷·failed + LLM 3키. **note 단위는 doneA:1 ∧ failed:1이 함께 나올 수 있다** — 노트는
 * 저장됐고 이어 붙인 suggest 단계가 실패한 경우다. 그 억제는 suggest 책(noteUnitFailure(…"suggest"))에 넣는다:
 * 그 논문은 이미 note 큐를 떠나 suggest 큐에 있으므로 note 책에 넣으면 아무것도 막지 못하고 suggest 잡이
 * 같은 실패를 바로 되풀이한다.
 *
 * provenance: 노트의 model·effort는 **실제로 답한** 공급자의 값이다(replyLabel — 폴백이면 보조 쪽).
 * 구 러너는 정책 공급자 라벨을 적어 폴백 노트가 거짓 출처를 달았다(설계 §1).
 */
import { eq } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { buildPaperContext } from "@/papers/context";
import { buildFactPackage, buildSystemPackage } from "@/notes/context-package";
import { buildNotePrompt, buildSuggestPrompt, buildSectionsDigest } from "@/notes/prompts";
import { ingestNote, ingestSuggestions, readNoteAnswer, suggestAnswerProblem, type IngestSuggestionsResult } from "@/notes/ingest-note";
import { parseNoteOutput } from "@/notes/types";
import { loadSuggestInput, type SuggestInput } from "@/notes/suggest-input";
import { countPaperQueue, nextPaperTarget, type PaperQueue } from "@/notes/select-targets";
import { asLimitError } from "@/notes/llm-limit";
import { formatRunError } from "@/ops/job-runs";
import { noteUnitFailure, noteUnitSuccess, unitSkipIds } from "./cooldown";
import {
  trackLlm, replyLabel, replyEffort, blockedUnit, emptyUnit, kindOutcomeOf, type LlmTracker,
} from "./common";
import type { JobCtx, JobRunners, UnitResult } from "./types";

/** 논문 한 편의 최소 형상(구 DrainPaper와 같은 칸). */
type PaperRow = { id: string; title: string | null; pages: string[] | null; fullText: string | null };

/** 정리 노트 — 본문 전량 투입 → 노트 저장. 반환값이 곧 제안 입력(suggest 단독 경로의 loadSuggestInput과 같은 digest 함수). */
async function writeNote(db: Db, p: PaperRow, llm: LlmTracker, log: (m: string) => void): Promise<SuggestInput> {
  const fact = await buildFactPackage(db, p.id);
  const context = buildPaperContext({ pages: p.pages, fullText: p.fullText });
  log(`정리 노트: ${p.title}`);
  const prompt = buildNotePrompt({ title: p.title ?? "(무제)", context, fact });
  let r = await llm.call("note", prompt);
  // 어려우면 큰 모델로 다시(2026-11-26) — 저장 못 할 답(형식·언어 — readNoteAnswer, ingestNote와 같은 규칙)이면 큰 모델로 한 번 더.
  // 큰 모델의 답도 못 쓰면 ingestNote가 종전처럼 던진다(단위 실패 · 다시 묻기는 억제 뒤).
  const first = llm.canEscalate("note") ? readNoteAnswer(r.text) : null;
  if (first != null && !first.ok) {
    log(`큰 모델로 다시 정리 노트: ${p.title} — ${first.error}`);
    r = await llm.callStrong("note", prompt);
  }
  // 마지막으로 쓰는 답을 파서가 못 읽었으면 종류별 기록의 못 읽은 답이다 — ingestNote가 곧 같은 규칙으로 던져 단위도 실패한다(둘 다 선다).
  // 읽혔지만 언어 문턱에 걸린 답은 파서가 읽은 답이라 아니다(실패만 선다).
  const final = readNoteAnswer(r.text);
  if (!final.ok && final.unparsed) llm.markUnreadable("note");
  const system = await buildSystemPackage(db, p.id);
  await ingestNote(db, p.id, r.text, {
    model: replyLabel(r),
    effort: replyEffort(r),
    contextSnapshot: { taskCount: system.taskSlugs.length, conceptCount: system.conceptSlugs.length },
  });
  const a = parseNoteOutput(r.text);
  return { signals: a.signals, sectionsDigest: buildSectionsDigest(a.sections) };
}

/** 연결 제안 — 체계 목록은 여기서 다시 읽는다(suggest 단독 경로엔 정리 노트 단계가 없다). */
async function writeSuggest(
  db: Db, p: PaperRow, input: SuggestInput, llm: LlmTracker, log: (m: string) => void,
): Promise<IngestSuggestionsResult> {
  const system = await buildSystemPackage(db, p.id);
  log(`연결 제안: ${p.title}`);
  const prompt = buildSuggestPrompt({
    title: p.title ?? "(무제)", signals: input.signals, sectionsDigest: input.sectionsDigest, system,
  });
  let raw = await llm.text("suggest", prompt);
  // 어려우면 큰 모델로 다시(2026-11-26) — 못 읽은 답(ingestSuggestions와 같은 파서)이면 큰 모델로 한 번 더. 그래도 못 읽으면 종전처럼 던진다.
  const problem = llm.canEscalate("suggest") ? suggestAnswerProblem(raw) : null;
  if (problem != null) {
    log(`큰 모델로 다시 연결 제안: ${p.title} — ${problem}`);
    raw = (await llm.callStrong("suggest", prompt)).text;
  }
  // 마지막으로 쓰는 답을 파서가 못 읽었으면 종류별 기록의 못 읽은 답이다 — ingestSuggestions가 곧 같은 파서로 던져 단위도 실패한다(둘 다 선다).
  if (suggestAnswerProblem(raw) != null) llm.markUnreadable("suggest");
  return ingestSuggestions(db, p.id, raw); // 성공 시 suggestVersion 기록도 여기서(ingest-note.ts)
}

/** 완료 줄 — 꼬리 셋은 조건부(평소엔 안 보이고, 보이면 LLM이 흘린 slug·거절 스킵·상한 드롭을 말한다). */
function suggestDoneLine(title: string | null, r: IngestSuggestionsResult): string {
  return `완료 ${title} — 적립 ${r.deposited}건·자동연결 ${r.autoApplied}건`
    + `${r.skippedUnknown > 0 ? `·미존재 slug 드롭 ${r.skippedUnknown}건` : ""}`
    + `${r.skippedRejected > 0 ? `·거절/pending 스킵 ${r.skippedRejected}건` : ""}`
    + `${r.droppedOverCap > 0 ? `·상한 초과 드롭 ${r.droppedOverCap}건` : ""}`;
}

async function runPaperUnit(ctx: JobCtx, queue: PaperQueue): Promise<UnitResult> {
  // 억제 중 ∪ 포기된 논문을 뺀다(수동 회차는 빈 목록 — cooldown.ts).
  const t = await nextPaperTarget(ctx.db, queue, await unitSkipIds(ctx.db, queue, new Date(), { manual: ctx.manual, log: ctx.log }));
  if (t == null) { ctx.log(`${queue} — 대상 없음`); return emptyUnit(); }

  const llm = trackLlm(ctx);
  const counters: Record<string, number> = {};
  const finish = (status: UnitResult["status"], error?: string): UnitResult => ({
    status, unitId: t.id, counters: { ...counters, ...llm.counters() }, ...llm.stamp(),
    kinds: llm.kinds(kindOutcomeOf(status)), // 단위가 부른 종류마다 — note 단위는 노트와 이어 붙인 연결 제안 둘, suggest 단위는 연결 제안 하나
    ...(error === undefined ? {} : { error }),
  });
  try {
    const [p] = await ctx.db
      .select({ id: papers.id, title: papers.title, pages: papers.pages, fullText: papers.fullText })
      .from(papers)
      .where(eq(papers.id, t.id));
    // 큐 술어가 fullText not null이라 여기 오는 것은 선별과 읽기 사이의 경합(삭제 등)뿐이다.
    if (!p?.fullText) { ctx.log(`skip ${t.id} — fullText 없음`); return emptyUnit(); }

    let input: SuggestInput;
    if (queue === "note") {
      input = await writeNote(ctx.db, p, llm, ctx.log);
      counters.doneA = 1;
      if (ctx.shouldStop()) {
        ctx.log(`완료(정리 노트만) ${p.title} — 종료 요청, 연결 제안은 suggest 잡이 잇는다`);
        await noteUnitSuccess(ctx.db, "note", t.id, ctx.log);
        return finish("ok");
      }
    } else {
      const loaded = await loadSuggestInput(ctx.db, p.id);
      // 큐 술어가 노트 있음을 요구하므로 여기도 경합뿐이다.
      if (loaded == null) { ctx.log(`skip ${t.id} — 노트 없음`); return emptyUnit(); }
      input = loaded;
    }
    const r = await writeSuggest(ctx.db, p, input, llm, ctx.log);
    if (queue === "suggest") counters.doneB = 1;
    counters.deposited = r.deposited;
    counters.autoApplied = r.autoApplied;
    counters.skippedRejected = r.skippedRejected;
    counters.skippedUnknown = r.skippedUnknown;
    ctx.log(suggestDoneLine(p.title, r));
    await noteUnitSuccess(ctx.db, queue, t.id, ctx.log);
    return finish("ok");
  } catch (e) {
    // 한도는 논문 단위 격리 대상이 아니다 — 억제에 넣으면 재개 뒤 그 논문만 더 굶는다.
    const limit = asLimitError(e);
    if (limit) return blockedUnit(t.id, limit, { ...counters, ...llm.counters() }, llm.kinds("blocked"));
    counters.failed = 1;
    // note 단계가 끝난 뒤(doneA=1) 이어 붙인 suggest에서 났으면 suggest 책 — 논문은 이미 suggest 큐에 있다(파일 머리).
    const noteDone = queue === "note" && counters.doneA === 1;
    const error = formatRunError(e);
    if (noteDone) await noteUnitSuccess(ctx.db, "note", t.id, ctx.log); // 노트 단계는 성공했다 — note의 연속 실패는 끊겼다
    await noteUnitFailure(ctx.db, noteDone ? "suggest" : queue, t.id, error, new Date(), ctx.log);
    ctx.log(`실패 ${t.id}: ${error} · 이 논문은 잠시 건너뛴다(실패가 반복될수록 간격이 2배씩 — [지금 실행]을 누르면 즉시)`);
    return finish("failed", error);
  }
}

// hasWork = countPaperQueue 1문장 — note·suggest는 cheapBacklog 잡(웹 상태 표가 렌더마다 부른다).
export const noteRunners: JobRunners = {
  hasWork: async (ctx) => countPaperQueue(ctx.db, "note", await unitSkipIds(ctx.db, "note", new Date(), { log: ctx.log })),
  runOne: (ctx) => runPaperUnit(ctx, "note"),
};

export const suggestRunners: JobRunners = {
  hasWork: async (ctx) => countPaperQueue(ctx.db, "suggest", await unitSkipIds(ctx.db, "suggest", new Date(), { log: ctx.log })),
  runOne: (ctx) => runPaperUnit(ctx, "suggest"),
};
