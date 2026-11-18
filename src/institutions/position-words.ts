/**
 * 자리 줄 화면 말 — 기관 스펙 §17.1 용어집이 정본이다(새 말은 거기 먼저 올린 뒤 여기 쓴다). 순수(DB·react 0 — 클라 부품도 읽는다).
 * 사용자 11-16: "이름으로 · 오기 전 · 지금 확인 · 있었던" 같은 줄임말은 떼어 읽으면 뜻이 서지 않거나 다르게 읽힌다 — 그래서 라벨마다
 * 누가 · 무엇이 · 어느 기관과(이름 그대로) · 얼마를 넣는다(§17.1 규칙 1). 때는 절대 날짜와 그 날짜가 무엇의 날짜인지를 함께 적고(규칙 2),
 * 내부 분류어(첫 쪽 · 바이라인 · 계열 · 직접 · 유입 · 유출 · v1/v9 · S2 · LLM …)는 쓰지 않는다(규칙 3 — 예외는 출처 칸의 원문 인용과
 * 판 링크 이름 `arXiv v9 ↗`뿐). 조사는 공용 한 벌(lib/ko-particle.ts)이 고른다.
 */
import { euro, eulreul, eunneun, gwa, iga } from "@/lib/ko-particle";

// ── 때 ──────────────────────────────────────────────────────────────────────────────────────

/** "2017년 1월" — 날짜가 해만이면 "2017년". */
export function ymText(date: string): string {
  const [y, m] = date.split("-");
  return m ? `${Number(y)}년 ${Number(m)}월` : `${Number(y)}년`;
}

/** 날짜의 해("2017") — 모르면 null. */
export const yearOfDate = (date: string | null | undefined): string | null => (date && /^\d{4}/.test(date) ? date.slice(0, 4) : null);

/** 해 범위 — 같으면 "2017", 아니면 "2017–2020"(en dash). 둘 다 모르면 null. */
export function yearSpan(first: string | null, last: string | null): string | null {
  const a = first ?? last;
  const b = last ?? first;
  if (a == null || b == null) return null;
  return a === b ? a : `${a}–${b}`;
}

/** 확인의 때 — "2026년 9월 확인"(날짜를 모르면 "확인 날짜 모름"). */
export const checkText = (date: string | null): string => (date ? `${ymText(date)} 확인` : "확인 날짜 모름");

// ── 이름 ─────────────────────────────────────────────────────────────────────────────────────

/** 그때 이름과 지금 묶음 — `Google Brain, 지금은 Google DeepMind`(§17.1 규칙 6) · 지금 묶음이 같으면 이름만. */
export const thenNowText = (then: string, now: string | null): string => (now != null && now !== then ? `${then}, 지금은 ${now}` : then);

/** 합쳐진 날의 덧말(출처 칸) — `Google Brain은 2023년 4월 Google DeepMind로 합쳐짐` · 날짜를 모르면 날짜 없이. */
export const mergedNote = (then: string, now: string, since: string | null): string =>
  `${then}${eunneun(then)} ${since ? `${ymText(since)} ` : ""}${now}${euro(now)} 합쳐짐`;

/** 함께 적힘의 덧말(출처 칸). */
export const CO_LISTED_NOTE = "두 곳이 함께 적힘 — 이 논문만으로는 옮겼는지 알 수 없음";
/** 동명이인 의심의 덧말(출처 칸). */
export const AMBIGUOUS_NOTE = "같은 이름의 다른 사람일 수 있음(확인 전)";
/** 소속을 모르는 저자의 기관 칸. */
export const NO_AFFILIATION = "소속이 적혀 있지 않음";
/** 표의 빈칸. */
export const EMPTY_CELL = "—";

/** "외 N곳" · "외 N명" · "외 N건"(앞에 공백). */
export const morePlaces = (n: number): string => (n > 0 ? ` 외 ${n}곳` : "");
export const morePeople = (n: number): string => (n > 0 ? ` 외 ${n}명` : "");
export const moreItems = (n: number): string => (n > 0 ? ` 외 ${n}건` : "");

// ── 논문 페이지 ──────────────────────────────────────────────────────────────────────────────

/** 메타 줄(§17.4) — `2014년 12월 · ICLR 2015 · 저자 2명`(기관 꼬리 · "외 N명" 없음). 날짜는 ymText, 저자 수는 이것. */
export const authorCountText = (n: number): string => `저자 ${n}명`;

/** 다른 때 소속 한 마디의 종류 — 다른 기관에 적힘(run) · 같은 쪽에 함께 적힘(coListed) · 확인으로만 앎(check). */
export type AsideKind = "run" | "coListed" | "check";

/** 덧말 앞뒤 — `2017년엔 ` + 기관 + `에도 소속`(기관 이름만 --text로 그리려고 셋으로 나눈다). */
export function asideParts(kind: AsideKind, date: string): { before: string; after: string } {
  if (kind === "check") return { before: `${ymText(date)} 확인으로는 `, after: " 소속" };
  const year = yearOfDate(date) ?? "";
  return { before: `${year}년엔 `, after: kind === "coListed" ? "에도 소속" : " 소속" };
}

/** 저자 블록 요약 둘째 줄 머리 — `이 논문 뒤 다른 기관에 소속으로 적힌 저자 8명`. */
export const laterSummaryHead = (n: number): string => `이 논문 뒤 다른 기관에 소속으로 적힌 저자 ${n}명`;
/** 요약 첫 줄 끝 — 소속이 없는 저자 수. */
export const noAffiliationCount = (n: number): string => `소속이 적혀 있지 않은 저자 ${n}명`;
/** 펼침 단추 — `저자 31명 모두 보기` / `저자 31명 접기`. */
export const showAllAuthors = (n: number, open: boolean): string => (open ? `저자 ${n}명 접기` : `저자 ${n}명 모두 보기`);
/** 팀 이름만 적힌 논문 — `논문에는 팀 이름 Qwen Team만 적힘` · 저자마다 소속도 있으면 `논문에는 팀 이름 Olmo Team도 적힘`. */
export const teamOnlyText = (teams: readonly string[]): string => `논문에는 팀 이름 ${teams.join(", ")}만 적힘`;
export const teamAlsoText = (teams: readonly string[]): string => `논문에는 팀 이름 ${teams.join(", ")}도 적힘`;
/** 저자 표시 없이 적힌 기관(팀 이름이 아닌 것). */
export const bylineText = (names: readonly string[]): string => `논문에 저자 표시 없이 적힌 기관: ${names.join(", ")}`;

/** 논문에 적힌 소속을 읽은 상태 — 저자 블록이 소속을 하나도 못 보일 때의 까닭 한 줄. */
export type ReadingState = "unread" | "read" | "noInfo" | "failed" | "noFirstPage" | "rereading";
export const READING_STATE_TEXT: Record<Exclude<ReadingState, "read">, string> = {
  noInfo: "논문에 저자 소속이 적혀 있지 않음",
  unread: "논문에 적힌 소속을 아직 읽지 않음",
  failed: "논문에 적힌 소속을 읽지 못함",
  noFirstPage: "논문 본문을 받지 못해 소속을 읽지 않음",
  rereading: "저자 목록이 바뀌어 논문에 적힌 소속을 다시 읽는 중",
};
/** 논문에 적힌 저자가 서재 저자 목록과 다를 때(위치로 소속을 짝짓지 않는다). */
export const mismatchText = (refetching: boolean): string =>
  `논문에 적힌 저자가 서재의 저자 목록과 달라 저자마다 소속을 붙이지 않음${refetching ? " · Semantic Scholar에서 저자 목록을 다시 받는 중" : ""}`;
/** 저자 목록이 어긋난 논문에 적힌 기관(누구의 소속인지 짝짓지 않는다). */
export const printedInstitutionsText = (names: readonly string[]): string => `논문에 적힌 기관: ${names.join(", ")}`;

// ── 출처 칸(§17.3) ───────────────────────────────────────────────────────────────────────────

/** 논문에 적힌 항목의 종류 말 — 저자 칸 소속은 "소속", 나머지는 무엇이 적혔는지. */
export const PRINTED_WORD: Record<string, string> = {
  affiliation: "소속", email_domain: "메일 주소", team: "팀 이름", work_done_at: "연구한 곳", visiting: "방문한 곳",
};
/** 이 논문 자신의 판에 적힌 것 — `2014년 12월 판에 적힌 소속`(판 날짜를 아는 읽기) · `2014년 12월 논문에 적힌 소속`(발행일). */
export const ownPrintedText = (date: string, byVersion: boolean, word = "소속"): string => `${ymText(date)} ${byVersion ? "판" : "논문"}에 적힌 ${word}`;
/** 이 논문의 개정판 — `2017년 1월 개정판에 적힌 소속`(판 이름은 링크 `arXiv v9 ↗`가 든다). */
export const ownRevisionText = (date: string): string => `${ymText(date)} 개정판에 적힌 소속`;
/** 이 논문의 각주 — `2019년 5월 판 각주`. */
export const ownFootnoteText = (date: string): string => `${ymText(date)} 판 각주`;
/** 다른 논문 — 앞말 `2020년 11월 논문 ` + 제목(링크) + 뒷말. kind = paper(그 논문에 적힌 소속) · version(그 개정판) · footnote(그 각주). */
export function otherPaperParts(kind: "paper" | "version" | "footnote", date: string): { before: string; after: string } {
  const ym = ymText(date);
  if (kind === "version") return { before: `${ym} 논문 `, after: "의 개정판에 적힌 소속" };
  if (kind === "footnote") return { before: `${ym} 논문 `, after: "의 각주" };
  return { before: `${ym} 논문 `, after: "에 적힌 소속" };
}
/** 확인 — 출처 문장이 있으면 `2026년 11월 확인 — noamshazeer.com의 문장` + 인용 + `↗`(§17.3), 없으면 `2026년 9월 확인 — 출처 페이지 기록 없음`. */
export const checkSourceText = (date: string | null, host: string | null): string =>
  `${checkText(date)} — ${host ? `${host}의 문장` : "출처 페이지 기록 없음"}`;
/** 확인 항목 끝 덧말 — 출처 페이지가 밝힌 날짜(보이는 "YYYY년 M월 확인"은 우리가 확인한 달이다 — 사용자 11-18). */
export const pageDateText = (asOf: string): string => `페이지에 적힌 날짜 ${ymText(asOf)}`;
/** Semantic Scholar 프로필 값(날짜가 없다 — 출처 칸에만). */
export const S2_PROFILE_TEXT = "Semantic Scholar 프로필(날짜 없음)";
/** 출처 단추. */
export const sourceButtonText = (open: boolean): string => (open ? "출처 ▴" : "출처 ▾");

// ── 기관 페이지 ──────────────────────────────────────────────────────────────────────────────

export const BACK_TO_LIST = "← 기관 목록";
/** 머리의 지도 링크 — §17.4·§17.5의 "지도에서 이 기관 보기 →"를 규칙 1(이름 그대로)에 맞춘 꼴. */
export const mapInstitutionText = (x: string): string => `지도에서 ${x} 보기 →`;
export const MAP_MOVES_TEXT = "지도에서 오간 사람 보기 →";
/** 상위 기관 — `Alibaba 산하`(이름은 링크라 뒷말만). */
export const PARENT_SUFFIX = " 산하";
export const childrenCountText = (n: number): string => `산하 기관 ${n}곳`;
export const libraryPapersText = (n: number): string => `서재 논문 ${n}편`;
export const printedPeopleCountText = (n: number): string => `논문에 적힌 사람 ${n}명`;
export const allTeamOnlyText = (n: number): string => `${n}편 모두 팀 이름으로만 적힘`;

/** 범위 고르기(산하를 둔 기관 — 머리 줄의 작은 전환 · 사용자 11-18): `Google과 산하 기관 4곳` · `Google만`. */
export const familyToggleText = (x: string, children: number): string => `${x}${gwa(x)} 산하 기관 ${children}곳`;
export const directToggleText = (x: string): string => `${x}만`;
/** 범위를 따르는 이름 — 논문 고르기 라벨·해마다 막대 제목이 쓴다(`Google과 산하 기관이 소속으로 적힌 논문 50편` · `Google이 …14편`). */
export const scopeName = (x: string, family: boolean): string => (family ? `${x}${gwa(x)} 산하 기관` : x);

/** 소개. */
export const introEmptyText = (min: number): string => `아직 소개가 없습니다 — 서재 논문이 ${min}편 이상이면 자동으로 씁니다.`;
export const moreText = (open: boolean): string => (open ? "접기" : "더 보기");

/** 해마다 막대. */
export const barsTitle = (x: string): string => `해마다 ${x}${iga(x)} 소속으로 적힌 논문`;
export const papersCount = (n: number): string => `${n}편`;
/** 막대 범례의 "어느 영역에도 들지 않은 논문". */
export const OTHER_AREA = "그 밖의 영역";

/** 논문 목록 둘(§17.1) + 둘째 목록의 설명. */
export const ownPapersText = (x: string, n: number): string => `${x}${iga(x)} 소속으로 적힌 논문 ${n}편`;
export const beforePapersText = (x: string, n: number): string => `저자가 ${x}${euro(x)} 오기 전에 쓴 논문 ${n}편`;
export const beforePapersNote = (x: string): string =>
  `이 논문들에는 ${x}${iga(x)} 소속으로 적혀 있지 않습니다. ${x} 논문 수와 해마다 막대에는 세지 않습니다.`;
export const ownPapersEmpty = (x: string): string => `${x}${iga(x)} 소속으로 적힌 서재 논문이 없습니다.`;
/** 논문 행 둘째 줄 — 사람이 없는 까닭. */
export const TEAM_ONLY_ROW = "팀 이름으로만 적힘";
export const BYLINE_ROW = "저자 표시 없이 적힘";
/** 논문 단위 기관으로 묶인 행의 덧말(사람은 그대로 보이고 묶인 까닭만 — 사용자 11-18). */
export const PAPER_ORG_SUFFIX = "논문에 저자 소속이 없어 서재에 적어 둔 기관으로 묶음";
/** 저자 표시 없이 적힌 기관으로 묶인 행의 덧말 — `Humani Labs는 저자 표시 없이 적힘`. */
export const bylineSuffix = (x: string): string => `${x}${eunneun(x)} 저자 표시 없이 적힘`;
/** 둘째 목록 행 둘째 줄 — `2021년 논문부터 OpenAI 소속으로 적힘` · `2017년 개정판에 OpenAI가 함께 적힘` · 확인으로만 `2026년 9월 확인으로는 X 소속`. */
export type EvidenceWord = "paper" | "version" | "footnote" | "check";
const EVIDENCE_WORD: Record<Exclude<EvidenceWord, "check">, string> = { paper: "논문", version: "개정판", footnote: "각주" };
export function beforeRowText(kind: "run" | "coListed", evidence: EvidenceWord, date: string, x: string): string {
  if (evidence === "check") return `${ymText(date)} 확인으로는 ${x} 소속`;
  const year = yearOfDate(date) ?? "";
  return kind === "coListed"
    ? `${year}년 ${EVIDENCE_WORD[evidence]}에 ${x}${iga(x)} 함께 적힘`
    : `${year}년 ${EVIDENCE_WORD[evidence]}부터 ${x} 소속으로 적힘`;
}

/** 사람 표 고르기 넷(§17.1). */
export type PeopleView = "printed" | "arrived" | "departed" | "confirmed";
export const PEOPLE_VIEWS: readonly PeopleView[] = ["printed", "arrived", "departed", "confirmed"];
export function peopleViewText(view: PeopleView, x: string, n: number): string {
  switch (view) {
    case "printed": return `논문에 ${x} 소속으로 적힌 사람 ${n}명`;
    case "arrived": return `다른 기관에서 ${x}${euro(x)} 온 사람 ${n}명`;
    case "departed": return `${x}에서 다른 기관으로 간 사람 ${n}명`;
    case "confirmed": return `지금 ${x}에 있다고 확인된 사람 ${n}명`;
  }
}
/** 사람 표 열 머리. */
export const peopleColumns = (x: string): [string, string, string, string, string] =>
  ["사람", `${x} 소속으로 적힌 해`, `${x}에 오기 전`, `${x}${eulreul(x)} 떠난 뒤`, "출처"];
/** 열 머리 도움말(한 번) — 적힌 해는 일한 기간이 아니다. */
export const yearsHelp = (x: string): string =>
  `${x} 소속으로 적힌 해는 논문·개정판·각주에 ${x} 소속으로 적힌 첫 해와 마지막 해입니다. 일한 기간이 아닙니다.`;
/** 앞뒤 자리 칸의 때 — `Google Brain, 지금은 Google DeepMind (2017년)` · 확인 `Anthropic (2026년 9월 확인)`. */
export const yearWhen = (year: string): string => `${year}년`;
export const PEOPLE_EMPTY = "해당하는 사람이 없습니다.";
export const teamPeopleNote = (x: string, n: number, all: boolean): string => all
  ? `${x}${iga(x)} 소속으로 적힌 논문 ${n}편은 모두 팀 이름으로만 적혀 저자마다 소속이 없으므로, 그 저자들은 이 표에 없습니다.`
  : `${x}${iga(x)} 소속으로 적힌 논문 중 ${n}편은 팀 이름으로만 적혀 저자마다 소속이 없으므로, 그 저자들은 이 표에 없습니다.`;
/** 흐름 요약(§17.1) — 머리 둘. */
export const departedFlowHead = (x: string): string => `${x}${eulreul(x)} 떠난 사람이 간 곳`;
export const arrivedFlowHead = (x: string): string => `${x}${euro(x)} 오기 전에 있던 곳`;

/** 긴 목록 펼침(사람 표 15명 · 논문 목록 20편 뒤) — `103명 모두 보기` / `103명 접기`. */
export const showAllText = (n: number, unit: "명" | "편", open: boolean): string => (open ? `${n}${unit} 접기` : `${n}${unit} 모두 보기`);

/** 산하 기관. */
export const childrenHead = (n: number): string => `산하 기관 ${n}곳`;
export const CHILD_COLUMNS: [string, string] = ["기관", "서재 논문"];
export const childrenNote = (x: string, family: number, own: number): string =>
  `${x}${gwa(x)} 산하 기관이 소속으로 적힌 논문 ${family}편은 ${x} 자체 ${own}편과 산하 기관 논문을 합친 수입니다 — 두 곳에 함께 적힌 논문은 한 번 셉니다.`;

/** 논문 머리 — 태스크 고치기 접힘(주 태스크를 정한 길 · 바꾸기 · 자동 링크 빼기 — 사용자 11-18). */
export const TASK_MANAGE = "태스크 고치기";

/** 관리 접힘. */
export const MANAGE = "관리";
export const MANAGE_REFRESH = "프로필 갱신";
export const MANAGE_ALIASES = "표기";
export const MANAGE_FULL_INTRO = "자동으로 쓴 소개 전문";
/** 관리 안 절 출처 — 촉발 논문 없는 자동 변경. */
export const AUTO_UPDATED = "자동 갱신";
