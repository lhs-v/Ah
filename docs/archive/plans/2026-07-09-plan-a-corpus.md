# 플랜 A — 코퍼스 구축 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 2016→2026 임팩트 논문 ~100편 코퍼스를 시드하고, 구 이정표 시드(kind='milestone')를 폐기해 "출처(kind)"와 "이정표 지위(isMilestone)"를 분리한다.

**Architecture:** 스펙 `docs/superpowers/specs/2026-07-09-corpus-milestone-proposals-design.md`의 §3(A. 코퍼스). 데이터 파일(`src/corpus/entries.ts`) → `seedCorpus`가 부팅 시 idempotent 시드 + fetch_pdf 큐잉(기존 파이프라인 재사용). 구 이정표는 `cleanupLegacyMilestones`가 부팅 시 일회성 정리(더미 6편 삭제, 실물화 11편 external 강등). 마이그레이션 0005는 플랜 B용 테이블(milestone_proposals, evaluation_runs)까지 한 번에 만든다.

**Tech Stack:** Next.js 16 / Drizzle ORM / PGlite 테스트 / drizzle-kit generate

**브랜치:** `feature/plan-a-corpus` (master에서 분기)

**주의(이 코드베이스의 함정):**
- drizzle `text({enum})`은 TS 힌트일 뿐 DDL이 없다 — enum 축소는 마이그레이션 불필요, 대신 그 값을 쓰는 **모든 코드·테스트와 같은 커밋**이어야 tsc green (milestone-hydration에서 실측한 교훈).
- 테스트 DB(`tests/helpers/db.ts`)는 `drizzle/*.sql`을 그대로 적용 — 0005가 생기면 자동 반영.
- `npm test` 전체는 ~200초. 태스크 중엔 해당 파일만 `npx vitest run <파일>`로 돌리고, 최종 태스크에서 전체 실행.
- 워커 코드 변경 후 dev 재기동 시 instrumentation이 스테일할 수 있음 — `.next` 삭제 후 재기동.

---

### Task 1: 마이그레이션 0005 — papers 확장 + 플랜 B 테이블

**Files:**
- Modify: `src/db/schema.ts`
- Create: `drizzle/0005_*.sql` (drizzle-kit이 생성)
- Test: `tests/db/corpus-schema.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/db/corpus-schema.test.ts` 생성:

```ts
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, milestoneProposals, evaluationRuns } from "@/db/schema";

describe("0005 코퍼스·이정표 스키마", () => {
  it("papers에 isMilestone·fields·corpusAxis·corpusReason·org가 있고 기본값이 맞다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    expect(p.isMilestone).toBe(false);
    expect(p.fields).toEqual([]);
    expect(p.corpusAxis).toBeNull();
    expect(p.corpusReason).toBeNull();
    expect(p.org).toBeNull();
  });

  it("papers에 코퍼스 메타를 저장한다", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({
        title: "T",
        fields: ["LLM", "Alignment"],
        corpusAxis: "direction",
        corpusReason: "OpenAI 방향성",
        org: "OpenAI",
        isMilestone: true,
      })
      .returning();
    expect(p.fields).toEqual(["LLM", "Alignment"]);
    expect(p.corpusAxis).toBe("direction");
    expect(p.isMilestone).toBe(true);
  });

  it("milestone_proposals는 paperId 없이도(add 제안) 만들 수 있다", async () => {
    const db = await createTestDb();
    const [prop] = await db
      .insert(milestoneProposals)
      .values({
        action: "add",
        llmReason: "DB에 없는 중요 논문",
        evidence: { arxivId: "2401.00001", title: "X", year: 2024 },
      })
      .returning();
    expect(prop.paperId).toBeNull();
    expect(prop.status).toBe("pending");
    expect(prop.decidedAt).toBeNull();
  });

  it("milestone_proposals는 논문 삭제 시 함께 지워진다 (cascade)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    await db.insert(milestoneProposals).values({
      paperId: p.id,
      action: "promote",
      llmReason: "r",
      evidence: { degree: 3, reception: 10, nodeCount: 20 },
    });
    const { eq } = await import("drizzle-orm");
    await db.delete(papers).where(eq(papers.id, p.id));
    const rest = await db.select().from(milestoneProposals);
    expect(rest).toHaveLength(0);
  });

  it("evaluation_runs 기본값: pending, stats {}", async () => {
    const db = await createTestDb();
    const [run] = await db.insert(evaluationRuns).values({ trigger: "manual" }).returning();
    expect(run.status).toBe("pending");
    expect(run.stats).toEqual({});
    expect(run.finishedAt).toBeNull();
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/db/corpus-schema.test.ts`
Expected: FAIL — `milestoneProposals` export 없음 / papers에 `isMilestone` 속성 없음

- [ ] **Step 3: schema.ts 수정**

`src/db/schema.ts` — import에 `boolean` 추가:

```ts
import { pgTable, text, timestamp, integer, uuid, jsonb, primaryKey, check, boolean } from "drizzle-orm/pg-core";
```

papers 테이블의 `createdAt` 줄 앞에 컬럼 5개 추가 (kind enum은 **아직 그대로** — Task 7에서 축소):

```ts
  // 이정표 지위 — kind(출처)와 분리된 단일 진실. 승인된 제안만 이 값을 바꾼다 (스펙 §3.3)
  isMilestone: boolean("is_milestone").notNull().default(false),
  // 코퍼스 큐레이션 메타 (업로드 논문은 전부 기본값 — 스펙 §3.5)
  fields: jsonb("fields").$type<string[]>().notNull().default([]),
  corpusAxis: text("corpus_axis", { enum: ["award", "impact", "direction", "trend"] }),
  corpusReason: text("corpus_reason"),
  org: text("org"),
```

파일 끝(edges 테이블 뒤)에 플랜 B용 테이블 2개 추가:

```ts
// 이정표 전환 제안 (플랜 B가 생성·소비 — 스펙 §4.1). paperId nullable: add 제안은 승인 전 논문이 없다.
export const milestoneProposals = pgTable("milestone_proposals", {
  id: uuid("id").primaryKey().defaultRandom(),
  paperId: uuid("paper_id").references(() => papers.id, { onDelete: "cascade" }),
  action: text("action", { enum: ["promote", "demote", "add"] }).notNull(),
  status: text("status", { enum: ["pending", "approved", "rejected"] }).notNull().default("pending"),
  llmReason: text("llm_reason").notNull(),
  // 판정 시점 스냅숏 { degree, reception, nodeCount, corpusAxis? } / add는 { arxivId, title, year }
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  decidedAt: timestamp("decided_at"),
});

// 이정표 평가 런 (자동: ready +5 / 수동 버튼 — 스펙 §4.3)
export const evaluationRuns = pgTable("evaluation_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  trigger: text("trigger", { enum: ["auto", "manual"] }).notNull(),
  status: text("status", { enum: ["pending", "running", "done", "failed"] }).notNull().default("pending"),
  stats: jsonb("stats").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  finishedAt: timestamp("finished_at"),
});
```

- [ ] **Step 4: 마이그레이션 생성 + 내용 검증**

Run: `npm run db:generate`
Expected: `drizzle/0005_<이름>.sql` 생성. 내용 확인 — 다음이 전부 있어야 한다:
- `CREATE TABLE "milestone_proposals"` (paper_id FK cascade 포함)
- `CREATE TABLE "evaluation_runs"`
- `ALTER TABLE "papers" ADD COLUMN "is_milestone" boolean DEFAULT false NOT NULL;`
- `ALTER TABLE "papers" ADD COLUMN "fields" jsonb DEFAULT '[]'::jsonb NOT NULL;`
- `ALTER TABLE "papers" ADD COLUMN "corpus_axis" text;` (+ corpus_reason, org)

그 외 문장(다른 테이블 변경)이 섞여 있으면 **0004 스냅숏 드리프트**다 — 멈추고 diff 원인을 파악할 것 (지난번 edges_ordered CHECK 누락 전례).

- [ ] **Step 5: 테스트 통과 확인**

Run: `npx vitest run tests/db/corpus-schema.test.ts`
Expected: PASS (5개)

- [ ] **Step 6: 기존 스키마 테스트 회귀 확인**

Run: `npx vitest run tests/db/schema.test.ts tests/db/wiki-schema.test.ts`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add src/db/schema.ts drizzle/ tests/db/corpus-schema.test.ts
git commit -m "feat: 0005 — papers 코퍼스 메타·isMilestone + milestone_proposals·evaluation_runs"
```

---

### Task 2: 코퍼스 데이터 파일 골격 + 무결성 테스트

**Files:**
- Create: `src/corpus/entries.ts`
- Test: `tests/corpus/entries.test.ts`

큐레이션 전체(~100편)는 Task 8에서 **메인 세션이** 작성한다. 이 태스크는 타입 + 재수록 11편(이미 DB에 실물화된 구 이정표 — 코퍼스 메타 백필용) + 무결성 테스트만.

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/corpus/entries.test.ts` 생성:

```ts
import { describe, it, expect } from "vitest";
import { CORPUS } from "@/corpus/entries";

describe("CORPUS 데이터 무결성", () => {
  it("모든 항목에 arxivId가 있고 중복이 없다", () => {
    const ids = CORPUS.map((c) => c.arxivId);
    expect(ids.every((id) => /^\d{4}\.\d{4,5}$/.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("출판일은 YYYY-MM 형식이고 2013-01~2026-12 범위다", () => {
    for (const c of CORPUS) {
      expect(c.publicationDate).toMatch(/^\d{4}-\d{2}$/);
      expect(c.publicationDate >= "2013-01" && c.publicationDate <= "2026-12").toBe(true);
    }
  });

  it("fields는 비어있지 않고 reason은 10자 이상이다", () => {
    for (const c of CORPUS) {
      expect(c.fields.length).toBeGreaterThan(0);
      expect(c.reason.length).toBeGreaterThanOrEqual(10);
      expect(c.title).toBeTruthy();
      expect(c.venue).toBeTruthy();
      expect(c.authors).toBeTruthy();
    }
  });

  it("axis는 4개 축 중 하나다", () => {
    for (const c of CORPUS) {
      expect(["award", "impact", "direction", "trend"]).toContain(c.axis);
    }
  });

  // 큐레이션 완료(Task 8) 전 골격 단계의 하한. Task 8에서 90~120으로 강화한다.
  it("최소 11편(재수록 구 이정표)을 담는다", () => {
    expect(CORPUS.length).toBeGreaterThanOrEqual(11);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/corpus/entries.test.ts`
Expected: FAIL — `@/corpus/entries` 모듈 없음

- [ ] **Step 3: entries.ts 작성**

`src/corpus/entries.ts` 생성:

```ts
/** 코퍼스 큐레이션 — 2016→2026 임팩트 논문 (스펙 §3.1~3.2).
 * 시작점은 코드가 아닌 데이터. 선정 축: award(oral/best급) | impact(사후 임팩트) |
 * direction(빅테크 방향성) | trend(유명 인사 발 트렌드).
 * arXiv 필수 — 전원 fetch_pdf 자동 실물화. Nature 전용(AlphaGo, AlphaGo Zero, AlphaFold2)은 제외(스펙 §3.2).
 * 앞 11편은 구 이정표 시드에서 재수록(이미 DB에 실물화됨 — seedCorpus가 코퍼스 메타만 백필). */

export type CorpusAxis = "award" | "impact" | "direction" | "trend";

export type CorpusEntry = {
  title: string;
  arxivId: string; // 필수 — YYMM.NNNNN
  publicationDate: string; // YYYY-MM
  authors: string;
  venue: string; // award 근거 명기: "NeurIPS 2017 (oral)" 등
  org?: string; // 소속 — 방향성 추적용 (OpenAI/Google/Meta/DeepMind/...)
  fields: string[]; // 분야 — 트렌드 시각화·통계
  axis: CorpusAxis;
  reason: string; // 선정 사유 한 줄 — 사용자 검토 근거 + 플랜 B 평가 입력
};

export const CORPUS: CorpusEntry[] = [
  // ── 재수록: 구 이정표 시드의 실물화 11편 (2013~2022) ──
  {
    title: "Efficient Estimation of Word Representations in Vector Space",
    arxivId: "1301.3781",
    publicationDate: "2013-01",
    authors: "Tomas Mikolov, Kai Chen, Greg Corrado, Jeffrey Dean",
    venue: "ICLR Workshop 2013",
    org: "Google",
    fields: ["NLP", "Embedding"],
    axis: "impact",
    reason: "Word2Vec — 단어 임베딩을 대중화해 신경망 NLP 시대를 연 사후 임팩트.",
  },
  {
    title: "Generative Adversarial Networks",
    arxivId: "1406.2661",
    publicationDate: "2014-06",
    authors: "Ian J. Goodfellow, et al.",
    venue: "NeurIPS 2014",
    fields: ["Generative"],
    axis: "impact",
    reason: "GAN — 생성자·판별자 경쟁이라는 생성 모델 패러다임의 출발점.",
  },
  {
    title: "Adam: A Method for Stochastic Optimization",
    arxivId: "1412.6980",
    publicationDate: "2014-12",
    authors: "Diederik P. Kingma, Jimmy Ba",
    venue: "ICLR 2015",
    fields: ["Optimization"],
    axis: "impact",
    reason: "Adam — 사실상 모든 딥러닝 학습의 기본 옵티마이저가 된 사후 임팩트.",
  },
  {
    title: "Deep Residual Learning for Image Recognition",
    arxivId: "1512.03385",
    publicationDate: "2015-12",
    authors: "Kaiming He, Xiangyu Zhang, Shaoqing Ren, Jian Sun",
    venue: "CVPR 2016 (best paper)",
    org: "Microsoft",
    fields: ["Vision"],
    axis: "award",
    reason: "ResNet — CVPR 2016 best paper. 잔차 연결로 초심층 학습을 실용화.",
  },
  {
    title: "Attention Is All You Need",
    arxivId: "1706.03762",
    publicationDate: "2017-06",
    authors: "Ashish Vaswani, et al.",
    venue: "NeurIPS 2017",
    org: "Google",
    fields: ["NLP", "Architecture"],
    axis: "impact",
    reason: "Transformer — 어텐션 단일 구조로 현대 LLM 전체의 토대가 된 사후 임팩트.",
  },
  {
    title: "Deep Contextualized Word Representations (ELMo)",
    arxivId: "1802.05365",
    publicationDate: "2018-02",
    authors: "Matthew E. Peters, et al.",
    venue: "NAACL 2018 (best paper)",
    org: "AI2",
    fields: ["NLP"],
    axis: "award",
    reason: "ELMo — NAACL 2018 best paper. 문맥적 표현으로 사전학습 전환점.",
  },
  {
    title: "BERT: Pre-training of Deep Bidirectional Transformers",
    arxivId: "1810.04805",
    publicationDate: "2018-10",
    authors: "Jacob Devlin, Ming-Wei Chang, Kenton Lee, Kristina Toutanova",
    venue: "NAACL 2019 (best paper)",
    org: "Google",
    fields: ["NLP", "LLM"],
    axis: "award",
    reason: "BERT — NAACL 2019 best paper. 양방향 사전학습으로 NLP 벤치마크 전면 갱신.",
  },
  {
    title: "Scaling Laws for Neural Language Models",
    arxivId: "2001.08361",
    publicationDate: "2020-01",
    authors: "Jared Kaplan, et al.",
    venue: "arXiv 2020",
    org: "OpenAI",
    fields: ["LLM", "Scaling"],
    axis: "direction",
    reason: "스케일링 법칙 — OpenAI의 '크게 만들면 된다' 방향성을 정량화한 문서.",
  },
  {
    title: "Language Models are Few-Shot Learners (GPT-3)",
    arxivId: "2005.14165",
    publicationDate: "2020-05",
    authors: "Tom B. Brown, et al.",
    venue: "NeurIPS 2020 (best paper)",
    org: "OpenAI",
    fields: ["LLM"],
    axis: "award",
    reason: "GPT-3 — NeurIPS 2020 best paper. few-shot 인컨텍스트 학습 실증.",
  },
  {
    title: "Learning Transferable Visual Models From Natural Language (CLIP)",
    arxivId: "2103.00020",
    publicationDate: "2021-02",
    authors: "Alec Radford, et al.",
    venue: "ICML 2021",
    org: "OpenAI",
    fields: ["Multimodal", "Vision"],
    axis: "direction",
    reason: "CLIP — 이미지·텍스트 대조학습. OpenAI 멀티모달 방향의 기점.",
  },
  {
    title: "Training Language Models to Follow Instructions (InstructGPT)",
    arxivId: "2203.02155",
    publicationDate: "2022-03",
    authors: "Long Ouyang, et al.",
    venue: "NeurIPS 2022",
    org: "OpenAI",
    fields: ["LLM", "Alignment"],
    axis: "direction",
    reason: "InstructGPT — RLHF 정렬. ChatGPT의 직접 전신이 된 OpenAI 방향성.",
  },
  // ── Task 8에서 큐레이션 계속 (2016→2026, 연도별 점증 배분) ──
];
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npx vitest run tests/corpus/entries.test.ts`
Expected: PASS (5개)

- [ ] **Step 5: Commit**

```bash
git add src/corpus/entries.ts tests/corpus/entries.test.ts
git commit -m "feat: 코퍼스 데이터 골격 — CorpusEntry 타입 + 재수록 11편 + 무결성 테스트"
```

---

### Task 3: seedCorpus

**Files:**
- Create: `src/corpus/seed.ts`
- Test: `tests/corpus/seed.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/corpus/seed.test.ts` 생성:

```ts
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs } from "@/db/schema";
import { CORPUS } from "@/corpus/entries";
import { seedCorpus } from "@/corpus/seed";

describe("seedCorpus", () => {
  it("코퍼스를 external 논문으로 만들고 fetch_pdf를 큐잉한다", async () => {
    const db = await createTestDb();
    await seedCorpus(db);
    const rows = await db.select().from(papers);
    expect(rows.length).toBe(CORPUS.length);
    expect(rows.every((p) => p.kind === "external")).toBe(true);
    expect(rows.every((p) => p.status === "processing")).toBe(true);
    expect(rows.every((p) => p.isMilestone === false)).toBe(true); // 지위는 플랜 B가 부여
    const first = rows.find((p) => p.arxivId === CORPUS[0].arxivId)!;
    expect(first.fields).toEqual(CORPUS[0].fields);
    expect(first.corpusAxis).toBe(CORPUS[0].axis);
    expect(first.corpusReason).toBe(CORPUS[0].reason);
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "fetch_pdf"));
    expect(jobs.length).toBe(CORPUS.length);
  });

  it("두 번 실행해도 논문·잡이 중복되지 않는다 (idempotent)", async () => {
    const db = await createTestDb();
    await seedCorpus(db);
    await seedCorpus(db);
    const rows = await db.select().from(papers);
    expect(rows.length).toBe(CORPUS.length);
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "fetch_pdf"));
    expect(jobs.length).toBe(CORPUS.length);
  });

  it("이미 존재하는 논문(재수록 구 이정표)에는 코퍼스 메타만 백필하고 새 행을 만들지 않는다", async () => {
    const db = await createTestDb();
    const c = CORPUS[0];
    const [existing] = await db
      .insert(papers)
      .values({ kind: "external", status: "ready", title: c.title, arxivId: c.arxivId, pdfPath: "/tmp/x.pdf" })
      .returning();
    await seedCorpus(db);
    const same = await db.select().from(papers).where(eq(papers.arxivId, c.arxivId));
    expect(same).toHaveLength(1);
    expect(same[0].id).toBe(existing.id);
    expect(same[0].fields).toEqual(c.fields); // 백필됨
    expect(same[0].corpusAxis).toBe(c.axis);
    expect(same[0].status).toBe("ready"); // 기존 상태는 건드리지 않음
  });

  it("pdfPath가 이미 있으면 fetch_pdf를 큐잉하지 않는다", async () => {
    const db = await createTestDb();
    const c = CORPUS[0];
    await db
      .insert(papers)
      .values({ kind: "external", status: "ready", title: c.title, arxivId: c.arxivId, pdfPath: "/tmp/x.pdf" });
    await seedCorpus(db);
    const jobs = await db.select().from(ingestJobs);
    const forExisting = jobs.filter((j) => j.step === "fetch_pdf");
    expect(forExisting.length).toBe(CORPUS.length - 1); // 기존 1편 제외 전원
  });

  it("pending fetch_pdf가 있으면 다시 큐잉하지 않는다", async () => {
    const db = await createTestDb();
    await seedCorpus(db); // 전원 fetch_pdf pending 상태
    await seedCorpus(db); // 재실행
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "fetch_pdf"));
    expect(jobs.length).toBe(CORPUS.length);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/corpus/seed.test.ts`
Expected: FAIL — `@/corpus/seed` 모듈 없음

- [ ] **Step 3: seed.ts 작성**

`src/corpus/seed.ts` 생성:

```ts
import { eq, and, inArray } from "drizzle-orm";
import { papers, ingestJobs } from "@/db/schema";
import type { Db } from "@/db/client";
import { CORPUS } from "./entries";

/** 코퍼스를 external 논문으로 시드하고 fetch_pdf로 실물화한다 (스펙 §3.4).
 * arxivId로 idempotent. 스텁 위키 페이지는 만들지 않는다 — 파이프라인 wiki 스텝이 실물 기반으로 생성. */
export async function seedCorpus(db: Db): Promise<void> {
  for (const c of CORPUS) {
    const existing = await db.select().from(papers).where(eq(papers.arxivId, c.arxivId));
    let paperRow: typeof papers.$inferSelect;
    if (existing.length > 0) {
      paperRow = existing[0];
      // 재수록(구 이정표 실물화분): 코퍼스 메타가 비어 있으면 백필. 상태·본문은 건드리지 않는다.
      if (paperRow.corpusAxis === null) {
        await db
          .update(papers)
          .set({ fields: c.fields, corpusAxis: c.axis, corpusReason: c.reason, org: c.org ?? null })
          .where(eq(papers.id, paperRow.id));
      }
    } else {
      const [inserted] = await db
        .insert(papers)
        .values({
          kind: "external",
          status: "processing", // fetch_pdf → extract → …가 채운다
          title: c.title,
          publicationDate: c.publicationDate,
          arxivId: c.arxivId,
          venue: c.venue,
          fields: c.fields,
          corpusAxis: c.axis,
          corpusReason: c.reason,
          org: c.org ?? null,
        })
        .returning();
      paperRow = inserted;
    }
    // 실물화 큐잉 — seedMilestones의 재큐잉 가드 계승: pdfPath 있으면 스킵,
    // 진행 중(fetch_pdf/extract) 잡이 있으면 스킵 → 재부팅 idempotent.
    if (!paperRow.pdfPath) {
      const active = await db
        .select()
        .from(ingestJobs)
        .where(and(eq(ingestJobs.paperId, paperRow.id), inArray(ingestJobs.status, ["pending", "running"])));
      const hasActiveFetchOrExtract = active.some((j) => j.step === "fetch_pdf" || j.step === "extract");
      if (!hasActiveFetchOrExtract) {
        await db.insert(ingestJobs).values({ paperId: paperRow.id, step: "fetch_pdf" });
      }
    }
  }
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npx vitest run tests/corpus/seed.test.ts`
Expected: PASS (5개)

- [ ] **Step 5: Commit**

```bash
git add src/corpus/seed.ts tests/corpus/seed.test.ts
git commit -m "feat: seedCorpus — arxivId idempotent 시드 + 코퍼스 메타 백필 + fetch_pdf 큐잉"
```

---

### Task 4: cleanupLegacyMilestones

**Files:**
- Create: `src/corpus/cleanup.ts`
- Test: `tests/corpus/cleanup.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/corpus/cleanup.test.ts` 생성:

```ts
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, wikiPages, wikiLinks, edges, ingestJobs, activityLog } from "@/db/schema";
import { cleanupLegacyMilestones } from "@/corpus/cleanup";

describe("cleanupLegacyMilestones", () => {
  it("PDF 없는 구 이정표를 위키·링크·로그와 함께 삭제한다", async () => {
    const db = await createTestDb();
    const [dummy] = await db
      .insert(papers)
      .values({ kind: "milestone", title: "Turing 1950", status: "ready" })
      .returning();
    const [other] = await db.insert(papers).values({ title: "Other" }).returning();
    await db.insert(wikiPages).values({
      slug: "paper-turing-1950",
      type: "paper",
      title: "Turing 1950",
      content: "스텁",
      paperId: dummy.id,
      history: [],
    });
    await db.insert(wikiLinks).values({ fromSlug: "concept-x", toSlug: "paper-turing-1950" });
    await db.insert(edges).values(
      dummy.id <= other.id
        ? { srcId: dummy.id, dstId: other.id, type: "semantic", weight: 70 }
        : { srcId: other.id, dstId: dummy.id, type: "semantic", weight: 70 },
    );
    await db.insert(ingestJobs).values({ paperId: dummy.id, step: "wiki", status: "done" });
    await db.insert(activityLog).values({ action: "wiki_update", detail: "스텁 생성", paperId: dummy.id });

    await cleanupLegacyMilestones(db);

    expect(await db.select().from(papers).where(eq(papers.id, dummy.id))).toHaveLength(0);
    expect(await db.select().from(wikiPages)).toHaveLength(0);
    expect(await db.select().from(wikiLinks)).toHaveLength(0);
    expect(await db.select().from(edges)).toHaveLength(0); // FK cascade
    expect(await db.select().from(ingestJobs)).toHaveLength(0); // FK cascade
    expect(await db.select().from(activityLog)).toHaveLength(0);
    // 무관한 논문은 생존
    expect(await db.select().from(papers).where(eq(papers.id, other.id))).toHaveLength(1);
  });

  it("실물화된(pdfPath 있는) 구 이정표는 삭제하지 않고 external로 강등한다", async () => {
    const db = await createTestDb();
    const [hydrated] = await db
      .insert(papers)
      .values({ kind: "milestone", title: "Transformer", pdfPath: "/tmp/t.pdf", status: "ready" })
      .returning();
    await cleanupLegacyMilestones(db);
    const [after] = await db.select().from(papers).where(eq(papers.id, hydrated.id));
    expect(after.kind).toBe("external");
    expect(after.pdfPath).toBe("/tmp/t.pdf"); // 본문·상태 무손상
    expect(after.status).toBe("ready");
  });

  it("대상이 없으면 no-op이다 (idempotent — 부팅마다 실행 가능)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ kind: "uploaded", title: "Normal" });
    await cleanupLegacyMilestones(db);
    await cleanupLegacyMilestones(db);
    const rows = await db.select().from(papers);
    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe("uploaded");
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/corpus/cleanup.test.ts`
Expected: FAIL — `@/corpus/cleanup` 모듈 없음

- [ ] **Step 3: cleanup.ts 작성**

`src/corpus/cleanup.ts` 생성:

```ts
import { inArray, isNull, and, sql } from "drizzle-orm";
import { papers, wikiPages, wikiLinks, activityLog } from "@/db/schema";
import type { Db } from "@/db/client";

/** 구 이정표 시드(kind='milestone')의 일회성 정리 (스펙 §3.6). idempotent — 부팅마다 호출해도 안전.
 * 1) PDF를 못 얻은 더미(pdfPath null) 삭제 — 스텁 위키·백링크·활동로그는 FK가 set null이라 명시 삭제,
 *    edges·ingest_jobs·paper_reception·embeddings·highlights는 cascade로 함께 삭제된다.
 * 2) 실물화된 나머지는 external로 강등 — 이정표 지위는 papers.isMilestone이 담당(승인된 제안만 부여).
 * kind 비교는 sql 리터럴 — Task 7에서 enum에서 'milestone'이 빠진 뒤에도 레거시 행을 다뤄야 한다. */
export async function cleanupLegacyMilestones(db: Db): Promise<void> {
  const dummies = await db
    .select({ id: papers.id })
    .from(papers)
    .where(and(sql`${papers.kind} = 'milestone'`, isNull(papers.pdfPath)));
  if (dummies.length > 0) {
    const ids = dummies.map((p) => p.id);
    const pages = await db
      .select({ slug: wikiPages.slug })
      .from(wikiPages)
      .where(inArray(wikiPages.paperId, ids));
    const slugs = pages.map((p) => p.slug);
    if (slugs.length > 0) {
      await db.delete(wikiLinks).where(inArray(wikiLinks.fromSlug, slugs));
      await db.delete(wikiLinks).where(inArray(wikiLinks.toSlug, slugs));
      await db.delete(wikiPages).where(inArray(wikiPages.paperId, ids));
    }
    await db.delete(activityLog).where(inArray(activityLog.paperId, ids));
    await db.delete(papers).where(inArray(papers.id, ids));
  }
  await db.execute(sql`update papers set kind = 'external' where kind = 'milestone'`);
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npx vitest run tests/corpus/cleanup.test.ts`
Expected: PASS (3개)

- [ ] **Step 5: Commit**

```bash
git add src/corpus/cleanup.ts tests/corpus/cleanup.test.ts
git commit -m "feat: cleanupLegacyMilestones — 더미 이정표 연쇄 삭제 + 실물화분 external 강등"
```

---

### Task 5: instrumentation 전환 + 구 시드 제거

**Files:**
- Modify: `src/instrumentation.ts`
- Delete: `src/milestones/seed.ts`, `tests/milestones/seed.test.ts`, `tests/milestones/seed-hydration.test.ts`

구 시드의 fetch_pdf 재큐잉 가드 커버리지는 Task 3의 seedCorpus 테스트가 대체한다.

- [ ] **Step 1: instrumentation.ts 수정**

`src/instrumentation.ts`의 5~6행:

```ts
    const { seedMilestones } = await import("@/milestones/seed");
    await seedMilestones(db); // idempotent — 이정표 논문/위키 페이지 보장
```

를 다음으로 교체:

```ts
    const { cleanupLegacyMilestones } = await import("@/corpus/cleanup");
    const { seedCorpus } = await import("@/corpus/seed");
    await cleanupLegacyMilestones(db); // 구 이정표 시드 정리 (일회성·idempotent — 코퍼스 안착 후 제거 가능)
    await seedCorpus(db); // idempotent — 코퍼스 논문 보장 + fetch_pdf 실물화
```

- [ ] **Step 2: 구 시드·테스트 삭제**

```bash
git rm src/milestones/seed.ts tests/milestones/seed.test.ts tests/milestones/seed-hydration.test.ts
```

- [ ] **Step 3: 참조 잔재 확인**

Run: `grep -rn "milestones/seed\|seedMilestones\|MILESTONES" src tests`
Expected: 출력 없음 (있으면 그 파일도 수정)

- [ ] **Step 4: tsc + 관련 테스트**

Run: `npx tsc --noEmit && npx vitest run tests/corpus`
Expected: tsc 에러 없음, corpus 테스트 PASS

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: 부팅 시드를 seedCorpus로 교체 — 구 이정표 시드 제거, cleanup 선행"
```

---

### Task 6: 그래프·타임라인 isMilestone 전환 + AttachPdf 일반화

**Files:**
- Modify: `src/graph/query.ts`, `src/app/graph/graph-client.tsx`, `src/graph/timeline.ts`, `src/app/timeline/timeline-client.tsx`, `src/app/wiki/[slug]/page.tsx`
- Test: `tests/graph/query.test.ts`, `tests/graph/timeline.test.ts` (수정)

- [ ] **Step 1: 테스트를 isMilestone 기준으로 수정 (먼저 — 실패 확인용)**

`tests/graph/query.test.ts`: `kind: "milestone"`으로 insert하는 곳(10행, 39행)을 `isMilestone: true`로, `?.kind).toBe("milestone")` 검증(16행)을 `?.isMilestone).toBe(true)`로 바꾼다.

`tests/graph/timeline.test.ts`: 10행 insert를 `{ title: "Older", publicationDate: "1950", isMilestone: true }`로, 14행을 `expect(items[0].isMilestone).toBe(true);`로 바꾼다.

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/graph/query.test.ts tests/graph/timeline.test.ts`
Expected: FAIL — GraphNode/TimelineItem에 `isMilestone` 없음

- [ ] **Step 3: query.ts 수정**

`src/graph/query.ts`:
- `GraphNode`의 `kind: string;`을 `isMilestone: boolean; // 이정표 지위 (금테) — kind(출처)와 분리`로 교체
- select에 `kind: papers.kind` 대신 `isMilestone: papers.isMilestone` (첫 번째 Promise.all 쿼리)
- nodes 매핑의 `kind: p.kind,`를 `isMilestone: p.isMilestone,`로

- [ ] **Step 4: graph-client.tsx 수정**

`src/app/graph/graph-client.tsx`:
- 141행: `ctx.strokeStyle = n.kind === "milestone" ? "#f39c12" : "#888";` → `ctx.strokeStyle = n.isMilestone ? "#f39c12" : "#888";`
- nodeCanvasObject 파라미터 타입의 `kind?: string;` → `isMilestone?: boolean;`
- 104행 범례: `테두리 <span style={{ color: "#f39c12" }}>■</span>이정표 <span style={{ color: "#888" }}>■</span>업로드` → `테두리 <span style={{ color: "#f39c12" }}>■</span>이정표 <span style={{ color: "#888" }}>■</span>일반`

- [ ] **Step 5: timeline.ts / timeline-client.tsx 수정**

`src/graph/timeline.ts`: `TimelineItem`의 `kind: string;` → `isMilestone: boolean;`, select의 `kind: papers.kind` → `isMilestone: papers.isMilestone`, 매핑의 `kind: r.kind` → `isMilestone: r.isMilestone`.

`src/app/timeline/timeline-client.tsx`: 49행 `const color = it.kind === "milestone" ? "#f39c12" : "#3498db";` → `const color = it.isMilestone ? "#f39c12" : "#3498db";`, 67~68행 범례 "업로드 논문" → "일반 논문".

- [ ] **Step 6: AttachPdf 조건 일반화**

`src/app/wiki/[slug]/page.tsx`:
- 21행 주석: `// 연결된 논문이 PDF 없는 이정표면 지정 업로드 UI를 노출한다.` → `// 연결된 논문에 PDF가 없으면 지정 업로드 UI를 노출한다 (fetch_pdf 영구 실패 시 수동 구제 통로).`
- 26행: `const showAttach = attachable?.kind === "milestone" && !attachable.pdfPath;` → `const showAttach = !!attachable && !attachable.pdfPath;`

- [ ] **Step 7: 테스트 통과 + tsc 확인**

Run: `npx vitest run tests/graph && npx tsc --noEmit`
Expected: PASS (graph 전체), tsc 에러 없음

- [ ] **Step 8: Commit**

```bash
git add src/graph/query.ts src/app/graph/graph-client.tsx src/graph/timeline.ts src/app/timeline/timeline-client.tsx "src/app/wiki/[slug]/page.tsx" tests/graph/query.test.ts tests/graph/timeline.test.ts
git commit -m "feat: 그래프·타임라인 금색을 isMilestone으로 전환, AttachPdf를 !pdfPath로 일반화"
```

---

### Task 7: kind enum 축소 + 잔재 정리

**Files:**
- Modify: `src/db/schema.ts:6`, `src/ingest/steps.ts:75`(주석), `tests/ingest/attach-pdf.test.ts`, `tests/wiki/generate-rename.test.ts`, `tests/ingest/queue.test.ts`, `tests/ingest/retry.test.ts`

drizzle text enum은 TS 힌트뿐이라 마이그레이션은 없다. 대신 `"milestone"`을 쓰는 모든 코드·테스트를 같은 커밋에서 바꿔야 tsc green.

- [ ] **Step 1: schema.ts enum 축소**

`src/db/schema.ts` 6행:

```ts
  kind: text("kind", { enum: ["uploaded", "external", "milestone"] }).notNull().default("uploaded"),
```

→

```ts
  // kind = 출처만: uploaded(사용자 업로드) | external(자동 수집 — 코퍼스 시드, add 제안 승인분).
  // 이정표 지위는 isMilestone. 'milestone' 값은 폐기 — 레거시 행은 cleanupLegacyMilestones가 강등한다.
  kind: text("kind", { enum: ["uploaded", "external"] }).notNull().default("uploaded"),
```

- [ ] **Step 2: 테스트의 kind:"milestone" 교체**

- `tests/ingest/attach-pdf.test.ts` 13행: `{ kind: "milestone", title: "Turing" }` → `{ kind: "external", title: "Turing" }`, 25행: `expect(after.kind).toBe("milestone");` → `expect(after.kind).toBe("external");` (11행 테스트명 "기존 milestone에"는 "기존 논문에"로)
- `tests/wiki/generate-rename.test.ts` 26행·68행: `kind: "milestone"` → `kind: "external"`
- `tests/ingest/queue.test.ts` 71행: `kind: "milestone"` → `kind: "external"`
- `tests/ingest/retry.test.ts` 23행: `kind: "milestone"` → `kind: "external"`

- [ ] **Step 3: steps.ts 주석 갱신**

`src/ingest/steps.ts` 75행의 `TODO(dup)` 주석에서 `kind='milestone'` 언급을 현재 모델로 수정 — 예: "meta.arxivId가 기존 external(코퍼스) 논문과 겹치면"으로. 주석만이므로 의미가 정확해지게 자유 조정.

- [ ] **Step 4: 잔재 grep**

Run: `grep -rn '"milestone"' src tests`
Expected: `src/corpus/cleanup.ts`의 sql 리터럴(`= 'milestone'`은 작은따옴표라 안 걸림)과 문서 외 출력 없음. 걸리면 그 파일도 수정.

- [ ] **Step 5: tsc + 전체 테스트**

Run: `npx tsc --noEmit && npm test`
Expected: tsc 에러 없음, 전체 PASS (~200초. 기존 178개에서 milestones 테스트 삭제·corpus 테스트 추가로 총수 변동 — 실패 0이면 OK)

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "refactor: kind enum에서 milestone 폐기 — 출처(kind)와 지위(isMilestone) 분리 완결"
```

---

### Task 8: 코퍼스 큐레이션 완성 (메인 세션 전용 — 서브에이전트 금지)

**Files:**
- Modify: `src/corpus/entries.ts` (~90편 추가), `tests/corpus/entries.test.ts` (개수 강화)

큐레이션은 Claude(메인 세션)의 학습 지식으로 작성하고 **사용자 내용 검토**를 거친다. 코드 리뷰가 아니라 목록의 내용(연도·분야·기관 균형, 선정 사유 타당성) 검토다.

- [ ] **Step 1: 연도별 배분 목표에 맞춰 ~90편 추가 작성**

배분 가이드(스펙 §3.2, 합 ~105±15 — 재수록 11편 포함):

| 연도 | 편수 | 분야 무게중심 |
|---|---|---|
| ~2015 (재수록) | 4 | Word2Vec·GAN·Adam·ResNet |
| 2016 | 5~6 | Vision·RL·NMT |
| 2017 | 6~7 | Transformer(재수록)·RL·Vision |
| 2018 | 6~7 | 사전학습 NLP(ELMo·BERT 재수록) |
| 2019 | 7~8 | LLM 스케일·Vision |
| 2020 | 8~9 | GPT-3(재수록)·Diffusion·ViT |
| 2021 | 8~9 | CLIP(재수록)·Codex·멀티모달 |
| 2022 | 9~10 | InstructGPT(재수록)·CoT·Diffusion |
| 2023 | 10~12 | LLaMA·GPT-4·Agent 태동 |
| 2024 | 10~12 | 멀티모달·추론·World model |
| 2025 | 11~14 | 추론 모델·Agent·효율화 |
| 2026 초 | 3~5 | 컷오프(2026-01)까지 아는 것만 |

각 항목 규칙: arXiv ID 실재 확인 가능한 것만(불확실하면 제외), venue에 award 근거 명기, direction 논문은 org 필수, trend 논문은 reason에 발화자 명기(예: "LeCun이 제창한 JEPA 계열"), Nature 전용(AlphaGo·AlphaGo Zero·AlphaFold2)은 제외.

- [ ] **Step 2: 개수 테스트 강화**

`tests/corpus/entries.test.ts`의 마지막 테스트를 교체:

```ts
  it("코퍼스는 90~120편이다 (스펙 §2: ~100±15)", () => {
    expect(CORPUS.length).toBeGreaterThanOrEqual(90);
    expect(CORPUS.length).toBeLessThanOrEqual(120);
  });
```

- [ ] **Step 3: 무결성 테스트 통과 확인**

Run: `npx vitest run tests/corpus/entries.test.ts`
Expected: PASS

- [ ] **Step 4: 사용자 검토 게이트 (필수 — 통과 전 커밋 금지)**

사용자에게 목록을 연도별로 요약 제시(편수·분야 분포·org 분포 + 전체 목록). 사용자가 추가/삭제/사유 수정 요청 시 반영 후 재제시. **승인 후에만 다음 단계로.**

- [ ] **Step 5: Commit**

```bash
git add src/corpus/entries.ts tests/corpus/entries.test.ts
git commit -m "feat: 코퍼스 큐레이션 완성 — 2016→2026 ~100편 (사용자 검토 완료)"
```

---

### Task 9: 병합 + 1차 배치 투입·검증 (운영)

**Files:** 코드 변경 없음 (운영 절차)

- [ ] **Step 1: 최종 검증 후 master 병합**

```bash
npx tsc --noEmit && npm test
git checkout master && git merge feature/plan-a-corpus
git branch -d feature/plan-a-corpus
```

(superpowers:finishing-a-development-branch 스킬 절차를 따른다 — 병합 방식은 사용자 확인.)

- [ ] **Step 2: S2_API_KEY 확인 (사용자)**

`.env.local`에 `S2_API_KEY=`가 없으면 사용자에게 발급 요청: https://www.semanticscholar.org/product/api (무료). 코드는 이미 지원(`src/ingest/semantic-scholar.ts:34`). **키 없이 100편을 투입하면 429 폭풍 재현** — 키 확보 전엔 투입하지 않는다.

- [ ] **Step 3: 1차 배치 투입**

투입 조절은 코드가 아니라 데이터 커밋 단위로 한다(스펙 §3.7): Task 8 완성본에서 **연대 초반 ~25편만 남긴 entries.ts로 임시 커밋** → `.next` 삭제 후 dev 기동(`npm run dev`) → 워커가 fetch_pdf부터 순차 소화.

- [ ] **Step 4: 소화 상태 검증 (반복 확인)**

```bash
docker exec ah-db-1 psql -U paperwiki -d paperwiki -c "select status, count(*) from papers group by status;" -c "select step, status, count(*) from ingest_jobs group by step, status order by step, status;"
```

Expected: 시간이 지나며 fetch_pdf/extract/… done 증가, papers ready 증가. failed가 나오면 error 컬럼 확인 — 429면 백오프 재시도를 기다리고, 그 외면 진단 후 진행.

- [ ] **Step 5: 잔여 투입**

1차 배치가 대부분 ready면 전체 entries.ts로 되돌린 커밋 → dev 재기동 → 나머지 ~75편 소화(하룻밤). 다음날 같은 쿼리로 최종 검증: ready ≈ 코퍼스 전체 + 기존 업로드분.

- [ ] **Step 6: 완료 보고**

그래프(`/graph`)·타임라인(`/timeline`)에서 노드 ~100개 확인. 이정표 금테는 **0개가 정상**(플랜 B 승인 전). citation 엣지가 생겼는지 확인 — 생겼으면 백로그(엣지 0 진단)의 자연 해소를 기록, 여전히 0이면 백로그 유지.

---

## 셀프 리뷰 결과 (작성 시 반영 완료)

- 스펙 §3 전 항목이 태스크에 매핑됨: 3.1~3.2(Task 2·8), 3.3(Task 6·7), 3.4(Task 3·5), 3.5(Task 1), 3.6(Task 4·5), 3.7(Task 9). §5의 플랜 A분(AttachPdf·isMilestone 전환)은 Task 6.
- 타입 일관성: `CorpusEntry`(Task 2) ↔ `seedCorpus`(Task 3) 필드 일치, `isMilestone`(Task 1) ↔ Task 6 사용 일치, `cleanupLegacyMilestones`(Task 4) ↔ Task 5 import 일치 확인.
- 함정 명시: enum 축소는 참조 코드와 단일 커밋(Task 7), cleanup의 sql 리터럴(enum 축소 후에도 동작), 테스트 DB는 drizzle/*.sql 자동 적용, 429는 키 선행.
