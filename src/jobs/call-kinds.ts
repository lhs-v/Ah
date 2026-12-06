/**
 * 호출 종류 선언(호출 종류 설계 §3) — 잡 아래 한 단계. **잡 = 언제·얼마나, 호출 종류 = 무엇을 묻나.**
 *
 * 한 곳에 두는 것: 화면 이름 · 줄임말 · 하는 일 한 줄 · 도구(웹 검색) · 집 잡. 종류를 가리키는 말과 도구 정책은 여기 한 벌이고,
 * 검증 러너가 `verifier.kindOf(대상)`의 종류로 `allowedToolsFor`를 읽는다(검증기는 도구를 따로 선언하지 않는다). 잡이 부르는 종류의 목록은 JOB_META[*].kinds(registry-meta.ts — 잡 안 순서)다.
 * 종류 추가 = 이 표 1건 + call-kind-ids.ts 1값 + 그 종류를 부르는 잡의 kinds 1칸 + 프롬프트·파서·저장(kind 디스패치 관례).
 *
 * ⚠ "use client" 화면이 읽는다 — 값 import 금지(drizzle·@/db). tests/jobs/registry-meta.test.ts "클라 번들 규율"이 소스를 읽어 핀한다.
 */
import type { JobId } from "./ids";
import type { CallKindId } from "./call-kind-ids";

export type CallKindMeta = {
  id: CallKindId;
  /** 화면 이름 — 종류를 가리키는 말은 이것 한 벌이다(설계 §7.1). */
  label: string;
  /** 줄임말 — 회차 줄·좁은 칸에서 종류를 가리킨다(예: 저자 검증 "신원 4 · 지금 소속 2"). */
  short: string;
  /** 하는 일 한 줄 — 운영 화면 문구(설계 §7.1: 하는 일을 쓰고, 페이지 칸 이름을 동작 이름처럼 쓰지 않는다). 실제 동작과 같은 말이어야 한다. */
  does: string;
  /** 웹 검색: always = 늘 쓴다 · never = 안 쓴다 · benchmark-only = 벤치마크 페이지의 절에만(절 보강 — 채울 links·hfId가 남았을 때). */
  webSearch: "always" | "never" | "benchmark-only";
  /** 집 잡 — 모델 설정을 물려받는 잡(설계 §5). 부르는 잡이 여럿이어도 집은 하나다(연결 제안은 정리 노트 잡도 부르지만 집은 연결 제안 잡). */
  home: JobId;
};

export const CALL_KINDS: Record<CallKindId, CallKindMeta> = {
  // 출처: src/jobs/runners/note.ts writeNote(본문 전량 투입 → 노트 저장 — 노트가 없거나 원문·프롬프트 버전이 바뀐 논문이 대상)
  note: {
    id: "note", label: "정리 노트 쓰기", short: "노트", webSearch: "never", home: "note",
    does: "논문 본문 전체를 읽고 정리 노트를 씁니다.",
  },
  // 출처: src/notes/prompts.ts buildSuggestPrompt(taskLinks·conceptLinks·benchmarkLinks) · 정리 노트 잡이 노트 직후 이어 붙이고 연결 제안 잡이 다시 뽑는다
  suggest: {
    id: "suggest", label: "연결 제안 뽑기", short: "연결 제안", webSearch: "never", home: "suggest",
    does: "논문과 서재의 개념 · 태스크 · 벤치마크 사이에 이을 만한 연결을 뽑습니다.",
  },
  // 출처: src/jobs/runners/enrich.ts(개념·태스크·벤치마크 1종이 한 호출) · src/notes/run-enrich.ts enrichAllowedTools(벤치마크만 웹 검색 — 종마다 판단은 거기서)
  "concept-sections": {
    id: "concept-sections", label: "개념 페이지 글 보강", short: "개념 글", webSearch: "benchmark-only", home: "enrich",
    does: "개념 · 태스크 · 벤치마크 페이지의 절을 연결 논문의 노트 발췌로 채웁니다.",
  },
  // 출처: src/verify/author/prompt.ts buildAuthorPrompt(신원 판정 + 프로필 소개 한 절 + 링크 + 지금 소속 제안 — AFFILIATION_SCHEMA, 적히는 것은 apply.ts가 그 문장이 페이지에 있을 때뿐) · factory.ts(웹 검색)
  "author-identity": {
    id: "author-identity", label: "저자 신원 확인·프로필", short: "신원", webSearch: "always", home: "verify.author",
    does: "이름이 같은 다른 사람이 한 페이지에 섞이지 않았는지 Semantic Scholar와 웹 검색으로 확인하고, 소개와 링크를 쓰고, 지금 소속도 함께 찾습니다.",
  },
  // 출처: src/verify/author/prompt.ts buildAffiliationPrompt(지금 소속만 묻는 짧은 호출) · apply.ts(문장이 페이지에 있을 때만 적고 아니면 인박스)
  "author-affiliation": {
    id: "author-affiliation", label: "저자 지금 소속 찾기", short: "지금 소속", webSearch: "always", home: "verify.author",
    does: "지금 소속을 직접 적은 페이지를 찾아, 그 문장이 페이지에 실제로 있을 때만 적습니다. 못 찾으면 찾은 것을 인박스에 남깁니다.",
  },
  // 출처: src/verify/institution/prompt.ts(promote 모드 — 소속 표기 20개 묶음) · factory.ts(웹 검색)
  "institution-promote": {
    id: "institution-promote", label: "소속 표기를 기관으로 묶기", short: "표기 묶기", webSearch: "always", home: "verify.institution",
    does: "논문에 적힌 소속 표기를 웹 검색으로 확인해 기관으로 묶습니다.",
  },
  // 출처: src/verify/institution/prompt.ts(initial·refresh 모드 — 프로필 소개 한 절 + 링크) · factory.ts(웹 검색)
  "institution-profile": {
    id: "institution-profile", label: "기관 프로필 쓰기", short: "프로필", webSearch: "always", home: "verify.institution",
    does: "기관이 어떤 곳인지 소개와 링크를 씁니다.",
  },
  // 출처: src/verify/benchmark/prompt.ts · factory.ts(links·hfId의 웹 확인)
  "benchmark-verify": {
    id: "benchmark-verify", label: "새 벤치마크 확인", short: "벤치마크", webSearch: "always", home: "verify.benchmark",
    does: "정리 노트가 제안한 새 벤치마크를 웹 검색으로 확인합니다.",
  },
  // 출처: src/verify/citation/factory.ts(도구 없음 — 재료가 서재에 다 있다) · prompt.ts(20쌍 묶음)
  "citation-verify": {
    id: "citation-verify", label: "인용 쌍 판정", short: "인용 쌍", webSearch: "never", home: "verify.citation",
    does: "서재 논문 사이의 인용이 맞는지 판정합니다.",
  },
  // 출처: src/verify/venue/prompt.ts · select.ts(VenueGapSection "unlinked"·"unpublished" — 출처 미연결 후보 · 출처가 없는 논문) · factory.ts(웹 검색)
  "venue-place": {
    id: "venue-place", label: "실린 곳 찾기", short: "실린 곳", webSearch: "always", home: "verify.venue",
    does: "논문이 실린 학회 · 저널을 웹 검색으로 찾습니다.",
  },
  // 출처: src/verify/venue/prompt.ts · select.ts(VenueGapSection "yearless" — 출처는 있는데 실린 해가 없는 논문) · factory.ts(웹 검색)
  "venue-year": {
    id: "venue-year", label: "실린 해 찾기", short: "실린 해", webSearch: "always", home: "verify.venue",
    does: "실린 곳은 알고 해만 모르는 논문의 해를 찾습니다.",
  },
  // 출처: src/jobs/runners/affiliations.ts(첫 쪽 글 + 서재 저자 목록 → 저자마다 적힌 소속 · 웹 검색 없음)
  "first-page": {
    id: "first-page", label: "첫 쪽 소속 읽기", short: "첫 쪽", webSearch: "never", home: "affiliations",
    does: "논문 첫 쪽에서 저자마다 적힌 소속을 읽습니다.",
  },
  // 출처: src/curate/prompt.ts(출력 merge·rename·split·discard — merge·rename은 바로 적용, split·discard는 제안으로)
  curate: {
    id: "curate", label: "개념 목록 정리", short: "정리", webSearch: "never", home: "curate",
    does: "개념 목록에서 합치거나 이름 표기를 바로잡거나 나누거나 지울 것을 고릅니다.",
  },
  // 출처: src/recommend/llm-hint.ts(과제마다 서재와 다른 접근을 쓰는 후보를 물어 그 자리의 가점으로 쓴다)
  "recommend-approach": {
    id: "recommend-approach", label: "다른 접근 후보 고르기", short: "다른 접근", webSearch: "never", home: "recommend",
    does: "주간 추천에서 다른 접근의 후보를 고릅니다.",
  },
};

/** 웹 검색 도구 — 공급자 중립 어휘다(src/notes/llm-provider.ts가 codex에서는 `--search`로 옮긴다). */
const WEB_SEARCH_TOOLS: readonly string[] = ["WebSearch"];

/**
 * 이 종류의 호출이 쓰는 도구 — `--allowedTools`의 원천(검증 러너가 대상의 종류로 읽는다). 웹 검색을 늘 쓰는 종류만 ["WebSearch"]이고
 * 나머지는 undefined = 도구 없음이다(`--allowedTools`가 안 붙는다 — buildClaudeArgs 계약).
 * "benchmark-only"(절 보강)도 undefined다: 그 도구는 호출마다 대상 종이 정하므로(벤치마크이고 채울 links·hfId가 남았을 때만 —
 * run-enrich.ts enrichAllowedTools·benchmarkNeedsLinkSearch) 종류 값 하나로 답할 수 없다. 절 보강은 이 함수를 읽지 않는다.
 */
export function allowedToolsFor(kind: CallKindId): readonly string[] | undefined {
  return CALL_KINDS[kind].webSearch === "always" ? WEB_SEARCH_TOOLS : undefined;
}
