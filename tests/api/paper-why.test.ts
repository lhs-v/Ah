/**
 * PATCH /api/papers/[id]/why(브리프 §5c) — 논문 페이지 헤더의 "왜 보는가" 인라인 편집.
 * 라우트는 얇은 어댑터라 테스트는 로직(updateWhyNote)에 건다(map-status-route.test.ts 관례).
 *   ① 저장·앞뒤 trim·2000자 절단(줄바꿈 보존) ② null = 지움(오류가 아니다) ③ 키 누락·형 불일치 400 ④ 없는 논문 404.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { updateWhyNote } from "@/app/api/papers/[id]/why/logic";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });

const NIL = "00000000-0000-4000-8000-000000000000";

const whyOf = async (id: string) =>
  (await db.select({ whyNote: papers.whyNote }).from(papers).where(eq(papers.id, id)))[0].whyNote;

describe("updateWhyNote", () => {
  it("저장한다 — 앞뒤 trim + 2000자 절단 + 가운데 줄바꿈 보존(저장된 값을 그대로 돌려준다)", async () => {
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    const r = await updateWhyNote(db, p.id, { whyNote: "  장기 기억 축으로 본다  " });
    expect(r).toEqual({ ok: true, whyNote: "장기 기억 축으로 본다" });
    expect(await whyOf(p.id)).toBe("장기 기억 축으로 본다");

    const long = await updateWhyNote(db, p.id, { whyNote: "가".repeat(2001) });
    expect(long.ok && long.whyNote).toHaveLength(2000);

    // 대화 포착이 이어 쓴 두 문단을 사람이 고쳐 저장해도 줄바꿈·뒤 문단이 남는다(스펙 §8 우려)
    const twoParas = `${"가".repeat(250)}\n\n[2026-10-19 대화] ${"나".repeat(250)}`;
    expect(await updateWhyNote(db, p.id, { whyNote: twoParas })).toEqual({ ok: true, whyNote: twoParas });
    expect(await whyOf(p.id)).toBe(twoParas);
  });

  it("null·빈 문자열은 지움이다(오류가 아니다 — 거둔 것도 편집이다)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", whyNote: "예전 이유" }).returning();
    expect(await updateWhyNote(db, p.id, { whyNote: null })).toEqual({ ok: true, whyNote: null });
    expect(await whyOf(p.id)).toBeNull();

    await updateWhyNote(db, p.id, { whyNote: "다시 적음" });
    expect(await updateWhyNote(db, p.id, { whyNote: "   " })).toEqual({ ok: true, whyNote: null });
    expect(await whyOf(p.id)).toBeNull();
  });

  it("키가 없거나 형이 다르면 400 — null은 명시해야 지운다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", whyNote: "예전 이유" }).returning();
    expect(await updateWhyNote(db, p.id, {}))
      .toEqual({ ok: false, status: 400, error: "whyNote가 필요합니다" });
    expect(await updateWhyNote(db, p.id, { whyNote: 42 }))
      .toEqual({ ok: false, status: 400, error: "whyNote는 문자열이거나 null이어야 합니다" });
    expect(await whyOf(p.id)).toBe("예전 이유"); // 실패한 요청은 아무것도 바꾸지 않는다
  });

  it("없는 논문·uuid 아닌 id → 404(DB에 묻기 전에 형식으로 끊는다 — M-3)", async () => {
    expect(await updateWhyNote(db, NIL, { whyNote: "x" }))
      .toEqual({ ok: false, status: 404, error: "not_found", message: "논문 없음" });
    expect(await updateWhyNote(db, "not-a-uuid", { whyNote: "x" }))
      .toEqual({ ok: false, status: 404, error: "not_found", message: "논문 없음" });
  });
});
