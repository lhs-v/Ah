// 벤치마크 검증기 선별(검증 라인 스펙 §4 — V-Task 3) — PGlite 실DB. select는 순수 읽기 3버킷:
// 어휘 일치=autoApprove·거절 명부=autoReject·나머지=verify(이 버킷만 limit 소비). 즉시 처리의
// **실행**은 apply/run-verify의 몫이라(verifier.ts 계약) 여기서는 DB가 안 변했음도 함께 고정한다.
import { describe, it, expect, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { classifyInbox, benchmarks } from "@/db/schema";
import { selectBenchmarkTargets } from "@/verify/benchmark/select";

let db: TestDb;
beforeEach(async () => {
  db = await createTestDb();
});

/** note_benchmark_link 카드 1장 — payload는 ingest-note.ts 적립 실물 형태(paperId·slug·reason·quotes·isNew). */
async function seedCard(
  slug: string,
  opts: {
    createdAt?: Date;
    status?: "pending" | "approved" | "rejected";
    isNew?: boolean;
    paperId?: string;
    reason?: string;
    quotes?: string[];
  } = {},
): Promise<string> {
  const [row] = await db
    .insert(classifyInbox)
    .values({
      kind: "note_benchmark_link",
      status: opts.status ?? "pending",
      payload: {
        paperId: opts.paperId ?? crypto.randomUUID(),
        slug,
        reason: opts.reason ?? `r-${slug}`,
        quotes: opts.quotes ?? [`q-${slug}`],
        isNew: opts.isNew ?? true,
      },
      ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
    })
    .returning();
  return row.id;
}

const t = (iso: string) => new Date(iso);

describe("selectBenchmarkTargets — 3버킷 선별", () => {
  it("pending isNew를 유니크 slug로 묶고 카드 최초 created_at asc→slug asc 결정론 순서", async () => {
    // b-bench가 먼저 등장(t1)하고 a-bench(t2)가 뒤 — 알파벳이 아니라 **최초 created_at**이 1차 열쇠.
    await seedCard("b-bench", { createdAt: t("2026-08-01T00:00:00Z") });
    await seedCard("a-bench", { createdAt: t("2026-08-02T00:00:00Z") });
    await seedCard("b-bench", { createdAt: t("2026-08-03T00:00:00Z") }); // 같은 slug 둘째 장 = 같은 대상
    // 같은 created_at 동률은 slug asc가 가른다.
    await seedCard("z-tie", { createdAt: t("2026-08-04T00:00:00Z") });
    await seedCard("c-tie", { createdAt: t("2026-08-04T00:00:00Z") });
    // 선별 대상 아님: 이미 처리된 카드·isNew=false(기존 어휘 링크 제안 — 검증할 신규가 아니다).
    await seedCard("done-bench", { status: "approved", createdAt: t("2026-08-01T00:00:00Z") });
    await seedCard("old-link", { isNew: false, createdAt: t("2026-08-01T00:00:00Z") });

    const sel = await selectBenchmarkTargets(db, 10);
    expect(sel.autoApprove).toEqual([]);
    expect(sel.autoReject).toEqual([]);
    expect(sel.verify.map((g) => g.slug)).toEqual(["b-bench", "a-bench", "c-tie", "z-tie"]);

    const bBench = sel.verify[0];
    expect(bBench.cards).toHaveLength(2); // 카드 여러 장 = 한 대상(스펙 §4)
    expect(bBench.cards.map((c) => c.createdAt.toISOString())).toEqual([
      "2026-08-01T00:00:00.000Z",
      "2026-08-03T00:00:00.000Z",
    ]);
    expect(bBench.firstCreatedAt.toISOString()).toBe("2026-08-01T00:00:00.000Z");
    // 카드 원물 동반 — apply가 재조회 없이 쓰도록 payload 실물이 T에 실린다.
    expect(bBench.cards[0].reason).toBe("r-b-bench");
    expect(bBench.cards[0].quotes).toEqual(["q-b-bench"]);
    expect(bBench.cards[0].paperId).toMatch(/[0-9a-f-]{36}/);
    expect(bBench.matchedBenchmark).toBeNull(); // verify 버킷엔 매칭 근거가 없다

    // select는 순수 읽기 — 카드 상태가 안 변했다(재선정 결정론의 전제).
    const pending = await db.select().from(classifyInbox)
      .where(and(eq(classifyInbox.kind, "note_benchmark_link"), eq(classifyInbox.status, "pending")));
    expect(pending).toHaveLength(6);
  });

  it("기존 active slug·alias와 일치(resolveNewBenchmarks)하면 autoApprove 버킷 — 검증 대상 아님", async () => {
    const [mmlu] = await db.insert(benchmarks)
      .values({ name: "MMLU", slug: "mmlu", origin: "cwc", aliases: ["mmlu-5-shot"] })
      .returning();
    // merged 행은 어휘가 아니다 — active만 매칭 대상.
    await db.insert(benchmarks).values({ name: "Old", slug: "old-merged", origin: "cwc", status: "merged" });

    await seedCard("mmlu", { createdAt: t("2026-08-01T00:00:00Z") }); // slug 일치
    await seedCard("mmlu-5-shot", { createdAt: t("2026-08-02T00:00:00Z") }); // alias 일치
    await seedCard("old-merged", { createdAt: t("2026-08-03T00:00:00Z") }); // merged는 매칭 밖 → verify
    // prefix 접기 없음(resolveNewBenchmarks) — mmlu-pro는 별개 벤치마크 후보로 verify에 남는다.
    await seedCard("mmlu-pro", { createdAt: t("2026-08-04T00:00:00Z") });

    const sel = await selectBenchmarkTargets(db, 10);
    expect(sel.autoApprove.map((g) => g.slug)).toEqual(["mmlu", "mmlu-5-shot"]);
    // 즉시 처리 근거가 T에 실린다 — apply가 재조회 없이 이 벤치마크로 승인한다.
    for (const g of sel.autoApprove) {
      expect(g.matchedBenchmark).toEqual({ id: mmlu.id, slug: "mmlu", name: "MMLU" });
    }
    expect(sel.verify.map((g) => g.slug)).toEqual(["old-merged", "mmlu-pro"]);
    expect(sel.autoReject).toEqual([]);
  });

  it("같은 slug의 rejected 카드가 있으면 autoReject 버킷(명부) — 검증 대상 아님", async () => {
    // 명부 = rejected note_benchmark_link 카드 존재(스펙 §6 — 별도 테이블 없음).
    await seedCard("fake-bench", { status: "rejected", createdAt: t("2026-07-01T00:00:00Z") });
    await seedCard("fake-bench", { createdAt: t("2026-08-01T00:00:00Z") }); // 새 논문의 재제안
    await seedCard("fresh-bench", { createdAt: t("2026-08-02T00:00:00Z") });
    // 구제 경로(스펙 §6): 거절 이력이 있어도 그 사이 수동 생성돼 어휘에 실렸으면 **어휘가 이긴다**
    // (autoApprove — 비공개→공개 전환의 구제가 선별 갈래 1로 흡수된다).
    await db.insert(benchmarks).values({ name: "Revived", slug: "revived-bench", origin: "promoted" });
    await seedCard("revived-bench", { status: "rejected", createdAt: t("2026-07-02T00:00:00Z") });
    await seedCard("revived-bench", { createdAt: t("2026-08-03T00:00:00Z") });

    const sel = await selectBenchmarkTargets(db, 10);
    expect(sel.autoReject.map((g) => g.slug)).toEqual(["fake-bench"]);
    expect(sel.autoReject[0].cards).toHaveLength(1); // rejected 원장 카드는 대상이 아니다 — pending만 싣는다
    expect(sel.autoApprove.map((g) => g.slug)).toEqual(["revived-bench"]);
    expect(sel.verify.map((g) => g.slug)).toEqual(["fresh-bench"]);
  });

  it("명부는 isNew=true 거절만 본다 — isNew=false 링크 거절은 벤치마크 무효 판정이 아니다", async () => {
    // 두 거절의 의미가 다르다(리뷰 minor 1): isNew=false 거절 = "이 논문은 이 벤치마크를 안 쓴다"
    // (링크 부정 — 논문 하나에 대한 판정), isNew=true 거절 = "이 벤치마크는 실체가 없다"(명부).
    // 링크 거절이 명부가 되면 그 slug의 정당한 신규 제안이 호출 없이 자동 오거절된다(행이 alias
    // 승계 없이 어휘를 떠난 예외 상태에서 어휘 우선 갈래가 못 가리는 구멍).
    await seedCard("linked-reject", { status: "rejected", isNew: false, createdAt: t("2026-07-01T00:00:00Z") });
    await seedCard("linked-reject", { createdAt: t("2026-08-01T00:00:00Z") });

    const sel = await selectBenchmarkTargets(db, 10);
    expect(sel.autoReject).toEqual([]);
    expect(sel.verify.map((g) => g.slug)).toEqual(["linked-reject"]);
  });

  it("verify 버킷만 limit을 소비한다 — autoApprove·autoReject는 무제한", async () => {
    await db.insert(benchmarks).values({ name: "Known", slug: "known-bench", origin: "cwc" });
    await seedCard("known-bench", { createdAt: t("2026-08-01T00:00:00Z") }); // autoApprove
    await seedCard("listed-bench", { status: "rejected", createdAt: t("2026-07-01T00:00:00Z") });
    await seedCard("listed-bench", { createdAt: t("2026-08-02T00:00:00Z") }); // autoReject
    await seedCard("v1-bench", { createdAt: t("2026-08-03T00:00:00Z") });
    await seedCard("v2-bench", { createdAt: t("2026-08-04T00:00:00Z") });
    await seedCard("v3-bench", { createdAt: t("2026-08-05T00:00:00Z") });

    const sel = await selectBenchmarkTargets(db, 2);
    // limit=2는 LLM 예산 — 결정론 순서의 앞 2종만 verify에 싣고, auto 버킷은 호출 0이라 전량.
    expect(sel.verify.map((g) => g.slug)).toEqual(["v1-bench", "v2-bench"]);
    expect(sel.autoApprove.map((g) => g.slug)).toEqual(["known-bench"]);
    expect(sel.autoReject.map((g) => g.slug)).toEqual(["listed-bench"]);

    // verifyLimitPerRun 기본 0(정책 노브) — verify만 빈손, 즉시 처리 갈래는 그대로 돈다.
    const sel0 = await selectBenchmarkTargets(db, 0);
    expect(sel0.verify).toEqual([]);
    expect(sel0.autoApprove).toHaveLength(1);
    expect(sel0.autoReject).toHaveLength(1);
  });
});
