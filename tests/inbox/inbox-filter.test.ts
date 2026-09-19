import { describe, expect, it } from "vitest";
import { filterInboxPayloadForPaper, type InboxPayload } from "@/app/inbox/inbox-filter";

const payload: InboxPayload = {
  unmapped: [{ id: "u1", taskId: "t1", taskName: "T1", taskSlug: "t1" }],
  unmappedHiddenOrphans: 2,
  unclassified: [
    { id: "c1", paperId: "p1", title: "Paper 1", candidateTaskId: null, candidateTaskName: null, signal: null },
    { id: "c2", paperId: "p2", title: "Paper 2", candidateTaskId: null, candidateTaskName: null, signal: null },
  ],
  evolution: [{ id: "e1", kind: "split_proposal", areaSlug: "ml", reason: "too large", neighborSlug: null }],
  stalled: [
    { id: "p1", title: "Paper 1", status: "needs_review", arxivId: null, hasPdf: false },
    { id: "p3", title: "Paper 3", status: "failed", arxivId: null, hasPdf: false },
  ],
  areaChoices: [{ id: "a1", slug: "ml", name: "ML", hue: "#fff" }],
  taskOptions: [{ id: "t1", name: "T1", slug: "t1" }],
  totalPending: 6,
  noteTaskLinks: [{ id: "n1", paperId: "p1", paperTitle: "Paper 1", slug: "task", reason: "r", quotes: [], isNew: true }],
  noteConceptLinks: [{ id: "n2", paperId: "p2", paperTitle: "Paper 2", slug: "concept", reason: "r", quotes: [], isNew: true }],
  noteBenchmarkLinks: [],
};

describe("filterInboxPayloadForPaper", () => {
  it("keeps only actions that can change the requested paper", () => {
    const filtered = filterInboxPayloadForPaper(payload, "p1");
    expect(filtered.unmapped).toEqual([]);
    expect(filtered.unclassified.map((row) => row.paperId)).toEqual(["p1"]);
    expect(filtered.evolution).toEqual([]);
    expect(filtered.stalled.map((row) => row.id)).toEqual(["p1"]);
    expect(filtered.noteTaskLinks.map((row) => row.paperId)).toEqual(["p1"]);
    expect(filtered.noteConceptLinks).toEqual([]);
    expect(filtered.totalPending).toBe(3);
  });

  it("returns the original payload when no paper filter is supplied", () => {
    expect(filterInboxPayloadForPaper(payload, null)).toBe(payload);
    expect(filterInboxPayloadForPaper(payload, "")).toBe(payload);
  });
});
