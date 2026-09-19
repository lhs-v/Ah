import type { InboxPayload } from "./inbox-data";

export type { InboxPayload } from "./inbox-data";

/** 논문 허브에서 들어온 인박스는 해당 논문과 관련된 카드만 보여준다. */
export function filterInboxPayloadForPaper(payload: InboxPayload, paperId: string | null): InboxPayload {
  if (!paperId) return payload;

  const unclassified = payload.unclassified.filter((row) => row.paperId === paperId);
  const stalled = payload.stalled.filter((row) => row.id === paperId);
  const noteTaskLinks = payload.noteTaskLinks.filter((row) => row.paperId === paperId);
  const noteConceptLinks = payload.noteConceptLinks.filter((row) => row.paperId === paperId);
  const noteBenchmarkLinks = payload.noteBenchmarkLinks.filter((row) => row.paperId === paperId);

  return {
    ...payload,
    unmapped: [],
    unmappedHiddenOrphans: 0,
    unclassified,
    evolution: [],
    stalled,
    noteTaskLinks,
    noteConceptLinks,
    noteBenchmarkLinks,
    totalPending: unclassified.length + stalled.length + noteTaskLinks.length + noteConceptLinks.length + noteBenchmarkLinks.length,
  };
}
