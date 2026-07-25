/**
 * H-1 노트 러너 — dev 서버 없이 tsx로 직접 실행. Pass A→B를 논문당 연속 실행(§0).
 * 실행: `npm run notes:run`(기본 3편) · `npm run notes:run -- --limit 5` · `-- --paper <id>` · `-- --model sonnet`
 * 모델(§4b): 기본 = claude CLI 기본 모델(Opus). 한도 압박 시 --model sonnet 폴백.
 * claude -p는 stdin으로 프롬프트를 받는다(긴 프롬프트 — 인자 길이 한계 회피).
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

function log(msg: string) { console.log(`[note-run ${new Date().toISOString()}] ${msg}`); }

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
}

/** claude -p 호출 — stdin 프롬프트·stdout 텍스트. 실패는 throw(호출부가 논문 단위로 격리).
 *  Windows: claude는 npm 심(claude.cmd)이라 확장자 없는 execFile은 ENOENT, .cmd 직접 spawn은
 *  Node의 EINVAL 가드에 걸린다 — win32는 claude.cmd + shell 경유(인자가 고정 플래그뿐이라 안전). */
function claudeP(prompt: string, model: string | null): string {
  const args = ["-p"];
  if (model) args.push("--model", model);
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

    const model = arg("model"); // null이면 CLI 기본(Opus)
    const paperArg = arg("paper");
    const limit = paperArg ? 1 : Number(arg("limit") ?? 3);

    await recordRun(db, "notes", async () => {
      const targets = paperArg ? [{ id: paperArg, title: "(지정)" }] : await selectNoteTargets(db, limit);
      log(`대상 ${targets.length}편 (limit ${limit}${model ? `, model ${model}` : ""})`);
      let done = 0, failed = 0, deposited = 0, autoApplied = 0, skippedRejected = 0, skippedUnknown = 0;
      for (const t of targets) {
        try {
          const [p] = await db.select().from(papers).where(eq(papers.id, t.id));
          if (!p?.fullText) { log(`skip ${t.id} — fullText 없음`); continue; }
          const fact = await buildFactPackage(db, p.id);
          const context = buildPaperContext({ pages: p.pages as string[] | null, fullText: p.fullText });
          log(`Pass A: ${p.title}`);
          const rawA = claudeP(buildPassAPrompt({ title: p.title ?? "(무제)", context, fact }), model);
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
          const rawB = claudeP(buildPassBPrompt({ title: p.title ?? "(무제)", signals: a.signals, sectionsDigest: digest, system }), model);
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
        skippedRejected, skippedUnknown, model: model ?? "cli-default",
      };
    });
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
