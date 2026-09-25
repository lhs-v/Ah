// "geneology"는 철자(genealogy)가 틀렸지만 **의도된 고정 id**다 — 쓰는 곳 전부 같은 철자라 고치면 URL·저장값만 깨진다.
export type GraphMode = "geneology" | "cluster" | "entity" | "concept" | "venue";

export const GRAPH_MODE_COPY: Record<GraphMode, { label: string; description: string }> = {
  geneology: { label: "계보", description: "직접 인용 관계: 이 논문이 인용한 논문과 이 논문을 인용한 논문" },
  cluster: { label: "군집", description: "유사도 기반 근접성: 직접 인용하지 않아도 주제가 가까운 논문" },
  entity: { label: "기관·저자", description: "기관과 저자를 노드로 본 인용 흐름·이동·공저 지도" },
  concept: { label: "개념", description: "공유하는 방법·개념을 중심으로 본 연구 연결" },
  venue: { label: "출처", description: "학회·저널별 코퍼스 분포와 논문 흐름" },
};
