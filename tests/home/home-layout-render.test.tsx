/**
 * 홈 배치(2026-10-02 홈 재설계 스펙 §5 시안 D) — 페이지(page.tsx)는 async 서버 컴포넌트라 정적 렌더로 못 잡는다.
 * 그래서 **배치만** 순수 컴포넌트로 떼어 여기서 핀한다. 잡는 계약:
 *   ① 마크업은 한 벌이다 — 모바일용 두 번째 블록 더미를 만들지 않는다.
 *   ② 맨 위 전폭: 경보 줄 → 상태 한 줄, 그 아래 2단.
 *   ③ 2단 세로 순서 = 마크업 순서: 왼쪽 스포트라이트(+목록) · 오른쪽 읽기 → 판단 대기 → 정리 → 업로드.
 *   ④ 단일 열 순서 = order 클래스: 읽기 1 → 판단 대기 2 → 정리 3 → 스포트라이트 4 → 업로드 5(위가 전부라 행동이 먼저).
 *   ⑤ 덱·목록 0장(spotlight null): 스포트라이트 자리를 그리지 않고 읽기가 왼쪽 열로 올라간다. 단일 열 순서는 그대로.
 * 폭·간격의 실제 값은 globals.css가 갖고(.home-cols), 그 근거는 home-scale 표가 갖는다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import HomeLayout, { type HomeLayoutProps } from "@/app/home/home-layout";

const SLOTS: HomeLayoutProps = {
  alert: <i>ALERT</i>,
  status: <i>STATUS</i>,
  spotlight: <i>SPOT</i>,
  read: <i>READ</i>,
  pending: <i>PENDING</i>,
  triage: <i>TRIAGE</i>,
  upload: <i>UPLOAD</i>,
};
const render = (p: Partial<HomeLayoutProps> = {}) => renderToStaticMarkup(<HomeLayout {...SLOTS} {...p} />);
const html = render();
const at = (h: string, s: string) => h.indexOf(s);
/** 둘째 열의 시작 — 이보다 앞이면 왼쪽 열이다. */
const rightStart = (h: string) => h.indexOf('class="home-col"', h.indexOf('class="home-col"') + 1);
/** 블록 래퍼는 슬롯 바로 앞의 여는 div다. */
const orderOf = (h: string, slot: string) => {
  const before = h.slice(0, at(h, slot));
  return /home-o-(\d)/.exec(before.slice(before.lastIndexOf("<div")))?.[1];
};

describe("HomeLayout — 시안 D", () => {
  it("일곱 슬롯이 한 벌의 마크업으로만 존재한다(중복 없음)", () => {
    for (const slot of ["ALERT", "STATUS", "SPOT", "READ", "PENDING", "TRIAGE", "UPLOAD"]) {
      expect(html.split(slot)).toHaveLength(2);
    }
  });

  it("2단 컨테이너와 두 열", () => {
    expect(html).toContain('class="home-cols"');
    expect(html.match(/class="home-col"/g) ?? []).toHaveLength(2);
  });

  it("맨 위 전폭 — 경보 줄 → 상태 한 줄 → 2단", () => {
    expect(at(html, "ALERT")).toBeLessThan(at(html, "STATUS"));
    expect(at(html, "STATUS")).toBeLessThan(at(html, 'class="home-cols"'));
  });

  it("2단 세로 순서 = 마크업 순서 — 왼쪽 스포트라이트, 오른쪽 읽기 → 판단 대기 → 정리 → 업로드", () => {
    const right = rightStart(html);
    expect(at(html, "SPOT")).toBeLessThan(right);
    for (const s of ["READ", "PENDING", "TRIAGE", "UPLOAD"]) expect(at(html, s)).toBeGreaterThan(right);
    expect(at(html, "READ")).toBeLessThan(at(html, "PENDING"));
    expect(at(html, "PENDING")).toBeLessThan(at(html, "TRIAGE"));
    expect(at(html, "TRIAGE")).toBeLessThan(at(html, "UPLOAD"));
  });

  it("단일 열 순서는 order 클래스 — 읽기 1 · 판단 대기 2 · 정리 3 · 스포트라이트 4 · 업로드 5", () => {
    expect(orderOf(html, "READ")).toBe("1");
    expect(orderOf(html, "PENDING")).toBe("2");
    expect(orderOf(html, "TRIAGE")).toBe("3");
    expect(orderOf(html, "SPOT")).toBe("4");
    expect(orderOf(html, "UPLOAD")).toBe("5");
  });

  it("덱·목록 0장 — 스포트라이트 자리가 없고 읽기가 왼쪽 열로 올라간다(단일 열 순서는 그대로)", () => {
    const h = render({ spotlight: null });
    expect(h).not.toContain("SPOT");
    expect(h.split("READ")).toHaveLength(2);
    const right = rightStart(h);
    expect(at(h, "READ")).toBeLessThan(right);
    for (const s of ["PENDING", "TRIAGE", "UPLOAD"]) expect(at(h, s)).toBeGreaterThan(right);
    expect(orderOf(h, "READ")).toBe("1");
    expect(h.match(/home-o-4/g) ?? []).toHaveLength(0);
  });

  it("빈 슬롯도 자리를 만들지 않는다 — 래퍼는 남되 비면 CSS가 접는다(.home-block:empty)", () => {
    const empty = renderToStaticMarkup(
      <HomeLayout alert={null} status={null} spotlight={null} read={null} pending={null} triage={null} upload={null} />,
    );
    expect(empty).toContain("home-block");
    expect(empty).not.toContain("READ");
  });
});
