// 장면형 홈 — 2026-09-20 "Home 비율 설계"(§3). 앞 사이클의 3블록(정리 → 읽기 → 회수)을 비율로
//   다시 세운다: 별지도는 1/3 띠로 물러나고(H5), 좌상단에 관측 배너(자리 예약 — H2), 우상단에
//   업로드 독(H3), 좌중단에 읽기 히어로(홈의 유일한 큰 버튼), 좌하단에 오늘의 관측 피드,
//   우하단에 정리 칩(H1 — 정리는 메인이 아니다).
//
// 바뀐 판단 둘:
//   ① 정리 블록이 맨 위였던 앞 사이클을 뒤집는다. "홈에서 한 편이 실제로 끝나는 유일한 블록"은
//      여전히 맞지만, 그것이 **매번 첫 번째로 중요하지는 않다** — 97편이 밀린 날 홈을 열면 첫
//      화면이 통째로 잡무가 된다. 양이 적을 때만(≤3) 카드로 펴고 그 외엔 칩 한 줄이다.
//   ② 하단 "최근 2주 변경 소식 N건 →"을 폐지한다. 건수만 말하고 내용은 /status에 있던 신호를,
//      읽을 수 있는 카드 다섯 장(TodayFeed)이 대신한다. 상태 한 줄은 유지(§3.3).
//
// 배치 자체는 HomeLayout(순수)이 갖는다 — 이 파일은 데이터만 모은다.

import { desc } from "drizzle-orm";
import { db } from "@/db/client";
import { papers } from "@/db/schema";
import { loadHomeData } from "./home/home-data";
import { loadBannerData } from "./home/banner-data";
import { loadFeedItems } from "./home/today-feed";
import { loadOpsQueueCounts, opsBadgeTotal } from "@/ops/status-data";
import HomeLayout from "./home/home-layout";
import ReadingQueue from "./home/reading-queue";
import SkyField from "./home/sky-field";
import ObservationBanner from "./home/observation-banner";
import UploadDock from "./home/upload-dock";
import TodayFeed from "./home/today-feed";
import TriageChip from "./home/triage-chip";
import NextReadBlock from "./home/next-read-block";
import RevisitQuote from "./home/revisit-quote";
import { CONTENT_MAX_W, FS, GAP } from "./home/home-scale";

export const dynamic = "force-dynamic";

const WEEK_MS = 7 * 86_400_000;

export default async function Home() {
  const home = await loadHomeData(db);
  // 배너의 "정리 대기 J편"은 이미 읽은 여정 큐에서 온다 — 같은 큐를 두 번 계산하지 않는다.
  const banner = await loadBannerData(db, home.journey.remaining);
  const feed = await loadFeedItems(db);
  // 상태 한 줄의 "대기열 N" — nav 뱃지와 같은 계산(W2-2 SSOT 함수 재사용, 이중화 없음).
  const opsQueue = await loadOpsQueueCounts(db).then(opsBadgeTotal).catch(() => 0);

  // 읽기 큐 이어읽기용: 전 논문 제목 맵(클라가 localStorage paperId를 해석) + 최근 추가 1편 폴백.
  const paperRows = await db
    .select({ id: papers.id, title: papers.title, createdAt: papers.createdAt })
    .from(papers)
    .orderBy(desc(papers.createdAt));
  const titleMap: Record<string, string> = {};
  for (const p of paperRows) titleMap[p.id] = p.title ?? "(제목 인식 중)";
  const recentFallback = paperRows[0]
    ? { id: paperRows[0].id, title: paperRows[0].title ?? "(제목 인식 중)" }
    : null;

  // 상태 한 줄 수치: 논문 총수·이번 주 추가·운영 대기열 합산.
  const total = paperRows.length;
  const now = Date.now();
  const weekNew = paperRows.filter((p) => now - p.createdAt.getTime() <= WEEK_MS).length;

  return (
    <>
      {/* 배경 별밭 — fixed full-bleed·클릭 무효·정적. band(33vh)로 물러났다: 첫 고정점은 배너다. */}
      <SkyField band />
      <main
        className="home-scale"
        style={{
          position: "relative",
          zIndex: 1,
          maxWidth: CONTENT_MAX_W,
          margin: "0 auto",
          padding: "1.6rem 1rem 4rem",
          display: "flex",
          flexDirection: "column",
          gap: GAP.block,
        }}
      >
        {/* 상태 한 줄 — 무염색 muted 타이포. 0인 항목은 문구에서 생략. */}
        <p style={{ margin: 0, fontSize: FS[0], color: "var(--muted)", letterSpacing: 0.2 }}>
          논문 {total}편
          {weekNew > 0 ? ` · 이번 주 +${weekNew}` : ""}
          {opsQueue > 0 ? ` · 대기열 ${opsQueue}` : ""}
        </p>

        <HomeLayout
          banner={<ObservationBanner big={banner.big} lines={banner.lines} grid={banner.grid} />}
          read={
            // 히어로(추천 1편 + 읽기 버튼) 아래 Pinned/Later 한 줄 — "다음에 뭘 읽지?"의 답이
            // 목록보다 앞선다. 단일 열에서 한 덩어리로 움직이므로 한 슬롯이다.
            <div style={{ display: "flex", flexDirection: "column", gap: GAP.block, minWidth: 0 }}>
              <NextReadBlock
                candidates={home.nextRead.map((n) => ({
                  paperId: n.paperId,
                  title: n.title,
                  internalCitations: n.internalCitations,
                  worldCitations: n.worldCitations,
                }))}
              />
              <ReadingQueue
                pinned={home.queue.pinned}
                later={home.queue.later}
                titles={titleMap}
                recentFallback={recentFallback}
              />
            </div>
          }
          feed={<TodayFeed items={feed} />}
          upload={<UploadDock />}
          revisit={<RevisitQuote revisit={home.highlights[0] ?? null} />}
          triage={
            <TriageChip
              notices={home.journey.absorbedNotices}
              first={home.journeyFirstCard}
              remaining={home.journey.remaining}
            />
          }
        />
      </main>
    </>
  );
}
