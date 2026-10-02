# 홈 재설계 — 스포트라이트 모듈 설계 스펙

작성 2026-10-02 · 전제: Home 비율 설계(2026-09-20, `src/app/home/home-scale.ts` 정본 · §5 이월 "피드 순위 = 종류 가중 × 감쇠", "배너 주인공 지표") · 실행 구조 리뉴얼(2026-09-23, 잡 레지스트리·단일 데몬) · 앵커 묶음(2026-09-24, `loadPaperAnchors`) · 데몬 heartbeat(2026-10-02, `daemon_heartbeat`·`failingJobsView`) · 프로토타입 브랜치 `prototype/home-spotlight`(시안 A~D — 사용자 선택 D, main에 병합하지 않는 1차 자료).

## §0 결정(사용자, 2026-10-02)

| # | 결정 | 근거 |
|---|---|---|
| SP1 | 홈을 "상태 한 줄 고치기"가 아니라 **모듈 축 하나**(`src/spotlight/`)로 다시 세운다: 후보를 만든다(데몬) → 고른다(요청 시) → 그린다(홈) | 사용자 "단순 기능 구현보다 규모가 크니 하나의 모듈 축으로". X For You 파이프라인(원천 → 거르기 → 점수 → 선택 → 섞기 → 기록)[^x] |
| SP2 | **알아야 할 것은 회전시키지 않는다.** 운영 경보·판단 대기는 고정 자리, 회전(스포트라이트)은 "들어가 보고 싶은 것"만 | 자동 전환은 항목끼리 보일 기회를 나눠 먹는다[^nng-carousel] · 정상일 때 조용한 상태 표시 관례[^statuspage] · GitHub가 "내 할 일"과 "발견 피드"를 분리한 선례[^gh-home] |
| SP3 | 후보는 **잡이 표에 채우고 홈은 읽기만** 한다(14번째 잡 `spotlight`, LLM 없음) | 웹 요청은 무거운 일을 안 한다는 기존 규율 · 후보마다 고정 키가 있어야 노출 기록과 묶인다 |
| SP4 | **노출·클릭·조절을 서버에 기록**하고 **방문 기록**(어느 상세 페이지를 열었나)을 둔다 | 본 횟수 할인·내 조절·안 가본 곳 밀어주기의 재료. 개인 신호가 지금 앵커 5개뿐(§1)이라 "무엇을 열어봤나"가 가장 싼 관심 신호 |
| SP5 | **기록이 0이어도 잘 돌아야 한다.** 기본 점수는 서재 자체의 요인(종류·크기·드묾·신선도), 개인 요인은 기록이 없으면 중립(1.0) | 개발 중이라 사용 기록이 거의 없다(사용자). 학습형(밴딧)은 1인·수십 항목에서 과하다[^ts] |
| SP6 | 가중치 요인은 "큐레이터·LLM이 바꿨다" 하나가 아니라 **8요인**(§3) | 사용자 "고려할 추가 요소". X의 반복 작성자 감쇠·팔로우 밖 할인·새 작성자 밀어주기[^x] · Readwise의 노출 할인·빈도 조절[^readwise] |
| SP7 | 스포트라이트는 **자동 회전, 첫 장은 최고점 고정**, 이후 가중 추첨. 장수는 고정하지 않고 덱 최대 8장, **계속 돈다**(한 바퀴 뒤 멈추지 않음) | 클릭이 첫 장에 쏠린다(40~84%)[^runyon] · 사용자 "5장 고정 이유?"·"멈출 필요 없음" · RealtimeEventWorld 배너("셀 수 없는 것에 번호를 붙이면 거짓말") |
| SP8 | 장당 시간 = `clamp(6초, 2초 + 글자 수÷6, 12초)` | 최소 5~7초·초당 3단어[^nng-carousel]. 한국어 초당 6자는 **추정**(근거 미확인) — 상수 하나로 조정 |
| SP9 | 목록("서재 소식")은 **놓친 카드를 찾는 곳**: 스포트라이트 덱과 같은 카드를 점수순으로, 본 횟수 할인 없이, 최대 8행 | 회전의 가시성 손실 보완. 목록 = 지금 도는 덱 전부(사용자 "왼쪽이 빈 느낌" → 5행에서 8행) |
| SP10 | 배치는 **시안 D**: 왼쪽 = 서재가 말하는 것(스포트라이트 + 목록), 오른쪽 = 내가 하는 것(읽기 → 판단 대기 → 업로드). 두 단 비율·간격·글자 단계·기존 부품은 유지 | 사용자 "현 배치를 무리하게 바꾸지 말고 더 좋으면 융합". 근접 = 한 묶음(게슈탈트)[^gestalt] · F/Z 첫 고정점에 후킹, 둘째 고정점에 유일한 강조 버튼 |
| SP11 | 블록 안의 글 위계·메타·간접 단서는 **요소마다 근거를 적는다**(§5 표) | 사용자 "근거 없이 정보 text를 보여 줬음이 성공이 아니다" |
| SP12 | 좌상단 큰 숫자·도착 격자(`ObservationBanner`)와 회고 인용 블록(`RevisitQuote`)은 홈에서 내린다 | 일괄 적재라 격자에 한 덩어리뿐 — 지금 전달하는 것이 없다. 회고 인용은 "내 기록" 종류로 흡수 |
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
 collect ─ 종류별 수집기 ─┐                          read ─ 살아 있는 카드 + 조절 + 방문
 filter  ─ 보여 주면 안 되는 것 제거                   personalize ─ 신선도·본 횟수·내 조절·안 가본 곳
 score   ─ 기본 점수(요인별 값 저장)                   select ─ 첫 장 최고점 + 가중 추첨(덱) / 점수순(목록)
 store   ─ spotlight_cards upsert·만료                record ─ 노출·클릭·조절·방문 (클라이언트 → API)
```

| 파일 | 책임 | 순수 |
|---|---|---|
| `kinds.ts` | 종류 16종의 정본 표: 갈래·기본값·반감기·라벨·글리프·자동 여부. **import 0**(클라이언트도 읽는다) | ○ |
| `types.ts` | `CardDraft`(수집기 출력) · `Card`(저장 행 + 요인) · `ScoredCard` | ○ |
| `collectors/*.ts` | 종류마다 파일 하나: `(ctx) => Promise<CardDraft[]>`. `collectors/index.ts`가 목록 한 벌 | DB 읽기 |
| `filters.ts` | 일괄 적재분·내가 한 변경·목적지 없는 대상·중복 제거 | ○ |
| `score.ts` | 기본 점수 요인(크기·드묾·거리·확인 가치)과 요청 시 요인(신선도·본 횟수·조절·안 가본 곳) | ○ |
| `select.ts` | `buildDeck(cards, rng)` · `buildFeed(cards)` · 장당 시간 `dwellMs(text)` | ○ |
| `store.ts` | `spotlight_cards`·`spotlight_prefs`·`entity_visits`의 유일한 읽기·쓰기 입구 | DB |
| `run.ts` | 잡 한 회차: collect → filter → score → store. 회차 요약 counters | DB |
| `load.ts` | 홈·`/spotlight`용 로더: `loadDeck(db, now, rng)` · `loadFeed` · `loadScoredCards` | DB 읽기 |
| `alerts.ts` | 운영 경보 한 줄(`loadHomeAlert`) — 카드가 아니다(§6) | DB 읽기 |
| `text.ts` | 카드 재료 → 화면 문장(대상·변화 값·근거 조각). 종류별 조립, 화면이 부른다 | ○ |

- 수집기를 더하는 일 = `kinds.ts`에 한 줄 + `collectors/`에 파일 하나. 다른 층은 종류를 모른다.
- 카드에는 **문장이 아니라 재료**를 저장한다(숫자·이름·id). 문구를 고쳐도 잡을 다시 돌리지 않는다.
- 순위와 "보여도 되는가"는 별개다: `filters.ts`가 먼저, 점수는 그 뒤[^x].

### 표(마이그레이션 0059, 추가만)

**`spotlight_cards`** — 한 행 = 보여 줄 수 있는 일 하나.

| 칸 | 내용 |
|---|---|
| `id` uuid pk · `key` text unique | 키 = `종류:대상:판별자`(같은 일은 같은 키 — 다시 돌아도 중복 없음) |
| `kind` text · `family` text | 종류 16종 · 갈래 4종(text enum) |
| `subject_kind` text · `subject_id` uuid null | paper·method·task·author·institution·external(서재 밖 논문) |
| `payload` jsonb · `href` text | 문장 재료 · 목적지 |
| `anchor_key` text null | 앵커 id 또는 `residual` — 색 막대·메타 줄 |
| `occurred_at` timestamp | 일이 일어난 시각(발견 갈래는 계산 시각) |
| `factors` jsonb · `base_score` real | `{kind, magnitude, rarity, distance, verify}` · 그 곱 |
| `status` text | `active` · `expired`(더는 유효하지 않음) · `dismissed`(사용자 "그만 보기") |
| `seen_count` int · `last_seen_at` · `clicked_at` | 노출 기록(잡의 upsert는 이 셋을 건드리지 않는다) |
| `created_at` · `updated_at` | |

**`spotlight_prefs`** — `kind` pk · `multiplier` real(0.25~2.0) · `updated_at`.

**`entity_visits`** — pk(`entity_kind`, `entity_id`) · `count` int · `first_visited_at` · `last_visited_at`. 로그가 아니라 대상별 계수기(1인 사용 — 행 수가 대상 수를 넘지 않는다).

### 잡 `spotlight`

- 레지스트리 14번째(그룹 수확, 회차 잡, 공급자·창 미사용). `hasWork` = 원천 표(§3의 이력·소식 표)에 마지막 성공 회차 이후 새 행이 있다 ∨ 마지막 성공이 24시간을 넘었다. 싼 셈이라 캐시하지 않는다 → 큐레이션·수확이 끝나면 다음 판정(≤30초)에 돈다. 별도 신호 배선 없음.
- 회차는 전 종류를 다시 계산해 upsert하고, 이번에 나오지 않은 `active` 카드는 `expired`로 닫는다(`dismissed`는 유지). 한 수집기의 실패는 그 종류만 건너뛰고 counters에 남긴다(curate 임베딩 격리와 같은 규율).

## §3 후보 종류와 점수

### 먼저 빼는 것(`filters.ts`)

- **내가 직접 한 변경**: 이력 행의 `actor='user'`·`action='user_edit'` — 이미 아는 일.
- **일괄 적재분**: 논문 적재와 함께 생긴 것. 규칙은 종류별로 아래 표의 "조건"에 적는다(공통 원칙: *처음 채움*은 변화가 아니다).
- **판단이 필요한 것**: `status='proposed'` 제안·`verdict='ambiguous'` 판정 — 카드가 아니라 판단 대기 블록(§6).
- 되돌려진 변경(`reverted_by` 있음), 폐기·흡수되어 목적지가 없는 대상, 같은 대상의 같은 일 중복.

### 종류(1차 16종)

| 갈래 | 종류(키) | 기본값 | 반감기 | 원천 · 조건 | 크기(0.6~1.6) |
|---|---|---|---|---|---|
| 서재가 바뀜 `library` ◆ | 개념 병합 `concept_merge` | 1.0 | 5일 | `method_revisions` action=merge·status=applied·actor=llm | 이관된 논문 수 |
| | 개념 개명 `concept_rename` | 0.7 | 5일 | 같은 표 action=rename | 연결 논문 수 |
| | 뒤늦게 생긴 개념 `concept_new` | 0.6 | 5일 | `methods.created_by='auto'` ∧ 생성 시각이 첫 논문 적재 + 24시간 뒤 | 연결 논문 수 |
| | 정의가 크게 바뀜 `definition_change` | 0.4 | 5일 | `entity_revisions` action=update·section=definition, 개념당 하루 1장으로 묶음, 바뀐 글자 비율 ≥ 30% | 바뀐 비율 |
| | 저자 신원 교정 `author_corrected` | 0.5 | 5일 | `author_identity_revisions` action=correct·actor=llm | 서재 편수 |
| | 기관 승격·재지정 `institution_change` | 0.5 | 5일 | `institution_alias_revisions` 자동 적용 행 | 연결 논문 수 |
| 바깥 변화 `world` ↗ | 인용 급증 `citation_surge` | 0.9 | 3일 | `paper_events` kind=citation_surge | 증가분 ÷ 이전 값(기준선이 쌓이면 평소 대비 — §9) |
| | 기록 갱신 `citation_milestone` | 0.8 | 3일 | 새 `paper_events` kind — S2 계량 수확이 피인용 문턱(1천·5천·1만·5만·10만…)을 넘긴 순간 방출 | 문턱 자릿수 |
| | 출처·순위 변동 `venue_rank` | 0.6 | 3일 | `paper_events` kind=venue_change·rank_change | 1.0 |
| | 저자 프로필 변화 `author_profile` | 0.5 | 3일 | 서재 3편 이상 저자의 `diffAuthorSnapshots`(h-index·새 논문·상위 10 진입) | h-index 증분·새 논문 수 |
| 서재 안 발견 `discovery` ○ | 서재가 많이 인용하는데 없는 논문 `gap` | 0.6 | 없음 | `citationGaps` 상위 | 인용한 서재 논문 수 |
| | 많이 인용되는데 안 연 논문 `unopened_hub` | 0.45 | 없음 | 서재 내 피인용 상위 ∧ `entity_visits` 0회 | 서재 내 피인용 수 |
| | 기관을 옮긴 저자 `author_move` | 0.4 | 없음 | `institutionMovements`(서재 2편 이상 저자) | 서재 편수 |
| | 두 앵커에 걸친 것 `anchor_bridge` | 0.4 | 없음 | 앵커 분포 1·2위 차 ≤ 0.15인 논문·개념 | 연결 논문 수 |
| 내 기록 `mine` ✎ | "왜 보나" 메모 `why_note` | 0.7 | 감쇠 없음(안 연 동안 유지, 본 횟수는 14일 뒤 원복) | `papers.why_note` ∧ 아직 안 연 논문 | 1.0 |
| | 하이라이트 회수 `highlight` | 0.7 | 감쇠 없음(본 횟수는 7일 뒤 원복) | `highlights`(지금 0건) | 1.0 |

변화 갈래를 발견 갈래보다 높게 둔 이유: 변화는 놓치면 사라지고 발견은 다시 나올 수 있다. `absorbed_duplicate`는 종류가 아니다(인박스 흡수 알림이 이미 맡는다 — §1의 섞임이 여기서 끊긴다).

### 요인

기본 점수(잡이 계산·저장) = 종류 기본값 × 크기 × 드묾 × 거리 × 확인 가치.

| 요인 | 범위 | 계산 | 근거 |
|---|---|---|---|
| 크기 | 0.6~1.6 | 종류별 원값을 그 종류 활성 카드의 중앙값 대비 로그 척도로 | 절대값이면 대형 논문만 뜬다 |
| 드묾 | 0.4~1.0 | 같은 종류 활성 카드가 n장이면 1/√n | 흔한 종류가 덱을 채우지 않게 |
| 거리 | 1.0~1.5 | 1 + min(0.5, 0.4·[대상이 앵커 엔티티] + 0.1·log₂(1+방문 수) + 0.2·[핀·나중에·메모가 걸린 논문] + 0.1·[하이라이트 있음]) | X의 팔로우 안/밖[^x]. 기록 없으면 1.0 |
| 확인 가치 | 1.0~1.2 | LLM 확신이 낮거나 안전장치 문턱 근처였던 변경(이력 `evidence`에서) | 틀렸을 가능성이 높은 것을 먼저 |

최종 점수(요청 시) = 기본 점수 × 신선도 × 본 횟수 × 내 조절 × 안 가본 곳.

| 요인 | 계산 | 근거 |
|---|---|---|
| 신선도 | `0.5^(경과일 ÷ 반감기)`. 발견 갈래는 1.0 | 09-20 스펙 §5가 미뤄 둔 감쇠 |
| 본 횟수 | `0.5^seen_count`, 눌러서 가 봤으면 ×0.2. 발견 갈래는 마지막 노출 14일 뒤 원복 | 노출 할인[^linkedin][^readwise] |
| 내 조절 | `spotlight_prefs.multiplier`(덜 보기 ×0.5·더 보기 ×1.5 누적, 0.25~2.0) | 학습 데이터가 없으니 직접[^readwise] |
| 안 가본 곳 | 발견 갈래에서 대상 방문 0회면 ×1.15 | X의 새 작성자 밀어주기[^x] |

숫자는 전부 `kinds.ts`·`score.ts`의 상수 표 한 벌. 반감기가 지난 지 5.6배(신선도 < 0.02)면 잡이 만료시킨다.

## §4 선택·회전

- **덱**(`buildDeck`): 후보 = `active` 카드. 첫 장 = 최종 점수 최고(동점은 최근 것). 나머지 = 가중 비복원 추첨(가중치 = max(점수, 0.05)), 최대 8장. 제약: 같은 종류 연달아 금지 · 같은 대상 1장 · 한 갈래가 절반 초과 금지(후보가 모자라면 마지막 제약부터 푼다). 난수는 주입(테스트 결정성).
- 덱을 다 보여 주면 화면이 다음 덱을 요청한다(`GET /api/spotlight/deck`). 본 카드는 할인으로 밀린다. 후보 1장이면 회전 없음, 0장이면 스포트라이트·목록 자리를 그리지 않는다.
- **장당 시간**: `clamp(6000, 2000 + 글자 수×1000÷6, 12000)`ms. 글자 수 = 대상 + 변화 값 + 근거 조각.
- **멈춤**: 마우스 올림 · 키보드 포커스(`:focus-visible`) · 탭 숨김 → 일시정지, 벗어나면 이어서. 이전·다음(버튼·좌우 화살표 키)으로 넘기면 자동 전환이 꺼지고 재생 버튼으로 다시 켠다. `prefers-reduced-motion`·단일 열(960px 미만)은 처음부터 정지[^wcag222][^apg][^nng-carousel].
- **전환**: 내용 페이드(들어올 때 150ms·나갈 때 75ms)[^motion]. 밀리는 움직임 없음. 화면에서 움직이는 것은 이것 하나다.
- **노출 기록**: 탭이 보이는 상태로 카드가 2초 이상 떠 있으면 1회. 한 방문에 같은 카드는 한 번만. `localStorage["po:nolog"]==="1"`이면 노출·클릭·방문을 보내지 않는다(검증용 브라우저 창).
- **목록**(`buildFeed`): 기본 점수 × 신선도 × 내 조절(본 횟수 할인 없음), 같은 대상 1장, 최대 8행. 지금 떠 있는 카드의 행을 표시, 가 본 카드는 흐리게.

## §5 홈 화면(시안 D) — 배치와 블록 내부

치수의 정본은 `home-scale.ts`. 추가 상수: `SPOTLIGHT_H 168` · `LIST_ROW_H 48` · `PENDING_ROW_H 40` · `CTRL 28` · `ALERT_H 40`(덱 크기 `DECK_MAX 8`은 `src/spotlight/select.ts` — 기존 `FEED_MAX 5`는 사라진다). 새 색 없음.

```
[경보 줄 — 이상 있을 때만, 전폭]
[상태 줄 — 논문 N편]
┌ 왼쪽 62% ───────────────┐ ┌ 오른쪽 38% ─────────┐
│ 스포트라이트 카드 168     │ │ 다음 읽기 + [읽기 →] │
│ 서재 소식        모두 보기│ │ 읽기 큐              │
│ 행 × 최대 8 (48)         │ │ 판단 대기            │
│                          │ │ (정리 칩)            │
│                          │ │ 업로드               │
└──────────────────────────┘ └─────────────────────┘
```

단일 열(960px 미만) 순서: 읽기 → 판단 대기 → 스포트라이트+목록 → 업로드.

| # | 요소 | 결정 | 근거 |
|---|---|---|---|
| 1 | 상태 줄 | 13px `--muted`, "논문 N편 · 이번 주 +M · 운영 상태 →"(`/status` 링크 — 감사 A96의 진입로 유지). "대기열 N" 합계는 없앤다 | 정상일 때 조용하게[^calm]. 합계는 무엇이 기다리는지 말하지 않는다 — 12가 이름으로 말한다 |
| 2 | 경보 줄 | 이상이 있을 때만 맨 위 전폭 한 줄(40px, 왼쪽 3px 막대). `●` + 등급 낱말 + 무슨 일 + 링크 1개. 닫기 없음(해결되면 사라진다). 여러 건이면 가장 심각한 것 + "외 N건" | 전역 사항은 페이지 맨 위, 한 화면에 1개, 행동 1개[^primer-banner][^carbon-notif]. 색만으로 전달 금지 → 낱말 병기[^wcag141] |
| 3 | 스포트라이트 상자 | 높이 고정 168px, `--surface`, 테두리 1px | 카드가 바뀌어도 아래가 움직이지 않게 |
| 4 | 왼쪽 3px 막대 | 대상의 주 앵커 색(`hueForPosition`), 없으면 잔여 회색 | 색은 범주에 맞는 채널[^nng-preattentive]. 지도·레일·목록과 같은 색 = 빌려 온 뜻. 6색은 구별 한계 안[^healey] |
| 5 | 머리말 | 갈래 글리프(◆↗○✎) + 종류 낱말 + (LLM·큐레이터면) `자동` 태그, 11px 자간 0.8 `--muted`. 오른쪽 끝 시각(7일 이내 상대, 넘으면 날짜, title에 절대) | 모양 = 갈래, 낱말 = 종류(라벨 없는 아이콘은 통하지 않는다)[^nng-icon]. 자동화가 한 변경은 고정 표지로[^carbon-ai]. 상대 시각 기준[^atlassian-date] |
| 6 | 대상 | 17px 600, 최대 2줄. 이 링크의 `::after`가 카드 전체를 덮는다 | 정보 낱말이 먼저[^nng-2words]. 문구가 목적지를 말한다(정보 향기)[^foraging]. 카드 전체 = 한 클릭 대상, 안에 별도 CTA 없음[^inclusive-cards] |
| 7 | 변화 값 | 23px 600 tabular-nums — 카드에서 가장 크다. "이전 → 이후" + 부호 있는 증감(색 `--ok`/`--err`) | 큰 숫자는 비교 대상과 함께[^few]. 증감은 부호+색[^wcag141]. 큰 요소는 블록당 둘까지(6·7)[^nng-hierarchy] |
| 8 | 메타 줄 | `●`(앵커 색) + 앵커 이름 · 근거 조각, 13px `--muted`. 조작 버튼과 같은 줄 | 4의 색을 이름으로 다시 말한다. 근거 조각이 "왜 눈여겨볼 만한가"에 답한다(구체적 단서의 작은 정보 격차)[^loewenstein] |
| 9 | 조작·진행 | DOM 순서 멈춤/재생 → 이전 → 다음 → 메뉴(⋯), 각 28px. 맨 아래 2px 진행 막대. 화면에 번호 없음(`aria-label="카드 i / n"`만) | 회전 제어가 탭 순서 첫 번째[^apg]. 대상 크기 ≥ 24px[^wcag258]. 덱이 추첨이라 번호는 거짓이 된다 |
| 10 | 읽기 버튼 | 홈의 유일한 강조 버튼(기존 `NextReadBlock` 그대로, 오른쪽 열 맨 위) | 강조 버튼은 화면에 하나[^polaris-button]. Z의 둘째 고정점 |
| 11 | 목록 행 | 48px 두 줄. 윗줄 대상(안 가 본 것 `--text` 600 · 가 본 것 `--muted` 400) + 오른쪽 끝 시각(폭 56 고정). 아랫줄 종류 낱말 + 변화 값. 왼쪽 3px 앵커 막대(0.6, 지금 떠 있는 행은 1.0 + `--surface`) | 같은 종류가 반복되면 카드보다 목록[^nng-cards]. 두 줄 행 규격[^m1-lists]. 시각을 한 세로줄로(정렬 = 훑기) |
| 12 | 판단 대기 | 행 40px: 수(17px 600 `--accent-gold`, 폭 40 오른쪽 정렬) + 이름 + `→`. 순서 고정: 인용 확인 · 인박스 여정 · 출처 확정 · 개념 제안. 0건 행 없음, 전부 0이면 블록 없음. 아래에 기존 정리 칩 | 수가 정보라 먼저. 이름이 목적지[^foraging]. 0이면 숨김[^badge]. 고정 순서 = 자리 기억 |
| 13 | 업로드 | 기존 `UploadDock`, 오른쪽 열 맨 아래. 버튼은 강조 아님 | 가끔 하는 행동. 강조 버튼이 이미 있으면 업로드는 3차[^carbon-upload] |

카드 `⋯` 메뉴: 이 종류 덜 보기 · 이 종류 더 보기 · 이 카드 그만 보기 · 왜 이 카드인가(`/spotlight#카드`).

## §6 경보와 판단 대기(카드가 아니다 — 요청 시점)

`loadHomeAlert(db, now)`는 가벼운 질의만 쓴다(`loadJobsState` 금지 — 잡 13개 순차·풀 점유). `llm_policy`는 **읽기만**(`loadLlmPolicy`는 행이 없으면 INSERT한다 — 쓰지 않는다).

| 등급 | 조건 | 문구 예 | 링크 |
|---|---|---|---|
| 행동 필요(`--err`) | 데몬 잠금 없음 | 데몬이 멈춰 있습니다 · 마지막 틱 10-01 21:03 | `/status/jobs` |
| | 켜진 잡의 최근 종결 회차가 failed·aborted | 실패 중 — 개념 큐레이션 · 마지막 성공 09-26 | `/status/jobs` |
| | 수집 실패 논문 있음 | 수집 실패 2편 | `/status` |
| 참고(`--accent-gold`) | 잠금은 있는데 틱 지연 | 데몬 응답이 늦습니다 · 틱 4분 전 | `/status/jobs` |
| | 공급자 한도 정지(`pausedUntilOf` — 지난 시각은 정지가 아니다) | claude 한도 정지 · 14:00 자동 재개 | `/status/jobs` |

판단 대기는 `loadOpsQueueCounts` 그대로(홈 요청에서 한 번만 부른다 — §1의 중복 읽기 정리).

## §7 화면·API·파일

- **`/spotlight`**(force-dynamic): 전 카드 점수순(홈 목록 행과 같은 모양) · 행을 펼치면 요인 내역(`종류 0.9 × 크기 1.3 × … = 0.36`) · 종류별 조절 현황과 되돌리기 · 숨긴 카드 복구 · 기록 초기화(노출·방문·조절).
- API(본문 오류 400, 대상 없음 404 `{error:"not_found"}` — 기존 계약):
  `GET /api/spotlight/deck` · `POST /api/spotlight/seen {cardIds}` · `POST /api/spotlight/click {cardId}` · `POST /api/spotlight/feedback {cardId, action: "less"|"more"|"dismiss"|"restore"}` · `POST /api/spotlight/reset`(`{}` 전체 · `{kind}` 그 종류 조절만) · `POST /api/visits {kind, id}`.
- 방문 기록: 상세 페이지(논문·개념·태스크·저자·기관·벤치마크)에 작은 클라이언트 부품 `VisitBeacon`. 탭이 보이는 상태로 2초 이상일 때 1회.
- 홈: `page.tsx`가 `loadHomeData`(읽기 재료) · `loadDeck`+`loadFeed` · `loadHomeAlert` · `loadOpsQueueCounts`를 한 번씩. `home-layout.tsx`를 시안 D 슬롯(`alert`·`status`·`spotlight`·`list`·`read`·`pending`·`triage`·`upload`)으로. 새 부품 `home/spotlight-card.tsx`(client) · `home/spotlight-list.tsx` · `home/alert-row.tsx` · `home/pending-block.tsx`. 삭제: `observation-banner.tsx`·`banner-data.ts`·`today-feed.tsx`·`revisit-quote.tsx`와 그 테스트(은퇴 이름 트립와이어에 추가).
- ⌘K 팔레트에 `/spotlight` 항목. `terms.ts`에 "서재 소식"·"판단 대기" 용어.

## §8 진행 묶음과 테스트

1. **모듈 뼈대** — 표 3개(0059)·`kinds`·수집기 16·거르기·점수·선택·잡·`/spotlight`. 홈은 그대로.
2. **홈 교체** — 시안 D 배치·스포트라이트·목록·경보 줄·판단 대기·노출/방문 기록·옛 블록 삭제.

| 대상 | 테스트 |
|---|---|
| 수집기 | 종류마다 PGlite: 후보가 나오는가, 일괄 적재분·내가 한 변경·되돌려진 변경이 빠지는가 |
| 점수 | 요인별 순수 함수 경계(기록 0 = 1.0, 반감기 지점 = 0.5, 범위 clamp) |
| 선택 | 난수 주입: 같은 입력 = 같은 덱, 첫 장 = 최고점, 제약 3종, 후보 0·1장 |
| 잡 | 재실행 멱등(키 중복 없음), 만료, 노출 칸 보존, 수집기 한 종 실패 격리, `hasWork` |
| 기록 | 한 방문 1회, `po:nolog`, 덜/더 보기 누적 범위, 초기화 |
| 화면 | 카드 구조 순서(머리말 → 대상 → 변화 값 → 메타), 멈춤 버튼이 탭 순서 첫 번째, 0건이면 블록 없음, `"use client"` 순수 import, home-scale 상수 대조 |
| 실측 | 1440×900에서 한 화면에 들어가는가, 회전·멈춤·넘기기, 경보 등급 2종 |

## §9 이월

- 2차 종류: GitHub 별 증가 속도 · 학회 수확 요약 · 기관 지표 변화 · 서재 내 인용 사슬 · 관련 개념 쌍 · 벤치마크 순위 · 하이라이트 질문·답변.
- 인용 급증의 "평소 대비" 크기 — 수확 이력이 쌓여 기준선이 생긴 뒤(지금은 사건이 논문당 1건).
- 도착 격자 복귀 여부 — 사용 기록이 쌓인 뒤 판단.
- `--once` 실행 중 경보 줄이 "틱 지연"으로 읽히는 한계(heartbeat 작업의 알려진 한계 그대로).
- 한국어 읽기 속도 근거(초당 6자는 추정) · 모바일 전용 다듬기.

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
