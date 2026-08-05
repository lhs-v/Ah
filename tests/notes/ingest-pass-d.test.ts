/**
 * TDD tests: notes/ingest-pass-d.ts (Pass D 인입)
 *
 * 이 파일이 지키는 것은 **단일 출구 원칙**이다: 어떤 경로로 끝나든(제안·no_change·파싱 실패·빈 응답)
 * `entity_revisions`에 그 회차의 `reviewedPaperIds`와 `passDVersion`이 남아야 한다. 남지 않으면
 * 게이트(`selectEnrichTargets`)의 기준선이 갱신되지 않아 그 개념이 **매 회차** 후보로 돌아온다 —
 * 무한 재검토·구독 소모. `ingestPassB`가 같은 이유로 "제안 0건 조기 return"을 없앴다(2ac637f).
 *
 * 그래서 수렴 계약은 인입 결과값이 아니라 **게이트를 실제로 다시 불러** 확인한다(아래 "수렴" 블록).
 * 인입이 무엇을 썼는지가 아니라, 쓴 것이 게이트를 실제로 멈추는지가 이 설계의 성패다.
 *
 * 예외는 잠긴 절 하나뿐이다 — 검토하지 않았으므로 이력이 없다. 그 경우의 수렴은 인입이 아니라
 * 게이트가 책임진다(전 절 잠김 = 후보에서 제외). 그 맞물림도 여기서 확인한다(마지막 블록).
 */
import { describe, it, expect } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { papers, methods, tasks, paperMethods, paperTasks, entitySections, entityRevisions } from "@/db/schema";
import { PASS_D_VERSION } from "@/notes/prompts";
import { selectEnrichTargets, type EnrichTarget } from "@/classify/enrich-targets";
import { loadEntitySections, type EntityKind, type SectionKey } from "@/classify/entity-description";
import { ingestPassD } from "@/notes/ingest-pass-d";

/** 개념 하나 + 논문 n편 링크. 이력이 없으므로 이 엔티티는 게이트의 후보가 된다(첫 보강). */
async function seedMethod(db: TestDb, slug: string, paperCount: number) {
  const [m] = await db.insert(methods).values({ name: slug, slug }).returning();
  const paperIds: string[] = [];
  for (let i = 0; i < paperCount; i++) {
    const [p] = await db.insert(papers).values({ title: `${slug}-p${i}` }).returning();
    await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id });
    paperIds.push(p.id);
  }
  return { id: m.id, slug, paperIds: paperIds.sort() };
}

async function seedTask(db: TestDb, slug: string, paperCount: number) {
  const [t] = await db.insert(tasks).values({ name: slug, slug }).returning();
  const paperIds: string[] = [];
  for (let i = 0; i < paperCount; i++) {
    const [p] = await db.insert(papers).values({ title: `${slug}-p${i}` }).returning();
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
  const found = (await selectEnrichTargets(db, 10)).find((t) => t.slug === slug);
  if (!found) throw new Error(`게이트가 ${slug}를 후보로 내지 않았다 — 시드를 확인할 것`);
  return found;
}

/** 게이트가 후보로 내지 않는 엔티티(전 절 잠김)에 대해 인입을 강제로 불러 보기 위한 손제작 대상. */
async function handMadeTarget(
  db: TestDb, kind: EntityKind, e: { id: string; slug: string; paperIds: string[] },
): Promise<EnrichTarget> {
  const sections = await loadEntitySections(db, kind, [e.id]);
  return {
    kind, id: e.id, slug: e.slug, name: e.slug,
    cwcDescription: null, aliases: [],
    sections: sections.get(e.id) ?? {},
    newPaperIds: e.paperIds, allPaperIds: e.paperIds,
  };
}

/** 이력 전량을 절 키 순으로. 두 절의 이력이 같은 트랜잭션에서 나와 createdAt이 같을 수 있어 키로 정렬한다. */
async function revisionsOf(db: TestDb) {
  const rows = await db.select().from(entityRevisions);
  return rows.sort((a, b) => (a.sectionKey < b.sectionKey ? -1 : a.sectionKey > b.sectionKey ? 1 : 0));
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

const BOTH_NO_CHANGE = '{"definition":"no_change","usage":"no_change"}';

describe("ingestPassD — 절 쓰기와 이력", () => {
  it("새 절을 만들고 create 이력을 남긴다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "flash-attention", 1);
    const target = await targetOf(db, "flash-attention");

    const r = await ingestPassD(
      db, target,
      '{"definition":{"text":"IO를 줄이는 attention 구현","reason":"첫 보강"},"usage":"no_change"}',
    );

    expect(r).toEqual({ created: 1, updated: 0, noChange: 1, skippedLocked: 0 });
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

    const r = await ingestPassD(
      db, target,
      '{"definition":{"text":"새 정의","reason":"새 논문 1편 반영"},"usage":"no_change"}',
    );

    expect(r).toEqual({ created: 0, updated: 1, noChange: 1, skippedLocked: 0 });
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

  it("분야(task)도 같은 경로로 처리되고 entityKind가 섞이지 않는다", async () => {
    const db = await createTestDb();
    const t = await seedTask(db, "language-modeling", 1);
    const target = await targetOf(db, "language-modeling");

    const r = await ingestPassD(db, target, '{"definition":{"text":"분야 정의","reason":"첫 보강"},"usage":"no_change"}');

    expect(r.created).toBe(1);
    const sec = await sectionOf(db, "task", t.id, "definition");
    expect(sec.text).toBe("분야 정의");
    // ⚠ 행 수를 먼저 못박는다 — 이것이 없으면 이력 0행에서 아래 every()가 공허하게 참이 되어,
    // 이력 기록을 통째로 없애도 이 테스트만 초록으로 남는다(리뷰어가 실제로 그 구멍을 실측했다).
    const revs = await revisionsOf(db);
    expect(revs).toHaveLength(2);
    expect(revs.every((x) => x.entityKind === "task")).toBe(true);
  });
});

/**
 * 원자성·입도. 이 두 판단(트랜잭션을 쓴다 / 절이 아니라 **엔티티** 단위로 묶는다)은 성공 경로에서
 * 아무 흔적도 남기지 않아, 실패를 주입하지 않으면 트랜잭션을 통째로 빼도 테스트가 초록이었다.
 *
 * 실패를 **두 번째 절에서만** 일으키는 것이 이 테스트의 핵심이다. 첫 절에서 터뜨리면 절 단위
 * 트랜잭션도 같은 결과(0행·0행)를 내 입도가 구분되지 않는다. definition을 성공시키고 usage에서
 * 터뜨리면 세 구현이 서로 다른 상태를 남긴다:
 *   엔티티 단위(현행) → 절 0 · 이력 0   (전부 되돌아간다)
 *   절 단위          → 절 1 · 이력 1   (definition만 커밋 = "검토 완료"인데 usage는 영영 미검토)
 *   트랜잭션 없음     → 절 2 · 이력 1   (본문은 둘 다 바뀌었는데 이력은 하나뿐)
 */
describe("ingestPassD — 원자성(엔티티 단위)", () => {
  it("이력 기록이 깨지면 그 회차의 절 쓰기도 함께 되돌아간다", async () => {
    const db = await createTestDb();
    await seedMethod(db, "atomic", 1);
    const target = await targetOf(db, "atomic");
    // 실패 주입: usage 절의 이력 insert만 깨뜨린다(FK·NOT NULL 위반과 달리 절을 고르는 조건이라
    // "두 번째 절에서만 터진다"를 정확히 만들 수 있다). 절 쓰기는 두 절 다 정상 동작한다.
    await db.execute(
      sql`alter table entity_revisions add constraint probe_break_usage check (section_key <> 'usage')`,
    );

    await expect(
      ingestPassD(db, target, '{"definition":{"text":"정의","reason":"r"},"usage":{"text":"쓰임","reason":"r"}}'),
    ).rejects.toThrow();

    // 절만 남고 이력이 없는 상태가 최악이다 — 페이지는 이미 바뀌었는데 게이트는 그 회차를 없던 것으로
    // 보아 같은 논문으로 또 묻는다. 반대(이력만 남음)도 나쁘다: 기준선은 전진하는데 페이지는 낡은 채다.
    expect(await db.select().from(entitySections)).toEqual([]);
    expect(await revisionsOf(db)).toEqual([]);
  });
});

describe("ingestPassD — no_change와 수렴", () => {
  it("no_change도 이력을 남기고 reviewedPaperIds가 현재 링크 전량이다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "dropout", 3);
    await seedSection(db, "method", m.id, "definition", { text: "옛 정의" });
    const target = await targetOf(db, "dropout");

    const r = await ingestPassD(db, target, BOTH_NO_CHANGE);

    expect(r).toEqual({ created: 0, updated: 0, noChange: 2, skippedLocked: 0 });
    const revs = await revisionsOf(db);
    expect(revs.map((x) => x.sectionKey)).toEqual(["definition", "usage"]);
    expect(revs.map((x) => x.action)).toEqual(["no_change", "no_change"]);
    for (const rev of revs) {
      expect(rev.reviewedPaperIds).toEqual(target.allPaperIds);
      expect(rev.reviewedPaperIds).toEqual(m.paperIds);
      expect(rev.after).toBeNull();
      expect(rev.reason).toBeNull();
    }
    // 절 본문은 손대지 않는다(no_change는 "봤고 바꿀 게 없었다"이지 재작성이 아니다).
    expect((await sectionOf(db, "method", m.id, "definition")).text).toBe("옛 정의");
  });

  it("🔴 no_change 이후 같은 개념이 다시 후보가 되지 않는다(수렴)", async () => {
    const db = await createTestDb();
    await seedMethod(db, "layer-normalization", 2);
    const target = await targetOf(db, "layer-normalization");

    await ingestPassD(db, target, BOTH_NO_CHANGE);

    // 게이트를 실제로 다시 부른다 — 인입이 남긴 것이 기준선으로 먹히는지가 이 설계의 성패다.
    expect(await selectEnrichTargets(db, 10)).toEqual([]);
  });

  it("🔴 파싱 실패·빈 응답·깨진 JSON도 기준선을 갱신한다(다시 후보가 되지 않는다)", async () => {
    for (const raw of ["", "{}", "{ 이건 JSON이 아니다 ", "no_change", '{"definition":{"text":"이유 없음"}}']) {
      const db = await createTestDb();
      await seedMethod(db, "gelu", 1);
      const target = await targetOf(db, "gelu");

      const r = await ingestPassD(db, target, raw);

      expect(r, `raw=${JSON.stringify(raw)}`).toEqual({ created: 0, updated: 0, noChange: 2, skippedLocked: 0 });
      expect((await revisionsOf(db)).map((x) => x.action), `raw=${JSON.stringify(raw)}`)
        .toEqual(["no_change", "no_change"]);
      expect(await selectEnrichTargets(db, 10), `raw=${JSON.stringify(raw)}`).toEqual([]);
    }
  });

  it("보강한 뒤 새 논문이 붙으면 다시 후보다(수렴이 영구 침묵이 아니다)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "adam", 1);
    await ingestPassD(db, await targetOf(db, "adam"), BOTH_NO_CHANGE);
    expect(await selectEnrichTargets(db, 10)).toEqual([]);

    const [p] = await db.insert(papers).values({ title: "새 논문" }).returning();
    await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id });

    const again = await selectEnrichTargets(db, 10);
    expect(again.map((x) => x.slug)).toEqual(["adam"]);
    expect(again[0].newPaperIds).toEqual([p.id]);
  });
});

describe("ingestPassD — passDVersion 기록", () => {
  it("생성·갱신한 절과 그 이력에 현행 PASS_D_VERSION을 찍는다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "rmsnorm", 1);
    await seedSection(db, "method", m.id, "usage", { text: "옛 쓰임", version: "d0-old" });
    const target = await targetOf(db, "rmsnorm");

    await ingestPassD(
      db, target,
      '{"definition":{"text":"정의","reason":"첫 보강"},"usage":{"text":"새 쓰임","reason":"갱신"}}',
    );

    expect((await sectionOf(db, "method", m.id, "definition")).passDVersion).toBe(PASS_D_VERSION);
    expect((await sectionOf(db, "method", m.id, "usage")).passDVersion).toBe(PASS_D_VERSION);
    expect((await revisionsOf(db)).map((x) => x.passDVersion)).toEqual([PASS_D_VERSION, PASS_D_VERSION]);
  });

  it("no_change는 절의 passDVersion을 갱신하지 않는다 — 검토 사실은 이력에만 남는다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "swiglu", 1);
    await seedSection(db, "method", m.id, "definition", { text: "옛 정의", version: "d0-old" });
    const target = await targetOf(db, "swiglu");

    await ingestPassD(db, target, BOTH_NO_CHANGE);

    // 절의 passDVersion은 "이 텍스트를 만든 버전"이지 "마지막으로 검토한 버전"이 아니다(schema.ts 컬럼 주석).
    const sec = await sectionOf(db, "method", m.id, "definition");
    expect(sec.passDVersion).toBe("d0-old");
    expect(sec.updatedAt.getTime()).toBe(OLD_AT.getTime());
    // 반면 이력에는 현행 버전이 찍혀야 게이트의 버전 조건이 수렴한다.
    expect((await revisionsOf(db))[0].passDVersion).toBe(PASS_D_VERSION);
  });
});

describe("ingestPassD — sourcePaperId", () => {
  it("새 논문이 한 편이면 그 논문을 출처로 남긴다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "rope", 2);
    // 두 편 중 한 편만 아직 안 본 상태를 만든다.
    await db.insert(entityRevisions).values({
      entityKind: "method", entityId: m.id, sectionKey: "definition",
      action: "no_change", actor: "llm", passDVersion: PASS_D_VERSION,
      reviewedPaperIds: [m.paperIds[0]],
    });
    const target = await targetOf(db, "rope");
    expect(target.newPaperIds).toEqual([m.paperIds[1]]);

    await ingestPassD(db, target, '{"definition":{"text":"정의","reason":"새 논문 1편"},"usage":"no_change"}');

    // 이번 회차가 남긴 행만 본다(위 시드 이력은 논문 1편만 봤다).
    const revs = (await revisionsOf(db)).filter((x) => x.reviewedPaperIds.length === 2);
    expect(revs.map((x) => x.sectionKey)).toEqual(["definition", "usage"]);
    expect(revs.map((x) => x.sourcePaperId)).toEqual([m.paperIds[1], m.paperIds[1]]);
  });

  it("새 논문이 여럿이면 출처는 null이다(한 편 탓으로 돌리지 않는다)", async () => {
    const db = await createTestDb();
    await seedMethod(db, "moe", 3);
    const target = await targetOf(db, "moe");
    expect(target.newPaperIds).toHaveLength(3);

    await ingestPassD(db, target, '{"definition":{"text":"정의","reason":"새 논문 3편"},"usage":"no_change"}');

    const revs = await revisionsOf(db);
    expect(revs.map((x) => x.sectionKey)).toEqual(["definition", "usage"]);
    expect(revs.map((x) => x.sourcePaperId)).toEqual([null, null]);
  });
});

describe("ingestPassD — 잠긴 절", () => {
  it("🔴 잠긴 절은 LLM이 값을 보내도 절도 이력도 건드리지 않는다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "mla", 1);
    await seedSection(db, "method", m.id, "definition", { text: "내가 쓴 정의", locked: true, actor: "user" });
    const target = await targetOf(db, "mla");

    const r = await ingestPassD(
      db, target,
      '{"definition":{"text":"덮어쓰기","reason":"LLM이 잠금을 모른다"},"usage":"no_change"}',
    );

    expect(r).toEqual({ created: 0, updated: 0, noChange: 1, skippedLocked: 1 });
    const sec = await sectionOf(db, "method", m.id, "definition");
    expect(sec.text).toBe("내가 쓴 정의");
    expect(sec.actor).toBe("user");
    expect(sec.passDVersion).toBe("d0-old");
    expect(sec.updatedAt.getTime()).toBe(OLD_AT.getTime());
    // 검토하지 않았으므로 no_change가 아니다 — 이력 자체가 없다("봤고 바꿀 게 없었다"와 뜻이 다르다).
    const revs = await revisionsOf(db);
    expect(revs.map((x) => x.sectionKey)).toEqual(["usage"]);
  });

  it("잠긴 절이 하나여도 남은 절의 이력이 기준선을 갱신한다(수렴)", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "gqa", 1);
    await seedSection(db, "method", m.id, "definition", { text: "내가 쓴 정의", locked: true, actor: "user" });

    await ingestPassD(db, await targetOf(db, "gqa"), BOTH_NO_CHANGE);

    expect(await selectEnrichTargets(db, 10)).toEqual([]);
  });

  it("두 절이 다 잠기면 인입은 아무것도 남기지 않는다 — 그 수렴은 게이트가 책임진다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "sdpa", 1);
    await seedSection(db, "method", m.id, "definition", { text: "내 정의", locked: true, actor: "user" });
    await seedSection(db, "method", m.id, "usage", { text: "내 쓰임", locked: true, actor: "user" });

    // ① 게이트가 애초에 이 엔티티를 후보로 내지 않는다(전 절 잠김 제외 — enrich-targets.ts).
    expect(await selectEnrichTargets(db, 10)).toEqual([]);

    // ② 그래서 인입은 불릴 일이 없지만, 불려도 절·이력을 건드리지 않는다. 이력이 없으니 기준선도
    //    갱신되지 않는데, 그것이 무한 재선정이 되지 않는 이유가 바로 ①이다(둘이 맞물려야 수렴한다).
    const r = await ingestPassD(db, await handMadeTarget(db, "method", m), BOTH_NO_CHANGE);

    expect(r).toEqual({ created: 0, updated: 0, noChange: 0, skippedLocked: 2 });
    expect(await revisionsOf(db)).toEqual([]);
    expect((await sectionOf(db, "method", m.id, "definition")).text).toBe("내 정의");
    expect(await selectEnrichTargets(db, 10)).toEqual([]);
  });
});
