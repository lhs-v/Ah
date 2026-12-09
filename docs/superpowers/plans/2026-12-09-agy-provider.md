# 셋째 공급자 agy — 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans(이 세션이 직접 한다). 단계는 체크박스(`- [ ]`)로 따라간다.

**Goal:** 호출 종류 일곱 개(실린 곳 · 실린 해 · 표기 묶기 · 벤치마크 · 첫 쪽 · 인용 쌍 · 다른 접근)를 agy(Gemini)에 먼저 보내고, 한도가 차면 지금 정지 · 라우팅 장치로 codex가 받게 한다.

**Architecture:** agy를 `LLM_PROVIDERS`의 셋째 값으로 넣는다. 전역 주 공급자로는 고를 수 없다. 추천표가 종류의 주 공급자를 정한다(종류 칸 → 잡 칸 → 추천표 → 전역). 실행은 `agy --print`(인자) · JSON 봉투. 한도는 빈 답일 때 `agy usage --json`으로 가려 `LimitError` → `paused_agy_until`.

**Tech Stack:** TypeScript · drizzle(마이그레이션 1) · vitest(PGlite)

**Spec:** `docs/superpowers/specs/2026-12-05-llm-call-kinds-design.md` §13

## Global Constraints

- 모델 어휘: agy `gemini-4-neon` · `gemini-4-hydrogen`(큰 것부터) · effort low|medium|high|xhigh · CLI 인자 `--model <모델>-<effort>` · 칸이 비면 neon · medium.
- 전역 주 공급자 = claude|codex만(`GLOBAL_PROVIDERS`). agy의 기본 폴백 상대 = codex.
- 추천 주 공급자 agy: venue-place · venue-year · institution-promote · benchmark-verify(neon medium) · citation-verify(neon low) · first-page · recommend-approach(hydrogen low).
- 프롬프트 512KB 넘으면 agy를 부르지 않고 실패(폴백이 받는다).
- 웹 검색 수를 모르는 호출은 0으로 지어내지 않는다.
- 화면 글 · 커밋은 한국어 · 절대 날짜.

## Review Focus

1. agy 실행 파일이 없는 설치본 — 그 종류는 폴백 공급자가 받고 호출이 죽지 않는다.
2. 한도 판정 — 주간 0이면 주간 reset, 5시간만 0이면 5시간 reset. `agy usage`가 실패하면 한도로 보지 않는다(일반 실패 → 폴백).
3. 전역을 claude로 바꿔도 agy 종류의 폴백은 codex다(otherProvider(agy) = codex).
4. 종류별 calls 합 = llmClaude + llmCodex + llmAgy · 일일 총량이 agy 호출을 센다.
5. 대화 지우기 실패가 호출 판정을 바꾸지 않는다.

---

### Task 1: 어휘 · 정책 해석 · 추천표(순수)

**Files:** `src/jobs/llm-vocab.ts` · `src/jobs/policy.ts` · `src/jobs/model-recommendations.{json,ts}` · `src/jobs/llm-call.ts`(slotFor) · `src/notes/llm-provider.ts`(providerLabel) · tests `tests/notes/llm-provider.test.ts` · `tests/jobs/call-policy.test.ts` · `tests/jobs/policy.test.ts` · `tests/jobs/model-recommendations.test.ts` · `tests/jobs/llm-call.test.ts`

- [ ] 실패하는 테스트: 어휘(agy 값 · GLOBAL_PROVIDERS · otherProvider(agy)=codex) · 추천 주 공급자 일곱 종류 · resolveCallPolicy(venue-place → agy neon medium recommended · 폴백 codex terra low · 종류/잡 행이 이김 · 전역 claude여도 agy · first-page 큰 모델로 다시 = neon medium) · 전역 저장에 agy 거부 · 종류 칸 agy 저장 허용 · slotFor(agy, null, null) = neon · medium
- [ ] 구현 → 통과 · tsc

### Task 2: 정지 칸 · 공급자별 집계

**Files:** `src/db/schema.ts`(paused_agy_until) · 마이그레이션 · `ProviderPause`(Record) · `src/jobs/{scheduler,loop,state,view,manual-request,kind-caller}.ts` · `src/app/api/jobs/resume/logic.ts` · `src/qa/llm.ts` · `src/spotlight/alerts.ts` · 정지 쓰기 함수 · `llmAgy`(summary · common · run-record · kind-tally · ops/job-runs · 일일 총량) · tests 해당 파일

- [ ] 실패하는 테스트: agy 정지면 종류가 폴백 칸으로(routedCallPolicy) · 정지 쓰기/재개가 agy 칸 · 일일 총량이 llmAgy를 센다 · calls 합 핀 · 마이그레이션 적용
- [ ] 구현 → 통과 · tsc

### Task 3: 실행 · 사용량 · 한도

**Files:** `src/notes/llm-provider.ts`(agy 명령) · `src/jobs/llm-exec.ts`(agy 갈래 · 실행 파일 · 대화 지우기) · `src/jobs/call-usage.ts`(parseAgyEnvelope · webSearch null) · `src/notes/llm-limit.ts`(agy 봉투 · 한도) · `src/jobs/llm-call.ts`(주 조립 실패 → 폴백만) · `src/jobs/kind-tally.ts` · `src/app/status/jobs/labels.ts`(webSearchText · providersMixed) · 화면 공급자 고르기 · tests

- [ ] 실패하는 테스트: 명령 인자 · 512KB 넘으면 실패 · 봉투 읽기(SUCCESS · 빈 답) · 사용량 읽기 · 한도 판정(주간/5시간/usage 실패) · 주 조립 실패 → 폴백만 · 검색 수 모름 집계 · 화면 문구
- [ ] 구현 → 통과 · tsc

### Task 4: 문서 · 전체 검증 · 운영 반영

- [ ] `docs/ARCHITECTURE.md` LLM 절 · `AGENTS.md` §5 한 줄 · 추천표 why
- [ ] 전체 테스트 · tsc · 일부러 깨 보기
- [ ] 데몬 PATH에 agy가 있는지 확인(`scripts/mac/*`)
- [ ] 병합 → 데몬 멈춤 → `db:migrate` → 데몬 · 웹 다시 띄우기 → 첫 agy 호출 로그 확인
