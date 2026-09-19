// V 큐 배선(검증 라인 스펙 §3·§4 — V-Task 5) — run-enrich 동형: callLlm 주입(mock 실측)·auto 버킷
// 선처리(호출 0)·verify 순차(생성 즉시 어휘 반영)·실패 격리(종 단위 try)·요약 키 계약.
// 실 네트워크 0 — httpCheck는 스텁 주입, defaultHttpCheck 계약은 global fetch 스텁으로만 본다.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { benchmarks, classifyInbox, papers } from "@/db/schema";
import { selectBenchmarkTargets } from "@/verify/benchmark/select";
import {
  runVerify, countVerifyTargets, emptyPassVTally, passVDoneLine, passVTargetLine,
} from "@/verify/run-verify";
// E-Task 3 이사(기계적 경로 수정): 벤치마크 조립(createBenchmarkVerifier·defaultHttpCheck·타임아웃)은
// run-verify에서 benchmark/factory.ts로, 죽은 VERIFIERS 목록은 팩토리 목록 VERIFIER_FACTORIES로.
import { createBenchmarkVerifier, defaultHttpCheck, HTTP_CHECK_TIMEOUT_MS } from "@/verify/benchmark/factory";
import { VERIFIER_FACTORIES } from "@/verify/verifier";
import type { NoteRunSummary } from "@/ops/job-runs";

let db: TestDb;
beforeEach(async () => {
  db = await createTestDb();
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

/** callLlm mock — 프롬프트·도구 인자를 기록하고 호출 순번으로 응답을 고른다(run-enrich recorder 확장판). */
function llmMock(script: (index: number, prompt: string) => string) {
  const calls: { prompt: string; tools: readonly string[] | undefined }[] = [];
  return {
    calls,
    call: (prompt: string, tools?: readonly string[]) => {
      calls.push({ prompt, tools });
      return script(calls.length - 1, prompt);
    },
  };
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

describe("runVerify — 큐 배선(순서·순차·격리)", () => {
  it("순서: autoApprove·autoReject 먼저(호출 0) → verify 순차 — 생성 직후 다음 프롬프트 어휘에 반영(같은 회차 wmt 변형 2종이 1생성+1접힘)", async () => {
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

    expect(await countVerifyTargets(db, 10)).toBe(4); // 어휘 1 + 명부 1 + 검증 2

    const llm = llmMock((i) =>
      i === 0
        ? publicJson({ slug: "wmt-14-en-de", name: "WMT14 En-De", links: [{ kind: "official", url: "https://statmt.org/wmt14", reason: "웹 확인" }] })
        : publicJson({ slug: "wmt-2014-en-de", foldInto: "wmt-14-en-de", links: [{ kind: "official", url: "https://statmt.org/wmt14", reason: "웹 확인" }] }),
    );
    const logs: string[] = [];
    const tally = await runVerify(db, 10, { callLlm: llm.call, httpCheck: httpOk, log: (m) => logs.push(m) });

    // 호출은 verify 버킷의 2회뿐 — auto 버킷은 LLM 예산을 안 쓴다.
    expect(llm.calls).toHaveLength(2);

    // 순서: auto 처리 로그가 첫 verify 로그(Pass V:)보다 앞이다.
    const firstVerify = logs.findIndex((l) => l.startsWith("Pass V:"));
    const autoApproveAt = logs.findIndex((l) => l.includes("어휘 일치"));
    const autoRejectAt = logs.findIndex((l) => l.includes("명부 일치"));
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

    expect(tally).toEqual({
      targetsV: 4, doneV: 4, failedV: 0,
      vCreated: 1, vFolded: 1, vOriginPaper: 0, vRejected: 0,
      vAutoApproved: 1, vListRejected: 1, vUnparsed: 0,
      vProfiled: 0, vCorrected: 0, vAmbiguous: 0, // 저자 검증기 칸(저자 스펙 §4.6) — 벤치마크 회차는 0
      vPromoted: 0, // 기관 검증기 칸(기관 스펙 §5.5) — 벤치마크 회차는 0
    });
  });

  it("callLlm 둘째 인자: 검증 호출만 WebSearch — A·B·D 경로 인자 불변", async () => {
    // V 갈래의 도구 의사는 검증기 선언(createBenchmarkVerifier의 allowedTools)이 원천이고 runVerify는
    // 그 값을 그대로 통과시킨다(enrichAllowedTools 관례 — 람다는 통과뿐). A·B 경로는 callProvider 셋째 인자
    // 자체가 없고(note-run.ts — undefined면 buildClaudeArgs가 플래그를 안 붙인다, claude-args.test.ts),
    // D 경로의 kind별 판단은 tests/notes/run-enrich.test.ts가 핀한다 — 여기는 V 갈래의 경계만 본다.
    const p1 = await seedPaper();
    await seedCard("solo-bench", { paperId: p1 });

    const llm = llmMock(() => publicJson({ slug: "solo-bench" }));
    await runVerify(db, 10, { callLlm: llm.call, httpCheck: httpOk });

    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0].tools).toEqual(["WebSearch"]);
    expect(createBenchmarkVerifier({ httpCheck: httpOk }).allowedTools).toEqual(["WebSearch"]);
  });

  it("파싱 실패는 카드 pending 유지 + vUnparsed 집계 — 다음 회차 재선정", async () => {
    const p1 = await seedPaper();
    const cardId = await seedCard("garbled", { paperId: p1 });

    const llm = llmMock(() => "JSON이 아님 — 파서 빈손 착지");
    const tally = await runVerify(db, 10, { callLlm: llm.call, httpCheck: httpOk });

    expect(llm.calls).toHaveLength(1); // 호출은 나갔다(예산 소비) — 그 사실이 회차 예산이 재시도 상한인 이유
    expect(tally.vUnparsed).toBe(1);
    expect(tally.doneV).toBe(0);
    expect(tally.failedV).toBe(0); // 파싱 실패는 실패(failedV)가 아니다 — 뜻이 다르니 칸도 다르다
    const [card] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, cardId));
    expect(card.status).toBe("pending"); // 전이 없음 — 인박스 수동 탈출구 유지
    // 재선정: 같은 선별을 다시 돌리면 그대로 verify 버킷에 온다(수렴은 카드 상태 전이가 담보).
    const again = await selectBenchmarkTargets(db, 10);
    expect(again.verify.map((g) => g.slug)).toEqual(["garbled"]);
  });

  it("실패 격리(D 동형): 한 종의 예외·failed 착지가 다음 종을 막지 않는다 — 둘을 합산해 failedV 한 칸", async () => {
    const p1 = await seedPaper();
    // 종 1: callLlm 예외(구독 한도류) — 종 단위 try가 격리한다.
    await seedCard("boom", { paperId: p1, createdAt: t("2026-08-01T00:00:00Z") });
    // 종 2: apply의 던지지 않는 실패 착지(slug 사다리 3단 — merged 행이 원 slug까지 점유).
    await db.insert(benchmarks).values({ name: "GhostOld", slug: "ghost-bench", origin: "cwc", status: "merged" });
    await seedCard("ghost-bench", { paperId: p1, createdAt: t("2026-08-02T00:00:00Z") });
    // 종 3: 정상 — 앞의 실패들이 여기 도달을 막으면 안 된다.
    const fineCard = await seedCard("fine-bench", { paperId: p1, createdAt: t("2026-08-03T00:00:00Z") });

    const llm = llmMock((i) => {
      if (i === 0) throw new Error("LLM 폭발");
      return publicJson();
    });
    const tally = await runVerify(db, 10, { callLlm: llm.call, httpCheck: httpOk });

    expect(llm.calls).toHaveLength(3);
    expect(tally.failedV).toBe(2); // 예외 1 + failed 착지 1 — 한 칸 합산(회차 예산이 상한·카드 pending이 탈출구)
    expect(tally.vCreated).toBe(1);
    expect(tally.doneV).toBe(1);
    const [fine] = await db.select().from(benchmarks).where(eq(benchmarks.slug, "fine-bench"));
    expect(fine.origin).toBe("promoted");
    const [fCard] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, fineCard));
    expect(fCard.status).toBe("approved");
  });

  it("선별이 던져도 runVerify는 던지지 않는다 — V만 스킵(빈 tally)·회차 요약(A·B) 보존의 근거", async () => {
    // V-Task 5 리뷰 minor 1: 선별은 recordRun 안에서 유일하게 종 단위 try 밖이던 던짐 지점이었다.
    // 여기서 던지면 러너의 recordRun이 회차 summary를 {error}로 대체해 이미 끝난 A·B 집계가
    // 이력에서 사라진다 — 격리는 테스트가 닿는 이 층(runVerify)에 산다(러너는 scripts/라 못 닿는다).
    const broken = { select() { throw new Error("일시 DB 오류"); } } as unknown as TestDb;
    const llm = llmMock(() => publicJson());
    const logs: string[] = [];

    const tally = await runVerify(broken, 10, { callLlm: llm.call, httpCheck: httpOk, log: (m) => logs.push(m) });

    expect(tally).toEqual(emptyPassVTally(0)); // V만 스킵 — 러너는 이 반환을 요약에 싣기만 한다
    expect(llm.calls).toHaveLength(0);
    // E-Task 3 리뷰 minor 1 갱신 근거(의식적 로그 변경): 목록화 후 스킵 범위는 "그 검증기만"이고
    // 어느 검증기의 선별이 깨졌는지 이름이 로그에 실려야 한다(둘째 검증기 등록 시 식별 불가 방지).
    expect(logs.some((l) => l.includes("실패 V 큐 선별(benchmark):"))).toBe(true); // 조용한 스킵 금지 — 로그가 검증기 이름까지 말한다
  });

  it("예산 0이면 V 큐를 아예 돌지 않는다 — auto 버킷도 손대지 않는다(0 = 끔·검수 전 배치 방지)", async () => {
    const p1 = await seedPaper();
    await db.insert(benchmarks).values({ name: "MMLU", slug: "mmlu", origin: "cwc" });
    const cardId = await seedCard("mmlu", { paperId: p1 }); // 어휘 일치 — 예산이 있었다면 즉시 승인됐을 카드

    const llm = llmMock(() => publicJson());
    const tally = await runVerify(db, 0, { callLlm: llm.call, httpCheck: httpOk });

    expect(llm.calls).toHaveLength(0);
    expect(tally).toEqual(emptyPassVTally(0));
    const [card] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, cardId));
    expect(card.status).toBe("pending"); // auto 승인도 '산출'이다 — 0이면 아무것도 안 한다
  });

  it("VERIFIER_FACTORIES 등록: 벤치마크 팩토리가 목록에 실렸다(다음 검증기의 이음새 — E-Task 3 실체화)", () => {
    // 도구 선언(WebSearch)의 핀은 위 callLlm 둘째 인자 테스트의 몫 — 여기는 등록 사실만 본다
    // (무력화 "allowedTools 제거"가 그 테스트 하나만 빨갛게 하는 경계 유지). 목록이 인스턴스가 아니라
    // 팩토리인 계약(deps 주입 — 테스트 스텁 가능)은 이 조립 호출 자체가 핀이다.
    expect(VERIFIER_FACTORIES).toHaveLength(3); // 저자 T5 + 기관 T4: 벤치마크 → 저자 → 기관(목록 순서 = 예산 우선순위)
    expect(VERIFIER_FACTORIES[0]({ httpCheck: httpOk }).name).toBe("benchmark");
    expect(VERIFIER_FACTORIES[1]({ httpCheck: httpOk }).name).toBe("author");
    expect(VERIFIER_FACTORIES[2]({ httpCheck: httpOk }).name).toBe("institution");
  });
});

describe("요약 키 계약(NoteRunSummary — 의식적 확장)", () => {
  it("요약 키: targetsV·doneV·failedV·vCreated·vFolded·vOriginPaper·vRejected·vAutoApproved·vListRejected·vUnparsed + 저자 3칸(vProfiled·vCorrected·vAmbiguous) + 기관 1칸(vPromoted) — satisfies 계약 갱신", () => {
    const tally = emptyPassVTally(3);
    expect(Object.keys(tally).sort()).toEqual([
      "doneV", "failedV", "targetsV",
      "vAmbiguous", "vAutoApproved", "vCorrected", "vCreated", "vFolded", "vListRejected",
      "vOriginPaper", "vProfiled", "vPromoted", "vRejected", "vUnparsed",
    ]);
    // 컴파일 타임 핀 — 러너(note-run.ts)의 `...vTally` 전개와 같은 형태. 키가 한쪽에서 바뀌면 tsc가
    // 여기서 터진다(satisfies — outcome→키 매핑의 원천은 verifier.ts VerifyOutcomeKind 도크(E-Task 3 승격)).
    const summary = {
      targets: 0, done: 0, failed: 0, targetsA: 0, targetsB: 0, doneA: 0, doneB: 0,
      deposited: 0, autoApplied: 0, skippedRejected: 0, skippedUnknown: 0,
      targetsD: 0, doneD: 0, failedD: 0, dCreated: 0, dUpdated: 0, dNoChange: 0,
      dUnparsed: 0, dIdentical: 0, dSkippedLocked: 0, dSectionSumMismatch: 0,
      pass: "v", model: "m", effort: "e",
      // 공급자 이중화(§6) — 러너의 `...llmCounters` 전개와 같은 자리. 이 핀이 없으면 러너 쪽
      // satisfies만 빨강이 되고(테스트 없는 파일) 계약 확장이 테스트에 안 남는다.
      llmClaude: 0, llmCodex: 0, llmFallbacks: 0,
      ...tally,
    } satisfies NoteRunSummary;
    expect(summary.targetsV).toBe(3);
  });
});

describe("passVDoneLine·passVTargetLine — 로그 진실성", () => {
  it("passVDoneLine — '검증 N종: 생성 a·접힘 b·원논문 c·거절 d·어휘 e·명부 f·실패 g'", () => {
    const t9 = {
      targetsV: 9, doneV: 7, failedV: 1,
      vCreated: 2, vFolded: 1, vOriginPaper: 1, vRejected: 1,
      vAutoApproved: 1, vListRejected: 1, vUnparsed: 1,
      vProfiled: 0, vCorrected: 0, vAmbiguous: 0,
      vPromoted: 0,
    };
    expect(passVDoneLine(t9)).toBe("검증 9종: 생성 2·접힘 1·원논문 1·거절 1·어휘 1·명부 1·실패 1·파싱실패 1");
    // 파싱 실패 0이면 그 칸이 없다 — 플랜 V-Task 5 문구 그대로 일곱 칸(스펙 §3의 여섯 칸에
    // '어휘' 칸을 더한 확장형 — 스펙 문구 갱신은 코디네이터 문서 커밋 몫).
    expect(passVDoneLine({ ...t9, targetsV: 8, doneV: 7, vUnparsed: 0 }))
      .toBe("검증 8종: 생성 2·접힘 1·원논문 1·거절 1·어휘 1·명부 1·실패 1");
    // 저자 3칸(저자 스펙 §4.6)은 각각 >0일 때만 잇는다(파싱실패 관례) — 벤치마크만 도는 회차의
    // 로그 바이트가 안 바뀐다(위 두 단언이 그 증명). 순서: 파싱실패 → 프로필 → 교정 → 모호.
    expect(passVDoneLine({ ...t9, vProfiled: 3, vCorrected: 1, vAmbiguous: 2 }))
      .toBe("검증 9종: 생성 2·접힘 1·원논문 1·거절 1·어휘 1·명부 1·실패 1·파싱실패 1·프로필 3·교정 1·모호 2");
    expect(passVDoneLine({ ...t9, vUnparsed: 0, vCorrected: 1 }))
      .toBe("검증 9종: 생성 2·접힘 1·원논문 1·거절 1·어휘 1·명부 1·실패 1·교정 1");
    // 기관 1칸(기관 스펙 §5.5) — 같은 관례(>0일 때만). 순서: 파싱실패 → 프로필 → 교정 → 모호 → 승격.
    expect(passVDoneLine({ ...t9, vUnparsed: 0, vPromoted: 2 }))
      .toBe("검증 9종: 생성 2·접힘 1·원논문 1·거절 1·어휘 1·명부 1·실패 1·승격 2");
    expect(passVDoneLine({ ...t9, vProfiled: 1, vPromoted: 2 }))
      .toBe("검증 9종: 생성 2·접힘 1·원논문 1·거절 1·어휘 1·명부 1·실패 1·파싱실패 1·프로필 1·승격 2");
  });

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
    // 카드 pending 유지·다음 회차 재선정). 실패의 로그 문법은 큐마다 한 벌(D의 '실패 kind/slug' 관례).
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
    // redirect:"follow"라 3xx가 최종 응답으로 남는 경우는 Location 없는 304/302류 — 스펙 §4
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

  it("GET·리다이렉트 추적·8초 타임아웃 시그널을 싣는다", async () => {
    let captured: RequestInit | undefined;
    vi.stubGlobal("fetch", async (_url: string | URL, init?: RequestInit) => {
      captured = init;
      return { status: 200, ok: true, body: null } as unknown as Response;
    });
    await defaultHttpCheck("https://spec.test");
    expect(captured?.method).toBe("GET");
    expect(captured?.redirect).toBe("follow");
    expect(captured?.signal).toBeInstanceOf(AbortSignal);
    expect(HTTP_CHECK_TIMEOUT_MS).toBe(8_000);
  });
});

/**
 * T9 리뷰 R2 — 종료 요청(SIGTERM)을 **종 사이마다** 본다. 라운드 1의 "예산 1씩 N번 호출"은 회귀였다:
 * 선별이 순수 읽기(created_at asc 결정론)라 top-1이 실패하면 같은 대상을 N번 태우고(벤치마크는
 * noteAttempt가 없어 카드가 pending 그대로다) 저자·기관은 attempts 상한 3이 한 배치에서 소진된다.
 * 그래서 예산은 한 번에 주고, 멈춤만 훅으로 묻는다 — 재선정 계약("다음 회차")이 그대로 산다.
 */
describe("runVerify — shouldStop 훅(종 사이 종료 요청)", () => {
  it("2종 처리 뒤 stop → 셋째는 호출도 선별도 태우지 않고 카드가 pending으로 남는다", async () => {
    const p1 = await seedPaper();
    const p2 = await seedPaper();
    const p3 = await seedPaper();
    await seedCard("bench-a", { paperId: p1, createdAt: t("2026-08-01T00:00:00Z") });
    await seedCard("bench-b", { paperId: p2, createdAt: t("2026-08-02T00:00:00Z") });
    const thirdCard = await seedCard("bench-c", { paperId: p3, createdAt: t("2026-08-03T00:00:00Z") });

    const llm = llmMock((i) => publicJson({ slug: i === 0 ? "bench-a" : "bench-b" }));
    const logs: string[] = [];
    const tally = await runVerify(db, 3, {
      callLlm: llm.call, httpCheck: httpOk, log: (m) => logs.push(m),
      shouldStop: () => llm.calls.length >= 2, // 두 종을 마친 시점부터 "종료 요청"
    });

    expect(llm.calls).toHaveLength(2);           // 셋째는 LLM을 부르지 않았다
    expect(tally.targetsV).toBe(3);              // 선별은 3종을 봤다(예산을 한 번에 줬으므로)
    expect(tally.doneV).toBe(2);                 // 처리한 것은 2종
    expect(tally.failedV + tally.vUnparsed).toBe(0);
    // 셋째 카드는 손대지 않은 그대로 — 다음 회차가 같은 규칙으로 다시 집는다(재선정 계약).
    const [card] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, thirdCard));
    expect(card.status).toBe("pending");
    expect(logs.some((l) => l.includes("종료 요청"))).toBe(true);
  });

  it("훅이 처음부터 true면 아무것도 태우지 않는다(선별조차 하지 않는다)", async () => {
    const p1 = await seedPaper();
    await seedCard("bench-a", { paperId: p1 });
    const llm = llmMock(() => publicJson({ slug: "bench-a" }));
    const tally = await runVerify(db, 3, { callLlm: llm.call, httpCheck: httpOk, shouldStop: () => true });
    expect(llm.calls).toHaveLength(0);
    expect(tally).toEqual(emptyPassVTally(0));
  });

  it("훅이 없으면 종전과 같다(기존 호출부 무변 — --once는 이 인자를 넘기지 않는다)", async () => {
    const p1 = await seedPaper();
    const p2 = await seedPaper();
    await seedCard("bench-a", { paperId: p1, createdAt: t("2026-08-01T00:00:00Z") });
    await seedCard("bench-b", { paperId: p2, createdAt: t("2026-08-02T00:00:00Z") });
    const llm = llmMock((i) => publicJson({ slug: i === 0 ? "bench-a" : "bench-b" }));
    const tally = await runVerify(db, 3, { callLlm: llm.call, httpCheck: httpOk });
    expect(llm.calls).toHaveLength(2);
    expect(tally.doneV).toBe(2);
  });
});
