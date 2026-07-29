# H — 논문 에이전트 (정리 노트 + 분류·연결 제안 + 추천 루프)

> 2026-07-23. G 스펙 §7(LLM 정리 노트 예약)을 승계·확장하는 살아있는 스펙. D-2c(위키 2.0 "페이지=뷰")를 최종 흡수 — 구 위키의 별도 부활은 없다.
> 사용자 확정(07-23): ① 정리와 판단 제안을 한 트랙으로 통합(원문 읽기 1회 — 비용 절감) ② 입력 = **PDF + 현 DB 컨텍스트** ③ 용어 = **연구 용어 영어 보존**(transformer를 "트랜스포머"로 번역 금지), 설명문은 한국어.
> **구조 확정(07-23 2차): 2패스, 둘 다 Claude** — Pass A(무거움·claude -p): PDF+서재 인용 이웃(**사실만**) → 정리 노트. Pass B(가벼움·**같은 claude -p 배치에서 연달아** — 사용자: Ollama 안 씀): **노트**+분류 체계(Area·Task·개념 목록) → 판단 제안. 입력이 노트라 B 비용은 작다. 분리 기준 "**사실은 A로, 체계는 B로**"(요약의 분류 편향 차단). 원문 읽기는 여전히 1회 — 체계 변동 시 **B만 재실행**(부분 무효화가 구조적으로 성립). Pass A 노트에 "분류 신호 섹션"(핵심 개념·방법 후보)을 명시해 B 입력 품질을 A가 책임진다.

## §0. 핵심 구도 — 1패스, 2계층

논문 한 편당 에이전트가 원문+서재 맥락을 한 번 깊게 읽고, **신뢰 등급이 다른 두 계층**을 산출한다:

| 계층 | 산출물 | 처리 |
|---|---|---|
| **콘텐츠** | 구조화 정리 노트(§2) — 전 항목 PDF 근거 앵커 | 저장·즉시 표시. 승인 불요(앵커로 사용자가 자가 검증) |
| **판단** | Area 제안·Task 연결·개념 연결·수집 후보 | **전부 classifyInbox 문법**(제안→사람 승인). 자동 적용 0 — 이정표 철거 교훈 |

원칙: LLM 판정 과신 실측(빗변 97.6% vs LLM 27%)에 따라 **결정론이 먼저, LLM은 본문 이해가 필요한 곳만**. 근거 앵커는 생성이 아니라 **검증이 본체**(§4).

## §1. 입력 — PDF + DB 컨텍스트 패키지 (사용자 07-23)

프롬프트 입력 2부:
1. **원문**: buildPaperContext 계열(60K 예산 전례) — fullText/pages.
2. **컨텍스트 패키지**(통제 예산 ~수천 토큰, 전량 로드 금지·투영만):
   - **내 Area 전체 리스트**(8종 — slug·이름·한 줄 정의·현재 편수): Area 제안이 "전체 리스트 대조"가 되기 위한 필수 입력(사용자 지적).
   - **Task 목록**: 이 논문의 CWC tasks(있으면) + 코퍼스 전체 task slug 목록(77개 — 소량).
   - **기존 개념 슬러그 목록**: 중복 개념 생성 방지 — **구 위키 슬러그 드리프트의 직접 처방**. 신규 개념은 "기존에 없음"을 확인한 것만 제안.
   - **서재 인용 이웃**: citations에서 이 논문의 직계 조상/후손(제목·연도, 상위 N) — 연결 제안 근거이자, 정리 노트 "기존 접근법 한계"가 서재 논문을 실명으로 짚는 재료(**차별점: 서재 맥락화 정리**).
   - **기존 신호**: S2 fields·현재 분류 상태·venue.
- 패키지는 `contextSnapshot`으로 노트에 요약 저장(§3) — 어떤 Area/개념 체계 기준의 판단인지 재현 가능. **부분 무효화**: 원문 변경 → 전체 재생성 / Area·개념 체계 대변동 → 판단 제안만 재생성(콘텐츠 유지).

## §2. 정리 노트 콘텐츠 (사용자 요구 원형 승계)

섹션: 연구 배경·동기 / 기존 접근법 한계(서재 이웃 실명 언급 가능) / 핵심 문제(≤3) / 프레임워크(md) / 핵심 원리 3 / 주요 구성요소(가능하면 코드 기반) / 전체 프로세스 흐름도 / 실험 결과·성능·비용 / 기존 방법 비교·ablation / 실제 use case / 한계.
- **전 항목 근거 앵커**(§4) — 자연스럽게 읽히되 원문 대조 가능.
- **용어 규칙(사용자 07-23)**: 연구 용어(모델명·기법·지표 — transformer·attention·ablation·BLEU 등)는 **영어 원형 보존**, 설명 문장은 한국어. terms.ts 영어 Base 규약과 정합.
- **섹션별 정직 표기**: 근거 부족·해당 없음 섹션은 "생성 불가/미보고"로 남김(전체 폐기 금지·날조 금지 — "본문에 없으면 없다"를 스키마로 강제).

## §3. 스키마 (초안 — 플랜에서 확정)

- `paper_notes`: paperId(unique cascade)·sections(jsonb — 섹션별 {md, anchors[], status:"ok"|"insufficient"|"n/a"})·anchors는 {quote, page, start, end, verified:boolean}·model·promptVersion·contextSnapshot(jsonb 요약)·createdAt. 가드레일 ④의 명문화된 예외(비싼 산출물 — attentionCross 전례).
- 판단 제안: **신규 테이블 없음** — classifyInbox kind 확장(area_suggest는 기존, +task_link·concept_link·collect_candidate). payload에 근거 앵커 동봉. 승인 시 실존 재검증(approveUnclassifiedPaper 전례).
- `needsSummary` 큐: ingest_jobs step 추가 대신 papers 컬럼 or 경량 큐 — 플랜에서 결정(파이프라인 불변식 유지).

## §4. 생성·검증 파이프라인

1. **생성** = 로컬 headless `claude -p`(구독 비용 0) 배치 — 트리거 3종: 이벤트(수확 완료→큐 적립)·기간(weekly 스텝)·수동(허브 버튼). **주력(pinned) 우선.** 회당 N편 제한(구독 한도 실제 제약 — 07-22 실측)·논문당 1회+무효화 시만.
2. **앵커 검증(결정론·Ollama 불요)**: 생성된 quote를 원문 실존 문자열 검증(textmap 오프셋 해석) — 실패 시 verified:false "미배치" 정직 표기(세상의 밑줄 5.9%·Elicit 결측 날조 교훈).
3. **판단 제안 추출**: 같은 패스의 구조화 출력 — 인박스 적립만.
4. **검증 데이터 부수 수확**: 사용자가 앵커 확인 시 맞음/틀림 기록(하이라이트 인프라 재사용) → qwen vs claude 라우팅 결정의 실측 근거.

## §4b. 태스크×모델 매트릭스 (사용자 07-23 5차)

원칙: **실시간=Ollama, 배치 판단=Claude, 결정론 가능한 곳=모델 없음.** 두 레인 분리 — 인앱 실시간(src/llm LlmTask 라우팅·env 오버라이드)과 배치(`claude -p` 러너 — src/llm 비경유·H 태스크를 LlmTask enum에 넣지 않음).

| 태스크 | 경로 | 모델 | 근거 |
|---|---|---|---|
| qa·explain | 인앱 실시간 | Ollama qwen3.5:9b | 지연 민감·짧은 컨텍스트(기확정) |
| judge | weekly(인앱 경로) | Ollama qwen3:14b | 보정 실측 확정(오판 132→14) — 불변 |
| Pass A(노트) | claude -p 배치 | Claude CLI 기본(Opus) — `--model sonnet` 폴백 옵션 | 품질 결정적·논문당 1회 총량 유한. 하향은 검증 데이터(§4-4) 실측으로 판단 |
| Pass B(제안) | A 직후 같은 배치 | A와 동일 | 사용자 확정(Ollama 배제)·입력=노트라 비용 미미 |
| Pass C(코퍼스) | claude -p 주간/수동 | Claude Opus 고정 | 체계 변경 제안 — 최신중·주 1회 |
| 앵커 검증·재상정 가드 | — | 모델 없음(결정론) | 문자열 실존·rejected 대조 |
| wiki·insight(구) | 동결 | — | H 흡수 — 라우팅 정리 대상 |

- 러너가 --model·promptVersion 관리, 사용 모델은 paper_notes.model 기록(재현성). 1차 방어=야간 배치+회당 N편 제한, 2차=모델 하향.

## §5. 화면

- **허브 탭 "정리 노트"**(예약된 1자리): 섹션 렌더(md·KaTeX)·앵커 클릭→리더 해당 페이지(?from 규약).
- **리더 우측 대조 패널**: 원문 보면서 노트 대조(사용자 원요구 "비교하면서 확인") — paper-tabs 문법.
- **Reading Queue 뱃지 "노트 있음"**(이음매 기예약).
- 인박스: 제안 4종이 기존 트리아지 문법으로.

## §5b. 위키층 (사용자 07-23 고도화 — "전체 DB 분류·정리·링크까지, LLM WIKI 기반")

Karpathy 3층의 재림 — 구 위키 1세대 실패의 처방 내장:
- **개념층 = 조립식 뷰**: 개념 페이지는 저장 문서가 아니라 "그 개념을 쓰는 논문 노트들의 신호 섹션 발췌+앵커"의 집계 렌더. LLM 생성분은 짧은 정의문뿐 — **부패할 본문이 없다**(구 위키 정적 부패의 처방). 슬러그는 기존 목록 대조+승인(드리프트 처방).
- **링크층 = 구조화 연결**: [[텍스트]] 링크 폐지 — paper↔concept·concept↔concept 연결(제안→승인), 백링크는 조인 파생(무저장).
- **Pass C(코퍼스 패스) 신설**: 주기 실행 — 입력=전체 노트의 분류 신호 섹션(압축)+현행 체계 → 산출(전부 인박스): ① 개념 중복/병합 제안 ② Area 진화 제안의 본문 근거 보강(**"어떻게 쪼갤지"** — 예: agent→memory/planning, 노트 개념 클러스터 근거. 구 진화 룰은 "쪼개라"까지만) ③ 누락 링크 발굴. 노트가 압축돼 있어 ~100편도 claude -p 1회 감당 — **노트층이 Pass C의 전제**.
- **Task 페이지의 위키화**: /tasks/[slug] 렌즈에 해당 논문 노트들의 관련 발췌 집계 섹션(Task 어휘=CWC 불변 유지, 내용만 풍부화).
- **지도 개념 모드 원천 교체**: 동결 wikiPages 의존(감사 확인 "동결 사본") → 개념층으로 — 지도·렌즈·허브가 같은 진실.
- **스키마 문서(Karpathy ③) = 컨텍스트 패키지**: Area 체계·개념 목록·terms 규약의 기계 소비형 주입이 그 역할 — 별도 문서 불요.
- 비스코프 유지: 조직·인물 entity 페이지(행위자 트랙과 묶음)·서베이 자동 집필(Pass C는 제안 발굴이지 집필이 아님).

### §5c. 스케일·Area 계층·색 정책 (사용자 07-23 3차)

- **Pass C는 증분형이 기본**: 입력=신규/변경 노트+Area별 집계 프로필(Pass C 자신이 갱신하는 압축 상태)+직전 결론 요약 — 컨텍스트가 증분 크기에 비례(1,000편도 영구 감당). 전량 리베이스는 대개편 시만·Area 분할 실행. 전량 1회 한계선 ~300편 명문화.
- **부트스트랩(현행 Area 재구성 — 사용자 확정)**: H-1 완성→100편 전량 노트(야간 배치)→**Pass C 첫 실행=재구성 모드**(현행 8종은 참고만) → 대개편 diff 카드(유지/개명/병합/신설+이동 목록·근거 앵커) 인박스 → 승인 → 원자 전환(수기 승인 이력 source 보존).
- **색 정책 — "색은 대분류만, 소분류는 공간"**: 대분류=hue 6+misc(중립) 화면 7색 고정 상한(categorical 인지 한계). 소분류=부모 hue 그대로, 지도에서는 기존 Task 소섹터 문법(각도+라벨·MIN_SPAN 4°) 재사용. 구조=`my_areas.parentSlug` 1컬럼(깊이 1 제한·신규 테이블 없음). 소분류 **대분류당 ≤5**.
- **대분류급 성장(예: 로봇) 2단 승격 정책**: ① 소분류 우선(최근접 대분류 하위 신설 — 색 불변) ② 소분류가 기존 대분류 최소 편수 초과+지속 성장 시 "대분류 승격" 제안 — 자리 문제(최소 대분류 병합/강등 or 7번째 hue 예외)를 함께 제시, 사용자 결정. **색 안정 원칙: 기존 대분류 hue 재배정 금지, 신규만 새 색.**
- **파편화 방지**: Area=무저장 파생(논문→task→map→area)이라 체계 변경=매핑 수정뿐(논문 행 무접촉) — 소분류도 동일 구조. slug 개편 시 aliases(venue 전례)로 ?area= 딥링크 호환. 전환=executeSplit/Merge 원자 트랜잭션 확장.

### §5d. Pass C 실행·피드백 루프 (사용자 07-23 4차)

- **실행 주체**: 로컬 headless `claude -p`(A/B 동일) — 주기=weekly 스텝 편입(weekly-run.ts+register-task.ps1 패턴: 러너가 증분 노트+프로필 수집→호출→구조화 출력 파싱→인박스 적립), 수동=/status 실행 버튼. 클라우드 루틴 배제(기확정).
- **승인/거절 = 웹 인박스**(classifyInbox 트리아지 문법 — 대개편 diff 카드도 동일 화면).
- **피드백 루프 — "승인은 상태로, 거절은 피드로"**:
  - 승인 → 즉시 체계 변경 → 다음 실행의 컨텍스트 패키지가 현행 체계를 재독 — **별도 전달 장치 없음**(상태=기억, 파편화 0).
  - 거절 → 상태 불변이므로 2중 장치: ① **재상정 가드(결정론)** — rejected 제안은 근거 유의미 변화 전 재상정 금지(구 이정표 reproposal guard 전례) ② **거절 피드(프롬프트)** — 다음 실행 입력에 최근 거절 목록+사유 요약. 인박스 거절에 **선택적 한 줄 사유** 입력 추가.
  - +직전 결론 요약(§5c)이 실행 간 연속성 담당. 에이전트는 학습이 아니라 매 실행 (현행 체계+거절 피드+직전 요약) 재수신으로 결정을 존중.

### §5e. 분류층 이관 — area/task/concept 단일 원천 재설계 (사용자 07-24 확정)

> §5b·§5c·§6b를 하나의 견고한 이관 설계로 확정한다. 사용자 요구: "단순 덧붙이는 설계 말고 완벽히 이관되어 견고한 설계"(area/task/concept은 지도·렌즈·허브·홈이 함께 쓰므로). E-3의 룰기반 Area(하드코딩 8종)를 **개정·격하**한다.

**핵심 원리 — "덧붙이기가 아니라 원천 교체"**: 지도(`graph/query2.ts` loadGraph2)·`map-stats`·렌즈(/tasks·/concepts)·허브·홈은 area를 **저장값으로 읽지 않고** 쿼리 시점에 `논문→primary task→taskAreaMap→myArea(hue/slug)`로 **조인해 계산**한다(`paperMyArea`와 동일 체인·무저장 파생). 따라서 소비처를 하나씩 이관할 필요가 없다 — `myAreas`+`taskAreaMap`을 **무엇이 채우는가**(현재=하드코딩 SEED_RULES)만 바꾸면 전 소비처가 자동으로 새 진실을 반영한다. 이 기존 파생 구조가 단일 원천을 강제하므로 이관이 견고하다.

**세 축 단일화 모델**(공통 3규칙: 외부 CWC/S2=기본값 · 사람 승인=최상위 · 무저장 파생):

| 축 | 저장 변경 | 원천(단일화 후) | 색·지도 |
|---|---|---|---|
| **Area** `my_areas` | +`parentSlug`(대분류/중분류 depth-1) | **Pass C 재구성→승인이 유일 진실**. 하드코딩 SEED_RULES는 "노트 0일 때만 쓰는 콜드스타트 폴백"으로 격하(authoritative 아님·순차 대체라 병렬 파편화 0) | 대분류=6 hue+misc(categorical 상한 7), **중분류=부모 hue+공간**(singularity 소섹터 각도·라벨 재사용) |
| **Task** `tasks`/`paper_tasks` | +`origin`(cwc\|approved·cwcId null 허용) | CWC 기본값 **+ 사람 승인 확장**(CWC 부재·task 0 공백 메움) — "잎 불변"(§6b 구결정) 해제. 신규는 제안→승인+임베딩 중복판정 | 지도 소섹터(기존 문법) |
| **Concept** `methods`/`paper_methods` | `paper_methods.source`에 `note` 추가 | CWC + promoted(이미 있음) **+ note 승인** — 제안→승인만(H부터) | 개념 모드 원천(동결 wiki_pages→개념층) |

**실제 변경분(전부 컬럼 추가·기존 무파괴)**: ① 스키마 3건(`my_areas.parentSlug`·`tasks.origin`·`paper_methods.source` note) ② 원천 격하(SEED_RULES를 authoritative에서 제거→콜드스타트 함수화, Pass C 재구성이 `my_areas`+`taskAreaMap` 채움) ③ **지도 렌더만 실변경**(대/중분류 색·섹터 — 데이터 조인 불변) ④ 소비처는 `my_areas` parent 반영만.

**재분할된 경계 — "개별=H-2, 체계=H-3"**: 개별 논문의 area는 task 연결로 결정되는 파생값(별도 저장 없음이 정답)이라 `note_area_suggest`는 개별 승인 대상이 아니다 → H-2에서 제외, task 연결로 흡수. area 체계(대/중분류) 자체는 코퍼스 단위(Pass C) 사안 → H-3. **부트스트랩 의존**: H-2로 노트를 쌓아야 Pass C가 재료(전 노트 분류 신호)를 얻는다.

### §5f. H-3 정상상태 설계 (사용자 07-24 2차 — 파이프라인·승인·병합·소스 재검)

§5e를 정상상태 동작으로 구체화. 이번 대화에서 확정한 6개 결정(H-3 플랜의 근거):

1. **승인 절단면 = 동작 종류로 나눈다**(사용자 제안 "링크 자동·병합만 제안"의 정밀화): ① **기존 어휘 링크**(isNew=false, 통제 어휘 재사용)는 **자동 승인**(가능하면 임베딩/슬러그 고신뢰 매칭으로 LLM 없이 결정론) ② **신규 개념 발명**(isNew=true — drift 진입점)은 **제안→승인 유지** ③ **병합·개명**(구조 변경)은 **제안→승인 유지**. 근거: §0 자동적용-0은 "발명·구조변경"에서 유지되고 "기존 링크"에서만 완화 — 링크는 값싸고 안전, 발명이 위험(density 리서치: 실도구는 통제 어휘에 소수 링크·발명 드묾). 블랭킷 자동승인은 파편화를 자동 생성.

2. **병합 = 포인터 재지정 + alias, 논문 행 무접촉**: 개념 B를 A로 병합 시 이미 승인된 `paper_methods`(methodId=B)를 A로 **원자 재지정** + B slug를 alias 보존(딥링크 호환). task도 `paper_tasks` 동형. 전례: Area `executeMerge`가 `taskAreaMap`을 이웃으로 source-보존 재지정(evolution.ts:181). **각 논문은 그대로, 가리키던 포인터만 병합 개념으로** — 100편이 B를 가리켜도 1회 재지정, 논문별 재승인 없음.

3. **CWC/S2 = 앵커 통제 어휘로 격상(노이즈로 버리지 않음)**: 역할 전환 — "자동 분류 권위"(Area에서 은퇴)에서 "**① LLM이 발명 대신 링크할 씨앗 통제 어휘 ② 승인 부재 구간 기본값(§6b) ③ 지도 baseline**"로. 통제 어휘가 drift 방지의 표준 처방(리서치)이라 버리면 매 논문 발명 폭증. 단 **고아·미사용 항목은 활성 표면에서 prune**(코퍼스 0편 CWC task 20개 = 진짜 노이즈 → 노출 제외, CWC 원천 삭제 아님).

3b. **Pass B 개념 dedup 원천 수리(07-24 완료 `4a20b9a`)**: `buildSystemPackage.conceptSlugs`가 동결·비어있는 wiki_pages(0행)에서 읽어 dedup이 무력화됐던 실사고를 methods(active 214)로 교체. 이게 "11개 신규 개념(multi-latent-attention 중복 포함)" 오제안의 직접 원인이었다. 이 수정이 1의 "기존 링크 자동승인"의 전제(대조표가 실개념을 가리켜야 "이미 있음"을 판정).

4. **Pass C 판단 근거 = 노트 개념 클러스터(의미), NOT taskAreaMap 편수**: 옛 `evolutionProposals`는 taskAreaMap 편수 임계(35%+·12편+)로 split/merge 판단 → §5e가 은퇴시키는 룰기반 방식. Pass C는 **노트의 개념 클러스터 근거**로 "어떻게 쪼갤지"까지 판단(§5b "구 진화 룰은 쪼개라까지만"). taskAreaMap을 근거로 삼으면 SEED_RULES 편성을 되풀이하는 순환. taskAreaMap 역할 = ① 현재 논문→area 다리 ② Pass C 입력 = diff 기준선("현행 8종 참고만") ③ 승인 시 재작성되는 출력. "Area별 집계 프로필"(§5c)은 편수가 아니라 **노트 분류 신호의 집계**(Pass C가 유지하는 압축 상태). 입력은 전체 노트 통투입이 아니라 증분(신규/변경 노트+프로필+직전 요약, 부트스트랩만 전량 압축 신호).

5. **paper의 area는 저장 없음·렌더 시 파생**: `논문→primary paperTask→taskAreaMap→myArea`(paperMyArea) 매 렌더 조인. area 분할(executeSplit)은 지배 task의 taskAreaMap을 새 하위 Area로 재지정(source 보존)·**papers 무접촉** → primary task가 옮겨간 논문은 다음 렌더에 자동으로 새 Area에 뜬다. paper의 area는 primary task 하나가 결정(다중 task여도).

6. **구 룰기반 분류 은퇴(H-3 편입)**: 인박스 구 3섹션(unmapped_task 25·unclassified_paper 15·evolution 3 — 전부 룰기반 Area 잔재·superseded) dismiss + **생성기 콜드스타트 격하**(proposeForPaper `ingest/steps.ts:235`·mapAllTasks misc 폴백·evolutionProposals). 데이터 dismiss만 하면 생성기가 재생성하므로 둘은 한 몸. 미분류 15편은 진짜 미분류라 H-2 노트 경로로 재분류.

## §6. H-4 추천 루프 (별도 플랜 — 같은 스펙)

- S2 Recommendations: Area별 저장=양성·인박스 기각=음성(확정 방향). 정리 노트의 핵심 문제·방법·개념이 질의 정밀화(특히 CWC 부재 논문의 분류·추천 공백을 본문 근거로 보완).
- 후보는 collect_candidate로 인박스 — 기존 CollectButton 흐름 재사용.

## §6b. 소스 계층 (사용자 질문 07-23 — "승인이 최상위, 외부는 참조용인가?"의 정답)

계층은 개체마다 다르며, 가드레일 ③(source 컬럼)으로 이미 절반 확립돼 있다. **(07-24 갱신: Task "잎 불변"·Area "룰 추정" 두 칸은 §5e에서 개정됨 — 아래 표는 소스 계층 원리 참고용, 원천 결정은 §5e가 우선.)**

| 개체 | 어휘(체계) 소유 | 논문과의 연결 우선순위 |
|---|---|---|
| Task | CWC 기본값 **+ 사람 승인 확장**(§5e — 구 "잎 불변" 해제) | 승인(manual) > 수확(cwc) — 재수확은 cwc분만 교체(기확립 코드) |
| Area | **내 소유**(내 관점 레이어 — CWC에 Area 없음) | 승인 > **Pass C 재구성**(§5e — 구 "룰 추정"은 콜드스타트 폴백으로 격하) |
| 개념 | H부터 **제안→승인만**(구 위키 자동 생성 폐지) | 승인만 존재 |
| venue·계량 | 외부 사실 | 승인(user) > 채널 우선순위(기확립) |

- CWC·S2는 "참조용"이 아니라 **기본값 계층** — 승인 부재 구간에서는 유효한 진실로 화면·지도를 구동. 사람 승인이 생긴 항목에서만 승인이 우선.
- **현행 Area 결정은 100% 룰(LLM 0 — 07-23 실측 확인)**: 논문 Area=primary task→task_area_map→my_areas 결정론 파생(매 렌더 조인·무저장), 매핑=시드 룰+승인, 애매 논문=proposeForPaper 룰 3순위(다수결→areaCwcId→fields) 제안→승인. **H Pass B는 이 룰 체계의 대체가 아니라 보완**: ① 룰 근거가 비는 곳(CWC 부재·task 0) ② 룰 추정의 근거 앵커 상향 ③ 개념 연결(룰이 원리적으로 불가한 영역)에만 제안을 얹는다 — "결정론 우선, LLM은 회색지대" 원칙 유지.
- **미승인 에이전트 제안은 계층 밖**(인박스에만 존재·시스템 상태 영향 0) — 승인 순간 최상위(manual급)로 승격.

## §7. 비스코프·리스크

- 비스코프: 다중 논문 종합 리뷰(서베이 생성)·자동 적용류 일체·클라우드 루틴(로컬 DB 접근 불가 — 기확정).
- 리스크: ① 구독 한도(배치 상한·야간 실행으로 완화) ② 앵커 검증 실패율(그림·수식 논문 — 섹션 정직 표기로 흡수) ③ 프롬프트 버전 관리(promptVersion으로 재생성 판정).

## §8. 플랜 분할 (07-24 분류층 이관 반영 재편 — §5e 경계 "개별=H-2, 체계=H-3")

- **H-1** 노트 코어(스키마·컨텍스트 패키지 빌더·Pass A/B 생성기·앵커 검증기·허브 탭). **완료(§9).**
- **H-2 = 개별 논문 판단**: Pass B 제안 중 **task_link·concept_link 승인**(기존 paper_tasks·paper_methods 착지)·**task 확장 승인**(tasks.origin=approved·§5e)·리더 대조 패널·Reading Queue "노트 있음" 뱃지·paper_notes.updatedAt(재생성 추적). `note_area_suggest`는 제외(§5e — 개별 area는 task 연결로 흡수). paper_methods.source=note 추가.
- **H-3 = 체계·위키·지도 이관**: Pass C 재구성(현행 8종 참고만→**대/중분류 부트스트랩**·my_areas.parentSlug·색 6+misc)·개념 위키층(§5b 조립 뷰·구조화 링크)·**지도 원천 교체**(동결 wiki_pages→개념층·my_areas 계층)·SEED_RULES 콜드스타트 격하. 전제: H-2로 노트 축적.
- **H-4** 추천 루프(S2 + 노트 신호).
- **H-5** 운영(트리거 3종·한도 가드·weekly 편입·검증 데이터 수확).

## §9. 진행 기록
- 2026-07-23: 스펙 작성(G §7 승계 + 사용자 결정 3건 반영). 이후 2~7차 결정(2패스·소스 계층·위키층·§5c 스케일·§5d 피드백·§4b 모델).
- 2026-07-23: **H-1 구현 완료(feat/h1-note-core — 플랜 9태스크 + 리뷰 수리 4건)**: paper_notes(0029)·타입/파서·앵커 검증기·컨텍스트 패키지(active Area만)·프롬프트·저장/적립(재상정 가드·NOTE_INBOX_KINDS SSOT·뱃지 제외)·선정+러너(Windows claude.cmd 호환)·허브 노트 뷰(예약석). 테스트 909→929.
  **E2E 1편 실측(Youtu-LLM)**: Pass A 91s+Pass B 22s, 섹션 10 ok/1 insufficient, **앵커 verified 65%(20/31)** — §4b 하향 판단의 첫 표본(cli-default 모델), 제안 8건(area 1·task 3·concept 4) 인박스 적립·화면 비노출 확인. H-2 설계 노트: 승인 후 재적립 가능성·paperNotes updatedAt 필요.
- 2026-07-23: **H-1e 개요 정보설계 개선(master)**: 4관점 감사(24발견→11이슈) 종합. 1차(재생성 무): 앵커 밑줄 가시성·**짧은 인용 준-버그 수정**("4e-4"·"MLA"가 exact로 — 8자 가드를 near 전용으로)·위계 역전(섹션 라벨>md heading)·동기→접근→결과→평가 그룹/목차/순번·methods 칩·near 유사도 score 보존. 2차(h1-4 프롬프트·재생성): 리드 요약(summary 최상위·sections._summary 저장)·표→원문 Table 앵커·화자 구분(정리자 해석 마커)·데이터셋 표 정형화·PDF↔개요 양방향 점프. **파서 실사고 수리**: LLM이 md에 넣는 JSON 비허용 이스케이프(`\에`) 관용(sanitizeJsonEscapes). h1-4 재생성 실측(Youtu-LLM): 리드 613자·데이터셋 표 다수·화자 마커 2·앵커 exact 27/near 13/**미배치 1**(이전 11). 테스트 952→968.
- 2026-07-23: **H-1b/c/d 노트 뷰 검수 반영(master)**: (b) 글씨 확대·앵커 클릭 점프(yRatio)·md 복사 버튼(mermaid→h1-3에서 순수 md 화살표/표로, 앱·Confluence 공통 렌더). (c) **앵커 3단계**(exact/near/none — 결정론 3-gram Dice 0.6로 표현 변형을 near(주의)로 구분, 미배치는 진짜 무매칭만)·칩 死버튼 수리. (d) **S2 초록 접이식**(노트가 개요 본체)·near 색 warn-soft(덜 튀게)·**PDF 앵커 밑줄 오버레이**(형광펜과 구별·섹션별 결정론 색·칩 클릭 700ms 펄스·on/off 토글). 재생성 실측: 순수 md(표 253·mermaid 0)·앵커 exact 32/near 9/미배치 0. 테스트 935→952.
- 2026-07-24: **개요 정리 + 앵커 밑줄 버그 수리(master `790bae8`)** — 사용자 검수 4논점:
  - (②③ 완료, `ebf3f03`) 개요 위 S2 tldr은 우리 리드 요약 있으면 숨김(중복)·목차(순서 칩 링크) 삭제.
  - (④ 완료) **개요 method 칩 제거** — signals.methods는 미승인 Pass A 날것 신호라 확정처럼 노출하면 "판단=제안→승인"(§0) 2단계 분류를 우회(사용자 지적). 표시만 내리고 note.signals는 DB 보존(Pass B·H-3 개념층 입력으로만 사용).
  - (① 완료·실사고) **앵커 밑줄 미표시 수리**: 클릭 시 페이지 점프는 되나 밑줄이 보이다 말다 한 원인 = 저장(verify-anchors·unpdf)과 밑줄(anchor-layer·pdfjs textmap) 경로 분리 + textmap이 hasEOL 아닌 y겹침(LINE_EPS)으로 줄바꿈을 추정해 줄 여백이 먹히면 두 줄을 공백 없이 붙임(glue) → findQuoteOffsets가 토큰을 \s+로 이어 매칭해 경계에서 실패. **probe 실측 exact 40%→\s* 100%·드리프트 0**. 수리: findQuoteOffsets·findNearOffsets \s+→\s*, 재탐색 실패 시 findNearOffsets 폴백을 exact에도 적용(근사는 파선 표기). 회귀 테스트 2건. 테스트 968→972. **리더 라이브 검수 완료(Youtu-LLM, migrate 0027/0028은 이미 적용됨 — 핸드오프 기재가 낡음)**: 저장 앵커 41(exact 27·near 13·none 1) 중 페이지 보유 40개에서 **33개 밑줄 렌더(82.5%)·콘솔 에러 0**. 잔여 7은 unpdf↔pdfjs 토큰 내부 분기·페이지 정합 하드 케이스(near/none 정직 표기가 흡수하는 영역 — 별도 트랙). 근본책(pdf-doc가 hasEOL을 textmap에 전달)도 두 추출기 글자단위 불일치가 남아 리더측 관용이 어차피 필수 — 후보로만.
- 2026-07-24: **분류층 이관 재설계 확정(§5e 신설 — 브레인스토밍)**. 사용자 결정 2건: ① Area = 하드코딩 룰(SEED_RULES 8종) 걷어내고 **LLM 재구성(Pass C) 단일 원천**, 룰은 콜드스타트 폴백으로 격하(병렬 권위 제거→파편화 0) ② Task = CWC "잎 불변" 해제, **사람 승인 확장 허용**(concept promoted와 대칭·CWC 공백 메움). 견고성 근거: 지도·렌즈·허브·홈이 이미 taskAreaMap/myAreas를 조인해 파생하므로(무저장) 원천만 교체하면 전 소비처 자동 이관(덧붙이기 아님). §6b 두 칸 개정·§8 재분할(개별=H-2/체계=H-3).
- 2026-07-24: **H-2a 완료(master `1025949` — 서브에이전트 주도 9태스크·태스크별 스펙/품질 리뷰 + 최종 리뷰)**: 분류 제안 승인 루프. 스키마(0030 — tasks.origin·cwcId nullable·paper_methods source note·paper_notes.updatedAt)·Pass A updatedAt 갱신·승인 핸들러 2종(`approve-suggestion.ts` — task_link→paperTasks manual·concept_link→paperMethods note, isNew면 task origin=approved·method origin=promoted 신설, onConflictDoNothing+재조회 멱등)·rejectSuggestion(§5d 선택적 사유 payload.rejectReason)·/api/classify 배선(note 승인 분기·area_suggest 승인 명시 차단)·인박스 로더 note 섹션(area_suggest 제외 §5e)·UI 카드(근거 앵커·처리 후 제거)·nav 뱃지 note 포함(area_suggest만 제외). **테스트 972→988**(승인 핸들러 13·로더·nav·updatedAt 신규). 브라우저 검수: /inbox "정리 노트 제안 16"(task 5·concept 11) 렌더·에러 0. **잔여: 사용자 E2E(대기 16건 실승인→허브 칩 착지 확인 — 실데이터 변경이라 사용자 몫으로 보존)·H-2b(리더 대조 패널·큐 뱃지)·H-3(Pass C 체계 재구성·개념 위키·지도 원천 교체).** 비차단 Minor(approveNoteTaskLink isPrimary 동시성·미사용 totalPending 언더카운트)는 기존 코드 스타일로 보류.
- 2026-07-24: **H-3 정상상태 설계 확정(§5f 신설) + Pass B 개념 dedup 수리(master `4a20b9a`)**. 6갈래 병렬 감사(인박스 3섹션·note 제안·거절 흐름·LLM위키 리서치)로 규명: 인박스 구 3섹션(43건) 전부 룰기반 Area 잔재·Pass C가 대체 / Youtu-LLM note 제안 = task 5(전부 기존 매칭) + concept 11(전부 신규 오제안). 원인 확정·수리: `conceptSlugs`가 동결 wiki_pages(0)에서 읽던 것을 methods(active 214)로 교체(회귀 테스트·989). §5f에 6결정 기록(승인 절단면·병합 재지정·CWC 앵커화·Pass C 근거=노트클러스터·area 파생·구분류 은퇴). **거절 흐름 정밀 발견**: rejectReason은 현재 write-only(context-package/prompts가 slug만 주입 — §5d 사유 소비 경로 미구현). **다음 후보: H-3 플랜(§5f 기반)·H-2b(리더 대조 패널·큐 뱃지)·H-5 트리거(업로드→노트 자동).**
- 2026-07-24: **H-3a 개념 정합 기반 완료(master `269ea9e` — 서브에이전트 4태스크·최종 리뷰 반영)**. §5f #1·#2·#3b 구현: ① 스키마 `methods.aliases`(jsonb)·status `merged`(0031) ② `mergeMethod(db,fromId,toId)` primitive — paper_methods 재지정(onConflictDoNothing+삭제)·alias 흡수·from=merged·논문 행 무접촉(executeMerge 동형·이미-병합 가드) ③ `concept-dedup.resolveNewConcepts` — Pass B false-new를 기존 methods와 **보수적 결정론 매칭**(토큰집합 동일·slug prefix 접두측 ≥2토큰·alias 히트)으로 기존 링크 강등, ingestPassB 배선(active methods 정렬 로드). **최종 리뷰가 prefix 오병합 버그 포착**(단일 일반어 `attention`→`attention-is-all-you-need` 오매칭 → ≥2토큰 가드로 수리). 테스트 989→**1000**. **merge 트리거(Pass C 제안·수동 UI)는 미배선 — primitive만**(H-3b/후속).
- 2026-07-24: **전반적 리뷰 + H-2a/H-3a 하드닝 완료(master `57c09b1`)**. 세션 누적 변경(ebf3f03..) 5차원 적대적 리뷰(CONFIRMED 10·PARTIAL 11·REFUTED 2) → 확정 결함 8건 수리(서브에이전트 TDD·1000→1009): **A(important·릴리스블로커)** CWC 재수확이 paper_methods를 source 무관 삭제해 승인 note 링크 영구 소실 → source='cwc'만 삭제(§6b·harvest-cwc 80·157). **B(important)** 승인 경로가 dedup 미적용 → pending 개념제안 승인 시 파편화 → approveNoteConceptLink가 승인 시 resolveNewConcepts 적용. **C(important)** dedup이 숫자버전 접미(gated-deltanet-2↔gated-deltanet) 오병합 → 순수숫자 접미 제외·exact 우선. **D** approveNoteConceptLink merged 개념 링크 가드(status active 필터 — 위 D 잔여 해소). **E** dedup 방향 연결어(text-to-image↔image-to-text) 오병합 → 연결어 시 순서 일치. **F** mergeMethod 원자 트랜잭션. **G** approveNoteTaskLink가 기존 cwc 링크에 onConflictDoUpdate로 source=manual 승격(provenance·§6b). **H** 홈 분류제안 카운트를 nav 뱃지 SSOT와 정합(note task/concept 포함). **잔여 minor(후순위)**: 앵커 짧은인용 단어내부 오매칭(실데이터 ≥12토큰 잠복)·note_area_suggest 종착없는 생성(§5f #5대로 제거 권장)·rejectReason write-only(§5d 소비경로)·task_link double-primary 동시성·라우트/ingestPassB 통합테스트 공백.
- 2026-07-24: **A 승인 경험 완성(master `caf18bd` — 서브에이전트 3태스크)**. **A-2** ingestPassB가 이 논문에 이미 붙은 paperTasks/paperMethods slug를 로드해 재제안 드롭(빈틈만·§1 미구현 갭·리뷰 G 뿌리)+buildSystemPackage linkedTask/ConceptSlugs·프롬프트 안내. **A-1a** loadPaperSuggestions(classify_inbox 논문 스코프·전역 inbox-data와 동일 원천·NoteSuggestionRow 재사용). **A-1b** 허브 "제안" 탭(하이라이트 옆·TASK/CONCEPT 분리·NoteSuggestionCard 재사용·승인 시 목록 제거). **비파편화**: 허브 탭·전역 /inbox 동일 classify_inbox 라이브 조회·동일 /api/classify → 한 곳 승인=양쪽 소멸. 브라우저 검수 제안 16(task5·concept11)·에러 0. 테스트 1009→1014. (기존 PaperTabs unique-key 경고 잔존 — 이 변경 무관.)
- 2026-07-24: **참고문헌/관계 탭 누락 진단(4갈래 워크플로 — 미수정, 트랙 후보)**. 근본 원인: **참고문헌 원천이 S2 references API 단일이고 PDF 서지 파싱 경로 부재**(structure.ts locateReferences는 헤딩 위치 탐지·인용마킹용이지 파서 아님). S2가 referenceCount=0 주는 논문(Youtu-LLM 최신·**Mamba 피인용8193인데도** 둘 다 0)에서 paper_references 0행 → 참고문헌 탭이 목적(전체 참고문헌) 잃고 citations 폴백(references-view.ts:61 코퍼스-only)만 표시. 전 코퍼스 **91편만 paper_references 보유**. 참고문헌 탭 자체는 무죄(전량표시 설계·비코퍼스도 collectable/info_only). 관계 탭 = citations **Top-5 캡**(tier/status 무필터 — "load만" 아님, Youtu load8인데 캡5). 잠복: s2References limit=1000 무페이지네이션·관계 Top-5 status 미필터(rejected 누출 가능). **수정 방향(트랙 후보): ① PDF 서지 파싱→paper_references 백필(확장루프 목적④의 핵심 조각) ② 참고문헌 탭 소스 표기 ③ 관계 status 필터.**
- 2026-07-25: **PDF 서지 파싱 완료(master `14ae438` — 서브에이전트 5태스크·결정론)**. 참고문헌 묶음 **재사용으로 파편화 방지**(사용자 요구): `structure.locateReferences`(서지 위치)·`ReferenceItem` 형태·`paper_references`(source 컬럼만 0032)·`references-view`(source 라벨만)·references 스텝 슬롯인 — 새 테이블/뷰/헤딩탐지 0. **파서 `parse-references.ts`**: locateReferences로 서지 격리→`[N]` 분해→arXiv/DOI/연도/제목 추출. **실데이터 100% 회복**(Youtu 97/97·Mamba 116/116, 실스모크로 실버그 2건 수리: 마지막 항목 Appendix 오염·arXiv 줄바꿈 분리). **결정론으로 충분 — LLM 보조 불요.** references 스텝: S2 있으면 source=s2, **S2 0시 parseBibliography 폴백 source=pdf**(삭제도 교체 데이터 있을 때만). 참고문헌 탭: pdf 출처면 "S2 미제공 — PDF 서지 파싱 결과" 안내. **백필 실행: pdf 11편 처리**(paper_references +736행). 실검증: Youtu 참고문헌 탭 8→**104행**(pdf 97+local 7)·라벨 렌더. 테스트 1014→1031. **잔여 minor**: 탭 제목 하드코딩 "참고문헌(S2)"이 pdf 논문서도 "(S2)" 표기(라벨 배너는 정확)·비번호식 저자-연도 서지 폴백 미검증(Youtu·Mamba 둘 다 번호식)·나머지 S2공백 논문 형식 상이 가능·관계 Top-5 status 필터.
- 2026-07-25: **B-1 기존 어휘 링크 자동 승인 완료(master `67951a9` — §5f #1 구현·5커밋)**. Pass B 제안 중 **isNew=false 且 slug 실존**(tasks / methods active)은 **인박스 우회 즉시 적용**(`source='note_auto'` 신설 — 사람 승인분 manual/note와 구분·재수확 보존), **발명(isNew=true)만 사람 승인**. **isPrimary 절대 불변**(§5f #5 — primary가 Area 파생 결정하므로 CWC·사람 소관). 무효 제안(isNew=false인데 미존재)은 드롭+`skippedUnknown` 카운트. 반환 `{deposited, autoApplied, skippedRejected, skippedUnknown}`·러너 로그 노출. **리뷰가 실증 결함 2건 포착·수리**: ⓐ **Critical — 자동 적용이 §5d 거절 가드를 우회**(거절한 링크가 재생성마다 부활)→`seen`(pending·rejected) 계산을 자동 적용 앞으로 이동·스킵+`skippedRejected` ⓑ **Important — 재수확 primary 유실**(CWC 0번 task가 이미 note_auto 행이면 onConflictDoNothing으로 스킵돼 isPrimary=true 행이 0 → 논문 Area 상실)→삽입 루프 직후 primary 정합 승격(source 불변·hasManualPrimary 존중). 테스트 1036→**1040**. **설계 함의(기록)**: Pass B 프롬프트가 taskLinks에 isNew를 요구하지 않고 "기존 목록에서만 선택"하므로 **task 링크는 사실상 전량 자동 적용**(인박스는 개념 발명 중심으로 축소) — 의도된 결과. task 확장 승인(origin=approved) 경로는 프롬프트가 신규 task를 요청하지 않아 휴면.
- 2026-07-25: **H-5 노트 자동화 완료(master `30366e8`·3태스크)**. 없는 것만 신설(중복 0): ① **job_runs `notes` 이력**(recordRun 래핑·요약 `{targets,done,failed,deposited,autoApplied,skippedRejected,skippedUnknown,model}`) ② **동시 실행 가드**(`note-run-guard.isNoteRunLocked` — 미완 실행 2h 내면 중단·`--force` 우회, 구독 한도 이중 소모 방지) ③ **/status 노트 생성 대기**(selectNoteTargets 재사용·라이브 102편) ④ **register-task.ps1 `-Job notes`**(매일 02:00·`--limit` 인자·AtLogOn 제외로 로그온 소모 차단·weekly 기본 동작 불변, 모의 cmdlet 드라이런 6케이스 검증). **트리거 3종 매핑**: 이벤트=**파생 큐**(selectNoteTargets가 노트 없음∨sourceHash 변경∨promptVersion 변경을 계산 — 업로드가 자동 대상화되므로 별도 이벤트 배선 불요·가드레일 ④) · 기간=야간 스케줄 · 수동=`npm run notes:run`. 스펙 §5 "허브 수동 생성 버튼"은 웹→CLI 호출 불가라 **미채택**(파생 큐로 대체). 테스트 1040→**1045**. **잔여: §4-4 검증 데이터 수확(앵커 맞음/틀림 기록 UI) 미구현.**
- 2026-07-25: **Youtu 노트 재생성 E2E — 새 파이프라인 효과 실측(백업 `storage/backup-note-inbox-youtu-2026-07-25.json`)**. 낡은 pending 18건 삭제(재상정 가드가 pending·rejected를 스킵하므로 재생성 전 정리 필수) → `notes:run --paper` 재실행(Pass A 163s+Pass B 84s). **결과: 인박스 승인 필요 16건 → 3건(표시 2건 — area_suggest는 §5e 비표시)·자동연결 8건.** 자동연결: task 5(agents·coding-agents·math·question-answering·reasoning — **전부 isPrimary=false로 기존 CWC primary 보존**)·concept 3(bpe·chain-of-thought-cot·llm-as-a-judge — **구 실행이 대조표 공백으로 놓치고 대신 11개 근친 신규를 발명했던 바로 그 기존 개념들**). 인박스 잔여 = 진짜 신규 2(superbpe·agentic-pre-training). 무결성: methods 214 불변(발명은 승인 시에만 생성)·paperTasks 6/primary 1·paperMethods 7. 노트 품질: **앵커 50개 전부 배치(exact 38·near 12·미배치 0)**·updatedAt 갱신. 허브 실측: 제안 탭 2·참고문헌 104·칩 9(task 6+concept 3)·콘솔 에러 0. → **§5f #1·#3b·A-2·dedup 게이트의 결합 효과가 실데이터로 검증됨(수동 승인 부담 87% 감소).**
- 2026-07-25: **C-1 앵커 표시 수리 + 허브 칩 구분 완료(master `4541610`·4커밋)**. 4갈래 워크플로 실측 진단 후 수리: **①요약 앵커 밑줄 0개** — `flattenNoteAnchors`(anchor-color.ts)가 `NOTE_SECTIONS` 11키만 순회해 `_summary`를 통째로 누락(칩은 note-view 별도 경로라 5개 보임 = 증상). `getNoteSummary` 게이트로 요약 패스 추가·`ReaderAnchor.sectionKey` 타입 확장·note-view 요약 블록에 역점프 id. 실측 마크 132→148(요약 16개 신규). **②앵커 색 식별 불가** — 손으로 적은 상수가 의도 미달: `_summary`↔`principles` ΔE 4.98(hue 4.9°)·`background`↔`use_cases` 4.60·`framework`↔`flow` 5.02, 밑줄 밴드(알파 0.24) 합성 후 ΔE 1.4~2.5로 붕괴. 기존 테스트가 **hex 문자열 유일성만** 검사해 못 잡음 → 12색 hue 균등 재배치(최소 22° 실현 22.65°·앱 토큰 15° 회피, 토큰 회피 기하 증명으로 1건 예외 문서화) + **hue gap 계약 테스트**로 회귀 차단. **③칩 page "..."** — 가설(page=null) 기각(page null 0건). 진짜 원인은 CSS 말줄임: 인용·페이지를 한 노드로 붙이고 `maxWidth:340+ellipsis`라 **끝의 `· p.N`이 잘림**(실측 20/50). 페이지·접두를 `flex:0 0 auto` 비수축 노드로 분리·`slice(0,49)` 제거 → **20/50→0/50**(768px 포함). **④허브 칩 구분** — Area 칩이 아예 없고(색점만) 그 색점이 논문 Area가 아니라 **task별 Area**라 한 논문에 3색 → **허브·서재가 같은 논문 Area를 다르게 답하던 진짜 불일치**. Area 리드 칩(서재와 동일 원천·primary task 파생)·그룹 구분자 2개·**교차분야만 색점**(6→2)·미매핑 title·concept `.limit(3)`→4+`+K` 정직 표기·source 우선 정렬(cwc→note_auto). 전제로 `my_areas.lm.hue` reseed(`#5b8cff`=--link 충돌 → `#6f9dff`). 테스트 1045→1048. 서재↔허브 Area 일치 브라우저 실증.
- 2026-07-25: **노트 품질 리뷰 — 신규 5편(Division-of-Thoughts·SSD·MMLU·CodeT5+·GLU Variants) 전부 `good`**(5갈래 병렬·원문 대조). 총 **앵커 242개·미배치(none) 0·page null 0·날조 0**(리뷰어들이 수백 개 수치를 full_text와 전수 대조: DoT Table1~3·SSD Table1~7·MMLU Table1 45값·CodeT5+ Table1~8 약 60값·GLU 4표 52값 전부 일치). 섹션 54/55 ok(1 insufficient는 원문에 저자 명시 한계가 없는 정직 표기). dedup 게이트 누락 0(적립 개념 전부 진짜 신규 확인)·자동연결 25건 전부 적절(오연결 0). 용어 규칙 준수(금지 음차 0). **반복 패턴 = 개선 기회**: ⓐ **near 대부분이 PDF 추출 노이즈**(하이픈 줄바꿈 `con- fidence`·곡선따옴표·페이지 경계 분절) — 검증기에 de-hyphenation·따옴표 정규화를 넣으면 exact 비율이 크게 오르고(DoT 22/46→실질 46/46) near가 "진짜 의심" 신호로 회복 **[최우선 후보]** ⓑ `_summary`만 status 키 없음(스키마 비대칭·요약 근거부족 정직표기 경로 없음) ⓒ **적립 slug가 정경 명칭이 아닌 경우 파편화 위험**(`atrous-algorithm`↔정경 dilated convolution·`multi-scale-feature-maps` 서술구) → 승인 시 slug 편집 필요 ⓓ 논문 자신의 대표 method 누락 비일관(SSD는 `ssd` 미제안, DoT·MMLU는 자기 방법 제안) ⓔ **taxonomy 갭**: tasks에 code-generation/completion/retrieval 없음(CodeT5+ 최대 주제 연결 불가), methods에 벤치마크·데이터셋 항목 전무(`mmlu` 승인하면 첫 사례 — §5e/§5f 정책 결정 선행) ⓕ 경미(원문 hedge 소실·출처 Table 번호 정밀도·음차 혼용·`calibration` 제안 quotes가 근거 인용 대신 슬러그). **범위 외 발견(CWC 원천 오염)**: GLU 논문에 `label-smoothing`·`bpe`·`softmax`·`layer-normalization`이 cwc로 연결됐으나 full_text에 단어 자체가 없고 `adam`은 참고문헌 저자명 'Adam Roberts' 매칭·**SSD 논문에 `mamba-2`가 cwc 연결**(Mamba-2의 SSD=State Space Duality 약어 충돌) → 허브·개념 페이지에 오노출. 별도 정리 트랙.
- 2026-07-25: **C-2 칩 레인 재구성 + 승인 표시명 완료(master `32247f1`·2커밋)**. 사용자 검수 3건. **A안→B안 승격**(진단이 예고한 경로·사용자가 헤더 높이 증가 허용): C-1④의 한 줄+구분자+`+K`+`slice(4)`를 **삭제**하고 3레인으로 교체(잔재 0) — Area 리드 칩(라벨 없음·색점+이름+hue 테두리) / `분야` 레인(실선 테두리·--surface·--text·교차분야 색점 유지) / `개념` 레인(**점선 테두리·투명 배경·--muted**). 라벨은 terms.ts 단일 원천(`tKo()` 신설 — `fields`="분야"·`concepts`="개념"). **개념 전량 표시**(Youtu 7·DoT 6·`+K` 폐지). **승인 생성 표시명**: `approveNoteConceptLink`/`approveNoteTaskLink`가 `name: slug`로 생성해 칩에 `division-of-thoughts`로 뜨던 것을 `labelFromSlug`(하이픈→공백·capitalize·관사/전치사 소문자·약어 대문자화 안 함 — 오변환 방지)로 교체 + 기존 1행 백필(`Division of Thoughts`). **사용자 관찰 "승인했는데 칩에 안 뜬다"의 원인 2겹 모두 해소**: ⓐ 옛 알파벳 정렬에서 소문자 name이 뒤로 밀려 `limit 3`에 잘림(C-1④ source 우선 정렬로 이미 해소) ⓑ 표시명이 slug 그대로(C-2③). 테스트 1048→1051.
- 2026-07-25: **B-1 파급 발견 — "노트가 task를 찾았는데 Area 없음"(결정 대기)**. B-1이 자동 적용 task 링크를 `isPrimary=false` 고정으로 둔 결과(§5f #5 — primary가 Area 파생을 결정하므로 CWC·사람만 정한다), **primary가 하나도 없는 논문은 노트가 task를 근거와 함께 찾아도 Area가 계속 없다**(DoT 실사례: paper_tasks가 note_auto agents·reasoning 둘뿐·전부 primary=false → Area 리드 칩 미렌더). 실측(07-25): primary 없는 논문 15편 = 노트 있고 note_auto만 2편 + task 자체가 0인 13편(CWC 부재), Area 보유 83편. **노트가 전 코퍼스로 퍼지면 15편이 모두 "노트는 task를 찾았지만 화면엔 Area 공백" 상태가 된다.** 선택지: (a) 현행 유지 — Area는 CWC·사람·Pass C만(정직하나 화면 공백 지속·H-3까지) (b) **폴백 승격** — primary가 전무할 때만 note_auto 링크 중 결정론적 첫 번째를 primary로(§5f #5를 "CWC·사람이 정한 것이 없을 때만 노트"로 완화. task 자체는 CWC 통제 어휘이고 링크엔 근거 인용이 있음) (c) 화면에 "Area 미정(노트 근거 있음)" 정직 표기 + Pass C 대기 안내. **미결정 — 사용자 판단 필요**(§0 자동적용-0 경계와 직결). H-3 Pass C가 설계상 정답(노트 개념 클러스터로 Area 재구성)이라 (a)+(c)로 버티고 H-3에서 해소하는 것도 일관됨.
- 2026-07-25: **D-1(축 A) 앵커 정규화 단일화 완료(master `0027189`·3커밋)**. 5편 리뷰가 **모든 논문에서** 지적한 "near 대부분이 PDF 추출 노이즈"의 **근본은 정규화 규칙이 세 곳에 흩어진 구조적 파편화**였다(앞선 glue 실사고와 같은 뿌리): verify-anchors(공백만)·anchor-layer(토큰 `\s*`)·parse-references(자체 하이픈)가 같은 문제를 각자 풀고 있었다. → **`src/citations/text-normalize.ts` 신설**(`dehyphenate`: `-\s+`만 접합해 복합어 feed-forward 보존 · `normalizeQuotes`: 곡선따옴표·유니코드 마이너스·en/em dash → ASCII · `normalizeForMatch`: 전부+공백압축+소문자)로 **세 소비처가 공유**. **경계 명문화**: 저장측은 길이 변경 정규화 가능(match 판정만), **표시측은 textmap 오프셋 보존 필수**라 "정규화해서 비교"가 아니라 "원본에서 등가 형태를 정규식으로 찾기"(tokenPattern에 하이픈 갭 관용). **실측 발견(주석 기록)**: pdfjs(브라우저 추출)와 unpdf(수집 pages)가 **하이픈 줄바꿈에서 다르게 추출** — unpdf `con-\nfidence`(공백 있음) vs pdfjs `con-fidence`(공백 0, SSD 논문 p.1/14/16 재현). 그래서 저장측 `-\s+` / 표시측 `-\s*`로 의도적 비대칭(실측 없이 규칙만 통일했으면 표시측이 계속 놓쳤을 것). ReDoS 안전성 확인. **서지 파싱 회복률 불변**(Youtu 97·Mamba 116 — 리팩터가 기존 성과 무손). + **`_summary` status 대칭**(11섹션과 어휘 통일·`na` 제외·하위호환 `ok` 기본값·note-view·to-markdown 정직 표기). 테스트 1051→**1060**.
- 2026-07-25: **앵커 재검증 백필 실측 — near 26%→13%(재생성 0·구독 소모 0)**. quote는 그대로 두고 `verifyAnchors`만 재실행(promptVersion·sourceHash 불변·updatedAt만 갱신). 논문별 exact/near/none 전→후: Youtu 38/12/0→**43/7/0** · Division-of-Thoughts 22/24/0→**40/6/0** · SSD 37/17/0→**50/4/0** · MMLU 46/6/0→47/5/0 · CodeT5+ 41/14/0→**41/14/0(무변화)** · GLU 32/3/0→33/2/0. **합계 216/76/0 → 254/38/0**. 브라우저 실측: DoT 근거 칩의 `≈`(near) 표시가 **24→6**으로 반영·이전 near 앵커가 실선 밑줄로 전환·에러 0. **의미**: CodeT5+의 near 14건이 전혀 안 줄어든 것이 오히려 성과 지표다 — 리뷰가 그 14건을 "의도적 생략부호(`[...]`) 조합"으로 판정했고, 즉 **near가 이제 추출 노이즈가 아니라 "진짜 표현 변형"만 가리킨다**(신호 가치 회복). 잔여(별건 스핀오프): `ingest-note.ts`가 `_summary` 저장 시 status를 수동 구성에서 누락(현재 프롬프트가 summary status를 요청하지 않아 무해·향후 요청 시 유실 위험).
- 2026-07-25: **E-1(축 B) 승인 시 어휘 교정 완료(master `9efac5e`·4커밋) — 파편화 방어 3단 완성**. 빈 칸이었던 "승인 시점"을 채웠다: ① 생성 차단(ingest `resolveNewConcepts` dedup 게이트) → ② **승인 시 교정(E-1)** → ③ 사후 정리(`mergeMethod`). 근거: 5편 리뷰가 실위험 지목(`atrous-algorithm`↔정경 dilated convolution·`multi-scale-feature-maps` 서술구가 논문 고유 표현 그대로 박히면 정경 명칭 논문이 매칭 실패). dedup은 오병합 방지를 위해 "의미 유사"를 **일부러** 놓치므로 그 몫이 사람 승인 시점의 일이다. 구현: **`similarConcepts`**(토큰 Jaccard 상위 3·겹침 0 제외·D-1 `normalizeForMatch` 재사용 — 새 정규화 0) · **승인 override `{slug, name}`**(`approveNoteConceptLink`/`approveNoteTaskLink`) · **`parse-approve-override`**(trim·100자·slug 형식 정규식 검증·잘못된 형식은 400) · **`attach-similar-concepts` 공통 헬퍼**(inbox-data·paper-suggestions-data가 공유 — 두 로더 중복 구현 방지) · **공유 카드 UI**(`NoteSuggestionCard` 1개 수정 → `/inbox`·허브 제안 탭 동시 반영: 유사 후보 칩(클릭=입력 세팅·승인 아님)·`교정` 접이식(slug·표시명 기본값 `labelFromSlug`)·값이 기본값과 다를 때만 override 전송 → **미조작 카드는 기존과 바이트 동일 요청**·`isNew` 개념에 "새 개념 생성" 명시). **override가 우회로가 되지 않는 이유(설계)**: 기존 조회/생성 경로를 그대로 쓰고 `slug` 변수만 바꿔, `status='active'` 필터·거절/pending 가드·dedup이 **자동으로 override 경로에도 적용**(중복 로직 0). merged slug override 차단·`isNew=false`+미존재 override 오류를 테스트로 못박음. 승인 시 `approvedAs {slug,name}`를 payload에 기록(감사·§5d 피드백 확장 재료 — "사용자가 어떻게 교정했는지"를 다음 Pass B에 주입하면 정경 명칭 학습 가능). 테스트 1060→**1079**. 브라우저 실측: `/inbox` 개념 카드 17건 중 4건에 유사 칩·전부 교정 토글 동작(`atrous-algorithm` 기본값 `Atrous Algorithm`), 허브 제안 탭 동일 컴포넌트 동일 동작(`agentic-pre-training` → 유사 `pre-training · mid-training · self-training` 제시 — 기능이 즉시 실효를 보임), 768px 정상·이 변경發 에러 0(기존 PaperTabs key 경고는 별도 스핀오프).
- 2026-07-25: **Area 공백 원인 정정(중요)**. 앞서 "H-3 Pass C가 설계상 정답"이라 기록한 것은 **부정확**하다. Pass C의 산출물은 `my_areas`(대/중분류)+`taskAreaMap`(**task**→area)이고, Area 파생 체인은 `논문→primary paperTask→taskAreaMap→myArea`다. 즉 **Pass C는 체인의 뒷부분만 고치므로, 앞부분(논문→primary task)이 비어 있으면 Pass C 후에도 Area는 없다**(현재 15편). 진짜 문제는 **파생 규칙이 "primary task 하나"에만 의존**하는 것(CWC 구조 tasks[0]=대표에 맞춘 설계인데, 이제 논문은 다수 task 링크를 갖고 CWC 부재 논문이 많다). **권고안(축 D)**: `primary 있으면 그것, 없으면 task 집합의 Area 다수결`로 **파생 규칙만 확장** — `isPrimary`는 여전히 CWC·사람만 세우므로 **자동 적용이 아니고(§0 무손)**, 무저장 파생·데이터 변경 0·Pass C 재구성도 자동 반영. task가 0인 13편은 여전히 Area 없음(정보 부재 = 정직한 상태). **선행 조건**: Area 파생을 지금 5곳(`paperMyArea`·`query2`·`map-stats`·`paper-hub-data`·`library`)이 **각자 조인**하므로 규칙 변경이 5곳에 흩어진다 → **단일 함수 수렴이 본체**(축 A 정규화와 동일 패턴이며, C-1④에서 발견한 "허브↔서재가 같은 논문 Area를 다르게 답하던 불일치"가 정확히 이 파편화의 증상이었다).
- 2026-07-25: **F-1 Area 위생 완료(master `9903614`·2커밋)**. ① **색 자리 실버그 수리**: `executeSplit`의 `PALETTE.find(미사용) ?? MISC_HUE` 폴백이 팔레트 소진 상태에서 **새 Area를 misc와 동일 회색으로 조용히 생성**하던 것을 제거 → `{ok:false, "색 자리 없음 — 기존 분야 반납(강등·병합) 먼저"}`(라우트가 409로 전달 = §5c "자리 문제를 사용자에게 되돌리는" UX 훅). `CAP=8` → **`TOP_CAP=6`** 정합(schema·route 주석 동시). **부수 발견: 기존 "성공적 split" 테스트 4건이 실제로는 이 회색 버그를 통과시키고 있었다** — `seedMyAreas` 단독으로 PALETTE 6색이 전부 소진되기 때문(audio·multimodal이 hue 공유해 7 non-misc가 정확히 6색 소비). 현재 비-misc 7 > 6 초과 상태지만 **자동 강등은 넣지 않았다**(초과는 신설 거부에만 사용·색 안정). ② **CWC 사실 기반 다리**(`area-bridge.ts` — `CWC_AREA_TO_MY_AREA` 1→vision·2→lm·6→audio·9→vision, **3=General·8=Other·null은 CWC 자체 catch-all이라 결정론 금지**): `mapAllTasks` 우선순위를 ①CWC 사실(`source='cwc_area'` 신설) ②`seedRuleArea` regex 폴백(§5e 콜드스타트 역할) ③misc→인박스로. manual·inbox 행 불변(가드레일 ③). stale `unmapped_task` 인박스 정리 패스 추가(정직성). 인박스 미매핑 섹션에서 **코퍼스 0편 고아 숨김**(헤더에 `고아 N건 숨김` 정직 표기). **실측 전후**: taskAreaMap 61(seed 60·inbox 1) → **69**(seed 15·**cwc_area 53**·inbox 1) · 미매핑 25 → **17**(남은 17이 정확히 모호 그룹 General 9·Other 5·null 3) · /inbox 표시 **5건 + 고아 12 숨김** · Area task 수 vision 28→39·lm 12→15·generative 8→1. **회색 낙하 논문 5편은 불변**(전부 모호 그룹 — 결정론 사거리 밖·인박스 5건으로 사람 판단 대기). **🔴 regex 위험의 구체적 증거(seed→cwc_area 승격 판단 근거)**: areaCwcId 있는 seed 45행 중 **8행이 regex와 불일치했고 전부 CWC가 정확** — `Part-of-Speech Tagging`이 이름에 "Speech"가 있어 **audio로 오분류**·`Image generation`/`Text-to-speech`/`Text-to-SQL`이 "generation"/"text-to-" 매칭으로 generative에 오분류. §5e의 SEED_RULES 격하 판단이 옳았음을 실증. 테스트 1079→1096.
- 2026-07-25: **F-2 노트 러너 정책 웹 제어 완료(master `2911192`·4커밋)**. 사용자 요구("웹에서 변경 가능한가")에 대해 **OS 스케줄러 직접 수정은 거부**하고(인증 없는 앱에 OS 권한 = 로드맵의 "Auth가 Tunnel보다 먼저" 원칙과 같은 종류의 위험·권한 상승 필요) **"언제 깨우나"(OS 고정 틱 35분·24h)와 "무엇을 하나"(DB 정책 1행)를 분리**. `note_run_policy`(0033·싱글턴 id='default': enabled·limitPerRun·windowStart/EndHour·model·runNowRequested)·`run-policy.ts` 순수 함수 `shouldRunNow`(자정 넘김 22~6·24시간 start==end·enabled=false·runNow 우회 6케이스 테스트)·`policy-store.ts`(loadOrInit·consumeRunNow·update)·러너 배선(**창 밖·대기 0편이면 `job_runs` 기록 없이 조용히 종료** — 구독 소모 0·이력 청결 / runNow 1회 소비 / limit·model은 정책 기본·CLI 인자 우선)·API(`limitPerRun` 1~50 상한·hour 0~23·model 화이트리스트·`runNowRequested`는 true로만 — false는 러너 몫)·`/status` 정책 폼 + **"지금 실행"**(다음 틱에서 창 무시 — 즉시 아님을 UI가 명시)·`register-task.ps1 -IntervalMinutes 35`(24h 틱·`--limit` 인자 제거로 웹 제어 유효). **스펙 §4 트리거 3종 완성**: 이벤트(파생 큐)·기간(틱+창)·**수동(웹 runNow 플래그)** — H-5에서 "웹에서 CLI를 못 부른다"(status/page.tsx:107)며 미채택했던 수동 트리거가 플래그 방식으로 살아남(그 주석도 갱신). 실증: 창 밖 실행 시 job_runs 미증가(psql)·runNow 세팅 후 실행되고 플래그 자동 하강. 테스트 1096→**1116**. **⚠️ 운영 함정 9번째 확립(실사고)**: Windows PowerShell 5.1에서 **동명 함수 정의로 `ScheduledTasks` 모듈 cmdlet을 셰도잉하는 것이 신뢰성 있게 동작하지 않는다**(CIM/CDXML cmdlet이 Function>Cmdlet 우선순위를 존중 안 함) — 모의 드라이런이 조용히 실패해 **실제 작업이 등록됐다**(Ah-NotesRunner·TestA·TestC. 즉시 발견·전량 Unregister·LastRunTime 미실행 확인으로 구독 소모 0·코디네이터가 사후 재확인해 잔존 0 검증). 안전한 드라이런은 mocking이 아니라 **변이 cmdlet 호출을 물리적으로 제거한 사본 실행**.
- 2026-07-29: **🔴 Area 축 혼재 발견 + §5e 실행 순서 안전 제약(실측 확정 — Pass C 1순위 입력)**. G-1 착수 중 `generative` Area가 **0편**임을 발견해 추적한 결과, F-1의 버그가 아니라 **`MY_AREA_SEED`의 축 혼재**가 provenance 우선순위 변경으로 드러난 것이었다. **① 축 혼재**: 8개 시드가 두 축을 섞고 있다 — **모달리티 축** `lm`·`vision`·`audio`·`multimodal` / **방법론 축** `generative`·`rl-agents`·`foundations` / catch-all `misc`. `image-generation`(primary 4편)·`3d-generation`(1편)은 두 축에 걸치는데 **CWC 사실(모달리티)이 이겨 vision으로** 갔고 그래서 `generative`가 0편이 됐다. **편수 있는 4개 중 3개가 모달리티 축**(lm 50·vision 20·audio 5, rl-agents 8만 방법론) **· 0편 4개 중 3개가 방법론/catch-all** → **데이터가 모달리티 축으로 수렴하고 방법론 축 Area가 굶고 있다.** **② CWC 사실은 방법론 Area를 구조적으로 만들 수 없다**: `source='cwc_area'` 53 task의 귀속이 **vision 36·lm 10·audio 7 = 모달리티 3개뿐**(방법론 0). CWC의 `area`가 모달리티 축이므로 당연하며, 이는 **`rl-agents`·`generative`·`foundations`가 regex 폴백에만 의존해 살아있다**는 뜻이다(`source='seed'` 15 task → rl-agents 7·lm 4·vision 3·generative 1). rl-agents의 3개 task는 전부 `areaCwcId=3`(General — CWC 자신이 분류를 포기한 자리)이라 F-1의 결정론 금지 그룹에 정확히 해당하고 폴백이 정당하게 작동한 것이다(**F-1 우선순위 위반 검사: 지배군 1·2·6·9인데 seed로 남은 행 0건 = 정합**). **③ §5e 실행 순서 안전 제약(중요)**: primary 기준 Area 파생을 provenance로 집계하면 **`seed`(regex) 의존 52편 > `cwc_area` 29편 > `inbox` 2편**이다. 즉 §5e가 규정한 "SEED_RULES 걷어내기"를 **Pass C가 대체 매핑을 완성하기 전에** 실행하면 **83편 중 52편(63%)이 Area를 잃고 지도가 모달리티 3색으로 붕괴한다**. §5e는 걷어내기를 **Pass C 산출물이 taskAreaMap을 실제로 덮은 뒤**로 못박아야 한다(순서 역전 금지 — regex는 "콜드스타트 폴백"이 아니라 **현재 지도의 최대 지분 보유자**다). **④ Pass C에게 넘기는 질문의 형태**: "축을 섞을까"가 아니라 **(A) 모달리티 단일화**(CWC 사실만 = 안정적이나 6색 중 3~4색만 쓰이고 "생성모델·에이전트"라는 사용자 관심축 소멸) **(B) 방법론 단일화**(CWC에 정보가 없어 **노트 본문에서만** 뽑을 수 있음 = Pass C의 본업이자 §0 "본문 이해가 필요한 곳에만 LLM"에 정확히 부합) **(C) 2축 병용**(Area=모달리티 · 방법론=별도 채널: `parentSlug` 소분류 또는 task 태그) 중 무엇인가. **이것이 Pass C가 노트 볼륨을 기다려야 하는 구체적 이유다** — 방법론 축은 외부 메타데이터에 존재하지 않는다.
- 2026-07-29: **G-1 색 채널 정합 완료(master `eab1243`·9커밋)**. Area 진화(`parentSlug`·강등)를 구현하기 **전에** "색이 실제로 정보를 전달하는가"를 성립시켰다. 전부 결정론·스키마 변경 0. **① 위성을 색 채널에서 퇴출(색 예산 2칸 영구 반납)**: `LEGEND.satModel = "#f2994a"`는 **`HUE.generative`와 완전 동일 리터럴**, `satDataset = "#5ecb8a"`는 `HUE.vision`과 동일, `satRepo = "#cbd2ea"`는 `HUE.foundations = "#8a9bb5"`와 같은 회청 대역이었다(렌더 주석이 스스로 "주황(Generative 톤)"이라 인정). **색을 다른 hue로 재배정하지 않고 채널 자체에서 뺐다** — 위성은 부가 정보이고 Area는 본질 분류라 같은 채널을 다툴 이유가 없다. `satellite-encoding.ts`(`SAT_COLOR=#e8edff` 단일 + `SAT_SHAPE` disc·square·ring)를 지도 렌더·계보 카드·범례·계약 테스트의 단일 원천으로. `LEGEND`가 스스로 "렌더 리터럴 사본"이라 선언했지만 **실제로는 렌더가 리터럴을 따로 갖던** 이중 원천을 제거했고, `satRepo`가 레인 견본색으로 우발적 이중 사용되던 결합도 끊었다(`LEGEND.lane` 분리). **② 통계 도넛 Top3 텍스트**(72px 무라벨 아크는 6색이어도 판독 불가) — `topAreaLabels` 순수 함수(0편 제외·동점은 한국어 이름 오름차순으로 **결정론**). **③ 비계보 4모드 범례에 분야색 절**: Area 칩 행은 계보 전용으로 유지했다(`areaIsolate` 소비처 3곳이 전부 계보 전용이라 비계보에서 켜면 **클릭이 아무것도 안 하는 죽은 컨트롤**이 되고 순서도 계보 seriation이라 근거 없음) → `LegendPanel`에 읽기 전용 절 + `showsAreaKey(mode, venueFieldColor)`. **플랜 근거 정정**: 플랜이 적은 "분야색 토글은 전 모드에서 작동"은 사실과 다르다(토글은 venue 전용) — 다만 결론은 더 강해진다. 나머지 3모드는 토글 없이 **항상** Area색이라 키가 항상 필요하다. 접기 라벨은 "기타 N" → **"그 외 N"**(`MISC_AREA_NAME === "기타"`가 실제 Area명이라 같은 문법이 두 뜻을 가졌고, 실측에서 범례 Top3에 "기타"가 2위로 실제 등장). **④ 카드 🔥 트렌딩 색 반납**(`#f2994a` = `HUE.generative`) → `comet-color.ts`의 혜성 머리색으로 수렴(지도 "혜성 꼬리 = 급상승"과 같은 의미). 카드에 상수를 새로 두지 않은 이유: **카드는 지도 인코딩의 소비자여야 하고**, 카드가 같은 색 계열을 다시 선언하는 것이 이번에 고치는 결함의 재생산이다(`SAT_COLOR`가 답한 문제의 같은 패턴). **⑤ 자기 리뷰·다중 렌즈 리뷰·적대적 검증에서 확정된 결함 3건을 되돌아가 고쳤다** — 가장 값진 발견이 전부 자기 검증에서 나왔다: **(a) 계약 테스트가 hue 원천 2개 중 1개만 순회**(`MY_AREA_SEED`와 `evolution.ts`의 `PALETTE`는 독립 선언 — 분화로 태어난 Area가 고명도 슬롯을 받으면 **테스트는 통과한 채 지도에서 충돌**) → `AREA_PALETTE` export·두 원천 순회·**커버리지 자체를 검사하는 메타 테스트**. **(b) 도넛과 범례가 같은 화면에서 모순된 분야 키를 표시**(blocker): 도넛은 `map-stats`의 primary+매핑 83편, 범례는 active 전량 103편(미매핑 20편을 `기타`로) → `언어모델50|비전20|RL8·그외5` vs `언어모델|기타|비전·그외13`. **코드 주석이 스스로 "두 범례가 다른 말을 하지 않게"라 선언한 것을 코드가 깨고 있었다.** 판단 기준은 **"지도가 실제로 칠하는 것 = 통계·범례가 말하는 것"** — 지도는 그 20편을 회색 `기타`로 칠하고 있으므로 도넛이 맞춰야 한다. `map-stats`가 `MISC_AREA` 상수를 공유해 폴백 규칙 중복을 피하고, `areaCounts`에만 `mapStatus='active'` 필터를 걸되 **이유와 "다른 키에 전파 금지"를 주석에 명기**. 더 중요하게 **클라 집계를 `areaCountsFromNodes`로 뽑아냈다** — 그 루프가 `layout` useMemo 안에만 있으면 계약 테스트는 **루프를 손으로 베껴** 검증할 수밖에 없고, 그러면 진짜 루프를 고쳤을 때 **테스트는 초록인 채 화면만 갈라진다**(F-5와 같은 구조의 함정). **(c) 위성 3종이 모양으로 구분되지 않았다**(important): `rad / globalScale`이 화면 크기를 **1.5 CSS px에 고정**해 disc·square의 peak alpha가 **둘 다 0.85**·잉크만 10% 차이였고 ring은 `lineWidth 0.6 < 1px`이라 peak 0.40~0.54의 "어두운 점"이었다 — **①이 색을 버리고 옮겨간 모양 채널 자체가 작동하지 않았다.** 계약 테스트는 `new Set(shapes).size === shapes.length`(문자열 3개가 다름)만 검사해 이 전제를 전혀 덮지 않았다. 코드베이스의 기존 관용구(`Math.max(9, 11/globalScale)`)를 적용해 **줌하면 커지게** 하고 `SAT_SQUARE_FACTOR`·`satOuterExtent`(모양별 정확 외연 + `never` 망라)로 궤도 여유를 모양에 맞춰 계산. **(d)** 범례 ring 견본만 12px(content-box)이던 것 — `lineage-card`는 이미 `border-box`로 고치고 이유 주석까지 있었는데 **범례만 누락**이었다. **실측(코디네이터 직접)**: 도넛 = 범례 = DB `언어모델 50 · 기타 20 · 비전 20 · 그 외 13`, 견본 전부 9×9·`labelX 39`가 13줄 균일, 계보=분야색 절 없음/군집=있음(칩 행과 중복 0), 콘솔 에러 0. 테스트 1116 → **1144**, `tsc` 클린. **⚠️ 미충족 관문**: 위성 3종의 **육안 구분 확인은 수행하지 못했다** — 브라우저 패널이 표시되지 않아 캔버스가 합성되지 않는다(`document.hidden=true`·canvas 0×0). 기하 계산과 테스트 15건으로만 검증된 상태이므로 **사용자 눈 확인이 남아 있다**(zoom 0.5→4에서 채운 원·사각·윤곽 원). **⚠️ 오케스트레이션 교훈(실사고)**: 적대적 검증 워크플로에서 반박자 31개가 세션 한도로 죽어 `votes = []`가 된 발견 9건을 스크립트가 `surviving >= 2` 판정으로 **"반박됨"에 넣었다** — **투표 0표는 반박이 아니라 미판정**이다. 다수결 게이트는 반드시 `votes.length`를 먼저 확인하고, 정족수 미달은 별도 버킷으로 돌려 사람이 판단해야 한다(이번에는 코디네이터가 9건을 직접 재검증해 1건을 기각·3건을 확정 수정·나머지는 기록으로 돌렸다).
