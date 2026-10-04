/**
 * 강멘션 술어 한 벌(audit A32) — 계보 카드·인용 검토 칩이 리터럴 3으로 MENTION_STRONG_COUNT를 우회했고,
 * TierBadge는 experiment 절을 빠뜨렸다. 판정은 tier.ts의 isStrongMention·mentionSuffix 하나를 쓴다.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { decideTier, isStrongMention, mentionSuffix, MENTION_STRONG_COUNT } from "@/citations/tier";
import { TierBadge } from "@/app/ui";

describe("isStrongMention", () => {
  it("method·experiment 절이거나 MENTION_STRONG_COUNT회 이상", () => {
    expect(isStrongMention(["method"], 1)).toBe(true);
    expect(isStrongMention(["experiment"], 1)).toBe(true);
    expect(isStrongMention(["intro"], MENTION_STRONG_COUNT)).toBe(true);
    expect(isStrongMention(["intro"], MENTION_STRONG_COUNT - 1)).toBe(false);
    expect(isStrongMention([], 0)).toBe(false);
  });

  it("decideTier의 멘션 신호와 같다", () => {
    for (const [sections, n] of [[["intro"], MENTION_STRONG_COUNT], [["related"], 1], [["experiment"], 0]] as const) {
      const load = decideTier({ influential: false, intents: [], mentionCount: n, sections: [...sections], triangleImplied: false }).tier === "load";
      expect(load).toBe(isStrongMention(sections, n));
    }
  });
});

describe("mentionSuffix", () => {
  it("method 우선, 다음 experiment, 없으면 빈 문자열", () => {
    expect(mentionSuffix(["experiment", "method"])).toBe(" ·Methods§");
    expect(mentionSuffix(["experiment"])).toBe(" ·Exp§");
    expect(mentionSuffix(["intro"])).toBe("");
  });
});

describe("사본이 상수를 우회하지 않는다", () => {
  it("계보 카드·인용 검토에 리터럴 `>= 3` 강멘션 판정이 없다", () => {
    const bad = ["src/app/graph/lineage-card.tsx", "src/app/inbox/citation-card.tsx"].filter((f) =>
      /mentionCount(?: \?\? 0\))? >= 3/.test(fs.readFileSync(path.join(process.cwd(), f), "utf8")));
    expect(bad).toEqual([]);
  });

  it("TierBadge는 experiment 절도 표기한다", () => {
    const html = renderToStaticMarkup(<TierBadge tier="load" grade={1} influential={false} mentionCount={2} sections={["experiment"]} />);
    expect(html).toContain("실험§");
  });
});
