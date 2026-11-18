// tests/institutions/seed.test.ts
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { entityRelations, institutionAliases, institutions, paperInstitutions } from "@/db/schema";
import { SEED_ALIASES, SEED_INSTITUTIONS } from "@/institutions/normalize";
import { loadInstitutionRelations, recordInstitutionRelation } from "@/institutions/relations";
import { applySeedAliases, seedRelations } from "@/institutions/seed";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";
import { printed, seedPrintedFailed, seedPrintedRead } from "./printed-fixture";
import { cmpStr } from "@/lib/cmp";

const UNKNOWN = "Zzz Qqq Nowhere Institute"; // 어떤 씨앗 key와도 토큰 일치하지 않는 표기
const seedRaw = SEED_ALIASES[0].key;          // preprocess 고정점(T2 무결성) — classifyRaw가 rule로 접는다
const seedSlug = SEED_ALIASES[0].slug;

describe("applySeedAliases — 씨앗 층 distinct raw → 없는 raw만 rule|pending, 씨앗 기관 upsert, 끝에 재구축(§4)", () => {
  it("저자·논문 기관·현 소속 층(paper_authors.affiliation·papers.org·authors.current_affiliation)에서 raw를 모아 layer는 처음 발견된 층", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "P", date: "2023-01-01", org: "Org Layer Only" });
    const a = await seedAuthorRow(db, "a", { currentAffiliation: "Current Layer Only" });
    await linkAuthor(db, p, a, 0, ` ${UNKNOWN} `); // trim만 — 원장 raw는 공백 없이
    const r = await applySeedAliases(db);
    const rows = await db.select().from(institutionAliases).orderBy(institutionAliases.raw);
    expect(rows.map((x) => [x.raw, x.source, x.layer, x.institutionId])).toEqual([
      ["Current Layer Only", "pending", "current_affiliation", null],
      ["Org Layer Only", "pending", "paper_org", null],
      [UNKNOWN, "pending", "author_affiliation", null],
    ]);
    expect(r.aliases).toEqual({ rule: 0, pending: 3 });
    expect(r.institutions).toBe(SEED_INSTITUTIONS.length);
  });

  it("author_affiliation 층은 affiliations 배열 전부를 모은다(기관 후속 ⑤ — 겸직의 둘째 소속도 원장에 들어온다)", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "P", date: "2023-01-01" });
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, p, a, 0, UNKNOWN, [UNKNOWN, " Zzz Second Lab "]);
    await applySeedAliases(db);
    const rows = await db.select().from(institutionAliases);
    expect(rows.map((x) => [x.raw, x.source, x.layer]).sort()).toEqual([
      ["Zzz Second Lab", "pending", "author_affiliation"],
      [UNKNOWN, "pending", "author_affiliation"],
    ].sort());
  });

  it("씨앗 key와 일치하는 raw는 rule(decided_at 세움) + 그 slug 기관에 접히고, 링크가 재구축된다", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "P", date: "2023-01-01" });
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, p, a, 0, seedRaw);
    const r = await applySeedAliases(db);
    const [inst] = await db.select().from(institutions).where(eq(institutions.slug, seedSlug));
    const [alias] = await db.select().from(institutionAliases).where(eq(institutionAliases.raw, seedRaw));
    expect(alias.source).toBe("rule");
    expect(alias.decidedAt).not.toBeNull();
    // rule이 가리키는 기관 id: merged 씨앗이면 재구축은 흡수처로 접지만 alias 행 자체는 그 slug의 id를 든다
    expect(alias.institutionId).toBe(inst.id);
    expect(r.aliases.rule).toBe(1);
    expect(r.links).toBe(1);
    expect(await db.select().from(paperInstitutions)).toHaveLength(1);
  });

  it("기존 행은 건드리지 않는다 — manual·llm(기관 아님) 행이 rule로 덮이지 않고, 두 번 돌려도 멱등", async () => {
    const db = await createTestDb();
    const mine = await seedInstitution(db, "my-inst");
    await seedAlias(db, seedRaw, mine, { source: "manual" });        // 사용자가 씨앗과 다르게 접어 둠
    await seedAlias(db, UNKNOWN, null, { source: "llm" });           // LLM "기관 아님" 판정
    const p = await seedPaper(db, { title: "P", date: "2023-01-01" });
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, p, a, 0, seedRaw);
    await linkAuthor(db, p, await seedAuthorRow(db, "b"), 1, UNKNOWN);
    const r1 = await applySeedAliases(db);
    const r2 = await applySeedAliases(db);
    expect(r1.aliases).toEqual({ rule: 0, pending: 0 });
    expect(r2).toEqual({ ...r1, institutions: 0 });
    // DB 정렬(PGlite 기본 collation: 대문자 < 소문자)과 localeCompare가 어긋나므로 양쪽을 같은 비교기로 정렬한다.
    const byRaw = (x: unknown[], y: unknown[]) => String(x[0]).localeCompare(String(y[0]));
    const rows = await db.select().from(institutionAliases);
    expect(rows.map((x) => [x.raw, x.source, x.institutionId]).sort(byRaw)).toEqual([
      [UNKNOWN, "llm", null], [seedRaw, "manual", mine],
    ].sort(byRaw));
  });

  it("씨앗 기관은 한 번만 넣는다(§16) — 이미 있는 행은 name·프로필 마커 그대로, 없는 slug만 INSERT · parent·merged는 관계(source seed)로 서고 캐시가 따른다", async () => {
    const db = await createTestDb();
    const s = SEED_INSTITUTIONS[0];
    const checked = new Date("2026-09-01T00:00:00Z");
    await db.insert(institutions).values({ slug: s.slug, name: "old name", profileCheckedAt: checked, verifyAttempts: 2 });
    const r = await applySeedAliases(db);
    const [row] = await db.select().from(institutions).where(eq(institutions.slug, s.slug));
    expect(row.name).toBe("old name"); // 사람·승격이 바꾼 이름을 씨앗값으로 되돌리지 않는다
    expect(row.profileCheckedAt?.toISOString()).toBe(checked.toISOString());
    expect(row.verifyAttempts).toBe(2);
    expect(r.institutions).toBe(SEED_INSTITUTIONS.length - 1); // 신규 INSERT 수(기존 1행 제외)
    // parent·merged가 slug → id로 풀린다(씨앗 무결성: 둘 다 목록 안에 존재)
    const all = await db.select().from(institutions);
    const bySlug = new Map(all.map((x) => [x.slug, x]));
    for (const seed of SEED_INSTITUTIONS) {
      const row = bySlug.get(seed.slug)!;
      expect(row.parentId).toBe(seed.parent ? bySlug.get(seed.parent)!.id : null);
      expect(row.mergedIntoId).toBe(seed.mergedInto ? bySlug.get(seed.mergedInto)!.id : null);
    }
    const rels = await loadInstitutionRelations(db);
    expect(rels).toHaveLength(seedRelations().length);
    expect(rels.every((x) => x.source === "seed" && x.current)).toBe(true);
    // Google Brain·DeepMind → Google DeepMind만 날짜가 있다(2023-04-20 발표) · 나머지 씨앗 관계는 모른다(null)
    const dated = ["google-brain", "deepmind"].map((slug) => rels.find((x) => x.subjectId === bySlug.get(slug)!.id)!);
    for (const r of dated) expect([r.kind, r.objectId, r.validFrom]).toEqual(["merged_into", bySlug.get("google-deepmind")!.id, "2023-04-20"]);
    expect(rels.filter((x) => !dated.includes(x)).every((x) => x.validFrom === null)).toBe(true);

    // 두 번째 적용은 아무것도 더하지 않는다(관계 행도)
    expect((await applySeedAliases(db)).institutions).toBe(0);
    expect(await loadInstitutionRelations(db, { includeSuperseded: true })).toHaveLength(seedRelations().length);
  });

  it("씨앗은 바뀐 상위를 다시 덮지 않는다(§16) — 승격이 바꾼 관계도, 관계 행이 생기기 전의 옛 캐시 값도 존중한다", async () => {
    const db = await createTestDb();
    await applySeedAliases(db);
    const id = async (slug: string) => (await db.select({ id: institutions.id }).from(institutions).where(eq(institutions.slug, slug)))[0].id;
    const parentOf = async (slug: string) => (await db.select({ p: institutions.parentId }).from(institutions).where(eq(institutions.slug, slug)))[0].p;
    // ① 관계로 바뀐 상위 — Google Research를 Alphabet 아래로(승격 판정). 씨앗 관계는 대체된다.
    const alphabet = await seedInstitution(db, "alphabet", { name: "Alphabet" });
    await recordInstitutionRelation(db, { subjectId: await id("google-research"), kind: "part_of", objectId: alphabet, source: "llm" });
    expect(await parentOf("google-research")).toBe(alphabet);
    // ② 관계 행 없이 캐시만 바뀐 옛 값(이행 백필 전) — 씨앗 관계가 아직 없는 기관(새 DB를 흉내 내려고 그 기관의 씨앗 관계를 지운다)
    const msr = await id("microsoft-research");
    await db.delete(entityRelations).where(eq(entityRelations.subjectId, msr));
    await db.update(institutions).set({ parentId: alphabet }).where(eq(institutions.id, msr));

    await applySeedAliases(db);
    expect(await parentOf("google-research")).toBe(alphabet);
    expect(await parentOf("microsoft-research")).toBe(alphabet);
    expect(await loadInstitutionRelations(db, { institutionIds: [msr] })).toEqual([]); // 씨앗이 옛 값과 다른 관계를 세우지 않았다
  });

  it("빈 문자열·공백만인 원천 값은 raw로 세지 않는다", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "P", date: "2023-01-01", org: "   " });
    await linkAuthor(db, p, await seedAuthorRow(db, "a"), 0, "");
    const r = await applySeedAliases(db);
    expect(r.aliases).toEqual({ rule: 0, pending: 0 });
    expect(await db.select().from(institutionAliases)).toHaveLength(0);
  });
});

describe("applySeedAliases — 첫 쪽 바이라인 층 paper_byline(§15.2: 저자 층 다음 · papers.org 앞)", () => {
  it("새 바이라인 이름은 paper_byline 층 pending · 저자 층에도 있으면 author_affiliation · org에도 있으면 paper_byline이 먼저", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "P", date: "2024-01-01", org: "Zzz Org Too" });
    await linkAuthor(db, p, await seedAuthorRow(db, "a"), 0, "Zzz Shared Lab");
    await seedPrintedRead(db, p, [
      printed("Zzz Shared Lab", [0]),
      printed(" Zzz Byline Team ", [], "team"), // trim만 — 원장 raw는 공백 없이
      printed("Zzz Shared Lab"),                // 목록 밖 저자도 같은 이름 — 저자 층이 먼저 발견했다
      printed("Zzz Org Too"),                   // papers.org와 같은 이름 — 바이라인 층이 먼저
      printed("Zzz Positioned Only", [1]),      // 위치 있는 이름은 저자 행으로만 들어온다(저자 행 없음 → 모으지 않음)
      printed("Zzz Now Lab", [], "now_at"),     // 논문 당시 소속이 아니다
    ]);
    await seedPrintedFailed(db, await seedPaper(db, { title: "unread", date: "2024-01-01" }));
    const r = await applySeedAliases(db);
    const rows = await db.select().from(institutionAliases);
    expect(rows.map((x) => [x.raw, x.source, x.layer]).sort(([a], [b]) => cmpStr(String(a), String(b)))).toEqual([
      ["Zzz Byline Team", "pending", "paper_byline"],
      ["Zzz Org Too", "pending", "paper_byline"],
      ["Zzz Shared Lab", "pending", "author_affiliation"],
    ]);
    expect(r.aliases).toEqual({ rule: 0, pending: 3 });
  });

  it("씨앗 key와 일치하는 바이라인은 rule로 접히고 끝의 재구축이 via paper_byline 링크를 만든다", async () => {
    const db = await createTestDb();
    const p = await seedPaper(db, { title: "Team report", date: "2024-01-01" });
    await seedPrintedRead(db, p, [printed(seedRaw, [], "team")]);
    const r = await applySeedAliases(db);
    const [alias] = await db.select().from(institutionAliases).where(eq(institutionAliases.raw, seedRaw));
    expect([alias.source, alias.layer]).toEqual(["rule", "paper_byline"]);
    expect(r.links).toBe(1);
    const links = await db.select().from(paperInstitutions);
    expect(links.map((l) => [l.paperId, l.via, l.authorCount])).toEqual([[p, "paper_byline", 0]]);
  });
});
