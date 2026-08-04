// Pass A/B 프롬프트(H-1 §2·§4b) — 순수 문자열 조립. 스키마 문서(Karpathy ③)의 실현체가 이 주입이다(§5b).
// 개정 시 해당 pass의 버전을 올려야 재생성 판정이 작동한다(§7 리스크 3).
import { NOTE_SECTIONS, type NoteSection, type NoteSections, type NoteSignals } from "./types";
import type { FactPackage, SystemPackage } from "./context-package";

// h1-3(사용자 검수): mermaid 제거 — 순수 markdown(표·화살표·목록)으로 흐름을 표현해 앱·Confluence
//   어디서든 별도 렌더러 없이 읽히게(§2). mermaid는 렌더러 의존이라 붙여넣는 곳에서 코드로 보임.
// h1-4(정보설계 감사 4건 + 사용자 요구): (A) 최상위 summary 리드 요약 2~5줄 신설 — "이게 무슨 논문인가"를
//   핵심 기여 중심으로 앞머리에. (E) 실험/비교 표에 원본 Table 번호 명시 + 캡션 앵커로 원문 표 역점프.
//   (G) 화자 구분 강화 — 저자 주장은 앵커로 뒷받침, 정리자 해석은 '(정리자 해석)' 마커로 명시(날조 금지 강화).
//   (I) 데이터셋·지표 정형화 — 성능은 가능하면 markdown 표(| 데이터셋 | 지표 | 값 | 대비 |).
//
// 버전은 pass별로 분리한다(단일 PROMPT_VERSION 폐지). 이유: 두 pass는 비용이 다르다 —
//   Pass A는 본문 전체를 투입하는 비싼 쪽이고, Pass B는 노트 요약만 먹는 싼 쪽이다. 공유 상수였을 때는
//   B 프롬프트를 한 줄만 고쳐도 selectPassATargets가 전편을 A까지 재생성해, 검증 통과한 앵커까지 버렸다.
//   두 값이 같은 "h1-4"에서 출발하는 것은 기존 노트가 그 값으로 기록돼 있기 때문이다(분리 자체는 무손).
// 올릴 때 무슨 일이 일어나는지: PASS_A_VERSION↑ → 노트 재생성(A+B 전부·비쌈) · PASS_B_VERSION↑ → 분류 제안만 재실행.
export const PASS_A_VERSION = "h1-4";
export const PASS_B_VERSION = "h1-4";

// Pass D(개념·분야 절 보강)는 논문이 아니라 **개념·분야**가 단위라 A/B와 값 계열을 공유하지 않는다 —
// 그래서 "h1-4"가 아니라 자기 계열("d1-0")에서 출발한다. A/B가 논문 노트를 다시 만드는 것과 달리
// D를 올리면 재검토되는 것은 절이고, 두 축은 서로를 무효화하지 않는다.
// 올릴 때 무슨 일이 일어나는지: PASS_D_VERSION↑ → **새 논문이 한 편도 안 붙었어도** 개념·분야 전량이
//   보강 후보로 돌아온다(selectEnrichTargets의 게이트 둘째 항 — schema.ts entityRevisions 헤더의 계약).
//   즉 이 값을 올리는 것은 그 회차부터 255+86개가 큐에 서는 일이니, 프롬프트를 실제로 고쳤을 때만 올린다.
export const PASS_D_VERSION = "d1-0";

const TERM_RULE =
  "연구 용어(모델명·기법·지표 — 예: transformer, attention, ablation, BLEU)는 영어 원형을 보존하고 번역하지 마라. 설명 문장은 한국어로 쓴다.";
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

export function buildPassAPrompt(input: { title: string; context: string; fact: FactPackage }): string {
  const sectionList = NOTE_SECTIONS.map((s) => `- ${s.key}: ${s.label}`).join("\n");
  const neighbors =
    input.fact.neighbors.length > 0
      ? input.fact.neighbors.map((n) => `- [${n.relation}] ${n.title} (${n.year ?? "?"})`).join("\n")
      : "(없음)";
  return [
    `너는 AI 논문 정리 전문가다. 아래 논문을 깊게 읽고 구조화 정리 노트를 JSON으로만 출력하라(설명·서문 금지).`,
    TERM_RULE,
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

/** Pass B에 넘길 노트 요약 — 섹션별 첫 200자를 `## 라벨` 헤더와 함께 NOTE_SECTIONS 순서로 잇는다.
 *  na 섹션은 뺀다("해당 없음"을 분류 근거로 주면 노이즈).
 *
 *  이 함수의 존재 이유는 **경로 이중화 방지**다. 러너는 두 곳에서 이 요약을 만든다 —
 *  (1) `--pass both/a` 직후: 방금 파스한 Pass A 출력에서, (2) `--pass b`: DB에 저장된 노트에서.
 *  규칙이 두 벌이면 B만 재실행할 때 A 때와 다른 입력이 들어가 제안이 미묘하게 달라진다. 그래서
 *  양쪽이 이 함수 하나를 호출한다(러너에 인라인돼 있던 로직을 그대로 들어낸 것 — 형식은 prompts.test.ts가 못박음).
 *
 *  섹션 키가 비어 있으면 건너뛴다: 정상 노트는 parsePassAOutput이 11키를 항상 채우므로 이 분기는
 *  타지 않지만, 손상된 jsonb 행 하나가 러너 전체를 죽이지 않게 하는 방어다(출력은 동일). */
export function buildSectionsDigest(sections: NoteSections): string {
  const bySection = sections as Partial<Record<string, NoteSection>>;
  return NOTE_SECTIONS.flatMap((s) => {
    const sec = bySection[s.key];
    return sec == null || sec.status === "na" ? [] : [`## ${s.label}\n${sec.md.slice(0, 200)}`];
  }).join("\n");
}

export function buildPassBPrompt(input: {
  title: string;
  signals: NoteSignals;
  sectionsDigest: string;
  system: SystemPackage;
}): string {
  const areas = input.system.areas.map((a) => `- ${a.slug}: ${a.name}`).join("\n");
  const rejected =
    input.system.rejectedRecent.length > 0
      ? input.system.rejectedRecent.map((r) => `- ${r.kind}: ${r.slug}`).join("\n")
      : "(없음)";
  // A-2(§1) 2차 방어(LLM 안내 — 1차는 ingestPassB의 결정론 드롭): 이 논문에 이미 붙은 task/concept은
  // 재제안하지 말라고 명시. 둘 다 없으면 줄 자체를 생략(빈 목록 노이즈 방지).
  const linked = [...input.system.linkedTaskSlugs, ...input.system.linkedConceptSlugs];
  const linkedLine =
    linked.length > 0 ? `이미 연결됨(재제안 금지): ${linked.join(", ")}` : null;
  return [
    `너는 논문 분류 보조자다. 아래 노트 요약을 근거로 분류·연결을 제안하라. JSON으로만 출력(설명 금지).`,
    `규칙: 확신 없으면 제안하지 마라(빈 값 허용). 모든 제안에 reason(한국어 한 줄)과 quotes(노트 anchors에서 재인용)를 달아라.`,
    `기존에 거절된 제안(아래 목록)은 근거가 새로 생기지 않았다면 재상정하지 마라:\n${rejected}`,
    ...(linkedLine ? [linkedLine] : []),
    `내 Area 전체 목록(이 중에서만 areaSuggest 선택):\n${areas}`,
    `Task slug 목록(이 중에서만 taskLinks 선택): ${input.system.taskSlugs.join(", ") || "(없음)"}`,
    `기존 개념 slug 목록(같은 개념이면 기존 slug 재사용, 정말 새로우면 isNew:true): ${input.system.conceptSlugs.join(", ") || "(없음)"}`,
    `출력 형식: {"areaSuggest": {"slug","reason","quotes"}|null, "taskLinks": [{"slug","reason","quotes"}], "conceptLinks": [{"slug","reason","quotes","isNew"}]}`,
    `# 논문: ${input.title}`,
    `# 노트 신호: ${JSON.stringify(input.signals)}`,
    `# 노트 요약:\n${input.sectionsDigest}`,
  ].join("\n\n");
}
