/** 지도 왼쪽 창의 말(지도 보기 구조 2026-11-18 — 사용자 결정 S1 "배치 2개 + 찾기 + 겹쳐 보기"). 군집·개념 탭은 걷었다. */
import { describe, expect, it } from "vitest";
import { FIND_COPY, GRAPH_MODE_COPY, LAYOUT_MODES, MAP_GROUP, OVERLAY_COPY, VENUE_COPY } from "@/graph/mode-copy";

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

describe("출처 은하수의 말(지도 UX §13 — 2026-11-18 안 ①·②)", () => {
  it("출처 설명 = 그림이 무엇을 자리로 쓰나: 은하수 · 별이 많은 달은 넓게 · 물줄기 = 학회·저널 · 아래 가스 = 아직 게재 전 · 빛줄기", () => {
    const d = GRAPH_MODE_COPY.venue.description;
    for (const w of ["은하수", "별이 많은 달은 넓게", "물줄기마다 학회·저널(두께 = 그해 편수)", "아래 가스는 아직 게재 전(arXiv)", "빛줄기", "해를 넘겨 실린 논문"]) expect(d).toContain(w);
    expect(d).not.toContain("맨 아래 미게재"); // 옛 설명 — 게재 전은 물줄기가 아니라 가스다
  });
  it("가스 수는 글로 — 해마다 '2026년 93편 · 그해 논문의 72%' · 이름표 '아직 게재 전(arXiv) · 164편'", () => {
    expect(VENUE_COPY.gasYear(2026, 93, 130)).toBe("2026년 93편 · 그해 논문의 72%");
    expect(VENUE_COPY.gasYear(2025, 36, 83)).toBe("2025년 36편 · 그해 논문의 43%");
    expect(VENUE_COPY.gasLabel(164)).toBe("아직 게재 전(arXiv) · 164편");
    expect(VENUE_COPY.laneLabel("NeurIPS", 38)).toBe("NeurIPS · 38편");
    expect(VENUE_COPY.minorName(46)).toBe("기타 46곳");
  });
  it("날짜는 절대 날짜(용어집 규칙 2) — 발표 시기 → 'YYYY년 M월' · 화면 말에 상대 시간어가 없다", () => {
    expect(VENUE_COPY.when(2026 + 9.5 / 12)).toBe("2026년 10월");
    expect(VENUE_COPY.when(2013 + 0.5 / 12)).toBe("2013년 1월");
    expect(VENUE_COPY.when(null)).toBe("날짜 없음");
    const words: string[] = [];
    for (const v of Object.values(VENUE_COPY) as unknown[]) if (typeof v === "string") words.push(v);
    words.push(VENUE_COPY.listMeta(20, 164));
    for (const w of words) expect(w).not.toMatch(/요즘|최근|나중에|그 뒤|이후/);
  });
});
