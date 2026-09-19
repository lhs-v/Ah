/**
 * "논문 고유 이름으로 보임" 경고 술어(스펙 §4.D) — 순수·DB 무접촉.
 *
 * suggest(구 Pass B)가 낸 새 개념·새 벤치마크 slug 중에는 그 논문 자신의 이름(Titans, DeepSeek-V3)이
 * 섞인다. 개념은 "여러 논문이 공유하는 방법·현상·관점"이므로(§5 프롬프트) 논문 이름은 개념 카탈로그에
 * 들어가면 안 된다. 프롬프트로 한 번 막고(§5), 사람 눈앞에서 한 번 더 표시하는 것이 이 술어다.
 *
 * 규칙(스펙 문언 그대로 둘 — 하나라도 참이면 경고):
 *   ① slug 토큰(하이픈 분리)이 **전부** 제목 토큰 집합에 든다.  예: titans ⊂ {titans, learning, …}
 *   ② slug를 이어 붙인 형태가 제목 **첫 토큰**과 같다.          예: deepseek-v3 → "deepseekv3"
 * 토큰화는 양쪽 같은 규칙: 소문자화 후 영숫자 아닌 문자 제거(하이픈·콜론·쉼표·마침표), 제목은 공백 분리.
 * 하이픈은 **분리가 아니라 제거**다(제목 쪽) — "DeepSeek-V3"는 한 토큰 "deepseekv3"여야 규칙 ②가 선다.
 *
 * 이 술어는 **경고**지 차단이 아니다(카드 체크는 켜진 채로 두고 칩 한 줄만 띄운다 — §4.D). 그래서
 * 보수적으로 넓게 잡는다: 제목에 그대로 든 한 단어(technical)나 제목 첫 단어와 같은 진짜 개념
 * (chain-of-thought)에도 경고가 뜬다. 오경보의 비용은 사람이 한 번 더 보는 것뿐이고, 놓침의 비용은
 * 카탈로그에 논문 이름이 영구히 박히는 것이다(되돌리려면 merge가 필요하다).
 *
 * 한계(정직하게 기록): 영숫자만 남기므로 한글·비라틴 제목은 토큰이 전부 비고 false가 된다 — 경고가
 * 안 뜰 뿐 오탐은 없다. 서재가 영문 논문이라 지금은 무해하다.
 */
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/[^a-z0-9]/g, ""))
    .filter((t) => t !== "");
}

export function looksLikePaperName(slug: string, title: string | null): boolean {
  const slugTokens = slug
    .toLowerCase()
    .split("-")
    .map((t) => t.replace(/[^a-z0-9]/g, ""))
    .filter((t) => t !== "");
  if (slugTokens.length === 0) return false;

  const titleTokens = tokenize(title ?? "");
  if (titleTokens.length === 0) return false;

  const inTitle = new Set(titleTokens);
  if (slugTokens.every((t) => inTitle.has(t))) return true;   // ①
  return slugTokens.join("") === titleTokens[0];              // ②
}
