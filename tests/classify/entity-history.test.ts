/**
 * TDD tests: classify/entity-history.ts (Pass D 프런트 Task 1 — 이력 읽기 계층)
 *
 * 이 계층이 화면 셋(절 인라인 출처·접이식 이력·잠긴 절 갱신 배너)과 `/status` 내부 피드의 단일
 * 원천이다. 계약 세 개가 서로 다른 필터를 쓴다는 것이 핵심이다:
 *   - 인라인 출처·이력: no_change **제외**(설계 §11 — "봤고 안 바꿈"이 "이 논문 때문에 갱신"으로
 *     오독되는 것을 막는다. 이력을 커밋처럼 읽는 설계에서 297행의 no_change는 잡음이다.)
 *   - 갱신 후보 기준선: 그 절의 최신 **actor='llm'** 행, no_change **포함**(검토는 검토다).
 * 셋을 한 필터로 뭉치면 어느 한쪽이 반드시 틀린다 — 그래서 테스트가 각각을 따로 못박는다.
 */
import { describe, it, expect } from "vitest";
import { createTestDb, seedMinimalNote as seedNote, type TestDb } from "../helpers/db";
import {
  papers, methods, tasks, benchmarks, paperMethods, paperTasks, paperBenchmarks,
  entitySections, entityRevisions, SECTION_KEYS,
} from "@/db/schema";
import { loadEntityHistory, recentEntityRevisions, latestLlmReview } from "@/classify/entity-history";
import type { EntityKind, SectionKey } from "@/classify/entity-description";

/**
 * 논문 uuid를 손으로 정한다(형제 enrich-targets.test.ts와 같은 이유) — 후보 배열의 순서 단언이
 * `defaultRandom()`의 우연에 흔들리지 않게. pid(1) < pid(2) < … 코드포인트 오름차순이다.
 */
function pid(n: number): string {
  return `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;
}

/**
 * 시각도 손으로 못박는다 — PGlite의 now()는 밀리초 해상도라 연달아 넣은 행이 같은 ms에 앉아
 * `ORDER BY createdAt DESC`의 동률 순서가 흔들린다(tests/ops/job-runs.test.ts:37의 실측).
 */
const at = (day: number) => new Date(`2026-08-${String(day).padStart(2, "0")}T00:00:00Z`);

async function seedPaper(db: TestDb, id: string, title: string, opts: { note?: boolean } = {}) {
  await db.insert(papers).values({ id, title });
  if (opts.note !== false) await seedNote(db, id);
}

async function seedMethod(db: TestDb, slug = "m-1") {
  const [m] = await db.insert(methods).values({ name: slug, slug }).returning();
  return m;
}

async function seedTask(db: TestDb, slug = "t-1") {
  const [t] = await db.insert(tasks).values({ name: slug, slug }).returning();
  return t;
}

/** paper_benchmarks만 source 기본값이 없어 명시한다(cwc = Task 2 시드 경로와 같은 값). */
async function link(db: TestDb, kind: EntityKind, entityId: string, paperId: string) {
  if (kind === "method") await db.insert(paperMethods).values({ paperId, methodId: entityId });
  else if (kind === "task") await db.insert(paperTasks).values({ paperId, taskId: entityId });
  else await db.insert(paperBenchmarks).values({ paperId, benchmarkId: entityId, source: "cwc" });
}

/** 이력 1행. 스키마 계약대로 user 행은 passDVersion null·reviewedPaperIds []가 기본이다. */
async function rev(
  db: TestDb, kind: EntityKind, entityId: string,
  opts: {
    key?: SectionKey;
    action?: "create" | "update" | "no_change" | "user_edit" | "revert";
    actor?: "llm" | "user";
    at: Date;
    reviewed?: string[];
    sourcePaperId?: string | null;
    reason?: string | null;
  },
) {
  const actor = opts.actor ?? "llm";
  await db.insert(entityRevisions).values({
    entityKind: kind, entityId, sectionKey: opts.key ?? "definition",
    action: opts.action ?? "update", actor,
    createdAt: opts.at,
    reviewedPaperIds: opts.reviewed ?? [],
    sourcePaperId: opts.sourcePaperId ?? null,
    passDVersion: actor === "llm" ? "d-test" : null,
    reason: opts.reason ?? null,
  });
}

async function seedSection(
  db: TestDb, kind: EntityKind, entityId: string, key: SectionKey, locked: boolean,
) {
  await db.insert(entitySections).values({
    entityKind: kind, entityId, sectionKey: key, text: `${key} 본문`, actor: "llm",
    lockedAt: locked ? at(1) : null,
  });
}

describe("loadEntityHistory — 절별 인라인 출처(provenance)", () => {
  it("인라인 출처는 마지막 실제 변경이다 — no_change는 건너뛴다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    await seedPaper(db, pid(1), "P제목");
    await link(db, "method", m.id, pid(1));
    await rev(db, "method", m.id, { action: "create", at: at(1), sourcePaperId: pid(1) });
    await rev(db, "method", m.id, { action: "no_change", at: at(3), reviewed: [pid(1)] });
    // usage에는 no_change뿐 → 실제 변경이 없으니 출처 자체가 없어야 한다.
    await rev(db, "method", m.id, { key: "usage", action: "no_change", at: at(3), reviewed: [pid(1)] });

    const v = await loadEntityHistory(db, "method", m.id);
    expect(v.provenance.definition).toMatchObject({
      action: "create", actor: "llm", sourcePaperId: pid(1), sourcePaperTitle: "P제목",
    });
    expect(v.provenance.definition?.at).toBeInstanceOf(Date);
    expect(v.provenance.usage).toBeUndefined();
  });

  it("user_edit도 실제 변경이다 — LLM create 뒤 user_edit이 오면 출처는 user_edit", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    await seedPaper(db, pid(1), "P제목");
    await link(db, "method", m.id, pid(1));
    await rev(db, "method", m.id, { action: "create", at: at(1), sourcePaperId: pid(1) });
    await rev(db, "method", m.id, { action: "user_edit", actor: "user", at: at(2) });

    const v = await loadEntityHistory(db, "method", m.id);
    expect(v.provenance.definition).toMatchObject({
      action: "user_edit", actor: "user", sourcePaperId: null, sourcePaperTitle: null,
    });
  });

  // entity_revisions는 다형(FK 없음)이라 kind 필터를 빼먹으면 조용히 섞인다 —
  // 로더 계약(entity-description.test.ts "kind가 다르면 섞이지 않는다")과 같은 감시자를 여기도 둔다.
  it("같은 uuid를 쓰는 method의 이력이 task 조회에 섞이지 않는다", async () => {
    const db = await createTestDb();
    const shared = crypto.randomUUID();
    await db.insert(methods).values({ id: shared, name: "x", slug: "m-x" });
    await db.insert(tasks).values({ id: shared, name: "x", slug: "t-x" });
    await rev(db, "method", shared, { action: "create", at: at(1) });

    const v = await loadEntityHistory(db, "task", shared);
    expect(v.provenance).toEqual({});
    expect(v.history).toEqual([]);
  });
});

describe("loadEntityHistory — 잠긴 절의 갱신 후보", () => {
  it("갱신 후보 = (현재 링크∧노트) − 그 절 마지막 LLM 검토의 reviewedPaperIds, 제목 포함", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    await seedPaper(db, pid(1), "P1");
    await seedPaper(db, pid(2), "P2");
    await link(db, "method", m.id, pid(1));
    await link(db, "method", m.id, pid(2));
    await seedSection(db, "method", m.id, "definition", true);
    await rev(db, "method", m.id, { action: "create", at: at(1), reviewed: [pid(1)] });

    const v = await loadEntityHistory(db, "method", m.id);
    expect(v.updateCandidates.definition).toEqual([{ paperId: pid(2), title: "P2" }]);
  });

  it("no_change 검토도 기준선이다(검토는 검토다) — 최신 no_change가 본 논문은 후보가 아니다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    await seedPaper(db, pid(1), "P1");
    await seedPaper(db, pid(2), "P2");
    await link(db, "method", m.id, pid(1));
    await link(db, "method", m.id, pid(2));
    await seedSection(db, "method", m.id, "definition", true);
    await rev(db, "method", m.id, { action: "create", at: at(1), reviewed: [pid(1)] });
    // 그 뒤 no_change 회차가 p2까지 봤다 — 출처·이력에는 안 나오지만 기준선은 갱신된다.
    await rev(db, "method", m.id, { action: "no_change", at: at(3), reviewed: [pid(1), pid(2)] });

    const v = await loadEntityHistory(db, "method", m.id);
    expect(v.updateCandidates.definition).toEqual([]);
  });

  it("잠기지 않은 절에는 갱신 후보 키 자체가 없다 — 열린 절은 게이트가 알아서 돈다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    await seedPaper(db, pid(1), "P1");
    await link(db, "method", m.id, pid(1));
    await seedSection(db, "method", m.id, "definition", false); // 절은 있으나 안 잠김
    // usage는 절 자체가 없다 — 둘 다 키가 없어야 한다.

    const v = await loadEntityHistory(db, "method", m.id);
    expect(v.updateCandidates).toEqual({});
  });

  it("잠긴 절인데 후보가 없으면 빈 배열 키가 있다 — 키 존재 = 잠김(소비처가 lockedAt을 재유도하지 않게)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    await seedPaper(db, pid(1), "P1");
    await link(db, "method", m.id, pid(1));
    await seedSection(db, "method", m.id, "definition", true);
    await rev(db, "method", m.id, { action: "create", at: at(1), reviewed: [pid(1)] });

    const v = await loadEntityHistory(db, "method", m.id);
    expect(v.updateCandidates.definition).toEqual([]);
  });

  it("그 절의 LLM 검토가 없으면(사용자가 만들어 잠근 절) 링크 전부가 후보다 — 기준선은 절별이다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    // 제목 순서를 id 순서의 **역**으로 심는다(형제 enrich-targets.test.ts:19-30과 같은 목적의 장치).
    // 정렬을 지우면 조인의 자연 순서가 나오는데, 그 자연 순서는 링크 삽입 순서가 아니라 id
    // 오름차순이었다(실측 — 링크 역순 삽입으로는 정렬 제거가 초록으로 남았다). 제목과 id를
    // 엇갈리게 두면 자연 순서가 어느 쪽이든 제목 오름차순 기대와 반드시 어긋난다.
    await seedPaper(db, pid(1), "P2");
    await seedPaper(db, pid(2), "P1");
    await link(db, "method", m.id, pid(1));
    await link(db, "method", m.id, pid(2));
    await seedSection(db, "method", m.id, "definition", true);
    // usage 쪽 LLM 검토가 있어도 definition의 기준선이 되면 안 된다(기준선은 절 단위 —
    // 게이트의 엔티티 단위 기준선과 다른 점이고, 여기가 그 차이를 못박는 자리다).
    await rev(db, "method", m.id, { key: "usage", action: "create", at: at(1), reviewed: [pid(1)] });

    const v = await loadEntityHistory(db, "method", m.id);
    expect(v.updateCandidates.definition).toEqual([
      { paperId: pid(2), title: "P1" },
      { paperId: pid(1), title: "P2" },
    ]);
  });

  it("user_edit 행은 기준선이 아니다 — reviewedPaperIds가 []라 섞이면 전부 새 논문으로 오판한다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    await seedPaper(db, pid(1), "P1");
    await seedPaper(db, pid(2), "P2");
    await seedPaper(db, pid(3), "P3");
    for (const p of [pid(1), pid(2), pid(3)]) await link(db, "method", m.id, p);
    await seedSection(db, "method", m.id, "definition", true);
    await rev(db, "method", m.id, { action: "create", at: at(1), reviewed: [pid(1), pid(2)] });
    // 사용자 편집이 더 최신이지만 "LLM이 봤다"는 뜻이 아니다 — 기준선은 위 LLM 행이어야 한다.
    await rev(db, "method", m.id, { action: "user_edit", actor: "user", at: at(2) });

    const v = await loadEntityHistory(db, "method", m.id);
    expect(v.updateCandidates.definition).toEqual([{ paperId: pid(3), title: "P3" }]);
  });

  // papers.title은 nullable인데 계약상 sourcePaperTitle: null의 뜻은 "촉발 논문 없음" 하나다 —
  // 제목 없는 논문까지 null로 내리면 두 사실이 화면에서 구분되지 않아 자리 문구로 갈라 둔다.
  it("제목이 null인 논문은 '(제목 없음)'으로 나온다 — null은 '촉발 논문 없음' 전용", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    await db.insert(papers).values({ id: pid(1), title: null });
    await seedNote(db, pid(1));
    await link(db, "method", m.id, pid(1));
    await seedSection(db, "method", m.id, "definition", true);
    await rev(db, "method", m.id, { action: "create", at: at(1), sourcePaperId: pid(1) });

    const v = await loadEntityHistory(db, "method", m.id);
    expect(v.updateCandidates.definition).toEqual([{ paperId: pid(1), title: "(제목 없음)" }]);
    // 폴백은 한 벌(paperTitles)이라 provenance·history 쪽도 같은 문구여야 한다.
    expect(v.provenance.definition?.sourcePaperTitle).toBe("(제목 없음)");
    expect(v.history[0].sourcePaperTitle).toBe("(제목 없음)");
  });

  // 게이트 술어 정합: 재료 = 링크 ∧ 노트(enrich-targets.ts linkedEntities). 여기만 링크로 세면
  // 화면 배너가 게이트와 다른 답을 낸다 — LLM이 볼 수 없는(발췌 0건) 논문을 "새 논문"으로 조른다.
  it("노트 없는 링크는 후보가 아니다 — 게이트가 세는 논문과 같은 술어", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    await seedPaper(db, pid(1), "P1");
    await seedPaper(db, pid(2), "P2", { note: false }); // 링크만 있고 Pass A가 아직 안 돈 논문
    await link(db, "method", m.id, pid(1));
    await link(db, "method", m.id, pid(2));
    await seedSection(db, "method", m.id, "definition", true);

    const v = await loadEntityHistory(db, "method", m.id);
    expect(v.updateCandidates.definition).toEqual([{ paperId: pid(1), title: "P1" }]);
  });

  it("task도 같은 계산이다 — paper_tasks 조인 쪽만 고치면 절반이 샌다", async () => {
    const db = await createTestDb();
    const t = await seedTask(db);
    // 제목·id 엇갈림 + 기대 2원소 — task 조인 쪽 정렬도 method 쪽과 따로 감시한다(위 테스트의 장치).
    await seedPaper(db, pid(1), "P3");
    await seedPaper(db, pid(2), "P2");
    await seedPaper(db, pid(3), "P1");
    for (const p of [pid(1), pid(2), pid(3)]) await link(db, "task", t.id, p);
    await seedSection(db, "task", t.id, "usage", true);
    await rev(db, "task", t.id, { key: "usage", action: "create", at: at(1), reviewed: [pid(3)] });

    const v = await loadEntityHistory(db, "task", t.id);
    expect(v.updateCandidates.usage).toEqual([
      { paperId: pid(2), title: "P2" },
      { paperId: pid(1), title: "P3" },
    ]);
  });
});

describe("loadEntityHistory — 절 스냅샷 주입(이중 로드 제거)", () => {
  // 페이지는 렌더용으로 절을 이미 읽는다 — 그 스냅샷을 넘기면 내부 재로드가 없어야 한다.
  // DB와 **다른** 잠금 상태를 넘겨 판정이 스냅샷을 따르는지 본다: 내부에서 다시 읽으면
  // DB의 "안 잠김"이 이겨 후보 키가 사라지고 이 테스트가 빨개진다.
  it("넘긴 스냅샷이 실제로 쓰인다 — 갱신 후보 판정이 DB가 아니라 스냅샷의 잠금을 따른다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    await seedPaper(db, pid(1), "P1");
    await link(db, "method", m.id, pid(1));
    await seedSection(db, "method", m.id, "definition", false); // DB에서는 안 잠김

    const v = await loadEntityHistory(db, "method", m.id, {
      definition: { text: "definition 본문", actor: "user", lockedAt: at(2), updatedAt: at(2) },
    });
    expect(v.updateCandidates.definition).toEqual([{ paperId: pid(1), title: "P1" }]);
  });
});

describe("loadEntityHistory — history(접이식 이력)", () => {
  it("최신순이고 no_change를 제외한다 — 커밋 로그처럼 실제 변경만, 논문 제목 포함", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    await seedPaper(db, pid(1), "P제목");
    await link(db, "method", m.id, pid(1));
    await rev(db, "method", m.id, { action: "create", at: at(1), sourcePaperId: pid(1), reason: "첫 생성" });
    await rev(db, "method", m.id, { key: "usage", action: "no_change", at: at(2), reviewed: [pid(1)] });
    await rev(db, "method", m.id, { key: "usage", action: "update", at: at(3), sourcePaperId: pid(1) });
    await rev(db, "method", m.id, { action: "user_edit", actor: "user", at: at(4) });

    const v = await loadEntityHistory(db, "method", m.id);
    expect(v.history.map((h) => [h.sectionKey, h.action])).toEqual([
      ["definition", "user_edit"],
      ["usage", "update"],
      ["definition", "create"],
    ]);
    expect(v.history[1].sourcePaperTitle).toBe("P제목");
    expect(v.history[2].reason).toBe("첫 생성");
    expect(v.history[0].sourcePaperTitle).toBeNull(); // user_edit은 촉발 논문이 없다
  });

  // 인입은 엔티티 단위 한 트랜잭션에서 절마다 insert하고 defaultNow()는 **트랜잭션 시각**이라,
  // 같은 회차의 definition·usage 행은 생산 DB에서도 createdAt이 정확히 같다(ingest-enrich.ts:76).
  // job-runs의 동률(PGlite 밀리초 해상도발 테스트 결함)과 출처가 다르다 — 여기는 트랜잭션 의미론이라
  // 생산에서도 매 회차 밟는 경로고, 2차 키 없이는 순서가 미정의다. 시드 방향은 실측으로 골랐다:
  // 이 쿼리(limit 없는 정렬)에서 PGlite는 2행 동률을 **삽입 역순**으로 내므로, 인입과 같은
  // definition→usage 순서로 심어야 2차 키 부재가 빨강으로 보인다(피드 쿼리는 limit의 top-N 정렬이라
  // 반대로 삽입 순서를 보존한다 — 같은 동률이 쿼리 형태마다 다르게 갈리는 것 자체가 "미정의"의 증거다).
  it("같은 회차(같은 createdAt)의 두 절 행은 definition→usage로 고정된다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    await rev(db, "method", m.id, { key: "definition", action: "create", at: at(1) });
    await rev(db, "method", m.id, { key: "usage", action: "create", at: at(1) });

    const v = await loadEntityHistory(db, "method", m.id);
    expect(v.history.map((h) => h.sectionKey)).toEqual(["definition", "usage"]);
  });

  // 🔴 절이 넷이 된 뒤(개념 층 T8)의 같은 계약. 2차 키가 사전순(asc(section_key))이면 여기서
  // definition·history·related·usage가 나와 **화면의 절 순서와 갈린다** — 접이식 이력을 위에서
  // 아래로 읽는 사람이 페이지의 절 배치와 대조할 수 없다. 기대 배열을 리터럴이 아니라 SECTION_KEYS로
  // 두는 이유는 같은 규율이다: 절 어휘가 또 늘면 이 기대도 저절로 따라온다.
  it("🔴 한 회차의 4절 이력은 절 어휘 순서다(definition·history·usage·related — 사전순이 아니다)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    // 사전순과 어휘 순서가 **갈리는 방향**으로 심는다(related를 usage보다 먼저).
    for (const k of ["related", "usage", "history", "definition"] as const)
      await rev(db, "method", m.id, { key: k, action: "create", at: at(1) });

    const v = await loadEntityHistory(db, "method", m.id);
    expect(v.history.map((h) => h.sectionKey)).toEqual([...SECTION_KEYS]);
    expect(v.history.map((h) => h.sectionKey)).toEqual(["definition", "history", "usage", "related"]);
  });
});

// ── benchmark — 세 번째 갈래(벤치마크 엔티티 플랜 Task 3) ────────────────────────
// 이 파일의 두 분기(잠긴 절 갱신 후보의 링크 조회 · 피드 nameOf)가 benchmark를 다뤄야 한다.
// Task 1은 피드 쪽을 빈 맵으로 임시 처리해 benchmark 행이 dangling 가드로 **조용히 버려졌다** —
// 여기가 그 임시 처리를 실제 이름 조회로 바꾸는 계약이다.
describe("benchmark — provenance·updateCandidates·피드 이름 조회 동형", () => {
  it("benchmark 절의 provenance·updateCandidates·피드 이름 조회가 동형이다", async () => {
    const db = await createTestDb();
    const [b] = await db.insert(benchmarks)
      .values({ name: "AIME 2024", slug: "aime-2024", origin: "cwc" }).returning();
    await seedPaper(db, pid(1), "P1");
    await seedPaper(db, pid(2), "P2");
    await seedPaper(db, pid(3), "P3", { note: false }); // 링크만 있고 노트 없음 — 술어 동형 감시
    for (const p of [pid(1), pid(2), pid(3)]) await link(db, "benchmark", b.id, p);
    await seedSection(db, "benchmark", b.id, "definition", true);
    await rev(db, "benchmark", b.id, {
      action: "create", at: at(1), reviewed: [pid(1)], sourcePaperId: pid(1), reason: "첫 생성",
    });

    const v = await loadEntityHistory(db, "benchmark", b.id);
    // provenance — 마지막 실제 변경(개념 동형).
    expect(v.provenance.definition).toMatchObject({
      action: "create", actor: "llm", sourcePaperId: pid(1), sourcePaperTitle: "P1",
    });
    // 갱신 후보 = (링크∧노트) − 기준선: 노트 없는 pid(3)은 서지 않고, 검토된 pid(1)도 빠진다.
    expect(v.updateCandidates.definition).toEqual([{ paperId: pid(2), title: "P2" }]);
    expect(v.history.map((h) => [h.sectionKey, h.action])).toEqual([["definition", "create"]]);

    // 피드 — benchmark 행이 이름·slug를 얻어 선다(빈 맵이면 dangling 가드가 이 행을 버린다).
    const feed = await recentEntityRevisions(db, 10);
    expect(feed.map((f) => [f.kind, f.slug, f.name, f.action])).toEqual(
      [["benchmark", "aime-2024", "AIME 2024", "create"]],
    );
  });

  it("같은 uuid를 쓰는 benchmark의 이력이 method 조회에 섞이지 않는다(다형 kind 격리)", async () => {
    const db = await createTestDb();
    const shared = crypto.randomUUID();
    await db.insert(methods).values({ id: shared, name: "x", slug: "m-x" });
    await db.insert(benchmarks).values({ id: shared, name: "x", slug: "b-x", origin: "cwc" });
    await rev(db, "benchmark", shared, { action: "create", at: at(1) });

    const v = await loadEntityHistory(db, "method", shared);
    expect(v.provenance).toEqual({});
    expect(v.history).toEqual([]);
  });
});

describe("recentEntityRevisions — 내부 변경 피드", () => {
  it("kind 무관 최신 N건에 엔티티 이름·slug·논문 제목을 싣고 no_change를 제외한다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "flash-attention");
    const t = await seedTask(db, "language-modeling");
    await seedPaper(db, pid(1), "P제목");
    await rev(db, "method", m.id, { action: "create", at: at(1) });
    await rev(db, "task", t.id, { action: "create", at: at(2), sourcePaperId: pid(1), reason: "새 논문" });
    // 최신 no_change — limit **앞에서** 제외돼야 한다. 뒤에서 제외하면 이 행이 자리 하나를
    // 먹어 피드가 N-1건이 된다(아래 limit 2 단언이 그 순서를 잡는다).
    await rev(db, "method", m.id, { action: "no_change", at: at(3), reviewed: [] });
    await rev(db, "method", m.id, { key: "usage", action: "update", at: at(4) });

    const feed = await recentEntityRevisions(db, 2);
    expect(feed.map((f) => [f.kind, f.slug, f.sectionKey, f.action])).toEqual([
      ["method", "flash-attention", "usage", "update"],
      ["task", "language-modeling", "definition", "create"],
    ]);
    expect(feed[0].name).toBe("flash-attention");
    expect(feed[1].name).toBe("language-modeling");
    expect(feed[1].sourcePaperTitle).toBe("P제목");
    expect(feed[1].reason).toBe("새 논문");
    expect(feed[0].sourcePaperTitle).toBeNull();
  });

  it("이력이 없으면 빈 피드다", async () => {
    const db = await createTestDb();
    expect(await recentEntityRevisions(db, 10)).toEqual([]);
  });

  // 위 history와 같은 동률(같은 회차 = 같은 createdAt)이 피드에서는 limit 경계를 가른다 —
  // 2차 키 없이는 같은 회차 쌍 중 어느 절이 잘릴지 임의다. 삽입은 기대의 역순(usage 먼저).
  it("같은 회차의 두 절 행은 피드에서도 definition→usage — limit 경계가 임의로 갈리지 않는다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    await rev(db, "method", m.id, { key: "usage", action: "create", at: at(1) });
    await rev(db, "method", m.id, { key: "definition", action: "create", at: at(1) });

    expect((await recentEntityRevisions(db, 2)).map((f) => f.sectionKey)).toEqual(["definition", "usage"]);
    // limit이 쌍을 자를 때도 결정론 — definition이 남는다.
    expect((await recentEntityRevisions(db, 1)).map((f) => f.sectionKey)).toEqual(["definition"]);
  });

  // entity_revisions는 다형이라 FK가 없다 — methods·tasks 어디에도 안 풀리는 행을 DB가 못 막는다.
  // 생산 경로에는 hard delete가 없어(병합도 status='merged') 정상적으로는 안 생기지만, 생기면
  // 가드 없는 피드는 entity.slug에서 크래시한다. 이름 없는 행은 세우지 않고 건너뛰는 것이 계약이다.
  it("엔티티가 안 풀리는 dangling 행은 크래시 없이 건너뛴다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    await rev(db, "method", m.id, { action: "create", at: at(1) });
    // methods에도 tasks에도 없는 uuid — FK가 없어 insert가 그냥 통과한다.
    await rev(db, "method", crypto.randomUUID(), { action: "create", at: at(2) });

    const feed = await recentEntityRevisions(db, 10);
    expect(feed.map((f) => [f.slug, f.action])).toEqual([["m-1", "create"]]);
  });
});

describe("latestLlmReview — 엔티티 단위 최신 LLM 검토 1행(no_change 포함 — 저자 페이지 갱신 상태기 done)", () => {
  it("행이 없거나 user 행뿐이면 null", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    expect(await latestLlmReview(db, "method", m.id)).toBeNull();
    await rev(db, "method", m.id, { action: "user_edit", actor: "user", at: at(5) });
    expect(await latestLlmReview(db, "method", m.id)).toBeNull();
  });

  it("no_change도 검토다 — 최신이 no_change면 그 행(action·reason·createdAt)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    await rev(db, "method", m.id, { action: "update", at: at(1), reason: "신규 2편" });
    await rev(db, "method", m.id, { action: "no_change", at: at(3), reason: null });
    // 더 늦은 user_edit은 LLM 검토가 아니다 — 기준선(updateCandidates)과 같은 actor='llm' 한정.
    await rev(db, "method", m.id, { action: "user_edit", actor: "user", at: at(4) });
    expect(await latestLlmReview(db, "method", m.id)).toEqual({ createdAt: at(3), action: "no_change", reason: null });
  });

  it("같은 회차 동률(createdAt 동일)은 실제 변경 행 우선 — definition no_change + usage update면 update", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db);
    await rev(db, "method", m.id, { key: "definition", action: "no_change", at: at(2) });
    await rev(db, "method", m.id, { key: "usage", action: "update", at: at(2), reason: "신규 3편·인용 +412 · 소속 변경" });
    expect(await latestLlmReview(db, "method", m.id)).toEqual({
      createdAt: at(2), action: "update", reason: "신규 3편·인용 +412 · 소속 변경",
    });
  });

  it("kind='author'로도 읽힌다(entity_revisions enum — T1) · 다른 엔티티의 행은 섞이지 않는다", async () => {
    const db = await createTestDb();
    const a = pid(7); // entity_revisions는 다형(FK 없음) — 저자 행 없이 uuid만으로 시드 가능
    await rev(db, "author", a, { action: "create", at: at(1), reason: "첫 프로필" });
    await rev(db, "author", pid(8), { action: "update", at: at(9) });
    expect(await latestLlmReview(db, "author", a)).toEqual({ createdAt: at(1), action: "create", reason: "첫 프로필" });
  });
});
