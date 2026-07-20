# 카드 스포트라이트·클릭 점화 전환 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 계보 전용이던 "카드 항목 호버 → 지도 스포트라이트"를 전 모드로 열고, "카드 항목 클릭 → 그 논문 점화 전환 + 카메라 이동"을 추가한다.

**Architecture:** 최소 침습 뼈대 + 확장 이음매 하나(`fireEdges`). 신규 동작은 호버 공통화·클릭 점화 둘뿐이고 나머지는 기존 기능의 이중화 제거 리팩터. fire shape·역할색·카드 구조는 불변. 상세 근거는 스펙 `docs/superpowers/specs/2026-07-20-card-spotlight-ignite-design.md`.

**Tech Stack:** Next.js 16 (Turbopack), TypeScript strict ESM, React, react-force-graph-2d, Vitest.

---

## 배경 지식 (엔지니어가 알아야 할 것)

이 코드베이스를 처음 보는 사람을 위한 필수 맥락:

- **점화(fire)**: 논문 노드를 선택(`setSelected`)하면 그 논문의 직계 조상/후손(인용 관계)이 활성화돼 지도에 강조되고 계보 카드가 뜨는 상태. `fire`는 `graph3-client.tsx`의 useMemo(1265~1299)로, shape은 `{ anc:Set, desc:Set, ancDepth:Map, descDepth:Map, all:Set, self:string, ancEras:Map, descEras:Map }`. **이 shape·필드명은 이 작업에서 절대 바꾸지 않는다** — 캔버스 렌더 11+곳이 anc/desc 방향성에 의존한다.
- **지도 모드 5종**: `mode: "geneology"|"cluster"|"actor"|"concept"|"venue"`. 계보(geneology)만 점화의 시각 연출(나선·시대 띠)이 있고, 나머지는 배치 축만 다르다.
- **카드 이중구조**: 계보 카드는 별도 컴포넌트 `src/app/graph/lineage-card.tsx`의 `LineageCard`. venue 카드는 `graph3-client.tsx` 안 인라인 JSX. **이 작업은 `LineageCard`만 건드린다. venue 카드는 손대지 않는다.**
- **호버 스포트라이트(이미 구현됨)**: 카드 행에 마우스 올리면 `cardHoverRef.current = id`가 세팅되고, 캔버스가 그 노드를 확대+흰 링으로 강조하고 self↔그 노드 인용 간선을 승격한다. 소비처(nodeCanvasObject 2484~2490, linkCanvasObject 2387~2403)는 **이미 모드-무관**. 콜백 주입(2809)만 계보로 잠겨 있다.
- **파일 편집 제약(프로젝트 관례)**: 소스 일괄 치환에 PowerShell `Get-Content`/`Set-Content` 금지 — Edit 도구 또는 python만 사용. dev·build 동시 실행 금지.
- **테스트 실행**: `npm test` (= `vitest run`). 현재 857 통과. 특정 파일만: `npx vitest run tests/graph/view3.test.ts`.
- **커밋 관례**: `git commit -m` 금지. 대신 `.git/COMMITMSG`에 Write → python으로 첫 바이트가 239(BOM)면 중단 → `git commit -F .git/COMMITMSG` → 메시지 파일 삭제. 트레일러 `Co-Authored-By: Claude Fable 5 <noreply@anthropic.com>` 필수. (아래 각 태스크 커밋 스텝은 이 절차를 따른다. 편의상 커밋 스텝엔 메시지 본문만 명시한다.)

## 파일 구조

| 파일 | 책임 | 이 작업에서 |
|---|---|---|
| `src/graph/view3.ts` | 순수 뷰 로직(배치·계보 사슬) | `fireEdges` 순수함수 추가 |
| `tests/graph/view3.test.ts` | view3 단위 테스트 | `fireEdges` 테스트 추가 |
| `src/app/graph/graph3-client.tsx` | 그래프 캔버스 클라이언트(모든 모드) | `fireEdges` 사용·`centerOnNode`/`igniteById` 추가·게이트 개방·클릭 배선 |
| `src/app/graph/lineage-card.tsx` | 계보 카드 컴포넌트 | `onSelectItem` prop·행 onClick 배선 |

작업 순서는 의존성 순: view3(순수·테스트) → graph3-client 헬퍼 추출 → 카드 배선 → 게이트 개방. 각 태스크는 독립적으로 그린 상태를 유지한다.

---

## Task 1: `fireEdges` 순수함수 — 점화 간선 필터의 단일 출처

**Files:**
- Modify: `src/graph/view3.ts:33` (Link3 타입에 tier 추가), 그리고 파일 끝에 함수 추가
- Test: `tests/graph/view3.test.ts`

**맥락:** 현재 `fire` useMemo(graph3-client.tsx:1270)가 `graph.links.filter((l) => l.type === "cites" && l.tier === "load")`로 점화 간선을 고른다. 이 필터 표현식을 `view3.ts`의 이름 있는 순수함수로 뽑아 단일 출처로 만든다. 미래에 저자/기관 관계가 링크로 물리화되면 이 함수만 넓히면 되는 이음매다. **주의:** view3.ts의 로컬 타입 `Link3`(33행)는 현재 `{ source, target, type, directed? }`뿐이라 `tier`가 없다. `fireEdges`가 `tier`를 읽으려면 optional `tier?`를 추가해야 한다. 이 필드는 optional이라 기존 `lineageChain`/`fireLinkKind` 등 다른 소비처에 영향이 없다.

- [ ] **Step 1: Write the failing test**

`tests/graph/view3.test.ts` 파일 끝에 다음을 추가한다:

```typescript
import { fireEdges } from "@/graph/view3";

describe("fireEdges — 점화 간선 필터의 단일 출처", () => {
  const links = [
    { source: "A", target: "B", type: "cites", tier: "load", directed: true },
    { source: "B", target: "C", type: "cites", tier: "nominal", directed: true }, // 명목 제외
    { source: "C", target: "D", type: "cites", directed: true }, // tier 없음 → 제외
    { source: "X", target: "Y", type: "semantic", directed: false }, // 비인용 제외
    { source: "Y", target: "Z", type: "concept", directed: true }, // 비인용 제외
  ];

  it("load 인용만 통과시킨다", () => {
    const out = fireEdges(links as any);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ source: "A", target: "B", tier: "load" });
  });

  it("명목·tier없음·semantic·concept은 모두 제외", () => {
    const out = fireEdges(links as any);
    const kinds = out.map((l) => `${l.type}:${(l as any).tier ?? "none"}`);
    expect(kinds).toEqual(["cites:load"]);
  });

  it("빈 배열은 빈 배열", () => {
    expect(fireEdges([])).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/graph/view3.test.ts`
Expected: FAIL — `fireEdges is not exported` / `is not a function`.

- [ ] **Step 3: Modify Link3 type to include tier**

`src/graph/view3.ts:33`의 Link3 타입을 수정한다. 현재:

```typescript
type Link3 = { source: string; target: string; type: string; directed?: boolean };
```

다음으로 교체:

```typescript
type Link3 = { source: string; target: string; type: string; directed?: boolean; tier?: "load" | "nominal" };
```

- [ ] **Step 4: Add fireEdges function**

`src/graph/view3.ts` 파일 **끝**에 다음을 추가한다:

```typescript
/** 점화 사슬이 타는 간선 집합의 단일 출처. 현재는 load cites 뿐.
 * 미래에 저자/기관 관계가 링크로 물리화되면 여기 필터를 넓힌다 — 단 그때는 lineageChain 내부도
 * 여전히 cites/directed를 필터하므로(view3.ts lineageChain) 그 분기도 함께 일반화해야 한다.
 * 지금은 만들지 않는다(YAGNI). 이 함수는 "필터의 이름"을 뽑아 이중화를 막을 뿐. */
export function fireEdges(links: Link3[]): Link3[] {
  return links.filter((l) => l.type === "cites" && l.tier === "load");
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run tests/graph/view3.test.ts`
Expected: PASS — fireEdges 3개 케이스 + 기존 lineageChain/fireLinkKind/laneHue/tickLevels 테스트 전부 그린.

- [ ] **Step 6: Wire fireEdges into fire useMemo**

`src/app/graph/graph3-client.tsx`에서 `fireEdges`를 import에 추가한다. view3에서 오는 import 라인을 찾아 `fireEdges`를 넣는다(예: `import { lineageChain, fireLinkKind, ... } from "@/graph/view3";`에 `fireEdges` 추가). 그다음 1270행을 교체한다. 현재:

```typescript
    const loadLinks = graph.links.filter((l) => l.type === "cites" && l.tier === "load");
```

다음으로 교체:

```typescript
    const loadLinks = fireEdges(graph.links);
```

- [ ] **Step 7: Run full test suite + typecheck**

Run: `npx tsc --noEmit`
Expected: 에러 0.

Run: `npm test`
Expected: 858 passed (기존 857 + fireEdges 3케이스가 든 describe... 실제 테스트 수 증가). 모두 그린.

- [ ] **Step 8: Verify no visual regression**

dev 서버가 떠 있으면 `/graph`에서 아무 논문 노드나 클릭해 점화한다. 조상/후손 강조(금/청 나선·시대 띠)가 이전과 동일하게 나타나는지 육안 확인. `fireEdges`는 필터 결과가 동일하므로 변화가 없어야 한다.

- [ ] **Step 9: Commit**

커밋 메시지 본문:
```
refactor: 점화 간선 필터를 fireEdges 순수함수로 추출

fire useMemo의 cites/load 필터를 view3.fireEdges로 단일화(이중화 방지 이음매).
반환 결과 동일 — 시각 회귀 없음. 미래 관계 확장의 명명된 진입점.
```
`git add src/graph/view3.ts tests/graph/view3.test.ts src/app/graph/graph3-client.tsx`

---

## Task 2: `centerOnNode` — 카메라 이동의 단일 출처 추출

**Files:**
- Modify: `src/app/graph/graph3-client.tsx:1360-1385` (focus useEffect), 그리고 그 위에 useCallback 추가

**맥락:** 카드 클릭 점화 전환(Task 3)이 노드로 카메라를 이동시켜야 한다. 그 로직(좌표 폴링 + `centerAt`/`zoom`)은 이미 focus 딥링크 useEffect(1372~1383)에 있다. 이걸 그대로 카드 클릭에서도 재현하면 이중화(같은 산식 두 곳 — 프로젝트가 경계하는 함정)다. 그래서 "좌표 대기 + centerAt/zoom" 부분만 `centerOnNode` useCallback으로 추출하고, focus useEffect가 그것을 호출하게 한다. `arrive`/`fallIn`/`setSelected`/`focusFiredRef` 같은 focus 전용 부수효과는 useEffect에 남긴다(추출 경계를 좁게).

`useCallback`은 이미 이 파일에서 import돼 있을 것이다(React 훅). 아니라면 import에 추가한다.

- [ ] **Step 1: Add centerOnNode useCallback**

`src/app/graph/graph3-client.tsx`에서 focus useEffect(1360행 `useEffect(() => {`) **바로 위**에 다음 useCallback을 추가한다. `fgRef`는 이 스코프에 이미 존재한다.

```typescript
  // 카메라 이동의 단일 출처(§단일 출처): 노드 좌표가 잡히는 순간 centerAt+zoom.
  // 시뮬 수렴 전엔 node.x/y가 미확정이라 200ms×10 폴링(focus 딥링크의 기존 관례).
  // 반환값은 정리 함수(호출측이 unmount 시 clearInterval 가능) — useEffect에서 그대로 return.
  const centerOnNode = useCallback((node: { id: string; x?: number; y?: number }) => {
    let attempts = 0;
    const poll = setInterval(() => {
      attempts++;
      if (node.x != null && node.y != null) {
        clearInterval(poll);
        fgRef.current?.centerAt(node.x, node.y, 800);
        fgRef.current?.zoom(1.5, 800);
      } else if (attempts >= 10) {
        clearInterval(poll); // 2s 초과 — 조용히 포기(centerAt 없이)
      }
    }, 200);
    return () => clearInterval(poll);
  }, []);
```

- [ ] **Step 2: Replace focus useEffect polling block with centerOnNode call**

focus useEffect 안에서 폴링 블록(1371~1384행 근처, 주석 "좌표 대기 폴"부터 `return () => clearInterval(poll);`까지)을 `centerOnNode` 호출로 대체한다. 현재:

```typescript
    setSelected(node); // 계보 카드 즉시 표시(좌표 대기 없이)
    // 좌표 대기 폴: 시뮬 수렴 후 node.x/y가 채워지면 centerAt 실행
    let attempts = 0;
    const maxAttempts = 10; // 200ms × 10 = 최대 2s
    const poll = setInterval(() => {
      attempts++;
      if (node.x != null && node.y != null) {
        clearInterval(poll);
        fgRef.current?.centerAt(node.x, node.y, 800);
        fgRef.current?.zoom(1.5, 800);
      } else if (attempts >= maxAttempts) {
        clearInterval(poll); // 2s 초과 — 조용히 포기(centerAt 없이 카드만 표시된 상태)
      }
    }, 200);
    return () => clearInterval(poll);
  }, [fgReady, initialFocusId, graph]);
```

다음으로 교체:

```typescript
    setSelected(node); // 계보 카드 즉시 표시(좌표 대기 없이)
    return centerOnNode(node); // 좌표 대기 후 centerAt+zoom(단일 출처) — 정리 함수 그대로 반환
  }, [fgReady, initialFocusId, graph, centerOnNode]);
```

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit`
Expected: 에러 0.

- [ ] **Step 4: Run full test suite**

Run: `npm test`
Expected: 이전과 동일 그린(테스트 수 불변 — 이건 순수 리팩터).

- [ ] **Step 5: Verify focus deeplink still works**

dev 서버에서 `/graph?focus=<유효한 논문 id>`로 진입한다. (유효 id 하나 얻기: `/library`에서 논문 하나 열면 URL에 id가 있음, 또는 그래프에서 노드 클릭 후 개발자도구로 확인.) 진입 시 그 논문이 점화되고 화면 중앙으로 800ms 이동하는지 확인. `?arrive=1`을 붙이면 낙하 연출도 이전과 동일한지 확인.

- [ ] **Step 6: Commit**

커밋 메시지 본문:
```
refactor: 카메라 이동을 centerOnNode 헬퍼로 추출

focus 딥링크의 좌표 폴링+centerAt/zoom을 단일 출처로. 카드 클릭 점화(다음)가
같은 산식을 재현하지 않도록. arrive/fallIn 부수효과는 useEffect에 잔류.
```
`git add src/app/graph/graph3-client.tsx`

---

## Task 3: `igniteById` + 카드 행 클릭 배선 — 클릭 점화 전환

**Files:**
- Modify: `src/app/graph/graph3-client.tsx` (centerOnNode 아래 igniteById 추가, LineageCard 호출부 2809 근처)
- Modify: `src/app/graph/lineage-card.tsx` (RelationRow·DirectionSection·LineageCard·명목 섹션에 onSelectItem 배선)

**맥락:** 노드 클릭이 하는 일(`setSelected` + `setVenueSelKey(null)`)을 카드 행 클릭이 재사용하게 만든다. 여기에 `centerOnNode`(Task 2)를 얹어 카메라도 그 논문으로 이동시킨다. 단일 진입점 `igniteById(id)`를 만들어 노드 클릭·카드 클릭이 같은 경로를 타게 한다.

**참고 — 노드 클릭의 기존 불변식(graph3-client.tsx:2611~2613):** `if (selected?.id === n.id) { setSelected(null); return; }` 토글 후 `setSelected(n); setVenueSelKey(null);`. `igniteById`는 이 중 setSelected+setVenueSelKey를 재현한다(토글은 카드 클릭엔 불필요 — 다른 논문으로 전환이 목적).

- [ ] **Step 1: Add igniteById useCallback**

`src/app/graph/graph3-client.tsx`에서 `centerOnNode` useCallback **바로 아래**에 추가한다. `graph`, `setSelected`, `setVenueSelKey`, `G2Node`는 이 스코프에 이미 존재한다.

```typescript
  // 점화의 단일 진입점(§단일 출처): id로 노드를 찾아 노드 클릭과 동일 시멘틱으로 점화 + 카메라 이동.
  // 카드 행 클릭이 이걸 호출한다. 노드 미발견(예: 카드에만 있고 지도엔 없는 경우)이면 무동작.
  const igniteById = useCallback((id: string) => {
    const n = (graph.nodes as (G2Node & { x?: number; y?: number })[]).find((x) => x.id === id);
    if (!n) return;
    setSelected(n);
    setVenueSelKey(null); // onNodeClick(2613)·venue 레인 선택(2661)과 동일한 상호배타 불변식
    centerOnNode(n);
  }, [graph, centerOnNode]);
```

- [ ] **Step 2: Add onSelectItem to RelationRow**

`src/app/graph/lineage-card.tsx`의 `RelationRow`(94행)를 수정한다. 현재:

```typescript
function RelationRow({ it, color, dir, onHover }: { it: Item; color: string; dir: "cites" | "citedBy"; onHover?: (id: string | null) => void }) {
  const y = yearOf(it.publicationDate);
  return (
    <li
      style={{ listStyle: "none", padding: "6px 0", borderTop: "1px solid rgba(30,37,64,0.55)", cursor: onHover ? "default" : undefined }}
      onMouseEnter={onHover ? () => onHover(it.id) : undefined}
      onMouseLeave={onHover ? () => onHover(null) : undefined}
    >
```

다음으로 교체(시그니처에 `onSelectItem` 추가, `<li>`에 onClick + cursor pointer):

```typescript
function RelationRow({ it, color, dir, onHover, onSelectItem }: { it: Item; color: string; dir: "cites" | "citedBy"; onHover?: (id: string | null) => void; onSelectItem?: (id: string) => void }) {
  const y = yearOf(it.publicationDate);
  return (
    <li
      style={{ listStyle: "none", padding: "6px 0", borderTop: "1px solid rgba(30,37,64,0.55)", cursor: onSelectItem ? "pointer" : onHover ? "default" : undefined }}
      onClick={onSelectItem ? () => onSelectItem(it.id) : undefined}
      onMouseEnter={onHover ? () => onHover(it.id) : undefined}
      onMouseLeave={onHover ? () => onHover(null) : undefined}
    >
```

- [ ] **Step 3: Thread onSelectItem through DirectionSection**

`src/app/graph/lineage-card.tsx`의 `DirectionSection`(115~117행)을 수정한다. 현재:

```typescript
function DirectionSection({
  en, ko, caption, color, items, dir, onHover,
}: { en: string; ko: string; caption: string; color: string; items: Item[]; dir: "cites" | "citedBy"; onHover?: (id: string | null) => void }) {
```

다음으로 교체(시그니처에 onSelectItem 추가):

```typescript
function DirectionSection({
  en, ko, caption, color, items, dir, onHover, onSelectItem,
}: { en: string; ko: string; caption: string; color: string; items: Item[]; dir: "cites" | "citedBy"; onHover?: (id: string | null) => void; onSelectItem?: (id: string) => void }) {
```

그리고 같은 함수 내부의 RelationRow 렌더(134행)를 수정한다. 현재:

```typescript
          {shown.map((it) => <RelationRow key={it.id} it={it} color={color} dir={dir} onHover={onHover} />)}
```

다음으로 교체:

```typescript
          {shown.map((it) => <RelationRow key={it.id} it={it} color={color} dir={dir} onHover={onHover} onSelectItem={onSelectItem} />)}
```

- [ ] **Step 4: Add onSelectItem prop to LineageCard**

`src/app/graph/lineage-card.tsx`의 `LineageCard` 시그니처(149~167행)를 수정한다. `onHoverItem` prop 선언 바로 아래에 `onSelectItem`을 추가한다. 현재:

```typescript
export function LineageCard({
  node,
  extra,
  onClose,
  onHoverItem,
  onCollect,
  onShelve,
}: {
  // E-3 §1.10: lane 철거 — 카드는 id·title·hue·kind만 소비.
  node: { id: string; title: string; hue?: string | null; isStub?: boolean } | null;
  extra?: CardExtra | null;
  onClose: () => void;
  /** 카드 행 호버 → 지도 스포트라이트(부모가 그 노드·간선 강조, 07-17). 미지원(비계보 모드)이면 무동작. */
  onHoverItem?: (id: string | null) => void;
```

다음으로 교체(구조분해에 `onSelectItem` 추가, 타입에 선언 추가):

```typescript
export function LineageCard({
  node,
  extra,
  onClose,
  onHoverItem,
  onSelectItem,
  onCollect,
  onShelve,
}: {
  // E-3 §1.10: lane 철거 — 카드는 id·title·hue·kind만 소비.
  node: { id: string; title: string; hue?: string | null; isStub?: boolean } | null;
  extra?: CardExtra | null;
  onClose: () => void;
  /** 카드 행 호버 → 지도 스포트라이트(부모가 그 노드·간선 강조, 07-17). 미지원(비계보 모드)이면 무동작. */
  onHoverItem?: (id: string | null) => void;
  /** 카드 행 클릭 → 그 논문으로 점화 전환 + 카메라 이동(부모가 igniteById 주입, 07-20). */
  onSelectItem?: (id: string) => void;
```

- [ ] **Step 5: Pass onSelectItem to both DirectionSection calls**

`src/app/graph/lineage-card.tsx`의 관계 섹션(307~314행) 두 DirectionSection 호출에 `onSelectItem={onSelectItem}`를 추가한다. 현재:

```typescript
          <DirectionSection
            en="→ Cites" ko="이 논문이 인용" color={GOLD} items={loadAnc} dir="cites" onHover={onHoverItem}
            caption="신호 = 이 논문이 아래 논문을 어떻게 썼나 · Mentions = 이 논문 본문 언급 수"
          />
          <DirectionSection
            en="← Cited by" ko="이 논문을 인용" color={TEAL} items={loadDesc} dir="citedBy" onHover={onHoverItem}
            caption="신호 = 아래 논문이 이 논문을 어떻게 썼나 · Mentions = 그쪽 본문 언급 수"
          />
```

다음으로 교체:

```typescript
          <DirectionSection
            en="→ Cites" ko="이 논문이 인용" color={GOLD} items={loadAnc} dir="cites" onHover={onHoverItem} onSelectItem={onSelectItem}
            caption="신호 = 이 논문이 아래 논문을 어떻게 썼나 · Mentions = 이 논문 본문 언급 수"
          />
          <DirectionSection
            en="← Cited by" ko="이 논문을 인용" color={TEAL} items={loadDesc} dir="citedBy" onHover={onHoverItem} onSelectItem={onSelectItem}
            caption="신호 = 아래 논문이 이 논문을 어떻게 썼나 · Mentions = 그쪽 본문 언급 수"
          />
```

- [ ] **Step 6: Wire onSelectItem into nominal section**

명목 인용 섹션(328~334행)의 `<li>`에도 클릭을 배선한다(호버와 동형으로 일관되게). 현재:

```typescript
                    <li
                      key={it.id}
                      style={{ listStyle: "none", padding: "4px 0", borderTop: "1px solid rgba(30,37,64,0.45)", fontSize: 11 }}
                      onMouseEnter={onHoverItem ? () => onHoverItem(it.id) : undefined}
                      onMouseLeave={onHoverItem ? () => onHoverItem(null) : undefined}
                    >
```

다음으로 교체:

```typescript
                    <li
                      key={it.id}
                      style={{ listStyle: "none", padding: "4px 0", borderTop: "1px solid rgba(30,37,64,0.45)", fontSize: 11, cursor: onSelectItem ? "pointer" : undefined }}
                      onClick={onSelectItem ? () => onSelectItem(it.id) : undefined}
                      onMouseEnter={onHoverItem ? () => onHoverItem(it.id) : undefined}
                      onMouseLeave={onHoverItem ? () => onHoverItem(null) : undefined}
                    >
```

- [ ] **Step 7: Inject igniteById into LineageCard call**

`src/app/graph/graph3-client.tsx`의 LineageCard 호출부(2807~2809 근처)에 `onSelectItem`을 추가한다. 현재:

```typescript
        onClose={() => setSelected(null)}
        // 카드 호버 스포트라이트(07-17): 행 호버 → 지도 강조. 계보 모드에서만(비계보는 점화 표현 없음).
        onHoverItem={mode === "geneology" ? (id) => { cardHoverRef.current = id; } : undefined}
```

다음으로 교체(onSelectItem 추가 — 호버 게이트는 Task 4에서 연다, 여기선 아직 그대로):

```typescript
        onClose={() => setSelected(null)}
        // 카드 호버 스포트라이트(07-17): 행 호버 → 지도 강조. 계보 모드에서만(비계보는 점화 표현 없음).
        onHoverItem={mode === "geneology" ? (id) => { cardHoverRef.current = id; } : undefined}
        // 카드 행 클릭(07-20): 그 논문으로 점화 전환 + 카메라 이동(단일 진입점 igniteById).
        onSelectItem={igniteById}
```

- [ ] **Step 8: Typecheck**

Run: `npx tsc --noEmit`
Expected: 에러 0.

- [ ] **Step 9: Run full test suite**

Run: `npm test`
Expected: Task 1 이후와 동일 그린(카드 UI는 단위 테스트 없음 — 회귀만 확인).

- [ ] **Step 10: Manual smoke test**

dev 서버 `/graph`(계보 모드)에서: ① 논문 노드 클릭해 점화 → 계보 카드 표시. ② 카드의 "Cites" 또는 "Cited by" 섹션에서 논문 행을 **클릭**. 기대: 그 논문으로 점화가 전환되고(카드 내용이 그 논문으로 바뀜) 카메라가 그 논문으로 800ms 이동. ③ 커서가 행 위에서 pointer인지 확인. ④ 명목 섹션 펼쳐 명목 행 클릭도 동일 동작 확인.

- [ ] **Step 11: Commit**

커밋 메시지 본문:
```
feat: 계보 카드 항목 클릭 → 그 논문으로 점화 전환 + 카메라 이동

RelationRow·명목 섹션에 onClick 배선, igniteById 단일 진입점(노드 클릭과 동일
시멘틱 + centerOnNode). 인용 사슬을 걸어 들어가는 탐색.
```
`git add src/app/graph/graph3-client.tsx src/app/graph/lineage-card.tsx`

---

## Task 4: 호버 게이트 개방 — 전 모드 카드 호버 스포트라이트

**Files:**
- Modify: `src/app/graph/graph3-client.tsx:2809` (onHoverItem 게이트)

**맥락:** 스펙의 핵심 요청. `onHoverItem` 콜백 주입을 `mode === "geneology"` 조건으로 잠근 게이트를 열어 전 모드에서 카드 호버가 작동하게 한다. 소비처(노드 확대+링, 간선 승격)는 이미 모드-무관이라 이 한 줄이면 된다. **확정된 동작:** 비계보 모드는 노드 강조만 나타나고 간선 승격은 인용 쌍(cites/load)에서만 자연 발동한다 — 별도 게이팅 코드 없이 데이터가 그렇게 만든다.

- [ ] **Step 1: Open the hover gate**

`src/app/graph/graph3-client.tsx:2808~2809`을 수정한다. 현재:

```typescript
        // 카드 호버 스포트라이트(07-17): 행 호버 → 지도 강조. 계보 모드에서만(비계보는 점화 표현 없음).
        onHoverItem={mode === "geneology" ? (id) => { cardHoverRef.current = id; } : undefined}
```

다음으로 교체:

```typescript
        // 카드 호버 스포트라이트(07-17, 07-20 전 모드 개방): 행 호버 → 지도 그 노드 강조(확대+흰 링).
        //   소비처(nodeCanvasObject·linkCanvasObject)는 모드-무관. 비계보 모드는 노드 강조만 —
        //   간선 승격은 self↔spot 사이 cites/load 간선이 있을 때만 자연 발동(별도 게이팅 불요).
        onHoverItem={(id) => { cardHoverRef.current = id; }}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: 에러 0.

- [ ] **Step 3: Run full test suite**

Run: `npm test`
Expected: 그린(변화 없음 — UI 콜백 배선).

- [ ] **Step 4: Manual smoke test — 비계보 모드**

dev 서버에서 모드를 "행위자"(actor)로 전환하고 논문 노드를 클릭해 카드를 연다. 카드의 관계 섹션 행에 마우스를 올린다. 기대: 지도에서 그 논문 노드가 확대되고 흰 링으로 강조된다(노드 강조). 간선은 인용 쌍이 마침 존재하면 승격되고 아니면 강조 없음 — 이게 확정된 동작. "개념"·"군집" 모드에서도 동일 확인. 계보 모드가 여전히 이전처럼 작동하는지도 재확인(간선 승격 포함).

- [ ] **Step 5: Commit**

커밋 메시지 본문:
```
feat: 카드 호버 스포트라이트를 전 모드로 개방

mode===geneology 게이트 제거. 소비처는 이미 모드-무관이라 콜백 주입만 열면 됨.
비계보 모드는 노드 강조만(간선 승격은 인용 쌍에서만 자연 발동).
```
`git add src/app/graph/graph3-client.tsx`

---

## 완료 후

모든 태스크 완료 후 `superpowers:finishing-a-development-branch`로 마무리(테스트 검증 → 병합/PR 선택). ROADMAP 갱신은 마무리 시 함께.

## Self-Review 결과 (계획 작성자 기록)

- **스펙 커버리지:** 스펙의 변경 5개 중 "호버 게이트 개방"은 Task 4, "centerOnNode"는 Task 2, "igniteById"는 Task 3, "fireEdges"는 Task 1, "LineageCard onSelectItem 배선"은 Task 3에 매핑. 비목표(venue 배선·간선 승격 게이팅·관계 추상화)는 명시적으로 제외 — 태스크 없음이 맞다. ✅
- **타입 일관성:** `onSelectItem?: (id: string) => void` 시그니처가 RelationRow(Task3-S2)·DirectionSection(S3)·LineageCard(S4)·주입부(S7)에서 일치. `centerOnNode`/`igniteById` 파라미터 타입이 Task 2·3에서 일치. `fireEdges(links: Link3[]): Link3[]`가 Task1 정의·사용에서 일치. ✅
- **Placeholder 스캔:** 모든 코드 스텝에 실제 코드 포함, "적절히 처리" 류 없음. dev 스모크 테스트는 UI 특성상 수동이며 구체 절차 명시. ✅
