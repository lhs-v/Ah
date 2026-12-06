/**
 * 호출 종류 선언(호출 종류 설계 §3) — src/jobs/call-kind-ids.ts · call-kinds.ts의 값·순수성 핀 + 도구 정책 핀.
 *
 * 왜 핀하나: 종류 id는 DB 정책 칸에 저장될 값이다(이름이 바뀌면 저장된 행이 조용히 고아가 된다 — ids.test.ts와 같은 이유).
 * 도구 정책(웹 검색)은 검증 러너가 대상의 종류(`verifier.kindOf`)로 `allowedToolsFor`를 읽는다 — 값이 바뀌면 검증 호출의 `--allowedTools`가 바뀐다.
 * 순수성: call-kind-ids.ts는 schema.ts(drizzle-kit이 경로 별칭 없이 읽는다)와 "use client" 화면이 함께 읽을 수 있어야 해서
 * ids.ts처럼 import가 0개여야 한다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { JOB_IDS, type JobId } from "@/jobs/ids";
import { JOB_META } from "@/jobs/registry-meta";
import { CALL_KIND_IDS, isCallKindId, type CallKindId } from "@/jobs/call-kind-ids";
import { CALL_KINDS, allowedToolsFor } from "@/jobs/call-kinds";

describe("호출 종류 id 정본", () => {
  it("call-kind-ids는 import가 없다", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src", "jobs", "call-kind-ids.ts"), "utf8");
    expect(src).not.toMatch(/^\s*import\s/m);
    expect(src).not.toMatch(/\brequire\(/);
  });

  it("CALL_KIND_IDS 14개 — 설계 §3 표 순서 그대로, 중복 없음", () => {
    expect([...CALL_KIND_IDS]).toEqual([
      "note", "suggest", "concept-sections", "author-identity", "author-affiliation",
      "institution-promote", "institution-profile", "benchmark-verify", "citation-verify", "venue-place", "venue-year",
      "first-page", "curate", "recommend-approach",
    ]);
    expect(new Set(CALL_KIND_IDS).size).toBe(CALL_KIND_IDS.length);
  });

  it("isCallKindId — 현행 종류 id만 참(잡 id·대소문자 변형·비문자열은 거짓)", () => {
    for (const k of CALL_KIND_IDS) expect(isCallKindId(k)).toBe(true);
    expect(isCallKindId("verify.author")).toBe(false);
    expect(isCallKindId("Note")).toBe(false);
    expect(isCallKindId("")).toBe(false);
    expect(isCallKindId(undefined)).toBe(false);
    expect(isCallKindId(7)).toBe(false);
  });
});

describe("호출 종류 선언", () => {
  it("공급자를 쓰는 잡마다 종류가 있고, 종류의 집 잡은 그 종류를 부른다", () => {
    for (const id of JOB_IDS) expect((JOB_META[id].kinds ?? []).length > 0).toBe(JOB_META[id].usesProvider);
    for (const k of CALL_KIND_IDS) expect(JOB_META[CALL_KINDS[k].home].kinds).toContain(k);
  });

  it("잡이 부르는 종류 — 설계 §3 표와 같고 수확 잡은 종류가 없다(잡 안 순서가 선언 순서다)", () => {
    const expected: Partial<Record<JobId, readonly CallKindId[]>> = {
      note: ["note", "suggest"], // 정리 노트가 이어 붙인 연결 제안도 이 잡이 부른다
      suggest: ["suggest"],
      enrich: ["concept-sections"],
      "verify.author": ["author-identity", "author-affiliation"],
      "verify.institution": ["institution-promote", "institution-profile"],
      "verify.benchmark": ["benchmark-verify"],
      "verify.citation": ["citation-verify"],
      "verify.venue": ["venue-place", "venue-year"],
      affiliations: ["first-page"],
      curate: ["curate"],
      recommend: ["recommend-approach"],
    };
    for (const id of JOB_IDS) expect(JOB_META[id].kinds, id).toEqual(expected[id]);
  });

  it("각 선언의 id는 키와 같다(복사해 붙이다 어긋난 항목이 없다)", () => {
    for (const k of CALL_KIND_IDS) expect(CALL_KINDS[k].id).toBe(k);
  });

  it("화면 이름과 줄임말은 겹치지 않는다", () => {
    expect(new Set(CALL_KIND_IDS.map((k) => CALL_KINDS[k].label)).size).toBe(CALL_KIND_IDS.length);
    expect(new Set(CALL_KIND_IDS.map((k) => CALL_KINDS[k].short)).size).toBe(CALL_KIND_IDS.length);
  });
});

describe("도구 정책 — 종류가 가진다", () => {
  it("도구 정책이 지금 검증기 값과 같다", () => {
    expect(allowedToolsFor("citation-verify")).toBeUndefined();
    for (const k of ["author-identity", "author-affiliation", "institution-promote", "institution-profile", "benchmark-verify", "venue-place", "venue-year"] as const)
      expect(allowedToolsFor(k)).toEqual(["WebSearch"]);
  });

  it("웹 검색을 안 쓰는 종류와 벤치마크 절에만 쓰는 절 보강은 도구 값이 없다(절 보강의 종별 판단은 enrich가 한다)", () => {
    for (const k of ["note", "suggest", "concept-sections", "first-page", "curate", "recommend-approach"] as const)
      expect(allowedToolsFor(k), k).toBeUndefined();
  });

  it("웹 검색 선언 — 쓰는 일곱 · 안 쓰는 여섯 · 벤치마크에만 쓰는 하나로 14종이 빠짐없이 갈린다", () => {
    const by = (w: "always" | "never" | "benchmark-only") => CALL_KIND_IDS.filter((k) => CALL_KINDS[k].webSearch === w);
    expect(by("always")).toEqual(["author-identity", "author-affiliation", "institution-promote", "institution-profile", "benchmark-verify", "venue-place", "venue-year"]);
    expect(by("never")).toEqual(["note", "suggest", "citation-verify", "first-page", "curate", "recommend-approach"]);
    expect(by("benchmark-only")).toEqual(["concept-sections"]);
  });
});
