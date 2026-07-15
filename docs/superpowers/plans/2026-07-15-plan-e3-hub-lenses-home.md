# E-3 · 분류 재설계+논문 허브+렌즈+관제탑 홈 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 스펙 §1.10(내 Area 진화 레이어·lane 철거)·§3(논문 허브)·§4(렌즈 2종)·§6(관제탑 홈·/library·⌘K)을 구현 — E-1·E-2가 쌓은 데이터를 화면에 노출한다.

**Architecture:** 분류가 최하층(지도·홈·렌즈가 소비) → 먼저. 허브·렌즈·홈은 서버 컴포넌트+기존 부품(ui.tsx) 재사용. ⌘K는 E-2의 `matchNodes` 재사용. 모든 UI는 다크 토큰·기존 버튼 문법만(새 스타일 발명 금지 — 사용자 상시 검수 조건).

**Tech Stack:** Next.js 16 App Router(서버 컴포넌트 우선), Drizzle/PGlite, Vitest.

---

## 실행 규약 (저장소 필수 관례 — E-2와 동일)

- 브랜치: master에서 `plan-e3-hub-lenses-home` 분기.
- 커밋: Write로 `.git/CM`(제목+빈 줄+`Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`) → `head -c1`이 **239면 BOM=실패 재작성** → `git commit -F .git/CM`. `-m` 금지.
- **UI 통일성 상시 검수(사용자)**: ui.tsx 부품·다크 토큰·기존 btn 문법만. 페이지 간 여백·타이포 일관.
- **기존 코드 불신 원칙**: 결함 발견 시 수정+보고("기존 개선").
- **리뷰 계획**: Task (1·2·3)·(4·5·6)·(7·8)·(9·10)·11 묶음 후 opus 결합 리뷰(스펙+품질+회귀 — 특히 lane 철거의 전 소비처 추적과 지도 E-2 기능 무회귀).
- searchParams/params는 **Promise**(Next 16). jsonb 원시 객체. drizzle 정렬 nulls 명시.

## 확정 상수·규칙

- **내 Area 초안 8**(순서=지도 섹터 순서 초기값, hue는 view3 6색+2 보강을 토큰 범위에서 재매핑):
  `언어모델(lm)·비전(vision)·생성모델(generative)·RL/에이전트(rl-agents)·멀티모달(multimodal)·음성(audio)·기반(foundations)·기타(misc)`.
- **태스크→내Area 시드 룰**(소문자 name+slug 매칭, **첫 매치 승** — 순서 중요):
  1. rl-agents: `reinforcement|agent|robot|game|policy|control`
  2. multimodal: `multimodal|multi-modal|vision-language|vqa|visual question|captioning|grounding`
  3. generative: `generation|generative|diffusion|synthesis|gan|text-to-`
  4. audio: `speech|audio|voice|music|sound`
  5. vision: `image|video|visual|object|segmentation|detection|pose|depth|3d|ocr`
  6. lm: `language|text|question|translation|summari|nlp|reasoning|dialogue|entity|sentiment|retrieval|rag|code`
  7. foundations: `optimization|regulariz|normaliz|architecture|attention|efficien|quantiz|pruning|distill|scaling|tokeniz`
  8. misc: 미매치 → **인박스 행 생성**(자동 배정 없음).
- **진화 룰(제안 생성만 — 실행은 사용자 승인)**: 과밀=Area가 (서재의 35% 이상 AND 12편 이상) →
  내부 태스크 분포 상위 2군 분화 제안 / 미매핑 태스크 3개+ 동일 키워드군 → 새 축 후보 /
  2편 이하 Area → 인접(매핑 룰 순서상 이웃) 병합 제안. LLM 사용 없음(이름은 시드명 그대로 —
  이름 다듬기 LLM은 E-4 크론 몫).
- **미분류 13편**: fieldsOfStudy 및 paper_methods의 areaCwcId 신호로 태스크 후보 상위 1개 제안 → 인박스.
- 관계 탭 Top5: 유래=citations(citedId=이 논문 방향 반대 — citingId=이 논문) 중 grade 내림 5,
  파급=citedId=이 논문 중 grade 내림 5, 각 행에 reception/references의 문맥 문장 1개(있으면).
- ⌘K: 전역(레이아웃 레벨), matchNodes 재사용, 소스=논문(제목·저자·org)+태스크+개념+페이지
  (서재·지도·분야·개념·빈틈), Enter=이동(논문→허브, 태스크→렌즈, 개념→렌즈), ↑↓ 탐색, Esc 닫기.
- 홈 위젯 계약은 스펙 §6 표 그대로(질문·근거 명문화 — 코드 주석에도 한 줄씩).

## File Structure

- Modify: `src/db/schema.ts` — myAreas·taskAreaMap(+areaInbox는 기존 인박스 테이블 재사용 검토 — 없으면 classifyInbox 신설).
- Create: `src/classify/my-areas.ts` — 시드 룰·assignTaskArea·진화 제안(순수+DB 함수, TDD).
- Create: `src/app/api/classify/route.ts` — 시드 실행·인박스 목록·승인/거부.
- Modify: `src/graph/query2.ts`(lane→myArea)·`src/graph/view3.ts`(hue 소스)·`src/app/graph/graph3-client.tsx`(섹터·칩·범례 소스 교체)·`src/graph/top-authors.ts`(byLane→byMyArea)·`src/app/authors/page.tsx`.
- Delete(최종 태스크에서 참조 0 확인 후): `src/graph/lanes.ts`의 UI 소비(파일 자체는 milestones 동결 참조가 남으면 유지).
- Create: `src/app/library/page.tsx`(현 page.tsx 이동)·`src/app/page.tsx`(관제탑 신규)·`src/app/home/*.tsx`(위젯들)·`src/app/nav.tsx`(글로벌 내비)·`src/app/command-palette.tsx`(⌘K)·`src/app/api/home/route.ts`(위젯 데이터).
- Modify: `src/app/papers/[id]/paper-tabs.tsx`·`page.tsx`(허브 헤더·개요 재편) · Create: `relations-tab.tsx`.
- Modify: `src/citations/references-view.ts`(sections 통과+로컬 전용 병합) · `references-tab.tsx`.
- Create: `src/app/tasks/page.tsx`·`[slug]/page.tsx`·`src/app/concepts/page.tsx`·`[slug]/page.tsx` + 쿼리 모듈 `src/classify/lens-queries.ts`.

---

### Task 1: 내 Area 스키마+시드 룰 (TDD)

**Files:** Modify `src/db/schema.ts` · Create `src/classify/my-areas.ts` · Test `tests/classify/my-areas.test.ts`

- [ ] 스키마: `myAreas`(id uuid pk, slug text unique, name text, hue text, position int, status text enum active|merged default active), `taskAreaMap`(taskId uuid pk refs tasks cascade, myAreaId uuid refs myAreas, source text enum seed|manual|inbox default seed), `classifyInbox`(id uuid pk, kind text enum unmapped_task|unclassified_paper|split_proposal|merge_proposal, payload jsonb, status text enum pending|approved|rejected default pending, createdAt).
- [ ] `npm run db:generate`(0014)·PGlite 자동 반영·`npm run db:migrate`.
- [ ] my-areas.ts: `MY_AREA_SEED`(8종 상수), `seedRuleArea(name, slug): string`(위 룰 순서 — 순수, 테스트: RL·multimodal 우선순위·image-generation→generative(3이 5보다 먼저)·audio-classification→audio·미매치→misc), `seedMyAreas(db)`(멱등 upsert), `mapAllTasks(db)`(전 태스크 매핑 — misc 매치는 taskAreaMap 대신 인박스 행, 멱등), `paperMyArea(db)` 조회 유틸(paper→primary task→myArea), `evolutionProposals(db)`(과밀·미매핑군·병합 — 제안 jsonb 생성만, 결정적 테스트).
- [ ] 미분류 13편 처리: `proposeTasksForUnclassified(db)` — fieldsOfStudy·메서드 areaCwcId로 후보 태스크 1개 인박스 행.
- [ ] 커밋: `feat: 내 Area 진화 레이어 — 스키마·시드 룰·진화 제안·인박스 (E-3 §1.10)`

### Task 2: 분류 API+시드 실행

**Files:** Create `src/app/api/classify/route.ts` · Test는 로직이 my-areas.ts에 있으므로 라우트는 얇게

- [ ] POST `{seed:true}` → seedMyAreas+mapAllTasks+proposeTasksForUnclassified 실행, 결과 카운트 반환. GET → 인박스 pending 목록+진화 제안. POST `{approve:id}`/`{reject:id}` — unmapped_task 승인=payload의 myAreaId로 taskAreaMap upsert(source inbox), unclassified_paper 승인=paperTasks 행 추가(isPrimary=기존 없을 때 true).
- [ ] dev에서 시드 실행: `curl -X POST localhost:3000/api/classify -d '{"seed":true}'` — 매핑/인박스 카운트 보고. 검증 SQL: myArea별 논문 분포(General 잡탕 해체 확인 — lm·vision·rl-agents 등으로 재분배).
- [ ] 커밋: `feat: 분류 API — 시드 실행·인박스 승인 (E-3)`

### Task 3: lane 전면 철거 → 내 Area

**Files:** Modify `src/graph/query2.ts`·`view3.ts`·`graph3-client.tsx`·`top-authors.ts`·`src/app/authors/page.tsx`·`library-filters.tsx`(다음 태스크에서 /library로 이동하므로 여기선 소스만 교체)

- [ ] query2: G2Node.lane 제거 → `myAreaSlug`·`myAreaName`(paperMyArea 조인 — 태스크 없거나 미매핑이면 misc). areaName(CWC)은 유지(참조용). 기존 테스트 갱신.
- [ ] view3: AREA_HUE/laneHue → `myAreaHue(slug)`(myAreas.hue 소스 — 클라 전달은 query2가 hue 포함). LANE_HUE는 milestones 동결 참조만 남기고 export 축소.
- [ ] graph3-client: 섹터 소스를 CWC Area → **내 Area**로(buildSectors 입력: 태스크의 myArea 그룹 — Task 소섹터는 유지, 상위 그룹만 교체. seriateAreas 입력도 myArea 간 인용 flow), Area 칩 행·색·비계보 노드색·검색 areaName 전부 myArea로. "기타" 가상 처리 로직은 misc로 자연 흡수.
- [ ] top-authors: byLane → byMyArea. authors 페이지 라벨 갱신.
- [ ] 회귀: E-2 기능 전체(점화·지평선·모드·천체·컨트롤 창) 동작 유지 — tests/graph 전부+tsc, 헤드리스 /graph 콘솔 0. **섹터가 8 Area 이하로 재구성**되고 seriateAreas 가드(≤7 전수·8+ greedy) 경계 확인(8개면 greedy — 가드 덕에 안전).
- [ ] 커밋: `feat: lane 철거 — 지도 섹터·색·필터·저자를 내 Area로 (E-3 §1.10)`

### Task 4: 관제탑 홈 + /library 분리

**Files:** Create `src/app/library/page.tsx`(현 page.tsx 내용 이동+임포트 경로 수정) · Rewrite `src/app/page.tsx` · Create `src/app/home/{continue-card,revisit-card,mini-map,area-grid,secondary-row}.tsx`·`src/app/api/home/route.ts`

- [ ] /library: 현 홈 전체 이동(검색·칩·이어읽기·행 문법 그대로 — 칩은 Task 3의 myArea 소스). 행 마이크로 뱃지(★스타·모델 수·혜성) 추가(papers 조인 필드 — officialRepo stars는 paper_repos 조인).
- [ ] 홈 위젯(스펙 §6 표의 질문·근거를 각 컴포넌트 상단 주석 한 줄로):
  - ContinueCard: reading-store는 localStorage(클라) — 클라 컴포넌트로 최근 진행 1편(제목·진행률 바·"이어읽기 →" 허브 딥링크). 없으면 "최근 추가 1편 시작하기".
  - RevisitCard: `/api/home`이 highlights에서 3개 샘플(결정적 순환 — 날짜 시드 해시, 같은 날 같은 3개), 클릭=허브 하이라이트 위치 딥링크.
  - MiniMap: `/api/graph` 데이터로 정적 캔버스 스냅샷(노드 점+섹터 색만, 상호작용 없음, 클릭=/graph). E-2 레이아웃 함수 재사용(makeRadialScale·buildSectors — 서버 계산 후 좌표 전달 or 클라 경량 재계산 96편).
  - AreaGrid: myArea 칩(편수·미읽음 수) 클릭=/tasks?area=.
  - SecondaryRow(접이식): 수집 후보 Top3(gaps)·최근 추가 3·인박스 잔량(classifyInbox+citations pending) — /api/home 한 방.
- [ ] 커밋 2개: `feat: 서재 /library 분리 — 행 뱃지(★·모델·혜성)` / `feat: 관제탑 홈 — 이어읽기·재방문·미니 지도·Area 그리드·2차 행동 (E-3 §6)`

### Task 5: 글로벌 내비 + ⌘K

**Files:** Create `src/app/nav.tsx`·`command-palette.tsx` · Modify `src/app/layout.tsx`

- [ ] nav: 상단 고정 바 — 홈·서재·지도·분야·개념(+우측 ⌘K 힌트 버튼). 현재 경로 활성 표시. 기존 페이지들의 개별 "← 서재" 링크는 유지(리더 슬림 바 등 문맥 링크는 불변).
- [ ] ⌘K: 전역 클라 컴포넌트(layout에 장착) — 열기 ⌘K/Ctrl+K, 소스: `/api/palette`(논문 id·제목·저자·org·태스크·개념·정적 페이지 — 1회 fetch 캐시), matchNodes 재사용, ↑↓·Enter·Esc. 오버레이는 기존 팝오버 토큰 문법.
- [ ] 접근성: 포커스 트랩·aria-role listbox·버튼 44px 최소 타깃(모바일 백로그 항목 선반영은 팔레트만).
- [ ] 커밋: `feat: 글로벌 내비+⌘K 팔레트 — matchNodes 재사용·전역 점프 (E-3 §6)`

### Task 6: 허브 1 — 헤더·개요 재편

**Files:** Modify `src/app/papers/[id]/page.tsx`·`paper-tabs.tsx`

- [ ] 헤더(탭 위 고정 영역): 기존 제목·저자·계량 + **태스크 칩**(myArea 색점+task명, 클릭=/tasks/[slug]) + **개념 칩**(상위 3, 클릭=/concepts/[slug]) + CWC 썸네일(우측 소형, 없으면 생략).
- [ ] 개요 탭: tldr → 초록 → **자원 블록**: 공식 저장소 행(owner/name ★스타 — 외부 링크), 상위 커뮤니티 저장소 2(접이식 "전체 N개"), HF 모델·데이터셋 카드(paper_artifacts) → 벤치 성적 한 줄(`bestRank && "{benchmarkDataset} #{bestRank} ({bestMetric})"`), 수용 곡선(citationYears 있으면 기존 유지).
- [ ] 커밋: `feat: 허브 헤더(태스크·개념 칩·썸네일)+개요 자원 블록·벤치 한 줄 (E-3 §3)`

### Task 7: 허브 2 — 관계 탭+참고문헌 수리

**Files:** Create `src/app/papers/[id]/relations-tab.tsx` · Modify `paper-tabs.tsx`·`src/citations/references-view.ts`·`references-tab.tsx` · Test `tests/citations/references-view.test.ts`(갱신)

- [ ] 관계 탭: 유래 Top5·파급 Top5(citations grade 내림, 각 행: 제목 링크·연도·TierBadge·**문맥 문장 1개** — 유래는 이 논문 본문 발췌(citations.evidence 또는 references intent), 파급은 paperReception.text 매칭) + 미니 계보(lineage 데이터 재사용 — /api/graph/lineage 기존 계약) + "지도에서 점화"(/graph?focus=).
- [ ] 참고문헌 수리(재검토 이관분): references-view에 ① citations.signals의 sections·isInfluential 통과(ReferenceRow 확장 — TierBadge에 실값, 빈 배열 하드코딩 제거) ② **로컬 전용 인용 병합**: citations에 있으나 paperReferences에 없는 행을 목록 말미 "본문 발견(S2 밖)" 그룹으로(state: local_only). 테스트: sections 통과·local_only 그룹 단언.
- [ ] 커밋: `feat: 관계 탭(유래·파급 Top5+문맥)+참고문헌 sections·로컬 병합 수리 (E-3 §3·§1.9)`

### Task 8: 분야 렌즈 /tasks

**Files:** Create `src/app/tasks/page.tsx`·`src/app/tasks/[slug]/page.tsx`·`src/classify/lens-queries.ts` · Test `tests/classify/lens-queries.test.ts`

- [ ] lens-queries: `taskTree(db)`(내 Area→Task, 내 논문 있는 가지만+편수·미읽음은 클라), `taskDetail(db, slug)`(태스크·내 논문들(연도/피인용 정렬)·대표 코드/모델(그 논문들의 최고 스타 저장소·아티팩트)·CWC 인기 미보유 논문(tasks.cwcPaperCount 대비 — cwc 태스크 페이지 API는 스코프 밖이므로 참고문헌 스텁 중 이 태스크 걸린 것 상위 3을 수집 후보로)).
- [ ] /tasks: Area 섹션(myArea 색·편수)→Task 행(편수·대표작 1). ?area= 필터(홈 AreaGrid 딥링크). Task 행 클릭=[slug].
- [ ] [slug]: CWC 설명(마크다운 — 태스크 간 링크는 /tasks/... 재작성), 내 논문 목록(기존 행 문법), 대표 코드·모델, **"지도에서 이 섹터"**(/graph?task=slug — graph3-client에 task 파라미터 처리 1줄: 해당 Task 소섹터로 centerAt+Area 격리), 수집 후보.
- [ ] 커밋: `feat: 분야 렌즈 /tasks — 내 가지만·태스크 페이지·지도 섹터 왕복 (E-3 §4)`

### Task 9: 개념 렌즈 /concepts

**Files:** Create `src/app/concepts/page.tsx`·`[slug]/page.tsx` · Modify `lens-queries.ts` · Test 갱신

- [ ] lens-queries: `conceptList(db)`(paperMethods 2편+ 메서드 — 자동 실체화 규칙, 편수 내림), `conceptDetail(db, slug)`(정의 마크다운(KaTeX — katex CSS 이미 로드됐는지 확인, 없으면 layout에 추가), 도입 논문(sourcePaperArxivId — 서재 매칭 시 허브 링크, 밖이면 수집 후보 버튼), 내 서재 사용 논문 타임라인(연도순), 지도 개념 모드 링크(/graph?mode=concept)).
- [ ] /concepts: 카드 그리드(이름·편수·도입연도·이미지 있으면 소형). [slug]: 위 상세. mentions 승인 큐는 E-4(크론) 몫 — promoted 개념의 UI 자리만(빈 상태 문구).
- [ ] 커밋: `feat: 개념 렌즈 /concepts — 2편+ 자동 실체화·도입 논문·사용 타임라인 (E-3 §4)`

### Task 10: 지도 딥링크 파라미터 (?task=·?mode=)

**Files:** Modify `src/app/graph/graph3-client.tsx`

- [ ] `?task=slug` → 로드 후 해당 소섹터 중앙각으로 centerAt+해당 myArea 격리 토글 on. `?mode=concept|cluster|actor` → 초기 모드. 기존 ?focus=·?h=와 조합 안전(순서: mode→task→focus).
- [ ] 회귀: E-2 URL 복원·컨트롤 창 동작 유지. 커밋: `feat: 지도 딥링크 ?task=·?mode= — 렌즈 왕복 (E-3)`

### Task 11: 최종 — 통일성 패스·전 화면 검수 목록·문서

- [ ] 전 신규 화면 통일성 자체 패스: 토큰·버튼·여백·타이포 그리드(ui.tsx 기준) — 위반 발견 시 수정.
- [ ] lanes.ts 잔존 참조 실사(milestones 동결 외 0이면 UI export 제거), 전체 tsc·vitest.
- [ ] ROADMAP: E-3 완료 줄·검수 목록(홈 위젯 5·⌘K·내비·/library·허브 헤더/개요/관계·렌즈 2·지도 딥링크·분류 인박스), E-4 잔여 정리.
- [ ] 커밋: `feat: E-3 완성 — 통일성 패스·검수 목록·문서`

---

## Self-Review 결과

- 스펙 커버리지: §1.10(T1·2·3)·§3(T6·7)·§4(T8·9)·§6(T4·5)·재검토 이관 3건(T7) — 갭 없음. mentions 승인 큐·이름 다듬기 LLM·주간 갱신 크론은 E-4로 명시 이월.
- 명칭 일관: myAreas·taskAreaMap·classifyInbox·paperMyArea·lens-queries — 태스크 간 일치.
- 홈 위젯 5종의 질문·근거는 스펙 §6 표가 원천(컴포넌트 주석 의무 — T4).
