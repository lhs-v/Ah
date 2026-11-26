/**
 * 논문의 기관 한 줄(institutions/display.ts · 기관 스펙 §15) — 지도·서재·팔레트·논문 머리가 읽는 **한 규칙**.
 * 잡는 계약: ① 원천은 paper_institutions 하나 — 순서 = 근거(저자 소속 → 첫 쪽 바이라인 → 논문 단위 기관) → 소속 저자 수 내림 → 이름(코드유닛)
 * ② 이름은 계열 접기(family.ts nameOf — 상위가 있으면 상위 이름)·접은 이름이 겹치면 첫 자리만 — actual은 접기 전 이름(검색 재료)
 * ③ 링크가 없는 논문만 papers.org 폴백(원장으로 접고, 없으면 원문 trim · 빈 값은 없음) ④ 한 줄 = 첫 이름(orgLine) · 검색 한 줄 = actual을 ", "로
 * ⑤ 로더는 논문 id로 좁힐 수 있다 ⑥ 한 줄 화면 넷이 이 모듈을 읽고 옛 사슬("papers.org → 1저자 소속" · CWC organizations)이 돌아오지 않는다.
 * ⑦ slugs = names와 같은 순서의 기관 페이지 열쇠(접은 기관 — 지도 논문 카드의 기관 링크 · 2026-11-26) · 원장에 없는 papers.org 원문은 null(링크 없음).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { paperInstitutions } from "@/db/schema";
import { loadPaperOrgs, orgLine, orgSearchLine, paperOrgsOf, type PaperInstitutionLink } from "@/institutions/display";
import type { InstitutionRow } from "@/institutions/rebuild";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";

const inst = (id: string, name: string, parentId: string | null = null): InstitutionRow => ({ id, slug: id, name, parentId, mergedIntoId: null });
const insts = new Map([
  inst("google", "Google"),
  inst("gdm", "Google DeepMind", "google"),
  inst("gr", "Google Research", "google"),
  inst("alibaba", "Alibaba"),
  inst("qwen", "Qwen Team", "alibaba"),
  inst("mit", "MIT"),
  inst("stanford", "Stanford University"),
].map((i) => [i.id, i] as const));
const link = (paperId: string, institutionId: string, via: PaperInstitutionLink["via"], authorCount: number): PaperInstitutionLink =>
  ({ paperId, institutionId, via, authorCount });

describe("paperOrgsOf — 순수 규칙", () => {
  it("근거 순위 → 소속 저자 수 내림 → 이름(코드유닛) · 상위로 접고 접은 이름이 겹치면 첫 자리만 · actual은 접기 전 이름", () => {
    const got = paperOrgsOf([{ id: "p", org: null }], [
      link("p", "stanford", "author_affiliation", 1),
      link("p", "gr", "author_affiliation", 2),
      link("p", "mit", "author_affiliation", 2), // 같은 저자 수 2 — 이름 코드유닛 순(Google Research < MIT)
      link("p", "gdm", "author_affiliation", 4),
    ], { insts, aliasMap: new Map() });
    expect(got.get("p")).toEqual({
      names: ["Google", "MIT", "Stanford University"], // Google DeepMind(4) → Google Research(2)는 같은 Google → MIT(2) → Stanford(1)
      actual: ["Google DeepMind", "Google Research", "MIT", "Stanford University"],
      slugs: ["google", "mit", "stanford"], // 접은 기관(상위)의 열쇠
    });
  });

  it("근거 순위가 저자 수보다 먼저 — 바이라인·논문 단위 기관은 저자 소속 뒤(재구축 불변식이 깨져도 순서가 흔들리지 않게)", () => {
    const got = paperOrgsOf([{ id: "p", org: null }], [
      link("p", "mit", "paper_org", 9),
      link("p", "qwen", "paper_byline", 5),
      link("p", "stanford", "author_affiliation", 1),
    ], { insts, aliasMap: new Map() });
    expect(got.get("p")).toEqual({ names: ["Stanford University", "Alibaba", "MIT"], actual: ["Stanford University", "Qwen Team", "MIT"], slugs: ["stanford", "alibaba", "mit"] });
  });

  it("링크가 있으면 papers.org는 읽지 않는다 · 없으면 원장으로 접은 papers.org · 원장에 없으면 원문 trim · 빈 값·null은 기관 없음", () => {
    const aliasMap = new Map([["DeepMind", "gdm"], ["Stanford", "stanford"]]);
    const got = paperOrgsOf([
      { id: "linked", org: "OpenAI" },
      { id: "folded", org: " DeepMind " },
      { id: "own", org: "Stanford" },
      { id: "raw", org: "  Mistral  " },
      { id: "blank", org: "   " },
      { id: "none", org: null },
    ], [link("linked", "qwen", "author_affiliation", 2)], { insts, aliasMap });
    expect(Object.fromEntries(got)).toEqual({
      linked: { names: ["Alibaba"], actual: ["Qwen Team"], slugs: ["alibaba"] },
      folded: { names: ["Google"], actual: ["Google DeepMind"], slugs: ["google"] },
      own: { names: ["Stanford University"], actual: ["Stanford University"], slugs: ["stanford"] },
      raw: { names: ["Mistral"], actual: ["Mistral"], slugs: [null] }, // 원장에 없는 원문 — 링크 없음
      blank: { names: [], actual: [], slugs: [] },
      none: { names: [], actual: [], slugs: [] },
    });
  });

  it("넘긴 논문만 · 기관 목록에 없는 id의 링크는 건너뛴다(이름 없는 id를 내지 않는다)", () => {
    const got = paperOrgsOf([{ id: "p", org: null }], [
      link("p", "ghost", "author_affiliation", 3),
      link("p", "mit", "author_affiliation", 1),
      link("other", "mit", "author_affiliation", 1),
    ], { insts, aliasMap: new Map() });
    expect([...got.keys()]).toEqual(["p"]);
    expect(got.get("p")).toEqual({ names: ["MIT"], actual: ["MIT"], slugs: ["mit"] });
  });

  // 계열 한 규칙(family.ts — 11-16): 접기는 흡수처 해소 뒤 상위. 옛 접기(parent_id 한 칸)는 흡수된 상위의 이름("Old Parent")을 냈다.
  it("상위가 흡수됐으면 흡수처 이름으로 접는다 — 링크도 papers.org 폴백도 같은 규칙", () => {
    const withMerged = new Map([
      ...insts,
      ...[
        { id: "alphabet", slug: "alphabet", name: "Alphabet", parentId: null, mergedIntoId: null },
        { id: "old", slug: "old", name: "Old Parent", parentId: null, mergedIntoId: "alphabet" },
        { id: "xlab", slug: "xlab", name: "X Lab", parentId: "old", mergedIntoId: null },
      ].map((i) => [i.id, i] as const),
    ]);
    const got = paperOrgsOf(
      [{ id: "linked", org: null }, { id: "fallback", org: "X" }],
      [link("linked", "xlab", "author_affiliation", 1)],
      { insts: withMerged, aliasMap: new Map([["X", "xlab"]]) },
    );
    expect(got.get("linked")).toEqual({ names: ["Alphabet"], actual: ["X Lab"], slugs: ["alphabet"] });
    expect(got.get("fallback")).toEqual({ names: ["Alphabet"], actual: ["X Lab"], slugs: ["alphabet"] });
  });

  it("orgLine = 첫 이름(지도 카드 orgs[0]과 같은 값) · orgSearchLine = 접기 전 이름을 \", \"로 · 없으면 null", () => {
    expect(orgLine({ names: ["Google", "MIT"], actual: ["Google DeepMind", "MIT"], slugs: ["google", "mit"] })).toBe("Google");
    expect(orgLine({ names: [], actual: [], slugs: [] })).toBeNull();
    expect(orgLine(undefined)).toBeNull();
    expect(orgSearchLine({ names: ["Google", "MIT"], actual: ["Google DeepMind", "MIT"], slugs: ["google", "mit"] })).toBe("Google DeepMind, MIT");
    expect(orgSearchLine({ names: [], actual: [], slugs: [] })).toBeNull();
    expect(orgSearchLine(undefined)).toBeNull();
  });
});

describe("loadPaperOrgs — DB", () => {
  it("paper_institutions(재구축 파생) 한 원천 · 1저자 소속으로 메우지 않는다 · 논문 id로 좁힌다 · 빈 목록은 빈 맵", async () => {
    const db = await createTestDb();
    const google = await seedInstitution(db, "google", { name: "Google" });
    const gdm = await seedInstitution(db, "google-deepmind", { name: "Google DeepMind", parentId: google });
    await seedAlias(db, "DeepMind", gdm, { layer: "paper_org" });
    const linked = await seedPaper(db, { title: "L", org: "OpenAI" });
    const fallback = await seedPaper(db, { title: "F", org: "DeepMind" });
    const bare = await seedPaper(db, { title: "B" });
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, bare, a, 0, "Some Printed Lab"); // 링크가 없으면 저자 소속 문자열을 기관으로 쓰지 않는다
    await db.insert(paperInstitutions).values({ paperId: linked, institutionId: gdm, via: "author_affiliation", authorCount: 2 });
    const all = await loadPaperOrgs(db);
    expect([all.get(linked), all.get(fallback), all.get(bare)]).toEqual([
      { names: ["Google"], actual: ["Google DeepMind"], slugs: ["google"] },
      { names: ["Google"], actual: ["Google DeepMind"], slugs: ["google"] },
      { names: [], actual: [], slugs: [] },
    ]);
    const one = await loadPaperOrgs(db, [fallback]);
    expect([...one.keys()]).toEqual([fallback]);
    expect(await loadPaperOrgs(db, [])).toEqual(new Map());
  });
});

describe("한 줄 화면 배선 — 같은 사실은 칸 하나(기관 스펙 §15)", () => {
  const src = (...rel: string[]) => fs.readFileSync(path.join(process.cwd(), "src", ...rel), "utf8");
  it("지도·서재·팔레트가 display.ts를 읽고 옛 사슬(papers.org → 1저자 소속 · CWC organizations)이 없다 · 논문 머리는 기관 꼬리 자체가 없다(§17.4 — 저자 블록이 맡는다)", () => {
    const surfaces = {
      graph: src("graph", "query2.ts"),
      library: src("app", "library", "library-data.ts"), // 서재 재료(11-26 — 페이지는 이 로더를 한 번 부른다)
      palette: src("app", "api", "palette", "route.ts"),
    };
    for (const [name, text] of Object.entries(surfaces)) {
      expect([name, text.includes('from "@/institutions/display"')]).toEqual([name, true]);
      expect([name, /\.org\s*\?\?\s*\w+\??\.affiliation/.test(text)]).toEqual([name, false]); // p.org ?? fa?.affiliation · paper.org ?? first?.affiliation
      expect([name, /affiliation:\s*paperAuthors\.affiliation\b/.test(text)]).toEqual([name, false]); // 한 줄을 위해 1저자 소속을 읽지 않는다
    }
    expect(surfaces.graph).toContain("paperOrgsOf(paperRows, institutionLinkRows");
    expect(surfaces.graph).not.toMatch(/organizations:\s*papers\.organizations/);
    expect(surfaces.graph).not.toContain("extractOrgs");
    expect(surfaces.library).toContain("org: orgLine(orgsOf.get(p.id)),");
    expect(surfaces.palette).toContain("const org = orgLine(orgs);");
    // 논문 머리(2026-11-16 기관 스펙 §17.4): 메타 줄은 `날짜 · 학회 · 저자 N명` — 기관 한 줄 꼬리도, 옛 사슬도 없다(사람과 그때 소속은 저자 블록 — 자리 줄)
    const paper = src("app", "papers", "[id]", "page.tsx");
    expect(paper).not.toContain('from "@/institutions/display"');
    expect(paper).not.toMatch(/\.org\s*\?\?\s*\w+\??\.affiliation/);
    expect(paper).toContain("loadPaperAuthorBlock(db, id,");
  });
});
