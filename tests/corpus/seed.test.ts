import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, ingestJobs } from "@/db/schema";
import { CORPUS } from "@/corpus/entries";
import { seedCorpus, seedCorpusOnBoot } from "@/corpus/seed";
import fs from "node:fs";
import path from "node:path";

describe("seedCorpus", () => {
  it("코퍼스를 external 논문으로 만들고 fetch_pdf를 큐잉한다", async () => {
    const db = await createTestDb();
    await seedCorpus(db);
    const rows = await db.select().from(papers);
    expect(rows.length).toBe(CORPUS.length);
    expect(rows.every((p) => p.kind === "external")).toBe(true);
    expect(rows.every((p) => p.status === "processing")).toBe(true);
    expect(rows.every((p) => p.isMilestone === false)).toBe(true); // 지위는 플랜 B가 부여
    expect(rows.every((p) => p.entryVia === "seed" && p.entryBy === "job")).toBe(true); // 입장 경로(0068)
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
    expect(same[0].entryVia).toBeNull(); // 입장 경로도 덮지 않는다 — 기존 행은 0068 백필의 몫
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

// 2026-12-02 사용자 "1번 2번 진행해주고 2번은 관련해서 설치할 때 물어볼 수 있게" — 부팅 시드는 서재가 비었을 때 한 번만(지운 시드 논문이
// 다음 기동에 되살아나지 않는다) · `.env.local`의 SEED_CORPUS=off면 넣지 않는다(설치 때 묻는다 — docs/INSTALL.md 2.2).
describe("seedCorpusOnBoot — 빈 서재에 한 번만 · 끄기", () => {
  it("빈 서재면 코퍼스를 넣는다", async () => {
    const db = await createTestDb();
    expect(await seedCorpusOnBoot(db, {})).toBe("seeded");
    expect(await db.select().from(papers)).toHaveLength(CORPUS.length);
  });

  it("논문이 하나라도 있으면 넣지 않는다 — 지운 시드 논문은 다음 기동에 되살아나지 않는다", async () => {
    const db = await createTestDb();
    await seedCorpusOnBoot(db, {});
    await db.delete(papers).where(eq(papers.arxivId, CORPUS[0].arxivId));
    expect(await seedCorpusOnBoot(db, {})).toBe("not_empty");
    expect(await db.select().from(papers).where(eq(papers.arxivId, CORPUS[0].arxivId))).toHaveLength(0);
    expect(await db.select().from(papers)).toHaveLength(CORPUS.length - 1);
  });

  it("사람이 넣은 논문만 있어도(덤프로 옮긴 서재 등) 넣지 않는다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ title: "내 논문", arxivId: "2501.00001" });
    expect(await seedCorpusOnBoot(db, {})).toBe("not_empty");
    expect(await db.select().from(papers)).toHaveLength(1);
  });

  it("SEED_CORPUS=off(0·false·no — 대소문자 무관)면 빈 서재여도 넣지 않는다 · 그 밖의 값과 빈 값은 넣는다", async () => {
    for (const v of ["off", "OFF", "0", "false", "no"]) {
      const db = await createTestDb();
      expect(await seedCorpusOnBoot(db, { SEED_CORPUS: v })).toBe("off");
      expect(await db.select().from(papers)).toHaveLength(0);
    }
    for (const v of ["on", "1", "", undefined]) {
      const db = await createTestDb();
      expect(await seedCorpusOnBoot(db, { SEED_CORPUS: v })).toBe("seeded");
    }
  });

  it("웹 부팅(src/instrumentation.ts)은 seedCorpusOnBoot만 부른다 — 기동마다 코퍼스를 보장하던 seedCorpus 직접 호출로 돌아가지 않게", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src/instrumentation.ts"), "utf8");
    expect(src).toMatch(/seedCorpusOnBoot\(db\)/);
    expect(src).not.toMatch(/\bseedCorpus\(db\)/);
  });
});
