/**
 * /status/jobs 종류 칸 고치기(호출 종류 설계 §5 · §7.2) 정적 렌더.
 * 계약: ① 초안은 서버가 내린 저장 칸(row.raw) 그대로에서 출발한다(풀린 글에서 거꾸로 짓지 않는다) ② 주 묶음은 잡 "다르게"와 같은 부품(OverrideFields),
 * 폴백 묶음은 ProviderFields(role fallback)다 ③ 빈 칸 이름은 종류 칸에서 참이다 — 둘 다 비우면 잡 설정 · 추천값, 한 칸만 채우면 그 공급자의 전역 칸
 * ④ 고치기는 집 잡이 종류를 둘 이상 부르는 종류 줄에만 선다(row.editable — 집 잡의 종류가 하나면 그 잡 줄에서 주 · 폴백을 함께 고친다).
 * 폼 상태는 useState(initial)라 정적 렌더가 초안 그대로를 보여 준다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import KindPolicyEditor from "@/app/status/jobs/kind-policy-editor";
import { KindIndentRows, KindTable } from "@/app/status/jobs/kind-rows";
import { CALL_KINDS } from "@/jobs/call-kinds";
import { emptyKindTally } from "@/jobs/kind-tally";
import { JOB_META } from "@/jobs/registry-meta";
import { PROVIDER_VOCAB } from "@/jobs/llm-vocab";
import type { CallKindId } from "@/jobs/call-kind-ids";
import type { KindRowView } from "@/jobs/view";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const wrap = (el: React.ReactElement) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);
const NO_RAW: KindRowView["raw"] = { provider: null, model: null, effort: null, fallbackProvider: null, fallbackModel: null, fallbackEffort: null, updatedAt: null };
const kindView = (id: CallKindId, over: Partial<KindRowView> = {}): KindRowView => ({
  id, label: CALL_KINDS[id].label, does: CALL_KINDS[id].does, webSearch: CALL_KINDS[id].webSearch,
  week: { ...emptyKindTally(), calls: 10 }, byModelShare: [],
  primaryText: "gpt-6.1-terra · low(추천 2026-12-05)", primaryChip: "terra · low", fallbackText: null, source: "recommended", why: null, alerts: [],
  raw: NO_RAW, inheritedProvider: "codex", editable: (JOB_META[CALL_KINDS[id].home].kinds ?? []).length >= 2, homeLabel: JOB_META[CALL_KINDS[id].home].label, ...over,
});
/** 슬롯 하나의 select 조각. */
const select = (html: string, name: string) => {
  const i = html.indexOf(`name="${name}"`);
  return i < 0 ? "" : html.slice(i, html.indexOf("</select>", i));
};
const EMPTY = "전역 칸(둘 다 비우면 저자 검증 잡 설정 · 추천값)"; // author-identity의 집 잡 이름이 들어간다

describe("KindPolicyEditor — 저장된 칸이 없을 때", () => {
  const html = wrap(<KindPolicyEditor row={kindView("author-identity")} />);
  it("주 · 폴백 모두 꺼진 채 선다 — 켜기 전에는 공급자·모델·effort 칸이 없다", () => {
    expect(html).toContain('data-kind-editor="author-identity"');
    expect(html).toContain("다르게 — 이 종류만 공급자를 정한다(모델·effort를 둘 다 비우면 저자 검증 잡 설정 · 추천값)");
    expect(html).toContain("폴백도 따로 — 주 호출이 실패·한도일 때 한 번 더 부를 공급자(모델·effort를 둘 다 비우면 저자 검증 잡 설정 · 추천값)");
    expect(html).toContain('data-override="off"');
    expect(html).toContain('data-fallback="off"');
    expect(html).not.toContain('name="override-provider"');
    expect(html).not.toContain('name="fallback-provider"');
    expect(html).toContain(">저장<");
  });
});

describe("KindPolicyEditor — 초안은 저장 칸 그대로", () => {
  const raw: KindRowView["raw"] = {
    provider: "codex", model: "gpt-6.2-sol", effort: null,
    fallbackProvider: "claude", fallbackModel: null, fallbackEffort: "high", updatedAt: "2026-12-06T01:00:00.000Z",
  };
  // 풀린 글은 일부러 저장 칸과 다르게 둔다 — 화면이 글에서 초안을 지으면 이 값들이 새어 든다.
  const html = wrap(<KindPolicyEditor row={kindView("author-identity", { raw, primaryText: "opus · high(전역 칸)", fallbackText: "gpt-9 · max(전역 칸)" })} />);
  it("주 묶음 — 공급자·모델이 선택돼 있고 effort는 빈 칸(종류 칸에서 참인 이름)", () => {
    expect(html).toContain('data-override="on"');
    expect(select(html, "override-provider")).toContain('<option value="codex" selected="">codex</option>');
    expect(select(html, "override-model")).toContain('<option value="gpt-6.2-sol" selected="">gpt-6.2-sol</option>');
    expect(select(html, "override-effort")).toContain(`<option value="" selected="">${EMPTY}</option>`);
    for (const m of PROVIDER_VOCAB.codex.models) expect(select(html, "override-model")).toContain(`value="${m}"`);
    expect(select(html, "override-model")).not.toContain('value="opus"'); // 고른 공급자의 어휘만
  });
  it("폴백 묶음 — ProviderFields(role fallback) · 그 공급자의 어휘 · 빈 칸 이름도 같은 말", () => {
    expect(html).toContain('data-fallback="on"');
    expect(select(html, "fallback-provider")).toContain('<option value="claude" selected="">claude</option>');
    expect(html).toContain('data-provider="claude" data-role="fallback"');
    expect(select(html, "claude-effort")).toContain('<option value="high" selected="">high</option>');
    expect(select(html, "claude-model")).toContain(`<option value="" selected="">${EMPTY}</option>`);
    expect(select(html, "claude-model")).not.toContain('value="gpt-6.2-sol"');
    expect(html).toContain("claude — 폴백으로 부를 때의 값");
  });
  it("글 정직 — '기본(CLI)'도, 모델 기본값 풀이도 쓰지 않는다(빈 칸은 전역 칸이다)", () => {
    expect(html).not.toContain("기본(CLI)");
    expect(html).not.toContain("모델 기본값");
  });
});

describe("고치기가 서는 자리 — 종류가 둘 이상인 잡이 부르는 종류 줄", () => {
  const rows = (JOB_META["verify.author"].kinds ?? []).map((k) => kindView(k));
  it("editable 종류의 표 줄(detail)에 고치기가 선다", () => {
    const html = wrap(<KindTable rows={rows} modelVariant="chip" since={null} now={0} />);
    for (const r of rows) expect(html).toContain(`data-kind-editor="${r.id}"`);
  });
  it("들여 쓴 줄(rows)에도 선다", () => {
    const html = wrap(<KindIndentRows rows={rows} modelVariant="chip" since={null} now={0} />);
    for (const r of rows) expect(html).toContain(`data-kind-editor="${r.id}"`);
  });
  it("표 한 장(table)에서도 종류가 하나뿐인 잡의 종류(첫 쪽 소속)에는 서지 않는다", () => {
    const html = wrap(<KindTable rows={[kindView("first-page"), kindView("author-identity")]} modelVariant="chip" since={null} now={0} showJob />);
    expect(html).not.toContain('data-kind-editor="first-page"');
    expect(html).toContain('data-kind-editor="author-identity"');
  });
  it("한 종류의 설정은 한 자리에서만 — 집 잡의 종류가 하나인 종류(연결 제안)는 정리 노트 줄 밑에서도 서지 않는다(연결 제안 잡 줄의 '다르게'가 고친다)", () => {
    const underNote = [kindView("note"), kindView("suggest")];
    expect(underNote.map((r) => r.editable)).toEqual([true, false]);
    for (const html of [wrap(<KindTable rows={underNote} modelVariant="chip" since={null} now={0} />), wrap(<KindIndentRows rows={underNote} modelVariant="chip" since={null} now={0} />)]) {
      expect(html).toContain('data-kind-editor="note"');
      expect(html).not.toContain('data-kind-editor="suggest"');
    }
  });
});
