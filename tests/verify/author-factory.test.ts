// 저자 검증기 조립·등록(스펙 §4.1·§4.7) — 잡 러너 verify.author(src/jobs/runners/verify.ts — 실 VERIFIER_FACTORIES에서
// 이름으로 고른다)로 훅 두 경로(parse null·apply 예외)를 실DB로 본다. 실 네트워크 0(httpCheck·s2AuthorExists 스텁).
// 반복 단위는 manual(수동 — 단위 억제를 건너 지금 다시)로 돈다: 억제 없이 같은 대상이 다시 뽑히는 조건을 만든다.
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authorIdentityRevisions, authors } from "@/db/schema";
import { createVerifyRunners } from "@/jobs/runners/verify";
import { clearUnitCooldowns } from "@/jobs/runners/cooldown";
import { mkCtx, reply, scriptedLlm } from "../jobs/runners/ctx-fixture";
import { VERIFIER_FACTORIES, type VerifierDeps } from "@/verify/verifier";
import { createAuthorVerifier } from "@/verify/author/factory";
import { selectAuthorTargets, type AuthorTarget } from "@/verify/author/select";
import { allowedToolsFor } from "@/jobs/call-kinds";
import { seedAuthor, snapshotHitting, snapshotOf } from "./author-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); clearUnitCooldowns(); });
const deps: VerifierDeps = { httpCheck: async () => true, s2AuthorExists: async () => true };
/** 실 저자 검증기 러너 — 의존만 스텁. */
const authorRunner = (over: { s2AuthorExists?: (id: string) => Promise<boolean> } = {}) =>
  createVerifyRunners("author", { httpCheck: deps.httpCheck, s2AuthorExists: deps.s2AuthorExists, ...over });
const confirmedJson = JSON.stringify({
  identity: { verdict: "confirmed", s2AuthorId: null, reason: "겹침 3/3", evidence: [] }, canonicalName: null, aliases: [], currentAffiliation: null,
  // 첫 프로필의 빈 칸에는 no_change를 받지 않는다(2026-12-02 — tests/verify/empty-section.test.ts) — 소개는 본문.
  sections: { definition: { text: "정의(출처: S2)", reason: "첫 프로필" } }, links: [],
});

describe("createAuthorVerifier", () => {
  // 어려우면 큰 모델로 다시(2026-11-26 — reports/llm-policy 시험: 빠른 모델과 큰 모델이 갈린 곳 = 신원이 "같은 사람"이 아닌 답 2/11).
  it("escalate = 첫 검증(initial)에서 신원이 '같은 사람'이 아닌 답(다른 사람·애매) — 같은 사람·갱신·지금 소속 회차는 아니다", () => {
    const v = createAuthorVerifier(deps);
    const initial = (verdict: "confirmed" | "mismatch" | "ambiguous") => ({
      mode: "initial" as const, identity: { verdict, s2AuthorId: null, reason: "r", evidence: [] },
      canonicalName: null, aliases: [], currentAffiliation: null, sections: {}, links: null,
    });
    expect(v.escalate(initial("mismatch"))).toBe(true);
    expect(v.escalate(initial("ambiguous"))).toBe(true);
    expect(v.escalate(initial("confirmed"))).toBe(false);
    expect(v.escalate({ mode: "refresh", sections: {}, changes: [], currentAffiliation: null, links: null })).toBe(false);
    expect(v.escalate({ mode: "affiliation", currentAffiliation: null })).toBe(false);
  });

  it("등록: VERIFIER_FACTORIES = [benchmark, author, institution, citation, venue] · name/kindOf(도구)/targetLabel/cardCount/targetNote", async () => {
    expect(VERIFIER_FACTORIES.map((f) => f(deps).name)).toEqual(["benchmark", "author", "institution", "citation", "venue"]);
    const v = createAuthorVerifier(deps);
    await seedAuthor(db, "n", { papers: 4, over: { profileSnapshot: snapshotHitting("n", 4) } });
    const [target] = (await selectAuthorTargets(db, 1)).verify;
    expect(allowedToolsFor(v.kindOf(target))).toEqual(["WebSearch"]); // 도구 정책은 그 대상의 호출 종류가 가진다
    expect(v.targetLabel(target)).toBe("n");
    expect(v.cardCount(target)).toBe(4);
    expect(v.targetNote?.(target)).toBe("initial · 서재 4편 · 스냅샷 있음");
  });

  it("kindOf — 지금 소속만 묻는 회차는 저자 지금 소속 찾기 · 신원·프로필 회차(첫 검증·갱신)는 저자 신원 확인·프로필 — 둘 다 웹 검색", () => {
    const v = createAuthorVerifier(deps);
    const target = (mode: AuthorTarget["mode"]): AuthorTarget => ({
      authorId: "a", slug: "a", name: "A", aliases: [], s2AuthorId: null, mode, libraryPaperIds: [], libraryPaperCount: 0, snapshotPresent: false,
    });
    expect(v.kindOf(target("affiliation"))).toBe("author-affiliation");
    expect(v.kindOf(target("initial"))).toBe("author-identity");
    expect(v.kindOf(target("refresh"))).toBe("author-identity");
    for (const mode of ["initial", "refresh", "affiliation"] as const) expect(allowedToolsFor(v.kindOf(target(mode))), mode).toEqual(["WebSearch"]);
  });

  it("🔴 noteAttempt 경로 1: 파싱 실패 ×3 → verify_attempts 3 → 4회차 select 제외(예산 영구 점유 차단) · vUnparsed 집계", async () => {
    const a = await seedAuthor(db, "flaky", { over: { profileSnapshot: snapshotHitting("flaky", 3) } });
    const r = authorRunner();
    const llm = scriptedLlm(reply("JSON 아님"));
    for (let i = 1; i <= 3; i++) {
      const u = await r.runOne!(mkCtx(db, "verify.author", { callLlm: llm.fn, manual: true }));
      expect(u.counters.vUnparsed).toBe(1);
      expect((await db.select().from(authors).where(eq(authors.id, a.id)))[0].verifyAttempts).toBe(i);
    }
    expect(await r.hasWork(mkCtx(db, "verify.author", { manual: true }))).toBe(0);
    const u = await r.runOne!(mkCtx(db, "verify.author", { callLlm: llm.fn, manual: true }));
    expect(u.unitId).toBe(""); // 빈손 — select가 attempts 상한으로 뺐다
    expect(llm.calls).toHaveLength(3);
    expect((await db.select().from(authors).where(eq(authors.id, a.id)))[0].identityCheckedAt).toBeNull(); // 마커 안 섬
  });

  it("noteAttempt 경로 2: LLM 호출 실패(공급자 고장) ×3 → verify_attempts 그대로 0 · 대상이 탈락하지 않는다(failedV만)", async () => {
    const a = await seedAuthor(db, "down", { over: { profileSnapshot: snapshotHitting("down", 3) } });
    const r = authorRunner();
    for (let i = 1; i <= 3; i++) {
      const u = await r.runOne!(mkCtx(db, "verify.author", { callLlm: async () => { throw new Error("로그인 만료"); }, manual: true }));
      expect(u).toMatchObject({ status: "failed", unitId: "author/down", counters: { failedV: 1 } });
    }
    expect((await db.select().from(authors).where(eq(authors.id, a.id)))[0].verifyAttempts).toBe(0);
    expect((await selectAuthorTargets(db, 5)).verify.map((t) => t.slug)).toEqual(["down"]); // 여전히 대상(hasWork는 단위 억제로 잠시 0)
  });

  it("noteAttempt 경로 2: apply 예외(주입된 s2AuthorExists 스텁이 던짐 — S2 5xx 흉내 + mismatch 후보)도 시도를 안 태운다 · failedV 집계 · 마커 안 섬", async () => {
    // 러너(closeVerifierDeps)는 미주입이면 실 s2AuthorDetails를 닫아 넘기므로 '미주입' 경로는 러너에서 도달 불가·
    // 실 네트워크 금지 — 던지는 스텁을 VerifyRunnerOpts.s2AuthorExists로 명시 주입해 예외 경로를 만든다.
    const a = await seedAuthor(db, "boom", { over: { profileSnapshot: snapshotHitting("boom", 1) } });
    const raw = JSON.stringify({ identity: { verdict: "mismatch", s2AuthorId: "s2-other", reason: "다른 사람", evidence: [] }, sections: {}, links: [] });
    const ctx = mkCtx(db, "verify.author", { callLlm: scriptedLlm(reply(raw)).fn });
    const u = await authorRunner({ s2AuthorExists: async () => { throw new Error("S2 500"); } }).runOne!(ctx);
    expect(u).toMatchObject({ status: "failed", unitId: "author/boom", counters: { failedV: 1 } });
    expect(ctx.logs.some((l) => l.startsWith("실패 author/boom"))).toBe(true);
    const [x] = await db.select().from(authors).where(eq(authors.id, a.id));
    expect(x.verifyAttempts).toBe(0);
    expect(x.identityCheckedAt).toBeNull();
  });

  it("정상 경로: confirmed → vProfiled 1 · 결과 로그에 'initial'·'정체성 confirmed' · parse는 buildPrompt 선행 없이는 null", async () => {
    await seedAuthor(db, "good", { over: { profileSnapshot: snapshotHitting("good", 3) } });
    const ctx = mkCtx(db, "verify.author", { callLlm: scriptedLlm(reply(confirmedJson)).fn });
    const u = await authorRunner().runOne!(ctx);
    expect(u).toMatchObject({ status: "ok", unitId: "author/good", counters: { vProfiled: 1, doneV: 1 } });
    expect(ctx.logs.some((l) => l.includes("완료(Pass V) author/good") && l.includes("initial") && l.includes("정체성 confirmed"))).toBe(true);
    expect(createAuthorVerifier(deps).parse(confirmedJson)).toBeNull();
  });

  it("🔴 지금 소속만 다시 찾기(저자 스펙 §16.6) — 같은 잡·같은 단위: 짧은 프롬프트 한 번 → {currentAffiliation} 답 → 같은 apply 길(awaiting 다시) · 로그 'affiliation'", async () => {
    const a = await seedAuthor(db, "aff-runner", { over: {
      identityCheckedAt: new Date("2026-09-01T00:00:00Z"), identityVerdict: "confirmed", profileSnapshot: snapshotOf(),
      profileRefreshRequestedAt: new Date("2026-11-20T00:00:00Z"),
    } });
    await db.insert(authorIdentityRevisions).values({
      authorId: a.id, action: "profile_set", actor: "llm", createdAt: new Date("2026-11-16T00:00:00Z"),
      evidence: { affiliationCheck: { state: "awaiting", reason: "페이지에서 그 문장을 찾지 못함", proposed: null, previous: "Lab Q", retracted: [], at: "2026-11-16T00:00:00.000Z" } },
    });
    const llm = scriptedLlm(reply(JSON.stringify({ currentAffiliation: null })));
    const ctx = mkCtx(db, "verify.author", { callLlm: llm.fn });
    const u = await authorRunner().runOne!(ctx);
    expect(u).toMatchObject({ status: "ok", unitId: "author/aff-runner", counters: { vProfiled: 1, doneV: 1 } });
    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0].prompt).toContain("지금 소속 하나만");
    expect(llm.calls[0].prompt).not.toContain('"identity"');
    expect(llm.calls[0].allowedTools).toEqual(["WebSearch"]);
    expect(llm.kindsCalled).toEqual(["author-affiliation"]); // 같은 잡이어도 지금 소속 회차는 그 종류의 칸으로 간다
    expect(ctx.logs.some((l) => l.includes("Pass V: author/aff-runner — affiliation"))).toBe(true);
    expect(ctx.logs.some((l) => l.includes("완료(Pass V) author/aff-runner") && l.includes("affiliation") && l.includes("소속 사람 확인 대기"))).toBe(true);
    // 요청은 남는다 — 요청 하나 = 소속 먼저, 그다음 전체 갱신(select 버킷 1 · apply affiliation 가드).
    expect((await db.select().from(authors).where(eq(authors.id, a.id)))[0].profileRefreshRequestedAt).toEqual(new Date("2026-11-20T00:00:00Z"));
  });
});
