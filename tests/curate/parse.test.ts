/**
 * 큐레이터 파서(개념 층 스펙 §3.2) — **던지지 않는 빈손**(verify/institution parse 관례).
 * 이 파서가 카탈로그를 바꾸는 동작의 유일한 문지기라, 드롭 규칙을 한 표에 핀한다.
 *
 * 빈손이 null이 아니라 빈 결정인 이유: 호출부(T7 runCurate)가 바라는 것은 "이번 회차에 적용할 동작
 * 목록"이고, 없으면 빈 목록이 그 답이다. 다만 **못 읽은 출력과 할 일 없는 출력은 하류가 다르게
 * 행동한다**(수정 라운드 1 C): 묶음별 호출이 되면서 회차가 못 읽은 묶음에도 curated_at 도장을 찍고
 * 쌍이면 "다르다"까지 기억했는데, 둘 다 아무 답도 못 받은 회차의 결론으로 삼기엔 너무 무겁다.
 * 그래서 반환은 `{ decision, unreadable, droppedMergePairs }`이고, 이 파일은 그 세 칸을 다 핀한다.
 */
import { describe, it, expect } from "vitest";
import { parseCurateOutput, type CurateDecision } from "@/curate/parse";

const A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const C = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const D = "dddddddd-dddd-dddd-dddd-dddddddddddd";
const UNKNOWN = "99999999-9999-9999-9999-999999999999";
const known = new Set([A, B, C, D]);
// R3: split의 paperIds 어휘 — 이번 회차 후보의 papers[].id 합집합(T7이 만든다).
const P1 = "aaaa1111-1111-1111-1111-111111111111";
const P2 = "aaaa2222-2222-2222-2222-222222222222";
const knownPapers = new Set([P1, P2]);
const EMPTY: CurateDecision = { merge: [], rename: [], split: [], discard: [] };
/** 결정만 보는 단축 — 드롭 규칙 표는 이 축으로 읽는다. */
const parse = (raw: string) => parseCurateOutput(raw, known, knownPapers).decision;
/** 세 칸 전부 — unreadable·droppedMergePairs를 보는 자리. */
const parseFull = (raw: string) => parseCurateOutput(raw, known, knownPapers);

describe("parseCurateOutput", () => {
  it("정상 4동작 — 코드펜스·앞뒤 잡담을 벗기고 읽는다(extractJson 재사용)", () => {
    const raw = `정리했다.\n\`\`\`json\n${JSON.stringify({
      merge: [{ from: A, to: B, reason: "같은 것의 약어 표기" }],
      rename: [{ id: C, name: "Multi-latent Attention (MLA)", aliases: ["MLA"], reason: "표준 표기" }],
      split: [{ id: D, into: [{ name: "가", paperIds: [P1] }, { name: "나", paperIds: [P2] }], reason: "두 뜻" }],
      discard: [],
    })}\n\`\`\`\n끝.`;
    expect(parse(raw)).toEqual({
      merge: [{ from: A, to: B, reason: "같은 것의 약어 표기" }],
      rename: [{ id: C, name: "Multi-latent Attention (MLA)", aliases: ["MLA"], reason: "표준 표기" }],
      split: [{ id: D, into: [{ name: "가", paperIds: [P1] }, { name: "나", paperIds: [P2] }], reason: "두 뜻" }],
      discard: [],
    });
  });

  it("R3: split의 paperIds는 knownPaperIds 밖을 버리고, 논문이 안 남는 조각이 생겨 조각이 2개 미만이 되면 그 split을 버린다", () => {
    // ① 미지 논문 id만 섞인 경우 — 그 id만 빠지고 조각은 산다.
    const d = parse(JSON.stringify({ split: [
      { id: D, into: [{ name: "가", paperIds: [P1, "ffff0000-0000-0000-0000-000000000000"] }, { name: "나", paperIds: [P2] }], reason: "두 뜻" },
    ] }));
    expect(d.split).toEqual([{ id: D, into: [{ name: "가", paperIds: [P1] }, { name: "나", paperIds: [P2] }], reason: "두 뜻" }]);
    // ② 한 조각의 논문이 전부 미지 → 그 조각이 빠지고 남은 조각이 1개라 split 전체가 버려진다
    //    (조각에 논문이 없으면 재배분할 것이 없고, T6이 링크 0개짜리 개념을 만들게 된다).
    expect(parse(JSON.stringify({ split: [
      { id: D, into: [{ name: "가", paperIds: ["ffff0000-0000-0000-0000-000000000000"] }, { name: "나", paperIds: [P2] }], reason: "r" },
    ] })).split).toEqual([]);
    // ③ paperIds 자체가 없는 조각도 같다.
    expect(parse(JSON.stringify({ split: [
      { id: D, into: [{ name: "가" }, { name: "나" }], reason: "r" },
    ] })).split).toEqual([]);
  });

  it("항목 폐기 표 — 미지 id · 자기 병합 · reason 공백 · name 없음 · split 조각 1개 · id 없음", () => {
    const raw = JSON.stringify({
      merge: [
        { from: A, to: UNKNOWN, reason: "미지 to" },
        { from: UNKNOWN, to: B, reason: "미지 from" },
        { from: A, to: A, reason: "자기 병합" },
        { from: A, to: B, reason: "  " },
      ],
      rename: [{ id: C, aliases: [], reason: "이름 없음" }, { id: C, name: " ", aliases: [], reason: "빈 이름" }],
      split: [{ id: D, into: [{ name: "하나", paperIds: [P1] }], reason: "조각이 1개면 분리가 아니다" }],
      discard: [{ id: UNKNOWN, reason: "미지 id" }, { reason: "id 없음" }],
    });
    expect(parse(raw)).toEqual(EMPTY);
  });

  it("순환 A→B·B→A는 **둘 다** 버린다 — 어느 방향이 옳은지 출력만으로 알 수 없다(다음 회차에 다시 묻는다)", () => {
    const d = parse(JSON.stringify({
      merge: [{ from: A, to: B, reason: "r1" }, { from: B, to: A, reason: "r2" }, { from: C, to: D, reason: "r3" }],
    }));
    expect(d.merge).toEqual([{ from: C, to: D, reason: "r3" }]);
  });

  it("같은 id가 여러 동작에 걸리면 첫 동작만(merge → rename → split → discard 순)", () => {
    const d = parse(JSON.stringify({
      merge: [{ from: A, to: B, reason: "첫 동작" }],
      rename: [{ id: A, name: "새 이름", aliases: [], reason: "둘째 — 버려진다" }, { id: C, name: "C2", aliases: [], reason: "살아남는다" }],
      split: [{ id: C, into: [{ name: "가", paperIds: [P1] }, { name: "나", paperIds: [P2] }], reason: "셋째 — 버려진다" }],
      discard: [{ id: A, reason: "넷째 — 버려진다" }],
    }));
    expect(d.merge).toHaveLength(1);
    expect(d.rename.map((r) => r.id)).toEqual([C]);
    expect(d.split).toEqual([]);
    expect(d.discard).toEqual([]);
  });

  it("폐기된 항목은 자리를 먹지 않는다 — 같은 id의 뒤 항목이 유효하면 그쪽이 선다", () => {
    const d = parse(JSON.stringify({
      merge: [{ from: A, to: B, reason: "" }, { from: A, to: C, reason: "이쪽은 유효" }],
    }));
    expect(d.merge).toEqual([{ from: A, to: C, reason: "이쪽은 유효" }]);
  });

  it("빈손: JSON 없음 · 최상위 배열 · 배열 아닌 키 → 빈 결정(던지지 않는다)", () => {
    expect(parse("모르겠다")).toEqual(EMPTY);
    expect(parse("[1, 2]")).toEqual(EMPTY);
    expect(parse(JSON.stringify({ merge: "없음", rename: null }))).toEqual(EMPTY);
    expect(parse("")).toEqual(EMPTY);
  });

  /**
   * 수정 라운드 1 C — **못 읽음과 빈 답은 다른 사실이다.** 하류(T7)가 못 읽은 묶음에는 노출 도장도
   * "다르다" 기억도 남기지 않으므로, 이 판정이 틀리면 개념이 조용히 굶거나 쌍이 영영 박제된다.
   */
  it("unreadable: JSON을 못 뽑았거나 최상위가 객체가 아닐 때만 — 빈 배열은 **정상 답**이다", () => {
    for (const raw of ["모르겠다", "", "[1, 2]", "```json\n[]\n```"]) {
      expect(parseFull(raw).unreadable, raw).toBe(true);
    }
    // 규칙이 "빈 배열이 정상 답"(CURATE_EMPTY_RULE)이라 이쪽은 성공한 호출이다.
    for (const raw of ["{}", JSON.stringify(EMPTY), JSON.stringify({ merge: "없음", rename: null })]) {
      expect(parseFull(raw).unreadable, raw).toBe(false);
    }
  });

  /**
   * 수정 라운드 1 M1 — 파서가 **버린** merge 쌍도 "다르다"가 아니다. 순환(A→B ∧ B→A)은 LLM이 둘을
   * 같다고 말한 것이고 다만 방향이 애매했을 뿐인데, `decision.merge`만 보면 "병합 제안 없음"으로
   * 읽혀 그 쌍이 distinct로 박제된다(그리고 이름·정의가 바뀔 때까지 다시 안 올라온다).
   */
  it("droppedMergePairs: 순환·미지 id·근거 없음·회차 중복으로 버린 쌍을 부산물로 낸다(중복은 한 번)", () => {
    const d = parseFull(JSON.stringify({
      merge: [
        { from: A, to: B, reason: "r1" }, { from: B, to: A, reason: "r2" }, // 순환 — 둘 다 버려진다
        { from: A, to: B, reason: "r1 다시" },                              // 같은 쌍 반복
        { from: C, to: UNKNOWN, reason: "미지 to" },
        { from: C, to: D, reason: "" },                                     // 근거 없음
      ],
    }));
    expect(d.decision.merge).toEqual([]);
    expect(d.droppedMergePairs).toEqual([
      { from: A, to: B }, { from: B, to: A }, { from: C, to: UNKNOWN }, { from: C, to: D },
    ]);
  });

  it("살아남은 merge 쌍은 droppedMergePairs에 없다 — 두 칸은 겹치지 않는다", () => {
    const d = parseFull(JSON.stringify({
      merge: [{ from: A, to: B, reason: "유효" }, { from: A, to: C, reason: "회차 중복이라 버려진다" }],
    }));
    expect(d.decision.merge).toEqual([{ from: A, to: B, reason: "유효" }]);
    expect(d.droppedMergePairs).toEqual([{ from: A, to: C }]);
  });

  it("aliases·paperIds·이름은 문자열만 남기고 trim — 비문자열·빈 문자열·이름 없는 조각은 조용히 걸러진다", () => {
    const d = parse(JSON.stringify({
      rename: [{ id: A, name: " MLA ", aliases: [" mla ", 7, "", null], reason: " 표기 " }],
      split: [{ id: B, into: [{ name: " 가 ", paperIds: [` ${P1} `, 3] }, { name: "나", paperIds: [P2] }, { name: "  ", paperIds: [P1] }], reason: "r" }],
    }));
    expect(d.rename).toEqual([{ id: A, name: "MLA", aliases: ["mla"], reason: "표기" }]);
    expect(d.split).toEqual([{ id: B, into: [{ name: "가", paperIds: [P1] }, { name: "나", paperIds: [P2] }], reason: "r" }]);
  });
});
