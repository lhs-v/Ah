import { describe, it, expect } from "vitest";
import { topAreaLabels, showsAreaKey, type AreaCount } from "@/graph/area-legend";

// G-1 Task 2·3: 통계 도넛(72px·무라벨)이 색 단독 채널이라 어느 조각이 무엇인지 알 수 없었다.
// 캔버스는 테스트할 수 없으므로 "무엇을 몇 줄 쓸지"를 정하는 순수 로직만 분리해 계약을 못박는다.
// 이 함수 하나가 도넛 아래 라벨과 비계보 모드 범례의 분야색 절을 동시에 먹인다(단일 원천).

const AREAS: AreaCount[] = [
  { name: "언어모델", hue: "#6f9dff", count: 50 },
  { name: "비전", hue: "#5ecb8a", count: 20 },
  { name: "RL/에이전트", hue: "#b07cff", count: 10 },
  { name: "기반", hue: "#8a9bb5", count: 3 },
  { name: "음성", hue: "#e07aa8", count: 2 },
  { name: "생성모델", hue: "#f2994a", count: 0 },
];

describe("graph/area-legend — topAreaLabels(도넛·범례 공용 Top-N)", () => {
  it("편수 내림차순 Top3를 반환하고 나머지는 restCount로 접는다", () => {
    const r = topAreaLabels(AREAS, 3);
    expect(r.rows.map((x) => x.name)).toEqual(["언어모델", "비전", "RL/에이전트"]);
    expect(r.restCount).toBe(5); // Top3 밖 합계(기반 3 + 음성 2)
  });

  it("행은 색점을 그릴 hue와 편수를 그대로 들고 온다(소비처가 재조회하지 않게)", () => {
    const r = topAreaLabels(AREAS, 3);
    expect(r.rows[0]).toEqual({ name: "언어모델", hue: "#6f9dff", count: 50 });
  });

  it("0편 Area는 아예 제외한다(빈 섹터가 범례를 오염시키지 않게)", () => {
    // 생성모델 0편은 Top-N 후보도, restCount 가산 대상도 아니다.
    const r = topAreaLabels(AREAS, 6);
    expect(r.rows.map((x) => x.name)).not.toContain("생성모델");
    expect(r.rows).toHaveLength(5);
    expect(r.restCount).toBe(0);
  });

  it("동점은 Area명 오름차순으로 끊는다(같은 데이터=같은 범례 — 결정론)", () => {
    const tie: AreaCount[] = [
      { name: "비전", hue: "#5ecb8a", count: 7 },
      { name: "음성", hue: "#e07aa8", count: 7 },
      { name: "기반", hue: "#8a9bb5", count: 7 },
    ];
    const a = topAreaLabels(tie, 2);
    const b = topAreaLabels([...tie].reverse(), 2);
    expect(a.rows.map((x) => x.name)).toEqual(["기반", "비전"]);
    expect(b.rows.map((x) => x.name)).toEqual(a.rows.map((x) => x.name));
  });

  it("입력 배열을 정렬로 훼손하지 않는다(호출자의 seriation 순서 보존)", () => {
    const order = AREAS.map((a) => a.name);
    topAreaLabels(AREAS, 3);
    expect(AREAS.map((a) => a.name)).toEqual(order);
  });

  it("전부 0편이면 빈 결과(도넛·범례 절을 아예 숨길 수 있게)", () => {
    const r = topAreaLabels([{ name: "기타", hue: "#6b7280", count: 0 }], 3);
    expect(r.rows).toHaveLength(0);
    expect(r.restCount).toBe(0);
  });
});

describe("graph/area-legend — showsAreaKey(범례 분야색 절 노출 조건)", () => {
  // 노드 채움 = myAreaHue(graph3-client drawHue)는 전 모드에서 살아 있는데 Area 키는 계보 전용
  // 칩 행뿐이었다. 칩 행은 격리 토글(areaIsolate)이 붙어 있고 그 소비처 3곳이 모두 계보 전용이라
  // 비계보로 확장하면 죽은 컨트롤이 된다 → 범례에 읽기 전용 절을 둔다.
  // 모드 목록은 graph3-client의 mode 유니온(geneology·cluster·actor·concept·venue)을 반영한다.
  it("계보 모드는 숨긴다(Area 칩 행이 이미 전체 키 — 중복 표시 금지)", () => {
    expect(showsAreaKey("geneology", true)).toBe(false);
    expect(showsAreaKey("geneology", false)).toBe(false);
  });

  it("군집·행위자·개념은 항상 표시한다(채움이 무조건 myAreaHue)", () => {
    for (const m of ["cluster", "actor", "concept"]) {
      expect(showsAreaKey(m, true), m).toBe(true);
      expect(showsAreaKey(m, false), m).toBe(true);
    }
  });

  it("출처 모드는 분야색 토글을 따른다(꺼짐이면 별이 중립 청백 — 키가 거짓이 된다)", () => {
    expect(showsAreaKey("venue", true)).toBe(true);
    expect(showsAreaKey("venue", false)).toBe(false);
  });
});
