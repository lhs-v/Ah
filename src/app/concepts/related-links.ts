/**
 * related 절 본문의 개념 slug → 링크 해석(코디네이터 판정 (a) · 스펙 §4 ⑤).
 *
 * 왜 **렌더 시점**인가: 프롬프트가 "후보 목록 밖 slug 금지"를 걸어도(prompts.ts ENRICH_RELATED_RULE)
 * 절 본문은 한 번 써지면 그대로 남고, 그 사이 개념이 병합·폐기되면 어제 맞던 slug가 오늘 404가 된다.
 * 저장 시점에 링크로 굳히면 그 404를 아무도 못 고친다 — 그래서 본문은 **평문 slug 그대로** 두고,
 * 서재에 그 개념이 있는지는 볼 때마다 다시 묻는다. 없으면 링크를 안 걸 뿐 글자는 그대로 남는다
 * (지우면 "무엇과 다른지"를 말하던 문장이 말이 안 된다).
 *
 * 해석 규칙(간단히 — 규칙이 복잡하면 LLM이 맞출 수 없다):
 *   ① 펜스 코드 블록(```…```) 안은 건드리지 않는다.
 *   ② 이미 마크다운 링크인 자리([…](…))는 건드리지 않는다.
 *   ③ 인라인 코드 스팬(`slug`)과 **맨몸 slug 토큰**(소문자·숫자·하이픈 1개 이상)이 후보다.
 *   ④ 후보 글자가 `known`에 **정확히** 있으면 `[글자](/concepts/글자?from=…)`로 바꾸고, 없으면
 *      입력 그대로 둔다(코드 스팬은 코드 스팬대로 — 평문으로 떨어진다).
 * 표시 글자를 개념 이름으로 바꾸지 않는 이유: 본문 문장이 그 글자로 쓰였다(문장 안에서 이름이
 * 바뀌면 조사·어순이 깨진다).
 *
 * 순수 함수다 — db·react 미의존(테스트: tests/home/concept-related-links.test.ts).
 */
import { withFrom } from "@/app/nav-back";

/** slug 토큰: 소문자/숫자로 시작하고 하이픈이 **한 번 이상** 든 것만. 하이픈 없는 낱말까지 후보로
 *  삼으면 본문의 평범한 영어 단어가 개념 이름과 우연히 겹칠 때 문장 한가운데에 링크가 선다. */
const SLUG_TOKEN = "[a-z0-9]+(?:-[a-z0-9]+)+";
/** 순서가 곧 우선순위다: 마크다운 링크 → 코드 스팬 → 맨몸 토큰(앞 둘에 먹힌 자리는 후보가 아니다). */
const SCAN = new RegExp(`\\[[^\\]]*\\]\\([^)]*\\)|\`[^\`\\n]+\`|${SLUG_TOKEN}`, "g");

export function linkifyConceptSlugs(text: string, known: ReadonlySet<string>, backPath: string): string {
  // 펜스 블록을 경계로 갈라 홀수 조각(= 펜스 안)은 그대로 둔다.
  return text.split(/(```[\s\S]*?```)/g)
    .map((chunk, i) => (i % 2 === 1 ? chunk : chunk.replace(SCAN, (m) => {
      if (m.startsWith("[")) return m;              // 이미 링크
      const slug = m.startsWith("`") ? m.slice(1, -1) : m;
      if (!known.has(slug)) return m;               // 서재에 없다 → 평문
      return `[${slug}](${withFrom(`/concepts/${slug}`, backPath)})`;
    })))
    .join("");
}
