import { describe, it, expect } from "vitest";
import { topAreaLabels, type AreaCount } from "@/graph/area-legend";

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
