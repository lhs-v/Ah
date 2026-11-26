/** 변경 소식(§9 소비자, 07-18) — 방출 규칙·임계의 단일 원천. 방출은 best-effort 로그:
 * 실패해도 본 작업(수확)은 계속돼야 하므로 emit은 절대 throw하지 않는다. */
import { and, desc, gte, eq, notInArray, sql } from "drizzle-orm";
import { paperCitationHistory, paperEvents, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { newlyRisingOf, VELOCITY_WINDOW_DAYS, type CitationObservation } from "@/graph/citation-velocity";

export type PaperEventKind = "venue_change" | "citation_surge" | "rank_change" | "citation_milestone";

/** 종류의 화면 말 — /status 변경 소식 거르기·줄 머리가 읽는 한 벌(2026-11-26). 같은 일을 홈 스포트라이트는 "인용 급증"·"기록 갱신"이라 부른다
 *  (spotlight/kinds.ts — 같은 말을 쓴다). 순서 = 거르기 칩 순서(드문 큰 소식 먼저: 기록 갱신 → 인용 급증 → 게재 → 순위). */
export const PAPER_EVENT_KIND_LABEL: Record<PaperEventKind, string> = {
  citation_milestone: "기록 갱신", citation_surge: "인용 급증", venue_change: "게재", rank_change: "순위",
};
export const PAPER_EVENT_KIND_ORDER = Object.keys(PAPER_EVENT_KIND_LABEL) as PaperEventKind[];

/** 백필 소음 게이트 — 신규 업로드의 첫 라벨은 뉴스가 아니다. 오래된 논문의 전환이 뉴스다. */
export const NEWS_MIN_PAPER_AGE_DAYS = 7;

/** 피인용 기록 갱신 문턱(홈 스포트라이트 스펙 §3 citation_milestone) — 오름차순. 카드 크기는 문턱 자릿수다. */
export const CITATION_MILESTONES = [1_000, 5_000, 10_000, 50_000, 100_000, 500_000, 1_000_000] as const;

/** 이전 값 < 문턱 ≤ 새 값인 **가장 큰** 문턱 하나(한 번에 여러 문턱을 넘어도 소식은 하나). 첫 관측(prev null)·하락·변화 없음은 null.
 *  이전 값 0 이하도 첫 관측과 같이 null — S2가 일시적으로 0을 주었다가 복원되면 0 → 원래 값이 문턱 "통과"로 보인다. */
export function crossedMilestone(prev: number | null, next: number | null): number | null {
  if (prev == null || prev <= 0 || next == null || next <= prev) return null;
  let hit: number | null = null;
  for (const t of CITATION_MILESTONES) if (prev < t && t <= next) hit = t;
  return hit;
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
  } catch (e) {
    // best-effort — 소식 유실은 수확 실패보다 낫다. 단 무음은 금지(07-18 리뷰:
    // 테이블 부재·풀 고갈로 기능 전체가 죽어도 신호 0이 되는 함정) — 한 줄은 남긴다.
    console.warn(`[paper-events] 방출 실패(${ev.kind}): ${String(e).slice(0, 120)}`);
  }
}

/** 인용 급증 소식의 이력 신선도 — 가장 늦은 관측이 이보다 오래되었으면 판정하지 않는다(스냅숏이 사흘마다 — 멈춘 이력의 옛 급증을 창마다 다시 내지 않게). */
export const RISE_NEWS_FRESH_DAYS = 7;

/**
 * 인용 급증 소식 방출(2026-11-25 사용자 "둘 다 개선해줘" — 지도 혜성과 한 규칙, 지도 UX 스펙 §11.7): 지도에 선 논문(map_status active) 중
 * **방금 혜성이 된** 논문(citation-velocity newlyRisingOf — 혜성 기준 comet-rise isRising)마다 한 줄. 같은 논문은 창(28일)에 한 번 — 문턱 언저리를
 * 들락거려도 되풀이되지 않는다. 예전 규칙(재수확 때 Δ≥100 ∨ (Δ≥30 ∧ 10%))은 걷었다: 큰 논문의 평소 누적을 급증이라 하고(GPT-4 +1.7%) 지도 혜성과
 * 28일에 8편만 겹쳤으며, 재수확이 뒤 단계에서 실패하면 옛 값과 다시 비교해 같은 논문을 되풀이했다(CPC 6일에 4번).
 * 인용 수 스냅숏 회차 끝(jobs/runners/harvest.ts citations.snapshot — 이력 점이 새로 찍히는 자리)에서 부른다. 낸 수를 돌려준다. 던지지 않는다.
 */
export async function emitCitationRiseNews(db: Db, now: Date = new Date()): Promise<number> {
  try {
    const day = 86_400_000;
    const rows = await db.select({ id: papers.id, title: papers.title, citationCount: papers.citationCount })
      .from(papers).where(eq(papers.mapStatus, "active"));
    if (rows.length === 0) return 0;
    // 지금 창과 "마지막 날을 뺀" 창을 둘 다 재려면 창 두 개 남짓의 이력이면 된다.
    const hist = await db.select({ paperId: paperCitationHistory.paperId, observedAt: paperCitationHistory.observedAt, citationCount: paperCitationHistory.citationCount })
      .from(paperCitationHistory).where(gte(paperCitationHistory.observedAt, new Date(now.getTime() - 3 * VELOCITY_WINDOW_DAYS * day)));
    const byPaper = new Map<string, CitationObservation[]>();
    for (const h of hist) {
      const arr = byPaper.get(h.paperId) ?? [];
      arr.push({ observedAt: h.observedAt, citationCount: h.citationCount });
      byPaper.set(h.paperId, arr);
    }
    const recent = new Set((await db.select({ paperId: paperEvents.paperId }).from(paperEvents)
      .where(and(eq(paperEvents.kind, "citation_surge"), gte(paperEvents.createdAt, new Date(now.getTime() - VELOCITY_WINDOW_DAYS * day)))))
      .map((r) => r.paperId));
    let emitted = 0;
    for (const p of rows) {
      const obs = byPaper.get(p.id);
      if (!obs || recent.has(p.id)) continue;
      if (now.getTime() - Math.max(...obs.map((o) => o.observedAt.getTime())) > RISE_NEWS_FRESH_DAYS * day) continue;
      const hit = newlyRisingOf(obs, p.citationCount);
      if (!hit) continue;
      const perWeek = Math.round(hit.perWeek);
      await emitPaperEvent(db, {
        paperId: p.id,
        kind: "citation_surge",
        title: `${p.title ?? "논문"} — 인용이 제 규모보다 빨리 는다: ${hit.from.citationCount.toLocaleString()}→${hit.to.citationCount.toLocaleString()} (주 +${perWeek.toLocaleString()})`,
        detail: {
          from: hit.from.citationCount, to: hit.to.citationCount,
          fromAt: hit.from.observedAt.toISOString(), toAt: hit.to.observedAt.toISOString(),
          perWeek: Math.round(hit.perWeek * 10) / 10, growth: Math.round(hit.growth * 1000) / 1000,
        },
      });
      emitted++;
    }
    return emitted;
  } catch (e) {
    console.warn(`[paper-events] 인용 급증 판정 실패: ${String(e).slice(0, 120)}`);
    return 0;
  }
}

/** 기록 갱신 고수위 — 이 논문에 이미 낸 가장 큰 문턱(detail.threshold). S2 수치가 문턱 아래로 내려갔다 복원되면 같은 문턱을
 *  다시 넘는데, 그것은 새 기록이 아니다(급증 고수위와 같은 판단). 이력이 없으면 null.
 *  막는 것은 **이 코드가 이미 낸 문턱**의 재통과뿐이다. 방출 도입 전에 이미 넘은 문턱(이력 0행)은 하락 후 복원되면 한 번 낸다 —
 *  알려진 한계(지난 값을 따로 남기지 않으므로 그 사실을 알 길이 없다). */
export async function citationMilestoneHighWater(db: Db, paperId: string): Promise<number | null> {
  const [row] = await db
    .select({ m: sql<number | null>`max((${paperEvents.detail}->>'threshold')::int)` })
    .from(paperEvents)
    .where(and(eq(paperEvents.paperId, paperId), eq(paperEvents.kind, "citation_milestone")));
  return row?.m ?? null;
}

export type RecentEvent = { id: string; paperId: string; paperTitle: string; kind: PaperEventKind; title: string; createdAt: Date };

/** /status 변경 소식 목록용 최근 이벤트(기본 14일·8건). 홈은 2026-10-02부터 스포트라이트(src/spotlight)가 같은 표를 읽는다.
 *  absorbed_duplicate(중복 흡수 알림 — 인박스 여정의 몫, 닫기 UI가 따로 있다)는 변경 소식이 아니라 질의에서 뺀다(홈 스포트라이트
 *  스펙 §1 — 섞이면 "이미 있는 논문이라 흡수했습니다"가 소식으로 나온다). spotlight/run.ts의 탐침과 같은 술어다.
 *  그래서 남는 kind는 PaperEventKind뿐이다(아래 단언이 거짓이 아니다). */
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
    .where(and(gte(paperEvents.createdAt, since), notInArray(paperEvents.kind, ["absorbed_duplicate"])))
    .orderBy(desc(paperEvents.createdAt))
    .limit(limit);
  return rows.map((r) => ({ ...r, paperTitle: r.paperTitle ?? "(무제)", kind: r.kind as PaperEventKind }));
}

/** loadRecentEvents와 같은 술어(최근 days일 · 흡수 알림 제외 · 논문이 있는 행)의 전체 건수 — /status "모두 보기 N →"와
 *  /status/events 머리의 N. 목록이 상한(limit)에서 잘려도 몇 건 중 몇 건인지 말하려고 따로 센다.
 *  이름을 옛 홈 배너 건수 함수와 달리 둔 이유: 그 이름은 은퇴 등록돼 있다(tests/jobs/retired-names.test.ts — 되살리지 않는다). */
export async function countEventsInWindow(db: Db, days = 14): Promise<number> {
  const since = new Date(Date.now() - days * 86_400_000);
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(paperEvents)
    .innerJoin(papers, eq(papers.id, paperEvents.paperId))
    .where(and(gte(paperEvents.createdAt, since), notInArray(paperEvents.kind, ["absorbed_duplicate"])));
  return row?.n ?? 0;
}
