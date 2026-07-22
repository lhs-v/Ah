// 읽기 큐 중심 미니멀 관제탑 홈(G-2c §4, G-1 결정) — "특징 키 하나" 원칙.
//   1차 화면: ⌘K 진입 힌트 1줄 + 읽기 큐(키 — 도착·이어읽기 흡수) + 오늘의 하늘(시그니처 비주얼).
//   2차 행(접이식 1개): 다음 읽기·회고·Area 그리드·출처 이동·변경 소식·수집 후보·최근·인박스 —
//   삭제가 아니라 강등(데이터 파이프 유지). 위젯 총수 9→3. 운영 총량은 nav 뱃지(W2-2 합산)가 담당.

import { desc } from "drizzle-orm";
import { db } from "@/db/client";
import { papers, venues } from "@/db/schema";
import { loadHomeData } from "./home/home-data";
import { loadVenueShift } from "@/insights/venue-shift";
import { loadRecentEvents } from "@/events/paper-events";
import ReadingQueue from "./home/reading-queue";
import Sky from "./home/sky";
import SearchHint from "./home/search-hint";
import SecondaryRow from "./home/secondary-row";

export const dynamic = "force-dynamic";

export default async function Home() {
  const home = await loadHomeData(db);
  // §9 소비자 — 출처 이동(venue 정본 집계)·변경 소식(paper_events 최근 14일).
  const venueShift = await loadVenueShift(db);
  const recentEvents = await loadRecentEvents(db);
  const venueRows = await db.select({ slug: venues.slug, shortName: venues.shortName }).from(venues);
  const slugOf: Record<string, string> = {};
  for (const v of venueRows) slugOf[v.shortName] = v.slug;

  // 읽기 큐 이어읽기용: 전 논문 제목 맵(클라가 localStorage paperId를 해석) + 최근 추가 1편 폴백.
  const paperRows = await db
    .select({ id: papers.id, title: papers.title })
    .from(papers)
    .orderBy(desc(papers.createdAt));
  const titleMap: Record<string, string> = {};
  for (const p of paperRows) titleMap[p.id] = p.title ?? "(제목 인식 중)";
  const recentFallback = paperRows[0]
    ? { id: paperRows[0].id, title: paperRows[0].title ?? "(제목 인식 중)" }
    : null;

  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: "1rem", display: "flex", flexDirection: "column", gap: 16 }}>
      {/* ⌘K 진입 힌트 1줄 — 기존 커맨드 팔레트 트리거 재사용(새 검색 UI 없음). */}
      <SearchHint />
      {/* 읽기 큐(G-2c §4, 특징 키): 새로 도착(도착 라운지 흡수)+이어읽기(ContinueCard 흡수)+주력+나중에. */}
      <ReadingQueue
        pendingEntry={home.pendingEntry}
        pinned={home.queue.pinned}
        later={home.queue.later}
        titles={titleMap}
        recentFallback={recentFallback}
      />
      {/* 시그니처 비주얼: 오늘의 하늘(구 미니맵 대체 — /api/sky 경량 투영, C4) */}
      <Sky />
      {/* 2차 행(접이식 1개): 강등 위젯 전부 수납 — 데이터 파이프 유지. */}
      <SecondaryRow
        gaps={home.gaps}
        recent={home.recent}
        inbox={home.inbox}
        highlights={home.highlights}
        areas={home.areas}
        nextRead={home.nextRead}
        venueShift={venueShift}
        slugOf={slugOf}
        events={recentEvents}
      />
    </main>
  );
}
