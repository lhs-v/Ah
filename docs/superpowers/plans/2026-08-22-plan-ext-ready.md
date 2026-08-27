# E 확장 준비 구현 플랜

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) 구문.

**Goal:** 확장 비용을 grep 규율에서 tsc 강제로 — kind 디스패치·Pass B 채널 디스크립터·V 라인 범용화·레인 칩 추출. **전 구간 순수 리팩터(동작·프롬프트 바이트 불변), 기존 테스트 1680이 1차 계약.**

**Architecture:** 스펙 `docs/superpowers/specs/2026-08-22-e-extension-readiness-design.md`가 진실 원천(§2~§6). 도메인 규약은 `docs/ARCHITECTURE.md` §1·§2(E1=K·E 접점, E2=K, E3=V(K), E4=E 화면 — kind 확장 공동 사이클 규약의 첫 적용).

**Tech Stack:** 기존 그대로. 무력화의 대체물 = **컴파일 실험**(임시 kind/검증기 추가 → tsc 빨강 자리 실측·기록 → 제거 — 그 기록이 E5 체크리스트 재료).

> **사이클 완료(2026-08-23)** — E1~E5 전부 이행, 커밋 8개, 테스트 1680→1689, master 병합. 실측 기록은
> ARCHITECTURE §2 "확장 체크리스트"가 정본. **플랜 정정 2건**(구현 중 실측으로 드러난 이 문서의 오류):
> ① E-Task 1 Step 2의 "명사 라벨" 지시는 terms.ts G-3 소유와 충돌 — ENTITY_NOUN은 리뷰에서 제거
> (라벨은 props·tKo). ② E-Task 2의 "task/concept=resolveNewConcepts" 문언 중 task는 사실과 다름 —
> 실코드는 task 무게이트였고 순수 리팩터 계약에 따라 dedup:null로 표면화(게이트 신설은 별도 판단 이월).

## 전제 — 확인된 사실 (구현자 재확인 불요)

- kind 삼항 실측 목록(스펙 §2 표 — 아키텍처 판독의 20자리/13파일 중 디스패치 전환 대상 ~10곳).
- Pass B 3중 복제 실측: ingest-note.ts:134-189 루프 3벌 · approve-suggestion.ts 함수 3벌(벤치마크판 주석이 "완전 동형" 자인) · context-package.ts linked 조회 3쌍.
- V 범용화 8항목 실측(verify 판독): VERIFIERS 죽은 추상(이중 조립 verifier.ts:65·run-verify.ts:207)·auto 인입 직결(run-verify.ts:227-229)·OUTCOME_KEY가 BenchmarkApplyOutcome 직결·countVerifyTargets가 selectBenchmarkTargets 직결(run-verify.ts:189-193).
- 허브 레인 칩: papers/[id]/page.tsx:211-395 — 개념(306-334)·벤치마크(337-365) 블록은 목적지만 다른 완전 동형.
- 클라 번들 규율: 클라 컴포넌트는 schema **값** import 금지(type-only) — 기존 type import 관례 준수.
- 러너는 체크아웃 브랜치를 돎 — 개발 중 비활성(코디네이터 관할), 브랜치 `ext-ready`.

## 파일 구조

```
src/classify/entity-kind-tables.ts   # 신설(서버) — kind 디스패치 테이블 모음(테이블 객체·쿼리 조각·메시지)
src/app/entity-kind-ui.ts            # 신설(클라 안전) — href·라벨·렌더러 선택 테이블(문자열·컴포넌트만)
src/notes/note-channels.ts           # 신설 — Pass B 채널 디스크립터 3종(NoteChannel 타입 + 목록)
src/verify/…                         # verifier.ts 계약 확장·run-verify 일반화·benchmark/ 이사(조립·타입·약어 채널·kindForHost)
src/app/papers/[id]/entity-lane-chips.tsx  # 신설 — 레인 칩 컴포넌트
```
수정: 스펙 §2 표의 10파일 + ingest-note·approve-suggestion·context-package + verify 6파일 + papers/[id]/page.tsx.

---

### E-Task 1: kind 디스패치 전환 (스펙 §2 — K·E 접점)

**Files:** Create `src/classify/entity-kind-tables.ts`·`src/app/entity-kind-ui.ts` · Modify 스펙 §2 표의 10파일 + `src/notes/run-pass-d.ts`(baselinePaperIds 개명 동반) · Test 기존 파일들 절 추가(전환 자리별 기존 테스트가 바이트 불변 증명)

- [ ] **Step 1**: 서버 테이블 모듈 신설 — linkedEntities용 {linkTable, entityTable, 컬럼}·loadCwcDescription 정책·NOT_FOUND 메시지·idsOf/nameOf 재료·passDAllowedTools를 `Record<EntityKind, …>`로. `ENTITY_KINDS`(EntityKind 전수 배열 — selectEnrichTargets가 이것을 순회, 하드코딩 제거).
- [ ] **Step 2**: 클라 테이블 모듈 신설 — href 빌더·명사 라벨·Markdown 렌더러 선택. entity-sections-view·entity-feed가 소비(서버 모듈 import 금지 — 머리주석 규율).
- [ ] **Step 3**: 소비 10파일 전환(삼항 제거) — 파일마다 기존 표적 테스트 초록 확인. prompts의 noun·sectionLabel도 테이블 완전 전환(바이트 불변은 기존 라벨 긍정 단언·부정 단언 트립와이어가 증명).
- [ ] **Step 4**: `EnrichTarget.allPaperIds` → `baselinePaperIds` 개명(capEnrichTarget 이후 의미 — 소비처 전수는 tsc가 잡음, 도크 갱신).
- [ ] **Step 5: 컴파일 실험** — schema enum에 임시 `"author"` 추가 → `npx tsc --noEmit` 빨강 자리 **전수 기록**(보고에 목록) → 제거 → tsc 0. 기대: 신설 테이블 2모듈·기존 라벨 맵들이 전부 빨강, selectEnrichTargets는 ENTITY_KINDS 파생이라 자동 수용.
- [ ] **Step 6: 전량(1680) + tsc 0 + Commit**

### E-Task 2: Pass B 채널 디스크립터 (스펙 §3 — K)

**Files:** Create `src/notes/note-channels.ts` · Modify `src/notes/ingest-note.ts`·`approve-suggestion.ts`·`context-package.ts` · Test 기존 3파일 의식적 통합(채널별 대표 계약 각 1건 존치 + 공통 루프 테스트)

- [ ] **Step 1**: NoteChannel 타입·3채널 기술자(차이 표면화: dedup 함수(concept/task=resolveNewConcepts·benchmark=resolveNewBenchmarks)·origin 정책·inbox kind·payload 키). 머리주석에 "채널 +1 = 기술자 1개 + 계약 테스트" 계약.
- [ ] **Step 2**: ingestPassB 루프 3벌 → 기술자 순회 1벌(coalesce·재상정 가드·적립 의미 바이트 불변 — 기존 테스트 전량이 증명). approve 3벌 → 공통 함수 + 기술자(실존 검증→dedup→생성/링크→quotes coalesce→approvedAs). context-package 조회 3쌍 → 순회.
- [ ] **Step 3**: 테스트 의식적 통합(갱신 근거 주석 — "동형" 복제 단언을 공통 루프 1벌 + 채널별 차이 계약(dedup 규칙·origin)로).
- [ ] **Step 4: 컴파일 실험** — 임시 4번째 기술자(빈 스텁) 추가 → 루프·승인 디스패치가 타입만으로 수용하는지 확인·기록 → 제거.
- [ ] **Step 5: 전량 + tsc + Commit**

### E-Task 3: V 라인 범용화 (스펙 §4 — V)

**Files:** Modify `src/verify/verifier.ts`(계약 확장)·`run-verify.ts`(목록 루프화·구체물 이사) · Move `createBenchmarkVerifier`·구체 타입 → `src/verify/benchmark/`(파일 배치는 구현자 판단)·local-evidence의 약어 채널·kindForHost → benchmark/ · Test tests/verify 갱신(동작 바이트 불변 — 58+ 전량 초록이 증명)

- [ ] **Step 1**: 계약 확장 — applyAutoApprove/applyAutoReject 멤버·`VerifyOutcome` 공통 반환(outcome 어휘·카드 수)·팩토리 목록 `VERIFIER_FACTORIES`(deps 주입형 — 죽은 VERIFIERS 대체).
- [ ] **Step 2**: runVerify 목록 루프 일반화(T·V 불문 — 집계는 VerifyOutcome, 로그 라벨은 검증기 kind 접두, countVerifyTargets는 목록 합산, 예산은 목록 순서 소진·근거 주석). 요약 키 집합 불변(satisfies 트립와이어 무변).
- [ ] **Step 3**: 이사 — 벤치마크 조립·타입·약어 채널·kindForHost를 benchmark/ 아래로, local-evidence에는 extractFootnoteUrls만 잔류(머리주석: 범용 조각의 근거).
- [ ] **Step 4: 컴파일 실험** — 빈 스텁 둘째 검증기를 목록에 임시 등록 → 러너·집계·로그가 타입만으로 수용 확인·기록 → 제거.
- [ ] **Step 5: 전량 + tsc + Commit**

### E-Task 4: 허브 레인 칩 추출 (스펙 §5 — E 화면)

**Files:** Create `src/app/papers/[id]/entity-lane-chips.tsx` · Modify `papers/[id]/page.tsx`(3벌 → 컴포넌트 3호출) · Test Create `tests/home/entity-lane-chips-render.test.tsx`

- [ ] **Step 1**: 렌더 테스트 선작성(RED — 3레인 동형·빈 레인 블록 생략·href) → 컴포넌트 추출(스타일 바이트 이동 — 시각 불변) → GREEN.
- [ ] **Step 2: 무력화 1건**(빈 레인 생략 가드 제거 → 그 테스트만 빨강) **+ 전량 + tsc + curl 실측**(허브 1편 GET — 렌더 200) **+ Commit**

### E-Task 5: 운영·정본 (코디네이터 전담)

- [ ] 브랜치 `ext-ready` 시작 시 러너 비활성 → 사이클 종료 시 재활성
- [ ] E-Task 1·3의 컴파일 실험 기록으로 ARCHITECTURE에 **"새 kind 체크리스트"** 절 작성(tsc가 잡는 자리 vs 수동 자리 이분 — 스펙 §6)
- [ ] 위험 대장 🟠 R5·R6·R7·R8·R11 해소 표시 · E 사이클 완료 기록 · master 병합 · 통합 검문 4항

## Self-Review 메모

- **스펙 커버리지**: §2→T1 / §3→T2 / §4→T3 / §5→T4 / §6→T5 / §7 전략→각 태스크 Step·T5 / §8 위험→표면화 원칙(T2 Step 1)·분리 규율(T1 Step 2)·기존 트립와이어 / §9 범위 밖 침범 없음.
- **타입 일관성**: EntityKind는 schema 파생 단일 원천(신설 테이블 2모듈 다 여기서) · NoteChannel의 테이블 필드는 drizzle 실물 객체(서버 모듈) · VerifyOutcome은 기존 outcome 어휘(apply.ts 도크의 매핑 포함) 재사용.
- **⚠ 순수 리팩터의 함정**: 공통화가 의미를 뭉개는 것 — 각 태스크의 "바이트 불변은 기존 테스트가 증명" 조건이 게이트이고, 채널·kind별 차이는 반드시 기술자/테이블 필드로 표면화(숨은 if 금지).
- **커널 접촉 0 예상**: schema enum은 소비만(컴파일 실험의 임시 추가는 커밋 밖). 요약 키·SECTION_KEYS 무변.
