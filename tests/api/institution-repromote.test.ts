/**
 * POST /api/institutions/aliases/repromote { raws[] } — 승격 재시도(기관 스펙 §6 표 4행).
 * source='pending' · verify_attempts 0 · decided_at null로 되돌려 다음 러너 틱의 승격 버킷(§5.2 버킷 1,
 * 술어 `source='pending' ∧ verify_attempts<3`)에 다시 태운다. 쓰임 둘: llm skip 판정 다시 묻기 ·
 * 3회 실패로 기아 상태가 된 raw 재시도.
 * **전부 아니면 전무** — 하나라도 없는 raw가 있으면 404 + missing 목록, 무쓰기(별칭 표가 체크박스로
 * 묶어 보내므로 부분 성공은 "어느 것이 적용됐나"를 화면이 알 수 없다).
 * 재구축은 부르지 않는다(D8 — institution_id 불변이라 매핑이 안 바뀐다).
 */
import { describe, it, expect } from "vitest";
import { inArray } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { institutionAliases, institutions } from "@/db/schema";
import { repromoteAliases } from "@/app/api/institutions/aliases/repromote/logic";

const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

async function seed(db: TestDb) {
  const [i] = await db.insert(institutions).values({ slug: "meta", name: "Meta" }).returning();
  await db.insert(institutionAliases).values([
    { raw: "Meta AI", institutionId: null, source: "llm", verifyAttempts: 3, decidedAt: at(1), layer: "author_affiliation" },
    { raw: "FAIR", institutionId: i.id, source: "manual", verifyAttempts: 0, decidedAt: at(2), layer: "paper_org" },
    { raw: "Untouched", institutionId: i.id, source: "rule", verifyAttempts: 1, decidedAt: at(3), layer: "author_affiliation" },
  ]);
  return i;
}
const rows = async (db: TestDb, raws: string[]) =>
  db.select().from(institutionAliases).where(inArray(institutionAliases.raw, raws));

describe("repromoteAliases", () => {
  it("raws가 배열이 아니거나 비었으면 400 · 빈 문자열 항목도 400(무쓰기)", async () => {
    const db = await createTestDb();
    await seed(db);
    expect(await repromoteAliases(db, null)).toEqual({ ok: false, status: 400, error: "raws는 비어 있지 않은 문자열 배열이어야 합니다" });
    expect((await repromoteAliases(db, [])).ok).toBe(false);
    expect((await repromoteAliases(db, ["Meta AI", ""])).ok).toBe(false);
    expect((await repromoteAliases(db, ["Meta AI", 3])).ok).toBe(false);
    expect((await rows(db, ["Meta AI"]))[0].source).toBe("llm");
  });

  it("없는 raw가 하나라도 있으면 404 + missing 목록 · 있는 것도 안 바뀐다", async () => {
    const db = await createTestDb();
    await seed(db);
    const r = await repromoteAliases(db, ["Meta AI", "없는 표기", "또 없음"]);
    expect(r).toEqual({
      ok: false, status: 404, error: "not_found", message: "없는 별칭이 있습니다: 없는 표기, 또 없음", missing: ["없는 표기", "또 없음"],
    });
    expect((await rows(db, ["Meta AI"]))[0]).toMatchObject({ source: "llm", verifyAttempts: 3 });
  });

  it("정상: source='pending'·attempts 0·decided_at null · institution_id는 유지(대기 중 링크가 끊기지 않는다) · 무관 행 무접촉", async () => {
    const db = await createTestDb();
    const i = await seed(db);
    expect(await repromoteAliases(db, ["Meta AI", "FAIR"])).toEqual({ ok: true, count: 2 });
    const changed = await rows(db, ["Meta AI", "FAIR"]);
    for (const row of changed) {
      expect(row.source).toBe("pending");
      expect(row.verifyAttempts).toBe(0);
      expect(row.decidedAt).toBeNull();
    }
    expect(changed.find((r) => r.raw === "FAIR")!.institutionId).toBe(i.id); // 판정 전까지 링크 유지
    const [untouched] = await rows(db, ["Untouched"]);
    expect(untouched).toMatchObject({ source: "rule", verifyAttempts: 1, decidedAt: at(3) });
  });

  it("중복 raw는 한 번으로 접힌다 · 멱등(두 번 불러도 같은 상태)", async () => {
    const db = await createTestDb();
    await seed(db);
    expect(await repromoteAliases(db, ["Meta AI", "Meta AI"])).toEqual({ ok: true, count: 1 });
    expect(await repromoteAliases(db, ["Meta AI"])).toEqual({ ok: true, count: 1 });
    expect((await rows(db, ["Meta AI"]))[0].source).toBe("pending");
  });
});
