# 실행 구조 리뉴얼 설계 — 잡 레지스트리 · 단일 실행기(라운드로빈) · 예산=시간당 상한 · 공급자별 정책 · /status/jobs

작성 2026-09-23 · 전제: 개념 층 사이클(c87093c)·큐레이터 묶음 분리(0e103b4). 이 문서는 brainstorming 산출물이다 — 플랜이 절 번호를 인용한다.

## §0 사용자 결정

| # | 결정 | 뜻 |
|---|---|---|
| J1 | LLM 큐가 핵심, 주간 수확도 같은 표에 **구분해 표시**하고 수확 방식(시점·재시도·순서 의존)도 함께 고친다 | 수확 잡을 데몬으로 옮긴다 — 일요일 03:00 한 줄 배치 은퇴 |
| J2 | 접근 ① 잡 레지스트리 + 단일 실행기 | 외부 스케줄러 없음, 현행 advisory lock·LISTEN·틱 유지 |
| J3 | 정책은 **전역 한 벌 + 잡별 덮어쓰기(선택)** | 공급자를 고르면 그 공급자의 모델·effort만 펼침 |
| J4 | 예산 = **시간당 상한**(잡별) + 전역 일일 총량(선택) | "라운드" 단위 폐지 |
| J5 | 인용 판정(judge, Ollama)은 배치 잡으로 바꾸되 **구현 뒤 실측하며 재확인** | 규칙 실패분에만 쓰이는 마지막 단계임을 유지 |
| J6 | 잡마다 "무엇을·언제·왜" 세 줄을 화면에서 ⓘ 호버·펼침으로 보여 준다 | 표는 한 줄에 판단에 필요한 것만 |
| J7 | 화면·상태 어휘는 검증된 레퍼런스 관례를 따른다 | BullMQ/Sidekiq 큐 표(한 행=한 잡·일시정지·재시도) · GitHub Actions 실행 목록(트리거·상태·[Run]) · Airflow(주기·마지막·다음) |
| J8 | (2026-12-05) 잡 아래에 **호출 종류**를 한 단계 둔다 — 잡 = 언제·얼마나, 종류 = 무엇을 묻나. 모델·폴백은 종류 칸 → 집 잡 칸 → 추천표 → 전역 칸 순으로 읽는다 | J3(전역 한 벌 + 잡별 덮어쓰기)은 그대로이고 그 사이(종류)와 아래(저장소 추천표)에 층이 생긴다. 공급자 묶음 규칙은 모든 층의 주·폴백 칸에 그대로다. 정본은 [호출 종류 설계](2026-12-05-llm-call-kinds-design.md) §3 · §5 · §5.1 |

## §1 실측(2026-09-23, 탐색 보고 요약)
- 정책은 `note_run_policy` 한 행: limit_per_run·enrich_limit·verify_limit(회차 단위 3종)·창 0~8·model(claude 전용)·effort(공용)·provider·fallback·codex_model·run_now·paused 3컬럼.
- 데몬 판정 `planNextWork`: paused → run_now(drain_all) → curate → paper_ready/backlog(drain_notes) → tick∧창∧curateDue → tick∧창(drain_batch). **굶김 경로**: 신호를 꺼내며 비우므로 백로그가 있으면 틱을 drain_notes가 가져가 그 시간의 배치·큐레이션이 건너뛰어진다.
- 검증 3종(벤치마크→저자→기관)이 verify 예산 하나를 앞에서부터 소진 — 저자 113명 검증 0/113.
- 폴백이 답해도 노트·요약의 model이 주 공급자 라벨로 기록된다(provenance 오류). effort는 claude 어휘가 codex에 그대로 간다. enabled=false여도 배치는 돈다. 일일 총량 상한 없음. 이력 화면이 blocked·aborted를 "실패"로 표시.
- 주간: `scripts/weekly-run.ts` → 8스텝 순차(cwc·github·conferences·s2·authors·rebuild·judge·evolution(폐지)), 6일 신선도 가드, 실패 스텝은 다음 주. judge = Ollama qwen3:14b 회당 20건(needsLlm 인용; pending 43건이 지도 엣지에서 빠져 있음). Ah-WeeklyRunner 스케줄러 일요일 03:00 + 로그온 만회.
- 죽은 것: evolution 잡·[진화 제안] 버튼(400을 "완료"로 표시), NOTE_RUN_STALE 주석, "OS 60분 틱" 주석 4곳.

## §2 잡 레지스트리(`src/jobs/registry.ts`)
화면·데몬·이력·API가 전부 이 표를 읽는다(kind 디스패치 관례 — 잡 추가 = 선언 1건).

```ts
export type JobMode = "immediate" | "batch" | "periodic";
export type JobGroup = "llm" | "harvest";
export type JobDef = {
  id: JobId;                       // "note" | "suggest" | "enrich" | "verify.benchmark" | "verify.author" | "verify.institution" | "curate" | "judge" | "cwc" | "github" | "conferences" | "s2" | "authors" | "rebuild"
  group: JobGroup; mode: JobMode;
  label: string;                   // 표 이름
  describe: { what: string; when: string; why: string };  // ⓘ 세 줄(J6)
  defaults: { enabled: boolean } & ({ perHour: number } | { intervalDays: number });
  usesProvider: boolean;           // 공급자(claude/codex) 정책·한도 정지의 영향을 받는가(Ollama·수확은 false)
  usesWindow: boolean;             // 조용한 시간 창을 지키는가(즉시 잡·수확은 false)
  unit: string;                    // "논문" | "개념" | "제안" | "저자" | "기관" | "회차" — 요약 문장 단위
  hasWork: (ctx: JobCtx) => Promise<number>;          // 지금 처리 가능한 단위 수(0이면 실행 안 함 — 순서 의존을 대체)
  runOne: (ctx: JobCtx) => Promise<UnitResult>;       // 한 단위 처리(즉시·배치) 
  runRound?: (ctx: JobCtx) => Promise<RoundResult>;   // 주기 잡·큐레이션은 회차 단위
};
```

| id | group·mode | 기본 | usesProvider/Window | 단위 | 비고 |
|---|---|---|---|---|---|
| note | llm·immediate | perHour 20 | ✓/✗ | 논문 | 도착 NOTIFY·백로그. 완료 뒤 같은 논문 suggest를 이어 붙임(현행) |
| suggest | llm·immediate | perHour 20 | ✓/✗ | 논문 | 노트 있음 ∧ suggestVersion 낡음 |
| enrich | llm·batch | perHour 10 | ✓/✓ | 개념 | 현행 enrich-targets 선정 |
| verify.benchmark / verify.author / verify.institution | llm·batch | perHour 5 각 | ✓/✓ | 제안/저자/기관 | 검증기 3종을 **잡 3개로 분리**(예산 기아 해소) |
| curate | llm·periodic | intervalDays 7 | ✓/✓ | 회차 | 회차 = 묶음별 호출 ≤3(현행) |
| judge | llm·batch | perHour 60 | ✗(Ollama)/✗ | 인용 | needsLlm 대기 있으면 매 틱(J5 재확인) |
| cwc·github·conferences·s2·authors·rebuild | harvest·periodic | intervalDays 7(conferences 14) | ✗/✗ | 회차 | 회차 크기는 현행 스텝 함수 그대로. **부분 실패는 partial**로 기록해 다음 틱에 이어감 |

- 의존은 선언하지 않는다 — `hasWork`가 데이터 조건으로 대체(judge는 needsLlm 0이면 0, authors는 스냅숏 대상 0이면 0). 유일한 진짜 의존 note→suggest는 note 잡 안에서 이어 붙인다.
- 은퇴: evolution(잡·enum 값·버튼·JOB_INTERVAL_DAYS·WeeklySteps.evolution), `weekly` 묶음 잡, `scripts/weekly-run.ts`, Ah-WeeklyRunner 스케줄러 등록(코디네이터가 해제), `note_run_policy`(§4로 대체), `--stage` CLI(→ `--job`).

## §3 실행기(`scripts/note-run.ts` + `src/jobs/scheduler.ts` 순수)
- 유지: advisory lock 7101·reserve 커넥션·`LISTEN note_runner`·30초 안전망·60분 틱·기동 시 aborted 종결·잠금 건강 확인·정상 종료 신호.
- 신호 어휘: `paper_ready:<id>` · `run:<jobId>`(수동, 창·주기·상한 무시 1단위/1회차) · `resume:<provider>` · `tick`. 구 `run_now`·`curate`는 `run:note`·`run:curate`로.
- **판정(순수 `pickNextJob(state): JobId | null`)**: 후보 = 켜짐 ∧ 백오프 밖 ∧ (usesProvider면 그 공급자 정지 아님) ∧ 모드별 조건(immediate: hasWork>0 / batch: 창 안 ∧ 시간당 여유 ∧ hasWork>0 / periodic: 마지막 ok + interval ≤ now ∧ hasWork>0) ∧ 일일 총량 여유(usesProvider 잡만). 수동 `run:` 요청은 조건 무시하고 최우선. 그 밖은 **가장 오래 기다린 잡**(lastRunAt asc, null 먼저). 한 번에 **한 단위**만 실행하고 재판정(라운드로빈).
- 시간당 상한: 잡별 메모리 링버퍼(실행 완료 시각 60분 창). 일일 총량: 자정 리셋 카운터(usesProvider 잡 합).
- 실패: 단위 실패 → 그 단위 억제(현행 failure-cooldown, 논문·엔티티 id 키) ; 회차 실패(periodic) → 잡 백오프 1h×2ⁿ(≤24h, job_runs 연속 실패로 계산 — 현행 curateDue 규칙을 전 주기 잡으로 일반화). partial(부분 실패)은 백오프 없이 다음 틱.
- **한도(blocked)**: `classifyProviderFailure` 어휘로 감지 → 그 호출은 blocked(실패 아님) → `llm_policy.paused_<provider>_until`(reset_at 있으면 그 시각, 없으면 null=수동) → 폴백 켜짐이면 보조 공급자로 1회 재시도, 보조도 막히면 둘 다 정지. 정지 중 Ollama·수확 잡은 계속. 자동 재개 = until 도래 시 판정이 스스로 통과, 수동 = `resume:<provider>`.
- `--once`: 라운드로빈을 실행 가능한 잡이 없을 때까지 1패스(상한 준수) 뒤 종료. `--job <id>`: 그 잡만.
- 호출 결과 `{ text, provider, model, effort, fellBack }` — 노트·요약에 **실제 답한 값** 기록.

## §4 정책 표(마이그레이션 `0051_job_runner.sql`)
- `llm_policy`(한 행 `default`): `provider` claude|codex · `fallback` bool · `claude_model` null|sonnet|opus · `claude_effort` null|low|medium|high|xhigh|max · `codex_model` null|(허용 목록) · `codex_effort` null|(codex 허용 어휘 — 구현 시 codex CLI 문서로 확정, 표는 `src/notes/llm-provider.ts` 한 벌) · `window_start_hour`·`window_end_hour`(기본 0·0=하루 종일) · `daily_cap` int null · `paused_claude_until`·`paused_codex_until` timestamp null · `updated_at`.
- `job_policy`(잡별 행, pk `job_id`): `enabled` · `per_hour` int null · `interval_days` int null · 덮어쓰기 `provider`·`model`·`effort`(null=전역) · `manual_requested_at`(수동 실행 대기 표지 — NOTIFY 유실 대비) · `updated_at`. 행이 없으면 레지스트리 기본값으로 읽고 저장 시 생성(upsert).
- **어려우면 큰 모델로 다시**(2026-11-26 — 사용자 "어려운 저자 검증이나 어려운 task가 있을 거고 굳이 astra로 돌릴 필요 없을 LLM 잡도 있을 거 같은데 줄일 수 있으면 줄이는 것이 좋지" → "추천대로 해주고").
  - 잡이 주 공급자의 모델을 덮어썼고 그 모델이 전역 모델과 다르면, 유효 정책에 **다시 물을 칸** `escalation`이 선다(`resolveJobPolicy`). 값은 주 공급자의 전역 칸이다(비면 CLI 기본 — codex `gpt-6.2-astra`). 공급자를 바꿔 타면(`routedPolicy`) 없다. **2026-12-06부터** 이 칸은 잡 단위 정책이 아니라 호출 종류의 정책(`resolveCallPolicy`)이 풀고, 전역 모델이 주 모델보다 클 때만 선다(크기 순서 `llm-vocab.ts` — 호출 종류 설계 §5).
  - 러너는 답이 애매·없음·못 읽음일 때만 같은 프롬프트를 그 칸으로 한 번 더 묻는다(`trackLlm.callStrong` · `canEscalate`). 조건은 잡마다 파서 옆에 둔다:
    - 정리 노트·연결 제안: 저장 못 할 답(형식·언어 — `readNoteAnswer`·`suggestAnswerProblem`). 큰 모델 답도 못 쓰면 종전처럼 실패.
    - 절 보강: 못 읽은 답·한국어가 아닌 절(`enrichAnswerProblem` — 읽을 수 있는 답의 정의는 hfId 확인 표지와 같은 `enrichOutputReadable`). 큰 모델 답을 못 읽으면 앞 답.
    - 검증: 못 읽은 답 · 검증기가 애매하다고 본 답(`Verifier.escalate` — 저자: 첫 검증에서 신원이 "같은 사람"이 아님). 큰 모델 답을 못 읽으면 앞 답.
    - 첫 쪽 소속: 못 읽은 답 · 첫 쪽에 소속 없음. 큰 모델 호출이 실패하면 호출 실패와 같다(앞 답을 쓰지 않는다 — "소속 없음" 읽기는 다시 묻지 않으므로).
  - 다시 물은 수는 회차 요약 "큰 모델로 다시 N"이다(`llmEscalated` — `llmClaude`+`llmCodex`의 부분집합, 0이면 칸 없음).
- `job_runs`: `job`을 텍스트 enum → **JobId 어휘**(verify.author 등 추가, weekly·evolution·notes 값은 과거 행 존치 — 화면 라벨 표에 "구" 항목) · `status`에 `partial` 추가 · `unit_count` int(회차가 처리한 단위 수) · `provider`·`model`(실제 답한 값, null 허용). `ok` boolean은 유지(status에서 파생 — 이월 삭제).
- 백필: `note_run_policy` 행 → `llm_policy`(provider·fallback·model→claude_model·effort→claude_effort·codex_model·창·paused) + `job_policy`(enabled 전체; limit·enrich·verify 값은 시간당 기본값으로 **치환**하지 않고 기본값 사용 — 단위가 다르다) → `note_run_policy` DROP.

## §5 이력·요약
- 상태 5어휘: `ok`(성공) · `partial`(부분: 일부 단위 실패/한도 전 중단) · `failed` · `blocked`(한도) · `aborted`(기동 시 좌초). 화면 색·라벨 표 한 벌(`src/jobs/status-vocab.ts`).
- 요약 문장은 잡의 `unit`과 `RoundResult` 카운터로 `summarizeRun` 한 벌이 만든다(현행 3벌 → 1벌). 즉시·배치 잡은 단위 1개마다 job_runs 행을 만들지 않고 **틱 단위(60분) 묶음 행** 하나에 누적(unit_count·카운터 합산) — 행 폭증 방지.
- 부분 회차의 머리 `성공 N · 실패 M`(2026-11-18 사용자 물음 "부분이면 일부 성공인가 · 성공 수를 같이"): `partial` 행과 성공이 하나라도 있는 `failed` 행은 맨 앞에
  이 쌍을 세운다(ok·blocked·aborted 행은 그대로). 잡마다 성공을 세는 칸이 달라("수확 11" · "프로필 15" · "검증 3") 표 `OUTCOME_RULES`(summary.ts — SUMMARY_RULES 옆)가
  잡별로 고른다 — 묶음 행은 단위 칸(성공 = unitsOk + unitsPartial · 실패 = unitsFailed), 회차 행은 counters(s2 = 재수확 + 폴백 채움 + 포착 다시 찾음 · authors =
  갱신한 프로필 · citations.snapshot = 점, 실패는 대상 − 점 − S2에 없음). 쌍에 쓴 칸은 꼬리에 다시 싣지 않는다. 회차 하나가 단위인 잡(curate · rebuild ·
  spotlight · recommend)과 구 잡은 쌍이 없다. 회로 사유는 "S2 429 회로 — 연속 거절 n건에 중단"(n = 회로를 연 연속 S2 거절 수 — 성공 수가 아니다 · 옛 행의
  "n건 뒤 중단"도 요약이 같은 말로 읽는다).
- /status/jobs 이력 표: 최근 50, 잡 필터, 열 = 잡·시각·소요·상태·요약·공급자/모델.

## §6 화면 `/status/jobs`(§4 접근 승인분)
1. 상단 띠: 데몬(가동·마지막 틱·잠금) · 공급자 배지(정상/막힘·재개 예정) · 오늘 호출/일일 총량.
2. 전역 정책 카드: 공급자 선택 → 해당 모델·effort만 펼침(다른 쪽 접힘), 폴백 스위치(켜면 보조 공급자 칸도 펼침 — 두 공급자 칸의 legend는 같은 말 "추천값이 없을 때 · 큰 모델로 다시": 2026-12-06부터 호출 종류마다 저장소 추천값을 먼저 따라 이 칸은 폴백 전용 값이 아니다 · 호출 종류 설계 §5), 조용한 시간, 일일 총량, [저장].
3. 잡 표(그룹 2: LLM / 수확). 열: 잡(+ⓘ 호버 3줄) · 상태(대기·진행 중·막힘·꺼짐·백오프) · 주기/상한 · 마지막(시각+요약+결과색) · 다음(예정 시각 또는 백로그 N). 행 끝: 켜기/끄기 · [지금 실행] · 펼치기(설명 전문 · "다르게" 덮어쓰기 · 최근 5회차).
4. 큐레이터 제안 카드(이동).
5. 이력 표(§5).
- /status: 정책 카드·수동 실행 버튼·제안 카드 제거, 신선도·대기열·이력 요약 유지 + "잡 관리 →" 링크. nav 뱃지 규칙 무변.
- API: `GET/POST /api/jobs/policy`(전역) · `POST /api/jobs/[id]/policy` · `POST /api/jobs/[id]/run` · `POST /api/jobs/resume {provider}` · `GET /api/jobs/state`(표 데이터·30초 새로고침). 구 `/api/notes/policy`·`/api/ops/run`·`/api/notes/curate-now`·저자/기관 [갱신] API의 runNowRequested 사용은 새 라우트/`run:<jobId>`로 교체.
- 클라 번들 규율: 레지스트리의 `describe`·`label`은 순수 상수 모듈(`src/jobs/registry-meta.ts`)로 분리해 클라가 import, `run/hasWork`는 서버 모듈.

## §7 운영 절차(코디네이터)
0051 적용 → Ah-WeeklyRunner 해제(`schtasks /Delete`) → 데몬 재시작(cmd 루트 taskkill /T /F → /Run) → 실측: 기동 만회(수확 잡 주기 도래분)·라운드로빈(노트 백로그 중 배치 끼어듦)·verify.author 진행·judge 43건 소진(J5 재확인)·한도 정지/재개 경로(강제 재현 불가면 단위 테스트 핀).

## §8 이월
Ollama/HTTP LLM 스택(`src/llm/*`) 통합 · `job_runs.ok` 삭제 · 큐레이터 distinct 기억 무효화 UI · 잡별 동시성(>1) · 수확 회차 크기 노브 화면 노출.

## §9 테스트
레지스트리 전수 핀(id·describe 3줄 비어 있지 않음·mode별 필수 필드) · `pickNextJob` 판정 표(즉시/배치/주기 × 켜짐·창·상한·백오프·정지·수동) · 라운드로빈(백로그 100 + 배치 대상 있을 때 교대) · 시간당 링버퍼·일일 총량 · 한도 감지→공급자 정지→폴백→자동 재개(until)·수동 재개 · partial 기록·백오프 계산 · 백필 SQL(PGlite) · 요약 한 벌 · API 4종 입력 검증 · 화면 렌더(공급자별 칸 접힘·ⓘ 세 줄·상태 어휘) · `--once`/`--job` · 트립와이어: weekly·evolution·run_now·`--stage`·`note_run_policy` 소스 0건.

**구현 기록 — 후속 5: partial 주기·stale 대상·429 회로·정지 사유(2026-10-25 · 브랜치 jobs-s2-loop · 마이그레이션 0073)**: 실측 — 주기 1일 s2·authors가 10-22부터 **매시간** 돌았다(10-25 02:38~08:28Z 회차가 매시 두 줄, 전부 partial · done 1~21 · failed 1~19 · retries 16~49 — 코디네이터 실측 retries 19~49). 원인 둘의 되먹임: §3 주기 판정이 `lastOkAt`(ok 회차만)이라 429 한 건으로 partial이 된 회차가 다음 도래를 못 밀었고, `harvestBatch`가 신선도와 무관하게 `s2_fetched_at asc nulls first` 머리 22편(`roundSizeFor(214, 10, 1)`)을 집어 같은 논문을 하루 24번 다시 받았다 → 요청 24배 → 429 → partial. 고침 — ① `RunFacts.lastDoneAt`(job-runs `isDoneRun` = 성공 ∪ 종결된 partial 중 unit_count ≥ 1)을 `periodicDue`가 먼저 본다(없으면 lastOkAt). 처리 0건 partial은 세지 않는다(곧바로 도래 — 그 대기는 partial 1단계·429 회로 백오프). 화면 다음 도래(`periodicNextAt`)도 같은 칸 ② 회차 대상 = `s2_fetched_at`·`author_fetched_at`이 null이거나 now − `TARGET_MAX_AGE_DAYS`(s2 10·authors 7)보다 이른 것만(`coverage.ts dueCutoff` · `harvest.ts s2DueWhere`·`authorDue` · hasWork = `countDueTargets` 한 벌 — s2는 폴백 논문 수를 더한다). 회차 크기는 상한일 뿐 신선한 대상으로 채우지 않는다. 수동 `/api/harvest`는 body `force`면 신선도 무관(종전), 데몬 수동 실행(`/api/jobs/[id]/run`)은 같은 술어 ③ S2 429 회로 `s2Circuit`(runners/harvest.ts — `S2_429_CIRCUIT` 5): S2 fetch를 감싸 요청 층 재시도 + "Semantic Scholar 429"로 끝난 호출을 성공 없이 이어 세고, 문턱이면 대상 사이 `shouldStop`으로 그 자리에서 멈춘다(남은 대상은 다음 회차) → partial "S2 429 회로 — n건 뒤 중단" + counters.circuit 1 → `backoff.ts`가 회차 **끝** + 1h(다음 틱 `jobVerdict` "backoff") ④ 데몬이 16:29(로컬) 종료 코드 0xC0000409로 죽었는데 `logs/notes-run.log`에 아무 말이 없었고 `/status`는 "데몬 정지"뿐이었다 — `note-run.ts` exit·uncaughtException·unhandledRejection에서 `[note-run <ISO>] 데몬 종료 — 코드 n · 사유 …`를 `fs.writeSync(1)`로, 데몬(맥박 행 소유자)이면 `daemon_heartbeat.stopped_at·stop_reason`(0073)을 best-effort(3초)로. 네이티브 크래시는 JS가 손쓸 틈이 없어 사유 칸이 비는 것 자체가 신호다 — 띠는 "종료 사유: 기록 없음(급정지)" + 로그 마지막 줄(`src/ops/daemon-log.ts`, 끝 4KB·120자), 홈 경보·내비 점도 사유를 붙인다. 적용 직후 건식(10-25 09:07Z, SELECT): s2 대상 214 중 회차 대상 0(전부 10-21~24에 받음) · 폴백 1 · authors 대상 134 중 0 — 다음 s2 회차는 폴백 채움 1요청뿐, authors는 10-28(10명)부터.

**구현 기록 — S2 수확의 부분 회차는 그날 다시(2026-12-02 · 마이그레이션 0081)**: 사용자 "2번은 동일한 것은 같은 구조를 같는 것이 좋지 않나?" → "2번은 개선해주고". 후속 5의 "처리 1건 이상 partial = 돌았다"를 **S2 수확 둘(s2·authors — `JobMeta.retryPartial`)에서는 쓰지 않는다**: `runFactsOf`가 ok만 세어(lastDoneAt = 마지막 ok) 부분 회차를 그날 다시 돌리고, 그 사이 대기는 하루(24시간) 안 부분 회차 수 n만큼 1h×2ⁿ⁻¹(`backoff.ts jobBackoffUntil` — 1·2·4·8·16시간). 후속 5가 막은 것(부분 회차가 매시간 다시 돌아 같은 논문을 하루 24번)은 두 배 대기와 신선도 술어(②)가 계속 막는다. 회차 안의 짧은 거절은 수확 반복문이 회차 끝에 한 번 더 보낸다(`src/ingest/harvest.ts s2RoundRetry` — 계량·저자 한 벌). 실측·근거는 `docs/ARCHITECTURE.md` 같은 날 기록. 다른 주기 잡은 종전대로.
