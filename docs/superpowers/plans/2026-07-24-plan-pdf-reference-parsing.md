# PDF 서지 파싱 → paper_references 백필 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Steps use `- [ ]`.

**Goal:** S2가 참고문헌을 안 주는 논문(referenceCount=0·전 코퍼스 12편)에서 PDF 서지 섹션을 파싱해 `paper_references`를 채운다. 참고문헌 탭이 LLAMA 2처럼 전량(코퍼스 밖 포함) 표시되고, S2가 아닌 파싱 출처면 사용자에게 표기.

**Architecture — 참고문헌은 하나의 묶음, 재사용으로 파편화·중복 방지(사용자 요구):**
- **재사용** `src/citations/structure.ts` `locateReferences(fullText)` — 서지 위치 이미 탐지. 파서가 이걸로 서지 텍스트 격리(새 헤딩 탐지 만들지 말 것). `normalizeFingerprint`도 제목 매칭에 재사용.
- **재사용** `paper_references` 단일 저장소 — `source` 컬럼만 추가(병렬 테이블 금지).
- **재사용** `ReferenceItem` 형태(`src/ingest/semantic-scholar.ts:140`) — 파서가 **같은 형태**로 산출(새 타입 금지). references 스텝의 insert 경로 공유.
- **재사용** `src/citations/references-view.ts` `paperReferencesView` 4상태 뷰 — `source` 필드만 얹어 라벨(병렬 뷰 금지).
- **슬롯인** references 파이프라인 스텝에 PDF 폴백 추가(새 파이프라인 경로 금지).

**Tech Stack:** 결정론 파싱 우선(사용자 확정 (a)). 테스트 `createTestDb`, papers `status:"ready"`. 커밋 BOM-safe.

---

## Task 1: 스키마 — paper_references.source
**Files:** `src/db/schema.ts`(paperReferences) · 마이그레이션.
- [ ] **Step 1:** paperReferences 정의에 추가:
```typescript
  // 참고문헌 출처: s2=S2 references API / pdf=PDF 서지 파싱 폴백(S2 공백 논문). 탭 소스 표기·재수확 스코프용.
  source: text("source", { enum: ["s2", "pdf"] }).notNull().default("s2"),
```
- [ ] **Step 2:** `DATABASE_URL="postgres://paperwiki:paperwiki@localhost:5432/paperwiki" npm run db:generate` — SQL은 `paper_references ADD COLUMN source ...`만(text-enum이라 CHECK 없음). `.sql`+`_journal.json`+snapshot 3개 커밋.
- [ ] **Step 3:** `npm run db:migrate` + `docker exec ah-db-1 psql -U paperwiki -d paperwiki -c "\d paper_references"` 확인.
- [ ] **Step 4: Commit** `feat: PDF서지 스키마 — paper_references.source(s2|pdf)`.

---

## Task 2: 서지 파서 (결정론·핵심)
**Files:** `src/citations/parse-references.ts`(신규) · `tests/citations/parse-references.test.ts`.
> 실 데이터 기반 TDD 필수 — unpdf 추출물은 지저분하므로 합성 픽스처가 아니라 실제 논문 서지로 보정.

- [ ] **Step 0 — 실 데이터 조사(구현 전).** DB에서 S2 공백 논문의 실제 서지 텍스트를 뽑아 형식 확인:
```
docker exec ah-db-1 psql -U paperwiki -d paperwiki -tAc "select substring(full_text from '(?i)references.*') from papers where id='93a67c0a-6a75-45f9-9dcd-651f92c536c7';" | head -c 3000
```
Mamba(9f0ef33d…)도. 번호식 `[N]`인가·저자-연도인가·줄 구조 유무·arXiv ID 형식(`2301.12345`·`arXiv:...`)을 확인하고 **그 형식에 맞춰** 파서를 짠다. 이 텍스트에서 소량(5~8개)을 골라 테스트 픽스처로.

- [ ] **Step 1 — 실패 테스트.** `tests/citations/parse-references.test.ts`: Step 0에서 뽑은 실제 서지 텍스트 조각(예: `[1] A. Vaswani et al. Attention is all you need. NeurIPS, 2017. [2] ... arXiv:2312.00752 ...`)을 입력 → `parseBibliography(text)`가 항목 수(≥ 픽스처 항목 수)·각 항목의 arxivId(있는 것) 추출·제목 대략 반환. 최소: (a) `[N]` 분해로 항목 수, (b) arXiv ID 정확 추출, (c) 항목 없으면 [].

- [ ] **Step 2 — 실패 확인** (모듈 없음).

- [ ] **Step 3 — 구현.** `src/citations/parse-references.ts`:
```typescript
// PDF 서지 파서(결정론) — S2 공백 논문 폴백. 이미 격리된 서지 텍스트를 항목 분해해 ReferenceItem[] 산출.
// structure.locateReferences로 서지 위치를 재사용(새 헤딩 탐지 금지). ReferenceItem 형태 공유(semantic-scholar).
import { locateReferences } from "./structure";
import type { ReferenceItem } from "@/ingest/semantic-scholar";

const ARXIV = /(?:arxiv[:\s]*)?\b(\d{4}\.\d{4,5})(?:v\d+)?\b/i;
const DOI = /\b(10\.\d{4,}\/[^\s,;)]+)/;
const YEAR = /\b(19|20)\d{2}\b/;

/** fullText(전체)에서 서지 섹션을 격리하고 항목으로 분해해 참고문헌 산출. 못 찾으면 []. */
export function parseBibliography(fullText: string): ReferenceItem[] {
  const at = locateReferences(fullText);
  if (at == null) return [];
  const body = fullText.slice(at);
  const entries = splitEntries(body); // [N] 우선, 없으면 휴리스틱
  const out: ReferenceItem[] = [];
  for (const e of entries) {
    const text = e.trim();
    if (text.length < 10) continue;
    const arxiv = ARXIV.exec(text)?.[1] ?? null;
    const doi = DOI.exec(text)?.[1] ?? null;
    const yearM = YEAR.exec(text);
    out.push({
      citedS2Id: null, citedArxivId: arxiv, citedDoi: doi,
      citedTitle: extractTitle(text), // 최선 추출(저자·연도·venue 사이) — 실패 시 정제 텍스트 앞부분
      citedYear: yearM ? Number(yearM[0]) : null,
      citedAuthors: [], citedCitationCount: null, citedOpenAccessPdfUrl: null,
    });
  }
  return out;
}
// splitEntries·extractTitle은 Step 0 실데이터 형식에 맞춰 결정론 구현(번호식/저자-연도). 제목 추출이
// 어려우면 citedTitle에 항목 앞부분 정제 텍스트라도 넣어 info_only로 노출(전량 표시가 목적).
```
`splitEntries`(우선 `/\[\s*\d+\s*\]/`로 분해·번호 없으면 연도/줄 경계 휴리스틱), `extractTitle`(최선)은 Step 0 형식에 맞춰 구현.

- [ ] **Step 4 — 통과 확인** + 실 논문 fullText로 스모크(회복률 로그: `parseBibliography(youtuFullText).length`가 대략 몇 개인지 보고 — 목표 ~97 근사).

- [ ] **Step 5 — Commit** `feat: PDF서지 파서 parseBibliography(결정론·structure.locateReferences 재사용)`.

---

## Task 3: 파이프라인 슬롯인 + 백필
**Files:** `src/ingest/steps.ts`(references 스텝) · `src/ingest/backfill-references.ts`.
- [ ] **Step 1 — 실패 테스트.** references 스텝이 S2가 0개 반환 시 `parseBibliography(fullText)`로 폴백해 paper_references를 source='pdf'로 채우는지(S2가 주면 source='s2'로 그대로). 목: deps.references가 [] 반환하고 paper.fullText에 서지 있으면 → paper_references에 pdf 행 삽입.
- [ ] **Step 2 — 실패 확인.**
- [ ] **Step 3 — 구현.** references 스텝(steps.ts:172): S2 결과가 있으면 지금처럼 저장(단 각 행 `source:"s2"` 명시). **비었으면** `parseBibliography(paper.fullText)`로 폴백해 `source:"pdf"`로 저장. 전량 교체 delete는 그대로(단 재수확 시 pdf 행 보존 여부 — S2가 계속 0이면 pdf가 유일하니 delete→재파싱 or delete 스코프 source='s2'. **간단히: S2 성공 시 전량 교체(s2), S2 0 시 pdf 파싱분으로 채움**. 문서 주석으로 규약 명시). backfill-references.ts에도 같은 폴백(기존 S2-only 백필에 pdf 폴백 추가) — 기존 12편 백필용.
- [ ] **Step 4 — 통과 + `npx vitest run tests/ingest/` + tsc.**
- [ ] **Step 5 — Commit** `feat: PDF서지 슬롯인 — references 스텝 S2 0시 파싱 폴백(source 표기)·백필`.

---

## Task 4: 참고문헌 탭 소스 표기
**Files:** `src/citations/references-view.ts`(ReferenceRow에 source) · `src/app/papers/[id]/references-tab.tsx`(안내 한 줄) · route.
- [ ] **Step 1 — 실패 테스트.** `paperReferencesView`가 각 행에 `source`(paperReferences.source)를 통과시키는지.
- [ ] **Step 2 — 실패 확인 → Step 3 — 구현.** ReferenceRow에 `source: "s2" | "pdf"` 추가, refs.map에서 `source: r.source` 통과. references-tab.tsx: 표시 참고문헌 중 pdf 출처가 있으면 탭 상단에 **"일부는 S2 미제공 — PDF 서지 파싱 결과"** 한 줄(muted). (전량 pdf면 "S2 미제공 — PDF 파싱".)
- [ ] **Step 4 — 브라우저 검수.** dev 재시작 후 Youtu-LLM 참고문헌 탭 — 파싱분 노출·소스 안내·에러 0. (백필을 먼저 돌려 데이터 존재 시.)
- [ ] **Step 5 — Commit** `feat: 참고문헌 탭 소스 표기(S2 미제공 PDF 파싱 안내)`.

---

## Task 5: 통합 + 백필 실행 + 병합
- [ ] `npm test` + `npx tsc --noEmit` 클린.
- [ ] 백필 실행(S2 공백 12편에 pdf 파싱 적용) — `tsx --env-file=.env.local`로 backfill-references 또는 수동 스크립트. 실측 보고(Youtu·Mamba paper_references 몇 개로 늘었나).
- [ ] master 병합(--no-ff)·브랜치 삭제. 스펙 §9 기록.

## Self-Review 메모
- **파편화 방지(사용자 핵심 요구)**: 새 파서는 locateReferences·ReferenceItem·paper_references·references-view를 전부 재사용, 슬롯인만. 중복 테이블·중복 뷰·중복 헤딩탐지 금지.
- 결정론 파싱이 실데이터에서 회복률 낮으면(제목 추출·비번호식) LLM 보조(option b)를 후속 태스크로 — 이 플랜은 (a) 결정론 MVP. arXiv ID 추출은 신뢰도 높아 collectable 참고문헌은 확실히 살아남음.
- source 컬럼은 재수확 스코프에도 유용(향후 S2가 뒤늦게 채우면 s2 우선·pdf 교체 규약 — 문서 주석).
