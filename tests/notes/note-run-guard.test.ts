import { describe, it, expect } from "vitest";
import { isNoteRunLocked } from "@/notes/note-run-guard";

describe("note-run-guard/isNoteRunLocked", () => {
  const now = new Date("2026-07-25T12:00:00Z");
  it("미완 실행이 2시간 내면 잠김(중복 실행 방지·구독 한도 보호)", () => {
    expect(isNoteRunLocked({ startedAt: new Date("2026-07-25T11:00:00Z"), finishedAt: null }, now)).toBe(true);
  });
  it("미완이지만 2시간 초과면 좌초로 보고 통과(크래시 복구)", () => {
    expect(isNoteRunLocked({ startedAt: new Date("2026-07-25T09:00:00Z"), finishedAt: null }, now)).toBe(false);
  });
  it("완료된 실행은 잠그지 않는다", () => {
    expect(isNoteRunLocked({ startedAt: new Date("2026-07-25T11:59:00Z"), finishedAt: new Date("2026-07-25T11:59:30Z") }, now)).toBe(false);
  });
  it("이력 없음(null)이면 통과", () => {
    expect(isNoteRunLocked(null, now)).toBe(false);
  });
});
