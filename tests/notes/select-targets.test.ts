import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, paperNotes, ingestJobs } from "@/db/schema";
import { selectNoteTargets, selectSuggestTargets, countPaperQueue } from "@/notes/select-targets";
import { sourceHashOf } from "@/notes/ingest-note";
import { NOTE_PROMPT_VERSION, SUGGEST_PROMPT_VERSION } from "@/notes/prompts";

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => { db = await createTestDb(); });

/** 노트 1행 삽입 — 기본은 "현행 A로 만들어졌고 현행 B가 처리한" 완전 최신 노트. */
const insertNote = (paperId: string, extra: Partial<{ promptVersion: string; suggestVersion: string | null; sourceHash: string }> = {}) =>
  db.insert(paperNotes).values({
    paperId, sections: {}, signals: {}, contextSnapshot: {}, model: "m",
    promptVersion: NOTE_PROMPT_VERSION, sourceHash: sourceHashOf("x"), suggestVersion: SUGGEST_PROMPT_VERSION, ...extra,
  });

const mkPaper = (db_: typeof db, t: string, extra: object = {}) =>
  db_.insert(papers).values({ title: t, status: "ready", mapStatus: "active", fullText: "x", ...extra }).returning();

describe("selectNoteTargets", () => {
  it("노트 없는 ready+active+fullText 논문만, pinned 우선, limit 적용", async () => {
    const [plain] = await mkPaper(db, "plain");
    const [pinned] = await mkPaper(db, "pinned", { queueState: "pinned" });
    await mkPaper(db, "no-text", { fullText: null }); // 제외
    const [noted] = await mkPaper(db, "noted");
    await insertNote(noted.id); // 최신 노트 있음 — 제외
    const out = await selectNoteTargets(db, 10);
    expect(out.map((o) => o.id)).toEqual([pinned.id, plain.id]); // pinned 우선
    expect(await selectNoteTargets(db, 1)).toHaveLength(1);
  });

  it("sourceHash 불일치(원문 변경) 논문은 재생성 대상", async () => {
    const [p] = await mkPaper(db, "P", { fullText: "new text" });
    await insertNote(p.id, { sourceHash: sourceHashOf("old text") });
    expect((await selectNoteTargets(db, 10)).map((o) => o.id)).toEqual([p.id]);
  });

  it("promptVersion(Pass A) 불일치는 재생성 대상", async () => {
    const [p] = await mkPaper(db, "P");
    await insertNote(p.id, { promptVersion: "h1-3" });
    expect((await selectNoteTargets(db, 10)).map((o) => o.id)).toEqual([p.id]);
  });

  // 이 분리의 존재 이유 — Pass B 프롬프트만 고쳤을 때 비싼 Pass A(본문 전량 투입)가 재실행되면 안 된다.
  it("suggestVersion이 낡아도 Pass A 대상이 되지 않는다(A 보호 — 분리의 핵심)", async () => {
    const [p] = await mkPaper(db, "P");
    await insertNote(p.id, { suggestVersion: "h1-3" });
    expect(await selectNoteTargets(db, 10)).toEqual([]);
    expect((await selectSuggestTargets(db, 10)).map((o) => o.id)).toEqual([p.id]); // B만 재큐잉
  });

  // 스펙 §3.3 — 입장 대기(pending_entry)도 노트 대상이다. 종전 조건(mapStatus='active')은
  // "분류 확인 전엔 노트가 안 만들어진다"를 뜻했는데(실측 §2), 새 여정은 분류 확인이 곧 입장이라
  // 그 조건을 두면 사람이 카드를 누르기 전까진 즉시 처리(D9)가 영원히 안 일어난다. 빼는 것은 shelved만.
  it("mapStatus pending_entry 논문도 대상이다(입장 대기 ≠ 제외 — D9 즉시 처리)", async () => {
    const [p] = await mkPaper(db, "pending", { mapStatus: "pending_entry" });
    expect((await selectNoteTargets(db, 10)).map((o) => o.id)).toEqual([p.id]);
  });

  it("mapStatus shelved 논문만 제외한다", async () => {
    await mkPaper(db, "shelved", { mapStatus: "shelved" });
    expect(await selectNoteTargets(db, 10)).toEqual([]);
  });

  /**
   * 최종 리뷰 I-1 — `status='ready'`는 metadata 스텝 직후에 붙는데 references·graph는 그 뒤에도
   * pending으로 남는다. 그 창에서 노트를 만들면 FactPackage의 인용 이웃이 **빈 채로 굳는다**
   * (노트는 sourceHash·promptVersion이 같으면 재생성되지 않는다 — D9·§7.8).
   * failed는 제외 조건에 넣지 않는다: 비필수 스텝이 영구 실패한 논문이 노트를 영영 못 받는다.
   * 선별과 백로그 판정이 **같은 답**을 내야 한다(어긋나면 데몬이 30초마다 헛걸음한다).
   */
  it("pending 잡이 남은 ready 논문은 대상·백로그 아님, 잡이 done/failed뿐이면 대상", async () => {
    const [busy] = await mkPaper(db, "busy");
    await db.insert(ingestJobs).values({ paperId: busy.id, step: "references", status: "pending" });
    expect(await selectNoteTargets(db, 10)).toEqual([]);
    expect(await backlog(db)).toBe(0);

    // running도 같다("아직 돌고 있는 일")
    await db.update(ingestJobs).set({ status: "running" }).where(eq(ingestJobs.paperId, busy.id));
    expect(await selectNoteTargets(db, 10)).toEqual([]);
    expect(await backlog(db)).toBe(0);

    // done/failed만 남으면 기다릴 것이 없다 — failed가 논문을 굶기지 않는다
    await db.update(ingestJobs).set({ status: "failed" }).where(eq(ingestJobs.paperId, busy.id));
    await db.insert(ingestJobs).values({ paperId: busy.id, step: "graph", status: "done" });
    expect((await selectNoteTargets(db, 10)).map((o) => o.id)).toEqual([busy.id]);
    expect(await backlog(db)).toBe(1);
  });

  it("suggest 대상도 같은 조건을 쓴다(후보 질의 공유)", async () => {
    const [p] = await mkPaper(db, "pending", { mapStatus: "pending_entry" });
    await insertNote(p.id, { suggestVersion: "h1-3" });
    expect((await selectSuggestTargets(db, 10)).map((o) => o.id)).toEqual([p.id]);
    const [s] = await mkPaper(db, "shelved", { mapStatus: "shelved" });
    await insertNote(s.id, { suggestVersion: "h1-3" });
    expect((await selectSuggestTargets(db, 10)).map((o) => o.id)).toEqual([p.id]); // shelved는 여전히 빠진다
  });
});

describe("selectSuggestTargets", () => {
  // 🔴 무손 불변: 마이그레이션이 기존 103편의 pass_b_version을 현행 값으로 백필하므로,
  // 이 변경을 병합해도 Pass B가 한 편도 재실행되지 않아야 한다.
  it("백필된 기존 노트(suggestVersion=현행)는 B 대상이 아니다(마이그레이션 무손)", async () => {
    const [p] = await mkPaper(db, "P");
    await insertNote(p.id); // 백필 결과와 동일한 상태
    expect(await selectSuggestTargets(db, 10)).toEqual([]);
  });

  it("suggestVersion이 null이면 B 대상(Pass A 재실행이 B를 무효화한 상태)", async () => {
    const [p] = await mkPaper(db, "P");
    await insertNote(p.id, { suggestVersion: null });
    expect((await selectSuggestTargets(db, 10)).map((o) => o.id)).toEqual([p.id]);
  });

  it("suggestVersion이 현행과 다르면 B 대상(B 프롬프트 개정 시 의도된 재큐잉)", async () => {
    const [p] = await mkPaper(db, "P");
    await insertNote(p.id, { suggestVersion: "h1-3" });
    expect((await selectSuggestTargets(db, 10)).map((o) => o.id)).toEqual([p.id]);
  });

  it("노트가 없으면 B 대상이 아니다(B는 저장된 노트를 입력으로 쓴다)", async () => {
    await mkPaper(db, "no-note");
    expect(await selectSuggestTargets(db, 10)).toEqual([]);
  });

  it("pinned 우선·limit 적용은 A와 같은 규칙을 재사용한다", async () => {
    const [plain] = await mkPaper(db, "plain");
    const [pinned] = await mkPaper(db, "pinned", { queueState: "pinned" });
    await insertNote(plain.id, { suggestVersion: null });
    await insertNote(pinned.id, { suggestVersion: null });
    expect((await selectSuggestTargets(db, 10)).map((o) => o.id)).toEqual([pinned.id, plain.id]);
    expect(await selectSuggestTargets(db, 1)).toHaveLength(1);
  });
});

/**
 * T9 리뷰 R1 ② — 데몬은 30초마다 "백로그가 있나"를 묻는다. 그 물음에 selectNoteTargets를 쓰면
 * **전 논문의 full_text를 프로세스로 끌어와 sha256을 돌린다**(후보 질의가 본문을 select한다).
 * 판정만 필요한 자리는 SQL이 세게 한다 — 그래서 이 함수는 결과가 아니라 **수**만 돌려준다.
 * 아래 핀들은 "JS 선별과 같은 답을 주는가"를 두 경로로 대조한다. 구 합계 함수(countBacklog)는 실행 구조
 * 리뉴얼 수정 라운드에서 은퇴했다 — 지금 판정은 잡 hasWork의 큐 단위 판이고, 두 큐는 겹치지 않으므로
 * (suggest 큐가 note 대기를 뺀다) 합이 곧 구 합계다.
 */
async function backlog(d: typeof db, excludeIds: readonly string[] = []): Promise<number> {
  return (await countPaperQueue(d, "note", excludeIds)) + (await countPaperQueue(d, "suggest", excludeIds));
}
describe("백로그 수(SQL 판정 — countPaperQueue note + suggest)", () => {
  it("note 대상과 suggest 대상을 합쳐 센다(JS 선별의 합집합과 같다)", async () => {
    const [fresh] = await mkPaper(db, "노트 없음");                  // note 대상
    const [staleB] = await mkPaper(db, "suggest 낡음");
    await insertNote(staleB.id, { suggestVersion: "h1-3" });         // suggest 대상
    const [done] = await mkPaper(db, "최신");
    await insertNote(done.id);                                       // 대상 아님
    expect(done.id).toBeTruthy();

    const a = await selectNoteTargets(db, 100);
    const b = await selectSuggestTargets(db, 100);
    expect(new Set([...a, ...b].map((t) => t.id))).toEqual(new Set([fresh.id, staleB.id]));
    expect(await backlog(db)).toBe(2);
  });

  it("원문이 바뀌면(sourceHash 불일치) 센다 — SQL 해시와 JS 해시가 같은 값이어야 성립한다", async () => {
    const [p] = await mkPaper(db, "P", { fullText: "새 본문" });
    await insertNote(p.id, { sourceHash: sourceHashOf("옛 본문") });
    expect(await backlog(db)).toBe(1);
  });

  it("promptVersion이 낡아도 센다", async () => {
    const [p] = await mkPaper(db, "P");
    await insertNote(p.id, { promptVersion: "h1-3" });
    expect(await backlog(db)).toBe(1);
  });

  it("suggestVersion이 null이어도 센다(is distinct from — NULL이 조용히 빠지지 않는다)", async () => {
    const [p] = await mkPaper(db, "P");
    await insertNote(p.id, { suggestVersion: null });
    expect(await backlog(db)).toBe(1);
  });

  it("제외 조건은 선별과 같다(shelved·본문 없음·ready 아님)", async () => {
    await mkPaper(db, "shelved", { mapStatus: "shelved" });
    await mkPaper(db, "본문 없음", { fullText: null });
    await mkPaper(db, "미완", { status: "processing" });
    expect(await backlog(db)).toBe(0);
  });

  it("전부 최신이면 0(데몬이 대기로 간다)", async () => {
    const [p] = await mkPaper(db, "P");
    await insertNote(p.id);
    expect(await backlog(db)).toBe(0);
  });

  it("억제 중인 논문은 빼고 센다(리뷰 R2 — 실패 억제가 백로그 판정에 보여야 비싼 선별이 안 되살아난다)", async () => {
    const [a] = await mkPaper(db, "A");
    const [b] = await mkPaper(db, "B");
    expect(await backlog(db)).toBe(2);
    expect(await backlog(db, [a.id])).toBe(1);
    expect(await backlog(db, [a.id, b.id])).toBe(0);
    expect(await backlog(db, [])).toBe(2); // 빈 배열은 조건 없음(모두 센다)
  });

  it("SQL 해시 = JS sourceHashOf(한글 포함 — utf8 인코딩이 어긋나면 전량이 영구 재생성 대상이 된다)", async () => {
    const text = "한글 본문 — mixed ascii 123";
    const [p] = await mkPaper(db, "P", { fullText: text });
    await insertNote(p.id, { sourceHash: sourceHashOf(text) }); // JS가 만든 해시
    // SQL이 같은 값을 만들지 않으면 이 논문이 영원히 note 대상으로 잡힌다(= 무한 재생성).
    expect(await backlog(db)).toBe(0);
    expect(await selectNoteTargets(db, 10)).toEqual([]);
  });
});
