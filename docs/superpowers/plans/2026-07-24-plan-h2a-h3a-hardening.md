# H-2a/H-3a 하드닝 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.

**Goal:** 전반적 리뷰(5차원·적대적 검증)가 확정한 결함 8건 수리 — H-2a 승인·H-3a dedup/merge의 크로스-태스크 이음매. 특히 A·B는 승인 기능을 안전하게 만드는 릴리스 블로커.

**Architecture:** §5e/§5f 정합. 승인이 §6b 불변식(승인>수확·비파편화)을 강제하도록. 테스트 헬퍼 `createTestDb`, papers `status:"ready"`. 커밋 BOM-safe(.git/CM+첫바이트+git commit -F). 트레일러 `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.

---

## Task 1 (A·important): CWC 재수확이 승인 개념 링크를 지우지 않게
**Files:** `src/ingest/harvest-cwc.ts` (line 80·157) · `tests/ingest/harvest-cwc.test.ts`
결함: `paper_methods` 삭제가 source 무관(80·157) — paper_tasks(79·146)는 `source='cwc'`인데 methods만 누락 → 재수확이 `source='note'`(승인) 링크를 영구 삭제(§6b 위반).

- [ ] **Step 1: 실패 테스트.** `tests/ingest/harvest-cwc.test.ts`에 추가(기존 "수동 행 보존" 패턴 참고). 논문에 `paper_methods` 2행(source='cwc' methodId=M1, source='note' methodId=M2) 시드 → harvestCwcPaper(재수확, CWC가 M1만 반환) → **note 행(M2) 생존, cwc 행은 교체** 확인. 메인 경로 + 404 드롭아웃 경로(line 80) 둘 다.
- [ ] **Step 2: 실패 확인** — 현재 M2가 삭제됨.
- [ ] **Step 3: 구현.** line 80·157의 `tx.delete(paperMethods).where(eq(paperMethods.paperId, paperId))`를 `tx.delete(paperMethods).where(and(eq(paperMethods.paperId, paperId), eq(paperMethods.source, "cwc")))`로. `and` 이미 import됨. (line 159 재삽입은 onConflictDoNothing이라 note 행 보존 정합.)
- [ ] **Step 4: 통과 + `npx vitest run tests/ingest/`.**
- [ ] **Step 5: Commit** `fix: 하드닝 A — CWC 재수확이 승인 note paper_methods 보존(source=cwc만 삭제·§6b)`.

---

## Task 2 (C·E·important+minor): concept-dedup 오병합 2종
**Files:** `src/notes/concept-dedup.ts` · `tests/notes/concept-dedup.test.ts`
C(important): `gated-deltanet-2`가 `gated-deltanet`에 prefix-매칭돼 버전 변형을 병합(둘 다 실DB 존재). E(minor): `text-to-image` setEq `image-to-text`(토큰집합 동일) 방향 오병합.

- [ ] **Step 1: 실패 테스트 추가.**
```typescript
it("숫자 버전 접미사는 병합 안 함(gated-deltanet-2 vs gated-deltanet)", () => {
  const ex = [{ slug: "gated-deltanet", name: "Gated DeltaNet", aliases: [] as string[] }];
  expect(resolveNewConcepts([P("gated-deltanet-2")], ex)[0].isNew).toBe(true);
});
it("exact 변형이 있으면 base prefix보다 exact 우선", () => {
  const ex = [
    { slug: "flash-attention", name: "Flash Attention", aliases: [] as string[] },
    { slug: "flash-attention-fast", name: "Flash Attention Fast", aliases: [] as string[] },
  ];
  const out = resolveNewConcepts([P("flash-attention-fast", false)], ex); // 이미 존재 isNew=false 통과
  expect(out[0].slug).toBe("flash-attention-fast");
});
it("방향 연결어는 순서 일치 요구(text-to-image ≠ image-to-text)", () => {
  const ex = [{ slug: "image-to-text", name: "Image to Text", aliases: [] as string[] }];
  expect(resolveNewConcepts([P("text-to-image")], ex)[0].isNew).toBe(true);
});
```
(기존 케이스 — prefix `multi-latent-attention`→`-mla`(비숫자 접미)·오병합 방지 등 — 은 그대로 통과해야.)
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현.** `sameConcept`를 exact(setEq/alias·방향 가드)와 prefix(≥2토큰·숫자접미 제외)로 분리하고, `resolveNewConcepts`가 **exact 먼저, 없으면 prefix**로 매칭:
```typescript
const CONNECTIVES = new Set(["to", "vs", "from", "into"]);
function exactMatch(pSlug: string, e: ExistingConcept): boolean {
  const pt = tokens(pSlug);
  const hasConn = [...pt].some((t) => CONNECTIVES.has(t));
  for (const c of [e.slug, e.name, ...(e.aliases ?? [])]) {
    const ct = tokens(c);
    const connHere = hasConn || [...ct].some((t) => CONNECTIVES.has(t));
    if (connHere) { if (norm(pSlug) === norm(c)) return true; } // 방향 있으면 순서 일치
    else if (setEq(pt, ct)) return true;
  }
  return false;
}
function prefixMatch(pSlug: string, e: ExistingConcept): boolean {
  const pn = norm(pSlug), pt = tokens(pSlug);
  for (const c of [e.slug, e.name, ...(e.aliases ?? [])]) {
    const cn = norm(c), ct = tokens(c);
    const [shortN, shortT, longN] = pn.length <= cn.length ? [pn, pt, cn] as const : [cn, ct, pn] as const;
    if (shortT.size >= 2 && longN.startsWith(shortN + "-")) {
      const suffix = longN.slice(shortN.length + 1);
      if (/[a-z]/.test(suffix)) return true; // 순수 숫자 접미(버전)는 병합 안 함
    }
  }
  return false;
}
export function resolveNewConcepts(proposals: NoteProposal[], existing: ExistingConcept[]): NoteProposal[] {
  return proposals.map((p) => {
    if (p.isNew === false) return p;
    const hit = existing.find((e) => exactMatch(p.slug, e)) ?? existing.find((e) => prefixMatch(p.slug, e));
    return hit ? { ...p, isNew: false, slug: hit.slug } : p;
  });
}
```
(기존 `sameConcept` 제거·`setEq`/`tokens`/`norm` 유지.)
- [ ] **Step 4: 통과 확인(기존+신규 전부).**
- [ ] **Step 5: Commit** `fix: 하드닝 C·E — dedup 숫자버전 접미·방향 연결어 오병합 차단·exact 우선`.

---

## Task 3 (B·D·G·important+minor): 승인 핸들러 하드닝
**Files:** `src/notes/approve-suggestion.ts` · `tests/notes/approve-suggestion.test.ts`
B(important): 승인 시 dedup 미적용 → pending 11건이 승인 시 파편화. D: merged 개념에 링크 가능. G(minor): 기존 cwc task 링크 승인이 provenance 미기록.

- [ ] **Step 1: 실패 테스트 추가.**
```typescript
// B+D: pending isNew=true 개념 slug가 기존 active와 prefix-매칭이면 승인 시 새 개념 안 만들고 기존에 링크
it("승인 시 dedup — false-new 개념은 기존 active에 링크(새 methods 생성 없음)", async () => {
  const db = await createTestDb();
  const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
  const [exist] = await db.insert(methods).values({ cwcId: "m1", name: "Multi-latent Attention (MLA)", slug: "multi-latent-attention-mla" }).returning();
  const [row] = await db.insert(classifyInbox).values({ kind: "note_concept_link", status: "pending",
    payload: { paperId: p.id, slug: "multi-latent-attention", reason: "r", quotes: ["q"], isNew: true } }).returning();
  const before = (await db.select().from(methods)).length;
  const res = await approveNoteConceptLink(db, row.id);
  expect(res.ok).toBe(true);
  expect((await db.select().from(methods)).length).toBe(before); // 새 개념 없음
  const links = await db.select().from(paperMethods).where(eq(paperMethods.methodId, exist.id));
  expect(links).toHaveLength(1); // 기존에 링크
});
// D: merged 개념 slug 승인은 링크 안 만듦
it("merged 개념 slug(isNew=false)는 승인 실패(dead pointer 방지)", async () => {
  const db = await createTestDb();
  const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
  await db.insert(methods).values({ name: "dead", slug: "dead-concept", origin: "promoted", status: "merged" });
  const [row] = await db.insert(classifyInbox).values({ kind: "note_concept_link", status: "pending",
    payload: { paperId: p.id, slug: "dead-concept", reason: "r", quotes: ["q"], isNew: false } }).returning();
  const res = await approveNoteConceptLink(db, row.id);
  expect(res.ok).toBe(false);
  expect(await db.select().from(paperMethods)).toHaveLength(0);
});
// G: 기존 cwc task 링크에 승인 → source=manual로 승격(provenance 기록)
it("기존 cwc paper_task를 note_task_link 승인 시 source=manual로 승격", async () => {
  const db = await createTestDb();
  const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
  const [t] = await db.insert(tasks).values({ cwcId: "c1", name: "LM", slug: "language-modeling" }).returning();
  await db.insert(paperTasks).values({ paperId: p.id, taskId: t.id, isPrimary: true, source: "cwc" });
  const [row] = await db.insert(classifyInbox).values({ kind: "note_task_link", status: "pending",
    payload: { paperId: p.id, slug: "language-modeling", reason: "r", quotes: ["q"], isNew: false } }).returning();
  const res = await approveNoteTaskLink(db, row.id);
  expect(res.ok).toBe(true);
  const [link] = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, p.id), eq(paperTasks.taskId, t.id)));
  expect(link.source).toBe("manual"); // 승격
  expect(link.isPrimary).toBe(true);  // primary 보존
});
```
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현.**
  (a) `approveNoteConceptLink`: methods 조회에 `and(eq(slug), eq(status,"active"))`(D). `!method && isNew`일 때 promoted 생성 전에 `resolveNewConcepts([{slug,reason:"",quotes:[],isNew:true}], activeMethods)`로 dedup(B) — `resolved.isNew===false`면 그 slug의 active method에 링크, 아니면 기존대로 promoted 생성(멱등). import `resolveNewConcepts` from `./concept-dedup`, `and` 이미 있음.
  (b) `approveNoteTaskLink`: paperTasks insert의 `.onConflictDoNothing()`를 `.onConflictDoUpdate({ target: [paperTasks.paperId, paperTasks.taskId], set: { source: "manual" } })`로(G — isPrimary는 set에서 제외해 보존).
- [ ] **Step 4: 통과 + `npx vitest run tests/notes/`.**
- [ ] **Step 5: Commit** `fix: 하드닝 B·D·G — 승인 시 개념 dedup·merged 가드·task provenance 승격(§6b)`.

---

## Task 4 (F·minor): mergeMethod 트랜잭션
**Files:** `src/notes/merge-method.ts`
- [ ] **Step 1:** 기존 테스트가 여전히 통과하는지 확인(회귀 방지 — 새 테스트 불요, 원자성은 단위테스트 어려움).
- [ ] **Step 2: 구현.** 4개 쓰기(fromLinks insert 루프·delete·to.aliases update·from status update)를 `await db.transaction(async (tx) => { ... })`로 감싸고 tx로 실행. 초기 가드 select(from/to·존재·merged 검사)는 트랜잭션 밖 유지. corpus/dedupe.ts 관례 참고.
- [ ] **Step 3: `npx vitest run tests/notes/merge-method.test.ts` + tsc.**
- [ ] **Step 4: Commit** `fix: 하드닝 F — mergeMethod 원자 트랜잭션(유령 활성 개념 창 제거)`.

---

## Task 5 (H·minor): 홈 분류 제안 카운트 정합
**Files:** `src/app/home/home-data.ts` · `tests/home/*`
결함: home "분류 제안"이 note kind 전량 제외(43)인데 nav 뱃지·/inbox는 note task/concept 포함(59) — 홈이 16 과소. 주석은 "nav 뱃지와 동일"이라 주장하나 어긋남.
- [ ] **Step 1: 실패/수정 테스트.** home classify 카운트가 note_task_link·concept_link 포함, area_suggest만 제외(nav 뱃지 SSOT와 일치)하는지.
- [ ] **Step 2: 구현.** home-data.ts:174의 `notInArray(kind, [...NOTE_INBOX_KINDS])`를 `notInArray(kind, ["note_area_suggest"])`로. 169-170 stale 주석 갱신(nav 뱃지와 동일 정책 명시). `NOTE_INBOX_KINDS` import 미사용되면 제거.
- [ ] **Step 3: 통과 + `npm test`.**
- [ ] **Step 4: Commit** `fix: 하드닝 H — 홈 분류 제안 카운트를 nav 뱃지 SSOT와 정합(note task/concept 포함)`.

---

## Task 6: 통합 + 병합
- [ ] `npm test` + `npx tsc --noEmit` 클린.
- [ ] master 병합(--no-ff) + 브랜치 삭제.
- [ ] 스펙 §9 하드닝 완료 기록(A~H·잔여 minor 목록).

## Self-Review 메모
- 커버리지: A(harvest source scope)·B(승인 dedup)·C(숫자접미)·D(merged 가드)·E(방향어)·F(트랜잭션)·G(provenance)·H(홈 카운트). 순서: Task 2(concept-dedup) → Task 3(approve가 resolveNewConcepts 사용)이 의존. 나머지 독립.
- 잔여 minor(후순위·이 플랜 밖): 앵커 짧은인용 단어내부(실데이터 전부 ≥12토큰 잠복)·note_area_suggest 종착없음·rejectReason write-only·task double-primary 레이스·라우트/ingest 통합 테스트.
- 타입: resolveNewConcepts 시그니처 불변(Task 2에서 내부만 리팩터). approve 핸들러 반환 shape 불변.
