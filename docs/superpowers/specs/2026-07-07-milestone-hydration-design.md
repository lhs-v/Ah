# 이정표 PDF 실물화 (Milestone Hydration) 설계

작성일: 2026-07-07

## 배경

이정표(milestone) 논문 17개는 부팅 시 `seedMilestones`가 시드하는 더미 레코드다
(`kind="milestone"`, `pdfPath=null`, `fullText=null`). 위키 페이지는 LLM이 아니라
`milestonePageContent()`의 하드코딩 템플릿이며, `## 방법`·`## 한계`는 "(원문 참조)"
플레이스홀더다. 임베딩·s2Id가 없어 그래프에서 고립점으로 뜬다(ROADMAP 백로그 항목).

이 설계는 이정표를 **실제 PDF 본문·임베딩·인용 반향·LLM 위키를 가진 진짜 논문**으로
채운다. 채우는 경로는 두 가지:

1. **자동(arXiv)**: arXiv ID가 있는 이정표 11개는 부팅 시 자동으로 PDF를 받아 실물화.
2. **수동(지정 업로드)**: arXiv가 없는 6개(Turing, Perceptron, Backprop, LSTM, AlexNet,
   GPT-2)와 자동 다운로드 실패분은 사용자가 UI에서 PDF를 직접 붙여 실물화.

두 경로 모두 기존 `extract→metadata→embed→reception→graph→wiki` 파이프라인을 그대로
재사용한다. 이정표의 `kind="milestone"`은 **유지**하되(타임라인 계보 표시 유지) 위키
페이지만 LLM 생성본으로 덮어쓴다.

## arXiv ID 보유 이정표 (자동 대상 11개)

Word2Vec(1301.3781), GAN(1406.2661), Adam(1412.6980), ResNet(1512.03385),
Transformer(1706.03762), ELMo(1802.05365), BERT(1810.04805),
Scaling Laws(2001.08361), GPT-3(2005.14165), CLIP(2103.00020),
InstructGPT(2203.02155).

arXiv 없음(수동 대상 6개): Turing(1950), Perceptron(1958), Backprop(1986),
LSTM(1997), AlexNet(2012), GPT-2(2019).

## 컴포넌트

### 1. 새 파이프라인 스텝: `fetch_pdf`

파이프라인 맨 앞에 `fetch_pdf` 스텝을 추가한다. `arxivId`로 arXiv PDF를 받아
로컬에 저장하고 `pdfPath`를 채운 뒤, **마지막 문장으로** `extract` 잡을 enqueue한다
(파이프라인 재시도 안전 불변식 — 각 스텝의 마지막 문장이 다음 스텝을 enqueue).

- **다운로드 URL**: `https://arxiv.org/pdf/{arxivId}` (버전 없이; arXiv가 최신 버전 반환).
- **저장 경로**: 기존 업로드와 동일한 디렉터리 규칙. 파일명은 `{paperId}.pdf`.
  기존 업로드 저장 경로/헬퍼를 재사용(구현 시 확인).
- **idempotent**: 스텝 실행 시 이미 `pdfPath`가 있으면 다운로드를 스킵하고 곧바로
  `extract` 잡만 enqueue한다. 잡이 중복 진입해도 안전.
- **실패 처리**: 다운로드 실패(네트워크/404 등) 시 throw → 기존 큐 재시도/백오프
  메커니즘이 처리한다. 부팅은 막지 않는다(잡은 워커가 비동기 처리하므로).
- **enum 확장**: `ingest_jobs.step` enum에 `"fetch_pdf"` 추가 → 마이그레이션 0005.

extract는 항상 `pdfPath`를 전제로 하므로 fetch_pdf가 반드시 선행한다.

### 2. 부팅 시드 확장 (자동 경로)

`seedMilestones`가 각 이정표를 검사할 때, 아래 조건을 모두 만족하면 `fetch_pdf` 잡을
큐에 넣는다:

- `arxivId != null`, **AND**
- `pdfPath == null`(아직 실물화 안 됨), **AND**
- 이 논문에 대해 진행 중(pending/running)인 `fetch_pdf` 또는 `extract` 잡이 없음
  (중복 enqueue 방지).

`pdfPath`가 이미 있으면(이전 부팅에서 실물화 완료) 아무것도 하지 않는다 → **재부팅
idempotent**. arXiv 없는 6개는 대상이 아니라 조용히 더미로 남는다.

첫 부팅: 11개가 `fetch_pdf`→…→`wiki`를 순차 처리. 이후 부팅: 조용히 스킵.

### 3. 이정표 지정 업로드 (수동 경로)

이정표 위키/상세 페이지에서 사용자가 PDF를 직접 붙이는 UI + 서버 액션:

- 이정표 위키 페이지(`paper` 타입, `paperId`가 milestone 논문을 가리킴)에 "PDF 넘기기"
  업로드 컴포넌트 추가.
- 서버 액션: 업로드된 PDF를 저장 → 해당 milestone `paperId`의 `pdfPath`를 채움 →
  `extract` 잡을 enqueue(PDF가 이미 있으므로 fetch_pdf를 건너뛴다).
- **새 논문 레코드를 만들지 않는다** → 중복 노드 없음(백로그 "이정표↔업로드 중복
  병합"을 이 경로에 한해 원천 차단).
- `kind="milestone"` 유지.

### 4. 위키 페이지 슬러그 정합성 (paperId 기준 upsert)

문제: 이정표 시드 위키 페이지 슬러그는 `paper-{slugify(m.title)}`인데, `metadata`
스텝이 arXiv 메타데이터의 `meta.title`로 `papers.title`을 덮어쓴다. 그러면
`generateWiki`가 만드는 슬러그(`paper-{slugify(paper.title)}`)가 시드 슬러그와 달라져,
기존 페이지를 갱신하는 대신 **중복 paper 페이지**를 만든다.

해결: `generateWiki`/`upsertPage`가 `paper` 타입 페이지를 upsert할 때 **slug가 아니라
paperId로 기존 페이지를 우선 조회**한다:

- 해당 `paperId`의 기존 paper 페이지가 있으면 → 그 페이지를 갱신하고 slug도 새 제목
  기준으로 함께 바꾼다(rename). `history`에 항목 추가.
- 없으면 → 신규 생성.

이 변경은 이정표 실물화뿐 아니라 **일반 업로드 논문의 제목 변경 시에도 orphan paper
페이지를 방지**한다(백로그 "슬러그 드리프트"와 연결). 개념/엔티티 페이지(`paperId=null`)는
기존대로 slug 기준 upsert를 유지한다.

slug rename 시 `wiki_links`의 `from_slug`/`to_slug` 갱신도 필요하다(구현 시 처리:
기존 slug로 걸린 링크의 정리/이관).

## 데이터 흐름

```
[자동] 부팅 → seedMilestones: arxivId 있고 pdfPath 없으면 fetch_pdf enqueue
        → fetch_pdf(arXiv 다운로드, pdfPath 저장) → extract → metadata → embed
        → reception → graph → wiki(paperId 기준 페이지 덮어쓰기)

[수동] 이정표 페이지에서 PDF 업로드 → 서버 액션(pdfPath 저장) → extract → … → wiki
```

## 스키마 변경

- `ingest_jobs.step` enum: `["fetch_pdf", "extract", "metadata", "embed", "reception",
  "graph", "wiki"]` — `"fetch_pdf"` 추가.
- 마이그레이션 0005 (+ drizzle meta `_journal.json`·`0005_snapshot.json`).

## 에러 처리

- **fetch_pdf 다운로드 실패**: throw → 큐 재시도/백오프. 3회 실패 시 잡이 failed로
  남고 파이프라인 정지(기존 동작). 사용자는 수동 업로드로 우회 가능.
- **재부팅 중복**: pdfPath 유무 + 진행 중 잡 확인으로 idempotent.
- **알려진 미세 틈(스펙 명시)**: fetch_pdf가 PDF 저장에는 성공했으나 extract enqueue
  직전 크래시하면, 재부팅 시 pdfPath가 이미 있어 fetch_pdf를 다시 안 넣고, extract도
  안 걸려 정지할 수 있다. 이는 기존 업로드 파이프라인에도 동형으로 존재하는 틈이며,
  `resetStaleJobs`/수동 재트리거로 커버되는 수준. 이번 범위에서 근본 해결은 하지 않는다.

## 테스트 전략

- `fetch_pdf` 스텝: (a) pdfPath 없으면 fetch 모킹으로 다운로드→pdfPath 저장→extract
  enqueue, (b) pdfPath 이미 있으면 다운로드 스킵하고 extract만 enqueue.
- `seedMilestones`: arxivId 있고 pdfPath 없는 이정표에 fetch_pdf 잡 enqueue,
  pdfPath 있으면/arxivId 없으면 enqueue 안 함, 재실행 시 중복 enqueue 안 함.
- 지정 업로드 서버 액션: pdfPath 저장 + extract enqueue, 새 논문 레코드 미생성.
- paperId 기준 위키 upsert: 제목 변경 시 기존 paper 페이지 rename(중복 페이지 미생성),
  개념/엔티티는 기존대로 slug 기준.
- PGlite 통합 테스트 타임아웃은 기존 vitest.config.ts(20000) 사용.

## 범위 밖 (YAGNI)

- arXiv 없는 6개의 자동 다운로드(Nature 등 외부 URL 수집·저작권·파서 안정성 불확실).
- Milestone에 임의 `pdfUrl` 필드 추가.
- 일반 업로드 경로의 자동 이정표 병합(제목 매칭 불확실 — 지정 업로드로 대체).
