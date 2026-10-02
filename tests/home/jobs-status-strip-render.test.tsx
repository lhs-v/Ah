/**
 * /status/jobs 상단 띠(스펙 §6-1) 정적 렌더 — 데몬(가동·마지막 틱·잠금) · 공급자 배지(정상/막힘·재개 예정 +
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
  providers: { claude: { pausedUntil: null, estimated: false }, codex: { pausedUntil: null, estimated: false } },
  today: { calls: 12, cap: 40 },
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
  it("데몬 가동 · 마지막 틱 상대 시각 · 잠금 보유", () => {
    const html = render();
    expect(html).toContain("데몬 가동");
    expect(html).toContain("마지막 틱 5분 전");
    expect(html).toContain("잠금 보유");
  });

  it("데몬이 죽었으면 '멈춤'을 오류색으로, 틱 기록이 없으면 그렇게 말한다", () => {
    const html = render({ daemon: { alive: false, lockHeld: false, tickAt: null, startedAt: null, tickStale: false, lastWork: null } });
    expect(html).toContain("데몬 멈춤");
    expect(html).toContain("var(--err)");
    expect(html).toContain("기록 없음");
    expect(html).toContain("잠금 없음");
  });

  it("정지된 공급자만 막힘 + 재개 예정 + [재개] — 다른 공급자는 정상, [재개] 없음", () => {
    const html = render({
      providers: {
        claude: { pausedUntil: "2026-09-23T15:30:00Z", estimated: true },
        codex: { pausedUntil: null, estimated: false },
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

  it("오늘 호출 / 일일 총량 — 총량이 없으면 '없음'", () => {
    expect(render()).toContain("오늘 호출 12 / 총량 40");
    expect(render({ today: { calls: 3, cap: null } })).toContain("오늘 호출 3 · 일일 총량 없음");
  });
});
