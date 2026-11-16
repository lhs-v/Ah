/**
 * 기관 렌즈 쿼리(lens-queries.ts 말미 — 기관 스펙 §8). institutionList = /institutions 카드 재료,
 * institutionDetail = 상세 9블록 재료. 저자 수는 **paper_authors.affiliations(배열 항목 — 기관 후속 ⑤)가 이 기관으로 접힌 distinct 저자**가
 * 계약이다(현재 소속 층은 축이 달라 세지 않는다 — 저자 표가 "→ 현재 X"로 따로 말한다).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { loadInboxCounts } from "@/inbox/counts";
import { createTestDb, type TestDb } from "../helpers/db";
import { institutionList, institutionDetail, institutionAliasSummary, orphanAliases, authorDetail } from "@/classify/lens-queries";
import {
  papers, authors, paperAuthors, institutions, institutionAliases, institutionAliasRevisions,
  paperInstitutions, entitySections, jobRuns,
} from "@/db/schema";
import { RESIDUAL_ANCHOR, hueForPosition } from "@/anchors/palette";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";

// 시드: google(상위) ← google-deepmind(자식·서재 3편) · meta(서재 1편) · old-ai(google에 흡수 — 목록 제외)
async function seedInstitutions(db: TestDb) {
  const [google] = await db.insert(institutions).values({ slug: "google", name: "Google" }).returning();
  const [gdm] = await db.insert(institutions).values({ slug: "google-deepmind", name: "Google DeepMind", parentId: google.id }).returning();
  const [meta] = await db.insert(institutions).values({ slug: "meta", name: "Meta" }).returning();
  const [old] = await db.insert(institutions).values({ slug: "old-ai", name: "Old AI", mergedIntoId: google.id }).returning();

  const [p17] = await db.insert(papers).values({ title: "Attention Is All You Need", publicationDate: "2017-06-12" }).returning();
  const [p21] = await db.insert(papers).values({ title: "Chinchilla", publicationDate: "2021-03-01" }).returning();
  const [p23] = await db.insert(papers).values({ title: "Gemini", publicationDate: "2023-12-01" }).returning();
  const [pm] = await db.insert(papers).values({ title: "Llama", publicationDate: "2023-02-01" }).returning();

  const [alice] = await db.insert(authors).values({ name: "Alice A", slug: "alice-a", currentAffiliation: "Meta AI" }).returning();
  const [bob] = await db.insert(authors).values({ name: "Bob B", slug: "bob-b" }).returning();

  await db.insert(paperAuthors).values([
    { paperId: p17.id, authorId: alice.id, position: 0, affiliation: "Google Brain", affiliations: ["Google Brain"] },
    { paperId: p21.id, authorId: alice.id, position: 1, affiliation: "DeepMind", affiliations: ["DeepMind"] },
    { paperId: p23.id, authorId: bob.id, position: 0, affiliation: "Google DeepMind", affiliations: ["Google DeepMind"] },
    { paperId: pm.id, authorId: alice.id, position: 0, affiliation: "Meta AI", affiliations: ["Meta AI"] },
  ]);
  await db.insert(institutionAliases).values([
    { raw: "Google Brain", institutionId: gdm.id, source: "rule", layer: "author_affiliation", decidedAt: new Date("2026-09-17T00:00:00Z") },
    { raw: "DeepMind", institutionId: gdm.id, source: "rule", layer: "author_affiliation" },
    { raw: "Google DeepMind", institutionId: gdm.id, source: "llm", layer: "author_affiliation", verifyAttempts: 3 },
    { raw: "Meta AI", institutionId: meta.id, source: "manual", layer: "current_affiliation" },
    { raw: "Independent Researcher", institutionId: null, source: "llm", layer: "author_affiliation" },
    // D21: 세 칸(대기·실패·기관 아님)이 전부 살아 있는 핀 — pending 1행(미시도) + pending 1행(3회 실패).
    { raw: "Fresh Lab", institutionId: null, source: "pending", layer: "author_affiliation" },
    { raw: "Some Lab, Inc.", institutionId: null, source: "pending", layer: "paper_org", verifyAttempts: 3 },
  ]);
  await db.insert(paperInstitutions).values([
    { paperId: p17.id, institutionId: gdm.id, via: "author_affiliation", authorCount: 1 },
    { paperId: p21.id, institutionId: gdm.id, via: "author_affiliation", authorCount: 1 },
    { paperId: p23.id, institutionId: gdm.id, via: "author_affiliation", authorCount: 1 },
    { paperId: pm.id, institutionId: meta.id, via: "author_affiliation", authorCount: 1 },
  ]);
  return { google, gdm, meta, old, alice, bob, p17, p21, p23, pm };
}

describe("institutionList — 편수 내림 → 이름 오름, 흡수 기관 제외", () => {
  it("상위 이름·편수·저자 수·최근 연도·마커를 준다", async () => {
    const db = await createTestDb();
    const s = await seedInstitutions(db);
    const list = await institutionList(db);
    // 11-16 행위 변경(계열 한 규칙 §15.6): google은 산하(gdm)를 둔 기관이라 편수 = 계열 전체 3편 — 전엔 직접 0편이라 맨 끝이었다.
    // 3편 동률은 이름 오름(Google < Google DeepMind).
    expect(list.map((r) => r.slug)).toEqual(["google", "google-deepmind", "meta"]);
    expect(list.map((r) => r.slug)).not.toContain("old-ai"); // merged_into는 목록에 없다
    const google = list[0];
    expect([google.paperCount, google.directPaperCount, google.childCount, google.parentId]).toEqual([3, 0, 1, null]);
    expect(google.latestYear).toBe("2023"); // 연도·앵커 분포도 같은 계열 묶음
    expect(google.authorCount).toBe(0); // 저자 수는 그 기관 자신의 소속(직접) — 계열 묶음이 아니다
    const gdm = list[1];
    expect([gdm.paperCount, gdm.directPaperCount, gdm.childCount]).toEqual([3, 3, 0]);
    expect(gdm.paperCount).toBe(3);
    expect(gdm.authorCount).toBe(2); // alice(Google Brain·DeepMind) + bob(Google DeepMind) — 중복 제거
    expect(gdm.latestYear).toBe("2023");
    expect(gdm.parentSlug).toBe("google");
    expect(gdm.parentName).toBe("Google");
    expect(gdm.parentId).toBe(s.google.id);
    expect(gdm.profileCheckedAt).toBeNull();
  });
});

describe("겸직 저자(affiliations 둘 — 기관 후속 ⑤) — 재구축과 같은 배열 규칙", () => {
  it("둘째 소속 기관에서도 목록 저자 수·상세 논문별 소속 저자·저자 표에 든다(같은 기관 표기 둘은 1회)", async () => {
    const db = await createTestDb();
    await seedInstitutions(db);
    const [pd] = await db.insert(papers).values({ title: "Dual", publicationDate: "2024-01-01" }).returning();
    const [carol] = await db.insert(authors).values({ name: "Carol C", slug: "carol-c" }).returning();
    // 첫 소속 Meta AI · 둘째 Google DeepMind(+ 같은 기관 표기 DeepMind — 한 번만 센다)
    await db.insert(paperAuthors).values({
      paperId: pd.id, authorId: carol.id, position: 0, affiliation: "Meta AI", affiliations: ["Meta AI", "Google DeepMind", "DeepMind"],
    });
    await rebuildPaperInstitutions(db);
    const list = await institutionList(db);
    const bySlug = new Map(list.map((r) => [r.slug, r]));
    expect(bySlug.get("google-deepmind")!.authorCount).toBe(3); // alice·bob·carol
    expect(bySlug.get("meta")!.authorCount).toBe(2);            // alice·carol
    const d = (await institutionDetail(db, "google-deepmind"))!;
    expect(d.libraryPapers.find((p) => p.id === pd.id)!.authors).toEqual([{ slug: "carol-c", name: "Carol C", position: 0, isFirst: true }]);
    expect(d.authorRows.find((a) => a.slug === "carol-c")!.papers).toBe(1);
  });
});

describe("institutionAliasSummary — 승격 회차 진행 표시(스펙 §11 운영)", () => {
  // "자동 처리 대기"는 승격 선별과 같은 술어 — 지금 어디에도 없는 옛 표기는 묻지 않으므로 세지 않는다(§15.6, 11-16 행위 변경).
  it("pending·3회 실패·기관 아님을 센다 · 대기는 지금 쓰이는 표기만", async () => {
    const db = await createTestDb();
    await seedInstitutions(db);
    // Fresh Lab(대기)·Some Lab, Inc.(3회 실패)는 아직 어디에도 없다 — 승격도 사람도 묻지 않는다(§15.6).
    expect(await institutionAliasSummary(db)).toEqual({ pending: 0, failed: 0, notInstitution: 1 });
    await db.insert(authors).values({ name: "Fresh", slug: "fresh", currentAffiliation: "Fresh Lab" });
    await db.insert(papers).values({ title: "Org Paper", status: "ready", org: "Some Lab, Inc." });
    expect(await institutionAliasSummary(db)).toEqual({ pending: 1, failed: 1, notInstitution: 1 });
  });

  // 2026-10-04 인박스 alias 흐름 — 사람의 "기관 아님"(manual·null, 원장 최신 행 skip·user)도 센다. 되돌려 미귀속이 된
  // manual·null(최신 행 revert)과 원장 없는 manual·null은 세지 않는다.
  it("기관 아님 = llm·null + 사람 판정(최신 원장 skip·user) — 되돌린 미귀속은 빼고", async () => {
    const db = await createTestDb();
    await db.insert(institutionAliases).values([
      { raw: "Llm Skip", institutionId: null, source: "llm", layer: "author_affiliation" },
      { raw: "User Skip", institutionId: null, source: "manual", layer: "author_affiliation" },
      { raw: "Reverted", institutionId: null, source: "manual", layer: "author_affiliation" },
      { raw: "No Ledger", institutionId: null, source: "manual", layer: "author_affiliation" },
    ]);
    const t = (d: number) => new Date(`2026-10-0${d}T00:00:00Z`);
    await db.insert(institutionAliasRevisions).values([
      { raw: "User Skip", action: "promote", beforeId: null, afterId: null, actor: "llm", createdAt: t(1) },
      { raw: "User Skip", action: "skip", beforeId: null, afterId: null, actor: "user", createdAt: t(2) },
      { raw: "Reverted", action: "skip", beforeId: null, afterId: null, actor: "user", createdAt: t(1) },
      { raw: "Reverted", action: "revert", beforeId: null, afterId: null, actor: "user", createdAt: t(2) },
    ]);
    expect(await institutionAliasSummary(db)).toEqual({ pending: 0, failed: 0, notInstitution: 2 });
  });

  // 최종 리뷰 S5 — "3회 실패" = 인박스 alias 흐름의 대기 수(같은 술어 ALIAS_AWAITING_USER), 화면은 그 흐름으로 잇는다.
  it("3회 실패 = 인박스 alias 수(이미 기관에 붙은 pending은 대기가 아니라 세지 않는다) · /institutions가 그 흐름으로 링크", async () => {
    const db = await createTestDb();
    const [inst] = await db.insert(institutions).values({ slug: "meta", name: "Meta" }).returning();
    await db.insert(institutionAliases).values([
      { raw: "Given Up", institutionId: null, source: "pending", layer: "author_affiliation", verifyAttempts: 3 },
      { raw: "Stale Pending", institutionId: inst.id, source: "pending", layer: "author_affiliation", verifyAttempts: 3 },
      { raw: "Trying", institutionId: null, source: "pending", layer: "author_affiliation", verifyAttempts: 1 },
    ]);
    await db.insert(authors).values({ name: "Given", slug: "given", currentAffiliation: "Given Up" }); // 지금 쓰이는 표기여야 사람 차례
    const summary = await institutionAliasSummary(db);
    expect(summary.failed).toBe(1);
    expect(summary.failed).toBe((await loadInboxCounts(db)).alias);
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/institutions/page.tsx"), "utf8");
    expect(page).toContain('withFrom(inboxHref("alias"), "/institutions")');
  });
});

describe("institutionDetail — 상세 9블록 재료", () => {
  it("없는 slug는 null", async () => {
    const db = await createTestDb();
    expect(await institutionDetail(db, "nope")).toBeNull();
  });

  it("헤더·논문·저자 표·별칭 표·마커", async () => {
    const db = await createTestDb();
    const s = await seedInstitutions(db);
    // entity_sections의 provenance 컬럼은 actor다(schema.ts:811 — 'llm' | 'user'). D21.
    await db.insert(entitySections).values({ entityKind: "institution", entityId: s.gdm.id, sectionKey: "definition", text: "Google의 연구 조직.", actor: "llm" });
    const d = (await institutionDetail(db, "google-deepmind"))!;
    expect(d.name).toBe("Google DeepMind");
    expect(d.parent).toEqual({ slug: "google", name: "Google" });
    expect(d.mergedInto).toBeNull();
    expect(d.paperCount).toBe(3);
    expect(d.authorCount).toBe(2);
    expect(d.description.text).toBe("Google의 연구 조직.");
    // ⑥ 연도 오름 nulls last → 제목 오름 · 이 기관 소속 저자만 순번과 함께
    expect(d.libraryPapers.map((p) => p.year)).toEqual(["2017", "2021", "2023"]);
    expect(d.libraryPapers[0].authors).toEqual([{ slug: "alice-a", name: "Alice A", position: 0, isFirst: true }]);
    // ⑦ 저자 표 — 편수 내림 → 이름 오름 · 현재 소속이 다르면 표시
    expect(d.authorRows.map((a) => [a.slug, a.papers])).toEqual([["alice-a", 2], ["bob-b", 1]]);
    expect(d.authorRows[0].currentAffiliation).toBe("Meta AI");
    expect(d.authorRows[0].currentInstitutionSlug).toBe("meta");
    expect(d.authorRows[0].currentDiffers).toBe(true);
    expect(d.authorRows[1].currentDiffers).toBe(false); // current_affiliation null이면 "다름"이 아니다
    // ⑨ 별칭 표 — 이 기관으로 접힌 raw만, raw 오름
    expect(d.aliases.map((a) => a.raw)).toEqual(["DeepMind", "Google Brain", "Google DeepMind"]);
    expect(d.aliases[2].verifyAttempts).toBe(3);
    expect(d.aliases[0].latestRevision).toBeNull();
    expect(d.aliases[0].canRevert).toBe(false);
  });

  it("저자 표 동률은 코드유닛 순(감사 A68 — 행위 변경: 전엔 localeCompare라 소문자 이름이 대문자 이름 앞에 섰다)", async () => {
    const db = await createTestDb();
    const s = await seedInstitutions(db);
    const [pc] = await db.insert(papers).values({ title: "Case", publicationDate: "2024-01-01" }).returning();
    const [carl] = await db.insert(authors).values({ name: "carl lower", slug: "carl-lower" }).returning();
    await db.insert(paperAuthors).values({ paperId: pc.id, authorId: carl.id, position: 0, affiliation: "DeepMind", affiliations: ["DeepMind"] });
    await db.insert(paperInstitutions).values({ paperId: pc.id, institutionId: s.gdm.id, via: "author_affiliation", authorCount: 1 });
    const d = (await institutionDetail(db, "google-deepmind"))!;
    // bob-b·carl-lower는 1편 동률("B" < "c" — 여기까지는 로케일과 같은 순서)
    expect(d.authorRows.map((a) => a.slug)).toEqual(["alice-a", "bob-b", "carl-lower"]);
    const [zed] = await db.insert(authors).values({ name: "Zed Upper", slug: "zed-upper" }).returning();
    await db.insert(paperAuthors).values({ paperId: pc.id, authorId: zed.id, position: 1, affiliation: "DeepMind", affiliations: ["DeepMind"] });
    const d2 = (await institutionDetail(db, "google-deepmind"))!;
    // localeCompare였다면 carl lower → Zed Upper. 코드유닛은 "Z"(0x5A) < "c"(0x63)라 Zed Upper가 앞선다.
    expect(d2.authorRows.map((a) => a.slug)).toEqual(["alice-a", "bob-b", "zed-upper", "carl-lower"]);
  });

  it("형식 밖 발행일(\"n.d.\")은 연도 null(감사 A71 — 행위 변경: 전엔 slice(0,4)가 \"n.d.\"를 연도로 보였다)", async () => {
    const db = await createTestDb();
    const s = await seedInstitutions(db);
    const [pn] = await db.insert(papers).values({ title: "Undated", publicationDate: "n.d." }).returning();
    await db.insert(paperInstitutions).values({ paperId: pn.id, institutionId: s.gdm.id, via: "author_affiliation", authorCount: 1 });
    const d = (await institutionDetail(db, "google-deepmind"))!;
    expect(d.libraryPapers.find((p) => p.id === pn.id)!.year).toBeNull();
  });

  it("흡수된 기관은 흡수처를 가리킨다(페이지가 이동 안내를 세운다)", async () => {
    const db = await createTestDb();
    await seedInstitutions(db);
    const d = (await institutionDetail(db, "old-ai"))!;
    expect(d.mergedInto).toEqual({ slug: "google", name: "Google" });
  });

  it("별칭 원장 최신 행이 있으면 되돌리기 가능 · revert 행 뒤에는 불가", async () => {
    const db = await createTestDb();
    const s = await seedInstitutions(db);
    // D16: 최신 행 판정은 created_at desc 한 열쇠(id는 random uuid — 2차 열쇠가 못 된다). 시각을 갈라 둔다.
    await db.insert(institutionAliasRevisions).values([
      { raw: "DeepMind", action: "promote", beforeId: null, afterId: s.gdm.id, reason: "규칙", actor: "rule", createdAt: new Date("2026-09-16T00:00:00Z") },
      { raw: "DeepMind", action: "reassign", beforeId: s.google.id, afterId: s.gdm.id, reason: "사용자 재지정", actor: "user", createdAt: new Date("2026-09-17T00:00:00Z") },
      { raw: "Google Brain", action: "revert", beforeId: s.gdm.id, afterId: s.gdm.id, reason: "되돌림", actor: "user", createdAt: new Date("2026-09-17T00:00:00Z") },
    ]);
    const d = (await institutionDetail(db, "google-deepmind"))!;
    const dm = d.aliases.find((a) => a.raw === "DeepMind")!;
    expect(dm.latestRevision?.action).toBe("reassign");
    expect(dm.canRevert).toBe(true);
    // D8: revert의 revert 금지 — API 409와 **같은 술어**(action !== "revert")를 화면이 먼저 닫는다.
    expect(d.aliases.find((a) => a.raw === "Google Brain")!.canRevert).toBe(false);
  });

  it("유입·유출과 궤적 — T3 결정론 함수를 이 기관으로 거른다", async () => {
    const db = await createTestDb();
    const s = await seedInstitutions(db);
    // alice: 2017 gdm → 2023(pm, Meta AI) meta → 현재 Meta AI(꼬리) · 유출 1건
    // 앵커 묶음: 소속은 벡터+링크에서 읽기 시 계산 — p17만 LLM 앵커 축, 나머지는 문턱 미달(잔여).
    for (const [i, p] of [s.p17, s.p21, s.p23, s.pm].entries()) await seedPaperVector(db, p.id, axis(i, 4));
    const llm = await seedTaskAnchor(db, { slug: "language-modeling", name: "LLM", paperIds: [s.p17.id] });
    const d = (await institutionDetail(db, "google-deepmind"))!;
    expect(d.movesOut.map((m) => [m.authorSlug, m.otherSlug])).toEqual([["alice-a", "meta"]]);
    expect(d.movesIn).toEqual([]);
    expect(d.trajectory).toContainEqual({ year: "2017", area: llm.anchorId, count: 1 });
    expect(d.trajectory.some((t) => t.area === RESIDUAL_ANCHOR.key)).toBe(true); // 2021·2023은 잔여
    expect(d.areaMeta[llm.anchorId]).toEqual({ name: "LLM", hue: hueForPosition(0), position: 0 });
  });

  it("runnerActiveSinceRequest — 열린 verify.institution 행만 센다(단위 진행 중 — 판정 R38)", async () => {
    const db = await createTestDb();
    const s = await seedInstitutions(db);
    await db.update(institutions).set({ profileRefreshRequestedAt: new Date("2026-09-17T01:00:00Z") }).where(eq(institutions.id, s.gdm.id));
    // 닫힌 행 · 구 이름 notes 미완 행 · 다른 kind(verify.author) 미완 행은 진행 중이 아니다
    await db.insert(jobRuns).values([
      { job: "verify.institution", status: "ok", startedAt: new Date("2026-09-17T00:00:00Z"), finishedAt: new Date("2026-09-17T00:02:00Z") },
      { job: "notes", status: "ok", startedAt: new Date("2026-09-17T02:00:00Z") },
      { job: "verify.author", status: "ok", startedAt: new Date("2026-09-17T02:00:00Z") },
    ]);
    expect((await institutionDetail(db, "google-deepmind"))!.runnerActiveSinceRequest).toBe(false);
    // 열린 버킷 행 — 시작이 요청 전이어도(같은 시간 버킷의 앞선 단위) 지금 단위가 돌고 있다
    await db.insert(jobRuns).values({ job: "verify.institution", status: "ok", startedAt: new Date("2026-09-17T00:30:00Z") });
    expect((await institutionDetail(db, "google-deepmind"))!.runnerActiveSinceRequest).toBe(true);
  });
});

// 기관 스펙 §15.6(11-16) — 산하를 둔 기관의 페이지 재료: 계열 전체(두 자식에 걸린 논문 1편)·산하 기관 표·계열 단위 유입·유출.
describe("institutionDetail — 산하를 둔 기관(family.ts)", () => {
  /** seedInstitutions + google의 둘째 산하 google-research · 두 산하에 함께 걸린 논문(p21) · google 직접 1편 · 계열 안 이동 하나. */
  async function seedFamily(db: TestDb) {
    const s = await seedInstitutions(db);
    const [gr] = await db.insert(institutions).values({ slug: "google-research", name: "Google Research", parentId: s.google.id }).returning();
    const [pg] = await db.insert(papers).values({ title: "Direct Google", publicationDate: "2024-05-01" }).returning();
    await db.insert(institutionAliases).values([
      { raw: "Google Research", institutionId: gr.id, source: "rule", layer: "author_affiliation" },
      { raw: "Google", institutionId: s.google.id, source: "rule", layer: "author_affiliation" },
    ]);
    // bob: 2023 gdm(p23) → 2024 Google 직접(pg) — 같은 계열 안 이동
    await db.insert(paperAuthors).values({ paperId: pg.id, authorId: s.bob.id, position: 0, affiliation: "Google", affiliations: ["Google"] });
    const [carol] = await db.insert(authors).values({ name: "Carol C", slug: "carol-c" }).returning();
    await db.insert(paperAuthors).values({ paperId: s.p21.id, authorId: carol.id, position: 0, affiliation: "Google Research", affiliations: ["Google Research"] });
    await db.insert(paperInstitutions).values([
      { paperId: s.p21.id, institutionId: gr.id, via: "author_affiliation", authorCount: 1 }, // p21은 gdm·gr 둘 다
      { paperId: pg.id, institutionId: s.google.id, via: "author_affiliation", authorCount: 1 },
    ]);
    return { ...s, gr, pg, carol };
  }

  it("헤더 두 수(계열 전체 4 = 직접 1 + gdm 3 + gr 1 − 겹침 1) · 산하 표(직접 편수 내림) · 계열 전체 목록(한 논문 한 줄 · 구성원 소속 칩) · 직접 목록은 그대로", async () => {
    const db = await createTestDb();
    const s = await seedFamily(db);
    const d = (await institutionDetail(db, "google"))!;
    expect(d.paperCount).toBe(1); // 직접
    expect(d.family!.paperCount).toBe(4);
    expect(d.family!.children).toEqual([{ slug: "google-deepmind", name: "Google DeepMind", papers: 3 }, { slug: "google-research", name: "Google Research", papers: 1 }]);
    expect(d.family!.papers.map((p) => p.title)).toEqual(["Attention Is All You Need", "Chinchilla", "Gemini", "Direct Google"]);
    expect(d.family!.papers.find((p) => p.id === s.p21.id)!.authors.map((a) => a.slug)).toEqual(["carol-c", "alice-a"]); // gr·gdm 소속 둘 다(저자 순번 순)
    expect(d.libraryPapers.map((p) => p.id)).toEqual([s.pg.id]);
    expect(d.libraryPapers[0].authors.map((a) => a.slug)).toEqual(["bob-b"]);
    expect(d.authorRows.map((a) => a.slug)).toEqual(["bob-b"]); // 저자 표는 이 기관 자신의 소속
    expect(d.parent).toBeNull();
    // 잎(산하 기관)은 전과 같다 — 계열 재료가 없고 상위는 계열 맨 위
    const leaf = (await institutionDetail(db, "google-research"))!;
    expect(leaf.family).toBeNull();
    expect(leaf.parent).toEqual({ slug: "google", name: "Google" });
    expect(leaf.paperCount).toBe(1);
  });

  it("유입·유출은 계열 단위 — 계열 안 이동(bob: DeepMind → Google)은 Google의 유입이 아니다 · 산하에서 나간 사람은 계열의 유출 · 잎 페이지는 그대로", async () => {
    const db = await createTestDb();
    await seedFamily(db);
    const d = (await institutionDetail(db, "google"))!;
    expect(d.movesIn).toEqual([]); // 옛 규칙(toId === google)은 bob의 gdm → google을 유입으로 셌다
    expect(d.movesOut.map((m) => [m.authorSlug, m.otherSlug])).toEqual([["alice-a", "meta"]]); // alice: gdm → meta(2023)
    const gdm = (await institutionDetail(db, "google-deepmind"))!;
    expect(gdm.movesOut.map((m) => [m.authorSlug, m.otherSlug]).sort()).toEqual([["alice-a", "meta"], ["bob-b", "google"]]);
  });
});

describe("별칭 행의 unused — 지금 어디에도 없는 표기(occurrences.ts · §15.6)", () => {
  it("논문 소속·papers.org·현재 소속 어디에도 없으면 unused · S2 프로필에만 있어도 unused · 행은 그대로 남는다", async () => {
    const db = await createTestDb();
    const s = await seedInstitutions(db);
    await db.insert(institutionAliases).values({ raw: "Stanford University", institutionId: s.gdm.id, source: "llm", layer: "author_affiliation" });
    await db.update(authors).set({ s2Affiliations: ["Stanford University"] }).where(eq(authors.id, s.bob.id));
    const d = (await institutionDetail(db, "google-deepmind"))!;
    expect(d.aliases.map((a) => [a.raw, a.unused])).toEqual([
      ["DeepMind", false], ["Google Brain", false], ["Google DeepMind", false], ["Stanford University", true],
    ]);
    const orphans = await orphanAliases(db);
    expect(orphans.map((a) => [a.raw, a.unused])).toEqual([["Fresh Lab", true], ["Independent Researcher", true], ["Some Lab, Inc.", true]]);
  });
});

describe("authorDetail.affiliationInstitutions — 소속 raw → 기관(기관 스펙 §8)", () => {
  it("접힌 raw만 · 흡수처 해소 · 기관 아님 판정은 링크 없음", async () => {
    const db = await createTestDb();
    await seedInstitutions(db);
    const a = (await authorDetail(db, "alice-a"))!;
    expect(a.affiliationInstitutions["Google Brain"]).toEqual({ slug: "google-deepmind", name: "Google DeepMind" });
    expect(a.affiliationInstitutions["Meta AI"]).toEqual({ slug: "meta", name: "Meta" });
    expect(a.affiliationInstitutions["Independent Researcher"]).toBeUndefined();
  });

  // §15.6(11-16 행위 변경): S2 프로필 값은 링크 원천이 아니다 — 전엔 원장으로 접히면 S2 값에서도 기관 링크가 섰다.
  it("S2 프로필에만 있는 표기는 접혀 있어도 표에 없다 — 첫 쪽 소속·현재 소속에 같은 표기가 있으면 그 층의 링크로 선다", async () => {
    const db = await createTestDb();
    const s = await seedInstitutions(db);
    const [stanford] = await db.insert(institutions).values({ slug: "stanford", name: "Stanford University" }).returning();
    await db.insert(institutionAliases).values({ raw: "Stanford University", institutionId: stanford.id, source: "llm", layer: "author_affiliation" });
    await db.update(authors).set({ s2Affiliations: ["Stanford University", "Meta AI"] }).where(eq(authors.id, s.alice.id));
    const a = (await authorDetail(db, "alice-a"))!;
    expect(a.s2Affiliations).toEqual(["Stanford University", "Meta AI"]); // 값은 그대로 싣는다(헤더가 평문으로 보인다)
    expect(a.affiliationInstitutions["Stanford University"]).toBeUndefined();
    expect(a.affiliationInstitutions["Meta AI"]).toEqual({ slug: "meta", name: "Meta" }); // 현재 소속·첫 쪽 층에서
  });
});

describe("orphanAliases — 미귀속 표기(institution_id IS NULL · §8 보강)", () => {
  it("승격 대기·'기관 아님' 판정만 raw 오름으로, 귀속된 행은 빠진다", async () => {
    const db = await createTestDb();
    await seedInstitutions(db);
    const rows = await orphanAliases(db);
    // 시드의 미귀속 3행: Fresh Lab(pending) · Independent Researcher(llm 기관 아님) · Some Lab, Inc.(pending 3회 실패)
    expect(rows.map((r) => r.raw)).toEqual(["Fresh Lab", "Independent Researcher", "Some Lab, Inc."]);
    expect(rows.map((r) => r.source)).toEqual(["pending", "llm", "pending"]);
    expect(rows.find((r) => r.raw === "Some Lab, Inc.")!.attemptsExhausted).toBe(true);
    expect(rows.find((r) => r.raw === "Fresh Lab")!.attemptsExhausted).toBe(false);
    expect(rows.map((r) => r.raw)).not.toContain("Google Brain"); // 귀속된 행은 기관별 표의 몫
    expect(rows.map((r) => r.institutionId)).toEqual([null, null, null]); // 재시도 버튼 술어의 재료(§8 — 미귀속 전량)
  });

  it("원장 최신 행이 있으면 되돌리기 가능 — 기관별 표와 **같은 술어**", async () => {
    const db = await createTestDb();
    await seedInstitutions(db);
    await db.insert(institutionAliasRevisions).values([
      { raw: "Independent Researcher", action: "skip", beforeId: null, afterId: null, reason: "기관 아님", actor: "llm", createdAt: new Date("2026-09-17T00:00:00Z") },
    ]);
    const rows = await orphanAliases(db);
    const skipped = rows.find((r) => r.raw === "Independent Researcher")!;
    expect(skipped.latestRevision?.action).toBe("skip");
    expect(skipped.canRevert).toBe(true);
    expect(rows.find((r) => r.raw === "Fresh Lab")!.canRevert).toBe(false); // 원장 행 없음
  });
});
