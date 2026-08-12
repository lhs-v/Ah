# 벤치마크·데이터셋 엔티티 설계 — 엔티티 층 확장 1차

브레인스토밍 확정본(2026-08-12). 사용자 결정: 첫 사이클 = 공통 기반 + 벤치마크(저자 웹 agent는 2차, 기관은 저자 다음) · CWC 시드 자동 생성 · **B 재실행 수용**(프롬프트 개정 = 버전 상향 = 103편 재큐잉 — 과거 노트 62편의 벤치마크 언급 회수가 부수 효과) · links 편집 UI 첫판 제외 · 접근 A(Pass D 세 번째 kind 편입).

## 1. 무엇을 만드는가

벤치마크·데이터셋을 개념·분야와 나란한 **세 번째 엔티티**로 세운다. 페이지는 개념과 동형(정의·내 서재에서·이력·편집·잠금)이되 **원본 링크 카드**가 추가된다 — 보강 LLM이 웹 검색으로 공식 페이지·HF·GitHub·원 논문을 찾아 근거와 함께 저장하고, 사용자는 클릭해 원본을 확인한다.

이 결정이 §5e/§5f의 미결(벤치마크를 개념 카탈로그에 넣을까)을 해소한다 — 별도 kind로 가르면 카탈로그 오염 문제 자체가 소멸한다. 보류 5건(MMLU·HumanEval·BIG-bench·C4·SWE-bench)의 종착지가 여기다.

## 2. 왜 지금 — 그리고 왜 이 모양

- 원천 세 갈래가 이미 DB에 있다: CWC `papers.benchmark_dataset` **32편**(결정론) · HF 아티팩트 테이블(스키마 준비) · 노트 언급 **62편**(Pass B 제안 대기). 방치하면 세 갈래가 딴 살림("AIME 2024" vs "AIME24")을 차린다 — 통제 카탈로그·dedup 게이트·별칭·승인 교정을 개념에서 그대로 이식하고, **HF dataset ID를 정경 식별자 앵커**로 쓴다(저자의 `s2AuthorId`와 같은 역할).
- 웹 링크 찾기는 저자 신원 검증(2차 사이클)의 **가장 쉬운 리허설**이다 — 동일성 문제가 없어(벤치마크명은 충분히 고유) 헤드리스 WebSearch 사용의 첫 검증 무대가 된다.

## 3. 데이터 모델

- `benchmarks`: id uuid PK · name · slug unique · aliases jsonb(표기 변형·병합 흡수 — methods 동형) · origin `'cwc' | 'promoted'` · status `'active' | 'merged'` · **hfId** text unique nullable(정경 앵커) · **links** jsonb `{kind: 'official'|'hf'|'github'|'paper', url, reason}[]` nullable(null=미탐색) · createdAt.
- `paper_benchmarks`: paperId FK · benchmarkId FK · source `'cwc' | 'note' | 'note_auto' | 'manual'` · **quotes** jsonb(개념 링크와 동형 — Pass B가 찍은 근거 인용) · PK(paperId, benchmarkId).
- 절·이력: 새 테이블 없음 — `entity_sections`/`entity_revisions`의 `entityKind` enum에 `'benchmark'` 추가. `EntityKind` 타입 확장에 따라 kind 분기 보유 5곳(게이트 `linkedEntities`·발췌 `loadLinkQuotes`·이력 `entity-history`·편집 `section-edit`/`entityExists`·API `logic.ts`)에 benchmark 갈래가 는다 — 이것이 "공통 기반"의 실체이고, 각 갈래는 기존 두 kind와 동형 테스트를 요구한다.
- links에 잠금 없음: 인입이 **비어 있을 때만 채우므로**(§6) LLM이 사람 확인 거친 값을 덮는 경로가 없다. 사용자 교정은 후속(links 편집 UI — §10).

## 4. 시드·수집 경로

1. **CWC 시드(자동·idempotent)**: 주간 수확에 스텝 추가 — `papers.benchmark_dataset` 문자열 → slug 정규화(소문자 kebab: 공백·구두점→대시, 개념 slug 관례와 동일 — "AIME 2024"→`aime-2024`) → `benchmarks` upsert(origin cwc, name은 원 표기 보존) + `paper_benchmarks`(source cwc). 자동 생성 근거: CWC는 외부 사실(§6b, CWC methods/tasks 자동 시드 선례). 표기 변형 병합은 별칭+사람 몫(초기 32건은 표기 그대로).
2. **Pass B 확장**: 프롬프트에 벤치마크 어휘 목록 주입 + `benchmark_links` 채널 — 기존 어휘는 자동 링크(quotes 동반·coalesce upsert — 개념과 동형), 신규는 인박스 `note_benchmark_link` 카드(승인 시 생성, E-1 교정·dedup 게이트 동형). `PASS_B_VERSION` h1-5→h1-6 → **103편 재큐잉 수용**(사용자 확정 — 과거 언급 회수 겸용).
3. **보류 5건 이관**: 벤치마크 카탈로그 가동 후 수동 — 기존 `note_concept_link` 카드 5건 거절(사유: 벤치마크로 이관) + benchmarks 직접 생성. 5건이라 스크립트 없이 psql/UI.

## 5. 보강 — Pass D 세 번째 kind

게이트(링크∧노트 술어·기준선 합집합·빈 페이지 우선)·발췌(quote-우선→이름→summary)·상한·인입(엔티티 단위 원자성·트랜잭션 안 잠금 재독)·수렴 전부 **기존 사슬 그대로** benchmark kind로 확장한다. 다른 것은 둘뿐:

- **프롬프트 변형**: 명사 "벤치마크", 절 질문 — 정의는 "무엇을 어떻게 측정하는가", 내 서재에서는 "어느 논문이 어떤 용도·성적으로 썼는가". 추가 지시: 웹 검색으로 공식 페이지·HF dataset·GitHub·원 논문을 확인해 출력 JSON의 `links` 배열(kind·url·**reason 필수** — 근거 없는 링크는 파서가 버림, quotes와 같은 강제)로. HF를 찾으면 `hfId`도.
- **러너**: benchmark kind 호출에만 `--allowedTools WebSearch`(claude 헤드리스). 웹 사용으로 호출당 시간이 늘 수 있음 — 실측 후 회당 예산 판단(§9).

인입: links·hfId는 절이 아니다 — `benchmarks` 행 UPDATE, **비어 있을 때만**(coalesce 패턴). 절 판정(no_change 등)과 독립: 웹에서 못 찾으면 links 빈 채로 정상이고 그 사실이 절 판정에 영향을 주지 않는다.

## 6. 페이지

- `/benchmarks/[slug]`: 개념 상세 동형 — 절 블록(`EntitySectionsView` kind 확장으로 편집·잠금·배너·이력 전부 재사용) + **링크 카드**(종류 라벨·클릭 → 원본·reason 툴팁) + 사용 논문 타임라인. 목록 `/benchmarks` 1페이지(개념 목록 동형).
- `/status`: D 큐·내부 피드는 게이트 확장이 자동 포함(피드 kind 라벨만 추가).
- 논문 허브·인박스 칩: 벤치마크 레인(개념 칩 문법).

## 7. 구현 순서

1. 스키마(benchmarks·paper_benchmarks·entityKind 확장) + CWC 시드 스텝
2. 공통 기반 — kind 분기 5곳 확장(각각 동형 테스트)
3. Pass B 확장(어휘 주입·자동 링크·인박스 카드·h1-6)
4. Pass D 확장(프롬프트 변형·links 파서·인입·러너 WebSearch)
5. 페이지(상세·목록·칩)
6. 운영: 시드 실측 → B 재큐잉 소진 → 1종 실보강 검수 → 전량 보강 → §9

## 8. 위험

| 위험 | 완화 |
|---|---|
| CWC 벤치마크명 표기 변형으로 시드 파편화 | slug 정규화 + aliases + 병합은 후속(개념 mergeMethod 동형 — 배선은 이번 범위 밖) |
| WebSearch가 틀린 링크를 찾음 | reason 필수 + 페이지에 근거 툴팁 + 사람 클릭 확인이 최종(첫판은 표시만, 교정 UI 후속) |
| links만 비고 절이 있으면 재후보 안 됨 | 수용 — 게이트에 links 조건을 넣으면 수렴이 흔들린다. 회수는 버전 캠페인 |
| WebSearch로 호출 시간·비용 증가 | 1종 실측 후 회당 예산 결정(§9) — benchmark kind만 도구 허용이라 개념·분야 보강은 무영향 |
| B 재큐잉이 개념 쪽 부수 변화 유발 | quotes 캠페인에서 검증된 경로(재상정 가드·coalesce) — 신규 벤치마크 카드만 추가됨 |

## 9. 실측·검증 (구현 후 필수)

- 시드: 32편 → 벤치마크 몇 종·링크 몇 건(중복 접힘 실측).
- B 재큐잉 소진 후: 벤치마크 자동 링크·인박스 카드 수, 개념 쪽 무손(링크 수 불변) 확인.
- 1종 실보강: 절 품질(노트 대조)·links 정확성(사람 클릭)·호출 시간. 그다음 전량.
- 수렴: 보강 후 게이트 잔여 0 + 같은 종 재선정 없음.
- §9 기록: 벤치마크 종수·links 채움률·hfId 매칭률.

## 10. 범위 밖

- links 편집·재탐색 UI(첫판은 표시만) · 벤치마크 병합 UI(mergeMethod 동형 — 필요해질 때) · 저자·기관(2차 사이클 — 별도 브레인스토밍) · HF API 직접 연동(paper_artifacts 확장 — 링크 찾기는 웹 검색으로 충분, API는 필요 실증 후) · 리더보드 수치 표시(bestRank/bestMetric은 논문 쪽에 이미 있음 — 벤치마크 페이지 집계는 후속).
