/**
 * Pass D 발췌 수집(설계 §9) — 게이트가 고른 엔티티 하나에 대해 "LLM에게 무엇을 보여줄지"를 모은다.
 *
 * LLM은 이 발췌만 보고 절을 고칠지 `no_change`일지 정한다. 그래서 이 파일의 설계를 지배하는 것은
 * 다음 **실측 사실** 하나다: 개념명은 링크된 노트 본문에 거의 나타나지 않는다.
 *
 *   flash-attention 5편 중 1편 · layer-normalization 37편 중 7편 · softmax 47편 중 19편
 *
 * 이유는 Pass B의 링크 규칙이다 — Pass A가 뽑은 `signals`(슬러그 목록)를 보고 붙이지, **본문에 이름이
 * 있어서 붙이는 게 아니다.** 따라서 "이 개념을 언급한 섹션"은 링크된 논문의 20~40%에만 존재하고,
 * 매칭 실패는 예외가 아니라 **다수 경로**다. 폴백(노트 `summary`)이 없으면 나머지 60~80%가 빈손으로
 * 넘어가고, LLM은 링크가 47편인 개념에 대해 19편만 보고 판단하게 된다.
 *
 * `summary`는 Pass A가 "이게 무슨 논문인가"를 2~5줄로 쓴 것이라 개념 맞춤은 아니다. 그래도 폴백으로
 * 쓰는 근거는 이 패스가 답해야 하는 질문이 "이 개념을 쓰는 논문들이 무엇인가"이기 때문이다 — 개념
 * 맞춤 문장보다 약하지만 빈손보다는 확실히 낫고, `kind`로 구분해 두면 프롬프트(Task 6)가 두 층을 다르게
 * 소개할 수 있다("이 섹션이 개념을 직접 언급한다" vs "이 개념을 쓰는 논문의 요약이다").
 *
 * **링크 quotes가 이름 매칭보다 먼저다**(링크 quotes 플랜 Task 3). 위 실측이 말하는 것은 이름
 * 재매칭이 원리적으로 못 이기는 싸움이라는 것이다 — Pass B가 링크를 붙인 근거는 이름이 아니라
 * `signals`였으니까. 그런데 그 Pass B가 링크를 붙일 때 **노트에서 직접 찍은 근거 문장**이 이제 링크에
 * 남는다(`paper_methods.quotes`·`paper_tasks.quotes` — null = 저장 전 링크, []와 같은 뜻). 그 문장은
 * 정의상 그 노트의 문장이라 이름 표기와 무관하게 원문 좌표가 된다. 그래서 순서가 이렇다:
 *
 *   quote 위치 매칭(있으면) → 이름·별칭 매칭(quote 실패 — LLM 의역·노트 개정) → summary 폴백
 *
 * quote가 실패하는 경우가 실재해서 폴백 사슬을 끊지 않는다: Pass B가 문장을 의역해 적었거나, 노트가
 * Pass A 재실행으로 개정돼 문장이 사라졌을 수 있다. 그때 발췌를 포기하면 quotes 도입이 **개선이 아니라
 * 퇴행**이 되는 논문이 생긴다(이름은 있는데 quote만 낡은 경우).
 *
 * 범위: 받은 `paperIds`로만 일한다. **어느 논문 집합을 넘길지(newPaperIds vs allPaperIds)는 호출자의
 * 몫**이다 — 신규 유입만 볼지 전량을 다시 볼지는 회차 정책이고, 그 정책이 여기 숨으면 러너가 못 바꾼다.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, paperBenchmarks, paperNotes, paperMethods, paperTasks } from "@/db/schema";
import { normalizeForMatch, normalizeQuotes } from "@/citations/text-normalize";
import {
  NOTE_SECTIONS, getNoteSummary, type NoteSection, type NoteSections,
} from "@/notes/types";
import type { EntityKind } from "./entity-description";

export type Excerpt =
  | { kind: "section"; paperId: string; paperTitle: string; sectionKey: string; text: string }
  | { kind: "summary"; paperId: string; paperTitle: string; text: string };

/**
 * 발췌 길이 상한(문자, **잘림 표시 … 포함**). 회당 논문이 47편(softmax)까지 가므로 상한이 곧 프롬프트
 * 예산이다 — 47 × 400 ≈ 18.8K자가 최악이고, 여기에 절 본문·CWC 설명·지시문이 더 붙는다. 상한을 고정으로
 * 두는 이유가 그 예측 가능성이고, 문장 경계까지 늘리면 상한이 입력에 따라 흔들린다(마침표 없는 불릿·표·
 * 수식 문단에서는 경계를 못 찾아 예외 규칙이 또 필요해진다).
 *
 * 잘린 자리가 마크다운·수식 중간이어도 그대로 둔다 — 이 발췌는 렌더 대상이 아니라 읽을거리다. 대신
 * **잘렸다는 사실은 …로 표시한다**(아래 windowAround): 문장 중간에서 시작하는 텍스트를 표시 없이 주면
 * LLM이 그것을 문단의 처음으로 읽어 문맥을 오해한다.
 *
 * ⚠ export인 이유: Pass D 프롬프트가 이 숫자를 **LLM에게 말해 준다**("발췌는 400자에서 잘리고 잘린
 * 자리에 …가 붙어 있다 — 잘린 문장 너머를 추측하지 마라"). 그 문장이 숫자를 따로 들고 있으면 여기를
 * 고치는 순간 프롬프트가 조용히 거짓말을 하고, 그걸 잡아 줄 장치가 없다. 그래서 프롬프트가 이 값을
 * 렌더한다(`notes/prompts.ts`의 `PASS_D_EXCERPT_RULE`). 이 상수는 이제 두 소비처를 갖는다.
 */
export const EXCERPT_CHARS = 400;

/**
 * 언급 앞에 확보하는 최대 문맥(문자). 상한의 40%라 **언급 뒤 설명이 항상 과반**(≥240자)을 차지한다.
 *
 * 앞뒤를 반씩 주지 않고 앞을 좁힌 근거: 산문은 앞으로 설명한다. "Layer Normalization을 각 서브층 뒤에
 * 둔다. 이는 …"에서 개념을 **설명하는** 것은 언급 뒤쪽이고, 앞쪽은 그 문장의 주어를 알려 주는 run-up일
 * 뿐이다. 개념 페이지를 쓰는 데 필요한 것은 뒤쪽이다.
 */
const MAX_LEAD = 160;

/** 잘림 표시. 앞이 잘리면 선행, 뒤가 잘리면 후행. 상한 안에서 자리를 차지한다(예산이 흔들리지 않게). */
const ELLIPSIS = "…";

/**
 * 매칭 키 — `normalizeForMatch`(D-1의 단일 정규화 원천)의 출력 위에 **후처리 한 겹**만 얹는다.
 * 새 정규화를 만들지 않는다: 따옴표·대시·줄바꿈 하이픈 분절·공백·대소문자 규칙은 전부 그 함수 것이고,
 * 여기서 추가로 하는 일은 "남은 하이픈을 공백과 같게 본다" 하나뿐이다.
 *
 * 그 한 겹이 왜 필요한가(먼저 실측하고 정했다). `normalizeForMatch`의 `dehyphenate`는 **공백이 뒤따르는**
 * 하이픈만 접합한다(`"con-\nfidence"` → `"confidence"`) — PDF 줄바꿈 분절만 잡고 진짜 복합어
 * (`"multi-head"`)는 보존하는 것이 그 함수의 의도다. 그래서 슬러그를 그대로 넣으면:
 *
 *   normalizeForMatch("flash-attention") → "flash-attention"   (하이픈 보존)
 *   normalizeForMatch("Flash Attention") → "flash attention"   ← 본문 표기
 *
 * 둘이 안 맞는다. 슬러그의 하이픈은 **단어 구분자**이지 복합어 하이픈이 아니므로, 양쪽 모두에서
 * 하이픈을 공백으로 눕히고 다시 압축하면 `flash-attention`·`Flash Attention`·`Flash-Attention`이 한 점
 * (`"flash attention"`)으로 모인다. 건초더미와 바늘에 **같은 함수를 쓰는 것**이 이 규칙의 전부다.
 *
 * ⚠ 붙여 쓴 표기(`"FlashAttention"` → `"flashattention"`)는 **일부러** 안 맞춘다. 다음 사람이 "왜 안
 * 잡지?" 하고 구분자를 전부 제거하는 쪽으로 고치지 않도록 근거를 남긴다: 그러면 건초더미에서도 공백이
 * 사라져 아래 단어 경계 판정이 통째로 무너진다(`"or gan"`이 `"organ"`과 같아진다). 그리고 얻는 게
 * 거의 없다 — 실측(2026-08-05, 노트 103편)에서 구분자를 다 없앴을 때 추가로 잡히는 논문은
 * flash-attention 1편, layer-normalization 0편, softmax 0편이었다. 정밀도를 팔 만한 크기가 아니다.
 */
function matchKey(s: string): string {
  return normalizeForMatch(s).replace(/-/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * 바늘 하나가 **두 좌표계**의 정규식을 함께 든다: `matcher`는 정규화본에서 "맞느냐"를, `locator`는
 * 원문에서 "어디냐"를 답한다. 한 쌍으로 묶는 이유는 둘이 같은 `matchKey` 결과에서 파생해야 하기
 * 때문이다 — 따로 만들면 판정과 위치가 다른 규칙을 쓰게 되고, 그러면 "언급했다"고 딱지를 단 발췌가
 * 언급을 안 보여주는 1차 구현의 결함이 형태만 바꿔 되돌아온다.
 */
type Needle = { matcher: RegExp; locator: RegExp };

/** 정규식 메타문자 이스케이프 — 개념명에 `+`(`c++`)·`.`·`(`가 실제로 들어온다. */
function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 단어 경계로 감싼 바늘. 경계를 안 두면 짧은 개념 슬러그가 남의 단어 속에서 걸린다 — `gan`이 `organ`·
 * `elegant`에, `t5`가 아무 숫자 뒤에 걸려 무관한 섹션이 "이 개념을 언급한 섹션"으로 승격된다.
 *
 * `\b` 대신 `[a-z0-9]` 여집합 lookaround를 쓰는 이유는 **노트가 한국어**라서다. `\b`는 한글을 비단어
 * 문자로 보므로 `"softmax를"`처럼 조사가 붙은 형태에서 기대대로 동작할지가 엔진 정의에 의존한다.
 * 여기서는 "영숫자에 이어 붙어 있지 않다"만 명시적으로 요구한다 — 조사·괄호·문장부호는 전부 경계로
 * 인정되고(한국어 노트의 정상 표기), 영단어 내부 매칭만 막힌다. 입력은 matchKey를 거쳐 소문자다.
 */
function needleRegex(key: string): RegExp {
  return new RegExp(`(?<![a-z0-9])${escapeRegExp(key)}(?![a-z0-9])`);
}

/**
 * **원문 좌표계**에서 같은 언급을 찾는 정규식. 위 `needleRegex`가 "맞느냐"를 정규화본 위에서 판정한다면
 * 이쪽은 "원문 어디냐"를 답한다 — 발췌 창을 옮기려면 **원본 인덱스**가 있어야 하기 때문이다.
 *
 * 왜 정규화본의 인덱스를 그냥 쓰지 못하나: `normalizeForMatch`는 길이를 바꾼다(공백 압축·하이픈 접합).
 * 정규화본에서 얻은 위치는 원문에서 다른 곳을 가리킨다.
 *
 * 그래서 리포에 이미 있는 해법을 따른다 — D-1 헤더가 지목하는 `anchor-layer`의 방식이다(표시측은
 * 오프셋 보존 제약 때문에 정규화 함수를 그대로 못 쓰고, "같게 볼 것"의 규칙을 **원본 위에서 정규식
 * 관용으로** 표현한다). 여기서 관용해야 할 등가는 하나뿐이다: 토큰 사이 구분자가 공백이든 하이픈이든
 * 몇 개든 같다(`[-\s]+`). 대소문자는 `i` 플래그가 흡수한다(그 플래그 아래 `[a-z0-9]`는 `A-Z`도 문다).
 *
 * 입력 `key`는 이미 `matchKey`를 거쳐 공백으로 토큰이 갈린 상태다 — 즉 정규화 규칙의 원천은 여전히
 * `normalizeForMatch` 하나이고, 이 함수는 그 결과를 원문 좌표계로 **투영**할 뿐 새 규칙을 만들지 않는다.
 *
 * ⚠ 건초더미에는 `normalizeQuotes`를 **먼저 적용해야 한다**(호출부 `firstMentionAt` 참조). 그 함수가
 * 접는 유니코드 대시(`−`·`–`·`—` → `-`)는 판정 쪽에서 이미 흡수되므로, 여기서 원문을 날것으로 훑으면
 * `"flash–attention"`(en dash)이 판정은 통과하고 위치는 실패하는 비대칭이 생긴다. `normalizeQuotes`는
 * 1:1 치환뿐이라 **길이를 바꾸지 않아** 오프셋이 보존된다 — 그래서 여기서만은 정규화본을 훑고 원문을
 * 자를 수 있다(`dehyphenate`는 문자를 지우므로 같은 수법을 못 쓴다).
 */
function locatorRegex(key: string): RegExp {
  const tokens = key.split(" ").filter(Boolean).map(escapeRegExp);
  return new RegExp(`(?<![a-z0-9])${tokens.join("[-\\s]+")}(?![a-z0-9])`, "i");
}

/**
 * 발췌 창 — `at`(언급 시작 위치)를 반드시 담는 최대 EXCERPT_CHARS 자의 창.
 *
 * `at < 0`은 **summary 폴백 전용** 경로다(요약에는 중심으로 삼을 언급이 없어 앞에서부터 자른다).
 * 섹션은 위치를 못 찾으면 아예 버려지므로(matchingSection) 여기 `at < 0`으로 내려오지 않는다 —
 * 그 덕에 "`section` 발췌는 예외 없이 언급을 담는다"가 불변식으로 성립한다.
 *
 * 시작점은 **언급이 있는 줄의 처음으로 스냅**하되 언급으로부터 MAX_LEAD 자보다 더 거슬러 가지 않는다.
 * 줄 경계를 고른 이유: 노트는 LLM이 쓴 마크다운이라 불릿·굵은 소제목·문단이 전부 줄 단위로 서 있다.
 * 그 경계는 문장 경계와 달리 **찾는 데 실패하지 않는다** — 수식(`$$…$$`)·표·코드가 섞인 본문에서
 * 마침표로 문장을 가르려 들면 규칙이 금세 예외투성이가 된다(실제로 이 코퍼스의 매칭 섹션 상당수가
 * LaTeX 블록이다). 줄 처음에서 시작하면 문장 중간에서 시작하는 발췌가 자연히 줄어든다.
 *
 * 잘린 쪽에 ELLIPSIS를 붙이고 **그 자리를 예산에서 뺀다** — 표시를 예산 밖에 두면 상한이 400을 넘어
 * "47편 × 400자"라는 프롬프트 예산 계산이 어긋난다.
 */
function windowAround(raw: string, at: number): string {
  const md = raw.trim();
  const start =
    at < 0 ? 0 : Math.max(md.lastIndexOf("\n", at) + 1, at - MAX_LEAD, 0);

  const head = start > 0;
  let budget = EXCERPT_CHARS - (head ? ELLIPSIS.length : 0);
  const tail = start + budget < md.length;
  if (tail) budget -= ELLIPSIS.length;

  return (
    (head ? ELLIPSIS : "") + md.slice(start, start + budget) + (tail ? ELLIPSIS : "")
  );
}

/**
 * 매칭 대상 섹션인가 — `na`·빈 본문 제외. 두 탐색(quote 위치·이름)이 **같은 판단**을 쓰게 하는 한 곳이다.
 * `na` 제외의 근거는 아래 `matchingSection` 도크("해당 없음" 서술을 근거로 주면 LLM이 부재를 존재로
 * 읽는다) — quote 경로도 같다: Pass B가 문장을 찍은 뒤 노트가 개정돼 그 섹션이 na로 내려갔다면,
 * 문장이 md에 남아 있어도 그것은 이제 "해당 없음" 서술의 일부다.
 */
function isMatchableSection(sec: NoteSection | undefined): sec is NoteSection {
  return sec != null && sec.status !== "na" && typeof sec.md === "string" && sec.md.trim() !== "";
}

/**
 * 이 논문 노트에서 개념을 언급한 섹션 하나. 없으면 undefined(호출자가 summary로 폴백).
 *
 * **선택 규칙: `NOTE_SECTIONS` 정의 순서로 첫 매칭.** 결정론이어야 하는 이유부터 — 같은 DB·같은 개념에
 * 대해 회차마다 다른 섹션이 뽑히면 같은 입력이 다른 프롬프트를 만들고, `no_change`가 나왔어야 할 자리에
 * 흔들리는 재작성이 생긴다. jsonb 키 순회 순서 같은 우연에 기대면 안 된다.
 *
 * 그 순서를 고른 이유(단순한 결정론이면 아무 고정 순서나 되지만, 이왕이면 좋은 것을 고른다):
 * `NOTE_SECTIONS`는 임의 나열이 아니라 **서사 순서**다(왜 → 무엇·어떻게 → 결과 → 평가, types.ts:4).
 * 앞쪽(background·prior_limits·problems·framework·principles)은 개념이 **설명되는** 자리고, 뒤쪽
 * (experiments·comparison)은 표와 수치 사이에서 이름만 스치는 자리다. 앞에서부터 집으면 "왜 이 개념을
 * 쓰는가"가 담긴 문단이 먼저 잡힌다 — 개념 페이지를 쓰는 데 필요한 것이 정확히 그것이다.
 *
 * `status === "na"`는 건너뛴다. 명시적 na는 md가 있어도 "해당 없음" 서술이고(parsePassAOutput이 md를
 * 지우지 않고 status만 남긴다), 그걸 근거로 주면 LLM이 부재를 존재로 읽는다. 형제 `buildSectionsDigest`가
 * Pass B 입력에서 na를 빼는 것과 같은 판단이다.
 *
 * **위치를 못 찾은 섹션도 건너뛴다** — 이 파일의 계약 중 제일 값비싼 판단이다. 판정(정규화본)과
 * 위치(원문)가 두 좌표계라, "맞다고는 하는데 원문 어디인지 모르는" 상태가 원리적으로 남는다
 * (`dehyphenate`가 길이를 바꾸는 정규화라 로케이터가 원문 위에서 재현할 수 없다 — `"atten- tion"`).
 * 그때 앞 400자를 `section` 딱지로 내보내는 선택지가 있었지만 버렸다: 그것이 바로 직전 커밋이 고친
 * 결함이다("이 논문이 이 개념을 다룬 대목"이라 소개해 놓고 언급을 안 보여주는 것). 딱지가 틀린 발췌는
 * 딱지가 없는 `summary`보다 나쁘다. 건너뛰면 불변식이 절대적이 된다 — **`section` 발췌는 예외 없이
 * 언급을 담는다.** 못 찾으면 `summary`로 강등되고, 그것도 없으면 그 논문은 빠진다.
 */
function matchingSection(
  sections: NoteSections, needles: Needle[],
): { sectionKey: string; md: string; at: number } | undefined {
  const bySection = sections as Partial<Record<string, NoteSection>>;
  for (const { key } of NOTE_SECTIONS) {
    const sec = bySection[key];
    if (!isMatchableSection(sec)) continue;
    const hay = matchKey(sec.md);
    if (!needles.some((n) => n.matcher.test(hay))) continue;
    // 판정은 통과했는데 원문에서 위치를 못 찾으면 **이 섹션은 쓰지 않는다**(아래 계약). 다음 섹션으로
    // 계속 — 뒤에 위치까지 잡히는 매칭 섹션이 있으면 그쪽이 낫다. 순서는 여전히 정의 순서라 결정론이다.
    const body = sec.md.trim();
    const at = firstMentionAt(body, needles);
    if (at < 0) continue;
    return { sectionKey: key, md: body, at };
  }
  return undefined;
}

/**
 * 원문에서 **가장 먼저** 나오는 언급의 위치. 못 찾으면 -1(호출부가 그 섹션을 버린다).
 *
 * ⚠ 판정(정규화본)이 통과했는데 여기가 -1을 내는 **비대칭의 정확한 폭**은 다음과 같다. 실측보다 좁게
 * 적어 두면 노트 표기가 달라지기 시작할 때 아무도 이 자리를 의심하지 않으므로 전수로 남긴다:
 *
 *   A. 공백 수·대소문자 차이            → 잡는다(`[-\s]+` + `i` 플래그)
 *   B. 유니코드 대시 `–`·`—`·`−`        → 잡는다(위 `normalizeQuotes` 선적용 — 길이 보존이라 가능)
 *   C. 곡선따옴표                        → 무관(바늘 바깥 문자라 위치에 영향 없음)
 *   D. 줄바꿈 하이픈 분절 `"atten- tion"` → **못 잡는다**. `dehyphenate`가 문자를 지우는(길이를 바꾸는)
 *      정규화라 원문 좌표계에서 재현할 수 없다. 남은 유일한 비대칭이고, 이 경우 섹션이 버려진다.
 *
 * D를 잡으려면 anchor-layer처럼 글자 사이 하이픈 갭까지 관용해야 하는데(`(?:-\s*)?`), 그쪽 건초더미는
 * PDF 추출물이라 사정이 다르다 — 여기 건초더미는 LLM이 쓴 마크다운 노트다. 실측(노트 103편, 세 개념)에서
 * 이 경로가 탄 발췌는 0건이라 관용을 더 넣지 않았다. 노트에 PDF 원문을 그대로 옮기는 경로가 생기면
 * 그때 D를 다시 볼 것.
 *
 * 여러 언급 중 첫 번째를 고르는 규칙의 근거는 둘이다. ① 결정론 — 같은 입력이 같은 창을 내야 한다.
 * 회차마다 다른 대목이 뽑히면 같은 DB가 다른 프롬프트를 만들고, `no_change`였어야 할 자리에 흔들리는
 * 재작성이 생긴다(섹션 선택이 정의 순서인 것과 같은 이유). ② 산문에서 개념이 **도입되는** 자리가 첫
 * 언급이다. 뒤의 언급은 대개 앞을 되받는 참조("앞서의 X를 …")라 그 자체로는 개념을 설명하지 않는다.
 *
 * 바늘이 여럿(이름·슬러그·별칭)일 때도 **위치가 가장 앞선 것**이 이긴다 — 바늘 배열 순서에 기대면
 * 별칭 하나가 추가되는 것만으로 기존 개념의 창이 조용히 옮겨간다.
 */
function firstMentionAt(md: string, needles: Array<Pick<Needle, "locator">>): number {
  // normalizeQuotes는 1:1 치환이라 길이가 보존된다 — 이 정규화본에서 얻은 인덱스는 md에 그대로 쓴다.
  // (D-1의 규칙을 여기서 다시 적지 않으려고 그 함수를 부른다. 대시 목록을 복사해 두면 원천이 갈린다.)
  const hay = normalizeQuotes(md);
  let best = -1;
  for (const { locator } of needles) {
    const m = locator.exec(hay);
    if (m !== null && (best < 0 || m.index < best)) best = m.index;
  }
  return best;
}

/**
 * quote 위치를 원문에서 잡을 때 로케이터로 쓰는 **선두 토큰 수**. 전문(全文)을 정규식으로 만들지 않는
 * 이유: 인용이 길수록 원문과 어긋날 자리가 늘어(공백·문장부호·의역 꼬리) 전문 정규식은 긴 quote에서
 * 깨지기 쉽다. 창을 잡는 데 필요한 것은 **시작 위치 하나**고, 그건 선두 몇 토큰이면 충분하다 —
 * 8토큰이면 우연히 다른 자리에 또 있을 만큼 짧지 않다(판정은 아래 quoteMatchingSection에서 전문
 * 포함 검사로 이미 끝났으니, 로케이터가 앞쪽의 다른 자리를 물어도 그 섹션에 quote가 있다는 사실은
 * 참이다 — 창이 quote 시작이 아니라 같은 표현의 앞선 등장을 담는 정도의 어긋남만 남는다).
 */
const QUOTE_LEAD_TOKENS = 8;

/**
 * 링크 quotes로 섹션·위치를 잡는다. 없으면 undefined(호출자가 이름 매칭 → summary로 폴백).
 *
 * 순회 순서가 계약이다: **quote가 바깥, 섹션이 안쪽.** Pass B가 찍은 순서대로 각 quote를 노트 전체에서
 * 찾고, **첫 성공 quote에서 멈춘다**(논문당 발췌 1개 계약 — 어느 quote를 쓸지는 Pass B가 근거를 적은
 * 순서가 정한다). 한 quote가 여러 섹션에 있으면 `NOTE_SECTIONS` 정의 순서 첫 섹션이다 —
 * `matchingSection`과 같은 결정론 근거(같은 입력 → 같은 프롬프트).
 *
 * 판정과 위치가 여기서도 두 좌표계다(이름 매칭과 동형):
 *   판정 — `matchKey(quote)`가 `matchKey(sec.md)`에 **부분 문자열로 포함**되는가. 단어 경계를 안 거는
 *   이유는 바늘이 개념명(짧다 — `gan` ⊂ `organ` 오탐)이 아니라 문장(길다 — 우연 포함이 사실상
 *   불가능)이기 때문이다.
 *   위치 — quote 선두 QUOTE_LEAD_TOKENS 토큰으로 만든 `locatorRegex`를 원문에서 실행(`windowAround`가
 *   원본 인덱스를 요구한다). 판정은 통과했는데 위치를 못 찾는 비대칭(`firstMentionAt` 도크의 D —
 *   줄바꿈 하이픈 분절)은 여기도 남고, 그때 그 섹션을 건너뛰는 계약도 같다. quote 경로의 불변식은
 *   정확히는 **창이 quote 선두 표현의 등장을 담는다**까지다 — 같은 선두 표현이 섹션 앞쪽에 또 있으면
 *   창이 그쪽에 앵커돼 quote 본체를 놓칠 수 있다(리뷰 실측 — QUOTE_LEAD_TOKENS 도크가 그 감수를
 *   적어 둔 그 어긋남). 그래도 창이 담는 것은 그 개념의 실제 언급 표현이다.
 */
function quoteMatchingSection(
  sections: NoteSections, quotes: string[],
): { sectionKey: string; md: string; at: number } | undefined {
  const bySection = sections as Partial<Record<string, NoteSection>>;
  for (const quote of quotes) {
    const qKey = matchKey(quote);
    if (qKey === "") continue; // 빈 quote — 빈 문자열은 모든 본문에 "포함"돼 전 섹션이 거짓 매칭된다
    const locator = locatorRegex(qKey.split(" ").slice(0, QUOTE_LEAD_TOKENS).join(" "));
    for (const { key } of NOTE_SECTIONS) {
      const sec = bySection[key];
      if (!isMatchableSection(sec)) continue;
      if (!matchKey(sec.md).includes(qKey)) continue;
      const body = sec.md.trim();
      const at = firstMentionAt(body, [{ locator }]);
      if (at < 0) continue;
      return { sectionKey: key, md: body, at };
    }
  }
  return undefined;
}

/**
 * 링크 quotes 일괄 로드 — kind에 맞는 링크 테이블(`paper_methods`/`paper_tasks`/`paper_benchmarks`)에서 (엔티티 id,
 * paperIds) 몫을 **1회 조회**로 가져온다(N+1 금지 — 노트 조회와 같은 규율, `paperIds`는 47편까지 간다).
 * 빈 배열 가드는 호출자(collectEnrichExcerpts 첫 줄)가 이미 섰다.
 *
 * quotes가 없는 링크(null·[])는 맵에서 아예 뺀다 — 스키마 주석의 "null과 []를 가르지 않는다(둘 다
 * '쓸 인용 없음')"를 여기서 한 번 접어, 소비처는 `get() === undefined` 하나만 본다.
 */
async function loadLinkQuotes(
  db: Db, entity: { kind: EntityKind; id: string }, paperIds: string[],
): Promise<Map<string, string[]>> {
  const rows = entity.kind === "method"
    ? await db
        .select({ paperId: paperMethods.paperId, quotes: paperMethods.quotes })
        .from(paperMethods)
        .where(and(eq(paperMethods.methodId, entity.id), inArray(paperMethods.paperId, paperIds)))
    : entity.kind === "task"
      ? await db
          .select({ paperId: paperTasks.paperId, quotes: paperTasks.quotes })
          .from(paperTasks)
          .where(and(eq(paperTasks.taskId, entity.id), inArray(paperTasks.paperId, paperIds)))
      : await db
          .select({ paperId: paperBenchmarks.paperId, quotes: paperBenchmarks.quotes })
          .from(paperBenchmarks)
          .where(and(
            eq(paperBenchmarks.benchmarkId, entity.id), inArray(paperBenchmarks.paperId, paperIds),
          ));
  const out = new Map<string, string[]>();
  for (const r of rows) if (r.quotes != null && r.quotes.length > 0) out.set(r.paperId, r.quotes);
  return out;
}

/**
 * 논문별 발췌 최대 1건. 순서는 **넘겨받은 `paperIds` 순서** — 호출자(게이트)가 이미 코드포인트로 확정해
 * 이력에 저장하는 순서라, 여기서 다시 정렬하면 프롬프트 순서와 이력 순서가 갈린다.
 *
 * 노트가 없는 논문은 그냥 빠진다(innerJoin). Pass A 미실행·실패 논문이 여기 섞이는 것은 정상이고,
 * 빈 자리를 만들어 넘기면 프롬프트에 제목만 있는 유령 항목이 생긴다.
 *
 * ⚠ N+1 금지: 조회는 **1회**다. `paperIds`가 47편까지 가는데 논문마다 노트를 읽으면 회차당 수백 쿼리가
 * 된다. 빈 배열 가드가 먼저 있는 이유는 `inArray(col, [])`가 드리즐에서 `false` 상수로 접히긴 하지만
 * 굳이 왕복할 이유가 없어서다.
 */
export async function collectEnrichExcerpts(
  db: Db,
  // kind·id는 링크 quotes의 조회 좌표다(어느 링크 테이블의 어느 행인가). 호출자(run-pass-d.ts)의
  // EnrichTarget이 이미 둘 다 들고 있어 구조적으로 그대로 맞는다.
  entity: { kind: EntityKind; id: string; name: string; slug: string; aliases: string[] },
  paperIds: string[],
): Promise<Excerpt[]> {
  if (paperIds.length === 0) return [];

  // 바늘: 이름·슬러그·별칭 전부. aliases가 매칭률에 직접 걸린다 — mergeMethod가 병합된 개념의 slug·name을
  // 거기 흡수하므로(merge-method.ts), 별칭을 빼면 병합 전 표기로 쓰인 노트가 통째로 안 잡힌다.
  // 빈 키는 버린다(빈 정규식은 모든 문자열에 매치돼 전 섹션이 거짓 매칭된다).
  const needles: Needle[] = [entity.name, entity.slug, ...entity.aliases]
    .map(matchKey)
    .filter((k) => k !== "")
    .map((k) => ({ matcher: needleRegex(k), locator: locatorRegex(k) }));

  const quotesByPaper = await loadLinkQuotes(db, entity, paperIds);

  const rows = await db
    .select({
      paperId: paperNotes.paperId,
      title: papers.title,
      sections: paperNotes.sections,
    })
    .from(paperNotes)
    .innerJoin(papers, eq(papers.id, paperNotes.paperId))
    .where(inArray(paperNotes.paperId, paperIds));

  const byPaper = new Map(rows.map((r) => [r.paperId, r]));

  const out: Excerpt[] = [];
  for (const paperId of paperIds) {
    const row = byPaper.get(paperId);
    if (row === undefined) continue; // 노트 없음
    const sections = row.sections as NoteSections;
    // papers.title은 nullable이라 빈 제목이 나올 수 있다. ⚠ 이 값이 빈 문자열로 프롬프트에 나가면 LLM이
    // 그 논문을 식별하지 못한다(발췌 여러 건이 제목 없이 나열된다). 실측(노트 103편)에선 링크된 논문
    // 전부가 제목을 갖고 있어 지금은 무해하다 — 제목 없는 논문이 노트를 갖게 되면 프롬프트(Task 6)가
    // 이 빈 값을 어떻게 소개할지 정해야 한다(id 노출·해당 항목 제외 등).
    const paperTitle = row.title ?? "";

    // 우선순위(파일 헤더): quote 위치 → 이름·별칭 → summary. `??`가 폴백 사슬이다 — quote가 있는데
    // 전부 실패해도(의역·노트 개정) 이름 매칭 기회는 남는다. 여기를 삼항으로 바꾸면(quote 있으면
    // quote만) 이름은 있는데 quote만 낡은 논문이 summary로 떨어져 quotes 도입이 퇴행이 된다.
    const quotes = quotesByPaper.get(paperId);
    const hit = (quotes !== undefined ? quoteMatchingSection(sections, quotes) : undefined)
      ?? matchingSection(sections, needles);
    if (hit !== undefined) {
      out.push({
        kind: "section", paperId, paperTitle,
        sectionKey: hit.sectionKey, text: windowAround(hit.md, hit.at),
      });
      continue;
    }
    // 폴백. summary가 없는 구 노트(summary 신설 전 저장분)는 getNoteSummary가 null을 주고, 그 논문은
    // 보여줄 것이 없으므로 빠진다 — 개념과 무관한 섹션을 아무거나 집어 채우는 것보다 정직하다.
    // 여기는 창을 옮길 언급이 없다(요약에 개념명이 나올 이유가 없다) — 앞에서부터 자르는 것이 맞다.
    // summary는 Pass A가 "이게 무슨 논문인가"를 압축한 리드라 앞부분이 곧 대표값이기도 하다.
    const summary = getNoteSummary(sections);
    if (summary !== null)
      out.push({ kind: "summary", paperId, paperTitle, text: windowAround(summary.md, -1) });
  }
  return out;
}
