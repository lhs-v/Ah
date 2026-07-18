// 관제탑 홈(스펙 §6) — 리스트가 아니라 "다음 행동+서재 상태"를 주는 작업 재진입점.
// 레이아웃: 3~5 핵심 먼저·점진 공개 → 상단(Continue+Revisit)·중단(MiniMap+AreaGrid)·하단(SecondaryRow 접이식).
// 600~900px 반응은 grid auto-fit(minmax)로 1열 스택. 서재 리스트는 /library로 이동(글로벌 내비로 진입).

import { desc } from "drizzle-orm";
import { db } from "@/db/client";
import { papers, venues } from "@/db/schema";
import { loadHomeData } from "./home/home-data";
import { loadVenueShift } from "@/insights/venue-shift";
import { loadRecentEvents } from "@/events/paper-events";
import VenueShiftCard from "./home/venue-shift-card";
import NewsCard from "./home/news-card";
import ArrivalCard from "./home/arrival-card";
import ContinueCard from "./home/continue-card";
import NextReadCard from "./home/next-read-card";
import RevisitCard from "./home/revisit-card";
import MiniMap from "./home/mini-map";
import AreaGrid from "./home/area-grid";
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

  // ContinueCard용: 전 논문 제목 맵(클라가 localStorage paperId를 해석) + 최근 추가 1편 폴백.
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
      {/* 도착 라운지(F-1 §6.6): 신규·미완 논문 준비 카드 — pending_entry 있을 때만 최상단(점진 공개). */}
      <ArrivalCard items={home.pendingEntry} />
      {/* 상단: (이어읽기 + 다음 읽기) | 오늘의 재방문(2열, 좁으면 스택) */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <ContinueCard titles={titleMap} recentFallback={recentFallback} />
          {/* 다음 읽기: 서버 후보를 클라가 미착수만 필터(없으면 스스로 숨음) */}
          <NextReadCard candidates={home.nextRead} />
        </div>
        <RevisitCard highlights={home.highlights} />
      </div>
      {/* 중단: 미니 특이점 + 내 Area 그리드(2열, 좁으면 스택) */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16 }}>
        <MiniMap />
        <AreaGrid areas={home.areas} />
      </div>
      {/* 출처 이동 + 변경 소식(§9 소비자, 2열 — 좁으면 스택) */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 16 }}>
        <VenueShiftCard data={venueShift} slugOf={slugOf} />
        <NewsCard events={recentEvents} />
      </div>
      {/* 하단: 2차 행동(접이식) */}
      <SecondaryRow gaps={home.gaps} recent={home.recent} inbox={home.inbox} />
    </main>
  );
}
