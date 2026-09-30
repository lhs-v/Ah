import Link from "next/link";
import { db } from "@/db/client";
import { loadPaperAnchors } from "@/anchors/load";
import { MAIN_W, RAIL_GAP, RAIL_W } from "@/anchors/vocab";
import type { AnchorsState } from "@/app/anchor-ui";
import { backLabel, backTarget } from "@/app/nav-back";
import { NAV_TAB_HREFS } from "@/app/nav-tabs";
import { AnchorsClient } from "./anchors-client";

export const dynamic = "force-dynamic";

// 앵커 관리 페이지(/anchors — 앵커 공간). 서버는 로더를 1회 불러 범례와 같은 형상(AnchorsState = GET /api/anchors 응답)의
// 초기 상태를 만든다. byPaper·assign·inputs·paperVectors는 싣지 않는다(논문 수만큼 크다 — 미리보기는 서버 라우트가 다시 읽는다).
// 폭은 앵커 레일 페이지(/tasks·/concepts)의 넓은 화면 폭과 같다. 복귀(?from=)는 규약 한 벌(nav-back) — 폴백은 지도.
export default async function AnchorsPage(props: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = props.searchParams ? await props.searchParams : {};
  const from = backTarget(sp.from, "/graph");
  const v = await loadPaperAnchors(db);
  const initial: AnchorsState = { anchors: v.anchors, overlaps: v.overlaps, proposals: v.proposals, residualCount: v.residualCount, paperCount: v.paperCount };
  return (
    <main style={{ maxWidth: MAIN_W + RAIL_W + RAIL_GAP * 2, margin: "0 auto", padding: "1rem" }}>
      {!NAV_TAB_HREFS.includes(from) && (
        <p style={{ marginTop: 0, fontSize: 13 }}>
          <Link href={from} style={{ color: "var(--link)" }}>{backLabel(from)}</Link>
        </p>
      )}
      <AnchorsClient initial={initial} />
    </main>
  );
}
