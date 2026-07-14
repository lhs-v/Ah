# D-2r 라이브러리 2.0·리더 2.0 구현 플랜

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox 구문.

**Goal:** 홈을 "내 서재"로(검색·필터·내 흔적·이어읽기), 리더를 Pdfreader 전면 이식 커스텀 뷰어로 교체한다(스펙 §3.6·§3.7 — 사용자 피드백 07-14 반영).

**Architecture:** 참조 구현 `C:\Claude\Pdfreader`(vanilla PDF.js v6)를 로직 원천으로 React/pdfjs-dist 포팅. react-pdf-highlighter 제거 → `src/viewer/` 커스텀 코어(문서 로드·페이지 렌더 루프·레이어 콜백). 기존 자산 재사용: textmap(이식 완료)·citation-popover·미리보기 렌더러·collect-button·TierBadge·highlight_answers 테이블. 순수 로직은 TDD, 렌더/DOM은 수동 E2E 관행(tsc+기존 테스트+curl+근거 주석).

**공통 규율:** 커밋 메시지는 Write 도구로 `.git/CM` → `git commit -F .git/CM`, 첫 바이트 102(**239면 BOM=실패·재작성**), 트레일러 `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`. dev 서버 재시작 금지(수확 감시 루프 가동 중). drizzle meta 동반 커밋.

**하이라이트 데이터 전환:** 기존 highlights 1행 — Task 3에서 pg_dump 백업 후 스키마 전환(사용자 승인 전제 07-14 피드백 "Pdfreader 기능으로").

---

### Task 1: 홈 = 내 서재 (3줄 행·검색·레인 칩·이어 읽기 훅)

**Files:**
- Modify: `src/app/page.tsx`
- Create: `src/app/library-filters.tsx`(클라 — 검색 입력·레인 칩·정렬), `src/app/api/reading/route.ts`(GET/PUT 읽기 위치 — Task 6이 쓰기, 홈이 읽기)
- Test: 없음(표시층) — 읽기 위치 스토어만 TDD: `src/viewer/reading-store.ts` + `tests/viewer/reading-store.test.ts`

- [ ] reading-store.ts: `readingKey(paperId)`·`loadProgress(paperId): {ratio, page} | null`·`saveProgress(...)` — localStorage(서버 저장은 YAGNI — 단일 사용자 로컬). 테스트: 저장/로드/부재 null/손상 JSON null.
- [ ] page.tsx: searchParams `{sort, q, lane}` — q는 제목·1저자 대소문자 무시 부분일치(DB ilike), lane은 laneOfFields 후처리 필터. 행 3줄: ①제목(15px)+우측 인용수 ②메타(기존 문법) ③`tldr ?? abstract` 1줄 ellipsis(11px muted) + 우측 `✎N`(하이라이트 수 — highlights groupBy 1쿼리)·읽기 %(클라 부품 — localStorage라 클라에서 주입: `library-progress.tsx` 소형 클라 컴포넌트로 행에 hydrate).
- [ ] library-filters.tsx: 검색 입력(디바운스 300ms → router.replace ?q=), 레인 칩(LANES — 활성 laneHue 배경), 정렬 셀렉트 통합(기존 sort-select 흡수·삭제).
- [ ] "이어 읽기" 1줄: 클라 부품 — localStorage에서 최근 저장 위치의 paperId(제목은 서버가 목록에 내려준 데이터에서 조회) → 상단 배너 링크(없으면 미표시).
- [ ] 게이트: tsc·기존 테스트·curl `/`·`/?q=att`·`/?lane=Vision` 200 → 커밋 `feat: 홈 = 내 서재 — 3줄 행·검색·레인 칩·이어 읽기 (§3.7)`

### Task 2: 뷰어 코어 — pdfjs 직접 구동 (rph 제거의 기반)

**Files:**
- Create: `src/viewer/pdf-doc.ts`(문서 로드·페이지 렌더·이벤트 — Pdfreader app.js의 로드/렌더 루프 포팅), `src/app/papers/[id]/reader.tsx`(React 셸 — 페이지 컨테이너·스크롤·renderedPages 콜백)
- Test: `tests/viewer/pdf-doc.test.ts`(순수부만 — 렌더 큐 스케줄러·가시 페이지 계산)

> 참조: C:\Claude\Pdfreader\js\app.js(문서 로드·페이지 div 생성·IntersectionObserver 렌더·CSS 좌표 관례 y=viewportH−tx[5]−h). pdfjs-dist는 기존 의존(4.4.168) 유지 — 버전 업은 별도 판단(플랜 밖).

- [ ] pdf-doc.ts: `openDocument(url)`, 페이지별 `renderPage(n, scale)`(취소 가능 RenderTask 관리 — link-layer의 cancel 패턴 재사용), 가시 창 기반 렌더 큐(±2페이지), `onPageRendered(cb)` 콜백(→ link-layer가 MutationObserver 대신 이걸 구독). textmap 캐시 이관(페이지별 — link-layer 내 캐시를 이 모듈로 승격).
- [ ] reader.tsx: 세로 스크롤 컨테이너 + 페이지 캔버스+텍스트레이어(선택 가능) + 오버레이 슬롯(링크·하이라이트 레이어 장착점). 접이식(D-2u collapsible-viewer) 안에 기존 viewer-shell 대신 장착 준비(전환은 Task 4에서 일괄).
- [ ] 게이트: tsc·기존 테스트 → 커밋 `feat: 뷰어 코어 — pdfjs 직접 구동·렌더 큐·페이지 이벤트 (§3.6)`

### Task 3: 하이라이트 2.0 — 4색·rects 모델·카드 UI·AI 융합

**Files:**
- Modify: `src/db/schema.ts`(highlights: `color text notnull default 'yellow'` 추가 — 0011), `src/app/api/...`(기존 하이라이트 API 경로 확인 후 rects 모델 수용)
- Create: `src/viewer/annotations.ts`(선택→rects 산출(textmap.rectsForRange)·히트테스트 — Pdfreader features/annotate.js 포팅, 순수 TDD), `src/app/papers/[id]/annotation-layer.tsx`(렌더·미니 툴바·카드 팝오버)
- Test: `tests/viewer/annotations.test.ts`

- [ ] **백업**: `docker exec ah-db-1 pg_dump ... -t highlights -t highlight_answers` → storage/backup-highlights-2026-07-14.sql. 기존 1행은 position 형식 전환 불가 시 삭제 허용(백업 있음 — 보고 명기).
- [ ] annotations.ts(TDD): `selectionToRects(tm, startOffset, endOffset)`(rectsForRange 위임+페이지 상대 % 변환), `hitTest(annots, x, y)`(Pdfreader 히트테스트 동형). 테스트 4+.
- [ ] 0011: highlights.color 추가(가법). position jsonb에 신 모델 `{page, rects:[{x,y,w,h}], anchorText}` 저장(스키마 컬럼 구조 불변 — jsonb 내용만 신형).
- [ ] annotation-layer.tsx: ①드래그 선택 → **미니 툴바**(4색 원형 스와치·메모·❝복사·AI 질문 — 아이콘 버튼, var(--surface) 카드·그림자·라운드 8) ②하이라이트 클릭 → **카드 팝오버**: 색 변경 스와치·메모 편집(자동 저장)·AI 질문 입력+답변 스레드(기존 /api 질문 엔드포인트·highlight_answers 재사용 — viewer-shell의 로직 이관)·삭제. **"텍스트박스 느낌" 금지 — 토큰·아이콘·여백·그림자로 카드 품질(스펙 §3.6 명시)**. ③출처 복사: `"…" — 제목, p.N`.
- [ ] 게이트: tsc·전체 테스트(+신규) → 커밋 `feat: 하이라이트 2.0 — 4색·rects·카드 팝오버·AI 스레드 융합 (§3.6)`

### Task 4: 전환 — reader가 viewer-shell을 대체 + 기존 오버레이 이식

**Files:**
- Modify: `src/app/papers/[id]/page.tsx`(CollapsibleViewer 내용 교체), `link-layer.tsx`(MutationObserver → onPageRendered 구독·pdf-doc textmap 사용), `paper-tabs.tsx`(하이라이트 탭 → 신 모델 목록·클릭 시 뷰어 스크롤 — 이번엔 상태가 우리 소유라 가능)
- Delete: `src/app/papers/[id]/pdf-viewer.tsx`, `viewer-shell.tsx`(AI 질문 로직은 Task 3 카드로 이관 완료 전제 — 이관 누락 확인 후 삭제), react-pdf-highlighter 의존 제거(package.json)
- Test: 기존 하이라이트 관련 테스트 경로 수정(있다면)

- [ ] 게이트: tsc·전체 테스트·curl 상세 200 + **회귀 명시 확인**: 팝오버·미리보기·수집 버튼이 신 코어 위에서 동작 경로 유지(코드 추적 보고). 커밋 `feat: 리더 전환 — rph 제거·오버레이 신 코어 이식 (§3.6)`

### Task 5: 인용 마킹 + 열 인지 크롭 (사용자 질문 2건의 구현)

**Files:** Modify `link-layer.tsx`(±citation-popover.tsx)

- [ ] **in-PDF 코퍼스 마킹**: onPageRendered 시 해당 페이지 인용 링크들을 **선매칭**(클릭 로직 재사용 — 페이지당 일괄, 결과 캐시). in_corpus면 마커 오버레이에 표시: tier load = `borderBottom 2px var(--accent-gold)`, 그 외 보유 = `borderBottom 1px dotted var(--accent-teal)`. 미보유는 무표시. 근거 주석: "지도 색 언어의 PDF 연장(§3.6)".
- [ ] **열 인지 크롭**: 미리보기 크롭 전, 목적지 x(explicit dest의 x, 없으면 전폭 폴백)와 그 y-대역 텍스트 아이템 x-분포로 열 경계 추정(중앙선 기준 이분) → 해당 열 x-범위만 크롭. 1열이면 기존 전폭.
- [ ] 게이트: tsc·기존 테스트 → 커밋 `feat: in-PDF 코퍼스 인용 마킹·미리보기 열 인지 크롭 (§3.6)`

### Task 6: 탐색·편의 세트 (Pdfreader 이식 잔여 1차분)

**Files:** Create `src/app/papers/[id]/reader-rails.tsx`(좌 레일: 목차·검색·미니맵 탭), Modify reader.tsx(진행바·이어읽기 저장·단축키·PDF 다크 필터·포커스 룰러 토글)

> 참조: features/toc.js(아웃라인+휴리스틱)·search.js(textmap.lower)·thumbs.js(지연 썸네일)·nav.js(진행률·위치 저장)·shortcuts.js·comfort.js(캔버스 필터·룰러). 로직 시멘틱 유지 포팅. TDD 가능한 순수부(목차 휴리스틱·검색 매치 오프셋)는 `src/viewer/` 모듈 + 테스트로 분리.

- [ ] 목차(PDF 아웃라인 우선, 휴리스틱 폴백)+스크롤스파이 / 전문 검색(결과 목록+본문 하이라이트 오버레이) / 미니맵(지연 렌더) — 좌 레일 탭 3개(접기 가능).
- [ ] 상단 3px 진행바 + reading-store 저장(스크롤 디바운스) — 홈 "이어 읽기"(Task 1)와 연결 확인.
- [ ] 단축키(J/K·←/→·T목차·F검색·D다크필터·? 도움말 — Pdfreader 표에서 1차분만)·PDF 다크 필터(캔버스 invert+hue-rotate 토글)·포커스 룰러 토글.
- [ ] md 내보내기: 하이라이트+메모+AI 답변 → .md 다운로드(annotate.js 포맷 + AI 스레드 섹션).
- [ ] 게이트: tsc·전체 테스트·curl → 커밋 `feat: 리더 탐색·편의 — 목차·검색·미니맵·진행·단축키·다크필터·내보내기 (§3.6)`

### Task 7: 문서·메모리

- [ ] ROADMAP: D-2r 행·E2E 목록 교체(신 리더 항목), rph 제거 기록. 메모리 갱신.
- [ ] 커밋 `docs: ROADMAP — D-2r 완료(서재·리더 2.0)`

## Self-Review
- 피드백 매핑: ①홈→T1 / ②Pdfreader 전면+융합→T2·3·4·6 / ③마킹·열 크롭·주석 UI 품질→T5·T3. 스키밍·약어·갤러리·TTS는 스펙 §3.6 2차 명시(D-2c).
- 재사용: textmap(완료)·팝오버·미리보기·TierBadge·collect·highlight_answers — 신규 최소화.
- 위험: T4 전환이 회귀 표면 최대 — 팝오버·수집·탭 경로를 전환 커밋에서 명시 추적. rph 제거는 하이라이트 1행뿐이라 데이터 위험 최소(백업).
- 순서: T1 독립 / T2→T3→T4(전환)→T5·T6 / T7.
