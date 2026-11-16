/**
 * 기관 로더 선택 인자(InstitutionPreload — 감사 A76)의 **값 동일성** 핀. 한 요청에서 기관 전량·별칭 원장·궤적을
 * 한 번만 읽어 넘기도록 인자를 더했는데, 넘기든 안 넘기든 결과가 같아야 한다(질의 수는 세지 않는다).
 * 시드: 상위(google) ← 자식(gdm) · 흡수(old-ai → google) · mit · 이동(amy: google→mit, current = gdm) · 연도 없는 편 · "n.d.".
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { loadInstitutionContext, rebuildPaperInstitutions } from "@/institutions/rebuild";
import { institutionMovements } from "@/institutions/movement";
import { institutionTrajectory, resolveInstitutionId } from "@/institutions/trajectory";
import { computeInstitutionSnapshot } from "@/institutions/snapshot";
import { institutionDetail } from "@/classify/lens-queries";
import { loadPaperAnchors } from "@/anchors/load";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";

async function seed(db: TestDb) {
  const google = await seedInstitution(db, "google", { name: "Google" });
  const gdm = await seedInstitution(db, "google-deepmind", { name: "Google DeepMind", parentId: google });
  const old = await seedInstitution(db, "old-ai", { name: "Old AI", mergedIntoId: google });
  const mit = await seedInstitution(db, "mit", { name: "MIT" });
  await seedAlias(db, "Google", google);
  await seedAlias(db, "DeepMind", gdm);
  await seedAlias(db, "Old AI Lab", old);
  await seedAlias(db, "MIT", mit);
  const amy = await seedAuthorRow(db, "amy", { name: "Amy", currentAffiliation: "DeepMind" });
  const bob = await seedAuthorRow(db, "bob", { name: "bob lower" });
  const p1 = await seedPaper(db, { title: "P1", date: "2019-05-01" });
  const p2 = await seedPaper(db, { title: "P2", date: "2021-01-01" });
  const p3 = await seedPaper(db, { title: "P3", date: null });
  const p4 = await seedPaper(db, { title: "P4", date: "n.d." });
  await linkAuthor(db, p1, amy, 0, "Old AI Lab");
  await linkAuthor(db, p2, amy, 0, "MIT");
  await linkAuthor(db, p2, bob, 1, "DeepMind", ["DeepMind", "MIT"]);
  await linkAuthor(db, p3, bob, 0, "Google");
  await linkAuthor(db, p4, amy, 0, "DeepMind");
  await rebuildPaperInstitutions(db);
  return { google, gdm, old, mit };
}

const noTakenAt = <T extends { takenAt: string }>(s: T) => ({ ...s, takenAt: "" });

describe("InstitutionPreload — 넘겨도 결과가 같다", () => {
  it("institutionMovements · resolveInstitutionId · institutionTrajectory", async () => {
    const db = await createTestDb();
    const ids = await seed(db);
    const ctx = await loadInstitutionContext(db);
    for (const opts of [{ fold: "none", tail: true }, { fold: "family", tail: false }] as const) {
      const bare = await institutionMovements(db, opts);
      expect(bare.length).toBeGreaterThan(0);
      expect(await institutionMovements(db, opts, ctx)).toEqual(bare);
      expect(await institutionMovements(db, opts, { insts: ctx.insts })).toEqual(bare);
      expect(await institutionMovements(db, opts, { aliasMap: ctx.aliasMap })).toEqual(bare);
    }
    expect(await resolveInstitutionId(db, ids.old, ctx.insts)).toBe(await resolveInstitutionId(db, ids.old));
    const view = await loadPaperAnchors(db);
    for (const id of Object.values(ids)) {
      expect(await institutionTrajectory(db, id, view, ctx)).toEqual(await institutionTrajectory(db, id, view));
    }
  });

  it("computeInstitutionSnapshot — 기관 전량·별칭·궤적을 넘겨도 같다(takenAt 제외)", async () => {
    const db = await createTestDb();
    const ids = await seed(db);
    const ctx = await loadInstitutionContext(db);
    const view = await loadPaperAnchors(db);
    for (const id of Object.values(ids)) {
      const bare = noTakenAt(await computeInstitutionSnapshot(db, id, view));
      const traj = await institutionTrajectory(db, id, view, ctx);
      expect(noTakenAt(await computeInstitutionSnapshot(db, id, view, ctx))).toEqual(bare);
      expect(noTakenAt(await computeInstitutionSnapshot(db, id, view, { ...ctx, trajectory: traj }))).toEqual(bare);
    }
  });

  it("institutionDetail — 기관 페이지 경로(ctx 넘김)와 단독 호출이 같다", async () => {
    const db = await createTestDb();
    await seed(db);
    const ctx = await loadInstitutionContext(db);
    const view = await loadPaperAnchors(db);
    for (const slug of ["google", "google-deepmind", "old-ai", "mit"]) {
      const bare = await institutionDetail(db, slug, view);
      expect(bare).not.toBeNull();
      expect(await institutionDetail(db, slug, view, ctx)).toEqual(bare);
    }
  });
});
