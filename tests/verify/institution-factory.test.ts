// 기관 검증기 조립·등록(기관 스펙 §5.1·§5.6) — runVerify에 [createInstitutionVerifier]만 주입해 훅 두 경로(parse null·apply 예외)와
// promoted/profiled 집계를 실DB로 본다. 실 네트워크 0(httpCheck 스텁 — 러너 closeVerifierDeps가 닫는 자리를 테스트가 대신 닫는다).
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { institutionAliases, institutions } from "@/db/schema";
import { countVerifyTargets, runVerify } from "@/verify/run-verify";
import { VERIFIER_FACTORIES, type VerifierDeps } from "@/verify/verifier";
import { createInstitutionVerifier } from "@/verify/institution/factory";
import { selectInstitutionTargets } from "@/verify/institution/select";
import { seedLibraryInstitution, seedPendingRaw } from "./institution-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const deps: VerifierDeps = { httpCheck: async () => true };
const promoteJson = (raw: string) => JSON.stringify({ decisions: [{ raw, action: "existing", slug: "google", reason: "구글" }] });
const profileJson = JSON.stringify({ sections: { definition: { text: "소개(출처: 홈페이지)", reason: "첫 프로필" }, usage: "no_change" }, links: [] });

describe("createInstitutionVerifier", () => {
  it("등록: VERIFIER_FACTORIES = [benchmark, author, institution](목록 순서 = 예산 우선) · name/allowedTools/targetLabel/cardCount/targetNote", async () => {
    expect(VERIFIER_FACTORIES.map((f) => f(deps).name)).toEqual(["benchmark", "author", "institution"]);
    const v = createInstitutionVerifier(deps);
    expect(v.allowedTools).toEqual(["WebSearch"]);
    await seedPendingRaw(db, "Google Brain"); await seedPendingRaw(db, "Meta");
    await seedLibraryInstitution(db, "google", { papers: 4 });
    const [batch, prof] = (await selectInstitutionTargets(db, 5)).verify;
    expect(v.targetLabel(batch)).toMatch(/^promote-[0-9a-f]{8}$/); expect(v.cardCount(batch)).toBe(2); expect(v.targetNote?.(batch)).toBe("promote · 표기 2건");
    expect(v.targetLabel(prof)).toBe("google"); expect(v.cardCount(prof)).toBe(4); expect(v.targetNote?.(prof)).toBe("initial · 서재 4편");
    expect(v.parse(profileJson)).toBeNull(); // buildPrompt 선행 없이는 mode를 몰라 null
  });
  it("🔴 noteAttempt 경로 1: 파싱 실패 ×3 → 묶음 raw 전부 attempts 3 → 4회차 select 제외 · vUnparsed 집계", async () => {
    await seedPendingRaw(db, "A"); await seedPendingRaw(db, "B");
    for (let i = 1; i <= 3; i++) {
      const tally = await runVerify(db, 5, { callLlm: () => "JSON 아님", httpCheck: deps.httpCheck }, [createInstitutionVerifier]);
      expect(tally.vUnparsed).toBe(1);
      for (const raw of ["A", "B"]) expect((await db.select().from(institutionAliases).where(eq(institutionAliases.raw, raw)))[0].verifyAttempts).toBe(i);
    }
    expect(await countVerifyTargets(db, 5, [createInstitutionVerifier])).toBe(0);
    expect((await db.select().from(institutionAliases).where(eq(institutionAliases.raw, "A")))[0].source).toBe("pending"); // 전이 안 됨
  });
  it("🔴 noteAttempt 경로 2: apply 예외(프로필 — httpCheck 스텁이 던짐)도 기관 행 +1 · failedV 집계 · 마커 안 섬", async () => {
    const i = await seedLibraryInstitution(db, "google", { papers: 3 });
    const logs: string[] = [];
    const raw = JSON.stringify({ sections: {}, links: [{ kind: "homepage", url: "https://x.org", reason: "r" }] });
    const tally = await runVerify(db, 5, { callLlm: () => raw, httpCheck: async () => { throw new Error("boom"); }, log: (m) => logs.push(m) }, [createInstitutionVerifier]);
    expect(tally.failedV).toBe(1);
    expect(logs.some((l) => l.startsWith("실패 institution/google"))).toBe(true);
    const [x] = await db.select().from(institutions).where(eq(institutions.id, i.id));
    expect(x.verifyAttempts).toBe(1); expect(x.profileCheckedAt).toBeNull();
  });
  it("정상 경로: 승격 → vPromoted 1 · 결과 로그 '승격(promote-…)'·'기존 1' / 프로필 → vProfiled 1 · 'initial' · 순차(같은 회차에 둘 다)", async () => {
    await seedLibraryInstitution(db, "google", { papers: 3 });
    await seedPendingRaw(db, "Google Brain");
    const logs: string[] = [];
    const tally = await runVerify(db, 5, { callLlm: (p) => (p.includes('"decisions"') ? promoteJson("Google Brain") : profileJson), httpCheck: deps.httpCheck, log: (m) => logs.push(m) }, [createInstitutionVerifier]);
    expect(tally).toMatchObject({ targetsV: 2, doneV: 2, vPromoted: 1, vProfiled: 1, failedV: 0, vUnparsed: 0 });
    expect(logs.some((l) => /완료\(Pass V\) institution\/promote-[0-9a-f]{8} → 승격\(promote-[0-9a-f]{8}\) — 카드 1장·기존 1·신규 0·기관 아님 0$/.test(l))).toBe(true);
    expect(logs.some((l) => l.includes("완료(Pass V) institution/google → 프로필(google) — 카드 3장·initial"))).toBe(true);
    expect(logs.some((l) => l.startsWith("V 큐 선별(institution) — 어휘 0·명부 0·검증 2종"))).toBe(true);
  });
});
