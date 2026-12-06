// V 큐(검증 라인 스펙 §3·§4 — V-Task 5) — 실 벤치마크 검증기를 잡 러너(verify.benchmark — src/jobs/runners/verify.ts)로
// 돌려 auto 버킷 선처리(호출 0)·순차(생성 즉시 어휘 반영 — 단위 사이)·실패 격리(단위 억제)·요약 키 계약·로그
// 진실성을 본다. 구 회차 루프(목록 순서 예산 소진·종 사이 종료 훅)는 최종 리뷰 M3에서 은퇴했다 — 한 단위 계약·억제·
// 한도는 tests/jobs/runners/verify.test.ts(스텁 검증기), 종료 요청은 걸음 사이(tests/jobs/loop.test.ts drainSteps)가 본다.
// 실 네트워크 0 — httpCheck는 스텁 주입, defaultHttpCheck 계약은 global fetch 스텁으로만 본다.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { benchmarks, classifyInbox, papers } from "@/db/schema";
import { selectBenchmarkTargets } from "@/verify/benchmark/select";
import { addPassVResult, emptyPassVTally, passVTargetLine } from "@/verify/run-verify";
// E-Task 3 이사(기계적 경로 수정): 벤치마크 조립(createBenchmarkVerifier·defaultHttpCheck·타임아웃)은
// run-verify에서 benchmark/factory.ts로, 죽은 VERIFIERS 목록은 팩토리 목록 VERIFIER_FACTORIES로.
import { createBenchmarkVerifier, defaultHttpCheck, HTTP_CHECK_TIMEOUT_MS } from "@/verify/benchmark/factory";
import { VERIFIER_FACTORIES } from "@/verify/verifier";
import type { NoteRunSummary } from "@/ops/job-runs";
import { createVerifyRunners } from "@/jobs/runners/verify";
import { clearUnitCooldowns } from "@/jobs/runners/cooldown";
import { allowedToolsFor } from "@/jobs/call-kinds";
import { mkCtx, reply, scriptedLlm } from "../jobs/runners/ctx-fixture";

let db: TestDb;
beforeEach(async () => {
  db = await createTestDb();
  clearUnitCooldowns();
});

const t = (iso: string) => new Date(iso);

/** paper_benchmarks FK 때문에 카드의 paperId는 실존 행이어야 한다(benchmark-apply.test.ts 동형). */
async function seedPaper(title = "출처 논문"): Promise<string> {
  const [row] = await db.insert(papers).values({ title, status: "ready" }).returning({ id: papers.id });
  return row.id;
}

/** note_benchmark_link 카드 1장 — payload는 ingest-note.ts 적립 실물 형태(benchmark-apply.test.ts 동형). */
async function seedCard(
  slug: string,
  opts: { paperId: string; createdAt?: Date; status?: "pending" | "rejected"; quotes?: string[] },
): Promise<string> {
  const [row] = await db
    .insert(classifyInbox)
    .values({
      kind: "note_benchmark_link",
      status: opts.status ?? "pending",
      payload: { paperId: opts.paperId, slug, reason: `r-${slug}`, quotes: opts.quotes ?? [`q-${slug}`], isNew: true },
      ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
    })
    .returning();
  return row.id;
}

/** 파서 규율을 통과하는 public verdict 원문(reason 필수·links 1+·SSOT kind·http). */
const publicJson = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    verdict: "public",
    name: null,
    slug: null,
    aliases: [],
    foldInto: null,
    links: [{ kind: "official", url: "https://example.org/x", reason: "웹 확인" }],
    hfId: null,
    reason: "공개 실체 확인",
    ...over,
  });

const httpOk = async () => true;
/** 실 벤치마크 검증기(VERIFIER_FACTORIES) — httpCheck만 스텁. */
const runners = () => createVerifyRunners("benchmark", { httpCheck: httpOk });

describe("verify.benchmark 잡 러너 — 실 검증기 배선(순서·순차·격리)", () => {
  it("순서: 단위 1 = auto 버킷(호출 0) 먼저 → verify 1종 · 순차: 단위 1의 생성이 단위 2 프롬프트 어휘에 반영(wmt 변형 2종이 1생성+1접힘)", async () => {
    const p1 = await seedPaper();
    const p2 = await seedPaper();
    const p3 = await seedPaper();
    const p4 = await seedPaper();
    // 갈래 1(어휘 일치): 기존 active 벤치마크와 같은 slug — 호출 없이 승인.
    await db.insert(benchmarks).values({ name: "MMLU", slug: "mmlu", origin: "cwc" });
    const mmluCard = await seedCard("mmlu", { paperId: p1, createdAt: t("2026-08-01T00:00:00Z") });
    // 갈래 2(명부): 같은 slug의 rejected isNew 카드가 명부 — 호출 없이 거절.
    await seedCard("listed", { paperId: p2, status: "rejected", createdAt: t("2026-07-01T00:00:00Z") });
    const listedCard = await seedCard("listed", { paperId: p2, createdAt: t("2026-08-02T00:00:00Z") });
    // verify 버킷 — created_at asc 순서: wmt-14-en-de 먼저, wmt-2014-en-de 다음.
    await seedCard("wmt-14-en-de", { paperId: p3, createdAt: t("2026-08-03T00:00:00Z") });
    await seedCard("wmt-2014-en-de", { paperId: p4, createdAt: t("2026-08-04T00:00:00Z") });

    const r = runners();
    expect(await r.hasWork(mkCtx(db, "verify.benchmark"))).toBe(3); // 단위 수: auto 버킷(어휘 1 + 명부 1) 1 + 검증 2

    const llm = scriptedLlm(
      reply(publicJson({ slug: "wmt-14-en-de", name: "WMT14 En-De", links: [{ kind: "official", url: "https://statmt.org/wmt14", reason: "웹 확인" }] })),
      reply(publicJson({ slug: "wmt-2014-en-de", foldInto: "wmt-14-en-de", links: [{ kind: "official", url: "https://statmt.org/wmt14", reason: "웹 확인" }] })),
    );
    const ctx1 = mkCtx(db, "verify.benchmark", { callLlm: llm.fn });
    const u1 = await r.runOne!(ctx1);
    const ctx2 = mkCtx(db, "verify.benchmark", { callLlm: llm.fn });
    const u2 = await r.runOne!(ctx2);

    // 호출은 verify 버킷의 2회뿐(단위마다 1) — auto 버킷은 LLM을 안 쓴다.
    expect(llm.calls).toHaveLength(2);

    // 순서: auto 처리 로그가 첫 verify 로그(Pass V:)보다 앞이다.
    const firstVerify = ctx1.logs.findIndex((l) => l.startsWith("Pass V:"));
    const autoApproveAt = ctx1.logs.findIndex((l) => l.includes("어휘 일치"));
    const autoRejectAt = ctx1.logs.findIndex((l) => l.includes("명부 일치"));
    expect(autoApproveAt).toBeGreaterThanOrEqual(0);
    expect(autoRejectAt).toBeGreaterThanOrEqual(0);
    expect(firstVerify).toBeGreaterThan(autoApproveAt);
    expect(firstVerify).toBeGreaterThan(autoRejectAt);

    // 순차 계약의 핀: 첫 생성(wmt-14-en-de)이 **둘째 프롬프트의 어휘**에 실렸다(vocab 행 형식 그대로).
    // 첫 프롬프트에는 그 행이 없다(아직 생성 전 — 어휘는 mmlu뿐).
    expect(llm.calls[0].prompt).not.toContain("- wmt-14-en-de — WMT14 En-De");
    expect(llm.calls[1].prompt).toContain("- wmt-14-en-de — WMT14 En-De");
    // 파서 화이트리스트도 같은 원천(둘째 빌드의 vocabSlugs) — 접힘이 실제로 성립했다.
    const wmtRows = await db.select().from(benchmarks).where(eq(benchmarks.slug, "wmt-14-en-de"));
    expect(wmtRows).toHaveLength(1);
    expect(wmtRows[0].aliases).toContain("wmt-2014-en-de"); // 접힘 — 신규 행 없이 alias 흡수
    expect(await db.select().from(benchmarks)).toHaveLength(2); // mmlu + wmt-14-en-de뿐

    // 카드 전이: 어휘 승인·명부 거절·verify 2종 전부 approved.
    const [mCard] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, mmluCard));
    expect(mCard.status).toBe("approved");
    const [lCard] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, listedCard));
    expect(lCard.status).toBe("rejected");

    expect(u1).toMatchObject({
      status: "ok", unitId: "benchmark/wmt-14-en-de",
      counters: { ...emptyPassVTally(3), doneV: 3, vCreated: 1, vAutoApproved: 1, vListRejected: 1, llmClaude: 1 },
    });
    expect(u2).toMatchObject({
      status: "ok", unitId: "benchmark/wmt-2014-en-de",
      counters: { ...emptyPassVTally(1), doneV: 1, vFolded: 1, llmClaude: 1 },
    });
    expect(await r.hasWork(mkCtx(db, "verify.benchmark"))).toBe(0);
  });

  it("callLlm 종류와 도구 인자: 검증 호출은 그 대상의 호출 종류(새 벤치마크 확인)로 가고 도구는 그 종류가 정한다(WebSearch)", async () => {
    // V 갈래의 도구 의사는 호출 종류 선언(call-kinds.ts allowedToolsFor)이 원천이고, 러너는 verifier.kindOf(대상)의 값을 그대로 통과시킨다.
    const p1 = await seedPaper();
    await seedCard("solo-bench", { paperId: p1 });

    const [target] = (await selectBenchmarkTargets(db, 5)).verify; // 단위가 카드를 승인하기 전에 — 승인되면 선별에서 빠진다
    const llm = scriptedLlm(reply(publicJson({ slug: "solo-bench" })));
    await runners().runOne!(mkCtx(db, "verify.benchmark", { callLlm: llm.fn }));

    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0].allowedTools).toEqual(["WebSearch"]);
    expect(llm.kindsCalled).toEqual(["benchmark-verify"]);
    expect(createBenchmarkVerifier({ httpCheck: httpOk }).kindOf(target)).toBe("benchmark-verify");
    expect(allowedToolsFor("benchmark-verify")).toEqual(["WebSearch"]);
  });

  it("파싱 실패는 카드 pending 유지 + vUnparsed 집계 — 억제가 풀리면 재선정", async () => {
    const p1 = await seedPaper();
    const cardId = await seedCard("garbled", { paperId: p1 });

    const llm = scriptedLlm(reply("JSON이 아님 — 파서 빈손 착지"));
    const u = await runners().runOne!(mkCtx(db, "verify.benchmark", { callLlm: llm.fn }));

    expect(llm.calls).toHaveLength(1); // 호출은 나갔다(상한 소비)
    expect(u.status).toBe("ok"); // 판정 없음 ≠ 실패
    expect(u.counters).toMatchObject({ vUnparsed: 1, doneV: 0, failedV: 0 }); // 뜻이 다르니 칸도 다르다
    const [card] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, cardId));
    expect(card.status).toBe("pending"); // 전이 없음 — 인박스 수동 탈출구 유지
    // 재선정: 같은 선별을 다시 돌리면 그대로 verify 버킷에 온다(수렴은 카드 상태 전이가 담보).
    const again = await selectBenchmarkTargets(db, 10);
    expect(again.verify.map((g) => g.slug)).toEqual(["garbled"]);
  });

  it("실패 격리: 한 종의 예외·failed 착지는 그 단위만 failed + 억제 — 다음 단위가 뒤 종으로 간다", async () => {
    const p1 = await seedPaper();
    // 종 1: callLlm 예외(CLI 고장류) — 그 단위만 failed.
    await seedCard("boom", { paperId: p1, createdAt: t("2026-08-01T00:00:00Z") });
    // 종 2: apply의 던지지 않는 실패 착지(slug 사다리 3단 — merged 행이 원 slug까지 점유).
    await db.insert(benchmarks).values({ name: "GhostOld", slug: "ghost-bench", origin: "cwc", status: "merged" });
    await seedCard("ghost-bench", { paperId: p1, createdAt: t("2026-08-02T00:00:00Z") });
    // 종 3: 정상 — 앞의 실패들이 여기 도달을 막으면 안 된다.
    const fineCard = await seedCard("fine-bench", { paperId: p1, createdAt: t("2026-08-03T00:00:00Z") });

    const llm = scriptedLlm(() => { throw new Error("LLM 폭발"); }, reply(publicJson()));
    const r = runners();
    const u1 = await r.runOne!(mkCtx(db, "verify.benchmark", { callLlm: llm.fn }));
    const u2 = await r.runOne!(mkCtx(db, "verify.benchmark", { callLlm: llm.fn }));
    const u3 = await r.runOne!(mkCtx(db, "verify.benchmark", { callLlm: llm.fn }));

    expect(llm.calls).toHaveLength(3);
    expect(u1).toMatchObject({ status: "failed", unitId: "benchmark/boom", counters: { failedV: 1 } });
    expect(u2).toMatchObject({ status: "failed", unitId: "benchmark/ghost-bench", counters: { failedV: 1 } }); // 착지 실패도 failedV 한 칸
    expect(u3).toMatchObject({ status: "ok", unitId: "benchmark/fine-bench", counters: { vCreated: 1, doneV: 1 } });
    const [fine] = await db.select().from(benchmarks).where(eq(benchmarks.slug, "fine-bench"));
    expect(fine.origin).toBe("promoted");
    const [fCard] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, fineCard));
    expect(fCard.status).toBe("approved");
  });

  it("선별이 던져도 runOne은 던지지 않는다 — 그 잡만 failed(unitId benchmark/?) + 검증기 이름을 말하는 로그", async () => {
    const broken = { select() { throw new Error("일시 DB 오류"); } } as unknown as TestDb;
    const llm = scriptedLlm(reply(publicJson()));
    const ctx = mkCtx(broken, "verify.benchmark", { callLlm: llm.fn });

    const u = await runners().runOne!(ctx);

    expect(u).toMatchObject({ status: "failed", unitId: "benchmark/?" });
    expect(llm.calls).toHaveLength(0);
    expect(ctx.logs.some((l) => l.includes("실패 V 큐 선별(benchmark):"))).toBe(true); // 조용한 스킵 금지
  });

  it("VERIFIER_FACTORIES 등록: 벤치마크 → 저자 → 기관 → 인용 → 출처(러너는 이름으로 고른다 — verify.<kind>)", () => {
    // 목록이 인스턴스가 아니라 팩토리인 계약(deps 주입 — 테스트 스텁 가능)은 이 조립 호출 자체가 핀이다.
    expect(VERIFIER_FACTORIES).toHaveLength(5);
    expect(VERIFIER_FACTORIES[0]({ httpCheck: httpOk }).name).toBe("benchmark");
    expect(VERIFIER_FACTORIES[1]({ httpCheck: httpOk }).name).toBe("author");
    expect(VERIFIER_FACTORIES[2]({ httpCheck: httpOk }).name).toBe("institution");
    expect(VERIFIER_FACTORIES[3]({ httpCheck: httpOk }).name).toBe("citation");
    expect(VERIFIER_FACTORIES[4]({ httpCheck: httpOk }).name).toBe("venue");
  });
});

describe("요약 키 계약(NoteRunSummary — 의식적 확장)", () => {
  it("요약 키: targetsV·doneV·failedV·vCreated·vFolded·vOriginPaper·vRejected·vAutoApproved·vListRejected·vUnparsed + 저자 3칸(vProfiled·vCorrected·vAmbiguous) + 기관 1칸(vPromoted) + 인용 5칸(vCitationBatches·vSame·vDifferent·vUnsure·vUnread) + 출처 4칸(vVenueAssigned·vVenueUnpublished·vVenueUnsure·vVenueRetry) — satisfies 계약 갱신", () => {
    const tally = emptyPassVTally(3);
    expect(Object.keys(tally).sort()).toEqual([
      "doneV", "failedV", "targetsV",
      "vAmbiguous", "vAutoApproved", "vCitationBatches", "vCorrected", "vCreated", "vDifferent", "vFolded", "vListRejected",
      "vOriginPaper", "vProfiled", "vPromoted", "vRejected", "vSame", "vUnparsed", "vUnread", "vUnsure",
      "vVenueAssigned", "vVenueRetry", "vVenueUnpublished", "vVenueUnsure",
    ]);
    // 컴파일 타임 핀 — 잡 러너 counters의 `...tally` 전개와 같은 형태. 키가 한쪽에서 바뀌면 tsc가
    // 여기서 터진다(satisfies — outcome→키 매핑의 원천은 verifier.ts VerifyOutcomeKind 도크(E-Task 3 승격)).
    const summary = {
      targets: 0, done: 0, failed: 0, targetsA: 0, targetsB: 0, doneA: 0, doneB: 0,
      deposited: 0, autoApplied: 0, skippedRejected: 0, skippedUnknown: 0,
      targetsD: 0, doneD: 0, failedD: 0, dCreated: 0, dUpdated: 0, dNoChange: 0, dNotFound: 0,
      dUnparsed: 0, dIdentical: 0, dSkippedLocked: 0, dUnanswered: 0, dSectionSumMismatch: 0,
      pass: "v", model: "m", effort: "e",
      // 공급자 이중화(§6) — 러너의 `...llm.counters()` 전개와 같은 자리.
      llmClaude: 0, llmCodex: 0, llmFallbacks: 0,
      ...tally,
    } satisfies NoteRunSummary;
    expect(summary.targetsV).toBe(3);
  });
});

describe("passVTargetLine — 로그 진실성", () => {
  it("passVTargetLine — 저자 outcome 3종 라벨(프로필·교정·모호): 러너 소유 라벨 맵(tsc 자리)의 문구 핀", () => {
    // 결과 줄 형식은 벤치마크와 한 벌(kind 접두 `author/<slug>`가 kind를 말한다 — 저자 스펙 §4.6).
    // extras는 T5의 resultLogParts 몫 — 여기서는 러너 합성만 본다.
    const line = (outcome: "profiled" | "corrected" | "ambiguous") =>
      passVTargetLine("author/ilya-sutskever", { outcome, slug: "ilya-sutskever", cards: 8 }, ["initial"]);
    expect(line("profiled")).toBe("완료(Pass V) author/ilya-sutskever → 프로필(ilya-sutskever) — 카드 8장·initial");
    expect(line("corrected")).toBe("완료(Pass V) author/ilya-sutskever → 교정(ilya-sutskever) — 카드 8장·initial");
    expect(line("ambiguous")).toBe("완료(Pass V) author/ilya-sutskever → 모호(ilya-sutskever) — 카드 8장·initial");
  });

  it("passVTargetLine — 기관 outcome promoted 라벨 '승격'(단위 = 묶음 1 · slug 자리는 batchId)", () => {
    expect(passVTargetLine("institution/promote-abcd1234", { outcome: "promoted", slug: "promote-abcd1234", cards: 20 }, ["기존 3", "신규 2", "기관 아님 1"]))
      .toBe("완료(Pass V) institution/promote-abcd1234 → 승격(promote-abcd1234) — 카드 20장·기존 3·신규 2·기관 아님 1");
  });

  it("passVTargetLine — 인용 outcome citationsChecked 라벨 '인용 확인'(단위 = 묶음 1 · slug 자리는 batchId)", () => {
    expect(passVTargetLine("citation/cite-abcd1234", { outcome: "citationsChecked", slug: "cite-abcd1234", cards: 3 }, ["확인 2", "아님 1", "못 정함 1", "못 읽음 0"]))
      .toBe("완료(Pass V) citation/cite-abcd1234 → 인용 확인(cite-abcd1234) — 카드 3장·확인 2·아님 1·못 정함 1·못 읽음 0");
  });

  it("passVTargetLine·addPassVResult — 출처 outcome 셋(인박스 스펙 §7): 출처 확정·출처 없음·출처 못 정함 → 같은 이름 칸 + doneV", () => {
    expect(passVTargetLine("venue/p1", { outcome: "venueAssigned", slug: "p1", cards: 1 }, ["ICML 2023 oral"]))
      .toBe("완료(Pass V) venue/p1 → 출처 확정(p1) — 카드 1장·ICML 2023 oral");
    expect(passVTargetLine("venue/p1", { outcome: "venueUnpublished", slug: "p1", cards: 1 }, [])).toBe("완료(Pass V) venue/p1 → 출처 없음(p1) — 카드 1장");
    const t = addPassVResult(addPassVResult(emptyPassVTally(2), { outcome: "venueAssigned", slug: "a", cards: 1 }), { outcome: "venueUnsure", slug: "b", cards: 1 });
    expect(t).toMatchObject({ doneV: 2, vVenueAssigned: 1, vVenueUnsure: 1, vVenueUnpublished: 0 });
    // 넷째 venueRetry(다시 볼 것) — 실패가 아니라 성공 착지(doneV + 1 · failedV 0)
    expect(passVTargetLine("venue/p1", { outcome: "venueRetry", slug: "p1", cards: 0, retryLater: true }, ["근거 URL 확인 실패: u(시도 1/3) — 다음 회차에 다시"]))
      .toBe("완료(Pass V) venue/p1 → 다시 볼 것(p1) — 카드 0장·근거 URL 확인 실패: u(시도 1/3) — 다음 회차에 다시");
    expect(addPassVResult(t, { outcome: "venueRetry", slug: "c", cards: 0, retryLater: true })).toMatchObject({ doneV: 3, vVenueRetry: 1, failedV: 0 });
  });

  it("addPassVResult — items(쌍 단위)는 같은 이름 칸에 더하고 doneV·targetsV에는 합치지 않는다 · failed 착지도 items를 더한다(0이면 그대로)", () => {
    const t1 = addPassVResult(emptyPassVTally(1), { outcome: "citationsChecked", slug: "b", cards: 3, items: { same: 2, different: 1, unsure: 4, unread: 1 } });
    expect(t1).toMatchObject({ targetsV: 1, doneV: 1, vCitationBatches: 1, vSame: 2, vDifferent: 1, vUnsure: 4, vUnread: 1, failedV: 0 });
    const t2 = addPassVResult(t1, { outcome: "failed", slug: "b", cards: 0, items: { same: 0 }, failReason: "사람 우선" });
    expect(t2).toMatchObject({ doneV: 1, failedV: 1, vSame: 2 });
    // items가 없는 검증기(벤치마크·저자·기관)는 쌍 칸이 0 그대로 — 바이트 불변
    expect(addPassVResult(emptyPassVTally(1), { outcome: "promoted", slug: "p", cards: 2 })).toMatchObject({ vPromoted: 1, vSame: 0, vUnread: 0 });
  });

  it("passVTargetLine — hfId 충돌은 'hfId 충돌로 포기'로 말한다(스펙 §9 grep 재료·enrichDoneLine 동형)", () => {
    // E-Task 3 갱신 근거(기계적): 확장 관측(droppedLinks류)은 검증기 훅 resultLogParts가 생성하고
    // 러너가 passVTargetLine(ref, r, extras)로 조립한다 — 러너 호출과 같은 합성으로 바이트 불변을 본다.
    const v = createBenchmarkVerifier({ httpCheck: httpOk });
    const r = { outcome: "created" as const, slug: "x-bench", cards: 2, links: 1, droppedLinks: 1, hfIdConflict: true };
    const line = passVTargetLine("benchmark/x-bench", r, v.resultLogParts(r));
    expect(line).toBe("완료(Pass V) benchmark/x-bench → 생성(x-bench) — 카드 2장·links 1·죽은 링크 1 버림·hfId 충돌로 포기");
    expect(line).toContain("hfId 충돌로 포기");
    expect(line).toContain("죽은 링크 1"); // droppedLinks는 요약 키 밖 — 이 한 줄이 유일한 창
  });

  it("failed 착지는 '실패 benchmark/slug: 사유' 한 형식 — 예외 경로·D 관례와 같고 '완료' 접두를 안 쓴다", () => {
    // V-Task 5 리뷰 minor 4: '완료(Pass V) … → 실패'는 접두가 착지 오독을 만든다(완료가 아니다 —
    // 카드 pending 유지·재선정). 실패의 로그 문법은 큐마다 한 벌(D의 '실패 kind/slug' 관례).
    const v = createBenchmarkVerifier({ httpCheck: httpOk });
    const r = { outcome: "failed" as const, slug: "x-bench", cards: 0, links: 0, droppedLinks: 0, hfIdConflict: false, failReason: "slug 점유(원 slug까지): x-bench" };
    const line = passVTargetLine("benchmark/x-bench", r, v.resultLogParts(r));
    expect(line).toBe("실패 benchmark/x-bench: slug 점유(원 slug까지): x-bench");
    expect(line).not.toContain("완료");
  });
});

describe("defaultHttpCheck — 던지지 않는 계약(실 네트워크 0 — global fetch 스텁)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("2xx/3xx만 true — 4xx·5xx는 false", async () => {
    // 스텁에 ok를 실물대로 싣는다(ok = 2xx 전용) — 아래 3xx 테스트가 res.ok 좁힘 변이를 잡는 전제.
    vi.stubGlobal("fetch", async () => ({ status: 200, ok: true, body: null }) as unknown as Response);
    expect(await defaultHttpCheck("https://ok.test")).toBe(true);
    vi.stubGlobal("fetch", async () => ({ status: 404, ok: false, body: null }) as unknown as Response);
    expect(await defaultHttpCheck("https://gone.test")).toBe(false);
    vi.stubGlobal("fetch", async () => ({ status: 500, ok: false, body: null }) as unknown as Response);
    expect(await defaultHttpCheck("https://boom.test")).toBe(false);
  });

  it("3xx도 true — redirect 추적 뒤 남는 304류(res.ok는 2xx 전용이라 그걸로 좁히면 여기가 빨개진다)", async () => {
    // V-Task 5 리뷰 minor 3: 200/404/500만으로는 `< 400` 경계의 3xx 절반이 미핀이었다.
    // 리다이렉트는 손으로 따라가므로(Location이 있으면 다음 홉) 3xx가 최종 응답으로 남는 경우는 Location 없는 304/302류 — 스펙 §4
    // "2xx/3xx만 통과"의 3xx 쪽 실물 핀.
    vi.stubGlobal("fetch", async () => ({ status: 304, ok: false, body: null }) as unknown as Response);
    expect(await defaultHttpCheck("https://cached.test")).toBe(true);
  });

  it("네트워크 오류·타임아웃(AbortError)은 던지지 않고 false — apply는 이 계약을 전제로 예외를 안 잡는다", async () => {
    vi.stubGlobal("fetch", async () => { throw new Error("ECONNREFUSED"); });
    await expect(defaultHttpCheck("https://down.test")).resolves.toBe(false);
    vi.stubGlobal("fetch", async () => { throw Object.assign(new Error("aborted"), { name: "TimeoutError" }); });
    await expect(defaultHttpCheck("https://slow.test")).resolves.toBe(false);
  });

  it("GET·리다이렉트는 손으로(manual — 홉마다 SSRF 관문을 다시 본다)·8초 타임아웃 시그널을 싣는다", async () => {
    let captured: RequestInit | undefined;
    vi.stubGlobal("fetch", async (_url: string | URL, init?: RequestInit) => {
      captured = init;
      return { status: 200, ok: true, body: null } as unknown as Response;
    });
    await defaultHttpCheck("https://spec.test");
    expect(captured?.method).toBe("GET");
    expect(captured?.redirect).toBe("manual");
    expect(captured?.signal).toBeInstanceOf(AbortSignal);
    expect(HTTP_CHECK_TIMEOUT_MS).toBe(8_000);
  });
});
