/**
 * 관측 배너의 초기 값(스펙 §3.1 · 결정 H2 "배너는 **자리 예약**").
 *
 * 계약은 `{big, lines, grid}` 하나로 고정하고, **무엇을 보여줄지는 여기서만 정한다** —
 * ObservationBanner는 값의 의미를 모른다(지배 지표 선정·피드 순위·관련도 가중은 스펙 §5 이월).
 * 지표를 갈아치울 때 고치는 파일이 하나라는 것이 이 분리의 전부다.
 *
 * 초기 지표(RealtimeEventWorld `paintStats` 계승 — 지배 숫자 하나 + 문장 몇 줄 + 한 양의 격자):
 *   big  = 이번 주(7일) 생성된 정리 노트 수
 *   lines= 논문 총수·이번 주 도착 / 변경 소식(14일) / 정리 대기 — **0인 항목은 쓰지 않는다**
 *          (현행 상태줄 규약: 없는 것을 0으로 말하면 화면이 할 일을 지어낸다)
 *   grid = 최근 26주 일별 **도착 편수**(한 양) + 그날 도착분에 노트가 붙었는지(done 점)
 */
import { count, gte, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, paperNotes } from "@/db/schema";
import { countRecentEvents } from "@/events/paper-events";
import { buildArrivalGrid, dayKey, type ArrivalGrid } from "./arrival-grid";
import { BANNER_MAX_LINES, GRID_WEEKS } from "./home-scale";

export type BannerBig = { value: number; unit: string; label: string };
export type BannerData = { big: BannerBig; lines: string[]; grid: ArrivalGrid };

const DAY_MS = 86_400_000;
const WEEK_DAYS = 7;
const NEWS_DAYS = 14;

/**
 * `remaining`(정리 대기 편수)은 **인자**다 — 홈은 이미 여정 큐를 한 번 읽는다(loadHomeData).
 * 여기서 다시 loadJourneyQueue를 부르면 같은 화면이 같은 큐를 두 번 계산한다. 인자를 안 주면
 * 그 줄이 없을 뿐 나머지는 그대로다(배너는 어느 줄이 빠져도 서는 형태다).
 */
export async function loadBannerData(db: Db, remaining = 0, now: Date = new Date()): Promise<BannerData> {
  const weekAgo = new Date(now.getTime() - WEEK_DAYS * DAY_MS);
  const windowStart = new Date(now.getTime() - (GRID_WEEKS * 7 - 1) * DAY_MS);

  const [noteRow] = await db.select({ n: count() }).from(paperNotes).where(gte(paperNotes.createdAt, weekAgo));

  // 격자 재료: 창 안 도착분만(182일). 노트 유무는 **도착일** 기준으로 접는다 —
  // "그날 들어온 것 중 읽어낸 편이 있는가"가 격자 점의 뜻이다(노트를 쓴 날이 아니다).
  const arrivals = await db
    .select({ createdAt: papers.createdAt, hasNote: sql<boolean>`${paperNotes.paperId} is not null` })
    .from(papers)
    .leftJoin(paperNotes, sql`${paperNotes.paperId} = ${papers.id}`)
    .where(gte(papers.createdAt, windowStart));
  const noteDays = new Set<string>();
  for (const a of arrivals) if (a.hasNote === true) noteDays.add(dayKey(a.createdAt));

  const [totalRow] = await db.select({ n: count() }).from(papers);
  const [weekRow] = await db.select({ n: count() }).from(papers).where(gte(papers.createdAt, weekAgo));
  const newsCount = await countRecentEvents(db, NEWS_DAYS);

  const total = Number(totalRow?.n ?? 0);
  const weekNew = Number(weekRow?.n ?? 0);
  const lines = [
    `논문 ${total}편${weekNew > 0 ? ` · 이번 주 +${weekNew}` : ""}`,
    ...(newsCount > 0 ? [`변경 소식 ${newsCount}건(최근 ${NEWS_DAYS / 7}주)`] : []),
    ...(remaining > 0 ? [`정리 대기 ${remaining}편`] : []),
  ].slice(0, BANNER_MAX_LINES);

  return {
    big: { value: Number(noteRow?.n ?? 0), unit: "편", label: "이번 주 정리 노트" },
    lines,
    grid: buildArrivalGrid(arrivals.map((a) => a.createdAt), noteDays, now),
  };
}
