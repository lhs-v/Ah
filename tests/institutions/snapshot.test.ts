// tests/institutions/snapshot.test.ts
import { describe, it, expect } from "vitest";
import type { InstitutionProfileSnapshot } from "@/db/schema";
import { createTestDb } from "../helpers/db";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import {
  computeInstitutionSnapshot, diffInstitutionSnapshots, formatInstitutionDiff, type InstitutionSnapshotDiff,
} from "@/institutions/snapshot";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";
import { loadPaperAnchors } from "@/anchors/load";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";

const snap = (over: Partial<InstitutionProfileSnapshot> = {}): InstitutionProfileSnapshot => ({
  takenAt: "2026-09-01T00:00:00.000Z", paperCount: 0, authorCount: 0, byYearArea: {}, topAuthors: [], latestYear: null, ...over,
});

describe("computeInstitutionSnapshot — 결정론 지표(§3.1)", () => {
  it("paperCount(링크 수 — 연도 없는 편 포함) · authorCount(소속이 이 기관으로 접힌 distinct 저자) · byYearArea · topAuthors(편수 desc→name asc ≤10) · latestYear", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "Google", g);
    await seedAlias(db, "Google", g).catch(() => undefined); // pk 중복 방어(무시)
    const bob = await seedAuthorRow(db, "bob", { name: "Bob" });
    const amy = await seedAuthorRow(db, "amy", { name: "Amy" });
    const zed = await seedAuthorRow(db, "zed", { name: "Zed" });
    const p1 = await seedPaper(db, { title: "P1", date: "2023-01-01" });
    const p2 = await seedPaper(db, { title: "P2", date: "2024-01-01" });
    const p3 = await seedPaper(db, { title: "P-nodate", date: null });
    await linkAuthor(db, p1, bob, 0, "Google"); await linkAuthor(db, p1, amy, 1, "Google");
    await linkAuthor(db, p2, bob, 0, "Google"); await linkAuthor(db, p2, zed, 1, "Elsewhere"); // zed는 이 기관 저자 아님
    await linkAuthor(db, p3, amy, 0, "Google");
    await rebuildPaperInstitutions(db);
    const s = await computeInstitutionSnapshot(db, g);
    expect(s.paperCount).toBe(3);
    expect(s.authorCount).toBe(2);
    expect(s.byYearArea).toEqual({ "2023": { residual: 1 }, "2024": { residual: 1 } }); // 앵커 0 → 전부 잔여(RESIDUAL_ANCHOR.key)
    expect(s.topAuthors).toEqual([{ slug: "amy", name: "Amy", papers: 2 }, { slug: "bob", name: "Bob", papers: 2 }]);
    expect(s.latestYear).toBe("2024");
    expect(typeof s.takenAt).toBe("string");
    expect(new Date(s.takenAt).toISOString()).toBe(s.takenAt);
  });

  it("겸직 저자(affiliations 둘 — 기관 후속 ⑤)는 둘째 소속 기관의 저자 수·topAuthors에도 든다(같은 기관 표기 둘은 1편)", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    const mit = await seedInstitution(db, "mit");
    await seedAlias(db, "Google", g);
    await seedAlias(db, "MIT", mit);
    await seedAlias(db, "MIT CSAIL", mit);
    const amy = await seedAuthorRow(db, "amy", { name: "Amy" });
    const p = await seedPaper(db, { title: "P", date: "2024-01-01" });
    await linkAuthor(db, p, amy, 0, "Google", ["Google", "MIT", "MIT CSAIL"]);
    await rebuildPaperInstitutions(db);
    const s = await computeInstitutionSnapshot(db, mit);
    expect([s.paperCount, s.authorCount]).toEqual([1, 1]);
    expect(s.topAuthors).toEqual([{ slug: "amy", name: "Amy", papers: 1 }]);
  });

  it("paper_org 링크만 있는 기관 — 편수는 세고 저자는 0(§3.4 author_count 0과 같은 뜻) · 링크 없으면 전부 빈손", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "Google", g, { layer: "paper_org" });
    await seedPaper(db, { title: "P", date: "2022-01-01", org: "Google" });
    await rebuildPaperInstitutions(db);
    const s = await computeInstitutionSnapshot(db, g);
    expect([s.paperCount, s.authorCount, s.topAuthors, s.latestYear]).toEqual([1, 0, [], "2022"]);
    const e = await computeInstitutionSnapshot(db, await seedInstitution(db, "empty"));
    expect([e.paperCount, e.authorCount, e.byYearArea, e.topAuthors, e.latestYear]).toEqual([0, 0, {}, [], null]);
  });

  it("byYearArea 안쪽 키 = anchorId(앵커 묶음) · 넘긴 view와 스스로 부른 로더가 같은 결과", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google");
    await seedAlias(db, "Google", g);
    const bob = await seedAuthorRow(db, "bob", { name: "Bob" });
    const p1 = await seedPaper(db, { title: "P1", date: "2023-01-01" });
    const p2 = await seedPaper(db, { title: "P2", date: "2023-02-01" });
    await linkAuthor(db, p1, bob, 0, "Google"); await linkAuthor(db, p2, bob, 0, "Google");
    await seedPaperVector(db, p1, axis(0, 2)); await seedPaperVector(db, p2, axis(1, 2));
    const lm = await seedTaskAnchor(db, { slug: "language-modeling", paperIds: [p1] });
    await rebuildPaperInstitutions(db);
    const s = await computeInstitutionSnapshot(db, g);
    expect(s.byYearArea).toEqual({ "2023": { [lm.anchorId]: 1, residual: 1 } });
    expect((await computeInstitutionSnapshot(db, g, await loadPaperAnchors(db))).byYearArea).toEqual(s.byYearArea);
  });
});

describe("diffInstitutionSnapshots — 마지막 갱신 이후 달라진 것(§3.1)", () => {
  it("base null → firstTime·나머지 빈손", () => {
    expect(diffInstitutionSnapshots(null, snap())).toEqual<InstitutionSnapshotDiff>({
      firstTime: true, paperDelta: null, authorDelta: null, newYears: [], enteredTop: [],
    });
  });
  it("편수·저자 delta = now − base · newYears = byYearArea 키 차집합(asc) · enteredTop = topAuthors 신규 name", () => {
    const base = snap({ paperCount: 3, authorCount: 2, byYearArea: { "2023": { lm: 3 } }, topAuthors: [{ slug: "amy", name: "Amy", papers: 3 }] });
    const now = snap({
      paperCount: 6, authorCount: 4, byYearArea: { "2023": { lm: 3 }, "2025": { lm: 1 }, "2024": { misc: 2 } },
      topAuthors: [{ slug: "amy", name: "Amy", papers: 3 }, { slug: "bob", name: "Bob", papers: 2 }],
    });
    expect(diffInstitutionSnapshots(base, now)).toEqual<InstitutionSnapshotDiff>({
      firstTime: false, paperDelta: 3, authorDelta: 2, newYears: ["2024", "2025"], enteredTop: ["Bob"],
    });
  });
});

describe("formatInstitutionDiff — '편수 +3·저자 +2·새 연도 2024/2025·상위 저자 진입 1명'(변화 0이면 빈 문자열)", () => {
  it("항목을 '·'로 잇고 부호를 붙인다", () => {
    expect(formatInstitutionDiff({ firstTime: false, paperDelta: 3, authorDelta: -1, newYears: ["2024", "2025"], enteredTop: ["Bob"] }))
      .toBe("편수 +3·저자 -1·새 연도 2024/2025·상위 저자 진입 1명");
  });
  it("변화 0 · firstTime → ''", () => {
    expect(formatInstitutionDiff({ firstTime: false, paperDelta: 0, authorDelta: 0, newYears: [], enteredTop: [] })).toBe("");
    expect(formatInstitutionDiff(diffInstitutionSnapshots(null, snap()))).toBe("");
  });
});
