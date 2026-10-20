/**
 * 개념 slug 예약어 — /concepts/<정적 세그먼트>(지금은 proposals)와 같은 slug의 개념은 그 페이지가 정적 경로에 가려진다
 * (Next App Router는 정적 세그먼트를 동적 [slug]보다 먼저 맞춘다). 예약어는 "이미 점유된 slug"로 읽혀 각 생성처의
 * **기존** 충돌 갈래를 탄다 — 새 분기를 만들지 않는다:
 *   · 자동 승인(auto-approve ③) — insert 충돌과 같은 갈래 → 점유자 없음 → rejected slug_taken
 *   · 사람 승인(note-channels 개념 insertEntity) — 생성 0행과 같은 갈래 → createFailedError
 *   · 분리 적용(curate/proposals) — 충돌 사다리 → base-2
 *   · CWC 시드·수확(harvest-cwc) — 같은 사다리(점유 집합 = 예약어만) → base-2
 * 각 생성처의 행동 단언은 그 모듈의 테스트에 있다(auto-approve·approve-suggestion·proposals·harvest-cwc).
 * 여기는 ① 헬퍼 ② 예약어 = /concepts 정적 형제 폴더 트립와이어(새 정적 형제가 생기면 예약어도 같이 늘어야 한다)
 * ③ 생성처가 헬퍼를 실제로 부른다(구조).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { RESERVED_CONCEPT_SLUGS, isReservedConceptSlug, pickFreeConceptSlug } from "@/notes/reserved-concept-slugs";

const ROOT = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

describe("예약 slug 헬퍼", () => {
  it("proposals는 예약어 · 그 밖은 아니다", () => {
    expect(isReservedConceptSlug("proposals")).toBe(true);
    expect(isReservedConceptSlug("proposals-2")).toBe(false);
    expect(isReservedConceptSlug("attention")).toBe(false);
  });
  it("사다리 — 예약어·점유 slug는 base-2, base-3 …으로 피한다 · 빈 자리면 그대로", () => {
    expect(pickFreeConceptSlug("attention")).toBe("attention");
    expect(pickFreeConceptSlug("proposals")).toBe("proposals-2");
    expect(pickFreeConceptSlug("proposals", new Set(["proposals-2"]))).toBe("proposals-3");
    expect(pickFreeConceptSlug("self-attention", new Set(["self-attention"]))).toBe("self-attention-2");
  });
});

describe("예약어 = /concepts 정적 형제 폴더(트립와이어)", () => {
  it("src/app/concepts 아래 [slug] 밖의 폴더 이름 전부가 예약어다", () => {
    const dirs = fs.readdirSync(path.join(ROOT, "src/app/concepts"), { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith("[") && !e.name.startsWith("(") && !e.name.startsWith("_"))
      .map((e) => e.name)
      .sort();
    // 정적 폴더는 전부 예약어여야 한다(반대는 아니다 — proposals는 2026-10-05에 화면을 지운 뒤에도 예약으로 남긴다:
    // 옛 북마크 /concepts/proposals가 같은 이름의 개념 페이지로 떨어지지 않게).
    for (const d of dirs) expect(RESERVED_CONCEPT_SLUGS.has(d)).toBe(true);
    expect(RESERVED_CONCEPT_SLUGS.has("proposals")).toBe(true);
  });
});

describe("생성처가 예약어를 기존 충돌 갈래로 태운다(구조)", () => {
  it.each([
    ["src/notes/auto-approve.ts", "isReservedConceptSlug(slug)"],
    ["src/notes/note-channels.ts", "isReservedConceptSlug(slug)"],
    ["src/curate/proposals.ts", "pickFreeConceptSlug("],
    ["src/ingest/harvest-cwc.ts", "pickFreeConceptSlug(m.slug)"],
  ])("%s", (file, needle) => {
    expect(read(file)).toContain(needle);
  });
  it("harvest-cwc는 시드·수확 두 삽입 지점 모두 — 2026-10-20부터 둘 다 upsertCwcMethod 한 곳을 지나고, 사다리는 그 안에서 한 번", () => {
    const src = read("src/ingest/harvest-cwc.ts");
    expect(src.split("await upsertCwcMethod(db,").length - 1).toBeGreaterThanOrEqual(2); // 시드·논문 수확 두 호출처
    expect(src.split("pickFreeConceptSlug(m.slug)").length - 1).toBe(1); // 사다리는 upsertCwcMethod 안 한 곳
    expect(src.split("db.insert(methods)").length - 1).toBe(1); // methods 삽입은 그 함수뿐(다른 삽입 지점이 생기면 사다리를 우회할 수 있다)
  });
});
