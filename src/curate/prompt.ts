// 큐레이터 판정 프롬프트(개념 층 스펙 §3.2) — 후보(T4 collectCandidates) → 문자열 1장. 순수 조립이라
// DB·네트워크를 모르고, 실제 호출은 러너(T7 runCurate)가 공급자 모듈로 한다.
//
// 이 프롬프트가 A/B/D와 다른 점 하나가 아래 규칙 대부분을 지배한다: **여기서 나온 답은 사람의 승인
// 없이 카탈로그를 바꾼다**(K3 — merge·rename 자동 적용). Pass D가 "뭐라도 써라"로 읽히면 절이
// 흔들리는 정도지만, 큐레이터가 그렇게 읽히면 서로 다른 개념이 합쳐지고 사람이 되돌리기로 수습해야
// 한다. 그래서 "빈 배열이 정상 답"(CURATE_EMPTY_RULE)이 규칙 목록의 맨 앞에 선다.
//
// TERM_RULE은 notes/prompts.ts의 것을 **그대로** import한다(문장 복제 금지 — 개념 페이지·논문 노트와
// 용어 규칙이 갈리면 안 된다).
//
// 카드는 **id당 한 번만** 선다(코디네이터 추가 판정). 한 쌍의 두 개념이 다른 쌍에도 걸리는 일은
// 드물지 않은데, 카드를 쌍마다 다시 찍으면 같은 id가 두세 번 나타나 LLM이 **다른 개념으로 읽는다**
// (그리고 토큰도 그만큼 샌다). 그래서 쌍은 카드를 재출력하지 않고 "id ↔ id (유사도)" 한 줄로 두
// 카드를 **가리키기만** 하고, 쌍에서 처음 나온 개념의 카드만 그 아래에 붙인다.
//
// 호출이 **묶음마다 하나**로 갈린 뒤(2026-09-21), 한 프롬프트에는 셋 중 한 묶음만 채워 들어온다 —
// 나머지 두 자리는 빈 배열이고 아래 block()이 "(없음)"으로 세운다. 그래서 이 함수는 세 묶음을 다
// 받는 형상을 유지한다: 호출자가 어느 묶음을 채웠든 같은 골격(규칙 → 출력 형식 → 세 묶음)이 서고,
// 묶음별 프롬프트가 서로 다른 문서가 되지 않는다. 카드 1회 규칙도 그 형상 덕에 그대로 성립한다.
//
// 버전 상수(NOTE/SUGGEST/ENRICH_PROMPT_VERSION 계열)는 **두지 않는다**: 큐레이터에는 "버전이 올랐으니
// 다시 묻는다"는 게이트가 없다 — 후보는 아직 카드에 안 실린 개념·다시 볼 개념(개별로 안 봤거나 본문이 바뀐 것)·임베딩 이웃 쌍으로만
// 정해진다(candidates.ts). 없는 게이트의 손잡이를 만들면 다음 사람이 그 값을 올려도 아무 일이
// 일어나지 않는다(그 침묵이 이 리포가 프롬프트 버전 주석에서 가장 경계하는 것이다).
import { TERM_RULE } from "@/notes/prompts";
import type { CandidateConcept, CurateCandidates } from "./candidates";

/** 후보 줄에 싣는 정의 요약 길이. 숫자를 규칙 문장에 **주입**하는 이유는 ENRICH_EXCERPT_RULE이
 *  EXCERPT_CHARS를 주입하는 이유와 같다(notes/prompts.ts 머리) — 문자열에 손으로 적으면 상수를
 *  고치는 순간 프롬프트가 조용히 거짓말을 한다. */
export const CURATE_DEFINITION_CHARS = 200;

const CURATE_ROLE =
  "너는 개인 논문 서재의 **개념 카탈로그 큐레이터**다. 아래 후보를 보고 카탈로그를 정리할 동작만 JSON으로 출력하라(설명·서문 금지).";

// 압력 빼기. merge·rename은 사람 승인 없이 즉시 적용되므로 "확신 없으면 하지 마라"가 이 프롬프트의
// 제1규칙이다. 다음 회차가 또 묻기 때문에 미루는 비용은 거의 0이다.
const CURATE_EMPTY_RULE =
  "**아무것도 하지 않는 것이 기본값이다** — 네 배열이 전부 비어도 좋은 답이다. 확신이 서는 것만 담아라. " +
  "여기서 낸 병합·개명은 사람의 승인 없이 바로 적용되고, 틀리면 사람이 되돌려야 한다. 애매하면 다음 회차에 다시 묻는다.";
const CURATE_ID_RULE =
  "id는 위 목록에 적힌 id를 **그대로** 옮겨 써라 — 목록에 없는 id나 이름·slug를 id 자리에 쓰면 그 항목은 버려진다.";
const CURATE_ONE_ACTION_RULE =
  "한 개념은 한 동작에만 넣어라(merge의 from · rename·split·discard의 대상). 같은 id가 두 번 나오면 **첫 동작만** 적용된다. " +
  "A→B와 B→A를 함께 내지 마라 — 둘 다 버려진다.";
const CURATE_REASON_RULE =
  "모든 항목에 reason을 한국어 한 줄로 적어라 — reason이 없거나 빈 항목은 버려진다(근거 없는 변경 금지).";
const CURATE_TRUNCATION_RULE =
  // ⚠ 이 문장에 "(없음)" 리터럴을 쓰지 않는다 — 묶음 자리표시자와 같은 글자라, 비어 있는 프롬프트에서
  // 자리표시자 수를 세는 핀(tests/curate/prompt.test.ts)이 규칙 문장까지 함께 세게 된다.
  `정의는 ${CURATE_DEFINITION_CHARS}자에서 잘리고 잘린 자리에 …가 붙어 있다 — 잘린 문장 너머를 추측하지 마라. 정의 자리에 없음이라고 적힌 개념은 이름·slug·출처만으로 판단해야 한다.`;

const CURATE_MERGE_RULE =
  "merge는 **같은 것을 가리키는 두 이름**일 때만이다(표기 변형·약어·단복수·오탈자). 주제가 비슷하다거나 상위-하위 관계인 것은 병합이 아니다. " +
  "방향: **살아남는 쪽이 to**다 — 더 표준적인 표기를 고르고, 우열이 없으면 논문이 더 많이 붙은 쪽을 to로 한다. " +
  "지는 쪽(from)의 이름과 slug는 시스템이 to의 별칭으로 보존하므로 이름을 잃지 않는다.";
const CURATE_RENAME_RULE =
  "rename은 **표기 정규화**다 — 뜻을 바꾸는 개명은 하지 마라. 옛 이름은 시스템이 별칭에 넣으므로 aliases에는 그 밖의 표기 변형만 담고, 없으면 빈 배열로 둔다.";
const CURATE_SPLIT_RULE =
  "split은 한 이름이 실제로 **서로 다른 두 가지**를 뜻할 때만이다. 조각은 2개 이상이어야 한다(1개면 버려진다). " +
  "각 조각의 paperIds에는 그 조각으로 갈 논문을 담되 **그 개념 아래 나열된 논문 id 중에서만** 고른다 — 목록 밖 id는 버려지고, " +
  "논문이 하나도 안 남는 조각은 재배분할 것이 없어 그 split 전체가 버려진다. 한 논문은 한 조각에만 넣어라. " +
  "split은 자동으로 적용되지 않고 사람에게 **제안**으로 간다.";
const CURATE_DISCARD_RULE =
  "discard는 **개념이 아닌 것**을 카탈로그에서 내리는 것이다 — 논문 제목이 그대로 개념이 된 것, 또는 너무 일반적이어서 아무것도 구분하지 못하는 말. " +
  "**모델·시스템·아키텍처의 고유 이름(예: Transformer·Whisper·Gemini 1.5)은 이 서재에서 개념이다** — 서재 어휘(CWC)가 모델명을 method로 두고, 논문들이 그 이름으로 서로를 가리킨다. 그 이유로는 내리지 마라. " +
  "쓸모가 적어 보인다는 이유로 내리지 마라(논문 1편짜리라는 것은 근거가 아니다 — 갓 들어온 개념도 1편에서 시작한다). discard도 **제안**으로만 간다.";

const CURATE_OUTPUT_FORMAT = [
  "출력 형식(JSON):",
  "{",
  '  "merge": [{"from": "<id>", "to": "<id>", "reason": string}],',
  '  "rename": [{"id": "<id>", "name": string, "aliases": string[], "reason": string}],',
  '  "split": [{"id": "<id>", "into": [{"name": string, "paperIds": ["<논문 id>"]}], "reason": string}],',
  '  "discard": [{"id": "<id>", "reason": string}]',
  "}",
  "네 배열이 모두 있어야 한다 — 할 일이 없는 배열은 []로 둔다.",
].join("\n");

/** 정의 한 줄 요약. 개행을 공백으로 접는 것은 후보 줄이 목록의 한 항목으로 읽히게 하기 위함이다. */
function definitionDigest(def: string | null): string {
  const t = (def ?? "").replace(/\s+/g, " ").trim();
  if (t === "") return "(없음)";
  return t.length > CURATE_DEFINITION_CHARS ? `${t.slice(0, CURATE_DEFINITION_CHARS)}…` : t;
}

/** 제목 없는 논문의 표기 — notes/prompts.ts UNTITLED_PAPER와 같은 판단(빈 자리를 그대로 두면 LLM이
 *  서식 오류로 읽거나 앞 항목 제목을 이어 붙인다. 항목을 가르는 일은 앞의 id가 이미 하고 있다). */
const UNTITLED_PAPER = "(제목 없음)";

/** 후보 한 줄 — id가 맨 앞에 선다(LLM이 그대로 옮겨 쓸 값이라 눈에 먼저 걸려야 한다).
 *  R3: 링크 논문(≤ CURATE_PAPERS_PER_CANDIDATE건, 최신순)을 함께 싣는다 — split의 paperIds가 고를 수
 *  있는 **어휘 전부**가 이 줄들이다. 여기 없는 id를 LLM이 쓰면 파서가 버린다(parse.ts knownPaperIds). */
function conceptLine(c: CandidateConcept): string {
  const papers = c.papers.length > 0
    ? c.papers.map((p) => `    ${p.id} ${p.title?.trim() === "" || p.title == null ? UNTITLED_PAPER : p.title}`).join("\n")
    : "    (논문 없음)";
  return [
    `- id=${c.id} · ${c.name} (slug: ${c.slug}) · 출처 ${c.origin} · 논문 ${c.paperCount}편`,
    `  정의: ${definitionDigest(c.definition)}`,
    `  논문:\n${papers}`,
  ].join("\n");
}

/** 빈 묶음은 "(없음)"으로 세운다 — 빈 자리를 그대로 두면 LLM이 서식 오류로 읽거나 앞 묶음을 이어 붙인다
 *  (notes/prompts.ts UNTITLED_PAPER 문단과 같은 판단). */
const block = (head: string, lines: string[]): string => `# ${head}\n${lines.length > 0 ? lines.join("\n") : "(없음)"}`;

export function buildCuratePrompt(c: CurateCandidates): string {
  // 카드 1회 규칙 — 먼저 부른 쪽이 그 id의 카드를 갖는다(머리주석 참고). 호출 순서가 곧 우선순위라
  // fresh → recheck → pairs 순으로 세운다.
  const listed = new Set<string>();
  const card = (x: CandidateConcept): string[] => {
    if (listed.has(x.id)) return [];
    listed.add(x.id);
    return [conceptLine(x)];
  };
  const freshLines = c.fresh.flatMap(card);
  const recheckLines = c.recheck.flatMap(card);
  // 쌍은 두 카드를 **가리키는 한 줄**이다(카드 재출력이 아니다 — 같은 개념이 두 번 서면 LLM이 다른
  // 개념으로 읽는다). 쌍에서 처음 나온 개념의 카드만 그 아래에 이어 붙인다.
  const pairRefs = c.pairs.map((p) => `- ${p.a.id} ↔ ${p.b.id} (유사도 ${p.sim.toFixed(3)})`);
  const pairCards = c.pairs.flatMap((p) => [...card(p.a), ...card(p.b)]);
  const pairLines = c.pairs.length > 0 ? [...pairRefs, ...(pairCards.length > 0 ? ["", ...pairCards] : [])] : [];

  return [
    CURATE_ROLE,
    TERM_RULE,
    CURATE_EMPTY_RULE,
    [CURATE_ID_RULE, CURATE_ONE_ACTION_RULE, CURATE_REASON_RULE, CURATE_TRUNCATION_RULE].join("\n"),
    [CURATE_MERGE_RULE, CURATE_RENAME_RULE, CURATE_SPLIT_RULE, CURATE_DISCARD_RULE].join("\n"),
    CURATE_OUTPUT_FORMAT,
    // fresh의 기준은 생성 시각이 아니라 **노출 여부**다(0050 curated_at) — 제목이 "새로 생긴"이면
    // LLM이 "갓 만들어진 것치고는 정돈돼 있다"처럼 나이를 근거로 읽는데, 여기 서는 개념 중 상당수는
    // 오래전에 생겼지만 상한에 밀려 한 번도 카드에 못 올라온 것들이다.
    block(`아직 큐레이션 카드에 오른 적 없는 개념 ${c.fresh.length}종(오래된 것부터)`, freshLines),
    // 다시 볼 개념(recheck — 구 single)은 "이미 본 것을 그냥 다시"가 아니다(0066) — 개별 카드로 본 적이 없거나(쌍 카드로만 실림) 그 뒤
    // 본문이 바뀐 것만 선다. 논문 편수는 조건이 아니라서(10-05) 제목도 편수를 말하지 않는다 — 카드의 "논문 N편"이 사실을 따로 말한다.
    block(`이미 카드에 오른 개념 중 아직 개별로 안 봤거나 본문이 바뀐 것 ${c.recheck.length}종 — 개념 하나씩 이름·범위·파편 여부를 본다(논문 수가 적다는 사실 자체는 근거가 아니다)`, recheckLines),
    block(
      `비슷한 이름 쌍 ${c.pairs.length}건 — 이름·정의 임베딩이 가깝다(같은 것이라는 뜻은 아니다). 각 줄의 두 id는 바로 아래 카드를 가리킨다`,
      pairLines,
    ),
    "이제 위 출력 형식의 JSON만 출력하라. 확신이 서지 않으면 빈 배열이다.",
  ].join("\n\n");
}
