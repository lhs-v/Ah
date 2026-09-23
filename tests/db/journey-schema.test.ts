/**
 * 인박스 여정 0048(스펙 §3.2) — papers 4·paper_events 1(+kind 값)·note_run_policy 3·job_runs 1
 * 컬럼과 paper_notes 컬럼 rename이 실제 DDL로 PGlite에 먹히는가. createTestDb가 drizzle/*.sql을
 * 전량 돌리므로(tests/helpers/db.ts:7-17) 여기가 0048의 실증이다.
 *
 * rename을 따로 못박는 이유: drizzle-kit이 이 변경을 drop+add로 내면 실DB에서 기존 노트 103편의
 * pass_b_version이 통째로 날아가 suggest 큐가 전량 재실행된다(= claude -p 수백 회). SQL 문이
 * ALTER … RENAME COLUMN이어야 하고, 그 증거는 "새 이름만 있고 옛 이름은 없다"다.
 */
import { describe, it, expect } from "vitest";
import * as schema from "@/db/schema";
import { eq, sql } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import {
  papers, paperEvents, paperNotes, noteRunPolicy, jobRuns,
  META_SOURCES, JOB_RUN_STATUSES,
  NOTE_RUNNER_LOCK_KEY, NOTE_RUNNER_CHANNEL, NOTE_RUNNER_SAFETY_POLL_MS,
} from "@/db/schema";

describe("여정 상수 어휘(0048)", () => {
  it("계약 표 그대로(값·순서)", () => {
    // 0048 계약 3종 + 폴백 사슬 2종(2026-09-20 — 텍스트 enum이라 DDL 없음, 0048 이후 마이그레이션도
    // 없다). 순서는 "S2 경로 3 → S2 밖 폴백 2" — 뒤에 덧붙이기만 한다(기존 행의 뜻이 안 흔들린다).
    expect([...META_SOURCES]).toEqual(["arxiv_id", "title_match", "manual", "arxiv_api", "pdf_only"]);
    // 실행 구조 리뉴얼 0051 — partial 신설(정본 src/jobs/ids.ts JOB_STATUSES; 이 이름은 같은 배열의 별칭).
    expect([...JOB_RUN_STATUSES]).toEqual(["ok", "partial", "failed", "blocked", "aborted"]);
    // 개념 층 K6 — 정리 단계가 폐지되며 그 단계 전용 상수도 사라졌다(소비처 0 실측).
    // 링크 채널 kind의 정본은 notes/note-channels.ts의 NOTE_INBOX_KINDS다.
    expect("JOURNEY_SUGGEST_KINDS" in schema).toBe(false);
    // SUGGEST_NEW_CAP은 schema가 아니라 src/notes/types.ts 소유다(R1) — 그 핀은 T6.
    expect(NOTE_RUNNER_LOCK_KEY).toBe(7101);
    expect(NOTE_RUNNER_CHANNEL).toBe("note_runner");
    expect(NOTE_RUNNER_SAFETY_POLL_MS).toBe(30_000);
  });
});

describe("여정 컬럼(0048)", () => {
  it("papers — meta_source·meta_confirmed_at·triage_confirmed_at·why_note(기본 전부 null)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    expect(p.metaSource).toBeNull();      // null = 확인 불필요(구 데이터·흡수) — §3.2
    expect(p.metaConfirmedAt).toBeNull();
    expect(p.triageConfirmedAt).toBeNull();
    expect(p.whyNote).toBeNull();
    const when = new Date("2026-09-19T10:00:00Z");
    await db.update(papers)
      .set({ metaSource: "title_match", metaConfirmedAt: when, triageConfirmedAt: when, whyNote: "장기 기억 축으로 본다" })
      .where(eq(papers.id, p.id));
    const [after] = await db.select().from(papers).where(eq(papers.id, p.id));
    expect(after.metaSource).toBe("title_match");
    expect(after.metaConfirmedAt?.toISOString()).toBe(when.toISOString());
    expect(after.triageConfirmedAt?.toISOString()).toBe(when.toISOString());
    expect(after.whyNote).toBe("장기 기억 축으로 본다");
  });

  it("paper_events — kind 'absorbed_duplicate'를 받고 acknowledged_at 기본 null", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    const [ev] = await db.insert(paperEvents).values({
      paperId: p.id,
      kind: "absorbed_duplicate",
      title: "같은 논문을 이미 갖고 있어 합쳤습니다",
      detail: { uploadedAt: "2026-09-19T00:00:00.000Z", via: "arxiv_id" },
    }).returning();
    expect(ev.kind).toBe("absorbed_duplicate");
    expect(ev.acknowledgedAt).toBeNull();
    const closed = new Date("2026-09-19T11:00:00Z");
    await db.update(paperEvents).set({ acknowledgedAt: closed }).where(eq(paperEvents.id, ev.id));
    const [read] = await db.select().from(paperEvents).where(eq(paperEvents.id, ev.id));
    expect(read.acknowledgedAt?.toISOString()).toBe(closed.toISOString());
  });

  it("note_run_policy — paused_reason·paused_at·reset_at(기본 전부 null = 일시정지 아님)", async () => {
    const db = await createTestDb();
    const [row] = await db.insert(noteRunPolicy).values({ id: "default" }).returning();
    expect(row.pausedReason).toBeNull();
    expect(row.pausedAt).toBeNull();
    expect(row.resetAt).toBeNull();
    // reset_at은 **알 때만** 채운다(§8.1 — 지어내지 않는다): 사유만 있고 reset이 null인 조합이 정상.
    await db.update(noteRunPolicy)
      .set({ pausedReason: "limit:claude", pausedAt: new Date("2026-09-19T12:00:00Z"), resetAt: null })
      .where(eq(noteRunPolicy.id, "default"));
    const [paused] = await db.select().from(noteRunPolicy).where(eq(noteRunPolicy.id, "default"));
    expect(paused.pausedReason).toBe("limit:claude");
    expect(paused.pausedAt).not.toBeNull();
    expect(paused.resetAt).toBeNull();
  });

  it("job_runs — status 기본 'ok' · blocked·aborted 수용(ok boolean은 그대로 존치)", async () => {
    const db = await createTestDb();
    const [run] = await db.insert(jobRuns).values({ job: "notes" }).returning();
    expect(run.status).toBe("ok");
    expect(run.ok).toBe(false); // 기존 컬럼 무변 — 동기는 recordRun이 맞춘다(아래 Step 20~22)
    const [blocked] = await db.insert(jobRuns).values({ job: "notes", status: "blocked" }).returning();
    expect(blocked.status).toBe("blocked");
    const [aborted] = await db.insert(jobRuns).values({ job: "notes", status: "aborted" }).returning();
    expect(aborted.status).toBe("aborted");
  });

  it("paper_notes — 물리 컬럼은 suggest_version 하나뿐이고 TS 심볼은 suggestVersion 그대로(T7까지 구 심볼)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    await db.insert(paperNotes).values({
      paperId: p.id, sections: {}, signals: {}, contextSnapshot: {},
      model: "m", promptVersion: "pv", sourceHash: "h", suggestVersion: "h1-6",
    });
    const [note] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(note.suggestVersion).toBe("h1-6");
    const cols = await db.execute<{ column_name: string }>(
      sql`select column_name from information_schema.columns where table_name = 'paper_notes'`,
    );
    const names = cols.rows.map((r) => r.column_name);
    expect(names).toContain("suggest_version");
    expect(names).not.toContain("pass_b_version"); // drop+add였다면 옛 이름이 사라지는 대신 값이 날아간다
  });
});
