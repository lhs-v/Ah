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
});
