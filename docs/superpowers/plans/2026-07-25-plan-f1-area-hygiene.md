# F-1: Area 위생 즉시 수리 (색 자리·상한·다리) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.

**Goal:** LLM 없이 오늘 당장 고칠 수 있는 3건 — ① 새 Area가 조용히 회색이 되는 실버그 ② 코드/스펙 상한 불일치 ③ 회색으로 낙하한 논문 회수(다리 메우기). 목적 ①("비슷한 부류를 함께 보기")에 직접 기여.

**실측 근거(2026-07-25)**: PALETTE 6색 전부 소진 → `executeSplit`의 `?? MISC_HUE` 폴백이 **새 Area를 misc와 동일 회색으로** 만들고 "색 자리 없음"을 은폐. 코드 `CAP=8` vs 스펙 6+misc=7(2 어긋남·split 1회가 그대로 통과해 9섹터). taskAreaMap 미매핑 task 25개 → **색 없이 낙하한 논문 20편**(primary 없음 15 + 미매핑 task 5편).

**Architecture — §5e와 충돌하지 않는 다리 메우기(중요):**
- 다리를 메우는 규칙으로 **하드코딩 `SEED_RULES`(이름 regex)를 쓰지 않는다.** 대신 **CWC의 분류 사실**(`tasks.areaCwcId`)을 쓴다 — §6b "CWC = 기본값 계층"과 정합하고 regex보다 근거가 강하다.
- 실측 대응(기존 매핑 학습): `1=Vision→vision`(17:3) · `2=Language→lm`(7:1:1) · `6=Audio→audio`(5:2) · `9=Video→vision`(8:1) 은 **지배적** → 결정론 매핑 가능. **`3=General`·`8=Other`·null 은 CWC 자체 catch-all이라 모호**(General → rl-agents 5·lm 3·vision 2) → **결정론 금지·사람 판단**.
- 편수를 가진 미매핑 5개(`math` 5편·`world-models` 4·`exploration-and-sparse-rewards` 2·`healthcare` 1·`procedural-generalization` 1)가 **전부 모호 그룹**이다 → 이 5건만 인박스에 올린다(0편 고아 20건은 노출하지 않는다 — 앞선 감사 "25건 중 20건은 무의미한 고아"와 일치).
- `taskAreaMap.source`에 `cwc_area`를 신설해 **provenance를 정직하게** 구분(seed=regex / cwc_area=CWC 사실 / inbox=사람). text-enum이라 마이그레이션 불필요.

**Tech Stack:** Vitest·PGlite(`createTestDb`). 커밋 BOM-safe(**Write 도구로** `.git/CM`·printf hex escape 금지), 트레일러 `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.

---

## Task 1: 색 자리 없음을 정직하게 실패시키고 상한을 정합
**Files:** `src/classify/evolution.ts` · `src/db/schema.ts`(주석) · `tests/classify/evolution.test.ts`

- [ ] **Step 1 — 실패 테스트.**
```typescript
it("팔레트 소진 시 executeSplit은 회색으로 성공하지 않고 거부한다(색 자리 없음)", async () => {
  // 시드 8행(비-misc 7) 상태에서 split 승인 시도
  // → { ok:false, error: 색 자리 없음 } 이고 my_areas가 늘지 않았음을 확인
});
it("최상위 상한은 6(비-misc)이다 — 7번째 신설은 거부", async () => {
  // TOP_CAP 정합 확인. 기존 "상한 8" 테스트(evolution.test.ts:116-127)를 이 계약으로 갱신.
});
```
- [ ] **Step 2 — 실패 확인 → 구현.**
  - `evolution.ts:121-122`의 `PALETTE.find(...) ?? MISC_HUE`에서 **MISC_HUE 폴백 제거** → 미사용 색이 없으면 `{ ok:false, error: "색 자리 없음 — 기존 분야 반납(강등·병합) 먼저" }`. (라우트가 이미 409로 전달하므로 UX 훅이 생긴다.)
  - `CAP = 8` → **`TOP_CAP = 6`**(비-misc 최상위)로 이름·값 변경 + `schema.ts:430` 주석 동시 수정(코드·문서 이중 원천 제거).
  - ⚠️ **현재 비-misc 7 > 6이라 즉시 초과 상태**다. **자동 강등은 절대 금지** — 초과는 신설을 거부하는 데만 쓰고, 정리는 사람 결정(F-2 이후 좌석 교환)으로 남긴다. 초과 상태에서 기존 기능이 깨지지 않는지 확인(조회·렌더는 상한과 무관).
- [ ] **Step 3 — 통과 + Commit** `fix: F-1 색 자리 없음을 정직 실패로(회색 폴백 제거)·상한 TOP_CAP=6 정합`

---

## Task 2: 다리 메우기 — CWC 사실 기반 결정론 + 모호분만 인박스
**Files:** `src/classify/area-bridge.ts`(신규 순수 함수) · `src/classify/my-areas.ts`(mapAllTasks 우선순위) · `src/db/schema.ts`(taskAreaMap.source enum) · 테스트

- [ ] **Step 1 — 순수 함수 실패 테스트.** `tests/classify/area-bridge.test.ts`:
```typescript
import { areaFromCwcArea, CWC_AREA_TO_MY_AREA } from "@/classify/area-bridge";

it("CWC area가 지배적으로 대응되는 것만 결정론 매핑한다", () => {
  expect(areaFromCwcArea("1")).toBe("vision");   // Vision
  expect(areaFromCwcArea("2")).toBe("lm");       // Language
  expect(areaFromCwcArea("6")).toBe("audio");    // Audio
  expect(areaFromCwcArea("9")).toBe("vision");   // Video
});
it("CWC 자체 catch-all(General·Other)과 null은 매핑하지 않는다(모호 — 사람 판단)", () => {
  expect(areaFromCwcArea("3")).toBeNull();  // General → rl-agents 5·lm 3·vision 2 (모호)
  expect(areaFromCwcArea("8")).toBeNull();  // Other
  expect(areaFromCwcArea(null)).toBeNull();
});
```
- [ ] **Step 2 — 실패 확인 → 구현.** `area-bridge.ts`: `CWC_AREA_TO_MY_AREA` 상수 테이블(1→vision·2→lm·6→audio·9→vision) + `areaFromCwcArea(areaCwcId)`. **주석에 실측 근거를 남긴다**(각 CWC area의 기존 매핑 분포와 왜 3·8·null을 제외했는지).
- [ ] **Step 3 — `taskAreaMap.source`에 `cwc_area` 추가.** `schema.ts`의 enum에 `"cwc_area"` 삽입 + 주석(`cwc_area=CWC 분류 사실 / seed=이름 regex 폴백 / inbox=사람 승인`). text-enum이라 `db:generate`는 "No schema changes"가 정상.
- [ ] **Step 4 — `mapAllTasks` 우선순위 변경(TDD).** 지금은 `seedRuleArea`(regex) 단독이다. **CWC 사실 우선**으로:
  1. `areaFromCwcArea(task.areaCwcId)` → 있으면 `taskAreaMap{source:"cwc_area"}`
  2. 없으면 기존 `seedRuleArea`(regex) → `source:"seed"`(§5e대로 **콜드스타트 폴백** 역할)
  3. 그것도 misc면 기존처럼 인박스(`unmapped_task`)
  - **이미 매핑된 행은 건드리지 않는다**(`source='inbox'`·`manual` 사람 승인 보존 — 가드레일 ③).
  - 테스트: areaCwcId 있는 task는 `cwc_area`로, 없는 task는 `seed`로, 모호(General)면 regex 폴백을 타는지.
- [ ] **Step 5 — 인박스 노출을 "편수 있는 것"으로 제한.** `src/app/inbox/inbox-data.ts`의 `unmapped` 섹션에서 **논문 0편인 고아 task는 제외**(앞선 감사: 25건 중 20건이 코퍼스 0편 고아). 정직 표기: 섹션 헤더에 `(코퍼스에서 쓰이는 것만 — 고아 N건 숨김)`. 테스트로 고정.
- [ ] **Step 6 — 실행·실측.** `mapAllTasks`를 실제로 돌려(임시 tsx 또는 기존 `/api/classify {seed:true}` 경로 — **후자는 다른 시드도 함께 도니 임시 스크립트가 안전**) 전후를 보고:
  - taskAreaMap 행 수·source 분포(전: seed 60·inbox 1)
  - **회색 낙하 논문 수 변화**(전: 미매핑 task 5편분)
  - Area별 편수 변화·미매핑 task 남은 수(모호분만 남아야)
  - 임시 스크립트 삭제.
- [ ] **Step 7 — Commit** `feat: F-1 다리 메우기 — CWC 분류 사실 기반 결정론 매핑(source=cwc_area)·고아 인박스 숨김`

---

## Task 3: 통합 + 병합
- [ ] `npm test` + `npx tsc --noEmit` 클린.
- [ ] 브라우저: 지도에서 회색(기타) 섹터가 줄고 Area 섹터가 늘었는지·에러 0. `/inbox` 미매핑 섹션이 편수 있는 것만 보이는지.
- [ ] master 병합(--no-ff)·브랜치 삭제. 스펙 §9 기록(회색 폴백 제거·TOP_CAP·CWC 사실 기반 다리·실측 전후).

## Self-Review 메모
- **§5e 정합**: `SEED_RULES`를 되살리는 것이 아니라 **CWC 사실을 위에 얹고 regex를 폴백으로 격하**한다(§5e가 규정한 콜드스타트 역할과 정확히 일치). provenance는 `source`로 구분해 나중에 Pass C가 무엇을 덮어야 할지 알 수 있다.
- **모호분은 결정론이 손대지 않는다** — General·Other·null은 CWC 자신도 분류를 포기한 자리다. 여기에 regex를 적용하면 근거 없는 배정이 되므로 **사람(또는 Pass C)** 몫으로 남긴다. 편수 있는 5건만 인박스에 올려 승인 부담을 25→5로 줄인다.
- **자동 강등 금지**: TOP_CAP=6은 신설 거부에만 쓰고 기존 7개를 자동으로 내리지 않는다(색 안정·되돌리기 비용).
- 잔여(F-2 이후): 빈 색 2자리 정리(audio→multimodal 접기)·parentSlug·강등/승격/좌석교환·색 예산 보드·Pass C.
