import { getProvider } from "@/llm";
import type { LlmProvider } from "@/llm/types";
import type { PaperSignal } from "./types";

export type JudgeDecision =
  | { action: "promote" | "demote"; paperId: string; reason: string }
  | { action: "add"; arxivId: string; title: string; reason: string };

export type DroppedCounts = Record<
  "invalid_ref" | "wrong_section" | "bad_add" | "add_capped" | "duplicate" | "unknown_action",
  number
>;
export type JudgeResult = { decisions: JudgeDecision[]; dropped: DroppedCounts };
export type JudgeCandidates = { promote: PaperSignal[]; demote: PaperSignal[] };
export type JudgeInput = JudgeCandidates & { corpusTitles: string[]; total: number; milestoneCount: number };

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
          ref: { type: "integer" },
          arxivId: { type: "string" },
          title: { type: "string" },
          reason: { type: "string" },
        },
        // ref를 required로 강제 — ollama 문법 강제가 ref 생략을 막는다
        // (미강제 시 qwen이 ref를 빼먹어 invalid_ref 13/13 실측. add는 ref:0 규약 — 파서가 무시)
        required: ["action", "ref", "reason"],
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

function line(s: PaperSignal, n: number): string {
  const parts = [
    `${s.title} (${s.year ?? "?"})`,
    s.venue ?? "-",
    s.org ?? "-",
    `연결 ${s.degree}`,
    `반향 ${s.reception}`,
  ];
  if (s.corpusAxis) parts.push(`선정축 ${s.corpusAxis}${s.corpusReason ? `: ${s.corpusReason}` : ""}`);
  return `- [${n}] ${parts.join(" · ")}`;
}

export function buildJudgePrompt(input: JudgeInput): string {
  const promoteOffset = 1;
  const demoteOffset = input.promote.length + 1;
  return [
    `너는 AI 연구사 큐레이터다. 아래 후보들에 대해 이정표(milestone) 전환을 판정하라.`,
    ``,
    `현황: 전체 논문 ${input.total}편, 현재 이정표 ${input.milestoneCount}편.`,
    `지침: 이정표는 선별된 소수 — 전체의 10~20% 수준을 유지하라. 역사적 중요성(네 지식)과`,
    `DB 내 위상(연결·반향 수치)을 함께 보라. 확신 없으면 keep하라.`,
    // 과보수 방지: 이정표가 목표 하한(10%)에 못 미치면 적극 승격을 지시 (0편인데 전원 keep한 실측 대응)
    ...(input.milestoneCount < Math.round(input.total * 0.1)
      ? [`현재 이정표 수가 목표(전체의 10~20%)에 크게 못 미친다 — 역사적 중요성이 확실한 후보는 주저 말고 promote하라.`]
      : []),
    ``,
    `## 승격 후보 (현재 이정표 아님 — promote 또는 keep)`,
    ...input.promote.map((s, i) => line(s, promoteOffset + i)),
    ``,
    `## 강등 검토 후보 (현재 이정표 — demote 또는 keep)`,
    ...input.demote.map((s, i) => line(s, demoteOffset + i)),
    ``,
    `## 보유 논문 목록 (add 판단용)`,
    input.corpusTitles.join(" / "),
    ``,
    `추가로, 이 DB에 **없지만** AI 연구 계보상 반드시 있어야 할 논문이 보이면 action "add"로`,
    `최대 ${MAX_ADD_PER_RUN}건까지 제안하라(arXiv에 실존하는 논문만, arxivId는 YYMM.NNNNN 형식, add의 ref는 0).`,
    ``,
    `JSON으로만 답하라: {"decisions":[{"action":"promote|demote|keep|add","ref":후보 번호,`,
    `"arxivId":"add일 때만","title":"add일 때만","reason":"근거 한 줄(한국어)"}]}`,
  ].join("\n");
}

/** LLM 출력 파싱·검증. 배열 부재는 throw(재시도 트리거), 개별 불량 항목은 드랍 카운트와 함께 버린다. */
export function parseDecisions(text: string, candidates: JudgeCandidates): JudgeResult {
  const parsed = parseJsonLoose(text) as { decisions?: unknown };
  if (!Array.isArray(parsed?.decisions)) throw new Error("decisions 배열 없음");
  const promoteCount = candidates.promote.length;
  const all = [...candidates.promote, ...candidates.demote]; // ref 1..N 순서
  const dropped: DroppedCounts = { invalid_ref: 0, wrong_section: 0, bad_add: 0, add_capped: 0, duplicate: 0, unknown_action: 0 };
  const out: JudgeDecision[] = [];
  const seen = new Set<string>();
  let adds = 0;
  for (const d of parsed.decisions as any[]) {
    if (d?.action === "add") {
      if (typeof d.arxivId !== "string" || !/^\d{4}\.\d{4,5}$/.test(d.arxivId) || typeof d.title !== "string" || !d.title.trim()) {
        dropped.bad_add++;
        continue;
      }
      const key = `add:${d.arxivId}`;
      if (seen.has(key)) { dropped.duplicate++; continue; }
      if (adds >= MAX_ADD_PER_RUN) { dropped.add_capped++; continue; }
      seen.add(key);
      adds++;
      out.push({ action: "add", arxivId: d.arxivId, title: d.title.trim(), reason: String(d.reason ?? "").slice(0, 500) });
    } else if (d?.action === "promote" || d?.action === "demote") {
      // qwen이 ref를 문자열("1")로 내는 사례 실측 — 숫자로 관용 변환 후 검증
      const ref = Number(d.ref);
      if (!Number.isInteger(ref) || ref < 1 || ref > all.length) { dropped.invalid_ref++; continue; }
      const isPromoteRef = ref <= promoteCount;
      if ((d.action === "promote") !== isPromoteRef) { dropped.wrong_section++; continue; } // 구간 검증
      const key = `${d.action}:${ref}`;
      if (seen.has(key)) { dropped.duplicate++; continue; }
      seen.add(key);
      out.push({ action: d.action, paperId: all[ref - 1].id, reason: String(d.reason ?? "").slice(0, 500) });
    } else if (d?.action !== "keep") {
      dropped.unknown_action++;
    }
    // keep은 제안을 만들지 않으므로 조용히 버린다 (카운트 안 함)
  }
  return { decisions: out, dropped };
}

/** 판정 실행 — 검증 실패 시 오류를 지시에 붙여 1회 재시도 (위키 생성 패턴). */
export async function judgeCandidates(
  input: JudgeInput,
  provider: LlmProvider = getProvider("milestone"),
): Promise<JudgeResult> {
  const prompt = buildJudgePrompt(input);
  const candidates: JudgeCandidates = { promote: input.promote, demote: input.demote };
  let lastError = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const req = attempt === 0 ? prompt : `${prompt}\n\n[이전 출력 오류: ${lastError} — 지정된 JSON 스키마로만, reason은 한 문장 이내로 짧게 다시 답하라]`;
    const res = await provider({ system: JUDGE_SYSTEM, prompt: req, format: JUDGE_FORMAT, maxTokens: attempt === 0 ? 3000 : 4000 });
    try {
      const result = parseDecisions(res.text, candidates);
      // 드랍이 몰리면(파싱은 성공했지만 내용 불량) 원문 표본을 남긴다 — stats.dropped와 함께 진단용
      if (result.dropped.invalid_ref >= 5) {
        console.error("[judge] invalid_ref 다수 — 출력 표본:", res.text.slice(0, 600));
      }
      return result;
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
  }
  throw new Error(`이정표 판정 출력 검증 2회 실패: ${lastError}`);
}
