/** 지도 왼쪽 창의 말(지도 보기 구조 2026-11-18 — 사용자 결정 S1 "배치 2개 + 찾기 + 겹쳐 보기"). 군집·개념 탭은 걷었다. */
import { describe, expect, it } from "vitest";
import { FIND_COPY, GRAPH_MODE_COPY, LAYOUT_MODES, MAP_GROUP, OVERLAY_COPY } from "@/graph/mode-copy";

describe("GRAPH_MODE_COPY — 배치 둘", () => {
  it("배치는 계보 · 출처 둘뿐(군집·개념·기관·저자는 배치가 아니다)", () => {
    expect(LAYOUT_MODES).toEqual(["geneology", "venue"]);
    expect(Object.keys(GRAPH_MODE_COPY)).toEqual(["geneology", "venue"]);
    expect(GRAPH_MODE_COPY.geneology.label).toBe("계보");
    expect(GRAPH_MODE_COPY.venue.label).toBe("출처");
  });

  it("설명은 그 배치가 무엇을 자리로 쓰는지 말한다 — 계보: 반지름 = 시기 · 각도 = 앵커 칸 / 출처: 은하수 · 물줄기 = 학회·저널", () => {
    expect(GRAPH_MODE_COPY.geneology.description).toContain("가운데가 옛날, 바깥이 최근");
    expect(GRAPH_MODE_COPY.geneology.description).toContain("칸마다 앵커");
    expect(GRAPH_MODE_COPY.venue.description).toContain("은하수");
    expect(GRAPH_MODE_COPY.venue.description).toContain("물줄기마다 학회·저널");
    // 옛 설명(클릭 뒤의 일만 말하던 "직접 인용 관계: …")은 걷었다
    expect(GRAPH_MODE_COPY.geneology.description).not.toContain("직접 인용 관계");
  });
});

describe("왼쪽 창 묶음 · 찾기 · 겹쳐 보기 말", () => {
  it("묶음 머리", () => {
    expect(MAP_GROUP).toEqual({ layout: "배치", find: "찾기", overlay: "겹쳐 보기", time: "시간", trial: "시안 비교" });
  });
  it("찾기 넷 — 검색 · 기관·저자 · 출처 · 앵커만 · 모두 풀기", () => {
    expect(FIND_COPY.people).toBe("기관·저자로 찾기");
    expect(FIND_COPY.venueAll).toBe("출처: 전체");
    expect(FIND_COPY.anchors).toBe("앵커만");
    expect(FIND_COPY.clear).toBe("찾기 모두 풀기");
  });
  it("겹쳐 보기 셋 — 이름 + 무엇을 그리는지(덧말에 상대 시간어 없음)", () => {
    expect(Object.values(OVERLAY_COPY).map((o) => o.label)).toEqual(["질문 별자리", "혜성과 빛살", "읽은 곳"]);
    for (const o of Object.values(OVERLAY_COPY)) expect(o.help).not.toMatch(/요즘|최근|나중에|지금/);
  });
});
