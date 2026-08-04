import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, paperNotes } from "@/db/schema";
import { selectPassATargets, selectPassBTargets, selectTargetsForMode } from "@/notes/select-targets";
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

/** 노트가 없는 편 = A 전용 대상. */
async function mkAOnly(title: string, extra: object = {}) {
  const [p] = await mkPaper(db, title, extra);
  return p;
}
/** 노트는 현행 A로 최신이지만 B 버전만 낡은 편 = B 전용 대상. */
async function mkBOnly(title: string, extra: object = {}) {
  const [p] = await mkPaper(db, title, extra);
  await insertNote(p.id, { passBVersion: "h1-3" });
  return p;
}
/** A 버전·B 버전이 동시에 낡은 편 = 양쪽 큐에 뜨는 논문(PASS_A/B_VERSION 동시 인상 시). */
async function mkDual(title: string, extra: object = {}) {
  const [p] = await mkPaper(db, title, extra);
  await insertNote(p.id, { promptVersion: "h1-3", passBVersion: "h1-3" });
  return p;
}

// 예약 러너(`--pass` 없음 = both)가 B 큐를 못 비우던 결함의 회귀 방어.
// 예산 규칙: limit은 "그 회차에 손대는 논문 총수"다 — A를 먼저 채우고 남은 만큼만 B.
//   (A는 claude -p를 2회, B는 1회 부른다. 큐마다 limit을 따로 적용하면 회차 호출 수가 예고 없이 는다.)
describe("selectTargetsForMode", () => {
  it("mode a: A 큐만 — B는 비운다(기존 동작 유지)", async () => {
    const aOnly = await mkAOnly("a1");
    await mkBOnly("b1");
    const out = await selectTargetsForMode(db, "a", 10);
    expect(out.aTargets.map((t) => t.id)).toEqual([aOnly.id]);
    expect(out.bTargets).toEqual([]);
  });

  it("mode b: B 큐만 — A는 비운다(기존 동작 유지)", async () => {
    await mkAOnly("a1");
    const b1 = await mkBOnly("b1");
    const out = await selectTargetsForMode(db, "b", 10);
    expect(out.aTargets).toEqual([]);
    expect(out.bTargets.map((t) => t.id)).toEqual([b1.id]);
  });

  it("both: A가 limit을 다 쓰면 B는 0편(예산은 두 큐의 합)", async () => {
    await mkAOnly("a1");
    await mkAOnly("a2");
    await mkBOnly("b1");
    const out = await selectTargetsForMode(db, "both", 2);
    expect(out.aTargets).toHaveLength(2);
    expect(out.bTargets).toEqual([]);
  });

  it("both: A가 일부만 쓰면 남은 예산만큼만 B", async () => {
    await mkAOnly("a1");
    await mkBOnly("b1");
    await mkBOnly("b2");
    await mkBOnly("b3");
    const out = await selectTargetsForMode(db, "both", 3);
    expect(out.aTargets).toHaveLength(1);
    expect(out.bTargets).toHaveLength(2); // 3 - 1
  });

  it("both: A 큐가 비면 B가 예산 전량을 쓴다(예약 러너가 B 백로그를 비운다 — 이 결함의 본체)", async () => {
    await mkBOnly("b1");
    await mkBOnly("b2");
    await mkBOnly("b3");
    const out = await selectTargetsForMode(db, "both", 2);
    expect(out.aTargets).toEqual([]);
    expect(out.bTargets).toHaveLength(2);
  });

  it("both: 양쪽 큐에 뜬 논문은 B에서 제외한다(A 루프가 이미 A→B를 돈다)", async () => {
    const dual = await mkDual("dual");
    const b1 = await mkBOnly("b1");
    const out = await selectTargetsForMode(db, "both", 10);
    expect(out.aTargets.map((t) => t.id)).toEqual([dual.id]);
    expect(out.bTargets.map((t) => t.id)).toEqual([b1.id]); // dual 없음 — 같은 회차에 B를 두 번 돌리지 않는다
  });

  it("both: 겹쳐 제외된 자리는 다음 B 후보가 메운다(남은 예산을 놀리지 않는다)", async () => {
    // createdAt으로 순위를 못박는다 — dual이 B 순위 1위라, B를 '남은 예산'만큼만 길어오면 자리가 빈다.
    const b0 = await mkBOnly("b0", { createdAt: new Date("2020-01-01") });
    const b1 = await mkBOnly("b1", { createdAt: new Date("2020-01-02") });
    const b2 = await mkBOnly("b2", { createdAt: new Date("2020-01-03") });
    const dual = await mkDual("dual", { createdAt: new Date("2020-01-09") });
    const out = await selectTargetsForMode(db, "both", 3);
    expect(out.aTargets.map((t) => t.id)).toEqual([dual.id]);
    expect(out.bTargets.map((t) => t.id)).toEqual([b2.id, b1.id]); // b0은 예산 밖
    expect(out.bTargets.map((t) => t.id)).not.toContain(b0.id);
  });
});
