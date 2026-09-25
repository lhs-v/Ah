import { db } from "@/db/client";
import { conceptListByAnchor } from "@/classify/lens-queries";
import { listProposals } from "@/curate/proposals";
import { tFull } from "@/app/terms";
import LensTabs from "@/app/lens-tabs";
import { RAIL_MAIN_CLASS, readSectionView } from "@/app/anchor-sections";
import { ConceptListBody } from "@/app/concepts/concept-list-body";

// 개념 렌즈 /concepts(개념 층 §2.3 · 목록 재설계 2026-09-25): 앵커 레일(넓은 화면)·칩 줄 + 앵커 절 + 밀도 있는 행 + 1편 개념 접힘 줄 + 제안 배지.
// ?anchor=<anchorId | common | residual>이면 그 절만(/tasks와 같은 키 — anchor-param.ts) · ?sort=recent · ?all=1(anchor-sections.tsx).
// 구 ?only=single은 받아도 무시한다. 앵커 소속 로더는 conceptListByAnchor 안에서 요청당 1회 돈다.
export const dynamic = "force-dynamic";

export default async function ConceptsPage(props: {
  searchParams: Promise<{ anchor?: string; only?: string; sort?: string; all?: string }>;
}) {
  const view = readSectionView(await props.searchParams);
  const [data, proposals] = await Promise.all([conceptListByAnchor(db), listProposals(db)]);
  return (
    <main className={RAIL_MAIN_CLASS} style={{ margin: "0 auto", padding: "1rem" }}>
      {/* G-3 E: Explore 렌즈 허브 — 4렌즈 인접 전환 탭. */}
      <LensTabs current="concepts" />
      {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가, terms.ts 단일 원천). */}
      <h1 style={{ marginBottom: 4 }}>{tFull("concepts")}</h1>
      <ConceptListBody data={data} view={view} proposalCount={proposals.length} />
    </main>
  );
}
