# 카드 시스템 재설계 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 계보·출처 카드를 공통 기반(CardShell) 위에서 재설계 — 시각 문법 통일, 메타 줄=출처·저자, 신호 고정 열, 관계 통합, 2줄 클램프, 대표작 클릭=지도 점화.

**Architecture:** 순수 로직(저자 포맷·분야 집계) 먼저 TDD로, 그 위에 `card-shell.tsx`(공유 토큰+엘리먼트 컴포넌트), 그 위에 두 카드를 조립으로 재작성. 서버는 query2에 저자 조인·buildVenueCard에 분야 집계만 확장. 스펙 `docs/superpowers/specs/2026-07-20-card-system-redesign-design.md`.

**Tech Stack:** Next.js 16 (Turbopack), TypeScript strict ESM, React, Drizzle+PGlite(테스트), Vitest, react-force-graph-2d.

---

## 배경 지식 (엔지니어가 알아야 할 것)

- **카드 두 종류**: 계보 카드 = `src/app/graph/lineage-card.tsx`(382줄, 별도 컴포넌트). 출처 카드 = `src/app/graph/graph3-client.tsx`(3,180줄) 안 인라인 JSX(2863~3025줄). 이 재설계로 출처 카드를 `src/app/graph/venue-card.tsx`로 분리한다.
- **공통 기반 없음(현재)**: 두 카드가 컨테이너·색·닫기버튼을 각자 하드코딩. 이 작업이 `card-shell.tsx`로 통일한다.
- **점화(igniteById)**: 이미 존재(`graph3-client.tsx`). id로 논문 점화+카메라 이동(venue는 카메라 고정). 대표작·관계 행 클릭이 이걸 쓴다.
- **G2Node**(`src/graph/query2.ts`): 그래프 노드. 이미 `myAreaName`·`myAreaHue`·`orgs[]`·`venueSlug`·`venueShort` 보유. **저자는 없음**(이 작업이 추가).
- **cardExtra**(`graph3-client.tsx` useMemo, 약 1194~1220줄): selected 노드에서 카드 표시용 데이터를 뽑아 LineageCard `extra` prop으로 주입. 여기에 저자·org를 추가한다.
- **buildVenueCard**(`src/insights/venue-card.ts`, 61줄): 출처 카드 데이터 순수 함수. `tests/insights/venue-card.test.ts` 존재.
- **venueLabel 헬퍼**(`src/ingest/venues.ts:104`): `venueLabel({shortName, venueYear, venueNote, fallbackVenue}) → string|null`. 출처 표기 단일 출처. 재사용.
- **DB 저자**: `authors`(id·name·s2AuthorId…)·`paperAuthors`(paperId·authorId·position·affiliation). position=0이 제1저자.
- **파일 편집 제약(프로젝트 관례)**: 소스 일괄 치환에 PowerShell Get/Set-Content 금지 — Edit 도구/python만. dev·build 동시 금지. **query2·ops 변경 시 dev 재시작 필요**(instrumentation·서버 컴포넌트).
- **테스트**: `npm test`(vitest run, 현재 860). 특정: `npx vitest run tests/insights/venue-card.test.ts`. 타입: `npx tsc --noEmit`.
- **커밋 관례**: `git commit -m` 금지. `.git/COMMITMSG`에 Write(끝에 빈 줄+트레일러 `Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>`) → python 첫바이트 검사(`python -c "import sys; b=open('.git/COMMITMSG','rb').read(1); sys.exit(1 if b and b[0]==239 else 0)"`, 239면 중단) → `git add` → `git commit -F .git/COMMITMSG` → `rm -f .git/COMMITMSG`.
- **브랜치**: 이 작업은 `feat/card-system-redesign` 브랜치에서(master 직접 금지).

## 파일 구조

| 파일 | 책임 | 이 작업에서 |
|---|---|---|
| `src/graph/authors-format.ts` | 저자 라벨 포맷 순수 함수 | 신규 + 테스트 |
| `src/graph/query2.ts` | 그래프 쿼리·G2Node | 저자 조인·필드 추가 |
| `src/insights/venue-card.ts` | 출처 카드 데이터 | areaBreakdown 집계 추가 |
| `src/app/graph/card-shell.tsx` | 카드 공통 기반(토큰·엘리먼트) | 신규 |
| `src/app/graph/lineage-card.tsx` | 계보 카드 | CardShell 조립으로 재작성 |
| `src/app/graph/venue-card.tsx` | 출처 카드 | 신규(graph3-client 인라인에서 분리) |
| `src/app/graph/graph3-client.tsx` | 지도 클라이언트 | cardExtra 확장·VenueCard 호출·인라인 제거 |

작업 순서: 순수 로직(1) → 서버 데이터(2,3) → 공통 기반(4) → 두 카드 재작성(5,6). 각 태스크 독립 검증.

---

## Task 1: 저자 라벨 포맷 순수 함수

**Files:**
- Create: `src/graph/authors-format.ts`
- Test: `tests/graph/authors-format.test.ts`

**맥락:** 메타 줄에 "제1저자 외 N명"을 표시한다. 이 포맷 로직이 지금 허브(`papers/[id]/page.tsx`)에 인라인이라 카드에서 재사용 못 한다. 순수 함수로 뽑아 양쪽이 공유(파편화 방지). 카드는 서버에서 제1저자명+총수만 받으므로(전체 목록 아님) 입력은 `{firstAuthorName, authorCount}`.

- [ ] **Step 1: Write the failing test**

`tests/graph/authors-format.test.ts` 생성:

```typescript
import { describe, it, expect } from "vitest";
import { authorLabel } from "@/graph/authors-format";

describe("authorLabel — 제1저자 외 N명", () => {
  it("단독 저자는 이름만", () => {
    expect(authorLabel("Vaswani", 1)).toBe("Vaswani");
  });
  it("여러 저자는 '외 N명'", () => {
    expect(authorLabel("Vaswani", 8)).toBe("Vaswani 외 7명");
  });
  it("2명은 외 1명", () => {
    expect(authorLabel("Devlin", 2)).toBe("Devlin 외 1명");
  });
  it("제1저자 없으면 null", () => {
    expect(authorLabel(null, 0)).toBeNull();
    expect(authorLabel(null, 5)).toBeNull();
  });
  it("count가 0이나 1 미만이어도 이름 있으면 이름만", () => {
    expect(authorLabel("Solo", 0)).toBe("Solo");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/graph/authors-format.test.ts`
Expected: FAIL — `authorLabel is not exported`.

- [ ] **Step 3: Write implementation**

`src/graph/authors-format.ts` 생성:

```typescript
/** 카드 메타 줄의 저자 표기 — "제1저자 외 N명"(순수 함수, 허브·카드 공유).
 * 카드는 서버에서 제1저자명 + 총 저자 수만 받는다(전체 목록 아님). 제1저자 없으면 null. */
export function authorLabel(firstAuthorName: string | null, authorCount: number): string | null {
  if (!firstAuthorName) return null;
  const rest = authorCount - 1;
  return rest > 0 ? `${firstAuthorName} 외 ${rest}명` : firstAuthorName;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/graph/authors-format.test.ts`
Expected: PASS (5 케이스).

- [ ] **Step 5: Commit**

메시지 본문:
```
feat: 저자 라벨 포맷 순수 함수(authorLabel)

"제1저자 외 N명" 포맷을 허브 인라인에서 순수 함수로 추출. 카드·허브 공유 기반.
```
add: `src/graph/authors-format.ts tests/graph/authors-format.test.ts`

---

## Task 2: query2에 저자 데이터 조인 — G2Node에 firstAuthorName·authorCount

**Files:**
- Modify: `src/graph/query2.ts` (G2Node 타입, 병렬 쿼리, 노드 매핑)
- Test: `tests/graph/query2.test.ts`

**맥락:** 카드 메타 줄에 저자를 보이려면 G2Node가 저자를 알아야 한다. query2가 지금 저자를 로드 안 하므로 `paperAuthors`+`authors` 조인을 추가하고 각 논문의 제1저자명·총 저자 수를 노드에 싣는다. **이 파일은 서버 컴포넌트 경로라 변경 후 dev 재시작 필요.**

- [ ] **Step 1: Read query2.ts to locate insertion points**

`src/graph/query2.ts`를 읽어 다음을 확인한다: (a) `G2Node` 타입 정의(약 14~57줄), (b) 병렬 `Promise.all`로 여러 쿼리를 실행하는 곳(약 79~168줄), (c) paperRows를 map해서 G2Node를 만드는 곳(약 312~377줄), (d) `authors`·`paperAuthors`가 이미 import돼 있는지(schema import 라인). import 안 돼 있으면 추가할 위치 확인.

- [ ] **Step 2: Write the failing test**

`tests/graph/query2.test.ts`에 저자 필드 검증을 추가한다. 먼저 이 테스트가 어떻게 DB를 세팅하는지(PGlite 시드) 기존 테스트를 보고 관례를 맞춘다. 기존 테스트가 논문·저자를 시드하는 헬퍼가 있으면 재사용. 없으면 다음 골격으로(기존 시드 패턴에 맞춰 조정):

```typescript
// 기존 query2.test.ts의 시드 헬퍼/패턴을 따른다. 핵심 검증:
it("G2Node가 제1저자명과 총 저자 수를 싣는다", async () => {
  // 논문 1편 + 저자 2명(position 0,1) 시드 후 loadGraph2 호출
  const g = await loadGraph2(db);
  const node = g.nodes.find((n) => n.id === seededPaperId);
  expect(node?.firstAuthorName).toBe("First Author"); // position 0
  expect(node?.authorCount).toBe(2);
});
it("저자 없는 논문은 firstAuthorName null, authorCount 0", async () => {
  const g = await loadGraph2(db);
  const node = g.nodes.find((n) => n.id === paperWithoutAuthors);
  expect(node?.firstAuthorName).toBeNull();
  expect(node?.authorCount).toBe(0);
});
```

(참고: query2.test.ts의 기존 시드 방식을 반드시 먼저 읽고 그 관례대로 작성. 시드 헬퍼 이름·db 핸들 획득 방식을 맞춘다.)

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/graph/query2.test.ts`
Expected: FAIL — `firstAuthorName`/`authorCount` undefined.

- [ ] **Step 4: Extend G2Node type**

`src/graph/query2.ts`의 `G2Node` 타입에 두 필드를 추가한다(기존 필드 뒤, 예: `orgs` 근처):

```typescript
  firstAuthorName: string | null; // 제1저자명(paperAuthors.position=0) — 카드 메타 줄
  authorCount: number;            // 총 저자 수
```

- [ ] **Step 5: Add author join query**

schema import에 `authors, paperAuthors`가 없으면 추가한다. 병렬 쿼리 블록(Promise.all)에 저자 조회를 추가한다:

```typescript
    db
      .select({ paperId: paperAuthors.paperId, name: authors.name, position: paperAuthors.position })
      .from(paperAuthors)
      .innerJoin(authors, eq(paperAuthors.authorId, authors.id))
      .orderBy(asc(paperAuthors.paperId), asc(paperAuthors.position)),
```

(반환 변수명은 그 Promise.all 구조에 맞춘다 — 배열 구조분해면 새 원소 추가, 개별 await면 새 const. `asc`·`eq`가 import돼 있는지 확인, 없으면 drizzle import에 추가.)

- [ ] **Step 6: Build author map and assign to nodes**

paperRows.map(G2Node 생성) **이전에** 저자 맵을 만든다:

```typescript
  const authorsByPaper = new Map<string, { first: string | null; count: number }>();
  for (const pa of paperAuthorRows) {
    let e = authorsByPaper.get(pa.paperId);
    if (!e) { e = { first: null, count: 0 }; authorsByPaper.set(pa.paperId, e); }
    e.count += 1;
    if (pa.position === 0) e.first = pa.name;
  }
```

(변수명 `paperAuthorRows`는 Step 5의 반환 변수명과 일치시킨다.)

그리고 G2Node 생성부(paperRows.map)에서 각 노드에 추가:

```typescript
    firstAuthorName: authorsByPaper.get(p.id)?.first ?? null,
    authorCount: authorsByPaper.get(p.id)?.count ?? 0,
```

(`p`는 그 map의 현재 논문 변수명에 맞춘다.)

- [ ] **Step 7: Run tests + typecheck**

Run: `npx tsc --noEmit` → 에러 0.
Run: `npx vitest run tests/graph/query2.test.ts` → 저자 케이스 PASS.
Run: `npm test` → 전체 그린(861 + 새 케이스).

- [ ] **Step 8: Restart dev + smoke**

dev 서버를 재시작한다(query2는 서버 경로라 HMR 불충분). 절차: 3000 리스너 taskkill //F //T → `npm run dev` 백그라운드 → 로그에서 `/graph 200` 에러 0 확인.

- [ ] **Step 9: Commit**

메시지 본문:
```
feat: query2에 저자 조인 — G2Node에 firstAuthorName·authorCount

paperAuthors+authors 조인으로 각 논문의 제1저자명·총 저자 수를 노드에 싣는다.
카드 메타 줄("제1저자 외 N명")의 데이터 원천.
```
add: `src/graph/query2.ts tests/graph/query2.test.ts`

---

## Task 3: buildVenueCard에 분야 구성(areaBreakdown) 집계

**Files:**
- Modify: `src/insights/venue-card.ts` (VenueCardNode·VenueCard 타입, 집계 로직)
- Test: `tests/insights/venue-card.test.ts`

**맥락:** 출처 카드 상단의 "하중 공급 미니바"를 "분야 구성(Area 비율)"로 교체한다. 이 출처 논문들의 myArea 비율을 buildVenueCard가 집계한다. G2Node에 `myAreaName`·`myAreaHue`가 이미 있으므로 VenueCardNode에 그 두 필드를 받아 집계만 추가. (loadShare는 제거하지 않고 남긴다 — 출처 카드에서 안 쓰면 그만이지만, 제거는 별도 판단. 이 태스크는 areaBreakdown 추가만.)

- [ ] **Step 1: Write the failing test**

`tests/insights/venue-card.test.ts`에 추가(기존 테스트의 노드 픽스처 형태를 먼저 읽고 맞춘다 — VenueCardNode에 myAreaName·myAreaHue 필드가 추가되므로 기존 픽스처도 그 필드를 갖게 해야 컴파일된다):

```typescript
it("areaBreakdown — 이 출처 논문의 Area 비율(내림차순·pct)", () => {
  const nodes = [
    { id: "a", title: "A", venueSlug: "neurips", venueShort: "NeurIPS", t: 2020, citationCount: 10, myAreaName: "NLP·LLM", myAreaHue: "#5b8cff" },
    { id: "b", title: "B", venueSlug: "neurips", venueShort: "NeurIPS", t: 2021, citationCount: 5, myAreaName: "NLP·LLM", myAreaHue: "#5b8cff" },
    { id: "c", title: "C", venueSlug: "neurips", venueShort: "NeurIPS", t: 2022, citationCount: 3, myAreaName: "Vision", myAreaHue: "#5ecb8a" },
  ];
  const card = buildVenueCard("neurips", nodes as any, []);
  expect(card).not.toBeNull();
  expect(card!.areaBreakdown).toEqual([
    { name: "NLP·LLM", hue: "#5b8cff", count: 2, pct: 67 },
    { name: "Vision", hue: "#5ecb8a", count: 1, pct: 33 },
  ]);
});
```

(참고: 기존 venue-card.test.ts의 노드 픽스처들도 이제 myAreaName·myAreaHue를 요구하므로, 기존 테스트가 깨지면 그 픽스처에 두 필드를 추가한다. Step 3에서 타입이 바뀌기 때문.)

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/insights/venue-card.test.ts`
Expected: FAIL — `areaBreakdown` undefined (또는 타입 에러).

- [ ] **Step 3: Extend types**

`src/insights/venue-card.ts`의 `VenueCardNode`에 두 필드 추가:

```typescript
export type VenueCardNode = { id: string; title: string; venueSlug: string | null; venueShort: string | null; t: number | null; citationCount: number | null; myAreaName: string; myAreaHue: string };
```

`VenueCard` 타입에 필드 추가(loadShare 앞이나 뒤):

```typescript
  /** 이 출처 논문들의 내 Area 구성(비율 내림차순) — 출처 카드 상단 분야 막대. */
  areaBreakdown: { name: string; hue: string; count: number; pct: number }[];
```

- [ ] **Step 4: Add aggregation in buildVenueCard**

`buildVenueCard`의 return 문 **직전**에 집계를 추가한다:

```typescript
  const areaCounts = new Map<string, { name: string; hue: string; count: number }>();
  for (const n of mine) {
    let e = areaCounts.get(n.myAreaName);
    if (!e) { e = { name: n.myAreaName, hue: n.myAreaHue, count: 0 }; areaCounts.set(n.myAreaName, e); }
    e.count += 1;
  }
  const areaBreakdown = [...areaCounts.values()]
    .map((a) => ({ ...a, pct: Math.round((a.count / mine.length) * 100) }))
    .sort((a, b) => b.count - a.count);
```

return 객체에 `areaBreakdown,` 추가.

- [ ] **Step 5: Run tests + typecheck**

Run: `npx tsc --noEmit` → 에러 0.
Run: `npx vitest run tests/insights/venue-card.test.ts` → PASS(기존 + 새 케이스).
Run: `npm test` → 전체 그린.

- [ ] **Step 6: Commit**

메시지 본문:
```
feat: buildVenueCard에 분야 구성(areaBreakdown) 집계

이 출처 논문들의 내 Area 비율(내림차순·pct)을 집계. 출처 카드 상단 분야 막대의 원천.
하중 공급 미니바 대체.
```
add: `src/insights/venue-card.ts tests/insights/venue-card.test.ts`

---

## Task 4: 공통 기반 `card-shell.tsx`

**Files:**
- Create: `src/app/graph/card-shell.tsx`

**맥락:** 두 카드가 공유할 토큰과 엘리먼트 컴포넌트. 지금 컨테이너·색·닫기버튼·행 구조가 두 곳에 하드코딩 중복이라 이 파일로 단일화. 컴포넌트만 만들고 소비는 Task 5·6에서.

- [ ] **Step 1: Create card-shell.tsx with tokens and components**

`src/app/graph/card-shell.tsx` 생성:

```typescript
"use client";
import type React from "react";

// 카드 공통 색 토큰(단일 출처). 관계 방향: 금=Cites(이 논문/출처가 인용·출발)·청록=Cited by(피인용).
export const CARD = {
  gold: "var(--accent-gold)",
  teal: "var(--accent-teal)",
  muted: "var(--muted)",
  neutral: "#c4ccea",          // 중립 회백(최초/최신 등 — 피인용 청록과 구분)
  border: "var(--border)",
  rowBorder: "#1c2338",
  bg: "rgba(12,16,32,0.98)",
} as const;

/** 2줄 클램프 + 말줄임 스타일(모든 긴 텍스트 통일). title 툴팁은 사용처에서 붙인다. */
export const clamp2: React.CSSProperties = {
  display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical",
  overflow: "hidden", lineHeight: 1.35,
};

/** 카드 컨테이너 — 우측 사이드, 전체 높이. kind로 좌측 스트립 색 결정(논문=hue, 출처=금). */
export function CardShell({ stripHue, onClose, children }: { stripHue: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div style={{
      position: "absolute", top: 0, right: 0, zIndex: 5, width: 320, maxWidth: "90vw", height: "100%",
      background: CARD.bg, color: "var(--text)", padding: 16,
      borderLeft: "1px solid var(--border)", overflowY: "auto", boxSizing: "border-box",
    }}>
      <button onClick={onClose} aria-label="닫기" style={{ float: "right", background: "none", border: "none", color: CARD.muted, fontSize: 20, cursor: "pointer" }}>×</button>
      <div style={{ display: "flex", gap: 10 }}>
        <span style={{ flex: "0 0 4px", alignSelf: "stretch", background: stripHue, borderRadius: 2 }} />
        <div style={{ minWidth: 0, flex: 1 }}>{children}</div>
      </div>
    </div>
  );
}

/** 제목(15px·600, 2줄 클램프) + 메타 줄(칩·중립 텍스트). */
export function CardHead({ kindLabel, title, meta }: { kindLabel?: string; title: string; meta?: React.ReactNode }) {
  return (
    <div>
      {kindLabel && <div style={{ fontSize: 10, letterSpacing: ".05em", textTransform: "uppercase", color: CARD.muted, marginBottom: 2 }}>{kindLabel}</div>}
      <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600, ...clamp2 }} title={title}>{title}</h3>
      {meta != null && <div style={{ fontSize: 11, color: CARD.muted, marginTop: 5, lineHeight: 1.5 }}>{meta}</div>}
    </div>
  );
}

/** 섹션 — 상단 단일 구분선 + 라벨(11px·600·대문자) + 우측 aside. */
export function CardSection({ label, aside, children }: { label?: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div style={{ borderTop: `1px solid ${CARD.border}`, marginTop: 12, paddingTop: 12 }}>
      {(label || aside) && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", fontSize: 11, fontWeight: 600, letterSpacing: ".03em", textTransform: "uppercase", color: CARD.muted, marginBottom: 6 }}>
          <span>{label}</span>{aside != null && <span style={{ fontWeight: 400 }}>{aside}</span>}
        </div>
      )}
      {children}
    </div>
  );
}

/** 관계/대표작 공용 행 — [방향+연도 34px 고정][제목(2줄 클램프)+신호 열]. onClick=점화, onHover=스포트라이트. */
export function CardRow({ dir, dirColor, title, insight, signals, onClick, onHover }: {
  dir: string; dirColor?: string; title: string; insight?: string | null;
  signals?: React.ReactNode; onClick?: () => void; onHover?: (on: boolean) => void;
}) {
  return (
    <div
      onClick={onClick}
      onMouseEnter={onHover ? () => onHover(true) : undefined}
      onMouseLeave={onHover ? () => onHover(false) : undefined}
      style={{ padding: "7px 0", borderTop: `1px solid ${CARD.rowBorder}`, cursor: onClick ? "pointer" : "default" }}
    >
      <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
        <span style={{ flex: "0 0 34px", fontSize: 11, color: dirColor ?? CARD.muted }}>{dir}</span>
        <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, ...clamp2 }} title={insight ?? title}>{title}</span>
      </div>
      {signals != null && <div style={{ marginLeft: 42, marginTop: 4, display: "flex", gap: 5, flexWrap: "wrap" }}>{signals}</div>}
    </div>
  );
}

/** 신호 칩 — 충족=금 강조/미충족=흐림. */
export function SigChip({ on, children }: { on: boolean; children: React.ReactNode }) {
  return (
    <span style={{
      fontSize: 9.5, borderRadius: 5, padding: "0 5px", whiteSpace: "nowrap", lineHeight: "16px",
      border: `1px solid ${on ? "#6a5a2a" : CARD.border}`, color: on ? CARD.gold : CARD.muted, opacity: on ? 1 : 0.5,
    }}>{children}</span>
  );
}

/** 메타 칩(Area/Task 등 작은 라벨). */
export function MetaChip({ children }: { children: React.ReactNode }) {
  return <span style={{ fontSize: 10, border: `1px solid ${CARD.border}`, borderRadius: 5, padding: "1px 6px", color: "#aeb6d6" }}>{children}</span>;
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: 에러 0. (아직 소비처 없음 — 순수 컴포넌트 정의.)

- [ ] **Step 3: Commit**

메시지 본문:
```
feat: 카드 공통 기반 card-shell.tsx(토큰+엘리먼트)

CardShell·CardHead·CardSection·CardRow·SigChip·MetaChip + 색 토큰·2줄 클램프.
두 카드가 이 조각을 조립한다(파편화 방지 단일 출처).
```
add: `src/app/graph/card-shell.tsx`

---

## Task 5: 계보 카드 재작성 (CardShell 조립)

**Files:**
- Modify: `src/app/graph/lineage-card.tsx` (전면 재작성)
- Modify: `src/app/graph/graph3-client.tsx` (cardExtra에 저자·org 추가)

**맥락:** 계보 카드를 CardShell 조립으로 재작성한다. 메타 줄을 저자·출처·기관으로(Area 제거), 관계를 인용·피인용 통합 한 섹션으로, 신호를 제목 아래 고정 열로, 오버플로 2줄 클램프. 더보기 A(점진 확장)·명목 현행 유지. **`onSelectItem`·`onHoverItem` prop은 이미 있으니 시그니처 유지.**

- [ ] **Step 1: Extend cardExtra with author/org (graph3-client.tsx)**

`graph3-client.tsx`의 cardExtra useMemo에 필드 추가. `authorLabel`을 import(`import { authorLabel } from "@/graph/authors-format";`). cardExtra return에 추가:

```typescript
    authorsLabel: authorLabel(selected.firstAuthorName, selected.authorCount),
    org: selected.orgs[0] ?? null,
    venueDisplay: selected.venueShort ?? null,
```

(venueDisplay는 노드의 venueShort를 우선 — 정본 약칭. 없으면 null. venueLabel 헬퍼는 venueYear/note가 필요한데 노드엔 그게 없을 수 있으므로 카드용은 venueShort로 간결히. 만약 노드에 venueYear가 있으면 venueLabel 사용 가능 — query2 G2Node 확인 후 결정.)

- [ ] **Step 2: Extend CardExtra type (lineage-card.tsx)**

`CardExtra` 타입에 추가:

```typescript
  authorsLabel: string | null;  // "제1저자 외 N명"(authors-format)
  org: string | null;           // 대표 기관(orgs[0])
  venueDisplay: string | null;  // 출처 약칭
```

- [ ] **Step 3: Rewrite LineageCard body using CardShell**

`lineage-card.tsx`의 렌더 부분(현 211~382줄)을 CardShell 조립으로 재작성한다. import에 `CardShell, CardHead, CardSection, CardRow, SigChip, MetaChip, CARD`를 `./card-shell`에서 추가. 핵심 구조(기존 데이터 로직 loadAnc/loadDesc/nominal/SignalChecklist 판정은 유지):

```tsx
  return (
    <CardShell stripHue={hue} onClose={onClose}>
      <CardHead
        title={node.title}
        meta={<>{[extra?.authorsLabel, year, extra?.venueDisplay, extra?.org].filter(Boolean).join(" · ")}{extra?.taskLabel && <> <MetaChip>{extra.taskLabel}</MetaChip></>}</>}
      />

      {/* 계량 — 라벨 3열(A안) */}
      {extra && !node.isStub && (
        <CardSection label="계량">
          <div style={{ display: "flex", gap: 16, fontSize: 13 }}>
            <div><div style={{ fontSize: 10, color: CARD.muted }}>피인용</div><div>{extra.citationCount?.toLocaleString() ?? "—"}</div></div>
            <div><div style={{ fontSize: 10, color: CARD.muted }}>영향력</div><div style={{ color: CARD.gold }}>{extra.influentialCitationCount?.toLocaleString() ?? "—"}</div></div>
            <div><div style={{ fontSize: 10, color: CARD.muted }}>서재 연결</div><div>{extra.degree}</div></div>
          </div>
          {/* 자원 줄(레포·HF)은 기존 로직 유지 — 여기 아래에 붙인다(기존 247~300줄 내용 이식). */}
        </CardSection>
      )}

      {/* 관계 통합(B안) — 인용·피인용 한 섹션 */}
      {error ? (
        <CardSection label="관계"><p style={{ opacity: 0.6, color: "#e88", fontSize: 13 }}>계보를 불러오지 못했습니다.</p></CardSection>
      ) : !lineage ? (
        <CardSection label="관계"><p style={{ opacity: 0.5, fontSize: 13 }}>불러오는 중…</p></CardSection>
      ) : (
        <CardSection label="관계" aside={<><span style={{ color: CARD.gold }}>→ Cites {loadAnc.length}</span> <span style={{ color: CARD.teal }}>← Cited by {loadDesc.length}</span></>}>
          {/* Cites(금·→) + Cited by(청록·←) 통합 렌더. 더보기 A: 초기 5, "N개 더" 점진 확장. */}
          {/* 각 행: <CardRow dir="→ '15" dirColor={CARD.gold} title={it.title} insight={it.insight} onClick={()=>onSelectItem?.(it.id)} onHover={(on)=>onHoverItem?.(on?it.id:null)} signals={<SignalChips it={it} />} /> */}
          {/* 명목 섹션은 아래에 기존 접이식 유지. crossCount도 기존 유지. */}
        </CardSection>
      )}

      {/* 행동 줄 — 기존 버튼(허브·위키·수집·내리기) 유지 */}
      <CardSection>{/* actions */}</CardSection>
    </CardShell>
  );
```

**상세 구현 지침(이 태스크의 핵심 — 재작성이라 판단 필요):**
- **관계 통합**: 기존 두 `DirectionSection`(Cites/Cited by) 대신, `loadAnc`(→금)와 `loadDesc`(←청록)를 하나의 목록으로 렌더. 방향 표시는 `dir="→ '15"`(금)·`dir="← '18"`(청록). 정렬 순서는 기존대로(anc 먼저, desc 뒤) 또는 연도순 — 기존 동작 보존 위해 anc→desc 순.
- **신호를 CardRow의 `signals`로**: 기존 `SignalChecklist`가 만들던 3칩(Highly Influential·Methods·Mentions N)을 `<SigChip on={...}>` 3개로. 판정 로직(influential·methodology·mentionCount≥3·sections)은 기존 SignalChecklist(63~90줄)에서 그대로 가져온다. **영문 공식 용어 유지**(Highly Influential·Methods·Mentions).
- **더보기 A**: `useState`로 표시 개수 관리. 초기 5, "N개 더" 클릭 시 +5 또는 전체. 기존 Top5+펼치기를 통합 목록 기준으로.
- **명목·crossCount·자원 줄·행동 버튼**: 기존 코드(320~379줄, 247~300줄) 그대로 이식. 명목은 접이식 유지. 명목 행도 onClick(igniteById)·onHover 유지(직전 태스크에서 배선됨).
- **오버플로**: CardRow가 이미 clamp2 적용. 제목도 CardHead가 clamp2.
- **Area 제거**: 메타 줄에서 areaName 뺌(왼쪽 스트립 hue가 Area 색). areaName은 스트립 title 툴팁으로만 남길 수 있음(CardShell stripHue에 title 추가 검토 — 선택).

- [ ] **Step 4: Typecheck + tests**

Run: `npx tsc --noEmit` → 에러 0.
Run: `npm test` → 그린(카드는 단위 테스트 없음 — 회귀 확인. authors-format·venue-card·query2 테스트 유지).

- [ ] **Step 5: Restart dev + smoke**

dev 재시작(graph3-client·query2 연관). `/graph`에서 계보 모드 논문 클릭 → 카드 확인: ① 메타 줄이 "저자 · 연도 · 출처 · 기관"인가(Area 없음) ② 계량 3열 ③ 관계가 인용·피인용 통합 한 섹션·방향색 ④ 신호가 제목 아래 정렬된 열 ⑤ 긴 제목 2줄 클램프+툴팁 ⑥ 행 클릭 점화·호버 스포트라이트 ⑦ 명목 접이식 ⑧ "N개 더" 동작.

- [ ] **Step 6: Commit**

메시지 본문:
```
feat: 계보 카드 재작성 — CardShell 조립·메타 저자화·관계 통합

메타 줄=저자·연도·출처·기관(Area는 색 스트립). 관계 인용·피인용 통합 한 섹션.
신호 제목 아래 고정 열. 2줄 클램프. 더보기 점진 확장. 명목·자원·행동 유지.
```
add: `src/app/graph/lineage-card.tsx src/app/graph/graph3-client.tsx`

---

## Task 6: 출처 카드 분리 + 재작성 (`venue-card.tsx`)

**Files:**
- Create: `src/app/graph/venue-card.tsx`
- Modify: `src/app/graph/graph3-client.tsx` (인라인 제거 + VenueCard 호출, venueCard nodes에 area 필드 추가)

**맥락:** 출처 카드 인라인 JSX(graph3-client.tsx 2863~3025줄, 상세+간이)를 `venue-card.tsx`로 분리하고 CardShell 조립으로 재작성한다. 분야 구성 막대·대표작 클릭 점화·최초/최신 중립색·오가는 출처(← Cited by/→ Cites). 대표작 클릭은 `igniteById` prop으로.

- [ ] **Step 1: Feed area fields into venueCard nodes (graph3-client.tsx)**

`venueCard` useMemo(907~920줄)의 nodes 매핑에 `myAreaName`·`myAreaHue` 추가:

```typescript
    .map((n) => ({ id: n.id, title: n.title ?? "(제목 없음)", venueSlug: n.venueSlug, venueShort: n.venueShort, t: n.t, citationCount: n.citationCount, myAreaName: n.myAreaName, myAreaHue: n.myAreaHue }));
```

(Task 3에서 VenueCardNode가 이 필드를 요구하므로 필수.)

- [ ] **Step 2: Create venue-card.tsx**

`src/app/graph/venue-card.tsx` 생성. `VenueCard`(상세)·간이 카드를 CardShell 조립으로. 상세 카드 골격:

```tsx
"use client";
import type { VenueCard as VenueCardData } from "@/insights/venue-card";
import { CardShell, CardHead, CardSection, CardRow, CARD } from "./card-shell";

export function VenueDetailCard({ card, kindLabel, onClose, onSelectPaper, onHoverPaper }: {
  card: VenueCardData; kindLabel: string; onClose: () => void;
  onSelectPaper: (id: string) => void; onHoverPaper: (id: string | null) => void;
}) {
  const yr = card.yearMin != null ? (card.yearMax != null && card.yearMax !== card.yearMin ? `${card.yearMin}–${card.yearMax}` : `${card.yearMin}`) : null;
  return (
    <CardShell stripHue={CARD.gold} onClose={onClose}>
      <CardHead kindLabel={`출처 · ${kindLabel}`} title={card.slug} meta={[`${card.count}편`, yr].filter(Boolean).join(" · ")} />

      {/* 분야 구성 막대 */}
      {card.areaBreakdown.length > 0 && (
        <CardSection label="분야 구성" aside={<span style={{ color: CARD.muted }}>{card.count}편</span>}>
          <div style={{ display: "flex", height: 8, borderRadius: 4, overflow: "hidden", margin: "0 0 6px" }}>
            {card.areaBreakdown.map((a) => <span key={a.name} style={{ width: `${a.pct}%`, background: a.hue }} />)}
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", fontSize: 10, color: "#aeb6d6" }}>
            {card.areaBreakdown.map((a) => <span key={a.name}><span style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: a.hue, marginRight: 4 }} />{a.name} {a.pct}%</span>)}
          </div>
        </CardSection>
      )}

      {/* 대표작 — 클릭=점화 */}
      <CardSection label="대표작" aside={<span style={{ color: CARD.muted }}>클릭 → 지도 점화</span>}>
        {card.topPapers.map((p) => (
          <CardRow key={p.id} dir={p.citationCount != null ? "" : ""} title={p.title}
            onClick={() => onSelectPaper(p.id)} onHover={(on) => onHoverPaper(on ? p.id : null)}
            signals={p.citationCount != null ? <span style={{ fontSize: 10, color: CARD.muted }}>{p.citationCount.toLocaleString()} 인용</span> : undefined} />
        ))}
      </CardSection>

      {/* 최초/최신 — 중립색, 클릭=점화 */}
      <CardSection label="시간 경계">
        <div style={{ display: "flex", gap: 16, fontSize: 12 }}>
          <div><div style={{ fontSize: 10, color: CARD.muted }}>최초</div><div style={{ color: CARD.neutral, cursor: "pointer" }} onClick={() => onSelectPaper(card.earliest.id)} title={card.earliest.title}>{card.earliest.title}</div></div>
          <div><div style={{ fontSize: 10, color: CARD.muted }}>최신</div><div style={{ color: CARD.neutral, cursor: "pointer" }} onClick={() => onSelectPaper(card.latest.id)} title={card.latest.title}>{card.latest.title}</div></div>
        </div>
      </CardSection>

      {/* 오가는 출처 — ← Cited by(청록·피인용) / → Cites(금·인용) */}
      {(card.inflow.length > 0 || card.outflow.length > 0) && (
        <CardSection label="오가는 출처">
          {card.inflow.length > 0 && <div style={{ display: "flex", gap: 8, fontSize: 12, padding: "3px 0" }}><span style={{ flex: "0 0 62px", color: CARD.teal, fontSize: 11 }}>← Cited by</span><span style={{ flex: 1, minWidth: 0 }}>{card.inflow.map((f) => `${f.short ?? f.slug ?? "미게재"} ${f.n}`).join(" · ")}</span></div>}
          {card.outflow.length > 0 && <div style={{ display: "flex", gap: 8, fontSize: 12, padding: "3px 0" }}><span style={{ flex: "0 0 62px", color: CARD.gold, fontSize: 11 }}>→ Cites</span><span style={{ flex: 1, minWidth: 0 }}>{card.outflow.map((f) => `${f.short ?? f.slug ?? "미게재"} ${f.n}`).join(" · ")}</span></div>}
        </CardSection>
      )}
    </CardShell>
  );
}
```

간이 카드(minor/unpublished)도 같은 파일에 `VenueSimpleCard` 컴포넌트로. 현재 graph3-client의 venueSimpleCard useMemo가 반환하는 형태(kind·title·count·members·topPapers 등)를 prop으로 받아 CardShell 조립. 대표작은 동일하게 onSelectPaper 클릭 점화. **간이 카드가 반환하는 정확한 타입은 graph3-client의 venueSimpleCard useMemo(923~945줄)를 읽어 맞춘다.**

- [ ] **Step 3: Replace inline JSX in graph3-client.tsx**

graph3-client.tsx의 인라인 출처 카드(2863~2961 상세, 2964~3025 간이)를 제거하고 컴포넌트 호출로 교체:

```tsx
{mode === "venue" && venueCard && (
  <VenueDetailCard card={venueCard} kindLabel={venueKindLabel(venueCardSlug)} onClose={() => setVenueSelKey(null)}
    onSelectPaper={igniteById} onHoverPaper={(id) => { cardHoverRef.current = id; }} />
)}
{mode === "venue" && venueSimpleCard && (
  <VenueSimpleCard card={venueSimpleCard} onClose={() => setVenueSelKey(null)}
    onSelectPaper={igniteById} onHoverPaper={(id) => { cardHoverRef.current = id; }} />
)}
```

`import { VenueDetailCard, VenueSimpleCard } from "./venue-card";` 추가. `venueKindLabel`은 kind(conference/journal/workshop)를 대문자 라벨로 바꾸는 작은 헬퍼 — venue kind를 노드/venueCard에서 얻을 수 있으면 사용, 없으면 상수 "VENUE" 또는 생략(kindLabel optional 처리). **kind 데이터 접근이 불확실하면 kindLabel을 생략하고 "출처"만 표시**(YAGNI — kind 배선은 별도).

- [ ] **Step 4: Typecheck + tests**

Run: `npx tsc --noEmit` → 에러 0.
Run: `npm test` → 그린.

- [ ] **Step 5: Restart dev + smoke**

dev 재시작. venue 모드에서 레인 클릭 → 출처 카드 확인: ① 분야 구성 막대(Area 색·비율) ② 대표작 클릭 → 지도 점화(카메라 고정) ③ 최초/최신 중립색·클릭 점화 ④ 오가는 출처 ← Cited by(청록)/→ Cites(금) ⑤ 긴 제목 클램프 ⑥ 간이 카드(minor/unpublished)도 동일 셸. 계보 카드가 여전히 정상인지 재확인(공통 셸 공유).

- [ ] **Step 6: Commit**

메시지 본문:
```
feat: 출처 카드 분리·재작성 — venue-card.tsx·CardShell 조립

graph3-client 인라인(161줄)을 venue-card.tsx로 분리. 분야 구성 막대·대표작
클릭 지도 점화·최초/최신 중립색·오가는 출처 Cites/Cited by 통일. 간이 카드도 동일 셸.
```
add: `src/app/graph/venue-card.tsx src/app/graph/graph3-client.tsx`

---

## 완료 후

전체 리뷰(subagent-driven-development 최종 리뷰)에서 **용어 통일성**을 반드시 재확인(스펙 절대조건 2): 카드 전반에서 Cites/Cited by·Highly Influential/Methods/Mentions가 일관되게 쓰이고 임의 한글화가 없는지. 그다음 `finishing-a-development-branch`로 마무리(테스트 → 병합). ROADMAP 갱신.

## Self-Review 결과 (계획 작성자 기록)

- **스펙 커버리지**: 9개 결정 매핑 — ①공통기반=Task4, ②시각문법=Task4토큰+5·6조립, ③계보재구성=Task5, ④메타줄=Task1·2·5, ⑤출처재설계=Task3·6, ⑥대표작점화=Task6, ⑦용어통일=Task5·6(영문 유지)+완료후 재확인, ⑧오버플로=Task4 clamp2, ⑨컨테이너=Task4 CardShell. 서버확장=Task2(저자)·3(분야). ✅
- **타입 일관성**: `authorLabel(firstAuthorName, authorCount)` 시그니처가 Task1 정의·Task5 사용 일치. `firstAuthorName`·`authorCount` G2Node 필드가 Task2 정의·Task5 사용 일치. `areaBreakdown` 타입이 Task3 정의·Task6 사용 일치. `VenueCardNode`의 myAreaName·myAreaHue가 Task3 타입·Task6 nodes 매핑 일치. CardShell 컴포넌트명(CardShell·CardHead·CardSection·CardRow·SigChip·MetaChip·CARD·clamp2)이 Task4 정의·Task5·6 사용 일치. ✅
- **Placeholder 스캔**: Task5·6은 재작성이라 일부 구조를 골격+상세 지침으로 제시(완전 코드 대신). 이는 재작성 태스크의 성격상 불가피하나, 각 이식 대상(기존 줄 범위)·판정 로직 출처·최종 동작을 구체 명시해 "적절히 처리" 류 모호성은 제거. 순수 로직 태스크(1·2·3·4)는 완전 코드. venueDisplay/kindLabel 등 데이터 접근 불확실 지점은 "확인 후 결정/YAGNI 생략"으로 판단 기준 명시. ✅
