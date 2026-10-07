/**
 * 카드 재료 → 화면 문장(스펙 §5 요소 6·7·8) — **순수**(DB·네트워크·Date.now() 0).
 *
 * 네 칸의 역할:
 *   subject(요소 6 대상)   — 목적지의 이름. 링크 문구가 곧 목적지를 말해야 한다(정보 향기). 정보 낱말이 먼저.
 *   payload(요소 7 변화 값) — 카드에서 가장 큰 글자. 바뀐 것은 "이전 → 이후"(단, 이후가 곧 대상인 병합·개명은 이전 쪽만 —
 *                            대상을 되풀이하지 않는다), 변화가 아닌 발견은 서재가 그것을 얼마나 가리키나(근거 있는 훅).
 *   delta                  — 부호 있는 증감(색 --ok/--err와 함께 — 색만으로 말하지 않는다). 숫자 증감이 있는 종류만.
 *   reason(요소 8 근거 조각) — "왜 눈여겨볼 만한가"의 구체적 단서 하나(서재 몇 편이 인용 · 언제 적음 — 작은 정보 격차).
 *                            종류 낱말을 되풀이하지 않는다(R40) — 내세울 단서가 없으면 지어내지 않고 빈 문자열을 낸다.
 * 카드에는 재료만 저장하므로(스펙 §2) 이 파일의 문구를 고쳐도 잡을 다시 돌리지 않는다. 견본은 tests/spotlight/text.test.ts.
 * 숫자는 en-US 천 단위 쉼표(31,090)다. 상대 시각("3일 전")은 머리말(요소 5)의 몫이라 여기서 다루지 않는다.
 * 종류 낱말(KIND_META.label — "출처·순위 변동" 등)도 머리말의 몫이라 이 네 칸에는 넣지 않는다.
 */
import { fmtYmd } from "@/app/format-time";
import type { KindId } from "./kinds";
import type { Card, PayloadOf } from "./types";

/** reason은 빈 문자열일 수 있다(단서 없음 — R40). 그때 화면은 메타 줄에 앵커만 쓴다. cardChars는 0자로 센다. */
export type CardText = { subject: string; payload: string; delta: { text: string; tone: "up" | "down" } | null; reason: string };

/** 따옴표 인용(메모·하이라이트)의 최대 글자 — 넘으면 말줄임. 변화 값 칸(23px 한 줄)이 스포트라이트 높이(홈 SPOTLIGHT_H)를 밀지 않게.
 *  읽을 거리의 인용(120자 — collectors/reading.ts)은 메타 줄(13px)에 들어가 이 상한을 쓰지 않는다. */
export const QUOTE_MAX_CHARS = 60;
/** 근거 조각(13px 메타 줄) 안에 넣는 논문 제목의 최대 글자 — 조작 버튼과 같은 줄이라 길면 버튼을 민다. */
export const REASON_TITLE_MAX_CHARS = 40;

const ARROW = " → ";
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
/** 공백만 접는다(자르지 않는다) — 수집기가 이미 자른 읽을 거리 재료용. */
const fold = (s: string): string => clip(s, Number.POSITIVE_INFINITY);
const plain = (subject: string, payload: string, reason: string): CardText => ({ subject, payload, delta: null, reason });
/** S2 인용 의도 → 근거 조각 낱말(paper_reception). 셋 밖의 값(null 포함)은 낱말이 없다 — 지어내지 않는다. */
const INTENT_WORD: Record<string, string> = { background: "배경", methodology: "방법", result: "결과" };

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
  // 수집 후보의 훅은 "서재 25편이 인용"이다 — "서재에 없음"을 큰 글자로 쓰면 숫자가 작은 글자로 밀린다.
  gap: (p) => plain(p.title, `서재 ${num(p.citedBy)}편이 인용`, "서재에 없는 논문"),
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

  // ── 읽을 거리(10-07 시안 C) — 변화 값 자리에 **문장**(화면은 prose: 본문 글자 크기 2줄, spotlight-card bodyStyle). 재료는 수집기가
  // 이미 잘라 실었다(collectors/reading.ts — 요약 160자 · 인용 120자) — 여기서는 공백만 접는다(QUOTE_MAX_CHARS 60은 내 기록의 큰 글자용이라
  // 쓰지 않는다: 인용은 메타 줄(13px)에 들어가고 전문은 도움말이 보인다).
  // 핵심 주장: 대상 = 논문 제목 · 본문 = 요약 첫 문장 · 근거 = 원문 앵커 인용 + 쪽("원문 p.N" — page가 없으면 인용만. 쪽을 지어내지 않는다).
  paper_claim: (p) => plain(
    p.title, fold(p.summary),
    [`“${fold(p.quote)}”`, p.page != null ? `원문 p.${num(p.page)}` : ""].filter((s) => s !== "").join(" · "),
  ),
  // 남들은 어떻게 쓰나: 본문 = 인용한 논문 제목 — "문장" · 근거 = 의도 낱말(S2 intent 셋만 — 그 밖·null은 생략) + 영향력 있는 인용(influential).
  // 의도는 재료의 영어 키를 그대로 싣고 낱말은 여기서 붙인다(문구를 고쳐도 잡을 다시 돌리지 않는다).
  paper_reception: (p) => plain(
    p.title, `${fold(p.citingTitle)} — “${fold(p.text)}”`,
    [p.intent != null ? INTENT_WORD[p.intent] ?? "" : "", p.influential ? "영향력 있는 인용" : ""].filter((s) => s !== "").join(" · "),
  ),
  // 벤치마크 대결: 대상 = "dataset · metric"(task가 dataset과 다르면 " · task") · 본문 = "A #1 (97.9) vs B #12 (24.7)"(값은 원문 그대로 —
  // 낮을수록 좋은 지표도 rank가 말한다) · 근거 = "같은 리더보드 N개 항목 중"(total이 없으면 빈 근거 — 수를 지어내지 않는다, R40).
  bench_contrast: (p) => plain(
    [p.dataset, p.metric, p.task !== "" && p.task !== p.dataset ? p.task : ""].filter((s) => s !== "").join(" · "),
    `${p.a.title} #${num(p.a.rank)} (${p.a.value}) vs ${p.b.title} #${num(p.b.rank)} (${p.b.value})`,
    p.total != null ? `같은 리더보드 ${num(p.total)}개 항목 중` : "",
  ),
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

/** 장당 시간 재료(스펙 §4 — 대상 + 변화 값 + 근거 조각, 증감 글자도 읽으므로 더한다) — **한글 환산 단위**(readingUnits).
 *  대상은 SUBJECT_UNITS_MAX에서 자른다(2줄 밖은 보이지 않는다). select.dwellMs가 이 수를 초당 6단위로 읽는다. */
export function cardChars(t: CardText): number {
  return Math.min(readingUnits(t.subject), SUBJECT_UNITS_MAX) + readingUnits(t.payload)
    + (t.delta ? readingUnits(t.delta.text) : 0) + readingUnits(t.reason);
}
