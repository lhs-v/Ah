// 기관 검증기 조립·등록(기관 스펙 §5.1·§5.6) — 잡 러너 verify.institution(src/jobs/runners/verify.ts — 실 VERIFIER_FACTORIES에서
// 이름으로 고른다)으로 훅 두 경로(parse null·apply 예외)와 promoted/profiled 집계를 실DB로 본다. 실 네트워크 0(httpCheck 스텁 —
// 러너 closeVerifierDeps가 닫는 자리를 테스트가 대신 닫는다). 반복 단위는 manual(단위 억제를 건너 지금 다시)로 돈다.
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { institutionAliases, institutions } from "@/db/schema";
import { createVerifyRunners } from "@/jobs/runners/verify";
import { clearUnitCooldowns } from "@/jobs/runners/cooldown";
import type { CallLlm } from "@/jobs/runners/types";
import { mkCtx, reply, scriptedLlm } from "../jobs/runners/ctx-fixture";
import { VERIFIER_FACTORIES, type VerifierDeps } from "@/verify/verifier";
import { createInstitutionVerifier } from "@/verify/institution/factory";
import { selectInstitutionTargets, type InstitutionTarget } from "@/verify/institution/select";
import { allowedToolsFor } from "@/jobs/call-kinds";
import { seedLibraryInstitution, seedPendingRaw } from "./institution-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); clearUnitCooldowns(); });
const deps: VerifierDeps = { httpCheck: async () => true };
const instRunner = (httpCheck: (url: string) => Promise<boolean> = deps.httpCheck) => createVerifyRunners("institution", { httpCheck });
const promoteJson = (raw: string) => JSON.stringify({ decisions: [{ raw, action: "existing", slug: "google", reason: "구글" }] });
// 첫 프로필의 빈 칸에는 no_change를 받지 않는다(2026-12-02 — tests/verify/empty-section.test.ts) — 소개는 본문.
const profileJson = JSON.stringify({ sections: { definition: { text: "소개(출처: 홈페이지)", reason: "첫 프로필" } }, links: [] });

describe("createInstitutionVerifier", () => {
  it("등록: VERIFIER_FACTORIES = [benchmark, author, institution, citation, venue] · name/kindOf(도구)/targetLabel/cardCount/targetNote", async () => {
    expect(VERIFIER_FACTORIES.map((f) => f(deps).name)).toEqual(["benchmark", "author", "institution", "citation", "venue"]);
    const v = createInstitutionVerifier(deps);
    await seedPendingRaw(db, "Google Brain"); await seedPendingRaw(db, "Meta");
    await seedLibraryInstitution(db, "google", { papers: 4 });
    const [batch, prof] = (await selectInstitutionTargets(db, 5)).verify;
    for (const t of [batch, prof]) expect(allowedToolsFor(v.kindOf(t))).toEqual(["WebSearch"]); // 도구 정책은 그 대상의 호출 종류가 가진다
    expect(v.targetLabel(batch)).toMatch(/^promote-[0-9a-f]{8}$/); expect(v.cardCount(batch)).toBe(2); expect(v.targetNote?.(batch)).toBe("promote · 표기 2건");
    expect(v.targetLabel(prof)).toBe("google"); expect(v.cardCount(prof)).toBe(4); expect(v.targetNote?.(prof)).toBe("initial · 서재 4편");
    expect(v.parse(profileJson)).toBeNull(); // buildPrompt 선행 없이는 mode를 몰라 null
  });
  it("kindOf — 소속 표기 묶음(promote)은 소속 표기를 기관으로 묶기 · 프로필 회차(첫 검증·갱신)는 기관 프로필 쓰기", () => {
    const v = createInstitutionVerifier(deps);
    const promote: InstitutionTarget = { mode: "promote", batchId: "promote-0", raws: ["Google Brain"] };
    const profile = (mode: "initial" | "refresh"): InstitutionTarget => ({ mode, institutionId: "i", slug: "google", libraryPaperCount: 1 });
    expect(v.kindOf(promote)).toBe("institution-promote");
    expect(v.kindOf(profile("initial"))).toBe("institution-profile");
    expect(v.kindOf(profile("refresh"))).toBe("institution-profile");
  });
  it("🔴 noteAttempt 경로 1: 파싱 실패 ×3 → 묶음 raw 전부 attempts 3 → 4회차 select 제외 · vUnparsed 집계", async () => {
    await seedPendingRaw(db, "A"); await seedPendingRaw(db, "B");
    const r = instRunner();
    const llm = scriptedLlm(reply("JSON 아님"));
    for (let i = 1; i <= 3; i++) {
      const u = await r.runOne!(mkCtx(db, "verify.institution", { callLlm: llm.fn, manual: true }));
      expect(u.counters.vUnparsed).toBe(1);
      for (const raw of ["A", "B"]) expect((await db.select().from(institutionAliases).where(eq(institutionAliases.raw, raw)))[0].verifyAttempts).toBe(i);
    }
    expect(await r.hasWork(mkCtx(db, "verify.institution", { manual: true }))).toBe(0);
    expect((await db.select().from(institutionAliases).where(eq(institutionAliases.raw, "A")))[0].source).toBe("pending"); // 전이 안 됨
  });
  it("noteAttempt 경로 2: LLM 호출 실패(공급자 고장) → 묶음 raw 전부 attempts 그대로 0 · 묶음이 탈락하지 않는다(failedV만)", async () => {
    await seedPendingRaw(db, "A"); await seedPendingRaw(db, "B");
    const r = instRunner();
    for (let i = 1; i <= 3; i++) {
      const u = await r.runOne!(mkCtx(db, "verify.institution", { callLlm: async () => { throw new Error("로그인 만료"); }, manual: true }));
      expect(u).toMatchObject({ status: "failed", counters: { failedV: 1 } });
    }
    for (const raw of ["A", "B"]) expect((await db.select().from(institutionAliases).where(eq(institutionAliases.raw, raw)))[0].verifyAttempts).toBe(0);
    expect((await selectInstitutionTargets(db, 5)).verify).toHaveLength(1); // 여전히 대상(hasWork는 단위 억제로 잠시 0)
  });
  it("noteAttempt 경로 2: apply 예외(프로필 — httpCheck 스텁이 던짐)도 기관 행 시도를 안 태운다 · failedV 집계 · 마커 안 섬", async () => {
    const i = await seedLibraryInstitution(db, "google", { papers: 3 });
    // 빈 칸을 채운 답이어야 apply까지 간다(빈 칸을 비운 답은 못 읽은 답 — 2026-12-02 · tests/verify/empty-section.test.ts).
    const raw = JSON.stringify({ sections: JSON.parse(profileJson).sections, links: [{ kind: "homepage", url: "https://x.org", reason: "r" }] });
    const ctx = mkCtx(db, "verify.institution", { callLlm: scriptedLlm(reply(raw)).fn });
    const u = await instRunner(async () => { throw new Error("boom"); }).runOne!(ctx);
    expect(u).toMatchObject({ status: "failed", unitId: "institution/google", counters: { failedV: 1 } });
    expect(ctx.logs.some((l) => l.startsWith("실패 institution/google"))).toBe(true);
    const [x] = await db.select().from(institutions).where(eq(institutions.id, i.id));
    expect(x.verifyAttempts).toBe(0); expect(x.profileCheckedAt).toBeNull();
  });
  it("정상 경로: 승격 묶음이 먼저 → vPromoted 1 · 결과 로그 '승격(promote-…)'·'기존 1'", async () => {
    await seedLibraryInstitution(db, "google", { papers: 3 });
    await seedPendingRaw(db, "Google Brain");
    const kinds: string[] = [];
    const llm: CallLlm = async (kind, p) => { kinds.push(kind); return reply(p.includes('"decisions"') ? promoteJson("Google Brain") : profileJson); };
    const ctx = mkCtx(db, "verify.institution", { callLlm: llm });
    const u = await instRunner().runOne!(ctx);
    expect(kinds).toEqual(["institution-promote"]); // 승격 묶음 = 소속 표기를 기관으로 묶기(같은 잡의 프로필 회차와 다른 종류)
    expect(u).toMatchObject({ status: "ok", counters: { targetsV: 1, doneV: 1, vPromoted: 1, failedV: 0, vUnparsed: 0 } });
    expect(u.unitId).toMatch(/^institution\/promote-[0-9a-f]{8}$/);
    expect(ctx.logs.some((l) => /완료\(Pass V\) institution\/promote-[0-9a-f]{8} → 승격\(promote-[0-9a-f]{8}\) — 카드 1장·기존 1·신규 0·기관 아님 0$/.test(l))).toBe(true);
  });
  it("결과 로그 — 같은 이름 가드가 접은 수(sameName)는 >0일 때만 '같은 이름 n'(깨끗한 회차의 로그 바이트 무변)", () => {
    const v = createInstitutionVerifier(deps);
    const zero = { existing: 0, created: 0, skipped: 0, demoted: 0, requeued: 0, omitted: 0, dropped: 0, mergedResolved: 0, sameName: 0, links: 0, droppedLinks: 0, skippedLocked: 0, changes: 0 };
    const r = { ...zero, outcome: "promoted" as const, slug: "promote-x", cards: 2, mode: "promote" as const, existing: 2 };
    expect(v.resultLogParts(r)).toEqual(["기존 2", "신규 0", "기관 아님 0"]);
    expect(v.resultLogParts({ ...r, sameName: 2 })).toEqual(["기존 2", "신규 0", "기관 아님 0", "같은 이름 2"]);
  });
  it("정상 경로: 프로필 → vProfiled 1 · 결과 로그 'initial'", async () => {
    // 승격 apply는 끝에 paper_institutions를 원천 층에서 재구축하므로(fixture 도크) 직접 심은 서재 편수와 같은 판에 두지 않는다.
    await seedLibraryInstitution(db, "google", { papers: 3 });
    const llm = scriptedLlm(reply(profileJson));
    const ctx = mkCtx(db, "verify.institution", { callLlm: llm.fn });
    const u = await instRunner().runOne!(ctx);
    expect(llm.kindsCalled).toEqual(["institution-profile"]);
    expect(u).toMatchObject({ status: "ok", unitId: "institution/google", counters: { targetsV: 1, doneV: 1, vProfiled: 1, failedV: 0, vUnparsed: 0 } });
    expect(ctx.logs.some((l) => l.includes("완료(Pass V) institution/google → 프로필(google) — 카드 3장·initial"))).toBe(true);
  });
});
