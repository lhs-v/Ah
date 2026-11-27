/**
 * 저자 페이지 머리의 소개 자리 시안(2026-11-27 — 사용자 "사람에 대한 cv 같은 페이지 인데 보통 그사람에 대한 내용이 위에 보이잖아 …
 * 단순 배치를 위로 쭉 늘려서 보여주는 방법 말고"). 고른 뒤 토글(?intro=)은 걷는다.
 * - introVariantOf: 주소 값 → 시안(모르는 값은 지금 그대로)
 * - withoutSubject: 이름 바로 아래 한 줄로 쓸 때 소개 첫머리의 "이름는/은/이/가 "를 뗀다(주어가 겹친다) — 실DB 소개 328개 중 321개가 이 꼴
 */
import { describe, it, expect } from "vitest";
import { INTRO_VARIANTS, introVariantOf, withoutSubject } from "@/authors/intro";

describe("introVariantOf — ?intro= 값", () => {
  it("a·b·c는 그 시안, 없거나 모르는 값은 지금 그대로(none)", () => {
    expect(INTRO_VARIANTS).toEqual(["none", "a", "b", "c"]);
    expect(introVariantOf("a")).toBe("a");
    expect(introVariantOf("c")).toBe("c");
    for (const v of [undefined, null, "", "d", "A"]) expect(introVariantOf(v)).toBe("none");
  });
});

describe("withoutSubject — 한 줄 소개의 주어 떼기", () => {
  it("이름 + 는·은·이·가 + 빈칸으로 시작하면 뗀다", () => {
    expect(withoutSubject("Kyle Lo는 대규모 언어 모델의 사전학습을 연구한다(홈페이지). Allen에서 일했다.", ["Kyle Lo"]))
      .toBe("대규모 언어 모델의 사전학습을 연구한다(홈페이지). Allen에서 일했다.");
    expect(withoutSubject("Zhigang Yan은 DeepSeek-V3 보고서에 참여했다.", ["Zhigang Yan"])).toBe("DeepSeek-V3 보고서에 참여했다.");
  });
  it("다른 표기로 시작해도 뗀다 · 이름이 아니거나 조사가 다르면 그대로", () => {
    expect(withoutSubject("I. Sutskever는 SSI를 세웠다.", ["Ilya Sutskever", "I. Sutskever"])).toBe("SSI를 세웠다.");
    expect(withoutSubject("Microsoft는 그를 소개했다.", ["Kyle Lo"])).toBe("Microsoft는 그를 소개했다.");
    expect(withoutSubject("Kyle Lo의 연구는 데이터를 다룬다.", ["Kyle Lo"])).toBe("Kyle Lo의 연구는 데이터를 다룬다.");
    expect(withoutSubject("Kyle Lone는 다른 사람이다.", ["Kyle Lo"])).toBe("Kyle Lone는 다른 사람이다.");
  });
});

// 파편화 금지(사용자 2026-11-27 "당연하지만 파편화하지는 않게") — 소개 글은 지도 카드와 저자 페이지가 같은 함수로 만든다(정의·usage 절 첫 문단 평문).
describe("introLeadOf — 소개 글의 한 자리", () => {
  it("절 첫 문단을 평문으로(링크 대괄호를 뗀다) · 절이 없으면 null", async () => {
    const { introLeadOf } = await import("@/graph/entity-card");
    const at = new Date("2026-11-27T00:00:00Z");
    const sections = {
      definition: { text: "Ion Stoica는 EECS 교수다. ([소속 페이지](https://example.edu))\n\n둘째 문단.", actor: "llm" as const, lockedAt: null, updatedAt: at },
      usage: { text: "2024년에는 서재 논문에 참여했다.", actor: "llm" as const, lockedAt: null, updatedAt: at },
    };
    expect(introLeadOf(sections)).toBe("Ion Stoica는 EECS 교수다. (소속 페이지)");
    expect(introLeadOf(sections, "usage")).toBe("2024년에는 서재 논문에 참여했다.");
    expect(introLeadOf({})).toBeNull();
  });
});
