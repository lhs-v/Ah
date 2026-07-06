# Paper Wiki 구현 로드맵

스펙: `docs/superpowers/specs/2026-07-04-paper-wiki-design.md`

각 플랜은 단독으로 동작·테스트 가능한 소프트웨어를 만든다. 순서대로 실행한다.

| # | 플랜 | 내용 | 상태 |
|---|------|------|------|
| 1 | `2026-07-04-plan-1-foundation.md` | Next.js 스캐폴드, Postgres+Drizzle, PDF 업로드, 텍스트 추출, arXiv/S2 메타데이터 파이프라인, 라이브러리 UI | 작성됨 |
| 2 | `2026-07-04-plan-2-viewer.md` | PDF.js 뷰어, react-pdf-highlighter 하이라이트/코멘트, 하이라이트 기반 AI 질문 (`src/llm/` 프로바이더 추상화: claude|ollama 전환) | 구현 완료 |
| 3 | `2026-07-05-plan-3-wiki.md` | 카파시 패턴 위키: 스키마 문서, ingestion 시 위키 갱신(claude\|ollama 전환), 평가 수집(S2 인용 컨텍스트→"평가와 반향"), 위키 UI(index/개념/엔티티/백링크), activity_log, S2 백오프+재시도 | 구현 완료 |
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

## 플랜 2 최종 리뷰에서 나온 플랜 3 설계 입력 (필수 반영)

1. **`getProvider("wiki")` 그대로 사용** — `LLM_PROVIDER_WIKI`만 .env.local에 추가하면 됨.
   `src/llm/`은 손대지 않는다.
2. **문맥 조립 공용화**: `buildAskPrompt`의 pages/[p.N]/fullText 폴백 + 60K자 상한 패턴을
   `buildPaperContext(paper)` 헬퍼로 추출해 QA와 위키가 공유할 것 (중복 파생 금지).
3. **Ollama num_ctx=32768 제약** (E2E에서 실제로 겪은 실패): 기본 4096이면 긴 프롬프트가
   앞에서부터 잘려 모델이 참고문헌만 보게 됨. 여러 논문을 한 프롬프트에 넣는 위키 갱신은
   이 상한(60K자/프롬프트)을 반드시 지키거나 num_ctx를 재산정할 것.
4. **`.env.example` 추가**: LLM_PROVIDER_QA/WIKI, OLLAMA_MODEL, OLLAMA_BASE_URL,
   CLAUDE_MODEL, ANTHROPIC_API_KEY, STORAGE_DIR를 한 파일로 문서화.
5. (플랜 1에서 이월) S2 레이트리밋 백오프 + API 키 + 실패 논문 "재시도" 버튼.

## 플랜 3 최종 리뷰에서 나온 플랜 4 설계 입력 (필수 반영)

1. **paper_reception에 인용 논문 식별자 컬럼 추가** (`citing_arxiv_id`, 가능하면 `citing_s2_id`):
   현재는 url 문자열에만 박혀 있어 인용 엣지의 노드 조인이 불가. S2 응답에 이미 있으므로
   스키마+매핑 변경만으로 됨 (추가 API 비용 없음).
2. **reception의 `intent`(methodology/background 등)를 인용 엣지 타입/가중치 신호로 활용.**
3. **wiki_links(slug 쌍)가 wiki 공동참조 엣지의 원천** — 엣지 구체화 전에 슬러그
   중복(드리프트) 정리 필요 (아래 백로그 참조).
4. **activity_log.action 값 표준화(enum)** — 타임라인 작업으로 writer가 늘기 전에.

## 백로그 (플랜 4 이후 검토)

- **위키 슬러그 드리프트 정리**: qwen이 유사 개념을 다른 슬러그로 생성
  (feed-forward-layer vs feed-forward-network, transformer vs concept-transformer 등).
  관찰 후 정규화 규칙 강화 또는 Claude 위키 생성과 품질 비교.
- **로컬 모델 사실 오류**: 위키 페이지에 소속·venue 하후시네이션 사례 관측
  (Turing-NLG→OpenAI 오귀속 등) — LLM_PROVIDER_WIKI=claude 비교 실험 가치.

- **OpenReview 피어리뷰 수집** (플랜 3에서 제외): venue별 invitation 매칭이 불안정해
  품질 리스크 — S2 인용 컨텍스트만으로 시작하고, 필요성 확인 후 재검토.
- 평가 수집 3단계(웹 검색 기반 블로그/커뮤니티 반응) — 스펙 §5의 2단계 항목.

## 플랜 4 최종 리뷰에서 나온 백로그 (E2E·통합 리뷰 관찰)

- **이정표↔업로드 중복 병합** (우선순위 높음): 시드된 이정표(예: GPT-3 arXiv 2005.14165)를
  사용자가 실제 업로드하면 같은 arxivId의 papers 레코드가 2개(milestone+uploaded) 생겨
  그래프에 2노드·타임라인에 2점으로 표시된다. metadata 스텝에 `TODO(dup)` 주석 있음.
  최소 방어(needs_review 배지 또는 kind 승격) 후, 근본책은 arxivId partial unique + upsert 승격.
  wiki 페이지 slug도 갈림(milestone은 "(GPT-3)" 접미사 포함) — 병합 시 함께 해결.
- **파이프라인 통합 테스트 구멍**: 개별 스텝은 커버되나 makeSteps 전체 체인
  (extract→…→graph) 수렴과 중복 시나리오의 E2E 단위 테스트 없음 — 회귀 방지용 추가.
- **embed/graph 실패 시 파이프라인 정지**: embed 3회 실패(Ollama 다운)하면 마지막 문장인
  reception enqueue가 안 돌아 reception·graph·wiki가 영영 스킵됨(status는 ready 유지).
  스펙 §8 "등록은 막지 않음"은 지키나, 임베딩 실패를 삼키고 다음 스텝으로 넘기려면
  embed/graph 본문을 try/catch로 감싸 항상 enqueue하는 편이 스펙 의도에 부합.
- **엣지 굵기 스케일**: wiki 엣지 weight(공유 개념 수)에 UI 상한 없음 — 페이지 많아지면
  굵기 폭주. graph-client linkWidth에 Math.min 또는 log 스케일.
- **이정표 그래프 고립**: 이정표는 임베딩·s2Id가 없어 semantic/citation 엣지를 못 만들고
  wiki 공동참조만 연결 통로 — 대부분 고립점으로 뜸. 시드에 s2Id/임베딩 부여 검토.
- **미사용 topKSimilar**: `src/embeddings/store.ts`의 topKSimilar가 현재 호출처 없음
  (edges는 자체 semantic 구현) — 죽은 코드면 제거, 쓸 데 있으면 연결.
