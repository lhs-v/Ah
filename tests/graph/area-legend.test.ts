import { describe, it, expect } from "vitest";
import { eq, sql } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { loadGraph2 } from "@/graph/query2";
import { computeMapStats } from "@/graph/map-stats";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { axis, seedMethodAnchor, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";
import { topAreaLabels, showsAreaKey, areaCountsFromNodes, type AreaCount } from "@/graph/area-legend";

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
  // 노드 채움 = anchorHue(graph3-client drawHue)는 전 모드에서 살아 있는데 Area 키는 계보 전용
  // 칩 행뿐이었다. 칩 행은 격리 토글(areaIsolate)이 붙어 있고 그 소비처 3곳이 모두 계보 전용이라
  // 비계보로 확장하면 죽은 컨트롤이 된다 → 범례에 읽기 전용 절을 둔다.
  // 모드 목록은 graph3-client의 mode 유니온(geneology·cluster·entity·concept·venue)을 반영한다 — entity는 이 범례를 그리지 않는다.
  it("계보 모드는 숨긴다(Area 칩 행이 이미 전체 키 — 중복 표시 금지)", () => {
    expect(showsAreaKey("geneology", true)).toBe(false);
    expect(showsAreaKey("geneology", false)).toBe(false);
  });

  it("군집·개념은 항상 표시한다(채움이 무조건 anchorHue)", () => {
    for (const m of ["cluster", "concept"]) {
      expect(showsAreaKey(m, true), m).toBe(true);
      expect(showsAreaKey(m, false), m).toBe(true);
    }
  });

  it("출처 모드는 분야색 토글을 따른다(꺼짐이면 별이 중립 청백 — 키가 거짓이 된다)", () => {
    expect(showsAreaKey("venue", true)).toBe(true);
    expect(showsAreaKey("venue", false)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 두 집계의 동일성 계약 (PGlite) — 이 블록이 존재하는 이유
// ---------------------------------------------------------------------------
// 같은 화면에 범례("분야색" 절)와 통계 도넛(Top3 라벨)이 동시에 떠 있고, 둘 다
// topAreaLabels라는 같은 순수 함수를 먹는다. 그런데 입력이 서로 다른 두 집계에서 온다:
//   범례  = graph3-client layout.areaCounts  ← loadGraph2 노드(active 논문 전량, 미매핑=기타 폴백)
//   도넛  = /api/graph/stats areaCounts      ← computeMapStats
// 순수 함수만 테스트하면(이 파일의 위 두 describe가 그랬다) 두 입력이 갈라져도 초록이다.
// 실제로 갈라져서 같은 화면이 서로 다른 Top3와 서로 다른 "그 외 N"을 말했다
// (도넛이 무태스크·미매핑 논문을 통째로 버렸다 — 103편 중 20편).
// 지도가 그 20편을 회색 기타로 "칠하고 있으므로" 진실은 범례 쪽이다.
// 따라서 이 계약은 순수 함수가 아니라 **같은 DB에서 두 집계가 같은 맵을 내는가**를 못박는다.
// 순수 함수 테스트로 "단순화"하지 말 것 — 그러면 이 결함이 그대로 되돌아온다.
describe("graph/area-legend — 범례 집계 ≡ 통계 도넛 집계 (같은 화면 모순 금지)", () => {
  /** Map을 키순 평민 객체로 — 삽입 순서에 흔들리지 않는 비교용. */
  const toObj = (m: Map<string, number>): Record<string, number> =>
    Object.fromEntries([...m.entries()].sort(([a], [b]) => a.localeCompare(b)));

  /**
   * 의도적 혼합 시드(앵커 묶음 — 소속은 링크 + 벡터에서 읽을 때 계산):
   *   활성 5편 = LM 앵커 2 · Vision 앵커 1 · 벡터는 있으나 두 앵커와 다른 축 1 · 벡터 없음 1(R3)
   *   비활성 2편 = shelved 1(LM 축) · pending_entry 1(Vision 축) — 양쪽 모두에서 빠져야 한다
   * μ = (3,2,1)/6. LM 중심 = (1,0,0) − μ · Vision 중심 = (0,1,0) − μ. 다른 축(0,0,1) 논문은 두 중심과 음수 → 잔여.
   */
  async function seedMixed() {
    const db = await createTestDb();
    const mk = async (title: string, mapStatus: "active" | "shelved" | "pending_entry") =>
      (await db.insert(papers).values({ title, publicationDate: "2021-01", mapStatus }).returning())[0];

    const pLm1 = await mk("LM 1", "active");
    const pLm2 = await mk("LM 2", "active");
    const pVision = await mk("Vision 1", "active");
    const pOffAxis = await mk("Off-axis", "active");
    await mk("No vector at all", "active"); // 임베딩 없음 → 잔여(R3)
    const pShelved = await mk("Shelved", "shelved");
    const pPending = await mk("Pending entry", "pending_entry");

    for (const p of [pLm1, pLm2, pShelved]) await seedPaperVector(db, p.id, axis(0, 3));
    for (const p of [pVision, pPending]) await seedPaperVector(db, p.id, axis(1, 3));
    await seedPaperVector(db, pOffAxis.id, axis(2, 3));
    const lm = await seedTaskAnchor(db, { slug: "language-modeling", name: "Language Modeling", paperIds: [pLm1.id, pLm2.id, pShelved.id] });
    const vision = await seedTaskAnchor(db, { slug: "object-detection", name: "Object Detection", paperIds: [pVision.id, pPending.id] });

    // activeCount는 세지 않고 DB에 되묻는다 — 시드에 논문을 더해도 기대값이 어긋나지 않게(독립 경로라
    //   두 집계와 같은 코드를 타지 않는다 = 동어반복이 아니다).
    const [{ n }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(papers)
      .where(eq(papers.mapStatus, "active"));
    return { db, activeCount: Number(n), lm: lm.anchorId, vision: vision.anchorId };
  }

  /**
   * 범례의 진짜 입력 — graph3-client의 layout useMemo가 부르는 바로 그 함수(사본 아님).
   * 손으로 베낀 루프였다면 클라 규칙이 바뀌어도 이 테스트는 초록인 채 화면만 갈라진다.
   */
  async function legendAreaCounts(db: Awaited<ReturnType<typeof createTestDb>>) {
    const g = await loadGraph2(db);
    return areaCountsFromNodes(g.nodes);
  }

  // ★ G-1 회귀 가드는 이 테스트다 — 두 집계가 같은 맵인가. 아래 합계·기타 테스트는 보조.
  it("같은 DB에서 범례 집계와 도넛 집계가 완전히 같은 맵이다", async () => {
    const { db } = await seedMixed();
    const legend = await legendAreaCounts(db);
    const stats = await computeMapStats(db);
    expect(toObj(stats.areaCounts)).toEqual(toObj(legend));
  });

  // 이 테스트는 G-1 회귀 가드가 아니다(그건 위의 동일성 테스트). 여기가 잡는 건 "둘이 사이좋게 같이
  // 틀린" 경우 — 동일성만으로는 양쪽에 똑같은 유령 키가 있어도 통과하므로 모집단 크기를 따로 못박는다.
  // 실제로 결함 당시 이 합계는 통과했다(2편이 빠지고 2편이 새어들어 우연히 5). 지우지 말 것.
  it("두 집계의 합계가 모두 활성 논문 전량과 같다(버려지는 논문 0편 — 동일성 가드의 보완재)", async () => {
    const { db, activeCount } = await seedMixed();
    const legend = await legendAreaCounts(db);
    const stats = await computeMapStats(db);
    const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
    expect(activeCount).toBe(5); // 시드 의도 확인 — 이 줄이 깨지면 시드가 변한 것
    expect(sum(legend)).toBe(activeCount);
    expect(sum(stats.areaCounts)).toBe(activeCount);
  });

  it("잔여(회색)에 다른 축·벡터 없는 활성 논문이 담긴다 — 지도가 실제로 칠하는 색", async () => {
    const { db, lm, vision } = await seedMixed();
    const stats = await computeMapStats(db);
    // 낱개 get()이 아니라 맵 전체를 못박는다 — 예상 밖의 버킷이 하나 더 생기면 실패해야 한다.
    expect(toObj(stats.areaCounts)).toEqual(toObj(new Map([[RESIDUAL_ANCHOR.key, 2], [lm, 2], [vision, 1]])));
  });

  it("shelved·pending_entry 논문은 양쪽 모두에서 빠진다(지도에 없는 것은 세지 않는다)", async () => {
    const { db, lm, vision } = await seedMixed();
    const legend = await legendAreaCounts(db);
    const stats = await computeMapStats(db);
    // shelved는 LM 축, pending_entry는 Vision 축에 붙어 있다 — 새어들면 3·2가 된다.
    expect(legend.get(lm)).toBe(2);
    expect(stats.areaCounts.get(lm)).toBe(2);
    expect(legend.get(vision)).toBe(1);
    expect(stats.areaCounts.get(vision)).toBe(1);
  });

  it("이름이 같은 개념 앵커와 태스크 앵커는 다른 키다 — 섹터·도넛이 한 조각으로 합치지 않는다(R17)", async () => {
    const db = await createTestDb();
    const mk = async (title: string) =>
      (await db.insert(papers).values({ title, publicationDate: "2021-01", mapStatus: "active" }).returning())[0];
    const pA = await mk("A");
    const pB = await mk("B");
    await seedPaperVector(db, pA.id, axis(0, 2));
    await seedPaperVector(db, pB.id, axis(1, 2));
    const concept = await seedMethodAnchor(db, { slug: "reasoning", name: "Reasoning", paperIds: [pA.id] });
    const task = await seedTaskAnchor(db, { slug: "reasoning", name: "Reasoning", paperIds: [pB.id] });
    const g = await loadGraph2(db);
    expect(g.nodes.filter((n) => n.kind === "paper").map((n) => n.anchorName)).toEqual(["Reasoning", "Reasoning"]);
    const legend = areaCountsFromNodes(g.nodes);
    expect(toObj(legend)).toEqual(toObj(new Map([[concept.anchorId, 1], [task.anchorId, 1]])));
    expect(toObj((await computeMapStats(db)).areaCounts)).toEqual(toObj(legend));
  });
});
