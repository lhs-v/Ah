import { describe, expect, it } from "vitest";
import { GRAPH_MODE_COPY, type GraphMode } from "@/graph/mode-copy";

describe("GRAPH_MODE_COPY", () => {
  it("documents every graph mode as a distinct relationship lens", () => {
    const modes: GraphMode[] = ["geneology", "cluster", "actor", "concept", "venue"];
    for (const mode of modes) {
      expect(GRAPH_MODE_COPY[mode].label.length).toBeGreaterThan(0);
      expect(GRAPH_MODE_COPY[mode].description.length).toBeGreaterThan(0);
    }
    expect(GRAPH_MODE_COPY.geneology.description).toContain("인용");
    expect(GRAPH_MODE_COPY.cluster.description).toContain("유사");
  });
});
