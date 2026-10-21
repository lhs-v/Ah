// 홈 — 2026-10-02 "홈 재설계 — 스포트라이트 모듈"(스펙 §5 시안 D · 10-07 시안 C 두 덱).
//   맨 위 전폭  경보 줄(이상이 있을 때만) → 상태 한 줄
//   왼쪽 62%   서재가 말하는 것 — 읽을 거리 카드(읽을 거리 덱이 돈다) + 서재 소식 목록(변화 덱, 첫 줄 강조) — 한 덩어리, SpotlightStage
//   오른쪽 38% 내가 하는 것 — 다음 읽기(홈의 유일한 강조 버튼) → 읽기 큐 → 판단 대기 → 정리 칩 → 업로드
// 두 덱이 다 0장이면 스포트라이트·목록 자리를 그리지 않고 그 자리를 읽기에 내준다(§4 · 판정 R20). 읽을 거리 0장 ∧ 소식 있음이면
// 카드 없이 목록만, 그 반대면 카드만(둘 다 사실대로 — 무대가 가른다).
// 앞 판(2026-09-20 비율 설계)의 관측 배너·도착 격자·오늘의 관측 피드·회고 인용은 내렸다(SP12 — 일괄 적재라 격자가
// 한 덩어리뿐이었고, 피드는 서재 소식 목록이, 회고는 "내 기록" 카드 종류가 대신한다).
//
// 읽기는 요청당 한 번씩(§1 중복 읽기 정리): 논문 전량은 loadHomeData 한 번(상태 줄 수치·이어읽기 제목 맵 포함),
// 여정 큐는 loadJourneyQueue의 요청 단위 cache()로 loadHomeData와 판단 대기 수(nav 뱃지와도 공유)가 한 번을 나눠 쓴다.
// 배치는 HomeLayout(순수)이 갖는다 — 이 파일은 데이터만 모은다.

import { db } from "@/db/client";
import { loadInboxCounts, type InboxCounts } from "@/inbox/counts";
import { loadHomeSpotlight } from "@/spotlight/load";
import { loadHomeAlert } from "@/spotlight/alerts";
import type { CardView } from "@/spotlight/types";
import { loadHomeData, loadHomePicks } from "./home/home-data";
import HomeLayout from "./home/home-layout";
import { HomeStatusLine } from "./home/status-line";
import AlertRow from "./home/alert-row";
import SpotlightStage from "./home/spotlight-stage";
import PendingBlock from "./home/pending-block";
import ReadingQueue from "./home/reading-queue";
import SkyField from "./home/sky-field";
import UploadDock from "./home/upload-dock";
import TriageChip from "./home/triage-chip";
import NextReadBlock from "./home/next-read-block";
import { CONTENT_MAX_W, GAP } from "./home/home-scale";

export const dynamic = "force-dynamic";

const NO_COUNTS: InboxCounts = { repair: 0, author: 0, alias: 0, citation: 0, venue: 0, concept: 0 };
const NO_SPOTLIGHT: { deck: CardView[]; news: CardView[] } = { deck: [], news: [] };

/** 곁가지 로더의 실패는 그 자리가 비는 것으로 끝낸다 — 홈 전체를 세우지 않는다(R22). 무음은 금지라 한 줄은 남긴다.
 *  읽기 재료(loadHomeData)는 여기 태우지 않는다 — 그것이 없으면 홈이 할 말이 없으니 오류 경계가 맡는다.
 *  로그는 원인(e.cause)을 먼저 쓴다: drizzle은 질의 오류를 "Failed query: <SQL 전문>"으로 감싸고 진짜 원인("relation …
 *  does not exist" 등)은 cause에 두므로, 바깥 오류를 자르면 SQL 앞부분만 남는다. */
function emptyOnFail<T>(what: string, empty: T) {
  return (e: unknown): T => {
    const c = (e as { cause?: unknown } | null)?.cause;
    console.warn(`[home] ${what} 로드 실패: ${String(c ?? e).slice(0, 200)}`);
    return empty;
  };
}

export default async function Home() {
  const now = new Date();
  const home = await loadHomeData(db, now);
  const spotlight = await loadHomeSpotlight(db, now, Math.random).catch(emptyOnFail("스포트라이트", NO_SPOTLIGHT));
  const alert = await loadHomeAlert(db, now).catch(emptyOnFail("경보", null));
  // nav 뱃지(layout)와 같은 호출 — React cache()라 이 요청에서 한 번만 돈다.
  const counts = await loadInboxCounts(db).catch(emptyOnFail("판단 대기", NO_COUNTS));
  // 추천 묶음(2026-10-21 추천 스펙 §4) — 읽기 블록 아래 절 "밖에서 이번 주". 묶음이 없거나 읽기가 실패하면 그 절만 빠진다.
  const picks = await loadHomePicks(db).catch(emptyOnFail("추천", null));

  // 두 덱 다 0장 = 자리 없음(§4) — null을 넘기면 HomeLayout이 왼쪽 열을 읽기에 내준다. 한쪽만 있으면 무대가 그쪽만 그린다.
  const stage = spotlight.deck.length > 0 || spotlight.news.length > 0
    ? <SpotlightStage deck={spotlight.deck} news={spotlight.news} />
    : null;

  return (
    <>
      {/* 배경 별밭 — fixed full-bleed·클릭 무효·정적. band(33vh)로 물러나 있다: 첫 고정점은 스포트라이트다. */}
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
        <HomeLayout
          alert={<AlertRow alert={alert} />}
          status={<HomeStatusLine total={home.total} weekNew={home.weekNew} />}
          spotlight={stage}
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
                picks={picks}
              />
              <ReadingQueue
                pinned={home.queue.pinned}
                later={home.queue.later}
                titles={home.titles}
                recentFallback={home.recentFallback}
              />
            </div>
          }
          pending={<PendingBlock counts={counts} />}
          triage={
            <TriageChip
              notices={home.journey.absorbedNotices}
              first={home.journeyFirstCard}
              remaining={home.journey.remaining}
            />
          }
          upload={<UploadDock />}
        />
      </main>
    </>
  );
}
