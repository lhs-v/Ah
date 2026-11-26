import RowLink from "@/app/row-link";
import { withFrom } from "@/app/nav-back";
import type { EmbeddingNeighbor } from "@/curate/embed";
import { FS } from "@/app/home/home-scale";

// 개념 페이지 ⑤ 관련 개념(§4): 임베딩 이웃 상위 5 + 유사도 %. 임베딩이 없으면 블록째 생략한다 —
// "관련 개념 없음"은 사실이 아니라 "아직 임베딩이 없다"이고, 그 사정을 화면이 말할 이유가 없다.
// prop 타입이 `EmbeddingNeighbor`인 것은 R18 — T8의 공유 논문 이웃(`NeighborConcept`)과 다른 술어다.
export function RelatedConceptsBlock(props: { slug: string; related: EmbeddingNeighbor[] }) {
  if (props.related.length === 0) return null;
  const backPath = `/concepts/${props.slug}`;
  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>관련 개념</h2>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        {props.related.map((r) => (
          <RowLink key={r.id} href={withFrom(`/concepts/${r.slug}`, backPath)}
            style={{ fontSize: FS[0], color: "var(--link)", textDecoration: "none", border: "1px solid var(--border)", borderRadius: 999, padding: "3px 10px" }}>
            {r.name} <span style={{ color: "var(--muted)" }}>{Math.round(r.sim * 100)}%</span>
          </RowLink>
        ))}
      </div>
    </section>
  );
}
