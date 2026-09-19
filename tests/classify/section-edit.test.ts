/**
 * TDD tests: classify/section-edit.ts (Pass D 프런트 Task 3 — 사용자 절 편집·잠금)
 *
 * 이 계층이 지키는 계약은 셋이다:
 *   ① **저장이 곧 잠금이다**(§6): 절 upsert(actor 'user'·lockedAt now) + user_edit 이력 1행이
 *      한 트랜잭션이다 — 절만 남으면 페이지는 바뀌었는데 이력이 그 사실을 모르고, 이력만 남으면
 *      "내가 수정"이 거짓이 된다(ingestEnrich의 원자성과 같은 논리, 방향만 반대).
 *   ② **passDVersion은 null로 덮는다**: 그 컬럼의 뜻은 "이 텍스트를 만든 버전"(schema.ts 주석)인데,
 *      사용자가 다시 쓴 텍스트는 어떤 Pass D 버전의 산출도 아니다. 기존 LLM 값이 남으면 거짓이 된다.
 *   ③ **user 이력 행은 없던 사실을 만들지 않는다**: passDVersion null·reviewedPaperIds [] —
 *      이력 계층(entity-history.ts)이 user 행을 기준선으로 삼지 않는 것이 이 값에 걸려 있다
 *      (reviewedPaperIds []를 기준선으로 쓰면 링크 전량이 새 논문으로 오판된다).
 */
import { describe, it, expect } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb, seedMinimalNote, type TestDb } from "../helpers/db";
import {
  papers, methods, tasks, benchmarks, paperMethods, entitySections, entityRevisions,
} from "@/db/schema";
import type { EntityKind, SectionKey } from "@/classify/entity-description";
import { loadEntityHistory } from "@/classify/entity-history";
import { saveUserSection, unlockSection } from "@/classify/section-edit";

const OLD_AT = new Date("2026-01-01T00:00:00Z");

async function seedMethod(db: TestDb, slug: string) {
  const [m] = await db.insert(methods).values({ name: slug, slug }).returning();
  return m;
}

/** 기존 LLM 절 하나. passDVersion·updatedAt을 못박아 "null로 덮였는가"·"전진했는가"를 볼 수 있게 한다. */
async function seedLlmSection(db: TestDb, entityId: string, key: SectionKey, text: string) {
  await db.insert(entitySections).values({
    entityKind: "method", entityId, sectionKey: key, text,
    actor: "llm", lockedAt: null, passDVersion: "d-old", updatedAt: OLD_AT,
  });
}

async function sectionOf(db: TestDb, kind: EntityKind, entityId: string, key: SectionKey) {
  const [row] = await db.select().from(entitySections).where(and(
    eq(entitySections.entityKind, kind),
    eq(entitySections.entityId, entityId),
    eq(entitySections.sectionKey, key),
  ));
  return row;
}

describe("saveUserSection — 저장이 곧 잠금", () => {
  it("절 upsert(actor user·lockedAt 세팅·passDVersion null로 덮임) + user_edit 이력 1행", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "flash-attention");
    await seedLlmSection(db, m.id, "definition", "LLM이 쓴 정의");

    const r = await saveUserSection(db, "method", m.id, "definition", "내가 다시 쓴 정의");

    expect(r).toEqual({ ok: true });
    const sec = await sectionOf(db, "method", m.id, "definition");
    expect(sec.text).toBe("내가 다시 쓴 정의");
    expect(sec.actor).toBe("user");
    expect(sec.lockedAt).not.toBeNull();
    // 기존 LLM 값("d-old")이 남으면 "이 텍스트를 만든 버전"이 거짓이 된다 — 명시적 null 덮기가 계약이다.
    expect(sec.passDVersion).toBeNull();
    // defaultNow()는 insert 전용 — upsert에서 손으로 채우지 않으면 옛 값이 남는다(리포 알려진 함정).
    expect(sec.updatedAt.getTime()).toBeGreaterThan(OLD_AT.getTime());

    const revs = await db.select().from(entityRevisions);
    expect(revs).toHaveLength(1);
    expect(revs[0]).toMatchObject({
      entityKind: "method", entityId: m.id, sectionKey: "definition",
      action: "user_edit", actor: "user",
      before: "LLM이 쓴 정의", after: "내가 다시 쓴 정의",
      reason: null, sourcePaperId: null,
      // user 행 계약(schema.ts): 없던 사실을 만들어 채우지 않는다 — 이력 계층이 이 값에 기대
      // user 행을 기준선에서 배제한다.
      passDVersion: null, reviewedPaperIds: [],
    });
  });

  it("없던 절에 저장해도 action은 user_edit·before null — 사용자 행위는 한 가지 이름", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "adamw");

    const r = await saveUserSection(db, "method", m.id, "definition", "첫 사용자 정의");

    expect(r).toEqual({ ok: true });
    const sec = await sectionOf(db, "method", m.id, "definition");
    expect(sec.text).toBe("첫 사용자 정의");
    expect(sec.actor).toBe("user");
    expect(sec.lockedAt).not.toBeNull();
    expect(sec.passDVersion).toBeNull();

    const revs = await db.select().from(entityRevisions);
    expect(revs).toHaveLength(1);
    // create가 아니다 — create는 "LLM이 처음 만들었다"의 이름이고, 사용자 저장은 절이 있었든
    // 없었든 user_edit 하나다(있고 없음은 before의 null 여부가 이미 말한다).
    expect(revs[0].action).toBe("user_edit");
    expect(revs[0].before).toBeNull();
    expect(revs[0].after).toBe("첫 사용자 정의");
  });

  it("저장과 이력은 한 트랜잭션 — 이력 insert가 깨지면 절도 남지 않는다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "atomic-edit");
    // 실패 주입: user_edit 이력 insert만 깨뜨린다(ingest-enrich.test.ts의 CHECK 제약 선례).
    // sql.raw인 이유도 같다 — DDL은 바인드 파라미터를 못 받는다.
    await db.execute(
      sql.raw(`alter table entity_revisions add constraint probe_break_user_edit check (action <> 'user_edit')`),
    );

    await expect(saveUserSection(db, "method", m.id, "definition", "남으면 안 되는 본문")).rejects.toThrow();

    // 절만 남는 것이 최악이다 — 페이지는 "내가 수정"으로 바뀌었는데 이력에는 그 흔적이 없다.
    expect(await db.select().from(entitySections)).toEqual([]);
    expect(await db.select().from(entityRevisions)).toEqual([]);
  });

  it("빈 본문(공백뿐 포함)은 거부한다 — 절을 지우고 싶은 것과 잠그고 싶은 것은 다른 행위", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "empty-guard");
    await seedLlmSection(db, m.id, "definition", "지워지면 안 되는 본문");

    for (const bad of ["", "   ", "\n\t "]) {
      const r = await saveUserSection(db, "method", m.id, "definition", bad);
      expect(r.ok).toBe(false);
    }
    // 거부는 아무것도 남기지 않는다 — 절도 이력도 그대로다.
    expect((await sectionOf(db, "method", m.id, "definition")).text).toBe("지워지면 안 되는 본문");
    expect(await db.select().from(entityRevisions)).toEqual([]);
  });
});

describe("unlockSection — lockedAt만 지운다", () => {
  it("본문·actor·이력 불변, lockedAt만 null — 내용이 안 바뀌었으니 이력 행도 없다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "unlock-me");
    await saveUserSection(db, "method", m.id, "definition", "내 정의");
    const before = await sectionOf(db, "method", m.id, "definition");
    expect(before.lockedAt).not.toBeNull();
    const revCountBefore = (await db.select().from(entityRevisions)).length;

    const r = await unlockSection(db, "method", m.id, "definition");

    expect(r).toEqual({ ok: true });
    const after = await sectionOf(db, "method", m.id, "definition");
    expect(after.lockedAt).toBeNull();
    // 스키마 주석이 예비한 그 상태다: actor='user'인데 lockedAt=null — 게이트 판정은 lockedAt만 본다.
    expect(after.text).toBe("내 정의");
    expect(after.actor).toBe("user");
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
    expect((await db.select().from(entityRevisions)).length).toBe(revCountBefore);
  });

  it("절이 없으면 {ok:false} — 지울 잠금이 없다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "no-section");

    const r = await unlockSection(db, "method", m.id, "definition");
    expect(r.ok).toBe(false);
  });

  it("두 절이 잠겨 있어도 지정한 절만 풀린다 — 다른 절의 잠금은 그대로", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "unlock-scope");
    await saveUserSection(db, "method", m.id, "definition", "내 정의");
    await saveUserSection(db, "method", m.id, "usage", "내 쓰임");

    const r = await unlockSection(db, "method", m.id, "definition");

    expect(r).toEqual({ ok: true });
    expect((await sectionOf(db, "method", m.id, "definition")).lockedAt).toBeNull();
    // sectionKey 조건이 where에서 빠지면 여기가 빨개진다 — 절 1개 시드만으로는 못 잡는 구멍(무력화 실측).
    expect((await sectionOf(db, "method", m.id, "usage")).lockedAt).not.toBeNull();
  });
});

describe("존재하지 않는 엔티티 — 유령 절·이력을 만들지 않는다", () => {
  // entity_sections는 다형이라 FK가 없다 — "참조 무결성은 애플리케이션 층에 있다"
  // (entity-description.ts 도크)는 계약에서, 쓰기 경로가 dangling 행을 만들면 그 층의 약속 위반이다.
  const GHOST = "00000000-0000-4000-8000-00000000dead";

  it("없는 uuid로 저장하면 {ok:false} — 절도 이력도 생기지 않는다", async () => {
    const db = await createTestDb();

    const r = await saveUserSection(db, "method", GHOST, "definition", "유령 본문");

    expect(r.ok).toBe(false);
    expect(await db.select().from(entitySections)).toEqual([]);
    expect(await db.select().from(entityRevisions)).toEqual([]);
  });

  it("kind가 어긋나도 유령이다 — task의 uuid에 kind=method로 저장은 거부", async () => {
    const db = await createTestDb();
    const [t] = await db.insert(tasks).values({ name: "t", slug: "t-kind" }).returning();

    const r = await saveUserSection(db, "method", t.id, "definition", "kind 어긋난 본문");

    expect(r.ok).toBe(false);
    expect(await db.select().from(entitySections)).toEqual([]);
  });

  it("없는 uuid에 unlock도 {ok:false}", async () => {
    const db = await createTestDb();
    const r = await unlockSection(db, "method", GHOST, "definition");
    expect(r.ok).toBe(false);
  });
});

// ── benchmark — 세 번째 갈래(벤치마크 엔티티 플랜 Task 3) ────────────────────────
// entityExists가 benchmarks를 조회하고, NOT_FOUND 라벨이 kind별 명사로 정직해야 한다 —
// Task 1 리뷰가 찾은 구멍: 이분 폴백이 benchmark 유령에 "해당 분야가 없습니다"를 냈다.
describe("benchmark — 절 저장·잠금·해제 동형", () => {
  const GHOST = "00000000-0000-4000-8000-00000000dead";

  it("benchmark 절 저장·잠금·해제가 동작하고 유령 id는 '해당 벤치마크가 없습니다'", async () => {
    const db = await createTestDb();
    const [b] = await db.insert(benchmarks)
      .values({ name: "AIME 2024", slug: "aime-2024", origin: "cwc" }).returning();

    // 저장이 곧 잠금(§6) — 개념과 같은 계약이 세 번째 kind에도 걸린다.
    const r = await saveUserSection(db, "benchmark", b.id, "definition", "내가 쓴 벤치마크 정의");
    expect(r).toEqual({ ok: true });
    const sec = await sectionOf(db, "benchmark", b.id, "definition");
    expect(sec.text).toBe("내가 쓴 벤치마크 정의");
    expect(sec.actor).toBe("user");
    expect(sec.lockedAt).not.toBeNull();
    expect(sec.passDVersion).toBeNull();
    const revs = await db.select().from(entityRevisions);
    expect(revs).toHaveLength(1);
    expect(revs[0]).toMatchObject({ entityKind: "benchmark", entityId: b.id, action: "user_edit" });

    // 해제 — lockedAt만 null, 이력 불변.
    expect(await unlockSection(db, "benchmark", b.id, "definition")).toEqual({ ok: true });
    expect((await sectionOf(db, "benchmark", b.id, "definition")).lockedAt).toBeNull();
    expect(await db.select().from(entityRevisions)).toHaveLength(1);

    // 유령 id — kind에 맞는 명사다("해당 분야가 없습니다"가 아니다). save·unlock 같은 문구.
    expect(await saveUserSection(db, "benchmark", GHOST, "definition", "유령 본문"))
      .toEqual({ ok: false, error: "해당 벤치마크가 없습니다" });
    expect(await unlockSection(db, "benchmark", GHOST, "definition"))
      .toEqual({ ok: false, error: "해당 벤치마크가 없습니다" });
  });

  it("kind가 어긋나면 유령이다 — method의 uuid에 kind=benchmark로 저장은 거부", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "not-a-benchmark");

    const r = await saveUserSection(db, "benchmark", m.id, "definition", "kind 어긋난 본문");
    expect(r).toEqual({ ok: false, error: "해당 벤치마크가 없습니다" });
    expect(await db.select().from(entitySections)).toEqual([]);
  });
});

describe("saveUserSection — 이력 계층과의 맞물림(Task 1 계약)", () => {
  it("저장 후 provenance는 user_edit이고, 잠긴 절이라 updateCandidates에 키가 생긴다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "history-mesh");
    // 링크 ∧ 노트 1편 — 이 절엔 LLM 검토가 없으므로(기준선 ∅) 링크 전부가 후보여야 한다.
    const [p] = await db.insert(papers).values({ title: "링크된 논문" }).returning();
    await seedMinimalNote(db, p.id);
    await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id });

    await saveUserSection(db, "method", m.id, "definition", "내가 만든 정의");

    const v = await loadEntityHistory(db, "method", m.id);
    // provenance: user_edit이 마지막 실제 변경이다(no_change가 아니므로 화면 출처가 된다).
    expect(v.provenance.definition).toMatchObject({
      action: "user_edit", actor: "user", sourcePaperId: null, sourcePaperTitle: null,
    });
    // 저장이 곧 잠금이므로 updateCandidates에 definition 키가 생긴다(키 존재 = 잠김).
    // user_edit 행(reviewedPaperIds [])은 기준선이 아니고 LLM 검토가 없으니 링크 전부가 후보다.
    expect(v.updateCandidates.definition).toEqual([{ paperId: p.id, title: "링크된 논문" }]);
    // history에도 user_edit 1행이 선다.
    expect(v.history.map((h) => h.action)).toEqual(["user_edit"]);
  });
});
