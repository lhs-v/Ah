import Link from "next/link";
import { db } from "@/db/client";
import { loadAnchorReview, loadPaperAnchors } from "@/anchors/load";
import { loadSkyOrder, skyOrderMaterialFor } from "@/anchors/sky-order-store";
import { CONTENT_MAX_W, FS, PAGE_PAD } from "@/app/home/home-scale";
import type { AnchorsState } from "@/app/anchor-ui";
import { backLabel, backLinkRedundant, backTarget } from "@/app/nav-back";
import { NAV_TAB_HREFS } from "@/app/nav-tabs";
import LensTabs, { LENSES } from "@/app/lens-tabs";
import { AnchorsClient } from "./anchors-client";

export const dynamic = "force-dynamic";

// 앵커 관리 페이지(/anchors — 앵커 공간). 서버는 로더를 1회 불러 범례와 같은 형상(AnchorsState = GET /api/anchors 응답)의
// 초기 상태를 만든다. byPaper·assign·inputs·paperVectors는 싣지 않는다(논문 수만큼 크다 — 미리보기는 서버 라우트가 다시 읽는다).
// 폭은 앱 공통 CONTENT_MAX_W(10-07 통일 — 렌즈 레일 페이지·서재·인박스와 같은 1120). 복귀(?from=)는 규약 한 벌(nav-back) — 폴백은 지도.
// 여백은 앱 공통 페이지 여백 PAGE_PAD 16(8pt 두 칸 — 옛 "1rem", 4묶음).
// 2026-10-20: Explore 렌즈 줄 첫 칸이 됐다 — 다른 렌즈 목록과 같은 틀(백링크 다음 LensTabs). 백링크는 nav 탭·렌즈 칸이 이미
// 가리키는 맨 경로면 숨긴다(institutions 목록과 같은 backLinkRedundant 규약).
export default async function AnchorsPage(props: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = props.searchParams ? await props.searchParams : {};
  const from = backTarget(sp.from, "/graph");
  const v = await loadPaperAnchors(db);
  // 점검 목록(잔여 구성 · 애매한 별)과 하늘 순서(지도와 같은 판단 — 앵커 집합이 바뀌었으면 여기서 새로 정한다)는 이 페이지에만 싣는다(지도 범례는 작은 조종 칸).
  const [review, sky] = await Promise.all([loadAnchorReview(db, v), skyOrderMaterialFor(db, v).then((m) => loadSkyOrder(db, m))]);
  const initial: AnchorsState = { anchors: v.anchors, overlaps: v.overlaps, proposals: v.proposals, residualCount: v.residualCount, paperCount: v.paperCount, review, sky };
  return (
    <main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD }}>
      {!backLinkRedundant(from, [...NAV_TAB_HREFS, ...LENSES.map((l) => l.href)]) && (
        <p style={{ marginTop: 0, fontSize: FS[0] }}>
          <Link href={from} style={{ color: "var(--link)" }}>{backLabel(from)}</Link>
        </p>
      )}
      <LensTabs current="anchors" />
      <AnchorsClient initial={initial} />
    </main>
  );
}
