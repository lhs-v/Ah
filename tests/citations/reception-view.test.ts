import { describe, it, expect } from "vitest";
import { groupReception, loadCitedBy } from "@/citations/reception-view";
import { createTestDb } from "../helpers/db";
import { paperReception, papers } from "@/db/schema";

// 피인용 탭(07-17): paper_reception 문장(문장 단위 행)을 "인용 논문" 단위로 묶는다.
const R = (over: Partial<Parameters<typeof groupReception>[0][number]>) => ({
  text: "문장", intent: null as string | null, isInfluential: false,
  citingTitle: "T", citingS2Id: null as string | null, citingArxivId: null as string | null,
  url: null as string | null, ...over,
});

describe("groupReception — 피인용 문장을 인용 논문 단위로 (07-17)", () => {
  it("같은 인용 논문(s2Id 키)의 문장들을 한 그룹으로 묶고 intent를 중복 없이 모은다", () => {
    const rows = [
      R({ citingS2Id: "s2-bert", citingTitle: "BERT", text: "We build on X.", intent: "methodology", isInfluential: true }),
      R({ citingS2Id: "s2-bert", citingTitle: "BERT", text: "Following X, we...", intent: "methodology" }),
      R({ citingS2Id: "s2-gpt", citingTitle: "GPT", text: "See also X.", intent: "background" }),
    ];
    const g = groupReception(rows, []);
    expect(g).toHaveLength(2);
    const bert = g.find((x) => x.title === "BERT")!;
    expect(bert.sentences).toEqual(["We build on X.", "Following X, we..."]);
    expect(bert.intents).toEqual(["methodology"]); // 중복 제거
    expect(bert.isInfluential).toBe(true);         // 하나라도 true면 true
  });

  it("실사용(influential) 그룹 우선, 다음 문장 수 내림차순 정렬", () => {
    const rows = [
      R({ citingS2Id: "a", citingTitle: "A", text: "1" }),
      R({ citingS2Id: "a", citingTitle: "A", text: "2" }),
      R({ citingS2Id: "b", citingTitle: "B", text: "1", isInfluential: true }),
      R({ citingS2Id: "c", citingTitle: "C", text: "1" }),
    ];
    const g = groupReception(rows, []);
    expect(g.map((x) => x.title)).toEqual(["B", "A", "C"]);
  });

  it("서재에 있는 인용 논문은 localId로 연결된다(s2Id 또는 arxivId 매칭)", () => {
    const rows = [
      R({ citingS2Id: "s2-bert", citingTitle: "BERT" }),
      R({ citingArxivId: "1810.99999", citingTitle: "Other" }),
    ];
    const corpus = [
      { id: "uuid-bert", s2Id: "s2-bert", arxivId: null },
      { id: "uuid-x", s2Id: null, arxivId: "9999.00000" },
    ];
    const g = groupReception(rows, corpus);
    expect(g.find((x) => x.title === "BERT")!.localId).toBe("uuid-bert");
    expect(g.find((x) => x.title === "Other")!.localId).toBeNull();
  });

  it("s2Id 없으면 arxivId, 그것도 없으면 제목으로 그룹 키를 잡는다", () => {
    const rows = [
      R({ citingTitle: "OnlyTitle", text: "1" }),
      R({ citingTitle: "OnlyTitle", text: "2" }),
    ];
    const g = groupReception(rows, []);
    expect(g).toHaveLength(1);
    expect(g[0].sentences).toHaveLength(2);
  });
});

describe("loadCitedBy — 그룹 + 받은 시각(2026-11-26 — 피인용 탭 머리말의 날짜)", () => {
  it("받은 시각 = 이 논문 문장들의 가장 늦은 created_at(다시 받으면 통째로 갈아 끼운다 — harvest.ts) · 문장이 없으면 그룹 0 · 시각 null", async () => {
    const db = await createTestDb();
    const [p, empty] = await db.insert(papers).values([{ title: "P" }, { title: "Empty" }]).returning();
    await db.insert(paperReception).values([
      { paperId: p.id, source: "s2_context", text: "We build on X.", citingTitle: "A", citingS2Id: "a", createdAt: new Date("2026-11-25T03:00:00Z") },
      { paperId: p.id, source: "s2_context", text: "See X.", citingTitle: "B", citingS2Id: "b", createdAt: new Date("2026-11-25T03:00:01Z") },
    ]);
    const got = await loadCitedBy(db, p.id);
    expect(got.groups.map((g) => g.title).sort()).toEqual(["A", "B"]);
    expect(got.fetchedAt).toEqual(new Date("2026-11-25T03:00:01Z"));
    expect(await loadCitedBy(db, empty.id)).toEqual({ groups: [], fetchedAt: null });
  });
});
