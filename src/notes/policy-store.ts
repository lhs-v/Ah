/**
 * F-2 노트 러너 정책 저장소 — note_run_policy 단일 행(id='default')의 읽기·갱신.
 * 판단 로직은 run-policy.ts(순수 함수)에 분리 — 이 모듈은 DB I/O만.
 */
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { noteRunPolicy } from "@/db/schema";
import { DEFAULT_POLICY, type NoteRunPolicy } from "./run-policy";

export type StoredPolicy = NoteRunPolicy & { updatedAt: Date };

/** 정책 행을 읽는다. 없으면 DEFAULT_POLICY로 upsert 후 반환(최초 실행 자동 초기화). */
export async function loadOrInitPolicy(db: Db): Promise<StoredPolicy> {
  const [row] = await db.select().from(noteRunPolicy).where(eq(noteRunPolicy.id, "default"));
  if (row) return row;
  await db.insert(noteRunPolicy).values({}).onConflictDoNothing({ target: noteRunPolicy.id });
  // 동시 초기화 레이스가 있어도(다른 프로세스가 먼저 넣음) 재조회로 항상 실제 행을 반환.
  const [created] = await db.select().from(noteRunPolicy).where(eq(noteRunPolicy.id, "default"));
  return created ?? { id: "default", ...DEFAULT_POLICY, updatedAt: new Date() };
}

/** runNowRequested를 false로 내린다(1회성 소비 — 실행 실패해도 재소비 방지). */
export async function consumeRunNow(db: Db): Promise<void> {
  await db
    .update(noteRunPolicy)
    .set({ runNowRequested: false, updatedAt: new Date() })
    .where(eq(noteRunPolicy.id, "default"));
}

export type PolicyPatch = Partial<Pick<NoteRunPolicy, "enabled" | "limitPerRun" | "enrichLimitPerRun" | "verifyLimitPerRun" | "windowStartHour" | "windowEndHour" | "model" | "effort" | "provider" | "fallback" | "codexModel" | "runNowRequested">>;

/** 부분 갱신(API POST) — 행이 없으면 DEFAULT_POLICY 기반으로 먼저 만든 뒤 반영. */
export async function updatePolicy(db: Db, patch: PolicyPatch): Promise<StoredPolicy> {
  await loadOrInitPolicy(db); // 행 존재 보장
  const [row] = await db
    .update(noteRunPolicy)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(noteRunPolicy.id, "default"))
    .returning();
  return row;
}
