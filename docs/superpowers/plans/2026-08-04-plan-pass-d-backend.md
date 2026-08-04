# Pass D 백엔드 (절 저장소 + 보강 패스) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 개념·분야 페이지의 내용을 절 단위로 저장하고, 새 논문이 붙은 개념만 골라 LLM이 한 번에 판정·생성하는 보강 패스를 붙인다. 완료 시 개념 페이지가 CWC 영문 대신 우리가 쓴 한국어 내용을 보여준다.

**Architecture:** 저장은 `entity_sections`(절)+`entity_revisions`(이력) 두 테이블. 소비처는 컬럼이 아니라 `entityDescription()`만 거치므로(이미 그렇게 돼 있다) 저장소 교체가 화면 코드를 건드리지 않는다. 게이트는 시각이 아니라 **집합 차분**으로 판정한다 — `paper_methods`에 시각 컬럼이 없기 때문. 판정과 생성은 한 번의 `claude -p` 호출이 함께 한다.

**Tech Stack:** Drizzle ORM + postgres-js · Vitest + PGlite(`createTestDb`) · `claude -p` 헤드리스.

**설계 근거:** `docs/superpowers/specs/2026-08-04-concept-enrichment-design.md` (§4 데이터 모델 · §5 Pass D · §9 실측). 이 플랜은 그 스펙의 구현 순서 1~2단계다. 3~5단계(페이지 IA·편집·잠금·갱신 알림)는 후속 플랜.

**시작 상태:** master `0b2455f` · 테스트 **1194** · tsc 클린 · `curatedDescription` 채워진 행 **0**.
(초안에 1211로 적었던 것은 위키 정리 커밋 `b69048d`가 테스트 3파일을 지운 것을 반영하지 못한 낡은 값이었다 — Task 1 구현자가 `git merge-base`로 확인해 정정했다.)

---

## 공통 규칙 (모든 Task)

- **커밋 메시지는 `Write` 도구로 `.git/CM`에 쓴 뒤 `git commit -F .git/CM`.** PowerShell 5.1이 한글을 깨뜨린다. echo/printf/here-string 금지. `.git/CM`은 기존 파일이니 Write 전에 Read 할 것. 트레일러: `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`
- **`claude -p`를 실제로 부르지 않는다.** 구독 소모. 프롬프트·파서는 문자열 단위로 테스트한다.
- 마이그레이션 생성 후 SQL을 읽고 파괴성을 확인하고, BOM이 없는지 첫 바이트로 확인한다(알려진 함정).
- Task마다 `npm test`와 `npx tsc --noEmit`이 통과해야 다음으로 간다.

---

## Task 1: 절 저장소 두 테이블

**Files:**
- Modify: `src/db/schema.ts` (methods/tasks 정의 뒤에 추가)
- Create: `drizzle/00XX_*.sql` (`npm run db:generate`)
- Test: `tests/classify/entity-sections.test.ts`

- [ ] **Step 1: 실패 테스트를 쓴다**

```typescript
// tests/classify/entity-sections.test.ts
import { describe, it, expect } from "vitest";
import { entitySections, entityRevisions } from "@/db/schema";
import { createTestDb } from "../helpers/db";

describe("entity_sections / entity_revisions", () => {
  it("같은 엔티티의 두 절이 공존한다(PK는 kind+id+sectionKey)", async () => {
    const db = await createTestDb();
    const id = crypto.randomUUID();
    await db.insert(entitySections).values([
      { entityKind: "method", entityId: id, sectionKey: "definition", text: "정의", actor: "llm" },
      { entityKind: "method", entityId: id, sectionKey: "usage", text: "쓰임", actor: "llm" },
    ]);
    const rows = await db.select().from(entitySections);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.sectionKey).sort()).toEqual(["definition", "usage"]);
  });

  it("lockedAt은 기본 null(잠기지 않음)", async () => {
    const db = await createTestDb();
    await db.insert(entitySections).values({
      entityKind: "task", entityId: crypto.randomUUID(), sectionKey: "definition", text: "t", actor: "llm",
    });
    const [row] = await db.select().from(entitySections);
    expect(row.lockedAt).toBeNull();
  });

  it("reviewedPaperIds는 기본 빈 배열", async () => {
    const db = await createTestDb();
    await db.insert(entityRevisions).values({
      entityKind: "method", entityId: crypto.randomUUID(), sectionKey: "definition",
      action: "no_change", actor: "llm",
    });
    const [row] = await db.select().from(entityRevisions);
    expect(row.reviewedPaperIds).toEqual([]);
  });
});
```

- [ ] **Step 2: 실패를 확인한다**

Run: `npm test -- tests/classify/entity-sections.test.ts`
Expected: FAIL — `entitySections`/`entityRevisions`가 `@/db/schema`에 없음.

- [ ] **Step 3: 스키마를 추가한다**

`src/db/schema.ts`의 `tasks` 정의 뒤에:

```typescript
// ── Pass D 절 저장소(2026-08-04) ───────────────────────────────────────────
// 개념·분야 페이지 내용을 **절 단위**로 저장한다. 절마다 잠금·출처·버전이 따로 필요해
// 컬럼으로는 절이 늘 때마다 스키마가 늘어난다(설계 §4).
// 읽을 땐 이 테이블을 직접 조회하지 않고 classify/entity-description.ts를 거친다.
export const entitySections = pgTable(
  "entity_sections",
  {
    entityKind: text("entity_kind", { enum: ["method", "task"] }).notNull(),
    entityId: uuid("entity_id").notNull(),
    sectionKey: text("section_key", { enum: ["definition", "usage"] }).notNull(),
    text: text("text").notNull(),
    // 이 절을 마지막으로 쓴 주체. user면 Pass D가 이 절을 건드리지 않는다.
    actor: text("actor", { enum: ["llm", "user"] }).notNull(),
    // 사용자가 저장하면 세팅. null = 잠기지 않음.
    lockedAt: timestamp("locked_at"),
    // 자기 산출물이 사는 테이블에 자기 버전을 기록한다(§9 Pass 구조 리뷰 ④).
    passDVersion: text("pass_d_version"),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.entityKind, t.entityId, t.sectionKey] })],
);

// 이력. no_change를 남기는 것이 게이트 수렴의 핵심이다 — 이게 없으면 같은 논문으로 매 회차 다시 묻는다.
export const entityRevisions = pgTable("entity_revisions", {
  id: uuid("id").primaryKey().defaultRandom(),
  entityKind: text("entity_kind", { enum: ["method", "task"] }).notNull(),
  entityId: uuid("entity_id").notNull(),
  sectionKey: text("section_key", { enum: ["definition", "usage"] }).notNull(),
  action: text("action", {
    enum: ["create", "update", "no_change", "user_edit", "revert"],
  }).notNull(),
  before: text("before"),
  after: text("after"),
  reason: text("reason"),
  // 이 변경을 촉발한 논문 — 화면의 인라인 출처가 이 논문으로 링크한다.
  sourcePaperId: uuid("source_paper_id").references(() => papers.id, { onDelete: "set null" }),
  // 이 검토가 실제로 본 논문 집합. paper_methods에 시각 컬럼이 없어 게이트를 시각으로 계산할 수
  // 없으므로, 현재 링크 집합에서 이 집합을 빼서 "새로 붙은 논문"을 구한다(설계 §4).
  reviewedPaperIds: jsonb("reviewed_paper_ids").$type<string[]>().notNull().default([]),
  actor: text("actor", { enum: ["llm", "user"] }).notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});
```

- [ ] **Step 4: 마이그레이션 생성·적용**

```bash
npm run db:generate
```
생성된 SQL을 읽고 **CREATE TABLE 2개뿐**인지, DROP이 없는지 확인한다. 첫 바이트가 `C`(BOM 없음)인지 확인 후:
```bash
npm run db:migrate
```

- [ ] **Step 5: 테스트 통과 확인**

Run: `npm test -- tests/classify/entity-sections.test.ts` → PASS
Run: `npx tsc --noEmit` → exit 0

- [ ] **Step 6: Commit**

`.git/CM`에 쓴 뒤 `git add src/db/schema.ts drizzle/ tests/classify/entity-sections.test.ts && git commit -F .git/CM`

---

## Task 2: 절 로더 + `entityDescription` 교체

**핵심:** 소비처는 이미 `entityDescription()`만 거친다. 그 함수의 **입력을 컬럼에서 절로 바꾸는 것**이 이 Task다. 화면 코드는 바뀌지 않는다 — ③이 그 이음매를 만든 목적이 정확히 이것이다.

**Files:**
- Modify: `src/classify/entity-description.ts`
- Modify: `src/classify/lens-queries.ts` — `taskDetail`·`conceptDetail` **2곳이 전부다**
- (정정) 페이지 2개는 `entityDescription()`을 **부르지 않는다** — 렌즈 쿼리가 내려준 `ResolvedDescription`을 받아 배지만 그린다. 이음매가 플랜 초안이 예상한 것보다 한 겹 안쪽에 있었고, 그래서 화면 코드는 아예 diff에 없다(Task 2 구현자가 확인).
- Test: `tests/classify/entity-description.test.ts` (기존 파일 갱신)

- [ ] **Step 1: 실패 테스트를 쓴다**

기존 `tests/classify/entity-description.test.ts`에 절 로더 계약을 추가한다:

```typescript
import { loadEntitySections } from "@/classify/entity-description";
import { entitySections } from "@/db/schema";
import { createTestDb } from "../helpers/db";

it("loadEntitySections: 엔티티별·절별로 묶어 돌려준다", async () => {
  const db = await createTestDb();
  const a = crypto.randomUUID(), b = crypto.randomUUID();
  await db.insert(entitySections).values([
    { entityKind: "method", entityId: a, sectionKey: "definition", text: "A정의", actor: "llm" },
    { entityKind: "method", entityId: a, sectionKey: "usage", text: "A쓰임", actor: "llm" },
    { entityKind: "method", entityId: b, sectionKey: "definition", text: "B정의", actor: "user" },
  ]);
  const map = await loadEntitySections(db, "method", [a, b]);
  expect(map.get(a)?.definition?.text).toBe("A정의");
  expect(map.get(a)?.usage?.text).toBe("A쓰임");
  expect(map.get(b)?.definition?.actor).toBe("user");
  expect(map.get(b)?.usage).toBeUndefined();
});

// ⚠ 양방향을 다 단언할 것. 한 방향만 단언하면 kind 필터를 빼도 통과한다 — 두 행이 같은 맵
// 키(definition)를 놓고 경쟁해 마지막에 읽힌 행이 이기므로, 하필 그 승자를 기대값으로 고르면
// 필터 없는 구현도 초록이 된다(이 플랜의 초안이 정확히 그 실수를 했고 08-05 스펙 리뷰가 잡았다:
// pglite 행 순서가 method → task라 `task`쪽만 단언한 초안은 필터 없이도 통과했다).
// 양쪽을 단언하면 필터 없는 구현은 두 호출에 같은 값을 주는데 기대값이 서로 달라, 행 순서가
// 무엇이든 반드시 한쪽이 빨개진다.
it("loadEntitySections: kind가 다르면 섞이지 않는다(양방향)", async () => {
  const db = await createTestDb();
  const id = crypto.randomUUID();
  await db.insert(entitySections).values([
    { entityKind: "method", entityId: id, sectionKey: "definition", text: "개념", actor: "llm" },
    { entityKind: "task", entityId: id, sectionKey: "definition", text: "분야", actor: "llm" },
  ]);
  expect((await loadEntitySections(db, "method", [id])).get(id)?.definition?.text).toBe("개념");
  expect((await loadEntitySections(db, "task", [id])).get(id)?.definition?.text).toBe("분야");
});

it("entityDescription: 절이 있으면 curated, 없으면 CWC 폴백", () => {
  expect(entityDescription({ description: "cwc", curated: "ours" })).toEqual({ text: "ours", source: "curated" });
  expect(entityDescription({ description: "cwc", curated: null })).toEqual({ text: "cwc", source: "cwc" });
  expect(entityDescription({ description: null, curated: null })).toEqual({ text: null, source: null });
});
```

- [ ] **Step 2: 실패를 확인한다**

Run: `npm test -- tests/classify/entity-description.test.ts`
Expected: FAIL — `loadEntitySections` 없음, `entityDescription`이 `curatedDescription` 키를 기대함.

- [ ] **Step 3: 구현한다**

`entity-description.ts`에서 `DescriptionLayers`의 `curatedDescription`을 **`curated`**로 바꾸고(출처가 컬럼이 아니라 절임을 이름이 드러내게), 로더를 추가한다:

```typescript
export type EntityKind = "method" | "task";
export type SectionKey = "definition" | "usage";
export type SectionRow = { text: string; actor: "llm" | "user"; lockedAt: Date | null; updatedAt: Date };
export type EntitySectionMap = Map<string, Partial<Record<SectionKey, SectionRow>>>;

/** 엔티티 id 목록 → 절 맵. 소비처가 절 테이블을 직접 조회하지 않게 하는 단일 진입점. */
export async function loadEntitySections(db: Db, kind: EntityKind, ids: string[]): Promise<EntitySectionMap> {
  const out: EntitySectionMap = new Map();
  if (ids.length === 0) return out;
  const rows = await db
    .select()
    .from(entitySections)
    .where(and(eq(entitySections.entityKind, kind), inArray(entitySections.entityId, ids)));
  for (const r of rows) {
    const e = out.get(r.entityId) ?? {};
    e[r.sectionKey] = { text: r.text, actor: r.actor, lockedAt: r.lockedAt, updatedAt: r.updatedAt };
    out.set(r.entityId, e);
  }
  return out;
}
```

`DescriptionLayers`는 `{ description: string | null; curated: string | null }`로. 호출부는 **`lens-queries.ts` 2곳(`taskDetail`·`conceptDetail`)이 전부이며**(위 Files의 정정 참고 — 페이지 2개는 `entityDescription()`을 부르지 않는다), 각각 `curated: sections.get(id)?.definition?.text ?? null`을 넘긴다. 둘 다 단일 엔티티 상세라 로더 호출도 1회씩이다 — 배열 API는 목록 소비처가 생겼을 때 N+1이 구조적으로 안 나오게 하기 위한 것이다.

호출부 단위에서도 kind 필터를 지키는 계약 테스트를 `tests/classify/lens-queries.test.ts`에 둔다(같은 uuid에 반대 kind 절을 넣고 `source`가 `cwc`로 남는지). 로더 단위 테스트와 달리 절 행이 하나뿐이라 순서 의존이 없고, 필터가 빠지면 `cwc`→`curated`로 확정적으로 바뀐다.

- [ ] **Step 4: 통과 확인**

Run: `npm test` → 전량 통과 · `npx tsc --noEmit` → exit 0

- [ ] **Step 5: 브라우저 실측**

dev 서버(`.claude/launch.json`)를 `mcp__Claude_Browser__preview_start`로 띄우고, `/concepts/1x1-convolution`(CWC 원문 있음)이 **여전히 `CWC 원문` 배지와 원문**을 보이는지 확인한다. 절 테이블이 비어 있으므로 동작은 이전과 같아야 한다. 콘솔 에러 0.
※ 브라우저 패널이 표시되지 않아 스크린샷은 실패한다 — `javascript_tool`로 DOM을 읽어 확인할 것.

- [ ] **Step 6: Commit**

---

## Task 3: `curatedDescription` 이관·제거

**Files:**
- Modify: `src/db/schema.ts` (컬럼 제거)
- Modify: `src/ingest/harvest-cwc.ts` 주석 · `tests/ingest/harvest-cwc.test.ts` (불가침 계약 대상 변경)
- Create: 마이그레이션

- [ ] **Step 1: 불가침 계약을 새 저장소로 옮기는 테스트**

`tests/ingest/harvest-cwc.test.ts`의 기존 "우리 층 불가침" 절을, 컬럼이 아니라 **절 테이블**을 검증하도록 바꾼다:

```typescript
it("CWC 재수확은 entity_sections를 건드리지 않는다", async () => {
  const db = await createTestDb();
  // ... CWC method 1건 시드 후 id 확보
  await db.insert(entitySections).values({
    entityKind: "method", entityId: methodId, sectionKey: "definition", text: "우리가 쓴 설명", actor: "llm",
  });
  await seedCwcMethods(db, /* description이 다른 같은 cwcId */);
  const [section] = await db.select().from(entitySections);
  expect(section.text).toBe("우리가 쓴 설명");   // 불변
  const [m] = await db.select().from(methods);
  expect(m.description).toBe("CWC가 바꾼 새 정의"); // 원천만 갱신
});
```

- [ ] **Step 2: 계약이 진짜인지 확인한다(중요)**

`harvest-cwc.ts`의 `set:`에 절 테이블을 덮는 코드를 **임시로** 넣어 이 테스트가 **빨갛게 되는 것을 눈으로 본다**. 확인 후 되돌린다. 이 단계를 건너뛰면 항등식 테스트를 만들 위험이 있다(③에서 같은 방식으로 실제 결함을 잡았다). **출력을 보고에 남긴다.**

- [ ] **Step 3: 이관 + 컬럼 제거**

마이그레이션에 **이관을 먼저, 제거를 나중에** 같은 파일에 넣는다(원자성 — 별도 파일이면 그 사이에 창이 열린다):

```sql
INSERT INTO "entity_sections" ("entity_kind","entity_id","section_key","text","actor")
SELECT 'method', "id", 'definition', "curated_description", 'llm'
FROM "methods" WHERE "curated_description" IS NOT NULL AND btrim("curated_description") <> '';
--> statement-breakpoint
INSERT INTO "entity_sections" ("entity_kind","entity_id","section_key","text","actor")
SELECT 'task', "id", 'definition', "curated_description", 'llm'
FROM "tasks" WHERE "curated_description" IS NOT NULL AND btrim("curated_description") <> '';
--> statement-breakpoint
ALTER TABLE "methods" DROP COLUMN "curated_description";--> statement-breakpoint
ALTER TABLE "tasks" DROP COLUMN "curated_description";
```

현재 채워진 행이 0이라 INSERT는 0건이지만, 배포 직전에 값이 생겨도 잃지 않도록 조건부로 넣는다.

- [ ] **Step 4: 통과 확인 + psql 실측**

```bash
docker exec ah-db-1 psql -U paperwiki -d paperwiki -tAc "select count(*) from entity_sections;"
```
0이어야 한다(이관할 것이 없었으므로). `\d methods`에 `curated_description`이 없는지 확인.

- [ ] **Step 5: Commit**

---

## Task 4: 후보 선별 (결정론)

**Files:**
- Create: `src/classify/enrich-targets.ts`
- Test: `tests/classify/enrich-targets.test.ts`

- [ ] **Step 1: 실패 테스트**

```typescript
import { selectEnrichTargets } from "@/classify/enrich-targets";

it("링크된 논문이 마지막 LLM 검토가 본 집합에 다 들어 있으면 후보가 아니다", async () => {
  // method M에 논문 P1 링크 · 이력에 actor='llm', reviewedPaperIds=[P1]
  expect(await selectEnrichTargets(db, 10)).toEqual([]);
});

it("검토 이후 새 논문이 붙으면 후보다", async () => {
  // reviewedPaperIds=[P1] 인데 현재 링크는 [P1,P2]
  const t = await selectEnrichTargets(db, 10);
  expect(t.map((x) => x.slug)).toEqual(["m-1"]);
  expect(t[0].newPaperIds).toEqual([P2]);
});

it("이력이 아예 없으면 후보다(첫 보강)", async () => { /* ... */ });

it("링크는 그대로여도 PASS_D_VERSION이 오르면 후보다", async () => {
  // reviewedPaperIds=[P1] · 링크도 [P1] 그대로 · 다만 이력의 passDVersion이 구버전
  // → 프롬프트를 개선했으면 재검토할 수 있어야 한다. A/B는 버전을 올리면 재큐잉되는데
  //   D만 안 되면 프롬프트 개선이 기존 개념에 영원히 반영되지 않는다.
  expect((await selectEnrichTargets(db, 10)).map((x) => x.slug)).toEqual(["m-1"]);
});

it("버전이 같고 새 논문도 없으면 후보가 아니다", async () => { /* 두 조건 모두 불만족 */ });

it("no_change 이력도 기준선을 갱신한다 — 같은 논문으로 다시 묻지 않는다", async () => {
  // action='no_change', reviewedPaperIds=[P1] 이후 링크 변화 없음 → 후보 아님
  expect(await selectEnrichTargets(db, 10)).toEqual([]);
});

it("사용자 편집 이력(actor='user')은 기준선이 되지 않는다", async () => {
  // user_edit만 있고 LLM 검토가 없으면 후보다 — 사용자가 고쳤다고 LLM이 본 것은 아니다
});

it("논문 0편인 개념은 후보가 아니다", async () => { /* 고아 개념 */ });

it("두 절이 모두 잠긴 개념은 후보가 아니다(무한 재선정 방지)", async () => {
  // definition·usage 둘 다 lockedAt 세팅 + 새 논문이 붙어 있는 상태
  // → Pass D가 할 수 있는 일이 없고, 이력도 안 남으므로 기준선이 갱신되지 않는다.
  //   선정 단계에서 빼지 않으면 이 개념이 매 회차 후보로 돌아와 예산을 먹는다.
  expect(await selectEnrichTargets(db, 10)).toEqual([]);
});

it("한 절만 잠기고 다른 절이 비어 있으면 후보다(빈 절은 만들 수 있다)", async () => {
  // definition 잠김 · usage 없음 → usage를 만들 수 있으므로 후보
});

it("limit을 넘지 않는다", async () => { /* ... */ });
```

- [ ] **Step 2: 실패 확인** → `selectEnrichTargets is not a function`

- [ ] **Step 3: 구현**

```typescript
export type EnrichTarget = {
  kind: EntityKind; id: string; slug: string; name: string;
  newPaperIds: string[];      // 마지막 LLM 검토 이후 붙은 논문
  allPaperIds: string[];      // 현재 링크 전량(이력에 reviewedPaperIds로 남길 값)
};

/** 후보 = (현재 링크 − 마지막 LLM 검토의 reviewedPaperIds ≠ ∅) **또는**
 *         (마지막 LLM 검토의 passDVersion !== PASS_D_VERSION).
 *
 *  전자: paper_methods/paper_tasks에 시각 컬럼이 없어 "새로 붙은 논문"을 시각으로는 구할 수 없다(설계 §4).
 *  후자: 이게 없으면 프롬프트를 개선해도 재검토를 강제할 방법이 없다 — A/B는 버전을 올리면 재큐잉되는데
 *        D만 안 되면 개선이 기존 개념에 영원히 반영되지 않는다(Task 1 품질 리뷰가 지적).
 *
 *  기준선은 **actor='llm'인 최신 이력**만 세운다 — 사용자 편집은 "LLM이 봤다"는 뜻이 아니다.
 *  사용자 이력의 passDVersion은 null이라 이 식에 들어오지 않는다. */
export async function selectEnrichTargets(db: Db, limit: number): Promise<EnrichTarget[]>
```

정렬은 **새 논문 수 내림차순 → slug 오름차순**(동수 결정론). `rank()` 같은 기존 순위 함수가 없으므로 이 파일 안에서 순수 함수로 두고 테스트한다.

기준선을 구하는 부분이 이 Task의 핵심이다. **엔티티당 `actor='llm'`인 최신 이력 1건**의 `reviewedPaperIds`를 쓴다 — 절이 둘이라 한 회차가 이력 2행을 남기지만 둘 다 같은 회차의 같은 집합이므로 최신 1건이면 충분하다:

```typescript
// 엔티티별 최신 LLM 검토(절 무관) — 한 회차가 절마다 행을 남기므로 createdAt 내림차순 첫 행.
const baseline = new Map<string, string[]>();
for (const r of await db
  .select({ entityId: entityRevisions.entityId, ids: entityRevisions.reviewedPaperIds, at: entityRevisions.createdAt })
  .from(entityRevisions)
  .where(and(eq(entityRevisions.entityKind, kind), eq(entityRevisions.actor, "llm")))
  .orderBy(desc(entityRevisions.createdAt))) {
  if (!baseline.has(r.entityId)) baseline.set(r.entityId, r.ids);   // 첫 행 = 최신
}
// 후보 = 현재 링크 − 기준선
const seen = new Set(baseline.get(entityId) ?? []);
const newPaperIds = currentPaperIds.filter((p) => !seen.has(p));
```

`actor='user'` 이력은 **기준선이 되지 않는다** — 사용자가 고쳤다는 것이 "LLM이 그 논문들을 봤다"는 뜻은 아니다.

**전 절 잠금 제외(중요)**: `SECTION_KEYS` 전부가 잠긴 엔티티는 후보에서 뺀다. Pass D가 손댈 절이 없어 이력을 남기지 않고, 그러면 기준선이 갱신되지 않아 **매 회차 후보로 돌아온다**(무한 재선정 → 예산 소모). 한 절만 잠기고 다른 절이 비어 있으면 만들 수 있으므로 후보다.

- [ ] **Step 4: 통과 확인**
- [ ] **Step 5: Commit**

---

## Task 5: 발췌 수집

**Files:**
- Create: `src/classify/enrich-excerpts.ts`
- Test: `tests/classify/enrich-excerpts.test.ts`

**⚠️ Task 4가 드러낸 제약 — 어느 논문 집합을 쓸 것인가**

게이트는 두 조건의 OR다: `새 논문 ≠ ∅` **또는** `버전 불일치`. 후자로만 뽑힌 후보는 **`newPaperIds`가 빈 배열**이다(Task 4가 테스트로 못박음). 그 경우 `newPaperIds`로 발췌를 돌리면 빈손이 되어 LLM이 아무 재료 없이 판단하게 된다.

→ **규칙**: `newPaperIds`가 비어 있지 않으면 그것으로, 비어 있으면 **`allPaperIds`**로 발췌한다. 전자는 "새로 들어온 것만 보고 갱신할지 판단", 후자는 "개선된 프롬프트로 전량 재검토"라 의미가 서로 맞는다. 이 분기를 테스트로 고정할 것.

**실측 근거:** 개념명이 노트 본문에 나타나는 비율이 낮다 — `flash-attention` 5편 중 1편 · `layer-normalization` 37편 중 7편 · `softmax` 47편 중 19편. Pass B가 `signals`로 링크를 붙이지 본문에 이름이 있어서 붙이지 않기 때문이다.

- [ ] **Step 1: 실패 테스트**

```typescript
it("개념명이 섹션 본문에 있으면 그 섹션을 발췌한다", async () => {
  const ex = await collectEnrichExcerpts(db, { name: "Flash Attention", slug: "flash-attention", aliases: [] }, [paperId]);
  expect(ex[0].kind).toBe("section");
  expect(ex[0].sectionKey).toBe("components");
});

it("매칭이 없으면 노트 summary로 폴백한다", async () => {
  const ex = await collectEnrichExcerpts(db, { name: "Softmax", slug: "softmax", aliases: [] }, [paperId]);
  expect(ex[0].kind).toBe("summary");
});

it("aliases도 매칭에 쓴다", async () => { /* methods.aliases */ });

it("정규화를 거쳐 매칭한다 — 하이픈·대소문자·곡선따옴표 차이를 흡수", async () => {
  // "flash-attention" 슬러그가 본문 "Flash Attention"과 매칭돼야 한다
});

it("노트가 없는 논문은 건너뛴다(발췌 0건)", async () => { /* ... */ });
```

- [ ] **Step 2: 실패 확인**

- [ ] **Step 3: 구현 — 새 정규화를 만들지 않는다**

`src/citations/text-normalize.ts`의 **`normalizeForMatch`를 재사용**한다(D-1이 이미 저장·표시·참고문헌 파싱의 단일 정규화 원천으로 세운 것). 새 정규화 함수를 만들면 그 원천이 깨진다.

```typescript
export type Excerpt =
  | { kind: "section"; paperId: string; paperTitle: string; sectionKey: string; text: string }
  | { kind: "summary"; paperId: string; paperTitle: string; text: string };

/** 논문별로 최대 1건. 개념명·slug·aliases가 섹션 md에 나타나면 그 섹션, 없으면 노트 summary. */
export async function collectEnrichExcerpts(
  db: Db,
  entity: { name: string; slug: string; aliases: string[] },
  paperIds: string[],
): Promise<Excerpt[]>
```

발췌 길이는 섹션 md **앞 400자**로 자른다(프롬프트 크기 제어 — 회당 논문이 47편까지 갈 수 있다).

- [ ] **Step 4: 통과 확인**
- [ ] **Step 5: Commit**

---

## Task 6: 프롬프트 + 파서

**Files:**
- Modify: `src/notes/prompts.ts` (`PASS_D_VERSION`, `buildPassDPrompt`)
- Modify: `src/notes/types.ts` (`PassDOutput`, `parsePassDOutput`)
- Test: `tests/notes/prompts.test.ts` · `tests/notes/pass-d-parse.test.ts`

- [ ] **Step 1: 실패 테스트**

```typescript
it("잠긴 절은 프롬프트가 출력을 요청하지 않는다", () => {
  const p = buildPassDPrompt({
    entity: { name: "Flash Attention", slug: "flash-attention", cwcDescription: "…" },
    sections: { definition: { text: "내가 쓴 정의", locked: true }, usage: null },
    excerpts: [/* … */],
  });
  expect(p).toContain("definition");            // 맥락으로는 준다
  expect(p).toMatch(/잠긴 절.*수정하지 마라/);   // 출력 대상에서 제외
});

it("parsePassDOutput: no_change를 절별로 읽는다", () => {
  const out = parsePassDOutput('{"definition":"no_change","usage":{"text":"쓰임","reason":"새 논문 2편"}}');
  expect(out.definition).toBe("no_change");
  expect(out.usage).toEqual({ text: "쓰임", reason: "새 논문 2편" });
});

it("parsePassDOutput: 알 수 없는 키·빈 응답은 안전하게 무시", () => {
  expect(parsePassDOutput("{}")).toEqual({ definition: null, usage: null });
});
```

- [ ] **Step 2: 실패 확인**

- [ ] **Step 3: 구현**

`PASS_D_VERSION = "d1-0"`. 프롬프트 규칙(기존 `TERM_RULE`·`NO_FABRICATION` 재사용):
- 연구 용어는 영어 원형 보존, 설명은 한국어(`TERM_RULE`)
- 발췌에 없는 것을 지어내지 마라(`NO_FABRICATION` 취지)
- **바꿀 것이 없으면 `"no_change"`를 답하라 — 억지로 고쳐 쓰지 마라**
- 각 변경에 `reason` 한 줄
- 잠긴 절은 맥락으로만 주고 수정을 요청하지 않는다

- [ ] **Step 4: 통과 확인**
- [ ] **Step 5: Commit**

---

## Task 7: 인입 (`ingestPassD`)

**Files:**
- Create: `src/notes/ingest-pass-d.ts`
- Test: `tests/notes/ingest-pass-d.test.ts`

- [ ] **Step 1: 실패 테스트**

```typescript
it("새 절을 만들고 create 이력을 남긴다", async () => { /* … */ });

it("기존 절을 갱신하면 before/after가 이력에 남는다", async () => { /* … */ });

it("no_change도 이력을 남긴다 — 그리고 reviewedPaperIds가 현재 링크 전량이다", async () => {
  await ingestPassD(db, target, '{"definition":"no_change","usage":"no_change"}');
  const revs = await db.select().from(entityRevisions);
  expect(revs.map((r) => r.action)).toEqual(["no_change", "no_change"]);
  expect(revs[0].reviewedPaperIds).toEqual(target.allPaperIds);
});

it("no_change 이후 같은 개념이 다시 후보가 되지 않는다(수렴)", async () => {
  await ingestPassD(db, target, '{"definition":"no_change","usage":"no_change"}');
  expect(await selectEnrichTargets(db, 10)).toEqual([]);   // ← 이 계약이 이 설계의 성패다
});

it("잠긴 절은 LLM이 값을 보내도 쓰지 않는다", async () => {
  // lockedAt 세팅된 절에 대해 {"definition":{"text":"덮어쓰기"}} 를 보내도 절이 불변
});

it("passDVersion을 절에 기록한다", async () => { /* … */ });
```

- [ ] **Step 2: 실패 확인**

- [ ] **Step 3: 구현**

```typescript
export type IngestPassDResult = { created: number; updated: number; noChange: number; skippedLocked: number };
export async function ingestPassD(db: Db, target: EnrichTarget, raw: string): Promise<IngestPassDResult>
```

**단일 출구 원칙**: 어떤 경로로 끝나든 `entity_revisions`에 그 회차의 `reviewedPaperIds`가 남아야 한다. 조기 return을 만들면 기준선이 갱신되지 않아 무한 재검토가 된다(`ingestPassB`가 같은 이유로 조기 return을 제거했다 — `2ac637f`).

```typescript
// 절마다 판정하되, 어느 가지로 가든 이력 1행을 남긴다. 파싱 실패·빈 응답도 no_change로 착지시켜
// 기준선이 반드시 갱신되게 한다 — 여기서 새면 그 개념이 매 회차 후보로 돌아온다.
for (const key of ["definition", "usage"] as const) {
  const cur = existing[key];
  if (cur?.lockedAt) { skippedLocked++; continue; }          // 잠긴 절: 절도 이력도 건드리지 않음
  const proposal = out[key];
  const action = proposal == null || proposal === "no_change"
    ? "no_change"
    : cur ? "update" : "create";
  if (action !== "no_change") { /* upsert entitySections + passDVersion */ }
  await db.insert(entityRevisions).values({
    entityKind: target.kind, entityId: target.id, sectionKey: key, action,
    before: cur?.text ?? null,
    after: action === "no_change" ? null : (proposal as { text: string }).text,
    reason: action === "no_change" ? null : (proposal as { reason: string }).reason,
    sourcePaperId, reviewedPaperIds: target.allPaperIds, actor: "llm",
  });
}
```

**`sourcePaperId` 규칙**: `target.newPaperIds.length === 1`이면 그 논문, 여럿이면 `null`. 화면의 인라인 출처는 단일이면 `gpt-oss 때문에 갱신`, 여럿이면 `새 논문 3편 반영`으로 읽는다(그 문구는 다음 플랜의 UI 몫이고, 여기서는 값만 정직하게 남긴다).

**잠긴 절은 이력도 남기지 않는다.** 검토하지 않았으므로 `no_change`가 아니다 — `no_change`는 "봤고 바꿀 게 없었다"는 뜻이라 의미가 다르다. 대신 `skippedLocked`로 세어 러너 로그에 노출한다.

- [ ] **Step 4: 통과 확인**
- [ ] **Step 5: Commit**

---

## Task 8: 러너 · 정책 · 상태

**Files:**
- Modify: `src/notes/pass-mode.ts` (`"d"` 추가)
- Modify: `src/notes/select-targets.ts` (`selectTargetsForMode`가 D를 함께 돌려줌)
- Modify: `scripts/note-run.ts` (`runPassD`)
- Modify: `src/db/schema.ts`(`noteRunPolicy.enrichLimitPerRun`) · `run-policy.ts` · `policy-store.ts` · `api/notes/policy/logic.ts` · `app/status/note-policy.tsx`
- Modify: `src/ops/status-data.ts` · `src/app/status/page.tsx`
- Test: 각 파일의 기존 테스트에 절 추가

- [ ] **Step 1: 실패 테스트**

```typescript
it("both는 A·B·D 세 큐를 각자 예산으로 돈다", async () => {
  const t = await selectTargetsForMode(db, "both", 10, 5);   // 논문 10 · 개념 5
  expect(t.aTargets.length + t.bTargets.length).toBeLessThanOrEqual(10);
  expect(t.dTargets.length).toBeLessThanOrEqual(5);
});

it("enrichLimitPerRun은 1~50만 허용", () => { /* logic.ts 화이트리스트 */ });

it("enrichLimitPerRun 기본값은 5", () => { /* DEFAULT_POLICY */ });
```

- [ ] **Step 2: 실패 확인**

- [ ] **Step 3: 구현**

- `PassMode`에 `"d"` 추가. `both`는 A→B→D 순서로 각자 예산을 쓴다. **논문 예산과 개념 예산은 별도 숫자다** — 논문 1편은 `claude -p` 2회, 개념 1종은 1회라 한 숫자로 합치면 비용 예측이 깨진다(설계 §8).
- `noteRunPolicy.enrichLimitPerRun` (integer, default 5). `model`이 지나가는 자리를 grep해 대칭으로 배선한다 — **`/status` 저장 폼의 POST 본문 필드 목록은 셀렉트와 별개 위치**이니 빠뜨리지 말 것(effort 작업에서 실제로 놓칠 뻔한 자리).
- `job_runs` 요약에 `targetsD`/`doneD`.
- `/status`에 D 큐 수를 A·B와 나란히.

- [ ] **Step 4: 통과 확인 + 브라우저 실측**

`/status`에서 새 칸이 렌더되고 저장이 DB에 반영되는지 psql로 대조. 콘솔 에러 0.

- [ ] **Step 5: Commit**

---

## Task 9: 통합 · 실측

- [ ] **Step 1: 전량 게이트**

Run: `npm test` → 전량 통과 · `npx tsc --noEmit` → exit 0

- [ ] **Step 2: 실제 1종만 돌려본다**

```bash
npm run notes:run -- --pass d --limit 1
```
※ **이것이 이 플랜에서 `claude -p`를 부르는 유일한 지점이다.** 1종만 돌린다.

확인:
- `entity_sections`에 행이 생겼는지, `entity_revisions`에 action이 무엇인지
- `/concepts/<그 개념>`이 **`정리됨` 배지**와 우리 내용을 보이는지

- [ ] **Step 3: 수렴을 실측한다(가장 중요)**

같은 명령을 **한 번 더** 돌린다. 그 개념이 **다시 후보가 되지 않아야** 한다.

```bash
docker exec ah-db-1 psql -U paperwiki -d paperwiki -tAc "select action, count(*) from entity_revisions group by action;"
```

다시 후보가 되면 **게이트가 수렴하지 않는 것이고, 그건 이 설계의 실패다.** 원인을 찾아 고치기 전에 다음으로 가지 않는다.

- [ ] **Step 4: 설계 §9 지표 기록**

`no_change` 비율 · 발췌 매칭률(section vs summary) · 회차당 호출 수를 psql로 재고 **결과를 보고한다**. 사용자가 명시적으로 요구한 항목이다.

- [ ] **Step 5: master 병합은 코디네이터가 한다.** 브랜치에서 멈춘다.

---

## Self-Review 메모

- **스펙 커버리지**: §4 데이터 모델→Task 1·3 / §5 Pass D→Task 4~7 / §8 러너·정책→Task 8 / §9 실측→Task 9. **§6 페이지·편집과 §7의 3~5단계는 이 플랜 범위 밖**(후속 플랜) — 다만 Task 2가 절 로더를 만들어 그 선행 조건을 놓는다.
- **범위 밖**: 인라인 출처 UI · 편집·잠금 UI · 갱신 후보 알림 · 되돌리기. `lockedAt`은 스키마와 인입 가드에만 존재하고 이 플랜에서 세우는 경로는 없다(다음 플랜의 편집 UI가 세운다).
- **위험**: Task 9 Step 3의 수렴 실측이 이 플랜의 진짜 수용 관문이다. 나머지가 다 통과해도 여기서 실패하면 설계를 고쳐야 한다.
