# Paper Wiki 감사 — 렌즈별 발견 46건

> **역사 문서(2026-07-22 시점, 인용 파일 다수 삭제됨)** — 현행 대장은 `docs/ARCHITECTURE.md` §4다.

> 6개 전문 렌즈 병렬 감사 + 적대적 검증(invalid 0). 각 발견: 문제·근거·개선안·심각도/노력.


## 디자인 (8건)

### 1. 운영 3덱(인용 확인·출처 확정·인박스)의 액션 버튼이 제각각 — 그중 인용 확인은 아예 무스타일 브라우저 기본 버튼  `high/medium`
- **문제**: 승인/거절 같은 동일 의미의 액션 버튼이 페이지마다 다른 스타일 시스템으로 그려진다. reconcile/page.tsx의 승인·거절·load·nominal 버튼(140~141·179~185행)은 style 속성이 전혀 없어 다크 테마 위에 밝은 회색 OS 기본 버튼으로 튄다 — 이 페이지 하나만 라이트 잔재. 반면 inbox는 btn('approve'|'reject')(초록/회색), venues/confirm은 btn(disabled)(surface), run-controls는 btn(active)(teal), collect-button은 자체 초록, retry-button은 무스타일에 가깝다. 최소 5종의 지역 버튼 정의가 공존.
- **근거**: reconcile/page.tsx(무스타일 <button>승인</button> 등 4개)·inbox/inbox-client.tsx(btn 44행)·venues/confirm/page.tsx(btn 23행)·status/run-controls.tsx(btn 46행)·collect-button.tsx — 같은 '승인/거절/확정' 계열인데 색·테두리·크기가 전부 다름
- **개선**: card-shell.tsx 옆에 Button 프리미티브를 하나 추가(variant: primary/approve/reject/ghost, 다크 토큰 기반). 최소한 reconcile의 무스타일 4개 버튼을 즉시 교체(라이트 버튼이 다크 위에 뜨는 명백한 결함). 이후 inbox·venues/confirm·run-controls의 지역 btn()을 이 공통으로 흡수. 승인=--ok 계열, 거절/취소=ghost로 의미색을 앱 전체에서 하나로.

### 2. 페이지 제목(H1)이 브라우저 기본 크기(~32px)와 17px로 갈라져 화면마다 헤더 무게가 다름  `medium/medium`
- **문제**: 목록·렌즈 페이지(library·tasks·venues·concepts·status·gaps·authors)는 h1에 fontSize를 안 줘 브라우저 기본 ~2em(약 32px)로 큼직하게 나오는데, 상세 페이지(tasks/[slug]·concepts/[slug])는 fontSize:17로 작다. reconcile·venues/confirm은 기본 h1에 영문 병기 span만 덧댄다. globals.css에도 h1/h2 기본 규칙이 없어 순전히 UA 기본에 의존 — 페이지를 넘나들면 타이틀 크기가 튄다.
- **근거**: grep 결과: library/tasks/venues/concepts/status = <h1 style={{marginBottom:4}}>(크기 미지정) vs tasks/[slug]·concepts/[slug] = fontSize:17. 같은 위계의 최상위 제목이 32px와 17px로 공존
- **개선**: PageHeader 공용 컴포넌트(제목 20~22px·선택적 영문 gloss·우측 카운트·선택적 백링크)를 하나 만들어 모든 최상위 페이지에 적용. globals.css에 h1/h2 기본 크기·마진을 토큰으로 명시해 UA 기본 의존 제거. 데이터가 얇으니 큰 32px 제목은 과하다 — 20px 안팎으로 통일 권장.

### 3. 운영 3덱이 CardShell을 안 쓰고 각자 카드를 손으로 다시 그림 — '최근 통일'의 사각지대  `medium/medium`
- **문제**: 계보·출처 카드를 CardShell/CardSection/CardRow로 통일했지만, 정작 카드형 UI가 핵심인 운영 흐름(reconcile IdentityCard·NatureCard, venues/confirm ConfirmCard, inbox Card)은 전부 <article border:1px solid var(--border) borderRadius:8 padding:0.8rem>를 개별 하드코딩한다. padding도 reconcile 0.8rem·inbox 0.7rem 0.8rem으로 미세하게 어긋나고, 섹션 구분선·라벨(11px 대문자) 규약도 재현 안 됨. CardShell이 만든 시각 언어가 그래프 안에만 갇혀 있다.
- **근거**: card-shell.tsx의 CardSection(상단 구분선+대문자 라벨) 규약 vs reconcile IdentityCard(87행)·NatureCard(153행)·venues/confirm ConfirmCard(85행)·inbox Card(16행) 모두 자체 article. 세 곳 padding 값도 불일치
- **개선**: CardShell 계열에서 사이드패널 전용 부분(absolute·전체 높이)을 뺀 인라인 카드 프리미티브(Card·CardSection·SectionLabel)를 분리해 export. reconcile·venues/confirm·inbox의 손그림 article을 이 공통으로 교체. 섹션 라벨(11px·600·대문자)·구분선·padding을 한 소스로.

### 4. 목록/행 패턴이 4가지 방언 — 서재 행·렌즈 행·표(gaps/authors)·venue 행이 서로 다른 문법  `medium/large`
- **문제**: 같은 '논문/항목 나열'인데 관용구가 넷이다. ①서재: borderLeft 2px Area색 + borderBottom + 3줄(제목/메타/요약). ②tasks/[slug] 내 논문: borderBottom만, 색 스트립 없음(같은 논문 행인데 서재와 다르게 보임). ③venues: flex 고정폭 컬럼(약칭/유형/편수/하중/보기). ④gaps·authors: 진짜 <table>. 좁은 화면에서 특히 표(gaps 5열·authors 5열)는 무너지기 쉽고, 나머지 렌즈의 반응형 flexWrap 처리와 톤이 안 맞는다.
- **근거**: library/page.tsx 행(200행 borderLeft+borderBottom) vs tasks/[slug]/page.tsx 행(102행 borderBottom만) vs venues/page.tsx flex 컬럼(41행) vs gaps/page.tsx·authors/page.tsx <table>
- **개선**: '논문 행' 하나(제목·연도·피인용·선택적 Area 스트립)를 공용 컴포넌트로 뽑아 서재·tasks/[slug]·status 실패목록·inbox가 공유. gaps·authors의 <table>은 데이터가 수십 행 수준이므로 동일한 행 컴포넌트(라벨=값 형태)로 바꿔 좁은 화면 붕괴와 이질감을 함께 해소.

### 5. 로딩·빈·에러 상태가 화면마다 임시 <p> — 문구도 표현도 제각각  `medium/small`
- **문제**: 클라이언트 페치 페이지(reconcile·venues/confirm)의 로딩은 그냥 '불러오는 중…' 텍스트, 에러는 '목록을 불러오지 못했습니다' <p>로 재시도 버튼도 없다. 빈 상태 문구는 '없음 — 모두 처리했습니다'(Deck)·'대기 중인 확인이 없습니다'(reconcile)·'처리할 항목이 없습니다. 깨끗합니다'(inbox)·'확정 대기 중인 출처가 없습니다'(venues/confirm)로 다 다르게 쓰였다. 스켈레톤이나 공용 EmptyState가 없어, 데이터가 얇아 자주 마주치는 '빈 화면'이 매번 다른 인상을 준다.
- **근거**: reconcile/page.tsx 272행('불러오는 중…')·271행(에러 <p>, 재시도 없음), venues/confirm/page.tsx 226행 동일 패턴, inbox 421행·reconcile 227행·273행 빈 문구가 서로 다른 표현
- **개선**: EmptyState(아이콘/문구 통일)·Loading(간단 스켈레톤 or 스피너)·ErrorState(재시도 버튼 포함) 3종 공용 컴포넌트를 만들어 reconcile·venues/confirm·inbox·status에 적용. 특히 에러에 재시도 버튼을 붙여 새로고침 강요를 없앤다. 빈 상태 문구를 '모두 처리했습니다' 톤으로 하나로 정렬.

### 6. 백링크 라벨·유무가 페이지마다 달라 '돌아갈 곳'이 예측 불가 — 게다가 '라이브러리'와 nav '서재'가 다른 이름  `low/small`
- **문제**: 메모리 사이트 지도가 지적한 대로 백링크가 흩어져 있는데, 표현까지 제각각이다. gaps·authors·reconcile은 '← 라이브러리', 그런데 글로벌 nav의 같은 목적지는 '서재'라 이름이 갈린다. venues/confirm은 '← 상태', inbox는 '← 홈', tasks/[slug]은 '← 분야'. 어떤 페이지는 백링크가 큰 h1 위 작은 <p>로, 어떤 곳은 없다. 링크 색(--link)만 공유할 뿐 위치·문구·아이콘 규약이 없다.
- **근거**: gaps/page.tsx 13행·authors/page.tsx 50행·reconcile/page.tsx 268행='← 라이브러리'(nav는 '서재'), venues/confirm 222행='← 상태', inbox 413행='← 홈', tasks/[slug] 31행='← 분야'
- **개선**: PageHeader에 백링크 슬롯을 넣어 위치·크기·아이콘(←)을 통일하고, '라이브러리'를 nav와 같은 '서재'로 용어 정렬. 1인 사용자가 진입 경로별로 헷갈리지 않도록, 최소한 렌즈·운영 페이지의 백링크 문구를 nav 라벨과 1:1 일치시킨다.

### 7. 인용 확인·인박스에서 승인/거절의 '되돌리기'가 없어 낙관적 삭제가 위험 — 특히 거절이 실간선 파괴  `medium/medium`
- **문제**: reconcile·venues/confirm·inbox 모두 판단 즉시 로컬에서 항목을 지우고(remove) 백그라운드 POST한다. 실수로 '거절'을 눌러도 그 자리에서 사라지고 되돌릴 UI가 없다. 코드 주석 스스로 '거절이 실존 간선을 파괴하는 함정'을 인지하면서도(reconcile 148~150행) 실행취소·확인 토스트가 없다. 데이터가 얇아 한 건의 오조작 비중이 크다.
- **근거**: reconcile/page.tsx remove()(243행)·decide()(245행) 즉시 삭제 후 POST, inbox onDone 즉시 filter, venues/confirm remove(204행) 동일 — 어디에도 undo/토스트 없음
- **개선**: 판단 후 하단에 3~5초짜리 '실행취소' 토스트(스낵바)를 띄워 그 시간 안엔 POST를 지연·취소 가능하게. 최소한 파괴적 '거절'에는 인라인 확인(venues/confirm의 ConfirmStep처럼)이나 취소 링크를 붙인다. 공용 Toast 컴포넌트 하나로 세 덱이 공유.

### 8. 클릭 가능 여부의 시각 신호가 약함 — 카드 행·큐 카드가 링크인지 지표인지 구분이 미묘  `low/small`
- **문제**: status 대기열 카드는 href 있으면 링크색+화살표, 없으면 muted라는 규칙을 코드로 지키지만(status 144~158행), 그래프 밖 카드/행 전반엔 hover 상태 변화(배경·테두리 강조)가 거의 없다. 서재 행·tasks 행·venue 행은 통째로 Link/클릭인데 마우스오버 피드백이 커서(pointer)뿐이라, 어디까지가 한 클릭 타깃인지 순간 판단이 어렵다. CardRow는 cursor만 바꾸고 배경 강조가 없다.
- **근거**: library/page.tsx article(200행)·tasks/[slug] article(102행)·venues 행(41행) 모두 hover 배경/테두리 변화 없음. card-shell CardRow(64행)도 cursor만 토글
- **개선**: 클릭 가능한 행·카드에 공통 hover 규칙(배경 var(--surface) 살짝 밝게 or 좌측 스트립 강조)을 CSS로 부여. 인라인 스타일로는 hover가 안 되니 globals.css에 .row-clickable 같은 유틸 클래스를 한 벌 두고 목록 컴포넌트가 공유. 지표(비클릭)와 액션(클릭)을 hover 유무로 명확히 가른다.


## UX·사용성 (8건)

### 1. 리더의 '← 서재' 백링크가 진입 경로와 무관하게 항상 /library로만 돌아간다  `high/small`
- **문제**: 논문 허브/리더(papers/[id])는 nav를 숨기고(nav.tsx:33) 유일한 상위 이동이 ReaderSplit 슬림바의 하드코딩된 '← 서재'(<a href="/library">, reader-shell.tsx:142)다. 그런데 이 화면으로 오는 경로는 4가지 이상 — 지도 노드 카드 '허브 열기'(lineage-card.tsx:345), 분야/개념 렌즈, ⌘K, 홈 최근추가·이어읽기다. 지도에서 노드를 파고들어 허브를 연 사용자가 '← 서재'를 누르면 방금 탐색하던 지도 좌표를 통째로 잃고 서재 목록으로 튕긴다. 지도는 전체화면 캔버스라 브라우저 뒤로가기도 스크롤·포커스·팝오버 상태가 복원된다는 보장이 없어, 사실상 탐색 맥락이 끊긴다.
- **근거**: reader-shell.tsx:142(하드코딩 /library), lineage-card.tsx:345('허브 열기'는 의도적 하드 네비게이션 <a>), nav.tsx:33(리더에서 nav 숨김). 지도→노드→허브가 '같은 목적지 여러 경로'의 핵심 축인데 되돌아갈 곳이 한 곳으로 못박힘.
- **개선**: 허브의 슬림바 백링크를 진입 출처에 반응시킨다. '허브 열기' 링크에 ?from=graph(및 focus 좌표)를 실어 보내고, 슬림바가 from을 읽어 '← 지도로'처럼 라벨/목적지를 바꾸게 한다(from 없으면 현행 /library 폴백). 데이터가 얇으니 document.referrer 폴백만으로도 대부분 커버된다. '지도에서 점화 →'가 이미 우측에 있으니, 좌측을 '왔던 곳으로'로 대칭 배치하면 인지 부하 없이 왕복이 닫힌다.

### 2. 운영 3화면(/status·/reconcile·/gaps)이 홈 하단 접힌 <details> 안에만 있어 '운영자 역할'로의 진입이 사실상 숨겨져 있다  `high/medium`
- **문제**: 1인 사용자가 '읽기'에서 '운영(갱신·정리)'으로 역할을 바꾸려면 운영 상태·인용 확인·빈틈으로 가야 하는데, 이들은 nav에 없고(nav.tsx:11-19) 홈의 SecondaryRow가 기본 접힌 native <details>다(secondary-row.tsx:20 — 기본 접힘). 즉 홈에 와서 '더하고 정리하기'를 펼치기 전엔 존재 자체가 안 보인다. /status는 홈 하단 링크와 ⌘K로만, /venues/confirm은 오직 /status 안에서만(venues/confirm/page.tsx:222 '← 상태'가 유일 백링크) 도달한다. 처리 실패·인박스 잔량 같은 '지금 손봐야 할' 신호가 접힌 서랍 뒤에 있어, 운영 역할로의 전환이 우연에 의존한다.
- **근거**: secondary-row.tsx(details 기본 접힘, /gaps·/inbox·/reconcile·/status 링크가 전부 이 안), nav.tsx(운영 화면 nav 부재), venues/confirm/page.tsx:222(진입점 /status 하나뿐), palette route.ts:140-141(⌘K엔 등록되나 이름을 알아야 검색됨).
- **개선**: 홈에 얇은 '운영 배너/스트립'을 상시 노출한다 — 처리 실패 N·인박스 N·확정 대기 N을 한 줄 칩으로 보이고 0이면 회색으로 접는다(이미 status/page.tsx가 계산하는 수치 재사용). 접힌 서랍은 유지하되, '조치가 필요한 수치가 0보다 클 때만' 서랍을 자동 펼치거나 배지를 상단으로 끌어올려 역할 전환의 트리거를 데이터가 만들게 한다. 신규 화면 없이 홈 위젯 배치만 조정.

### 3. 빈 상태·첫 사용 경험이 목록 페이지의 한 줄 안내뿐 — 홈은 얇은 데이터에서 빈 위젯 격자만 보인다  `medium/medium`
- **문제**: 논문 0편일 때 서재는 'PDF를 업로드해 보세요' 한 줄뿐이고(library/page.tsx:181), 첫 진입점인 홈(관제탑)은 빈 상태 대응이 위젯별로 흩어져 각 카드가 '스스로 숨거나' 비게 설계돼(page.tsx 주석: NextRead·ArrivalCard가 조건부), 신규 사용자는 홈에서 대부분 빈 격자(이어읽기 없음·재방문 없음·미니맵 빈 캔버스·Area 없음)를 마주한다. 첫 화면인데 '무엇부터 하라'는 단일 안내가 없다. 지도(graph)·분야·개념·출처 렌즈도 데이터가 임계(개념은 2편+, palette route.ts:40)에 못 미치면 조용히 비는데, '아직 없음'과 '기능 없음/고장'을 구분해줄 문구가 약하다.
- **근거**: library/page.tsx:181('아직 논문이 없습니다'), page.tsx:23-68(홈 위젯들이 개별 조건부 렌더·전역 빈 상태 없음), palette route.ts:40(개념 2편+ 임계 — 그 아래는 렌즈에서 사라짐). status/page.tsx:170은 실패 0건도 '없음'을 명시해 좋은 대조군이 됨.
- **개선**: 홈에 '서재가 비었을 때/얇을 때' 단일 온보딩 카드를 최상단에 추가한다 — 'PDF 올리기 → 자동 처리(운영 상태에서 진행 확인) → 지도에서 관계 보기' 3스텝으로 첫 여정을 못박고, 논문 수가 임계를 넘으면 사라지게 한다. 렌즈/지도의 빈 상태도 status의 '없음 명시' 패턴을 이식해 '데이터가 쌓이면 여기 나타납니다(현재 N/2편)'처럼 임계와 현재값을 보여줘 고장과 구분한다.

### 4. 운영 화면들의 백링크가 특정 한 곳으로 고정돼, 지표 확인 후 원래 흐름으로 못 돌아온다  `medium/medium`
- **문제**: MEMORY 사이트지도대로 /reconcile·/gaps·/authors는 '← 라이브러리'로, /venues/confirm은 '← 상태'로 백링크가 한 곳에 고정된다(venues/confirm/page.tsx:222, reconcile/gaps/authors 동일 패턴). 문제는 이 화면들이 여러 곳에서 열린다는 점이다 — /reconcile은 홈 SecondaryRow·/library nav·/status 대기열 모두에서(secondary-row.tsx:117, library/page.tsx:172, status/page.tsx:91) 진입하는데, 어디서 왔든 '← 라이브러리'로만 나간다. /status에서 대기열을 점검하다 인용 확인을 처리하고 나면 상태로 못 돌아오고 서재로 튕겨, 남은 대기열 순회가 끊긴다.
- **근거**: status/page.tsx:90-96(대기열이 /reconcile·/inbox·/venues/confirm로 분기), reconcile/venues·confirm 백링크 고정. venue confirm만 '← 상태'라 유독 status 흐름에 묶이고 나머지는 status로 못 돌아옴 — 백링크 규칙이 화면마다 제각각이라 예측도 안 됨.
- **개선**: 운영 화면의 백링크도 ?from= 또는 referrer 기반으로 '왔던 곳'을 우선하고, /status를 운영 작업들의 공통 허브로 세운다 — status 대기열 카드가 이미 목적지별로 나뉘어 있으니(status/page.tsx:140), 각 대기열 화면에서 처리 완료 시 '상태로 돌아가 다음 대기열'로 유도하면 운영 세션이 하나의 루프로 닫힌다. 최소안: 최소한 백링크 라벨/목적지를 화면 간 통일(전부 referrer 우선 → 폴백 1개).

### 5. 실수 복구 수단 부재 — 인용 확인·출처 확정이 낙관적 즉시 반영이라 오판을 되돌릴 UI가 없다  `medium/medium`
- **문제**: 출처 확정은 카드에서 고르면 remove()로 즉시 목록에서 사라지고 POST가 뒤따르며(venues/confirm/page.tsx:204,210 — '낙관적, 리로드 없이 다음 건'), 실패해도 조용히 무시된다(catch(()=>{})). '지도 즉시 반영'까지 되는데(assignVenueByUser) 잘못 확정한 걸 그 화면에서 취소/재편집할 경로가 없다 — 되돌리려면 허브로 들어가 VenueConnect를 다시 찾아야 한다. 인용 확인(reconcile)도 승인/기각이 pending 목록에서 즉시 제거되는 동형 구조라, 빠르게 넘기다 오판하면 방금 처리한 항목이 화면에서 사라져 무엇을 잘못했는지조차 추적이 어렵다. 카드 덱은 '한 건 크게, 확정 즉시 다음'(DeckView) 설계라 속도가 빠른 만큼 오확정 위험도 높다.
- **근거**: venues/confirm/page.tsx:204(remove 낙관적 제거)·210-216(assign 후 실패 무시), reconcile/page.tsx(승인·기각 후 pending 제거 동형). 출처 확정은 약한 '토큰 일치' 제안도 원클릭 대상이라(venues/confirm/page.tsx:104-119) 오확정 여지가 구조적으로 있음.
- **개선**: 확정/판정 직후 '방금 처리: ○○ · 되돌리기' 인라인 토스트/행을 덱 상단에 3~5초 남긴다(마지막 1건만이라도). 되돌리기는 방금 POST를 역연산(venueId=null 재할당 또는 status=pending 복원)하고 카드를 덱에 재삽입. 데이터가 얇으니 '최근 확정 N건' 미니 로그를 status 대기열 옆에 두어 사후 교정 경로도 연다. POST 실패의 조용한 무시(catch 빈 블록)는 최소한 실패 배지로 노출한다.

### 6. 허브 페이지에 문서 정체성은 있으나 '어느 서재 맥락(분야/출처)에서 왔는지' 앵커가 없다  `medium/small`
- **문제**: 허브 슬림바는 제목만 앵커로 남기고(reader-shell.tsx:145), 좌측은 무조건 '← 서재'다. 서재는 Area 칩·출처 셀렉트로 필터된 상태에서 논문을 클릭해 들어오는데(library/page.tsx:180 필터 → 199 논문 링크), 허브에서 '← 서재'로 나가면 필터가 초기화된 전체 목록으로 돌아간다(링크에 필터 파라미터 미전달). 'ML-분야만 보다가 한 편 읽고 돌아왔더니 전체 목록' — 좁혀둔 작업 맥락이 매번 리셋된다. 허브 안 Task/개념 칩은 렌즈로 나가는 링크(papers/[id]/page.tsx:191,213)라 있지만, 방금 보던 '필터된 서재'로 정확히 복귀하는 길은 없다.
- **근거**: library/page.tsx:180(LibraryFilters로 area·venue·q·sort 상태 유지)→199(논문 링크엔 필터 미전파), reader-shell.tsx:142(백링크에 쿼리 없음). 서재의 필터 상태와 허브 백링크가 단절.
- **개선**: 서재 논문 링크에 현재 필터 쿼리를 실어 허브로 넘기고(href=/papers/[id]?back=/library?lane=…&venue=…), 슬림바 '← 서재'가 back 파라미터를 그대로 되짚게 한다. 그러면 좁혀둔 Area/출처 뷰로 정확히 복귀. 얇은 데이터라 서버 왕복 비용 무시 가능하고, 앞선 발견(진입 경로 반응형 백링크)과 같은 ?back= 메커니즘으로 통합 구현된다.

### 7. 지도의 백링크만 '라이브러리', 나머지는 '서재' — 같은 목적지의 이름이 화면마다 갈려 되돌아오기의 정신 모델이 흔들린다  `low/small`
- **문제**: 글로벌 nav·홈·서재는 전부 순한글 '서재'인데(nav.tsx:15), 유독 지도 헤더 백링크만 '← 라이브러리'다(graph/page.tsx:19). 허브 슬림바는 다시 '← 서재'(reader-shell.tsx:142). 같은 /library 목적지가 세 이름('서재'·'라이브러리')으로 불려, 1인 사용자가 '방금 그 라이브러리가 서재였나?'를 매번 재해석해야 한다. 되돌아오기는 이미 백링크가 화면마다 다른 곳을 가리켜 부담인데(위 발견들), 이름까지 갈리면 '어디로 가는 버튼인지'의 예측 가능성이 더 떨어진다. 지도 헤더는 nav가 숨겨진 몰입 화면이라(nav.tsx:34) 이 백링크가 유일한 좌표인데 하필 명칭이 어긋난다.
- **근거**: graph/page.tsx:19('← 라이브러리' + '연구 지도'), reader-shell.tsx:142('← 서재'), nav.tsx:15('서재'). MEMORY 용어 노트도 '지도 백링크만 라이브러리'를 혼용 사례로 기록.
- **개선**: '라이브러리'를 전부 '서재'로 통일(graph/page.tsx:19). 동시에 지도 헤더 제목 '연구 지도'와 nav 라벨 '지도'도 한 이름으로 맞춘다. 순수 문자열 치환이라 위험이 낮고, 되돌아오기 버튼의 예측 가능성을 즉시 올린다. 코드 내부 lineage/venue 등 영문 식별자는 그대로 두되 사용자 대면 라벨만 통일.

### 8. 신호 라벨(Highly Influential·Methods·Mentions)이 영문 전용이라 카드·인용확인·허브에서 반복 해독 부담  `low/small`
- **문제**: 지도 카드(lineage-card.tsx:92-95)·인용 확인(reconcile/page.tsx:53-55)·허브가 공유하는 핵심 신호가 'Highly Influential·Methods·Mentions N'으로 영문만 노출된다. nav·페이지명은 순한글인데(nav.tsx) 정작 분류 판단의 근거 칩만 영문이라, 읽기/운영 어느 역할에서도 '이게 무슨 신호인지'를 툴팁(reconcile/page.tsx:53의 title)에 의존해 매번 확인해야 한다. 인용 확인은 이 칩들이 load/nominal 판정의 유일한 근거인데(reconcile 성격 판정 섹션), 라벨이 즉시 안 읽히면 판정 속도·정확도가 떨어진다. 1인 사용자가 이 앱을 오래 안 켰다 다시 오면 영문 약칭의 의미를 재학습해야 한다.
- **근거**: lineage-card.tsx:87-97(signalsOf — 영문 라벨 고정), reconcile/page.tsx:52-56(EvidenceChips 영문), MEMORY 용어 노트 '신호 라벨 영문만'. 의미 설명은 전부 title 툴팁에만 존재.
- **개선**: 칩에 한 단어 한글 병기 또는 대체를 넣는다 — 'Highly Influential'→'강한 영향(S2)', 'Methods'→'방법 인용', 'Mentions N'→'언급 N'. 출처가 S2 공식 신호임은 툴팁으로 유지하되 표면 라벨을 즉시 읽히게 한다. signalsOf/EvidenceChips 두 곳이 공유 로직이라 한 곳만 바꾸면 지도·인용확인·허브에 동시 반영. 얇은 데이터·1인 맥락에선 학습비용 절감 효과가 큼.


## IA·아키텍처 (7건)

### 1. 운영 페이지 6종이 서로 다른 우연한 경로로만 도달 — 통합된 '운영' 진입점 부재  `medium/medium`
- **문제**: 운영성 페이지(/status·/reconcile·/gaps·/authors·/venues/confirm)가 nav에서 빠진 것 자체는 1인 사용자·주목적 분리 논리로 옳다. 그러나 이들이 서로 다른 산발적 통로로만 열린다: /gaps=홈 SecondaryRow+서재 nav, /reconcile=홈+서재 nav+/status, /authors=서재 nav만, /venues/confirm=/status 대기열 하나뿐, /status=홈 SecondaryRow+⌘K만. '운영 모드에 들어간다'는 단일 심상이 없고, 어떤 운영 작업이 어디 있는지 외워야 한다. 데이터가 얇은 1인 서비스에서 이 파편화는 순수한 인지 부담이다.
- **근거**: src/app/nav.tsx(LINKS 7개엔 운영 없음)·src/app/home/secondary-row.tsx(gaps·reconcile·status만)·src/app/library/page.tsx L170-172(authors·gaps·reconcile)·src/app/status/page.tsx L91-95(reconcile·venues/confirm 대기열). 진입 매트릭스가 페이지마다 다름.
- **개선**: /status를 '운영 허브'로 승격해 단일 관문화: status 상단에 인용 확인·출처 확정·빈틈·저자로 가는 대기열/링크 블록을 모두 모으고(현재 reconcile·venues/confirm만 있음 → gaps·authors 추가), 홈 SecondaryRow와 ⌘K는 '운영 상태' 한 곳만 가리키게 축약한다. 서재 nav의 저자/빈틈/인용 링크도 유지하되 '운영은 상태 한 곳' 규칙을 명시. 이러면 '읽기(nav 7개)' vs '운영(status 1개)' 두 심상으로 깔끔히 갈린다.

### 2. ⌘K 페이지 점프 목록이 실제 네비 구조와 불일치 — 인박스·출처 확정 누락  `medium/small`
- **문제**: ⌘K는 nav에 없는 페이지의 '보편 탈출구'로 설계됐는데, 정작 그 목록(route.ts의 pages 배열)이 nav·실제 페이지 집합과 어긋난다. ⌘K엔 /gaps·/authors·/reconcile·/status가 있으나 /inbox(nav엔 있음)·/venues/confirm(=출처 확정, 대기열 작업)·/wiki가 빠졌다. 결과: 인박스는 검색으로 못 가고(뱃지 nav로만), 출처 확정은 오직 /status 대기열 한 통로로만 도달. '⌘K로 어디든 점프'라는 약속이 부분적으로만 참이다.
- **근거**: src/app/api/palette/route.ts L131-142(pages 배열: 홈·서재·지도·분야·개념·출처·빈틈·저자·인용확인·운영상태 — inbox·venues/confirm·wiki 없음). 대비: src/app/nav.tsx는 /inbox 포함, src/app/status/page.tsx L95는 /venues/confirm 참조.
- **개선**: pages 배열을 실제 라우트 집합의 단일 출처로 삼아 누락 보강: 최소 '인박스'(/inbox)·'출처 확정'(/venues/confirm) 추가. 죽은 /wiki는 넣지 않음(아래 발견 참조). 장기적으로 이 배열을 nav LINKS + 운영 라우트 상수에서 파생시켜 한 곳만 고치면 세 표면(nav·⌘K·status 대기열)이 동기화되게 한다.

### 3. 리더(/papers/[id]) 백링크가 진입 경로 무시하고 항상 '← 서재'로 고정  `medium/medium`
- **문제**: 허브/리더는 서재·지도 노드·분야 렌즈·개념 렌즈·⌘K 등 4개 이상 경로로 들어오는데, 슬림바 백링크는 진입 경로와 무관하게 하드코딩된 '← 서재'(/library) 하나다. 지도에서 노드를 눌러 논문을 열고 '뒤로'를 누르고 싶은 사용자는 서재로 튕겨 지도 맥락(줌·포커스)을 잃는다. nav가 숨겨진 몰입 화면이라 이 백링크가 유일한 명시적 탈출구여서 불일치가 더 아프다.
- **근거**: src/app/papers/[id]/reader-shell.tsx L142-144: `<a href="/library">← 서재</a>` 정적. 진입은 src/app/graph/graph3-client.tsx(노드→허브)·tasks/[slug]·⌘K(/papers/[id]) 등 다경로. 사이트 지도의 '뒤로가기 의존·백링크 불명확' 항목과 일치.
- **개선**: 슬림바 백링크를 진입 맥락 기반으로: (1) document.referrer 또는 ?from= 쿼리로 직전 페이지를 받아 라벨/링크를 동적화(지도에서 왔으면 '← 지도', 분야에서 왔으면 '← 분야'), 폴백만 '← 서재'. 저비용 대안으로 백링크 옆에 '지도에서 점화 →'가 이미 있으니, 최소한 '← 서재' 대신 브라우저 뒤로가기를 부르는 '← 뒤로' + 보조 '서재' 두 앵커로 분리해도 맥락 손실이 준다.

### 4. /wiki 클러스터가 '죽은 페이지'가 아니라 지도 lineage-card에서 살아있는 링크로 노출 — 명명·구조 이중  `medium/small`
- **문제**: 메모리/사이트 지도는 /wiki를 '구 미사용·거의 죽은 페이지'로 규정했으나, 실제로는 지도의 계보 카드에 '위키 →' 라이브 링크가 남아 사용자가 도달할 수 있다. 도착하면 /wiki는 옛 IA(← 라이브러리·그래프 →·'위키'라는 미노출 내부 용어를 UI 전면에 사용)를 그대로 보여줘, 현행 서비스('서재·지도' 명명, 렌즈 구조)와 완전히 다른 세계로 사용자를 떨어뜨린다. 유령이 완전히 묻히지 않고 한 문에서 새는 상태.
- **근거**: src/app/graph/lineage-card.tsx L347: `<a href={/wiki/${lineage.wikiSlug}}>위키 →</a>`(라이브). src/app/wiki/page.tsx L21-24('← 라이브러리'·'그래프 →'·h1 '위키')·wiki/[slug]/page.tsx L30('← 위키 index'). ⌘K·nav엔 wiki 없음(고아지만 이 한 링크로 연결).
- **개선**: 둘 중 택일로 명확화: (A) 폐기 확정이면 lineage-card의 '위키 →' 링크를 제거하고 /wiki 라우트를 삭제/리다이렉트(→/papers/[id] 또는 /library)해 유령을 완전히 묻는다. (B) 살릴 값이 있으면 lineage-card의 wiki 링크를 논문 허브(/papers/[id])로 재지정하고 /wiki 페이지 명명을 현행(서재·지도)으로 통일. 데이터 얇은 1인 서비스에선 (A)가 정직하다.

### 5. 트리아지 책임이 4개 표면(/inbox·/reconcile·/venues/confirm·/status 대기열)에 겹쳐 분산 — 어디서 무엇을 처리하는지 모호  `medium/medium`
- **문제**: '대기 중인 판단 작업'이 네 곳에 흩어져 의미가 겹친다: /inbox(미매핑·미분류·진화·재개 4섹션)·/reconcile(인용 신원·성격 2덱)·/venues/confirm(출처 확정 카드덱)·/status(이 셋을 다시 대기열로 나열+수동 실행). 카드 UI 문법은 서로 계승(inbox가 reconcile 계승, venues/confirm이 reconcile 차용)해 겉모습은 같은데, 왜 '분류 미완'은 인박스고 '인용 대조'는 별도 reconcile이며 '출처 미연결'은 또 별도 venues/confirm인지 경계 근거가 사용자에게 안 보인다. inbox 뱃지는 nav에 상주하는데 reconcile·venue 대기 수는 status에만 있어 '남은 일 총량'을 한 숫자로 못 본다.
- **근거**: src/app/inbox/inbox-client.tsx(4섹션 카드)·src/app/reconcile/page.tsx L279(2덱)·src/app/venues/confirm/page.tsx L3(reconcile 패턴 차용)·src/app/status/page.tsx L91-95(reconcile·venues/confirm을 대기열로 재노출). nav 뱃지는 inboxCount만(layout.tsx L14).
- **개선**: 두 단계로: (1) 개념 정리 — '증거로 판단하는 작업(reconcile·venue confirm)'을 인박스의 섹션으로 흡수하거나, 최소한 세 대기열의 총 미처리 건수를 하나의 뱃지/숫자로 합산해 nav 또는 status 상단에 노출(현재 inboxCount만 합산). (2) 각 대기열 카드에 '이건 왜 여기 있나' 한 줄 근거를 상단 고정(reconcile='이 인용이 정말 그 논문인가'는 이미 있음 — inbox 4섹션·venue에도 동일 수준으로). 경계를 통합하지 않더라도 '남은 판단 = N건' 단일 지표만 있으면 파편감이 크게 준다.

### 6. 딥링크 쿼리 키 체계는 대체로 일관되나 상태 지속 규칙이 파라미터마다 달라 공유/새로고침 동작이 비대칭  `low/medium`
- **문제**: ?focus·?task·?venue·?mode·?area·?h 딥링크는 키 이름 규약(같은 개념=같은 키)이 잘 지켜져 좋다(예: ?venue=는 /venues·/library·/graph 3곳에서 동일 slug·'none' 예약). 다만 URL 동기화(사용자 조작을 URL에 되쓰기) 여부가 파라미터마다 제각각이다: 지도에서 ?venue·?h는 셀렉트 조작을 URL에 반영해 새로고침·공유가 상태를 복원하지만, ?focus·?task·?mode는 '진입 시 1회 시딩'만 하고 이후 사용자가 노드를 바꾸거나 모드를 전환해도 URL이 안 따라간다. 결과: 어떤 지도 상태는 공유 가능하고 어떤 상태는 공유하면 초기값으로 리셋 — 사용자가 예측하기 어렵다.
- **근거**: src/app/graph/graph3-client.tsx: ?venue L668-674(조작→URL 동기화)·?h L239-240(동기화) vs ?focus L1387(진입 1회 점화)·?task L163·L1407(최초 1회 격리)·?mode L694(마운트 후 1회 시딩). 동기화 있는 것과 없는 것이 한 화면에 혼재.
- **개선**: 지도의 '공유 가능한 뷰 상태'를 하나로 정의: 현재 선택 노드(focus)·모드(mode)·격리 태스크(task)도 ?venue·?h처럼 사용자 조작을 URL에 되쓰게 통일하면, 어떤 지도 상태든 URL 복사=재현이 성립한다(1인 서비스라도 '이 시점 지도를 북마크' 가치 있음). 전면 통일이 부담이면 최소한 ?mode(개념/일반 전환)만이라도 동기화해 렌즈 왕복의 비대칭을 없앤다.

### 7. '서재' vs '라이브러리' 명명이 백링크에서 갈려 같은 목적지가 두 이름으로 불림  `low/small`
- **문제**: nav·리더 슬림바는 목적지 /library를 '서재'로 부르는데(순한글 원칙), 백링크 라벨은 /graph·/tasks/[slug]·/gaps·/authors·/reconcile·구 wiki 대부분이 '← 라이브러리'로 부른다. 즉 같은 페이지가 정면 진입(nav·리더)에선 '서재', 되돌아가기에선 '라이브러리'로 이름이 뒤바뀐다. 1인 사용자라도 같은 문을 두 이름으로 부르면 '이 둘이 같은 곳인가' 순간 의심이 생긴다.
- **근거**: '서재': src/app/nav.tsx L13·reader-shell.tsx L143. '라이브러리': src/app/authors/page.tsx L50·gaps/page.tsx L13·reconcile/page.tsx L268·graph(← 라이브러리, nav.tsx 주석)·wiki/page.tsx L21. 사이트 지도 '개념 명명 혼용' 항목과 일치.
- **개선**: 백링크 라벨을 전부 '← 서재'로 통일(nav 정면 명명에 맞춤). '라이브러리'는 내부/코드 식별자로만 남기고 UI 노출 라벨에서 제거. 파일 6곳 문자열 치환이라 위험 낮고, 명명 일관성 회복 효과는 즉각적.


## 언어 통일성 (8건)

### 1. '← 라이브러리' vs '← 서재' — 같은 목적지(/library)를 진입 페이지마다 다른 말로 부른다  `high/small`
- **문제**: 글로벌 nav·본문·홈은 서재 관련 텍스트를 전부 '서재'로 쓰는데, 되돌아가는 백링크만 페이지에 따라 갈린다. 리더 허브(reader-shell)는 '← 서재', 지도/gaps/authors/reconcile/wiki는 '← 라이브러리'. 둘 다 href=/library로 같은 곳이다. 1인 사용자가 '라이브러리'와 '서재'가 같은 페이지인지 매번 재확인해야 하고, 서재를 '두 곳'으로 오인할 수 있다. 하필 nav 라벨(서재)과 다른 이름이 뒤로가기 자리에만 튀어나온다.
- **근거**: nav.tsx L13 label='서재'; reader-shell.tsx L142-144 '← 서재'; graph/page.tsx L19·gaps/page.tsx L13·authors/page.tsx L50·reconcile/page.tsx L268·wiki/page.tsx L21 모두 '← 라이브러리'. 모든 href='/library'.
- **개선**: 백링크 라벨을 전부 '← 서재'로 통일(nav·본문과 일치). '라이브러리'는 코드 경로(/library)·주석에만 남기고 UI에서 제거. 5개 파일 문자열 치환뿐이라 위험 없음.

### 2. '분야 / 태스크 / Area' 세 말이 한 페이지에서 같은 분류 층을 가리킨다  `high/small`
- **문제**: /tasks 페이지 하나에서 제목은 '분야', 안내문은 '내 서재의 태스크를 내 Area별로 모았습니다', 편수 표기는 '태스크 N개', 섹션 헤더는 생 영문 'Area'. nav는 '분야', ⌘K 결과 타입 라벨도 '분야'. 즉 사용자에게 (1)상위 묶음 = 분야/Area 두 이름, (2)하위 항목 = 분야/태스크(Task 음차) 두 이름이 동시에 노출된다. 어느 게 상위이고 어느 게 항목인지 라벨만으로는 구분 불가.
- **근거**: tasks/page.tsx: h1='분야'(L23), 안내 '내 서재의 태스크를 내 Area별로 모았습니다'(L25), '태스크 {totalTasks}개'(L29), 섹션 '해당 Area에 태스크가 없습니다'(L36)·Area 헤더(L41 주석); nav.tsx L15 '분야'; command-palette.tsx L15 task='분야'.
- **개선**: 두 층을 각각 한 단어로 고정: 상위=‘분야’(Area의 UI 유일 표기, 생 영문 'Area'를 '분야'로 교체), 하위=‘주제’ 또는 '세부 분야'(태스크 음차 폐기). 예: '내 서재의 주제를 분야별로 모았습니다 · 주제 N개'. 최소한 'Area' 영문 노출은 즉시 '분야'로.

### 3. 신호 칩·지표가 순영문/전문용어라 1인 독자에게 뜻이 닫혀 있다  `high/medium`
- **문제**: 논문 카드의 관계 신호가 'Highly Influential / Methods / Mentions 3 ·Methods§ ·Exp§'처럼 전부 영문+약물(§)로 노출된다. 나머지 카드 UI(관계·계량·서재 연결·명목)는 한글인데 이 칩만 영문이라 시선이 튀고, 'Methods§'가 '방법론으로 인용됨'인지 '방법 섹션에서 언급'인지 라벨만으로 구분 안 된다. reconcile에서도 같은 개념을 'load(하중)/nominal(명목)'로 부르는데 카드에선 이 말이 안 나와 두 화면이 연결되지 않는다.
- **근거**: graph/lineage-card.tsx L93-95 SigChip 'Highly Influential'·'Methods'·'Mentions {n}{ ·Methods§/·Exp§}'; 같은 카드의 다른 라벨은 한글('계량'·'서재 연결'·'명목 인용'). reconcile/page.tsx L288-291은 동일 성격을 'load(하중)/nominal(명목)'로 설명.
- **개선**: 칩을 한글화하고 카드↔reconcile 용어를 일치: 'Highly Influential→핵심 인용', 'Methods→방법 차용', 'Mentions 3→본문 언급 3'. 약물 '·Methods§/·Exp§'는 툴팁으로 내리고 칩 표면은 뜻만. 원어를 남기고 싶으면 '핵심 인용(Highly Influential)' 병기 1회.

### 4. 출처를 '출처 / 게재처 / 게재 출처 / venue'로 번갈아 부른다  `medium/medium`
- **문제**: 출처 렌즈·확정 흐름 안에서 같은 대상이 최소 3개 한글 이름으로 흔들린다. /venues는 '출처', 확정 카드는 '원문 게재처'·'게재처 정보 없음'·'게재 출처', 확인 문장은 다시 '출처를 …로 확정'. '게재처(원문에 적힌 문자열)'와 '출처(내가 확정한 정본)'가 사실 다른 것을 가리키려는 의도로 보이지만, UI가 그 구분을 설명하지 않아 사용자에겐 그냥 같은 말의 랜덤 변주로 읽힌다.
- **근거**: venues/page.tsx: h1 '출처'(L22)·'게재 출처별로'(L24)·링크 '서재'; venues/confirm/page.tsx: '원문 게재처'(L93)·'게재처 정보 없음(arXiv)'(L99)·'이 논문의 출처를 …로 확정'(L45)·h1 '출처 확정'.
- **개선**: 두 개념을 의도적으로 분리해 라벨을 고정: 원문에 적힌 날것 문자열='원문 표기', 내가 확정한 정본='출처'. 확정 카드를 '원문 표기: NIPS 2017 → 어느 출처로 확정?'처럼 두 라벨이 대비되게. '게재처'는 그중 하나로만 쓰거나 폐기.

### 5. 한영 병기의 어느 쪽이 주(主)인지 규칙이 없어 화면마다 뒤집힌다  `medium/small`
- **문제**: 제목 병기 패턴은 있으나 주/부가 임의다. 페이지 제목은 한글이 주: '인용 확인 Citation Review'·'출처 확정 Venue Confirm'. 그런데 같은 reconcile 안의 덱 제목은 영문이 주: 'Reference Matching 참고문헌 매칭'·'Citation Importance 인용 중요도'. 반면 구조가 똑같은 venue-confirm 덱은 한글이 주: '게재처 미연결 Unlinked'. 즉 형제 화면(둘 다 카드덱 triage)인데 한 쪽은 영문머리, 한 쪽은 한글머리라 나란히 놓으면 리듬이 깨진다.
- **근거**: reconcile/page.tsx L270 '인용 확인 Citation Review'(한글 주), L278 'Reference Matching 참고문헌 매칭'(영문 주), L284 'Citation Importance 인용 중요도'(영문 주); venues/confirm/page.tsx L231 '게재처 미연결 Unlinked'·L239 '미게재(arXiv) Unpublished'(한글 주).
- **개선**: 규칙 하나로: '한글 주 + 영문 부(작은 회색)'를 전 제목/덱 라벨에 적용. reconcile 덱을 '참고문헌 매칭 Reference Matching'·'인용 중요도 Citation Importance'로 뒤집으면 venue-confirm·페이지 제목과 한 문법. 문자열만 스왑.

### 6. 내부 은유어 '점화·허브'가 버튼 표면에 그대로 노출된다  `medium/medium`
- **문제**: '허브'는 사이트 지도에서도 '내부 용어(UI 미노출)'로 명시됐는데 실제로는 계보 카드 버튼 '허브 열기 →'로 사용자에게 보인다. '점화'는 UI 78회 등장, 리더 상단바의 핵심 CTA '지도에서 점화 →', 카드 '클릭 → 지도 점화'로 노출. 1인 사용자라도 '허브 열기'가 '이 논문 상세로 가기'인지, '점화'가 '지도에서 이 논문 강조'인지 라벨만으로는 학습이 필요하다. 은유가 기능을 가린다.
- **근거**: lineage-card.tsx L345 '허브 열기 →'(허브=내부용어); reader-shell.tsx L172 '지도에서 점화 →'; venue-card.tsx L67·146 '클릭 → 지도 점화'; concepts/[slug]/page.tsx L52 '지도에서 개념 모드 →'. MEMORY/사이트지도: '허브는 내부용어(UI 미노출)'.
- **개선**: 기능어로 교체: '허브 열기'→'논문 열기'(또는 '상세 열기'), '지도에서 점화'→'지도에서 보기'(또는 '지도에서 강조'). '점화'라는 연출 감각을 유지하고 싶으면 애니메이션은 두되 버튼 라벨만 평이하게. 첫 노출 툴팁에 '점화=지도에서 이 논문을 중심으로 강조' 1회 힌트.

### 7. '하중(load)·명목(nominal)' 괄호 병기가 화면마다 반복되나 정의는 한 곳에만 있다  `medium/small`
- **문제**: 내 인용 그래프의 핵심 개념 '하중/명목'이 여러 화면에 괄호 원어와 함께 흩뿌려져 있는데(하중 공급·하중 공급원·명목 인용·load(하중)인가 nominal(명목)인가), 정작 뜻풀이는 reconcile 덱 안내문에만 온전히 있다. /venues의 '하중 공급 %', 홈 venue-shift의 '하중 공급원', 카드의 '명목 인용'을 먼저 만난 사용자는 원어 괄호만 보고 뜻을 모른 채 지나친다. 괄호 병기가 '설명했다'는 착시를 준다.
- **근거**: venues/page.tsx L37·75 '하중 공급'·'하중(load) 간선'; venue-shift-card.tsx L64-67 '하중 공급원'(툴팁만); lineage-card.tsx L310 '명목 인용 — 실질 신호 없음'; 정의 전문은 reconcile/page.tsx L290-291 'load(하중)=실제로 기대는 것 / nominal(명목)=지나가는 언급'뿐.
- **개선**: 용어를 한글 단독으로 고정('하중/명목', 괄호 원어는 최초 1회만) 하고, /venues·홈 카드처럼 정의 없이 쓰는 자리엔 짧은 자연어를 덧대라 — '하중 공급'→'핵심 인용 공급', '명목 인용'→'스쳐가는 인용'. 원어 load/nominal은 툴팁·reconcile에만.

### 8. '지도'와 코드·카드의 '계보/lineage/은하수'가 어긋나 오류·설명 문구에서 새어나온다  `low/small`
- **문제**: 사용자 표면은 일관되게 '지도'인데, 그 지도를 여는 카드가 '계보 카드'이고 로딩 실패 시 사용자에게 '계보를 불러오지 못했습니다'가 뜬다. '명목 인용' 툴팁도 '계보 표기로 남은 인용'이라 설명한다. 즉 평소엔 안 보이던 내부어 '계보'가 에러·툴팁 같은 예외 상황에서만 튀어나와, 사용자가 방금까지 '지도'라 부르던 것과 같은 것인지 흔들린다.
- **근거**: lineage-card.tsx L261 '계보를 불러오지 못했습니다'(에러), L307 툴팁 '…계보 표기로 남은 인용'; 반면 표면 라벨은 전부 '지도'(nav L14, 백링크, '지도에서 점화'). 코드/주석은 lineage·은하수 혼용.
- **개선**: 사용자 노출 문자열의 '계보'를 '지도'(또는 '관계')로 교체: 에러 '지도 관계를 불러오지 못했습니다', 툴팁 '지도에 남은 인용'. '계보/lineage/은하수'는 파일명·주석 등 코드 레이어에만 남겨 표면과 분리.


## 기능 배치 (7건)

### 1. 운영 트리아지가 세 목적지로 쪼개져 있고 nav 뱃지는 그중 하나만 센다  `high/medium`
- **문제**: '대기 항목 처리'라는 단일 작업 의도가 세 곳으로 흩어져 있다 — 미분류/미매핑/진화/재개는 /inbox, 인용 신원·중요도는 /reconcile, 정본 미연결은 /venues/confirm. 셋 다 카드 덱(한 건씩 판단)이라는 동일한 상호작용인데 진입점·백링크·명칭이 제각각이다. 게다가 nav 인박스 뱃지(inboxPendingCount)는 classifyInbox pending만 세고 reconcile 큐(citations)와 venue 후보는 세지 않는다. 그래서 인용 확인 12건·출처 확정 5건이 쌓여도 nav는 0을 보여줄 수 있다.
- **근거**: nav.tsx는 /inbox 뱃지만 inboxCount로 렌더. inbox-data.ts inboxPendingCount는 classifyInbox만 조회. /reconcile·/venues/confirm은 nav에 없고 각각 독립 페이지. secondary-row.tsx '인박스 잔량' 섹션은 분류(→/inbox)·인용 확인(→/reconcile)·운영 상태를 한 묶음으로 보여주지만 정작 '인박스'라는 nav 뱃지는 인용/출처를 빼먹는다.
- **개선**: 인박스를 실제 '통합 트리아지'로 만든다: (a) nav 뱃지 카운트를 classify+citations+venueCandidates 합계로 바꾼다(status/page.tsx가 이미 queue로 세 값을 다 계산하므로 재사용). (b) /reconcile·/venues/confirm 두 덱을 /inbox 하위 섹션(또는 탭)으로 흡수해 한 화면에서 순회하게 하거나, 최소한 /inbox 상단에 '인용 확인 N · 출처 확정 N' 링크 배너를 둔다. 1인·데이터 얇음 맥락에선 화면 셋을 오가는 것보다 한 곳에서 다 비우는 게 맞다.

### 2. 출처 확정(/venues/confirm)이 두 클릭 깊이에 묻혀 있고 ⌘K로도 못 간다  `high/small`
- **문제**: 출처 확정은 지도 하중 간선에 직접 영향을 주는 실질 작업인데 진입점이 사실상 하나뿐이다: 홈 SecondaryRow(접이식) → /status → '← 상태' 왕복. 팔레트 페이지 목록에도 없어 ⌘K로 점프가 불가능하다(reconcile·status는 있는데 venues/confirm만 빠졌다). 백링크도 '← 상태'로 고정돼 있어, 홈에서 왔든 status에서 왔든 항상 status로 되돌린다.
- **근거**: venues/confirm/page.tsx의 백링크는 '← 상태' 하드코딩. api/palette/route.ts의 pages 배열에 /reconcile·/status·/gaps·/authors는 있으나 /venues/confirm 없음. status/page.tsx queueItems에서만 href:/venues/confirm 노출.
- **개선**: 팔레트 pages 배열에 '출처 확정 /venues/confirm' 한 줄 추가(가장 싼 조치). 앞 항목대로 /inbox에 흡수하면 진입점 문제가 근본 해소된다. 그 전까지는 /venues 렌즈 상단에 '미연결 N건 확정하기 →' 링크를 둬 자연스러운 맥락(출처를 보다가 미연결을 정리)에서 진입하게 한다.

### 3. 홈 3번째 우선 행(출처 이동+변경 소식)이 매일의 읽기 행동보다 위에 있다  `medium/small`
- **문제**: 관제탑 홈의 세로 순서는 도착→(이어읽기+다음읽기 | 재방문)→(미니맵 | Area)→(출처 이동 | 변경 소식)→접이식 이다. 출처 이동(VenueShift)과 변경 소식(News)은 주간 수확이 채우는 저빈도·읽기 전용 인사이트 카드인데, 3번째 전체 폭 우선 행을 차지해 접이식 '더하고 정리하기'(실제 정리 작업)를 화면 더 아래로 밀어낸다. 1인 사용자의 매일 목적은 '읽기'와 '쌓인 것 정리'인데, 정작 소비형 인사이트가 중단을 점유한다.
- **근거**: page.tsx 렌더 순서: ArrivalCard → Continue/NextRead/Revisit → MiniMap/AreaGrid → VenueShiftCard/NewsCard → SecondaryRow. news-card.tsx·venue-shift-card.tsx는 주간 이벤트/집계 기반(paper_events 14일·연도별 집계).
- **개선**: VenueShift+News 행을 SecondaryRow보다 아래로 내리거나, 둘 중 하나(예: News)만 남기고 VenueShift는 /venues 렌즈로 이동시켜 홈에서는 헤드라인 한 줄만 노출한다. 이벤트가 0건일 때가 흔한 얇은 데이터에선 빈 카드 두 개가 우선 행을 먹는 게 특히 아깝다(NewsCard는 events 0이어도 항상 렌더).

### 4. 리더 허브의 백링크가 진입 경로와 무관하게 항상 '← 서재'  `medium/medium`
- **문제**: 허브(/papers/[id])는 서재·지도 노드·분야/개념 렌즈·홈 재방문·변경 소식·인용 확인 카드 등 최소 6경로로 들어오는데 슬림바 백링크는 '← 서재'로 하드코딩돼 있다. 지도에서 점화해 논문을 열었거나 변경 소식에서 들어온 사용자는 '서재'로 튕겨 나가 맥락(방금 보던 지도 위치·소식 목록)을 잃는다. 사이트 지도에도 '되돌아갈 곳이 진입 경로마다 다른데 뒤로가기에 의존'이라 적혀 있는 실제 지점이다.
- **근거**: reader-shell.tsx line 142 <a href="/library">← 서재</a> 고정. arrival-card·news-card·revisit-card·relations 등은 전부 /papers/[id]로 링크하지만 복귀 경로 힌트를 안 넘긴다. graph 슬림바도 '지도에서 점화 →'로 지도로 보내지만 지도에서 온 경우 복귀는 여전히 '← 서재'.
- **개선**: nav를 숨기는 몰입 뷰의 트레이드오프는 유지하되, 브라우저 뒤로가기를 명시 버튼으로 바꾼다 — 슬림바 좌측을 router.back() 기반 '← 이전'으로 하거나, document.referrer/쿼리(?from=graph)를 읽어 라벨을 '← 지도'/'← 소식'/'← 서재'로 분기한다. 얇은 앱이라 from 파라미터 몇 개만 처리해도 대부분 커버된다.

### 5. 미니맵이 홈 중단을 통째로 쓰지만 하는 일은 '지도 열기' 버튼 하나  `medium/medium`
- **문제**: MiniMap은 홈 로드마다 /api/graph 전체(전 노드)를 fetch해 180px 정적 스냅샷을 그린다. 상호작용은 클릭 시 /graph로 이동하는 것뿐이라 실효는 '지도 열기' 버튼과 같은데, nav에는 이미 '지도' 항목이 있고 홈에도 '지도 열기 →' 텍스트 링크가 별도로 붙어 있다. 즉 중단 2열의 절반을 시각 장식+중복 진입점이 차지하고, 매 홈 방문마다 전체 그래프 페이로드를 당긴다.
- **근거**: mini-map.tsx는 useEffect에서 fetch('/api/graph') 후 canvas 재계산. 클릭 핸들러는 router.push('/graph') 하나. nav.tsx LINKS에 '지도' 존재. 홈 중단 행은 MiniMap|AreaGrid 2열.
- **개선**: AreaGrid를 중단 전폭으로 승격(분류 상태는 매일 보는 값)하고, 미니맵은 없애거나 클릭 없는 소형 배지(예: 'N편 · 지도 →')로 축소해 페이로드·공간을 회수한다. 시각 정체성이 필요하면 /api/graph/stats 같은 경량 요약만 쓰고 전체 그래프 fetch는 /graph 진입 시에만 한다.

### 6. 저자 페이지가 링크 없는 막다른 표 — 어디서도 자연스레 닿지 않고 나가면 다시 못 옴  `low/small`
- **문제**: /authors는 nav에 없고 ⌘K와 /library nav·홈 어디에도 상시 진입점이 없다(사이트 지도상 '테이블·링크 없음'). 표의 저자 행도 클릭 불가라 저자→그 저자 논문으로 파고들 수 없어, 봐도 다음 행동이 없는 종착역이다. 팔레트 검색은 저자명을 '논문' 매칭 재료로만 쓰지 저자 항목 자체로는 못 띄운다.
- **근거**: authors/page.tsx AuthorTable의 행은 순수 <tr>(링크 없음). nav.tsx LINKS에 저자 없음. palette route pages에 '저자 /authors'는 있으나 검색 결과 type은 paper/task/concept/page뿐 — 저자를 항목으로 못 냄. 백링크만 '← 라이브러리'.
- **개선**: 저자 행을 /library?q=<저자명>(또는 저자 필터)로 링크해 '이 저자의 내 서재 논문'으로 잇는다 — 종착역을 관문으로 바꾼다. 상시 진입점이 필요하면 /library nav나 /venues와 나란히 두되, 얇은 데이터에선 저자 페이지 자체의 가치가 낮으니 '거의 죽은' /wiki처럼 통합/축소를 먼저 검토한다.

### 7. 렌즈 3종(분야·개념·출처)이 nav 최상위 절반을 쓰지만 라이브러리 필터와 상당 부분 중복  `medium/medium`
- **문제**: 글로벌 nav 7칸 중 3칸(분야·개념·출처)이 렌즈 전용인데, 서재(/library)가 이미 Area 칩·출처 셀렉트로 같은 필터링을 제공하고 허브·홈 AreaGrid·VenueShift 범례도 렌즈로 직접 딥링크한다. 1인·수백 편 규모에서 렌즈 3개를 각각 최상위 상시 노출할 만큼 자주 쓰는지 의문이고, 대신 매일 쓰는 인박스(정리)·상태(운영 건강)는 nav 밖이라 위계가 빈도와 어긋난다.
- **근거**: library/page.tsx searchParams에 area·venue 필터 내장, LibraryFilters가 AreaChip·VenueOption 제공. area-grid.tsx→/tasks?area=, venue-shift-card.tsx→/library?venue=. nav.tsx는 분야·개념·출처를 상시 노출하나 /status·/reconcile은 제외.
- **개선**: nav를 빈도 기준으로 재배치한다 — 최상위는 홈·서재·지도·인박스(합산 뱃지) 정도로 좁히고, 렌즈 3종은 '렌즈' 드롭다운이나 서재 내 필터로 접는다. 절약한 자리에 정리(인박스)의 실질 가시성을 올린다. 이는 앞의 '트리아지 통합'과 맞물려 nav가 '매일의 4행동'을 곧장 가리키게 만든다.


## Use Case 흐름 (8건)

### 1. 논문을 읽은 자리(허브)에서 분류를 할 수 없다 — 읽기·분류 여정이 두 페이지로 절단  `high/medium`
- **문제**: 여정 (a) '새 논문을 읽고 분류한다'의 두 동작이 서로 다른 페이지에 있고 연결 링크가 없다. 허브(/papers/[id])의 태스크·개념 칩은 읽기 전용 Link(page.tsx 190~229행: /tasks/[slug]·/concepts/[slug]로 나감)일 뿐, 이 논문에 태스크를 붙이는 컨트롤이 허브 어디에도 없다. 분류는 전적으로 /inbox(inbox-client.tsx UnclassifiedRowView, POST /api/classify)에서만 일어난다. 그런데 허브에는 /inbox로 가는 링크조차 없다. 방금 정독하며 '이건 X 분야다'라고 판단이 선 독자가, 그 판단을 남길 곳이 읽던 화면에 없어 여정이 끊긴다.
- **근거**: 허브 papers/[id]/page.tsx(칩은 나가는 Link뿐, 분류 입력 없음·/inbox 링크 없음) ↔ 분류 실측 지점 inbox/inbox-client.tsx(UnclassifiedRowView). 두 페이지 사이 직접 경로 부재.
- **개선**: 허브 헤더 칩 줄(page.tsx 188행 근처)에 '분류' 액션을 추가: primary task 미지정이면 '분야 지정' 인라인 datalist(inbox의 UnclassifiedRowView 로직 재사용, POST /api/classify), 이미 있으면 칩 옆 '+ 분야 추가'. 최소안으로도 헤더에 조건부 '분류 인박스에서 지정 →'(/inbox) 링크 한 줄이면 여정 절단은 봉합된다.

### 2. 업로드 후 방금 올린 논문으로 이어지지 않음 — 도착 여정의 첫 걸음이 사용자 부담  `medium/small`
- **문제**: 여정 (a)의 시작점인 업로드(/library의 UploadForm)가 성공해도 새 논문 허브로 라우팅하지 않고 router.refresh()만 호출한다(upload-form.tsx 41행). 사용자는 목록에서 'processing' 뱃지가 붙은 방금 그 논문을 눈으로 찾아 다시 클릭해야 한다. 데이터가 얇은 1인 서재라도 최근추가가 맨 위에 오지만, '방금 이 파일'을 확정해 주는 연결이 없어 매 업로드마다 스스로 재탐색해야 한다. 도착 라운지(ArrivalCard)는 '지도 입장' 준비 흐름이지 '방금 올린 걸 읽으러 가기'가 아니다.
- **근거**: upload-form.tsx onSubmit(POST /api/papers 후 router.refresh(), 리다이렉트 없음). 대비: arrival-card.tsx는 enter()에서 router.push('/graph?...')로 명시 이동.
- **개선**: POST /api/papers 응답에 새 paperId를 담아, 업로드 성공 시 '방금 올린 논문 →'(/papers/[id]) 링크를 폼 아래 노출하거나 곧바로 router.push. processing 중이어도 허브는 '제목 인식 중' 상태로 열려 리더가 뜬다(page.tsx가 이미 방어 처리). 자동 이동이 과하다면 링크 제시만으로 재탐색 부담 제거.

### 3. 지도 카드에서 다음 논문으로 '점화'만 되고 허브로 못 넘어감 — 탐색과 정독의 단절  `medium/small`
- **문제**: 여정 (b) '서재→허브→지도→다른 논문'에서 지도가 종점이 되기 쉽다. 지도 계보 카드의 관계 행을 클릭하면 igniteById(graph3-client.tsx 1379행)로 '지도 안에서 그 노드로 점화 전환'만 하고, 그 논문을 열려면 카드 하단 '허브 열기 →'(lineage-card.tsx 345행, 하드 <a>)를 별도로 눌러야 한다. 즉 '이 인용 논문이 궁금해 클릭' → 카드만 바뀜 → 다시 '허브 열기'를 찾아 눌러야 정독으로 넘어간다. 정독하러 온 독자에게 한 박자 헛클릭이 매번 낀다.
- **근거**: graph3-client.tsx igniteById(1379~1385, onSelectItem=2833) — 행 클릭=재점화만. 실제 허브 진입은 lineage-card.tsx 342~345행 별도 '허브 열기' 버튼.
- **개선**: 카드 관계 행에 '점화(제자리)'와 '열기(허브)'를 구분해 주기 — 행 우측에 작은 '허브 ↗' 아이콘 링크를 상시 노출하거나, 행 클릭 시 카드 상단에 방금 점화된 노드의 '허브 열기 →'를 눈에 띄게 승격. 최소안: 카드 제목 자체를 /papers/[id] 링크로.

### 4. 허브↔지도 왕복이 매번 전체 페이지 로드 — 인용 사슬을 따라갈수록 원점 상실  `medium/medium`
- **문제**: 여정 (b)의 핵심 왕복(허브 '지도에서 점화 →' ↔ 지도 '허브 열기 →')이 양방향 모두 하드 네비게이션이다. reader-shell.tsx 159행(<a href=/graph?focus=>)·relations-tab.tsx 104행, lineage-card.tsx 345행 모두 Next Link가 아닌 전체 리로드. 사슬을 A→(지도)→B허브→(지도)→C허브로 3~4단 타면, 매 단계 ForceGraph를 새로 로드하고 이전 맥락(어디서 왔는지)이 사라진다. 허브엔 명시 백링크가 '← 서재'(reader-shell 142행) 하나뿐이라, 지도에서 들어온 논문에서 '방금 그 지도/출발 논문으로' 돌아갈 표식이 없어 브라우저 뒤로가기에 의존한다.
- **근거**: reader-shell.tsx 159~173행(지도 점화 하드 <a>)·백링크는 142행 '← 서재' 고정. relations-tab.tsx 104행·lineage-card.tsx 345행 모두 하드 네비. graph3-client는 focus 1회 가드(focusFiredRef, 1394행)라 재진입 시 상태 누적 없음.
- **개선**: 허브 슬림바 '← 서재'를 진입 출처 인지형으로: document.referrer 또는 ?from= 쿼리로 '← 지도'/'← 분야'를 함께 노출(최소 '지도로 돌아가기'). 지도는 focus 진입 이력을 URL(?focus=)에 이미 담으므로, 허브에서 '지도에서 점화'를 누른 노드로 되돌아오는 왕복이 뒤로가기 없이 닫힌다.

### 5. 운영 여정의 백링크가 세 갈래로 흩어짐 — 밀린 일 처리 흐름이 매 단계 다른 '집'으로 튄다  `medium/small`
- **문제**: 여정 (c) '상태→인용확인→분류→출처확정'은 /status 대기열에서 갈라져 나가는데, 각 처리 페이지의 백링크가 제각각이다. /reconcile은 '← 라이브러리'(reconcile/page.tsx 268행), /inbox는 '← 홈'(inbox-client.tsx 413행), /venues/confirm은 '← 상태'(venue confirm/page.tsx 222행). status에서 출발해 인용확인을 끝내면 라이브러리로, 분류를 끝내면 홈으로 튕겨, 다음 대기열 항목을 처리하려면 매번 /status로 수동 복귀해야 한다. 한 세션에 여러 대기열을 훑는 운영 역할의 리듬이 끊긴다.
- **근거**: reconcile/page.tsx 267~269행('← 라이브러리'), inbox-client.tsx 412~414행('← 홈'), venues/confirm/page.tsx 221~223행('← 상태'). 공통 출발점 status/page.tsx queueItems(90~96행)는 셋 다로 딥링크.
- **개선**: status에서 진입한 처리 페이지는 '← 상태'로 통일(reconcile·inbox의 백링크를 '← 상태'로, 또는 ?from=status일 때 조건부). 처리 완료 빈 상태 문구('모두 처리했습니다')에 '상태로 돌아가 다음 대기열 →'(/status) 링크를 덧붙이면, 대기열을 순차로 비우는 운영 루프가 자연히 닫힌다.

### 6. 저자 Top10이 완전한 막다른 페이지 — 저자에서 논문으로 나가는 길이 전무  `medium/small`
- **문제**: 여정 (d) 심화 탐색의 한 축인 /authors가 어떤 링크도 없는 순수 종점이다. AuthorTable(authors/page.tsx 8~42행)은 이름을 plain text(25행 {row.name})로만 렌더하고, 논문 수·h-index·인용 수를 보여주지만 그 저자의 논문 목록이나 서재 필터로 나가는 링크가 하나도 없다. '이 저자를 더 파고들자'는 다음 행동이 원천 봉쇄돼, 유일한 출구는 상단 '← 라이브러리'뿐이다. 관계 파악이 목적인 사용자에게 저자는 정보 종착지가 아니라 탐색 분기점이어야 한다.
- **근거**: authors/page.tsx AuthorTable 25행(이름 plain text, Link 없음)·표 전체에 아웃링크 부재. 백링크 '← 라이브러리'(50행)만 존재.
- **개선**: 저자 이름을 서재 저자 필터로 링크(예: /library?q=<name> 재사용 — library/page.tsx 135행 needle이 1저자명도 매칭). 더 정밀히는 authorId 기반 '이 저자 논문' 링크. 데이터가 얇으니 q= 재사용만으로도 종점→분기점 전환이 즉시 가능.

### 7. 허브에서 지도 외의 렌즈(출처·저자)로 나가는 길이 없어 탐색 분기가 좁다  `low/small`
- **문제**: 여정 (b)(d) 모두 논문 허브가 탐색 허브 역할을 해야 하나, 허브에서 나가는 문맥 링크가 태스크·개념 칩(page.tsx 190~229행)과 '지도에서 점화'뿐이다. 허브 헤더에 venue(출처)가 텍스트로 표시되지만(venueDisplay, 90행) /venues나 /library?venue=로 가는 링크가 아니다. 저자도 authorLine(94행)이 details 펼침 텍스트일 뿐 /authors나 저자 필터로 연결되지 않는다. '이 논문과 같은 출처/저자를 더 보자'는 자연스러운 다음 행동이 허브에서 시작되지 못하고, 사용자는 nav→출처/서재로 되돌아가 처음부터 찾아야 한다.
- **근거**: papers/[id]/page.tsx: venueDisplay(84~90행) 텍스트만·링크 없음, authorLine(94~111행) details 펼침만. 나가는 링크는 taskChips/conceptChips(190·212행)·지도 점화(reader-shell 159행)로 한정.
- **개선**: 허브 헤더 메타에서 venue 표기를 /library?venue=<slug>(또는 /graph?venue=) 링크로, 1저자명을 저자 필터 링크로 감싼다. 라이브러리·지도가 이미 ?venue= 딥링크를 소비하므로(library/page.tsx 66~68·169행, graph3-client 663행) 백엔드 변경 없이 링크만 추가하면 허브가 다방향 분기점이 된다.

### 8. 상태 대기열의 비클릭 항목 2종이 '갈 곳 없는 숫자'로 남아 여정이 지표에서 멈춤  `low/small`
- **문제**: 여정 (c)에서 /status 대기열 5종 중 'LLM 판정 대기'와 '형식 미인식'은 href=null이라 클릭 불가하고 hint 툴팁만 있다(status/page.tsx 90~96행·152~159행). 'LLM 판정 대기'는 같은 페이지 하단 '수동 실행 → LLM 판정'으로 해소하라는 설계지만, 그 카드와 RunControls 사이 시각적 연결(앵커 이동·강조)이 없어 사용자가 툴팁을 읽고 아래로 스스로 스크롤해 맞는 버튼을 찾아야 한다. 숫자만 크게 보이고(22px) 다음 행동이 손 안 닿는 곳에 있어, 밀린 일 여정이 이 항목에서 정체된다.
- **근거**: status/page.tsx queueItems needsLlm/unrecognizedStyle href:null(93~94행), 비클릭 카드 렌더(153~158행). 해소처는 같은 페이지 위쪽 '수동 실행' 섹션(131~134행)이라 위치·연결 단절.
- **개선**: 'LLM 판정 대기' 카드에 같은 페이지 앵커(#run-controls)나 RunControls의 해당 잡을 하이라이트하는 링크를 걸어 클릭 시 실행 버튼으로 이동·강조. '형식 미인식'은 조치 화면이 없으니 카드에 '전용 처리 없음(지표)' 명시로 '기능 미완'과 '의도적 지표'를 구분해 사용자가 헛되이 클릭을 시도하지 않게 한다.
