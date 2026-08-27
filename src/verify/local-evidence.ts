/**
 * 로컬 증거 — 원문 표기 창 URL 추출(검증 라인 스펙 §4 "웹검색 전에") — **결정론·LLM 무관 순수 함수**.
 *
 * E-Task 3(확장 준비 스펙 §4 이사) 이후 이 파일에는 **검증기 불문 범용 조각만** 남는다:
 * "엔티티 표기 주변 창의 각주 URL 추출"은 벤치마크를 모른다 — 저자·기관 검증기도 표기(이름·slug)만
 * 넘기면 그대로 재사용 가능한, verify 라인의 유일한 범용 로컬 증거 조각이다(verify 판독 실측).
 * 벤치마크 형상(호스트→links kind 선분류 kindForHost·참고문헌 매칭 matchReferenceCandidates —
 * 약어 채널이 벤치마크 명명 관례(MMLU=제목 이니셜류)에 묶인다)은 benchmark/local-evidence.ts로 이사.
 *
 * 어떤 엔티티든 원문에 실체를 남긴다: HumanEval을 쓰는 논문의 각주에는 보통
 * `github.com/openai/human-eval`이 그 자리에 있다. 프롬프트를 빌드하기 전에 이 원천에서 후보를
 * 캐 두면 LLM 웹검색은 **보완**이 되고(스펙 §8 위험 1의 1차 완화 — 로컬 우선), 후보가 없을 때만
 * 웹검색이 주가 된다.
 *
 * 소비처: benchmark/local-evidence.ts(kind 선분류를 얹어 프롬프트 빌더에 공급). DB·LLM을 모른다 —
 * 입력은 문자열뿐.
 *
 * ⚠ 표기(spellings)는 **name·slug 양쪽**을 넘겨라 — 원문은 "HumanEval"이지 "humaneval"이 아니다.
 * 카드에는 slug만 있으므로 호출자가 labelFromSlug류로 표시명을 함께 만든다. 매칭 자체는 대소문자
 * 무시라 소문자 slug도 원문 대문자 표기(MMLU)에 닿지만, 하이픈 차이(human-eval ↔ HumanEval)는
 * 표기를 여러 개 넘겨야만 메워진다.
 */

/**
 * 명칭 주변 창의 반폭(±자). 각주·괄호 URL은 대개 명칭과 같은 문장·같은 각주 블록(수백 자 안)에
 * 있고, 800자면 문단 하나를 넉넉히 덮으면서 참고문헌 목록 같은 무관한 절의 URL이 딸려 오지 않는다
 * — 플랜 V-Task 2 확정값. 키우면 후보의 정밀도(창의 존재 이유)가 무뎌진다.
 */
export const FOOTNOTE_WINDOW_CHARS = 800;

/** `https?://`부터 공백·따옴표류 전까지 — 꼬리 구두점은 매칭 후 stripTrailingPunctuation이 뗀다. */
const URL_RE = /https?:\/\/[^\s<>"'`]+/gi;

/** 단어 경계 판정용 — 라틴 영숫자만(비라틴 문자는 경계로 인정 — 창 열기 주석 참조). charAt이 범위
 *  밖에서 주는 빈 문자열은 불일치라 문자열 양끝이 자연히 경계가 된다. */
const ASCII_ALNUM = /[a-z0-9]/i;

/** 각주 구두점으로 흔한 꼬리 문자(짝 검사 불요 — URL 경로에 홑으로 남을 일이 없는 것들). */
const TRAILING_PUNCT = new Set([".", ",", ";", ":", "!", "?", "'", '"', "”", "’"]);
/** 닫는 괄호류 → 여는 짝. 짝 없는 닫는 괄호만 구두점으로 뗀다 — wiki류 `..._(benchmark)` 보존. */
const BRACKET_PAIR: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

function countChar(s: string, ch: string): number {
  let n = 0;
  for (const c of s) if (c === ch) n += 1;
  return n;
}

/** 꼬리 구두점 제거 — 구두점·짝 없는 닫는 괄호가 안 나올 때까지 반복(`).` 같은 겹침 처리). */
function stripTrailingPunctuation(raw: string): string {
  let url = raw;
  for (;;) {
    const last = url.charAt(url.length - 1);
    if (TRAILING_PUNCT.has(last)) {
      url = url.slice(0, -1);
      continue;
    }
    const opener = BRACKET_PAIR[last];
    if (opener !== undefined && countChar(url, last) > countChar(url, opener)) {
      url = url.slice(0, -1);
      continue;
    }
    return url;
  }
}

/**
 * 원문에서 표기 주변 창(±`FOOTNOTE_WINDOW_CHARS`자)에 걸치는 http(s) URL을 캔다.
 * 반환은 첫 등장 순서의 URL 문자열 목록 — **전 항목이 `new URL`을 통과한 것**이라(아래 자격 게이트)
 * 소비자(benchmark의 kind 선분류)가 재파싱해도 안전하다.
 *
 * - 창 판정은 **원문 전체를 한 번 스캔한 URL 스팬과 창의 겹침**으로 한다 — 창 조각을 잘라 그 안에서
 *   다시 찾으면 경계에 걸린 URL이 반토막(유효해 보이는 오답)으로 나온다.
 * - 꼬리 구두점(`.`·`,`·짝 없는 `)` 등 각주 관례)을 떼고, 같은 URL은 첫 등장 순서로 접는다.
 * - `fullText`가 null이거나 표기가 비면 빈 결과(관용) — 원문 없는 논문은 후보 없음일 뿐 실패가 아니다.
 */
export function extractFootnoteUrls(
  fullText: string | null,
  spellings: readonly string[],
): string[] {
  if (fullText == null || fullText === "") return [];

  // 1) 표기 등장 위치들로 창을 연다(대소문자 무시 — 헤더 ⚠ 참조). **단어 경계에서만**: 매칭 양옆이
  //    영숫자(ASCII)면 다른 단어의 안이다 — "search"·"architecture" 안의 arc, "mathematical" 안의
  //    math가 창을 여는 오탐 방지. 비라틴 문자(한국어 조사 "MMLU에서" 등)는 경계로 인정한다 —
  //    교착어 표기가 명칭에 붙는 것은 포함이 아니라 정상 서술이다.
  const lower = fullText.toLowerCase();
  const windows: { start: number; end: number }[] = [];
  for (const spelling of spellings) {
    const needle = spelling.trim().toLowerCase();
    if (needle === "") continue;
    let i = lower.indexOf(needle);
    while (i >= 0) {
      if (!ASCII_ALNUM.test(lower.charAt(i - 1)) && !ASCII_ALNUM.test(lower.charAt(i + needle.length))) {
        windows.push({
          start: Math.max(0, i - FOOTNOTE_WINDOW_CHARS),
          end: i + needle.length + FOOTNOTE_WINDOW_CHARS,
        });
      }
      i = lower.indexOf(needle, i + 1);
    }
  }
  if (windows.length === 0) return [];

  // 2) 전체 스캔한 URL 스팬 중 어느 창과든 겹치는 것만 채택 → 구두점 제거 → 중복 접기.
  const urls = new Set<string>();
  for (const m of fullText.matchAll(URL_RE)) {
    const start = m.index;
    const end = start + m[0].length;
    if (!windows.some((w) => start <= w.end && w.start <= end)) continue;
    const url = stripTrailingPunctuation(m[0]);
    // 꼬리 하이픈은 PDF 줄바꿈 랩의 신호(URL이 행 끝에서 감겨 반토막) — 반토막 후보를 공급하는
    // 비용이 후보 하나 잃는 비용보다 크다. 잔여 위험(붙은 각주 숫자, 하이픈 없이 감긴 랩 등)은
    // 남는다 — 후보는 저장물이 아니라 프롬프트 힌트고, 뒤에 LLM 검증·저장 전 HTTP 실측(V-Task 4)이
    // 있어 정확성의 최종 게이트는 거기다.
    if (url.endsWith("-")) continue;
    if (urls.has(url)) continue;
    try {
      new URL(url); // 자격 게이트 — 정규식은 통과했지만 URL로 안 서는 조각은 후보 자격 없음
    } catch {
      continue;
    }
    urls.add(url);
  }
  return [...urls];
}
