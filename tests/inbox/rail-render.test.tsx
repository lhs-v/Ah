/**
 * 인박스 레일 정적 렌더(스펙 §3) + globals.css .inbox-* 숫자 대조.
 *   ① 맨 위 "판단 대기 N건"(여섯 합 — 내비 뱃지와 같은 값) ② 묶음 제목 넷 ③ 흐름 줄 여섯(0건도 남고 "없음")
 *   ④ 선택 줄만 aria-current ⑤ 받은 from을 흐름 링크에 잇는다 ⑥ CSS의 숫자는 home-scale 표의 값
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import InboxRail from "@/app/inbox/inbox-rail";
import { STREAM_GROUPS, STREAM_KEYS, STREAM_META } from "@/inbox/streams";
import type { InboxCounts } from "@/inbox/counts";
import { BAR_W, GAP, INBOX_RAIL_W, RADIUS, RAIL_W, TWO_COL_MIN_W } from "@/app/home/home-scale";

const counts = (o: Partial<InboxCounts> = {}): InboxCounts => ({ repair: 0, author: 0, alias: 0, citation: 0, venue: 0, concept: 0, ...o });

describe("InboxRail", () => {
  const html = renderToStaticMarkup(<InboxRail counts={counts({ author: 18, citation: 29, venue: 2 })} current="citation" from={null} />);

  it("맨 위 판단 대기 합계", () => {
    expect(html).toContain("판단 대기");
    expect(html).toContain("49건");
  });
  it("묶음 제목 넷과 흐름 줄 여섯 — 0건 흐름도 남고 '없음'", () => {
    for (const g of STREAM_GROUPS) expect(html).toContain(g.label);
    for (const k of STREAM_KEYS) expect(html).toContain(STREAM_META[k].label);
    expect(html.match(/class="inbox-rail-row"/g)).toHaveLength(STREAM_KEYS.length);
    expect(html.match(/>없음</g)).toHaveLength(3); // repair·alias·concept
  });
  it("선택 줄만 aria-current", () => {
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-current="page"[^>]*href="\/inbox\?stream=citation"/);
  });
  it("기계 차례가 있는 흐름은 사람 대기 수 앞에 'LLM n' — 합계에는 더하지 않고, 0이면 적지 않는다(10-04: '없음'이 '다 끝남'으로 읽혔다)", () => {
    const h = renderToStaticMarkup(
      <InboxRail counts={counts({ citation: 1 })} llmTurn={{ citation: 9, venue: 36 }} current="venue" from={null} />,
    );
    expect(h).toMatch(/>LLM 9<\/span><span[^>]*>1<\/span>/);       // 인용: LLM 9 · 사람 1
    expect(h).toMatch(/>LLM 36<\/span><span[^>]*>없음<\/span>/);   // 출처: 사람 몫은 없지만 기계가 보는 중
    expect(h.match(/>LLM \d+</g)).toHaveLength(2);
    expect(h).toContain("1건"); // 합계는 사람 대기만
    expect(html).not.toContain(">LLM ");
  });
  it("from을 흐름 링크에 잇는다", () => {
    const h = renderToStaticMarkup(<InboxRail counts={counts()} current="repair" from="/status" />);
    expect(h).toContain(`href="/inbox?stream=venue&amp;from=%2Fstatus"`);
    expect(h).toContain("판단 대기 <strong");
    expect(h).toMatch(/판단 대기 <strong[^>]*>없음</);
  });
});

describe("globals.css .inbox-* ↔ home-scale", () => {
  const css = fs.readFileSync(path.join(process.cwd(), "src", "app", "globals.css"), "utf8");
  const block = css.slice(css.indexOf(".inbox-cols"), css.lastIndexOf(".inbox-rail-row[aria-current=\"page\"]") + 200);
  it("레일 폭(RAIL_W 240 — 10-07 통일: 렌즈 레일과 한 값, 옛 224 없음)·간격·막대·모서리·분기점이 표의 값", () => {
    expect(INBOX_RAIL_W).toBe(RAIL_W);
    expect(block).toContain(`grid-template-columns: ${RAIL_W}px minmax(0, 1fr)`);
    expect(block).not.toContain("224px");
    expect(block).toContain(`gap: ${GAP.block}px`);
    expect(block).toContain(`gap: ${GAP.column}px`);
    expect(block).toContain(`gap: ${GAP.inner}px`);
    expect(block).toContain(`border-left: ${BAR_W}px solid transparent`);
    expect(block).toContain(`border-radius: ${RADIUS}px`);
    expect(block).toContain(`@media (min-width: ${TWO_COL_MIN_W}px)`);
  });
});
