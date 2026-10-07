/**
 * 카드 재료 → 화면 문장(스펙 §5 요소 6 대상 · 7 변화 값 · 8 근거 조각) — 20종 전부의 견본을 못박는다.
 * 규칙: 숫자는 en-US 천 단위 쉼표 · 증감은 부호 포함("+445")·색 톤 · 변화는 "이전 → 이후" · 인용(메모·하이라이트)은
 * 굽은 따옴표, 60자 넘으면 말줄임 · 근거 조각 안의 논문 제목은 40자에서 말줄임 · 날짜는 연도 포함(YYYY-MM-DD) ·
 * 근거 조각은 "왜 눈여겨볼 만한가"의 단서이고 종류 낱말을 되풀이하지 않는다 — 단서가 없으면 빈 문자열(R40·R41).
 * 문구를 바꾸려면 이 견본을 같이 고친다(카드에는 재료만 저장하므로 잡을 다시 돌릴 필요는 없다 — 스펙 §2).
 */
import { describe, it, expect } from "vitest";
import { KIND_IDS, KIND_META, type KindId } from "@/spotlight/kinds";
import type { CardPayload } from "@/spotlight/types";
import {
  QUOTE_MAX_CHARS, REASON_TITLE_MAX_CHARS, SUBJECT_UNITS_MAX, cardChars, cardText, citationPeriod, readingUnits, type CardText,
} from "@/spotlight/text";
import { DWELL_MAX_MS, dwellMs } from "@/spotlight/select";

const t = (kind: KindId, payload: CardPayload) => cardText({ kind, payload });
const S = (subject: string, payload: string, reason: string, delta: CardText["delta"] = null): CardText =>
  ({ subject, payload, delta, reason });

const PPO = "Proximal Policy Optimization Algorithms";
const GPT3 = "Language Models are Few-Shot Learners";
const GPT2 = "Language Models are Unsupervised Multitask Learners";
const EFFNET = "EfficientNet: Rethinking Model Scaling for Convolutional Neural Networks";
const BERT = "BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding";
const TRPO = "Trust Region Policy Optimization (TRPO)";
/** 기간 기록이 없는 인용 급증·기록 갱신(fromAt 없음 — 기간을 지어내지 않는다). 날짜는 한낮(UTC) 견본. */
const TO_AT = "2026-10-01T12:00:00.000Z";
const NO_PERIOD = { fromAt: null, toAt: TO_AT };
const surge = (p: { from: number; to: number; citedInLibrary: number; fromAt?: string | null; toAt?: string }) =>
  ({ title: "P", fromAt: null, toAt: TO_AT, ...p });

const SAMPLES: { kind: KindId; payload: CardPayload; want: CardText }[] = [
  { kind: "concept_merge", payload: { fromName: "Trpo", toName: TRPO, papers: 1 },
    want: S(TRPO, "“Trpo” 흡수", "논문 1편에 영향") },
  { kind: "concept_rename", payload: { fromName: "Flash Attention", toName: "FlashAttention", papers: 5 },
    want: S("FlashAttention", "이전 이름 “Flash Attention”", "논문 5편에 연결") },
  { kind: "concept_new", payload: { name: "Group Relative Policy Optimization", papers: 3, firstPaperTitle: "DeepSeekMath" },
    want: S("Group Relative Policy Optimization", "논문 3편에 연결", "DeepSeekMath에서 처음 나옴") },
  { kind: "definition_change", payload: { name: "Mixture of Experts", ratio: 0.42, papers: 12 },
    want: S("Mixture of Experts", "정의 42% 바뀜", "논문 12편에 연결") },
  { kind: "author_corrected", payload: { name: "Naman Goyal", papers: 8, overlapK: 3, overlapN: 4 },
    want: S("Naman Goyal", "서재 8편 다시 연결", "겹친 논문 3/4편으로 확인") },
  { kind: "institution_change", payload: { name: "Google DeepMind", fromName: "DeepMind", fromOthers: 0, papers: 6 },
    want: S("Google DeepMind", "“DeepMind”에서 옮김", "논문 6편에 연결") },
  { kind: "citation_verified", payload: { confirmed: 5, rejected: 2, sampleTitle: GPT3, citedPapers: 4 },
    want: S("LLM이 확인한 인용", "7건(아님 2건)", `${GPT3} 외 3편의 피인용`) },
  // 기간(fromAt~toAt)은 아래 "기간" 묶음이 본다 — 견본은 기록이 없는 옛 이벤트 꼴(fromAt null)
  { kind: "citation_surge", payload: { title: PPO, from: 31090, to: 31535, citedInLibrary: 7, ...NO_PERIOD },
    want: S(PPO, "31,090 → 31,535", "서재 7편이 인용", { text: "+445", tone: "up" }) },
  { kind: "citation_milestone", payload: { title: GPT3, threshold: 50000, to: 50213, ...NO_PERIOD },
    want: S(GPT3, "피인용 50,000 돌파", "지금 50,213회") },
  { kind: "venue_rank", payload: { title: EFFNET, line: "ImageNet #3 → #1", citedInLibrary: 2 },
    want: S(EFFNET, "ImageNet #3 → #1", "서재 2편이 인용") },
  { kind: "author_profile", payload: { name: "Alec Radford", hIndexDelta: 2, newPapers: 3, enteredTop10: 1, papers: 5 },
    want: S("Alec Radford", "h-index +2 · 새 논문 3편 · 대표작 진입 1편", "서재 5편") },
  { kind: "gap", payload: { title: GPT2, citedBy: 25 },
    want: S(GPT2, "서재 25편이 인용", "서재에 없는 논문") },
  // 방문 기록이 비어 있어도 거짓이 되지 않는 말만(R46) — "안 열어 봄"이 아니라 "방문 기록 없음"
  { kind: "unopened_hub", payload: { title: GPT3, citedInLibrary: 36, citations: 63480 },
    want: S(GPT3, "서재 36편이 인용", "방문 기록 없음 · 피인용 63,480") },
  { kind: "author_move", payload: { name: "Jane Doe", fromInst: "Google", toInst: "OpenAI", papers: 4, year: "2023" },
    want: S("Jane Doe", "Google → OpenAI", "2023년 이동 · 서재 4편") },
  { kind: "anchor_bridge",
    payload: { name: "Chain-of-Thought Prompting", subject: "method", anchorA: "Reasoning", anchorB: "Agents", shareA: 0.46, shareB: 0.41, papers: 9 },
    want: S("Chain-of-Thought Prompting", "Reasoning 46% · Agents 41%", "논문 9편에 연결") },
  // 날짜는 로컬 부품 — 한낮(UTC) 견본이라 UTC−11~+12 어느 기계에서도 같은 날이다
  { kind: "why_note", payload: { title: BERT, note: "실측 묶음 — 사전학습 계열 비교용", addedAt: "2026-09-19T11:29:52.039Z" },
    want: S(BERT, "“실측 묶음 — 사전학습 계열 비교용”", "2026-09-19에 담은 논문") },
  { kind: "highlight",
    payload: { title: "Attention Is All You Need", quote: "Self-attention could yield more interpretable models.", at: "2026-09-21T11:30:00.000Z" },
    want: S("Attention Is All You Need", "“Self-attention could yield more interpretable models.”", "2026-09-21에 밑줄") },
  // 읽을 거리(10-07) — 변화 값 자리에 문장(화면이 2줄로 접는다), 근거는 원문 인용 + 쪽 / 의도 + 영향력 / 리더보드 크기. 실측 꼴(LDM·ULMFiT·MMLU).
  { kind: "paper_claim",
    payload: { title: "High-Resolution Image Synthesis with Latent Diffusion Models", summary: "Diffusion model(DM)이 pixel space에서 직접 학습·추론되어 비용이 큰 문제를 latent space의 LDM으로 해결한 논문이다.",
      quote: "To enable DM training on limited computational resources while retaining their quality and flexibility, we apply them in the latent space of powerful pretrained autoencoders.", page: 1 },
    want: S("High-Resolution Image Synthesis with Latent Diffusion Models",
      "Diffusion model(DM)이 pixel space에서 직접 학습·추론되어 비용이 큰 문제를 latent space의 LDM으로 해결한 논문이다.",
      "“To enable DM training on limited computational resources while retaining their quality and flexibility, we apply them in the latent space of powerful pretrained autoencoders.” · 원문 p.1") },
  { kind: "paper_reception",
    payload: { title: "Universal Language Model Fine-tuning for Text Classification", citingTitle: "Deep neural network models to automate incident triage",
      intent: "methodology", text: "They used traditional machine learning models along with a transfer learning approach, called ULMFiT, to classify incident reports.", influential: true },
    want: S("Universal Language Model Fine-tuning for Text Classification",
      "Deep neural network models to automate incident triage — “They used traditional machine learning models along with a transfer learning approach, called ULMFiT, to classify incident reports.”",
      "방법 · 영향력 있는 인용") },
  { kind: "bench_contrast",
    payload: { dataset: "MMLU", task: "World Knowledge", metric: "Accuracy", slug: "mmlu",
      a: { title: "GPT-4 Technical Report", paperId: "a", value: "86.4", rank: 3 }, b: { title: GPT3, paperId: "b", value: "43.9", rank: 148 }, total: 199 },
    want: S("MMLU · Accuracy · World Knowledge", `GPT-4 Technical Report #3 (86.4) vs ${GPT3} #148 (43.9)`, "같은 리더보드 199개 항목 중") },
];

/** 종류의 견본 재료 — 번호(SAMPLES[i])로 집으면 종류를 더할 때마다 다른 견본을 가리킨다. */
const sampleOf = (kind: KindId): CardPayload => SAMPLES.find((s) => s.kind === kind)!.payload;

describe("cardText — 20종 견본", () => {
  it("견본이 20종 전부를 KIND_IDS 순서로 한 번씩 덮는다", () => {
    expect(SAMPLES.map((s) => s.kind)).toEqual([...KIND_IDS]);
  });
  for (const s of SAMPLES) {
    it(s.kind, () => expect(t(s.kind, s.payload)).toEqual(s.want));
  }
});

describe("cardText — 경계", () => {
  it("증감 — 하락은 부호·down · 같으면 delta 없음", () => {
    expect(t("citation_surge", surge({ from: 1200, to: 1188, citedInLibrary: 2 })))
      .toEqual(S("P", "1,200 → 1,188", "서재 2편이 인용", { text: "-12", tone: "down" }));
    expect(t("citation_surge", surge({ from: 5, to: 5, citedInLibrary: 1 })).delta).toBeNull();
  });

  it("citation_surge — 서재 인용 0이면 증가율(소수 1자리, 천 단위 쉼표) · 출발 0·증가 아님이면 빈 근거", () => {
    expect(t("citation_surge", surge({ from: 20, to: 10, citedInLibrary: 0 })).reason).toBe("");
    expect(t("citation_surge", surge({ from: 20, to: 20, citedInLibrary: 0 })).reason).toBe("");
    expect(t("citation_surge", surge({ from: 10, to: 20, citedInLibrary: 0 })).reason).toBe("+100.0% 증가");
    expect(t("citation_surge", surge({ from: 31090, to: 31535, citedInLibrary: 0 })).reason).toBe("+1.4% 증가");
    expect(t("citation_surge", surge({ from: 3, to: 4, citedInLibrary: 0 })).reason).toBe("+33.3% 증가");
    expect(t("citation_surge", surge({ from: 100, to: 12345, citedInLibrary: 0 })).reason).toBe("+12,245.0% 증가");
    expect(t("citation_surge", surge({ from: 0, to: 20, citedInLibrary: 0 })).reason).toBe("");
  });

  it("읽을 거리 — 쪽이 없으면 인용만 · 의도가 셋 밖(null·other)이면 낱말 없음 · task가 dataset과 같으면 되풀이하지 않음 · total 없으면 빈 근거", () => {
    const claim = sampleOf("paper_claim") as CardPayload<"paper_claim">;
    expect(t("paper_claim", { ...claim, page: null }).reason).toBe(`“${claim.quote}”`);
    expect(t("paper_claim", { ...claim, summary: "  두 줄\n요약  " }).payload).toBe("두 줄 요약"); // 공백만 접는다 — 자르지 않는다(수집기가 잘랐다)
    const rec = sampleOf("paper_reception") as CardPayload<"paper_reception">;
    expect(t("paper_reception", { ...rec, intent: null, influential: false }).reason).toBe("");
    expect(t("paper_reception", { ...rec, intent: "other", influential: true }).reason).toBe("영향력 있는 인용");
    expect(t("paper_reception", { ...rec, intent: "background", influential: false }).reason).toBe("배경");
    expect(t("paper_reception", { ...rec, intent: "result", influential: false }).reason).toBe("결과");
    const bench = sampleOf("bench_contrast") as CardPayload<"bench_contrast">;
    expect(t("bench_contrast", { ...bench, task: "MMLU" }).subject).toBe("MMLU · Accuracy");
    expect(t("bench_contrast", { ...bench, task: "" }).subject).toBe("MMLU · Accuracy");
    expect(t("bench_contrast", { ...bench, total: null }).reason).toBe("");
    // 값은 원문 그대로(단위·방향을 해석하지 않는다) — 낮을수록 좋은 지표도 rank가 말한다
    expect(t("bench_contrast", { ...bench, a: { ...bench.a, value: "3.60" }, b: { ...bench.b, value: "12.1" } }).payload).toContain("#3 (3.60) vs");
    expect(t("bench_contrast", bench).delta).toBeNull();
  });

  it("근거 조각은 종류 낱말(KIND_META.label)을 되풀이하지 않는다 — 20종 견본 전부", () => {
    for (const s of SAMPLES) expect(s.want.reason.includes(KIND_META[s.kind].label)).toBe(false);
  });

  it("병합·개명의 변화 값은 바뀌기 전 쪽만 — 대상(지금 이름)을 되풀이하지 않는다(실측: 'Masked Language Model → Masked Language Modeling')", () => {
    const merge = t("concept_merge", { fromName: "Masked Language Model", toName: "Masked Language Modeling", papers: 3 });
    expect(merge.subject).toBe("Masked Language Modeling");
    expect(merge.payload).toBe("“Masked Language Model” 흡수");
    const rename = t("concept_rename", { fromName: "Self Attention", toName: "Self-Attention", papers: 2 });
    expect(rename.payload).toBe("이전 이름 “Self Attention”");
    // 이름에 공백·줄바꿈이 섞여도 한 줄(따옴표 인용과 같은 접기)
    expect(t("concept_rename", { fromName: " Flash\n Attention ", toName: "FlashAttention", papers: 1 }).payload).toBe("이전 이름 “Flash Attention”");
    for (const s of SAMPLES.filter((x) => x.kind === "concept_merge" || x.kind === "concept_rename")) {
      expect(s.want.payload.includes(s.want.subject)).toBe(false);
    }
  });

  it("why_note — 날짜는 논문을 담은 날이다(메모는 나중에 붙을 수 있다) — '적음'이라고 단정하지 않는다", () => {
    const r = t("why_note", { title: "T", note: "n", addedAt: "2026-09-19T11:29:52.039Z" }).reason;
    expect(r).toBe("2026-09-19에 담은 논문");
    expect(r).not.toContain("적음");
  });

  it("institution_change — 변화 값은 옮겨 온 쪽만(대상 = 옮겨 간 기관을 되풀이하지 않는다) · 여럿이면 '외 N곳'", () => {
    const one = t("institution_change", { name: "Beta Univ", fromName: "Alpha Lab", fromOthers: 0, papers: 1 });
    expect(one).toEqual(S("Beta Univ", "“Alpha Lab”에서 옮김", "논문 1편에 연결"));
    expect(one.payload.includes(one.subject)).toBe(false);
    expect(t("institution_change", { name: "Beta Univ", fromName: "Alpha Lab", fromOthers: 2, papers: 1 }).payload)
      .toBe("“Alpha Lab” 외 2곳에서 옮김");
  });

  it("수집 후보(gap) — 훅은 서재가 가리키는 수(변화 값), 근거는 서재에 없다는 사실", () => {
    expect(t("gap", { title: "G", citedBy: 25 })).toEqual(S("G", "서재 25편이 인용", "서재에 없는 논문"));
  });

  it("천 단위 쉼표 — 근거 조각의 숫자도", () => {
    expect(t("gap", { title: "G", citedBy: 1234 }).payload).toBe("서재 1,234편이 인용");
    expect(t("concept_merge", { fromName: "a", toName: "b", papers: 12000 }).reason).toBe("논문 12,000편에 영향");
  });

  it("인용 — 공백 접기 · 60자 넘으면 말줄임 · 깨진 날짜", () => {
    expect(QUOTE_MAX_CHARS).toBe(60);
    const long = "가".repeat(61);
    expect(t("why_note", { title: "T", note: long, addedAt: "2026-09-19T11:29:52.039Z" }).payload).toBe(`“${"가".repeat(60)}…”`);
    expect(t("why_note", { title: "T", note: "가".repeat(60), addedAt: "2026-09-19T11:29:52.039Z" }).payload).toBe(`“${"가".repeat(60)}”`);
    expect(t("highlight", { title: "T", quote: "  a\n\n  b  ", at: "2026-09-21T11:30:00.000Z" }).payload).toBe("“a b”");
    expect(t("why_note", { title: "T", note: "n", addedAt: "not-a-date" }).reason).toBe(""); // 날짜를 모르면 지어내지 않는다
  });

  it("날짜 — 연도 포함(YYYY-MM-DD, 로컬) · highlight의 깨진 날짜는 빈 근거", () => {
    const local = new Date(2025, 0, 3, 9, 0); // 로컬 2025-01-03 09:00 — 기계 시간대와 무관
    expect(t("why_note", { title: "T", note: "n", addedAt: local.toISOString() }).reason).toBe("2025-01-03에 담은 논문");
    expect(t("highlight", { title: "T", quote: "q", at: local.toISOString() }).reason).toBe("2025-01-03에 밑줄");
    expect(t("highlight", { title: "T", quote: "q", at: "not-a-date" }).reason).toBe("");
  });

  it("definition_change — 연결 논문 수 · author_corrected — 겹침 k/n이 둘 다 있을 때만", () => {
    expect(t("definition_change", { name: "D", ratio: 0.3, papers: 1234 }).reason).toBe("논문 1,234편에 연결");
    expect(t("author_corrected", { name: "A", papers: 2, overlapK: 0, overlapN: 3 }).reason).toBe("겹친 논문 0/3편으로 확인");
    expect(t("author_corrected", { name: "A", papers: 2, overlapK: null, overlapN: null }).reason).toBe("외부 프로필과 다시 맞춤");
    expect(t("author_corrected", { name: "A", papers: 2, overlapK: 2, overlapN: null }).reason).toBe("외부 프로필과 다시 맞춤");
    expect(t("author_corrected", { name: "A", papers: 2, overlapK: null, overlapN: 5 }).reason).toBe("외부 프로필과 다시 맞춤");
  });

  it("venue_rank — 서재 인용 0이면 빈 근거", () => {
    expect(t("venue_rank", { title: "V", line: "#3 → #1", citedInLibrary: 1500 }).reason).toBe("서재 1,500편이 인용");
    expect(t("venue_rank", { title: "V", line: "#3 → #1", citedInLibrary: 0 }).reason).toBe("");
  });

  it("venue_rank — 원천이 LLM(byLlm)이면 근거 앞에 'LLM 확인'(자동 표지가 없는 갈래라 이 낱말이 말한다) · 서재 인용 0이면 그것만", () => {
    const line = "ICML 2023 게재 확인";
    expect(t("venue_rank", { title: "V", line, citedInLibrary: 3, byLlm: true })).toEqual(S("V", line, "LLM 확인 · 서재 3편이 인용"));
    expect(t("venue_rank", { title: "V", line, citedInLibrary: 0, byLlm: true }).reason).toBe("LLM 확인");
  });

  it("citation_verified — 대상은 목적지(선택 목록) 이름 · 한쪽뿐이면 '모두' · 제목 없으면 빈 근거 · 하나뿐이면 '외' 없음", () => {
    const v = (confirmed: number, rejected: number, sampleTitle: string | null = "P", citedPapers = 1) =>
      t("citation_verified", { confirmed, rejected, sampleTitle, citedPapers });
    expect(v(3, 0)).toEqual(S("LLM이 확인한 인용", "3건 모두 맞음", "P의 피인용"));
    expect(v(0, 2).payload).toBe("2건 모두 아님");
    expect(v(1200, 34).payload).toBe("1,234건(아님 34건)");
    expect(v(1, 1, null, 2).reason).toBe(""); // 대표 제목이 없으면 지어내지 않는다
    expect(v(1, 0, "가".repeat(41), 3).reason).toBe(`${"가".repeat(40)}… 외 2편의 피인용`);
  });

  it("concept_new — 첫 논문 없으면 빈 근거 · 긴 제목은 40자에서 말줄임", () => {
    expect(REASON_TITLE_MAX_CHARS).toBe(40);
    expect(t("concept_new", { name: "N", papers: 2, firstPaperTitle: null }).reason).toBe("");
    expect(t("concept_new", { name: "N", papers: 2, firstPaperTitle: "x".repeat(50) }).reason).toBe(`${"x".repeat(40)}…에서 처음 나옴`);
  });

  it("author_profile — 0·null은 빼고, 전부 없으면 '프로필 갱신' · h-index 하락은 부호", () => {
    expect(t("author_profile", { name: "A", hIndexDelta: null, newPapers: 0, enteredTop10: 0, papers: 3 }).payload).toBe("프로필 갱신");
    expect(t("author_profile", { name: "A", hIndexDelta: 0, newPapers: 2, enteredTop10: 0, papers: 3 }).payload).toBe("새 논문 2편");
    expect(t("author_profile", { name: "A", hIndexDelta: -1, newPapers: 0, enteredTop10: 0, papers: 3 }).payload).toBe("h-index -1");
  });

  it("unopened_hub — 피인용 모름이면 '방문 기록 없음'만", () => {
    expect(t("unopened_hub", { title: "U", citedInLibrary: 4, citations: null })).toEqual(S("U", "서재 4편이 인용", "방문 기록 없음"));
  });

  it("author_move — 현재 소속 꼬리(연도 없음)면 서재 편수만", () => {
    expect(t("author_move", { name: "A", fromInst: "X", toInst: "Y", papers: 1234, year: null }).reason).toBe("서재 1,234편");
  });

  it("anchor_bridge — 논문 대상: 비중은 유사도 비율이라 퍼센트 없이 'A · B 사이' · 서재 인용 수(0이면 빈 근거)", () => {
    expect(t("anchor_bridge", { name: "P", subject: "paper", anchorA: "A", anchorB: "B", shareA: 0.5, shareB: 0.45, papers: 3 }))
      .toEqual(S("P", "A · B 사이", "서재 3편이 인용"));
    expect(t("anchor_bridge", { name: "P", subject: "paper", anchorA: "A", anchorB: "B", shareA: 0.5, shareB: 0.45, papers: 0 }))
      .toEqual(S("P", "A · B 사이", ""));
  });
});

describe("readingUnits — 한글 환산 읽기 단위(한국어 초당 6자 = 영어 초당 3낱말)", () => {
  it("한글·한자·가나 1자 = 1 · 라틴 문자·숫자 토큰 하나 = 2 · 기호·공백 = 0", () => {
    expect(readingUnits("가나다")).toBe(3);
    expect(readingUnits("漢字かなカナ")).toBe(6);
    expect(readingUnits("Attention Is All You Need")).toBe(10);
    expect(readingUnits("“” → · # — +")).toBe(0);
    expect(readingUnits("")).toBe(0);
  });
  it("토큰 안의 하이픈·쉼표·마침표·아포스트로피는 한 낱말(Pre-training · 31,090 · 12.3 · don't · 2026-09-19)", () => {
    expect(readingUnits("Pre-training")).toBe(2);
    expect(readingUnits("31,090 → 31,535")).toBe(4);
    expect(readingUnits("+12.3%")).toBe(2);
    expect(readingUnits("don't")).toBe(2);
    expect(readingUnits("2026-09-19에 담은 논문")).toBe(2 + 1 + 2 + 2);
    expect(readingUnits("서재 7편이 인용")).toBe(2 + 2 + 2 + 2);
    expect(readingUnits("β-VAE")).toBe(2);
  });
});

describe("인용 급증·기록 갱신 — 기간(이전 값을 읽은 시각 fromAt ~ 새 값의 시각 toAt)", () => {
  const FROM = "2026-09-24T12:00:00.000Z"; // 한낮(UTC) — UTC−11~+12 어느 기계에서도 같은 로컬 날짜
  it("citationPeriod — 로컬 날짜 차(같은 날은 0 = 당일) + 범위. 같은 해 MM-DD · 해가 다르면 YY-MM-DD · 같은 날은 한 날짜", () => {
    expect(citationPeriod(FROM, TO_AT)).toEqual({ days: 7, range: "09-24~10-01" });
    expect(citationPeriod("2026-12-28T12:00:00.000Z", "2027-01-04T12:00:00.000Z")).toEqual({ days: 7, range: "26-12-28~27-01-04" });
    expect(citationPeriod("2026-10-01T11:00:00.000Z", "2026-10-01T11:30:00.000Z")).toEqual({ days: 0, range: "10-01" });
    expect(citationPeriod("2026-09-30T12:00:00.000Z", TO_AT)).toEqual({ days: 1, range: "09-30~10-01" });
  });
  it("citationPeriod — 기록이 없거나 깨졌거나 거꾸로면 null(기간을 지어내지 않는다)", () => {
    expect(citationPeriod(null, TO_AT)).toBeNull();
    expect(citationPeriod(undefined, undefined)).toBeNull(); // 필드가 생기기 전에 저장된 카드 재료
    expect(citationPeriod("not a date", TO_AT)).toBeNull();
    expect(citationPeriod(TO_AT, FROM)).toBeNull();
  });

  it("citation_surge — 기간이 앞에: 'N일 사이(MM-DD~MM-DD) · 서재 M편이 인용' / 서재 인용 0이면 증가율 / 단서가 없으면 기간만", () => {
    expect(t("citation_surge", surge({ from: 31090, to: 31535, citedInLibrary: 7, fromAt: FROM })).reason)
      .toBe("7일 사이(09-24~10-01) · 서재 7편이 인용");
    expect(t("citation_surge", surge({ from: 31090, to: 31535, citedInLibrary: 0, fromAt: FROM })).reason)
      .toBe("7일 사이(09-24~10-01) · +1.4% 증가");
    expect(t("citation_surge", surge({ from: 0, to: 150, citedInLibrary: 0, fromAt: FROM })).reason).toBe("7일 사이(09-24~10-01)");
  });
  it("citation_surge — 같은 날이면 당일 · 해를 넘기면 YY-MM-DD · fromAt이 없으면 지금 문구 그대로", () => {
    expect(t("citation_surge", surge({
      from: 100, to: 300, citedInLibrary: 2, fromAt: "2026-10-01T11:00:00.000Z", toAt: "2026-10-01T11:30:00.000Z",
    })).reason).toBe("당일(10-01) · 서재 2편이 인용");
    expect(t("citation_surge", surge({
      from: 100, to: 300, citedInLibrary: 2, fromAt: "2026-12-28T12:00:00.000Z", toAt: "2027-01-04T12:00:00.000Z",
    })).reason).toBe("7일 사이(26-12-28~27-01-04) · 서재 2편이 인용");
    expect(t("citation_surge", surge({ from: 100, to: 300, citedInLibrary: 2 })).reason).toBe("서재 2편이 인용");
    // 변화 값·증감은 기간과 무관하다
    expect(t("citation_surge", surge({ from: 100, to: 300, citedInLibrary: 2, fromAt: FROM })).payload).toBe("100 → 300");
  });

  it("citation_milestone — fromAt이 있으면 'N일 사이 · ' 를 앞에, 없으면 그대로", () => {
    expect(t("citation_milestone", { title: GPT3, threshold: 50000, to: 50213, fromAt: FROM, toAt: TO_AT }).reason)
      .toBe("7일 사이 · 지금 50,213회");
    expect(t("citation_milestone", { title: GPT3, threshold: 50000, to: 50213, ...NO_PERIOD }).reason).toBe("지금 50,213회");
  });

  it("citation_milestone — 같은 날이면 '당일 · '", () => {
    expect(t("citation_milestone", { title: GPT3, threshold: 50000, to: 50213, fromAt: "2026-10-01T11:00:00.000Z", toAt: "2026-10-01T11:30:00.000Z" }).reason)
      .toBe("당일 · 지금 50,213회");
  });

  it("장당 시간은 늘어난 근거 조각을 그대로 센다", () => {
    const plainSurge = t("citation_surge", surge({ from: 31090, to: 31535, citedInLibrary: 7 }));
    const withPeriod = t("citation_surge", surge({ from: 31090, to: 31535, citedInLibrary: 7, fromAt: FROM }));
    expect(cardChars(withPeriod) - cardChars(plainSurge)).toBe(readingUnits("7일 사이(09-24~10-01) · "));
  });
});

describe("cardChars — 장당 시간 재료(대상 + 변화 값 + 증감 + 근거, 한글 환산 단위)", () => {
  it("네 칸 단위 합 · delta 없으면 0 · 빈 근거 조각은 0", () => {
    expect(cardChars(S("abc", "1 → 2", "서재 7편", { text: "+1", tone: "up" }))).toBe(2 + 4 + 2 + 5);
    expect(cardChars(S("abc", "1 → 2", "서재 7편"))).toBe(2 + 4 + 5);
    expect(cardChars(S("abc", "1 → 2", ""))).toBe(2 + 4);
  });
  it(`대상은 화면에 2줄까지만 보여 SUBJECT_UNITS_MAX(${SUBJECT_UNITS_MAX})에서 자른다 — 변화 값·근거는 자르지 않는다`, () => {
    expect(SUBJECT_UNITS_MAX).toBe(40);
    const long = Array.from({ length: 30 }, (_, i) => `word${i}`).join(" "); // 30낱말 = 60단위
    expect(cardChars(S(long, "", ""))).toBe(SUBJECT_UNITS_MAX);
    expect(cardChars(S(long, "가".repeat(10), ""))).toBe(SUBJECT_UNITS_MAX + 10);
    expect(cardChars(S("가".repeat(50), "", ""))).toBe(SUBJECT_UNITS_MAX);
  });
  it("견본 — 인용 급증 PPO = 8 + 4 + 2 + 8", () => {
    expect(cardChars(t("citation_surge", sampleOf("citation_surge")))).toBe(22);
  });
  // 읽을 거리(요약·인용 문장이 재료)는 변화 카드와 달리 길게 머무는 것이 맞다 — 아래 두 검사는 변화 카드(네 갈래)만 본다.
  const isChange = (kind: KindId) => KIND_META[kind].family !== "reading";
  it("영어 제목 변화 카드는 6~9초대 — 영어 제목 글자 수를 한국어 속도로 세어 늘 상한(12초)에 닿던 것을 바로잡는다", () => {
    const english = SAMPLES.filter((s) => isChange(s.kind) && /^[A-Za-z]/.test(s.want.subject));
    expect(english.length).toBeGreaterThanOrEqual(10);
    for (const s of english) {
      const ms = dwellMs(cardChars(s.want));
      expect({ kind: s.kind, ok: ms >= 6000 && ms < 10000 }).toEqual({ kind: s.kind, ok: true });
    }
    // 실측 꼴: 제목 글자 수(코드 포인트)로 세면 PPO 인용 급증은 67자 → 상한 12초였다
    expect(dwellMs(cardChars(t("citation_surge", sampleOf("citation_surge"))))).toBe(6000);
  });
  it("긴 한국어 메모 카드는 영어 제목 카드보다 길게 머문다", () => {
    const memo = t("why_note", { title: BERT, note: "사전학습 계열 비교용으로 담았고 다음 주 세미나에서 인코더 쪽 근거로 다시 읽을 것", addedAt: "2026-09-19T11:29:52.039Z" });
    const memoMs = dwellMs(cardChars(memo));
    const englishMax = Math.max(...SAMPLES.filter((s) => isChange(s.kind) && /^[A-Za-z]/.test(s.want.subject) && s.kind !== "why_note")
      .map((s) => dwellMs(cardChars(s.want))));
    expect(memoMs).toBeGreaterThan(englishMax);
    expect(memoMs).toBeGreaterThanOrEqual(10000);
  });
  it("읽을 거리는 요약·인용까지 세어 변화 카드보다 길게 머문다 — 상한(12초)은 그대로(넘치면 상한)", () => {
    const changeMax = Math.max(...SAMPLES.filter((s) => isChange(s.kind)).map((s) => dwellMs(cardChars(s.want))));
    for (const kind of ["paper_claim", "paper_reception"] as const) {
      expect(dwellMs(cardChars(t(kind, sampleOf(kind))))).toBe(DWELL_MAX_MS); // 160자 요약·120자 인용 → 상한
    }
    expect(dwellMs(cardChars(t("bench_contrast", sampleOf("bench_contrast"))))).toBeGreaterThan(changeMax);
  });
});
