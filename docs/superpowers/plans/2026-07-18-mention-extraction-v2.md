# 멘션 추출 v2 구현 플랜 (스펙 §8)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (인라인 실행 — 같은 세션).
> 체크박스로 진행 추적.

**Goal:** 인용 표기 사각지대 6종(R1~R6)을 수리해 멘션 0 쌍 61.1%(435/712)를 실질 회수하고,
과탐을 가드레일 3종(G1~G3)으로 봉쇄한다.

**Why (goal의 목적 — 스펙 §8 배경):** 멘션은 ①티어 신호(강한 멘션) ②LLM 판정의 유일한 본문 증거
③관계 탭·카드·인용 확인의 근거 문장의 공급원이다. 61%가 비어 있으면 grade가 체계적으로 낮게
잡히고(빗변 오판 6건 실증), LLM은 증거 진공에서 명목으로 쏠리며(실측 7.7%), 카드 체크리스트가
거짓 음성을 보인다. 즉 이 수리는 "기능 추가"가 아니라 **인용 체계 전체의 입력 품질 수리**다.

**Architecture (왜 이 구조인가):** 현행 결함의 뿌리는 정규식이 아니라 **배타 분기**다
(build.ts:92 — 번호 획득 성공 시 저자-연도 경로 도달 불가 = Cosmos 전멸). 따라서 v2는
"한 쌍에 마커 하나"를 "스타일 프로파일이 고른 **후보 마커 집합의 합집합**"으로 교체한다.
층위: structure(구조) → markers(패턴 라이브러리) → **mention-strategy(전략 — 신설)** →
build(오케스트레이션). 패턴(무엇을 찾나)과 전략(언제 무엇을 쓰나)을 분리해 새 스타일 추가가
markers 한 곳의 패턴 추가로 끝나게 한다(§8 LLM 룰 제안 파이프라인의 반영 지점도 여기).

**Tech:** TS strict ESM · Vitest(PGlite) · 정규식만(LLM 0콜) · rebuild는 기존 §2.8 재구축 시멘틱.

---

## 파일 구조

- 수정: `src/citations/markers.ts` — 패턴 라이브러리 확장(R1·R2·R4·R5b·R6)
- 신설: `src/citations/mention-strategy.ts` — 스타일 프로파일·후보 마커 선택(R5 구조 수리)
- 수정: `src/citations/build.ts` — 전략 호출·G3 재산정 정책·G2 diff·감지기
- 수정: `tests/citations/markers.test.ts` — API 변경 반영(authorYearRegexes)
- 신설: `tests/citations/mention-styles.test.ts` — G1 골든 픽스처(실측 8편 발췌)
- 신설: `tests/citations/mention-strategy.test.ts` — 전략 선택 단위 테스트
- 수정: `tests/citations/build.test.ts` — G3 정책 반영(구 정책 테스트 1건 의도 개정)

## 설계 확정 사항 (트레이드오프 명문)

1. **연도 창 = [y, y+1]** (±1 아님): 실측 불일치 3건(Rombach·Rafailov·Dosovitskiy) 전부
   "본문 표기=게재연도=DB(arXiv)연도+1" 방향. y-1은 실증 없이 과탐만 늘려 배제.
   **가드**: 코퍼스에 같은 성·y+1 논문이 실존하면 그 키의 +1 창 차단(GPT-1/GPT-2류 형제 오귀속 방지).
2. **접미사 와일드카드 `[a-z]?`**: 접미사(2023a/b)는 인용자별 서지 순서라 우리 DB로 예단 불가.
   같은 성·같은 연도 형제(LLaMA/Llama 2)는 문장이 양쪽에 귀속될 수 있음 — 수용(그 문장은
   실제로 그 계열 인용이고, 배제 시 양쪽 다 0이 되는 손실이 더 큼). G2 diff가 이상 규모 감시.
3. **저자-연도 마커는 항상 후보에 포함**(번호식 논문에도): 번호식 논문의 서술형 인용
   ("Vaswani et al. (2017)")도 실제 멘션. 합집합이 원칙, 과탐 방지는 패턴 자체의 구조
   (괄호/대괄호 문맥 + 콤마+연도)가 담당.
4. **NUMERIC_BODY_MIN=1**: 본문에 숫자 브래킷 토큰이 하나도 없으면 번호식 후보 자체를 안 만든다
   (Cosmos: refs에만 252개·본문 0개). 기존처럼 refs 토큰 수로 판단하지 않는다 — R5의 구조적 해소.
5. **G3 정책 전환(기존 테스트 1건 의도 개정)**: llmJudged 행도 새 신호(grade≥1) 성립 시
   신호 티어가 이긴다(status auto 복귀·llm* 키는 이력 보존). 신호 진공(grade 0)일 때만
   기존 보존 로직 유지. 근거: llmJudged는 "신호 부재 시의 보조 판정" — 전제가 사라지면 실효.

## Task 1: markers.ts 패턴 확장 (R1·R2·R4·R6 + R5b)

- [ ] 1a. `tests/citations/mention-styles.test.ts` 신설 — 실측 발췌 골든 픽스처(G1), 실패 확인:
  - CodeT5+ 대괄호 natbib: `[Chen et al., 2021, Wang et al., 2021b, Nijkamp et al., 2023b]`
  - DistilBERT 서술형 대괄호: `Schwartz et al. [2019]` · 그룹 대괄호 `[Devlin et al., 2018, Radford et al., 2019]`
  - GPT-3 알파: 본문 `[VSP+17]`·`[RNSS18, DCLT18, HR18]` + refs `[VSP+17] Ashish Vaswani...`
  - TÜLU 접미사: `(Wei et al., 2022b)` · 개행 `(Rafailov\net al., 2024)`(DB 연도 2023 → +1 창)
  - Genie 그룹 선두: `(Brown et al., 2020; Radford et al., 2018,\n2019)` — Brown·Radford(연도 목록) 모두
  - Llama 2 중첩: `(such as BLOOM (Scao et al., 2022), LLaMa-1 (Touvron et al., 2023))`
  - Llama 3 복합 접미: `(Touvron et al., 2023a,b)` · 2저자 `(Smith & Lee, 2020)`
  - 혼합 범위: `[3, 5–8]`에 6 (R6) · 회귀: `[12]`·`[10–14]`·`(Vaswani et al., 2017)`·
    `Vaswani et al. (2017)`·`(Kingma, 2014)`·`(e.g., Brown et al., 2020)`
  - R5b: `Table 32. For each`류 가짜 마침표 토큰이 서지로 오판되지 않음(비연속 일련 거부)
- [ ] 1b. markers.ts 구현:
  ```ts
  // 신설 — 알파 라벨(R2)
  export const ALPHA_TOKEN = /\[([A-Z][A-Za-z]{0,3}\+?\d{2}[a-z]?)\]/g;
  export function findAlphaRefLabel(refsText: string, titleFp: string): string | null; // 토큰 3+·구간 지문
  export function alphaMarkerRegex(label: string): RegExp; // \[[^\]]*\bL\b[^\]]*\]
  // 교체 — 저자-연도(R1·R3·R4): 괄호·대괄호 그룹 내부(접두·선행 그룹원·연도목록 허용) + 서술형 + 2저자
  export function authorYearRegexes(surname: string, years: number[]): RegExp[];
  // 강화 — rangeHit: 임의 브래킷 그룹 내부의 범위 세그먼트(R6)
  // 강화 — findNumericRefNumber: 마침표식 폴백에 일련성 검증(시작≤3·연속 +1 60%+, R5b)
  // 변경 — collectMentions(bodyText, map, markers: RegExp | RegExp[]) — some() 합집합
  ```
- [ ] 1c. markers.test.ts의 authorYearRegex 테스트를 authorYearRegexes로 개정
  (접미사 정확 일치 → 와일드카드 — 설계 2 주석 필수). 1a·1c 전체 green 확인.

## Task 2: mention-strategy.ts 신설 (R5 구조 수리)

- [ ] 2a. `tests/citations/mention-strategy.test.ts` 실패 테스트:
  - Cosmos형: refs 숫자 토큰 다수·본문 0 → 번호 후보 미생성·저자-연도 후보만
  - 일반 번호식: 본문 `[2]` 존재 → 번호+저자-연도 둘 다 후보
  - 알파형: 알파 서지 감지 → 알파+저자-연도 후보
  - +1 차단: 같은 성 y+1 코퍼스 실존 시 years=[y]
- [ ] 2b. 구현:
  ```ts
  export type StyleProfile = { numericBodyCount: number; alphaBib: boolean };
  export function profileCiting(bodyText: string, refsText: string): StyleProfile;
  export const NUMERIC_BODY_MIN = 1;
  export type CitedMarkerKey = { titleFp: string; surname: string | null; year: number | null; blockPlusOne: boolean };
  export function buildMarkersFor(p: StyleProfile, refsText: string, k: CitedMarkerKey): RegExp[];
  ```

## Task 3: build.ts 배선 + G2·G3 + 감지기

- [ ] 3a. build.test.ts — G3 신정책 테스트 개정·추가(실패 확인):
  - (개정) "pending 승격 행": 새 신호 grade≥1 성립 시 → auto·신호 tier·llm* 이력 보존
  - (신규) 신호 진공(grade 0) llmJudged 행은 기존대로 보존(멘션 없는 fullText로)
  - (신규) BuildReport에 tierChanged·gradeChanged·zeroMentionPairs·unrecognizedStyle
- [ ] 3b. 구현: citing별 profileCiting 1회 → buildMarkersFor 후보 합집합 → collectMentions.
  형제 y+1 차단 Set(`surname|year`) 사전 구축. llmJudged 분기를 "decideTier 선(先)계산 →
  grade≥1이면 신호 경로(+llm 이력 병합)·grade 0이면 보존 경로"로 재구성. existing에서
  tier·grade도 select해 diff 집계. found 집계 후 citing별 로컬쌍 5+·전멘션 0 → unrecognizedStyle.
- [ ] 3c. 전체 스위트 + tsc 클린 확인.

## Task 4: 실DB 재산정·검증·커밋

- [ ] 4a. POST /api/citations/rebuild → BuildReport 수치 기록(G2).
- [ ] 4b. 검증 쿼리: 멘션 0 비율 변화(61.1%→?), 빗변 오판 6건의 tier·grade 변화,
  전면 실패 5편(Cosmos·TÜLU·GPT-3·CodeT5+·Genie) 회수율, unrecognizedStyle 목록(기대: AlphaZero뿐).
- [ ] 4c. 이상 검사(과탐 방향): nominal→load 전환 쌍 표본 5건 문장 육안 확인.
- [ ] 4d. 커밋(.git/CM·BOM 검사·-F) — 코드·테스트·ROADMAP 수치 갱신.

## Task 5: 다각도 리뷰(사용자 프로세스 기준)

- [ ] 5a. Workflow 병렬 리뷰 패널: ①정확성·회귀(과탐 중심) ②아키텍처(층위·의존)
  ③스펙 정합(§8 R/G 전 항목) ④데이터 안전(재산정·llmJudged·스테일).
- [ ] 5b. 지적 반영 후 재검증·후속 커밋.

## Self-Review 체크

- §8 R1~R6 ↔ Task 1·2 전 항목 매핑 ✓ / G1=Task 1a·G2=3a·G3=3a-b ✓ / 감지기=3b ✓
- 형 시그니처 일관: collectMentions(RegExp|RegExp[])·authorYearRegexes(surname, years[]) ✓
- 기존 테스트 영향: markers(접미사 1건)·build(C1 2번째 1건)만 의도 개정 — 나머지 무변경 통과 목표 ✓
