/**
 * 논문 큐 SQL판(countPaperQueue·nextPaperTarget) — 잡 러너(runners/note.ts)의 hasWork·runOne 재료.
 * 계약은 셋이다: ① 선별(selectNoteTargets·selectSuggestTargets)과 **같은 답**(pinned 우선·최신순·한글 본문
 * 해시 동일성) ② suggest 큐는 note 대기 논문을 뺀다(note 잡이 이어 붙인다) ③ 큐 술어는 파일 머리 마커
 * 블록 안에 산다(옛 선별을 심볼 단위로 지울 때 새 러너 재료가 같이 잘려 나가지 않게). countBacklog 리팩터
 * (술어 상수 공유)의 동작 불변도 여기서 한 줄로 핀한다.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, paperNotes } from "@/db/schema";
import {
  selectNoteTargets, selectSuggestTargets, countBacklog, countPaperQueue, nextPaperTarget,
} from "@/notes/select-targets";
import { sourceHashOf } from "@/notes/ingest-note";
import { NOTE_PROMPT_VERSION, SUGGEST_PROMPT_VERSION } from "@/notes/prompts";

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => { db = await createTestDb(); });

const day = (d: number) => new Date(`2026-09-${String(d).padStart(2, "0")}T00:00:00Z`);

const insertNote = (paperId: string, extra: Partial<{ promptVersion: string; suggestVersion: string | null; sourceHash: string }> = {}) =>
  db.insert(paperNotes).values({
    paperId, sections: {}, signals: {}, contextSnapshot: {}, model: "m",
    promptVersion: NOTE_PROMPT_VERSION, sourceHash: sourceHashOf("x"), suggestVersion: SUGGEST_PROMPT_VERSION, ...extra,
  });

/** createdAt을 명시한다 — 동률이면 JS 정렬(선별)과 SQL 정렬(이 판)의 타이브레이크가 갈릴 수 있다. */
const mkPaper = async (title: string, createdAt: Date, extra: object = {}) =>
  (await db.insert(papers).values({ title, status: "ready", mapStatus: "active", fullText: "x", createdAt, ...extra }).returning())[0];

describe("note 큐", () => {
  it("선별과 같은 답 — pinned 우선·최신순·한글 본문 해시·excludeIds", async () => {
    const plain = await mkPaper("plain", day(1));
    const pinned = await mkPaper("pinned", day(2), { queueState: "pinned" });
    const changed = await mkPaper("changed", day(3), { fullText: "새 본문 — 한글" });
    await insertNote(changed.id, { sourceHash: sourceHashOf("옛 본문") }); // 원문 변경 → 대상
    const fresh = await mkPaper("fresh", day(4), { fullText: "한글 본문" });
    await insertNote(fresh.id, { sourceHash: sourceHashOf("한글 본문") }); // 최신 노트 → 제외(SQL 해시 동일성)

    const all = await selectNoteTargets(db, 100);
    expect(all.map((t) => t.id)).toEqual([pinned.id, changed.id, plain.id]);
    expect(await countPaperQueue(db, "note")).toBe(3);
    expect(await nextPaperTarget(db, "note")).toEqual(all[0]);
    // 억제 창(excludeIds) — 러너가 실패 억제 중인 논문을 빼는 자리
    expect(await countPaperQueue(db, "note", [pinned.id])).toBe(2);
    expect(await nextPaperTarget(db, "note", [pinned.id])).toEqual(all[1]);
    expect(await nextPaperTarget(db, "note", [pinned.id, changed.id, plain.id])).toBeNull();
  });
});

describe("빈 본문(수정 라운드 1 m2)", () => {
  it("full_text = '' 는 어느 큐에도 없다 — 러너가 빈손으로 돌려보내는 논문이 hasWork를 붙들지 않게", async () => {
    await mkPaper("empty", day(1), { fullText: "" });
    expect(await countPaperQueue(db, "note")).toBe(0);
    expect(await nextPaperTarget(db, "note")).toBeNull();
    const withNote = await mkPaper("emptyWithNote", day(2), { fullText: "" });
    await insertNote(withNote.id, { suggestVersion: null, sourceHash: sourceHashOf("") });
    expect(await countPaperQueue(db, "suggest")).toBe(0);
  });
});

describe("suggest 큐", () => {
  it("노트 있음 ∧ suggestVersion 낡음 — note 대기 논문은 빠진다(note 잡이 이어 붙인다)", async () => {
    const onlySuggest = await mkPaper("onlySuggest", day(1));
    await insertNote(onlySuggest.id, { suggestVersion: null });
    const both = await mkPaper("both", day(2));
    await insertNote(both.id, { suggestVersion: null, promptVersion: "old" });
    const done = await mkPaper("done", day(3));
    await insertNote(done.id);

    // 구 선별은 both도 준다(겹침 제외는 selectTargetsForMode가 따로 했다) — 새 큐는 술어로 흡수
    expect((await selectSuggestTargets(db, 10)).map((t) => t.id).sort()).toEqual([onlySuggest.id, both.id].sort());
    expect(await countPaperQueue(db, "suggest")).toBe(1);
    expect(await nextPaperTarget(db, "suggest")).toEqual({ id: onlySuggest.id, title: "onlySuggest" });
    expect(await countPaperQueue(db, "note")).toBe(1); // both는 note 큐
    // 구 합계 술어(countBacklog) 무변 — 두 상수를 공유하도록 리팩터했다(done은 어느 큐에도 없다)
    expect(await countBacklog(db)).toBe(2);
    expect(done.id).toBeDefined();
  });
});

describe("파일 배치(③)", () => {
  it("큐 술어·큐 단위 판은 전부 머리 마커와 끝 마커 사이", () => {
    const src = readFileSync(path.join(process.cwd(), "src/notes/select-targets.ts"), "utf8"); // stage-names.test.ts와 같은 루트 규칙
    const head = src.indexOf("// ── 잡 레지스트리 큐 술어(T4a) ──");
    const end = src.indexOf("// ── 잡 레지스트리 큐 술어 끝 ──");
    expect(head).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(head);
    for (const sym of [
      "const noPendingIngestJob", "const notePendingSql", "const suggestStaleSql", "const QUEUE_SQL",
      "export async function countPaperQueue", "export async function nextPaperTarget",
    ]) {
      const at = src.indexOf(sym);
      expect(at, sym).toBeGreaterThan(head);
      expect(at, sym).toBeLessThan(end);
    }
  });
});
