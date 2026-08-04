# 개념·Task 층 분리 (CWC 원천 ↔ 우리 층) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.

**Goal:** 개념·task 페이지를 우리가 쓰고 고칠 수 있게 만드는 **선행 조건**을 놓는다 — CWC 재수확이 우리가 쓴 내용을 덮어쓰지 못하게 층을 나누고, 소비처가 그 층을 단일 함수로만 읽게 한다. 이 작업 자체는 내용을 쓰지 않는다(그건 후속 보강 패스의 일).

**실측 근거(2026-08-04):**
- `harvest-cwc.ts:25,46`이 재수확 시 `description`을 **명시적으로 갱신 대상에 포함**한다(`set: { name, slug, description, ... }`). 주간 러너(`Ah-WeeklyRunner`, 일요일 03:00)가 자동 실행하므로, 지금 구조에서 개념 설명을 보강하면 **다음 일요일에 사라진다.**
- 위험 범위 = `methods` 214종 + `tasks` 86종(`cwcId` 있음). `methods` 41종(`origin='promoted'`, `cwcId=null`)은 `onConflictDoUpdate({target: cwcId})`가 매칭하지 않으므로 안전 — 다만 그 41종은 **현재 description이 전부 비어 있다**(41/41).
- `description` 소비처는 4곳뿐: `concepts/[slug]/page.tsx:60,62` · `tasks/[slug]/page.tsx:71,73` · `lens-queries.ts:217,395`.
- **이 방향은 한 번 폐기된 적이 있다.** `ROADMAP:144` "동결 중: 위키 스텝(D-2c에서 '페이지=뷰'로 부활)". 그리고 동결된 `wiki_pages`(0행)를 남겨둔 것이 실사고를 냈다 — `buildSystemPackage.conceptSlugs`가 빈 테이블을 읽어 dedup이 무력화됐고 그게 "11개 신규 개념 오제안"의 직접 원인(spec:129). **같은 실수를 반복하지 않는 것이 이 플랜의 제약이다.**

**Architecture — 층을 어떻게 나누는가:**
- `description`은 **CWC 원천의 정직한 사본으로 유지**한다. 재수확은 지금처럼 자유롭게 덮어쓴다(코드 변경 0). 이것이 사용자 모델과 일치한다 — "CWC는 오로지 원천에 대한 것".
- 우리 층은 **새 컬럼**으로 신설한다. 이름은 구현자가 정하되 기준: ① `description`과 혼동되지 않을 것 ② 동결된 `wiki_pages`·`paper_methods.source='note'`와 어휘 충돌하지 않을 것 ③ "우리가 정리한 설명"임이 이름만으로 읽힐 것. (기본 제안: `curatedDescription` — 더 나은 이름이 있으면 근거와 함께 바꿔도 좋다.)
- **소비처는 컬럼을 직접 읽지 않는다.** `conceptDescription(row) → { text, source: "curated" | "cwc" | null }` 같은 단일 함수를 거친다. 이유 두 가지: ① 후속 보강 패스가 붙어도 소비처를 다시 안 고친다 ② 화면이 **출처를 표시**할 수 있다("CWC 원문" vs "정리됨") — 사용자가 요구한 투명성의 씨앗.
- **빈 채로 남는 것을 만들지 않는다.** 이 플랜은 컬럼만 만들고 끝나지 않는다 — 즉시 쓸 데가 있는 두 가지를 함께 넣는다: (a) `promoted` 41종은 재수확 위험이 없으므로 우리 층이 **지금 바로 유효한 저장 위치**다 (b) CWC 설명 변경 감지.

**Tech Stack:** Vitest·PGlite(`createTestDb`). 커밋 BOM-safe(**Write 도구로** `.git/CM`·`printf` hex escape 금지), 트레일러 `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.

---

## Task 1: 우리 층 컬럼 + 단일 접근 함수

**Files:** `src/db/schema.ts` · 새 모듈(예: `src/classify/entity-description.ts`) · 마이그레이션 · 테스트

- [ ] **Step 1 — 실패 테스트 먼저.** 접근 함수의 계약:
```typescript
it("우리 층이 있으면 그것을 쓰고 출처를 curated로 알린다", () => { /* ... */ });
it("우리 층이 없으면 CWC 원천으로 폴백하고 출처를 cwc로 알린다", () => { /* ... */ });
it("둘 다 없으면 text=null·source=null (빈 문자열을 내용으로 취급하지 않는다)", () => { /* ... */ });
```
- [ ] **Step 2 — 구현.** `methods`·`tasks`에 우리 층 컬럼(nullable text) 추가 + 접근 함수. `npm run db:generate` → 생성 SQL이 nullable ADD COLUMN 2개뿐인지 확인(파괴적 변경 0). BOM 확인 후 `npm run db:migrate`.
- [ ] **Step 3 — 소비처 4곳 전환.** `concepts/[slug]/page.tsx` · `tasks/[slug]/page.tsx` · `lens-queries.ts` 2곳이 **컬럼 대신 함수를 거치게**. 페이지는 출처를 작게 표기(예: 제목 옆 `CWC 원문` / `정리됨` — 기존 muted 스타일 재사용, 새 디자인 토큰 발명 금지).
- [ ] **Step 4 — Commit** `feat: 개념·task 설명을 CWC 원천 층과 우리 층으로 분리(단일 접근 함수)`

---

## Task 2: 재수확이 우리 층을 건드리지 않음을 계약으로 못박기

**Files:** `tests/ingest/harvest-cwc.*.test.ts`(기존 파일에 절 추가) · 필요 시 `harvest-cwc.ts` 주석

**이 Task가 이 플랜의 본체다.** 컬럼을 나눠도 나중에 누군가 `set:`에 우리 층을 추가하면 원위치다.

- [ ] **Step 1 — 실패할 수 있는 테스트를 쓴다.** PGlite로: 우리 층에 값이 있는 개념/task를 만들고 → CWC 재수확을 돌리고(같은 `cwcId`로 **다른** description을 주입) → **우리 층은 불변·`description`만 갱신**됨을 단언. task와 method 둘 다.
- [ ] **Step 2 — 실제로 잡는지 확인.** `harvest-cwc.ts`의 `set:`에 우리 층 컬럼을 **임시로 추가**해 테스트가 빨갛게 되는 것을 눈으로 본 뒤 되돌린다(계약이 진짜인지 검증 — 항등식 테스트를 만들지 않기 위함). 그 출력을 보고에 남긴다.
- [ ] **Step 3 — Commit** `test: CWC 재수확이 우리 층을 덮지 않는다는 계약`

---

## Task 3: CWC 설명 변경 감지

**Files:** `src/ingest/harvest-cwc.ts` · 테스트

지금은 재수확이 조용히 덮어써서 **upstream이 무엇을 바꿨는지 아무도 모른다.** 층이 나뉘면 비교가 가능해진다.

- [ ] **Step 1 — 판정 규칙을 순수 함수로.** "이전 `description` ≠ 새 `description`"인 항목 수를 센다. **주의: 첫 수확(이전 null)은 변경이 아니다** — `paper-events.ts`의 노이즈 게이트("신규 업로드의 첫 라벨은 뉴스가 아니다")와 같은 사상이므로 그 관례를 따른다. 테스트로 고정.
- [ ] **Step 2 — 기록.** `activity_log`에 남긴다(이미 존재·사용 중: `wiki_update` 97·`graph_update` 3). 새 테이블을 만들지 않는다. detail 예: `CWC 설명 변경 N건(methods M·tasks T)`.
- [ ] **Step 3 — Commit** `feat: CWC 재수확이 바꾼 설명 수를 기록(첫 수확은 변경 아님)`

---

## Task 4: 동결 `wiki_pages` 잔재 차단

**Files:** `src/app/api/papers/[id]/logic.ts` · `src/app/status/db-admin.tsx` · `src/db/schema.ts`(주석)

**테이블을 drop하지 않는다**(되돌리기 비용·별건 결정). 대신 **실패 모드를 없앤다** — 빈 테이블을 읽는 코드를 제거해, 앞으로 누구도 여기에 의존하지 못하게 한다.

- [ ] **Step 1 — 읽기 제거.** `logic.ts:30`의 `wikiPages` 카운트와 그것을 표시하는 `db-admin.tsx:106` 문구에서 위키 항목 제거. **`cleanup.ts`의 삭제 경로는 남긴다**(데이터가 있으면 지워야 하므로).
- [ ] **Step 2 — 스키마 주석 강화.** `wikiPages` 정의 위에 "동결(0행) — 개념층(`methods`/`tasks`)이 대체. **읽지 말 것**: 과거 `conceptSlugs`가 이 빈 테이블을 읽어 dedup이 무력화된 실사고가 있다(spec §9 2026-07-24)."
- [ ] **Step 3 — Commit** `chore: 동결 wiki_pages 읽기 경로 제거(빈 테이블 의존 재발 차단)`

---

## Task 5: 통합

- [ ] `npm test` 전량 통과 + `npx tsc --noEmit` 클린. 시작 시점 **1177**.
- [ ] **브라우저 실측**: `/concepts/<promoted 개념 하나>`와 `/tasks/<CWC task 하나>`에서 출처 표기가 각각 맞게 뜨는지(우리 층 비었으면 CWC / 둘 다 없으면 빈 상태 문구), 콘솔 에러 0. dev 서버는 `.claude/launch.json`.
- [ ] master 병합 금지 — 코디네이터가 리뷰 후 병합.

## Self-Review 메모
- **범위 밖(후속)**: 내용을 실제로 쓰는 보강 패스, 이력(actor·언제·왜) 테이블, 되돌리기 UI, 개념 페이지 IA 개편. 이 플랜은 그것들의 **선행 조건**만 놓는다.
- **이력 테이블을 지금 만들지 않는 이유**: 쓰는 쪽이 없는 테이블은 `wiki_pages`가 실증한 실패 모드다(빈 채로 남아 누군가 읽는다). 이력은 보강 패스와 **같은 커밋에서** 태어나야 한다.
- **`src/llm/index.ts`의 `wiki: "claude"` 태스크 라우팅**도 동결 잔재다. 후속 보강 패스가 이 슬롯을 재사용할지 새로 팔지 그때 정한다 — 이번엔 건드리지 않되 여기 기록해 둔다.
- 우리 층이 `promoted` 41종에 즉시 유효한 저장 위치라는 점이 이 플랜을 "빈 컬럼 만들기"가 아니게 한다.
