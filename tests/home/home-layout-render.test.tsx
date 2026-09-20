/**
 * 홈 2단 뼈대(스펙 §3·§3.4) — 페이지(page.tsx)는 async 서버 컴포넌트라 정적 렌더로 못 잡는다.
 * 그래서 **배치만** 순수 컴포넌트로 떼어 여기서 핀한다. 잡는 계약 셋:
 *   ① 마크업은 한 벌이다 — 모바일용 두 번째 블록 더미를 만들지 않는다(§3.4).
 *   ② 데스크톱 2단에서의 세로 순서는 마크업 순서다(좌: 배너→읽기→피드 · 우: 업로드→회수→정리).
 *   ③ 단일 열에서의 순서는 grid order 클래스다: 업로드 1 → 읽기 2 → 배너 3 → 피드 4 → 회수 5 →
 *      정리 6(§2 — 모바일은 위가 전부라 행동이 먼저다).
 * 폭·간격의 실제 값은 globals.css가 갖고(.home-cols), 그 근거는 home-scale 표가 갖는다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import HomeLayout from "@/app/home/home-layout";

const html = renderToStaticMarkup(
  <HomeLayout
    banner={<i>BANNER</i>}
    read={<i>READ</i>}
    feed={<i>FEED</i>}
    upload={<i>UPLOAD</i>}
    revisit={<i>REVISIT</i>}
    triage={<i>TRIAGE</i>}
  />,
);

const at = (s: string) => html.indexOf(s);

describe("HomeLayout — 2단 뼈대", () => {
  it("여섯 블록이 한 벌의 마크업으로만 존재한다(중복 없음)", () => {
    for (const slot of ["BANNER", "READ", "FEED", "UPLOAD", "REVISIT", "TRIAGE"]) {
      expect(html.split(slot)).toHaveLength(2);
    }
  });

  it("2단 컨테이너와 두 열", () => {
    expect(html).toContain('class="home-cols"');
    expect(html.match(/class="home-col"/g) ?? []).toHaveLength(2);
  });

  it("데스크톱 세로 순서 = 마크업 순서 — 좌 배너→읽기→피드, 우 업로드→회수→정리", () => {
    expect(at("BANNER")).toBeLessThan(at("READ"));
    expect(at("READ")).toBeLessThan(at("FEED"));
    expect(at("FEED")).toBeLessThan(at("UPLOAD")); // 좌 열 전체가 우 열보다 앞
    expect(at("UPLOAD")).toBeLessThan(at("REVISIT"));
    expect(at("REVISIT")).toBeLessThan(at("TRIAGE"));
  });

  it("단일 열 순서는 order 클래스 — 업로드 1·읽기 2·배너 3·피드 4·회수 5·정리 6", () => {
    const orderOf = (slot: string) => {
      // 블록 래퍼는 슬롯 바로 앞의 여는 div다.
      const before = html.slice(0, at(slot));
      return /home-o-(\d)/.exec(before.slice(before.lastIndexOf("<div")))?.[1];
    };
    expect(orderOf("UPLOAD")).toBe("1");
    expect(orderOf("READ")).toBe("2");
    expect(orderOf("BANNER")).toBe("3");
    expect(orderOf("FEED")).toBe("4");
    expect(orderOf("REVISIT")).toBe("5");
    expect(orderOf("TRIAGE")).toBe("6");
  });

  it("빈 슬롯도 자리를 만들지 않는다 — 래퍼는 남되 비면 CSS가 접는다(.home-block:empty)", () => {
    const empty = renderToStaticMarkup(
      <HomeLayout banner={null} read={null} feed={null} upload={null} revisit={null} triage={null} />,
    );
    expect(empty).toContain("home-block");
    expect(empty).not.toContain("BANNER");
  });
});
