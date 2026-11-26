# 문서 목록

무엇을 어디서 찾나. 정본은 세 가지다.
- **구조**: [`ARCHITECTURE.md`](ARCHITECTURE.md)
- **화면별 규칙**: 아래 스펙의 해당 절
- **설치·운영**: [`2026-11-18-ah-handoff/README.md`](2026-11-18-ah-handoff/README.md)

플랜과 검토 기록은 그때의 역사다. 지금과 다르면 정본이 이긴다. 일하는 규칙은 저장소 맨 위 [`../AGENTS.md`](../AGENTS.md)에 있다.

## 정본

| 문서 | 무엇 |
|---|---|
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | 도메인 지도(코퍼스·리더·지식 파이프라인·엔티티·지도·운영)·통합 계약·위험 대장·최근 변경 기록. 코드를 고치기 전에 읽는다 |
| [`2026-11-18-ah-handoff/README.md`](2026-11-18-ah-handoff/README.md) | 다른 컴퓨터에 설치하기 · 환경 변수 · 웹·데몬 띄우기 · LLM 공급자 · PDF 다시 받기 · MCP 커넥터 · 함정 · 최신으로 올리기 |

## 화면·기능별 스펙(`superpowers/specs/` — 날짜순)

스펙은 그 기능을 처음 만들 때 쓰고, 그 뒤 바뀐 규칙도 같은 스펙의 새 절(또는 "결정 변경" 표)에 덧붙인다. 한 기능의 규칙은 한 스펙에 모은다.

| 스펙 | 다루는 것 |
|---|---|
| `2026-07-15-benchmark-redesign-design.md` | 개인 서재 중심 논문 허브의 출발점(특이점 지도·렌즈) |
| `2026-07-19-venue-galaxy-map-design.md` | 출처 지도(은하수 배치) |
| `2026-07-20-card-spotlight-ignite-design.md` · `2026-07-20-card-system-redesign-design.md` | 지도 카드 체계와 호버·클릭 점화 |
| `2026-07-22-g-series-design.md` | 기반 감사·통일·확장 구조(G 시리즈) |
| `2026-07-23-h-paper-agent-design.md` | 논문 에이전트 — 정리 노트·연결 제안·추천 루프 |
| `2026-08-04-concept-enrichment-design.md` | 개념·태스크 페이지 보강(Pass D, `enrich` 잡) |
| `2026-08-12-benchmark-entity-design.md` | 벤치마크·데이터셋 엔티티 |
| `2026-08-15-verification-line-design.md` | 검증 라인(V 큐) — 벤치마크 검증기 |
| `2026-08-22-e-extension-readiness-design.md` | 엔티티 kind 디스패치·채널·검증기 범용화 |
| `2026-09-06-author-entity-design.md` | 저자 엔티티 — 검증기·프로필 페이지·신원 |
| `2026-09-17-institution-entity-design.md` | 기관 엔티티 — 정규화 원장·이동·자리 한 벌(§15~§17: 첫 쪽 소속·사람·기관·때 용어집) |
| `2026-09-17-llm-provider-codex-design.md` | LLM 공급자 이중화(claude ↔ codex)·정책·폴백 |
| `2026-09-19-inbox-journey-design.md` | 논문 한 편의 정리 여정·즉시 처리 데몬·한도 일시정지 |
| `2026-09-20-concept-layer-design.md` | 개념 층 자동화 — 자동 승인·큐레이터 |
| `2026-09-20-home-proportions-design.md` | 홈 비율(레이아웃 값의 정본 `src/app/home/home-scale.ts`) |
| `2026-09-23-job-runner-design.md` | 잡 실행 구조 — 레지스트리·단일 실행기·시간당 상한·`/status/jobs` |
| `2026-09-24-anchor-bundle-design.md` | 앵커(지도와 목록이 논문을 나누는 기준 주제) |
| `2026-09-24-entity-map-design.md` | 기관·저자 렌즈 — §9 사람 보기(지도 `기관·저자로 찾기`) |
| `2026-10-02-home-spotlight-design.md` | 홈 스포트라이트 카드 모듈 |
| `2026-10-04-inbox-hub-design.md` | 인박스 — 사람 판단 한 곳(여섯 흐름) |
| `2026-10-19-chat-capture-mcp-design.md` | Claude 대화에서 서재로 — MCP 포착·관심 모델 |
| `2026-10-21-journal-design.md` | 관측 일지 — 서재가 언제 어떤 질문으로 자랐나 |
| `2026-10-21-recommendation-design.md` | 이번 주 추천 |
| `2026-10-23-graph-ux-design.md` | 지도 UX — 폴드 시트·연출·별 겹침·구도·별빛 띠·혜성 기준·**§12 카드 정체(요약·저자·기관·소개·소속·사람)** |

## 그 밖

| 자리 | 무엇 |
|---|---|
| `superpowers/plans/` | 사이클마다의 구현 플랜(42개 — 역사 기록, 태스크 단위) |
| [`2026-11-18-map-views-review/README.md`](2026-11-18-map-views-review/README.md) | 지도 보기 탭 구조 검토(목적과 레퍼런스) |
| [`audit-findings.md`](audit-findings.md) | 2026-07-22 감사 46건(역사 — 현행 대장은 ARCHITECTURE §4) |
| `archive/` | 걷어낸 옛 스펙·플랜 |
| `diagrams/` | 구조 그림 |
| `../reports/` | 결과물(실측 화면·조사 근거·보고) — git 밖, 운영 기기에만 있다 |
