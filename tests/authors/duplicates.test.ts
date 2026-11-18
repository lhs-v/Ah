/**
 * 같은 사람 두 저자 행 규칙(src/authors/duplicates.ts findDuplicates — 순수, 저자 스펙 §17.4). 재료를 손으로 짓는다: 저자·논문(팀 크기)·첫 쪽 소속·
 * 바이라인. 흔한 이름 판정이 서재 크기에 기대므로 이름이 겹치지 않는 채움 행(filler)을 넣어 실제 서재처럼 드문 이름을 만든다.
 */
import { describe, it, expect } from "vitest";
import {
  CLOSE_TEAM_MAX, compareCanonical, findDuplicates, pairKey,
  type DupAuthor, type DupPaper, type DupPlace, type DuplicateMaterial,
} from "@/authors/duplicates";

type Spec = { id: string; name: string; papers: string[]; verified?: boolean; ambiguous?: boolean; s2?: string | null };

function material(
  specs: Spec[], paperTeams: Record<string, { year: number; extra?: number; coauthors?: string[] }>,
  opts: { printed?: Record<string, DupPlace[]>; bylines?: Record<string, string[]>; distinct?: [string, string][]; undone?: [string, string][] } = {},
): DuplicateMaterial {
  const authors = new Map<string, DupAuthor>();
  const add = (s: Spec) => authors.set(s.id, {
    id: s.id, name: s.name, slug: s.id, s2AuthorId: s.s2 === undefined ? `s2-${s.id}` : s.s2,
    verified: s.verified ?? false, ambiguous: s.ambiguous ?? false, paperIds: s.papers,
  });
  specs.forEach(add);
  for (let i = 0; i < 60; i++) add({ id: `filler${i}`, name: `Filler${i} Zed${i}`, papers: [] }); // 이름이 겹치지 않는 채움 행
  const papers = new Map<string, DupPaper>();
  for (const [id, t] of Object.entries(paperTeams)) {
    const members = specs.filter((s) => s.papers.includes(id)).map((s) => s.id);
    const extra = Array.from({ length: t.extra ?? 0 }, (_, i) => `x-${id}-${i}`); // 서재 밖 저자 자리(팀 크기만 늘린다)
    papers.set(id, { id, title: id, year: t.year, authorIds: [...members, ...(t.coauthors ?? []), ...extra] });
  }
  return {
    authors, papers,
    printed: new Map(Object.entries(opts.printed ?? {})), bylines: new Map(Object.entries(opts.bylines ?? {})),
    familyName: new Map([["inst-a", "Anthropic"], ["inst-o", "OpenAI"], ["inst-x", "Inst X"], ["inst-y", "Inst Y"]]),
    distinct: new Set((opts.distinct ?? []).map(([a, b]) => pairKey(a, b))),
    undone: new Set((opts.undone ?? []).map(([a, b]) => pairKey(a, b))),
  };
}

/** 함께 쓴 사람 둘(co1·co2)을 서재 저자로 — 두 행이 각자 다른 논문에서 그들과 함께 적힌다. */
const CO: Spec[] = [{ id: "co1", name: "Coa One", papers: ["p1", "p2"] }, { id: "co2", name: "Cob Two", papers: ["p1", "p2"] }];

describe("결과 — auto · card · none", () => {
  it("가까운 함께 쓴 사람 둘 → auto(close2) · 정본 = 서재 논문 많은 쪽", () => {
    const m = material([
      { id: "a", name: "Mira Doe", papers: ["p1", "p3"] }, { id: "b", name: "M. Doe", papers: ["p2"] }, ...CO,
    ], { p1: { year: 2021 }, p2: { year: 2022 }, p3: { year: 2023 } });
    const f = findDuplicates(m);
    expect(f.pairs).toHaveLength(1);
    expect(f.pairs[0]).toMatchObject({ outcome: "auto", evidence: { match: "initial", closeCoauthors: 2, pieces: ["close2"] } });
    expect(f.clusters).toEqual([{ canonicalId: "a", members: [{ id: "b", evidence: f.pairs[0].evidence }] }]);
    expect(f.cards).toEqual([]);
  });

  it("사용자 예 — Askell: 함께 쓴 사람 하나 + 같은 기관 ±2년 → auto(close1_inst)", () => {
    const m = material([
      { id: "amanda", name: "Amanda Askell", papers: ["p1", "p3"], verified: true }, { id: "a-askell", name: "A. Askell", papers: ["p2"] },
      { id: "co1", name: "Coa One", papers: ["p1", "p2"] },
    ], { p1: { year: 2022 }, p2: { year: 2023 }, p3: { year: 2020 } }, {
      printed: { amanda: [{ familyId: "inst-a", year: 2022 }], "a-askell": [{ familyId: "inst-a", year: 2023 }] },
    });
    const [p] = findDuplicates(m).pairs;
    expect(p).toMatchObject({ outcome: "auto", evidence: { pieces: ["close1_inst"], sameInstitution: [{ name: "Anthropic" }] } });
    expect([...p.evidence.sameInstitution[0].years].sort()).toEqual([2022, 2023]); // 해는 쌍(a·b) 순서
  });

  it("사용자 예 — Kaiser: 같은 이름(Ł) · 큰 보고서에서만 함께 적힘 + 같은 기관 바이라인 → auto(org) · 정본 = 발음 기호 쪽은 편수 다음", () => {
    const big = CLOSE_TEAM_MAX + 5;
    const m = material([
      { id: "lk", name: "Łukasz Kaiser", papers: ["r1", "r3"] }, { id: "lk2", name: "Lukasz Kaiser", papers: ["r2"] },
      { id: "co1", name: "Coa One", papers: ["r1", "r2"] }, { id: "co2", name: "Cob Two", papers: ["r1", "r2"] },
    ], { r1: { year: 2021, extra: big }, r2: { year: 2023, extra: big }, r3: { year: 2017 } }, {
      bylines: { r1: ["inst-o"], r2: ["inst-o"] },
    });
    const [p] = findDuplicates(m).pairs;
    expect(p).toMatchObject({ outcome: "auto", evidence: { match: "exact", closeCoauthors: 0, reportCoauthors: 2, sameOrg: true, pieces: ["org"] } });
    expect(findDuplicates(m).clusters[0].canonicalId).toBe("lk");
  });

  it("앞부분 이름(prefix)은 근거가 세도 auto가 아니다 → card", () => {
    const m = material([{ id: "a", name: "Tobias Roe", papers: ["p1"] }, { id: "b", name: "Tobi Roe", papers: ["p2"] }, ...CO],
      { p1: { year: 2021 }, p2: { year: 2022 } });
    expect(findDuplicates(m).pairs[0]).toMatchObject({ outcome: "card", evidence: { match: "prefix", pieces: ["close2"] } });
    expect(findDuplicates(m).cards).toHaveLength(1);
  });

  it("흔한 이름(같은 꼴 3행)은 조각 둘이 있어야 auto · 큰 보고서에서만 겹치면 none", () => {
    const rows: Spec[] = [
      { id: "w1", name: "Wei Kowal", papers: ["p1"] }, { id: "w2", name: "Wei Kowal", papers: ["p2"] }, { id: "w3", name: "Wei Kowal", papers: ["r9"] },
      ...CO,
    ];
    const one = findDuplicates(material(rows, { p1: { year: 2021 }, p2: { year: 2022 }, r9: { year: 2022, extra: 80 } }));
    expect(one.pairs.find((p) => pairKey(p.a, p.b) === pairKey("w1", "w2"))).toMatchObject({ outcome: "card", evidence: { common: { common: true } } });
    const two = findDuplicates(material(rows, { p1: { year: 2021 }, p2: { year: 2022 }, r9: { year: 2022, extra: 80 } }, {
      printed: { w1: [{ familyId: "inst-x", year: 2021 }], w2: [{ familyId: "inst-x", year: 2022 }] },
    }));
    expect(two.pairs.find((p) => pairKey(p.a, p.b) === pairKey("w1", "w2"))).toMatchObject({ outcome: "auto", evidence: { pieces: ["close2", "close1_inst"] } });
    expect(two.pairs.find((p) => pairKey(p.a, p.b) === pairKey("w1", "w3"))?.outcome).toBe("none");
  });

  it("같은 논문의 두 저자는 후보가 아니다 · '다른 사람' 판단도 · 엇갈림·되돌린 합치기·모호 판정은 auto가 아니다", () => {
    const co = findDuplicates(material([{ id: "a", name: "Mira Doe", papers: ["p1"] }, { id: "b", name: "M. Doe", papers: ["p1"] }], { p1: { year: 2021 } }));
    expect(co.pairs).toEqual([]);
    expect(co.coAuthorPairs).toBe(1);
    const base: Spec[] = [{ id: "a", name: "Mira Doe", papers: ["p1"] }, { id: "b", name: "M. Doe", papers: ["p2"] }, ...CO];
    const teams = { p1: { year: 2021 }, p2: { year: 2021 } };
    expect(findDuplicates(material(base, teams, { distinct: [["b", "a"]] })).pairs).toEqual([]);
    expect(findDuplicates(material(base, teams, {
      printed: { a: [{ familyId: "inst-x", year: 2021 }], b: [{ familyId: "inst-y", year: 2021 }] },
    })).pairs[0]).toMatchObject({ outcome: "card", evidence: { conflict: true } });
    expect(findDuplicates(material(base, teams, { undone: [["a", "b"]] })).pairs[0]).toMatchObject({ outcome: "card", evidence: { undoneBefore: true } });
    expect(findDuplicates(material([{ ...base[0], ambiguous: true }, ...base.slice(1)], teams)).pairs[0].outcome).toBe("card");
  });

  it("자동 무리는 모든 두 행이 후보일 때만 — 깨지면 그 auto 쌍은 card로", () => {
    // b~a·b~c는 auto지만 a와 c는 같은 논문(p9)의 두 저자라 같은 사람일 수 없다 → 무리째 카드
    const m = material([
      { id: "a", name: "Mira Doe", papers: ["p1", "p9"] }, { id: "b", name: "M. Doe", papers: ["p2"] }, { id: "c", name: "Mira Q. Doe", papers: ["p3", "p9"] },
      { id: "co1", name: "Coa One", papers: ["p1", "p2", "p3"] }, { id: "co2", name: "Cob Two", papers: ["p1", "p2", "p3"] },
    ], { p1: { year: 2021 }, p2: { year: 2021 }, p3: { year: 2021 }, p9: { year: 2021 } });
    const f = findDuplicates(m);
    expect(f.clusters).toEqual([]);
    expect(f.pairs.map((p) => p.outcome).sort()).toEqual(["card", "card"]);
    expect(f.coAuthorPairs).toBe(1);
  });
});

describe("정본 순서", () => {
  const row = (over: Partial<DupAuthor>): DupAuthor => ({ id: "x", name: "Lukasz Kaiser", slug: "x", s2AuthorId: "1", verified: false, ambiguous: false, paperIds: ["p"], ...over });
  it("서재 논문 → 검증 → 긴 이름 → 발음 기호 → S2 id → slug", () => {
    expect(compareCanonical(row({ paperIds: ["p", "q"] }), row({ verified: true }))).toBeLessThan(0);
    expect(compareCanonical(row({ verified: true }), row({ name: "Lukasz Kaiser Full" }))).toBeLessThan(0);
    expect(compareCanonical(row({ name: "Amanda Askell" }), row({ name: "A. Askell" }))).toBeLessThan(0);
    expect(compareCanonical(row({ name: "Łukasz Kaiser", slug: "z" }), row({ slug: "a" }))).toBeLessThan(0);
  });
});
