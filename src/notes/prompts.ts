// Pass A/B 프롬프트(H-1 §2·§4b) — 순수 문자열 조립. 스키마 문서(Karpathy ③)의 실현체가 이 주입이다(§5b).
// 개정 시 해당 pass의 버전을 올려야 재생성 판정이 작동한다(§7 리스크 3).
import { NOTE_SECTIONS, SUGGEST_NEW_CAP, type NoteSection, type NoteSections, type NoteSignals } from "./types";
import type { FactPackage, SystemPackage } from "./context-package";
import { BENCHMARK_LINK_KINDS } from "@/db/schema";
import { PROMPT_SECTION_KEYS } from "@/classify/entity-kind-tables";
import type { EntityKind, EntitySectionEntry, SectionKey } from "@/classify/entity-description";
import { emptyOpenSectionKeys } from "@/classify/section-write";
// EXCERPT_CHARS는 값으로 가져온다 — 아래 ENRICH_EXCERPT_RULE이 그 숫자를 LLM에게 말해 주기 때문에
// 문자열로 복제하면 수집 쪽 상수를 고치는 순간 프롬프트가 조용히 거짓말을 한다(같은 사실을 두 곳이
// 각자 선언하는 패턴). 순환은 없다: enrich-excerpts는 이 파일을 import하지 않는다.
import { EXCERPT_CHARS, type Excerpt } from "@/classify/enrich-excerpts";
import type { NeighborConcept } from "@/classify/enrich-neighbors";

// h1-3(사용자 검수): mermaid 제거 — 순수 markdown(표·화살표·목록)으로 흐름을 표현해 앱·Confluence
//   어디서든 별도 렌더러 없이 읽히게(§2). mermaid는 렌더러 의존이라 붙여넣는 곳에서 코드로 보임.
// h1-4(정보설계 감사 4건 + 사용자 요구): (A) 최상위 summary 리드 요약 2~5줄 신설 — "이게 무슨 논문인가"를
//   핵심 기여 중심으로 앞머리에. (E) 실험/비교 표에 원본 Table 번호 명시 + 캡션 앵커로 원문 표 역점프.
//   (G) 화자 구분 강화 — 저자 주장은 앵커로 뒷받침, 정리자 해석은 '(정리자 해석)' 마커로 명시(날조 금지 강화).
//   (I) 데이터셋·지표 정형화 — 성능은 가능하면 markdown 표(| 데이터셋 | 지표 | 값 | 대비 |).
//
// 버전은 pass별로 분리한다(단일 PROMPT_VERSION 폐지). 이유: 두 pass는 비용이 다르다 —
//   Pass A는 본문 전체를 투입하는 비싼 쪽이고, Pass B는 노트 요약만 먹는 싼 쪽이다. 공유 상수였을 때는
//   B 프롬프트를 한 줄만 고쳐도 selectNoteTargets가 전편을 A까지 재생성해, 검증 통과한 앵커까지 버렸다.
//   두 값이 같은 "h1-4"에서 출발하는 것은 기존 노트가 그 값으로 기록돼 있기 때문이다(분리 자체는 무손).
// 올릴 때 무슨 일이 일어나는지: NOTE_PROMPT_VERSION↑ → 노트 재생성(A+B 전부·비쌈) · SUGGEST_PROMPT_VERSION↑ → 분류 제안만 재실행.
export const NOTE_PROMPT_VERSION = "h1-4";
// h1-5 (2026-08-11): 프롬프트 변경 없음 — 링크 quotes 복구 캠페인. 자동 적용 upsert가 coalesce로
// 빈 링크만 채우므로(ingest-note.ts), 재실행 103편이 note_auto 334링크의 버려졌던 근거 인용을
// 되살린다. ⚠ ENRICH_PROMPT_VERSION은 이 큐가 소진된 **뒤에** 올린다 — 먼저 올리면 D가 낡은 발췌로
// 도장을 받아 개선이 페이지에 영영 안 닿는다(플랜 2026-08-08 Task 4·5의 순서 가드).
// h1-6 (2026-08-13): 벤치마크 채널(벤치마크 엔티티 Task 4) — SystemPackage의 벤치마크 어휘 주입 +
// 출력에 benchmarkLinks(개념 채널과 완전 동형: 기존 어휘는 자동 링크, 발명은 note_benchmark_link 카드).
// 상향으로 103편이 재큐잉되는 것은 의도다 — 재실행이 과거 노트의 벤치마크 언급(실측 62편)을 자동
// 링크·카드로 회수하는 경로를 겸한다(자동 적용이 coalesce upsert라 기존 개념·태스크 링크는 안 덮는다).
// h1-7 (2026-09-19, 인박스 여정 §5): (1) 새 개념·새 벤치마크(isNew) 논문당 상한 SUGGEST_NEW_CAP —
// 프롬프트가 요청하고 파서(parseSuggestOutput)가 실제로 자른다(두 층 다 상수에서 숫자를 읽는다).
// (2) "논문·모델·시스템의 고유 이름은 개념이 아니다" — Titans·DeepSeek-V3류가 개념 목록을 1편짜리
// 고유명사로 채우던 것을 끊는다. (3) 구 area 제안 출력·내 Area 목록 주입 제거(내 Area 층 동결 —
// 생산·주입만 끊고 표·표시는 무접촉). 상향으로 노트 있는 전편이 B 재실행 큐에 선다 — 그것이 목적이다
// (구 프롬프트가 낸 과잉·논문명 개념을 새 규칙으로 다시 뽑는다). **ENRICH_PROMPT_VERSION은 동반 상향하지
// 않는다**: 노트 본문은 안 바뀌고(A 미상향), D 상향은 개념·분야 전량 재큐잉이라 이득을 넘는다.
export const SUGGEST_PROMPT_VERSION = "h1-7";

// Pass D(개념·분야 절 보강)는 논문이 아니라 **개념·분야**가 단위라 A/B와 값 계열을 공유하지 않는다 —
// 그래서 "h1-4"가 아니라 자기 계열("d1-0")에서 출발한다. A/B가 논문 노트를 다시 만드는 것과 달리
// D를 올리면 재검토되는 것은 절이고, 두 축은 서로를 무효화하지 않는다.
//
// ⚠ **그 분리의 대가 — 노트가 바뀌어도 D는 모른다.** D 게이트의 기준선은 "논문 집합 + 자기 버전"이라
//   (enrich-targets.ts) 노트 **내용**의 변화에는 눈이 없다. NOTE_PROMPT_VERSION이나 SUGGEST_PROMPT_VERSION을 올려
//   노트를 통째로 다시 만들어도 **링크 집합이 그대로면 그 개념은 D의 후보가 되지 않고**, 그 페이지의
//   절은 이미 존재하지 않는 노트에서 뽑은 문장을 계속 보여준다(실측: 노트 본문 전면 교체 → A 큐 1편·
//   D 큐 0종·절 텍스트 그대로). 로그·카운터에도 신호가 없다 — 게이트는 침묵한다.
//   대처는 하나뿐이다: **A·B를 올려 노트를 다시 만들었고 그 결과가 개념·분야 페이지에 닿아야 한다면
//   ENRICH_PROMPT_VERSION도 함께 올린다.** (동반 상향의 비용은 아래 "올릴 때 무슨 일이" 문단 그대로다.)
//   트립와이어(S-Task A2①): tests/notes/prompts.test.ts의 버전 핀 테스트가 세 상수를 **한 테스트**에서
//   잠근다 — 어느 하나를 올려도 빨개져, 거기 적힌 동반 상향 체크리스트를 읽지 않고는 못 지나간다.
//
// 올릴 때 무슨 일이 일어나는지: ENRICH_PROMPT_VERSION↑ → **새 논문이 한 편도 안 붙었어도** 개념·분야 전량이
//   보강 후보로 돌아온다(selectEnrichTargets의 게이트 둘째 항 — schema.ts entityRevisions 헤더의 계약).
//   즉 이 값을 올리는 것은 그 회차부터 255+86개가 큐에 서는 일이니, 프롬프트를 실제로 고쳤을 때만 올린다.
// d1-1 (2026-08-11): 프롬프트 변경 없음 — 발췌 품질 캠페인의 2단. 링크 quotes(백필 283 + B 재실행
// 신규 205)를 수집기가 좌표로 쓰게 된 뒤의 전량 재검토다(매칭률 50.7%→58.2% 상태에서 페이지에 반영).
// B 큐 소진(0) 확인 후 올렸다 — 순서 가드(위 SUGGEST_PROMPT_VERSION 주석·플랜 2026-08-08 Task 5).
// 벤치마크 변형(2026-08-14, 벤치마크 엔티티 Task 5)은 **상향 없음** — 개념·분야 프롬프트는 바이트
// 불변이고(변형은 전부 kind==='benchmark' 분기 뒤에 있다), benchmark는 신설 kind라 이력이 0 =
// 전량이 이미 "첫 보강" 후보다(버전을 올려 재큐잉시킬 과거 검토 자체가 없다).
// d2-0 (2026-09-20, 개념 층 사이클 T8 · 스펙 §4): 절 2개 → 4개(definition·history·usage·related).
// 벤치마크 변형과 달리 **개념·분야 프롬프트가 실제로 바뀌므로**(절 질문 두 개 추가·출력 스키마 확대·
// 뒤따르는 커밋의 history 예외 규칙·관련 개념 후보 블록) 동반 상향이 아니라 이 변경 자체가 상향의
// 근거다. 상향하지 않으면 링크가 늘지 않는 개념은 게이트의 어느 조건에도 안 걸려 영영 2절로 남는다.
// 계열을 d1→d2로 올린 것은 절 어휘가 바뀐 비호환 변경이라는 표시다(d1이 쓴 절 본문은 그대로 살아
// 있고, 새 두 절만 빈 채로 이번 회차의 대상이 된다).
// ⚠ 절 확장의 실체는 이 파일이 아니라 classify/entity-kind-tables.ts의 ENRICH_SECTION_KEYS다 —
//   그 한 줄과 이 상수는 **한 커밋으로 움직여야 한다**(사이에 낀 회차가 4절 산출을 d1-1로 기록하면
//   그 개념은 게이트의 버전 조건에 안 걸려 두 절이 영영 빈다).
export const ENRICH_PROMPT_VERSION = "d2-0";

// export인 이유(개념 층 T5): 큐레이터 프롬프트(src/curate/prompt.ts)가 **같은 문장**을 써야 한다 —
// 용어 규칙을 복제하면 개념 페이지·논문 노트와 큐레이터의 어투가 조용히 갈린다(extractJson·
// AUTHOR_SECTION_LABEL의 export 이유와 같은 판단). 값은 한 바이트도 바뀌지 않는다.
export const TERM_RULE =
  "연구 용어(모델명·기법·지표 — 예: transformer, attention, ablation, BLEU)는 영어 원형을 보존하고 번역하지 마라. 설명 문장은 한국어로 쓴다.";
// 언어(2026-11-26): codex(gpt-6-astra) 노트 359편 중 69편에 일본어가 섞이고(제목·낱말 — "### 既存研究との比較") 2편은 통째로 중국어였다.
// TERM_RULE("설명 문장은 한국어")만으론 제목·표 머리가 새었다 — Pass A에만 더한다(TERM_RULE은 큐레이터·보강과 같은 문장이라 그대로).
// 버전(NOTE_PROMPT_VERSION)은 올리지 않는다 — 올리면 노트 전량이 다시 만들어진다. 저장 전 검사(notes/language.ts)가 새는 것을 막는다.
export const LANGUAGE_RULE =
  "제목·표 머리·목록을 포함한 모든 설명은 한국어로만 쓴다 — 일본어(히라가나·가타카나)나 중국어 문장·낱말을 쓰지 마라(연구 용어는 위 규칙대로 영어 원형).";
// h1-4 G(화자 구분): NO_FABRICATION 강화 — 저자 주장·수치는 반드시 앵커로 뒷받침, 정리자 해석은 명시 마커.
const NO_FABRICATION =
  "각 섹션의 anchors에는 본문에서 그대로 옮긴 원문 인용(영어)을 담아라. 본문에 없으면 만들지 말고 해당 섹션 status를 \"insufficient\" 또는 \"na\"로 표기하라 — 본문에 없으면 없다고 하는 것이 정답이다. " +
  "저자의 구체적 주장·수치는 반드시 원문 인용(anchors)으로 뒷받침하라. 원문에 없는 너의 해석·평가는 삼가되, 꼭 필요하면 그 문장을 '(정리자 해석)'으로 명시하라 — 저자의 말과 정리자의 해석을 뒤섞지 마라. 확실하지 않은 것을 단정하지 마라.";
// h1-4 A(리드 요약): 최상위 summary — "이게 무슨 논문인가"를 2~5줄, 핵심 기여 중심으로. 섹션보다 먼저 쓴다.
const SUMMARY_RULE =
  "가장 먼저 최상위 summary를 2~5줄로 써라: 이 논문이 무엇을 왜 어떻게 해결했는지 핵심 기여 중심으로 — 처음 읽는 사람이 한눈에 '무슨 논문인가'를 잡게. summary.anchors에는 그 요지를 뒷받침하는 원문 인용을 담아라(섹션 anchors와 같은 규칙).";
// h1-4 E(표→원문 Table 역점프): 실험/비교 표에 원본 표 번호를 명시하고, 그 표의 핵심 수치 원문 문장을 앵커로.
const TABLE_ANCHOR_RULE =
  "실험/비교 표를 만들 때 표 바로 위나 캡션에 원본 표 번호를 명시하라(예: `**Table 5 (원문)**`). 그리고 그 표의 핵심 수치가 나온 원문 문장을 해당 섹션 anchors에 포함해, 독자가 앵커로 원문 표 근처로 되짚어갈 수 있게 하라.";
// h1-4 I(데이터셋·지표 정형화): 성능은 가능하면 markdown 표로 — 어떤 벤치마크의 어떤 metric인지 명시.
const DATASET_RULE =
  "experiments·comparison 섹션에서 성능은 가능하면 markdown 표로 정형화하라: `| 데이터셋 | 지표 | 값 | (기존 방법 대비) |` 형태로, 어떤 벤치마크(dataset)의 어떤 metric인지 명시한다.";
// md 구조화(h1-3) — 순수 markdown만. mermaid·다이어그램 코드 금지(붙여넣는 곳에서 렌더러가 없으면 코드로 보임).
// 흐름/아키텍처는 화살표 표기·번호 목록·표로 표현 → 앱과 Confluence 모두 네이티브 렌더.
const MD_STRUCTURE =
  "각 섹션의 md는 순수 markdown으로만 구조화하라(다이어그램 코드블록·mermaid 금지 — 붙여넣는 곳에서 코드로 노출된다): " +
  "프로세스·아키텍처 흐름은 화살표 표기(`입력 → 단계A → 단계B → 출력`)나 번호 목록으로, " +
  "구성요소·비교·수치·ablation은 markdown 표(| 열 | 열 |)로, 나열은 불릿 목록으로, 수식은 $...$/$$...$$, 코드/의사코드는 ```로 감싼다. " +
  "단 모든 것을 표·목록으로 만들지 말고 이해를 돕는 곳에만 쓰며 맥락은 산문으로 설명한다. framework·flow·components 섹션은 특히 화살표 흐름과 표가 유용하다.";

// ── Pass B 전용 규칙(h1-7 · 인박스 여정 §5) ──────────────────────────────────
// 상한 숫자를 상수에서 주입하는 이유는 ENRICH_EXCERPT_RULE이 EXCERPT_CHARS를 주입하는 이유와 같다
// (이 파일 :7 도크): 문자열에 3을 손으로 적으면 상수를 고치는 순간 프롬프트가 조용히 거짓말을 하고,
// LLM은 4개를 내고 파서는 3개를 자르는데 아무도 그 어긋남을 못 본다.
const SUGGEST_NEW_CAP_RULE =
  `새 개념(isNew:true)과 새 벤치마크(isNew:true)는 **각각 논문당 최대 ${SUGGEST_NEW_CAP}개**다 — ` +
  "그 이상 제안하면 뒤쪽이 버려진다. 가장 중요한 것부터 순서대로 써라. " +
  "기존 slug 재사용(isNew:false)에는 상한이 없다 — 이미 있는 어휘로 접을 수 있으면 그쪽이 언제나 낫다.";
// "개념이 아닌 것"을 예시로 못박는 문장. 실사고 계열: 한 논문이 자기 모델에 붙인 이름이 개념 엔티티가
// 되면 그 개념은 영원히 논문 1편짜리이고, 개념 페이지·그래프가 고유명사로 부푼다.
const CONCEPT_NOT_PROPER_NAME_RULE =
  "논문·모델·시스템의 고유 이름(예: Titans, DeepSeek-V3)은 개념이 아니다 — " +
  "개념은 여러 논문이 공유하는 방법·현상·관점이다. 이 논문이 자기 것에 붙인 이름은 conceptLinks로 제안하지 마라.";

export function buildNotePrompt(input: { title: string; context: string; fact: FactPackage }): string {
  const sectionList = NOTE_SECTIONS.map((s) => `- ${s.key}: ${s.label}`).join("\n");
  const neighbors =
    input.fact.neighbors.length > 0
      ? input.fact.neighbors.map((n) => `- [${n.relation}] ${n.title} (${n.year ?? "?"})`).join("\n")
      : "(없음)";
  return [
    `너는 AI 논문 정리 전문가다. 아래 논문을 깊게 읽고 구조화 정리 노트를 JSON으로만 출력하라(설명·서문 금지).`,
    TERM_RULE,
    LANGUAGE_RULE,
    SUMMARY_RULE,
    NO_FABRICATION,
    MD_STRUCTURE,
    TABLE_ANCHOR_RULE,
    DATASET_RULE,
    `서재 인용 이웃(사실 — "기존 접근법 한계"에서 해당되면 실명으로 언급 가능):\n${neighbors}`,
    `출력 형식(JSON): {"summary": {"md": string, "anchors": [{"quote": string}]}, "sections": {<key>: {"md": string, "anchors": [{"quote": string}], "status": "ok"|"insufficient"|"na"}}, "signals": {"concepts": string[], "methods": string[], "problems": string[]}}`,
    `sections의 key는 다음 11종만 사용:\n${sectionList}`,
    `signals는 Pass B(분류 제안)의 입력이다 — 이 논문의 핵심 개념·방법·문제를 영어 소문자 슬러그 스타일로.`,
    `# 논문: ${input.title}`,
    `# 본문:\n${input.context}`,
  ].join("\n\n");
}

/** 연결 제안에 넘길 노트 요약 — 섹션별 첫 200자를 `## 라벨` 헤더와 함께 NOTE_SECTIONS 순서로 잇는다.
 *  na 섹션은 뺀다("해당 없음"을 분류 근거로 주면 노이즈).
 *
 *  이 함수의 존재 이유는 **경로 이중화 방지**다. 러너는 두 곳에서 이 요약을 만든다 —
 *  (1) note 잡(노트 직후 같은 논문의 suggest를 이어 붙인다): 방금 파스한 정리 노트 출력에서, (2) suggest 잡: DB에 저장된 노트에서.
 *  규칙이 두 벌이면 suggest만 재실행할 때 note 때와 다른 입력이 들어가 제안이 미묘하게 달라진다. 그래서
 *  양쪽이 이 함수 하나를 호출한다(러너에 인라인돼 있던 로직을 그대로 들어낸 것 — 형식은 prompts.test.ts가 못박음).
 *
 *  섹션 키가 비어 있으면 건너뛴다: 정상 노트는 parseNoteOutput이 11키를 항상 채우므로 이 분기는
 *  타지 않지만, 손상된 jsonb 행 하나가 러너 전체를 죽이지 않게 하는 방어다(출력은 동일). */
export function buildSectionsDigest(sections: NoteSections): string {
  const bySection = sections as Partial<Record<string, NoteSection>>;
  return NOTE_SECTIONS.flatMap((s) => {
    const sec = bySection[s.key];
    return sec == null || sec.status === "na" ? [] : [`## ${s.label}\n${sec.md.slice(0, 200)}`];
  }).join("\n");
}

export function buildSuggestPrompt(input: {
  title: string;
  signals: NoteSignals;
  sectionsDigest: string;
  system: SystemPackage;
}): string {
  const rejected =
    input.system.rejectedRecent.length > 0
      ? input.system.rejectedRecent.map((r) => `- ${r.kind}: ${r.slug}`).join("\n")
      : "(없음)";
  // A-2(§1) 2차 방어(LLM 안내 — 1차는 ingestSuggestions의 결정론 드롭): 이 논문에 이미 붙은
  // task/concept/benchmark는 재제안하지 말라고 명시. 전부 없으면 줄 자체를 생략(빈 목록 노이즈 방지).
  const linked = [...input.system.linkedTaskSlugs, ...input.system.linkedConceptSlugs, ...input.system.linkedBenchmarkSlugs];
  const linkedLine =
    linked.length > 0 ? `이미 연결됨(재제안 금지): ${linked.join(", ")}` : null;
  // 벤치마크 어휘(h1-6): slug만이 아니라 원 표기 name도 병기 — 노트가 "AIME 2024"로 언급한 것을
  // aime-2024로 접는 재료다(어휘 재사용이 1차 방어, dedup 강등은 2차).
  const benchmarkVocab = input.system.benchmarks.map((b) => `${b.slug}(${b.name})`).join(", ") || "(없음)";
  return [
    `너는 논문 분류 보조자다. 아래 노트 요약을 근거로 분류·연결을 제안하라. JSON으로만 출력(설명 금지).`,
    `규칙: 확신 없으면 제안하지 마라(빈 값 허용). 모든 제안에 reason(한국어 한 줄)과 quotes(노트 anchors에서 재인용)를 달아라.`,
    SUGGEST_NEW_CAP_RULE,
    CONCEPT_NOT_PROPER_NAME_RULE,
    `기존에 거절된 제안(아래 목록)은 근거가 새로 생기지 않았다면 재상정하지 마라:\n${rejected}`,
    ...(linkedLine ? [linkedLine] : []),
    `Task slug 목록(이 중에서만 taskLinks 선택): ${input.system.taskSlugs.join(", ") || "(없음)"}`,
    `기존 개념 slug 목록(같은 개념이면 기존 slug 재사용, 정말 새로우면 isNew:true): ${input.system.conceptSlugs.join(", ") || "(없음)"}`,
    `기존 벤치마크 slug 목록(이 논문이 평가·실험에 실제로 쓴 벤치마크·데이터셋만 benchmarkLinks로 — 같은 벤치마크면 기존 slug 재사용, 정말 새로우면 isNew:true): ${benchmarkVocab}`,
    `출력 형식: {"taskLinks": [{"slug","reason","quotes"}], "conceptLinks": [{"slug","reason","quotes","isNew"}], "benchmarkLinks": [{"slug","reason","quotes","isNew"}]}`,
    `# 논문: ${input.title}`,
    `# 노트 신호: ${JSON.stringify(input.signals)}`,
    `# 노트 요약:\n${input.sectionsDigest}`,
  ].join("\n\n");
}

// ── Pass D(개념·분야 절 보강) ──────────────────────────────────────────────
//
// A/B와 다른 점 하나가 이 아래 전부를 지배한다: **아무것도 안 하는 것이 정답인 경우가 많다.**
// Pass A는 노트가 없어서 부르고 Pass B는 분류가 없어서 부르지만, D는 이미 쓸 만한 절이 있는 개념에도
// 새 논문이 붙을 때마다 다시 묻는다. 그래서 프롬프트가 은연중에 "뭐라도 써라"로 읽히면 절이 회차마다
// 흔들리고(설계 §9 지표: `no_change` 비율이 0%에 가까우면 매번 뭐라도 쓰는 것), 사용자는 자기가 읽던
// 문장이 이유 없이 바뀌는 페이지를 갖게 된다. 아래 규칙들은 그 압력을 빼는 데 대부분을 쓴다.
//
// 규칙 재사용: `TERM_RULE`은 **그대로** 쓴다(개념 페이지와 논문 노트의 어투·용어가 갈리면 안 된다).
// `NO_FABRICATION`은 못 쓴다 — 그 문장은 `anchors`에 원문 인용을 담고 근거가 없으면 섹션 `status`를
// `insufficient`/`na`로 표기하라고 지시하는데, Pass D 출력에는 그 두 필드가 아예 없다. 없는 필드를
// 요구하는 지시를 섞으면 LLM이 출력 형식을 창작한다. 그래서 **취지만** `ENRICH_GROUNDING_RULE`로 옮겼다.
// 나머지(`SUMMARY_RULE`·`MD_STRUCTURE`·`TABLE_ANCHOR_RULE`·`DATASET_RULE`)는 전부 "논문 본문을 읽고
// 11섹션 노트를 쓴다"는 Pass A의 과업에 묶인 문장이라 여기 올 자리가 없다.
//
// 아래 규칙 문장이 개념("이 개념")·분야("이 분야")를 가리지 않고 **"이 항목"**으로 말하는 이유는
// 한국어 조사 때문이다: `개념`은 받침이 있고 `분야`는 없어 "이 개념이/이 분야가"처럼 조사가 갈린다.
// 규칙을 kind별 함수로 만들면 문구가 두 벌이 되고 한쪽만 고쳐지는 드리프트가 생긴다 — 받침이 고정된
// 낱말 하나를 쓰면 상수 한 벌로 끝난다. 어느 항목인지는 바로 아래 `# 개념:`/`# 분야:` 헤더가 밝힌다.

// 빈 절의 예외(2026-12-02 — EMPTY_SECTION_NOTE 도크): "바꿀 것 없음"은 글이 있는 절의 답이다. 아직 비어 있는 절에는 바꿀 글이 없으니
// 본문이나 not_found(무엇을 찾아봤는지)로 답한다 — 아래 규칙 문장들의 "쓸 것이 없으면"은 이 한 구(NOTHING_TO_WRITE)로 말한다.
const NOTHING_TO_WRITE = 'no_change(빈 절이면 not_found)';
const ENRICH_NO_CHANGE_RULE =
  "절마다 **먼저 판단하라 — 바꿀 것이 있는가.** 없으면 그 절의 답을 \"no_change\"로 하라. 이것은 정상적이고 흔한 답이다. " +
  "발췌가 현재 본문에 이미 담긴 내용만 되풀이하거나 이 항목에 대해 새로 알려 주는 것이 없으면 no_change다. " +
  "표현을 다듬거나 문장을 매끄럽게 하려고 고쳐 쓰지 마라 — 내용이 실제로 늘거나 틀린 것이 바로잡힐 때만 새 본문을 써라. " +
  "글이 있는 절은 전부 no_change여도 된다. 나는 절이 흔들리지 않는 쪽을 더 원한다. " +
  '단 아직 비어 있는 절은 바꿀 글이 없으니 no_change가 아니다 — 본문을 쓰거나, 쓸 근거가 정말 없으면 {"not_found": "무엇을 찾아봤는지"}로 답하라.';

// NO_FABRICATION의 취지(발췌에 없는 것을 지어내지 마라)를 Pass D의 재료 구성에 맞춰 옮긴 것.
// "근거는 셋뿐"이라고 못박는 이유: 개념 이름만 보면 LLM은 일반 지식으로 그럴듯한 정의를 얼마든지
// 쓸 수 있고, 그러면 이 페이지는 내 서재를 안 읽어도 나오는 백과사전 문장으로 채워진다.
const ENRICH_GROUNDING_RULE =
  "근거는 셋뿐이다 — 아래 CWC 원문 · 발췌 · 현재 절 본문. 이 셋에 없는 사실을 지어내지 마라. " +
  "네가 이 항목에 대해 따로 아는 지식을 끌어와 채우지 마라: 이 페이지는 일반 백과사전이 아니라 **내 서재가 실제로 담고 있는 것**을 적는 자리다. " +
  `재료가 얇으면 얇은 대로 짧게 쓰고, 쓸 것이 없으면 ${NOTHING_TO_WRITE}다. 확실하지 않은 것을 단정하지 마라.`;

// 발췌 두 층의 무게 차이(설계 §5 "결과의 성격을 정직하게 적어둔다"). 이 문단이 없으면 LLM은 `요약`
// 발췌를 `언급` 발췌처럼 읽어 "이 개념은 …이다"를 논문 요약에서 길어 온다 — 매칭률이 20~40%라
// 그 오독이 다수 경로가 된다(enrich-excerpts.ts 헤더의 실측).
//
// 마지막 문장("전혀 다루지 않는 요약도 있다")은 조립된 프롬프트를 실 DB로 눈으로 보고 넣었다.
// `agent-skills`에 딸려 온 요약 발췌 3건이 DPO·Gemini 2.5·TÜLU 3였는데 **셋 다 agent skills를 한
// 글자도 다루지 않는다.** 링크가 Pass B의 signals로 붙지 본문 언급으로 붙지 않으니 결함이 아니라
// 정상 경로다 — 그런데 그 사실을 말해 주지 않으면 LLM은 건네받은 발췌를 전부 관련 있는 것으로 읽고,
// usage 절이 "이 개념에 이런 논문들이 걸려 있다"는 논문 나열이 된다(설계 §9가 예고한 위험 그대로).
// 발췌를 **뺄 수 있다**고 알려 주는 것이 그 자리에서 no_change로 가는 유일한 길이다.
const ENRICH_EXCERPT_RULE =
  "발췌는 두 층이고 무게가 다르다. `언급` 발췌는 그 논문 노트가 이 항목을 실제로 다룬 대목이라, 이 항목이 무엇인지에 대한 근거로 쓸 수 있다. " +
  "`요약` 발췌는 그 논문이 무엇인지에 대한 요약일 뿐 이 항목을 설명한 것이 아니다 — 요약 발췌만 보고 \"이 항목은 …이다\"를 쓰지 마라. " +
  "요약 발췌가 뒷받침하는 것은 \"이 항목이 어떤 논문들에서 쓰이는가\"까지다. " +
  `요약 발췌가 이 항목을 전혀 다루지 않는 경우도 흔하다(링크는 노트 본문의 언급이 아니라 다른 신호로 붙는다) — 그런 발췌는 근거로 쓰지 말고 빼라. 남는 재료가 없으면 ${NOTHING_TO_WRITE}다. ` +
  `발췌는 ${EXCERPT_CHARS}자에서 잘리고 잘린 자리에 …가 붙어 있다 — 잘린 문장 너머를 추측하지 마라.`;

// history 절은 이 프롬프트에서 **유일하게** "근거는 셋뿐"을 깨는 자리다(스펙 §4 ②). 깨야 하는 이유:
// 한 항목의 역사는 정의상 내 서재 밖에서 시작하고(처음 제안한 논문이 서재에 없는 것이 보통이다),
// 서재 안 재료만으로 쓰면 "이 개념은 2024년에 이 논문에서 처음 봤다"는 서재 편향이 사실로 굳는다.
// 대신 값을 치르게 한다 — **출처를 문장에 적지 못하면 쓰지 말 것**. 그 한 줄이 이 절과 백과사전
// 날조를 가르는 유일한 장치다(벤치마크 links의 "확인한 URL만" 규율과 같은 형태).
const ENRICH_HISTORY_RULE =
  "history 절만은 위 \"근거는 셋뿐\" 규칙의 **예외**다 — 이 항목이 처음 나온 때부터 최근 변형까지의 흐름은 서재 밖 지식으로 써도 된다. " +
  "대신 그 문장에는 어디서 온 말인지를(논문 제목·연도·만든 곳) 본문에 함께 적어라 — 출처를 못 적겠으면 그 문장은 쓰지 마라. " +
  `확실하지 않은 연도·순서를 단정하지 말고, 쓸 것이 없으면 ${NOTHING_TO_WRITE}다. 나머지 절은 예외 없이 셋뿐이다.`;

// related 절의 위험은 history와 정반대다 — 여기서 LLM이 지어내는 것은 사실이 아니라 **slug**다.
// 그럴듯한 slug(`rotary-embedding`)는 화면에서 눌리는 순간까지 아무도 검증하지 않고, 누르면 없는
// 페이지로 간다. 그래서 어휘를 프롬프트가 닫아 준다(아래 "관련 개념 후보" 블록이 그 목록이다).
const ENRICH_RELATED_RULE =
  "related 절에서 다른 개념을 가리킬 때는 아래 \"관련 개념 후보\" 목록에 있는 slug만 쓴다 — 목록에 없는 개념을 새로 만들어 붙이지 마라(내 서재에 없는 곳을 가리키는 링크가 된다). " +
  "각 항목은 무엇이 비슷하고 무엇이 다른지를 한 줄로 밝혀라 — 이름만 늘어놓은 절은 쓸모가 없다. " +
  `후보가 없거나 차이를 말할 근거가 없으면 ${NOTHING_TO_WRITE}다.`;

/** kind → 프롬프트 명사(화면 라벨이 아니라 **프롬프트용 문구** — ENRICH_SECTION_LABEL과 같은 층
 *  구분. 화면의 kind 명명은 terms.ts가 G-3 사용자 확정 단일 원천으로 소유한다 — 거기와 값이 같아
 *  보여도 공유하지 않는다). E-Task 1에서 삼항을 Record로 — kind가 늘면 여기가 tsc에서 빨개진다
 *  (문자열 바이트는 삼항 시절 그대로). */
export const ENRICH_NOUN: Record<EntityKind, string> = {
  method: "개념", task: "분야", benchmark: "벤치마크",
  author: "저자", // 저자 사이클 §6 — Pass D는 author에 도달하지 않지만(ENRICH_SCHEDULE) Record 전수성이 답을 요구한다
  institution: "기관", // 기관 사이클 §9 — author와 같은 사정(Pass D 미도달·Record 전수성)
};

/** 절이 답해야 하는 질문. 화면 라벨이 아니라 **프롬프트용 문구**라 여기 산다(설계 §4 층 우선순위). */
const ENRICH_SECTION_LABEL: Record<SectionKey, string> = {
  definition: "무엇인가(화면에서 CWC 원문을 대체하는 자리)",
  // history·related는 T8부터 프롬프트에 **실제로 실린다**(ENRICH_SECTION_KEYS = SECTION_KEYS). 두 절의
  // 문구가 각각 규칙 문장과 짝이다 — history의 "출처를 문장에 표기한다"는 ENRICH_HISTORY_RULE,
  // related의 "서재에 있는 개념의 slug만"은 ENRICH_RELATED_RULE + 관련 개념 후보 블록.
  history: "처음 논문에서 최근까지 어떻게 바뀌어 왔는가(서재 밖 맥락을 써도 되지만 출처를 문장에 표기한다)",
  usage: "내 서재에서 어떻게 쓰이는가(CWC에 대응 원천이 없는 자리)",
  related: "가까운 개념과 무엇이 다른가(서재에 있는 개념의 slug만 링크한다)",
};

/** 벤치마크 변형(Task 5)의 절 질문. 개념·분야의 "무엇인가/어떻게 쓰이는가"를 그대로 쓰면 definition이
 *  백과사전식 소개가 되고 usage가 논문 나열이 된다 — 벤치마크 페이지에서 실제로 궁금한 것은 "무엇을
 *  재는가"와 "누가 어떤 성적을 냈는가"다. Record<SectionKey, ...>라 절이 늘면 여기도 tsc가 빨개진다. */
const ENRICH_BENCHMARK_SECTION_LABEL: Record<SectionKey, string> = {
  definition: "무엇을 어떻게 측정하는가(대상 과업·지표·구성 — 화면의 설명 자리)",
  history: "언제 어떻게 만들어졌고 어떤 판본·변형이 있는가(서재 밖 맥락을 써도 되지만 출처를 문장에 표기한다)",
  usage: "내 서재에서 어느 논문이 어떤 용도·성적으로 썼는가(CWC에 대응 원천이 없는 자리)",
  // 절 4개(개념 층 T8 · 수정 라운드 1 M1): related의 어휘는 kind와 무관하게 **개념**이다 —
  // 프롬프트가 싣는 후보 목록(collectRelatedConcepts)이 methods만 모으므로, 라벨이 "가까운 벤치마크"를
  // 물으면 프롬프트가 자기 재료와 모순된다(LLM은 목록에 없는 벤치마크 slug를 지어낼 수밖에 없다).
  // 스펙 §4의 related 계약("관련 개념과 차이 · 서재 개념 slug만")을 라벨이 그대로 말하게 좁혔다.
  related: "가까운 개념과 무엇이 다른가(서재 개념 slug만 — 후보 목록 밖은 쓰지 않는다)",
};

/** 저자 변형(저자 사이클 §6)의 절 질문 — V 저자 검증기 프롬프트(verify/author/prompt.ts)가 쓴다. Pass D는
 *  author에 도달하지 않는다(ENRICH_SCHEDULE on_demand). export인 이유: 절 질문 표의 단일 원천은
 *  ENRICH_SECTION_LABELS이고, 저자 프롬프트가 같은 표를 참조해야 두 벌이 되지 않는다. definition의 범위
 *  문구(공개 학술 프로필·사생활 배제)가 PII 게이트(parse)의 프롬프트 쪽 반쪽이다. */
export const AUTHOR_SECTION_LABEL: Record<SectionKey, string> = {
  definition: "누구인가(소속·직위·연구 분야·경력 — 공개 학술 프로필 범위, 사생활 배제)",
  // 저자 프롬프트는 이 두 키를 **묻지 않는다**(PROMPT_SECTION_KEYS.author = 2절). Record 전수성이
  // 요구하는 답이라 범위 문구(공개 학술 프로필)만 같은 규율로 적어 둔다.
  history: "연구 이력이 어떻게 바뀌어 왔는가(소속·주제의 이동 — 공개 학술 프로필 범위)",
  // 2026-11-27: 옛 "내 서재에서의 궤적(어느 논문에 어떤 위치로, 시기·주제 흐름)"은 논문을 해마다 늘어놓게 했다 — 이 글은 이제 페이지 머리 끝 칸에 그대로
  // 선다(기관 스펙 §17.9). 규율은 아래 LIBRARY_PROSE_RULE_LINES 한 자리.
  usage: "내 서재에서 — 서재 논문으로 본 이 사람의 연구 줄기와 대표 논문, 그 안에서 맡은 자리",
  related: "가까운 연구자·그룹(공개 학술 프로필 범위)",
};

/** 기관 변형(기관 사이클 §5.3·§9)의 절 질문 — V 기관 검증기 프로필 프롬프트(verify/institution/prompt.ts — T4)가 쓴다.
 *  export인 이유는 AUTHOR_SECTION_LABEL과 같다(단일 원천 ENRICH_SECTION_LABELS를 검증기 프롬프트가 참조). definition의
 *  범위 문구("공개 정보 범위")가 승격·프로필 프롬프트의 규칙 반쪽이다. 화면 라벨은 entity-labels.ts SECTION_LABEL_BY_KIND
 *  .institution("어떤 곳인가"/"서재에서의 궤적")이 **별개 객체로** 따로 든다 — 프롬프트 문구와 화면 라벨은 층이 다르다
 *  (저자 AUTHOR_SECTION_LABEL 관례 — 이 파일 :235 도크 "화면 라벨이 아니라 프롬프트용 문구". 기관 사이클 결정 D15). */
export const INSTITUTION_SECTION_LABEL: Record<SectionKey, string> = {
  definition: "어떤 곳인가(설립·상위 조직·연구 분야·대표 그룹 — 공개 정보 범위)",
  // 저자와 같은 사정 — 기관 프롬프트도 이 두 키를 묻지 않는다(PROMPT_SECTION_KEYS.institution = 2절).
  history: "언제 세워졌고 조직·연구 방향이 어떻게 바뀌었는가(공개 정보 범위)",
  // 2026-11-27: 옛 "내 서재에서의 궤적(어느 논문을 언제, 어느 영역으로)"은 해마다 편수·영역 분류명을 늘어놓게 했다(실측 기관 글 92편 중 88편에 내부 말).
  usage: "내 서재에서 — 서재 논문으로 본 이 기관의 연구 줄기와 대표 논문·사람",
  related: "가까운 기관·상위 조직과의 관계(공개 정보 범위)",
};

/**
 * 내 서재에서(usage) 글의 규율 한 자리(2026-11-27 — 저자·기관 페이지 머리 끝 칸에 그대로 선다 · 기관 스펙 §17.9). 저자·기관 검증기의 프로필 프롬프트와
 * 짧은 회차(library) 프롬프트 넷이 같은 줄을 싣는다. 실측(2026-11-27): 기관 글 92편 중 88편에 내부 말(유입 71 · 유출 73 · 잔여 64 · 로컬 53 …)·
 * 보통 650자(상위 10% 1,605자) · 머리와 범위가 다른 수(Harvard 글 "논문 6편" ↔ 머리 "서재 논문 8편" — 머리는 산하를 합친다). 저자 글은 "로컬" 55편 · "궤적" 53편.
 * 화면에 쓰지 않는 말은 §17.1 용어집이 걷은 말과 프롬프트 재료 표의 머리 이름이다(모델이 머리 이름을 글에 옮겼다).
 */
export const LIBRARY_PROSE_AVOID_WORDS = ["로컬", "궤적", "유입", "유출", "잔여", "영역 분류", "첫 쪽", "바이라인", "결정론"] as const;
/** "내 서재에서" 글의 길이 상한(자 — JS 문자열 길이, 한글 한 자 = 1). 규율 줄과 규율 판정(libraryProseProblems)이 같은 수를 쓴다. */
export const LIBRARY_PROSE_MAX_CHARS = 500;
export const LIBRARY_PROSE_RULE_LINES: readonly string[] = [
  `- usage(내 서재에서)는 페이지 머리에 그대로 서는 읽는 글이다 — 3~5문장, ${LIBRARY_PROSE_MAX_CHARS}자 안쪽으로 써라.`,
  // 서재 재료만(2026-11-27): 저자 첫 프로필 회차엔 이 줄이 없어 437편 중 18편이 홈페이지·S2·소속 페이지를 함께 달았다(기관은 92편 전부 서재 논문만).
  "- usage는 아래 서재 재료만을 근거로 쓴다 — 출처 괄호는 (서재 논문)뿐이다. 홈페이지·소속 페이지·S2의 사실(소속·직위·경력)은 소개(definition)의 몫이다.",
  "- 편수·사람 수·해마다 몇 편 같은 수와, 논문을 해마다 늘어놓는 목록은 쓰지 마라(페이지의 막대·목록·표가 보인다). 연구 줄기와 대표 논문 몇 편, 그 안에서 맡은 자리를 말하라.",
  `- 다음 말은 화면에 쓰지 않는다: ${LIBRARY_PROSE_AVOID_WORDS.join(" · ")} — 아래 재료 표의 머리 이름을 글에 옮기지 마라.`,
];

/**
 * 지금 글이 글 규율을 어기는 곳(2026-12-02 — 사용자 "1번 다시 쓰는 건 진행하면 되는데"): 결정론으로 잴 수 있는 둘 — 길이 상한 · 화면에 쓰지 않는 말.
 * 저자·기관 검증기의 다시 쓰기 선별(규율이 생기기 전 프롬프트 버전으로 쓴 글 중 여기 걸리는 것 — select.ts)과 짧은 회차 프롬프트(어긴 곳을 적어
 * 준다)가 이 판정 하나를 읽는다. 빈 배열이면 지킨 글. 실측(2026-12-02): 규율 전 글 중 저자 81 · 기관 58편이 걸렸고, 새 논문이 붙지 않아 남아 있었다.
 */
export function libraryProseProblems(text: string): string[] {
  const problems: string[] = [];
  const n = text.trim().length;
  if (n > LIBRARY_PROSE_MAX_CHARS) problems.push(`${n.toLocaleString("en-US")}자 — ${LIBRARY_PROSE_MAX_CHARS}자를 넘는다`);
  const words = LIBRARY_PROSE_AVOID_WORDS.filter((w) => text.includes(w));
  if (words.length > 0) problems.push(`화면에 쓰지 않는 말 — ${words.join(" · ")}`);
  return problems;
}

/** 짧은 회차(내 서재에서만)가 이번에 다시 쓰는 까닭 — 프롬프트 첫 줄 꼬리. 새 논문 · 규율을 어긴 글(둘 다일 수 있다). */
export function libraryRoundWhy(freshCount: number, problems: readonly string[], who: "저자" | "기관"): string {
  return [
    ...(freshCount > 0 ? [`마지막 검토 뒤 서재에 이 ${who}의 논문이 더 들어왔다`] : []),
    ...(problems.length > 0 ? ["지금 글이 글 규율을 어긴다"] : []),
  ].join(" · ");
}

/** 짧은 회차의 no_change 규칙 줄 — 규율을 어긴 글이면 어긴 곳을 적고 no_change를 받지 않는다(파서도 같은 조건으로 빈손 — 팩토리 ctx.mustRewrite). */
export function libraryRoundNoChangeLine(problems: readonly string[]): string {
  return problems.length > 0
    ? `- 지금 글은 글 규율을 어긴다: ${problems.join(" · ")} — 이번에는 "no_change"를 받지 않는다. 규율대로 새로 써라.`
    : '- 지금 글이 새 논문까지 맞게 말하고 위 규율도 지키면 "no_change"다 — 규율을 어긴 글(수·해마다 목록·화면에 쓰지 않는 말)은 새로 써라.';
}

/** 짧은 회차의 출력 꼴 — 규율을 어긴 글이면 본문만. */
export function libraryRoundSchema(problems: readonly string[]): string {
  return `출력 형식(JSON): {"sections": {"usage": {"text": string, "reason": string}${problems.length > 0 ? "" : ' | "no_change"'}}}`;
}

/**
 * 빈 칸 안내 한 벌 — 저자·기관 프로필 회차와 개념·분야·벤치마크 절 보강(buildEnrichPrompt)이 같이 쓴다.
 * 처음 쓰는 칸에 "바꿀 것 없음(no_change)"은 말이 안 된다 — 본문을 쓰거나, 쓸 자료를 정말 찾지 못했으면 {"not_found": "무엇을 찾아봤는지"}로
 * 답한다(이력에 not_found로 남는다 · 빈 칸을 비워 둔 답은 못 읽은 답 — section-write.ts leavesEmptySectionUnanswered).
 * - 2026-12-02 프로필(사용자 "바꿀 것 없음이야 찾을 수 없음이야. 처음 쓰는 건데 바꿀 것 없음이 이상한데?"): 옛 안내 "재료가 없으면 만들지 않아도
 *   된다"가 2026-11-12~16 기관 첫 프로필 73곳 중 14곳에서 소개를 비운 채 검토 끝으로 남겼다(모두 gpt-6-astra · 호출 중앙 18초 · 확인된 링크 0).
 * - 2026-12-02 절 보강(사용자 "1, 2번 개선해주고"): 같은 안내가 검토한 1,793개 중 388개의 정의를 비운 채 남겼다(개념 222 · 분야 35 · 벤치마크 131 —
 *   모두 모델이 정의 칸에 직접 no_change · 파싱실패 0). 154개는 요약 발췌뿐이라 규칙상 쓸 근거가 없었고(그건 not_found가 정직한 답이다),
 *   234개는 그 개념을 다룬 노트 대목이 있었다(gpt-6-astra 20% · gpt-6.2-sol 5%가 비웠다).
 */
export const EMPTY_SECTION_NOTE =
  '(아직 없음 — 이번에 처음 쓰는 칸이다. 이 칸의 재료로 써라. 쓸 자료를 정말 찾지 못했으면 {"not_found": "무엇을 찾아봤는지"}로 답하라 — 빈 칸에 "no_change"는 받지 않는다.)';

/** 출력 꼴의 칸 하나 — 빈 칸은 본문 | not_found, 글이 있는 칸은 본문 | no_change(위 안내와 한 벌 · 프로필 회차와 절 보강이 같이 쓴다). */
export function sectionAnswerSchema(key: string, empty: boolean): string {
  return `"${key}": {"text": string, "reason": string} | ${empty ? '{"not_found": string}' : '"no_change"'}`;
}

/** 프로필 갱신 회차의 changes·절 규칙 한 줄(저자·기관 같은 글) — 빈 칸은 위 안내대로(no_change를 받지 않는다). */
export const PROFILE_REFRESH_CHANGES_LINE =
  '- changes에는 마지막 갱신 이후 달라진 사실을 한국어 한 줄씩 담아라(없으면 빈 배열). 절은 바꿀 것이 있는 절만 새 본문을 쓰고 나머지는 "no_change"다 — 비어 있는 칸은 빼고(본문 또는 not_found).';

/** kind → 절 질문 표(E-Task 1 — isBenchmark 이분 선택을 Record로). method·task가 **같은 표를 공유**
 *  하는 것이 kind별 차이의 정직한 표면화다: 절 질문 문구는 "이 항목"으로 조사 중립이라(위 문단 도크)
 *  두 kind가 실제로 한 벌을 쓴다 — 여기서 갈리는 것은 벤치마크뿐이고, 새 kind는 어느 표를 쓸지(또는
 *  새 표를 만들지) 이 자리에서 반드시 답하게 된다. */
export const ENRICH_SECTION_LABELS: Record<EntityKind, Record<SectionKey, string>> = {
  method: ENRICH_SECTION_LABEL,
  task: ENRICH_SECTION_LABEL,
  benchmark: ENRICH_BENCHMARK_SECTION_LABEL,
  author: AUTHOR_SECTION_LABEL,
  institution: INSTITUTION_SECTION_LABEL,
};

/** 링크 kind → 프롬프트 라벨. Record라 SSOT(BENCHMARK_LINK_KINDS)에 kind가 늘면 tsc가 여기서 빨개져,
 *  아래 지시문의 kind 나열과 출력 스키마가 어휘 두 벌로 갈리는 일이 없다. */
const BENCHMARK_LINK_KIND_LABEL: Record<(typeof BENCHMARK_LINK_KINDS)[number], string> = {
  official: "공식 페이지", hf: "Hugging Face dataset", github: "GitHub 저장소", paper: "원 논문",
};

// links·hfId 수집 지시(benchmark 전용 — 개념·분야 프롬프트는 바이트 불변이어야 하므로 이 문단 전체가
// kind 분기 뒤에 있다). "추측 URL 금지"가 이 문단의 심장이다: LLM은 관례("github.com/<org>/<name>")로
// 그럴듯한 URL을 얼마든지 만들 수 있고, 그 URL은 화면에서 클릭되는 순간까지 아무도 검증하지 않는다.
// 못 찾으면 빈 배열이 정답이라고 명시하는 것은 no_change 허가와 같은 압력 빼기다. 마지막 문장은
// 웹 검색이 절 본문의 근거로 새는 것을 막는다 — ENRICH_GROUNDING_RULE("근거는 셋뿐")과의 정합.
const ENRICH_BENCHMARK_LINKS_RULE =
  "이 벤치마크의 원본 링크를 웹 검색(WebSearch)으로 **실제로 확인해** links에 담아라 — kind는 " +
  `${BENCHMARK_LINK_KINDS.map((k) => `${k}(${BENCHMARK_LINK_KIND_LABEL[k]})`).join("·")} 중에서만 쓴다. ` +
  "확인한 URL만 담고 기억·관례로 URL을 만들지 마라(추측 URL 금지). 못 찾은 kind는 빼라 — 하나도 못 찾으면 links는 빈 배열이다. " +
  "각 항목의 reason에는 그 URL이 이 벤치마크의 원본이라고 판단한 근거를 한국어 한 줄로 적어라 — reason 없는 항목은 버려진다. " +
  'Hugging Face dataset을 찾았으면 hfId에 그 dataset id(예: "openai/humaneval")를 적고, 못 찾았으면 null로 두라. ' +
  "웹 검색은 links·hfId 확인용이다 — 절 본문(text)의 근거는 여전히 위 셋뿐이다(웹에서 읽은 설명으로 절을 쓰지 마라).";

/** 노트 섹션 키 → 한국어 라벨. `언급` 발췌가 노트의 어느 대목에서 왔는지 밝히는 데만 쓴다. */
const NOTE_SECTION_LABEL = new Map<string, string>(NOTE_SECTIONS.map((s) => [s.key, s.label]));

/**
 * 제목이 없는 논문의 표기.
 *
 * `papers.title`이 nullable이라 발췌가 빈 제목을 들고 올 수 있다(enrich-excerpts.ts가 "Task 6이
 * 정하라"로 넘긴 자리). 셋 중에서 골랐다:
 *   ① 논문 id 노출 — 36자짜리 uuid가 항목마다 붙는데 LLM에게 아무 의미도 없다(제목 대신 쓸 수 없다).
 *   ② 그 발췌를 제외 — 본문은 멀쩡한데 제목이 없다는 이유로 근거를 버리는 것이고, 수집 비용도 이미 치렀다.
 *   ③ **이 표기로 세운다** ← 채택.
 * 근거는 발췌를 `[1]`·`[2]`로 **번호 매겨 내보낸다**는 점이다 — 항목을 서로 구분하는 일은 번호가
 * 이미 하고 있어서, 제목이 비어도 두 논문이 한 논문으로 뭉쳐 읽히지 않는다. 빈 자리를 그대로 두면
 * LLM이 그것을 서식 오류로 읽거나 앞 항목의 제목을 이어 붙일 수 있으니 없다는 사실만 명시한다.
 * 잃는 것은 그 한 편을 이름으로 지칭하는 능력뿐이고, 그건 ①·②로도 못 얻는다.
 */
const UNTITLED_PAPER = "(제목 없음)";

/**
 * Pass D 프롬프트. 게이트(`selectEnrichTargetsWithStats`)의 `EnrichTarget`과 발췌 수집(`collectEnrichExcerpts`)의
 * `Excerpt[]`를 **그대로** 받는다 — 러너가 중간 변환을 하지 않게 하는 것이 이 시그니처의 목적이다.
 * (`target`은 구조적 부분집합으로 받는다. 이 파일이 `enrich-targets`를 import하면 그쪽이 이미 여기서
 * `ENRICH_PROMPT_VERSION`을 가져가므로 import 순환이 된다 — 타입만 쓰더라도 방향을 만들지 않는 편이 낫다.)
 *
 * 잠긴 절은 **맥락으로는 주되 출력 형식에서 뺀다.** 아예 안 보여주면 LLM이 나머지 절을 쓸 때 이미
 * 잠긴 절이 말한 것을 모르고 중복해 쓴다(두 절이 같은 말을 하는 페이지가 된다). 반대로 출력에 넣게
 * 두면 인입이 버릴 값을 생성하느라 토큰을 쓰고, 무엇보다 "고쳐도 된다"는 신호를 준다.
 *
 * 전 절이 잠긴 엔티티는 게이트가 후보에서 제외하므로(enrich-targets.ts `allSectionsLocked`) 요청할
 * 절이 0개인 프롬프트는 정상 경로에서 나오지 않는다. 그래도 그 입력이 오면 출력 형식이 `{}`가 되고
 * 잠금 안내가 요청한 절 전량을 열거하므로, 결과는 "답할 것이 없다"로 정직하게 읽힌다.
 *
 * 벤치마크 변형(벤치마크 엔티티 Task 5): kind가 benchmark면 명사·절 질문이 바뀌고 links·hfId 수집
 * 지시(웹 검색 — 러너가 이 종에만 WebSearch를 허용한다, run-enrich.ts `enrichAllowedTools`)와 출력
 * 스키마가 붙는다. 갈래는 전부 `isBenchmark` 뒤에 있어 **개념·분야 프롬프트는 바이트 불변**이다 —
 * 그래서 이 변형은 ENRICH_PROMPT_VERSION 상향 없이 들어간다(상수 주석의 근거).
 * links·hfId 갈래는 **채울 것이 남은 벤치마크에만** 실린다(10-04 — `benchmarkLinkSearch`): 둘 다 찬 벤치마크는 그 문단·스키마·
 * 웹 검색 도구 없이 절만 묻는다. 이것도 버전 상향 없음 — 절 출력 형식은 그대로고, 빠지는 것은 인입이 어차피 버리던 칸뿐이다
 * (올리면 개념·분야·벤치마크 전량이 재보강 큐에 선다 — 상수 주석 "올릴 때 무슨 일이").
 *
 * 절 4개(개념 층 T8 · 스펙 §4): 묻는 절은 `PROMPT_SECTION_KEYS[kind]`가 정한다 — 절 보강 세 kind는
 * definition·history·usage·related 넷이고, history는 "근거는 셋뿐"의 **유일한 예외**(출처 표기 강제),
 * related는 후보 목록 밖 slug를 금지한다(목록은 호출자가 넘기는 `related` — classify/enrich-neighbors.ts).
 * 두 규칙과 후보 블록은 그 절을 **이번 회차에 실제로 묻는 경우에만** 실린다(`openKeys` 파생 — 묻지 않는
 * kind에서도, 사용자가 그 절을 잠근 회차에서도 빠진다) — 저자·기관 검증기는 이 함수를 쓰지 않지만,
 * 앞으로 2절만 묻는 주기 kind가 생겨도 규칙이 새지 않는다.
 */
export function buildEnrichPrompt(input: {
  target: {
    kind: EntityKind;
    name: string;
    slug: string;
    cwcDescription: string | null;
    aliases: string[];
    sections: EntitySectionEntry;
  };
  excerpts: readonly Excerpt[];
  /** related 절의 후보(classify/enrich-neighbors.ts). 기본값 []는 "후보를 못 모았다"가 아니라
   *  "이 호출자는 그 재료를 안 준다"이고, 프롬프트는 두 경우를 같게 말한다(없으면 no_change). */
  related?: readonly NeighborConcept[];
  /** 벤치마크 전용 — links·hfId 수집 지시(웹 검색)와 그 출력 스키마를 실을지. 기본 true(종전 그대로).
   *  호출자(run-enrich.ts benchmarkLinkSearchNeeded)가 **채울 것이 남은 벤치마크에만** true를 준다: 인입은 비어 있을 때만
   *  채우므로(ingest-enrich.ts) 둘 다 찬 벤치마크에게 검색을 시키면 결과가 버려진다. 개념·분야에서는 무시된다. */
  benchmarkLinkSearch?: boolean;
}): string {
  const { target, excerpts, related = [] } = input;
  const noun = ENRICH_NOUN[target.kind];
  const sectionLabel = ENRICH_SECTION_LABELS[target.kind];
  // 벤치마크 변형의 갈래는 셋 전부 이 불리언 뒤에 있다(links 지시·출력 스키마·CWC 문구 — 절 질문은
  // E-Task 1에서 위 kind 테이블로) — 개념·분야 프롬프트가 바이트 불변이어야 한다는 계약의 형태다
  // (테스트: "바이트 불변의 부정 단언"). 벤치마크 **전용 재료**의 유무라 kind 테이블로 펴지 않는다:
  // Record로 만들면 개념·분야 칸에 "없음"을 세워야 하는데, 이 갈래들의 계약은 kind별 값이 아니라
  // "benchmark 밖으로는 한 글자도 새지 않는다"이고 그 형태는 불리언 게이트가 정직하다.
  const isBenchmark = target.kind === "benchmark";
  // links·hfId 갈래(지시 문단 + 출력 스키마 두 칸)는 채울 것이 남은 벤치마크에만 — 둘이 함께 움직여야 한다(지시 없이 스키마만
  // 남으면 LLM이 기억으로 URL을 지어 채운다). 절 질문·명사·CWC 문구는 isBenchmark 그대로다.
  const wantsBenchmarkLinks = isBenchmark && (input.benchmarkLinkSearch ?? true);

  // 잠금 판정은 `lockedAt` 하나다(entity_sections 컬럼 주석 — `actor='user'`가 아니다). 절이 아예
  // 없으면 잠기지 않은 것이고, 빈 절도 쓸 자리다.
  // 묻는 절은 kind별이다(PROMPT_SECTION_KEYS — 절 어휘 전량인 SECTION_KEYS와 갈라진 이유는 그 표의 도크).
  const askKeys = PROMPT_SECTION_KEYS[target.kind];
  const openKeys = askKeys.filter((k) => target.sections[k]?.lockedAt == null);
  const lockedKeys = askKeys.filter((k) => target.sections[k]?.lockedAt != null);
  // 빈 열린 절 — 처음 쓰는 칸이라 no_change를 받지 않는다(2026-12-02 · section-write.ts emptyOpenSectionKeys — 러너가 같은 판정으로 답을 읽는다).
  const empty = new Set(emptyOpenSectionKeys(target.sections, askKeys));
  /** 그 절에 쓸 것이 없을 때의 답 — 글이 있으면 no_change, 빈 절이면 not_found. */
  const noneAnswer = (key: SectionKey) => (empty.has(key) ? "not_found" : "no_change");

  const sectionBlock = askKeys.map((key) => {
    const cur = target.sections[key];
    const head = `## ${key} — ${sectionLabel[key]}`;
    if (cur?.lockedAt != null)
      return `${head} [잠김]\n(사용자가 직접 쓴 절이다. 맥락으로만 읽고 **출력에 포함하지 마라** — 이 절은 고칠 수 없다.)\n${cur.text}`;
    if (cur == null || empty.has(key)) return `${head}\n${EMPTY_SECTION_NOTE}`;
    return `${head}\n${cur.text}`;
  }).join("\n\n");

  const excerptBlock =
    excerpts.length === 0
      ? `(없음 — 이번에 보여줄 발췌가 없다. 새 근거가 없으므로 ${NOTHING_TO_WRITE}가 맞는 답이다.)`
      : excerpts
          .map((ex, i) => {
            const title = ex.paperTitle.trim() === "" ? UNTITLED_PAPER : ex.paperTitle;
            const head =
              ex.kind === "section"
                ? `## [${i + 1}] 언급 — 이 논문 노트가 이 항목을 실제로 다룬 대목 (노트 절: ${NOTE_SECTION_LABEL.get(ex.sectionKey) ?? ex.sectionKey})`
                : `## [${i + 1}] 요약 — 이 논문이 무엇인지에 대한 요약(이 항목을 설명한 것이 아니다)`;
            return `${head}\n논문: ${title}\n${ex.text}`;
          })
          .join("\n\n");

  // 후보 블록은 related 절을 **이번 회차에 실제로 묻는 경우에만** 실린다 — 파생을 askKeys가 아니라
  // `openKeys`로 두는 것이 그 뜻이다(수정 라운드 1 m). 묻지 않는 절의 재료를 싣는 것은 토큰 낭비이자
  // "이것도 답하라"는 잘못된 신호이고, 잠긴 절에서는 더 나쁘다: 출력 형식에서 뺀 절의 규칙·후보
  // 목록만 남아 "고쳐도 된다"는 신호를 되돌려 준다(잠긴 절을 출력에서 빼는 규율의 나머지 반쪽).
  const wantsRelated = openKeys.includes("related");
  const relatedBlock =
    related.length === 0
      ? `(없음 — 같은 논문을 공유하는 개념이 없다. related 절은 ${noneAnswer("related")}가 맞는 답이다.)`
      : related.map((r) => `- ${r.slug} (${r.name}) — 논문 ${r.sharedPapers}편 공유`).join("\n");

  // benchmark만 절 스키마 뒤에 links·hfId가 붙는다 — kind 어휘는 지시문의 라벨 나열과 같은
  // SSOT(BENCHMARK_LINK_KINDS)에서 파생돼 둘이 갈릴 수 없다. 배열로 모아 join하는 것은 전 절 잠김의
  // 퇴화 입력(정상 경로에 없음 — 함수 도크)에서 `{, "links"…}` 같은 깨진 스키마를 안 만들기 위함이다.
  const format = [
    ...openKeys.map((k) => sectionAnswerSchema(k, empty.has(k))),
    ...(wantsBenchmarkLinks
      ? [
          `"links": [{"kind": ${BENCHMARK_LINK_KINDS.map((k) => `"${k}"`).join("|")}, "url": string, "reason": string}]`,
          `"hfId": string|null`,
        ]
      : []),
  ].join(", ");
  const cwc =
    target.cwcDescription != null && target.cwcDescription.trim() !== ""
      ? target.cwcDescription
      : isBenchmark
        ? // 게이트가 벤치마크의 cwcDescription을 null로 고정하므로(benchmarks에 description 컬럼 자체가
          // 없다 — enrich-targets.ts) 벤치마크는 항상 이 갈래다. "CWC에 설명이 없다"를 빌리면 있을 수도
          // 있는 층이 비어 있다는 거짓말이 된다 — 층 자체가 없다고 정직하게 말한다.
          "(없음 — 벤치마크에는 CWC 원문 층이 없다. definition 절은 발췌만으로 써야 한다.)"
        : `(없음 — CWC에 이 ${noun}의 설명이 없다. definition 절은 발췌만으로 써야 한다.)`;

  return [
    `너는 개인 논문 서재의 ${noun} 페이지를 관리한다. 아래 ${noun}의 절을 하나씩 검토하고, **바꿀 것이 있는 절만** 새 본문을 써라. JSON으로만 출력(설명·서문 금지).`,
    TERM_RULE,
    ENRICH_NO_CHANGE_RULE,
    ENRICH_GROUNDING_RULE,
    ENRICH_EXCERPT_RULE,
    ...(openKeys.includes("history") ? [ENRICH_HISTORY_RULE] : []),
    ...(wantsRelated ? [ENRICH_RELATED_RULE] : []),
    ...(wantsBenchmarkLinks ? [ENRICH_BENCHMARK_LINKS_RULE] : []),
    [
      `출력 형식(JSON): {${format}}`,
      // 길이 지침. 숫자를 주지 않는 이유는 그 숫자가 곧 채워야 할 분량으로 읽히기 때문이다 —
      // 이 프롬프트에서 제일 경계하는 것이 "뭐라도 써라"라는 압력이라 상한이 아니라 허가로 적는다.
      `reason은 무엇이 왜 바뀌었는지 한국어 한 줄. 본문(text)은 마크다운 산문으로, 표제 없이 바로 내용부터. 짧아도 된다 — 근거가 뒷받침하는 만큼만 쓰고 길이를 채우려 하지 마라.`,
      ...(lockedKeys.length > 0
        ? [`잠긴 절(${lockedKeys.join(", ")})은 출력에 넣지 마라 — 넣어도 버려진다.`]
        : []),
    ].join("\n"),
    `# ${noun}: ${target.name} (slug: ${target.slug})` +
      (target.aliases.length > 0 ? `\n표기 변형(발췌에 이 이름으로 나올 수 있다): ${target.aliases.join(", ")}` : ""),
    `# CWC 원문 설명(영어 원천 — 참고용):\n${cwc}`,
    `# 현재 절\n${sectionBlock}`,
    `# 발췌 ${excerpts.length}건 — 이 ${noun}에 링크된 논문의 노트에서\n${excerptBlock}`,
    // 명사를 "이 항목"으로 두는 이유는 이 파일의 규칙 문장들과 같다 — `개념`·`분야`는 받침이 갈려
    // 조사가 두 벌이 된다(`이 개념과`/`이 분야와`). 어느 항목인지는 위 `# 개념:` 헤더가 이미 밝힌다.
    ...(wantsRelated
      ? [`# 관련 개념 후보 — 내 서재에서 이 항목과 같은 논문에 함께 걸린 개념 ${related.length}개\n${relatedBlock}`]
      : []),
    // 마지막 한 줄. 발췌가 최대 47편 × 400자라 위 지시가 멀어지는데, 여기서 압박이 아니라 **허가**를
    // 되풀이하는 것이 요점이다 — 프롬프트의 마지막 문장이 "써라"로 끝나면 no_change가 어려워진다.
    `이제 위 출력 형식의 JSON만 출력하라. 바꿀 것이 없는 절은 "no_change"다 — 빈 절은 본문 또는 not_found.`,
  ].join("\n\n");
}
