import { db } from "@/db/client";
import { benchmarkList } from "@/classify/lens-queries";
import { loadPaperAnchors } from "@/anchors/load";
import { tFull } from "@/app/terms";
import LensTabs from "@/app/lens-tabs";
import { AnchorRailMain, readSectionView } from "@/app/anchor-sections";
import { ANCHOR_DIST_SORTS } from "@/app/anchor-dist";
import { BenchmarkListBody } from "@/app/benchmarks/benchmark-list-body";
import { FS } from "@/app/home/home-scale";

// 벤치마크 목록 /benchmarks (벤치마크 플랜 Task 6 → 앵커 분포 레일 2단계): 평평한 카탈로그 한 목록 + 앵커 레일.
// 벤치마크는 태스크 트리 소속이 아니라 절로 나누지 않는다 — 링크 논문의 앵커 분포(막대)·주 앵커(색점)로 거르고 정렬한다.
// ?anchor=<anchorId | residual> · ?sort=recent|anchor. 앵커 로더는 요청당 1회(여기서 읽어 넘긴다). 감사 B5 A112: 렌즈 탭 6칸의 한 칸.
export const dynamic = "force-dynamic";

export default async function BenchmarksPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const view = readSectionView(await props.searchParams, ANCHOR_DIST_SORTS);
  const anchorsView = await loadPaperAnchors(db);
  const list = await benchmarkList(db, anchorsView);

  return (
    <AnchorRailMain>
      <LensTabs current="benchmarks" />
      {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가, terms.ts 단일 원천). */}
      <h1 style={{ marginBottom: 4 }}>{tFull("benchmarks")}</h1>
      <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 0, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        내 서재의 논문이 평가에 사용한 벤치마크입니다.
        <span style={{ marginLeft: "auto" }}>벤치마크 {list.length}종</span>
      </p>
      <BenchmarkListBody list={list} anchors={anchorsView.anchors} view={view} />
    </AnchorRailMain>
  );
}
