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
    expect(list.map((r) => r.slug)).toEqual(["google-deepmind", "meta", "google"]); // 3편 · 1편 · 0편(이름 오름 동률)
    expect(list.map((r) => r.slug)).not.toContain("old-ai"); // merged_into는 목록에 없다
    const gdm = list[0];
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
  it("pending·3회 실패·기관 아님을 센다", async () => {
    const db = await createTestDb();
    await seedInstitutions(db);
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

describe("authorDetail.affiliationInstitutions — 소속 raw → 기관(기관 스펙 §8)", () => {
  it("접힌 raw만 · 흡수처 해소 · 기관 아님 판정은 링크 없음", async () => {
    const db = await createTestDb();
    await seedInstitutions(db);
    const a = (await authorDetail(db, "alice-a"))!;
    expect(a.affiliationInstitutions["Google Brain"]).toEqual({ slug: "google-deepmind", name: "Google DeepMind" });
    expect(a.affiliationInstitutions["Meta AI"]).toEqual({ slug: "meta", name: "Meta" });
    expect(a.affiliationInstitutions["Independent Researcher"]).toBeUndefined();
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
