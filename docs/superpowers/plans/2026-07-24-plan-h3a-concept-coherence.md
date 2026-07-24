# H-3a 개념 정합 기반 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** 개념 카탈로그(methods)의 파편화를 원천 차단하고 정리 가능하게 만든다 — 병합 primitive(paper_methods 재지정+alias)와 신규 제안 dedup 게이트. Pass C(H-3b)와 수동 정리가 쓸 재구축 기반(§5f #2·#3b).

**Architecture:** §5f 정상상태 설계 구현. 병합=포인터 재지정+alias(논문 행 무접촉·executeMerge 동형). dedup 게이트는 **보수적 결정론 매칭**(토큰집합 동일·slug prefix·alias 히트만 — 의미 유사 synonym은 오병합 위험이라 제외, Pass C/임베딩이 후처리)으로 false-new만 기존 링크로 강등. 방금(4a20b9a) conceptSlugs=methods 수정이 프롬프트 dedup을 살렸고, 이 게이트는 결정론 백스톱.

**Tech Stack:** Next.js 16 · Drizzle + postgres-js · PGlite 테스트 · Vitest. 커밋 BOM-safe(.git/CM+첫바이트 검사+git commit -F). 테스트 헬퍼 = `createTestDb`(`tests/helpers/db`), papers는 `status:"ready"`.

---

## File Structure
- **Modify** `src/db/schema.ts` — `methods.aliases`(jsonb string[] default []) + status enum +`merged`.
- **Create** `drizzle/00XX_*.sql` (db:generate — aliases 컬럼만 SQL; status enum은 TS-only라 diff 없음).
- **Create** `src/notes/merge-method.ts` — `mergeMethod(db, fromId, toId)` primitive.
- **Create** `tests/notes/merge-method.test.ts`.
- **Create** `src/notes/concept-dedup.ts` — `resolveNewConcepts(proposals, existing)` 순수 함수.
- **Create** `tests/notes/concept-dedup.test.ts`.
- **Modify** `src/notes/ingest-note.ts` — ingestPassB가 active methods 로드 후 resolveNewConcepts 적용.

---

## Task 1: 스키마 — methods.aliases + status merged

**Files:** Modify `src/db/schema.ts` (methods ~line 378-392). Create migration.

- [ ] **Step 1: aliases + status merged 추가.** `methods` 정의에서 `status` enum을 `["active", "pending", "merged"]`로 바꾸고, 정의 끝에 추가:
```typescript
  // 표기 변형·병합된 개념 slug 흡수(mergeMethod가 채움). authors.aliases 패턴 동형.
  aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
```

- [ ] **Step 2: 마이그레이션 생성.** Run: `DATABASE_URL="postgres://paperwiki:paperwiki@localhost:5432/paperwiki" npm run db:generate`. 생성 SQL은 `paper_methods`처럼 text-enum은 diff 없고 `methods ADD COLUMN aliases jsonb DEFAULT '[]'`만 있어야 한다. `.sql`+`_journal.json`+snapshot 3개 함께 커밋.

- [ ] **Step 3: 적용 + 검증.** `npm run db:migrate` 후 `docker exec ah-db-1 psql -U paperwiki -d paperwiki -c "\d methods"` — aliases 존재 확인.

- [ ] **Step 4: Commit** (BOM-safe). 메시지: `feat: H-3a 스키마 — methods.aliases·status merged(개념 병합 기반)`.

---

## Task 2: mergeMethod primitive

**Files:** Create `src/notes/merge-method.ts`, `tests/notes/merge-method.test.ts`.

- [ ] **Step 1: 실패 테스트.** `tests/notes/merge-method.test.ts`:
```typescript
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, methods, paperMethods } from "@/db/schema";
import { mergeMethod } from "@/notes/merge-method";

describe("merge-method", () => {
  it("from 개념을 to로 병합 — paper_methods 재지정·alias 흡수·from merged", async () => {
    const db = await createTestDb();
    const [to] = await db.insert(methods).values({ cwcId: "c1", name: "Multi-latent Attention (MLA)", slug: "multi-latent-attention-mla" }).returning();
    const [from] = await db.insert(methods).values({ name: "Multi-latent Attention", slug: "multi-latent-attention", origin: "promoted", aliases: ["mla-old"] }).returning();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(paperMethods).values({ paperId: p.id, methodId: from.id, source: "note" });

    const res = await mergeMethod(db, from.id, to.id);
    expect(res.ok).toBe(true);
    // paper_methods가 to로 재지정
    const links = await db.select().from(paperMethods).where(eq(paperMethods.methodId, to.id));
    expect(links).toHaveLength(1);
    expect(await db.select().from(paperMethods).where(eq(paperMethods.methodId, from.id))).toHaveLength(0);
    // from의 slug·name·aliases가 to.aliases로 흡수
    const [toAfter] = await db.select().from(methods).where(eq(methods.id, to.id));
    expect(toAfter.aliases).toContain("multi-latent-attention");
    expect(toAfter.aliases).toContain("mla-old");
    // from은 merged
    const [fromAfter] = await db.select().from(methods).where(eq(methods.id, from.id));
    expect(fromAfter.status).toBe("merged");
  });

  it("이미 to에 링크가 있으면 중복 삽입 없이 재지정(onConflictDoNothing)", async () => {
    const db = await createTestDb();
    const [to] = await db.insert(methods).values({ cwcId: "c1", name: "A", slug: "a" }).returning();
    const [from] = await db.insert(methods).values({ name: "A2", slug: "a2", origin: "promoted" }).returning();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(paperMethods).values([{ paperId: p.id, methodId: to.id, source: "cwc" }, { paperId: p.id, methodId: from.id, source: "note" }]);
    const res = await mergeMethod(db, from.id, to.id);
    expect(res.ok).toBe(true);
    expect(await db.select().from(paperMethods).where(eq(paperMethods.methodId, to.id))).toHaveLength(1);
  });

  it("from==to 또는 미존재는 error", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ cwcId: "c1", name: "A", slug: "a" }).returning();
    expect((await mergeMethod(db, m.id, m.id)).ok).toBe(false);
    expect((await mergeMethod(db, m.id, "00000000-0000-0000-0000-000000000000")).ok).toBe(false);
  });
});
```

- [ ] **Step 2: 실패 확인.** `npx vitest run tests/notes/merge-method.test.ts` — 모듈 없음.

- [ ] **Step 3: 구현.** `src/notes/merge-method.ts`:
```typescript
// 개념 병합 primitive(H-3a·§5f #2) — from 개념을 to로 병합. paper_methods 재지정(포인터만·논문 행 무접촉)
// + from의 slug/name/aliases를 to.aliases로 흡수(딥링크·재제안 차단) + from status=merged.
// Area executeMerge(taskAreaMap 재지정) 동형. 트리거(Pass C 제안/수동)는 별도 — 여긴 원자 기계만.
import { and, eq, ne } from "drizzle-orm";
import { methods, paperMethods } from "@/db/schema";
import type { Db } from "@/db/client";

type MergeResult = { ok: true } | { ok: false; error: string };

export async function mergeMethod(db: Db, fromId: string, toId: string): Promise<MergeResult> {
  if (fromId === toId) return { ok: false, error: "from==to" };
  const [from] = await db.select().from(methods).where(eq(methods.id, fromId));
  const [to] = await db.select().from(methods).where(eq(methods.id, toId));
  if (!from || !to) return { ok: false, error: "개념 없음" };

  // paper_methods 재지정: from을 가리키는 링크를 to로. to에 이미 있으면 onConflictDoNothing 후 from행 삭제.
  const fromLinks = await db.select().from(paperMethods).where(eq(paperMethods.methodId, fromId));
  for (const l of fromLinks) {
    await db.insert(paperMethods).values({ paperId: l.paperId, methodId: toId, source: l.source }).onConflictDoNothing();
  }
  await db.delete(paperMethods).where(eq(paperMethods.methodId, fromId));

  // alias 흡수: from.slug·name·from.aliases를 to.aliases에 합집합(중복 제거).
  const merged = Array.from(new Set([...(to.aliases ?? []), from.slug, from.name, ...(from.aliases ?? [])].filter(Boolean)));
  await db.update(methods).set({ aliases: merged }).where(eq(methods.id, toId));
  await db.update(methods).set({ status: "merged" }).where(eq(methods.id, fromId));
  return { ok: true };
}
```

- [ ] **Step 4: 통과 확인.** `npx vitest run tests/notes/merge-method.test.ts` (3건) + `npx vitest run tests/notes/`.

- [ ] **Step 5: Commit.** `feat: H-3a mergeMethod primitive(paper_methods 재지정·alias 흡수)`.

---

## Task 3: 개념 제안 dedup 게이트

**Files:** Create `src/notes/concept-dedup.ts`, `tests/notes/concept-dedup.test.ts`. Modify `src/notes/ingest-note.ts`.

- [ ] **Step 1: 실패 테스트(순수 함수).** `tests/notes/concept-dedup.test.ts`:
```typescript
import { describe, it, expect } from "vitest";
import { resolveNewConcepts } from "@/notes/concept-dedup";
import type { NoteProposal } from "@/notes/types";

const P = (slug: string, isNew = true): NoteProposal => ({ slug, reason: "r", quotes: ["q"], isNew });

describe("concept-dedup/resolveNewConcepts", () => {
  const existing = [
    { slug: "multi-latent-attention-mla", name: "Multi-latent Attention (MLA)", aliases: [] as string[] },
    { slug: "chain-of-thought-cot", name: "Chain of Thought (CoT)", aliases: ["cot"] },
  ];

  it("prefix 확장 중복은 기존 링크로 강등(multi-latent-attention → -mla)", () => {
    const out = resolveNewConcepts([P("multi-latent-attention")], existing);
    expect(out[0].isNew).toBe(false);
    expect(out[0].slug).toBe("multi-latent-attention-mla");
  });

  it("토큰집합 동일도 강등", () => {
    const out = resolveNewConcepts([P("attention-multi-latent")], existing); // 순서만 다름
    expect(out[0].isNew).toBe(false);
    expect(out[0].slug).toBe("multi-latent-attention-mla");
  });

  it("alias 히트도 강등", () => {
    const out = resolveNewConcepts([P("cot")], existing);
    expect(out[0].isNew).toBe(false);
    expect(out[0].slug).toBe("chain-of-thought-cot");
  });

  it("의미만 비슷한 다른 개념은 강등하지 않음(오병합 방지)", () => {
    const out = resolveNewConcepts([P("multi-head-attention")], existing); // 토큰 {multi,head,attention}≠{multi,latent,attention}
    expect(out[0].isNew).toBe(true);
    expect(out[0].slug).toBe("multi-head-attention");
  });

  it("isNew=false(이미 기존 링크)는 통과", () => {
    const out = resolveNewConcepts([P("whatever", false)], existing);
    expect(out[0].isNew).toBe(false);
  });
});
```

- [ ] **Step 2: 실패 확인.** `npx vitest run tests/notes/concept-dedup.test.ts`.

- [ ] **Step 3: 구현.** `src/notes/concept-dedup.ts`:
```typescript
// 개념 제안 dedup 게이트(H-3a·§5f #1·#3b) — Pass B가 isNew=true로 낸 신규 개념이 실은 기존 methods와
// 같은 것이면 기존 링크(isNew=false·기존 slug)로 강등한다. **보수적 결정론 매칭만**: 토큰집합 동일 /
// 한쪽 slug가 다른쪽 prefix / alias 히트. 의미 유사(synonym)는 오병합 위험이라 제외(Pass C·임베딩이 후처리).
import type { NoteProposal } from "./types";

type ExistingConcept = { slug: string; name: string; aliases: string[] };

/** slug/name을 소문자·비영숫자 분해 토큰 집합으로. */
function tokens(s: string): Set<string> {
  return new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
}
function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
function setEq(a: Set<string>, b: Set<string>): boolean {
  return a.size === b.size && [...a].every((t) => b.has(t));
}

/** 후보 P가 기존 E와 동일 개념인지(보수적): 토큰집합 동일 OR 정규 slug prefix 관계 OR alias 정규 히트. */
function sameConcept(pSlug: string, e: ExistingConcept): boolean {
  const pt = tokens(pSlug);
  const pn = norm(pSlug);
  const cands = [e.slug, e.name, ...(e.aliases ?? [])];
  for (const c of cands) {
    if (setEq(pt, tokens(c))) return true;
    const cn = norm(c);
    if (pn && cn && (cn.startsWith(pn + "-") || pn.startsWith(cn + "-") || cn === pn)) return true;
  }
  return false;
}

export function resolveNewConcepts(proposals: NoteProposal[], existing: ExistingConcept[]): NoteProposal[] {
  return proposals.map((p) => {
    if (p.isNew === false) return p; // 이미 기존 링크
    const hit = existing.find((e) => sameConcept(p.slug, e));
    return hit ? { ...p, isNew: false, slug: hit.slug } : p;
  });
}
```

- [ ] **Step 4: 통과 확인.** `npx vitest run tests/notes/concept-dedup.test.ts` (5건).

- [ ] **Step 5: ingestPassB 배선.** `src/notes/ingest-note.ts`의 `ingestPassB`에서 conceptLinks를 candidates로 만들기 전에 active methods를 로드해 resolveNewConcepts 적용:
```typescript
import { resolveNewConcepts } from "./concept-dedup";
import { methods } from "@/db/schema";
// ...
export async function ingestPassB(db: Db, paperId: string, raw: string): Promise<number> {
  const out = parsePassBOutput(raw);
  // 개념 dedup 게이트(§5f): 신규 개념 제안을 기존 methods와 보수적 대조해 false-new를 기존 링크로 강등.
  const existingMethods = await db.select({ slug: methods.slug, name: methods.name, aliases: methods.aliases }).from(methods).where(eq(methods.status, "active"));
  const conceptLinks = resolveNewConcepts(out.conceptLinks, existingMethods.map((m) => ({ slug: m.slug, name: m.name, aliases: m.aliases ?? [] })));
  const candidates = [
    ...(out.areaSuggest ? [{ kind: KIND_OF.area, p: out.areaSuggest }] : []),
    ...out.taskLinks.map((p) => ({ kind: KIND_OF.task, p })),
    ...conceptLinks.map((p) => ({ kind: KIND_OF.concept, p })),
  ];
  // ... (이하 기존 재상정 가드·적립 로직 그대로)
```
(`eq` import는 이미 있음. `out.conceptLinks` → `conceptLinks`로만 교체.)

- [ ] **Step 6: 통과 + 회귀.** `npx vitest run tests/notes/` + `npx tsc --noEmit` + `npm test`.

- [ ] **Step 7: Commit.** `feat: H-3a 개념 dedup 게이트 — Pass B false-new를 기존 methods 링크로 강등(§5f)`.

---

## Task 4: 통합 검증 + 병합
- [ ] `npm test` + `npx tsc --noEmit` 클린.
- [ ] master 병합(--no-ff) + 브랜치 삭제.
- [ ] 스펙 §9에 H-3a 완료 기록.

## Self-Review 메모
- 스펙 커버리지: §5f #2(병합 primitive=Task 2)·#3b(dedup=Task 3)·#1 일부(기존 링크 강등=dedup). merge **트리거**(Pass C/수동 UI)는 H-3b/후속(이 플랜 밖·의도적). 파편화 방지의 "생성 차단(게이트)+정리(병합)" 두 축.
- 타입 일관성: `ExistingConcept{slug,name,aliases}` (concept-dedup) ← ingestPassB의 methods 로드. `mergeMethod(db,fromId,toId)` 시그니처.
- 보수적 매칭 근거: synonym 오병합(multi-head vs multi-latent) 방지 위해 토큰집합-동일/prefix/alias만. 의미 dedup은 임베딩·Pass C.
