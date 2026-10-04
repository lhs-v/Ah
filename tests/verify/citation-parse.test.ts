// 인용 verdict 파서(2026-10-04 인박스 스펙 §7) — 던지지 않고 빈손 착지 · 항목 단위 버림(dropped) · 일부만 읽혀도 읽힌 것만.
import { describe, it, expect } from "vitest";
import { parseCitationVerdict } from "@/verify/citation/parse";

const ctx = { size: 3 };
const j = (pairs: unknown) => JSON.stringify({ pairs });

describe("parseCitationVerdict", () => {
  it("정상 — 코드펜스·잡담 허용, 번호 문자열도 받는다, 사유는 trim", () => {
    const raw = "```json\n" + j([
      { id: 1, verdict: "same", reason: " 제목·저자 일치 " },
      { id: "2", verdict: "different", reason: "후속작" },
      { id: 3, verdict: "unsure", reason: "발췌 잘림" },
    ]) + "\n```";
    expect(parseCitationVerdict(raw, ctx)).toEqual({
      decisions: [
        { index: 1, verdict: "same", reason: "제목·저자 일치" },
        { index: 2, verdict: "different", reason: "후속작" },
        { index: 3, verdict: "unsure", reason: "발췌 잘림" },
      ],
      dropped: 0,
    });
  });

  it("빈손 착지 — JSON 아님·배열·pairs 없음·전부 무효면 null(던지지 않는다)", () => {
    expect(parseCitationVerdict("판정할 수 없습니다", ctx)).toBeNull();
    expect(parseCitationVerdict("[1, 2]", ctx)).toBeNull();
    expect(parseCitationVerdict('{"decisions": []}', ctx)).toBeNull();
    expect(parseCitationVerdict(j([]), ctx)).toBeNull();
    expect(parseCitationVerdict(j([{ id: 9, verdict: "same", reason: "r" }]), ctx)).toBeNull();
    expect(parseCitationVerdict("{ 깨진", ctx)).toBeNull();
  });

  it("부분 — 번호 밖·중복·어휘 밖·사유 없음·객체 아님은 그 항목만 버리고 나머지는 산다", () => {
    const v = parseCitationVerdict(j([
      { id: 1, verdict: "same", reason: "ok" },
      { id: 1, verdict: "different", reason: "중복" },
      { id: 0, verdict: "same", reason: "범위 밖" },
      { id: 2, verdict: "maybe", reason: "어휘 밖" },
      { id: 3, verdict: "different", reason: "" },
      { id: 2.5, verdict: "same", reason: "정수 아님" },
      "문자열",
    ]), ctx);
    expect(v).toEqual({ decisions: [{ index: 1, verdict: "same", reason: "ok" }], dropped: 6 });
  });
});
