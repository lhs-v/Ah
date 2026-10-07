import { ConceptMarkdown } from "@/app/lens-markdown";
// 깊이 읽기 화면(2026-10-07 통일 2묶음): 정의 본문의 글 열 640은 home-scale 정본(옛 760).
import { FS, READ_MEASURE_W } from "@/app/home/home-scale";
import { descriptionSourceLabel, type EntitySectionEntry } from "@/classify/entity-description";
import { EntitySectionsView } from "@/app/entity-sections-view";
import type { EntityHistoryView } from "@/classify/entity-history";
import type { ConceptDetail } from "@/classify/lens-queries";
import type { ConceptLineageInfo, TimelineRow } from "@/curate/history";
import type { EmbeddingNeighbor } from "@/curate/embed";
import { ConceptHeader } from "./concept-header";
import { ConceptLineageBlock } from "./concept-lineage-block";
import { ConceptUsageTimeline } from "./concept-usage-timeline";
import { RelatedConceptsBlock } from "./related-concepts-block";
import { ConceptChangeLog } from "./concept-change-log";
import { linkifyConceptSlugs } from "./related-links";

// 개념 페이지 본문 = 위키(§4): ① 헤더 ② 절 4개 ③ 계보 ④ 사용 타임라인 ⑤ 관련 개념 ⑥ 변경 이력.
// page.tsx가 아니라 여기가 조립하는 이유: async 서버 컴포넌트는 정적 렌더가 안 돼 **블록 순서**를
// 테스트할 수 없다(tests/home/author-blocks-render.test.tsx 머리주석). 로드는 페이지, 순서는 여기.
// hideHistory: ⑥이 절 이력까지 품으므로 절 블록의 이력 접이식은 끈다(같은 사건이 두 번 보인다).
export function ConceptWiki(props: {
  detail: ConceptDetail;
  lineage: ConceptLineageInfo;
  sections: EntitySectionEntry;
  view: EntityHistoryView;
  cwcDescription: string | null;
  related: EmbeddingNeighbor[];
  timeline: TimelineRow[];
  /** 서재에 실제로 있는 개념 slug 전량 — related 절 본문의 slug를 **렌더 시점에** 푸는 어휘집(판정 (a)).
   *  없는 slug는 평문으로 떨어진다. 저장 본문은 손대지 않으므로 ✎ 편집기에는 원문이 그대로 간다. */
  knownSlugs: ReadonlySet<string>;
}) {
  const { detail, lineage, sections, view, cwcDescription, related, timeline, knownSlugs } = props;
  const sourceLabel = descriptionSourceLabel(detail.description.source);
  const backPath = `/concepts/${detail.slug}`;
  return (
    <>
      <ConceptHeader detail={detail} lineage={lineage} />

      {/* ② 절 — 정의 본문은 페이지 층이 그린다(lens-queries 계약: 본문·출처는 description 단일 원천). */}
      {detail.description.text ? (
        <div style={{ marginTop: 16, maxWidth: READ_MEASURE_W }}>
          {sourceLabel && <div style={{ fontSize: FS[0], color: "var(--muted)", marginBottom: 6 }}>{sourceLabel}</div>}
          <ConceptMarkdown content={detail.description.text} />
        </div>
      ) : (
        <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 16 }}>아직 정의가 없습니다.</p>
      )}
      <EntitySectionsView
        kind="method" id={detail.methodId} slug={detail.slug}
        descriptionSource={detail.description.source} cwcDescription={cwcDescription}
        sections={sections} view={view} hideHistory
        // 렌더 전용 변환 — related 절의 slug만 링크로 푼다(저장·편집 본문은 원문 그대로).
        renderText={(key, text) => (key === "related" ? linkifyConceptSlugs(text, knownSlugs, backPath) : text)}
      />

      <ConceptLineageBlock detail={detail} lineage={lineage} />
      <ConceptUsageTimeline detail={detail} />
      <RelatedConceptsBlock slug={detail.slug} related={related} />
      <ConceptChangeLog methodId={detail.methodId} rows={timeline} />
    </>
  );
}
