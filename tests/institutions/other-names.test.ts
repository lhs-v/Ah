/**
 * 기관의 다른 이름(src/institutions/other-names.ts — 2026-11-24) — 지금 소속 규칙이 "문장이 그 기관을 말하나"를 볼 때 받아 주는 이름들. PGlite.
 * 원천은 기관 표기 원장(institution_aliases)과 씨앗 표기(normalize.ts SEED_ALIASES)뿐 — 약어를 지어내지 않는다.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { loadInstitutionOtherNames } from "@/institutions/other-names";
import { seedAlias, seedInstitution } from "./fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });

describe("loadInstitutionOtherNames", () => {
  it("🔴 표기 원장의 다른 이름 — 제안 이름과 같은 표기·같은 이름 키(법인 접미·대소문자 무시)인 기관의 이름·표기 + 법인 접미를 뗀 꼴", async () => {
    const ssi = await seedInstitution(db, "safe-superintelligence-inc", { name: "Safe Superintelligence Inc." });
    await seedAlias(db, "Safe Superintelligence Inc.", ssi);
    await seedAlias(db, "SSI", ssi);
    const other = await seedInstitution(db, "openai", { name: "OpenAI" });
    await seedAlias(db, "OpenAI", other);
    const names = await loadInstitutionOtherNames(db, "Safe Superintelligence Inc.");
    expect(names).toEqual(expect.arrayContaining(["SSI", "safe superintelligence"]));
    expect(names).not.toContain("Safe Superintelligence Inc."); // 제안 이름 자신은 빼고
    expect(names).not.toContain("OpenAI"); // 다른 기관은 없다
    // 같은 이름 키로 와도 같은 기관(법인 접미 없이 · 소문자)
    expect(await loadInstitutionOtherNames(db, "safe superintelligence")).toEqual(expect.arrayContaining(["SSI", "Safe Superintelligence Inc."]));
    // 다른 이름으로 와도 그 기관의 이름들
    expect(await loadInstitutionOtherNames(db, "SSI")).toEqual(expect.arrayContaining(["Safe Superintelligence Inc."]));
  });

  it("씨앗 표기·흡수된 기관의 이름도 같은 기관 — 산하·상위는 넣지 않는다 · 모르는 이름은 이름 키만", async () => {
    const berkeley = await seedInstitution(db, "uc-berkeley", { name: "UC Berkeley" });
    await seedInstitution(db, "uc-berkeley-2", { name: "University of California at Berkeley", mergedIntoId: berkeley });
    const google = await seedInstitution(db, "google", { name: "Google" });
    await seedInstitution(db, "google-deepmind", { name: "Google DeepMind", parentId: google });
    const names = await loadInstitutionOtherNames(db, "University of California, Berkeley");
    expect(names).toEqual(expect.arrayContaining(["UC Berkeley", "University of California at Berkeley", "berkeley", "uc berkeley", "university of california berkeley"]));
    expect(await loadInstitutionOtherNames(db, "Google")).not.toContain("Google DeepMind");
    expect(await loadInstitutionOtherNames(db, "Lab Nowhere, Inc.")).toEqual(["lab nowhere"]);
    // 결정론 순서(긴 이름 먼저 → 코드유닛)
    const again = await loadInstitutionOtherNames(db, "University of California, Berkeley");
    expect(again).toEqual(names);
    expect([...names].sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0))).toEqual(names);
  });
});
