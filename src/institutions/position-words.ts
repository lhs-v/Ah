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

/**
 * 합쳐진 기관 하나(§17.1 규칙 6) — 그때 이름(name) · 합쳐진 곳(into) · 합쳐진 날(since — YYYY-MM-DD, 모르면 null). 사람 줄·칸은 그때 이름만 쓰고,
 * 이 사실은 블록마다 한 번 덧말로 쓴다(mergeNoteTexts). 직렬화 가능 — 서버가 줄마다 싣고 클라가 보이는 줄의 것만 모은다.
 */
export type MergeFact = { name: string; into: string; since: string | null };

/** 여러 줄의 사실을 하나로(그때 이름이 같으면 한 번 — 처음 나온 순서 그대로). */
export function unionMergeFacts(lists: Iterable<readonly MergeFact[] | null | undefined>): MergeFact[] {
  const out: MergeFact[] = [];
  for (const list of lists) for (const f of list ?? []) if (!out.some((x) => x.name === f.name)) out.push(f);
  return out;
}

/** 이름 여럿을 잇는다 — `A` · `A와 B` · `A, B와 C`(조사는 바로 앞 이름의 끝소리). */
function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  const head = names.slice(0, -1);
  const last = head[head.length - 1];
  return `${head.join(", ")}${gwa(last)} ${names[names.length - 1]}`;
}

/**
 * 합쳐진 기관 덧말(§17.1 규칙 6 — 블록마다 한 번 · 기관이 주어 · 절대 날짜) — 합쳐진 곳과 날마다 한 문장:
 * `Google Brain과 DeepMind는 2023년 4월 Google DeepMind로 합쳐졌습니다.` · 날짜를 모르면 `A는 B로 합쳐졌습니다.` 사람의 지금 자리로 읽히는
 * `지금은 X`는 쓰지 않는다(사용자 11-18).
 */
export function mergeNoteTexts(facts: readonly MergeFact[]): string[] {
  const groups: { into: string; since: string | null; names: string[] }[] = [];
  for (const f of facts) {
    const g = groups.find((x) => x.into === f.into && x.since === f.since);
    if (g) { if (!g.names.includes(f.name)) g.names.push(f.name); }
    else groups.push({ into: f.into, since: f.since, names: [f.name] });
  }
  return groups.map((g) => {
    const subject = joinNames(g.names);
    const last = g.names[g.names.length - 1];
    return `${subject}${eunneun(last)} ${g.since ? `${ymText(g.since)} ` : ""}${g.into}${euro(g.into)} 합쳐졌습니다.`;
  });
}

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

// ── 출처 줄(§17.3 — 사람 카드 · 저자 소속 이력 펼침 · 저자 머리 펼침) ───────────────────────────────────────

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
/** Semantic Scholar 프로필 값(날짜가 없다 — 저자 머리 지금 소속의 출처에만). */
export const S2_PROFILE_TEXT = "Semantic Scholar 프로필(날짜 없음)";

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
/** 문턱을 넘었는데 소개가 없을 때(자동 처리가 근거를 못 찾아 건너뛴 것 등 — 약속하지 않는다). */
export const INTRO_NONE_TEXT = "아직 자동으로 쓴 소개가 없습니다.";
/**
 * 소개 칸이 비었을 때의 기본 말(저자·기관 공용 — 2026-11-27): 서재 논문이 문턱 미만이면 문턱, 넘었으면 아직 없음.
 * 문턱을 넘었는데 "N편 이상이면 씁니다"라고 하면 거짓이다 — 실측 2026-11-27: 프로필을 마친 기관 91곳 중 12곳이 첫 회차에서 소개를 건너뛰었다.
 * 저자는 신원 판정(모호·바로잡음)을 먼저 본다(app/authors/author-profile-section.tsx introAbsentText).
 */
export const introNoneText = (libraryCount: number, min: number): string => (libraryCount < min ? introEmptyText(min) : INTRO_NONE_TEXT);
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
/** 사람 표가 처음 여는 보기 — 사람이 있는 첫 보기(넷 다 비면 printed). 기관 페이지 사람 표와 지도 기관 카드(graph/entity-card.ts)가 같은 셈. */
export function firstPeopleView(rows: readonly { views: readonly PeopleView[] }[]): PeopleView {
  return PEOPLE_VIEWS.find((v) => rows.some((r) => r.views.includes(v))) ?? "printed";
}
export function peopleViewText(view: PeopleView, x: string, n: number): string {
  switch (view) {
    case "printed": return `논문에 ${x} 소속으로 적힌 사람 ${n}명`;
    case "arrived": return `다른 기관에서 ${x}${euro(x)} 온 사람 ${n}명`;
    case "departed": return `${x}에서 다른 기관으로 간 사람 ${n}명`;
    case "confirmed": return `지금 ${x}에 있다고 확인된 사람 ${n}명`;
  }
}
/** 사람 표 열 머리(옛 `출처` 열은 걷었다 — 적힌 해부터 떠난 뒤까지가 사람 카드를 여는 한 누르는 곳, 2026-11-18). */
export const peopleColumns = (x: string): [string, string, string, string] =>
  ["사람", `${x} 소속으로 적힌 해`, `${x}에 오기 전`, `${x}${eulreul(x)} 떠난 뒤`];
/** 열 머리 도움말(한 번) — 적힌 해는 일한 기간이 아니다. */
export const yearsHelp = (x: string): string =>
  `${x} 소속으로 적힌 해는 논문·개정판·각주에 ${x} 소속으로 적힌 첫 해와 마지막 해입니다. 일한 기간이 아닙니다.`;
/** 앞뒤 자리 칸의 때 — `Google Brain (2017년)`(그때 이름만 — 규칙 6) · 확인 `Anthropic (2026년 9월 확인)`. */
export const yearWhen = (year: string): string => `${year}년`;
/** 화살 사슬 뒤의 확인 달 — 괄호 안(` (2026년 9월 확인)` — 옮긴 달로 읽히지 않게, 사용자 11-18). 날짜는 checkText의 글. */
export const checkParen = (check: string): string => `(${check})`;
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
/** 관리 안 소개 칸의 머리(2026-11-27) — 소개·내 서재에서 본문은 머리 끝 두 칸(app/entity-leads.tsx)이 원문으로 보이고, 관리에는 출처·고치기(✎)·고친 이력만 남는다
 *  (같은 글을 한 페이지에 두 번 보이지 않는다 — 사용자 "파편화하지 않게"). 옛 "자동으로 쓴 소개 전문". */
export const MANAGE_INTRO_EDIT = "소개 고치기 · 이력";
/**
 * 내 서재에서 칸의 때(2026-11-27 — 사용자 "업데이트 되어도 파편화되지 않게") — 이 글이 어느 날의 서재를 보고 쓴 것인지(마지막 검토 날짜)와
 * 그 뒤 붙은 서재 논문 수(review-baseline — 잡의 다시 쓰기 선별과 같은 차집합). 붙은 것이 있으면 다음 자동 처리가 다시 쓴다.
 * 사람이 고친 글(잠김)은 잡이 다시 쓰지 않는다 — 그 사실만 말한다.
 */
export function libraryAsOfText(s: { reviewedOn: string; fresh: number; locked: boolean }): string {
  if (s.locked) return "사람이 고친 글 — 자동으로 다시 쓰지 않습니다";
  return s.fresh > 0 ? `${s.reviewedOn} 서재 기준 · 그 뒤 서재 논문 ${s.fresh}편 더 — 다음 자동 처리에서 다시 씁니다` : `${s.reviewedOn} 서재 기준`;
}
/** 관리 안 절 출처 — 촉발 논문 없는 자동 변경. */
export const AUTO_UPDATED = "자동 갱신";

// ── 2단계(§17.1 "2단계 구현에서 더한 말" — 저자 페이지 · /institutions · 지도 오간 사람) ───────────────────────────

/** "2026년 10월 20일" — 날짜(YYYY-MM-DD)를 연·월·일로. 형식 밖이면 그대로. */
export function ymdText(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  return m ? `${Number(m[1])}년 ${Number(m[2])}월 ${Number(m[3])}일` : date;
}

// 저자 머리
export const BACK_TO_AUTHORS = "← 저자 목록";
/** 저자 머리의 지도 링크 — 기관의 `지도에서 X 보기 →`와 같은 꼴(이름 그대로 — 규칙 1). */
export const mapPersonText = (p: string): string => `지도에서 ${p} 보기 →`;
export const S2_PROFILE_LINK = "Semantic Scholar 프로필 ↗";
/** 지금 소속 줄 — 앞말 `지금 소속: ` + 기관(링크) + `(2026년 11월 확인)` · 확인이 없으면 한 문장. */
export const NOW_AFFILIATION_HEAD = "지금 소속: ";
export const nowCheckedText = (date: string | null): string => ` (${checkText(date)})`;
export const NOW_AFFILIATION_NONE = "지금 소속: 확인된 기록 없음";
/** 다른 논문의 근거 앞말 — 가장 늦은 서재 논문에 적힌 소속(출처 칸). */
export const IDENTITY_UNCHECKED = "확인 전";

// 저자 소속 이력
export const HISTORY_TITLE = "소속 이력";
export const historyHelp = (p: string): string =>
  `해는 ${p}${iga(p)} 논문·개정판·각주에 그 기관 소속으로 적힌 첫 해와 마지막 해입니다. 일한 기간이 아닙니다.`;
export const historyEmpty = (p: string): string => `${p}의 논문에 적힌 소속이 아직 없습니다.`;

// 저자 서재 논문
export const THEN_PREFIX = "그때 ";
/** 저자 자리 — 0 = 1저자 · 혼자 = 단독 저자 · 그 밖 = N번째 저자(옛 "말미"는 2저자 동등 기여도 말미로 읽혔다). */
export function authorSlotText(position: number, authorCount: number): string {
  if (authorCount <= 1) return "단독 저자";
  return position === 0 ? "1저자" : `${position + 1}번째 저자`;
}
/** 함께 쓴 사람 — `Jimmy Ba와` · `Ashish Vaswani 외 6명과`(이름은 링크라 뒷말만). */
export const coauthorTail = (name: string, others: number): string => (others > 0 ? ` 외 ${others}명${gwa("명")}` : gwa(name));
export const libraryEmpty = (p: string): string => `서재에 ${p}의 논문이 아직 없습니다.`;

// 저자 대표 논문(Semantic Scholar)
export const REPRESENTATIVE_TITLE = "대표 논문";
export function representativeCaption(s: { fetchedAt: string | null; paperCount: number | null; citationCount: number | null; hIndex: number | null }): string {
  const parts = ["Semantic Scholar 기준"];
  if (s.fetchedAt) parts.push(`${ymdText(s.fetchedAt)}에 받음`);
  if (s.paperCount != null) parts.push(`논문 ${s.paperCount.toLocaleString("en-US")}편`);
  if (s.citationCount != null) parts.push(`인용 ${s.citationCount.toLocaleString("en-US")}회`);
  if (s.hIndex != null) parts.push(`h-index ${s.hIndex}`);
  return parts.join(" · ");
}
export const topCitedText = (n: number): string => `Semantic Scholar에서 인용이 많은 논문 ${n}편`;
export const recentPapersText = (from: number, to: number, n: number): string => `${from}–${to}년에 나온 논문 ${n}편`;
export const citationsText = (n: number): string => `인용 ${n.toLocaleString("en-US")}회`;
export const IN_LIBRARY = "서재에 있음";
export const REPRESENTATIVE_NONE = "Semantic Scholar 논문 목록을 아직 받지 않았습니다.";
export const REPRESENTATIVE_TRUNCATED = "Semantic Scholar 목록이 1,000편에서 잘려 빠진 논문이 있을 수 있습니다.";
export const METRICS_REFETCHING = "Semantic Scholar 지표를 다시 받는 중";

// 저자 관리
export const MANAGE_IDENTITY = "신원 확인 기록";
export const MANAGE_MERGED = "합친 저자";
export const UNDO_MERGE = "합친 것 되돌리기";
/** 합친 저자 한 줄 — `A. Askell (논문 1편) — 2026년 11월 18일 자동으로 합침`. */
export const mergedAuthorText = (papers: number, date: string | null, byUser: boolean): string =>
  ` (논문 ${papers}편) — ${date ? `${ymdText(date)} ` : ""}${byUser ? "인박스에서 합침" : "자동으로 합침"}`;

// /institutions
export const institutionsSubtitle = (n: number): string => `서재 논문에 소속으로 적힌 기관 ${n}곳 — 앵커로 거르고 열 머리로 정렬할 수 있습니다.`;
export const childrenShortText = (n: number): string => `산하 ${n}곳`;
/** 목록 열 머리 "사람"(§17.4 목록 행 `사람 N명` — 수는 기관 페이지 머리 "논문에 적힌 사람 N명"과 같은 셈). */
export const LIST_PEOPLE_COLUMN = "사람";
export const LIST_PAPERS_COLUMN = "서재 논문";
export const MOVES_SECTION_TITLE = "기관 사이를 오간 사람";
export const MOVES_SECTION_HELP = "논문에 적힌 소속이 다른 기관으로 바뀐 사람입니다. 산하 기관 사이를 오간 것은 세지 않습니다.";
/** /institutions 오간 사람 절의 펼침 — 묶음 행(어디서 어디로 한 가지)의 수(사람 수로 세면 행마다 이름 셋뿐이라 "모두"가 거짓이 된다). */
export const allPairsText = (n: number, open: boolean): string => (open ? `어디서 어디로 ${n}가지 접기` : `어디서 어디로 ${n}가지 모두 보기`);
export const noPapersInstitutions = (n: number): string => `서재 논문이 없는 기관 ${n}곳`;
export const REFRESH_WAITING_INSTITUTIONS = "프로필 갱신을 기다리는 기관";
export const FAILED_INSTITUTIONS = "자동 처리 3회 실패한 기관";
export const noProfileInstitutions = (n: number): string => `프로필이 없는 기관 ${n}곳`;
export const orphanAliasesText = (n: number): string => `기관으로 묶이지 않은 표기 ${n}건`;

// 지도 오간 사람
export const MOVES_BY_YEAR = "옮긴 해별로";
export const MOVES_BY_PAIR = "어디서 어디로";
export const unknownYearPeople = (n: number): string => `옮긴 해를 모름 ${n}명`;
export const yearSectionText = (year: string, n: number): string => `${year}년에 옮긴 사람 ${n}명`;
export const UNKNOWN_YEAR_SECTION = "옮긴 해를 모름 — 지금 소속 확인만 있음";
/** 카드 머리 곁말의 짧은 꼴(해별 보기 끝 칸의 묶음을 골랐을 때). */
export const UNKNOWN_YEAR_SHORT = "옮긴 해를 모름";
export const MOVE_YEAR_HELP = "옮긴 해는 새 기관 소속으로 논문에 처음 적힌 해입니다. 지금 소속 확인으로만 아는 사람은 해를 모릅니다.";
export const MOVES_LIST_META = "논문에 적힌 소속이 다른 기관으로 바뀐 사람 · 고르면 지도에 두 기관의 별자리와 사람마다 선";
export const movesFilterText = (x: string): string => `${x}${eulreul(x)} 오간 사람만`;
export const SHOW_ALL_MOVES = "모두 보기";
export const MOVES_FILTER_EMPTY = "고른 기관을 오간 사람이 없습니다";
export const MOVES_EMPTY = "논문에 적힌 소속이 바뀐 사람이 아직 없습니다";
export const CO_LISTED_SECTION = "두 기관이 함께 적힌 사람 — 옮긴 것으로 세지 않음";
export const CO_LISTED_SECTION_NOTE = "개정판에 원래 소속과 다른 기관이 함께 적힌 사람 · 누르면 지도에서 그 논문 별";
export const moveCardHelp = (a: string, b: string): string =>
  `해는 ${a} 소속으로 적힌 해 → ${b} 소속으로 적힌 해(지금 소속 확인으로만 아는 사람은 확인한 달)입니다. 옮긴 날은 논문으로는 알 수 없습니다.`;
export const AUTHOR_PAGE = "저자 페이지";
export const onlyPersonText = (p: string): string => `지도에 ${p}의 선만`;
export const ALL_PEOPLE = "모든 사람 보기";
export const moveSkyLegend = (a: string, b: string): string =>
  `지도 — ${a} 논문 별자리와 ${b} 논문 별자리 · 사람마다 휜 선(가운데 화살이 ${b} 쪽) · ${b} 소속 서재 논문이 없는 사람은 ${a} 별에 짧은 화살`;

// ── 출처 보이기 B — 사람 미리보기(§17.1 "출처 보이기 — B 사람 미리보기" · 2026-11-18 사용자 결정) ──────────────────────────

/** 요약 셋째 줄 머리 — `지금 소속이 확인된 저자 7명`. */
export const nowSummaryHead = (n: number): string => `지금 소속이 확인된 저자 ${n}명`;
/** 확인한 달(여럿) — ` (2026년 11월 확인)` · ` (2026년 9–11월 확인)` · ` (2025년 10월–2026년 11월 확인)`. 날짜가 없으면 빈 글. */
export function checkMonthsText(dates: readonly (string | null)[]): string {
  const months = [...new Set(dates.filter((d): d is string => d != null && /^\d{4}-\d{2}/.test(d)).map((d) => d.slice(0, 7)))].sort();
  if (months.length === 0) return "";
  const [a, b] = [months[0], months[months.length - 1]];
  if (a === b) return ` (${ymText(a)} 확인)`;
  const [ay, am] = a.split("-").map(Number);
  const [by, bm] = b.split("-").map(Number);
  return ay === by ? ` (${ay}년 ${am}–${bm}월 확인)` : ` (${ymText(a)}–${ymText(b)} 확인)`;
}

/** 길(사람 미리보기): 첫 화살 · 이어 화살 · 함께 적힘. */
export const TRAIL_LEAD = "→ ";
export const TRAIL_SEP = " → ";
export const CO_LISTED_SHORT = "(함께 적힘)";
/**
 * 길의 한 점의 때(덩이들 — 그리는 쪽이 빈칸으로 잇고 덩이 안에서는 줄을 바꾸지 않는다) — 처음 적힌 해(인쇄 근거 · 함께 적힘이면 `(함께 적힘)`)와
 * 확인 달(괄호 — 확인한 달이지 옮긴 달이 아니다, 사용자 11-18): `2021` · `2017(함께 적힘)` · `(2026년 11월 확인)` · `2021` + `(2026년 11월 확인)`.
 * check = checkText의 글(`2026년 11월 확인`).
 */
export function trailWhenParts(p: { year: string | null; coListed: boolean; check: string | null }): string[] {
  const year = p.year ? `${p.year}${p.coListed ? CO_LISTED_SHORT : ""}` : null;
  const check = p.check ? checkParen(p.check) : null;
  return [year, check].filter((t): t is string => t != null);
}
/** 사람 카드. */
export const personCardTitle = (p: string): string => `${p}의 소속 이력`;
export const CLOSE = "닫기";
