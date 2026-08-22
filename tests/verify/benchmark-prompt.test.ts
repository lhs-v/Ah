// 벤치마크 검증 프롬프트(검증 라인 스펙 §4 — V-Task 3) — PGlite 실DB(buildPrompt(db, target)는 어휘·
// 로컬 증거를 **호출 직전에** 읽는 계약이라 db가 입력이다 — verifier.ts buildPrompt 도크).
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { papers, paperReferences, benchmarks } from "@/db/schema";
import { buildBenchmarkVerifyPrompt } from "@/verify/benchmark/prompt";
import type { BenchmarkTarget } from "@/verify/benchmark/select";

let db: TestDb;
beforeEach(async () => {
  db = await createTestDb();
});

/** 대상 수조립 — select 실물과 같은 형태(카드 원물 동반). */
function targetOf(slug: string, cards: { paperId: string; reason: string; quotes?: string[] }[]): BenchmarkTarget {
  return {
    slug,
    firstCreatedAt: new Date("2026-08-01T00:00:00Z"),
    matchedBenchmark: null,
    cards: cards.map((c, i) => ({
      inboxId: crypto.randomUUID(),
      paperId: c.paperId,
      slug,
      reason: c.reason,
      quotes: c.quotes ?? [],
      createdAt: new Date(`2026-08-0${(i % 8) + 1}T00:00:00Z`),
    })),
  };
}

describe("buildBenchmarkVerifyPrompt", () => {
  it("카드 발췌(최대 5)·로컬 후보(각주/참고문헌 출처 표기)·어휘 전체·출력 스키마를 싣는다", async () => {
    // 출처 논문 3편: p1=fullText(각주 URL·참고문헌), p2=pages만(fullText 없음 → pages 합류), p3=본문 없음.
    const [p1] = await db.insert(papers).values({
      title: "LLM Judge Study", status: "ready", publicationDate: "2023-05-01",
      fullText: "We evaluate on Chatbot Arena (see https://chat.lmsys.org for the live site) among others.",
    }).returning();
    const [p2] = await db.insert(papers).values({
      title: "Pages Only Paper", status: "ready", publicationDate: "2024-01-01", fullText: null,
      pages: ["intro page", "we use Chatbot Arena data from https://huggingface.co/datasets/lmsys/chatbot_arena_conversations here"],
    }).returning();
    const [p3] = await db.insert(papers).values({ title: "No Text Paper", status: "ready" }).returning();
    await db.insert(paperReferences).values([
      // 참고문헌 매칭: 명칭 토큰이 제목에 전부 → 원 논문 링크의 결정론 후보(arXiv URL).
      { paperId: p1.id, citedTitle: "Chatbot Arena: An Open Platform for Evaluating LLMs", citedArxivId: "2403.04132", citedS2Id: "s2-arena" },
      // arXiv 없는 매칭 — 제목+S2 id가 재료로 실린다(URL은 안 만든다 — 추측 URL 금지).
      { paperId: p2.id, citedTitle: "Chatbot Arena Conversations Dataset", citedArxivId: null, citedS2Id: "s2-arena-conv" },
      { paperId: p1.id, citedTitle: "Attention Is All You Need", citedArxivId: "1706.03762", citedS2Id: null }, // 무관 — 매칭 밖
    ]);
    // 어휘: active 전체(slug·name·aliases)가 실리고 merged는 빠진다.
    await db.insert(benchmarks).values([
      { name: "MMLU", slug: "mmlu", origin: "cwc", aliases: ["mmlu-5-shot"] },
      { name: "WMT14 En-De", slug: "wmt-14-en-de", origin: "promoted" },
      { name: "Dead", slug: "dead-merged", origin: "cwc", status: "merged" },
    ]);

    const target = targetOf("chatbot-arena", [
      { paperId: p1.id, reason: "reason-1", quotes: ["quote-alpha"] },
      { paperId: p2.id, reason: "reason-2", quotes: ["quote-beta"] },
      { paperId: p3.id, reason: "reason-3" },
      { paperId: p1.id, reason: "reason-4" },
      { paperId: p2.id, reason: "reason-5" },
      { paperId: p3.id, reason: "reason-6-over-cap" },
    ]);
    const { prompt, vocabSlugs } = await buildBenchmarkVerifyPrompt(db, target);

    // 후보 표기 — slug와 표시명(원문 표기 매칭용) 둘 다.
    expect(prompt).toContain("chatbot-arena");
    expect(prompt).toContain("Chatbot Arena");

    // 카드 발췌: 최대 5장 — 6번째는 실리지 않되 총량은 정직하게 표기.
    for (const r of ["reason-1", "reason-2", "reason-3", "reason-4", "reason-5"]) expect(prompt).toContain(r);
    expect(prompt).not.toContain("reason-6-over-cap");
    expect(prompt).toContain("6장"); // 카드 총수(발췌 밖 카드의 존재를 숨기지 않는다)
    expect(prompt).toContain("quote-alpha");
    expect(prompt).toContain("LLM Judge Study");
    expect(prompt).toContain("(2023)"); // 출처 논문 연도(스펙 §4 프롬프트 ①)

    // 로컬 후보 — 각주 URL(fullText·pages 양쪽)과 참고문헌 매칭, 출처 표기 동반.
    expect(prompt).toContain("https://chat.lmsys.org");
    expect(prompt).toContain("https://huggingface.co/datasets/lmsys/chatbot_arena_conversations"); // pages 합류
    expect(prompt).toContain("원문 각주");
    expect(prompt).toContain("참고문헌");
    expect(prompt).toContain("https://arxiv.org/abs/2403.04132");
    expect(prompt).toContain("Chatbot Arena Conversations Dataset");
    expect(prompt).toContain("s2-arena-conv"); // arXiv 없는 후보는 제목+S2 id가 재료
    expect(prompt).not.toContain("Attention Is All You Need"); // 매칭 밖 참고문헌은 안 싣는다

    // 어휘 전체(foldInto 후보) — active만, aliases 동반. 파서 화이트리스트와 같은 원천(반환값).
    expect(prompt).toContain("mmlu");
    expect(prompt).toContain("MMLU");
    expect(prompt).toContain("mmlu-5-shot");
    expect(prompt).toContain("wmt-14-en-de");
    expect(prompt).not.toContain("dead-merged");
    expect(vocabSlugs).toEqual(["mmlu", "wmt-14-en-de"]);

    // 출력 스키마(스펙 §4) — verdict 어휘·필드 전부.
    expect(prompt).toContain("public|origin_paper|not_found");
    for (const key of ['"verdict"', '"name"', '"slug"', '"aliases"', '"foldInto"', '"links"', '"hfId"', '"reason"'])
      expect(prompt).toContain(key);
    expect(prompt).toContain('"official|hf|github|paper"'); // links kind 어휘(SSOT 파생)
  });

  it("'로컬 후보 우선 검증·추측 URL 금지·확신 없으면 foldInto 대신 신규' 문구를 담는다", async () => {
    const [p] = await db.insert(papers).values({ title: "Bare Paper", status: "ready" }).returning();
    const target = targetOf("gsm8k", [{ paperId: p.id, reason: "r" }]);
    const { prompt } = await buildBenchmarkVerifyPrompt(db, target);

    expect(prompt).toContain("로컬 후보를 우선 검증");
    expect(prompt).toContain("추측 URL 금지");
    expect(prompt).toContain("foldInto 대신 신규");
    // 판정 근거에 출처를 남기라는 지시(스펙 §4) — 고정 헤더의 "출처"와 준동어반복이 되지 않게
    // 지시문 고유 구절로 좁힌다(리뷰 minor 2: 넓은 단언은 규칙 문장을 지워도 초록).
    expect(prompt).toContain("원문 각주/참고문헌인지 웹 확인인지");
    // GSM8K류 로컬 빈손 — 스펙 §4 "없으면 웹검색이 주가 된다" 정합 문구(플랜 V-Task 3 지침).
    expect(prompt).toContain("웹검색이 주");
  });

  it("붙임 표기 폴백 — kebab slug의 하이픈 제거 표기로도 각주 창이 열린다(TruthfulQA류)", async () => {
    // 원문 관례는 붙임 표기("TruthfulQA")인데 카드 slug는 kebab("truthful-qa") — 표시명("Truthful Qa")·
    // slug 어느 쪽도 원문에 없다. 하이픈 제거 표기(truthfulqa)가 대소문자 무시 매칭으로 창을 연다
    // (local-evidence 헤더 ⚠ "하이픈 차이는 표기를 여러 개 넘겨야만 메워진다" — 호출자 계약. 리뷰 확정 1:
    // truthful-qa·human-eval·long-bench·big-bench 부류가 실데이터에 흔하다).
    const [p] = await db.insert(papers).values({
      title: "Calibration Study", status: "ready",
      fullText: "We evaluate truthfulness on TruthfulQA (code at https://github.com/sylinrl/TruthfulQA) benchmark.",
    }).returning();
    const target = targetOf("truthful-qa", [{ paperId: p.id, reason: "r" }]);
    const { prompt } = await buildBenchmarkVerifyPrompt(db, target);
    expect(prompt).toContain("https://github.com/sylinrl/TruthfulQA");
  });

  it("어휘는 호출 직전 재독 — 같은 회차의 직전 생성이 다음 프롬프트 어휘에 실린다", async () => {
    // 순차 처리 계약(스펙 §4): wmt-14-en-de 생성 직후 wmt-2014-en-de의 프롬프트가 그 slug를 실어야
    // foldInto로 접힌다 — select 시점 스냅샷이면 같은 회차 변형이 파편 2행이 된다.
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const target = targetOf("wmt-2014-en-de", [{ paperId: p.id, reason: "r" }]);

    const before = await buildBenchmarkVerifyPrompt(db, target);
    expect(before.vocabSlugs).toEqual([]);
    expect(before.prompt).not.toContain("wmt-14-en-de");

    await db.insert(benchmarks).values({ name: "WMT14 En-De", slug: "wmt-14-en-de", origin: "promoted" });
    const after = await buildBenchmarkVerifyPrompt(db, target);
    expect(after.vocabSlugs).toEqual(["wmt-14-en-de"]);
    expect(after.prompt).toContain("wmt-14-en-de");
  });
});
