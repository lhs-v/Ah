# G-1: 색 채널 정합 (위성색 반납·도넛 라벨·전모드 Area 범례) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.

**Goal:** Area 진화(parentSlug·강등)를 구현하기 **전에**, 색이 실제로 정보를 전달하는지를 성립시킨다. 오늘 6색에서도 판독 불가·오독 유발인 3곳을 결정론으로 수리한다. LLM 0·스키마 변경 0·`parentSlug` 무관.

**실측 근거(2026-07-25, 코드·DB 직접 확인):**
1. **위성이 Area 색을 훔쳐 쓴다(오독)** — `graph3-client.tsx:39-40`의 `LEGEND.satModel = "#f2994a"`는 **`HUE.generative`와 완전 동일 리터럴**, `satDataset = "#5ecb8a"`는 **`HUE.vision`과 동일**. 렌더 주석이 스스로 `// 모델: 주황(Generative 톤)`·`// 데이터셋: 녹(Vision 톤)`이라 인정한다(:2690-2691). 추가로 `satRepo = "#cbd2ea"`는 **`HUE.foundations = "#8a9bb5"`와 같은 회청 대역**. → 지도에서 궤도 점 하나가 "생성모델 논문"인지 "HF 모델 아티팩트"인지 구분되지 않는다.
2. **통계 도넛이 색 단독 채널** — `:3110` `width={72} height={72}` 아크에 **텍스트 라벨이 없다**. 72px·무라벨이면 6색이어도 어느 조각이 무엇인지 알 수 없다.
3. **비계보 4모드에 Area 범례가 없다** — Area 칩 행이 `mode === "geneology"` 전용(`:1880` 주석 "계보 모드 전용 — 섹터가 계보 배치 전제")인데 **"분야색" 토글은 전 모드에서 작동**한다(`LegendRow ... label="별 = 논문(분야색 토글=내 Area색)"`, `:74`). 토글을 켜면 색은 바뀌는데 키가 없다.

**Architecture — 왜 "위성색 재배정"이 아니라 "색 채널에서 퇴출"인가(중요):**
- 위성색을 팔레트 밖 다른 hue로 옮기면 **색 예산을 계속 먹는다**(6색 중 2칸 유지). Area는 최상위 6색을 다 쓸 예정이므로 위성이 색 채널에 남아 있으면 언젠가 반드시 재충돌한다.
- 위성은 "이 논문에 딸린 자원이 있다"는 **부가 정보**이고 Area는 **본질 분류**다. 같은 채널(색)을 다툴 이유가 없다 → 위성을 **단일 무채 밝은색 + 모양 3종**으로 옮기면 색 예산을 **영구 반납**한다.
- 모양은 1.5px에서도 실루엣이 구분되는 조합만 쓴다: **채운 원 / 채운 사각 / 윤곽 원**(채움-윤곽 대비 + 원-각 대비). 크기 인코딩(레포=stars log)은 그대로 보존.
- **재발 방지는 계약 테스트로 못박는다** — `anchor-color.test.ts`의 **hue-gap 계약 테스트 패턴을 그대로 재사용**한다(새 검증 방식 발명 0). 위성 색이 `HUE`의 어떤 값과도 같지 않을 것 + 최소 거리 확보.
- `LEGEND`가 "렌더 코드와 동일 리터럴, 이중화 시 여기만 갱신"이라고 선언(:33-34)하지만 **실제로는 렌더가 리터럴을 따로 갖고 있다**(:2690-2691이 `LEGEND`를 참조하지 않음). 이번에 **렌더가 `LEGEND`를 참조하도록 수렴**해 이중 원천을 제거한다(축 A 정규화·D-1과 동일 패턴).
- `lineage-card.tsx:47,209`가 "위성 색과 1:1(지도 위 점의 범례를 카드가 겸한다)"이므로 **같은 커밋에서 동기**한다. 안 하면 카드와 지도가 서로 다른 인코딩을 주장한다.

**Tech Stack:** Vitest·PGlite(`createTestDb`). 커밋 BOM-safe(**Write 도구로** `.git/CM` 작성·`printf` hex escape 금지), 트레일러 `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.

---

## Task 1: 위성을 색 채널에서 퇴출 — 단일 무채색 + 모양 3종 + 충돌 계약 테스트

**Files:** `src/app/graph/graph3-client.tsx`(LEGEND·LegendRow·위성 렌더) · `src/app/graph/lineage-card.tsx`(자원 줄) · `tests/graph/satellite-encoding.test.ts`(신규)

- [ ] **Step 1 — 실패 테스트 먼저.** `tests/graph/satellite-encoding.test.ts`:
```typescript
import { SAT_COLOR, SAT_SHAPE } from "@/app/graph/satellite-encoding";
import { MY_AREA_SEED } from "@/classify/my-areas";

it("위성 색은 어떤 Area hue와도 동일하지 않다(색 예산 반납)", () => {
  const areaHues = new Set(MY_AREA_SEED.map((a) => a.hue.toLowerCase()));
  expect(areaHues.has(SAT_COLOR.toLowerCase())).toBe(false);
});
it("위성 색은 모든 Area hue와 충분히 밝기 차이가 난다(회청 근접 재발 방지)", () => {
  // anchor-color.test.ts 의 hue-gap 계약 패턴 재사용.
  // 위성은 무채 고명도이므로 '명도 차 ≥ 임계' 를 계약으로 못박는다(hue 무의미).
  for (const a of MY_AREA_SEED) expect(luminanceGap(SAT_COLOR, a.hue)).toBeGreaterThanOrEqual(0.18);
});
it("위성 3종은 서로 다른 모양으로 구분된다(색 아님)", () => {
  const shapes = Object.values(SAT_SHAPE);
  expect(new Set(shapes).size).toBe(shapes.length);
});
```
- [ ] **Step 2 — 실패 확인 → 구현.**
  - **`src/app/graph/satellite-encoding.ts` 신규**(순수 상수 모듈 — 지도·카드·범례·테스트의 **단일 원천**):
    ```typescript
    /** 위성 인코딩(G-1): 색은 Area 팔레트에서 영구 반납했다 — 구분은 모양으로만 한다.
     *  이전: 모델=#f2994a(=HUE.generative)·데이터셋=#5ecb8a(=HUE.vision) → 지도에서 Area 색과 오독. */
    export const SAT_COLOR = "#e8edff";  // 무채 고명도 1색(어느 Area hue보다 밝다)
    export const SAT_SHAPE = { repo: "disc", model: "square", dataset: "ring" } as const;
    export type SatShape = (typeof SAT_SHAPE)[keyof typeof SAT_SHAPE];
    ```
    - `luminanceGap`도 이 모듈에 순수 함수로 두거나 테스트 로컬 헬퍼로. **선택 기준: 프로덕션이 쓰지 않으면 테스트 로컬**(죽은 코드 금지).
  - `LEGEND`에서 `satModel`·`satDataset` **색 키를 제거**하고 `sat: SAT_COLOR` 단일 키로. `satRepo`도 `SAT_COLOR`로 통일.
  - `LegendRow`의 `kind`에 **`"square"` 추가**(9×9 `borderRadius: 2`). 범례 3줄을 모양으로 갱신:
    `disc = 공식 레포(크기=stars)` · `square = HF 모델` · `ring = HF 데이터셋`.
  - 위성 렌더(`:2687-2700`)를 `{ shape, rad }`로 변경하고 **`SAT_COLOR`를 참조**(리터럴 이중화 제거):
    - `disc` — 기존 `arc` + `fill`(반경 = `1.5 + log10(1+stars)/2` 보존)
    - `square` — `ctx.fillRect(sx - s, sy - s, s*2, s*2)`, `s = 1.4 / globalScale` 상당(디스크와 시각 면적 비슷하게)
    - `ring` — `arc` + `ctx.lineWidth = 0.6/globalScale` + `stroke`(채움 없음)
    - `globalAlpha 0.85`·궤도·120° 위상은 **불변**(진동 동행 계약 유지).
  - `lineage-card.tsx`: `:47` 주석과 `:209` 자원 줄 견본을 **모양 1:1로 동기**(CSS — `border-radius: 50%` / `2px` / `border`만). 색은 `SAT_COLOR` 하나.
- [ ] **Step 3 — 통과 확인.** `npm test` + `npx tsc --noEmit`.
- [ ] **Step 4 — Commit** `feat: G-1 위성 인코딩을 색→모양으로(Area 색 예산 2칸 영구 반납)·LEGEND 단일 원천화`

---

## Task 2: 통계 도넛에 Top3 텍스트 — 색 단독 채널 해소

**Files:** `src/app/graph/graph3-client.tsx`(통계 패널 `:3017-3115`) · 테스트

- [ ] **Step 1 — 실패 테스트.** 도넛 데이터에서 Top3 라벨을 뽑는 **순수 함수**를 먼저 만든다(캔버스는 테스트 불가 → 로직만 분리하는 것이 요점):
```typescript
import { topAreaLabels } from "@/graph/area-legend";
it("편수 내림차순 Top3를 반환하고 나머지는 '기타 N'으로 접는다", () => {
  const r = topAreaLabels([{slug:"lm",name:"언어모델",hue:"#6f9dff",count:50}, /* ... */], 3);
  expect(r.rows.map(x=>x.name)).toEqual(["언어모델","비전","RL/에이전트"]);
  expect(r.restCount).toBe(5);   // Top3 밖 합계
});
it("0편 Area는 아예 제외한다(빈 섹터가 범례를 오염시키지 않게)", () => { /* ... */ });
```
- [ ] **Step 2 — 구현.** `src/graph/area-legend.ts` 신규(순수). 통계 패널에서 도넛 `<canvas>` **아래**에 Top3 줄 렌더: `[색점] 언어모델 50` × 3 + `기타 N`. 폰트·간격은 패널 기존 스타일 재사용(새 디자인 토큰 발명 금지).
- [ ] **Step 3 — Commit** `feat: G-1 통계 도넛에 Top3 텍스트 라벨(색 단독 채널 해소)`

---

## Task 3: 전 모드 Area 범례 — 분야색 토글이 켜지는 곳엔 키가 있어야 한다

**Files:** `src/app/graph/graph3-client.tsx`(LegendPanel) · 테스트

- [ ] **Step 1 — 구현 판단(먼저 읽고 결정).** `:1880`의 Area 칩 행은 **격리 토글 기능이 붙어 있고** 섹터 배치를 전제한다 → **비계보 모드에서 칩 행을 켜지 않는다**(기능 충돌·좌표 전제 붕괴). 대신 **`LegendPanel`에 "분야색" 절을 추가**한다(읽기 전용 키·모드 무관·클릭 없음).
- [ ] **Step 2 — 구현.** `LegendPanel`에 `areas` prop(`{slug,name,hue,count}[]`)을 받아, **`topAreaLabels`(Task 2와 동일 함수) 결과를 그대로 재사용**해 색점+이름 줄을 렌더. 계보 모드에서는 칩 행과 중복이므로 **`mode !== "geneology"`일 때만** 이 절을 보인다(중복 표시 금지).
- [ ] **Step 3 — 테스트.** `topAreaLabels` 재사용이므로 새 로직 테스트는 불필요. **범례 절 노출 조건**만 못박는다(계보=숨김·나머지 4모드=표시).
- [ ] **Step 4 — Commit** `feat: G-1 비계보 4모드 범례에 분야색 키 추가(topAreaLabels 재사용)`

---

## Task 4: 통합 + 병합

- [ ] `npm test` 전량 통과 + `npx tsc --noEmit` 클린.
- [ ] **브라우저 실측**(preview_start → `/graph`): ① 위성 3종이 모양으로 구분되고 Area 노드색과 혼동되지 않는지(zoom≥0.5에서 확대 스크린샷) ② 통계 도넛 아래 Top3 텍스트 ③ 모드를 계보→다른 모드로 바꿨을 때 범례에 분야색 절이 나타나고 계보에서는 사라지는지 ④ 콘솔 에러 0.
- [ ] master 병합(`--no-ff`)·브랜치 삭제. 스펙 §9 기록.

## Self-Review 메모
- **색 예산 회계**: 위성 퇴출로 `generative`·`vision` hue가 Area 전용으로 회복된다. 다만 **Area 편수 문제는 이 작업으로 해결되지 않는다**(generative 0편은 별개 원인 — 아래).
- **⚠️ 이번 작업 범위 밖의 발견을 스펙에 반드시 기록**: `image-generation`(primary 4편)·`3d-generation`(1편)이 **vision에 매핑**돼 `generative` Area가 0편이 됐다. 원인은 F-1이 아니라 **`MY_AREA_SEED`의 축 혼재** — `vision·lm·audio·multimodal`은 **모달리티** 축, `generative·rl-agents·foundations`는 **방법론** 축이라 `image-generation`이 두 축에 걸치고 CWC 사실(모달리티)이 이겼다. 이는 "Diffusion 논문과 ViT 논문을 같은 섹터에 둘 것인가"라는 **연구지도 축 결정**이고 결정론으로 답할 수 없다 → **Pass C 재구성의 1순위 입력**으로 남긴다(오늘 밤 96편 노트 생성 후 재료 확보).
- **`parentSlug`·강등·좌석교환은 여전히 미구현** — 이 플랜은 그것들의 선행 조건(색이 정보를 전달함)을 만들 뿐이다.
- 위성 모양 전환은 **되돌리기 쉬운 변경**(단일 모듈 상수 + 렌더 분기)이라 사용자가 색을 선호하면 즉시 복귀 가능. 단 그 경우에도 **Area 팔레트 밖 hue**로만 복귀해야 한다(계약 테스트가 강제).
