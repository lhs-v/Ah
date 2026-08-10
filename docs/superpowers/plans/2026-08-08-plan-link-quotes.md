# 링크 quotes 저장·발췌 quote-우선 구현 플랜

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pass B가 링크를 만들 때 알고 있던 근거 인용(quotes)을 링크에 저장하고, Pass D 발췌 수집이 그 인용을 좌표로 써서 summary 폴백(실측 52%)을 줄인다.

**Architecture:** 링크 테이블 두 곳에 `quotes` 컬럼(jsonb, nullable) → 쓰기 3경로(자동 적용·승인·재실행 복구)가 채우고, 승인분 283건은 인박스 payload에서 일회성 백필 → 발췌 수집기가 quote를 노트에서 위치 탐색해 창을 뜨고 실패 시 기존 이름 매칭 폴백. 마지막에 B/D 버전 캠페인(B 소진 후 D — 순서가 바뀌면 D가 낡은 발췌로 재검토).

**Tech Stack:** Drizzle(jsonb) · PGlite 테스트 · 일회성 백필은 `backfill-references.ts` 선례(잡 큐 밖 idempotent 스크립트).

**원 스펙:** `2026-08-04-concept-enrichment-design.md` §11 위험 표의 개선 경로(사용자 승인 08-04, 실행 지시 08-08). 비용 합의: B 재실행 ~103회 + D 재검토 ~460회, 예약 러너가 며칠에 걸쳐 소진.

---

## 전제 — 확인된 사실 (구현자가 재확인 불요)

- `paper_methods`(paperId·methodId·source) / `paper_tasks`(paperId·taskId·isPrimary·source) — **quotes 컬럼 없음**. 분포: cwc 760 · note_auto 334 · note 283(methods 기준).
- Pass B 인입(`src/notes/ingest-note.ts:110-129`): 자동 적용이 `p.quotes`를 들고 있으면서 링크 insert에 안 실음(`onConflictDoNothing`). 예치(`:144`)는 payload에 `{paperId, slug, reason, quotes, isNew}` 저장.
- 승인(`src/notes/approve-suggestion.ts`): `loadNoteRow`의 payload에 quotes 있음. 승인 시 `approvedAs {slug, name}`을 payload에 병합 — **백필은 `coalesce(payload->'approvedAs'->>'slug', payload->>'slug')`로 매칭해야 함**(E-1 교정 승인 때 slug가 바뀐 카드들).
- 발췌 수집(`src/classify/enrich-excerpts.ts:265`): `collectEnrichExcerpts(db, entity{name,slug,aliases}, paperIds)` — 이름·별칭 바늘(needleRegex/locatorRegex)로 섹션 탐색, 실패 시 summary 폴백. `matchKey`(정규화)·`windowAround`(400자 창·줄 시작 스냅)·`firstMentionAt`이 이미 있음.
- 매칭률 현재 실측: section 660/1369 = **48.2%**(Task 9). 이 수치가 개선의 기준선.
- 러너: `run-pass-d.ts`가 `collectEnrichExcerpts(db, capped.target, capped.shownPaperIds)` 호출 — target에 kind·id 있음.

## 파일 구조

| 파일 | 책임 |
|---|---|
| Modify `src/db/schema.ts` + Create `drizzle/0042_*.sql` | `quotes` jsonb 컬럼 2곳(컬럼 추가만 — 백필은 스크립트) |
| Modify `src/notes/ingest-note.ts` | 자동 적용 insert에 quotes + `onConflictDoUpdate`(null일 때만 채움 — 재실행 복구의 메커니즘) |
| Modify `src/notes/approve-suggestion.ts` | 승인 링크 insert에 payload quotes 동승(같은 null-일 때만 규칙) |
| Create `scripts/backfill-link-quotes.ts` + `src/corpus/backfill-link-quotes.ts` | 승인분 일회성 백필(로직은 src, 스크립트는 얇게 — backfill-references 선례) |
| Modify `src/classify/enrich-excerpts.ts` | quote-우선 매칭(엔티티 param에 kind·id 추가, quotes 로드, 실패 시 기존 폴백) |
| Modify `src/notes/prompts.ts` | 캠페인 시점에 `PASS_B_VERSION`·`PASS_D_VERSION` 상향(Task 4·5) |
| Test | 각 파일 기존 테스트 파일에 절 추가 + `tests/corpus/backfill-link-quotes.test.ts` |

---

### Task 1: `quotes` 컬럼 + 쓰기 3경로

**Files:** Modify `src/db/schema.ts`(paperMethods·paperTasks) · Create `drizzle/0042_*.sql`(생성만·적용 금지) · Modify `src/notes/ingest-note.ts` · `src/notes/approve-suggestion.ts` · Test `tests/notes/ingest-note.test.ts`·`tests/notes/approve-suggestion.test.ts`(기존 파일에 절 추가)

- [ ] **Step 1: 실패 테스트**

```typescript
it("자동 적용 링크에 quotes가 실린다", async () => {
  // 기존 어휘(active method) 시드 → Pass B 출력에 그 slug 제안(quotes 포함) → ingest 후
  // paper_methods.quotes가 제안의 quotes와 같다. task 링크도 동형.
});
it("재실행이 quotes 없는 기존 링크를 채운다 — 있는 quotes는 덮지 않는다", async () => {
  // 링크를 quotes null로 선시드 → 같은 제안 재인입 → quotes 채워짐.
  // 링크를 quotes ['원본']으로 선시드 → 다른 quotes로 재인입 → '원본' 유지(null일 때만 규칙).
});
it("승인 링크에 payload quotes가 동승한다", async () => {
  // 인박스 카드(quotes 포함) 승인 → 생성된 링크의 quotes = payload quotes.
});
```

- [ ] **Step 2: RED 확인** · **Step 3: 구현**

```typescript
// schema.ts 두 테이블에:
// 이 링크의 근거 인용(Pass B가 노트에서 찍은 문장들). null = 저장 전 링크(cwc 전부·구 note_auto —
// 복구는 PASS_B_VERSION 재실행) — 발췌 수집(enrich-excerpts.ts)이 이걸 좌표로 쓰고 없으면 이름
// 재매칭으로 폴백한다. []와 null을 가르지 않는다(둘 다 "쓸 인용 없음").
quotes: jsonb("quotes").$type<string[]>(),
```
- `ingest-note.ts`: `values({...})`에 `quotes: p.quotes` + `.onConflictDoUpdate({ target: [paperId, methodId(또는 taskId)], set: { quotes: sql\`coalesce(${paperMethods.quotes}, excluded.quotes)\` } })` — **coalesce가 "null일 때만 채움"의 구현**이다(기존 값 우선). paper_tasks의 PK/유니크 제약 이름을 스키마에서 확인해 target을 정확히.
- `approve-suggestion.ts`: 링크 insert 두 곳(`:122` 부근·task 쪽 동형)에 `quotes: loaded.payload.quotes ?? null` + 같은 coalesce upsert. **주의**: payload 타입(`NotePayload`)에 quotes가 없으면 타입부터 정직하게.
- 마이그레이션: `npx drizzle-kit generate`로 생성만. **적용은 코디네이터**(예약 러너가 도는 실DB — Task 8 선례).

- [ ] **Step 4: GREEN + 무력화** — coalesce를 `excluded.quotes`로 바꾸면(덮어쓰기) "있는 quotes는 덮지 않는다"가 빨개지는 것 실측.
- [ ] **Step 5: Commit**

### Task 2: 승인분 백필 (일회성·idempotent)

**Files:** Create `src/corpus/backfill-link-quotes.ts` · `scripts/backfill-link-quotes.ts`(얇은 러너 — `backfill-references.ts` 선례) · Test `tests/corpus/backfill-link-quotes.test.ts`

- [ ] **Step 1: 실패 테스트**

```typescript
it("승인 카드의 payload quotes를 note 링크에 채운다 — approvedAs 교정 slug 우선", async () => {
  // 카드 A: slug 'x' 승인(approvedAs 없음) → 링크(paperId, x)에 quotes.
  // 카드 B: slug 'wrong'이 approvedAs.slug 'right'로 교정 승인 → 링크는 right에 있음 → right가 채워짐.
});
it("idempotent — 두 번 돌려도 같고, 이미 quotes 있는 링크는 안 덮는다", async () => {});
it("rejected·pending 카드는 건드리지 않는다", async () => {});
it("링크가 없는 승인 카드(수동 삭제 등)는 조용히 건너뛰고 센다", async () => {});
```

- [ ] **Step 2: RED** · **Step 3: 구현** — `backfillLinkQuotes(db): Promise<{filled: number; skippedHasQuotes: number; noLink: number}>`: kind별(`note_concept_link`→methods, task kind는 인입 코드의 `KIND_OF.task` 값을 grep해 동일 문자열 사용)로 approved 카드를 읽어 `coalesce(approvedAs.slug, slug)`→엔티티 해소(active)→링크 UPDATE(quotes IS NULL일 때만). 집계 리턴(조용히 사라지는 것 없게 — 이 리포의 규율).
- [ ] **Step 4: GREEN** · **Step 5: Commit**. **실DB 실행은 코디네이터**(마이그레이션 적용 후).

### Task 3: 발췌 수집 quote-우선

**Files:** Modify `src/classify/enrich-excerpts.ts` · Modify `src/notes/run-pass-d.ts`(호출부 시그니처) · Test `tests/classify/enrich-excerpts.test.ts`(기존 파일에 절 추가)

- [ ] **Step 1: 실패 테스트**

```typescript
it("링크에 quotes가 있으면 그 문장 위치의 창이 발췌가 된다 — 이름이 본문에 없어도", async () => {
  // 노트 본문에 개념 이름 표기 없음(이름 매칭이면 summary 폴백이었을 상황) + 링크 quotes에
  // 본문 실재 문장 → 발췌 kind 'section'·해당 sectionKey·창 안에 그 문장.
});
it("quote가 노트에 없으면(LLM 의역·노트 개정) 기존 이름 매칭으로 폴백한다", async () => {});
it("quotes 여러 개면 첫 번째로 위치를 잡는다 — 발췌는 논문당 1개(기존 계약 유지)", async () => {});
it("quotes 없는 링크(null)는 기존 경로 그대로다", async () => {});
```

- [ ] **Step 2: RED** · **Step 3: 구현**
- 시그니처: `collectEnrichExcerpts(db, entity: {kind: EntityKind; id: string; name; slug; aliases}, paperIds)` — kind·id로 링크 quotes를 일괄 로드(`inArray(paperIds)`). 호출부는 `run-pass-d.ts` 한 곳(EnrichTarget이 kind·id 보유)과 테스트뿐임을 grep으로 확인.
- 위치 탐색: quote를 `matchKey`로 정규화해 각 섹션의 정규화 본문에 **포함 검사** → 포함되면 원문 위치는 quote 선두 6~8토큰으로 만든 `locatorRegex`로 잡아 `windowAround` 재사용. (전문 정규식은 긴 인용에서 깨지기 쉬움 — 선두 토큰이면 충분하고 기존 기계를 그대로 씀.)
- 우선순위: quote 매칭 성공 → 그 창. 실패 → 기존 이름 매칭 → summary 폴백. 결과 형태(`Excerpt`)·논문당 1개 계약은 불변(프롬프트·상한 로직이 그 위에 서 있음).
- [ ] **Step 4: GREEN + 무력화** — quote-우선 분기를 제거하면 테스트 1이 빨개지는 것 실측. 전량 스위트.
- [ ] **Step 5: Commit**

### Task 4: 캠페인 1단 — `PASS_B_VERSION` 상향 + 기준선 실측

- [ ] **Step 1(코디네이터 선행)**: 마이그레이션 적용 + 백필 실행 + 실측(아래 "운영 시퀀스").
- [ ] **Step 2**: 매칭률 **before** 실측 — 읽기 전용 스크립트로 전 후보의 발췌 origin 분포(Task 9 방식 재사용, `claude -p` 없음). 백필만으로 오른 수치를 기록(283건 몫).
- [ ] **Step 3**: `src/notes/prompts.ts`의 `PASS_B_VERSION` 상향(예: `h1-4`→`h1-5` — 현재 값 확인 후 한 단계). 주석에 캠페인 근거: "note_auto 334건의 quotes 복구 — 재실행이 coalesce upsert로 빈 링크만 채운다(Task 1)". **`PASS_D_VERSION`은 여기서 올리지 않는다** — B 큐(103편)가 소진되기 전에 D가 재검토하면 낡은 발췌로 도장을 받아 개선이 페이지에 영영 안 닿는다(§11 ⚠와 같은 함정의 순서 버전).
- [ ] **Step 4**: Commit + 전량 스위트.

### Task 5: 캠페인 2단 — `PASS_D_VERSION` 상향 (운영 게이트 뒤)

- [ ] **선행 조건(코디네이터 실측)**: `/status` "노트 분류 제안 대기" **0** (B 재실행 소진 — 회당 10편·시간 창 기준 1~2일).
- [ ] `PASS_D_VERSION` 상향(`d1-0`→`d1-1`, 주석에 근거) → Commit. 게이트가 전량(~460종)을 재검토 큐로 — 회당 20종 기준 ~23회차.
- [ ] 매칭률 **after** 실측 + §9 기록(before/after·백필 효과 분리)은 소진 후.

## 운영 시퀀스 (코디네이터 몫 — 태스크 사이에 낌)

1. Task 1·2 병합 후: `npm run db:migrate`(0042) → `npx tsx --env-file=.env.local scripts/backfill-link-quotes.ts` → psql로 채워진 링크 수 실측(기대: note 283 중 카드 매칭분).
2. Task 4 후: 예약 러너가 B 큐 소진(관망) → Task 5.
3. D 소진 후: after 실측·§9.

## Self-Review 메모

- **스펙 §11 커버리지**: quotes 저장(Task 1)·백필(Task 2)·발췌 소비(Task 3)·B 재실행(Task 4)·"B만으로는 페이지에 안 닿는다 → D 동반 상향"(Task 5 + Task 4의 순서 가드). 전부 §11 문장에 대응.
- **순서가 본질**: D 상향이 B 소진보다 먼저면 낡은 발췌로 도장 — Task 4 Step 3에 명시·Task 5에 선행 조건. 이 함정은 프런트 통합 리뷰의 "노트가 바뀌어도 D는 모른다"와 같은 뿌리.
- **null 의미론 단일**: "null = 저장 전, coalesce로 null일 때만 채움" — 쓰기 3경로(자동·승인·재실행)와 백필이 전부 같은 규칙. 테스트가 각 경로에서 이 규칙을 문다.
- **YAGNI**: quotes의 섹션 좌표(어느 절에서 왔나)는 저장하지 않는다 — 수집기가 문장으로 찾으면 되고, 저장하면 노트 개정 시 낡는다.
