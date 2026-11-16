/**
 * 같은 이름 판정 한 벌(same-name.ts — 기관 스펙 §5.3·§5.5·§6, 2026-11-16) — 순수.
 *   비교 키: 대소문자·구두점·발음 구별 기호·머리 "The"·꼬리 법인 접미만 고르고, 괄호 속·약어·어순·언어는 그대로 둔다(같다고 단정할 근거가 없다).
 *   색인: 흡수되지 않은 행 먼저(충돌 접미 작은 쪽) → 흡수된 같은 이름 행만 있으면 흡수처 끝. 후보: 판정이 아니라 프롬프트가 보여 줄 닮은 기관.
 * 예시는 11-16 실DB의 쌍둥이(UCLA ×3 · UT Austin ×3 · Université de Montréal ×2 · UC San Diego 쉼표 · NTT, Inc. ×2 · The University of Chicago).
 */
import { describe, it, expect } from "vitest";
import {
  compareSameNameRows, institutionNameKey, nameCandidateMatcher, nearNameKeys, sameNameIndex, slugSuffix, type NameRow,
} from "@/institutions/same-name";

describe("institutionNameKey — 같은 기관 판정의 유일한 키", () => {
  it("대소문자·구두점·발음 구별 기호·머리 The·꼬리 법인 접미(Inc./Inc/Ltd.)·& — 같은 키", () => {
    const same: [string, string][] = [
      ["University of California San Diego", "University of California, San Diego"],
      ["Université de Montréal", "Universite de Montreal"],
      ["The University of Chicago", "University of Chicago"],
      ["NTT, Inc.", "NTT Inc"],
      ["Zoom Communications, Inc.", "zoom communications"],
      ["University of Wisconsin–Madison", "University of Wisconsin-Madison"],
      ["Texas A&M University", "Texas A and M University"],
      ["THE OHIO STATE UNIVERSITY", "the ohio state university"],
    ];
    for (const [a, b] of same) expect(institutionNameKey(a), `${a} ≡ ${b}`).toBe(institutionNameKey(b));
    expect(institutionNameKey("Université de Montréal")).toBe("universite de montreal");
  });
  it("괄호 속은 이름의 일부(다른 캠퍼스) · 약어·어순·언어는 다른 키 · 'The' 하나뿐인 이름은 그대로 · 빈 이름은 빈 키", () => {
    expect(institutionNameKey("The Hong Kong University of Science and Technology (Guangzhou)"))
      .not.toBe(institutionNameKey("The Hong Kong University of Science and Technology"));
    expect(institutionNameKey("UCLA")).not.toBe(institutionNameKey("University of California, Los Angeles"));
    expect(institutionNameKey("Technische Universität Darmstadt")).not.toBe(institutionNameKey("Technical University of Darmstadt"));
    expect(institutionNameKey("University of Arizona")).not.toBe(institutionNameKey("Arizona University"));
    expect(institutionNameKey("The")).toBe("the");
    expect(institutionNameKey(" — ")).toBe("");
    expect(institutionNameKey("ガス研究所")).not.toBe(institutionNameKey("カス研究所")); // 라틴 결합 부호만 뗀다(탁점은 글자다)
  });
});

describe("slugSuffix · compareSameNameRows — 먼저 생긴 행", () => {
  it("이름의 slug 바탕 뒤 -N만 충돌 접미 · 바탕 그대로·손수 slug는 1 · 같으면 slug 순", () => {
    expect(slugSuffix({ slug: "university-of-california-los-angeles", name: "University of California, Los Angeles" })).toBe(1);
    expect(slugSuffix({ slug: "university-of-california-los-angeles-3", name: "University of California, Los Angeles" })).toBe(3);
    expect(slugSuffix({ slug: "web-3", name: "Web 3" })).toBe(1); // 이름에 든 숫자는 접미가 아니다
    expect(slugSuffix({ slug: "web-3-2", name: "Web 3" })).toBe(2);
    expect(slugSuffix({ slug: "uc-berkeley", name: "University of California, Berkeley" })).toBe(1);
    const rows = [
      { slug: "the-university-of-texas-at-austin-3", name: "The University of Texas at Austin" },
      { slug: "the-university-of-texas-at-austin", name: "The University of Texas at Austin" },
      { slug: "the-university-of-texas-at-austin-2", name: "The University of Texas at Austin" },
    ];
    expect([...rows].sort(compareSameNameRows).map((r) => r.slug)).toEqual([
      "the-university-of-texas-at-austin", "the-university-of-texas-at-austin-2", "the-university-of-texas-at-austin-3",
    ]);
  });
});

describe("sameNameIndex — 같은 이름의 기존 기관", () => {
  const row = (id: string, slug: string, name: string, mergedIntoId: string | null = null): NameRow => ({ id, slug, name, mergedIntoId });
  it("흡수되지 않은 행 먼저(충돌 접미 작은 쪽) · 흡수된 같은 이름 행만 있으면 흡수처 끝(via) · 없으면 null · add 뒤엔 찾는다", () => {
    const idx = sameNameIndex([
      row("u3", "university-of-california-los-angeles-3", "University of California, Los Angeles"),
      row("u1", "university-of-california-los-angeles", "University of California, Los Angeles"),
      row("gdm", "google-deepmind", "Google DeepMind"),
      row("gb", "google-brain", "Google Brain", "gdm"),
      row("old", "old-lab", "Old Lab", "mid"), row("mid", "mid-lab", "Mid Lab", "gdm"), // 흡수 사슬 두 겹 — 끝까지
      row("loop1", "loop-a", "Loop A", "loop2"), row("loop2", "loop-b", "Loop B", "loop1"),
    ]);
    expect(idx.find("University of California Los Angeles")).toEqual({ id: "u1", slug: "university-of-california-los-angeles", name: "University of California, Los Angeles", via: null });
    expect(idx.find("google brain")).toEqual({ id: "gdm", slug: "google-deepmind", name: "Google DeepMind", via: { slug: "google-brain", name: "Google Brain" } });
    expect(idx.find("Old Lab")?.id).toBe("gdm");
    expect(idx.find("Loop A")).toBeNull(); // 순환 — 접지 않는다
    expect(idx.find("Stanford University")).toBeNull();
    expect(idx.find("")).toBeNull();
    idx.add(row("s", "stanford-university", "Stanford University"));
    expect(idx.find("The Stanford University")?.id).toBe("s");
  });
});

describe("nameCandidateMatcher — 승격 프롬프트의 이름이 닮은 기존 기관", () => {
  const entries = [
    { id: "ucla", slug: "university-of-california-los-angeles", names: ["University of California, Los Angeles", "Samueli School, UCLA"] },
    { id: "ucsd", slug: "university-of-california-san-diego", names: ["University of California San Diego"] },
    { id: "ut", slug: "the-university-of-texas-at-austin", names: ["The University of Texas at Austin"] },
    { id: "utd", slug: "the-university-of-texas-at-dallas", names: ["The University of Texas at Dallas"] },
    { id: "penn", slug: "university-of-pennsylvania", names: ["University of Pennsylvania"] },
    { id: "mit", slug: "mit", names: ["MIT"] },
    { id: "nus", slug: "national-university-of-singapore", names: ["National University of Singapore"] },
    { id: "stanford", slug: "stanford-university", names: ["Stanford University"] },
  ];
  const match = nameCandidateMatcher(entries);
  it("같은 키 100 · 약어 80(UCLA·NUS·MIT ↔ 풀어 쓴 이름) · 낱말 겹침 · 앞부분(Penn ↔ Pennsylvania) · 흔한 낱말만 겹치면 후보가 아니다", () => {
    expect(match("UCLA", 8)).toEqual(["ucla"]);
    expect(match("NUS", 8)).toEqual(["nus"]);
    expect(match("Massachusetts Institute of Technology", 8)).toEqual(["mit"]);
    expect(match("UT-Austin", 8)).toEqual(["ut"]);
    expect(match("Penn", 8)).toEqual(["penn"]);
    expect(match("Samueli School of Engineering", 8)).toEqual(["ucla"]); // 그 기관을 부르는 원장 표기도 이름
    expect(match("University of Somewhere", 8)).toEqual([]); // "University of"만 겹침
    expect(match("UC San Diego", 8)[0]).toBe("ucsd");
  });
  it("점수 내림 → slug · limit", () => {
    expect(match("University of Texas", 8)).toEqual(["the-university-of-texas-at-austin", "the-university-of-texas-at-dallas"].map((s) => entries.find((e) => e.slug === s)!.id));
    expect(match("The University of Texas at Dallas", 8)[0]).toBe("utd"); // 같은 키 100이 낱말 겹침보다 먼저
    expect(match("University of Texas", 1)).toEqual(["ut"]);
    expect(match("University of Texas", 0)).toEqual([]);
  });
});

describe("nearNameKeys — 합치지 않고 알릴 쌍", () => {
  it("괄호 속만 다름(paren) · 낱말 순서만 다름(order)", () => {
    const a = nearNameKeys("The Hong Kong University of Science and Technology (Guangzhou)");
    const b = nearNameKeys("The Hong Kong University of Science and Technology");
    expect(a.paren).toBe(b.paren);
    expect(nearNameKeys("University of Arizona").order).toBe(nearNameKeys("Arizona University").order);
    expect(nearNameKeys("Arizona State University").order).not.toBe(nearNameKeys("University of Arizona").order);
  });
});
