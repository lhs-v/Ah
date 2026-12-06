/**
 * /status/jobs 모델 근거 시안 셋(?model=chip|column|panel)과 머리 한 줄(호출 종류 설계 §7.3).
 * ModelCell(칸) · ModelPanel("모델 점검" 카드) · headerLine(머리 한 줄) — 서버 부품이라 정적 렌더로 본다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import ModelCell from "@/app/status/jobs/model-cell";
import ModelPanel from "@/app/status/jobs/model-panel";
import { headerLine, type ModelVariant } from "@/app/status/jobs/labels";
import { RECOMMENDATIONS } from "@/jobs/model-recommendations";
import { CALL_KINDS } from "@/jobs/call-kinds";
import { JOB_META } from "@/jobs/registry-meta";
import { emptyKindTally } from "@/jobs/kind-tally";
import type { CallKindId } from "@/jobs/call-kind-ids";
import type { KindRowView } from "@/jobs/view";
import type { ModelAlert } from "@/jobs/model-watch";

const WHY_114 = "116개 중 114개가 운영과 같음 · 한 번 사용량 전의 약 1/3";
const kindView = (id: CallKindId, over: Partial<KindRowView> = {}): KindRowView => ({
  id, label: CALL_KINDS[id].label, does: CALL_KINDS[id].does, webSearch: CALL_KINDS[id].webSearch,
  week: { ...emptyKindTally(), calls: 10 }, byModelShare: [{ label: "codex:gpt-6.1-terra", share: 1 }],
  primaryText: "gpt-6.1-terra · low(추천 2026-12-05)", primaryChip: "terra · low", fallbackText: "opus · high(추천 2026-12-05)",
  source: "recommended", why: WHY_114, alerts: [],
  raw: { provider: null, model: null, effort: null, fallbackProvider: null, fallbackModel: null, fallbackEffort: null, updatedAt: null },
  inheritedProvider: "codex", editable: (JOB_META[CALL_KINDS[id].home].kinds ?? []).length >= 2, homeLabel: JOB_META[CALL_KINDS[id].home].label, ...over,
});
const alert = (kind: CallKindId, type: ModelAlert["type"], text: string): ModelAlert => ({ kind, role: "primary", type, text });
const promoteRow = kindView("author-identity");
const retiringRow = kindView("note", { alerts: [alert("note", "retiring", "gpt-5.6-sol — 2026-12-23 은퇴 예정 · 후속 gpt-6.2-sol")] });
const newModelRow = kindView("suggest", { alerts: [alert("suggest", "new-model", "새 모델 gpt-6.3-sol — 2026-12-05 비교에 없음")] });

const renderCell = (p: { variant: ModelVariant; row: KindRowView }) => renderToStaticMarkup(<ModelCell {...p} />);

describe("ModelCell — chip", () => {
  const html = renderCell({ variant: "chip", row: promoteRow });
  it("'terra · low' 칩과 상태 낱말 — 펼치면 근거(한 줄 근거 · 비교한 모델 · 보고서 경로 · 폴백 줄)", () => {
    expect(html).toContain("terra · low");
    expect(html).toContain("비교함 2026-12-05");
    expect(html).toContain("<details");
    expect(html).toContain("116개 중 114개가 운영과 같음");
    for (const m of RECOMMENDATIONS.compared.codex) expect(html).toContain(m);
    expect(html).toContain(RECOMMENDATIONS.report);
    expect(html).toContain("opus · high(추천 2026-12-05)"); // 폴백 줄
    expect(html).toContain("gpt-6.1-terra · low(추천 2026-12-05)"); // 실제로 도는 값 전체
    expect(html).toContain("codex:gpt-6.1-terra 100%"); // 지난 7일 실제로 답한 모델
  });
  it("칩은 summary 안에 있고 눌러 펼친다(누르는 높이 CHIP_MIN_H 32)", () => {
    expect(html).toMatch(/<summary[^>]*>[\s\S]*terra · low[\s\S]*<\/summary>/);
    expect(html).toContain("min-height:32px");
  });
  it("상태 낱말 — 새 모델 알림이 있으면 '새 모델 있음'(비교함이라 말하지 않는다) · 다른 알림은 '다시 볼 것 있음'", () => {
    const n = renderCell({ variant: "chip", row: newModelRow });
    expect(n).toContain("새 모델 있음");
    expect(n).not.toContain("비교함");
    expect(n).toContain("새 모델 gpt-6.3-sol — 2026-12-05 비교에 없음"); // 펼치면 알림 글
    const r = renderCell({ variant: "chip", row: retiringRow });
    expect(r).toContain("다시 볼 것 있음");
    expect(r).not.toContain("비교함");
  });
  it("사람이 따로 둔 칸은 '따로 둠' · 전역 칸 · 기본값은 비교했다고 말하지 않는다", () => {
    for (const source of ["kind", "job"] as const) {
      const h = renderCell({ variant: "chip", row: kindView("note", { source, why: null }) });
      expect(h).toContain("따로 둠");
      expect(h).not.toContain("비교함");
    }
    const g = renderCell({ variant: "chip", row: kindView("note", { source: "global", why: null, primaryText: "gpt-6.2-sol · high(전역 칸)", primaryChip: "sol · high" }) });
    expect(g).toContain("전역 칸");
    expect(g).not.toContain("비교함");
    const d = renderCell({ variant: "chip", row: kindView("note", { source: "default", why: null, primaryText: "opus[1m] · high(개인 설정)", primaryChip: "opus[1m] · high" }) });
    expect(d).toContain("기본값");
    expect(d).not.toContain("비교함");
  });
  it("why가 없으면(따로 둠 · 전역 · 기본값) 근거 줄과 보고서 경로를 짓지 않는다", () => {
    const h = renderCell({ variant: "chip", row: kindView("note", { source: "kind", why: null }) });
    expect(h).not.toContain(RECOMMENDATIONS.report);
    expect(h).not.toContain("비교한 모델");
  });
});

describe("ModelCell — column · panel", () => {
  it("column — 근거 줄이 펼치지 않아도 보인다", () => {
    const html = renderCell({ variant: "column", row: promoteRow });
    expect(html).toContain("116개 중 114개가 운영과 같음");
    expect(html).toContain("gpt-6.1-terra · low(추천 2026-12-05)");
    expect(html).not.toContain("<details");
  });
  it("column — 알림이 있으면 알림 글도 늘 보인다", () => {
    expect(renderCell({ variant: "column", row: retiringRow })).toContain("gpt-5.6-sol — 2026-12-23 은퇴 예정 · 후속 gpt-6.2-sol");
  });
  it("panel — 모델 글만(근거 줄도 칩도 없다)", () => {
    const html = renderCell({ variant: "panel", row: promoteRow });
    expect(html).toContain("gpt-6.1-terra · low(추천 2026-12-05)");
    expect(html).toContain("codex:gpt-6.1-terra 100%");
    expect(html).not.toContain("116개 중 114개");
    expect(html).not.toContain("<details");
  });
});

describe("ModelPanel — '모델 점검' 카드", () => {
  const renderPanel = (rows: KindRowView[]) => renderToStaticMarkup(<ModelPanel rows={rows} />);
  it("알림이 있는 종류만 모인다 — 알림 글 · 종류 이름 · 지금 도는 값", () => {
    const html = renderPanel([promoteRow, retiringRow]);
    expect(html).toContain("모델 점검");
    expect(html).toContain(retiringRow.alerts[0].text);
    expect(html).toContain(retiringRow.label);
    expect(html).toContain("gpt-6.1-terra · low(추천 2026-12-05)");
    expect(html).not.toContain(promoteRow.label);
    expect(html.match(/data-kind="/g) ?? []).toHaveLength(1);
  });
  it("알림이 여럿인 종류는 한 줄에 글만 여럿", () => {
    const two = kindView("curate", { alerts: [alert("curate", "new-model", "새 모델 A — x"), alert("curate", "previous", "B — 이전 세대")] });
    const html = renderPanel([two]);
    expect(html.match(/data-kind="/g) ?? []).toHaveLength(1);
    expect(html).toContain("새 모델 A — x");
    expect(html).toContain("B — 이전 세대");
  });
  it("알림이 하나도 없으면 없다고 적는다", () => {
    const html = renderPanel([promoteRow]);
    expect(html).toContain("모델 점검");
    expect(html).toContain("다시 볼 종류가 없습니다");
    expect(html).not.toContain("data-kind=");
  });
});

describe("headerLine — 머리 한 줄(세 시안 공통)", () => {
  const base = { comparedAt: "2026-12-05", listRead: true, fetchedAt: "2026-12-05T15:56:33Z" as string | null };
  it.each([
    [3, "다시 볼 종류 3개 — 2026-12-05 비교 · 모델 목록 받은 날 2026-12-05"],
    [0, "다시 볼 모델 없음 — 2026-12-05 비교 기준 · 모델 목록 받은 날 2026-12-05"],
  ])("머리 한 줄 %i", (n, text) => expect(headerLine({ alertsKinds: n, ...base })).toBe(text));
  it("받은 날은 시간대를 따른다 — 2026-12-05T15:56:33Z는 서울에서 2026-12-06(은퇴일과 한 기준)", () => {
    expect(headerLine({ alertsKinds: 0, ...base, tz: "Asia/Seoul" })).toBe("다시 볼 모델 없음 — 2026-12-05 비교 기준 · 모델 목록 받은 날 2026-12-06");
    expect(headerLine({ alertsKinds: 0, ...base, tz: "UTC" })).toBe("다시 볼 모델 없음 — 2026-12-05 비교 기준 · 모델 목록 받은 날 2026-12-05");
  });
  it("목록을 못 읽으면 그렇다고 적는다", () => {
    expect(headerLine({ alertsKinds: 0, comparedAt: "2026-12-05", listRead: false, fetchedAt: null })).toBe("codex 모델 목록을 읽지 못함 — 새 모델 알림 없음");
  });
  it("목록은 읽었는데 받은 때가 적혀 있지 않으면 '읽지 못함'이 아니라 날짜를 모른다고 적는다", () => {
    expect(headerLine({ alertsKinds: 0, comparedAt: "2026-12-05", listRead: true, fetchedAt: null })).toBe("다시 볼 모델 없음 — 2026-12-05 비교 기준 · 모델 목록 받은 날 알 수 없음");
    expect(headerLine({ alertsKinds: 2, comparedAt: "2026-12-05", listRead: true, fetchedAt: null })).toBe("다시 볼 종류 2개 — 2026-12-05 비교 · 모델 목록 받은 날 알 수 없음");
  });
  it("목록을 못 읽어도 다른 알림(별칭 이동 · 쓸 수 없는 추천)이 있으면 센 만큼 말한다", () => {
    expect(headerLine({ alertsKinds: 2, comparedAt: "2026-12-05", listRead: false, fetchedAt: null })).toBe("다시 볼 종류 2개 — 2026-12-05 비교 · codex 모델 목록을 읽지 못함");
  });
});
