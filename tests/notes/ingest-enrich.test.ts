/**
 * TDD tests: notes/ingest-enrich.ts (Pass D 인입)
 *
 * 이 파일이 지키는 것은 **단일 출구 원칙**이다: 어떤 경로로 끝나든(제안·no_change·파싱 실패·빈 응답)
 * `entity_revisions`에 그 회차의 `reviewedPaperIds`와 `passDVersion`이 남아야 한다. 남지 않으면
 * 게이트(`selectEnrichTargetsWithStats`)의 기준선이 갱신되지 않아 그 개념이 **매 회차** 후보로 돌아온다 —
 * 무한 재검토·구독 소모. `ingestSuggestions`가 같은 이유로 "제안 0건 조기 return"을 없앴다(2ac637f).
 *
 * 그래서 수렴 계약은 인입 결과값이 아니라 **게이트를 실제로 다시 불러** 확인한다(아래 "수렴" 블록).
 * 인입이 무엇을 썼는지가 아니라, 쓴 것이 게이트를 실제로 멈추는지가 이 설계의 성패다.
 *
 * 예외는 잠긴 절 하나뿐이다 — 검토하지 않았으므로 이력이 없다. 그 경우의 수렴은 인입이 아니라
 * 게이트가 책임진다(전 절 잠김 = 후보에서 제외). 그 맞물림도 여기서 확인한다(마지막 블록).
 */
import { describe, it, expect } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb, seedMinimalNote, type TestDb } from "../helpers/db";
import {
  papers, methods, tasks, benchmarks, paperMethods, paperTasks, paperBenchmarks,
  entitySections, entityRevisions, SECTION_KEYS,
} from "@/db/schema";
import { ENRICH_SECTION_KEYS } from "@/classify/entity-kind-tables";
import { ENRICH_PROMPT_VERSION } from "@/notes/prompts";
import { selectEnrichTargetsWithStats, type EnrichTarget } from "@/classify/enrich-targets";
import { loadEntitySections, type EntityKind, type SectionKey } from "@/classify/entity-description";
import type { PeriodicKind } from "@/classify/entity-kind-tables";
import { ingestEnrich, type IngestEnrichResult } from "@/notes/ingest-enrich";

/**
 * 기대 집계. 0인 칸을 일일이 적지 않게 한다 — 칸이 늘 때(파싱 실패·본문 동일을 가르며 실제로 늘었다)
 * 모든 단언을 손대야 하면 그 압력이 "칸을 나누지 말자"로 작용한다. toEqual이므로 검사는 여전히 전 칸이다.
 */
function counts(over: Partial<IngestEnrichResult>): IngestEnrichResult {
  return { created: 0, updated: 0, noChange: 0, notFound: 0, unparsed: 0, identical: 0, skippedLocked: 0, benchmark: null, ...over };
}

/**
 * 개념 하나 + 논문 n편 링크(+ 논문마다 노트 1건). 이력이 없으므로 이 엔티티는 게이트의 후보가 된다(첫 보강).
 *
 * 노트를 함께 심는 것이 필수다 — 게이트의 재료는 링크 ∧ 노트라(`linkedEntities`) 노트 없는 논문은
 * 후보를 만들지도, `baselinePaperIds`에 들어가지도 않는다. 이 파일의 시드는 게이트를 **실제로 통과시켜**
 * `targetOf`가 대상을 얻는 것이 전제이므로, 노트가 빠지면 시드 자체가 성립하지 않는다.
 */
async function seedMethod(db: TestDb, slug: string, paperCount: number) {
  const [m] = await db.insert(methods).values({ name: slug, slug }).returning();
  const paperIds: string[] = [];
  for (let i = 0; i < paperCount; i++) {
    const [p] = await db.insert(papers).values({ title: `${slug}-p${i}` }).returning();
    await seedMinimalNote(db, p.id);
    await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id });
    paperIds.push(p.id);
  }
  return { id: m.id, slug, paperIds: paperIds.sort() };
}

/** 벤치마크 하나 + 논문 n편 — seedMethod와 동형(링크 테이블만 paper_benchmarks). `over`로 links·hfId를
 *  미리 채워 "비어 있을 때만" 가드를 상대할 수 있다. */
async function seedBenchmark(
  db: TestDb, slug: string, paperCount: number, over: Partial<typeof benchmarks.$inferInsert> = {},
) {
  const [b] = await db.insert(benchmarks).values({ name: slug, slug, origin: "cwc", ...over }).returning();
  const paperIds: string[] = [];
  for (let i = 0; i < paperCount; i++) {
    const [p] = await db.insert(papers).values({ title: `${slug}-p${i}` }).returning();
    await seedMinimalNote(db, p.id);
    await db.insert(paperBenchmarks).values({ paperId: p.id, benchmarkId: b.id, source: "cwc" });
    paperIds.push(p.id);
  }
  return { id: b.id, slug, paperIds: paperIds.sort() };
}

async function seedTask(db: TestDb, slug: string, paperCount: number) {
  const [t] = await db.insert(tasks).values({ name: slug, slug }).returning();
  const paperIds: string[] = [];
  for (let i = 0; i < paperCount; i++) {
    const [p] = await db.insert(papers).values({ title: `${slug}-p${i}` }).returning();
    await seedMinimalNote(db, p.id);
    await db.insert(paperTasks).values({ paperId: p.id, taskId: t.id });
    paperIds.push(p.id);
  }
  return { id: t.id, slug, paperIds: paperIds.sort() };
}

const OLD_AT = new Date("2026-01-01T00:00:00Z");

/** 기존 절 하나. `updatedAt`을 과거로 못박아 upsert가 손으로 갱신하는지 볼 수 있게 한다. */
async function seedSection(
  db: TestDb,
  kind: EntityKind,
  entityId: string,
  key: SectionKey,
  opts: { text?: string; locked?: boolean; actor?: "llm" | "user"; version?: string | null } = {},
) {
  await db.insert(entitySections).values({
    entityKind: kind,
    entityId,
    sectionKey: key,
    text: opts.text ?? `${key} 옛 본문`,
    actor: opts.actor ?? "llm",
    lockedAt: opts.locked ? new Date("2026-08-01T00:00:00Z") : null,
    passDVersion: opts.version === undefined ? "d0-old" : opts.version,
    updatedAt: OLD_AT,
  });
}

/** 게이트가 실제로 내놓은 대상. 인입이 받는 값을 손으로 만들지 않는 것이 이 테스트의 핵심이다. */
async function targetOf(db: TestDb, slug: string): Promise<EnrichTarget> {
  const found = (await selectEnrichTargetsWithStats(db, 10)).targets.find((t) => t.slug === slug);
  if (!found) throw new Error(`게이트가 ${slug}를 후보로 내지 않았다 — 시드를 확인할 것`);
  return found;
}

/** 게이트가 후보로 내지 않는 엔티티(전 절 잠김)에 대해 인입을 강제로 불러 보기 위한 손제작 대상. */
async function handMadeTarget(
  db: TestDb, kind: PeriodicKind, e: { id: string; slug: string; paperIds: string[] },
): Promise<EnrichTarget> {
  const sections = await loadEntitySections(db, kind, [e.id]);
  return {
    kind, id: e.id, slug: e.slug, name: e.slug,
    cwcDescription: null, aliases: [],
    sections: sections.get(e.id) ?? {},
    newPaperIds: e.paperIds, baselinePaperIds: e.paperIds,
  };
}

/** 이력 전량을 **절 어휘 순서**(SECTION_KEYS = 화면 순서)로. 두 절의 이력이 같은 트랜잭션에서 나와
 *  createdAt이 같을 수 있어 손으로 정렬한다. 문자열 오름차순이 아닌 이유: 절이 넷이 되면 사전순이
 *  어휘 순서와 갈려(definition·history·related·usage) 기대 배열이 화면 순서를 말하지 못한다. */
async function revisionsOf(db: TestDb) {
  const rows = await db.select().from(entityRevisions);
  const at = (k: string) => (SECTION_KEYS as readonly string[]).indexOf(k);
  return rows.sort((a, b) => at(a.sectionKey) - at(b.sectionKey));
}

async function sectionOf(db: TestDb, kind: EntityKind, entityId: string, key: SectionKey) {
  const [row] = await db
    .select()
    .from(entitySections)
    .where(and(
      eq(entitySections.entityKind, kind),
      eq(entitySections.entityId, entityId),
      eq(entitySections.sectionKey, key),
    ));
  return row;
}

/**
 * 이 파일의 시드는 definition·usage 두 절만 말한다 — 계약의 대상이 그 둘이기 때문이다(create/update/
 * no_change/동일/잠김의 갈래). 절이 넷으로 늘어난 뒤(개념 층 T8)에도 그 계약을 그대로 읽으려면 나머지
 * 절을 **no_change로 채워** 집계에서 갈라 놓아야 한다: 안 채우면 그 절들이 unparsed로 올라가 "형식
 * 고장" 칸이 정상 회차에서도 켜진다(그 칸의 존재 이유가 사라진다 — run-enrich.ts EnrichTally 도크).
 * 패딩 어휘는 **인입이 실제로 넘기는 절**(ENRICH_SECTION_KEYS)이다 — 어휘 전량으로 채우면 묻지도
 * 않은 절을 LLM이 답한 셈이 되어 시드가 계약을 넘어선다.
 */
const rawD = (o: Record<string, unknown>) =>
  JSON.stringify({ ...Object.fromEntries(ENRICH_SECTION_KEYS.map((k) => [k, "no_change"])), ...o });
const ALL_NO_CHANGE = rawD({});
/** rawD가 덤으로 채운 절 수 = 기대 집계의 no_change 바닥(definition·usage 둘을 뺀 나머지). */
const PAD = ENRICH_SECTION_KEYS.length - 2;

describe("ingestEnrich — 절 쓰기와 이력", () => {
  it("새 절을 만들고 create 이력을 남긴다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "flash-attention", 1);
    const target = await targetOf(db, "flash-attention");

    const r = await ingestEnrich(
      db, target,
      rawD({ definition: { text: "IO를 줄이는 attention 구현", reason: "첫 보강" }, usage: "no_change" }),
    );

    expect(r).toEqual(counts({ created: 1, noChange: 1 + PAD }));
    const sec = await sectionOf(db, "method", m.id, "definition");
    expect(sec.text).toBe("IO를 줄이는 attention 구현");
    expect(sec.actor).toBe("llm");
    expect(sec.lockedAt).toBeNull();

    const [defRev] = await revisionsOf(db);
    expect(defRev.action).toBe("create");
    expect(defRev.before).toBeNull();
    expect(defRev.after).toBe("IO를 줄이는 attention 구현");
    expect(defRev.reason).toBe("첫 보강");
    expect(defRev.actor).toBe("llm");
    expect(defRev.entityKind).toBe("method");
    expect(defRev.entityId).toBe(m.id);
  });

  it("기존 절을 갱신하면 before/after가 이력에 남고 updatedAt이 전진한다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "softmax", 1);
    await seedSection(db, "method", m.id, "definition", { text: "옛 정의" });
    const target = await targetOf(db, "softmax");

    const r = await ingestEnrich(
      db, target,
      rawD({ definition: { text: "새 정의", reason: "새 논문 1편 반영" }, usage: "no_change" }),
    );

    expect(r).toEqual(counts({ updated: 1, noChange: 1 + PAD }));
    const sec = await sectionOf(db, "method", m.id, "definition");
    expect(sec.text).toBe("새 정의");
    // defaultNow()는 insert 전용이라 upsert에서 손으로 넣지 않으면 옛 값이 그대로 남는다.
    expect(sec.updatedAt.getTime()).toBeGreaterThan(OLD_AT.getTime());

    const [defRev] = await revisionsOf(db);
    expect(defRev.action).toBe("update");
    expect(defRev.before).toBe("옛 정의");
    expect(defRev.after).toBe("새 정의");
    expect(defRev.reason).toBe("새 논문 1편 반영");
  });

  // 이름이 "섞이지 않는다"였으나 이 시드에는 method 엔티티가 없어 섞임을 만들 수 없다 — 실제로 검사하는
  // 것은 "kind를 하드코딩하지 않고 target에서 가져온다"뿐이다(다형 저장소의 kind 격리는 로더의 책임이고
  // tests/classify/entity-description.test.ts가 잡는다). 이름을 검사 내용에 맞췄다.
  it("분야(task)도 같은 경로로 처리된다 — 절·이력의 kind를 target에서 가져온다", async () => {
    const db = await createTestDb();
    const t = await seedTask(db, "language-modeling", 1);
    const target = await targetOf(db, "language-modeling");

    const r = await ingestEnrich(db, target, rawD({ definition: { text: "분야 정의", reason: "첫 보강" }, usage: "no_change" }));

    expect(r.created).toBe(1);
    const sec = await sectionOf(db, "task", t.id, "definition");
    expect(sec.text).toBe("분야 정의");
    // ⚠ 행 수를 먼저 못박는다 — 이것이 없으면 이력 0행에서 아래 every()가 공허하게 참이 되어,
    // 이력 기록을 통째로 없애도 이 테스트만 초록으로 남는다(리뷰어가 실제로 그 구멍을 실측했다).
    const revs = await revisionsOf(db);
    expect(revs).toHaveLength(ENRICH_SECTION_KEYS.length);
    expect(revs.every((x) => x.entityKind === "task")).toBe(true);
  });
});

/**
 * 원자성·입도. 이 두 판단(트랜잭션을 쓴다 / 절이 아니라 **엔티티** 단위로 묶는다)은 성공 경로에서
 * 아무 흔적도 남기지 않아, 실패를 주입하지 않으면 트랜잭션을 통째로 빼도 테스트가 초록이었다.
 *
 * 실패를 **마지막 절에서만** 일으키는 것이 이 테스트의 핵심이다. 첫 절에서 터뜨리면 절 단위 트랜잭션도
 * 같은 결과(0행·0행)를 내 입도가 구분되지 않는다. 앞 절들을 성공시키고 마지막에서 터뜨리면 세 구현이
 * 서로 다른 상태를 남긴다(절이 2개일 때):
 *   엔티티 단위(현행) → 절 0 · 이력 0   (전부 되돌아간다)
 *   절 단위          → 절 1 · 이력 1   (첫 절만 커밋 = "검토 완료"인데 나머지는 영영 미검토)
 *   트랜잭션 없음     → 절 2 · 이력 1   (본문은 둘 다 바뀌었는데 이력은 하나뿐)
 *
 * ⚠ 그래서 주입 지점을 `"usage"`로 **적지 않고** ENRICH_SECTION_KEYS(= 인입이 실제로 넘기는 절)의
 * 마지막 원소로 **유도한다**. 하드코딩하면 이 테스트의 판별력이 그 배열의 순서에 조용히 묶인다 —
 * 순서를 뒤집으면 주입이 첫 절로 옮겨가 입도를 못 가르고, 그 뒤에 트랜잭션을 절 단위로 좁혀도 아무도
 * 못 잡는다(리뷰어가 두 무력화를 겹쳐 실측한 구멍이다). 어휘 전량(SECTION_KEYS)으로 유도하지 않는
 * 이유는 더 단순하다 — 그 마지막 원소(related)는 인입이 넘기지 않는 절이라, 주입이 아무 절에도 안
 * 걸려 테스트가 조용히 무력해진다. 유도하면 주입 지점이 함께 움직여 테스트가 계속 유효하다.
 */
const FAIL_KEY = ENRICH_SECTION_KEYS[ENRICH_SECTION_KEYS.length - 1];

describe("ingestEnrich — 원자성(엔티티 단위)", () => {
  it("이력 기록이 깨지면 그 회차의 절 쓰기도 함께 되돌아간다", async () => {
    // 유도가 성립하는 전제: 절이 2개 이상이어야 "마지막 절 ≠ 첫 절"이라 입도가 갈린다. 절이 하나로
    // 줄면 이 테스트는 원자성만 잡고 입도는 못 잡으므로, 조용히 약해지지 않게 여기서 먼저 깨진다.
    expect(ENRICH_SECTION_KEYS.length).toBeGreaterThanOrEqual(2);

    const db = await createTestDb();
    await seedMethod(db, "atomic", 1);
    const target = await targetOf(db, "atomic");
    // 실패 주입: 마지막 절의 이력 insert만 깨뜨린다(FK·NOT NULL 위반과 달리 **절을 고르는** 조건이라
    // "마지막 절에서만 터진다"를 정확히 만들 수 있다). 절 쓰기는 모든 절에서 정상 동작한다.
    // sql.raw인 이유: DDL은 바인드 파라미터를 못 받는다(`$1`을 쓰면 08P01로 파싱 단계에서 거절된다).
    // 보간값은 ENRICH_SECTION_KEYS의 원소라 리터럴 유니온이고 외부 입력이 아니다.
    await db.execute(
      sql.raw(`alter table entity_revisions add constraint probe_break_last check (section_key <> '${FAIL_KEY}')`),
    );
    // 출력도 어휘에서 만든다 — 절이 늘거나 이름이 바뀌어도 모든 절이 실제로 쓰기를 시도하게 유지한다.
    const raw = JSON.stringify(
      Object.fromEntries(ENRICH_SECTION_KEYS.map((k) => [k, { text: `${k} 본문`, reason: "r" }])),
    );

    await expect(ingestEnrich(db, target, raw)).rejects.toThrow();

    // 절만 남고 이력이 없는 상태가 최악이다 — 페이지는 이미 바뀌었는데 게이트는 그 회차를 없던 것으로
    // 보아 같은 논문으로 또 묻는다. 반대(이력만 남음)도 나쁘다: 기준선은 전진하는데 페이지는 낡은 채다.
    expect(await db.select().from(entitySections)).toEqual([]);
    expect(await revisionsOf(db)).toEqual([]);
  });
});

describe("ingestEnrich — no_change와 수렴", () => {
  it("no_change도 이력을 남기고 reviewedPaperIds가 현재 링크 전량이다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "dropout", 3);
    await seedSection(db, "method", m.id, "definition", { text: "옛 정의" });
    const target = await targetOf(db, "dropout");

    const r = await ingestEnrich(db, target, ALL_NO_CHANGE);

    expect(r).toEqual(counts({ noChange: ENRICH_SECTION_KEYS.length }));
    const revs = await revisionsOf(db);
    expect(revs.map((x) => x.sectionKey)).toEqual([...ENRICH_SECTION_KEYS]);
    expect(revs.map((x) => x.action)).toEqual(ENRICH_SECTION_KEYS.map(() => "no_change"));
    for (const rev of revs) {
      expect(rev.reviewedPaperIds).toEqual(target.baselinePaperIds);
      expect(rev.reviewedPaperIds).toEqual(m.paperIds);
      expect(rev.after).toBeNull();
      expect(rev.reason).toBeNull();
    }
    // 절 본문은 손대지 않는다(no_change는 "봤고 바꿀 게 없었다"이지 재작성이 아니다).
    expect((await sectionOf(db, "method", m.id, "definition")).text).toBe("옛 정의");
  });

  it("🔴 no_change 이후 같은 개념이 다시 후보가 되지 않는다(수렴)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "layer-normalization", 2);
    await seedSection(db, "method", m.id, "definition"); // 글이 있는 정의 — 빈 정의 + no_change는 게이트가 한 번 다시 고른다(2026-12-02 · 운영 경로 runEnrich는 빈 칸을 비운 답을 인입에 보내지 않는다)
    const target = await targetOf(db, "layer-normalization");

    await ingestEnrich(db, target, ALL_NO_CHANGE);

    // 게이트를 실제로 다시 부른다 — 인입이 남긴 것이 기준선으로 먹히는지가 이 설계의 성패다.
    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]);
  });

  // it.each로 편 이유: for 루프였을 때는 첫 입력이 깨지면 나머지가 돌지 않아 "어떤 종류의 응답이
  // 깨졌는가"의 폭을 못 봤다(전면 실패인지 한 형태만 회귀인지가 진단의 갈림길이다).
  //
  // 기대 집계가 `unparsed: 2`인 것이 이 블록의 핵심이다 — 쓰기는 정상 no_change와 같지만(이력 2행),
  // **집계에서는 갈린다**. 합쳐 두면 프롬프트 회귀로 응답이 통째로 깨져도 로그가 건강한 회차와 똑같이
  // 보인다(설계 §9의 "no_change 비율" 지표도 전면 고장을 "거절 100%"로 읽는다).
  it.each([
    ["빈 응답", ""],
    ["빈 객체", "{}"],
    ["깨진 JSON", "{ 이건 JSON이 아니다 "],
    ["JSON이 아닌 산문", "no_change"],
    ["reason 없는 제안", '{"definition":{"text":"이유 없음"}}'],
  ])("🔴 %s도 기준선을 갱신한다(다시 후보가 되지 않는다)", async (_label, raw) => {
    const db = await createTestDb();
    const m = await seedMethod(db, "gelu", 1);
    await seedSection(db, "method", m.id, "definition"); // 글이 있는 정의 — 빈 정의 + no_change는 게이트가 한 번 다시 고른다(2026-12-02 · 운영 경로 runEnrich는 빈 칸을 비운 답을 인입에 보내지 않는다)
    const target = await targetOf(db, "gelu");

    const r = await ingestEnrich(db, target, raw);

    expect(r).toEqual(counts({ unparsed: ENRICH_SECTION_KEYS.length }));
    expect((await revisionsOf(db)).map((x) => x.action)).toEqual(ENRICH_SECTION_KEYS.map(() => "no_change"));
    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]);
  });

  it("파싱 실패는 정상 no_change와 집계에서 갈린다 — 고장을 알아챌 계기", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "silu", 1);
    await seedSection(db, "method", m.id, "definition"); // 글이 있는 정의 — 빈 정의 + no_change는 게이트가 한 번 다시 고른다(2026-12-02 · 운영 경로 runEnrich는 빈 칸을 비운 답을 인입에 보내지 않는다)
    // 한 절은 LLM이 판단해 거절했고, 다른 절은 판정 자체가 없다(형식 위반).
    const r = await ingestEnrich(db, await targetOf(db, "silu"), rawD({ definition: "no_change", usage: { text: "이유 없음" } }));

    expect(r).toEqual(counts({ noChange: 1 + PAD, unparsed: 1 }));
    // 쓰기는 둘이 같다 — 갈리는 곳은 집계뿐이고, 그래서 기준선은 어느 쪽이든 전진한다.
    expect((await revisionsOf(db)).map((x) => x.action)).toEqual(ENRICH_SECTION_KEYS.map(() => "no_change"));
    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]);
  });

  it("제안 본문이 현재와 글자 그대로 같으면 no_change로 착지한다(빈 diff 이력을 만들지 않는다)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "relu", 1);
    await seedSection(db, "method", m.id, "definition", { text: "똑같은 본문", version: "d0-old" });

    const r = await ingestEnrich(
      db, await targetOf(db, "relu"),
      rawD({ definition: { text: "똑같은 본문", reason: "바꿨다고 주장" }, usage: "no_change" }),
    );

    // 거절(noChange)과도 갈라 센다 — LLM은 거절한 게 아니라 같은 것을 다시 썼다(§9 "매번 뭐라도 쓴다"의 증거).
    expect(r).toEqual(counts({ noChange: 1 + PAD, identical: 1 }));
    const [defRev] = await revisionsOf(db);
    // before === after인 행이 남으면 화면이 "마지막 실제 변경"으로 그걸 뽑아(설계 §6·§11) 아무것도 안 바뀐
    // 회차를 "이 논문 때문에 갱신"으로 주장한다.
    expect(defRev.action).toBe("no_change");
    expect(defRev.after).toBeNull();
    // 절도 다시 쓰지 않는다 — updatedAt·passDVersion이 전진하면 "이 버전이 이 텍스트를 만들었다"가 거짓이 된다.
    const sec = await sectionOf(db, "method", m.id, "definition");
    expect(sec.updatedAt.getTime()).toBe(OLD_AT.getTime());
    expect(sec.passDVersion).toBe("d0-old");
  });

  it("보강한 뒤 새 논문이 붙으면 다시 후보다(수렴이 영구 침묵이 아니다)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "adam", 1);
    await seedSection(db, "method", m.id, "definition"); // 글이 있는 정의 — 빈 정의 + no_change는 게이트가 한 번 다시 고른다(2026-12-02 · 운영 경로 runEnrich는 빈 칸을 비운 답을 인입에 보내지 않는다)
    await ingestEnrich(db, await targetOf(db, "adam"), ALL_NO_CHANGE);
    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]);

    const [p] = await db.insert(papers).values({ title: "새 논문" }).returning();
    await seedMinimalNote(db, p.id); // 노트가 있어야 게이트가 "새 논문"으로 센다(재료 = 링크 ∧ 노트)
    await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id });

    const again = (await selectEnrichTargetsWithStats(db, 10)).targets;
    expect(again.map((x) => x.slug)).toEqual(["adam"]);
    expect(again[0].newPaperIds).toEqual([p.id]);
  });
});

describe("ingestEnrich — passDVersion 기록", () => {
  it("생성·갱신한 절과 그 이력에 현행 ENRICH_PROMPT_VERSION을 찍는다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "rmsnorm", 1);
    await seedSection(db, "method", m.id, "usage", { text: "옛 쓰임", version: "d0-old" });
    const target = await targetOf(db, "rmsnorm");

    await ingestEnrich(
      db, target,
      rawD({ definition: { text: "정의", reason: "첫 보강" }, usage: { text: "새 쓰임", reason: "갱신" } }),
    );

    expect((await sectionOf(db, "method", m.id, "definition")).passDVersion).toBe(ENRICH_PROMPT_VERSION);
    expect((await sectionOf(db, "method", m.id, "usage")).passDVersion).toBe(ENRICH_PROMPT_VERSION);
    expect((await revisionsOf(db)).map((x) => x.passDVersion)).toEqual(ENRICH_SECTION_KEYS.map(() => ENRICH_PROMPT_VERSION));
  });

  it("no_change는 절의 passDVersion을 갱신하지 않는다 — 검토 사실은 이력에만 남는다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "swiglu", 1);
    await seedSection(db, "method", m.id, "definition", { text: "옛 정의", version: "d0-old" });
    const target = await targetOf(db, "swiglu");

    await ingestEnrich(db, target, ALL_NO_CHANGE);

    // 절의 passDVersion은 "이 텍스트를 만든 버전"이지 "마지막으로 검토한 버전"이 아니다(schema.ts 컬럼 주석).
    const sec = await sectionOf(db, "method", m.id, "definition");
    expect(sec.passDVersion).toBe("d0-old");
    expect(sec.updatedAt.getTime()).toBe(OLD_AT.getTime());
    // 반면 이력에는 현행 버전이 찍혀야 게이트의 버전 조건이 수렴한다.
    expect((await revisionsOf(db))[0].passDVersion).toBe(ENRICH_PROMPT_VERSION);
  });
});

describe("ingestEnrich — sourcePaperId", () => {
  it("새 논문이 한 편이면 그 논문을 출처로 남긴다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "rope", 2);
    // 두 편 중 한 편만 아직 안 본 상태를 만든다.
    await db.insert(entityRevisions).values({
      entityKind: "method", entityId: m.id, sectionKey: "definition",
      action: "no_change", actor: "llm", passDVersion: ENRICH_PROMPT_VERSION,
      reviewedPaperIds: [m.paperIds[0]],
    });
    const target = await targetOf(db, "rope");
    expect(target.newPaperIds).toEqual([m.paperIds[1]]);

    await ingestEnrich(db, target, rawD({ definition: { text: "정의", reason: "새 논문 1편" }, usage: "no_change" }));

    // 이번 회차가 남긴 행만 본다(위 시드 이력은 논문 1편만 봤다).
    const revs = (await revisionsOf(db)).filter((x) => x.reviewedPaperIds.length === 2);
    expect(revs.map((x) => x.sectionKey)).toEqual([...ENRICH_SECTION_KEYS]);
    expect(revs.map((x) => x.sourcePaperId)).toEqual(ENRICH_SECTION_KEYS.map(() => m.paperIds[1]));
  });

  it("새 논문이 여럿이면 출처는 null이다(한 편 탓으로 돌리지 않는다)", async () => {
    const db = await createTestDb();
    await seedMethod(db, "moe", 3);
    const target = await targetOf(db, "moe");
    expect(target.newPaperIds).toHaveLength(3);

    await ingestEnrich(db, target, rawD({ definition: { text: "정의", reason: "새 논문 3편" }, usage: "no_change" }));

    const revs = await revisionsOf(db);
    expect(revs.map((x) => x.sectionKey)).toEqual([...ENRICH_SECTION_KEYS]);
    expect(revs.map((x) => x.sourcePaperId)).toEqual(ENRICH_SECTION_KEYS.map(() => null));
  });
});

/**
 * 저장 경쟁 창. 게이트 스냅샷(EnrichTarget.sections)은 논문 루프 시작 전에 통째로 만들어지고
 * (scripts/note-run.ts:169), 이 인입까지의 창은 분~시간이다(both 회차의 A/B 루프 + 앞선 D 종들).
 * 편집 UI(app/section-editor.tsx)가 생긴 뒤로는 그 창에서 사용자가 저장(=잠금)할 수 있다 —
 * 인입이 스냅샷으로 잠금을 판정하면 그 잠금이 안 보여 사용자 본문을 덮고, 절이 스냅샷에
 * 없었다면 before가 null이라 이력에 되돌릴 원본조차 없다(최악의 갈래). 그래서 인입은
 * 트랜잭션 안에서 절을 **재독**해야 한다 — 이 테스트가 그 방어선의 계약이다.
 */
describe("ingestEnrich — 저장 경쟁 창(게이트 스냅샷 이후의 잠금)", () => {
  it("🔴 스냅샷엔 없던 절을 사용자가 만들어 잠갔으면 인입이 덮지 않는다 — 트랜잭션 안 재독", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "race-lock", 1);
    // 게이트 스냅샷: definition 절이 아직 없다(잠기지 않은 것으로 보인다).
    const target = await targetOf(db, "race-lock");
    expect(target.sections.definition).toBeUndefined();

    // 창: 게이트 이후 사용자가 definition을 만들어 잠근다(section-editor의 저장과 같은 상태).
    await seedSection(db, "method", m.id, "definition", {
      text: "창에서 쓴 내 정의", locked: true, actor: "user", version: null,
    });

    const r = await ingestEnrich(
      db, target,
      rawD({ definition: { text: "낡은 스냅샷으로 덮어쓰기", reason: "경쟁" }, usage: "no_change" }),
    );

    // 스냅샷 판정이면 created 1이 되고 사용자 본문이 사라진다(before null — 복구 원본도 없다).
    expect(r).toEqual(counts({ noChange: ENRICH_SECTION_KEYS.length - 1, skippedLocked: 1 }));
    const sec = await sectionOf(db, "method", m.id, "definition");
    expect(sec.text).toBe("창에서 쓴 내 정의");
    expect(sec.actor).toBe("user");
    expect(sec.lockedAt).not.toBeNull();
    // 잠긴 절은 검토하지 않았으므로 그 절의 이력도 없다(usage의 no_change 1행만).
    expect((await revisionsOf(db)).map((x) => x.sectionKey)).toEqual(ENRICH_SECTION_KEYS.filter((k) => k !== "definition"));
  });

  it("스냅샷에 있던 절이 창에서 잠겨도 같다 — 갱신 갈래도 재독 값으로 판정한다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "race-update", 1);
    await seedSection(db, "method", m.id, "definition", { text: "LLM 옛 정의" });
    // 스냅샷: 절이 있고 잠기지 않았다.
    const target = await targetOf(db, "race-update");
    expect(target.sections.definition?.lockedAt).toBeNull();

    // 창: 사용자가 본문을 고쳐 저장(=잠금)했다.
    await db.update(entitySections).set({
      text: "창에서 고친 내 정의", actor: "user", lockedAt: new Date("2026-08-07T00:00:00Z"), passDVersion: null,
    }).where(and(
      eq(entitySections.entityKind, "method"),
      eq(entitySections.entityId, m.id),
      eq(entitySections.sectionKey, "definition"),
    ));

    const r = await ingestEnrich(
      db, target,
      rawD({ definition: { text: "덮어쓰기 시도", reason: "경쟁" }, usage: "no_change" }),
    );

    expect(r).toEqual(counts({ noChange: ENRICH_SECTION_KEYS.length - 1, skippedLocked: 1 }));
    expect((await sectionOf(db, "method", m.id, "definition")).text).toBe("창에서 고친 내 정의");
    expect((await revisionsOf(db)).map((x) => x.sectionKey)).toEqual(ENRICH_SECTION_KEYS.filter((k) => k !== "definition"));
  });
});

describe("ingestEnrich — 잠긴 절", () => {
  it("🔴 잠긴 절은 LLM이 값을 보내도 절도 이력도 건드리지 않는다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "mla", 1);
    await seedSection(db, "method", m.id, "definition", { text: "내가 쓴 정의", locked: true, actor: "user" });
    const target = await targetOf(db, "mla");

    const r = await ingestEnrich(
      db, target,
      rawD({ definition: { text: "덮어쓰기", reason: "LLM이 잠금을 모른다" }, usage: "no_change" }),
    );

    expect(r).toEqual(counts({ noChange: ENRICH_SECTION_KEYS.length - 1, skippedLocked: 1 }));
    const sec = await sectionOf(db, "method", m.id, "definition");
    expect(sec.text).toBe("내가 쓴 정의");
    expect(sec.actor).toBe("user");
    expect(sec.passDVersion).toBe("d0-old");
    expect(sec.updatedAt.getTime()).toBe(OLD_AT.getTime());
    // 검토하지 않았으므로 no_change가 아니다 — 이력 자체가 없다("봤고 바꿀 게 없었다"와 뜻이 다르다).
    const revs = await revisionsOf(db);
    expect(revs.map((x) => x.sectionKey)).toEqual(ENRICH_SECTION_KEYS.filter((k) => k !== "definition"));
  });

  it("잠긴 절이 하나여도 남은 절의 이력이 기준선을 갱신한다(수렴)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "gqa", 1);
    await seedSection(db, "method", m.id, "definition", { text: "내가 쓴 정의", locked: true, actor: "user" });

    await ingestEnrich(db, await targetOf(db, "gqa"), ALL_NO_CHANGE);

    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]);
  });

  it("전 절이 잠기면 인입은 아무것도 남기지 않는다 — 그 수렴은 게이트가 책임진다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "sdpa", 1);
    for (const k of ENRICH_SECTION_KEYS)
      await seedSection(db, "method", m.id, k, { text: `내 ${k}`, locked: true, actor: "user" });

    // ① 게이트가 애초에 이 엔티티를 후보로 내지 않는다(전 절 잠김 제외 — enrich-targets.ts).
    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]);

    // ② 그래서 인입은 불릴 일이 없지만, 불려도 절·이력을 건드리지 않는다. 이력이 없으니 기준선도
    //    갱신되지 않는데, 그것이 무한 재선정이 되지 않는 이유가 바로 ①이다(둘이 맞물려야 수렴한다).
    const r = await ingestEnrich(db, await handMadeTarget(db, "method", m), ALL_NO_CHANGE);

    expect(r).toEqual(counts({ skippedLocked: ENRICH_SECTION_KEYS.length }));
    expect(await revisionsOf(db)).toEqual([]);
    expect((await sectionOf(db, "method", m.id, "definition")).text).toBe("내 definition");
    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]);
  });
});

/**
 * benchmark links·hfId 인입(벤치마크 엔티티 Task 5). 계약 셋:
 *   ① **비어 있을 때만** 채운다 — 사람 확인을 거친 값을 나중 LLM 출력이 덮지 않는다(§5 인입 규칙).
 *   ② 빈 배열은 저장하지 않는다(null 유지) — []가 저장되면 ①의 가드가 그 행을 영구히 "채워짐"으로
 *      보아 이후 회차의 탐색 성공이 인입되지 못한다(링크 quotes의 [] 금지와 같은 함정).
 *   ③ 절 판정과 **독립** — 절이 전부 no_change여도 links는 채워지고 기준선도 전진한다.
 * 그리고 경계 하나: hfId는 unique라 다른 벤치마크가 선점했으면 **그 필드만 포기**한다 — 여기서 죽으면
 * 트랜잭션 전체(절·기준선)가 되돌아가 이 벤치마크가 매 회차 같은 충돌로 재시도되는 무한 루프가 된다.
 */
describe("ingestEnrich — benchmark links·hfId", () => {
  const HF_LINK = {
    kind: "hf" as const, url: "https://huggingface.co/datasets/openai/humaneval", reason: "HF 공식 dataset",
  };
  const LINKS_RAW = rawD({ links: [HF_LINK], hfId: "openai/humaneval" });

  async function benchRow(db: TestDb, id: string) {
    const [row] = await db.select().from(benchmarks).where(eq(benchmarks.id, id));
    return row;
  }

  it("비어 있던 links·hfId를 채운다 — 절 전부 no_change여도(독립) 기준선도 전진한다", async () => {
    const db = await createTestDb();
    const b = await seedBenchmark(db, "humaneval", 1);
    await seedSection(db, "benchmark", b.id, "definition"); // 글이 있는 정의 — 빈 정의 + no_change는 게이트가 한 번 다시 고른다(2026-12-02 · 운영 경로 runEnrich는 빈 칸을 비운 답을 인입에 보내지 않는다)
    const r = await ingestEnrich(db, await targetOf(db, "humaneval"), LINKS_RAW);

    expect(r).toEqual(counts({ noChange: ENRICH_SECTION_KEYS.length, benchmark: { linksFilled: true, hfIdFilled: true, hfIdConflict: false } }));
    const row = await benchRow(db, b.id);
    expect(row.links).toEqual([HF_LINK]);
    expect(row.hfId).toBe("openai/humaneval");
    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]); // links 인입이 수렴을 깨지 않는다
  });

  it("🔴 이미 채워진 links·hfId는 덮지 않는다(비어 있을 때만 — 사람 확인 값 보호)", async () => {
    const db = await createTestDb();
    const existing = [{ kind: "official" as const, url: "https://humaneval.example.com", reason: "사람이 확인" }];
    const b = await seedBenchmark(db, "humaneval", 1, { links: existing, hfId: "human/checked" });

    const r = await ingestEnrich(db, await targetOf(db, "humaneval"), LINKS_RAW);

    expect(r.benchmark).toEqual({ linksFilled: false, hfIdFilled: false, hfIdConflict: false });
    const row = await benchRow(db, b.id);
    expect(row.links).toEqual(existing);
    expect(row.hfId).toBe("human/checked");
  });

  it("빈 배열(탐색했는데 못 찾음)은 저장하지 않는다 — null 유지라 다음 탐색 성공이 인입된다", async () => {
    const db = await createTestDb();
    const b = await seedBenchmark(db, "humaneval", 1);
    const target = await targetOf(db, "humaneval");

    const empty = rawD({ links: [], hfId: null });
    const r1 = await ingestEnrich(db, target, empty);
    expect(r1.benchmark).toEqual({ linksFilled: false, hfIdFilled: false, hfIdConflict: false });
    expect((await benchRow(db, b.id)).links).toBeNull(); // []가 저장되면 아래 두 번째 인입이 막힌다

    // 다음 회차(새 논문 등으로 재선정)의 탐색 성공이 실제로 들어온다 — ②가 지키는 경로.
    const r2 = await ingestEnrich(db, target, LINKS_RAW);
    expect(r2.benchmark?.linksFilled).toBe(true);
    expect((await benchRow(db, b.id)).links).toEqual([HF_LINK]);
  });

  it("hfId를 다른 벤치마크가 선점했으면 그 필드만 포기한다 — 인입(절·이력·links)은 산다", async () => {
    const db = await createTestDb();
    // 충돌 상대 — 게이트에 안 걸리게 논문 없이 행만 만든다.
    await db.insert(benchmarks).values({ name: "선점", slug: "taken", origin: "cwc", hfId: "openai/humaneval" });
    const b = await seedBenchmark(db, "humaneval", 1);
    await seedSection(db, "benchmark", b.id, "definition"); // 글이 있는 정의 — 빈 정의 + no_change는 게이트가 한 번 다시 고른다(2026-12-02 · 운영 경로 runEnrich는 빈 칸을 비운 답을 인입에 보내지 않는다)

    const r = await ingestEnrich(db, await targetOf(db, "humaneval"), LINKS_RAW);

    expect(r).toEqual(counts({ noChange: ENRICH_SECTION_KEYS.length, benchmark: { linksFilled: true, hfIdFilled: false, hfIdConflict: true } }));
    const row = await benchRow(db, b.id);
    expect(row.hfId).toBeNull(); // 포기 — 죽으면 매 회차 같은 충돌로 재시도된다
    expect(row.links).toEqual([HF_LINK]); // 나머지 필드는 산다
    expect((await revisionsOf(db)).map((x) => x.action)).toEqual(ENRICH_SECTION_KEYS.map(() => "no_change")); // 기준선도 산다
    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]);
  });

  it("개념 대상이면 result.benchmark가 null이고 벤치마크 테이블을 건드리지 않는다", async () => {
    const db = await createTestDb();
    await seedMethod(db, "softmax", 1);

    const r = await ingestEnrich(db, await targetOf(db, "softmax"), LINKS_RAW);

    expect(r.benchmark).toBeNull();
    expect(await db.select().from(benchmarks)).toEqual([]);
  });

  // 아래 두 케이스가 없으면 hfId 블록을 links 블록 안으로 중첩하는(또는 반대) 뮤턴트가 통과한다 —
  // 위 케이스들은 전부 두 필드 동반이거나 둘 다 무효라 결합을 못 가른다(리뷰 실측). 실전 최빈형이
  // 정확히 "한쪽만 발견"이라(공식 페이지·github만 찾고 HF엔 없는 벤치마크) 결합은 그 최빈형에서
  // 찾은 것을 영구 유실시킨다.
  it("links만 와도(hfId null) 저장된다 — 실전 최빈형(HF 미발견·github만 발견)", async () => {
    const db = await createTestDb();
    const b = await seedBenchmark(db, "humaneval", 1);
    const gh = { kind: "github" as const, url: "https://github.com/openai/human-eval", reason: "저장소 확인" };
    const raw = rawD({ links: [gh], hfId: null });

    const r = await ingestEnrich(db, await targetOf(db, "humaneval"), raw);

    expect(r.benchmark).toEqual({ linksFilled: true, hfIdFilled: false, hfIdConflict: false });
    const row = await benchRow(db, b.id);
    expect(row.links).toEqual([gh]);
    expect(row.hfId).toBeNull();
  });

  it("hfId만 와도(links 무응답) 저장된다 — 두 필드는 상호 독립", async () => {
    const db = await createTestDb();
    const b = await seedBenchmark(db, "humaneval", 1);
    const raw = rawD({ hfId: "openai/humaneval" });

    const r = await ingestEnrich(db, await targetOf(db, "humaneval"), raw);

    expect(r.benchmark).toEqual({ linksFilled: false, hfIdFilled: true, hfIdConflict: false });
    const row = await benchRow(db, b.id);
    expect(row.hfId).toBe("openai/humaneval");
    expect(row.links).toBeNull();
  });

  it("links가 선채움이어도 hfId는 채워진다 — 가드는 필드별이다(두 isNull을 한 WHERE로 합치면 빨개진다)", async () => {
    const db = await createTestDb();
    const existing = [{ kind: "official" as const, url: "https://humaneval.example.com", reason: "사람이 확인" }];
    const b = await seedBenchmark(db, "humaneval", 1, { links: existing });

    const r = await ingestEnrich(db, await targetOf(db, "humaneval"), LINKS_RAW);

    expect(r.benchmark).toEqual({ linksFilled: false, hfIdFilled: true, hfIdConflict: false });
    const row = await benchRow(db, b.id);
    expect(row.links).toEqual(existing); // 선채움 불변
    expect(row.hfId).toBe("openai/humaneval");
  });

  // it.each(파싱 전면 실패 계열, 위 no_change 블록)의 벤치마크판 1건 — unparsed 착지가 links·hfId
  // 무기록·기준선 전진과 **함께** 성립하는지는 kind 갈래가 있는 이쪽에서만 볼 수 있다.
  it("파싱 전면 실패도 벤치마크에서 같은 계약 — unparsed 착지·links·hfId 무기록·기준선 전진", async () => {
    const db = await createTestDb();
    const b = await seedBenchmark(db, "humaneval", 1);
    await seedSection(db, "benchmark", b.id, "definition"); // 글이 있는 정의 — 빈 정의 + no_change는 게이트가 한 번 다시 고른다(2026-12-02 · 운영 경로 runEnrich는 빈 칸을 비운 답을 인입에 보내지 않는다)

    const r = await ingestEnrich(db, await targetOf(db, "humaneval"), "{ 이건 JSON이 아니다 ");

    expect(r).toEqual(counts({ unparsed: ENRICH_SECTION_KEYS.length, benchmark: { linksFilled: false, hfIdFilled: false, hfIdConflict: false } }));
    const row = await benchRow(db, b.id);
    expect(row.links).toBeNull();
    expect(row.hfId).toBeNull();
    expect((await revisionsOf(db)).map((x) => x.action)).toEqual(ENRICH_SECTION_KEYS.map(() => "no_change"));
    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]);
  });

  // 원자성 프로브의 벤치마크판(기법은 위 "원자성(엔티티 단위)" 블록의 probe_break_last 그대로).
  // links·hfId 인입이 트랜잭션 **밖**(특히 앞)으로 옮겨지면, 이력이 깨진 회차에 links만 남아
  // "기준선은 옛것인데 links만 새것"이 된다 — 그 뮤턴트가 여기서만 빨개진다.
  it("이력 기록이 깨지면 links·hfId도 함께 되돌아간다(같은 트랜잭션 — 원자성의 벤치마크판)", async () => {
    const db = await createTestDb();
    const b = await seedBenchmark(db, "atomic-bench", 1);
    const target = await targetOf(db, "atomic-bench");
    await db.execute(
      sql.raw(`alter table entity_revisions add constraint probe_break_last check (section_key <> '${FAIL_KEY}')`),
    );
    const raw = JSON.stringify({
      ...Object.fromEntries(ENRICH_SECTION_KEYS.map((k) => [k, { text: `${k} 본문`, reason: "r" }])),
      links: [HF_LINK], hfId: "openai/humaneval",
    });

    await expect(ingestEnrich(db, target, raw)).rejects.toThrow();

    expect(await db.select().from(entitySections)).toEqual([]);
    expect(await revisionsOf(db)).toEqual([]);
    const row = await benchRow(db, b.id);
    expect(row.links).toBeNull();
    expect(row.hfId).toBeNull();
  });
});
