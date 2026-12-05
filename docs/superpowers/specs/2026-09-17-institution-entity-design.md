# 기관 엔티티 사이클 설계 — 5번째 kind 'institution' · 셋째 검증기 · 정규화 원장 · 궤적·이동 페이지

작성 2026-09-17 · 전제: 저자 사이클(2026-09-06 스펙, master 7503086) · LLM 공급자 이중화(2026-09-17 스펙, master bdd7aee).
이 문서는 brainstorming 산출물이다 — 플랜(writing-plans)이 이 문서의 절 번호를 인용한다.

## §0 사용자 결정(확정 — 스펙의 전제)

| # | 결정 | 뜻 |
|---|---|---|
| D1 | 페이지 목적 **셋 다** | 연구 방향 궤적(연도×영역) · 기관 프로필(LLM 절 + 갱신 이력) · 저자↔기관 이동 네트워크 |
| D2 | 정규화 = **규칙 + LLM 승격, 되돌리기 가능** | 결정론 규칙이 먼저 접고, 남은 미지 표기만 LLM에 묻되 원장에 남겨 사용자가 되돌린다 |
| D3 | 기관 단위 = **기관 + 선택적 상위(모기업) 2단** | 정본은 연구 조직(Google DeepMind, FAIR). parent_id로 모기업 선택적. 합병은 흡수(merged_into)로 표시 — 이동으로 세지 않는다 |
| D4 | 이동 네트워크 위치 = **기관 페이지 안 유입·유출 목록 + /institutions 목록의 소형 그래프** | /graph의 노드·간선 계약은 이번 사이클 무접촉 |
| D5 | 접근 **A** — 다섯째 kind + 셋째 검증기(저자 사이클 동형) | 플랜은 결정론(테이블·규칙·궤적·이동·그래프)을 앞에, LLM(승격·프로필)을 뒤에 둔다 |
| D6 | 저자 사이클에서 이어받은 규칙 | LLM 프로필 갱신은 버튼만(주기 없음) · 덮어쓰기 대신 이력 "무엇이 달라졌나" · 자동 판정은 되돌릴 수 있다 |

## §1 접근 비교와 채택 근거

A(엔티티 kind + 검증기) / B(2단 사이클 — 결정론 먼저, LLM 다음) / C(파생 뷰만 — 테이블 없음). C는 D2(되돌리기)·D1(프로필)과 어긋나 기각. B는 절반 크기지만 미지 표기가 수동 편집으로만 접힌다. A 채택 — 단, 태스크 순서를 B처럼 잡아 각 태스크가 홀로 쓸 수 있게 한다(§11).

## §2 실측(2026-09-17, 읽기 전용 — Docker 실DB)

| 층 | 채움 | 성격 |
|---|---|---|
| ① authors.current_affiliation | 93 / 4,050명 | LLM 자유 문장(프로필 확인 저자만). 괄호 속 직위·기간이 섞인 값 존재 |
| ② authors.s2_affiliations | 7명 | S2가 거의 안 준다 — 씨앗으로 세지 않는다(읽기만) |
| ③ paper_authors.affiliation | 188 / 5,096행 · 154명 · 66 / 103편 | S2 `authors.affiliations[0]`(semantic-scholar.ts:66) — 첫 항목만. 표기 변형 다수 |
| ④ papers.org | 75 / 103편 | CWC 논문 단위 기관 — **모기업 수준**(Google·Meta·OpenAI…). papers.organizations는 전부 비어 있음 |

세 층(①③④) 합집합 = 89 / 103편. 연도×영역 재료(primary task → task_area_map → my_areas)는 83 / 103편. 표기 변형 실례: Google / Google Research / Google Brain / DeepMind / Google DeepMind · Meta / Meta AI / Facebook AI Research · Allen Institute for AI / Allen Institute for Artificial Intelligence / AI2.

기존 규칙: `normalizeOrg`(src/graph/map-stats.ts:14) — 부분 문자열 포함 사슬(deepmind→google 순)로 **모기업 평탄화**. 소비처는 query2.ts extractOrgs 한 곳(:299-316). 이 사이클의 별칭 원장이 정본이 되면 이 함수는 원장 조회로 흡수된다(§7 — 별칭 규칙 두 벌 금지).

## §3 저장 — 커널 접촉은 이 절이 전부(마이그레이션 `drizzle/0047_institution_entity.sql`)

### 3.1 `institutions` — 정본 기관 한 행
- `id uuid pk` · `slug text unique not null`(kebab(name)·충돌 -N — 생성 후 불변) · `name text not null`(정본 표기).
- `parent_id uuid null → institutions.id`(D3 상위) · `merged_into_id uuid null → institutions.id`(흡수처). 둘 다 자기 참조 — drizzle `AnyPgColumn` 반환 주석 관례(author_identity_revisions.reverted_by_id 동형). **깊이 ≤ 2, 순환 금지**는 apply·API 가드가 강제한다(DB 제약 아님). (→ §16, 2026-11-16: 두 칸은 `entity_relations`의 캐시 — 관계를 적으면 relations.ts가 맞춘다.)
- `links jsonb null`(`InstitutionLink[] = {kind: "homepage"|"research"|"github", url, reason}` — `INSTITUTION_LINK_KINDS` 상수, AUTHOR_LINK_KINDS 동형 · null = 미탐색 · `[]` 저장 금지).
- 프로필 마커 한 벌(저자 §3.1 동형): `profile_checked_at`(최초 수렴 마커) · `verify_attempts int not null default 0` · `profile_refresh_requested_at` · `profile_snapshot jsonb`(`InstitutionProfileSnapshot`) · `profile_snapshot_at_refresh jsonb`.
- `created_at`. 인덱스: `(profile_checked_at, profile_refresh_requested_at)`(select 버킷 술어).
- `InstitutionProfileSnapshot = { takenAt, paperCount, authorCount, byYearArea: Record<year, Record<areaSlug|"misc", n>>, topAuthors: {slug,name,papers}[≤10], latestYear }` — **결정론 지표**(§7 `computeInstitutionSnapshot`이 계산; 저장은 검증기 apply 시점의 감사값 — 플랜 D13·D19). "마지막 갱신 이후 달라진 것"은 화면·프롬프트가 **라이브로 계산**한 now와 `profile_snapshot_at_refresh`의 `diffInstitutionSnapshots(atRefresh, now)`(편수·저자 수·신규 논문·새 연도 칸).

### 3.2 `institution_aliases` — 원문 표기 → 기관(규칙·LLM·사용자 결정의 단일 원장)
- `raw text pk`(전처리 **전** 원문을 trim만 — 원천 문자열과 정확히 조인되어야 재구축이 결정론) · `institution_id uuid null → institutions.id`(null = 아직 못 접음 또는 "기관 아님") · `source text enum ['pending','rule','llm','manual'] not null` · `verify_attempts int not null default 0`(승격 재시도 상한 — pending에만 의미) · `decided_at timestamp null` · `layer text enum ['author_affiliation','paper_org','current_affiliation'] not null`(처음 발견된 층 — 표시용. → §15.2가 `paper_byline`을 보탠다, 2026-11-15).
- 의미: `pending`(규칙이 못 접음 → 검증기 버킷 ①) · `rule`(씨앗표 일치) · `llm`(승격 판정 — institution_id null이면 "기관이 아님" 판정: Independent·개인 등) · `manual`(사용자 재지정 — 규칙 재적용·LLM이 덮지 않는다).
- 행은 지우지 않는다. 재지정은 UPDATE + 원장 행(3.3).

### 3.3 `institution_alias_revisions` — 되돌리기 원장(author_identity_revisions 동형)
- `id` · `raw text → institution_aliases.raw (cascade)` · `action enum ['promote','reassign','revert','skip']` · `before_id uuid null` · `after_id uuid null` · `reason text` · `evidence jsonb`(LLM 근거·묶음 id) · `actor enum ['rule','llm','user']` · `reverted_by_id → self` · `created_at`. 인덱스 `(raw, created_at)`.
- 되돌리기는 **최신 행만**(저자 identity-revert 규칙): before_id를 aliases에 복원(source=manual, actor user) + revert 행 + 원 행 reverted_by_id.

### 3.4 `paper_institutions` — 다섯째 kind의 `paper_X` 링크 테이블(**파생**)
- `(paper_id, institution_id) pk` · `via enum ['author_affiliation','paper_org']`(→ §15.2가 `paper_byline`을 보탠다, 2026-11-15) · `author_count int not null default 0`(그 논문에서 이 기관 소속 저자 수 — via paper_org·paper_byline이면 0).
- 원천은 §7 `rebuildPaperInstitutions(db)` 하나. 별칭이 바뀌는 모든 경로(규칙 적용·승격 apply·재지정·되돌리기·ingest 재수확 뒤)가 같은 트랜잭션에서 통째로 다시 만든다. **증분 갱신 없음**. 흡수된 기관(merged_into)은 링크에 남지 않고 흡수처로 접힌다.
- quotes 컬럼 없음(paper_authors 동형 — 발췌 폴백 경로는 도달하지 않는다: on_demand).

### 3.5 커널 enum·상수
- `entity_sections.entity_kind`·`entity_revisions.entity_kind` enum에 `'institution'`(체크리스트 enum 2곳 · `_entityKindEnumSync` 트립와이어가 한쪽 누락을 잡는다).
- `INSTITUTION_ENTITY_MIN_PAPERS = 3`(프로필 최초 편입 문턱 — AUTHOR_ENTITY_MIN_PAPERS 동형, select가 매번 센다) · `INSTITUTION_LINK_KINDS` · `INSTITUTION_PROMOTE_BATCH = 20`(승격 묶음 상한) · `INSTITUTION_MAX_DEPTH = 2`.
- 마이그레이션은 DDL만. 씨앗표 적용·재구축은 §11 운영(코디네이터)에서 CLI로.

### 3.6 무변(의식적)
authors·paper_authors·papers 컬럼 무변(씨앗 층은 읽기만). ingest(steps.ts:146·harvest.ts:70)의 affiliation 쓰기 경로 무변 — 단 재수확 뒤 재구축 훅 1줄(§7).
(→ §15가 대체, 2026-11-15: `papers.printed_affiliations` 신규(0074) · 인입·재수확은 `paper_authors` 소속을 더 쓰지 않고 같은 저자의 값을 옮긴다 · S2 문자열은 `authors.s2_affiliations`로 — 표시만.)

## §4 정규화 — 순수 모듈 `src/institutions/normalize.ts`(네트워크·DB 0)

- `preprocessAffiliation(raw): string` — trim · 연속 공백 접기 · **괄호 속 내용 제거**(`(공동창업자·CEO, 2026-08~)`류 — 괄호가 이름의 일부인 경우는 씨앗표에 원문 그대로 실어 예외 처리) · 법인 접미 제거(`, Inc.`·`Inc`·`Ltd`·`LLC`·`Corporation`) · 소문자 · 구두점 통일(`&`→`and`). 결과는 **비교 키**일 뿐 저장하지 않는다.
- `SEED_ALIASES: readonly { key: string; slug: string }[]`와 `SEED_INSTITUTIONS: readonly { slug; name; parent?: slug; mergedInto?: slug }[]` — 손수 씨앗(약 40 표기·약 25 기관). 실측 표기(§2)를 전부 덮는다. 무결성은 테스트가 핀: slug 유일 · parent·mergedInto가 목록 안에 존재 · 순환 없음 · 깊이 ≤ 2 · key는 preprocess의 고정점(`preprocess(key) === key`).
- `matchSeed(key): slug | null` — **정확 일치 또는 단어 경계 토큰 일치**. 토큰 일치는 씨앗 key가 **2토큰 이상**일 때만: `key`의 토큰 집합이 씨앗 key 토큰 집합을 정확히 포함하고 길이 차 ≤ 1 토큰("google deepmind london" → google-deepmind). 씨앗 key가 **1토큰**(google·meta·cohere…)이면 정확 일치만("meta" 단독 → meta · "meta analysis"·"cohere health"·"berkeley lab" → null → pending; T2 리뷰 판정 — 1토큰 브랜드명 + 꼬리 1토큰은 다른 기관인 경우가 실재). 동점(최다 토큰 후보가 서로 다른 기관) → null. "metabolic institute" → null. 부분 문자열 포함 규칙은 쓰지 않는다(normalizeOrg의 "meta" 함정).
- `classifyRaw(raw): {kind: "rule", slug} | {kind: "pending"}` — 위 둘의 합성. 순수·결정론 — 같은 입력 같은 출력.
- 규칙 적용 함수 `applySeedAliases(db)`(K, DB 있음): 세 층의 distinct raw를 모아 aliases에 **없는 raw만** INSERT(rule 또는 pending), 기존 행은 건드리지 않는다(manual·llm 존중). 씨앗 기관은 slug 기준 upsert(name·parent·merged만 — 프로필 마커 무접촉). 끝에 재구축. (→ §16.3, 2026-11-16: 씨앗 기관·관계는 한 번만 넣는다 — 다시 덮지 않는다.)

## §5 검증기 `institution` — V 라인 셋째 검증기(`src/verify/institution/{select,prompt,parse,apply,factory}.ts`)

### 5.1 조립
`VERIFIER_FACTORIES` +1(목록 순서: benchmark → author → institution — 예산 우선순위도 그 순서). `allowedTools: ["WebSearch"]`(프로필·승격 둘 다 — 승격은 기관 실재·상위 관계 확인용). `name: "institution"`. 훅 `targetNote`·`noteAttempt` 구현.

### 5.2 select(db, limit) — 순수 읽기·결정론, 버킷 셋을 이어 붙인다(limit은 verify만)
1. **승격** — `aliases.source='pending' ∧ verify_attempts<3`를 raw asc로 모아 **20건씩 묶음**(`InstitutionTarget = {mode:"promote", batchId, raws[]}`). 묶음 1 = 호출 1 = 예산 1. 묶음 안 raw는 결정론(정렬 뒤 20개씩).
2. **프로필 갱신** — `profile_checked_at not null ∧ profile_refresh_requested_at not null ∧ verify_attempts<3 ∧ merged_into_id is null`, requested asc → `{mode:"refresh", institutionId, slug}`.
3. **프로필 최초** — `서재 편수(paper_institutions) ≥ 3 ∧ profile_checked_at is null ∧ verify_attempts<3 ∧ merged_into_id is null`, 편수 desc → slug asc → `{mode:"initial"}`.
autoApprove·autoReject는 항상 `[]`(저자 동형). 같은 기관이 2·3에 동시 만족하면 앞 버킷만(id dedup).

### 5.3 buildPrompt — 호출 직전 재독·네트워크 0
- promote: 묶음의 raw 목록(각각 처음 발견된 층·등장 편수) + **기존 기관 목록 전체**(slug·name·parent — 현재 ≤ 50, 상한 200 뒤 잘라 "…외 N" 표기) + 규칙: "각 raw에 대해 existing(slug) / new(name, parent slug|null, merged_into slug|null) / skip(기관이 아님) 중 하나. 정본 이름은 기관의 공식 영문 표기. 웹 검색은 실재·상위 관계 확인에만." JSON 스키마 명시.
  (→ 2026-11-16: 상한 200은 slug 순 앞 200곳만 실었다 — 11-15 이행으로 기관이 200곳을 넘자 목록 밖 기관과 같은 이름의 새 기관이 33번 생겼다(실DB
  쌍둥이 33쌍 전부, 만들어질 때 먼저 있던 쪽이 목록 200번째 뒤). 이제 raw 줄마다 **이름이 닮은 기존 기관**(`src/institutions/same-name.ts`
  nameCandidateMatcher — 정본 이름·흡수된 기관 이름·그 기관으로 접힌 원장 표기로 잰다: 같은 비교 키 · 약어 UCLA · 흔한 낱말 밖 낱말 겹침 · 앞부분
  Penn↔Pennsylvania, 8곳)을 싣고, 목록은 `INSTITUTION_LIST_CAP` 600 이하면 전부(11-16 499곳), 넘으면 닮은 기관 + 상위가 될 기관(산하를 둔 기관)만
  싣고 "…외 N곳". 규율에 "기존 기관과 같은 이름으로 new를 만들지 마라" — 그래도 내면 §5.5 같은 이름 가드가 접는다. 되짚기(실DB 이름·원장으로, 그
  표기 자신의 원장 행은 빼고): 쌍둥이를 만든 표기 33개 중 32개에서 먼저 있던 기관이 후보에 선다 — "UChicago"만 낱말·약어 겹침이 없다.)
- initial/refresh: 저자 프로필 프롬프트 골격(prompts.ts의 PASS_D_SECTION_LABELS.institution 표 참조) + 로컬 증거 표(서재 편수·연도×영역 궤적·상위 저자·유입/유출 요약·현재 절·"마지막 갱신 이후 달라진 것" diff) + 출력 `{sections:{definition, usage}, changes[], links[]}`. definition 라벨 "어떤 곳인가"(설립·소속 조직·연구 분야·대표 그룹 — 공개 정보), usage "서재에서의 궤적".

### 5.4 parse(raw) — 던지지 않는 빈손
promote: `decisions[]` 각 항목 `{raw, action, slug?, name?, parent?, mergedInto?, reason}` — raw가 묶음에 없는 항목은 버리고(로그), action 어휘 밖이면 그 항목만 버린다. 묶음 전체가 비면 null(→ unparsed, 묶음의 raw 각각 attempts+1). profile: 저자 파서 재사용(parseLinks 일반화된 것 — kind 어휘만 INSTITUTION_LINK_KINDS).

### 5.5 apply(db, target, verdict) — 한 트랜잭션, 첫 문장은 가드 UPDATE
- promote: 가드 `UPDATE institution_aliases SET source='llm', decided_at=now() WHERE raw IN (...) AND source='pending'` — 0행이면 failed 착지(사람이 먼저 손댐, noteAttempt 안 부름). 항목별: existing → institution_id=slug의 id · new → institutions INSERT(slug 충돌 -N, parent·merged는 **기존 slug만** 허용 — 미지 slug면 null로 강등하고 reason에 기록, 깊이·순환 위반이면 null 강등) · skip → institution_id null. 항목마다 revisions 행(action promote|skip, actor llm, evidence=LLM reason). 끝에 `rebuildPaperInstitutions`. outcome `promoted`(신규 어휘 → 요약 키 `vPromoted`, 단위 = 묶음 1) · resultLogParts `기존 n·신규 n·기관 아님 n`(+ `강등·재질문·폐기`는 >0일 때만 — 플랜 D18).
- initial/refresh: 저자 apply 동형 — 가드(initial: `profile_checked_at is null` / refresh: `profile_refresh_requested_at is not null`) → `applySectionProposals`(section-write.ts 재사용, kind institution) → links는 httpCheck 생존분만(0건이면 null 유지) → 마커 갱신(checked_at·requested null·snapshot_at_refresh ← snapshot·attempts 0) → outcome `profiled`(vProfiled 공용 — 로그 ref `institution/<slug>`가 kind를 말한다).
- 어휘 확장: `VerifyOutcomeKind` +`promoted` → run-verify OUTCOME_KEY·passVTargetLine·job-runs(+`vPromoted`)·passVDoneLine 칸·tests satisfies 핀 — 저자 §4.6과 같은 6자리.
- **같은 이름 가드(2026-11-16)**: new는 만들기 전에 제안 이름의 비교 키(`same-name.ts` institutionNameKey — preprocessAffiliation의 대소문자·구두점·
  `&`·꼬리 법인 접미 + 발음 구별 기호 접기 + 머리 "The" 떼기, **괄호 속은 남긴다**: "… (Guangzhou)"는 다른 캠퍼스)를 기존 기관과 견준다. 같으면
  만들지 않고 그 기관으로 접는다 — 흡수되지 않은 같은 이름 행이 있으면 그중 충돌 접미가 작은 행(먼저 생긴 행), 없으면 흡수된 같은 이름 행의 흡수처
  끝(existing의 흡수 해소와 같은 판단). existing으로 세고 `sameName` +1(로그 `같은 이름 n`, >0일 때만) · 원장 reason·evidence.demoted에
  `새 기관 제안 "X" — 같은 이름의 기존 기관 slug로 접음` + evidence.sameName{slug,name}. 같은 묶음 앞 항목이 막 만든 기관이면 옛 문구
  "같은 묶음의 신규 기관 재사용"(옛 slug 바탕 비교를 같은 키로 넓혔다 — sameName으로 세지 않는다). 약어·어순·언어 차이는 가드가 접지 않는다(같다고
  단정할 근거가 없다 — 프롬프트의 닮은 기관 후보와 LLM 판정의 몫).
- **이미 생긴 쌍둥이 합치기(한 번 — 사용자 11-16 "합치기")**: `scripts/merge-duplicate-institutions.ts`(`src/institutions/duplicate-merge.ts`) — 흡수되지
  않은 기관을 같은 비교 키로 묶어 정본(서재 링크 → 프로필 → 별칭 → slug 충돌 접미)을 고르고 나머지를 relations.ts `recordInstitutionRelation`
  (merged_into · source user · 근거 = 사유 "같은 이름 중복 — 사용자 2026-11-16 합치기 승인"·무리 키·구성원)으로 흡수 → 재구축. 별칭 원장은 그대로
  (흡수 사슬로 푼다 — Google Brain과 같은 모양). 흡수될 행에 산하·흡수된 기관이 있거나 상위가 정본과 다르면 남기고 알린다 · 괄호 속만·낱말 순서만
  다른 쌍은 보고만. 셈만이 기본(같은 트랜잭션을 되감는다) · `--apply`는 §15.5와 같은 규율(데몬 잠금 7101·다른 앱 연결 없음). 11-16 실DB 셈만:
  무리 28 · 흡수 31행(UCLA ×3 · UT Austin ×3 · UT Dallas ×3 · NUS · Princeton · UC San Diego 쉼표 · The University of Chicago …) · 남김 0 · 닮은 쌍 1
  (HKUST ↔ HKUST (Guangzhou) — 합치지 않음) · paper_institutions 940 → 938 · 링크가 늘어난 프로필 정본 5(갱신 요청은 하지 않는다 — 기관 페이지
  "달라진 것"·갱신 버튼).

### 5.6 수렴·재시도
pending은 승격 뒤 source가 바뀌어 버킷에서 빠진다. 프로필은 checked_at·requested_at 두 마커. `verify_attempts<3`이 세 버킷 공통(aliases·institutions 각자 카운터) · 버튼(갱신·승격 재시도)이 0으로 리셋. noteAttempt: promote는 묶음 raw 전부 +1, profile은 기관 행 +1.

## §6 되돌리기·사용자 API(`src/app/api/institutions/…` — route 얇게 + logic.ts 순수 검증 + tests/api)

| API | 동작 |
|---|---|
| `POST/DELETE [id]/refresh` | requested_at=now()/null · attempts 0 · 흡수된 기관이면 409 |
| `PATCH aliases/[raw]` body `{institutionId | newInstitution:{name,parentSlug?}}` | source=manual · revisions(reassign, actor user, before/after) · 새 기관이면 INSERT(깊이·순환 가드 · **같은 이름 가드** — §5.5와 같은 비교 키로 같은 이름의 기관이 이미 있으면 409, 문구에 그 기관 이름·slug(흡수된 같은 이름 행만 있으면 그 흡수처). 러너처럼 접어 주지 않는 까닭: 이 API는 사람 입력을 강등·해소하지 않고 되묻는다 — 깊이 초과·흡수된 대상과 같은 관례, 2026-11-16) · 재구축 — 한 트랜잭션 |
| `POST aliases/[raw]/revert` | 최신 revisions 행만 · before_id 복원(source=manual) · revert 행 · 재구축 |
| `POST aliases/repromote` body `{raws[]}` | source='pending'·attempts 0 (llm skip 판정을 다시 묻기 · 3회 실패 재시도) |

raw는 URL 경로에 안전하지 않은 문자를 담을 수 있다 — 경로 파라미터는 `encodeURIComponent(raw)`, 서버는 decode 뒤 정확 일치 조회. 웹 서버는 LLM·S2·HTTP를 직접 부르지 않는다(저자 §7 관례).

## §7 파생 재구축·이동·궤적 — 결정론(`src/institutions/{rebuild,movement,trajectory}.ts`)

- `rebuildPaperInstitutions(db)`: aliases(institution_id not null) 맵을 만들고 → paper_authors.affiliation 행마다 raw→기관(흡수처로 접음)→`(paper, inst)` author_count 누적(via author_affiliation) → papers.org는 그 논문에 author_affiliation 링크가 **하나도 없을 때만** via paper_org로 보탠다(모기업 수준 값이 세밀한 값을 덮지 않게 — → §15.2: 첫 쪽 바이라인 다음, 저자별·바이라인 둘 다 없을 때만) → DELETE 전량 + INSERT. 결정론(같은 입력 같은 출력 — 테스트 핀). 호출처: applySeedAliases·승격 apply·재지정·되돌리기·주간 재수확 스텝 끝(harvest 뒤 1줄 — C→K 호출은 weekly-steps에서 순서로만).
- `institutionMovements(db): Move[]` — 저자별 `(year, inst)` 열: paper_authors.affiliation(논문 연도) + 꼬리로 authors.current_affiliation(year null = "현재"), 둘 다 aliases로 접고 흡수처 해소. 연도 asc(동년은 논문 title asc) 정렬 뒤 **인접 서로 다른 기관 쌍**이 이동 1건 `{authorSlug, name, from, to, year|null, source: "paper"|"current"}`. parent 접기 토글은 소비처가 `collapseToParent(move)`로 매핑(같은 상위면 이동 아님 → 제거). (→ §15.6, 2026-11-16: 정렬은 발행일 전체 → 제목 · 이동에 출발·도착 발행일 · 접기·꼬리는 옵션 `{fold: none|family, tail}` · collapseToParent는 은퇴.)
- `institutionTrajectory(db, institutionId): {year, area|"misc", count}[]` — paper_institutions × paper_tasks(is_primary) × task_area_map × my_areas. 영역 없는 편은 "misc". 흡수된 기관은 흡수처에 합산.
- `normalizeOrg` 흡수: map-stats.ts의 함수를 지우고 query2 extractOrgs가 `aliasLookup(rawList)`(aliases → 상위 있으면 상위 name, 없으면 자기 name, 미접힘은 raw trim)을 쓴다. 그래프 표시는 지금처럼 모기업 이름 — 별칭 규칙 한 벌. (→ §15.2, 2026-11-15: 지도 카드·검색의 기관도 papers.org가 아니라 paper_institutions — `src/institutions/display.ts`.)

## §8 화면(E)

- `/institutions` — 카드 목록(정본 이름·상위·서재 편수·저자 수·최근 연도, 편수 desc, 흡수 기관 제외) + 상단 **이동 소형 그래프**(`src/app/institutions/movement-graph.tsx` — 정적 SVG, 노드 ≤ 50, 반경 = 편수, 간선 두께 = 이동 저자 수, 방향 화살, title 툴팁에 저자 이름, "상위로 접기" 토글 = 클라이언트 상태). 레이아웃은 서버의 자체 결정론 배치(`layoutMovementGraph` — 난수 0 고정 반복; d3-force는 package.json에 없고 force-config에 힘 설정이 남아 있지 않아 재사용 불가 — 플랜 D10) — /graph 계약 무접촉.
- `/institutions/[slug]` — 헤더(이름·상위 링크·흡수 안내 → 흡수처로 이동 링크·links 카드: EntityLinkCards 재사용) · 프로필 절 2(entity-sections-view, SECTION_LABEL_BY_KIND.institution) · 갱신 버튼(AuthorRefreshButton 일반화 → EntityRefreshButton, 상태기 동일) · 이력 "무엇이 달라졌나"(저자 컴포넌트 재사용 — diff 형상만 기관용) · **궤적 막대**(연도 × 영역, my_areas hue, misc 회색) · 연도별 서재 논문 목록(저자 순번·1저자) · 서재 저자 표(편수순 · 현재 소속이 다르면 "→ 현재 X") · **유입·유출 표**(저자·연도·이전/다음 기관·원천 배지 paper/current) · **별칭 표**(raw·layer·source·decided_at·재지정 select(기존 기관 + "새 기관…")·되돌리기 버튼(최신 행만)·pending 배지 "자동 처리 대기 / 3회 실패 → 재시도").
- 기존 페이지 연결: 저자 페이지 소속 문자열 → 접힌 경우 기관 링크(author-library-timeline·header). terms.ts `institutions: {en:"Institutions", ko:"기관"}`. ENTITY_PAGE_HREF.institution = `/institutions/${slug}`.
- **무접촉(이월)**: 논문 페이지 소속 칩·팔레트 검색 — 다른 세션의 미커밋 파일(src/app/papers/[id]/page.tsx·src/app/api/palette/route.ts). 허브 레인 없음(체크리스트 "레인이 아닌 kind는 허브 항목 면제").

## §9 Pass D 제외·체크리스트 자리(ARCHITECTURE §2 E1·E3 적용)

| 자리 | 처리 |
|---|---|
| schema enum 2곳 + 0047 | §3 |
| ENTITY_KIND_TABLES | `entity: {institutions,id,slug,name}` · `link: {paperInstitutions, paperId, entityId: institutionId, quotes: null}` · `cwcDescription: null` · `aliases: null`(별칭은 원장 테이블 — 컬럼 아님) |
| ENTITY_NOT_FOUND | "해당 기관이 없습니다" |
| PASS_D_ALLOWED_TOOLS | undefined(on_demand — 도구는 검증기 팩토리가 답한다) |
| ENRICH_SCHEDULE | `on_demand`(PeriodicKind가 D 경로에서 institution을 빼낸다) |
| ENTITY_PAGE_HREF · ENTITY_MARKDOWN | `/institutions/[slug]` · 기본 마크다운 |
| PASS_D_NOUN · PASS_D_SECTION_LABELS | "기관" · `INSTITUTION_SECTION_LABEL`(prompts.ts — 프롬프트용 긴 형: "어떤 곳인가(설립·상위 조직·연구 분야·대표 그룹 — 공개 정보 범위)" / "내 서재에서의 궤적(어느 논문을 언제, 어느 영역으로)") — 저자 AUTHOR_SECTION_LABEL 관례로 화면 라벨과 **두 층**(플랜 D15) |
| SECTION_LABEL_BY_KIND | 화면용 짧은 형 `{definition:"어떤 곳인가", usage:"서재에서의 궤적"}`(entity-labels.ts — 별개 객체) |
| paper_X 링크 테이블 실물 | paper_institutions(§3.4) |
| 페이지 라우트 2 | /institutions · /institutions/[slug] |
| terms.ts | `institutions` 추가 |
| 시드 경로 | CWC 시드 없음 — `scripts/institutions-seed.ts`(applySeedAliases + 재구축, 코디네이터 실행) |
| 허브 | 면제 |
| 검증기 팩토리 1줄 | VERIFIER_FACTORIES +1 |
| outcome 어휘 | +`promoted` → 6자리 |
| 새 노트 채널 | 해당 없음 |

## §10 테스트 전략

- 순수(§4): preprocess 표(괄호·접미·공백) · matchSeed 양성/음성(metabolic·"google" 단독·"deepmind london") · 씨앗 무결성 4항 · classifyRaw 결정론.
- 재구축(§7, PGlite): 두 번 돌려 동일 · 재지정 뒤 반영 · paper_org 보조 규칙(author_affiliation 있으면 안 보탬) · 흡수처 접힘.
- 이동·궤적: 연도 정렬·동년 title · current 꼬리 · 같은 상위 접기 제거 · misc 칸.
- 검증기 계약: select 3버킷 술어·묶음 20·dedup · parse 빈손·항목 폐기 · apply 가드 0행 failed · new 기관 slug 충돌 · 미지 parent 강등 · 순환 거부 · 재구축 호출 · noteAttempt 두 경로 · profile 마커 전이.
- API: 화이트리스트·가드·revert 최신 행만·raw 인코딩 왕복.
- 통합 검문 4항: tsc 9자리(컴파일 실험 — institution 항목 하나 지워 빨강 확인) · 인덱싱 10자리 자동 소멸 · passVDoneLine 칸 · job-runs tally 전개(`vPromoted`).
- 실기(코디네이터): §11 운영.

## §11 태스크 순서·운영

| T | 도메인 | 내용 |
|---|---|---|
| T1 | 커널·K | schema(테이블 4·enum 2곳·상수) + 0047 + entity-kind-tables·entity-kind-ui·prompts·entity-labels 9자리 + terms — tsc·전량 스위트·컴파일 실험 |
| T2 | K 순수 | normalize.ts(전처리·씨앗·matchSeed·classifyRaw) + 씨앗 무결성 테스트 |
| T3 | K | rebuild·movement·trajectory + applySeedAliases + 시드 CLI + normalizeOrg 흡수(query2) + 재수확 뒤 훅 |
| T4 | K | V 계약(outcome +promoted 6자리·요약 키) + 검증기 5조각 + 팩토리 등록 + parseLinks kind 일반화 |
| T5 | K API | refresh·aliases PATCH·revert·repromote(logic+route+tests) |
| T6 | E | /institutions(목록+소형 그래프)·/institutions/[slug](절·궤적·논문·저자·유입유출·별칭 표)·EntityRefreshButton 일반화·저자 페이지 링크 |
| T7 | O·docs | /status 카드("기관 승격 대기 n·프로필 대기 n") · ARCHITECTURE §1/§2/§5 개정 · 운영 실행 |

운영(코디네이터·Docker): 브랜치 `institution-entity` · 러너 비활성 → 0047 → 시드 CLI(씨앗 적용·재구축) → pending 수·기관 수 실측 → 승격 회차 수동 분할(`--pass v --verify-limit N --provider …`, 묶음 20) → 별칭 표에서 훑어보기(되돌리기 실기 1건) → 프로필 최초 회차(편수 ≥ 3 기관 10~15곳 예상) → 배너 수치 → ff 병합. 서브에이전트 제약은 저자·codex 사이클과 동일(실DB·LLM 실행·마이그레이션 적용·dev 서버 금지).

## §12 위험

| 위험 | 완화 |
|---|---|
| LLM이 표기를 엉뚱한 기관에 접음 | 원장 행·별칭 표 되돌리기·manual 우선·승격 결과를 사용자가 훑는 운영 단계 |
| 규칙 오접(부분 문자열) | 정확·토큰 일치만 + 음성 테스트 |
| 재구축이 사용자 결정을 덮음 | 재구축은 aliases를 **읽기만** — 결정은 aliases에만 산다 |
| parent/merged 순환·깊이 폭주 | apply·API 가드(강등·거부) + 씨앗 무결성 테스트 |
| 재수확이 raw를 바꿔 링크가 사라짐 | 새 raw는 pending으로 들어와 다음 승격 회차가 잡는다 · 재수확 뒤 재구축 훅 |
| 러너 apply vs 사용자 API 경쟁 | 가드 UPDATE 선행(0행 → failed, attempts 안 셈) |
| pending 폭주로 예산 점유 | 묶음 20 = 호출 1 · attempts<3 · 벤치마크·저자 뒤 순서(예산은 앞이 남긴 만큼) |
| Pass D 자동 편입 | ENRICH_SCHEDULE on_demand + PeriodicKind(tsc) |
| 다른 세션 작업 트리 변경 | 무접촉 파일 목록·경로 지정 add |

## §13 범위 밖·이월

논문 페이지 소속 칩·팔레트 검색(타 세션 파일 해제 뒤) · /graph 기관 모드(노드·간선 type 확장) · ingest가 S2 affiliations 첫 항목만 쓰는 것(전체 목록) · papers.organizations 빈 열 · 기관 병합(두 정본을 하나로 — merged_into 수동 설정 UI) · 저자 행 병합·분할(저자 §14 이월 유지) · 국가·기관 종류(company/university) 컬럼(YAGNI) · 별칭 PATCH의 "기관 아님" 직접 지정 body(지금은 repromote → LLM skip 경로만) · `/`가 든 raw의 경로 파라미터 매칭이 실기에서 깨지면 body로도 raw를 받는 route 확장(플랜 D9·D25).

## §14 첫 쪽 소속 시험(2026-11-15) — S2 프로필 문자열은 논문 당시 소속이 아니다

계기: 사용자 "GNMT에 왜 Stanford가 섞였나 · SWE-bench는 Princeton은 잡고 University of Chicago는 못 잡고 UW로 나온다".
결과·근거 원문은 `reports/institutions/2026-11-15-printed-affiliations/`(summary.md·sources.md). DB에는 쓰지 않았다.

- **원인.** §2의 씨앗 층 `paper_authors.affiliations`는 S2 논문 응답의 `authors[].affiliations`인데, 이것은 저자 **레코드** 값이다.
  S2 명세(2023-06~2024-08 판)는 "저자가 S2 저자 페이지에 직접 적은 값"이라 설명했고 날짜·자동 갱신이 없다. 그래서 같은 문자열이
  그 저자의 모든 논문에 붙는다(두 편 이상 소속이 있는 저자 52명 전원이 논문마다 같은 배열).
- **크기(384편 대조).** 지금 링크 311건 중 첫 쪽에 없는 기관 147건(83편), 첫 쪽에 있는데 빠진 기관 696건(304편). 첫 쪽엔 소속이 있는데
  링크가 하나도 없는 논문 204편. 첫 쪽 소속을 아는 저자 줄 8,455 중 8,108줄은 S2 소속이 아예 없다. S2 소속이 있는 줄은 연도와 무관하게
  절반쯤 맞고, 어긋나는 방향은 양쪽(그 날짜에 없던 이름 8 · 이미 사라진 이름 21).
- **§7 이동에 미치는 영향.** 이동은 `paper_authors.affiliation`의 연도순 + 현 소속 꼬리인데, 앞쪽이 저자마다 상수라 논문 순서 이동은 0건이고
  7건 전부 "S2 프로필 → LLM 현 소속"(연도 없음)이다. 첫 쪽 소속으로 다시 세면 날짜 있는 이동이 아는 기관끼리 53건 나온다.
- **시안(운영 반영, `?aff=0` = 옛 레인).** 논문 허브 기관 칩 = 펼침 버튼(`institution-lane.tsx`) — 그 기관으로 묶인 이 논문 저자와 근거
  (첫 쪽 원문 · 날짜 없는 S2 프로필 · 확인 달이 붙은 현 소속)를 펼친다. 칩 목록은 시험값 파일을 읽는다
  (`printed-affiliations-prototype.ts` — 정식 원천이 생기면 지운다). 첫 쪽에 소속이 없는 논문은 S2 칩으로 돌아가되 그 사실을 적는다.
- **정식안(사용자 결정 대기).** ① (논문, 저자)마다 첫 쪽 소속·각주 종류를 담는 원천 층 ② 새 논문마다 LLM 1회 첫 쪽 읽기 잡(기존 384편은
  시험값으로 시작) ③ 새 인쇄 이름(지금 260개 — Tencent·ByteDance·Amazon·Huawei도 아직 목록에 없다)은 §3.2 원장 pending → 승격
  ④ 재구축 = 첫 쪽 → `papers.org` → S2(표시만) ⑤ 이동 = 첫 쪽 연도순 + now_at 각주. 정책 질문: 기관 없는 팀 바이라인·조직 저장소 주소를 기관으로 볼지.

## §15 정식 반영 — 논문에 적힌 소속을 단일 원천으로(2026-11-15, §14의 정식안)

사용자 11-15: "문제는 고치는 게 맞지 않나 · 정식으로 넣어야 다시 안 생긴다 · 파편화되지 않게 · Qwen Team은 Alibaba로 보는 게 맞다 ·
그래프는 아직 예전 기관이라 벌써 파편화". 원칙: **같은 사실은 칸 하나**. 칸의 뜻을 바꾸고 쓰는 길을 막아, 그 칸을 읽는 곳(재구축·이동·
스냅숏·스포트라이트·인박스·저자 페이지·서재·팔레트·검증 프롬프트·사람 보기·논문 페이지)이 한꺼번에 같은 값을 보게 한다.

### 15.1 칸의 뜻
| 칸 | 뜻(새) | 쓰는 곳 |
|---|---|---|
| `paper_authors.affiliations` / `.affiliation` | 그 논문 **첫 쪽에 그 저자로 적힌** 소속 이름(정리한 인쇄 표기, 첫 등장 순·중복 제거) · `affiliation` = 첫 항목 | 소속 읽기 잡(`affiliations`)과 이번 백필만. S2 수확은 더 쓰지 않고, 저자 행을 다시 넣을 때 **같은 저자의 값을 그대로 옮긴다** |
| `papers.printed_affiliations`(신규 jsonb, 0074) | 첫 쪽 읽기 원본 — 기관마다 이름·부속·인쇄 원문·종류·저자 위치, 소속을 못 찾은 저자 위치, 저자 목록 일치 여부. null = 아직 안 읽음 | 소속 읽기 잡·백필 |
| `authors.s2_affiliations` | S2 저자 프로필 소속(날짜 없음 — 표시만, 기관 링크·이동·씨앗에 안 쓴다) | authors 잡(그대로) + 논문 수확이 그 저자 칸이 비었고 S2 저자 id가 그 저자의 것일 때만 채운다(신원 교정으로 지운 남의 값을 되살리지 않게) |

종류(`kind`): affiliation(저자 칸·소속 각주) · email_domain(이름 없이 메일만) · team(팀 바이라인 — "Qwen Team"·"Gemini Team, Google") ·
work_done_at · now_at · visiting. **논문 당시 소속** = now_at을 뺀 다섯. 한 위치에 여럿이면 종류 순(affiliation → email_domain → team →
work_done_at → visiting)으로 세워, 첫 항목(`affiliation` — 이동·지도·논문 머리가 읽는 주 소속)이 각주로만 적힌 곳이 되지 않게 한다.
now_at은 논문 페이지 "지금" 줄의 재료로만 쓴다 — 이동·별칭 원장에는 아직 넣지 않는다(11-15 시험 6건). → 11-16 저녁: now_at 관찰이 이동의
날짜 있는 칸이 된다(§15.6 칸 원천 셋 — 별칭 원장은 그대로 넣지 않는다, 원장에 있는 이름만 칸이 된다).
저자 목록이 첫 쪽과 다르다고 읽힌 원본(`authorListMatches` false)은 위치가 다른 사람을 가리키므로 저자 행에 펼치지 않고 논문 당시 기관
전부를 바이라인으로 둔다. `authorListMatches` null = 첫 쪽에 사람 이름이 없음, `source: "dryrun"`이면 대조하지 않음. 이 투영은
`src/institutions/printed-shape.ts` 한 곳이다 — 저자 행 펼치기·재구축·씨앗·승격 집계·논문 허브가 같은 함수를 쓴다.

### 15.2 기관 링크(재구축 — `rebuildPaperInstitutions`)
① 저자별: `paper_authors.affiliations` → 별칭 원장(그대로 — 뜻만 바뀌었다) ② 바이라인: 읽기 원본에서 **저자 위치가 없는** 논문 당시 기관
(팀 바이라인·목록 밖 저자의 소속) → via `paper_byline`, author_count 0, ①에 이미 있는 기관은 건너뛴다 ③ `papers.org`는 ①②가 하나도 없을 때만.
S2 프로필 문자열은 링크 원천이 아니다. 씨앗(`applySeedAliases`)은 바이라인 이름을 새 층 `paper_byline`으로 모은다. 인박스 별칭 카드·
기관 검증 프롬프트의 등장 편수도 바이라인을 센다.
한 줄 표시(지도 별 카드·검색, 논문 머리, 서재 행, 명령 팔레트)는 `src/institutions/display.ts` 한 벌이다 — 그 논문의 paper_institutions를
근거 순(author_affiliation → paper_byline → paper_org)·저자 수로 세워 모기업 이름으로 접는다. 링크가 하나도 없는 논문만 `papers.org`를
접어 보인다. 스포트라이트 "기관을 옮긴 저자"도 모기업 수준에서 센다(첫 쪽 이름은 부서 단위라 Google Research → Google DeepMind가
이동 카드가 되지 않게 — /institutions·사람 보기와 같은 접기).

### 15.3 소속 읽기 잡 `affiliations`(LLM · batch)
- 대상: `first_page`가 200자 이상이고 `printed_affiliations`가 null이거나 실패 기록(attempts < 3)인 논문, 새 논문 먼저. 인입의
  fetch_pdf·extract·metadata가 대기·진행 중인 논문은 뺀다(첫 쪽이 저자 목록보다 먼저 들어온다).
- 호출 1회/논문: 규칙(§14 시험의 규칙 + 팀 바이라인은 인쇄된 팀 이름을 kind team으로 + 첫 쪽 저자와 DB 저자 목록이 같은 사람들인가) +
  첫 쪽 + DB 저자 목록(위치:이름, 앞 60명). 답은 JSON 한 개. 형식·종류 어휘·이름 길이 실패는 실패 기록(attempts+1 — 3회면 더 묻지
  않는다). 프롬프트에 실은 위치 밖의 위치는 걸러낸다(답을 버리지 않는다 — 위치가 다 걸러진 기관은 바이라인이 된다). `hasInfo`는 기관
  목록에서 다시 센다. 호출 실패(공급자 오류·시간 초과)는 시도로 세지 않는다.
- 적용(한 트랜잭션, 첫 문장이 논문 행 잠금 — 저자 행 교체와 같은 잠금 순서): 프롬프트를 만든 때의 저자 목록(앞 60명의 위치·저자 id와
  전체 수)이 그대로인지 다시 보고, 바뀌었거나 그새 읽혔으면 쓰지 않는다(다음 회차가 다시 읽는다 — 시도로 세지 않는다). 그대로면 읽기
  원본(프롬프트 판 포함) 저장 + 그 논문 저자 행의 affiliations/affiliation을 위치로 다시 쓴다(없는 위치는 비운다).
- 읽기를 하나 적용할 때마다 씨앗 적용(새 이름은 pending → 기관 검증 잡이 승격) + 재구축 — 회차 도중 데몬이 내려가도 적용한 읽기의 링크가 남는다.
- 저자 목록이 다르다고 읽으면(GAN처럼 S2가 다른 논문을 붙였을 때) s2_id가 있으면 같은 트랜잭션에서 `s2_fetched_at`을 비워 s2 잡이 곧
  다시 받게 하고 요약에 센다. 재수확의 피인용 소식 기간은 마지막 인용 관측 시각에서 잰다(비운 수확 시각 때문에 기간이 서재 입장일로
  늘지 않게). 논문 페이지는 어긋남을 한 줄로 알리고, "S2를 다시 받는 중"은 실제로 다시 받기를 기다릴 때만 말한다.

### 15.4 Qwen Team·팀 바이라인
팀은 별도 기관 행 + 상위 기관(모기업)으로 둔다 — Google DeepMind·Google과 같은 2단 구조. Qwen Team = 상위 Alibaba(이미 그렇다),
그래서 사람 보기·지도·순위·논문 머리는 Alibaba로 접히고 논문 페이지 칩은 실제 표기(Qwen Team)를 보인다.
회사와 함께 적힌 팀("Gemini Team, Google")은 읽기가 기관 = 회사, 부속 = 팀으로 적는다(팀 행을 따로 만들지 않는다 — §14 시험값과 같은 규칙).
회사 없이 적힌 팀("Kimi Team")은 적힌 이름 그대로 원장에 들어가고 승격 프롬프트의 팀 규칙이 접는다: 그 팀 이름의 기관이 있으면 그것,
없으면 새 기관(이름 = 적힌 팀, 상위 = 회사의 기존 기관), 회사 이름 자체("DeepSeek-AI")면 그 회사. 팀 바이라인을 "기관 아님"으로 버리지 않는다.
S2 저자 목록에 저자로 실린 팀·기관 이름("OpenAI" · "Qwen Team")은 저자가 아니다 — 저자 행이 되지 않고, 팀 바이라인의 원천은 이 첫 쪽 읽기 하나다
(저자 스펙 §17.7 — 사람 이름 앞에 붙어 온 팀 이름 "Gemma Team Aishwarya Kamath"는 떼고 사람으로).

### 15.5 이행(한 번)
코디네이터가 `scripts/backfill-printed-affiliations.ts`로 한다. 옛 코드는 S2 문자열을 저자 행에 다시 쓰고 옛 재구축은 바이라인 링크를
지우므로, 옛 데몬·웹이 도는 동안에는 적용하지 않는다(스크립트가 데몬 잠금 advisory 7101을 쥐고, 다른 앱 연결이 있으면 멈춘다).
① 테스트·tsc 통과 후 커밋(데몬은 다시 뜰 때 디스크의 코드를 읽는다) ② 데몬 내림 ③ 백업(pg_dump 전체 + 바뀌는 칸의 CSV)
④ 0074 적용(nullable 칸 추가라 옛 웹은 그대로 돈다) ⑤ 백필 셈만 ⑥ 웹 내림
⑦ 백필 적용 — 한 트랜잭션: S2 문자열을 `authors.s2_affiliations`가 빈 저자에게(최근 수확한 논문의 값 먼저) → 읽지 않은 논문의 저자 행
소속을 비운다 → §14 시험값(372편 중 저자 목록이 그때와 같은 논문)을 `source: "dryrun"`으로 적용 → 씨앗 적용 + 재구축 → 링크가 바뀐
프로필 기관에 갱신 요청(옛 링크로 쓴 "서재에서의 궤적" 같은 LLM 절을 기관 검증이 다시 쓴다). 첫 쪽에 소속이 없던 12편·목록이 바뀐
논문·시험 밖 논문은 null로 두어 잡이 읽는다. 다시 돌리면 S2 옮기기·비우기는 건너뛴다(dryrun 읽기가 이미 있으면)
⑧ GAN의 `s2_fetched_at`을 비운다(새 데몬의 s2 회차가 다시 받는다 — S2가 이미 고쳤다. 저자 목록이 바뀌면 읽기 원본이 비워져 잡이 다시 읽는다)
⑨ 웹 올림(build + start)·데몬 올림 ⑩ 소속 읽기·기관 검증을 수동으로 돌려 남은 논문과 승격 대기를 줄인다.
되돌리기: 백업 CSV로 저자 행·S2 칸·읽기 원본·별칭·링크를 되돌리고 이전 커밋으로 웹·데몬을 띄운다(0074 칸은 남겨도 옛 코드가 무시한다).
논문 페이지 시안(`printed-affiliations-prototype.ts`·`?aff=`)은 지웠다 — 칩은 DB만 읽는다.

### 15.6 계열 한 규칙 · 이동 한 규칙 · S2 흔적 정리(2026-11-16)
사용자 11-16 "얘기한대로 묶어주고 · 3번은 추천대로". 감사(읽기 전용): 링크 원천은 하나가 됐는데 그 위의 규칙이 여러 벌이었다 — 상위 접기
여섯 자리가 셈이 달라 같은 Google이 기관 페이지·목록·팔레트 16편(직접), 사람 보기 50편(계열 distinct), /institutions 이동 그래프 접기
59편(자식 편수 합 — 두 자식에 걸린 논문을 두 번)이었고, 이동은 네 규칙이었다.
- **계열**(`src/institutions/family.ts`): 맨 위 = 흡수 사슬 끝 → 상위(상위도 흡수처로 해소 · 깊이 ≤ 2라 보통 한 단계 · 순환은 멈춘다).
  구성원 = 맨 위가 같은 흡수되지 않은 기관. 계열 편수 = 구성원 링크의 **distinct** 논문. 산하를 둔 기관은 수 하나가 서는 자리(사람 보기
  카드·목록 카드·팔레트 "기관 · 계열 전체 N편 · 직접 M편"·기관 페이지 머리)에서 계열 전체가 첫 수, 직접이 둘째 수다. 잎은 그대로다.
  기관 페이지에는 산하 기관 표와 논문 목록 범위 전환(계열 전체 | 직접 — `?scope=direct`)이 선다. 궤적·저자 표·프로필 스냅샷은 그 기관
  자신의 값이다(머리에 "직접"). 한 줄 표시(display.ts)·논문 허브 칩의 "같은 기관" 판정·스포트라이트·사람 보기·이동 그래프 접기가 같은 맨 위를 쓴다.
- **이동**(`src/institutions/movement.ts` — 11-16 밤부터 규칙은 자리 한 벌 positions.ts, §16.6): 칸 열을 세우는 곳은 하나다(`buildAuthorColumns` — 날짜 있는 칸 목록을 받는다. 날짜 붙은 저자
  관측 같은 원천이 늘면 같은 목록에 보탠다). 순서 = 발행일 전체 → 제목 → 논문 id(전엔 연도 → 제목이라 같은 해 안에서 제목순이 시간을
  이겼다 — 실DB에서 출발이 도착보다 늦은 이동 15건, Amanda Askell "Anthropic → OpenAI 2022"). 이동마다 출발·도착 발행일을 싣는다.
  옵션 = 접기 none|family(칸을 맨 위로 바꾼 뒤 인접 쌍) · 꼬리(현재 소속) 포함 여부. 사람 수 = 쌍마다 **서로 다른 저자**(`moversByPair` —
  사람 보기 OpenAI → Anthropic "8명"은 7명이었다). 소비처 옵션: 기관 페이지 유입·유출과 기관 프로필 프롬프트 = none·꼬리 + `flowsOf`(산하를
  둔 기관은 계열 단위 — 같은 계열 안의 이동은 그 계열의 유입·유출이 아니다, 반대편은 접지 않는다) · /institutions 그래프 = none | family 토글 ·
  사람 보기 선 = none·꼬리(끝점은 노드 접기로 — family 열과 같은 이동) · 스포트라이트 "기관을 옮긴 저자" = family·꼬리 없음(같은 열에서 도착
  칸 수까지 센다) · 사람 보기 `오간 사람` 렌즈 = family·꼬리(엔티티 지도 스펙 §9.6).
- **칸 원천 셋(11-16 저녁 — §16 관찰을 같은 열에)**: `buildAuthorColumns`가 받는 날짜 있는 칸에 원천(source)과 "그 날짜가 무엇의 날짜인가"
  (basis)를 싣는다. ① 논문 칸(paper · 첫 쪽 — 발행일) ② 관찰 칸(observation — `entity_relations` 논문 출처 관찰, relations.ts
  `loadAuthorObservations`로 읽는다): 뒤 판 첫 쪽(paper_version · 그 판의 날짜) · 각주(now_at · 그 쪽 판의 날짜, 판 없는 쪽이면 그 논문
  발행일 — §15.1의 "now_at은 이동에 넣지 않는다"를 대신한다) ③ 꼬리(current · 확인 — `authors.current_affiliation` 캐시 값 + 그 값을 적은
  서 있는 author_verify|user 관찰 중 최신의 valid_from, 같은 값의 관찰이 없으면 날짜 없음). 관찰 이름도 별칭 원장으로 접는다. 정렬 = 날짜 전체 →
  같은 날이면 꼬리가 뒤 → 제목 → 논문 id → 원천(같은 논문은 논문 칸이 관찰 칸 앞) · 날짜 없는 꼬리만 열 끝 — 날짜 있는 꼬리는 날짜 자리에
  선다(확인한 날 뒤에 나온 논문이 다른 기관을 적었으면 그 논문이 뒤 — "사이"의 두 날짜가 거꾸로 서지 않는다). 칸 빌더는 여전히 하나다.
- **함께 적힘 규칙(sources §4-1 권고 — 사용자 확인 대기)**: 이동은 첫 쪽 **주 소속**(첫 항목)이 바뀐 때만이다. 뒤 판 관찰 칸의 기관 = 그 뒤 판
  첫 쪽에서 그 저자의 주 소속(근거 `samePage[0]` — §16.5). 관찰한 이름이 주 소속이 아니면 이전 기관과 **함께 적힌** 것이라 이동이 아니고
  곁말로 남는다(`coListingsOf` — Adam v9 Kingma "University of Amsterdam, OpenAI": 칸은 Amsterdam, OpenAI는 함께 적힘). 뒤 판이 새 기관을
  앞에 적었으면 그 칸이 이동의 도착이고, 이전 기관이 같은 쪽에 남았으면 그 이동에 `coListed`를 단다. samePage가 없는 옛 관찰은 주 소속을 몰라
  칸이 아니다(근거 백필 전 — 셈 `observationCells.skipped.noSamePage`).
- **옮긴 날은 모른다**: 이동마다 출발 칸(출발 기관의 마지막 근거)·도착 칸(도착 기관의 첫 근거)을 둘 다 싣고(`fromCell`·`toCell` — 날짜·basis·
  논문·판, 접기 전 기관 `ownId`), 화면은 "두 날짜 사이"로 쓴다(`movesWithRuns`는 두 끝의 무리까지 — 하늘의 별). 말 규칙(사용자 11-16): 맨
  상대 시간 말("나중에"·"이전"·날짜 없는 "지금") 대신 절대 날짜 + 무엇의 날짜(첫 쪽·v9 첫 쪽·각주·확인) + 누구.
- 11-16 실DB(읽기 전용 · 같은 시각 두 코드 · v1 바꿔 끼우기가 끝난 뒤): family·꼬리 이동 75(71명) → 78(73명 — 각주 도착 4, 뒤 판 관찰 181건은
  samePage가 없어 아직 칸이 아니다) → 근거 백필 뒤(되감는 트랜잭션에서 계산) 95(90명 — 관찰 도착 22: 뒤 판 18·각주 4) · 함께 적힘 35(계열 —
  접기 none 50) · 거꾸로 선 사이 0. OpenAI → Anthropic은 그대로 7명. 남은 것: 기관 페이지 ⑧ 표의 원천 칸이 `observation`을 "현재 소속"으로
  읽는다(institution-tables.tsx — 그 화면의 다음 손) · 같은 이름의 기관 두 행(National University of Singapore ×2 · UC San Diego ×2)이 자기 이름끼리의
  무리를 만든다(합칠 후보 → 11-16 사용자 "합치기": §5.5 같은 이름 가드·합치기 스크립트 — 28무리 31행).
- **S2 흔적**: 저자 페이지의 S2 프로필 값은 평문이다 — 기관 링크는 첫 쪽 소속·현재 소속에서만 선다(감사: S2 값으로만 선 링크 215건(188명)이
  첫 쪽 소속과 달랐다). 표기의 지금 등장은 한 벌(`src/institutions/occurrences.ts` — 논문 소속 배열·첫 쪽 바이라인·papers.org는 distinct 논문,
  현재 소속은 저자 수. S2 프로필은 세지 않는다)이고, 승격 프롬프트·인박스 카드가 같은 셈을 읽는다. 어디에도 없는 표기(11-16 실DB 89행 — llm 78·
  rule 11)는 지우지 않고(§3.2) 기관 페이지·/institutions 별칭 표에서 "쓰이지 않는 옛 표기"로 접으며, 팔레트 alias·기관 프로필 프롬프트 별칭
  목록·승격 선별(과 같은 술어의 "자동 처리 대기" 수)에서 뺀다. 등장이 다시 생기면 다음 회차가 그대로 집는다.
- 남은 것: `rebuild.ts aliasDisplayName`은 소비처가 없다(옛 parent 한 칸 접기 — 지우거나 family.ts nameOf로 넘길 자리).

## §16 시간 — 날짜 있는 관계(`entity_relations`)·v1 첫 쪽·씨앗은 한 번(2026-11-16)

사용자 11-16 승인. 발견 둘(읽기 전용 실측):
① 논문 당시 소속을 읽던 첫 쪽은 인입 때 판 없이 받은 **최신판**이다 — 읽은 421편 중 418편에 arXiv 스탬프("arXiv:1412.6980v9 [cs.LG]
30 Jan 2017")가 있고 v1은 175편뿐이다. Adam(2014-12-22)의 v9 첫 쪽(2017-01-30)은 Kingma를 "University of Amsterdam, OpenAI"로 적어
2014년 논문이 OpenAI(2015-12 설립)에 링크됐다. v1 첫 쪽은 Amsterdam(dpkingma@uva.nl)뿐이다.
② 다른 자리에도 시간이 없다 — authors.current_affiliation은 날짜 없이 덮어쓰는 한 칸, institutions.parent_id·merged_into_id는 날짜·이력이
없고, 씨앗 적용(§4 — §15.3 뒤로는 읽기 하나마다 돈다)이 SEED_INSTITUTIONS의 name·parent·merged를 매번 다시 덮었다.
원칙(§15와 같다): 같은 사실은 칸 하나 — 논문 당시 소속은 v1 첫 쪽 읽기(paper_authors.affiliations · 그대로), **그 밖의 날짜 있는 사실은 한
표**. v9의 "Kingma — OpenAI"는 링크가 아니라 2017-01-30의 관찰(나중 UX의 "이후 소속")이다.

### 16.1 `entity_relations`(0075 — 표 하나 + `papers.first_page_v1` 칸)
| 칸 | 뜻 |
|---|---|
| `subject_kind`·`subject_id` | author · institution — 다형(entity_sections 관례, subject에 FK 없음) |
| `kind` | 저자 `affiliated_with` · 기관 `part_of`·`merged_into`(주어마다 서 있는 관계 하나 — 캐시가 있다) · `renamed_to`·`spun_out_of`(기록만) |
| `object_institution_id` / `object_raw` | 기관 관계는 기관 id(FK cascade) · 저자 관찰은 **적힌 표기 그대로**(접은 기관 id를 적지 않는다 — 표기 → 기관은 별칭 원장 하나의 결정) |
| `valid_from`·`valid_to` | 날짜(모르면 null) · valid_to null = 아직 서 있다 |
| `source` | 저자: `paper_version`(v2 이후 판에만 적힌 이름)·`now_at`(첫 쪽 각주)·`author_verify`(저자 검증기)·`user`(사람 — 되돌리기 · 인박스 "출처 넣기") · 기관: `seed`·`llm`·`user` |
| `paper_id`·`paper_version` | 논문 출처 관찰(paper_version·now_at)만 — 논문이 지워지면 함께 간다 · 판 "v9"(스탬프 없는 쪽이면 null) |
| `evidence` | 인쇄 원문 조각·URL·사유·묶음 id·원장 행 id · 뒤 판 관찰은 `samePage`(그 뒤 판 첫 쪽에 그 저자로 적힌 논문 당시 이름 전부 — 첫 항목 = 그 쪽의 주 소속, §16.5) · 현 소속 관찰(author_verify·user)의 출처 `{ url, quote, asOf, fetchedAt }`(그 소속을 적은 페이지 · 그 페이지의 문장 그대로 · 그 페이지가 밝힌 날짜 · 받아서 문장을 확인한 시각 — url·quote가 있어야 출처가 있는 관찰, `observationAffiliationSource` · 저자 스펙 §16) |
| `superseded_by` | 대신한 행(틀린 기록의 정정) · 자기 id = 대체 없이 철회(사람이 되돌린 관찰) · null = 서 있는 기록 |
제약: 주어·종류·목적어·출처 조합 CHECK · 논문 출처 관찰만 paper_id(paper_version은 판 필수) · valid_to ≥ valid_from · 같은 관찰은 한 번(서 있는
행끼리 유일 — superseded_by까지 키, NULLS NOT DISTINCT). 끝난 사실은 valid_to로 닫고(prior end), 틀린 기록은 대체한다(prior supersede — 기본).
**쓰기는 `src/institutions/relations.ts` 하나**이고 캐시 둘도 그 모듈만 같은 트랜잭션에서 쓴다: `authors.current_affiliation` = 그 저자의 서 있는
author_verify|user 관찰 중 최신(valid_from → 적은 순) · `institutions.parent_id`·`merged_into_id` = 서 있는 part_of·merged_into(valid_to null ∧ 대체
안 됨). 쓴 종류의 칸 하나만 다시 맞춘다(관계 행이 생기기 전의 옛 캐시 값을 다른 종류의 쓰기가 지우지 않게). 논문 출처 관찰은 캐시에 닿지 않는다.
읽기(나중 UX)는 둘: `loadAuthorObservations(저자 id들)`(valid_from 순) · `loadInstitutionRelations()`(날짜 포함·끝난 관계도 — 지워진 주어는 뺀다).
깊이 ≤ 2·순환 금지는 그대로 호출자 가드(§3.1)다.

### 16.2 v1 규칙 — 소속 읽기 잡 `affiliations`(§15.3에 보탠다)
- **판**: 첫 쪽 스탬프 파서 `parseArxivStamp`(printed-shape — 공백·줄바꿈·거꾸로 뽑힌 세로 스탬프·옛 번호 형식을 읽고, 분류·날짜 없는 자기
  인용 "arXiv:2603.06642v1."은 스탬프가 아니다). 읽기 기록은 읽은 쪽의 `version`("v1"·"v9"·null = 스탬프 없음)·`versionDate`를 싣는다(칸이
  없으면 판을 적기 전의 옛 기록 — 16.4 ①이 채운다). 스탬프 없는 논문은 오늘과 같다.
- **논문 당시 = v1 첫 쪽**: first_page가 v2 이후 판인 arXiv 논문은 `https://arxiv.org/pdf/<id>v1.pdf` 1쪽을 받아(arXiv 관문 하나 — 3초 ·
  같은 UA · `papers.first_page_v1`에 둔다) 읽고, 그 읽기가 읽기 원본·저자 행·링크가 된다. 기록에는 대신한 최신판 읽기의 출처(`later` —
  판·날짜·읽은 때)를 싣는다.
- **뒤 판 = 관찰**: 최신판 읽기에만 있는 논문 당시 이름(비교 키 preprocessAffiliation — 대소문자·구두점만 고르고 기관으로 접지 않는다)은 저자
  위치마다 affiliated_with 관찰(source paper_version · valid_from = 그 판의 날짜 · paper_version · 근거 = 인쇄 조각 + samePage), 두 읽기의 now_at 각주는
  source now_at(valid_from = 그 쪽 판의 날짜). 위치는 서재 저자 목록(S2 — 최신판 기준)이다. 건너뛰는 자리: 저자 목록이 다르다고 읽힌 읽기 ·
  v1이 그 저자를 적었는데 소속을 못 찾음(unassigned — 없었다고 말할 수 없다) · 정체성이 모호한 저자(identity_verdict ambiguous — 남의 사실이
  붙을 수 있다). 관찰은 적용 트랜잭션 안에서 논문마다 통째로 맞춘다(다시 읽으면 지난 관찰을 지운다 · 사람이 철회한 것은 되살리지 않는다).
- **최신판 읽기는 다시 묻지 않는다**: 이미 그 판에서 읽은 기록(11-15 시험값·잡 읽기 — 11-16 실DB 243편, 판은 16.4 ①이 적는다)은 그대로 쓰고 v1만 읽는다
  (호출 1). 안 읽은 논문은 최신판 → v1 순으로 읽는다(호출 2 — 단위·시간당 상한은 그대로 논문이라 그 편은 호출을 둘 쓴다). 대상 = 오늘의 대상 + "판이 v2 이후인 읽기 ∧
  arXiv id ∧ v1 실패 상한 전". 인입 앞단 제외·저자 목록 대조(바꿔 끼울 읽기가 그대로인지도)·읽기마다 씨앗 적용은 그대로다.
- **실패**: 그 판이 없다(404 같은 4xx)·추출 실패·짧은 쪽·다른 판 스탬프·v1 쪽의 답을 못 읽음 = v1 실패(읽기 기록 `v1Attempts` — LLM 시도와
  따로 센다) · 3회면 `note`를 남기고 최신판을 논문 당시로 둔다(더 받지 않는다). 망·시간 초과·429·5xx·PDF 아닌 응답은 세지 않는다(단위 억제 ·
  연속 2회면 남은 논문은 다음 회차). v1을 못 받은 안 읽은 논문은 최신판 읽기를 v1Attempts와 함께 논문 당시로 적용해 두고, 다음 회차가 v1만
  다시 해 본다.
- 요약 칸(summary.ts): v1로 읽음·v1 첫 쪽 받음·최신판 읽기 재사용·이후 소속 관찰·지금 소속 관찰·v1 실패·v1 포기·v1 받기 미룸.

### 16.3 쓰는 길 — 전부 relations.ts를 지난다
- 저자 검증기 apply(initial confirmed·refresh): 현 소속을 칸에 쓰지 않고 관찰을 적는다. 캐시는 모듈이 맞추고 원장 after는 맞춘 값을 싣는다.
  (→ 2026-11-16 사용자 승인: 옛 관찰의 근거는 정체성 사유이지 소속의 출처가 아니었다 — 11-16 실DB 서 있는 author_verify 90건 중 관찰 근거에 소속 이름과
  URL이 함께 있는 것 5, 원문 인용 0. 그래서 근거가 저자 검증뿐인 사실은 "이후 소속" 화면(`src/institutions/afterwards.ts`)의 한눈 줄·머리 꼬리와 기관
  페이지 "오기 전" 행·들어온 사람에 서지 않고, 논문 페이지 펼친 칸에만 "저자 확인만 · 줄에 세지 않음"으로 선다.)
  (→ 같은 날 사용자 승인 "추천대로 해줘" — 저자 스펙 §16: 소속 출처를 검증기 답의 칸으로 받는다. 답의 소속은 `{ name, url, quote, asOf }`(프롬프트 ap2)이고
  apply는 그 페이지를 받아 문장을 확인한 **뒤에만** `settleCurrentAffiliation`으로 적는다 — author_verify · valid_from = asOf(모자란 자리 01) 또는 검증한 날 ·
  근거 `{ url, quote, asOf, fetchedAt, revisionId, mode, match }`. 그때 출처 없는 옛 author_verify 관찰은 거두어 새 관찰로 대체하고, 확인하지 못한
  회차는 새 값을 적지 않고 출처 없는 옛 값만 거둔다(자기 id 철회 — 캐시가 비거나 사람·출처 있는 값으로 내려간다). 확인 못 한 소속은 인박스 저자 흐름의
  "지금 소속" 카드로 온다(사람이 출처를 넣으면 같은 확인 뒤 user 관찰). 옛 출처 없는 관찰 94건은 `scripts/request-affiliation-reverify.ts`가 갱신 요청으로
  다시 묻는다. "이후 소속" 화면이 출처 있는 author_verify 관찰을 한눈 줄에 세울지는 그 화면의 다음 손이다 — 읽기는 `observationAffiliationSource`.)
- 사람의 정체성 되돌리기(`POST /api/authors/[id]/identity-revert`): `revertAuthorAffiliation` — 그 원장 행이 세운 관찰을 철회하고 before 값을
  user 관찰로 세운다(값이 없으면 자기 id 철회). 배선은 API 쪽 파일의 다음 손이다(그때까지 그 API는 칸에 직접 쓴다).
- 새 기관: 기관 승격 apply는 `createInstitution`(행 + part_of·merged_into 관계, source llm · 근거 = 묶음 id·표기·사유). 별칭 재지정 API의 새
  기관(source user)과 별칭 되돌리기의 빈 기관 삭제(지우기 전 `deleteInstitutionRelations`)도 같은 함수를 부를 자리다(배선은 다음 손).
- **씨앗은 한 번**: `applySeedAliases`는 씨앗 기관을 slug가 없을 때만 넣고, 상위·흡수는 그 주어에 그 종류의 관계 행이 한 번도 없었고 캐시가
  비었거나 같을 때만 seed 관계로 적는다 — 있는 기관의 name·parent·merged를 다시 덮지 않는다. 날짜는 출처를 댈 수 있는 것만: Google Brain →
  Google DeepMind 2023-04-20(합병 발표일 — `SEED_RELATION_SINCE`), 나머지 null.

### 16.4 이행(한 번 — `scripts/backfill-entity-relations.ts`)
셈만이 기본(같은 트랜잭션을 되감는다) · `--apply` · 데몬 잠금(advisory 7101)·다른 앱 연결이 있으면 적용하지 않는다(§15.5와 같은 규율) · 한 트랜잭션:
① 판을 적기 전의 읽기 기록에 first_page 스탬프로 판 ② 지금의 parent_id·merged_into_id → 관계(씨앗과 같은 관계면 seed, 재지정 API가 만든
기관이면 user, 그 밖 llm — 승격 원장 행의 묶음 id·사유를 근거로) ③ 지금의 current_affiliation → 관찰(그 값을 세운 마지막 원장 행의 날짜·출처,
없으면 identity_checked_at) ④ 읽기 기록의 now_at 각주 → 관찰(더하기만). 다시 돌리면 아무것도 쓰지 않는다. v1 다시 읽기는 잡이 한다(이 스크립트는
arXiv·LLM을 부르지 않는다).
11-16 실DB 셈(읽기 전용 질의): 읽기 421 — v1 175·v2 132·v3 65·v4 18·v5 19·v6 3·v7 3·v9 1·v11 1·v13 1·스탬프 없음 3 → 잡의 v1 대상 243편 ·
기관 관계 38(seed 7 — Google Brain 흡수 포함, llm 31) · 현 소속 관찰 84(전부 검증기 원장 행이 세운 값 — author_verify) · now_at 관찰 7(5편).
순서: 테스트·tsc 뒤 커밋 → 데몬 내림 → 백업 → 0075 적용(표·nullable 칸 추가 — 옛 웹은 그대로 돈다) → 셈만 → 웹 내림 → `--apply` → 웹·데몬
올림 → 소속 읽기 회차가 v1 대상을 줄인다(논문당 호출 1 + v1 PDF 받기 1).

### 16.5 뒤 판 관찰의 근거 samePage — 함께 적힘의 재료(2026-11-16 저녁)
이동 한 규칙의 함께 적힘(§15.6 — 주 소속이 바뀐 때만 이동)은 뒤 판 첫 쪽에서 그 저자의 **주 소속**을 알아야 한다. 관찰의 근거는 다른 이름
하나(`{kind, unit, printed}`)뿐이었다 — v9의 "OpenAI"가 Amsterdam을 대신했는지 곁에 붙었는지 모른다.
- **쓰는 길**: 소속 읽기 잡의 새 뒤 판 관찰은 근거에 `samePage`(그 뒤 판 첫 쪽에 그 저자로 적힌 논문 당시 이름 전부 — printed-shape
  `paperTimeNamesByPosition` 순서라 첫 항목이 주 소속)를 싣는다(printed.ts `paperObservations`). 다시 읽을 때 서 있는 같은 관찰은 그대로 두되
  근거가 다르면 새 근거로 맞춘다(relations.ts `replacePaperObservations` refreshed). 칸의 뜻·읽기는 relations.ts 한 곳(`SAME_PAGE_KEY`·
  `observationSamePage`), 옛 관찰에 칸을 보태는 쓰기도 그 모듈(`extendObservationEvidence` — jsonb `||`, 서 있는 논문 출처 관찰만).
- **이행(한 번 — `scripts/backfill-observation-evidence.ts`)**: 잡은 최신판 읽기를 v1 읽기로 바꿔 끼우며 그 기관 목록을 버렸다(later는 판·날짜·
  읽은 때만). 0075 직전 백업 `storage/backups/2026-11-16-entity-relations/papers-printed.csv`의 `printed_affiliations`가 그 최신판 읽기 원본이고
  위치는 같은 백업 `paper-authors.csv`의 저자 목록을 가리킨다. 서 있는 paper_version 관찰마다 ① 백업에 읽기가 있고 ② 지금 기록의 `later`가 바로
  그 읽기(readAt·판)이며 ③ 지금 저자 목록이 백업 때와 같고 ④ 그 저자가 목록에 있고 ⑤ 그 위치의 이름에 관찰한 이름이 있으면(비교 키
  preprocessAffiliation) samePage를 채운다 — 아니면 건너뛰고 사유별로 센다. 이미 칸이 있으면 건드리지 않는다(다시 돌리면 쓰기 0). 셈만이 기본
  (같은 트랜잭션을 되감는다 — lock_timeout 10s · entity_relations share row exclusive), `--apply`는 §16.4와 같은 규율(데몬 잠금 7101·다른 앱 연결
  없음). 0075 뒤에 처음 읽힌 논문(백업에 읽기가 없다)은 채우지 못한다 — 그 관찰은 주 소속을 몰라 이동의 칸이 아니다(다음에 그 논문을 다시 읽으면
  잡이 채운다).
- 11-16 실DB 셈만(쓰기 0 — v1 바꿔 끼우기가 끝난 뒤: 읽기 418편 v1 · 스탬프 없음 3): 뒤 판 관찰 181(58편) — 채움 181(함께 적힘 54 · 주 소속 127,
  그 판에 새 기관이 앞에 적혔다) · 건너뜀 0. 데몬을 새 코드로 다시 띄우면 그 뒤의 관찰은 잡이 바로 채운다(이 스크립트는 옛 코드가 적은 관찰의 몫).

### 16.6 자리 한 벌 — "사람 · 기관 · 때"의 단위(`src/institutions/positions.ts`, 2026-11-16 밤 · UX 감사 방향 A의 데이터 층)
감사(`reports/institutions/2026-11-16-ux-audit/audit.md` §3·§4 — 사용자가 방향 A "자리 줄"을 골랐다): 같은 사실(Kingma의 Adam 뒤 자리)을 소비처
여덟이 저마다 세워 화면마다 열두 모양이었고, 확인한 날이 사건의 날처럼 쓰였고(해마다 2026년 칸 무리 31), 2020년 Google Brain 논문에 지금 이름이
붙었다. 원칙(§15와 같다): "사람 · 기관 · 때"는 positions.ts 한 곳이 세우고 소비처는 고르기만 한다. 화면 손질은 이 단위가 아니다(시안 승인 뒤).
- **칸**(§15.6 칸 원천 셋 — movement.ts에 있던 칸 빌더를 positions.ts로 옮겼다. 빌더는 한 벌이고 movement.ts가 같은 이름을 다시 내보낸다):
  논문 칸 = v1 첫 쪽(주 소속 `affiliations[0]` · 둘째부터는 **같은 쪽에 함께 적힌 기관** — 전엔 버렸다) · 날짜 = 논문 날짜(`paperDateFromMeta` — v1 읽기면
  그 판 날짜, 아니면 발행일 · 전엔 발행일만, 11-16 실DB에서 갈리는 논문 12편) · 개정판 칸(samePage 첫 이름) · 각주 칸 · 확인 칸(현 소속 캐시 —
  그 값을 적은 최신 author_verify|user 관찰, 근거 = 출처·관찰 id·사유·링크·소속 출처 url·quote·asOf). 확인은 저자마다 최신 하나다(값이 다른 옛 확인은
  사실이 아니다 — 전 "이후 소속"은 관찰을 전부 읽었다). 근거 samePage가 없는 옛 뒤 판 관찰은 칸이 아니다(§15.6과 같다 · 실DB 0건).
  칸마다 **그때 이름**(`thenId` — `thenInstitution`): 별칭 원장이 가리킨 기관 행에서 흡수 사슬을 따라가되, **날짜 있는 흡수**(merged_into
  valid_from — 씨앗 Google Brain · DeepMind → Google DeepMind 2023-04-20 둘, 11-18)가 칸 날짜보다 뒤면 거기서 멈춘다. 날짜 없는 흡수(같은 이름 중복 합치기
  31행 · 같은 팀 다른 표기)는 같은 기관의 다른 행이라 늘 푼다. instId·ownId는 전처럼 지금 기관(흡수 해소)이다.
- **자리**(run): 칸 열에서 같은 기관이 이어진 토막(`segmentCells` — movement.ts `movesWithRuns`가 같은 함수로 이동을 가른다). 단계 둘:
  institution(지금 그 기관 — 산하 기관 페이지의 단위) · family(계열 맨 위 — 사람 단위 화면의 단위). 담는 것: names(그때 이름 토막 — now = 흡수처·흡수
  날짜) · firstSeen·lastSeen(날짜 + 근거 종류 paper·version·footnote·check — 화면 말 논문·개정판·각주·확인) · coListedWith(같은 쪽에 그 저자로 함께
  적힌 다른 기관 — 옮김이 아니다) · evidence(논문 id·판·인쇄 조각·적힌 이름·확인 근거) · asOfOnly(칸이 전부 확인 — 시작 날짜가 없다) ·
  ambiguousPerson(검증기 판정 ambiguous ∨ 흔한 이름 합침 위험 = 검증 전 ∧ (서재에 같은 이름의 저자 행이 둘 이상 ∨ S2 id 없이 이름으로만 이어진 행)).
- **옮김**(transition): 이웃한 두 자리. 사이 = 출발의 lastSeen과 도착의 firstSeen(옮긴 날은 모른다). **해 = 도착 자리의 첫 칸이 인쇄 근거면 그
  해, 확인이면 null(해 모름)**(`transitionYear` — movement.ts `InstitutionMove.year`도 이것이다. 출처가 있는 확인도 as-of라 같다) · asOfOnly = 도착
  자리를 확인으로만 안다("확인으로만") · sameFamily(institution 단계에만 생긴다 — 사람 단위 화면은 family 단계를 읽어 같은 계열 옮김·자기 이동이
  없고, 산하 기관 페이지는 institution 단계를 읽는다) · coListed(`coListedBetween`).
- **사람 수**(`peopleAt` — 단계의 열쇠마다 서로 다른 저자): 논문에 적힘(인쇄 근거 — 주 소속·함께 적힘·개정판·각주, 확인뿐인 자리 제외) · 온 · 간(그
  단계 옮김) · 지금 확인(마지막 자리에 확인 칸 — 확인 뒤에 다른 기관 논문이 나왔으면 아니다 · 그 확인의 날짜). 저자는 서재 논문 행이 있는 행만이다(11-18 —
  논문 행이 빠진 팀·기관 이름 행에 남은 확인 칸이 사람으로 서지 않게 · 저자 스펙 §17.7).
- **논문 도우미**(`laterPositionsAt` · 로더 `loadPaperPositions`): 그 논문 저자마다 이 논문의 자리(atPaper)와 논문 날짜 뒤 다른 계열의 자리·함께 적힘
  (근거는 그 논문 뒤 것만). 다른 논문의 첫 쪽도 근거다 — 전 "이후 소속"은 관찰 표만 읽어 Kaiser 2021 첫 쪽·Kingma 2020 Google Brain을 보지 못했다
  (감사 §3-2). 따지지 않는 논문·같은 계열·첫 쪽 같은 이름(비교 키)·판정 ambiguous는 §16 "이후 소속" 규칙 그대로. 저자 검증뿐인 자리(verifiedOnly)는
  한눈 자리에 서지 않는다(11-16 결정 — 사람 확인 user는 선다 · 출처 있는 저자 검증을 세울지는 화면의 다음 손 — 근거 칸은 이미 싣는다).
- **기관 도우미**(`institutionBeforeOf` · 로더 `loadInstitutionBefore`): 저자가 그 뒤 이 기관(범위 — 산하를 둔 기관의 계열 전체 | 그 기관)에 자리·
  함께 적힘이 있는데 첫 쪽엔 그 계열이 없는 논문. 기본은 한눈 자리(논문 근거)이고, 저자 검증뿐인 자리는 사람마다 한 줄(그 전 서재 논문을 품는다 —
  한 확인이 여러 행을 세우지 않게).
- **소비처(옮김)**: movement.ts 이동(토막·해·함께 적힘을 positions에서 · `InstitutionMove.asOfOnly`) — 그래서 기관 페이지 유입·유출·기관 프로필
  프롬프트·/institutions 그래프·사람 보기 선도 같은 규칙 · afterwards.ts(뒤 기록 줄·오기 전 — 사실 = 뒤 자리의 근거 하나, 근거 종류 `first_page` ·
  기관은 그때 이름 · 펼친 칸 "Google Brain(2023년 4월부터 Google DeepMind)" — 날짜 없는 "지금"은 쓰지 않는다 · 저자 검증뿐인 사람 줄 `verifiedOnly`) ·
  entity-map/moves.ts(오간 사람 — family 단계 옮김 · 해마다 = 옮김의 해, 해 모름은 끝 칸 `none:` · 사이 해도 인쇄 근거만 · `MoveEnd.thenId` ·
  `MoveEntry.year/asOfOnly` · `MoveGroup.unknownYear`) · 스포트라이트 author_move(자리 책 · 확인 칸 없음). 화면 손질은 말 셋뿐이다: 사람 보기 해
  모름 칸 이름 "해 모름 · 확인으로만" · 머리 곁말 · 사람 줄의 그때 이름.
- **옮기지 않은 소비처**(다음 손 — 자리 줄 시안 승인 뒤 화면과 함께): 기관 페이지 ⑦ 서재 저자 표(author-counts.ts — 직접 링크 논문의 affiliations
  접기 · "→ 현재 X"는 캐시 문자열) · 저자 페이지 머리(최신 논문 첫 쪽·S2·LLM 값 나란히)와 서재 논문 행(그 논문 첫 소속) · 사람 보기 저자 렌즈 무리
  (hullGroup — 현 소속 캐시) · load.ts 이동 선의 근거 논문(첫 소속 맵을 따로 만든다) · 논문 허브 기관 칩(논문 단위 — 사람·때가 없다) · LLM 산문
  (entity_sections — 생성 때의 셈) · 기관 스냅샷(편수·저자 수).
- 11-16 실DB(읽기 전용 연결 — default_transaction_read_only on, 바꾸기 전·뒤 같은 셈): 오간 사람 옮김 93 — 해 모름 칸 0 → 24(전부 확인으로만) ·
  해마다 2026년 무리 31 → 9(해 모름 22무리 · 24명) · 사람 단위 자기 이동 0 · 유입·유출 OpenAI 6/13 그대로. Kingma = [University of Amsterdam
  2014-12-22 논문 ~ 2017-01-30 개정판 · OpenAI 함께 적힘 2017-01-30] → [Google Brain(2023-04-20부터 Google DeepMind) · 계열 Google · 2020-11-26 논문] ·
  옮김 해 2020. OpenAI 사람 넷(계열) = 논문에 적힘 103(저자 표 98 + 개정판 첫 쪽에만 적힌 5 — Kingma 함께 적힘 · 2021-07-14 판 4명 · 빠진 사람 0) ·
  온 6(확인으로만 2 — Shazeer·Lee) · 간 13 · 지금 확인 11(2026-09-20~10-05). OpenAI 오기 전(논문 근거) 1편 → 4편(Adam · Attention · GNMT ·
  Megatron-LM) · 저자 검증뿐 2명(Lee 3편 · Shazeer 7편 — 한 사람 한 줄). Adam 줄 "OpenAI · 2017년 1월 Kingma, …함께 · v9 첫 쪽" → "OpenAI 외 1곳 ·
  2017~2020년 Kingma 소속 · v9 첫 쪽, 다른 논문 첫 쪽". 그때 이름이 지금과 다른 자리 토막 24(전부 Google Brain). 동명이인 위험 표지 230/2,623
  (판정 ambiguous 1).

## §17 화면 — 자리 줄(방향 A · 2026-11-16 사용자 승인)

감사 `reports/institutions/2026-11-16-ux-audit/audit.md`(§2 페이지별 · §3 같은 사실 열두 꼴 · §5 레퍼런스 · §6 방향 A). 사용자 결정(11-16): 방향 A —
사실의 단위는 **사람의 한 자리(사람 · 기관 · 때)**, 재료는 §16.6 자리 한 벌뿐이다. 다만 "이름으로 · 오기 전 · 지금 확인 · 있었던" 같은 줄임말은
"사용자 입장에는 이해 못하거나 다르게 해석"한다 — 페이지 구성이 아니라 **말**이 문제다(사용자 11-16). 그래서 화면 말의 정본은 §17.1 용어집이고,
새 화면 말은 여기에 먼저 올린 뒤 쓴다.

### 17.1 용어집 — 화면 말(정본)

규칙
1. 라벨 하나만 떼어 읽어도 뜻이 선다 — 누가(저자·사람) · 무엇이(논문·소속) · 어느 기관과(이름 그대로 — "이곳 · 여기 · 이 기관" 금지) · 얼마(편·명)를
   라벨 안에 넣는다.
2. 때는 절대 날짜 + 무엇의 날짜(논문 · 개정판 · 각주 · 확인). 상대 시간어("나중에 · 그 뒤 · 이후 · 최근")는 쓰지 않는다 — 기준을 밝힌 "이 논문 뒤"만 된다.
3. 내부 분류어는 화면에 쓰지 않는다: 이름으로 · 있었던 · 근거 · 첫 쪽 · 바이라인 · 계열 · 직접 · 확인 기준 · 유입 · 유출 · 무리 · 쌍 · 궤적 · v1/v9 ·
   LLM · S2 · 정리됨 · 러너 · 잡. 예외는 출처 줄(§17.3) 안의 원문 인용과 판 링크 이름(`arXiv v9 ↗`)뿐이다.
4. 이름 옆 기호(†·*·✓)는 없다. 확실성은 낱말("확인")과 출처 줄이 진다 — 색으로 가르지 않는다.
5. 라벨이 길면 좁은 탭에 욱여넣지 않는다 — 한 문장짜리 항목을 세로로 쌓는 고르기 목록(460에서도 글이 잘리지 않게).
6. 과거 자리는 **그때 적힌 이름만** 쓴다 — 2017년 논문의 `Google Brain` · `DeepMind`. 그 기관이 그 뒤 다른 기관에 합쳐진 사실은 **블록마다 한 번**
   (논문 저자 블록 · 사람 카드 · 저자 소속 이력 · 기관 사람 표 · 지도 오간 사람 카드), **기관을 주어로** 절대 날짜와 함께 옅은 덧말 한 문장으로 쓴다 —
   `Google Brain과 DeepMind는 2023년 4월 Google DeepMind로 합쳐졌습니다.`(합쳐진 곳과 날마다 한 문장 · 그 블록에 그때 이름으로 선 기관만 · 날짜를
   모르면 날짜 없이). 사람 줄·칸에는 합쳐진 곳의 이름을 붙이지 않는다. **`지금은 X`는 쓰지 않는다** — 사람 줄에 붙으면 그 사람이 지금 X에 있다는
   말로 읽힌다(사용자 11-18: `Noam Shazeer · Google Brain, 지금은 Google DeepMind · → OpenAI 2026년 11월 확인`이 모순으로 읽혔다 — 기관이 합쳐진
   사실이 사람의 지금 자리로 읽혔다).

| 말(X = 기관 이름) | 뜻 | 자리 |
|---|---|---|
| X가 소속으로 적힌 논문 N편 | 논문(첫 판)에 X 또는 X 산하가 저자 소속으로 적혔다 | 기관 · 논문 목록 첫째 |
| 저자가 X로 오기 전에 쓴 논문 N편 | 그 논문엔 X가 없고, 저자가 그 논문 뒤의 다른 논문·개정판에 X 소속으로 적혔다(논문 출처만) | 기관 · 논문 목록 둘째 |
| 이 논문들에는 X가 소속으로 적혀 있지 않습니다. X 논문 수와 해마다 막대에는 세지 않습니다. | 둘째 목록의 설명(한 번) | 기관 |
| 논문에 X 소속으로 적힌 사람 N명 | 사람 표 기본 | 기관 · 사람 |
| 다른 기관에서 X로 온 사람 N명 · X에서 다른 기관으로 간 사람 N명 | 그 사람의 앞·뒤 자리가 다른 기관(산하는 같은 기관으로 접는다) | 기관 · 사람 |
| 지금 X에 있다고 확인된 사람 N명 | 마지막 자리가 X라고 출처 페이지의 문장으로 확인됐다(줄에 확인한 달) | 기관 · 사람 |
| X를 떠난 사람이 간 곳 · X로 오기 전에 있던 곳 | 흐름 요약(기관마다 사람 수) | 기관 · 사람 |
| X와 산하 기관 N곳이 소속으로 적힌 논문 M편 · X 자체가 소속으로 적힌 논문 K편 | 산하를 둔 기관의 범위 고르기 | 기관 |
| 팀 이름으로만 적힌 논문 | 저자마다 소속이 없고 팀 이름(Qwen Team)만 적힌 논문 | 논문 · 기관 |
| YYYY년엔 X에도 소속 | 같은 사람의 같은 쪽에 두 기관이 함께 적혔다(개정판 등) | 자리 줄 |
| YYYY년엔 X 소속 | 다른 논문에 X 소속으로 적혔다 | 자리 줄 |
| 지금 소속: X (YYYY년 M월 확인) · 지금 소속: 확인된 기록 없음 | 출처가 있는 마지막 확인 | 저자 머리 |
| X 소속으로 적힌 해 | 그 사람의 X 자리에서 논문·개정판·각주로 본 첫 해–마지막 해(재직 기간이 아니다 — 열 머리 도움말에 한 번) | 사람 표 열 |
| X에 오기 전 · X를 떠난 뒤 | 그 사람의 바로 앞·뒤 자리(그때 이름 · 해 또는 확인 달) | 사람 표 열 |
| (누르는 곳) 길 · 해 사슬 · 적힌 해 | 줄의 때 부분 — 점선 밑줄 · 누르는 높이 44. 누르면 그 사람의 사람 카드(논문 저자 줄 · 기관 사람 표 · 지도 카드) 또는 그 자리에서 펴는 출처(저자 소속 이력 · 저자 머리) — §17.3. 옛 줄 끝 `출처 ▾` 알약은 걷었다(사용자 11-18 — B 사람 미리보기를 골랐다) | 자리 줄 |
| 옮긴 해별로 · 어디서 어디로 | 오간 사람 보기 전환 | 지도 |
| 옮긴 해를 모름 — 지금 소속 확인만 있음 | 도착 자리를 확인으로만 아는 옮김 | 지도 · 해별 끝 칸 |
| 확인 전 | 신원 판정 전("미검증 · 확인 전"을 하나로) | 저자 · 지도 |
| 다른 표기: X (논문 N편) | 같은 사람의 다른 이름 표기와 그 이름으로 적힌 서재 논문 수(논문 행에서 본 적 없는 표기는 이름만 — 저자 스펙 §17) | 저자 머리 |
| 이 두 저자는 같은 사람인가? | 저자 행 둘이 같은 사람일 수 있다는 인박스 카드(증거가 약해 자동으로 합치지 않은 쌍) | 인박스 |
| 사람에게 묻지 않고 둔 것 — 저자 30명 이상인 논문(팀 보고서)을 빼면 서재 논문이 3편이 안 되는 저자(두 저자는 합쳐서): 신원 확인 N명 · 지금 소속 확인 N명 · 같은 사람인지 확인 N건 | 인박스 저자 흐름의 세 카드로 올리지 않은 판단 대기의 수(2026-11-24 — 사람에게 물을 만한 저자는 팀 보고서를 뺀 서재 논문 3편 이상, 같은 사람 후보는 두 저자를 합쳐서 · 저자 스펙 §16.7). 지워지지 않았다는 것을 보이는 한 줄 — 링크 없음 · 다 0이면 없음 | /status 대기열 |
| …여기로 온다 — 저자 30명 이상인 논문(팀 보고서)을 빼고 서재 논문이 3편 이상인 저자만(두 저자는 합쳐서 · 나머지는 운영 상태에 수만 적는다) | 인박스 저자 흐름이 비었을 때 설명의 꼬리(같은 잣대) | 인박스 |
| 확인하지 못한 까닭 — 검증기가 낸 문장에 기관 이름이 없음 · 검증기가 낸 문장이 기관 이름뿐 — 그 사람이 그곳에 있다는 말이 없음 · 검증기가 그 페이지의 문장을 내지 않음 · 검증기가 출처 주소를 내지 않음 · 검증기가 낸 주소는 출처가 될 수 없음(https 공개 주소가 아니거나 Semantic Scholar 프로필) · 검증기가 기관 이름을 내지 않음 · 검증기가 낸 기관 이름이 너무 김(200자 넘음) · 검증기가 낸 문장이 너무 김(1,000자 넘음) | 지금 소속 카드의 까닭 — 검증기의 제안이 규칙에 걸렸다(페이지는 받지 않았다 · 2026-11-24). 그 제안은 "검증기가 찾은 곳"에 있는 칸만 보이고(문장이 없으면 따옴표 칸 없음 · 주소가 없으면 링크 없음) 출처 넣기 세 칸을 미리 채운다. 그 기관의 다른 이름(기관 표기 원장 — `SSI` = Safe Superintelligence Inc.)은 기관 이름으로 친다 | 인박스 |
| 지금 소속만 다시 찾음 | 검증기가 지금 소속만 묻는 짧은 호출을 한 회차(저자 스펙 §16.6 — 다시 찾기 요청 · 마지막 확인 30일 뒤) — 저자 신원 확인 기록 행의 사유 | 저자 관리 |
| 지금 소속을 출처로 확인하지 못한 저자의 다시 찾기(다시 찾기 요청 · 마지막 확인 30일 뒤 — 지금 소속만 묻는 짧은 호출) | "저자 검증 대기" 칸 도움말에 보탠 대상 | /status 대기열 |

**1단계 구현에서 더한 말(2026-11-16 — 논문·기관 페이지 · 문자열 정본은 `src/institutions/position-words.ts`)**

| 말(X = 기관 이름) | 뜻 | 자리 |
|---|---|---|
| X · `X (YYYY년)` 표 칸 | 규칙 6 — 그때 이름만(옛 `X, 지금은 Y` 꼴은 걷었다 · 사용자 11-18). 기관 칸이 여럿(같은 쪽에 함께 적힘)이면 이름만 잇는다. 합쳐진 사실은 블록 끝 덧말 한 번(아래 출처 보이기 표). 표 칸이 좁으면 이름이 먼저 말줄임되고 `(2017년)`은 남는다 | 자리 줄 · 사람 표 |
| 소속이 적혀 있지 않음 · 소속이 적혀 있지 않은 저자 N명 | 읽은 논문인데 그 저자 이름 옆에 소속이 없다(줄 · 요약 첫 줄 끝) | 논문 |
| YYYY년 M월 확인으로는 X 소속 | 다른 때 소속이 사람 확인(출처 있는 확인)으로만 알려진 자리(저자 검증뿐인 자리는 서지 않는다) | 자리 줄 |
| 저자 N명 모두 보기 ▾ · 저자 N명 접기 | 7명 이상 논문의 줄 펼침 | 논문 |
| 논문에는 팀 이름 X만 적힘(저자 수 없이) | 저자 목록에 사람이 하나도 없는 팀 이름 논문의 요약 — Semantic Scholar가 저자로 실은 팀·기관 이름("Qwen Team")은 저자가 아니다(저자 스펙 §17.7 · 2026-11-18). 사람이 있으면 그대로 `저자 N명 · 논문에는 팀 이름 X만 적힘` | 논문 |
| 논문에는 팀 이름 X도 적힘 · 논문에 저자 표시 없이 적힌 기관: X · 논문에 적힌 기관: X | 저자마다 소속도 있는데 팀 이름이 따로 적힘 · 팀 이름 아닌 기관이 저자 표시 없이 적힘 · 저자 목록이 어긋나 누구 소속인지 짝짓지 않은 기관 | 논문 |
| 논문에 적힌 저자가 서재의 저자 목록과 달라 저자마다 소속을 붙이지 않음(· Semantic Scholar에서 저자 목록을 다시 받는 중) | 첫 판 저자와 서재 저자 목록이 다르다(옛 "첫 쪽 저자가 … S2를 다시 받는 중") | 논문 |
| 논문에 저자 소속이 적혀 있지 않음 · 논문에 적힌 소속을 아직 읽지 않음 · 논문에 적힌 소속을 읽지 못함 · 논문 본문을 받지 못해 소속을 읽지 않음 · 저자 목록이 바뀌어 논문에 적힌 소속을 다시 읽는 중 | 소속을 하나도 보일 수 없는 까닭(옛 기준 줄 "첫 쪽 …") | 논문 |
| YYYY년 M월 판에 적힌 소속 · YYYY년 M월 논문에 적힌 소속 · 개정판에 적힌 소속 · 판 각주 | 이 논문 자신의 판(판 날짜를 아는 읽기면 "판", 발행일이면 "논문") · 그 뒤 판 · 그 판의 각주. 메일·팀·연구한 곳·방문은 "적힌 메일 주소(도메인만) · 팀 이름 · 연구한 곳 · 방문한 곳" | 출처 줄 |
| YYYY년 M월 논문 「제목」에 적힌 소속 · 「제목」의 개정판에 적힌 소속 · 「제목」의 각주 | 다른 논문의 근거(제목은 그 논문 링크) | 출처 줄 |
| YYYY년 M월 확인 — host의 문장 "…" `↗` · 페이지에 적힌 날짜 YYYY년 M월 · YYYY년 M월 확인 — 출처 페이지 기록 없음 | §17.3의 꼴 그대로(저자 스펙 §16 — url·quote · `↗` 링크의 이름은 "host 열기"). **보이는 "YYYY년 M월 확인"은 우리가 확인한 달**(그 페이지를 받은 날 fetchedAt, 없으면 관찰을 적은 날 — 코디네이터 11-18: 페이지가 밝힌 날 asOf를 쓰면 그때 확인한 것처럼 읽힌다) · 페이지가 밝힌 날은 덧말 "페이지에 적힌 날짜"로만 · 칸의 자리·순서는 valid_from 그대로 · 출처 문장이 없는 옛 확인(11-16엔 서 있는 저자 검증 94건 전부, 11-18엔 0건) | 출처 줄 · 사람 표 |
| Semantic Scholar 프로필(날짜 없음) — "…" | 저자 프로필 소속 값(저자 머리 지금 소속의 출처에만) | 출처 줄 |
| 외 N건 | 사람 카드 한 줄의 근거가 둘 이상일 때(가장 늦은 근거 한 줄 + 나머지 수) · 저자 소속 이력 펼친 칸의 항목이 넘칠 때 | 출처 줄 |
| 지도에서 X 보기 → | §17.4·§17.5의 "지도에서 이 기관 보기 →"를 규칙 1(이름 그대로)에 맞춘 꼴. 2026-11-18부터 지도가 그 기관을 골라 둔다(`ent=<slug>` — 지도가 slug를 받는다 · 산하로 접힌 기관은 목록까지) | 기관 머리 |
| ← 기관 목록 · X 산하 · 산하 기관 N곳 · 서재 논문 N편 · 논문에 적힌 사람 N명 · 2017–2025 · `홈페이지 ↗`(같은 종류가 둘이면 `연구(host) ↗`) | 기관 머리(수는 아래 블록과 같은 셈 — 서재 논문 = 첫째 목록, 사람 = 사람 표 기본 고르기, 해 = 첫째 목록의 해) | 기관 |
| N편 모두 팀 이름으로만 적힘 | 기관 논문이 전부 팀 이름으로만 적혀 저자마다 소속이 없다("논문에 적힌 사람 0명"이 뜻을 거꾸로 전하지 않게) | 기관 머리 |
| 아직 소개가 없습니다 — 서재 논문이 N편 이상이면 자동으로 씁니다. · 아직 자동으로 쓴 소개가 없습니다. | 소개 칸이 빈 까닭 — 문턱 미만이면 앞의 말, 넘었으면 뒤의 말(문턱을 넘었는데 "N편 이상이면 씁니다"는 거짓 — 11-27 실측 기관 12곳). 저자는 신원 판정(모호 · 바로잡음)을 먼저 본다. 옛 "소개 두 줄 · 더 보기 · 접기"는 걷었다(§17.9) | 기관 · 저자 |
| 소개 | 머리 끝 한 칸의 이름(§17.9). 옛 둘째 칸 `내 서재에서`와 그 아래 때 줄(`YYYY년 M월 D일 서재 기준 · 그 뒤 서재 논문 N편 더 — 다음 자동 처리에서 다시 씁니다` · `사람이 고친 글 — 자동으로 다시 쓰지 않습니다`)은 2026-12-06 멈춤 — 호출 종류 설계 §4로 머리에서 내렸다(저장된 글은 관리 안 절 보기에 남는다 — 설계 §4.4) | 기관 · 저자 |
| 해마다 X가 소속으로 적힌 논문 · N편 · 그 밖의 영역 | 해마다 막대 제목 · 막대 끝 수 · 어느 앵커에도 들지 않은 조각(범례 글) | 기관 |
| X가 소속으로 적힌 서재 논문이 없습니다. · 사람 셋 + 외 N명 · 논문에 저자 소속이 없어 서재에 적어 둔 기관으로 묶음 · 사람 셋 + 외 N명 · X는 저자 표시 없이 적힘 | 빈 목록 · 논문 단위 기관 값으로 묶인 행과 팀 이름 아닌 기관이 저자 표시 없이 적힌 행도 사람을 보이고 묶인 까닭을 덧말로(코디네이터 11-18) | 기관 · 논문 목록 |
| YYYY년 논문부터 X 소속으로 적힘 · YYYY년 개정판(각주)에 X가 함께 적힘 · YYYY년 개정판부터 X 소속으로 적힘 | 둘째 목록 행 둘째 줄(§17.4 예의 일반형 — 근거 종류 논문·개정판·각주) | 기관 · 논문 목록 |
| X 소속으로 적힌 해는 논문·개정판·각주에 X 소속으로 적힌 첫 해와 마지막 해입니다. 일한 기간이 아닙니다. | 열 머리 도움말(한 번) | 기관 · 사람 |
| 2017–2022 · 7편 · 2026년 11월 확인 | 사람 표 "X 소속으로 적힌 해" 칸 — 적힌 해 · X 소속으로 적힌 논문 수(같은 논문의 판·각주는 한 편) · (지금 확인된 사람이면) 우리가 확인한 달. 표 순서 = 편수 많은 순 → 마지막 해 → 이름(코디네이터 11-18). 이 칸만 덩이 사이에서 두 줄로 접힌다(44 행 높이 안) — 확인 달을 말줄임으로 지우지 않는다. 기관 칸은 §17.2대로 한 줄 말줄임 | 기관 · 사람 |
| N명 모두 보기 ▾ · N명 접기 · N편 모두 보기 ▾ · N편 접기 | 사람 표는 앞 15명, 논문 목록은 앞 20편 뒤로 접는다(고르기마다 그 고르기의 수) | 기관 |
| 해당하는 사람이 없습니다. · X가 소속으로 적힌 논문 (중) N편은 (모두) 팀 이름으로만 적혀 저자마다 소속이 없으므로, 그 저자들은 이 표에 없습니다. | 빈 고르기 · 팀 이름 논문의 저자가 표에 없는 까닭 | 기관 · 사람 |
| A 2017 → X 2021 → B (2026년 9월 확인) | 좁은 칸(460)의 사람 표 둘째 줄 — 열 머리 대신 화살과 기관 이름. 화살 뒤의 확인 달은 괄호 안(옮긴 달로 읽히지 않게 — 사용자 11-18) | 기관 · 사람 |
| 산하 기관 N곳 · 기관 · 서재 논문 · X와 산하 기관이 소속으로 적힌 논문 M편은 X 자체 K편과 산하 기관 논문을 합친 수입니다 — 두 곳에 함께 적힌 논문은 한 번 셉니다. | 산하 기관 표 | 기관 |
| `X와 산하 기관 N곳` \| `X만` · X와 산하 기관이 소속으로 적힌 논문 M편 · X가 소속으로 적힌 논문 K편 · 저자가 X와 산하 기관으로 오기 전에 쓴 논문 · 해마다 X와 산하 기관이 소속으로 적힌 논문 | 범위 고르기(코디네이터 11-18 — 위 표의 "X와 산하 기관 N곳이 소속으로 적힌 논문 M편 · X 자체가 소속으로 적힌 논문 K편" 세로 고르기가 논문 고르기와 겹쳐 보여 머리 줄의 작은 전환으로 바꿨다). 논문 고르기 라벨·둘째 목록·막대 제목·사람 표 아래 팀 이름 덧말(수를 첫째 목록에서 센다 — "X와 산하 기관이 소속으로 적힌 논문 중 6편은…")이 범위를 따른다. 사람 고르기는 X 그대로(산하는 같은 기관으로 접는다) | 기관 머리 · 논문 |
| 관리 · 프로필 갱신 · 표기 · 소개 고치기 · 이력 · 자동 갱신 · 내 서재에서 | 관리 접힘과 그 절(절 이름: 옛 "서재에서의 궤적" → "서재 논문 요약"(11-16) → "내 서재에서"(11-27 — 머리 끝 칸 이름과 같았다 · 2026-12-06 멈춤 — 호출 종류 설계 §4: 머리 칸은 내렸고 이 이름은 관리 안 절 보기의 저장된 글을 가리킨다) · 옛 "자동으로 쓴 소개 전문"(11-27 — 소개 본문은 머리 끝 칸이 보이고 관리는 고치기·이력과 저장된 내 서재에서 글만) · 출처 "LLM 갱신" → "자동 갱신") | 기관 · 저자 관리 |
| 자동 처리가 지금 하던 1건을 마치는 대로 처리합니다 · 자동 처리 화면 · 자동 처리에 쓰는 언어 모델의 사용 한도로 멈춰 있습니다 | 관리 안 프로필 갱신의 쉬운 말(러너·잡·LLM 대신 — 저자 페이지는 2단계) | 기관 관리 |
| 저자 표시 없이 적힌 기관 · (자동 판정 · 사용자 · 규칙) | 표기 표의 층 이름(옛 "첫 쪽 바이라인") · 원장 행을 남긴 쪽(원장 값 llm·user·rule을 그대로 내지 않는다) | 기관 관리 · 인박스 |
| Semantic Scholar 초록(원문 요약) · 참고문헌(Semantic Scholar) · 서지는 arXiv에서(Semantic Scholar에 없음) · 서지 미확인(Semantic Scholar·arXiv에 없음) | 논문 페이지의 출처 이름(옛 "S2 초록" · "참고문헌(S2)" · "arXiv 서지(S2 미색인)" · "서지 미확인(S2·arXiv 없음)") | 논문 |
| YYYY년 M월 D일 서재에 들임 · … PDF로 / arXiv 번호로 / 인용 빈틈에서 / 추천에서 / (앱·Code·웹) 대화에서 서재에 들임 | 메타 줄의 들임 줄 — 서재에 들어온 날과 길(옛 입장 배지 "시드(09-20)" · "PDF 업로드(10-19)" — 내부 말 · 해 없는 날짜, 코디네이터 11-18). 처음 목록(시드)과 모르는 길은 길을 말하지 않는다 | 논문 메타 줄 |
| 학회 연결 | 학회 정본이 없는 논문의 연결 손잡이(옛 "정본 연결" — 감사 §2-1) | 논문 메타 줄 |
| 더 보기 · 접기(왜 보는가) | 왜 보는가는 두 줄까지(고치기는 그대로) | 논문 머리 |
| 태스크 고치기 · 주 태스크 X — Papers with Code에서 가져옴 · 주 태스크 X — 정리 노트를 보고 자동으로 고름 | 읽는 머리에서 관리를 걷는다(코디네이터 11-18): 주 태스크를 정한 길(옛 칩 옆 배지 "CWC" · "자동 · 노트 근거")·바꾸기·자동 링크 빼기를 작은 접힘 하나에(기본 닫힘 · 칩은 그대로) | 논문 머리 |

**2단계 구현에서 더한 말(2026-11-18 — 저자 페이지 · /institutions · 지도 오간 사람 · 문자열 정본은 `src/institutions/position-words.ts`)**

| 말(X = 기관 이름 · P = 사람 이름) | 뜻 | 자리 |
|---|---|---|
| ← 저자 목록 · 지도에서 P 보기 → | 저자 머리 위 줄(기관의 `← 기관 목록` · `지도에서 X 보기 →`와 같은 꼴). 지도는 사람 보기 저자 렌즈를 열고 그 사람을 골라 둔다(지도에 없는 사람이면 렌즈까지) | 저자 머리 |
| Semantic Scholar 프로필 ↗ | 밖 링크(옛 "S2 프로필 ↗" · "서재에서 검색"은 걷었다) | 저자 머리 |
| 지금 소속의 출처: 확인 항목 · `YYYY년 M월 논문 「제목」에 적힌 소속 — "X"`(가장 늦은 서재 논문) · `Semantic Scholar 프로필(날짜 없음) — "…"` | 옛 세 출처 줄 "소속 LLM: · S2 프로필: · 논문 첫 쪽:"은 머리에서 걷고 출처로만(§17.3 출처 줄 꼴). 괄호 확인 달 `(YYYY년 M월 확인)`(확인이 없으면 `지금 소속: 확인된 기록 없음` 한 문장)이 누르는 곳 — 그 줄 바로 아래 펴진다(소속 이력과 같은 펼침 · 옛 `출처 ▾` 대신). "지금 소속: X"는 마지막 자리가 X이고 그 안에 확인이 있을 때만 — 기관 페이지 `지금 X에 있다고 확인된 사람`과 같은 셈 | 저자 머리 |
| 소속 이력 · `해는 P가 논문·개정판·각주에 그 기관 소속으로 적힌 첫 해와 마지막 해입니다. 일한 기간이 아닙니다.` · `P의 논문에 적힌 소속이 아직 없습니다.` | 저자 소속 이력 블록 제목 · 도움말(한 번) · 빈 블록. 줄은 §17.2 저자 꼴(`University of Amsterdam · 2014–2017 · 2017년엔 OpenAI에도 소속` · `Anthropic · 2022–2023 · 2026년 11월 확인`). 한 회사(계열 맨 위) 안에서 그때 이름이 둘 이상이면 회사 이름 한 줄 아래로 묶는다(LinkedIn Experience). 기관 이름 뒤(해 · 함께 적힌 기관)가 누르는 곳 — 그 줄 바로 아래 그 자리의 출처 줄이 펴진다(사람 카드는 이 페이지와 겹쳐 쓰지 않는다 · 한 번에 하나 · Enter·Space로 열고 Esc로 닫는다). 합쳐진 기관은 블록 끝 덧말 한 번 | 저자 |
| 그때 X · 1저자 · N번째 저자 · 단독 저자 · P와 · P 외 N명과 · `서재에 P의 논문이 아직 없습니다.` | 서재 논문 행 둘째 줄(그 논문에 그 저자로 적힌 그때 이름 · 저자 자리 · 함께 쓴 사람 하나 + 수 — 공저자 칩 벽 대신). 옛 "말미"는 2저자 동등 기여(Adam)도 말미로 읽혀 걷었다 | 저자 · 서재 논문 |
| 대표 논문 · `Semantic Scholar 기준 · YYYY년 M월 D일에 받음 · 논문 N편 · 인용 N회 · h-index N` · `Semantic Scholar에서 인용이 많은 논문 N편` \| `YYYY–YYYY년에 나온 논문 N편` · 인용 N회 · 서재에 있음 · `Semantic Scholar 논문 목록을 아직 받지 않았습니다.` · `Semantic Scholar 목록이 1,000편에서 잘려 빠진 논문이 있을 수 있습니다.` · `Semantic Scholar 지표를 다시 받는 중` | 옛 "서재 밖 논문" 두 표(서재에 있는 논문이 섞여 이름과 반대였다)를 한 블록 · 세로 고르기 둘로. 서재에 있는 논문은 제목이 서재 논문 페이지로 가고 `서재에 있음`을 단다. 옛 머리 지표(h · 논문 · 인용 · 수확 시각)는 이 블록 머리로 | 저자 |
| 신원 확인 기록 N건 · 합친 저자 · `P (논문 N편) — YYYY년 M월 D일 자동으로 합침` \| `… 인박스에서 합침` · 합친 것 되돌리기 | 저자 `▸ 관리`(프로필 갱신 · 신원 확인 기록 · 합친 저자 · 자동으로 쓴 소개 전문). 되돌리기는 인박스 카드와 같은 길(POST /api/authors/merge undo_merge) | 저자 관리 |
| YYYY년 M월 D일 | 수정 이력 행의 날짜(옛 상대 시각 "29일 전" + "MM-DD HH:mm" — 규칙 2)와 절 인라인 출처(`2026년 9월 21일 자동 갱신` · 옛 해 없는 "09-21") · 저자 신원 확인 기록 행. 같은 부품이 그리는 모든 페이지(개념·분야·벤치마크·저자·기관) | 수정 이력 · 절 출처 |
| `서재 논문에 소속으로 적힌 기관 N곳 — 앵커로 거르고 열 머리로 정렬할 수 있습니다.` · 산하 N곳 · 열 머리 서재 논문 · 연도 · 사람 | /institutions 부제(옛 "표기 원장으로 접어 세운 · 흡수된") · 목록 행(이름 · `X 산하`/`산하 N곳` · 서재 논문 N편 · 해 · 사람 N명 — 사람 수는 기관 페이지 머리 "논문에 적힌 사람 N명"과 같은 셈). 운영 표지(갱신 요청됨 · 프로필 없음 · 3회 실패)는 관리로 · 레일 요약 타일 `산하 기관` · `오간 사람 →`(옛 "서재 기관 · 편수 0 · 상위 있음") | /institutions |
| 기관 사이를 오간 사람 · `논문에 적힌 소속이 다른 기관으로 바뀐 사람입니다. 산하 기관 사이를 오간 것은 세지 않습니다.` · 어디서 어디로 N가지 모두 보기 ▾ · 어디서 어디로 N가지 접기 | /institutions 오간 사람 절(지도와 같은 묶음 행 · 산하 접기만 — 옛 "상위로 접기" 토글과 노드-링크 그림은 걷었다). 앞 8줄 뒤로 접는다 — 수는 줄(어디서 어디로 한 가지 = 묶음 행 하나)의 수(사람 수로 세면 행마다 이름 셋뿐이라 "모두"가 거짓이 된다) | /institutions |
| 서재 논문이 없는 기관 N곳 · 프로필 갱신을 기다리는 기관 · 자동 처리 3회 실패한 기관 · 프로필이 없는 기관 N곳 · 기관으로 묶이지 않은 표기 N건 | /institutions `▸ 관리`(옛 "서재 편수 0인 기관" · 목록 행 운영 배지 · "미귀속 표기") | /institutions 관리 |
| A → B · N명 · YYYY–YYYY년 / 사람 셋 외 N명 · 옮긴 해를 모름 N명 | 오간 사람 묶음 행 한 꼴(지도 두 보기 · /institutions). 해는 옮긴 해(새 기관 소속으로 논문에 처음 적힌 해)의 범위 — 옛 "사이 해"는 출발 쪽 해까지 넣었다. 해별 보기에서는 칸 이름이 해를 말하므로 행이 해를 되풀이하지 않는다 | 지도 · /institutions |
| YYYY년에 옮긴 사람 N명 · `옮긴 해는 새 기관 소속으로 논문에 처음 적힌 해입니다. 지금 소속 확인으로만 아는 사람은 해를 모릅니다.` | 해별 보기 칸 이름 · 도움말(한 번) — 끝 칸은 `옮긴 해를 모름 — 지금 소속 확인만 있음 · N명` | 지도 |
| `논문에 적힌 소속이 다른 기관으로 바뀐 사람 · 고르면 지도에 두 기관의 별자리와 사람마다 선` · X를 오간 사람만 · 모두 보기 · 고른 기관을 오간 사람이 없습니다 · 논문에 적힌 소속이 바뀐 사람이 아직 없습니다 | 오간 사람 목록 머리 곁말 · 기관 거르기(옛 "X 쪽 무리만") · 빈 목록(옛 "첫 쪽 주 소속이 바뀐 사람이 없다") | 지도 |
| 두 기관이 함께 적힌 사람 — 옮긴 것으로 세지 않음 · `개정판에 원래 소속과 다른 기관이 함께 적힌 사람 · 누르면 지도에서 그 논문 별` | 함께 적힘 절(옛 "함께 적힘 · 옮김으로 세지 않음" · "뒤 판 첫 쪽이 주 소속은 그대로 두고…"). 행은 논문 꼴 자리 줄과 같은 말(`University of Amsterdam · 2017년엔 OpenAI에도 소속`) | 지도 |
| [A] → [B] · `해는 A 소속으로 적힌 해 → B 소속으로 적힌 해(지금 소속 확인으로만 아는 사람은 확인한 달)입니다. 옮긴 날은 논문으로는 알 수 없습니다.` · 저자 페이지 · 지도에 P의 선만 · 모든 사람 보기 | 고른 카드 — 제목의 두 기관 링크 한 번 · 도움말 한 번 · 사람마다 §17.2 지도 카드 꼴(`Amanda Askell` / `2020–2022 → 2022–2023` + 줄 끝 작은 글 링크 `저자 페이지` · 이름 = 지도에서 그 사람의 선만 · 해 사슬을 누르면 사람 카드 — 옛 `출처 ▾`는 걷었다). 사람 줄의 해 앞 기관 이름은 그 자리의 그때 이름이 제목 이름과 다를 때만(`2014–2017 → Google Brain 2020`). 옛 사람마다 `저자 페이지 → OpenAI → Anthropic →` · `OpenAI에서 Anthropic으로` · 출발·도착 근거 줄은 걷었다(근거는 사람 카드) | 지도 카드 |
| 지도 — A 논문 별자리와 B 논문 별자리 · 사람마다 휜 선(가운데 화살이 B 쪽) · B 소속 서재 논문이 없는 사람은 A 별에 짧은 화살 | 카드 끝 하늘 범례 한 줄(옛 "출발 쪽 별자리와 도착 쪽 별자리 …") | 지도 카드 |

**출처 보이기 — B 사람 미리보기(2026-11-18 사용자 결정 · 문자열 정본은 `src/institutions/position-words.ts` · 레퍼런스
`reports/institutions/2026-11-18-source-display/sources.md`)**. 사용자 물음 "출처를 경험을 깨지 않게 보여줄 수 있는 UX 방법"에 세 시안(`?src=words|card|notes` —
A 말 속 출처 · B 사람 미리보기 · C 각주)을 세웠고 사용자가 **B**를 골랐다: 줄은 짧게 두고(길 하나), 길을 누르면 그 사람의 소속 이력과 줄마다의 출처가 카드로
뜬다(화면 599 이하면 아래 시트). A·C의 말과 시안 전환 막대, 줄 끝 `출처 ▾` 알약은 걷었다(§17.6). 출처(페이지 주소 · 문장)가 있는 지금 소속 확인은 그 저자의
**마지막 자리**로 선다(§16.6 "저자 검증뿐인 자리는 한눈 자리에 서지 않는다"를 길에서는 푼다 — 출처 없는 확인은 길 · 카드 · 요약 어디에도 서지 않는다).

| 말(X = 기관 이름 · P = 사람 이름) | 뜻 | 자리 |
|---|---|---|
| → X YYYY · → X YYYY(함께 적힘) · → X (YYYY년 M월 확인) · → X YYYY (YYYY년 M월 확인) · (YYYY년 M월 확인) · 외 N곳 | **길** — 이 논문 뒤 다른 계열 자리를 처음 적힌 해(인쇄 근거)와 확인 달로 짧게(앞에서 셋 · 지금 소속 점은 늘 남긴다 · 같은 계열의 확인은 그 자리에 붙인다 · 함께 적힘은 옮김이 아니라고 낱말로). **확인 달은 괄호 안** — 우리가 확인한 달이지 옮긴 달이 아니다(사용자 11-18: `→ OpenAI 2026년 11월 확인`은 2026년 11월에 옮긴 것처럼 읽혔다). 이 논문의 그때 소속과 같은 계열의 확인은 이름 없이 `(YYYY년 M월 확인)`만 그때 소속 바로 뒤에. 길 전체가 누르는 곳(점선 밑줄 · 누르는 높이 44) — 누르면 사람 카드. 이름은 그대로 저자 페이지 링크 | 논문 저자 줄 |
| 지금 소속이 확인된 저자 N명 — X N명 · … (YYYY년 M월 확인) | 7명 이상 요약의 셋째 줄(길의 지금 소속 점과 같은 셈). 확인한 달이 여럿이면 `2026년 9–11월 확인` · 해가 다르면 `2025년 10월–2026년 11월 확인` | 논문 요약 |
| P의 소속 이력 · 닫기 · 저자 페이지 · 외 N건 | **사람 카드**(칸이 넓으면 누른 곳 아래 작은 칸 · 화면 599 이하면 아래 시트 · 한 번에 하나 · Esc·바깥 누름·닫기로 닫힘) — 저자 소속 이력과 같은 줄(§17.2 저자 꼴) + 줄마다 가장 늦은 근거 한 줄(§17.3 출처 줄 · 나머지는 `외 N건`) + 덧말(함께 적힘 · 동명이인 의심) + 합쳐진 기관 덧말 한 번 + 도움말 `historyHelp` + 작은 글 링크 `저자 페이지`. 카드는 한 부품이 논문 저자 줄 · 기관 사람 표 · 지도 오간 사람 카드에서 같게 뜬다 | 논문 · 기관 · 지도 |
| A와 B는 YYYY년 M월 C로 합쳐졌습니다. · A는 YYYY년 M월 C로 합쳐졌습니다. · A, B와 D는 … | **합쳐진 기관 덧말**(규칙 6) — 블록마다 한 번 · 블록 끝 옅은 글 · 기관이 주어 · 합쳐진 곳과 날마다 한 문장(그 블록에 그때 이름으로 선 기관만 · 조사는 lib/ko-particle.ts) · 날짜를 모르면 날짜 없이. 옛 출처 칸 덧말 `Google Brain은 2023년 4월 Google DeepMind로 합쳐짐`과 줄마다의 `, 지금은 X`를 대신한다 | 논문 저자 블록 · 사람 카드 · 저자 소속 이력 · 기관 사람 표 · 지도 카드 |
| (사람 표) 적힌 해 · 오기 전 · 떠난 뒤 — 한 누르는 곳 | 기관 사람 표의 사슬(넓은 칸은 세 칸, 좁은 칸은 둘째 줄 `A 2017 → X 2021 → B (2026년 9월 확인)`)이 누르는 곳 — 누르면 그 사람의 사람 카드. 열 머리 `출처`는 걷었다 | 기관 · 사람 |
| (지도 카드) 해 사슬 — 누르는 곳 | 오간 사람 카드의 사람 줄 둘째 줄(`2020–2022 → 2022–2023`)이 누르는 곳 — 누르면 사람 카드. 이름은 그대로 지도에서 그 사람의 선만 · 줄 끝 `저자 페이지`도 그대로 | 지도 카드 |

**지도 구조 — 배치 · 찾기 · 겹쳐 보기(2026-11-18 사용자 결정 S1 · 지도 UX 스펙 §12 · 문자열 정본은 `src/graph/mode-copy.ts`·`src/graph/find-context.ts`·
`src/graph/anchor-order.ts`·`src/app/anchor-ui.ts`)**. 탭 다섯(계보 · 군집 · 기관·저자 · 개념 · 출처)을 배치 둘 + 찾기 + 겹쳐 보기로 갈랐다(검토
`docs/2026-11-18-map-views-review/README.md`). 옛 탭 이름 `군집` · `개념`과 탭 `기관·저자`는 화면에서 걷었다.

| 말(X = 기관·학회·개념 이름 · P = 사람 이름 · A·B = 앵커 이름) | 뜻 | 자리 |
|---|---|---|
| 배치 · 찾기 · 겹쳐 보기 · 시간 · 시안 비교 | 왼쪽 창 묶음 머리 — 배치 = 별의 자리를 정한다(계보 · 출처 중 하나) · 찾기 = 하늘은 그대로 두고 맞는 별만 켠다(여럿이면 교집합) · 겹쳐 보기 = 같은 자리에 층을 더한다(여럿) · 시안 비교 = 견주는 중인 켜고 끄기 | 지도 |
| 별의 자리를 정합니다 · 하늘은 그대로 두고 맞는 별만 켭니다 · 여럿이면 모두 맞는 별만 · 같은 자리에 겹쳐 그립니다 · 여럿 켤 수 있습니다 · 견주는 중 — 고르면 지웁니다 | 묶음 머리 덧말(무엇을 하는 묶음인가 — 시간은 덧말 없음) | 지도 |
| 가운데가 옛날, 바깥이 최근 · 칸마다 앵커 · 별을 누르면 인용으로 이어진 별이 켜집니다 / 왼쪽 옛날에서 오른쪽 최근으로 흐르는 은하수(별이 많은 달은 넓게) · 물줄기마다 학회·저널(두께 = 그해 편수) · 아래 가스는 아직 게재 전(arXiv) · 가스에서 물줄기로 오르는 빛줄기 = arXiv에 먼저 나오고 해를 넘겨 실린 논문 | 배치 `계보` · `출처`의 설명 — 무엇을 자리로 쓰는지(옛 "직접 인용 관계: …" — 클릭 뒤의 일만 말했다). 출처 설명은 2단계(출처 은하수 — 지도 UX §13, 2026-11-18)에서 그림을 따라 고쳤다(옛 "맨 아래 미게재는 아직 게재 전(arXiv)" — 게재 전은 물줄기가 아니라 가스다) | 지도 |
| 제목·저자·태스크·개념으로 찾기 · 검색과 맞는 별 N개 · Enter로 첫 별로 | 검색 입력칸 · 그 검색 하나의 수(옛 "검색: 제목·저자·태스크·개념" · "N편 · Enter로 첫 매치 이동") | 지도 |
| 기관·저자로 찾기 (폴드 칩 `기관·저자`) · ·켜짐 | 옛 탭 `기관·저자`(사람 보기) — 목록은 오른쪽 카드 자리(폴드는 아래 시트). 목록 머리 kindLabel도 이 말 | 지도 |
| 출처: 전체 · 앵커만 · 개념 X를 쓴 별만 · 찾은 별 N개 · 찾기 모두 풀기 | 출처 거르기 · 앵커 칩 줄 머리(칩 순서 = 하늘의 앵커 순서) · 개념 찾기(`?concept=`로 들어왔을 때만 — ×로 푼다) · 켜진 찾기의 교집합 수와 모두 풀기 | 지도 |
| 질문 별자리 — 어떤 질문이 이 별들을 담아 왔나 · 질문 목록 · 혜성과 빛살 — 꼬리 = 제 규모보다 인용이 빨리 느는 별 · 빛살 = 영향력 인용 상위 · 읽은 곳 — 읽은 만큼 별 둘레에 청록 호 · 앵커색 — 별을 앵커 색으로 | 겹쳐 보기 체크 상자(옛 `질문` · 끄는 손잡이가 없던 혜성·빛살 · `내 흔적` · 출처의 `앵커색 켜짐`). 덧말은 줄 아래에 늘 보인다(호버 전용 아님) | 지도 |
| 이 별의 X 저자 · P 외 N명 · X 별 N개 중 K번째 · ‹ › | 맥락 줄(기관 찾기) — 별을 누르면 카드 맨 위. 앞말 = 이 논문에 X 소속으로 적힌 저자 중 저자 순서 맨 앞 + 나머지 수 · ‹ ›(이전 별 · 다음 별) = 찾은 별 사이(발표 시기 순). 폴드 peek은 앞말 없이 한 줄 | 지도 카드 |
| 검색 'q'와 맞는 별 N개 중 K번째 · X 별 · X 앵커 별 · 어느 앵커에도 들지 않은 별 · 개념 X를 쓴 별 · P의 별 · A → B 오간 사람의 별 · P의 A → B 별 · 이 별의 오간 사람 · P 외 N명 | 맥락 줄의 찾기별 꼴(검색 · 출처 · 앵커 · 잔여 · 개념 · 저자 · 오간 사람 · 고른 사람) | 지도 카드 |
| 찾은 별 N개 중 K번째 — 검색 'q' · X · Y · 이 별은 X 별 N개에 들지 않습니다 · 이 별은 찾은 별 N개에 들지 않습니다 — … | 찾기가 여럿일 때(무엇으로 찾았나를 줄 끝에) · 고른 별이 찾은 별이 아닐 때(‹ ›는 찾은 별로 데려간다) | 지도 카드 |
| 찾은 별 밖으로 이어진 인용 N개는 지도에서 숨겼습니다 · 모두 보기 / …인용 N개도 보입니다 · 다시 숨기기 | 찾기와 함께 별을 누르면 찾은 별 밖으로 가는 관계선은 숨긴다(하늘이 점화로 덮이지 않게) — 켜고 끄기 | 지도 카드 |
| 두 앵커 사이: A · B · 어느 앵커에도 들지 않음 · 가장 가까운 앵커는 A | 앵커 맞춤 한 줄(군집 탭에서 옮김) — 이 별의 1·2순위 앵커 닮음 차가 0.05 미만 · 잔여 별의 가장 가까운 앵커. 수 대신 말 | 지도 카드 |
| YYYY년 M월 D일에 하늘의 앵커 자리를 다시 정했습니다 — X를 앵커로 올렸고 Y를 앵커에서 내렸고 A가 B로 바뀌었습니다. 서로 인용이 많은 앵커끼리 이웃합니다. · 닫기 | 하늘 순서 알림 한 줄 — 앵커 집합이 바뀌어 순서를 다시 정했을 때(날짜 = 그 순서를 정한 날) | 지도 |
| 색 순서 · 색 순서 — ▲▼로 색을 바꿉니다 · ▲▼로 바꾸면 앵커 색이 바뀝니다. 하늘의 자리는 인용으로 정해 따로 둡니다. · 하늘에서 이웃한 순서: A → B → … → 잔여 — 서로 인용이 많은 앵커끼리 이웃합니다. | ▲▼ 목록 머리(자리와 색은 다른 일 — 색 = 목록 순서, 자리 = 인용 기준 순서) | 앵커 관리 · 지도 범례 |
| 거의 같은 앵커 · A와 B는 거의 같은 주제입니다 · 두 앵커 사이 별 N편 — 합칠지 살펴보세요 | 겹침 알림(옛 "A ↔ B 거의 같은 축(0.90)" — "축"은 내부 말 · 수는 title `두 앵커 중심의 닮음 0.90 — 0.8 이상이면 알립니다`) | 앵커 관리 · 지도 범례 |
| 애매한 별 N편 — 두 앵커 사이에 걸친 별 · 두 앵커에 거의 같게 닮은 별입니다(닮음 차 0.05 미만). 누르면 지도에서 그 별을 고릅니다. · A · B — N편 · YYYY · 제목 · 연도 없음 | 군집 탭에서 옮긴 점검 — 두 앵커 쌍마다 접힘 | 앵커 관리 |
| 잔여 구성 — 어느 앵커에도 들지 않은 논문 N편의 주 태스크 · 누르면 지도 계보에서 그 태스크 칸으로 갑니다. · 주 태스크 없음 · N개 더 보기 | 잔여를 주 태스크별로(계보 잔여 칸 안의 작은 칸과 같은 열쇠) | 앵커 관리 |
| 승격 제안(태스크 먼저 · 잔여에 든 비율 순 · 편수가 적으면 낮춰 셈) · 잔여 30/30편 · X가 걸린 논문 N편 중 M편이 어느 앵커에도 들지 않았습니다 | 옛 "승격 제안(태스크 먼저 · 잔여에 많이 걸린 순 · 범용 제외)" · "잔여 N편"(편수 순이라 범용 태스크가 앞에 섰다) | 앵커 관리 · 지도 범례 |
| 지도에서 X를 쓴 별 보기 → | 개념 페이지 지도 링크 — 그 개념을 쓴 별만 켜는 찾기(`/graph?concept=<slug>` · 옛 "지도에서 개념 모드 →") | 개념 머리 |

**출처 은하수(2026-11-18 지도 보기 구조 2단계 — 사용자 결정 안 ①·② · 지도 UX 스펙 §13 · 출처 스펙 v8 · 문자열 정본은 `src/graph/mode-copy.ts` `VENUE_COPY`)**.
물줄기 = 학회·저널, 가스 = 아직 게재 전, 빛줄기 = 게재. 수는 글로(가스 면적은 편수를 정확히 읽게 하지 않는다). 상대 시간어 없이(규칙 2 — 목록의 "최근"도 쓰지 않는다).

| 말(X = 학회·저널 약칭 · N·P = 수) | 뜻 | 자리 |
|---|---|---|
| X · N편 · 기타 N곳 · N편 | 물줄기 이름표 — 화면에서 그 물줄기가 이름을 실을 만큼 굵은 곳에만(가장 굵은 해부터). 옛 이름표는 가장 가는 첫 해 왼쪽 끝에 붙어 겹쳤다. 짚으면 숨은 이름이 그 자리에 | 지도 |
| 아직 게재 전(arXiv) · N편 | 가스 이름표(옛 레인 이름 "미게재(arXiv) · N편") — 아직 학회·저널에 실리지 않은 논문(arXiv에만 있음) | 지도 · 목록 · 카드 제목 |
| YYYY년 N편 · 그해 논문의 P% | 가스의 해마다 수(Z1부터 지도 · 카드 `해마다 아직 게재 전` 줄) — 그해 발표된 서재 논문 가운데 아직 게재 전인 몫 | 지도 · 카드 |
| 아직 학회·저널에 실리지 않은 논문입니다(arXiv에만 있습니다). 실린 곳이 확인되면 그 학회·저널 물줄기로 옮겨 갑니다. · 해마다 아직 게재 전 · 1~2편씩 실린 학회·저널을 한 물줄기로 묶었습니다. | 가스 카드 · 기타 카드 설명(옛 "정식 게재 없이 arXiv로 직행한 논문입니다" — 실릴 수 있는 논문을 단정했다 · 옛 "산재한 개별 출처를 한 레인으로") | 카드 |
| 빛줄기 = arXiv에 먼저 나오고 해를 넘겨 실린 논문(가스 → 물줄기) · 아래 가스 = 아직 게재 전(arXiv) — 가스 안 별은 흐리게 · 물줄기 = 학회·저널(두께 = 그해 편수) · 가로 = 발표 시기(별이 많은 달은 넓게 — 눈금 사이가 해마다 다르다) | 출처 범례 줄(옛 "레인 = 출처(면적=편수)") | 범례 |
| YYYY · M월 | 시간 눈금 — 해는 그 해 1월 눈금, 달은 그 달 첫날 눈금(칸이 넓을 때만). 당겨 본 화면에 1월 눈금이 없으면 그 해 이름을 왼쪽 끝에 | 지도 |
| 물줄기를 누르면 그 학회·저널 카드가 열리고 지도가 그 물줄기로 갑니다 | 배치 설명 아래 한 줄(데스크톱 출처) | 지도 |
| 전체 — 은하수 전체로 — 선택을 거두고 첫 구도로 | 출처 구도 카메라의 첫 구도(계보 구도 카메라 `전체`와 같은 말 · 시안 비교 줄 · 폴드 칩) | 지도 |
| 학회·저널 (폴드 칩) · 어디에 실렸나 · 물줄기 N개 · 아직 게재 전 N편 · 줄마다 발표 시기가 가장 늦은 논문 둘 · 고르면 지도가 그 물줄기로 갑니다 · ← 학회·저널 목록 | 폴드·폰 목록 시트(이름표의 짝) — 행 = 이름 · N편 · 해 범위 · 해마다 막대 · `YYYY년 M월 · 제목` 두 줄. 고른 물줄기 카드에서 목록으로 돌아가는 줄 | 지도(폴드) |
| 실린 해 | 학회·저널의 그 회차·호의 해(`papers.venue_year`) — arXiv에 처음 올라온 해와 다를 수 있다(학회는 다음 해인 일이 흔하다). 옛 "게재 연도"(입력 칸 이름)를 대신한다. 상대 시간어 없이 숫자 해로 | 인박스 출처 확정 · 지도 빛줄기 |
| 출처 없음 · 출처 못 정함 · 아직 찾아보지 않음 | 출처가 없는 논문(가스)의 확인 결과 한 낱말 — 찾아봤지만 학회·저널 기록이 없었다 · 기록이 엇갈리거나 모자라 정하지 못했다(실렸을 수 있다) · 아직 찾아보지 않았다. 셋을 한 덩어리 "아직 게재 전"으로 세지 않는다(2026-11-19 — 못 정한 3편이 출처 없음 162편과 섞였다). 인박스의 기존 말 "LLM이 못 정함"과 같은 뜻 — 지도에는 "LLM"을 쓰지 않는다(규칙 3) | 지도(범례 · 가스 카드 · 별 카드) |
| 가스 안 별 — 출처 없음 N편 · 출처 못 정함 N편(별을 누르면 확인한 날과 다음 재확인 날짜) · 출처 못 정함 N편 · 외 N편 | 범례 가스 줄 아래 한 줄(0인 칸은 뺀다) · 가스 카드 절 `가스 안 별`(같은 나눔) · 못 정한 별 목록(고르면 그 별로) | 지도 |
| 아직 게재 전 — 출처 못 정함(YYYY-MM-DD 자동 확인) · 다음 재확인 YYYY-MM-DD쯤 · 아직 게재 전 — 출처 없음(…) · 재확인 중단 — 2회 연속 출처 없음 · 아직 게재 전 — 출처를 아직 찾아보지 않음 | 가스 별 카드 한 줄(출처 배치에서만 · 제목 아래) — 무엇이 · 언제 확인했나(우리 쪽 자동 확인의 날) · 다음에 무엇이 언제(인박스 선택 카드와 같은 재확인 한 마디) | 지도 카드 |
| 이 논문이 X에 실린 해는? · 출처 X · 실린 해 모름 · 원문 출처 "…" · 실린 해(입력) | 인박스 출처 확정의 실린 해 카드(출처는 이어졌는데 실린 해를 LLM이 못 정한 논문) — 확인 단계가 그 출처를 미리 고른 채 열려 있다. 출처가 틀렸으면 `목록·새 출처` | 인박스 |
| LLM이 실린 해를 채움: X 2022 — 사유 · LLM이 채운 실린 해가 맞는가? · 실린 해 취소 · LLM이 채운 실린 해 취소(출처 X는 그대로) | 인박스 LLM 지정 목록(최근 30일)에서 출처는 그대로 두고 해만 채운 지정 — 새 출처 지정("LLM 지정: …")과 갈라 읽는다. 취소는 해만 거둔다 | 인박스 |
| 알려진 출처 X와 어긋남(실린 기록을 찾지 못함) · 실린 해를 확인하지 못했다 | 실린 해 물음의 못 정함 사유 머리(그 갈래는 "출처 없음"을 남기지 않는다 — 출처는 S2·사람이 이은 그대로) | 인박스 LLM 기록 줄 |

**서지만 있는 논문(2026-11-25 — arXiv에 없는 논문도 서재로 · 포착 스펙 §9 · 문자열 정본은 `src/papers/no-pdf.ts` · MCP 응답 `src/capture/mcp.ts` · [+ 수집] 글자
`src/app/collect-button.tsx`)**. 공개 PDF를 얻지 못해 본문이 없는 논문(papers.no_pdf_reason — arXiv에 없고 공개 PDF 주소도 없거나, 주소가 자동 내려받기에 PDF를 주지 않았다).
할 일이 아니다(인박스 카드·대기 수 없음) — PDF를 올리면 본문이 생긴다. 2026-11-24의 "서재 밖 논문"(대화에서 다뤘는데 arXiv 판이 없어 원장에만 남던 논문 — 인박스 회색 목록·관측 일지
수·MCP 문장)은 이 논문들이 서재에 들어오며 걷었다(그 말은 더 쓰지 않는다). 출처 이름은 규칙 3대로 줄여 쓰지 않는다("S2"가 아니라 "Semantic Scholar" · "HTTP 403" 같은 응답 말도 쓰지 않는다).

| 말 | 뜻 | 자리 |
|---|---|---|
| 서지만 있는 논문 | 상태의 이름 — 서지(제목·저자·해·출처·초록)는 있고 본문(PDF)이 없다 | 논문 페이지 · 서재 목록 표지 · 별 카드 · 서재 소식 · 관측 일지 |
| 서지만 있는 논문 — 본문(PDF)이 없습니다 | 논문 페이지 알림의 머리(메타 줄 바로 아래 한 덩어리 — 원문 칸은 열지 않는다) | 논문 |
| 공개 PDF 없음 — arXiv에 없고 공개된 PDF 주소도 알려지지 않음 · 공개 PDF를 받지 못함 — 사이트가 자동 내려받기에 PDF를 주지 않음 · 공개 PDF를 받지 못함 — 알려진 주소에 파일이 없음 | 까닭 한 마디(no_open_pdf · blocked(401·403·그 밖 거절 4xx·PDF 대신 웹 페이지 · 시간 초과·5xx가 인입의 마지막 시도까지 이어짐) · gone(404·410)). 논문 페이지는 끝에 `(YYYY년 M월 D일 확인)`(우리가 받아 본 날) · 서재 목록은 title에 `본문(PDF) 없음 — 까닭(날 확인)` | 논문 · 서재 · 별 카드 |
| 공개 PDF 주소 열기(호스트) ↗ · DOI 10.… ↗ — 브라우저에서 받은 PDF를 아래에 올리면 됩니다. | 사람이 PDF를 구할 곳(자동 내려받기만 막히고 브라우저로는 열리는 일이 많다) — 공개 PDF 주소는 받지 못한 까닭(blocked·gone)일 때만 | 논문 |
| PDF를 올리면 본문을 읽고 정리 노트를 만듭니다. | 올리는 칸 위 한 문장(옛 "이 논문은 아직 원문 PDF가 없습니다…"는 까닭 없이 PDF가 없는 논문에만 남는다) · 별 카드 링크 title | 논문 · 별 카드 |
| 정리 노트 없음 — 본문(PDF)이 없어 만들지 않았습니다. PDF를 올리면 만듭니다. | 개요 탭의 노트 빈 상태(노트 잡을 기다리는 것이 아니다) · 초록이 없으면 `초록 없음 — Semantic Scholar 서지에 초록이 없습니다.` | 논문 |
| 서지만 있는 논문 · 까닭 · PDF 올리기 → | 별 카드 한 줄(계보·출처 — 폴드 시트는 half부터) · 링크는 논문 페이지 | 지도 카드 |
| 속이 빈 옅은 별 = 서지만 있는 논문(본문 PDF 없음) · N편 | 지도 범례 줄(있을 때만 · 계보·출처 같은 줄) — 별 = 그 앵커 색 빈 고리 + 옅은 빛(잔여는 회색 빈 고리라 색으로 갈린다) | 지도 범례 |
| + 서지만 수집 | [+ 수집]의 갈래 — arXiv에도 공개 PDF에도 없는 후보(title `arXiv에도 공개 PDF에도 없어 본문(PDF) 없이 서지만 들입니다 — PDF는 논문 페이지에서 올릴 수 있습니다`). 옛 표지 "PDF 없음"을 대신한다 · 신원이 하나도 없으면 `들일 신원이 없다(arXiv·Semantic Scholar·DOI 없음)` | 참고문헌 탭 · 인용 팝오버 · 추천 · 태스크 · 별빛 띠 |
| 서재에 서지만 있는 논문으로 추가했습니다 — arXiv에도 공개 PDF에도 없어 본문(PDF)과 정리 노트가 없습니다. PDF를 올리면 본문을 읽고 정리 노트를 만듭니다. · 서재에 추가했습니다 — arXiv에 없는 논문이라 공개 PDF를 받아 봅니다(받지 못하면 서지만 있는 논문으로 남습니다). | 대화(Claude)에 돌아가는 한 줄 — capture_paper 응답 `notOnArxiv`(+ `bibliographyOnly`) | 대화(MCP 응답) |
| 어떤 논문인지 찾지 못했습니다(Semantic Scholar에 없음) — 인박스 수집 복구에 올렸습니다. · 지난번에도 찾지 못한 논문입니다(Semantic Scholar에 없음) — 인박스 수집 복구에 있습니다. | 미해결 포착의 한 줄(옛 "arXiv에서 찾지 못했습니다" — 이제 미해결은 Semantic Scholar도 모르는 논문이다) | 대화(MCP 응답) |
| 대화에서 다뤘지만 Semantic Scholar에서 아직 찾지 못한 논문 · 공개 PDF가 없어 서지만 있는 논문은 오지 않는다 | 수집 복구 흐름의 빈 상태 설명(옛 "대화에서 다뤘지만 arXiv ID를 아직 얻지 못한 논문") | 인박스 수집 복구 |
| 서지만 있는 논문(별 덧말) · 별 = 서재 논문(… 본문 PDF가 없는 서지만 있는 논문도 별이다) | 관측 일지 — 별 칸 title·펼친 목록 덧말(옛 "노트 전" 대신) · 수 줄 title(옛 "서재 밖 논문 N편"은 걷었다) | 관측 일지 |

### 17.2 자리 줄 — 한 부품, 다섯 자리

- 부품 하나(이름은 구현이 정한다)가 논문 저자 블록 · 기관 사람 표 · 저자 소속 이력 · 지도 오간 사람 카드 · /institutions 오간 사람 목록을 그린다.
  재료는 §16.6 자리 한 벌뿐이다 — 화면이 저자 칸을 다시 접지 않는다.
- 페이지 대상 쪽은 뺀다(Crunchbase Job "Omitted on … detail"): 논문·기관·지도는 사람 이름으로 시작하고, 저자 페이지는 기관 이름으로 시작한다.
- 꼴(페이지 대상별)
  - 논문: `이름 · 그때 소속 · 길` — `Łukasz Kaiser · Google Brain · → OpenAI 2021 (2026년 11월 확인)` · `Mark Chen · OpenAI (2026년 11월 확인)`(같은
    계열의 확인은 이름 없이). 길은 이 논문 뒤 다른 계열 자리 앞에서 셋(+ ` 외 N곳`) — 누르면 사람 카드(§17.3). 출처 없는 확인은 길에 서지 않는다(§16.6).
    (옛 꼴 `이름 · 그때 소속 · 다른 때 소속 한 마디 · 출처 ▾`는 B로 바꿨다 — 2026-11-18.)
  - 기관(X): 표 한 벌 — 열 `사람 · X 소속으로 적힌 해 · X에 오기 전 · X를 떠난 뒤`(옛 `출처` 열은 걷었다). 빈칸은 `—`, 확인으로 아는 칸은
    `Anthropic (2026년 11월 확인)`. 적힌 해부터 떠난 뒤까지가 한 누르는 곳(그 사람의 사슬) — 누르면 사람 카드.
  - 저자: `기관(그때 이름) · 논문에 적힌 해 · 함께 적힌 기관`, 기관 단위로 묶는다(LinkedIn Experience). 출처가 있는 확인(저자 스펙 §16)은
    자기 페이지라 선다: `Anthropic · 2026년 11월 확인`. 기관 이름 뒤가 누르는 곳 — 그 줄 바로 아래 그 자리의 출처 줄이 펴진다(이 페이지가 곧 그 사람의
    소속 이력이라 사람 카드는 겹친다).
  - 지도 카드(A → B): `이름` / `A 소속으로 적힌 해 → B 소속으로 적힌 해(또는 B 확인 달)` + 줄 끝 작은 글 링크 `저자 페이지`. 해 사슬이 누르는 곳 — 사람 카드.
- 글자: 이름·기관 FS 13 `--text`(이름이 링크) · 해와 덧말 FS 13 `--muted` · 덧말 안의 기관 이름만 `--text`. 460에서는 두 줄(`이름` / `기관 · 해 · 덧말`).
  누르는 곳(길 · 사슬 · 해)은 점선 밑줄(연 동안은 실선) · 누르는 높이 44 · 키보드 초점이 보인다. 호버 전용 정보는 없다.
- 행 계약(감사 §4-12): 높이는 내용이 아니라 꼴이 정한다 — 줄 안에 칩·배지 없음 · 기관 이름은 한 줄에서 말줄임(전체는 사람 카드) · 덧말 하나.

### 17.3 출처 — 사람 카드와 출처 줄(B 사람 미리보기 · 2026-11-18 사용자 결정)

- **출처 줄**(한 꼴 — 사람 카드 · 저자 소속 이력 · 저자 머리가 같은 부품으로 그린다): `2014년 12월 판에 적힌 소속 — "University of Amsterdam"` · `2017년 1월
  개정판에 적힌 소속 — "University of Amsterdam, OpenAI"  arXiv v9 ↗` · `2019년 5월 판 각주 — "Now at Anthropic"` · `2026년 11월 확인 — noamshazeer.com의 문장 "…" ↗`.
- **사람 카드**(논문 저자 줄 · 기관 사람 표 · 지도 오간 사람 카드 — 한 부품): 머리 `P의 소속 이력` · `닫기` → 소속 이력 줄(§17.2 저자 꼴)마다 가장 늦은
  근거 한 줄(출처 줄 · 나머지는 `외 N건`) → 덧말 → 합쳐진 기관 덧말 한 번 → 도움말 → `저자 페이지`. 칸이 넓으면 누른 곳 바로 아래 작은 칸(바깥 누름 · Esc로
  닫히고 초점은 누른 곳으로), 화면 599 이하면 아래 시트(막 · 닫기 · Esc · 초점은 시트 안에서 돈다). 한 번에 하나. 페이지를 떠나지 않는다.
- **저자 페이지의 펼침**: 소속 이력 줄과 머리 지금 소속은 카드 대신 그 줄 바로 아래 출처 줄을 편다(디스클로저 — Enter·Space로 열고 Esc로 닫는다 · 한 번에 하나).
- 덧말: 함께 적힘은 `두 곳이 함께 적힘 — 이 논문만으로는 옮겼는지 알 수 없음` · 동명이인 의심은 `같은 이름의 다른 사람일 수 있음(확인 전)`(사람 카드) ·
  합쳐진 기관은 블록마다 한 번 `Google Brain과 DeepMind는 2023년 4월 Google DeepMind로 합쳐졌습니다.`(규칙 6 — 옛 `Google Brain은 … 합쳐짐`). Semantic
  Scholar 프로필 값은 저자 머리 지금 소속의 출처에만, `Semantic Scholar 프로필(날짜 없음)`으로.

### 17.4 페이지별 블록 순서

- **논문**(오른쪽 칸): 제목 → 메타 줄 `2014년 12월 · ICLR 2015 · 저자 2명`(기관 꼬리·"외 N명" 없음) → **저자 블록**(자리 줄, 저자 순서) → 앵커·태스크·
  개념·벤치마크 레인 → 계량 → 탭. 기관 칩 레인 · "논문 첫 쪽에 적힌 소속" 기준 줄 · 뒤 기록 줄은 저자 블록으로 합친다. 저자 7명 이상이면 요약 두 줄 +
  `저자 N명 모두 보기 ▾`: `OpenAI 31명 · Johns Hopkins University 1명` / `이 논문 뒤 다른 기관에 소속으로 적힌 저자 8명 — Anthropic 6명 · …`.
  팀 이름만 적힌 논문은 `저자 N명 · 논문에는 팀 이름 Qwen Team만 적힘`(저자 목록에 사람이 없으면 수 없이 `논문에는 팀 이름 Qwen Team만 적힘` — §17.1).
- **기관**: `← 기관 목록` · `지도에서 이 기관 보기 →` → 머리(이름 · `Alibaba 산하` · `산하 기관 4곳` · `서재 논문 15편 · 논문에 적힌 사람 103명 · 2017–2025` ·
  밖 링크 ↗ — 수는 아래 블록과 같은 셈) → **소개** 한 칸(§17.9) → 해마다 논문(막대 + 범례 글, 호버 전용 없음) → **논문**(§17.1 고르기 둘 · 행 두 줄
  고정: `해 · 제목(두 줄까지)` / `사람 셋 + 외 N명` 또는 `팀 이름으로만 적힘` · 둘째 목록 행의 둘째 줄은 `Łukasz Kaiser · 2021년 논문부터 OpenAI 소속으로
  적힘` · `Diederik P. Kingma · 2017년 개정판에 OpenAI가 함께 적힘`) → **사람**(§17.1 고르기 넷 + 표 한 벌 + 흐름 요약 + `지도에서 오간 사람 보기 →`) →
  산하 기관 → `▸ 관리`(프로필 갱신 · 표기 · 소개 고치기 · 저장된 내 서재에서 글 · 이력). 없애는 것: 따로 선 '오기 전' 절과 점프 곁말 · 서재 저자 표 · 유입 표 · 유출 표(사람 표
  한 벌로). 서재 산문은 11-18에 관리 안으로 뺐다가("서재에서의 궤적" — 구조 블록과 겹치고 수가 다르다) 11-27에 `내 서재에서`로 머리 끝에 돌아왔다가(§17.9),
  2026-12-06 멈춤 — 호출 종류 설계 §4로 다시 내렸다(저장된 글은 관리 안 절 보기에 남는다).
- **저자**: 머리(이름 · 판정 전이면 `확인 전` · `지금 소속: …` 한 줄 · 밖 링크) → **소개** 한 칸(§17.9 — 기관과 같은 부품 · 2026-12-06 멈춤: `내 서재에서` 칸은 내렸다) → **소속 이력**(자리 줄) → 서재 논문(행 두 줄: `해 · 제목` /
  `그때 University of Amsterdam · 1저자 · Jimmy Ba와`) → 대표 논문(Semantic Scholar 기준 · `서재에 있음` 표시) → `▸ 관리`(저장된 내 서재에서 글을 여기서 본다).
- **/institutions**: 목록 행 `이름 · 산하 N곳 · 서재 논문 N편 · 최근 해 · 사람 N명`(운영 배지는 관리로) → 오간 사람(지도와 같은 묶음 행 · 산하 접기
  기본) → `▸ 관리`(표기 표).
- **지도 오간 사람**: 전환 `옮긴 해별로 | 어디서 어디로` · 묶음 행 `OpenAI → Anthropic · 7명 · 2021–2022년` / `Dario Amodei · Sam McCandlish · Amanda
  Askell 외 4명` · 해별 끝 칸 `옮긴 해를 모름 — 지금 소속 확인만 있음` · 고른 카드는 제목에 두 기관 링크 한 번, 사람마다 자리 줄.

### 17.5 링크 위계

1차 = 줄 안의 이름(사람 → 저자 페이지 · 기관 → 기관 페이지, 같은 글 링크 모양) · 2차 = 줄의 때 부분(길 · 사슬 · 해 — 누르면 사람 카드나 그 자리의
출처 줄, 페이지에 머문다 · 옛 `출처 ▾`) · 3차 = 밖 링크 `↗`.
버튼꼴 `저자 페이지 →` · `기관 페이지 →`와, 같은 무게로 나란한 화살 링크는 없앤다. 지도 링크는 절마다 하나, 목적지가 다르면 말도 다르다
(`지도에서 이 기관 보기 →` · `지도에서 오간 사람 보기 →`).

### 17.6 걷어내는 것

논문·기관 `?later=` · `&refs=` 시안과 `later-proto.tsx` · 지도 `moves-proto-bar.tsx`(옮긴 해별로/어디서 어디로 전환은 실제 화면으로 남긴다) · 논문
`institution-lane.tsx` 칩 레인 · 메타 줄 기관 꼬리. 같은 사실을 그리던 옛 문장 함수(afterwards.ts 문구 등)는 자리 줄이 대신하면 지운다.
출처 보이기(2026-11-18 B 결정): 시안 A(말 속 출처)·C(각주)와 `?src=` 전환 막대(`source-variants.tsx`) · 줄 끝 `출처 ▾` 알약과 펴는 출처 칸 · 논문 줄의 다른 때
소속 한 마디(`2017년엔 OpenAI에도 소속` — 길이 대신한다) · 사람 줄의 `, 지금은 X`(규칙 6 — 블록 끝 덧말 한 번) · 기관 사람 표 `출처` 열.

### 17.7 2단계 구현(2026-11-18 — 저자 · /institutions · 지도 오간 사람)

- 저자: 재료는 자리 한 벌(`position-view.ts loadAuthorPositions` — 그 저자만 읽는 자리 책)이다. 머리의 지금 소속 = 마지막 자리(기관 단계)에 확인이
  있을 때만 그 확인(peopleAt confirmedNow와 같은 셈) · 소속 이력 = 기관 단계 자리를 회사(계열 맨 위) 토막으로 묶고 토막 안에서 그때 이름마다 한 줄
  (같은 이름의 떨어진 토막은 한 줄로 · 칸 순서) · 서재 논문 행의 그때 이름 = 그 논문 칸의 그때 이름(같은 쪽에 함께 적힌 기관까지 — 칸이 없으면 적힌 글자
  그대로). §16.6 "옮기지 않은 소비처"의 저자 머리·서재 논문 행은 이것으로 옮겼다.
- 지도 오간 사람: 옮김마다 카드 자리 줄의 재료(출발·도착 자리의 인쇄 근거 해 · 도착 확인 달 · 그때 이름 · 합쳐진 기관)를 서버가 싣는다(`MoveEntry.line`) ·
  옮긴 사람마다 사람 카드(`MoveLog.cards` — §17.8).
  묶음 행의 해는 옮긴 해(MoveEntry.year)의 범위 · 사람 순서는 옮긴 해 오름(모름은 끝) → 도착 날짜 → 이름. 주소 `moves=pair`만 전환으로 남고 `refs=`는 걷었다.
- /institutions: 목록 행의 사람 수 = 기관 페이지 머리와 같은 셈(peopleAt — 맨 위 기관은 계열 단계, 산하 기관은 기관 단계) · 오간 사람 절은 지도의 어디서
  어디로 묶음(같은 MoveLog)을 앞 8줄 + 접기로. 노드-링크 그림(movement-graph.tsx · movement-layout.ts)은 지웠다.

### 17.8 출처 보이기 B — 기본 화면으로(2026-11-18 사용자 결정)

- 논문 저자 블록의 기본이 B다(`?src=` 전환과 시안 A·C는 걷었다). 재료(`position-view.ts paperAuthorBlock`): 줄마다 이름 · 그때 소속(그때 이름만) · 길 · 사람 카드,
  블록마다 합쳐진 기관(그 블록에 그때 이름으로 선 기관 — 줄의 그때 소속 · 길의 점 · 요약). 요약이 있는 논문은 셋째 줄 `지금 소속이 확인된 저자 N명 — …`.
- 사람 카드는 한 벌(`personCardOf` — 저자 소속 이력과 같은 줄 + 줄마다 가장 늦은 근거 · 출처 없는 확인 칸은 뺀다)이고 세 자리가 같은 부품
  (`app/person-card.tsx`)으로 띄운다: 논문 저자 줄(길) · 기관 사람 표(사슬 — 서버가 사람마다 카드를 싣는다) · 지도 오간 사람 카드(해 사슬 — 지도 응답의
  `MoveLog.cards`, 옮긴 사람마다). 출처 줄 부품도 한 벌(`app/position-parts.tsx SourceItemLine`)이다 — 사람 카드 · 저자 소속 이력 펼침 · 저자 머리 펼침.
  누르는 곳은 링크를 품지 않는다(단추 안 조각은 글로) — 줄 안의 1차 링크(사람 · 기관 이름)는 누르는 곳 밖에 남는다.
- 합쳐진 기관 덧말은 재료가 사실(`MergeFact` — 그때 이름 · 합쳐진 곳 · 날)이고 말은 `mergeNoteTexts` 한 함수다. 기관 사람 표와 지도 카드는 지금 보이는 줄의
  사실만 모아(고르기 · 접기를 따른다) 블록 끝에 한 번 쓴다.
- 저자 페이지는 카드를 띄우지 않는다(그 페이지가 곧 소속 이력) — 소속 이력 줄과 머리 지금 소속이 그 자리에서 출처 줄을 편다.


### 17.9 소개 · 내 서재에서 — 머리 끝 두 칸(2026-11-27 사용자 결정 · 저자 · 기관)

**2026-12-06 멈춤 — 호출 종류 설계 §4(임시)**: `내 서재에서` 칸과 그 글을 만드는 일은 멈췄다(그 자리의 정보는 서재 논문 목록 · 대표 논문 · 해마다 막대가 맡는다 — 설계 §4.1).
머리 끝에는 소개 한 칸만 선다(글 열 폭 640) — 아래 점 3의 나란히 · 점 4의 때 줄 · 점 5의 다시 쓰기 · 점 8의 글 규율은 걷었고(점 8 중 화면에 쓰지 않는 말 줄만은 소개도
다스려 `SCREEN_WORDS_RULE_LINE`(`src/notes/prompts.ts`)으로 남았다 — 두 프로필 프롬프트가 싣는다), 점 1·7이 말하는 `내 서재에서` 칸도 지금은 서지 않는다. 점 6의 "본문은 머리 끝 칸"은 소개에만 맞는다 —
저장된 `내 서재에서` 글은 지우지 않고 관리(▸) 안 절 보기에 본문 · 출처 · ✎와 함께 남는다(설계 §4.4). 아래는 2026-11-27 결정의 기록이다.

사용자: "사람에 대한 cv 같은 페이지 인데 보통 그사람에 대한 내용이 위에 보이잖아" · "당연하지만 파편화하지는 않게" · "저자 페이지에서도 [더보기]로 보여줄
필요가 있어?" · "해당 저자에서는 내 서재에서가 어울리는 거 아닌가? 일단 현재 구조로는 C가 좋아보이는데" → "추천대로 1번으로 해줘 … 기관 관련해서도
동일하게 개선해줘". 시안 `?intro=a|b|c`(이름 바로 아래 · 소개 칸 · 소개와 서재 칸 둘) 중 C로 정하고 토글은 걷었다.

1. **자리**: 머리(이름 · 지금 소속 · 밖 링크) 바로 뒤. 저자·기관 페이지가 한 부품(`src/app/entity-leads.tsx`)을 쓴다. 칸 모양은 지도 카드·논문 요약과 같은
   금색 줄 칸(`LeadText`), 칸 머리는 정본(`INTRO_HEAD` "소개" · `SECTION_LABEL_BY_KIND[kind].usage` "내 서재에서").
2. **전문 · 원문**: 더 보기 없이 마크다운 원문을 그대로 — 출처 링크가 산다(저자 소개 328개 중 174개가 본문에 링크, 74개는 머리 링크 줄에 없는 주소).
   카드는 미리보기라 첫 문장 + 더 보기(`introLeadOf`), 페이지는 그 사람·곳을 알려고 온 곳이라 전문.
3. **배치**: 칸 폭 600 이상이면 나란히, 좁으면 위아래(컨테이너 질의 — 기기 폭이 아니라 칸 폭으로 접는다). 한 칸만 서면 글 열 폭(640)으로 묶는다.
4. **때 줄**: 내 서재에서 아래 `YYYY년 M월 D일 서재 기준`(마지막 자동 검토 날짜) — 그 뒤 붙은 서재 논문이 있으면 `· 그 뒤 서재 논문 N편 더 — 다음 자동
   처리에서 다시 씁니다`, 사람이 고친 글이면 `사람이 고친 글 — 자동으로 다시 쓰지 않습니다`. 수는 다시 쓰기 대상을 고르는 함수와 같은 차집합이다
   (`src/classify/review-baseline.ts` — 마지막 검토가 본 논문 집합 − 지금 서재 논문).
5. **다시 쓰기**: 마지막 자동 검토 뒤 서재 논문이 붙으면 검증기의 짧은 회차(library — 웹 검색 없음)가 내 서재에서 한 절만 다시 쓴다. 소개·링크·신원·소속은
   그대로다(저자 결정 5 — 저자 스펙 §0 — 의 이 절에 한한 예외). 바꿀 것이 없다는 답도 검토로 남아 때 줄의 날짜가 앞으로 간다.
6. **관리**: 같은 글을 되풀이하지 않는다 — `소개 고치기 · 이력` 아래 절 목록은 이름표 · 출처 · ✎ · 갱신 후보 · 고친 이력만(본문은 머리 끝 칸).
7. **비었을 때**: 소개가 없으면 그 칸에 까닭 한 줄(§17.1 표 — 문턱 미만 · 아직 없음 · 저자는 신원 모호 · 바로잡음). 내 서재에서가 없으면 그 칸은 서지 않는다.
8. **글 규율**(`LIBRARY_PROSE_RULE_LINES` — `src/notes/prompts.ts` 한 자리, 저자·기관의 프로필·짧은 회차 프롬프트 넷이 싣는다): 3~5문장 · 500자 안쪽 · 서재 재료만(출처 괄호는 (서재 논문)뿐 — 소속·직위·경력은 소개의 몫. 저자 첫 프로필
   회차엔 이 줄이 없어 437편 중 18편이 홈페이지·S2·소속 페이지를 함께 달았다) ·
   편수·사람 수·해마다 목록을 늘어놓지 않는다(막대·목록·표가 보인다 — 범위가 다른 수가 머리와 엇갈렸다: Harvard 글 "논문 6편" ↔ 머리 "서재 논문 8편") ·
   화면에 쓰지 않는 말(로컬 · 궤적 · 유입 · 유출 · 잔여 · 영역 분류 · 첫 쪽 · 바이라인 · 결정론 — §17.1이 걷은 말과 프롬프트 재료 표의 머리 이름). 절 질문도
   "내 서재에서의 궤적(어느 논문을 언제, 어느 영역으로)" → "내 서재에서 — 서재 논문으로 본 … 연구 줄기와 대표 논문"으로 바꿨다(옛 질문이 해마다 늘어놓게 했다).
   이미 쓴 글 중 규율을 어기는 것(2026-11-27): 저자 121편 · 기관 88편 — 새 논문이 붙으면 짧은 회차가 새 규율로 다시 쓰고, 나머지는 §17.12(2026-12-02 결정).

실측(2026-11-27): 저자 — 두 칸 328명 · 내 서재에서만(신원 모호 등) 104명 · 때 줄 432명 전부 · 그 뒤 새 논문 48명(최대 19편). 기관 — 두 칸 79곳 · 내 서재에서만
12곳(첫 회차에서 소개를 건너뜀) · 때 줄 91곳 전부 · 그 뒤 새 논문 34곳(최대 7편).

### 17.10 기관의 서재 논문 한 벌 — 산하를 둔 기관은 계열(2026-12-02)

사용자: "1번 다시 쓰는 건 진행하면 되는데 파편화는 어떻게 할 건데 4번도 파편화 관련아니야?" → "해당 부분은 진행해줘".

1. **한 벌**: 기관의 서재 논문 = 산하를 둔 계열 맨 위면 산하 기관 논문까지 합친 distinct 묶음, 그 밖(잎·산하 기관)은 자기 링크 — 페이지 머리 기본 범위와
   같다. 정본 `src/institutions/family.ts` `libraryMembersOf`(구성원) · `loadInstitutionLibraryPaperIds`(기관마다 논문 id).
2. **읽는 곳**: 기관 상세 `libraryPaperCount` · 검증기 선별(첫 프로필 문턱 3편 · `/status` 프로필 대기 수) · 프로필 프롬프트 재료(논문 목록 ·
   해마다 영역 · 상위 저자 — 산하 기관으로 이어진 줄은 그 기관 이름을 붙인다) · 스냅샷(관리 칸 "마지막 갱신 뒤 달라진 것") · 잠긴 절 갱신 후보 ·
   홈 소식 카드(기관 변화)의 논문 수 · 소개 없음 문구의 문턱. 2026-12-06 멈춤 — 호출 종류 설계 §4: 이 묶음을 읽던 "내 서재에서" 글 재료 · 다시 쓰기 판단 ·
   "언제 기준" 줄은 걷었다.
3. **직접 편수가 남는 자리**: 이름을 붙여 보이는 곳뿐 — 산하 기관 블록("직접 M편") · 팔레트("계열 전체 N편 · 직접 M편") · 페이지 범위 고르기(`?scope=direct`).
4. **전엔**: 페이지·목록·팔레트·지도만 계열이고, 나머지 일곱 자리가 직접 링크를 셌다(27곳 조사 · 같은 것을 다른 범위로 보이는 짝 8). 글이 있는 기관 91곳 중
   11곳에서 글과 페이지가 다른 묶음을 봤다(Google 16 / 53편 · Microsoft 7 / 24 · Meta 6 / 23 · Alibaba 12 / 22). 직접 1편·계열 5편인 Adobe처럼
   첫 프로필 대상이 못 된 곳이 4곳(Adobe · Amazon · CSIRO · Moonshot AI).

### 17.11 처음 쓰는 칸 — "바꿀 것 없음"은 없다(2026-12-02 · 저자 · 기관)

사용자: "바꿀 것 없음이야 찾을 수 없음이야. 처음 쓰는 건데 바꿀 것 없음이 이상한데? 내가 잘못 이해하고 있는거야?" → "해당 부분은 진행해줘".

1. **원인**: 프로필 회차의 답 꼴이 칸마다 "본문 | no_change" 둘뿐이었고, 빈 칸 안내가 "재료가 없으면 만들지 않아도 된다"였다. 처음 쓰는 칸을 비운 답도
   이력에 `no_change` 한 줄로 남아 "검토 끝"이 됐다 — 기관 첫 프로필 73곳(2026-11-12~16, gpt-6-astra) 중 14곳이 소개를 비웠고(호출 중앙 18초 · 확인된
   링크 0 — 소개를 쓴 59곳은 29초), 소개는 버튼으로만 다시 쓰여 12곳이 계속 비었다. 이력의 `no_change`는 "모델이 바꿀 것 없다고 답함 · 칸을 빠뜨림 ·
   이유 없는 본문이라 버림"을 가르지 못했다(원문 답은 남지 않는다).
2. **답 꼴**: 빈 열린 칸은 `{"text", "reason"} | {"not_found": "무엇을 찾아봤는지"}` · 글이 있는 칸은 `{"text", "reason"} | "no_change"`
   (`src/notes/prompts.ts` `EMPTY_SECTION_NOTE` · `sectionAnswerSchema` · 갱신 줄 `PROFILE_REFRESH_CHANGES_LINE` — 저자·기관 프롬프트가 같은 글).
3. **읽기**: 빈 칸을 비워 둔 답(no_change · 칸 없음 · 이유 없는 본문 · 한국어가 아닌 글)은 못 읽은 답이다 — 러너가 큰 모델로 다시 묻고 시도 수를 올린다
   (3회면 멈추고 관리 칸이 그렇게 말한다). 저자는 신원이 같은 사람인 첫 회차와 갱신 회차에서만(애매·다른 사람은 소개를 쓰지 않는 갈래).
   판정 한 자리 `src/classify/section-write.ts` `emptyOpenSectionKeys` · `leavesEmptySectionUnanswered`(프롬프트와 파서가 같은 판정).
4. **기록**: `not_found`는 글을 쓰지 않고 이력에 `not_found`(이유 = 찾아본 것)로 남는다 — `no_change`와 다른 말. 둘 다 변경이 아니라 이력·피드에서
   빠지고(`REVIEW_ONLY_ACTIONS`), 새 논문 판정의 기준선으로는 검토다. 관리 칸 상태는 "쓸 자료를 찾지 못함 · 날짜". 회차 로그 줄은 칸마다 "소개 찾지 못함"·
   "소개 버림"을 남긴다(`src/verify/section-log.ts` — 2026-12-06 멈춤 — 호출 종류 설계 §4: 프로필이 '내 서재에서' 칸을 묻지 않아 "내 서재에서 버림" 줄은 더 나오지 않는다).
5. **절 보강도 같은 규칙(2026-12-02 오후)**: 처음엔 개념·분야·벤치마크 절 보강의 빈 칸 안내를 그대로 뒀다가, 검토했는데 정의가 빈 388개가 같은 결함(모델이 빈 정의 칸에 직접 no_change)으로 확인돼 같은 안내·같은 출력 꼴 한 벌을 쓴다 — 발췌가 없을 때의 정직한 답은 비워 두기가 아니라 not_found다(절 보강 스펙 §5 "빈 절").

### 17.12 규율을 어긴 옛 글 — 한 번 다시 쓴다(2026-12-02 · 저자 · 기관)

**2026-12-06 멈춤 — 호출 종류 설계 §4(임시)**: 이 절의 짧은 회차 · 판정(`libraryProseProblems`) · 글 규율 줄(`LIBRARY_PROSE_RULE_LINES`)은 걷었다 — `내 서재에서`
글을 더 쓰지 않으니 다시 쓸 대상도 없다. 점 3이 읽던 `SectionRow.passDVersion`도 읽는 곳이 없어 지웠다(절 행의 `pass_d_version` 칸은 그대로다). 점 5(재료 표 머리를
화면 말로)는 프로필 프롬프트에 그대로 선다. 아래는 2026-12-02 결정의 기록이다 — 지운 코드는 `git log -S buildLibraryPrompt`로 찾은 커밋의 앞에서 본다(설계 §4.2).

사용자: "1번 다시 쓰는 건 진행하면 되는데" → "해당 부분은 진행해줘".

1. **대상**: 글 규율(§17.9 점 8)이 생기기 전 프롬프트 버전으로 쓴 "내 서재에서" 중 규율 판정에 걸리는 글 — 새 서재 논문이 붙지 않아 남아 있던 것
   (실측 2026-12-02: 저자 81 · 기관 58편 · 새 논문이 붙어 다시 쓰일 것 0 — 서재에 2026-11-28 01:01 KST 뒤 새 논문이 없다).
2. **판정 한 자리**: `src/notes/prompts.ts` `libraryProseProblems` — 결정론으로 잴 수 있는 둘(길이 `LIBRARY_PROSE_MAX_CHARS` 500자 · 화면에 쓰지 않는 말).
   수·해마다 목록은 글자로 가를 수 없어 판정에 넣지 않았다(새 글은 규율 줄이 막는다).
3. **고르기**: 검증기 library 버킷(저자 버킷 5 · 기관 버킷 4)에 "글을 만든 버전이 옛 버전 ∧ 판정에 걸림"을 더했다 — 버전은 `AUTHOR_PROFILE_VERSION` ap3 ·
   `INSTITUTION_PROFILE_VERSION` ip2(상향은 프로필을 다시 묻지 않는다). 검토 행이 아니라 절 행의 버전(`SectionRow.passDVersion` — 글을 만든 버전,
   no_change는 바꾸지 않는다)을 본다: 갱신 회차(빈 소개 12곳 등)가 규율을 어긴 글에 no_change로 답해도 그 글은 옛 버전으로 남아 다시 잡힌다.
   다시 쓰면 지금 버전이 붙어 다시 뽑히지 않는다. 새 논문이 붙은 곳이 먼저다.
4. **짧은 회차**: 어긴 곳을 프롬프트에 적고("지금 글은 글 규율을 어긴다: 1,326자 — 500자를 넘는다 · 화면에 쓰지 않는 말 — 로컬 · 유입") 이번에는
   "no_change"를 받지 않는다(출력 꼴도 본문만 — 파서가 같은 조건으로 빈손). 웹 검색 없음.
5. **재료 표 머리 = 화면 말**: 글로 새던 원천을 걷었다 — `기관 정보` · `서재 논문 N편` · `해마다 영역`(앵커 밖은 `그 밖의 영역` — 막대 범례와 같은 말) ·
   `상위 저자` · `오간 사람 — 다른 기관에서 옮겨 온 사람 / 다른 기관으로 옮겨 간 사람` · `마지막 프로필 갱신 뒤 달라진 것` · 저자 `저자 정보` · `S2 프로필(받아 온 것)` ·
   `서재 논문과 S2 논문 목록의 겹침`. 기관 머리 줄의 "저자 M명"(페이지 사람 수와 셈이 다르다)은 뺐다.