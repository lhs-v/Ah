/**
 * 여정 §4.B [맞음] — POST /api/papers/[id]/meta-confirm. 제목 검색으로 붙은 메타만 확인 대상이고,
 * 확인은 meta_confirmed_at 한 칸이다(§10). 404/409 규약은 authors/[id]/refresh/logic.ts 관례를 따른다:
 * 존재 → 이미 처리 → 대상 아님 순으로 거르고, 마지막은 가드 UPDATE로 경합을 닫는다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import {
  confirmPaperMeta, META_ALREADY_CONFIRMED_ERROR, META_NOT_CONFIRMABLE_ERROR,
} from "@/app/api/papers/[id]/meta-confirm/logic";

describe("confirmPaperMeta", () => {
  it("title_match ∧ 미확인이면 meta_confirmed_at을 채운다", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ status: "ready", metaSource: "title_match", metaConfirmedAt: null })
      .returning();

    const result = await confirmPaperMeta(db, p.id);

    expect(result).toEqual({ ok: true });
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.metaConfirmedAt).not.toBeNull();
  });

  it("이미 확인된 논문은 409(카드가 두 번 눌린 경우)", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ status: "ready", metaSource: "title_match", metaConfirmedAt: new Date() })
      .returning();

    const result = await confirmPaperMeta(db, p.id);

    expect(result).toEqual({ ok: false, status: 409, error: META_ALREADY_CONFIRMED_ERROR });
  });

  it("arxiv_id 경로는 확인 대상이 아니다 — 409(무음 경로·D3)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ status: "ready", metaSource: "arxiv_id" }).returning();
    const result = await confirmPaperMeta(db, p.id);
    expect(result).toEqual({ ok: false, status: 409, error: META_NOT_CONFIRMABLE_ERROR });
  });

  it("meta_source null(구 데이터·흡수)도 409", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ status: "ready" }).returning();
    const result = await confirmPaperMeta(db, p.id);
    expect((result as { ok: false; status: number }).status).toBe(409);
  });

  it("override 래치(manual ∧ 미확인)를 바깥에서 소진시킬 수 없다 — 409", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ status: "processing", metaSource: "manual", metaConfirmedAt: null })
      .returning();

    const result = await confirmPaperMeta(db, p.id);

    expect((result as { ok: false; status: number }).status).toBe(409);
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.metaConfirmedAt).toBeNull(); // 래치 살아 있음 — 재해소가 계속 힌트 우선이다
  });

  it("없는 논문 → 404", async () => {
    const db = await createTestDb();
    const result = await confirmPaperMeta(db, "00000000-0000-0000-0000-000000000000");
    expect(result).toEqual({ ok: false, status: 404, error: "not_found", message: "논문 없음" }); // 오류 계약(감사 B6)
  });
});
