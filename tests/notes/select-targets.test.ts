import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, paperNotes } from "@/db/schema";
import { selectPassATargets, selectPassBTargets } from "@/notes/select-targets";
import { sourceHashOf } from "@/notes/ingest-note";
import { PASS_A_VERSION, PASS_B_VERSION } from "@/notes/prompts";

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => { db = await createTestDb(); });

/** 노트 1행 삽입 — 기본은 "현행 A로 만들어졌고 현행 B가 처리한" 완전 최신 노트. */
const insertNote = (paperId: string, extra: Partial<{ promptVersion: string; passBVersion: string | null; sourceHash: string }> = {}) =>
  db.insert(paperNotes).values({
    paperId, sections: {}, signals: {}, contextSnapshot: {}, model: "m",
    promptVersion: PASS_A_VERSION, sourceHash: sourceHashOf("x"), passBVersion: PASS_B_VERSION, ...extra,
  });

const mkPaper = (db_: typeof db, t: string, extra: object = {}) =>
  db_.insert(papers).values({ title: t, status: "ready", mapStatus: "active", fullText: "x", ...extra }).returning();

describe("selectPassATargets", () => {
  it("노트 없는 ready+active+fullText 논문만, pinned 우선, limit 적용", async () => {
    const [plain] = await mkPaper(db, "plain");
    const [pinned] = await mkPaper(db, "pinned", { queueState: "pinned" });
    await mkPaper(db, "no-text", { fullText: null }); // 제외
    const [noted] = await mkPaper(db, "noted");
    await insertNote(noted.id); // 최신 노트 있음 — 제외
    const out = await selectPassATargets(db, 10);
    expect(out.map((o) => o.id)).toEqual([pinned.id, plain.id]); // pinned 우선
    expect(await selectPassATargets(db, 1)).toHaveLength(1);
  });

  it("sourceHash 불일치(원문 변경) 논문은 재생성 대상", async () => {
    const [p] = await mkPaper(db, "P", { fullText: "new text" });
    await insertNote(p.id, { sourceHash: sourceHashOf("old text") });
    expect((await selectPassATargets(db, 10)).map((o) => o.id)).toEqual([p.id]);
  });

  it("promptVersion(Pass A) 불일치는 재생성 대상", async () => {
    const [p] = await mkPaper(db, "P");
    await insertNote(p.id, { promptVersion: "h1-3" });
    expect((await selectPassATargets(db, 10)).map((o) => o.id)).toEqual([p.id]);
  });

  // 이 분리의 존재 이유 — Pass B 프롬프트만 고쳤을 때 비싼 Pass A(본문 전량 투입)가 재실행되면 안 된다.
  it("passBVersion이 낡아도 Pass A 대상이 되지 않는다(A 보호 — 분리의 핵심)", async () => {
    const [p] = await mkPaper(db, "P");
    await insertNote(p.id, { passBVersion: "h1-3" });
    expect(await selectPassATargets(db, 10)).toEqual([]);
    expect((await selectPassBTargets(db, 10)).map((o) => o.id)).toEqual([p.id]); // B만 재큐잉
  });
});

describe("selectPassBTargets", () => {
  // 🔴 무손 불변: 마이그레이션이 기존 103편의 pass_b_version을 현행 값으로 백필하므로,
  // 이 변경을 병합해도 Pass B가 한 편도 재실행되지 않아야 한다.
  it("백필된 기존 노트(passBVersion=현행)는 B 대상이 아니다(마이그레이션 무손)", async () => {
    const [p] = await mkPaper(db, "P");
    await insertNote(p.id); // 백필 결과와 동일한 상태
    expect(await selectPassBTargets(db, 10)).toEqual([]);
  });

  it("passBVersion이 null이면 B 대상(Pass A 재실행이 B를 무효화한 상태)", async () => {
    const [p] = await mkPaper(db, "P");
    await insertNote(p.id, { passBVersion: null });
    expect((await selectPassBTargets(db, 10)).map((o) => o.id)).toEqual([p.id]);
  });

  it("passBVersion이 현행과 다르면 B 대상(B 프롬프트 개정 시 의도된 재큐잉)", async () => {
    const [p] = await mkPaper(db, "P");
    await insertNote(p.id, { passBVersion: "h1-3" });
    expect((await selectPassBTargets(db, 10)).map((o) => o.id)).toEqual([p.id]);
  });

  it("노트가 없으면 B 대상이 아니다(B는 저장된 노트를 입력으로 쓴다)", async () => {
    await mkPaper(db, "no-note");
    expect(await selectPassBTargets(db, 10)).toEqual([]);
  });

  it("pinned 우선·limit 적용은 A와 같은 규칙을 재사용한다", async () => {
    const [plain] = await mkPaper(db, "plain");
    const [pinned] = await mkPaper(db, "pinned", { queueState: "pinned" });
    await insertNote(plain.id, { passBVersion: null });
    await insertNote(pinned.id, { passBVersion: null });
    expect((await selectPassBTargets(db, 10)).map((o) => o.id)).toEqual([pinned.id, plain.id]);
    expect(await selectPassBTargets(db, 1)).toHaveLength(1);
  });
});
