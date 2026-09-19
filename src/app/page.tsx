// 장면형 홈(G-3 G, 박스 폐지 → 인박스 여정 §6.3 "오늘의 관측 3블록") — 별밭 배경(높이 절반) 위에:
//   ① 상태 한 줄(무염색 muted 타이포) ② 왼쪽 정리(TriageBlock — 흡수 알림·여정 카드 1장·남은 N편)
//   → 읽기(NextReadBlock 승격 + ReadingQueue) ③ 오른쪽 회수(RevisitQuote + /review).
// 제거(규약 2 — 정면은 nav·Explore·Status): ⌘K 힌트 줄(nav·슬림바 버튼 대체)·오늘의 하늘
// 위젯(배경 별밭으로 승격)·더보기 접이식(분야 그리드·출처 이동·수집 후보·최근·인박스 잔량 —
// 소비처가 사라진 venue-shift 파이프는 삭제, next-read 등 재사용 모듈은 관측 일지가 소비).

import { desc } from "drizzle-orm";
import { db } from "@/db/client";
import { papers } from "@/db/schema";
import { loadHomeData } from "./home/home-data";
import { countRecentEvents } from "@/events/paper-events";
import { loadOpsQueueCounts, opsBadgeTotal } from "@/ops/status-data";
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import ReadingQueue from "./home/reading-queue";
import SkyField from "./home/sky-field";
import TriageBlock from "./home/triage-block";
import NextReadBlock from "./home/next-read-block";
import RevisitQuote from "./home/revisit-quote";

export const dynamic = "force-dynamic";

const WEEK_MS = 7 * 86_400_000;

export default async function Home() {
  const home = await loadHomeData(db);
  // 하단 신호 "소식 N건"(→ /status) — 감사 G-3: 구 loadRecentEvents().length는 limit=8에 캡 → SQL count로.
  const newsCount = await countRecentEvents(db);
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

  // 상태 한 줄 수치: 논문 총수·이번 주 추가(구 오늘의 하늘 캡션 계승)·운영 대기열 합산.
  const total = paperRows.length;
  const now = Date.now();
  const weekNew = paperRows.filter((p) => now - p.createdAt.getTime() <= WEEK_MS).length;

  return (
    <>
      {/* 배경 별밭 — fixed full-bleed·클릭 무효·정적. 위젯이 아니라 질감(오늘의 하늘 위젯 대체). */}
      <SkyField compact />
      <main
        style={{
          position: "relative",
          zIndex: 1,
          maxWidth: 1100, /* G-3 3라운드(사용자 "남는 공간 과다"): 2단 활용 폭 */
          margin: "0 auto",
          padding: "1.6rem 1rem 4rem",
          display: "flex",
          flexDirection: "column",
          gap: 28,
        }}
      >
        {/* ① 상태 한 줄 — 무염색 muted 타이포. 0인 항목은 문구에서 생략. */}
        <p style={{ margin: 0, fontSize: 12, color: "var(--muted)", letterSpacing: 0.2 }}>
          논문 {total}편
          {weekNew > 0 ? ` · 이번 주 +${weekNew}` : ""}
          {opsQueue > 0 ? ` · 대기열 ${opsQueue}` : ""}
        </p>

        {/* ②+③ 본문 2단(§6.3) — 왼쪽(주, 3fr) = 정리 → 읽기 · 오른쪽(2fr) = 회수.
            정리가 맨 위인 이유: 홈에서 한 편이 실제로 **끝나는** 유일한 블록이라 먼저 눈에 들어와야
            한다(D7). 읽기 블록은 NextReadBlock(추천 1편)이 첫 카드고 그 아래가 Pinned/Later 큐다 —
            "다음에 뭘 읽지?"의 답이 목록보다 앞선다. 모바일 세로 스택(.home-cols — globals.css). */}
        <div className="home-cols">
          <div style={{ display: "flex", flexDirection: "column", gap: 28, minWidth: 0 }}>
            <TriageBlock
              notices={home.journey.absorbedNotices}
              first={home.journeyFirstCard}
              remaining={home.journey.remaining}
            />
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
          <aside style={{ display: "flex", flexDirection: "column", gap: 28, minWidth: 0 }}>
            <RevisitQuote revisit={home.highlights[0] ?? null} />
          </aside>
        </div>

        {/* 하단 신호 한 줄 — 변화가 있을 때만(없으면 침묵). 구 "분류 제안 N건"은 정리 블록의
            "남은 N편"이 대신한다(같은 큐를 두 번 세지 않는다 — §6.3). */}
        {newsCount > 0 && (
          <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>
            <Link href={withFrom("/status", "/")} style={{ color: "var(--muted)" }}>
              최근 2주 변경 소식 {newsCount}건 →
            </Link>
          </p>
        )}
      </main>
    </>
  );
}
