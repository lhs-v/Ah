import { getProvider } from "@/llm";
import type { LlmProvider } from "@/llm/types";
import type { PaperSignal } from "./types";

export type JudgeDecision =
  | { action: "promote" | "demote"; paperId: string; reason: string }
  | { action: "add"; arxivId: string; title: string; reason: string };

export type JudgeInput = {
  promote: PaperSignal[];
  demote: PaperSignal[];
  corpusTitles: string[]; // "제목 (연도)" — add 판단용 보유 목록 (제목만이라 컴팩트)
  total: number;
  milestoneCount: number;
};

const MAX_ADD_PER_RUN = 3; // add 폭주 방지 (스펙 §4.3)

// qwen이 프롬프트 내 지시만으로는 역할·언어를 이탈하는 사례가 있어 system으로 강제 (qa/wiki와 동일 관행)
const JUDGE_SYSTEM = "너는 AI 연구사 큐레이터다. 반드시 한국어로만, 지정된 JSON 스키마로만 답하라.";

const JUDGE_FORMAT = {
  type: "object",
  properties: {
    decisions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["promote", "demote", "keep", "add"] },
          paperId: { type: "string" },
          arxivId: { type: "string" },
          title: { type: "string" },
          reason: { type: "string" },
        },
        required: ["action", "reason"],
      },
    },
  },
  required: ["decisions"],
};

function stripJsonFences(text: string): string {
  return text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
}

function parseJsonLoose(text: string): unknown {
  const stripped = stripJsonFences(text);
  try {
    return JSON.parse(stripped);
  } catch (e) {
    // ollama는 format으로 순수 JSON이 강제되지만, claude 경로는 산문·<think>가 앞에 붙을 수 있다
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(text.slice(start, end + 1));
    throw e;
  }
}

function line(s: PaperSignal): string {
  const parts = [
    `${s.title} (${s.year ?? "?"})`,
    s.venue ?? "-",
    s.org ?? "-",
    `연결 ${s.degree}`,
    `반향 ${s.reception}`,
  ];
  if (s.corpusAxis) parts.push(`선정축 ${s.corpusAxis}${s.corpusReason ? `: ${s.corpusReason}` : ""}`);
  return `- [${s.id}] ${parts.join(" · ")}`;
}

export function buildJudgePrompt(input: JudgeInput): string {
  return [
    `너는 AI 연구사 큐레이터다. 아래 후보들에 대해 이정표(milestone) 전환을 판정하라.`,
    ``,
    `현황: 전체 논문 ${input.total}편, 현재 이정표 ${input.milestoneCount}편.`,
    `지침: 이정표는 선별된 소수 — 전체의 10~20% 수준을 유지하라. 역사적 중요성(네 지식)과`,
    `DB 내 위상(연결·반향 수치)을 함께 보라. 확신 없으면 keep하라.`,
    ``,
    `## 승격 후보 (현재 이정표 아님 — promote 또는 keep)`,
    ...input.promote.map(line),
    ``,
    `## 강등 검토 후보 (현재 이정표 — demote 또는 keep)`,
    ...input.demote.map(line),
    ``,
    `## 보유 논문 목록 (add 판단용)`,
    input.corpusTitles.join(" / "),
    ``,
    `추가로, 이 DB에 **없지만** AI 연구 계보상 반드시 있어야 할 논문이 보이면 action "add"로`,
    `최대 ${MAX_ADD_PER_RUN}건까지 제안하라(arXiv에 실존하는 논문만, arxivId는 YYMM.NNNNN 형식).`,
    ``,
    `JSON으로만 답하라: {"decisions":[{"action":"promote|demote|keep|add","paperId":"후보의 [id]",`,
    `"arxivId":"add일 때만","title":"add일 때만","reason":"근거 한 줄(한국어)"}]}`,
  ].join("\n");
}

/** LLM 출력 파싱·검증. 배열 부재는 throw(재시도 트리거), 개별 불량 항목은 조용히 버린다. */
export function parseDecisions(
  text: string,
  valid: { promoteIds: Set<string>; demoteIds: Set<string> },
): JudgeDecision[] {
  const parsed = parseJsonLoose(text);
  if (!Array.isArray((parsed as any)?.decisions)) throw new Error("decisions 배열 없음");
  const out: JudgeDecision[] = [];
  const seen = new Set<string>();
  let adds = 0;
  for (const d of (parsed as any).decisions) {
    if (d?.action === "add") {
      if (typeof d.arxivId !== "string" || !/^\d{4}\.\d{4,5}$/.test(d.arxivId)) continue;
      if (typeof d.title !== "string" || !d.title.trim()) continue;
      const key = `add:${d.arxivId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (adds >= MAX_ADD_PER_RUN) continue;
      adds++;
      out.push({ action: "add", arxivId: d.arxivId, title: d.title.trim(), reason: String(d.reason ?? "").slice(0, 500) });
    } else if (d?.action === "promote" || d?.action === "demote") {
      if (typeof d.paperId !== "string") continue;
      // 후보 밖 판정 무시 — LLM이 목록에 없는 논문을 건드릴 수 없다
      if (d.action === "promote" && !valid.promoteIds.has(d.paperId)) continue;
      if (d.action === "demote" && !valid.demoteIds.has(d.paperId)) continue;
      const key = `${d.action}:${d.paperId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ action: d.action, paperId: d.paperId, reason: String(d.reason ?? "").slice(0, 500) });
    }
    // keep·미지 action은 제안을 만들지 않으므로 버린다
  }
  return out;
}

/** 판정 실행 — 검증 실패 시 오류를 지시에 붙여 1회 재시도 (위키 생성 패턴). */
export async function judgeCandidates(
  input: JudgeInput,
  provider: LlmProvider = getProvider("milestone"),
): Promise<JudgeDecision[]> {
  const valid = {
    promoteIds: new Set(input.promote.map((s) => s.id)),
    demoteIds: new Set(input.demote.map((s) => s.id)),
  };
  const prompt = buildJudgePrompt(input);
  let lastError = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const req = attempt === 0 ? prompt : `${prompt}\n\n[이전 출력 오류: ${lastError} — 지정된 JSON 스키마로만, reason은 한 문장 이내로 짧게 다시 답하라]`;
    const res = await provider({ system: JUDGE_SYSTEM, prompt: req, format: JUDGE_FORMAT, maxTokens: attempt === 0 ? 3000 : 4000 });
    try {
      return parseDecisions(res.text, valid);
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
  }
  throw new Error(`이정표 판정 출력 검증 2회 실패: ${lastError}`);
}
