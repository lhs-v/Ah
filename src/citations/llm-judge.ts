/**
 * needsLlm 판정 (E-4 §7) — 회색지대 인용(신호도 구조 증거도 없는 3층 pending 대기 후보)을
 * 로컬 Ollama(qwen3.5:9b)로 하중/명목 재판정한다.
 *
 * 확정 계약:
 *  - 입력: citing/cited 제목 + citation_mentions 문장(≤5) + intents.
 *  - 출력: strict JSON {"tier":"load"|"nominal","confidence":0~1}.
 *  - confidence ≥ 0.7이면 적용: tier 갱신·signals.llmJudged=true·needsLlm=false (status는 auto 유지).
 *    미만이면 status='pending' 승격(사람 몫).
 *  - 배치 상한 회당 20건. Ollama 미가동이면 전체 skip(에러 아님).
 *
 * 프롬프트는 영어(qwen 판정 안정 — 태스크에 전문 명시). 한국어 금지.
 * 가드레일: 파생 사본 없음 — citations 행을 제자리 갱신(signals 스냅숏만 확장).
 */

import { and, eq, or, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { citations, citationMentions, papers } from "@/db/schema";
import { ollamaProvider, ollamaAvailable } from "@/llm/ollama";
import type { LlmProvider } from "@/llm/types";

/** 판정 적용 임계 — confidence가 이 값 이상이면 자동 적용, 미만은 사람 검토(pending)로 승격. */
export const JUDGE_APPLY_CONFIDENCE = 0.7;
/** 회당 판정 상한(확정 계약). */
export const JUDGE_BATCH_LIMIT = 20;
/** 프롬프트에 포함하는 멘션 문장 최대 수(확정 계약 ≤5). */
const MAX_MENTIONS = 5;

const JUDGE_SYSTEM =
  "You are judging whether a citation is load-bearing or nominal in an AI research paper. " +
  "A load-bearing citation is one the citing paper actually builds on — it borrows a method, " +
  "compares against it as a baseline, or depends on its result. A nominal citation is a passing " +
  "mention, background, or related-work name-drop the paper does not depend on. " +
  "Judge only from the evidence given. Answer with strict JSON only, no prose, no markdown.";

/** Ollama JSON 스키마 강제(format) — tier·confidence 필수. */
const JUDGE_FORMAT = {
  type: "object",
  properties: {
    tier: { type: "string", enum: ["load", "nominal"] },
    confidence: { type: "number" },
  },
  required: ["tier", "confidence"],
};

export type JudgeVerdict = { tier: "load" | "nominal"; confidence: number };

export type JudgeCitationInput = {
  citingTitle: string;
  citedTitle: string;
  mentions: string[]; // 본문 등장 문장(≤5)
  intents: string[];
};

/** 프롬프트 조립(영어). 멘션·intents가 비어도 안전(진공은 모델이 nominal 쪽으로 기울 여지 — 확신 낮게). */
export function buildJudgePrompt(input: JudgeCitationInput): string {
  const mentions = input.mentions.slice(0, MAX_MENTIONS);
  return [
    `Citing paper: "${input.citingTitle}"`,
    `Cited paper: "${input.citedTitle}"`,
    input.intents.length ? `Declared citation intents: ${input.intents.join(", ")}` : `Declared citation intents: (none)`,
    ``,
    mentions.length
      ? `Sentences in the citing paper that reference the cited work:\n${mentions.map((m, i) => `${i + 1}. ${m}`).join("\n")}`
      : `No in-text sentences were located for this citation (only a reference-list match).`,
    ``,
    `Decide the tier:`,
    `- "load" if the citing paper builds on, extends, uses as a baseline, or depends on the cited work.`,
    `- "nominal" if it is a passing mention, background, or unrelated name-drop.`,
    `Also give your confidence 0.0-1.0. If evidence is thin, use a low confidence.`,
    ``,
    `Respond with strict JSON only: {"tier":"load"|"nominal","confidence":0.0-1.0}`,
  ].join("\n");
}

function stripFences(text: string): string {
  return text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
}

/** 방어적 JSON 파싱 — 비 JSON·스키마 이탈은 null(호출부가 skip). */
export function parseVerdict(text: string): JudgeVerdict | null {
  let obj: unknown;
  const stripped = stripFences(text);
  try {
    obj = JSON.parse(stripped);
  } catch {
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
      obj = JSON.parse(text.slice(start, end + 1));
    } catch {
      return null;
    }
  }
  const o = obj as { tier?: unknown; confidence?: unknown };
  const tier = o?.tier === "load" || o?.tier === "nominal" ? o.tier : null;
  const conf = typeof o?.confidence === "number" ? o.confidence : Number(o?.confidence);
  if (!tier || !Number.isFinite(conf)) return null;
  return { tier, confidence: Math.min(1, Math.max(0, conf)) };
}

/** 한 건 판정(순수 배선) — provider 호출 → 파싱. 파싱 실패는 null. */
export async function judgeCitation(
  provider: LlmProvider,
  input: JudgeCitationInput,
): Promise<JudgeVerdict | null> {
  const res = await provider({
    system: JUDGE_SYSTEM,
    prompt: buildJudgePrompt(input),
    format: JUDGE_FORMAT,
    maxTokens: 200,
  });
  return parseVerdict(res.text);
}

export type JudgeBatchResult = {
  skipped?: boolean;      // Ollama 미가동 → 전체 skip
  candidates: number;     // needsLlm=true 대상 수(상한 적용 전)
  judged: number;         // 판정 시도 수
  applied: number;        // conf≥0.7로 tier 확정 적용 수
  promoted: number;       // conf<0.7로 pending 승격 수
  parseFailed: number;    // JSON 파싱 실패로 건너뜀
  samples: { citing: string; cited: string; tier: "load" | "nominal"; confidence: number; action: "applied" | "promoted" }[];
};

/**
 * judgeBatch — needsLlm=true(signals) 인용을 회당 limit건 판정.
 *  적용 분기: conf≥0.7 → tier 갱신·signals.llmJudged=true·needsLlm=false(status는 auto 유지),
 *            미만 → status='pending' 승격(needsLlm은 그대로 두어 재판정 대상에서 빠지지 않게 — 사람 검토 후 해소).
 *  Ollama 미가동이면 즉시 {skipped:true} 반환(주간 루틴이 이를 정상 결과로 기록).
 *
 * provider 주입 가능(테스트 목). 미주입 시 ollamaProvider() + 가동 프로브.
 */
export async function judgeBatch(
  db: Db,
  limit: number = JUDGE_BATCH_LIMIT,
  provider?: LlmProvider,
): Promise<JudgeBatchResult> {
  // provider 미주입 시에만 가동 프로브(테스트는 목 주입 → 프로브 생략).
  if (!provider) {
    if (!(await ollamaAvailable())) {
      return { skipped: true, candidates: 0, judged: 0, applied: 0, promoted: 0, parseFailed: 0, samples: [] };
    }
    provider = ollamaProvider();
  }

  // needsLlm은 컬럼이 아니라 signals JSONB에 담긴다(citations.build 참조). auto/pending만 조회(사용자
  // 판정 존중) 후 앱 레벨에서 signals.needsLlm=true 필터 — 코퍼스 규모(수백)라 전량 스캔이 저렴하다.
  const rows = await db
    .select({ citingId: citations.citingId, citedId: citations.citedId, signals: citations.signals, status: citations.status })
    .from(citations)
    .where(or(eq(citations.status, "auto"), eq(citations.status, "pending")));

  const candidates = rows.filter((r: { signals: Record<string, unknown> | null }) => {
    const sig = (r.signals ?? {}) as Record<string, unknown>;
    return sig.needsLlm === true;
  });

  const result: JudgeBatchResult = {
    candidates: candidates.length,
    judged: 0, applied: 0, promoted: 0, parseFailed: 0, samples: [],
  };
  if (candidates.length === 0) return result;

  const batch = candidates.slice(0, limit);

  // 제목 일괄 로드(배치에 등장하는 논문만 — N+1·전량 스캔 회피).
  const paperIds = [...new Set(batch.flatMap((c) => [c.citingId, c.citedId]))];
  const titleRows = await db
    .select({ id: papers.id, title: papers.title })
    .from(papers)
    .where(inArray(papers.id, paperIds));
  const titleOf = new Map<string, string>(titleRows.map((p: { id: string; title: string | null }) => [p.id, p.title ?? "(untitled)"]));

  for (const c of batch) {
    const mentionRows = await db
      .select({ sentence: citationMentions.sentence })
      .from(citationMentions)
      .where(and(eq(citationMentions.citingId, c.citingId), eq(citationMentions.citedId, c.citedId)));
    const sig = (c.signals ?? {}) as Record<string, unknown>;
    const intents = Array.isArray(sig.intents) ? (sig.intents as string[]) : [];

    result.judged++;
    let verdict: JudgeVerdict | null = null;
    try {
      verdict = await judgeCitation(provider, {
        citingTitle: titleOf.get(c.citingId) ?? "(untitled)",
        citedTitle: titleOf.get(c.citedId) ?? "(untitled)",
        mentions: mentionRows.map((m: { sentence: string }) => m.sentence),
        intents,
      });
    } catch {
      verdict = null; // 개별 호출 실패(타임아웃 등)는 건너뜀 — 배치는 계속
    }
    if (!verdict) { result.parseFailed++; continue; }

    if (verdict.confidence >= JUDGE_APPLY_CONFIDENCE) {
      // 적용: tier 확정·llmJudged 기록·needsLlm 해제. status는 auto 유지(사용자 인박스에 밀지 않음).
      const newSignals = { ...sig, needsLlm: false, llmJudged: true, llmTier: verdict.tier, llmConfidence: verdict.confidence };
      await db
        .update(citations)
        .set({ tier: verdict.tier, signals: newSignals })
        .where(and(eq(citations.citingId, c.citingId), eq(citations.citedId, c.citedId)));
      result.applied++;
      if (result.samples.length < 5) result.samples.push({ citing: titleOf.get(c.citingId) ?? "", cited: titleOf.get(c.citedId) ?? "", tier: verdict.tier, confidence: verdict.confidence, action: "applied" });
    } else {
      // 확신 미달: 사람 몫 — status pending 승격. signals에 판정 흔적은 남기되 needsLlm 유지(해소는 사람).
      const newSignals = { ...sig, llmJudged: true, llmTier: verdict.tier, llmConfidence: verdict.confidence };
      await db
        .update(citations)
        .set({ status: "pending", signals: newSignals })
        .where(and(eq(citations.citingId, c.citingId), eq(citations.citedId, c.citedId)));
      result.promoted++;
      if (result.samples.length < 5) result.samples.push({ citing: titleOf.get(c.citingId) ?? "", cited: titleOf.get(c.citedId) ?? "", tier: verdict.tier, confidence: verdict.confidence, action: "promoted" });
    }
  }

  return result;
}
