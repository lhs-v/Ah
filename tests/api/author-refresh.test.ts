/**
 * POST /api/authors/[id]/refresh — 프로필 갱신 요청(저자 스펙 §7 · §11 (15)). 버튼 = 플래그
 * (profile_refresh_requested_at) + 잡 수동 요청(job_policy verify.author). 검증: uuid → 존재 → identity_checked_at NOT NULL
 * (아니면 409 "최초 검증 대기"). 응답 warning은 그 잡을 받을 공급자가 없을 때만(주 공급자 한도 정지 ∧ 폴백도 막힘 — 실행 구조 리뉴얼 Task 10).
 * queue-state-route 문법 동형 — 라우트가 아니라 logic(requestProfileRefresh·cancelProfileRefresh)을 PGlite로.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, jobPolicy } from "@/db/schema";
import { pauseProvider } from "@/jobs/policy";
import { AMBIGUOUS_BLOCKED_ERROR, requestProfileRefresh, cancelProfileRefresh } from "@/app/api/authors/[id]/refresh/logic";
import { PROVIDER_PAUSED_WARNING } from "@/app/api/authors/[id]/author-identity";

const NIL = "00000000-0000-0000-0000-000000000000";
const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

async function seedAuthor(db: TestDb, opts: { checked?: boolean; attempts?: number; verdict?: "confirmed" | "ambiguous" } = {}) {
  const [a] = await db.insert(authors).values({
    name: "Ilya Sutskever", slug: "ilya-sutskever", s2AuthorId: "1701686",
    identityCheckedAt: opts.checked === false ? null : at(1),
    identityVerdict: opts.verdict ?? null,
    verifyAttempts: opts.attempts ?? 0,
  }).returning();
  return a;
}

async function authorRow(db: TestDb, id: string) {
  const [row] = await db.select().from(authors).where(eq(authors.id, id));
  return row;
}

/** 잡 verify.author의 정책 행 — 수동 요청 표지(manual_requested_at)가 사는 곳. 요청 전엔 행이 없다(upsert로 생긴다). */
async function manualRow(db: TestDb) {
  const [row] = await db.select().from(jobPolicy).where(eq(jobPolicy.jobId, "verify.author"));
  return row;
}

describe("requestProfileRefresh — 버튼 = 플래그 + 잡 수동 요청(verify.author)", () => {
  it("uuid 형식이 아니면 404 — DB에 묻기 전에 끊는다", async () => {
    const db = await createTestDb();
    const r = await requestProfileRefresh(db, "abc");
    expect(r).toEqual({ ok: false, status: 404, error: "not_found" }); // 경로 id 형식 오류 = 404(감사 A74 판정 — 전엔 400)
  });

  it("없는 저자는 404", async () => {
    const db = await createTestDb();
    const r = await requestProfileRefresh(db, NIL);
    expect(r).toEqual({ ok: false, status: 404, error: "not_found", message: "해당 저자가 없습니다" });
  });

  it("identity_checked_at이 null이면 409 '최초 검증 대기' — 플래그·정책 모두 무쓰기", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, { checked: false });
    const r = await requestProfileRefresh(db, a.id);
    expect(r.ok).toBe(false);
    expect((r as { ok: false; status: number; error: string }).status).toBe(409);
    expect((r as { ok: false; error: string }).error).toContain("최초 검증 대기");
    expect((await authorRow(db, a.id)).profileRefreshRequestedAt).toBeNull();
    // 잡 정책 행은 생기지도 않는다(requestJobRun은 행을 만든다 — 호출되지 않았다는 증거).
    expect(await manualRow(db)).toBeUndefined();
  });

  it("🔴 identity_verdict ambiguous면 409 — 정체성 미확정 저자는 갱신 경로가 닫힌다(무쓰기·정책 무접촉)", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, { verdict: "ambiguous" }); // 마커는 섰다(최초 검증은 끝났다)
    const r = await requestProfileRefresh(db, a.id);
    expect(r).toEqual({ ok: false, status: 409, error: AMBIGUOUS_BLOCKED_ERROR });
    // 탈출구 셋(확정 — 인박스·저자 페이지 [맞다] · S2 id 지정 · 재검증) — 화면 상태기 AMBIGUOUS_BLOCKED_TEXT와 같은 말.
    expect(AMBIGUOUS_BLOCKED_ERROR).toContain("이 프로필로 확정·S2 id 지정·재검증 중 하나 먼저");
    expect((await authorRow(db, a.id)).profileRefreshRequestedAt).toBeNull();
    expect(await manualRow(db)).toBeUndefined(); // 잡 정책 행조차 생기지 않는다
  });

  it("정상: requested_at 세팅·verify_attempts 0 리셋·수동 요청 표지 · 공급자 정상이면 warning 키 없음", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db, { attempts: 3 }); // 3회 실패 뒤 버튼 = 리셋(스펙 §4.7)
    const r = await requestProfileRefresh(db, a.id);
    expect(r).toEqual({ ok: true });
    expect("warning" in r).toBe(false);
    const row = await authorRow(db, a.id);
    expect(row.profileRefreshRequestedAt).toBeInstanceOf(Date);
    expect(row.verifyAttempts).toBe(0);
    expect(row.identityCheckedAt).toEqual(at(1)); // 마커 유지 — 갱신은 최초 버킷과 무관
    expect((await manualRow(db)).manualRequestedAt).toBeInstanceOf(Date);
  });

  it("주 공급자(claude)만 정지 · 폴백(codex)이 살아 있으면 정지 아님 — warning 키 없음(데몬이 codex로 돈다)", async () => {
    const db = await createTestDb();
    await pauseProvider(db, "claude", new Date(Date.now() + 3_600_000)); // 전역 기본 fallback=true
    const a = await seedAuthor(db);
    expect(await requestProfileRefresh(db, a.id)).toEqual({ ok: true });
    expect((await manualRow(db)).manualRequestedAt).toBeInstanceOf(Date);
  });

  it("받을 공급자가 없으면(claude·codex 둘 다 정지) warning — 요청 자체는 선다(재개되면 돈다)", async () => {
    const db = await createTestDb();
    const until = new Date(Date.now() + 3_600_000);
    await pauseProvider(db, "claude", until);
    await pauseProvider(db, "codex", until);
    const a = await seedAuthor(db);
    const r = await requestProfileRefresh(db, a.id);
    expect(r).toEqual({ ok: true, warning: PROVIDER_PAUSED_WARNING });
    expect((await manualRow(db)).manualRequestedAt).toBeInstanceOf(Date);
  });

  it("두 번 눌러도 멱등 — requested_at은 최신 시각으로 갱신될 뿐 오류가 아니다", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    expect((await requestProfileRefresh(db, a.id)).ok).toBe(true);
    expect((await requestProfileRefresh(db, a.id)).ok).toBe(true);
    expect((await authorRow(db, a.id)).profileRefreshRequestedAt).toBeInstanceOf(Date);
  });
});

describe("cancelProfileRefresh — 페이지 상태기 requested의 '요청 취소'(스펙 §7)", () => {
  it("requested_at을 null로 내린다 · 수동 요청 표지는 건드리지 않는다(지우는 것은 데몬 몫)", async () => {
    const db = await createTestDb();
    const a = await seedAuthor(db);
    await requestProfileRefresh(db, a.id);
    const r = await cancelProfileRefresh(db, a.id);
    expect(r).toEqual({ ok: true });
    expect((await authorRow(db, a.id)).profileRefreshRequestedAt).toBeNull();
    expect((await manualRow(db)).manualRequestedAt).toBeInstanceOf(Date); // 취소는 표지를 안 거둔다(데몬이 1단위 돌고 지운다)
  });

  it("uuid 아님 400 · 없는 저자 404", async () => {
    const db = await createTestDb();
    expect((await cancelProfileRefresh(db, "x")).ok).toBe(false);
    const r = await cancelProfileRefresh(db, NIL);
    expect(r).toEqual({ ok: false, status: 404, error: "not_found", message: "해당 저자가 없습니다" });
  });
});
