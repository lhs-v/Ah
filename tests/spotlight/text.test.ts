/**
 * 카드 재료 → 화면 문장(스펙 §5 요소 6 대상 · 7 변화 값 · 8 근거 조각) — 16종 전부의 견본을 못박는다.
 * 규칙: 숫자는 en-US 천 단위 쉼표 · 증감은 부호 포함("+445")·색 톤 · 변화는 "이전 → 이후" · 인용(메모·하이라이트)은
 * 굽은 따옴표, 60자 넘으면 말줄임 · 근거 조각 안의 논문 제목은 40자에서 말줄임.
 * 문구를 바꾸려면 이 견본을 같이 고친다(카드에는 재료만 저장하므로 잡을 다시 돌릴 필요는 없다 — 스펙 §2).
 */
import { describe, it, expect } from "vitest";
import { KIND_IDS, type KindId } from "@/spotlight/kinds";
import type { CardPayload } from "@/spotlight/types";
import { QUOTE_MAX_CHARS, REASON_TITLE_MAX_CHARS, cardChars, cardText, type CardText } from "@/spotlight/text";

const t = (kind: KindId, payload: CardPayload) => cardText({ kind, payload });
const S = (subject: string, payload: string, reason: string, delta: CardText["delta"] = null): CardText =>
  ({ subject, payload, delta, reason });

const PPO = "Proximal Policy Optimization Algorithms";
const GPT3 = "Language Models are Few-Shot Learners";
const GPT2 = "Language Models are Unsupervised Multitask Learners";
const EFFNET = "EfficientNet: Rethinking Model Scaling for Convolutional Neural Networks";
const BERT = "BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding";
const TRPO = "Trust Region Policy Optimization (TRPO)";

const SAMPLES: { kind: KindId; payload: CardPayload; want: CardText }[] = [
  { kind: "concept_merge", payload: { fromName: "Trpo", toName: TRPO, papers: 1 },
    want: S(TRPO, `Trpo → ${TRPO}`, "논문 1편에 영향") },
  { kind: "concept_rename", payload: { fromName: "Flash Attention", toName: "FlashAttention", papers: 5 },
    want: S("FlashAttention", "Flash Attention → FlashAttention", "논문 5편에 연결") },
  { kind: "concept_new", payload: { name: "Group Relative Policy Optimization", papers: 3, firstPaperTitle: "DeepSeekMath" },
    want: S("Group Relative Policy Optimization", "논문 3편에 연결", "DeepSeekMath에서 처음 나옴") },
  { kind: "definition_change", payload: { name: "Mixture of Experts", ratio: 0.42 },
    want: S("Mixture of Experts", "정의 42% 바뀜", "정의 절을 새로 씀") },
  { kind: "author_corrected", payload: { name: "Naman Goyal", papers: 8 },
    want: S("Naman Goyal", "서재 8편 다시 연결", "저자 신원을 바로잡음") },
  { kind: "institution_change", payload: { name: "Google DeepMind", detail: "재지정: DeepMind → Google DeepMind", papers: 6 },
    want: S("Google DeepMind", "재지정: DeepMind → Google DeepMind", "논문 6편에 연결") },
  { kind: "citation_surge", payload: { title: PPO, from: 31090, to: 31535, citedInLibrary: 7 },
    want: S(PPO, "31,090 → 31,535", "서재 7편이 인용", { text: "+445", tone: "up" }) },
  { kind: "citation_milestone", payload: { title: GPT3, threshold: 50000, to: 50213 },
    want: S(GPT3, "피인용 50,000 돌파", "지금 50,213회") },
  { kind: "venue_rank", payload: { title: EFFNET, line: "ImageNet #3→#1" },
    want: S(EFFNET, "ImageNet #3→#1", "외부 기록 갱신") },
  { kind: "author_profile", payload: { name: "Alec Radford", hIndexDelta: 2, newPapers: 3, enteredTop10: 1, papers: 5 },
    want: S("Alec Radford", "h-index +2 · 새 논문 3편 · 대표작 진입 1편", "서재 5편") },
  { kind: "gap", payload: { title: GPT2, citedBy: 25 },
    want: S(GPT2, "서재에 없음", "서재 25편이 인용") },
  { kind: "unopened_hub", payload: { title: GPT3, citedInLibrary: 36, citations: 63480 },
    want: S(GPT3, "아직 안 열어 봄", "서재 36편이 인용 · 피인용 63,480") },
  { kind: "author_move", payload: { name: "Jane Doe", fromInst: "Google", toInst: "OpenAI", papers: 4 },
    want: S("Jane Doe", "Google → OpenAI", "서재 4편") },
  { kind: "anchor_bridge",
    payload: { name: "Chain-of-Thought Prompting", subject: "method", anchorA: "Reasoning", anchorB: "Agents", shareA: 0.46, shareB: 0.41 },
    want: S("Chain-of-Thought Prompting", "Reasoning 46% · Agents 41%", "개념이 두 앵커에 걸침") },
  { kind: "why_note", payload: { title: BERT, note: "실측 묶음 — 사전학습 계열 비교용", addedAt: "2026-09-19T11:29:52.039Z" },
    want: S(BERT, "“실측 묶음 — 사전학습 계열 비교용”", "09-19에 담으며 적음") },
  { kind: "highlight", payload: { title: "Attention Is All You Need", quote: "Self-attention could yield more interpretable models." },
    want: S("Attention Is All You Need", "“Self-attention could yield more interpretable models.”", "내가 밑줄 친 문장") },
];

describe("cardText — 16종 견본", () => {
  it("견본이 16종 전부를 KIND_IDS 순서로 한 번씩 덮는다", () => {
    expect(SAMPLES.map((s) => s.kind)).toEqual([...KIND_IDS]);
  });
  for (const s of SAMPLES) {
    it(s.kind, () => expect(t(s.kind, s.payload)).toEqual(s.want));
  }
});

describe("cardText — 경계", () => {
  it("증감 — 하락은 부호·down · 같으면 delta 없음 · 서재 인용 0이면 다른 근거", () => {
    expect(t("citation_surge", { title: "P", from: 1200, to: 1188, citedInLibrary: 2 }))
      .toEqual(S("P", "1,200 → 1,188", "서재 2편이 인용", { text: "-12", tone: "down" }));
    expect(t("citation_surge", { title: "P", from: 5, to: 5, citedInLibrary: 1 }).delta).toBeNull();
    expect(t("citation_surge", { title: "P", from: 10, to: 20, citedInLibrary: 0 }).reason).toBe("바깥 인용이 급증");
  });

  it("천 단위 쉼표 — 근거 조각의 숫자도", () => {
    expect(t("gap", { title: "G", citedBy: 1234 }).reason).toBe("서재 1,234편이 인용");
    expect(t("concept_merge", { fromName: "a", toName: "b", papers: 12000 }).reason).toBe("논문 12,000편에 영향");
  });

  it("인용 — 공백 접기 · 60자 넘으면 말줄임 · 깨진 날짜", () => {
    expect(QUOTE_MAX_CHARS).toBe(60);
    const long = "가".repeat(61);
    expect(t("why_note", { title: "T", note: long, addedAt: "2026-09-19T11:29:52.039Z" }).payload).toBe(`“${"가".repeat(60)}…”`);
    expect(t("why_note", { title: "T", note: "가".repeat(60), addedAt: "2026-09-19T11:29:52.039Z" }).payload).toBe(`“${"가".repeat(60)}”`);
    expect(t("highlight", { title: "T", quote: "  a\n\n  b  " }).payload).toBe("“a b”");
    expect(t("why_note", { title: "T", note: "n", addedAt: "not-a-date" }).reason).toBe("담으며 적음");
  });

  it("concept_new — 첫 논문 없음 · 긴 제목은 40자에서 말줄임", () => {
    expect(REASON_TITLE_MAX_CHARS).toBe(40);
    expect(t("concept_new", { name: "N", papers: 2, firstPaperTitle: null }).reason).toBe("적재 뒤에 새로 생김");
    expect(t("concept_new", { name: "N", papers: 2, firstPaperTitle: "x".repeat(50) }).reason).toBe(`${"x".repeat(40)}…에서 처음 나옴`);
  });

  it("author_profile — 0·null은 빼고, 전부 없으면 '프로필 갱신' · h-index 하락은 부호", () => {
    expect(t("author_profile", { name: "A", hIndexDelta: null, newPapers: 0, enteredTop10: 0, papers: 3 }).payload).toBe("프로필 갱신");
    expect(t("author_profile", { name: "A", hIndexDelta: 0, newPapers: 2, enteredTop10: 0, papers: 3 }).payload).toBe("새 논문 2편");
    expect(t("author_profile", { name: "A", hIndexDelta: -1, newPapers: 0, enteredTop10: 0, papers: 3 }).payload).toBe("h-index -1");
  });

  it("unopened_hub — 피인용 모름 · anchor_bridge — 논문 대상", () => {
    expect(t("unopened_hub", { title: "U", citedInLibrary: 4, citations: null }).reason).toBe("서재 4편이 인용");
    expect(t("anchor_bridge", { name: "P", subject: "paper", anchorA: "A", anchorB: "B", shareA: 0.5, shareB: 0.45 }))
      .toEqual(S("P", "A 50% · B 45%", "논문이 두 앵커에 걸침"));
  });
});

describe("cardChars — 장당 시간 재료(대상 + 변화 값 + 증감 + 근거)", () => {
  it("글자 수 합 · delta 없으면 0으로 센다", () => {
    expect(cardChars(S("abc", "1 → 2", "서재 7편", { text: "+1", tone: "up" }))).toBe(3 + 5 + 2 + 5);
    expect(cardChars(S("abc", "1 → 2", "서재 7편"))).toBe(3 + 5 + 5);
  });
  it("견본 — 인용 급증 PPO = 39 + 15 + 4 + 9", () => {
    expect(cardChars(t("citation_surge", SAMPLES[6].payload))).toBe(67);
  });
});
