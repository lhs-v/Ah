// 노트 타입·파서(H-1 §2·§3) — LLM 출력의 수동 검증(zod 미사용 — 저장소 관례: 검증 실패는 throw→재시도).
// 용어 규칙(§2): 연구 용어 영어 보존은 프롬프트(§ Task 4) 책임 — 파서는 구조만 검증한다.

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

export type PassAOutput = { summary: NoteSummary; sections: NoteSections; signals: NoteSignals };
export type NoteProposal = { slug: string; reason: string; quotes: string[]; isNew?: boolean };
export type PassBOutput = { areaSuggest: NoteProposal | null; taskLinks: NoteProposal[]; conceptLinks: NoteProposal[] };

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

/** 코드펜스·전후 잡담 허용 — 첫 { 부터 마지막 } 까지를 JSON으로 시도(기존 stripJsonFences 계열 관례).
 *  1차 실패 시 유효하지 않은 이스케이프를 정리하고 재시도(LLM 출력 관용 — 실사고 이력). */
function extractJson(raw: string): unknown {
  const s = raw.indexOf("{");
  const e = raw.lastIndexOf("}");
  if (s < 0 || e <= s) throw new Error("노트 출력에서 JSON을 찾지 못했다");
  const slice = raw.slice(s, e + 1);
  try {
    return JSON.parse(slice);
  } catch {
    return JSON.parse(sanitizeJsonEscapes(slice)); // 재시도도 실패하면 throw(진짜 깨진 JSON)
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

export function parsePassAOutput(raw: string): PassAOutput {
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

export function parsePassBOutput(raw: string): PassBOutput {
  const j = extractJson(raw) as { areaSuggest?: unknown; taskLinks?: unknown; conceptLinks?: unknown };
  const arr = (v: unknown) => (Array.isArray(v) ? v.map(toProposal).filter((x): x is NoteProposal => x !== null) : []);
  return { areaSuggest: toProposal(j.areaSuggest), taskLinks: arr(j.taskLinks), conceptLinks: arr(j.conceptLinks) };
}
