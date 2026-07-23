// Pass A/B 프롬프트(H-1 §2·§4b) — 순수 문자열 조립. 스키마 문서(Karpathy ③)의 실현체가 이 주입이다(§5b).
// 개정 시 PROMPT_VERSION을 올려야 재생성 판정이 작동한다(§7 리스크 3).
import { NOTE_SECTIONS, type NoteSignals } from "./types";
import type { FactPackage, SystemPackage } from "./context-package";

// h1-3(사용자 검수): mermaid 제거 — 순수 markdown(표·화살표·목록)으로 흐름을 표현해 앱·Confluence
//   어디서든 별도 렌더러 없이 읽히게(§2). mermaid는 렌더러 의존이라 붙여넣는 곳에서 코드로 보임.
export const PROMPT_VERSION = "h1-3";

const TERM_RULE =
  "연구 용어(모델명·기법·지표 — 예: transformer, attention, ablation, BLEU)는 영어 원형을 보존하고 번역하지 마라. 설명 문장은 한국어로 쓴다.";
const NO_FABRICATION =
  "각 섹션의 anchors에는 본문에서 그대로 옮긴 원문 인용(영어)을 담아라. 본문에 없으면 만들지 말고 해당 섹션 status를 \"insufficient\" 또는 \"na\"로 표기하라 — 본문에 없으면 없다고 하는 것이 정답이다.";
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
    NO_FABRICATION,
    MD_STRUCTURE,
    `서재 인용 이웃(사실 — "기존 접근법 한계"에서 해당되면 실명으로 언급 가능):\n${neighbors}`,
    `출력 형식(JSON): {"sections": {<key>: {"md": string, "anchors": [{"quote": string}], "status": "ok"|"insufficient"|"na"}}, "signals": {"concepts": string[], "methods": string[], "problems": string[]}}`,
    `sections의 key는 다음 11종만 사용:\n${sectionList}`,
    `signals는 Pass B(분류 제안)의 입력이다 — 이 논문의 핵심 개념·방법·문제를 영어 소문자 슬러그 스타일로.`,
    `# 논문: ${input.title}`,
    `# 본문:\n${input.context}`,
  ].join("\n\n");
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
  return [
    `너는 논문 분류 보조자다. 아래 노트 요약을 근거로 분류·연결을 제안하라. JSON으로만 출력(설명 금지).`,
    `규칙: 확신 없으면 제안하지 마라(빈 값 허용). 모든 제안에 reason(한국어 한 줄)과 quotes(노트 anchors에서 재인용)를 달아라.`,
    `기존에 거절된 제안(아래 목록)은 근거가 새로 생기지 않았다면 재상정하지 마라:\n${rejected}`,
    `내 Area 전체 목록(이 중에서만 areaSuggest 선택):\n${areas}`,
    `Task slug 목록(이 중에서만 taskLinks 선택): ${input.system.taskSlugs.join(", ") || "(없음)"}`,
    `기존 개념 slug 목록(같은 개념이면 기존 slug 재사용, 정말 새로우면 isNew:true): ${input.system.conceptSlugs.join(", ") || "(없음)"}`,
    `출력 형식: {"areaSuggest": {"slug","reason","quotes"}|null, "taskLinks": [{"slug","reason","quotes"}], "conceptLinks": [{"slug","reason","quotes","isNew"}]}`,
    `# 논문: ${input.title}`,
    `# 노트 신호: ${JSON.stringify(input.signals)}`,
    `# 노트 요약:\n${input.sectionsDigest}`,
  ].join("\n\n");
}
