/**
 * 지도 `기관·저자로 찾기` 목록의 받기 상태(2026-12-02 사용자 "그래프에서 저자 목록 열면 불러오는 중으로 계속 로딩인데") — 정적 렌더.
 * 응답(GET /api/graph/entity)을 못 받으면 "불러오는 중"에 멈춰 두지 않고 계보 카드 `관계`와 같은 한 줄(LoadFailedLine)로 말한다:
 * 무엇을 못 받았는지 + [다시 불러오기]. 렌즈 셋(기관·저자·오간 사람)이 같은 응답 한 벌을 나눠 읽으므로 두 목록 다 같은 줄이다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MovesList, PeopleList } from "@/app/graph/people-view";
import { LoadFailedLine } from "@/app/graph/card-shell";
import { MOVES_VIEW_DEFAULT } from "@/app/graph/moves-lens";

const noop = () => {};
const people = (load: "loading" | "failed" | "ready") =>
  renderToStaticMarkup(
    <PeopleList map={null} lens="author" onLens={noop} onSelect={noop} nowYear={2026} load={load} onRetry={noop} variant="side" onClose={noop} />,
  );
const moves = (load: "loading" | "failed" | "ready") =>
  renderToStaticMarkup(
    <MovesList log={null} view={MOVES_VIEW_DEFAULT} onView={noop} onLens={noop} onPickPaper={noop} load={load} onRetry={noop} variant="sheet" onClose={noop} />,
  );

describe("기관·저자 찾기 목록 — 받기 상태 셋", () => {
  it("못 받았으면 '목록을 불러오지 못했습니다.' + 다시 불러오기 — '불러오는 중'은 없다", () => {
    for (const html of [people("failed"), moves("failed")]) {
      expect(html).toContain("목록을 불러오지 못했습니다.");
      expect(html).toContain(">다시 불러오기<");
      expect(html).not.toContain("불러오는 중");
    }
  });

  it("받는 중이면 '불러오는 중'만 — 실패 줄은 없다", () => {
    for (const html of [people("loading"), moves("loading")]) {
      expect(html).toContain("불러오는 중");
      expect(html).not.toContain("불러오지 못했습니다");
    }
  });

  it("실패 줄은 계보 카드 `관계`와 한 부품(LoadFailedLine) — 문구만 다르다", () => {
    const line = renderToStaticMarkup(<LoadFailedLine text="목록을 불러오지 못했습니다." onRetry={noop} />);
    expect(people("failed")).toContain(line);
    expect(moves("failed")).toContain(line);
  });
});
