/**
 * 논문 리더의 브라우저 저장소 상태(원문 접힘 · PDF 다크 · 근거 밑줄 — src/app/papers/[id]/stored-flag.ts · viewer-pref.ts, 2026-11-18 수화 어긋남).
 * 잡는 계약:
 *   - 렌더 중에 저장소를 읽지 않는다 — 서버 그림(그리고 수화 첫 그림)은 serverValue다. 옛 꼴(useState 초기화자에서 window.localStorage)은 저장소에
 *     "1"이 있으면 서버와 다른 첫 그림을 내 "Hydration failed …"가 났다(headless Chrome 실측).
 *   - 클라 스냅숏은 이 창에서 바꾼 값 → 없으면 저장소 · 저장소 쓰기가 막혀도(프라이빗 모드) 바꾼 값이 세션 동안 남는다.
 *   - 원문 접힘의 서버 사본은 쿠키 — page.tsx가 읽어 ReaderSplit에 넘기고(첫 그림부터 접힌 채), 리더 디렉터리에는 저장소를 직접 읽는 곳이 없다.
 */
import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToString } from "react-dom/server";
import { readStoredFlag, useStoredFlag, writeStoredFlag } from "@/app/papers/[id]/stored-flag";
import CollapsibleViewer from "@/app/papers/[id]/collapsible-viewer";
import { isViewerCollapsed, viewerCollapsedCookie, VIEWER_COLLAPSED_COOKIE } from "@/app/papers/[id]/viewer-pref";

type FakeWindow = { localStorage: { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void }; addEventListener: () => void; removeEventListener: () => void };
const g = globalThis as unknown as { window?: FakeWindow };

function fakeWindow(store: Map<string, string>, reads: string[], opts: { blocked?: boolean } = {}): FakeWindow {
  return {
    localStorage: {
      getItem: (k) => { reads.push(k); if (opts.blocked) throw new Error("blocked"); return store.get(k) ?? null; },
      setItem: (k, v) => { if (opts.blocked) throw new Error("blocked"); store.set(k, v); },
    },
    addEventListener() {}, removeEventListener() {},
  };
}
afterEach(() => { delete g.window; });

function Probe(props: { k: string; serverValue: boolean }) {
  const [on] = useStoredFlag(props.k, (raw) => raw === "1", props.serverValue);
  return <span>{on ? "on" : "off"}</span>;
}

describe("useStoredFlag — 렌더 중에 저장소를 읽지 않는다", () => {
  it("서버 그림은 serverValue — 저장소에 \"1\"이 있어도 읽지 않는다 · 접이식 원문(저장소 접힘 \"1\")도 첫 그림은 펼침", () => {
    const reads: string[] = [];
    g.window = fakeWindow(new Map([["probe:a", "1"], ["paper:viewer:collapsed", "1"]]), reads);
    expect(renderToString(<Probe k="probe:a" serverValue={false} />)).toContain("off");
    expect(renderToString(<Probe k="probe:a" serverValue={true} />)).toContain("on");
    const viewer = renderToString(<CollapsibleViewer><i /></CollapsibleViewer>);
    expect(viewer).toContain("접기 ◂");
    expect(viewer).not.toContain("원문 ▸");
    expect(reads).toEqual([]);
  });

  it("클라 스냅숏 — 저장소 값 · 이 창에서 쓴 값 · 저장소가 막혀도 쓴 값이 남는다", () => {
    const store = new Map([["probe:b", "1"]]);
    g.window = fakeWindow(store, []);
    const on = (raw: string | null) => raw === "1";
    expect(readStoredFlag("probe:b", on)).toBe(true);
    writeStoredFlag("probe:b", false);
    expect([readStoredFlag("probe:b", on), store.get("probe:b")]).toEqual([false, "0"]);
    g.window = fakeWindow(new Map(), [], { blocked: true });
    expect(readStoredFlag("probe:c", on)).toBe(false); // 읽기가 막히면 없는 값
    writeStoredFlag("probe:c", true);
    expect(readStoredFlag("probe:c", on)).toBe(true);
  });
});

describe("원문 접힘의 서버 사본(쿠키)", () => {
  it("쿠키 한 줄 · 값 읽기(\"1\"만 접힘)", () => {
    expect(viewerCollapsedCookie(true)).toBe(`${VIEWER_COLLAPSED_COOKIE}=1; path=/; max-age=31536000; samesite=lax`);
    expect([isViewerCollapsed("1"), isViewerCollapsed("0"), isViewerCollapsed(undefined)]).toEqual([true, false, false]);
  });

  it("page.tsx가 쿠키를 읽어 넘기고 · 리더 디렉터리에는 저장소를 직접 읽는 곳이 없다(stored-flag.ts 하나)", () => {
    const dir = path.join(process.cwd(), "src/app/papers/[id]");
    const page = fs.readFileSync(path.join(dir, "page.tsx"), "utf8");
    expect(page).toContain("(await cookies()).get(VIEWER_COLLAPSED_COOKIE)");
    expect(page).toContain("viewerCollapsed={viewerCollapsed}");
    const offenders = fs.readdirSync(dir)
      .filter((f) => /\.tsx?$/.test(f) && f !== "stored-flag.ts")
      .filter((f) => /(localStorage|sessionStorage)\.getItem/.test(fs.readFileSync(path.join(dir, f), "utf8")));
    expect(offenders).toEqual([]);
  });
});
