/**
 * 업로드 독(스펙 §3.2 · 브리프 §5) — 초기 마크업만 정적 렌더로 핀한다. 드롭·폴링·항목 상태는
 * 클라 state라 여기서 못 보고(그쪽 계약은 parseArxivList·status API 테스트가 각자 가진다),
 * 여기서 잡는 것은 "홈에 들어온 사람이 처음 보는 표적"이다: Fitts대로 큰 드롭존 하나 +
 * 여러 개를 받는 칸들 + 묶음 전체에 붙는 "왜 보나요?" 한 칸.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import UploadDock from "@/app/home/upload-dock";
import { DROPZONE_MIN_H, BUTTON_H } from "@/app/home/home-scale";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const html = () =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <UploadDock />
    </AppRouterContext.Provider>,
  );

describe("UploadDock — 초기 마크업", () => {
  it("드롭존은 열 전폭·최소 120px(Fitts — 크고 가까운 표적)", () => {
    expect(html()).toContain(`min-height:${DROPZONE_MIN_H}px`);
  });

  it("PDF는 파일 입력으로도 받는다(드롭을 못 하는 사람을 막지 않는다)", () => {
    const h = html();
    expect(h).toContain('type="file"');
    expect(h).toContain('accept="application/pdf"');
  });

  it("PDF는 여러 개를 한 번에 받는다(브리프 §5 — 드롭도 파일 선택도)", () => {
    const h = html();
    expect(h).toContain("multiple");
    expect(h).toContain("여러 개 가능");
  });

  it("arXiv 칸은 하나 — ID도 링크도 같은 칸이고 줄바꿈·쉼표로 여러 개(§3.2 '텍스트 입력 하나')", () => {
    const h = html();
    expect(h).toContain("arXiv ID 또는 링크");
    expect(h).toContain("<textarea");
    expect(h).toContain("줄바꿈·쉼표로 여러 개");
  });

  it("'왜 보나요?' 한 칸이 묶음 전체에 붙는다(상한 2000자 — WHY_NOTE_MAX 한 상수 — 은 입력 자체가 막는다)", () => {
    const h = html();
    expect(h).toContain("왜 보나요?(선택 · 2000자)");
    expect(h).toContain('maxLength="2000"');
    // 파일 입력 말고 눈에 보이는 입력은 "왜 보나요?" 한 칸뿐이다(arXiv는 textarea).
    expect(h.match(/<input(?![^>]*type="file")/g) ?? []).toHaveLength(1);
    expect(h).toContain(`height:${BUTTON_H}px`);
  });

  it("상태 줄은 처음에 없다 — 아무 일도 없었으면 아무 말도 하지 않는다", () => {
    const h = html();
    expect(h).not.toContain("처리 중");
    expect(h).not.toContain("올리는 중");
    expect(h).not.toContain("도착:");
    expect(h).not.toContain("편 대기");
  });
});
