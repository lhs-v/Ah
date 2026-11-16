/**
 * PATCH /api/institutions/aliases/[raw] — 별칭 재지정(기관 스펙 §6 표 2행). body 두 형태:
 * { institutionId }(null = 기관 아님 — 2026-10-04 인박스) | { newInstitution: { name, parentSlug? } }. 한 트랜잭션에서
 * aliases UPDATE(source=manual·decided_at=now·attempts 0) + revisions(reassign·actor user·before/after)
 * + (새 기관이면) institutions INSERT(pickInstitutionSlug 충돌 -N · resolveHierarchy 깊이 가드)
 * + rebuildPaperInstitutions.
 * manual은 규칙 재적용·LLM이 덮지 않는다(§3.2) — 그래서 이 API의 산출물은 source 하나로 보호된다.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, institutionAliases, institutionAliasRevisions, institutions, paperAuthors, paperInstitutions, papers } from "@/db/schema";
import { reassignAlias, DEPTH_EXCEEDED_ERROR, MERGED_PARENT_ERROR, MERGED_TARGET_ERROR, SAME_NAME_ERROR_PREFIX } from "@/app/api/institutions/aliases/[raw]/logic";
import { revertAlias } from "@/app/api/institutions/aliases/[raw]/revert/logic";
import { ALIAS_NOT_FOUND, aliasForUpdateQuery } from "@/app/api/institutions/institution-api";

const NIL = "00000000-0000-0000-0000-000000000000";
const RAW = "Google DeepMind, London";

async function seedInst(db: TestDb, v: { slug: string; name?: string; parentId?: string | null; mergedIntoId?: string | null }) {
  const [i] = await db.insert(institutions).values({
    slug: v.slug, name: v.name ?? v.slug, parentId: v.parentId ?? null, mergedIntoId: v.mergedIntoId ?? null,
  }).returning();
  return i;
}
async function seedAlias(db: TestDb, raw: string, institutionId: string | null, source: "pending" | "rule" | "llm" | "manual" = "llm") {
  const [a] = await db.insert(institutionAliases).values({ raw, institutionId, source, layer: "author_affiliation" }).returning();
  return a;
}
/** raw를 소속으로 쓰는 논문 1편 — 재구축이 실제로 링크를 만드는지 보려면 원천 행이 있어야 한다. */
async function seedPaperWith(db: TestDb, affiliation: string) {
  const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
  const [a] = await db.insert(authors).values({ name: "A", slug: "a" }).returning();
  await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: 0, affiliation, affiliations: [affiliation] }); // 재구축은 배열을 읽는다(0055)
  return p;
}
const aliasRow = async (db: TestDb, raw: string) => (await db.select().from(institutionAliases).where(eq(institutionAliases.raw, raw)))[0];
const revRows = async (db: TestDb, raw: string) => db.select().from(institutionAliasRevisions).where(eq(institutionAliasRevisions.raw, raw));

describe("reassignAlias — 입력 검증(무쓰기)", () => {
  it("raw가 빈 문자열이면 400 · body가 두 형태 밖이면 400", async () => {
    const db = await createTestDb();
    expect((await reassignAlias(db, "", { institutionId: NIL })).ok).toBe(false);
    expect(await reassignAlias(db, RAW, {})).toEqual({
      ok: false, status: 400,
      error: "body는 { institutionId }(uuid 또는 null — 기관 아님) 또는 { newInstitution: { name, parentSlug? } } 하나여야 합니다",
    });
    // 둘 다 실으면 400 — 화이트리스트는 "정확히 하나"다
    expect((await reassignAlias(db, RAW, { institutionId: NIL, newInstitution: { name: "X" } })).ok).toBe(false);
    expect((await reassignAlias(db, RAW, { institutionId: null, newInstitution: { name: "X" } })).ok).toBe(false);
    expect((await reassignAlias(db, RAW, { institutionId: "not-uuid" })).ok).toBe(false);
    // "기관 아님"은 **명시적 null**뿐 — 빠뜨린 값(undefined)이 조용히 기관 아님이 되지 않는다
    expect((await reassignAlias(db, RAW, { institutionId: undefined })).ok).toBe(false);
    expect((await reassignAlias(db, RAW, { newInstitution: { name: "   " } })).ok).toBe(false);
  });

  it("없는 별칭은 404 · 없는 기관은 404 — 별칭을 먼저 본다", async () => {
    const db = await createTestDb();
    const i = await seedInst(db, { slug: "meta" });
    expect(await reassignAlias(db, RAW, { institutionId: i.id })).toEqual({ ok: false, status: 404, error: "not_found", message: ALIAS_NOT_FOUND });
    await seedAlias(db, RAW, null, "pending");
    expect(await reassignAlias(db, RAW, { institutionId: NIL })).toEqual({ ok: false, status: 404, error: "not_found", message: "해당 기관이 없습니다" });
  });

  it("흡수된 기관으로는 재지정 불가 409(D8) — 재구축이 흡수처로 접어버려 별칭만 죽은 행을 가리킨다", async () => {
    const db = await createTestDb();
    const alive = await seedInst(db, { slug: "alphabet" });
    const dead = await seedInst(db, { slug: "dm-old", mergedIntoId: alive.id });
    await seedAlias(db, RAW, null, "pending");
    expect(await reassignAlias(db, RAW, { institutionId: dead.id })).toEqual({ ok: false, status: 409, error: MERGED_TARGET_ERROR });
    expect((await aliasRow(db, RAW)).source).toBe("pending"); // 무쓰기
    expect(await revRows(db, RAW)).toEqual([]);
  });
});

describe("reassignAlias — 기존 기관으로", () => {
  it("source=manual·decided_at·attempts 0 · revisions(reassign·user·before/after) · 재구축까지 한 트랜잭션", async () => {
    const db = await createTestDb();
    const wrong = await seedInst(db, { slug: "meta", name: "Meta" });
    const right = await seedInst(db, { slug: "google-deepmind", name: "Google DeepMind" });
    await db.insert(institutionAliases).values({ raw: RAW, institutionId: wrong.id, source: "llm", layer: "author_affiliation", verifyAttempts: 2 });
    const paper = await seedPaperWith(db, RAW);

    const r = await reassignAlias(db, RAW, { institutionId: right.id });
    expect(r.ok).toBe(true);
    expect(r).toMatchObject({ raw: RAW, institutionId: right.id, slug: "google-deepmind", links: 1 });

    const alias = await aliasRow(db, RAW);
    expect(alias.institutionId).toBe(right.id);
    expect(alias.source).toBe("manual");
    expect(alias.verifyAttempts).toBe(0);
    expect(alias.decidedAt).toBeInstanceOf(Date);

    const [rev] = await revRows(db, RAW);
    expect(rev).toMatchObject({ action: "reassign", actor: "user", beforeId: wrong.id, afterId: right.id });

    const links = await db.select().from(paperInstitutions).where(eq(paperInstitutions.paperId, paper.id));
    expect(links).toEqual([{ paperId: paper.id, institutionId: right.id, via: "author_affiliation", authorCount: 1 }]);
  });

  it("같은 기관으로 다시 지정해도 통과 — llm 판정을 manual로 고정하는 정당한 행위(before==after 원장 행)", async () => {
    const db = await createTestDb();
    const i = await seedInst(db, { slug: "meta" });
    await seedAlias(db, RAW, i.id, "llm");
    expect((await reassignAlias(db, RAW, { institutionId: i.id })).ok).toBe(true);
    expect((await aliasRow(db, RAW)).source).toBe("manual");
    const [rev] = await revRows(db, RAW);
    expect([rev.beforeId, rev.afterId]).toEqual([i.id, i.id]);
  });
});

// 2026-10-04 인박스 alias 흐름 3번 행동 — 재지정 API의 가장 작은 확장(institutionId: null).
describe("reassignAlias — 기관 아님(institutionId: null)", () => {
  it("institution_id null · source=manual · attempts 0 · 원장 skip·user(before=이전 값) · 재구축으로 링크가 빠진다", async () => {
    const db = await createTestDb();
    const wrong = await seedInst(db, { slug: "meta", name: "Meta" });
    await db.insert(institutionAliases).values({ raw: RAW, institutionId: wrong.id, source: "llm", layer: "author_affiliation", verifyAttempts: 1 });
    const paper = await seedPaperWith(db, RAW);
    await reassignAlias(db, RAW, { institutionId: wrong.id }); // 링크를 한 번 세운다
    expect(await db.select().from(paperInstitutions).where(eq(paperInstitutions.paperId, paper.id))).toHaveLength(1);

    const r = await reassignAlias(db, RAW, { institutionId: null });
    expect(r).toMatchObject({ ok: true, raw: RAW, institutionId: null, slug: null, links: 0 });
    const alias = await aliasRow(db, RAW);
    expect([alias.institutionId, alias.source, alias.verifyAttempts]).toEqual([null, "manual", 0]);
    expect(alias.decidedAt).toBeInstanceOf(Date);
    const rows = await revRows(db, RAW);
    expect(rows.find((x) => x.action === "skip")).toMatchObject({ actor: "user", beforeId: wrong.id, afterId: null });
    expect(await db.select().from(paperInstitutions).where(eq(paperInstitutions.paperId, paper.id))).toEqual([]);

    // 되돌리기 = 기존 revert(최신 행 — skip도 되감는다): 이전 기관으로 복원·링크 재구축.
    expect(await revertAlias(db, RAW)).toMatchObject({ ok: true, restoredId: wrong.id, links: 1 });
    expect((await aliasRow(db, RAW)).institutionId).toBe(wrong.id);
  });

  it("자동 처리가 포기한 pending 표기도 — 기관 테이블은 건드리지 않는다", async () => {
    const db = await createTestDb();
    await db.insert(institutionAliases).values({ raw: RAW, institutionId: null, source: "pending", layer: "paper_org", verifyAttempts: 3 });
    expect((await reassignAlias(db, RAW, { institutionId: null })).ok).toBe(true);
    expect((await aliasRow(db, RAW)).source).toBe("manual");
    expect(await db.select().from(institutions)).toEqual([]);
  });
});

describe("reassignAlias — 새 기관 생성", () => {
  it("slug는 pickInstitutionSlug(name, taken)·충돌이면 -2 · parentSlug 연결 · 링크 재구축", async () => {
    const db = await createTestDb();
    await seedInst(db, { slug: "meta", name: "Meta Platforms" }); // slug 선점(이름은 다르다 — 같은 이름이면 아래 같은 이름 가드가 409)
    const parent = await seedInst(db, { slug: "alphabet", name: "Alphabet" });
    await seedAlias(db, RAW, null, "pending");
    await seedPaperWith(db, RAW);

    const r = await reassignAlias(db, RAW, { newInstitution: { name: "Meta", parentSlug: "alphabet" } });
    expect(r).toMatchObject({ ok: true, slug: "meta-2", links: 1 });
    const [created] = await db.select().from(institutions).where(eq(institutions.slug, "meta-2"));
    expect(created).toMatchObject({ name: "Meta", parentId: parent.id, profileCheckedAt: null, verifyAttempts: 0 });
    const [rev] = await revRows(db, RAW);
    expect(rev).toMatchObject({ action: "reassign", actor: "user", beforeId: null, afterId: created.id });
  });

  it("parentSlug가 없으면 404 · 상위의 상위가 있으면 409 깊이 초과(INSTITUTION_MAX_DEPTH=2) — 둘 다 무쓰기", async () => {
    const db = await createTestDb();
    const root = await seedInst(db, { slug: "alphabet" });
    const mid = await seedInst(db, { slug: "google", parentId: root.id });
    await seedAlias(db, RAW, null, "pending");

    expect(await reassignAlias(db, RAW, { newInstitution: { name: "X", parentSlug: "nope" } }))
      .toEqual({ ok: false, status: 404, error: "not_found", message: "상위 기관 slug를 찾을 수 없습니다: nope" });
    // resolveHierarchy(nodes, null, { parentId: google, … }) → chainDepth(google)=2, +1 > 2 → demoted 1건 → 409(D2·D12)
    expect(await reassignAlias(db, RAW, { newInstitution: { name: "X", parentSlug: "google" } }))
      .toEqual({ ok: false, status: 409, error: DEPTH_EXCEEDED_ERROR });
    expect(await db.select().from(institutions).where(eq(institutions.slug, "x"))).toEqual([]);
    expect(await revRows(db, RAW)).toEqual([]);
    expect(mid.parentId).toBe(root.id);
  });

  it("상위로 흡수된 기관을 고르면 409 — resolveHierarchy가 못 막는 자리(T4 리뷰 이월)를 API가 닫는다 · 무쓰기", async () => {
    const db = await createTestDb();
    const alive = await seedInst(db, { slug: "alphabet" });
    await seedInst(db, { slug: "dm-old", mergedIntoId: alive.id });
    await seedAlias(db, RAW, null, "pending");

    expect(await reassignAlias(db, RAW, { newInstitution: { name: "X", parentSlug: "dm-old" } }))
      .toEqual({ ok: false, status: 409, error: MERGED_PARENT_ERROR });
    expect(await db.select().from(institutions).where(eq(institutions.slug, "x"))).toEqual([]);
    expect(await revRows(db, RAW)).toEqual([]);
  });

  it("parentSlug 생략·null이면 최상위로 만든다", async () => {
    const db = await createTestDb();
    await seedAlias(db, RAW, null, "pending");
    const r = await reassignAlias(db, RAW, { newInstitution: { name: "Fresh Lab" } });
    expect(r).toMatchObject({ ok: true, slug: "fresh-lab" });
    const [created] = await db.select().from(institutions).where(eq(institutions.slug, "fresh-lab"));
    expect(created.parentId).toBeNull();
  });

  // 같은 이름 가드(기관 스펙 §6 — 2026-11-16): 승격 apply와 같은 비교 키(same-name.ts). 사람 입력은 바꿔 붙이지 않고 409로 되묻는다(이 API의 관례).
  it("새 기관 이름이 기존 기관과 비교 키가 같으면(대소문자·구두점·발음 기호·The·Inc.) 409 — 문구에 그 기관 이름·slug · 무쓰기", async () => {
    const db = await createTestDb();
    await seedInst(db, { slug: "university-of-california-los-angeles", name: "University of California, Los Angeles" });
    await seedInst(db, { slug: "universit-de-montr-al", name: "Université de Montréal" });
    await seedAlias(db, RAW, null, "pending");
    const r = await reassignAlias(db, RAW, { newInstitution: { name: "the university of california los angeles", parentSlug: "nope" } });
    expect(r).toEqual({
      ok: false, status: 409,
      error: `${SAME_NAME_ERROR_PREFIX}: University of California, Los Angeles (university-of-california-los-angeles) — 새로 만들지 말고 그 기관을 고르세요`,
    });
    const r2 = await reassignAlias(db, RAW, { newInstitution: { name: "Universite de Montreal" } });
    expect(r2.ok).toBe(false);
    if (!r2.ok) { expect(r2.status).toBe(409); expect(r2.error).toContain("(universit-de-montr-al)"); }
    expect(await db.select().from(institutions)).toHaveLength(2);
    expect(await aliasRow(db, RAW)).toMatchObject({ source: "pending", institutionId: null });
    expect(await revRows(db, RAW)).toEqual([]);
  });

  it("흡수된 같은 이름 행만 있으면 그 흡수처를 알린다 · 괄호 속이 다른 이름(다른 캠퍼스)은 같은 이름이 아니다 — 만든다", async () => {
    const db = await createTestDb();
    const gdm = await seedInst(db, { slug: "google-deepmind", name: "Google DeepMind" });
    await seedInst(db, { slug: "google-brain", name: "Google Brain", mergedIntoId: gdm.id });
    await seedInst(db, { slug: "hkust", name: "The Hong Kong University of Science and Technology" });
    await seedAlias(db, RAW, null, "pending");
    expect(await reassignAlias(db, RAW, { newInstitution: { name: "Google Brain" } })).toEqual({
      ok: false, status: 409,
      error: `${SAME_NAME_ERROR_PREFIX}: Google DeepMind (google-deepmind) — 같은 이름의 google-brain는 이 기관에 흡수됨 — 새로 만들지 말고 그 기관을 고르세요`,
    });
    const r = await reassignAlias(db, RAW, { newInstitution: { name: "The Hong Kong University of Science and Technology (Guangzhou)" } });
    expect(r).toMatchObject({ ok: true, slug: "the-hong-kong-university-of-science-and-technology-guangzhou" });
  });
});

/**
 * 경로 왕복(스펙 §6 마지막 문단 · D9) — **트립와이어**.
 *
 * D9의 위험은 route가 `decodeURIComponent(raw)`를 한 겹 더 거는 것이다: Next App Router가 동적 세그먼트를
 * 이미 한 번 디코드해 주므로, 두 번째 디코드는 `%`가 든 raw("50% Institute" → 인코드 "50%25 Institute" →
 * Next 디코드 "50% Institute")에서 URIError를 던져 500이 된다. `decodeURIComponent(encodeURIComponent(x)) === x`
 * 항등 단언은 표준 라이브러리를 재확인할 뿐 route 코드를 건드리지 않아 그 위험을 하나도 막지 못한다(리뷰 라운드 1).
 * 그래서 route 소스를 읽어 **코드 줄에 그 호출이 없음**을 직접 못 박는다 — 주석은 걷어낸다(세 route의 도크가
 * 바로 이 함수 이름을 D9 근거로 인용하기 때문이다).
 */
describe("별칭 route — raw 재디코드 부재(D9)", () => {
  const ROUTES = [
    "src/app/api/institutions/aliases/[raw]/route.ts",
    "src/app/api/institutions/aliases/[raw]/revert/route.ts",
    "src/app/api/institutions/aliases/repromote/route.ts",
  ];
  /** 블록 주석 → 줄 주석 순으로 걷어낸 소스(문자열 리터럴 속 `//`는 이 세 파일에 없다). */
  const codeOf = (file: string) =>
    fs.readFileSync(path.join(process.cwd(), file), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");

  it("세 route 어디에도 decodeURIComponent 호출이 없다 — 디코드는 프레임워크가 한 번만 한다", () => {
    for (const file of ROUTES) {
      expect(codeOf(file), file).not.toContain("decodeURIComponent(");
    }
  });

  it("인코드 한 겹(encodeURIComponent)은 %·/·공백을 인코드한다 — 세그먼트 안전", () => {
    expect(encodeURIComponent("MIT / CSAIL, 50%")).toBe("MIT%20%2F%20CSAIL%2C%2050%25");
    // 두 번 디코드는 던진다 — route가 한 겹 더 걸면 왜 500인지의 핀(위 트립와이어가 막는 그것)
    expect(() => decodeURIComponent(decodeURIComponent(encodeURIComponent("50% Institute")))).toThrow();
  });
});

/**
 * 잠금 조회의 핀(T7 최종 리뷰 이월) — 재지정·되돌리기가 트랜잭션 안에서 읽는 별칭 행은 `FOR UPDATE`여야 한다.
 * 잠금이 빠지면 러너 apply의 가드 UPDATE(source='pending' → 'llm')가 읽기와 우리 UPDATE 사이에 커밋되어
 * 원장 before_id가 옛 값을 주장한다. 경쟁은 단위 테스트가 재현할 수 없으니(한 PGlite 커넥션) **나가는 SQL**을
 * 못 박는다: 두 logic이 부르는 함수가 실제로 잠금 절을 싣는가.
 */
describe("별칭 잠금 조회 — FOR UPDATE(경쟁 창 차단)", () => {
  it("aliasForUpdateQuery의 SQL에 for update가 실린다", async () => {
    const db = await createTestDb();
    const { sql, params } = aliasForUpdateQuery(db, RAW).toSQL();
    expect(sql.toLowerCase()).toContain("for update");
    expect(sql.toLowerCase()).toContain("institution_aliases");
    expect(params).toContain(RAW);
  });

  it("PGlite에서 실제로 실행된다 — 잠금 절이 방언에서 거부되지 않는다", async () => {
    const db = await createTestDb();
    const i = await seedInst(db, { slug: "meta" });
    await seedAlias(db, RAW, i.id);
    const rows = await db.transaction(async (tx) => aliasForUpdateQuery(tx, RAW));
    expect(rows.map((r) => r.institutionId)).toEqual([i.id]);
  });

  it("두 logic은 잠금 버전만 부른다 — 비잠금 loadAlias가 남아 있지 않다", () => {
    for (const file of [
      "src/app/api/institutions/aliases/[raw]/logic.ts",
      "src/app/api/institutions/aliases/[raw]/revert/logic.ts",
    ]) {
      const code = fs.readFileSync(path.join(process.cwd(), file), "utf8");
      expect(code, file).toContain("loadAliasForUpdate(tx, raw)");
      expect(code, file).not.toMatch(/\bloadAlias\(/);
    }
  });
});
