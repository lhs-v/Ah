# D-2u 다크 통일·정보 시인성 재구성 플랜

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox 구문.

**Goal:** 전 페이지를 다크 단일 팔레트·단일 정보 문법으로 통일하고, 상세 페이지를 히어로+접이식 원문+정보 탭 3층으로 재구성한다(사용자 승인 07-14 — S2/alphaXiv 패턴 조사 기반).

**Architecture:** CSS 변수 토큰(globals.css) → 공용 부품 3개(PaperMetaLine·TierBadge·MetricStrip) → 페이지별 적용. UI 패스는 수동 E2E 관행(게이트 = tsc + 기존 테스트 + curl 200 + 근거 주석). 로직 변경 없음 — 순수 표현층.

**승인된 설계:**
- 테마: 다크 통일 — 지도 팔레트 확장: `--bg #0b0e1a`, `--surface #131a2e`, `--border #1e2540`, `--text #cbd2ea`, `--muted #7683ab`, `--accent-gold #ffd166`, `--accent-teal #4ececb`, 링크 `#5b8cff`. 타이포 4단: 20/15/13/11px.
- 정보 문법(모든 곳 동일): `1저자 외 N · 연도 · venue · org` + 인용수는 별도 우측/스트립. 레인은 항상 색점(또는 색 바)+이름.
- 상세 3층: 히어로(제목/저자/계량 스트립+미니 수용곡선/TLDR 박스) → 접이식 원문(스티키 바, 기본 펼침 85vh, 접힘 localStorage `paper:viewer:collapsed`) → 정보 탭(개요 | 참고문헌 N | 하이라이트 N — 개요 탭은 D-2c 위키 뷰의 예약석).
- 홈: 행 고정 높이(제목 1줄 ellipsis+메타 1줄), 좌측 레인 색 바 2px, 인용수 우측 정렬, 정렬 셀렉트(최신 추가/인용수/연도), 내비 정리(지도·저자·빈틈·인용 대사(N)·업로드 — **위키 링크는 D-2c까지 숨김**).

**공통 규율:** 커밋 메시지는 Write 도구로 `.git/CM` → `git commit -F .git/CM`, 첫 바이트 102(239면 BOM=실패·재작성), 트레일러 `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`. 로직·API·DB 무변경(표현층만). dev 서버 재시작 금지(수확 대기 중).

---

### Task 1: 디자인 토큰 + 공용 부품

**Files:** Modify `src/app/globals.css`(변수·기본 다크), `src/app/layout.tsx`(배경 적용 확인). Create `src/app/ui.tsx`(공용 부품 단일 파일 — 3개 export).

- [ ] globals.css에 위 토큰을 `:root` CSS 변수로, body 기본 `background: var(--bg); color: var(--text)`. 기존 라이트 하드코드와의 충돌은 페이지별 태스크에서 제거(여기선 기반만).
- [ ] `src/app/ui.tsx`:
  - `PaperMetaLine({first, authorCount, year, venue, org})` — 통일 문법 한 줄(13px, muted), null 필드 생략.
  - `TierBadge({tier, grade, influential, mentionCount, sections})` — lineage-card의 뱃지 4종을 이 컴포넌트로 이관(다크 토큰 색으로 재조정). lineage-card·references-tab·citation-popover가 이것을 쓰도록 교체는 각 페이지 태스크에서.
  - `MetricStrip({citationCount, influentialCitationCount, referenceCount})` — S2식 숫자 스트립(굵은 숫자 15px + 라벨 11px muted), null이면 항목 생략.
- [ ] tsc·기존 테스트 그린 → 커밋 `feat: 다크 토큰·공용 부품(PaperMetaLine·TierBadge·MetricStrip) (D-2u)`

### Task 2: 홈 리스트 재구성

**Files:** Modify `src/app/page.tsx`. Create `src/app/sort-select.tsx`(클라 셀렉트 — URL ?sort=).

- [ ] 다크 토큰 적용(라이트 하드코드 제거), 내비 정리(위키 숨김+주석 "D-2c 부활"), 업로드 폼 위치·톤 정리.
- [ ] 행: 좌측 레인 색 바(2px, laneHue), 제목 1줄 ellipsis(15px), 메타 1줄 = PaperMetaLine + 우측 정렬 인용수(`toLocaleString`, 없으면 공백). 상태 뱃지는 예외만(기존 유지).
- [ ] 정렬: searchParams `?sort=added|citations|year`(기본 added) — 서버에서 orderBy 분기(citations는 null last, year는 publicationDate desc null last). sort-select.tsx가 URL 갱신.
- [ ] curl `/`·`/?sort=citations` 200 → 커밋 `feat: 홈 리스트 — 다크·행 문법 통일·정렬 (D-2u)`

### Task 3: 상세 3층 재구성 (핵심)

**Files:** Modify `src/app/papers/[id]/page.tsx`, `src/app/papers/[id]/viewer-shell.tsx`. Create `src/app/papers/[id]/paper-tabs.tsx`(클라 탭), `src/app/papers/[id]/collapsible-viewer.tsx`(클라 접이식 래퍼).

- [ ] 히어로: 제목 20px / 저자 줄(1저자 표기+`외 N명` — 클릭 시 전체 저자 펼침(details/클라 토글)) · 연도 · venue · org / MetricStrip + CitationSparkline(소형, 스트립 우측) / TLDR 박스(좌측 금색 2px 보더, "TL;DR" 라벨 11px). 우상단 [지도에서 점화](`/graph?focus=`) 버튼.
- [ ] collapsible-viewer.tsx: 스티키 바("원문" + 접기/펼치기 토글, 기본 펼침, localStorage `paper:viewer:collapsed` 전역 1키) — 접힘 시 뷰어 언마운트가 아니라 `display:none`(하이라이트 상태 보존, 근거 주석). 뷰어 높이 85vh.
- [ ] paper-tabs.tsx: 탭 3개 — 개요(초록 전문 + "D-2c에서 위키 뷰가 이 탭을 채운다" 자리 주석·수용 곡선 크게) | 참고문헌 N(기존 references-tab 이동) | 하이라이트 N(기존 하이라이트 목록 이동 — viewer-shell에서 분리 가능한지 먼저 읽고, 뷰어와 상태 공유가 강하면 하이라이트 탭은 목록 읽기 전용+뷰어로 스크롤 링크로 단순화, 판단 보고).
- [ ] 기존 헤더의 계량·tldr·스파크라인 중복 제거(히어로로 이관). curl 200 → 커밋 `feat: 상세 3층 — 히어로·접이식 원문·정보 탭 (D-2u)`

### Task 4: 보조 페이지 토큰 적용

**Files:** Modify `src/app/reconcile/page.tsx`, `src/app/authors/page.tsx`, `src/app/gaps/page.tsx`, `src/app/graph/lineage-card.tsx`(TierBadge 교체), `src/app/papers/[id]/references-tab.tsx`·`citation-popover.tsx`(TierBadge 교체).

- [ ] 각 페이지 라이트 하드코드 → 토큰. 뱃지 4곳 전부 TierBadge로 단일화(시각 동일성 확인). 상단에 홈 내비와 동형의 뒤로가기.
- [ ] curl 3페이지 200 → 커밋 `feat: 보조 페이지 다크 토큰·TierBadge 단일화 (D-2u)`

### Task 5: 문서

- [ ] ROADMAP: D-2u 행 추가(구현 완료)·E2E 목록에 UI 항목(테마 통일 육안·접이식 동작·탭 전환·정렬). 메모리 갱신.
- [ ] 커밋 `docs: ROADMAP — D-2u 완료(다크 통일·상세 3층)`

## Self-Review
- 커버리지: 토큰→1, 홈→2, 상세 3층(승인 설계 전체)→3, 통일성(뱃지·보조 페이지)→4. 위키 자리=개요 탭(3)·내비 숨김(2)에 반영.
- 로직 무변경 원칙: 정렬(Task 2)만 서버 쿼리 orderBy 추가 — 표현 부속으로 간주, 테스트는 기존 그린 유지(신규 쿼리 분기는 수동 curl 확인).
- 타입: ReferenceRow·계량 필드 기존 것만 소비. PaperMetaLine 입력은 홈·상세가 이미 가진 데이터.
