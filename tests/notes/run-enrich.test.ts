/**
 * Pass D 한 종 — 상한 계산(순수)과 **배선**(상한→발췌→프롬프트→인입)을 함께 잡는다.
 *
 * 순수 테스트만으로는 부족하다: 상한을 계산해 놓고 원본 `target`을 그대로 넘겨도 계산 쪽 단언은
 * 전부 통과한다. 그래서 `claude -p`만 주입받고(`callLlm`) 배선을 실DB 경로로 확인한다.
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import {
  papers, paperNotes, methods, paperMethods, benchmarks, paperBenchmarks,
  entityRevisions, entitySections,
} from "@/db/schema";
import { eq } from "drizzle-orm";
import { ENRICH_SECTION_KEYS } from "@/classify/entity-kind-tables";
import { NOTE_PROMPT_VERSION, SUGGEST_PROMPT_VERSION, ENRICH_PROMPT_VERSION } from "@/notes/prompts";
import { sourceHashOf } from "@/notes/ingest-note";
import { selectEnrichTargetsWithStats, type EnrichTarget } from "@/classify/enrich-targets";
import {
  runEnrich, enrichStartLine, enrichDoneLine, capEnrichTarget, ENRICH_MAX_PAPERS, enrichAllowedTools,
  benchmarkNeedsLinkSearch, BENCH_HF_RECHECK_DAYS, emptyEnrichTally, addEnrichResult, addEnrichFailure,
} from "@/notes/run-enrich";

/** 코드포인트 정렬 = 번호 순서(게이트가 그 순서로 실어 보낸다 — baselinePaperIds는 이력에 그대로 저장된다). */
const pid = (n: number) => `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;
const titleOf = (n: number) => `논문제목${n}`;

/**
 * 개념 1종 + 논문 n편(각자 노트에 개념명을 언급하는 절이 있다 → 발췌가 `section`으로 잡힌다).
 * 논문 제목을 서로 다르게 두는 것이 이 시드의 핵심이다 — **프롬프트에 어느 논문이 실렸는지**를
 * 제목으로 판정한다(발췌 수집에 무엇이 넘어갔는지를 밖에서 볼 수 있는 유일한 창).
 */
async function seedConcept(db: TestDb, slug: string, paperCount: number) {
  const [m] = await db.insert(methods).values({ name: slug, slug }).returning();
  const paperIds: string[] = [];
  for (let i = 1; i <= paperCount; i++) {
    const id = pid(i);
    await db.insert(papers).values({ id, title: titleOf(i), status: "ready", mapStatus: "active", fullText: "x" });
    await db.insert(paperNotes).values({
      paperId: id, signals: {}, contextSnapshot: {}, model: "m",
      promptVersion: NOTE_PROMPT_VERSION, suggestVersion: SUGGEST_PROMPT_VERSION, sourceHash: sourceHashOf("x"),
      sections: { background: { md: `이 논문은 ${slug}를 배경으로 쓴다.`, anchors: [], status: "ok" } },
    });
    await db.insert(paperMethods).values({ paperId: id, methodId: m.id });
    paperIds.push(id);
  }
  return { id: m.id, slug, paperIds };
}

/** 요청된 절 전부에 새 본문을 제안하는 정상 응답(절 수는 ENRICH_SECTION_KEYS가 정한다). */
const PROPOSE = JSON.stringify(
  Object.fromEntries(ENRICH_SECTION_KEYS.map((k) => [k, { text: `${k} 본문`, reason: "새 논문 반영" }])),
);

/** callLlm 스텁 — 받은 프롬프트를 기록해 "무엇이 실렸나"를 밖에서 본다. */
function recorder(reply: string = PROPOSE) {
  const prompts: string[] = [];
  return { prompts, call: (p: string) => { prompts.push(p); return reply; } };
}

/** 네 절을 다 채운다(글이 있는 개념 — no_change가 정상 답인 경우). */
async function fillSections(db: TestDb, methodId: string) {
  for (const k of ENRICH_SECTION_KEYS)
    await db.insert(entitySections).values({ entityKind: "method", entityId: methodId, sectionKey: k, text: `${k} 옛 본문`, actor: "llm", passDVersion: ENRICH_PROMPT_VERSION });
}

async function onlyTarget(db: TestDb): Promise<EnrichTarget> {
  const [t] = (await selectEnrichTargetsWithStats(db, 10)).targets;
  expect(t).toBeDefined();
  return t;
}

/** 순수 테스트용 EnrichTarget — DB를 태우지 않고 상한 계산만 본다. */
function mkTarget(all: string[], newOnes: string[]): EnrichTarget {
  return {
    kind: "method", id: "m-1", slug: "m-1", name: "M1",
    cwcDescription: null, aliases: [], sections: {},
    newPaperIds: newOnes, baselinePaperIds: all,
  };
}

describe("capEnrichTarget", () => {
  it("상한 이하면 아무것도 자르지 않는다(오늘의 동작을 바꾸지 않는다)", () => {
    const all = [pid(1), pid(2), pid(3)];
    const t = mkTarget(all, [pid(3)]);
    const capped = capEnrichTarget(t, 10);
    expect(capped.shownPaperIds).toEqual(all);
    expect(capped.target.baselinePaperIds).toEqual(all); // 기준선 = 전량(기존 계약 그대로)
    expect(capped.target.newPaperIds).toEqual([pid(3)]);
    expect(capped.deferredNew).toBe(0);
    expect(capped.deferredSeen).toBe(0);
  });

  it("상한 초과면 상한만큼만 보여주고 나머지는 이월 수로 센다", () => {
    const all = [1, 2, 3, 4, 5].map(pid);
    const capped = capEnrichTarget(mkTarget(all, all), 3);
    expect(capped.shownPaperIds).toHaveLength(3);
    expect(capped.deferredNew).toBe(2); // 전부 새 논문이었으니 남은 둘은 다음 회차에 다시 온다
    expect(capped.deferredSeen).toBe(0);
  });

  /**
   * 이월을 **두 칸으로 가른** 이유. 상한에 걸린 논문의 운명이 두 갈래인데 한 숫자로 세면 로그가
   * 거짓말을 한다. 새 논문은 기준선에 안 들어가 다음 회차에 다시 오지만, **이미 검토된 논문은
   * 안 보여줘도 기준선에 남으므로 다시 오지 않는다**(게이트의 버전 조건이 논문별이 아니라
   * 엔티티별이라 구조상 그렇다 — run-enrich.ts 헤더).
   */
  it("버전 재검토(새 논문 0)에서 잘린 논문은 '다음 회차'가 없다 — 이월 두 칸이 갈린다", () => {
    const all = [1, 2, 3, 4, 5].map(pid);
    const capped = capEnrichTarget(mkTarget(all, []), 3); // 프롬프트 개정으로 뽑힌 후보
    expect(capped.deferredNew).toBe(0); // 다시 올 논문이 없다
    expect(capped.deferredSeen).toBe(2); // 이 버전으로는 영영 안 보이는 논문
    expect(capped.target.baselinePaperIds).toEqual(all); // 기준선이 전량으로 굳어 게이트에서 빠진다
  });

  it("새 논문과 기존 논문이 함께 잘리면 두 칸이 각각 센다", () => {
    const all = [1, 2, 3, 4, 5, 6].map(pid);
    // 새 논문 4편 중 2편만 자리에 들어가고, 기존 2편은 한 편도 못 들어간다.
    const capped = capEnrichTarget(mkTarget(all, [pid(3), pid(4), pid(5), pid(6)]), 2);
    expect(capped.shownPaperIds).toEqual([pid(3), pid(4)]);
    expect(capped.deferredNew).toBe(2); // p005·p006 — 다음 회차에 다시 온다
    expect(capped.deferredSeen).toBe(2); // p001·p002 — 기준선에 남아 다시 안 온다
  });

  it("새 논문을 먼저 보여준다 — 이 회차를 촉발한 논문이 상한에 밀려 잘리지 않는다", () => {
    const all = [1, 2, 3, 4, 5].map(pid);
    // 새 논문은 정렬 뒤쪽(p004·p005) — 앞에서부터 자르면 이번 회차에 한 편도 안 보인다.
    const capped = capEnrichTarget(mkTarget(all, [pid(4), pid(5)]), 3);
    expect(capped.shownPaperIds).toContain(pid(4));
    expect(capped.shownPaperIds).toContain(pid(5));
    expect(capped.shownPaperIds).toHaveLength(3); // 남은 한 자리는 기존 논문이 채운다
  });

  // ⚠ 제일 중요한 계약. 이게 깨지면 잘린 논문이 "검토됨"으로 굳어 영영 안 보인다.
  it("자른 회차의 기준선은 보여준 논문까지만 전진한다(전량보다 작다)", () => {
    const all = [1, 2, 3, 4, 5].map(pid);
    const capped = capEnrichTarget(mkTarget(all, all), 3); // 첫 보강 — 전부가 새 논문
    const baseline = capped.target.baselinePaperIds;
    expect(baseline).toEqual(capped.shownPaperIds); // 이미 검토한 것이 없으니 기준선 = 보여준 집합
    expect(baseline.length).toBeLessThan(all.length);
    for (const id of all) {
      if (!capped.shownPaperIds.includes(id)) expect(baseline).not.toContain(id);
    }
  });

  it("이미 검토한 논문은 안 보여줘도 기준선에 남는다(기준선은 누적 — 수렴의 열쇠)", () => {
    const all = [1, 2, 3, 4, 5].map(pid);
    // p001~p003은 지난 회차에 이미 검토됨(= new가 아니다), p004·p005만 새 논문.
    const capped = capEnrichTarget(mkTarget(all, [pid(4), pid(5)]), 3);
    // 이번에 보여준 것은 3편뿐이지만 기준선은 "예전에 본 것 ∪ 이번에 본 것" = 전량이라 수렴한다.
    expect(capped.target.baselinePaperIds).toEqual(all);
    expect(capped.shownPaperIds).toHaveLength(3);
  });

  it("회차를 거듭하면 새 논문이 0이 되어 수렴한다(무한 재검토가 아니다)", () => {
    const all = Array.from({ length: 10 }, (_, i) => pid(i + 1));
    let baseline: string[] = []; // 첫 보강 — 검토 이력 없음
    const seen = new Set<string>();
    let rounds = 0;
    for (;;) {
      const newOnes = all.filter((id) => !baseline.includes(id));
      if (newOnes.length === 0) break; // 게이트가 더는 이 개념을 뽑지 않는다
      expect(++rounds).toBeLessThanOrEqual(4); // ⌈10/3⌉ — 늘어나면 수렴하지 않는 것
      const capped = capEnrichTarget(mkTarget(all, newOnes), 3);
      for (const id of capped.shownPaperIds) seen.add(id);
      expect(capped.target.baselinePaperIds.length).toBeGreaterThan(baseline.length); // 매 회차 전진
      baseline = capped.target.baselinePaperIds;
    }
    expect(rounds).toBe(4);
    expect([...seen].sort()).toEqual(all); // 잘린 논문도 결국 전부 LLM에 보였다
  });

  it("newPaperIds는 보여준 것만 남는다(이력의 sourcePaperId가 안 보여준 논문을 지목하지 않게)", () => {
    const all = [1, 2, 3, 4, 5].map(pid);
    const capped = capEnrichTarget(mkTarget(all, [pid(2), pid(4), pid(5)]), 2);
    expect(capped.shownPaperIds).toEqual([pid(2), pid(4)]); // 새 논문 셋 중 앞의 둘만 자리에 들어간다
    expect(capped.target.newPaperIds).toEqual([pid(2), pid(4)]); // 못 보여준 p005는 빠진다
    // 기준선 = 이미 검토한 p001·p003 ∪ 이번에 보여준 p002·p004. p005는 다음 회차에 새 논문으로 남는다.
    expect(capped.target.baselinePaperIds).toEqual([pid(1), pid(2), pid(3), pid(4)]);
  });

  it("보여줄 목록과 기준선은 코드포인트 정렬을 유지한다(프롬프트 순서 = 이력 순서)", () => {
    const all = [1, 2, 3, 4, 5, 6].map(pid);
    const capped = capEnrichTarget(mkTarget(all, [pid(5), pid(6)]), 4);
    // 선별은 새 논문 먼저지만(p005·p006이 먼저 뽑힌다) 나열은 코드포인트 순서여야 한다.
    expect(capped.shownPaperIds).toEqual([pid(1), pid(2), pid(5), pid(6)]);
  });

  // 실측(2026-08-05, 실DB): 후보 251종 중 최대 링크 58편·최대 프롬프트 30584자.
  // 상한이 그보다 커야 이 커밋이 오늘의 프롬프트를 한 건도 바꾸지 않는다(순수한 꼬리 위험 방어).
  it("기본 상한은 실측 최대(58편)보다 크다 — 오늘은 한 종도 잘리지 않는다", () => {
    expect(ENRICH_MAX_PAPERS).toBeGreaterThan(58);
  });
});

/** 아래는 실DB를 태우는 배선 테스트. */
describe("runEnrich — 상한→발췌→프롬프트→인입 배선", () => {
  it("상한에 안 걸리면 링크 전량이 프롬프트에 실리고 기준선도 전량이다(기존 계약)", async () => {
    const db = await createTestDb();
    const c = await seedConcept(db, "softmax", 3);
    const llm = recorder();

    const r = await runEnrich(db, await onlyTarget(db), { callLlm: llm.call, maxPapers: 10 });

    expect(llm.prompts).toHaveLength(1); // 개념 1종 = claude -p 1회
    for (const n of [1, 2, 3]) expect(llm.prompts[0]).toContain(titleOf(n));
    const revs = await db.select().from(entityRevisions).where(eq(entityRevisions.entityId, c.id));
    expect(revs).toHaveLength(ENRICH_SECTION_KEYS.length);
    for (const rev of revs) expect(rev.reviewedPaperIds).toEqual(c.paperIds);
    expect(r.created).toBe(ENRICH_SECTION_KEYS.length);
  });

  // 🔴 리뷰어의 무력화(상한을 계산만 하고 안 씀)가 반드시 걸려야 하는 자리.
  it("상한이 걸리면 **잘린 집합만** 프롬프트에 실린다(발췌 수집에 원본 전량을 넘기지 않는다)", async () => {
    const db = await createTestDb();
    await seedConcept(db, "softmax", 5);
    const llm = recorder();

    await runEnrich(db, await onlyTarget(db), { callLlm: llm.call, maxPapers: 2 });

    const prompt = llm.prompts[0];
    expect(prompt).toContain(titleOf(1));
    expect(prompt).toContain(titleOf(2));
    for (const n of [3, 4, 5]) expect(prompt).not.toContain(titleOf(n)); // 안 보여준 논문은 프롬프트에 없다
    expect(prompt).toContain("발췌 2건"); // 프롬프트가 자기 발췌 수를 스스로 말한다
  });

  // 🔴 같은 무력화의 반대편. 기준선이 전량으로 남으면 잘린 논문이 "검토됨"으로 굳어 영영 안 보인다.
  it("상한이 걸리면 기준선도 **잘린 만큼만** 전진한다(첫 보강이라 합집합 = 보여준 집합)", async () => {
    const db = await createTestDb();
    const c = await seedConcept(db, "softmax", 5);

    await runEnrich(db, await onlyTarget(db), { callLlm: recorder().call, maxPapers: 2 });

    const revs = await db.select().from(entityRevisions).where(eq(entityRevisions.entityId, c.id));
    expect(revs).toHaveLength(ENRICH_SECTION_KEYS.length);
    for (const rev of revs) {
      expect(rev.reviewedPaperIds).toEqual([pid(1), pid(2)]); // 보여준 것만
      expect(rev.reviewedPaperIds).not.toContain(pid(3)); // 전량을 적으면 여기서 빨개진다
      expect(rev.passDVersion).toBe(ENRICH_PROMPT_VERSION);
    }
  });

  it("이미 검토한 논문은 안 보여줘도 기준선에 남는다(합집합 — 보여준 것만 적으면 진동한다)", async () => {
    const db = await createTestDb();
    const c = await seedConcept(db, "softmax", 5);
    // 지난 회차가 p1·p2를 봤다(구버전) → 이번 회차의 새 논문은 p3·p4·p5.
    await db.insert(entityRevisions).values({
      entityKind: "method", entityId: c.id, sectionKey: "definition",
      action: "update", actor: "llm", reviewedPaperIds: [pid(1), pid(2)], passDVersion: ENRICH_PROMPT_VERSION,
    });
    const llm = recorder();

    await runEnrich(db, await onlyTarget(db), { callLlm: llm.call, maxPapers: 2 });

    // 새 논문 우선 → p3·p4가 실린다. p1·p2는 이번에 안 보이지만 기준선에는 남는다.
    expect(llm.prompts[0]).toContain(titleOf(3));
    expect(llm.prompts[0]).toContain(titleOf(4));
    expect(llm.prompts[0]).not.toContain(titleOf(1));
    const [latest] = await db
      .select().from(entityRevisions)
      .where(eq(entityRevisions.sectionKey, "usage")); // 이번 회차가 새로 남긴 절
    expect(latest.reviewedPaperIds).toEqual([pid(1), pid(2), pid(3), pid(4)]);
  });

  it("여러 회차를 돌리면 잘린 논문이 결국 전부 실리고 게이트가 비워진다(수렴 — 실DB 경로)", async () => {
    const db = await createTestDb();
    await seedConcept(db, "softmax", 5);
    const llm = recorder();

    for (let round = 0; round < 5; round++) {
      const targets = (await selectEnrichTargetsWithStats(db, 10)).targets;
      if (targets.length === 0) break;
      await runEnrich(db, targets[0], { callLlm: llm.call, maxPapers: 2 });
    }

    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]); // 더는 후보가 아니다
    expect(llm.prompts.length).toBeLessThanOrEqual(3); // ⌈5/2⌉ 회차면 충분
    const seen = llm.prompts.join("\n");
    for (const n of [1, 2, 3, 4, 5]) expect(seen).toContain(titleOf(n)); // 잘린 논문도 결국 보였다
  });

  it("파싱 실패 응답이어도 기준선을 남긴다(무한 재검토 방지 — 인입의 단일 출구를 배선이 지킨다 · 글이 다 찬 개념)", async () => {
    const db = await createTestDb();
    const c = await seedConcept(db, "softmax", 2);
    await fillSections(db, c.id); // 빈 칸이 있으면 못 읽은 답은 기록하지 않는다(아래 '빈 칸을 비운 답' 묶음 — 2026-12-02)

    const r = await runEnrich(db, await onlyTarget(db), { callLlm: () => "JSON이 아님" });

    expect(r.unparsed).toBe(ENRICH_SECTION_KEYS.length);
    expect(r.unanswered).toEqual([]);
    const revs = await db.select().from(entityRevisions).where(eq(entityRevisions.entityId, c.id));
    expect(revs).toHaveLength(ENRICH_SECTION_KEYS.length);
    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]); // 기준선이 전진해 다음 회차에 안 뽑힌다
    expect((await db.select().from(entitySections)).map((x) => x.text).sort()).toEqual(ENRICH_SECTION_KEYS.map((k) => `${k} 옛 본문`).sort()); // 절은 안 건드린다
  });

  /**
   * 🔴 게이트 술어가 발췌 술어와 어긋나면 걸리는 자리(08-05 통합 리뷰). 여기가 `callLlm`을 **실제로
   * 관측하는** 유일한 층이라, "빈손으로 묻지 않는다"를 호출 수로 못박는 것은 여기서만 된다.
   * 게이트가 링크만 보면 이 개념이 후보로 올라오고 발췌 0건짜리 프롬프트가 `claude -p`에 나간 뒤,
   * LLM이 못 본 논문이 기준선에 굳는다.
   */
  it("노트 없는 링크뿐인 개념은 회차에 오르지 않는다 — 발췌 0건으로 claude -p를 부르지 않는다", async () => {
    const db = await createTestDb();
    // 인입 체인의 `cwc` 스텝이 Pass A보다 먼저 링크를 다는 상태(노트는 아직 없다).
    const [m] = await db.insert(methods).values({ name: "softmax", slug: "softmax" }).returning();
    await db.insert(papers).values({ id: pid(1), title: titleOf(1) });
    await db.insert(paperMethods).values({ paperId: pid(1), methodId: m.id });

    const llm = recorder();
    const targets = (await selectEnrichTargetsWithStats(db, 10)).targets;
    for (const t of targets) await runEnrich(db, t, { callLlm: llm.call });

    expect(targets).toEqual([]);
    expect(llm.prompts).toEqual([]); // 한 번도 안 불렀다
    expect(await db.select().from(entityRevisions)).toEqual([]); // 기준선도 안 굳었다
  });

  // 🔴 계산만 하고 안 쓰는 무력화가 걸려야 하는 자리(상한 테스트와 같은 형태). 후보를 모아 놓고
  // 프롬프트에 안 실으면 related 절은 slug를 지어낼 수밖에 없고, 그 실패는 화면에서만 보인다.
  it("🔴 같은 논문에 걸린 다른 개념이 프롬프트의 후보 목록에 실린다 — 보여준 논문 집합에서만", async () => {
    const db = await createTestDb();
    const c = await seedConcept(db, "softmax", 3);
    const [other] = await db.insert(methods).values({ name: "GELU", slug: "gelu" }).returning();
    await db.insert(paperMethods).values({ paperId: c.paperIds[0], methodId: other.id });
    const [hiddenOnly] = await db.insert(methods).values({ name: "HIDDEN", slug: "hidden-only" }).returning();
    await db.insert(paperMethods).values({ paperId: c.paperIds[2], methodId: hiddenOnly.id });
    const llm = recorder();

    // 후보가 여럿이므로 slug로 집어 온다(onlyTarget은 랭킹 1위를 준다 — 여기선 의도를 명시한다).
    const [target] = (await selectEnrichTargetsWithStats(db, 10)).targets.filter((t) => t.slug === "softmax");
    expect(target).toBeDefined();

    await runEnrich(db, target, { callLlm: llm.call, maxPapers: 2 }); // 논문 1·2만 보여준다

    expect(llm.prompts[0]).toContain("# 관련 개념 후보");
    expect(llm.prompts[0]).toContain("- gelu (GELU) — 논문 1편 공유");
    expect(llm.prompts[0]).not.toContain("hidden-only"); // 안 보여준 논문의 개념은 후보가 아니다
    expect(llm.prompts[0]).not.toContain("- softmax ("); // 자기 자신은 후보가 아니다
  });
});

/**
 * 도구 의사 전달(벤치마크 엔티티 Task 5). 러너의 callLlm 람다는 테스트가 못 닿으므로(scripts/)
 * "어느 종에 어떤 도구를 허용하는가"의 판단은 여기 run-enrich에 산다 — callLlm 주입을 목킹해
 * **두 번째 인자로 실제 무엇이 넘어갔는지**를 실측한다(claude-args의 조립 계약과 맞물리는 반쪽).
 */
// 2026-12-02 사용자 "1, 2번 개선해주고" — 빈 칸(처음 쓰는 절)에 no_change를 받지 않는다(프로필 회차와 한 벌 — section-write.ts unansweredEmptyKeys).
// 빈 칸을 비운 답은 못 읽은 답이다: 큰 모델로 다시 묻고, 그래도 비우면 **기록하지 않는다**(절·이력·기준선 0 — 러너가 그 종을 잠시 건너뛰고 다시 묻는다).
// 옛 동작은 그 답을 이력 no_change로 남겨 "검토 끝"이 됐다 — 검토했는데 정의가 빈 388개(모두 모델이 정의 칸에 직접 no_change).
describe("runEnrich — 빈 칸을 비운 답(2026-12-02)", () => {
  const answer = (pick: (k: string) => unknown) => JSON.stringify(Object.fromEntries(ENRICH_SECTION_KEYS.map((k) => [k, pick(k)])));
  const ALL_NO_CHANGE = answer(() => "no_change");
  const DEF_AND_NOT_FOUND = answer((k) => (k === "definition" ? { text: "softmax는 점수를 확률로 바꾼다(언급 발췌).", reason: "언급 발췌 2건" } : { not_found: "발췌에 이 항목의 역사·쓰임·관련 개념이 없다" }));

  it("빈 칸에 no_change → 큰 모델로 다시 · 큰 모델의 답(본문 · not_found)을 쓴다 — not_found는 이유와 함께 이력에", async () => {
    const db = await createTestDb();
    const c = await seedConcept(db, "softmax", 2);
    const strong: string[] = [];
    const r = await runEnrich(db, await onlyTarget(db), {
      callLlm: () => ALL_NO_CHANGE, callStrong: async (p) => { strong.push(p); return DEF_AND_NOT_FOUND; },
    });
    expect(strong).toHaveLength(1);
    expect(r).toMatchObject({ created: 1, notFound: ENRICH_SECTION_KEYS.length - 1, noChange: 0, unanswered: [], unreadable: false });
    const revs = await db.select().from(entityRevisions).where(eq(entityRevisions.entityId, c.id));
    expect(revs.map((x) => x.action).sort()).toEqual(["create", ...Array(ENRICH_SECTION_KEYS.length - 1).fill("not_found")].sort());
    expect(revs.filter((x) => x.action === "not_found").every((x) => x.reason === "발췌에 이 항목의 역사·쓰임·관련 개념이 없다")).toBe(true);
    expect((await selectEnrichTargetsWithStats(db, 10)).targets).toEqual([]); // 기준선이 전진했다(not_found도 검토다)
  });

  it("큰 모델도 비우면 기록하지 않는다 — 절·이력 0행 · 비운 칸을 돌려준다 · 다음 선별에 그대로 남는다", async () => {
    const db = await createTestDb();
    await seedConcept(db, "softmax", 2);
    const r = await runEnrich(db, await onlyTarget(db), { callLlm: () => ALL_NO_CHANGE, callStrong: async () => ALL_NO_CHANGE });
    expect(r.unanswered).toEqual([...ENRICH_SECTION_KEYS]);
    expect(r).toMatchObject({ created: 0, noChange: 0, unparsed: 0, notFound: 0, unreadable: false }); // 파서가 읽었다(no_change) — 칸을 비운 답일 뿐 못 읽은 답이 아니다
    expect(await db.select().from(entityRevisions)).toEqual([]);
    expect(await db.select().from(entitySections)).toEqual([]);
    expect((await selectEnrichTargetsWithStats(db, 10)).targets.map((t) => t.slug)).toEqual(["softmax"]);
  });

  it("다시 물을 칸이 없어도(큰 모델 없음) 빈 칸을 비운 답 · 못 읽은 답은 기록하지 않는다", async () => {
    const db = await createTestDb();
    await seedConcept(db, "softmax", 2);
    const empty = await runEnrich(db, await onlyTarget(db), { callLlm: () => ALL_NO_CHANGE });
    expect(empty.unanswered).toEqual([...ENRICH_SECTION_KEYS]);
    expect(empty.unreadable).toBe(false); // 읽힌 채 칸을 비운 답
    const garbled = await runEnrich(db, await onlyTarget(db), { callLlm: () => "JSON이 아님" });
    expect(garbled.unanswered).toEqual([...ENRICH_SECTION_KEYS]);
    expect(garbled.unreadable).toBe(true); // 못 읽은 답 — 파서가 알아본 칸이 하나도 없어 전 칸이 비어 이 길로도 나온다
    expect(await db.select().from(entityRevisions)).toEqual([]);
  });

  // unreadable = **마지막으로 쓰는 답**을 파서가 못 읽었다(enrichOutputReadable false). 큰 모델로 다시 물어 읽혔으면 그 답이 마지막이다 · 읽힌 답이 일부 절만 틀렸으면 못 읽은 답이 아니다.
  it("못 읽은 답(unreadable) — 글이 다 찬 개념은 전 절 unparsed로 착지한다 · 큰 모델로 다시 물어 읽히면 아니다 · 읽힌 답의 일부 절 문제는 아니다", async () => {
    /** 글이 다 찬 개념(빈 칸 없음) — 못 읽은 답이 칸을 비운 답이 아니라 전 절 unparsed로 착지하는 경우. 판마다 새 DB(착지하면 기준선이 전진해 다시 안 뽑힌다). */
    const filled = async () => {
      const db = await createTestDb();
      const c = await seedConcept(db, "softmax", 2);
      for (const k of ENRICH_SECTION_KEYS) await db.insert(entitySections).values({ entityKind: "method", entityId: c.id, sectionKey: k, text: `${k} 옛 본문`, actor: "llm", passDVersion: ENRICH_PROMPT_VERSION });
      return { db, target: await onlyTarget(db) };
    };
    const a = await filled();
    expect(await runEnrich(a.db, a.target, { callLlm: () => "보강할 내용을 찾지 못했습니다." }))
      .toMatchObject({ unanswered: [], unparsed: ENRICH_SECTION_KEYS.length, unreadable: true });

    const b = await filled();
    expect((await runEnrich(b.db, b.target, { callLlm: () => "garbled", callStrong: async () => answer(() => "no_change") })).unreadable).toBe(false); // 큰 모델의 답이 읽혔다

    const c = await filled();
    expect((await runEnrich(c.db, c.target, { callLlm: () => answer((k) => (k === "definition" ? { text: 7 } : "no_change")) })).unreadable).toBe(false); // 한 절이 틀려도 나머지가 읽혔다
  });

  it("빈 칸만 본다 — 글이 있는 칸의 no_change는 정상 답 · 빈 칸이 답했으면 그대로 기록", async () => {
    const db = await createTestDb();
    const c = await seedConcept(db, "softmax", 2);
    await db.insert(entitySections).values({ entityKind: "method", entityId: c.id, sectionKey: "definition", text: "옛 정의", actor: "llm", passDVersion: ENRICH_PROMPT_VERSION });
    const r = await runEnrich(db, await onlyTarget(db), {
      callLlm: () => answer((k) => (k === "definition" ? "no_change" : { not_found: "발췌에 없다" })),
      callStrong: async () => { throw new Error("부르면 안 된다"); },
    });
    expect(r).toMatchObject({ noChange: 1, notFound: ENRICH_SECTION_KEYS.length - 1, unanswered: [] });
  });
});

describe("runEnrich — benchmark 종의 도구 의사(WebSearch)", () => {
  /** 벤치마크 1종 + 논문 1편(노트에 벤치마크명이 나오는 절 — seedConcept와 동형). */
  async function seedBenchmark(db: TestDb, slug: string) {
    const [b] = await db.insert(benchmarks).values({ name: slug, slug, origin: "cwc" }).returning();
    const id = pid(1);
    await db.insert(papers).values({ id, title: titleOf(1), status: "ready", mapStatus: "active", fullText: "x" });
    await db.insert(paperNotes).values({
      paperId: id, signals: {}, contextSnapshot: {}, model: "m",
      promptVersion: NOTE_PROMPT_VERSION, suggestVersion: SUGGEST_PROMPT_VERSION, sourceHash: sourceHashOf("x"),
      sections: { experiments: { md: `${slug}에서 88.9를 기록했다.`, anchors: [], status: "ok" } },
    });
    await db.insert(paperBenchmarks).values({ paperId: id, benchmarkId: b.id, source: "cwc" });
    return b;
  }

  // 새 벤치마크라 네 절이 다 빈 칸이다 — 빈 칸의 답은 본문 | not_found(2026-12-02 · 위 '빈 칸을 비운 답' 묶음). links·hfId는 절 판정과 독립이다.
  const PROPOSE_BENCH = JSON.stringify({
    ...Object.fromEntries(ENRICH_SECTION_KEYS.map((k) => [k, { not_found: "발췌에 이 벤치마크를 설명한 대목이 없다" }])),
    links: [{ kind: "hf", url: "https://huggingface.co/datasets/openai/humaneval", reason: "HF 공식 dataset" }],
    hfId: "openai/humaneval",
  });

  /** callLlm 스텁 — 프롬프트와 **도구 인자**를 함께 기록한다(recorder의 확장판). */
  function toolRecorder(reply: string) {
    const calls: { prompt: string; tools: readonly string[] | undefined }[] = [];
    return {
      calls,
      call: (p: string, tools?: readonly string[]) => { calls.push({ prompt: p, tools }); return reply; },
    };
  }

  it("enrichAllowedTools: benchmark만 WebSearch — 개념·분야는 undefined(플래그 미전달)", () => {
    expect(enrichAllowedTools("benchmark")).toEqual(["WebSearch"]);
    expect(enrichAllowedTools("method")).toBeUndefined();
    expect(enrichAllowedTools("task")).toBeUndefined();
  });

  it("🔴 benchmark 종은 callLlm에 WebSearch를 넘기고, 응답의 links·hfId가 인입까지 흐른다", async () => {
    const db = await createTestDb();
    const b = await seedBenchmark(db, "humaneval");
    const llm = toolRecorder(PROPOSE_BENCH);

    await runEnrich(db, await onlyTarget(db), { callLlm: llm.call });

    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0].tools).toEqual(["WebSearch"]);
    expect(llm.calls[0].prompt).toContain("# 벤치마크: humaneval"); // 프롬프트도 벤치마크 변형이다
    const [row] = await db.select().from(benchmarks).where(eq(benchmarks.id, b.id));
    expect(row.hfId).toBe("openai/humaneval");
    expect(row.links).toEqual([
      { kind: "hf", url: "https://huggingface.co/datasets/openai/humaneval", reason: "HF 공식 dataset" },
    ]);
  });

  /**
   * 채울 것이 남은 벤치마크만 검색한다(10-04). 인입은 비어 있을 때만 채우므로 둘 다 찬 벤치마크의 검색 결과는 버려졌다
   * (활성 137종 전부가 links 보유 — 매 보강이 웹 검색을 돌리고 결과를 버렸다).
   */
  it("benchmarkNeedsLinkSearch: links가 비면 항상 true · 둘 다 찼으면 false · hfId만 비면 찾아본 적 없거나 180일이 지났을 때만 · 행이 없으면 true", () => {
    const link = [{ kind: "hf", url: "https://huggingface.co/datasets/openai/humaneval", reason: "r" }];
    const now = new Date("2026-10-05T00:00:00Z");
    const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
    expect(BENCH_HF_RECHECK_DAYS).toBe(180);
    expect(benchmarkNeedsLinkSearch({ links: null, hfId: null, hfCheckedAt: null }, now)).toBe(true);
    expect(benchmarkNeedsLinkSearch({ links: null, hfId: "openai/humaneval", hfCheckedAt: ago(1) }, now)).toBe(true);
    expect(benchmarkNeedsLinkSearch({ links: null, hfId: null, hfCheckedAt: ago(1) }, now)).toBe(true); // links가 비면 표지와 무관
    expect(benchmarkNeedsLinkSearch({ links: link, hfId: null, hfCheckedAt: null }, now)).toBe(true);   // 아직 찾아본 적 없다
    expect(benchmarkNeedsLinkSearch({ links: link, hfId: null, hfCheckedAt: ago(1) }, now)).toBe(false); // 찾아봤지만 없었다
    expect(benchmarkNeedsLinkSearch({ links: link, hfId: null, hfCheckedAt: ago(179) }, now)).toBe(false);
    expect(benchmarkNeedsLinkSearch({ links: link, hfId: null, hfCheckedAt: ago(180) }, now)).toBe(true); // 재확인
    expect(benchmarkNeedsLinkSearch({ links: link, hfId: "openai/humaneval", hfCheckedAt: null }, now)).toBe(false);
    expect(benchmarkNeedsLinkSearch(undefined, now)).toBe(true);
  });

  /**
   * "찾아봤지만 없었다" 표지(10-05) — links만 찬 벤치마크(실DB 44종)가 보강 때마다 같은 검색을 되풀이하던 것을 끊는다.
   * 같은 target으로 runEnrich를 거듭 불러 회차를 흉내 낸다(게이트 재선정은 이 테스트의 관심이 아니다).
   */
  describe("hf_checked_at — 못 채운 검색을 되풀이하지 않는다", () => {
    const kept = [{ kind: "official" as const, url: "https://example.org/humaneval", reason: "사람이 확인한 공식 페이지" }];
    // hfId·links 없는 답 — 새 벤치마크라 네 절이 다 빈 칸이다(빈 칸의 답은 본문 | not_found — 2026-12-02).
    const NO_HF = JSON.stringify(Object.fromEntries(ENRICH_SECTION_KEYS.map((k) => [k, { not_found: "발췌에 이 벤치마크를 설명한 대목이 없다" }])));
    const T0 = new Date("2026-10-05T00:00:00Z");
    const after = (days: number) => () => new Date(T0.getTime() + days * 86_400_000);
    const hfCheckedAt = async (db: TestDb, id: string) =>
      (await db.select({ at: benchmarks.hfCheckedAt }).from(benchmarks).where(eq(benchmarks.id, id)))[0].at;

    it("답에 hfId가 없으면 시각만 찍는다 → 다음 보강은 검색 없이 · 180일 뒤 다시 검색", async () => {
      const db = await createTestDb();
      const b = await seedBenchmark(db, "humaneval");
      await db.update(benchmarks).set({ links: kept }).where(eq(benchmarks.id, b.id));
      const target = await onlyTarget(db);
      const llm = toolRecorder(NO_HF);

      const r1 = await runEnrich(db, target, { callLlm: llm.call, now: after(0) });
      expect(llm.calls[0].tools).toEqual(["WebSearch"]);
      expect(r1.benchmark).toEqual({ linksFilled: false, hfIdFilled: false, hfIdConflict: false });
      expect(await hfCheckedAt(db, b.id)).toEqual(T0);

      const r2 = await runEnrich(db, target, { callLlm: llm.call, now: after(30) });
      expect(llm.calls[1].tools).toBeUndefined();
      expect(llm.calls[1].prompt).not.toContain("WebSearch");
      expect(r2.benchmark).toBeNull();
      expect(await hfCheckedAt(db, b.id)).toEqual(T0); // 묻지 않은 회차는 시각을 건드리지 않는다

      await runEnrich(db, target, { callLlm: llm.call, now: after(180) });
      expect(llm.calls[2].tools).toEqual(["WebSearch"]);
      expect(await hfCheckedAt(db, b.id)).toEqual(after(180)());
    });

    it("충돌로 포기해도 찍는다(다음에도 같은 결과다) · 채웠으면 hfId와 함께 찍는다", async () => {
      const db = await createTestDb();
      const b = await seedBenchmark(db, "humaneval");
      await db.update(benchmarks).set({ links: kept }).where(eq(benchmarks.id, b.id));
      const [taker] = await db.insert(benchmarks).values({ name: "선점", slug: "taker", origin: "cwc", hfId: "openai/humaneval" }).returning();
      const target = await onlyTarget(db);
      const llm = toolRecorder(PROPOSE_BENCH);

      const r1 = await runEnrich(db, target, { callLlm: llm.call, now: after(0) });
      expect(r1.benchmark).toMatchObject({ hfIdFilled: false, hfIdConflict: true });
      expect(await hfCheckedAt(db, b.id)).toEqual(T0);
      await runEnrich(db, target, { callLlm: llm.call, now: after(1) });
      expect(llm.calls[1].tools).toBeUndefined();

      // 선점이 풀린 뒤(병합 등) 재확인 회차가 채운다 — 시각도 함께.
      await db.update(benchmarks).set({ hfId: null }).where(eq(benchmarks.id, taker.id));
      const r3 = await runEnrich(db, target, { callLlm: llm.call, now: after(200) });
      expect(r3.benchmark).toMatchObject({ hfIdFilled: true, hfIdConflict: false });
      const [row] = await db.select().from(benchmarks).where(eq(benchmarks.id, b.id));
      expect([row.hfId, row.hfCheckedAt]).toEqual(["openai/humaneval", after(200)()]);
    });

    it("links가 빈 벤치마크는 표지가 있어도 항상 검색한다 · 못 읽은 답은 표지를 찍지 않는다", async () => {
      const db = await createTestDb();
      const b = await seedBenchmark(db, "humaneval");
      const target = await onlyTarget(db);
      const broken = toolRecorder("{ 이건 JSON이 아니다 ");
      await runEnrich(db, target, { callLlm: broken.call, now: after(0) });
      expect(await hfCheckedAt(db, b.id)).toBeNull();

      const llm = toolRecorder(NO_HF);
      await runEnrich(db, target, { callLlm: llm.call, now: after(1) });
      expect(await hfCheckedAt(db, b.id)).toEqual(after(1)());
      await runEnrich(db, target, { callLlm: llm.call, now: after(2) });
      expect(llm.calls.map((c) => c.tools)).toEqual([["WebSearch"], ["WebSearch"]]); // links가 비어 있다
    });
  });

  it("links·hfId가 둘 다 찬 벤치마크는 도구 없이(undefined)·links 지시 없이 절만 묻는다 — 기존 값은 그대로, 결과의 benchmark 칸은 null", async () => {
    const db = await createTestDb();
    const b = await seedBenchmark(db, "humaneval");
    const kept = [{ kind: "official" as const, url: "https://example.org/humaneval", reason: "사람이 확인한 공식 페이지" }];
    await db.update(benchmarks).set({ links: kept, hfId: "kept/humaneval" }).where(eq(benchmarks.id, b.id));
    const llm = toolRecorder(PROPOSE_BENCH); // 묻지 않았는데도 links·hfId를 답해 와도 덮이지 않는다

    const r = await runEnrich(db, await onlyTarget(db), { callLlm: llm.call });

    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0].tools).toBeUndefined();
    expect(llm.calls[0].prompt).toContain("# 벤치마크: humaneval"); // 절 보강은 그대로다
    expect(llm.calls[0].prompt).not.toContain("WebSearch");
    expect(llm.calls[0].prompt).not.toContain("hfId");
    expect(r.benchmark).toBeNull();
    expect(enrichDoneLine({ kind: "benchmark", slug: "humaneval" }, r)).not.toContain("links");
    const [row] = await db.select().from(benchmarks).where(eq(benchmarks.id, b.id));
    expect([row.links, row.hfId]).toEqual([kept, "kept/humaneval"]);
  });

  it("links는 찼지만 hfId가 빈 벤치마크는 계속 검색한다(WebSearch·지시 포함) — hfId만 채워진다", async () => {
    const db = await createTestDb();
    const b = await seedBenchmark(db, "humaneval");
    const kept = [{ kind: "official" as const, url: "https://example.org/humaneval", reason: "사람이 확인한 공식 페이지" }];
    await db.update(benchmarks).set({ links: kept }).where(eq(benchmarks.id, b.id));
    const llm = toolRecorder(PROPOSE_BENCH);

    const r = await runEnrich(db, await onlyTarget(db), { callLlm: llm.call });

    expect(llm.calls[0].tools).toEqual(["WebSearch"]);
    expect(llm.calls[0].prompt).toContain("WebSearch");
    expect(r.benchmark).toEqual({ linksFilled: false, hfIdFilled: true, hfIdConflict: false });
    const [row] = await db.select().from(benchmarks).where(eq(benchmarks.id, b.id));
    expect([row.links, row.hfId]).toEqual([kept, "openai/humaneval"]);
  });

  it("개념 종은 도구를 넘기지 않는다(undefined — 기존 호출과 동일)", async () => {
    const db = await createTestDb();
    await seedConcept(db, "softmax", 1);
    const llm = toolRecorder(PROPOSE);

    await runEnrich(db, await onlyTarget(db), { callLlm: llm.call });

    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0].tools).toBeUndefined();
  });
});

/**
 * 로그 문구. 이월 논문의 운명이 두 갈래인데(새 논문은 다시 온다·이미 검토된 논문은 안 온다)
 * 한 문장으로 뭉개면 로그가 거짓을 말한다 — 운영자가 오지 않을 회차를 기다린다.
 */
describe("enrichStartLine", () => {
  const target = { kind: "method" as const, slug: "softmax" };

  it("상한에 안 걸리면 이월 문구가 없다", () => {
    const line = enrichStartLine(target, { shownPaperIds: [pid(1)], deferredNew: 0, deferredSeen: 0 }, 1);
    expect(line).toContain("논문 1편·발췌 1건");
    expect(line).not.toContain("다음 회차");
    expect(line).not.toContain("다시 검토");
  });

  it("새 논문이 잘리면 '다음 회차로'라고 말한다(사실이다 — 기준선에 안 들어간다)", () => {
    const line = enrichStartLine(target, { shownPaperIds: [pid(1)], deferredNew: 3, deferredSeen: 0 }, 1);
    expect(line).toContain("새 논문 3편은 다음 회차로");
    expect(line).not.toContain("다시 검토되지 않는다");
  });

  // 🔴 이 갈래가 이전 구현에서 "(상한으로 40편은 다음 회차로)"라고 거짓말하던 자리.
  it("버전 재검토에서 잘리면 '다음 회차'라고 말하지 않는다 — 그 회차가 없다", () => {
    const line = enrichStartLine(target, { shownPaperIds: [pid(1)], deferredNew: 0, deferredSeen: 40 }, 1);
    expect(line).not.toContain("다음 회차");
    expect(line).toContain("40편");
    expect(line).toContain("다시 검토되지 않는다");
  });

  it("두 갈래가 함께 있으면 둘 다 말한다", () => {
    const line = enrichStartLine(target, { shownPaperIds: [pid(1)], deferredNew: 2, deferredSeen: 5 }, 1);
    expect(line).toContain("새 논문 2편은 다음 회차로");
    expect(line).toContain("5편");
    expect(line).toContain("다시 검토되지 않는다");
  });
});

/**
 * 완료 로그의 benchmark 갈래(Task 5). links·hfId 결과는 EnrichTally(= job_runs.summary 계약)에 안
 * 올라가므로 이 한 줄이 운영자가 채움·충돌을 보는 **유일한 창**이다 — 문구가 거짓이 되면 볼 곳이
 * 없다(위 enrichStartLine 블록과 같은 로그 진실성 계약).
 */
describe("enrichDoneLine — benchmark 갈래", () => {
  const bench = { kind: "benchmark" as const, slug: "humaneval" };
  const sections = { created: 0, updated: 0, noChange: 2, notFound: 0, unparsed: 0, identical: 0, skippedLocked: 0 };

  it("비benchmark(개념·분야)는 기존 문구 그대로 — links·hfId 문구가 없다", () => {
    const line = enrichDoneLine({ kind: "method", slug: "softmax" }, { ...sections, benchmark: null });
    expect(line).toBe("완료(Pass D) method/softmax — 생성 0·갱신 0·no_change 2·찾을 수 없음 0·동일 0·파싱실패 0·잠김 0");
  });

  it("채움 문구 — links·hfId가 채워졌으면 그렇게 말한다", () => {
    const line = enrichDoneLine(bench, {
      ...sections, benchmark: { linksFilled: true, hfIdFilled: true, hfIdConflict: false },
    });
    expect(line).toContain("links 채움");
    expect(line).toContain("hfId 채움");
    expect(line).not.toContain("충돌");
  });

  it("충돌 문구 — hfId 선점은 '채움/안 채움'이 아니라 포기라고 말한다", () => {
    const line = enrichDoneLine(bench, {
      ...sections, benchmark: { linksFilled: true, hfIdFilled: false, hfIdConflict: true },
    });
    expect(line).toContain("links 채움");
    expect(line).toContain("hfId 충돌로 포기");
    expect(line).not.toContain("hfId 채움");
    expect(line).not.toContain("hfId 안 채움");
  });
});

/**
 * 회차 합계. 러너가 손으로 더하던 것을 여기로 옮긴 이유는 **정합 검사가 러너에 있으면 지워도
 * 아무도 모르기 때문**이다(러너는 테스트가 못 닿는 파일이다). 이제 검사는 합계 함수 안에 있고,
 * 인입이 절을 흘린 결과를 손으로 만들어 먹이면 그 칸이 올라간다.
 */
describe("EnrichTally", () => {
  const ok = {
    created: 1, updated: 0, noChange: ENRICH_SECTION_KEYS.length - 1, notFound: 0,
    unparsed: 0, identical: 0, skippedLocked: 0, benchmark: null,
  };

  it("칸을 각각 누적한다(합치지 않는다 — 찾을 수 없음·빈 칸을 비운 답도 제 칸)", () => {
    let t = emptyEnrichTally(3);
    t = addEnrichResult(t, ok);
    t = addEnrichResult(t, {
      created: 0, updated: 1, noChange: 0, notFound: 0, unparsed: ENRICH_SECTION_KEYS.length - 1,
      identical: 0, skippedLocked: 0, benchmark: null,
    });
    expect(t).toEqual({
      targetsD: 3, doneD: 2, failedD: 0,
      dCreated: 1, dUpdated: 1,
      dNoChange: ENRICH_SECTION_KEYS.length - 1, dNotFound: 0, dUnparsed: ENRICH_SECTION_KEYS.length - 1,
      dIdentical: 0, dSkippedLocked: 0, dUnanswered: 0,
      dSectionSumMismatch: 0,
    });
  });

  it("실패는 doneD가 아니라 failedD로 간다(단위가 같아도 뜻이 다르다)", () => {
    const t = addEnrichFailure(addEnrichResult(emptyEnrichTally(2), ok));
    expect(t.doneD).toBe(1);
    expect(t.failedD).toBe(1);
  });

  // 무료 정합 검사: 일곱 칸의 합은 언제나 절 개수다(잠긴 절도 skippedLocked로 센다).
  it("일곱 칸의 합이 절 개수와 다르면 불일치로 센다 — 인입이 절을 흘렸다는 신호", () => {
    const short = { created: 0, updated: 0, noChange: 0, notFound: 0, unparsed: 0, identical: 0, skippedLocked: 0, benchmark: null };
    expect(addEnrichResult(emptyEnrichTally(1), short).dSectionSumMismatch).toBe(1);
    expect(addEnrichResult(emptyEnrichTally(1), ok).dSectionSumMismatch).toBe(0);
    expect(ok.created + ok.noChange).toBe(ENRICH_SECTION_KEYS.length); // 시드가 계약을 실제로 만족하는지
  });
});
