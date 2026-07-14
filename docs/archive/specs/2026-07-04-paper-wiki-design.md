# AI 논문 위키 (Paper Wiki) — 설계 문서

날짜: 2026-07-04
상태: 검토 중 (사용자 승인 대기)

## 1. 개요

AI 논문 PDF를 업로드하면 메타데이터(출판일, venue, 저자, 소속 기관)를 자동으로 인식하고,
카파시(Karpathy)의 LLM 위키 패턴으로 지식이 축적되며, 논문 간 연관성을 그래프로 보여주는
소규모 공유용(친구/랩실) 웹 서비스.

핵심 참조: [Karpathy LLM Wiki gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f)
— 원본 소스(불변) / 위키 레이어(LLM이 소유·유지보수) / 스키마 문서(관리 규칙) 3층 구조.
논문 1편 ingestion 시 관련 위키 페이지 10~15개를 갱신하고, index와 활동 로그를 유지한다.

## 2. 목표 (MVP)

1. PDF 업로드 → 메타데이터 자동 추출 (arXiv/Semantic Scholar 교차 검증)
2. PDF 뷰어 + 하이라이트/코멘트 + 하이라이트 기반 AI 질문
3. 카파시 패턴 LLM 위키 (논문/개념/엔티티 페이지, 백링크, index)
4. 논문 연관성 그래프 (인용 / 임베딩 유사도 / 위키 공동 참조 3종 엣지)
5. 히스토리 타임라인 — AI 연구 계보를 시간축으로 표시. 튜링 1950을 기본 시작점으로
   한 이정표(milestone) 시드 15~20개 + 업로드 논문이 계보에 자동 배치
6. 소규모 공유: Google 로그인 + 초대 이메일 화이트리스트

## 3. 비목표 (MVP에서 제외, 2단계)

- 위키 lint(모순·고아 페이지 점검), 그림/표 갤러리,
  읽을 순서 추천, 주간 다이제스트, 대규모 다중 사용자 확장

## 4. 기술 스택

- **Next.js (App Router, TypeScript)** — UI + API + 백그라운드 잡 워커 (상시 실행 Node 서버)
- **Postgres + pgvector** — 메타데이터, 위키 페이지, 하이라이트, 임베딩
- **PDF.js + react-pdf-highlighter** — 뷰어와 하이라이트 앵커링
- **LLM 라우팅 레이어** — 작업별 프로바이더(claude | ollama)를 env로 지정, 코드 수정 없이 교체 가능
  - 임베딩·개념 태깅: Ollama (로컬, `localhost:11434`) 고정
  - 위키 작성/갱신·요약(`LLM_PROVIDER_WIKI`)과 뷰어 AI 질문(`LLM_PROVIDER_QA`):
    기본 Claude API, **Ollama로 전환 가능** (로컬 모델 품질/성능 비교 목적).
    Ollama 모델명은 `OLLAMA_MODEL`(기본 `qwen3.5:9b`)로 지정
  - 구현: `src/llm/` 프로바이더 인터페이스 하나(`complete(prompt, opts)`)에
    claude/ollama 어댑터 2개 — 플랜 2에서 QA용으로 최초 구현, 플랜 3에서 위키에 재사용
  - 하드웨어 기준(RTX 5070 12GB VRAM + 32GB RAM): qwen3.5:9b(6.6GB)는 VRAM 상주,
    긴 논문 컨텍스트도 여유. 품질 상향 실험용 후보로 qwen3.5:35b(MoE, 24GB, RAM 하이브리드)
- **외부 API** — arXiv API, Semantic Scholar API (메타데이터, 인용 그래프, 인용 컨텍스트),
  OpenReview API (공개 피어리뷰 — venue 매칭 시)
- **배포** — 사용자 PC(Ollama와 동일 머신)에서 상시 실행, Cloudflare Tunnel로 공유
- **인증** — Auth.js + Google OAuth, 초대 이메일 화이트리스트

## 5. Ingestion 파이프라인 (업로드 시 백그라운드 잡)

1. **저장**: PDF를 로컬 파일시스템에 저장, `papers` 레코드 생성 (상태: processing)
2. **텍스트 추출**: pdf.js로 전체 텍스트 + 첫 페이지 추출
3. **메타데이터 교차 검증**: 첫 페이지에서 제목/저자 추출(LLM) → arXiv + Semantic Scholar
   조회 → 출판일, venue, 저자, 소속 기관, 인용 관계 확보.
   매칭 실패 시 상태를 `needs_review`로 두고 수동 편집 UI 제공
4. **임베딩**: 초록 + 섹션별 임베딩 생성 (Ollama)
5. **평가(reception) 수집**: 외부의 평가 자료를 구조화 수집 —
   - Semantic Scholar 인용 컨텍스트: 인용 논문들이 본문에서 이 논문을 언급한
     스니펫 + 인용 의도(methodology/background/result) + 인용수·영향력 인용수
   - OpenReview 공개 피어리뷰: venue가 ICLR/NeurIPS 등 매칭되면 점수·리뷰 요약
   - (2단계, env 게이트) 웹 검색 기반 블로그/커뮤니티 반응
   - 유명 논문일수록 풍부하고, 신생 논문은 섹션이 비어 있어도 정상
6. **위키 갱신 (카파시 패턴)**: LLM이 논문을 읽고 —
   - 논문 페이지 생성 (TL;DR / 핵심 기여 / 방법 / 한계 / **평가와 반향** —
     수집된 인용 컨텍스트·피어리뷰를 LLM이 "후속 연구는 이 논문을 어떻게
     쓰고 평가하는가"로 요약, 출처 링크 병기)
   - 관련 개념 페이지(RLHF, MoE 등)와 엔티티 페이지(저자, 기관, 모델, 벤치마크) 갱신
   - `[[백링크]]` 유지, index 갱신, activity_log 기록
   - 위키 스키마 문서(관리 규칙)를 시스템 프롬프트로 주입
7. **그래프 엣지 갱신**: 인용(citation) / 의미 유사도(semantic) / 위키 공동 참조(wiki) 엣지 생성

각 단계는 잡 큐(DB 기반 단순 큐)에서 실행, 단계별 재시도, 진행 상황 UI 노출.

## 6. 데이터 모델

- `users` — Auth.js 표준 + 초대 화이트리스트
- `papers` — 제목, 초록, 출판일, venue, arxiv_id, s2_id, pdf_path, 상태,
  kind(uploaded=업로드 논문 / external=인용되었지만 미업로드 / milestone=역사적 이정표)
- `authors`, `organizations`, `paper_authors` (소속 포함, 저자 순서)
- `wiki_pages` — slug, 타입(paper/concept/entity), markdown 본문, 수정 이력(jsonb)
- `wiki_links` — 페이지 간 백링크 (from_page, to_page)
- `edges` — paper↔paper, 타입(citation/semantic/wiki), 가중치
- `highlights` — paper_id, 위치 앵커(react-pdf-highlighter 좌표), 선택 텍스트, 코멘트, 작성자
- `embeddings` — paper_id, 청크, vector (pgvector)
- `paper_reception` — paper_id, 소스(s2_context/openreview), 스니펫/리뷰 텍스트,
  인용 의도·점수, 출처 URL (위키의 "평가와 반향" 섹션 원천, 재수집 가능한 캐시)
- `ingest_jobs` — 단계, 상태, 오류, 재시도 횟수
- `activity_log` — 위키 갱신 이력 (카파시의 log.md 역할, append-only)

## 7. 화면 구성

1. **라이브러리** — 논문 카드(TL;DR, venue/기관 배지, 상태), 검색/필터
2. **논문 페이지** — 좌: PDF 뷰어(하이라이트 + 코멘트 + "AI에게 질문"),
   우: 위키 요약, 개념 링크, 연관 논문 패널
3. **위키** — index 페이지, 개념/엔티티 페이지(백링크 목록, `[[링크]]` 이동)
4. **그래프 뷰** — force-directed(react-force-graph), 엣지 타입 토글, 노드 클릭 → 논문 페이지
5. **히스토리 타임라인** — 시간축(x=출판일)에 이정표와 업로드 논문을 배치.
   이정표는 시드 데이터(튜링 1950 「Computing Machinery and Intelligence」부터
   퍼셉트론 1958, 역전파 1986, LSTM 1997, AlexNet 2012, Attention 2017, GPT-3 2020,
   RLHF 2022 등 15~20개, PDF 없는 milestone 레코드). 업로드 논문은 인용/위키 엣지로
   계보에 연결되어 표시. 시작점은 코드가 아닌 데이터라 이후 1936년 튜링 머신 등
   전사(前史) 추가 가능. 이정표도 위키 페이지를 가진다.

## 8. 오류 처리

- ingestion 각 단계 독립 재시도, 실패 시 `needs_review` 상태 + 수동 편집 UI
- 외부 API(arXiv/S2) 레이트리밋 대응: 지수 백오프, 캐시
- Ollama 미기동 시: 임베딩 단계 대기 + UI 경고 (Claude API 폴백 옵션)
- 위키 갱신 실패는 논문 등록 자체를 막지 않음 (재실행 가능한 독립 잡)

## 9. 테스트

- ingestion 파이프라인 단계별 단위 테스트 (대표 PDF fixture 2~3개)
- 메타데이터 매칭 로직 (arXiv/S2 응답 mock)
- 위키 갱신: LLM 응답 mock으로 페이지/백링크/index 일관성 검증
- 하이라이트 앵커 저장/복원 E2E 1건

## 10. 미해결 질문

- 위키 갱신용 Claude 모델/비용 상한 설정값
- Cloudflare Tunnel vs Tailscale 최종 선택 (친구들 접근 방식에 따라)
- 평가 수집: 인용 컨텍스트 수집 상한(예: 영향력 인용 상위 30개), S2 레이트리밋과의
  균형 (API 키 + 백오프 전제), OpenReview venue 매칭 규칙
