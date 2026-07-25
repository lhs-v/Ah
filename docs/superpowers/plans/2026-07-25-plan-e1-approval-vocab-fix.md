# E-1 (축 B): 승인 시 어휘 교정 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.

**Goal:** 개념/task 제안을 승인할 때 **slug·표시명을 교정**하고 **기존 유사 어휘를 보고 판단**할 수 있게 한다. 파편화 방어의 빈 칸을 채워 3단을 완성한다.

**Why(설계 구멍 — 덧붙이기 아님):** 지금 방어는 **생성 차단**(ingest의 dedup 게이트)과 **사후 정리**(mergeMethod)뿐이고 **중간(승인 시점)이 비어** 있다. 그래서 5편 리뷰가 실제 위험을 지목했다 — `atrous-algorithm`(정경 명칭은 dilated convolution)·`multi-scale-feature-maps`(정경이 아닌 서술구)가 **논문 고유 표현 그대로 카탈로그에 박히면** 나중에 정경 명칭 논문이 매칭 실패해 파편화된다. dedup은 **보수적 결정론 매칭**(토큰집합·prefix·alias)이라 의미 유사를 일부러 놓치므로(오병합 방지), 그 몫을 **사람이 승인 시점에** 처리하는 것이 설계상 맞다.

**Architecture:**
- **승인 API에 override 추가**: `POST /api/classify {approve, slug?, name?}` — 없으면 payload 그대로(기존 동작 100% 보존).
- **유사 후보 제시**: 순수 함수 `similarConcepts(slug, existing, n)`(토큰 겹침 기반 — 임베딩은 YAGNI). 인박스 로더가 note_concept_link 행에 후보 3개를 동봉.
- **UI는 한 곳만 수정하면 양쪽 반영**: `NoteSuggestionCard`(inbox-client.tsx)를 `/inbox`와 허브 "제안" 탭이 **공유**한다(C-2에서 그렇게 만들어 둠) — 새 컴포넌트 금지.
- 기본 UX는 **그대로 승인**(클릭 1회), 교정이 필요할 때만 펼치는 접이식 — 승인 부담을 늘리지 않는다.

**Tech Stack:** Vitest·PGlite(`createTestDb`, papers `status:"ready"`). 커밋 BOM-safe(**Write 도구로** `.git/CM`·printf hex escape 금지), 트레일러 `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.

---

## Task 1: 유사 어휘 후보 (순수 함수)
**Files:** `src/notes/similar-concepts.ts`(신규) · `tests/notes/similar-concepts.test.ts`(신규)

- [ ] **Step 1 — 실패 테스트.** 리뷰가 지적한 실사례를 픽스처로:
```typescript
import { describe, it, expect } from "vitest";
import { similarConcepts } from "@/notes/similar-concepts";

const existing = [
  { slug: "dilated-convolution", name: "Dilated Convolution", aliases: [] as string[] },
  { slug: "depthwise-convolution", name: "Depthwise Convolution", aliases: [] },
  { slug: "multi-latent-attention-mla", name: "Multi-latent Attention (MLA)", aliases: [] },
  { slug: "feedforward-network", name: "Feedforward Network", aliases: [] },
];

describe("similar-concepts", () => {
  it("토큰이 겹치는 기존 개념을 유사도 순으로 제시한다", () => {
    const out = similarConcepts("atrous-convolution", existing, 3);
    expect(out[0].slug).toBe("dilated-convolution"); // 'convolution' 공유 → 최상위 후보군
    expect(out.length).toBeLessThanOrEqual(3);
  });
  it("겹치는 토큰이 없으면 빈 배열(잡음 방지)", () => {
    expect(similarConcepts("quantum-annealing", existing, 3)).toEqual([]);
  });
  it("자기 자신과 동일 slug는 제외", () => {
    const out = similarConcepts("dilated-convolution", existing, 3);
    expect(out.some((c) => c.slug === "dilated-convolution")).toBe(false);
  });
});
```
- [ ] **Step 2 — 실패 확인 → 구현.** 토큰 집합 Jaccard(또는 겹침 수/합집합) 상위 n, 겹침 0이면 제외, 동일 slug 제외. `text-normalize`의 정규화를 재사용(D-1 모듈 — 새 정규화 금지). 반환 `{slug, name}[]`.
- [ ] **Step 3 — Commit** `feat: E-1 유사 어휘 후보 순수 함수(승인 시 파편화 판단 재료)`

---

## Task 2: 승인 핸들러 override
**Files:** `src/notes/approve-suggestion.ts` · `tests/notes/approve-suggestion.test.ts`

- [ ] **Step 1 — 실패 테스트.**
```typescript
it("승인 시 slug override로 다른 기존 개념에 연결한다(정경 명칭 교정)", async () => {
  // 기존 active method 'dilated-convolution' 시드 + pending note_concept_link{slug:'atrous-algorithm', isNew:true}
  // → approveNoteConceptLink(db, id, { slug: "dilated-convolution" })
  // → paper_methods가 dilated-convolution에 연결되고, 'atrous-algorithm' method는 생성되지 않음
});
it("승인 시 name override로 표시명을 지정한다(신규 생성)", async () => {
  // pending isNew:true {slug:'atrous-algorithm'} → override { name: "Atrous (Dilated) Convolution" }
  // → 새 method가 slug='atrous-algorithm'·name=지정값으로 생성(labelFromSlug 기본값 대체)
});
it("override 없으면 기존 동작 그대로(회귀 방지)", async () => { /* 기존 케이스 재확인 */ });
```
- [ ] **Step 2 — 실패 확인 → 구현.** 시그니처를 `approveNoteConceptLink(db, inboxId, override?: { slug?: string; name?: string })`로(task도 동일). 규칙:
  - `override.slug`가 있으면 **그 slug로 조회/생성**(payload slug 대신). 조회 결과가 있으면 **기존 연결**(isNew였어도 신규 생성 안 함 — 교정의 핵심).
  - `override.name`은 신규 생성 시 표시명(없으면 `labelFromSlug`).
  - override slug가 미존재이고 원 제안이 `isNew=false`면 오류(실존 검증 유지).
  - **dedup·merged 가드·거절 가드는 그대로 적용**(override가 우회로가 되면 안 됨) — override slug에도 `status='active'` 확인.
  - inbox payload에 `approvedAs: {slug, name}`를 기록(감사·다음 배치의 학습 재료).
- [ ] **Step 3 — 통과 + Commit** `feat: E-1 승인 시 slug·표시명 override(정경 명칭 교정·가드 유지)`

---

## Task 3: API 배선 + 로더에 유사 후보
**Files:** `src/app/api/classify/route.ts` · `src/app/inbox/inbox-data.ts` · `src/app/papers/[id]/paper-suggestions-data.ts`

- [ ] **Step 1 — 라우트.** approve 분기에서 `body.slug`·`body.name`(문자열·trim·길이 상한 100)을 override로 핸들러에 전달. 없으면 undefined(기존 동작). slug는 형식 검증(소문자·숫자·하이픈만 — 잘못된 slug 생성 차단).
- [ ] **Step 2 — 로더.** `NoteSuggestionRow`에 `similar?: {slug,name}[]` 추가. 두 로더(inbox-data·paper-suggestions-data)가 **같은 방식**으로 채운다 — active methods를 한 번 로드해 `similarConcepts(slug, methods, 3)`. **두 로더가 중복 구현하지 않도록** 공통 헬퍼로 추출(파편화 방지·C-2에서 타입을 공유한 것과 같은 원칙).
- [ ] **Step 3 — 테스트.** 로더가 note_concept_link 행에 유사 후보를 담는지(inbox-data·paper-suggestions 양쪽).
- [ ] **Step 4 — Commit** `feat: E-1 승인 API override 배선 + 로더 유사 후보(두 로더 공통 헬퍼)`

---

## Task 4: UI — 승인 카드 교정 접이식
**Files:** `src/app/inbox/inbox-client.tsx`(NoteSuggestionCard — `/inbox`·허브 제안 탭 **공유**)

- [ ] **Step 1 — 구현.** `NoteSuggestionCard`에:
  - 기본은 현행 유지(`승인` 버튼 1클릭 — 부담 증가 0).
  - `유사: dilated-convolution · depthwise-convolution` 칩(있을 때만·클릭하면 그 slug로 override 세팅).
  - **`교정` 토글**: 펼치면 slug·표시명 input(기본값 = 제안 slug·`labelFromSlug` 결과). 승인 시 값이 기본값과 다르면 override로 전송.
  - `isNew` 칩 옆에 "신규 개념 생성" 문구를 명시해 사용자가 발명임을 인지하게.
  - 성공 시 카드 제거(기존 onDone 패턴).
- [ ] **Step 2 — 브라우저 검수.** `/inbox`와 허브 제안 탭 **양쪽에서** 동일 카드가 유사 후보·교정 토글을 보이는지(공유 확인). **승인 클릭은 하지 말 것**(실데이터 — 사용자 몫). 에러 0·768px 확인.
- [ ] **Step 3 — Commit** `feat: E-1 승인 카드 교정 UI(유사 후보 칩·slug/표시명 편집·인박스·허브 공유)`

---

## Task 5: 통합 + 병합
- [ ] `npm test` + `npx tsc --noEmit` 클린.
- [ ] master 병합(--no-ff)·브랜치 삭제. 스펙 §9 기록(3단 방어 완성·override 가드 유지).

## Self-Review 메모
- **3단 방어 완성**: 생성 차단(dedup 게이트) → **승인 시 교정(E-1)** → 사후 병합(mergeMethod). dedup이 일부러 놓치는 "의미 유사"를 사람이 처리하는 자리.
- **파편화 방지**: UI는 공유 카드 1개만 수정(인박스·허브 동시), 로더 2곳은 공통 헬퍼, 정규화는 D-1 모듈 재사용. 새 컴포넌트·새 정규화·새 테이블 0.
- **override가 우회로가 되지 않게**: merged 가드·거절 가드·active 확인을 override 경로에도 적용.
- 잔여(기록): 승인 이력(`approvedAs`)을 다음 Pass B 프롬프트에 "교정 사례"로 주입하면 LLM이 정경 명칭을 학습할 수 있다(§5d 피드백 루프 확장 — 후속 후보).
