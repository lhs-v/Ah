# Paper Wiki 구현 로드맵

스펙: `docs/superpowers/specs/2026-07-04-paper-wiki-design.md`

각 플랜은 단독으로 동작·테스트 가능한 소프트웨어를 만든다. 순서대로 실행한다.

| # | 플랜 | 내용 | 상태 |
|---|------|------|------|
| 1 | `2026-07-04-plan-1-foundation.md` | Next.js 스캐폴드, Postgres+Drizzle, PDF 업로드, 텍스트 추출, arXiv/S2 메타데이터 파이프라인, 라이브러리 UI | 작성됨 |
| 2 | `2026-07-04-plan-2-viewer.md` | PDF.js 뷰어, react-pdf-highlighter 하이라이트/코멘트, 하이라이트 기반 AI 질문 (`src/llm/` 프로바이더 추상화: claude|ollama 전환) | 구현 완료 |
| 3 | `2026-07-05-plan-3-wiki.md` | 카파시 패턴 위키: 스키마 문서, ingestion 시 위키 갱신(claude\|ollama 전환), 평가 수집(S2 인용 컨텍스트→"평가와 반향"), 위키 UI(index/개념/엔티티/백링크), activity_log, S2 백오프+재시도 | 구현 완료 |
| 4 | `2026-07-06-plan-4-graph-timeline.md` | 임베딩(Ollama, jsonb+JS 코사인), 엣지 3종(인용/유사/위키), 그래프 뷰, 히스토리 타임라인 + 이정표 시드(튜링 1950~) | 구현 완료 |
| 4.1 | `2026-07-07-milestone-hydration.md` | 이정표 PDF 실물화: arXiv 있는 11개 부팅 시 자동(fetch_pdf 스텝), arXiv 없는 6개 지정 업로드. 위키 paperId 기준 upsert(중복 방지) | 구현 완료 |
| A | `2026-07-09-plan-a-corpus.md` | 코퍼스 구축: 2013~2025 96편 큐레이션(arXiv 대조)·seedCorpus·kind 정리(milestone 폐기→isMilestone 분리)·구 이정표 삭제/강등 | 구현 완료 |
| C-1 | `2026-07-11-plan-c1-relations-milestones.md` | 관계 복구: references 스텝·citation/wiki 엣지 0 수리(491/306 실측 복구)·judge 번호 매핑+ref 문법 강제(제안 8건 실측) | 구현 완료 |
| C-2 | `2026-07-12-plan-c2-moe-neural-map.md` | 중복 병합(2쌍 해소+metadata 승격) + MoE 신경망 지도(시간축×레인·뉴런·등뼈·발화·신생 글로우·검색 디밍·/api/graph) + 타임라인 폐지 | 구현 완료 |
| B | `2026-07-10-plan-b-milestone-proposals.md` | 이정표 제안 시스템: 사전 필터→LLM 판정(promote/demote/add)→승인/거절, 평가 런(auto ready+5·인제스트 유휴 게이트/manual), /milestones 인박스, 라이브러리 ★·배지 | 구현 완료 |
| C-3 | `2026-07-12-plan-c3-growth-rings.md` | 성장 나이테 지도: 방사형 재구현(반지름=시간 등면적·각도=군집·hue=분야), 개념 버블·이정표 나선 등뼈, 클릭 시 계보 3방향 동시 점화(조상 금·후손 청록·동시대 밴드)+4악장 안무·흐름 대시(A안), edge_insights(0007)+LLM 영향 인사이트 온디맨드, 전역 도구(검색·연대 브러시·범례 필터·재정렬·성장칩), graph2-client/view2 제거 | 구현 완료 |
| D-1 | `2026-07-13-plan-d1-citation-pipeline.md` | 결정론 인용 파이프라인: 3층 키 탐지(arXiv→제목 지문→퍼지 국소화)·2티어(하중/명목)+삼각형 할인·citations 1급 진실(0008)·대사 인박스(/reconcile, 거절 영구 억제)·S2 신호 백필(intents·isInfluential)·rebuild=빌드+전 논문 edges 재파생. 잉크 3.1: 시간 존중 라우팅·6분절 테이퍼·등급 α·시대 띠 통일 문법·연도 눈금 3층·호버 0악장·드래그 링 슬라이드·계보 신호 뱃지. 스펙 `2026-07-13-citation-wiki-redesign.md` §1~5·§8 | 구현 완료 |
| D-2a | `2026-07-14-plan-d2a-harvest-entities.md` | 수확·실체: 0009/0010(계량 9컬럼·references 실체 6컬럼·저자 s2AuthorId 정체성), S2 수확 확장(tldr·oa·연도 히스토그램·authorId), resolveAuthor(분열 해소), 배치 수확 /api/harvest(멱등·재개·paceMs 노브), 노드 스케일=실제 인용수 log, 계량 노출(홈·상세·수용 곡선), /authors Top10, 무필드 레인=이웃 다수결. 스펙 `2026-07-14-d2-harvest-collect-wiki2.md` §2 | 구현 완료 (수확 운영 진행 중 — 아래 노트) |
| D-2b | `2026-07-14-plan-d2b-collect-viewer.md` | 확장 루프·뷰어 2.0 1군: 참고문헌 3상태 탭·collectPaper·fetch_pdf URL 폴백·빈틈 패널·textmap 포팅·인용 팝오버(티어 뱃지+실체 카드+수집, SHORT_FP 단일 원천)·Figure 호버 미리보기·/graph?focus= — 스펙 §3·§5.1 | 구현 완료 |
| D-2u | `2026-07-14-plan-d2u-dark-unified-ux.md` | 다크 통일·정보 시인성: 토큰(globals.css)+공용 부품(PaperMetaLine·TierBadge·MetricStrip), 홈 행 문법·정렬, 상세 3층(히어로·접이식 원문·정보 탭 — 개요 탭=D-2c 위키 예약석), 보조 페이지·뱃지 단일화. S2/alphaXiv 패턴 조사 기반, 사용자 승인 설계 | 구현 완료 |
| D-2r | `2026-07-14-plan-d2r-library-reader.md` | 서재·리더 2.0: 홈=내 서재(3줄 행·검색·레인 칩·이어읽기), **rph 제거→pdfjs 직접 코어**(Pdfreader 전면 이식 — 렌더 큐·textmap 승격), 하이라이트 2.0(4색·rects·카드 팝오버·AI 스레드 융합·0011), in-PDF 코퍼스 인용 마킹(하중 금 밑줄·보유 청록 점선)·미리보기 열 인지 크롭, 목차·검색·미니맵·진행/이어읽기·단축키·다크 필터·포커스 룰러·md 내보내기 | 구현 완료 (육안 E2E 대기) |
| D-2c | plan-d2c-wiki-2.0 (미작성) | 위키 2.0: mentions 적립→N편 승격(개념=뷰), 임베딩 해소, lane→topic→concept 계층, Claude 루틴(lint·needsLlm 76건·계량 주기 갱신), 인사이트 부활(증거 기반), 피인용 하이라이트, 위키 index 재구성 — 스펙 §6·§7·§8·§3.5 2군 | 대기 |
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

- ~~**이정표↔업로드 중복 병합**~~ (**해소 2026-07-12, 플랜 C-2**: 부팅 dedupe가 기존 2쌍 병합 + metadata 병합 승격이 재발 차단. arxivId unique 인덱스는 다중 프로세스 전환 시로 보류 — 전 유입 경로에 앱 가드 완비. 원문:) 시드된 이정표(예: GPT-3
  arXiv 2005.14165)를 사용자가 *일반 업로드*로 올리면 여전히 같은 arxivId의 papers 레코드가
  2개(milestone+uploaded) 생겨 그래프 2노드·타임라인 2점으로 표시된다. metadata 스텝에
  `TODO(dup)` 주석 있음. 근본책은 arxivId partial unique + upsert 승격.
  - *완화된 부분*: **이정표 지정 업로드**(milestone-hydration) 경로는 기존 레코드에 PDF를 붙여
    중복을 원천 차단한다. 또 위키 생성이 이제 slug 충돌 시 접미사로 유일화해(하이재킹·throw 방지)
    두 페이지를 보존한다(src/wiki/generate.ts, `paper-{slug}-{paperId}`). 병합 시 이 접미사 페이지도 정리 대상.
- **파이프라인 통합 테스트 구멍**: 개별 스텝은 커버되나 makeSteps 전체 체인
  (extract→…→graph) 수렴과 중복 시나리오의 E2E 단위 테스트 없음 — 회귀 방지용 추가.
- **embed/graph 실패 시 파이프라인 정지**: embed 3회 실패(Ollama 다운)하면 마지막 문장인
  reception enqueue가 안 돌아 reception·graph·wiki가 영영 스킵됨(status는 ready 유지).
  스펙 §8 "등록은 막지 않음"은 지키나, 임베딩 실패를 삼키고 다음 스텝으로 넘기려면
  embed/graph 본문을 try/catch로 감싸 항상 enqueue하는 편이 스펙 의도에 부합.
- **엣지 굵기 스케일**: wiki 엣지 weight(공유 개념 수)에 UI 상한 없음 — 페이지 많아지면
  굵기 폭주. graph-client linkWidth에 Math.min 또는 log 스케일.
- **이정표 그래프 고립** (*부분 해소 2026-07-07*): arXiv 있는 이정표 11개는 milestone-hydration으로
  실물화되면 임베딩·s2Id를 얻어 semantic/citation 엣지가 생긴다. arXiv 없는 6개(튜링·퍼셉트론 등)는
  지정 업로드 전까지 여전히 고립점. 자동 실물화가 아직 안 돈 상태(부팅 직후)에서도 잠시 고립.
- **미사용 topKSimilar**: `src/embeddings/store.ts`의 topKSimilar가 현재 호출처 없음
  (edges는 자체 semantic 구현) — 죽은 코드면 제거, 쓸 데 있으면 연결.

## milestone-hydration(4.1) 리뷰에서 나온 백로그

- **fetch_pdf 실물화의 미세 크래시 틈**: fetch_pdf가 PDF 저장에는 성공했으나 extract enqueue
  직전 크래시하면, 재부팅 시 pdfPath가 이미 있어 fetch_pdf를 다시 안 넣고 extract도 안 걸려 정지.
  기존 업로드 파이프라인에도 동형으로 존재. resetStaleJobs/수동 재트리거로 커버되나 근본 해결 아님.
- **rename 시 inbound backlink stale**: 위키 paper 페이지 slug가 바뀌면(실물화) 그 페이지를
  `toSlug`로 가리키던 다른 페이지의 wiki_links가 옛 slug를 가리켜 잠시 끊긴다. 링크 대상이
  사람이 읽는 title-slug이고 paper 페이지는 링크 *대상*이 드물어 실효 영향은 작음(재생성 시 자가치유).
- **graph/edges.ts 주석 드리프트**: `wikiCorefEdges`의 "제목 변경으로 중복 페이지가 남을 수 있어
  최신 하나를 고른다" 주석이 이제 paperId 기준 rename과 어긋남 — 두 파일의 멘탈모델 정합화 필요.
- **arXiv 없는 이정표 자동 수집 미지원**: 6개(튜링·퍼셉트론·역전파·LSTM·AlexNet·GPT-2)는
  arXiv에 없어 지정 업로드로만 실물화 가능. Nature/S2 등 외부 URL 수집은 저작권·파서 안정성으로 제외.
- **자동/수동 실물화 경쟁 → 이중 extract**: fetch_pdf 잡이 아직 pending/백오프 중일 때 사용자가
  같은 이정표에 지정 업로드하면(AttachPdf UI는 pdfPath 없으면 계속 노출), attach가 extract를
  넣고 이후 fetch_pdf가 pdfPath 이미 있음을 보고 두 번째 extract를 넣는다. 단일 워커라 순차
  실행되고 하위 스텝이 전량교체/upsert/rebuild라 데이터는 자가치유(중복 LLM 위키 생성 1회 낭비뿐).
- **fetch_pdf 영구 실패 논문의 AttachPdf 도달 불가** (플랜 A Task 6 리뷰, 2026-07-10): 위키 페이지는
  wiki 스텝(파이프라인 마지막)에서만 생기므로, fetch_pdf가 영구 실패한 코퍼스 논문은 위키 페이지가
  없어 AttachPdf(수동 구제 통로)에 닿을 수 없다. RetryButton으로 재시도는 가능하나 영구 불가 논문
  (철회·ID 오류)은 구제 불가 — papers/[id] 페이지(status=failed && !pdfPath)에 수동 업로드 진입점 추가 필요.

## 그래프 시각화(2026-07-07 graph-visual-encoding) 이후 백로그

- **그래프 분야 색(밀도 기반 군집)**: 노드 색을 "분야"로 칠하려면 임베딩 밀도 군집(HDBSCAN 등)이
  적합("커지면 쪼개짐"이 내장, k 불필요). 단 소규모(수십 편 이하)에선 밀도가 안 나와 대부분 미분류(회색)로
  뜨므로, 논문이 50~80편 이상 쌓이면 활성화. 그 전엔 색=반향 농도 유지(현 구현). 재군집 시 색이 흔들리지
  않도록 색 안정화(군집↔색 매핑 고정) 보정 필요.
- **citation/wiki 엣지가 실측 0**: E2E(이정표 17 + 업로드 2)에서 엣지 34개가 전부 semantic이고
  citation·wiki는 0개. 원천 데이터는 있음(reception 228행에 citing 식별자 s2 228/arxiv 143,
  논문 위키가 개념 65회 링크). 원인 추정 — citation: 인용한 논문이 우리 DB 노드로 존재해야 매칭되는데
  대부분 범위 밖; wiki: 각 논문 위키가 개념 slug를 다르게 생성(슬러그 드리프트)해 공유 교집합이 안 생김.
  그래프를 semantic 헤어볼에서 벗어나게 하는 핵심 — citationEdges/wikiCorefEdges 매칭 로직 진단 필요.

## 플랜 B 운영에서 나온 백로그 (2026-07-11)

- ~~**첫 평가 런 제안 0건**~~ (플랜 C-1에서 해소 — 번호 매핑 + JUDGE_FORMAT ref required 문법 강제 + 드랍 카운트. 2026-07-12 8건 생성 실측): 후보 20개 → qwen 판정 → 전부 드랍. 의심 원인 — LLM이 후보 UUID를
  정확히 에코하지 못해 parseDecisions의 후보 밖 차단에 전멸했을 가능성(이정표 0 상태에서 전원
  keep은 부자연). 해법 후보: 후보를 [1..N] 번호로 제시하고 번호→id 매핑, 또는
  LLM_PROVIDER_MILESTONE=claude 비교. stats에 드랍 사유 카운트 추가하면 진단 쉬워짐.

## 플랜 C-2 이후 백로그 (2026-07-12)

- **v1 그래프 잔재 제거**: src/graph/query.ts(loadGraph)·force-config의 forceConfig/linkDistance는
  프로덕션 소비자 0(테스트만 참조, nodeRadius만 공용). 안정화 후 삭제.
- **모바일 마감**: 터치 타깃 44px(현 40/24px), 좁은 화면 하단 시트 — 앱 착수 시 우선.
- **노드 hover 메타(lane·연결·반향)의 탭 경로**: papers/[id] 상세에 동일 정보 노출.

## 플랜 C-3 이후 백로그 (2026-07-13)

**C-4 예약 (스펙 §11 — "데이터가 제안한다" 계열):**
- **자동 분야 분화**: 한 분야 임계(15편+) 초과 또는 부채꼴 분열 시 LLM이 하위 분야
  (예: Agent → memory·planning·tool-use)와 논문 배정을 제안(이정표 제안과 동형 루프,
  개념 버블이 후보의 유충) → 사용자 승인 → lanes.ts 갱신. 색은 부모 hue 변주.
- **빈틈 탐지**: 코퍼스 다수가 공통 인용하는 미보유 논문을 paper_references에서 집계 →
  "수집 후보 Top N" 패널 → add 제안 신호원.

**스펙 대비 잔여 (범위 축소분·설계 유보분):**
- **semantic·wiki 링크가 force 인력으로 미배선**: renderData가 cites만 담아
  시뮬레이션에 들어감(게이트는 D-1에서 w≥3 → tier=load로 교체) — 스펙 §2 "보이지 않는 인력"(주제 군집 응집)은
  초기 각도(분야 기준각)만으로 근사 중. 군집 응집이 약하면 semantic 링크를 렌더 투명·force 전용으로 주입 검토
  (graphData 변경은 시뮬 재시작을 부르므로 초기 로드 시점에만).
- ~~**시맨틱 줌(잉크 예산의 줌 연동)**~~ (**부분 해소 2026-07-14, D-1**: 눈금 3층이 tickLevels(zoom)로
  줌 연동되고 상시 잉크가 tier=load로 상한됨. 잔여: 엣지 밀도 자체의 줌 함수화 — 코퍼스가 커져 load만으로도
  과밀해지면 재론).
- **이정표 제안 마커**(지도 위 pending 점멸 + 카드 승인/거절): 미승인 제안 8건 처리 후.
- **cites 전체 토글·semantic/wiki 디버그 선·시선 유도 팬(§6 토글류)**: 미구현.
- **해제 되감기(§7 역재생 250ms)**: 즉시 해제로 단순화 — 모션 불만 시 재론.
- **펼치기(unroll) 토글**(§10 기각): 실사용에서 정밀 시간 비교 욕구 실증 시 부활.
- **개인 발자국 레이어**(§11 보류): 명시적 "읽음 상태" 정의가 선행 조건.

**품질 리뷰 부채 메모 (동작엔 문제 없음):**
- 카드 열림 중 매 프레임 개념 헐·등뼈 재계산 — 좌표 수렴 후 useMemo/캐시화 여지.
- graph3-client.tsx 전역 도구 UI(~55줄) `<GraphTools>` 프레젠테이션 컴포넌트 분리 여지.
- lineage GET이 존재하지 않는 paperId에도 빈 계보(200)를 반환 — 부재와 빈 계보 구분 없음(실해 낮음, insights POST는 502로 정직).
- force-config.ts의 forceConfig·linkDistance는 자기 테스트만 참조하는 사어 — v1 잔재 제거와 함께 삭제.

## 플랜 D-1 이후 백로그 (2026-07-14)

**운영 후속:**
- ~~**S2 429 잔여 4편 재수집**~~ (**D-2a 수확 운영으로 대체 07-14** — 아래 "D-2a 수확 운영 노트" 절차가
  전편을 덮는다. 원문:) Genie·Llama 2·The Illusion of Thinking·YOLO가 refetch 2회 모두 429로 stale.

## D-2a 수확 운영 노트 (2026-07-14 — 병합 시점 진행 중)

수확(§2.5)은 **멱등·재개 가능**: 실패한 논문은 s2FetchedAt=null로 남아 재호출 시 최우선 처리.
병합 시점 상태: **3/96 수확 완료** — S2 키가 초기 무페이싱 폭주(수정 전) 여파로 징벌성 쿨다운
(단일 요청도 429, 키/무키 동일). 재개 절차:
1. dev 서버 기동 후 `POST /api/citations... /api/harvest {"limit":4,"paceMs":3000}` 를 remaining≤1까지 반복
   (429 다발 시 paceMs 5000·간격 확대. storage/harvest-run.log 전례 참고).
2. 완료 후: `POST /api/harvest {"authors":true}` (Top 저자 hIndex 패스) → `POST /api/citations/rebuild`
   (새 refs 신호로 티어 재계산) → 검증 SQL(플랜 D-2a Task 7).
3. 주기 갱신은 D-2c의 Claude 크론 루틴이 이 엔드포인트를 주 1회 호출하는 형태로 정착 예정.
- **대사 인박스 잔여 ~25건 트리아지(사용자)**: 지배 오탐 모드 = 피인용 1저자 성이 이웃 유사 항목의
  공저자로 등장(Llama 2 vs LLaMA, Qwen 형제 리포트) + 일반 스템이 70% 통과. 수동 처리 규모로 수렴됐으나
  더 조이려면 항목 선두 성(entry-leading) 요구 또는 특이 토큰 가중 — 인박스가 다시 불어나면 착수.

**각도 배치 전면 재설계 예약(2026-07-14, 사용자 결정)**: 균등 7분할 → 논문 수 비례 배분(등면적)으로
바꿨으나 여전히 체감 어색 — "초기각 + force 자유" 방식 자체를 재검토. D-2의 lane→topic→concept
계층(하위 분야 분화·부채꼴 갈라짐)과 묶어서 설계하는 것이 자연스러운 후보.

**코드 후속(비차단):**
- reconcile approve의 라우트 레벨 통합 테스트(승인→GET 소멸→status→edge 3속성) — 현재는 validator·빌더 경로만 커버.
- 눈금 연도 범위 2013~2027이 5곳 하드코드 — 코퍼스가 2028+로 확장되면 makeTimeToRadius의 min/max에서 파생하도록.
- 선택 유지 중 대시 애니메이션이 리페인트를 무기한 유지(라우트 캐시·테이퍼 사전계산으로 완화됨) —
  코퍼스가 커지면 fire 종료 후 대시 정지(위상 고정) 검토.
- fuzzy 창 상수(−150/+400)와 발췌 창(−100/+300)은 참고문헌 항목 길이 경험칙 — 스타일 통계가 쌓이면 재보정 여지.

**§3.3 개정(2026-07-14, 사용자 결정)**: 명목(nominal)은 점화에서 완전 제외 — 점화 사슬은 load 인용만
타고(명목 연쇄 과점화 방지), 명목 직계 헤어라인도 폐지. 명목은 계보 카드 "명목" 뱃지로만 노출.

**D-2b 이후 백로그(2026-07-14)**: 팝오버 매칭 Minor 3건(OA-only 수집 중복 판정·2열 레이아웃 항목 추출 잡음·focus effect 의존성) — 전부 안전 실패 방향이라 후속. S2 recommendations(§5.2)는 D-2c 이후.

**수동 E2E 육안 확인 목록(브라우저, 사용자와 함께):**
- 뷰어(D-2b): 인용 마커 클릭 → 팝오버 3상태(보유=티어 뱃지·지도 점화 / 수집 가능=[+수집] / 표시만), Figure 참조 320ms 호버 미리보기, 참고문헌 탭·빈틈 패널 [+수집] → 지도에 새 노드 등장, /graph?focus= 진입 점화.
- UI(D-2u): 전 페이지 다크 통일 육안(어색한 대비 잔존 지점), 홈 정렬 3종·행 스캔감, 상세 3층 — 접이식 원문 접힘/펼침·상태 기억, 탭 전환, TLDR·계량 스트립 표시.
- 리더(D-2r, **최우선 — Critical 수정 직결 항목 포함**): ①형광펜이 드래그한 텍스트에 정확히 겹치는지(4색·위치·크기) ②검색(F) 결과어 주황 마킹 정위치 ③리사이즈 후 하이라이트 정렬 유지 ④참고문헌 링크의 코퍼스 마킹(금 밑줄/청록 점선)·references 늦은 도착 후 재마킹 ⑤2열 논문 미리보기 열 크롭 ⑥카드 팝오버(색 변경·메모 저장·AI 스레드·2단계 삭제) ⑦다크 필터(D)에서 형광펜 가독성 ⑧단축키 J/K·←/→·T·F·D·? + 입력 중 미발동 ⑨홈 이어읽기 배너↔리더 스크롤 저장 왕복 ⑩대형 문서 첫 검색 반응(전 페이지 인덱싱).
- 상시 잉크: 테이퍼 방향(인용자 굵게)·등급 α 3단·밀도 발광(저α 중첩), 동월 무방향 축퇴 경로 표시.
- 점화: 경로 스윕 진행창(조상→후손 캐스케이드)·후손 역방향 상승·대시 흐름 — 하중 사슬만 점화되는지.
- 시대 띠: 코호트 흰 밴드(α 0.06) 가시성·연중앙 링 위치(구현 전 대비 이동), 연도 태그와 눈금 라벨 12시 공존.
- 눈금 3층: 지브라(α 0.012) 가시성, 줌 0.7/2.5 임계 전환.
- 드래그: 링 슬라이드 고무줄 감·재방문 시 투영점 복원, 호버 승격 α 0.8.
