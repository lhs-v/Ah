/**
 * 옛 사이클의 pending 개념 제안(classify_inbox note_concept_link)을 개념 층 §2.1 자동 승인 3갈래로
 * **소급** 처리한다(2026-09-20 사용자 결정 "처리해줘").
 *
 * 왜 필요한가: 개념 층 사이클이 정리 카드를 없앴으므로 그 전에 쌓인 pending 행은 어느 화면에도
 * 안 뜨고 아무도 승인하지 않는 죽은 대기열이 됐다(실측 277행·논문 95편·slug 240종). 새 인입은
 * `ingestSuggestions`가 같은 3갈래를 타므로, 옛 행에도 같은 규칙을 한 번 적용하면 어휘가 한 벌이 된다.
 *
 * 무엇을 하나(행마다): autoApproveConcept(논문명 거절 / Jaccard ≥0.6 fold / 생성 + 링크) → 새 원장
 * 행이 reason·quotes·paperId를 그대로 물려받으므로 **옛 pending 행은 삭제**한다(같은 사실이 두 행에
 * 남으면 계보 로더·거절 피드가 이중으로 센다). LLM 호출은 없다(전부 규칙).
 *
 * --dry-run(기본): 쓰기 0 — 갈래 분포만 센다(fold는 같은 함수의 문턱으로 흉내). --apply: 실제 처리.
 * --retire-unclassified: 생산자가 사라진 unclassified_paper pending을 rejected(retired_kind)로 닫는다.
 */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { and, eq, sql } from "drizzle-orm";
import * as schema from "@/db/schema";
import { classifyInbox, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { PG_CONNECTION } from "@/db/pg-options";
import { autoApproveConcept, AUTO_FOLD_MIN_SCORE, loadActiveConcepts } from "@/notes/auto-approve";
import { topSimilarConcept } from "@/notes/similar-concepts";
import { looksLikePaperName } from "@/journey/paper-name";

type Payload = { slug: string; reason?: string; quotes?: string[]; paperId: string };

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL 없음(.env.local)");
  const apply = process.argv.includes("--apply");
  const retire = process.argv.includes("--retire-unclassified");
  const sqlc = postgres(url, { max: 1, idle_timeout: 10, connection: PG_CONNECTION });
  const db = drizzle(sqlc, { schema }) as unknown as Db;

  const rows = await db
    .select({ id: classifyInbox.id, payload: classifyInbox.payload, createdAt: classifyInbox.createdAt })
    .from(classifyInbox)
    .where(and(eq(classifyInbox.kind, "note_concept_link"), eq(classifyInbox.status, "pending")))
    .orderBy(classifyInbox.createdAt);
  console.log(`pending 개념 제안 ${rows.length}행 (${apply ? "APPLY" : "DRY-RUN"})`);

  const titles = new Map<string, string | null>();
  for (const r of await db.select({ id: papers.id, title: papers.title }).from(papers)) titles.set(r.id, r.title);

  let existing = await loadActiveConcepts(db);
  const tally: Record<string, number> = {};
  const bump = (k: string) => { tally[k] = (tally[k] ?? 0) + 1; };
  const samples: Record<string, string[]> = {};
  const sample = (k: string, s: string) => { (samples[k] ??= []).length < 6 && samples[k].push(s); };

  for (const r of rows) {
    const p = r.payload as Payload;
    if (!p?.slug || !p?.paperId) { bump("skipped_malformed"); continue; }
    const title = titles.get(p.paperId) ?? null;
    if (!apply) {
      if (looksLikePaperName(p.slug, title)) { bump("rejected_paper_name"); sample("rejected_paper_name", `${p.slug} ← ${title}`); continue; }
      const top = topSimilarConcept(p.slug, existing);
      if (top && top.score >= AUTO_FOLD_MIN_SCORE) { bump("folded"); sample("folded", `${p.slug} → ${top.slug} (${top.score.toFixed(2)})`); continue; }
      bump("created"); sample("created", p.slug);
      // 같은 배치의 뒤 행이 이 slug를 fold 대상으로 볼 수 있게 스냅숏에 얹는다(apply 때의 재로드와 동형).
      existing = [...existing, { slug: p.slug, name: p.slug, aliases: [] }];
      continue;
    }
    const out = await autoApproveConcept(db, {
      paperId: p.paperId, paperTitle: title, slug: p.slug,
      reason: p.reason ?? "", quotes: Array.isArray(p.quotes) ? p.quotes : [], existing,
    });
    bump(out.kind + (out.kind === "folded" && !out.ledgered ? "(재현)" : ""));
    if (out.kind === "folded") sample("folded", `${p.slug} → ${out.methodId.slice(0, 8)} (${out.score.toFixed(2)})`);
    if (out.kind === "created") { sample("created", p.slug); existing = await loadActiveConcepts(db); }
    if (out.kind.startsWith("rejected")) sample(out.kind, `${p.slug} ← ${title}`);
    // 옛 pending 행은 새 원장 행이 대신한다 — 남겨 두면 같은 (paperId, slug)가 두 행.
    await db.delete(classifyInbox).where(eq(classifyInbox.id, r.id));
  }

  if (retire) {
    const res = await db.execute(sql`
      update classify_inbox
         set status = 'rejected', payload = payload || '{"rejectReason":"retired_kind"}'::jsonb
       where kind = 'unclassified_paper' and status = 'pending'`);
    console.log(`unclassified_paper pending → rejected(retired_kind): ${(res as unknown as { count?: number }).count ?? "?"}행`);
  }

  console.log("분포:", JSON.stringify(tally));
  for (const [k, v] of Object.entries(samples)) console.log(`  ${k}: ${v.join(" · ")}`);
  await sqlc.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
