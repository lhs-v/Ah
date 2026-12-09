/**
 * /status/jobs 전역 LLM 정책 카드(스펙 §4 llm_policy · §6-2 · J3) 정적 렌더.
 * 계약: ① 고른 공급자의 모델·effort 칸만 펼친다(다른 쪽은 DOM에 없다) ② 폴백 공급자를 고르면 그 공급자 칸도 따라 선다 —
 * 두 칸의 legend가 칸의 쓰임을 같은 말로 한다(호출 종류마다 추천값을 먼저 따르므로 이 칸은 추천값이 없을 때 · "큰 모델로 다시" · 한 칸만 채운 "다르게"의 빈 칸의 값이다 — 최종 검토 2026-12-06 I-1,
 * 더는 "폴백용"이 아니다) ③ 선택지는 @/jobs/llm-vocab PROVIDER_VOCAB 한 벌(수정 라운드 1 — 검증기와 같은 표)
 * ④ 조용한 시간(창)·일일 총량·[저장]이 한 카드에 있다 ⑤ 공급자 셋은 같은 줄 — 주 · 폴백 고르기에 claude · codex · agy가 다 있고(폴백은 "끔"과 주가 아닌 공급자), agy 칸도 같은 칸이다(0084).
 * 폼 상태는 useState(initial)라 정적 렌더가 initial 그대로를 보여 준다(클릭 없이 분기를 본다).
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import LlmPolicyCard, { ProviderFields } from "@/app/status/jobs/llm-policy-card";
import type { LlmPolicyForm } from "@/app/status/jobs/labels";
import { PROVIDER_VOCAB } from "@/jobs/llm-vocab";
import { POLICY_BOUNDS } from "@/jobs/policy-bounds";

/** 두 공급자 칸의 legend 꼬리 — 이 칸은 호출 종류의 추천값이 없을 때와 "큰 모델로 다시"의 값이다(문구 정본은 llm-policy-card.tsx). */
const SLOT_USE = "추천값이 없을 때 · 큰 모델로 다시 · 덮어쓰기의 빈 칸";
const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const FORM: LlmPolicyForm = {
  provider: "claude", fallbackProvider: null, claudeModel: "opus", claudeEffort: null, codexModel: null, codexEffort: null, agyModel: null, agyEffort: null,
  windowStartHour: 1, windowEndHour: 7, dailyCap: null,
};
/** 칸을 비우면 도는 실제 기본값 한 줄(JobsStateView.defaults — 서버가 CLI 설정에서 읽어 내린다). */
const DEFAULTS = { codex: "gpt-6.2-astra · low", claude: "opus[1m] · high", agy: "gemini-4-neon · medium" };
const render = (over: Partial<LlmPolicyForm> = {}) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <LlmPolicyCard initial={{ ...FORM, ...over }} defaults={DEFAULTS} />
    </AppRouterContext.Provider>,
  );

describe("LlmPolicyCard — 공급자별 칸 접힘", () => {
  it("claude·폴백 끔 → claude 칸만(codex 칸 없음) — legend는 칸의 쓰임을 말한다", () => {
    const html = render();
    expect(html).toContain('data-provider="claude" data-role="primary"');
    expect(html).toContain('name="claude-model"');
    expect(html).not.toContain('data-provider="codex"');
    expect(html).not.toContain('name="codex-model"');
    expect(html).toContain(`claude — ${SLOT_USE}`);
    expect(html).not.toContain("폴백용");
  });

  it("폴백 codex → codex 칸도 펼친다 — 주와 같은 말의 legend(폴백이 쓸 값이 아니다: 폴백 호출도 종류마다 추천값을 먼저 따른다)", () => {
    const html = render({ fallbackProvider: "codex" });
    expect(html).toContain('data-provider="claude" data-role="primary"');
    expect(html).toContain('data-provider="codex" data-role="fallback"');
    expect(html).toContain(`claude — ${SLOT_USE}`);
    expect(html).toContain(`codex — ${SLOT_USE}`);
    expect(html).not.toContain("폴백용");
  });

  it("codex 주 공급자 → codex가 주, 폴백이면 claude 칸도 같은 legend", () => {
    const html = render({ provider: "codex", fallbackProvider: "claude" });
    expect(html).toContain('data-provider="codex" data-role="primary"');
    expect(html).toContain('data-provider="claude" data-role="fallback"');
    expect(html).toContain(`codex — ${SLOT_USE}`);
    expect(html).toContain(`claude — ${SLOT_USE}`);
    expect(render({ provider: "codex" })).not.toContain('data-provider="claude"');
  });

  it("저장된 값이 선택돼 있고, 선택지는 PROVIDER_VOCAB 그대로 + 빈 칸은 '모델 기본값(실제 값)'", () => {
    const html = render();
    expect(html).toContain('<option value="opus" selected="">opus</option>');
    for (const e of PROVIDER_VOCAB.claude.efforts) expect(html).toContain(`<option value="${e}">${e}</option>`);
    expect(html).toContain('<option value="" selected="">모델 기본값(opus[1m] · high)</option>'); // claudeEffort null
    expect(html).not.toContain("기본(CLI)");
    expect(html).not.toContain(`<option value="${PROVIDER_VOCAB.codex.models[0]}"`); // 고르지 않은 공급자 어휘는 없다
  });

  it("숫자 칸 경계는 POLICY_BOUNDS(검증기와 한 벌) — 일일 총량 min·max·step, 시각은 0~23", () => {
    const html = render();
    const cap = html.match(/<input[^>]*name="daily-cap"[^>]*>/)?.[0] ?? "";
    expect(cap).toContain(`min="${POLICY_BOUNDS.dailyCap.min}"`);
    expect(cap).toContain(`max="${POLICY_BOUNDS.dailyCap.max}"`);
    expect(cap).toContain('step="1"');
    const start = html.slice(html.indexOf('name="window-start"'), html.indexOf("</select>", html.indexOf('name="window-start"')));
    expect(start.match(/<option /g) ?? []).toHaveLength(POLICY_BOUNDS.hour.max - POLICY_BOUNDS.hour.min + 1);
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

  // 일일 총량은 LLM 호출 수 전부다(run-record llmCallsOf — 2026-12-09부터 agy 호출도 센다 · 호출 종류 설계 §13.6) — 안내가 두 공급자만 말하면 틀린다.
  it("일일 총량 안내는 agy 호출도 센다고 말한다", () => {
    expect(render()).toContain("일일 총량은 LLM 호출 합(claude·codex·agy — 자정 리셋)");
  });
});

// 사용자 2026-12-09 "관련해서는 내 취향인거고 모든 사람이 그렇게 쓰진 않을 거 아니야 … 시스템적으로는 동일 선상에 두는 것이 좋지 않은가?"
describe("공급자 셋은 같은 줄 — 전역 카드에서도 셋 다 고른다", () => {
  const options = (html: string, name: string) => {
    const i = html.indexOf(`name="${name}"`);
    return [...html.slice(i, html.indexOf("</select>", i)).matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]);
  };
  it("주 공급자 고르기는 claude · codex · agy", () => {
    expect(options(render(), "provider")).toEqual(["claude", "codex", "agy"]);
  });
  it("폴백 고르기는 '끔'과 주가 아닌 공급자 — 주가 agy면 claude · codex", () => {
    expect(options(render(), "fallback-provider")).toEqual(["", "codex", "agy"]);
    expect(options(render({ provider: "agy", fallbackProvider: "codex" }), "fallback-provider")).toEqual(["", "claude", "codex"]);
    expect(render()).toMatch(/<option value="" selected="">끔<\/option>/);
  });
  it("전역 agy · 폴백 claude → agy 칸이 주, claude 칸이 폴백 — agy 칸의 선택지는 agy 어휘 · 빈 칸은 agy 기본값", () => {
    const html = render({ provider: "agy", fallbackProvider: "claude", agyModel: "gemini-4-hydrogen" });
    expect(html).toContain('data-provider="agy" data-role="primary"');
    expect(html).toContain('data-provider="claude" data-role="fallback"');
    expect(html).toContain('<option value="gemini-4-hydrogen" selected="">gemini-4-hydrogen</option>');
    for (const e of PROVIDER_VOCAB.agy.efforts) expect(html).toContain(`<option value="${e}">${e}</option>`);
    expect(html).toContain("모델 기본값(gemini-4-neon · medium)");
    expect(html).not.toContain('data-provider="codex"');
  });
});

describe("빈 칸의 이름 — 비우면 도는 실제 기본값", () => {
  it("공급자마다 자기 기본값이다(codex 칸은 codex 기본값 · 모델과 effort 칸 모두)", () => {
    const html = render({ provider: "codex", fallbackProvider: "claude" });
    const slot = (provider: string, field: string) => {
      const i = html.indexOf(`name="${provider}-${field}"`);
      return html.slice(i, html.indexOf("</select>", i));
    };
    for (const field of ["model", "effort"]) {
      expect(slot("codex", field)).toMatch(/<option value=""[^>]*>모델 기본값\(gpt-6\.2-astra · low\)<\/option>/);
      expect(slot("claude", field)).toMatch(/<option value=""[^>]*>모델 기본값\(opus\[1m\] · high\)<\/option>/);
    }
    expect(html).not.toContain("기본(CLI)");
  });
  it("모르면 '알 수 없음'을 그대로 보인다", () => {
    const html = renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}>
        <LlmPolicyCard initial={FORM} defaults={{ codex: "알 수 없음", claude: "알 수 없음", agy: "알 수 없음" }} />
      </AppRouterContext.Provider>,
    );
    expect(html).toContain("모델 기본값(알 수 없음)");
  });
});

describe("ProviderFields", () => {
  it("legend는 역할과 무관하게 칸의 쓰임을 말한다 — 주든 폴백이든 '추천값이 없을 때 · 큰 모델로 다시 · 덮어쓰기의 빈 칸'(더는 '폴백용'이 아니다)", () => {
    for (const role of ["primary", "fallback"] as const) {
      const html = renderToStaticMarkup(
        <ProviderFields provider="codex" role={role} model="gpt-6.2-sol" effort={null} emptyLabel="모델 기본값(gpt-6.2-astra · low)" onChange={() => {}} />,
      );
      expect(html, role).toContain(`codex — ${SLOT_USE}`);
      expect(html, role).not.toContain("폴백용");
      expect(html, role).toContain('<option value="gpt-6.2-sol" selected="">gpt-6.2-sol</option>');
    }
  });

  it("빈 칸 이름과 legend는 쓰는 자리가 정한다 — 덮어쓰기 안의 폴백 칸은 전역 칸을 따른다고 말한다", () => {
    const html = renderToStaticMarkup(
      <ProviderFields provider="claude" role="fallback" model={null} effort={null} legend="claude — 폴백으로 부를 때의 값" emptyLabel="전역 칸(둘 다 비우면 추천값)" onChange={() => {}} />,
    );
    expect(html).toContain("claude — 폴백으로 부를 때의 값");
    expect(html).not.toContain(SLOT_USE);
    expect(html.match(/전역 칸\(둘 다 비우면 추천값\)/g)).toHaveLength(2);
  });
});
