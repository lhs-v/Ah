# H-2a 분류 제안 승인 루프 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pass B가 인박스에 적립한 note 제안(task_link·concept_link)을 사용자가 /inbox에서 승인/거절할 수 있게 하고, 승인 시 기존 매핑 테이블(paper_tasks·paper_methods)에 착지시켜 H의 "판단=제안→승인" 루프를 닫는다.

**Architecture:** 스펙 §5e 단일 원천 원리를 따른다 — area는 파생값이라 제외(§5e), task_link·concept_link만 개별 승인. 승인 핸들러는 순수 함수 모듈(`src/notes/approve-suggestion.ts`)로 격리하고 얇은 라우트가 호출한다(기존 approveUnclassifiedPaper 패턴 동형). task 어휘는 CWC 고정을 해제해 승인 확장을 허용한다(tasks.cwcId nullable + origin, methods promoted와 대칭). area_suggest는 §5e에 따라 인박스에 노출하지 않는다(Pass C/H-3 소관).

**Tech Stack:** Next.js 16 App Router · Drizzle ORM + postgres-js · PGlite(테스트 인메모리) · Vitest. 커밋은 BOM-safe 규약(.git/CM + 첫 바이트 검사 + git commit -F).

---

## File Structure

- **Modify** `src/db/schema.ts` — `tasks.cwcId` nullable화 + `tasks.origin`(cwc|approved) · `paperMethods.source`에 `note` 추가 · `paperNotes.updatedAt` 추가.
- **Create** `drizzle/00XX_*.sql` (+ `_journal.json` + snapshot) — db:generate 산출(3컬럼 변경 한 마이그레이션).
- **Modify** `src/notes/ingest-note.ts` — Pass A upsert가 `updatedAt` 갱신(재생성 추적).
- **Create** `src/notes/approve-suggestion.ts` — `approveNoteTaskLink` · `approveNoteConceptLink`(순수 로직·DB 트랜잭션). isNew면 task/method 신설(origin 표기).
- **Create** `tests/notes/approve-suggestion.test.ts` — 두 핸들러 TDD(기존/신규·중복·미존재).
- **Modify** `src/app/api/classify/route.ts` — POST approve에 note kind 분기 + reject `reason` 저장.
- **Modify** `src/app/inbox/inbox-data.ts` — `noteTaskLinks`·`noteConceptLinks` 섹션 로드(area_suggest는 계속 제외).
- **Modify** `src/app/inbox/inbox-client.tsx` — note 제안 카드(근거 앵커·승인/거절·거절 사유).
- **Modify** `src/ops/status-data.ts` — nav 뱃지 pending 합산에 task_link·concept_link 포함(이제 실행 가능한 항목).

---

## Task 1: 스키마 확장 (task 확장 허용 · concept note 소스 · 노트 updatedAt)

**Files:**
- Modify: `src/db/schema.ts:357-367`(tasks) · `:394-398`(paperMethods) · `:457-468`(paperNotes)
- Create: `drizzle/` 마이그레이션(db:generate 산출)

- [ ] **Step 1: tasks — cwcId nullable + origin 추가**

`src/db/schema.ts`의 `tasks` 정의를 교체:

```typescript
export const tasks = pgTable("tasks", {
  id: uuid("id").primaryKey().defaultRandom(),
  cwcId: text("cwc_id").unique(), // notNull 해제(§5e) — 승인 확장 task는 cwcId null(promoted method와 대칭)
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  description: text("description"),
  areaCwcId: text("area_cwc_id"),
  parentCwcId: text("parent_cwc_id"),
  level: integer("level").notNull().default(0),
  cwcPaperCount: integer("cwc_paper_count"),
  // 어휘 출처(§5e): cwc=CWC 수확 / approved=사용자 인박스 승인 확장. 재수확은 cwc행만 교체(가드레일 ③).
  origin: text("origin", { enum: ["cwc", "approved"] }).notNull().default("cwc"),
});
```

- [ ] **Step 2: paperMethods.source에 note 추가**

`src/db/schema.ts`의 `paperMethods.source` enum을 교체:

```typescript
  source: text("source", { enum: ["cwc", "mentions", "note"] }).notNull().default("cwc"),
```

- [ ] **Step 3: paperNotes에 updatedAt 추가**

`paperNotes` 정의 끝(`createdAt` 다음)에 추가:

```typescript
  updatedAt: timestamp("updated_at").notNull().defaultNow(), // 재생성 추적(H-2 설계 노트) — Pass A upsert가 갱신
```

- [ ] **Step 4: 마이그레이션 생성**

Run: `DATABASE_URL="postgres://paperwiki:paperwiki@localhost:5432/paperwiki" npm run db:generate`
Expected: `drizzle/00XX_*.sql` + `_journal.json` 갱신 + snapshot 생성. SQL에 `ALTER TABLE tasks ALTER COLUMN cwc_id DROP NOT NULL`, `ADD COLUMN origin`, `paper_methods` source CHECK 갱신, `paper_notes ADD COLUMN updated_at`가 포함돼야 한다.

- [ ] **Step 5: 마이그레이션 적용 + 테스트 통과 확인**

Run: `docker exec ah-db-1 psql -U paperwiki -d paperwiki -c "\d tasks"` 후 `npm run db:migrate`
Expected: origin 컬럼 존재, cwc_id nullable. (테스트는 PGlite가 스키마에서 직접 구성하므로 마이그레이션 파일과 무관하게 통과.)

- [ ] **Step 6: Commit**

`.git/CM`에 메시지 작성 → 첫 바이트 검사(239=BOM 중단) → 커밋:

```bash
git add src/db/schema.ts drizzle/
git commit -F .git/CM   # "feat: H-2a 스키마 — task 확장(origin·cwcId nullable)·concept note 소스·노트 updatedAt"
```

---

## Task 2: Pass A upsert가 updatedAt 갱신

**Files:**
- Modify: `src/notes/ingest-note.ts:34-43`
- Test: `tests/notes/ingest-note.test.ts`(기존 파일에 추가 — 없으면 생성)

- [ ] **Step 1: 실패 테스트 작성**

`tests/notes/ingest-note.test.ts`에 추가(기존 import·헬퍼 재사용; 없으면 아래로 신규):

```typescript
import { describe, it, expect } from "vitest";
import { makeTestDb } from "../helpers/db";
import { papers, paperNotes } from "@/db/schema";
import { ingestPassA } from "@/notes/ingest-note";
import { eq } from "drizzle-orm";

describe("ingest-note/updatedAt", () => {
  it("재생성 시 updatedAt이 createdAt 이후로 갱신된다", async () => {
    const db = await makeTestDb();
    const [p] = await db.insert(papers).values({ title: "T", fullText: "hello world body", pages: ["hello world body"] }).returning();
    const raw = JSON.stringify({ summary: { md: "s", anchors: [] }, sections: { background: { md: "b", anchors: [], status: "ok" } }, signals: { concepts: [], methods: [], problems: [] } });
    await ingestPassA(db, p.id, raw, { model: "m", contextSnapshot: {} });
    const [n1] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    await ingestPassA(db, p.id, raw, { model: "m2", contextSnapshot: {} }); // 재생성
    const [n2] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(n2.updatedAt.getTime()).toBeGreaterThanOrEqual(n1.createdAt.getTime());
    expect(n2.model).toBe("m2"); // 실제 교체됐는지
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/notes/ingest-note.test.ts`
Expected: FAIL — `updatedAt`이 upsert set에 없어 타입/런타임 불일치 또는 값 미갱신.

- [ ] **Step 3: 구현 — upsert values에 updatedAt 추가**

`src/notes/ingest-note.ts`의 `values` 객체(라인 34-42)에 `updatedAt`을 추가하고, onConflictDoUpdate가 이를 포함하게 한다. `values` 객체 끝에:

```typescript
    sourceHash: sourceHashOf(paper.fullText),
    updatedAt: new Date(), // 재생성 시 갱신(신규 insert는 defaultNow와 동일 효과)
  };
```

(`onConflictDoUpdate({ target: paperNotes.paperId, set: values })`는 그대로 — values에 updatedAt이 포함되므로 교체 시 갱신된다.)

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run tests/notes/ingest-note.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/notes/ingest-note.ts tests/notes/ingest-note.test.ts
git commit -F .git/CM   # "feat: H-2a Pass A upsert가 paper_notes.updatedAt 갱신(재생성 추적)"
```

---

## Task 3: note_task_link 승인 핸들러

**Files:**
- Create: `src/notes/approve-suggestion.ts`
- Test: `tests/notes/approve-suggestion.test.ts`

- [ ] **Step 1: 실패 테스트 작성**

`tests/notes/approve-suggestion.test.ts`:

```typescript
import { describe, it, expect } from "vitest";
import { and, eq } from "drizzle-orm";
import { makeTestDb } from "../helpers/db";
import { papers, tasks, paperTasks, classifyInbox } from "@/db/schema";
import { approveNoteTaskLink } from "@/notes/approve-suggestion";

async function seedInbox(db: Awaited<ReturnType<typeof makeTestDb>>, paperId: string, slug: string, isNew: boolean) {
  const [row] = await db.insert(classifyInbox).values({
    kind: "note_task_link", status: "pending",
    payload: { paperId, slug, reason: "r", quotes: ["q"], isNew },
  }).returning();
  return row.id;
}

describe("approve-suggestion/approveNoteTaskLink", () => {
  it("기존 task slug 승인 → paper_tasks(manual) 삽입·인박스 approved", async () => {
    const db = await makeTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    const [t] = await db.insert(tasks).values({ cwcId: "c1", name: "Retrieval", slug: "retrieval" }).returning();
    const id = await seedInbox(db, p.id, "retrieval", false);
    const res = await approveNoteTaskLink(db, id);
    expect(res.ok).toBe(true);
    const links = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, p.id), eq(paperTasks.taskId, t.id)));
    expect(links).toHaveLength(1);
    expect(links[0].source).toBe("manual");
    expect(links[0].isPrimary).toBe(true); // 기존 primary 없으면 primary
    const [inbox] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, id));
    expect(inbox.status).toBe("approved");
  });

  it("isNew task slug 승인 → tasks(origin=approved·cwcId null) 신설 후 연결", async () => {
    const db = await makeTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    const id = await seedInbox(db, p.id, "novel-task", true);
    const res = await approveNoteTaskLink(db, id);
    expect(res.ok).toBe(true);
    const [t] = await db.select().from(tasks).where(eq(tasks.slug, "novel-task"));
    expect(t.origin).toBe("approved");
    expect(t.cwcId).toBeNull();
    const links = await db.select().from(paperTasks).where(eq(paperTasks.taskId, t.id));
    expect(links).toHaveLength(1);
  });

  it("isNew=false인데 slug가 없으면 error(미존재 task 연결 차단)", async () => {
    const db = await makeTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    const id = await seedInbox(db, p.id, "ghost", false);
    const res = await approveNoteTaskLink(db, id);
    expect(res.ok).toBe(false);
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/notes/approve-suggestion.test.ts`
Expected: FAIL — `@/notes/approve-suggestion` 모듈 없음.

- [ ] **Step 3: 구현 — approveNoteTaskLink**

`src/notes/approve-suggestion.ts` 생성:

```typescript
// note 제안 승인(H-2a §5e) — task_link·concept_link를 기존 매핑 테이블에 착지. area_suggest는 §5e에 따라
// 개별 승인 대상 아님(제외). approveUnclassifiedPaper 패턴 동형(실존 검증 → 삽입 → inbox approved).
import { and, eq } from "drizzle-orm";
import { classifyInbox, tasks, paperTasks, methods, paperMethods } from "@/db/schema";
import type { Db } from "@/db/client";

type ApproveResult = { ok: true } | { ok: false; error: string };
type NotePayload = { paperId: string; slug: string; isNew?: boolean };

async function loadNoteRow(db: Db, inboxId: string, kind: "note_task_link" | "note_concept_link") {
  const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
  if (!row) return { error: "인박스 행 없음" as const };
  if (row.status !== "pending") return { error: "이미 처리된 행" as const };
  if (row.kind !== kind) return { error: "kind 불일치" as const };
  return { payload: row.payload as NotePayload };
}

export async function approveNoteTaskLink(db: Db, inboxId: string): Promise<ApproveResult> {
  const loaded = await loadNoteRow(db, inboxId, "note_task_link");
  if ("error" in loaded) return { ok: false, error: loaded.error };
  const { paperId, slug, isNew } = loaded.payload;

  let [task] = await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.slug, slug));
  if (!task) {
    if (!isNew) return { ok: false, error: "태스크 없음(isNew 아님)" }; // 실존 제안이 사라짐 → 차단
    [task] = await db.insert(tasks).values({ cwcId: null, name: slug, slug, origin: "approved" }).returning({ id: tasks.id });
  }

  const existingPrimary = await db.select().from(paperTasks)
    .where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.isPrimary, true)));
  await db.insert(paperTasks)
    .values({ paperId, taskId: task.id, isPrimary: existingPrimary.length === 0, source: "manual" })
    .onConflictDoNothing();

  await db.update(classifyInbox).set({ status: "approved" }).where(eq(classifyInbox.id, inboxId));
  return { ok: true };
}
```

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run tests/notes/approve-suggestion.test.ts -t approveNoteTaskLink`
Expected: PASS(3건).

- [ ] **Step 5: Commit**

```bash
git add src/notes/approve-suggestion.ts tests/notes/approve-suggestion.test.ts
git commit -F .git/CM   # "feat: H-2a note_task_link 승인 핸들러(기존/신규 task·paper_tasks manual)"
```

---

## Task 4: note_concept_link 승인 핸들러

**Files:**
- Modify: `src/notes/approve-suggestion.ts`
- Test: `tests/notes/approve-suggestion.test.ts`(추가)

- [ ] **Step 1: 실패 테스트 추가**

`tests/notes/approve-suggestion.test.ts`에 describe 추가:

```typescript
import { methods, paperMethods } from "@/db/schema";
import { approveNoteConceptLink } from "@/notes/approve-suggestion";

describe("approve-suggestion/approveNoteConceptLink", () => {
  async function seedConcept(db, paperId, slug, isNew) {
    const [row] = await db.insert(classifyInbox).values({
      kind: "note_concept_link", status: "pending",
      payload: { paperId, slug, reason: "r", quotes: ["q"], isNew },
    }).returning();
    return row.id;
  }

  it("기존 method slug 승인 → paper_methods(source=note) 삽입", async () => {
    const db = await makeTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    const [m] = await db.insert(methods).values({ cwcId: "m1", name: "Attention", slug: "attention" }).returning();
    const id = await seedConcept(db, p.id, "attention", false);
    const res = await approveNoteConceptLink(db, id);
    expect(res.ok).toBe(true);
    const links = await db.select().from(paperMethods).where(eq(paperMethods.methodId, m.id));
    expect(links[0].source).toBe("note");
  });

  it("isNew concept 승인 → methods(origin=promoted·cwcId null) 신설 후 연결", async () => {
    const db = await makeTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    const id = await seedConcept(db, p.id, "novel-concept", true);
    const res = await approveNoteConceptLink(db, id);
    expect(res.ok).toBe(true);
    const [m] = await db.select().from(methods).where(eq(methods.slug, "novel-concept"));
    expect(m.origin).toBe("promoted");
    expect(m.status).toBe("active");
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/notes/approve-suggestion.test.ts -t approveNoteConceptLink`
Expected: FAIL — `approveNoteConceptLink` 없음.

- [ ] **Step 3: 구현 — approveNoteConceptLink**

`src/notes/approve-suggestion.ts`에 추가:

```typescript
export async function approveNoteConceptLink(db: Db, inboxId: string): Promise<ApproveResult> {
  const loaded = await loadNoteRow(db, inboxId, "note_concept_link");
  if ("error" in loaded) return { ok: false, error: loaded.error };
  const { paperId, slug, isNew } = loaded.payload;

  let [method] = await db.select({ id: methods.id }).from(methods).where(eq(methods.slug, slug));
  if (!method) {
    if (!isNew) return { ok: false, error: "개념 없음(isNew 아님)" };
    // 신규 개념 = promoted method(§5e — mentions 승격과 동형). 페이지는 조립식 뷰(H-3)라 여기선 엔티티+링크만.
    [method] = await db.insert(methods).values({ cwcId: null, name: slug, slug, origin: "promoted", status: "active" }).returning({ id: methods.id });
  }

  await db.insert(paperMethods)
    .values({ paperId, methodId: method.id, source: "note" })
    .onConflictDoNothing();

  await db.update(classifyInbox).set({ status: "approved" }).where(eq(classifyInbox.id, inboxId));
  return { ok: true };
}
```

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run tests/notes/approve-suggestion.test.ts`
Expected: PASS(전체 5건).

- [ ] **Step 5: Commit**

```bash
git add src/notes/approve-suggestion.ts tests/notes/approve-suggestion.test.ts
git commit -F .git/CM   # "feat: H-2a note_concept_link 승인 핸들러(기존/신규 method promoted·paper_methods note)"
```

---

## Task 5: /api/classify 라우트에 note 승인 분기 + 거절 사유

**Files:**
- Modify: `src/app/api/classify/route.ts:106-204`
- Test: `tests/api/classify-note.test.ts`

- [ ] **Step 1: 실패 테스트 작성**

`tests/api/classify-note.test.ts`(기존 classify 라우트 테스트 패턴 참고 — POST(req) 직접 호출):

```typescript
import { describe, it, expect, vi } from "vitest";
import { and, eq } from "drizzle-orm";

// 주: 이 프로젝트의 라우트 테스트 관례(db 모듈 모킹 또는 실 db)를 tests/api 기존 파일에서 확인해 맞춘다.
// 여기서는 승인 후 상태 전이만 검증(핸들러 단위 테스트는 Task 3·4가 담당).
describe("POST /api/classify note kinds", () => {
  it("approve note_task_link → 200 ok:true, inbox approved", async () => {
    // Arrange: 실 db 헬퍼로 paper·task·inbox(note_task_link) 시드 후 POST({approve:id}) 호출.
    // Assert: res.status 200, body.ok true, inbox.status approved, paper_tasks 1행.
    expect(true).toBe(true); // 아래 Step 3 구현 후 실제 어서션으로 교체(기존 tests/api 패턴에 맞춤)
  });
});
```

주: `tests/api/` 기존 라우트 테스트가 어떤 방식(실 db vs 모킹)인지 먼저 열어 그 관례를 따른다. 위 스텁을 그 관례의 실제 어서션으로 채운 뒤 진행한다(플레이스홀더 금지 — Step 1은 실제 시드+POST+어서션이어야 한다).

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/api/classify-note.test.ts`
Expected: FAIL — 라우트가 note kind를 처리하지 않아 승인 후에도 pending.

- [ ] **Step 3: 구현 — approve 분기에 note kind 추가**

`src/app/api/classify/route.ts`의 approve 블록(라인 146 `if (row.kind === "unmapped_task")` 앞)에 분기 추가:

```typescript
    if (row.kind === "note_task_link") {
      const res = await approveNoteTaskLink(db, id);
      if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 });
      return NextResponse.json({ ok: true, approved: id });
    }
    if (row.kind === "note_concept_link") {
      const res = await approveNoteConceptLink(db, id);
      if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 });
      return NextResponse.json({ ok: true, approved: id });
    }
```

파일 상단 import에 추가:

```typescript
import { approveNoteTaskLink, approveNoteConceptLink } from "@/notes/approve-suggestion";
```

- [ ] **Step 4: reject에 선택적 사유 저장(§5d)**

reject 블록(라인 190-203)의 상태 갱신 전에 payload에 사유를 병합:

```typescript
  if (typeof body?.reject === "string") {
    const id = body.reject;
    const rows = await db.select().from(classifyInbox).where(eq(classifyInbox.id, id));
    if (rows.length === 0) return NextResponse.json({ error: "인박스 행 없음" }, { status: 404 });
    if (rows[0].status !== "pending") return NextResponse.json({ error: "이미 처리된 행" }, { status: 409 });
    // §5d 거절 피드: 선택적 한 줄 사유를 payload에 보존(다음 배치 실행의 거절 피드 입력).
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : "";
    const nextPayload = reason ? { ...(rows[0].payload as object), rejectReason: reason } : rows[0].payload;
    await db.update(classifyInbox).set({ status: "rejected", payload: nextPayload }).where(eq(classifyInbox.id, id));
    return NextResponse.json({ ok: true, rejected: id });
  }
```

- [ ] **Step 5: 통과 확인 + 전체 회귀**

Run: `npx vitest run tests/api/classify-note.test.ts` 후 `npm test`
Expected: 신규 PASS · 기존 전량 PASS.

- [ ] **Step 6: Commit**

```bash
git add src/app/api/classify/route.ts tests/api/classify-note.test.ts
git commit -F .git/CM   # "feat: H-2a /api/classify note 승인 분기 + 거절 사유 저장(§5d)"
```

---

## Task 6: 인박스 로더에 note 섹션 추가 (area_suggest 제외 유지)

**Files:**
- Modify: `src/app/inbox/inbox-data.ts`
- Test: `tests/notes/inbox-note-sections.test.ts`

- [ ] **Step 1: 실패 테스트 작성**

```typescript
import { describe, it, expect } from "vitest";
import { makeTestDb } from "../helpers/db";
import { papers, classifyInbox } from "@/db/schema";
import { loadInboxData } from "@/app/inbox/inbox-data";

describe("inbox-data note 섹션", () => {
  it("note_task_link·note_concept_link는 로드하고 note_area_suggest는 제외(§5e)", async () => {
    const db = await makeTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    await db.insert(classifyInbox).values([
      { kind: "note_task_link", status: "pending", payload: { paperId: p.id, slug: "retrieval", reason: "r", quotes: ["q"], isNew: false } },
      { kind: "note_concept_link", status: "pending", payload: { paperId: p.id, slug: "attention", reason: "r2", quotes: ["q2"], isNew: true } },
      { kind: "note_area_suggest", status: "pending", payload: { paperId: p.id, slug: "lm", reason: "r3", quotes: [], isNew: false } },
    ]);
    const data = await loadInboxData(db);
    expect(data.noteTaskLinks).toHaveLength(1);
    expect(data.noteConceptLinks).toHaveLength(1);
    expect(data.noteConceptLinks[0].isNew).toBe(true);
    // area_suggest는 어떤 섹션에도 없어야(§5e) — 전체 payload에 lm slug 부재 확인
    const all = JSON.stringify(data);
    expect(all).not.toContain("note_area_suggest");
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `npx vitest run tests/notes/inbox-note-sections.test.ts`
Expected: FAIL — `data.noteTaskLinks` undefined.

- [ ] **Step 3: 구현 — 로더에 note 섹션**

`src/app/inbox/inbox-data.ts`에서:

(a) 타입 추가(상단 export 근처):

```typescript
export type NoteSuggestionRow = {
  id: string;
  paperId: string;
  paperTitle: string | null;
  slug: string;
  reason: string;
  quotes: string[];
  isNew: boolean;
};
```

(b) `InboxPayload`에 필드 추가:

```typescript
  noteTaskLinks: NoteSuggestionRow[];
  noteConceptLinks: NoteSuggestionRow[];
```

(c) `pending` 쿼리의 `notInArray(..., NOTE_INBOX_KINDS)`는 **그대로 둔다**(기존 4섹션은 note 제외 유지). 대신 note 제안을 위한 **별도 쿼리**를 추가(area_suggest 제외):

```typescript
  // note 제안(§5e — task_link·concept_link만 개별 승인. area_suggest는 Pass C/H-3 소관이라 제외).
  const notePending = await db
    .select()
    .from(classifyInbox)
    .where(and(
      eq(classifyInbox.status, "pending"),
      inArray(classifyInbox.kind, ["note_task_link", "note_concept_link"]),
    ))
    .orderBy(asc(classifyInbox.createdAt));

  const paperTitleById = new Map(
    (await db.select({ id: papers.id, title: papers.title }).from(papers)).map((r) => [r.id, r.title] as const),
  );
  const toNoteRow = (r: typeof classifyInbox.$inferSelect): NoteSuggestionRow => {
    const pl = r.payload as { paperId: string; slug: string; reason?: string; quotes?: string[]; isNew?: boolean };
    return {
      id: r.id, paperId: pl.paperId, paperTitle: paperTitleById.get(pl.paperId) ?? null,
      slug: pl.slug, reason: pl.reason ?? "", quotes: Array.isArray(pl.quotes) ? pl.quotes : [], isNew: pl.isNew === true,
    };
  };
  const noteTaskLinks = notePending.filter((r) => r.kind === "note_task_link").map(toNoteRow);
  const noteConceptLinks = notePending.filter((r) => r.kind === "note_concept_link").map(toNoteRow);
```

(d) `inArray`를 drizzle import에 추가(라인 8): `import { and, asc, eq, inArray, notInArray, or, isNull } from "drizzle-orm";`

(e) return 객체에 `noteTaskLinks, noteConceptLinks` 추가.

- [ ] **Step 4: 통과 확인**

Run: `npx vitest run tests/notes/inbox-note-sections.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/app/inbox/inbox-data.ts tests/notes/inbox-note-sections.test.ts
git commit -F .git/CM   # "feat: H-2a 인박스 로더 note 섹션(task_link·concept_link, area_suggest 제외 §5e)"
```

---

## Task 7: 인박스 UI — note 제안 카드

**Files:**
- Modify: `src/app/inbox/inbox-client.tsx` · `src/app/inbox/page.tsx`(payload 전달)

- [ ] **Step 1: 카드 컴포넌트 추가**

`src/app/inbox/inbox-client.tsx`에 기존 Card 패턴(btn 헬퍼·optimistic fetch)을 따라 `NoteSuggestionCard` 추가:

```tsx
function NoteSuggestionCard({ row, kind }: { row: NoteSuggestionRow; kind: "task" | "concept" }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<"approved" | "rejected" | null>(null);
  const [reason, setReason] = useState("");
  if (done) return <div style={{ fontSize: 12, color: "var(--muted)", padding: "6px 0" }}>{row.slug} — {done === "approved" ? "승인됨" : "거절됨"}</div>;
  const post = async (body: object, mark: "approved" | "rejected") => {
    setBusy(true);
    const res = await fetch("/api/classify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    setBusy(false);
    if (res.ok) setDone(mark);
  };
  return (
    <div style={{ border: "1px solid var(--border)", borderRadius: 8, padding: "10px 12px", marginBottom: 8 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
        <b style={{ fontSize: 13 }}>{row.slug}</b>
        {row.isNew && <span style={{ fontSize: 10.5, padding: "1px 7px", borderRadius: 999, background: "var(--surface)", color: "var(--muted)", border: "1px solid var(--border)" }}>신규</span>}
        <span style={{ fontSize: 11, color: "var(--muted)" }}>{kind === "task" ? "태스크 연결" : "개념 연결"} · {row.paperTitle ?? "(무제)"}</span>
      </div>
      {row.reason && <p style={{ fontSize: 12, color: "var(--muted)", margin: "6px 0 0" }}>{row.reason}</p>}
      {row.quotes.length > 0 && (
        <ul style={{ margin: "6px 0 0", paddingLeft: 16 }}>
          {row.quotes.map((q, i) => <li key={i} style={{ fontSize: 11.5, color: "var(--muted)" }}>“{q}”</li>)}
        </ul>
      )}
      <div style={{ display: "flex", gap: 8, marginTop: 8, alignItems: "center" }}>
        <button onClick={() => post({ approve: row.id }, "approved")} disabled={busy} style={btn("approve")}>승인</button>
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="거절 사유(선택)" style={{ fontSize: 12, padding: "3px 8px", border: "1px solid var(--border)", borderRadius: 6, background: "var(--bg)", color: "var(--text)", flex: 1, minWidth: 0 }} />
        <button onClick={() => post({ reject: row.id, reason }, "rejected")} disabled={busy} style={btn("reject")}>거절</button>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: 섹션 렌더 + 타입 배선**

`inbox-client.tsx`의 props 타입에 `noteTaskLinks`·`noteConceptLinks: NoteSuggestionRow[]` 추가(`NoteSuggestionRow`를 inbox-data에서 import), 렌더 트리에 섹션 추가(기존 SectionHeader 패턴 사용):

```tsx
{(noteTaskLinks.length > 0 || noteConceptLinks.length > 0) && (
  <section>
    <SectionHeader title="정리 노트 제안" count={noteTaskLinks.length + noteConceptLinks.length} />
    {noteTaskLinks.map((r) => <NoteSuggestionCard key={r.id} row={r} kind="task" />)}
    {noteConceptLinks.map((r) => <NoteSuggestionCard key={r.id} row={r} kind="concept" />)}
  </section>
)}
```

(SectionHeader의 실제 컴포넌트명·시그니처는 inbox-client.tsx 상단에서 확인해 맞춘다.)

- [ ] **Step 3: page.tsx가 새 필드 전달**

`src/app/inbox/page.tsx`가 `loadInboxData` 결과를 클라 컴포넌트에 전개 전달하는지 확인하고, 명시 전달이면 `noteTaskLinks`·`noteConceptLinks`를 추가.

- [ ] **Step 4: 브라우저 검수**

dev 재시작 → `/inbox` → "정리 노트 제안" 섹션에 카드 노출·승인/거절 왕복 200 확인(read_console_messages 에러 0). Youtu-LLM 논문의 실제 대기 16건이 보여야 한다.

- [ ] **Step 5: Commit**

```bash
git add src/app/inbox/inbox-client.tsx src/app/inbox/page.tsx
git commit -F .git/CM   # "feat: H-2a 인박스 note 제안 카드(근거 앵커·승인/거절·거절 사유)"
```

---

## Task 8: nav 뱃지 pending 합산에 note 제안 포함

**Files:**
- Modify: `src/ops/status-data.ts:63`
- Test: `tests/ops/status-note-count.test.ts`(또는 기존 status-data 테스트에 추가)

- [ ] **Step 1: 실패 테스트 작성**

기존 `loadOpsQueueCounts`(또는 상당 함수)가 pending을 셀 때 note_task_link·concept_link를 포함하는지 검증. area_suggest는 여전히 제외.

```typescript
// pending에 note_task_link 1·note_concept_link 1·note_area_suggest 1을 넣고,
// 카운트가 task_link·concept_link 2만 더하고 area_suggest는 안 세는지 확인.
```

- [ ] **Step 2: 실패 확인 → Step 3: 구현**

`src/ops/status-data.ts:63`의 `notInArray(classifyInbox.kind, [...NOTE_INBOX_KINDS])`를 area_suggest만 제외로 교체:

```typescript
    .where(and(eq(classifyInbox.status, "pending"), notInArray(classifyInbox.kind, ["note_area_suggest"])));
```

(NOTE_INBOX_KINDS import가 이 변경 후 unused면 제거. classify GET·home-data도 동일 정책이 필요한지 확인 — nav 뱃지 SSOT는 status-data이므로 여기만 바꾸고, inbox-data는 Task 6의 별도 쿼리가 담당. home-data의 홈 신호 한 줄은 별도 판단 — 이 태스크 범위는 nav 뱃지.)

- [ ] **Step 4: 통과 + 전체 회귀 → Step 5: Commit**

Run: `npm test`
```bash
git add src/ops/status-data.ts tests/ops/status-note-count.test.ts
git commit -F .git/CM   # "feat: H-2a nav 뱃지 pending에 note 제안 포함(area_suggest만 제외)"
```

---

## Task 9: 통합 검증 + 브랜치 병합

- [ ] **Step 1: 전체 테스트 + tsc**

Run: `npm test` 후 `npx tsc --noEmit`
Expected: 전량 PASS · tsc 클린.

- [ ] **Step 2: 라이브 E2E(dev 재시작)**

`/inbox`에서 Youtu-LLM 실제 대기 16건(task_link 5·concept_link 11) 승인/거절 왕복. 승인 후 허브(`/papers/93a67c0a-...`)에서 task/개념 칩이 늘었는지 확인(paper_tasks·paper_methods 착지). nav 뱃지 수 증가 확인.

- [ ] **Step 3: 병합**

```bash
git checkout master
git merge --no-ff fix/h2a-suggestion-approval -m "merge: H-2a 분류 제안 승인 루프"
git branch -d fix/h2a-suggestion-approval
```

- [ ] **Step 4: 스펙 §9 진행 기록 갱신**

`docs/superpowers/specs/2026-07-23-h-paper-agent-design.md` §9에 H-2a 완료 기록(승인 착지·task 확장·테스트 수).

---

## Self-Review 메모(작성자)

- **스펙 커버리지**: §5e task 확장(Task 1·3)·concept note(Task 1·4)·area_suggest 제외(Task 6)·개별 승인 경계(전체). updatedAt(§9 H-1 설계 노트, Task 2). 리더 대조 패널·큐 뱃지는 H-2b로 분리(이 플랜 밖 — 의도적).
- **타입 일관성**: `NoteSuggestionRow`(inbox-data 정의) → inbox-client props → 카드. `approveNoteTaskLink`/`approveNoteConceptLink` 시그니처가 Task 3·4·5 동일.
- **주의**: Task 5 Step 1과 Task 8 Step 1은 실제 시드+어서션으로 채워야 함(기존 tests/api·tests/ops 관례 확인 후). Task 7 Step 2의 SectionHeader 실제 컴포넌트명은 파일에서 확인.
