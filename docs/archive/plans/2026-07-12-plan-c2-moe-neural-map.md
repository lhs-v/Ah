# 플랜 C-2 — 중복 해소 + MoE 신경망 지도 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 중복 논문을 병합·재발 차단한 뒤, 그래프를 "MoE 신경망 지도"(시간축×분야 레인, 뉴런 스킨, 시냅스 발화, 신생 글로우, 검색 디밍)로 재구성하고 타임라인 화면을 흡수한다.

**Architecture:** 스펙 `docs/superpowers/specs/2026-07-11-graph2-moe-neural-map-design.md` §1·§4~§6·§6.5·§9·§10 (+2026-07-12 보정: 엣지 예산·레인 승격 규칙·신생 글로우 lastVisit·prefilter 쿼터·기타 레인 추정). 순수 로직(시간 스케일·레인·밴드·디밍 BFS·발화 경로)은 `src/graph/view2.ts`·`lanes.ts`에 두고 테스트하며, 캔버스 클라이언트는 그것을 소비만 한다. 데이터는 `loadGraph2`(개념 승격·레인 추정·cites 방향 도출) + `/api/graph`(모바일 대비 JSON 분리).

**Tech Stack:** react-force-graph-2d(기존) / d3-force-3d forceCollide(기존) / Canvas 2D / PGlite 테스트

**브랜치:** `feature/plan-c2-moe-map` (master에서 분기)

**결정 명시 — 0007 유니크 인덱스 보류:** metadata 병합 승격(Task 2)으로 중복 유입의 마지막 경로가 닫힌다(시드·add 승인은 기존에 arxivId 사전 확인). DB partial unique는 테스트에서 병합 로직 검증을 불가능하게 만들어(중복 행 생성 불가) 마찰 대비 이득이 없어 보류 — 단일 프로세스라 레이스 최악 결과도 "중복 1건"이고 그건 부팅 dedupe가 치유한다. ROADMAP의 "근본책은 arxivId partial unique" 문구는 Task 8에서 "근본책은 metadata 병합 승격(적용됨), 인덱스는 다중 프로세스 전환 시"로 갱신.

**주의(이 코드베이스의 함정):**
- drizzle text enum은 TS 힌트 — 이 플랜엔 마이그레이션이 **없다**. `npm run db:generate`가 파일을 만들면 BLOCKED.
- **커밋에는 코드와 함께 변경된 drizzle/meta도 포함**(0006 누락 사고 재발 방지 — 이 플랜은 스키마 무변경이라 meta 변화 자체가 없어야 정상).
- 각 스텝 "마지막 문장 = 다음 잡 enqueue" 불변식. dynamic(ssr:false) 컴포넌트는 첫 effect 때 ref가 null(fgReady 패턴 기존 코드 참조).
- 커밋: 한국어 conventional + `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>` 트레일러.

---

### Task 1: 중복 병합 — mergePaperPair + 부팅 dedupe

**Files:**
- Create: `src/corpus/dedupe.ts`
- Modify: `src/instrumentation.ts`
- Test: `tests/corpus/dedupe.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/corpus/dedupe.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import {
  papers, highlights, wikiPages, wikiLinks, milestoneProposals, edges, paperReferences, activityLog,
} from "@/db/schema";
import { mergePaperPair, dedupeByArxivId } from "@/corpus/dedupe";

describe("mergePaperPair", () => {
  it("highlights는 승자로 이관되고 패자 위키·엣지·참고문헌은 정리된다", async () => {
    const db = await createTestDb();
    const [winner] = await db.insert(papers).values({ title: "W", fullText: "본문" }).returning();
    const [loser] = await db.insert(papers).values({ title: "L" }).returning();
    const [third] = await db.insert(papers).values({ title: "T" }).returning();
    await db.insert(highlights).values({ paperId: loser.id, page: 1, position: {}, selectedText: "주석" });
    await db.insert(wikiPages).values({ slug: "paper-l", type: "paper", title: "L", content: "x", paperId: loser.id, history: [] });
    await db.insert(wikiLinks).values({ fromSlug: "paper-l", toSlug: "transformer" });
    const pair: [string, string] = loser.id <= third.id ? [loser.id, third.id] : [third.id, loser.id];
    await db.insert(edges).values({ srcId: pair[0], dstId: pair[1], type: "semantic", weight: 70 });
    await db.insert(paperReferences).values({ paperId: loser.id, citedArxivId: "1706.03762" });

    await mergePaperPair(db, winner.id, loser.id);

    expect(await db.select().from(papers).where(eq(papers.id, loser.id))).toHaveLength(0);
    const [hl] = await db.select().from(highlights);
    expect(hl.paperId).toBe(winner.id); // 사용자 주석 보존
    expect(await db.select().from(wikiPages)).toHaveLength(0);
    expect(await db.select().from(wikiLinks)).toHaveLength(0);
    expect(await db.select().from(paperReferences)).toHaveLength(0); // cascade
    const logs = await db.select().from(activityLog);
    expect(logs.some((l) => l.detail.includes("중복 병합"))).toBe(true);
  });

  it("승자의 빈 필드를 패자 것으로 보강하고 이정표 지위는 OR로 합친다", async () => {
    const db = await createTestDb();
    const [winner] = await db.insert(papers).values({ title: "W", corpusAxis: "award" }).returning();
    const [loser] = await db
      .insert(papers)
      .values({ title: "L", fullText: "패자 본문", pdfPath: "/tmp/l.pdf", s2Id: "s2-l", isMilestone: true })
      .returning();
    await mergePaperPair(db, winner.id, loser.id);
    const [after] = await db.select().from(papers).where(eq(papers.id, winner.id));
    expect(after.fullText).toBe("패자 본문");
    expect(after.pdfPath).toBe("/tmp/l.pdf");
    expect(after.s2Id).toBe("s2-l");
    expect(after.isMilestone).toBe(true);
    expect(after.corpusAxis).toBe("award"); // 승자 것 유지
  });

  it("패자의 pending 제안은 승자에 같은 액션 pending이 없으면 repoint된다", async () => {
    const db = await createTestDb();
    const [winner] = await db.insert(papers).values({ title: "W" }).returning();
    const [loser] = await db.insert(papers).values({ title: "L" }).returning();
    await db.insert(milestoneProposals).values({ paperId: loser.id, action: "promote", llmReason: "r", evidence: {} });
    await mergePaperPair(db, winner.id, loser.id);
    const props = await db.select().from(milestoneProposals);
    expect(props).toHaveLength(1);
    expect(props[0].paperId).toBe(winner.id);
  });

  it("승자에 같은 액션 pending이 이미 있으면 패자 제안은 cascade로 사라진다", async () => {
    const db = await createTestDb();
    const [winner] = await db.insert(papers).values({ title: "W" }).returning();
    const [loser] = await db.insert(papers).values({ title: "L" }).returning();
    await db.insert(milestoneProposals).values([
      { paperId: winner.id, action: "promote", llmReason: "w", evidence: {} },
      { paperId: loser.id, action: "promote", llmReason: "l", evidence: {} },
    ]);
    await mergePaperPair(db, winner.id, loser.id);
    const props = await db.select().from(milestoneProposals);
    expect(props).toHaveLength(1);
    expect(props[0].llmReason).toBe("w");
  });
});

describe("dedupeByArxivId", () => {
  it("같은 arxivId 그룹을 corpusAxis>fullText>연장자 규칙으로 병합한다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A-corpus", arxivId: "2005.14165", corpusAxis: "award" }).returning();
    await db.insert(papers).values({ title: "A-dup", arxivId: "2005.14165", fullText: "x" });
    await db.insert(papers).values({ title: "B", arxivId: "1706.03762" }); // 단독 — 무접촉
    const merged = await dedupeByArxivId(db);
    expect(merged).toBe(1);
    const rows = await db.select().from(papers);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.arxivId === "2005.14165")!.id).toBe(a.id); // corpusAxis 보유가 승자
  });

  it("중복이 없으면 no-op (부팅 idempotent)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "A", arxivId: "2005.14165" });
    expect(await dedupeByArxivId(db)).toBe(0);
    expect(await dedupeByArxivId(db)).toBe(0);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/corpus/dedupe.test.ts`
Expected: FAIL — 모듈 없음

- [ ] **Step 3: dedupe.ts 작성**

`src/corpus/dedupe.ts`:

```ts
import { eq, and, isNotNull, inArray } from "drizzle-orm";
import { papers, highlights, wikiPages, wikiLinks, milestoneProposals, activityLog } from "@/db/schema";
import type { Db } from "@/db/client";
import { rebuildEdgesForPaper } from "@/graph/edges";

/** 패자의 자식을 승자로 이관하고 패자를 삭제한다 (그래프 2.0 선행 — 유령 쌍둥이 노드 제거).
 * 승자·패자 선정은 호출자 몫(테스트 용이성). highlights는 repoint(사용자 주석 보존),
 * 패자 위키 paper 페이지·링크는 삭제, pending 제안은 충돌 없으면 repoint,
 * edges·jobs·reception·references·embeddings는 papers cascade. 크래시 반쪽 방지 — 트랜잭션. */
export async function mergePaperPair(db: Db, winnerId: string, loserId: string): Promise<void> {
  if (winnerId === loserId) throw new Error("winner와 loser가 같다");
  await db.transaction(async (tx) => {
    const [winner] = await tx.select().from(papers).where(eq(papers.id, winnerId));
    const [loser] = await tx.select().from(papers).where(eq(papers.id, loserId));
    if (!winner || !loser) throw new Error("병합 대상 논문 없음");

    await tx.update(highlights).set({ paperId: winnerId }).where(eq(highlights.paperId, loserId));

    const loserPages = await tx
      .select({ slug: wikiPages.slug })
      .from(wikiPages)
      .where(and(eq(wikiPages.paperId, loserId), eq(wikiPages.type, "paper")));
    const slugs = loserPages.map((p) => p.slug);
    if (slugs.length > 0) {
      await tx.delete(wikiLinks).where(inArray(wikiLinks.fromSlug, slugs));
      await tx.delete(wikiLinks).where(inArray(wikiLinks.toSlug, slugs));
      await tx.delete(wikiPages).where(and(eq(wikiPages.paperId, loserId), eq(wikiPages.type, "paper")));
    }

    // pending 제안: 승자에 같은 액션 pending이 없을 때만 repoint (pending 중복 방지 규칙 유지)
    const loserProps = await tx.select().from(milestoneProposals).where(eq(milestoneProposals.paperId, loserId));
    for (const p of loserProps) {
      if (p.status !== "pending") continue; // 이력은 cascade로 정리(패자 이력의 재제안 가드는 승자 신호와 무관)
      const clash = await tx
        .select({ id: milestoneProposals.id })
        .from(milestoneProposals)
        .where(
          and(
            eq(milestoneProposals.paperId, winnerId),
            eq(milestoneProposals.action, p.action),
            eq(milestoneProposals.status, "pending"),
          ),
        );
      if (clash.length === 0) {
        await tx.update(milestoneProposals).set({ paperId: winnerId }).where(eq(milestoneProposals.id, p.id));
      }
    }

    // 승자 빈 필드 보강 — 패자가 가진 것만. 이정표 지위는 OR(한쪽이라도 이정표면 유지)
    await tx
      .update(papers)
      .set({
        pdfPath: winner.pdfPath ?? loser.pdfPath,
        fullText: winner.fullText ?? loser.fullText,
        firstPage: winner.firstPage ?? loser.firstPage,
        pages: winner.pages ?? loser.pages,
        abstract: winner.abstract ?? loser.abstract,
        s2Id: winner.s2Id ?? loser.s2Id,
        isMilestone: winner.isMilestone || loser.isMilestone,
      })
      .where(eq(papers.id, winnerId));

    await tx.delete(papers).where(eq(papers.id, loserId));
    await tx.insert(activityLog).values({
      action: "graph_update",
      detail: `중복 병합: ${loser.title ?? loserId} → ${winner.title ?? winnerId}`,
      paperId: winnerId,
    });
  });
  await rebuildEdgesForPaper(db, winnerId);
}

/** arxivId 중복 그룹 탐지 → 승자 규칙(corpusAxis > fullText > 연장자)으로 병합. 부팅 idempotent.
 * 재발 방지는 metadata 병합 승격(steps.ts)이 담당 — 이 함수는 과거 유입분의 치유용. */
export async function dedupeByArxivId(db: Db): Promise<number> {
  const rows = await db.select().from(papers).where(isNotNull(papers.arxivId));
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const arr = groups.get(r.arxivId!) ?? [];
    arr.push(r);
    groups.set(r.arxivId!, arr);
  }
  let merged = 0;
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const score = (p: (typeof rows)[number]) => (p.corpusAxis ? 4 : 0) + (p.fullText ? 2 : 0);
    const sorted = [...group].sort(
      (a, b) => score(b) - score(a) || a.createdAt.getTime() - b.createdAt.getTime(),
    );
    for (const loser of sorted.slice(1)) {
      await mergePaperPair(db, sorted[0].id, loser.id);
      merged++;
    }
  }
  if (merged > 0) console.log(`[dedupe] 중복 논문 ${merged}건 병합`);
  return merged;
}
```

- [ ] **Step 4: instrumentation 연결**

`src/instrumentation.ts` — `await cleanupLegacyMilestones(db);` 다음, `await seedCorpus(db);` **앞**에 (seedCorpus의 existing[0] 백필이 엉뚱한 행에 붙는 것을 dedupe가 선행 차단):

```ts
    const { dedupeByArxivId } = await import("@/corpus/dedupe");
    await dedupeByArxivId(db); // 중복 병합 — seedCorpus 백필 전에 실행해야 승자에게 메타가 붙는다
```

- [ ] **Step 5: 테스트 + tsc**

Run: `npx vitest run tests/corpus && npx tsc --noEmit`
Expected: PASS(기존 corpus 테스트 포함), tsc 클린

- [ ] **Step 6: Commit**

```bash
git add src/corpus/dedupe.ts src/instrumentation.ts tests/corpus/dedupe.test.ts
git commit -m "feat: arxivId 중복 병합 — highlights 보존·제안 repoint·부팅 dedupe"
```

---

### Task 2: metadata 병합 승격 (TODO(dup) 해소)

**Files:**
- Modify: `src/ingest/steps.ts` (metadata 스텝)
- Test: `tests/ingest/metadata-dedup.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/ingest/metadata-dedup.test.ts`:

```ts
import { describe, it, expect, vi } from "vitest";
import os from "node:os";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs, highlights } from "@/db/schema";
import { makeSteps } from "@/ingest/steps";
import type { PaperMeta } from "@/ingest/semantic-scholar";

const META: PaperMeta = {
  s2Id: "s2-tr", title: "Attention Is All You Need", abstract: "a", venue: "NeurIPS",
  publicationDate: "2017-06-12", arxivId: "1706.03762", authors: [],
};

function stepsResolving(meta: PaperMeta | null) {
  return makeSteps({
    extractPdf: vi.fn(), citations: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(), references: vi.fn(),
    resolve: vi.fn(async () => meta),
    storageDir: os.tmpdir(),
  });
}

describe("metadata 병합 승격 (TODO(dup) 해소 — 그래프 2.0 선행)", () => {
  it("해석된 arxivId가 기존 논문 것이면 새 행을 기존으로 병합하고 파이프라인을 끝낸다", async () => {
    const db = await createTestDb();
    const [existing] = await db
      .insert(papers)
      .values({ title: "Transformer(코퍼스)", arxivId: "1706.03762", status: "ready", corpusAxis: "impact", fullText: "기존 본문" })
      .returning();
    const [uploaded] = await db.insert(papers).values({ title: null, firstPage: "x", fullText: "업로드 본문" }).returning();
    await db.insert(highlights).values({ paperId: uploaded.id, page: 1, position: {}, selectedText: "주석" });

    const steps = stepsResolving(META);
    await steps.metadata(db, uploaded.id);

    expect(await db.select().from(papers).where(eq(papers.id, uploaded.id))).toHaveLength(0); // 새 행 흡수됨
    const [hl] = await db.select().from(highlights);
    expect(hl.paperId).toBe(existing.id); // 주석은 기존 논문으로
    expect(await db.select().from(ingestJobs)).toHaveLength(0); // embed 등 후속 잡 미생성
    const [kept] = await db.select().from(papers).where(eq(papers.id, existing.id));
    expect(kept.status).toBe("ready"); // 기존 논문 무손상
  });

  it("중복이 아니면 기존 동작 그대로 (ready + embed 큐잉)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ firstPage: "x" }).returning();
    const steps = stepsResolving(META);
    await steps.metadata(db, p.id);
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.status).toBe("ready");
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "embed"));
    expect(jobs).toHaveLength(1);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/ingest/metadata-dedup.test.ts`
Expected: FAIL — 병합 없이 두 행 공존

- [ ] **Step 3: metadata 스텝 수정**

`src/ingest/steps.ts` — import 추가:

```ts
import { mergePaperPair } from "@/corpus/dedupe";
```

metadata 스텝에서 기존 `TODO(dup)` 주석 블록을 제거하고, `if (!meta) { ... }` 블록 다음에:

```ts
      // 중복 승격 병합: 해석된 arxivId가 이미 다른 논문 것이면 — 시드된 유명 논문을 사용자가
      // 업로드한 경우다. 새 행(지금 처리 중)을 기존 행으로 흡수하고 파이프라인을 여기서 끝낸다.
      // (기존 행은 이미 완주한 논문 — 후속 스텝 불필요. 이 잡 행은 papers cascade로 함께 사라지고,
      //  runNextJob의 done 업데이트는 0행 no-op이라 무해.)
      if (meta.arxivId) {
        const [dup] = await db
          .select({ id: papers.id })
          .from(papers)
          .where(and(eq(papers.arxivId, meta.arxivId), ne(papers.id, paperId)));
        if (dup) {
          await mergePaperPair(db, dup.id, paperId);
          return;
        }
      }
```

(drizzle import에 `and`, `ne` 필요 — 파일 상단 확인 후 추가.)

- [ ] **Step 4: 테스트 + tsc + ingest 회귀**

Run: `npx vitest run tests/ingest && npx tsc --noEmit`
Expected: 전부 PASS

- [ ] **Step 5: Commit**

```bash
git add src/ingest/steps.ts tests/ingest/metadata-dedup.test.ts
git commit -m "feat: metadata 병합 승격 — 업로드 중복이 기존 논문으로 흡수됨 (TODO(dup) 해소)"
```

---

### Task 3: lanes.ts + prefilter 레인 쿼터

**Files:**
- Create: `src/graph/lanes.ts`
- Modify: `src/milestones/signals.ts`, `src/milestones/prefilter.ts`, `src/milestones/types.ts`
- Test: `tests/graph/lanes.test.ts`, `tests/milestones/prefilter.test.ts`(쿼터 추가)

- [ ] **Step 1: 실패하는 테스트 (lanes)**

`tests/graph/lanes.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { LANES, laneOfFields, OTHER_LANE } from "@/graph/lanes";

describe("laneOfFields (스펙 §4 — fields 정규화 맵)", () => {
  it("첫 주제 태그의 레인을 채택한다", () => {
    expect(laneOfFields(["LLM", "Alignment"])).toBe("NLP·LLM");
    expect(laneOfFields(["Vision"])).toBe("Vision");
    expect(laneOfFields(["Diffusion"])).toBe("Generative");
    expect(laneOfFields(["World Model", "Robotics"])).toBe("RL·Agent");
  });

  it("속성 태그(Open·Efficiency·Scaling 등)는 건너뛴다", () => {
    expect(laneOfFields(["Open", "LLM"])).toBe("NLP·LLM");
    expect(laneOfFields(["Efficiency", "Vision"])).toBe("Vision");
  });

  it("주제 태그가 없으면 null (호출자가 추정 또는 기타 처리)", () => {
    expect(laneOfFields([])).toBeNull();
    expect(laneOfFields(["Open", "Scaling"])).toBeNull();
  });

  it("LANES에 기타가 포함된다", () => {
    expect(LANES).toContain(OTHER_LANE);
  });
});
```

- [ ] **Step 2: lanes.ts 작성**

`src/graph/lanes.ts`:

```ts
/** 분야 태그 → 전문가 레인 정규화 맵 (그래프 2.0 §4 — 데이터 파일: 레인 재구성은 코드가 아니라 여기 수정).
 * 레인 분할은 자동이 아니라 승격 규칙: 한 레인 내부 특정 주제 태그가 10편+이면 독립 레인 후보
 * (수동 확정 — 이정표와 동형의 제안→확정 철학). */

export const OTHER_LANE = "기타" as const;

export const LANES = [
  "NLP·LLM",
  "Vision",
  "Generative",
  "RL·Agent",
  "Multimodal·Audio",
  "Architecture",
  OTHER_LANE,
] as const;
export type Lane = (typeof LANES)[number];

// 주제 태그만 등재 — 속성 태그(Open, Efficiency, Scaling, Evaluation, Long Context,
// Self-Supervised, Foundation, Instruction? → Instruction은 주제로 본다)는 미등재로 자동 통과.
const TOPIC_TO_LANE: Record<string, Lane> = {
  LLM: "NLP·LLM", NLP: "NLP·LLM", Reasoning: "NLP·LLM", Alignment: "NLP·LLM",
  Instruction: "NLP·LLM", RAG: "NLP·LLM", Code: "NLP·LLM", Embedding: "NLP·LLM",
  Translation: "NLP·LLM", Tokenization: "NLP·LLM",
  Vision: "Vision", Detection: "Vision", "3D": "Vision",
  Generative: "Generative", Diffusion: "Generative",
  RL: "RL·Agent", Agent: "RL·Agent", "World Model": "RL·Agent", Games: "RL·Agent",
  Simulation: "RL·Agent", Robotics: "RL·Agent",
  Multimodal: "Multimodal·Audio", Audio: "Multimodal·Audio",
  Architecture: "Architecture", MoE: "Architecture", Optimization: "Architecture",
  Theory: "Architecture", Systems: "Architecture",
};

/** fields를 앞에서부터 훑어 첫 매칭 주제 태그의 레인. 없으면 null — 호출자가 개념 다수결 추정
 * 또는 OTHER_LANE 처리 (스펙 2026-07-12 보정: 기타 블랙홀 방지). */
export function laneOfFields(fields: string[]): Lane | null {
  for (const f of fields) {
    const lane = TOPIC_TO_LANE[f];
    if (lane) return lane;
  }
  return null;
}
```

- [ ] **Step 3: prefilter 레인 쿼터 (스펙 §6.5)**

`src/milestones/types.ts` — PaperSignal에 `lane: string;` 추가 (주석: 레인 쿼터용).
`src/milestones/signals.ts` — select에 `fields: papers.fields` 추가, 매핑에 `lane: laneOfFields(p.fields ?? []) ?? OTHER_LANE` (import 추가).
`src/milestones/prefilter.ts` — 승격 후보 선별 교체:

```ts
const TOP_K = 15;
const PROMOTE_CAP = 20;
const LANE_QUOTA = 2; // 레인당 최소 보장 — 전역 top-K의 레인 편향 수리 (스펙 §6.5, 첫 제안 8건 전원 LLM 실측)
```

```ts
  // 승격: (1) 레인별 신호 상위 LANE_QUOTA 보장 → (2) 남는 슬롯 전역 신호순 → (3) award/direction 보충
  const nonMilestones = signals
    .filter((s) => !s.isMilestone && eligible(s, "promote"))
    .sort((a, b) => strength(b) - strength(a));
  const chosen = new Set<string>();
  const promote: PaperSignal[] = [];
  const byLane = new Map<string, PaperSignal[]>();
  for (const s of nonMilestones) {
    const arr = byLane.get(s.lane) ?? [];
    arr.push(s);
    byLane.set(s.lane, arr);
  }
  for (const arr of byLane.values()) {
    for (const s of arr.slice(0, LANE_QUOTA)) {
      if (promote.length >= PROMOTE_CAP) break;
      promote.push(s);
      chosen.add(s.id);
    }
  }
  for (const s of nonMilestones) {
    if (promote.length >= Math.min(TOP_K + 5, PROMOTE_CAP)) break;
    if (!chosen.has(s.id)) { promote.push(s); chosen.add(s.id); }
  }
  for (const s of nonMilestones) {
    if (promote.length >= PROMOTE_CAP) break;
    if (chosen.has(s.id)) continue;
    if (s.corpusAxis === "award" || s.corpusAxis === "direction") { promote.push(s); chosen.add(s.id); }
  }
```

`tests/milestones/prefilter.test.ts` — sig 헬퍼에 `lane: over.lane ?? "기타"` 기본값 추가(타입 충족), 기존 테스트의 기대 유지 확인, 쿼터 테스트 추가:

```ts
  it("레인 쿼터: 소수 레인의 상위 후보가 거대 레인에 밀려나지 않는다", () => {
    const llm = Array.from({ length: 30 }, (_, i) => sig({ id: `l${i}`, degree: 100 - i, lane: "NLP·LLM" }));
    const vision = [sig({ id: "resnet", degree: 3, lane: "Vision" }), sig({ id: "v2", degree: 2, lane: "Vision" })];
    const { promote } = prefilter([...llm, ...vision], []);
    expect(promote.map((s) => s.id)).toContain("resnet");
    expect(promote.map((s) => s.id)).toContain("v2");
    expect(promote.length).toBeLessThanOrEqual(20);
  });
```

- [ ] **Step 4: 테스트 + tsc**

Run: `npx vitest run tests/graph/lanes.test.ts tests/milestones && npx tsc --noEmit`
Expected: PASS (signals 테스트가 lane 필드로 깨지면 기대값에 lane 추가)

- [ ] **Step 5: Commit**

```bash
git add src/graph/lanes.ts src/milestones/ tests/graph/lanes.test.ts tests/milestones/
git commit -m "feat: 레인 정규화 맵 + prefilter 레인 쿼터 — 승격 후보의 LLM 편향 수리"
```

---

### Task 4: loadGraph2 + /api/graph

**Files:**
- Create: `src/graph/query2.ts`, `src/app/api/graph/route.ts`
- Test: `tests/graph/query2.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/graph/query2.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, edges, wikiPages, wikiLinks, paperReception } from "@/db/schema";
import { loadGraph2, CONCEPT_MIN_PAPERS } from "@/graph/query2";

async function paperPage(db: Awaited<ReturnType<typeof createTestDb>>, paperId: string, slug: string, links: string[]) {
  await db.insert(wikiPages).values({ slug, type: "paper", title: slug, content: "x", paperId, history: [] });
  if (links.length) await db.insert(wikiLinks).values(links.map((toSlug) => ({ fromSlug: slug, toSlug })));
}

describe("loadGraph2", () => {
  it("논문 노드에 레인·시간값·이정표·org가 실린다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({
      title: "GPT-3", publicationDate: "2020-05", fields: ["LLM"], org: "OpenAI", isMilestone: true,
    });
    const g = await loadGraph2(db);
    const n = g.nodes[0];
    expect(n.kind).toBe("paper");
    expect(n.lane).toBe("NLP·LLM");
    expect(n.t).toBeCloseTo(2020 + 4.5 / 12, 3); // 5월 → 연+월 스케일
    expect(n.isMilestone).toBe(true);
    expect(n.org).toBe("OpenAI");
  });

  it("서로 다른 논문 3편+가 링크한 개념만 노드로 승격되고 uses-concept 링크가 생긴다", async () => {
    const db = await createTestDb();
    const rows = [];
    for (let i = 0; i < 4; i++) {
      const [p] = await db.insert(papers).values({ title: `P${i}`, fields: ["LLM"], publicationDate: "2020-01" }).returning();
      rows.push(p);
    }
    await paperPage(db, rows[0].id, "paper-p0", ["transformer", "rare"]);
    await paperPage(db, rows[1].id, "paper-p1", ["transformer"]);
    await paperPage(db, rows[2].id, "paper-p2", ["transformer"]);
    await paperPage(db, rows[3].id, "paper-p3", ["rare"]);
    const g = await loadGraph2(db);
    const concepts = g.nodes.filter((n) => n.kind === "concept");
    expect(concepts).toHaveLength(1); // transformer(3편)만 — rare(2편)는 탈락
    expect(concepts[0].id).toBe("concept:transformer");
    expect(concepts[0].lane).toBe("NLP·LLM"); // 다수결
    const uses = g.links.filter((l) => l.type === "concept");
    expect(uses).toHaveLength(3);
    expect(uses.every((l) => l.target === "concept:transformer")).toBe(true);
  });

  it("fields 없는 논문의 레인은 개념 다수결로 추정된다 (기타 블랙홀 방지)", async () => {
    const db = await createTestDb();
    const seeded = [];
    for (let i = 0; i < 3; i++) {
      const [p] = await db.insert(papers).values({ title: `L${i}`, fields: ["LLM"], publicationDate: "2020-01" }).returning();
      seeded.push(p);
      await paperPage(db, p.id, `paper-l${i}`, ["rlhf"]);
    }
    const [upload] = await db.insert(papers).values({ title: "Uploaded", publicationDate: "2021-01" }).returning();
    await paperPage(db, upload.id, "paper-up", ["rlhf"]);
    const g = await loadGraph2(db);
    const up = g.nodes.find((n) => n.id === upload.id)!;
    expect(up.lane).toBe("NLP·LLM"); // rlhf 개념(NLP·LLM)의 레인을 상속
  });

  it("cites 링크는 신논문이 source가 되도록 방향을 도출하고, 동월이면 undirected", async () => {
    const db = await createTestDb();
    const [old] = await db.insert(papers).values({ title: "Old", publicationDate: "2017-06", fields: ["LLM"] }).returning();
    const [neu] = await db.insert(papers).values({ title: "New", publicationDate: "2020-05", fields: ["LLM"] }).returning();
    const [same] = await db.insert(papers).values({ title: "Same", publicationDate: "2017-06", fields: ["LLM"] }).returning();
    const pair1: [string, string] = old.id <= neu.id ? [old.id, neu.id] : [neu.id, old.id];
    const pair2: [string, string] = old.id <= same.id ? [old.id, same.id] : [same.id, old.id];
    await db.insert(edges).values([
      { srcId: pair1[0], dstId: pair1[1], type: "citation", weight: 3 },
      { srcId: pair2[0], dstId: pair2[1], type: "citation", weight: 1 },
    ]);
    const g = await loadGraph2(db);
    const cites = g.links.filter((l) => l.type === "cites");
    const directed = cites.find((l) => l.directed)!;
    expect(directed.source).toBe(neu.id); // 신 → 구
    expect(directed.target).toBe(old.id);
    expect(cites.find((l) => !l.directed)).toBeTruthy(); // 동월 → 무방향
  });

  it("reception·degree·신생 판정용 createdAtMs가 실린다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P", fields: ["LLM"], publicationDate: "2020-01" }).returning();
    await db.insert(paperReception).values({ paperId: p.id, source: "s2_context", text: "c" });
    const g = await loadGraph2(db);
    expect(g.nodes[0].reception).toBe(1);
    expect(g.nodes[0].createdAtMs).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 2: 실패 확인** — `npx vitest run tests/graph/query2.test.ts` → FAIL

- [ ] **Step 3: query2.ts 작성**

`src/graph/query2.ts`:

```ts
import { sql, eq, inArray } from "drizzle-orm";
import { papers, edges, paperReception, wikiPages, wikiLinks } from "@/db/schema";
import type { Db } from "@/db/client";
import { nodeAlias } from "./node-alias";
import { laneOfFields, OTHER_LANE, type Lane } from "./lanes";
import { slugify } from "@/wiki/slug";

export const CONCEPT_MIN_PAPERS = 3; // 유령 개념(슬러그 드리프트) 필터 — 실측 29개 승격 (스펙 §4)

export type G2Node = {
  id: string; // 논문 uuid 또는 "concept:{slug}"
  kind: "paper" | "concept";
  title: string;
  alias: string;
  lane: Lane;
  t: number | null; // 연+월 연속 스케일 x값. 개념·무날짜는 null(자유 배치)
  isMilestone: boolean;
  degree: number;
  reception: number;
  org: string | null;
  createdAtMs: number; // 신생 글로우(lastVisit 대비) 판정용
};
// cites: source=신논문(방향 도출, 동월은 directed=false) / concept: 논문→개념 / semantic·wiki: 무방향
export type G2Link = { source: string; target: string; type: "cites" | "concept" | "semantic" | "wiki"; weight: number; directed: boolean };
export type Graph2 = { nodes: G2Node[]; links: G2Link[] };

const monthValue = (pub: string | null): number | null => {
  if (!pub || !/^\d{4}/.test(pub)) return null;
  const year = parseInt(pub.slice(0, 4), 10);
  const month = /^\d{4}-(\d{2})/.test(pub) ? parseInt(pub.slice(5, 7), 10) : 6; // 연도만 있으면 연중
  return year + (month - 0.5) / 12;
};

export async function loadGraph2(db: Db): Promise<Graph2> {
  const [paperRows, edgeRows, receptionRows, pages, links] = await Promise.all([
    db.select().from(papers),
    db.select().from(edges),
    db
      .select({ paperId: paperReception.paperId, n: sql<number>`count(*)::int` })
      .from(paperReception)
      .groupBy(paperReception.paperId),
    db.select({ slug: wikiPages.slug, paperId: wikiPages.paperId }).from(wikiPages).where(eq(wikiPages.type, "paper")),
    db.select().from(wikiLinks),
  ]);

  const receptionMap = new Map(receptionRows.map((r) => [r.paperId, r.n]));
  const degreeMap = new Map<string, number>();
  for (const e of edgeRows) {
    degreeMap.set(e.srcId, (degreeMap.get(e.srcId) ?? 0) + 1);
    degreeMap.set(e.dstId, (degreeMap.get(e.dstId) ?? 0) + 1);
  }

  // paper 페이지 → 논문 매핑 + 개념 승격 집계 (서로 다른 논문 수 기준)
  const pageToPaper = new Map(pages.filter((p) => p.paperId).map((p) => [p.slug, p.paperId!] as const));
  const conceptPapers = new Map<string, Set<string>>(); // 개념 slug → 링크한 논문 id들
  for (const l of links) {
    const paperId = pageToPaper.get(l.fromSlug);
    if (!paperId) continue;
    const concept = slugify(l.toSlug); // 드리프트 재정규화 (wikiCorefEdges와 동일)
    const set = conceptPapers.get(concept) ?? new Set();
    set.add(paperId);
    conceptPapers.set(concept, set);
  }
  const promoted = [...conceptPapers.entries()].filter(([, s]) => s.size >= CONCEPT_MIN_PAPERS);

  // 논문 레인: fields → 없으면 개념 다수결(승격 개념의 잠정 레인은 아래에서 확정되므로 2패스)
  const paperLane = new Map<string, Lane | null>();
  for (const p of paperRows) paperLane.set(p.id, laneOfFields(p.fields ?? []));

  // 개념 레인 = 연결 논문(fields 보유) 다수결
  const conceptLane = new Map<string, Lane>();
  for (const [concept, ids] of promoted) {
    const counts = new Map<Lane, number>();
    for (const id of ids) {
      const lane = paperLane.get(id);
      if (lane) counts.set(lane, (counts.get(lane) ?? 0) + 1);
    }
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    conceptLane.set(concept, best?.[0] ?? OTHER_LANE);
  }

  // 기타 블랙홀 방지: fields 없는 논문은 자기 페이지가 링크한 승격 개념들의 레인 다수결
  const promotedSet = new Set(promoted.map(([c]) => c));
  const paperConcepts = new Map<string, string[]>();
  for (const l of links) {
    const paperId = pageToPaper.get(l.fromSlug);
    const concept = slugify(l.toSlug);
    if (!paperId || !promotedSet.has(concept)) continue;
    (paperConcepts.get(paperId) ?? paperConcepts.set(paperId, []).get(paperId)!).push(concept);
  }
  for (const p of paperRows) {
    if (paperLane.get(p.id)) continue;
    const counts = new Map<Lane, number>();
    for (const c of paperConcepts.get(p.id) ?? []) {
      const lane = conceptLane.get(c);
      if (lane) counts.set(lane, (counts.get(lane) ?? 0) + 1);
    }
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    paperLane.set(p.id, best?.[0] ?? null);
  }

  const tMap = new Map(paperRows.map((p) => [p.id, monthValue(p.publicationDate)] as const));

  const nodes: G2Node[] = [
    ...paperRows.map((p) => {
      const title = p.title ?? "(제목 미상)";
      return {
        id: p.id, kind: "paper" as const, title, alias: nodeAlias(title),
        lane: paperLane.get(p.id) ?? OTHER_LANE, t: tMap.get(p.id) ?? null,
        isMilestone: p.isMilestone, degree: degreeMap.get(p.id) ?? 0,
        reception: receptionMap.get(p.id) ?? 0, org: p.org, createdAtMs: p.createdAt.getTime(),
      };
    }),
    ...promoted.map(([concept, ids]) => ({
      id: `concept:${concept}`, kind: "concept" as const, title: concept, alias: concept,
      lane: conceptLane.get(concept) ?? OTHER_LANE, t: null, isMilestone: false,
      degree: ids.size, reception: 0, org: null, createdAtMs: 0,
    })),
  ];

  const linksOut: G2Link[] = [];
  for (const e of edgeRows) {
    if (e.type === "citation") {
      const ts = tMap.get(e.srcId);
      const td = tMap.get(e.dstId);
      // 인용 방향 = 신→구 (동월·무날짜는 방향 미상 — 오표시 방지, 스펙 §12)
      if (ts != null && td != null && ts !== td) {
        const [src, dst] = ts > td ? [e.srcId, e.dstId] : [e.dstId, e.srcId];
        linksOut.push({ source: src, target: dst, type: "cites", weight: e.weight, directed: true });
      } else {
        linksOut.push({ source: e.srcId, target: e.dstId, type: "cites", weight: e.weight, directed: false });
      }
    } else {
      linksOut.push({ source: e.srcId, target: e.dstId, type: e.type, weight: e.weight, directed: false });
    }
  }
  for (const [concept, ids] of promoted) {
    for (const id of ids) linksOut.push({ source: id, target: `concept:${concept}`, type: "concept", weight: 1, directed: false });
  }

  return { nodes, links: linksOut };
}
```

- [ ] **Step 4: /api/graph 라우트**

`src/app/api/graph/route.ts`:

```ts
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadGraph2 } from "@/graph/query2";

export const dynamic = "force-dynamic";

/** 그래프 데이터 JSON — 웹 클라이언트와 미래 모바일 앱이 같은 API를 소비 (스펙 §10). */
export async function GET() {
  return NextResponse.json(await loadGraph2(db));
}
```

- [ ] **Step 5: 테스트 + tsc** — `npx vitest run tests/graph && npx tsc --noEmit` → PASS

- [ ] **Step 6: Commit**

```bash
git add src/graph/query2.ts src/app/api/graph/route.ts tests/graph/query2.test.ts
git commit -m "feat: loadGraph2 — 개념 승격·레인 추정·cites 방향 도출 + /api/graph"
```

---

### Task 5: 뷰 로직(view2.ts) — 스케일·밴드·디밍·발화 경로

**Files:**
- Create: `src/graph/view2.ts`
- Test: `tests/graph/view2.test.ts`

캔버스에 들어가기 전, 화면 로직 전부를 순수 함수로 — 클라이언트는 소비만.

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/graph/view2.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { timeToX, laneCenterY, laneBands, dimSet, firingPath, tickStep, LANE_GAP } from "@/graph/view2";
import type { G2Link, G2Node } from "@/graph/query2";

const node = (over: Partial<G2Node> & { id: string }): G2Node => ({
  kind: "paper", title: over.id, alias: over.id, lane: "NLP·LLM", t: 2020, isMilestone: false,
  degree: 0, reception: 0, org: null, createdAtMs: 0, ...over,
});
const link = (source: string, target: string, type: G2Link["type"], directed = false): G2Link =>
  ({ source, target, type, weight: 1, directed });

describe("timeToX / tickStep", () => {
  it("시간값을 선형 px로 사상한다 (연 = X_PER_YEAR px)", () => {
    expect(timeToX(2021) - timeToX(2020)).toBeCloseTo(timeToX(2016) - timeToX(2015));
  });
  it("줌 배율에 따라 눈금이 연→분기로 바뀐다", () => {
    expect(tickStep(0.5)).toBe(1); // 축소: 연 단위
    expect(tickStep(3)).toBe(0.25); // 확대: 분기 단위
  });
});

describe("laneCenterY / laneBands", () => {
  it("레인마다 고유 중심 y를 갖는다", () => {
    expect(laneCenterY("NLP·LLM")).not.toBe(laneCenterY("Vision"));
    expect(Math.abs(laneCenterY("NLP·LLM") - laneCenterY("Vision"))).toBeGreaterThanOrEqual(LANE_GAP);
  });
  it("분기별 논문 수 밴드를 만든다 (스무딩 포함, 두께>0)", () => {
    const nodes = [
      node({ id: "a", t: 2020.1 }), node({ id: "b", t: 2020.15 }), node({ id: "c", t: 2023.5, lane: "Vision" }),
    ];
    const bands = laneBands(nodes);
    const llm = bands.find((b) => b.lane === "NLP·LLM")!;
    expect(llm.points.length).toBeGreaterThan(0);
    expect(Math.max(...llm.points.map((p) => p.halfWidth))).toBeGreaterThan(0);
  });
});

describe("dimSet (검색 k-홉 디밍)", () => {
  const nodes = [node({ id: "a" }), node({ id: "b" }), node({ id: "c" }), node({ id: "d" })];
  const links = [link("a", "b", "cites", true), link("b", "c", "semantic"), link("c", "d", "cites", true)];
  it("깊이 1이면 시드+이웃만 선명하다", () => {
    const visible = dimSet(nodes, links, new Set(["a"]), 1);
    expect(visible).toEqual(new Set(["a", "b"]));
  });
  it("깊이 2면 두 다리 건너까지 (엣지 타입 무관 무방향 탐색)", () => {
    const visible = dimSet(nodes, links, new Set(["a"]), 2);
    expect(visible).toEqual(new Set(["a", "b", "c"]));
  });
  it("시드가 비면 null (디밍 미적용 신호)", () => {
    expect(dimSet(nodes, links, new Set(), 2)).toBeNull();
  });
});

describe("firingPath (시냅스 발화 — cites 과거 방향 추적)", () => {
  it("클릭 노드에서 directed cites를 따라 레벨 순서로 경로를 모은다", () => {
    const links = [
      link("gpt4", "gpt3", "cites", true),
      link("gpt3", "transformer", "cites", true),
      link("gpt3", "bert", "cites", true),
      link("unrelated", "transformer", "cites", true),
      link("gpt4", "x", "semantic"), // cites 아님 — 미포함
    ];
    const levels = firingPath("gpt4", links, 5);
    expect(levels[0]).toEqual([["gpt4", "gpt3"]]);
    expect(levels[1]).toEqual(expect.arrayContaining([["gpt3", "transformer"], ["gpt3", "bert"]]));
    expect(levels.flat().some(([s]) => s === "unrelated")).toBe(false);
  });
  it("깊이 상한을 지킨다", () => {
    const links = [link("a", "b", "cites", true), link("b", "c", "cites", true)];
    expect(firingPath("a", links, 1)).toHaveLength(1);
  });
});
```

- [ ] **Step 2: 실패 확인** — FAIL

- [ ] **Step 3: view2.ts 작성**

`src/graph/view2.ts`:

```ts
import type { G2Link, G2Node } from "./query2";
import { LANES, type Lane } from "./lanes";

/** 그래프 2.0 화면 로직 — 순수 함수만. 캔버스 클라이언트는 여기 결과를 그리기만 한다. */

export const X_PER_YEAR = 140; // 시간축 밀도 (px/년, 그래프 좌표계)
export const LANE_GAP = 130; // 레인 중심 간격
const T0 = 2013; // 코퍼스 시작 연도 — 원점

export const timeToX = (t: number): number => (t - T0) * X_PER_YEAR;

/** 줌 배율 → 눈금 간격(년). 확대하면 분기(0.25년) 눈금 (스펙 §5: 분기 해상도). */
export const tickStep = (globalScale: number): number => (globalScale >= 1.5 ? 0.25 : 1);

const laneIndex = new Map(LANES.map((l, i) => [l, i] as const));
export const laneCenterY = (lane: Lane): number => (laneIndex.get(lane) ?? LANES.length) * LANE_GAP;

export type BandPoint = { x: number; halfWidth: number };
export type LaneBand = { lane: Lane; points: BandPoint[] };

/** 레인별 분기 밀도 밴드 — 폭이 그 분기의 논문 수에 비례(스트림그래프 내장, 스펙 §5).
 * 이웃 분기와 1:2:1 스무딩으로 성운처럼 부드럽게. */
export function laneBands(nodes: G2Node[]): LaneBand[] {
  const byLane = new Map<Lane, Map<number, number>>(); // lane → 분기(t를 0.25 단위 반올림) → 수
  for (const n of nodes) {
    if (n.kind !== "paper" || n.t == null) continue;
    const q = Math.round(n.t * 4) / 4;
    const m = byLane.get(n.lane) ?? new Map();
    m.set(q, (m.get(q) ?? 0) + 1);
    byLane.set(n.lane, m);
  }
  const out: LaneBand[] = [];
  for (const [lane, m] of byLane) {
    const qs = [...m.keys()].sort((a, b) => a - b);
    if (qs.length === 0) continue;
    const points: BandPoint[] = [];
    for (let q = qs[0]; q <= qs[qs.length - 1] + 1e-9; q += 0.25) {
      const c = (m.get(Math.round(q * 4) / 4) ?? 0);
      const prev = m.get(Math.round((q - 0.25) * 4) / 4) ?? 0;
      const next = m.get(Math.round((q + 0.25) * 4) / 4) ?? 0;
      const smooth = (prev + 2 * c + next) / 4;
      points.push({ x: timeToX(q), halfWidth: smooth * 9 }); // 논문 1편당 ~9px 반폭
    }
    out.push({ lane, points });
  }
  return out;
}

/** 검색 디밍: 시드에서 k-홉 이내 노드 집합. 시드 없으면 null(디밍 미적용).
 * 엣지 타입 무관 무방향 탐색 — "건너 건너"의 직관 (스펙 §6, Obsidian 로컬 그래프 관행). */
export function dimSet(
  nodes: G2Node[],
  links: G2Link[],
  seeds: Set<string>,
  depth: number,
): Set<string> | null {
  if (seeds.size === 0) return null;
  const adj = new Map<string, string[]>();
  const push = (a: string, b: string) => (adj.get(a) ?? adj.set(a, []).get(a)!).push(b);
  for (const l of links) {
    push(l.source, l.target);
    push(l.target, l.source);
  }
  const visible = new Set(seeds);
  let frontier = [...seeds];
  for (let d = 0; d < depth; d++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const nb of adj.get(id) ?? []) {
        if (!visible.has(nb)) {
          visible.add(nb);
          next.push(nb);
        }
      }
    }
    frontier = next;
  }
  return visible;
}

/** 시냅스 발화: 클릭 노드에서 directed cites를 과거 방향으로 BFS — 레벨별 [source,target] 목록.
 * 애니메이션은 레벨 순서로 펄스를 흘린다 (스펙 §6). */
export function firingPath(startId: string, links: G2Link[], maxDepth: number): [string, string][][] {
  const out: [string, string][][] = [];
  const bySource = new Map<string, G2Link[]>();
  for (const l of links) {
    if (l.type !== "cites" || !l.directed) continue;
    (bySource.get(l.source) ?? bySource.set(l.source, []).get(l.source)!).push(l);
  }
  const visited = new Set([startId]);
  let frontier = [startId];
  for (let d = 0; d < maxDepth && frontier.length > 0; d++) {
    const level: [string, string][] = [];
    const next: string[] = [];
    for (const id of frontier) {
      for (const l of bySource.get(id) ?? []) {
        level.push([l.source, l.target]);
        if (!visited.has(l.target)) {
          visited.add(l.target);
          next.push(l.target);
        }
      }
    }
    if (level.length > 0) out.push(level);
    frontier = next;
  }
  return out;
}
```

- [ ] **Step 4: 테스트 + tsc** — PASS 확인

- [ ] **Step 5: Commit**

```bash
git add src/graph/view2.ts tests/graph/view2.test.ts
git commit -m "feat: 그래프 2.0 뷰 로직 — 시간 스케일·레인 밴드·디밍 BFS·발화 경로 (순수 함수)"
```

---

### Task 6: 캔버스 클라이언트 — MoE 신경망 지도

**Files:**
- Create: `src/app/graph/graph2-client.tsx`
- Modify: `src/app/graph/page.tsx`
- Delete: `src/app/graph/graph-client.tsx` (구 클라이언트)
- Test: 없음(캔버스 — 수동 E2E, 기존 관행). `npx tsc --noEmit` + `npx next build`가 게이트.

- [ ] **Step 1: page.tsx 교체**

`src/app/graph/page.tsx`:

```tsx
import Link from "next/link";
import { db } from "@/db/client";
import { loadGraph2 } from "@/graph/query2";
import Graph2Client from "./graph2-client";

export const dynamic = "force-dynamic";

export default async function GraphPage() {
  const graph = await loadGraph2(db);
  return (
    <main style={{ height: "100vh", display: "flex", flexDirection: "column", background: "#0b0e1a" }}>
      <header style={{ padding: "0.5rem 1rem", borderBottom: "1px solid #1e2540", color: "#cbd2ea" }}>
        <Link href="/" style={{ fontSize: 13, color: "#8fa0d0" }}>← 라이브러리</Link>
        <Link href="/milestones" style={{ fontSize: 13, marginLeft: 12, color: "#8fa0d0" }}>이정표 제안 →</Link>
        <strong style={{ marginLeft: 12 }}>연구 지도</strong>
      </header>
      <Graph2Client graph={graph} />
    </main>
  );
}
```

- [ ] **Step 2: graph2-client.tsx 작성 (전체 코드)**

`src/app/graph/graph2-client.tsx`:

```tsx
"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { forceCollide, forceX, forceY } from "d3-force-3d";
import type { Graph2, G2Link, G2Node } from "@/graph/query2";
import { LANES } from "@/graph/lanes";
import {
  timeToX, tickStep, laneCenterY, laneBands, dimSet, firingPath, LANE_GAP,
} from "@/graph/view2";
import { nodeRadius } from "@/graph/force-config";

const ForceGraph2D = dynamic(() => import("react-force-graph-2d"), { ssr: false }) as any;

// 뉴런 팔레트 (다크 스킨)
const C = {
  bg: "#0b0e1a",
  band: "rgba(90,110,200,0.10)",
  paper: (glow: number) => `rgba(${120 + glow * 100},${170 + glow * 60},255,`,
  concept: "#7ee2a8",
  milestone: "#ffd166",
  spine: "rgba(255,209,102,0.5)",
  cites: "rgba(235,225,200,0.5)",
  concept_link: "rgba(126,226,168,0.35)",
  semantic: "rgba(90,140,255,0.12)",
  wiki: "rgba(126,226,168,0.10)",
  dim: 0.12,
};
const FIRE_MS_PER_LEVEL = 500;
const FIRE_TOTAL_MS = 3000;

type Toggles = { citesAll: boolean; semantic: boolean; wiki: boolean };

export default function Graph2Client({ graph }: { graph: Graph2 }) {
  const router = useRouter();
  const fgRef = useRef<any>(null);
  const [fgReady, setFgReady] = useState(false);
  const [query, setQuery] = useState("");
  const [depth, setDepth] = useState(2);
  const [toggles, setToggles] = useState<Toggles>({ citesAll: false, semantic: false, wiki: false });
  const [firing, setFiring] = useState<{ levels: [string, string][][]; start: number } | null>(null);
  const [lastVisit] = useState<number>(() => {
    if (typeof window === "undefined") return 0;
    const prev = Number(localStorage.getItem("g2:lastVisit") ?? 0);
    localStorage.setItem("g2:lastVisit", String(Date.now()));
    return prev;
  });

  // 신생(lastVisit 이후 생성) — 첫 방문(0)은 글로우 없음 (스펙 §6, 2026-07-12 보정)
  const novaIds = useMemo(
    () => new Set(graph.nodes.filter((n) => lastVisit > 0 && n.createdAtMs > lastVisit).map((n) => n.id)),
    [graph, lastVisit],
  );
  const growth = useMemo(() => {
    if (lastVisit === 0) return null;
    const papers = graph.nodes.filter((n) => n.kind === "paper" && n.createdAtMs > lastVisit).length;
    const concepts = graph.nodes.filter((n) => n.kind === "concept" && novaIds.has(n.id)).length;
    return papers + concepts > 0 ? { papers, concepts } : null;
  }, [graph, lastVisit, novaIds]);

  // 엣지 예산 (스펙 2026-07-12 보정): 기본 = methodology cites + concept. 토글로 확장.
  const visibleLinks = useMemo(
    () =>
      graph.links.filter((l) => {
        if (l.type === "concept") return true;
        if (l.type === "cites") return toggles.citesAll || l.weight >= 3;
        if (l.type === "semantic") return toggles.semantic;
        return toggles.wiki; // 논문-논문 wiki — 기본 숨김 (개념 경유 표현과 이중)
      }),
    [graph, toggles],
  );

  // 검색 시드: 제목·별칭·개념·org 매치
  const seeds = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return new Set<string>();
    return new Set(
      graph.nodes
        .filter(
          (n) =>
            n.title.toLowerCase().includes(q) ||
            n.alias.toLowerCase().includes(q) ||
            (n.org ?? "").toLowerCase() === q,
        )
        .map((n) => n.id),
    );
  }, [graph, query]);
  const visibleSet = useMemo(() => dimSet(graph.nodes, visibleLinks, seeds, depth), [graph, visibleLinks, seeds, depth]);

  const bands = useMemo(() => laneBands(graph.nodes), [graph]);
  const spine = useMemo(
    () =>
      graph.nodes
        .filter((n) => n.isMilestone && n.t != null)
        .sort((a, b) => (a.t! - b.t!)),
    [graph],
  );

  // 힘: x=시간 강앵커(fx), y=레인 중심, 충돌
  useEffect(() => {
    const fg = fgRef.current;
    if (!fg) return;
    for (const n of graph.nodes as (G2Node & { fx?: number; x?: number })[]) {
      if (n.kind === "paper" && n.t != null) (n as any).fx = timeToX(n.t);
    }
    fg.d3Force("charge")?.strength(-40);
    fg.d3Force("center", null); // 시간축 고정이라 중심 인력 불필요
    fg.d3Force("x", forceX((n: G2Node) => (n.t != null ? timeToX(n.t) : 0)).strength((n: G2Node) => (n.t != null ? 1 : 0.02)));
    fg.d3Force("y", forceY((n: G2Node) => laneCenterY(n.lane)).strength((n: G2Node) => (n.kind === "concept" ? 0.08 : 0.25)));
    fg.d3Force("collide", forceCollide((n: G2Node) => nodeRadius(n.degree) + 3));
    fg.d3Force("link")?.distance(60).strength(0.05); // 위치는 축·레인이 지배 — 링크는 약하게
    fg.d3ReheatSimulation?.();
  }, [graph, fgReady]);

  const firingEdges = useMemo(() => {
    if (!firing) return new Map<string, number>();
    const m = new Map<string, number>();
    firing.levels.forEach((level, i) => level.forEach(([s, t]) => m.set(`${s}|${t}`, i)));
    return m;
  }, [firing]);
  useEffect(() => {
    if (!firing) return;
    const id = setTimeout(() => setFiring(null), FIRE_TOTAL_MS);
    return () => clearTimeout(id);
  }, [firing]);

  const alphaOf = (id: string) => (visibleSet && !visibleSet.has(id) ? C.dim : 1);

  return (
    <div style={{ flex: 1, position: "relative" }}>
      {/* 컨트롤 패널 — 좁은 화면에선 하단 시트처럼 아래 붙음 (스펙 §10) */}
      <div
        style={{
          position: "absolute", zIndex: 2, top: 8, left: 8, right: "auto",
          background: "rgba(12,16,32,0.92)", color: "#cbd2ea", padding: 10, borderRadius: 8,
          fontSize: 13, lineHeight: 1.9, maxWidth: 280, border: "1px solid #1e2540",
        }}
      >
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="검색: 제목·개념·org"
          style={{
            width: "100%", boxSizing: "border-box", padding: "8px 10px", borderRadius: 6,
            border: "1px solid #2a3358", background: "#0e1326", color: "#e6ebff", minHeight: 40,
          }}
        />
        <label style={{ display: "block" }}>
          연결 깊이 {depth}
          <input type="range" min={1} max={3} value={depth} onChange={(e) => setDepth(Number(e.target.value))} style={{ width: "100%" }} />
        </label>
        {(
          [
            ["citesAll", "인용 전체 (기본: 방법론급만)"],
            ["semantic", "의미 유사"],
            ["wiki", "위키 공동참조(논문간)"],
          ] as const
        ).map(([k, label]) => (
          <label key={k} style={{ display: "block", cursor: "pointer", minHeight: 28 }}>
            <input type="checkbox" checked={toggles[k]} onChange={(e) => setToggles((s) => ({ ...s, [k]: e.target.checked }))} /> {label}
          </label>
        ))}
        {growth && (
          <div style={{ marginTop: 6, color: C.milestone, fontSize: 12 }}>
            지난 방문 이후 +논문 {growth.papers} · +개념 {growth.concepts}
          </div>
        )}
        <div style={{ marginTop: 6, fontSize: 11, color: "#7683ab" }}>
          ● 논문 · ◆ 개념 · <span style={{ color: C.milestone }}>●</span> 이정표(등뼈) · 클릭=혈통 발화
        </div>
      </div>

      <ForceGraph2D
        ref={(el: any) => {
          fgRef.current = el;
          if (el) setFgReady(true);
        }}
        graphData={{ nodes: graph.nodes, links: visibleLinks }}
        backgroundColor={C.bg}
        nodeLabel={(n: G2Node) =>
          n.kind === "concept"
            ? `개념: ${n.title} — 논문 ${n.degree}편`
            : `${n.title} — ${n.lane} · 연결 ${n.degree} · 반향 ${n.reception}${n.org ? ` · ${n.org}` : ""}`
        }
        onRenderFramePre={(ctx: CanvasRenderingContext2D, globalScale: number) => {
          // 1) 레인 밴드 (성운)
          for (const band of bands) {
            const cy = laneCenterY(band.lane);
            ctx.beginPath();
            for (const p of band.points) ctx.lineTo(p.x, cy - p.halfWidth);
            for (let i = band.points.length - 1; i >= 0; i--) ctx.lineTo(band.points[i].x, cy + band.points[i].halfWidth);
            ctx.closePath();
            ctx.fillStyle = C.band;
            ctx.fill();
          }
          // 2) 레인 라벨 + 시간 눈금
          ctx.font = `${12 / globalScale}px sans-serif`;
          ctx.fillStyle = "#5a6690";
          for (const lane of LANES) ctx.fillText(lane, timeToX(2012.2), laneCenterY(lane));
          const step = tickStep(globalScale);
          ctx.textAlign = "center";
          for (let t = 2013; t <= 2027; t += step) {
            const x = timeToX(t);
            ctx.strokeStyle = "rgba(90,102,144,0.15)";
            ctx.beginPath();
            ctx.moveTo(x, -LANE_GAP);
            ctx.lineTo(x, LANES.length * LANE_GAP);
            ctx.stroke();
            const isYear = Math.abs(t - Math.round(t)) < 1e-9;
            if (isYear || step < 1) {
              const label = isYear ? String(Math.round(t)) : `Q${Math.round(((t % 1) + 0.125) * 4)}`;
              ctx.fillStyle = isYear ? "#7683ab" : "#4a5578";
              ctx.fillText(label, x, LANES.length * LANE_GAP + 20 / globalScale);
            }
          }
          ctx.textAlign = "left";
          // 3) 이정표 등뼈 (노드 아래 레이어)
          if (spine.length > 1) {
            ctx.beginPath();
            for (const m of spine as (G2Node & { x?: number; y?: number })[]) {
              const x = (m as any).x ?? timeToX(m.t!);
              const y = (m as any).y ?? laneCenterY(m.lane);
              ctx.lineTo(x, y);
            }
            ctx.strokeStyle = C.spine;
            ctx.lineWidth = 2.5 / globalScale;
            ctx.stroke();
          }
        }}
        linkColor={(l: G2Link) => {
          const a = visibleSet && (!visibleSet.has(l.source as string) || !visibleSet.has(l.target as string)) ? 0.04 : 1;
          const base =
            l.type === "cites" ? C.cites : l.type === "concept" ? C.concept_link : l.type === "semantic" ? C.semantic : C.wiki;
          return a === 1 ? base : "rgba(120,130,170,0.04)";
        }}
        linkWidth={(l: G2Link) => {
          const key = `${l.source}|${l.target}`;
          if (firing && firingEdges.has(key)) return 3;
          return l.type === "cites" ? Math.max(0.5, l.weight / 2) : 0.6;
        }}
        linkDirectionalArrowLength={(l: G2Link) => (l.type === "cites" && l.directed ? 4 : 0)}
        linkDirectionalArrowRelPos={0.55}
        linkDirectionalParticles={(l: G2Link) => {
          const key = `${l.source}|${l.target}`;
          return firing && firingEdges.has(key) ? 2 : 0;
        }}
        linkDirectionalParticleSpeed={0.02}
        linkDirectionalParticleColor={() => C.milestone}
        nodeCanvasObject={(n: G2Node & { x?: number; y?: number }, ctx: CanvasRenderingContext2D, globalScale: number) => {
          const x = n.x ?? 0;
          const y = n.y ?? 0;
          const r = n.kind === "concept" ? 5 + Math.sqrt(n.degree) : nodeRadius(n.degree);
          const alpha = alphaOf(n.id);
          ctx.globalAlpha = alpha;
          // 신생 헤일로
          if (novaIds.has(n.id)) {
            ctx.beginPath();
            ctx.arc(x, y, r + 6, 0, 2 * Math.PI);
            ctx.fillStyle = "rgba(255,255,255,0.12)";
            ctx.fill();
          }
          const maxReception = 60; // 광도 정규화 상한 (반향 60+ = 최대 발광)
          const glow = Math.min(1, n.reception / maxReception);
          ctx.shadowBlur = n.isMilestone ? 18 : 8 + glow * 10;
          ctx.shadowColor = n.isMilestone ? C.milestone : n.kind === "concept" ? C.concept : `rgba(140,180,255,${0.4 + glow * 0.6})`;
          ctx.beginPath();
          if (n.kind === "concept") {
            ctx.moveTo(x, y - r);
            ctx.lineTo(x + r, y);
            ctx.lineTo(x, y + r);
            ctx.lineTo(x - r, y);
            ctx.closePath();
            ctx.fillStyle = C.concept;
          } else {
            ctx.arc(x, y, r, 0, 2 * Math.PI);
            ctx.fillStyle = n.isMilestone ? C.milestone : C.paper(glow) + `${0.55 + glow * 0.45})`;
          }
          ctx.fill();
          ctx.shadowBlur = 0;
          // 라벨: 이정표 상시, 개념 상시(확대 시), 매치 시드 상시, 그 외 확대 시
          const showLabel =
            n.isMilestone || seeds.has(n.id) || (n.kind === "concept" && globalScale > 0.8) || globalScale > 2.2;
          if (showLabel && n.alias) {
            ctx.font = `${Math.max(10, 12 / globalScale)}px sans-serif`;
            ctx.textAlign = "center";
            ctx.textBaseline = "top";
            ctx.fillStyle = n.isMilestone ? C.milestone : "#aeb9de";
            ctx.fillText(n.alias, x, y + r + 2);
          }
          ctx.globalAlpha = 1;
        }}
        nodePointerAreaPaint={(n: G2Node & { x?: number; y?: number }, color: string, ctx: CanvasRenderingContext2D) => {
          const r = Math.max(12, n.kind === "concept" ? 5 + Math.sqrt(n.degree) : nodeRadius(n.degree)); // 터치 타깃 확보 (스펙 §10)
          ctx.beginPath();
          ctx.arc(n.x ?? 0, n.y ?? 0, r, 0, 2 * Math.PI);
          ctx.fillStyle = color;
          ctx.fill();
        }}
        onNodeClick={(n: G2Node) => {
          if (n.kind === "concept") {
            router.push(`/wiki/${encodeURIComponent(n.title)}`);
            return;
          }
          // 시냅스 발화 (cites 혈통) + 더블 액션: 발화 중 재클릭이면 논문으로 이동
          if (firing) router.push(`/papers/${n.id}`);
          else setFiring({ levels: firingPath(n.id, visibleLinks, 6), start: Date.now() });
        }}
      />
    </div>
  );
}
```

- [ ] **Step 3: 구 클라이언트 삭제 + 참조 정리**

```bash
git rm src/app/graph/graph-client.tsx
```

`grep -rn "graph-client" src` → page.tsx 외 참조 없음 확인. `src/graph/force-config.ts`의 `nodeRadius`는 재사용(force-config 자체는 유지 — nodeRadius·기존 테스트가 있음. forceConfig/linkDistance가 미사용이 되면 그대로 두되 주석으로 "구 그래프용, 2.0은 view2 사용" 한 줄).

- [ ] **Step 4: tsc + build + 전체 테스트**

Run: `npx tsc --noEmit && npx next build 2>&1 | tail -5 && npm test` (timeout 300000)
Expected: 클린 빌드(/graph, /api/graph 라우트 존재), 전체 테스트 PASS

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: MoE 신경망 지도 — 시간축×레인·뉴런 스킨·등뼈·발화·신생 글로우·검색 디밍"
```

---

### Task 7: 타임라인 폐지 + 내비 정리

**Files:**
- Delete: `src/app/timeline/page.tsx`, `src/app/timeline/timeline-client.tsx`, `src/graph/timeline.ts`, `tests/graph/timeline.test.ts`
- Modify: `src/app/page.tsx` (내비에서 타임라인 링크 제거)

- [ ] **Step 1: 삭제 + 내비 수정**

```bash
git rm -r src/app/timeline src/graph/timeline.ts tests/graph/timeline.test.ts
```

`src/app/page.tsx`에서 `<Link href="/timeline" ...>타임라인 →</Link>` 줄 제거.

- [ ] **Step 2: 잔재 grep + tsc + 전체 테스트**

Run: `grep -rn "timeline" src tests` → 출력 없음(있으면 수정). `npx tsc --noEmit && npm test`
Expected: 클린 · 전부 PASS

- [ ] **Step 3: Commit**

```bash
git add -A
git commit -m "feat: 타임라인 화면 폐지 — 그래프 2.0이 시간축을 흡수 (스펙 §9)"
```

---

### Task 8: 병합 + 운영 E2E (메인 세션)

- [ ] **Step 1: 최종 통합 리뷰**(opus, 브랜치 전체) — Critical/Important 수정 후 재리뷰.
- [ ] **Step 2: master 병합 + 브랜치 삭제.**
- [ ] **Step 3: 재기동** — `.next` 삭제 후 dev 기동. 부팅 로그에서 `[dedupe] 중복 논문 2건 병합` 확인 → DB에서 `select count(*) from papers;` = 96 확인(98−2).
- [ ] **Step 4: 브라우저 E2E** (사용자와 함께) — /graph: 레인 밴드·시간 눈금(줌 시 분기)·이정표 등뼈(승인분)·클릭 발화·검색 디밍·토글. 모바일 폭(개발자도구)에서 컨트롤 조작 가능 확인. /api/graph JSON 응답 확인.
- [ ] **Step 5: 문서** — ROADMAP: C-2 완료 행 추가, "이정표↔업로드 중복 병합" 백로그 해소 표시(근본책 문구를 "metadata 병합 승격 적용, unique 인덱스는 다중 프로세스 전환 시"로 갱신). 메모리 갱신.

---

## 셀프 리뷰 결과 (작성 시 반영 완료)

- 스펙 커버: §4(노드·엣지·레인·예산 — Task 3·4·6), §5(레이아웃 — Task 5·6), §6(발화·신생 lastVisit·검색 — Task 5·6), §6.5(쿼터 — Task 3), §9(타임라인 폐지 — Task 7), §10(모바일: /api/graph Task 4·터치 타깃/시트 Task 6), 중복 해소(사용자 요구 — Task 1·2). §7·§8은 C-1에서 완료.
- 타입 일관성: G2Node/G2Link(Task 4) ↔ view2(Task 5) ↔ client(Task 6) 시그니처 대조 완료. PaperSignal.lane(Task 3) ↔ prefilter·signals 일치. mergePaperPair(Task 1) ↔ metadata(Task 2) 사용 일치.
- 함정 명시: dedupe는 seedCorpus **앞**(백필 승자 보정), metadata 병합 후 잡 행 cascade의 no-op 무해성, 0007 인덱스 보류 근거, fgReady 패턴, 마이그레이션 없음(생성되면 BLOCKED).
