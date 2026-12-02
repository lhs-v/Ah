# G 시리즈 — 기반 감사·컨셉·통일·고도화·확장 구조 (살아있는 문서)

> 2026-07-22 시작. 4렌즈 감사(아키텍처·IA/흐름·정보디자인/언어·시각화) + 벤치마킹 조사를 종합한 개선 캠페인의 단일 스펙.
> 기존 `docs/audit-findings.md`(07-20 감사 46건 — 2026-12-02 저장소에서 내렸다, git 이력)는 이 감사의 참고 입력이며, 판정(동의/반박/승격)이 본 문서에 흡수됨 — 이 문서가 이후의 진실 원천.
> 단계: G-0 기반 수리 → G-1 컨셉(사용자 승인 관문) → G-2 컨셉 통일 → G-3 디테일 고도화(육안 검수 병행) → G-4 확장 이음매.

---

## §0. 감사 방법과 신뢰도

- 렌즈 4개를 독립 서브에이전트로 병렬 수행(각각 46건을 참고하되 독립 재검증), 벤치마킹은 웹 조사 별도 1건.
- 모든 발견은 [검증됨(파일:줄 증거)] / [추정] / [육안 검수 필요]로 구분. 추측 판정 금지 원칙.
- 46건 판정 결과: **유효 45건·부분 반박 2건**(배치7: nav 렌즈 축소 — 렌즈는 핵심 UC 진입로라 유지, 문제는 운영면 비가시성 / 언어3: 신호 용어 전면 한글화 — S2 공식 용어 원칙과 충돌, 병기안으로 대체). 신규 발견 ~20건.
- 본 감사 중 직접 실측으로 확정한 것: 폐지 기능 5종(코호트·유령·비교·G키·세상의 밑줄)은 주석 잔재만, 실행 코드 클린. 단 edgeInsights는 생성 라우트가 살아 있음(→W1-E).

## §1. 교차 수렴점 (두 렌즈 이상이 독립적으로 도달한 문제 — 최우선)

| # | 수렴점 | 합류한 렌즈 | 처방 단계 |
|---|---|---|---|
| C1 | **복귀 컨텍스트(`?from=`) 전무** — 46건 중 8건이 이 하나로 수렴. 허브·운영 덱 백링크가 정적 1곳 고정, UC④(원문→확장) 귀환 붕괴 | IA(F1)·디자인(백링크 문구)·46건 최우선 | W2 |
| C2 | **운영면 파편화** — 트리아지 5면 분산 + nav 뱃지가 inbox만 세어 총량을 속임. 대기열 카운트 계산도 status/nav 이중(경미한 SSOT) | IA(F3)·아키텍처(46건 IA#5 동의) | W2 |
| C3 | **/wiki 유령** — 동결 기능의 라우트·링크 생존 + query2가 @/wiki/slug import(경계 잡음) + wiki hex 6건 | IA(F4)·아키텍처(3-1)·정보디자인 | W1 |
| C4 | **미니맵 = 전량 로드 × 고빈도** — 공간 낭비(UX)이자 스케일상 가장 먼저 아플 지점(아키텍처 7-2 승격) | IA(F12)·아키텍처 | G-1과 함께(홈 재설계 사안) |
| C5 | **색 채널 과적** — 청록 8중(후손 잉크 vs 읽기 진행 호가 같은 색·같은 자리)·금 8중·초록 3중·`--link`=NLP hue 동일 | 시각(V-1~V-6)·정보디자인(토큰 112건) | 안전분 W1, 체계 재정비는 G-2 |
| C6 | **UC③(조직/저자) 구조 미완** — /authors 막다른 표, 조직 렌즈 부재. 행위자 지도 스펙+데이터 실사(s2AuthorId·affiliation·FK onDelete)가 선행 조건 | IA(F6)·아키텍처(6-1)·벤치마킹(#4 PageRank) | G-4→별도 스펙 |

## §2. G-0 수리 웨이브

### W1 — 즉시·기계적·지각판정 불필요 (커밋 그룹 A~E)

**A. 링크·IA(구조 불변)**
1. ⌘K pages에 `/inbox`·`/venues/confirm` 추가
2. /venues 상단 "게재처 미연결 N건 확정 →" 링크
3. 계보 카드 "위키 →" 제거 + `/wiki`·`/wiki/[slug]` → `/library` redirect(위키 2.0 부활 시 복원 주석). slugify는 query2 의존이 있으므로 src/wiki/slug.ts 유지(라우트만 봉인)
4. 허브: 출처 표기→`/library?venue=` 링크, 1저자→`/library?q=` 링크
5. /authors 행→`/library?q=` 링크(UC③ 즉효분 — 본질은 §6 행위자 스펙)
6. 계보 카드 관계 행 우측 `허브 ↗` 상시 노출(행 본체 클릭=점화 유지)
7. 운영 덱(reconcile·venues/confirm) 빈 상태에 "← 운영 상태로" 링크
8. 업로드 성공 시 "방금 올린 논문 →" 링크 제시
9. `← 라이브러리` → `← 서재` 통일(5파일)

**B. 언어·문구**
10. 생 영문 "Area" 노출 → "분야"(tasks/page.tsx:36 등)
11. 에러 문구 "계보를" → "관계를"(lineage-card:261·relations-tab:88)
12. reconcile 한영 병기 주/부 스왑 2곳
13. 빈/로딩 문구 최소 정렬(같은 파일 내 불일치 우선: reconcile 2곳) — 전면 문법 통일은 G-2
14. 인용수 단위 "인용 N" 한 형으로 + formatWorld 공용 유틸 승격

**C. 토큰·스타일**
15. `#e88` → `var(--err)`
16. 초록 hex(`#3a6a4a`·`#0e2018` 등 승인/서재 계열) → `--ok` 파생 토큰
17. reconcile 승인/거절 버튼에 기존 버튼 문법 적용

**D. 시각 버그(검증됨)**
18. venue 카메라 고정 구멍 2곳(centerFirstMatch·`?focus`)에 `mode !== "venue"` 가드 — igniteById와 정책 단일화
19. reduced-motion 명시 가드 4곳(낙하·재배분·지평선·centerAt duration 0) — "틱 미가동" 우연 의존 제거
20. 스테일 주석 2곳(venue 분야색 "기본 OFF" → 실제 ON)
21. 통계 히스토그램 막대 청록 → 중립(청록 과적 해소 1단계)

**E. 아키텍처 잔재(마이그레이션 1건에 묶음 — 운영 함정 3 엄수: sql+journal+snapshot 셋 다 커밋)**
22. edges.type enum "citation" 제거(잔존 행 0 확인 선행) + 소비처 방어 코드 삭제
23. activityLog enum `milestone_propose/decide` 제거(07-18i 철거 미반영분)
24. paperReferences.intent(단수) 제거 — intents(복수) 이행 완료 확인 선행
25. **edgeInsights 봉인**: `POST /api/insights` 라우트 제거, lineage.ts:108 전량 select 제거(insight 필드 null 고정), llm/insight.ts 동결 주석(D-2c 참조용 보존)
26. 스펙 문구 수정: §9 venues.kind enum — 코드(conference|journal|workshop|other)가 옳음

### W2 — 구조 규약 (설계 필요·컨셉 무관, W1 후 착수)
- **W2-1 `?from=` 반응형 백링크 규약**(C1): 허브·운영 덱 공용, referrer 폴백. 전파 지점 십수 곳이라 규약 설계 선행.
  - **구현 기록(G-2a, 07-22)**: 공용 순수 유틸 `src/app/nav-back.ts` — 발신 `withFrom(목적지, 현재경로)` / 수신 `backTarget(from, 정적폴백)` + `backLabel`(복귀처별 문구). 내부 라우트 허용 목록 검증으로 임의 URL 주입 차단, referrer 폴백 없음(규약 단일성 — 설계 문구의 "referrer 폴백"은 폐기), 1단계 복귀만.
  - 수신 적용: 허브(리더 슬림바)·reconcile·venues/confirm·inbox·gaps·authors. 클라 컴포넌트는 마운트 후 window 1회 시딩(?h= 패턴)으로 Suspense 요구 회피.
  - 발신 적용: 홈 카드 5종+2차 행·서재 행(현재 쿼리스트링째 from — 필터 보존)·렌즈(tasks/concepts 상세)·계보 카드 허브 링크(지도 상태 쿼리째)·status 실패 목록·status 대기열 행.
- **W2-2 운영 허브화**(C2): nav 뱃지 = status의 대기열 계산 재사용 합산(SSOT 회복), 운영 덱 완료 시 "다음 대기열" 순환.
  - **구현 기록(G-2a, 07-22)**: `loadOpsQueueCounts`(status-data에서 추출 — loadStatusData·layout·API가 공유, 계산 이중화 0) + 순수 `opsBadgeTotal`. 뱃지 = 인용 확인+분류 인박스+출처 확정(needsLlm·형식 미인식은 화면 행동이 없어 제외, /status 표에는 유지). 구 inboxPendingCount 제거.
  - 덱 순환: 순수 `nextQueueTarget`(src/ops/queue-cycle.ts, 순서=status 표) + 공용 `OpsNextQueue`(빈 상태에서만 마운트·`GET /api/ops/queue` 1회) — reconcile·inbox·venues/confirm 3덱 적용, W1-A7 정적 링크를 대체(전부 0이면 "← 운영 상태로"만).
  - /status 대기열 섹션을 최상단 승격 — 뱃지 클릭 동선의 "대기열 한눈에".
- **W2-3 지도 URL 동기화**: 최소 `?mode`부터(북마크/새로고침 시 모드 리셋 해소). 점화 중 필터 무력화(V-8)는 컨트롤 비활성 표시로.
  - **구현 기록(G-2a, 07-22)**: `?mode` 양방향 동기화 — 기존 시딩(마운트 1회) 위에 `?venue=`·`?h=`와 동형의 replaceState effect 추가(기본 geneology면 파라미터 제거·시딩 전 스킵 가드). 히스토리 오염 없음.
  - V-8: 점화(fire) 중 검색 입력·출처 셀렉트·Area 격리 칩에 opacity 0.45 + title="점화 해제 후 적용" — nodeDim이 점화 디밍을 우선하는 기존 규칙의 시각 고지일 뿐, 기능 차단·상태 변경 없음(최소 개입).
- **W2-4 venueGeom → src/graph/ 추출**(아키텍처 1-1): 실사고 이력 있는 이중 구현. **단 지도 육안 검수 1회 필요 → 행위자 지도 착수 직전에 붙여 검수 1회로 합침**(아키텍처 권고 채택).

### 보류(알고 미루는 부채 — 건전)
- papers 테이블 분해·loadGraph2 범위화: 300편 한계선 전 순수 비용.
- 20fps 상시 리페인트(V-9): 진동 질감은 취향 사안 — G-3 육안 검수에서 사용자와 함께.

## §3. G-1 컨셉 — **결정 완료(2026-07-22 사용자)**

- **전체 컨셉 = 관측소(천체 은유 전면화)**. 서비스 표기명 방향: Paper Observatory(표시명 적용, 저장소·경로명은 유지). 기존 어휘(점화·은하수·특이점·위성·혜성) 전부 유지·강화, 은유 이탈 어휘만 정돈.
- **홈 = 읽기 큐 중심 관제탑, 미니멀 지향** — "특징 키 하나" 원칙: 키=다음 볼 것(읽기 큐)+시그니처 비주얼 1개(미니맵→경량 정적 스냅숏 "오늘의 하늘"). 전체 나열 지양(상세는 허브·렌즈·상태가 담당).
- **이식 확정 4종**: 서재 오버레이(RR식)·공통 선행/후속 집계(CP식)·드래그→인라인 해설(SciSpace식)·Area 기반 추천 루프(S2식 — 단 별도 스펙). 나머지 후보는 백로그.
- **LLM 정리 노트(§7) 예약** — 대형 별도 트랙, G-2~G-4는 그 이음매를 미리 반영하며 진행.

### 입력 정리(원 감사분)

결정할 것: ① 홈의 역할(관제탑 유지·강화 방향) ② 전체 컨셉/은유·명명(Paper Wiki 재검토 — 관측소/지도/성좌/서재 후보) ③ 은유 어휘 존폐(점화·허브·은하수 — 정보디자인 감사가 "치환하면 컨셉이 죽고 두면 학습비용"으로 판정 유보한 것) ④ 벤치마킹 이식 후보 선별.

벤치마킹 핵심 입력(전체는 감사 기록 참조):
- **최고 가성비**: ResearchRabbit식 서재 오버레이(미저장=고스트+수집 버튼 — mapStatus 기존), Connected Papers식 "그래프 밖 공통 선행/후속 집계"(수확 후보 위젯화), SciSpace식 드래그→인라인 해설(qwen 최적·인프라 기존).
- **홈 보강 후보**: Readwise식 읽기 큐 상태(Inbox/Later/Shortlist)+진행률, Daily Review식 하이라이트 회고 카드, 트렌딩 카드 신호 배지.
- **추천 시스템 방향의 정답 후보**: S2 Recommendations(Area=학습 데이터, 인박스 기각=음성 신호) — §7 추천 논의와 정합.
- **이미 앞서 있는 것(과잉 벤치마킹 방지)**: 결정론 인용+확인 인박스(타 도구 전무), venue 정본화, 리더+지도 통합(시장 공백 실증), GitHub 직접 측정, 관제탑 홈.
- **하지 말 것**: 커뮤니티 토론/upvote(1인용 무의미), 전역 그래프 상시 노출(Obsidian 커뮤니티가 실패 판정), 전역 검색엔진화(방침 위반).

## §4. G-2 컨셉 기반 통일 (G-1 확정 후)

### 진입 규약 3원칙 (2026-07-22 사용자 확정 — IA의 헌법, G-3 IA 재구성으로 구현)
1. **전역 nav는 예외 없이 상시** — *(3라운드 개정, 사용자 "왜 그래프에서 nav 포맷이 바뀌나")* 몰입 예외는 **리더 하나뿐**: 지도(/graph)는 일반 페이지와 같은 전역 바(캔버스는 `calc(100vh - NAV_BAR_H)`), 리더만 슬림바 인라인 compact 탭(`slim-nav.tsx` — 세로 공간이 본문 판독에 직결되는 유일한 화면이라는 사유 명시).
2. **목적지당 정면 진입로는 nav 1곳** — 페이지 내 링크는 컨텍스트(필터·from·focus)를 운반할 때만 생존.
3. **보조 진입은 역할이 달라야 생존** — 같은 결과면 제거.

- 색 체계 재정비: 청록 과적 해소(읽기 진행 호 중립화·리더 hold 마킹 중립화·`--link`≠NLP hue)·위성 분리 — "새 색 금지" 관례와의 충돌은 CARD.neutral 전례로 정당화.
- 범례 패널(V-7): 컨트롤 창 접이식 — 외워야 하는 인코딩 목록 전부.
- 은유 어휘·빈/에러 문구 문법·클램프 2규칙(제목=1줄 ellipsis+title, 요약=2줄 클램프) 전면 적용.
- 홈 재구성(C4 미니맵 처분 포함)·graph3-client 순수 계산부 분리(아키텍처 4-1 저비용 경로).
- **구현 기록(G-2c 홈 재구성, 07-22)**: ① **읽기 큐 상태 모델** — `papers.queueState` nullable enum `'pinned'(주력)|'later'(나중에)`(null=자동, 사람 판단 컬럼 — 가드레일 ③). 마이그레이션 0028(sql+journal+snapshot 셋 다 커밋, db:migrate는 Docker 기동 후 잔무). 전환은 `PATCH /api/papers/[id]/queue-state {state}` 1개(map-status logic 동형·`{state:null}`=명시적 해제) — 홈 큐 행·서재 행이 공용 `QueueStateButtons`로 같은 API 사용(파편화 0). ② **큐 3단** = 새로 도착(mapStatus='pending_entry' — 구 도착 라운지 ArrivalRows 흡수) / 주력 / 나중에. 이어읽기(구 ContinueCard)는 큐 최상단 행으로 흡수, 행별 진행률(%)은 reading-store(localStorage) mounted 가드 결합. 정렬은 순수 `orderQueue`(createdAt 내림·id 동률 — 결정적). 큐 행에 §7 "정리 노트 있음" 뱃지 슬롯 주석 예약(미구현). ③ **오늘의 하늘**(C4 처방) — `GET /api/sky`: papers 컬럼 투영(id·발표월·isMilestone·createdAt)+Area hue 조인 1개, loadGraph2 미호출(구 미니맵의 /api/graph 전량 로드 제거). 순수 `skyLayout`(src/graph/sky.ts): x=시간 선형(무날짜=왼쪽 미상 여백)·y=FNV-1a id 해시 결정적 jitter·isNew=최근 2주. 렌더=정적 캔버스 1회(색=분야 hue·이정표=금 테두리·신규=글로우), 애니메이션 없음, 클릭=/graph(from 부착), 문구 "오늘의 하늘 — 논문 N편 · 이번 주 +M". ④ **배치** — 1차 화면: ⌘K 힌트 1줄(기존 palette:open 이벤트 재사용)+읽기 큐+오늘의 하늘. 2차 행(접이식 1개)에 다음 읽기·회고(구 재방문 카드 → 날짜 시드 1건 인용문)·Area 그리드·출처 이동·변경 소식·수집 후보·최근·인박스 수납 — 강등이지 삭제 아님(데이터 파이프 유지). 위젯 총수 9→3(큐·하늘·2차 접이식). TDD 15건 추가, 894 테스트.
- **구현 기록(G-2d 벤치마킹 이식 3종, 07-22)**: ① **서재 오버레이(RR식)** — 실측 결과 참고문헌은 4상태(in_corpus/collectable/info_only/local_only). 참고문헌 탭·인용 팝오버에서 미보유(수집 가능)=고스트(저채도+점선 테두리 — 지도 스텁 윤곽원의 목록 번역), 로컬만(local_only)=회색 표기, 보유=일반. 기존 CollectButton 재사용·신규 API 0·지도/범례 무변경. ② **공통 선행/후속 집계(CP식)** — 순수 `aggregateCommonRefs`(src/insights/common-refs.ts, TDD 7건): 서재 밖 문헌을 제목 지문(normalizeFingerprint 재사용) 그룹핑, N≥3 + citedBy 근거 동봉. 선행=paperReferences·후속=paperReception **동형 집계 둘 다 구현**(reception에 citingS2Id/citingTitle 실재 — 단 논문당 샘플이라 밀도 낮아 /gaps에서 후속 섹션은 결과 있을 때만 렌더). /gaps에 "공통 선행 문헌" 섹션(기존 gaps 표 문법·"내 서재 N편" 근거 수치·CollectButton), 요청 시 계산·캐시 없음(가드레일 ④). 기존 citationGaps(식별자 키)와의 차이는 지문 합산+문턱+근거. ③ **드래그→인라인 해설(SciSpace식)** — LlmTask "explain"(기본 ollama)·src/qa/explain-selection.ts(한국어 강제·문맥 밖 추측 금지)·POST /api/papers/[id]/explain(ask 동형). 선택 툴바 [❓해설] 원클릭: 캡처된 textmap flat ±600자 문맥, 응답=기존 AI draft 카드, 저장=highlight_answers(question="[해설]"). 유사 논문 검색은 이음매 주석만. 906 테스트. (4번째 이식 Area 추천 루프는 별도 스펙.)
- **구현 기록(G-2b, 07-22)**: ① 표시명 Paper Observatory — 화면 노출 문자열은 layout.tsx metadata 1곳뿐(전수 grep — nav 로고·홈 h1 부재, UA/저장소명 유지). ② 색: `--hold` 신설(리더 보유 마킹 청록→회청), NLP·LLM hue #5b8cff→#6f9dff(--link 충돌 해소, view3·my-areas·evolution 3곳 동기화 — 시드 upsert라 재부팅 시 DB 반영), SigChip 충족=중립 밝음(금 방향 채널 분리), 스텁 +수집 글자 --ok, upload-form --err. ③ 범례 LegendPanel(details 기본 접힘·모드 분기·견본=렌더 상수 참조, 스텁은 실측상 점선 아닌 윤곽원으로 표기). ④ clampInline 공용 승격(ui.tsx — venue-card·tasks/[slug]·gaps 적용), 빈 상태 2형(대기열형 "— 모두 처리했습니다" 3덱 / 축적형 "아직 …" 정렬 10곳), 로딩 문구는 이미 "불러오는 중…" 단일형. traceOn 호·위성 외곽선은 G-3 육안 검수로 이월.

## §5. G-3 디테일 고도화 (육안 검수 병행)
검수 필요 판정 목록: 위성-노드 동색 혼동 실재(1.5px), Task 라벨 겹침·L2 점화 과밀, 신호 칩 off 소음, 진동 주기 하향 질감, 내 흔적 호 대체색 명도 대비. + 모션 인벤토리 기반 안무 다듬기.

**1라운드 결과(07-22 사용자 검수·`1260caa`)**: 지각 판정 5건 중 4건(위성·신호칩·진동·진행 호) **"괜찮음" 확정 — 종결**. 수리 3+2건: ① 점화 라벨 겹침 → 4방향 위치 폴백(아래→위→우→좌, 전부 막히면 숨김·링 여운 유지, 선택 노드 아래 고정) ② 출처 라벨 노드 위 층(post-frame) 이동 ③ "학회 N" → "· N편" 단위 명시(레인+셀렉트) ④ 호버 팝업 중복 — 내장 nodeLabel 툴팁 억제, 호버 티커 일원화 ⑤ (①의 v1 즉시 숨김은 사용자 피드백으로 v2 폴백 방식 교체). 잔여 다음 처방 예약: 초밀집 시 폰트 축소·리더선.

**2라운드(G-3 IA 전면 재구성 — 07-22 사용자 확정·구현, 브랜치 `feat/g3-ia-restructure`)**: 진입 규약 3원칙(§4)을 헌법으로 IA 전면 정리. 커밋 B·C+D·E·F·G 5개 + 본 기록.
- **B 용어(영어 Base + 한국어 부가, 단일 원천)**: `src/app/terms.ts`(TERM 18키 — 확정 16 + paper·venueConfirm 추가) + `t`(en)/`tFull`("En(한글)"). 적용: nav 탭·페이지 h1 10곳(tFull)·백링크(nav-back `backLabel` — "← Library")·읽기 큐 섹션명(New/Pinned/Later)·큐 버튼([Pinned]/[Later])·⌘K pages 라벨(한국어 명은 keywords로 이동해 검색 유지). 본문 설명문·안내문은 한국어 유지, S2 공식 신호 용어는 기존 영어, 지도 모드명(계보·군집·행위자·개념·출처)은 지도 안 콘텐츠 어휘(은유·컨셉 자산)라 유지.
- **C nav 5칸 + ⌘K**: Home·Library·Graph·Explore·Inbox(뱃지 유지) + 우측 ⌘K. 탭 목록은 `nav-tabs.ts` export(슬림 변형과 단일 원천). Explore 클릭 목적지=/tasks(Fields 기본 탭), /tasks·/concepts·/venues·/authors 어디서든 active. **2026-10-20 갱신**: 우측 ⌘K 버튼 자리는 운영 상태 점(→ `/status`, 홈 경보 줄과 같은 판단 — ⌘K/Ctrl+K 단축키는 그대로) · Explore 목적지 `/concepts` · 렌즈 줄 7칸(첫 칸 앵커 `/anchors`, 앵커 화면에서도 Explore active) — 정본은 홈 비율 스펙 §2 "앱 공통 — 내비 유틸리티" 행.
- **D 슬림 nav 상시(비대칭 해소)**: `slim-nav.tsx` 인라인 탭 — 지도 헤더 행(5칸·활성 Graph 탭이 구 `<strong>지도</strong>` 제목 겸임)·리더 슬림바(compact: Home·Library·Graph 3칸, ⌘K 필수 포함). 기존 행 안 백링크 옆 — 별도 줄·높이 추가 없음.
- **E Explore 렌즈 허브**: 라우트 이동 없이 4렌즈 페이지 상단 공용 `LensTabs`(Fields|Concepts|Venues|Authors — TERM 소비·현재 탭 강조·인접 전환). /authors가 정면 거처 획득.
- **F 중복 진입 정리(규약 2)**: 서재 "저자 →"·"빈틈 →" 제거(정면=Explore·Status), "지도 →"는 venueParam 있을 때만 "이 출처를 지도에서 →"(필터째 운반 — 컨텍스트 생존의 모범, 주석 명시). 홈 ⌘K 힌트 줄 제거. **gaps 정면 거처=/status**: 대기열 섹션에 "Citation Gaps — 수집 후보 N" 행(+/gaps 딥링크, StatusQueue.gaps). 비용 판단: citationGaps는 paper_references 전량 집계라 nav 뱃지 계산(loadOpsQueueCounts — layout 매 요청)엔 미포함, /status 방문 시에만 계산·뱃지 총량 불변.
- **G 홈 장면형(박스 폐지)**: ① 상태 한 줄("논문 N편 · 이번 주 +M · 대기열 N" — 대기열은 nav 뱃지와 같은 SSOT 함수, 0 항목 생략) ② Reading Queue — 카드 껍데기 없이 타이포 위계(섹션명 11px 대문자 muted → 행 15px)·행 hover에만 옅은 배경(.rq-row) ③ 관측 일지(Log) — 박스 없는 텍스트 행: 다음 읽기 1편(근거 "서재 인용 N · 세계 X" — 구 NextReadCard 흡수)·회고 1건(구 RevisitBlock 흡수)·소식 N건(→/status)·분류 제안 N건(→/inbox), **없는 행 미렌더**·전 행 부재 시 섹션 미렌더. **배경 별밭** `sky-field.tsx`: /api/sky 그대로 재사용, fixed full-bleed 정적 캔버스 1장(클릭 무효 pointer-events:none·저채도 alpha·상단 비니엣으로 텍스트 대비·애니메이션 없음) — 오늘의 하늘 위젯 제거(위젯→질감 승격). 더보기 접이식(분야 그리드·출처 이동·수집 후보 Top3·최근 추가·인박스 잔량) 제거 — 소비처 사라진 venue-shift 파이프(insights/venue-shift.ts·카드·테스트) 삭제, next-read·paper-events 등 재사용 모듈은 관측 일지가 소비. 도착 라운지(pending_entry)의 읽기 큐 New 단 흡수는 기존 그대로 확인.
- 검증: 테스트 907(terms 2·nav-tabs 3·status gaps 1 추가, venue-shift 5 삭제)·tsc 클린·SSR 스모크 통과(홈 상태줄/Reading Queue/관측 일지·nav 5칸·렌즈 탭·Citation Gaps 행·지도 헤더 탭·리더 compact 탭+⌘K).

## §6. G-4 확장 이음매 (구현 없이 구조만)
- **행위자 지도**: 선행 데이터 실사(authors.s2AuthorId 커버리지·affiliation 실값·paperAuthors FK onDelete) → 별도 로더(loadActorGraph)+G2Link "coauthor" 예약. loadGraph2 비대화 금지. fireEdges 단일 지점 유지가 이미 올바른 이음매.
- **위키 2.0**: /wiki 봉인(W1)+개념 승격 분리(src/graph/concepts.ts)만 선행. wikiPages.content 재활용 금지(구 컨셉 산출물).
- **추천**: 신규 문법 발명 금지 — classifyInbox 문법(제안 큐+사람 승인) 재사용. 이정표 철거의 교훈과 정확히 일치.
- **공유**: 스키마 userId 살포 금지. v1="읽기 전용 초대"로 스펙 고정하면 스키마 무변경 성립. **Auth가 Tunnel보다 반드시 먼저**(무인증 DELETE API 공개 사고 경로) — 이 순서 제약을 ROADMAP에 명문화.

## §7. LLM 정리 노트 (예약 — G 후반 대형 트랙, 사용자 지시 2026-07-22)

사용자 요구 원형: 논문마다 PDF 원문 기반의 구조화 정리 — 연구 배경·동기 / 기존 접근법 한계 / 핵심 문제(최대 3) / 프레임워크(md) / 핵심 원리 3 / 주요 구성요소(가능하면 코드 기반) / 전체 프로세스 흐름도 / 실험 결과·성능·비용 / 기존 방법 비교·ablation / 실제 use case / 한계점. **모든 항목에 PDF 근거 위치를 표시**(사용자가 할루시네이션을 직접 판정) — 자연스럽게 읽히되 원문과 비교 확인 가능하게. 나아가 추출 정보로 Area/Task 분류 고도화, LLM·사용자 양쪽의 정보 접근성(LLM 위키 계승).

설계 원칙(지금부터 이음매 반영):
- **근거 앵커 = 기존 자산 재사용**: textmap(오프셋↔rect)·하이라이트 % rects 좌표계. 근거 스팬은 원문 실존 문자열 검증 필수(Elicit 검증 연구의 교훈: 결측 날조 방지 — "미보고" 선택지 강제).
- **실행 경로**: 클라우드 루틴 부적합(로컬 DB 접근 불가 — 기확정). 무거운 생성=로컬 headless `claude -p`(구독 포함·API 결제 0), 트리거 2종 — 기간(작업 스케줄러, register-task.ps1 패턴)·이벤트(파이프라인이 needsSummary 큐 적립→child process 실행). 가벼운 항목·재검증=Ollama.
- **파편화 방지**: 정리 노트는 "재계산 가능하지만 비싼 산출물"로 가드레일 ④의 명문화된 예외(attentionCross 전례) — 원문·근거 스팬·생성 모델·버전을 함께 저장, 원문 변경 시 무효화. 허브 탭 1자리(기존 탭 문법), 신규 UI 문법 발명 금지.
- D-2c(위키 2.0 "페이지=뷰")는 이 트랙에 흡수 — 별도 위키 부활 없음.

### G-3 3라운드(07-22~23 사용자 검수 — nav 일관성·홈 체감)
사용자 지적 4건: ① 그래프 nav 포맷 상이 → **지도=전역 바 통일**(§4 원칙1 개정), 슬림 변형은 리더 전용으로 축소(compact prop 제거) ② Inbox "← Home" 잔존 → **백링크 dedup 전면화**(운영면 전수 — backLinkRedundant+NAV_TABS) ③ 일지 체감 부족·공간 과다 → **홈 2단(3fr/2fr)**: "관측 일지" 명칭 폐지, Next Read 추천 블록(좌보더 액센트)+회고 인용 블록(blockquote) 승격, 하단 신호 한 줄(소식·제안 — 있을 때만), 큐 행 메타 강화(1저자·연도·정본 출처·하이라이트 N — inArray 투영) ④ 도착 라운지 가시성 → **New 단 상시 렌더**(0건이면 빈 문구 — "없는 행 미렌더" 규칙의 예외로 명문화: 존재를 알려야 하는 단은 비어도 보인다).

## §8. 진행 기록
- 2026-07-22: 감사 5건 완료·본 문서 작성. W1 착수.
- 2026-07-22: **G-2 전체 완료** — G-2b(`9455853` 관측소 컨셉)·G-2c(`bf86c29` 홈 재구성·0028)·G-2d(`b5cabbe` 이식 3종). 병합 후 master 906/906. G-4 이음매는 ROADMAP에 명문화. **남은 것: G-3 육안 검수(§5 — 사용자 세션)·§7 정리 노트(대형 트랙)·마이그레이션 0027+0028 적용.**
- 2026-07-22: **G-2a(W2 구조 3종) 완료·master 병합(`9784723`)** — ?from= 백링크(수신 6·발신 11)·nav 뱃지 3덱 합산(SSOT)·?mode 동기화+점화 중 필터 고지. 879 테스트. audit-findings.md도 이 병합에 포함됨(스펙 참조 문서).
- 2026-07-22: **G-3 2라운드(IA 전면 재구성) 구현 — `feat/g3-ia-restructure`**: 진입 규약 3원칙 §4 명문화 + 용어 단일 원천(terms.ts)·nav 5칸+슬림 인라인 탭·Explore 렌즈 허브·중복 진입 정리(gaps→/status)·홈 장면형(별밭 배경·관측 일지). 907 테스트. 상세는 §5 2라운드 기록.
- 2026-07-22: **W1 완료·master 병합(`e13f773`)** — 26항목 + 리뷰 후속 2건(centerFirstMatch 레인 해제 누락, AttachPdf 구제 UI 허브 이설). 866 테스트·tsc 클린. **잔무: Docker 기동 후 `npm run db:migrate` 1회(0027)** — 코드가 intent를 더 읽지 않아 그 전에도 실질 무영향.
