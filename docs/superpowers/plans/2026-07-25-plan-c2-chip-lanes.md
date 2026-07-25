# C-2: 칩 레인 재구성 + 승인 개념 이름 품질 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.

**Goal:** 사용자 검수 3건 — ① Task/Concept 칩을 **줄 분리 + 디자인 차별화**로 한눈에 구분 ② `+K` 숨김 폐지하고 **전부 표시** ③ 승인으로 생성된 개념의 **이름이 slug 그대로(`division-of-thoughts`)인 문제** 수리.

**Architecture:** C-1④의 "A안(한 줄+구분자)"을 **B안(레인 구조)으로 승격**한다 — 진단 워크플로가 "A로 부족하다는 피드백이 오면 B로 승격"을 권고한 그 경로이고, 사용자가 헤더 높이 증가("줄 바꾸고 들어가도 괜찮다")를 명시 허용했다. **덧붙이기가 아니라 교체**: A안의 구분자·`+K`·`limit`을 제거하고 레인으로 대체(잔재 0).
- 라벨 문구는 **terms.ts 단일 원천** — `tKo("fields")`="분야"·`tKo("concepts")`="개념" 사용(하드코딩 금지). Area는 TERM 항목이 없으므로 라벨 없이 리드 칩으로 둔다(대분류라 시각적 무게 최상).
- 디자인 차별화는 **기존 토큰만** 사용(새 --token 금지): 분야=실선 테두리+`--text`, 개념=**점선 테두리+투명 배경**+`--muted`. 시각적 무게가 Area>분야>개념 순으로 내려가 정보 위계와 일치.

**Tech Stack:** Next.js·기존 관용구 재사용. 커밋 BOM-safe(**Write 도구로** `.git/CM`·printf hex escape 금지), 트레일러 `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.

---

## Task 1: 칩 레인 재구성 (①②)
**Files:** `src/app/papers/[id]/page.tsx`(칩 줄) · `src/app/papers/[id]/paper-hub-data.ts`(limit 제거)

- [ ] **Step 1 — 데이터: 전부 표시.** `paper-hub-data.ts`에서 conceptChips의 `.slice(0, 4)`(C-1④에서 도입)을 **제거해 전량 반환**. `conceptTotal`은 소비처가 없어지면 제거(또는 유지 판단 — 제거 시 page.tsx의 `+K` 렌더도 함께 삭제). 정렬(source 우선 → name)은 유지.
- [ ] **Step 2 — 렌더: 3레인.** `page.tsx` 칩 블록을 다음 구조로 교체(C-1④의 단일 flex 줄·구분자·`+K`는 **삭제**):
```
[● 언어모델]                                                     ← Area 리드 칩(라벨 없음)
분야   Language Modeling · Agents · Coding Agents · Math · …      ← 라벨 + 칩들(wrap)
개념   BPE · Chain-of-Thought (CoT) · LLM · …                     ← 라벨 + 칩들(wrap)
```
  - 컨테이너: `display:flex; flexDirection:column; gap:6; marginTop:10`.
  - 각 레인: `display:flex; gap:8; alignItems:baseline`. 좌측 라벨 `flex:"0 0 auto"; minWidth:34; fontSize:11; color:var(--muted); letterSpacing:0.3`(제안 탭 SectionHeader 어휘와 통일). 칩 컨테이너는 `display:flex; flexWrap:wrap; gap:6; minWidth:0`.
  - **Area 리드 칩**: 색점(7px, `aria-hidden`) + Area명 + `href="/tasks?area={slug}"`. 테두리 `1px solid {hue}`로 강조(현행 유지).
  - **분야 칩**: `border:1px solid var(--border)`·`background:var(--surface)`·`color:var(--text)`. 교차분야면 색점 유지(C-1④ 로직 보존), 미매핑은 `title="분야 미매핑"`.
  - **개념 칩**: `border:1px dashed var(--border)`·`background:"transparent"`·`color:var(--muted)` — 점선+투명으로 분야와 확실히 구분.
  - 빈 레인은 렌더하지 않음(개념 0개면 개념 줄 생략). Area 없으면 리드 칩 생략.
  - 접근성·타깃: 각 칩 `title`/`aria-label` 유지(C-1④), padding `6px 10px` 유지.
- [ ] **Step 3 — 브라우저 검수.** Youtu(`/papers/93a67c0a-…`)와 **Division-of-Thoughts**(`/papers/0c0e14a5-1681-4363-a83e-a0fdf2470671`) 둘 다: 3레인 구조·라벨("분야"·"개념")·**개념 전부 표시**(Youtu 7개·DoT 6개, `+K` 없음)·점선 개념 칩·교차분야 색점·`javascript_tool`로 확인. 768px에서 레이아웃·에러 0.
- [ ] **Step 4 — Commit** `feat: C-2① 허브 칩 3레인(Area/분야/개념)·디자인 차별화·전량 표시(+K 폐지)`.

---

## Task 2: 승인 생성 개념 이름 품질 (③)
**결함:** `approveNoteConceptLink`(src/notes/approve-suggestion.ts)가 신규 개념을 `values({ name: slug, slug, … })`로 생성해 **name이 slug 그대로**다. 그래서 칩에 `division-of-thoughts`로 뜨고(다른 칩은 `Chain-of-Thought (CoT)` 정식명), 이름 정렬에서도 소문자라 불리하다(사용자가 "승인했는데 칩에 안 뜬다"고 관찰한 원인의 절반 — 나머지 절반인 limit은 Task 1에서 해소).
**Files:** `src/notes/label-from-slug.ts`(신규 순수 함수) · `src/notes/approve-suggestion.ts` · `tests/notes/label-from-slug.test.ts` · 기존 데이터 백필.

- [ ] **Step 1 — 실패 테스트.** `tests/notes/label-from-slug.test.ts`:
```typescript
import { describe, it, expect } from "vitest";
import { labelFromSlug } from "@/notes/label-from-slug";

describe("label-from-slug", () => {
  it("하이픈을 공백으로, 각 단어 첫 글자를 대문자로", () => {
    expect(labelFromSlug("edge-cloud-collaboration")).toBe("Edge Cloud Collaboration");
  });
  it("영어 관사·전치사·접속사는 소문자 유지(첫 단어는 예외)", () => {
    expect(labelFromSlug("division-of-thoughts")).toBe("Division of Thoughts");
    expect(labelFromSlug("of-course-not")).toBe("Of Course Not"); // 첫 단어는 대문자
  });
  it("숫자·빈 입력 방어", () => {
    expect(labelFromSlug("gpt-4o")).toBe("Gpt 4o"); // 약어 대문자화는 하지 않음(오변환 방지 — 사용자 편집 소관)
    expect(labelFromSlug("")).toBe("");
  });
});
```
- [ ] **Step 2 — 실패 확인 → 구현.** `src/notes/label-from-slug.ts`:
```typescript
// 승인으로 생성되는 개념의 표시명(name) 기본값 — slug를 사람이 읽는 형태로. 약어 대문자화(mla→MLA)는
// 오변환 위험이 커서 하지 않는다(of→OF 류). 정경 명칭 교정은 사용자 편집 소관(스펙 §9 후속 트랙).
const LOWER = new Set(["of", "the", "a", "an", "for", "and", "to", "in", "on", "with", "vs", "via", "from"]);
export function labelFromSlug(slug: string): string {
  const words = slug.split("-").filter(Boolean);
  return words
    .map((w, i) => (i > 0 && LOWER.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}
```
- [ ] **Step 3 — 승인 핸들러 배선.** `approveNoteConceptLink`의 promoted 생성에서 `name: labelFromSlug(slug)`로. (`approveNoteTaskLink`의 신규 task 생성도 동일하게 — 같은 문제.) 기존 승인 테스트가 name을 단언하면 갱신.
- [ ] **Step 4 — 기존 데이터 백필.** 이미 생성된 promoted/approved 항목의 name이 slug와 같으면 표시명으로 갱신:
```
docker exec ah-db-1 psql -U paperwiki -d paperwiki -c "select slug, name from methods where origin='promoted' and name = slug;"
```
해당 행을 `labelFromSlug` 규칙에 맞게 UPDATE(현재 `division-of-thoughts` 1건 예상 — psql로 직접 or 임시 tsx). tasks에도 `origin='approved'`이고 name=slug인 행이 있으면 동일 처리. 실행 후 결과 보고.
- [ ] **Step 5 — 통과 + `npm test` + tsc.**
- [ ] **Step 6 — Commit** `fix: C-2③ 승인 생성 개념·task 표시명(slug→읽는 이름)·기존 행 백필`.

---

## Task 3: 통합 + 병합
- [ ] `npm test` + `npx tsc --noEmit` 클린.
- [ ] 브라우저 최종 확인: DoT 논문에서 승인한 `Division of Thoughts` 개념 칩이 **정식 표기로 보이는지**.
- [ ] master 병합(--no-ff)·브랜치 삭제. 스펙 §9 기록(C-1④ A안→B안 승격 사유·name 품질).

## Self-Review 메모
- **덧붙이기 아님**: C-1④의 구분자·`+K`·`slice(4)`를 **삭제**하고 레인으로 교체(잔재 0). 라벨은 terms.ts 단일 원천.
- **사용자 관찰의 두 원인 모두 처리**: 정렬/limit로 숨던 것 → 전량 표시(Task 1), 이름이 slug라 못생기고 정렬 불리 → 표시명(Task 2).
- 잔여(다음 트랙·스펙 기록): **정경 명칭 편집 UI**(승인 시 slug/name 교정 — 리뷰가 지적한 `atrous-algorithm`·`multi-scale-feature-maps` 파편화의 진짜 처방). 약어 대문자화는 자동 변환하지 않음(오변환 위험).
