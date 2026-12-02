/**
 * TDD tests: classify/enrich-targets.ts (Pass D 게이트)
 *
 * 이 게이트가 Pass D 설계의 성패다. 너무 넓으면 softmax(47편)·dropout(43편) 같은 고빈도 개념이 매
 * 회차 후보로 올라와 구독을 태우고, 너무 좁으면 새 논문이 들어와도 페이지가 낡은 채 남는다.
 * 계약(schema.ts entityRevisions 헤더):
 *   후보 = (현재 링크 − 마지막 LLM 검토의 reviewedPaperIds ≠ ∅) 또는 (그 검토의 passDVersion !== ENRICH_PROMPT_VERSION)
 */
import { describe, it, expect } from "vitest";
import { createTestDb, seedMinimalNote as seedNote, type TestDb } from "../helpers/db";
import {
  papers, methods, tasks, benchmarks, paperMethods, paperTasks, paperBenchmarks,
  entitySections, entityRevisions, paperNotes, authors, paperAuthors,
} from "@/db/schema";
import { ENRICH_PROMPT_VERSION } from "@/notes/prompts";
import {
  selectEnrichTargetsWithStats, rankEnrichTargets, pendingFirstRank,
  PENDING_LINK_THRESHOLD, type EnrichTarget,
} from "@/classify/enrich-targets";
import { ENRICH_SECTION_KEYS, type PeriodicKind } from "@/classify/entity-kind-tables";
import type { EntityKind, SectionKey, SectionRow } from "@/classify/entity-description";

/**
 * 논문 uuid를 **손으로 정한다**. `defaultRandom()`이면 "삽입 순서 ≠ 정렬 순서"를 보장할 수 없어,
 * baselinePaperIds의 정렬을 지워도 자연 순서와 우연히 일치하는 회차가 나온다(논문 2편이면 회당 ≈½ —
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

/**
 * 개념 하나 + 논문 n편 링크. 반환 paperIds는 삽입 순서 = **정렬 순서의 역순**(위 주석).
 *
 * 노트를 **기본으로 함께 심는다** — 게이트의 재료는 링크 ∧ 노트라, 노트 없는 논문은 아예 세지
 * 않는다(enrich-targets.ts의 `linkedEntities`). 즉 `{ notes: false }`는 "Pass A가 아직 안 돈 논문"을
 * 뜻하고, 그 상태를 일부러 만드는 곳은 아래 "재료의 실체는 링크가 아니라 노트다" 블록뿐이다.
 */
async function seedMethod(
  db: TestDb, slug: string, paperCount: number,
  opts: { notes?: boolean; description?: string } = {},
) {
  const [m] = await db.insert(methods).values({
    name: slug, slug, ...(opts.description !== undefined ? { description: opts.description } : {}),
  }).returning();
  const seq = ++seedSeq;
  const paperIds: string[] = [];
  for (let i = 0; i < paperCount; i++) {
    const id = fixedPaperId(seq, paperCount - 1 - i); // 삽입이 진행될수록 id는 작아진다
    await db.insert(papers).values({ id, title: `${slug}-p${i}` });
    if (opts.notes !== false) await seedNote(db, id);
    await db.insert(paperMethods).values({ paperId: id, methodId: m.id });
    paperIds.push(id);
  }
  return { id: m.id, slug, paperIds };
}

async function seedTask(db: TestDb, slug: string, paperCount: number, opts: { notes?: boolean } = {}) {
  const [t] = await db.insert(tasks).values({ name: slug, slug }).returning();
  const seq = ++seedSeq;
  const paperIds: string[] = [];
  for (let i = 0; i < paperCount; i++) {
    const id = fixedPaperId(seq, paperCount - 1 - i);
    await db.insert(papers).values({ id, title: `${slug}-p${i}` });
    if (opts.notes !== false) await seedNote(db, id);
    await db.insert(paperTasks).values({ paperId: id, taskId: t.id });
    paperIds.push(id);
  }
  return { id: t.id, slug, paperIds };
}

/**
 * 벤치마크 하나 + 논문 n편 링크(seedMethod 동형 — 새 벌이 아니라 세 번째 판이다).
 * paper_benchmarks.source는 기본값이 없어 명시한다(cwc = CWC 시드 경로 — Task 2의 생산 경로와 같다).
 */
async function seedBenchmark(
  db: TestDb, slug: string, paperCount: number,
  opts: { notes?: boolean; aliases?: string[] } = {},
) {
  const [b] = await db.insert(benchmarks).values({
    name: slug, slug, origin: "cwc", ...(opts.aliases !== undefined ? { aliases: opts.aliases } : {}),
  }).returning();
  const seq = ++seedSeq;
  const paperIds: string[] = [];
  for (let i = 0; i < paperCount; i++) {
    const id = fixedPaperId(seq, paperCount - 1 - i);
    await db.insert(papers).values({ id, title: `${slug}-p${i}` });
    if (opts.notes !== false) await seedNote(db, id);
    await db.insert(paperBenchmarks).values({ paperId: id, benchmarkId: b.id, source: "cwc" });
    paperIds.push(id);
  }
  return { id: b.id, slug, paperIds };
}

/**
 * 저자 하나 + 서재 논문 n편(노트 포함·position 0). 네 번째 kind 'author'는 Pass D **후보가 아니어야** 한다
 * (ENRICH_SCHEDULE.author = on_demand — 저자 사이클 §6·결정 5). 이 시드는 그 부정 단언 전용이다: 링크∧노트가
 * 있어 게이트 술어로는 완전히 후보 자격을 갖춘 저자를 심고, 그래도 0건임을 본다.
 */
async function seedAuthor(db: TestDb, slug: string, paperCount: number) {
  const [a] = await db.insert(authors).values({ name: slug, slug, s2AuthorId: `s2-${slug}` }).returning();
  const seq = ++seedSeq;
  const paperIds: string[] = [];
  for (let i = 0; i < paperCount; i++) {
    const id = fixedPaperId(seq, paperCount - 1 - i);
    await db.insert(papers).values({ id, title: `${slug}-p${i}` });
    await seedNote(db, id);
    await db.insert(paperAuthors).values({ paperId: id, authorId: a.id, position: 0 });
    paperIds.push(id);
  }
  return { id: a.id, slug, paperIds };
}

/** LLM 검토 이력 1건. 실제 회차는 절마다 행을 남기지만 게이트는 최신 1건만 보므로 여기선 한 절이면 족하다. */
async function llmReview(
  db: TestDb,
  kind: EntityKind,
  entityId: string,
  reviewedPaperIds: string[],
  opts: { version?: string | null; action?: "create" | "update" | "no_change" | "not_found"; at?: Date; key?: SectionKey } = {},
) {
  await db.insert(entityRevisions).values({
    entityKind: kind, entityId, sectionKey: opts.key ?? "definition",
    action: opts.action ?? "update", actor: "llm",
    reviewedPaperIds, passDVersion: opts.version === undefined ? ENRICH_PROMPT_VERSION : opts.version,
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

describe("selectEnrichTargetsWithStats — 집합 조건", () => {
  // 플랜의 케이스 1("링크가 검토 집합에 다 들어 있으면 후보 아님")과 케이스 5("버전도 같고 새 논문도
  // 없으면 후보 아님")를 한 테스트로 합쳤다. 둘은 **원리상 갈라질 수 없다**: 두 조건이 OR라서
  // "후보가 아니다"는 언제나 둘 다 거짓일 때뿐이고, 따라서 어느 쪽을 표제로 쓰든 시드가 같아진다
  // (08-05 품질 리뷰 M-6 — 나뉘어 있던 두 테스트가 실제로 등가였다).
  it("링크 전량이 마지막 LLM 검토에 들어 있고 버전도 같으면 후보가 아니다(두 조건 모두 불만족)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 2);
    await llmReview(db, "method", m.id, m.paperIds, { version: ENRICH_PROMPT_VERSION });

    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]);
  });

  it("검토 이후 새 논문이 붙으면 후보다 — newPaperIds는 그 새 논문만", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 2);
    const [p1, p2] = m.paperIds;
    await llmReview(db, "method", m.id, [p1]);

    const t = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(t.map((x) => x.slug)).toEqual(["m-1"]);
    expect(t[0].newPaperIds).toEqual([p2]);
    expect(t[0].baselinePaperIds).toEqual([p1, p2].sort());
    expect(t[0].kind).toBe("method");
    expect(t[0].id).toBe(m.id);
    expect(t[0].name).toBe("m-1");
  });

  it("이력이 아예 없으면 후보다(첫 보강) — 링크 전량이 새 논문", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 2);

    const t = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(t.map((x) => x.slug)).toEqual(["m-1"]);
    expect(t[0].newPaperIds).toEqual([...m.paperIds].sort());
    expect(t[0].baselinePaperIds).toEqual([...m.paperIds].sort());
  });

  it("no_change 이력도 기준선을 갱신한다 — 같은 논문으로 다시 묻지 않는다(글이 있는 정의 · 빈 정의의 옛 no_change는 아래 묶음)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 1);
    await seedSection(db, "method", m.id, "definition", false);
    await llmReview(db, "method", m.id, m.paperIds, { action: "no_change" });

    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]);
  });

  it("논문 0편인 개념은 후보가 아니다(고아)", async () => {
    const db = await createTestDb();
    await seedMethod(db, "m-orphan", 0);
    await seedTask(db, "t-orphan", 0);

    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]);
  });
});

// ── 게이트가 세는 논문 = 발췌가 볼 수 있는 논문(08-05 통합 리뷰) ─────────────────
// 게이트의 술어는 **링크 ∧ 노트**여야 한다. 링크만 보면 게이트가 세는 논문과 발췌
// (`collectEnrichExcerpts`가 paper_notes를 innerJoin한다)가 볼 수 있는 논문이 갈리고, 인입이 그 차이를
// 모른 채 링크 전량을 `reviewedPaperIds`에 적어 **LLM이 한 글자도 못 본 논문이 "검토됨"으로 굳는다.**
// 실제 경로: 인입 체인의 `cwc` 스텝이 Pass A보다 먼저 30편 전부에 링크를 달고, 그 회차 Pass A는
// `limitPerRun`(기본 10)편만 노트를 만든다 → 나머지 20편은 기준선 안에 갇혀 영영 페이지에 안 닿는다.
//
// ⚠ 이 블록을 지우거나 아래 시드에 노트를 채워 넣지 말 것. 다른 시드는 전부 노트를 갖게 되어
// 두 술어의 차이를 아무도 못 보므로, **노트 없는 링크를 일부러 심는 여기가 유일한 감시자**다.
// 2026-12-02 사용자 "1, 2번 개선해주고" — 검토했는데 정의가 빈 388개(모두 모델이 정의 칸에 직접 no_change)를 한 번 다시 묻는다. 그 no_change는
// 빈 칸에 no_change를 받던 옛 프롬프트의 것이다(빈 칸은 이제 본문 | not_found · 빈 칸을 비운 답은 기록하지 않는다 — run-enrich.ts). 그래서
// "정의 칸이 지금 비어 있고 그 칸의 마지막 LLM 검토가 no_change"는 옛 검토에서만 생기고, 다시 물으면 create · not_found로 바뀌어 저절로 빠진다(한 번).
// 범위는 정의뿐 — 역사·관련은 근거(출처·후보)가 없으면 비는 것이 설계라 빈 칸 1,626·962개를 다 다시 묻지 않는다(다음 검토 때 새 규칙을 탄다).
describe("selectEnrichTargetsWithStats — 빈 정의를 no_change로 넘긴 옛 검토는 한 번 다시", () => {
  const T1 = new Date("2026-11-20T00:00:00Z");
  const T2 = new Date("2026-12-02T03:00:00Z");

  it("정의가 비었고 정의 칸의 마지막 LLM 검토가 no_change면 후보다 — 새 논문 0 · 버전이 같아도(재료 전량을 다시 본다)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 2);
    await llmReview(db, "method", m.id, m.paperIds, { action: "no_change" });
    const t = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(t.map((x) => [x.slug, x.newPaperIds])).toEqual([["m-1", []]]);
    expect(t[0].baselinePaperIds).toEqual([...m.paperIds].sort());
  });

  it("다시 물은 뒤(not_found · create)·지금 정의가 있으면·정의가 빈 채 잠겼으면 후보가 아니다", async () => {
    const db = await createTestDb();
    const nf = await seedMethod(db, "a-not-found", 1);
    await llmReview(db, "method", nf.id, nf.paperIds, { action: "no_change", at: T1 });
    await llmReview(db, "method", nf.id, nf.paperIds, { action: "not_found", at: T2 });
    const made = await seedMethod(db, "b-created", 1);
    await llmReview(db, "method", made.id, made.paperIds, { action: "no_change", at: T1 });
    await seedSection(db, "method", made.id, "definition", false);
    await llmReview(db, "method", made.id, made.paperIds, { action: "create", at: T2 });
    const written = await seedMethod(db, "c-user-wrote", 1);
    await llmReview(db, "method", written.id, written.paperIds, { action: "no_change" });
    await seedSection(db, "method", written.id, "definition", false);
    const locked = await seedMethod(db, "d-locked-empty", 1);
    await llmReview(db, "method", locked.id, locked.paperIds, { action: "no_change" });
    await db.insert(entitySections).values({ entityKind: "method", entityId: locked.id, sectionKey: "definition", text: "", actor: "user", lockedAt: T1 });
    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]);
  });

  it("범위는 정의뿐 — 역사 칸의 빈 no_change만으로는 다시 묻지 않는다 · 분야·벤치마크도 같은 규칙", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-history", 1);
    await seedSection(db, "method", m.id, "definition", false);
    await llmReview(db, "method", m.id, m.paperIds, { action: "no_change", key: "history" });
    const t = await seedTask(db, "t-empty", 1);
    await llmReview(db, "task", t.id, t.paperIds, { action: "no_change" });
    const b = await seedBenchmark(db, "b-empty", 1);
    await llmReview(db, "benchmark", b.id, b.paperIds, { action: "no_change" });
    expect((await selectEnrichTargetsWithStats(db, 10)).targets.map((x) => `${x.kind}/${x.slug}`).sort()).toEqual(["benchmark/b-empty", "task/t-empty"]);
  });
});

describe("selectEnrichTargetsWithStats — 재료의 실체는 링크가 아니라 노트다", () => {
  it("링크된 논문 중 노트 있는 것만 baselinePaperIds·newPaperIds에 들어간다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 2, { notes: false }); // 링크 2편, 노트 0편
    const [pWithNote, pNoNote] = [...m.paperIds].sort(); // 코드포인트 오름차순
    await seedNote(db, pWithNote); // 그중 한 편만 Pass A를 마쳤다

    const [t] = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(t.baselinePaperIds).toEqual([pWithNote]);
    expect(t.newPaperIds).toEqual([pWithNote]);
    expect(t.baselinePaperIds).not.toContain(pNoNote);
  });

  it("분야(paper_tasks)도 같은 술어다 — 두 조인 중 한쪽만 고치면 절반이 샌다", async () => {
    const db = await createTestDb();
    const task = await seedTask(db, "t-1", 2, { notes: false });
    const [pWithNote] = [...task.paperIds].sort();
    await seedNote(db, pWithNote);

    const [t] = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(t.kind).toBe("task");
    expect(t.baselinePaperIds).toEqual([pWithNote]);
    expect(t.newPaperIds).toEqual([pWithNote]);
  });

  it("링크는 있는데 노트가 하나도 없으면 후보가 아니다 — LLM에 빈손으로 묻지 않는다", async () => {
    const db = await createTestDb();
    await seedMethod(db, "m-1", 2, { notes: false });
    await seedTask(db, "t-1", 2, { notes: false });

    // 발췌는 0건이 나올 자리다(collectEnrichExcerpts가 노트 없는 논문을 그냥 뺀다).
    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]);
  });

  it("노트 없는 링크는 기준선에 굳지 않는다 — 노트가 생긴 회차에 새 논문으로 잡힌다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 2, { notes: false });
    const [pA, pB] = [...m.paperIds].sort();
    await seedNote(db, pA); // 1회차에 Pass A가 처리한 편

    // 1회차: LLM이 실제로 본 것은 pA뿐이고, 인입이 그것만 기준선으로 남긴다.
    const [first] = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(first.baselinePaperIds).toEqual([pA]);
    await llmReview(db, "method", m.id, first.baselinePaperIds);
    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]);

    // 2회차: pB가 노트를 얻는다 → 게이트가 그때 새 논문으로 잡아야 한다.
    // (게이트가 링크만 보면 pB가 1회차 기준선에 이미 들어가 여기서 영원히 안 잡힌다.)
    await seedNote(db, pB);
    const [second] = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(second.newPaperIds).toEqual([pB]);
    expect(second.baselinePaperIds).toEqual([pA, pB]);
  });
});

describe("baselinePaperIds의 순서와 그 전제(링크 PK) — 뒤 두 건은 게이트가 아니라 전제를 검사한다", () => {
  it("baselinePaperIds는 코드포인트 오름차순으로 확정된다 — 이력에 그대로 저장돼 다음 회차 기준선이 된다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 3);
    // 시드 전제를 먼저 못박는다: 삽입 순서는 정렬 순서의 역순이다. 누가 시드를 오름차순으로 "고치면"
    // 아래 두 단언이 정렬을 검증하지 못하게 되는데, 그때 조용히 약해지지 않고 이 줄이 먼저 깨진다.
    expect(m.paperIds).toEqual([...m.paperIds].sort().reverse());

    const [t] = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(t.baselinePaperIds).toEqual([...m.paperIds].sort());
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

describe("selectEnrichTargetsWithStats — 버전 조건", () => {
  it("링크는 그대로여도 ENRICH_PROMPT_VERSION이 오르면 후보다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 1);
    // 링크 전량을 이미 본 검토 — 다만 구버전이 본 것이다.
    await llmReview(db, "method", m.id, m.paperIds, { version: "d0-old" });

    expect((await selectEnrichTargetsWithStats(db, 10)).targets.map((x) => x.slug)).toEqual(["m-1"]);
  });

  it("버전 조건으로 뽑힌 후보의 newPaperIds는 비어 있다(재검토지 신규 유입이 아니다)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 1);
    await llmReview(db, "method", m.id, m.paperIds, { version: "d0-old" });

    const [t] = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(t.newPaperIds).toEqual([]);
    expect(t.baselinePaperIds).toEqual(m.paperIds);
  });

  it("passDVersion이 null인 LLM 이력(옛 행)도 버전 불일치라 후보다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 1);
    await llmReview(db, "method", m.id, m.paperIds, { version: null });

    expect((await selectEnrichTargetsWithStats(db, 10)).targets.map((x) => x.slug)).toEqual(["m-1"]);
  });
});

describe("selectEnrichTargetsWithStats — 기준선은 actor='llm'만", () => {
  it("사용자 편집 이력만 있으면 후보다 — 사용자가 고쳤다고 LLM이 본 것은 아니다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 1);
    await userEdit(db, "method", m.id);

    const t = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(t.map((x) => x.slug)).toEqual(["m-1"]);
    expect(t[0].newPaperIds).toEqual(m.paperIds);
  });

  it("사용자 편집이 LLM 검토보다 최신이어도 기준선은 그 LLM 검토다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 1);
    await llmReview(db, "method", m.id, m.paperIds, { at: new Date("2026-08-01T00:00:00Z") });
    await userEdit(db, "method", m.id, new Date("2026-08-02T00:00:00Z"));

    // user 행이 기준선이 되면 reviewedPaperIds=[]라 링크 전량이 "새 논문"으로 보여 후보가 된다.
    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]);
  });
});

describe("selectEnrichTargetsWithStats — 전 절 잠금 제외", () => {
  it("전 절이 잠긴 개념은 후보가 아니다(무한 재선정 방지)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 1); // 이력 없음 = 새 논문 있음
    for (const k of ENRICH_SECTION_KEYS) await seedSection(db, "method", m.id, k, true);

    // 손댈 절이 없어 이력을 안 남기고 → 기준선이 안 갱신되고 → 매 회차 다시 뽑힌다.
    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]);
  });

  it("한 절만 잠기고 다른 절이 비어 있으면 후보다(빈 절은 만들 수 있다)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 1);
    await seedSection(db, "method", m.id, "definition", true);

    expect((await selectEnrichTargetsWithStats(db, 10)).targets.map((x) => x.slug)).toEqual(["m-1"]);
  });

  it("두 절이 다 있어도 한 쪽만 잠겼으면 후보다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 1);
    await seedSection(db, "method", m.id, "definition", true);
    await seedSection(db, "method", m.id, "usage", false);

    expect((await selectEnrichTargetsWithStats(db, 10)).targets.map((x) => x.slug)).toEqual(["m-1"]);
  });
});

describe("selectEnrichTargetsWithStats — method·task", () => {
  it("method와 task 둘 다 대상이고 섞이지 않는다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "m-1", 2);
    const t = await seedTask(db, "t-1", 1);

    const out = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(out.map((x) => [x.kind, x.slug])).toEqual([["method", "m-1"], ["task", "t-1"]]);
    expect(out[0].id).toBe(m.id);
    expect(out[0].baselinePaperIds).toEqual([...m.paperIds].sort());
    expect(out[1].id).toBe(t.id);
    expect(out[1].baselinePaperIds).toEqual(t.paperIds);
  });

  it("같은 uuid를 쓰는 method와 task의 이력·절이 섞이지 않는다", async () => {
    const db = await createTestDb();
    // entity_sections·entity_revisions는 다형이라 FK가 없다 — kind를 안 걸면 두 테이블이 섞인다.
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    await seedNote(db, p.id);
    const shared = crypto.randomUUID();
    const [m] = await db.insert(methods).values({ id: shared, name: "x", slug: "m-x" }).returning();
    const [t] = await db.insert(tasks).values({ id: shared, name: "x", slug: "t-x" }).returning();
    await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id });
    await db.insert(paperTasks).values({ paperId: p.id, taskId: t.id });
    // method만 검토됐다.
    await llmReview(db, "method", shared, [p.id]);

    const out = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(out.map((x) => [x.kind, x.slug])).toEqual([["task", "t-x"]]);
  });
});

// ── benchmark — 세 번째 갈래(벤치마크 엔티티 플랜 Task 3) ────────────────────────
// 게이트의 모든 규칙(링크∧노트 술어·기준선 차집합·전 절 잠김 제외·빈 페이지 우선)이 세 번째 kind에도
// **같은 문법**으로 걸려야 한다. benchmark만의 차이는 하나 — cwcDescription 원천이 아예 없다
// (benchmarks에 description 컬럼이 없다). 그래서 시드 직후 전부 빈 페이지고, 빈 페이지 우선이
// 이들을 앞세우는 것이 의도된 동작이다(플랜 Self-Review — 신생 개념과 동형).
describe("selectEnrichTargetsWithStats — benchmark(세 번째 갈래)", () => {
  it("benchmark도 후보가 된다 — 링크∧노트 술어·기준선 차집합 동형", async () => {
    const db = await createTestDb();
    const b = await seedBenchmark(db, "b-1", 2, { notes: false }); // 링크 2편, 노트 0편
    const [pWithNote, pNoNote] = [...b.paperIds].sort();
    await seedNote(db, pWithNote); // 한 편만 Pass A를 마쳤다

    // 술어 동형: 노트 있는 편만 재료다 — 노트 없는 링크가 세이면 기준선이 거짓말을 시작한다.
    const [t] = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(t.kind).toBe("benchmark");
    expect(t.id).toBe(b.id);
    expect(t.baselinePaperIds).toEqual([pWithNote]);
    expect(t.newPaperIds).toEqual([pWithNote]);
    expect(t.baselinePaperIds).not.toContain(pNoNote);

    // 기준선 차집합 동형: 검토된 논문으로는 다시 조르지 않는다.
    await llmReview(db, "benchmark", b.id, [pWithNote]);
    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]);

    // 노트 없는 링크는 기준선에 굳지 않는다 — 노트가 생긴 회차에 새 논문으로 잡힌다(개념 동형).
    await seedNote(db, pNoNote);
    const [second] = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(second.newPaperIds).toEqual([pNoNote]);
    expect(second.baselinePaperIds).toEqual([pWithNote, pNoNote].sort());
  });

  it("benchmark는 cwcDescription이 없어 시드 직후 전부 빈 페이지 — 빈 페이지 우선이 앞세운다", async () => {
    const db = await createTestDb();
    // 논문 수로는 진다(1 < 3). CWC 원문이 있는 기존 개념을 빈 페이지 우선으로 이겨야 한다.
    await seedMethod(db, "m-established", 3, { description: "CWC 원문 설명" });
    const b = await seedBenchmark(db, "b-newborn", 1);

    const out = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(out.map((x) => [x.kind, x.slug])).toEqual(
      [["benchmark", "b-newborn"], ["method", "m-established"]],
    );
    expect(out[0].id).toBe(b.id);
    expect(out[0].cwcDescription).toBeNull(); // 원천 층 부재의 표현 — 빈 문자열이 아니라 null이다
  });

  it("세 kind가 한 목록에 섞여 나오고 limit은 여전히 합산 예산이다", async () => {
    const db = await createTestDb();
    await seedMethod(db, "m-1", 3);
    await seedTask(db, "t-1", 2);
    const b = await seedBenchmark(db, "b-1", 1);

    // 전부 빈 페이지·전부 신선이라 순서는 새 논문 수 내림차순이다.
    const out = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(out.map((x) => [x.kind, x.slug])).toEqual(
      [["method", "m-1"], ["task", "t-1"], ["benchmark", "b-1"]],
    );
    expect(out[2].baselinePaperIds).toEqual(b.paperIds);

    // kind별 limit이면 3이 나온다 — 세 kind를 합친 뒤 자르는 회차 예산이다(두 kind 시절 계약 그대로).
    expect((await selectEnrichTargetsWithStats(db, 2)).targets).toHaveLength(2);
  });

  it("같은 uuid를 쓰는 세 kind의 이력이 섞이지 않는다 — benchmark만 검토돼도 나머지는 후보다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    await seedNote(db, p.id);
    const shared = crypto.randomUUID();
    await db.insert(methods).values({ id: shared, name: "x", slug: "m-x" });
    await db.insert(tasks).values({ id: shared, name: "x", slug: "t-x" });
    await db.insert(benchmarks).values({ id: shared, name: "x", slug: "b-x", origin: "cwc" });
    await db.insert(paperMethods).values({ paperId: p.id, methodId: shared });
    await db.insert(paperTasks).values({ paperId: p.id, taskId: shared });
    await db.insert(paperBenchmarks).values({ paperId: p.id, benchmarkId: shared, source: "cwc" });
    await llmReview(db, "benchmark", shared, [p.id]);

    const out = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(out.map((x) => [x.kind, x.slug])).toEqual([["method", "m-x"], ["task", "t-x"]]);
  });

  it("benchmark의 aliases 컬럼이 그대로 실리고, 전 절 잠김은 후보에서 빠진다(동형)", async () => {
    const db = await createTestDb();
    const b = await seedBenchmark(db, "aime-2024", 1, { aliases: ["aime24"] });

    const [t] = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(t.aliases).toEqual(["aime24"]); // 발췌(Task 5)의 바늘 — 분야와 달리 컬럼이 실재한다

    for (const k of ENRICH_SECTION_KEYS) await seedSection(db, "benchmark", b.id, k, true);
    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]);
  });
});

// ── author — 네 번째 kind는 Pass D 후보가 **아니다**(저자 사이클 §6 · ENRICH_SCHEDULE on_demand) ─────────
// 게이트가 ENTITY_KINDS를 전수 순회하므로 enum에 author를 넣는 순간 주간 Pass D에 자동 편입된다 — 결정 5
// (LLM 프로필 갱신은 버튼만)의 위반이 기본 상태다. `.filter(isPeriodicKind)` 한 줄이 그 편입을 막고, 여기가
// 그 줄의 유일한 런타임 감시자다(타입 쪽 감시자는 candidatesOfKind의 PeriodicKind 인자 — 필터를 지우면 tsc도
// 같이 빨갛다). 시드는 일부러 "게이트 술어로는 완전한 후보"(링크∧노트 3편·절 없음·이력 없음)로 만든다.
describe("selectEnrichTargetsWithStats — author kind는 Pass D 경로가 없다(ENRICH_SCHEDULE)", () => {
  it("링크∧노트 3편·절 없음·이력 없음인 저자가 0건이다", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, "ilya-sutskever", 3);
    expect(a.paperIds).toHaveLength(3); // 시드 전제 — 술어상 후보 자격이 있다
    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]);
  });

  it("주기 kind는 그대로 후보다 — 필터가 author만 걷어낸다(과잉 필터 부정)", async () => {
    const db = await createTestDb();
    await seedAuthor(db, "a-1", 3);
    const m = await seedMethod(db, "m-1", 1);
    const out = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(out.map((x) => [x.kind, x.slug])).toEqual([["method", "m-1"]]);
    expect(out[0].id).toBe(m.id);
  });

  it("author의 기준선 오염도 세지 않는다 — D 게이트 밖의 kind는 카운터 밖이다", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, "a-1", 3); // 노트는 now에 생긴다
    // 노트보다 앞선 시각의 author LLM 이력(현행 버전·링크 전량) — author가 주기 kind였다면 후보 0·오염 3인 시드
    await llmReview(db, "author", a.id, a.paperIds, { at: new Date("2020-01-01T00:00:00Z") });
    const stats = await selectEnrichTargetsWithStats(db, 10);
    expect(stats.targets).toEqual([]);
    expect(stats.baselinePolluted).toBe(0);
  });
});

describe("selectEnrichTargetsWithStats — 발췌·프롬프트가 쓸 필드(Task 5·6)", () => {
  it("cwcDescription·aliases·sections를 함께 실어 러너가 다시 조회하지 않게 한다", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({
      name: "Flash Attention", slug: "flash-attention",
      description: "CWC 원문 설명", aliases: ["flashattention", "flash-attn"],
    }).returning();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    await seedNote(db, p.id);
    await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id });
    await seedSection(db, "method", m.id, "definition", true); // 한 절만 잠김 = 여전히 후보

    const [t] = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(t.cwcDescription).toBe("CWC 원문 설명");
    expect(t.aliases).toEqual(["flashattention", "flash-attn"]);
    expect(t.sections.definition?.text).toBe("definition 본문");
    expect(t.sections.definition?.lockedAt).not.toBeNull();
    expect(t.sections.usage).toBeUndefined();
  });

  it("분야는 aliases 컬럼이 없어 항상 빈 배열이다(호출자가 kind 분기를 쓰지 않게)", async () => {
    const db = await createTestDb();
    const [task] = await db.insert(tasks).values({
      name: "language modeling", slug: "language-modeling", description: "CWC 분야 설명",
    }).returning();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    await seedNote(db, p.id);
    await db.insert(paperTasks).values({ paperId: p.id, taskId: task.id });

    const [t] = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(t.aliases).toEqual([]);
    expect(t.cwcDescription).toBe("CWC 분야 설명");
  });

  it("절이 하나도 없으면 sections는 빈 객체다(없는 절은 키 자체가 없다)", async () => {
    const db = await createTestDb();
    await seedMethod(db, "m-1", 1);

    const [t] = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(t.sections).toEqual({});
  });
});

describe("selectEnrichTargetsWithStats — limit은 두 kind 합산 예산", () => {
  it("limit을 넘지 않고, 새 논문이 많은 쪽부터 채운다", async () => {
    const db = await createTestDb();
    await seedMethod(db, "m-c", 1);
    await seedMethod(db, "m-a", 3);
    await seedMethod(db, "m-b", 2);

    const out = (await selectEnrichTargetsWithStats(db, 2)).targets;
    expect(out).toHaveLength(2);
    expect(out.map((x) => x.slug)).toEqual(["m-a", "m-b"]);
  });

  // limit은 "그 회차에 손대는 총수"이지 kind마다 주는 값이 아니다 — kind별로 자르면 회당
  // `claude -p` 호출 수가 예고 없이 두 배가 된다. method만 심은 위 테스트로는 그 계약이 안 닫힌다.
  it("method와 task를 합쳐서 자른다 — kind마다 limit을 따로 주지 않는다", async () => {
    const db = await createTestDb();
    await seedMethod(db, "m-1", 1);
    await seedMethod(db, "m-2", 1);
    await seedTask(db, "t-1", 1);
    await seedTask(db, "t-2", 1);

    const out = (await selectEnrichTargetsWithStats(db, 3)).targets;
    expect(out).toHaveLength(3); // kind별 limit이면 4가 나온다
    expect(out.map((x) => x.slug)).toEqual(["m-1", "m-2", "t-1"]);
  });
});

describe("rankEnrichTargets — 순수 순위 함수", () => {
  const mk = (kind: PeriodicKind, slug: string, newCount: number): EnrichTarget => ({
    kind, id: `id-${kind}-${slug}`, slug, name: slug,
    cwcDescription: null, aliases: [], sections: {},
    newPaperIds: Array.from({ length: newCount }, (_, i) => `p${i}`),
    baselinePaperIds: Array.from({ length: newCount }, (_, i) => `p${i}`),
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

// ── 버전 백로그 굶기지 않기(08-05 품질 리뷰 I-2) ─────────────────────────────
// 버전 조건으로만 뽑힌 후보는 정의상 newPaperIds가 비어 있다. 순수 "새 논문 수 내림차순"이면 그런
// 후보는 항상 최하위라, 신선 후보가 예산만큼만 있어도 백로그가 **회차당 0종** 진행한다. 그러면
// 게이트에 버전 조건을 넣은 이유 자체가 무력화된다 — 그래서 두 큐를 번갈아 뽑는다.
describe("rankEnrichTargets — 신선/재검토 두 큐를 번갈아 뽑는다", () => {
  const fresh = (slug: string, newCount: number): EnrichTarget => ({
    kind: "method", id: `id-${slug}`, slug, name: slug,
    cwcDescription: null, aliases: [], sections: {},
    newPaperIds: Array.from({ length: newCount }, (_, i) => `p${i}`),
    baselinePaperIds: Array.from({ length: newCount }, (_, i) => `p${i}`),
  });
  /** 버전 조건으로만 뽑힌 후보 — 링크는 있는데 전부 이미 검토됐다. */
  const stale = (slug: string): EnrichTarget => ({
    kind: "method", id: `id-${slug}`, slug, name: slug,
    cwcDescription: null, aliases: [], sections: {},
    newPaperIds: [], baselinePaperIds: ["p0"],
  });

  it("신선 후보가 예산을 다 채울 만큼 있어도 재검토 후보가 자리를 얻는다", () => {
    const out = rankEnrichTargets(
      [fresh("f1", 9), fresh("f2", 8), fresh("f3", 7), fresh("f4", 6), stale("s1"), stale("s2")],
      4,
    );
    // 순수 내림차순이면 [f1,f2,f3,f4] — 버전 백로그가 0종 진행한다.
    expect(out.map((x) => x.slug)).toEqual(["f1", "s1", "f2", "s2"]);
  });

  it("예산이 홀수면 신선이 하나 더 가져간다(사실이 밀린 페이지가 먼저)", () => {
    const out = rankEnrichTargets([fresh("f1", 3), fresh("f2", 2), stale("s1"), stale("s2")], 3);
    expect(out.map((x) => x.slug)).toEqual(["f1", "s1", "f2"]);
  });

  it("limit이 1이면 신선이 가져간다", () => {
    expect(rankEnrichTargets([fresh("f1", 1), stale("s1")], 1).map((x) => x.slug)).toEqual(["f1"]);
  });

  it("재검토 큐가 마르면 신선이 남은 자리를 전부 채운다", () => {
    const out = rankEnrichTargets([fresh("f1", 3), fresh("f2", 2), fresh("f3", 1), stale("s1")], 4);
    expect(out.map((x) => x.slug)).toEqual(["f1", "s1", "f2", "f3"]);
  });

  it("신선 큐가 마르면 재검토가 남은 자리를 전부 채운다 — 보통 회차의 모습", () => {
    const out = rankEnrichTargets([fresh("f1", 3), stale("s1"), stale("s2"), stale("s3")], 4);
    expect(out.map((x) => x.slug)).toEqual(["f1", "s1", "s2", "s3"]);
  });

  it("재검토 큐 안의 순서도 결정론이다(slug 오름차순)", () => {
    const out = rankEnrichTargets([stale("zeta"), stale("alpha"), stale("mid")], 10);
    expect(out.map((x) => x.slug)).toEqual(["alpha", "mid", "zeta"]);
  });

  it("후보가 예산보다 적으면 있는 만큼만 낸다", () => {
    expect(rankEnrichTargets([fresh("f1", 1), stale("s1")], 10).map((x) => x.slug)).toEqual(["f1", "s1"]);
  });
});

// ── 빈 페이지 우선(2026-08-05 사용자 결정) ─────────────────────────────────────
// 인박스에서 새 개념 제안을 승인하면 CWC 원문도 절도 없는 **완전 빈 페이지**가 태어나 곧장 후보가
// 된다. 그런 신생 개념은 논문이 1~2편뿐이라 "새 논문 수 내림차순"만으로는 250종 백로그(대부분 CWC
// 원문이라도 있다) 맨 뒤에 선다 — 보여줄 것이 하나도 없는 페이지가 보강이 가장 급한데 가장 늦게
// 온다. 승인은 앞으로도 계속 일어나 빈 페이지가 계속 태어나므로 일회성 백필이 아니라 **상시 규칙**이다.
//
// "빈 페이지"의 판정은 hasContent(공백만 = 없음)로, 이 페이지를 실제로 그리는 두 곳과 같은 잣대다 —
// 화면(entityDescription)과 프롬프트(buildEnrichPrompt의 "(아직 없음)"/"(없음 — CWC에 설명이 없다)"
// 분기). 아래 공백 경계 테스트들이 그 일치를 지킨다.
describe("rankEnrichTargets — 빈 페이지 우선", () => {
  const sec = (text: string, locked = false): SectionRow => ({
    text, actor: "llm",
    lockedAt: locked ? new Date("2026-08-01T00:00:00Z") : null,
    updatedAt: new Date("2026-08-01T00:00:00Z"),
  });
  const target = (
    slug: string, newCount: number,
    opts: { cwc?: string | null; sections?: EnrichTarget["sections"] } = {},
  ): EnrichTarget => ({
    kind: "method", id: `id-${slug}`, slug, name: slug,
    cwcDescription: opts.cwc ?? null, aliases: [], sections: opts.sections ?? {},
    newPaperIds: Array.from({ length: newCount }, (_, i) => `p${i}`),
    baselinePaperIds: Array.from({ length: newCount }, (_, i) => `p${i}`),
  });

  it("아무것도 없는 신생 개념(논문 1편)이 CWC 원문 있는 기존 개념(논문 47편)보다 앞에 온다", () => {
    const out = rankEnrichTargets(
      [target("softmax", 47, { cwc: "CWC 원문 설명" }), target("adam-mini", 1)],
      10,
    );
    expect(out.map((x) => x.slug)).toEqual(["adam-mini", "softmax"]);
  });

  it("절 본문이 있으면 빈 페이지가 아니다 — CWC 원문이 없어도", () => {
    const out = rankEnrichTargets(
      [target("has-section", 5, { sections: { definition: sec("정의 본문") } }), target("empty", 1)],
      10,
    );
    expect(out.map((x) => x.slug)).toEqual(["empty", "has-section"]);
  });

  it("절이 있어도 본문이 공백뿐이면 빈 페이지다 — 프롬프트가 그 절을 '아직 없음'으로 보여 준다", () => {
    const out = rankEnrichTargets(
      [
        target("full", 5, { cwc: "설명" }),
        target("blank-section", 1, { sections: { definition: sec("  \n\t") } }),
      ],
      10,
    );
    expect(out.map((x) => x.slug)).toEqual(["blank-section", "full"]);
  });

  it("CWC 원문이 공백뿐이면 없는 것과 같다 — 화면·프롬프트 둘 다 같은 판정", () => {
    const out = rankEnrichTargets(
      [target("full", 5, { cwc: "설명" }), target("blank-cwc", 1, { cwc: "   " })],
      10,
    );
    expect(out.map((x) => x.slug)).toEqual(["blank-cwc", "full"]);
  });

  // 잠금은 "쓸 수 있는가"의 문제지 "보여줄 게 있는가"가 아니다 — 잠긴 절의 본문도 화면에는 보인다.
  // (전 절 잠김은 candidatesOfKind의 allSectionsLocked가 이미 후보에서 빼므로, DB 경로로 여기 오는
  // 잠긴 절은 항상 일부 잠김이다 — 빈 채로 전 절이 잠긴 엔티티도 같은 필터에 걸려 못 온다.)
  it("잠긴 절이라도 본문이 있으면 빈 페이지가 아니다", () => {
    const out = rankEnrichTargets(
      [
        target("locked-full", 5, { sections: { definition: sec("사용자가 쓴 본문", true) } }),
        target("empty", 1),
      ],
      10,
    );
    expect(out.map((x) => x.slug)).toEqual(["empty", "locked-full"]);
  });

  it("빈 페이지끼리는 기존 키 그대로다 — 새 논문 수 내림차순, 동수면 slug", () => {
    const out = rankEnrichTargets([target("zeta", 1), target("alpha", 1), target("mid", 3)], 10);
    expect(out.map((x) => x.slug)).toEqual(["mid", "alpha", "zeta"]);
  });

  // 빈 페이지 키는 **큐 내부** 정렬이다 — stale 큐의 빈 페이지가 fresh 큐를 앞지르면 교대 구조
  // ("버전 백로그 굶기지 않기" 블록)가 도로 무너진다.
  it("stale 큐의 빈 페이지는 fresh 큐를 앞지르지 않는다 — 교대 구조 유지", () => {
    const staleEmpty = { ...target("s-empty", 0), baselinePaperIds: ["p0"] };
    const staleFull = { ...target("s-full", 0, { cwc: "설명" }), baselinePaperIds: ["p0"] };
    const out = rankEnrichTargets(
      [target("f-full", 5, { cwc: "설명" }), target("f-empty", 1), staleFull, staleEmpty],
      4,
    );
    // 각 큐 안에서는 빈 페이지 먼저, 큐 사이는 여전히 fresh부터 교대.
    expect(out.map((x) => x.slug)).toEqual(["f-empty", "s-empty", "f-full", "s-full"]);
  });
});

describe("selectEnrichTargetsWithStats — 빈 페이지 우선(DB 경로)", () => {
  it("승인 직후의 빈 신생 개념이 CWC 원문 있는 다논문 개념보다 앞에 온다", async () => {
    const db = await createTestDb();
    await seedMethod(db, "m-established", 3, { description: "CWC 원문 설명" });
    const newborn = await seedMethod(db, "m-newborn", 1); // description 없음·절 없음 = 완전 빈 페이지
    const out = (await selectEnrichTargetsWithStats(db, 2)).targets;
    expect(out.map((x) => x.slug)).toEqual(["m-newborn", "m-established"]);
    expect(out[0].id).toBe(newborn.id);
  });
});

// ── 기준선 오염 카운터(S-Task A2② · 위험 대장 ⚪ "기준선 오염 무신호 수용") ─────────────
// linkedEntities 도크가 서술하는 경로: 링크가 노트보다 먼저 붙은 논문이 기준선(reviewedPaperIds)에
// "검토됨"으로 굳으면, 나중에 노트가 생겨도 게이트의 차집합이 그 논문을 새 논문으로 보지 않아
// 그 페이지에 영영 반영되지 않는다 — 탈출구는 ENRICH_PROMPT_VERSION 상향(전량 재검토)뿐인데 로그·카운터에
// 신호가 없었다. 판정: 기준선(마지막 LLM 검토) 안에 있는 논문인데 paper_notes.createdAt이 그 검토
// 행의 createdAt보다 **늦은** 것 = 그 검토는 노트를 본 적이 없다(노트 재생성은 updatedAt만 갱신하고
// createdAt은 불변이라 — ingest-note.ts upsert set에 createdAt 없음 — 재생성이 오탐을 내지 않는다).
describe("selectEnrichTargetsWithStats — 기준선 오염 카운터", () => {
  /** 노트 생성 시각을 손으로 박는 시드 — 오염 판정의 축이 createdAt이라 기본값(now)으로는 못 만든다. */
  async function seedNoteAt(db: TestDb, paperId: string, at: Date) {
    await db.insert(paperNotes).values({
      paperId, sections: {}, signals: {}, contextSnapshot: {},
      model: "test-model", promptVersion: "test", sourceHash: `h-${paperId}`, createdAt: at,
    });
  }
  const T0 = new Date("2026-08-01T00:00:00Z"); // 노트 선행
  const T1 = new Date("2026-08-10T00:00:00Z"); // 기준선 기록(LLM 검토)
  const T2 = new Date("2026-08-20T00:00:00Z"); // 노트 후행(오염)

  it("기준선 안에 있는데 노트가 그 기록보다 늦게 생긴 논문을 센다 — 게이트는 침묵하는 자리다", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "m1", slug: "m1" }).returning();
    const P1 = "00010001-0000-4000-8000-000000000000"; // 정상: 노트가 검토보다 먼저
    const P2 = "00010002-0000-4000-8000-000000000000"; // 오염: 검토가 노트를 본 적 없다
    await db.insert(papers).values([{ id: P1, title: "p1" }, { id: P2, title: "p2" }]);
    await seedNoteAt(db, P1, T0);
    await seedNoteAt(db, P2, T2);
    await db.insert(paperMethods).values([{ paperId: P1, methodId: m.id }, { paperId: P2, methodId: m.id }]);
    await llmReview(db, "method", m.id, [P1, P2], { at: T1 }); // 현행 버전·링크 전량 "검토됨"

    const { targets, baselinePolluted } = await selectEnrichTargetsWithStats(db, 10);
    expect(targets).toEqual([]); // 게이트의 두 조건 모두 불만족 — 바로 이 침묵이 카운터가 필요한 이유다
    expect(baselinePolluted).toBe(1); // P2만
  });

  it("노트가 기준선 기록보다 앞서면 오염이 아니다(0)", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "m1", slug: "m1" }).returning();
    const P = "00020001-0000-4000-8000-000000000000";
    await db.insert(papers).values({ id: P, title: "p" });
    await seedNoteAt(db, P, T0);
    await db.insert(paperMethods).values({ paperId: P, methodId: m.id });
    await llmReview(db, "method", m.id, [P], { at: T1 });

    expect((await selectEnrichTargetsWithStats(db, 10)).baselinePolluted).toBe(0);
  });

  it("같은 논문이 여러 엔티티(kind 불문)의 기준선에 갇혀도 논문 수로는 1이다", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "m1", slug: "m1" }).returning();
    const [b] = await db.insert(benchmarks).values({ name: "b1", slug: "b1", origin: "cwc" }).returning();
    const P = "00030001-0000-4000-8000-000000000000";
    await db.insert(papers).values({ id: P, title: "p" });
    await seedNoteAt(db, P, T2); // 두 기준선(T1) 모두보다 늦다
    await db.insert(paperMethods).values({ paperId: P, methodId: m.id });
    await db.insert(paperBenchmarks).values({ paperId: P, benchmarkId: b.id, source: "cwc" });
    await llmReview(db, "method", m.id, [P], { at: T1 });
    await llmReview(db, "benchmark", b.id, [P], { at: T1 });

    expect((await selectEnrichTargetsWithStats(db, 10)).baselinePolluted).toBe(1);
  });

  // 리뷰 minor 4 — llmBaselines의 "기준선 = **최신** LLM 검토"(createdAt desc + 선착 맵)를 스위트에서
  // 유일하게 핀하는 자리다: 정렬이 asc로 뒤집히면 옛 검토가 기준선이 되어 아래 두 단언이 함께
  // 빨개진다(오염 1 + 후보 승격). 같은 시드가 오염의 치유 경로도 증명한다 — 노트 **이후**의 새 LLM
  // 검토(그 노트를 실제로 본 회차)가 서면 옛 검토의 오염은 신호에서 사라진다.
  it("기준선은 최신 LLM 검토다 — 노트 이후의 새 검토가 오염을 치유하고 게이트도 닫는다", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "m1", slug: "m1" }).returning();
    const P = "00050001-0000-4000-8000-000000000000";
    await db.insert(papers).values({ id: P, title: "p" });
    await seedNoteAt(db, P, T1); // 노트는 옛 검토(T0) 뒤·새 검토(T2) 앞
    await db.insert(paperMethods).values({ paperId: P, methodId: m.id });
    await llmReview(db, "method", m.id, [P], { at: T0, version: "d0-old" }); // 옛 검토 — 노트 이전·구버전
    await llmReview(db, "method", m.id, [P], { at: T2 }); // 새 검토 — 노트 이후·현행 버전

    const { targets, baselinePolluted } = await selectEnrichTargetsWithStats(db, 10);
    expect(baselinePolluted).toBe(0); // 최신 검토(T2)가 기준선 — 노트(T1)를 실제로 본 회차다
    expect(targets).toEqual([]); // 버전도 현행·새 논문도 없음 — 옛 검토가 이기면 구버전이라 후보가 된다
  });

  it("기준선이 없으면(이력 없음·사용자 편집뿐) 오염도 없다 — 그 논문들은 게이트가 새 논문으로 잡는다", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "m1", slug: "m1" }).returning();
    const P = "00040001-0000-4000-8000-000000000000";
    await db.insert(papers).values({ id: P, title: "p" });
    await seedNoteAt(db, P, T2);
    await db.insert(paperMethods).values({ paperId: P, methodId: m.id });
    await userEdit(db, "method", m.id, T1); // actor='user'는 기준선이 아니다(llmBaselines 계약)

    const { targets, baselinePolluted } = await selectEnrichTargetsWithStats(db, 10);
    expect(baselinePolluted).toBe(0);
    expect(targets.map((x) => x.slug)).toEqual(["m1"]); // 후보로 살아 있다 — 오염과 정확히 반대 상태
  });
});

describe("selectEnrichTargetsWithStats — 버전 백로그가 DB 경로에서도 자리를 얻는다", () => {
  it("신선 후보가 예산만큼 있어도 버전만 낡은 개념이 회차에 낀다", async () => {
    const db = await createTestDb();
    // 신선 2종(이력 없음 = 링크 전량이 새 논문)
    await seedMethod(db, "m-fresh-a", 3);
    await seedMethod(db, "m-fresh-b", 2);
    // 재검토 1종(링크 전량 검토 완료 · 버전만 구버전)
    const staleM = await seedMethod(db, "m-stale", 1);
    await llmReview(db, "method", staleM.id, staleM.paperIds, { version: "d0-old" });

    const out = (await selectEnrichTargetsWithStats(db, 2)).targets;
    expect(out.map((x) => x.slug)).toEqual(["m-fresh-a", "m-stale"]);
    expect(out[1].newPaperIds).toEqual([]); // 재검토 후보임을 확인
  });
});

// ── pending_first(개념 층 사이클 T8 · 스펙 §4 "enrich 트리거 보강") ────────────────
// 자동 승인(T2)이 켜지면 **절 0개 개념이 상시로 태어난다** — 인박스 승인이라는 사람 손을 거치지
// 않으므로 유입이 예전 같지 않다. 그 페이지들은 논문 1~2편이라 "새 논문 수 내림차순"에서 늘 뒤에
// 서고, 링크가 3편에 도달해 "이제 쓸 말이 생긴" 개념도 마찬가지다. 그래서 큐 **안의** 첫 키를
// 셋으로 나눈다: 0) 절 본문이 하나도 없다 1) 링크 3편 이상인데 마지막 검토는 3편 미만이었다
// 2) 나머지(기존 주기 — 새 논문·버전 조건이 데려온 후보).
//
// ⚠ 이 등급은 `ordered()` 안, 즉 **큐 내부**에만 들어간다. 세 등급을 큐 위에 얹으면 신선/재검토
// 교대(버전 백로그 굶기지 않기)가 무너진다 — 빈 페이지 우선이 같은 이유로 큐 안에 사는 것과 같다.
describe("rankEnrichTargets — pending_first", () => {
  const sec = (text: string): SectionRow => ({
    text, actor: "llm", lockedAt: null, updatedAt: new Date("2026-08-01T00:00:00Z"),
  });
  /** 절 본문이 있는 대상. linked = 현재 링크∧노트 편수, freshCount = 그중 마지막 검토 이후 붙은 편수. */
  const t = (
    slug: string, linked: number, freshCount: number,
    sections: EnrichTarget["sections"] = { definition: sec("본문") },
  ): EnrichTarget => ({
    kind: "method", id: `id-${slug}`, slug, name: slug, cwcDescription: "CWC", aliases: [], sections,
    newPaperIds: Array.from({ length: freshCount }, (_, i) => `n${i}`),
    baselinePaperIds: Array.from({ length: linked }, (_, i) => `p${i}`),
  });

  it("등급 표 — 절 0개 0 · 링크 3편 도달 후 첫 검토 전 1 · 나머지 2", () => {
    expect(pendingFirstRank(t("a", 5, 5, {}))).toBe(0); // 절이 아예 없다
    expect(pendingFirstRank(t("b", 5, 5, { definition: sec("   ") }))).toBe(0); // 공백뿐 = 없는 것(hasContent)
    expect(pendingFirstRank(t("c", PENDING_LINK_THRESHOLD, PENDING_LINK_THRESHOLD))).toBe(1); // 검토 0편 < 3
    expect(pendingFirstRank(t("d", 4, 2))).toBe(1); // 검토 2편 < 3, 지금 4편
    expect(pendingFirstRank(t("e", 2, 2))).toBe(2); // 아직 3편이 아니다
    expect(pendingFirstRank(t("f", 10, 1))).toBe(2); // 이미 9편을 보고 쓴 절이다
  });

  it("🔴 절 0개가 새 논문 수로 지고 있어도 앞에 온다", () => {
    const out = rankEnrichTargets([t("has-sections", 40, 40), t("no-sections", 1, 1, {})], 10);
    expect(out.map((x) => x.slug)).toEqual(["no-sections", "has-sections"]);
  });

  it("🔴 3편에 막 도달한 개념이 새 논문 수로 지고 있어도 기존 주기보다 앞에 온다", () => {
    const out = rankEnrichTargets([t("routine", 20, 9), t("just-hit-3", 3, 3)], 10);
    expect(out.map((x) => x.slug)).toEqual(["just-hit-3", "routine"]);
  });

  it("등급이 같으면 기존 키가 그대로 정한다(빈 페이지 → 새 논문 수 → slug)", () => {
    // 세 종 다 등급 1(링크 ≥3·검토 <3)이고 빈 페이지가 아니다 → 새 논문 수 동수(3) → slug 오름차순.
    const out = rankEnrichTargets([t("zeta", 3, 3), t("alpha", 3, 3), t("more", 4, 3)], 10);
    expect(out.map((x) => x.slug)).toEqual(["alpha", "more", "zeta"]);
  });

  it("등급은 큐 안에서만 갈린다 — 재검토 큐의 절 0개가 신선 큐를 앞지르지 않는다", () => {
    const stale = { ...t("stale-empty", 5, 0, {}) };
    const out = rankEnrichTargets([stale, t("fresh-routine", 20, 9)], 10);
    expect(out.map((x) => x.slug)).toEqual(["fresh-routine", "stale-empty"]);
  });
});
