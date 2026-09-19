/**
 * Pass B 출력 파서의 **상한 층**(인박스 여정 §5 — T6). 구조 파싱(근거 없는 제안 드롭·키 부재 하위호환)은
 * types.test.ts가 이미 못박고 있고, 여기 있는 것은 그 위에 얹힌 정책이다: 새 엔티티(isNew:true) 제안은
 * 채널마다 논문당 SUGGEST_NEW_CAP개까지만 받고 초과분은 버리되 **몇 개 버렸는지는 남긴다**(droppedOverCap).
 *
 * 상한을 파서에 둔 이유: 인입(ingestSuggestions)에 두면 dedup 강등 뒤에 세게 되는데, 그러면 "LLM이 몇 개를
 * 발명했나"와 "몇 개가 신규로 살아남았나"가 한 숫자에 섞인다. 파서 층에서 자르면 드롭 수가 **LLM 출력의
 * 과잉**을 정직하게 센다(dedup 강등은 그 뒤에 별도로 일어난다).
 */
import { describe, it, expect } from "vitest";
import { parseSuggestOutput, SUGGEST_NEW_CAP } from "@/notes/types";

const prop = (slug: string, isNew: boolean) => ({ slug, reason: `r-${slug}`, quotes: [`q-${slug}`], isNew });

describe("parseSuggestOutput — 새 엔티티 상한(SUGGEST_NEW_CAP)", () => {
  // 값의 단일 원천은 src/notes/types.ts다(R1 — schema에 두지 않는다: 클라 번들 규율, types.ts 머리 도크).
  // 거울이 없으므로 이 핀은 "두 곳이 어긋났나"가 아니라 "스펙 §5의 숫자가 그대로인가"를 지킨다.
  it("상한 값은 3이다(단일 원천 — src/notes/types.ts)", () => {
    expect(SUGGEST_NEW_CAP).toBe(3);
  });

  it("conceptLinks·benchmarkLinks의 isNew:true는 채널마다 상한까지만, 출력 순서대로 앞에서 남긴다", () => {
    const raw = JSON.stringify({
      taskLinks: [],
      conceptLinks: [prop("c1", true), prop("c2", true), prop("c3", true), prop("c4", true), prop("c5", true)],
      benchmarkLinks: [prop("b1", true), prop("b2", true), prop("b3", true), prop("b4", true)],
    });
    const out = parseSuggestOutput(raw);
    expect(out.conceptLinks.map((p) => p.slug)).toEqual(["c1", "c2", "c3"]); // 뒤 2개 드롭
    expect(out.benchmarkLinks.map((p) => p.slug)).toEqual(["b1", "b2", "b3"]); // 뒤 1개 드롭
    expect(out.droppedOverCap).toBe(3); // 채널 합산(2 + 1)
  });

  it("isNew:false는 상한이 없고, 상한은 그 사이에서도 **출력 순서**를 보존한다", () => {
    const raw = JSON.stringify({
      taskLinks: [],
      conceptLinks: [
        prop("keep-old-1", false), prop("new-1", true), prop("keep-old-2", false),
        prop("new-2", true), prop("keep-old-3", false), prop("new-3", true),
        prop("new-4", true), prop("keep-old-4", false),
      ],
      benchmarkLinks: [],
    });
    const out = parseSuggestOutput(raw);
    // 기존 어휘(isNew:false)는 자동 링크 경로라 무제한 — 상한의 목적은 "한 논문이 개념 목록을 부풀리는 것" 차단.
    expect(out.conceptLinks.map((p) => p.slug)).toEqual([
      "keep-old-1", "new-1", "keep-old-2", "new-2", "keep-old-3", "new-3", "keep-old-4",
    ]);
    expect(out.droppedOverCap).toBe(1); // new-4만 드롭
  });

  it("taskLinks에는 상한이 없다(새 태스크는 CWC 분류축이라 발명 압력이 다르다 — 스펙 §5는 개념·벤치마크만 든다)", () => {
    const raw = JSON.stringify({
      taskLinks: [prop("t1", true), prop("t2", true), prop("t3", true), prop("t4", true), prop("t5", true)],
      conceptLinks: [], benchmarkLinks: [],
    });
    const out = parseSuggestOutput(raw);
    expect(out.taskLinks).toHaveLength(5);
    expect(out.droppedOverCap).toBe(0);
  });

  it("상한에 걸리지 않는 정상 출력은 droppedOverCap 0이고, 근거 없는 제안은 상한을 소모하지 않는다", () => {
    const raw = JSON.stringify({
      taskLinks: [],
      conceptLinks: [
        { slug: "no-evidence", reason: "", quotes: [], isNew: true }, // 구조 단계에서 드롭 — 상한 칸을 먹지 않는다
        prop("c1", true), prop("c2", true), prop("c3", true),
      ],
      benchmarkLinks: [],
    });
    const out = parseSuggestOutput(raw);
    expect(out.conceptLinks.map((p) => p.slug)).toEqual(["c1", "c2", "c3"]);
    expect(out.droppedOverCap).toBe(0);
  });

  it("areaSuggest 키가 있어도 무시한다(구 프롬프트로 만든 출력·구 노트 재파싱 하위호환)", () => {
    const raw = JSON.stringify({
      areaSuggest: { slug: "lm", reason: "구 출력", quotes: ["q"] },
      taskLinks: [], conceptLinks: [], benchmarkLinks: [],
    });
    const out = parseSuggestOutput(raw);
    expect(out).not.toHaveProperty("areaSuggest");
    expect(out).toEqual({ taskLinks: [], conceptLinks: [], benchmarkLinks: [], droppedOverCap: 0 });
  });
});
