/**
 * F-2 노트 러너 정책 저장소 — note_run_policy 단일 행(id='default')의 읽기·갱신.
 * 판단 로직은 run-policy.ts(순수 함수)에 분리 — 이 모듈은 DB I/O만.
 */
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { noteRunPolicy } from "@/db/schema";
import { DEFAULT_POLICY, type NoteRunPolicy } from "./run-policy";
import { notifyNoteRunner } from "./notify";

/**
 * 한도 일시정지 3컬럼(§3.2·§8.3). **`NoteRunPolicy`에 넣지 않는다** — 저장 폼은 전 필드를 보내는
 * 계약이라(policySavePayload) 여기에 섞이면 사람이 회당 편수를 고치는 김에 일시정지가 조용히
 * 풀린다. 재개는 [재개] 버튼 한 길이어야 한다(§8.4 · 자동 재개 없음 D10).
 */
export type PolicyPause = { pausedReason: string | null; pausedAt: Date | null; resetAt: Date | null };

export type StoredPolicy = NoteRunPolicy & PolicyPause & { updatedAt: Date };

/** 정책 행을 읽는다. 없으면 DEFAULT_POLICY로 upsert 후 반환(최초 실행 자동 초기화). */
export async function loadOrInitPolicy(db: Db): Promise<StoredPolicy> {
  const [row] = await db.select().from(noteRunPolicy).where(eq(noteRunPolicy.id, "default"));
  if (row) return row;
  await db.insert(noteRunPolicy).values({}).onConflictDoNothing({ target: noteRunPolicy.id });
  // 동시 초기화 레이스가 있어도(다른 프로세스가 먼저 넣음) 재조회로 항상 실제 행을 반환.
  const [created] = await db.select().from(noteRunPolicy).where(eq(noteRunPolicy.id, "default"));
  return created ?? { id: "default", ...DEFAULT_POLICY, pausedReason: null, pausedAt: null, resetAt: null, updatedAt: new Date() };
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

/**
 * 한도 일시정지(§8.3). 러너가 `LimitError`를 만났을 때 **딱 한 번** 부른다 — 사유는
 * `limit:<provider>` 꼴이고, `resetAt`은 CLI가 알려줬을 때만 Date(모르면 null 그대로 — D10).
 * 자동 백오프·자동 재개는 없다: 다음 움직임은 사람의 [재개]뿐이다.
 */
export async function pausePolicy(db: Db, reason: string, resetAt: Date | null): Promise<StoredPolicy> {
  await loadOrInitPolicy(db); // 행 존재 보장(첫 회차가 한도일 수 있다)
  const [row] = await db
    .update(noteRunPolicy)
    .set({ pausedReason: reason, pausedAt: new Date(), resetAt, updatedAt: new Date() })
    .where(eq(noteRunPolicy.id, "default"))
    .returning();
  return row;
}

/**
 * 재개(§8.4) — 3컬럼을 내리고 러너를 깨운다. NOTIFY까지가 이 함수의 일이다: 컬럼만 내리면
 * 데몬은 다음 안전망 틱(30초)까지 자고 있어 버튼이 "먹은 것 같지 않다".
 * 일시정지가 아니어도 안전하다(멱등) — 버튼을 두 번 눌러도 같은 상태에 착지한다.
 */
export async function resumePolicy(db: Db): Promise<StoredPolicy> {
  await loadOrInitPolicy(db);
  const [row] = await db
    .update(noteRunPolicy)
    .set({ pausedReason: null, pausedAt: null, resetAt: null, updatedAt: new Date() })
    .where(eq(noteRunPolicy.id, "default"))
    .returning();
  await notifyNoteRunner(db, "resume");
  return row;
}
