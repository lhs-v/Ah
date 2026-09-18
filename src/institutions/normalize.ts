/**
 * 기관 표기 정규화 — 순수 모듈(기관 엔티티 설계 §4). **import 0**: DB·네트워크·스키마 어느 것도 끌지 않는다.
 * 소비처는 T3 applySeedAliases(세 층의 distinct raw를 rule/pending으로 가르는 자리)와 T4 승격 apply뿐이고,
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
