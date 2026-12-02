// 노트 타입·파서(H-1 §2·§3) — LLM 출력의 수동 검증(zod 미사용 — 저장소 관례: 검증 실패는 throw→재시도).
// 용어 규칙(§2): 연구 용어 영어 보존은 프롬프트(§ Task 4) 책임 — 파서는 구조만 검증한다.
//
// ⚠ 이 파일은 **클라이언트 번들에 실린다**("use client" 컴포넌트가 import한다). 런타임 import는
// 순수 타입·순수 함수로 유지할 것 — DB 스키마·drizzle을 값으로 끌어오면 브라우저 번들이 따라 무거워진다.
import type { EntityKind, SectionKey } from "@/classify/entity-description";
// links 어휘·형태의 SSOT는 schema.ts(benchmarks.links의 $type ← BENCHMARK_LINK_KINDS)다. 여기서는
// **타입만** 끌어온다 — 위 헤더의 이유(클라이언트 번들) 그대로라 값 import가 금지고, SectionKey가
// SECTION_KEYS를 타입으로만 무는 것과 같은 규율이다. 런타임 검증용 값 집합은 아래
// BENCHMARK_LINK_KIND_SET이 Record<K, true>로 다시 세운다(kind가 늘거나 줄면 tsc가 거기서 빨개진다).
import type { benchmarks } from "@/db/schema";

/** 새 엔티티(isNew) 제안의 논문당 채널별 상한(인박스 여정 §5) — **여기가 단일 원천**이다(R1).
 *  schema에 두지 않는 이유는 위 헤더의 클라이언트 번들 규율이다: 이 파일은 "use client" 컴포넌트의
 *  import 그래프에 있어 `@/db/schema`를 **값으로** 끌어오면 drizzle이 브라우저 번들에 따라 들어간다
 *  (SectionKey가 SECTION_KEYS를 타입으로만 무는 것과 같은 규율). 이 숫자를 읽는 곳은 둘 — 상한을 실제로
 *  자르는 parseSuggestOutput(이 파일)과 LLM에게 그 숫자를 말하는 프롬프트(prompts.ts가 "./types"에서 읽는다).
 *  거울·typeof 핀은 두지 않는다: 값이 한 곳뿐이면 어긋날 자리도 없다. */
export const SUGGEST_NEW_CAP = 3 as const;

// group(H-1e C+D): 11섹션을 4개 서사 단계로 묶는다(왜→무엇·어떻게→결과→평가). 순수 상수라 재생성 불요.
//   note-view가 그룹 경계에 헤더를 넣고 목차를 그룹으로 접는다.
export const NOTE_SECTIONS = [
  { key: "background", label: "연구 배경·동기", group: "motivation" },
  { key: "prior_limits", label: "기존 접근법 한계", group: "motivation" },
  { key: "problems", label: "핵심 문제", group: "approach" },
  { key: "framework", label: "프레임워크", group: "approach" },
  { key: "principles", label: "핵심 원리", group: "approach" },
  { key: "components", label: "주요 구성요소", group: "approach" },
  { key: "flow", label: "전체 프로세스 흐름", group: "approach" },
  { key: "experiments", label: "실험 결과·성능·비용", group: "result" },
  { key: "comparison", label: "기존 방법 비교·ablation", group: "result" },
  { key: "use_cases", label: "실제 use case", group: "eval" },
  { key: "limitations", label: "한계", group: "eval" },
] as const;
export type NoteSectionKey = (typeof NOTE_SECTIONS)[number]["key"];
export type NoteSectionGroup = (typeof NOTE_SECTIONS)[number]["group"];

// 그룹 한국어 라벨(note-view 그룹 헤더·목차 소제목). motivation=왜·approach=무엇·어떻게·result=결과·eval=평가.
export const NOTE_GROUP_LABEL: Record<NoteSectionGroup, string> = {
  motivation: "동기",
  approach: "접근",
  result: "결과",
  eval: "평가",
};

// 앵커 3단계(H-1c 사용자): 완전일치=exact(정확)·근사일치=near(주의, 표현 변형 — 결정론 n-gram)·
//   무매칭=none(미배치). 학술 인용은 원문을 그대로 안 옮기므로 표현 변형이 정상 — near를 할루시네이션과 구분한다.
export type AnchorMatch = "exact" | "near" | "none";
// yRatio(H-1b): 검증 성공 시 페이지 내 세로 위치 근사(0~1) — 리더 점프 정밀도. none·page null이면 undefined.
// verified(호환): exact||near — 기존 소비처(있으면) 안전. match가 세 등급의 진실.
// score(H-1e): near 판정 시 best.dice(3-gram Dice 유사도, 0~1) 보존 — 툴팁·칩에서 유사도 노출 재료. exact/none이면 undefined.
export type NoteAnchor = { quote: string; page: number | null; verified: boolean; match?: AnchorMatch; yRatio?: number; score?: number };
export type NoteSection = { md: string; anchors: NoteAnchor[]; status: "ok" | "insufficient" | "na" };
export type NoteSections = Record<NoteSectionKey, NoteSection>;
export type NoteSignals = { concepts: string[]; methods: string[]; problems: string[] };

// summary(h1-4 A): "이게 무슨 논문인가" 2~5줄 리드 요약(핵심 기여 중심). NoteSections와 별개 최상위.
//   NOTE_SECTIONS 순회에 끼면 안 되므로(그룹·목차·순번 대상이 아님) 별도 타입으로 둔다.
//   DB엔 sections._summary 특수 키로 저장(마이그레이션 회피 — 아래 SUMMARY_KEY). 렌더는 note-view가 최상단 리드 블록으로.
// D-1 Task 3(스키마 대칭): 11섹션은 status(ok/insufficient/na)를 갖는데 summary만 없어 요약 근거가
//   부족해도 정직 표기 경로가 없었다(5편 리뷰 중 4편 지적). 11섹션 어휘와 통일하되 na는 요약(리드 블록
//   자체가 없거나 있거나 둘 중 하나 — "해당 없음"이 성립하지 않음)엔 부적합해 제외한다. optional인 이유는
//   status 없는 기존 노트를 ok로 간주하는 하위호환(getNoteSummary가 기본값을 채운다) 때문.
export type NoteSummary = { md: string; anchors: NoteAnchor[]; status?: "ok" | "insufficient" };

// sections jsonb 안에 리드 요약을 담는 특수 키(NOTE_SECTIONS 11키와 겹치지 않는 밑줄 접두). 이 키는
//   NOTE_SECTIONS 순회 대상이 아니라 렌더·검증이 별도 처리한다(스키마 무변경으로 summary 저장).
export const SUMMARY_KEY = "_summary" as const;

/** 개요 섹션 DOM id(note-view가 부여·PDF→개요 역점프가 대상으로 삼는 단일 계약). 양쪽이 이 함수를 써
 *  id 규칙이 드리프트하지 않게 한다(H-1e 2차 역방향 배선). */
export function noteSectionElementId(sectionKey: string): string {
  return `note-sec-${sectionKey}`;
}

export type NoteOutput = { summary: NoteSummary; sections: NoteSections; signals: NoteSignals };
export type NoteProposal = { slug: string; reason: string; quotes: string[]; isNew?: boolean };
// benchmarkLinks(벤치마크 엔티티 Task 4·h1-6): conceptLinks와 완전 동형 채널 — 같은 NoteProposal·같은
// toProposal 근거 판정(quotes 없어도 reason이면 생존). 구 출력(h1-5 이전)엔 키가 없어 []로 착지.
// droppedOverCap(인박스 여정 §5·T6): 상한에 걸려 버린 isNew 제안 수(개념+벤치마크 합산). 구 area 제안
// 필드는 h1-7에서 폐지됐다 — 구 출력의 그 키는 조용히 무시한다(파싱 실패로 만들면 구 노트 재파싱이 죽는다).
export type SuggestOutput = { taskLinks: NoteProposal[]; conceptLinks: NoteProposal[]; benchmarkLinks: NoteProposal[]; droppedOverCap: number };

const EMPTY_SECTION: NoteSection = { md: "", anchors: [], status: "na" };

/** 저장된 sections(jsonb)에서 리드 요약을 꺼낸다(h1-4 A). _summary가 없거나 이상형이면 null —
 *  구 노트(summary 신설 전)는 항상 null이라 렌더가 리드 블록을 안 그린다(하위호환). 순수·방어적.
 *  D-1 Task 3: status를 통과시키되, status 필드가 없던 구 노트(신설 전 저장분)는 ok로 간주 —
 *  소비처(note-view)가 12키(11섹션+summary)를 균일 순회할 때 매번 존재 여부를 따로 안 따져도 된다. */
export function getNoteSummary(sections: NoteSections): NoteSummary | null {
  const su = (sections as Record<string, unknown>)[SUMMARY_KEY] as { md?: unknown; anchors?: unknown; status?: unknown } | undefined;
  if (!su || typeof su !== "object" || typeof su.md !== "string" || su.md.trim() === "") return null;
  const anchors = Array.isArray(su.anchors) ? (su.anchors as NoteAnchor[]) : [];
  const status = su.status === "insufficient" ? "insufficient" : "ok";
  return { md: su.md, anchors, status };
}

/** JSON 문자열 안의 유효하지 않은 이스케이프를 관용 처리(H-1e 실사고: LLM이 md에 `\에`·`\_`처럼
 *  JSON 비허용 이스케이프를 넣으면 JSON.parse가 거부). JSON 스펙 허용(`" \ / b f n r t uXXXX`) 외의
 *  `\X`는 백슬래시를 제거해 X만 남긴다. LaTeX 백슬래시(`\alpha`)류 오출력도 이걸로 구제. */
export function sanitizeJsonEscapes(s: string): string {
  return s.replace(/\\(.)/g, (m, c: string) => ("\"\\/bfnrtu".includes(c) ? m : c));
}

/** JSON 문자열 안의 날 제어 문자(U+0000~U+001F)를 이스케이프로(2026-11-26 실사고: 정리 노트 94c8f9c9가 5회 연속 "Bad control character in
 *  string literal"로 실패 — PDF 글꼴 인코딩 잔재(악센트 \u0012·\u0013 · 빼기 \u0002, Elsevier 글꼴)가 본문에 날 글자로 남아 있고(본문 있는 논문
 *  163편), LLM이 그 대목을 인용에 그대로 옮겼다). 글자는 지우지 않는다 — 인용 검증(verify-anchors)이 같은 글자를 가진 본문과 맞추고, 빼기를 잃지
 *  않는다. 문자열 밖(토큰 사이 공백의 줄바꿈)은 그대로. 백슬래시 바로 뒤의 날 제어 문자는 백슬래시를 버리고 그 글자를 이스케이프한다. */
function escapeControlCharsInStrings(s: string): string {
  let out = "";
  let inStr = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (!inStr) {
      if (ch === '"') inStr = true;
      out += ch;
      continue;
    }
    if (ch === "\\") {
      const next = s[i + 1];
      if (next !== undefined && next.charCodeAt(0) >= 0x20) {
        out += ch + next;
        i++;
      }
      continue;
    }
    if (ch === '"') inStr = false;
    const code = ch.charCodeAt(0);
    out += code < 0x20 ? `\\u${code.toString(16).padStart(4, "0")}` : ch;
  }
  return out;
}

/** LLM이 낸 JSON의 복구 한 벌 — 비허용 이스케이프 정리(sanitizeJsonEscapes) + 문자열 안 날 제어 문자 이스케이프. 1차 JSON.parse가 실패했을 때만
 *  부른다(정상 JSON은 손대지 않는다). extractJson과 첫 쪽 소속 답(institutions/printed.ts)이 같이 쓴다 — 재시도 규칙이 갈라지지 않게. */
export function repairLlmJson(s: string): string {
  return escapeControlCharsInStrings(sanitizeJsonEscapes(s));
}

/** 코드펜스·전후 잡담 허용 — 첫 { 부터 마지막 } 까지를 JSON으로 시도(기존 stripJsonFences 계열 관례).
 *  1차 실패 시 repairLlmJson(비허용 이스케이프 · 날 제어 문자)으로 고쳐 재시도(LLM 출력 관용 — 실사고 이력).
 *  export인 이유(검증 라인 V-Task 3): 벤치마크 검증 verdict 파서(src/verify/benchmark/parse.ts)가
 *  같은 관용 규칙으로 JSON을 꺼낸다 — 지역 복제는 펜스·이스케이프 규칙의 드리프트를 만든다. */
export function extractJson(raw: string): unknown {
  const s = raw.indexOf("{");
  const e = raw.lastIndexOf("}");
  if (s < 0 || e <= s) throw new Error("노트 출력에서 JSON을 찾지 못했다");
  const slice = raw.slice(s, e + 1);
  try {
    return JSON.parse(slice);
  } catch {
    return JSON.parse(repairLlmJson(slice)); // 재시도도 실패하면 throw(진짜 깨진 JSON)
  }
}

const strArr = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : [];

/** anchors 배열(quote만) → NoteAnchor[](page/verified는 검증 단계에서). 빈 quote·비배열은 걸러 [] . */
function parseAnchors(v: unknown): NoteAnchor[] {
  return Array.isArray(v)
    ? (v as Array<{ quote?: unknown }>)
        .filter((a) => typeof a?.quote === "string" && (a.quote as string).trim() !== "")
        .map((a) => ({ quote: (a.quote as string).trim(), page: null, verified: false }))
    : [];
}

export function parseNoteOutput(raw: string): NoteOutput {
  const j = extractJson(raw) as { summary?: unknown; sections?: Record<string, unknown>; signals?: Record<string, unknown> };
  if (typeof j !== "object" || j === null || typeof j.sections !== "object" || j.sections === null)
    throw new Error("Pass A 출력에 sections가 없다");
  const sections = {} as NoteSections;
  for (const { key } of NOTE_SECTIONS) {
    const s = (j.sections as Record<string, unknown>)[key] as
      | { md?: unknown; anchors?: unknown; status?: unknown }
      | undefined;
    if (!s || typeof s.md !== "string" || s.md.trim() === "") {
      sections[key] = EMPTY_SECTION; // 미제출·빈 섹션 = na(§2 정직 표기)
      continue;
    }
    // H-1 최종 리뷰 Issue 3: 명시적 na는 md가 있어도 존중 — "해당 없음" 서술이 ok로 승격되면 §2 정직 표기 우회.
    const status = s.status === "na" ? "na" : s.status === "insufficient" ? "insufficient" : "ok";
    sections[key] = { md: s.md, anchors: parseAnchors(s.anchors), status };
  }
  // summary(h1-4 A): 없거나 이상형(문자열 등)이면 빈값 폴백 — 구 노트 하위호환·LLM 출력 불신.
  // D-1 Task 3: status도 11섹션과 같은 어휘로 부여(기본 ok) — na는 요약에 부적합해 제외(§ NoteSummary 주석).
  const su = j.summary as { md?: unknown; anchors?: unknown; status?: unknown } | undefined;
  const summary: NoteSummary =
    su && typeof su === "object" && typeof su.md === "string" && su.md.trim() !== ""
      ? { md: su.md, anchors: parseAnchors(su.anchors), status: su.status === "insufficient" ? "insufficient" : "ok" }
      : { md: "", anchors: [], status: "ok" };
  const sig = (j.signals ?? {}) as Record<string, unknown>;
  return { summary, sections, signals: { concepts: strArr(sig.concepts), methods: strArr(sig.methods), problems: strArr(sig.problems) } };
}

/** 근거(quotes 또는 reason) 없는 제안은 버린다 — 블랙박스 금지(§0). */
function toProposal(v: unknown): NoteProposal | null {
  const p = v as { slug?: unknown; reason?: unknown; quotes?: unknown; isNew?: unknown } | null;
  if (!p || typeof p.slug !== "string" || p.slug.trim() === "") return null;
  const reason = typeof p.reason === "string" ? p.reason.trim() : "";
  const quotes = strArr(p.quotes);
  if (reason === "" && quotes.length === 0) return null;
  return { slug: p.slug.trim(), reason, quotes, isNew: p.isNew === true };
}

/** 새 엔티티(isNew:true) 제안을 **출력 순서대로** SUGGEST_NEW_CAP개까지만 남기고, 버린 수를 함께 준다.
 *  isNew:false는 세지도 자르지도 않는다 — 그쪽은 발명이 아니라 기존 어휘 자동 링크 경로이고(§5f #1),
 *  상한의 목적은 한 논문이 개념·벤치마크 목록을 부풀리는 것을 막는 것이다(스펙 §5). 순서를 보존하는 것이
 *  계약의 절반이다: LLM은 중요한 것부터 쓰므로 앞에서 남기는 것이 "가장 중요한 3개"에 가장 가깝다.
 *  ⚠ 상한은 **dedup 강등 전 파서 층**이다 — LLM이 기존 어휘를 isNew:true로 잘못 낸 false-new가 칸을
 *  먹으면 뒤의 진짜 새 제안이 잘려, 실효 상한이 3보다 낮아진다(사이클 2에서 층 재검토 — T6). */
function capNewProposals(proposals: NoteProposal[]): { kept: NoteProposal[]; dropped: number } {
  const kept: NoteProposal[] = [];
  let newKept = 0;
  let dropped = 0;
  for (const p of proposals) {
    if (p.isNew !== true) { kept.push(p); continue; }
    if (newKept >= SUGGEST_NEW_CAP) { dropped++; continue; }
    newKept++;
    kept.push(p);
  }
  return { kept, dropped };
}

export function parseSuggestOutput(raw: string): SuggestOutput {
  const j = extractJson(raw) as { taskLinks?: unknown; conceptLinks?: unknown; benchmarkLinks?: unknown };
  const arr = (v: unknown) => (Array.isArray(v) ? v.map(toProposal).filter((x): x is NoteProposal => x !== null) : []);
  // 상한은 **근거 판정(toProposal) 뒤**에 건다 — 근거 없어 버려질 제안이 상한 칸을 먹으면 멀쩡한 제안이
  // 대신 잘린다. taskLinks엔 상한이 없다(스펙 §5는 개념·벤치마크만 든다 — 태스크는 CWC 분류축이라
  // 어휘 발명 압력이 다르고, 신규 태스크는 인박스 승인에서 사람이 한 번 더 막는다).
  const concepts = capNewProposals(arr(j.conceptLinks));
  const benchmarksCapped = capNewProposals(arr(j.benchmarkLinks));
  return {
    taskLinks: arr(j.taskLinks),
    conceptLinks: concepts.kept,
    benchmarkLinks: benchmarksCapped.kept,
    droppedOverCap: concepts.dropped + benchmarksCapped.dropped,
  };
}

// ── Pass D(개념·분야 절 보강) 출력 ────────────────────────────────────────────

/** 절 하나를 이 본문으로 바꾸자는 제안. `reason`은 화면 이력에 그대로 실린다(한국어 한 줄). */
export type EnrichSectionProposal = { text: string; reason: string };
/** 절 하나에 대한 판정. `null` = **LLM이 그 절을 답하지 않았다**(무응답·형식 위반·근거 없음). */
/**
 * 처음 쓰는 칸에 쓸 자료를 찾지 못했다는 답(2026-12-02) — 무엇을 찾아봤는지가 그 이유다. 저자·기관 프로필 프롬프트가 빈 칸에만 허락한다
 * (notes/prompts.ts EMPTY_PROFILE_SECTION_NOTE). 저장은 글 없이 이력 not_found 한 줄(section-write.ts).
 */
export type EnrichSectionNotFound = { notFound: string };
export type EnrichSectionOutput = EnrichSectionProposal | "no_change" | EnrichSectionNotFound | null;

/** 본문 제안인가(no_change·not_found·판정 없음이 아니다). */
export function isSectionText(p: EnrichSectionOutput | undefined): p is EnrichSectionProposal {
  return p != null && p !== "no_change" && "text" in p;
}
/** 벤치마크 원본 링크 한 장 — `benchmarks.links`(jsonb `$type`)의 원소에서 **파생**한다(리터럴 재선언
 *  금지 — 두 벌이 되면 한쪽만 고쳐지는 드리프트가 생긴다. 플랜 Self-Review "타입 일관성"). */
export type EnrichBenchmarkLink = NonNullable<typeof benchmarks.$inferSelect["links"]>[number];
export type BenchmarkLinkKind = EnrichBenchmarkLink["kind"];

/**
 * 절 어휘의 원천은 `db/schema.ts`의 `SECTION_KEYS`다. 여기서 **값이 아니라 타입만** 끌어오는 이유는
 * 이 파일이 클라이언트 번들에 실리기 때문이다(`note-anchor-chips.tsx`·`paper-tabs.tsx`가 "use client").
 * 값을 import하면 drizzle·pg 스키마가 브라우저 번들을 따라 들어간다. `import type`은 컴파일에서
 * 지워지므로 그 비용 없이 원천에는 묶인다 — 절이 늘면 아래 객체 리터럴에 키가 빠져 tsc가 빨개진다.
 *
 * `links`·`hfId`(벤치마크 엔티티 Task 5)는 **benchmark 출력 전용**이다 — 개념·분야 파싱에서는 항상
 * null(출력에 실려 와도 무시 — 프롬프트가 요구한 적 없는 창작이라 관용으로 버린다). benchmark에서
 * links의 null과 []는 다르다: null = 무응답·비배열(판정 없음), [] = 탐색했는데 못 찾음(판정 있음).
 * 다만 인입은 둘 다 저장하지 않으므로(ingest-enrich.ts — []를 저장하면 "비어 있을 때만" 가드가 영구히
 * 닫힌다) 그 구분은 지금 집계·로그 재료일 뿐이다.
 *
 * 전수 Record가 아니라 **Partial**인 것이 절 4개(개념 층 T8)의 계약이다 — 이 파서는 절 어휘 전량을
 * 관용적으로 읽지만, 그 키 집합이 "이 kind에게 실제로 물은 절"이라는 보장은 **아니다**. 묻는 절을
 * 정하는 표는 서버 전용 모듈에 산다(classify/entity-kind-tables.ts `PROMPT_SECTION_KEYS`) — 이 파일은
 * 클라 번들에 실려 그 표를 값으로 들 수 없으므로(위 문단), 좁히는 일은 인입이 한다
 * (ingest-enrich.ts가 그 표로 슬라이스해 `SectionProposals`를 만든다 — 키 부재 = 무접촉).
 * Partial은 그 사실의 타입 판이다: 새 소비처가 `out.related`를 곧바로 읽고 `null`(판정 없음)을
 * 사실로 취급하는 대신 표를 거치게 만든다.
 */
export type EnrichOutput = Partial<Record<SectionKey, EnrichSectionOutput>> & {
  links: EnrichBenchmarkLink[] | null;
  hfId: string | null;
};

/**
 * 절 제안 하나를 읽는다. **근거 없는 변경은 버린다**(§0 블랙박스 금지 — Pass B의 `toProposal`과 같은 판단).
 *
 * `text`가 비면 버리는 건 안전 문제다(빈 본문으로 절을 덮으면 페이지가 지워진다). `reason`이 없을 때도
 * 버리는 것은 선택이었다: 본문을 살리고 이유만 비울 수도 있었지만, 그러면 화면 이력에 "무엇이 왜
 * 바뀌었는지 없는 변경"이 남고 프롬프트의 `reason` 요구가 장식이 된다. 버려도 파괴적이지 않다 —
 * null은 인입에서 `no_change`로 착지해 기준선을 갱신하고, 다음 회차(새 논문·버전 상향)에 다시 묻는다.
 *
 * export인 이유(저자 사이클 T5): 저자 검증기 파서(src/verify/author/parse.ts)가 같은 절 제안 규율로 읽는다.
 */
export function toEnrichSection(v: unknown): EnrichSectionOutput {
  if (v === "no_change") return "no_change";
  // `Array.isArray`는 **동치 가드**다(스펙 리뷰 확인) — 배열은 문자열 `text`/`reason` 속성을 가질 수
  // 없어 아래 검사에서 어차피 null이 된다. 그래도 남기는 이유는 의도 표기다: 절 제안은 객체 하나이지
  // 목록이 아니라는 것을, 다음 사람이 배열 케이스를 만났을 때 여기서 바로 읽게 한다.
  if (v == null || typeof v !== "object" || Array.isArray(v)) return null;
  // 찾을 수 없음(2026-12-02) — 무엇을 찾아봤는지가 비면 판정이 없는 것과 같다.
  if ("not_found" in v) {
    const why = (v as { not_found?: unknown }).not_found;
    return typeof why === "string" && why.trim() !== "" ? { notFound: why.trim() } : null;
  }
  const p = v as { text?: unknown; reason?: unknown };
  if (typeof p.text !== "string" || typeof p.reason !== "string") return null;
  const text = p.text.trim();
  const reason = p.reason.trim();
  return text === "" || reason === "" ? null : { text, reason };
}

/** 링크 kind의 런타임 검증 집합. `readonly K[]`가 아니라 `Record<K, true>`인 이유: 배열 타입은 SSOT에
 *  kind가 늘어도 옛 4종 배열이 그대로 만족해 드리프트가 조용하다 — 전 키를 강제하는 형태만 tsc가 잡는다
 *  (위 ENRICH 절 어휘·prompts.ts의 라벨 맵과 같은 규율). schema의 BENCHMARK_LINK_KINDS를 **값**으로 못
 *  가져오는 이유는 이 파일 헤더(클라이언트 번들)다 — 그래서 목록은 아래 Object.keys로 여기서 파생한다. */
const BENCHMARK_LINK_KIND_SET: Record<BenchmarkLinkKind, true> = {
  official: true, hf: true, github: true, paper: true,
};
const BENCHMARK_LINK_KINDS_RUNTIME = Object.keys(BENCHMARK_LINK_KIND_SET) as readonly BenchmarkLinkKind[];

/** http(s)만 통과 — LLM이 지어내기 쉬운 상대경로·프로토콜 생략·비웹 스킴(javascript: 등)을 막는다. */
function isHttpUrl(v: string): boolean {
  try {
    const protocol = new URL(v).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * links 배열 읽기 — **kind 집합 인자화**(저자 스펙 §4.4: 저자 검증기 파서가 AUTHOR_LINK_KINDS로 같은
 * 규율을 쓴다 — src/verify/author/parse.ts, T5). 규율: **reason 없는 항목은 버린다**(근거 없는 링크 금지
 * — Pass B `toProposal`의 quotes 강제와 동형·schema.ts links 컬럼 주석의 "파서가 강제"가 이 자리다).
 * `kinds` 밖 kind·http(s) 아닌 url도 버린다. 비배열·부재는 null(무응답) — 걸러서 남은 것이 없으면
 * [](탐색했는데 전부 무효/못 찾음)로, 두 갈래를 가른다(구분의 소비처는 EnrichOutput 도크).
 * `kinds.includes`는 프로토타입 체인을 안 탄다("toString"은 kinds에 없으니 탈락 — 옛 Record 인덱스
 * 접근의 `=== true` 방어와 같은 결과, tests/notes/enrich-parse.test.ts 프로토타입 키 단언이 핀).
 * 순수 함수·클라 번들 안전(헤더 규율 — 값 import 0). 저자 kinds는 서버 전용 파서가 schema 값으로 넘긴다.
 */
export function parseLinks<K extends string>(
  v: unknown,
  kinds: readonly K[],
): { kind: K; url: string; reason: string }[] | null {
  if (!Array.isArray(v)) return null;
  const out: { kind: K; url: string; reason: string }[] = [];
  for (const item of v) {
    const l = item as { kind?: unknown; url?: unknown; reason?: unknown } | null;
    if (l == null || typeof l !== "object") continue;
    const reason = typeof l.reason === "string" ? l.reason.trim() : "";
    if (reason === "") continue;
    if (typeof l.kind !== "string" || !(kinds as readonly string[]).includes(l.kind)) continue;
    const url = typeof l.url === "string" ? l.url.trim() : "";
    if (!isHttpUrl(url)) continue;
    out.push({ kind: l.kind as K, url, reason });
  }
  return out;
}

/**
 * 벤치마크 links 파서 — `parseLinks(v, 벤치마크 4종)`의 래퍼(저자 T3에서 일반화 — 바이트 동일 동작:
 * tests/notes/enrich-parse.test.ts·tests/verify/benchmark-parse.test.ts 무변이 증명). export인 이유(검증 라인
 * V-Task 2): 벤치마크 검증기의 verdict 파서(src/verify/benchmark/parse.ts)가 같은 links 규율로 읽는다.
 */
export function parseBenchmarkLinks(v: unknown): EnrichBenchmarkLink[] | null {
  return parseLinks(v, BENCHMARK_LINK_KINDS_RUNTIME);
}

/**
 * Pass D 출력 파서. **던지지 않는다** — Pass A/B(`parseNoteOutput`은 sections가 없으면 throw)와
 * 어긋나는 유일한 계약이고, 근거는 인입(`ingestEnrich`)의 단일 출구 원칙이다.
 *
 * 그쪽은 어떤 경로로 끝나든 `entity_revisions`에 그 회차의 `reviewedPaperIds`를 남겨야 게이트가
 * 수렴한다. 여기서 던지면 러너가 인입을 건너뛰고 → 기준선이 갱신되지 않고 → 그 개념이 **매 회차**
 * 후보로 돌아와 구독을 태운다. A/B는 실패를 재시도로 갚지만(논문 노트는 다시 만들면 그만), D는
 * 실패가 게이트 상태를 오염시키므로 "빈손으로라도 착지"가 맞는 답이다.
 *
 * `kind`(벤치마크 엔티티 Task 5): links·hfId는 benchmark 프롬프트만 요구하는 필드라 파서가 대상
 * kind를 알아야 한다 — 개념·분야 출력에 실려 온 links는 여기서 무시한다(관용). 이 판단을 인입에
 * 미루지 않는 이유: 잠긴 절과 달리(그쪽은 "LLM이 잠긴 절에 값을 보냈다"는 사실이 인입에 도달해야
 * 한다) 요구한 적 없는 필드는 도달할 가치가 있는 사실이 아니다 — 형식 위반 quotes를 버리는 것과 같다.
 *
 * ⚠ **잠긴 절을 여기서 거르지 않는다.** 파서는 대상(EnrichTarget)을 받지 않아 무엇이 잠겼는지 모르고,
 * 알더라도 여기서 버리면 "LLM이 잠긴 절에 값을 보냈다"는 사실이 인입에 도달하지 않는다.
 * **버리는 책임은 인입(ingestEnrich)에 있다** — 그쪽이 `lockedAt`을 보고 절도 이력도 건드리지 않는다.
 */
export function parseEnrichOutput(raw: string, kind: EntityKind): EnrichOutput {
  const empty: EnrichOutput = { definition: null, history: null, usage: null, related: null, links: null, hfId: null };
  let j: { definition?: unknown; history?: unknown; usage?: unknown; related?: unknown; links?: unknown; hfId?: unknown };
  try {
    j = extractJson(raw) as typeof j;
  } catch {
    return empty; // JSON이 아예 없거나 복구 불가 — 빈손 착지
  }
  if (typeof j !== "object" || j === null) return empty;
  // 알 수 없는 키는 읽지 않는 것으로 자연히 무시된다(키를 열거해 꺼내므로).
  return {
    definition: toEnrichSection(j.definition),
    // 절 어휘 **전량**을 kind와 무관하게 읽는다 — 이 관용이 T8에서 키 표 한 줄(ENRICH_SECTION_KEYS =
    // SECTION_KEYS)만으로 4절 보강을 가능하게 한 이유이고, 앞으로 절이 더 늘어도 같다. 좁히는 일은
    // 인입의 몫이다: 넘기는 절은 PROMPT_SECTION_KEYS로 잘린다(ingest-enrich.ts — 저자·기관은 2절).
    history: toEnrichSection(j.history),
    usage: toEnrichSection(j.usage),
    related: toEnrichSection(j.related),
    links: kind === "benchmark" ? parseBenchmarkLinks(j.links) : null,
    hfId:
      kind === "benchmark" && typeof j.hfId === "string" && j.hfId.trim() !== "" ? j.hfId.trim() : null,
  };
}
