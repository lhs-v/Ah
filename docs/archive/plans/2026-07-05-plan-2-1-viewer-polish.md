# Plan 2.1: 뷰어 다듬기 (정렬·겹침 버그·답변 저장) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** 사용자 브라우저 테스트 피드백 3건 반영 — 하이라이트를 문서 배치 순으로 정렬, 겹침 드래그 시 저장 팁이 사라지는 버그 수정, 마음에 드는 AI 답변을 하이라이트 밑에 저장.

**Architecture:** 정렬은 순수 함수 `sortHighlights`(page → boundingRect.y1 → x1)를 서비스와 클라이언트 셸이 공유. 겹침 버그는 (1) 텍스트 선택 직후 발생하는 클릭을 무시하는 가드, (2) `useCallback`+`React.memo`로 선택 팁을 죽이는 불필요한 PdfViewer 리렌더 제거. 답변 저장은 `highlight_answers` 테이블(hl cascade FK) + 저장/삭제 라우트 + 카드 밑 목록 UI.

**전제:** 플랜 2 병합 완료 (master, 테스트 50개). 브랜치 `feat/plan-2-1-polish`.

---

### Task 1: 하이라이트 문서 순 정렬

**Files:**
- Create: `src/highlights/sort.ts`
- Modify: `src/highlights/service.ts` (listHighlights가 정렬 적용), `src/app/papers/[id]/viewer-shell.tsx` (추가 시 정렬 삽입)
- Test: `tests/highlights/sort.test.ts`, `tests/highlights/service.test.ts` (정렬 테스트 1건 추가)

- [ ] **Step 1: 실패하는 테스트** — `tests/highlights/sort.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { sortHighlights } from "@/highlights/sort";

const h = (page: number, y1: number, x1: number, id: string) => ({
  id,
  page,
  position: { boundingRect: { x1, y1, x2: x1 + 10, y2: y1 + 10, width: 800, height: 1100, pageNumber: page } },
});

describe("sortHighlights", () => {
  it("페이지 → 세로(y1) → 가로(x1) 순으로 정렬한다", () => {
    const sorted = sortHighlights([h(2, 50, 0, "c"), h(1, 300, 0, "b"), h(1, 100, 0, "a"), h(1, 100, 5, "a2")].map((x) => x));
    expect(sorted.map((x) => x.id)).toEqual(["a", "a2", "b", "c"]);
  });

  it("boundingRect가 없는 행은 페이지 내 맨 뒤로 보낸다", () => {
    const broken = { id: "z", page: 1, position: {} };
    const sorted = sortHighlights([broken, h(1, 100, 0, "a")]);
    expect(sorted.map((x) => x.id)).toEqual(["a", "z"]);
  });
});
```

그리고 `tests/highlights/service.test.ts`의 describe 안에 추가:

```ts
  it("나열은 생성순이 아니라 문서 배치순이다", async () => {
    const db = await createTestDb();
    const paper = await seedPaper(db);
    await createHighlight(db, {
      paperId: paper.id, page: 2, selectedText: "나중페이지",
      position: { boundingRect: { x1: 0, y1: 10, x2: 10, y2: 20, width: 800, height: 1100, pageNumber: 2 } },
    });
    await createHighlight(db, {
      paperId: paper.id, page: 1, selectedText: "앞페이지",
      position: { boundingRect: { x1: 0, y1: 10, x2: 10, y2: 20, width: 800, height: 1100, pageNumber: 1 } },
    });
    const list = await listHighlights(db, paper.id);
    expect(list.map((h) => h.selectedText)).toEqual(["앞페이지", "나중페이지"]);
  });
```

주의: 기존 "생성하고 생성순으로 나열한다" 테스트는 이름과 의미가 바뀐다 — page 1→2 순 생성이라 결과 배열은 동일하므로 테스트명만 "생성하고 문서 순으로 나열한다"로 바꾼다.

- [ ] **Step 2: 실패 확인** — `npm test` → FAIL (module not found)

- [ ] **Step 3: 구현** — `src/highlights/sort.ts`:

```ts
type Sortable = { page: number; position: Record<string, unknown> };

function rectOf(h: Sortable): { y1: number; x1: number } {
  const br = (h.position as { boundingRect?: { y1?: number; x1?: number } }).boundingRect;
  // boundingRect가 없으면(손상 행) 페이지 내 맨 뒤로
  return { y1: br?.y1 ?? Number.MAX_SAFE_INTEGER, x1: br?.x1 ?? Number.MAX_SAFE_INTEGER };
}

/** 문서 배치 순: 페이지 → 세로(y1) → 가로(x1). 서버(listHighlights)와 클라이언트(추가 시)가 공유한다. */
export function sortHighlights<T extends Sortable>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.page !== b.page) return a.page - b.page;
    const ra = rectOf(a);
    const rb = rectOf(b);
    if (ra.y1 !== rb.y1) return ra.y1 - rb.y1;
    return ra.x1 - rb.x1;
  });
}
```

`src/highlights/service.ts` — import 추가 후 listHighlights를 정렬 적용으로 교체:

```ts
import { sortHighlights } from "./sort";

export async function listHighlights(db: Db, paperId: string) {
  const rows = await db
    .select()
    .from(highlights)
    .where(eq(highlights.paperId, paperId))
    .orderBy(asc(highlights.createdAt));
  return sortHighlights(rows);
}
```

`src/app/papers/[id]/viewer-shell.tsx` — `import { sortHighlights } from "@/highlights/sort";` 추가, addHighlight의 `setItems((prev) => [...prev, row])`를 `setItems((prev) => sortHighlights([...prev, row]))`로 교체.

- [ ] **Step 4: 통과 확인** — `npm test` → 53 passed (50 + 3). `npx tsc --noEmit` clean. `npm run build` 성공.

- [ ] **Step 5: 커밋** — `git add -A; git commit -m "feat: order highlights by document position"`

---

### Task 2: 겹침 드래그 버그 수정 (선택 직후 클릭 가드 + 리렌더 억제)

**Files:**
- Modify: `src/app/papers/[id]/pdf-viewer.tsx`, `src/app/papers/[id]/viewer-shell.tsx`
- Test: 없음 (브라우저 전용 동작 — tsc/build + 사용자 재검증)

원인 (확인됨): `.Highlight__part`가 z-index 3에서 포인터 이벤트를 받는다. 드래그가 기존 하이라이트 위에서 끝나면 mouseup→click이 래퍼 div의 onClick(onSelect)을 발화 → 셸 상태 변경 → 콜백 props가 매 렌더 새로 생성되어 PdfViewer가 리렌더 → 라이브러리의 선택 팁("하이라이트 저장")이 사라진다.

- [ ] **Step 1: pdf-viewer.tsx — 선택 직후 클릭 가드 + memo**

래퍼 div의 onClick을 다음으로 교체:

```tsx
              <div
                onClick={() => {
                  // 드래그 선택 직후 발생하는 click(mouseup 잔여)은 무시 — 저장 팁을 죽이지 않도록
                  const sel = typeof window !== "undefined" ? window.getSelection() : null;
                  if (sel && !sel.isCollapsed) return;
                  onSelect(String(highlight.id));
                }}
              >
```

파일 끝의 `export default function PdfViewer(...)`를 이름 있는 함수 + memo 내보내기로 교체:

```tsx
import { memo } from "react";

function PdfViewer({ ... }: { ... }) {
  // (본문 동일)
}

// 셸의 무관한 상태 변경(질문 입력 등)이 선택 팁을 리셋하지 않도록 props가 같으면 리렌더 생략
export default memo(PdfViewer);
```

- [ ] **Step 2: viewer-shell.tsx — 콜백 안정화**

`import { useCallback, useState } from "react";`로 바꾸고, PdfViewer에 내려가는 두 함수를 안정화한다:

```tsx
  const addHighlight = useCallback(
    async (input: { page: number; position: Record<string, unknown>; selectedText: string; comment?: string }) => {
      const res = await fetch(`/api/papers/${paperId}/highlights`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      if (res.ok) {
        const row = (await res.json()) as HighlightRow;
        setItems((prev) => sortHighlights([...prev, row]));
      }
    },
    [paperId],
  );

  const select = useCallback((id: string | null) => {
    setSelectedId(id);
    setQuestion("");
    setAnswer(null);
    setError(null);
  }, []);
```

(기존 function 선언 2개 제거. `select`를 쓰는 removeHighlight/카드 onClick은 그대로 동작. 나머지 함수는 PdfViewer로 내려가지 않으므로 useCallback 불필요 — 과잉 적용 금지.)

- [ ] **Step 3: 검증** — `npm test` → 53 passed. `npx tsc --noEmit` clean. `npm run build` 성공.

- [ ] **Step 4: 커밋** — `git add -A; git commit -m "fix: keep selection tip alive when dragging over existing highlights"`

알려진 한계 (수정하지 않음, 보고서에 명시): 드래그를 기존 하이라이트 *위에서 시작*하면 오버레이가 이벤트를 가로채 선택이 시작되지 않는다. 하이라이트 살짝 바깥에서 시작하면 된다. 근본 수정(포인터 이벤트 동적 토글)은 복잡도 대비 가치가 낮아 보류.

---

### Task 3: AI 답변 저장

**Files:**
- Modify: `src/db/schema.ts` (highlightAnswers 테이블), `src/highlights/service.ts` (답변 3함수), `src/app/papers/[id]/page.tsx` (초기 답변 로드), `src/app/papers/[id]/viewer-shell.tsx` (저장 버튼 + 목록 UI)
- Create: `drizzle/0002_*.sql` (자동), `src/app/api/highlights/[id]/answers/route.ts`, `src/app/api/answers/[id]/route.ts`
- Test: `tests/highlights/answers.test.ts`

- [ ] **Step 1: 실패하는 테스트** — `tests/highlights/answers.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";
import { createHighlight, saveAnswer, listAnswersByPaper, deleteAnswer } from "@/highlights/service";

async function seed(db: Awaited<ReturnType<typeof createTestDb>>) {
  const [paper] = await db.insert(papers).values({}).returning();
  const hl = await createHighlight(db, { paperId: paper.id, page: 1, position: {}, selectedText: "x" });
  return { paper, hl };
}

describe("highlight answers", () => {
  it("답변을 저장하고 논문 단위로 나열한다", async () => {
    const db = await createTestDb();
    const { paper, hl } = await seed(db);
    await saveAnswer(db, { highlightId: hl.id, question: "왜?", answer: "이유", provider: "ollama", model: "m" });
    const list = await listAnswersByPaper(db, paper.id);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ highlightId: hl.id, question: "왜?", answer: "이유" });
  });

  it("하이라이트 삭제 시 답변도 cascade 삭제된다", async () => {
    const db = await createTestDb();
    const { paper, hl } = await seed(db);
    await saveAnswer(db, { highlightId: hl.id, question: "q", answer: "a", provider: "p", model: "m" });
    const { deleteHighlight } = await import("@/highlights/service");
    await deleteHighlight(db, hl.id);
    expect(await listAnswersByPaper(db, paper.id)).toHaveLength(0);
  });

  it("답변 삭제는 true/false를 돌려준다", async () => {
    const db = await createTestDb();
    const { hl } = await seed(db);
    const saved = await saveAnswer(db, { highlightId: hl.id, question: "q", answer: "a", provider: "p", model: "m" });
    expect(await deleteAnswer(db, saved.id)).toBe(true);
    expect(await deleteAnswer(db, randomUUID())).toBe(false);
  });
});
```

- [ ] **Step 2: 실패 확인** — `npm test` → FAIL

- [ ] **Step 3: 스키마** — `src/db/schema.ts` 끝에 추가:

```ts
export const highlightAnswers = pgTable("highlight_answers", {
  id: uuid("id").primaryKey().defaultRandom(),
  highlightId: uuid("highlight_id")
    .notNull()
    .references(() => highlights.id, { onDelete: "cascade" }),
  question: text("question").notNull(),
  answer: text("answer").notNull(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});
```

마이그레이션 생성 (0000/0001 절대 수정 금지):

```powershell
$env:DATABASE_URL = "postgres://paperwiki:paperwiki@localhost:5432/paperwiki"; npm run db:generate
```

→ `drizzle/0002_*.sql` 확인 (CREATE TABLE highlight_answers + cascade FK).

- [ ] **Step 4: 서비스** — `src/highlights/service.ts`에 추가 (import에 `highlightAnswers`, `inArray` 추가):

```ts
import { asc, eq, inArray } from "drizzle-orm";
import { highlights, highlightAnswers } from "@/db/schema";

export async function saveAnswer(
  db: Db,
  input: { highlightId: string; question: string; answer: string; provider: string; model: string },
) {
  const [row] = await db.insert(highlightAnswers).values(input).returning();
  return row;
}

export async function listAnswersByPaper(db: Db, paperId: string) {
  const hls = await db.select({ id: highlights.id }).from(highlights).where(eq(highlights.paperId, paperId));
  if (hls.length === 0) return [];
  return db
    .select()
    .from(highlightAnswers)
    .where(inArray(highlightAnswers.highlightId, hls.map((h) => h.id)))
    .orderBy(asc(highlightAnswers.createdAt));
}

export async function deleteAnswer(db: Db, id: string): Promise<boolean> {
  const rows = await db.delete(highlightAnswers).where(eq(highlightAnswers.id, id)).returning({ id: highlightAnswers.id });
  return rows.length > 0;
}
```

- [ ] **Step 5: 라우트** — `src/app/api/highlights/[id]/answers/route.ts`:

```ts
import { db } from "@/db/client";
import { saveAnswer } from "@/highlights/service";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let body: { question?: unknown; answer?: unknown; provider?: unknown; model?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "잘못된 요청 본문" }, { status: 400 });
  }
  if (
    typeof body.question !== "string" || !body.question.trim() ||
    typeof body.answer !== "string" || !body.answer.trim()
  ) {
    return Response.json({ error: "question과 answer가 필요합니다" }, { status: 400 });
  }
  try {
    const row = await saveAnswer(db, {
      highlightId: id,
      question: body.question,
      answer: body.answer,
      provider: typeof body.provider === "string" ? body.provider : "unknown",
      model: typeof body.model === "string" ? body.model : "unknown",
    });
    return Response.json(row, { status: 201 });
  } catch {
    return Response.json({ error: "저장 실패 (하이라이트가 존재하는지 확인)" }, { status: 404 });
  }
}
```

`src/app/api/answers/[id]/route.ts`:

```ts
import { db } from "@/db/client";
import { deleteAnswer } from "@/highlights/service";

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const ok = await deleteAnswer(db, id).catch(() => false);
  if (!ok) return Response.json({ error: "not found" }, { status: 404 });
  return new Response(null, { status: 204 });
}
```

- [ ] **Step 6: 서버 페이지 로드** — `src/app/papers/[id]/page.tsx`: import에 `listAnswersByPaper` 추가, `const initialAnswers = await listAnswersByPaper(db, id);` 후 ViewerShell에 전달:

```tsx
        initialAnswers={initialAnswers.map((a) => ({
          id: a.id,
          highlightId: a.highlightId,
          question: a.question,
          answer: a.answer,
          provider: a.provider,
          model: a.model,
        }))}
```

- [ ] **Step 7: 셸 UI** — `src/app/papers/[id]/viewer-shell.tsx`:

타입/props/상태 추가:

```tsx
export type AnswerRow = {
  id: string;
  highlightId: string;
  question: string;
  answer: string;
  provider: string;
  model: string;
};
// props에 initialAnswers: AnswerRow[] 추가
const [savedAnswers, setSavedAnswers] = useState<AnswerRow[]>(initialAnswers);
```

ask 성공 시 저장에 쓸 질문을 보존해야 한다 — answer 상태를 `{ text, meta, question } | null`로 확장하고 setAnswer 시 `question`을 함께 저장 (ask()의 성공 분기에서 `question` 상태값 캡처).

저장/삭제 함수:

```tsx
  async function saveCurrentAnswer(h: HighlightRow) {
    if (!answer) return;
    const [provider, model] = answer.meta.split(" · ")[0].split("/");
    const res = await fetch(`/api/highlights/${h.id}/answers`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: answer.question, answer: answer.text, provider, model }),
    });
    if (res.ok) {
      const row = (await res.json()) as AnswerRow;
      setSavedAnswers((prev) => [...prev, row]);
    }
  }

  async function removeAnswer(id: string) {
    const res = await fetch(`/api/answers/${id}`, { method: "DELETE" });
    if (res.ok || res.status === 404) setSavedAnswers((prev) => prev.filter((a) => a.id !== id));
  }
```

하이라이트 카드(삭제 버튼 아래)에 저장된 답변 목록 렌더링:

```tsx
            {savedAnswers.filter((a) => a.highlightId === h.id).map((a) => (
              <div key={a.id} style={{ background: "#f0f7ff", borderRadius: 6, padding: "0.5rem", marginTop: 6, fontSize: 13 }}>
                <div style={{ fontWeight: 600 }}>Q. {a.question}</div>
                <div style={{ whiteSpace: "pre-wrap", marginTop: 2 }}>{a.answer}</div>
                <div style={{ fontSize: 11, color: "#999", marginTop: 4 }}>
                  {a.provider}/{a.model}
                  <button onClick={(e) => { e.stopPropagation(); void removeAnswer(a.id); }} style={{ fontSize: 11, marginLeft: 8 }}>
                    삭제
                  </button>
                </div>
              </div>
            ))}
```

AI 답변 표시 블록(answer.meta 아래)에 저장 버튼:

```tsx
                <button onClick={() => void saveCurrentAnswer(selected)} style={{ fontSize: 12, marginTop: 6 }}>
                  이 답변을 하이라이트에 저장
                </button>
```

- [ ] **Step 8: 검증** — `npm test` → 56 passed (53 + 3). `npx tsc --noEmit` clean. `npm run build` 성공.

- [ ] **Step 9: 커밋** — `git add -A; git commit -m "feat: save ai answers under highlights"`

---

## Self-Review 체크

- 피드백 3건 ↔ Task 1/2/3 일대일 매핑
- 타입 일관성: sortHighlights의 Sortable은 HighlightRow(클라이언트)와 서비스 행(서버) 모두 만족(구조적 타이핑); AnswerRow ↔ highlightAnswers 행 ↔ API JSON 일치; answer 상태 확장(question 필드)은 ask()와 saveCurrentAnswer만 접근
- 테스트 수: 50 → 53 → 53 → 56
- E2E는 사용자 브라우저 재검증으로 갈음 (Task 2가 브라우저 전용이므로)
