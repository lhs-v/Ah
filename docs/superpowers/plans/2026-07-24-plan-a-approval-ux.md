# A: 승인 경험 완성 (허브 제안 탭 + Pass B 중복 제거) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.

**Goal:** H-2a 승인 루프를 실제로 쓸 만하게 — (A-2) Pass B가 이미 붙은 task/concept은 빼고 빈틈만 제안, (A-1) 허브에 논문별 "제안" 탭을 붙여 원문 보며 task/concept 분리 트리아지. 둘 다 전역 인박스와 **동일 원천**이라 파편화 0.

**Architecture:** §5f·§6b 정합. 제안 원천 = 단일 `classify_inbox`(force-dynamic 라이브 조회·무저장). 허브 탭·전역 /inbox 모두 같은 테이블을 조회하고 승인은 같은 `/api/classify` → 한 곳 승인이 양쪽에서 즉시 소멸. 테스트 헬퍼 `createTestDb`, papers `status:"ready"`. 커밋 BOM-safe.

---

## Task 1 (A-2): Pass B가 이미 연결된 task/concept 재제안 안 하게
**결함:** ingestPassB가 Pass B 제안을 적립할 때 이 논문에 **이미 붙은** paperTasks/paperMethods를 걸러내지 않아, 중복(redundant) 제안이 인박스 노이즈로 쌓인다(리뷰 G의 뿌리·스펙 §1 의도 미구현).
**Files:** `src/notes/ingest-note.ts`(ingestPassB) · `src/notes/context-package.ts`(buildSystemPackage — LLM 안내용) · `src/notes/prompts.ts`(Pass B 프롬프트) · tests.

- [ ] **Step 1 — 실패 테스트** `tests/notes/ingest-note.test.ts`에 추가: 논문에 paperTasks(slug 't-linked')·paperMethods(slug 'c-linked') 시드 → Pass B 출력이 taskLinks:[{slug:'t-linked',isNew:false},{slug:'t-new',isNew:false}]·conceptLinks:[{slug:'c-linked',isNew:false},{slug:'c-new',isNew:true}] → ingestPassB 후 classify_inbox에 **'t-linked'·'c-linked'는 없고 't-new'·'c-new'만** 적립. (이미 연결된 건 제안 안 함.)
- [ ] **Step 2 — 실패 확인.**
- [ ] **Step 3 — 구현.** ingestPassB에서 candidates 만들기 전에 이 논문의 현재 연결을 로드:
```typescript
const linkedTasks = new Set((await db.select({ slug: tasks.slug }).from(paperTasks).innerJoin(tasks, eq(tasks.id, paperTasks.taskId)).where(eq(paperTasks.paperId, paperId))).map((r) => r.slug));
const linkedConcepts = new Set((await db.select({ slug: methods.slug }).from(paperMethods).innerJoin(methods, eq(methods.id, paperMethods.methodId)).where(eq(paperMethods.paperId, paperId))).map((r) => r.slug));
```
그리고 conceptLinks(resolveNewConcepts 후)·taskLinks에서 `linkedConcepts`/`linkedTasks`에 이미 있는 slug를 **드롭**(이미 연결됨). import `tasks, paperTasks, methods, paperMethods` 확인. resolveNewConcepts는 slug를 기존으로 강등할 수 있으므로 **드롭은 강등 이후** 적용(강등된 slug가 linked면 드롭).
- [ ] **Step 4 — buildSystemPackage·프롬프트 안내(선택적 보강).** buildSystemPackage에 `linkedTaskSlugs`·`linkedConceptSlugs`(이 논문 현재 연결) 추가하고, prompts.ts buildPassBPrompt에 "이미 연결됨(재제안 금지): {목록}" 한 줄 주입(LLM 안내 — 결정론 드롭이 1차 방어, 이건 2차). 테스트는 buildSystemPackage가 두 필드를 담는지.
- [ ] **Step 5 — 통과 + `npx vitest run tests/notes/` + `npm test` + tsc.**
- [ ] **Step 6 — Commit** `feat: A-2 Pass B가 이미 연결된 task/concept 재제안 제외(빈틈만·§1)`.

---

## Task 2 (A-1a): 논문별 제안 로더 (전역 인박스와 동일 원천)
**Files:** `src/app/papers/[id]/paper-suggestions-data.ts`(신규) · tests.

- [ ] **Step 1 — 실패 테스트** `tests/notes/paper-suggestions.test.ts`: 논문 A·B 각각에 note_task_link·note_concept_link·note_area_suggest 시드 → `loadPaperSuggestions(db, A.id)`가 **A의 task_link·concept_link만**(area_suggest 제외·B 것 제외) 반환, `NoteSuggestionRow` 형태(id·slug·reason·quotes·isNew), task/concept 분리.
- [ ] **Step 2 — 실패 확인.**
- [ ] **Step 3 — 구현.** `src/app/papers/[id]/paper-suggestions-data.ts`:
```typescript
import { and, asc, eq, inArray } from "drizzle-orm";
import { classifyInbox } from "@/db/schema";
import type { Db } from "@/db/client";
import type { NoteSuggestionRow } from "@/app/inbox/inbox-data"; // 동일 타입 재사용(원천 일치)

export async function loadPaperSuggestions(db: Db, paperId: string): Promise<{ taskLinks: NoteSuggestionRow[]; conceptLinks: NoteSuggestionRow[] }> {
  const rows = await db.select().from(classifyInbox)
    .where(and(eq(classifyInbox.status, "pending"), inArray(classifyInbox.kind, ["note_task_link", "note_concept_link"])))
    .orderBy(asc(classifyInbox.createdAt));
  const mine = rows.filter((r) => (r.payload as { paperId?: string })?.paperId === paperId);
  const toRow = (r: typeof classifyInbox.$inferSelect): NoteSuggestionRow => {
    const pl = r.payload as { paperId: string; slug: string; reason?: string; quotes?: string[]; isNew?: boolean };
    return { id: r.id, paperId: pl.paperId, paperTitle: null, slug: pl.slug, reason: pl.reason ?? "", quotes: Array.isArray(pl.quotes) ? pl.quotes : [], isNew: pl.isNew === true };
  };
  return { taskLinks: mine.filter((r) => r.kind === "note_task_link").map(toRow), conceptLinks: mine.filter((r) => r.kind === "note_concept_link").map(toRow) };
}
```
(전역 inbox-data와 **같은 classify_inbox·같은 필터**, paperId 스코프만 추가 — 파편화 0.)
- [ ] **Step 4 — 통과 + tsc.**
- [ ] **Step 5 — Commit** `feat: A-1a 논문별 제안 로더(classify_inbox 동일 원천·paperId 스코프)`.

---

## Task 3 (A-1b): 허브 "제안" 탭 UI
**Files:** `src/app/papers/[id]/paper-tabs.tsx`(탭 추가) · `src/app/papers/[id]/page.tsx`(로더 호출·전달) · 제안 탭 클라 컴포넌트(신규 or inbox-client의 NoteSuggestionCard 재사용).

- [ ] **Step 1 — 파악.** `paper-tabs.tsx`를 통독해 탭 구조(개요·참고문헌·피인용·하이라이트)와 탭 추가 방식·활성 상태 관리 확인. `inbox-client.tsx`의 `NoteSuggestionCard`(승인/거절 optimistic·`/api/classify`)를 export 가능한지 확인(재사용 — 없으면 export 추가).
- [ ] **Step 2 — 제안 탭 컴포넌트.** "제안" 탭 콘텐츠: **TASK 섹션 / CONCEPT 섹션 분리**(요청), 각각 NoteSuggestionCard 재사용(승인=`{approve:id}`·거절=`{reject:id,reason}`). 성공 시 카드 목록에서 제거(inbox와 동일 onDone 패턴). 둘 다 0이면 "제안 없음" 안내. 근거 앵커(quotes)·[근거 위치] — 리더 점프는 후속(이 태스크는 목록·승인/거절까지).
- [ ] **Step 3 — 배선.** page.tsx가 `loadPaperSuggestions(db, id)` 호출해 paper-tabs에 전달, paper-tabs에 "제안(N)" 탭 추가(N=task+concept, 0이면 탭 숨김 or 비활성 — 기존 탭 관례 따름).
- [ ] **Step 4 — 브라우저 검수(dev 서버 localhost:3000 가동 중).** navigate `/papers/93a67c0a-...`, 제안 탭에 task/concept 분리 렌더·개수 확인(대기분), read_console_messages 에러 0. **비파편화 확인**: 제안 탭에서 1건 승인 → 그 카드 사라짐 + `/inbox` 재조회 시 전역에서도 사라짐(같은 원천). **단 실데이터 승인이니, 검수는 렌더까지만 하고 승인 클릭은 사용자 몫으로 남길지 판단** — 여기선 렌더·개수·에러 0만 확인하고 승인 클릭은 하지 말 것(대기 16건 보존).
- [ ] **Step 5 — tsc + 관련 테스트.** 컴포넌트 로직은 브라우저 검수로, 데이터는 Task 2 테스트로 커버.
- [ ] **Step 6 — Commit** `feat: A-1b 허브 "제안" 탭 — task/concept 분리·전역 인박스 동일 원천`.

---

## Task 4: 통합 + 병합
- [ ] `npm test` + `npx tsc --noEmit` 클린.
- [ ] master 병합(--no-ff) + 브랜치 삭제. 스펙 §9 A-1/A-2 완료 기록.

## Self-Review 메모
- 비파편화 핵심(요청): 허브 탭·전역 인박스가 **같은 classify_inbox 라이브 조회**·같은 /api/classify → 한 곳 승인=양쪽 소멸(저장 사본 0). Task 2가 전역 inbox-data의 `NoteSuggestionRow`를 재사용해 형 일치.
- A-2 드롭은 resolveNewConcepts 강등 **이후** 적용(강등된 slug가 이미 linked면 드롭). area_suggest는 계속 제외.
- 리더 앵커 점프는 후속(H-2b 리더 대조 패널과 함께).
