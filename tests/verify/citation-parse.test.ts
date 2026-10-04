// 인용 verdict 파서(2026-10-04 인박스 스펙 §7) — 던지지 않고 빈손 착지 · 항목 단위 버림(dropped) · 일부만 읽혀도 읽힌 것만.
// 리뷰 반영: 쌍은 "P<n>" + 대조 키로만 가리킨다 — 맨 숫자(발췌 속 참고문헌 번호 [17]과 헷갈린 답)·다른 쌍의 키는 버린다 · 사유 300자 상한.
import { describe, it, expect } from "vitest";
import { CITATION_REASON_MAX, parseCitationVerdict } from "@/verify/citation/parse";

const ctx = { keys: ["kaaaaaa", "kbbbbbb", "kcccccc"] };
const j = (pairs: unknown) => JSON.stringify({ pairs });

describe("parseCitationVerdict", () => {
  it("정상 — 코드펜스·잡담 허용, 소문자 p도 받는다, 사유는 trim", () => {
    const raw = "```json\n" + j([
      { id: "P1", key: "kaaaaaa", verdict: "same", reason: " 제목·저자 일치 " },
      { id: "p2", key: "kbbbbbb", verdict: "different", reason: "후속작" },
      { id: "P3", key: "kcccccc", verdict: "unsure", reason: "발췌 잘림" },
    ]) + "\n```";
    expect(parseCitationVerdict(raw, ctx)).toEqual({
      decisions: [
        { index: 1, key: "kaaaaaa", verdict: "same", reason: "제목·저자 일치" },
        { index: 2, key: "kbbbbbb", verdict: "different", reason: "후속작" },
        { index: 3, key: "kcccccc", verdict: "unsure", reason: "발췌 잘림" },
      ],
      dropped: 0,
    });
  });

  it("빈손 착지 — JSON 아님·배열·pairs 없음·전부 무효면 null(던지지 않는다)", () => {
    expect(parseCitationVerdict("판정할 수 없습니다", ctx)).toBeNull();
    expect(parseCitationVerdict("[1, 2]", ctx)).toBeNull();
    expect(parseCitationVerdict('{"decisions": []}', ctx)).toBeNull();
    expect(parseCitationVerdict(j([]), ctx)).toBeNull();
    expect(parseCitationVerdict(j([{ id: "P9", key: "kaaaaaa", verdict: "same", reason: "r" }]), ctx)).toBeNull();
    expect(parseCitationVerdict("{ 깨진", ctx)).toBeNull();
  });

  it("🔴 쌍 혼동 — 맨 숫자 id(참고문헌 번호 모양)·다른 쌍의 키·키 없음은 어떤 쌍에도 붙지 않고 버린다", () => {
    const v = parseCitationVerdict(j([
      { id: 17, key: "kaaaaaa", verdict: "same", reason: "발췌의 [17]을 쌍 번호로 씀" },
      { id: "3", key: "kcccccc", verdict: "same", reason: "P 접두 없음" },
      { id: "P1", key: "kbbbbbb", verdict: "different", reason: "P1에 P2의 키" },
      { id: "P2", verdict: "same", reason: "키 없음" },
      { id: "P3", key: "kcccccc", verdict: "same", reason: "정상" },
    ]), ctx);
    expect(v).toEqual({ decisions: [{ index: 3, key: "kcccccc", verdict: "same", reason: "정상" }], dropped: 4 });
  });

  it("부분 — 번호 밖·중복·어휘 밖·사유 없음·객체 아님은 그 항목만 버리고 나머지는 산다 · 사유는 300자까지", () => {
    const v = parseCitationVerdict(j([
      { id: "P1", key: "kaaaaaa", verdict: "same", reason: "가".repeat(400) },
      { id: "P1", key: "kaaaaaa", verdict: "different", reason: "중복" },
      { id: "P0", key: "kaaaaaa", verdict: "same", reason: "범위 밖" },
      { id: "P2", key: "kbbbbbb", verdict: "maybe", reason: "어휘 밖" },
      { id: "P3", key: "kcccccc", verdict: "different", reason: "" },
      "문자열",
    ]), ctx);
    expect(v?.dropped).toBe(5);
    expect(v?.decisions).toHaveLength(1);
    expect(v?.decisions[0].reason).toHaveLength(CITATION_REASON_MAX);
  });
});
