import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { db } from "@/db/client";
import { activeConceptSlugs, conceptDetail } from "@/classify/lens-queries";
import { loadCwcDescription, loadEntitySections } from "@/classify/entity-description";
import { loadEntityHistory } from "@/classify/entity-history";
import { loadConceptLineage, loadConceptTimeline } from "@/curate/history";
import { loadRelatedConcepts } from "@/curate/embed";
import { ConceptWiki } from "@/app/concepts/concept-wiki";
import { backLabel, backTarget } from "@/app/nav-back";
import { listAnchors } from "@/anchors/store";
import { AnchorToggle } from "@/app/anchor-toggle";
import { anchorToggleProps } from "@/app/anchor-ui";
import { VisitBeacon } from "@/app/visit-beacon";
// 깊이 읽기 화면(2026-10-07 통일 2묶음): 틀 864는 home-scale 정본(옛 860·"1rem"). 글 열 640은 ConceptWiki가 쓴다.
import { FS, PAGE_PAD, READ_FRAME_W } from "@/app/home/home-scale";

// 개념 상세 /concepts/[slug] = 위키(개념 층 §4). 이 파일은 **로드와 라우팅 판정만** 한다 —
// 블록 순서·마크업은 ConceptWiki(동기 컴포넌트 = 테스트 경계)가 든다.
//   status=merged → merged_into_id의 slug로 redirect(§3.3 — 구 notFound는 병합을 "삭제"처럼 보이게 했다)
//   status=discarded → notFound(폐기는 되살릴 링크가 없다)
// force-dynamic: 되돌리기·자동 링크 빼기가 router.refresh()로 이 페이지를 다시 읽는다.
export const dynamic = "force-dynamic";

export default async function ConceptDetailPage(props: { params: Promise<{ slug: string }>; searchParams: Promise<{ from?: string }> }) {
  const { slug } = await props.params;
  // ?from= 수신(audit A91 — 저자·기관 상세와 같은 규약): 칩·범례·피드·지도에서 온 곳으로 1단계 복귀, 없으면 /concepts.
  const back = backTarget((await props.searchParams).from, "/concepts");
  const detail = await conceptDetail(db, decodeURIComponent(slug));
  if (!detail) notFound();
  if (detail.status === "discarded") notFound();
  if (detail.status === "merged") {
    // 흡수 대상을 못 풀면(원장 손상) 리다이렉트할 곳이 없다 — 죽은 개념을 그리느니 404가 정직하다.
    if (detail.mergedIntoSlug == null) notFound();
    redirect(`/concepts/${detail.mergedIntoSlug}`);
  }

  // 절 스냅샷은 렌더용으로 한 번만 읽어 이력 로더에 넘긴다(이중 로드 제거 — loadEntityHistory 시그니처
  // 계약. lens-queries 내부의 1회는 그 함수의 동결 제약으로 잔존한다 — 그래서 이 페이지가 줄인 것은
  // "두 번을 한 번으로"가 아니라 **세 번째 로드**다).
  const sections = (await loadEntitySections(db, "method", [detail.methodId])).get(detail.methodId) ?? {};
  const view = await loadEntityHistory(db, "method", detail.methodId, sections);
  // 타임라인에도 그 스냅샷 기반 이력을 그대로 넘긴다(D-T9-1) — 네 로드는 서로 독립이라 병렬.
  const [cwcDescription, lineage, timeline, related, knownSlugs, anchorRows] = await Promise.all([
    detail.description.source === "curated"
      ? loadCwcDescription(db, "method", detail.methodId)
      : detail.description.text,
    loadConceptLineage(db, detail.methodId),
    loadConceptTimeline(db, detail.methodId, view),
    loadRelatedConcepts(db, detail.methodId),
    // related 절의 slug 어휘집(판정 (a)) — 절 본문이 가리키는 개념이 **지금** 서재에 있는지는
    // 볼 때마다 다시 묻는다(저장 본문에 링크를 굳히면 병합·폐기 뒤 404가 박제된다).
    activeConceptSlugs(db),
    // 앵커 토글 상태(앵커 묶음 §3) — ≤6행이라 페이지마다 읽는다(캐시 없음 — 토글 뒤 router.refresh가 곧 재조회).
    listAnchors(db),
  ]);

  return (
    <main style={{ maxWidth: READ_FRAME_W, margin: "0 auto", padding: PAGE_PAD }}>
      <VisitBeacon kind="method" id={detail.methodId} />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", fontSize: FS[0], marginBottom: 12 }}>
        <Link href={back} style={{ color: "var(--link)", textDecoration: "none" }}>{backLabel(back)}</Link>
        <AnchorToggle {...anchorToggleProps(anchorRows, "method", detail.methodId, `/concepts/${detail.slug}`)} />
      </div>
      <ConceptWiki
        detail={detail} lineage={lineage} sections={sections} view={view}
        cwcDescription={cwcDescription} related={related} timeline={timeline} knownSlugs={knownSlugs}
      />
    </main>
  );
}
