// 장면형 홈(G-3 G, 박스 폐지) — 별밭 배경 질감 위에 세 층만:
//   ① 상태 한 줄(무염색 muted 타이포) ② Reading Queue(타이포 위계 리스트 — 특징 키)
//   ③ 관측 일지(Log — 다음 읽기·회고·소식·분류 제안, 없는 행 미렌더).
// 제거(규약 2 — 정면은 nav·Explore·Status): ⌘K 힌트 줄(nav·슬림바 버튼 대체)·오늘의 하늘
// 위젯(배경 별밭으로 승격)·더보기 접이식(분야 그리드·출처 이동·수집 후보·최근·인박스 잔량 —
// 소비처가 사라진 venue-shift 파이프는 삭제, next-read 등 재사용 모듈은 관측 일지가 소비).

import { desc } from "drizzle-orm";
import { db } from "@/db/client";
import { papers } from "@/db/schema";
import { loadHomeData } from "./home/home-data";
import { loadRecentEvents } from "@/events/paper-events";
import { loadOpsQueueCounts, opsBadgeTotal } from "@/ops/status-data";
import ReadingQueue from "./home/reading-queue";
import SkyField from "./home/sky-field";
import ObservationLog from "./home/observation-log";

export const dynamic = "force-dynamic";

const WEEK_MS = 7 * 86_400_000;

export default async function Home() {
  const home = await loadHomeData(db);
  // 관측 일지 "소식 N건" 행(→ /status) — 최근 14일 paper_events 건수만(목록은 강등이 아니라 제거).
  const newsCount = (await loadRecentEvents(db)).length;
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
      <SkyField />
      <main
        style={{
          position: "relative",
          zIndex: 1,
          maxWidth: 760,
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

        {/* ② Reading Queue(특징 키): New(도착 라운지 흡수)+이어읽기+Pinned+Later — 박스 없는 리스트. */}
        <ReadingQueue
          pendingEntry={home.pendingEntry}
          pinned={home.queue.pinned}
          later={home.queue.later}
          titles={titleMap}
          recentFallback={recentFallback}
        />

        {/* ③ 관측 일지(Log): 다음 읽기·회고·소식·분류 제안 — 없는 행은 렌더하지 않음. */}
        <ObservationLog
          nextRead={home.nextRead}
          revisit={home.highlights[0] ?? null}
          newsCount={newsCount}
          classifyCount={home.inbox.classify}
        />
      </main>
    </>
  );
}
