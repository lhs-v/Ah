import Link from "next/link";
import { db } from "@/db/client";
import { loadVenueLens } from "@/insights/venue-lens";
import { loadPaperAnchors } from "@/anchors/load";
import { loadInboxCounts } from "@/inbox/counts";
import { inboxHref } from "@/inbox/streams";
import { withFrom } from "@/app/nav-back";
import { tFull } from "@/app/terms";
import LensTabs from "@/app/lens-tabs";
import { AnchorRailMain, readSectionView } from "@/app/anchor-sections";
import { ANCHOR_DIST_SORTS } from "@/app/anchor-dist";
import { VenueListBody } from "@/app/venues/venue-list-body";
import { FS } from "@/app/home/home-scale";

// 출처 렌즈 /venues (§9, 07-18 → 앵커 분포 레일 2단계): 정본 venue별 편수·비고(oral 등)·하중 공급 % + 미게재 동등 행,
// 여기에 주 앵커 색점·앵커 비율 막대와 앵커 레일(?anchor=·?sort=recent|anchor — 미게재는 분포 밖이라 "전체"에만).
// 행마다 서재(/library?venue=)·지도(/graph?venue=) 딥링크 — 렌즈 문법(/tasks·/concepts)과 동형. 앵커 로더는 요청당 1회.
export const dynamic = "force-dynamic";

export default async function VenuesPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const view = readSectionView(await props.searchParams, ANCHOR_DIST_SORTS);
  const anchorsView = await loadPaperAnchors(db);
  const rows = await loadVenueLens(db, anchorsView);
  const totalPapers = rows.reduce((s, r) => s + r.paperCount, 0);
  // W1-A2: 확정 대기 건수 = 인박스 출처 확정 흐름의 수(loadInboxCounts — 요청당 1회 캐시라 layout의 내비 뱃지와 같은 요청에서
  // loadVenueGap이 두 번 돌지 않는다).
  const candidateCount = (await loadInboxCounts(db)).venue;

  return (
    <AnchorRailMain>
      {/* G-3 E: Explore 렌즈 허브 — 4렌즈 인접 전환 탭(nav Explore 1칸이 정면 진입로). */}
      <LensTabs current="venues" />
      {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가, terms.ts 단일 원천). */}
      <h1 style={{ marginBottom: 4 }}>{tFull("venues")}</h1>
      <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 0, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        서재를 게재 출처별로 자릅니다 — 미게재(arXiv 직행)도 나란한 한 범주입니다.
        <span style={{ marginLeft: "auto" }}>출처 {rows.length}곳 · {totalPapers}편</span>
      </p>
      {/* W1-A2: 렌즈에서 인박스 출처 확정 흐름으로 가는 상시 진입로 — 확정 대기가 있을 때만 노출 */}
      {candidateCount > 0 && (
        <p style={{ fontSize: FS[0], marginTop: 0 }}>
          {/* 수 = 사람 차례(인박스 스펙 §7 — 출처 검증 잡이 켜져 있으면 LLM 차례인 미연결 후보는 세지 않는다)라 "미연결 N건"이라 부르지 않는다. */}
          <Link href={withFrom(inboxHref("venue"), "/venues")} style={{ color: "var(--link)" }}>출처 확정 대기 {candidateCount}건 →</Link>
        </p>
      )}
      <VenueListBody rows={rows} anchors={anchorsView.anchors} view={view} />
    </AnchorRailMain>
  );
}
