# 코퍼스 구축 + 이정표 자율 제안 설계

날짜: 2026-07-09
상태: 사용자 검토 대기
선행: `2026-07-07-milestone-hydration-design.md` (fetch_pdf 파이프라인), 플랜 4 (그래프·타임라인)

## 1. 목적

사용자가 정의한 목적: **트렌드와 방향성이 보이는, 스스로 자라는 논문 지도.**

- 지금 DB(논문 19편)는 그래프·타임라인·위키가 의미를 갖기에 부족하다.
- 이정표(milestone)는 하드코딩된 17개 고정 목록이다. DB가 커지면 LLM이
  이정표를 제안하고, 시간이 지나 계층 구도가 바뀌면 재평가되어야 한다.
- 빅테크 논문에서 회사의 방향성이, 연도별 분야 구성에서 트렌드 이동
  (Vision/RL → LLM → Agent/World model)이 **화면에서 보여야** 한다.

두 하위 프로젝트로 분해한다. **A(코퍼스 구축)가 선행**, B(이정표 제안)는
A로 채워진 DB 위에서 의미를 갖는다.

## 2. 확정된 결정 (문답 요약)

| 결정 | 내용 |
|---|---|
| 이정표의 의미 | 역사적 중요성(LLM 지식 판단) + 내 DB 내 위상(reception·degree)의 **결합** |
| 전환 주체 | 승격·강등·신규 수집 **모든 전환은 LLM 제안 → 사용자 승인**. 자동 확정 없음 |
| 평가 트리거 | 신규 ready 논문 +5마다 자동 배치 + 수동 버튼 |
| 코퍼스 선정 | Claude 큐레이션 (연도·분야·기관 균형 + 선정 사유), 사용자가 목록 검토 후 투입 |
| 코퍼스 규모 | ~100±15편 — 개수 고정 아님, "사유가 한 줄로 서는 논문만" |
| 기존 이정표 | **시드 특권 폐지.** PDF 없는 6개 삭제, 실물화된 11개는 일반 논문으로 강등 후 동일 선상 재평가 |

## 3. A. 코퍼스 구축

### 3.1 데이터 파일

`src/corpus/entries.ts` — 기존 MILESTONES 패턴 계승("시작점은 코드가 아닌 데이터").

```ts
export type CorpusEntry = {
  title: string;
  arxivId: string;            // 필수 — 전원 fetch_pdf 자동 실물화 보장
  publicationDate: string;    // YYYY-MM
  authors: string;
  venue: string;              // "NeurIPS 2017 (oral)" 등 — award 근거 명기
  org?: string;               // 소속 기관 — "OpenAI" | "Meta" | "DeepMind" 등 (방향성 추적)
  fields: string[];           // ["LLM"], ["Vision","Diffusion"] — 트렌드 시각화·통계
  axis: "award" | "impact" | "direction" | "trend";  // 선정 축
  reason: string;             // 선정 사유 한 줄 — 사용자 검토 근거 + B 평가 입력
};
```

### 3.2 구성 원칙

- **기간**: 2016 → 2026. 연도별 편수 점증(대략 2016년 6편 → 2020년 10편 →
  2025년 15편, 2026년 초입 ~5편, 합 ~105).
- **분야 구성이 연도 따라 이동**: Vision/RL(16–18) → LLM 스케일업·Diffusion(19–22)
  → Agent/World model/추론 모델(23–26).
- **선정 축 4개**: `award`(oral/best paper급) / `impact`(사후 임팩트 저널·논문) /
  `direction`(빅테크 방향성 — GPT-4 TR, Gemini, LLaMA, DeepSeek 등 기술보고서 포함) /
  `trend`(유명 인사 발 트렌드 — JEPA류).
- **arXiv 필수**: PDF 없는 반쪽 노드를 만들지 않는다. 대가로 Nature 전용 논문은
  제외하고 아래에 명기한다. 필요 시 일반 업로드로 사후 추가.
  - 알려진 제외: AlphaGo (Nature 2016), AlphaGo Zero (Nature 2017), AlphaFold2 (Nature 2021).
- **기존 DB와 중복 제거**: arxivId 기준. 실물화된 기존 11편(Transformer, BERT,
  GPT-3 등)은 코퍼스 목록에 재수록하되 시드가 자연 스킵한다(3.4 idempotent).

### 3.3 kind 정리 — "출처"와 "지위"의 분리

현재 `kind='milestone'`은 출처(시드로 생성)와 지위(이정표임)를 겸한다. 분리한다:

- `kind`: **출처만** — `uploaded`(사용자 업로드) | `external`(자동 수집: 코퍼스 시드, add 제안 승인분).
- `milestone` kind **폐기**. 기존 11개는 `external`로 UPDATE.
  (drizzle text enum은 TS 힌트일 뿐 DDL 없음 — 데이터 UPDATE + 코드 참조 수정만.)
- 이정표 **지위**는 `papers.isMilestone`(4.1)로 이동. 그래프 금테·타임라인 금색·
  라이브러리 ★가 이걸 읽는다.

### 3.4 시드 흐름

`seedCorpus(db)` — instrumentation 부팅 시 실행, seedMilestones **대체**:

- arxivId로 idempotent: 없으면 `papers` insert(kind `external`, status `processing`,
  fields/axis/org/reason 포함) + `fetch_pdf` 잡 큐잉. 있으면 스킵.
- 스텁 위키 페이지 시드는 폐지 — 파이프라인 wiki 스텝이 실물 기반으로 생성한다.
- pdfPath 있는데 활성 fetch/extract 잡이 없으면 스킵(기존 seedMilestones의 재큐잉
  가드 계승).

### 3.5 papers 스키마 확장 (마이그레이션 0005의 일부)

코퍼스 메타데이터를 화면과 B 평가가 쓰도록 DB에 저장한다:

- `fields: jsonb` (string[], 기본 `[]`) — 타임라인 분야 색, 향후 군집 검증셋.
- `corpusAxis: text | null`, `corpusReason: text | null`, `org: text | null`.
- 업로드 논문은 전부 null/`[]` — 분야 자동 판정은 범위 밖(백로그의 HDBSCAN).

### 3.6 기존 데이터 일회성 정리

시드 교체와 같은 커밋에 정리 함수 + 실행 스크립트:

1. `kind='milestone' AND pdf_path IS NULL` 논문 6편(튜링·퍼셉트론·역전파·LSTM·
   AlexNet·GPT-2) 삭제 — 딸린 wiki_pages(스텁)·wiki_links·edges·ingest_jobs·
   paper_reception·activity_log 연쇄 정리. 타임라인은 ~2013년부터 시작하게 된다.
2. 남은 `kind='milestone'`(실물화 11편) → `external` UPDATE, isMilestone은 false 시작.

### 3.7 투입 페이싱 (운영 절차)

- **S2_API_KEY 발급 선행** (부팅 11편 동시 실물화 때 429 폭풍 실측).
- 1차 배치 ~25편으로 파이프라인 안정 확인 → 잔여 투입. 단일 워커가 직렬화하고
  S2 백오프가 있으므로 코드 변경이 아니라 코퍼스 파일을 두 단계로 커밋하는 운영 절차.
- 예상 소요: 편당 수 분(위키 LLM 생성 지배) — 100편 ≈ 하룻밤.

## 4. B. 이정표 제안 시스템

### 4.1 데이터 모델 (마이그레이션 0005의 나머지)

**`papers.isMilestone: boolean`** (기본 false) — "지금 이정표인가"의 단일 진실.

**`milestone_proposals`**:

```
id, paperId (FK papers, nullable — add 제안은 승인 전 논문이 없음),
action: "promote" | "demote" | "add",
status: "pending" | "approved" | "rejected",
llmReason: text,             -- LLM 근거 한 줄
evidence: jsonb,             -- 판정 시점 스냅숏 { degree, reception, nodeCount, corpusAxis? }
                             -- add는 { arxivId, title, year } (arXiv API 확인값)
createdAt, decidedAt
```

**`evaluation_runs`**: `id, trigger: "auto"|"manual", status: "pending"|"running"|"done"|"failed", stats: jsonb, createdAt, finishedAt`.

### 4.2 워크플로 규칙

- **승인**: promote/demote → `papers.isMilestone` 갱신. add → papers insert(kind
  `external`) + fetch_pdf 큐잉(시드와 동일 경로). 모두 activity_log 기록.
- **거절**: 기록만 남는다. 영구 거절이 아니다(아래 재제안 가드).
- **pending 중복 방지**: 같은 paperId+action(add는 같은 arxivId)의 pending이 있으면
  새 제안을 만들지 않는다.
- **재제안 가드**: 같은 논문·같은 action의 거절 이력이 있으면, 그 시점 evidence 대비
  **degree+reception 합이 50% 이상 변동**(승격은 증가·강등은 감소 방향, `|now−then|/max(then,1) ≥ 0.5`)
  했을 때만 재제안 허용. 결정론적·테스트 가능.
  "같은 근거로 조르기"는 차단, 진짜 위상 변화는 통과 — "계층 구도는 시간에 따라
  바뀐다"의 구현.

### 4.3 평가 엔진 — 2단계

트리거: (a) 자동 — ready 논문 수가 마지막 done 런의 `stats.readyCount` 대비 +5면 워커가 런 생성·실행,
(b) 수동 — `POST /api/milestones/evaluate`가 런 큐잉(요청 안에서 LLM을 돌리지 않고
워커가 소화, UI 폴링). 동시 런 방지: running 런이 있으면 새 런을 만들지 않는다.

**1단계 — 결정론적 사전 필터** (순수 함수, 테스트 대상):

- 승격 후보: 비이정표 중 (degree+reception) 상위 K=15 + corpusAxis가 award/direction인 것.
- 강등 검토 후보: 현 이정표 중 (degree+reception)이 **전체 논문 중앙값 미만**인 것.
- 재제안 가드 미통과·pending 존재 논문 제외.
- **전 코퍼스를 프롬프트에 넣지 않는다** — num_ctx 32768 제약.

**2단계 — LLM 판정**:

- 입력: 후보별 제목·연도·venue·org·corpusAxis·corpusReason·reception·degree + 총 규모
  컨텍스트. 역사적 중요성(LLM 지식) + DB 내 위상(데이터)의 결합.
- 출력: 후보별 `{action: promote|demote|keep, reason}` JSON 강제 — 위키 생성의
  검증+재시도 패턴 재사용. 불량 출력은 거부·재시도.
- 지침: "이정표는 선별된 소수 — 전체의 10~20% 수준 유지."
- **add 제안**: LLM이 "DB에 없는 중요 논문"을 arxivId+사유로 제안할 수 있다.
  **arXiv API 실재 확인(제목 대조) 통과 시에만** 제안 생성 — 환각 ID 차단.
  add 후보 수 상한(런당 ≤3)으로 폭주 방지.
- 결과 → pending 제안 생성 + activity_log. 승인 전까지 화면은 변하지 않는다.

프로바이더: `LLM_PROVIDER_MILESTONE` env (claude|ollama, 기본 ollama) — 기존
`src/llm/` 추상화 재사용. qwen 판정 품질이 미덥잖으면 env 한 줄로 claude 비교.

## 5. UI

- **`/milestones` 제안 인박스** (신규): pending 목록(논문 링크 · 승격/강등/추가 ·
  LLM 근거 · evidence 요약 · [승인][거절]), 처리 이력(감사 뷰), [지금 재평가] 버튼 +
  마지막 런 시각·진행 상태(폴링).
- **그래프**: 금테 조건 `kind==='milestone'` → `isMilestone`. 범례 문구 갱신.
- **타임라인**: 금색 조건 동일 교체만. 분야 색 등 타임라인 확장은 하지 않는다 —
  사용자 결정(2026-07-09): 별도 타임라인을 키우지 않고 **그래프에 시간축을 도입해
  타임라인을 흡수**하는 후속 프로젝트(§10)로 간다. fields 저장(3.5)은 그 원료.
- **라이브러리**: 이정표 ★ 배지. 헤더에 "이정표 제안 (N)" 링크 — pending 있을 때만.
- **AttachPdf 일반화**: 노출 조건 `kind==='milestone' && !pdfPath` → `!pdfPath`.
  평소엔 안 뜨고, fetch_pdf 영구 실패 시 수동 구제 통로.
- 그래프 노드 색은 반향 농도 유지(분야 색 과적재 방지 — 분야는 타임라인 담당).

## 6. 테스트 (PGlite 패턴)

- **코퍼스 데이터 무결성**: arxivId 필수·중복 0·날짜 형식·fields/reason 비어있지
  않음·axis 유효값 — 큐레이션 자체를 테스트가 보증.
- seedCorpus idempotent(재실행 중복 없음, fetch_pdf 큐잉 조건, 기존 arxivId 스킵).
- 정리 함수: 더미 6편 연쇄 삭제(위키·링크·엣지·잡·반향·로그), 11편 kind UPDATE.
- 사전 필터 순수 함수: 상위 K 선별, 재제안 가드(+50% 규칙), pending 제외.
- LLM 판정 파싱·검증(mock LLM): JSON 강제, 불량 action 거부, 재시도, add 상한.
- add의 arXiv 실재 확인: mock fetch — 불일치 시 제안 미생성.
- 승인/거절 API: isMilestone 반영, add 승인 시 insert+큐잉, activity_log, pending 중복 방지.
- 자동 트리거: +5 조건, running 중복 방지.
- 그래프·타임라인: isMilestone 표시·분야 색(기존 테스트 수정).

## 7. 에러 처리

- 평가 런은 **파이프라인 밖** — Ollama 다운이면 런만 failed, ingest 무영향. 다음
  트리거에서 자연 재시도.
- fetch_pdf 영구 실패 → 기존 PAPER_CRITICAL_STEPS로 논문 failed + AttachPdf 구제.
- S2 429: 기존 백오프 + S2_API_KEY 선행 + 1차 배치 25편 운영 절차(3.7).
- add 승인 시점에 이미 같은 arxivId가 생겼으면(경쟁) insert 전 재확인 후 no-op.

## 8. 한계와 운영 결정 (명기)

- **큐레이터 컷오프 2026-01**: 2026년 상반기 논문은 큐레이션 시 웹 검색으로 보강
  하거나 사용자 추가·B의 add 제안에 의존.
- **대량 위키 생성 품질**: 100편 위키를 qwen으로 생성하면 사실 오류 이력상 품질
  리스크. 일회성 대량 생성만 `LLM_PROVIDER_WIKI=claude`로 돌리는 선택지는 투입
  시점의 운영 결정으로 남긴다(비용 발생, 사용자 선택).
- **Nature 전용 논문 제외**(3.2) — 필요 시 일반 업로드로 추가.
- 기대 부수효과: 2016–26 논문끼리 상호 인용이 많아 **citation 엣지 0 문제가 상당
  부분 자연 해소**될 것으로 예상. 코퍼스 투입 후에도 0이면 매칭 로직 진단(백로그).

## 9. 구현 순서 (writing-plans에서 확정)

1. **플랜 A — 코퍼스**: 0005 마이그레이션(papers 확장 + B 테이블까지 한 번에),
   kind 정리·삭제 스크립트, entries.ts 큐레이션(사용자 목록 검토 게이트 포함),
   seedCorpus, AttachPdf 일반화, **그래프·타임라인의 금색 조건을 isMilestone 읽기로
   전환**(kind='milestone' 폐기와 같은 플랜이어야 죽은 조건이 안 남는다 — 전환 직후엔
   전원 false라 금색 0개가 정상). 1차 배치 25편 투입·검증.
2. **플랜 B — 이정표 제안**: 사전 필터, LLM 판정(add 포함), 런 트리거, /milestones
   UI, 승인/거절 API, 라이브러리 ★·헤더 배지.

플랜 A의 목록 검토가 이 기능 전체의 품질 게이트다 — 코퍼스 목록(entries.ts)은
코드 리뷰가 아니라 **내용 검토**(연도·분야·기관 균형, 선정 사유 타당성)를 사용자가 한다.

## 10. 후속 프로젝트 예약 — 시간축 그래프 + 온톨로지 (별도 스펙)

사용자 방향 결정(2026-07-09): 코퍼스가 채워진 뒤 진행한다. 이 스펙의 범위 밖이며,
여기 기록하는 이유는 이번 구현이 그 방향과 충돌하지 않게 하기 위함이다.

- **그래프에 시간축 도입**: 논문은 시간 순으로 나오는데 현 그래프는 시간 축이 없다.
  연도를 레이아웃에 반영(예: d3 forceX를 출판연도에 비례 배치 — 기존 force-config
  적응형 공식에 힘 하나 추가하는 결이라 충돌 없음)해 별도 타임라인 화면을 흡수한다.
- **온톨로지 관점 재구성**: 현 그래프는 노드=논문 단일 타입. 위키가 이미 개념·엔티티
  페이지를 갖고 있으므로, 노드 타입(논문·개념·기관·인물)과 관계 의미(제안한다·
  확장한다·사용한다·인용한다)를 가진 지식 그래프로의 재구성을 검토한다.
- 이번 스펙에서 마련되는 원료: papers.fields/org/corpusAxis(3.5), 인용 reception,
  위키 개념 링크, isMilestone. 시간축·온톨로지 설계 시 이들이 노드/관계 속성이 된다.
