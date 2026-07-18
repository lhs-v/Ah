/** 변경 소식(§9 소비자, 07-18) — 방출 규칙·임계의 단일 원천. 방출은 best-effort 로그:
 * 실패해도 본 작업(수확)은 계속돼야 하므로 emit은 절대 throw하지 않는다. */
import { desc, gte, eq } from "drizzle-orm";
import { paperEvents, papers } from "@/db/schema";
import type { Db } from "@/db/client";

export type PaperEventKind = "venue_change" | "citation_surge" | "rank_change";

/** 백필 소음 게이트 — 신규 업로드의 첫 라벨은 뉴스가 아니다. 오래된 논문의 전환이 뉴스다. */
export const NEWS_MIN_PAPER_AGE_DAYS = 7;

/** 피인용 급증 판정(주간 재수확 시점 비교): Δ≥100 ∨ (Δ≥30 ∧ Δ/prev≥10%). 첫 관측(prev null)은 비방출. */
export function isCitationSurge(prev: number | null, next: number | null): boolean {
  if (prev == null || next == null) return false;
  const delta = next - prev;
  if (delta >= 100) return true;
  return delta >= 30 && prev > 0 && delta / prev >= 0.1;
}

export function paperOlderThan(createdAt: Date | null, days: number, now: Date = new Date()): boolean {
  if (!createdAt) return false;
  return now.getTime() - createdAt.getTime() >= days * 86_400_000;
}

/** 방출 — 절대 throw하지 않는다(수확 경로의 부가물). */
export async function emitPaperEvent(
  db: Db,
  ev: { paperId: string; kind: PaperEventKind; title: string; detail?: Record<string, unknown> },
): Promise<void> {
  try {
    await db.insert(paperEvents).values({ paperId: ev.paperId, kind: ev.kind, title: ev.title, detail: ev.detail ?? null });
  } catch {
    // best-effort — 소식 유실은 수확 실패보다 낫다
  }
}

export type RecentEvent = { id: string; paperId: string; paperTitle: string; kind: PaperEventKind; title: string; createdAt: Date };

/** 홈 소식 카드용 최근 이벤트(기본 14일·8건). */
export async function loadRecentEvents(db: Db, days = 14, limit = 8): Promise<RecentEvent[]> {
  const since = new Date(Date.now() - days * 86_400_000);
  const rows = await db
    .select({
      id: paperEvents.id,
      paperId: paperEvents.paperId,
      paperTitle: papers.title,
      kind: paperEvents.kind,
      title: paperEvents.title,
      createdAt: paperEvents.createdAt,
    })
    .from(paperEvents)
    .innerJoin(papers, eq(papers.id, paperEvents.paperId))
    .where(gte(paperEvents.createdAt, since))
    .orderBy(desc(paperEvents.createdAt))
    .limit(limit);
  return rows.map((r) => ({ ...r, paperTitle: r.paperTitle ?? "(무제)", kind: r.kind as PaperEventKind }));
}
