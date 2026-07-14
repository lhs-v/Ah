# 그래프 적응형 힘 레이아웃 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 밀집된 force-directed 그래프를 읽기 쉽게 만든다 — d3-force의 4개 힘(charge 반발·link distance·collide 충돌·center 인력)을 노드 수·엣지 유사도에 반응하는 적응형 공식으로 설정. 데이터가 늘면 자동 재계산(버튼·LLM 불필요).

**Architecture:** 힘 파라미터 계산을 순수 함수 `forceConfig(nodeCount)`(노드 수 기반 charge/center/collide 상수)와 `linkDistance(weight, type)`(유사도 반비례 엣지 길이)로 분리해 유닛 테스트. `GraphClient`가 `ForceGraph2D`에 ref를 걸고 `useEffect`에서 graph 데이터로 힘을 계산·적용(`d3Force('charge'|'link'|'collide'|'center', ...)`). 노드 반지름 계산은 렌더와 collide가 공유하도록 공용 함수 `nodeRadius(degree)`로 추출(DRY).

**Tech Stack:** Next.js 16 App Router, TypeScript ESM, react-force-graph-2d(내부 d3-force-3d), d3-force 힘 팩토리(라이브러리에 번들됨), Vitest.

**참고 — 현재 상태:** /graph에 17노드·34 semantic 엣지. 유명 논문이 유사도 0.6+로 top-5까지 서로 연결돼 "거의 완전그래프"에 가까워 뭉침. 기본 d3 힘(charge -30, link distance 30, collide 없음)이라 겹침. 이 계획은 데이터 시각화 표준(반발↑·거리 가변·충돌 반경·중심 인력↓)을 적용한다.

**핵심 참고 API(react-force-graph-2d):**
- ref 메서드 `d3Force(forceName, forceInstance?)` — d3 힘을 설정/조회. 예: `fg.d3Force("charge").strength(-120)`.
- 내부적으로 d3-force-3d를 쓰며 `forceManyBody`/`forceLink`/`forceCollide`/`forceCenter`가 기본 등록돼 있다. 기존 힘은 `.strength()`/`.distance()`/`.radius()`로 조정하고, 없는 힘(collide)은 새로 만들어 `d3Force("collide", forceCollide(...))`로 등록한다.
- `forceCollide`는 `d3-force`에서 import. react-force-graph가 `d3-force-3d`를 쓰므로 collide도 거기서 가져와야 3D 좌표(z)와 호환된다 — **import 경로는 `d3-force-3d`**. (2D 그래프도 내부 시뮬레이션은 3d 엔진 위에서 도는 구현.)

---

## File Structure

- **Create** `src/graph/force-config.ts` — 순수 함수 2개: `forceConfig(nodeCount)` → `{ charge, centerStrength, collidePadding }`; `linkDistance(weight, type)` → number. 그리고 `nodeRadius(degree)` → number(렌더·collide 공용). 라이브러리 비의존(순수 계산).
- **Modify** `src/app/graph/graph-client.tsx` — ForceGraph2D에 ref + useEffect로 힘 적용; 노드 반지름을 `nodeRadius`로 통일.
- **Test** `tests/graph/force-config.test.ts`.

---

## Task 1: 적응형 힘 계산 순수 함수

**Files:**
- Create: `src/graph/force-config.ts`
- Test: `tests/graph/force-config.test.ts`

**설계 근거:**
- `nodeRadius(degree)` = `4 + Math.sqrt(degree) * 2.5` — Task(그래프 시각 인코딩)에서 이미 쓰던 반지름 공식을 함수로 추출. 렌더와 collide가 공유해야 겹침 방지가 정확.
- `forceConfig(n)`:
  - `charge` = `-30 * (1 + Math.sqrt(n))`로 노드 많을수록 반발 강화. 하한(가장 약한 반발)은 -30, 상한(가장 강한) -400으로 클램프.
  - `centerStrength` = 노드 많을수록 약하게(퍼짐). `Math.max(0.02, 0.15 - n * 0.002)` — 소규모엔 0.15, 커지면 0.02로 수렴.
  - `collidePadding` = 노드 반지름에 더할 여백(고정 4px).
- `linkDistance(weight, type)`:
  - semantic: weight(0~100=유사도×100)가 클수록(=유사할수록) 짧게. `140 - weight`로 역매핑 → 유사도 1.0(weight 100)이면 40, 유사도 0.6(weight 60)이면 80. 하한 30 클램프.
  - citation/wiki: 고정 60(유사도 개념이 아니므로 중간 길이).

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/graph/force-config.test.ts`:

```ts
import { describe, it, expect } from "vitest";
import { nodeRadius, forceConfig, linkDistance } from "@/graph/force-config";

describe("nodeRadius", () => {
  it("degree 0은 최소 반지름 4", () => {
    expect(nodeRadius(0)).toBe(4);
  });
  it("degree가 클수록 반지름이 커진다(sqrt 스케일)", () => {
    expect(nodeRadius(4)).toBeCloseTo(4 + 2 * 2.5); // 9
    expect(nodeRadius(9)).toBeGreaterThan(nodeRadius(4));
  });
});

describe("forceConfig", () => {
  it("노드가 많을수록 반발(charge)이 강해진다(더 음수)", () => {
    expect(forceConfig(50).charge).toBeLessThan(forceConfig(5).charge);
  });
  it("charge는 -30 ~ -400 사이로 클램프된다", () => {
    expect(forceConfig(1).charge).toBeLessThanOrEqual(-30);
    expect(forceConfig(1).charge).toBeGreaterThanOrEqual(-400);
    expect(forceConfig(100000).charge).toBeGreaterThanOrEqual(-400);
  });
  it("노드가 많을수록 중심 인력이 약해진다(더 퍼짐)", () => {
    expect(forceConfig(100).centerStrength).toBeLessThan(forceConfig(5).centerStrength);
    expect(forceConfig(100000).centerStrength).toBeGreaterThanOrEqual(0.02);
  });
  it("collidePadding은 양수 상수", () => {
    expect(forceConfig(10).collidePadding).toBeGreaterThan(0);
  });
});

describe("linkDistance", () => {
  it("semantic: 유사도(weight)가 높을수록 거리가 짧다", () => {
    expect(linkDistance(100, "semantic")).toBeLessThan(linkDistance(60, "semantic"));
  });
  it("semantic 거리는 최소 30", () => {
    expect(linkDistance(100, "semantic")).toBeGreaterThanOrEqual(30);
    expect(linkDistance(200, "semantic")).toBeGreaterThanOrEqual(30); // 이상치도 클램프
  });
  it("citation/wiki는 고정 거리", () => {
    expect(linkDistance(1, "citation")).toBe(linkDistance(99, "citation"));
    expect(linkDistance(5, "wiki")).toBe(linkDistance(1, "wiki"));
  });
});
```

- [ ] **Step 2: 실패 확인**

Run: `cd C:/Claude/Ah && npx vitest run tests/graph/force-config.test.ts`
Expected: FAIL ("Cannot find module '@/graph/force-config'").

- [ ] **Step 3: 구현**

`src/graph/force-config.ts`:

```ts
/** 노드 반지름 — 렌더와 collide 힘이 공유한다(degree=연결도 기반, sqrt 스케일). */
export function nodeRadius(degree: number): number {
  return 4 + Math.sqrt(Math.max(0, degree)) * 2.5;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * 노드 수에 적응하는 힘 상수.
 * - charge: 반발력. 노드 많을수록 강한 음수(더 밀어냄), [-400,-30] 클램프.
 * - centerStrength: 중심 인력. 노드 많을수록 약하게(퍼짐), 하한 0.02.
 * - collidePadding: 노드 반지름에 더할 여백(겹침 방지).
 */
export function forceConfig(nodeCount: number): {
  charge: number;
  centerStrength: number;
  collidePadding: number;
} {
  const n = Math.max(1, nodeCount);
  return {
    charge: clamp(-30 * (1 + Math.sqrt(n)), -400, -30),
    centerStrength: Math.max(0.02, 0.15 - n * 0.002),
    collidePadding: 4,
  };
}

/**
 * 엣지 이상 길이. semantic은 유사도(weight=유사도×100) 반비례 — 유사할수록 가깝게.
 * citation/wiki는 유사도 개념이 아니라 고정 중간 길이.
 */
export function linkDistance(weight: number, type: string): number {
  if (type === "semantic") return clamp(140 - weight, 30, 140);
  return 60;
}
```

- [ ] **Step 4: 통과 확인**

Run: `cd C:/Claude/Ah && npx vitest run tests/graph/force-config.test.ts && npx tsc --noEmit`
Expected: PASS (모든 테스트), tsc clean.

- [ ] **Step 5: Commit**

```bash
cd C:/Claude/Ah && git add src/graph/force-config.ts tests/graph/force-config.test.ts && git commit -m "feat: 그래프 적응형 힘 계산 순수 함수 forceConfig/linkDistance/nodeRadius"
```

---

## Task 2: GraphClient에 적응형 힘 적용

**Files:**
- Modify: `src/app/graph/graph-client.tsx`

**참고:** 이 태스크는 유닛 테스트가 없다(canvas/시뮬레이션 렌더는 유닛 테스트 대상 아님 — Task 1의 순수 함수가 계산 로직을 검증한다). tsc + 프로덕션 빌드 + 개발 서버 육안 확인으로 검증.

**현재 graph-client.tsx의 관련 부분:**
- `import { useMemo, useState } from "react";` — `useRef`, `useEffect` 추가 필요.
- `ForceGraph2D`는 `dynamic(() => import("react-force-graph-2d"), { ssr: false }) as any`.
- 노드 렌더의 반지름이 `const r = 4 + Math.sqrt(n.degree ?? 0) * 2.5;`로 두 곳(nodeCanvasObject, nodePointerAreaPaint)에 중복돼 있음 → `nodeRadius`로 교체.

- [ ] **Step 1: import 추가**

`src/app/graph/graph-client.tsx` 상단 import를 수정한다.

`import { useMemo, useState } from "react";` 를
```ts
import { useMemo, useState, useRef, useEffect } from "react";
```
로 바꾸고, 아래 두 import를 추가한다(파일 상단 import 블록):
```ts
import { forceCollide } from "d3-force-3d";
import { forceConfig, linkDistance, nodeRadius } from "@/graph/force-config";
```

- [ ] **Step 2: ForceGraph2D에 ref 걸기 + 힘 적용 useEffect**

`export default function GraphClient(...)` 본문 상단, 기존 `const router = useRouter();` 아래에 ref 선언을 추가한다:

```ts
  const fgRef = useRef<any>(null);
```

그리고 `filtered` useMemo 선언 뒤(리턴 직전)에 힘 적용 useEffect를 추가한다:

```ts
  // 데이터 규모에 적응하는 d3-force 힘 설정 (밀집 완화: 반발↑·거리 가변·충돌 반경·중심 인력↓)
  useEffect(() => {
    const fg = fgRef.current;
    if (!fg) return;
    const cfg = forceConfig(graph.nodes.length);
    // 반발(charge): 노드끼리 밀어냄
    fg.d3Force("charge")?.strength(cfg.charge);
    // 엣지 거리: 유사도 반비례(semantic) / 고정(그 외)
    fg.d3Force("link")?.distance((l: { type?: string; weight?: number }) =>
      linkDistance(l.weight ?? 0, l.type ?? ""),
    );
    // 중심 인력: 노드 많을수록 약하게
    fg.d3Force("center")?.strength(cfg.centerStrength);
    // 충돌: 노드 반지름 + 여백으로 겹침 방지 (없던 힘이라 새로 등록)
    fg.d3Force(
      "collide",
      forceCollide((n: { degree?: number }) => nodeRadius(n.degree ?? 0) + cfg.collidePadding),
    );
    // 힘을 바꿨으니 시뮬레이션을 다시 데운다
    fg.d3ReheatSimulation?.();
  }, [graph]);
```

- [ ] **Step 3: ForceGraph2D에 ref prop 추가**

JSX의 `<ForceGraph2D` 여는 태그에 `ref={fgRef}`를 추가한다(graphData prop 바로 위/아래 아무 곳):

```tsx
      <ForceGraph2D
        ref={fgRef}
        graphData={filtered}
```

- [ ] **Step 4: 노드 반지름을 nodeRadius로 통일**

`nodeCanvasObject` 안의 `const r = 4 + Math.sqrt(n.degree ?? 0) * 2.5;`를
```ts
          const r = nodeRadius(n.degree ?? 0);
```
로 교체한다.

`nodePointerAreaPaint` 안의 `const r = 4 + Math.sqrt(n.degree ?? 0) * 2.5;`를
```ts
          const r = nodeRadius(n.degree ?? 0);
```
로 교체한다.

- [ ] **Step 5: 타입 체크**

Run: `cd C:/Claude/Ah && npx tsc --noEmit`
Expected: PASS.

주의: `d3-force-3d`에 타입 선언이 없어 `Cannot find module 'd3-force-3d' or its corresponding type declarations` 에러가 날 수 있다. 그 경우 `src/`에 앰비언트 선언을 추가한다 — `src/types/d3-force-3d.d.ts`:
```ts
declare module "d3-force-3d" {
  export function forceCollide(radius?: number | ((node: any) => number)): any;
}
```
그리고 tsc를 다시 확인. (react-force-graph가 d3-force-3d를 의존성으로 이미 설치하므로 런타임 모듈은 존재한다 — 타입만 보강.)

- [ ] **Step 6: 프로덕션 빌드 스모크**

Run: `cd C:/Claude/Ah && npx next build 2>&1 | tail -8`
Expected: "Compiled successfully", /graph 라우트 존재.

- [ ] **Step 7: Commit**

```bash
cd C:/Claude/Ah && git add "src/app/graph/graph-client.tsx" src/types/d3-force-3d.d.ts && git commit -m "feat: 그래프 적응형 힘 레이아웃(반발·거리 가변·충돌·중심인력) 적용"
```
(d3-force-3d.d.ts를 안 만들었으면 그 경로는 빼고 커밋.)

---

## Task 3: E2E 육안 확인 안내

**Files:** 없음(문서/확인 성격).

- [ ] **Step 1: 개발 서버에서 확인**

개발 서버가 떠 있으면 브라우저 http://localhost:3000/graph 를 새로고침(HMR 반영). 확인 항목:
1. 노드들이 이전보다 서로 떨어져 겹치지 않는다.
2. 유사도 높은(굵은 파란 선) 논문쌍이 더 가깝고, 낮은 쌍이 더 멀다.
3. 노드를 드래그해도 collide로 서로 밀어낸다.

빌드가 안정적이면 별도 자동 테스트는 없음(Task 1의 순수 함수 테스트가 계산을 보장).

---

## Self-Review 결과

- **커버리지:** 4개 힘(charge·link·center·collide) 계산(T1) + 적용(T2), 반지름 DRY(T1 nodeRadius, T2 교체), 육안 확인(T3). 결정된 설계 전부 커버.
- **타입 일관성:** `forceConfig` 반환 `{charge, centerStrength, collidePadding}`을 T2 useEffect가 동일 키로 소비. `nodeRadius`/`linkDistance` 시그니처 T1↔T2 일치.
- **플레이스홀더:** 없음. 모든 코드 스텝에 완전한 코드. d3-force-3d 타입 없을 때 대비책까지 명시.
- **범위:** 힘 조정만. 분야 색·citation/wiki 엣지 매칭은 별개 백로그(범위 밖). 단일 계획으로 적정.
