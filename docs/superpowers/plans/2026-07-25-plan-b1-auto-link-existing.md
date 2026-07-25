# B-1: 기존 어휘 링크 자동 승인 (§5f #1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.

**Goal:** Pass B가 **이미 존재하는 task/concept에 연결**하자는 제안(isNew=false)은 인박스를 우회해 즉시 적용하고, **발명(isNew=true)만 사람 승인**으로 남긴다. §5f #1 승인 절단면 구현 — 인박스 부담을 발명·구조변경으로 한정.

**Architecture — §0 "자동 적용 0"의 명문화된 예외 범위:**
- **자동 적용 대상**: `isNew=false` **且** 그 slug가 실제 존재(tasks / methods active). 통제 어휘 재사용이라 파편화 위험 0(§5f #1 근거: 링크는 값싸고 안전, 발명이 위험).
- **승인 유지**: `isNew=true`(발명)·병합·개명. area_suggest는 계속 제외(§5e).
- **provenance 정직성**: 자동 적용분은 사람 승인분과 구분되는 `source='note_auto'`. 사람 승인은 기존대로(`manual`/`note`). harvest-cwc는 `source='cwc'`만 삭제하므로 note_auto도 재수확에서 보존(하드닝 A와 대칭).
- **isPrimary 절대 불변**: 자동 task 링크는 `isPrimary=false` 고정 — primary는 논문의 **Area 파생을 결정**하므로 CWC·사람만 정한다(§5f #5).
- **미존재 slug(isNew=false인데 없음)**: 승인해도 실패하는 무효 제안이라 인박스에 넣지 않고 드롭·카운트(러너 로그로 가시화).

**Tech Stack:** Drizzle · PGlite 테스트(`createTestDb`, papers `status:"ready"`) · Vitest. 커밋 BOM-safe(.git/CM + 첫바이트 검사 + `git commit -F`), 트레일러 `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.

---

## Task 1: 스키마 — source에 note_auto
**Files:** `src/db/schema.ts`(paperTasks·paperMethods) · 마이그레이션.

- [ ] **Step 1:** enum 확장(둘 다).
```typescript
// paperTasks
  source: text("source", { enum: ["cwc", "manual", "note_auto"] }).notNull().default("cwc"),
// paperMethods
  source: text("source", { enum: ["cwc", "mentions", "note", "note_auto"] }).notNull().default("cwc"),
```
주석 한 줄 추가: `note_auto = Pass B 기존 어휘 링크 자동 적용(§5f #1 — 사람 승인 아님·재수확 보존)`.
- [ ] **Step 2:** `DATABASE_URL="postgres://paperwiki:paperwiki@localhost:5432/paperwiki" npm run db:generate`. **text-enum은 TS-only라 SQL diff가 0일 수 있다** — 그러면 마이그레이션 파일이 안 생기는 게 정상(이전 0030 paper_methods 'note' 추가 전례). 파일이 생기면 `.sql`+`_journal.json`+snapshot 3개 함께 커밋, 안 생기면 schema.ts만.
- [ ] **Step 3:** `npm test` 스모크(스키마 타입 변경이 기존 테스트를 깨지 않는지) + `npx tsc --noEmit`.
- [ ] **Step 4: Commit** `feat: B-1 스키마 — source에 note_auto(자동 적용 링크 구분·§5f #1)`.

---

## Task 2: ingestPassB 자동 적용 분기 (핵심)
**Files:** `src/notes/ingest-note.ts` · `scripts/note-run.ts`(반환형 소비처) · `tests/notes/ingest-note.test.ts`.

현재 `ingestPassB`는 A-2까지 적용된 상태: dedup 강등(resolveNewConcepts) → 이미 연결분 드롭 → candidates → 재상정 가드 → 인박스 적립, 반환 `number`(적립 수).

- [ ] **Step 1 — 실패 테스트** (`tests/notes/ingest-note.test.ts`, 기존 beforeEach/RAW 관례):
```typescript
it("isNew=false 기존 어휘 링크는 자동 적용(인박스 우회·note_auto·isPrimary 불변), isNew=true는 인박스", async () => {
  // 시드: 기존 task 'retrieval', 기존 active method 'attention'. 논문은 이미 다른 task로 primary 보유.
  const [t] = await db.insert(tasks).values({ cwcId: "c1", name: "Retrieval", slug: "retrieval" }).returning();
  const [m] = await db.insert(methods).values({ cwcId: "m1", name: "Attention", slug: "attention" }).returning();
  const [pt] = await db.insert(tasks).values({ cwcId: "c0", name: "Prim", slug: "prim" }).returning();
  await db.insert(paperTasks).values({ paperId: paper.id, taskId: pt.id, isPrimary: true, source: "cwc" });
  const raw = JSON.stringify({
    areaSuggest: null,
    taskLinks: [{ slug: "retrieval", reason: "r", quotes: ["q"], isNew: false }],
    conceptLinks: [
      { slug: "attention", reason: "r", quotes: ["q"], isNew: false },
      { slug: "brand-new-concept", reason: "r", quotes: ["q"], isNew: true },
    ],
  });
  const res = await ingestPassB(db, paper.id, raw);
  expect(res.autoApplied).toBe(2);   // 기존 task+concept 즉시 연결
  expect(res.deposited).toBe(1);     // 발명만 인박스
  // 자동 링크: note_auto·isPrimary=false(기존 primary 불변)
  const [tl] = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, paper.id), eq(paperTasks.taskId, t.id)));
  expect(tl.source).toBe("note_auto");
  expect(tl.isPrimary).toBe(false);
  const [ml] = await db.select().from(paperMethods).where(eq(paperMethods.methodId, m.id));
  expect(ml.source).toBe("note_auto");
  // 인박스엔 발명 1건만(자동 적용분은 없음)
  const inbox = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
  expect(inbox).toHaveLength(1);
  expect((inbox[0].payload as {slug:string}).slug).toBe("brand-new-concept");
});

it("primary 없는 논문에도 자동 task 링크는 isPrimary=false(Area 파생 불간섭·§5f #5)", async () => {
  const [t] = await db.insert(tasks).values({ cwcId: "c1", name: "R", slug: "retrieval" }).returning();
  const raw = JSON.stringify({ areaSuggest: null, taskLinks: [{ slug: "retrieval", reason: "r", quotes: ["q"], isNew: false }], conceptLinks: [] });
  await ingestPassB(db, paper.id, raw);
  const [tl] = await db.select().from(paperTasks).where(eq(paperTasks.taskId, t.id));
  expect(tl.isPrimary).toBe(false);
});

it("isNew=false인데 slug 미존재면 드롭(인박스 적립 안 함·승인 불가 제안 차단)", async () => {
  const raw = JSON.stringify({ areaSuggest: null, taskLinks: [{ slug: "ghost-task", reason: "r", quotes: ["q"], isNew: false }], conceptLinks: [] });
  const res = await ingestPassB(db, paper.id, raw);
  expect(res.deposited).toBe(0);
  expect(res.autoApplied).toBe(0);
  expect(await db.select().from(classifyInbox)).toHaveLength(0);
});
```
- [ ] **Step 2 — 실패 확인** (현재는 전부 인박스로 가고 반환이 number).
- [ ] **Step 3 — 구현.** A-2의 "이미 연결분 드롭" **이후**, candidates 조립 **이전**에 분기:
```typescript
// 기존 어휘 링크 자동 적용(§5f #1) — isNew=false이고 실존하는 slug만. 발명(isNew=true)은 인박스 유지.
// isPrimary는 절대 세우지 않는다(§5f #5 — primary가 Area 파생을 결정하므로 CWC·사람 소관).
// 미존재 slug(isNew=false)는 승인해도 실패하는 무효 제안이라 드롭.
const taskBySlug = new Map(
  (await db.select({ id: tasks.id, slug: tasks.slug }).from(tasks)).map((t) => [t.slug, t.id] as const),
);
const methodBySlug = new Map(
  (await db.select({ id: methods.id, slug: methods.slug }).from(methods).where(eq(methods.status, "active"))).map((m) => [m.slug, m.id] as const),
);
let autoApplied = 0;
const depositTasks: typeof taskLinks = [];
for (const p of taskLinks) {
  if (p.isNew === true) { depositTasks.push(p); continue; }
  const taskId = taskBySlug.get(p.slug);
  if (!taskId) continue; // 무효 제안 드롭
  await db.insert(paperTasks).values({ paperId, taskId, isPrimary: false, source: "note_auto" }).onConflictDoNothing();
  autoApplied++;
}
const depositConcepts: typeof conceptLinksNew = [];
for (const p of conceptLinksNew) {
  if (p.isNew === true) { depositConcepts.push(p); continue; }
  const methodId = methodBySlug.get(p.slug);
  if (!methodId) continue; // 무효 제안 드롭
  await db.insert(paperMethods).values({ paperId, methodId, source: "note_auto" }).onConflictDoNothing();
  autoApplied++;
}
```
그리고 candidates는 `depositTasks`/`depositConcepts`로 조립. 반환을 `{ deposited: n, autoApplied }`로 변경(함수 JSDoc 갱신).
- [ ] **Step 4 — 소비처 갱신.** `scripts/note-run.ts`의 `ingestPassB` 반환 사용부를 새 형태로(로그에 `적립 N건·자동연결 M건` 노출). 다른 소비처가 있으면 grep로 찾아 갱신. `npx tsc --noEmit`으로 확인.
- [ ] **Step 5 — 통과 + 회귀** `npx vitest run tests/notes/` + `npm test`.
- [ ] **Step 6: Commit** `feat: B-1 기존 어휘 링크 자동 적용(§5f #1 — 발명만 승인·note_auto·isPrimary 불변)`.

---

## Task 3: 재수확 보존 회귀 테스트 (하드닝 A와 대칭)
**Files:** `tests/ingest/harvest-cwc.test.ts`.
자동 적용 링크(`note_auto`)도 CWC 재수확에서 보존돼야 한다(harvest-cwc는 `source='cwc'`만 삭제 — 이미 그렇게 고쳤으니 **회귀 방지 테스트**만).

- [ ] **Step 1 — 테스트 추가.** 하드닝 A 테스트("승인 note paperMethods 보존") 패턴 그대로: 논문에 `paper_methods{source:'note_auto'}`·`paper_tasks{source:'note_auto'}` 시드 → 재수확(CWC가 다른 항목 반환) → **note_auto 행 생존** 확인(메인 경로·404 경로 둘 다면 더 좋음).
- [ ] **Step 2 — 실행.** 통과해야 정상(수정 불요·이미 source 스코프됨). **실패하면** 그건 진짜 결함이니 harvest-cwc의 paper_tasks/paper_methods delete 스코프를 확인해 보고.
- [ ] **Step 3: Commit** `test: B-1 note_auto 링크 재수확 보존 회귀(하드닝 A 대칭)`.

---

## Task 4: 통합 + 병합
- [ ] `npm test` + `npx tsc --noEmit` 클린.
- [ ] master 병합(--no-ff)·브랜치 삭제.
- [ ] 스펙 §9에 B-1 완료 기록(§5f #1 구현·note_auto·isPrimary 불변·무효 제안 드롭).

## Self-Review 메모
- §5f #1 절단면 정확 구현: 기존 링크=자동, 발명=승인. area_suggest 제외 유지(§5e).
- **파편화 방지**: 새 테이블·새 경로 0 — 기존 paperTasks/paperMethods에 source 값만 추가, ingestPassB 내부 분기만. 승인 핸들러(approve-suggestion)는 무변경(발명 승인 경로 그대로).
- **가역성**: 자동 링크는 허브 칩으로 즉시 보이고 source=note_auto로 감사·되돌림 가능(대량 취소가 필요해지면 후속 — 지금은 YAGNI).
- 반환형 변경(number→객체)이 유일한 breaking 지점 — 소비처 note-run.ts만 확인·갱신.
