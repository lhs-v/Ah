# 검증 라인(V 큐) 구현 플랜

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 신규 벤치마크 제안(note_benchmark_link isNew 카드)을 사람 승인 대신 자동 검증·자동 연결로 처리하는 러너 V 큐 — 로컬 증거(원문 각주 URL·참고문헌) 우선, 웹검색 보완, 공개 URL 게이트, 원 논문 예외, 저장 전 HTTP 실측.

**Architecture:** 스펙 `docs/superpowers/specs/2026-08-15-verification-line-design.md`가 진실 원천. 검증기(verifier)는 4조각 계약(선별→프롬프트→파서→인입)으로 `src/verify/`에 격리하고, 러너는 A→B → **V** → D 순서로 예산만 배분한다. 이번 사이클은 이음새 + 벤치마크 검증기 1개. Pass D는 무변경(§5 — isNull 가드가 역할 분담).

**Tech Stack:** 기존 그대로 — Drizzle+PGlite(createTestDb)·Vitest·claude -p 헤드리스(`--allowedTools WebSearch`, buildClaudeArgs 재사용).

## 전제 — 확인된 사실 (구현자 재확인 불요)

- 카드 실물: `classify_inbox` kind `note_benchmark_link`, payload `{slug, isNew, quotes[], reason, paperId}`. 현재 pending 217장(전부 isNew)·유니크 slug 약 150종.
- 승인 의미론 선례: `src/notes/approve-suggestion.ts:154` approveNoteBenchmarkLink — 신규=promoted·labelFromSlug, dedup 게이트 `resolveNewBenchmarks`(prefixFold 없음), 링크 upsert는 quotes만 coalesce(source 불변).
- links 파서: `src/notes/types.ts:243` `parseBenchmarkLinks`(module-private — **export 필요**). SSOT `BENCHMARK_LINK_KINDS`(schema.ts).
- hfId unique 사전 확인 선례: `src/notes/ingest-pass-d.ts`(트랜잭션 안 SELECT ne(id)·그 필드만 포기).
- 정책 1행: `note_run_policy`(schema.ts) + `src/notes/policy-store.ts`(DEFAULT_POLICY·loadOrInitPolicy) + `src/notes/run-policy.ts`(shouldRunNow) + UI `src/app/status/note-policy.tsx` + API `src/app/api/notes/policy/logic.ts`.
- 예산: `src/notes/run-budget.ts`(resolveRunBudget — CLI 인자가 정책보다 우선), 모드: `src/notes/pass-mode.ts`(`a|b|d|both`).
- 요약 계약: `src/ops/job-runs.ts:54` NoteRunSummary — **키 집합이 계약**(satisfies). 확장은 의식적으로(트립와이어 테스트 동반 갱신).
- 러너 1종 실측치: 벤치마크 검증류 호출 ~53–80초/종.

## 파일 구조

```
src/verify/
  verifier.ts              # 검증기 4조각 계약 타입 + 등록 목록(이번엔 benchmark 1개)
  local-evidence.ts        # 결정론: 원문 각주 URL 추출·호스트 kind 선분류·참고문헌 제목 매칭
  benchmark/
    select.ts              # 3버킷 선별(autoApprove|autoReject|verify) — 순수 읽기
    prompt.ts              # 검증 프롬프트(카드 발췌·로컬 후보·어휘·출력 스키마)
    parse.ts               # verdict 파서 — 빈손 착지·foldInto 화이트리스트·links 재사용
    apply.ts               # 4갈래 인입 트랜잭션 + HTTP 실측(주입) + 카드 전이
  run-verify.ts            # 배선(run-pass-d 동형): 순차 처리·생성 즉시 어휘 반영·passVDoneLine
```

수정: schema.ts(+verify_limit_per_run)·policy-store·run-policy(무관 확인만)·run-budget·pass-mode·note-run.ts·job-runs.ts·note-policy.tsx·api/notes/policy/logic.ts·notes/types.ts(parseBenchmarkLinks export만).

---

### V-Task 1: 정책·예산·모드 어휘

**Files:** Modify `src/db/schema.ts`(note_run_policy) · `drizzle/0044_*.sql`(생성만 — **적용은 코디네이터**) · `src/notes/policy-store.ts` · `src/notes/run-budget.ts` · `src/notes/pass-mode.ts` · `src/app/status/note-policy.tsx` · `src/app/api/notes/policy/logic.ts` · Test `tests/notes/run-budget.test.ts`·`tests/notes/policy-store.test.ts`(기존 파일 절 추가)

- [ ] **Step 1: 실패 테스트**

```typescript
it("verifyLimitPerRun 기본 0 — 정책 초기화·왕복에 실린다", async () => {});
it("--pass v에서 --limit은 검증 예산이다(개념 예산 0)", () => {});
it("--verify-limit이 정책보다 이긴다 · both는 네 큐 예산을 다 싣는다", () => {});
it("parsePassMode('v') — PASS_MODES에 v 편입, 미지 값은 기존과 동일 폴백", () => {});
```

- [ ] **Step 2: 구현** — `verifyLimitPerRun: integer notNull default 0`(enrich 동형 — 산출 검수 전 배치 방지가 기본값의 근거 주석). `npx drizzle-kit generate`로 0044 생성(적용 금지). run-budget: `--verify-limit` 플래그 + `--pass v`에서 `--limit`=검증 예산(d 규칙 동형·`--paper`와 함께면 throw 동형). pass-mode `v` 추가. /status 정책 패널·API에 enrich 노브 문법 복제(라벨 "회당 검증(V)").
- [x] **Step 3: GREEN + 전량 + tsc + Commit**

> **완료(1c79350)** — 리뷰 확정 0. 판단 이탈(전부 타당 판정): DEFAULT_POLICY·타입의 실제 자리가 run-policy.ts라 플랜 Files 전제를 교정 · verifyZeroReason 선확보(enrich 동형) · selectTargetsForMode v 명시 빈손 분기. 0044는 커밋 직후 실DB 적용 완료(기록 정합 45/45). 리뷰 minor(문서 표류)와 v 빈손 분기 핀 테스트는 V-Task 5 인계 항목으로.

### V-Task 2: 검증기 계약 + 로컬 증거(결정론)

**Files:** Create `src/verify/verifier.ts`·`src/verify/local-evidence.ts` · Modify `src/notes/types.ts`(parseBenchmarkLinks export) · Test Create `tests/verify/local-evidence.test.ts`

- [ ] **Step 1: 실패 테스트**

```typescript
it("명칭 주변 창(±800자)의 http(s) URL만 추출한다 — 창 밖 URL은 무시", () => {});
it("호스트로 kind 선분류: huggingface.co→hf·github.com→github·arxiv.org/doi.org→paper·그 외→official", () => {});
it("URL 꼬리 구두점(각주 관례 '.'·')')을 떼고, 중복 URL은 접는다", () => {});
it("참고문헌 매칭: 벤치마크 명칭 토큰이 제목에 전부 들어간 항목만 후보(대소문자·하이픈 무시)", () => {});
it("매칭된 참고문헌의 arXiv id가 있으면 paper 후보 URL(https://arxiv.org/abs/<id>)을 만든다", () => {});
```

- [ ] **Step 2: 구현** — `verifier.ts`: 4조각 계약 타입(제네릭 `Verifier<T>` — select는 **순수 읽기**로 3버킷 반환, apply가 모든 쓰기 담당·머리주석에 §3 계약: 파서 빈손 착지·apply 단일 트랜잭션·수렴은 카드 상태 전이) + `VERIFIERS` 목록. `local-evidence.ts`: `extractFootnoteUrls(fullText, name)`·`matchReferenceCandidates(refs, name)` 순수 함수(카드 slug가 아니라 **name·slug 양쪽 표기**로 창을 찾는다 — 원문은 "HumanEval"이지 "humaneval"이 아니다).
- [x] **Step 3: GREEN + Commit**

> **완료(f3de55c + 리뷰 반영 8904a9b)** — **플랜 정정**: Step 1의 "명칭 토큰이 제목에 전부 들어간 항목만 후보" 문구가 스펙 §4보다 좁았다(mmlu ← "Measuring Massive Multitask Language Understanding" 대표 예가 그 규칙으로는 알고리즘상 불성립 — 리뷰 확정). 리뷰 반영으로 **약어 채널**(정규화 표기 길이≥3이 제목 이니셜 문자열의 연속 부분열) 추가 — 스펙 정렬. GSM8K·HumanEval류(명칭≠제목)는 로컬 매칭 밖(웹 폴백 — 도크·불매칭 테스트로 정직 고정). 그 외 이탈(Verifier<T,V> 판정 이음새·메서드 문법 이변성·spellings 배열·스팬×창 겹침·짝 괄호·ASCII 단어 경계·약어 하이픈 구분자) 전부 리뷰 타당 판정. 뮤턴트 킬 3건 실측.

**Files:** Create `src/verify/benchmark/select.ts`·`prompt.ts`·`parse.ts` · Test Create `tests/verify/benchmark-select.test.ts`·`benchmark-parse.test.ts`·`benchmark-prompt.test.ts`

- [ ] **Step 1: 실패 테스트**

```typescript
// select — PGlite 실DB
it("pending isNew를 유니크 slug로 묶고 카드 최초 created_at asc→slug asc 결정론 순서", async () => {});
it("기존 active slug·alias와 일치(resolveNewBenchmarks)하면 autoApprove 버킷 — 검증 대상 아님", async () => {});
it("같은 slug의 rejected 카드가 있으면 autoReject 버킷(명부) — 검증 대상 아님", async () => {});
it("verify 버킷만 limit을 소비한다 — autoApprove·autoReject는 무제한", async () => {});
// parse
it("verdict·reason 없는 출력은 빈손(null) — 던지지 않는다", () => {});
it("verdict=public인데 links가 비면 모순 — 빈손", () => {});
it("foldInto는 프롬프트에 실린 어휘 slug만 — 밖이면 그 필드만 버림(신규 취급)", () => {});
it("links 판독은 parseBenchmarkLinks 재사용 — SSOT 밖 kind·비http 탈락", () => {});
it("slug 교정값은 kebab 재정규화 — 비거나 형식 위반이면 원 slug 유지", () => {});
// prompt
it("카드 발췌(최대 5)·로컬 후보(각주/참고문헌 출처 표기)·어휘 전체·출력 스키마를 싣는다", () => {});
it("'로컬 후보 우선 검증·추측 URL 금지·확신 없으면 foldInto 대신 신규' 문구를 담는다", () => {});
```

- [ ] **Step 2: 구현** — select는 순수 읽기 3버킷(즉시 처리 실행은 apply/run-verify의 몫 — 계약 주석). 출력 스키마(스펙 §4):

```json
{ "verdict": "public|origin_paper|not_found", "name": "...", "slug": "...", "aliases": [],
  "foldInto": null, "links": [{"kind":"...","url":"...","reason":"..."}], "hfId": null, "reason": "..." }
```

- [x] **Step 3: GREEN + 무력화 1건**(foldInto 화이트리스트 제거 → 어휘 밖 접기 테스트만 빨강) **+ Commit**

> **완료(d27998a + 리뷰 반영 cd4870f)** — 판단 이탈 6건 전부 리뷰 타당 판정: extractJson export(관용 규칙 드리프트 방지)·parse(raw, ctx)(vocabSlugs는 buildPrompt 반환과 단일 원천 — 어댑트는 run-verify 조립 몫)·{prompt, vocabSlugs} 반환·각주 스캔 fullText 우선 무절단(각주는 문서 꼬리)·**어휘>명부 우선**(§6 수동 생성 구제 경로)·지역 slugify(harvest-cwc 동형). 리뷰 반영: 붙임 표기 폴백(spellings에 하이픈 제거 — "TruthfulQA"류 각주 포착)·명부는 isNew=true 거절만(링크 부정과 실체 무효의 의미 분리)·프롬프트 단언 좁힘. 뮤턴트 킬 3건 실측. **스펙 §4의 "slug 교정값이 기존 unique와 충돌하면 원 slug 유지"는 파서가 아니라 apply의 몫으로 이관됨** — 아래 T4 Step 1에 테스트로 추가(리뷰 발견: 누락 시 unique 위반→롤백→매 회차 재선정 예산 누수).

### V-Task 4: 인입 apply + HTTP 실측

**Files:** Create `src/verify/benchmark/apply.ts` · Test Create `tests/verify/benchmark-apply.test.ts`(PGlite·httpCheck 스텁 주입)

- [ ] **Step 1: 실패 테스트**

```typescript
it("public·신규: promoted 생성(aliases에 원 slug)+links·hfId 저장+카드 전부 approved+링크 upsert(source note_auto·quotes coalesce)", async () => {});
it("public·foldInto: 신규 행 없이 대상 aliases에 slug 추가 + 카드를 그 벤치마크로 승인", async () => {});
it("origin_paper: 생성 + links에 출처 논문 arXiv paper 링크를 결정론으로 병합(arXiv 없으면 links null·생성만)", async () => {});
it("not_found: 카드 전부 rejected + payload에 판정 reason 병기", async () => {});
it("autoApprove 버킷: 호출 없이 기존 벤치마크로 카드 승인 · autoReject 버킷: 호출 없이 거절", async () => {});
it("🔴 HTTP 실측: 실패(404·타임아웃) URL 항목만 버린다 — 남은 링크 1+면 public 유지, 0이면 links null 저장", async () => {});
it("🔴 hfId 선점 시 그 필드만 포기(ingest-pass-d 동형) — 나머지는 커밋", async () => {});
it("🔴 slug 교정값이 기존 벤치마크와 충돌하면(foldInto 아님) 원 slug로 생성한다 — unique 위반 롤백·매 회차 재선정 예산 누수 차단(T3 리뷰 인계: 파서는 형식만 보장)", async () => {});
it("한 트랜잭션: 카드 전이 실패 주입 시 벤치마크 생성도 롤백", async () => {});
it("기존 링크(quotes 있음)는 안 덮는다 — quotes coalesce(approveNoteBenchmarkLink 동형)", async () => {});
```

- [ ] **Step 2: 구현** — `applyBenchmarkVerdict(db, target, verdict, deps: { httpCheck })`. httpCheck는 `(url) => Promise<boolean>` 주입(실전은 GET·redirect 추적·8초 타임아웃·2xx/3xx — run-verify가 조립). slug당 한 트랜잭션. 같은 회차 순차 처리 전제(어휘 재독은 run-verify가 담당).
- [x] **Step 3: GREEN + 무력화 2건**(HTTP 실측 우회 → 죽은 링크 테스트만 빨강 · hfId 사전확인 제거 → 선점 테스트만 빨강) **+ Commit**

> **완료(3779d64 + 리뷰 반영 6ba5cdc)** — 판단 이탈 7건 리뷰 타당 판정(HTTP 실측은 트랜잭션 밖 — 쓰기만 한 트랜잭션·fold는 httpCheck 안 부름·origin_paper 앵커 dedup·arXiv 없으면 LLM links 폐기(스펙 문면)·origin+foldInto는 생성(보수성)·pending 가드+jsonb 병합·auto 버킷 별도 export). **리뷰 확정 1건은 라이브 버그** — 링크 INSERT가 pending 가드 밖이라 선별~인입 창에서 수동 거절된 카드의 논문에 링크 생성(리뷰어 PGlite 재현) → 가드 UPDATE 선행·returning 논문만 upsert로 봉합. minor 반영: 주석 키 정렬(`autoRejected→vListRejected` 예외 명시 — T5 원천), quotes 대표="비어 있지 않은 quotes의 첫 카드", fold merged 실패 착지 핀, **hfId 조립 URL도 HTTP 실측**(스펙 §4 실측 범위의 의식적 확장 — 환각 hfId의 정경 슬롯 점유 차단, 실패 시 그 필드만 포기). 뮤턴트 킬 6건(feat 3+fix 3) 실측. T5 참고: httpCheck 호출 수 = links 항목 + hfId 1 — 회차 시간 추정에 반영.

**Files:** Create `src/verify/run-verify.ts` · Modify `scripts/note-run.ts`·`src/ops/job-runs.ts`(NoteRunSummary)·`src/ops/status-data.ts`(이력 표기 — done-line에 V 칸) · Test Create `tests/verify/run-verify.test.ts` · Modify `tests/ops/job-runs.test.ts` 계열(요약 키 트립와이어 — 의식적 갱신)

- [ ] **Step 1: 실패 테스트**

```typescript
it("순서: autoApprove·autoReject 먼저(호출 0) → verify 순차 — 생성 직후 다음 프롬프트 어휘에 반영(같은 회차 wmt 변형 2종이 1생성+1접힘)", async () => {});
it("callLlm 둘째 인자: 검증 호출만 WebSearch — A·B·D 경로 인자 불변", async () => {});
it("파싱 실패는 카드 pending 유지 + vUnparsed 집계 — 다음 회차 재선정", async () => {});
it("요약 키: targetsV·doneV·failedV·vCreated·vFolded·vOriginPaper·vRejected·vAutoApproved·vListRejected·vUnparsed — satisfies 계약 갱신", async () => {});
it("passVDoneLine — '검증 N종: 생성 a·접힘 b·원논문 c·거절 d·어휘 e·명부 f·실패 g'", () => {});
```

- [ ] **Step 2: 구현** — note-run 큐 순서 `A→B → V → D`(V가 만든 벤치마크는 그 회차 D 스냅샷 밖 — 다음 회차 게이트가 잡음, 주석으로 계약 명시). 실패 격리는 D 동형(종 단위 try·failedV).
- [ ] **Step 2b (T1·T2 리뷰 인계)**: note-run.ts 머리말 사용법 동기화(--pass v·--verify-limit·"네 큐"·예산 셋 — run-budget.ts:13 패리티 주장 회복) + selectTargetsForMode v 빈손 분기 핀 테스트 1건(tests/notes/select-targets.test.ts).
- [x] **Step 3: GREEN + 무력화 1건**(V의 allowedTools 제거 → WebSearch 인자 테스트만 빨강) **+ 전량 + tsc + Commit**

> **완료(f3bad2a + 리뷰 반영 8f28bf4)** — 리뷰 확정 0(기존 A·B·D 무손 전수 확인·요약 키 삼중 핀). 판단 이탈 타당 판정: done-line 렌더는 status-data가 아니라 summarizeRun(플랜 파일 지목이 낡음)·VERIFIERS 범용 루프는 둘째 검증기 때 설계 과제(주석 예약)·**limit 0이면 auto 버킷도 안 돎**(0=끔의 일관 — auto 승인도 '산출')·V 선별은 recordRun 안(같은 틱 B 적립 카드 포함)·파싱실패 조건부 칸. 리뷰 minor 반영: 선별 실패 격리를 runVerify 안에(던지지 않는 계약 — 일시 DB 오류가 그 회차 A·B 이력을 지우지 않음)·failed 착지 로그를 '실패 benchmark/slug' 한 형식으로(§9 grep 정합)·3xx 핀·주석 귀속. 스펙 §3 관측 문구는 일곱 칸+조건부 파싱실패로 갱신(플랜·코드가 정본). 뮤턴트 킬 3건 실측. **T6 메모**: defaultHttpCheck는 UA 없는 Node fetch — 봇 차단성 403으로 산 링크가 버려질 수 있음(수동 SQL 구제 수용). grep 어휘: `→ 접힘(`·`hfId 충돌로 포기`·`실패 benchmark/`·`실패 V 큐 선별`·이력 `Pass V 파싱실패`.

### V-Task 6: 운영 (코디네이터 전담 — 서브에이전트 금지)

- [x] **선행**: 브랜치 `verification-line` 시작 시 `note_run_policy.enabled=false`(러너는 체크아웃 브랜치를 돎 — benchmark-entity 사이클 실증 처방) · **V-Task 1 커밋 직후 0044 적용**(컬럼 추가는 양방향 안전 — 0043을 미루다 /status 500 났던 함정의 역학습: 새 코드가 먼저 돌 위험이 있으면 선적용)
- [x] 구현 완료 후: 전량 스위트·tsc → 러너 재활성(enabled=true·**verifyLimitPerRun 0 유지**)
- [x] **1종 실측**: `npm run notes:run -- --pass v --limit 1` — 판정 종류·links HTTP 재확인·카드 전이·소요 시간. 산출 검수 통과 시 verifyLimitPerRun=50 개방
- [x] 217장 소진 관망(유니크 ~150종·예상 3틱) → **접힘(vFolded) 목록 눈검수**(오접이 가장 비싼 실패) · 생성/거절 비율·명부 적중 기록
- [x] 스펙 §9 지표 기록 → master 병합 → 러너 정상 확인(다음 틱 무해 확인)

> **§9 기록(2026-08-19~20 소진 실측)** — **카드 217장 전량 자동 처리(사람 개입 0)**: 승인 216·거절 1·잔여 0. 판정 분포: **생성 143·접힘 8·원 논문 2·거절 1·어휘 자동승인 5·명부 0·파싱실패 2**(재시도로 소진). 1종 실측(p3): 50초 — 약어 동명이인(Public Pool of Prompts vs Python Programming Puzzles)을 카드 문맥으로 정확히 갈라 name 교정+원 표기 alias. **접힘 눈검수 오접 0** — wmt 가족(14/2014/2015 En-De·En-Fr·En-Ru → wmt-en-de 등) 붕괴, ms-coco→mscoco, squad-1-1→squad, imagenet 변형 4→imagenet, labyrinth→deepmind-lab(옛 이름 웹 확인), **sst2(CLIP OCR 문맥)→rendered-sst2와 sst-2(GLUE)→sst-2-glue-dev로 같은 표기를 문맥 따라 다른 벤치마크로 분리**. 거절 1건 = google-news-100b(비공개 내부 코퍼스 — 게이트 문면 그대로). 원 논문 예외 실전 2건 = **drawbench**(설계 때 예측한 바로 그 케이스)·platformers. **실패 131건(10~12시 틱 — 세션 한도)이 재시도로 전량 자기 회복** — 카드 pending 유지→다음 틱 소진, §3 수렴 계약의 실전 증명. 최종: 벤치마크 35→**180종**(cwc 31·promoted 149), **links 180/180(100%)** — 항목 445(hf 130·paper 126·official 101·github 88), **hfId 122/180(68%·전부 유일)**, 논문 링크 304행(note_auto 267). 무작위 표본 8/8 링크 HTTP 200. 시간: slug당 ~50-80초. 신설 145종은 빈 페이지라 Pass D가 후속 틱에서 절을 채움(빈 페이지 우선 — 의도된 흐름).

## Self-Review 메모

- **스펙 커버리지**: §2 게이트·예외→T3 파서·T4 apply / §3 이음새·수렴·관측→T2·T5 / §4 선별·로컬 증거·프롬프트·파서·인입·HTTP→T2·T3·T4 / §5 Pass D 무변경→어느 태스크도 ingest-pass-d를 안 만짐(T5가 note-run만) / §6 명부→T3 select·T4 autoReject / §7 소급→T6(별도 배치 없음 — V 큐가 소진) / §8 위험→무력화 4건(foldInto 화이트리스트·HTTP 우회·hfId 사전확인·allowedTools 경계) / §10 범위 밖 침범 없음.
- **타입 일관성**: links·kind는 전부 schema `BENCHMARK_LINK_KINDS` $type 파생(재선언 금지 — notes/types 선례). `Verifier<T>`의 T는 검증기별(벤치마크는 slug 그룹 타입) — 러너는 T를 모른 채 예산·순서만.
- **⚠ 러너 브랜치 함정(재기록)**: 개발 기간 내내 러너 꺼짐 = 신규 논문 A/B도 멈춤(지난 사이클과 같은 트레이드오프 — 기간 짧게). V 큐 배선 커밋(T5) 전까지는 켜도 안전하지만 단순함을 위해 일괄 꺼둠.
- **의식적 계약 확장 2곳**: NoteRunSummary 키 집합(T5 — 트립와이어 테스트를 같은 커밋에서 갱신), PASS_MODES(T1). 나머지 계약(파서 빈손·isNull·quotes coalesce)은 전부 기존 재사용.
