import { describe, expect, it } from "vitest";
import { GRAPH_MODE_COPY, type GraphMode } from "@/graph/mode-copy";

describe("GRAPH_MODE_COPY", () => {
  it("documents every graph mode as a distinct relationship lens", () => {
    const modes: GraphMode[] = ["geneology", "cluster", "entity", "concept", "venue"];
    for (const mode of modes) {
      expect(GRAPH_MODE_COPY[mode].label.length).toBeGreaterThan(0);
      expect(GRAPH_MODE_COPY[mode].description.length).toBeGreaterThan(0);
    }
    expect(GRAPH_MODE_COPY.geneology.description).toContain("인용");
    expect(GRAPH_MODE_COPY.cluster.description).toContain("유사");
  });

  it("엔티티 지도가 행위자 모드를 대체한다 — 라벨 기관·저자, 노드가 기관·저자임을 말한다(스펙 §5)", () => {
    expect(GRAPH_MODE_COPY.entity).toEqual({ label: "기관·저자", description: "기관과 저자를 노드로 본 인용 흐름·이동·공저 지도" });
    expect(Object.keys(GRAPH_MODE_COPY)).toEqual(["geneology", "cluster", "entity", "concept", "venue"]);
  });
});
