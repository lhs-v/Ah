# 개념 층 자동화 설계 — 새 개념 자동 승인·계보 · 큐레이터(병합·개명 자동, 분리·폐기 제안) · 개념 페이지 위키화

작성 2026-09-20 · 전제: 인박스 여정 사이클(ee71d3d) · 자동 분류(01720e7 — classify 단계 폐지) · Home 비율(e8ea55d) · 절 보강(enrich) 예산 켬(시간당 10, 24시간 창).
이 문서는 brainstorming 산출물이다 — 플랜(writing-plans)이 이 문서의 절 번호를 인용한다.

## §0 사용자 결정

| # | 결정 | 뜻 |
|---|---|---|
| K1 | 개념 층 먼저, 앵커 묶음은 다음 | 앵커는 깨끗한 개념 카탈로그 위에 서야 한다 |
| K2 | 새 개념은 **전부 자동 승인** + 큐레이터가 뒤에 정리 | 논문 이름이면 거절, 규칙 dedup이 잡으면 접기, 나머지는 생성. 동의어 파편은 큐레이터가 합친다. 사람은 되돌리기만 |
| K3 | 큐레이터: **병합·개명 자동**, 분리·폐기는 **제안만** | 병합·개명은 원장으로 완전 복구 가능. 분리·폐기는 손실이 커서 /status 제안 카드에서 사람이 [적용] |
| K4 | 개념 페이지 LLM 절 **4개** | 정의·핵심 아이디어 / 역사와 변형 / 서재에서의 쓰임 / 관련 개념과 차이 — 개념당 호출 1회. 논문 1편 개념도 쓴다 |
| K5 | 기존 절 편집·갱신 이력과 **한 줄기** | 큐레이터 기록은 별도 원장 표에 두되 개념 페이지 "변경 이력"에 절 이력과 **합쳐** 시간순으로 보인다. 사용자가 편집·잠근 절, 사용자가 개명한 개념은 큐레이터가 병합 `from`으로 삼지 않는다(제안만) |
| K6 | 정리(suggest) 단계 폐지 | 여정 = 복구 → 메타 확인. 벤치마크 제안은 검증기가 이미 자동, 태스크 링크는 이미 자동 |
| K7 | LLM 예산은 제약 아님 | 단, 시계가 아니라 일감이 호출 수를 정한다(호출은 백로그가 있을 때만) |

## §1 실측(2026-09-20)
- methods 147(cwc 144 · promoted 3), 논문 1편 개념 27, `mergeMethod`(링크 재지정·별칭 흡수·절·이력 이관·`status=merged`) 존재하나 호출부 0.
- 개념 페이지(`src/app/concepts/[slug]/page.tsx`): 절(`EntitySectionsView`, 사용자 편집 ✎·잠금) → 도입 논문(CWC) → 사용 타임라인. 절 이력은 `entity_revisions`(section_key 필수, action create·update·no_change·user_edit·revert, actor)와 `loadEntityHistory`가 담당. `SECTION_KEYS = ["definition","usage"]`는 다섯 kind 공용.
- 연결 제안 인입(`ingestSuggestions`): isNew 개념은 인박스 `note_concept_link` pending으로 적립, 규칙 dedup(`resolveNewConcepts`: 토큰 집합·접두·별칭)이 false-new를 기존으로 강등, 승인은 `approveNoteLink`. 인박스 행에 reason·quotes·paperId가 있다(= 계보 재료).
- 개념 임베딩 없음. `src/embeddings/model.ts` `embed(text)`(Ollama mxbai) 사용 가능.

## §2 자동 승인 + 계보

### 2.1 인입 3갈래(`src/notes/ingest-note.ts` → 새 모듈 `src/notes/auto-approve.ts`)
isNew 개념 제안 p(파서·dedup 강등 뒤)에 대해 순서대로:
1. `looksLikePaperName(p.slug, paper.title)` → 인박스 행을 **`rejected`**(reason `"paper_name"`)로 적립하고 링크하지 않는다.
2. `similarConcepts(p.slug, existing, 1)` 1위 점수 ≥ `AUTO_FOLD_MIN_SCORE`(0.6, Jaccard) → 그 기존 개념에 링크(`insertAutoLink` 경로, quotes 동반), 인박스 행 `approved` + `payload.foldedInto`.
3. 그 밖 → 개념 생성(`origin: "auto"`, status active, name = `labelFromSlug`) + 링크 + 인박스 행 `approved`.
- 인박스 행은 **계보 원장**으로 남는다(status만 바뀌고 reason·quotes·paperId 보존). 카드는 더 이상 만들지 않는다 — `JOURNEY_SUGGEST_KINDS` 기반 suggest 단계 삭제(§6).
- 상한 3(`SUGGEST_NEW_CAP`)·재상정 가드(rejected 기억)는 그대로. 벤치마크·태스크 채널은 무변.

### 2.2 계보 컬럼(마이그레이션 `0049_concept_layer.sql`)
- `methods.created_by text enum ["cwc","auto","user"] not null default 'cwc'` · `methods.first_paper_id uuid null → papers(set null)` · `methods.created_reason text null` · `methods.merged_into_id uuid null → methods(set null)`(mergeMethod가 채움 — 리다이렉트·되돌리기 재료). origin enum에 `"auto"` 추가(텍스트 enum). 백필: 기존 `promoted` 행은 `created_by='user'`, `first_paper_id` = 그 개념 인박스 approved 행 중 최초 paperId(SQL 1문).
- 개념 페이지 "계보" 블록: 처음 나온 논문(링크)·근거 인용 2개(그 행의 quotes)·만든 주체(CWC / 자동(LLM 연결 제안) / 사람)·시각. 데이터 로더 `loadConceptLineage(db, methodId)`(인박스 approved 행 최초 1건 + methods 컬럼).

### 2.3 단일 논문 개념
- 파생: `paper_methods` 링크 수 = 1 → 배지 "이 논문에서만"(개념 페이지 헤더·개념 목록 `/concepts` · ~~그래프 개념 모드 노드 흐리게~~ — 지도 개념 탭은 2026-11-18에 걷었다(지도 UX 스펙 §12) · 개념 페이지의 지도 링크는 그 개념을 쓴 별만 켜는 찾기 `/graph?concept=<slug>`). 스키마 없음.

## §3 큐레이터

### 3.1 주기·후보
- 주간 배치 스텝 `curate`(`src/ops/weekly-steps.ts`, `job_runs.job` enum에 `curate`) + /status [지금 큐레이션](`POST /api/notes/curate-now` → `runNowRequested` 유형과 별도로 weekly 스텝 1개만 즉시 실행하는 `scripts/weekly-run.ts -- --step curate` 호출을 안내; 버튼은 러너에게 `NOTIFY note_runner,'curate'`를 보내고 데몬이 `drain_curate`로 처리 — `LoopSignal`에 `"curate"` 추가·planNextWork → `{kind:"drain_curate"}`).
- 후보(규칙, LLM 전, `src/curate/candidates.ts`): (a) `created_at`이 지난 큐레이션 시각(`job_runs` 마지막 curate ok) 이후인 개념 (b) 링크 1편 개념 (c) **임베딩 이웃 쌍**: `method_embeddings(method_id pk, model, vector jsonb, text_hash, updated_at)`에 이름+정의 절(없으면 이름+CWC description)을 mxbai로 임베딩, 코사인 ≥ `CURATE_PAIR_MIN_SIM`(0.86) 쌍. 임베딩은 개념 생성·절 갱신 때 갱신(`text_hash` 비교, `src/curate/embed.ts`).
- 후보 묶음 상한 `CURATE_BATCH_MAX = 30`(개념·쌍 합산), 호출 1회. 후보 0이면 호출 없음.

### 3.2 판정·적용(`src/curate/{prompt,parse,apply}.ts`, 공급자 모듈 경유 — 노트 러너와 같은 정책 provider/fallback)
- 출력 `{ merge: [{from, to, reason}], rename: [{id, name, aliases[], reason}], split: [{id, into: [{name, paperIds[]}], reason}], discard: [{id, reason}] }`. 파서는 미지 id·자기 병합·순환(A→B, B→A) 드롭.
- **자동 적용**: merge → `mergeMethod(db, from, to)`(기존 프리미티브) ; rename → `methods.name`·`aliases`(옛 이름을 aliases에 보존). 각각 `method_revisions` 행.
- **제안만**: split·discard → `method_revisions`에 `status='proposed'`로 기록, /status "큐레이터 제안" 카드(적용/무시). 적용 = split은 새 개념 생성 + `paper_methods` 재배분(quotes 유지) ; discard = `status='merged'`가 아니라 **`status='discarded'`**(enum 값 추가) + 링크 삭제. 무시 = `status='dismissed'`.
- **안전장치(K5)**: `from`(또는 rename·discard 대상)에 사용자 흔적 — `entity_sections.locked_at` 있음 ∨ `entity_revisions.action='user_edit'` ∨ `method_revisions.actor='user'`(개명·되돌리기) — 이 있으면 자동 적용 대신 제안으로 강등. `origin='cwc'` 개념끼리의 병합도 제안으로 강등(CWC 어휘 보존). 같은 개념이 한 회차에 두 동작에 걸리면 첫 동작만.

### 3.3 원장 `method_revisions`(마이그레이션 0049)
- `id` · `method_id`(대상; merge는 `from`) · `action enum ["merge","rename","split","discard","revert"]` · `status enum ["applied","proposed","dismissed","reverted"]` · `actor enum ["llm","user"]` · `before jsonb` · `after jsonb` · `reason text` · `evidence jsonb`(merge: 이관한 paper_id 목록·옮긴 절 키·추가한 별칭 / rename: 옛 이름·별칭) · `reverted_by uuid null` · `created_at`.
- **되돌리기**(`POST /api/concepts/[id]/revert { revisionId }`, `src/curate/revert.ts`): merge → from 행 `status='active'` 복원, evidence의 paper_id 링크를 from으로 되돌림(그 사이 to에서 사람이 지운 링크는 건너뜀), 추가한 별칭 제거, 옮긴 절은 to에 아직 없던 키만 되돌림(to 우선 규칙과 대칭), 이관 이력은 두 곳에 남긴 채 revert 행 기록 ; rename → 이름·별칭 복원. revert의 revert는 409(기관 원장 규칙). 최신 applied 행만 되돌릴 수 있다.
- 개념 페이지 "변경 이력"은 `loadEntityHistory`(절 이력)와 `method_revisions`를 **한 타임라인으로 병합**(`src/curate/history.ts` `loadConceptTimeline`) — 행 형태 `{at, kind: "section"|"curate", label, actor, reason, revertable}`; 병합된 `from`의 페이지(`status=merged`)는 `merged_into_id`의 slug로 `redirect`(현행은 notFound).

## §4 개념 페이지 = 위키(`src/app/concepts/[slug]/page.tsx`)
순서: ① 헤더(이름·별칭·계보 한 줄·"이 논문에서만" 배지) ② 절 4개(`SECTION_KEYS`에 `"history"`, `"related"` 추가 — 다섯 kind 공용이라 `SECTION_LABEL_BY_KIND`·프롬프트 표에 저자·기관 라벨도 추가하되 그 kind의 프롬프트는 2절만 요구(비어 있으면 렌더 안 함 — 2026-12-06 멈춤 — 호출 종류 설계 §4부터는 소개 1절만)) — method·task·benchmark 프롬프트(`ENRICH_SECTION_LABELS` · 화면 `SECTION_LABEL_BY_KIND`)를 4절로: `definition`(정의·핵심 아이디어) · `history`(역사와 변형 — 처음 논문에서 최근까지, 서재 밖 맥락 허용·인용 표기) · `usage`(서재에서의 쓰임) · `related`(관련 개념과 차이 — 서재 개념 slug만 링크) ③ 계보 블록 ④ 사용 타임라인(현행) ⑤ 관련 개념(임베딩 이웃 상위 5, 유사도 표기) ⑥ 변경 이력(병합 타임라인, [되돌리기]). 도입 논문(CWC) 블록은 계보에 흡수.
- enrich 트리거 보강: 개념이 **새로 생기거나 링크가 3편에 도달**하면 다음 배치 틱 대상 우선(`enrich` 대상 정렬에 `pending_first` — 절 없는 개념 우선). 주기 재보강(1주)은 그대로.
- `/concepts` 목록: 단일 논문 개념 필터 토글·큐레이터 제안 수 배지.

## §5 API·러너
| 경로 | 본문 | 효과 |
|---|---|---|
| POST /api/concepts/[id]/revert | `{ revisionId }` | §3.3 |
| POST /api/concepts/proposals/[revisionId] | `{ apply: true }` 또는 `{ dismiss: true }` | split/discard 적용·무시 |
| POST /api/notes/curate-now | — | NOTIFY `curate` |
| GET /status | — | "큐레이터 제안 N" 카드(적용/무시), 마지막 큐레이션 요약 |
- 데몬: `planNextWork`에 신호 `curate` → `drain_curate`(후보 → 호출 1 → 적용 → job_runs `curate`). 주간 스텝도 같은 함수 `runCurate(db, deps)`.
- 여정: `JourneyStage`에서 `suggest` 삭제 → repair·confirm_meta·done. `isAwaitingNotes`는 "노트 없음"만(제안 대기 개념 삭제). /inbox 정리 카드·`SuggestCard`·`classify/batch` API 삭제(unlink는 개념 페이지의 [자동 링크 빼기]로 이전 — `POST /api/concepts/[id]/unlink { paperId }`), `suggestion-batch.ts`의 승계 로직은 `primary-successor`만 남긴다. Home 정리 칩은 복구·메타 확인만 센다.

## §6 이월
큐레이터의 태스크·벤치마크 확장 · 분리 제안의 자동화 · 앵커 묶음(사이클 3, 개념 임베딩 재사용) · 개념 페이지의 "이 개념을 쓰는 저자·기관" · `entity_revisions`와 `method_revisions` 표 통합.

## §7 테스트
- 인입 3갈래 표(PGlite: paper_name 거절·fold·생성·계보 컬럼·인박스 status) · 백필 SQL · 단일 배지 파생 · 임베딩 갱신(`embed` 목·text_hash) · 후보 선별(쌍 문턱·최근·단일) · 큐레이터 파서(미지 id·순환·자기 병합 드롭) · 적용(merge/rename 원장·evidence) · 안전장치 4(사용자 절·사용자 개명·cwc 쌍·중복 동작) · revert 왕복(merge·rename·409) · 제안 적용/무시 · 타임라인 병합 순서 · 절 4개 파서·프롬프트 핀·라벨 전수 · 페이지 렌더 블록 순서 · 여정 단계 표(suggest 없음)·큐 카운트 · 데몬 `drain_curate` 계획 표 · 주간 스텝 요약 satisfies.
