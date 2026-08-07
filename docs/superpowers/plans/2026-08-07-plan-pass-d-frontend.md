# Pass D 프런트 — 페이지·편집·잠금·알림·내부 피드 구현 플랜

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pass D가 채운 절 625행·이력 922행을 화면에 세운다 — 절 렌더(인라인 출처·접이식 이력), 사용자 편집·잠금, 잠긴 절의 갱신 후보 알림, `/status` 내부 변경 피드.

**Architecture:** 읽기는 새 모듈 `entity-history.ts`(이력·출처·갱신 후보 계산) 하나로 모으고, 렌더는 개념·분야 페이지가 공유하는 서버 컴포넌트 하나로 세운다. 쓰기는 기존 관례 그대로 — 순수 검증(`logic.ts`) + 얇은 HTTP 어댑터(route) + 저장 함수(`section-edit.ts`) + 타입으로 묶인 클라 fetch 래퍼.

**Tech Stack:** Next.js 16 App Router(서버 컴포넌트 + 최소 클라 컴포넌트), Drizzle, Vitest(PGlite).

**원 스펙:** `docs/superpowers/specs/2026-08-04-concept-enrichment-design.md` §6(페이지·편집)·§7 3~6단계·§11. 목업(사용자 승인): 절마다 인라인 출처 + `✎`, 편집 중 CWC 원문 대조, 절 단위 잠금, 잠긴 절의 갱신 후보 배너.

---

## 전제 — 현재 상태 (구현자가 알아야 할 사실)

- `entity_sections` 625행/393종(definition 277·usage 348), `entity_revisions` 922행(create 625·no_change 297). **usage 절은 아직 화면 어디에도 안 보인다** — 개념·분야 페이지는 `detail.description`(= definition 슬롯의 curated→cwc 결합) 하나만 그린다.
- 스키마는 편집을 이미 예비했다: `entity_revisions.action`에 `user_edit`·`revert`, `actor='user'`, `passDVersion` **nullable**(user 행은 null — 없던 사실을 만들어 채우지 않는다, schema.ts 주석). `entity_sections.lockedAt`은 있으나 세우는 경로가 없다.
- 게이트·인입의 잠금 동작은 이미 테스트로 고정돼 있다(잠긴 절 스킵·전 절 잠김 후보 제외). 이 플랜은 **그 잠금을 세우는 쪽**이다.
- 렌즈 상세: `conceptDetail`·`taskDetail`(`src/classify/lens-queries.ts`)이 `description: ResolvedDescription`을 내려준다. 이 결합(curated→cwc)은 그대로 두고, 절 메타(출처·잠금·이력)는 **새 로더를 페이지가 따로 부른다** — 두 번 리뷰로 굳은 lens-queries를 안 건드린다.
- 쓰기 관례(따를 선례): `api/notes/policy/route.ts`(얇은 어댑터) + `logic.ts`(순수 검증) + `policy-store.ts`(저장) + `policy-client.ts`(**전 필드 필수 타입**으로 묶인 fetch — 손 나열 누락을 tsc가 잡음).
- `paper_methods`/`paper_tasks`에는 시각 컬럼이 없다. "잠금 이후 새 논문"은 시각으로 못 구하고 **그 절의 마지막 LLM 검토가 본 집합과의 차집합**으로 구한다(게이트와 같은 방식).

## 파일 구조

| 파일 | 책임 |
|---|---|
| Create `src/classify/entity-history.ts` | 이력 읽기 계층: 절별 인라인 출처(마지막 실제 변경)·전체 이력·잠긴 절 갱신 후보·최근 내부 변경 피드 |
| Create `src/app/entity-sections-view.tsx` | 절 블록 서버 컴포넌트(개념·분야 공유): 배지·인라인 출처·본문·CWC 원문 접이식·갱신 후보 배너·이력 접이식 |
| Create `src/classify/section-edit.ts` | 저장(=잠금)·잠금 해제 + `user_edit` 이력 |
| Create `src/app/api/entity-sections/logic.ts` | POST 본문 순수 검증 |
| Create `src/app/api/entity-sections/route.ts` | 얇은 HTTP 어댑터 |
| Create `src/app/entity-sections-client.ts` | 타입으로 묶인 fetch 래퍼(클라) |
| Create `src/app/section-editor.tsx` | `✎` 편집 클라 컴포넌트(textarea·저장·취소·잠금 해제·CWC 원문 보기) |
| Modify `src/app/concepts/[slug]/page.tsx`, `src/app/tasks/[slug]/page.tsx` | 절 블록 배선(정의 + "내 서재에서") |
| Modify `src/app/status/page.tsx` | "페이지 갱신(내부)" 피드 섹션 |
| Test | `tests/classify/entity-history.test.ts` · `tests/classify/section-edit.test.ts` · `tests/api/entity-sections-validate.test.ts` |

---

### Task 1: 이력 읽기 계층 (`entity-history.ts`)

**Files:** Create `src/classify/entity-history.ts` · Test `tests/classify/entity-history.test.ts`

- [ ] **Step 1: 실패 테스트** — PGlite로 시드(엔티티 1 + 논문·노트·링크 + revisions 행들) 후:

```typescript
import { loadEntityHistory, recentEntityRevisions } from "@/classify/entity-history";

it("절별 인라인 출처는 마지막 **실제 변경**이다 — no_change는 건너뛴다", async () => {
  // 시드: definition에 create(08-01, 논문P) → no_change(08-03). 출처는 08-01 create여야 한다.
  const v = await loadEntityHistory(db, "method", m.id);
  expect(v.provenance.definition).toMatchObject({ action: "create", actor: "llm", sourcePaperTitle: "P제목" });
});

it("user_edit도 실제 변경이다 — LLM create 뒤 user_edit이 오면 출처는 user_edit", async () => { /* actor user, sourcePaperTitle null */ });

it("갱신 후보는 잠긴 절에만 계산된다 — (현재 링크∧노트) − 그 절 마지막 LLM 검토의 reviewedPaperIds", async () => {
  // 시드: 절 잠김(lockedAt 세팅), 마지막 LLM 행 reviewedPaperIds=[p1], 링크는 p1·p2(둘 다 노트 있음) → 후보 [p2]
  const v = await loadEntityHistory(db, "method", m.id);
  expect(v.updateCandidates.definition?.map((c) => c.paperId)).toEqual([p2.id]);
});

it("잠기지 않은 절에는 갱신 후보 키 자체가 없다 — 열린 절은 게이트가 알아서 돈다", async () => { /* undefined */ });

it("그 절의 LLM 검토가 아예 없으면(사용자가 만들어 잠근 절) 링크 전부가 후보다", async () => { /* baseline ∅ */ });

it("user_edit 행은 기준선이 아니다 — reviewedPaperIds가 []라서 섞이면 전부 새 논문으로 오판한다", async () => {
  // 시드: LLM 행(reviewed [p1,p2]) 뒤 user_edit 행([]). 후보 계산은 LLM 행 기준 → p3만.
});

it("history는 최신순이고 no_change를 제외한다 — 커밋 로그처럼 실제 변경만", async () => { /* createdAt desc */ });

it("recentEntityRevisions는 kind 무관 최신 N건에 엔티티 이름·slug를 실어 준다(피드용)·no_change 제외", async () => { /* method+task 섞어 시드 */ });
```

- [ ] **Step 2: RED 확인** (모듈 없음)
- [ ] **Step 3: 구현**

```typescript
// src/classify/entity-history.ts
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { entityRevisions, entitySections, methods, paperMethods, paperNotes, paperTasks, papers, tasks } from "@/db/schema";
import type { Db } from "@/db/client";
import type { EntityKind, SectionKey } from "./entity-description";

export type SectionProvenance = {
  action: "create" | "update" | "user_edit" | "revert";
  actor: "llm" | "user";
  at: Date;
  sourcePaperId: string | null;
  sourcePaperTitle: string | null;
};
export type UpdateCandidate = { paperId: string; title: string };
export type HistoryRow = {
  sectionKey: SectionKey; action: string; actor: "llm" | "user";
  before: string | null; after: string | null; reason: string | null;
  sourcePaperTitle: string | null; createdAt: Date;
};
export type EntityHistoryView = {
  provenance: Partial<Record<SectionKey, SectionProvenance>>;
  /** 잠긴 절에만 키가 있다. 열린 절의 새 논문은 게이트가 알아서 돌므로 화면이 조를 이유가 없다. */
  updateCandidates: Partial<Record<SectionKey, UpdateCandidate[]>>;
  history: HistoryRow[];
};

export async function loadEntityHistory(db: Db, kind: EntityKind, id: string): Promise<EntityHistoryView> { /* … */ }
export async function recentEntityRevisions(db: Db, limit: number): Promise<FeedRow[]> { /* … */ }
```

구현 요지(구현자가 채울 몸통):
- 한 엔티티의 revisions 전체를 `createdAt desc`로 읽고(`no_change` **포함** — 갱신 후보 기준선 계산에 필요), 화면용 `history`는 `no_change` 제외 필터.
- `provenance[key]` = 그 절의 첫(=최신) 실제 변경 행. `sourcePaperTitle`은 `sourcePaperId`들을 모아 `papers` 한 번 조회(inArray)로 붙인다 — N+1 금지.
- 갱신 후보: `entity_sections`에서 `lockedAt != null`인 절만 대상으로, 그 절의 최신 **actor='llm'** 행(`no_change` 포함 — 검토는 검토다)의 `reviewedPaperIds`를 기준선으로, 링크(`paper_methods`/`paper_tasks` ∧ `paper_notes` innerJoin — 게이트와 같은 술어)와의 차집합. 제목까지 실어 준다.
- `recentEntityRevisions`: 최신 N건(`no_change` 제외), method·task 이름/slug를 각각 조회해 합침. 피드 행 타입 `FeedRow = { kind, slug, name, sectionKey, action, actor, reason, sourcePaperTitle, createdAt }`.

- [ ] **Step 4: GREEN + 무력화 1건** — 갱신 후보 계산에서 `actor='llm'` 필터를 빼면 "user_edit 행은 기준선이 아니다" 테스트가 빨개지는 것 확인 후 복원.
- [ ] **Step 5: Commit** `feat: 절 이력 읽기 계층 — 인라인 출처·갱신 후보·내부 피드의 단일 원천`

### Task 2: 절 블록 렌더 + 페이지 배선

**Files:** Create `src/app/entity-sections-view.tsx` · Modify `src/app/concepts/[slug]/page.tsx` · Modify `src/app/tasks/[slug]/page.tsx`

- [ ] **Step 1: 서버 컴포넌트** — props: `{ kind, id, slug, name, cwcDescription, sections, historyView }` (페이지가 `loadEntitySections` + `loadEntityHistory`를 불러 내려줌).

렌더 규칙(목업 승인분):
- **정의 블록**: 본문은 기존 `detail.description`(curated→cwc) 그대로 페이지가 그린다(이 컴포넌트가 대체하지 않는다 — lens-queries 불변). 이 컴포넌트는 그 **아래 메타 줄**만: 출처 배지·인라인 출처(`08-05 <논문명> 때문에 갱신 ▸` — 링크는 `/papers/<id>`, user면 `08-05 내가 수정`)·잠금 표시·`✎`(Task 3 전까지는 미렌더).
- **"내 서재에서" 블록**(usage 절): 처음 화면에 세운다. `ConceptMarkdown`/`TaskMarkdown` 재사용. 없으면 블록 자체 생략.
- **CWC 원문 접이식**: `curated`가 CWC를 가리고 있을 때만 `<details><summary>원문(CWC) 보기</summary>` — "우리 층은 원문을 지우는 게 아니라 가린다"(§6).
- **전체 이력 접이식**: 하단 `<details>` — `historyView.history`를 실행 이력과 같은 행 문법으로(시각 상대+절대는 status/page.tsx의 `fmtWhen`/`fmtAbs`와 같은 형식 — 서버 컴포넌트라 복사 대신 **`src/app/format-time.ts`로 추출해 둘 다 쓴다**).
- 인라인 출처 날짜는 `fmtAbs` 재사용(MM-DD).

- [ ] **Step 2: 페이지 배선** — 두 페이지 각각: `loadEntitySections(db, kind, [id])` + `loadEntityHistory(db, kind, id)` 호출 후 블록 삽입. 개념 페이지의 "본문 언급 기반 개념 승격은 준비 중입니다" 자리표시 문단은 이 블록으로 대체(죽은 문구).
- [ ] **Step 3: 실측** — dev 서버로 `/tasks/language-modeling`(절 2·이력 있음)·`/concepts/bradley-terry-model`(신생)·`/concepts/adamw`(CWC만) 3종 200 + 각 블록 유무 확인. 콘솔 에러 0.
- [ ] **Step 4: Commit** `feat: 절 블록 렌더 — usage가 처음 화면에 서고, 출처·이력이 절 옆에 붙는다`

### Task 3: 편집·잠금

**Files:** Create `src/classify/section-edit.ts` · `src/app/api/entity-sections/logic.ts` · `src/app/api/entity-sections/route.ts` · `src/app/entity-sections-client.ts` · `src/app/section-editor.tsx` · Test `tests/classify/section-edit.test.ts` · `tests/api/entity-sections-validate.test.ts`

- [ ] **Step 1: 실패 테스트 (저장 계층)**

```typescript
import { saveUserSection, unlockSection } from "@/classify/section-edit";

it("저장은 절 upsert(actor user·lockedAt 세팅) + user_edit 이력 1행(before/after·passDVersion null)", async () => {
  // 기존 LLM 절 위에 저장 → before = 옛 본문, after = 새 본문, reviewedPaperIds []
});
it("없던 절에 저장하면 create가 아니라 user_edit·before null — 사용자 행위는 한 가지 이름", async () => {});
it("저장과 이력은 한 트랜잭션 — 이력 insert가 깨지면 절도 남지 않는다", async () => {
  // ingest-pass-d.test.ts의 CHECK 제약 실패 주입 선례 재사용
});
it("빈 본문 저장은 거부 — 절을 지우고 싶은 것과 잠그고 싶은 것은 다른 행위다", async () => {});
it("unlockSection은 lockedAt만 지운다 — 본문·이력 불변(내용이 안 바뀌었으니 이력 행도 없다)", async () => {});
```

- [ ] **Step 2: RED 확인** · **Step 3: 구현**

```typescript
// src/classify/section-edit.ts — 저장이 곧 잠금이다(§6: 저장하면 actor='user'·lockedAt).
export async function saveUserSection(
  db: Db, kind: EntityKind, id: string, key: SectionKey, text: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  // db.transaction: ① 현재 절 조회(before용) ② upsert(actor 'user', lockedAt now, updatedAt now,
  // **passDVersion = null** — 그 컬럼의 뜻은 "이 텍스트를 만든 버전"인데(schema.ts 주석·ingestPassD의
  // no_change 갈래가 같은 이유로 버전을 안 만진다) 사용자가 다시 쓴 텍스트는 어떤 Pass D 버전의
  // 산출도 아니다. 컬럼이 nullable인 것도 정확히 이 경우를 위해서다("actor='user'로만 존재해 온 절"))
  // ③ user_edit 이력(passDVersion null·reviewedPaperIds []).
}
export async function unlockSection(db: Db, kind: EntityKind, id: string, key: SectionKey) { /* lockedAt=null */ }
```

- [ ] **Step 4: 검증 로직 + 라우트** — `logic.ts`: `{ kind ∈ {method,task}, id uuid, sectionKey ∈ SECTION_KEYS, action ∈ {save, unlock}, text?(save면 필수·trim 후 1자 이상·20000자 이하) }` 화이트리스트, 실패는 `{ok:false,error}`. 테스트는 policy 검증 테스트(`notes-policy-validate.test.ts`) 문법을 따른다. `route.ts`는 POST 하나(policy route와 같은 얇기).
- [ ] **Step 5: 클라** — `entity-sections-client.ts`: `saveSection(payload: SectionSavePayload)` — **전 필드 필수 타입**(policy-client 선례: 손 나열 누락을 tsc가 잡게). `section-editor.tsx`(client): `✎` → textarea(현재 본문) → 저장/취소, 잠긴 절이면 "잠금 해제" 버튼, CWC 원문이 있으면 `<details>`로 대조 표시. 저장 성공 시 `router.refresh()`. 스타일은 note-policy.tsx의 인라인 스타일 문법.
- [ ] **Step 6: 실측** — 브라우저에서 절 저장 → 배지 "내가 수정 · 잠김" 전환·DB `lockedAt` 세팅·이력에 user_edit 행 확인. 잠금 해제 → `lockedAt` null. 콘솔 에러 0.
- [ ] **Step 7: Commit** `feat: 절 편집·잠금 — 저장이 곧 잠금이고, 사용자 손길은 user_edit로 남는다`

### Task 4: 갱신 후보 알림 배너

**Files:** Modify `src/app/entity-sections-view.tsx`

- [ ] **Step 1**: 잠긴 절이고 `updateCandidates[key]`가 비어 있지 않으면 본문 아래 배너: `◆ 이 절과 관련된 새 논문 N편 — <제목1>, <제목2>…`(3편 초과는 `외 N편`, 제목은 논문 링크). 적용·제안 생성은 하지 않는다(§7-5 "표시만" — LLM 대안 생성은 Pass D 변경이라 범위 밖).
- [ ] **Step 2: 실측** — 실DB에 잠긴 절이 아직 없으므로 Task 3의 편집으로 절 하나를 잠근 뒤, 그 개념에 새 논문 링크가 없으면 배너 없음(정상)을 확인하고, 테스트(Task 1의 후보 계산)로 나머지를 갈음한다.
- [ ] **Step 3: Commit** `feat: 잠긴 절의 갱신 후보 배너 — 덮지 않되 낡는 것도 막는다`

### Task 5: `/status` 내부 변경 피드

**Files:** Modify `src/app/status/page.tsx` (+ Task 2에서 만든 `format-time.ts` 재사용)

- [ ] **Step 1**: `recentEntityRevisions(db, 15)`로 "페이지 갱신" 섹션 — 변경 소식(외부: 세상이 논문에 대해 알려온 것) **아래에 별도 섹션**(내부: LLM·사용자가 우리 층을 바꾼 것 — §7-6, 사용자 판단). 행: 시각(상대+절대) · `개념/분야 이름`(페이지 링크) · 절 라벨(정의/내 서재에서) · action 라벨(생성/갱신/직접 수정) · reason 말줄임. 0건이면 섹션 생략.
- [ ] **Step 2: 실측** — `/status`에서 어제 보강분이 최신순으로 보이는지, 행 클릭이 해당 페이지로 가는지. 콘솔 에러 0.
- [ ] **Step 3: Commit** `feat: 내부 변경 피드 — 외부 소식과 다른 창에서, 요즘 어떤 페이지가 바뀌었나`

### Task 6: 통합 실측 (코디네이터)

- [ ] 전량 게이트(`npm test`·`tsc`) → 브라우저 시나리오: 절 편집→잠금→(가능하면 수동 러너 1회로) Pass D가 잠긴 절을 실제로 건너뛰고 `skippedLocked`가 찍히는지 → 잠금 해제 → 이력·피드 정합. §9 기록.

---

## Self-Review 메모

- **스펙 커버리지**: §6 인라인 출처·`✎`·CWC 대조·이력 접이식 → Task 2·3 / §7-3 → Task 2 / §7-4 → Task 3 / §7-5 → Task 4 / §7-6 → Task 5. §10의 revert UI·`[[개념]]` 상호참조는 범위 밖 유지.
- **결정 2건(스펙 공백을 메움)**: ① **잠금 해제 추가** — 스펙은 저장=잠금만 말하나, 해제가 없으면 한 번 고친 절은 영원히 LLM 개선을 못 받는 편도 문이 된다. 목업 ④의 "볼지 말지는 사용자가 정합니다"와 같은 정신. ② **이력·피드에서 no_change 제외** — 이력을 커밋처럼 읽는 설계(§6)에서 "봤고 안 바꿈" 행 297개는 잡음이다. 단 갱신 후보의 기준선 계산에는 no_change도 쓴다(검토는 검토다).
- **타입 일관성**: `EntityKind`·`SectionKey`는 전부 `entity-description.ts`에서 import(원천 `schema.ts`). 시각 포맷은 `format-time.ts` 단일 원천.
- **위험**: `section-editor.tsx`가 이 리포 최초의 "페이지 안 편집" 클라 컴포넌트다 — 저장 후 `router.refresh()`가 force-dynamic 페이지에서 절 데이터를 다시 읽는지 실측이 필수(Task 3 Step 6).
