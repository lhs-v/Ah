/**
 * 기관 표기 정규화 — 순수 모듈(기관 엔티티 설계 §4). **import 0**: DB·네트워크·스키마 어느 것도 끌지 않는다.
 * 소비처는 T3 applySeedAliases(네 층 — 저자별 첫 쪽 소속·첫 쪽 바이라인·papers.org·현 소속(§15.2) — 의 distinct raw를
 * rule/pending으로 가르는 자리)와 T4 승격 apply뿐이고,
 * 이 파일은 그 둘이 같은 규칙을 두 벌 갖지 않게 하는 단일 원천이다(§12 "규칙 오접" 완화).
 *
 * 왜 부분 문자열 사슬이 아닌가: 선례 normalizeOrg(src/graph/map-stats.ts:14-30)는 `s.includes("meta")`로 접어
 * "metabolic …"을 Meta로 접을 수 있었고, deepmind를 google보다 **먼저** 검사하는 순서 의존으로만 오분류를 막았다.
 * 여기서는 순서 의존을 없앤다 — 토큰 집합 포함(정확 일치 또는 토큰 차 ≤ 1)만 쓰고, 동점이면 접지 않는다(pending).
 *
 * 전처리 결과는 **비교 키일 뿐 저장하지 않는다**(원장 institution_aliases.raw는 trim만 한 원문 — §3.2).
 */

/** 법인 접미(꼬리 토큰에서만 떨어뜨린다 — 이름 중간의 같은 낱말은 건드리지 않는다). */
const LEGAL_SUFFIX_TOKENS: ReadonlySet<string> = new Set([
  "inc", "incorporated", "corp", "corporation", "co", "ltd", "limited", "llc", "llp", "lp",
  "plc", "pbc", "gmbh", "ag", "sa", "sas", "bv", "nv", "ab", "oy", "as", "pte", "pty", "kk",
]);

/**
 * 비교 키: 괄호 속 제거 → 소문자 → `&`→`and` → 비영숫자는 공백 → 연속 공백 접기 → 꼬리 법인 접미 제거.
 * 괄호가 **이름의 일부**인 기관(예: 정본 "Meta AI (FAIR)")은 씨앗표에 괄호 없는 키("meta ai")로 싣는다 — §4.
 */
export function preprocessAffiliation(raw: string): string {
  const noParens = raw
    .normalize("NFC")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/[([][^)\]]*$/g, " "); // 닫히지 않은 괄호는 끝까지 버린다(잘린 자유 문장)
  const tokens = noParens
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter((t) => t.length > 0);
  while (tokens.length > 1 && LEGAL_SUFFIX_TOKENS.has(tokens[tokens.length - 1])) tokens.pop();
  return tokens.join(" ");
}

// ---------------------------------------------------------------------------
// 씨앗표 — 손수(§4). 2단 구조만 싣는다(깊이 ≤ 2 = INSTITUTION_MAX_DEPTH).
//   parent: 표시·집계를 상위로 접는 자리(계열 한 규칙 family.ts가 읽는다 — 처음 한 번만 관계 표에 넣는 초기값, 기관 스펙 §16).
//   mergedInto: 흡수(폐지·개명) — Google Brain과 DeepMind는 2023년 합쳐 Google DeepMind가 됐다. 둘 다 따로 세워야 그 전 논문의
//   그때 이름이 선다(기관 스펙 §17.1 규칙 6 — 2017년 논문의 "DeepMind"가 "Google DeepMind"로 보이던 것을 11-18에 고침).
// 여기 없는 표기는 pending으로 흘러 승격 회차(T4)가 판정한다 — 씨앗표를 넓히려 부분 문자열로 타협하지 않는다.
// ---------------------------------------------------------------------------
export type SeedInstitution = { slug: string; name: string; parent?: string; mergedInto?: string };

export const SEED_INSTITUTIONS: readonly SeedInstitution[] = [
  { slug: "google", name: "Google" },
  { slug: "google-research", name: "Google Research", parent: "google" },
  { slug: "google-deepmind", name: "Google DeepMind", parent: "google" },
  { slug: "google-brain", name: "Google Brain", mergedInto: "google-deepmind" },
  { slug: "deepmind", name: "DeepMind", mergedInto: "google-deepmind" },
  { slug: "meta", name: "Meta" },
  { slug: "meta-ai", name: "Meta AI (FAIR)", parent: "meta" },
  { slug: "meta-superintelligence-labs", name: "Meta Superintelligence Labs", parent: "meta" },
  { slug: "microsoft", name: "Microsoft" },
  { slug: "microsoft-research", name: "Microsoft Research", parent: "microsoft" },
  { slug: "microsoft-ai", name: "Microsoft AI", parent: "microsoft" },
  { slug: "openai", name: "OpenAI" },
  { slug: "anthropic", name: "Anthropic" },
  { slug: "ai2", name: "Ai2" },
  { slug: "mistral-ai", name: "Mistral AI" },
  { slug: "inflection-ai", name: "Inflection AI" },
  { slug: "nvidia", name: "NVIDIA" },
  { slug: "alibaba", name: "Alibaba" },
  { slug: "moonshot-ai", name: "Moonshot AI" },
  { slug: "deepseek", name: "DeepSeek" },
  { slug: "hugging-face", name: "Hugging Face" },
  { slug: "cohere", name: "Cohere" },
  { slug: "ideogram", name: "Ideogram" },
  { slug: "reflection-ai", name: "Reflection AI" },
  { slug: "stanford-university", name: "Stanford University" },
  { slug: "university-of-washington", name: "University of Washington" },
  { slug: "tsinghua-university", name: "Tsinghua University" },
  { slug: "university-of-toronto", name: "University of Toronto" },
  { slug: "harvard-university", name: "Harvard University" },
  { slug: "uc-berkeley", name: "UC Berkeley" },
  { slug: "mit", name: "MIT" },
  { slug: "carnegie-mellon-university", name: "Carnegie Mellon University" },
];

/** 표기 → slug. key는 preprocessAffiliation의 **고정점**이어야 한다(테스트가 핀). */
export const SEED_ALIASES: readonly { key: string; slug: string }[] = [
  { key: "google", slug: "google" },
  { key: "google research", slug: "google-research" },
  { key: "google deepmind", slug: "google-deepmind" },
  { key: "deepmind", slug: "deepmind" },
  { key: "google brain", slug: "google-brain" },
  { key: "meta", slug: "meta" },
  { key: "facebook", slug: "meta" },
  { key: "meta ai", slug: "meta-ai" },
  { key: "facebook ai research", slug: "meta-ai" },
  { key: "meta superintelligence labs", slug: "meta-superintelligence-labs" },
  { key: "microsoft", slug: "microsoft" },
  { key: "microsoft research", slug: "microsoft-research" },
  { key: "microsoft ai", slug: "microsoft-ai" },
  { key: "openai", slug: "openai" },
  { key: "open ai", slug: "openai" },
  { key: "anthropic", slug: "anthropic" },
  { key: "ai2", slug: "ai2" },
  { key: "allen institute for ai", slug: "ai2" },
  { key: "allen institute for artificial intelligence", slug: "ai2" },
  { key: "mistral ai", slug: "mistral-ai" },
  { key: "mistral", slug: "mistral-ai" },
  { key: "inflection ai", slug: "inflection-ai" },
  { key: "nvidia", slug: "nvidia" },
  { key: "alibaba", slug: "alibaba" },
  { key: "alibaba group", slug: "alibaba" },
  { key: "moonshot ai", slug: "moonshot-ai" },
  { key: "moonshot", slug: "moonshot-ai" },
  { key: "deepseek", slug: "deepseek" },
  { key: "deepseek ai", slug: "deepseek" },
  { key: "hugging face", slug: "hugging-face" },
  { key: "huggingface", slug: "hugging-face" },
  { key: "cohere", slug: "cohere" },
  { key: "ideogram", slug: "ideogram" },
  { key: "ideogram ai", slug: "ideogram" },
  { key: "reflection ai", slug: "reflection-ai" },
  { key: "stanford university", slug: "stanford-university" },
  { key: "stanford", slug: "stanford-university" },
  { key: "university of washington", slug: "university-of-washington" },
  { key: "tsinghua university", slug: "tsinghua-university" },
  { key: "tsinghua", slug: "tsinghua-university" },
  { key: "university of toronto", slug: "university-of-toronto" },
  { key: "harvard university", slug: "harvard-university" },
  { key: "harvard", slug: "harvard-university" },
  { key: "uc berkeley", slug: "uc-berkeley" },
  { key: "berkeley", slug: "uc-berkeley" },
  { key: "berkeley ai research", slug: "uc-berkeley" },
  { key: "university of california berkeley", slug: "uc-berkeley" },
  { key: "mit", slug: "mit" },
  { key: "massachusetts institute of technology", slug: "mit" },
  { key: "carnegie mellon university", slug: "carnegie-mellon-university" },
  { key: "carnegie mellon", slug: "carnegie-mellon-university" },
  { key: "cmu", slug: "carnegie-mellon-university" },
];

const SEED_BY_KEY: ReadonlyMap<string, string> = new Map(SEED_ALIASES.map((a) => [a.key, a.slug]));
// 씨앗 키의 중복 토큰은 한 번으로 접는다(현 52표기엔 중복 키가 없어 길이 무변 — 입력 쪽과 같은 셈법을 쓴다).
const SEED_TOKEN_SETS: readonly { tokens: readonly string[]; slug: string }[] = SEED_ALIASES.map((a) => ({
  tokens: [...new Set(a.key.split(" "))],
  slug: a.slug,
}));

/**
 * 규칙은 씨앗 키의 토큰 수에 따라 두 갈래다(§4 — T2 리뷰 라운드 1 판정):
 * **1토큰 씨앗**(google·meta·cohere·mistral·moonshot·berkeley…)은 **정확 일치만** —
 * "Meta Analysis"·"Cohere Health"·"Berkeley Lab"·"Mistral Energy"는 다른 기관인 경우가 실재하므로 pending이 맞다.
 * **2토큰 이상 씨앗**은 토큰 집합 포함 ∧ 토큰 수 차 ≤ 1("google deepmind london" → google-deepmind).
 *
 * 여러 씨앗이 걸리면 **토큰 수가 많은 쪽**이 이긴다(normalizeOrg가 검사 순서로 풀던 것을 구체성으로 푼다).
 * 최다 동점이 서로 다른 기관이면 **접지 않는다**(null → pending): 규칙이 둘 중 하나를 임의로 고르면
 * 조용한 오접이 된다(§12).
 */
export function matchSeed(key: string): string | null {
  const exact = SEED_BY_KEY.get(key);
  if (exact) return exact;
  // 입력 토큰도 Set으로 접는다 — 중복 토큰("meta meta ai")은 한 번으로 세어진다(테스트가 핀).
  const tokens = new Set(key.split(" ").filter((t) => t.length > 0));
  if (tokens.size === 0) return null;
  let bestLen = 0;
  const best = new Set<string>();
  for (const seed of SEED_TOKEN_SETS) {
    // 1토큰 씨앗은 위 SEED_BY_KEY 정확 일치에서 이미 갈렸다 — 꼬리 한 토큰을 흡수시키지 않는다.
    if (seed.tokens.length < 2) continue;
    if (seed.tokens.length < bestLen) continue;
    if (tokens.size < seed.tokens.length || tokens.size - seed.tokens.length > 1) continue;
    if (!seed.tokens.every((t) => tokens.has(t))) continue;
    if (seed.tokens.length > bestLen) { bestLen = seed.tokens.length; best.clear(); }
    best.add(seed.slug);
  }
  return best.size === 1 ? [...best][0] : null;
}

/** 원문 표기 한 줄을 씨앗 규칙으로 가른다 — T3 applySeedAliases가 이 결과로 source rule/pending을 넣는다. */
export function classifyRaw(raw: string): { kind: "rule"; slug: string } | { kind: "pending" } {
  const slug = matchSeed(preprocessAffiliation(raw));
  return slug === null ? { kind: "pending" } : { kind: "rule", slug };
}
