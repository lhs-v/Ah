/**
 * needsLlm 판정 (E-4 §7) — 회색지대 인용(신호도 구조 증거도 없는 3층 pending 대기 후보)을
 * 로컬 Ollama(qwen3.5:9b)로 하중/명목 재판정한다.
 *
 * 확정 계약:
 *  - 입력: citing/cited 제목 + citation_mentions 문장(≤5) + intents.
 *  - 출력: strict JSON {"tier":"load"|"nominal","confidence":0~1}.
 *  - 적용(tier.ts verdictApplies — nominal 판정은 확신 무관, load는 confidence ≥ 0.7): tier 갱신·signals.llmJudged=true·
 *    needsLlm=false (status는 auto 유지). 미적용(확신 낮은 load)이면 status='pending' 승격(사람 몫).
 *  - 배치 상한 회당 20건. Ollama 미가동이면 전체 skip(에러 아님).
 *
 * 프롬프트는 영어(qwen 판정 안정 — 태스크에 전문 명시). 한국어 금지.
 * 가드레일: 파생 사본 없음 — citations 행을 제자리 갱신(signals 스냅숏만 확장).
 */

import { and, count, eq, or, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { citations, citationMentions, papers } from "@/db/schema";
import { ollamaProvider, ollamaAvailable } from "@/llm/ollama";
import type { LlmProvider } from "@/llm/types";

/** 판정 모델(07-18 실험 확정 — .probe/judge-input-results.json): qwen3:14b.
 * 근거는 동의율이 아니라 "보정" — 강신호 load 대조군에서 고확신 오판이 9b 132건 → 14b 14건.
 * conf≥0.7 적용 게이트 하에서 실질 오적용 위험 39%→5%. 속도 ~1.6s/건(주간 20건 ≈ 32초). */
export const JUDGE_MODEL = "qwen3:14b";

import { JUDGE_APPLY_CONFIDENCE, verdictApplies } from "./tier";
/** 적용 임계의 정본은 tier.ts(rebuild 보존 분기와 한 벌) — 소비처 호환용 재수출. */
export { JUDGE_APPLY_CONFIDENCE };
/** 회당 판정 상한(확정 계약). */
export const JUDGE_BATCH_LIMIT = 20;
/** 프롬프트에 포함하는 멘션 문장 최대 수 — 07-18 §8 후속(입력 강화): 5→10.
 * 실측 근거: 멘션 0~5의 얇은 입력에서 명목 쏠림(load 식별 7.7~36%) — 증거를 더 준다. */
const MAX_MENTIONS = 10;
/** 초록 절단 길이 — 판정 근거는 서두(문제·기여)로 충분, 프롬프트 비대 방지. */
const ABSTRACT_CLIP = 600;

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
  mentions: string[]; // 본문 등장 문장(≤MAX_MENTIONS)
  intents: string[];
  // 07-18 입력 강화(§8 후속): 두 논문 초록 — 제목만으로는 관계 성격을 못 읽는다(실측: 얇은 입력의
  // 명목 쏠림·과신). null/미제공 시 프롬프트에서 생략(하위호환 — 실험 프로브가 구성 비교에 사용).
  citingAbstract?: string | null;
  citedAbstract?: string | null;
};

/** 프롬프트 조립(영어). 멘션·intents가 비어도 안전(진공은 모델이 nominal 쪽으로 기울 여지 — 확신 낮게). */
export function buildJudgePrompt(input: JudgeCitationInput): string {
  const mentions = input.mentions.slice(0, MAX_MENTIONS);
  const clip = (s: string) => (s.length > ABSTRACT_CLIP ? `${s.slice(0, ABSTRACT_CLIP)}…` : s);
  return [
    `Citing paper: "${input.citingTitle}"`,
    ...(input.citingAbstract ? [`Citing paper abstract: ${clip(input.citingAbstract)}`] : []),
    `Cited paper: "${input.citedTitle}"`,
    ...(input.citedAbstract ? [`Cited paper abstract: ${clip(input.citedAbstract)}`] : []),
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

/**
 * judge 대상 술어 — auto/pending(사용자 판정 존중) ∧ signals.needsLlm = JSON true ∧ signals.llmJudged ≠ JSON true.
 * judgeBatch(판정)와 countJudgeCandidates(잡 러너의 hasWork)가 **이 상수 하나**를 쓴다: 술어가 갈리면 데몬이
 * "할 일이 있다"고 보고도 배치가 0건을 집는 헛회차가 돈다.
 * JS 필터(`sig.needsLlm === true && sig.llmJudged !== true`)와 같은 뜻의 SQL판이다: `-> 'k' = 'true'::jsonb`는
 * JSON 불리언 true만 참(문자열 "true"·키 없음은 거짓), `is distinct from`은 키 없음(NULL)을 "판정 안 함"으로 본다.
 * llmJudged=true 제외(07-18 운영 결함 수리): 승격 행은 needsLlm을 유지(사람 해소)하는데, 이를 재판정 후보에
 * 계속 넣으면 매 배치가 같은 쌍을 반복 판정한다(실측: 회차 4+부터 동일 20쌍 무한 재판정). 판정은 1회,
 * 해소는 사람 또는 재산정(G3)의 몫.
 */
const judgeCandidateWhere = and(
  or(eq(citations.status, "auto"), eq(citations.status, "pending")),
  sql`(${citations.signals} -> 'needsLlm') = 'true'::jsonb`,
  sql`(${citations.signals} -> 'llmJudged') is distinct from 'true'::jsonb`,
);

/** judge 대기 수 — 잡 러너(src/jobs/runners/judge.ts)의 hasWork. count 1문장(웹 상태 표가 렌더마다 부른다). */
export async function countJudgeCandidates(db: Db): Promise<number> {
  const [row] = await db.select({ n: count() }).from(citations).where(judgeCandidateWhere);
  return Number(row?.n ?? 0);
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
 *  적용 분기: verdictApplies(nominal 무조건 · load는 conf≥0.7) → tier 갱신·signals.llmJudged=true·needsLlm=false(status는 auto 유지),
 *            미적용 → status='pending' 승격(needsLlm은 그대로 두어 재판정 대상에서 빠지지 않게 — 사람 검토 후 해소).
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
    provider = ollamaProvider(JUDGE_MODEL);
  }

  // needsLlm은 컬럼이 아니라 signals JSONB에 담긴다(citations.build 참조). 대상 술어는 judgeCandidateWhere
  // 한 벌(countJudgeCandidates와 공유 — 위 도크). 순서는 종전처럼 지정하지 않는다(판정 결과는 순서 무관).
  const candidates = await db
    .select({ citingId: citations.citingId, citedId: citations.citedId, signals: citations.signals, status: citations.status })
    .from(citations)
    .where(judgeCandidateWhere);

  const result: JudgeBatchResult = {
    candidates: candidates.length,
    judged: 0, applied: 0, promoted: 0, parseFailed: 0, samples: [],
  };
  if (candidates.length === 0) return result;

  const batch = candidates.slice(0, limit);

  // 제목·초록 일괄 로드(배치에 등장하는 논문만 — N+1·전량 스캔 회피). 초록은 07-18 입력 강화.
  const paperIds = [...new Set(batch.flatMap((c) => [c.citingId, c.citedId]))];
  const titleRows = await db
    .select({ id: papers.id, title: papers.title, abstract: papers.abstract })
    .from(papers)
    .where(inArray(papers.id, paperIds));
  const titleOf = new Map<string, string>(titleRows.map((p) => [p.id, p.title ?? "(untitled)"]));
  const abstractOf = new Map<string, string | null>(titleRows.map((p) => [p.id, p.abstract]));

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
        citingAbstract: abstractOf.get(c.citingId) ?? null,
        citedAbstract: abstractOf.get(c.citedId) ?? null,
        mentions: mentionRows.map((m: { sentence: string }) => m.sentence),
        intents,
      });
    } catch {
      verdict = null; // 개별 호출 실패(타임아웃 등)는 건너뜀 — 배치는 계속
    }
    if (!verdict) { result.parseFailed++; continue; }

    if (verdictApplies(verdict)) {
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
