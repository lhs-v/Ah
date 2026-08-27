/**
 * 벤치마크 형상의 로컬 증거(검증 라인 스펙 §4 — E-Task 3에서 src/verify/local-evidence.ts에서 이사한
 * 벤치마크 전용 절반): ① 각주 URL의 **호스트→links kind 선분류**(kindForHost — kind 어휘가 벤치마크
 * links의 SSOT 파생) ② **참고문헌 제목 매칭**(matchReferenceCandidates — 약어 채널이 벤치마크 명명
 * 관례(MMLU=제목 이니셜의 연속 부분열류)에 묶인다). 범용 조각(표기 창 URL 추출 extractFootnoteUrls)은
 * ../local-evidence.ts에 남았고, 여기는 그 위에 벤치마크 의미를 얹는다.
 *
 * 소비처: 벤치마크 검증 프롬프트 빌더(./prompt.ts)가 이 결과를 "원문이 제시한 후보"로 싣는다.
 * 두 함수 모두 DB·LLM을 모른다 — 입력은 행·문자열뿐(결정론·순수).
 *
 * ⚠ 참고문헌 매칭의 정직한 한계: 명칭이 원 논문 제목과 **무관한** 부류 — GSM8K("Training Verifiers
 * to Solve Math Word Problems")·HumanEval("Evaluating Large Language Models Trained on Code") — 는
 * 토큰 포함·이니셜 약어 어느 채널로도 못 만난다. 로컬 증거는 후보 공급이지 완전성 약속이 아니고,
 * 그 빈틈은 스펙 §4의 "빠진 것만 웹에서 보완"(LLM 웹검색 폴백)이 처방이다.
 */
import type { paperReferences } from "@/db/schema";
// kind 어휘의 SSOT는 schema.ts(BENCHMARK_LINK_KINDS → benchmarks.links $type)이고, notes/types.ts가
// 이미 그 $type에서 파생한 타입을 export한다 — 여기서도 리터럴 재선언 없이 그 파생만 문다.
import type { BenchmarkLinkKind } from "@/notes/types";
import { extractFootnoteUrls } from "@/verify/local-evidence";

/** 원문 각주 URL 후보 한 건 — kind는 호스트 선분류(아래 kindForHost). */
export type FootnoteUrlCandidate = { kind: BenchmarkLinkKind; url: string };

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
 * 원문 표기 창 URL 추출(범용 조각) + 호스트 kind 선분류(벤치마크 형상)의 합성 — prompt.ts가 부르는
 * 유일한 각주 채널 입구. 순서·중복 접기·자격 게이트는 전부 extractFootnoteUrls의 계약이고(반환
 * 항목은 전 항목 `new URL` 통과 보장 — 그 헤더), 여기는 kind만 얹는다.
 */
export function extractBenchmarkFootnoteUrls(
  fullText: string | null,
  spellings: readonly string[],
): FootnoteUrlCandidate[] {
  return extractFootnoteUrls(fullText, spellings).map((url) => ({
    kind: kindForHost(new URL(url).hostname),
    url,
  }));
}

// ── 참고문헌 매칭 ────────────────────────────────────────────────────────────

/** 입력 행 — `paper_references` 실물에서 필요한 컬럼만 구조 타입으로(스키마 파생·값 import 없음). */
export type ReferenceRowInput = Pick<
  typeof paperReferences.$inferSelect,
  "citedTitle" | "citedArxivId" | "citedS2Id"
>;

/** 매칭된 서지 후보. `paperUrl`은 arXiv id가 있을 때만 — 없으면 null(추측 URL 금지가 우선, 스펙 §4).
 *  `s2Id`는 스펙 §4가 명시한 둘째 식별자("arXiv id·S2") — URL은 안 만들고 프롬프트 재료로만 동반한다. */
export type ReferenceCandidate = {
  title: string;
  arxivId: string | null;
  s2Id: string | null;
  paperUrl: string | null;
};

/**
 * slug당 참고문헌 후보 상한. MATH·GLUE처럼 명칭이 단일 범용어 토큰인 벤치마크는 무관한 제목 다수에
 * 과매칭한다 — 상한(입력 순서 그대로 앞에서 자름 = 결정론 유지)으로 꼬리를 막고, 상한 안에 살아남은
 * 오탐은 LLM 중재에 맡긴다(후보는 "원문이 제시한 후보"라는 힌트지 판정이 아니다 — 스펙 §4 프롬프트).
 */
const MAX_REFERENCE_CANDIDATES = 5;

/**
 * 약어 채널의 최소 길이. 2글자 약어(QA·IR류)는 제목 이니셜과의 우연 일치가 흔해 오탐이 정보를
 * 이긴다 — 연속 부분열 요구(아래)와 함께 이 채널의 오탐 방어 두 축이다.
 */
const MIN_ACRONYM_LEN = 3;

/**
 * 토큰화 — 소문자화 → 하이픈 제거 → 비문자·비숫자 경계로 분할. 하이픈을 **구분자가 아니라 무(無)로**
 * 다루는 것이 요점이다: 표기 `sst2`와 제목 `SST-2`가 같은 토큰 `sst2`로 만난다(구분자로 다루면
 * `sst`·`2` 두 토큰이 되어 `sst2`와 어긋난다).
 */
function tokensOf(s: string): string[] {
  return s.toLowerCase().replace(/-/g, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** 제목 단어들의 이니셜 문자열 — "measuring massive multitask language understanding" → "mmmlu".
 *  여기서는 하이픈도 구분자다(이니셜은 단어 나눔이 목적 — 하이픈 무(無) 처리는 토큰 채널의 규칙). */
function initialsOf(title: string): string {
  return title.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.charAt(0)).join("");
}

/** 약어 채널용 정규화 — 영숫자만 남긴다("gsm-8k" → "gsm8k"). */
function normalizedAcronymOf(spelling: string): string {
  return spelling.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/**
 * 참고문헌 중 벤치마크 명칭이 제목에 닿는 항목만 후보로 남긴다. 채널은 둘이고 하나만 닿으면 된다:
 *
 * 1. **토큰 포함**: 명칭 토큰이 제목에 전부 들어간다(대소문자·하이픈 무시) — SQuAD류(제목이 명칭을
 *    그대로 실은 부류).
 * 2. **이니셜 약어**: 정규화 표기(영숫자만·길이 ≥`MIN_ACRONYM_LEN`)가 제목 단어 이니셜 문자열의
 *    **연속 부분열**이다 — MMLU("Measuring Massive Multitask Language Understanding" → "mmmlu" ⊇
 *    "mmlu")·GLUE류(약어 = 제목 이니셜, 스펙 §4의 대표 예). 연속성 요구가 산재 이니셜 우연 일치
 *    ("Abstract Reasoning over Concepts" → aroc ⊉ arc)를 거른다.
 *
 * 그 서지가 원 논문 링크의 결정론 후보가 된다(스펙 §4 로컬 증거 2). 명칭이 제목과 무관한 부류
 * (GSM8K·HumanEval류)는 두 채널 모두 밖 — 헤더 ⚠(웹검색 폴백이 처방). 같은 서지(제목·arXiv id
 * 동일)가 여러 출처 논문의 refs로 겹쳐 오면 하나로 접고, 후보는 입력 순서 그대로 최대
 * `MAX_REFERENCE_CANDIDATES`건이다(상한 근거는 상수 주석).
 */
export function matchReferenceCandidates(
  refs: readonly ReferenceRowInput[],
  spellings: readonly string[],
): ReferenceCandidate[] {
  // 토큰 0개 표기는 제외 — 공집합은 어떤 제목에도 "전부 포함"이라 전 항목이 후보가 되는 오답.
  const spellingTokens = spellings.map(tokensOf).filter((t) => t.length > 0);
  const acronyms = spellings.map(normalizedAcronymOf).filter((a) => a.length >= MIN_ACRONYM_LEN);
  if (spellingTokens.length === 0 && acronyms.length === 0) return [];

  const out: ReferenceCandidate[] = [];
  const seen = new Set<string>();
  for (const ref of refs) {
    if (out.length >= MAX_REFERENCE_CANDIDATES) break;
    const title = ref.citedTitle?.trim() ?? "";
    if (title === "") continue; // 제목 없는 스텁은 매칭 근거가 없다
    const titleTokens = new Set(tokensOf(title));
    const tokenHit = spellingTokens.some((ts) => ts.every((t) => titleTokens.has(t)));
    const initials = initialsOf(title);
    const acronymHit = acronyms.some((a) => initials.includes(a));
    if (!tokenHit && !acronymHit) continue;
    const arxivId = ref.citedArxivId?.trim() || null;
    const key = `${title.toLowerCase()}|${arxivId ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      title,
      arxivId,
      s2Id: ref.citedS2Id?.trim() || null,
      paperUrl: arxivId ? `https://arxiv.org/abs/${arxivId}` : null,
    });
  }
  return out;
}
