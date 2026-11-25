# D-2 스펙: 수확 재설계 · 인용 따라 수집 · 위키 2.0

2026-07-14. D-1(결정론 인용 파이프라인·잉크 3.1) 완료 후, "화면에서 보여줄 것"에서 역산해
저장 레이어를 처음부터 다시 설계한다(사용자 지시: 재설계 비용보다 목적 적합성 우선).

**범위 제외(명시)**: 각도 배치 전면 재설계는 이 스펙에서 다루지 않는다(사용자 결정 07-14 —
lane→topic→concept의 *데이터* 계층은 §6에 포함하되, 각도·섹터 *시각* 재설계는 별도 스펙).

## §0 원칙

1. **역산 설계**: 목적(비슷한 부류 함께 보기 · 유래와 파급 · 조직별 중심 · 원문에서 주변으로 확장)
   → 화면 → 필요한 저장 → 수확 경로 순으로 결정한다.
2. **역할 분담 불변**: 룰(결정론)이 후보와 증거를 만들고, LLM은 이름 짓기·경계 긋기·회색지대만,
   최종 판정은 사용자(제안 인박스 문법 — 이정표 제안·인용 대사와 동형).
3. **증거 우선**: LLM 산출물은 증거 문장(멘션·인용 문맥) 위에서만 생성한다.
   제목+초록 추정 인사이트의 환각 사고(07-14 동결)를 반복하지 않는다.
4. **온톨로지 4계층**: 증거(문장) → 실체(논문·저자·조직·분야) → 관계(인용·의미·언급) → 세계(코퍼스 밖).
   D-1이 관계 계층을 완성했고, D-2는 실체·세계·증거 계층을 채운다.

## §1 현황 감사 (07-14 실측)

- 실체 부실: papers에 실제 영향력 없음(노드 발광=reception 표본 30 상한 — 가짜 스케일),
  authors가 name unique(“I. Sutskever” 분열 실측), 업로드 논문 fields 비어 “기타” 레인行.
- 세계 부실: paper_references 5,736행 중 코퍼스 밖 ~5,100행이 ID만(익명) — 빈틈 탐지·수집 불가.
- 증거 방치: citation_mentions 634문장(D-1 산출)이 티어 개수로만 소비, reception 2,688문장 봉인,
  edge_insights는 동결·삭제(제목+초록 추정 방식 폐기, 백업 보존).
- 중복 방어 구멍: 업로드 병합 키가 arxivId뿐(비-arXiv 논문은 s2Id 동일해도 미병합).

## §2 Phase 0 — 수확 재설계 (S2 전량 재수집)

### 2.1 papers 확장 (실체 계량)

```
citationCount            int          -- 실제 총 인용수 (노드 스케일의 진실)
influentialCitationCount int
referenceCount           int
fieldsOfStudy            jsonb text[] -- S2 분야 → 업로드 논문 자동 레인 힌트
tldr                     text         -- S2 AI 한줄 요약 (무료)
doi                      text         -- 비-arXiv 안정 식별자
openAccessPdfUrl         text         -- §4 인용 따라 수집의 열쇠
citationYears            jsonb        -- {연도: 유입수} 수용 곡선 (아래 2.4)
s2FetchedAt              timestamp    -- 주기 갱신 기준점
```

paper 조회 fields에 단어 추가로 해결(authors.authorId 포함). 소비처: 노드 크기/발광을
citationCount(log 스케일)로 교체, 카드·라이브러리에 tldr·계량 노출, fieldsOfStudy→레인 매핑.

### 2.2 저자 재설계 (정체성 = s2AuthorId)

- authors: `s2AuthorId text unique(null 허용)` 신설, name은 표시명으로 완화(unique 해제),
  `aliases jsonb`, `hIndex int`, `paperCount int`, `citationCount int`, `authorFetchedAt`.
- 마이그레이션: paper 재수집 응답의 authors[].authorId로 논문별 저자를 재구축, 기존 행은
  (논문, position) 매칭으로 병합·표기 변형은 aliases에 흡수. S2 미매칭 저자는 name 기반 잔존.
- 소비처: 저자 Top10(전역+분야별 — 랭크 기반, 임계 없음), 저자 클릭 → 그 저자 논문들 점화 뷰(후속),
  h-index는 저자 상세 API 1콜(Top10 표시분만 — 전 저자 3,895명 크롤 금지).

### 2.3 참고문헌 실체화 (세계 계층의 스텁)

paper_references에 반정규화 컬럼 추가(스텁 테이블 대신 — 5.7k 규모 감내, group by로 집계):

```
citedTitle            text
citedYear             int
citedAuthors          jsonb text[]   -- 표시용 상위 3인
citedCitationCount    int
citedOpenAccessPdfUrl text
citedDoi              text
```

references 요청 fields에 citedPaper.title,year,authors,citationCount,openAccessPdf,externalIds 추가.
효과: 코퍼스 밖 ~5,100건이 "이름·연도·인용수를 가진 후보"가 된다 — §4·§5의 전제.
**스텁은 패널 전용, 지도에는 그리지 않는다**(사용자 결정 07-14 — 잉크 절제 유지).

### 2.4 인용 유입 히스토그램 (수용 곡선)

`/paper/{id}/citations?fields=citingPaper.year` 페이지네이션(상한 1만)으로 연도별 유입수를
집계해 papers.citationYears에 저장. 대형 논문(1만+)은 부분 표본임을 UI에 명시(예: "상위 1만 기준").
소비처: 카드/상세의 스파크라인("언제 뜨거웠나"), 향후 링 지도 연동 후보. 주기 갱신 대상.

### 2.5 수확 위생·주기 갱신

- jsonb 파라미터는 sql.json/원시 배열만(이중 인코딩 사고 07-14 — 검수는 jsonb_typeof까지).
- reception 재수집으로 isInfluential 백필(07-11 수집분은 전부 false).
- S2 429 잔여 4편(Genie·Llama 2·Illusion of Thinking·YOLO) 이때 함께 해소.
- **주기 갱신 = Claude Code 크론 루틴**(§7): citationCount·citationYears·hIndex는 자라는 값 —
  주 1회 갱신이 곧 "성장 신호"가 된다(스냅숏 덮어쓰기, 시계열 테이블은 도입하지 않음 — 단순 우선).

### 2.6 업로드 중복 키 보강

metadata 병합 판정에 s2Id 추가(arxivId ∨ s2Id 일치 → mergePaperPair). 비-arXiv 중복 방어.

## §3 참고문헌 브라우저 + 인용 따라 수집 (§4 축)

목적 "원문에서 주변으로 확장"의 직접 구현. 기존 부품 재사용이 원칙.

1. **참고문헌 탭**(논문 상세/뷰어): paper_references를 "제목 (연도) · 인용수"로 리스트.
   3상태 — ①코퍼스 보유(해당 논문 링크) ②수집 가능(arXiv ID 또는 openAccessPdfUrl 보유 →
   **[+ 수집]** 버튼) ③표시만(둘 다 없음). 정렬: 코퍼스 보유 → 인용수 내림차순.
2. **[+ 수집]**: `POST /api/papers/collect {citedS2Id | citedArxivId}` →
   중복 검사(arxivId·s2Id) → papers 행 생성(kind external, status processing) →
   fetch_pdf 잡 큐잉. **fetch_pdf 스텝을 URL 지원으로 확장**(현행 arXiv 전용 → openAccessPdfUrl
   폴백). 이후 파이프라인 전자동(추출→메타데이터→…→rebuild가 인용 엣지 연결) —
   "읽다가 뿌리를 심으면 지도에 조상이 실체로 등장".
   **2026-11-25 갱신(포착 스펙 §9 "arXiv에 없는 논문도 서재로" · 0079)**: `collectPaper`(`src/ingest/collect.ts`)가 arXiv 밖 논문 **전부의 입구**다(대화 포착도 이 한 벌).
   중복은 arxivId·s2Id·**DOI**(대소문자 무시). arXiv도 공개 PDF도 없으면 거절(옛 not_collectable)이 아니라 **서지만 있는 논문**(`papers.no_pdf_reason` no_open_pdf + `no_pdf_at`)으로
   만들고 fetch_pdf 없이 metadata부터 — 서지는 수집 입구가 아는 S2 신원(S2 id → DOI)으로만 묻는다(제목 검색 없음 — 도착 확인 카드 없음). 공개 PDF 주소가 PDF를 주지 않으면(401·403·그 밖
   거절 4xx·웹 페이지 → blocked · 404·410 → gone) fetch_pdf가 같은 사실을 적고 metadata로 잇는다 — 실패가 아니다(잠깐의 실패 — 시간 초과·5xx·429 — 만 재시도). not_collectable은 신원
   (arXiv·S2 id·DOI)도 공개 PDF 주소도 없을 때뿐. 버튼은 받을 PDF가 없으면 `+ 서지만 수집`(규칙 한 벌 `src/ingest/collect-rule.ts`). 서지만 있는 논문은 할 일이 아니고(인박스 카드 없음)
   지도에 속이 빈 옅은 별로 서며, PDF를 올리면(논문 페이지) 보통 사슬이 돈다.
3. 저작권 안전: arXiv + S2 openAccessPdf(오픈액세스만 제공됨) 외 수집 경로 없음. (2026-11-25: 그대로다 — 본문을 얻지 못한 논문은 서지만 들이고, 사람이 브라우저로 받은 PDF를 올리는 길만
   있다. 대신 받는 길(다른 사이트·우회)은 두지 않는다.)
4. **뷰어 인용 팝오버(사용자 요청 07-14)**: PDF 원문에서 인용 마커를 클릭하면 참고문헌 줄로
   점프하는 대신, 그 피인용 논문의 실체 카드(제목·연도·저자·인용수 — §2.3 데이터)를 팝오버로
   띄우고, 코퍼스 보유면 해당 논문 링크 / 수집 가능(arXiv·openAccess)이면 [+ 수집] 버튼을 단다.
   기술 경로: arXiv LaTeX PDF의 인용 마커는 PDF.js 주석 레이어의 내부 링크 — 클릭을 가로채
   목적지(참고문헌 항목 위치) 주변 텍스트를 뽑아 D-1 부품(locateReferences·번호 매핑·제목
   지문 매칭)으로 paper_references 실체 행과 대조한다. 1차 범위는 링크 주석이 있는 PDF만
   (arXiv 대부분), 주석 없는 스캔본은 기존 점프 동작 유지. 참고문헌 탭(§3.1)과 동일한
   카드·수집 부품을 공유한다 — 새 UX 문법을 만들지 않는다.
   **참조 구현 존재(07-14 확인)**: `C:\Claude\Pdfreader`(사용자의 Vanilla JS 리더 앱)의
   `features/links.js`가 동일 기법(주석 링크 가로채기→참고문헌 구간 판정→팝오버 카드+320ms
   호버 미리보기)을 완성 구현함 — React 포팅 + 카드 내용을 S2 실체(§2.3)로 교체가 D-2b 경로.
   `textmap.js`(순수 JS 텍스트 인덱스)는 거의 그대로 이식 가능한 기초 부품. 그 외 참조 미리보기
   (Figure 호버 미니 렌더)·약어 감지·스키밍 등 20개 기능은 후속 이식 후보 풀. 주의: PDF.js
   버전차(v6 vs react-pdf-highlighter 내장) 정합 확인 필요.
5. **뷰어 2.0 — Pdfreader 이식의 목적 적합 개선(사용자 승인 07-14)**. 그대로 복사가 아니라
   우리 데이터와 결합해 원본보다 올린다. 3군 배치:
   - **1군(D-2b — 원문→주변 확장 직결)**: ① textmap 포팅(모든 뷰어 기능의 기초 인덱스)
     ② 인용 팝오버 — Pdfreader 카드에 우리만의 3층을 얹는다: 코퍼스 보유면 **하중/명목 티어
     뱃지 + 본문 멘션 수**(citations·citation_mentions)와 "지도에서 점화" 링크, 미보유면
     S2 실체 카드(§2.3) + [+ 수집], 저자-연도식 마커는 D-1 마커 부품으로 보완([n] 전용인
     원본의 공백) ③ 참조 미리보기(Figure/Table 호버 미니 렌더 — 거의 그대로 포팅).
   - **2군(D-2c — mentions·증거와 얽힘)**: ④ **피인용 하이라이트** — reception 문맥(§1 —
     2,688문장)을 이 논문 본문에 역매칭해 "세상이 인용해간 문장"을 표시(스키밍의 '영향 모드',
     원본에 없는 우리 고유 기능) ⑤ 약어 감지(Schwartz-Hearst)를 mentions 적립의 신호원으로
     연결 ⑥ 섹션 요약은 증거 문장 기반 LLM으로 대체.
   - **3군(후속 편의 팩)**: 목차·검색·미니맵·이어읽기·진행률·단축키·테마·출처 복사·md 내보내기
     — 독서 편의 이식(우리 데이터 결합 불필요, 필요 시 일괄).
6. **리더 2.0 전면 전환(사용자 피드백 07-14 — D-2r)**: react-pdf-highlighter를 **pdfjs-dist 직접
   구동 커스텀 뷰어로 교체**(Pdfreader 렌더 루프 포팅 — 3군 전 기능의 자연 기반, MutationObserver
   우회 제거). 하이라이트는 Pdfreader 모델(4색·rects·메모)로 재설계(기존 DB 1건 — 백업 후 전환),
   AI 질문은 하이라이트 카드 내 스레드로 융합(highlight_answers 재사용), 주석 UI는 카드형(토큰
   기반 — "텍스트박스" 느낌 금지). 신규: **in-PDF 코퍼스 인용 마킹**(렌더 시 선매칭 — 하중=금
   밑줄·보유=청록 점, 지도 색 언어의 연장), **참조 미리보기 열 인지 크롭**(2열 논문 애매함 해소).
   스키밍·약어·갤러리·TTS는 2차(§6 D-2c 융합 또는 선택 팩).
7. **홈 = 내 서재(사용자 피드백 07-14)**: 그래프=관계도, 홈=서재로 역할 분리 명문화. 3줄 행
   (제목+우측 계량 / 메타 문법 / TLDR·초록 1줄 + 내 흔적: 하이라이트 수·읽던 위치 %), 검색·레인
   필터 칩, 상단 "이어 읽기" 1줄. 이어읽기 데이터는 리더 2.0의 위치 저장을 소비.

## §5 빈틈 탐지 · 추천

1. **빈틈 패널**: 미보유 cited_s2_id를 group by — "코퍼스 N편이 공통 인용하는 미보유 논문 Top 10"
   (이름·연도·인용수·인용하는 우리 논문 수 표시, §2.3 덕에 SQL 하나). 각 행에 [+ 수집].
2. **S2 recommendations API**: 논문별 유사 추천 — 상세 페이지 "관련 논문" 섹션(후순위).
3. 추천→수집 흐름도 제안 인박스 문법(후보 제시 → 사용자 클릭 승인 → 수집). 자동 수집은 없다.

## §6 mentions · 개념 · 계층 (위키 2.0 코어 — 기합의 방향 정본화)

1. **mentions 적립(룰)**: 논문×용어×증거문장×섹션. citation_mentions와 같은 마커·문장 부품
   (structure.ts) 재사용. 위키 페이지가 아니라 mentions가 1급 — 페이지는 뷰.
2. **개념 승격(룰)**: 서로 다른 논문 N편(≥3) 언급 시 concept 승격. 신설 전 임베딩(mxbai)으로
   정본 개념 top-k 대조 — 전역 어휘 스캔 없이 슬러그 드리프트 차단(attention 18종 사고 재발 방지).
3. **계층(데이터만)**: lane → topic → concept 트리 테이블. 분야 임계(15편+, 현 NLP·LLM 52편 해당)
   초과 시 하위 분야 분화 제안 — 룰이 후보(개념 군집·공통 인용), LLM이 이름·경계 제안,
   사용자 승인 → 트리 갱신. 인지 한계(한눈 7±2)를 분화 임계 근거로 채택. **시각 반영은 각도
   재설계 스펙으로 이월.**
4. **위키 페이지 = 뷰**: paper 페이지는 mentions·인용·계량·수용 곡선의 조립 뷰로 재생성(동결 해제는
   이 구현이 스텝을 교체할 때). concept 페이지는 승격분만. index는 계층 트리 렌더.

## §7 Claude Code 루틴 (API 키 없이 — 크론+스킬)

1. **계량 갱신**(주 1회): §2.5 재수집 스크립트 실행·검증 SQL·이상 보고.
2. **needsLlm 소진**(현 76건): citation_mentions 증거 문장으로 하중/명목 판정 → signals.llmVerdict
   기록, 승격은 자동(grade 재계산), 근거 문장 없는 쌍은 보류 리포트.
3. **위키 lint**: 고아 개념·미해소 용어·계층 위반 검사 → 제안 인박스로.
4. 실시간 경로(업로드 파이프라인·카드)는 계속 qwen 로컬 — 루틴은 배치·저빈도만 담당.

## §8 인사이트 부활 (증거 기반)

동결된 generateInsight를 재설계: 프롬프트 = 인용자→피인용의 **citation_mentions 실제 문장들**
(+섹션) 요약. 증거 문장이 없는 쌍은 생성하지 않음(빈 인사이트가 정직). 카드 트리거 복원은
이 교체와 동시(동결 주석 자리). 모델은 qwen 유지.

## §9 플랜 분할 제안

- **D-2a 수확·실체**: §2 전체(스키마+재수집+저자 재설계) + 노드 스케일 교체 + 카드·라이브러리 계량
  노출 + Top10 뷰. — 이후 모든 축의 데이터 전제.
- **D-2b 확장 루프**: §3 참고문헌 브라우저·인용 따라 수집 + §5 빈틈 패널·추천.
- **D-2c 위키 2.0**: §6 mentions·개념·계층 + §7 루틴 + §8 인사이트 부활 + 위키 뷰 재생성(동결 해제).

각 플랜은 직전 완료 후 그 시점 코드베이스 기준으로 작성. D-2a부터.

## §10 성공 판정(실측 가능)

- 노드 스케일이 citationCount 기반(Transformer≫표본30 논문 구분 가시화), Top10 저자에 분열 0.
- 참고문헌 탭에서 [+ 수집] → 5분 내 지도에 새 노드+인용 엣지(수동 개입 0).
- 빈틈 Top10이 이름·인용수와 함께 뜨고, 수집 시 목록에서 사라짐.
- mentions 승격 개념의 논문 인바운드 0 비율 = 0%(구 60% 대비), attention 계열 slug 1개.
- needsLlm 76건 전건 판정 완료(증거 문장 인용 포함).
