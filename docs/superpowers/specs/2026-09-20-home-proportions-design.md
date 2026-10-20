# Home 비율 설계 — 관측 배너(자리) · 업로드 독 · 읽기 히어로 · 정리 칩

작성 2026-09-20 · 전제: 인박스 여정 사이클(master ee71d3d, Home 3블록 §6.3) · 메타 폴백 사슬(ac499ec). 사용자 결정: "단순 배치가 아니라 **비율**을 근거 있게" · "배너는 무엇을 보여줄지 뒤에 정하니 **자리만** 적절히" · "홈에서 논문을 쉽게 업로드".

## §0 결정

| # | 결정 | 뜻 |
|---|---|---|
| H1 | 정리(여정)는 메인이 아니다 | 우하단 **칩**(N편 → 차례로 처리). N ≤ 3일 때만 카드 1장 펼침 |
| H2 | 관측 배너는 **자리 예약** | 입력 계약 `{big, lines, grid}`만 고정. 초기 값은 현행 수치로 채움. 지배 지표 선정·피드 순위·관련도 가중은 이월 |
| H3 | 업로드 독은 홈 우상단 | PDF 드롭/클릭 + arXiv ID·URL 한 입력. 결과는 독 안에서 상태로 |
| H4 | 비율은 황금비·모듈러 스케일·Fitts·Hick·F/Z 패턴 근거로 고정 | §2 표가 정본. 값은 CSS 변수 한 벌 |
| H5 | 별지도는 배경 띠로 후퇴 | 높이 1/3(compact → `band`) |

## §1 참고 원칙과 출처(적용 방식)

- **RealtimeEventWorld 채널 대시보드 배너**(`youtube_watch/static/app.js` `paintStats`·`gridHTML`): 타일 넷이 같은 크기라 무엇이 중요한지 말하지 않았다 → **지배 숫자 하나를 크게, 나머지는 문장, 아래 활동 격자(한 양만 싣는다)**. 그대로 계승.
- **황금비(1:1.618 ≈ 62:38)**: 2단 열 폭. 인쇄·웹 레이아웃의 주/부 분할 관례(Bringhurst, *Elements of Typographic Style*).
- **모듈러 스케일 1.333(완전 4도)**: 본문 13 → 17 → 23 → 31 → 41. 지배 숫자 41px ≈ 본문의 3.2배 — "하나만 크다"가 성립하는 최소 배수(2.5× 이상)를 넘기되 5×를 넘지 않게(Tim Brown, *More Meaningful Typography*).
- **F/Z 시선 패턴(Nielsen Norman Group 시선 추적)**: 첫 고정점 좌상단 = 배너(정체성·상태), Z의 우상단 = 업로드(두 번째 고정점, 행동), 좌중단 = 읽기 히어로(주 행동), 우하단 = 정리 칩(마지막 고정점 — 계열 위치 효과로 "끝에 본 것"이 기억됨 = 잡무 상기).
- **Fogg B=MAP**: 홈의 유일한 큰 버튼은 "읽기"(동기 높음). 업로드는 두 번째(능력 높음 — 드롭 한 번). 정리는 프롬프트만(칩).
- **Hick의 법칙·Miller 7±2**: 첫 화면 행동 3개(읽기·업로드·정리), 피드 카드 ≤ 5, 배너 문장 ≤ 3줄.
- **Fitts의 법칙**: 드롭존 최소 높이 120px·너비 열 전폭, 주 버튼 높이 ≥ 40px, 칩은 작아도 되나 클릭 영역 ≥ 32px.
- **게슈탈트 근접성(1:3:4 간격 체계)**: 요소 안 8px : 블록 사이 24px : 열 사이 32px. 같은 블록 안은 가깝고, 블록 사이는 3배, 열은 4배.
- **진행 공개·스크롤 단서**: 첫 화면(1440×900 기준 본문 ~780px)에 피드 첫 카드의 **절반**이 걸치게 배치해 아래가 있음을 암시(scroll cue). 칩은 첫 화면 안.
- **8pt 그리드**: 모든 치수는 8의 배수(4 허용).

## §2 비율 표(정본 — `src/app/home/home-scale.ts` 상수 + `globals.css` 변수)

| 항목 | 값 | 근거 |
|---|---|---|
| 본문 최대 폭 | 1120px | 8pt, 현행 1100 근사 |
| 열 폭(≥ 960px) | `minmax(0, 1.618fr) minmax(300px, 1fr)` | 황금비 |
| 열 간격 / 블록 간격 / 요소 간격 | 32 / 24 / 8 px | 1:3:4 |
| 별지도 띠 높이 | 33vh(`band`) | H5 — 배경으로 후퇴, 첫 고정점은 배너 |
| 배너 높이(내용) | 지배 숫자 41px(1.333⁴×13) · 문장 13px ≤ 3줄 · 격자 26주×7 셀 10px + 간격 2px = 82px | 모듈러 스케일·격자 원칙 |
| 읽기 히어로 | 제목 17px(1.333×13) 2줄 클램프 · 한 줄 근거 13px · 버튼 40px 높이 | 주 행동 = 큰 버튼 하나 |
| 피드 카드 | 최대 5장, 각 제목 13px 굵게 + 한 줄 13px + 배지 11px, 카드 높이 ≈ 72px | Hick·Miller |
| 업로드 독 | 높이 최소 120px, 열 전폭, 입력 40px | Fitts |
| 정리 칩 | 높이 32px, N ≤ 3이면 카드 1장 | H1 |
| 첫 화면 예산(900px 뷰포트) | 띠 297 + 상태줄 24 + 배너 ~180 + 히어로 ~150 + 피드 첫 카드 반(36) ≈ 690 + 여백 | 스크롤 단서 |
| 모바일(< 960px) 순서 | 업로드 → 읽기 → 배너 → 피드 → 회수 → 정리 | 모바일은 행동 우선(F 패턴 붕괴, 단일 열은 위가 전부) |
| 앱 공통(2026-10-07 목적 기반 통일 1묶음) — 본문 폭 | 1120px(`CONTENT_MAX_W` — 허브 `/`·판단 `/inbox`·훑어 고르기 `/library`·렌즈 6면·견주기 `/anchors`·견주기(표) `/spotlight`·`/status/jobs`·`/gaps`(3묶음 — 옛 1000·800)·상태 `/status`; 옛 900·1164 — `/review`는 2묶음에서 아래 "깊이 읽기" 틀로) | 일관성 = "같은 일 = 같은 값"(닐슨 휴리스틱 4) — 홈 표 그대로. 레일 240 + 간격 32를 빼고도 본문 1120 − 272 = 848 ≥ 640 |
| 앱 공통 — 왼쪽 레일 + 레일-본문 간격 | 240 + 32px(`RAIL_W`·`GAP.column` — 인박스 흐름 레일(옛 224)·렌즈 앵커 레일(옛 간격 24)) | Atlassian page layout LEFT_SIDEBAR 240 — 인박스·렌즈 같은 패턴 같은 값 · 32 = 1:3:4의 열 간격 |
| 앱 공통 — 두 칸/한 칸 분기 | 960px 하나(`TWO_COL_MIN_W` — 홈·인박스·렌즈 레일(옛 1200)·`/anchors` 2열(옛 900)) | 홈·인박스와 같은 분기 하나 — Material의 5단 등급은 1인 도구에 과잉 |
| 앱 공통 — 리더 분할 분기 | 960px(`/papers/[id]` 분할 ↔ 세로 스택, max-width는 분기 − 1; 옛 900) | 읽기+쓰기 화면도 같은 분기 하나(예외를 만들지 않는다) |
| 앱 공통 — 페이지 여백 | 16px(`PAGE_PAD` — 옛 "1rem"; 렌즈 레일 sticky top = 내비 + 이 값 · 4묶음에서 `/anchors`·논문 탭 section도) | 8pt 두 칸 — 글자 리터럴은 아래 "글자 단"(4묶음), 간격 리터럴(gap·margin 숫자)은 범위 밖 |
| 앱 공통 — 글자 단(2026-10-07 통일 4묶음) | 5단 `FS` 13·17·23·31·41(본문·표 셀·보조 문구 / 제목·강조 / 수치·큰 제목 / 지배 숫자 둘) + 배지 `FS_BADGE` 11(배지·섹션 라벨·캡션) + 읽기 예외 `FS_READ` 15(깊이 읽기 글 열 문단만 — 초록·절 본문·인용문·노트). `src/app` 소스에 `fontSize` 숫자 리터럴 0곳(`tests/home/font-scale.test.ts`; 캔버스 `ctx.font` 그림 문자열은 범위 밖) · 접기: 9.5·10·11·11.5 → 11 · 12·12.5·13·14 → 13(대문자·자간 라벨인 12만 11) · 15 → 문단이면 15, 제목 17, 본문 13 · 16·17·18·20 → 17(닫기 × 글리프 포함) | 일관성 = "같은 일 = 같은 값" — 표 밖 크기(10·11.5·12·12.5·14·16·18·20)를 만들지 않는다 · 10은 11로 올린다(가독 하한) · 보조 문구는 12가 아니라 13 |
| 앱 공통 — 내비 유틸리티(2026-10-20) | 상단 바 5탭(Home·Library·Graph·Explore·Inbox — Explore 목적지 `/concepts`, 렌즈 줄 7칸 첫 칸 앵커 `/anchors`) + 오른쪽 끝 운영 상태 점(지름 `DOT_D` 8 · `--ok`/`--accent-gold`/`--err` · 낱말 "운영 상태" `FS[0]` `--muted` · 클릭 → `/status` · 판단 = 홈 경보 줄과 같은 `loadHomeAlert`(60초 캐시) · 경보 문구는 title·접근 이름). "검색 ⌘K" 버튼 없음 — ⌘K/Ctrl+K 단축키·리더 슬림 바 ⌘K 버튼은 그대로, 슬림 바에는 점 없음 | NN/g utility navigation — 운영 상태는 자주 하는 일(탭)이 아니라 바 끝 작은 자리 · 색만으로 말하지 않는다(WCAG 1.4.1 낱말 병기) · 클릭 영역 `CHIP_MIN_H` 32 |
| 깊이 읽기(2026-10-07 통일 2묶음) — 틀 | 864px(`READ_FRAME_W` — 엔티티 상세 5면 `/authors\|benchmarks\|concepts\|tasks\|institutions/[slug]`(회수 `/review`는 2026-10-20 은퇴); 옛 860·/review의 1120. 공용 loading·error·not-found는 목록 전환에 폭이 튀지 않게 1120 그대로) | Atlassian page layout fixed-narrow 864("장문용") · 8pt. 표·연결 목록("훑어 고르기" 재료)은 글 열 밖 틀 전폭 |
| 깊이 읽기 — 글 열 | 640px(`READ_MEASURE_W` — 정의·절 본문·메타 줄·배너·인용문·메모(옛 760); 논문 페이지는 전폭 50:50 그대로, 노트 열은 `globals.css .note-view` 글 문단만 640 — 표·코드·수식은 밖으로 나가도 된다) | 640/15 ≈ 한글 42.7자 = WCAG 1.4.8 CJK 40자 근접 · 영문 환산 ≈ 82자(80 상한 근접; Butterick 45~90 · Baymard 50~75 · GOV.UK two-thirds) · 1920 화면에서도 60자 초과 방지 |
| 깊이 읽기 — 본문 글자 | 15px / 행간 1.7(`FS_READ`·`READ_LINE_H` — 옛 14/1.6(lens-markdown)·14.5/1.75·15.5(note-view)·15/1.65(/review)·12.5(절 배너); 노트 md 제목은 17/15/13 세 단 = FS[1]·FS_READ·FS[0], 절 라벨 FS[1]) | 글자 5단 밖의 **유일한 예외** — 스케일이 아니라 읽기 폭에서 도출(640을 CJK 40자 안팎으로 채우는 크기; 13이면 49자, 17이면 38자) · 행간은 WCAG 1.4.8의 1.5 이상 |
| 견주기(표)(2026-10-07 통일 3묶음) — 표 | 본문 1120(`CONTENT_MAX_W`)·여백 `PAGE_PAD` 안에 단일 표 · 행 높이 32px(`TABLE_ROW_H` — `/status/jobs` 잡 표·이력 표, `/gaps` 세 표, `/status` 실행 이력·변경 소식·페이지 갱신, 드릴다운 `/status/events`·`/status/feed`(2026-10-19); 펼침 행은 예외) · 두 줄 행은 48(`LIST_ROW_H` — `/spotlight` 카드 행) · 숫자 열(소요·주기/상한·인용수·#)은 머리·칸 우측 정렬 + `tabular-nums` · 열 순서 = 중요도 · 시각은 "3분 전 · 09-23 11:57" 한 줄 병기(옛 두 줄 84px → 152px) · 고정 머리·얼룩무늬 없음 | 행 32 = Carbon UI shell 링크 행·8pt 네 칸(본문 13 한 줄 ≈ 18이 여유를 두고 들고, 행 안 조작은 `CHIP_MIN_H` 32와 한 값) · 한 줄 32 : 두 줄 48 · 숫자 우측 + tabular-nums = 자릿수가 세로로 선다, 열 순서 = 중요도(NN/g data tables https://www.nngroup.com/articles/data-tables/) · 12행 안팎의 표에 고정 머리·얼룩무늬는 과잉 · 절대 시각 병기는 사용자 요청 08-06 |
| 상태 살피기(2026-10-07 통일 3묶음 · 2026-10-19 한 화면) — `/status` | **한 화면 = 전폭 셋 + 2열 둘 + 드릴다운 둘**(2026-10-19 사용자 결정 "목적성에 가장 용이한 것으로" — 슬라이딩 칸 없음): 전폭 ① 대기열(인박스 흐름 여섯 타일 한 줄 — `repeat(STREAM_KEYS.length, minmax(0, 1fr))`, 1120에서 칸 ≈ 175) ② 잡 대기열·지표(①과 한 절 제목 "대기열" 아래, 같은 열의 한 줄 칸 `TABLE_ROW_H` 32 — 라벨 말줄임 + 수 `FS[1]`, 해소 경로는 title) ③ 소스 신선도(타일 한 줄, 열 최소 200) → 2열 `.status-cols`(홈 `.home-cols`와 같은 62:38 — `minmax(0, 1.618fr) minmax(300px, 1fr)`, 960 아래 한 열, 절 간격 `GAP.block`·열 간격 `GAP.column`) ④ 실행 이력 최근 5건(접힘 없음) \| 변경 소식 2건 + 페이지 갱신 2건(좁은 행 — 시각 `LIST_TIME_W` 상대만) ⑤ 처리 실패(0이면 한 줄 "없음") \| DB 관리(경고 한 줄 — 전문은 title·확인 상자). 실측(2026-10-19, 1440×900 운영 모드): 머리 72 + 대기열 221 + 신선도 104 + ④ max(실행 이력 222, 오른쪽 열) + ⑤ 80 + 절 간격 96 + 여백 32 — 오른쪽 열이 3건씩이면 270이라 전체 920(20 넘침), 2건씩이면 204 ≤ 222라 전체 ≈ 872. 절 머리 "모두 보기 N →" = 드릴다운 `/status/jobs`(이력 표 50)·`/status/events`(90일, 상한 500)·`/status/feed`(상한 500 — 둘 다 "견주기(표)" 행 규격). 0건 절도 제목 + "없음"(자리가 사라지면 격자가 흔들린다). 머리 = h1 + 설명 한 줄 `FS[0]`(긴 안내는 title). 타일 수치 `FS[2]` 23·라벨 `FS[0]` · 절 제목 `FS_BADGE` 11 자간 0.8 대문자 · 카드 `RADIUS` 6 · aborted 행 소요 "—"·결과 "중단(프로세스 종료)"(결과 칸 120 — 가장 긴 라벨) | 대시보드는 한 화면에 지표(Stephen Few, *Information Dashboard Design* — "single screen") · overview first, details on demand(Shneiderman mantra — 목록 전체는 드릴다운) · 넘겨 보는 칸은 둘째 장 이후를 거의 안 본다(NN/g carousels) → 슬라이딩 없음 · 일관성 = "같은 일 = 같은 값"(열 비율·분기는 홈 2단 그대로) · 1440×900 `main` ≤ 900 − 45(내비)는 코디네이터 실측 |

## §3 화면 구성

```
[별지도 띠 33vh]
논문 N편 · 이번 주 +M · 대기열 K                              (상태줄, 현행)
┌ 좌(1.618fr) ───────────────────────┐ ┌ 우(1fr) ─────────────────┐
│ 관측 배너: 41px 지배 숫자             │ │ 업로드 독(≥120px)          │
│   문장 ≤3줄 · 26주 활동 격자          │ │  PDF 드롭/클릭 · arXiv ID/URL │
│ 읽기 히어로(이어 읽기/다음 읽기)       │ │  상태: 도착→처리 중→큐 링크  │
│   Pinned/Later 한 줄                  │ │ 회수 인용(현행)             │
│ 오늘의 관측 피드 ≤5 (첫 카드 반 노출) │ │ 정리 칩(우하단)             │
└──────────────────────────────────────┘ └───────────────────────────┘
```

### 3.1 관측 배너 `ObservationBanner`(`src/app/home/observation-banner.tsx`, 서버 컴포넌트, 순수 props)
- props `{ big: { value: number; unit: string; label: string }; lines: string[]; grid: { cells: Array<{ day: string; n: number; done?: boolean }>; weeks: number } }`.
- 초기 값(`src/app/home/banner-data.ts` `loadBannerData(db)`): big = 이번 주(7일) 생성된 정리 노트 수(`paper_notes.created_at`), 단위 "편", 라벨 "이번 주 정리 노트". lines = [`논문 N편 · 이번 주 +M`, `변경 소식 K건(최근 2주)`, `정리 대기 J편`]. grid = 최근 26주(182일) 일별 도착 편수(`papers.created_at`), `done` = 그날 도착분 중 노트 있는 편이 1 이상. 26주 × 7 격자(`gridHTML` 원칙: 명도 5단계 = 편수 0~4+, 노트 여부는 점).
- 배너는 **한 양만** 싣는다(격자 = 도착 편수). 지표 교체는 `loadBannerData`만 바꾸면 되도록 컴포넌트는 값 의미를 모른다.

### 3.2 업로드 독 `UploadDock`(`src/app/home/upload-dock.tsx`, 클라이언트)
- 드롭존(dragover 강조) + 파일 선택 + 텍스트 입력 하나("arXiv ID 또는 링크" — `2312.11805`, `arxiv.org/abs/2312.11805v2`, `arxiv.org/pdf/…` 전부 허용, 버전 접미 제거).
- PDF → 기존 `POST /api/papers`(multipart). arXiv → 신설 `POST /api/papers/arxiv { arxivId }` → `createExternalPaper(db, { arxivId })`(`src/corpus/seed.ts`의 external 행 + `fetch_pdf` 잡 삽입 로직을 함수로 추출해 시드와 공유) → `{ id, absorbed?: true }`. 이미 같은 arxivId가 있으면 새 행 없이 `{ id: 기존, existing: true }`(흡수 아님 — 생성 자체를 안 함).
- 독 안 상태 4단: 대기 → 올리는 중 → "도착: <제목 또는 ID> — 처리 중(여정 큐에 뜨면 여기서 알림)" → 링크(`/inbox?paper=<id>`). 처리 중 표시는 3초마다 `GET /api/papers/<id>/status`(신설, `{ status, title, stage }` — `getJourneyStage` 재사용)로 갱신, ready 또는 큐 진입 시 링크로 바뀜(폴링은 60초 상한 뒤 "인박스에서 확인" 링크로 대체).
- 오류는 독 안 한 줄(형식 오류·409·네트워크).

### 3.3 읽기 히어로 · 피드 · 칩
- 히어로: 현행 `NextReadBlock`을 히어로 크기로(제목 17px, 버튼 40px "읽기 →"). 그 아래 Pinned/Later 한 줄(`ReadingQueue` 유지).
- 피드 `TodayFeed`(`src/app/home/today-feed.tsx`): 최근 14일 `RecentEvent`(변경 소식)와 최근 7일 새 정리 노트(제목 + 요약 첫 문장 `getNoteSummary`)를 **시간순**으로 섞어 최대 5장. 순위·감쇠·비율은 이월(스펙 §5). 카드 = 종류 배지 11px · 제목 13px 굵게 · 한 줄 13px · 링크.
- 정리 칩 `TriageChip`(`src/app/home/triage-chip.tsx`): `remaining === 0` → 침묵(렌더 안 함) · `1~3` → 현행 `TriageBlock`(카드 1장) · `≥ 4` → 칩 "정리 대기 N편 → 차례로 처리"(`/inbox?mode=focus`). 흡수 알림은 칩/블록 위에 그대로.
- 하단 "최근 2주 변경 소식 N건" 줄은 피드가 대신하므로 폐지. 상태줄은 유지.

### 3.4 CSS
- `globals.css`: `.home-cols`를 `minmax(0, 1.618fr) minmax(300px, 1fr)`·gap 32로, 블록 gap 24, `.home-scale` 변수(`--home-fs-0: 13px; --home-fs-1: 17px; --home-fs-2: 23px; --home-fs-3: 31px; --home-fs-4: 41px; --home-gap-1: 8px; --home-gap-2: 24px; --home-gap-3: 32px`). `SkyField` `band` prop(33vh).
- 모바일 순서는 CSS `order`가 아니라 마크업 순서 두 벌 금지 — 단일 열에서는 grid `order`로 §2 순서(업로드 1, 읽기 2, 배너 3, 피드 4, 회수 5, 칩 6).

## §4 API
| 경로 | 본문 | 응답 |
|---|---|---|
| POST /api/papers/arxiv | `{ arxivId }`(정규화 후 `\d{4}\.\d{4,5}`만) | 201 `{ id }` / 200 `{ id, existing: true }` / 400 |
| GET /api/papers/[id]/status | — | `{ status, title, stage }` / 404 |

## §5 이월
지배 지표 선정(배너) · 피드 순위(종류 가중 × 지수 감쇠(소식 3일·노트 7일·배치 1일) × 관련도(하이라이트·내 축)) · 피드 비율(읽을거리 2 : 변화 2 : 발견 1 상한, 같은 논문 1장) · 업로드 독의 URL 일반화(DOI·출판사 PDF) · 별지도 완전 제거 여부.

## §6 테스트
- 순수: `home-scale.ts` 값 핀(황금비·1.333 스케일·1:3:4) · arXiv ID 정규화 표(`parseArxivInput`) · 칩/블록 분기(`triageMode(remaining)`) · 격자 셀 계산(`buildArrivalGrid(days, now)`) · 피드 병합 시간순·상한 5.
- PGlite: `loadBannerData`(노트 주간 수·격자) · `createExternalPaper` 멱등(existing) · status API(stage 반영).
- 렌더(renderToStaticMarkup): 배너(지배 숫자 41px 스타일·문장 ≤3·격자 182셀) · 업로드 독 초기 마크업 · 칩 3분기 · 페이지 2단 마크업 순서.
