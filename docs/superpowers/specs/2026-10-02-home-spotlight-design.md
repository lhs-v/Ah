# 홈 재설계 — 스포트라이트 모듈 설계 스펙

작성 2026-10-02 · 전제: Home 비율 설계(2026-09-20, `src/app/home/home-scale.ts` 정본 · §5 이월 "피드 순위 = 종류 가중 × 감쇠", "배너 핵심 지표") · 실행 구조 리뉴얼(2026-09-23, 잡 레지스트리·단일 데몬) · 앵커 묶음(2026-09-24, `loadPaperAnchors`) · 데몬 heartbeat(2026-10-02, `daemon_heartbeat`·`failingJobsView`) · 프로토타입 브랜치 `prototype/home-spotlight`(시안 A~D — 사용자 선택 D, main에 병합하지 않는 1차 자료).

## §0 결정(사용자, 2026-10-02)

| # | 결정 | 근거 |
|---|---|---|
| SP1 | 홈을 "상태 한 줄 고치기"가 아니라 **모듈 축 하나**(`src/spotlight/`)로 다시 세운다: 후보를 만든다(데몬) → 고른다(요청 시) → 그린다(홈) | 사용자 "단순 기능 구현보다 규모가 크니 하나의 모듈 축으로". X For You 파이프라인(원천 → 거르기 → 점수 → 선택 → 섞기 → 기록)[^x] |
| SP2 | **알아야 할 것은 회전시키지 않는다.** 운영 경보·판단 대기는 고정 자리, 회전(스포트라이트)은 "들어가 보고 싶은 것"만 | 자동 전환은 항목끼리 보일 기회를 나눠 먹는다[^nng-carousel] · 정상일 때 조용한 상태 표시 관례[^statuspage] · GitHub가 "내 할 일"과 "발견 피드"를 분리한 선례[^gh-home] |
| SP3 | 후보는 **잡이 표에 채우고 홈은 읽기만** 한다(14번째 잡 `spotlight`, LLM 없음) | 웹 요청은 무거운 일을 안 한다는 기존 규율 · 후보마다 고정 키가 있어야 노출 기록과 묶인다 |
| SP4 | **노출·클릭·조절을 서버에 기록**하고 **방문 기록**(어느 상세 페이지를 열었나)을 둔다 | 본 횟수 할인·내 조절·안 가본 곳 밀어주기의 재료. 개인 신호가 지금 앵커 5개뿐(§1)이라 "무엇을 열어봤나"가 가장 싼 관심 신호 |
| SP5 | **기록이 0이어도 잘 돌아야 한다.** 기본 점수는 서재 자체의 요인(종류·크기·드묾·신선도), 개인 요인은 기록이 없으면 중립(1.0) | 개발 중이라 사용 기록이 거의 없다(사용자). 학습형(밴딧)은 1인·수십 항목에서 과하다[^ts] |
| SP6 | 가중치 요인은 "큐레이터·LLM이 바꿨다" 하나가 아니라 **8요인**(§3) | 사용자 "고려할 추가 요소". X의 반복 작성자 감쇠·팔로우 밖 할인·새 작성자 밀어주기[^x] · Readwise의 노출 할인·빈도 조절[^readwise] |
| SP7 | 스포트라이트는 **자동 회전, 첫 장은 최고점 고정**, 이후 가중 추첨. 장수는 고정하지 않고 덱 최대 8장, **계속 돈다**(한 바퀴 뒤 멈추지 않음) | 클릭이 첫 장에 쏠린다(40~84%)[^runyon] · 사용자 "5장 고정 이유?"·"멈출 필요 없음" · RealtimeEventWorld 배너("셀 수 없는 것에 번호를 붙이면 거짓말") · 멈춤 버튼·진행 막대는 사용자 결정으로 뺐다 — hover·키보드 포커스·화면 밖일 때 멈추지만 WCAG 2.2.2의 멈춤 수단 요건은 충족하지 않는다(1인용 도구라 수용) |
| SP8 | 장당 시간 = `clamp(6초, 2초 + 읽기 단위÷6, 12초)`. 단위는 **한글 환산**: 한글·한자·가나 1자 = 1, 라틴·숫자 토큰(낱말·수) 1개 = 2, 기호·공백 = 0. 대상은 40단위에서 자른다(2줄 밖은 보이지 않는다) — `text.ts` `readingUnits`·`cardChars`·`SUBJECT_UNITS_MAX` (구현 중 확정: 영어 제목을 글자 수로 세면 실측 덱 17장 중 13장이 12초 상한에 닿았다) | 최소 5~7초·초당 3단어[^nng-carousel] — 영어 1낱말 = 2단위는 초당 3낱말 ↔ 한국어 초당 6자의 환산. 한국어 초당 6자는 **추정**(근거 미확인) — 상수 하나로 조정 |
| SP9 | 목록("서재 소식")은 **놓친 카드를 찾는 곳**: **지금 도는 덱을 재생 순서대로** 늘어놓는다(최대 8행 = 덱 최대). 덱이 바뀌면 목록도 바뀐다 (구현 중 확정: 따로 점수를 매겨 고르던 목록은 최종 리뷰에서 걷었다) | 회전의 가시성 손실 보완. 사용자 "목록 = 지금 돌고 있는 카드 전부"·"왼쪽이 빈 느낌" → 5행에서 8행 |
| SP10 | 배치는 **시안 D**: 왼쪽 = 서재가 말하는 것(스포트라이트 + 목록), 오른쪽 = 내가 하는 것(읽기 → 판단 대기 → 정리 칩 → 업로드). 두 단 비율·간격·글자 단계·기존 부품은 유지 (구현 중 확정: 슬롯 7개 `alert`·`status`·`spotlight`(카드 + 목록 한 덩어리)·`read`·`pending`·`triage`·`upload`, 덱 0장이면 읽기가 왼쪽 열로) | 사용자 "현 배치를 무리하게 바꾸지 말고 더 좋으면 융합". 근접 = 한 묶음(게슈탈트)[^gestalt] · F/Z 첫 고정점에 후킹, 둘째 고정점에 유일한 강조 버튼 |
| SP11 | 블록 안의 글 위계·메타·간접 단서는 **요소마다 근거를 적는다**(§5 표) | 사용자 "근거 없이 정보 text를 보여 줬음이 성공이 아니다" |
| SP12 | 좌상단 큰 숫자·도착 격자(`ObservationBanner`·`arrival-grid.ts`)와 회고 인용 블록(`RevisitQuote`)은 홈에서 내린다 (구현 중 확정: 삭제 범위에 도착 격자 모듈·`home-data`의 회고 인용 필드·`countRecentEvents` 포함 — §7) | 일괄 적재라 격자에 한 덩어리뿐 — 지금 전달하는 것이 없다. 회고 인용은 "내 기록" 종류로 흡수 |
| SP13 | 점수 내역을 볼 수 있는 **`/spotlight` 페이지**를 둔다 | 가중치를 데이터로 학습하지 않으니 사람이 보고 조정해야 한다. X "Under the Hood" 투명성 도구[^x] |
| SP14 | 하지 않음: 행동 예측 모델·밴딧, 연속 기록(streak)류 압박 장치, 푸시 알림, 2차 종류 7종(§9), 모바일 전용 설계 | 재현된 것은 "재개 경향"이지 손실 회피가 아니다[^zeig] |

## §1 실측(2026-10-02, 읽기 전용 탐침 — 스크립트는 `output/`, 커밋하지 않음)

- 사용 기록: 하이라이트 0 · 핀 0 · 나중에 읽기 0 · "왜 보나" 메모 2 · 앵커 5(전부 태스크).
- 논문 96편·개념 367개·인용 쌍 674개가 **전부 최근 14일 안**(09-18~19 일괄 적재) → "새로 생김"은 소식이 아니다.
- 14일 이력: `entity_revisions` 2,522 · `author_identity_revisions` 113 · `institution_alias_revisions` 49 · `method_revisions` 19 · `paper_events` 3.
- 현재 홈(1440×900): 블록 8개. 운영 이상은 홈에 0건 노출(09-27~10-01 curate 연속 실패를 홈이 말하지 못했다).
- 현재 홈의 중복 읽기: 논문 전량 2회 · `loadJourneyQueue` 2회. `loadRecentEvents`/`countRecentEvents`가 kind를 거르지 않아 `absorbed_duplicate`가 피드에 "변경"으로, 배너 건수에도 섞인다.
- 프로토타입 시안 D 실측: 왼쪽 열 587px · 오른쪽 열 699px, 한 화면(900)에 스크롤 없이 들어간다.

## §2 모듈 구조 (`src/spotlight/`)

```
데몬(잡 spotlight)                                   홈 요청
 collect ─ 수집기 19개(종류 25) ─┐                   read ─ active 카드 + 조절 + 방문(순차) → 만료·방문으로 풀린 카드 제외
 filter  ─ 보여 주면 안 되는 것 제거                   personalize ─ 신선도·본 횟수·내 조절·안 가본 곳
 score   ─ 기본 점수(요인별 값 저장)                   select ─ 대상별 최고점 1장 → 첫 장 최고점 + 가중 추첨 × 두 덱(읽을 거리 = 카드 · 변화 = 목록)
 store   ─ spotlight_cards upsert·만료·오래된 행 삭제   record ─ 노출·클릭·조절·방문 (클라이언트 → API)
```

| 파일 | 책임 | 순수 |
|---|---|---|
| `kinds.ts` | 종류 25종의 정본 표(`KIND_META`): 갈래(5 — 변화 넷 + 읽을 거리 `reading`, 10-07 · 2차 8종)·기본값·화면 낱말·자동 여부 + 종류별 예외(`halfLifeDays`·`seenRecoverDays`). 갈래 반감기·글리프·낱말, `SUBJECT_KINDS`·`CARD_STATUSES`·`SEEN_MIN_MS`(2초)·`visitKey`. **import 0**(클라이언트·`schema.ts`도 읽는다) | ○ |
| `types.ts` | `PayloadOf`(종류별 재료 — 읽을 거리는 md 원문 그대로, clip 없음) · `CardDraft`(수집기 출력) · `Card`(저장 행 + 요인) · `ScoredCard` · `CardView`(화면형 — `bodyStyle` figure/prose/markdown/quote: 변화 값 칸이 숫자 한 줄·짧은 문장 2줄·md 본문(고정 높이)·인용 블록(+서명 줄 `attribution`)인가. 읽을 거리 = markdown, 남들은 어떻게 쓰나만 quote — 10-07 2차) | ○ |
| `collectors/*.ts` | 수집기 19개 — 종류 하나, 또는 한 질의를 나누는 종류 묶음 하나(`concept_ledger` = 병합·개명, `paper_events` = 급증·기록 갱신·출처/순위, `note_sections` = 노트 절 넷)가 `Collector { name, kinds, collect(ctx) }`. 파일은 갈래별(`library` 6 · `world` 2 · `discovery` 4 · `mine` 2 · `reading` 5) + `ctx.ts`(계약·주 앵커·되돌아볼 창·회차 메모 `internalCites`) + `index.ts`(목록 한 벌, 갈래 순) | DB 읽기 |
| `filters.ts` | 사람이 한 변경(actor `user`)·목적지 없는 대상·같은 키 중복(최신 하나) 제거. 일괄 적재분·제안·되돌려진 변경은 원천 표를 읽어야 판정되므로 수집기가 거른다 | ○ |
| `score.ts` | 기본 점수 요인(크기·드묾·거리·확인 가치)과 요청 시 요인(신선도·본 횟수·조절·안 가본 곳), `halfLifeOf`·`seenRecoverDaysOf`·`isExpired`·`nextPref` | ○ |
| `select.ts` | `buildDeck(cards, rng, max = DECK_MAX, balance = "family")` — 균형 축 `family`(한 갈래 절반 초과 금지 — 변화 덱) · `kind`(한 종류 ⌈max ÷ 읽을 거리 종류 수⌉ 초과 금지 — 읽을 거리 덱, `READING_DECK_MAX` 8 = 8종 × 1장, 10-07 2차) · 장당 시간 `dwellMs(units)` · `byScore`(덱 첫 장과 `/spotlight` 순서의 동점 규칙 한 벌). 목록은 따로 고르지 않는다 — 변화 덱 그 자체(SP9) | ○ |
| `store.ts` | `spotlight_cards`·`spotlight_prefs`·`entity_visits`의 유일한 읽기·쓰기 입구 — `upsertCards`·`expireMissing`·`expireUnknownKinds`(등록된 종류 밖의 active 행 — 은퇴한 종류의 옛 행을 회차가 닫는다, 10-07 2차)·`purgeExpired`·`listCards`·`markSeen`·`markClicked`·`setCardStatus`·`bumpPref`·`clearPref`·`bumpVisit`·`loadVisits`·`resetRecords` | DB |
| `run.ts` | 잡 한 회차 `runSpotlight`: collect → filter → score → store. 회차 요약 counters · `spotlightHasWork` | DB |
| `load.ts` | 홈·`/spotlight`·덱 API용 로더: `loadHomeSpotlight → { deck, news }`(deck = 읽을 거리 덱 · news = 변화 덱 — 한 번 읽어 둘 다) · `loadDeck(db, now, rng)`(읽을 거리 덱 — 미리 받기) · `loadScoredWithContext`(점수 카드 + 같은 스냅숏의 조절·방문) · `loadScoredCards` · `toCardViews` · `renderableText` · `recordCountsOf` | DB 읽기 |
| `alerts.ts` | 운영 경보 한 줄(`loadHomeAlert`) — 카드가 아니다(§6). `@/jobs/view`는 함수 안에서 동적 import(러너 그래프가 홈 번들에 실리지 않게) | DB 읽기 |
| `text.ts` | 카드 재료 → 화면 문장(대상·변화 값·증감·근거 조각). 종류별 조립, 화면이 부른다. 장당 시간 재료 `cardChars`(한글 환산 단위) | ○ |

- 종류를 더하는 일 = `kinds.ts`에 한 줄 + `types.ts` `PayloadOf` 한 줄 + `text.ts` 문장 한 줄(빠뜨리면 tsc가 막는다) + 수집기 하나(`collectors/index.ts`에 펼친다). 다른 층(점수·선택·저장)은 종류를 모른다.
- 카드에는 **문장이 아니라 재료**를 저장한다(숫자·이름·id). 문구를 고쳐도 잡을 다시 돌리지 않는다.
- 순위와 "보여도 되는가"는 별개다: `filters.ts`가 먼저, 점수는 그 뒤[^x].

### 표(마이그레이션 0059, 추가만)

**`spotlight_cards`** — 한 행 = 보여 줄 수 있는 일 하나.

| 칸 | 내용 |
|---|---|
| `id` uuid pk · `key` text unique | 키 = `종류:대상:판별자`(같은 일은 같은 키 — 다시 돌아도 중복 없음) |
| `kind` text · `family` text | 종류 25종 · 갈래 5종(text enum — 종류를 더해도 마이그레이션 없음 · 10-07 읽을 거리 8종도 DDL 없이. 은퇴한 종류(`bench_contrast`)의 옛 active 행은 회차 끝에 `expireUnknownKinds`가 닫고 30일 뒤 지운다) |
| `subject_kind` text · `subject_id` uuid null | paper·method·task·author·institution·external(서재 밖 논문). `benchmark`는 같은 enum이지만 방문 기록(`entity_visits`) 전용 — 수집기는 benchmark 카드를 만들지 않는다(10-07 1차의 벤치마크 대결이 잠시 냈고 2차에서 뺐다). 읽을 거리 2차부터 author(저자는 누구인가)·method(개념 정의) 대상 카드가 있다 |
| `payload` jsonb · `href` text | 문장 재료 · 목적지(`?from` 없음 — 화면이 붙인다) |
| `anchor_key` text null | 앵커 id 또는 `residual` — 색 막대·메타 줄 |
| `occurred_at` timestamp | 일이 일어난 시각(발견 갈래는 처음 계산된 시각). 재료(payload)가 같고 expired가 아니면 upsert가 처음 값을 둔다 |
| `factors` jsonb · `base_score` real | `{kind, magnitude, rarity, distance, verify}` · 그 곱 |
| `status` text | `active` · `expired`(이번 회차에 나오지 않음 — 같은 키가 다시 나오면 노출 기록을 이어 active로 되살린다) · `dismissed`(사용자 "그만 보기" — 잡이 되살리지 않는다. 다만 사실이 살아 있는 동안만 뜻이 있어, **회차에 더 나오지 않고 저장된 시각이 만료 문턱(신선도 < 0.02)을 넘긴 사건**은 잡이 expired로 닫는다. "이번 회차에 없음"만으로는 닫지 않는다 — 닫았다가 같은 키가 다시 나오면 active로 되살아나 숨김이 풀린다(상위 N 경계의 발견 카드, 주마다 흔들리는 저자 지표). 감쇠 없는 종류는 숨긴 채 남는다) · 30일 넘게 닫혀 있던 `expired` 행은 잡이 지운다 |
| `seen_count` int · `last_seen_at` · `clicked_at` | 노출 기록(잡의 upsert는 이 셋을 건드리지 않는다) |
| `created_at` · `updated_at` | |

**`spotlight_prefs`** — `kind` pk · `multiplier` real(0.25~2.0) · `updated_at`.

**`entity_visits`** — pk(`entity_kind`, `entity_id`) · `count` int · `first_visited_at` · `last_visited_at`. 로그가 아니라 대상별 계수기(1인 사용 — 행 수가 대상 수를 넘지 않는다).

**`spotlight_author_baselines`**(0060) — `author_id` pk(→ authors, cascade) · `s2_author_id` · `snapshot` jsonb · `taken_at`(= snapshot.fetchedAt — `author_profile` 키의 판별자) · `noted_at`(이 기준선의 상향 변화를 연속으로 전하기 시작한 회차 — 전하지 않은 회차가 끼면 null) · `reported_at`(마지막으로 초안에 실은 스냅숏의 fetchedAt) · `updated_at`. `author_profile` 수집기만 읽고 쓰는 자기 기준선(수집기 읽기 전용 규율의 유일한 예외 — §3 표).

### 잡 `spotlight`

- 레지스트리 14번째(그룹 수확, 모드 `batch` + 회차 `runRound` — 주기 잡은 하루 단위 주기라 "다음 판정에 돈다"가 안 된다. 기본 시간당 12, 공급자·조용한 시간 창 미사용, `cheapBacklog`).
- `hasWork` = 성공 회차가 없다 ∨ 마지막 성공 회차의 **시작 시각**에서 24시간이 지났다 ∨ 그 시작 뒤 원천 표 일곱에 **카드를 바꿀 수 있는** 새 행이 있다: `method_revisions` 전부 · `entity_revisions` 중 개념·태스크의 definition 절 update·user_edit(수집기와 같은 술어 `definitionRevisionRows`) · `author_identity_revisions` correct·revert · `institution_alias_revisions` 중 결정이 바뀐 promote·reassign(before ≠ after)과 revert · `paper_events` 중 absorbed_duplicate 밖 전부 · `authors` 중 `author_fetched_at`이 그 뒤인 행(주간 수확이 저자 스냅숏을 바꿨다) · `citations` 중 `decided_at`이 그 뒤인 LLM 판정(`CITATION_LLM_DECIDED` — `citation_verified`와 같은 술어, 10-04. 사람의 되돌리기는 `decided_at`을 지워 흔적이 없어 24시간 쪽). 끝이 아니라 시작 기준인 이유: 회차가 원천을 읽는 동안 들어온 행을 놓치지 않게. no_change·verify·skip이나 다른 절에 반응하면 enrich·verify가 도는 동안 시간당 상한까지 헛돈다. 탐침은 표마다 `limit 1` 존재 질의를 **직렬·단락**으로(웹 풀을 한꺼번에 잡지 않게). 캐시하지 않는다 → 큐레이션·수확이 끝나면 다음 판정(≤30초)에 돈다. 별도 신호 배선 없음. 원천 표 밖에서 바뀌는 재료(새 개념·인용 재구축·메모·하이라이트·방문)는 24시간 쪽으로 반영된다.
- 회차: 수집기 전부(ctx 하나를 공유) → 만료 문턱 아래 초안을 떨군다 → `filters.ts` → 숨긴 카드의 키를 뺀다(드묾·중앙값은 활성 카드 기준이라 **점수 전에**) → 기본 점수 → upsert(노출 칸·`dismissed`는 건드리지 않는다. 같은 재료면 일어난 시각은 처음 것 — author_profile의 매주 스냅숏이 같은 변화를 새 소식으로 만들지 않게) → 이번에 안 나온 `active` 카드를 `expired`로 → 숨긴 카드는 **이번 회차에 없고 저장된 시각이 만료 문턱을 넘긴 사건**만 닫는다 → 등록된 종류(`KIND_IDS`) 밖의 `active` 행(은퇴한 종류 — 어느 수집기도 선언하지 않아 `expireMissing`이 영영 못 닫는다)도 `expired`로(`expireUnknownKinds`, 10-07 2차) → 30일 넘은 `expired` 행 삭제(회차 로그 한 줄).
- 격리: 한 수집기가 던지면 **그 수집기의 종류만** 이번 회차에서 건너뛰고 만료 범위에서도 뺀다(counters `failedCollectors`, 회차는 ok — curate 임베딩 격리와 같은 규율). 전부 실패면 failed(회차 잡 백오프). 수집기가 선언한 kinds 밖의 종류를 내면 그 초안만 버리고 한 줄 알린다(만료 범위 밖이라 어느 회차도 닫지 못하는 카드가 된다).

## §3 후보 종류와 점수

### 먼저 빼는 것(`filters.ts` · 수집기)

`filters.ts`는 원천을 몰라도 판정되는 셋(내가 한 변경·목적지 없는 대상·같은 키 중복)만 맡고, 나머지는 원천 표를 읽는 수집기가 거른다.

- **내가 직접 한 변경**: 이력 행의 `actor='user'`·`action='user_edit'` — 이미 아는 일. 사람이 손댄 날(정의·기관 하루 묶음)은 사람의 마지막 손 **뒤**의 LLM 변경만 소식이고, 사람이 그날의 마지막이면 묶음째 뺀다.
- **일괄 적재분**: 논문 적재와 함께 생긴 것. 규칙은 종류별로 아래 표의 "조건"에 적는다(공통 원칙: *처음 채움*은 변화가 아니다).
- **판단이 필요한 것**: `status='proposed'` 제안·`verdict='ambiguous'` 판정 — 카드가 아니라 판단 대기 블록(§6).
- **표기만 바뀐 개명**: 두 이름에서 글자·숫자만 남겨 소문자로 접은 값이 같으면(띄어쓰기·하이픈·대소문자·괄호만 다름 — `isCosmeticRename`) 찾던 이름이 달라진 것이 아니다. 병합에는 쓰지 않는다.
- 되돌려진 변경(`reverted_by` 있음), 폐기·흡수되어 목적지가 없는 대상, 같은 대상의 같은 일 중복, 신선도가 만료 문턱 아래인 일(수집기는 그보다 오래된 원천 행을 읽지도 않는다 — 되돌아볼 창 = 반감기 × 5.64).

### 종류(25종 — 1차 16종 + `citation_verified` 10-04 + 읽을 거리 8종 10-07)

종류 이름은 화면 낱말(`KIND_META.label`) 그대로다(머리말 11px에 들어가게 다듬은 것 포함). 발견 갈래는 종류마다 상위 10장(`DISCOVERY_TOP`)만 싣고, 동률은 키로 가른다(회차마다 같은 N장). 문턱은 `collectors/discovery.ts`의 이름 붙은 상수다. 읽을 거리 갈래(`reading` ❝ — 시안 C, 10-07 · 2차 8종 — 1차를 써 본 뒤 사용자 결정: 핵심 주장은 리드 요약 **전체**(160자 첫 문장 clip은 "중간에 잘린 느낌"), 종류를 노트 절 4·저자·개념으로 넓히고 벤치마크 대결 `bench_contrast`는 뺐다("A vs B" 글로는 비교가 안 와닿는다 — 은퇴 이름은 `tests/jobs/retired-names.test.ts`))는 **변화가 아니라 지도 위 논문·저자·개념의 내용**이다: 반감기 없음(내용은 늙지 않는다 — 재료가 바뀌면 키가 바뀌어 새 카드, 옛 키는 `expireMissing`이 닫는다), 본 횟수 원복 30일(한 번 본 내용은 한 달 뒤 다시), 시각 없음(`showsTime` 거짓), 변화 값 칸은 **md 원문**(`CardView.bodyStyle` markdown — 카드가 고정 높이로 자른다, clip 없음) 또는 인용 블록(quote). 재료 md에는 **절 전체**를 싣고(`payload.md`), 키는 그 md의 sha256 앞 8자를 품는다(재료가 바뀌면 새 카드 — 1차 `summaryHash` 관례). 절의 status가 `insufficient`/`na`거나 md가 비면 카드 없음. 크기 = 본문 글자 수 ÷ 그 종류의 실DB 중앙값(`READING_MEDIAN_CHARS` — 10-07 percentile_cont: 요약 590 · 배경 650 · 문제 500 · 한계 790 · use case 650 · 저자 650 · 개념 470, 상한 1). 선정 문턱은 `collectors/reading.ts`의 상수다. 실험 결과 절(2,500자)은 쓰지 않는다.

| 갈래 | 종류(키) | 기본값 | 반감기 | 원천 · 조건 | 크기(0.6~1.6) |
|---|---|---|---|---|---|
| 서재가 바뀜 `library` ◆ | 개념 병합 `concept_merge` | 1.0 | 5일 | `method_revisions` action=merge·status=applied·되돌려지지 않음. 대상 = 흡수처(살아남은 쪽)의 **현재** 이름(원장 after.to → 없으면 흡수된 개념의 merged_into_id) | 이관된 논문 수 |
| | 개념 개명 `concept_rename` | 0.7 | 5일 | 같은 표 action=rename. 이전 이름과 현재 이름이 표기만 다르면 제외 | 연결 논문 수 |
| | 뒤늦게 생긴 개념 `concept_new` | 0.6 | 5일 | `methods.created_by='auto'` ∧ 생성 시각이 첫 논문 적재 + 24시간 뒤(첫 논문을 모르면 제외) | 연결 논문 수 |
| | 정의가 크게 바뀜 `definition_change` | 0.4 | 5일 | `entity_revisions` 개념·태스크의 section=definition update(create 제외), (대상, 로컬 날짜)로 묶어 하루 1장. 그날 처음 → 마지막의 **낱말 단위** 변경 비율(LCS — 강조·구두점·대소문자 무시) ≥ 0.3(`DEFINITION_CHANGE_MIN_RATIO`). 사람이 그날 고쳤으면 그 뒤의 LLM 수정만 잰다 | 바뀐 비율(%) |
| | 저자 신원 교정 `author_corrected` | 0.5 | 5일 | `author_identity_revisions` action=correct·되돌려지지 않음(사용자 setS2는 actor=user라 빠진다) | 서재 편수 |
| | 기관 재지정 `institution_change` | 0.5 | 5일 | `institution_alias_revisions` promote·reassign 중 **결정이 바뀐** 행만(before_id 있음 ∧ ≠ after_id, 되돌려지지 않음). 첫 결정(before_id null — 실측 47건 전부가 적재분의 밀린 승격)과 같은 기관 재선택은 제외. 키 = 이후 기관 + 로컬 날짜(같은 날 여러 raw를 한 장으로, 시각 = 마지막 행). 이후 기관이 그 뒤 흡수됐으면 흡수처가 대상·키의 기관이다(연쇄 병합은 끝까지 — 기관 페이지가 흡수처로 리다이렉트한다, 10-04) | 연결 논문 수 |
| | 인용 자동 확인 `citation_verified` | 0.5 | 5일 | `citations` 중 LLM 인용 검증(`verify.citation`)이 판정한 쌍(`CITATION_LLM_DECIDED` = approved·rejected ∧ `signals.decidedBy='llm'` — 사람이 되돌린 쌍은 pending으로 돌아가 빠진다), `decided_at`의 로컬 날짜로 묶어 **하루 1장**(키 = 날짜, 시각 = 그날 마지막 판정). 대상은 논문 하나가 아니라 인박스 선택 목록(`/inbox?stream=citation&scope=llm`)이라 `external`·subject_id null(수집 후보와 같은 길 — 덱은 카드 키를 대상으로 본다). 문구: 대상 "LLM이 확인한 인용"(목적지 이름) · 변화 값 "N건(아님 M건)"(한쪽뿐이면 "N건 모두 맞음/아님") · 근거 "<그날 판정이 가장 많은 피인용 논문> 외 K편의 피인용". 확인 가치 1.1(틀릴 수 있는 자동 판정). 10-04, 인박스 스펙 §7 알림 행 | 그날 판정 수(확인 + 아님) |
| 바깥 변화 `world` ↗ | 인용 급증 `citation_surge` | 0.9 | 3일 | `paper_events` kind=citation_surge — **2026-11-25부터 지도 혜성과 한 규칙**: 방금 혜성이 된 논문(지도 UX 스펙 §11.7 — 인용 수 스냅숏 회차 끝, 28일에 한 번). 기간 = detail의 `fromAt`~`toAt`(혜성 창의 양 끝 관측). 그 전 이벤트(재수확 때 Δ≥100 ∨ Δ≥30∧10%)는 `fromAt`(직전 `s2FetchedAt`) ~ 이벤트 `createdAt`, `fromAt`이 없는 옛 이벤트는 기간 없음 | 증가율 %((to−from)÷from×100, 이전 0이면 100 — 기준선이 쌓이면 평소 대비, §9) |
| | 기록 갱신 `citation_milestone` | 0.8 | 3일 | 새 `paper_events` kind — S2 계량 수확이 피인용 문턱(1천·5천·1만·5만·10만·50만·100만)을 넘긴 순간 가장 큰 문턱 하나를 방출. 첫 관측·이전 값 0 이하·**이미 낸 문턱의 재통과**(하락 후 복원)는 방출하지 않는다. 기간 `fromAt`은 인용 급증과 같다(같은 자리에서 방출) | 문턱 자릿수(log₁₀) |
| | 출처·순위 변동 `venue_rank` | 0.6 | 3일 | `paper_events` kind=venue_change·rank_change. 출처 지정의 원천이 LLM(`verify.venue` — 방출 `detail.source='llm'`)이면 근거 조각 앞에 "LLM 확인"(이 갈래에는 자동 표지가 없다 — 10-04, 인박스 스펙 §7) | 1.0 |
| | 저자 프로필 변화 `author_profile` | 0.5 | 3일 | 서재 3편 이상 저자(`profile_snapshot` 있음)의 `diffAuthorSnapshots`(스포트라이트 자체 기준선 `spotlight_author_baselines` 대비 — LLM 갱신 기준 `profile_snapshot_at_refresh`와 별개) — **상향 변화만**(h-index 증가·새 논문·상위 10 진입, 하락만은 제외). 기준선은 처음 본 회차에 지금 스냅숏으로 삼고(카드 없음 — 첫 회차에 쏟아지지 않게), 상향 변화를 연속으로 전한 지(`noted_at`) 되돌아볼 창(≈16.9일)이 지나고 **지금 스냅숏까지 이미 전했으며 그 스냅숏을 반감기(3일) 이상 실었으면**(`reported_at` — 수확 직후 증분이 한 회차만 뜨고 묻히지 않게) 지금으로 옮긴다(카드 없음 — 옛 키는 그 회차에 닫힌다). 카드 상태는 묻지 않는다(매주 수확되는 저자의 카드는 늘 active라 "닫힌 뒤 이동"은 오지 않는다). 변화 없음·하락만이면 기준은 그대로 두고 연속(`noted_at`)만 끊는다 — 그 뒤 상승은 같은 키로 다시 전하며 창을 새로 센다. `s2_author_id`가 기준선과 다르면(정체성 교정 — 남의 스냅숏) 새로 삼는다(카드 없음). 키 = 기준선 시각, 일어난 시각 = 처음 관측(upsert 규칙) | h-index 증분 + 새 논문 수(바닥 1) |
| 서재 안 발견 `discovery` ○ | 수집 후보 `gap` | 0.6 | 없음 | `citationGaps` 중 인용한 서재 논문 ≥ 2(`GAP_MIN_CITERS`), 제목 없는 것 제외. 목적지 `/gaps`의 그 행(`#gap-…` — 행 id와 카드 키가 같은 줄기 `gapStem`) | 인용한 서재 논문 수 |
| | 서재의 중심 논문 `unopened_hub` | 0.45 | 없음 | 서재 내 피인용 ≥ 2(`UNOPENED_HUB_MIN_CITED`) ∧ 방문 0회(열면 다음 회차에 닫히고, 요청 시점에도 빠진다) | 서재 내 피인용 수 |
| | 기관을 옮긴 저자 `author_move` | 0.4 | 없음 | `institutionMovements` 중 **논문 소속 칸으로 뒷받침되는** 가장 최근 이동 하나 — 서재 2편 이상 저자, 도착 기관이 논문 열 끝에서 2칸 이상, 직전 이동의 왕복(A→B→A) 제외, LLM 현재 소속 꼬리로 도착한 이동 제외. 최근 이동(도착 연도) 먼저 | 서재 편수 |
| | 두 앵커에 걸침 `anchor_bridge` | 0.4 | 없음 | 1·2위 비중 차 ≤ 0.15 ∧ 1·2위 몫의 합 ≥ 0.7(셋 이상에 고루 퍼진 것 제외). 개념: 연결 논문의 주 앵커 분포, 앵커 있는 연결 논문 ≥ 4, 범용 개념 제외. 논문: 1·2순위 유사도의 비중(둘 다 소속 문턱 이상), 합은 양의 유사도 합 중 몫. 개념·논문 절반씩 | 개념 = 연결 논문 수 · 논문 = 서재 내 피인용 |
| 내 기록 `mine` ✎ | 왜 보나 메모 `why_note` | 0.7 | 감쇠 없음(본 횟수는 14일 뒤 원복) | `papers.why_note`(공백뿐 제외) ∧ 방문 0회. 시각 = 논문을 담은 날 | 1.0 |
| | 하이라이트 회수 `highlight` | 0.7 | 감쇠 없음(본 횟수는 7일 뒤 원복) | `highlights` 한 줄 = 한 장(공백뿐 제외, 지금 0건). 시각 = 밑줄 친 시각 | 1.0 |
| 읽을 거리 `reading` ❝ | 핵심 주장 `paper_claim` | 0.6 | 감쇠 없음(본 횟수는 30일 뒤 원복) | 지도 위 논문의 정리 노트 리드 요약(`getNoteSummary`) **전체** md — status `insufficient`(근거 부족)는 제외. 앵커 인용은 더 필요 없다(2차 — 사용자 결정 1). 실DB 96/96. 키 = `paper_claim:<논문>:<md sha256 8자>`(요약 재생성 = 새 카드). 시각 = 노트 갱신. 문구: 대상 = 제목 · 본문 = md(markdown, 고정 높이) · 근거 = `정리 노트 · 요약` | 글자 수 ÷ 590(상한 1) |
| | 연구 배경·동기 `note_background` | 0.5 | 감쇠 없음(30일 원복) | 정리 노트 `background` 절 — status `ok` ∧ md 있음(실DB 96). 네 절은 한 수집기 `note_sections`(paper_notes 한 질의 — `NOTE_SECTION_KINDS` 표)가 낸다. 키 = `<종류>:<논문>:<절 md 해시>`. 시각 = 노트 갱신. 목적지 = `/papers/<id>#note-sec-<key>`(note-view가 절마다 주는 id — `noteSectionElementId` 한 계약, 개요 탭이 기본이라 바로 그 절로 간다). 문구: 대상 = 제목 · 본문 = 절 md · 근거 = `정리 노트 · <절 이름>`(`NOTE_SECTIONS` 라벨 — 종류 낱말과 같은 말이라 R40의 예외) | 글자 수 ÷ 650 |
| | 핵심 문제 `note_problems` | 0.5 | 〃 | `problems` 절(실DB 96) — 위와 같다 | ÷ 500 |
| | 한계 `note_limitations` | 0.5 | 〃 | `limitations` 절(실DB 85 — insufficient 11편 제외) — 위와 같다 | ÷ 790 |
| | 실제 use case `note_use_cases` | 0.5 | 〃 | `use_cases` 절(실DB 77) — 위와 같다 | ÷ 650 |
| | 남들은 어떻게 쓰나 `paper_reception` | 0.5 | 감쇠 없음(30일 원복) | `paper_reception` 중 논문당 **1건**: `citing_title` 있음 ∧ 본문 60~300자 ∧ 코드·표 조각 아님(`//`·`{`·`;`·`\|`·`http` 없음, 영문자+공백 비율 ≥ 0.8) 중 영향력 인용(`is_influential`) → 의도(`intent`) 있음 → 150자에 가까운 순 → 문장 → 인용 논문 제목. 맞는 행이 없으면 카드 없음(실DB 92/96). 키 = `paper_reception:<논문>:<문장 sha256 8자>`(2026-11-26 — 옛 `<행 id>` 키와 id 동률 가르기는 인용 맥락을 다시 받을 때마다 같은 문장을 새 카드로 만들어 본 기록이 0으로 돌아갔다 · 0080이 옛 키를 옮기며 같은 문장 카드를 합쳤다). 목적지 = 그 논문의 피인용 탭 `/papers/<id>?tab=citedBy`(11-26 — 전엔 개요). 시각 = 행 생성. 문구(2차 — 제목과 문장을 한 줄로 잇던 1차 모양은 "한눈에 파악하기 힘들다"): 대상 = 우리 논문 · 본문 = **인용 블록**(quote — 왼쪽 막대 + 큰 글 `“문장”`) · 서명 줄 `attribution` = `— 인용한 논문 제목 · 배경|방법|결과 · 영향력 있는 인용`(있는 것만) · 근거 = `인용 맥락`(서명 줄이 말한 것을 메타 줄이 되풀이하지 않는다) | 영향력 1.0 · 그 밖 0.6 |
| | 저자는 누구인가 `author_intro` | 0.5 | 감쇠 없음(30일 원복) | `entity_sections`(author) `definition` 절("누구인가" — 저자 검증기가 쓴다)**만**. 2026-12-06 멈춤 — 호출 종류 설계 §4: `usage` 절("내 서재에서")은 더 쓰지 않고 카드에도 싣지 않는다(10-07엔 있으면 빈 줄 하나 뒤에 이어 붙였다 — `joinSections`는 개념 카드가 그대로 쓴다). 서재 논문(`paper_authors`) 1편 이상인 저자만(실DB 96). 대상 `author`, 목적지 `/authors/<slug>`. 키 = `author_intro:<저자>:<md 해시>`(md = 소개 본문). 시각 = 소개 절의 갱신. 문구: 대상 = 이름 · 본문 = md · 근거 = `저자 소개 · 서재 N편` | 글자 수 ÷ 650 |
| | 개념 정의 `concept_definition` | 0.5 | 감쇠 없음(30일 원복) | `entity_sections`(method) `definition` 절(+`usage`) — `methods.status='active'`만, 우리 층 정의가 있는 개념만(CWC 원문은 아니다). 실DB 257. 연결 논문 0편도 카드. 대상 `method`, 목적지 `/concepts/<slug>`. 키 = `concept_definition:<개념>:<md 해시>`. 문구: 대상 = 이름 · 본문 = md · 근거 = `개념 페이지 · 논문 N편`(0편이면 `개념 페이지` — 종류 낱말을 되풀이하지 않는다) | 글자 수 ÷ 470 |

변화 갈래를 발견 갈래보다 높게 둔 이유: 변화는 놓치면 사라지고 발견은 다시 나올 수 있다. `absorbed_duplicate`는 종류가 아니다(인박스 흡수 알림이 이미 맡는다 — §1의 섞임이 여기서 끊긴다).

### 요인

기본 점수(잡이 계산·저장) = 종류 기본값 × 크기 × 드묾 × 거리 × 확인 가치.

| 요인 | 범위 | 계산 | 근거 |
|---|---|---|---|
| 크기 | 0.6~1.6 | 종류별 원값을 이번 회차 같은 종류 초안의 중앙값 대비 로그 척도로: `clamp(1 + 0.5·log₂((raw+1)/(median+1)), 0.6, 1.6)`. 그 종류가 1장뿐이면 1.0(비교 대상 없음). 비율형 원값은 퍼센트 | 절대값이면 대형 논문만 뜬다 |
| 드묾 | 0.4~1.0 | 이번 회차 같은 종류 초안(숨긴 카드 제외)이 n장이면 1/√n | 흔한 종류가 덱을 채우지 않게 |
| 거리 | 1.0~1.5 | 1 + min(0.5, 0.4·[대상이 앵커 엔티티] + 0.1·log₂(1+방문 수) + 0.2·[핀·나중에·메모가 걸린 논문] + 0.1·[하이라이트 있음]). 내 기록 갈래(why_note·highlight)는 자기 자신의 메모·하이라이트를 근거로 세지 않는다(핀·메모·하이라이트 항 0 — 카드가 생긴 이유 자체라 세면 종류 기본값을 몰래 올린 것과 같다) | X의 팔로우 안/밖[^x]. 기록 없으면 1.0 |
| 확인 가치 | 1.0~1.2 | 원장 `evidence`에 실제로 기록된 것만: 저자 교정 = 겹침 k/n(k=0·판정 불가·재료 없음 1.2, 절반 미만 1.1) · 기관 재지정 = 안전장치가 판정을 고친 흔적 1.1 · 인용 자동 확인 = 1.1 고정(확신 재료는 없지만 틀릴 수 있는 자동 판정 — 한 번 훑어볼 가치) · 그 밖 1.0(개념 원장에는 확신 재료가 없다) | 틀렸을 가능성이 높은 것을 먼저 |

수집기가 낮춘 카드는 기본 점수에 낮춤 배수(`demote`, 0~1)를 더 곱하고 `factors.demote`로 남긴다(1이 아닐 때만 내역에 보인다 — 옛 행엔 키가 없다): 표기 차이뿐인 병합(`isCosmeticRename`) = 0.6(`COSMETIC_MERGE_DEMOTE` — 표기 정리는 개명 0.7보다 아래, 새 개념이 합쳐진 병합이 첫 장이어야 한다).

최종 점수(요청 시) = 기본 점수 × 신선도 × 본 횟수 × 내 조절 × 안 가본 곳. 곱하기 전에 요청 시점에 거른다: 지금 시각으로 만료 문턱 아래인 카드(데몬이 멈췄거나 회차 사이라 잡이 아직 닫지 않았어도)와 방문으로 풀린 카드(대상을 연 `unopened_hub`·`why_note`). 행은 지우지 않는다 — 정본은 잡의 회차다.

| 요인 | 계산 | 근거 |
|---|---|---|
| 신선도 | `0.5^(경과일 ÷ 반감기)`. 반감기 없는 종류(발견 갈래·내 기록)는 1.0 | 09-20 스펙 §5가 미뤄 둔 감쇠 |
| 본 횟수 | `0.5^seen_count`, 눌러서 가 봤으면 ×0.2. 원복 주기가 있는 종류(발견 갈래 14일 · why_note 14일 · highlight 7일)는 마지막 노출·클릭에서 그 주기가 지나면 1.0 | 노출 할인[^linkedin][^readwise] |
| 내 조절 | `spotlight_prefs.multiplier`(덜 보기 ×0.5·더 보기 ×1.5 누적, 0.25~2.0) | 학습 데이터가 없으니 직접[^readwise] |
| 안 가본 곳 | 발견 갈래에서 대상 방문 0회면 ×1.15 | X의 새 작성자 밀어주기[^x] |

숫자는 전부 `kinds.ts`·`score.ts`의 상수 표 한 벌(발견 갈래 문턱은 `collectors/discovery.ts`). 반감기가 지난 지 5.6배(신선도 < 0.02)면 잡이 만료시킨다.

## §4 선택·회전

- **두 덱**(10-07 시안 C — 사용자 결정): 홈 왼쪽 열의 큰 카드 자리는 **읽을 거리 덱**(`reading` 갈래만 — 논문·저자·개념의 내용, `READING_DECK_MAX` 8(2차 — 종류 8), **종류 균형**: 한 종류 ⌈8 ÷ 8⌉ = 1장 초과 금지 — 재료가 없는 종류의 자리는 균형을 풀고 다른 종류가 채운다)이 돌고, 변화 소식(그 밖 네 갈래 17종)은 **변화 덱**(`DECK_MAX` 8, 갈래 균형 — 아래 규칙 그대로)으로 그 아래 "서재 소식" 목록에만 보인다. `loadHomeSpotlight → { deck, news }`가 한 번 읽어 둘 다 고른다. 한쪽이 비면 다른 쪽만(읽을 거리 0장 ∧ 소식 있음 = 목록만 · 소식 0장 = 카드만), 둘 다 0장이면 자리 없음.
- **덱**(`buildDeck`): 후보 = 요청 시점 거르기(§3)를 지난 `active` 카드 중 그릴 수 있는 것(문장 조립이 깨진 장은 서버 로그 한 줄 남기고 **선택 전에** 뺀다 — 깨진 장이 최고점이면 첫 장이 바뀌므로). 먼저 후보를 **대상별 최고점 1장**으로 줄인다(뽑힌 뒤 같은 대상을 빼면 카드가 여럿인 대상이 장수만큼 더 자주 뽑히고, 덜 중요한 장이 그 대상을 대표할 수 있다). 첫 장 = 최종 점수 최고(동점은 최근 것 → id, `byScore`). 나머지 = 가중 비복원 추첨(가중치 = max(점수, 0.05)), 최대 8장(`DECK_MAX`). 제약: 같은 대상 1장(풀지 않는다) · 같은 종류 연달아 금지 · 균형(변화 덱: 한 갈래가 절반(8장이면 4장) 초과 금지 · 읽을 거리 덱: 한 종류가 ⌈max ÷ 읽을 거리 종류 수⌉ 초과 금지 — `balance` 인자). 맞는 후보가 없으면 **균형 → 같은 종류 연속** 순으로 푼다(두 덱 같은 순서 — 읽을 거리 덱에서 남은 종류가 직전 종류뿐이면 상한을 풀고 한 장 더 든다). 난수는 주입(테스트 결정성).
- **다음 덱**(읽을 거리 덱만 — 목록은 회전하지 않으니 미리 받을 것이 없다): 마지막 장의 **노출 기록이 나간 뒤에** 미리 받아 두고(`GET /api/spotlight/deck` → `{ deck }` = 읽을 거리 덱), 한 바퀴를 돌아 첫 장으로 갈 때 바꾼다 — 기록보다 먼저 받으면 서버가 그 장을 안 본 카드로 채점해 다음 덱 첫 장으로 다시 준다. 바꿀 때 이 방문에 그만 보기 한 카드는 거르고, 첫 장이 방금 본 카드면 뒤로 돌린다. 못 받았으면 지금 덱을 다시 돈다. 본 카드는 할인으로 밀린다. 후보 1장이면 회전 없음. 이 방문에 그만 보기로 읽을 거리 덱이 다 비면 그 저장이 끝난 뒤 서버를 다시 읽는다(`router.refresh`) — 남은 읽을 거리가 있으면 무대가 새 덱을 받고, 없으면 목록만 남고, 목록도 없으면 읽기 블록이 왼쪽 열로 온다(처음부터 빈 읽을 거리 덱은 다시 읽지 않는다).
- **장당 시간**: `clamp(6000, 2000 + 단위×1000÷6, 12000)`ms. 단위 = 대상(40단위 상한) + 변화 값 + 증감 + 근거 조각 + 서명 줄의 한글 환산(SP8 · `text.cardChars`). 읽을 거리의 md 본문은 **전체** 글자로 센다 — 대부분 상한 12초에 닿는다(사용자 결정 3 — 자동 회전은 그대로, 관심 있으면 호버로 멈춘다).
- **멈춤**: 마우스 올림 · 키보드 포커스(`:focus-visible`) · 탭 숨김 · 카드가 화면 밖(`inView` — 뷰포트에 50% 미만) · 페이드 중 · ⋯ 메뉴 열림 → 일시정지, 벗어나면 남은 시간부터 이어서. 멈춤/재생 버튼은 없다 — 이전·다음(버튼·좌우 화살표 키·**끌기** — 마우스·터치로 가로 `SWIPE_MIN_PX`(40px) 이상, 가로가 세로보다 클 때 왼쪽 = 다음·오른쪽 = 이전, 판정 `swipeStep`. 끌리는 동안 카드 틀은 제자리이고 내용만 끈 거리의 1/3(최대 `DRAG_FOLLOW_MAX_PX` 24px)을 따라오며 문턱을 넘으면 살짝 투명해진다(`dragOffset`·`dragArmed` — 10-07 사용자 "약간의 상호작용"; 줄인 움직임이면 따라오지 않는다). 옆으로 날아가는 슬라이드 전환·점 표시기는 없고 끌기 직후의 click은 이동·기록 없이 막는다, 세로는 페이지 스크롤 `touch-action: pan-y`)으로 넘겨도 자동 전환은 그대로다(다시 켤 길이 따로 없으므로 끄지 않는다). 이 멈춤은 hover·포커스·화면 밖일 때만이라 WCAG 2.2.2의 멈춤 수단 요건은 충족하지 않는다 — 사용자 결정으로 버튼·진행 막대를 뺐고 1인용 도구라 수용한다. 자동 전환 여부는 환경 하나(`autoRotates`): `prefers-reduced-motion`·단일 열(960px 미만)·1장이면 자동 전환 없이 수동 넘기기만[^wcag222][^apg][^nng-carousel]. `aria-live`는 자동 전환 중 off, 자동이 없거나 키보드 포커스가 카드 안에 있으면 polite.
- **전환**: 내용 페이드(들어올 때 150ms·나갈 때 75ms)[^motion]. 밀리는 움직임 없음. 화면에서 움직이는 것은 이것 하나다(진행 막대 없음 · 줄인 움직임이면 페이드도 없다). 장당 시간이 끝나거나 수동으로 넘기면 넘어간 카드의 장당 시간을 처음부터 센다. 페이드 안에 이어 누른 넘기기는 대기 중인 목표에서 이어 센다.
- **노출 기록**: 탭이 보이고 **카드가 뷰포트 안에 50% 이상 보이는**(IntersectionObserver — 단일 열에서 스포트라이트는 접힌 아래다) 상태로 2초(`SEEN_MIN_MS` — 방문 비콘과 한 벌) 떠 있으면 1회. 한 방문에 카드당 한 번. `localStorage["po:nolog"]==="1"`(`src/app/no-log.ts` 한 벌)이면 노출·클릭·방문을 보내지 않는다(검증용 브라우저 창). 조절(⋯ 메뉴)은 사람이 누른 명시 행동이라 보낸다.
- **목록**: 따로 고르지 않는다 — **변화 덱을 그 순서대로** 그린다(SP9의 "목록 = 덱"은 변화 덱에 대해). 카드(읽을 거리)와 다른 덱이라 "지금 떠 있는 카드" 표시는 없고(10-07), 대신 **첫 줄을 강조**한다(첫 장 = 최고점): 첫 행 대상만 `FS[1]`·600, 나머지 `FS[0]`. 가 본 카드(눌렀거나 대상 상세를 연 적 있음)는 흐리게. 목록은 회전·그만 보기와 무관하게 요청 때 받은 그대로다.

## §5 홈 화면(시안 D) — 배치와 블록 내부

치수의 정본은 `home-scale.ts`. 추가 상수: `SPOTLIGHT_H 352`(10-07 2차 — 사용자 결정: 높이는 **고정**(내용 따라 왔다 갔다 하지 않는다)이고 리드 요약 **전체**가 들어가는 값. 실제 치수의 합: 머리말 17 + 대상 17×1.3×2줄 + 본문 13×`PROSE_LINE_H` 1.5×`PROSE_LINES` 10줄(최대 821자가 2단 본문 폭에서 차지하는 줄 수의 추정) + 메타 줄 `CTRL` 28 + 간격 8×3 = 308.2, + 패딩 32·테두리 2 = 342.2 → 8pt 격자 올림 344는 여유 1.8이라 머리말 줄 높이(글꼴 normal line-height 13~17)의 흔들림만큼 한 칸 더 — 내용 영역 318, 여유 ≈ `GAP.inner`. 한 값만 쓴다(변화 카드는 목록뿐, 인용 블록 카드 ≈128은 남는 자리를 비운다). 이전 192(10-07 1차 — 2줄 본문 ≈147에 여유 한 칸) · 184(10-02 — 변화 카드 141, 1440×900 실측 8장 넘침 없음)) · `PROSE_LINE_H 1.5` · `PROSE_LINES 10` · `LIST_ROW_H 48` · `LIST_TIME_W 56` · `PENDING_ROW_H 40` · `PENDING_COUNT_W 40` · `CTRL 28` · `ALERT_H 40` · `BAR_W 3`, 표 밖 값 `TAG_RADIUS 3` · `DOT_D 8` · `ROW_BAR_ALPHA 0.6`(덱 크기 `DECK_MAX 8`은 `src/spotlight/select.ts` — 기존 `FEED_MAX 5`는 사라졌다). 움직임·기록·조작 상수(`FADE_IN_MS 150`·`FADE_OUT_MS 75`·`SEEN_VISIBLE_RATIO 0.5`·`FEEDBACK_NOTE_MS 3000`·`SWIPE_MIN_PX 40`·`TOOLTIP_DELAY_MS 400`)는 `home/spotlight-rotation.ts`. 새 색 없음.

```
[경보 줄 — 이상 있을 때만, 전폭]
[상태 줄 — 논문 N편 · 이번 주 +M · 운영 상태 →]
┌ 왼쪽 62% ───────────────┐ ┌ 오른쪽 38% ─────────┐
│ 읽을 거리 카드 352       │ │ 다음 읽기 + [읽기 →] │
│ 서재 소식        모두 보기│ │ 읽기 큐              │
│ 행 × 최대 8(= 변화 덱,   │ │ 판단 대기            │
│   첫 줄 강조) (48)       │ │                      │
│                          │ │ (정리 칩)            │
│                          │ │ 업로드               │
└──────────────────────────┘ └─────────────────────┘
```

단일 열(960px 미만) 순서: 읽기 → 판단 대기 → 정리 칩 → 스포트라이트+목록 → 업로드.

| # | 요소 | 결정 | 근거 |
|---|---|---|---|
| 1 | 상태 줄 | 13px `--muted`, "논문 N편 · 이번 주 +M · 운영 상태 →"(`/status` 링크 — 감사 A96의 진입로 유지). "대기열 N" 합계는 없앤다 | 정상일 때 조용하게[^calm]. 합계는 무엇이 기다리는지 말하지 않는다 — 12가 이름으로 말한다 |
| 2 | 경보 줄 | 이상이 있을 때만 맨 위 전폭 한 줄(40px, 왼쪽 3px 막대). `●` + 등급 낱말 + 무슨 일 + 링크 1개. 닫기 없음(해결되면 사라진다). 여러 건이면 가장 심각한 것 + "외 N건" | 전역 사항은 페이지 맨 위, 한 화면에 1개, 행동 1개[^primer-banner][^carbon-notif]. 색만으로 전달 금지 → 낱말 병기[^wcag141] |
| 3 | 스포트라이트 상자 | 높이 고정 352px(`SPOTLIGHT_H` — 10-07 2차, 리드 요약 전체 10줄이 드는 값 · 읽을 거리 카드가 돈다), `--surface`, 테두리 1px. 카드 안 간격은 `GAP.inner` 한 값, 넘치면 내용 영역이 자른다(md 본문은 제 칸에서 — 요소 7). 호버·카드 안 키보드 포커스(`:focus-within`)면 테두리 세 변이 `--muted`(왼쪽 막대는 그대로), 호버면 대상에 밑줄(`globals.css .spot-card`) | 카드가 바뀌어도 아래가 움직이지 않게. 카드 전체가 한 클릭 대상임을 호버가 말한다 — 마우스 없는 사용자에게는 포커스가 같은 신호 |
| 4 | 왼쪽 3px 막대 | 대상의 주 앵커 색(`hueForPosition`), 없으면 잔여 회색 | 색은 범주에 맞는 채널[^nng-preattentive]. 지도·레일·목록과 같은 색 = 빌려 온 뜻. 6색은 구별 한계 안[^healey] |
| 5 | 머리말 | 갈래 글리프(◆↗○✎) + 종류 낱말 + (LLM·큐레이터면) `자동` 태그, 11px 자간 0.8 `--muted`. 오른쪽 끝 시각(7일 이내 상대, 넘으면 날짜, title에 절대, 줄바꿈 없음) — **서재가 바뀜·바깥 변화 갈래만**(`showsTime`). 발견 갈래의 시각은 잡이 계산한 시각이라 뜻이 없고, 내 기록은 근거 조각이 이미 날짜를 말한다(같은 날을 두 번 말하지 않는다) | 모양 = 갈래, 낱말 = 종류(라벨 없는 아이콘은 통하지 않는다)[^nng-icon]. 자동화가 한 변경은 고정 표지로[^carbon-ai]. 상대 시각 기준[^atlassian-date] |
| 6 | 대상 | 17px 600, 최대 2줄. 이 링크의 `::after`가 카드 전체를 덮는다 | 정보 낱말이 먼저[^nng-2words]. 문구가 목적지를 말한다(정보 향기)[^foraging]. 카드 전체 = 한 클릭 대상, 안에 별도 CTA 없음[^inclusive-cards] |
| 7 | 변화 값 | figure(변화 네 갈래): 23px 600 tabular-nums, 한 줄 — 카드에서 가장 크다. markdown(읽을 거리 — `CardView.bodyStyle`, 10-07 2차): payload가 md 원문이라 정리 노트 뷰와 같은 react-markdown(gfm·math·KaTeX)으로 그린다 — 본문 13px·행간 `PROSE_LINE_H` 1.5, 남은 높이를 다 쓰고(flex 1) 넘치면 아래 끝을 `--surface` gradient 한 줄 높이로 흐리게 + 메타 줄 왼쪽에 "이어 읽기 →"(목적지 = 대상 링크, 클라에서 `scrollHeight > clientHeight`로 판정 — 서버 렌더에는 없다). 제목(`#`)은 빼고(절 안 제목은 대상과 겹친다), 링크는 밑줄 없는 글로만(클릭은 카드 덮개), 표는 `FS_BADGE`로 줄여 전폭·고정 배치(가로 스크롤 없음). quote(남들은 어떻게 쓰나): 인용 블록 — 왼쪽 `BAR_W` 막대(`--muted`) + `GAP.inner` 패딩, 글 `FS[1]` 400 최대 5줄 clamp, 그 아래 서명 줄 `FS[0]` `--muted` `— 인용한 논문 제목 · 방법 · 영향력 있는 인용`(있는 것만). 서명 줄 아래 `GAP.inner` 띄우고 보조 문맥(`CardView.context` — 우리 논문 리드 요약의 첫 문단 평문, 재료 `payload.summary`·키에는 안 들어감, 10-07 사용자 결정: 인용이 주(主), 요약은 눈에 띄지 않는 보조): 머리말 `이 논문은 —`(`FS_BADGE`·자간 0.8) 한 줄 + 문단 `FS[0]` `--muted` `PROSE_LINE_H` — 인용보다 작고 흐리게, 남은 높이를 markdown과 같은 래퍼로 쓰고 넘치면 같은 흐림·"이어 읽기 →"(요약이 없으면 자리를 비운다). prose(짧은 문장 2줄 clamp)는 모양만 남아 있다. 바뀐 수치는 "이전 → 이후". 이후가 곧 대상인 종류는 이전 쪽만 쓴다(대상을 되풀이하지 않는다): 병합 `“이전 이름” 흡수` · 개명 `이전 이름 “X”` · 기관 재지정 `“A”에서 옮김`(여럿이면 `외 N곳`). 발견은 서재가 그것을 얼마나 가리키나: 수집 후보·중심 논문 `서재 N편이 인용`. 내 기록은 내 말을 따옴표로(60자에서 말줄임). 부호 있는 증감(색 `--ok`/`--err`)은 인용 급증만 | 큰 숫자는 비교 대상과 함께[^few]. 증감은 부호+색[^wcag141]. 큰 요소는 블록당 둘까지(6·7)[^nng-hierarchy] |
| 8 | 메타 줄 | `●`(앵커 색) + 앵커 이름 · 근거 조각, 13px `--muted`. 앵커 없음·잔여면 점·이름 없이 근거 조각만("잔여" 낱말을 홈에 띄우지 않는다), 근거 조각이 비면 앵커만(근거 조각은 종류 낱말을 되풀이하지 않고, 내세울 단서가 없으면 지어내지 않는다). 인용 급증은 기간을 앞에: `7일 사이(09-24~10-01) · 서재 7편이 인용`(서재 인용 0이면 `· +1.4% 증가`) — N = 두 시각(`fromAt`~`toAt`)의 로컬 날짜 차 · 같은 날이면 `당일(10-01)`(날짜 하나) · 해가 다르면 `YY-MM-DD`. 기록 갱신은 `7일 사이 · 지금 50,213회`(같은 날이면 `당일 · 지금 50,213회`). `fromAt`이 없으면 기간을 붙이지 않는다(`text.citationPeriod`). 조절 결과 문구가 이 자리에 3초(확인 `--muted` · 실패 `--err`, `role="status"`). 조작 버튼과 같은 줄 | 4의 색을 이름으로 다시 말한다. 근거 조각이 "왜 눈여겨볼 만한가"에 답한다(구체적 단서의 작은 정보 격차)[^loewenstein]. 같은 증가 폭도 하루 사이와 석 달 사이는 뜻이 다르다 — 사용자 "인용 급증 — 언제부터 언제도 중요" |
| 9 | 조작 | DOM 순서 이전 → 다음 → 메뉴(⋯), 각 28px — 카드 안 **탭 순서의 첫 번째**(대상 링크보다 앞), 보이는 자리는 메타 줄 오른쪽. 1장이면 메뉴만. 멈춤/재생 버튼과 진행 막대는 없다. 카드를 캐러셀 region(`aria-roledescription="carousel"`, 이름 "Spotlight" — 목록 "서재 소식"과 구별)이 감싸고 카드는 slide. 화면에 번호 없음(`aria-label="카드 i / n"`만) | 회전 제어가 탭 순서 첫 번째[^apg] — 키보드로 들어오면 포커스 멈춤이 먼저 선다. 대상 크기 ≥ 24px[^wcag258]. 덱이 추첨이라 번호는 거짓이 된다. 멈춤 버튼·진행 막대 없음 — 사용자 "호버하면 멈춘다 · 시간 막대는 재촉하는 느낌"(WCAG 2.2.2의 멈춤 수단 요건은 충족하지 않는다 — 1인용 도구라 수용) |
| 10 | 읽기 버튼 | 홈의 유일한 강조 버튼(기존 `NextReadBlock` 그대로, 오른쪽 열 맨 위) | 강조 버튼은 화면에 하나[^polaris-button]. Z의 둘째 고정점 |
| 11 | 목록 행 | 목록 = 변화 덱(그 순서, 최대 8행 — 다시 정렬하지 않는다 · 10-07: 카드는 읽을 거리 덱이라 "지금" 표시 없음). 48px 두 줄. 윗줄 대상(안 가 본 것 `--text` 600 · 가 본 것 `--muted` 400, **첫 행은 `FS[1]` 17·600** — 첫 줄 강조, 시안 C) + 오른쪽 끝 시각(폭 56 고정, nowrap — 발견·내 기록 행은 비우되 칸 폭은 남긴다). 아랫줄 종류 낱말 + 변화 값 + 증감. 왼쪽 3px 앵커 막대(0.6). 머리 "서재 소식" + "모두 보기 →"(`/spotlight`) | 같은 종류가 반복되면 카드보다 목록[^nng-cards]. 두 줄 행 규격[^m1-lists]. 시각을 한 세로줄로(정렬 = 훑기). 첫 행 = 덱 최고점이라 큰 글자가 "가장 큰 소식"을 말한다 |
| 12 | 판단 대기 | 행 40px: 수(17px 600 `--accent-gold`, 폭 40 오른쪽 정렬) + 이름 + `→`. 순서 고정: 인용 확인 · 인박스 여정 · 출처 확정 · 개념 제안. 0건 행 없음, 전부 0이면 블록 없음. 아래에 기존 정리 칩 | 수가 정보라 먼저. 이름이 목적지[^foraging]. 0이면 숨김[^badge]. 고정 순서 = 자리 기억 |
| 13 | 업로드 | 기존 `UploadDock`, 오른쪽 열 맨 아래. 버튼은 강조 아님 | 가끔 하는 행동. 강조 버튼이 이미 있으면 업로드는 3차[^carbon-upload] |

카드 `⋯` 메뉴: 이 종류 덜 보기(메타 줄에 "이 종류를 덜 보여 줍니다"를 보인 뒤 다음 카드로) · 이 종류 더 보기(확인 문구 "이 종류를 더 자주 보여 줍니다", 배수는 다음 덱부터) · 이 카드 그만 보기(즉시 덱·목록에서 빼고, 저장이 실패하면 그 자리에 되돌려 "조절을 저장하지 못했습니다") · 왜 이 카드인가(`/spotlight#카드`). 메뉴가 열린 동안 회전이 선다. 고르면 메뉴를 닫고 포커스를 ⋯ 버튼으로 돌린다.

카드 말풍선 도움말(10-07 — 카드 전체 hover로 카드 **아래**에 뜨던 세 줄 패널은 은퇴: 아래 "서재 소식" 목록을 가렸다. 툴팁은 설명하는 요소에 붙이고 카드 밖으로 나가지 않는다[^nng-tooltip]): 둘 다 `role="tooltip"`(그 요소의 `aria-describedby`), 메뉴와 같은 틀(`--surface`·테두리·`RADIUS`·`GAP.inner` 패딩·`FS[0]`), 폭은 내용만큼·최대 카드 안, `position: absolute`로 카드 안에서 자리, z 2(메뉴 3 아래). 마우스가 그 요소에 `TOOLTIP_DELAY_MS`(400ms — 지나가는 마우스에는 뜨지 않게) 머물거나 키보드 포커스(`:focus-visible`)가 닿으면 열리고, 떠나면·포커스가 나가면·Esc(메뉴가 열려 있으면 메뉴 먼저)면 닫힌다. 터치 포인터와 메뉴가 열린 동안은 뜨지 않는다(둘이 겹치지 않게 — 열림 판정 `anchorTipOpen` 한 벌을 두 요소가 나눠 쓴다). ① 머리말의 종류 이름(`tabIndex 0` — 탭 순서는 조작 버튼 뒤·대상 링크 앞, 덮개 위에 서고 클릭은 대상 링크로 넘긴다 — 카드 = 한 클릭 대상) → 그 바로 아래(머리말 줄 기준 `top 100% + GAP.inner`, 왼쪽 끝 맞춤): 종류 설명(`KIND_META.describe`: 각 수집기의 실제 조건에서 뽑은 한 문장). 내용 덩어리(`aria-live`) 안이라 `aria-live="off"`로 삽입은 읽지 않고 설명은 `aria-describedby`가 읽는다. ② `⋯` 메뉴 버튼(`title="카드 메뉴"`는 그대로) → 버튼 위쪽(메뉴와 같은 자리, 최대 폭 = 카드 패딩 안 폭): 점수 한 줄(`/spotlight`와 같은 `factorLine` — `src/spotlight/factor-text.ts` 한 벌, `CardView`에 `factors·baseScore·live·score`). 대상 제목 전문은 대상 링크의 브라우저 기본 `title`이 맡는다(패널에서 뺐다 — prose 본문·근거 조각의 전문도 함께 은퇴: 본문은 "이어 읽기"가, 근거 조각은 `/spotlight`가 맡는다). 새 멈춤 조건은 없다(hover·포커스로 이미 멈춰 있다).

## §6 경보와 판단 대기(카드가 아니다 — 요청 시점)

`loadHomeAlert(db, now)`는 가벼운 질의만 **순차로** 쓴다(`loadJobsState` 금지 — 잡마다 질의 여럿·풀 점유): 데몬 = 잠금 한 줄 + heartbeat 한 행 · 실패 중 = `job_policy` 한 질의 + 켜진 잡마다 최근 종결 회차 `limit 1` + 실패한 잡마다 마지막 성공 `limit 1`(DISTINCT ON으로 묶으면 인덱스 방향이 섞여 종결 행 전부를 읽는다) · 수집 실패 = 한 질의 · 한도 = `llm_policy` 직접 select. `llm_policy`는 **읽기만**(`loadLlmPolicy`는 행이 없으면 INSERT한다 — 쓰지 않는다). `@/jobs/view`는 함수 안에서 동적 import한다. 다섯 섹션(데몬·실패 중·수집 실패·틱 지연·한도 정지)은 **각자 격리** — 하나가 던지면 그 섹션만 warn 한 줄 남기고 건너뛴다(경보가 조용히 꺼지는 것이 가장 나쁜 실패다). 실패 어휘는 `FAILING_STATUSES`(failed·aborted) 한 벌 — `/status/jobs` 띠(`failingJobsView`)와 같은 잡을 같게 부른다.

줄 = `●` + 등급 낱말(굵게, 등급 색) + ` — ` + 문구 + (여럿이면) ` · 외 N건` + 목적지 링크(`/status/jobs` → "잡 관리 →", `/status` → "운영 상태 →").

| 등급 | 조건 | 줄(낱말 — 문구) | 링크 |
|---|---|---|---|
| 행동 필요(`--err`) | 데몬 잠금 없음 | 데몬 정지 — 데몬이 멈춰 있습니다 · 마지막 틱 10-01 21:03 | `/status/jobs` |
| | 켜진 잡의 최근 종결 회차가 `FAILING_STATUSES` | 실패 중 — 개념 큐레이션 · 마지막 성공 09-26(없으면 "성공 기록 없음") | `/status/jobs` |
| | 수집 실패 논문 있음 | 수집 실패 — 논문 2편 | `/status` |
| 참고(`--accent-gold`) | 잠금은 있는데 틱 지연 | 참고 — 데몬 응답이 늦습니다 · 틱 4분 전 | `/status/jobs` |
| | 공급자 한도 정지(`pausedUntilOf` — 지난 시각은 정지가 아니다) | 참고 — claude 한도 정지 · 14:00 자동 재개(날짜가 다르면 "10-03 09:00") | `/status/jobs` |

판단 대기는 `loadOpsQueueCounts` 그대로(홈 요청에서 한 번만 부른다 — §1의 중복 읽기 정리).

## §7 화면·API·파일

- **`/spotlight`**(force-dynamic): 전 카드(요청 시점 거르기를 지난 `active`)를 **최종 점수순**(`byScore` — 덱 첫 장과 같은 동점 규칙)으로, 홈 목록 행과 같은 모양 · 행 오른쪽 점수를 누르면 요인 내역 **두 줄**(`종류 0.9 × 크기 1.3 × 드묾 … × 거리 … × 확인 … = 기본 …` / `× 신선도 … × 본 횟수 … × 내 조절 … × 안 가본 곳 … = 점수`, 1.0인 요인은 흐리게)과 그 자리 조절(덜 보기·더 보기·그만 보기) · 종류별 조절 현황과 되돌리기 · 숨긴 카드 복구(종류 표 순 → 대상 이름순 — `updated_at`은 잡이 덮어써 "숨긴 순서"를 말하지 못한다) · 기록 초기화(노출·클릭·방문·조절을 비우고 숨긴 카드를 되살림, 확인 한 번). 0건인 섹션(조절·숨긴 카드·기록)은 제목째 그리지 않는다. 행 id = 카드 id라 `#id`로 오면 그 행을 펼쳐 표시하고, 그 카드가 지금 후보에 없으면(방문으로 빠짐·숨김·만료) 표 위에 "이 카드는 지금 후보가 아닙니다" 한 줄.
- API(검증기는 `api/spotlight/shared.ts`. 본문 오류 400 `{error}` — 모르는 키 거부, 카드 id는 uuid만 · 카드 없음 404 `{error:"not_found", message:"카드 없음"}` — 기존 계약):
  `GET /api/spotlight/deck` → `{ deck }`(읽을 거리 덱 — 10-07) · `POST /api/spotlight/seen {cardIds}`(1~50개, 없는 카드는 404가 아니라 세지 않는다) → `{ updated }` · `POST /api/spotlight/click {cardId}` → `{ ok }` · `POST /api/spotlight/feedback {cardId, action: "less"|"more"|"dismiss"|"restore"}` → less·more `{ ok, multiplier }`(그 카드의 종류에 누적), dismiss·restore `{ ok, status }`(숨기기는 active에서만, 되살리기는 dismissed에서만) · `POST /api/spotlight/reset`(`{}` 전체 · `{kind}` 그 종류 조절만, 본문 없음은 400) · `POST /api/visits {kind, id}`(kind = 상세 페이지가 있는 여섯). seen·click은 content-type과 무관하게 받는다(sendBeacon JSON Blob) · feedback·reset·visits는 **`application/json`만**(다른 사이트가 사전 요청 없이 보낼 수 있는 형식을 거절).
- 방문 기록: 상세 페이지 6곳(논문·개념·태스크·저자·기관·벤치마크)에 작은 클라이언트 부품 `VisitBeacon`(`src/app/visit-beacon.tsx`). 탭이 보이는 상태가 이어서 2초(`SEEN_MIN_MS`)면 1회, 그 전에 숨으면 다시 보일 때 처음부터.
- 홈: `page.tsx`가 `loadHomeData`(읽기 재료) · `loadHomeSpotlight`(두 덱 — 읽을 거리 `deck` = 카드 · 변화 `news` = 목록, 10-07) · `loadHomeAlert` · `loadOpsQueueCounts`를 한 번씩. 곁가지 셋은 실패해도 그 자리만 비우고 warn 한 줄(읽기 재료 실패는 삼키지 않는다). `home-layout.tsx` 슬롯 7개(`alert`·`status`·`spotlight`(카드 + 목록 한 덩어리 — 무대가 함께 그린다)·`read`·`pending`·`triage`·`upload`). 상태 줄은 `논문 N편 · 이번 주 +M · 운영 상태 →`(`/status` 진입로 유지). 새 파일 `home/spotlight-stage.tsx`(client — 덱 상태·회전·기록 배선) · `home/spotlight-rotation.ts`(회전·멈춤·노출·덱 교체의 순수 규칙) · `home/spotlight-card.tsx`(client) · `home/spotlight-list.tsx` · `home/alert-row.tsx` · `home/pending-block.tsx` · `src/app/no-log.ts`(`po:nolog` 판정 한 벌) · `src/app/visit-beacon.tsx` · `api/spotlight/shared.ts`. 삭제: `observation-banner.tsx`·`banner-data.ts`·`arrival-grid.ts`·`today-feed.tsx`·`revisit-quote.tsx`와 그 테스트, `home-data`의 회고 인용 필드, `countRecentEvents`(은퇴 이름 트립와이어에 추가 — 따로 고르던 목록 `buildFeed`·`loadFeed`·`feedScore`와 `FEED_MAX`도).
- ⌘K 팔레트에 `/spotlight` 항목. `terms.ts`에 `spotlight`("서재 소식" / Spotlight)·`pending`("판단 대기") 용어.

## §8 진행 묶음과 테스트

1. **모듈 뼈대** — 표 3개(0059)·`kinds`·수집기 13개(16종)·거르기·점수·선택·잡·`/spotlight`. 홈은 그대로.
2. **홈 교체** — 시안 D 배치·스포트라이트·목록·경보 줄·판단 대기·노출/방문 기록·옛 블록 삭제.

| 대상 | 테스트 |
|---|---|
| 수집기 | 종류마다 PGlite: 후보가 나오는가, 일괄 적재분·내가 한 변경·되돌려진 변경·표기만 바뀐 개명이 빠지는가, 25종이 수집기 목록에 정확히 한 번씩. 읽을 거리(10-07 2차): 8종 재료 유무 · status insufficient/na 제외 · active 개념만 · 저자는 소개만(usage를 이어 붙이지 않는다 — 2026-12-06 멈춤)·서재 1편 이상 · 키 = md 해시 · 노트 절 목적지 `#note-sec-` · 벤치마크 대결 없음(은퇴 이름 트립와이어) · 은퇴 종류의 옛 active 행은 회차가 닫는다 |
| 점수 | 요인별 순수 함수 경계(기록 0 = 1.0, 반감기 지점 = 0.5, 범위 clamp, 감쇠 없는 종류는 만료되지 않음, 본 횟수 원복 7·14일) |
| 선택 | 난수 주입: 같은 입력 = 같은 덱, 첫 장 = 최고점, 대상별 최고점 1장, 제약과 푸는 순서, 후보 0·1장, 장당 시간(한글 환산 단위) |
| 잡 | 재실행 멱등(키 중복 없음), 만료·숨긴 카드 닫기(회차에 없고 만료 문턱을 넘긴 사건만 — 한 회차 빠졌다 돌아와도 숨김 유지)·30일 지난 행 삭제, 노출 칸 보존, 같은 재료면 처음 시각, 수집기 한 종 실패 격리·선언 밖 종류 버림, `hasWork`(시작 기준·표별 술어) |
| 로더 | 요청 시점 만료·방문으로 풀린 카드 제외, 깨진 카드 한 장만 격리, `loadHomeSpotlight` = 두 덱(읽을 거리 `deck`·변화 `news` — 겹침 없음, 한쪽이 비어도), `loadDeck` = 읽을 거리만, 세 표 순차 읽기 |
| 기록 | 한 방문 1회, `po:nolog`, 노출 = 화면에 50% 이상 보일 때만, 다음 덱은 마지막 장 기록 뒤, 덜/더 보기 누적 범위, 초기화, API 400·404·content-type |
| 화면 | 카드 구조 순서(머리말 → 대상 → 변화 값 → 메타), 조작 버튼이 탭 순서 첫 번째, markdown 본문(강조·표·목록·KaTeX는 그리고 제목·`<a>`는 뺀다 · 고정 높이 · 서버 렌더에 흐림·"이어 읽기" 없음) · quote 블록 + 서명 줄 · 말풍선 둘(종류 이름 아래 describe · ⋯ 위 점수 줄, 각 요소의 aria-describedby — 카드 아래 패널 없음), 목록 = 변화 덱 순서 그대로·첫 줄 강조·"지금" 표시 없음·가 본 것 흐림·발견 행 시각 칸 비움, 카드 = `deck`·목록 = `news`(한쪽만 있어도), 0건이면 블록 없음, `"use client"` 순수 import(md 네 패키지는 note-view가 이미 쓰는 것), home-scale 상수 대조(352 식) |
| 실측 | 1440×900에서 한 화면에 들어가는가(352 카드 + 목록 8행이 900에 드는지 — 2차는 서버 없이 계산값만, **실측 미완**), md 본문 10줄 추정(821자)이 실제 폭에서 몇 줄인지, 넘침 흐림·"이어 읽기", 회전·멈춤·넘기기, 경보 등급 2종 |

## §9 이월

- 2차 종류: GitHub 별 증가 속도 · 학회 수확 요약 · 기관 지표 변화 · 서재 내 인용 사슬 · 관련 개념 쌍 · 벤치마크 순위 · 하이라이트 질문·답변. (GitHub 별·벤치마크 순위의 이력은 0061(10-03)부터 수확 회차마다 한 점씩 쌓인다 — 수확 주기는 목표 최대 나이(s2 10·cwc 7·github 4·authors 7일) 기준 — s2·cwc·github는 매일 회차(`coverage.ts` — 회차 크기 ⌈대상 × 주기 ÷ 목표⌉, github은 무인증 예산이 상한, 10-03), authors는 상한 없이 7일 주기에 대상 전부 — 라 대상마다 목표 안에 한 점씩 생긴다(하루 한 점까지). 읽는 쪽은 observed_at 간격으로 정규화해야 하고, 평소 대비를 재려면 점 3~4개(한 달)가 필요하다. 같은 날부터 s2도 이 규칙이라 인용 급증·기록 갱신이 열흘 안에 잡힌다.)
- 인용 급증의 "평소 대비" 크기 — 수확 이력이 쌓여 기준선이 생긴 뒤(지금은 사건이 논문당 1건).
- 도착 격자 복귀 여부 — 사용 기록이 쌓인 뒤 판단.
- `--once` 실행 중 경보 줄이 "틱 지연"으로 읽히는 한계(heartbeat 작업의 알려진 한계 그대로).
- 한국어 읽기 속도 근거(초당 6자·영어 1낱말 = 2단위는 추정) · 모바일 전용 다듬기.
- 경보 로더의 질의 수 — 켜진 잡마다 `limit 1`이라 정상일 때도 잡 14 × 1 + 고정 몇 개가 홈 요청마다 순차로 돈다(잡당 약 1ms). 잡이 늘면 한 질의로 묶을 길을 다시 본다.

[^x]: xai-org/x-algorithm README — 후보 원천·거르기·가중합 점수·작성자 다양성 감쇠·팔로우 밖 할인·새 작성자 밀어주기·순위와 가시성 분리·부수 효과 기록. https://github.com/xai-org/x-algorithm
[^nng-carousel]: NN/g, Designing Effective Carousels · Auto-Forwarding Carousels. https://www.nngroup.com/articles/designing-effective-carousels/ · https://www.nngroup.com/articles/auto-forwarding/
[^statuspage]: Atlassian Statuspage — 정상 시 한 줄. https://support.atlassian.com/statuspage/docs/top-level-status-and-incident-impact-calculations/
[^gh-home]: GitHub home dashboard update(2025-10). https://github.blog/changelog/2025-10-28-home-dashboard-update-in-public-preview/
[^ts]: Russo et al., A Tutorial on Thompson Sampling — 보상 신호 전제. http://web.stanford.edu/~bvr/pubs/TS_Tutorial.pdf
[^readwise]: Readwise, Reviewing highlights FAQ — 노출마다 재등장 확률 감소·빈도 조절. https://docs.readwise.io/readwise/docs/faqs/reviewing-highlights
[^runyon]: E. Runyon, Carousel Interaction Stats(2013). https://erikrunyon.com/2013/01/carousel-interaction-stats/
[^gestalt]: NN/g, Common Region · 근접. https://www.nngroup.com/articles/common-region/
[^zeig]: Zeigarnik/Ovsiankina 메타분석(2025). https://colab.ws/articles/10.1057/s41599-025-05000-w
[^linkedin]: Impression discounting(LinkedIn, KDD 2014) 요약. https://www.weak-learner.com/blog/2016/11/28/impression-discounting/
[^wcag222]: WCAG 2.2.2 Pause, Stop, Hide. https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html
[^apg]: W3C APG Carousel pattern. https://www.w3.org/WAI/ARIA/apg/patterns/carousel/
[^motion]: Material motion duration·MaterialFade. https://github.com/material-components/material-components-android/blob/master/docs/theming/Motion.md
[^calm]: Weiser & Brown, Calm technology. https://en.wikipedia.org/wiki/Calm_technology
[^primer-banner]: Primer Banner guidelines. https://primer.style/product/components/banner/guidelines/
[^carbon-notif]: Carbon Notification usage. https://carbondesignsystem.com/components/notification/usage/
[^wcag141]: WCAG 1.4.1 Use of Color. https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html
[^nng-preattentive]: NN/g, Dashboards: Preattentive processing. https://www.nngroup.com/articles/dashboards-preattentive/
[^healey]: C. Healey, Perception in Visualization — 빠르게 구별되는 색 5~7(2차 확인). https://www.csc2.ncsu.edu/faculty/healey/PP/
[^nng-icon]: NN/g, Icon Usability. https://www.nngroup.com/articles/icon-usability/
[^nng-tooltip]: NN/g, Tooltip Guidelines — 툴팁은 설명하는 요소 곁에, 다른 내용을 가리지 않게. https://www.nngroup.com/articles/tooltip-guidelines/
[^carbon-ai]: Carbon AI label. https://carbondesignsystem.com/components/ai-label/usage/
[^atlassian-date]: Atlassian date and time guideline. https://atlassian.design/content/writing-guidelines/date-and-time-guideline/
[^nng-2words]: NN/g, First 2 Words. https://www.nngroup.com/articles/first-2-words-a-signal-for-scanning/
[^foraging]: NN/g, Information Foraging(Pirolli & Card). https://www.nngroup.com/articles/information-foraging/
[^inclusive-cards]: Inclusive Components, Cards. https://inclusive-components.design/cards/
[^few]: S. Few, Rich Data, Poor Data. https://www.perceptualedge.com/articles/Whitepapers/Rich_Data_Poor_Data.pdf
[^nng-hierarchy]: NN/g, Visual Hierarchy. https://www.nngroup.com/articles/visual-hierarchy-ux-definition/
[^loewenstein]: Loewenstein(1994), 정보 격차 이론(2차 요약). https://psychologyfanatic.com/information-gap-theory/
[^wcag258]: WCAG 2.5.8 Target Size (Minimum). https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html
[^polaris-button]: Shopify Polaris, 버튼 위계. https://shopify.dev/docs/api/app-home/polaris-web-components/actions/buttongroup
[^nng-cards]: NN/g, Cards component. https://www.nngroup.com/articles/cards-component/
[^m1-lists]: Material lists 규격. https://m1.material.io/components/lists.html
[^badge]: Material badges. https://m3.material.io/components/badges/specs
[^carbon-upload]: Carbon file uploader usage. https://carbondesignsystem.com/components/file-uploader/usage/
