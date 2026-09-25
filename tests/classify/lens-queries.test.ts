/**
 * TDD tests: classify/lens-queries.ts (E-3 §4)
 * 분야 렌즈 — taskTree · taskDetail (개념 렌즈는 아래 conceptList·conceptDetail).
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import {
  taskTree,
  taskDetail,
  conceptList,
  conceptDetail,
  benchmarkList,
  benchmarkDetail,
} from "@/classify/lens-queries";
import {
  papers,
  tasks,
  paperTasks,
  paperRepos,
  paperArtifacts,
  paperReferences,
  methods,
  paperMethods,
  entitySections,
  benchmarks,
  paperBenchmarks,
} from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { RESIDUAL_ANCHOR, hueForPosition } from "@/anchors/palette";
import { listAnchors } from "@/anchors/store";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";

// 공통 시드: rl 태스크(논문 2편) + lm 태스크(논문 1편) — 둘 다 앵커(rl position 0 · lm position 1). 벡터는 축 단위.
async function seedTree(db: TestDb) {
  const [rlTask] = await db.insert(tasks).values({
    cwcId: "t-rl", name: "reinforcement learning", slug: "reinforcement-learning",
    level: 0, description: "RL description [related](/tasks/policy-gradient).",
  }).returning();
  const [lmTask] = await db.insert(tasks).values({
    cwcId: "t-lm", name: "language modeling", slug: "language-modeling",
    level: 0, description: "LM description.",
  }).returning();

  // rl 논문 2편(피인용 100·50) — 대표작=100편
  const [rlHi] = await db.insert(papers).values({ title: "RL High", citationCount: 100, publicationDate: "2022-05-01" }).returning();
  const [rlLo] = await db.insert(papers).values({ title: "RL Low", citationCount: 50, publicationDate: "2023-01-01" }).returning();
  await db.insert(paperTasks).values({ paperId: rlHi.id, taskId: rlTask.id, isPrimary: true });
  await db.insert(paperTasks).values({ paperId: rlLo.id, taskId: rlTask.id, isPrimary: true });

  // lm 논문 1편
  const [lm1] = await db.insert(papers).values({ title: "LM One", citationCount: 10, publicationDate: "2021-01-01" }).returning();
  await db.insert(paperTasks).values({ paperId: lm1.id, taskId: lmTask.id, isPrimary: true });

  // 앵커 묶음: 소속은 벡터+링크에서 읽기 시 계산(링크는 위 paperTasks가 이미 있다 — 헬퍼엔 빈 paperIds).
  for (const p of [rlHi, rlLo]) await seedPaperVector(db, p.id, axis(0, 2));
  await seedPaperVector(db, lm1.id, axis(1, 2));
  const rlA = await seedTaskAnchor(db, { slug: "reinforcement-learning", paperIds: [] });
  const lmA = await seedTaskAnchor(db, { slug: "language-modeling", paperIds: [] });
  return { rlTask, lmTask, rlHi, rlLo, lm1, rlA, lmA };
}

describe("taskTree — 앵커(position順) 절 → 그 앵커 소속 논문의 태스크 · 잔여 절은 꼬리", () => {
  it("절 순서 = 앵커 position · 절 키 = anchorId", async () => {
    const db = await createTestDb();
    const s = await seedTree(db);
    expect((await taskTree(db)).map((a) => a.key)).toEqual([s.rlA.anchorId, s.lmA.anchorId]);
  });

  it("태스크 편수·대표작(피인용 최대)·절 편수(distinct)·절 색", async () => {
    const db = await createTestDb();
    const s = await seedTree(db);
    const rl = (await taskTree(db)).find((a) => a.anchorId === s.rlA.anchorId)!;
    expect([rl.name, rl.hue, rl.count]).toEqual(["reinforcement learning", hueForPosition(0), 2]);
    expect(rl.tasks).toHaveLength(1);
    expect(rl.tasks[0].count).toBe(2);
    expect(rl.tasks[0].topTitle).toBe("RL High"); // 피인용 100 > 50
    expect(rl.tasks[0].lastYear).toBe(2023); // 최근 연도(/tasks ?sort=recent) — 2022·2023 중 최대
  });

  it("앵커에 못 든 논문(벡터 없음)의 태스크는 잔여 절(맨 끝)", async () => {
    const db = await createTestDb();
    await seedTree(db);
    const [seg] = await db.insert(tasks).values({ cwcId: "t-seg", name: "image segmentation", slug: "image-segmentation" }).returning();
    const [px] = await db.insert(papers).values({ title: "Seg" }).returning();
    await db.insert(paperTasks).values({ paperId: px.id, taskId: seg.id, isPrimary: true });
    const tree = await taskTree(db);
    const last = tree[tree.length - 1];
    expect({ key: last.key, anchorId: last.anchorId, name: last.name, hue: last.hue })
      .toEqual({ key: RESIDUAL_ANCHOR.key, anchorId: null, name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue });
    expect(last.tasks.map((t) => t.slug)).toEqual(["image-segmentation"]);
  });

  it("논문 없는 태스크는 어느 절에도 없다 · 앵커 0이면 잔여 한 절", async () => {
    const db = await createTestDb();
    await db.insert(tasks).values({ cwcId: "t-empty", name: "empty", slug: "empty-task" });
    const [t] = await db.insert(tasks).values({ cwcId: "t-x", name: "x", slug: "x-task" }).returning();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    await db.insert(paperTasks).values({ paperId: p.id, taskId: t.id, isPrimary: true });
    const tree = await taskTree(db);
    expect(tree.map((a) => a.key)).toEqual([RESIDUAL_ANCHOR.key]);
    expect(tree.flatMap((a) => a.tasks).map((x) => x.slug)).toEqual(["x-task"]);
  });
});

describe("taskDetail — 메타·논문·자원·후보", () => {
  it("존재하지 않는 slug는 null", async () => {
    const db = await createTestDb();
    expect(await taskDetail(db, "no-such-task")).toBeNull();
  });

  it("설명·앵커 표지·논문 목록(연도 내림)을 반환한다", async () => {
    const db = await createTestDb();
    const s = await seedTree(db);
    const d = await taskDetail(db, "reinforcement-learning");
    expect(d).not.toBeNull();
    expect(d!.description.text).toContain("RL description");
    expect(d!.area).toEqual({ anchorId: s.rlA.anchorId, name: "reinforcement learning", hue: hueForPosition(0), sectionCount: 2 });
    // 연도 내림: RL Low(2023) 먼저, RL High(2022) 뒤
    expect(d!.papers.map((p) => p.title)).toEqual(["RL Low", "RL High"]);
  });

  it("앵커 행을 넘기면 그것을 쓴다(페이지가 listAnchors를 한 번 읽어 토글과 나눠 쓴다 — 이음 e) · 안 넘기면 스스로 읽는다", async () => {
    const db = await createTestDb();
    const s = await seedTree(db);
    expect((await taskDetail(db, "reinforcement-learning", []))!.area).toBeNull(); // DB엔 앵커가 있어도 넘긴 행만 본다
    const rows = await listAnchors(db);
    expect((await taskDetail(db, "reinforcement-learning", rows))!.area).toEqual({ anchorId: s.rlA.anchorId, name: "reinforcement learning", hue: hueForPosition(0), sectionCount: 2 });
  });

  it("area.sectionCount = /tasks 트리에서 그 앵커 절의 편수(taskTree와 같은 셈) — 0이면 페이지가 '앵커 절 →' 링크를 걸지 않는다(빈 절로 보내지 않게)", async () => {
    const db = await createTestDb();
    await seedTree(db);
    const [px] = await db.insert(papers).values({ title: "Seg (벡터 없음)" }).returning();
    const seg = await seedTaskAnchor(db, { slug: "image-segmentation", paperIds: [px.id] }); // 링크 논문에 벡터가 없다 → 절 0편
    const d = await taskDetail(db, "image-segmentation");
    expect(d!.area).toMatchObject({ anchorId: seg.anchorId, sectionCount: 0 });
    expect((await taskTree(db)).some((a) => a.key === seg.anchorId)).toBe(false); // 트리에도 그 절이 없다
    expect((await taskDetail(db, "language-modeling"))!.area!.sectionCount).toBe(1);
  });

  it("앵커가 아닌 태스크는 area null — 소속은 논문 단위라 태스크엔 '대표 앵커'가 없다", async () => {
    const db = await createTestDb();
    await seedTree(db);
    const [seg] = await db.insert(tasks).values({ cwcId: "t-seg", name: "image segmentation", slug: "image-segmentation" }).returning();
    const [px] = await db.insert(papers).values({ title: "Seg" }).returning();
    await db.insert(paperTasks).values({ paperId: px.id, taskId: seg.id, isPrimary: true });
    expect((await taskDetail(db, "image-segmentation"))!.area).toBeNull();
  });

  it("대표 저장소(공식 최고 스타)와 아티팩트 수를 집계한다", async () => {
    const db = await createTestDb();
    const s = await seedTree(db);
    // rlHi에 공식 저장소 2개(스타 500·100) + rlLo에 비공식 1개(스타 9999)
    await db.insert(paperRepos).values({ paperId: s.rlHi.id, url: "https://g/hi500", owner: "a", name: "hi", stars: 500, isOfficial: true });
    await db.insert(paperRepos).values({ paperId: s.rlHi.id, url: "https://g/hi100", owner: "a", name: "hi2", stars: 100, isOfficial: true });
    await db.insert(paperRepos).values({ paperId: s.rlLo.id, url: "https://g/lo", owner: "b", name: "lo", stars: 9999, isOfficial: false });
    await db.insert(paperArtifacts).values({ paperId: s.rlHi.id, kind: "model", hfId: "org/m1" });
    await db.insert(paperArtifacts).values({ paperId: s.rlLo.id, kind: "dataset", hfId: "org/d1" });

    const d = await taskDetail(db, "reinforcement-learning");
    expect(d!.topRepo?.stars).toBe(500); // 비공식 9999는 제외, 공식 최고 500
    expect(d!.artifactCount).toBe(2);
  });

  it("수집 후보 = 공통 인용 코퍼스 밖 상위(citers 내림)", async () => {
    const db = await createTestDb();
    const s = await seedTree(db);
    // 두 rl 논문이 공통 인용하는 코퍼스 밖 논문 X(citers 2), 한 편만 인용하는 Y(citers 1)
    await db.insert(paperReferences).values({ paperId: s.rlHi.id, citedS2Id: "X", citedTitle: "Common Ref", citedYear: 2019 });
    await db.insert(paperReferences).values({ paperId: s.rlLo.id, citedS2Id: "X", citedTitle: "Common Ref", citedYear: 2019 });
    await db.insert(paperReferences).values({ paperId: s.rlHi.id, citedS2Id: "Y", citedTitle: "Solo Ref", citedYear: 2020 });

    const d = await taskDetail(db, "reinforcement-learning");
    expect(d!.candidates.length).toBeGreaterThanOrEqual(1);
    expect(d!.candidates[0].citedS2Id).toBe("X");
    expect(d!.candidates[0].citers).toBe(2);
  });
});

// ── 개념 렌즈(Task 9) ──────────────────────────────────────────────────────

// 공통 시드: 2편+ 메서드(attention, 논문 2편) + 1편 메서드(dropout, 논문 1편 → 제외).
async function seedConcepts(db: TestDb) {
  const [attn] = await db.insert(methods).values({
    name: "Attention", slug: "attention", introducedYear: 2017,
    description: "Scaled dot-product $\\frac{QK^T}{\\sqrt{d}}$.",
    sourcePaperArxivId: "1706.03762", imageUrl: "https://img/attn.png", origin: "cwc", status: "active",
  }).returning();
  const [dropout] = await db.insert(methods).values({
    name: "Dropout", slug: "dropout", introducedYear: 2014, origin: "cwc", status: "active",
  }).returning();

  const [p1] = await db.insert(papers).values({ title: "Transformer", publicationDate: "2017-06-01" }).returning();
  const [p2] = await db.insert(papers).values({ title: "BERT", publicationDate: "2018-10-01" }).returning();
  const [p3] = await db.insert(papers).values({ title: "AlexNet", publicationDate: "2012-01-01" }).returning();

  await db.insert(paperMethods).values({ paperId: p1.id, methodId: attn.id, source: "cwc" });
  await db.insert(paperMethods).values({ paperId: p2.id, methodId: attn.id, source: "cwc" });
  await db.insert(paperMethods).values({ paperId: p3.id, methodId: dropout.id, source: "cwc" });

  return { attn, dropout, p1, p2, p3 };
}

describe("conceptList — 링크 1편+ 활성 개념, 편수 내림", () => {
  it("1편 개념도 포함한다(§2.3 — /concepts 1편 접힘 줄·⌘K 팔레트의 모집단)", async () => {
    const db = await createTestDb();
    await seedConcepts(db);
    const list = await conceptList(db);
    const slugs = list.map((c) => c.slug);
    expect(slugs).toContain("attention");
    expect(slugs).toContain("dropout"); // 구 계약은 2편 미만 제외였다 — 자동 승인 뒤로는 1편이 정상 상태다
    expect(list.find((c) => c.slug === "attention")!.count).toBe(2);
    expect(list.find((c) => c.slug === "dropout")!.count).toBe(1);
    expect(list[0].slug).toBe("attention"); // 편수 내림
    const attn = list.find((c) => c.slug === "attention")!;
    expect(attn.introducedYear).toBe(2017);
    expect(attn.imageUrl).toBe("https://img/attn.png");
  });

  it("merged·discarded 개념은 링크가 남아 있어도 제외(dead pointer 차단)", async () => {
    const db = await createTestDb();
    const s = await seedConcepts(db);
    await db.update(methods).set({ status: "merged" }).where(eq(methods.id, s.attn.id));
    await db.update(methods).set({ status: "discarded" }).where(eq(methods.id, s.dropout.id));
    expect(await conceptList(db)).toEqual([]);
  });
});

describe("conceptDetail — 정의·도입 논문·사용 타임라인", () => {
  it("존재하지 않는 slug는 null", async () => {
    const db = await createTestDb();
    expect(await conceptDetail(db, "no-such")).toBeNull();
  });

  it("정의·도입 arxivId·사용 논문 타임라인(연도순)을 반환한다", async () => {
    const db = await createTestDb();
    await seedConcepts(db);
    const d = await conceptDetail(db, "attention");
    expect(d).not.toBeNull();
    expect(d!.description.text).toContain("QK^T");
    expect(d!.sourcePaperArxivId).toBe("1706.03762");
    // 타임라인 연도 오름: Transformer(2017) 먼저, BERT(2018) 뒤
    expect(d!.usage.map((u) => u.title)).toEqual(["Transformer", "BERT"]);
  });

  it("도입 arxivId가 코퍼스에 있으면 sourcePaperId(허브 링크용)를 채운다", async () => {
    const db = await createTestDb();
    const s = await seedConcepts(db);
    // Transformer에 매칭 arxivId 부여 → conceptDetail이 허브 링크 대상으로 인식
    await db.update(papers).set({ arxivId: "1706.03762" }).where(eq(papers.id, s.p1.id));
    const d = await conceptDetail(db, "attention");
    expect(d!.sourcePaperId).toBe(s.p1.id);
  });

  it("별칭·status·링크 출처를 함께 내려준다(헤더 별칭·[자동 링크 빼기]의 재료)", async () => {
    const db = await createTestDb();
    const s = await seedConcepts(db);
    await db.update(methods).set({ aliases: ["self-attention"] }).where(eq(methods.id, s.attn.id));
    await db.update(paperMethods).set({ source: "note_auto" })
      .where(and(eq(paperMethods.methodId, s.attn.id), eq(paperMethods.paperId, s.p2.id)));
    const d = await conceptDetail(db, "attention");
    expect(d!.aliases).toEqual(["self-attention"]);
    expect(d!.status).toBe("active");
    expect(d!.mergedIntoSlug).toBeNull();
    expect(d!.usage.map((u) => u.source)).toEqual(["cwc", "note_auto"]); // 연도 오름 = p1, p2
  });

  it("merged 개념은 mergedIntoSlug로 흡수한 쪽 slug를 내려준다(페이지가 redirect한다)", async () => {
    const db = await createTestDb();
    const s = await seedConcepts(db);
    await db.update(methods).set({ status: "merged", mergedIntoId: s.dropout.id })
      .where(eq(methods.id, s.attn.id));
    const d = await conceptDetail(db, "attention");
    expect(d!.status).toBe("merged");
    expect(d!.mergedIntoSlug).toBe("dropout");
  });

  it("merged인데 mergedIntoId가 비면 mergedIntoSlug는 null(페이지는 notFound)", async () => {
    const db = await createTestDb();
    const s = await seedConcepts(db);
    await db.update(methods).set({ status: "merged" }).where(eq(methods.id, s.attn.id));
    expect((await conceptDetail(db, "attention"))!.mergedIntoSlug).toBeNull();
  });
});

// ── 설명 두 층(CWC 원천 ↔ 우리 층) ─────────────────────────────────────────
// 소비처(페이지)는 저장소를 직접 읽지 않는다 — 렌즈 쿼리가 entityDescription을 거쳐
// { text, source }로 내려주고, 화면은 그 source로 출처를 표기한다.
// 우리 층의 저장소는 컬럼이 아니라 절(entity_sections.definition)이다(Pass D Task 2).
describe("설명 층 — 렌즈 쿼리가 우리 층 우선·출처까지 내려준다", () => {
  it("taskDetail: 우리 층이 있으면 그것과 source=curated", async () => {
    const db = await createTestDb();
    const s = await seedTree(db);
    await db.insert(entitySections).values({
      entityKind: "task", entityId: s.rlTask.id, sectionKey: "definition",
      text: "우리가 정리한 RL 설명", actor: "llm",
    });
    const d = await taskDetail(db, "reinforcement-learning");
    expect(d!.description).toEqual({ text: "우리가 정리한 RL 설명", source: "curated" });
  });

  it("taskDetail: 우리 층이 비면 CWC 원문과 source=cwc", async () => {
    const db = await createTestDb();
    await seedTree(db);
    const d = await taskDetail(db, "reinforcement-learning");
    expect(d!.description.source).toBe("cwc");
    expect(d!.description.text).toContain("RL description");
  });

  it("conceptDetail: 우리 층이 있으면 그것과 source=curated", async () => {
    const db = await createTestDb();
    const s = await seedConcepts(db);
    await db.insert(entitySections).values({
      entityKind: "method", entityId: s.attn.id, sectionKey: "definition",
      text: "우리가 정리한 어텐션 설명", actor: "llm",
    });
    const d = await conceptDetail(db, "attention");
    expect(d!.description).toEqual({ text: "우리가 정리한 어텐션 설명", source: "curated" });
  });

  // 다형 저장소라 method와 task가 같은 uuid를 가질 수 있고 FK가 막지 않는다 — 렌즈 쿼리가
  // kind를 걸지 않으면 남의 절이 새어 들어온다(entity-description.ts loadEntitySections 주석).
  it("conceptDetail: 같은 id의 task 절은 개념 설명에 새어 들어오지 않는다", async () => {
    const db = await createTestDb();
    const s = await seedConcepts(db);
    await db.insert(entitySections).values({
      entityKind: "task", entityId: s.attn.id, sectionKey: "definition",
      text: "분야 절(개념이 읽으면 안 됨)", actor: "llm",
    });
    const d = await conceptDetail(db, "attention");
    expect(d!.description.source).toBe("cwc");
  });

  it("conceptDetail: 두 층 모두 비면 text·source 모두 null(promoted 개념의 현 상태)", async () => {
    const db = await createTestDb();
    await seedConcepts(db); // dropout은 description 없음
    const d = await conceptDetail(db, "dropout");
    expect(d!.description).toEqual({ text: null, source: null });
  });
});

// ── 벤치마크 렌즈(벤치마크 플랜 Task 6) ────────────────────────────────────
// 기존 함수 동결 — benchmarkList·benchmarkDetail은 신규 추가만. 시드는 seedConcepts와 같은 결로:
// 2편 벤치마크(aime-2024) + 0편 벤치마크(gsm8k) + merged 잔존 행(aime24-old).

async function seedBenchmarks(db: TestDb) {
  const [aime] = await db.insert(benchmarks).values({
    name: "AIME 2024", slug: "aime-2024", origin: "cwc", aliases: ["aime24"],
    hfId: "org/aime-2024",
    links: [
      { kind: "official", url: "https://aime.example", reason: "공식 페이지" },
      { kind: "hf", url: "https://huggingface.co/datasets/x/aime", reason: "HF 데이터셋" },
    ],
  }).returning();
  const [gsm] = await db.insert(benchmarks).values({
    name: "GSM8K", slug: "gsm8k", origin: "cwc",
  }).returning();
  const [merged] = await db.insert(benchmarks).values({
    name: "AIME24", slug: "aime24-old", origin: "cwc", status: "merged",
  }).returning();

  const [p1] = await db.insert(papers).values({ title: "Math LLM", citationCount: 10, publicationDate: "2024-05-01" }).returning();
  const [p2] = await db.insert(papers).values({ title: "Reasoner", citationCount: 99, publicationDate: "2023-03-01" }).returning();
  await db.insert(paperBenchmarks).values({ paperId: p1.id, benchmarkId: aime.id, source: "cwc" });
  await db.insert(paperBenchmarks).values({ paperId: p2.id, benchmarkId: aime.id, source: "note" });

  return { aime, gsm, merged, p1, p2 };
}

describe("benchmarkList — active 전량(0편 포함), 편수 내림·이름 오름", () => {
  it("편수·대표작(피인용 최대)이 정확하고, 0편 벤치마크도 목록에 남는다", async () => {
    const db = await createTestDb();
    await seedBenchmarks(db);
    const list = await benchmarkList(db);
    const aime = list.find((b) => b.slug === "aime-2024")!;
    expect(aime.count).toBe(2);
    expect(aime.topTitle).toBe("Reasoner"); // 피인용 99 > 10
    // 개념(2편+ 임계)과 다른 판단: benchmarks 테이블 자체가 실체화된 카탈로그라 전량 노출 —
    // 시드 직후 0편(링크가 아직 안 붙은) 벤치마크를 숨기면 카탈로그가 화면에서 사라진다.
    const gsm = list.find((b) => b.slug === "gsm8k")!;
    expect(gsm.count).toBe(0);
    expect(gsm.topTitle).toBeNull();
    // 편수 내림 정렬 — aime(2)가 gsm(0)보다 앞.
    expect(list.map((b) => b.slug).indexOf("aime-2024")).toBeLessThan(list.map((b) => b.slug).indexOf("gsm8k"));
  });

  it("merged 잔존 행은 목록에 없다", async () => {
    const db = await createTestDb();
    await seedBenchmarks(db);
    const list = await benchmarkList(db);
    expect(list.map((b) => b.slug)).not.toContain("aime24-old");
  });

  // Task 6 리뷰 minor 4: 동편수 타이브레이크(이름 오름) 갈래 실행 검증. ARC를 GSM8K보다 **뒤에
  // 삽입**하는 것이 핵심이다 — sort는 안정 정렬이라 타이브레이크가 죽으면 동편수는 삽입순(gsm8k 먼저)
  // 으로 남아, 이름이 뒤인 벤치마크를 뒤에 넣는 픽스처로는 죽은 갈래가 초록으로 샌다.
  it("동편수는 이름 오름 — 뒤에 삽입된 ARC(0편)가 GSM8K(0편)보다 앞", async () => {
    const db = await createTestDb();
    await seedBenchmarks(db);
    await db.insert(benchmarks).values({ name: "ARC", slug: "arc", origin: "cwc" });
    const list = await benchmarkList(db);
    const slugs = list.map((b) => b.slug);
    expect(slugs.indexOf("gsm8k")).toBeGreaterThan(slugs.indexOf("aime-2024")); // 편수 내림 유지
    expect(slugs.indexOf("arc")).toBeLessThan(slugs.indexOf("gsm8k")); // 동편수(0) → 이름 오름
  });
});

describe("benchmarkDetail — 정체성·links·절·사용 타임라인", () => {
  it("존재하지 않는 slug는 null", async () => {
    const db = await createTestDb();
    expect(await benchmarkDetail(db, "no-such")).toBeNull();
  });

  it("이름·aliases·hfId·links·사용 타임라인(연도 오름)을 반환한다", async () => {
    const db = await createTestDb();
    await seedBenchmarks(db);
    const d = await benchmarkDetail(db, "aime-2024");
    expect(d).not.toBeNull();
    expect(d!.name).toBe("AIME 2024");
    expect(d!.aliases).toEqual(["aime24"]);
    expect(d!.hfId).toBe("org/aime-2024");
    expect(d!.links).toHaveLength(2);
    expect(d!.links![0]).toEqual({ kind: "official", url: "https://aime.example", reason: "공식 페이지" });
    // 타임라인 연도 오름: Reasoner(2023) 먼저, Math LLM(2024) 뒤 — conceptDetail.usage와 동형.
    expect(d!.usage.map((u) => u.title)).toEqual(["Reasoner", "Math LLM"]);
  });

  it("merged 잔존 행도 상세는 푼다 — 이력·피드의 옛 링크가 404로 끊기지 않게(목록 제외와 독립)", async () => {
    const db = await createTestDb();
    await seedBenchmarks(db);
    const d = await benchmarkDetail(db, "aime24-old");
    expect(d).not.toBeNull();
    expect(d!.name).toBe("AIME24");
  });

  it("links 미탐색(null)은 null 그대로 내려온다 — 렌더의 '블록 생략' 재료", async () => {
    const db = await createTestDb();
    await seedBenchmarks(db);
    const d = await benchmarkDetail(db, "gsm8k");
    expect(d!.links).toBeNull();
  });

  it("정의 절이 있으면 description=curated, 없으면 null·null — 벤치마크엔 CWC 층이 없다", async () => {
    const db = await createTestDb();
    const s = await seedBenchmarks(db);
    // 절 없음 → 두 값 모두 null(CWC 폴백 자체가 존재하지 않는다 — loadCwcDescription benchmark 즉답 null).
    const before = await benchmarkDetail(db, "aime-2024");
    expect(before!.description).toEqual({ text: null, source: null });
    await db.insert(entitySections).values({
      entityKind: "benchmark", entityId: s.aime.id, sectionKey: "definition",
      text: "우리가 정리한 AIME 설명", actor: "llm",
    });
    const after = await benchmarkDetail(db, "aime-2024");
    expect(after!.description).toEqual({ text: "우리가 정리한 AIME 설명", source: "curated" });
  });

  // 다형 저장소 누수 가드 — conceptDetail의 같은 이름 테스트와 동형(kind를 안 걸면 남의 절이 샌다).
  it("같은 id의 method 절은 벤치마크 설명에 새어 들어오지 않는다", async () => {
    const db = await createTestDb();
    const s = await seedBenchmarks(db);
    await db.insert(entitySections).values({
      entityKind: "method", entityId: s.aime.id, sectionKey: "definition",
      text: "개념 절(벤치마크가 읽으면 안 됨)", actor: "llm",
    });
    const d = await benchmarkDetail(db, "aime-2024");
    expect(d!.description).toEqual({ text: null, source: null });
  });
});
