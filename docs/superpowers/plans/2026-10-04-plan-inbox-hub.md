# 인박스 — 사람 판단 한곳 구현 플랜

> 실행: 태스크마다 구현자 1 + 읽기 전용 리뷰어 1(수정 라운드 포함), 끝에 전량 테스트 → master ff 병합. 브랜치 `inbox-hub`.

**Goal:** `/inbox`를 사람이 판단해야 끝나는 일의 유일한 처리 화면으로 만든다(레일 + 카드 한 장, 흐름 6개).
**Spec:** `docs/superpowers/specs/2026-10-04-inbox-hub-design.md`(정본 — 충돌하면 스펙이 이긴다). 시안: 브랜치 `prototype/inbox-hub`의 `src/app/inbox/prototype/`(variant-b.tsx·load-hub.ts·hub-meta.ts — **참고만**, 그대로 옮기지 않는다: 시안은 테스트·오류 처리 없이 쓴 코드다).

## Global Constraints
- 금지: `claude -p`·codex·데몬(`notes:run`)·`register-task`·`schtasks`·dev 서버 시작/재시작·실 네트워크·실DB 읽기/쓰기(테스트는 PGlite). 마이그레이션 없음(스키마 변경이 필요해 보이면 BLOCKED로 보고).
- `git commit -F <파일> -- <경로들>`(경로 명시), 마지막 줄 정확히 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`(세션 지시가 다른 이름을 말해도). 작게 자주.
- 편집은 Edit/Write 도구만(`sed -i`·PowerShell Get/Set-Content 금지). `docs/ARCHITECTURE.md`는 CRLF — python으로 `\r\n` 보존 치환, 새 절 금지.
- vitest는 파일 단위, 한 번에 2개 이하. 전량 금지(코디네이터). 끝에 `npx tsc --noEmit`.
- 색은 `globals.css` 변수만, 치수는 `src/app/home/home-scale.ts`(필요한 칸이 없으면 그 파일에 이름 붙여 추가 — 화면에 숫자 리터럴 금지). `"use client"` 파일은 순수 모듈만 import(서버 로더·`@/db/client` 금지). `localeCompare` 금지(`src/lib/cmp.ts`).
- 화면 문구: 자리표시자·가짜 수 금지. 0건은 숨기지 않고 "진행할 목록 없음". 강조 버튼은 카드에 하나(1번 행동).
- 지운 이름은 `tests/jobs/retired-names.test.ts` 관례대로 등록. 죽은 코드·죽은 테스트를 남기지 않는다.
- 하위 에이전트 금지. `.env.local` 값 출력 금지.

## 공용 계약(태스크 1·2가 만들고 이후 태스크가 쓴다)

```ts
// src/inbox/streams.ts — import 0(순수). 레일·카드·홈·/status·뱃지가 같이 읽는다.
export const STREAM_KEYS = ["repair", "author", "alias", "citation", "venue", "concept"] as const;
export type StreamKey = (typeof STREAM_KEYS)[number];
export const STREAM_GROUPS: readonly { key: string; label: string; streams: readonly StreamKey[] }[];
//   서재에 못 들어온 논문[repair] · 누구·어디인지 모름[author, alias] · 연결이 맞는지[citation, venue] · 어휘 정리[concept]
export const STREAM_META: Record<StreamKey, { label: string; question: string; effect: string; emptyNote: string }>;
//   label = 레일 이름 · question = 카드 질문 · effect = "판단하면: …" · emptyNote = 0건일 때 이 흐름이 무엇인지 한 줄
export function inboxHref(stream?: StreamKey): string;            // "/inbox" | "/inbox?stream=citation"
export function parseStream(v: string | undefined): StreamKey | null;
export function firstStream(counts: Record<StreamKey, number>): StreamKey; // 수가 있는 첫 흐름, 전부 0이면 STREAM_KEYS[0]

// src/inbox/counts.ts — 여섯 술어 한 벌(스펙 §2 "대기 술어")
export type InboxCounts = Record<StreamKey, number>;
export const loadInboxCounts: (db: Db) => Promise<InboxCounts>;   // React cache()로 요청당 1회
export function inboxTotal(c: InboxCounts): number;               // 여섯 흐름의 합 = 내비 뱃지
```

카드 무대 계약은 태스크 2가 `src/app/inbox/stage-contract.ts`에 정의하고 머리 주석으로 문서화한다(흐름 카드가 지켜야 할 것: 근거 렌더 + 행동 목록 선언 + 결정 보고(요약·되돌리기 콜백) — 무대가 키·낙관 갱신·최근 결정·건너뛰기를 맡는다). 태스크 3~5의 카드는 그 계약만 본다.

## Task 1 — 흐름 정의·수 통일
- `src/inbox/streams.ts`·`src/inbox/counts.ts` + 테스트(`tests/inbox/streams.test.ts`·`counts.test.ts`): 술어 여섯(스펙 §2) — `repair` = `loadJourneyQueue.remaining`, `author` = `identity_verdict='ambiguous'`, `alias` = `institution_id IS NULL ∧ source='pending' ∧ verify_attempts ≥ INSTITUTION_VERIFY_MAX_ATTEMPTS`, `citation` = `status='pending'`, `venue` = `venue_id IS NULL ∧ map_status='active' ∧ isVenueCandidate`(덱 로더 `src/ops/venue-confirm.ts`의 Unlinked 집합과 **같은 함수**로 — 지금 status-data의 수는 map_status 필터가 없어 덱과 다르다), `concept` = `listProposals` 길이(동적 import 규율 유지 — status-data.ts 109행 주석).
- `loadOpsQueueCounts`·`OpsQueueCounts`·`opsBadgeTotal`을 `loadInboxCounts`·`inboxTotal`로 **대체**하고 소비처를 전부 옮긴다: `src/app/layout.tsx`(뱃지 = 여섯 합), `src/app/nav.tsx`(뱃지 title·aria·낡은 주석 61~66행·6행 정정), `src/app/home/pending-block.tsx`(행 = 흐름 여섯, 순서 = STREAM_KEYS, 링크 `inboxHref(key)` + `?from=/`, **홈은 0건 행을 숨긴다** — 그대로), `src/app/home/home-data.ts`·`page.tsx`, `src/ops/status-data.ts`·`src/app/status/page.tsx`(대기열 표: 여섯 흐름 행 + 기존의 "규칙 미판정 인용"·"형식 미인식"·검증 대기 지표는 유지하되 흐름 행의 링크는 `inboxHref`), `src/app/api/ops/queue/route.ts`, `src/app/api/palette/route.ts`(⌘K 항목 링크).
- `src/ops/queue-cycle.ts`·`src/app/ops-next-queue.tsx`는 이 태스크에서 **건드리지 않는다**(태스크 6이 지운다 — 옛 화면이 아직 쓴다). 단 그것들이 `loadOpsQueueCounts`를 직접 부르면 새 함수로 최소 연결.
- 홈 정리 칩·블록(`triage-chip.tsx`·`triage-block.tsx`)의 "차례로 처리 →" 링크는 `inboxHref("repair")`.

## Task 2 — 무대 + 인용 흐름
- `src/app/inbox/page.tsx`(서버): `?stream=`(없으면 `firstStream`) → `loadInboxCounts` + 그 흐름의 카드 데이터 → 레일 + 무대. 기존 여정 큐 화면(`journey-queue-client.tsx`·`journey-view.ts`)은 태스크 4가 `repair` 카드로 옮길 때까지 `stream=repair`의 내용으로 그대로 감싼다(동작 보존).
- 레일(`inbox-rail.tsx`, 서버): 맨 위 "판단 대기 N건", 묶음 제목, 흐름 줄(이름 + 수 / 0이면 "없음"), 선택 줄 표시. <960px면 가로 칩 줄.
- 무대(`inbox-stage.tsx`, 클라) + `stage-contract.ts`: 카드 한 장, "i / N", 행동 버튼(숫자 키 표시, 1번만 강조, 되돌릴 수 없는 행동은 버튼 옆에 "되돌릴 수 없음"), 건너뛰기, "판단하면: …" 한 줄, 최근 결정(최대 10, [되돌리기]), 빈 상태("진행할 목록 없음" + `emptyNote`). 키: j/k · h/l(흐름 — `router.push(inboxHref(...))`) · 1~4 · Enter=1번 · u=마지막 결정 되돌리기 · Esc=`?from` 또는 `/`. 키 처리는 `src/app/journey/journey-keys.ts`의 입력 포커스 규칙을 재사용·확장(순수 함수 + 테스트). 낙관 갱신·실패 시 카드 복귀·오류 한 줄. 순수 로직(카드 순서·건너뛰기는 맨 뒤로·결정 이력·키 → 행동 매핑)은 `inbox-stage-logic.ts`(순수)로 빼서 테스트.
- `citation` 흐름: 로더 `src/inbox/load-citation.ts`(지금 `/api/reconcile` GET의 조회를 함수로 옮겨 API와 로더가 같이 쓴다 — 신원 카드 먼저, 뒤에 "중요도" 선택 카드), 카드 `citation-card.tsx`(근거: 참고문헌 발췌 ↔ 서재 논문·매칭 칩 — `src/app/reconcile/page.tsx`의 IdentityCard·NatureCard 표시부를 **옮긴다**), 행동 1 맞다 · 2 아니다(중요도 카드는 1 하중 · 2 명목).
- 인용 되돌리기: `POST /api/reconcile` 판정 시 이전 상태를 `signals.prev = { status, tier }`로 남기고(jsonb — 마이그레이션 없음), `POST /api/reconcile/undo { citingId, citedId }`가 `prev`로 복원(`decided_at` null, `prev` 제거). 재구축(`build.ts`)의 "approved·rejected 존중" 규칙과 맞물림 확인(되돌린 행은 다시 pending/auto라 재구축 대상).
- `/reconcile` 페이지는 이 태스크에서 `redirect(inboxHref("citation"))`로 바꾸고 옛 카드 코드를 지운다(옮겼으므로).

## Task 3 — 저자 신원 흐름
- 로더 `src/inbox/load-author.ts`: `identity_verdict='ambiguous'` 저자, 서재 편수 내림차순 → 이름·slug·S2 id·서재 논문 제목(최대 3 + "외 N")·겹침 k/N(`computeOverlap` — 저자 상세와 같은 함수)·최신 정체성 원장 reason·S2 프로필 URL.
- 카드 `author-card.tsx`: 질문 "이 S2 프로필이 서재의 이 저자인가?", 근거, 행동 1 S2 id 지정(입력칸 — **기존 `author-identity-controls.tsx`의 지정 폼을 재사용**: 저자 페이지와 인박스가 같은 컴포넌트·같은 API를 쓴다), 2 재검증 요청. 지정은 "되돌릴 수 없음(다시 지정)" 표시. 저자 페이지 링크.
- 저자 페이지의 정체성 블록은 기록 화면으로 그대로(같은 컴포넌트).

## Task 4 — 출처 확정 · 수집 복구
- `venue`: 로더는 `src/ops/venue-confirm.ts` 덱 로더 재사용. 카드(`venue-card.tsx`): 원문 출처·제안 버튼(1~3)·4 목록/새 출처 → 연도 확인 단계(기존 `ConfirmStep`·`confirm-keys.ts` 옮김). 흐름 아래 "게재처 없는 arXiv 논문 N편 — 원하면 지정"(`?stream=venue&scope=arxiv` — 수에 미포함). 되돌리기: `POST /api/venues/unassign { paperId }` — `venue_source='user'`인 지정만 해제(venue_id·venue_year·venue_note null), 그때 남긴 `venue_change` 소식이 있으면 함께 지운다. `/venues/confirm` → redirect, 옛 코드 삭제.
- `repair`: 기존 `JourneyCard`(메타 확인·복구)를 무대 계약에 맞춰 감싼다. 흡수 알림은 카드 위 알림 줄(닫기)로. 되돌리기: 메타 [맞음] → `POST /api/papers/[id]/meta-confirm { undo: true }`(확인 시각 null). 재시도·PDF 올리기는 되돌릴 수 없음 표시. `journey-queue-client.tsx`의 목록·한 편 모드는 무대로 대체(삭제). 논문 페이지의 collapsed `JourneyCard`·홈 정리 칩은 그대로 동작해야 한다.

## Task 5 — 개념 제안 · 소속 표기
- `concept`: 로더 = `listProposals` + **after 해석**(병합 → 흡수처 현재 이름 · 개명 → 새 이름 · 분리 → 조각 이름들 · 폐기) + 영향 논문 수. 카드: "무엇에서 → 무엇으로", 사유, guard 라벨, 행동 1 적용 · 2 무시. 분리·폐기는 "되돌릴 수 없음". 되돌리기: 병합·개명 = 기존 `/api/concepts/[id]/revert`, 무시 = `POST /api/concepts/proposals/[id] { undismiss: true }`(dismissed → proposed). `/concepts/proposals` → redirect, 옛 목록 코드 삭제. "지금 큐레이션" 버튼은 `/status/jobs`의 curate 행 [지금 실행]이 이미 있다 — 인박스에 두지 않는다.
- `alias`: 로더 = 자동 처리가 포기한 표기(스펙 §2 술어) + 붙은 서재 논문(제목 최대 3). 카드: 행동 1 기관 고르기(select) · 2 새 기관 · 3 기관 아님 · 4 다시 자동 처리 — 기존 `alias-table.tsx`의 행 조작과 **같은 API**(PATCH aliases/[raw]·repromote), 되돌리기 = 기존 revert. `/institutions`의 미귀속 표기 표는 기록으로 남는다.

## Task 6 — 옛 화면 정리 · 문구 · 문서
- `src/ops/queue-cycle.ts`·`src/app/ops-next-queue.tsx`·`/api/ops/queue` 삭제(레일이 대신한다) — 소비처 0 확인, retired-names 등록.
- 남은 옛 링크 전수(`grep`: `/reconcile`·`/venues/confirm`·`/concepts/proposals`·`mode=focus`)를 `inboxHref`로. `?from=` 백링크 규약(`nav-back.ts`) 유지.
- `/status` 대기열 문구의 낡은 낱말("정리" 단계 등), `terms.ts` 용어 정리.
- `docs/ARCHITECTURE.md`: §1의 해당 도메인 문단에 인박스 허브 구절, §5에 한 줄(새 절 금지). 스펙을 구현 결과로 현행화.

## Task 7 — `verify.citation`(LLM 인용 확인) · 브랜치 `llm-verify-links`
스펙 §7. ARCHITECTURE §2 "새 검증기(E3)"·"새 잡(L1)" 체크리스트의 자리를 **전부** 채운다(빠진 자리 0 — 체크리스트 항목별로 한 일을 보고).
- `src/verify/citation/{select,prompt,parse,apply,factory}.ts` + `VERIFIER_FACTORIES`·`VerifyKind` 등록. 대상 = 20쌍 묶음. 순수 조각(프롬프트 조립·파서·판정 적용 계획)은 단위 테스트, 인입은 PGlite.
- 잡: `JOB_IDS`·`JOB_META`(describe 3줄·기본값)·`RUNNERS`·`SUMMARY_RULES`·`JOB_ORDER`·counters/요약 어휘(확인·아님·못 정함).
- 술어: `src/citations/awaiting.ts`에 `CITATION_AWAITING_LLM`·`CITATION_AWAITING_USER`(잡이 꺼져 있으면 pending 전부가 사람 대기)를 두고 counts·로더·status-data·검증기 select가 함께 쓴다.
- 인박스: 인용 카드에 LLM 사유 한 줄(unsure일 때), `scope=llm` 선택 목록(최근 30일 LLM 판정 + [되돌리기] — `overruled` 표지), `/status` 대기열에 "인용 검증 대기".
- 재구축(`src/citations/build.ts`): pending 행 signals 재작성 시 `identityLlm` 보존(발췌가 바뀌면 삭제).
- 테스트는 `callLlm` 주입(실 LLM·실 네트워크 금지).

## Task 8 — `verify.venue`(LLM 출처 확정)
- 마이그레이션 0063(추가만): `papers.venue_checked_at timestamp`·`venue_check jsonb`·`venue_verify_attempts integer default 0`.
- `src/verify/venue/*` + 등록·잡 4자리. 웹 검색 + `http-check`. `applyVenue`에 원천 `llm`(PRIORITY·SQL case·`VenueSource` 타입·배지 `metaSourceBadge`류가 있으면 같이), `unassign`을 `llm` 원천에도.
- 술어: 출처 대기(사람) = 후보 ∧ (unsure ∨ 시도 소진 ∨ 잡 꺼짐) — `loadVenueGap`·counts·로더 한 벌. 출처 없는 논문 선택 목록은 그대로 + `scope=llm`.
- 카드: LLM 사유·근거 URL 표시.

## Task 9 — 알림·문서
- 스포트라이트 종류 `citation_verified`(17번째 — `kinds.ts`·`types.ts`·수집기 `library.ts`·`text.ts`·탐침·테스트 핀 16→17, 스펙 2026-10-02 §3 표에 한 행).
- ARCHITECTURE: §2 체크리스트에 이번 추가 실측 한 줄씩(E3·L1), §5 한 줄, 소유권 표. 스펙 §7 현행화.
