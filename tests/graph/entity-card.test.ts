/**
 * 지도 `기관·저자로 찾기` 카드의 정체(src/graph/entity-card.ts · 지도 UX 스펙 §12 — 2026-11-26 사용자 "기관 저자 탭도 — 지금은 이름만").
 * 재료는 저자·기관 페이지와 같은 한 벌: 소개 = 정의 절 첫 문단 평문 · 저자 = 페이지 머리의 지금 소속 + 소속 이력 · 기관 = 페이지 사람 표와 같은 사람·순서.
 *
 *   P1(2020) alice·bob·carol @Google
 *   P2(2021) alice@Google · bob@DeepMind(Google 산하) · carol@Google · dan@OpenAI
 *   P3(2022) alice@OpenAI · bob@DeepMind · carol@Google · eve@OpenAI
 *   P4(2023) dan@OpenAI · eve@OpenAI · carol@Google
 */
import { describe, it, expect } from "vitest";
import { entitySections } from "@/db/schema";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import { CARD_PEOPLE_SHOWN, loadEntityCardIdentity } from "@/graph/entity-card";
import { loadEntityMap } from "@/entity-map/load";
import { createTestDb } from "../helpers/db";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "../institutions/fixture";

const text = (segs: { text: string }[]) => segs.map((s) => s.text).join("");

async function world() {
  const db = await createTestDb();
  const g = await seedInstitution(db, "google", { name: "Google" });
  const d = await seedInstitution(db, "deepmind", { name: "DeepMind", parentId: g });
  const o = await seedInstitution(db, "openai", { name: "OpenAI" });
  await seedAlias(db, "Google", g); await seedAlias(db, "DeepMind", d); await seedAlias(db, "OpenAI", o);
  const alice = await seedAuthorRow(db, "alice", { name: "Alice", currentAffiliation: "OpenAI" });
  const bob = await seedAuthorRow(db, "bob", { name: "Bob" });
  const carol = await seedAuthorRow(db, "carol", { name: "Carol" });
  const dan = await seedAuthorRow(db, "dan", { name: "Dan" });
  const eve = await seedAuthorRow(db, "eve", { name: "Eve" });
  const p1 = await seedPaper(db, { title: "P1", date: "2020-03-01" });
  const p2 = await seedPaper(db, { title: "P2", date: "2021-03-01" });
  const p3 = await seedPaper(db, { title: "P3", date: "2022-03-01" });
  const p4 = await seedPaper(db, { title: "P4", date: "2023-03-01" });
  await linkAuthor(db, p1, alice, 0, "Google"); await linkAuthor(db, p1, bob, 1, "Google"); await linkAuthor(db, p1, carol, 2, "Google");
  await linkAuthor(db, p2, alice, 0, "Google"); await linkAuthor(db, p2, bob, 1, "DeepMind"); await linkAuthor(db, p2, carol, 2, "Google"); await linkAuthor(db, p2, dan, 3, "OpenAI");
  await linkAuthor(db, p3, alice, 0, "OpenAI"); await linkAuthor(db, p3, bob, 1, "DeepMind"); await linkAuthor(db, p3, carol, 2, "Google"); await linkAuthor(db, p3, eve, 3, "OpenAI");
  await linkAuthor(db, p4, dan, 0, "OpenAI"); await linkAuthor(db, p4, eve, 1, "OpenAI"); await linkAuthor(db, p4, carol, 2, "Google");
  await rebuildPaperInstitutions(db);
  await db.insert(entitySections).values([
    { entityKind: "author", entityId: alice, sectionKey: "definition", text: "Alice는 **언어 모델**을 다룬 연구자다. (서재 논문)\n\n둘째 문단은 카드에 없다.", actor: "llm" },
    { entityKind: "institution", entityId: g, sectionKey: "definition", text: "Google은 [Alphabet](https://abc.xyz) 산하 기술 기업이다.", actor: "llm" },
  ]);
  return { db };
}

describe("loadEntityCardIdentity", () => {
  it("저자 — 소개 첫 문단 평문 · 페이지 머리의 지금 소속(확인 기록이 있으면 그 기관 · 없으면 `확인된 기록 없음`) · 소속 이력(자리 줄 — 오래된 것부터)", async () => {
    const { db } = await world();
    const c = await loadEntityCardIdentity(db, "author", "alice");
    if (c?.kind !== "author") throw new Error("저자 카드가 아니다");
    expect(c.intro).toBe("Alice는 언어 모델을 다룬 연구자다. (서재 논문)");
    expect(c.now.checked).toBe(true); // current_affiliation OpenAI — 저자 페이지 머리와 같은 셈
    expect(text(c.now.segs)).toContain("OpenAI");
    expect(c.history.map((l) => text(l.cells[0]))).toEqual(["Google", "OpenAI"]);
    expect(text(c.history[0].cells[1])).toContain("2020–2021");
    expect(c.historyMore).toBe(0);
    const bob = await loadEntityCardIdentity(db, "author", "bob");
    if (bob?.kind !== "author") throw new Error("저자 카드가 아니다");
    expect(bob.now.checked).toBe(false);
    expect(text(bob.now.segs)).toContain("확인된 기록 없음");
  });

  it("기관 — 소개 첫 문단 평문(링크는 글만) · 사람 = 기관 페이지 사람 표와 같은 순서(그 기관 소속으로 적힌 논문 많은 순) 앞 CARD_PEOPLE_SHOWN명 · 전체 수", async () => {
    const { db } = await world();
    const c = await loadEntityCardIdentity(db, "institution", "google");
    if (c?.kind !== "institution") throw new Error("기관 카드가 아니다");
    expect(c.intro).toBe("Google은 Alphabet 산하 기술 기업이다.");
    expect(c.people.map((l) => text(l.cells[0]))).toEqual(["Carol", "Bob", "Alice"]); // 4편 · 3편(DeepMind 포함 — 계열) · 2편
    expect(text(c.people[0].cells[1])).toMatch(/^2020–2023\s·\s4편$/); // 기관 페이지 사람 표의 둘째 칸 그대로(덩이 사이는 붙는 빈칸)
    expect(c.peopleTotal).toBe(3);
    expect(c.peopleHead).toBe("논문에 Google 소속으로 적힌 사람 3명"); // 기관 페이지 사람 표가 처음 여는 보기의 머리 글 그대로
    expect(CARD_PEOPLE_SHOWN).toBe(5);
  });

  it("소개가 없으면 null · 없는 slug는 null", async () => {
    const { db } = await world();
    const bob = await loadEntityCardIdentity(db, "author", "bob");
    expect(bob?.intro).toBeNull();
    expect(await loadEntityCardIdentity(db, "author", "nobody")).toBeNull();
    expect(await loadEntityCardIdentity(db, "institution", "nowhere")).toBeNull();
  });
});

describe("목록 줄의 소속 한 마디(EntityNode.affiliation — 저자 렌즈)", () => {
  it("지금 소속이 확인된 사람 = 그 기관(해 없이) · 아니면 소속 이력의 마지막 줄(그때 이름 + 해) — 저자 페이지 머리·이력과 같은 함수", async () => {
    const { db } = await world();
    const m = await loadEntityMap(db, "author", { collapseParents: true, minPapers: 2 });
    const by = (slug: string) => m.nodes.find((n) => n.slug === slug)!;
    expect(by("alice").affiliation).toEqual({ name: "OpenAI", years: null, checked: true });
    expect(by("carol").affiliation).toEqual({ name: "Google", years: "2020–2023", checked: false });
    const card = await loadEntityCardIdentity(db, "author", "carol");
    if (card?.kind !== "author") throw new Error("저자 카드가 아니다");
    const last = card.history[card.history.length - 1];
    expect([text(last.cells[0]), text(last.cells[1])]).toEqual(["Google", "2020–2023"]); // 카드·페이지의 마지막 이력 줄과 같은 말
  });
});

