import { describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs, paperAuthors, authors } from "@/db/schema";
import { runNextJob, resetStaleJobs, type StepRegistry } from "@/ingest/queue";
import { makeSteps } from "@/ingest/steps";
import { eq } from "drizzle-orm";
import type { PaperMeta } from "@/ingest/semantic-scholar";

const META: PaperMeta = {
  s2Id: "abc",
  title: "Attention Is All You Need",
  abstract: "abs",
  venue: "NeurIPS",
  publicationDate: "2017-06-12",
  arxivId: "1706.03762",
  authors: [{ name: "Ashish Vaswani", affiliation: "Google Brain", affiliations: ["Google Brain"], authorId: null }],
  citationCount: null, influentialCitationCount: null, referenceCount: null,
  fieldsOfStudy: [], tldr: null, doi: null, openAccessPdfUrl: null, publicationVenue: null,
};

import { RATE_MAX_ATTEMPTS, retryDelayFor } from "@/ingest/queue";

describe("runNextJob", () => {
  it("pending 잡이 없으면 false", async () => {
    const db = await createTestDb();
    expect(await runNextJob(db, {} as StepRegistry)).toBe(false);
  });

  it("스텝 성공 시 잡을 done으로 만든다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "extract" });
    const registry: StepRegistry = { fetch_pdf: vi.fn(async () => {}), extract: vi.fn(async () => {}), metadata: vi.fn(async () => {}), embed: vi.fn(async () => {}), reception: vi.fn(async () => {}), references: vi.fn(async () => {}), graph: vi.fn(async () => {}), cwc: vi.fn(async () => {}) };
    expect(await runNextJob(db, registry)).toBe(true);
    const [job] = await db.select().from(ingestJobs);
    expect(job.status).toBe("done");
    expect(registry.extract).toHaveBeenCalledWith(db, paper.id, { lastTry: false }); // 첫 시도 — 큐가 마지막 시도인지 알려 준다(fetch_pdf가 읽는다)
  });

  it("스텝 실패 시 pending으로 되돌리고, 3회 실패하면 failed + 논문도 failed", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "extract" });
    const registry: StepRegistry = {
      fetch_pdf: vi.fn(async () => {}),
      extract: vi.fn(async () => { throw new Error("boom"); }),
      metadata: vi.fn(async () => {}),
      embed: vi.fn(async () => {}),
      reception: vi.fn(async () => {}),
      references: vi.fn(async () => {}),
      graph: vi.fn(async () => {}),
      cwc: vi.fn(async () => {}),
    };
    await runNextJob(db, registry);
    let [job] = await db.select().from(ingestJobs);
    expect(job.status).toBe("pending");
    expect(job.attempts).toBe(1);
    // 백오프로 run_after가 미뤄지므로 각 호출 전 과거로 되돌린다
    await db.update(ingestJobs).set({ runAfter: new Date(0) });
    await runNextJob(db, registry);
    await db.update(ingestJobs).set({ runAfter: new Date(0) });
    await runNextJob(db, registry);
    [job] = await db.select().from(ingestJobs);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("boom");
    const [p] = await db.select().from(papers);
    expect(p.status).toBe("failed");
  });

  it("fetch_pdf 3회 실패하면 논문도 failed (본문 없이 갇히지 않음)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ kind: "external", arxivId: "9999.99999" }).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "fetch_pdf", attempts: 2 });
    const registry = {
      fetch_pdf: vi.fn(async () => { throw new Error("HTTP 403"); }),
      extract: vi.fn(), metadata: vi.fn(), embed: vi.fn(), reception: vi.fn(), graph: vi.fn(),
    } as unknown as StepRegistry;
    await runNextJob(db, registry);
    const [job] = await db.select().from(ingestJobs);
    expect(job.status).toBe("failed");
    const [p] = await db.select().from(papers);
    expect(p.status).toBe("failed"); // fetch_pdf는 critical → 논문도 failed로 노출
  });

  it("공개 PDF 주소의 잠깐의 실패가 마지막 시도까지 이어지면 고장이 아니라 서지만 있는 논문(blocked) — WRIST 실례(2026-11-25)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ kind: "external", s2Id: "S-WRIST", openAccessPdfUrl: "https://research-repository.st-andrews.ac.uk/x.pdf" }).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "fetch_pdf", attempts: 2 });
    const real = makeSteps({
      extractPdf: vi.fn(), resolve: vi.fn(), citations: vi.fn(), references: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(),
      fetchPdfUrl: vi.fn(async () => { throw new Error("pdf url HTTP 503"); }), storageDir: os.tmpdir(),
    });
    await runNextJob(db, { fetch_pdf: real.fetch_pdf } as unknown as StepRegistry);
    const [p] = await db.select().from(papers);
    expect([p.status, p.noPdfReason, p.pdfPath]).toEqual(["processing", "blocked", null]); // failed(수집 복구 카드)가 아니다
    const js = await db.select().from(ingestJobs);
    expect(js.map((j) => [j.step, j.status]).sort()).toEqual([["fetch_pdf", "done"], ["metadata", "pending"]]);
  });

  it("run_after가 미래인 잡은 집지 않는다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({
      paperId: paper.id,
      step: "extract",
      runAfter: new Date(Date.now() + 60_000),
    });
    expect(await runNextJob(db, {} as StepRegistry)).toBe(false);
  });

  it("실패 시 지수 백오프로 run_after를 미룬다(레이트리밋이 아닌 일반 실패 — 429는 아래 별도 규칙)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "extract" });
    const registry = {
      extract: vi.fn(async () => { throw new Error("boom"); }),
      metadata: vi.fn(), reception: vi.fn(),
    } as unknown as StepRegistry;
    const before = Date.now();
    await runNextJob(db, registry);
    const [job] = await db.select().from(ingestJobs);
    expect(job.status).toBe("pending");
    // 1회 실패: 30초 * 2^0 = 30초 뒤
    expect(job.runAfter.getTime()).toBeGreaterThanOrEqual(before + 29_000);
    expect(job.runAfter.getTime()).toBeLessThan(before + 62_000);
  });

  it("레이트리밋(S2 429)은 3회 규칙이 아니라 2분 × n(상한 10분)·최대 12회 — 2026-10-20 75편 동시 인입에서 3편이 3회 만에 failed로 굳었다", async () => {
    expect(retryDelayFor(1, true)).toBe(120_000);
    expect(retryDelayFor(4, true)).toBe(480_000);
    expect(retryDelayFor(9, true)).toBe(600_000);
    expect(retryDelayFor(1, false)).toBe(30_000);
    expect(RATE_MAX_ATTEMPTS).toBe(12);
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "metadata", attempts: 2 }); // 일반 규칙이면 이번이 마지막(3회)
    const registry = {
      metadata: vi.fn(async () => { throw new Error('Semantic Scholar 429: {"message": "Too Many Requests. Please wait and try again"}'); }),
      extract: vi.fn(), reception: vi.fn(),
    } as unknown as StepRegistry;
    const before = Date.now();
    await runNextJob(db, registry);
    const [job] = await db.select().from(ingestJobs);
    expect(job.status).toBe("pending"); // failed가 아니다 — 429는 고장이 아니라 "지금은 못 받음"
    expect(job.attempts).toBe(3);
    expect(job.runAfter.getTime()).toBeGreaterThanOrEqual(before + 359_000); // 2분 × 3
    const [p] = await db.select().from(papers).where(eq(papers.id, paper.id));
    expect(p.status).not.toBe("failed");
  });

  it("비필수 스텝(embed) 최종 실패 시 다음 스텝(reception)을 이어붙인다 — 사슬 은닉 정지 방지 (07-19)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "ready" }).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "embed", attempts: 2 });
    const registry = {
      fetch_pdf: vi.fn(), extract: vi.fn(), metadata: vi.fn(),
      embed: vi.fn(async () => { throw new Error("ollama down"); }),
      reception: vi.fn(), references: vi.fn(), graph: vi.fn(), cwc: vi.fn(),
    } as unknown as StepRegistry;
    await runNextJob(db, registry);
    // embed 잡은 failed로 남아 목록에 노출 + 재시도 가능
    const embedJob = (await db.select().from(ingestJobs).where(eq(ingestJobs.step, "embed")))[0];
    expect(embedJob.status).toBe("failed");
    // 사슬 복구: reception이 pending으로 인큐되어 임베딩만 빠진 채 나머지가 완성된다
    const receptionJobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "reception"));
    expect(receptionJobs).toHaveLength(1);
    expect(receptionJobs[0].status).toBe("pending");
    // 논문은 ready 유지(비필수 실패는 등록을 막지 않음)
    const [p] = await db.select().from(papers);
    expect(p.status).toBe("ready");
  });

  it("사슬 복구는 다음 스텝 잡이 이미 있으면 중복 인큐하지 않는다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "ready" }).returning();
    await db.insert(ingestJobs).values([
      { paperId: paper.id, step: "references", attempts: 2 },
      { paperId: paper.id, step: "graph" }, // 다음 스텝이 이미 존재(pending)
    ]);
    const registry = {
      fetch_pdf: vi.fn(), extract: vi.fn(), metadata: vi.fn(), embed: vi.fn(), reception: vi.fn(),
      references: vi.fn(async () => { throw new Error("s2 500"); }),
      graph: vi.fn(), cwc: vi.fn(),
    } as unknown as StepRegistry;
    await runNextJob(db, registry);
    const graphJobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "graph"));
    expect(graphJobs).toHaveLength(1); // 중복 인큐 안 함
  });

  it("체인 말단(cwc) 최종 실패는 다음 스텝을 인큐하지 않는다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "ready" }).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "cwc", attempts: 2 });
    const registry = {
      fetch_pdf: vi.fn(), extract: vi.fn(), metadata: vi.fn(), embed: vi.fn(), reception: vi.fn(),
      references: vi.fn(), graph: vi.fn(),
      cwc: vi.fn(async () => { throw new Error("cwc 404"); }),
    } as unknown as StepRegistry;
    await runNextJob(db, registry);
    const jobs = await db.select().from(ingestJobs);
    expect(jobs).toHaveLength(1); // cwc failed 1건뿐 — 후속 없음
    expect(jobs[0].status).toBe("failed");
  });

  it("비필수 말단 스텝(graph)의 최종 실패는 논문 상태를 건드리지 않는다", async () => {
    // S-Task B2 갱신 근거: 종전 대표 사례가 wiki 스텝이었으나 스텝 제거로 현행 어휘의 말단
    // 비필수 스텝인 graph로 교체 — 핀하는 계약(비필수 최종 실패 ≠ 논문 failed, 스펙 §8)은 동일.
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "ready" }).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "graph", attempts: 2 });
    const registry = {
      extract: vi.fn(), metadata: vi.fn(), reception: vi.fn(),
      graph: vi.fn(async () => { throw new Error("boom"); }),
    } as unknown as StepRegistry;
    await runNextJob(db, registry);
    const jobs = await db.select().from(ingestJobs);
    // 길이 1 = 사슬 이어붙임 없음 — CHAIN_NEXT에 graph 항목(구 graph→wiki)이 복원되면 여기서 빨개진다.
    expect(jobs).toHaveLength(1);
    expect(jobs[0].status).toBe("failed");
    const [p] = await db.select().from(papers);
    expect(p.status).toBe("ready"); // 지도 반영 실패는 논문 등록을 막지 않는다 (스펙 §8)
  });

  it("은퇴 스텝(RETIRED_STEPS의 구 wiki) 잔존 pending 잡은 재시도 없이 done으로 종결한다 (S-Task B2 방어)", async () => {
    // 과거 원장 행 존치 관례로 step='wiki' 행은 enum에 남는다(schema.ts 주석) — 제거 배포 직전
    // graph가 인큐한 pending 창이나 retryPaper가 되살린 옛 failed 행이 큐에 걸려도 무해해야 한다.
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "ready" }).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "wiki" });
    const registry = { graph: vi.fn(), cwc: vi.fn() } as unknown as StepRegistry;
    expect(await runNextJob(db, registry)).toBe(true);
    const [job] = await db.select().from(ingestJobs);
    expect(job.status).toBe("done");
    expect(job.attempts).toBe(0); // 실행 시도 자체가 없다
    expect(registry.graph).not.toHaveBeenCalled();
    const [p] = await db.select().from(papers);
    expect(p.status).toBe("ready");
  });

  it("명부 밖 미등록 스텝은 명시 failed — 배선 누락은 삼키지 않고 신호로 남긴다 (S-Task B2 리뷰)", async () => {
    // 미등록 스텝을 전부 done으로 삼키면, enum·인큐만 추가하고 레지스트리 등록을 빠뜨린 새 스텝이
    // 무관측 영구 미실행이 된다 — 은퇴 명부(RETIRED_STEPS) 밖이면 failed + error 마킹이어야 한다.
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "ready" }).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "cwc" });
    const registry = { graph: vi.fn() } as unknown as StepRegistry; // cwc 배선 누락 시뮬레이션
    expect(await runNextJob(db, registry)).toBe(true);
    const [job] = await db.select().from(ingestJobs);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("레지스트리 밖 스텝");
    const [p] = await db.select().from(papers);
    expect(p.status).toBe("ready"); // 논문 상태는 건드리지 않는다(배선 문제 ≠ 논문 문제)
  });
});

describe("오염된 에러 메시지 견고성 (NUL 포함 PDF 실측 사고)", () => {
  it("extract가 NUL(\\u0000) 섞인 텍스트를 반환해도 정화해 저장한다", async () => {
    const db = await createTestDb();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-nul-test-"));
    const pdfPath = path.join(dir, "t.pdf");
    fs.writeFileSync(pdfPath, "%PDF-fake");
    const [paper] = await db.insert(papers).values({ pdfPath }).returning();
    const steps = makeSteps({
      extractPdf: vi.fn(async () => ({ firstPage: "a\u0000b", fullText: "a\u0000b\n\nc", pages: ["a\u0000b", "c"] })),
      resolve: vi.fn(async () => null),
      citations: vi.fn(), references: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(), storageDir: os.tmpdir(),
    });
    await steps.extract(db, paper.id); // NUL이 정화되지 않으면 Postgres 22021로 throw
    const [p] = await db.select().from(papers);
    expect(p.fullText).toBe("ab\n\nc");
    expect(p.firstPage).toBe("ab");
    expect(p.pages).toEqual(["ab", "c"]);
  });

  it("스텝 에러 메시지에 NUL·거대 파라미터가 있어도 실패 기록이 성공한다 (좀비 방지)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "extract", attempts: 2 });
    const poison = `Failed query: update\u0000 ${"x".repeat(5000)}`;
    const registry = {
      extract: vi.fn(async () => { throw new Error(poison); }),
      metadata: vi.fn(), reception: vi.fn(),
    } as unknown as StepRegistry;
    await runNextJob(db, registry); // 에러 기록 자체가 throw하면 잡이 running 좀비로 남는다
    const [job] = await db.select().from(ingestJobs);
    expect(job.status).toBe("failed");
    expect(job.error).not.toContain("\u0000");
    expect(job.error!.length).toBeLessThanOrEqual(2000);
  });
});

describe("resetStaleJobs", () => {
  it("running 상태로 남은 잡을 pending으로 되돌린다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({}).returning();
    await db.insert(ingestJobs).values({ paperId: paper.id, step: "extract", status: "running" });
    await resetStaleJobs(db);
    const [job] = await db.select().from(ingestJobs);
    expect(job.status).toBe("pending");
  });
});

describe("extract step", () => {
  it("metadata 잡을 정확히 하나만 큐에 넣는다", async () => {
    const db = await createTestDb();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-queue-test-"));
    const pdfPath = path.join(dir, "test.pdf");
    fs.writeFileSync(pdfPath, "%PDF-fake");
    const [paper] = await db.insert(papers).values({ pdfPath }).returning();
    const steps = makeSteps({
      extractPdf: vi.fn(async () => ({ firstPage: "x", fullText: "y", pages: ["y"] })),
      resolve: vi.fn(async () => null),
      citations: vi.fn(),
      references: vi.fn(),
      embed: vi.fn(),
      fetchPdf: vi.fn(),
      fetchPdfUrl: vi.fn(),
      storageDir: os.tmpdir(),
    });
    await steps.extract(db, paper.id);
    const jobs = await db.select().from(ingestJobs);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].step).toBe("metadata");
    expect(jobs[0].status).toBe("pending");
  });
});

describe("graph step", () => {
  it("사슬 말단 — 후속 잡(구 wiki)을 인큐하지 않는다 (S-Task B2)", async () => {
    // 종전엔 graph가 wiki를 인큐해 같은 논문의 rebuildEdgesForPaper가 두 번 돌았다(순수 낭비).
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ status: "ready" }).returning();
    const steps = makeSteps({
      extractPdf: vi.fn(), resolve: vi.fn(), citations: vi.fn(), references: vi.fn(),
      embed: vi.fn(), fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(), storageDir: os.tmpdir(),
    });
    await steps.graph(db, paper.id); // 임베딩 0행 — semantic 엣지 없이 무해 완주
    expect(await db.select().from(ingestJobs)).toHaveLength(0);
  });
});

describe("metadata step", () => {
  it("resolve 성공 시 논문을 ready로 만들고 저자를 저장한다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ firstPage: "whatever" }).returning();
    const steps = makeSteps({ resolve: vi.fn(async () => ({ meta: META, source: "arxiv_id" as const })), extractPdf: vi.fn(), citations: vi.fn(), references: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(), storageDir: os.tmpdir() });
    await steps.metadata(db, paper.id);
    const [p] = await db.select().from(papers);
    expect(p.status).toBe("ready");
    expect(p.title).toBe("Attention Is All You Need");
    expect(p.venue).toBe("NeurIPS");
    const pa = await db.select().from(paperAuthors).where(eq(paperAuthors.paperId, paper.id));
    expect(pa).toHaveLength(1);
    // S2 소속 문자열은 첫 쪽 소속 칸에 쓰지 않는다(기관 스펙 §15.1). authors.s2_affiliations로도 가지 않는다 — 이 S2 항목은 저자 id 없이
    // 이름만 왔다(META authorId null): 그 프로필 문자열이 이 저자 행의 것인지 대조할 키가 없다(paper-authors.ts ③ — 채움 갈래는 그 테스트).
    expect(pa[0].affiliation).toBeNull();
    const [a] = await db.select().from(authors);
    expect(a.name).toBe("Ashish Vaswani");
    expect(a.s2Affiliations).toEqual([]);
  });

  it("resolve 실패 시 needs_review", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ firstPage: "x" }).returning();
    const steps = makeSteps({ resolve: vi.fn(async () => null), extractPdf: vi.fn(), citations: vi.fn(), references: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(), storageDir: os.tmpdir() });
    await steps.metadata(db, paper.id);
    const [p] = await db.select().from(papers);
    expect(p.status).toBe("needs_review");
  });

  it("논문이 없으면 not found 에러", async () => {
    const db = await createTestDb();
    const steps = makeSteps({ resolve: vi.fn(async () => ({ meta: META, source: "arxiv_id" as const })), extractPdf: vi.fn(), citations: vi.fn(), references: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(), storageDir: os.tmpdir() });
    await expect(steps.metadata(db, randomUUID())).rejects.toThrow(/not found/);
  });

  it("재실행돼도 저자가 중복 저장되지 않는다 (재시도 안전성)", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ firstPage: "x" }).returning();
    const steps = makeSteps({ resolve: vi.fn(async () => ({ meta: META, source: "arxiv_id" as const })), extractPdf: vi.fn(), citations: vi.fn(), references: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(), storageDir: os.tmpdir() });
    await steps.metadata(db, paper.id);
    await steps.metadata(db, paper.id);
    const pa = await db.select().from(paperAuthors).where(eq(paperAuthors.paperId, paper.id));
    expect(pa).toHaveLength(1);
    const allAuthors = await db.select().from(authors);
    expect(allAuthors).toHaveLength(1);
  });

  it("resolve 성공 시 embed 잡을 정확히 1개 enqueue한다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ firstPage: "x" }).returning();
    const steps = makeSteps({ resolve: vi.fn(async () => ({ meta: META, source: "arxiv_id" as const })), extractPdf: vi.fn(), citations: vi.fn(), references: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(), storageDir: os.tmpdir() });
    await steps.metadata(db, paper.id);
    const jobs = await db.select().from(ingestJobs).where(eq(ingestJobs.step, "embed"));
    expect(jobs).toHaveLength(1);
  });

  it("needs_review면 embed를 enqueue하지 않는다", async () => {
    const db = await createTestDb();
    const [paper] = await db.insert(papers).values({ firstPage: "x" }).returning();
    const steps = makeSteps({ resolve: vi.fn(async () => null), extractPdf: vi.fn(), citations: vi.fn(), references: vi.fn(), embed: vi.fn(), fetchPdf: vi.fn(), fetchPdfUrl: vi.fn(), storageDir: os.tmpdir() });
    await steps.metadata(db, paper.id);
    expect(await db.select().from(ingestJobs)).toHaveLength(0);
  });
});
