/**
 * 노트 언어 검사(src/notes/language.ts) — 설명 문장은 한국어(prompts.ts). 2026-11-26 실측: codex(gpt-6-astra) 노트 359편 중 29편이
 * 일부 절(또는 전부)을 일본어·중국어로 썼다 — 그대로 저장되어 논문 페이지에 보였다(사용자 "정리 노트 요약 2편은 다시 해주고").
 */
import { describe, it, expect } from "vitest";
import { nonKoreanSections } from "@/notes/language";

const KO = "Nemotron 3는 agentic AI의 accuracy와 inference efficiency를 함께 높이기 위한 Nano·Super·Ultra 모델군이다.";
// 실제로 저장됐던 꼴(01cf1869 요약 · cd027415 배경 · 19efd0bf 실험 — 앞부분)
const ZH = "1 € filter 針對 interactive systems 的 noisy input，透過依 speed 調整的 first-order low-pass filter，在 jitter 與 lag 之間取得平衡。它只需要兩個直觀參數。";
const ZH2 = "MLLMs 已能处理 video understanding，但随视频长度增加，visual token 数量持续增长，带来 computation 与 memory 的压力。";
const JA_MIXED = "평가 설정을 정리한다. ### Evaluation protocol PoseはDIP-IMUのtest splitとTotalCaptureで評価し、global translationはTotalCaptureのみで評価する。結果は表にまとめられている。";

describe("nonKoreanSections — 한국어가 아닌 절의 열쇠", () => {
  it("한국어 절(영어 용어 섞임)은 통과", () => {
    expect(nonKoreanSections({ _summary: { md: KO }, background: { md: `**${KO}**` } })).toEqual([]);
  });

  it("한글이 하나도 없는 중국어 절은 걸린다(요약이든 본문 절이든)", () => {
    expect(nonKoreanSections({ _summary: { md: ZH }, background: { md: KO } })).toEqual(["_summary"]);
    expect(nonKoreanSections({ _summary: { md: KO }, background: { md: ZH2 } })).toEqual(["background"]);
  });

  it("한국어 절 안에 일본어 문장이 섞이면 걸린다(히라가나가 문턱을 넘음)", () => {
    expect(nonKoreanSections({ experiments: { md: JA_MIXED } })).toEqual(["experiments"]);
  });

  it("가타카나만 있는 이름·음역 예시는 걸리지 않는다(Claude 노트 BPE 논문의 `Barack Obama → Барак Обама → バラク・オバマ`) · 따옴표·코드 안 인용도", () => {
    expect(nonKoreanSections({ background: { md: "| transliteration | Barack Obama → Барак Обама → バラク・オバマ |\n| cognates | 규칙적 차이 |" } })).toEqual([]);
    expect(nonKoreanSections({ experiments: { md: "일본어 예문 `こんにちは、世界`와 “ありがとう”를 입력으로 썼다." } })).toEqual([]);
  });

  it("일본어(히라가나)는 한 글자만 섞여도 걸린다(실측 — 제목·낱말 단위로 섞인 노트가 대부분이었다) · 가운뎃점(・)만으로는 걸리지 않는다", () => {
    expect(nonKoreanSections({ comparison: { md: "### Experienceとinstruction의 trade-off — Mistral Large에서는 instruction이 더 낫다." } })).toEqual(["comparison"]);
    expect(nonKoreanSections({ comparison: { md: "### 既存研究との比較 **Table 1 (원문)**: 비교 요약." } })).toEqual(["comparison"]);
    expect(nonKoreanSections({ use_cases: { md: "TV news・talk show에서 speaker identification을 한다." } })).toEqual([]);
  });

  it("표·인용의 짧은 원문(데이터셋 이름·예시 몇 글자)은 걸리지 않는다", () => {
    const shortQuotes = `${KO} AISHELL-4(会议 录音)와 JSUT(日本語 音声) 데이터셋에서 평가한다. | 데이터셋 | 언어 |\n|---|---|\n| AISHELL-4 | 中文 |`;
    expect(nonKoreanSections({ experiments: { md: shortQuotes } })).toEqual([]);
  });

  it("빈 절·영어만인 절은 통과(언어를 가를 재료가 없다)", () => {
    expect(nonKoreanSections({ background: { md: "" }, flow: { md: "Input → Encoder → Decoder" } })).toEqual([]);
  });
});
