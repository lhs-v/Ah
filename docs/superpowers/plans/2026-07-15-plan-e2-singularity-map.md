# E-2 · 특이점 지도 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 지도를 스펙 §1(특이점 지도)로 재구축 — 위치=정보 고정(연도 반지름·CWC 섹터 각도·족보 정렬), 줌별 엣지, 색온 점화, 지평선 슬라이더, 천체 채널, 모드 4종, 재검토 통계 5종(§1.9).

**Architecture:** 신규 순수 모듈 `src/graph/singularity.ts`(스케일·섹터·족보·엣지 지오메트리 — 전부 TDD)와 쿼리 확장이 기반, `graph3-client.tsx`(721줄)는 배치·렌더 소스를 교체하는 개조. 기존 자산(점화 캐스케이드·시대 띠·0악장 호버·드래그 핀·잉크 문법)은 보존·흡수.

**Tech Stack:** Canvas 2D(기존), Drizzle/PGlite, Vitest. force 상시 시뮬레이션 금지(스펙 §1.2).

---

## 실행 규약 (저장소 필수 관례)

- 브랜치: master에서 `plan-e2-singularity-map` 분기.
- 커밋: Write 도구로 `.git/CM` 작성(제목+빈 줄+`Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`) → `head -c1 .git/CM | od -An -tu1`이 **239면 BOM=실패 재작성**(ASCII면 정상) → `git commit -F .git/CM`. `-m` 금지.
- jsonb는 원시 객체만. drizzle 정렬은 nulls 방향 명시. NUL 리터럴 금지.
- **UI 통일성 상시 검수(사용자 07-15)**: 버튼·패널은 `src/app/ui.tsx` 부품과 기존 다크 토큰(`var(--accent-gold)`·`var(--accent-teal)`·`var(--border)` 등)만 사용. 새 색·새 버튼 스타일 발명 금지.
- **기존 코드 불신 원칙(사용자 07-15)**: graph3-client·view3의 기존 구현을 맹신하지 말 것 —
  개조 중 결함·비효율·죽은 코드를 발견하면 **고치면서 진행하되 보고서에 "기존 개선" 항목으로 명시**.
  단 기존 동작(점화 캐스케이드·0악장 호버·드래그 핀·시대 띠·연도 눈금·수집 흐름·URL focus)의
  회귀는 금지 — 각 렌더 태스크 후 회귀 체크리스트(아래)를 스스로 확인하고 결과를 보고에 포함한다.
- **회귀 체크리스트(렌더 태스크 5~10 공통)**: ① 노드 클릭 점화·해제 ② 호버 0악장 ③ 드래그 핀·
  더블클릭 해제 ④ 시대 띠·연도 눈금 표시 ⑤ ?focus= 진입 ⑥ 줌·팬 ⑦ 기존 카드 열림. tsc·전체
  vitest는 매 태스크 필수.
- **리뷰 계획(강화 — 사용자 07-15)**: Task 0·(1~4)·(5·6)·(7·8)·(9·10)·11 각 묶음 후 opus 결합
  리뷰(스펙+품질+**회귀**). 렌더 리뷰는 diff만이 아니라 보존 대상 상호작용 경로를 코드로 추적해
  회귀를 판정한다.

## 확정 상수·공식 (전 태스크 공통 — 임의 변경 금지)

- 반지름: `R_CORE=90`, `R_MAX=900`(기존 view3 유지). `r(y) = R_CORE + (R_MAX-R_CORE) * ((y - t0) / (yMaxPlus1 - t0)) ** GAMMA`, `GAMMA=1.35`(과거 압축·최근 확장), `yMaxPlus1 = maxYear+1`(프런티어 동형 — 기존 교훈).
- 지평선(t0'): 기본 `t0 = 코퍼스 최소 연도`. 조정 범위 `[t0, maxYear-1]`. `y < t0'` → 코어 흡수. 코어 표시 반경 `R_CORE * min(1.6, sqrt(1 + 1.5 * absorbed/total))`, 광도 동일 비율.
- 섹터: Area 간 갭 2°, Task 최소 폭 `MIN_SPAN=4°`, 폭=논문 수 비례. Area 순서=**전수 순열 seriation**(6개 → 720 순열, 인접 Area 간 인용 수 합 최대화; 원형이라 회전 동치 — 첫 Area 고정).
- 족보 각도: 바리센트릭 3회 반복(부모 가중=grade, 부모 없으면 현 위치 유지), Task 소섹터 내 클램프, tie-break=제목 사전순.
- 미세 진동: 진폭 1.2px, 노드별 위상·주기 4~7s(결정적: id 해시 시드).
- 회전 3층: 배경·코어 0.8°/s 상시. 장면: 마지막 상호작용 8s 후 0.5°/min 시작, 포인터 진입 시 600ms ease-out 정지. 노드 자체 회전 없음. 라벨 항상 수평.
- 엣지 LOD: `zoom < 0.5`→L0(번들만) / `0.5≤zoom<1.4`→L1(load & grade≥2 얇은 실선) / `zoom≥1.4 또는 점화 중`→L2(개별 나선).
- L2 나선: 2차 베지어 — 제어점 = 중간 반지름 지점을 Δθ의 25%만큼 회전 편향. 두께=`0.6+0.5*grade`, 꼬리→머리 알파 그라데이션(0.15→0.75, 방향=인용 방향: citing→cited).
- L0 번들: 섹터(Area) 쌍별 load 간선 집계 → 양 Area 중심각의 중간각·반지름 `R_MAX*0.45` 제어점의 2차 베지어 1가닥, 두께=`2*log2(1+n)`, 알파 0.10.
- 위성: L1+에서만. 공식 레포 1점(반경 `1.5+log10(1+stars)/2`px)·모델 보유 1점·데이터셋 보유 1점, 최대 3점, 궤도=`nodeR+4`px, 120° 간격.
- 혜성: trendingScore 상위 20% 노드만, 꼬리 길이=`nodeR*(1+min(3, log10(1+score)))`, 접선 방향(회전 반대측), 알파 0.25 그라데이션.
- 실물/스텁: 실물=채움원(기존), 스텁=윤곽원(1.5px, 채움 없음) — 스텁 출처: /gaps 상위 12 + successor/predecessor 중 코퍼스 밖(arXiv ID 보유만). 클릭→기존 CollectButton 흐름.
- 점화 색온: 유래(상류)=`--accent-gold` 중심 방향 세대순, 파급(하류)=`--accent-teal` 바깥 방향. 기존 GEN_DECAY [1,.7,.45,.25]·GEN_STEP .06·GEN_DUR .2 유지.
- 모드 전이: 위치 lerp 800ms cubic-out. 모드: geneology(기본)·cluster·actor·concept.
- cluster 배치: 임베딩 PCA 2성분(파워 이터레이션 30회, 순수 함수) → 반지름 정규화 → 레포 공유·개념 공유 이웃 끌림 3회(각 이터레이션 이웃 평균으로 15% 이동). 사전 계산·고정.
- actor 배치: 조직별 그룹 — 조직 각도=소속 논문 계보 각도 평균, 반지름=피인용 내림 순위 밴드(600±180), 조직 hull+조직 간 load 번들.
- concept 배치: paperMethods 상위 12개 메서드를 반지름 420 원에 등간격 허브로, 논문=소속 허브 주위 링(다중 소속은 가중 평균각).
- 통계 패널: 우하단 접이식 260px — 연도 미니 히스토그램(24px)·Area 도넛·미읽음 %·스텁 Top5·needsLlm 수·중심성 괴리 Top3. 데이터는 `/api/graph/stats` 1회 로드.
- 괴리 지표: `rank_internal(서재 내 피인용 수) − rank_world(S2 citationCount)`의 |차| 상위(동순위 평균 랭크).
- 성격비: paperReception의 intent 집계 — `methodology / (전체 non-null)`.
- 세대 깊이: `발행연도 − median(paperReferences.citedYear)`.

## File Structure

- Create: `src/graph/singularity.ts` — 스케일·지평선·섹터·족보·엣지 지오메트리·진동 위상 (순수, TDD).
- Create: `src/graph/map-stats.ts` — 통계 5종 집계 쿼리 (PGlite TDD).
- Create: `src/app/api/graph/stats/route.ts` — 통계 JSON.
- Modify: `src/graph/query2.ts` — G2Node 확장(primaryTaskSlug·areaCwcId·trendingScore·isStub·orgs·repoKeys), 스텁 노드 주입.
- Modify: `src/db/schema.ts` + `src/ingest/cwc.ts` + `src/ingest/harvest-cwc.ts` — 보강 3필드(§1.9).
- Modify: `src/app/graph/graph3-client.tsx` — 배치·엣지·회전·점화·슬라이더·채널·모드·패널 통합.
- Keep: `src/graph/view3.ts` — cohortSet·dimSet·taperWidths·tickLevels·projectToRing·lineageChain 재사용(laneSectors·initialAngle·routeCitationPath는 신규로 대체하되 파일에 유지 — 삭제는 최종 태스크에서 미사용 확인 후).

---

### Task 0: CWC 보강 3필드 (§1.9)

**Files:** Modify: `src/db/schema.ts`(papers), `src/ingest/cwc.ts`, `src/ingest/harvest-cwc.ts` · Test: `tests/ingest/cwc.test.ts`(추가)

- [ ] **Step 1: 실패 테스트** — cwc.test.ts의 toCwcPaper describe에 추가:

```ts
  it("organizations·predecessor/successor·leaderboard_ranks 원문을 보존한다 (§1.9)", () => {
    const p = toCwcPaper(fx("paper-attention.json"))!;
    expect(Array.isArray(p.organizations)).toBe(true);
    expect(Array.isArray(p.leaderboardRanks)).toBe(true);
    expect(p.leaderboardRanks.length).toBeGreaterThan(0);
    expect(Array.isArray(p.predecessors)).toBe(true);
    expect(Array.isArray(p.successors)).toBe(true);
  });
```

- [ ] **Step 2: 실패 확인** — `npx vitest run tests/ingest/cwc.test.ts`.
- [ ] **Step 3: 구현** — CwcPaper에 `organizations: unknown[]; leaderboardRanks: unknown[]; predecessors: unknown[]; successors: unknown[];` 추가, toCwcPaper에서 `raw.organizations ?? []`·`raw.leaderboard_ranks ?? []`·`raw.predecessor_papers ?? []`·`raw.successor_papers ?? []` 원문 그대로. papers 스키마에 `organizations: jsonb("organizations")`, `leaderboardRanks: jsonb("leaderboard_ranks")`, `cwcPredecessors: jsonb("cwc_predecessors")`, `cwcSuccessors: jsonb("cwc_successors")` 4컬럼 추가 → `npm run db:generate`(0013) → harvestCwcPaper의 papers update에 4필드 추가, 404 리셋 분기에도 null 4개 추가. 기존 harvest-cwc 테스트의 CWC_PAPER 목에 4필드 추가.
- [ ] **Step 4: 통과·마이그레이션** — 관련 테스트 전부 PASS, `npm run db:migrate`.
- [ ] **Step 5: 재백필** — dev 서버에 `curl -s -X POST localhost:3000/api/harvest -d '{"cwc":true,"limit":30}' -H 'content-type: application/json'` 반복(remaining 0까지 — 4필드가 null인 96편이 재수확되도록 **먼저** `docker exec ah-db-1 psql -U paperwiki -d paperwiki -c "UPDATE papers SET cwc_fetched_at = NULL WHERE arxiv_id IS NOT NULL;"` 실행). 검증: `SELECT count(*) FILTER (WHERE organizations IS NOT NULL AND jsonb_array_length(organizations) > 0) FROM papers;` — 다수 확인, 대표 3편의 organizations 내용 눈확인(조직명 필드 키를 보고에 기록 — Task 4·9가 사용).
- [ ] **Step 6: 커밋** `feat: CWC 보강 3필드 — organizations·전후 관계·리더보드 원문 (E-2 §1.9)`.

### Task 1: singularity.ts — 반지름·지평선·진동

**Files:** Create: `src/graph/singularity.ts` · Test: `tests/graph/singularity.test.ts`

- [ ] **Step 1: 실패 테스트**:

```ts
import { describe, it, expect } from "vitest";
import { makeRadialScale, coreRadius, jitterPhase, R_CORE, R_MAX } from "@/graph/singularity";

describe("makeRadialScale — 파워 압축·지평선 재정규화 (§1.1·1.7)", () => {
  it("t0'=최소연도면 최소→R_CORE, maxYear+1→R_MAX", () => {
    const s = makeRadialScale({ minYear: 2013, maxYear: 2024, horizon: 2013 });
    expect(s.radius(2013)).toBeCloseTo(R_CORE, 6);
    expect(s.radius(2025)).toBeCloseTo(R_MAX, 6);
    // GAMMA=1.35 압축: 중간 연도는 선형보다 안쪽
    const mid = s.radius(2019);
    const linear = R_CORE + (R_MAX - R_CORE) * (2019 - 2013) / 12;
    expect(mid).toBeLessThan(linear);
  });
  it("지평선을 올리면 남은 구간이 재정규화되고 이전 연도는 absorbed", () => {
    const s = mkaeOrTypo; // (작성 시 makeRadialScale로) — 테스트 작성자는 아래 실코드 사용
  });
});
```

(위 두 번째 it는 다음 실코드로 작성:)

```ts
  it("지평선을 올리면 남은 구간이 재정규화되고 이전 연도는 absorbed", () => {
    const s = makeRadialScale({ minYear: 2013, maxYear: 2024, horizon: 2018 });
    expect(s.isAbsorbed(2016)).toBe(true);
    expect(s.isAbsorbed(2018)).toBe(false);
    expect(s.radius(2018)).toBeCloseTo(R_CORE, 6);
    expect(s.radius(2025)).toBeCloseTo(R_MAX, 6);
  });

describe("coreRadius — 흡수 질량", () => {
  it("흡수 0이면 R_CORE, 증가 시 sqrt 성장·1.6배 캡", () => {
    expect(coreRadius(0, 96)).toBeCloseTo(R_CORE);
    expect(coreRadius(48, 96)).toBeCloseTo(R_CORE * Math.sqrt(1.75), 4);
    expect(coreRadius(96, 96)).toBeCloseTo(R_CORE * 1.6, 4); // sqrt(2.5)>1.6 → 캡
  });
});

describe("jitterPhase — 결정적 미세 진동", () => {
  it("같은 id는 같은 위상·주기, 진폭 ≤1.2px", () => {
    const a = jitterPhase("paper-1");
    expect(jitterPhase("paper-1")).toEqual(a);
    expect(a.period).toBeGreaterThanOrEqual(4);
    expect(a.period).toBeLessThanOrEqual(7);
    const { dx, dy } = jitterAt(a, 1234);
    expect(Math.hypot(dx, dy)).toBeLessThanOrEqual(1.2 + 1e-9);
  });
});
```

(`jitterAt`도 import에 추가.)

- [ ] **Step 2: 실패 확인** — `npx vitest run tests/graph/singularity.test.ts`.
- [ ] **Step 3: 구현**:

```ts
// 특이점 지도 공간 문법(스펙 §1) — 전부 순수. 위치=정보(고정), 움직임=전이.
export const R_CORE = 90;
export const R_MAX = 900;
export const GAMMA = 1.35; // 과거 압축(>1): 오래된 연대 촘촘, 최근 넓게

export type RadialScale = {
  radius: (year: number) => number;      // horizon 미만은 R_CORE로 클램프
  isAbsorbed: (year: number) => boolean; // year < horizon
  horizon: number;
};

export function makeRadialScale(o: { minYear: number; maxYear: number; horizon: number }): RadialScale {
  const h = Math.min(Math.max(o.horizon, o.minYear), o.maxYear - 1);
  const top = o.maxYear + 1; // 프런티어 동형(기존 교훈)
  const span = top - h;
  return {
    horizon: h,
    isAbsorbed: (y) => y < h,
    radius: (y) => {
      const t = Math.min(Math.max((y - h) / span, 0), 1);
      return R_CORE + (R_MAX - R_CORE) * t ** GAMMA;
    },
  };
}

/** 흡수 질량 → 코어 표시 반경. sqrt 성장, 1.6배 캡(§1.7). */
export function coreRadius(absorbed: number, total: number): number {
  if (total <= 0) return R_CORE;
  return R_CORE * Math.min(1.6, Math.sqrt(1 + 1.5 * (absorbed / total)));
}

/** 결정적 진동 파라미터 — id 해시로 위상·주기(4~7s). 렌더는 jitterAt로 좌표 오프셋. */
export type Jitter = { phase: number; period: number };
export function jitterPhase(id: string): Jitter {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  const u = (h >>> 0) / 4294967295;
  const v = ((h >>> 16) & 0xffff) / 65535;
  return { phase: u * Math.PI * 2, period: 4 + v * 3 };
}
export function jitterAt(j: Jitter, tMs: number): { dx: number; dy: number } {
  const w = (tMs / 1000 / j.period) * Math.PI * 2 + j.phase;
  return { dx: Math.cos(w) * 0.85, dy: Math.sin(w * 0.83) * 0.85 }; // hypot ≤ ~1.2
}
```

- [ ] **Step 4: 통과 확인** → **Step 5: 커밋** `feat: 특이점 스케일 — 파워 압축·지평선 재정규화·코어 질량·결정 진동 (E-2)`.

### Task 2: singularity.ts — 섹터·족보 각도

**Files:** Modify: `src/graph/singularity.ts` · Test: `tests/graph/singularity.test.ts`(추가)

- [ ] **Step 1: 실패 테스트**:

```ts
import { seriateAreas, buildSectors, assignAngles } from "@/graph/singularity";

describe("seriateAreas — 인접 인용 최대화 순열 (§1.1)", () => {
  it("강결합 쌍이 이웃이 된다", () => {
    // A-B 10, B-C 8, A-C 0, D 고립
    const flows = new Map([["A|B", 10], ["B|C", 8]]);
    const order = seriateAreas(["A", "B", "C", "D"], flows);
    const ia = order.indexOf("A"), ib = order.indexOf("B"), ic = order.indexOf("C");
    const adj = (i: number, j: number) => Math.abs(i - j) === 1 || Math.abs(i - j) === order.length - 1;
    expect(adj(ia, ib)).toBe(true);
    expect(adj(ib, ic)).toBe(true);
  });
});

describe("buildSectors — Area 갭 2°·Task 폭 비례·최소 4°", () => {
  it("총합 360°, 소수 논문 태스크도 최소 폭 보장", () => {
    const sectors = buildSectors(
      ["A", "B"],
      new Map([
        ["t1", { areaName: "A", count: 30 }],
        ["t2", { areaName: "A", count: 1 }],
        ["t3", { areaName: "B", count: 10 }],
      ]),
    );
    const t2 = sectors.tasks.get("t2")!;
    expect((t2.span * 180) / Math.PI).toBeGreaterThanOrEqual(4 - 1e-9);
    const total = [...sectors.areas.values()].reduce((s, a) => s + a.span, 0)
      + sectors.areas.size * (2 * Math.PI / 180);
    expect(total).toBeCloseTo(Math.PI * 2, 6);
  });
});

describe("assignAngles — 바리센트릭 족보 정렬·클램프", () => {
  it("자식이 부모 방위로 끌리고 소섹터를 벗어나지 않는다", () => {
    const sectors = buildSectors(["A"], new Map([["t1", { areaName: "A", count: 3 }]]));
    const sector = sectors.tasks.get("t1")!;
    const nodes = [
      { id: "p", taskSlug: "t1", year: 2015, title: "P" },
      { id: "c1", taskSlug: "t1", year: 2020, title: "C1" },
      { id: "far", taskSlug: "t1", year: 2020, title: "ZZZ" },
    ];
    const parents = new Map([["c1", [{ id: "p", grade: 3 }]]]);
    const angles = assignAngles(nodes, parents, sectors.tasks);
    const within = (a: number) => a >= sector.start - 1e-9 && a <= sector.start + sector.span + 1e-9;
    expect(within(angles.get("c1")!)).toBe(true);
    expect(Math.abs(angles.get("c1")! - angles.get("p")!)).toBeLessThan(
      Math.abs(angles.get("far")! - angles.get("p")!) + 1e-9,
    );
  });
});
```

- [ ] **Step 2: 실패 확인** → **Step 3: 구현**:

```ts
/** Area 전수 순열 seriation(6개=720) — 인접(원형) Area 간 flow 합 최대. 첫 원소 고정으로 회전 동치 제거. */
export function seriateAreas(areaNames: string[], flows: Map<string, number>): string[] {
  if (areaNames.length <= 2) return [...areaNames];
  const key = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const [first, ...rest] = areaNames;
  let best: string[] = areaNames;
  let bestScore = -1;
  const perm = (arr: string[], acc: string[]) => {
    if (!arr.length) {
      const order = [first, ...acc];
      let s = 0;
      for (let i = 0; i < order.length; i++) s += flows.get(key(order[i], order[(i + 1) % order.length])) ?? 0;
      if (s > bestScore) { bestScore = s; best = order; }
      return;
    }
    for (let i = 0; i < arr.length; i++) perm([...arr.slice(0, i), ...arr.slice(i + 1)], [...acc, arr[i]]);
  };
  perm(rest, []);
  return best;
}

export type SectorSpan = { start: number; span: number; areaName: string };
const GAP = (2 * Math.PI) / 180;
const MIN_SPAN = (4 * Math.PI) / 180;

/** Area 순서에 따라 Task 소섹터 배치 — 폭=count 비례(최소 4°), Area 사이 갭 2°. */
export function buildSectors(
  areaOrder: string[],
  tasks: Map<string, { areaName: string; count: number }>,
): { areas: Map<string, SectorSpan>; tasks: Map<string, SectorSpan> } {
  const byArea = new Map<string, { slug: string; count: number }[]>();
  for (const a of areaOrder) byArea.set(a, []);
  for (const [slug, t] of tasks) byArea.get(t.areaName)?.push({ slug, count: t.count });
  for (const list of byArea.values()) list.sort((a, b) => b.count - a.count || a.slug.localeCompare(b.slug));
  const totalCount = Math.max(1, [...tasks.values()].reduce((s, t) => s + t.count, 0));
  const avail = Math.PI * 2 - GAP * areaOrder.length;
  // 1차 비례 폭 → 최소 폭 부족분을 큰 태스크에서 회수(비례 축소)
  const rawSpans = new Map<string, number>();
  for (const [slug, t] of tasks) rawSpans.set(slug, (t.count / totalCount) * avail);
  const deficit = [...rawSpans].reduce((s, [, w]) => s + Math.max(0, MIN_SPAN - w), 0);
  const surplusTotal = [...rawSpans].reduce((s, [, w]) => s + Math.max(0, w - MIN_SPAN), 0) || 1;
  const spanOf = (slug: string) => {
    const w = rawSpans.get(slug)!;
    return w < MIN_SPAN ? MIN_SPAN : w - (deficit * (w - MIN_SPAN)) / surplusTotal;
  };
  const areas = new Map<string, SectorSpan>();
  const taskSectors = new Map<string, SectorSpan>();
  let cursor = -Math.PI / 2; // 12시 시작(기존 자오선 문법)
  for (const a of areaOrder) {
    const list = byArea.get(a)!;
    const areaStart = cursor;
    for (const { slug } of list) {
      const span = spanOf(slug);
      taskSectors.set(slug, { start: cursor, span, areaName: a });
      cursor += span;
    }
    areas.set(a, { start: areaStart, span: cursor - areaStart, areaName: a });
    cursor += GAP;
  }
  return { areas, tasks: taskSectors };
}

/** 바리센트릭 3회 — 부모(grade 가중) 평균각으로 끌고 소섹터 클램프. 초기값=소섹터 내 균등(제목순). */
export function assignAngles(
  nodes: { id: string; taskSlug: string; year: number; title: string }[],
  parents: Map<string, { id: string; grade: number }[]>,
  taskSectors: Map<string, SectorSpan>,
): Map<string, number> {
  const angles = new Map<string, number>();
  const byTask = new Map<string, typeof nodes>();
  for (const n of nodes) {
    if (!byTask.has(n.taskSlug)) byTask.set(n.taskSlug, []);
    byTask.get(n.taskSlug)!.push(n);
  }
  for (const [slug, list] of byTask) {
    const sec = taskSectors.get(slug);
    if (!sec) continue;
    list.sort((a, b) => a.title.localeCompare(b.title));
    list.forEach((n, i) => angles.set(n.id, sec.start + ((i + 0.5) / list.length) * sec.span));
  }
  for (let iter = 0; iter < 3; iter++) {
    for (const n of nodes) {
      const ps = parents.get(n.id);
      const sec = taskSectors.get(n.taskSlug);
      if (!ps?.length || !sec) continue;
      let wsum = 0, asum = 0;
      for (const p of ps) {
        const pa = angles.get(p.id);
        if (pa == null) continue;
        const w = Math.max(1, p.grade);
        wsum += w; asum += pa * w;
      }
      if (!wsum) continue;
      const target = asum / wsum;
      const clamped = Math.min(Math.max(target, sec.start), sec.start + sec.span);
      angles.set(n.id, (angles.get(n.id)! + clamped) / 2); // 절반 이동 — 진동 방지
    }
  }
  return angles;
}
```

- [ ] **Step 4: 통과** → **Step 5: 커밋** `feat: 섹터 seriation·폭 배분·바리센트릭 족보 각도 (E-2)`.

### Task 3: singularity.ts — 엣지 지오메트리·LOD

**Files:** Modify: `src/graph/singularity.ts` · Test: `tests/graph/singularity.test.ts`(추가)

- [ ] **Step 1: 실패 테스트**:

```ts
import { edgeLod, spiralPath, bundleGroups } from "@/graph/singularity";

describe("edgeLod (§1.3)", () => {
  it("줌·점화에 따라 L0/L1/L2", () => {
    expect(edgeLod(0.3, false)).toBe("L0");
    expect(edgeLod(1.0, false)).toBe("L1");
    expect(edgeLod(1.6, false)).toBe("L2");
    expect(edgeLod(0.3, true)).toBe("L2"); // 점화 중엔 항상 개별
  });
});

describe("spiralPath — 중심 낙하 나선 베지어", () => {
  it("제어점이 중간 반지름·회전 편향 위치", () => {
    const s = { x: 0, y: -800 }; // 바깥(후대)
    const t = { x: 0, y: -200 }; // 안쪽(선대)
    const { c } = spiralPath(s, t);
    const rC = Math.hypot(c.x, c.y);
    expect(rC).toBeGreaterThan(200); expect(rC).toBeLessThan(800);
    expect(Math.abs(c.x)).toBeGreaterThan(1); // 회전 편향으로 축 이탈
  });
});

describe("bundleGroups — Area 쌍 집계", () => {
  it("같은 Area쌍 간선을 묶고 두께 log 스케일", () => {
    const groups = bundleGroups([
      { sourceArea: "A", targetArea: "B" },
      { sourceArea: "A", targetArea: "B" },
      { sourceArea: "B", targetArea: "A" },
      { sourceArea: "A", targetArea: "C" },
    ]);
    const ab = groups.find((g) => g.pair === "A|B")!;
    expect(ab.n).toBe(3); // 무방향 합산
    expect(ab.width).toBeCloseTo(2 * Math.log2(4), 6);
  });
});
```

- [ ] **Step 2: 실패 확인** → **Step 3: 구현**:

```ts
export type EdgeLod = "L0" | "L1" | "L2";
export function edgeLod(zoom: number, firing: boolean): EdgeLod {
  if (firing) return "L2";
  if (zoom < 0.5) return "L0";
  if (zoom < 1.4) return "L1";
  return "L2";
}

/** L2 개별 간선 — 중간 반지름에서 Δθ 25% 회전 편향한 2차 베지어("과거로의 낙하"). */
export function spiralPath(s: { x: number; y: number }, t: { x: number; y: number }) {
  const rs = Math.hypot(s.x, s.y), rt = Math.hypot(t.x, t.y);
  const as = Math.atan2(s.y, s.x), at = Math.atan2(t.y, t.x);
  let dA = at - as;
  while (dA > Math.PI) dA -= Math.PI * 2;
  while (dA < -Math.PI) dA += Math.PI * 2;
  const rm = (rs + rt) / 2;
  const am = as + dA * 0.5 + (dA === 0 ? 0.08 : dA * 0.25); // 축퇴(동각)도 미세 편향
  return { c: { x: Math.cos(am) * rm, y: Math.sin(am) * rm } };
}

/** L0 — Area 쌍(무방향) 집계. 두께 2*log2(1+n). */
export function bundleGroups(links: { sourceArea: string; targetArea: string }[]) {
  const m = new Map<string, number>();
  for (const l of links) {
    if (!l.sourceArea || !l.targetArea || l.sourceArea === l.targetArea) continue;
    const k = l.sourceArea < l.targetArea ? `${l.sourceArea}|${l.targetArea}` : `${l.targetArea}|${l.sourceArea}`;
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m].map(([pair, n]) => ({ pair, n, width: 2 * Math.log2(1 + n) }));
}
```

- [ ] **Step 4: 통과** → **Step 5: 커밋** `feat: 엣지 LOD·나선 베지어·Area 번들 집계 (E-2)`.

### Task 4: 쿼리 확장 + 통계 모듈

**Files:** Modify: `src/graph/query2.ts` · Create: `src/graph/map-stats.ts`, `src/app/api/graph/stats/route.ts` · Test: `tests/graph/map-stats.test.ts`(신규, PGlite)

- [ ] **Step 1: 실패 테스트** — map-stats.test.ts: 논문 3편(피인용 관계 citations 2쌍·reception intent 2행·paperReferences citedYear 3행·paperTasks·읽음 여부는 제외)을 심고 `computeMapStats(db)` 호출 →
  - `yearHistogram`: 연도별 카운트 맵 일치
  - `areaCounts`: primary task의 area별 카운트
  - `divergenceTop`: 서재 내 피인용(citations의 citedId 카운트) 순위와 citationCount 순위 괴리 상위 — 심은 값으로 결정적 단언
  - `intentProfile`: paperId별 methodology 비율
  - `generationDepth`: paperId별 발행연도−median(citedYear)
  - `stubTop`: paperReferences에서 코퍼스 밖(citedS2Id 미매칭) 그룹 상위 — citedTitle·건수
  (테스트 코드는 harvest-cwc.test.ts의 심기 패턴을 따라 작성 — 각 단언은 심은 수치로 정확히.)
- [ ] **Step 2: 실패 확인** → **Step 3: 구현** — `map-stats.ts`에 `computeMapStats(db)` 단일 export(위 6키 반환). 전량 로드 후 TS 집계(96편 규모 — 쿼리 최적화 불필요). route.ts는 `GET` → `NextResponse.json(await computeMapStats(db))`.
- [ ] **Step 4: query2 확장** — G2Node에 `primaryTaskSlug: string | null; areaName: string | null; trendingScore: number | null; isStub: boolean; orgs: string[]; repoKeys: string[]`(repoKeys=`owner/name` 상위 3, 구현 형제 판정용), `hasOfficialRepo: boolean; artifactKinds: string[]`. 스텁 노드: `/gaps` 상위 12 + cwcSuccessors/cwcPredecessors 중 arXiv ID 보유·코퍼스 밖 — `isStub: true, id: "stub:"+arxivId`. 링크는 스텁으로의 load 간선을 기존 citations에서 (citedArxivId 매칭으로) 생성. orgs는 papers.organizations jsonb에서 이름 필드 추출(Task 0 보고의 실측 키 사용). 기존 그래프 테스트(tests/graph/*.test.ts) 깨지지 않게 기본값 처리.
- [ ] **Step 5: 전체 테스트·tsc** → **Step 6: 커밋** `feat: 지도 쿼리 확장(태스크·조직·스텁·레포)+통계 5종 API (E-2 §1.9)`.

### Task 5: 렌더 개조 1 — 고정 배치·섹터·회전 (graph3-client)

**Files:** Modify: `src/app/graph/graph3-client.tsx`, `src/graph/view3.ts`(LANE_HUE→AREA_HUE 추가)

- [ ] **Step 1**: graph3-client에서 배치 계산을 교체 — `makeRadialScale`(horizon=상태, 기본 minYear)+`buildSectors`(areaOrder=`seriateAreas`(Area 간 load 집계))+`assignAngles`로 노드 극좌표 1회 계산·`useMemo` 고정. 링 위 공전·force 틱 각도 갱신 로직 제거(드래그 핀·projectToRing 영속은 유지). primaryTaskSlug 없는 논문은 areaName="기타" 가상 섹터(최후미)로.
- [ ] **Step 2**: 섹터 배경 렌더 — Area 쐐기(알파 0.03 채움+경계선 0.06), 라벨은 줌 LOD: `zoom<0.5`→Area명만(호 바깥), `≥0.5`→Task명 추가(소섹터 중앙각·수평 빌보드). 색은 AREA_HUE(기존 LANE_HUE 6색을 Area 6종에 재매핑 — 새 색 발명 금지).
- [ ] **Step 3**: 회전 3층 — 렌더 루프에서 ① 배경·코어 레이어 회전각 `bgRot += 0.8°/s·dt` ② 장면 회전: 마지막 포인터 이벤트 후 8s 지나면 `sceneRot += 0.5°/60s·dt`, 포인터 진입 시 600ms ease-out으로 각속도 0(장면 회전은 캔버스 변환에만 — 노드 좌표 불변, 라벨은 역회전으로 수평 유지) ③ 미세 진동 `jitterAt` 적용(드래그·점화 중 해당 노드는 제외).
- [ ] **Step 4**: 코어 렌더 — 반경 `coreRadius(absorbed, total)`(Task 7 전까지 absorbed=0), 방사 그라데이션(중심 `#000`→가장자리 배경색), 가장자리 링 알파 0.25, 배경층에서 저속 회전하는 미세 노이즈 점 12개(강착원반 암시).
- [ ] **Step 5**: `npx tsc --noEmit`·기존 그래프 테스트 통과·dev에서 /graph 눈확인(공전 없음·섹터 라벨·회전 정지 동작). 커밋 `feat: 지도 고정 배치 전환 — CWC 섹터·족보 각도·3층 회전·특이점 코어 (E-2)`.

### Task 6: 렌더 개조 2 — 줌별 엣지·점화 색온·계보 격리

**Files:** Modify: `src/app/graph/graph3-client.tsx`

- [ ] **Step 1**: 엣지 렌더를 `edgeLod(zoom, firing)` 분기로 교체 — L0: `bundleGroups`(Area 중심각 중간·R_MAX*0.45 제어점 베지어, 두께·알파 상수표) / L1: load & grade≥2만 얇은 실선(알파 0.12) / L2: `spiralPath` 베지어 + 꼬리→머리 그라데이션(citing 0.15→cited 0.75)·두께 `0.6+0.5*grade`. 기존 routeCitationPath 호출 제거.
- [ ] **Step 2**: 점화 색온 — 기존 캐스케이드(GEN_*)에서 상류 간선·노드 글로우=`--accent-gold`, 하류=`--accent-teal`로 분리(현재 단색). 세대 전파 방향은 기존 로직 유지.
- [ ] **Step 3**: "계보만 남기기" 토글 — 점화 상태에서 기존 dimSet 결과 밖 노드를 반경 40%·알파 0.15로 수축(위치 불변). 버튼은 기존 지도 툴바 스타일 재사용, 단축키 G.
- [ ] **Step 4**: tsc·눈확인(L0 강줄기·L2 나선 방향 그라데이션·금/청 분리) 후 커밋 `feat: 줌별 엣지(번들→나선)·점화 색온 금/청·계보 격리 (E-2)`.

### Task 7: 사건의 지평선 슬라이더

**Files:** Modify: `src/app/graph/graph3-client.tsx`

- [ ] **Step 1**: 상태 `horizon`(기본 minYear, URL `?h=` 동기화). 코어 가장자리 드래그 히트존(코어 반경 ±14px 링) → 드래그 중 반지름→연도 역산으로 horizon 갱신. 보조: 좌하단 기존 슬라이더 부품(연도 눈금).
- [ ] **Step 2**: 전이 — horizon 증가 시 absorbed로 바뀌는 노드는 800ms 동안 현재 극좌표→(각도 유지, 반지름→R_CORE*0.6) 나선 lerp 후 비표시 목록으로. 감소 시 역재생. 나머지 노드는 `makeRadialScale` 재계산 반지름으로 400ms lerp(각도 불변).
- [ ] **Step 3**: 코어 반경·광도 = `coreRadius(absorbed, total)` 연동. 코어 호버 → 팝오버(기존 팝오버 부품): `N편 흡수 — 대표: <피인용 상위 3 제목>`.
- [ ] **Step 4**: 간선 접점 — L1·L2에서 target이 absorbed면 간선을 코어 표면(반지름 coreR)까지 그리고 접점에 2px 글로우 점. 점화 시 접점 옆 이름 태그(11px).
- [ ] **Step 5**: tsc·눈확인(드래그 흡수·방출·재정규화 퍼짐·URL 복원) 후 커밋 `feat: 사건의 지평선 — 코어 핸들·흡수 질량·간선 접점·URL 상태 (E-2)`.

### Task 8: 천체 채널 — 위성·혜성·실물/스텁

**Files:** Modify: `src/app/graph/graph3-client.tsx`

- [ ] **Step 1**: 위성 — `zoom≥0.5`에서 노드별 최대 3점(공식 레포: 반경 `1.5+log10(1+stars)/2`, 모델·데이터셋: 1.5px 고정), 궤도 nodeR+4, 시작각 120° 간격(id 해시 위상), 배경층 회전과 무관하게 노드 기준 정지(장식 회전 없음 — 위치=정보 원칙, 진동만 동행).
- [ ] **Step 2**: 혜성 — trendingScore 상위 20% 임계는 로드 시 1회 계산, 꼬리=접선 방향 그라데이션 폴리라인(위 공식), 배경층 아래(노드 뒤).
- [ ] **Step 3**: 스텁 — isStub 노드를 윤곽원(1.5px, 채움 없음, 라벨 muted)으로. 클릭→기존 수집 흐름(CollectButton 로직의 API 직접 호출 또는 카드에 [+수집] — 기존 D-2b 부품 재사용). 수집 성공 시 "낙하 입장" 애니메이션(프런티어 밖→제 위치 800ms).
- [ ] **Step 4**: tsc·눈확인 후 커밋 `feat: 천체 채널 — 위성(레포·모델)·혜성(트렌딩)·스텁 수집·낙하 입장 (E-2)`.

### Task 9: 모드 4종 + 내 흔적 오버레이

**Files:** Modify: `src/app/graph/graph3-client.tsx`, `src/graph/singularity.ts`(+cluster/actor/concept 배치 순수 함수·테스트)

- [ ] **Step 1**: singularity.ts에 배치 3종 순수 함수+테스트 — `clusterLayout(embeddings, neighbors)`(PCA 파워 이터레이션 30회+이웃 끌림 3회·15%), `actorLayout(nodes, orgOf, angles)`(조직 각도=소속 평균, 반지름 밴드 600±180 피인용 순위), `conceptLayout(nodes, methodsOf, top12)`(허브 원 420·위성 링). 각 함수는 `Map<id,{x,y}>` 반환. 테스트: 결정성·경계(빈 입력)·끌림 방향 단언.
- [ ] **Step 2**: 모드 전환 UI(기존 툴바 세그먼트) — 계보/군집/행위자/개념. 전환 시 위치 lerp 800ms cubic-out, 진행 중 상호작용 잠금. 군집·행위자·개념에서는 시대 띠·눈금·코어 비표시, 섹터 배경은 계보만.
- [ ] **Step 3**: actor 모드 — 조직 hull(convexHull 재사용, 알파 0.05)+조직 라벨+조직 간 load 번들(bundleGroups를 조직 쌍으로). orgs 없는 논문은 "무소속" 그룹.
- [ ] **Step 4**: 내 흔적 오버레이 토글 — reading-store(localStorage)의 진행률로 노드 테두리 호(0~360°), 하이라이트 수(API `/api/papers/[id]/highlights` 집계를 그래프 쿼리에 포함 — query2에 highlightCount 추가)로 글로우 강도. 전 모드 공통.
- [ ] **Step 5**: 전체 테스트·tsc·눈확인 후 커밋 `feat: 모드 4종(군집·행위자·개념 사전 배치)+내 흔적 오버레이 (E-2)`.

### Task 10: 리플레이·비교·통계 패널·카드 확장

**Files:** Modify: `src/app/graph/graph3-client.tsx`, `src/app/graph/lineage-card.tsx`

- [ ] **Step 1**: 리플레이 — 툴바 ▶: 노드 전부 숨김→연도 오름차순으로 스태거 낙하 입장(총 18s, easing 개별 600ms), 간선은 양끝 입장 후 페이드인. 재생 중 스킵(클릭)·종료 후 상태 복원.
- [ ] **Step 2**: 비교 모드 — shift+클릭 2노드: A 계보=금, B 계보=청, 교집합 조상=백색 링+알파 1.0, 나머지 감쇠. 해제=Esc. 카드에 "공통 조상 N편" 요약.
- [ ] **Step 3**: 통계 패널 — 우하단 접이식(기존 패널 스타일), `/api/graph/stats` 1회 fetch: 연도 미니 히스토그램(캔버스 24px)·Area 도넛·미읽음 %·스텁 Top5(클릭→해당 스텁 포커스)·needsLlm 잔량·**괴리 Top3**("서재는 세계보다 이 논문을 높게 본다" 문구+괴리값).
- [ ] **Step 4**: L2 카드 확장(lineage-card) — 기존 tier 뱃지에 더해: `구현 형제 N편`(repoKeys 교집합), `성격: 방법 62%`(intentProfile), `세대 깊이 +6.5y`(generationDepth), `코드 ★16.8k` `모델 N`(위성 수치). 데이터는 stats+G2Node에서.
- [ ] **Step 5**: 전체 테스트·tsc 후 커밋 `feat: 리플레이·비교(공통 조상)·통계 패널·카드 확장 (E-2 §1.9)`.

### Task 11: 최종 통합 검증

- [ ] **Step 1**: `npx tsc --noEmit && npx vitest run` 전체 클린.
- [ ] **Step 2**: view3.ts에서 미사용이 된 laneSectors·initialAngle·routeCitationPath를 grep으로 확인 후 제거(다른 참조 남아 있으면 유지·보고).
- [ ] **Step 3**: 육안 검수 목록 작성(ROADMAP "사용자 육안 E2E 잔여" 갱신): 섹터 판독·회전 정지·지평선 왕복·L0→L2 전환·금/청 점화·모드 전이·리플레이·비교·오버레이·통계 패널·스텁 수집.
- [ ] **Step 4**: ROADMAP 현재 상태에 E-2 완료 한 줄, 커밋 `feat: E-2 특이점 지도 완성 — 검수 목록·문서 갱신`.

---

## Self-Review 결과

- 스펙 §1 커버리지: 1.1(T2·5)·1.2(T1·5)·1.3(T3·6)·1.4(T6)·1.5(T5·6 LOD/섹터 격리 — 섹터 라벨 클릭 격리는 T5 Step 2 라벨에 클릭 핸들러 포함할 것)·1.6(T9)·1.7 채널 6종(위성·혜성·스텁=T8, 리플레이·비교=T10, 지평선=T7)·1.9(T0·T4·T10) — 갭 없음. §1.8 후보 풀은 의도적 비구현.
- 타입 일관성: makeRadialScale/coreRadius/jitterPhase/jitterAt(T1) ↔ T5 사용, buildSectors/assignAngles/seriateAreas(T2) ↔ T5, edgeLod/spiralPath/bundleGroups(T3) ↔ T6·T9, computeMapStats(T4) ↔ T10 — 명칭 일치 확인.
- 플레이스홀더: Task 1 테스트 코드 내 오타 유도 줄(`mkaeOrTypo`)은 바로 아래 실코드로 대체 명시 — 작성 시 실코드 사용. 그 외 "적절히" 류 표현 없음(전 수치 상수표 참조).
