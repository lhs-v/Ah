# Paper Wiki 구현 로드맵

스펙: `docs/superpowers/specs/2026-07-04-paper-wiki-design.md`

각 플랜은 단독으로 동작·테스트 가능한 소프트웨어를 만든다. 순서대로 실행한다.

| # | 플랜 | 내용 | 상태 |
|---|------|------|------|
| 1 | `2026-07-04-plan-1-foundation.md` | Next.js 스캐폴드, Postgres+Drizzle, PDF 업로드, 텍스트 추출, arXiv/S2 메타데이터 파이프라인, 라이브러리 UI | 작성됨 |
| 2 | `2026-07-04-plan-2-viewer.md` | PDF.js 뷰어, react-pdf-highlighter 하이라이트/코멘트, 하이라이트 기반 AI 질문 (`src/llm/` 프로바이더 추상화: claude|ollama 전환) | 작성됨 |
| 3 | plan-3-wiki (미작성) | 카파시 패턴 위키: 스키마 문서, ingestion 시 위키 갱신(claude\|ollama 전환), 평가 수집(S2 인용 컨텍스트+OpenReview→"평가와 반향" 섹션), 위키 UI(index/개념/엔티티/백링크), activity_log | 대기 |
| 4 | plan-4-graph-timeline (미작성) | 임베딩(Ollama)+pgvector, 엣지 3종(인용/유사/위키), 그래프 뷰, 히스토리 타임라인 + 이정표 시드(튜링 1950~) | 대기 |
| 5 | plan-5-sharing (미작성) | Auth.js Google 로그인 + 초대 화이트리스트, Cloudflare Tunnel 공유, 하이라이트 작성자 구분 | 대기 |

플랜 2~5는 직전 플랜 완료 후 그 시점의 코드베이스를 기준으로 작성한다.

## 플랜 1 최종 리뷰에서 나온 플랜 2 설계 입력 (필수 반영)

1. **PDF 서빙**: `papers.pdfPath`(호스트 절대경로)를 클라이언트에 노출하지 말 것.
   `/api/papers/[id]/pdf` 라우트로 id → 파일 스트리밍 (나중에 인증도 이 지점에 얹음).
2. **fullText 형태**: 현재 `pages.join("\n\n")`로 페이지 경계가 소실됨. 하이라이트
   앵커링에 페이지 단위 매핑이 필요하면 페이지별 구조화 저장(JSON 컬럼 등)으로 변경
   — 하이라이트 도입 전에 결정해야 함.
3. **캐싱**: 라이브러리 페이지는 force-dynamic(폴링용). 논문 상세/뷰어 페이지는
   별도의 캐싱 결정을 내릴 것.
4. **pdf.js 이중화 주의**: 서버 ingest는 unpdf, 클라이언트 뷰어는 PDF.js —
   서로 다른 빌드이므로 섞지 말 것.
5. **환경변수**: `STORAGE_DIR` (선택, 기본 `storage/pdfs`) — .env.local에 문서화됨.
6. **LLM 프로바이더 추상화** (2026-07-04 사용자 요청): 뷰어 AI 질문은 `src/llm/`
   인터페이스(`complete(prompt, opts)`) + claude/ollama 어댑터로 구현할 것.
   env: `LLM_PROVIDER_QA`(기본 claude), `OLLAMA_MODEL`(기본 qwen3.5:9b).
   플랜 3의 위키 생성(`LLM_PROVIDER_WIKI`)이 같은 인터페이스를 재사용한다.
   목적: 로컬 모델(qwen3.5:9b, 하드웨어 RTX 5070 12GB/RAM 32GB) 품질·성능 비교.
