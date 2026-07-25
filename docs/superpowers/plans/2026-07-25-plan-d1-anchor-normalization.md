# D-1 (축 A): 앵커 정규화 단일화 + 스키마 대칭 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.

**Goal:** 앵커 텍스트 정규화가 **여러 곳에서 각자** 이뤄지는 구조적 파편화를 단일 모듈로 수렴하고, 그 위에 **de-hyphenation·따옴표 정규화**를 얹어 `near`가 다시 "진짜 의심" 신호가 되게 한다. + `_summary` 스키마 대칭.

**Why now(설계 미스 교정 — 덧붙이기 아님):** 5편 노트 리뷰가 **모든 논문에서** 같은 것을 지적했다 — `near`의 대부분이 내용 문제가 아니라 **PDF 추출 노이즈**(하이픈 줄바꿈 `con- fidence`·`encoder- decoder`, 곡선따옴표, 페이지 경계 분절)다. 그리고 근본은 정규화 규칙이 **세 곳에 흩어져** 있다는 것:
- `src/notes/verify-anchors.ts` `normalizeForMatch` — 공백만 압축(저장 시 match 판정)
- `src/app/papers/[id]/anchor-layer.tsx` `findQuoteOffsets` — 토큰 `\s*` 관용(표시 시 재탐색·앞서 glue 실사고의 무대)
- `src/citations/parse-references.ts` — 서지 항목 정규화(하이픈 접합을 이미 자체 처리)
같은 "PDF 추출물 관용" 문제를 세 번 각자 풀고 있어 규칙이 어긋난다(glue 버그·near 과다가 그 증상). **단일 모듈로 추출해 셋이 공유**하는 것이 정석.

**Architecture:**
- 신설 `src/notes/text-normalize.ts`(또는 더 공용 위치 `src/viewer/`? — **`src/notes/`가 아니라 세 소비처의 공통 상위인 `src/citations/text-normalize.ts`** 로 둔다: parse-references·verify-anchors·anchor-layer가 모두 인용/서지 텍스트를 다루고 citations가 이미 structure.ts 같은 공용 순수 층을 갖는다).
- 규칙 계층: `normalizeSpace`(공백) → `dehyphenate`(줄바꿈 하이픈 접합) → `normalizeQuotes`(곡선따옴표·대시) → `normalizeForMatch`(전부 적용). 각 단계는 **순수·독립 테스트**.
- **오프셋 보존 계약 주의**: `anchor-layer`는 textmap 오프셋으로 rect를 계산하므로 **길이를 바꾸는 정규화를 그대로 쓸 수 없다**(dehyphenate는 길이 변경). 그래서 표시측은 "정규화된 패턴으로 원본에서 찾기"(정규식 관용) 방식을 유지하고, **공유하는 것은 "무엇을 같게 볼지"의 규칙**(하이픈·따옴표 등가 클래스)이다. 이 경계를 코드 주석으로 명문화.
- 기존 노트는 **재생성하지 않고 앵커만 재검증**(quote 그대로·match/page/yRatio만 재계산) — 구독 소모 0.

**Tech Stack:** Vitest 순수 테스트 · PGlite · 백필은 tsx 임시 스크립트. 커밋 BOM-safe(**Write 도구로** `.git/CM`·printf hex escape 금지), 트레일러 `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.

---

## Task 1: 정규화 모듈 추출 + de-hyphenation·따옴표 규칙
**Files:** `src/citations/text-normalize.ts`(신규) · `tests/citations/text-normalize.test.ts`(신규)

- [ ] **Step 1 — 실패 테스트.** 실제 리뷰가 발견한 사례를 픽스처로:
```typescript
import { describe, it, expect } from "vitest";
import { dehyphenate, normalizeQuotes, normalizeForMatch } from "@/citations/text-normalize";

describe("text-normalize", () => {
  it("줄바꿈 하이픈을 접합한다(PDF 추출물 실사례)", () => {
    expect(dehyphenate("con- fidence threshold")).toBe("confidence threshold");
    expect(dehyphenate("encoder- decoder")).toBe("encoderdecoder"); // 하이픈+공백 = 분절 → 접합
    expect(dehyphenate("state- of-the-art")).toBe("stateof-the-art");
  });
  it("진짜 복합어 하이픈은 보존한다(공백 없는 하이픈)", () => {
    expect(dehyphenate("feed-forward network")).toBe("feed-forward network");
    expect(dehyphenate("multi-head attention")).toBe("multi-head attention");
  });
  it("곡선따옴표·대시를 ASCII로", () => {
    expect(normalizeQuotes("“division of labour”")).toBe('"division of labour"');
    expect(normalizeQuotes("‘x’")).toBe("'x'");
    expect(normalizeQuotes("- 2.38%")).toBe("- 2.38%"); // 일반 하이픈은 불변
    expect(normalizeQuotes("− 2.38%")).toBe("- 2.38%"); // 유니코드 마이너스 → ASCII
  });
  it("normalizeForMatch는 공백·하이픈·따옴표를 모두 관용하고 소문자화", () => {
    const a = normalizeForMatch("“Con- fidence”  Threshold");
    const b = normalizeForMatch('"confidence" threshold');
    expect(a).toBe(b);
  });
});
```
- [ ] **Step 2 — 실패 확인 → 구현.** 규칙:
  - `dehyphenate`: `/-\s+/g` → `""`(하이픈 뒤 공백 = PDF 줄바꿈 분절). **공백 없는 하이픈은 보존**(복합어).
  - `normalizeQuotes`: `“”→"`, `‘’→'`, `−→-`, `–—→-`(en/em dash).
  - `normalizeForMatch(s)`: `normalizeQuotes` → `dehyphenate` → 공백 압축(`\s+`→` `) → `trim` → `toLowerCase`.
  - **기존 `verify-anchors.normalizeForMatch`(공백만)의 동작을 삼켜야** 하므로 기존 테스트가 깨지지 않는지 확인(공백 압축·소문자는 동일 유지).
- [ ] **Step 3 — Commit** `feat: D-1 인용 텍스트 정규화 단일 모듈(de-hyphenation·따옴표) + 테스트`.

---

## Task 2: 세 소비처 배선(단일 원천화)
**Files:** `src/notes/verify-anchors.ts` · `src/app/papers/[id]/anchor-layer.tsx` · `src/citations/parse-references.ts` · 해당 테스트

- [ ] **Step 1 — verify-anchors(저장측).** 자체 `normalizeForMatch`를 삭제하고 `@/citations/text-normalize`의 것을 import·재수출(기존 import 경로를 쓰는 곳이 있으면 호환 유지). `near` 임계·3단계 로직은 **불변**. 기존 테스트 전부 통과해야 하고, **하이픈 사례가 이제 exact로 승격**되는 신규 테스트 1건 추가:
```typescript
it("PDF 줄바꿈 하이픈 인용은 exact로 판정된다(구: near)", () => {
  const pages = ["we use a con- fidence threshold of 0.01 for filtering"];
  const [a] = verifyAnchors([{ quote: "confidence threshold of 0.01", page: null, verified: false }], pages, null);
  expect(a.match).toBe("exact");
});
```
- [ ] **Step 2 — anchor-layer(표시측).** **오프셋 보존 제약**을 지키면서 같은 등가 규칙을 적용: `findQuoteOffsets`의 토큰 결합에 **하이픈+공백 관용**을 추가한다(예: 각 토큰 사이를 `[\s­-]*` 류로 — 단 기존 `\s*` glue 관용과 오탐 방지 가드(≥2토큰 등)를 깨지 않게). 진단 때 확인된 실사례(`con- fidence`)가 리더에서 밑줄로 잡히는지 브라우저로 확인. **주석으로 "왜 저장측과 다른 방식인가"(길이 변경 금지) 명문화.**
- [ ] **Step 3 — parse-references.** 자체 하이픈 처리를 새 모듈로 위임(중복 제거). 기존 파서 테스트(11건) 전부 통과 확인 — **회복률이 떨어지면 즉시 되돌리고 보고**(서지 파싱은 실측 100%를 지켜야 함).
- [ ] **Step 4 — 통과 + `npm test` + tsc.**
- [ ] **Step 5 — Commit** `refactor: D-1 정규화 단일 원천화 — verify-anchors·anchor-layer·parse-references 공유`.

---

## Task 3: `_summary` 스키마 대칭
**결함:** 11섹션은 `status`(ok/insufficient/na)를 갖는데 `_summary`만 `{md, anchors}` 2키다(리뷰가 4/5 논문에서 지적). 요약 근거가 부족할 때 **정직 표기 경로가 없고**, 소비처가 12키를 균일 순회할 때 null 처리가 필요하다.
**Files:** `src/notes/types.ts`(NoteSummary·파서) · `src/notes/note-view.tsx`(필요 시) · 테스트

- [ ] **Step 1 — 실패 테스트.** `parsePassAOutput`이 summary에도 status를 부여하는지(기본 `ok`, md 빈값이면 `insufficient` 또는 요약 미표시 유지), `getNoteSummary`가 status를 통과시키는지. **하위호환**: status 없는 기존 노트는 `ok`로 간주.
- [ ] **Step 2 — 구현.** `NoteSummary`에 `status?: "ok" | "insufficient"` 추가(11섹션과 어휘 통일·`na`는 요약에 부적합하므로 제외), 파서가 부여, `getNoteSummary`가 기본값 `ok`로 통과. note-view는 `insufficient`면 섹션과 동일한 "(본문 근거 부족)" 표기.
- [ ] **Step 3 — 통과 + Commit** `feat: D-1 _summary status 대칭(정직 표기 경로·12키 균일 순회)`.

---

## Task 4: 기존 노트 앵커 재검증 백필(재생성 없음)
**Files:** 임시 tsx 스크립트(작업 후 삭제)

- [ ] **Step 1 — 백필 스크립트.** 모든 `paper_notes` 행에 대해: `sections`의 12키 앵커의 **quote는 그대로 두고** `verifyAnchors(anchors, paper.pages, paper.fullText)`를 재실행해 `match/page/yRatio/score`만 갱신·저장(`updatedAt` 갱신). **Pass A/B 재실행 금지**(구독 소모 0·`promptVersion`·`sourceHash` 불변).
- [ ] **Step 2 — 실행·실측.** 백필 전후 **exact/near/none 분포를 논문별로 비교 출력**(6편). 리뷰 예측: DoT 22/24/0 → exact 대폭 상승. 결과를 보고하라.
- [ ] **Step 3 — 임시 스크립트 삭제** + 브라우저 확인(앵커 칩의 `≈`(near) 표시가 줄고 밑줄이 실선으로 바뀌는지).
- [ ] **Step 4 — Commit**(스크립트는 커밋하지 않음 — 실측 결과만 스펙에 기록. 커밋할 것이 없으면 생략).

---

## Task 5: 통합 + 병합
- [ ] `npm test` + `npx tsc --noEmit` 클린.
- [ ] master 병합(--no-ff)·브랜치 삭제. 스펙 §9 기록(정규화 단일화·백필 실측 전후 수치).

## Self-Review 메모
- **어우러지는 수정의 핵심**: 새 규칙을 세 곳에 각각 덧붙이지 않고 **단일 모듈로 수렴**시킨다. 앞선 glue 실사고와 이번 near 과다가 같은 뿌리(정규화 파편화)임을 코드 구조로 해소.
- **경계 명문화**: 저장측은 길이 변경 정규화 가능, 표시측은 오프셋 보존 필요 → "공유하는 것은 등가 규칙, 적용 방식은 다르다"를 주석으로.
- 위험: parse-references 회복률(현재 100%)이 떨어지면 즉시 되돌린다(Task 2 Step 3).
- 백필은 재생성이 아니라 재검증이라 노트 내용·비용 불변.
