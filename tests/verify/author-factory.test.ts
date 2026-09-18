// 저자 검증기 조립·등록(스펙 §4.1·§4.7) — runVerify에 [createAuthorVerifier]만 주입해 훅 두 경로(parse null·apply 예외)를
// 실DB로 본다. 실 네트워크 0(httpCheck·s2AuthorExists 스텁).
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors } from "@/db/schema";
import { runVerify, countVerifyTargets } from "@/verify/run-verify";
import { VERIFIER_FACTORIES, type VerifierDeps } from "@/verify/verifier";
import { createAuthorVerifier } from "@/verify/author/factory";
import { selectAuthorTargets } from "@/verify/author/select";
import { seedAuthor, snapshotHitting } from "./author-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const deps: VerifierDeps = { httpCheck: async () => true, s2AuthorExists: async () => true };
const confirmedJson = JSON.stringify({
  identity: { verdict: "confirmed", s2AuthorId: null, reason: "겹침 3/3", evidence: [] }, canonicalName: null, aliases: [], currentAffiliation: null,
  sections: { definition: { text: "정의(출처: S2)", reason: "첫 프로필" }, usage: "no_change" }, links: [],
});

describe("createAuthorVerifier", () => {
  it("등록: VERIFIER_FACTORIES = [benchmark, author, institution](목록 순서 = 예산 우선) · name/allowedTools/targetLabel/cardCount/targetNote", async () => {
    expect(VERIFIER_FACTORIES.map((f) => f(deps).name)).toEqual(["benchmark", "author", "institution"]);
    const v = createAuthorVerifier(deps);
    expect(v.allowedTools).toEqual(["WebSearch"]);
    await seedAuthor(db, "n", { papers: 4, over: { profileSnapshot: snapshotHitting("n", 4) } });
    const [target] = (await selectAuthorTargets(db, 1)).verify;
    expect(v.targetLabel(target)).toBe("n");
    expect(v.cardCount(target)).toBe(4);
    expect(v.targetNote?.(target)).toBe("initial · 서재 4편 · 스냅샷 있음");
  });

  it("🔴 noteAttempt 경로 1: 파싱 실패 ×3 → verify_attempts 3 → 4회차 select 제외(예산 영구 점유 차단) · vUnparsed 집계", async () => {
    const a = await seedAuthor(db, "flaky", { over: { profileSnapshot: snapshotHitting("flaky", 3) } });
    for (let i = 1; i <= 3; i++) {
      const tally = await runVerify(db, 5, { callLlm: () => "JSON 아님", httpCheck: deps.httpCheck }, [createAuthorVerifier]);
      expect(tally.vUnparsed).toBe(1);
      expect((await db.select().from(authors).where(eq(authors.id, a.id)))[0].verifyAttempts).toBe(i);
    }
    expect(await countVerifyTargets(db, 5, [createAuthorVerifier])).toBe(0);
    const tally = await runVerify(db, 5, { callLlm: () => "JSON 아님" }, [createAuthorVerifier]);
    expect(tally.targetsV).toBe(0);
    expect((await db.select().from(authors).where(eq(authors.id, a.id)))[0].identityCheckedAt).toBeNull(); // 마커 안 섬
  });

  it("🔴 noteAttempt 경로 2: apply 예외(주입된 s2AuthorExists 스텁이 던짐 — S2 5xx 흉내 + mismatch 후보)도 +1 · failedV 집계 · 마커 안 섬", async () => {
    // 러너(T3 closeVerifierDeps)는 미주입이면 실 s2AuthorDetails를 닫아 넘기므로 '미주입' 경로는 러너에서 도달 불가·
    // 실 네트워크 금지 — 던지는 스텁을 RunVerifyDeps.s2AuthorExists로 명시 주입해 예외 경로를 만든다.
    const a = await seedAuthor(db, "boom", { over: { profileSnapshot: snapshotHitting("boom", 1) } });
    const raw = JSON.stringify({ identity: { verdict: "mismatch", s2AuthorId: "s2-other", reason: "다른 사람", evidence: [] }, sections: {}, links: [] });
    const logs: string[] = [];
    const tally = await runVerify(db, 5, { callLlm: () => raw, httpCheck: deps.httpCheck, s2AuthorExists: async () => { throw new Error("S2 500"); }, log: (m) => logs.push(m) }, [createAuthorVerifier]);
    expect(tally.failedV).toBe(1);
    expect(logs.some((l) => l.startsWith("실패 author/boom"))).toBe(true);
    const [x] = await db.select().from(authors).where(eq(authors.id, a.id));
    expect(x.verifyAttempts).toBe(1);
    expect(x.identityCheckedAt).toBeNull();
  });

  it("정상 경로: confirmed → vProfiled 1 · 결과 로그에 'initial'·'정체성 confirmed' · parse는 buildPrompt 선행 없이는 null", async () => {
    await seedAuthor(db, "good", { over: { profileSnapshot: snapshotHitting("good", 3) } });
    const logs: string[] = [];
    const tally = await runVerify(db, 5, { callLlm: () => confirmedJson, httpCheck: deps.httpCheck, log: (m) => logs.push(m) }, [createAuthorVerifier]);
    expect(tally.vProfiled).toBe(1);
    expect(tally.doneV).toBe(1);
    expect(logs.some((l) => l.includes("완료(Pass V) author/good") && l.includes("initial") && l.includes("정체성 confirmed"))).toBe(true);
    expect(createAuthorVerifier(deps).parse(confirmedJson)).toBeNull();
  });
});
