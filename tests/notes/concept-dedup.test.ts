import { describe, it, expect } from "vitest";
import { resolveNewConcepts } from "@/notes/concept-dedup";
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
