# 플랜 B — 이정표 제안 시스템 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** LLM이 이정표 승격·강등·신규 수집을 제안하고 사용자가 승인/거절하는 시스템 — 승인만이 `papers.isMilestone`을 바꾼다.

**Architecture:** 스펙 `docs/superpowers/specs/2026-07-09-corpus-milestone-proposals-design.md` §4~§7. 평가는 2단계: (1) 결정론적 사전 필터(순수 함수)가 후보를 추리고, (2) LLM이 후보만 보고 판정한다. 평가 런은 ingest 파이프라인 **밖** — `evaluation_runs` 테이블로 라이프사이클을 관리하고 워커 인터벌이 소화한다. DDL은 플랜 A의 0005에 이미 선반영됨(`milestone_proposals`, `evaluation_runs`, `papers.isMilestone`) — **이 플랜에 마이그레이션 없음**.

**Tech Stack:** Next.js 16 / Drizzle / PGlite 테스트 / 기존 `src/llm` 추상화(ollama 기본, `LLM_PROVIDER_MILESTONE`)

**브랜치:** `feature/plan-b-milestone-proposals` (master에서 분기)

**주의(이 코드베이스의 함정):**
- drizzle `text({enum})`은 TS 힌트뿐 — activity_log action enum 확장에 마이그레이션 없음. `npm run db:generate`가 diff를 만들면 멈추고 BLOCKED 보고.
- 테스트 DB는 `drizzle/*.sql` 자동 적용 — 0005 테이블을 그대로 쓸 수 있다.
- `npm test` 전체 ~35초(실측). 태스크 중엔 해당 파일만, 마지막에 전체.
- 커밋: 한국어 conventional + `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>` 트레일러.

**스펙 §4.3 정제(중요):** 스펙의 승격 후보 "상위 K=15 + corpusAxis award/direction 전부"는 현 코퍼스에서 후보 ~55편이 되어 같은 절의 "전 코퍼스를 프롬프트에 넣지 않는다(num_ctx 32768)"와 충돌한다. 취지(프롬프트 상한)를 지키기 위해 **후보 상한 20 = 신호 상위 15 ∪ (award/direction 중 신호 상위, 남는 슬롯 5 보충)**으로 구현한다.

---

### Task 1: 신호 수집(signals) + LlmTask "milestone"

**Files:**
- Create: `src/milestones/types.ts`, `src/milestones/signals.ts`
- Modify: `src/llm/index.ts`, `.env.example`
- Test: `tests/milestones/signals.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/milestones/signals.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, edges, paperReception } from "@/db/schema";
import { collectSignals } from "@/milestones/signals";

describe("collectSignals", () => {
  it("논문별 degree·reception·코퍼스 메타·isMilestone을 모은다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A", publicationDate: "2020-05", corpusAxis: "award", corpusReason: "best paper", org: "Google", isMilestone: true }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    await db.insert(edges).values(a.id <= b.id ? { srcId: a.id, dstId: b.id, type: "semantic", weight: 70 } : { srcId: b.id, dstId: a.id, type: "semantic", weight: 70 });
    await db.insert(paperReception).values({ paperId: a.id, source: "s2_context", text: "cited" });
    const sigs = await collectSignals(db);
    const sa = sigs.find((s) => s.id === a.id)!;
    const sb = sigs.find((s) => s.id === b.id)!;
    expect(sa).toMatchObject({ title: "A", year: "2020", degree: 1, reception: 1, isMilestone: true, corpusAxis: "award", org: "Google" });
    expect(sb).toMatchObject({ degree: 1, reception: 0, isMilestone: false, corpusAxis: null });
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/milestones/signals.test.ts`
Expected: FAIL — 모듈 없음

- [ ] **Step 3: 구현**

`src/milestones/types.ts`:

```ts
/** 이정표 평가의 논문별 입력 신호 (스펙 §4.3 2단계 입력). */
export type PaperSignal = {
  id: string;
  title: string;
  year: string | null;
  venue: string | null;
  org: string | null;
  corpusAxis: string | null;
  corpusReason: string | null;
  isMilestone: boolean;
  degree: number; // 엣지 수 (DB 내 위상)
  reception: number; // 인용 컨텍스트 수 (학문적 반향)
};

/** milestone_proposals.evidence의 두 형태 (스펙 §4.1). */
export type SignalEvidence = { degree: number; reception: number; nodeCount: number; corpusAxis?: string | null };
export type AddEvidence = { arxivId: string; title: string; year: number };
```

`src/milestones/signals.ts` (집계는 `src/graph/query.ts` loadGraph와 같은 방식 — 3개 병렬 쿼리):

```ts
import { sql } from "drizzle-orm";
import { papers, edges, paperReception } from "@/db/schema";
import type { Db } from "@/db/client";
import type { PaperSignal } from "./types";

export async function collectSignals(db: Db): Promise<PaperSignal[]> {
  const [paperRows, edgeRows, receptionRows] = await Promise.all([
    db
      .select({
        id: papers.id, title: papers.title, pub: papers.publicationDate, venue: papers.venue,
        org: papers.org, corpusAxis: papers.corpusAxis, corpusReason: papers.corpusReason,
        isMilestone: papers.isMilestone,
      })
      .from(papers),
    db.select({ srcId: edges.srcId, dstId: edges.dstId }).from(edges),
    db
      .select({ paperId: paperReception.paperId, n: sql<number>`count(*)::int` })
      .from(paperReception)
      .groupBy(paperReception.paperId),
  ]);
  const receptionMap = new Map(receptionRows.map((r) => [r.paperId, r.n]));
  const degreeMap = new Map<string, number>();
  for (const e of edgeRows) {
    degreeMap.set(e.srcId, (degreeMap.get(e.srcId) ?? 0) + 1);
    degreeMap.set(e.dstId, (degreeMap.get(e.dstId) ?? 0) + 1);
  }
  return paperRows.map((p) => ({
    id: p.id,
    title: p.title ?? "(제목 미상)",
    year: p.pub ? p.pub.slice(0, 4) : null,
    venue: p.venue,
    org: p.org,
    corpusAxis: p.corpusAxis,
    corpusReason: p.corpusReason,
    isMilestone: p.isMilestone,
    degree: degreeMap.get(p.id) ?? 0,
    reception: receptionMap.get(p.id) ?? 0,
  }));
}
```

`src/llm/index.ts` 전체 교체:

```ts
import { claudeProvider } from "./claude";
import { ollamaProvider } from "./ollama";
import type { LlmProvider } from "./types";

export type LlmTask = "qa" | "wiki" | "milestone";

const ENV_KEY: Record<LlmTask, string | undefined> = {
  qa: process.env.LLM_PROVIDER_QA,
  wiki: process.env.LLM_PROVIDER_WIKI,
  milestone: process.env.LLM_PROVIDER_MILESTONE,
};

export function getProvider(task: LlmTask): LlmProvider {
  // milestone 기본은 ollama(로컬 무료 배치, 스펙 §4.3) — qa/wiki 기본은 기존대로 claude
  const name = ENV_KEY[task] ?? (task === "milestone" ? "ollama" : "claude");
  if (name === "ollama") return ollamaProvider();
  if (name === "claude") return claudeProvider();
  throw new Error(`알 수 없는 LLM 프로바이더: ${name} (claude | ollama)`);
}

export type { CompleteRequest, CompleteResult, LlmProvider } from "./types";
```

`.env.example`에 한 줄 추가 (LLM_PROVIDER_WIKI 아래):

```
LLM_PROVIDER_MILESTONE=ollama   # 이정표 평가 판정 (claude | ollama)
```

- [ ] **Step 4: 테스트 통과 + tsc**

Run: `npx vitest run tests/milestones/signals.test.ts && npx tsc --noEmit`
Expected: PASS, tsc 클린

- [ ] **Step 5: Commit**

```bash
git add src/milestones/types.ts src/milestones/signals.ts src/llm/index.ts .env.example tests/milestones/signals.test.ts
git commit -m "feat: 이정표 평가 신호 수집 + LLM_PROVIDER_MILESTONE 라우팅"
```

---

### Task 2: 사전 필터 (순수 함수)

**Files:**
- Create: `src/milestones/prefilter.ts`
- Test: `tests/milestones/prefilter.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/milestones/prefilter.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { prefilter, type ProposalHistoryItem } from "@/milestones/prefilter";
import type { PaperSignal } from "@/milestones/types";

function sig(over: Partial<PaperSignal> & { id: string }): PaperSignal {
  return {
    title: over.id, year: "2020", venue: null, org: null, corpusAxis: null, corpusReason: null,
    isMilestone: false, degree: 0, reception: 0, ...over,
  };
}
function hist(over: Partial<ProposalHistoryItem>): ProposalHistoryItem {
  return { paperId: null, action: "promote", status: "rejected", evidence: {}, createdAt: new Date(), ...over };
}

describe("prefilter", () => {
  it("비이정표 신호 상위 15가 승격 후보가 된다 (상한 20)", () => {
    const signals = Array.from({ length: 30 }, (_, i) => sig({ id: `p${i}`, degree: 30 - i }));
    const { promote } = prefilter(signals, []);
    expect(promote.length).toBeLessThanOrEqual(20);
    expect(promote.map((s) => s.id)).toContain("p0"); // 최고 신호
    expect(promote.map((s) => s.id)).not.toContain("p29"); // 최저 신호
  });

  it("award/direction 논문은 상위 15 밖이어도 남는 슬롯(5)으로 보충된다", () => {
    const strong = Array.from({ length: 15 }, (_, i) => sig({ id: `s${i}`, degree: 100 - i }));
    const weakAward = sig({ id: "award-weak", degree: 1, corpusAxis: "award" });
    const weakImpact = sig({ id: "impact-weak", degree: 1, corpusAxis: "impact" });
    const { promote } = prefilter([...strong, weakAward, weakImpact], []);
    expect(promote.map((s) => s.id)).toContain("award-weak");
    expect(promote.map((s) => s.id)).not.toContain("impact-weak"); // impact는 보충 대상 아님
  });

  it("현 이정표 중 신호가 전체 중앙값 미만이면 강등 후보다", () => {
    const signals = [
      sig({ id: "m-weak", isMilestone: true, degree: 1 }),
      sig({ id: "m-strong", isMilestone: true, degree: 100 }),
      sig({ id: "a", degree: 50 }),
      sig({ id: "b", degree: 60 }),
      sig({ id: "c", degree: 70 }),
    ];
    const { demote } = prefilter(signals, []);
    expect(demote.map((s) => s.id)).toEqual(["m-weak"]);
  });

  it("pending 제안이 있는 논문은 같은 action 후보에서 제외된다", () => {
    const signals = [sig({ id: "p1", degree: 100 })];
    const history = [hist({ paperId: "p1", action: "promote", status: "pending" })];
    const { promote } = prefilter(signals, history);
    expect(promote).toHaveLength(0);
  });

  it("재제안 가드: 거절 시점 대비 승격은 +50% 증가해야 재후보가 된다", () => {
    const rejected = hist({
      paperId: "p1", action: "promote", status: "rejected",
      evidence: { degree: 10, reception: 10 }, // then = 20
    });
    // now = 25 → (25-20)/20 = 0.25 < 0.5 → 차단
    expect(prefilter([sig({ id: "p1", degree: 25 })], [rejected]).promote).toHaveLength(0);
    // now = 30 → (30-20)/20 = 0.5 → 통과
    expect(prefilter([sig({ id: "p1", degree: 30 })], [rejected]).promote).toHaveLength(1);
  });

  it("재제안 가드: 강등은 감소 방향으로 50% 변해야 한다", () => {
    const rejected = hist({
      paperId: "m1", action: "demote", status: "rejected",
      evidence: { degree: 20, reception: 0 }, // then = 20
    });
    const others = [sig({ id: "a", degree: 50 }), sig({ id: "b", degree: 60 }), sig({ id: "c", degree: 70 })];
    // now = 15 → (20-15)/20 = 0.25 → 차단 (중앙값 미만이어도)
    expect(prefilter([sig({ id: "m1", isMilestone: true, degree: 15 }), ...others], [rejected]).demote).toHaveLength(0);
    // now = 10 → (20-10)/20 = 0.5 → 통과
    expect(prefilter([sig({ id: "m1", isMilestone: true, degree: 10 }), ...others], [rejected]).demote).toHaveLength(1);
  });

  it("가장 최근 거절만 가드 기준이 된다", () => {
    const older = hist({ paperId: "p1", action: "promote", status: "rejected", evidence: { degree: 100, reception: 0 }, createdAt: new Date("2026-01-01") });
    const newer = hist({ paperId: "p1", action: "promote", status: "rejected", evidence: { degree: 10, reception: 0 }, createdAt: new Date("2026-06-01") });
    // newer 기준 then=10, now=15 → 0.5 → 통과 (older 기준이면 차단됐을 것)
    expect(prefilter([sig({ id: "p1", degree: 15 })], [older, newer]).promote).toHaveLength(1);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/milestones/prefilter.test.ts`
Expected: FAIL — 모듈 없음

- [ ] **Step 3: 구현**

`src/milestones/prefilter.ts`:

```ts
import type { PaperSignal } from "./types";

/** prefilter가 필요한 제안 이력의 최소 형태 (milestone_proposals 행의 부분집합). */
export type ProposalHistoryItem = {
  paperId: string | null;
  action: "promote" | "demote" | "add";
  status: "pending" | "approved" | "rejected";
  evidence: Record<string, unknown>;
  createdAt: Date;
};

export type PrefilterResult = { promote: PaperSignal[]; demote: PaperSignal[] };

// 스펙 §4.3 정제: 후보 상한 20 = 신호 상위 15 ∪ award/direction 상위 보충 5.
// (스펙 원문 "상위 15 + award/direction 전부"는 현 코퍼스에서 ~55편이 되어
//  같은 절의 num_ctx 32768 상한 원칙과 충돌 — 취지인 프롬프트 상한을 우선한다.)
const TOP_K = 15;
const PROMOTE_CAP = 20;

const strength = (s: { degree: number; reception: number }) => s.degree + s.reception;

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** 재제안 가드 (스펙 §4.2): 같은 논문·같은 action의 '가장 최근 거절' evidence 대비
 * 신호가 해당 방향(승격=증가, 강등=감소)으로 |Δ|/max(then,1) ≥ 0.5 변해야 재후보. */
function passesReproposalGuard(
  s: PaperSignal,
  action: "promote" | "demote",
  history: ProposalHistoryItem[],
): boolean {
  const lastRejected = history
    .filter((h) => h.paperId === s.id && h.action === action && h.status === "rejected")
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
  if (!lastRejected) return true;
  const then = Number(lastRejected.evidence.degree ?? 0) + Number(lastRejected.evidence.reception ?? 0);
  const now = strength(s);
  const delta = action === "promote" ? now - then : then - now;
  return delta / Math.max(then, 1) >= 0.5;
}

export function prefilter(signals: PaperSignal[], history: ProposalHistoryItem[]): PrefilterResult {
  const pending = new Set(
    history.filter((h) => h.status === "pending" && h.paperId).map((h) => `${h.paperId}:${h.action}`),
  );
  const eligible = (s: PaperSignal, action: "promote" | "demote") =>
    !pending.has(`${s.id}:${action}`) && passesReproposalGuard(s, action, history);

  // 승격: 비이정표 신호 상위 TOP_K, 남는 슬롯은 award/direction 중 신호 순으로 보충
  const nonMilestones = signals
    .filter((s) => !s.isMilestone && eligible(s, "promote"))
    .sort((a, b) => strength(b) - strength(a));
  const promote = nonMilestones.slice(0, TOP_K);
  const chosen = new Set(promote.map((s) => s.id));
  for (const s of nonMilestones) {
    if (promote.length >= PROMOTE_CAP) break;
    if (chosen.has(s.id)) continue;
    if (s.corpusAxis === "award" || s.corpusAxis === "direction") {
      promote.push(s);
      chosen.add(s.id);
    }
  }

  // 강등: 현 이정표 중 신호가 전체 중앙값 미만
  const med = median(signals.map(strength));
  const demote = signals.filter((s) => s.isMilestone && strength(s) < med && eligible(s, "demote"));

  return { promote, demote };
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npx vitest run tests/milestones/prefilter.test.ts`
Expected: PASS (7개)

- [ ] **Step 5: Commit**

```bash
git add src/milestones/prefilter.ts tests/milestones/prefilter.test.ts
git commit -m "feat: 이정표 사전 필터 — 후보 상한·중앙값 강등·재제안 가드(방향성)"
```

---

### Task 3: LLM 판정(judge)

**Files:**
- Create: `src/milestones/judge.ts`
- Test: `tests/milestones/judge.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/milestones/judge.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { judgeCandidates, parseDecisions } from "@/milestones/judge";
import type { PaperSignal } from "@/milestones/types";
import type { LlmProvider } from "@/llm/types";

function sig(over: Partial<PaperSignal> & { id: string }): PaperSignal {
  return {
    title: over.id, year: "2020", venue: null, org: null, corpusAxis: null, corpusReason: null,
    isMilestone: false, degree: 0, reception: 0, ...over,
  };
}
const mockProvider = (texts: string[]): LlmProvider => {
  let i = 0;
  return async () => ({ text: texts[Math.min(i++, texts.length - 1)], provider: "mock", model: "mock" });
};
const input = {
  promote: [sig({ id: "p1", degree: 9 })],
  demote: [sig({ id: "m1", isMilestone: true })],
  corpusTitles: ["A (2020)"],
  total: 10,
  milestoneCount: 1,
};

describe("parseDecisions", () => {
  const valid = { promoteIds: new Set(["p1"]), demoteIds: new Set(["m1"]) };

  it("promote/demote/add를 파싱하고 keep은 버린다", () => {
    const text = JSON.stringify({
      decisions: [
        { action: "promote", paperId: "p1", reason: "허브" },
        { action: "keep", paperId: "m1", reason: "유지" },
        { action: "add", arxivId: "2401.00001", title: "Missing Paper", reason: "누락" },
      ],
    });
    const out = parseDecisions(text, valid);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ action: "promote", paperId: "p1" });
    expect(out[1]).toMatchObject({ action: "add", arxivId: "2401.00001" });
  });

  it("후보 목록 밖 promote/demote는 무시한다 (LLM이 임의 논문을 못 건드리게)", () => {
    const text = JSON.stringify({ decisions: [{ action: "promote", paperId: "not-a-candidate", reason: "x" }] });
    expect(parseDecisions(text, valid)).toHaveLength(0);
  });

  it("형식이 틀린 arxivId의 add는 무시한다 (환각 ID 1차 차단)", () => {
    const text = JSON.stringify({ decisions: [{ action: "add", arxivId: "abc/123", title: "T", reason: "x" }] });
    expect(parseDecisions(text, valid)).toHaveLength(0);
  });

  it("add는 런당 3건으로 자른다", () => {
    const adds = Array.from({ length: 5 }, (_, i) => ({
      action: "add", arxivId: `2401.0000${i}`, title: `T${i}`, reason: "x",
    }));
    expect(parseDecisions(JSON.stringify({ decisions: adds }), valid).filter((d) => d.action === "add")).toHaveLength(3);
  });

  it("decisions 배열이 없으면 throw한다 (재시도 트리거)", () => {
    expect(() => parseDecisions(JSON.stringify({ foo: 1 }), valid)).toThrow();
  });
});

describe("judgeCandidates", () => {
  it("1차 출력이 불량이면 1회 재시도한다 (위키 검증+재시도 패턴)", async () => {
    const bad = "이건 JSON이 아님";
    const good = JSON.stringify({ decisions: [{ action: "promote", paperId: "p1", reason: "허브" }] });
    const out = await judgeCandidates(input, mockProvider([bad, good]));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ action: "promote", paperId: "p1" });
  });

  it("재시도도 실패하면 throw한다", async () => {
    await expect(judgeCandidates(input, mockProvider(["x", "y"]))).rejects.toThrow();
  });

  it("코드펜스로 감싼 JSON도 파싱한다", async () => {
    const fenced = "```json\n" + JSON.stringify({ decisions: [] }) + "\n```";
    expect(await judgeCandidates(input, mockProvider([fenced]))).toHaveLength(0);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/milestones/judge.test.ts`
Expected: FAIL — 모듈 없음

- [ ] **Step 3: 구현**

`src/milestones/judge.ts`:

```ts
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
  const parsed = JSON.parse(stripJsonFences(text));
  if (!Array.isArray(parsed?.decisions)) throw new Error("decisions 배열 없음");
  const out: JudgeDecision[] = [];
  let adds = 0;
  for (const d of parsed.decisions) {
    if (d?.action === "add") {
      if (typeof d.arxivId !== "string" || !/^\d{4}\.\d{4,5}$/.test(d.arxivId)) continue;
      if (typeof d.title !== "string" || !d.title.trim()) continue;
      if (adds >= MAX_ADD_PER_RUN) continue;
      adds++;
      out.push({ action: "add", arxivId: d.arxivId, title: d.title.trim(), reason: String(d.reason ?? "") });
    } else if (d?.action === "promote" || d?.action === "demote") {
      if (typeof d.paperId !== "string") continue;
      // 후보 밖 판정 무시 — LLM이 목록에 없는 논문을 건드릴 수 없다
      if (d.action === "promote" && !valid.promoteIds.has(d.paperId)) continue;
      if (d.action === "demote" && !valid.demoteIds.has(d.paperId)) continue;
      out.push({ action: d.action, paperId: d.paperId, reason: String(d.reason ?? "") });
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
    const req = attempt === 0 ? prompt : `${prompt}\n\n[이전 출력 오류: ${lastError} — 지정된 JSON 스키마로만 다시 답하라]`;
    const res = await provider({ prompt: req, format: JUDGE_FORMAT, maxTokens: 2000 });
    try {
      return parseDecisions(res.text, valid);
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
  }
  throw new Error(`이정표 판정 출력 검증 2회 실패: ${lastError}`);
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npx vitest run tests/milestones/judge.test.ts`
Expected: PASS (8개)

- [ ] **Step 5: Commit**

```bash
git add src/milestones/judge.ts tests/milestones/judge.test.ts
git commit -m "feat: 이정표 LLM 판정 — JSON 강제·후보 밖 차단·add 상한·1회 재시도"
```

---

### Task 4: arXiv 실재 확인 + 평가 오케스트레이터

**Files:**
- Create: `src/milestones/arxiv-check.ts`, `src/milestones/evaluate.ts`
- Modify: `src/db/schema.ts` (activityLog action enum 확장 — TS 힌트만)
- Test: `tests/milestones/evaluate.test.ts`

- [ ] **Step 1: schema.ts activityLog enum 확장**

`src/db/schema.ts`의 activityLog action:

```ts
  action: text("action", { enum: ["wiki_update", "graph_update", "embed"] }).notNull(),
```

→

```ts
  action: text("action", {
    enum: ["wiki_update", "graph_update", "embed", "milestone_propose", "milestone_decide"],
  }).notNull(),
```

Run: `npm run db:generate` → Expected: "No schema changes, nothing to migrate" (text enum은 TS 힌트). 파일이 생성되면 BLOCKED 보고.

- [ ] **Step 2: 실패하는 테스트 작성**

`tests/milestones/evaluate.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, milestoneProposals, evaluationRuns, activityLog } from "@/db/schema";
import { maybeRunEvaluation, resetStaleEvaluationRuns } from "@/milestones/evaluate";
import type { LlmProvider } from "@/llm/types";

const providerReturning = (obj: unknown): LlmProvider => async () => ({
  text: JSON.stringify(obj), provider: "mock", model: "mock",
});
const noAdds = providerReturning({ decisions: [] });

async function seedReady(db: Awaited<ReturnType<typeof createTestDb>>, n: number) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    const [p] = await db.insert(papers).values({ title: `P${i}`, status: "ready", publicationDate: "2020-01" }).returning();
    rows.push(p);
  }
  return rows;
}

describe("maybeRunEvaluation — 트리거", () => {
  it("ready가 기준 대비 +5 미만이면 실행하지 않는다", async () => {
    const db = await createTestDb();
    await seedReady(db, 4);
    expect(await maybeRunEvaluation(db, { provider: noAdds })).toBe(false);
    expect(await db.select().from(evaluationRuns)).toHaveLength(0);
  });

  it("ready +5면 auto 런을 만들어 실행하고 stats.readyCount를 기록한다", async () => {
    const db = await createTestDb();
    await seedReady(db, 5);
    expect(await maybeRunEvaluation(db, { provider: noAdds })).toBe(true);
    const [run] = await db.select().from(evaluationRuns);
    expect(run.trigger).toBe("auto");
    expect(run.status).toBe("done");
    expect((run.stats as { readyCount: number }).readyCount).toBe(5);
    expect(run.finishedAt).not.toBeNull();
  });

  it("마지막 done 런의 readyCount가 기준선이 된다", async () => {
    const db = await createTestDb();
    await seedReady(db, 5);
    await maybeRunEvaluation(db, { provider: noAdds }); // 기준선 5
    await seedReady(db, 4); // ready 9 → +4 < 5
    expect(await maybeRunEvaluation(db, { provider: noAdds })).toBe(false);
    await seedReady(db, 1); // ready 10 → +5
    expect(await maybeRunEvaluation(db, { provider: noAdds })).toBe(true);
  });

  it("pending 수동 런이 있으면 조건 무관하게 실행한다", async () => {
    const db = await createTestDb();
    await seedReady(db, 1);
    await db.insert(evaluationRuns).values({ trigger: "manual" });
    expect(await maybeRunEvaluation(db, { provider: noAdds })).toBe(true);
    const [run] = await db.select().from(evaluationRuns);
    expect(run.status).toBe("done");
  });

  it("running 런이 있으면 새로 실행하지 않는다", async () => {
    const db = await createTestDb();
    await seedReady(db, 10);
    await db.insert(evaluationRuns).values({ trigger: "manual", status: "running" });
    expect(await maybeRunEvaluation(db, { provider: noAdds })).toBe(false);
  });
});

describe("runEvaluation — 제안 생성", () => {
  it("promote 판정이 evidence 스냅숏과 함께 pending 제안이 된다", async () => {
    const db = await createTestDb();
    const rows = await seedReady(db, 5);
    const target = rows[0];
    const provider = providerReturning({
      decisions: [{ action: "promote", paperId: target.id, reason: "현대 LLM의 토대" }],
    });
    await maybeRunEvaluation(db, { provider });
    const [prop] = await db.select().from(milestoneProposals);
    expect(prop).toMatchObject({ paperId: target.id, action: "promote", status: "pending", llmReason: "현대 LLM의 토대" });
    expect(prop.evidence).toMatchObject({ degree: 0, reception: 0, nodeCount: 5 });
    const logs = await db.select().from(activityLog).where(eq(activityLog.action, "milestone_propose"));
    expect(logs).toHaveLength(1);
  });

  it("add 판정은 arXiv 실재+제목 대조를 통과해야 제안이 된다", async () => {
    const db = await createTestDb();
    await seedReady(db, 5);
    const provider = providerReturning({
      decisions: [
        { action: "add", arxivId: "1409.0473", title: "Neural Machine Translation by Jointly Learning to Align and Translate", reason: "어텐션 원조" },
        { action: "add", arxivId: "2401.99999", title: "Ghost Paper", reason: "환각" },
      ],
    });
    const fetchArxivMeta = async (id: string) =>
      id === "1409.0473"
        ? { title: "Neural Machine Translation by Jointly Learning to Align and Translate", year: 2014 }
        : null;
    await maybeRunEvaluation(db, { provider, fetchArxivMeta });
    const props = await db.select().from(milestoneProposals);
    expect(props).toHaveLength(1);
    expect(props[0].action).toBe("add");
    expect(props[0].paperId).toBeNull();
    expect(props[0].evidence).toMatchObject({ arxivId: "1409.0473", year: 2014 });
  });

  it("이미 DB에 있는 arxivId의 add는 만들지 않는다", async () => {
    const db = await createTestDb();
    await seedReady(db, 4);
    await db.insert(papers).values({ title: "Existing", status: "ready", arxivId: "1409.0473" });
    const provider = providerReturning({
      decisions: [{ action: "add", arxivId: "1409.0473", title: "Existing", reason: "중복" }],
    });
    const fetchArxivMeta = async () => ({ title: "Existing", year: 2014 });
    await maybeRunEvaluation(db, { provider, fetchArxivMeta });
    expect(await db.select().from(milestoneProposals)).toHaveLength(0);
  });

  it("LLM이 2회 연속 불량 출력이면 런이 failed가 되고 ingest는 영향 없다", async () => {
    const db = await createTestDb();
    await seedReady(db, 5);
    const badProvider: LlmProvider = async () => ({ text: "JSON 아님", provider: "mock", model: "mock" });
    expect(await maybeRunEvaluation(db, { provider: badProvider })).toBe(true);
    const [run] = await db.select().from(evaluationRuns);
    expect(run.status).toBe("failed");
    expect(await db.select().from(milestoneProposals)).toHaveLength(0);
  });
});

describe("resetStaleEvaluationRuns", () => {
  it("부팅 시 running 런은 크래시 잔재 — failed로 정리한다", async () => {
    const db = await createTestDb();
    await db.insert(evaluationRuns).values({ trigger: "auto", status: "running" });
    await resetStaleEvaluationRuns(db);
    const [run] = await db.select().from(evaluationRuns);
    expect(run.status).toBe("failed");
  });
});
```

- [ ] **Step 3: 실패 확인**

Run: `npx vitest run tests/milestones/evaluate.test.ts`
Expected: FAIL — 모듈 없음

- [ ] **Step 4: 구현**

`src/milestones/arxiv-check.ts`:

```ts
export type ArxivMeta = { title: string; year: number };

/** arXiv export API로 ID 실재와 제목을 확인한다. 미존재·오류·파싱 실패는 null (환각 ID 차단, 스펙 §4.3). */
export async function fetchArxivMeta(arxivId: string): Promise<ArxivMeta | null> {
  const res = await fetch(`http://export.arxiv.org/api/query?id_list=${arxivId}&max_results=1`, {
    headers: { "user-agent": "paper-wiki/1.0 (personal research tool)" },
  });
  if (!res.ok) return null;
  const xml = await res.text();
  const entry = xml.match(/<entry>([\s\S]*?)<\/entry>/)?.[1];
  if (!entry) return null; // 실존하지 않는 ID는 entry 없음
  const title = entry.match(/<title>([\s\S]*?)<\/title>/)?.[1]?.replace(/\s+/g, " ").trim();
  const published = entry.match(/<published>(\d{4})/)?.[1];
  if (!title || !published || title.toLowerCase() === "error") return null;
  return { title, year: Number(published) };
}

/** LLM이 말한 제목과 arXiv 실제 제목의 느슨한 대조 — 정규화 후 한쪽이 다른 쪽을 포함하면 통과. */
export function titleRoughlyMatches(a: string, b: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/\(.*?\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
  const na = norm(a);
  const nb = norm(b);
  return na.includes(nb) || nb.includes(na);
}
```

`src/milestones/evaluate.ts`:

```ts
import { eq, asc, desc, sql } from "drizzle-orm";
import { papers, milestoneProposals, evaluationRuns, activityLog } from "@/db/schema";
import type { Db } from "@/db/client";
import type { LlmProvider } from "@/llm/types";
import { collectSignals } from "./signals";
import { prefilter, type ProposalHistoryItem } from "./prefilter";
import { judgeCandidates } from "./judge";
import { fetchArxivMeta as realFetchArxivMeta, titleRoughlyMatches, type ArxivMeta } from "./arxiv-check";
import type { SignalEvidence, AddEvidence } from "./types";

export const AUTO_TRIGGER_DELTA = 5; // ready +5마다 자동 평가 (스펙 §4.3)

export type EvalDeps = {
  provider?: LlmProvider;
  fetchArxivMeta?: (arxivId: string) => Promise<ArxivMeta | null>;
};

/** 부팅 시 running 런은 크래시 잔재 — failed로 정리 (ingest의 resetStaleJobs와 같은 원리). */
export async function resetStaleEvaluationRuns(db: Db): Promise<void> {
  await db
    .update(evaluationRuns)
    .set({ status: "failed", finishedAt: new Date() })
    .where(eq(evaluationRuns.status, "running"));
}

async function readyCount(db: Db): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(papers)
    .where(eq(papers.status, "ready"));
  return row.n;
}

/** 워커 인터벌이 매 틱 호출한다. 실행했으면 true.
 * 우선순위: running 있으면 아무것도 안 함 → pending 수동 런 → auto 조건(+5). */
export async function maybeRunEvaluation(db: Db, deps: EvalDeps = {}): Promise<boolean> {
  const running = await db.select().from(evaluationRuns).where(eq(evaluationRuns.status, "running"));
  if (running.length > 0) return false;

  let [run] = await db
    .select()
    .from(evaluationRuns)
    .where(eq(evaluationRuns.status, "pending"))
    .orderBy(asc(evaluationRuns.createdAt))
    .limit(1);

  if (!run) {
    const ready = await readyCount(db);
    const [lastDone] = await db
      .select()
      .from(evaluationRuns)
      .where(eq(evaluationRuns.status, "done"))
      .orderBy(desc(evaluationRuns.finishedAt))
      .limit(1);
    const baseline = Number((lastDone?.stats as { readyCount?: number } | null)?.readyCount ?? 0);
    if (ready - baseline < AUTO_TRIGGER_DELTA) return false;
    [run] = await db.insert(evaluationRuns).values({ trigger: "auto" }).returning();
  }

  await runEvaluation(db, run.id, deps);
  return true;
}

export async function runEvaluation(db: Db, runId: string, deps: EvalDeps = {}): Promise<void> {
  await db.update(evaluationRuns).set({ status: "running" }).where(eq(evaluationRuns.id, runId));
  try {
    const signals = await collectSignals(db);
    const history = (await db.select().from(milestoneProposals)) as ProposalHistoryItem[] &
      (typeof milestoneProposals.$inferSelect)[];
    const { promote, demote } = prefilter(signals, history);

    const decisions = await judgeCandidates(
      {
        promote,
        demote,
        corpusTitles: signals.map((s) => `${s.title} (${s.year ?? "?"})`),
        total: signals.length,
        milestoneCount: signals.filter((s) => s.isMilestone).length,
      },
      deps.provider,
    );

    const fetchMeta = deps.fetchArxivMeta ?? realFetchArxivMeta;
    let created = 0;
    for (const d of decisions) {
      if (d.action === "add") {
        const meta = await fetchMeta(d.arxivId);
        if (!meta || !titleRoughlyMatches(meta.title, d.title)) continue; // 환각 ID·제목 불일치 차단
        const dup = await db.select().from(papers).where(eq(papers.arxivId, d.arxivId));
        if (dup.length > 0) continue;
        const pendingAdd = history.some(
          (h) => h.action === "add" && h.status === "pending" && (h.evidence as AddEvidence).arxivId === d.arxivId,
        );
        if (pendingAdd) continue;
        const evidence: AddEvidence = { arxivId: d.arxivId, title: meta.title, year: meta.year };
        await db.insert(milestoneProposals).values({ action: "add", llmReason: d.reason, evidence });
        created++;
      } else {
        const s = signals.find((x) => x.id === d.paperId);
        if (!s) continue;
        const evidence: SignalEvidence = {
          degree: s.degree, reception: s.reception, nodeCount: signals.length, corpusAxis: s.corpusAxis,
        };
        await db.insert(milestoneProposals).values({ paperId: d.paperId, action: d.action, llmReason: d.reason, evidence });
        created++;
      }
    }

    await db
      .update(evaluationRuns)
      .set({
        status: "done",
        finishedAt: new Date(),
        stats: { readyCount: await readyCount(db), candidates: promote.length + demote.length, proposals: created },
      })
      .where(eq(evaluationRuns.id, runId));
    if (created > 0) {
      await db.insert(activityLog).values({ action: "milestone_propose", detail: `이정표 제안 ${created}건 생성` });
    }
  } catch (e) {
    // 평가는 파이프라인 밖 — 실패해도 ingest에 영향 없다 (스펙 §7). 다음 트리거에서 자연 재시도.
    await db
      .update(evaluationRuns)
      .set({ status: "failed", finishedAt: new Date(), stats: { error: e instanceof Error ? e.message : String(e) } })
      .where(eq(evaluationRuns.id, runId));
  }
}
```

- [ ] **Step 5: 테스트 통과 + tsc + db:generate 무변화 확인**

Run: `npx vitest run tests/milestones/evaluate.test.ts && npx tsc --noEmit && npm run db:generate`
Expected: PASS (10개), tsc 클린, "No schema changes"

- [ ] **Step 6: Commit**

```bash
git add src/milestones/arxiv-check.ts src/milestones/evaluate.ts src/db/schema.ts tests/milestones/evaluate.test.ts
git commit -m "feat: 이정표 평가 오케스트레이터 — auto/manual 트리거·add 검증·런 라이프사이클"
```

---

### Task 5: 승인/거절(decideProposal) + API 라우트

**Files:**
- Create: `src/milestones/decide.ts`, `src/app/api/proposals/[id]/route.ts`, `src/app/api/milestones/evaluate/route.ts`
- Test: `tests/milestones/decide.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/milestones/decide.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, milestoneProposals, ingestJobs, activityLog } from "@/db/schema";
import { decideProposal } from "@/milestones/decide";

describe("decideProposal", () => {
  it("promote 승인 → isMilestone true + decidedAt + activity_log", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", status: "ready" }).returning();
    const [prop] = await db
      .insert(milestoneProposals)
      .values({ paperId: p.id, action: "promote", llmReason: "허브", evidence: { degree: 5, reception: 9, nodeCount: 20 } })
      .returning();
    await decideProposal(db, prop.id, "approved");
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.isMilestone).toBe(true);
    const [propAfter] = await db.select().from(milestoneProposals);
    expect(propAfter.status).toBe("approved");
    expect(propAfter.decidedAt).not.toBeNull();
    expect(await db.select().from(activityLog).where(eq(activityLog.action, "milestone_decide"))).toHaveLength(1);
  });

  it("demote 승인 → isMilestone false", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T", status: "ready", isMilestone: true }).returning();
    const [prop] = await db
      .insert(milestoneProposals)
      .values({ paperId: p.id, action: "demote", llmReason: "신호 하락", evidence: { degree: 0, reception: 0, nodeCount: 20 } })
      .returning();
    await decideProposal(db, prop.id, "approved");
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.isMilestone).toBe(false);
  });

  it("add 승인 → external 논문 insert + fetch_pdf 큐잉 (시드와 같은 경로)", async () => {
    const db = await createTestDb();
    const [prop] = await db
      .insert(milestoneProposals)
      .values({ action: "add", llmReason: "누락 논문", evidence: { arxivId: "1409.0473", title: "NMT by Jointly Learning", year: 2014 } })
      .returning();
    await decideProposal(db, prop.id, "approved");
    const [paper] = await db.select().from(papers);
    expect(paper).toMatchObject({ kind: "external", status: "processing", arxivId: "1409.0473", isMilestone: false });
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "fetch_pdf"));
    expect(jobs).toHaveLength(1);
    expect(jobs[0].paperId).toBe(paper.id);
  });

  it("add 승인 시 같은 arxivId가 이미 생겼으면 insert 없이 상태만 바꾼다 (경쟁 방어, 스펙 §7)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "Already", arxivId: "1409.0473" });
    const [prop] = await db
      .insert(milestoneProposals)
      .values({ action: "add", llmReason: "누락", evidence: { arxivId: "1409.0473", title: "Already", year: 2014 } })
      .returning();
    await decideProposal(db, prop.id, "approved");
    expect(await db.select().from(papers)).toHaveLength(1);
    expect(await db.select().from(ingestJobs)).toHaveLength(0);
    const [after] = await db.select().from(milestoneProposals);
    expect(after.status).toBe("approved");
  });

  it("거절은 기록만 남기고 논문을 건드리지 않는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    const [prop] = await db
      .insert(milestoneProposals)
      .values({ paperId: p.id, action: "promote", llmReason: "x", evidence: { degree: 1, reception: 1, nodeCount: 2 } })
      .returning();
    await decideProposal(db, prop.id, "rejected");
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.isMilestone).toBe(false);
    const [propAfter] = await db.select().from(milestoneProposals);
    expect(propAfter.status).toBe("rejected");
  });

  it("pending이 아닌 제안 처리와 없는 제안은 throw한다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    const [prop] = await db
      .insert(milestoneProposals)
      .values({ paperId: p.id, action: "promote", llmReason: "x", evidence: {}, status: "approved" })
      .returning();
    await expect(decideProposal(db, prop.id, "approved")).rejects.toThrow();
    await expect(decideProposal(db, "00000000-0000-0000-0000-000000000000", "approved")).rejects.toThrow();
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/milestones/decide.test.ts`
Expected: FAIL — 모듈 없음

- [ ] **Step 3: 구현**

`src/milestones/decide.ts`:

```ts
import { eq } from "drizzle-orm";
import { papers, milestoneProposals, ingestJobs, activityLog } from "@/db/schema";
import type { Db } from "@/db/client";
import type { AddEvidence } from "./types";

/** 제안 확정 — 승인만이 isMilestone을 바꾼다 (스펙 §4.2). 거절은 기록만. */
export async function decideProposal(db: Db, proposalId: string, decision: "approved" | "rejected"): Promise<void> {
  const [prop] = await db.select().from(milestoneProposals).where(eq(milestoneProposals.id, proposalId));
  if (!prop) throw new Error(`제안 ${proposalId} 없음`);
  if (prop.status !== "pending") throw new Error(`이미 처리된 제안 (${prop.status})`);

  if (decision === "approved") {
    if (prop.action === "promote" || prop.action === "demote") {
      if (!prop.paperId) throw new Error("promote/demote 제안에 paperId가 없다");
      await db.update(papers).set({ isMilestone: prop.action === "promote" }).where(eq(papers.id, prop.paperId));
    } else {
      // add: 시드와 같은 경로 — external insert + fetch_pdf. 승인 시점 중복이면 no-op (스펙 §7).
      const ev = prop.evidence as AddEvidence;
      const dup = await db.select().from(papers).where(eq(papers.arxivId, ev.arxivId));
      if (dup.length === 0) {
        const [inserted] = await db
          .insert(papers)
          .values({ kind: "external", status: "processing", title: ev.title, arxivId: ev.arxivId, publicationDate: String(ev.year) })
          .returning();
        await db.insert(ingestJobs).values({ paperId: inserted.id, step: "fetch_pdf" });
      }
    }
  }

  await db
    .update(milestoneProposals)
    .set({ status: decision, decidedAt: new Date() })
    .where(eq(milestoneProposals.id, proposalId));
  await db.insert(activityLog).values({
    action: "milestone_decide",
    detail: `${prop.action} ${decision === "approved" ? "승인" : "거절"}: ${prop.llmReason.slice(0, 80)}`,
    paperId: prop.paperId,
  });
}
```

`src/app/api/proposals/[id]/route.ts`:

```ts
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { decideProposal } from "@/milestones/decide";

export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const body = (await req.json().catch(() => null)) as { decision?: string } | null;
  if (body?.decision !== "approve" && body?.decision !== "reject") {
    return NextResponse.json({ error: "decision은 approve|reject" }, { status: 400 });
  }
  try {
    await decideProposal(db, id, body.decision === "approve" ? "approved" : "rejected");
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 409 });
  }
}
```

`src/app/api/milestones/evaluate/route.ts`:

```ts
import { NextResponse } from "next/server";
import { or, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { evaluationRuns } from "@/db/schema";

/** 수동 재평가 요청 — 런만 큐잉하고 워커가 소화한다 (LLM 배치를 요청 안에서 돌리지 않음, 스펙 §4.3). */
export async function POST() {
  const active = await db
    .select()
    .from(evaluationRuns)
    .where(or(eq(evaluationRuns.status, "pending"), eq(evaluationRuns.status, "running")));
  if (active.length > 0) {
    return NextResponse.json({ error: "이미 평가가 진행/대기 중" }, { status: 409 });
  }
  await db.insert(evaluationRuns).values({ trigger: "manual" });
  return NextResponse.json({ ok: true }, { status: 202 });
}
```

- [ ] **Step 4: 테스트 통과 + tsc**

Run: `npx vitest run tests/milestones/decide.test.ts && npx tsc --noEmit`
Expected: PASS (6개), tsc 클린

- [ ] **Step 5: Commit**

```bash
git add src/milestones/decide.ts "src/app/api/proposals/[id]/route.ts" src/app/api/milestones/evaluate/route.ts tests/milestones/decide.test.ts
git commit -m "feat: 제안 승인/거절 — isMilestone 반영·add 수집·경쟁 방어 + API 라우트"
```

---

### Task 6: 워커 통합 + /milestones 인박스 UI + 라이브러리 ★·배지

**Files:**
- Modify: `src/instrumentation.ts`, `src/app/page.tsx`
- Create: `src/app/milestones/page.tsx`, `src/app/milestones/controls.tsx`

- [ ] **Step 1: instrumentation.ts 워커 통합**

현재 워커 루프:

```ts
    const { db } = await import("@/db/client");
    const { runNextJob, resetStaleJobs } = await import("@/ingest/queue");
    const { cleanupLegacyMilestones } = await import("@/corpus/cleanup");
    const { seedCorpus } = await import("@/corpus/seed");
    // 부팅 시드 실패 시 fail-fast(앱 기동 중단)가 의도 — try/catch로 삼키면 정리/시드 없이 뜬다.
    await cleanupLegacyMilestones(db);
    await seedCorpus(db);
    await resetStaleJobs(db);
    let running = false;
    setInterval(async () => {
      if (running) return;
      running = true;
      try {
        while (await runNextJob(db)) {
          /* drain */
        }
      } catch (e) {
        console.error("[worker]", e);
      } finally {
        running = false;
      }
    }, 2000);
```

수정 — import 2개 추가, 부팅 정리 1줄 추가, drain 뒤 평가 체크 1줄 추가:

```ts
    const { db } = await import("@/db/client");
    const { runNextJob, resetStaleJobs } = await import("@/ingest/queue");
    const { cleanupLegacyMilestones } = await import("@/corpus/cleanup");
    const { seedCorpus } = await import("@/corpus/seed");
    const { maybeRunEvaluation, resetStaleEvaluationRuns } = await import("@/milestones/evaluate");
    // 부팅 시드 실패 시 fail-fast(앱 기동 중단)가 의도 — try/catch로 삼키면 정리/시드 없이 뜬다.
    await cleanupLegacyMilestones(db);
    await seedCorpus(db);
    await resetStaleJobs(db);
    await resetStaleEvaluationRuns(db); // 크래시로 남은 running 평가 런 정리
    let running = false;
    setInterval(async () => {
      if (running) return;
      running = true;
      try {
        while (await runNextJob(db)) {
          /* drain */
        }
        // ingest가 조용할 때 평가 런 소화 — 파이프라인 밖이라 실패해도 ingest 무영향 (스펙 §7)
        await maybeRunEvaluation(db);
      } catch (e) {
        console.error("[worker]", e);
      } finally {
        running = false;
      }
    }, 2000);
```

- [ ] **Step 2: /milestones 페이지 (서버 컴포넌트)**

`src/app/milestones/page.tsx`:

```tsx
import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { milestoneProposals, evaluationRuns, papers } from "@/db/schema";
import { Controls, DecideButtons } from "./controls";

export const dynamic = "force-dynamic";

const ACTION_LABEL: Record<string, string> = { promote: "승격", demote: "강등", add: "신규 수집" };
const RUN_LABEL: Record<string, string> = { pending: "대기 중", running: "평가 중…", done: "완료", failed: "실패" };

export default async function MilestonesPage() {
  const proposals = await db.select().from(milestoneProposals).orderBy(desc(milestoneProposals.createdAt));
  const pending = proposals.filter((p) => p.status === "pending");
  const decided = proposals.filter((p) => p.status !== "pending").slice(0, 20);
  const [lastRun] = await db.select().from(evaluationRuns).orderBy(desc(evaluationRuns.createdAt)).limit(1);
  const paperIds = proposals.map((p) => p.paperId).filter((x): x is string => x !== null);
  const paperRows = paperIds.length
    ? await db.select({ id: papers.id, title: papers.title }).from(papers)
    : [];
  const titleOf = (id: string | null) => paperRows.find((r) => r.id === id)?.title ?? null;

  const evidenceSummary = (p: (typeof proposals)[number]) => {
    const ev = p.evidence as Record<string, unknown>;
    if (p.action === "add") return `arXiv ${ev.arxivId} · ${ev.year}`;
    return `연결 ${ev.degree ?? 0} · 반향 ${ev.reception ?? 0} (전체 ${ev.nodeCount ?? "?"}편 시점)`;
  };

  return (
    <main style={{ maxWidth: 760, margin: "0 auto", padding: "1rem" }}>
      <Link href="/" style={{ fontSize: 13 }}>← 라이브러리</Link>
      <h1>이정표 제안</h1>
      <Controls
        runActive={lastRun?.status === "pending" || lastRun?.status === "running"}
        lastRunLabel={
          lastRun
            ? `마지막 평가: ${RUN_LABEL[lastRun.status]} (${(lastRun.finishedAt ?? lastRun.createdAt).toISOString().slice(0, 16).replace("T", " ")})`
            : "아직 평가 이력이 없습니다"
        }
      />
      <h2 style={{ fontSize: 17 }}>대기 중 ({pending.length})</h2>
      {pending.length === 0 && <p style={{ color: "#777" }}>대기 중인 제안이 없습니다.</p>}
      {pending.map((p) => (
        <article key={p.id} style={{ border: "1px solid #ddd", borderRadius: 8, padding: "0.75rem", marginBottom: "0.5rem" }}>
          <strong>[{ACTION_LABEL[p.action]}]</strong>{" "}
          {p.paperId ? (
            <Link href={`/papers/${p.paperId}`}>{titleOf(p.paperId) ?? p.paperId}</Link>
          ) : (
            <span>{String((p.evidence as Record<string, unknown>).title ?? "")}</span>
          )}
          <div style={{ fontSize: 13, color: "#555", margin: "4px 0" }}>{p.llmReason}</div>
          <div style={{ fontSize: 12, color: "#999" }}>{evidenceSummary(p)}</div>
          <DecideButtons proposalId={p.id} />
        </article>
      ))}
      <h2 style={{ fontSize: 17, marginTop: "1.5rem" }}>처리 이력 (최근 20)</h2>
      {decided.map((p) => (
        <div key={p.id} style={{ fontSize: 13, color: "#666", padding: "4px 0", borderBottom: "1px solid #eee" }}>
          {p.status === "approved" ? "✅" : "❌"} [{ACTION_LABEL[p.action]}] {titleOf(p.paperId) ?? String((p.evidence as Record<string, unknown>).title ?? "")} — {p.llmReason}
        </div>
      ))}
    </main>
  );
}
```

- [ ] **Step 3: 클라이언트 컨트롤**

`src/app/milestones/controls.tsx`:

```tsx
"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/** [지금 재평가] 버튼 + 런 진행 중 3초 폴링 (router.refresh — 서버 컴포넌트 재조회). */
export function Controls({ runActive, lastRunLabel }: { runActive: boolean; lastRunLabel: string }) {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (!runActive) return;
    const t = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(t);
  }, [runActive, router]);
  return (
    <p style={{ fontSize: 13 }}>
      <button
        disabled={runActive}
        onClick={async () => {
          const res = await fetch("/api/milestones/evaluate", { method: "POST" });
          setMsg(res.ok ? "평가를 큐에 넣었습니다 — 워커가 곧 실행합니다." : (await res.json()).error);
          router.refresh();
        }}
      >
        {runActive ? "평가 진행 중…" : "지금 재평가"}
      </button>
      <span style={{ marginLeft: 8, color: "#777" }}>{msg ?? lastRunLabel}</span>
    </p>
  );
}

export function DecideButtons({ proposalId }: { proposalId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const decide = async (decision: "approve" | "reject") => {
    setBusy(true);
    await fetch(`/api/proposals/${proposalId}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision }),
    });
    router.refresh();
  };
  return (
    <div style={{ marginTop: 6 }}>
      <button disabled={busy} onClick={() => decide("approve")}>승인</button>
      <button disabled={busy} onClick={() => decide("reject")} style={{ marginLeft: 6 }}>거절</button>
    </div>
  );
}
```

- [ ] **Step 4: 라이브러리 ★·헤더 배지**

`src/app/page.tsx` 수정:

(a) import에 추가: `import { milestoneProposals } from "@/db/schema";` 와 `import { eq as eqOp } from "drizzle-orm";` — 이미 eq를 import하므로 실제로는 기존 import 재사용:

```ts
import { desc, eq, asc } from "drizzle-orm";
import { papers, paperAuthors, authors, milestoneProposals } from "@/db/schema";
```

(b) Home 함수 상단 rows 조회 아래에:

```ts
  const pendingProposals = await db
    .select({ id: milestoneProposals.id })
    .from(milestoneProposals)
    .where(eq(milestoneProposals.status, "pending"));
```

(c) 헤더 내비게이션(타임라인 링크 뒤)에:

```tsx
        <Link href="/milestones" style={{ marginLeft: 12 }}>
          이정표 제안{pendingProposals.length > 0 ? ` (${pendingProposals.length})` : ""} →
        </Link>
```

(d) 논문 카드 제목에 ★ — `<strong>{p.title ?? "(제목 인식 중)"}</strong>` 를:

```tsx
              <strong>
                {p.isMilestone && <span style={{ color: "#f39c12" }}>★ </span>}
                {p.title ?? "(제목 인식 중)"}
              </strong>
```

- [ ] **Step 5: tsc + 전체 테스트**

Run: `npx tsc --noEmit && npm test`
Expected: tsc 클린, 전체 PASS (기존 188 + milestones 신규 ~31)

- [ ] **Step 6: Commit**

```bash
git add src/instrumentation.ts src/app/page.tsx src/app/milestones/
git commit -m "feat: 평가 런 워커 통합 + /milestones 인박스 + 라이브러리 ★·배지"
```

---

### Task 7: 병합 + 첫 평가 런 E2E (운영 — 메인 세션)

**Files:** 코드 변경 없음

- [ ] **Step 1: 최종 통합 리뷰** — superpowers:requesting-code-review 절차로 브랜치 전체(base: master 분기점) 리뷰. Critical/Important 있으면 수정 후 재리뷰.

- [ ] **Step 2: master 병합** — superpowers:finishing-a-development-branch 절차. **주의: 코퍼스 인제스트가 진행 중이면 재기동 타이밍을 사용자와 조율** — 재기동은 안전(잡은 DB에, seed·cleanup idempotent, resetStaleJobs가 running 잡 복구)하지만 처리 중이던 잡 1개가 재시작된다.

- [ ] **Step 3: 재기동 + 첫 평가 확인** — `.next` 삭제 후 dev 기동. ready 논문이 이미 5편+ 늘었으므로 auto 런이 곧 돈다. 확인:

```bash
docker exec ah-db-1 psql -U paperwiki -d paperwiki -c "select trigger, status, stats from evaluation_runs order by created_at desc limit 3;" -c "select action, status, llm_reason from milestone_proposals order by created_at desc limit 25;"
```

Expected: auto 런 done, pending 제안 다수(promote 위주). http://localhost:3000/milestones 에서 제안 검토·승인 → 그래프·타임라인에 금테·금점 등장 확인.

- [ ] **Step 4: 문서 갱신** — ROADMAP.md에 플랜 B 완료 표시, 남은 백로그(§10 시간축 그래프+온톨로지 등) 정리 후 커밋.

---

## 셀프 리뷰 결과 (작성 시 반영 완료)

- **스펙 커버리지**: §4.1(테이블 — 0005 기존), §4.2(승인/거절/중복 방지/재제안 가드 → Task 2·5), §4.3(트리거·2단계 평가·add 검증·상한 → Task 2·3·4), §5(인박스·배지·★ → Task 6; 그래프·타임라인 금색은 플랜 A에서 완료), §6(테스트 각 태스크), §7(런 failed 격리 → Task 4, add 경쟁 방어 → Task 5). 갭: §5의 "이정표 비율 10~20% 지침"은 프롬프트에 반영(Task 3).
- **§4.3 후보 정의 정제**를 플랜 헤더와 prefilter 주석에 명시 — 스펙 원문과 다른 지점은 이 하나뿐.
- **타입 일관성**: PaperSignal(Task 1) ↔ prefilter/judge/evaluate 사용 일치, ProposalHistoryItem(Task 2) ↔ evaluate 전달 일치, AddEvidence/SignalEvidence(Task 1) ↔ evaluate/decide 캐스트 일치, decideProposal(Task 5) 시그니처 ↔ route 사용 일치 확인.
- **플레이스홀더 스캔**: TBD/TODO/"적절히" 없음. 모든 코드 스텝에 전체 코드 수록.
