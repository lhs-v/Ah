/**
 * H-1 노트 러너 — dev 서버 없이 tsx로 직접 실행. Pass A→B를 논문당 연속 실행(§0).
 * 실행: `npm run notes:run`(정책 limitPerRun 기본) · `npm run notes:run -- --limit 5` · `-- --paper <id>`
 *   · `-- --model sonnet` · `-- --effort high`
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
import { buildPassAPrompt, buildPassBPrompt } from "@/notes/prompts";
import { ingestPassA, ingestPassB } from "@/notes/ingest-note";
import { selectNoteTargets } from "@/notes/select-targets";
import { NOTE_SECTIONS, parsePassAOutput } from "@/notes/types";
import { recordRun } from "@/ops/job-runs";
import { isNoteRunLocked } from "@/notes/note-run-guard";
import { shouldRunNow } from "@/notes/run-policy";
import { loadOrInitPolicy, consumeRunNow } from "@/notes/policy-store";
import { buildClaudeArgs } from "@/notes/claude-args";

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

    // 6. 대상 산정 — 0편이면 job_runs 기록 없이 종료(백로그 소진 후 빈 이력 방지).
    const targets = paperArg ? [{ id: paperArg, title: "(지정)" }] : await selectNoteTargets(db, limit);
    if (targets.length === 0) {
      log(`대상 0편 — 종료(이력 기록 없음)`);
      process.exit(0);
    }

    // 7. 그 외는 기존대로 recordRun 래핑.
    await recordRun(db, "notes", async () => {
      log(`대상 ${targets.length}편 (limit ${limit}${model ? `, model ${model}` : ""}${effort ? `, effort ${effort}` : ""})`);
      let done = 0, failed = 0, deposited = 0, autoApplied = 0, skippedRejected = 0, skippedUnknown = 0;
      for (const t of targets) {
        try {
          const [p] = await db.select().from(papers).where(eq(papers.id, t.id));
          if (!p?.fullText) { log(`skip ${t.id} — fullText 없음`); continue; }
          const fact = await buildFactPackage(db, p.id);
          const context = buildPaperContext({ pages: p.pages as string[] | null, fullText: p.fullText });
          log(`Pass A: ${p.title}`);
          const rawA = claudeP(buildPassAPrompt({ title: p.title ?? "(무제)", context, fact }), model, effort);
          const system = await buildSystemPackage(db, p.id);
          await ingestPassA(db, p.id, rawA, {
            model: model ?? "cli-default",
            contextSnapshot: { areaSlugs: system.areas.map((a) => a.slug), taskCount: system.taskSlugs.length, conceptCount: system.conceptSlugs.length },
          });
          // Pass B — A 출력(신호+요약)을 입력으로 같은 배치 연속(§0). 요약 = 섹션별 첫 200자.
          const a = parsePassAOutput(rawA);
          const digest = NOTE_SECTIONS
            .map((s) => ({ s, sec: a.sections[s.key] }))
            .filter(({ sec }) => sec.status !== "na")
            .map(({ s, sec }) => `## ${s.label}\n${sec.md.slice(0, 200)}`)
            .join("\n");
          log(`Pass B: ${p.title}`);
          const rawB = claudeP(buildPassBPrompt({ title: p.title ?? "(무제)", signals: a.signals, sectionsDigest: digest, system }), model, effort);
          const passB = await ingestPassB(db, p.id, rawB);
          deposited += passB.deposited;
          autoApplied += passB.autoApplied;
          skippedUnknown += passB.skippedUnknown;
          skippedRejected += passB.skippedRejected;
          done++;
          log(`완료 ${p.title} — 적립 ${passB.deposited}건·자동연결 ${passB.autoApplied}건`
            + `${passB.skippedUnknown > 0 ? `·미존재 slug 드롭 ${passB.skippedUnknown}건` : ""}`
            + `${passB.skippedRejected > 0 ? `·거절/pending 스킵 ${passB.skippedRejected}건` : ""}`);
        } catch (e) {
          failed++;
          log(`실패 ${t.id}: ${(e instanceof Error ? e.message : String(e)).slice(0, 300)}`); // 논문 단위 격리 — 다음으로
        }
      }
      return {
        targets: targets.length, done, failed, deposited, autoApplied,
        skippedRejected, skippedUnknown, model: model ?? "cli-default", effort: effort ?? "cli-default",
      };
    });
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
