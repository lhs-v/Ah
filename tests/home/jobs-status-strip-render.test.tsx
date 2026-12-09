/**
 * /status/jobs 상단 띠(스펙 §6-1) 정적 렌더 — 데몬(가동·틱·마지막 작업·잠금 — 브리프 B1) · 공급자 배지(정상/막힘·재개 예정 +
 * [재개]) · 오늘 호출/일일 총량. useRouter를 쓰므로 AppRouterContext 스텁(curate-proposals-render 관례).
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import StatusStrip from "@/app/status/jobs/status-strip";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const NOW = Date.parse("2026-09-23T12:00:00Z");
type Props = React.ComponentProps<typeof StatusStrip>;
const base: Props = {
  daemon: {
    alive: true, lockHeld: true, tickAt: null, startedAt: null, tickStale: false,
    lastWork: { at: new Date(NOW - 5 * 60_000).toISOString(), job: "curate", label: "개념 큐레이션", status: "ok" },
  },
  providers: { claude: { pausedUntil: null, estimated: false }, codex: { pausedUntil: null, estimated: false }, agy: { pausedUntil: null, estimated: false } },
  today: { calls: 12, cap: 40 },
  jobs: [],
  now: NOW,
};
const render = (over: Partial<Props> = {}) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <StatusStrip {...base} {...over} />
    </AppRouterContext.Provider>,
  );
const segment = (html: string, provider: string) => {
  const i = html.indexOf(`data-provider="${provider}"`);
  const j = html.indexOf("data-provider=", i + 1);
  return html.slice(i, j < 0 ? undefined : j);
};

describe("StatusStrip", () => {
  it("한 줄에 둘을 따로: 데몬 가동 · 틱 N초 전 · 마지막 작업 <상대> — <잡> <상태> · 잠금 보유 · 기동 시각", () => {
    const html = render({
      daemon: {
        // 기동 시각은 로컬 부품으로(감사 B6 — 기계 시간대와 무관하게 "09-22 03:00")
        ...base.daemon, tickAt: new Date(NOW - 12_000).toISOString(), startedAt: new Date(2026, 8, 22, 3, 0).toISOString(),
        lastWork: { at: new Date(NOW - 2 * 3_600_000).toISOString(), job: "curate", label: "개념 큐레이션", status: "failed" },
      },
    });
    const daemon = html.slice(html.indexOf('data-part="daemon"'), html.indexOf("data-provider="));
    expect(daemon).toContain("데몬 가동");
    expect(daemon).toContain("틱 12초 전");
    expect(daemon).toContain("마지막 작업 2시간 전 — 개념 큐레이션 ");
    expect(daemon).toContain('<span style="color:var(--err)">실패</span>'); // STATUS_VOCAB 낱말·색
    expect(daemon).toContain("잠금 보유");
    expect(daemon).toContain("기동 09-22 03:00");
    // 용어 풀이 — 띠의 title 툴팁(두 낱말)
    expect(daemon).toContain("틱 — ");
    expect(daemon).toContain("마지막 작업 — ");
    expect(daemon).not.toContain("마지막 틱"); // 가동 중에는 "마지막 틱"이라 부르지 않는다(작업과 섞이던 옛 낱말)
  });

  it("틱 지연이면 경고색으로 '틱 지연' · 진행 중이면 '지금 <잡> 실행 중'", () => {
    const html = render({
      daemon: {
        ...base.daemon, tickAt: new Date(NOW - 4 * 60_000).toISOString(), tickStale: true,
        lastWork: { at: new Date(NOW).toISOString(), job: "note", label: "정리 노트", status: "running" },
      },
    });
    expect(html).toContain('<span style="color:var(--accent-gold)">틱 지연 4분</span>');
    expect(html).toContain("지금 정리 노트 실행 중");
  });

  it("데몬 정지(잠금 없음)면 '정지'를 오류색으로 · 마지막 틱 · 기록이 없으면 '틱 기록 없음'·'작업 기록 없음'", () => {
    const html = render({ daemon: { alive: false, lockHeld: false, tickAt: null, startedAt: null, tickStale: false, lastWork: null } });
    expect(html).toContain("데몬 정지");
    expect(html).toContain("var(--err)");
    expect(html).toContain("틱 기록 없음");
    expect(html).toContain("작업 기록 없음");
    expect(html).toContain("잠금 없음");
    const stopped = render({ daemon: {
      ...base.daemon, alive: false, lockHeld: false, tickAt: new Date(NOW - 3 * 3_600_000).toISOString(),
      startedAt: new Date(2026, 8, 22, 3, 0).toISOString(),
    } });
    expect(stopped).toContain("마지막 틱 09:00(3시간 전)"); // 같은 날이면 시:분(vitest TZ=UTC)
    expect(stopped).not.toContain("기동 09-22");// 정지면 죽은 프로세스의 기동 시각을 보이지 않는다
    expect(stopped).not.toContain("daemon-stop"); // 정지 사실(stop)이 없으면 정지 줄도 없다
  });

  // 2026-10-25 후속 5 — 정지면 "왜 멈췄나": 종료 사유(없으면 급정지 — 오류색)와 로그 마지막 줄을 제 줄에.
  it("데몬 정지 줄 — 종료 사유 · 마지막 로그 / 사유가 없으면 '기록 없음(급정지)'(오류색) / 날이 다르면 MM-DD HH:mm", () => {
    const dead = { ...base.daemon, alive: false, lockHeld: false, tickAt: new Date(NOW - 50 * 60_000).toISOString() };
    const crashed = render({ daemon: { ...dead, stop: { at: null, reason: null, lastLog: "[note-run 2026-09-23T11:09:00.000Z] 신호 tick" } } });
    const line = crashed.slice(crashed.indexOf('data-part="daemon-stop"'), crashed.indexOf("data-provider="));
    expect(crashed).toContain("마지막 틱 11:10(50분 전)");
    expect(line).toContain('<span style="color:var(--err)">종료 사유: 기록 없음(급정지)</span>');
    expect(line).toContain(" · 마지막 로그: [note-run 2026-09-23T11:09:00.000Z] 신호 tick");
    const graceful = render({ daemon: { ...dead, tickAt: "2026-09-22T16:29:00.000Z", stop: { at: "2026-09-22T16:29:05.000Z", reason: "SIGTERM", lastLog: null } } });
    expect(graceful).toContain("마지막 틱 09-22 16:29(19시간 전)");
    expect(graceful).toContain('<span style="color:var(--text)">종료 사유: SIGTERM</span>');
    expect(graceful).not.toContain("마지막 로그:");
    // 가동 중이면 stop이 실려 와도 정지 줄을 그리지 않는다
    expect(render({ daemon: { ...base.daemon, stop: { at: null, reason: null, lastLog: "x" } } })).not.toContain("daemon-stop");
  });

  it("정지된 공급자만 막힘 + 재개 예정 + [재개] — 다른 공급자는 정상, [재개] 없음", () => {
    const html = render({
      providers: {
        claude: { pausedUntil: "2026-09-23T15:30:00Z", estimated: true },
        codex: { pausedUntil: null, estimated: false },
        agy: { pausedUntil: null, estimated: false },
      },
    });
    const claude = segment(html, "claude");
    expect(claude).toContain("막힘 · 재개 예정(추정) 09-23 15:30");
    expect(claude).toContain(">재개<");
    const codex = segment(html, "codex");
    expect(codex).toContain("정상");
    expect(codex).not.toContain(">재개<");
    expect(html.match(/>재개</g) ?? []).toHaveLength(1);
  });

  it("최근 회차가 실패로 끝난 켜진 잡이 있으면 실패색 '실패 중 N — 이름' 칸 · 없으면 칸 자체가 없다", () => {
    const last = (status: "ok" | "failed") => ({ at: new Date(NOW - 86_400_000).toISOString(), summary: "s", status });
    expect(render()).not.toContain('data-part="failing"');
    expect(render({ jobs: [{ label: "정리 노트", policy: { enabled: true }, last: last("ok") }] })).not.toContain("실패 중");
    const html = render({
      jobs: [
        { label: "개념 큐레이션", policy: { enabled: true }, last: last("failed") },
        { label: "S2 계량", policy: { enabled: true }, last: last("failed") },
        { label: "GitHub 속도", policy: { enabled: false }, last: last("failed") }, // 꺼 둔 잡은 세지 않는다
      ],
    });
    const part = html.slice(html.indexOf('data-part="failing"'));
    expect(part).toMatch(/^data-part="failing"[^>]*style="color:var\(--err\)"[^>]*>실패 중 2 — 개념 큐레이션·S2 계량</);
  });

  it("오늘 호출 / 일일 총량 — 총량이 없으면 '없음'", () => {
    expect(render()).toContain("오늘 호출 12 / 총량 40");
    expect(render({ today: { calls: 3, cap: null } })).toContain("오늘 호출 3 · 일일 총량 없음");
  });
});
