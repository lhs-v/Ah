# 검증 라인(Verification Line) 설계 — V 큐와 벤치마크 검증기

2026-08-15. 벤치마크 엔티티 사이클(2026-08-12-benchmark-entity-design.md)의 후속. 사용자 결정으로
확정된 규칙을 파이프라인에 편입한다. 구현은 **benchmark-entity 병합 후 새 브랜치**에서.

## §1 배경 — 왜 지금

h1-6 재큐잉(103편)이 신규 벤치마크 카드 **217장**을 적립했다. 실측에서 두 문제가 드러났다:

1. **수동 판정 병목**: 벤치마크 엔티티의 가치는 "서재에서 같은 벤치마크를 쓰는 논문들이 한 페이지에
   모이는 것"인데, 신규 제안이 전부 사람 카드 승인에 걸리면 이 뷰가 인박스 처리 속도로만 자란다.
2. **표기 파편화**: prefix 접기를 벤치마크에서 의도적으로 껐기 때문에(swe-bench-verified≠swe-bench
   — 6681a8b) 같은 벤치마크의 표기 변형이 별도 slug 카드로 온다(`wmt-14-en-de`/`wmt-2014-en-de`/
   `wmt-en-de`, `sst-2`/`sst2`, `mscoco`/`ms-coco` — 217장 실물 관측).

한편 Pass D 벤치마크 종의 1종 실보강(mmlu)이 **headless `claude -p` + `--allowedTools WebSearch`가
링크 수집에 실용적으로 동작함을 실측**했다(79초·links 3건 전부 200·hfId 정경). 같은 메커니즘을
제안 검증에 쓴다.

## §2 사용자 규칙 (확정)

- **게이트는 공개 URL 하나뿐**: 웹에서 실제 공개 실체(공식/HF/GitHub/논문 중 하나 이상의 실 URL)가
  확인되면 자동 생성+연결. 서재에서 1편만 써도 저장한다(사용 편수는 조건이 아니다 — 사용자 선택지
  "공개 URL만" 확정). 확인 안 되면 자동 탈락.
- **예외**: 공개 실체가 없어도 **제안 출처 논문이 그 벤치마크·데이터셋을 만든 원 논문이면 저장**
  (DrawBench·Chatbot Arena류 — 그 논문이 곧 실체).
- **상시 규칙**: 이번 217장 소급 + 앞으로 매 회차 자동.
- **확장성**: 벤치마크 전용으로 만들지 말 것 — 이후 저자("동명이인 아닌지 웹 확인")·기관 검증이
  같은 라인에 꽂힌다.

## §3 검증 라인 — 범용 구조

**검증기(verifier)** 하나는 네 조각의 계약이다. Pass D의 구조(게이트→프롬프트→파서→인입)와 같은
정신이고, 각 조각은 독립 테스트 가능해야 한다.

| 조각 | 계약 |
|---|---|
| **선별 select(db, limit)** | DB에서 검증 대상을 결정론 순서로 수집. LLM 없이 끝낼 수 있는 대상(명부 일치·어휘 일치)은 **여기서 즉시 처리**하고 예산을 안 쓴다. |
| **프롬프트 build(db, target)** | 컨텍스트+질문+출력 스키마. 도구 필요 여부는 검증기가 선언(`allowedTools` — 벤치마크는 `["WebSearch"]`). |
| **파서 parse(raw)** | **던지지 않고 빈손(null) 착지**(parsePassDOutput 동형). 형식 위반·근거 없는 판정은 버린다. |
| **인입 apply(db, target, verdict)** | 판정의 적용을 **한 트랜잭션**으로. 실패 시 전체 롤백 → 대상이 다음 회차에 재선정(수렴은 카드 상태 전이가 담보 — 아래 §4 인입). |

**러너 편입**: note-run에 **V 큐** 추가. 순서는 `A→B → V → D` — V가 만든 신규 벤치마크는 그 회차 D
스냅샷에는 없고 다음 회차 D가 잡는다(게이트 수렴 계약 그대로, 같은 회차 재스냅샷 금지). 예산은
정책 노브 **`verifyLimitPerRun`(기본 0)** — enrich 관례 동형(산출을 한 번도 보기 전에 배치가 먼저
달리지 않게), /status 정책 패널에 노출. 시간창·잠금·runNow·job_runs 로그 전부 기존 재사용.

**수렴 장치**: 카드가 approved/rejected로 전이되면 선별에서 빠진다. 파싱 실패(verdict null)는 카드를
pending으로 남긴다 — 다음 회차 재시도되지만 회차 예산이 상한이고, 인박스에 그대로 보이므로 사람이
언제든 수동 승인/거절로 탈출시킬 수 있다(무한 루프 없음·조용한 유실 없음).

**관측**: 러너 로그 1줄(`passVDoneLine` — "검증 N종: 생성 a·접힘 b·원논문 c·거절 d·어휘 e·명부 f·
실패 g", 파싱실패는 >0일 때만 여덟째 칸 — 전량 파싱실패 회차가 '완료'로 위장하지 않게) + job_runs
요약 키. *(2026-08-17 갱신: 원안의 여섯 칸에 어휘(autoApprove) 칸이 플랜 V-Task 5에서 추가됐고
구현이 플랜을 따름 — 플랜·코드가 정본.)* 요약 키 집합은 계약(NoteRunSummary satisfies)이므로 키
추가는 플랜에서 명시 태스크로 다룬다.

이번 사이클 구현 범위는 **이음새(러너 V 큐·검증기 계약) + 벤치마크 검증기 1개**다. 저자·기관
검증기는 만들지 않는다 — 꽂을 자리만 보장한다.

## §4 벤치마크 검증기 (첫 구현)

**선별** — pending `note_benchmark_link`(isNew=true)를 **유니크 slug로 묶는다**(카드 여러 장 = 한
대상). 순서는 카드 최초 created_at asc → slug asc(결정론). LLM 전에 두 갈래를 즉시 처리:

1. slug가 **기존 active 벤치마크 slug·alias와 일치**(resolveNewBenchmarks 재사용 — prefix 접기 없음)
   → 검증 없이 그 벤치마크로 카드 전부 자동 승인(호출 0).
2. slug가 **거절 명부와 일치** → 카드 전부 자동 거절(호출 0). 명부 = 같은 slug의 rejected
   `note_benchmark_link` 카드 존재 여부(별도 테이블 없음 — §6).

나머지가 LLM 검증 대상. **회차 안에서 순차 처리하고, 생성 즉시 어휘에 반영**한다 — 같은 회차에
`wmt-14-en-de`·`wmt-2014-en-de`가 둘 다 신규면 앞 것이 생성된 뒤 뒤 것의 프롬프트 어휘에 실려
foldInto로 접힌다(병렬이면 파편 2행이 되므로 순차가 계약).

**로컬 증거 수집(결정론 — 웹검색 전에)** — 벤치마크를 쓰는 논문은 대개 원문에 실체를 남긴다.
프롬프트를 빌드하기 전에 출처 논문들의 로컬 재료에서 후보를 캔다(LLM 무관·순수 함수):

1. **원문 각주 URL**: `papers.fullText`(없으면 pages)에서 벤치마크 명칭 주변 창(±N자)의
   `https?://` URL을 정규식 추출 — HumanEval을 쓰는 논문의 각주에는 보통
   `github.com/openai/human-eval`이 그 자리에 있다. 호스트로 kind를 선분류(huggingface.co→hf ·
   github.com→github · arxiv.org/doi.org→paper · 그 외→official 후보).
2. **참고문헌 매칭**: `paper_references`에서 벤치마크 명칭과 제목이 겹치는 항목을 찾으면 그
   서지(arXiv id·S2)가 **원 논문 링크의 결정론 후보**가 된다("Measuring Massive Multitask
   Language Understanding" → mmlu의 paper 링크).

**프롬프트 컨텍스트** — ① 카드들의 reason·quotes(최대 5장 발췌)와 출처 논문 제목·연도, ② 위
**로컬 후보**(각주 URL·참고문헌 매칭 — "원문이 제시한 후보"로 표기), ③ 기존 active 벤치마크
전체 어휘(slug·name·aliases — foldInto 후보), ④ 질문: "로컬 후보를 우선 검증하고, 빠진 것
(공식 페이지·HF id 등 원문에 없는 실체)만 웹에서 보완하라. 기존 어휘 중 같은 것의 표기 변형이면
그쪽을 지목하라. 출처 논문 자체가 이것을 만든 논문인지도 판정하라." 링크 규율은 Pass D와 동일
문구(SSOT 4종·항목당 reason 필수·**추측 URL 금지**·못 찾으면 빈 배열). 로컬 후보가 있으면
웹검색은 보완이 되고, 없으면 스펙 원안대로 웹검색이 주가 된다 — 어느 쪽이든 판정 근거(reason)에
출처(원문 각주인지 웹인지)를 남기게 한다.

**출력 스키마·파서** —

```json
{ "verdict": "public" | "origin_paper" | "not_found",
  "name": "정식 표기", "slug": "교정 slug(선택)", "aliases": ["표기 변형"],
  "foldInto": "기존-slug 또는 null",
  "links": [{ "kind": "official|hf|github|paper", "url": "https://…", "reason": "…" }],
  "hfId": "org/name 또는 null", "reason": "판정 근거 한 문장" }
```

파서 강제: verdict·reason 필수. `verdict=public`인데 links가 비면 모순 → 빈손 착지(다음 회차
재시도). `foldInto`는 프롬프트에 실린 어휘의 slug만 허용(밖이면 버림). links 파서는 Pass D의
`parseBenchmarkLinks` 재사용(SSOT kind·http(s)만·reason 필수). slug 교정값은 벤치마크 slug 규칙
(소문자 kebab)으로 재정규화하고, 비거나 기존 unique와 충돌하면 원 slug 유지.

**인입(한 트랜잭션)** —

- `public` + foldInto null → `benchmarks` 생성(origin **promoted**·name·aliases에 원 slug 포함) +
  links·hfId 저장(hfId는 **unique 사전 확인 후 충돌 시 그 필드만 포기** — ingest-pass-d.ts 동형) +
  같은 slug 카드 전부 approved + `paper_benchmarks` upsert(source **note_auto** — 사람 손을 안 탄
  링크라는 기존 어휘 그대로, quotes는 카드 payload에서 coalesce — approveNoteBenchmarkLink 동형).
- `public` + foldInto → 대상 벤치마크 **aliases에 이 slug 추가** + 카드들을 그 벤치마크로 승인
  (링크 upsert 동일). 신규 행 생성 없음.
- `origin_paper` → 신규 생성 + links에 최소 `{kind:"paper", url: 출처 논문의 arXiv abs URL,
  reason:"이 벤치마크를 도입한 원 논문"}`을 **결정론으로** 채운다(LLM이 다른 links를 찾았으면 병합).
  출처 논문에 arXiv id가 없으면 links는 null로 두고 생성만 한다(추측 URL 금지가 우선).
- `not_found` → 카드 전부 rejected + payload에 판정 reason 병기(rejectSuggestion 사유 관례).

**저장 전 HTTP 실측** — 인입 직전에 links의 각 URL을 실제 요청(GET·리다이렉트 추적·짧은 타임아웃)
해 2xx/3xx만 통과시키고, 실패한 **항목만** 버린다(전체 판정은 유지 — 살아남은 링크가 1건 이상이면
public 성립). 죽은 링크·환각 URL이 화면 링크 카드에 실리는 것을 결정론으로 차단한다 — 1종 실보강
때 코디네이터가 수동으로 한 curl 검수의 자동화다. 일시 장애로 산 링크가 버려지는 경우는 그 slug가
재검증될 일이 없어 자연 복구가 없지만, links 편집 UI(§10 밖) 전까지는 수동 SQL 구제로 수용한다.

**접기(foldInto)의 보수성** — 오접은 병합 해제가 어렵고 파편은 병합으로 수습 가능하므로, 프롬프트가
"**확신이 없으면 foldInto 대신 신규**"를 명시한다. 접기 근거는 강한 것만(같은 hfId·같은 공식명).
개념 dedup에서 prefix 접기를 끈 것과 같은 정신.

## §5 Pass D와의 역할 분담 (코드 변경 0)

검증기 출신 벤치마크는 생성 시점에 links·hfId가 차 있다 → Pass D의 links 인입은 `WHERE isNull`
가드라 건드리지 않고 **절만 쓴다**. CWC 시드 출신(links null)은 지금처럼 Pass D가 채운다. 가드
하나가 역할 분담을 자동으로 해내므로 ingest-pass-d는 무변경.

## §6 거절의 기억

rejected `note_benchmark_link` 카드가 곧 명부다(테이블 추가 없음). 같은 slug를 새 논문이 또
제안하면 선별 갈래 2가 호출 없이 자동 거절한다. 비공개→공개 전환의 구제는 **수동 생성**(promoted)
— 생성 순간 어휘에 실려 선별 갈래 1(자동 승인)로 흡수되고, 이후 Pass B 자동 링크도 동작한다.
사람이 인박스에서 카드를 직접 승인한 경우도 같은 효과(수동 경로는 언제나 검증기를 우회할 수 있다).

## §7 소급 — 217장

별도 배치 없음. V 큐가 다음 틱부터 소진한다. 217장의 유니크 slug는 약 150종(중복 카드는 한
판정으로 일괄 처리) — slug당 ~80초(1종 실보강 실측)면 verifyLimitPerRun=50 기준 3틱. 첫 산출
검수 전 기본값 0 유지 → 코디네이터가 1종 실측 후 개방(Pass D 운영과 같은 검수-먼저 관례).

## §8 위험

| 위험 | 완화 |
|---|---|
| LLM이 무관한 URL을 확신함 | **로컬 우선**(원문 각주·참고문헌이 1차 원천 — §4) + 파서 http(s) 강제 + **저장 전 HTTP 실측**(죽은 URL 차단) + reason 필수 + 링크 카드가 화면에 노출되어 사람 눈에 걸림. 살아있는-그러나-무관한 URL만 남는 잔여 위험이고, 교정은 수동 SQL(links 편집 UI는 §10 밖) |
| 접기 오판(다른 벤치마크를 병합) | §4 보수성 규칙 — 확신 없으면 신규. 파편은 후속 병합으로 수습 가능, 오접은 어려움 |
| 회차 길이 폭증(B·V·D 연쇄) | verifyLimitPerRun 노브로 조절. V는 유니크 slug 단위 + 선별 즉시처리로 호출 최소화 |
| 파싱 실패 반복 | 카드 pending 유지 + 인박스 수동 탈출구. 회차 예산이 재시도 상한 |
| verdict의 근거 소실 | 승인은 벤치마크 행(links·aliases·hfId)이, 거절은 카드 payload 사유가 기록 |

## §9 관측·지표 (수렴 시 기록)

생성/접힘/원논문/거절/명부 비율 · links kind 분포 · hfId 매칭률 · 판정당 호출 시간 · 접기 목록
(사람 눈 검수 대상) · "hfId 충돌로 포기" grep.

## §10 범위 밖

저자·기관 검증기(다음 사이클 — 이음새만) · cwc/promoted 기존 벤치마크의 소급 재검증 · links 편집
UI · 명부 열람 UI · verdict 이력 전용 테이블.

## §11 진행 순서

benchmark-entity **Task 7 마감(전량 보강 수렴 → §9 기록 → master 병합)이 선행**. 그 후 이 스펙으로
writing-plans → 새 브랜치 구현. 러너가 체크아웃 브랜치를 도는 구조상, 개발 기간 중 러너 정책은
benchmark-entity 사이클과 같은 처방(개발 중 V 예산 0 → 마지막 태스크에서 개방).
