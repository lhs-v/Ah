// 인용 검증기 테스트 공용 시드(2026-10-04 인박스 스펙 §7) — PGlite 실DB. 논문 두 편(인용하는·서재) + citations 1행.
import { and, eq } from "drizzle-orm";
import { citations, papers } from "@/db/schema";
import type { TestDb } from "../helpers/db";
import { excerptHashOf, pairCheckKeyOf, type CitationTarget } from "@/verify/citation/select";
import type { CitationDecision, CitationVerdictKind } from "@/verify/citation/parse";

/** 쌍들 → 검증 대상(선별과 같은 모양 — 지금 행의 발췌 지문 동반. 행이 없으면 빈 발췌의 지문). */
export async function targetOf(db: TestDb, batchId: string, pairs: readonly SeededPair[]): Promise<CitationTarget> {
  const out = [];
  for (const p of pairs) {
    const [r] = await db.select({ signals: citations.signals }).from(citations)
      .where(and(eq(citations.citingId, p.citingId), eq(citations.citedId, p.citedId)));
    out.push({ ...p, excerptHash: excerptHashOf((r?.signals as Record<string, unknown> | undefined)?.excerpt) });
  }
  return { batchId, pairs: out };
}

/** 파서가 세웠을 판정 — 묶음 자리(1부터)와 그 쌍의 대조 키. */
export const decision = (target: CitationTarget, index: number, verdict: CitationVerdictKind, reason = "r"): CitationDecision =>
  ({ index, key: pairCheckKeyOf(target.pairs[index - 1]), verdict, reason });

export type SeededPair = { citingId: string; citedId: string };

let seq = 0;

/** 논문 한 편 — 제목·연도·arXiv(옵션). */
export async function seedPaperRow(db: TestDb, title: string, opts: { date?: string; arxivId?: string | null; venue?: string | null } = {}): Promise<string> {
  const [p] = await db.insert(papers).values({
    title, publicationDate: opts.date ?? "2020-01", arxivId: opts.arxivId ?? null, venue: opts.venue ?? null, status: "ready",
  }).returning({ id: papers.id });
  return p.id;
}

/** 인용 쌍 1행(기본 pending · 발췌·매칭 근거 동반). createdAt을 주면 선별 순서를 고정한다. */
export async function seedPair(
  db: TestDb,
  opts: {
    status?: "pending" | "auto" | "approved" | "rejected";
    signals?: Record<string, unknown>;
    createdAt?: Date;
    citingTitle?: string; citedTitle?: string;
  } = {},
): Promise<SeededPair> {
  seq++;
  const citingId = await seedPaperRow(db, opts.citingTitle ?? `citing-${seq}`, { date: "2023-01" });
  const citedId = await seedPaperRow(db, opts.citedTitle ?? `cited-${seq}`, { date: "2019-01" });
  await db.insert(citations).values({
    citingId, citedId, origin: "local", tier: "nominal", status: opts.status ?? "pending",
    signals: opts.signals ?? { matchKey: "fuzzy", excerpt: `[${seq}] Someone. Cited ${seq}. 2019.` },
    ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
  });
  return { citingId, citedId };
}
