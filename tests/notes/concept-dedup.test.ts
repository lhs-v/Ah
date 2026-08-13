import { describe, it, expect } from "vitest";
import { resolveNewConcepts, resolveNewBenchmarks } from "@/notes/concept-dedup";
import type { NoteProposal } from "@/notes/types";

const P = (slug: string, isNew = true): NoteProposal => ({ slug, reason: "r", quotes: ["q"], isNew });

describe("concept-dedup/resolveNewConcepts", () => {
  const existing = [
    { slug: "multi-latent-attention-mla", name: "Multi-latent Attention (MLA)", aliases: [] as string[] },
    { slug: "chain-of-thought-cot", name: "Chain of Thought (CoT)", aliases: ["cot"] },
    { slug: "layer-normalization", name: "Layer Normalization", aliases: [] as string[] },
  ];

  it("prefix 확장 중복은 기존 링크로 강등(multi-latent-attention → -mla)", () => {
    const out = resolveNewConcepts([P("multi-latent-attention")], existing);
    expect(out[0].isNew).toBe(false);
    expect(out[0].slug).toBe("multi-latent-attention-mla");
  });

  it("토큰집합 동일(순서 무관)도 강등", () => {
    const out = resolveNewConcepts([P("normalization-layer")], existing);
    expect(out[0].isNew).toBe(false);
    expect(out[0].slug).toBe("layer-normalization");
  });

  it("alias 히트도 강등", () => {
    const out = resolveNewConcepts([P("cot")], existing);
    expect(out[0].isNew).toBe(false);
    expect(out[0].slug).toBe("chain-of-thought-cot");
  });

  it("의미만 비슷한 다른 개념은 강등하지 않음(오병합 방지)", () => {
    const out = resolveNewConcepts([P("multi-head-attention")], existing); // 토큰 {multi,head,attention}≠{multi,latent,attention}
    expect(out[0].isNew).toBe(true);
    expect(out[0].slug).toBe("multi-head-attention");
  });

  it("isNew=false(이미 기존 링크)는 통과", () => {
    const out = resolveNewConcepts([P("whatever", false)], existing);
    expect(out[0].isNew).toBe(false);
  });

  it("단일 일반어는 더 긴 무관 개념에 오매칭 안 함(prefix 오병합 방지)", () => {
    const ex = [{ slug: "attention-is-all-you-need", name: "Attention Is All You Need", aliases: [] as string[] }];
    expect(resolveNewConcepts([P("attention")], ex)[0].isNew).toBe(true);
  });

  it("2토큰 미만 prefix는 강등 안 함(lora vs lora-plus)", () => {
    // name은 "LoRA Plus"(공백) — "LoRA+"라면 tokens()가 '+'를 비영숫자로 분해해 "lora" 단일
    // 토큰으로 collapse, setEq가 prefix 분기 전에 오매칭됨(별개 토크나이저 아티팩트, 이 케이스 무관).
    const ex = [{ slug: "lora-plus", name: "LoRA Plus", aliases: [] as string[] }];
    expect(resolveNewConcepts([P("lora")], ex)[0].isNew).toBe(true);
  });

  it("숫자 버전 접미사는 병합 안 함(gated-deltanet-2 vs gated-deltanet)", () => {
    const ex = [{ slug: "gated-deltanet", name: "Gated DeltaNet", aliases: [] as string[] }];
    expect(resolveNewConcepts([P("gated-deltanet-2")], ex)[0].isNew).toBe(true);
  });

  it("exact 변형이 있으면 base prefix보다 exact 우선", () => {
    const ex = [
      { slug: "flash-attention", name: "Flash Attention", aliases: [] as string[] },
      { slug: "flash-attention-fast", name: "Flash Attention Fast", aliases: [] as string[] },
    ];
    const out = resolveNewConcepts([P("flash-attention-fast", false)], ex); // 이미 존재 isNew=false 통과
    expect(out[0].slug).toBe("flash-attention-fast");
  });

  it("방향 연결어는 순서 일치 요구(text-to-image ≠ image-to-text)", () => {
    const ex = [{ slug: "image-to-text", name: "Image to Text", aliases: [] as string[] }];
    expect(resolveNewConcepts([P("text-to-image")], ex)[0].isNew).toBe(true);
  });
});

// 벤치마크 해소(벤치마크 엔티티 Task 4 리뷰 반영) — exact(토큰집합·방향 연결어·alias)는 개념과 같지만
// **prefix 접기는 끈다**. 개념에서는 접미가 표기 변형(chain-of-thought-cot ← chain-of-thought)이지만
// 벤치마크에서는 -hard/-verified/-v2/-plus가 별개 벤치마크의 이름이다(리뷰 실측 5쌍).
describe("concept-dedup/resolveNewBenchmarks", () => {
  it("벤치마크 패밀리 접미는 접지 않는다 — big-bench-hard ≠ big-bench, swe-bench-verified ≠ swe-bench, human-eval-plus ≠ human-eval", () => {
    const existing = [
      { slug: "big-bench", name: "BIG-bench", aliases: [] as string[] },
      { slug: "swe-bench", name: "SWE-bench", aliases: [] as string[] },
      { slug: "human-eval", name: "HumanEval", aliases: [] as string[] },
    ];
    const out = resolveNewBenchmarks(
      [P("big-bench-hard"), P("swe-bench-verified"), P("human-eval-plus")],
      existing,
    );
    // 접히면 카드조차 없이 조용히 잘못된 자동 링크가 된다 — 셋 다 isNew 생존이 정답.
    expect(out.map((p) => ({ slug: p.slug, isNew: p.isNew }))).toEqual([
      { slug: "big-bench-hard", isNew: true },
      { slug: "swe-bench-verified", isNew: true },
      { slug: "human-eval-plus", isNew: true },
    ]);
  });

  it("정확 매칭은 유지 — 토큰집합 동일(순서 무관)·alias 히트(진짜 표기 변형은 alias로 관리)", () => {
    const existing = [{ slug: "aime-2024", name: "AIME 2024", aliases: ["aime24"] }];
    const byAlias = resolveNewBenchmarks([P("aime24")], existing);
    expect(byAlias[0]).toMatchObject({ slug: "aime-2024", isNew: false });
    const byTokens = resolveNewBenchmarks([P("2024-aime")], existing);
    expect(byTokens[0]).toMatchObject({ slug: "aime-2024", isNew: false });
  });

  it("개념 경로(resolveNewConcepts)의 prefix 접기는 불변 — 같은 입력이 개념에서는 접힌다(대조)", () => {
    const existing = [{ slug: "big-bench", name: "BIG-bench", aliases: [] as string[] }];
    // 벤치마크 경로가 prefix를 끈 것이지 공용 규칙을 바꾼 것이 아님을 못박는다.
    expect(resolveNewConcepts([P("big-bench-hard")], existing)[0].isNew).toBe(false);
    expect(resolveNewBenchmarks([P("big-bench-hard")], existing)[0].isNew).toBe(true);
  });
});
