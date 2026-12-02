/**
 * TDD tests: classify/section-write.ts (저자 사이클 T4 — Pass D 절 루프의 공용 추출)
 *
 * 이 파일이 지키는 것은 **호출자가 달라도 절 규칙은 하나**라는 사실이다. 규칙 본체(create/update/no_change·
 * 본문 동일·단일 출구·원자성·수렴)는 첫 호출자의 테스트(tests/notes/ingest-enrich.test.ts 33건 — 이 추출에서
 * 바이트 불변)가 이미 전부 지키고 있으므로, 여기서는 둘째 호출자(저자 검증기 — 스펙 §4.5)의 kind로
 *   ① 함수가 호출자의 스냅샷이 아니라 **넘겨받은 tx로 절을 재독**해 잠금을 집행하는가(저장 경쟁 창 2건 복제 —
 *      스펙 §11 (10). 저자 검증기의 프롬프트는 회차 시작 시점의 절로 만들어지고, 그 뒤 창에서 사용자가 프로필 절을
 *      직접 써서 잠글 수 있다 — 결정 8 "잠긴 절은 버튼 갱신도 스킵"의 집행 지점이 바로 이 재독이다)
 *   ② 호출자가 넘긴 재료 셋(reviewedPaperIds·version·sourcePaperId)이 그대로 이력·절에 실리는가
 * 만 본다. 저자 kind인 이유: author는 Pass D 경로가 **없어**(ENRICH_SCHEDULE on_demand — 스펙 §6) ingestEnrich를
 * 거치지 않고 절을 쓰는 첫 kind다 — 이 함수의 존재 이유 그 자체다.
 */
import { describe, it, expect } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, papers, entitySections, entityRevisions } from "@/db/schema";
import type { SectionKey } from "@/classify/entity-description";
import { applySectionProposals, type SectionWriteTally } from "@/classify/section-write";

const OLD_AT = new Date("2026-01-01T00:00:00Z");
const LOCKED_AT = new Date("2026-08-07T00:00:00Z");

/**
 * 저자 검증기의 재료 셋(스펙 §4.5 — reviewedPaperIds: libraryPaperIds · version: AUTHOR_PROFILE_VERSION ·
 * sourcePaperId: null). version 문자열은 T5의 상수와 같은 값이지만 **import하지 않는다** — 이 테스트는 T5 이전에
 * 서야 하고, 이 함수는 버전 문자열의 뜻을 모른다(그대로 싣는 것만이 계약).
 */
const AUTHOR_OPTS = { reviewedPaperIds: [] as string[], version: "ap1", sourcePaperId: null };

/** 기대 집계(ingest-enrich.test.ts의 counts 헬퍼와 같은 이유 — 0인 칸을 일일이 적지 않되 검사는 전 칸). */
function counts(over: Partial<SectionWriteTally>): SectionWriteTally {
  return { created: 0, updated: 0, noChange: 0, notFound: 0, unparsed: 0, identical: 0, skippedLocked: 0, ...over };
}

/** 저자 행 하나 — T1의 slug NOT NULL을 채운다. 논문 링크는 필요 없다(이 함수는 게이트를 거치지 않는다). */
async function seedAuthor(db: TestDb, name: string, slug: string) {
  const [a] = await db.insert(authors).values({ name, slug }).returning();
  return a;
}

/** 저자 절 하나. `updatedAt`을 과거로 못박아 "덮이지 않았다"를 시각으로도 볼 수 있게 한다. */
async function seedSection(
  db: TestDb, entityId: string, key: SectionKey,
  opts: { text: string; locked?: boolean; actor?: "llm" | "user"; version?: string | null },
) {
  await db.insert(entitySections).values({
    entityKind: "author", entityId, sectionKey: key, text: opts.text,
    actor: opts.actor ?? "llm",
    lockedAt: opts.locked ? LOCKED_AT : null,
    passDVersion: opts.version === undefined ? "ap0-old" : opts.version,
    updatedAt: OLD_AT,
  });
}

async function sectionOf(db: TestDb, entityId: string, key: SectionKey) {
  const [row] = await db.select().from(entitySections).where(and(
    eq(entitySections.entityKind, "author"),
    eq(entitySections.entityId, entityId),
    eq(entitySections.sectionKey, key),
  ));
  return row;
}

/** 이력 전량을 절 키 순으로(같은 tx라 createdAt이 같을 수 있다 — ingest-enrich.test.ts revisionsOf 동형). */
async function revisionsOf(db: TestDb) {
  const rows = await db.select().from(entityRevisions);
  return rows.sort((a, b) => (a.sectionKey < b.sectionKey ? -1 : a.sectionKey > b.sectionKey ? 1 : 0));
}

describe("applySectionProposals — 저장 경쟁 창(저자 kind — 호출자 스냅샷이 아니라 tx 재독)", () => {
  it("🔴 호출 직전 사용자가 만들어 잠근 절(호출자 스냅샷엔 없던 절)을 덮지 않는다 — 절·이력 무기록", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, "Ilya Sutskever", "ilya-sutskever");
    // 호출자(저자 검증기)의 프롬프트는 회차 시작 시점의 절로 만들어졌다 — 그때 definition은 없었다.
    // 창: 사용자가 프로필 절을 직접 써서 잠갔다(section-editor 저장 = 잠금 — actor user·passDVersion null).
    await seedSection(db, a.id, "definition", {
      text: "창에서 쓴 내 프로필", locked: true, actor: "user", version: null,
    });

    const tally = await db.transaction((tx) => applySectionProposals(
      tx, { kind: "author", id: a.id },
      { definition: { text: "낡은 스냅샷으로 덮어쓰기", reason: "경쟁" }, usage: "no_change" },
      AUTHOR_OPTS,
    ));

    // 스냅샷 판정이면 created 1이 되고 사용자 본문이 사라진다(before null — 복구 원본도 없다).
    expect(tally).toEqual(counts({ noChange: 1, skippedLocked: 1 }));
    const sec = await sectionOf(db, a.id, "definition");
    expect(sec.text).toBe("창에서 쓴 내 프로필");
    expect(sec.actor).toBe("user");
    expect(sec.lockedAt).not.toBeNull();
    expect(sec.updatedAt.getTime()).toBe(OLD_AT.getTime());
    // 잠긴 절은 검토하지 않았으므로 그 절의 이력도 없다(usage의 no_change 1행만).
    expect((await revisionsOf(db)).map((x) => x.sectionKey)).toEqual(["usage"]);
  });

  it("LLM이 만든 절이 창에서 잠겨도 같다 — 갱신 갈래도 재독 값으로 판정한다", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, "Naman Goyal", "naman-goyal");
    // 스냅샷 시점: 최초 프로필(LLM)이 있고 잠기지 않았다.
    await seedSection(db, a.id, "definition", { text: "LLM 첫 프로필" });
    // 창: 사용자가 본문을 고쳐 저장(=잠금)했다.
    await db.update(entitySections).set({
      text: "창에서 고친 내 프로필", actor: "user", lockedAt: LOCKED_AT, passDVersion: null,
    }).where(and(
      eq(entitySections.entityKind, "author"),
      eq(entitySections.entityId, a.id),
      eq(entitySections.sectionKey, "definition"),
    ));

    const tally = await db.transaction((tx) => applySectionProposals(
      tx, { kind: "author", id: a.id },
      { definition: { text: "갱신 시도", reason: "경쟁" }, usage: "no_change" },
      AUTHOR_OPTS,
    ));

    expect(tally).toEqual(counts({ noChange: 1, skippedLocked: 1 }));
    expect((await sectionOf(db, a.id, "definition")).text).toBe("창에서 고친 내 프로필");
    expect((await revisionsOf(db)).map((x) => x.sectionKey)).toEqual(["usage"]);
  });

  it("키가 없는 절은 행도 집계도 남기지 않는다(Partial — 저자 ambiguous 갈래가 usage만 넘긴다)", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(authors).values({ name: "A", slug: "a" }).returning();
    const tally = await db.transaction((tx) => applySectionProposals(
      tx, { kind: "author", id: a.id }, { usage: { text: "서재 궤적", reason: "r" } },
      { reviewedPaperIds: [], version: "ap1", sourcePaperId: null },
    ));
    expect(tally).toMatchObject({ created: 1, skippedLocked: 0, unparsed: 0, noChange: 0 });
    const revs = await db.select().from(entityRevisions).where(eq(entityRevisions.entityId, a.id));
    expect(revs.map((r) => r.sectionKey)).toEqual(["usage"]); // definition 행 없음
  });
});

describe("applySectionProposals — 호출자 재료 셋", () => {
  it("reviewedPaperIds·version·sourcePaperId가 호출자 값 그대로 이력에 실리고, 만든 절의 passDVersion도 version이다", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, "Kaiming He", "kaiming-he");
    // 서재 논문 2편 — 저자 apply는 libraryPaperIds를 기준선으로 넘긴다(스펙 §4.5). 링크 테이블은 필요 없다
    // (jsonb 값이지 FK가 아니다 — 여기 계약은 "넘긴 값이 그대로 실린다"뿐).
    const ids = (await db.insert(papers).values([{ title: "p0" }, { title: "p1" }]).returning())
      .map((p) => p.id).sort();

    const tally = await db.transaction((tx) => applySectionProposals(
      tx, { kind: "author", id: a.id },
      // usage null = 판정 없음(저자 파서의 PII 게이트가 그 절만 null로 착지시킨 형태) — unparsed로 세고 이력은 남는다.
      { definition: { text: "누구인가 본문", reason: "첫 프로필" }, usage: null },
      { reviewedPaperIds: ids, version: "ap1", sourcePaperId: null },
    ));

    expect(tally).toEqual(counts({ created: 1, unparsed: 1 }));
    const sec = await sectionOf(db, a.id, "definition");
    expect(sec.entityKind).toBe("author");
    expect(sec.actor).toBe("llm");
    expect(sec.lockedAt).toBeNull();
    expect(sec.passDVersion).toBe("ap1");

    const revs = await revisionsOf(db);
    expect(revs.map((x) => [x.sectionKey, x.action])).toEqual([["definition", "create"], ["usage", "no_change"]]);
    for (const rev of revs) {
      expect(rev.entityKind).toBe("author");
      expect(rev.reviewedPaperIds).toEqual(ids);
      expect(rev.passDVersion).toBe("ap1");
      expect(rev.sourcePaperId).toBeNull();
      expect(rev.actor).toBe("llm");
    }
    expect(revs[0].after).toBe("누구인가 본문");
    expect(revs[0].reason).toBe("첫 프로필");
    expect(revs[1].after).toBeNull();
    expect(revs[1].reason).toBeNull();
  });
});

describe("applySectionProposals — 언어 문턱(2026-11-26 — 노트와 같은 검사 notes/language.ts)", () => {
  it("한국어가 아닌 제안(일본어·중국어)은 판정 없음(null)과 같은 갈래 — 저장하지 않고 unparsed로 세며 이력은 no_change로 남는다(기준선은 나아간다) · 옛 본문 그대로", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, "Wei Li", "wei-li");
    await seedSection(db, a.id, "definition", { text: "옛 한국어 소개." });
    const tally = await db.transaction((tx) => applySectionProposals(
      tx, { kind: "author", id: a.id },
      {
        definition: { text: "Wei Li 是一位研究 speaker diarization 的研究人员，主要关注会议场景中的说话人分离与识别问题。", reason: "r" },
        usage: { text: "서재에서 Wei Li는 speaker diarization 논문 3편에 저자로 적혔다.", reason: "r" },
      },
      AUTHOR_OPTS,
    ));
    expect(tally).toEqual(counts({ created: 1, unparsed: 1 }));
    expect((await sectionOf(db, a.id, "definition")).text).toBe("옛 한국어 소개.");
    const revs = await revisionsOf(db);
    expect(revs.map((x) => [x.sectionKey, x.action])).toEqual([["definition", "no_change"], ["usage", "create"]]);
  });
});
