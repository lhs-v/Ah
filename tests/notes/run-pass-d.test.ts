/**
 * Pass D 한 종의 오케스트레이션 — **배선 자체**를 잡는 테스트.
 *
 * 왜 별도 모듈인가: 이 작업에서 제일 미묘한 판단(상한을 걸 때 기준선도 함께 잘라야 한다)이 사는
 * 자리인데, `enrich-cap.ts`의 순수 테스트는 **계산만** 지킨다. 리뷰어가 러너에서 상한을 계산만
 * 하고 안 쓰도록(원본 target을 발췌·프롬프트·인입에 그대로 넘기도록) 무력화했을 때 1335건이
 * 전부 초록이었다 — 상한→발췌→프롬프트→인입의 배선이 통째로 무방비였다.
 *
 * `claude -p`는 주입받는다(`callLlm`). 러너 본체는 import하면 main()이 돌고 claudeP가
 * execFileSync 직결이라 테스트가 못 부르는데, 그 한 줄 때문에 나머지 배선까지 테스트 밖에 둘
 * 이유는 없다(claude-args.ts·note-run-guard.ts·run-budget.ts와 같은 관례의 연장).
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import {
  papers, paperNotes, methods, paperMethods, entityRevisions, entitySections, SECTION_KEYS,
} from "@/db/schema";
import { eq } from "drizzle-orm";
import { PASS_A_VERSION, PASS_B_VERSION, PASS_D_VERSION } from "@/notes/prompts";
import { sourceHashOf } from "@/notes/ingest-note";
import { selectEnrichTargets, type EnrichTarget } from "@/classify/enrich-targets";
import { runPassD, passDStartLine } from "@/notes/run-pass-d";

/** 코드포인트 정렬 = 번호 순서(게이트가 그 순서로 실어 보낸다 — allPaperIds는 이력에 그대로 저장된다). */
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
      promptVersion: PASS_A_VERSION, passBVersion: PASS_B_VERSION, sourceHash: sourceHashOf("x"),
      sections: { background: { md: `이 논문은 ${slug}를 배경으로 쓴다.`, anchors: [], status: "ok" } },
    });
    await db.insert(paperMethods).values({ paperId: id, methodId: m.id });
    paperIds.push(id);
  }
  return { id: m.id, slug, paperIds };
}

/** 두 절 다 새 본문을 제안하는 정상 응답. */
const PROPOSE = JSON.stringify({
  definition: { text: "정의 본문", reason: "새 논문 반영" },
  usage: { text: "쓰임 본문", reason: "새 논문 반영" },
});

/** callLlm 스텁 — 받은 프롬프트를 기록해 "무엇이 실렸나"를 밖에서 본다. */
function recorder(reply: string = PROPOSE) {
  const prompts: string[] = [];
  return { prompts, call: (p: string) => { prompts.push(p); return reply; } };
}

async function onlyTarget(db: TestDb): Promise<EnrichTarget> {
  const [t] = await selectEnrichTargets(db, 10);
  expect(t).toBeDefined();
  return t;
}

describe("runPassD — 상한→발췌→프롬프트→인입 배선", () => {
  it("상한에 안 걸리면 링크 전량이 프롬프트에 실리고 기준선도 전량이다(기존 계약)", async () => {
    const db = await createTestDb();
    const c = await seedConcept(db, "softmax", 3);
    const llm = recorder();

    const r = await runPassD(db, await onlyTarget(db), { callLlm: llm.call, maxPapers: 10 });

    expect(llm.prompts).toHaveLength(1); // 개념 1종 = claude -p 1회
    for (const n of [1, 2, 3]) expect(llm.prompts[0]).toContain(titleOf(n));
    const revs = await db.select().from(entityRevisions).where(eq(entityRevisions.entityId, c.id));
    expect(revs).toHaveLength(SECTION_KEYS.length);
    for (const rev of revs) expect(rev.reviewedPaperIds).toEqual(c.paperIds);
    expect(r.created).toBe(SECTION_KEYS.length);
  });

  // 🔴 리뷰어의 무력화(상한을 계산만 하고 안 씀)가 반드시 걸려야 하는 자리.
  it("상한이 걸리면 **잘린 집합만** 프롬프트에 실린다(발췌 수집에 원본 전량을 넘기지 않는다)", async () => {
    const db = await createTestDb();
    await seedConcept(db, "softmax", 5);
    const llm = recorder();

    await runPassD(db, await onlyTarget(db), { callLlm: llm.call, maxPapers: 2 });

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

    await runPassD(db, await onlyTarget(db), { callLlm: recorder().call, maxPapers: 2 });

    const revs = await db.select().from(entityRevisions).where(eq(entityRevisions.entityId, c.id));
    expect(revs).toHaveLength(SECTION_KEYS.length);
    for (const rev of revs) {
      expect(rev.reviewedPaperIds).toEqual([pid(1), pid(2)]); // 보여준 것만
      expect(rev.reviewedPaperIds).not.toContain(pid(3)); // 전량을 적으면 여기서 빨개진다
      expect(rev.passDVersion).toBe(PASS_D_VERSION);
    }
  });

  it("이미 검토한 논문은 안 보여줘도 기준선에 남는다(합집합 — 보여준 것만 적으면 진동한다)", async () => {
    const db = await createTestDb();
    const c = await seedConcept(db, "softmax", 5);
    // 지난 회차가 p1·p2를 봤다(구버전) → 이번 회차의 새 논문은 p3·p4·p5.
    await db.insert(entityRevisions).values({
      entityKind: "method", entityId: c.id, sectionKey: "definition",
      action: "update", actor: "llm", reviewedPaperIds: [pid(1), pid(2)], passDVersion: PASS_D_VERSION,
    });
    const llm = recorder();

    await runPassD(db, await onlyTarget(db), { callLlm: llm.call, maxPapers: 2 });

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
      const targets = await selectEnrichTargets(db, 10);
      if (targets.length === 0) break;
      await runPassD(db, targets[0], { callLlm: llm.call, maxPapers: 2 });
    }

    expect(await selectEnrichTargets(db, 10)).toEqual([]); // 더는 후보가 아니다
    expect(llm.prompts.length).toBeLessThanOrEqual(3); // ⌈5/2⌉ 회차면 충분
    const seen = llm.prompts.join("\n");
    for (const n of [1, 2, 3, 4, 5]) expect(seen).toContain(titleOf(n)); // 잘린 논문도 결국 보였다
  });

  it("파싱 실패 응답이어도 기준선을 남긴다(무한 재검토 방지 — 인입의 단일 출구를 배선이 지킨다)", async () => {
    const db = await createTestDb();
    const c = await seedConcept(db, "softmax", 2);

    const r = await runPassD(db, await onlyTarget(db), { callLlm: () => "JSON이 아님" });

    expect(r.unparsed).toBe(SECTION_KEYS.length);
    const revs = await db.select().from(entityRevisions).where(eq(entityRevisions.entityId, c.id));
    expect(revs).toHaveLength(SECTION_KEYS.length);
    expect(await selectEnrichTargets(db, 10)).toEqual([]); // 기준선이 전진해 다음 회차에 안 뽑힌다
    expect(await db.select().from(entitySections)).toEqual([]); // 절은 안 건드린다
  });
});

/**
 * 로그 문구. 이월 논문의 운명이 두 갈래인데(새 논문은 다시 온다·이미 검토된 논문은 안 온다)
 * 한 문장으로 뭉개면 로그가 거짓을 말한다 — 운영자가 오지 않을 회차를 기다린다.
 */
describe("passDStartLine", () => {
  const target = { kind: "method" as const, slug: "softmax" };

  it("상한에 안 걸리면 이월 문구가 없다", () => {
    const line = passDStartLine(target, { shownPaperIds: [pid(1)], deferredNew: 0, deferredSeen: 0 }, 1);
    expect(line).toContain("논문 1편·발췌 1건");
    expect(line).not.toContain("다음 회차");
    expect(line).not.toContain("다시 검토");
  });

  it("새 논문이 잘리면 '다음 회차로'라고 말한다(사실이다 — 기준선에 안 들어간다)", () => {
    const line = passDStartLine(target, { shownPaperIds: [pid(1)], deferredNew: 3, deferredSeen: 0 }, 1);
    expect(line).toContain("새 논문 3편은 다음 회차로");
    expect(line).not.toContain("다시 검토되지 않는다");
  });

  // 🔴 이 갈래가 이전 구현에서 "(상한으로 40편은 다음 회차로)"라고 거짓말하던 자리.
  it("버전 재검토에서 잘리면 '다음 회차'라고 말하지 않는다 — 그 회차가 없다", () => {
    const line = passDStartLine(target, { shownPaperIds: [pid(1)], deferredNew: 0, deferredSeen: 40 }, 1);
    expect(line).not.toContain("다음 회차");
    expect(line).toContain("40편");
    expect(line).toContain("다시 검토되지 않는다");
  });

  it("두 갈래가 함께 있으면 둘 다 말한다", () => {
    const line = passDStartLine(target, { shownPaperIds: [pid(1)], deferredNew: 2, deferredSeen: 5 }, 1);
    expect(line).toContain("새 논문 2편은 다음 회차로");
    expect(line).toContain("5편");
    expect(line).toContain("다시 검토되지 않는다");
  });
});
