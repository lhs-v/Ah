/**
 * /status/jobs 이력 표(스펙 §5 끝 · §6-5) 정적 렌더.
 * 계약: ① 최근 50까지 ② 열 = 잡·시각·소요·상태·요약·공급자/모델 ③ 상태는 5어휘 — partial·blocked·aborted가
 * "실패"로 적히지 않는다(§1 회귀) ④ 진행 중 행 ⑤ 실제 답한 공급자·모델 ⑥ 구 잡 이름은 "(구)" ⑦ 잡 필터 선택지.
 * 필터 동작 자체는 labels.filterRuns 순수 테스트가 맡는다(여기는 useState 초기값 = 전체).
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import HistoryTable from "@/app/status/jobs/history-table";
import { fmtAbs } from "@/app/format-time";
import { JOB_META, JOB_ORDER } from "@/jobs/registry-meta";
import { STATUS_VOCAB } from "@/jobs/status-vocab";
import type { RunView } from "@/jobs/view";

const NOW = Date.parse("2026-09-23T12:00:00Z");
const run = (n: number, over: Partial<RunView> = {}): RunView => ({
  id: `r${n}`, job: "note", label: JOB_META.note.label,
  startedAt: new Date(NOW - n * 60_000).toISOString(), finishedAt: new Date(NOW - n * 60_000 + 30_000).toISOString(),
  durationMs: 30_000, status: "ok", summary: `요약${n}`, provider: null, model: null, ...over,
});
const render = (runs: RunView[]) => renderToStaticMarkup(<HistoryTable runs={runs} now={NOW} />);

describe("HistoryTable", () => {
  it("최근 50행까지", () => {
    const html = render(Array.from({ length: 60 }, (_, i) => run(i + 1)));
    expect(html.match(/data-run="/g) ?? []).toHaveLength(50);
  });

  it("열 머리 6 — 잡·시각·소요·상태·요약·공급자/모델", () => {
    const html = render([run(1)]);
    for (const h of ["잡", "시각", "소요", "상태", "요약", "공급자/모델"]) expect(html).toContain(`>${h}<`);
  });

  it("aborted 행 — 결과 '중단(프로세스 종료)' · 소요 '—'(프로세스 종료 시각까지의 간격은 걸린 시간이 아니다, 2026-10-19)", () => {
    const html = render([run(1, { status: "aborted", durationMs: 20 * 3_600_000 })]);
    expect(html).toContain(">중단(프로세스 종료)<");
    expect(html).toMatch(/tabular-nums;color:var\(--muted\)">—</);
    expect(html).not.toContain("1200분");
  });

  it("partial·blocked·aborted는 제 라벨 — '실패'는 failed 행 하나에만", () => {
    const html = render([
      run(1, { status: "partial" }), run(2, { status: "blocked" }), run(3, { status: "aborted" }), run(4, { status: "failed" }),
    ]);
    for (const s of ["partial", "blocked", "aborted"] as const) expect(html).toContain(`>${STATUS_VOCAB[s].label}<`);
    expect(html.match(new RegExp(`>${STATUS_VOCAB.failed.label}<`, "g")) ?? []).toHaveLength(1);
  });

  it("한 줄 행(10-07 통일 3묶음) — 시각은 상대 · 절대를 한 줄로 병기, 소요 열은 머리·칸이 우측 + tabular-nums, 행 높이 32", () => {
    const html = render([run(3)]);
    expect(html).toContain(`3분 전 · ${fmtAbs(new Date(NOW - 3 * 60_000))}`);
    expect(html).not.toContain("font-size:10px"); // 옛 둘째 줄(절대 시각 10px) 없음
    expect(html.match(/text-align:right;font-variant-numeric:tabular-nums[^"]*">(소요|30초)</g) ?? []).toHaveLength(2);
    expect(html.match(/min-height:32px/g) ?? []).toHaveLength(2); // 머리 + 행 1
  });

  it("끝나지 않은 행은 '진행 중'", () => {
    expect(render([run(1, { finishedAt: null, durationMs: null })])).toContain(">진행 중<");
  });

  it("공급자/모델은 실제 기록값 · 없으면 —", () => {
    const html = render([run(1, { provider: "codex", model: "gpt-6.1-sol" }), run(2)]);
    expect(html).toContain(">codex · gpt-6.1-sol<");
    expect(html).toContain(">—<");
  });

  it("잡 칸은 RunView.label 그대로(화면이 라벨을 다시 풀지 않는다 — R18)", () => {
    const html = render([run(1, { job: "verify.author", label: "저자 검증" }), run(2, { job: "weekly", label: "옛 주간" })]);
    expect(html).toContain(">저자 검증<");
    expect(html).toContain(">옛 주간<");
  });

  it("잡 필터 — '전체' + 현행 잡 전부 + 이력에 있는 구 이름(라벨은 RunView.label)", () => {
    const html = render([run(1, { job: "evolution", label: "옛 진화" })]);
    expect(html).toContain('name="history-job"');
    expect(html).toContain('<option value="" selected="">전체</option>');
    for (const id of JOB_ORDER) expect(html).toContain(`<option value="${id}">`);
    expect(html).toContain('<option value="evolution">옛 진화</option>');
  });

  it("비었으면 그렇게 말한다", () => {
    expect(render([])).toContain("아직 실행 이력이 없습니다");
  });
});
