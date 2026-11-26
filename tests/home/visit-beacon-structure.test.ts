/**
 * 방문 기록 비콘(스펙 §4 "노출 기록"의 같은 규칙 · §7 "방문 기록" · SP4).
 * ① startVisitBeacon(순수 — 환경 주입): 탭 보임이 이어서 2초면 1회 · 숨으면 처음부터 · 보이기 전엔 세지 않음 · po:nolog · 정리.
 *    (node 환경이라 effect를 돌리지 않는다 — 타이머 판정을 함수로 빼서 가짜 시계로 본다.)
 * ② noLogSet: localStorage 플래그 · 저장소가 던지면 끄지 않음.
 * ③ 구조: "use client" · 값 import는 순수 모듈뿐 · 상세 페이지 6곳(논문·개념·태스크·저자·기관·벤치마크 — R1)이 비콘을 한 번씩 꽂았다.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { startVisitBeacon, type BeaconEnv } from "@/app/visit-beacon";
import { NOLOG_KEY, noLogSet } from "@/app/no-log";
import { SEEN_MIN_MS } from "@/spotlight/kinds";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** 가짜 탭 — 보임 상태와 visibilitychange 구독자를 손으로 움직인다. */
function fakeTab(opts: { visible?: boolean; noLog?: boolean } = {}) {
  let visible = opts.visible ?? true;
  const listeners = new Set<() => void>();
  const send = vi.fn();
  const env: BeaconEnv = {
    isVisible: () => visible,
    onVisibilityChange: (cb) => {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
    noLog: () => opts.noLog ?? false,
    send,
  };
  const setVisible = (v: boolean) => {
    visible = v;
    for (const cb of [...listeners]) cb();
  };
  return { env, send, setVisible, listeners };
}

describe("startVisitBeacon", () => {
  it("보이는 탭 — 2초(SEEN_MIN_MS) 직전엔 안 보내고 2초에 1회, 그 뒤 듣기를 멈춘다(한 방문 1회)", () => {
    vi.useFakeTimers();
    const t = fakeTab();
    startVisitBeacon(t.env);
    expect(SEEN_MIN_MS).toBe(2000);
    vi.advanceTimersByTime(1999);
    expect(t.send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(t.send).toHaveBeenCalledTimes(1);
    expect(t.listeners.size).toBe(0);
    t.setVisible(false);
    t.setVisible(true);
    vi.advanceTimersByTime(10_000);
    expect(t.send).toHaveBeenCalledTimes(1);
  });

  it("숨은 채 열림 — 보일 때부터 센다", () => {
    vi.useFakeTimers();
    const t = fakeTab({ visible: false });
    startVisitBeacon(t.env);
    vi.advanceTimersByTime(5000);
    expect(t.send).not.toHaveBeenCalled();
    t.setVisible(true);
    vi.advanceTimersByTime(2000);
    expect(t.send).toHaveBeenCalledTimes(1);
  });

  it("2초 전에 숨으면 버리고, 다시 보이면 처음부터 2초(누적하지 않는다)", () => {
    vi.useFakeTimers();
    const t = fakeTab();
    startVisitBeacon(t.env);
    vi.advanceTimersByTime(1500);
    t.setVisible(false);
    vi.advanceTimersByTime(5000);
    t.setVisible(true);
    vi.advanceTimersByTime(1999);
    expect(t.send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(t.send).toHaveBeenCalledTimes(1);
  });

  it("보임 알림이 겹쳐 와도 타이머는 하나 — 1회만 보낸다", () => {
    vi.useFakeTimers();
    const t = fakeTab();
    startVisitBeacon(t.env);
    vi.advanceTimersByTime(1000);
    t.setVisible(true); // 이미 보이는 중에 온 중복 알림 — 타이머를 다시 걸지도, 처음부터 세지도 않는다
    vi.advanceTimersByTime(1000);
    expect(t.send).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10_000);
    expect(t.send).toHaveBeenCalledTimes(1);
  });

  it("po:nolog — 아무것도 걸지 않는다(검증용 창)", () => {
    vi.useFakeTimers();
    const t = fakeTab({ noLog: true });
    startVisitBeacon(t.env);
    vi.advanceTimersByTime(10_000);
    expect(t.send).not.toHaveBeenCalled();
    expect(t.listeners.size).toBe(0);
  });

  it("정리(언마운트) — 2초 전에 떠나면 보내지 않고 리스너도 남기지 않는다 · 보낸 뒤 정리도 안전하다", () => {
    vi.useFakeTimers();
    const t = fakeTab();
    const stop = startVisitBeacon(t.env);
    vi.advanceTimersByTime(1000);
    stop();
    vi.advanceTimersByTime(10_000);
    expect(t.send).not.toHaveBeenCalled();
    expect(t.listeners.size).toBe(0);

    const u = fakeTab();
    const stop2 = startVisitBeacon(u.env);
    vi.advanceTimersByTime(SEEN_MIN_MS);
    expect(() => stop2()).not.toThrow();
    expect(u.send).toHaveBeenCalledTimes(1);
  });
});

describe("noLogSet", () => {
  const storage = (getItem: (k: string) => string | null) => vi.stubGlobal("window", { localStorage: { getItem } });
  it("localStorage[po:nolog] === '1'일 때만 true", () => {
    expect(NOLOG_KEY).toBe("po:nolog");
    storage((k) => (k === NOLOG_KEY ? "1" : null));
    expect(noLogSet()).toBe(true);
    storage((k) => (k === NOLOG_KEY ? "0" : null));
    expect(noLogSet()).toBe(false);
  });
  it("저장소가 던지거나 window가 없으면 false(끄지 않음)", () => {
    storage(() => { throw new Error("SecurityError"); });
    expect(noLogSet()).toBe(false);
    vi.unstubAllGlobals();
    expect(noLogSet()).toBe(false);
  });
});

describe("구조", () => {
  const ROOT = process.cwd();
  const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
  /** 값 import 지정자 — status-jobs-structure.test.ts와 같은 규칙. */
  function valueImports(src: string): string[] {
    const out: string[] = [];
    for (const m of src.matchAll(/^import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];?/gm)) {
      const clause = m[1].trim();
      if (clause.startsWith("type ")) continue;
      const braces = clause.match(/^\{([\s\S]*)\}$/);
      if (braces && braces[1].split(",").map((s) => s.trim()).filter(Boolean).every((s) => s.startsWith("type "))) continue;
      out.push(m[2]);
    }
    return out;
  }

  it('visit-beacon — "use client" · 값 import는 react·api-call·no-log·kinds뿐 · /api/visits로 보낸다 · 2초는 SEEN_MIN_MS 한 벌', () => {
    const src = read("src/app/visit-beacon.tsx");
    expect(src.trimStart().startsWith('"use client"')).toBe(true);
    expect(valueImports(src).filter((s) => !["react", "@/app/api-call", "@/app/no-log", "@/spotlight/kinds"].includes(s))).toEqual([]);
    expect(src).toContain('"/api/visits"');
    expect(src).toContain('document.visibilityState === "visible"');
    expect(src).toContain("SEEN_MIN_MS");
    expect(src).not.toMatch(/\b2000\b/); // 각자 상수를 만들지 않는다(R6)
    expect(src).toContain("[kind, id, tab]"); // 같은 부품이 다른 대상(·논문 탭)으로 다시 그려지면 그 대상도 1회 센다
    expect(valueImports(read("src/app/no-log.ts"))).toEqual([]);
  });

  it.each([
    ["src/app/papers/[id]/page.tsx", '<VisitBeacon kind="paper" id={paper.id} />'],
    ["src/app/concepts/[slug]/page.tsx", '<VisitBeacon kind="method" id={detail.methodId} />'],
    ["src/app/tasks/[slug]/page.tsx", '<VisitBeacon kind="task" id={detail.taskId} />'],
    ["src/app/authors/[slug]/page.tsx", '<VisitBeacon kind="author" id={detail.authorId} />'],
    ["src/app/institutions/[slug]/page.tsx", '<VisitBeacon kind="institution" id={detail.institutionId} />'],
    ["src/app/benchmarks/[slug]/page.tsx", '<VisitBeacon kind="benchmark" id={detail.benchmarkId} />'],
  ])("%s — 비콘을 한 번 꽂았다(notFound·redirect 뒤의 렌더 안)", (file, tag) => {
    const src = read(file);
    expect(src).toContain('import { VisitBeacon } from "@/app/visit-beacon";');
    expect(src).toContain(tag);
    expect(src.split("<VisitBeacon").length - 1).toBe(1); // 같은 대상을 한 화면에서 두 번 세지 않는다
    expect(src.indexOf(tag)).toBeGreaterThan(src.lastIndexOf("notFound()"));
    expect(src.indexOf(tag)).toBeGreaterThan(src.lastIndexOf("redirect("));
  });
});
