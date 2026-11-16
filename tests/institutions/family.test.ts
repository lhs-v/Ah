// tests/institutions/family.test.ts
// 기관 계열 한 규칙(family.ts · 기관 스펙 §3.1 D3·§15.6) — 맨 위(흡수 사슬 → 상위) · 구성원 · 계열 distinct 편수.
// 접기를 쓰는 자리(한 줄 표시·사람 보기·이동 접기·목록·팔레트·기관 페이지·스포트라이트·논문 허브)가 이 결과를 그대로 읽는다.
import { describe, it, expect } from "vitest";
import { familyPaperCounts, familyPaperSets, institutionFamily, loadInstitutionFamily } from "@/institutions/family";
import type { InstitutionRow } from "@/institutions/rebuild";
import { createTestDb } from "../helpers/db";
import { seedInstitution } from "./fixture";

const row = (id: string, over: Partial<InstitutionRow> = {}): InstitutionRow =>
  ({ id, slug: over.slug ?? id, name: over.name ?? id.toUpperCase(), parentId: null, mergedIntoId: null, ...over });
const mapOf = (...rows: InstitutionRow[]) => new Map(rows.map((r) => [r.id, r] as const));

describe("institutionFamily — 계열 맨 위", () => {
  const insts = mapOf(
    row("google", { name: "Google" }),
    row("gdm", { slug: "google-deepmind", name: "Google DeepMind", parentId: "google" }),
    row("gr", { slug: "google-research", name: "Google Research", parentId: "google" }),
    row("brain", { slug: "google-brain", name: "Google Brain", mergedIntoId: "gdm" }), // 흡수 → 흡수처의 계열
    row("alphabet", { name: "Alphabet" }),
    row("old", { slug: "old-parent", name: "Old Parent", mergedIntoId: "alphabet" }),
    row("xlab", { slug: "x-lab", name: "X Lab", parentId: "old" }), // 상위가 나중에 흡수됐다
    row("mit", { name: "MIT" }),
  );
  const f = institutionFamily(insts);

  it("흡수 사슬을 먼저 풀고 상위로 — 흡수된 기관은 흡수처의 계열 · 흡수된 상위는 그 흡수처 · 맨 위·잎·모르는 id는 자기 자신", () => {
    expect(f.topOf("gdm")).toBe("google");
    expect(f.topOf("brain")).toBe("google"); // brain → gdm(흡수) → google(상위)
    expect(f.topOf("xlab")).toBe("alphabet"); // 옛 규칙(parent_id 한 칸)은 흡수된 "old"였다
    expect(f.topOf("google")).toBe("google");
    expect(f.topOf("mit")).toBe("mit");
    expect(f.topOf("ghost")).toBe("ghost");
  });
  it("구성원 = 맨 위 먼저 → slug 순 · 흡수된 기관은 구성원이 아니다 · 산하 = 맨 위일 때만 · isParent = 산하가 있는 맨 위", () => {
    expect(f.membersOf("google")).toEqual(["google", "gdm", "gr"]); // google · google-deepmind · google-research
    expect(f.membersOf("gr")).toEqual(["google", "gdm", "gr"]);     // 구성원이 물어도 같은 계열
    expect(f.childrenOf("google")).toEqual(["gdm", "gr"]);
    expect(f.childrenOf("gdm")).toEqual([]);
    expect(f.isParent("google")).toBe(true);
    expect(f.isParent("gdm")).toBe(false);
    expect(f.isParent("mit")).toBe(false); // 산하 없는 맨 위
    expect(f.isParent("alphabet")).toBe(true); // 흡수된 상위의 산하가 흡수처로 올라왔다
    expect(f.membersOf("ghost")).toEqual(["ghost"]);
  });
  it("이름 = 계열 맨 위 이름(한 줄 표시) · 모르는 id는 null", () => {
    expect(f.nameOf("gdm")).toBe("Google");
    expect(f.nameOf("xlab")).toBe("Alphabet");
    expect(f.nameOf("mit")).toBe("MIT");
    expect(f.nameOf("ghost")).toBeNull();
  });
  it("순환(가드가 막지만) — 무한 루프 없이 멈춘다 · 같은 맵이면 같은 계열 객체(요청 안 재사용)", () => {
    const loop = institutionFamily(mapOf(row("a", { parentId: "b" }), row("b", { parentId: "a" })));
    expect(["a", "b"]).toContain(loop.topOf("a"));
    expect(institutionFamily(insts)).toBe(f);
  });
  it("loadInstitutionFamily — DB 기관 전량으로 같은 규칙", async () => {
    const db = await createTestDb();
    const g = await seedInstitution(db, "google", { name: "Google" });
    const dm = await seedInstitution(db, "google-deepmind", { name: "Google DeepMind", parentId: g });
    const fam = await loadInstitutionFamily(db);
    expect(fam.topOf(dm)).toBe(g);
    expect(fam.childrenOf(g)).toEqual([dm]);
  });
});

describe("familyPaperCounts — 계열 distinct 편수(두 자식에 걸린 논문 1편)", () => {
  const f = institutionFamily(mapOf(
    row("google"), row("gdm", { parentId: "google" }), row("gr", { parentId: "google" }), row("mit"),
  ));
  const links = [
    { paperId: "p1", institutionId: "gdm" }, { paperId: "p1", institutionId: "gr" }, // 두 자식에 함께 걸린 논문
    { paperId: "p2", institutionId: "gdm" },
    { paperId: "p3", institutionId: "google" },
    { paperId: "p3", institutionId: "gr" }, // 맨 위와 자식에 함께
    { paperId: "p4", institutionId: "mit" },
  ];
  // 11-16 실DB 같은 꼴: Google 직접 16 · 계열 distinct 50 · 자식 편수를 더하면 59(옛 /institutions 접기).
  it("맨 위 = 구성원 링크의 distinct(합이 아니다) · 직접 = 자기 링크 · 잎·산하 없는 기관은 두 수가 같다", () => {
    const c = familyPaperCounts(f, links);
    expect(c.get("google")).toEqual({ direct: 1, family: 3 }); // p1·p2·p3 — 더하면 1 + 2 + 2 = 5
    expect(c.get("gdm")).toEqual({ direct: 2, family: 2 });
    expect(c.get("gr")).toEqual({ direct: 2, family: 2 });
    expect(c.get("mit")).toEqual({ direct: 1, family: 1 });
  });
  it("직접 링크가 없는 맨 위도 계열 수를 얻는다 · 집합 투영은 맨 위만 family 키", () => {
    const sets = familyPaperSets(f, links.filter((l) => l.institutionId !== "google"));
    expect([...sets.family.get("google")!].sort()).toEqual(["p1", "p2", "p3"]);
    expect(sets.family.has("gdm")).toBe(false);
    expect(familyPaperCounts(f, links.filter((l) => l.institutionId !== "google")).get("google")).toEqual({ direct: 0, family: 3 });
  });
});
