// 현 소속 관찰의 출처 칸(relations.ts — 저자 스펙 §16 · 기관 스펙 §16.3): observationAffiliationSource · settleCurrentAffiliation.
//   출처 = 근거의 url·quote(둘 다 있어야) · 출처 없는 author_verify 관찰을 거두고(먼저 자기 id) 출처 있는 새 관찰로 대체 · user·출처 있는 관찰은 그대로
//   · 출처 없는 관찰을 새로 세우는 길이 아니다(던진다).
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { authors } from "@/db/schema";
import {
  loadAuthorObservations, observationAffiliationSource, observeAuthorAffiliation, settleCurrentAffiliation,
} from "@/institutions/relations";
import { seedAuthorRow } from "./fixture";

describe("observationAffiliationSource", () => {
  it("url·quote가 비지 않은 문자열이면 출처(asOf·fetchedAt은 없을 수 있다) · 아니면 null", () => {
    expect(observationAffiliationSource({ url: "https://x.org/", quote: "at X", asOf: "2024", fetchedAt: "t", revisionId: "r" }))
      .toEqual({ url: "https://x.org/", quote: "at X", asOf: "2024", fetchedAt: "t" });
    expect(observationAffiliationSource({ url: "https://x.org/", quote: "at X" })).toEqual({ url: "https://x.org/", quote: "at X", asOf: null, fetchedAt: null });
    for (const e of [null, undefined, {}, { revisionId: "r", reason: "겹침 3/3" }, { url: "https://x.org/" }, { url: "", quote: "at X" }, { url: 3, quote: "at X" }]) {
      expect(observationAffiliationSource(e as Record<string, unknown> | null)).toBeNull();
    }
  });
});

describe("settleCurrentAffiliation", () => {
  it("🔴 출처 없는 author_verify만 거둔다 — 새 관찰이 있으면 그것으로 대체, 없으면 자기 id 철회 · user·출처 있는 관찰은 그대로 · 캐시", async () => {
    const db = await createTestDb();
    const a = await seedAuthorRow(db, "a");
    await observeAuthorAffiliation(db, { authorId: a, raw: "Old Lab", validFrom: "2026-10-05", source: "author_verify", evidence: { revisionId: "x" } });
    await observeAuthorAffiliation(db, { authorId: a, raw: "Kept Lab", validFrom: "2024-01-01", source: "author_verify", evidence: { url: "https://k.org/", quote: "at Kept Lab" } });
    await observeAuthorAffiliation(db, { authorId: a, raw: "Human Lab", validFrom: "2023-01-01", source: "user", evidence: { revertOf: "r" } });
    expect((await db.select({ v: authors.currentAffiliation }).from(authors).where(eq(authors.id, a)))[0].v).toBe("Old Lab");

    const none = await settleCurrentAffiliation(db, { authorId: a, observation: null });
    expect(none).toMatchObject({ id: null, inserted: false, retracted: [{ raw: "Old Lab" }], currentAffiliation: "Kept Lab" });
    const all = await loadAuthorObservations(db, [a], { includeSuperseded: true });
    const old = all.find((o) => o.raw === "Old Lab")!;
    expect(old.supersededBy).toBe(old.id);
    expect((await loadAuthorObservations(db, [a])).map((o) => o.raw)).toEqual(["Human Lab", "Kept Lab"]);

    const b = await seedAuthorRow(db, "b");
    await observeAuthorAffiliation(db, { authorId: b, raw: "Old Lab", validFrom: "2026-10-05", source: "author_verify", evidence: { revisionId: "x" } });
    const s = await settleCurrentAffiliation(db, { authorId: b, observation: {
      authorId: b, raw: "New Lab", validFrom: "2025-06-01", source: "author_verify", evidence: { url: "https://n.org/", quote: "now at New Lab" },
    } });
    expect(s).toMatchObject({ inserted: true, retracted: [{ raw: "Old Lab" }], currentAffiliation: "New Lab" });
    const gone = (await loadAuthorObservations(db, [b], { includeSuperseded: true })).find((o) => o.raw === "Old Lab")!;
    expect(gone.supersededBy).toBe(s.id);
  });

  it("출처 없는 관찰·논문 출처·다른 저자의 관찰은 세우지 않는다(던진다)", async () => {
    const db = await createTestDb();
    const a = await seedAuthorRow(db, "a");
    const bare = { authorId: a, raw: "X", validFrom: null, source: "author_verify" as const, evidence: { revisionId: "r" } };
    await expect(settleCurrentAffiliation(db, { authorId: a, observation: bare })).rejects.toThrow("출처");
    await expect(settleCurrentAffiliation(db, { authorId: a, observation: { ...bare, evidence: { url: "https://x.org/", quote: "at X" }, authorId: "00000000-0000-4000-8000-000000000009" } }))
      .rejects.toThrow("다른 저자");
  });
});
