import { describe, it, expect } from "vitest";
import { INSTITUTION_MAX_DEPTH } from "@/db/schema";
import {
  preprocessAffiliation, matchSeed, classifyRaw, SEED_INSTITUTIONS, SEED_ALIASES,
  type SeedInstitution,
} from "@/institutions/normalize";

// ---------------------------------------------------------------------------
// §4 preprocessAffiliation — 비교 키(저장하지 않는다)
// ---------------------------------------------------------------------------
describe("preprocessAffiliation — 비교 키", () => {
  it("trim·연속 공백 접기·소문자", () => {
    expect(preprocessAffiliation("  Google   DeepMind  ")).toBe("google deepmind");
    expect(preprocessAffiliation("OpenAI")).toBe("openai");
  });
  it("괄호 속 내용 제거 — ① current_affiliation의 직위·기간", () => {
    expect(preprocessAffiliation("Google DeepMind (Research Scientist, 2024~)")).toBe("google deepmind");
    expect(preprocessAffiliation("Meta AI (FAIR)")).toBe("meta ai");
    expect(preprocessAffiliation("Anthropic [SF]")).toBe("anthropic");
    // 닫히지 않은 괄호(잘린 LLM 자유 문장)도 끝까지 버린다
    expect(preprocessAffiliation("Microsoft Research (Senior Researcher")).toBe("microsoft research");
  });
  it("법인 접미 제거 — 꼬리 토큰만, 반복", () => {
    expect(preprocessAffiliation("Google, Inc.")).toBe("google");
    expect(preprocessAffiliation("Anthropic PBC")).toBe("anthropic");
    expect(preprocessAffiliation("Meta Platforms, Inc")).toBe("meta platforms");
    expect(preprocessAffiliation("Moonshot AI Co., Ltd.")).toBe("moonshot ai");
    expect(preprocessAffiliation("Mistral AI SAS")).toBe("mistral ai");
  });
  it("구두점 통일 — &→and · 그 외 비영숫자는 공백 · 숫자 보존", () => {
    expect(preprocessAffiliation("Hugging-Face")).toBe("hugging face");
    expect(preprocessAffiliation("University of California, Berkeley")).toBe("university of california berkeley");
    expect(preprocessAffiliation("Science & Technology")).toBe("science and technology");
    expect(preprocessAffiliation("AI2")).toBe("ai2");
  });
  it("빈손 입력·기호만 있는 입력은 빈 문자열", () => {
    expect(preprocessAffiliation("   ")).toBe("");
    expect(preprocessAffiliation("—")).toBe("");
    // 접미만 남는 경우는 비우지 않는다(마지막 한 토큰은 지키고 pending으로 흘린다)
    expect(preprocessAffiliation("Inc.")).toBe("inc");
  });
});

// ---------------------------------------------------------------------------
// §2 실측 표기 전수 — 씨앗표가 그때 씨앗 층(저자 소속·논문 기관·현 소속)에서 실제로 본 표기를 전부 덮는가
// ---------------------------------------------------------------------------
const OBSERVED: readonly [string, string][] = [
  ["Google", "google"],
  ["Google Research", "google-research"],
  ["Google Brain", "google-brain"],
  ["DeepMind", "deepmind"], // 그때 이름 — 2023-04-20 Google DeepMind로 흡수(씨앗 mergedInto)
  ["Google DeepMind", "google-deepmind"],
  ["Meta", "meta"],
  ["Meta AI", "meta-ai"],
  ["Facebook AI Research", "meta-ai"],
  ["Facebook", "meta"],
  ["Meta Superintelligence Labs", "meta-superintelligence-labs"],
  ["Allen Institute for AI", "ai2"],
  ["Allen Institute for Artificial Intelligence", "ai2"],
  ["AI2", "ai2"],
  ["OpenAI", "openai"],
  ["Anthropic", "anthropic"],
  ["Microsoft", "microsoft"],
  ["Microsoft AI", "microsoft-ai"],
  ["Microsoft Research", "microsoft-research"],
  ["Mistral AI", "mistral-ai"],
  ["Mistral", "mistral-ai"],
  ["Stanford University", "stanford-university"],
  ["Stanford", "stanford-university"],
  ["University of Washington", "university-of-washington"],
  ["Tsinghua University", "tsinghua-university"],
  ["Inflection AI", "inflection-ai"],
  ["NVIDIA", "nvidia"],
  ["Alibaba", "alibaba"],
  ["Moonshot AI", "moonshot-ai"],
  ["Moonshot", "moonshot-ai"],
  ["DeepSeek", "deepseek"],
  ["Hugging Face", "hugging-face"],
  ["Cohere", "cohere"],
  ["Ideogram", "ideogram"],
  ["Reflection AI", "reflection-ai"],
  ["University of Toronto", "university-of-toronto"],
  ["Harvard University", "harvard-university"],
  ["UC Berkeley", "uc-berkeley"],
  ["MIT", "mit"],
  ["CMU", "carnegie-mellon-university"],
  ["Carnegie Mellon University", "carnegie-mellon-university"],
];

describe("matchSeed — §2 실측 표기 40개", () => {
  it.each(OBSERVED)("%s → %s", (raw, slug) => {
    expect(matchSeed(preprocessAffiliation(raw))).toBe(slug);
  });
});

// ---------------------------------------------------------------------------
// 토큰 일치 규칙 — 양성/음성(부분 문자열 금지)
// ---------------------------------------------------------------------------
describe("matchSeed — 토큰 차 ≤ 1 양성", () => {
  it("긴 표기의 꼬리 한 토큰은 흡수한다 — 2토큰 이상 씨앗에 한해", () => {
    expect(matchSeed(preprocessAffiliation("Google DeepMind London"))).toBe("google-deepmind");
    expect(matchSeed(preprocessAffiliation("Meta AI Research"))).toBe("meta-ai");
    expect(matchSeed(preprocessAffiliation("Microsoft Research Asia"))).toBe("microsoft-research");
    expect(matchSeed(preprocessAffiliation("Tsinghua University, Beijing"))).toBe("tsinghua-university");
    expect(matchSeed(preprocessAffiliation("Alibaba Group Holding"))).toBe("alibaba");
  });
  // T2 리뷰 라운드 1: 1토큰 씨앗 + 꼬리 한 토큰은 이제 접지 않는다(아래 "1토큰 씨앗" 표가 핀).
  it("1토큰 씨앗의 꼬리 흡수는 철회됐다 — DeepMind London·Facebook AI·MIT CSAIL은 pending", () => {
    expect(matchSeed(preprocessAffiliation("DeepMind London"))).toBeNull();
    expect(matchSeed(preprocessAffiliation("Facebook AI"))).toBeNull();
    expect(matchSeed(preprocessAffiliation("MIT CSAIL"))).toBeNull();
  });
  it("입력의 중복 토큰은 한 번으로 센다(Set) — \"Meta Meta AI\"는 토큰 2", () => {
    expect(matchSeed("meta meta ai")).toBe("meta-ai");
  });
  it("토큰이 더 많은 씨앗이 이긴다 — 순서 의존(deepmind→google) 없이", () => {
    expect(matchSeed("google deepmind")).toBe("google-deepmind"); // "google"(1)·"deepmind"(1)이 아니라 (2)
    expect(matchSeed("google brain")).toBe("google-brain");       // 흡수처 해소는 T3 loadAliasMap
    expect(matchSeed("carnegie mellon university")).toBe("carnegie-mellon-university");
  });
});

describe("matchSeed — 음성(부분 문자열 함정)", () => {
  it("씨앗 키가 토큰으로 서 있지 않으면 접지 않는다", () => {
    expect(matchSeed(preprocessAffiliation("Metabolic Institute"))).toBeNull();   // includes("meta") 함정
    expect(matchSeed(preprocessAffiliation("Committees"))).toBeNull();            // \bmit\b 대체
    expect(matchSeed(preprocessAffiliation("Googleplex"))).toBeNull();
    expect(matchSeed(preprocessAffiliation("Meta-Analysis Group"))).toBeNull();   // 하이픈 분해 뒤에도 토큰 차 2
  });
  it("토큰 차 2 이상은 조용히 접지 않고 pending으로 흘린다", () => {
    expect(matchSeed(preprocessAffiliation("CMU Language Technologies"))).toBeNull();
    expect(matchSeed(preprocessAffiliation("Cohere For AI"))).toBeNull();
    expect(matchSeed(preprocessAffiliation("Independent Researcher"))).toBeNull();
    expect(matchSeed("")).toBeNull();
  });
  it("동점(같은 토큰 수, 다른 기관)은 null — 규칙이 임의로 고르지 않는다", () => {
    // "microsoft ai"(2)와 "microsoft research"(2)가 동시에 걸린다 → 승격 버킷으로
    expect(matchSeed(preprocessAffiliation("Microsoft AI Research"))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 1토큰 씨앗은 정확 일치만(§4 — T2 리뷰 라운드 1). 꼬리 한 토큰 흡수는 **2토큰 이상 씨앗**에만 허용한다:
// "Meta Analysis"·"Cohere Health"·"Berkeley Lab"·"Mistral Energy"는 다른 기관인 경우가 실재하므로
// 조용히 접는 대신 pending으로 흘려 승격 회차(T4)가 판정하게 둔다(D7).
// ---------------------------------------------------------------------------
describe("matchSeed — 씨앗 키 토큰 수에 따른 두 갈래", () => {
  it.each<[string, string | null]>([
    // 1토큰 씨앗 + 꼬리 → 접지 않는다
    ["Meta Analysis", null],
    ["Cohere Health", null],
    ["Berkeley Lab", null],
    ["Mistral Energy", null],
    ["Moonshot Labs", null],
    ["Google Health", null],
    // 2토큰 이상 씨앗 + 꼬리 → 그대로 접힌다
    ["Google DeepMind London", "google-deepmind"],
    ["Microsoft Research Cambridge", "microsoft-research"],
  ])("%s → %s", (raw, slug) => {
    expect(matchSeed(preprocessAffiliation(raw))).toBe(slug);
  });
});

// ---------------------------------------------------------------------------
// 씨앗 무결성(§4) — slug 유일 · parent/mergedInto 존재 · 순환 없음 · 깊이 ≤ 2 · key 고정점
// ---------------------------------------------------------------------------
describe("씨앗 무결성", () => {
  const bySlug = new Map(SEED_INSTITUTIONS.map((s) => [s.slug, s]));

  it("① slug 유일 · 별칭 key 유일 · 별칭이 가리키는 slug는 전부 존재", () => {
    expect(bySlug.size).toBe(SEED_INSTITUTIONS.length);
    const keys = SEED_ALIASES.map((a) => a.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const a of SEED_ALIASES) expect(bySlug.has(a.slug)).toBe(true);
    // 모든 기관은 적어도 한 표기로 도달 가능해야 한다(죽은 씨앗 금지)
    const reached = new Set(SEED_ALIASES.map((a) => a.slug));
    expect([...bySlug.keys()].filter((s) => !reached.has(s))).toEqual([]);
  });

  it("② parent·mergedInto는 목록 안에 있고, 둘을 동시에 갖지 않는다", () => {
    for (const s of SEED_INSTITUTIONS) {
      if (s.parent) expect(bySlug.has(s.parent)).toBe(true);
      if (s.mergedInto) expect(bySlug.has(s.mergedInto)).toBe(true);
      expect(s.parent != null && s.mergedInto != null).toBe(false);
      // 흡수처·상위가 그 자신은 흡수된 기관이면 안 된다(사슬 금지 — T3 loadAliasMap이 1단만 푼다)
      if (s.mergedInto) expect(bySlug.get(s.mergedInto)!.mergedInto).toBeUndefined();
      if (s.parent) expect(bySlug.get(s.parent)!.mergedInto).toBeUndefined();
    }
  });

  it("③ 순환 없음 — parent·mergedInto 각각", () => {
    const walk = (start: SeedInstitution, next: (s: SeedInstitution) => string | undefined) => {
      const seen = new Set<string>([start.slug]);
      let cur: SeedInstitution | undefined = start;
      while (cur) {
        const n = next(cur);
        if (!n) return seen.size;
        expect(seen.has(n)).toBe(false); // 순환
        seen.add(n);
        cur = bySlug.get(n);
      }
      return seen.size;
    };
    for (const s of SEED_INSTITUTIONS) {
      walk(s, (x) => x.parent);
      walk(s, (x) => x.mergedInto);
    }
  });

  it("④ 깊이 ≤ INSTITUTION_MAX_DEPTH(2) — 조부모 금지", () => {
    expect(INSTITUTION_MAX_DEPTH).toBe(2);
    for (const s of SEED_INSTITUTIONS) {
      let depth = 1;
      let cur = s;
      // 상한 가드: parent에 순환이 생기면 무한 루프 대신 이 루프가 끝나고 아래 단언이 빨강이 된다.
      while (cur.parent && depth <= SEED_INSTITUTIONS.length) { depth += 1; cur = bySlug.get(cur.parent)!; }
      expect(depth).toBeLessThanOrEqual(INSTITUTION_MAX_DEPTH);
    }
  });

  it("⑤ key는 preprocessAffiliation의 고정점", () => {
    for (const a of SEED_ALIASES) expect(preprocessAffiliation(a.key)).toBe(a.key);
  });

  it("⑥ 정본 name도 자기 slug로 되돌아온다(왕복)", () => {
    for (const s of SEED_INSTITUTIONS) {
      expect(matchSeed(preprocessAffiliation(s.name))).toBe(s.slug);
    }
  });
});

// ---------------------------------------------------------------------------
// classifyRaw — 전처리+matchSeed 합성. 순수·결정론(§4)
// ---------------------------------------------------------------------------
describe("classifyRaw", () => {
  it("씨앗에 걸리면 rule, 아니면 pending", () => {
    expect(classifyRaw("Google DeepMind (London)")).toEqual({ kind: "rule", slug: "google-deepmind" });
    expect(classifyRaw("  Anthropic PBC ")).toEqual({ kind: "rule", slug: "anthropic" });
    expect(classifyRaw("Metabolic Institute")).toEqual({ kind: "pending" });
    expect(classifyRaw("")).toEqual({ kind: "pending" });
  });
  it("같은 입력 같은 출력 — 100회 반복 동일(결정론)", () => {
    const raw = "Facebook AI Research, Menlo Park";
    const first = classifyRaw(raw);
    for (let i = 0; i < 100; i += 1) expect(classifyRaw(raw)).toEqual(first);
  });
});

// ---------------------------------------------------------------------------
// 선례 대조 — normalizeOrg(src/graph/map-stats.ts:14-30)가 접던 것을 토큰 일치로 덮는다.
// 그 사슬은 T3에서 원장 조회로 흡수된다(§7) — 여기서는 "덜 접지 않는다"만 확인한다.
// ---------------------------------------------------------------------------
describe("normalizeOrg 사슬 커버리지", () => {
  it.each([
    ["Google Brain", "google-brain"],       // 구: Google (모기업 평탄화 → 이제 parent google로 접힌다)
    ["google deepmind", "google-deepmind"], // 구: DeepMind (검사 순서 의존)
    ["Meta AI Research", "meta-ai"],
    ["Microsoft Research", "microsoft-research"],
    ["OpenAI", "openai"],
    ["Anthropic PBC", "anthropic"],
    ["Stanford University", "stanford-university"],
    ["UC Berkeley", "uc-berkeley"],
    ["Berkeley AI Research", "uc-berkeley"],
    ["Carnegie Mellon University", "carnegie-mellon-university"],
    ["Tsinghua University", "tsinghua-university"],
  ])("%s → %s", (raw, slug) => expect(classifyRaw(raw)).toEqual({ kind: "rule", slug }));

  it("구 사슬이 접던 4가지는 의식적으로 pending(조용한 오접 대신 승격 버킷)", () => {
    // 구: "CMU Language Technologies"→CMU(부분 문자열), "Committees"→무변
    expect(classifyRaw("CMU Language Technologies")).toEqual({ kind: "pending" });
    expect(classifyRaw("Committees")).toEqual({ kind: "pending" });
    // T2 리뷰 라운드 1: 1토큰 씨앗("facebook"·"mit")의 꼬리 흡수를 철회했다 — 구 사슬은 접었지만
    // "Facebook AI"·"MIT CSAIL"류의 꼬리 한 토큰은 다른 기관일 수 있어 승격 회차가 판정한다(D7).
    expect(classifyRaw("Facebook AI")).toEqual({ kind: "pending" });
    expect(classifyRaw("MIT CSAIL")).toEqual({ kind: "pending" });
  });
});
