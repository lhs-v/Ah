// tests/institutions/rebuild.test.ts
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { institutionAliases, paperInstitutions } from "@/db/schema";
import {
  aliasDisplayName, loadAliasMap, loadInstitutionsById, rebuildPaperInstitutions, resolveMerged,
} from "@/institutions/rebuild";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";
import { printed, seedPrintedFailed, seedPrintedRead } from "./printed-fixture";
import { cmpStr } from "@/lib/cmp";

const rows = async (db: Awaited<ReturnType<typeof createTestDb>>) =>
  (await db.select().from(paperInstitutions))
    .map((r) => ({ paperId: r.paperId, institutionId: r.institutionId, via: r.via, authorCount: r.authorCount }))
    .sort((a, b) => (a.paperId + a.institutionId).localeCompare(b.paperId + b.institutionId));

describe("rebuildPaperInstitutions — 파생 링크 전량 재생성(§3.4·§7)", () => {
  it("author_affiliation: 같은 논문·같은 기관 저자 수를 author_count로 누적 · 두 번 돌려도 동일(결정론)", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "Google", g);
    await seedAlias(db, "Google Research", g);
    const p = await seedPaper(db, { title: "P1", date: "2023-01-01" });
    const a1 = await seedAuthorRow(db, "a1");
    const a2 = await seedAuthorRow(db, "a2");
    const a3 = await seedAuthorRow(db, "a3");
    await linkAuthor(db, p, a1, 0, "Google");
    await linkAuthor(db, p, a2, 1, " Google Research ");   // trim만으로 원장 raw와 조인된다
    await linkAuthor(db, p, a3, 2, "Nowhere Inst");        // 원장에 없음 → 링크 없음
    const r1 = await rebuildPaperInstitutions(db);
    const first = await rows(db);
    const r2 = await rebuildPaperInstitutions(db);
    expect(r1).toEqual({ links: 1 });
    expect(r2).toEqual(r1);
    expect(first).toEqual([{ paperId: p, institutionId: g, via: "author_affiliation", authorCount: 2 }]);
    expect(await rows(db)).toEqual(first);
  });

  it("affiliations 배열 전부(기관 후속 ⑤) — 겸직 저자는 두 기관에 각 +1 · 같은 저자의 같은 기관(표기 둘)은 1회", async () => {
    const db = await createTestDb();
    const mit = await seedInstitution(db, "mit");
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "MIT", mit);
    await seedAlias(db, "MIT CSAIL", mit);
    await seedAlias(db, "Google", g);
    const p = await seedPaper(db, { title: "P", date: "2023-01-01" });
    const a1 = await seedAuthorRow(db, "a1");
    const a2 = await seedAuthorRow(db, "a2");
    await linkAuthor(db, p, a1, 0, "MIT", ["MIT", "Google"]);        // 겸직 → MIT +1 · Google +1
    await linkAuthor(db, p, a2, 1, "MIT", ["MIT", "MIT CSAIL"]);     // 같은 기관 표기 둘 → MIT +1(1회)
    await rebuildPaperInstitutions(db);
    const first = await rows(db);
    expect(first).toEqual([
      { paperId: p, institutionId: mit, via: "author_affiliation", authorCount: 2 },
      { paperId: p, institutionId: g, via: "author_affiliation", authorCount: 1 },
    ].sort((x, y) => (x.paperId + x.institutionId).localeCompare(y.paperId + y.institutionId)));
    await rebuildPaperInstitutions(db);
    expect(await rows(db)).toEqual(first);
  });

  it("affiliation 컬럼은 더 읽지 않는다 — 배열이 비면(affiliation만 있어도) 링크 없음", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "Google", g);
    const p = await seedPaper(db, { title: "P", date: "2023-01-01" });
    await linkAuthor(db, p, await seedAuthorRow(db, "a"), 0, "Google", []);
    await rebuildPaperInstitutions(db);
    expect(await rows(db)).toEqual([]);
  });

  it("DELETE 전량 + INSERT — 원천에서 사라진 링크(고아 행)는 남지 않는다", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    const p = await seedPaper(db, { title: "P", date: "2023-01-01" });
    await db.insert(paperInstitutions).values({ paperId: p, institutionId: g, via: "paper_org", authorCount: 0 }); // 원천 없는 잔재
    await rebuildPaperInstitutions(db);
    expect(await rows(db)).toEqual([]);
  });

  it("재지정 뒤 반영 — aliases.institution_id를 바꾸고 재구축하면 링크가 옮겨간다(재구축은 aliases를 읽기만)", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    const m = await seedInstitution(db, "meta");
    await seedAlias(db, "FAIR", g); // 오접
    const p = await seedPaper(db, { title: "P", date: "2023-01-01" });
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, p, a, 0, "FAIR");
    await rebuildPaperInstitutions(db);
    expect((await rows(db))[0].institutionId).toBe(g);
    await db.update(institutionAliases).set({ institutionId: m, source: "manual" }).where(eq(institutionAliases.raw, "FAIR"));
    await rebuildPaperInstitutions(db);
    expect(await rows(db)).toEqual([{ paperId: p, institutionId: m, via: "author_affiliation", authorCount: 1 }]);
  });

  it("paper_org 보조 규칙 — 그 논문에 author_affiliation 링크가 하나도 없을 때만 papers.org를 보탠다(author_count 0)", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    const dm = await seedInstitution(db, "google-deepmind", { parentId: g });
    await seedAlias(db, "Google", g, { layer: "paper_org" });
    await seedAlias(db, "Google DeepMind", dm);
    // 세밀한 값이 있는 논문: org=Google은 무시된다(모기업 수준이 세밀한 값을 덮지 않게)
    const p1 = await seedPaper(db, { title: "P1", date: "2023-01-01", org: "Google" });
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, p1, a, 0, "Google DeepMind");
    // 저자 소속이 하나도 안 접힌 논문: org로 보탠다
    const p2 = await seedPaper(db, { title: "P2", date: "2023-01-01", org: "Google" });
    await linkAuthor(db, p2, a, 0, "Unknown Lab");
    // org도 미접힘 → 링크 없음
    await seedPaper(db, { title: "P3", date: "2023-01-01", org: "Nowhere" });
    await rebuildPaperInstitutions(db);
    expect(await rows(db)).toEqual([
      { paperId: p1, institutionId: dm, via: "author_affiliation", authorCount: 1 },
      { paperId: p2, institutionId: g, via: "paper_org", authorCount: 0 },
    ].sort((x, y) => (x.paperId + x.institutionId).localeCompare(y.paperId + y.institutionId)));
  });

  it("흡수처 접힘 — merged_into 기관은 링크에 남지 않고 흡수처로 합산된다(사슬도 끝까지)", async () => {
    const db = await createTestDb();
    const meta = await seedInstitution(db, "meta");
    const fair = await seedInstitution(db, "fair", { mergedIntoId: meta });
    const old = await seedInstitution(db, "facebook-ai", { mergedIntoId: fair }); // old → fair → meta
    await seedAlias(db, "FAIR", fair);
    await seedAlias(db, "Facebook AI", old);
    await seedAlias(db, "Meta AI", meta);
    const p = await seedPaper(db, { title: "P", date: "2023-01-01" });
    const a1 = await seedAuthorRow(db, "a1"); const a2 = await seedAuthorRow(db, "a2"); const a3 = await seedAuthorRow(db, "a3");
    await linkAuthor(db, p, a1, 0, "FAIR");
    await linkAuthor(db, p, a2, 1, "Facebook AI");
    await linkAuthor(db, p, a3, 2, "Meta AI");
    await rebuildPaperInstitutions(db);
    expect(await rows(db)).toEqual([{ paperId: p, institutionId: meta, via: "author_affiliation", authorCount: 3 }]);
    const map = await loadAliasMap(db);
    expect([map.get("FAIR"), map.get("Facebook AI"), map.get("Meta AI")]).toEqual([meta, meta, meta]);
  });

  it("resolveMerged — 순환은 자기 자신에서 멈춘다(가드는 apply·API가 강제 — 여기선 무한 루프만 방어)", () => {
    const m = new Map<string, string | null>([["a", "b"], ["b", "a"]]);
    expect(resolveMerged("a", m)).toBe("b");
    expect(resolveMerged("c", m)).toBe("c");
  });

  it("aliasDisplayName — 상위 있으면 상위 name · 없으면 자기 name · 미접힘·institution_id null은 raw trim", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google", { name: "Google" });
    const dm = await seedInstitution(db, "google-deepmind", { name: "Google DeepMind", parentId: g });
    const ai2 = await seedInstitution(db, "ai2", { name: "Allen Institute for AI" });
    await seedAlias(db, "DeepMind", dm);
    await seedAlias(db, "AI2", ai2);
    await seedAlias(db, "Independent", null, { source: "llm" }); // 기관 아님 판정
    const insts = await loadInstitutionsById(db);
    const map = await loadAliasMap(db, insts);
    expect(aliasDisplayName(map, insts, "DeepMind")).toBe("Google");
    expect(aliasDisplayName(map, insts, " AI2 ")).toBe("Allen Institute for AI");
    expect(aliasDisplayName(map, insts, "Independent")).toBe("Independent");
    expect(aliasDisplayName(map, insts, "  Oxford University  ")).toBe("Oxford University");
  });
});

describe("rebuildPaperInstitutions — ② 첫 쪽 바이라인(§15.2: 저자 위치 없는 논문 당시 기관 → via paper_byline)", () => {
  const sortLinks = <T extends { paperId: string; institutionId: string }>(xs: T[]): T[] =>
    [...xs].sort((a, b) => cmpStr(a.paperId, b.paperId) || cmpStr(a.institutionId, b.institutionId));

  it("바이라인만 있는 논문도 링크를 얻는다(author_count 0) · 두 이름이 한 기관이면 1행 · now_at·위치 있는 이름·실패 기록은 바이라인이 아니다", async () => {
    const db = await createTestDb();
    const alibaba = await seedInstitution(db, "alibaba", { name: "Alibaba" });
    const qwen = await seedInstitution(db, "qwen-team", { name: "Qwen Team", parentId: alibaba });
    const mit = await seedInstitution(db, "mit");
    const later = await seedInstitution(db, "later-lab");
    await seedAlias(db, "Qwen Team", qwen, { layer: "paper_byline" });
    await seedAlias(db, "Qwen", qwen, { layer: "paper_byline" });
    await seedAlias(db, "MIT", mit);
    await seedAlias(db, "Later Lab", later);
    // 팀 보고서 — 저자 행은 있어도 저자별 소속이 없다(①이 비어 있다)
    const p = await seedPaper(db, { title: "Qwen report", date: "2024-01-01" });
    await linkAuthor(db, p, await seedAuthorRow(db, "a"), 0, null);
    await seedPrintedRead(db, p, [
      printed(" Qwen Team ", [], "team"),   // trim만으로 원장 raw와 조인된다
      printed("Qwen"),                      // 같은 기관으로 접히는 둘째 바이라인 — 그 논문에 1행
      printed("MIT", [0]),                  // 위치 있는 이름은 저자 행(①)으로만 들어온다 — 여기선 읽지 않는다
      printed("Later Lab", [], "now_at"),   // 논문 당시 소속이 아니다
    ]);
    const failed = await seedPaper(db, { title: "unread", date: "2024-01-01" });
    await seedPrintedFailed(db, failed);
    await seedPaper(db, { title: "never read", date: "2024-01-01" }); // printed_affiliations null

    const r1 = await rebuildPaperInstitutions(db);
    const first = await rows(db);
    expect(r1).toEqual({ links: 1 });
    // 링크는 실제 표기의 기관(Qwen Team)에 붙는다 — 상위(Alibaba)로 접는 것은 소비처 몫(aliasDisplayName·collapseToParent)
    expect(first).toEqual([{ paperId: p, institutionId: qwen, via: "paper_byline", authorCount: 0 }]);
    await rebuildPaperInstitutions(db);
    expect(await rows(db)).toEqual(first); // 결정론
  });

  it("①에 이미 있는 기관은 바이라인으로 다시 붙지 않는다(저자 수 행이 남는다) · ①에 없는 바이라인 기관만 보탠다", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    const dm = await seedInstitution(db, "google-deepmind", { parentId: g });
    const gemini = await seedInstitution(db, "gemini-team", { parentId: g });
    await seedAlias(db, "Google DeepMind", dm);
    await seedAlias(db, "DeepMind", dm);
    await seedAlias(db, "Gemini Team", gemini, { layer: "paper_byline" });
    const p = await seedPaper(db, { title: "P", date: "2024-01-01" });
    await linkAuthor(db, p, await seedAuthorRow(db, "a1"), 0, "Google DeepMind");
    await linkAuthor(db, p, await seedAuthorRow(db, "a2"), 1, "DeepMind");
    await seedPrintedRead(db, p, [
      printed("Google DeepMind", [0]),
      printed("DeepMind", [1]),
      printed("DeepMind"),               // 목록 밖 저자의 소속 — 이미 ①에 있는 기관(같은 PK를 두 번 넣으면 INSERT가 깨진다)
      printed("Gemini Team", [], "team"),
    ]);
    await rebuildPaperInstitutions(db);
    expect(sortLinks(await rows(db))).toEqual(sortLinks([
      { paperId: p, institutionId: dm, via: "author_affiliation", authorCount: 2 },
      { paperId: p, institutionId: gemini, via: "paper_byline", authorCount: 0 },
    ]));
  });

  it("③ papers.org는 바이라인 링크가 있으면 건너뛴다 — 바이라인이 안 접히면(원장 없음·pending·기관 아님) 그대로 폴백한다", async () => {
    const db = await createTestDb();
    const alibaba = await seedInstitution(db, "alibaba");
    const qwen = await seedInstitution(db, "qwen-team", { parentId: alibaba });
    await seedAlias(db, "Alibaba", alibaba, { layer: "paper_org" });
    await seedAlias(db, "Qwen Team", qwen, { layer: "paper_byline" });
    await seedAlias(db, "Pending Team", null, { source: "pending", layer: "paper_byline" });
    await seedAlias(db, "Not An Org", null, { source: "llm", layer: "paper_byline" });
    // 바이라인이 접힌 논문: org(모기업 수준)는 보태지 않는다
    const p1 = await seedPaper(db, { title: "P1", date: "2024-01-01", org: "Alibaba" });
    await seedPrintedRead(db, p1, [printed("Qwen Team", [], "team")]);
    // 바이라인이 하나도 안 접힌 논문: org로 폴백
    const p2 = await seedPaper(db, { title: "P2", date: "2024-01-01", org: "Alibaba" });
    await seedPrintedRead(db, p2, [printed("Pending Team", [], "team"), printed("Not An Org"), printed("Nowhere Team")]);
    // 아직 안 읽은 논문: 전처럼 org
    const p3 = await seedPaper(db, { title: "P3", date: "2024-01-01", org: "Alibaba" });
    await rebuildPaperInstitutions(db);
    expect(sortLinks(await rows(db))).toEqual(sortLinks([
      { paperId: p1, institutionId: qwen, via: "paper_byline", authorCount: 0 },
      { paperId: p2, institutionId: alibaba, via: "paper_org", authorCount: 0 },
      { paperId: p3, institutionId: alibaba, via: "paper_org", authorCount: 0 },
    ]));
  });

  it("바이라인 기관도 흡수처로 접힌다(merged_into 사슬)", async () => {
    const db = await createTestDb();
    const meta = await seedInstitution(db, "meta");
    const fair = await seedInstitution(db, "fair", { mergedIntoId: meta });
    await seedAlias(db, "FAIR Team", fair, { layer: "paper_byline" });
    const p = await seedPaper(db, { title: "P", date: "2024-01-01" });
    await seedPrintedRead(db, p, [printed("FAIR Team", [], "team")]);
    await rebuildPaperInstitutions(db);
    expect(await rows(db)).toEqual([{ paperId: p, institutionId: meta, via: "paper_byline", authorCount: 0 }]);
  });
});
