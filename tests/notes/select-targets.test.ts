import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, paperNotes, methods, paperMethods, ingestJobs } from "@/db/schema";
import { selectNoteTargets, selectSuggestTargets, selectTargetsForMode, countBacklog } from "@/notes/select-targets";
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
    expect(await countBacklog(db)).toBe(0);

    // running도 같다("아직 돌고 있는 일")
    await db.update(ingestJobs).set({ status: "running" }).where(eq(ingestJobs.paperId, busy.id));
    expect(await selectNoteTargets(db, 10)).toEqual([]);
    expect(await countBacklog(db)).toBe(0);

    // done/failed만 남으면 기다릴 것이 없다 — failed가 논문을 굶기지 않는다
    await db.update(ingestJobs).set({ status: "failed" }).where(eq(ingestJobs.paperId, busy.id));
    await db.insert(ingestJobs).values({ paperId: busy.id, step: "graph", status: "done" });
    expect((await selectNoteTargets(db, 10)).map((o) => o.id)).toEqual([busy.id]);
    expect(await countBacklog(db)).toBe(1);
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

/** 노트가 없는 편 = A 전용 대상. */
async function mkAOnly(title: string, extra: object = {}) {
  const [p] = await mkPaper(db, title, extra);
  return p;
}
/** 노트는 현행 A로 최신이지만 B 버전만 낡은 편 = B 전용 대상. */
async function mkBOnly(title: string, extra: object = {}) {
  const [p] = await mkPaper(db, title, extra);
  await insertNote(p.id, { suggestVersion: "h1-3" });
  return p;
}
/** A 버전·B 버전이 동시에 낡은 편 = 양쪽 큐에 뜨는 논문(NOTE_PROMPT_VERSION/SUGGEST_PROMPT_VERSION 동시 인상 시). */
async function mkDual(title: string, extra: object = {}) {
  const [p] = await mkPaper(db, title, extra);
  await insertNote(p.id, { promptVersion: "h1-3", suggestVersion: "h1-3" });
  return p;
}

/**
 * Pass D 후보 1종(개념 + 논문 1편 링크 + 그 논문의 노트). 검토 이력이 없으니 게이트의 두 조건 모두에서 후보다.
 *
 * 노트가 필요한 이유: D 게이트의 재료는 링크가 아니라 **링크 ∧ 노트**다(enrich-targets.ts의
 * `linkedEntities`) — 발췌가 노트에서만 나오므로 노트 없는 논문은 후보를 만들지 않는다.
 * 그 논문은 `status`·`mapStatus`·`fullText`가 없어 A·B 후보 질의(`candidates`)에 애초에 안 걸리므로
 * 노트를 붙여도 아래 A·B 예산 단언은 그대로다(이 파일의 관심사는 큐별 예산 배분이다).
 */
async function mkEnrich(slug: string) {
  const [m] = await db.insert(methods).values({ name: slug, slug }).returning();
  const [p] = await db.insert(papers).values({ title: `${slug}-paper` }).returning();
  await insertNote(p.id);
  await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id });
  return m;
}

// 예약 러너(`--stage` 없음 = all)가 B 큐를 못 비우던 결함의 회귀 방어.
// 예산 규칙: limit은 "그 회차에 손대는 논문 총수"다 — A를 먼저 채우고 남은 만큼만 B.
//   (A는 claude -p를 2회, B는 1회 부른다. 큐마다 limit을 따로 적용하면 회차 호출 수가 예고 없이 는다.)
// D 큐만 **예산이 별개**다(enrichLimit) — 단위가 논문이 아니라 개념·분야이고, 개념 1종은 claude -p
// 1회라 논문 예산에 섞으면 회차 호출 수 예측이 깨진다(설계 §8).
describe("selectTargetsForMode", () => {
  it("mode note: A 큐만 — B·D는 비운다(기존 동작 유지)", async () => {
    const aOnly = await mkAOnly("a1");
    await mkBOnly("b1");
    await mkEnrich("m1");
    const out = await selectTargetsForMode(db, "note", 10, 10);
    expect(out.aTargets.map((t) => t.id)).toEqual([aOnly.id]);
    expect(out.bTargets).toEqual([]);
    expect(out.dTargets).toEqual([]); // 예산이 있어도 mode note는 D를 안 돈다
  });

  it("mode suggest: B 큐만 — A·D는 비운다(기존 동작 유지)", async () => {
    await mkAOnly("a1");
    const b1 = await mkBOnly("b1");
    await mkEnrich("m1");
    const out = await selectTargetsForMode(db, "suggest", 10, 10);
    expect(out.aTargets).toEqual([]);
    expect(out.bTargets.map((t) => t.id)).toEqual([b1.id]);
    expect(out.dTargets).toEqual([]);
  });

  it("all: A가 limit을 다 쓰면 B는 0편(예산은 두 큐의 합)", async () => {
    await mkAOnly("a1");
    await mkAOnly("a2");
    await mkBOnly("b1");
    const out = await selectTargetsForMode(db, "all", 2, 0);
    expect(out.aTargets).toHaveLength(2);
    expect(out.bTargets).toEqual([]);
  });

  it("all: A가 일부만 쓰면 남은 예산만큼만 B", async () => {
    await mkAOnly("a1");
    await mkBOnly("b1");
    await mkBOnly("b2");
    await mkBOnly("b3");
    const out = await selectTargetsForMode(db, "all", 3, 0);
    expect(out.aTargets).toHaveLength(1);
    expect(out.bTargets).toHaveLength(2); // 3 - 1
  });

  it("all: A 큐가 비면 B가 예산 전량을 쓴다(예약 러너가 B 백로그를 비운다 — 이 결함의 본체)", async () => {
    await mkBOnly("b1");
    await mkBOnly("b2");
    await mkBOnly("b3");
    const out = await selectTargetsForMode(db, "all", 2, 0);
    expect(out.aTargets).toEqual([]);
    expect(out.bTargets).toHaveLength(2);
  });

  it("all: 양쪽 큐에 뜬 논문은 B에서 제외한다(A 루프가 이미 A→B를 돈다)", async () => {
    const dual = await mkDual("dual");
    const b1 = await mkBOnly("b1");
    const out = await selectTargetsForMode(db, "all", 10, 0);
    expect(out.aTargets.map((t) => t.id)).toEqual([dual.id]);
    expect(out.bTargets.map((t) => t.id)).toEqual([b1.id]); // dual 없음 — 같은 회차에 B를 두 번 돌리지 않는다
  });

  // V-Task 5 Step 2b(T1 리뷰 인계): mode verify 빈손 분기의 핀. V 큐 선별은 run-verify(src/verify/)의
  // 소관이라 이 함수는 A·B·D 전부 빈손이어야 한다 — 예산이 mode verify에서 0이 되는 불변식을
  // run-budget에 기대지 않고 여기서 명시한다(select-targets.ts의 mode verify 분기 주석).
  it("mode verify: A·B·D 큐 전부 빈손 — 후보·예산이 있어도 이 함수는 V 큐를 모른다", async () => {
    await mkAOnly("a1");
    await mkBOnly("b1");
    await mkEnrich("m1");
    const out = await selectTargetsForMode(db, "verify", 10, 10);
    expect(out).toEqual({ aTargets: [], bTargets: [], dTargets: [] });
  });

  it("all: 겹쳐 제외된 자리는 다음 B 후보가 메운다(남은 예산을 놀리지 않는다)", async () => {
    // createdAt으로 순위를 못박는다 — dual이 B 순위 1위라, B를 '남은 예산'만큼만 길어오면 자리가 빈다.
    const b0 = await mkBOnly("b0", { createdAt: new Date("2020-01-01") });
    const b1 = await mkBOnly("b1", { createdAt: new Date("2020-01-02") });
    const b2 = await mkBOnly("b2", { createdAt: new Date("2020-01-03") });
    const dual = await mkDual("dual", { createdAt: new Date("2020-01-09") });
    const out = await selectTargetsForMode(db, "all", 3, 0);
    expect(out.aTargets.map((t) => t.id)).toEqual([dual.id]);
    expect(out.bTargets.map((t) => t.id)).toEqual([b2.id, b1.id]); // b0은 예산 밖
    expect(out.bTargets.map((t) => t.id)).not.toContain(b0.id);
  });
});

// 논문 예산과 개념 예산은 **각자** 적용된다. 합계만 보는 단언은 한쪽이 0이어도 통과하므로
// 여기서는 두 숫자를 서로 다르게 주고 각 큐가 **자기 숫자만큼** 채웠는지를 본다.
describe("selectTargetsForMode — D 큐(개념 예산은 논문 예산과 별개)", () => {
  it("all은 A·B·D 세 큐를 각자 예산으로 돈다", async () => {
    await mkAOnly("a1");
    await mkAOnly("a2");
    await mkBOnly("b1");
    for (const s of ["m1", "m2", "m3", "m4", "m5"]) await mkEnrich(s);

    const out = await selectTargetsForMode(db, "all", 2, 3); // 논문 2편 · 개념 3종
    expect(out.aTargets).toHaveLength(2); // 논문 예산 2를 A가 다 쓰고
    expect(out.bTargets).toHaveLength(0); // B는 남은 0편 — 합계가 아니라 각 큐를 본다
    expect(out.dTargets).toHaveLength(3); // 개념 예산은 논문 예산(2)에 눌리지 않는다
    expect(out.dTargets.map((t) => t.slug)).toEqual(["m1", "m2", "m3"]);
  });

  it("논문 큐가 비어 있어도 D는 자기 예산을 쓴다(D는 '남은 논문 예산'을 받지 않는다)", async () => {
    for (const s of ["m1", "m2", "m3"]) await mkEnrich(s);
    const out = await selectTargetsForMode(db, "all", 0, 2);
    expect(out.aTargets).toEqual([]);
    expect(out.bTargets).toEqual([]);
    expect(out.dTargets).toHaveLength(2);
  });

  it("mode enrich: D 큐만 — A·B는 비운다(논문 예산이 남아 있어도 논문을 건드리지 않는다)", async () => {
    await mkAOnly("a1");
    await mkBOnly("b1");
    await mkEnrich("m1");
    const out = await selectTargetsForMode(db, "enrich", 10, 5);
    expect(out.aTargets).toEqual([]);
    expect(out.bTargets).toEqual([]);
    expect(out.dTargets.map((t) => t.slug)).toEqual(["m1"]);
  });

  // 기본값이 0(끔)이라 이 성질이 곧 "이 커밋이 예약 러너를 자동으로 켜지 않는다"의 보증이다.
  it("개념 예산 0이면 후보가 있어도 D를 한 종도 돌지 않는다(0 = 끔)", async () => {
    for (const s of ["m1", "m2", "m3"]) await mkEnrich(s);
    expect((await selectTargetsForMode(db, "all", 10, 0)).dTargets).toEqual([]);
    expect((await selectTargetsForMode(db, "enrich", 10, 0)).dTargets).toEqual([]);
    // 후보 자체는 존재한다 — 0이 "후보가 없다"가 아니라 "예산이 없다"임을 못박는다.
    expect((await selectTargetsForMode(db, "enrich", 10, 1)).dTargets).toHaveLength(1);
  });
});

/**
 * T9 리뷰 R1 ② — 데몬은 30초마다 "백로그가 있나"를 묻는다. 그 물음에 selectNoteTargets를 쓰면
 * **전 논문의 full_text를 프로세스로 끌어와 sha256을 돌린다**(후보 질의가 본문을 select한다).
 * 판정만 필요한 자리는 SQL이 세게 한다 — 그래서 이 함수는 결과가 아니라 **수**만 돌려준다.
 * 아래 핀들은 "JS 선별과 같은 답을 주는가"를 두 경로로 대조한다.
 */
describe("countBacklog — 백로그 수(SQL 판정)", () => {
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
    expect(await countBacklog(db)).toBe(2);
  });

  it("원문이 바뀌면(sourceHash 불일치) 센다 — SQL 해시와 JS 해시가 같은 값이어야 성립한다", async () => {
    const [p] = await mkPaper(db, "P", { fullText: "새 본문" });
    await insertNote(p.id, { sourceHash: sourceHashOf("옛 본문") });
    expect(await countBacklog(db)).toBe(1);
  });

  it("promptVersion이 낡아도 센다", async () => {
    const [p] = await mkPaper(db, "P");
    await insertNote(p.id, { promptVersion: "h1-3" });
    expect(await countBacklog(db)).toBe(1);
  });

  it("suggestVersion이 null이어도 센다(is distinct from — NULL이 조용히 빠지지 않는다)", async () => {
    const [p] = await mkPaper(db, "P");
    await insertNote(p.id, { suggestVersion: null });
    expect(await countBacklog(db)).toBe(1);
  });

  it("제외 조건은 선별과 같다(shelved·본문 없음·ready 아님)", async () => {
    await mkPaper(db, "shelved", { mapStatus: "shelved" });
    await mkPaper(db, "본문 없음", { fullText: null });
    await mkPaper(db, "미완", { status: "processing" });
    expect(await countBacklog(db)).toBe(0);
  });

  it("전부 최신이면 0(데몬이 대기로 간다)", async () => {
    const [p] = await mkPaper(db, "P");
    await insertNote(p.id);
    expect(await countBacklog(db)).toBe(0);
  });

  it("억제 중인 논문은 빼고 센다(리뷰 R2 — 실패 억제가 백로그 판정에 보여야 비싼 선별이 안 되살아난다)", async () => {
    const [a] = await mkPaper(db, "A");
    const [b] = await mkPaper(db, "B");
    expect(await countBacklog(db)).toBe(2);
    expect(await countBacklog(db, [a.id])).toBe(1);
    expect(await countBacklog(db, [a.id, b.id])).toBe(0);
    expect(await countBacklog(db, [])).toBe(2); // 빈 배열은 조건 없음(모두 센다)
  });

  it("SQL 해시 = JS sourceHashOf(한글 포함 — utf8 인코딩이 어긋나면 전량이 영구 재생성 대상이 된다)", async () => {
    const text = "한글 본문 — mixed ascii 123";
    const [p] = await mkPaper(db, "P", { fullText: text });
    await insertNote(p.id, { sourceHash: sourceHashOf(text) }); // JS가 만든 해시
    // SQL이 같은 값을 만들지 않으면 이 논문이 영원히 note 대상으로 잡힌다(= 무한 재생성).
    expect(await countBacklog(db)).toBe(0);
    expect(await selectNoteTargets(db, 10)).toEqual([]);
  });
});
