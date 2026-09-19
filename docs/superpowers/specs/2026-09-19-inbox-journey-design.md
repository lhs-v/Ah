# 인박스 여정 리뉴얼 설계 — 논문 한 편의 정리 여정 · 즉시 처리 데몬 · 한도 일시정지 · 단계 이름 정리

작성 2026-09-19 · 전제: 기관 사이클(2026-09-17 스펙, master 5be9c6e) · 개인 루프(master 1e75ec7) · 도커 제거·Postgres 17 서비스(39d0ac4) · **실DB 전량 비움(2026-09-19 18:40, 덤프 storage/backup/paperwiki-2026-09-19-pre-wipe.dump)**.
이 문서는 brainstorming 산출물이다 — 플랜(writing-plans)이 이 문서의 절 번호를 인용한다.

## §0 사용자 결정(확정 — 스펙의 전제)

| # | 결정 | 뜻 |
|---|---|---|
| D1 | 처리 단위 = **논문 한 편의 여정** | 인박스는 "카드 종류별 목록"이 아니라 "아직 안 끝난 논문 목록". 종류별 일괄 탭은 두지 않는다(같은 새 개념을 여러 논문이 낸 경우는 논문 카드 안 표기로 흡수 — §4.D) |
| D2 | 완료 = **자동 판정** | 복구·메타 확인·분류·제안이 모두 처리되면 큐에서 저절로 빠진다. 읽기·하이라이트는 여정 밖(개인 루프) |
| D3 | 도착 확인 카드는 **조건부** | 제목 검색으로 붙은 메타만 "맞나요?" 카드. arXiv ID 직접 경로는 무음. 실패는 기존 복구 카드. 중복 흡수는 알림 한 줄 |
| D4 | 분류 = **primary 태스크 확인, 0개면 고르기** + 선택 "왜 보는가" 한 줄 | Area는 사람이 고르지 않는다 |
| D5 | 내 Area 층은 **사이클 2(앵커 묶음)로 이월**, 이번엔 **동결** | 앵커 ≤6 + 잔여 자동 군집 + /graph 승격 제안 + 앵커 설명 한 줄(LLM 초안·사람 소유) + 임베딩 중심. 이번 사이클은 시드·미매핑·분화·병합을 화면과 배치에서 뺀다(테이블·소비자 26파일 무접촉) |
| D6 | 제안 처리 = **논문당 한 카드 + 체크 일괄 + 상한 3 + 판단 근거** | 이유·인용·유사 기존 개념·"논문 고유 이름" 경고·"다른 논문 N편도 제안". 자동 링크는 접힌 목록으로 보이고 해제 가능 |
| D7 | 화면 = **/inbox 여정 큐(목록 + 차례로 처리) · 논문 페이지 상단 같은 카드 · Home 3블록** | 카드 컴포넌트 한 벌, 단계 계산 함수 한 벌 |
| D8 | Home = **오늘의 관측 3블록**(정리 1장 + 읽기 + 회수) | New(새로 도착) 절 폐지 — 여정 큐가 흡수. 별지도는 높이 절반 |
| D9 | 러너 = **상주 데몬, 즉시 처리** | 논문이 ready·파이프라인 완료되면 시간 창과 무관하게 note→suggest. enrich·verify는 시간 창 배치 유지 |
| D10 | 한도 = **감지 → 일시정지 → 사람이 [재개]** | `blocked ≠ failed`. 자동 백오프·자동 재개 없음. reset 시각을 알면 화면에만 |
| D11 | 껐다 켜도 이어짐 | 대기는 DB 상태에서 계산, 진행 중은 산출물 기준 재개, 기동 시 좌초 기록 `aborted` 종결 |
| D12 | 단계 이름 = **의미 이름** `note · suggest · enrich · verify` | Pass A/B/D/V 기호 폐지. Pass C는 사이클 2의 `cluster`로 흡수(구현 없음) |
| D13 | 사이드 프로젝트(RealtimeEventWorld)에서 가져온 패턴 | ① blocked ≠ failed + reset_at + [이어서 하기] ② 이벤트 깨우기 + 짧은 폴링 안전망 ③ 산출물 기준 재개 |
| D14 | 실DB는 비운 상태에서 시작 | 백필 없음. Area 8개도 재시드 안 함. PDF 107개는 storage/backup/pdfs-2026-09-19(재사용 불가·중복 검토 이월) |

## §1 범위와 분해

- **이번 사이클(이 스펙)**: 여정 상태 모델·카드 4종·/inbox·논문 페이지·Home·suggest 변경·러너 데몬·한도·이름 정리.
- **사이클 2(앵커 묶음, 별도 브레인스토밍)**: my_areas·task_area_map 폐지, 앵커·잔여 군집·/graph 승격·앵커 설명·Pass B 컨텍스트 교체, 소비자 26파일(그래프 레인·별지도·서재·저자·기관 궤적·노트 앵커 색) 이전.
- **이월(기록만)**: 멘탈 모델 최상위 계층 · 읽기 이력을 취향 신호로 · "왜" 축의 별도 묶음 구조 · 백업 PDF 중복 검토 · 정상 종료 대기(§7.6, 선택) · 자동 재개 타이머(두지 않기로 함).

## §2 실측(2026-09-19, 비우기 직전 실DB)

| 항목 | 값 | 함의 |
|---|---|---|
| classify_inbox pending | 개념 링크 295 · 미분류 15 · 미매핑 17 · 병합 3 · 분화 1 · area 제안 110(화면 무노출) | 개념 카드가 건별이라 논문당 ~3장 × 103편 |
| 같은 새 slug를 2편 이상이 제안 | 8월 백업 243 slug 중 21(약 9%) — emergent-abilities 4편·bradley-terry-model 3편 | 별도 뷰 불필요, 카드 안 표기 + 동반 승인으로 충분 |
| 노트 러너 | OS 60분 틱 + 정책 창 0~8시, 대상 = `status ready ∧ mapStatus active ∧ fullText` | **입장(mapStatus active) 전엔 노트가 안 만들어진다** — 새 설계에서 분류 확인이 입장을 겸함(§3.3) |
| 한도 감지 | src/notes·src/ops에 429·usage limit·resetAt 문자열 0 | 한도 회차가 일반 실패와 구별되지 않고 다음 틱에 또 걸린다 |
| 메타 해소 경로 | arXiv ID 직접 → 제목 검색(첫 결과 채택) → 힌트 → needs_review | 제목 경로만 오매칭 위험. 중복(arxivId ∨ s2Id)은 mergePaperPair로 무음 흡수 |
| Area 소비자 | src 26파일 · tests 17파일 | 이번 사이클 무접촉 근거 |
| 수집 큐 | ingest_jobs, 기동 시 running→pending, 스텝마다 파생 표 전량 교체 | 껐다 켜도 이어짐은 이미 성립 |

## §3 여정 상태 모델

### 3.1 단계(파생 — 새 표 없음)
`getJourneyStage(input): JourneyStage` 순수 함수(`src/journey/stage.ts`). 입력은 논문 한 편의 투영이고 첫 번째 참인 단계가 현재 단계다.

| 순서 | 단계 | 조건 | 카드 |
|---|---|---|---|
| 1 | `repair` | status ∈ {failed, needs_review} ∨ pdfPath null | A(기존 복구) |
| 2 | `confirm_meta` | metaSource = 'title_match' ∧ metaConfirmedAt null | B |
| 3 | `classify` | status ready ∧ triageConfirmedAt null | C |
| 4 | `suggest` | 그 논문의 classify_inbox pending(kind ∈ note_task_link·note_concept_link·note_benchmark_link) ≥ 1 | D |
| 5 | `done` | 위 넷 다 아님 | 없음(큐에서 사라짐) |

표시 전용 보조 상태 `awaiting_notes`: `done`이면서 paper_notes 없음 또는 suggestVersion ≠ 현행. 큐 아래 회색 절 "노트 대기"에 보이고 남은 수(N)에 안 센다. 단계 순서는 `getPaperNextAction`(복구→분류→읽기→회수)과 같은 원천을 쓰도록 `paper-next-action.ts`가 `getJourneyStage`를 호출해 `repair`·`classify`·`suggest`를 얻는다(둘이 따로 규칙을 적지 않는다).

### 3.2 저장(마이그레이션 `drizzle/0048_inbox_journey.sql` 하나)
- `papers.meta_source text null` enum `arxiv_id | title_match | manual` — metadata 스텝이 어느 경로로 붙었는지(§4.B). null = 확인 불필요(구 데이터·흡수).
- `papers.meta_confirmed_at timestamp null` · `papers.triage_confirmed_at timestamp null` · `papers.why_note text null`.
- `paper_events.kind`에 `absorbed_duplicate` 추가(text enum — DDL 없음). payload `{ uploadedAt, via: "arxiv_id" | "s2_id" }`. `paper_events.acknowledged_at timestamp null` 추가(알림 닫기).
- `paper_notes.pass_b_version → suggest_version` rename(§9). `note_run_policy`에 `paused_reason text null`·`paused_at timestamp null`·`reset_at timestamp null`(§8). `job_runs.status text not null default 'ok'` enum `ok | failed | blocked | aborted`(기존 `ok boolean`은 유지·동기 — 소비자가 다 옮기면 다음 사이클에 삭제).
- classify_inbox kind enum에서 `unmapped_task`·`split_proposal`·`merge_proposal`·`note_area_suggest`를 **제거하지 않는다**(사이클 2에서 표와 함께 정리). 이번엔 생산·표시만 끊는다.

### 3.3 지도 입장과 노트 대상
- 분류 카드 확인(§4.C)이 `mapStatus`를 `active`로 바꾼다(입장 연출 링크는 카드가 "그래프에서 보기"로 제공). 건너뛰기도 입장한다.
- 러너 note 대상 조건은 `status ready ∧ fullText ∧ mapStatus ≠ shelved`로 바꾼다(입장 대기 여부와 무관 — D9 즉시 처리). shelved만 제외.

## §4 카드 4종

공통: 컴포넌트 `JourneyCard`(`src/app/journey/journey-card.tsx`, 클라이언트) — props `{ paperId, stage, data, variant: "inline" | "focus" | "collapsed" }`. 데이터 로더 `loadJourneyCardData(db, paperId)`(`src/journey/card-data.ts`)가 단계별 필요한 것만 투영한다. 처리 API는 전부 논문 단위 한 트랜잭션, 이미 처리된 행은 409, 실패는 카드 안 오류 한 줄 + 재시도.

### 4.A 복구(기존)
inbox-client의 ④ 행을 그대로 옮긴다(arXiv ID 입력 재시도·PDF 첨부). API 무변.

### 4.B 메타 확인
- 표시: 제목·저자 앞 3명·연도·게재처·arXiv ID·S2 링크 / 나란히 "본문 추정 제목"(firstPage guessTitle).
- [맞음] → `POST /api/papers/[id]/meta-confirm` → `meta_confirmed_at = now()`.
- [다른 논문] + arXiv ID → `POST /api/papers/[id]/retry { arxivId, override: true }` → `requeueMetadata(db, paperId, arxivId, { override: true })`: `resolveMetadata`에 `override` 인자 추가 — 힌트를 **먼저** 시도(지금은 마지막). 성공 시 `meta_source = 'manual'`, `meta_confirmed_at = now()`. 파생 표는 기존 스텝 규약(전량 교체)이 덮고, paper_notes는 sourceHash 동일이면 유지.
- metadata 스텝이 `meta_source`를 기록: `findArxivId` 성공 경로 = `arxiv_id`, `guessTitle` 경로 = `title_match`, 힌트 경로 = `manual`.

### 4.C 분류
- 표시: paper_tasks 칩(현재 primary 강조, 라디오로 교체) / 0개면 후보(기존 unclassified_paper 행 payload) + 태스크 검색 datalist / "왜 보는가" 한 줄(선택, 300자).
- [확인] → `POST /api/papers/[id]/triage { primaryTaskId?, candidateTaskId?, whyNote? }` 한 트랜잭션: primary 갱신(하나만 참) 또는 0개면 `approveUnclassifiedPaper` 재사용(링크 생성·인박스 approved) → `triage_confirmed_at`·`why_note` → `mapStatus = 'active'`.
- [건너뛰기] → 같은 API에 `{ skip: true }`: 확인 시각만·입장.
- `unclassified_paper` 행이 없는 0개 논문(수집 중 예외)은 카드가 `proposeForPaper`를 호출해 만든다(멱등).

### 4.D 정리(제안)
- 묶음 셋: 새 개념(note_concept_link) / 새 벤치마크(note_benchmark_link) / 태스크 링크(note_task_link). 항목: 체크박스(기본 켬) · slug · 표시명 입력(labelFromSlug 기본) · 이유 한 줄 · 인용 1개(펼치면 2개) · 유사 기존 개념 칩(attachSimilarConcepts — 누르면 그 slug로 접기 = override) · 경고 "논문 고유 이름으로 보임"(`looksLikePaperName(slug, title)`: slug 토큰 전부가 제목 토큰에 포함 ∨ 제목 첫 단어와 일치) · "다른 논문 N편도 제안"(같은 kind+slug pending, 논문 제외).
- 접힌 절 "자동 연결됨": 그 논문의 paper_methods·paper_benchmarks·paper_tasks 중 `source = 'note_auto'` 행. 항목별 [해제].
- [정리 완료(체크 N)] → `POST /api/classify/batch { paperId, approve: [{ id, slug?, name? }], reject: [{ id, reason? }], unlink: [{ kind, entityId }], withSiblings: boolean }` 한 트랜잭션: approve는 `approveNoteLink`(채널·override 그대로), reject는 `rejectSuggestion`, unlink는 링크 삭제 + classify_inbox에 `rejected` 행 삽입(payload `{ paperId, slug, reason: "unlinked" }` — 재상정 가드가 다음 suggest 자동 적용을 막는다), `withSiblings`면 같은 kind+slug의 다른 논문 pending 행도 `approveNoteLink`(override 동일 적용). 응답에 처리 건수.
- 체크 해제한 항목은 아무것도 하지 않는다(pending 유지 — 다음에 다시 보인다). 명시 [거절]만 rejected.

## §5 suggest(구 Pass B) 변경
- 프롬프트: "새 개념(isNew)·새 벤치마크(isNew)는 **각각 논문당 최대 3개**. 논문·모델·시스템의 고유 이름(예: Titans, DeepSeek-V3)은 개념이 아니다 — 개념은 여러 논문이 공유하는 방법·현상·관점" 추가. `areaSuggest` 출력·"내 Area 전체 목록" 주입 제거.
- 파서 `parseSuggestOutput`(구 parsePassBOutput): isNew 항목을 출력 순서대로 채널별 3개까지만 받는다(초과는 드롭·카운트 `droppedOverCap`). `areaSuggest` 키는 무시.
- `ingestSuggestions`(구 ingestPassB): area 적립 경로 삭제. 결과에 `droppedOverCap` 추가. `SUGGEST_PROMPT_VERSION` 올림(구 PASS_B_VERSION).
- 컨텍스트 패키지 `SystemPackage.areas` 삭제(사이클 2에서 앵커로 재도입).

## §6 화면

### 6.1 /inbox = 여정 큐
- 로더 `loadJourneyQueue(db)`(`src/journey/queue.ts`): 논문 투영 1방(papers + note 유무 + pending 카드 수 + primary) → 단계 계산 → `repair·confirm_meta·classify·suggest` 논문 목록(정렬: 단계 순 → createdAt 오름차순) + `awaitingNotes` 목록 + `absorbedNotices`.
- 목록 행: 제목 · 단계 배지 · 도착일 · 펼치기 → `JourneyCard variant="inline"`. 처리하면 행이 다음 단계로 바뀌거나 사라진다(클라 낙관 갱신 + 서버 재조회).
- [차례로 처리] → 한 편 모드(`?mode=focus`): 가운데 `variant="focus"` 카드 1장, 상단 "k / N", 키 j·k·Enter·Esc(입력 포커스 중엔 무시, command-palette와 같은 훅 방식). 처리하면 다음 편.
- `/inbox?paper=<id>`는 그 논문 한 편 모드로 연다(기존 링크 계약 유지).
- 폐지: ① 미매핑 ③ 분화·병합 절, `{ seed: true }`의 `mapAllTasks`·`evolutionProposals` 호출(seed는 `seedMyAreas`만 남기되 UI 호출 없음), 주간 `evolution` 스텝(weekly-steps 목록에서 제거 — job_runs 명부 `evolution`은 과거 행 존치).
- nav 뱃지 = 여정 큐 논문 수(`loadOpsQueueCounts`가 카드 수 대신 논문 수, 게재처 후보는 뱃지에서 제외·/status 카드만).

### 6.2 논문 페이지
- `paper-next-action.tsx` 자리: 단계가 `repair·confirm_meta·classify·suggest`면 배지 대신 `JourneyCard variant="collapsed"`(제목 줄 + 펼치기). `done`이면 기존 이어 읽기·회수·탐색 배지.

### 6.3 Home = 오늘의 관측
- 별지도 높이 절반(SkyField prop `compact`).
- 왼쪽 **정리**: 흡수 알림(paper_events absorbed_duplicate ∧ acknowledged_at null, [닫기] → `POST /api/papers/[id]/events/ack`) → 여정 큐 첫 논문 `JourneyCard variant="inline"`(펼쳐진 상태) → "남은 N편 → 차례로 처리" 링크. 0편이면 "정리할 것 없음".
- 왼쪽 **읽기**: 이어 읽기 카드(NextReadBlock 승격) + Pinned/Later(ReadingQueue에서 New 절 제거).
- 오른쪽 **회수**: RevisitQuote + /review 링크(무변).
- `home-data.ts`의 pendingEntry·inbox 집계는 `loadJourneyQueue` 결과로 대체.

## §7 러너 데몬(`scripts/note-run.ts` → 상주 모드)
1. **모드**: `npm run notes:run`(인자 없음) = 데몬. `-- --once`는 1회 실행(디버깅·테스트). 기존 `--limit/--paper/--stage/--provider/...`는 `--once`에서만 유효.
2. **잠금**: 시작 시 `pg_try_advisory_lock(NOTE_RUNNER_LOCK_KEY)`. 실패하면 "데몬이 살아 있음" 로그 후 `NOTIFY note_runner, 'run_now'`를 보내고 종료(수동 실행이 데몬을 깨우는 손잡이가 된다). 연결이 끊기면 잠금 자동 해제 — 좌초 창 산식(`noteRunStaleMsFor`·NOTE_RUN_STALE_MS)은 폐지.
3. **기동 순서**: 잠금 → `job_runs` 미완(finished_at null) 행을 `status='aborted'`로 종결 → 정책 로드(paused면 §8.4 대기로) → 백로그 훑기(§7.4) → `LISTEN note_runner`.
4. **깨우기**: 채널 `note_runner` 페이로드 `paper_ready:<id>` · `run_now` · `resume`. 안전망: 30초 타이머로 백로그 재확인(NOTIFY 유실 대비). 백로그 = note 대상(§3.3) ∪ suggest 대상(노트 있음 ∧ suggestVersion ≠ 현행).
5. **즉시 처리 규칙**: `paper_ready`·백로그의 note→suggest는 **시간 창 무시**, 논문당 순서대로(동시 1편). enrich·verify 큐는 정책 창 안에서만, 예산(enrichLimitPerRun·verifyLimitPerRun)대로 1시간에 1회 점검(기존 배치 의미 유지).
6. **종료**: SIGINT/SIGTERM에 진행 중 호출을 끝내고 멈춤(최대 CLAUDE_CALL_TIMEOUT_MS). 강제 종료는 안전(§3·D11). *(정상 종료 대기는 선택 구현 — 플랜에서 마지막 태스크)*.
7. **설정 스냅샷**: 논문 하나를 시작할 때 provider·model·effort·fallback을 읽어 note·suggest 두 호출에 같은 값을 쓴다.
8. **웹 서버 쪽**: `runNextJob`이 잡을 done으로 닫은 뒤 그 논문에 pending·running 잡이 0이면 `NOTIFY note_runner, 'paper_ready:<id>'`(LLM 호출 없음 — 규율 유지). /status [지금 실행]은 `runNowRequested`를 세우고 `NOTIFY 'run_now'`. `run_now`는 시간 창 무시 1회 = 지금 의미와 동일.
9. **스케줄러**: `register-task.ps1 -Job notes`를 로그온 트리거(본인 사용자) + "실패 시 1분 뒤 재시작, 무제한"으로 바꾼다. 반복 틱 트리거 삭제. 문구 갱신. 주간 작업은 무변.
10. **정책 화면 문구**: "지금 실행은 다음 틱(최대 60분)" → "즉시".

## §8 한도(D10·D13①)
1. **감지**: claude는 `--output-format json`을 붙여 봉투 `{ is_error, api_error_status, result }`를 읽는다(`buildClaudeArgs` 변경·핀 테스트 갱신, 응답은 `result`를 풀어 기존 파서로). `api_error_status === 429` ∨ 본문 키워드표(`usage limit`·`weekly limit`·`5-hour`·`too many requests`·`rate limit`·`한도`) → `LimitError { provider, resetAt: Date | null }`(`usage limit reached|<epoch>` 꼴에서 epoch 추출, 없으면 null — 지어내지 않음). codex는 stderr+stdout에 같은 키워드표. 판정 함수 `classifyProviderFailure(stdout, stderr, exitCode): "limit" | "other"`(`src/notes/llm-limit.ts`, 순수).
2. **폴백과의 관계**: 주 공급자 `limit` → 보조 1회(기존 규칙 그대로, 사유 `limit`으로 기록). 보조도 `limit`(또는 폴백 꺼짐) → 일시정지.
3. **일시정지**: note_run_policy `paused_reason = "limit:<provider>"`·`paused_at = now()`·`reset_at`(알면). 진행 중 job_runs는 `status='blocked'`(ok=false)로 닫고 summary에 사유. 데몬은 다른 논문을 시도하지 않고 `resume`·`run_now`만 기다린다(`paper_ready`는 백로그에 남을 뿐).
4. **재개**: /status 정책 카드 "한도로 일시정지 — <사유> · <paused_at> · 재설정 예정 <reset_at 또는 미상>" + [재개] → `POST /api/notes/policy { resume: true }` → paused 3컬럼 null + `NOTIFY 'resume'`. 데몬은 백로그부터 이어간다. 자동 재개 없음.
5. **다른 실패**는 지금처럼 `failed`(다음 대상 계속).

## §9 이름 정리(D12)

| 구 | 신 | 자리 |
|---|---|---|
| Pass A · `ingestPassA` · `PASS_A_VERSION` · `--pass a` | `note` · `ingestNote` · `NOTE_PROMPT_VERSION` · `--stage note` | ingest-note.ts·select-targets·note-run·pass-mode(→ `stage-mode.ts`)·run-budget |
| Pass B · `ingestPassB` · `parsePassBOutput` · `PASS_B_VERSION` · `passBVersion`/`pass_b_version` · `pass-b-input.ts` | `suggest` · `ingestSuggestions` · `parseSuggestOutput` · `SUGGEST_PROMPT_VERSION` · `suggestVersion`/`suggest_version` · `suggest-input.ts` | 컬럼 rename은 0048 |
| Pass D · `ingest-pass-d.ts` · `run-pass-d.ts` · `PASS_D_NOUN` · `PASS_D_SECTION_LABELS` · `PASS_D_ALLOWED_TOOLS` · `--pass d` | `enrich` · `ingest-enrich.ts` · `run-enrich.ts` · `ENRICH_NOUN` · `ENRICH_SECTION_LABELS` · `ENRICH_ALLOWED_TOOLS` · `--stage enrich` | entity-kind-tables·prompts·entity-labels·ARCHITECTURE §2 체크리스트 9자리 명칭 |
| V · `--pass v` | `verify` · `--stage verify` | 폴더 이미 verify/ |
| `--pass both` | `--stage all` | |
| /status·ARCHITECTURE·terms 문구 "Pass A/B/D" | "정리 노트 / 연결 제안 / 절 보강 / 검증" | |

규칙: 파일·심볼·컬럼·CLI 인자·화면 문구·문서(ARCHITECTURE.md 본문은 Edit 단일 줄 치환만 — 표·배너의 "Pass X" 표기는 그대로 두고 §5 배너에 대응표 한 줄) 전부. `git mv`로 이력 보존. 테스트 파일명도 같이.

## §10 API 목록

| 메서드·경로 | 본문 | 효과 |
|---|---|---|
| POST /api/papers/[id]/meta-confirm | — | meta_confirmed_at |
| POST /api/papers/[id]/retry | `{ arxivId, override?: true }` | override면 제목 경로 논문도 재해소(§4.B) |
| POST /api/papers/[id]/triage | `{ primaryTaskId?, candidateTaskId?, whyNote?, skip? }` | §4.C |
| POST /api/classify/batch | `{ paperId, approve[], reject[], unlink[], withSiblings }` | §4.D |
| POST /api/papers/[id]/events/ack | `{ eventId }` | acknowledged_at |
| POST /api/notes/policy | `{ resume: true }` 추가 | §8.4 |
| GET /inbox · /inbox?mode=focus · /inbox?paper= | | §6.1 |

기존 `/api/classify { approve | reject }`는 유지(단건 경로 — batch가 내부적으로 같은 함수 호출).

## §11 테스트
- 순수: `getJourneyStage` 조합표(status×metaSource×confirmed×pending) · `looksLikePaperName` · `parseSuggestOutput` 상한·area 무시 · `classifyProviderFailure` 키워드·epoch 추출·null · `resolveMetadata` override 순서.
- PGlite: metadata 스텝 meta_source 기록 3경로 · 흡수 이벤트 생성 · requeueMetadata override(파생 표 교체·paper_notes 유지) · triage 트랜잭션(primary 하나만·0개 경로·skip·mapStatus) · classify/batch(승인·override·거절·unlink 거절 행·withSiblings) · `loadJourneyQueue` 정렬·awaitingNotes·뱃지 수 · runNextJob의 paper_ready NOTIFY 조건(마지막 잡만) · 정책 resume · job_runs status 동기.
- 데몬: `--once` 경로 핀(기존 테스트) + 데몬 루프는 순수 조각으로 분리해 테스트(`planNextWork(state) → action`: 잠금 실패·paused·백로그·신호 순서), NOTIFY 유실 시 30초 안전망은 타이머 목.
- 화면: tests/home(3블록·New 절 없음·흡수 알림) · tests/inbox(목록·한 편 모드 키 처리·?paper=) · 논문 페이지 카드 치환 · /status 일시정지 카드.
- 이름 정리: 트립와이어 — 소스 전역에 `PassA|PassB|PASS_B|passBVersion|PASS_D|--pass ` 0건 grep 테스트.

## §12 운영·순서
- 마이그레이션 0048 적용은 코디네이터. 빈 DB라 백필 없음. 테스트 DB(PGlite)는 스키마에서 생성.
- 롤아웃 순서(플랜 태스크 순서의 근거): ① 스키마·단계 함수 ② 카드 4종 + API ③ /inbox·논문 페이지·Home ④ suggest 변경 ⑤ 이름 정리(기계적, 다른 태스크와 파일이 겹치므로 ②~④ **뒤**에 단독) ⑥ 한도 감지·정책 ⑦ 데몬·NOTIFY·스케줄러 ⑧ 통합 실측(논문 1편 업로드 → 도착 → 분류 → 새벽 대신 즉시 노트 → 정리 카드 → done).
- 실측은 코디네이터가 실제 claude -p로 논문 1~2편(비운 서재의 첫 논문).
- ARCHITECTURE.md §5에 "J — 인박스 여정 사이클" 배너(수치·잔무·이월) + 소유권 표에 journey/ 행 + Pass 대응표 한 줄.

## §13 이월(사이클 2 브레인스토밍 입력)
앵커 ≤6(개념·태스크 엔티티, 임베딩 중심 = 소속 논문 벡터 평균, 없으면 mxbai 이름 임베딩) · 잔여 자동 군집(주간, 작은 k, LLM 이름) · /graph 승격 제안 · 앵커 설명 한 줄(LLM 초안·사람 소유·갱신 이력) · suggest 컨텍스트에 앵커 이름+설명+대표 3편 · Pass C 대체 · my_areas/task_area_map/classify_inbox 구 kind 4종 삭제 · 그래프 색 "상위 6 + 회색" · 멘탈 모델 최상위 계층 · 읽기 이력 취향 신호 · "왜" 축 묶음 · 백업 PDF 중복 검토 · job_runs.ok 삭제.
