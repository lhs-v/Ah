/**
 * "왜 보는가" 순수 규칙 + **클라 번들 트립와이어**(리뷰 1 #4).
 *
 * 업로드 독("use client")과 논문 페이지 헤더 편집이 상한·정규화를 쓴다. 그 둘이 drizzle 테이블
 * 실물을 든 모듈에서 값을 가져오면 스키마가 통째로 브라우저 번들에 실린다(journey/stage.ts·
 * entity-kind-tables.ts가 지키는 같은 분리 규율). tsc는 이 사고를 못 잡으므로 소스를 읽어 못박는다.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { normalizeWhyNote, WHY_NOTE_MAX } from "@/corpus/why-note-rules";

describe("normalizeWhyNote", () => {
  it("앞뒤 trim → 2000자 절단 → 빈 문자열은 null", () => {
    expect(WHY_NOTE_MAX).toBe(2000); // 2026-10-19 — 대화 포착 이어 쓰기가 300에서 잘렸다(스펙 §8)
    expect(normalizeWhyNote("  장기 기억 축으로 본다  ")).toBe("장기 기억 축으로 본다");
    expect(normalizeWhyNote("가".repeat(2001))).toHaveLength(2000);
    expect(normalizeWhyNote("가".repeat(301))).toHaveLength(301); // 옛 상한 300은 더 자르지 않는다
    expect(normalizeWhyNote("   ")).toBeNull();
    expect(normalizeWhyNote("")).toBeNull();
  });

  it("가운데 줄바꿈은 보존한다 — 대화 포착이 이어 쓴 두 문단이 사람의 편집 저장 뒤에도 남는다", () => {
    const note = "첫 이유\n\n[2026-10-19 대화] 둘째 이유";
    expect(normalizeWhyNote(`\n  ${note}  \n`)).toBe(note);
  });

  it("문자열이 아닌 값은 전부 null(누락·숫자·null — 입구마다 다르게 굴지 않는다)", () => {
    expect(normalizeWhyNote(undefined)).toBeNull();
    expect(normalizeWhyNote(null)).toBeNull();
    expect(normalizeWhyNote(42)).toBeNull();
    expect(normalizeWhyNote({ whyNote: "x" })).toBeNull();
  });
});

describe("클라 번들 규율", () => {
  it("why-note-rules.ts는 drizzle·@/db를 import하지 않는다(클라가 이 파일만 본다)", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src/corpus/why-note-rules.ts"), "utf8");
    const imports = [...src.matchAll(/^\s*import\s[^;]*?from\s+"([^"]+)"/gm)].map((m) => m[1]);
    expect(imports.filter((m) => m.includes("drizzle") || m.startsWith("@/db"))).toEqual([]);
  });

  it("클라 모듈은 규칙 파일에서만 가져온다(@/corpus/why-note 값 import 금지)", () => {
    for (const rel of ["src/app/home/upload-dock.tsx", "src/app/papers/[id]/why-note-edit.tsx"]) {
      const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
      expect(src).toContain('from "@/corpus/why-note-rules"');
      expect(src).not.toContain('from "@/corpus/why-note"');
    }
  });
});
