/**
 * 로컬 증거 수집(검증 라인 스펙 §4 — "웹검색 전에") — **결정론·LLM 무관 순수 함수**.
 *
 * 벤치마크를 쓰는 논문은 대개 원문에 실체를 남긴다: HumanEval을 쓰는 논문의 각주에는 보통
 * `github.com/openai/human-eval`이 그 자리에 있고, mmlu를 쓰는 논문의 참고문헌에는 "Measuring
 * Massive Multitask Language Understanding"이 있다. 프롬프트를 빌드하기 전에 이 두 원천에서
 * 후보를 캐 두면 LLM 웹검색은 **보완**이 되고(스펙 §8 위험 1의 1차 완화 — 로컬 우선), 후보가
 * 없을 때만 웹검색이 주가 된다.
 *
 * 소비처: 벤치마크 검증 프롬프트 빌더(src/verify/benchmark/prompt.ts — V-Task 3)가 이 결과를
 * "원문이 제시한 후보"로 싣는다. 두 함수 모두 DB·LLM을 모른다 — 입력은 행·문자열뿐.
 *
 * ⚠ 표기(spellings)는 **name·slug 양쪽**을 넘겨라 — 원문은 "HumanEval"이지 "humaneval"이 아니다.
 * 카드에는 slug만 있으므로 호출자가 labelFromSlug류로 표시명을 함께 만든다. 매칭 자체는 대소문자
 * 무시라 소문자 slug도 원문 대문자 표기(MMLU)에 닿지만, 하이픈 차이(human-eval ↔ HumanEval)는
 * 표기를 여러 개 넘겨야만 메워진다.
 */
import type { paperReferences } from "@/db/schema";
// kind 어휘의 SSOT는 schema.ts(BENCHMARK_LINK_KINDS → benchmarks.links $type)이고, notes/types.ts가
// 이미 그 $type에서 파생한 타입을 export한다 — 여기서도 리터럴 재선언 없이 그 파생만 문다.
import type { BenchmarkLinkKind } from "@/notes/types";

/**
 * 명칭 주변 창의 반폭(±자). 각주·괄호 URL은 대개 명칭과 같은 문장·같은 각주 블록(수백 자 안)에
 * 있고, 800자면 문단 하나를 넉넉히 덮으면서 참고문헌 목록 같은 무관한 절의 URL이 딸려 오지 않는다
 * — 플랜 V-Task 2 확정값. 키우면 후보의 정밀도(창의 존재 이유)가 무뎌진다.
 */
export const FOOTNOTE_WINDOW_CHARS = 800;

/** 원문 각주 URL 후보 한 건 — kind는 호스트 선분류(아래 kindForHost). */
export type FootnoteUrlCandidate = { kind: BenchmarkLinkKind; url: string };

/** `https?://`부터 공백·따옴표류 전까지 — 꼬리 구두점은 매칭 후 stripTrailingPunctuation이 뗀다. */
const URL_RE = /https?:\/\/[^\s<>"'`]+/gi;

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
 * 호스트 → kind 선분류(스펙 §4: huggingface.co→hf · github.com→github · arxiv.org/doi.org→paper ·
 * 그 외→official 후보). 서브도메인(`www.github.com` 등)도 같은 kind. 반환 타입이 SSOT 파생이라
 * kind가 줄면 여기가 컴파일에서 깨지고, 늘면 폴백(official)으로 무해하다 — 새 kind에 호스트를
 * 배정하려면 이 함수에 갈래를 더한다.
 */
function kindForHost(hostname: string): BenchmarkLinkKind {
  const h = hostname.toLowerCase();
  const is = (domain: string) => h === domain || h.endsWith(`.${domain}`);
  if (is("huggingface.co")) return "hf";
  if (is("github.com")) return "github";
  if (is("arxiv.org") || is("doi.org")) return "paper";
  return "official";
}

/**
 * 원문에서 벤치마크 표기 주변 창(±`FOOTNOTE_WINDOW_CHARS`자)에 걸치는 http(s) URL을 캔다.
 *
 * - 창 판정은 **원문 전체를 한 번 스캔한 URL 스팬과 창의 겹침**으로 한다 — 창 조각을 잘라 그 안에서
 *   다시 찾으면 경계에 걸린 URL이 반토막(유효해 보이는 오답)으로 나온다.
 * - 꼬리 구두점(`.`·`,`·짝 없는 `)` 등 각주 관례)을 떼고, 같은 URL은 첫 등장 순서로 접는다.
 * - `fullText`가 null이거나 표기가 비면 빈 결과(관용) — 원문 없는 논문은 후보 없음일 뿐 실패가 아니다.
 */
export function extractFootnoteUrls(
  fullText: string | null,
  spellings: readonly string[],
): FootnoteUrlCandidate[] {
  if (fullText == null || fullText === "") return [];

  // 1) 표기 등장 위치들로 창을 연다(대소문자 무시 — 헤더 ⚠ 참조).
  const lower = fullText.toLowerCase();
  const windows: { start: number; end: number }[] = [];
  for (const spelling of spellings) {
    const needle = spelling.trim().toLowerCase();
    if (needle === "") continue;
    let i = lower.indexOf(needle);
    while (i >= 0) {
      windows.push({
        start: Math.max(0, i - FOOTNOTE_WINDOW_CHARS),
        end: i + needle.length + FOOTNOTE_WINDOW_CHARS,
      });
      i = lower.indexOf(needle, i + 1);
    }
  }
  if (windows.length === 0) return [];

  // 2) 전체 스캔한 URL 스팬 중 어느 창과든 겹치는 것만 채택 → 구두점 제거 → 중복 접기.
  const byUrl = new Map<string, FootnoteUrlCandidate>();
  for (const m of fullText.matchAll(URL_RE)) {
    const start = m.index;
    const end = start + m[0].length;
    if (!windows.some((w) => start <= w.end && w.start <= end)) continue;
    const url = stripTrailingPunctuation(m[0]);
    if (byUrl.has(url)) continue;
    let hostname: string;
    try {
      hostname = new URL(url).hostname;
    } catch {
      continue; // 정규식은 통과했지만 URL로 안 서는 조각 — 후보 자격 없음
    }
    byUrl.set(url, { kind: kindForHost(hostname), url });
  }
  return [...byUrl.values()];
}

// ── 참고문헌 매칭 ────────────────────────────────────────────────────────────

/** 입력 행 — `paper_references` 실물에서 필요한 두 컬럼만 구조 타입으로(스키마 파생·값 import 없음). */
export type ReferenceRowInput = Pick<typeof paperReferences.$inferSelect, "citedTitle" | "citedArxivId">;

/** 매칭된 서지 후보. `paperUrl`은 arXiv id가 있을 때만 — 없으면 null(추측 URL 금지가 우선, 스펙 §4). */
export type ReferenceCandidate = { title: string; arxivId: string | null; paperUrl: string | null };

/**
 * 토큰화 — 소문자화 → 하이픈 제거 → 비문자·비숫자 경계로 분할. 하이픈을 **구분자가 아니라 무(無)로**
 * 다루는 것이 요점이다: 표기 `sst2`와 제목 `SST-2`가 같은 토큰 `sst2`로 만난다(구분자로 다루면
 * `sst`·`2` 두 토큰이 되어 `sst2`와 어긋난다).
 */
function tokensOf(s: string): string[] {
  return s.toLowerCase().replace(/-/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/**
 * 참고문헌 중 벤치마크 명칭 토큰이 제목에 **전부** 들어간 항목만 후보로 남긴다(대소문자·하이픈 무시).
 * 그 서지가 원 논문 링크의 결정론 후보가 된다 — "Measuring Massive Multitask Language Understanding"
 * → mmlu의 paper 링크(스펙 §4 로컬 증거 2). 표기 여러 개 중 하나라도 전 토큰이 닿으면 후보.
 * 같은 서지(제목·arXiv id 동일)가 여러 출처 논문의 refs로 겹쳐 오면 하나로 접는다(입력 순서 보존).
 */
export function matchReferenceCandidates(
  refs: readonly ReferenceRowInput[],
  spellings: readonly string[],
): ReferenceCandidate[] {
  // 토큰 0개 표기는 제외 — 공집합은 어떤 제목에도 "전부 포함"이라 전 항목이 후보가 되는 오답.
  const spellingTokens = spellings.map(tokensOf).filter((t) => t.length > 0);
  if (spellingTokens.length === 0) return [];

  const out: ReferenceCandidate[] = [];
  const seen = new Set<string>();
  for (const ref of refs) {
    const title = ref.citedTitle?.trim() ?? "";
    if (title === "") continue; // 제목 없는 스텁은 매칭 근거가 없다
    const titleTokens = new Set(tokensOf(title));
    if (!spellingTokens.some((ts) => ts.every((t) => titleTokens.has(t)))) continue;
    const arxivId = ref.citedArxivId?.trim() || null;
    const key = `${title.toLowerCase()}|${arxivId ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ title, arxivId, paperUrl: arxivId ? `https://arxiv.org/abs/${arxivId}` : null });
  }
  return out;
}
