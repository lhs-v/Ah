/**
 * /status/jobs 전역 LLM 정책 카드(스펙 §4 llm_policy · §6-2 · J3) 정적 렌더.
 * 계약: ① 고른 공급자의 모델·effort 칸만 펼친다(다른 쪽은 DOM에 없다) ② 폴백을 켜면 보조 공급자 칸이
 * "폴백용"으로 따라 선다 ③ 선택지는 props(서버가 llm-provider 어휘에서 만든다)에서만 온다
 * ④ 조용한 시간(창)·일일 총량·[저장]이 한 카드에 있다.
 * 폼 상태는 useState(initial)라 정적 렌더가 initial 그대로를 보여 준다(클릭 없이 분기를 본다).
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import LlmPolicyCard, { ProviderFields } from "@/app/status/jobs/llm-policy-card";
import type { LlmOptions, LlmPolicyForm } from "@/app/status/jobs/labels";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const OPTIONS: LlmOptions = {
  claude: { models: ["sonnet", "opus"], efforts: ["low", "high", "max"] },
  codex: { models: ["gpt-6-astra", "gpt-5.5"], efforts: ["low", "xhigh"] },
};
const FORM: LlmPolicyForm = {
  provider: "claude", fallback: false, claudeModel: "opus", claudeEffort: null, codexModel: null, codexEffort: null,
  windowStartHour: 1, windowEndHour: 7, dailyCap: null,
};
const render = (over: Partial<LlmPolicyForm> = {}) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <LlmPolicyCard initial={{ ...FORM, ...over }} options={OPTIONS} />
    </AppRouterContext.Provider>,
  );

describe("LlmPolicyCard — 공급자별 칸 접힘", () => {
  it("claude·폴백 끔 → claude 칸만(codex 칸·'폴백용' 없음)", () => {
    const html = render();
    expect(html).toContain('data-provider="claude" data-role="primary"');
    expect(html).toContain('name="claude-model"');
    expect(html).not.toContain('data-provider="codex"');
    expect(html).not.toContain('name="codex-model"');
    expect(html).not.toContain("폴백용");
  });

  it("폴백 켬 → 보조(codex) 칸이 '폴백용'으로 펼친다", () => {
    const html = render({ fallback: true });
    expect(html).toContain('data-provider="claude" data-role="primary"');
    expect(html).toContain('data-provider="codex" data-role="fallback"');
    expect(html).toContain("codex — 폴백용");
  });

  it("codex 주 공급자 → codex가 주, 폴백이면 claude가 '폴백용'", () => {
    const html = render({ provider: "codex", fallback: true });
    expect(html).toContain('data-provider="codex" data-role="primary"');
    expect(html).toContain('data-provider="claude" data-role="fallback"');
    expect(html).toContain("claude — 폴백용");
    expect(render({ provider: "codex" })).not.toContain('data-provider="claude"');
  });

  it("저장된 값이 선택돼 있고, 선택지는 props 그대로 + '기본(CLI)'", () => {
    const html = render();
    expect(html).toContain('<option value="opus" selected="">opus</option>');
    expect(html).toContain('<option value="max">max</option>');
    expect(html).toContain('<option value="" selected="">기본(CLI)</option>'); // claudeEffort null
  });

  it("조용한 시간(창)·일일 총량(비면 '없음')·[저장]", () => {
    const html = render();
    expect(html).toContain("조용한 시간");
    expect(html).toContain('name="window-start"');
    expect(html).toContain('name="window-end"');
    // React는 제어 input의 name·value를 속성 끝에 직렬화한다 — 순서와 무관하게 같은 태그 안인지만 본다.
    expect(html).toMatch(/<input(?=[^>]*name="daily-cap")(?=[^>]*placeholder="없음")[^>]*>/);
    expect(html).toContain(">저장<");
  });
});

describe("ProviderFields", () => {
  it("폴백 역할이면 legend에 '폴백용'", () => {
    const html = renderToStaticMarkup(
      <ProviderFields provider="codex" role="fallback" model="gpt-5.5" effort={null} options={OPTIONS} onChange={() => {}} />,
    );
    expect(html).toContain("codex — 폴백용");
    expect(html).toContain('<option value="gpt-5.5" selected="">gpt-5.5</option>');
  });
});
