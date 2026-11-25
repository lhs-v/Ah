/**
 * 지도 캔버스 크기 트립와이어(2026-11-25 운영 사고 — 사용자 "모바일 Graph에서 계보·출처·필터 탭이 어느 순간 사라진다").
 * 원인: ForceGraph2D에 너비·높이를 넘기지 않아 force-graph가 모듈이 처음 실행될 때의 window.innerWidth·innerHeight를 기본값으로
 * 한 번만 잡았다(창 크기 변화를 따라가지 않는다). 창 높이만 한 캔버스가 전역 바(45px) 아래에 놓여 문서가 늘 화면보다 길었고, 주소창이 다시
 * 나타나거나 화면을 돌리거나 폴드를 펴고 접으면 더 길어졌다 — 칩·시트를 밀면 문서가 스크롤되어 칩 줄이 sticky 전역 바 밑으로 사라졌다
 * (헤드리스 재현: 주소창 복귀 102px · 가로 회전 400px 스크롤, 칩 줄 화면 밖).
 * 지키는 것: ① 캔버스 크기는 지도 틀을 잰 값(width·height prop) ② 지도 틀은 넘침을 자른다 ③ 지도 페이지 높이는 보이는 화면(dvh).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

describe("지도 캔버스 크기 = 지도 틀(창 크기에 굳지 않는다)", () => {
  const client = read("src/app/graph/graph3-client.tsx");

  it("ForceGraph2D는 지도 틀을 잰 너비·높이를 받는다", () => {
    const at = client.indexOf("<ForceGraph2D");
    expect(at).toBeGreaterThan(-1);
    const props = client.slice(at, client.indexOf("/>", at));
    expect(props).toMatch(/\{\.\.\.\(mapBox \? \{ width: mapBox\.w, height: mapBox\.h \} : \{\}\)\}/);
  });

  it("지도 틀(터치·데스크톱 둘 다)은 넘침을 자른다 — 안쪽 요소가 문서를 늘리지 못한다", () => {
    expect(client).toMatch(/const TOUCH_WRAP: CSSProperties = \{[^}]*overflow: "hidden"/);
    expect(client).toMatch(/const DESK_WRAP: CSSProperties = \{[^}]*overflow: "hidden"/);
  });

  it("지도 페이지 높이는 보이는 화면(dvh) — 모바일 100vh는 주소창이 숨은 높이라 문서가 화면보다 길어진다", () => {
    const page = read("src/app/graph/page.tsx");
    expect(page).toContain("height: `calc(100dvh - ${NAV_BAR_H}px)`");
    expect(page).not.toContain("height: `calc(100vh - ${NAV_BAR_H}px)`");
  });
});
