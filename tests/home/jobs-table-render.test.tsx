/**
 * /status/jobs 잡 표(스펙 §6-3 · J6·J7) 정적 렌더.
 * 계약: ① 열 머리 5(잡·상태·주기/상한·마지막·다음) ② 그룹 2(LLM → 수확), 그룹 안은 JOB_ORDER — 입력 순서와
 * 무관 ③ ⓘ 호버 = title에 무엇·언제·왜 세 줄 ④ 상태 어휘 5종 ⑤ 행 끝 스위치·[지금 실행] ⑥ 펼침(<details>)
 * 안에 설명 전문·주기/상한 칸·"다르게"(usesProvider 잡만)·최근 5 ⑦ "다르게" 토글 — 켜져 있을 때만
 * 공급자·모델·effort 칸이 선다.
 * <details>라 펼침 내용은 정적 렌더에 늘 실린다(열림은 브라우저 몫) — 클릭 없이 내용을 본다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import JobsTable from "@/app/status/jobs/jobs-table";
import JobRow from "@/app/status/jobs/job-row";
import { KindIndentRows, KindTable } from "@/app/status/jobs/kind-rows";
import VariantBar from "@/app/status/jobs/variant-bar";
import { GROUP_ORDER, ROW_STATUS_VIEW } from "@/app/status/jobs/labels";
import { POLICY_BOUNDS } from "@/jobs/policy-bounds";
import { JOB_META, JOB_ORDER } from "@/jobs/registry-meta";
import { STATUS_VOCAB, TONE_COLOR } from "@/jobs/status-vocab";
import type { JobId, LegacyJobName } from "@/jobs/ids";
import type { JobRowView, KindRowView, RunView } from "@/jobs/view";
import { CALL_KINDS } from "@/jobs/call-kinds";
import { CALL_KIND_IDS, type CallKindId } from "@/jobs/call-kind-ids";
import { emptyKindTally } from "@/jobs/kind-tally";
import type { KindsVariant } from "@/app/status/jobs/labels";
import fs from "node:fs";
import path from "node:path";
import Link from "next/link";
import { KIND_NAME_MIN_W, TOUCH_TARGET, VARIANT_BAR_RESERVE } from "@/app/home/home-scale";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const NOW = Date.parse("2026-09-23T12:00:00Z");

function rowOf(id: JobId, over: Partial<JobRowView> = {}): JobRowView {
  const m = JOB_META[id];
  return {
    id, label: m.label, group: m.group, mode: m.mode,
    describe: { what: `무엇-${id}`, when: `언제-${id}`, why: `왜-${id}` },
    status: "idle",
    cadence: m.mode === "periodic" ? `${m.defaults.intervalDays}일마다` : `시간당 ${m.defaults.perHour}`,
    last: null,
    next: {},
    policy: {
      jobId: id, enabled: true, perHour: m.defaults.perHour ?? null, intervalDays: m.defaults.intervalDays ?? null,
      provider: "claude", fallback: true, model: null, effort: null, manualRequestedAt: null,
      fallbackProvider: "codex", fallbackModel: null, fallbackEffort: null,
    },
    overrides: false, kinds: [], inheritedProvider: "claude",
    raw: {
      perHour: null, intervalDays: null, provider: null, model: null, effort: null,
      fallbackProvider: null, fallbackModel: null, fallbackEffort: null, updatedAt: null,
    },
    ...over,
  };
}
const run = (n: number, job: JobId | LegacyJobName): RunView => ({
  id: `r${n}`, job, label: JOB_META.note.label,
  startedAt: new Date(NOW - n * 3_600_000).toISOString(), finishedAt: new Date(NOW - n * 3_600_000 + 60_000).toISOString(),
  durationMs: 60_000, status: "ok", summary: `요약${n}`, provider: "claude", model: "opus",
});
const wrap = (el: React.ReactElement) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);
const renderRow = (row: JobRowView, recent: RunView[] = []) =>
  wrap(<JobRow row={row} recent={recent} now={NOW} />);
const renderTable = (rows: JobRowView[], kinds: KindsVariant = "detail") =>
  wrap(<JobsTable jobs={rows} recentByJob={{}} now={NOW} kinds={kinds} modelVariant="chip" since={null} />);

describe("JobsTable", () => {
  it("열 머리 5 — 잡·상태·주기/상한·마지막·다음 순", () => {
    const html = renderTable([rowOf("note")]);
    const head = html.slice(html.indexOf('data-part="head"'), html.indexOf("data-group="));
    const pos = ["잡", "상태", "주기/상한", "마지막", "다음"].map((h) => head.indexOf(`>${h}<`));
    expect(pos.every((p) => p >= 0)).toBe(true);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
  });

  it("한 줄 행(10-07 통일 3묶음) — 머리·행 높이 32, 숫자 열(주기/상한)은 머리·칸이 우측 + tabular-nums", () => {
    const html = renderTable([rowOf("note")]);
    // 머리 + 행 1(펼침은 예외) — 격자 줄만 센다(행 안 조작의 min-height 32는 HIT = CHIP_MIN_H).
    expect(html.match(/gap:8px;align-items:center;min-height:32px;padding:0 8px/g) ?? []).toHaveLength(2);
    expect(html).toContain('text-align:right;font-variant-numeric:tabular-nums">주기/상한<');
    expect(html).toMatch(/text-align:right;font-variant-numeric:tabular-nums;[^"]*">시간당 \d+</);
    expect(html).not.toContain("0.3rem");
  });

  it("그룹 2(LLM → 수확) · 그룹 안은 JOB_ORDER — 입력을 거꾸로 줘도", () => {
    const html = renderTable([...JOB_ORDER].reverse().map((id) => rowOf(id)));
    expect(html).toContain(">LLM 잡<");
    expect(html).toContain(">수확 잡<");
    expect(html.indexOf('data-group="llm"')).toBeLessThan(html.indexOf('data-group="harvest"'));
    const expected = GROUP_ORDER.flatMap((g) => JOB_ORDER.filter((id) => JOB_META[id].group === g));
    const pos = expected.map((id) => html.indexOf(`data-job="${id}"`));
    expect(pos.every((p) => p >= 0)).toBe(true);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
  });
});

describe("JobRow", () => {
  it("ⓘ 호버 = 무엇·언제·왜 세 줄(title) · 펼침에 설명 전문", () => {
    const html = renderRow(rowOf("note"));
    expect(html).toContain("ⓘ");
    expect(html).toContain('title="무엇 — 무엇-note\n언제 — 언제-note\n왜 — 왜-note"');
    expect(html).toContain("<details");
    expect(html).toContain(">무엇-note<");
    expect(html).toContain(">왜-note<");
  });

  it("상태 어휘 5종이 그대로 선다(꺼짐은 enabled=false와 짝)", () => {
    const statuses = ["idle", "running", "blocked", "off", "backoff"] as const;
    for (const s of statuses) {
      const row = rowOf("enrich", { status: s, policy: { ...rowOf("enrich").policy, enabled: s !== "off" } });
      expect(renderRow(row)).toContain(`>${ROW_STATUS_VIEW[s].label}<`);
    }
  });

  it("마지막 = 회차 상태 라벨(5어휘) + 요약 · 다음 = 백로그 N", () => {
    const html = renderRow(rowOf("verify.author", {
      last: { at: new Date(NOW - 10 * 60_000).toISOString(), summary: "저자 3 검증", status: "partial" },
      next: { backlog: 12 },
    }));
    expect(html).toContain(STATUS_VOCAB.partial.label);
    expect(html).toContain("저자 3 검증");
    expect(html).toContain("10분 전");
    expect(html).toContain("백로그 12");
  });

  it("행 끝 — 켜짐 스위치(checked) · [지금 실행]", () => {
    const on = renderRow(rowOf("cwc"));
    expect(on).toMatch(/name="enabled"[^>]*checked=""/);
    expect(on).toContain(">지금 실행<");
    const off = renderRow(rowOf("cwc", { status: "off", policy: { ...rowOf("cwc").policy, enabled: false } }));
    expect(off).not.toMatch(/name="enabled"[^>]*checked=""/);
  });

  it("펼침의 숫자 칸 — 주기 잡은 '주기(일)', 나머지는 '시간당 상한'", () => {
    expect(renderRow(rowOf("cwc"))).toContain("주기(일)");
    expect(renderRow(rowOf("note"))).toContain("시간당 상한");
  });

  it("'다르게' 토글 — 꺼져 있으면 칸 없음, 켜져 있으면 공급자·모델·effort 칸", () => {
    expect(JOB_META.note.usesProvider).toBe(true); // 전제(스펙 §2 표)
    const off = renderRow(rowOf("note"));
    expect(off).toContain("다르게");
    // 그 잡이 공급자를 따로 정한다는 말이고, 모델·effort를 비우면 추천값이다(최종 검토 2026-12-06 I-1 — 예전 "전역 LLM 정책 대신"은 호출 종류가 추천값을 먼저 따르기 전의 뜻)
    expect(off).toContain("다르게 — 이 잡이 부르는 종류의 공급자를 정한다(모델·effort를 둘 다 비우면 추천값)");
    expect(off).not.toContain("전역 LLM 정책 대신");
    expect(off).not.toContain('name="override-provider"');
    const on = renderRow(rowOf("note", {
      overrides: true,
      policy: { ...rowOf("note").policy, provider: "codex", model: "gpt-6.2-sol", effort: "medium" },
      raw: { ...rowOf("note").raw, provider: "codex", model: "gpt-6.2-sol", effort: "medium", updatedAt: "2026-09-22T00:00:00.000Z" },
    }));
    expect(on).toContain('name="override-provider"');
    expect(on).toContain('<option value="codex" selected="">codex</option>');
    expect(on).toContain('<option value="gpt-6.2-sol" selected="">gpt-6.2-sol</option>');
    expect(on).not.toContain('<option value="opus"'); // codex를 골랐으니 claude 모델은 선택지에 없다
  });

  it("M1 회귀 — 덮어쓰기 켬 + 행의 model null이면 '전역 칸(둘 다 비우면 추천값)'(value=\"\")이 선택된다(유효값 opus로 박지 않는다)", () => {
    const html = renderRow(rowOf("note", {
      overrides: true,
      // 유효 정책은 opus·high로 풀려 있지만, 행은 provider만 덮어썼다(model·effort null = 빈 칸 — 둘 다 비어 묶음을 두지 않은 것이라 추천값을 따르고, 한 칸만 채우면 빈 칸은 그 공급자의 전역 칸).
      policy: { ...rowOf("note").policy, provider: "claude", model: "opus", effort: "high" },
      raw: { ...rowOf("note").raw, provider: "claude", model: null, effort: null, updatedAt: "2026-09-22T00:00:00.000Z" },
    }));
    const select = (name: string) => {
      const i = html.indexOf(`name="${name}"`);
      return html.slice(i, html.indexOf("</select>", i));
    };
    expect(select("override-model")).toContain('<option value="" selected="">전역 칸(둘 다 비우면 추천값)</option>');
    expect(select("override-model")).not.toContain('<option value="opus" selected=""');
    expect(select("override-effort")).toContain('<option value="" selected="">전역 칸(둘 다 비우면 추천값)</option>');
    expect(html).not.toContain("전역 칸 따름"); // 예전 낱말(호출 종류가 추천값을 먼저 따르기 전의 뜻)
  });

  it("폴백 묶음 — 꺼져 있으면 칸 없음, 저장된 폴백이 있으면 그 공급자·모델·effort가 그대로 선다(주 묶음과 따로 읽는다)", () => {
    const off = renderRow(rowOf("note"));
    expect(off).toContain("폴백도 따로 — 주 호출이 실패·한도일 때 한 번 더 부를 공급자(모델·effort를 둘 다 비우면 추천값)");
    expect(off).toContain('data-fallback="off"');
    expect(off).not.toContain('name="fallback-provider"');
    const on = renderRow(rowOf("note", {
      raw: { ...rowOf("note").raw, fallbackProvider: "claude", fallbackModel: "sonnet", fallbackEffort: null, updatedAt: "2026-12-06T00:00:00.000Z" },
    }));
    expect(on).toContain('data-fallback="on"');
    expect(on).toContain('<option value="claude" selected="">claude</option>');
    expect(on).toContain('data-provider="claude" data-role="fallback"');
    expect(on).toContain('<option value="sonnet" selected="">sonnet</option>');
    expect(on).toContain("claude — 폴백으로 부를 때의 값");
    expect(on).toContain('<option value="" selected="">전역 칸(둘 다 비우면 추천값)</option>'); // effort 빈 칸
    expect(on).toContain('data-override="off"'); // 주 묶음은 꺼진 채
    // 공급자를 안 쓰는 잡에는 폴백 칸도 없다
    expect(renderRow(rowOf("cwc"))).not.toContain("폴백도 따로");
  });

  it("M1 — 숫자 칸은 행 값 그대로(null이면 비고 placeholder가 기본값) · 경계는 POLICY_BOUNDS", () => {
    const rate = (html: string) => html.match(/<input[^>]*name="rate"[^>]*>/)?.[0] ?? "";
    const blank = rate(renderRow(rowOf("note")));
    expect(blank).toContain('value=""');
    expect(blank).toContain(`placeholder="기본 ${JOB_META.note.defaults.perHour}"`);
    expect(blank).toContain(`min="${POLICY_BOUNDS.perHour.min}"`);
    expect(blank).toContain(`max="${POLICY_BOUNDS.perHour.max}"`);
    expect(blank).toContain('step="1"');
    expect(rate(renderRow(rowOf("note", { raw: { ...rowOf("note").raw, perHour: 9 } })))).toContain('value="9"');
    const periodic = rate(renderRow(rowOf("cwc")));
    expect(periodic).toContain(`min="${POLICY_BOUNDS.intervalDays.min}"`);
    expect(periodic).toContain(`max="${POLICY_BOUNDS.intervalDays.max}"`);
  });

  it("M2 — 진행 중은 꺼짐보다 먼저: enabled=false라도 도는 중이면 '진행 중'", () => {
    const html = renderRow(rowOf("enrich", { status: "running", policy: { ...rowOf("enrich").policy, enabled: false } }));
    expect(html).toContain(`>${ROW_STATUS_VIEW.running.label}<`);
    expect(html).not.toContain(`>${ROW_STATUS_VIEW.off.label}<`);
  });

  it("접근성 — ⓘ는 말줄임 칸 밖 버튼(aria-describedby) · [지금 실행]은 잡 이름을 단 aria-label", () => {
    const html = renderRow(rowOf("note"));
    expect(html).toMatch(/<button type="button"[^>]*aria-describedby="[^"]+"[^>]*>ⓘ<\/button>/);
    expect(html).toContain(`aria-label="${JOB_META.note.label} 지금 실행"`);
  });

  it("공급자를 안 쓰는 잡(수확)에는 '다르게'가 없다", () => {
    expect(JOB_META.cwc.usesProvider).toBe(false);
    expect(renderRow(rowOf("cwc"))).not.toContain("다르게");
  });

  it("범위 줄 — 커버리지가 있는 잡만 · 지연이면 경고색(TONE_COLOR.warn) · 없으면 줄 자체가 없다", () => {
    const cov = { oldestDays: 23, never: 0, stale: 12, targets: 95, targetDays: 10, achievableDays: 10, budgetBound: false, state: "stale" as const };
    const stale = renderRow(rowOf("s2", { coverage: cov }));
    expect(stale).toContain("<dt style=\"color:var(--muted)\">범위</dt>");
    expect(stale).toMatch(/data-coverage="stale" style="margin:0;color:var\(--accent-gold\)">대상 95 · 가장 오래된 수확 23일 전 · 목표 10일 · 지연 12개</);
    expect(TONE_COLOR.warn).toBe("var(--accent-gold)");
    expect(renderRow(rowOf("s2", { coverage: { ...cov, oldestDays: 3, stale: 0, state: "ok" } }))).toMatch(/data-coverage="ok" style="margin:0">/);
    expect(renderRow(rowOf("note"))).not.toContain("범위");
  });

  it("소요 줄 — pace가 있는 잡만, 범위 줄과 같은 자리·같은 모양(dt·dd 한 줄) · 없으면 줄 자체가 없다", () => {
    const curate = renderRow(rowOf("curate", { pace: { kind: "curate", fresh: 269, batches: 2, batchSize: 30, rounds: 5, days: 35, more: false, recheck: 98 } }));
    expect(curate).toContain("<dt style=\"color:var(--muted)\">소요</dt>");
    expect(curate).toMatch(/data-pace="curate" style="margin:0">안 본 개념 269종 · 이번 회차 2장\(30종씩\) · 지금 주기로 약 5회차\(약 35일\)에 한 바퀴 · 다시 볼 개념 98종</);
    const note = renderRow(rowOf("note", { pace: { kind: "rate", backlog: 12, unit: "논문", perHour: 5, hours: 3, windowHours: null, days: null, atLeast: false } }));
    expect(note).toMatch(/data-pace="rate" style="margin:0">백로그 논문 12 · 시간당 최대 5 → 약 3시간</);
    expect(renderRow(rowOf("note"))).not.toContain("소요");
  });

  it("최근 회차는 5개까지", () => {
    const html = renderRow(rowOf("note"), Array.from({ length: 7 }, (_, i) => run(i + 1, "note")));
    expect(html.match(/data-run="/g) ?? []).toHaveLength(5);
    expect(renderRow(rowOf("note"))).toContain("최근 회차 없음");
  });
});


// ── 호출 종류 시안 셋(?kinds=detail|rows|table) — 설계 §6 · §7.2 ──
const kindView = (id: CallKindId, over: Partial<KindRowView> = {}): KindRowView => ({
  id, label: CALL_KINDS[id].label, does: CALL_KINDS[id].does, webSearch: CALL_KINDS[id].webSearch,
  week: { ...emptyKindTally(), calls: 10, escalated: 2, unitsFailed: 1, unreadable: 3, untracked: 2,
    tokens: { input: 80_000, cached: 0, cacheWrite: 0, output: 4_000, reasoning: 0 }, toolUses: { webSearch: 6 } },
  byModelShare: [{ label: "codex:gpt-6.1-terra", share: 0.7 }],
  primaryText: "gpt-6.1-terra · low(추천 2026-12-05)", primaryChip: "terra · low", fallbackText: null, source: "recommended", why: null, alerts: [],
  raw: { provider: null, model: null, effort: null, fallbackProvider: null, fallbackModel: null, fallbackEffort: null, updatedAt: null },
  inheritedProvider: "claude", editable: (JOB_META[CALL_KINDS[id].home].kinds ?? []).length >= 2, homeLabel: JOB_META[CALL_KINDS[id].home].label, ...over,
});
/** 잡 줄 전부(수확 포함) + 호출 종류 줄 — 종류 선언(JOB_META[*].kinds)대로 채운다. weekNullFor 종류는 지난 7일 기록이 없다. */
function allJobs(weekNullFor?: CallKindId): JobRowView[] {
  return JOB_ORDER.map((id) =>
    rowOf(id, { kinds: (JOB_META[id].kinds ?? []).map((k) => kindView(k, k === weekNullFor ? { week: null, byModelShare: [] } : {})) }));
}
const sectionOf = (html: string, id: string) => {
  const start = html.indexOf(`data-job="${id}"`);
  const next = html.indexOf('data-job="', start + 1);
  return html.slice(start, next < 0 ? undefined : next);
};
const outsideDetails = (html: string, id: string) => sectionOf(html, id).replace(/<details[\s\S]*?<\/details>/, "");
const kindTableOf = (jobs: JobRowView[], over: { since?: string | null; now?: number } = {}) => {
  const seen = new Set<CallKindId>();
  const rows = jobs.flatMap((j) => j.kinds).filter((k) => !seen.has(k.id) && !!seen.add(k.id));
  return wrap(<KindTable rows={rows} modelVariant="chip" since={over.since ?? null} now={over.now ?? NOW} />);
};
const kindRowOf = (html: string, label: string) => {
  const i = html.indexOf(`>${label}<`);
  const start = html.lastIndexOf("<tr", i);
  return html.slice(start, html.indexOf("</tr>", i));
};

describe("모델 근거 — 잡 줄", () => {
  it("종류가 하나인 잡은 펼침에 '모델' 줄이 선다 · 둘 이상인 잡은 없다(종류 표가 보인다)", () => {
    const html = renderTable(allJobs(), "detail");
    const one = sectionOf(html, "enrich");
    expect(one).toContain('data-part="model"');
    expect(one.indexOf('data-part="model"')).toBeGreaterThan(one.indexOf("<details"));
    expect(one).toContain("terra · low");
    expect(sectionOf(html, "verify.author")).not.toContain('data-part="model"');
    expect(sectionOf(html, "cwc")).not.toContain('data-part="model"');
  });
  it("알림이 있는 종류를 가진 잡은 잡 줄에 '모델 점검' 표시가 선다(펼침 밖)", () => {
    const alert = { kind: "note" as const, role: "primary" as const, type: "retiring" as const, text: "gpt-5.6-sol — 2026-12-23 은퇴 예정 · 후속 gpt-6.2-sol" };
    const jobs = allJobs().map((j) => (j.id === "note" ? { ...j, kinds: j.kinds.map((k, i) => (i === 0 ? { ...k, alerts: [alert] } : k)) } : j));
    const html = renderTable(jobs, "detail");
    expect(outsideDetails(html, "note")).toContain("모델 점검");
    expect(outsideDetails(html, "enrich")).not.toContain("모델 점검");
  });
});

describe("호출 종류 시안 — detail(기본)", () => {
  it("종류가 둘 이상인 잡만 펼침 안에 '이 잡이 하는 일' 표 · 하나인 잡·수확 잡은 없다", () => {
    const html = renderTable(allJobs(), "detail");
    const author = sectionOf(html, "verify.author");
    expect(author).toContain("이 잡이 하는 일");
    expect(author).toContain("저자 지금 소속 찾기");
    expect(author).toContain("저자 신원 확인·프로필");
    expect(author.indexOf("이 잡이 하는 일")).toBeGreaterThan(author.indexOf("<details"));
    for (const one of ["enrich", "verify.benchmark", "verify.citation", "affiliations", "curate", "cwc"]) expect(sectionOf(html, one)).not.toContain("이 잡이 하는 일");
    expect(html.match(/이 잡이 하는 일/g) ?? []).toHaveLength(4); // note · verify.author · verify.institution · verify.venue
  });
  it("슬롯 없이 그린 잡 줄에는 안내 문구가 없다", () => {
    expect(renderRow(rowOf("verify.author", { kinds: [kindView("author-identity"), kindView("author-affiliation")] }))).not.toContain("이 잡이 하는 일");
  });
});

describe("종류 이름 칸 — 한 글자씩 꺾이지 않는다(실화면 확인 2026-12-06)", () => {
  it("표: 종류 칸은 이름 폭(KIND_NAME_MIN_W) 아래로 줄지 않고 낱말 단위로만 꺾인다", () => {
    const html = kindTableOf(allJobs());
    const cellOf = kindRowOf(html, CALL_KINDS["author-identity"].label).match(/<td[^>]*>/)![0];
    expect(cellOf).toContain(`min-width:${KIND_NAME_MIN_W}px`);
    expect(cellOf).toContain("word-break:keep-all");
  });
  it("들여 쓴 줄: 이름 칸도 낱말 단위로만 꺾인다", () => {
    const html = wrap(<KindIndentRows rows={[kindView("author-identity")]} modelVariant="chip" since={null} now={0} />);
    const nameSpan = html.slice(html.indexOf('data-kind-row="')).match(/<span[^>]*>/)![0];
    expect(nameSpan).toContain("word-break:keep-all");
  });
});

describe("호출 종류 시안 — rows", () => {
  it("들여 쓴 종류 줄이 펼침 밖에 늘 보인다(종류 둘 이상만)", () => {
    const html = renderTable(allJobs(), "rows");
    expect(outsideDetails(html, "verify.author")).toContain("저자 신원 확인·프로필");
    expect(outsideDetails(html, "verify.author")).toContain("저자 지금 소속 찾기");
    expect(sectionOf(html, "verify.author")).not.toContain("이 잡이 하는 일");
    expect(outsideDetails(html, "enrich")).not.toContain(CALL_KINDS["concept-sections"].label);
    expect(html.match(/data-kind-row="/g) ?? []).toHaveLength(2 + 2 + 2 + 2);
  });
  it("줄 = 종류 이름 · 지난 7일 호출 · 모델 — 호출이 없으면 '호출 없음'", () => {
    const html = wrap(<KindIndentRows rows={[kindView("venue-place"), kindView("venue-year", { week: null, byModelShare: [] })]} modelVariant="chip" since={null} now={0} />);
    expect(html).toContain("실린 곳 찾기");
    expect(html).toContain("gpt-6.1-terra · low(추천 2026-12-05)");
    expect(html).toContain("호출 없음");
  });
  it("호출 수는 이름을 달고(7일 호출 N) 기록 길이 곁말은 들여 쓴 덩어리 위에 한 번 — 숫자만 덩그러니 서지 않는다", () => {
    const html = wrap(<KindIndentRows rows={[kindView("venue-place"), kindView("venue-year")]} modelVariant="chip" since="2026-12-07T00:00:00.000Z" now={Date.parse("2026-12-09T00:00:00Z")} />);
    expect(html.match(/7일 호출 10/g) ?? []).toHaveLength(2);
    expect(html.match(/지난 7일 · 기록 시작 2026-12-07/g) ?? []).toHaveLength(1);
    expect(html.indexOf("기록 시작")).toBeLessThan(html.indexOf("data-kind-row="));
    const none = wrap(<KindIndentRows rows={[kindView("venue-year", { week: null, byModelShare: [] })]} modelVariant="chip" since={null} now={0} />);
    expect(none).toContain("호출 없음");
    expect(none).not.toContain("7일 호출");
  });
});

describe("호출 종류 시안 — table", () => {
  it("잡 표 안에는 종류를 놓지 않는다(표 하나는 page가 아래에 둔다) · 종류 14줄", () => {
    const jobs = allJobs();
    const html = renderTable(jobs, "table");
    expect(html).not.toContain("이 잡이 하는 일");
    expect(html).not.toContain("data-kind-row");
    const table = kindTableOf(jobs);
    expect(table.match(/data-kind="/g) ?? []).toHaveLength(CALL_KIND_IDS.length);
    expect(CALL_KIND_IDS).toHaveLength(14);
  });
  it("열 머리 9 — 종류 · 하는 일 · 지난 7일 호출 · 모델 · 큰 모델로 다시 · 실패 · 못 읽은 답 · 토큰 · 웹 검색", () => {
    const html = kindTableOf(allJobs());
    const head = html.slice(html.indexOf("<thead"), html.indexOf("</thead>"));
    const names = ["종류", "하는 일", "지난 7일 호출", "모델", "큰 모델로 다시", "실패", "못 읽은 답", "토큰", "웹 검색"];
    const pos = names.map((h) => head.indexOf(`>${h}<`));
    expect(pos.every((p) => p >= 0)).toBe(true);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
  });
  it("칸 — 호출 · 큰 모델로 다시 · 실패 · 못 읽은 답은 개수 그대로, 토큰은 답이 온 호출 평균 + 사용량 모름, 달러는 없다", () => {
    const html = kindTableOf(allJobs());
    const r = kindRowOf(html, "저자 신원 확인·프로필");
    expect(r).toContain(">10<");
    expect(r).toContain(">2<"); // 큰 모델로 다시
    expect(r).toContain(">1<"); // 실패
    expect(r).toContain(">3<"); // 못 읽은 답
    expect(r).toContain("입력 10,000(캐시 0) · 출력 500");
    expect(r).toContain("사용량 모름 2");
    expect(r).toContain("6회 · 늘 씀");
    expect(r).toContain("codex:gpt-6.1-terra 70%"); // 실제로 답한 모델 비율 — 합이 1이 아니어도 맞추지 않는다
    expect(r).toContain("gpt-6.1-terra · low(추천 2026-12-05)"); // 지금 설정
    expect(html).not.toMatch(/\$|달러/);
  });
  it("기록이 짧으면 시작 날짜를 밝히고, 부르지 않은 종류는 '호출 없음' · 나머지 칸은 비어 있다(0이 아니다)", () => {
    const html = kindTableOf(allJobs("venue-year"), { since: "2026-12-07T00:00:00.000Z", now: Date.parse("2026-12-09T00:00:00Z") });
    expect(html).toContain("지난 7일 · 기록 시작 2026-12-07");
    const r = kindRowOf(html, "실린 해 찾기");
    expect(r).toContain("호출 없음");
    expect(r).not.toMatch(/>0</);
    expect(r.match(/<td[^>]*><\/td>/g) ?? []).toHaveLength(5); // 큰 모델로 다시 · 실패 · 못 읽은 답 · 토큰 · 웹 검색
  });
  it("기록이 7일을 넘으면 곁말은 '지난 7일'뿐", () => {
    const html = kindTableOf(allJobs(), { since: "2026-09-01T00:00:00.000Z" });
    expect(html).toContain("지난 7일");
    expect(html).not.toContain("기록 시작");
  });
  it("460 — 표는 가로로 넘치면 틀 안에서 밀리고, 토큰·웹 검색 칸은 좁은 칸 폭에서 숨는다(페이지는 안 넘친다)", () => {
    const html = kindTableOf(allJobs());
    expect(html).toMatch(/overflow-x:\s*auto/);
    expect(html).toContain("kt-frame");
    expect(html.match(/class="kt-wide"/g) ?? []).toHaveLength(2 + 2 * 14); // 머리 둘 + 칸 둘 × 14줄
  });
});

describe("시안 막대", () => {
  const bar = (current: { kinds: KindsVariant; model: "chip" | "column" | "panel" }, params: Record<string, string | undefined> = {}) =>
    wrap(<VariantBar path="/status/jobs" params={params} kinds={current.kinds} model={current.model} />);
  it("nav 하나 · 묶음 둘('종류 보이기' · '모델 근거') · 지금 시안에만 aria-current · 누르는 높이 44", () => {
    const html = bar({ kinds: "rows", model: "chip" });
    expect(html).toContain('<nav aria-label="시안 고르기"');
    expect(html).toContain("종류 보이기");
    expect(html).toContain("모델 근거");
    expect(html.match(/aria-current="page"/g) ?? []).toHaveLength(2);
    expect(html).toMatch(/aria-current="page"[^>]*>줄 아래|>줄 아래</);
    expect(html).toContain("min-height:44px");
    expect(html).toContain("position:fixed");
  });
  it("링크는 미리 받지 않는다(AGENTS.md §7 — 페이지가 force-dynamic이고 무겁다)", () => {
    const links: Array<{ prefetch?: boolean; href: string }> = [];
    const walk = (n: unknown): void => {
      if (n == null || typeof n !== "object") return;
      if (Array.isArray(n)) return n.forEach(walk);
      const el = n as { type?: unknown; props?: { children?: unknown; prefetch?: boolean; href: string } };
      if (el.type === Link && el.props) links.push(el.props);
      if (typeof el.type === "function") return walk((el.type as (p: unknown) => unknown)(el.props));
      walk(el.props?.children);
    };
    walk(VariantBar({ path: "/status/jobs", params: {}, kinds: "detail", model: "chip" }));
    expect(links).toHaveLength(6);
    expect(links.every((l) => l.prefetch === false)).toBe(true);
  });
  it("고정 막대가 마지막 줄을 가리지 않는다 — page가 막대 높이만큼(줄 바꿈 최대 4줄) 아래를 비워 둔다", () => {
    expect(VARIANT_BAR_RESERVE).toBeGreaterThanOrEqual(4 * TOUCH_TARGET);
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/status/jobs/page.tsx"), "utf8");
    expect(page).toMatch(/paddingBottom:\s*VARIANT_BAR_RESERVE/);
  });
  it("링크는 다른 쪽 시안과 다른 검색 칸을 지킨다", () => {
    const html = bar({ kinds: "table", model: "panel" }, { kinds: "table", model: "panel", tab: "x" });
    expect(html).toContain('href="/status/jobs?kinds=detail&amp;model=panel&amp;tab=x"');
    expect(html).toContain('href="/status/jobs?kinds=table&amp;model=column&amp;tab=x"');
  });
});
