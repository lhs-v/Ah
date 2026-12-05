/**
 * 카드 재료 → 화면 문장(스펙 §5 요소 6·7·8) — **순수**(DB·네트워크·Date.now() 0).
 *
 * 네 칸의 역할:
 *   subject(요소 6 대상)   — 목적지의 이름. 링크 문구가 곧 목적지를 말해야 한다(정보 향기). 정보 낱말이 먼저.
 *   payload(요소 7 변화 값) — 카드에서 가장 큰 글자. 바뀐 것은 "이전 → 이후"(단, 이후가 곧 대상인 병합·개명은 이전 쪽만 —
 *                            대상을 되풀이하지 않는다), 변화가 아닌 발견은 서재가 그것을 얼마나 가리키나(근거 있는 훅).
 *                            읽을 거리(2차)는 md 원문(markdown) 또는 인용 문장(quote) — 그때 reason은 출처 한 줄이고 quote는 attribution(서명 줄)이 붙는다.
 *   delta                  — 부호 있는 증감(색 --ok/--err와 함께 — 색만으로 말하지 않는다). 숫자 증감이 있는 종류만.
 *   reason(요소 8 근거 조각) — "왜 눈여겨볼 만한가"의 구체적 단서 하나(서재 몇 편이 인용 · 언제 적음 — 작은 정보 격차).
 *                            종류 낱말을 되풀이하지 않는다(R40) — 내세울 단서가 없으면 지어내지 않고 빈 문자열을 낸다.
 * 카드에는 재료만 저장하므로(스펙 §2) 이 파일의 문구를 고쳐도 잡을 다시 돌리지 않는다. 견본은 tests/spotlight/text.test.ts.
 * 숫자는 en-US 천 단위 쉼표(31,090)다. 상대 시각("3일 전")은 머리말(요소 5)의 몫이라 여기서 다루지 않는다.
 * 종류 낱말(KIND_META.label — "출처·순위 변동" 등)도 머리말의 몫이라 이 네 칸에는 넣지 않는다.
 */
import { fmtYmd } from "@/app/format-time";
import { NOTE_SECTIONS, type NoteSectionKey } from "@/notes/types";
import { CAPTURE_SURFACE_LABEL, isCaptureSurface } from "@/capture/vocab";
import { BIBLIO_ONLY } from "@/papers/no-pdf";
import { RECOMMEND_TRIGGERS, TRIGGER_LABEL, type RecommendTrigger } from "@/recommend/vocab";
import type { KindId } from "./kinds";
import type { Card, PayloadOf } from "./types";

/** reason은 빈 문자열일 수 있다(단서 없음 — R40). 그때 화면은 메타 줄에 앵커만 쓴다. cardChars는 0자로 센다.
 *  attribution(2차)은 인용 블록(남들은 어떻게 쓰나)의 서명 줄 — 그 종류만 싣는다(없으면 키 자체가 없다).
 *  context(10-07 보조 문맥)는 인용 블록 아래 작고 흐리게 붙는 우리 논문 리드 요약 첫 문단(평문) — 같은 종류만, 요약이 없으면 빈 문자열.
 *  장당 시간(cardChars)에는 넣지 않는다 — 보조라 끝까지 읽기를 전제하지 않고, 인용 카드는 이미 상한 근처다. */
export type CardText = {
  subject: string; payload: string; delta: { text: string; tone: "up" | "down" } | null; reason: string; attribution?: string; context?: string;
};

/** 따옴표 인용(메모·하이라이트)의 최대 글자 — 넘으면 말줄임. 변화 값 칸(23px 한 줄)이 스포트라이트 높이(홈 SPOTLIGHT_H)를 밀지 않게.
 *  읽을 거리의 인용 블록(남들은 어떻게 쓰나 — 60~300자)은 제 칸(5줄 clamp)에 들어가 이 상한을 쓰지 않는다. */
export const QUOTE_MAX_CHARS = 60;
/** 근거 조각(13px 메타 줄) 안에 넣는 논문 제목의 최대 글자 — 조작 버튼과 같은 줄이라 길면 버튼을 민다. */
export const REASON_TITLE_MAX_CHARS = 40;

const ARROW = " → ";
const isRecommendTrigger = (x: string): x is RecommendTrigger => (RECOMMEND_TRIGGERS as readonly string[]).includes(x);
const num = (x: number): string => x.toLocaleString("en-US");
const signed = (x: number): string => (x > 0 ? `+${num(x)}` : num(x));
const pct = (x: number): string => `${Math.round(x * 100)}%`;
/** 증가율 "+12.3%" — 소수 1자리, 천 단위 쉼표. from > 0 ∧ to > from일 때만 부른다. */
const growth = (from: number, to: number): string =>
  `+${(((to - from) / from) * 100).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
/** ISO → 로컬 "YYYY-MM-DD"(연도 포함 — 내 기록은 감쇠가 없어 해를 넘겨 뜬다, R41). 깨진 날짜는 null. */
function ymd(iso: string): string | null {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : fmtYmd(d);
}
/** 로컬 "YYYY-MM-DD"의 일련 날짜 수 — 달력 날짜 차를 시각·서머타임과 무관하게 잰다(부품을 UTC 자정으로 옮겨 나눈다). */
function dayNumber(localYmd: string): number {
  const [y, m, d] = localYmd.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

/**
 * 인용 수치 소식의 기간(스펙 §5 요소 8) — 이전 값을 읽은 시각(fromAt) ~ 새 값의 시각(toAt), 둘 다 재료의 ISO(Date.now 없음).
 * days = 로컬 날짜 차(같은 날은 0 — 문구는 "0일 사이"가 아니라 "당일", periodSpan). range = 같은 해면 "MM-DD~MM-DD", 해가 다르면 "YY-MM-DD~YY-MM-DD",
 * 같은 날이면 날짜 하나("10-01~10-01"은 같은 말의 되풀이다). 기록이 없거나(옛 이벤트 · 필드가 생기기 전 재료) 깨졌거나
 * 거꾸로면 null — 기간을 지어내지 않는다.
 */
export function citationPeriod(
  fromAt: string | null | undefined, toAt: string | null | undefined,
): { days: number; range: string } | null {
  if (fromAt == null || toAt == null) return null;
  const a = ymd(fromAt);
  const b = ymd(toAt);
  if (a == null || b == null) return null;
  const diff = dayNumber(b) - dayNumber(a);
  if (diff < 0) return null;
  const short = (s: string): string => (a.slice(0, 4) === b.slice(0, 4) ? s.slice(5) : s.slice(2));
  return { days: diff, range: diff === 0 ? short(a) : `${short(a)}~${short(b)}` };
}

/** 기간의 길이 문구 — 같은 날이면 "당일", 아니면 "N일 사이". */
function periodSpan(period: { days: number }): string {
  return period.days === 0 ? "당일" : `${period.days}일 사이`;
}

/** 공백(줄바꿈 포함)을 하나로 접고, max 글자(코드 포인트)를 넘으면 max 글자 + "…". */
function clip(s: string, max: number): string {
  const one = s.replace(/\s+/g, " ").trim();
  const chars = [...one];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : one;
}
const quote = (s: string): string => `“${clip(s, QUOTE_MAX_CHARS)}”`;
/** 공백만 접는다(자르지 않는다) — 인용 블록의 문장(수집기가 60~300자로 골랐다)용. */
const fold = (s: string): string => clip(s, Number.POSITIVE_INFINITY);
const plain = (subject: string, payload: string, reason: string): CardText => ({ subject, payload, delta: null, reason });
/** S2 인용 의도 → 서명 줄 낱말(paper_reception). 셋 밖의 값(null 포함)은 낱말이 없다 — 지어내지 않는다. */
const INTENT_WORD: Record<string, string> = { background: "배경", methodology: "방법", result: "결과" };
/** 노트 절 이름 — 정본 NOTE_SECTIONS(notes/types) 한 벌. 카드 재료에는 절 키만 싣는다(이름을 고쳐도 잡을 다시 돌리지 않는다). */
const noteSectionLabel = (key: NoteSectionKey): string => NOTE_SECTIONS.find((s) => s.key === key)?.label ?? key;
/** 읽을 거리 md 본문의 근거 조각 = 출처 한 줄("정리 노트 · 한계"). 본문(md 원문)은 손대지 않는다 — 화면이 markdown으로 그린다. */
const noteSection = (p: { title: string; section: NoteSectionKey; md: string }): CardText =>
  plain(p.title, p.md, `정리 노트 · ${noteSectionLabel(p.section)}`);

type Builder<K extends KindId> = (p: PayloadOf[K]) => CardText;

// 종류 하나 = 한 줄. 종류를 더하면(kinds.ts 한 줄) 여기 한 줄 — 빠뜨리면 이 표의 형(모든 KindId 키)이 tsc에서 막는다.
const BUILD: { [K in KindId]: Builder<K> } = {
  // ── 서재가 바뀜 — 대상은 지금의 이름(목적지), 변화 값은 이전 → 이후, 근거는 영향받은 논문 수(저자 교정은 검증 근거)
  // 병합·개명은 "이후"가 곧 대상이라 "A → B"는 바로 위 줄의 B를 되풀이한다(실측: "Masked Language Model → Masked Language
  // Modeling") — 바뀌기 전 쪽만 따옴표로 쓴다. 조사는 받침·외래어 이름에 따라 갈리므로 붙이지 않는다("흡수" 한 꼴).
  concept_merge: (p) => plain(p.toName, `${quote(p.fromName)} 흡수`, `논문 ${num(p.papers)}편에 영향`),
  concept_rename: (p) => plain(p.toName, `이전 이름 ${quote(p.fromName)}`, `논문 ${num(p.papers)}편에 연결`),
  concept_new: (p) => plain(
    p.name, `논문 ${num(p.papers)}편에 연결`,
    p.firstPaperTitle ? `${clip(p.firstPaperTitle, REASON_TITLE_MAX_CHARS)}에서 처음 나옴` : "",
  ),
  definition_change: (p) => plain(p.name, `정의 ${pct(p.ratio)} 바뀜`, `논문 ${num(p.papers)}편에 연결`),
  // 겹침 k/n = 교정을 뒷받침한 근거(검증기가 외부 프로필과 서재 논문을 맞춰 본 수). 재료가 없으면 무엇을 했는지만.
  author_corrected: (p) => plain(
    p.name, `서재 ${num(p.papers)}편 다시 연결`,
    p.overlapK != null && p.overlapN != null ? `겹친 논문 ${num(p.overlapK)}/${num(p.overlapN)}편으로 확인` : "외부 프로필과 다시 맞춤",
  ),
  // 재지정도 "이후"가 곧 대상(옮겨 간 기관)이라 옮겨 온 쪽만 쓴다(병합·개명과 같은 이유). 여럿이면 첫 기관 + 그 밖의 수.
  institution_change: (p) => plain(
    p.name, `${quote(p.fromName)}${p.fromOthers > 0 ? ` 외 ${num(p.fromOthers)}곳` : ""}에서 옮김`, `논문 ${num(p.papers)}편에 연결`,
  ),
  // 하루치 LLM 인용 판정 — 대상은 목적지(인박스 `?stream=citation&scope=llm` 선택 목록 — 그 목록의 이름 "LLM이 확인한 인용 N건(최근 30일)",
  // inbox/load-citation.ts citationLlmCountLabel과 같은 낱말). 변화 값은 판정 수와 그중 "아님"(인용 선이 끊긴 쌍)의 수 — 한쪽뿐이면 "모두".
  // 근거는 그날 판정이 가장 많은 피인용 논문(+ 그 밖의 수) — 제목이 없으면 지어내지 않는다.
  citation_verified: (p) => {
    const total = p.confirmed + p.rejected;
    const payload = p.rejected === 0 ? `${num(total)}건 모두 맞음`
      : p.confirmed === 0 ? `${num(total)}건 모두 아님`
      : `${num(total)}건(아님 ${num(p.rejected)}건)`;
    const others = p.citedPapers - 1;
    return plain(
      "LLM이 확인한 인용", payload,
      p.sampleTitle ? `${clip(p.sampleTitle, REASON_TITLE_MAX_CHARS)}${others > 0 ? ` 외 ${num(others)}편` : ""}의 피인용` : "",
    );
  },

  // ── 바깥 변화 — 대상은 논문·저자, 변화 값은 수치, 근거는 서재와의 연결(없으면 크기 — 그것도 없으면 빈 문자열)
  // 기간("N일 사이(MM-DD~MM-DD)", 같은 날이면 "당일(MM-DD)")을 앞에 — "+445"가 하루 사이인지 석 달 사이인지에 따라 뜻이 다르다. 기록이 없으면 붙이지 않는다.
  citation_surge: (p) => {
    const d = p.to - p.from;
    const period = citationPeriod(p.fromAt, p.toAt);
    // 서재 인용이 없으면 크기(증가율)가 단서다. 출발 0(비율 없음)·증가 아님은 단서를 지어내지 않는다.
    const clue = p.citedInLibrary > 0 ? `서재 ${num(p.citedInLibrary)}편이 인용` : p.from > 0 && d > 0 ? `${growth(p.from, p.to)} 증가` : "";
    return {
      subject: p.title,
      payload: `${num(p.from)}${ARROW}${num(p.to)}`,
      delta: d === 0 ? null : { text: signed(d), tone: d > 0 ? "up" : "down" },
      reason: [period ? `${periodSpan(period)}(${period.range})` : "", clue].filter((s) => s !== "").join(" · "),
    };
  },
  // 기록 갱신은 기간 길이만 앞에 붙인다(스펙 §5 요소 8 — 날짜 범위는 인용 급증의 몫).
  citation_milestone: (p) => {
    const period = citationPeriod(p.fromAt, p.toAt);
    return plain(p.title, `피인용 ${num(p.threshold)} 돌파`, `${period ? `${periodSpan(period)} · ` : ""}지금 ${num(p.to)}회`);
  },
  // 출처 지정의 원천이 LLM(verify.venue)이면 근거 앞에 "LLM 확인" — 종류(venue_rank)는 자동 표지가 없는 바깥 변화 갈래라, LLM이 서재의
  // 사실을 바꾼 소식임을 이 한 낱말이 말한다(인박스 스펙 §7 — 출처의 알림은 이 카드가 맡는다).
  venue_rank: (p) => plain(p.title, p.line, [
    p.byLlm === true ? "LLM 확인" : "", p.citedInLibrary > 0 ? `서재 ${num(p.citedInLibrary)}편이 인용` : "",
  ].filter((s) => s !== "").join(" · ")),
  author_profile: (p) => {
    const parts: string[] = [];
    if (p.hIndexDelta != null && p.hIndexDelta !== 0) parts.push(`h-index ${signed(p.hIndexDelta)}`);
    if (p.newPapers > 0) parts.push(`새 논문 ${num(p.newPapers)}편`);
    if (p.enteredTop10 > 0) parts.push(`대표작 진입 ${num(p.enteredTop10)}편`);
    return plain(p.name, parts.length > 0 ? parts.join(" · ") : "프로필 갱신", `서재 ${num(p.papers)}편`);
  },

  // ── 서재 안 발견 — 변화가 아니라 서재가 그것을 얼마나 가리키나(숫자가 훅), 근거는 왜 그것이 발견인가
  // 방문 기록은 배포 뒤부터 쌓여 "안 열어 봄"은 이미 읽은 논문에도 붙는 거짓이 된다(R46) — 기록이 말하는 만큼만 말한다.
  unopened_hub: (p) => plain(
    p.title, `서재 ${num(p.citedInLibrary)}편이 인용`,
    p.citations != null ? `방문 기록 없음 · 피인용 ${num(p.citations)}` : "방문 기록 없음",
  ),
  // 연도 = 도착 논문의 해(수집기는 논문 칸으로 뒷받침되는 이동만 낸다). 연도가 없으면 지어내지 않는다(방어 — R46).
  author_move: (p) => plain(
    p.name, `${p.fromInst}${ARROW}${p.toInst}`,
    p.year != null ? `${p.year}년 이동 · 서재 ${num(p.papers)}편` : `서재 ${num(p.papers)}편`,
  ),
  // 개념의 비중은 연결 논문의 앵커 분포(퍼센트가 뜻을 가진다), 논문의 비중은 두 유사도의 비율이라 퍼센트로 쓰면 분포처럼
  // 읽힌다 — 논문은 "사이"라고만 말한다. 논문의 서재 인용 0은 단서가 아니라 빈 근거(R40).
  anchor_bridge: (p) => p.subject === "paper"
    ? plain(p.name, `${p.anchorA} · ${p.anchorB} 사이`, p.papers > 0 ? `서재 ${num(p.papers)}편이 인용` : "")
    : plain(p.name, `${p.anchorA} ${pct(p.shareA)} · ${p.anchorB} ${pct(p.shareB)}`, `논문 ${num(p.papers)}편에 연결`),
  // 이번 주 추천(2026-10-21 추천 2묶음 C) — 대상(첫 줄) = 묶음의 구성("이번 주 추천 5편 — 앵커 2 · 대화 1 · 다른 방법 1 · 흐름 1", 0인 칸은 뺀다),
  // 변화 값(둘째 줄) = 첫 편 제목, 근거 = 묶음이 생긴 까닭 · 남은 편("주기 묶음 · 처리 안 한 3편"). 목적지는 /recommend.
  weekly_pick: (p) => {
    const parts = ([
      ["앵커", p.anchor], ["대화", p.topic], ["최근 서재", p.recent], ["읽은 흔적", p.behavior], ["구조", p.none],
      ["다른 방법", p.otherMethod], ["흐름", p.momentum],
    ] as const).filter(([, n]) => n > 0).map(([label, n]) => `${label} ${num(n)}`);
    const trigger = isRecommendTrigger(p.trigger) ? `${TRIGGER_LABEL[p.trigger]} 묶음` : "";
    return plain(
      `이번 주 추천 ${num(p.picks)}편${parts.length > 0 ? ` — ${parts.join(" · ")}` : ""}`,
      p.firstTitle,
      [trigger, p.open > 0 ? `처리 안 한 ${num(p.open)}편` : ""].filter((s) => s !== "").join(" · "),
    );
  },

  // ── 내 기록 — 변화 값 자리에 내 말을 따옴표로, 근거는 언제·무엇이었나
  // why_note의 날짜는 논문을 **담은** 날이다(papers 적재일) — 메모는 나중에 붙을 수 있어 "담으며 적음"은 사실이 아닐 수 있다.
  // 날짜를 모르면 지어내지 않는다(빈 근거 — R40).
  why_note: (p) => {
    const at = ymd(p.addedAt);
    return plain(p.title, quote(p.note), at == null ? "" : `${at}에 담은 논문`);
  },
  highlight: (p) => {
    const at = ymd(p.at);
    return plain(p.title, quote(p.quote), at == null ? "" : `${at}에 밑줄`);
  },
  // 대화에서 들어온 논문(2026-10-19 — 같은 날 사용자 결정으로 내 기록) — 대상 = 논문 제목(목적지), 변화 값 = Claude가 쓴 이유(따옴표 —
  // why_note와 같은 꼴), 근거 = 어디서·언제("앱 대화 · 2026-10-19") + 창 안에서 두 번 이상 다뤘으면 "N번 다룸"(관심의 반복) + 정리 노트
  // 상태("노트 준비됨" | "노트 처리 중" — 준비되면 새 카드로 다시 뜬다, collectors/capture.ts). noteReady가 없는 옛 재료(10-19 첫 판)는
  // 상태를 지어내지 않고 뺀다. 날짜는 연도까지(내 기록 갈래는 머리말에 시각이 없다 — showsTime). 종류 낱말은 머리말 몫이라 쓰지 않는다.
  captured_from_chat: (p) => {
    const at = ymd(p.capturedAt);
    const where = isCaptureSurface(p.surface) ? `${CAPTURE_SURFACE_LABEL[p.surface]} 대화` : "대화";
    // 서지만 있는 논문(2026-11-25)은 노트를 기다리지 않는다 — "노트 처리 중"이라 하면 사실이 아니다. 그 이름을 그대로 쓴다.
    const note = p.noteReady === true ? "노트 준비됨" : p.bibliographyOnly === true ? BIBLIO_ONLY : p.noteReady === false ? "노트 처리 중" : "";
    return plain(p.title, quote(p.why), [at == null ? where : `${where} · ${at}`, p.captures > 1 ? `${num(p.captures)}번 다룸` : "", note]
      .filter((s) => s !== "").join(" · "));
  },

  // ── 읽을 거리(10-07 시안 C · 2차) — 변화 값 자리에 **본문**. md 종류(핵심 주장·노트 절·저자·개념)는 payload가 md 원문 그대로(화면이
  // react-markdown으로 그리고 고정 높이에서 자른다 — 여기서 접거나 자르지 않는다: 줄바꿈이 md 구조다) · reason은 "어디서 온 글인가" 출처 한 줄
  // (사용자 결정 1: 원문 앵커 인용은 뺐다). 남들은 어떻게 쓰나는 인용 블록(payload = 문장) + 서명 줄(attribution).
  paper_claim: (p) => plain(p.title, p.md, "정리 노트 · 요약"),
  note_background: noteSection,
  note_problems: noteSection,
  note_limitations: noteSection,
  note_use_cases: noteSection,
  // 남들은 어떻게 쓰나: 본문 = 인용 문장(인용 블록) · 서명 줄 = "— 인용한 논문 제목 · 의도 낱말(S2 intent 셋만 — 그 밖·null은 생략) ·
  // 영향력 있는 인용(influential)" 중 있는 것만 · 근거 = 출처 "인용 맥락"(서명 줄이 이미 말한 것을 메타 줄이 되풀이하지 않는다 — R40).
  // 의도는 재료의 영어 키를 그대로 싣고 낱말은 여기서 붙인다(문구를 고쳐도 잡을 다시 돌리지 않는다).
  // 보조 문맥(context) = 재료의 summary(리드 요약 첫 문단 평문 — 수집기가 md 기호를 뗐다)를 그대로 — 없거나(null) 필드가 생기기 전 재료(키 없음)면 빈 문자열.
  paper_reception: (p) => ({
    subject: p.title, payload: fold(p.text), delta: null, reason: "인용 맥락",
    attribution: `— ${[fold(p.citingTitle), p.intent != null ? INTENT_WORD[p.intent] ?? "" : "", p.influential ? "영향력 있는 인용" : ""]
      .filter((s) => s !== "").join(" · ")}`,
    context: p.summary ?? "",
  }),
  // 저자는 누구인가: 대상 = 이름(목적지 /authors/<slug>) · 본문 = definition md(usage는 싣지 않는다 — 2026-12-06 멈춤) · 근거 = "저자 소개 · 서재 N편"(수집기가 1편 이상만 낸다).
  author_intro: (p) => plain(p.name, p.md, `저자 소개 · 서재 ${num(p.papers)}편`),
  // 개념 정의: 대상 = 개념 이름(목적지 /concepts/<slug>) · 본문 = definition(+usage) md · 근거 = "개념 페이지 · 논문 N편"(출처 = 개념 페이지의 절 —
  // 종류 낱말 "개념 정의"를 되풀이하지 않는다, R40. 0편이면 수를 말하지 않는다).
  concept_definition: (p) => plain(p.name, p.md, p.papers > 0 ? `개념 페이지 · 논문 ${num(p.papers)}편` : "개념 페이지"),
};

export function cardText(card: Pick<Card, "kind" | "payload">): CardText {
  // 종류와 재료의 짝은 수집기가 CardDraft<K>로 지킨다. 저장 행에서는 그 짝이 형으로 남지 않아 여기서 한 번 단언한다.
  const build = BUILD[card.kind] as Builder<KindId>;
  return build(card.payload);
}

/**
 * 대상이 읽기 시간에 보태는 최대 단위 — 대상(17px)은 화면에 2줄까지만 보인다(스펙 §5 요소 6). 2줄 ≈ 영어 20낱말(40단위)이고
 * 넘친 부분은 말줄임으로 가려져 읽을 수 없으니 시간도 주지 않는다.
 */
export const SUBJECT_UNITS_MAX = 40;

/** 한글 환산 1단위 글자 — 한글(음절·자모)·한자·가나. */
const CJK_CHAR = /[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
/** 라틴(+그리스·키릴) 문자·숫자 토큰 — 안쪽의 하이픈·쉼표·마침표·아포스트로피는 한 낱말로 잇는다(Pre-training · 31,090 · 12.3). */
const WORD_TOKEN = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Nd}]+(?:[-.,'’][\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Nd}]+)*/gu;
/** 라틴 토큰 하나의 단위 — 영어 초당 약 3낱말(NN/g 캐러셀 지침)과 한국어 초당 6자(추정 — SP8)를 맞춘 환산: 1낱말 = 2자. */
const WORD_UNITS = 2;

/**
 * 한글 환산 읽기 단위(장당 시간 재료). 한글·한자·가나 1자 = 1 · 라틴 문자·숫자 토큰 하나(낱말·수) = WORD_UNITS · 그 밖의
 * 기호·공백 = 0. 영어 논문 제목의 **글자 수**를 한국어 속도(초당 6자)로 세면 실측 덱 17장 중 13장이 상한(12초)에 닿았다 —
 * 영어는 글자가 아니라 낱말로 읽힌다(초당 약 3낱말, NN/g). 한국어 초당 6자는 근거 미확인 추정이라 상수 하나로 조정한다.
 */
export function readingUnits(s: string): number {
  return (s.match(CJK_CHAR)?.length ?? 0) + (s.match(WORD_TOKEN)?.length ?? 0) * WORD_UNITS;
}

/** 장당 시간 재료(스펙 §4 — 대상 + 변화 값 + 증감 + 근거 조각 + 서명 줄, 읽는 글자 전부) — **한글 환산 단위**(readingUnits).
 *  대상은 SUBJECT_UNITS_MAX에서 자른다(2줄 밖은 보이지 않는다). 읽을 거리의 md 본문은 **전체** 글자로 센다(사용자 결정 3 — 상한 12초는
 *  select.DWELL_MAX_MS가 그대로 막는다: 긴 본문은 상한에 닿고 관심 있으면 호버로 멈춘다). select.dwellMs가 이 수를 초당 6단위로 읽는다. */
export function cardChars(t: CardText): number {
  return Math.min(readingUnits(t.subject), SUBJECT_UNITS_MAX) + readingUnits(t.payload)
    + (t.delta ? readingUnits(t.delta.text) : 0) + readingUnits(t.reason) + readingUnits(t.attribution ?? "");
}
