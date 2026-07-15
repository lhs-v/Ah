# E-4 · 인사이트·트리아지·크론·최종 마감 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** E 시리즈 마지막 조각 — 분류 완결(트리아지 UI·분화 실행·재개 경로), 증거 기반 인사이트 2종, 노드 카드 최종 고도화, 운영 루틴(주간 갱신·needsLlm 판정), 그리고 전체 UI 전문 리뷰·개선으로 종료(사용자 필수 조건).

**Architecture:** 가드레일 §6.5 준수 — 인사이트는 파생 사본 없이 요청 시 계산(주목 교차만 배치 캐시 테이블 1개, 증거 문장 **참조**로), 수동 판단은 source 구분, LLM은 needsLlm 판정(로컬 Ollama)과 Area 이름 다듬기에만.

**Tech Stack:** 기존 스택 + Ollama(qwen3.5:9b — 로컬, ANTHROPIC_API_KEY 없음).

---

## 실행 규약 (기존 관례 전부 + )

- 브랜치: master에서 `plan-e4-insights-cron-finale` 분기.
- 커밋 프로토콜(Write .git/CM·첫 바이트 239면 BOM=실패 재작성·`git commit -F`·트레일러 Opus 4.8)·UI 통일성(토큰·ui.tsx·기존 문법만)·기존 코드 불신(발견 결함 수정+보고)·리뷰 계획: (1·2·3)·(4·5)·(6·7)·8 묶음 후 opus 결합 리뷰. searchParams Promise. **dev 서버 재시작 시 반드시 트리 킬(taskkill //T) — 좀비 워커 사고(07-15) 재발 방지.**
- **스코프 명시 이월(F 시리즈)**: mentions→개념 승격은 신호원(본문 용어 감지) 미구현으로 이월. 이정표 재설계·플랜 5도 E 밖.

## 확정 계약

- 주목 교차 매칭: 정규화(소문자·공백 축약·구두점 제거) 후 **문자 3-gram 자카드 ≥ 0.35** 또는 정규화 부분 문자열 포함. 대상 쌍: 내 highlights.text ↔ (paperReception.text ∪ citation_mentions.sentence — 같은 논문 스코프). 순수 함수 `crossAttention(highlights, worldSentences)` TDD.
- 교차 캐시: `attention_cross`(paperId·highlightId·source('reception'|'mention')·refId·score·createdAt) — highlights 변경 시 해당 논문만 재계산(허브 로드 시 lazy: 최신 highlight updatedAt > 캐시 max createdAt이면 재계산)[^updatedAt]. 가드레일 예외 사유: 리더 토글이 매 렌더 계산하기엔 문장 수천 쌍 — 논문 스코프 캐시 1테이블, 원문은 참조(refId)만.

[^updatedAt]: 구현: highlights에 updatedAt 부재 — hlCount+createdAt 조합으로 대체, 텍스트 편집=삭제+재생성 경로 커버.
- 다음 읽기 점수: `내부피인용수 * 2 + log10(1+citationCount) + (trendingScore>0 ? 1 : 0)` — 서버 상위 5 후보 → 클라가 reading-store 완독(≥0.9)·진행 중 제외 후 상위 2 표시.
- needsLlm 판정(Ollama): 모델 `qwen3.5:9b`, 입력 = citing/cited 제목+citation_mentions 문장들(≤5)+intents, 출력 JSON `{"tier":"load"|"nominal","confidence":0~1}`. confidence ≥ 0.7이면 적용(tier 갱신·signals.llmJudged=true·needsLlm=false·status는 auto 유지), 미만이면 pending 승격(사람 몫). 배치 상한 회당 20건. 프롬프트는 한국어 금지(모델 영어 판정 안정) — 태스크에 전문 명시.
- 주간 루틴 `/api/cron/weekly` POST: ① CWC 재수확 오래된 순 30편(cwcFetchedAt asc — 리셋 없이 자연 순환) ② S2 계량 재수확 오래된 순 10편 ③ authors 갱신 ④ citations rebuild ⑤ needsLlm 배치 20 ⑥ 진화 제안 재생성 — 결과 JSON 보고(각 카운트). 멱등·부분 실패 허용(각 단계 try/catch·보고에 기록).
- Area 이름 다듬기: split 실행 시 새 Area 기본명 = 지배 태스크명. `/api/classify {refineName: areaId}` 선택 호출 시 Ollama로 2~4자 한국어명 제안(적용은 사용자 — 인박스 아님, 즉시 응답으로 제안만).

## File Structure

- Create: `src/app/inbox/page.tsx`(+행 컴포넌트) — 통합 트리아지. `src/classify/evolution.ts` — 분화·병합 실행. `src/insights/cross-attention.ts`(+캐시 스키마) — 주목 교차. `src/insights/next-read.ts`. `src/app/api/cron/weekly/route.ts`. `src/citations/llm-judge.ts`(+`src/llm/ollama.ts` 재사용 — 기존 Ollama 클라이언트 위치 확인). 
- Modify: `secondary-row.tsx`(인박스 링크·다음 읽기), `paper-tabs.tsx`·하이라이트 탭(교차 배지), `reader-shell.tsx`·`link-layer.tsx`(세상의 밑줄 토글 — 기존 fuzzy 국소화 재사용), `lineage-card.tsx`(최종 고도화), `nav.tsx`(인박스 항목+뱃지).
- 스키마: `attention_cross` 1테이블(0016).

---

### Task 1: 통합 트리아지 /inbox

- [ ] `/inbox` 페이지: 섹션 4 — ① 미매핑 태스크 26(태스크명+Area 8 선택+승인/거부 — 승인 시 payload.myAreaId 채워 기존 API 호출) ② 미분류 논문 14(제목 링크+후보 태스크 표시+태스크 검색 선택(86종 datalist)+승인/거부) ③ 진화 제안 3(내용 요약+승인(Task 2 실행 연결)/거부) ④ 메타 미해소·영구 실패 논문(status needs_review 또는 failed&&!pdfPath — Task 3 재개 버튼 자리). 클라 컴포넌트+기존 API, 처리 후 행 제거(optimistic).
- [ ] `nav.tsx`에 "인박스(N)" 항목(pending 총계 뱃지 — 서버 컴포넌트 조회), `secondary-row.tsx` "분류 대기" → /inbox 링크(데드엔드 해소).
- [ ] 테스트: 승인 API 왕복은 기존 my-areas 테스트가 커버 — UI는 SSR 200+헤드리스 승인 1건 실측(미매핑 1건을 실제 승인해 taskAreaMap 반영·지도 색 변화 확인).
- [ ] 커밋: `feat: 통합 트리아지 /inbox — 미매핑·미분류·진화 제안·재개 대기 (E-4)`

### Task 2: 분화·병합 실행 (`src/classify/evolution.ts` TDD)

- [ ] `executeSplit(db, proposalId)`: payload 분화선(태스크 상위 2군) → 새 myArea 생성(slug=지배 태스크 slug 접두, name=지배 태스크명, hue=미사용 팔레트 슬롯, position=말미). **활성 Area 9개 초과 시 에러 반환**("병합 먼저" — 상한 8 강제, misc 제외 계산). 대상 태스크들 taskAreaMap 재배치(source 유지). 제안 행 approved.
- [ ] `executeMerge(db, proposalId)`: 위축 Area의 taskAreaMap 전부를 payload.neighborSlug Area로, myArea.status='merged'. 멱등(이미 merged면 no-op).
- [ ] PGlite 테스트: split 상한 강제·재배치 정확·merge 멱등·paperMyArea 즉시 반영(조인 결과).
- [ ] /api/classify approve가 split/merge kind일 때 이 함수들 호출. /inbox ③ 연결.
- [ ] 커밋: `feat: 분화·병합 실행 — 상한 8 강제·taskAreaMap 재배치 (E-4 §1.10)`

### Task 3: 재개 경로

- [ ] needs_review: /inbox ④에서 arxivId 수동 입력(또는 S2 제목 재검색 버튼) → papers 갱신+metadata 잡 재인큐 API(`/api/papers/[id]/retry {arxivId?}`). failed&&!pdfPath: PDF 파일 업로드 폼(기존 attach-pdf 재사용) 링크.
- [ ] 테스트: retry API가 잡 재인큐·중복 인큐 방지(PGlite).
- [ ] 커밋: `feat: 재개 경로 — needs_review 재큐잉·실패 논문 수동 진입 (E-4)`

### Task 4: 주목 교차 (인사이트 1)

- [ ] 스키마 `attention_cross`(0016) + `crossAttention` 순수 함수(확정 계약 매칭) TDD(양성·음성·임계 경계 케이스).
- [ ] `ensureCrossFor(db, paperId)` — lazy 재계산(허브 로드 시). 허브 하이라이트 탭: 배지 "세상의 인용 N회 근접"(행별)+클릭 시 해당 세상 문장 팝오버(기존 팝오버 문법).
- [ ] 리더 "세상의 밑줄" 토글(툴바 — 기존 버튼 문법): paperReception.text들을 기존 link-layer fuzzy 국소화로 본문에 은은한 밑줄(teal 점선 1px·α 낮게), 토글 off 기본. 국소화 실패 문장은 조용히 생략.
- [ ] 커밋: `feat: 주목 교차 — 내 밑줄×세상의 인용(배지·세상의 밑줄 토글) (E-4 §5)`

### Task 5: 다음 읽기 (인사이트 2)

- [ ] `next-read.ts`(점수 공식 순수+서버 후보 5) TDD → home-data에 편입, `secondary-row` 상단 또는 ContinueCard 하단에 "다음 읽기" 1~2편(클라 필터 — reading-store 제외). 근거 표기(위젯 주석+행에 "서재 인용 N·세계 N" 한 줄).
- [ ] 커밋: `feat: 다음 읽기 제안 — 서재 중심성×미읽음×트렌딩 (E-4 §5)`

### Task 6: 노드 카드 최종 고도화 (예약 이행)

- [ ] lineage-card 재구성(정보 위계): 헤더(제목·연도·myArea 색 스트립)+계량 1줄+**태스크·코드★·모델 칩 1줄**+관계 요약(유래·파급 각 Top3 — 기존 목록 압축, 문맥 문장 1개 툴팁)+주목 교차 수(있으면)+행동 줄(허브 열기·계보만(G)·비교 추가·[+수집](스텁)). 카드 폭·토큰 불변, 스크롤 최소화(접이식 관계).
- [ ] E-2 예약 확인: 데이터는 전부 G2Node+stats+기존 lineage — 신규 fetch 최소(교차 수만 stats 편입 or 생략 가능하면 카드 자체 fetch 1).
- [ ] 커밋: `feat: 노드 카드 미니 허브화 — 위계 재정리·칩·관계 압축·행동 줄 (E-4 예약)`

### Task 7: 운영 루틴 — needsLlm 판정 + 주간 갱신

- [ ] `src/llm/` 기존 Ollama 클라이언트 확인(위키 시절 것 — 없으면 최소 fetch 래퍼 신설, OLLAMA_URL env). `llm-judge.ts`: 확정 계약 프롬프트(영어)+JSON 파싱 방어(비 JSON → skip)+`judgeBatch(db, limit=20)`(needsLlm=true 대상, confidence 분기 적용). **Ollama 미가동 시 전체 skip·보고**(에러 아님). PGlite 테스트는 판정 함수 목으로(적용 로직만 — confidence 분기·signals 기록).
- [ ] `/api/cron/weekly`: 확정 계약 6단계 try/catch 순차, 결과 JSON. 실행은 수동 POST(하니스 크론 등록은 사용자 결정 — 보고서에 옵션 제시).
- [ ] dev에서 1회 실측: weekly 호출 → 각 단계 카운트 보고(needsLlm은 Ollama 가동 여부에 따라 실판정 or skip — 가동 중이면 판정 3건 샘플의 tier·confidence 보고).
- [ ] `/api/classify {refineName}` — Ollama 이름 제안(가동 시).
- [ ] 커밋: `feat: 운영 루틴 — needsLlm Ollama 판정·주간 갱신 엔드포인트·이름 다듬기 (E-4 §7)`

### Task 8: 최종 UI·레이아웃 전문 리뷰·개선 (사용자 필수 조건)

- [ ] **opus 전문 리뷰 서브에이전트**(구현 아님): 전 화면(홈·/library·/graph·허브(리더+탭 4)·/tasks·[slug]·/concepts·[slug]·/inbox·/gaps·/authors·⌘K) SSR+헤드리스 스크린샷 순회 — ① 토큰·버튼·여백·타이포 통일 위반 ② 정보 위계(첫 3초에 읽히는가) ③ 클릭 타깃·포커스·aria ④ 라벨 명료성(한국어 일관) ⑤ 밀도(난잡 지점). 화면별 판정표+수정 목록(우선순위) 산출.
- [ ] 수정 서브에이전트가 목록 반영(구조 변경은 보수적 — 스타일·라벨·위계 위주), 재확인.
- [ ] 커밋: `polish: 최종 UI 전문 리뷰 반영 — 통일·위계·접근성 (E-4 §8, E 종료 조건)`

### Task 9: 문서·E 시리즈 종료

- [ ] 전체 tsc·vitest·주요 SSR. ROADMAP 전면 갱신: E 시리즈 완료표(E-1~4 한 줄씩), 살아있는 논의(이정표·플랜5·F 후보: mentions 신호원·트리아지 상시 운영), 검수 목록(E-4분: 인박스 승인 왕복·분화 실행·세상의 밑줄·다음 읽기·카드·weekly). 스펙 §7에 완료 표시.
- [ ] 커밋: `docs: E 시리즈 종료 — E-4 완료·F 후보 정리`

---

## Self-Review

- 스펙 §5(교차·다음읽기·빈틈은 E-3에서 통합 완료)·§1.10 잔여(분화 실행·트리아지)·§7 E-4 항목·사용자 필수 조건(최종 UI 리뷰) — 전부 태스크 배정. mentions 승격은 신호원 부재로 F 이월 명시(스펙 §7 주석 갱신은 T9).
- 가드레일: attention_cross만 캐시(사유 명시·참조 저장)·나머지 무저장. source 구분 유지(paperTasks manual 보존 — Task 2 재배치도 source 불변).
- 명칭: crossAttention·ensureCrossFor·executeSplit/Merge·judgeBatch — 태스크 간 일치.
