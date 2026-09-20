import { db } from "@/db/client";
import { conceptList } from "@/classify/lens-queries";
import { listProposals } from "@/curate/proposals";
import { tFull } from "@/app/terms";
import LensTabs from "@/app/lens-tabs";
import { ConceptListBody } from "@/app/concepts/concept-list-body";

// 개념 렌즈 /concepts(개념 층 §2.3): 1편 이상 활성 개념 전량 + "이 논문에서만" 필터 + 제안 배지.
// 구 도크의 "자동 실체화 = 2편 이상"은 폐기됐다(자동 승인 §2.1 — D-T9-3). 필터는 searchParams라
// 이 파일은 읽기 두 번과 판정 한 줄이 전부다.
export const dynamic = "force-dynamic";

export default async function ConceptsPage(props: { searchParams: Promise<{ only?: string }> }) {
  const { only } = await props.searchParams;
  const [concepts, proposals] = await Promise.all([conceptList(db), listProposals(db)]);
  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: "1rem" }}>
      {/* G-3 E: Explore 렌즈 허브 — 4렌즈 인접 전환 탭. */}
      <LensTabs current="concepts" />
      {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가, terms.ts 단일 원천). */}
      <h1 style={{ marginBottom: 4 }}>{tFull("concepts")}</h1>
      <ConceptListBody rows={concepts} onlySingle={only === "single"} proposalCount={proposals.length} />
    </main>
  );
}
