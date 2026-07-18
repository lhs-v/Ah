# venue 정본화 구현 플랜 (스펙 §9)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (인라인 실행 — 같은 세션).

**Goal:** venue의 단일 정본(venues 테이블)을 세우고, S2 publicationVenue·ai-conferences 두 채널을
우선순위 있는 공급자로 배선해 "NeurIPS 2025 · oral" 수준의 라벨을 자동 유지한다.

**Why (§9 배경):** 현재 venue는 papers.venue 원문 문자열 하나로, ①S2 정식명(길어서 안 읽힘)·
②S2 자체 비일관("Advances in NeurIPS 35")·③시드 수기("arXiv 2023" 잔존)가 섞인 파편 상태.
약칭·유형·수상 라벨 없이는 출처 이동 카드(다음 항목)·venue 렌즈가 설 자리가 없다.
"어디서 나오는가"는 사용자의 명시 목적 — 그 기반 데이터가 이 작업이다.

**Architecture:** 정본 1곳(venues + papers.venueId/venueYear/venueNote/venueSource) + 공급자 2
(feeder — 자기 저장소 없음). 우선순위 게이트(conferences=3 > s2=2 > seed=1)는 applyVenue 한
함수에만 존재. 외부 상태(학회 목록·리비전)는 conference_syncs 수확 테이블에 격리(§6.5 ②).
papers.venue 원문 문자열은 출처 보존용으로 유지(표시는 venueId 우선, 없으면 원문 폴백).

**실측 검증 완료(07-18):** S2 publicationVenue={id,name,type,alternate_names(NeurIPS·NIPS),url} /
HF datasets-server `/filter?where="arxiv_id"='…'` 동작 / hub API sha·lastModified로 리비전 감지.

---

## 파일 구조

- 수정: `src/db/schema.ts` — venues·conferenceSyncs 테이블 + papers 4컬럼 / `drizzle/0022_*.sql`
- 신설: `src/ingest/venues.ts` — 정본 관리(pickShortName·upsertVenueFromS2·applyVenue 우선순위 게이트)
- 신설: `src/ingest/conferences.ts` — CWC 목록·HF sha·rows 페이징·/filter 단건·harvestConferences
- 수정: `src/ingest/semantic-scholar.ts` — FIELDS+publicationVenue·PaperMeta 확장
- 수정: `src/ingest/harvest.ts`(재수확)·`src/ingest/steps.ts`(업로드 metadata 배선 + venue 스텝)
- 수정: `src/app/api/cron/weekly/{logic,route}.ts` — conferences 스텝(github 뒤)
- 수정: 허브·서재의 venue 표시 — venues 조인 라벨("NeurIPS 2017 · oral"), venueId 없으면 원문 폴백
- 테스트: `tests/ingest/venues.test.ts`·`tests/ingest/conferences.test.ts` + harvest/steps/weekly 기존 확장

## 설계 확정

1. **venueId null = 미게재(arXiv 직행)** — 가짜 venue 행 금지. 카드·렌즈는 null을 자기 범주로 집계.
2. **venues.slug = 약칭 소문자 정규화** — S2와 conferences가 같은 학회를 같은 행으로 수렴하는 키.
   pickShortName: alternate_names 중 12자 이하·영대문자 비중 최고 우선, 없으면 name.
3. **venueYear = 게재 인스턴스 연도** — conferences 채널만 확정 제공(ICLR **2025**). S2는 미제공
   (null → 표시 폴백은 publicationDate 연도). 사유: arXiv 연도≠학회 연도(10월 제출→차년 게재).
4. **applyVenue 우선순위 게이트**: 강한 소스가 이미 썼으면 약한 소스는 무시. 같은 소스는 갱신
   (S2 재수확·학회 리스캔의 최신화). venueNote(oral/spotlight/poster)는 conferences 전용.
5. **백필 = harvestConferences 최초 실행** — conference_syncs가 비어 있으니 전 학회가 "신규"로
   전량 스캔(학회당 rows 페이징 ~25요청). 이후 주간은 목록 1 + sha 10요청, 변경 시만 리스캔.
6. **업로드**: metadata 스텝이 S2 publicationVenue를 자연 처리(스텝 추가 없음). conferences
   단건은 venue 스텝(cwc 뒤·실패 무해) — conference_syncs에 오른 학회들에 /filter ~10요청.
   ⚠ 스텝 변경 = instrumentation 워커 핫리로드 불가 — dev 재시작 필요(함정 ⑤).

## Task 1: 스키마 + 마이그레이션 0022
- venues(id·slug unique·shortName·fullName·kind[conference|journal|workshop|other]·s2VenueId·url)
- conferenceSyncs(slug PK·hfDataset·sha·shortName·year·paperCount·syncedAt)
- papers += venueId(uuid FK venues.id)·venueYear(int)·venueNote(text)·venueSource(text)
- drizzle-kit generate → 0022 → migrate. 테스트 DB(PGlite) 스키마 자동 반영 확인.

## Task 2: venues.ts (TDD)
- pickShortName 순수 함수 테스트: NeurIPS 사례(["Neural Inf Process Syst","NeurIPS","NIPS"]→"NeurIPS")·
  대안 없음→name·저널("Nature"→"Nature").
- upsertVenueFromS2: s2VenueId 우선 조회→slug 폴백→생성. applyVenue: 우선순위 게이트 4케이스
  (빈자리 쓰기·강한 소스 우위·약한 소스 무시·동일 소스 갱신).

## Task 3: S2 배선
- FIELDS += publicationVenue, toPaperMeta 매핑(널 안전). harvestPaper·steps metadata에서
  meta.publicationVenue → upsertVenueFromS2+applyVenue(source 's2'). 기존 venue 텍스트 유지.

## Task 4: conferences.ts (TDD — fetch 주입 목)
- 순수: parseConferenceList(CWC json)·rowsToArxivMap(rows json → arxivId→{type})·matchLibrary.
- harvestConferences(db, deps{list,sha,rows,filter}, opts{maxScans}): 목록→sha 비교→신규/변경만
  rows 페이징 스캔→서재 arxiv_id 조인→venues upsert+applyVenue('conferences', year, type)→syncs 갱신.
- resolveVenueForPaper(db, deps, paperId): 업로드 단건 — syncs의 학회들에 /filter.

## Task 5: 파이프라인 배선
- weekly conferences 스텝(github 뒤)·수동 /api/harvest {conferences:true}·업로드 venue 스텝.
- 표시: 허브·서재 venue 라벨 조인(shortName+venueYear+venueNote, 폴백 원문).

## Task 6: 실행·검증·리뷰
- migrate → dev 재시작(스텝 변경) → S2 재수확 일부로 venues 채움 확인 → harvestConferences
  1회(백필) → 실측: venueId 채움 수·oral 라벨 수·"arXiv.org" 잔존이 null로 남는지.
- G2식 검증 쿼리 + 4관점 리뷰 패널 → 수정 → 커밋.

## Self-Review
- §9 전 항목 매핑: 정본 원칙=T1·2, 우선순위=T2, 조인 비용 재설계=T4(5), 채널 2종=T3·4,
  소비자(카드·이벤트)는 다음 백로그 항목 — 이 플랜 범위 아님 ✓
- venueYear 의미(게재 인스턴스)와 폴백 규칙 명문 ✓ / 시드는 원문 폴백으로 강등(공급 중단) ✓
