/**
 * TDD tests: classify/enrich-targets.ts (Pass D 게이트)
 *
 * 이 게이트가 Pass D 설계의 성패다. 너무 넓으면 softmax(47편)·dropout(43편) 같은 고빈도 개념이 매
 * 회차 후보로 올라와 구독을 태우고, 너무 좁으면 새 논문이 들어와도 페이지가 낡은 채 남는다.
 * 계약(schema.ts entityRevisions 헤더):
 *   후보 = (현재 링크 − 마지막 LLM 검토의 reviewedPaperIds ≠ ∅) 또는 (그 검토의 passDVersion !== PASS_D_VERSION)
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import {
  papers, methods, tasks, paperMethods, paperTasks, entitySections, entityRevisions,
} from "@/db/schema";
import { PASS_D_VERSION } from "@/notes/prompts";
import { selectEnrichTargets, rankEnrichTargets, type EnrichTarget } from "@/classify/enrich-targets";
import type { EntityKind, SectionKey } from "@/classify/entity-description";

/**
 * 논문 uuid를 **손으로 정한다**. `defaultRandom()`이면 "삽입 순서 ≠ 정렬 순서"를 보장할 수 없어,
 * allPaperIds의 정렬을 지워도 자연 순서와 우연히 일치하는 회차가 나온다(논문 2편이면 회당 ≈½ —
 * 리뷰어가 정렬을 빼고 5회 돌려 실패 수가 2·1·2·2·1로 흔들리는 것을 실측했다).
 *
 * 그래서 엔티티 안에서 **삽입 순서의 역순**이 코드포인트 정렬 순서가 되게 심는다. 정렬이 빠지면
 * 결과는 삽입 순서(내림차순)로 나와 오름차순 기대값과 반드시 어긋난다.
 * 상위 4자리에 엔티티 일련번호를 넣어 엔티티가 여럿인 테스트에서도 논문 id가 겹치지 않는다.
 */
let seedSeq = 0;
function fixedPaperId(entitySeq: number, key: number): string {
  return `${entitySeq.toString(16).padStart(4, "0")}${key.toString(16).padStart(4, "0")}-0000-4000-8000-000000000000`;
}

/** 개념 하나 + 논문 n편 링크. 반환 paperIds는 삽입 순서 = **정렬 순서의 역순**(위 주석). */
async function seedMethod(db: TestDb, slug: string, paperCount: number) {
  const [m] = await db.insert(methods).values({ name: slug, slug }).returning();
  const seq = ++seedSeq;
  const paperIds: string[] = [];
  for (let i = 0; i < paperCount; i++) {
    const id = fixedPaperId(seq, paperCount - 1 - i); // 삽입이 진행될수록 id는 작아진다
    await db.insert(papers).values({ id, title: `${slug}-p${i}` });
    await db.insert(paperMethods).values({ paperId: id, methodId: m.id });
    paperIds.push(id);
  }
  return { id: m.id, slug, paperIds };
}

async function seedTask(db: TestDb, slug: string, paperCount: number) {
  const [t] = await db.insert(tasks).values({ name: slug, slug }).returning();
  const seq = ++seedSeq;
  const paperIds: string[] = [];
  for (let i = 0; i < paperCount; i++) {
    const id = fixedPaperId(seq, paperCount - 1 - i);
    await db.insert(papers).values({ id, title: `${slug}-p${i}` });
    await db.insert(paperTasks).values({ paperId: id, taskId: t.id });
    paperIds.push(id);
  }
  return { id: t.id, slug, paperIds };
}

/** LLM 검토 이력 1건. 실제 회차는 절마다 행을 남기지만 게이트는 최신 1건만 보므로 여기선 한 절이면 족하다. */
async function llmReview(
  db: TestDb,
  kind: EntityKind,
  entityId: string,
  reviewedPaperIds: string[],
  opts: { version?: string | null; action?: "create" | "update" | "no_change"; at?: Date } = {},
) {
  await db.insert(entityRevisions).values({
    entityKind: kind, entityId, sectionKey: "definition",
    action: opts.action ?? "update", actor: "llm",
    reviewedPaperIds, passDVersion: opts.version === undefined ? PASS_D_VERSION : opts.version,
    ...(opts.at ? { createdAt: opts.at } : {}),
  });
}

/** 사용자 편집 이력. 스키마 계약대로 passDVersion은 null(Pass D 프롬프트가 만든 게 아니다). */
async function userEdit(db: TestDb, kind: EntityKind, entityId: string, at?: Date) {
  await db.insert(entityRevisions).values({
    entityKind: kind, entityId, sectionKey: "definition",
    action: "user_edit", actor: "user", passDVersion: null,
    ...(at ? { createdAt: at } : {}),
  });
}

async function seedSection(
  db: TestDb, kind: EntityKind, entityId: string, key: SectionKey, locked: boolean,
) {
  await db.insert(entitySections).values({
    entityKind: kind, entityId, sectionKey: key, text: `${key} 본문`, actor: "llm",
    lockedAt: locked ? new Date("2026-08-01T00:00:00Z") : null,
  });
}

describe("selectEnrichTargets — 집합 조건", () => {
  it("링크된 논문이 마지막 LLM 검토가 본 집합에 다 들어 있으면 후보가 아니다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 1);
    await llmReview(db, "method", m.id, m.paperIds);

    expect(await selectEnrichTargets(db, 10)).toEqual([]);
  });

  it("검토 이후 새 논문이 붙으면 후보다 — newPaperIds는 그 새 논문만", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 2);
    const [p1, p2] = m.paperIds;
    await llmReview(db, "method", m.id, [p1]);

    const t = await selectEnrichTargets(db, 10);
    expect(t.map((x) => x.slug)).toEqual(["m-1"]);
    expect(t[0].newPaperIds).toEqual([p2]);
    expect(t[0].allPaperIds).toEqual([p1, p2].sort());
    expect(t[0].kind).toBe("method");
    expect(t[0].id).toBe(m.id);
    expect(t[0].name).toBe("m-1");
  });

  it("이력이 아예 없으면 후보다(첫 보강) — 링크 전량이 새 논문", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 2);

    const t = await selectEnrichTargets(db, 10);
    expect(t.map((x) => x.slug)).toEqual(["m-1"]);
    expect(t[0].newPaperIds).toEqual([...m.paperIds].sort());
    expect(t[0].allPaperIds).toEqual([...m.paperIds].sort());
  });

  it("버전이 같고 새 논문도 없으면 후보가 아니다(두 조건 모두 불만족)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 2);
    await llmReview(db, "method", m.id, m.paperIds, { version: PASS_D_VERSION });

    expect(await selectEnrichTargets(db, 10)).toEqual([]);
  });

  it("no_change 이력도 기준선을 갱신한다 — 같은 논문으로 다시 묻지 않는다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 1);
    await llmReview(db, "method", m.id, m.paperIds, { action: "no_change" });

    expect(await selectEnrichTargets(db, 10)).toEqual([]);
  });

  it("논문 0편인 개념은 후보가 아니다(고아)", async () => {
    const db = await createTestDb();
    await seedMethod(db, "m-orphan", 0);
    await seedTask(db, "t-orphan", 0);

    expect(await selectEnrichTargets(db, 10)).toEqual([]);
  });
});

describe("selectEnrichTargets — 논문 id 집합의 모양", () => {
  it("allPaperIds는 코드포인트 오름차순으로 확정된다 — 이력에 그대로 저장돼 다음 회차 기준선이 된다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 3);
    // 시드 전제를 먼저 못박는다: 삽입 순서는 정렬 순서의 역순이다. 누가 시드를 오름차순으로 "고치면"
    // 아래 두 단언이 정렬을 검증하지 못하게 되는데, 그때 조용히 약해지지 않고 이 줄이 먼저 깨진다.
    expect(m.paperIds).toEqual([...m.paperIds].sort().reverse());

    const [t] = await selectEnrichTargets(db, 10);
    expect(t.allPaperIds).toEqual([...m.paperIds].sort());
    expect(t.newPaperIds).toEqual([...m.paperIds].sort());
  });

  // linkedEntities는 조인 결과의 paperId를 중복 제거 없이 모은다 — 그게 안전한 것은 링크 PK가
  // (paper_id, method_id)라 논문당 최대 1행이기 때문이다. 그 전제를 여기서 실제로 확인한다.
  // source가 PK에 들어가면 이 두 테스트가 먼저 깨지고, 그때 중복 제거를 넣어야 한다.
  it("같은 논문·같은 개념 링크는 source가 달라도 두 번 들어갈 수 없다(PK)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 1); // 위 시드는 source 기본값 'cwc'로 넣는다
    await expect(
      db.insert(paperMethods).values({ paperId: m.paperIds[0], methodId: m.id, source: "note" }),
    ).rejects.toThrow();
  });

  it("같은 논문·같은 분야 링크도 source가 달라도 두 번 들어갈 수 없다(PK)", async () => {
    const db = await createTestDb();
    const t = await seedTask(db, "t-1", 1);
    await expect(
      db.insert(paperTasks).values({ paperId: t.paperIds[0], taskId: t.id, source: "manual" }),
    ).rejects.toThrow();
  });
});

describe("selectEnrichTargets — 버전 조건", () => {
  it("링크는 그대로여도 PASS_D_VERSION이 오르면 후보다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 1);
    // 링크 전량을 이미 본 검토 — 다만 구버전이 본 것이다.
    await llmReview(db, "method", m.id, m.paperIds, { version: "d0-old" });

    expect((await selectEnrichTargets(db, 10)).map((x) => x.slug)).toEqual(["m-1"]);
  });

  it("버전 조건으로 뽑힌 후보의 newPaperIds는 비어 있다(재검토지 신규 유입이 아니다)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 1);
    await llmReview(db, "method", m.id, m.paperIds, { version: "d0-old" });

    const [t] = await selectEnrichTargets(db, 10);
    expect(t.newPaperIds).toEqual([]);
    expect(t.allPaperIds).toEqual(m.paperIds);
  });

  it("passDVersion이 null인 LLM 이력(옛 행)도 버전 불일치라 후보다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 1);
    await llmReview(db, "method", m.id, m.paperIds, { version: null });

    expect((await selectEnrichTargets(db, 10)).map((x) => x.slug)).toEqual(["m-1"]);
  });
});

describe("selectEnrichTargets — 기준선은 actor='llm'만", () => {
  it("사용자 편집 이력만 있으면 후보다 — 사용자가 고쳤다고 LLM이 본 것은 아니다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 1);
    await userEdit(db, "method", m.id);

    const t = await selectEnrichTargets(db, 10);
    expect(t.map((x) => x.slug)).toEqual(["m-1"]);
    expect(t[0].newPaperIds).toEqual(m.paperIds);
  });

  it("사용자 편집이 LLM 검토보다 최신이어도 기준선은 그 LLM 검토다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 1);
    await llmReview(db, "method", m.id, m.paperIds, { at: new Date("2026-08-01T00:00:00Z") });
    await userEdit(db, "method", m.id, new Date("2026-08-02T00:00:00Z"));

    // user 행이 기준선이 되면 reviewedPaperIds=[]라 링크 전량이 "새 논문"으로 보여 후보가 된다.
    expect(await selectEnrichTargets(db, 10)).toEqual([]);
  });
});

describe("selectEnrichTargets — 전 절 잠금 제외", () => {
  it("두 절이 모두 잠긴 개념은 후보가 아니다(무한 재선정 방지)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 1); // 이력 없음 = 새 논문 있음
    await seedSection(db, "method", m.id, "definition", true);
    await seedSection(db, "method", m.id, "usage", true);

    // 손댈 절이 없어 이력을 안 남기고 → 기준선이 안 갱신되고 → 매 회차 다시 뽑힌다.
    expect(await selectEnrichTargets(db, 10)).toEqual([]);
  });

  it("한 절만 잠기고 다른 절이 비어 있으면 후보다(빈 절은 만들 수 있다)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 1);
    await seedSection(db, "method", m.id, "definition", true);

    expect((await selectEnrichTargets(db, 10)).map((x) => x.slug)).toEqual(["m-1"]);
  });

  it("두 절이 다 있어도 한 쪽만 잠겼으면 후보다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 1);
    await seedSection(db, "method", m.id, "definition", true);
    await seedSection(db, "method", m.id, "usage", false);

    expect((await selectEnrichTargets(db, 10)).map((x) => x.slug)).toEqual(["m-1"]);
  });
});

describe("selectEnrichTargets — method·task", () => {
  it("method와 task 둘 다 대상이고 섞이지 않는다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 2);
    const t = await seedTask(db, "t-1", 1);

    const out = await selectEnrichTargets(db, 10);
    expect(out.map((x) => [x.kind, x.slug])).toEqual([["method", "m-1"], ["task", "t-1"]]);
    expect(out[0].id).toBe(m.id);
    expect(out[0].allPaperIds).toEqual([...m.paperIds].sort());
    expect(out[1].id).toBe(t.id);
    expect(out[1].allPaperIds).toEqual(t.paperIds);
  });

  it("같은 uuid를 쓰는 method와 task의 이력·절이 섞이지 않는다", async () => {
    const db = await createTestDb();
    // entity_sections·entity_revisions는 다형이라 FK가 없다 — kind를 안 걸면 두 테이블이 섞인다.
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    const shared = crypto.randomUUID();
    const [m] = await db.insert(methods).values({ id: shared, name: "x", slug: "m-x" }).returning();
    const [t] = await db.insert(tasks).values({ id: shared, name: "x", slug: "t-x" }).returning();
    await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id });
    await db.insert(paperTasks).values({ paperId: p.id, taskId: t.id });
    // method만 검토됐다.
    await llmReview(db, "method", shared, [p.id]);

    const out = await selectEnrichTargets(db, 10);
    expect(out.map((x) => [x.kind, x.slug])).toEqual([["task", "t-x"]]);
  });
});

describe("selectEnrichTargets — limit", () => {
  it("limit을 넘지 않고, 새 논문이 많은 쪽부터 채운다", async () => {
    const db = await createTestDb();
    await seedMethod(db, "m-c", 1);
    await seedMethod(db, "m-a", 3);
    await seedMethod(db, "m-b", 2);

    const out = await selectEnrichTargets(db, 2);
    expect(out).toHaveLength(2);
    expect(out.map((x) => x.slug)).toEqual(["m-a", "m-b"]);
  });
});

describe("rankEnrichTargets — 순수 순위 함수", () => {
  const mk = (kind: EntityKind, slug: string, newCount: number): EnrichTarget => ({
    kind, id: `id-${kind}-${slug}`, slug, name: slug,
    newPaperIds: Array.from({ length: newCount }, (_, i) => `p${i}`),
    allPaperIds: Array.from({ length: newCount }, (_, i) => `p${i}`),
  });

  it("새 논문 수 내림차순", () => {
    const out = rankEnrichTargets([mk("method", "a", 1), mk("method", "b", 5)], 10);
    expect(out.map((x) => x.slug)).toEqual(["b", "a"]);
  });

  it("동수면 slug 오름차순(결정론)", () => {
    const out = rankEnrichTargets([mk("method", "zeta", 2), mk("method", "alpha", 2)], 10);
    expect(out.map((x) => x.slug)).toEqual(["alpha", "zeta"]);
  });

  it("slug까지 같으면 kind 오름차순 — method·task가 같은 slug를 쓸 수 있다", () => {
    const out = rankEnrichTargets([mk("task", "transformer", 2), mk("method", "transformer", 2)], 10);
    expect(out.map((x) => x.kind)).toEqual(["method", "task"]);
  });

  it("limit으로 자른다", () => {
    const out = rankEnrichTargets([mk("method", "a", 1), mk("method", "b", 5), mk("method", "c", 3)], 2);
    expect(out.map((x) => x.slug)).toEqual(["b", "c"]);
  });

  it("입력 배열을 변형하지 않는다", () => {
    const input = [mk("method", "a", 1), mk("method", "b", 5)];
    rankEnrichTargets(input, 10);
    expect(input.map((x) => x.slug)).toEqual(["a", "b"]);
  });
});
