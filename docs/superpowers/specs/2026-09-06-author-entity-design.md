# 저자 엔티티 사이클 설계 — 4번째 kind 'author' · 둘째 검증기 · 프로필 페이지

2026-09-06. ARCHITECTURE.md §2 **확장 체크리스트의 첫 실전 적용**(K+E 공동 사이클 + C 위탁 태스크 1 +
O 접촉 2). 목적: 서재 논문 3편+ 저자(실측 110명)에게 **정체성 검증·웹 기반 프로필·서재 궤적·서재 밖
논문**을 갖춘 페이지를 주고, 그 전 과정을 검증 라인(V)의 둘째 검증기 한 자리로 자동화한다. 설계는
독립 3안·코드 검증 8건·심사 2인의 패널(읽기 전용)로 만든 종합안이며, 인용한 코드 좌표는 코디네이터가
재확인했다.

## §0 사용자 결정(확정 — 스펙의 전제)

| # | 결정 |
|---|---|
| 1 | 범위 = **저자 먼저**. 기관은 다음 사이클(원천 0 실측) — 단 이번에 확보되는 현 소속 정보가 기관 사이클의 씨앗이 되도록 **3층 provenance**로 저장·표시한다(§3·§9). |
| 2 | 대상 = **서재 논문 3편+ 저자**(110명, 전원 S2 id 보유). 이후 3편 도달 시 자동 편입. |
| 3 | S2 정체성 오해소(동명이인) 판정 시 **자동 교정하되 사용자가 되돌릴 수 있게**(이력 + 되돌리기). |
| 4 | 페이지 = "누구인가" **LLM 프로필 요약**(공개 학술 프로필 범위) + 서재 논문 궤적 + **서재 밖 논문**: 인용 상위 10편 표·최근 2년 논문 표 **두 표 분리**(겹침은 양쪽 표시). 결정론 부분은 LLM 없이 주기 갱신 가능. |
| 5 | LLM 프로필 갱신은 **주기 없음 — 사용자 버튼만**. 갱신은 덮어쓰기가 아니라 이전 요약 보존 + "그 사이 무엇이 달라졌나" 이력. **2026-11-27 예외 하나**: 내 서재에서(usage) 절만은 마지막 자동 검토 뒤 서재 논문이 붙으면 검증기 짧은 회차(library — 웹 검색 없음)가 다시 쓴다. 소개·링크·신원·소속은 그대로 버튼만(사용자 "업데이트 되어도 파편화되지 않게" → "추천대로 1번으로 해줘" · 실측 430명 중 48명이 새 논문을 못 담고 있었다 — 기관 스펙 §17.9). **2026-12-06 멈춤 — 호출 종류 설계 §4**: 위 예외의 짧은 회차는 걷었다 — 프로필(소개) 갱신은 다시 예외 없이 버튼만이다. |
| 6 | 최초 1회는 **자동**(110명을 손으로 누르지 않음) — 정체성 검증 + 첫 프로필 + 링크를 V 큐 한 호출로. |
| 7 | 링크(홈페이지·Scholar·GitHub·소속)는 LLM 발견 후 **HTTP 실측 후 저장**. S2 프로필 링크는 id에서 결정론 조립. |
| 8 | 사용자 잠금(절 직접 편집) 존중 — 잠긴 절은 버튼 갱신도 스킵(Pass D 규칙 동일). |
| 9 | 접근 = **A. 단일 V 검증기 + 저자 행 마커 수렴 + 별칭 id 승계**(§1). |
| 10 | 초기 110명 소진 = **30명×4회 수동 분할**(CLI `--verify-limit 30`, 첫 30명 판정 검수 후 다음 분할 — §12). |

## §1 접근 비교(패널 결과 요약)와 채택 근거

- **A(채택)** 단일 V 검증기(mode initial/refresh) · authors 행 마커 2개+재시도 카운터로 수렴 · S2 id 재지정 시 옛 id를 `s2_id_aliases`에 승계해 주간 재수확 생존 · 정체성 원장 테이블 1개로 행 단위 되돌리기 · 버튼 = 플래그+runNowRequested · 결정론(지표·서재 밖 논문)은 주간 authors 스텝. LLM 경로가 하나라 기관 kind가 와도 "검증기 1개 + 정책 항목 1개 + 페이지"로 끝난다.
- **B(기각)** V 최초 1회 + Pass D 요청 큐 버튼 + S2 id 불가침 그림자 열. 되돌리기 완결성은 최고이나 같은 저자를 두 LLM 계약이 쓰고(prompts/types/ingest-pass-d에 author 갈래), 테스트가 못 닿는 `scripts/note-run.ts` 3곳 수정, 그림자 열은 진짜 인물의 다음 논문이 새 행이 되는 이중 행 사고를 남긴다. 교정 저자의 첫 프로필이 버튼 의존이라 결정 6 위반.
- **C(기각)** 인박스 `author_identity` 카드 + 버튼의 웹 동기 S2 호출 + author_papers 테이블. 웹 프로세스 S2 호출은 §3 R-d(s2Gate 프로세스 싱글턴, `semantic-scholar.ts:89`) 정면 위반, "무시"만 가능한 카드는 `note-channels.ts` 헤더가 금지한 데드엔드, 재시도 상한 부재.

A에 B·C의 장점을 접목했다: 전이 가드 UPDATE(사람 우선)·재시도 훅 두 경로·절 인입 공용 함수 추출·정체성 원장 links 되돌리기·성(姓) 일치 결정론·S2 소속/홈페이지 컬럼(기관 씨앗 2층)·/status 대기 카드(B) / 절단 가드·결정론 diff 접두·PII 게이트·실행 중 상태 감지·교정 저자 2단 자동 수렴(C).

## §2 실측(2026-09-05, 읽기 전용)

authors 4,050(S2 id 3,124) · paper_authors 5,096 · 편수 분포 8편×2·7편×2·5편×2·4편×26·3편×78 → **3편+ 110명, 전원 s2_author_id 보유** · 그중 h_index 미수확 88(현행 harvestTopAuthors는 Top 10만) · 오해소 의심 1(Naman Goyal s2=39589154 h=2 paper_count=10 — 서재 8편) · 이니셜 축약 표시명 다수("I. Sutskever" h=74·"K. Simonyan"·"O. Vinyals"·"G. Sastry"·"S. Agarwal"·"A. Ramesh"·"M. Lachaux") · 인코딩 잔재 1("Aur'elien Rodriguez") · aliases 전부 `[]` · papers.organizations 전부 `[]`.

함의: 자동 교정의 주 업무는 S2 id 재지정보다 **표시명 정규화·지표 수확 확장**이다. 행 병합·분할이 필요한 실측 사례는 0~1건이라 자동화하지 않는다(§5).

## §3 저장 — 커널 접촉은 이 절이 전부

### 3.1 authors 컬럼 추가(`schema.ts:127-138` 블록 — 소유 층을 주석으로 분리)

**C 소유 결정론 층**(시드·주간 수확이 쓴다)
- `slug text NOT NULL UNIQUE` — 마이그레이션에서 **전 행(4,050) 백필**: kebab(name)(소문자·비영숫자→`-`·양끝 trim), 충돌은 `row_number()` 접미(`-2`…), 빈 base는 `author-` + id 앞 8자. 이후 신규 행은 `resolveAuthor`의 insert 2곳(`ingest/authors.ts:26·38`)이 같은 순수 함수 `authorSlug()`로 부여. **생성 후 불변**(표시명 정규화가 slug를 바꾸지 않는다 — ENTITY_PAGE_HREF·피드·backPath 링크 안정). 전 행에 주는 이유: 허브 저자 줄·Top 10 표가 어느 저자든 상세로 갈 수 있어야 하고, 3편 도달 자동 편입에 slug 부여 단계가 끼지 않는다.
- `s2_affiliations jsonb string[] NOT NULL DEFAULT []` · `s2_homepage text NULL` — `s2AuthorDetails` fields 확장(**기관 씨앗 2층**; `paper_authors.affiliation`이 3층). (→ 기관 스펙 §15가 대체, 2026-11-15: s2_affiliations는 날짜 없는 프로필 값이라 표시만 · `paper_authors.affiliation`은 그 논문 첫 쪽에 적힌 소속.)
- `profile_snapshot jsonb NULL` — 주간 수확이 전량 교체. 형상 `AuthorProfileSnapshot = { fetchedAt, hIndex, paperCount, citationCount, truncated: boolean(응답 길이 == limit), topCited: AuthorPaperSnap[≤10], recent: AuthorPaperSnap[≤30] }`, `AuthorPaperSnap = { s2Id, arxivId|null, title, year|null, venue|null, citationCount|null }`.

**K 소유 정체성·프로필 층**(V 저자 검증기·사용자 API가 쓴다)
- `identity_verdict text enum ['confirmed','corrected','ambiguous','reverted'] NULL`
- `identity_checked_at timestamp NULL` — **최초 회차 수렴 마커**
- `verify_attempts integer NOT NULL DEFAULT 0` — 재시도 상한 카운터
- `profile_refresh_requested_at timestamp NULL` — **버튼 플래그**
- `s2_id_aliases jsonb string[] NOT NULL DEFAULT []` — 교정이 밀어낸 옛 S2 id(재수확 생존의 핵심 — §8.3)
- `links jsonb NULL` `$type<{kind: AuthorLinkKind; url; reason}[]>` — `AUTHOR_LINK_KINDS = ['homepage','scholar','github','affiliation'] as const`(BENCHMARK_LINK_KINDS 선례 `schema.ts:449-452`). **null=미탐색·`[]` 저장 금지**(benchmarks.links 계약 동형). S2 프로필 링크는 저장하지 않는다(렌더 시 `s2AuthorId`로 조립).
- `current_affiliation text NULL` — LLM 현 소속(provenance 'llm' 주석 — **기관 씨앗 1층**)
- `profile_snapshot_at_refresh jsonb NULL` — 마지막 LLM 갱신 시점의 스냅샷 복사본(달라진 점 diff 기준 — "직전 주간"이 아니라 "마지막 갱신 이후"여야 결정 5가 성립)

jsonb 2열인 이유: 서재 밖 논문은 주간 전량 교체되는 파생 캐시(repo_stats 2점 창 `schema.ts:114-125` 선례)이고, 테이블+보존 규칙으로 두면 C가 K 컬럼을 읽어 집행해야 해 도메인 결합이 생긴다.

인덱스: `authors_verify_queue_idx (identity_checked_at, profile_refresh_requested_at)`.

### 3.2 신설 테이블 `author_identity_revisions`(이 사이클의 유일한 새 테이블)

`id uuid pk` · `author_id uuid FK authors ON DELETE CASCADE` · `action text enum ['verify','correct','profile_set','revert']` · `verdict text enum ['confirmed','corrected','ambiguous'] NULL` · `before jsonb NULL` · `after jsonb NULL`(둘 다 `IdentitySnapshot = { s2AuthorId, s2IdAliases, name, aliases, currentAffiliation, links }`) · `reason text NULL` · `evidence jsonb NULL`(LLM 근거·후보 id·겹침 k/N·절단 여부) · `actor text enum ['llm','user']` · `reverted_by_id uuid NULL`(자기참조 — 되돌린 행이 가리킴) · `created_at` · index `(author_id, created_at)`.

근거: `entity_revisions`는 `sectionKey NOT NULL`(`schema.ts:713`)이라 정체성 튜플을 못 싣고, authors 컬럼 이전값 하나는 2회 이상 교정의 이력을 잃는다.

### 3.3 커널 enum·상수

- `entity_sections.entityKind`(`schema.ts:671`)·`entity_revisions.entityKind`(`:711`)에 `'author'` — text enum이라 DDL 불변. 동기 트립와이어는 `entity-kind-tables.ts:37-40`의 **타입 상수**(vitest가 아니라 tsc) → 커널 태스크 완료 조건에 `npx tsc --noEmit` 통과를 명시.
- `SECTION_KEYS` 불변(절 2종 재사용, 라벨만 kind별 — §9). `entity_revisions.passDVersion` 컬럼 주석을 "그 절을 만든 프롬프트 버전(Pass D 또는 저자 검증기 `AUTHOR_PROFILE_VERSION`)"으로 넓힌다.
- schema 상수 `AUTHOR_LINK_KINDS`·`AUTHOR_ENTITY_MIN_PAPERS = 3`.

### 3.4 무변(의식적)

`paper_authors`(quotes 컬럼 추가 안 함 — 발췌 좌표 계약의 거짓 상속; 대신 `EntityKindTableShape.link.quotes`를 `AnyPgColumn | null`로 완화) · `classify_inbox`(kind 추가 없음 — 저자는 카드가 아니다) · `note_run_policy`(예산 컬럼 추가 없음).

### 3.5 마이그레이션 `drizzle/0045_*.sql`(현재 마지막 idx 44)

drizzle-kit generate 산출 뒤 slug 백필 SQL을 수기 추가(§3.1 규칙). 적용은 코디네이터만(운영 함정 — 마이그레이션 선적용).

## §4 저자 검증기 — V 라인 둘째 검증기

### 4.1 조립

`src/verify/author/{select,prompt,parse,apply,factory,local-evidence}.ts` — 벤치마크 4조각+팩토리 관례 그대로. `VERIFIER_FACTORIES = [createBenchmarkVerifier, createAuthorVerifier]`(`verifier.ts:116-118` — 벤치마크 뒤: 목록 순서 = 예산 우선). `name 'author'` · `allowedTools ['WebSearch']` · `targetLabel = slug` · `cardCount = 서재 논문 수`(도크를 "대상의 단위 수(카드/논문)"로 정정).

`T = AuthorTarget = { authorId, slug, name, aliases, s2AuthorId, mode: 'initial'|'refresh', libraryPaperIds[], libraryPaperCount, snapshotPresent }`.

### 4.2 select(db, limit) — 순수 읽기·결정론

auto 2버킷은 항상 `[]`(저자엔 어휘 일치·거절 명부가 없다 — 계약이 허용). verify 버킷은 셋을 이어 붙인다(limit은 verify만 자른다):

1. **갱신** — `identity_checked_at IS NOT NULL ∧ profile_refresh_requested_at IS NOT NULL ∧ verify_attempts < 3`, requested_at asc → mode `refresh`.
2. **교정 후속(2단 수렴 — 결정 6)** — `identity_verdict = 'corrected' ∧ profile_snapshot IS NOT NULL ∧ profile_snapshot_at_refresh IS NULL ∧ verify_attempts < 3`, slug asc → mode `refresh`(교정 뒤 주간 수확이 진짜 인물의 스냅샷을 채우면 자동 재선정 → 첫 프로필을 버튼 없이 작성).
3. **최초** — `count(paper_authors) ≥ AUTHOR_ENTITY_MIN_PAPERS ∧ s2_author_id IS NOT NULL ∧ profile_snapshot IS NOT NULL ∧ identity_checked_at IS NULL ∧ verify_attempts < 3`, 편수 desc → slug asc(코드유닛) → mode `initial`.

3편 도달 자동 편입 = 매 select의 카운트 계산(별도 플래그 없음). 스냅샷 선행 조건은 주간 수확이 ≤1주 내 채운다(초기 소진은 §12에서 선충전).

### 4.3 buildPrompt(db, target) — 호출 직전 재독·네트워크 0

재료(로컬 우선): 서재 논문 표(제목·연도·venue·position·`paper_authors.affiliation`·서재 공저자 상위 5) · authors 행(name·aliases·S2 지표·s2_affiliations·s2_homepage) · 스냅샷 표 2개 · **결정론 겹침 overlap**(`author/local-evidence.ts` — 서재 논문 s2Id/arxivId ∩ 스냅샷 topCited∪recent → k/N; truncated면 "판정 불가"; 0/N이면 "오해소 의심"을 굵게) · 이상 신호 수치(h<3인데 3편+, paperCount ≪ 서재 편수, 이니셜형 표시명) · 현재 절 2종(잠긴 절은 맥락만·출력 제외 — `prompts.ts` 잠금 문법 재사용) · 절 질문 표는 `PASS_D_SECTION_LABELS.author`(export 승격 — 단일 원천) · mode refresh면 `diffAuthorSnapshots`(§8.4) 문단(신규 N편 제목·인용 +M·h +k·최신 llm 행 reviewedPaperIds 대비 서재 신규 논문) + 이전 절 본문 + 작성일.

규율: **공개 학술 프로필 범위**(소속·직위·연구 분야·경력·수상)만 · 금지 목록(연락처·가족·건강·주소·나이·사생활) · 추측 URL 금지 · 문장마다 출처 유형(홈페이지/소속 페이지/S2/서재 논문) 표기 · links 각 reason에 "서재 논문 제목/소속과 어떻게 대응하는가" 필수 · 한국어 문장 + 영어 고유명사 보존.

출력 스키마:
- initial: `{ identity: { verdict: 'confirmed'|'mismatch'|'ambiguous', s2AuthorId: string|null, reason, evidence: string[] }, canonicalName: string|null, aliases: string[], currentAffiliation: {name, url, quote, asOf}|null, sections: { definition: {text, reason}|'no_change'|null, usage: 동형 }, links: [{kind, url, reason}] }`
- refresh: `{ sections, changes: string[], currentAffiliation, links }` — **identity 블록 없음**(정체성 판정은 initial·재검증 경로에서만 — 되돌린 튜플을 갱신 회차가 다시 덮는 경로를 원천 봉쇄).
- currentAffiliation은 2026-11-16부터 문자열이 아니라 `{ name, url, quote, asOf } | null`이다(프롬프트 ap2 — §16). 재료의 현 소속 줄도 지금 값과 그 출처(없으면 "출처 없음 — 다시 확인할 값")를 싣는다.

### 4.4 parse(raw) — 던지지 않는 빈손

팩토리 클로저 ctx `{ mode }`(benchmark/factory.ts ctx 관례). extractJson 실패 · `identity.verdict` 화이트리스트 밖 · reason 빈 문자열 → null. `mismatch`인데 후보 id === 현 id면 모순 → null. sections는 `toPassDSection` 재사용(없어도 됨 — 정체성만으로 인입 성립). links는 `parseLinks(v, AUTHOR_LINK_KINDS)`(`types.ts:248-262` `parseBenchmarkLinks`를 kind 집합 인자화 — 벤치마크 호출은 래퍼로 바이트 동일). **PII 게이트**: 이메일·전화 패턴이 절 본문에 있으면 그 절만 null 착지(unparsed 집계가 아니라 그 절 미저장). currentAffiliation의 규칙(https·인용에 이름 등)은 §16.1 — 어긋나면 그 칸만 null.

### 4.5 apply(db, target, verdict) — 한 트랜잭션, 첫 문장은 전이 가드

트랜잭션 **앞**: links HTTP 실측(`src/verify/http-check.ts`로 승격한 `defaultHttpCheck` — 실패 항목만 버림, benchmark/apply.ts `measureLinks` 동형) · mismatch 후보 id면 `deps.s2AuthorExists` 실재 확인(실패 → ambiguous 강등 재료).

트랜잭션 첫 문장 = **전이 가드 UPDATE**(benchmark/apply.ts:69-82 "전이 먼저·사람 우선" 계승):
- initial: `UPDATE authors SET identity_checked_at = now(), verify_attempts = 0 WHERE id = ? AND identity_checked_at IS NULL RETURNING`
- refresh: `SET profile_refresh_requested_at = NULL, profile_snapshot_at_refresh = profile_snapshot, verify_attempts = 0 WHERE id = ? AND identity_checked_at IS NOT NULL AND (profile_refresh_requested_at IS NOT NULL OR (identity_verdict = 'corrected' AND profile_snapshot_at_refresh IS NULL)) RETURNING`
- 0행 → outcome `failed`, failReason "사람 우선(되돌리기·재검증과 경쟁)" — **아무것도 쓰지 않는다**.

이어서 initial은 정체성 항(§5) → 절은 공용 `applySectionProposals(tx, {kind:'author', id}, proposals, { reviewedPaperIds: libraryPaperIds, version: AUTHOR_PROFILE_VERSION('ap1'), sourcePaperId: null })`(`ingest-pass-d.ts` 절 루프를 `src/classify/section-write.ts`로 추출 — 잠긴 절 스킵·create/update/no_change 행·본문 동일 판정 상속; ingestPassD도 같은 함수를 부른다, 바이트 불변 테스트 동반) → links 저장(실측 생존분 0건이면 null 유지; 변경 시 원장 `profile_set` 행 before/after) → current_affiliation.

refresh는 절 제안 reason 앞에 러너가 **결정론 diff 요약을 접두**(`'신규 3편·인용 +412 · ' + changes.join(' · ')`) — LLM changes[]가 비어도 사실이 이력에 남는다. no_change면 reason null인 no_change 행(그 자체가 "변화 없음 · 시각" 기록).

반환 `AuthorApplyResult = VerifyOutcome & { mode, identity, links, droppedLinks, skippedLocked, changes }` → `resultLogParts`: `['initial'|'refresh', '정체성 corrected→<id>', 'links 2', '죽은 링크 1 버림', '잠김 1', 'changes 3']`.

### 4.6 outcome 어휘·요약 키(E3 이월 해소)

`VerifyOutcomeKind` +3: `'profiled'`(confirmed 최초·refresh 완료) · `'corrected'`(id 재지정·프로필 보류) · `'ambiguous'`. tsc가 잡는 6자리: `run-verify.ts` PassVTally·emptyPassVTally·OUTCOME_KEY·passVDoneLine(저자 3칸은 >0일 때만 잇는다 — vUnparsed 관례)·라벨 Record, `job-runs.ts` NoteRunSummary + summarizeRun pick 3줄(`vProfiled` "저자 프로필"·`vCorrected` "저자 교정"·`vAmbiguous` "저자 모호") + `tests/ops/job-runs.test.ts` 트립와이어 갱신(의식적 계약 변경). `failedV`·`vUnparsed`는 공용 유지(단위 "대상 1종 = 호출 1회" 동일) — 로그 ref `author/<slug>`가 kind를 말한다.

### 4.7 수렴 마커·재시도 상한

벤치마크의 카드 status 전이 자리를 **authors 행 전이**가 맡는다: 어느 판정이든 가드 UPDATE가 `identity_checked_at`을 세우고(최초 버킷 탈락), refresh는 requested를 내리고 AtRefresh를 채운다(갱신·후속 버킷 탈락). 절 전부 잠김·links 0·no_change여도 마커는 선다(무한 재선정형 원천 차단).

Verifier 계약에 **옵셔널 훅** `noteAttempt?(db, target, cause: 'unparsed'|'failed')` 추가 — 러너가 `run-verify.ts:234-238`(parse null 갈래)·`:242-245`(catch) 둘 다에서 try로 감싸 호출(벤치마크 미구현 = 무동작·바이트 불변). 저자 구현 = `UPDATE authors SET verify_attempts = verify_attempts + 1`(롤백된 트랜잭션 밖 단일 문장). 세 버킷 술어가 `verify_attempts < 3`이라(2026-11-24 §16.6의 버킷 4가 더해져 지금은 네 버킷 공통) 3회차에서 기아가 끝난다; 페이지 배지 "자동 처리 3회 실패 — 갱신/재검증 버튼으로 재시도"(버튼이 0으로 리셋). 호출 실패·apply 예외는 세지 않는다(2026-10-04 `d35bb247` — `src/verify/attempt.ts` `countsAsAttempt`: 못 읽은 답 `unparsed`만 센다. 공급자 고장 3번에 저자가 영구 탈락하지 않게 — 처음 설계는 예외도 세어 영구 실패 저자 1명이 매 틱 예산 1을 먹는 것을 막으려 했다). 실패한 저자의 재시도 빈도는 러너의 단위 억제(`unitCooldown`)가 묶는다.

`AUTHOR_PROFILE_VERSION` 상향은 자동 재큐잉을 만들지 않는다(결정 5) — 다음 refresh 프롬프트에만 반영.

### 4.8 러너 로그 2줄(굶김 가시화)

`run-verify.ts:198` 선별 줄에 `${verifier.name}` 삽입 · `:175` break 직전 "예산 소진 — <남은 검증기 이름> 건너뜀" 1줄 — `tests/verify/run-verify-list.test.ts` 문자열 단언을 같은 커밋에서 갱신. 옵셔널 훅 `targetNote?(target)`(있으면 "initial · 서재 8편 · 겹침 8/8", 없으면 기존 "카드 N장" — 벤치마크 바이트 불변). `VerifierDeps.s2AuthorExists?(id)` 추가(러너 기본값 = `s2AuthorDetails(id) != null` — K→C 수입 1건 등재). 헤더 `verifier.ts:18-20` "수렴은 카드 상태 전이" 문장을 "대상 상태 전이(카드 status 또는 엔티티 행 마커)"로 개정.

## §5 정체성 교정과 되돌리기

### 5.1 판정별 apply(actor llm — 전부 원장 행 동반)

- **confirmed** → `identity_verdict = 'confirmed'`. `canonicalName`이 현 name과 다르면 **결정론 성(姓) 일치 검사**(canonicalName 마지막 토큰이 현 name·서재 논문 저자 표기·S2 name 중 하나의 성과 일치할 때만) 통과 시 name 교체 + 옛 name을 aliases에 축적("I. Sutskever"→"Ilya Sutskever"; 유니코드 정규화로 인코딩 잔재 정정 포함), 아니면 **그 필드만 포기**(evidence 기록 — hfId 충돌 "그 필드만 포기" 정신). LLM aliases 합류(중복 제거·자기 제외) · current_affiliation · 원장 `verify` 행(변경 없어도 남긴다: "검증됨" 사실).
- **mismatch + 후보 id** → 사전 확인 3종: (i) `deps.s2AuthorExists(후보)` 참 (ii) 후보가 다른 authors 행의 `s2_author_id`·`s2_id_aliases` 어디에도 없음(unique 사전 확인 — 점유 = 행 병합 상황) (iii) `snapshot.truncated = false` 또는 겹침이 0이 아님. 전부 통과 시: `s2_author_id ← 후보`, 옛 id → `s2_id_aliases` append, **지표 4컬럼·s2_affiliations·s2_homepage·profile_snapshot·profile_snapshot_at_refresh를 null**(남의 수치·논문 목록을 남기지 않는다 — 다음 주간 수확이 `author_fetched_at IS NULL` 술어로 채운다), name/aliases 정규화(같은 성 검사), `identity_verdict = 'corrected'`, 원장 `correct` 행(before/after 튜플 전량, evidence: 후보·겹침 k/N·LLM reason). **이 회차엔 절·links를 쓰지 않는다**(잘못된 사람의 재료로 쓴 프로필이므로) → select 버킷 2가 다음에 refresh로 첫 프로필 작성. 사전 확인 하나라도 실패 → **ambiguous로 강등**(변경 0, 후보·사유 evidence 보존).
- **mismatch 무후보 · ambiguous** → `identity_verdict = 'ambiguous'`, 원장 `verify` 행(verdict ambiguous), **절·links·소속 미저장**. 2026-12-06 멈춤 — 호출 종류 설계 §4: 예전엔 서재 재료뿐이라 오인 위험이 없는 usage(서재 궤적) 한 칸만 저장했다 — 그 칸을 더 쓰지 않아 이 갈래는 절 저장을 부르지 않는다.

### 5.2 자동도 카드도 아닌 것 — 이번 사이클 밖

행 분할(동명이인 논문별 재연결 = `paper_authors` 쓰기, C 소유)·행 병합(같은 사람 두 행 — 절·이력·링크 이관까지 걸려 mergeMethod 동형 설계 필요). 실측 의심 1건이라 자동화 비용 대비 낮다: 페이지 배지 ambiguous + 사유 표시 + 수동 S2 id 지정 API로 감당, 병합 카드/mergeAuthor는 기관 사이클로 이월. (→ 행 병합은 2026-11-18 §17 — 결정론 규칙·인박스 카드·되돌리기. 행 분할은 그대로 밖.)

### 5.3 사용자 경로(actor user) — API 4종(`src/app/api/authors/[id]/…`, route 얇게 + logic.ts 순수 검증 + tests/api)

- `POST …/identity { action: 'setS2', s2AuthorId }` — 같은 사전 확인 (i)(ii) 적용, 원장 `correct` 행, `identity_verdict = 'confirmed'`, 지표·스냅샷 null(재수확), 버튼 갱신이 열린다.
- `POST …/identity-revert { revisionId }` — 대상 행은 `actor = 'llm' ∧ action ∈ {verify, correct, profile_set} ∧ reverted_by_id IS NULL`. before 스냅샷의 키만 authors에 복원(s2AuthorId·s2IdAliases·name·aliases·currentAffiliation·links — 대칭이라 옛 id는 aliases에서 빠지고 현 id는 aliases에 들어가지 않는다). `correct` 되돌리기는 추가로 지표·스냅샷 2열 null(재수확 예약)·`identity_verdict = 'reverted'`. 원장 `revert` 행(before=현재, after=복원값, actor user, reason "사용자 되돌리기 #<원 id>") + 원 행 `reverted_by_id = 새 id`. **`identity_checked_at` 유지** → 최초 버킷에 재선정되지 않는다(자동 재교정 루프 차단). 화면: `reverted_by_id ≠ null` 행에 "되돌림" 배지·버튼 숨김.
- `POST …/reverify` — `identity_checked_at = null`·`verify_attempts = 0` + `updatePolicy({ runNowRequested: true })`. ambiguous·reverted·attempts ≥ 3에서만 노출(사용자 명시 행위). `correct` 되돌리기 직후처럼 `profile_snapshot`이 null이면 최초 버킷 술어(§4.2)가 스냅샷을 요구하므로 다음 주간 수확(또는 `/api/harvest {authors:true}` 수동 1회) 뒤에 선정된다 — 페이지 문구 "재수확 대기".
- `POST …/refresh` — §7.

### 5.4 3층 되돌리기 정리

① 정체성·links·소속 = 원장 행 단위(위). ② 절 본문 = `entity_revisions` before/after가 이미 보존(결정 5 "이전 요약 보존") — 이력 접이식에 before 전문이 있어 사용자는 ✎로 그 본문을 다시 저장(=잠금)할 수 있다. `entity_revisions.action 'revert'` 생산자(현재 생산자 없음 — `section-edit.ts`·`api/entity-sections/logic.ts`에 revert 어휘 0)는 **범위 밖**(후속 기록). ③ 스냅샷·지표(C 소유)는 되돌리기 대상이 아니다 — `correct` 되돌리기가 null로 초기화해 재수확만 예약.

경쟁 창: 되돌리기·재검증·setS2 API는 웹(DB만) / apply는 러너 — apply 첫 문장 가드 UPDATE가 어느 순서든 뒤 쓰기를 실패 착지시킨다. refresh 모드는 identity를 안 쓰므로 되돌린 튜플이 갱신 회차에 덮이는 경로 자체가 없다.

## §6 Pass D 정책 — kind 'author'의 자동 보강 제외(tsc 강제)

`enrich-targets.ts:377`은 `ENTITY_KINDS`를 전수 순회하므로 enum에 author를 넣는 순간 주간 Pass D에 **자동 편입**된다(결정 5 위반이 기본 상태). `entity-kind-tables.ts`에 `PASS_D_ALLOWED_TOOLS`(`:123-127`) 옆 셋째 정책 Record:

```ts
export const ENRICH_SCHEDULE = { method: "periodic", task: "periodic", benchmark: "periodic", author: "on_demand" }
  as const satisfies Record<EntityKind, "periodic" | "on_demand">;
export type PeriodicKind = { [K in EntityKind]: (typeof ENRICH_SCHEDULE)[K] extends "periodic" ? K : never }[EntityKind];
export function isPeriodicKind(k: EntityKind): k is PeriodicKind;
```

소비: `selectEnrichTargetsWithStats`의 `ENTITY_KINDS.map(candidatesOfKind)` → `ENTITY_KINDS.filter(isPeriodicKind).map(...)`; `EnrichTarget.kind`를 `PeriodicKind`로 좁힌다 → buildPassDPrompt·runPassD·ingestPassD·collectEnrichExcerpts에 author를 넘기는 코드가 tsc 빨강(필터를 지우면 candidatesOfKind가 EntityKind를 EnrichTarget에 넣지 못해 빨강). `parsePassDOutput(raw, kind: EntityKind)`은 넓은 채로 둔다(호출 경로 없음 — 부정 단언 테스트 "author는 links null").

부속: `EntityKindTableShape.link.quotes → AnyPgColumn | null`(paper_authors에 quotes 없음 — task의 `aliases: null`과 같은 "컬럼이 없다" 표면화), `loadLinkQuotes`(enrich-excerpts.ts)가 null이면 빈 Map 즉답. `PASS_D_ALLOWED_TOOLS.author = undefined`(주석 "on_demand — 도달 불가"), `PASS_D_NOUN.author = '저자'`, `PASS_D_SECTION_LABELS.author = AUTHOR_SECTION_LABEL { definition: '누구인가(소속·직위·연구 분야·경력 — 공개 학술 프로필 범위, 사생활 배제)', usage: '내 서재에서의 궤적(어느 논문에 어떤 위치로, 시기·주제 흐름)' }` — `prompts.ts:214·236`의 두 상수는 현재 **비export const**라 export로 승격(프롬프트 본문 바이트 불변). `updateCandidates` 배너(entity-history.ts)는 kind 무관이라 저자 페이지에서도 "잠긴 절에 새 논문 N편"을 보이며 처방 문구만 kind별("프로필 갱신 버튼으로"). ARCHITECTURE §2 "tsc 강제 7자리"를 **9자리**(ENRICH_SCHEDULE·SECTION_LABEL_BY_KIND)로 개정.

## §7 버튼 갱신 경로

F-2 플래그 관례(`status/page.tsx:109-110` 채택 사유 그대로): 클라 `AuthorRefreshButton` → `POST /api/authors/[id]/refresh` → 검증(uuid·존재·`identity_checked_at NOT NULL` 아니면 409 "최초 검증 대기") → 트랜잭션: `profile_refresh_requested_at = now()`, `verify_attempts = 0` → `updatePolicy(db, { runNowRequested: true })`(`policy-store.ts` 재사용 — 정책 API logic "true로만" 규칙 그대로, O 소유 표에 명시 예외 등재) → 응답 `{ ok, policyVerifyLimit, warning?: '검증 예산 0 — /status에서 올려야 실행됩니다' }`.

러너: 다음 OS 틱(60분)에 `shouldRunNow`가 runNowRequested 최우선 → `consumeRunNow` → `countVerifyTargets`가 저자 select(갱신 버킷)를 세어 대상 0건 게이트를 통과 → runVerify 갱신 버킷이 최초 버킷보다 앞이라 남은 예산 1이면 갱신이 먹는다.

**웹 서버는 claude -p·S2·HTTP 실측을 하지 않는다**: (i) claudeP는 execFileSync 동기·CLAUDE_CALL_TIMEOUT_MS라 Next 라우트에 못 둔다 (ii) note-run 동시 실행 가드가 러너 밖 호출을 모른다 (iii) s2Gate 프로세스 싱글턴(§3 R-d). 예외 하나(2026-11-16 — §16.4): 인박스 "출처 넣기"는 사람이 응답을 기다리는 페이지 확인 한 번이라 웹이 받는다(사유 셋 어디에도 해당하지 않는다 — 관문·타임아웃·UA는 데몬과 한 벌).

알려진 지연·소실 창(정직 기록): `consumeRunNow`(`note-run.ts:149-153`)가 가드(`:173-182`)·0건 게이트(`:203`)보다 **앞**이라 러너 실행 중 누르면 runNow만 소비되고 저자 플래그는 남아 다음 정규 창(0~8시) 틱에 처리된다 — `scripts/note-run.ts`는 무변(커널 접촉 회피)하고 페이지 문구가 "다음 러너 회차(최대 60분·러너 실행 중이면 다음 시간 창)"로 말한다.

페이지 상태기(force-dynamic 재조회): idle("마지막 프로필 갱신 <시각>"/"아직 프로필 없음") → requested("갱신 요청됨 <시각> · 대기" + 예산 0 경고 + "요청 취소" = requested null) → running(`job_runs 'notes' finishedAt null ∧ startedAt > requested_at` → "실행 중") → failed(`verify_attempts ≥ 3 ∧ requested ≠ null` → "3회 실패 — 다시 요청") → done(최신 llm 행 — `latestLlmReview(kind, id)` 로더 신설: no_change 포함 최신 1행 → "변화 없음 · <시각>" 또는 reason의 changes 강조). 잠긴 절은 갱신에서 자동 스킵(결정 8 — 버튼은 막지 않고 "잠긴 절은 갱신되지 않습니다" 안내; links·소속은 갱신). 즉시 원하면 `npm run notes:run -- --pass v --verify-limit 1`. 평시 운영 전제: `verifyLimitPerRun ≥ 1`(권장 5).

## §8 결정론 갱신 — C 위탁 태스크(별도 태스크·전량 스위트)

### 8.1 S2 API 함수(`semantic-scholar.ts` 안 — `s2Get`은 비export `:99`)

`s2AuthorPapers(authorId): Promise<{ items: AuthorPaperSnap[]; truncated: boolean }>` = `s2Get('/author/{id}/papers?fields=paperId,title,year,venue,citationCount,externalIds&limit=1000')` 단일 페이지(`s2References :176-180` 관례) → export `toAuthorPaperSnap(raw)` 순수 매핑(3층 동형: 게이트/순수 매핑/API 함수) → `truncated = data.length === 1000`. `s2AuthorDetails` fields를 `hIndex,paperCount,citationCount,affiliations,homepage`로 확장(AuthorDetails +2).

> **2026-11-25 갱신(S2 429)**: 저자마다 `s2AuthorDetails`+`s2AuthorPapers` 2요청 → `s2AuthorsBatch`(`POST /author/batch` — 프로필 칸 + `papers.…` 한 번, 묶음은 chunkAuthorsForBatch가 나눈다) · 묶음이 답하지 않는 id(합쳐진 옛 저자 id)만 `s2AuthorHarvest`(상세 → `/papers` limit=1000)로 한 명씩. `truncated` = 받은 목록 < S2 논문 수(두 길 한 벌 — 옛 "목록 = 1000"과 실측 같은 판정). deps = `{ batch, one }`. 정본은 `semantic-scholar.ts`·`harvest.ts` 머리 주석, 기록은 ARCHITECTURE "잡 후속 6".

> **2026-12-02 갱신(수확 목표 21일)**: 대상(Top ∪ 서재 3편+)은 그대로, 저자마다 다시 받는 목표만 7일 → 21일(785명 — 매일 113명 → 38명). 대상을 줄이는 안(서재 3편을 셀 때 팀 보고서 빼기)은 Demis Hassabis처럼 중요한 저자까지 빼서 버렸다. 정본은 `coverage.ts` `TARGET_MAX_AGE_DAYS` 머리 주석, 기록은 ARCHITECTURE "저자 프로필 수확 — 목표 7일 → 21일".

### 8.2 수확(`harvest.ts`)

`harvestAuthorProfiles(db, deps: { details, papers }, paceMs): Promise<number>` — 대상 = Top 목록(harvestTopAuthors 집합) ∪ (paper_authors ≥ 3 ∧ s2 보유) ∪ (`author_fetched_at IS NULL` ∧ s2 보유 ∧ 3편+ — 교정 직후 재수확); 저자마다 details+papers 2호출(s2Gate 자동 상속·개별 실패 무시·pace) → `UPDATE authors SET hIndex, paperCount, citationCount, s2Affiliations, s2Homepage, authorFetchedAt = now, profileSnapshot = pickAuthorSnapshot(items, truncated, now)`(순수: topCited = citationCount desc → year desc → title 상위 10; recent = `year ≥ now.year − 1` year desc → citationCount desc 상한 30; 겹침은 양쪽 그대로 — 결정 4). **반환은 number(갱신 저자 수) 유지** — `weekly-handler.ts:57` `{ updated: … }` 감싸기·job-runs toSummary `{value}`·summarizeRun `pick('value')` 전부 무변. `harvest.ts:95` "전 저자 크롤 금지(§2.2)" 도크를 "Top ∪ 서재 3편+ 한정(110×2 ≈ 4분/주)"으로 정정.

조립: `weekly-steps.ts:40` `authorDetailsDep` → `authorHarvestDeps = { details: s2AuthorDetails, papers: s2AuthorPapers }`, `:82` authors 스텝과 `/api/harvest {authors:true}`(`route.ts:28`)가 같은 `harvestAuthorProfiles`를 부른다(`tests/api/harvest-route.test.ts` 동일성 핀 — 두 진입점을 같은 커밋에서). 갱신 주기 = 주간 authors 스텝(LLM 0).

### 8.3 재수확 생존(리스크 1위 — 이 3줄 없이는 교정이 조용히 무효화된다)

`harvestPaper`가 매주 `paper_authors`를 delete + 재insert하며 `resolveAuthor`를 S2 원 id로 다시 부른다(`harvest.ts:67-76`). → `resolveAuthor`(`ingest/authors.ts:12`)의 byS2 조회를 `s2_author_id = X OR s2_id_aliases @> [X]`로, name 경로(`:35`)를 `name = ? OR aliases @> [?]`로 확장(정규화된 옛 이름 매칭). insert 2곳에 `authorSlug()` 부여. 계약 테스트 "교정 → harvestPaper 재실행(S2가 옛 id 반환) → paper_authors.authorId 불변·새 행 0" · "정규화 이름 + aliases에서 name-only 입력 옛 표기 → 같은 행" · "되돌리기 후 대칭".

### 8.4 diff

순수 함수 `diffAuthorSnapshots(base: AtRefresh | null, latest)` → `{ firstTime, newPapers(s2Id 키 차집합 제목), citationDelta, hIndexDelta, paperCountDelta, enteredTop10[] }` — 소비 2곳(refresh 프롬프트 재료·페이지 "마지막 프로필 갱신 이후" 한 줄, 같은 base).

## §9 화면(E)

- **/authors**(기존 page.tsx 수정): LensTabs·Top 10 전역/Area 표 유지(terms·nav-back·lens-tabs 기존 배선 — 추가 불필요). 이름 링크를 `/library?q=`에서 `ENTITY_PAGE_HREF.author(slug)`로 교체(`TopAuthorRow` +slug·identityVerdict). 새 섹션 "프로필 저자(서재 3편+) N명" 표: 이름·편수·h·정체성 배지(미검증/confirmed/corrected/ambiguous/reverted)·마지막 갱신·"갱신 요청됨" 점 — 첫 소진 진행이 여기서 보인다.
- **/authors/[slug]**(신설 — `benchmarks/[slug]/page.tsx` 템플릿 동형; `lens-queries.ts` 말미(`:419` 동결 경계 뒤)에 `authorList`/`authorDetail` 신규 추가 — sections를 반환값에 실어 이중 로드 회피):
  ① 헤더: name h1 · aliases · 지표 3(h/논문/인용 + authorFetchedAt; 교정 후 미수확이면 "재수확 대기") · S2 프로필 앵커(결정론 조립) · 정체성 배지 + 최신 원장 사유 툴팁 · **현 소속 3층 병기**(current_affiliation 'LLM' / s2_affiliations / 최신 논문 affiliation — 기관 사이클 씨앗 주석. → 기관 스펙 §15, 2026-11-15: S2 칸은 "S2 프로필(날짜 없음)", 논문 칸은 첫 쪽 값) · 서재 검색 링크.
  ② 링크 카드: `benchmarks/link-cards.tsx`를 `EntityLinkCards({ links, labels })`로 일반화(BenchmarkLinkCards는 래퍼 — 렌더 테스트 바이트 불변) + `AuthorLinkCards`(라벨 homepage 홈페이지·scholar Scholar·github GitHub·affiliation 소속). null이면 생략.
  ③ 누구인가: definition 절(`ENTITY_MARKDOWN.author`) + 출처 배지; 없으면 "아직 프로필이 없습니다"(ambiguous "정체성 미확정 — 프로필 생략", corrected "교정됨 — 다음 주간 수확 후 자동 작성").
  ④ `EntitySectionsView kind='author'`(✎·잠금·인라인 출처·갱신 후보 배너·이력 접이식 — 코드 무변 재사용). 절 제목은 `entity-labels.ts` `SECTION_LABEL`을 `SECTION_LABEL_BY_KIND: Record<EntityKind, Record<SectionKey, string>>`로 전환(author: definition "누구인가"·usage "서재에서의 궤적"; 기존 3종 문구 그대로 이관) — 소비처 `entity-sections-view.tsx`(historyRow에 kind 인자·usage h2). **체크리스트에 없던 수동 자리 → 전환 후 tsc 강제 자리로 등재.**
  ⑤ 프로필 갱신 블록: AuthorRefreshButton + 상태기(§7) + "마지막 갱신에서 달라진 것"(latestLlmReview reason) + diffAuthorSnapshots 한 줄.
  ⑥ 서재 논문 궤적: 연도순 타임라인 + 저자 순번(1저자/교신/공저)·paper_authors.affiliation·서재 공저자 칩(→ /authors/[slug]).
  ⑦ 서재 밖 논문 표 2개(인용 상위 10 / 최근 2년 — 열: 제목(S2/arXiv 새 탭)·연도·venue·인용·서재 보유). "서재 보유"는 저장하지 않고 렌더 시 `papers.arxivId = snap.arxivId OR papers.s2Id = snap.s2Id` inArray 1쿼리 조인(페이지 = 뷰), 보유 행은 withFrom(/papers/[id]) 링크; 겹치는 논문은 양쪽 표시 + "상위·최근" 마커; 캡션에 fetchedAt·truncated 안내. "서재 밖 인용 상위 미보유 N편"은 문구뿐(자동 인제스트 없음).
  ⑧ 정체성 블록(접이식): S2 id·alias id·겹침 k/N·수동 S2 id 지정 폼·**정체성 이력**(원장 최신순: 시각·action 라벨·before→after 요약·reason·actor·[되돌리기]; reverted_by_id ≠ null이면 "되돌림" 배지)·"정체성 재검증" 버튼(ambiguous·reverted·attempts ≥ 3).
- **허브(`papers/[id]/page.tsx`)**: 저자 쿼리(`:49-54`)에 `authors.id·slug` 추가, 1저자 노드와 펼침 목록의 이름을 /authors/[slug]로 링크(withFrom). **4번째 칩 레인은 두지 않는다**: 저자는 position 순서가 의미인 서지 축이지 집합형 분류 레인이 아니며 헤더 저자 줄이 이미 그 자리다 — 래퍼 조건·paper-hub-data·EntityLaneChips 무변 = 의식적 비적용으로 체크리스트에 실측 기록("레인이 아닌 kind는 허브 항목 면제").
- **/status**: 큐 카드 "저자 검증 대기 N"(status-data가 K 수출 `countAuthorVerifyTargets(db)` 소비 — select 순수 읽기 재사용; 예산 0으로 V가 안 돌아도 백로그가 보이게 — "개념 보강 대기" 관례) + 힌트("초기 소진: `npm run notes:run -- --pass v --verify-limit N`"). 인박스·nav 뱃지 무변.
- 렌더 테스트: entity-feed(author href)·EntitySectionsView backPath(author)·EntityLinkCards(벤치마크 바이트 불변 + 저자)·AuthorRefreshButton 상태 문구.

## §10 소유권·경계·체크리스트 적용 결과(ARCHITECTURE 갱신 문안 — T8)

**소유권 표**: (1) "엔티티 4종·paper_* 링크" → "엔티티 5종(+authors 프로필 층) · **C**(시드 · 서지 정체성 s2_author_id/slug 생성/aliases 축적(resolveAuthor) · 지표·s2_affiliations·s2_homepage·author_fetched_at·profile_snapshot 주간 수확) · **K**(승인·V·D links · **V 저자 검증기의 authors 예외 쓰기**: s2_author_id 재지정·s2_id_aliases·name 정규화·aliases·current_affiliation·links·identity_verdict/checked_at·verify_attempts·profile_refresh_requested_at 소비·profile_snapshot_at_refresh 복사 — 교정은 author_identity_revisions before/after 동반 필수 · 교정·되돌리기는 C 컬럼(지표·스냅샷·s2 프로필 층)을 **null로만** 만든다) · 사용자(되돌리기·재검증·setS2·갱신 요청 API = K 경로 actor user) | 비고: s2_author_id는 C 정본이되 K 교정을 C(resolveAuthor)가 s2_id_aliases 조회로 존중한다 — C·K 두 도메인 계약(테스트 "교정은 재수확을 이긴다")". (2) 새 행 "author_identity_revisions | K(V apply)·사용자(revert/setS2 API) | E(페이지 이력 블록) | 행 단위 되돌리기 원장". (3) entity_sections/revisions 비고에 "(author kind는 V 저자 검증기가 쓴다 — D 아님, ENRICH_SCHEDULE on_demand · passDVersion = 그 절을 만든 프롬프트 버전)". (4) note_run_policy 쓰기에 "저자 갱신·재검증 API(runNowRequested true만 — 명시 예외)".

**§1 경계**: C 수출에 `s2AuthorPapers·toAuthorPaperSnap·harvestAuthorProfiles·authorHarvestDeps·s2AuthorDetails(K 러너가 s2AuthorExists 기본값으로 수입)`; K 소유 코드에 `src/verify/author/·src/classify/section-write.ts·api/authors/*`; K 수출에 `AUTHOR_LINK_KINDS·ENRICH_SCHEDULE·PeriodicKind·countAuthorVerifyTargets·latestLlmReview·Verifier 옵셔널 훅 2·VerifierDeps.s2AuthorExists`; E 소유 화면에 `app/authors/[slug]·EntityLinkCards·AuthorRefreshButton`. 세션 규약 1 예외 문장에 "저자 사이클 = K+E 공동(체크리스트 첫 적용) + C 위탁 태스크 1 + O 접촉 2(status-data 카드·note_run_policy 예외)" 실측 기록. 통합 검문 ③에서 K→authors 쓰기는 표의 명시 예외로 통과.

**체크리스트 첫 적용 실측**(수동 자리 전수 대응):
| 자리 | 처리 |
|---|---|
| schema enum 2곳 + 마이그레이션 | §3 — 커널 첫 태스크 |
| ENTITY_KIND_TABLES·NOT_FOUND·PASS_D_ALLOWED_TOOLS·ENTITY_PAGE_HREF·ENTITY_MARKDOWN·PASS_D_NOUN·PASS_D_SECTION_LABELS(tsc 7) | author 항목 — `entity: {authors,id,slug,name}`·`link: {paperAuthors,paperId,entityId: authorId, quotes: null}`·`cwcDescription: null`·`aliases: authors.aliases` |
| 신설 tsc 자리 2 | ENRICH_SCHEDULE(§6)·SECTION_LABEL_BY_KIND(§9) → 체크리스트 7→9 |
| paper_X 링크 테이블 | paper_authors 기존 재사용(quotes 없음 — shape null 완화) |
| 페이지 라우트 2 | /authors 확장 + /authors/[slug] 신설 |
| terms.ts 라벨(G-3) | `authors` 기존 → **추가 0**(벤치마크 때와 다름 — 실측 기록) |
| 벤치마크류 프롬프트 게이트(isBenchmark·parsePassDOutput) | 무변(author는 D 경로 없음 — 부정 단언) |
| 시드 경로 | CWC 시드 없음; authors 행은 C가 이미 시드 → slug 백필 + resolveAuthor(§8.3) |
| 허브 paper-hub-data·레인·래퍼 조건 | **의식적 비적용**(§9 — 저자 줄 링크만) → 문안 "레인이 아닌 kind는 면제" 추가 |
| 새 검증기 팩토리 1줄 | verifier.ts VERIFIER_FACTORIES +1 |
| outcome 어휘 확장 | +3 → tsc 6자리(§4.6) |
| 요약 키 공용 합산(E3 이월) | 3키 분리로 해소·failedV/vUnparsed 공용 유지 |
| 예산 목록 순서 기아(E3 이월) | 단일 노브 유지·로그 2줄·/status 카드·초기 소진 CLI(§12) |
| defaultHttpCheck 공용 승격(E3 이월) | `src/verify/http-check.ts` 이사(둘째 소비자 발생 = 조건 충족) |
| local-evidence spellings 관례 | 저자 미사용 — 저자 로컬 증거는 `author/local-evidence.ts` overlap(정직 기록: V 스펙 §4 "저자 재사용 가능 유일 조각" 예측은 빗나감) |
| 새 노트 채널 | 해당 없음(저자 링크는 서지 축) — classify_inbox·inbox-data·api/classify·status-data notInArray·delete-paper 무변 |
| /api/entity-sections 화이트리스트·recentEntityRevisions·entityExists | ENTITY_KINDS·ENTITY_KIND_TABLES 파생이라 코드 무변 수용(결정 8 잠금 규칙 자동) |
| note-run-guard 산식·run-budget·scripts/note-run.ts | 무변(저자 1종 = claude -p 1회, verifyLimit에 포함) |

## §11 테스트 전략

무력화 짝(지우면 빨개지는 자리): (1) ENRICH_SCHEDULE 필터 — author 시드(노트 있는 서재 논문 3편·절 없음)에서 selectEnrichTargets 0건 / 필터 제거 뮤턴트 → 빨강 · /status notesPendingD·baselinePolluted에 author 미포함. (2) **컴파일 실험**(E 관례) — 임시 5번째 kind 스텁 → 9자리 tsc 빨강 확인 후 제거·ARCHITECTURE 기록; 완료 조건 `tsc --noEmit`. (3) resolveAuthor 계약 3건(§8.3). (4) apply 가드 — identity_checked_at 선세팅(사람 우선) → failed·authors·원장·절 무쓰기 / refresh 가드 0행 동형. (5) noteAttempt — parse null ×3 → 4회차 select 제외 / apply 예외 경로도 +1 / 벤치마크 스텁 훅 없음 → 무동작·기존 tests/verify 전량 바이트 불변. (6) 판정 갈래 — confirmed(성 일치 정규화·불일치 포기)·mismatch+후보(사전 확인 3종 각각 실패 → ambiguous 강등)·mismatch 무후보·ambiguous(usage만) · 교정 시 지표·스냅샷·s2 층 null. (7) 2단 수렴 — corrected → 스냅샷 채움 시드 → 버킷 2 재선정 refresh → AtRefresh 채워지면 탈락. (8) refresh — 전 절 잠김+links 0 → 플래그 소비·마커·skippedLocked 2 / no_change → reason null 행 / changes[] → reason 접두. (9) links — HTTP 실측 트랜잭션 앞(스텁 호출 순서)·죽은 항목 버림·전부 죽으면 null 유지·kind 밖·reason 없음 파서 탈락·PII 게이트. (10) applySectionProposals 추출 — tests/notes ingest-pass-d 전량 무변 + 저자 kind로 "저장 경쟁 창" 2건 복제. (11) select 결정론 — 버킷 순서·limit은 verify만·auto 2버킷 `[]`. (12) 순수 함수 — authorSlug·pickAuthorSnapshot·diffAuthorSnapshots·overlap·toAuthorPaperSnap. (13) 러너 로그 — 선별 줄 name·break 로그·targetNote 분기(벤치마크 "카드 N장" 불변). (14) 요약 — job-runs 트립와이어 +3키·passVDoneLine 저자 칸 >0에서만. (15) API 4종. (16) 렌더 4종. (17) harvest — 대상 합집합·2호출/저자·개별 실패 무시·number 반환·harvest-route 핀.

**실기 검수**: 스냅샷 선충전 → `--pass v --verify-limit 1`로 1종 실측(Naman Goyal을 첫 대상으로 — 겹침 0/N 경로 관찰) → 초기 소진(§12) → /status 이력 요약 "저자 프로필 N·교정 N·모호 N" 확인.

## §12 태스크 순서·운영

| T | 도메인 | 내용 |
|---|---|---|
| T1 | 커널·K+E | schema(enum 2곳·authors 컬럼·원장 테이블·상수) + drizzle/0045(백필) + entity-kind-tables(author 3표·quotes nullable·ENRICH_SCHEDULE·PeriodicKind) + enrich-targets 필터·타입 좁힘 + entity-kind-ui + prompts export·author 표 + entity-labels SECTION_LABEL_BY_KIND — `tsc --noEmit` + 전량 스위트 + 컴파일 실험 기록 |
| T2 | C 위탁 | semantic-scholar(s2AuthorPapers·toAuthorPaperSnap·details fields) + harvest(harvestAuthorProfiles·pickAuthorSnapshot) + authors.ts resolveAuthor(slug·alias 조회·aliases 이름 매칭) + weekly-steps/harvest route deps — 계약 테스트 "교정은 재수확을 이긴다"·harvest-route 핀 |
| T3 | K | V 계약 확장 — verifier(outcome +3·훅 2·deps 1) · run-verify(6자리·로그 2줄·훅 호출) · job-runs(+3키·pick·트립와이어) · http-check 이사 · parseLinks 일반화 — 벤치마크 바이트 불변 |
| T4 | K | applySectionProposals 추출(section-write.ts) — ingestPassD 재배선·tests/notes 전량 무변 |
| T5 | K | 저자 검증기 4조각+팩토리+local-evidence+등록 — §11 (4)~(12)·1종 실측 검수 |
| T6 | K API | /api/authors/[id]/{refresh,identity,identity-revert,reverify} logic+route+tests · latestLlmReview·countAuthorVerifyTargets 수출 |
| T7 | E | lens-queries authorList/authorDetail · /authors/[slug] · EntityLinkCards 일반화+AuthorLinkCards · AuthorRefreshButton · /authors 목록 확장 · 허브 저자 줄 링크 · 렌더 테스트 |
| T8 | O·docs·운영 | status-data "저자 검증 대기" 카드 · ARCHITECTURE §1/§2/§4 개정(소유권 표·체크리스트 9자리·레인 면제·훅 등재·R10 재평가: authors hard delete 경로 없음 → 유지) · 운영 순서 실행 |

운영(코디네이터 전담): 브랜치 `author-entity` 시작 시 러너 비활성(`note_run_policy.enabled=false` — 러너는 체크아웃 브랜치를 돎) → 각 태스크 = 본체 + 리뷰 라운드(S·E 관례) → 마이그레이션 적용은 코디네이터만 → 사이클 종료: `migrate` → 주간 authors 스텝 1회(`/api/harvest {authors:true}` — 110명 스냅샷 선충전 ≈ 4분) → **초기 소진 = `npm run notes:run -- --pass v --verify-limit 30` ×4회 수동**(첫 30명 = 다작 저자·Naman Goyal 포함 — 판정 품질을 보고 프롬프트 손볼 기회; CLI `parseCount`는 상한을 두지 않는다 — 실측) → 정책 `verifyLimitPerRun` 평시값 5·`enabled=true` → 통합 검문 4항 → master 병합.

## §13 위험

| 위험 | 완화 |
|---|---|
| 교정이 주간 재수확에 무효화 | §8.3 alias 조회 + 계약 테스트(T2 완료 조건) |
| 자동 교정 오판(남의 지표·논문·링크) | 사전 확인 3종 → ambiguous 강등 · 교정 회차 절/links 미작성 · C 컬럼 null 초기화 · 원장 행 단위 되돌리기 · 성 일치 결정론 |
| 러너 apply vs 사용자 API 경쟁 | apply 첫 문장 가드 UPDATE(0행 → 무쓰기) · refresh는 identity 무쓰기 |
| 파싱 실패 저자의 예산 영구 점유 | noteAttempt 훅 두 경로 + `verify_attempts < 3` 술어 + 버튼 리셋 |
| 벤치마크 뒤 순서 굶김 | 로그 2줄 · /status 카드 · 초기 소진 CLI · 평시 예산 ≥ 5 |
| 버튼이 죽어 보임(예산 0) | API warning + 페이지 경고 + 상태기 |
| Pass D 자동 편입 | ENRICH_SCHEDULE + PeriodicKind 타입 좁힘(tsc) + 뮤턴트 킬 |
| slug 부패(링크 404) | slug 생성 후 불변 · 전 행 백필 |
| PII 유출 | 프롬프트 금지 목록 + 파서 정규식 게이트(그 절 미저장) |
| 커널 diff(enum·요약 키·계약 멤버) | T1·T3로 분리 + 전량 스위트 + 트립와이어 갱신 동반 |
| 다른 세션의 작업 트리 변경과 충돌 | 브랜치 분리 · 스펙/플랜 커밋은 경로 지정 |

## §14 범위 밖·이월

행 병합·분할(mergeAuthor·paper_authors 재연결 — 기관 사이클 → 병합은 §17, 분할은 여전히 밖) · `entity_revisions.action 'revert'` 생산자(SectionCommand 3번째 액션 — 후속) · 서재 밖 논문 자동 인제스트 · 기관 엔티티 실물(이번 사이클은 씨앗 3층만) · 저자 전용 예산 노브(단일 verifyLimit 유지) · Pass D 요청 큐(B안 기각) · 인박스 저자 카드(C안 기각) · 다형 FK R10(유지 결론 재기록) · S2 이외의 외부 서지 원천 추가.

## §15 정정 기록(2026-09-16 — 플랜 작성 중 코드 검증·초안 검사로 드러난 문언 오류, 플랜 §0 D1~D20이 근거)

| 스펙 자리 | 원 문언 | 정정 |
|---|---|---|
| §4.5 initial links 저장 | "변경 시 원장 `profile_set` 행 before/after" | initial 회차는 원장 **`verify` 행의 after**에 links·소속을 싣는다(회차당 원장 1행). `profile_set` 행은 refresh만. (D11) |
| §4.8 targetNote 예시 | `'initial · 서재 8편 · 겹침 8/8'` | `'initial · 서재 8편 · 스냅샷 있음'` — 훅이 db 없이 동기라 겹침을 싣지 않는다. 겹침은 프롬프트·원장 evidence. (D10) |
| §5.1 성(姓) 일치 대조 집합 | "현 name·서재 논문 저자 표기·S2 name" | **현 name·aliases** — paper_authors에 표기 컬럼 없음·S2 name 미저장. (D12) |
| §5.3 setS2 사전 확인 | "같은 사전 확인 (i)(ii) 적용" | **(ii)만** — 웹 서버는 S2를 호출하지 않는다(§7 (iii) 우선). 오입력 id는 다음 주간 수확이 404로 드러낸다. (D4) |
| §5.3 API 목록 | 4종 | + 요청 취소 = `DELETE /api/authors/[id]/refresh`(§7 상태기 "요청 취소"의 구현 — 별도 경로 아님). (D2) |
| §6 updateCandidates 배너 | "처방 문구만 kind별('프로필 갱신 버튼으로')" | **무변** — 실물 UpdateBanner에 처방 문구 자체가 없다. kind별 처방은 범위 밖. (D16) |
| §8.2 `/api/harvest {authors:true}` | (응답 키 미언급) | 응답 키 `topAuthorsUpdated` → `authorsUpdated`(소비처 0 실측). (D14) |
| §8.4 formatSnapshotDiff 어휘 | 예시 "신규 3편·인용 +412" | 정본 어휘 `신규 N편`·`인용 ±N`·`h ±N`·`논문 수 ±N`·`상위 10 진입 N편`(`·` 연결, 변화 0이면 빈 문자열). (D9) |
| §9 ⑥ 저자 순번 | "1저자/교신/공저" | **1저자/말미/공저** — paper_authors에 교신 표지가 없어 없는 사실을 라벨로 만들지 않는다. (D13) |
| §10 K 수출 목록 | (computeOverlap 없음) | + `computeOverlap`(E lens-queries authorDetail 수입 — 화면 k/N과 검증기 evidence 단일 원천). (D15) |
| §12 운영 순서 | "사이클 종료: migrate" | 0045 적용 = **T1 커밋 직후, dev 정지 상태**(T1이 slug 부여를 선취). (D8) |
| §4.5 공용 절 쓰기 시그니처 | proposals 전체 Record | `SectionProposals = Partial<…>` — 키 부재 = 그 절 무접촉(ambiguous 갈래는 usage만 넘겼다 · 2026-12-06 멈춤 — 호출 종류 설계 §4: 지금은 그 갈래가 절 저장을 부르지 않고, Partial은 소개 한 절만 넘기는 프로필 회차가 쓴다). `SectionWriteTally` 6칸(unparsed 포함 — 2026-12-02 `notFound`가 더해 7칸). (D5·D17) |
| §4.2 버킷 2(교정 후속) 술어 | `identity_verdict='corrected' ∧ profile_snapshot IS NOT NULL ∧ profile_snapshot_at_refresh IS NULL ∧ verify_attempts<3` | + **`identity_checked_at IS NOT NULL`** — apply의 refresh 가드와 정합. 재검증 API가 checked_at을 내린 corrected 저자는 버킷 3(initial)이 잡는다(T5 리뷰 실측: 없으면 select→refresh→가드 0행→failed 3회→영구 탈락). |
| §5.1 mismatch+후보 통과 시 저장 | "name/aliases 정규화 … identity_verdict='corrected' … 이 회차엔 절·links를 쓰지 않는다" | **current_affiliation도 쓰지 않는다** — 정체성이 틀린 재료로 뽑은 LLM 소속은 다음 refresh 회차의 몫(절·links 무쓰기 원칙과 일관). |

## §16 현 소속의 출처 — 페이지·문장·날짜(2026-11-16)

사용자 11-16 승인("추천대로 해줘"). 실측(읽기 전용): 서 있는 author_verify 관찰 90건(적용 직전 94건) 중 소속을 적은 URL이 근거에 있는 것 5,
이름만 있고 URL이 없는 것 53, 이름조차 없는 것 32 — 원문 인용 0. valid_from은 검증한 날이라 "언제부터"를 몰랐고(연도 보기에서 이동이 2026에 몰렸다),
예: Noam Shazeer "OpenAI" — 정체성 근거가 noamshazeer.com을 들었고 그 페이지가 OpenAI라고 말하는데도 관찰은 그것을 보일 수 없었다.
사용자 11-16 추가("파편화되지 않게 만약 검증을 못하면 Inbox로 들어오는 건가?"): 확인하지 못한 소속은 원장에만 묻히지 않고 인박스로 온다(§16.4).

### 16.1 답의 꼴 — `{ name, url, quote, asOf } | null`(프롬프트 ap2)
- initial·refresh 공통. url = 그 소속을 **직접 적은 페이지**(본인·연구실 홈페이지 · 기관 사람 소개 · 최근 논문 첫 쪽의 HTML 판 · 공식 발표) — S2 프로필·기억·
  추측·로그인 벽 페이지는 아니다. quote = 그 페이지의 문장·구절 글자 그대로(기관 이름 포함). asOf = 그 페이지가 그 소속에 대해 밝힌 날짜(또는 페이지의
  날짜) — YYYY-MM-DD·YYYY-MM·YYYY, 안 보이면 null. refresh 규칙: 바뀌지 않았어도 출처와 함께 다시 적는다 — null은 "출처 있는 지금 소속을 못 찾음"이다.
- 규칙(`src/verify/author/affiliation-source.ts` affiliationRuleProblem — 검증기 apply와 인박스 API가 같은 함수, 2026-11-24): 이름 있음·≤ 200자 · url은
  https 공개 주소(SSRF 관문 isPublicHttpUrl)이고 semanticscholar.org가 아니다 · 문장 있음·≤ 1000자 · 문장에 기관 이름이 있다(글자·숫자 낱말 열 —
  대소문자·공백·구두점 무시, 낱말 경계는 지킨다 · 한중일 이름은 글자 이음 · **그 기관의 다른 이름도 된다** — §16.2 ①) · 문장에 이름 말고 사람과 소속을 잇는
  낱말이 둘 이상(quoteHasContext — 문장에 든 이름을 빼고 센다). 걸리면 첫 문제 하나(코드 — 검증기는 사람 말 사유 AFFILIATION_PROBLEM_REASON, API는 칸
  안내로 옮긴다). 파서(parse.ts)는 **꼴만** 읽는다(readAffiliationProposal — trim·공백 고르기 · 주소는 공개 http(s)만, 그 밖은 "" · asOf가 형식 밖·미래·
  없는 날이면 asOf만 null · 이름도 주소도 없거나 객체가 아니면 null) — 규칙은 다른 이름을 읽을 수 있는 apply가 본다. PII 게이트는 칸마다(이름·주소·문장 중
  걸린 칸만 "" — 판정·절은 산다).
- 재료의 현 소속 줄: 지금 값 + 출처(주소·문장·날짜) · 사람이 정한 값 · "출처 없음 — 다시 확인하라. 못 찾으면 null".
- AUTHOR_PROFILE_VERSION ap1 → **ap2**(passDVersion). 버전 상향은 재큐잉을 만들지 않는다(§4.7) — 옛 값 다시 묻기는 §16.5.

### 16.2 apply — 확인한 뒤에만 적는다(initial confirmed·refresh — 교정·모호 갈래는 무쓰기 그대로)
1. 트랜잭션 **앞**: 제안 이름의 **다른 이름**을 읽고(`src/institutions/other-names.ts` loadInstitutionOtherNames — 기관 표기 원장 institution_aliases와
   씨앗 표기 normalize.ts SEED_ALIASES뿐, 약어를 지어내지 않는다: 그 이름과 같은 표기·같은 이름 키(same-name.ts — 법인 접미·머리 "the"·대소문자 무시)인
   기관과 그 기관으로 흡수된 기관의 이름·표기·씨앗 표기 + 각 이름의 이름 키 · 산하·상위는 넣지 않는다) 규칙을 본다(§16.1). 규칙을 지나면 그 url을 받아
   (`src/verify/http-check.ts` fetchPageText — defaultHttpCheck와 같은 홉마다 관문·8초·리다이렉트 5홉 + 이름 밝힌 UA · 2MB 상한 · PDF·이미지 아님 ·
   던지지 않는다 · 글자 인코딩은 **BOM → 헤더 charset → `<meta charset>` → UTF-8**(2026-11-24 — Word로 만든 UTF-16LE 페이지가 charset 없는 text/html로
   왔다: people.eecs.berkeley.edu/~istoica/)) 사람이 읽는 글로 펴고(htmlToText — 실행 스크립트·스타일·SVG·템플릿·주석은 **앞에서부터 먼저 시작한 것이
   이기게 한 번에** 버림(스크립트 안의 `<!--`가 본문을 삼키던 것 — gabgoh.github.io, 2026-11-24), JSON 데이터 스크립트·설명 메타는 남김) quote가 있는지
   본다(checkAffiliationSource): 인용 전체가 이어서 있으면 exact, 아니면 페이지의 기관 이름(다른 이름 포함) 자리 앞뒤로 인용 길이만큼의 창 안에 인용
   낱말의 80% 이상이 있으면 window. 의존은 `VerifierDeps.fetchPage`(러너 closeVerifierDeps 기본값 — 테스트는 가짜).
2. 확인됨 → `relations.ts settleCurrentAffiliation`: 출처 없는 서 있는 author_verify 관찰을 전부 거두고(먼저 자기 id — 같은 표기·같은 날의 새 관찰이
   유일 제약에 걸리지 않게) 새 관찰(author_verify · valid_from = asOf(모자란 자리 01) 또는 검증한 날 · evidence `{ url, quote, asOf, fetchedAt,
   revisionId, mode, match }`)을 세운 뒤 거둔 행을 그 관찰로 대체한다. 출처 있는 옛 관찰·user 관찰은 그대로(기간이 남는다).
3. 확인 못 함(제안 없음·규칙에 걸림·페이지를 못 엶·문장이 없음) → 새 소속을 적지 않고 출처 없는 옛 author_verify 관찰만 거둔다(자기 id 철회 — 캐시는
   비거나 사람·출처 있는 값으로 내려간다). 결과(decideUnverifiedAffiliation): 같은 이름이 이미 출처 있는 값·사람 값으로 서 있으면 kept(판단할 것 없음) ·
   제안이 있었거나 캐시가 바뀌었거나(거둠) 사람 차례가 이미 열려 있으면 awaiting(사유·제안·이전 값 — 열린 것이 있으면 이전 값을 이어받는다 · 시각) ·
   지금 값은 그대로이고 출처 없던 옛 값만 거뒀으면 kept · 그 밖은 없음. **규칙에 걸린 제안도 버리지 않는다**(2026-11-24 — 11-24 감사: Ilya Sutskever는
   검증기가 ssi.inc 페이지로 다시 확인했다고 사유에 적었는데 문장이 "SSI"만 써서 제안이 통째로 사라졌고 원장은 "출처가 있는 지금 소속을 찾지 못함"이었다):
   제안(이름·문장을 상한에서 자른 꼴 — 빈 칸은 "")과 걸린 까닭(AFFILIATION_PROBLEM_REASON — 예 "검증기가 낸 문장에 기관 이름이 없음")이 awaiting에
   실리고, 페이지는 받지 않는다(받아도 적을 수 없다). 인박스 카드가 그 페이지·문장을 보이고 "출처 넣기" 세 칸을 그 제안으로 미리 채운다(§16.4).
4. 결과는 그 회차 원장 행의 `evidence.affiliationCheck`에 싣는다 — "어느 페이지가 무엇을 말했나 · 왜 못 적었나"가 원장에 남는다. refresh는 links가
   바뀌었거나 소속 결과가 있을 때만 profile_set 행을 남긴다. 러너 결과 로그: "소속 출처 확인" · "소속 그대로(사유)" · "소속 사람 확인 대기(사유)" ·
   "출처 없는 소속 N 거둠".

### 16.3 상태는 새 칸이 아니라 원장 근거 칸(마이그레이션 없음)
`src/verify/author/affiliation-review.ts`: 그 저자의 **되돌리지 않은 원장 행 중 affiliationCheck가 있는 최신 행**(created_at 내림 → id 내림)이 지금 상태다 —
sourced(by llm|user) · kept · awaiting(+ closed). 정체성 되돌리기가 그 행을 되돌리면 그 앞 행이 지금 상태가 된다(되돌리기 = 그 행 이전으로).

### 16.4 사람 차례 — 인박스 저자 흐름의 둘째 카드
- 술어 `AFFILIATION_AWAITING_USER` = 지금 상태가 awaiting ∧ closed 없음 ∧ identity_checked_at 있음 ∧ 모호 아님(모호면 신원 카드가 먼저 — 두 술어는 겹치지
  않는다) ∧ (갱신 요청 없음 ∨ 시도 상한(3) — 검증기가 더 집지 않으면 다시 사람 차례) ∧ **사람에게 물을 만한 저자**(§16.7 — 2026-11-24). 인박스 수
  (`counts.ts` — 신원 술어와 OR 한 방)와 카드(`load-author.ts`)가 한 벌로 쓴다. 흐름 이름 "저자 신원·소속".
- 카드(`author-card.tsx`): 질문 "이 저자는 지금 어디 소속인가?" · "판단하면: 저자의 지금 소속이 출처와 함께 적히거나, 모르는 채로 남는다" · 근거 "지금
  소속을 출처로 확인하지 못함 · 지금 값 · 이전 값 · 2026년 11월 시도" · 확인하지 못한 까닭 · 검증기가 찾은 곳(이름·페이지·문장·날짜 — 규칙에 걸려 남긴
  제안이면 있는 칸만: 문장이 없으면 따옴표 칸 없음 · 주소가 없거나 http(s)가 아니면 링크 없음) · 저자 페이지.
  행동: **출처 넣기**(local — 소속·주소·문장 세 칸, 검증기 제안으로 미리 채움(규칙에 걸려 남긴 제안도 — 맞으면 [확인하고 적기] 한 번 · 빈 칸은 이름이면
  이전 값, 나머지는 비움) · [확인하고 적기] → `POST /api/authors/[id]/affiliation {action:"source"}` —
  같은 규칙·같은 페이지 확인 뒤에만 user 관찰(valid_from = 제안과 같은 페이지면 그 asOf, 아니면 오늘 · 근거 by "inbox") + 사람 원장 행(profile_set ·
  sourced by user — 사람 행이라 앞선 자동 판정의 되돌리기를 막는다: 되돌리면 사람이 정한 소속을 옛 값으로 덮는다). 못 찾으면 422 "확인하지 못했습니다
  — <사유>"이고 아무것도 쓰지 않는다 · 되돌릴 수 없음) · **모름으로 두기**(`{action:"unknown"}` — 관찰 없음 · 사람 원장 행을 새로 쓰지 않고 그 awaiting
  행에 closed를 단다(소속을 모름으로 둔 일이 정체성 되돌리기를 막지 않게) · 되돌리기 `{undo:true}`) · **다시 찾기**(갱신 요청 — refresh API 그대로 ·
  요청이 서 있는 동안 검증기 차례 — 지금 소속만 묻는 짧은 호출(§16.6) 다음 전체 갱신 · 못 찾으면 전체 갱신 뒤 카드가 새 시각으로 다시 온다 · 되돌릴 수 없음).
- 웹이 페이지를 받는다 — §7 "웹 서버는 HTTP 실측을 하지 않는다"의 예외(사람이 응답을 기다리는 확인 한 번 · §7 사유 셋 밖 · 관문·타임아웃·UA는 데몬과 한 벌).

### 16.5 옛 값 다시 묻기(한 번 — `scripts/request-affiliation-reverify.ts`)
셈만이 기본(읽기만) · `--apply`면 ① 출처 없는 서 있는 author_verify 관찰이 있는 저자 ② 지금 소속이 사람 차례로 열려 있는 저자(원장의 최신 affiliationCheck가
awaiting ∧ 닫힘 없음 — 2026-11-24, 인박스 소속 카드 27건) 중 검증 지남 ∧ 모호 아님 ∧ 합쳐지지 않음 ∧ 이미 줄에 있지 않음(요청이 서 있고 시도 < 상한)인 저자에게
갱신 요청을 세운다 — profile_refresh_requested_at = 지금(UTC 벽시계 — refresh API와 같은 new Date() · 세션 tz UTC) · verify_attempts = 0. ①은 refresh 회차로,
②는 지금 소속만 묻는 짧은 회차(§16.6) 다음 refresh로 간다(선별 버킷 1이 가른다 — 요청 하나 = 소속 먼저, 그다음 전체 갱신). 보고에 `awaitingAuthors`(②의 수)를 싣는다. 11-24 실DB 셈만: ① 0 · ② 27 → 요청 27.
두 칸만 쓰므로 데몬을 내리지 않아도 된다([갱신] 버튼과 같은 쓰기 · apply의 refresh 가드가 경쟁을 가린다). 잡 수동 요청은 세우지 않는다(verify.author가
간격·시간당 상한대로 집는다 — 서두르려면 잡 관리 [지금 실행]). 다시 돌리면 이미 줄에 선 저자는 건너뛴다.

### 16.6 지금 소속만 다시 찾기 — 같은 잡 안의 짧은 호출(2026-11-24)
11-24 감사(읽기 전용): 인박스 소속 카드 27건은 이름난 사람들(Yann LeCun · Ilya Sutskever · John Schulman · Ion Stoica · Luke Zettlemoyer …)이고 실패는 우리
쪽이었다 — 제안이 남은 3건: 페이지 글자 인코딩(Stoica · §16.2 ①) · 스크립트 안 주석 표지가 본문을 삼킴(Gabriel Goh · §16.2 ①) · 연결 실패 1 / 제안 없이 끝난
24건: 찾았는데 규칙에 걸려 사라짐 2(Sutskever · Mishkin — 원장 사유에는 그 페이지가 적혀 있다 · §16.2 ③) · 나머지 22건은 원장 사유에 소속을 찾은 이야기가
아예 없었다(프로필 전체를 다시 쓰는 무거운 호출의 한 칸이라 제대로 찾지 않았다). 그리고 awaiting 저자는 갱신 요청 없이는 검증기가 다시 보지 않았다.
- 대상(`select.ts` — 새 잡 없음 · verify.author의 시간당 상한을 나눠 쓴다): **버킷 1의 갈래** — 갱신 요청이 선 저자의 지금 상태가 awaiting ∧ 닫힘 없음이면
  그 요청의 첫 걸음은 affiliation(인박스 "다시 찾기" · §16.5 스크립트 · 저자 페이지 [갱신] 모두), 둘째 걸음은 refresh — **요청 하나 = 소속 먼저, 그다음 전체 갱신**
  (2026-11-24 — 저자 페이지 [갱신]이 소속 확인만 하고 끝나지 않게): 열린 awaiting 원장 행이 요청보다 먼저 섰으면 affiliation, 그 회차가 새 행을 남겼거나(또 못 찾음)
  소속이 풀렸으면 refresh(요청을 내린다). 요청마다 소속 회차는 한 번 ·
  **버킷 4**(최초 뒤) — 합쳐지지 않음 ∧ 검증 지남 ∧ 모호 아님 ∧ 시도 < 3 ∧ 요청 없음 ∧ 지금 상태가 awaiting ∧ 닫힘 없음 ∧ 그 원장 행이
  `AFFILIATION_RECHECK_DAYS`(30)일 지남, 오래된 순 → slug. "모름으로 두기"로 닫힌 것은 다시 묻지 않는다(사람이 정했다). 사람에게 묻는지(§16.7)와 무관하다.
  날 셈은 원장 시각을 JS Date로 읽어 JS에서 한다(select의 now 인자 — 문자열 시각 매개변수 비교 함정을 피한다).
- 프롬프트(`prompt.ts` buildAffiliationPrompt): 지금 소속 하나만 · 같은 규율 줄(AFFILIATION_RULE_LINES — 두 프롬프트 공용 · "quote에는 name이 글자 그대로 —
  약칭만 쓰는 문장이면 정식 이름이 함께 적힌 문장을 고르거나 name을 그 문장의 표기대로" 한 줄을 보탰다)·같은 칸(AFFILIATION_SCHEMA) · 재료는 알려진 것(이름·
  표기 변형·S2 id·S2 프로필 소속(출처 아님)·확인된 링크·현 소속 줄) · 서재 논문의 최근 첫 쪽 소속 3편(그때 소속 — 출처 아님) · 지난 확인(까닭·그때 제안).
  신원·절·links·스냅샷은 싣지 않는다. 답 = `{ currentAffiliation }`(parse.ts affiliation 모드 — 칸이 없으면 빈손 · null은 "못 찾음").
- apply: 신원·절·links·스냅샷 기준(profile_snapshot_at_refresh) 무쓰기 · 첫 문장 가드 = 검증 지남 ∧ 모호 아님 ∧ 합쳐지지 않음 ∧ 지금 상태가 awaiting ∧ 닫힘
  없음(LATEST_CHECK_AWAITS — 선별과 같은 술어)이고 시도 0 — **갱신 요청은 내리지 않는다**(둘째 걸음 refresh가 내린다 — 그동안은 기계 차례라 카드가 서지 않는다) ·
  그 사이 사람이 출처를 넣었거나 모름으로 뒀으면 0행 → failed(사람 우선) ·
  소속 맞추기는 §16.2 ①~③ 그대로 · 원장 profile_set 한 줄(사유 "지금 소속만 다시 찾음" · evidence `{ mode: "affiliation", affiliationCheck }`) · 결과 outcome
  profiled(vProfiled) · 로그 mode "affiliation". 못 찾으면 새 시각의 awaiting(이전 값을 이어받는다) — 30일 시계가 다시 선다.

### 16.7 사람에게 물을 만한 저자 — 잣대 한 벌(2026-11-24 · `src/authors/worth-asking.ts`)
사용자 11-24 "진행해줘"(감사 뒤 — 사람 관리를 늘리지 않는다: 서재 3편 미만 저자는 사람이 확인할 가치가 없다는 앞선 결정을 팀 보고서까지). 11-24 실DB(읽기
전용): 인박스 저자 흐름 243 = 신원 모호 87 + 지금 소속 27 + 같은 사람 후보 129. 모호 87명 중 83명은 서재에 팀 보고서(저자 30명 이상 — DeepSeek-R1·V3·V4
196–317명 · Gemini 1,342명 · Kimi · Gemma)로만 나오고 한 조직의 보고서 여러 편으로 검증 문턱(3편)에 닿았다 — S2 프로필이 갈라져 검증기가 맞추지 못하고 사람이
봐도 판단할 재료가 없다. 같은 사람 후보 129건 중 84건이 양쪽 다 팀 보고서뿐("A. Applebaum" · "Andy Applebaum"), 77건은 양쪽 다 서재 1편.
- 잣대: 팀 보고서(`TEAM_REPORT_MIN_AUTHORS` = 30 — 그 논문 저자 목록이 30번째 자리(position 29)나 그 뒤까지 간다: S2 목록 번호 그대로라 같은 사람이 두 번 적혀
  빠진 자리는 빈 번호로 남는다 · 행을 세는 것과 11-24 실DB 419편에서 답이 같고 질의가 절반 값)를 뺀 서재 논문이 `WORTH_ASKING_MIN_PAPERS`(=
  AUTHOR_ENTITY_MIN_PAPERS 3 — 둘째 3을 두지 않는다)편 이상 · 같은 사람 후보는 두 저자를 합쳐서.
- 쓰는 곳은 사람 차례 술어 셋뿐: `AMBIGUOUS_AWAITING_USER`(identity-guards) · `AFFILIATION_AWAITING_USER`(affiliation-review) · `PAIR_AWAITING_USER`
  (pair-awaiting) — 각 술어 = 판단 대기(*_UNRESOLVED — 모듈 안) ∧ 잣대. 그 반쪽 `*_NOT_ASKED`(판단 대기 ∧ ¬잣대)가 /status 한 줄의 수다(`status-data.ts`
  authorNotAsked · `notAskedLine`): `사람에게 묻지 않고 둔 것 — 저자 30명 이상인 논문(팀 보고서)을 빼면 서재 논문이 3편이 안 되는 저자(두 저자는 합쳐서):
  신원 확인 N명 · 지금 소속 확인 N명 · 같은 사람인지 확인 N건`(다 0이면 줄 없음 · 대기열 절 지표 칸 아래 보조 글 · 링크 없음). 검증기 선별은 그대로다(기계는
  서재 3편 이상 저자를 다 본다 — §16.6 다시 찾기도). 저자 페이지는 그대로("확인 전" · "지금 소속: 확인된 기록 없음"). 카드 표(author_merge_candidates)도
  그대로(규칙의 결과). "모름으로 두기" API의 사람 차례 확인도 같은 술어라 묻지 않은 저자에게는 409다(인박스에 없으니 닿지 않는다).
- SQL: 잣대 부질의는 바깥 행을 보지 않는다(비상관 — Postgres가 질의마다 한 번 해시 집합으로 계산 · 신원·소속 OR도 집합 하나를 나눠 쓴다). layout이 매 요청
  부르는 인박스 수(counts.ts — 고치지 않았다: 술어 상수가 바뀌어 따라온다) 실측 11-24(읽기 전용 · 같은 세션에서 옛 술어와 번갈아 11회 중앙값): 저자 수 질의
  2.2 → 2.2ms(잣대가 먼저 걸러 상관 부질의를 덜 돈다) · 같은 사람 수 질의 2.7 → 1.7ms(NOT EXISTS 둘을 덜 돈다). 잣대 부질의만은 행을 모아 세면 6.3ms ·
  자리로 세면 3.5ms.
- 11-24 실DB 새 술어: 신원 2(묻지 않음 85) · 지금 소속 6(21) · 같은 사람 7(122) → 인박스 저자 흐름 15.

## §17 같은 사람 두 행 — 합치기·다른 표기(2026-11-18)

사용자 11-18 승인: S2가 한 사람에게 저자 id를 둘 주면 서재에도 저자 행이 둘이다("A. Askell" 2220750220 · 1편 / "Amanda Askell" 119609682 · 4편,
"Lukasz Kaiser" 2275230678 · 1편 / "Łukasz Kaiser" 40527594 · 3편 등). 자리 한 벌(기관 스펙 §16.6)이 사람을 세고 그 사람의 자리를 잇기 때문에, 갈린
사람은 수를 부풀리고 이력을 둘로 자른다. 결정: 근거가 있으면 합치고, 다르게 적힌 이름은 함께 두되 "단순 덧붙이는 것이 아니라"(출처와 함께). §5.2·§14의
"행 병합은 이번 사이클 밖"을 이 절이 대신한다(행 분할은 여전히 밖).

### 17.1 논문 행의 이름 — 사실(0076)
- `paper_authors.listed_name`·`listed_s2_author_id` = 그 논문의 저자 목록(S2)이 그 자리에 적은 이름 그대로·S2 저자 id(이름만 온 항목은 null).
  팀 이름이 붙어 온 꼴("Gemma Team Aishwarya Kamath")도 글자 그대로다(출처 — 저자 행 이름은 사람 이름 부분, §17.7).
  저자 행 교체(`ingest/paper-authors.ts replacePaperAuthors` — 인입 metadata·재수확·폴백 채움 세 자리)가 넣을 때마다 쓴다. 0076 이전 행은 null·null —
  다음 수확이 채운다(그것을 위해 S2를 따로 묻지 않는다). 합칠 때 옮겨 가는 행의 이름이 비었으면 흡수된 행의 이름을 받는다(다음 수확이 S2 값으로 바꾼다).
- 같은 저자 행으로 풀린 두 자리(S2 id까지 다름)가 한 논문에 오면 첫 자리만 남고(종전 규칙) 경고를 찍는다 — 합쳐 둔 두 행이 한 논문에 함께 적혔다는 뜻(§17.6).

### 17.2 합치기 — 관계 한 줄 + 캐시(`src/authors/merge.ts` · 쓰기 길은 `src/institutions/relations.ts`)
- 관계: `entity_relations` subject author · kind `merged_into` · `object_author_id`(0076 칸 · FK cascade) = 정본 · source `auto`(규칙)|`user`(인박스) ·
  날짜 없음(같은 사람이라는 사실에는 기간이 없다) · 근거 = 규칙의 근거(§17.4 DuplicateEvidence) 또는 `{ decidedIn: "inbox", rule }` + `names` + `moves`
  (옮긴 논문 행 `{paperId, position, filled}` · 옮긴/하나로 접은 관찰 · 정본에 보탠 S2 id · 흡수된 행의 S2 id 전부). 사람의 "다른 사람" 판단은 kind
  `distinct_from`(source user · 주어 = 두 id 중 코드유닛 순 앞). 되돌리기 = 철회(superseded_by = 자기 id) + 근거에 `retracted { at, by }`. 모양 CHECK·
  같은 관계 유일 제약에 object_author_id를 보탰다.
- 캐시 `authors.merged_into_id`(institutions.merged_into_id와 같은 꼴) — 서 있는 merged_into 중 최신. 쓰기는 `relations.ts refreshAuthorMergeCache` 하나.
- 합치기 한 트랜잭션: ① 두 행 잠금 · 가드(둘 다 있고 합쳐지지 않음 · 같은 논문의 두 저자가 아님 · 서 있는 "다른 사람" 판단 없음) ② 논문 행을 정본으로
  (논문 행 잠금 먼저 — replacePaperAuthors와 같은 papers → paper_authors 순) ③ 소속 관찰을 정본으로(`moveAuthorObservations` — 같은 관찰이 이미 서
  있으면 그 행으로 접는다 · 현 소속 캐시 둘을 다시 맞춘다) ④ 흡수된 행의 S2 id를 정본 `s2_id_aliases`에 보탠다 ⑤ 관계 ⑥ 다른 표기 캐시(흡수된 행 먼저).
- 흡수된 행은 남는다: `/authors/<slug>`는 정본(사슬 끝)으로 redirect(?from= 유지) · 저자 API(정체성·되돌리기·소속·갱신·재검증)는 404 ·
  `resolveAuthor`는 어느 경로(S2 id·레거시 승격·이름만)로 와도 합쳐지지 않은 행을 먼저 고르고, 합쳐진 행만 맞으면 정본을 돌려준다(흡수된 행을 되살리거나
  그 행에 새 S2 id를 주지 않는다). 정체성 원장·절(누구인가·궤적)·지표·스냅샷·방문 수는 흡수된 행에 그대로 둔다(그 행의 기록 — 되돌리면 그대로 돌아온다).
- 되돌리기(`undoAuthorMerge`)는 근거로 정확히 되감는다: 옮긴 논문 행 + 합친 뒤 수확이 흡수된 S2 id(listed_s2_author_id)로 정본에 붙인 행을 돌려보내고,
  받은 이름은 그대로면 비우고, 관찰을 돌려보내고(그 논문들에서 정본으로 선 논문 출처 관찰 포함 · 접었던 관찰은 다시 세운다), 보탠 S2 id를 빼고, 관계를
  철회한다. 정본이 그 뒤 다른 저자로 합쳐졌으면 거절한다(쌓은 순서의 반대로). 사람이 되돌린 합치기의 쌍은 규칙이 다시 자동으로 합치지 않는다(카드로 묻는다).

### 17.3 다른 표기 — 파생 캐시(`src/authors/aliases.ts`)
- `authors.aliases`는 캐시이고 쓰기는 `refreshAuthorAliases` 하나다(resolveAuthor의 덧붙이기를 지웠다). 원천 넷: ① 이 저자 논문 행의 이름(listed_name —
  수확과 같은 규칙으로 읽은 사람 이름 부분: 팀 이름이 붙은 꼴은 뒤 부분, 팀·기관 이름 그 자체는 표기가 아니다 · §17.7 · 편수도 같은 읽기로 센다)
  ② 이 저자로 합쳐진 행의 이름·그 행의 캐시(사슬) ③ `identity_aliases`(정체성 층 — 검증기 이름 정규화의 옛 이름·검증기가 낸 다른 이름·사람 되돌리기.
  원장 스냅샷에 `identityAliases`로 남고 되돌리기가 복원한다 — 0076 이전 행은 `aliases`가 그 값) ④ `legacy_aliases`(0076 백필로 얼린 옛 값 — 원장이 들이지
  않은 것, 어느 논문의 표기인지 모른다. 그 저자의 논문 행 중 이름이 아직 없는 것이 남은 동안만 든다). 자기 이름·빈 값은 빼고, 글자 그대로 같은 것만 하나로,
  코드유닛 순. 부르는 곳: 저자 행 교체(그 논문의 지난·이번 저자 전부) · 합치기·되돌리기 · 검증기 apply · 정체성 되돌리기.
- 0076 백필(마이그레이션 안 수기 SQL): 지금 aliases를 원장이 들인 이름(되돌리지 않은 행의 after에 새로 든 것 · 이름을 바꾼 행의 옛 이름) → identity,
  나머지 → legacy로 가른다. aliases 칸은 그대로(그 집합이 둘의 합이라 캐시가 맞다). 11-18 실DB: 560명 601개 → identity 82 · legacy 519.
- 저자 페이지 머리 한 줄(손질 없이 aliases 자리만 바꿈): `다른 표기: A. Askell (논문 1편) · Askell, A.` — 표기마다 그 이름으로 적힌 서재 논문 수(논문 행에서
  본 적 없는 표기는 이름만). 화면 말은 기관 스펙 §17.1 용어집 행 `| 다른 표기: X (논문 N편) | 같은 사람의 다른 이름 표기와 그 이름으로 적힌 서재 논문 수
  (논문 행에서 본 적 없는 표기는 이름만) | 저자 머리 |`(이 브랜치의 기관 스펙에는 §17이 아직 없어 병합 때 그 표에 넣는다).

### 17.4 규칙 — 결정론(`src/authors/names.ts` · `duplicates.ts` · LLM 없음)
- 후보: 서재 저자 행(논문 행 ≥ 1 · 합쳐지지 않음) 중 이름이 이어지는 두 행 — 같은 성 + 이름 꼴 넷(exact 접은 글자 같음 · middle 가운데 이름만 다름 ·
  initial 머리글자 대 전체 · prefix 앞부분 3자+이고 남는 부분 2자+). 접기 = 대소문자·발음 기호(NFKD) + NFKD가 풀지 않는 글자 표(ł ø æ œ ß đ ð þ ı ħ)·
  하이픈·아포스트로피·점. 막음 둘: 머리글자 쪽의 전체 가운데 이름은 빠뜨릴 수 없다 · 머리글자뿐인 둘은 키가 같아도 initial. 같은 논문의 두 저자인 쌍은
  늘 빼고("같은 사람은 한 논문에 두 번 적히지 않는다"), 서 있는 "다른 사람" 판단의 쌍도 뺀다.
- 근거: 가까운 함께 쓴 사람(두 행이 각자 다른 논문에서 같은 사람과 적혔고 두 논문 모두 저자 50명 이하 — CLOSE_TEAM_MAX) · 큰 보고서를 거친 함께 쓴 사람 ·
  같은 기관(첫 쪽 소속이 같은 계열 · 해 ±2) · 같은 조직(바이라인·papers.org까지) · 엇갈림(같은 무렵 ±1년 첫 쪽 소속이 있는데 같은 계열이 없음) · 흔한 이름
  (같은 꼴 행 ≥ 3 — exact 비교 키 / middle 성 + 첫 이름 / initial 성 + 첫 글자 / prefix 성 + 짧은 이름으로 시작 — 또는 우연히 겹칠 기대 수 = 성 행 수 × 같은 꼴
  첫 이름 행 수 ÷ 서재 저자 행 수 ≥ 0.5).
- 조각: close2(가까운 ≥ 2) · close1_inst(가까운 ≥ 1 ∧ 같은 기관) · exact_inst(같은 이름 ∧ 흔하지 않음 ∧ 같은 기관) · org(prefix 아님 ∧ 기대 수 < 0.15 ∧ 함께
  쓴 사람 ≥ 2 ∧ 같은 조직). 결과: auto = 엇갈림 없음 ∧ prefix 아님 ∧ 둘 다 검증 판정 "모호" 아님 ∧ 사람이 되돌린 합치기 없던 쌍 ∧ 조각 ≥ 1(흔한 이름이면 ≥ 2) ·
  card = auto가 아니고 (가까운 ≥ 1 ∨ 같은 기관 ∨ (흔하지 않음 ∧ (함께 쓴 사람 ≥ 2 ∨ 같은 조직))) · none = 그 밖. auto 무리는 무리 안 모든 두 행이 후보이고
  엇갈림·모호·되돌림이 없을 때만 무리째 정본 하나로(사슬을 만들지 않는다), 아니면 카드. 정본: 서재 논문 많은 순 → 검증을 지남 → 접은 글자 수 → 발음 기호가
  있는 쪽(Łukasz) → S2 id 있음 → slug.
- 보정(11-18 실DB, 읽기 전용 복사본): 제안 문턱 "함께 쓴 사람 ≥ 2면 auto"는 저자 100명 넘는 보고서 17편(서재 저자 자리의 60%)에 휩쓸려 585쌍을 합쳤을 것이다 —
  흔한 두 음절 이름까지. 저자 50명 이하 논문을 거친 겹침은 35쌍뿐이었다. 그래서 겹침을 둘로 나눴고(가까운·큰 보고서), 큰 보고서 겹침은 드문 이름에만
  조각(org)이 된다(기대 수 0.15~0.5 띠에 흔한 두 음절 이름과 "J Christopher …"/"Juliette …" 같은 오판이 모였다 — 뒤의 것은 이름 규칙으로 막았다).
  prefix는 서로 다른 사람(한 음절 이름 대 두 음절 이름)이 대부분이라 auto가 없다. 같은 이름(exact)이고 드물면 같은 기관 하나로도 auto(exact_inst).
- 인박스 셋째 카드(저자 흐름 "저자 신원·소속"): 질문 "이 두 저자는 같은 사람인가?" · 두 저자(이름·서재 논문 수·해·제목 3) · 근거 줄(쉬운 말 — 이름 꼴·두 저자
  모두와 함께 쓴 사람·같은 기관과 해·저자 표시 없이 같은 기관·엇갈림·흔한 이름·"같은 논문에 함께 적힌 적 없음") · 행동 [같은 사람 — 합치기]·[다른 사람](둘 다
  무대 [되돌리기] — POST /api/authors/merge merge·undo_merge·distinct·undo_distinct). 카드 재료는 `author_merge_candidates`(규칙이 돌 때마다 통째로 다시 쓰는
  파생) · 대기 술어 `PAIR_AWAITING_USER`(두 행 모두 합쳐지지 않음 ∧ 둘 사이 서 있는 판단 없음 ∧ 사람에게 물을 만함 — 두 저자를 합쳐 팀 보고서를 뺀 서재
  논문 3편 이상, §16.7 · 2026-11-24) 한 벌을 수(counts.ts — 쌍을 센다)와 카드(load-author.ts)가 쓴다. 못 미친 후보는 카드 표에 그대로 두고 /status 한 줄에 센다.

### 17.5 돌리기 — 스크립트 한 번 · s2 잡 회차 끝
- `scripts/merge-duplicate-authors.ts`: 셈만이 기본(같은 트랜잭션을 끝까지 돌리고 되감는다) · `--apply`는 데몬 잠금(advisory 7101)·다른 앱 연결 없음일 때만
  (merge-duplicate-institutions와 같은 규율) · `--json`. 보고: 결과별 수와 예 15개씩 · 합친 행·옮긴 논문 행 · 카드 · OpenAI·Google 계열 사람 수(자리 한 벌
  peopleAt) 앞·뒤. 본체는 `src/authors/duplicate-run.ts runAuthorDuplicates`(잠금 → 바퀴: 재료 → 규칙 → 무리 합치기, 무리가 없을 때까지 최대 4 → 카드 표 교체).
- 새로 갈리는 행: 새 S2 저자 id로 새 행이 생기는 곳은 인입·재수확이고 둘 다 s2 잡 회차에 모이므로, s2 잡 회차 끝(씨앗 적용 뒤)이 같은 함수를 부른다
  (`HarvestFns.authorDuplicates` · 합친 수가 있으면 counters `authorsMerged` "같은 사람 저자 합침" · 던지면 격리된 실패 하나).
- 11-18 실DB 셈만(읽기 전용 연결로 행을 복사한 PGlite에 0076을 적용해 같은 코드로 — 운영 순서와 같다): 서재 저자 7,935행 · 이름이 이어지는 쌍 1,916(같은
  논문의 두 저자라 뺀 쌍 71) · auto 263 · card 135 · none 1,518(그중 같은 이름·드문 이름인데 겹침이 하나도 없는 쌍 48 — 근거가 없어 따로 둔다) · 바퀴 3 ·
  합친 행 268(옮긴 논문 행 279) · 거절 0 · 카드 129. Askell(initial · close1_inst)·Kaiser(exact · org)·Almeida(middle · org)는 auto, Achiam(prefix)은 카드,
  Allamanis("Miltos"/"Miltiadis" — 앞부분 꼴이 아니다)는 후보가 아니다. 사람 수(계열 · 논문에 적힘/온/간/지금 확인): OpenAI 103/6/12/7 → 101/6/13/7 ·
  Google 274/8/15/27 → 269/8/15/27.
- 운영 순서: 테스트·tsc 뒤 커밋 → 데몬 내림 → 백업 → 0076 적용(칸·표 추가 + aliases 백필 — 옛 웹은 그대로 돈다) → 셈만 → 웹 내림 → `--apply` → 웹·데몬 올림.

### 17.6 소비처 — 합쳐진 행
- 논문 행으로 읽는 곳은 그대로 맞다(행이 옮겨졌다): 자리 한 벌의 칸·기관 저자 표(author-counts)·지도·허브·목록·Top·수확 대상·인용 재구축. 관찰은 옮겨져 현 소속
  캐시가 정본에 선다.
- 합쳐진 행을 직접 빼는 곳: 자리 한 벌의 저자 목록과 "같은 이름 행" 셈(positions.ts) · 검증기 버킷 전부(select.ts) · 인박스 신원·소속 술어 · 스포트라이트 저자
  소개·교정 · 저자 API(404)·재검증. 흡수된 행에 남는 것(되돌리기가 그대로 돌려받는다): 정체성 원장·절과 이력·지표·스냅샷·스포트라이트 기준선·방문 수.
- 위험: 합친 뒤 S2가 두 id를 한 논문에 함께 적으면(같은 사람이 아니었다는 뜻) 저자 행 교체가 첫 자리만 남기고 경고를 찍는다 — 되돌리기는 인박스·API로.
  정본의 S2 스냅샷에는 흡수된 S2 id의 논문이 없어 겹침 k/N이 낮아진다(검증기 프롬프트에 보인다).

### 17.7 팀·기관 이름 — 사람이 아니다(2026-11-18)
사용자 11-18 승인("관련해서는 진행해주고"): S2는 기술 보고서의 바이라인을 저자 목록에 싣는다. 새 화면(자리 줄 · 사람 카드)이 그 자리를 사람처럼 세웠다 —
저자 페이지 서재 논문 행 `Gemma Team Aishwarya Kamath 외 208명과`, 저자 행 "OpenAI". 실측(11-18 실DB 읽기 전용 — 저자 8,064행 · 논문 행 9,903):
- 팀·기관 이름이 저자 한 자리 — 저자 행 10(논문 행 13 · 논문 12편): "OpenAI"(GPT-4 Technical Report 0번) · "DeepSeek-AI" 3편 · "Qwen Team" 3편 ·
  "Kimi Team" · "Gemini Team"(S2 id 없음) · "Google DeepMind" · "Physical Intelligence" · "S1-NexusAgent Team" · "Dream Team" · ("Fair at Meta" — 논문 행 0).
  DeepSeek-AI·Qwen Team은 저자 검증까지 받았고(확인 · Qwen Team은 지금 소속 "Alibaba Cloud"까지 — Alibaba "지금 확인된 사람"에 들었다), Physical
  Intelligence 행은 첫 쪽 소속까지 받아 Physical Intelligence "논문에 적힌 사람"에 들었다. 12편 모두 첫 쪽 읽기에 같은 팀 바이라인(kind team)이 있다.
- 팀·기관 이름이 사람 이름 앞에 붙음 — 저자 행 9(논문 행 9): `<팀> Team <사람>` 4행(Gemma Team 둘 · GLM-4.5 Team · Kimi Team — 2편) · `<기관> <사람>`
  5행(OpenAI 셋 — 하나는 논문 행 0 · Nvidia · Qwen). S2가 그 꼴에 저자 id를 따로 준다(같은 사람의 주 S2 id와 다르다).
- **규칙 한 벌**(`src/authors/listed-name.ts readListedAuthor` — 보수적: 사람 이름을 팀으로 읽는 쪽이 더 나쁘다). 원장 = 기관 이름 ∪ 기관에 이어진 표기
  (`loadOrgNames` — 대소문자·공백만 접는다). 팀 낱말 = Team · Lab · Labs · Group · Research.
  - 사람이 아니다(byline): 전체가 원장 이름 · 둘 이상 낱말이고 끝 낱말이 팀 낱말 · 두 낱말이고 첫 낱말이 Team("Team OLMo").
  - 팀 이름이 붙은 사람(이름 = 뒤 부분 · label = 앞 부분): 가운데 팀 낱말 뒤 · 또는 원장 이름 앞부분(긴 것 먼저) 뒤가 사람 이름 꼴(낱말 둘 이상 · 숫자 없음 ·
    낱말마다 대문자나 대소문자 없는 글자로 시작 — 이름 사이 작은 낱말 de · van · al 등은 된다 · 끝 낱말이 팀 낱말 아님 · 전체가 원장 이름 아님).
  - 그 밖은 적힌 글자 그대로 사람. 실DB 8,064행에 돌려 위 19행만 걸린다(사람 이름 오판 0 — "Ai Han" · "Jason Ai" · "AI Institute"는 그대로).
- **적용은 S2 목록이 들어오는 한 자리**(`ingest/paper-authors.ts writeS2Authors` — 인입 metadata · 재수확 · 폴백 채움, 셋 다 이것만 부른다):
  - 팀·기관 이름 자리는 저자 행을 풀지도 만들지도 않고 뺀다 → 논문 행 · 공저자 · 저자 목록 · 사람 수 어디에도 사람으로 서지 않는다. 논문의 팀 바이라인은
    첫 쪽 읽기가 싣는다(기관 스펙 §15.4 · 화면 `팀 이름으로만 적힘` · `논문에는 팀 이름 X만 적힘`) — S2 목록은 바이라인의 둘째 원천이 아니다(같은 사실은 칸 하나).
    사람이 하나도 남지 않는 논문(Qwen3-TTS — S2 목록이 "Qwen Team" 하나)은 저자 행 0이다 — 논문 요약은 수 없이 `논문에는 팀 이름 Qwen Team만 적힘`(기관 스펙 §17.1).
  - 팀 이름이 붙어 온 사람은 뒤 부분 이름으로 resolveAuthor(S2 id 우선 — 그대로)를 부르고, 풀린 행의 이름이 적힌 글자 그대로면(그 꼴로 만들어진 행) 사람
    이름으로 고친다(`renameLabeledAuthor` — 검증기가 고친 이름은 건드리지 않는다 · slug는 그대로 §3.1). 같은 이름의 다른 행(그 사람의 주 S2 id 행)이 있으면
    §17.4 합치기 규칙이 근거로 가른다(이름만으로 남의 행에 붙이지 않는다).
  - 논문 행 이름(listed_name)은 적힌 글자 그대로(출처 · §17.1) · 다른 표기 캐시는 같은 규칙으로 사람 이름 부분만 표기로 친다(§17.3 ①).
  - 위치 = 남은 사람의 순서(팀 이름 자리를 빼고 당긴다 — 0번이 첫 사람이라 서재 목록 1저자 · `N번째 저자`가 사람을 센다). 위치가 바뀌어도 첫 쪽 읽기가 저자
    목록에 기대지 않으면(팀 이름만 적힌 첫 쪽 — 대조 null · 위치 없음 · `readingDependsOnAuthors`) 비우지 않는다(다시 읽을 것이 없다).
- 사람 수: 자리 한 벌(기관 스펙 §16.6)은 서재 논문 행이 있는 저자만 사람으로 센다 — 논문 행이 없는 팀 행에 남은 확인 칸(Qwen Team "Alibaba Cloud")이나 수확이
  다른 S2 id로 옮겨 간 옛 행이 "지금 확인된 사람"에 들지 않는다(팔레트 · 검증 대상 · 스포트라이트 · 합치기 후보와 같은 "서재 저자").
- 칸을 더하지 않았다: 들어오는 자리가 규칙으로 거르고, 이미 있는 팀 행은 논문 행이 빠지면 "서재 저자 아님"으로 갈린다. 팀 행은 지우지 않는다(정체성 원장·절이
  그 행에 있다 — `/authors/<slug>`는 서재 논문이 없는 페이지로 남는다).
- **한 번 정리**(`scripts/clean-team-authors.ts` · 본체 `src/authors/team-cleanup.ts runTeamCleanup`): 셈만이 기본(같은 트랜잭션을 되감는다) · `--apply`는 데몬
  잠금(advisory 7101)·다른 앱 연결 없음일 때만(merge-duplicate-authors와 같은 규율) · `--json`. 같은 규칙을 이미 들어온 논문 행에(0076 이전 행은 저자 행
  이름이 S2가 적은 글자다): 팀·기관 이름 행을 빼고, 팀 이름이 붙은 행의 이름을 고치고 비어 있던 논문 행 이름을 적힌 글자로 채운다. 저자 id는 다시 풀지 않는다 ·
  위치는 앞에서 뺀 팀 이름 수만큼 당긴다(다음 수확이 매길 번호와 같아 그 수확이 목록이 바뀌었다고 읽지 않는다) · 다시 돌리면 0. 논문 행 없는 꼴("OpenAI Josh
  Achiam")은 고치지 않는다(서재 밖 · 고치면 같은 이름 행이 생겨 그 사람을 흔한 이름으로 만든다).
- 11-18 셈(실DB를 읽기 전용 연결로 복사한 PGlite에 같은 코드): 논문 21편 · 뺀 팀 이름 자리 13 · 이름 고친 저자 행 8 · 읽기 원본 비움 1(π*0.6 — 저자 위치를
  가리킨 읽기 · 소속 읽기 잡이 다시 읽는다) · 서재 저자에서 빠진 팀 행 9 · 같은 이름이 된 저자 2쌍(An Yang · Sandhini Agarwal — 합치기 규칙 auto · org: s2 잡
  회차 끝이 합친다) · 사람 수(계열 — 논문에 적힘/지금 확인): Alibaba 지금 확인 4 → 3 · Physical Intelligence 논문에 적힘 56 → 55 · OpenAI · Google · DeepSeek ·
  NVIDIA 그대로. 정리 뒤 GPT-4 Technical Report를 S2 꼴 목록("OpenAI" + 279명)으로 다시 수확해도 목록 그대로 · 읽기 원본 그대로.
- 운영 순서: 테스트·tsc 뒤 커밋(마이그레이션 없음) → 셈만 → 웹·데몬 내림 → 백업 → `--apply` → 웹·데몬 올림.
