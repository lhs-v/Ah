/**
 * H-1 노트 러너 — dev 서버 없이 tsx로 직접 실행. Pass A→B를 논문당 연속 실행(§0).
 * 실행: `npm run notes:run`(정책 limitPerRun 기본) · `npm run notes:run -- --limit 5` · `-- --paper <id>`
 *   · `-- --model sonnet` · `-- --effort high` · `-- --pass a|b|both`
 *
 * --pass(기본 both): 두 pass의 비용이 달라 따로 돌릴 수 있어야 한다.
 *   both = **두 큐 모두**(A 큐 = 논문당 A→B 연속, 남은 예산으로 B 큐 = B만)
 *   a = A 큐만(논문당 A만) · b = B 큐만 — **Pass A를 부르지 않고** 저장된 노트(sections·signals)로 B만.
 *   b가 필요한 이유: Pass B 프롬프트를 고쳤을 때 본문 전량을 다시 넣는 비싼 A까지 재생성하면
 *   검증 통과한 앵커를 버리게 된다. B의 입력은 이미 DB에 있으므로 그 노트로 B만 다시 돌린다.
 *   both이 두 큐를 다 도는 이유: 예약 작업과 /status '지금 실행'은 --pass를 넘기지 않으므로(=both)
 *   both이 A 큐만 보면 B 백로그를 사람이 손으로 `--pass b`를 쳐야만 비울 수 있다(예약이 반쪽이 된다).
 *   대상 배분·회차 예산·겹침 제외는 selectTargetsForMode 한 곳에서 판단한다(select-targets.ts).
 * 모델(§4b): 기본 = 정책 model(null이면 claude CLI 기본=Opus). 한도 압박 시 --model sonnet 폴백.
 * effort: 기본 = 정책 effort(null이면 --effort 미전달 = CLI 기본). low|medium|high|xhigh|max.
 * claude -p는 stdin으로 프롬프트를 받는다(긴 프롬프트 — 인자 길이 한계 회피).
 *
 * F-2: "언제 깨우나"(OS 고정 틱)와 "무엇을 할지"(정책 — DB note_run_policy 1행)를 분리.
 * 순서: 정책 로드(없으면 자동 초기화) → shouldRunNow 판정(false면 job_runs 기록 없이 조용히 종료)
 *   → runNowRequested 1회 소비 → 동시 실행 가드 → limit/model/effort(정책 기본·CLI 인자 우선)
 *   → 대상 0편이면 job_runs 기록 없이 종료 → recordRun으로 실행.
 * --limit/--model/--effort CLI 인자는 정책보다 우선(수동 디버깅 존중). 스케줄 Argument에는 인자를 넣지
 * 않아야 정책(웹 제어)이 유효하다(register-task.ps1 §Task4).
 */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { execFileSync } from "node:child_process";
import { desc, eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import { papers, jobRuns } from "@/db/schema";
import type { Db } from "@/db/client";
import { buildPaperContext } from "@/papers/context";
import { buildFactPackage, buildSystemPackage } from "@/notes/context-package";
import { buildPassAPrompt, buildPassBPrompt, buildSectionsDigest } from "@/notes/prompts";
import { ingestPassA, ingestPassB, type IngestPassBResult } from "@/notes/ingest-note";
import { selectTargetsForMode, type NoteTarget } from "@/notes/select-targets";
import { loadPassBInput, type PassBInput } from "@/notes/pass-b-input";
import { parsePassMode, type PassMode } from "@/notes/pass-mode";
import { parsePassAOutput } from "@/notes/types";
import { recordRun } from "@/ops/job-runs";
import { isNoteRunLocked } from "@/notes/note-run-guard";
import { shouldRunNow } from "@/notes/run-policy";
import { loadOrInitPolicy, consumeRunNow } from "@/notes/policy-store";
import { buildClaudeArgs, CLI_DEFAULT } from "@/notes/claude-args";

function log(msg: string) { console.log(`[note-run ${new Date().toISOString()}] ${msg}`); }

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
}

/** claude -p 호출 — stdin 프롬프트·stdout 텍스트. 실패는 throw(호출부가 논문 단위로 격리).
 *  Windows: claude는 npm 심(claude.cmd)이라 확장자 없는 execFile은 ENOENT, .cmd 직접 spawn은
 *  Node의 EINVAL 가드에 걸린다 — win32는 claude.cmd + shell 경유(인자가 고정 플래그뿐이라 안전). */
function claudeP(prompt: string, model: string | null, effort: string | null): string {
  const args = buildClaudeArgs(model, effort);
  const isWin = process.platform === "win32";
  return execFileSync(isWin ? "claude.cmd" : "claude", args, {
    input: prompt, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 15 * 60_000, shell: isWin,
  });
}

type PaperRow = { id: string; title: string | null; pages: string[] | null; fullText: string | null };
type RunOpts = { model: string | null; effort: string | null };

/** Pass A — 본문 전량 투입 → 노트 저장(비싼 쪽). 반환값이 곧 Pass B 입력이라 `both`는 그대로 이어 쓴다.
 *  요약은 buildSectionsDigest로 만든다 — `--pass b`가 저장된 노트에서 복원할 때와 같은 함수(입력 동일 보장). */
async function runPassA(db: Db, p: PaperRow, opts: RunOpts): Promise<PassBInput> {
  const fact = await buildFactPackage(db, p.id);
  const context = buildPaperContext({ pages: p.pages, fullText: p.fullText });
  log(`Pass A: ${p.title}`);
  const rawA = claudeP(buildPassAPrompt({ title: p.title ?? "(무제)", context, fact }), opts.model, opts.effort);
  const system = await buildSystemPackage(db, p.id);
  await ingestPassA(db, p.id, rawA, {
    model: opts.model ?? CLI_DEFAULT,
    effort: opts.effort ?? CLI_DEFAULT, // model과 같은 센티널 — null(=--effort 미전달)도 "그때의 선택"으로 남긴다
    contextSnapshot: { areaSlugs: system.areas.map((a) => a.slug), taskCount: system.taskSlugs.length, conceptCount: system.conceptSlugs.length },
  });
  const a = parsePassAOutput(rawA);
  return { signals: a.signals, sectionsDigest: buildSectionsDigest(a.sections) };
}

/** Pass B — 노트 요약+신호로 분류 제안(싼 쪽). 체계 목록은 여기서 다시 읽는다: `--pass b`엔 A가 없고,
 *  `both`에서도 A 직후와 값이 같다(A는 tasks/methods/inbox를 건드리지 않는다) — 쿼리 1회 비용으로 pass 독립. */
async function runPassB(db: Db, p: PaperRow, input: PassBInput, opts: RunOpts): Promise<IngestPassBResult> {
  const system = await buildSystemPackage(db, p.id);
  log(`Pass B: ${p.title}`);
  const rawB = claudeP(
    buildPassBPrompt({ title: p.title ?? "(무제)", signals: input.signals, sectionsDigest: input.sectionsDigest, system }),
    opts.model, opts.effort,
  );
  return ingestPassB(db, p.id, rawB); // 성공 시 passBVersion 기록도 여기서(ingest-note.ts)
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL 없음 — --env-file=.env.local 확인");
  const sql = postgres(url, { max: 2, idle_timeout: 10 });
  const db = drizzle(sql, { schema }) as unknown as Db;
  try {
    const force = process.argv.includes("--force");

    // 1. 정책 로드(없으면 DEFAULT_POLICY로 upsert 후 사용 — 최초 실행 자동 초기화).
    const policy = await loadOrInitPolicy(db);

    // 2. 판정 — false면 job_runs 기록 없이 조용히 종료(빈 이력 방지·구독 소모 0).
    const decision = shouldRunNow(policy, new Date());
    if (!decision.run) {
      log(`실행 안 함 — ${decision.reason ?? "미상"}`);
      process.exit(0);
    }

    // 3. runNowRequested 1회 소비 — 실행 실패해도 재소비 방지(먼저 내려둔다).
    if (policy.runNowRequested) {
      await consumeRunNow(db);
      log(`runNowRequested 소비(false로 갱신) — 창 무시하고 지금 실행`);
    }

    // 4. 동시 실행 가드(기존 그대로).
    const [last] = await db
      .select({ startedAt: jobRuns.startedAt, finishedAt: jobRuns.finishedAt })
      .from(jobRuns)
      .where(eq(jobRuns.job, "notes"))
      .orderBy(desc(jobRuns.startedAt))
      .limit(1);
    if (!force && isNoteRunLocked(last ?? null, new Date())) {
      log(`이미 실행 중(미완 실행 감지) — 중단(--force로 우회 가능)`);
      process.exit(0);
    }

    // 5. limit·model·effort는 정책값이 기본, CLI 인자가 있으면 인자 우선(수동 디버깅 존중).
    const modelArg = arg("model");
    const model = modelArg ?? policy.model; // null이면 CLI 기본(Opus)
    const effortArg = arg("effort");
    const effort = effortArg ?? policy.effort; // null이면 --effort를 아예 넘기지 않음(CLI 기본)
    const paperArg = arg("paper");
    const limitArg = arg("limit");
    const limit = paperArg ? 1 : Number(limitArg ?? policy.limitPerRun);
    const mode: PassMode = parsePassMode(arg("pass")); // 잘못된 값이면 throw — 아무 pass도 돌지 않는다

    // 6. 대상 산정 — 0편이면 job_runs 기록 없이 종료(백로그 소진 후 빈 이력 방지).
    //    큐 배분·예산·겹침 제외는 selectTargetsForMode가 판단한다(여기선 --paper 지정만 우회).
    //    --paper는 지정한 1편에 mode 그대로 적용: b면 B 큐 자리, 그 외는 A 큐 자리(both = A→B).
    const forced: NoteTarget[] = paperArg ? [{ id: paperArg, title: "(지정)" }] : [];
    const { aTargets, bTargets } = paperArg
      ? { aTargets: mode === "b" ? [] : forced, bTargets: mode === "b" ? forced : [] }
      : await selectTargetsForMode(db, mode, limit);

    // 큐마다 도는 pass가 다르다: A 큐는 mode a면 A만·그 외 A→B, B 큐는 언제나 B만.
    const aPasses = mode === "a" ? ("a" as const) : ("ab" as const);
    const jobs: { t: NoteTarget; passes: "a" | "ab" | "b" }[] = [
      ...aTargets.map((t) => ({ t, passes: aPasses })),
      ...bTargets.map((t) => ({ t, passes: "b" as const })),
    ];
    if (jobs.length === 0) {
      log(`대상 0편 — 종료(이력 기록 없음)`);
      process.exit(0);
    }

    // 7. 그 외는 기존대로 recordRun 래핑.
    await recordRun(db, "notes", async () => {
      log(`대상 ${jobs.length}편 (pass ${mode} — A 큐 ${aTargets.length}편·B 큐 ${bTargets.length}편,`
        + ` limit ${limit}${model ? `, model ${model}` : ""}${effort ? `, effort ${effort}` : ""})`);
      const opts: RunOpts = { model, effort };
      // doneA/doneB를 나눠 센다 — 합계만 남기면 "B 백로그가 줄고 있나"를 이력으로 못 답한다.
      let doneA = 0, doneB = 0, failed = 0, deposited = 0, autoApplied = 0, skippedRejected = 0, skippedUnknown = 0;
      for (const { t, passes } of jobs) {
        try {
          const [p] = await db.select().from(papers).where(eq(papers.id, t.id));
          if (!p?.fullText) { log(`skip ${t.id} — fullText 없음`); continue; }
          if (passes === "a") { // A만 — 노트만 갱신하고 분류 제안은 다음 `--pass b`에 맡긴다
            await runPassA(db, p, opts);
            doneA++;
            log(`완료(Pass A만) ${p.title}`);
            continue;
          }
          // b는 저장된 노트에서 B 입력을 복원(A 미호출·구독 소모 절반), ab는 A를 돌려 그 산출을 그대로 쓴다.
          const input = passes === "b" ? await loadPassBInput(db, p.id) : await runPassA(db, p, opts);
          if (!input) { log(`skip ${t.id} — 노트 없음(Pass A를 먼저 돌려야 한다)`); continue; }
          const passB = await runPassB(db, p, input, opts);
          deposited += passB.deposited;
          autoApplied += passB.autoApplied;
          skippedUnknown += passB.skippedUnknown;
          skippedRejected += passB.skippedRejected;
          if (passes === "b") doneB++; else doneA++;
          log(`완료 ${p.title} — 적립 ${passB.deposited}건·자동연결 ${passB.autoApplied}건`
            + `${passB.skippedUnknown > 0 ? `·미존재 slug 드롭 ${passB.skippedUnknown}건` : ""}`
            + `${passB.skippedRejected > 0 ? `·거절/pending 스킵 ${passB.skippedRejected}건` : ""}`);
        } catch (e) {
          failed++;
          log(`실패 ${t.id}: ${(e instanceof Error ? e.message : String(e)).slice(0, 300)}`); // 논문 단위 격리 — 다음으로
        }
      }
      return {
        targets: jobs.length, done: doneA + doneB, failed, pass: mode,
        targetsA: aTargets.length, targetsB: bTargets.length, doneA, doneB,
        deposited, autoApplied,
        skippedRejected, skippedUnknown, model: model ?? CLI_DEFAULT, effort: effort ?? CLI_DEFAULT,
      };
    });
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
