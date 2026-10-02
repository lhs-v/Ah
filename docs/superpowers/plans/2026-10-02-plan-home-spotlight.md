# 홈 재설계 — 스포트라이트 모듈 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 홈을 모듈 축 `src/spotlight/`(후보를 잡이 만들고 → 요청 시 고르고 → 홈이 그린다)로 다시 세우고, 홈 배치를 시안 D(왼쪽 = 스포트라이트 + 목록, 오른쪽 = 읽기 → 판단 대기 → 업로드)로 바꾼다.

**Architecture:** 데몬의 14번째 잡 `spotlight`(LLM 없음)가 종류별 수집기 → 거르기 → 기본 점수 → `spotlight_cards` upsert·만료를 한다. 홈 요청은 카드·조절·방문을 읽어 신선도·본 횟수·내 조절·안 가본 곳을 곱하고, 첫 장 최고점 + 가중 비복원 추첨으로 덱(최대 8)을, 점수순으로 목록을 만든다. 클라이언트는 덱을 회전시키며 노출·클릭·조절·방문을 API로 기록한다. 운영 경보와 판단 대기는 카드가 아니라 요청 시점 로더다.

**Tech Stack:** Next.js 16(App Router) · React 19 · Drizzle + Postgres 17(테스트는 PGlite `createTestDb`) · Vitest. 새 의존성 없음.

**Spec:** `docs/superpowers/specs/2026-10-02-home-spotlight-design.md` — 플랜과 스펙이 어긋나면 스펙이 정본이다. 프로토타입(버리는 코드, 참고용): 브랜치 `prototype/home-spotlight`의 `src/app/home/prototype/*` — `git show prototype/home-spotlight:<경로>`로 읽는다. 복사해 오지 말고 스펙의 규칙대로 다시 쓴다.

## Global Constraints

- 실행 금지: `claude -p`·codex·데몬(`notes:run`)·`register-task`·`schtasks`·dev 서버 시작/재시작·실 네트워크·실 DB 쓰기·`npm run db:migrate`. 테스트 DB는 `createTestDb()`(`tests/helpers/db`)뿐. 마이그레이션은 `npm run db:generate -- --name <이름>`으로 **생성만**(적용은 코디네이터).
- 커밋: `git add` 경로 열거(`.claude/`·`storage/`·`output/`·`.superpowers/` 절대 금지, `-A`/`.` 금지) · `git commit -F <파일>`(BOM 금지 — bash `printf`/heredoc) · 메시지 마지막 줄 정확히 `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`.
- 소스 편집은 Read/Edit/Write 도구 또는 bash(python)만 — PowerShell Get/Set-Content 금지. `docs/ARCHITECTURE.md`는 무접촉(코디네이터 몫).
- 검증: 태스크 관련 파일만 `npx vitest run <경로...>`(한 번에 대여섯 파일, 동시에 두 vitest 금지 — PGlite OOM) + `npx tsc --noEmit`. 전량 실행은 코디네이터.
- 새 색·새 글자 크기 금지: 색은 기존 CSS 변수(`--bg`·`--surface`·`--border`·`--text`·`--muted`·`--link`·`--ok`·`--err`·`--accent-gold`)와 `src/anchors/palette.ts`(`hueForPosition`·`RESIDUAL_HUE`)만. 홈 치수는 `src/app/home/home-scale.ts` 표에만 추가한다(컴포넌트에 매직 넘버 금지 — `tests/home/home-scale.test.ts` 규율).
- 스포트라이트의 수치(종류 기본값·반감기·요인 범위·덱 크기·장당 시간)는 **`src/spotlight/kinds.ts`·`score.ts`·`select.ts`의 이름 붙은 상수**로만 둔다. 값은 스펙 §3·§4 그대로:
  - 종류 기본값: concept_merge 1.0 · concept_rename 0.7 · concept_new 0.6 · definition_change 0.4 · author_corrected 0.5 · institution_change 0.5 · citation_surge 0.9 · citation_milestone 0.8 · venue_rank 0.6 · author_profile 0.5 · gap 0.6 · unopened_hub 0.45 · author_move 0.4 · anchor_bridge 0.4 · why_note 0.7 · highlight 0.7
  - 반감기(일): library 5 · world 3 · mine 7 · discovery 없음(null)
  - 크기 0.6~1.6 · 드묾 0.4~1.0(1/√n) · 거리 1.0~1.5 · 확인 가치 1.0~1.2 · 본 횟수 0.5^seen·클릭 ×0.2·발견 갈래 14일 원복 · 내 조절 0.25~2.0(덜 ×0.5·더 ×1.5) · 안 가본 곳 ×1.15(발견 갈래만) · 추첨 바닥 0.05 · 만료 = 신선도 < 0.02
  - 덱 최대 8 · 장당 시간 `clamp(6000, 2000 + 글자 수×1000/6, 12000)`ms · 노출 = 2초 이상 · 페이드 150/75ms
- `"use client"` 파일은 순수 모듈·타입만 import(DB·node 모듈 금지). `src/spotlight/`의 순수 모듈(`kinds`·`types`·`filters`·`score`·`select`·`text`)은 DB·네트워크·`Math.random`·`Date.now()` 0 — 시각과 난수는 인자로 받는다.
- 결정론: 동률 정렬은 `src/lib/cmp.ts`(`cmpStr`) — `localeCompare` 금지. 은퇴 이름 트립와이어(`tests/**/retired-names*`)를 지킨다.
- API 계약: 경로 대상 없음 = 404 `{ error: "not_found" }`, 본문 형식 오류 = 400, 모든 라우트·페이지 `export const dynamic = "force-dynamic"`. 클라이언트 fetch는 `src/app/api-call.ts`의 `apiCall`만.
- 구현자는 하위 에이전트를 띄우지 않는다. 리뷰는 코디네이터가 보낸다. 주석·커밋 메시지는 한국어, 주변 코드의 주석 밀도를 따른다(왜를 적는다).

**실행 순서:** 묶음 1(브랜치 `spotlight`): Task 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8 → [코디네이터: 전량 테스트·병합·0059 적용·데몬 재시작·실측]. 묶음 2(브랜치 `home-d`): Task 9 → 10 → 11 → 12 → [코디네이터: 전량 테스트·1440×900 실측·병합].

## File Structure

```
src/spotlight/
  kinds.ts            종류 16·갈래 4의 정본 표(import 0)                       [T1]
  types.ts            CardDraft · Card · CardFactors · ScoredCard · 종류별 payload [T1]
  store.ts            세 표의 유일한 읽기·쓰기 입구                             [T1]
  score.ts            기본 점수 요인 + 요청 시 요인(순수)                        [T2]
  filters.ts          보여 주면 안 되는 것 제거(순수)                            [T2]
  text.ts             카드 재료 → 화면 문장(순수)                               [T2]
  select.ts           buildDeck · buildFeed · dwellMs(순수)                     [T3]
  collectors/ctx.ts   CollectCtx · Collector 타입 · 공용 헬퍼                    [T4]
  collectors/library.ts   concept_merge·concept_rename·concept_new·definition_change·author_corrected·institution_change [T4]
  collectors/world.ts     citation_surge·citation_milestone·venue_rank·author_profile [T5]
  collectors/discovery.ts gap·unopened_hub·author_move·anchor_bridge             [T6]
  collectors/mine.ts      why_note·highlight                                     [T6]
  collectors/index.ts     COLLECTORS 목록 한 벌                                  [T4, T5·T6이 추가]
  run.ts              잡 한 회차 + spotlightHasWork                              [T7]
  load.ts             loadScoredCards · loadDeck · loadFeed                      [T8]
  alerts.ts           loadHomeAlert(카드 아님)                                   [T9]
src/db/schema.ts      spotlight_cards · spotlight_prefs · entity_visits          [T1]
drizzle/0059_spotlight.sql                                                       [T1 생성]
src/jobs/{ids.ts,registry-meta.ts,registry.ts,runners/spotlight.ts,summary.ts}   [T7]
src/events/paper-events.ts + S2 수확 방출 지점(citation_milestone)               [T5]
src/app/api/spotlight/{deck,seen,click,feedback,reset}/route.ts                  [T8]
src/app/spotlight/{page.tsx,spotlight-table.tsx}                                 [T8]
src/app/api/visits/route.ts · src/app/visit-beacon.tsx · 상세 페이지 6곳          [T10]
src/app/home/{spotlight-card.tsx,spotlight-list.tsx,spotlight-stage.tsx,alert-row.tsx,pending-block.tsx} [T11]
src/app/home/{home-scale.ts,home-layout.tsx,status-line.tsx} · src/app/page.tsx · globals.css [T11·T12]
삭제(T12): src/app/home/{observation-banner.tsx,banner-data.ts,today-feed.tsx,revisit-quote.tsx} + 그 테스트
```

## Interfaces(태스크 사이의 계약 — 이름·형을 바꾸지 않는다)

```ts
// ── src/spotlight/kinds.ts (import 0) ─────────────────────────────────────────
export const FAMILIES = ["library", "world", "discovery", "mine"] as const;
export type Family = (typeof FAMILIES)[number];
export const KIND_IDS = [
  "concept_merge", "concept_rename", "concept_new", "definition_change", "author_corrected", "institution_change",
  "citation_surge", "citation_milestone", "venue_rank", "author_profile",
  "gap", "unopened_hub", "author_move", "anchor_bridge",
  "why_note", "highlight",
] as const;
export type KindId = (typeof KIND_IDS)[number];
export function isKindId(x: unknown): x is KindId;
export type KindMeta = { id: KindId; family: Family; base: number; label: string; auto: boolean; halfLifeDays?: number | null; seenRecoverDays?: number }; // 선택 칸 = 종류별 예외(R4)
export const KIND_META: Record<KindId, KindMeta>;            // label = 화면 종류 낱말("개념 병합" 등), auto = LLM·큐레이터가 한 변경
export const FAMILY_HALF_LIFE_DAYS: Record<Family, number | null>; // library 5 · world 3 · mine 7 · discovery null
export const FAMILY_GLYPH: Record<Family, string>;           // ◆ ↗ ○ ✎
export const FAMILY_LABEL: Record<Family, string>;           // "서재가 바뀜" · "바깥 변화" · "서재 안 발견" · "내 기록"
export const SUBJECT_KINDS = ["paper", "method", "task", "author", "institution", "benchmark", "external"] as const; // benchmark = 방문 기록 전용(R1)
export type SubjectKind = (typeof SUBJECT_KINDS)[number];
export const CARD_STATUSES = ["active", "expired", "dismissed"] as const;
export type CardStatus = (typeof CARD_STATUSES)[number];
export const SEEN_MIN_MS = 2000;                                // 노출·방문으로 치는 최소 체류(R6)
export function visitKey(kind: SubjectKind, id: string): string; // `${kind}:${id}` — store.ts가 재수출(R3)

// ── src/spotlight/types.ts ────────────────────────────────────────────────────
/** 종류별 문장 재료 — 수집기가 채우고 text.ts가 읽는다. 문장이 아니라 값이다. */
export type PayloadOf = {
  concept_merge:      { fromName: string; toName: string; papers: number };
  concept_rename:     { fromName: string; toName: string; papers: number };
  concept_new:        { name: string; papers: number; firstPaperTitle: string | null };
  definition_change:  { name: string; ratio: number };                 // 바뀐 글자 비율 0~1
  author_corrected:   { name: string; papers: number };
  institution_change: { name: string; detail: string; papers: number }; // detail = "승격" | "재지정: A → B" 등 짧은 낱말
  citation_surge:     { title: string; from: number; to: number; citedInLibrary: number };
  citation_milestone: { title: string; threshold: number; to: number };
  venue_rank:         { title: string; line: string };                 // line = paper_events.title(완성문)에서 논문 제목을 뗀 변화 부분
  author_profile:     { name: string; hIndexDelta: number | null; newPapers: number; enteredTop10: number; papers: number };
  gap:                { title: string; citedBy: number };
  unopened_hub:       { title: string; citedInLibrary: number; citations: number | null };
  author_move:        { name: string; fromInst: string; toInst: string; papers: number };
  anchor_bridge:      { name: string; subject: "paper" | "method"; anchorA: string; anchorB: string; shareA: number; shareB: number };
  why_note:           { title: string; note: string; addedAt: string }; // ISO
  highlight:          { title: string; quote: string };
};
export type CardPayload<K extends KindId = KindId> = PayloadOf[K];

/** 수집기 출력 — 아직 점수 전. */
export type CardDraft<K extends KindId = KindId> = {
  key: string;                 // `${kind}:${대상 id 또는 식별자}:${판별자}` — 같은 일은 같은 키
  kind: K;
  subjectKind: SubjectKind;
  subjectId: string | null;    // external은 null
  payload: PayloadOf[K];
  href: string;
  anchorKey: string | null;    // 앵커 id | "residual" | null
  occurredAt: Date;
  magnitudeRaw: number;        // 종류별 원값(스펙 §3 표의 "크기" 열)
  verify: number;              // 1.0~1.2
  paperIds: string[];          // 거리 계산용 연결 논문
  actor: "llm" | "user" | "system"; // filters가 user를 뺀다
  subjectAlive: boolean;       // 목적지가 살아 있나(폐기·흡수면 false)
};
export type CardFactors = { kind: number; magnitude: number; rarity: number; distance: number; verify: number };
export type ScoredDraft = CardDraft & { family: Family; factors: CardFactors; baseScore: number };

/** 저장 행. */
export type Card = {
  id: string; key: string; kind: KindId; family: Family;
  subjectKind: SubjectKind; subjectId: string | null;
  payload: CardPayload; href: string; anchorKey: string | null;
  occurredAt: Date; factors: CardFactors; baseScore: number; status: CardStatus;
  seenCount: number; lastSeenAt: Date | null; clickedAt: Date | null;
  createdAt: Date; updatedAt: Date;
};
export type LiveFactors = { freshness: number; seen: number; pref: number; novelty: number };
/** score = baseScore × freshness × seen × pref × novelty · feedScore = baseScore × freshness × pref (본 횟수 할인 없음) */
export type ScoredCard = Card & { live: LiveFactors; score: number; feedScore: number };

/** 화면으로 내려가는 직렬화형(Date → ISO, 문장 조립 끝). */
export type CardView = {
  id: string; kind: KindId; family: Family; kindLabel: string; glyph: string; auto: boolean;
  subject: string; payload: string; delta: { text: string; tone: "up" | "down" } | null; reason: string;
  href: string; anchor: { name: string; hue: string } | null;
  occurredAt: string; visited: boolean; dwellMs: number;
};

// ── src/spotlight/store.ts ────────────────────────────────────────────────────
export async function upsertCards(db: Db, drafts: ScoredDraft[], now: Date): Promise<{ inserted: number; updated: number }>; // 노출 칸(seen_count·last_seen_at·clicked_at)·dismissed 상태는 건드리지 않는다. expired였던 키가 다시 나오면 active로 되살린다
export async function expireMissing(db: Db, keepKeys: string[], kinds: KindId[], now: Date): Promise<number>; // kinds에 속한 active 카드 중 keepKeys에 없는 것을 expired로(수집기가 실패한 종류는 kinds에서 빼 넘긴다). dismissed는 유지
export async function listCards(db: Db, opts?: { statuses?: CardStatus[] }): Promise<Card[]>; // 기본 ["active"]
export async function getCard(db: Db, id: string): Promise<Card | null>;
export async function markSeen(db: Db, ids: string[], now: Date): Promise<number>;
export async function markClicked(db: Db, id: string, now: Date): Promise<boolean>;
export async function setCardStatus(db: Db, id: string, status: "active" | "dismissed"): Promise<boolean>;
export async function loadPrefs(db: Db): Promise<Map<KindId, number>>;
export async function bumpPref(db: Db, kind: KindId, action: "less" | "more"): Promise<number>; // 반환 = 새 배수(0.25~2.0 clamp)
export async function clearPref(db: Db, kind: KindId): Promise<void>;
export async function bumpVisit(db: Db, kind: SubjectKind, id: string, now: Date): Promise<void>;
export async function loadVisits(db: Db): Promise<Map<string, number>>; // 키 = `${kind}:${id}`
export function visitKey(kind: SubjectKind, id: string): string;
export async function resetRecords(db: Db): Promise<void>; // 노출 칸 0·null, prefs·entity_visits 비움, dismissed → active

// ── src/spotlight/score.ts (순수) ─────────────────────────────────────────────
export const MAGNITUDE_RANGE = [0.6, 1.6] as const; export const RARITY_MIN = 0.4; export const DISTANCE_MAX = 1.5; export const VERIFY_MAX = 1.2;
export const SEEN_DECAY = 0.5; export const CLICKED_FACTOR = 0.2; export const SEEN_RECOVER_DAYS = 14;
export const PREF_RANGE = [0.25, 2.0] as const; export const PREF_LESS = 0.5; export const PREF_MORE = 1.5;
export const NOVELTY_BOOST = 1.15; export const EXPIRE_FRESHNESS = 0.02;
export function magnitudeFactor(raw: number, medianRaw: number): number;
export function rarityFactor(sameKindCount: number): number;
export function distanceFactor(sig: { isAnchorEntity: boolean; visits: number; flaggedPaper: boolean; hasHighlight: boolean }): number;
export function scoreDrafts(drafts: CardDraft[], sig: (d: CardDraft) => { isAnchorEntity: boolean; visits: number; flaggedPaper: boolean; hasHighlight: boolean }): ScoredDraft[]; // 종류별 중앙값·장수로 magnitude·rarity를 매기고 baseScore를 곱한다
export function freshness(kind: KindId, occurredAt: Date, now: Date): number;
export function isExpired(kind: KindId, occurredAt: Date, now: Date): boolean;
export function seenFactor(card: Pick<Card, "kind" | "seenCount" | "lastSeenAt" | "clickedAt">, now: Date): number;
export function noveltyFactor(card: Pick<Card, "kind" | "subjectKind" | "subjectId">, visits: Map<string, number>): number;
export function halfLifeOf(kind: KindId): number | null;         // R4
export function seenRecoverDaysOf(kind: KindId): number | null;  // R4
export function scoreLive(cards: Card[], ctx: { now: Date; prefs: Map<KindId, number>; visits: Map<string, number> }): ScoredCard[];
export function nextPref(current: number, action: "less" | "more"): number;

// ── src/spotlight/filters.ts (순수) ───────────────────────────────────────────
export function filterDrafts(drafts: CardDraft[]): { kept: CardDraft[]; dropped: { key: string; why: "user" | "dead_subject" | "duplicate" }[] }; // actor=user 제거 · subjectAlive=false 제거 · 같은 key 중복은 occurredAt 최신 하나

// ── src/spotlight/text.ts (순수) ──────────────────────────────────────────────
export type CardText = { subject: string; payload: string; delta: { text: string; tone: "up" | "down" } | null; reason: string };
export function cardText(card: Pick<Card, "kind" | "payload">): CardText;
export function cardChars(t: CardText): number; // subject + payload + delta + reason 글자 수(장당 시간 재료)

// ── src/spotlight/select.ts (순수) ────────────────────────────────────────────
export const DECK_MAX = 8; export const WEIGHT_FLOOR = 0.05;
export const DWELL_MIN_MS = 6000; export const DWELL_MAX_MS = 12000; export const DWELL_BASE_MS = 2000; export const DWELL_CHARS_PER_SEC = 6;
export function buildDeck(cards: ScoredCard[], rng: () => number, max?: number): ScoredCard[];
export function buildFeed(cards: ScoredCard[], max?: number): ScoredCard[];
export function dwellMs(chars: number): number;

// ── src/spotlight/collectors/ctx.ts ───────────────────────────────────────────
export type CollectCtx = { db: Db; now: Date; anchors: AnchorsView /* @/anchors/load */; visits: Map<string, number> };
export type Collector = { kinds: KindId[]; name: string; collect: (ctx: CollectCtx) => Promise<CardDraft[]> };
// collectors/index.ts
export const COLLECTORS: Collector[]; // library · world · discovery · mine 순

// ── src/spotlight/run.ts ──────────────────────────────────────────────────────
export type SpotlightRunSummary = { collected: number; kept: number; inserted: number; updated: number; expired: number; failedCollectors: string[] };
export async function runSpotlight(db: Db, deps: { now: Date; collectors?: Collector[]; onCollectorFailure?: (name: string, e: unknown) => void }): Promise<SpotlightRunSummary>;
export async function spotlightHasWork(db: Db, now: Date): Promise<boolean>;

// ── src/spotlight/load.ts ─────────────────────────────────────────────────────
export async function loadScoredCards(db: Db, now: Date): Promise<ScoredCard[]>;
export async function toCardViews(db: Db, cards: ScoredCard[], visits: Map<string, number>): Promise<CardView[]>; // 앵커 이름·색, 문장, dwellMs, visited
export async function loadDeck(db: Db, now: Date, rng: () => number): Promise<CardView[]>;
export async function loadFeed(db: Db, now: Date): Promise<CardView[]>;
export async function loadHomeSpotlight(db: Db, now: Date, rng: () => number): Promise<{ deck: CardView[]; feed: CardView[] }>; // 한 번 읽어 둘 다

// ── src/spotlight/alerts.ts ───────────────────────────────────────────────────
export type HomeAlert = { severity: "action" | "info"; label: string; text: string; href: string; more: number }; // label = "실패 중"·"데몬 정지"·"참고" 등 등급 낱말, more = 외 N건
export function pickAlert(found: Omit<HomeAlert, "more">[]): HomeAlert | null; // 순수: action 먼저, 같은 등급은 스펙 §6 표 순서
export async function loadHomeAlert(db: Db, now: Date): Promise<HomeAlert | null>;
```

## 코디네이터 판정(2026-10-02 — 태스크 본문·Interfaces와 어긋나면 **이 절이 이긴다**)

초안 네 벌을 합치며 생긴 불일치, 초안자 메모, 플랜 검사(2026-10-02, R24~R39)에 대한 판정이다. 구현자는 자기 태스크에 걸린 판정을 본문보다 먼저 적용한다.

| # | 걸린 태스크 | 판정 |
|---|---|---|
| R1 | 1·10 | `SUBJECT_KINDS`에 `"benchmark"`를 더한다(스펙 §7이 벤치마크 상세 페이지도 방문 기록 대상으로 적었다). `bumpVisit`·`/api/visits`·`VisitBeacon`은 6곳(논문·개념·태스크·저자·기관·벤치마크). 수집기는 benchmark 대상을 만들지 않는다. Task 10의 "5곳만" 단언 테스트는 6곳으로 |
| R2 | 1·2 | Task 1이 `score.ts`를 조절 부분(`PREF_*`·`nextPref`)만으로 먼저 만들고 Task 2가 같은 내용을 포함한 전문으로 완성한다 |
| R3 | 1 | `visitKey`는 import 0인 `kinds.ts`에 정의하고 `store.ts`가 재수출한다(순수 `score.ts`가 DB 모듈을 import하지 않게) |
| R4 | 1·2·6 | **종류별 반감기·원복 주기**: `KindMeta`에 선택 칸 `halfLifeDays?: number \| null`·`seenRecoverDays?: number`를 둔다. 반감기 = `KIND_META[k].halfLifeDays`가 정의돼 있으면 그것, 없으면 `FAMILY_HALF_LIFE_DAYS[family]`. `why_note`·`highlight`는 `halfLifeDays: null`(감쇠·만료 없음 — 수집기가 더 내지 않으면 `expireMissing`이 닫는다). 본 횟수 원복 주기 = `seenRecoverDays`가 있으면 그것(`highlight` 7 · `why_note` 14), 없으면 발견 갈래 14, 그 밖은 원복 없음. `score.ts`에 `halfLifeOf(kind): number \| null`·`seenRecoverDaysOf(kind): number \| null`을 두고 `freshness`·`isExpired`·`seenFactor`가 이 둘만 읽는다. Task 6 수집기는 두 종류의 `occurredAt`을 실제 시각(담은 날·하이라이트 시각)으로 넣는다 |
| R5 | 2·4·5 | 비율형 크기 원값은 **퍼센트(×100)** 로 넘긴다: `definition_change` = 바뀐 비율×100, `citation_surge` = (to−from)÷from×100. `magnitudeFactor`는 원값 0을 받아야 한다(`+1` 평활식 그대로) |
| R6 | 1·10·11 | 노출·방문의 "2초"는 `kinds.ts`의 `SEEN_MIN_MS = 2000` 한 벌. `VisitBeacon`과 `spotlight-rotation.ts`가 이것을 import한다(각자 상수를 만들지 않는다) |
| R7 | 10·11 | `po:nolog` 판정은 Task 10이 만드는 `src/app/no-log.ts` 한 벌. Task 11의 `spotlight-rotation.ts`는 `NOLOG_KEY`·`isNoLog`를 만들지 않고 이 모듈을 쓴다 |
| R8 | 8·11 | `home-scale.ts`의 `LIST_ROW_H`·`LIST_TIME_W`와 `format-time.ts`의 `fmtRecent`는 Task 8이 추가한다. Task 11은 다시 추가하지 않고 쓴다(Task 11 본문의 해당 단계는 "이미 있으면 건너뛴다") |
| R9 | 8·11·12 | 용어는 Task 8이 `terms.ts`에 더한 키(`spotlight` = "서재 소식", `pending` = "판단 대기")를 쓴다. Task 11·12의 리터럴 상수는 이 키로 바꾼다 |
| R10 | 8·11 | 화면 계약: `GET /api/spotlight/deck` 응답 = `{ deck: CardView[] }` · click 라우트는 `req.json()`으로 읽는다(`sendBeacon` JSON Blob과 `apiCall` 둘 다 통과) · `/spotlight` 표의 각 행에 `id={card.id}` · `CardView.href`에는 `?from`이 **없다**(화면이 `withFrom`을 붙인다) |
| R11 | 7 | 잡 모드는 `batch` + `runRound`(주기 잡은 하루 단위 주기만 통과해 "다음 판정에 돈다"가 불가능). 기본 `perHour: 12`. registry 테스트의 "runRound ⇔ periodic"·cheapBacklog 목록에 spotlight 예외를 명시한다 |
| R12 | 7 | `hasWork`는 마지막 ok 회차의 `started_at` 기준(회차가 읽는 동안 쓰인 행을 놓치지 않게), 표마다 `limit 1` |
| R13 | 4·5·6·7 | 수집기는 종류(또는 한 질의를 나누는 종류 묶음) 단위 13개. 갈래 순서(library → world → discovery → mine)는 유지하고 16종이 정확히 한 번씩 나온다는 테스트를 둔다 |
| R14 | 4 | `institution_change`는 초안의 규칙(자동 승격 중 raw 소속 문자열 첫 도착 + 24시간 이후의 것)을 쓴다. `definition_change`는 개념·태스크만, `user_edit` 행도 읽어 `actor: "user"`로 싣는다(거르기가 뺀다) |
| R15 | 6 | 발견 갈래 문턱(상위 10·인용한 서재 논문 최소 2편·개념 다리의 연결 논문 최소 4편 등)은 초안 값을 이름 붙은 상수로 둔다 |
| R16 | 8 | `POST /api/spotlight/reset` 본문 `{}` = 전체 초기화, `{kind}` = 그 종류 조절만 초기화(`clearPref`). `seen`은 없는 카드를 세지 않고 `{updated}`를 돌려준다(404 아님). `restore`는 dismissed만 되살린다 |
| R17 | 9 | 실패 판정 어휘(`failed`·`aborted`)는 `src/jobs/status-vocab.ts`의 `FAILING_STATUSES` 한 벌 — `failingJobsView`와 `loadHomeAlert`가 같이 쓴다 |
| R18 | 11 | 스포트라이트 카드 안의 간격은 `GAP.inner`(8)만 쓴다(4px 같은 표 밖 간격 금지). 대상이 2줄일 때 `SPOTLIGHT_H = 168`에 안 들어가면 높이를 8 단위로 올린다(184). 최종 값은 코디네이터의 1440×900 실측으로 확정하고 스펙 §5의 상수 줄을 맞춘다 |
| R19 | 11 | 조작 버튼의 DOM 순서는 멈춤/재생 → 이전 → 다음 → 메뉴이고 **카드 안 탭 순서의 첫 번째**다(대상 링크보다 앞). 화면 위치는 메타 줄 오른쪽 |
| R20 | 12 | `HomeLayout` 슬롯은 7개(`alert`·`status`·`spotlight`(카드+목록 한 덩어리 — 무대가 함께 그린다)·`read`·`pending`·`triage`·`upload`). 덱 0장이면 `spotlight={null}` → 읽기 블록이 왼쪽 열로 올라간다 |
| R21 | 12 | 상태 줄은 "대기열 N"을 빼되 **`/status` 진입로를 남긴다**: `논문 N편 · 이번 주 +M · 운영 상태 →`(같은 `--muted`, `/status` 링크 — 감사 A96이 만든 진입로 유지) |
| R22 | 12 | `page.tsx`의 스포트라이트·경보·판단 대기 로더는 실패해도 그 자리만 비우고 서버 로그 한 줄(`console.warn`)을 남긴다 — 홈은 떠야 한다. 읽기 재료(`loadHomeData`) 실패는 삼키지 않는다 |
| R23 | 12 | 삭제 범위는 초안대로 넓힌다(소비처가 0이 되는 `home-data`의 회고 인용 필드·`arrival-grid.ts`와 그 테스트 포함, `countRecentEvents`는 소비처 0일 때만). `src/journey/queue.ts`의 `cache()` 감싸기 허용 |
| R24 | 11 | **`fmtRecent`는 Task 8의 것 하나**(`fmtRecent(d, now): { text; abs }` + `RECENT_REL_MS`). Task 11은 `format-time.ts`·`tests/home/format-time.test.ts`를 손대지 않는다(Step 1의 format-time 블록, Step 3의 format-time 삽입, `RECENT_MS` 전부 생략). `timeLabel`은 `const r = fmtRecent(d, now); return { text: r.text, title: r.abs };`. Step 3의 home-scale 삽입 블록에서 `LIST_ROW_H`·`LIST_TIME_W` 두 줄은 빼고 넣는다(중복 export는 tsc 오류) |
| R25 | 10 | 비콘 구조 테스트의 허용 import에 `@/spotlight/kinds`를 더한다. `VISIT_MIN_VISIBLE_MS`는 만들지 않고 `SEEN_MIN_MS`를 쓰며, 테스트는 `SEEN_MIN_MS === 2000`을 본다 |
| R26 | 11 | `spotlight-rotation.ts`에서 `SEEN_AFTER_MS`·`NOLOG_KEY`·`isNoLog`를 만들지 않고 회전 테스트의 해당 it도 쓰지 않는다. 무대는 `no-log.ts`의 판정 함수(Task 10이 내보내는 이름 그대로)와 `SEEN_MIN_MS`(kinds)를 쓴다. `home-structure.test.ts`: rotation의 기대 import는 `["@/app/format-time","@/app/nav-back","@/spotlight/kinds"]`, `ALLOWED`에 `@/app/no-log`·`@/app/terms`·`@/spotlight/kinds`를 더한다 |
| R27 | 1·2 | R4 구현 주의: `halfLifeOf`는 `meta.halfLifeDays !== undefined ? meta.halfLifeDays : FAMILY_HALF_LIFE_DAYS[meta.family]`(`??` 금지 — null이 갈래 값으로 떨어진다). Task 1 `KIND_META`: why_note `{ halfLifeDays: null, seenRecoverDays: 14 }`, highlight `{ halfLifeDays: null, seenRecoverDays: 7 }`. Task 2 테스트: `freshness("why_note", 7일 전)`의 기대는 1, why_note·highlight의 `isExpired`가 3650일 뒤에도 false, `seenFactor` 원복 경계(highlight 7일·why_note 14일·발견 갈래 14일·그 밖 원복 없음) it를 둔다. Task 4 `lookbackStart`는 `FAMILY_HALF_LIFE_DAYS`를 직접 읽지 않고 `halfLifeOf(kind)`를 쓴다 |
| R28 | 4·5 | R5 적용 자리: Task 4 definition_change의 `magnitudeRaw`는 `ratio * 100`(테스트 기대도 `ratio * 100`, `payload.ratio`는 0~1 그대로). Task 5 citation_surge는 `from > 0 ? ((to - from) / from) * 100 : 100`(테스트 기대 0.3 → 30) |
| R29 | 8 | R10 적용 자리: Task 8의 deck 라우트·주석·테스트에서 응답 키 `cards`를 전부 `deck`으로(`NextResponse.json({ deck })`, 테스트는 `(await res.json()).deck`) |
| R30 | 1·10 | R1 적용 자리: Task 1 `kinds.test`의 `SUBJECT_KINDS` 기대와 `kinds.ts` 값 모두 `["paper","method","task","author","institution","benchmark","external"]`. Task 10: `src/app/benchmarks/[slug]/page.tsx`의 `<main …>` 바로 안에 `<VisitBeacon kind="benchmark" id={detail.benchmarkId} />`를 넣고 Files·`git add`·it.each에 더한다. "벤치마크에는 없다" it는 지우고, `/api/visits`의 400 본문 목록에서 benchmark를 빼며 허용 종류 반복에 benchmark를 더한다(여섯 종류) |
| R31 | 12 | R21 적용 자리: `HomeStatusLine`은 `논문 N편 · 이번 주 +M · <Link href="/status" style={{ color: "inherit" }}>운영 상태 →</Link>`(항상 표시, `?from` 없음). 테스트는 `href="/status"` 포함과 "대기열" 부재를 본다. 스펙 §5 요소 1은 이 판정대로 고쳐졌다 |
| R32 | 11 | R18 적용 자리: 카드 안의 `GAP.inner / 2` 다섯 곳을 전부 `GAP.inner`로 바꾸고 `SPOTLIGHT_H`는 168을 유지한다(테스트 그대로). 넘침은 내용 div의 `overflow: hidden`. 184로 올릴지는 코디네이터의 실측 뒤 별도 커밋 |
| R33 | 9 | `alerts.ts`는 `@/jobs/view`를 정적 import하지 않는다(view → registry → 러너 전부가 홈 번들 경로에 실린다). `const { daemonLockHeld, pausedUntilOf } = await import("@/jobs/view")`로 `loadHomeAlert` 안에서 읽는다(`src/ops/status-data.ts`의 동적 import 관례) |
| R34 | 7 | `spotlightHasWork`의 "새 행"은 카드를 바꿀 수 있는 행만 센다: `method_revisions` 전부 · `entity_revisions` action ∈ {update, user_edit} · `author_identity_revisions` action ∈ {correct, revert} · `institution_alias_revisions`는 자동 승격·되돌림 행(건너뜀 기록 제외) · `paper_events` 전부. (no_change·verify·skip 행에 반응하면 enrich·verify가 도는 동안 시간당 상한까지 헛돈다.) run.test의 해당 기대를 이 규칙으로 |
| R35 | 1 | `venue_rank`의 화면 낱말은 "출처·순위 변동"(감사 B5 A98 — "게재처" 대신 "출처" 한 낱말) |
| R36 | 8 | `/spotlight`의 숨긴 카드 목록은 종류 → 대상 이름순(코드유닛)으로 정렬한다(`updated_at`은 잡이 회차마다 덮어써 "최근에 숨긴 순서"를 말하지 못한다). 주석도 그렇게 |
| R37 | 8·11 | 잔여·앵커 없음의 표시: `toCardViews`는 `anchorKey`가 null이거나 `"residual"`이면 `anchor: null`을 내린다. 카드·목록은 `anchor`가 null이면 막대를 `RESIDUAL_HUE`로 칠하고 메타 줄에는 앵커 점·이름 없이 근거 조각만 쓴다("잔여"라는 낱말을 홈에 띄우지 않는다) |
| R38 | 7 | Task 7 registry-meta 테스트 조각의 자리: 기본값 조각은 잡별 기본값 표를 단언하는 it에, 단위 조각은 단위 낱말 표를 단언하는 it에 넣는다(파일을 읽어 같은 형상의 기존 줄 옆에) |
| R39 | 전체 | 스펙과의 의도된 차이(스펙을 이 판정대로 고쳤다): 로더 이름 `loadScoredCards`(스펙 초안의 `loadAllCards`) · `DECK_MAX`는 `select.ts`에만 · why_note 본 횟수 원복 14일 · 상태 줄의 "운영 상태 →" 링크 · `reset {kind}` · 본문의 줄 번호는 앞 태스크의 삽입으로 밀릴 수 있으니 **내용으로 찾는다** |
| R40 | 2·4·5·6 | **근거 조각은 종류 낱말을 되풀이하지 않는다**(Task 2 리뷰 I1 — 스펙 SP11 "근거 없이 텍스트만 보여 주는 것은 실패"). `PayloadOf`에 재료를 더한다: `definition_change += papers: number`(그 개념·태스크의 연결 논문 수) · `author_corrected += overlapK: number \| null; overlapN: number \| null`(검증 근거의 겹친 논문 k/n) · `venue_rank += citedInLibrary: number` · `anchor_bridge += papers: number`(개념 = 연결 논문 수, 논문 = 서재 내 피인용 수) · `highlight += at: string`(ISO, 밑줄 친 시각). 근거 조각: definition_change "논문 N편에 연결" · author_corrected "겹친 논문 k/n편으로 확인"(없으면 "외부 프로필과 다시 맞춤") · venue_rank "서재 N편이 인용"(0이면 근거 조각 빈 문자열) · anchor_bridge 개념 "논문 N편에 연결"·논문 "서재 N편이 인용" · highlight "YYYY-MM-DD에 밑줄" · concept_new에 첫 논문이 없으면 빈 문자열 · citation_surge의 서재 인용이 0이면 "+N.N% 증가". **근거 조각이 빈 문자열이면 화면은 메타 줄에 앵커만 쓴다** |
| R41 | 2·6 | why_note·highlight의 날짜는 연도를 포함한다(`YYYY-MM-DD` — 감쇠가 없어 해를 넘겨 뜰 수 있다). Task 6 수집기는 공백뿐인 메모·인용을 카드로 내지 않는다 |
| R42 | 5 | `venue_rank`의 `line`은 화살표 앞뒤에 공백을 둔다("#3 → #1" — 다른 종류의 "이전 → 이후"와 같은 모양) |
| R43 | 7 | `run.ts`는 숨긴(dismissed) 카드의 키를 가진 초안을 `scoreDrafts`에 넘기기 전에 뺀다(드묾·중앙값은 활성 카드 기준 — 스펙 §3). 숨긴 카드의 행은 그대로 남는다(upsert·expire 대상에서도 제외) |
| R44 | 8 | `toCardViews`는 카드 한 장의 문장 조립이 던지면 그 장만 빼고 계속한다(깨진 payload 하나가 홈의 스포트라이트 전체를 비우지 않게) |
| R45 | 4 | `institution_change`는 **결정이 바뀐 것만** 카드다: 원장 행의 `before_id`가 있고 `after_id`와 다를 때(재지정). 첫 결정(`before_id` null — 실측 47건 전부, 적재분의 밀린 승격)과 같은 기관을 다시 고른 행은 내지 않는다. R14의 "+24시간" 규칙은 이것으로 대체한다. 키는 `institution_change:<after_id>:<로컬 날짜>`로 묶어 같은 날 같은 기관으로 간 여러 raw를 한 장으로(occurredAt = 마지막 행) |
| R46 | 6 | **방문 기록이 비어 있는 동안 거짓을 말하지 않는다**(Task 6 리뷰 I4 — 배포 직후 `entity_visits`는 비어 있어 이미 읽은 논문도 "안 열어 봄"이 된다). `unopened_hub`의 종류 낱말은 "서재의 중심 논문", 변화 값은 "서재 N편이 인용", 근거 조각은 "방문 기록 없음 · 피인용 M"(피인용 수가 없으면 "방문 기록 없음"). `author_move` payload에 `year: string \| null`(도착 연도 — 현재 소속 꼬리면 null)을 더하고 근거 조각은 "YYYY년 이동 · 서재 N편"(연도 없으면 "서재 N편") |
| R47 | 8 | `loadScoredCards`는 **요청 시점에** 방문으로 풀린 카드를 뺀다: `unopened_hub`·`why_note`는 대상 방문 수가 1 이상이면 제외(잡이 다시 돌기 전에도 "방문 기록 없음" 카드가 남지 않게). 목록·덱 둘 다 |

---

### Task 1: 스키마 · kinds · types · store

스펙 §2(표 3개 · 모듈 구조)와 §3(종류 16종 표)을 옮긴다. 이 묶음의 **커널**이다. 종류 정본(`kinds.ts`)과 형(`types.ts`)이 없으면 점수·선택·수집기가 설 자리가 없고, 저장소(`store.ts`)가 없으면 잡과 API가 쓸 곳이 없다.

**Files:**
- Create: `src/spotlight/kinds.ts`(순수 상수, import 0) · `src/spotlight/types.ts`(순수 타입, `./kinds` 타입만) · `src/spotlight/store.ts` · `src/spotlight/score.ts`(**조절 부분만** — `PREF_RANGE`·`PREF_LESS`·`PREF_MORE`·`nextPref`. Task 2가 전문으로 바꾼다. 초안자 메모 1) · `drizzle/0059_spotlight.sql` + `drizzle/meta/0059_snapshot.json` + `drizzle/meta/_journal.json`(생성 — 손으로 쓰지 않는다)
- Modify: `src/db/schema.ts`(import 두 줄 + 파일 끝에 표 3개)
- Test: `tests/spotlight/kinds.test.ts` · `tests/spotlight/store.test.ts`

**Interfaces:**
- Consumes: `Db`(`@/db/client`) · `isUuid`(`@/lib/uuid`) · drizzle `pgTable`·`real` 등
- Produces:
  - `src/spotlight/kinds.ts`: `FAMILIES` · `Family` · `KIND_IDS` · `KindId` · `isKindId` · `KindMeta` · `KIND_META` · `FAMILY_HALF_LIFE_DAYS` · `FAMILY_GLYPH` · `FAMILY_LABEL` · `SUBJECT_KINDS` · `SubjectKind` · `CARD_STATUSES` · `CardStatus` — 골격 그대로 + **`visitKey(kind: SubjectKind, id: string): string`**(여기서 정의, `store.ts`가 같은 이름으로 재수출 — 순수 `score.ts`가 DB 모듈을 import하지 않게. 초안자 메모 2)
  - `src/spotlight/types.ts`: `PayloadOf` · `CardPayload` · `CardDraft` · `CardFactors` · `ScoredDraft` · `Card` · `LiveFactors` · `ScoredCard` · `CardView` — 골격 글자 그대로
  - `src/db/schema.ts`: `spotlightCards` · `spotlightPrefs` · `entityVisits`
  - `src/spotlight/store.ts`: `upsertCards` · `expireMissing` · `listCards` · `getCard` · `markSeen` · `markClicked` · `setCardStatus` · `loadPrefs` · `bumpPref` · `clearPref` · `bumpVisit` · `loadVisits` · `visitKey`(재수출) · `resetRecords` — 골격 시그니처 그대로
  - `src/spotlight/score.ts`(이 태스크 분): `PREF_RANGE` · `PREF_LESS` · `PREF_MORE` · `nextPref(current, action)`

**배경(구현자가 모르는 것):**
- `src/db/schema.ts:2`가 pg-core import 한 줄이다. `real`이 아직 없다(지금은 `doublePrecision`만 쓴다). 스펙 §2가 `base_score real`·`multiplier real`로 정했으므로 `real`을 더한다.
- `src/db/schema.ts:3-7`: 어휘 정본은 **상대 경로**로 읽는다(`../jobs/ids`·`../anchors/vocab`). drizzle-kit이 schema를 번들할 때 `@/` 별칭을 못 푼다. 그래서 `kinds.ts`는 import 0이어야 하고(`tests/db/anchor-schema.test.ts`의 vocab 순수성 핀과 같은 관례), `types.ts`는 `import type … from "./kinds"`만 쓴다(타입 import는 번들에서 지워진다).
- 표 관례: 표 위 `//` 주석으로 왜를 적는다. text enum은 `text("kind", { enum: ARR })`이고 값을 더해도 DDL이 없다(`schema.ts:1176-1180`). 인덱스는 세 번째 인자 배열에 쓴다. 유일 인덱스는 `uniqueIndex("anchors_kind_entity_uq")`(`schema.ts:960`), 일반 인덱스는 `index("job_runs_job_started_idx")`(`schema.ts:1152`)가 본보기다. jsonb는 `.$type<T>()`(`schema.ts:1136`·`:1245`). `defaultNow()`는 INSERT 전용이라 upsert의 갱신 경로에서는 시각을 손으로 넣어야 한다(`schema.ts:1202-1203`).
- 테스트 DB: `createTestDb()`(`tests/helpers/db.ts:7-17`)는 `drizzle/*.sql`을 **파일명 정렬로 전부** PGlite에 적용한다. 그래서 0059가 생성되기 전에는 store 테스트가 `relation "spotlight_cards" does not exist`로 실패하고, 생성 뒤에는 따로 할 일 없이 새 표가 보인다. 순서는 이렇다: 스키마 수정 → `npm run db:generate -- --name spotlight` → store 테스트.
- 스키마 표 목록 테스트: `tests/db/`에 **전체 표 목록을 단언하는 테스트는 없다**(확인함 — `anchor-schema.test.ts:150-153`은 지정한 다섯 표의 존재만, `tests/jobs/retired-names.test.ts:167-176`은 은퇴 표의 부재만 본다). 갱신 단계는 없다.
- 마지막 마이그레이션은 `0058_daemon_heartbeat`(`drizzle/meta/_journal.json` idx 58)다. 생성 이름은 `0059_spotlight.sql`이 된다.
- drizzle-orm 0.45: `inArray(col, [])` → `false`, `notInArray(col, [])` → `true`(`node_modules/drizzle-orm/sql/expressions/conditions.js:73-89`). `expireMissing`의 빈 `keepKeys`는 "전부 닫기"로 올바르게 동작한다. 빈 `kinds`는 함수 앞에서 0을 돌려준다.
- `ON CONFLICT … DO UPDATE SET`에서 기존 행 칸은 `${table.col}`로, 새 값은 `excluded.<snake_col>`로 읽는다. 본보기는 `src/jobs/heartbeat.ts` `markDaemonTick`(`greatest(${daemonHeartbeat.tickAt}, excluded.tick_at)`).
- 형식이 틀린 uuid를 uuid 칸 질의에 넘기면 PG 캐스트가 던져 500이 된다. 거르개는 `isUuid`(`src/lib/uuid.ts`) 하나다.
- `real`(float4)은 `0.36` 같은 값을 왕복하면 끝자리가 달라질 수 있다. 테스트에는 이진 분수(0.5·0.75·1.5)나 `toBeCloseTo`를 쓴다.

- [ ] **Step 1: 실패하는 테스트 작성 — kinds**

`tests/spotlight/kinds.test.ts`:

```ts
/**
 * 스포트라이트 종류 정본(스펙 §2·§3) — 16종·4갈래의 값과 순수성.
 *
 * 값을 리터럴로 다시 적는 이유: 기본값·반감기는 스펙 §3 표가 정본이다. kinds.ts 한 줄이 바뀌면 덱의 균형이 바뀌므로
 * 바꾸려면 이 표도 같이 고쳐야 한다(의도한 변경만 통과한다).
 * 순수성(import 0)을 보는 이유: schema.ts가 상대 경로로 읽고(drizzle-kit은 @/를 못 푼다 — src/anchors/vocab.ts 전례),
 * "use client" 홈 카드가 글리프·라벨을 읽는다. types.ts는 ./kinds의 **타입**만 읽는다(번들에서 지워진다).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import {
  CARD_STATUSES, FAMILIES, FAMILY_GLYPH, FAMILY_HALF_LIFE_DAYS, FAMILY_LABEL, KIND_IDS, KIND_META, SUBJECT_KINDS,
  isKindId, visitKey,
} from "@/spotlight/kinds";

describe("spotlight kinds(src/spotlight/kinds.ts)", () => {
  it("16종 · 기본값 = 스펙 §3 표 · KIND_META 키 = KIND_IDS", () => {
    expect(KIND_IDS).toHaveLength(16);
    expect(new Set(KIND_IDS).size).toBe(16);
    expect(Object.fromEntries(KIND_IDS.map((k) => [k, KIND_META[k].base]))).toEqual({
      concept_merge: 1.0, concept_rename: 0.7, concept_new: 0.6, definition_change: 0.4, author_corrected: 0.5, institution_change: 0.5,
      citation_surge: 0.9, citation_milestone: 0.8, venue_rank: 0.6, author_profile: 0.5,
      gap: 0.6, unopened_hub: 0.45, author_move: 0.4, anchor_bridge: 0.4,
      why_note: 0.7, highlight: 0.7,
    });
    expect(Object.keys(KIND_META).sort()).toEqual([...KIND_IDS].sort());
    for (const k of KIND_IDS) expect(KIND_META[k].id).toBe(k);
  });

  it("갈래 — KIND_IDS 순서대로 library 6 · world 4 · discovery 4 · mine 2", () => {
    expect(KIND_IDS.map((k) => KIND_META[k].family)).toEqual([
      ...Array(6).fill("library"), ...Array(4).fill("world"), ...Array(4).fill("discovery"), ...Array(2).fill("mine"),
    ]);
  });

  it("자동 표지 — 서재가 바뀜 6종만(LLM·큐레이터가 한 변경, 스펙 §5 요소 5)", () => {
    expect(KIND_IDS.filter((k) => KIND_META[k].auto)).toEqual([
      "concept_merge", "concept_rename", "concept_new", "definition_change", "author_corrected", "institution_change",
    ]);
  });

  it("종류 낱말 — 값 핀 · 서로 다르다", () => {
    expect(Object.fromEntries(KIND_IDS.map((k) => [k, KIND_META[k].label]))).toEqual({
      concept_merge: "개념 병합", concept_rename: "개념 개명", concept_new: "뒤늦게 생긴 개념", definition_change: "정의가 크게 바뀜",
      author_corrected: "저자 신원 교정", institution_change: "기관 승격·재지정",
      citation_surge: "인용 급증", citation_milestone: "기록 갱신", venue_rank: "게재처·순위 변동", author_profile: "저자 프로필 변화",
      gap: "수집 후보", unopened_hub: "아직 안 연 논문", author_move: "기관을 옮긴 저자", anchor_bridge: "두 앵커에 걸침",
      why_note: "왜 보나 메모", highlight: "하이라이트 회수",
    });
    expect(new Set(KIND_IDS.map((k) => KIND_META[k].label)).size).toBe(16);
  });

  it("갈래 표 — 반감기(일)·글리프·낱말", () => {
    expect([...FAMILIES]).toEqual(["library", "world", "discovery", "mine"]);
    expect(FAMILY_HALF_LIFE_DAYS).toEqual({ library: 5, world: 3, discovery: null, mine: 7 });
    expect(FAMILY_GLYPH).toEqual({ library: "◆", world: "↗", discovery: "○", mine: "✎" });
    expect(FAMILY_LABEL).toEqual({ library: "서재가 바뀜", world: "바깥 변화", discovery: "서재 안 발견", mine: "내 기록" });
  });

  it("대상·상태 어휘 · isKindId · visitKey", () => {
    expect([...SUBJECT_KINDS]).toEqual(["paper", "method", "task", "author", "institution", "external"]);
    expect([...CARD_STATUSES]).toEqual(["active", "expired", "dismissed"]);
    expect(isKindId("gap")).toBe(true);
    // absorbed_duplicate는 종류가 아니다(스펙 §3 — 인박스 흡수 알림이 맡는다)
    for (const bad of ["absorbed_duplicate", "", 3, null, undefined]) expect(isKindId(bad)).toBe(false);
    expect(visitKey("paper", "abc")).toBe("paper:abc");
  });

  it("kinds.ts는 import 0 · types.ts는 ./kinds의 타입만 읽는다", () => {
    const read = (f: string) => fs.readFileSync(path.join(process.cwd(), "src", "spotlight", f), "utf8");
    const kinds = read("kinds.ts");
    expect(kinds).not.toMatch(/^\s*import\s/m);
    expect(kinds).not.toMatch(/\brequire\(/);
    const imports = read("types.ts").split("\n").filter((l) => /^\s*import\s/.test(l));
    expect(imports.length).toBeGreaterThan(0);
    for (const l of imports) expect(l).toMatch(/^import type \{[^}]+\} from "\.\/kinds";$/);
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/spotlight/kinds.test.ts` · Expected: FAIL(`Failed to resolve import "@/spotlight/kinds"`)

- [ ] **Step 3: 구현 — kinds.ts · types.ts**

`src/spotlight/kinds.ts`:

```ts
/**
 * 스포트라이트 종류 정본(2026-10-02 홈 재설계 스펙 §2·§3) — **순수 상수 모듈, import 0개**.
 *
 * 왜 여기 한 벌인가: 종류의 갈래·기본값·반감기·라벨·글리프·자동 여부를 잡(점수), 홈 카드(클라), /spotlight(요인 내역)가
 * 같은 값으로 봐야 한다. 수집기를 더하는 일 = 여기 한 줄 + collectors/에 파일 하나(스펙 §2). 다른 층은 종류를 모른다.
 * 왜 import 0인가: schema.ts가 상대 경로("../spotlight/kinds")로 읽는다. drizzle-kit은 schema를 번들할 때 `@/` 별칭을 못 푼다
 * (src/anchors/vocab.ts 전례). "use client" 홈 카드도 이 모듈을 읽는다.
 * 숫자를 다른 파일에 다시 적지 않는다(Global Constraints — 요인 범위는 score.ts, 덱·시간은 select.ts).
 */

/** 갈래 4종 — 화면 머리말의 글리프·낱말과 반감기가 갈래 단위다. 순서 = 스펙 §3 표 순서. */
export const FAMILIES = ["library", "world", "discovery", "mine"] as const;
export type Family = (typeof FAMILIES)[number];

/** 1차 종류 16종(스펙 §3). 순서 = 표 순서(갈래별로 모여 있다). spotlight_cards.kind·spotlight_prefs.kind의 TS enum(DDL은 text). */
export const KIND_IDS = [
  "concept_merge", "concept_rename", "concept_new", "definition_change", "author_corrected", "institution_change",
  "citation_surge", "citation_milestone", "venue_rank", "author_profile",
  "gap", "unopened_hub", "author_move", "anchor_bridge",
  "why_note", "highlight",
] as const;
export type KindId = (typeof KIND_IDS)[number];

/** 저장 행·API 본문의 kind 가드. text enum이라 은퇴한 종류의 옛 행이 남을 수 있어 읽는 쪽이 거른다. */
export function isKindId(x: unknown): x is KindId {
  return typeof x === "string" && (KIND_IDS as readonly string[]).includes(x);
}

/** label = 화면 종류 낱말(머리말 · 목록 아랫줄 — 모양은 갈래, 낱말은 종류), auto = LLM·큐레이터가 한 변경("자동" 태그 — 스펙 §5 요소 5). */
export type KindMeta = { id: KindId; family: Family; base: number; label: string; auto: boolean };

// 기본값은 스펙 §3 표 그대로. 변화 갈래(library·world)를 발견 갈래보다 높게 둔 이유: 변화는 놓치면 사라지고 발견은 다시 나온다.
// 낱말은 스펙 표의 이름을 쓰되, 머리말(11px)에 들어가지 않는 둘은 기존 화면 용어로 줄였다: gap = "수집 후보"(/status·⌘K의 /gaps 용어),
// unopened_hub = "아직 안 연 논문". anchor_bridge·why_note는 표의 이름을 머리말 길이로 다듬었다.
export const KIND_META: Record<KindId, KindMeta> = {
  concept_merge:      { id: "concept_merge",      family: "library",   base: 1.0,  label: "개념 병합",         auto: true },
  concept_rename:     { id: "concept_rename",     family: "library",   base: 0.7,  label: "개념 개명",         auto: true },
  concept_new:        { id: "concept_new",        family: "library",   base: 0.6,  label: "뒤늦게 생긴 개념",  auto: true },
  definition_change:  { id: "definition_change",  family: "library",   base: 0.4,  label: "정의가 크게 바뀜",  auto: true },
  author_corrected:   { id: "author_corrected",   family: "library",   base: 0.5,  label: "저자 신원 교정",    auto: true },
  institution_change: { id: "institution_change", family: "library",   base: 0.5,  label: "기관 승격·재지정",  auto: true },
  citation_surge:     { id: "citation_surge",     family: "world",     base: 0.9,  label: "인용 급증",         auto: false },
  citation_milestone: { id: "citation_milestone", family: "world",     base: 0.8,  label: "기록 갱신",         auto: false },
  venue_rank:         { id: "venue_rank",         family: "world",     base: 0.6,  label: "게재처·순위 변동",  auto: false },
  author_profile:     { id: "author_profile",     family: "world",     base: 0.5,  label: "저자 프로필 변화",  auto: false },
  gap:                { id: "gap",                family: "discovery", base: 0.6,  label: "수집 후보",         auto: false },
  unopened_hub:       { id: "unopened_hub",       family: "discovery", base: 0.45, label: "아직 안 연 논문",   auto: false },
  author_move:        { id: "author_move",        family: "discovery", base: 0.4,  label: "기관을 옮긴 저자",  auto: false },
  anchor_bridge:      { id: "anchor_bridge",      family: "discovery", base: 0.4,  label: "두 앵커에 걸침",    auto: false },
  why_note:           { id: "why_note",           family: "mine",      base: 0.7,  label: "왜 보나 메모",      auto: false },
  highlight:          { id: "highlight",          family: "mine",      base: 0.7,  label: "하이라이트 회수",   auto: false },
};

/** 신선도 반감기(일) — 0.5^(경과일 ÷ 반감기). 발견 갈래는 null = 감쇠 없음(계산 시점의 사실이라 늙지 않는다 — 스펙 §3). */
export const FAMILY_HALF_LIFE_DAYS: Record<Family, number | null> = { library: 5, world: 3, discovery: null, mine: 7 };

/** 갈래 글리프(스펙 §5 요소 5) — 모양이 갈래를 말하고, 낱말(KIND_META.label)이 종류를 말한다(라벨 없는 아이콘은 통하지 않는다). */
export const FAMILY_GLYPH: Record<Family, string> = { library: "◆", world: "↗", discovery: "○", mine: "✎" };

/** 갈래 낱말 — /spotlight 묶음 머리·조절 표. */
export const FAMILY_LABEL: Record<Family, string> = {
  library: "서재가 바뀜", world: "바깥 변화", discovery: "서재 안 발견", mine: "내 기록",
};

/** 카드 대상 종류 — external = 서재 밖 논문(gap). spotlight_cards.subject_kind·entity_visits.entity_kind의 TS enum. */
export const SUBJECT_KINDS = ["paper", "method", "task", "author", "institution", "external"] as const;
export type SubjectKind = (typeof SUBJECT_KINDS)[number];

/** active = 보여 줄 수 있음 · expired = 이번 회차에 나오지 않음(더는 유효하지 않음) · dismissed = 사용자 "그만 보기". */
export const CARD_STATUSES = ["active", "expired", "dismissed"] as const;
export type CardStatus = (typeof CARD_STATUSES)[number];

/** 방문 계수기 키 `${kind}:${id}`. 순수 score.ts(안 가본 곳)와 store.ts(loadVisits)가 같은 키를 써야 해서 import 0인 여기 둔다
 *  (store.ts가 같은 이름으로 재수출한다 — score.ts가 DB 모듈을 import하지 않게). */
export function visitKey(kind: SubjectKind, id: string): string {
  return `${kind}:${id}`;
}
```

`src/spotlight/types.ts`:

```ts
/**
 * 스포트라이트 형(스펙 §2) — 순수 타입 모듈. import는 ./kinds의 **타입**뿐이다(schema.ts가 상대 경로로 이 파일의 형을 읽는다 —
 * drizzle-kit은 @/를 못 푼다. 타입 import는 번들에서 지워진다).
 *
 * 카드에는 문장이 아니라 **재료**를 저장한다(스펙 §2). PayloadOf는 숫자·이름이고, 문장 조립은 text.ts가 화면에서 한다.
 * 문구를 고쳐도 잡을 다시 돌리지 않는다.
 */
import type { CardStatus, Family, KindId, SubjectKind } from "./kinds";

/** 종류별 문장 재료 — 수집기가 채우고 text.ts가 읽는다. 문장이 아니라 값이다. */
export type PayloadOf = {
  concept_merge:      { fromName: string; toName: string; papers: number };
  concept_rename:     { fromName: string; toName: string; papers: number };
  concept_new:        { name: string; papers: number; firstPaperTitle: string | null };
  definition_change:  { name: string; ratio: number };                 // 바뀐 글자 비율 0~1
  author_corrected:   { name: string; papers: number };
  institution_change: { name: string; detail: string; papers: number }; // detail = "승격" | "재지정: A → B" 등 짧은 낱말
  citation_surge:     { title: string; from: number; to: number; citedInLibrary: number };
  citation_milestone: { title: string; threshold: number; to: number };
  venue_rank:         { title: string; line: string };                 // line = paper_events.title(완성문)에서 논문 제목을 뗀 변화 부분
  author_profile:     { name: string; hIndexDelta: number | null; newPapers: number; enteredTop10: number; papers: number };
  gap:                { title: string; citedBy: number };
  unopened_hub:       { title: string; citedInLibrary: number; citations: number | null };
  author_move:        { name: string; fromInst: string; toInst: string; papers: number };
  anchor_bridge:      { name: string; subject: "paper" | "method"; anchorA: string; anchorB: string; shareA: number; shareB: number };
  why_note:           { title: string; note: string; addedAt: string }; // ISO
  highlight:          { title: string; quote: string };
};
export type CardPayload<K extends KindId = KindId> = PayloadOf[K];

/** 수집기 출력 — 아직 점수 전. */
export type CardDraft<K extends KindId = KindId> = {
  key: string;                 // `${kind}:${대상 id 또는 식별자}:${판별자}` — 같은 일은 같은 키
  kind: K;
  subjectKind: SubjectKind;
  subjectId: string | null;    // external은 null
  payload: PayloadOf[K];
  href: string;
  anchorKey: string | null;    // 앵커 id | "residual" | null
  occurredAt: Date;
  magnitudeRaw: number;        // 종류별 원값(스펙 §3 표의 "크기" 열)
  verify: number;              // 1.0~1.2
  paperIds: string[];          // 거리 계산용 연결 논문
  actor: "llm" | "user" | "system"; // filters가 user를 뺀다
  subjectAlive: boolean;       // 목적지가 살아 있나(폐기·흡수면 false)
};
export type CardFactors = { kind: number; magnitude: number; rarity: number; distance: number; verify: number };
export type ScoredDraft = CardDraft & { family: Family; factors: CardFactors; baseScore: number };

/** 저장 행. */
export type Card = {
  id: string; key: string; kind: KindId; family: Family;
  subjectKind: SubjectKind; subjectId: string | null;
  payload: CardPayload; href: string; anchorKey: string | null;
  occurredAt: Date; factors: CardFactors; baseScore: number; status: CardStatus;
  seenCount: number; lastSeenAt: Date | null; clickedAt: Date | null;
  createdAt: Date; updatedAt: Date;
};
export type LiveFactors = { freshness: number; seen: number; pref: number; novelty: number };
/** score = baseScore × freshness × seen × pref × novelty · feedScore = baseScore × freshness × pref (본 횟수 할인 없음) */
export type ScoredCard = Card & { live: LiveFactors; score: number; feedScore: number };

/** 화면으로 내려가는 직렬화형(Date → ISO, 문장 조립 끝). */
export type CardView = {
  id: string; kind: KindId; family: Family; kindLabel: string; glyph: string; auto: boolean;
  subject: string; payload: string; delta: { text: string; tone: "up" | "down" } | null; reason: string;
  href: string; anchor: { name: string; hue: string } | null;
  occurredAt: string; visited: boolean; dwellMs: number;
};
```

- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/spotlight/kinds.test.ts` · Expected: PASS(7 it)

- [ ] **Step 5: 실패하는 테스트 작성 — store(표 3개 포함)**

`tests/spotlight/store.test.ts`:

```ts
/**
 * 스포트라이트 저장소(스펙 §2 표 3개 · 잡 spotlight의 저장 규칙) — PGlite.
 * - 0059가 표 3개를 만들고, text enum이 kinds.ts 정본과 같다
 * - upsertCards: 멱등(키 중복 없음) · 노출 칸(seen_count·last_seen_at·clicked_at)과 dismissed를 건드리지 않는다 · expired는 되살린다
 * - expireMissing: 넘긴 kinds 안의 active만 닫는다(실패한 수집기의 종류는 빠져 온다) · dismissed 유지
 * - markSeen·markClicked·setCardStatus·getCard: 형식이 틀린 id는 DB에 묻지 않는다(uuid 캐스트 500 방지)
 * - bumpPref: ×0.5·×1.5 누적, 0.25~2.0 clamp · bumpVisit 누적 · resetRecords
 */
import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { entityVisits, spotlightCards, spotlightPrefs } from "@/db/schema";
import { createTestDb, type TestDb } from "../helpers/db";
import { CARD_STATUSES, FAMILIES, KIND_IDS, KIND_META, SUBJECT_KINDS, type KindId } from "@/spotlight/kinds";
import type { ScoredDraft } from "@/spotlight/types";
import {
  bumpPref, bumpVisit, clearPref, expireMissing, getCard, listCards, loadPrefs, loadVisits,
  markClicked, markSeen, resetRecords, setCardStatus, upsertCards, visitKey,
} from "@/spotlight/store";

const T1 = new Date("2026-10-01T00:00:00Z");
const T2 = new Date("2026-10-02T00:00:00Z");
const T3 = new Date("2026-10-03T00:00:00Z");

function draft(key: string, kind: KindId, over: Partial<ScoredDraft> = {}): ScoredDraft {
  return {
    key, kind, family: KIND_META[kind].family, subjectKind: "paper", subjectId: randomUUID(),
    payload: { title: key, citedBy: 3 }, href: `/papers/${key}`, anchorKey: null,
    occurredAt: T1, magnitudeRaw: 3, verify: 1, paperIds: [], actor: "system", subjectAlive: true,
    factors: { kind: KIND_META[kind].base, magnitude: 1, rarity: 1, distance: 1, verify: 1 },
    baseScore: 0.5,
    ...over,
  };
}
const all = (db: TestDb) => listCards(db, { statuses: [...CARD_STATUSES] });
const byKey = async (db: TestDb, key: string) => (await all(db)).find((c) => c.key === key)!;

describe("표 3개(0059)", () => {
  it("text enum = kinds.ts 정본", () => {
    expect([...spotlightCards.kind.enumValues]).toEqual([...KIND_IDS]);
    expect([...spotlightCards.family.enumValues]).toEqual([...FAMILIES]);
    expect([...spotlightCards.subjectKind.enumValues]).toEqual([...SUBJECT_KINDS]);
    expect([...spotlightCards.status.enumValues]).toEqual([...CARD_STATUSES]);
    expect([...spotlightPrefs.kind.enumValues]).toEqual([...KIND_IDS]);
    expect([...entityVisits.entityKind.enumValues]).toEqual([...SUBJECT_KINDS]);
  });

  it("기본값(active·노출 0) · key 유일 · prefs 기본 배수 1", async () => {
    const db = await createTestDb();
    const row = {
      key: "gap:x:1", kind: "gap" as const, family: "discovery" as const, subjectKind: "external" as const,
      payload: { title: "X", citedBy: 2 }, href: "/gaps", occurredAt: T1,
      factors: { kind: 0.6, magnitude: 1, rarity: 1, distance: 1, verify: 1 }, baseScore: 0.5,
    };
    const [r] = await db.insert(spotlightCards).values(row).returning();
    expect(r).toMatchObject({ status: "active", seenCount: 0, lastSeenAt: null, clickedAt: null, subjectId: null, anchorKey: null });
    await expect(db.insert(spotlightCards).values(row)).rejects.toThrow();
    const [p] = await db.insert(spotlightPrefs).values({ kind: "gap" }).returning();
    expect(p.multiplier).toBe(1);
  });
});

describe("upsertCards", () => {
  it("멱등 — 두 번째 회차는 updated, 행 수 그대로", async () => {
    const db = await createTestDb();
    const ds = [draft("gap:a:1", "gap"), draft("citation_surge:b:1", "citation_surge")];
    expect(await upsertCards(db, ds, T1)).toEqual({ inserted: 2, updated: 0 });
    expect(await upsertCards(db, ds, T2)).toEqual({ inserted: 0, updated: 2 });
    expect(await all(db)).toHaveLength(2);
  });

  it("노출 칸 보존 · 재료·요인·시각 갱신 · created_at 유지", async () => {
    const db = await createTestDb();
    await upsertCards(db, [draft("gap:a:1", "gap")], T1);
    const before = await byKey(db, "gap:a:1");
    await markSeen(db, [before.id], T2);
    await markClicked(db, before.id, T2);
    await upsertCards(db, [draft("gap:a:1", "gap", {
      payload: { title: "a2", citedBy: 9 }, occurredAt: T2, baseScore: 0.75,
      factors: { kind: 0.6, magnitude: 1.5, rarity: 1, distance: 1, verify: 1 },
    })], T3);
    const after = await byKey(db, "gap:a:1");
    expect(after).toMatchObject({
      id: before.id, seenCount: 1, lastSeenAt: T2, clickedAt: T2,
      payload: { title: "a2", citedBy: 9 }, occurredAt: T2, baseScore: 0.75, status: "active",
      createdAt: T1, updatedAt: T3,
    });
    expect(after.factors.magnitude).toBe(1.5);
  });

  it("dismissed는 유지 · expired는 되살린다", async () => {
    const db = await createTestDb();
    await upsertCards(db, [draft("gap:a:1", "gap"), draft("gap:b:1", "gap")], T1);
    expect(await setCardStatus(db, (await byKey(db, "gap:a:1")).id, "dismissed")).toBe(true);
    expect(await expireMissing(db, ["gap:a:1"], ["gap"], T2)).toBe(1); // b만 닫힌다(a는 dismissed라 active가 아니다)
    expect((await byKey(db, "gap:b:1")).status).toBe("expired");
    await upsertCards(db, [draft("gap:a:1", "gap"), draft("gap:b:1", "gap")], T3);
    expect((await byKey(db, "gap:a:1")).status).toBe("dismissed");
    expect((await byKey(db, "gap:b:1")).status).toBe("active");
  });

  it("빈 입력은 0 · 같은 키가 두 번 오면 뒤의 것", async () => {
    const db = await createTestDb();
    expect(await upsertCards(db, [], T1)).toEqual({ inserted: 0, updated: 0 });
    expect(await upsertCards(db, [draft("gap:a:1", "gap", { href: "/1" }), draft("gap:a:1", "gap", { href: "/2" })], T1))
      .toEqual({ inserted: 1, updated: 0 });
    expect((await byKey(db, "gap:a:1")).href).toBe("/2");
  });
});

describe("expireMissing", () => {
  it("kinds 범위의 active만 · keepKeys 제외 · 빈 kinds는 0", async () => {
    const db = await createTestDb();
    await upsertCards(db, [
      draft("gap:a:1", "gap"), draft("gap:b:1", "gap"), draft("citation_surge:c:1", "citation_surge"),
    ], T1);
    expect(await expireMissing(db, ["gap:a:1"], [], T2)).toBe(0);
    // citation_surge 수집기가 실패한 회차 — 그 종류는 kinds에서 빠져 오므로 c는 그대로다
    expect(await expireMissing(db, ["gap:a:1"], ["gap"], T2)).toBe(1);
    expect((await byKey(db, "gap:a:1")).status).toBe("active");
    expect(await byKey(db, "gap:b:1")).toMatchObject({ status: "expired", updatedAt: T2 });
    expect((await byKey(db, "citation_surge:c:1")).status).toBe("active");
    expect(await expireMissing(db, [], ["gap", "citation_surge"], T3)).toBe(2); // 이미 expired인 b는 다시 세지 않는다
  });
});

describe("노출·클릭·상태·읽기", () => {
  it("markSeen — 누적 · 한 호출 안의 중복 id는 1회 · 형식 오류 id는 무시", async () => {
    const db = await createTestDb();
    await upsertCards(db, [draft("gap:a:1", "gap"), draft("gap:b:1", "gap")], T1);
    const a = await byKey(db, "gap:a:1");
    const b = await byKey(db, "gap:b:1");
    expect(await markSeen(db, [a.id, a.id, b.id, "not-a-uuid"], T2)).toBe(2);
    expect(await markSeen(db, [a.id], T3)).toBe(1);
    expect(await byKey(db, "gap:a:1")).toMatchObject({ seenCount: 2, lastSeenAt: T3 });
    expect(await byKey(db, "gap:b:1")).toMatchObject({ seenCount: 1, lastSeenAt: T2 });
    expect(await markSeen(db, [], T3)).toBe(0);
    expect(await markSeen(db, ["bad"], T3)).toBe(0);
  });

  it("markClicked · getCard · setCardStatus — 없는 id·형식 오류는 false/null", async () => {
    const db = await createTestDb();
    await upsertCards(db, [draft("gap:a:1", "gap")], T1);
    const a = await byKey(db, "gap:a:1");
    expect(await markClicked(db, a.id, T2)).toBe(true);
    expect(await getCard(db, a.id)).toMatchObject({ key: "gap:a:1", clickedAt: T2, kind: "gap", family: "discovery" });
    for (const id of [randomUUID(), "bad"]) {
      expect(await markClicked(db, id, T2)).toBe(false);
      expect(await getCard(db, id)).toBeNull();
      expect(await setCardStatus(db, id, "dismissed")).toBe(false);
    }
    expect(await setCardStatus(db, a.id, "dismissed")).toBe(true);
    expect((await getCard(db, a.id))!.status).toBe("dismissed");
    expect(await setCardStatus(db, a.id, "active")).toBe(true);
    expect((await getCard(db, a.id))!.status).toBe("active");
  });

  it("listCards — 기본 active만 · statuses로 넓힌다", async () => {
    const db = await createTestDb();
    await upsertCards(db, [draft("gap:a:1", "gap"), draft("gap:b:1", "gap")], T1);
    await setCardStatus(db, (await byKey(db, "gap:b:1")).id, "dismissed");
    expect((await listCards(db)).map((c) => c.key)).toEqual(["gap:a:1"]);
    expect((await listCards(db, { statuses: ["dismissed"] })).map((c) => c.key)).toEqual(["gap:b:1"]);
    expect(await listCards(db, { statuses: [] })).toEqual([]);
  });
});

describe("조절·방문·초기화", () => {
  it("bumpPref — 덜 ×0.5 · 더 ×1.5 누적, 0.25~2.0 · clearPref", async () => {
    const db = await createTestDb();
    expect(await bumpPref(db, "gap", "less")).toBe(0.5);
    expect(await bumpPref(db, "gap", "less")).toBe(0.25);
    expect(await bumpPref(db, "gap", "less")).toBe(0.25);
    expect(await bumpPref(db, "gap", "more")).toBe(0.375);
    expect(await bumpPref(db, "why_note", "more")).toBe(1.5);
    expect(await bumpPref(db, "why_note", "more")).toBe(2);
    expect(await bumpPref(db, "why_note", "more")).toBe(2);
    expect(await loadPrefs(db)).toEqual(new Map([["gap", 0.375], ["why_note", 2]]));
    await clearPref(db, "gap");
    expect(await loadPrefs(db)).toEqual(new Map([["why_note", 2]]));
  });

  it("bumpVisit — 대상별 누적 · 첫 방문 시각 유지 · 형식 오류 id는 무시", async () => {
    const db = await createTestDb();
    const p = randomUUID();
    await bumpVisit(db, "paper", p, T1);
    await bumpVisit(db, "paper", p, T2);
    await bumpVisit(db, "method", p, T2);
    await bumpVisit(db, "paper", "bad", T2);
    const [row] = (await db.select().from(entityVisits)).filter((r) => r.entityKind === "paper");
    expect(row).toMatchObject({ entityId: p, count: 2, firstVisitedAt: T1, lastVisitedAt: T2 });
    expect(await loadVisits(db)).toEqual(new Map([[visitKey("paper", p), 2], [visitKey("method", p), 1]]));
  });

  it("resetRecords — 노출 칸 0·null · dismissed → active · expired 유지 · 조절·방문 비움", async () => {
    const db = await createTestDb();
    await upsertCards(db, [draft("gap:a:1", "gap"), draft("gap:b:1", "gap"), draft("gap:c:1", "gap")], T1);
    const a = await byKey(db, "gap:a:1");
    await markSeen(db, [a.id], T2);
    await markClicked(db, a.id, T2);
    await setCardStatus(db, (await byKey(db, "gap:b:1")).id, "dismissed");
    await expireMissing(db, ["gap:a:1", "gap:b:1"], ["gap"], T2);
    await bumpPref(db, "gap", "less");
    await bumpVisit(db, "paper", randomUUID(), T2);
    await resetRecords(db);
    expect(await byKey(db, "gap:a:1")).toMatchObject({ seenCount: 0, lastSeenAt: null, clickedAt: null, status: "active" });
    expect((await byKey(db, "gap:b:1")).status).toBe("active");
    expect((await byKey(db, "gap:c:1")).status).toBe("expired");
    expect((await loadPrefs(db)).size).toBe(0);
    expect((await loadVisits(db)).size).toBe(0);
  });
});
```

- [ ] **Step 6: 실패 확인** — Run: `npx vitest run tests/spotlight/store.test.ts` · Expected: FAIL(`@/spotlight/store` 해석 실패 · `spotlightCards` export 없음)

- [ ] **Step 7: 스키마 — 표 3개**

`src/db/schema.ts` 2행의 pg-core import에 `real`을 더한다(`doublePrecision,` 뒤):

```ts
import { pgTable, text, timestamp, integer, uuid, jsonb, primaryKey, check, boolean, doublePrecision, real, unique, index, uniqueIndex, type AnyPgColumn } from "drizzle-orm/pg-core";
```

7행(`import { ANCHOR_KINDS } from "../anchors/vocab";`) 바로 뒤에 넣는다:

```ts
// 스포트라이트 어휘·형 정본(홈 재설계 §2). 상대 경로인 이유는 위 ../jobs/ids와 같다(drizzle-kit이 `@/`를 못 푼다). types는 타입만 —
// 번들에서 지워진다.
import { CARD_STATUSES, FAMILIES, KIND_IDS, SUBJECT_KINDS } from "../spotlight/kinds";
import type { CardFactors, CardPayload } from "../spotlight/types";
```

파일 맨 끝(`entityRevisions` 정의의 닫는 `);` 뒤)에 붙인다:

```ts

// ── 스포트라이트(2026-10-02 홈 재설계 스펙 §2 · 0059) — 홈이 회전시키는 카드 후보 · 종류별 조절 · 방문 계수기 ──
// 세 표의 읽기·쓰기 입구는 src/spotlight/store.ts 한 곳이다(anchors/store.ts 관례 — 다른 파일이 직접 select/update하지 않는다).
// 어휘(kind·family·subject_kind·status)는 src/spotlight/kinds.ts 정본의 text enum이라 종류를 더해도 DDL이 없다.

// 한 행 = 보여 줄 수 있는 일 하나. 카드에는 문장이 아니라 **재료**(payload — 숫자·이름)를 저장한다. 문구는 text.ts가 화면에서
// 조립하므로 문구를 고쳐도 잡을 다시 돌리지 않는다. key = `종류:대상:판별자`(같은 일은 같은 키 — 잡이 다시 돌아도 중복 없음).
// 노출 칸(seen_count·last_seen_at·clicked_at)은 화면의 기록 API만 쓴다. 잡의 upsert는 이 셋과 dismissed를 건드리지 않는다
// (회차마다 덮어쓰면 본 횟수 할인이 매 회차 0으로 돌아간다). factors·base_score는 잡이 계산한 기본 점수 요인이다
// (/spotlight가 내역을 보인다). 신선도·본 횟수·조절·안 가본 곳은 요청 시 계산이라 저장하지 않는다(곧 낡는다).
// subject_id에 FK를 걸지 않는 이유: 대상이 논문·개념·태스크·저자·기관 다섯 표에 걸친 다형이고(entity_sections 관례),
// external(서재 밖 논문)은 id가 없다. 대상이 사라지면 다음 회차의 수집기가 카드를 내지 않아 expired로 닫힌다.
export const spotlightCards = pgTable("spotlight_cards", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: text("key").notNull(),
  kind: text("kind", { enum: KIND_IDS }).notNull(),
  family: text("family", { enum: FAMILIES }).notNull(),
  subjectKind: text("subject_kind", { enum: SUBJECT_KINDS }).notNull(),
  subjectId: uuid("subject_id"), // external은 null
  payload: jsonb("payload").$type<CardPayload>().notNull(),
  href: text("href").notNull(),
  anchorKey: text("anchor_key"), // 앵커 id 또는 'residual' — 색 막대·메타 줄. null = 앵커와 무관한 대상
  occurredAt: timestamp("occurred_at").notNull(), // 일이 일어난 시각(발견 갈래는 계산 시각)
  factors: jsonb("factors").$type<CardFactors>().notNull(),
  baseScore: real("base_score").notNull(),
  status: text("status", { enum: CARD_STATUSES }).notNull().default("active"),
  seenCount: integer("seen_count").notNull().default(0),
  lastSeenAt: timestamp("last_seen_at"),
  clickedAt: timestamp("clicked_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  // defaultNow()는 INSERT 전용 — upsert의 갱신 경로는 store.upsertCards가 회차 시각을 손으로 넣는다(entity_sections 함정과 같다).
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (t) => [
  // 잡의 upsert(ON CONFLICT key)가 기대는 유일성 — "같은 일 한 행"을 DB가 지킨다.
  uniqueIndex("spotlight_cards_key_uq").on(t.key),
  // 홈 요청(status='active' 전량)과 만료(status='active' ∧ kind ∈ 회차가 돈 종류)가 같은 접두열을 쓴다.
  index("spotlight_cards_status_kind_idx").on(t.status, t.kind),
]);

// 종류별 "덜 보기·더 보기" 배수(pk = 종류). 행이 없으면 1.0이다(SP5 — 기록이 0이어도 중립). 0.25~2.0 범위는 DB 제약이 아니라
// store.bumpPref → score.nextPref가 지킨다(anchors 상한 6과 같은 관례 — 숫자는 score.ts 한 벌).
export const spotlightPrefs = pgTable("spotlight_prefs", {
  kind: text("kind", { enum: KIND_IDS }).primaryKey(),
  multiplier: real("multiplier").notNull().default(1),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// 상세 페이지 방문 계수기(pk = 대상). 로그가 아니라 대상별 한 행이다(1인 사용 — 행 수가 대상 수를 넘지 않는다).
// 쓰는 곳은 /api/visits(VisitBeacon) 하나, 읽는 곳은 스포트라이트 점수(거리·안 가본 곳)와 unopened_hub 수집기다.
// FK 없음(다형 — 위 spotlight_cards와 같은 이유).
export const entityVisits = pgTable("entity_visits", {
  entityKind: text("entity_kind", { enum: SUBJECT_KINDS }).notNull(),
  entityId: uuid("entity_id").notNull(),
  count: integer("count").notNull().default(0),
  firstVisitedAt: timestamp("first_visited_at").notNull(),
  lastVisitedAt: timestamp("last_visited_at").notNull(),
}, (t) => [primaryKey({ columns: [t.entityKind, t.entityId] })]);
```

- [ ] **Step 8: 마이그레이션 생성(생성만)**

Run: `npm run db:generate -- --name spotlight`

Expected: `drizzle/0059_spotlight.sql` · `drizzle/meta/0059_snapshot.json`이 새로 생기고 `drizzle/meta/_journal.json`에 idx 59가 붙는다. SQL은 아래와 같은 모양이어야 한다(표 순서·공백은 drizzle-kit 출력을 그대로 둔다. 손으로 고치지 않는다):

```sql
CREATE TABLE "entity_visits" (
	"entity_kind" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"first_visited_at" timestamp NOT NULL,
	"last_visited_at" timestamp NOT NULL,
	CONSTRAINT "entity_visits_entity_kind_entity_id_pk" PRIMARY KEY("entity_kind","entity_id")
);
--> statement-breakpoint
CREATE TABLE "spotlight_cards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"kind" text NOT NULL,
	"family" text NOT NULL,
	"subject_kind" text NOT NULL,
	"subject_id" uuid,
	"payload" jsonb NOT NULL,
	"href" text NOT NULL,
	"anchor_key" text,
	"occurred_at" timestamp NOT NULL,
	"factors" jsonb NOT NULL,
	"base_score" real NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"seen_count" integer DEFAULT 0 NOT NULL,
	"last_seen_at" timestamp,
	"clicked_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "spotlight_prefs" (
	"kind" text PRIMARY KEY NOT NULL,
	"multiplier" real DEFAULT 1 NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "spotlight_cards_key_uq" ON "spotlight_cards" USING btree ("key");--> statement-breakpoint
CREATE INDEX "spotlight_cards_status_kind_idx" ON "spotlight_cards" USING btree ("status","kind");
```

⚠ **멈춤 조건:** 생성된 SQL에 위 표 3개(CREATE TABLE 3 · 유일 인덱스 1 · 인덱스 1 · 복합 pk 1) 말고 다른 변경이 섞이면 멈춘다. 다른 표의 ALTER·DROP·RENAME, 기존 인덱스·제약 변경 등이 그렇다. drizzle-kit이 rename 여부를 묻는 대화형 질문을 띄워도 멈춘다. 파일을 고치거나 지우지 말고 코디네이터에게 SQL 전문과 함께 보고한다(스냅숏이 실제 DB와 어긋났다는 신호다). `npm run db:migrate`는 돌리지 않는다(적용은 코디네이터 몫).

- [ ] **Step 9: 구현 — score.ts(조절 부분) · store.ts**

`src/spotlight/score.ts`(이 태스크는 조절 부분만 만든다. Task 2가 이 네 항목을 그대로 품은 전문으로 바꾼다):

```ts
/**
 * 스포트라이트 점수(스펙 §3 "요인") — **순수**(DB·네트워크·Math.random·Date.now() 0).
 * Task 1 시점에는 store.bumpPref가 기대는 "내 조절" 부분만 있다. 나머지 요인은 Task 2가 채운다.
 */

/** 내 조절 배수 범위·한 번에 곱하는 값(스펙 §3 — 덜 보기 ×0.5 · 더 보기 ×1.5 누적, 0.25~2.0). */
export const PREF_RANGE = [0.25, 2.0] as const;
export const PREF_LESS = 0.5;
export const PREF_MORE = 1.5;

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** 다음 배수 — 누적 곱을 범위로 자른다. 바닥·천장에서 같은 방향을 다시 눌러도 그대로다(되돌리기는 반대 방향 또는 clearPref). */
export function nextPref(current: number, action: "less" | "more"): number {
  const cur = Number.isFinite(current) ? current : 1;
  return clamp(cur * (action === "less" ? PREF_LESS : PREF_MORE), PREF_RANGE[0], PREF_RANGE[1]);
}
```

`src/spotlight/store.ts`:

```ts
/**
 * 스포트라이트 세 표(spotlight_cards · spotlight_prefs · entity_visits)의 **유일한 읽기·쓰기 입구**(스펙 §2) — 서버 전용(DB).
 * "use client" 파일은 import하지 않는다. 다른 파일이 이 세 표를 직접 select/update하면 아래 불변식을 우회한다.
 *
 * 불변식:
 * ① 잡의 upsert(upsertCards)는 **노출 칸(seen_count·last_seen_at·clicked_at)을 건드리지 않는다**. 회차마다 카드를 다시 계산해
 *    덮어쓰므로 이 칸을 set에 넣으면 본 횟수 할인(score.ts seenFactor)이 매 회차 0으로 돌아간다.
 * ② 사용자가 "그만 보기"한 카드(dismissed)는 잡이 되살리지 않는다(upsert·expireMissing 둘 다). 되살리는 길은 사용자의 복구
 *    (setCardStatus "active")와 기록 초기화(resetRecords)뿐이다.
 * ③ expired는 "이번 회차에 나오지 않았다"일 뿐이다. 같은 키가 다시 나오면 active로 되살린다(키 = 같은 일 — 노출 기록이 이어진다).
 * 형식이 틀린 id(uuid 아님)는 DB에 묻지 않는다 — uuid 캐스트가 던져 500이 된다(@/lib/uuid 도크). 라우트도 따로 거른다(400/404).
 */
import { and, asc, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { entityVisits, spotlightCards, spotlightPrefs } from "@/db/schema";
import type { Db } from "@/db/client";
import { isUuid } from "@/lib/uuid";
import { isKindId, visitKey, type CardStatus, type KindId, type SubjectKind } from "./kinds";
import { nextPref } from "./score";
import type { Card, ScoredDraft } from "./types";

// 방문 키는 순수 kinds.ts에 한 벌 — 소비자가 store에서 찾을 수 있게 같은 이름으로 내보낸다.
export { visitKey };

/**
 * 잡 회차의 카드 upsert(키 기준). 반환은 이번에 새로 생긴 행 수와 이미 있던 행 수다(잡 요약 counters).
 * 갱신하는 칸 = 재료·요인·시각(kind·family·subject·payload·href·anchor_key·occurred_at·factors·base_score·updated_at).
 * status는 dismissed면 그대로, 그 밖(active·expired)은 active(불변식 ②·③).
 */
export async function upsertCards(db: Db, drafts: ScoredDraft[], now: Date): Promise<{ inserted: number; updated: number }> {
  // 같은 키가 한 INSERT 안에 두 번 있으면 PG가 "ON CONFLICT DO UPDATE command cannot affect row a second time"으로 던진다.
  // filters.ts가 이미 거르지만 입구에서 한 번 더 — 뒤의 것이 이긴다.
  const byKey = new Map<string, ScoredDraft>();
  for (const d of drafts) byKey.set(d.key, d);
  const rows = [...byKey.values()];
  if (rows.length === 0) return { inserted: 0, updated: 0 };
  return db.transaction(async (tx): Promise<{ inserted: number; updated: number }> => {
    const existing = await tx.select({ key: spotlightCards.key }).from(spotlightCards)
      .where(inArray(spotlightCards.key, rows.map((r) => r.key)));
    await tx.insert(spotlightCards).values(rows.map((d) => ({
      key: d.key, kind: d.kind, family: d.family, subjectKind: d.subjectKind, subjectId: d.subjectId,
      payload: d.payload, href: d.href, anchorKey: d.anchorKey, occurredAt: d.occurredAt,
      factors: d.factors, baseScore: d.baseScore, status: "active" as const, createdAt: now, updatedAt: now,
    }))).onConflictDoUpdate({
      target: spotlightCards.key,
      // seen_count·last_seen_at·clicked_at·created_at은 여기 없다(불변식 ①). 빠뜨린 게 아니다.
      set: {
        kind: sql`excluded.kind`,
        family: sql`excluded.family`,
        subjectKind: sql`excluded.subject_kind`,
        subjectId: sql`excluded.subject_id`,
        payload: sql`excluded.payload`,
        href: sql`excluded.href`,
        anchorKey: sql`excluded.anchor_key`,
        occurredAt: sql`excluded.occurred_at`,
        factors: sql`excluded.factors`,
        baseScore: sql`excluded.base_score`,
        status: sql`case when ${spotlightCards.status} = 'dismissed' then 'dismissed' else 'active' end`,
        updatedAt: now,
      },
    });
    return { inserted: rows.length - existing.length, updated: existing.length };
  });
}

/**
 * 이번 회차에 나오지 않은 카드를 닫는다 — kinds에 속한 active 중 keepKeys에 없는 것 → expired.
 * kinds는 "이번 회차에 실제로 돈 종류"다. 수집기가 실패한 종류는 부르는 쪽(run.ts)이 빼고 넘긴다. 그 종류의 카드가 실패
 * 한 번에 전부 사라지지 않게 하려는 것이다(curate 임베딩 격리와 같은 규율). dismissed·expired는 건드리지 않는다.
 */
export async function expireMissing(db: Db, keepKeys: string[], kinds: KindId[], now: Date): Promise<number> {
  if (kinds.length === 0) return 0;
  const rows = await db.update(spotlightCards).set({ status: "expired", updatedAt: now })
    .where(and(
      eq(spotlightCards.status, "active"),
      inArray(spotlightCards.kind, kinds),
      notInArray(spotlightCards.key, keepKeys), // 빈 배열이면 drizzle이 true로 접는다 — 그 종류 전부를 닫는다
    ))
    .returning({ id: spotlightCards.id });
  return rows.length;
}

/** 카드 목록(기본 active만). 순서 = 기본 점수 내림차순 → 키(결정론). 은퇴한 종류의 옛 행(text enum이라 DDL 없이 남는다)은
 *  문장 조립표에 없으므로 여기서 거른다. */
export async function listCards(db: Db, opts: { statuses?: CardStatus[] } = {}): Promise<Card[]> {
  const statuses = opts.statuses ?? ["active"];
  if (statuses.length === 0) return [];
  const rows = await db.select().from(spotlightCards)
    .where(inArray(spotlightCards.status, statuses))
    .orderBy(desc(spotlightCards.baseScore), asc(spotlightCards.key));
  return rows.filter((r) => isKindId(r.kind));
}

export async function getCard(db: Db, id: string): Promise<Card | null> {
  if (!isUuid(id)) return null;
  const [row] = await db.select().from(spotlightCards).where(eq(spotlightCards.id, id)).limit(1);
  return row && isKindId(row.kind) ? row : null;
}

/** 노출 1회 기록(스펙 §4 — 탭이 보이는 상태로 2초 이상). 한 호출 안의 같은 id는 1회로 센다. 반환 = 갱신한 행 수. */
export async function markSeen(db: Db, ids: string[], now: Date): Promise<number> {
  const valid = [...new Set(ids.filter(isUuid))];
  if (valid.length === 0) return 0;
  const rows = await db.update(spotlightCards)
    .set({ seenCount: sql`${spotlightCards.seenCount} + 1`, lastSeenAt: now })
    .where(inArray(spotlightCards.id, valid))
    .returning({ id: spotlightCards.id });
  return rows.length;
}

/** 카드를 눌러 가 봤다(본 횟수 ×0.2 — score.ts CLICKED_FACTOR). 마지막 클릭 시각만 남긴다. */
export async function markClicked(db: Db, id: string, now: Date): Promise<boolean> {
  if (!isUuid(id)) return false;
  const rows = await db.update(spotlightCards).set({ clickedAt: now })
    .where(eq(spotlightCards.id, id)).returning({ id: spotlightCards.id });
  return rows.length > 0;
}

/** "그만 보기"(dismissed)·"복구"(active). 복구한 카드가 이미 만료 대상이면 다음 회차가 다시 닫는다(그 회차가 정본). */
export async function setCardStatus(db: Db, id: string, status: "active" | "dismissed"): Promise<boolean> {
  if (!isUuid(id)) return false;
  const rows = await db.update(spotlightCards).set({ status })
    .where(eq(spotlightCards.id, id)).returning({ id: spotlightCards.id });
  return rows.length > 0;
}

/** 종류별 조절 배수. 행이 없는 종류는 Map에 없다(부르는 쪽이 1.0으로 읽는다 — SP5). */
export async function loadPrefs(db: Db): Promise<Map<KindId, number>> {
  const rows = await db.select({ kind: spotlightPrefs.kind, multiplier: spotlightPrefs.multiplier }).from(spotlightPrefs);
  return new Map<KindId, number>(rows.filter((r) => isKindId(r.kind)).map((r) => [r.kind, r.multiplier]));
}

/** 덜 보기·더 보기 한 번. 반환 = 새 배수(0.25~2.0 — score.nextPref가 자른다). */
export async function bumpPref(db: Db, kind: KindId, action: "less" | "more"): Promise<number> {
  return db.transaction(async (tx): Promise<number> => {
    const [row] = await tx.select({ m: spotlightPrefs.multiplier }).from(spotlightPrefs)
      .where(eq(spotlightPrefs.kind, kind)).limit(1);
    const next = nextPref(row?.m ?? 1, action);
    await tx.insert(spotlightPrefs).values({ kind, multiplier: next })
      .onConflictDoUpdate({ target: spotlightPrefs.kind, set: { multiplier: next, updatedAt: sql`now()` } });
    return next;
  });
}

/** 조절 되돌리기(/spotlight) — 행을 지워 1.0(중립)으로. */
export async function clearPref(db: Db, kind: KindId): Promise<void> {
  await db.delete(spotlightPrefs).where(eq(spotlightPrefs.kind, kind));
}

/** 상세 페이지 방문 1회(스펙 §7 — VisitBeacon). 첫 방문 시각은 그대로, 마지막 방문은 앞으로만(늦게 끝난 옛 쓰기가 되돌리지 않게). */
export async function bumpVisit(db: Db, kind: SubjectKind, id: string, now: Date): Promise<void> {
  if (!isUuid(id)) return;
  await db.insert(entityVisits)
    .values({ entityKind: kind, entityId: id, count: 1, firstVisitedAt: now, lastVisitedAt: now })
    .onConflictDoUpdate({
      target: [entityVisits.entityKind, entityVisits.entityId],
      set: {
        count: sql`${entityVisits.count} + 1`,
        lastVisitedAt: sql`greatest(${entityVisits.lastVisitedAt}, excluded.last_visited_at)`,
      },
    });
}

/** 방문 수 — 키 = visitKey(kind, id). 행 수는 대상 수를 넘지 않는다(1인 사용 — 표 주석). */
export async function loadVisits(db: Db): Promise<Map<string, number>> {
  const rows = await db.select().from(entityVisits);
  return new Map<string, number>(rows.map((r) => [visitKey(r.entityKind, r.entityId), r.count]));
}

/**
 * 기록 초기화(/spotlight [기록 초기화] — 스펙 §7 "노출·방문·조절"): 노출 칸 0·null, 숨긴 카드 복구(dismissed → active),
 * 조절·방문 비움. expired는 "사실이 지났다"라 기록이 아니므로 그대로 둔다. 한 트랜잭션 — 반쯤 지워진 상태를 남기지 않는다.
 */
export async function resetRecords(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(spotlightCards).set({ seenCount: 0, lastSeenAt: null, clickedAt: null });
    await tx.update(spotlightCards).set({ status: "active" }).where(eq(spotlightCards.status, "dismissed"));
    await tx.delete(spotlightPrefs);
    await tx.delete(entityVisits);
  });
}
```

- [ ] **Step 10: 통과 확인** — Run: `npx vitest run tests/spotlight/kinds.test.ts tests/spotlight/store.test.ts tests/db/schema.test.ts tests/db/anchor-schema.test.ts` · Expected: PASS(kinds 7 · store 13 · 기존 둘 무변). 이어서 `npx tsc --noEmit` · Expected: 0 오류(`.next/types` 2줄은 무시)

- [ ] **Step 11: 커밋**

```bash
mkdir -p .superpowers/sdd/plan-home-spotlight
printf '%s\n' \
  'feat(spotlight): 표 3개(0059)·종류 정본·형·저장소' \
  '' \
  'spotlight_cards(키 유일 · (status, kind) 인덱스) · spotlight_prefs · entity_visits를 추가만 한다.' \
  'kinds.ts = 16종·4갈래의 기본값·반감기·라벨·글리프·자동 여부(import 0 — schema·클라가 읽는다).' \
  'types.ts = 수집기 재료(PayloadOf)·초안·저장 행·점수 붙은 카드·화면형.' \
  'store.ts = 세 표의 유일한 입구: upsert는 노출 칸과 dismissed를 건드리지 않고 expired를 되살린다,' \
  'expireMissing은 회차가 돈 종류만 닫는다, 조절은 ×0.5·×1.5 누적 0.25~2.0, 방문은 대상별 계수기.' \
  '' \
  'Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>' \
  > .superpowers/sdd/plan-home-spotlight/cm-T1.txt
git add src/spotlight/kinds.ts src/spotlight/types.ts src/spotlight/store.ts src/spotlight/score.ts src/db/schema.ts \
  drizzle/0059_spotlight.sql drizzle/meta/0059_snapshot.json drizzle/meta/_journal.json \
  tests/spotlight/kinds.test.ts tests/spotlight/store.test.ts
git commit -F .superpowers/sdd/plan-home-spotlight/cm-T1.txt
```

---

### Task 2: score · filters · text(순수)

스펙 §3 "요인" 두 표와 "먼저 빼는 것"의 범용 셋(내가 한 변경·목적지 없는 대상·중복), §5 요소 6·7·8(대상·변화 값·근거 조각)을 옮긴다. 세 파일 모두 순수 모듈이다. DB·네트워크·`Math.random`·`Date.now()`를 쓰지 않고, 시각은 인자로 받는다.

**Files:**
- Create: `src/spotlight/filters.ts` · `src/spotlight/text.ts`
- Modify: `src/spotlight/score.ts`(Task 1의 조절 부분을 품은 **전문으로 교체**)
- Test: `tests/spotlight/score.test.ts` · `tests/spotlight/filters.test.ts` · `tests/spotlight/text.test.ts`

**Interfaces:**
- Consumes: Task 1 `KIND_META`·`FAMILY_HALF_LIFE_DAYS`·`visitKey`·`KindId`(`./kinds`) · `CardDraft`·`ScoredDraft`·`Card`·`CardFactors`·`LiveFactors`·`ScoredCard`·`PayloadOf`(`./types`) · `fmtDate(d: Date, tz?: string): string`(`@/app/format-time` — 순수, "MM-DD")
- Produces:
  - `src/spotlight/score.ts`: 골격 상수·함수 전부(`MAGNITUDE_RANGE`·`RARITY_MIN`·`DISTANCE_MAX`·`VERIFY_MAX`·`SEEN_DECAY`·`CLICKED_FACTOR`·`SEEN_RECOVER_DAYS`·`PREF_RANGE`·`PREF_LESS`·`PREF_MORE`·`NOVELTY_BOOST`·`EXPIRE_FRESHNESS` · `magnitudeFactor`·`rarityFactor`·`distanceFactor`·`scoreDrafts`·`freshness`·`isExpired`·`seenFactor`·`noveltyFactor`·`scoreLive`·`nextPref`) + 추가 상수 `MAGNITUDE_LOG_SLOPE = 0.5` · `DISTANCE_W_ANCHOR = 0.4` · `DISTANCE_W_VISIT = 0.1` · `DISTANCE_W_FLAGGED = 0.2` · `DISTANCE_W_HIGHLIGHT = 0.1`(스펙 식의 계수에 이름을 붙인 것 — 초안자 메모 4·5)
  - `src/spotlight/filters.ts`: `filterDrafts(drafts)` — 골격 그대로
  - `src/spotlight/text.ts`: `CardText` · `cardText(card)` · `cardChars(t)` — 골격 그대로 + 상수 `QUOTE_MAX_CHARS = 60` · `REASON_TITLE_MAX_CHARS = 40`
  - 계약(Task 3·7·8이 기대는 것):
    - `scoreDrafts`는 입력 순서를 지키고 draft의 칸을 전부 보존한 새 객체에 `family`·`factors`·`baseScore`를 더한다. 같은 종류가 1장뿐이면 `magnitude = 1.0`이다.
    - `scoreLive`는 입력 순서를 지키고, 거르지 않는다(active만 넘기는 것은 부르는 쪽 몫). 조절이 없는 종류는 1.0이다.
    - `filterDrafts`의 `kept`는 입력 순서 그대로다. 같은 키의 동시각은 앞의 것이 이긴다. `dropped`는 user·dead_subject를 입력 순서로 먼저, duplicate를 그 뒤에 입력 순서로 담는다.
    - `cardText`는 저장 재료만 읽는다(시각 인자 없음 — 상대 시각은 화면 몫). 숫자는 `toLocaleString("en-US")`, 증감은 부호를 포함하고, 변화는 `"이전 → 이후"`로 쓴다.

**배경(구현자가 모르는 것):**
- 크기 식(스펙은 "중앙값 대비 로그 척도"만 정했다 — 코디네이터 확정): `magnitude = clamp(1 + 0.5·log₂((raw+1)/(median+1)), 0.6, 1.6)`. 원값이 중앙값의 약 4배면 +1.0(→ 상한 1.6), 약 ¼이면 −1.0(→ 하한 0.6)이다. `+1`은 원값 0(이관 논문 0편 등)에서 log가 −∞로 가지 않게 하는 평활이다. 그 종류 카드가 1장뿐이면 1.0이다(비교 대상이 없다).
- 드묾 `1/√n`(n = 이번 회차의 같은 종류 장수), 바닥 0.4. 거리 `1 + min(0.5, 0.4·[앵커 엔티티] + 0.1·log₂(1+방문 수) + 0.2·[핀·나중에·메모 걸린 논문] + 0.1·[하이라이트 있음])`. 확인 가치는 수집기가 준 `verify`를 1.0~1.2로 자른다.
- 신선도 `0.5^(경과일 ÷ 반감기)`, 반감기는 갈래 단위(`FAMILY_HALF_LIFE_DAYS` — discovery null = 1.0). 미래 시각은 경과 0으로 본다. 만료 = 신선도 < 0.02(반감기의 약 5.64배 — library 28일 0.0206 · 29일 0.0179).
- 본 횟수 `0.5^seen_count`, 눌러서 가 봤으면 ×0.2. 발견 갈래는 마지막 노출(`last_seen_at`과 `clicked_at` 중 늦은 쪽)이 14일 지났으면 1.0으로 원복한다(클릭 할인까지 — 발견은 다시 나올 수 있다는 스펙 §3의 전제).
- 안 가본 곳: 발견 갈래에서 대상 방문 0회면 ×1.15. 서재 밖 대상(`subjectId` null — gap)은 방문할 수 없으므로 늘 0회로 본다.
- `fmtDate`(`src/app/format-time.ts:49`)는 **로컬 시각** "MM-DD"다(서버 = 사용자 PC = KST). vitest는 `TZ=UTC`(`vitest.config.ts`)라 견본 시각은 두 시간대에서 날짜가 같은 `2026-09-19T11:29:52.039Z`를 쓴다.
- `venue_rank.line`은 `paper_events.title`에서 논문 제목을 뗀 변화 부분이다. 실제 원문 모양: `"<제목> — ImageNet #3→#1"`(`src/ingest/harvest-cwc.ts:233`), `"<제목> — NeurIPS 2024 게재 확인"`(`src/ingest/venues.ts:140`). `author_profile.enteredTop10`은 저자의 피인용 상위 목록에 새로 든 논문 수다(`src/ingest/author-snapshot.ts:81`) — 화면 낱말은 "대표작 진입".
- 견본 출처: 2026-10-02 프로토타입 픽스처(`git show prototype/home-spotlight:src/app/home/prototype/fixture.ts`)의 실측 값을 쓴다. gap 문구는 코디네이터가 정했다("서재에 없음" / "서재 N편이 인용").

- [ ] **Step 1: 실패하는 테스트 작성 — score**

`tests/spotlight/score.test.ts`:

```ts
/**
 * 스포트라이트 점수(스펙 §3 "요인" 두 표) — 순수 함수 경계.
 * - 기록 0이면 개인 요인 전부 1.0(SP5) · 반감기 지점 = 0.5 · 범위 clamp
 * - 크기 = 종류별 중앙값 대비 로그 척도(1 + 0.5·log₂((raw+1)/(median+1)), 0.6~1.6) · 단독 종류는 1.0
 * - 발견 갈래: 신선도 1.0 · 본 횟수 14일 원복 · 안 가본 곳 ×1.15(다른 갈래는 1.0)
 */
import { describe, it, expect } from "vitest";
import { KIND_META, type KindId } from "@/spotlight/kinds";
import type { Card, CardDraft } from "@/spotlight/types";
import {
  CLICKED_FACTOR, DISTANCE_MAX, DISTANCE_W_ANCHOR, DISTANCE_W_FLAGGED, DISTANCE_W_HIGHLIGHT, DISTANCE_W_VISIT,
  EXPIRE_FRESHNESS, MAGNITUDE_LOG_SLOPE, MAGNITUDE_RANGE, NOVELTY_BOOST, PREF_LESS, PREF_MORE, PREF_RANGE,
  RARITY_MIN, SEEN_DECAY, SEEN_RECOVER_DAYS, VERIFY_MAX,
  distanceFactor, freshness, isExpired, magnitudeFactor, nextPref, noveltyFactor, rarityFactor, scoreDrafts, scoreLive, seenFactor,
} from "@/spotlight/score";

const NOW = new Date("2026-10-02T00:00:00Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const NO_SIG = { isAnchorEntity: false, visits: 0, flaggedPaper: false, hasHighlight: false };

function draft(key: string, kind: KindId, magnitudeRaw: number, over: Partial<CardDraft> = {}): CardDraft {
  return {
    key, kind, subjectKind: "paper", subjectId: key, payload: { title: key, citedBy: 1 }, href: `/papers/${key}`,
    anchorKey: null, occurredAt: NOW, magnitudeRaw, verify: 1, paperIds: [], actor: "llm", subjectAlive: true, ...over,
  };
}
function card(kind: KindId, over: Partial<Card> = {}): Card {
  return {
    id: "c1", key: `${kind}:s1:x`, kind, family: KIND_META[kind].family, subjectKind: "paper", subjectId: "s1",
    payload: { title: "t", citedBy: 1 }, href: "/papers/s1", anchorKey: null, occurredAt: NOW,
    factors: { kind: KIND_META[kind].base, magnitude: 1, rarity: 1, distance: 1, verify: 1 }, baseScore: 0.8, status: "active",
    seenCount: 0, lastSeenAt: null, clickedAt: null, createdAt: NOW, updatedAt: NOW, ...over,
  };
}

describe("상수 — 스펙 §3 · Global Constraints 값", () => {
  it("요인 범위·감쇠·조절·만료", () => {
    expect({
      MAGNITUDE_RANGE: [...MAGNITUDE_RANGE], MAGNITUDE_LOG_SLOPE, RARITY_MIN, DISTANCE_MAX, VERIFY_MAX,
      DISTANCE_W_ANCHOR, DISTANCE_W_VISIT, DISTANCE_W_FLAGGED, DISTANCE_W_HIGHLIGHT,
      SEEN_DECAY, CLICKED_FACTOR, SEEN_RECOVER_DAYS, PREF_RANGE: [...PREF_RANGE], PREF_LESS, PREF_MORE, NOVELTY_BOOST, EXPIRE_FRESHNESS,
    }).toEqual({
      MAGNITUDE_RANGE: [0.6, 1.6], MAGNITUDE_LOG_SLOPE: 0.5, RARITY_MIN: 0.4, DISTANCE_MAX: 1.5, VERIFY_MAX: 1.2,
      DISTANCE_W_ANCHOR: 0.4, DISTANCE_W_VISIT: 0.1, DISTANCE_W_FLAGGED: 0.2, DISTANCE_W_HIGHLIGHT: 0.1,
      SEEN_DECAY: 0.5, CLICKED_FACTOR: 0.2, SEEN_RECOVER_DAYS: 14, PREF_RANGE: [0.25, 2], PREF_LESS: 0.5, PREF_MORE: 1.5,
      NOVELTY_BOOST: 1.15, EXPIRE_FRESHNESS: 0.02,
    });
  });
});

describe("기본 점수 요인", () => {
  it("magnitudeFactor — 중앙값이면 1.0 · 로그 척도 · 0.6~1.6 clamp · 비정상 입력은 1.0", () => {
    expect(magnitudeFactor(3, 3)).toBe(1);
    expect(magnitudeFactor(0, 0)).toBe(1);
    expect(magnitudeFactor(3, 1)).toBeCloseTo(1.5, 10);     // (4/2) → +0.5
    expect(magnitudeFactor(2, 3)).toBeCloseTo(0.79248, 4);  // 1 + 0.5·log₂(3/4)
    expect(magnitudeFactor(7, 1)).toBe(1.6);                // 1 + 0.5·2 = 2 → 상한
    expect(magnitudeFactor(0, 3)).toBe(0.6);                // 1 + 0.5·(−2) = 0 → 하한
    expect(magnitudeFactor(-5, 0)).toBe(1);                 // 음수 원값은 0으로
    expect(magnitudeFactor(Number.NaN, 3)).toBe(1);
  });

  it("rarityFactor — 1/√n, 바닥 0.4", () => {
    expect(rarityFactor(0)).toBe(1);
    expect(rarityFactor(1)).toBe(1);
    expect(rarityFactor(4)).toBe(0.5);
    expect(rarityFactor(6)).toBeCloseTo(0.40825, 4);
    expect(rarityFactor(9)).toBe(0.4);
    expect(rarityFactor(100)).toBe(0.4);
  });

  it("distanceFactor — 기록 0 = 1.0 · 가산 · 1.5 상한", () => {
    expect(distanceFactor(NO_SIG)).toBe(1);
    expect(distanceFactor({ ...NO_SIG, isAnchorEntity: true })).toBeCloseTo(1.4, 10);
    expect(distanceFactor({ ...NO_SIG, visits: 1 })).toBeCloseTo(1.1, 10);
    expect(distanceFactor({ ...NO_SIG, visits: 3 })).toBeCloseTo(1.2, 10);
    expect(distanceFactor({ ...NO_SIG, flaggedPaper: true })).toBeCloseTo(1.2, 10);
    expect(distanceFactor({ ...NO_SIG, hasHighlight: true })).toBeCloseTo(1.1, 10);
    expect(distanceFactor({ ...NO_SIG, isAnchorEntity: true, flaggedPaper: true })).toBe(1.5);
    expect(distanceFactor({ isAnchorEntity: true, visits: 100, flaggedPaper: true, hasHighlight: true })).toBe(1.5);
  });

  it("scoreDrafts — 종류별 중앙값·장수 · 단독 종류는 크기 1.0 · 확인 가치 clamp · 입력 순서·칸 보존", () => {
    let calls = 0;
    const sig = (d: CardDraft) => { calls++; return d.key === "a3" ? { ...NO_SIG, isAnchorEntity: true } : NO_SIG; };
    const out = scoreDrafts([
      draft("a1", "concept_merge", 1), draft("a2", "concept_merge", 3), draft("a3", "concept_merge", 7),
      draft("g", "gap", 25, { verify: 1.3 }), draft("h", "concept_rename", 2, { verify: 0.9 }),
    ], sig);
    expect(calls).toBe(5);
    expect(out.map((o) => o.key)).toEqual(["a1", "a2", "a3", "g", "h"]);
    const r3 = 1 / Math.sqrt(3);
    // concept_merge 3장 — 중앙값 3: raw 1 → 1+0.5·log₂(2/4)=0.5 → 하한 0.6 · raw 3 → 1.0 · raw 7 → 1+0.5·log₂(8/4)=1.5
    expect(out[0].factors.magnitude).toBe(0.6);
    expect(out[0].factors.rarity).toBeCloseTo(r3, 10);
    expect(out[0].baseScore).toBeCloseTo(1.0 * 0.6 * r3, 10);
    expect(out[1].factors.magnitude).toBe(1);
    expect(out[1].baseScore).toBeCloseTo(r3, 10);
    expect(out[2].factors.magnitude).toBeCloseTo(1.5, 10);
    expect(out[2].factors.distance).toBeCloseTo(1.4, 10);
    expect(out[2].baseScore).toBeCloseTo(1.5 * r3 * 1.4, 10);
    // gap 1장 — 비교 대상이 없어 크기 1.0 · 드묾 1.0 · 확인 가치 1.3 → 1.2
    expect(out[3].factors).toEqual({ kind: 0.6, magnitude: 1, rarity: 1, distance: 1, verify: 1.2 });
    expect(out[3].baseScore).toBeCloseTo(0.72, 10);
    expect(out[4].factors).toEqual({ kind: 0.7, magnitude: 1, rarity: 1, distance: 1, verify: 1 }); // 0.9 → 1.0
    expect(out[0].family).toBe("library");
    expect(out[3]).toMatchObject({ family: "discovery", magnitudeRaw: 25, actor: "llm", href: "/papers/g" });
  });

  it("scoreDrafts — 짝수 장의 중앙값은 가운데 둘의 평균", () => {
    const out = scoreDrafts([draft("x", "citation_surge", 1), draft("y", "citation_surge", 3)], () => NO_SIG);
    expect(out[0].factors.magnitude).toBeCloseTo(0.70752, 4); // 중앙값 2: 1 + 0.5·log₂(2/3)
    expect(out[1].factors.magnitude).toBeCloseTo(1.20752, 4); // 1 + 0.5·log₂(4/3)
  });
});

describe("요청 시 요인", () => {
  it("freshness — 반감기 지점 0.5 · 발견 갈래 1.0 · 미래 시각 1.0", () => {
    expect(freshness("concept_merge", ago(5), NOW)).toBeCloseTo(0.5, 10);
    expect(freshness("concept_merge", ago(10), NOW)).toBeCloseTo(0.25, 10);
    expect(freshness("citation_surge", ago(3), NOW)).toBeCloseTo(0.5, 10);
    expect(freshness("why_note", ago(7), NOW)).toBeCloseTo(0.5, 10);
    expect(freshness("gap", ago(365), NOW)).toBe(1);
    expect(freshness("concept_merge", NOW, NOW)).toBe(1);
    expect(freshness("concept_merge", new Date(NOW.getTime() + DAY), NOW)).toBe(1);
  });

  it("isExpired — 신선도 < 0.02(반감기의 약 5.64배) · 발견 갈래는 만료 없음", () => {
    expect(isExpired("concept_merge", ago(28), NOW)).toBe(false); // 0.0206
    expect(isExpired("concept_merge", ago(29), NOW)).toBe(true);  // 0.0179
    expect(isExpired("citation_surge", ago(16), NOW)).toBe(false);
    expect(isExpired("citation_surge", ago(17), NOW)).toBe(true);
    expect(isExpired("gap", ago(3650), NOW)).toBe(false);
  });

  it("seenFactor — 기록 0 = 1.0 · 0.5^seen · 눌러 가 봤으면 ×0.2", () => {
    expect(seenFactor(card("citation_surge"), NOW)).toBe(1);
    expect(seenFactor(card("citation_surge", { seenCount: 1, lastSeenAt: ago(1) }), NOW)).toBe(0.5);
    expect(seenFactor(card("citation_surge", { seenCount: 3, lastSeenAt: ago(1) }), NOW)).toBe(0.125);
    expect(seenFactor(card("citation_surge", { seenCount: 1, lastSeenAt: ago(1), clickedAt: ago(1) }), NOW)).toBeCloseTo(0.1, 10);
    expect(seenFactor(card("citation_surge", { clickedAt: ago(1) }), NOW)).toBeCloseTo(0.2, 10);
  });

  it("seenFactor — 발견 갈래만 마지막 노출 14일 뒤 원복(노출·클릭 중 늦은 쪽 기준)", () => {
    expect(seenFactor(card("gap", { seenCount: 2, lastSeenAt: ago(13) }), NOW)).toBe(0.25);
    expect(seenFactor(card("gap", { seenCount: 2, lastSeenAt: ago(14) }), NOW)).toBe(1);
    expect(seenFactor(card("gap", { seenCount: 1, lastSeenAt: ago(20), clickedAt: ago(20) }), NOW)).toBe(1);
    expect(seenFactor(card("gap", { seenCount: 1, lastSeenAt: ago(20), clickedAt: ago(1) }), NOW)).toBeCloseTo(0.1, 10);
    expect(seenFactor(card("concept_merge", { seenCount: 2, lastSeenAt: ago(30) }), NOW)).toBe(0.25); // 다른 갈래는 원복 없음
  });

  it("noveltyFactor — 발견 갈래에서 방문 0회면 ×1.15 · 다른 갈래는 1.0 · 서재 밖 대상은 늘 0회", () => {
    const visits = new Map([["paper:s1", 2]]);
    expect(noveltyFactor(card("gap", { subjectId: "s1" }), visits)).toBe(1);
    expect(noveltyFactor(card("gap", { subjectId: "s2" }), visits)).toBe(NOVELTY_BOOST);
    expect(noveltyFactor(card("gap", { subjectKind: "external", subjectId: null }), visits)).toBe(NOVELTY_BOOST);
    expect(noveltyFactor(card("unopened_hub", { subjectId: "s1" }), visits)).toBe(1);
    expect(noveltyFactor(card("concept_merge", { subjectId: "s2" }), visits)).toBe(1);
    expect(noveltyFactor(card("gap", { subjectId: "s2" }), new Map())).toBe(NOVELTY_BOOST);
  });

  it("scoreLive — 기록 0이면 live 전부 1.0 · score = feedScore = baseScore", () => {
    const [s] = scoreLive([card("concept_merge")], { now: NOW, prefs: new Map(), visits: new Map() });
    expect(s.live).toEqual({ freshness: 1, seen: 1, pref: 1, novelty: 1 });
    expect(s.score).toBeCloseTo(0.8, 10);
    expect(s.feedScore).toBeCloseTo(0.8, 10);
  });

  it("scoreLive — 네 요인의 곱 · feedScore는 본 횟수·안 가본 곳을 빼고 조절은 넣는다 · 입력 순서", () => {
    const out = scoreLive([
      card("citation_surge", { id: "w", occurredAt: ago(3), seenCount: 1, lastSeenAt: ago(1), clickedAt: ago(1) }),
      card("gap", { id: "g", subjectId: "s9" }),
    ], { now: NOW, prefs: new Map<KindId, number>([["citation_surge", 0.5]]), visits: new Map() });
    expect(out.map((o) => o.id)).toEqual(["w", "g"]);
    expect(out[0].live.freshness).toBeCloseTo(0.5, 10);
    expect(out[0].live.seen).toBeCloseTo(0.1, 10);
    expect(out[0].live.pref).toBe(0.5);
    expect(out[0].live.novelty).toBe(1);
    expect(out[0].score).toBeCloseTo(0.8 * 0.5 * 0.1 * 0.5, 10);
    expect(out[0].feedScore).toBeCloseTo(0.8 * 0.5 * 0.5, 10);
    expect(out[1].live).toEqual({ freshness: 1, seen: 1, pref: 1, novelty: NOVELTY_BOOST });
    expect(out[1].score).toBeCloseTo(0.92, 10);
    expect(out[1].feedScore).toBeCloseTo(0.8, 10);
  });

  it("nextPref — 덜 ×0.5 · 더 ×1.5 누적, 0.25~2.0", () => {
    expect(nextPref(1, "less")).toBe(0.5);
    expect(nextPref(0.5, "less")).toBe(0.25);
    expect(nextPref(0.25, "less")).toBe(0.25);
    expect(nextPref(1, "more")).toBe(1.5);
    expect(nextPref(1.5, "more")).toBe(2);
    expect(nextPref(2, "more")).toBe(2);
    expect(nextPref(0.25, "more")).toBe(0.375);
    expect(nextPref(2, "less")).toBe(1);
    expect(nextPref(Number.NaN, "less")).toBe(0.5); // 깨진 값은 중립(1.0)에서 다시 시작
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/spotlight/score.test.ts` · Expected: FAIL(`magnitudeFactor` 등 export 없음 — Task 1의 score.ts에는 조절 부분뿐)

- [ ] **Step 3: 구현 — score.ts 전문으로 교체**

`src/spotlight/score.ts`(Task 1의 `PREF_RANGE`·`PREF_LESS`·`PREF_MORE`·`nextPref`는 글자 그대로 들어 있다):

```ts
/**
 * 스포트라이트 점수(스펙 §3 "요인" 두 표) — **순수**(DB·네트워크·Math.random·Date.now() 0 — 시각은 인자).
 *
 * 두 층으로 나눈 이유: 기본 점수(종류·크기·드묾·거리·확인 가치)는 서재 자체의 사실이라 잡이 회차마다 계산해 저장한다
 * (/spotlight가 요인 내역을 보인다). 요청 시 요인(신선도·본 횟수·내 조절·안 가본 곳)은 시각·기록에 따라 매 요청 바뀌어
 * 저장하면 곧 낡는다. 기록이 0이면 개인 요인은 전부 1.0이다(SP5 — 개발 중이라 사용 기록이 거의 없다).
 * 숫자는 이 파일과 kinds.ts의 상수 한 벌이다(Global Constraints). 다른 파일에 다시 적지 않는다.
 */
import { FAMILY_HALF_LIFE_DAYS, KIND_META, visitKey, type KindId } from "./kinds";
import type { Card, CardDraft, CardFactors, LiveFactors, ScoredCard, ScoredDraft } from "./types";

/** 크기 범위(스펙 §3). 절대값이면 대형 논문만 뜨므로 그 종류 중앙값 대비 로그 척도로 잰다. */
export const MAGNITUDE_RANGE = [0.6, 1.6] as const;
/** 크기 로그 척도의 기울기 — 1 + 0.5·log₂((raw+1)/(median+1)). 원값이 중앙값의 약 4배면 상한, ¼이면 하한에 닿는다. */
export const MAGNITUDE_LOG_SLOPE = 0.5;
/** 드묾 바닥 — 같은 종류 n장이면 1/√n, 0.4 아래로 가지 않는다(흔한 종류가 덱을 채우지 않게, 그래도 사라지지는 않게). */
export const RARITY_MIN = 0.4;
/** 거리 상한(스펙 §3 식의 1 + min(0.5, …)). 아래 넷이 그 식의 계수다. */
export const DISTANCE_MAX = 1.5;
export const DISTANCE_W_ANCHOR = 0.4;    // 대상이 앵커 엔티티
export const DISTANCE_W_VISIT = 0.1;     // × log₂(1 + 방문 수)
export const DISTANCE_W_FLAGGED = 0.2;   // 핀·나중에·메모가 걸린 논문
export const DISTANCE_W_HIGHLIGHT = 0.1; // 하이라이트 있음
/** 확인 가치 상한 — LLM 확신이 낮거나 안전장치 문턱 근처였던 변경을 먼저(틀렸을 가능성이 높은 것). 하한은 1.0. */
export const VERIFY_MAX = 1.2;
/** 본 횟수 — 0.5^seen_count, 눌러서 가 봤으면 ×0.2. 발견 갈래는 마지막 노출 14일 뒤 원복(발견은 다시 나올 수 있다). */
export const SEEN_DECAY = 0.5;
export const CLICKED_FACTOR = 0.2;
export const SEEN_RECOVER_DAYS = 14;
/** 내 조절 배수 범위·한 번에 곱하는 값(스펙 §3 — 덜 보기 ×0.5 · 더 보기 ×1.5 누적, 0.25~2.0). */
export const PREF_RANGE = [0.25, 2.0] as const;
export const PREF_LESS = 0.5;
export const PREF_MORE = 1.5;
/** 안 가본 곳 — 발견 갈래에서 대상 방문 0회면 ×1.15(X의 새 작성자 밀어주기). */
export const NOVELTY_BOOST = 1.15;
/** 만료 문턱 — 신선도가 이 아래(반감기의 약 5.64배)면 잡이 expired로 닫는다. */
export const EXPIRE_FRESHNESS = 0.02;

const DAY_MS = 86_400_000;
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** 크기 요인. raw = 종류별 원값(스펙 §3 표 "크기" 열 — 수집기가 준다), medianRaw = 그 종류 카드들의 중앙값.
 *  +1 평활: 원값 0(이관 0편 등)에서 log가 −∞로 가지 않게. 숫자가 아닌 입력은 중립 1.0(점수를 지어내지 않는다). */
export function magnitudeFactor(raw: number, medianRaw: number): number {
  if (!Number.isFinite(raw) || !Number.isFinite(medianRaw)) return 1;
  const r = Math.max(0, raw);
  const m = Math.max(0, medianRaw);
  return clamp(1 + MAGNITUDE_LOG_SLOPE * Math.log2((r + 1) / (m + 1)), MAGNITUDE_RANGE[0], MAGNITUDE_RANGE[1]);
}

/** 드묾 요인 — 같은 종류 n장이면 1/√n(바닥 RARITY_MIN). n ≤ 1은 1.0. */
export function rarityFactor(sameKindCount: number): number {
  if (!(sameKindCount > 1)) return 1;
  return Math.max(RARITY_MIN, 1 / Math.sqrt(sameKindCount));
}

/** 거리 요인 — 나와 가까운 대상일수록 크다(X의 팔로우 안/밖). 기록이 없으면 1.0. */
export function distanceFactor(sig: { isAnchorEntity: boolean; visits: number; flaggedPaper: boolean; hasHighlight: boolean }): number {
  const visits = Number.isFinite(sig.visits) ? Math.max(0, sig.visits) : 0;
  const add =
    (sig.isAnchorEntity ? DISTANCE_W_ANCHOR : 0) +
    DISTANCE_W_VISIT * Math.log2(1 + visits) +
    (sig.flaggedPaper ? DISTANCE_W_FLAGGED : 0) +
    (sig.hasHighlight ? DISTANCE_W_HIGHLIGHT : 0);
  return 1 + Math.min(DISTANCE_MAX - 1, add);
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * 기본 점수(잡) = 종류 기본값 × 크기 × 드묾 × 거리 × 확인 가치. 크기·드묾은 **이번 회차의 같은 종류 초안 전체**를 본다
 * (중앙값·장수). 그래서 거르기(filters) 뒤의 초안을 넘겨야 한다. 그 종류가 1장뿐이면 크기는 1.0(비교 대상 없음).
 * 입력 순서를 지키고, 초안의 칸을 전부 보존한 새 객체를 낸다.
 */
export function scoreDrafts(
  drafts: CardDraft[],
  sig: (d: CardDraft) => { isAnchorEntity: boolean; visits: number; flaggedPaper: boolean; hasHighlight: boolean },
): ScoredDraft[] {
  const raws = new Map<KindId, number[]>();
  for (const d of drafts) {
    const list = raws.get(d.kind) ?? [];
    list.push(d.magnitudeRaw);
    raws.set(d.kind, list);
  }
  const medians = new Map<KindId, number>([...raws].map(([k, xs]) => [k, median(xs)]));
  return drafts.map((d): ScoredDraft => {
    const n = raws.get(d.kind)?.length ?? 1;
    const factors: CardFactors = {
      kind: KIND_META[d.kind].base,
      magnitude: n <= 1 ? 1 : magnitudeFactor(d.magnitudeRaw, medians.get(d.kind) ?? d.magnitudeRaw),
      rarity: rarityFactor(n),
      distance: distanceFactor(sig(d)),
      verify: clamp(Number.isFinite(d.verify) ? d.verify : 1, 1, VERIFY_MAX),
    };
    const baseScore = factors.kind * factors.magnitude * factors.rarity * factors.distance * factors.verify;
    return { ...d, family: KIND_META[d.kind].family, factors, baseScore };
  });
}

/** 신선도 — 0.5^(경과일 ÷ 갈래 반감기). 발견 갈래(반감기 없음)는 1.0. 미래 시각은 경과 0(시계 어긋남이 1을 넘기지 않게). */
export function freshness(kind: KindId, occurredAt: Date, now: Date): number {
  const halfLife = FAMILY_HALF_LIFE_DAYS[KIND_META[kind].family];
  if (halfLife == null) return 1;
  const days = Math.max(0, (now.getTime() - occurredAt.getTime()) / DAY_MS);
  return Math.pow(0.5, days / halfLife);
}

/** 잡의 만료 판정(스펙 §3 — 신선도 < 0.02). */
export function isExpired(kind: KindId, occurredAt: Date, now: Date): boolean {
  return freshness(kind, occurredAt, now) < EXPIRE_FRESHNESS;
}

/** 본 횟수 요인 — 노출 할인(LinkedIn impression discounting·Readwise). 발견 갈래는 마지막 노출(노출·클릭 중 늦은 쪽)이
 *  14일 지나면 1.0으로 원복한다(클릭 할인까지 — 다시 볼 만한 발견이 영영 묻히지 않게). */
export function seenFactor(card: Pick<Card, "kind" | "seenCount" | "lastSeenAt" | "clickedAt">, now: Date): number {
  if (KIND_META[card.kind].family === "discovery") {
    const last = Math.max(card.lastSeenAt?.getTime() ?? -Infinity, card.clickedAt?.getTime() ?? -Infinity);
    if (Number.isFinite(last) && now.getTime() - last >= SEEN_RECOVER_DAYS * DAY_MS) return 1;
  }
  const base = Math.pow(SEEN_DECAY, Math.max(0, card.seenCount));
  return card.clickedAt ? base * CLICKED_FACTOR : base;
}

/** 안 가본 곳 — 발견 갈래에서 대상 방문 0회면 NOVELTY_BOOST. 서재 밖 대상(subjectId null)은 방문할 수 없어 늘 0회다. */
export function noveltyFactor(card: Pick<Card, "kind" | "subjectKind" | "subjectId">, visits: Map<string, number>): number {
  if (KIND_META[card.kind].family !== "discovery") return 1;
  const n = card.subjectId == null ? 0 : visits.get(visitKey(card.subjectKind, card.subjectId)) ?? 0;
  return n === 0 ? NOVELTY_BOOST : 1;
}

/**
 * 요청 시 점수. score = 기본 × 신선도 × 본 횟수 × 조절 × 안 가본 곳(덱 추첨용) · feedScore = 기본 × 신선도 × 조절(목록용 —
 * 목록은 놓친 카드를 찾는 곳이라 본 횟수 할인이 없다, SP9). 거르지 않는다(active만 넘기는 것은 부르는 쪽). 입력 순서 유지.
 */
export function scoreLive(cards: Card[], ctx: { now: Date; prefs: Map<KindId, number>; visits: Map<string, number> }): ScoredCard[] {
  return cards.map((c): ScoredCard => {
    const live: LiveFactors = {
      freshness: freshness(c.kind, c.occurredAt, ctx.now),
      seen: seenFactor(c, ctx.now),
      pref: ctx.prefs.get(c.kind) ?? 1,
      novelty: noveltyFactor(c, ctx.visits),
    };
    return {
      ...c, live,
      score: c.baseScore * live.freshness * live.seen * live.pref * live.novelty,
      feedScore: c.baseScore * live.freshness * live.pref,
    };
  });
}

/** 다음 배수 — 누적 곱을 범위로 자른다. 바닥·천장에서 같은 방향을 다시 눌러도 그대로다(되돌리기는 반대 방향 또는 clearPref). */
export function nextPref(current: number, action: "less" | "more"): number {
  const cur = Number.isFinite(current) ? current : 1;
  return clamp(cur * (action === "less" ? PREF_LESS : PREF_MORE), PREF_RANGE[0], PREF_RANGE[1]);
}
```

- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/spotlight/score.test.ts tests/spotlight/store.test.ts` · Expected: PASS(store의 bumpPref가 교체된 nextPref로도 그대로 통과)

- [ ] **Step 5: 실패하는 테스트 작성 — filters**

`tests/spotlight/filters.test.ts`:

```ts
/**
 * 보여 주면 안 되는 것 제거(스펙 §3 "먼저 빼는 것" 중 범용 셋) — 순수.
 * 순위와 "보여도 되는가"는 별개다. 거르기가 먼저고 점수는 그 뒤다(스펙 §2).
 * - actor=user(내가 한 변경 — 이미 안다) · subjectAlive=false(목적지 없음) · 같은 키 중복(occurredAt 최신 하나)
 * - 일괄 적재분·proposed·되돌려진 변경은 원천을 아는 수집기가 거른다(여기 아님)
 */
import { describe, it, expect } from "vitest";
import type { CardDraft } from "@/spotlight/types";
import { filterDrafts } from "@/spotlight/filters";

const T1 = new Date("2026-10-01T00:00:00Z");
const T2 = new Date("2026-10-02T00:00:00Z");
function draft(key: string, over: Partial<CardDraft> = {}): CardDraft {
  return {
    key, kind: "concept_merge", subjectKind: "method", subjectId: key,
    payload: { fromName: "A", toName: "B", papers: 1 }, href: `/concepts/${key}`, anchorKey: null,
    occurredAt: T1, magnitudeRaw: 1, verify: 1, paperIds: [], actor: "llm", subjectAlive: true, ...over,
  };
}

describe("filterDrafts", () => {
  it("user 제거 · 목적지 없음 제거 · 같은 키는 최신 하나 — kept는 입력 순서, dropped는 user·dead 먼저 그다음 duplicate", () => {
    const x1 = draft("x", { occurredAt: T1, href: "/x1" });
    const x2 = draft("x", { occurredAt: T2, href: "/x2" });
    const x3 = draft("x", { occurredAt: T1, href: "/x3" });
    const y = draft("y");
    const { kept, dropped } = filterDrafts([
      draft("u", { actor: "user" }), x1, draft("dead", { subjectAlive: false }), x2, y, x3,
    ]);
    expect(kept).toEqual([x2, y]);
    expect(dropped).toEqual([
      { key: "u", why: "user" }, { key: "dead", why: "dead_subject" },
      { key: "x", why: "duplicate" }, { key: "x", why: "duplicate" },
    ]);
  });

  it("user이면서 목적지 없음은 user로 센다 · 거른 초안은 중복 경쟁에 끼지 않는다", () => {
    const keep = draft("k", { occurredAt: T1 });
    const { kept, dropped } = filterDrafts([draft("k", { actor: "user", occurredAt: T2, subjectAlive: false }), keep]);
    expect(kept).toEqual([keep]);
    expect(dropped).toEqual([{ key: "k", why: "user" }]);
  });

  it("같은 키·같은 시각은 앞의 것 · system 행위자는 남긴다 · 빈 입력", () => {
    const a = draft("z", { href: "/a", actor: "system" });
    const b = draft("z", { href: "/b" });
    expect(filterDrafts([a, b]).kept).toEqual([a]);
    expect(filterDrafts([])).toEqual({ kept: [], dropped: [] });
  });
});
```

- [ ] **Step 6: 실패 확인** — Run: `npx vitest run tests/spotlight/filters.test.ts` · Expected: FAIL(`@/spotlight/filters` 해석 실패)

- [ ] **Step 7: 구현 — filters.ts**

`src/spotlight/filters.ts`:

```ts
/**
 * 보여 주면 안 되는 것 제거(스펙 §3 "먼저 빼는 것") — **순수**.
 * 순위와 "보여도 되는가"는 별개다. 여기가 먼저고 점수(score.ts)는 그 뒤다(스펙 §2 — X 파이프라인의 순서).
 * 이 파일은 원천을 몰라도 판정할 수 있는 셋만 맡는다.
 *   user         — 이력 행의 actor='user'(내가 직접 한 변경 — 이미 아는 일)
 *   dead_subject — 목적지가 없다(폐기·흡수된 개념, 지워진 논문 — 눌러도 갈 곳이 없다)
 *   duplicate    — 같은 키(같은 일)가 두 번 나왔다 — occurredAt이 최신인 하나만(동시각은 앞의 것 — 결정론)
 * 일괄 적재분·proposed 제안·되돌려진 변경은 원천 표를 읽어야 판정되므로 수집기가 거른다.
 */
import type { CardDraft } from "./types";

export function filterDrafts(drafts: CardDraft[]): {
  kept: CardDraft[];
  dropped: { key: string; why: "user" | "dead_subject" | "duplicate" }[];
} {
  const dropped: { key: string; why: "user" | "dead_subject" | "duplicate" }[] = [];
  const live: CardDraft[] = [];
  for (const d of drafts) {
    // user가 먼저다 — 내가 한 변경이면 목적지가 살아 있든 없든 이미 아는 일이다.
    if (d.actor === "user") dropped.push({ key: d.key, why: "user" });
    else if (!d.subjectAlive) dropped.push({ key: d.key, why: "dead_subject" });
    else live.push(d);
  }
  // 거른 초안은 중복 경쟁에 끼지 않는다 — user 행이 더 최신이라고 살아 있는 같은 키를 밀어내면 안 된다.
  const winner = new Map<string, CardDraft>();
  for (const d of live) {
    const cur = winner.get(d.key);
    if (!cur || d.occurredAt.getTime() > cur.occurredAt.getTime()) winner.set(d.key, d);
  }
  const kept: CardDraft[] = [];
  for (const d of live) {
    if (winner.get(d.key) === d) kept.push(d);
    else dropped.push({ key: d.key, why: "duplicate" });
  }
  return { kept, dropped };
}
```

- [ ] **Step 8: 통과 확인** — Run: `npx vitest run tests/spotlight/filters.test.ts` · Expected: PASS(3 it)

- [ ] **Step 9: 실패하는 테스트 작성 — text(16종 견본)**

`tests/spotlight/text.test.ts`:

```ts
/**
 * 카드 재료 → 화면 문장(스펙 §5 요소 6 대상 · 7 변화 값 · 8 근거 조각) — 16종 전부의 견본을 못박는다.
 * 규칙: 숫자는 en-US 천 단위 쉼표 · 증감은 부호 포함("+445")·색 톤 · 변화는 "이전 → 이후" · 인용(메모·하이라이트)은
 * 굽은 따옴표, 60자 넘으면 말줄임 · 근거 조각 안의 논문 제목은 40자에서 말줄임.
 * 문구를 바꾸려면 이 견본을 같이 고친다(카드에는 재료만 저장하므로 잡을 다시 돌릴 필요는 없다 — 스펙 §2).
 */
import { describe, it, expect } from "vitest";
import { KIND_IDS, type KindId } from "@/spotlight/kinds";
import type { CardPayload } from "@/spotlight/types";
import { QUOTE_MAX_CHARS, REASON_TITLE_MAX_CHARS, cardChars, cardText, type CardText } from "@/spotlight/text";

const t = (kind: KindId, payload: CardPayload) => cardText({ kind, payload });
const S = (subject: string, payload: string, reason: string, delta: CardText["delta"] = null): CardText =>
  ({ subject, payload, delta, reason });

const PPO = "Proximal Policy Optimization Algorithms";
const GPT3 = "Language Models are Few-Shot Learners";
const GPT2 = "Language Models are Unsupervised Multitask Learners";
const EFFNET = "EfficientNet: Rethinking Model Scaling for Convolutional Neural Networks";
const BERT = "BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding";
const TRPO = "Trust Region Policy Optimization (TRPO)";

const SAMPLES: { kind: KindId; payload: CardPayload; want: CardText }[] = [
  { kind: "concept_merge", payload: { fromName: "Trpo", toName: TRPO, papers: 1 },
    want: S(TRPO, `Trpo → ${TRPO}`, "논문 1편에 영향") },
  { kind: "concept_rename", payload: { fromName: "Flash Attention", toName: "FlashAttention", papers: 5 },
    want: S("FlashAttention", "Flash Attention → FlashAttention", "논문 5편에 연결") },
  { kind: "concept_new", payload: { name: "Group Relative Policy Optimization", papers: 3, firstPaperTitle: "DeepSeekMath" },
    want: S("Group Relative Policy Optimization", "논문 3편에 연결", "DeepSeekMath에서 처음 나옴") },
  { kind: "definition_change", payload: { name: "Mixture of Experts", ratio: 0.42 },
    want: S("Mixture of Experts", "정의 42% 바뀜", "정의 절을 새로 씀") },
  { kind: "author_corrected", payload: { name: "Naman Goyal", papers: 8 },
    want: S("Naman Goyal", "서재 8편 다시 연결", "저자 신원을 바로잡음") },
  { kind: "institution_change", payload: { name: "Google DeepMind", detail: "재지정: DeepMind → Google DeepMind", papers: 6 },
    want: S("Google DeepMind", "재지정: DeepMind → Google DeepMind", "논문 6편에 연결") },
  { kind: "citation_surge", payload: { title: PPO, from: 31090, to: 31535, citedInLibrary: 7 },
    want: S(PPO, "31,090 → 31,535", "서재 7편이 인용", { text: "+445", tone: "up" }) },
  { kind: "citation_milestone", payload: { title: GPT3, threshold: 50000, to: 50213 },
    want: S(GPT3, "피인용 50,000 돌파", "지금 50,213회") },
  { kind: "venue_rank", payload: { title: EFFNET, line: "ImageNet #3→#1" },
    want: S(EFFNET, "ImageNet #3→#1", "외부 기록 갱신") },
  { kind: "author_profile", payload: { name: "Alec Radford", hIndexDelta: 2, newPapers: 3, enteredTop10: 1, papers: 5 },
    want: S("Alec Radford", "h-index +2 · 새 논문 3편 · 대표작 진입 1편", "서재 5편") },
  { kind: "gap", payload: { title: GPT2, citedBy: 25 },
    want: S(GPT2, "서재에 없음", "서재 25편이 인용") },
  { kind: "unopened_hub", payload: { title: GPT3, citedInLibrary: 36, citations: 63480 },
    want: S(GPT3, "아직 안 열어 봄", "서재 36편이 인용 · 피인용 63,480") },
  { kind: "author_move", payload: { name: "Jane Doe", fromInst: "Google", toInst: "OpenAI", papers: 4 },
    want: S("Jane Doe", "Google → OpenAI", "서재 4편") },
  { kind: "anchor_bridge",
    payload: { name: "Chain-of-Thought Prompting", subject: "method", anchorA: "Reasoning", anchorB: "Agents", shareA: 0.46, shareB: 0.41 },
    want: S("Chain-of-Thought Prompting", "Reasoning 46% · Agents 41%", "개념이 두 앵커에 걸침") },
  { kind: "why_note", payload: { title: BERT, note: "실측 묶음 — 사전학습 계열 비교용", addedAt: "2026-09-19T11:29:52.039Z" },
    want: S(BERT, "“실측 묶음 — 사전학습 계열 비교용”", "09-19에 담으며 적음") },
  { kind: "highlight", payload: { title: "Attention Is All You Need", quote: "Self-attention could yield more interpretable models." },
    want: S("Attention Is All You Need", "“Self-attention could yield more interpretable models.”", "내가 밑줄 친 문장") },
];

describe("cardText — 16종 견본", () => {
  it("견본이 16종 전부를 KIND_IDS 순서로 한 번씩 덮는다", () => {
    expect(SAMPLES.map((s) => s.kind)).toEqual([...KIND_IDS]);
  });
  for (const s of SAMPLES) {
    it(s.kind, () => expect(t(s.kind, s.payload)).toEqual(s.want));
  }
});

describe("cardText — 경계", () => {
  it("증감 — 하락은 부호·down · 같으면 delta 없음 · 서재 인용 0이면 다른 근거", () => {
    expect(t("citation_surge", { title: "P", from: 1200, to: 1188, citedInLibrary: 2 }))
      .toEqual(S("P", "1,200 → 1,188", "서재 2편이 인용", { text: "-12", tone: "down" }));
    expect(t("citation_surge", { title: "P", from: 5, to: 5, citedInLibrary: 1 }).delta).toBeNull();
    expect(t("citation_surge", { title: "P", from: 10, to: 20, citedInLibrary: 0 }).reason).toBe("바깥 인용이 급증");
  });

  it("천 단위 쉼표 — 근거 조각의 숫자도", () => {
    expect(t("gap", { title: "G", citedBy: 1234 }).reason).toBe("서재 1,234편이 인용");
    expect(t("concept_merge", { fromName: "a", toName: "b", papers: 12000 }).reason).toBe("논문 12,000편에 영향");
  });

  it("인용 — 공백 접기 · 60자 넘으면 말줄임 · 깨진 날짜", () => {
    expect(QUOTE_MAX_CHARS).toBe(60);
    const long = "가".repeat(61);
    expect(t("why_note", { title: "T", note: long, addedAt: "2026-09-19T11:29:52.039Z" }).payload).toBe(`“${"가".repeat(60)}…”`);
    expect(t("why_note", { title: "T", note: "가".repeat(60), addedAt: "2026-09-19T11:29:52.039Z" }).payload).toBe(`“${"가".repeat(60)}”`);
    expect(t("highlight", { title: "T", quote: "  a\n\n  b  " }).payload).toBe("“a b”");
    expect(t("why_note", { title: "T", note: "n", addedAt: "not-a-date" }).reason).toBe("담으며 적음");
  });

  it("concept_new — 첫 논문 없음 · 긴 제목은 40자에서 말줄임", () => {
    expect(REASON_TITLE_MAX_CHARS).toBe(40);
    expect(t("concept_new", { name: "N", papers: 2, firstPaperTitle: null }).reason).toBe("적재 뒤에 새로 생김");
    expect(t("concept_new", { name: "N", papers: 2, firstPaperTitle: "x".repeat(50) }).reason).toBe(`${"x".repeat(40)}…에서 처음 나옴`);
  });

  it("author_profile — 0·null은 빼고, 전부 없으면 '프로필 갱신' · h-index 하락은 부호", () => {
    expect(t("author_profile", { name: "A", hIndexDelta: null, newPapers: 0, enteredTop10: 0, papers: 3 }).payload).toBe("프로필 갱신");
    expect(t("author_profile", { name: "A", hIndexDelta: 0, newPapers: 2, enteredTop10: 0, papers: 3 }).payload).toBe("새 논문 2편");
    expect(t("author_profile", { name: "A", hIndexDelta: -1, newPapers: 0, enteredTop10: 0, papers: 3 }).payload).toBe("h-index -1");
  });

  it("unopened_hub — 피인용 모름 · anchor_bridge — 논문 대상", () => {
    expect(t("unopened_hub", { title: "U", citedInLibrary: 4, citations: null }).reason).toBe("서재 4편이 인용");
    expect(t("anchor_bridge", { name: "P", subject: "paper", anchorA: "A", anchorB: "B", shareA: 0.5, shareB: 0.45 }))
      .toEqual(S("P", "A 50% · B 45%", "논문이 두 앵커에 걸침"));
  });
});

describe("cardChars — 장당 시간 재료(대상 + 변화 값 + 증감 + 근거)", () => {
  it("글자 수 합 · delta 없으면 0으로 센다", () => {
    expect(cardChars(S("abc", "1 → 2", "서재 7편", { text: "+1", tone: "up" }))).toBe(3 + 5 + 2 + 5);
    expect(cardChars(S("abc", "1 → 2", "서재 7편"))).toBe(3 + 5 + 5);
  });
  it("견본 — 인용 급증 PPO = 39 + 15 + 4 + 9", () => {
    expect(cardChars(t("citation_surge", SAMPLES[6].payload))).toBe(67);
  });
});
```

- [ ] **Step 10: 실패 확인** — Run: `npx vitest run tests/spotlight/text.test.ts` · Expected: FAIL(`@/spotlight/text` 해석 실패)

- [ ] **Step 11: 구현 — text.ts**

`src/spotlight/text.ts`:

```ts
/**
 * 카드 재료 → 화면 문장(스펙 §5 요소 6·7·8) — **순수**(DB·네트워크·Date.now() 0).
 *
 * 네 칸의 역할:
 *   subject(요소 6 대상)   — 목적지의 이름. 링크 문구가 곧 목적지를 말해야 한다(정보 향기). 정보 낱말이 먼저.
 *   payload(요소 7 변화 값) — 카드에서 가장 큰 글자. 바뀐 것은 "이전 → 이후", 변화가 아닌 발견은 상태 한 마디.
 *   delta                  — 부호 있는 증감(색 --ok/--err와 함께 — 색만으로 말하지 않는다). 숫자 증감이 있는 종류만.
 *   reason(요소 8 근거 조각) — "왜 눈여겨볼 만한가"의 구체적 단서 하나(서재 몇 편이 인용 · 언제 적음 — 작은 정보 격차).
 * 카드에는 재료만 저장하므로(스펙 §2) 이 파일의 문구를 고쳐도 잡을 다시 돌리지 않는다. 견본은 tests/spotlight/text.test.ts.
 * 숫자는 en-US 천 단위 쉼표(31,090)다. 상대 시각("3일 전")은 머리말(요소 5)의 몫이라 여기서 다루지 않는다.
 */
import { fmtDate } from "@/app/format-time";
import type { KindId } from "./kinds";
import type { Card, PayloadOf } from "./types";

export type CardText = { subject: string; payload: string; delta: { text: string; tone: "up" | "down" } | null; reason: string };

/** 따옴표 인용(메모·하이라이트)의 최대 글자 — 넘으면 말줄임. 변화 값 칸(23px)이 스포트라이트 높이(168)를 밀지 않게. */
export const QUOTE_MAX_CHARS = 60;
/** 근거 조각(13px 메타 줄) 안에 넣는 논문 제목의 최대 글자 — 조작 버튼과 같은 줄이라 길면 버튼을 민다. */
export const REASON_TITLE_MAX_CHARS = 40;

const ARROW = " → ";
const num = (x: number): string => x.toLocaleString("en-US");
const signed = (x: number): string => (x > 0 ? `+${num(x)}` : num(x));
const pct = (x: number): string => `${Math.round(x * 100)}%`;

/** 공백(줄바꿈 포함)을 하나로 접고, max 글자(코드 포인트)를 넘으면 max 글자 + "…". */
function clip(s: string, max: number): string {
  const one = s.replace(/\s+/g, " ").trim();
  const chars = [...one];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : one;
}
const quote = (s: string): string => `“${clip(s, QUOTE_MAX_CHARS)}”`;
const plain = (subject: string, payload: string, reason: string): CardText => ({ subject, payload, delta: null, reason });

type Builder<K extends KindId> = (p: PayloadOf[K]) => CardText;

// 종류 하나 = 한 줄. 종류를 더하면(kinds.ts 한 줄) 여기 한 줄 — 빠뜨리면 이 표의 형(모든 KindId 키)이 tsc에서 막는다.
const BUILD: { [K in KindId]: Builder<K> } = {
  // ── 서재가 바뀜 — 대상은 지금의 이름(목적지), 변화 값은 이전 → 이후, 근거는 영향받은 논문 수
  concept_merge: (p) => plain(p.toName, `${p.fromName}${ARROW}${p.toName}`, `논문 ${num(p.papers)}편에 영향`),
  concept_rename: (p) => plain(p.toName, `${p.fromName}${ARROW}${p.toName}`, `논문 ${num(p.papers)}편에 연결`),
  concept_new: (p) => plain(
    p.name, `논문 ${num(p.papers)}편에 연결`,
    p.firstPaperTitle ? `${clip(p.firstPaperTitle, REASON_TITLE_MAX_CHARS)}에서 처음 나옴` : "적재 뒤에 새로 생김",
  ),
  definition_change: (p) => plain(p.name, `정의 ${pct(p.ratio)} 바뀜`, "정의 절을 새로 씀"),
  author_corrected: (p) => plain(p.name, `서재 ${num(p.papers)}편 다시 연결`, "저자 신원을 바로잡음"),
  institution_change: (p) => plain(p.name, p.detail, `논문 ${num(p.papers)}편에 연결`),

  // ── 바깥 변화 — 대상은 논문·저자, 변화 값은 수치, 근거는 서재와의 연결
  citation_surge: (p) => {
    const d = p.to - p.from;
    return {
      subject: p.title,
      payload: `${num(p.from)}${ARROW}${num(p.to)}`,
      delta: d === 0 ? null : { text: signed(d), tone: d > 0 ? "up" : "down" },
      reason: p.citedInLibrary > 0 ? `서재 ${num(p.citedInLibrary)}편이 인용` : "바깥 인용이 급증",
    };
  },
  citation_milestone: (p) => plain(p.title, `피인용 ${num(p.threshold)} 돌파`, `지금 ${num(p.to)}회`),
  venue_rank: (p) => plain(p.title, p.line, "외부 기록 갱신"),
  author_profile: (p) => {
    const parts: string[] = [];
    if (p.hIndexDelta != null && p.hIndexDelta !== 0) parts.push(`h-index ${signed(p.hIndexDelta)}`);
    if (p.newPapers > 0) parts.push(`새 논문 ${num(p.newPapers)}편`);
    if (p.enteredTop10 > 0) parts.push(`대표작 진입 ${num(p.enteredTop10)}편`);
    return plain(p.name, parts.length > 0 ? parts.join(" · ") : "프로필 갱신", `서재 ${num(p.papers)}편`);
  },

  // ── 서재 안 발견 — 변화가 아니라 상태 한 마디, 근거는 서재가 그것을 얼마나 가리키나
  gap: (p) => plain(p.title, "서재에 없음", `서재 ${num(p.citedBy)}편이 인용`),
  unopened_hub: (p) => plain(
    p.title, "아직 안 열어 봄",
    p.citations != null ? `서재 ${num(p.citedInLibrary)}편이 인용 · 피인용 ${num(p.citations)}` : `서재 ${num(p.citedInLibrary)}편이 인용`,
  ),
  author_move: (p) => plain(p.name, `${p.fromInst}${ARROW}${p.toInst}`, `서재 ${num(p.papers)}편`),
  anchor_bridge: (p) => plain(
    p.name, `${p.anchorA} ${pct(p.shareA)} · ${p.anchorB} ${pct(p.shareB)}`,
    p.subject === "paper" ? "논문이 두 앵커에 걸침" : "개념이 두 앵커에 걸침",
  ),

  // ── 내 기록 — 변화 값 자리에 내 말을 따옴표로, 근거는 언제·무엇이었나
  why_note: (p) => {
    const at = new Date(p.addedAt);
    return plain(p.title, quote(p.note), Number.isNaN(at.getTime()) ? "담으며 적음" : `${fmtDate(at)}에 담으며 적음`);
  },
  highlight: (p) => plain(p.title, quote(p.quote), "내가 밑줄 친 문장"),
};

export function cardText(card: Pick<Card, "kind" | "payload">): CardText {
  // 종류와 재료의 짝은 수집기가 CardDraft<K>로 지킨다. 저장 행에서는 그 짝이 형으로 남지 않아 여기서 한 번 단언한다.
  const build = BUILD[card.kind] as Builder<KindId>;
  return build(card.payload);
}

/** 장당 시간 재료(스펙 §4 — 글자 수 = 대상 + 변화 값 + 근거 조각, 증감 글자도 읽으므로 더한다). 코드 포인트로 센다. */
export function cardChars(t: CardText): number {
  const len = (s: string): number => [...s].length;
  return len(t.subject) + len(t.payload) + (t.delta ? len(t.delta.text) : 0) + len(t.reason);
}
```

- [ ] **Step 12: 통과 확인** — Run: `npx vitest run tests/spotlight/score.test.ts tests/spotlight/filters.test.ts tests/spotlight/text.test.ts` · Expected: PASS. 이어서 `npx tsc --noEmit` · Expected: 0 오류

- [ ] **Step 13: 커밋**

```bash
printf '%s\n' \
  'feat(spotlight): 점수 요인·거르기·카드 문장(순수)' \
  '' \
  '기본 점수 = 종류 × 크기 × 드묾 × 거리 × 확인 가치 — 크기는 종류별 중앙값 대비' \
  '1 + 0.5·log2((raw+1)/(median+1)), 0.6~1.6(단독 종류 1.0) · 드묾 1/√n(바닥 0.4) · 거리 1~1.5.' \
  '요청 시 = 신선도(갈래 반감기 5·3·7, 발견 없음) × 본 횟수(0.5^n, 클릭 ×0.2, 발견 14일 원복)' \
  '× 조절(0.25~2.0) × 안 가본 곳(발견 ×1.15). 목록 점수는 본 횟수·안 가본 곳을 뺀다.' \
  '거르기: 내가 한 변경 · 목적지 없음 · 같은 키는 최신 하나.' \
  '문장: 16종 대상·변화 값(이전 → 이후, 부호 증감, 천 단위 쉼표)·근거 조각 — 견본 테스트로 고정.' \
  '' \
  'Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>' \
  > .superpowers/sdd/plan-home-spotlight/cm-T2.txt
git add src/spotlight/score.ts src/spotlight/filters.ts src/spotlight/text.ts \
  tests/spotlight/score.test.ts tests/spotlight/filters.test.ts tests/spotlight/text.test.ts
git commit -F .superpowers/sdd/plan-home-spotlight/cm-T2.txt
```

---

### Task 3: select(순수)

스펙 §4(선택·회전)의 서버 쪽 셋을 옮긴다. 덱(`buildDeck`), 목록(`buildFeed`), 장당 시간(`dwellMs`)이다. 회전·멈춤·노출 기록은 Task 11(클라)의 몫이다.

**Files:**
- Create: `src/spotlight/select.ts`
- Test: `tests/spotlight/select.test.ts`

**Interfaces:**
- Consumes: Task 1 `ScoredCard`(`./types`) · `Family`(`./kinds`) · `cmpStr(a, b): number`(`@/lib/cmp`) · (테스트만) `KIND_META`·`KindId`
- Produces:
  - `src/spotlight/select.ts`: `DECK_MAX = 8` · `WEIGHT_FLOOR = 0.05` · `DWELL_MIN_MS = 6000` · `DWELL_MAX_MS = 12000` · `DWELL_BASE_MS = 2000` · `DWELL_CHARS_PER_SEC = 6` · `buildDeck(cards, rng, max?)` · `buildFeed(cards, max?)` · `dwellMs(chars)` — 골격 그대로
  - 계약(Task 8·11이 기대는 것):
    - `buildDeck`은 입력을 바꾸지 않는다. 입력 순서와 무관하게 같은 집합 + 같은 rng 수열이면 같은 덱을 낸다. 첫 장에는 rng를 쓰지 않고, 그 뒤 **한 장에 rng 한 번**이다(덱이 n장이면 rng 호출 n−1회 — 테스트가 센다).
    - "같은 대상"의 정체 = `subjectId`가 있으면 `${subjectKind}:${subjectId}`, 없으면(external) 카드 `key`. 서재 밖 논문 둘을 같은 대상으로 뭉치지 않는다.
    - `buildFeed`는 `feedScore` 내림차순(동점 → `occurredAt` 최근 → `id` `cmpStr`)이고, 같은 대상은 위의 것 한 장만 남긴다.
    - `dwellMs`는 정수 ms다.

**배경(구현자가 모르는 것):**
- 스펙 §4 덱 규칙: 후보 = active 카드(부르는 쪽 Task 8이 `scoreLive` 결과를 넘긴다). 첫 장 = 최종 점수(`score`) 최고, 동점은 최근 것(`occurredAt`), 그다음 `id`(`cmpStr` — 결정론). 나머지는 가중 비복원 추첨이고 가중치 = `max(score, 0.05)`, 최대 8장이다.
- 제약 셋과 푸는 순서(스펙 "후보가 모자라면 마지막 제약부터 푼다"). 판정은 **매 장마다** 새로 한다.
  1. 같은 대상 1장 — **풀지 않는다**. 이 제약에 맞는 후보가 0이면 덱이 거기서 끝난다.
  2. 같은 종류 연달아 금지(직전 장과 kind가 같으면 안 됨).
  3. 한 갈래가 절반 초과 금지 — 갈래당 상한 `floor(max / 2)`(8장이면 4 — "절반"까지는 허용, 초과 금지).
  - 1·2·3을 다 만족하는 후보가 있으면 그중에서 뽑는다. 없으면 3을 풀고(1·2만), 그래도 없으면 2도 푼다(1만). 푸는 것은 누적이다(2를 풀 때 3은 이미 풀려 있다).
- 추첨 = 누적 가중치 걷기. 후보를 `score` 내림차순(동점 → 최근 → `id`)으로 정렬해 두고 `r = rng()·Σw`, 앞에서부터 `r -= w`가 처음 음수가 되는 카드를 고른다. `rng()`가 1에 닿거나 부동소수 끝자리로 다 걸어도 남으면 마지막 카드다. rng는 `[0, 1)`을 낸다고 가정한다(`Math.random` 모양 — 서버가 주입).
- 장당 시간(스펙 §4·SP8): `clamp(6000, 2000 + 글자 수×1000÷6, 12000)`ms, 반올림한다. 글자 수 = Task 2 `cardChars`(대상 + 변화 값 + 증감 + 근거)다. 한국어 초당 6자는 **추정**이라 상수 하나(`DWELL_CHARS_PER_SEC`)로 조정한다.
- 결정론 규약: 문자열 동률은 `cmpStr`(`src/lib/cmp.ts`)만 쓴다. `localeCompare`는 `tests/jobs/retired-names.test.ts`가 src에서 막는다.

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/spotlight/select.test.ts`:

```ts
/**
 * 스포트라이트 선택(스펙 §4) — 순수. 난수는 주입한다(순환 배열 = 결정성).
 * - 덱: 첫 장 = 최고점(동점은 최근 → id) · 가중 비복원(가중치 = max(점수, 0.05), rng 한 번에 한 장) · 최대 8장
 * - 제약: 같은 대상 1장(풀지 않음) · 같은 종류 연달아 금지 · 한 갈래 절반 초과 금지 — 모자라면 갈래 → 종류 순으로 푼다
 * - 목록: feedScore 내림차순 · 같은 대상 1장 · 최대 8행
 * - 장당 시간: clamp(6000, 2000 + 글자×1000/6, 12000)
 */
import { describe, it, expect } from "vitest";
import { KIND_META, type KindId } from "@/spotlight/kinds";
import type { ScoredCard } from "@/spotlight/types";
import {
  DECK_MAX, DWELL_BASE_MS, DWELL_CHARS_PER_SEC, DWELL_MAX_MS, DWELL_MIN_MS, WEIGHT_FLOOR,
  buildDeck, buildFeed, dwellMs,
} from "@/spotlight/select";

const T0 = new Date("2026-10-01T00:00:00Z");
const cyc = (xs: number[]) => { let i = 0; return () => xs[i++ % xs.length]; };
const ids = (cs: ScoredCard[]) => cs.map((c) => c.id);

function card(id: string, kind: KindId, score: number, over: Partial<ScoredCard> = {}): ScoredCard {
  return {
    id, key: `${kind}:${id}:x`, kind, family: KIND_META[kind].family, subjectKind: "paper", subjectId: id,
    payload: { title: id, citedBy: 1 }, href: `/papers/${id}`, anchorKey: null, occurredAt: T0,
    factors: { kind: KIND_META[kind].base, magnitude: 1, rarity: 1, distance: 1, verify: 1 }, baseScore: score, status: "active",
    seenCount: 0, lastSeenAt: null, clickedAt: null, createdAt: T0, updatedAt: T0,
    live: { freshness: 1, seen: 1, pref: 1, novelty: 1 }, score, feedScore: score, ...over,
  };
}

describe("상수", () => {
  it("덱·바닥·장당 시간 = 스펙 §4", () => {
    expect({ DECK_MAX, WEIGHT_FLOOR, DWELL_MIN_MS, DWELL_MAX_MS, DWELL_BASE_MS, DWELL_CHARS_PER_SEC })
      .toEqual({ DECK_MAX: 8, WEIGHT_FLOOR: 0.05, DWELL_MIN_MS: 6000, DWELL_MAX_MS: 12000, DWELL_BASE_MS: 2000, DWELL_CHARS_PER_SEC: 6 });
  });
});

describe("buildDeck", () => {
  it("후보 0장 → [] · 1장 → 그 한 장(rng를 부르지 않는다) · max 0 → []", () => {
    let calls = 0;
    const rng = () => { calls++; return 0; };
    expect(buildDeck([], rng)).toEqual([]);
    const one = card("a", "gap", 0.3);
    expect(buildDeck([one], rng)).toEqual([one]);
    expect(calls).toBe(0);
    expect(buildDeck([one], rng, 0)).toEqual([]);
  });

  it("첫 장 = 최고점 · 동점은 최근 것 · 그다음 id", () => {
    const a = card("a", "citation_surge", 0.5);
    const b = card("b", "citation_milestone", 0.9, { occurredAt: new Date(T0.getTime() - 86_400_000) });
    const c = card("c", "gap", 0.9);
    expect(ids(buildDeck([a, b, c], () => 0))).toEqual(["c", "b", "a"]);
    const d2 = card("d2", "why_note", 0.9);
    const d1 = card("d1", "highlight", 0.9);
    expect(buildDeck([d2, d1], () => 0)[0].id).toBe("d1");
  });

  it("가중 비복원 — 누적 가중치를 rng로 걷는다(rng 한 번에 한 장)", () => {
    const f = card("f", "concept_merge", 5);
    const x = card("x", "citation_surge", 0.3);
    const y = card("y", "gap", 0.1);
    // 둘째 장: 후보 [x 0.3, y 0.1], Σ 0.4 — rng 0.7 → r 0.28 < 0.3 → x · rng 0.8 → r 0.32 ≥ 0.3 → y
    expect(ids(buildDeck([f, x, y], () => 0.7))).toEqual(["f", "x", "y"]);
    expect(ids(buildDeck([f, x, y], () => 0.8))).toEqual(["f", "y", "x"]);
  });

  it("가중치 바닥 0.05 — 점수 0도 뽑힐 수 있다", () => {
    const f = card("f", "concept_merge", 1);
    const w = card("w", "citation_surge", 0.95);
    const z = card("z", "gap", 0);
    // 둘째 장: [w 0.95, z 0.05], Σ 1.0 — rng 0.99 → r 0.99 − 0.95 = 0.04 ≥ 0 → z
    expect(ids(buildDeck([f, w, z], () => 0.99))).toEqual(["f", "z", "w"]);
  });

  it("rng 호출 수 = 장수 − 1", () => {
    let calls = 0;
    const rng = () => { calls++; return 0.5; };
    const deck = buildDeck([
      card("a", "concept_merge", 0.9), card("b", "citation_surge", 0.7), card("c", "gap", 0.5), card("d", "why_note", 0.3),
    ], rng);
    expect(deck).toHaveLength(4);
    expect(calls).toBe(3);
  });

  it("결정성 — 같은 입력·같은 rng 수열 = 같은 덱, 입력 순서와 무관 · 입력을 바꾸지 않는다", () => {
    const many = [
      card("m1", "concept_merge", 0.9), card("m2", "citation_surge", 0.7), card("m3", "gap", 0.5),
      card("m4", "why_note", 0.4), card("m5", "citation_surge", 0.3), card("m6", "concept_rename", 0.2),
    ];
    const snapshot = ids(many);
    const seq = [0.3, 0.6, 0.1, 0.9, 0.5];
    const a = buildDeck(many, cyc(seq));
    expect(ids(buildDeck(many, cyc(seq)))).toEqual(ids(a));
    expect(ids(buildDeck([...many].reverse(), cyc(seq)))).toEqual(ids(a));
    expect(a).toHaveLength(6);
    expect(a[0].id).toBe("m1");
    expect(ids(many)).toEqual(snapshot);
  });

  it("같은 대상 1장 — 후보가 모자라도 풀지 않는다 · 서재 밖 대상은 카드마다 따로", () => {
    const a = card("a", "citation_surge", 0.9, { subjectId: "S" });
    const b = card("b", "citation_milestone", 0.5, { subjectId: "S" });
    const c = card("c", "gap", 0.1, { subjectId: "T" });
    expect(ids(buildDeck([a, b, c], () => 0))).toEqual(["a", "c"]);
    const e1 = card("e1", "gap", 0.9, { subjectKind: "external", subjectId: null });
    const e2 = card("e2", "unopened_hub", 0.5, { subjectKind: "external", subjectId: null });
    expect(ids(buildDeck([e1, e2], () => 0))).toEqual(["e1", "e2"]);
  });

  it("같은 종류 연달아 금지 — 피할 수 있으면 피하고, 못 피하면 푼다", () => {
    const a1 = card("a1", "citation_surge", 1.0);
    const a2 = card("a2", "citation_surge", 0.9);
    const b1 = card("b1", "citation_milestone", 0.1);
    expect(ids(buildDeck([a1, a2, b1], () => 0))).toEqual(["a1", "b1", "a2"]);
    const same = [card("s1", "gap", 0.9), card("s2", "gap", 0.8), card("s3", "gap", 0.7)];
    expect(ids(buildDeck(same, () => 0))).toEqual(["s1", "s2", "s3"]);
  });

  it("갈래 절반 초과 금지 — 먼저 푸는 제약(갈래 4장 상한 → 서재 카드가 끼어든 뒤 풀린다)", () => {
    const deck = buildDeck([
      card("w1", "citation_surge", 1.0), card("w2", "citation_milestone", 0.9), card("w3", "citation_surge", 0.8),
      card("w4", "citation_milestone", 0.7), card("w5", "citation_surge", 0.6), card("w6", "citation_milestone", 0.5),
      card("l1", "concept_merge", 0.02), card("l2", "concept_rename", 0.01),
    ], () => 0);
    // 4장째에서 world가 상한(4)에 닿는다 → l1·l2가 점수와 무관하게 들어온다 → 서재 후보가 다하면 갈래 제약을 풀고 w5·w6
    expect(ids(deck)).toEqual(["w1", "w2", "w3", "w4", "l1", "l2", "w5", "w6"]);
    expect(deck.slice(0, 6).filter((c) => c.family === "world")).toHaveLength(4);
  });

  it("최대 8장 · max 인자 · 피할 수 있으면 종류 연속·갈래 초과가 없다", () => {
    const kinds: KindId[] = ["concept_merge", "citation_surge", "gap", "why_note", "concept_rename", "citation_milestone"];
    const twelve = Array.from({ length: 12 }, (_, i) => card(`k${String(i).padStart(2, "0")}`, kinds[i % 6], 1 - i * 0.05));
    const deck = buildDeck(twelve, cyc([0.5, 0.2, 0.8]));
    expect(deck).toHaveLength(DECK_MAX);
    expect(deck[0].id).toBe("k00");
    expect(deck.every((c, i) => i === 0 || c.kind !== deck[i - 1].kind)).toBe(true);
    const perFamily = new Map<string, number>();
    for (const c of deck) perFamily.set(c.family, (perFamily.get(c.family) ?? 0) + 1);
    expect(Math.max(...perFamily.values())).toBeLessThanOrEqual(DECK_MAX / 2);
    const three = buildDeck(twelve, cyc([0.5]), 3);
    expect(three).toHaveLength(3);
    expect(three[0].id).toBe("k00");
  });
});

describe("buildFeed", () => {
  it("feedScore 내림차순 — 본 횟수 할인(score)과 무관", () => {
    const a = card("a", "gap", 0.9, { feedScore: 0.2 });
    const b = card("b", "citation_surge", 0.1, { feedScore: 0.8 });
    expect(ids(buildFeed([a, b]))).toEqual(["b", "a"]);
  });

  it("같은 대상 1장(위의 것) · 서재 밖 대상은 카드마다 따로", () => {
    const c1 = card("c1", "citation_surge", 0.5, { subjectId: "S", feedScore: 0.9 });
    const c2 = card("c2", "citation_milestone", 0.5, { subjectId: "S", feedScore: 0.8 });
    const e1 = card("e1", "gap", 0.5, { subjectKind: "external", subjectId: null, feedScore: 0.7 });
    const e2 = card("e2", "gap", 0.5, { subjectKind: "external", subjectId: null, feedScore: 0.6 });
    expect(ids(buildFeed([c2, e2, c1, e1]))).toEqual(["c1", "e1", "e2"]);
  });

  it("동점은 최근 것 → id · 최대 8행 · max 인자 · 입력을 바꾸지 않는다", () => {
    const old = card("old", "gap", 0.5, { feedScore: 0.5, occurredAt: new Date(T0.getTime() - 86_400_000) });
    const nb = card("nb", "gap", 0.5, { feedScore: 0.5 });
    const na = card("na", "gap", 0.5, { feedScore: 0.5 });
    const input = [old, nb, na];
    expect(ids(buildFeed(input))).toEqual(["na", "nb", "old"]);
    expect(ids(input)).toEqual(["old", "nb", "na"]);
    const ten = Array.from({ length: 10 }, (_, i) => card(`f${i}`, "gap", 0.5, { feedScore: 1 - i * 0.01 }));
    expect(buildFeed(ten)).toHaveLength(DECK_MAX);
    expect(ids(buildFeed(ten, 3))).toEqual(["f0", "f1", "f2"]);
    expect(buildFeed([])).toEqual([]);
  });
});

describe("dwellMs", () => {
  it("clamp(6000, 2000 + 글자×1000/6, 12000) · 반올림 · 비정상 입력은 0자", () => {
    const cases: [number, number][] = [
      [0, 6000], [24, 6000], [25, 6167], [30, 7000], [36, 8000], [60, 12000], [61, 12000], [500, 12000],
      [-5, 6000], [Number.NaN, 6000],
    ];
    for (const [chars, ms] of cases) expect(dwellMs(chars)).toBe(ms);
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/spotlight/select.test.ts` · Expected: FAIL(`@/spotlight/select` 해석 실패)

- [ ] **Step 3: 구현**

`src/spotlight/select.ts`:

```ts
/**
 * 스포트라이트 선택(스펙 §4) — **순수**(DB·네트워크·Math.random·Date.now() 0 — 난수는 주입한다, 테스트 결정성).
 *
 * 덱(buildDeck): 첫 장은 최고점에 고정한다(클릭이 첫 장에 쏠린다 — 40~84%). 나머지는 가중 비복원 추첨이다. 점수순으로만
 * 채우면 같은 상위권이 매번 같은 순서로 돌고, 추첨이면 낮은 점수도 가끔 얼굴을 비춘다(가중치 바닥 0.05).
 * 장수를 고정하지 않는 이유(SP7): 덱이 추첨이라 "5장 중 2"처럼 번호를 붙이면 거짓이 된다. 최대 8장이고 모자라면 모자란 대로다.
 * 목록(buildFeed): 놓친 카드를 찾는 곳이라(SP9) 본 횟수 할인 없는 feedScore 순이다.
 */
import { cmpStr } from "@/lib/cmp";
import type { Family } from "./kinds";
import type { ScoredCard } from "./types";

/** 덱 최대 장수 = 목록 최대 행 수(스펙 §5 DECK_MAX — 홈의 기존 FEED_MAX 5를 대체). */
export const DECK_MAX = 8;
/** 추첨 가중치 바닥 — 점수가 0에 가까운 카드도 완전히 묻히지 않게. */
export const WEIGHT_FLOOR = 0.05;
/** 장당 시간(ms) = clamp(MIN, BASE + 글자 수 × 1000 ÷ CHARS_PER_SEC, MAX). 최소 5~7초·읽기 속도(NN/g). 초당 6자는 추정(SP8). */
export const DWELL_MIN_MS = 6000;
export const DWELL_MAX_MS = 12000;
export const DWELL_BASE_MS = 2000;
export const DWELL_CHARS_PER_SEC = 6;

/** 같은 대상 판정 키. 서재 밖 논문(external)은 id가 없어 카드 키 자체를 대상으로 본다(서로 다른 서재 밖 논문 둘을 뭉치지 않는다). */
function subjectOf(c: Pick<ScoredCard, "subjectKind" | "subjectId" | "key">): string {
  return c.subjectId != null ? `${c.subjectKind}:${c.subjectId}` : `key:${c.key}`;
}

/** 점수 내림차순 → 최근 것 → id(코드유닛). 첫 장 고르기와 추첨 걷기 순서가 같은 정렬을 쓴다 — 입력 순서와 무관한 결정론. */
function byScore(a: ScoredCard, b: ScoredCard): number {
  return b.score - a.score || b.occurredAt.getTime() - a.occurredAt.getTime() || cmpStr(a.id, b.id);
}

function weightOf(c: ScoredCard): number {
  return Number.isFinite(c.score) ? Math.max(c.score, WEIGHT_FLOOR) : WEIGHT_FLOOR;
}

/** 누적 가중치 걷기 — rng 한 번에 한 장. items는 byScore 순이어야 한다(결정론). */
function weightedPick(items: ScoredCard[], rng: () => number): ScoredCard {
  const total = items.reduce((s, c) => s + weightOf(c), 0);
  let r = rng() * total;
  for (const c of items) {
    r -= weightOf(c);
    if (r < 0) return c;
  }
  return items[items.length - 1]; // rng()가 1에 닿거나 부동소수 끝자리로 다 걸었을 때
}

/**
 * 덱 — 첫 장 = 최고점(동점은 최근 → id), 나머지 = 가중 비복원 추첨(가중치 max(score, 0.05)), 최대 max장.
 * 제약은 매 장마다 판정하고, 맞는 후보가 없으면 마지막 제약부터 푼다(스펙 §4):
 *   ① 같은 대상 1장 — 풀지 않는다(같은 논문이 덱에 두 번이면 회전이 같은 말을 반복한다). 맞는 후보 0 = 덱 끝.
 *   ② 같은 종류 연달아 금지.
 *   ③ 한 갈래가 절반 초과 금지 — 갈래당 floor(max/2)장까지(8장이면 4).
 *   ①②③ → (③ 풂) ①② → (② 풂) ①.
 */
export function buildDeck(cards: ScoredCard[], rng: () => number, max: number = DECK_MAX): ScoredCard[] {
  if (max <= 0 || cards.length === 0) return [];
  const pool = [...cards].sort(byScore);
  const first = pool.shift()!;
  const deck: ScoredCard[] = [first];
  const subjects = new Set<string>([subjectOf(first)]);
  const perFamily = new Map<Family, number>([[first.family, 1]]);
  const familyCap = Math.floor(max / 2);

  while (deck.length < max) {
    const open = pool.filter((c) => !subjects.has(subjectOf(c)));
    if (open.length === 0) break;
    const lastKind = deck[deck.length - 1].kind;
    const noRepeat = open.filter((c) => c.kind !== lastKind);
    const balanced = noRepeat.filter((c) => (perFamily.get(c.family) ?? 0) < familyCap);
    const eligible = balanced.length > 0 ? balanced : noRepeat.length > 0 ? noRepeat : open;
    const pick = weightedPick(eligible, rng);
    deck.push(pick);
    pool.splice(pool.indexOf(pick), 1);
    subjects.add(subjectOf(pick));
    perFamily.set(pick.family, (perFamily.get(pick.family) ?? 0) + 1);
  }
  return deck;
}

/** 목록 — feedScore 내림차순(동점은 최근 → id), 같은 대상 1장(위의 것), 최대 max행. 본 횟수 할인이 없다(SP9). */
export function buildFeed(cards: ScoredCard[], max: number = DECK_MAX): ScoredCard[] {
  const sorted = [...cards].sort((a, b) =>
    b.feedScore - a.feedScore || b.occurredAt.getTime() - a.occurredAt.getTime() || cmpStr(a.id, b.id));
  const out: ScoredCard[] = [];
  const seen = new Set<string>();
  for (const c of sorted) {
    if (out.length >= max) break;
    const s = subjectOf(c);
    if (seen.has(s)) continue;
    seen.add(s);
    out.push(c);
  }
  return out;
}

/** 장당 시간(ms, 정수). chars = text.ts cardChars(대상 + 변화 값 + 증감 + 근거 조각). 비정상 입력은 0자로 본다(최소 시간). */
export function dwellMs(chars: number): number {
  const c = Number.isFinite(chars) ? Math.max(0, chars) : 0;
  return Math.round(Math.min(DWELL_MAX_MS, Math.max(DWELL_MIN_MS, DWELL_BASE_MS + (c * 1000) / DWELL_CHARS_PER_SEC)));
}
```

- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/spotlight/select.test.ts tests/spotlight/score.test.ts` · Expected: PASS. 이어서 `npx tsc --noEmit` · Expected: 0 오류

- [ ] **Step 5: 커밋**

```bash
printf '%s\n' \
  'feat(spotlight): 덱·목록·장당 시간(순수)' \
  '' \
  '덱: 첫 장 = 최고점(동점은 최근 → id), 나머지는 가중 비복원 추첨(가중치 max(점수, 0.05), rng 한 번에 한 장), 최대 8장.' \
  '제약은 매 장 판정 — 같은 대상 1장(풀지 않음) · 같은 종류 연달아 금지 · 한 갈래 절반(4장) 초과 금지,' \
  '후보가 모자라면 갈래 → 종류 순으로 푼다. 서재 밖 대상은 카드 키로 가른다.' \
  '목록: feedScore 내림차순 · 같은 대상 1장 · 최대 8행. 장당 시간 clamp(6000, 2000 + 글자×1000/6, 12000)ms.' \
  '' \
  'Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>' \
  > .superpowers/sdd/plan-home-spotlight/cm-T3.txt
git add src/spotlight/select.ts tests/spotlight/select.test.ts
git commit -F .superpowers/sdd/plan-home-spotlight/cm-T3.txt
```

---

---

### Task 4: 수집기 — 서재가 바뀜(6종) + ctx · index

스펙 §3 종류 표의 library 6행(concept_merge·concept_rename·concept_new·definition_change·author_corrected·institution_change)과 §3 "먼저 빼는 것"을 옮긴다. 수집기 계약(`CollectCtx`·`Collector`)과 수집기들이 함께 쓰는 헬퍼(주 앵커 키·되돌아볼 창·링크 논문·목적지 경로)를 `collectors/ctx.ts` 한 벌로 세우고, 목록 한 벌 `collectors/index.ts`를 연다(T5·T6이 펼쳐 넣는다).

**Files:**
- Create: `src/spotlight/collectors/ctx.ts`
- Create: `src/spotlight/collectors/library.ts`
- Create: `src/spotlight/collectors/index.ts`
- Test: `tests/spotlight/collectors-library.test.ts`

**Interfaces:**
- Consumes:
  - T1 `src/spotlight/kinds.ts`: `KIND_META: Record<KindId, KindMeta>` · `FAMILY_HALF_LIFE_DAYS: Record<Family, number | null>` · `type KindId`
  - T1 `src/spotlight/types.ts`: `type CardDraft`
  - T1 `src/spotlight/store.ts`: `loadVisits(db): Promise<Map<string, number>>` · `visitKey(kind, id): string`
  - T2 `src/spotlight/score.ts`: `EXPIRE_FRESHNESS`(= 0.02)
  - T2 `src/spotlight/filters.ts`: `filterDrafts(drafts)`(테스트에서만 — "수집기는 싣고 filters가 뺀다"를 확인)
- Produces(T5·T6·T7이 기댄다):
  ```ts
  // src/spotlight/collectors/ctx.ts
  export type CollectCtx = { db: Db; now: Date; anchors: AnchorsView; visits: Map<string, number> };
  export type Collector = { kinds: KindId[]; name: string; collect: (ctx: CollectCtx) => Promise<CardDraft[]> };
  export const DAY_MS = 86_400_000;
  export async function buildCollectCtx(db: Db, now: Date): Promise<CollectCtx>;        // 앵커 소속 1회 + 방문 1회
  export function anchorKeyOf(anchors: AnchorsView, paperIds: readonly string[]): string | null; // 잔여 뺀 최빈 주 앵커 | "residual" | null(논문 0)
  export function lookbackStart(kind: KindId, now: Date): Date | null;                  // 반감기×log2(1/EXPIRE_FRESHNESS)일 전, 발견 갈래 null
  export function localDayKey(d: Date): string;                                         // 로컬 YYYY-MM-DD
  export const hrefOf: { paper(id): string; method(slug): string; task(slug): string; author(slug): string; institution(slug): string };
  export type LinkKind = "method" | "task" | "author" | "institution";
  export async function linkedPaperIds(db: Db, kind: LinkKind, ids: readonly string[]): Promise<Map<string, string[]>>; // 논문 id는 cmpStr 정렬
  export function str(v: unknown): string | null; export function num(v: unknown): number | null; export function round2(x: number): number;
  // src/spotlight/collectors/library.ts
  export const LIBRARY_COLLECTORS: Collector[]; // concept_ledger(merge·rename) · concept_new · definition_change · author_corrected · institution_change
  export function changedRatio(before: string, after: string): number;
  export function authorCorrectionVerify(evidence: unknown): number;
  export function institutionVerify(evidence: unknown): number;
  export const CONCEPT_NEW_LATE_MS: number; export const DEFINITION_CHANGE_MIN_RATIO = 0.3; export const INSTITUTION_FIRST_FILL_MS: number; export const CONCEPT_VERIFY = 1.0;
  // src/spotlight/collectors/index.ts
  export const COLLECTORS: Collector[]; // 이 태스크에서는 [...LIBRARY_COLLECTORS]
  ```

**배경(구현자가 모르는 것):**
- **수집기 하나 = 실패 격리 단위다.** 골격의 `COLLECTORS`는 "library · world · discovery · mine 순"이지만, 수집기를 갈래당 하나로 묶으면 질의 하나가 던질 때 그 갈래 6종이 통째로 빠진다. 그래서 **같은 질의를 쓰는 종류끼리만** 한 수집기로 묶는다(개념 원장 하나가 merge·rename 둘을 낸다). 갈래 순서는 목록 펼치기 순서로 지킨다.
- `method_revisions`(`src/db/schema.ts:815-841`): `method_id`(동작 **대상** — merge는 사라지는 쪽 from) · `action` ∈ `merge|rename|split|discard|revert` · `status` ∈ `applied|proposed|dismissed|reverted` · `actor` ∈ `llm|user` · `before`/`after`/`evidence` jsonb · `reverted_by`(이 행을 되돌린 revert 행) · `created_at`.
  - before/after 형상(R8 정본, `src/curate/apply.ts:54-62`): merge `before={fromName, fromSlug, toName(, anchor, anchorTo)}` · `after={to, toName}` · evidence `{paperIds, sectionKeys, aliasesAdded}`(`collectMergeEvidence` — `apply.ts:86·106-132`) / rename `before={name, aliases}` · `after={name, aliases}` · evidence `{}`(강등 행만 `{guard}`).
  - **확인 가치 재료가 없다**: 병합 evidence는 옮긴 것의 좌표뿐이고 개명은 `{}`다. 유사도·확신은 어디에도 기록되지 않는다 → 개념 병합·개명의 verify는 **1.0 고정**(`CONCEPT_VERIFY`).
  - 사람이 /status에서 적용한 제안은 **같은 행을 `status:"applied", actor:"user"`로 UPDATE**한다(`src/curate/proposals.ts:191-198·261-263`) — 그래서 "applied ∧ actor=user" 행이 실재하고, 수집기는 그 행을 `actor:"user"`로 싣는다(filters가 뺀다).
  - 되돌리기(`src/curate/revert.ts:191-204`): revert 행(`action:"revert", status:"applied", actor:"user"`, 자기 `reverted_by`는 null)을 넣고 **원 행을 `status:"reverted", reverted_by = revert 행 id`로** 바꾼다. → 질의 `status='applied' ∧ reverted_by IS NULL ∧ action IN (merge, rename)`이면 되돌려진 변경도 revert 행도 빠진다. 제안(proposed)·무시(dismissed)도 빠진다(판단 대기 블록 몫).
- `methods`(`schema.ts:724-776`): `status` ∈ `active|pending|merged|discarded` · `created_by` ∈ `cwc|auto|user` · `first_paper_id`(null = 모름 — 지어내지 않는다) · `created_at`(기존 147행은 0012 적용 시각) · `merged_into_id`. 링크는 `paper_methods(paper_id, method_id)`.
- `entity_revisions`(`schema.ts:1217-1274`): `entity_kind` ∈ `method|task|benchmark|author|institution` · `section_key` ∈ `definition|history|usage|related` · `action` ∈ `create|update|no_change|user_edit|revert` · `before`/`after`는 **text**(jsonb 아님) · `actor` ∈ `llm|user`. 사람 편집은 `action:"user_edit", actor:"user"`(`classify/section-edit.ts saveUserSection`). definition_change는 개념·태스크만 본다(`SubjectKind`에 benchmark가 없고, 저자·기관의 definition 절은 V 검증기의 프로필 글이다 — 초안자 메모 5).
- `author_identity_revisions`(`schema.ts:279-302`): `action` ∈ `verify|correct|profile_set|revert` · `actor` ∈ `llm|user` · `reverted_by_id` · `evidence`. V 저자 검증기의 교정 행 evidence(`src/verify/author/apply.ts:184-185`) = `{candidate, overlap: {k, n, undecidable} | null, llmEvidence, nameRejected}`. 교정은 "스냅숏 있음 ∧ ¬(절단 ∧ k=0)"일 때만 통과한다(`apply.ts:110`) → **k=0으로 통과한 교정·판정 불가(undecidable)는 안전장치 문턱 근처**다(verify 1.2). 사용자 setS2도 `action:"correct", actor:"user"`를 쓴다.
- `institution_alias_revisions`(`schema.ts:418-441`): `raw`(→ `institution_aliases.raw`) · `action` ∈ `promote|reassign|revert|skip` · `before_id`/`after_id`(FK 없음 — null = "기관 아님") · `actor` ∈ `rule|llm|user`(`rule`은 생산자 0) · `reverted_by_id`. LLM은 `promote|skip`만 쓰고(`src/verify/institution/apply.ts:164-168`, evidence `{batchId, decision, demoted: string[]}` — `demoted`는 계층 강등·흡수 해소·묶음 재사용 사유 줄), `reassign`·`revert`는 사용자 API만 쓴다(`src/app/api/institutions/aliases/[raw]/logic.ts:121-125`, `.../revert/logic.ts:61-67`).
  - `institution_aliases.created_at` = 그 원문 표기가 **처음 들어온 시각**(s2 수확 회차의 `applySeedAliases` — `src/institutions/seed.ts:72-75`). 기관 승격의 "처음 채움" 판정 기준이다(초안자 메모 4).
  - `institutions.merged_into_id` not null = 흡수됨(목적지 없음 → subjectAlive false). 기관 링크 = `paper_institutions(paper_id, institution_id)`.
- 앵커(`src/anchors/load.ts:37-49·103-142`): `loadPaperAnchors(db): Promise<AnchorsView>`(요청당 1회 — 회차당 1회 부른다). `AnchorsView.anchors: AnchorStat[]`(position 순 · `id`·`name`·`kind`…) · `byPaper` · `assign: AssignOutput` · `inputs: AnchorInput[]`(`kind`·`entityId`).
  - **주 앵커 규칙은 이미 한 벌이 있다**: `src/anchors/distribution.ts`의 `entityAnchorShare(paperIds, view)`(논문마다 1순위 앵커 — 잔여 제외 — 를 세어 앵커 있는 논문 수로 나눈다) + `dominantAnchorKey(share, view.anchors)`(최대, 동률은 position 작은 쪽, 전부 0·빈 배열이면 `RESIDUAL_ANCHOR.key` = `"residual"`). 논문 하나도 같은 규칙으로 그 논문의 주 앵커가 된다. `anchorKeyOf`는 이 둘을 부르는 얇은 감싸개다(새 정의 금지).
- 목적지 경로는 `src/app/entity-kind-ui.ts` `ENTITY_PAGE_HREF`와 같은 문법(`/concepts/<slug>` 등)이지만 **import하지 않는다** — 그 파일은 `@/app/lens-markdown`(React 렌더러)을 끌고 와 데몬 프로세스에 화면 모듈이 실린다. `?from=` 꼬리는 저장하지 않는다(화면 몫 — 초안자 메모 10).
- 날짜 키는 로컬 달력(`src/app/home/arrival-grid.ts dayKey`와 같은 규칙)이다. 홈 모듈을 데몬이 import하지 않게 ctx에 한 줄로 둔다. 테스트는 `vitest.config.ts`의 `TZ: "UTC"`로 돈다.
- 테스트 픽스처: `createTestDb()`(`tests/helpers/db.ts`) · `axis`·`seedPaperVector`·`seedTaskAnchor`(`tests/helpers/anchors.ts` — 2차원 축 벡터 4편이면 A축 논문은 alpha, B축 논문은 beta로 깨끗하게 붙는다. 같은 구성의 기존 테스트: `tests/classify/anchor-dist-loaders.test.ts`).
- `drizzle-orm`의 `inArray(col, [])`는 빈 배열에서 쓰지 않는다 — 수집기는 빈 입력이면 질의 전에 돌아간다.

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/spotlight/collectors-library.test.ts`:

```ts
/**
 * 수집기 — 서재가 바뀜 6종(스포트라이트 스펙 §3 library 6행) + 수집기 공용 헬퍼(ctx).
 * 종류마다 PGlite에 최소 행을 심어 본다: 후보가 나온다 · 사람이 한 변경은 actor "user"로 실려 filterDrafts가 뺀다 ·
 * 되돌려진 변경은 나오지 않는다 · 일괄 적재분(처음 채움)은 나오지 않는다 · 흡수·폐기된 대상은 subjectAlive=false.
 * 수집기는 판단하지 않고 싣는다 — 빼는 것은 filters의 몫이다(스펙 §2 "순위와 보여도 되는가는 별개").
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";
import {
  authorIdentityRevisions, authors, entityRevisions, institutionAliasRevisions, institutionAliases, institutions,
  methodRevisions, methods, paperAuthors, paperInstitutions, paperMethods, papers, tasks,
} from "@/db/schema";
import { loadPaperAnchors } from "@/anchors/load";
import { DAY_MS, anchorKeyOf, buildCollectCtx, localDayKey, lookbackStart } from "@/spotlight/collectors/ctx";
import {
  LIBRARY_COLLECTORS, authorCorrectionVerify, changedRatio, institutionVerify,
} from "@/spotlight/collectors/library";
import { filterDrafts } from "@/spotlight/filters";
import type { KindId } from "@/spotlight/kinds";
import type { CardDraft } from "@/spotlight/types";

const NOW = new Date();
const ago = (days: number, hours = 0) => new Date(NOW.getTime() - days * DAY_MS - hours * 3_600_000);

async function collect(db: TestDb): Promise<CardDraft[]> {
  const ctx = await buildCollectCtx(db, NOW);
  const out: CardDraft[] = [];
  for (const c of LIBRARY_COLLECTORS) out.push(...(await c.collect(ctx)));
  return out;
}
const only = (ds: CardDraft[], kind: KindId) => ds.filter((d) => d.kind === kind);

async function paper(db: TestDb, title: string, createdAt = ago(30)) {
  const [p] = await db.insert(papers).values({ title, createdAt }).returning();
  return p;
}
async function method(db: TestDb, slug: string, over: Partial<typeof methods.$inferInsert> = {}) {
  const [m] = await db.insert(methods).values({ name: slug.toUpperCase(), slug, ...over }).returning();
  return m;
}
async function author(db: TestDb, slug: string, paperIds: string[]) {
  const [a] = await db.insert(authors).values({ name: slug.toUpperCase(), slug }).returning();
  for (const [i, paperId] of paperIds.entries()) await db.insert(paperAuthors).values({ paperId, authorId: a.id, position: i });
  return a;
}

describe("ctx 헬퍼", () => {
  it("lookbackStart — 반감기 × log2(1/만료 문턱)일 전(신선도 < 0.02가 되는 지점), 발견 갈래는 null", () => {
    const days = (NOW.getTime() - lookbackStart("concept_merge", NOW)!.getTime()) / DAY_MS;
    expect(days).toBeCloseTo(5 * Math.log2(50), 6); // library 반감기 5일
    expect(lookbackStart("citation_surge", NOW)!.getTime()).toBeGreaterThan(lookbackStart("concept_merge", NOW)!.getTime()); // world 3일 — 창이 더 짧다
    expect(lookbackStart("gap", NOW)).toBeNull();
  });

  it("localDayKey — 로컬 달력 YYYY-MM-DD", () => {
    expect(localDayKey(new Date(2026, 9, 2, 23, 59))).toBe("2026-10-02");
    expect(localDayKey(new Date(2026, 0, 5, 0, 0))).toBe("2026-01-05");
  });

  it("anchorKeyOf — 잔여를 뺀 최빈 주 앵커 · 동률은 position 낮은 쪽 · 전부 잔여면 residual · 논문 0이면 null", async () => {
    const db = await createTestDb();
    const [A1, A2, B1, B2, R] = [await paper(db, "A1"), await paper(db, "A2"), await paper(db, "B1"), await paper(db, "B2"), await paper(db, "R")];
    for (const p of [A1, A2]) await seedPaperVector(db, p.id, axis(0, 2));
    for (const p of [B1, B2]) await seedPaperVector(db, p.id, axis(1, 2));
    const alpha = await seedTaskAnchor(db, { slug: "alpha", paperIds: [A1.id, A2.id] });
    const beta = await seedTaskAnchor(db, { slug: "beta", paperIds: [B1.id, B2.id] });
    const view = await loadPaperAnchors(db);
    expect(anchorKeyOf(view, [B1.id, B2.id, A1.id, R.id])).toBe(beta.anchorId); // 2:1 — 벡터 없는 R(잔여)은 세지 않는다
    expect(anchorKeyOf(view, [B1.id, A1.id])).toBe(alpha.anchorId);             // 1:1 — position 낮은 alpha
    expect(anchorKeyOf(view, [A1.id])).toBe(alpha.anchorId);                     // 논문 하나 = 그 논문의 주 앵커
    expect(anchorKeyOf(view, [R.id])).toBe("residual");
    expect(anchorKeyOf(view, [])).toBeNull();
  });
});

describe("changedRatio — 1 − (공통 접두 + 공통 접미) / 긴 쪽 길이", () => {
  it("같으면 0 · 빈 것끼리 0 · 빈 것에서 생기면 1", () => {
    expect(changedRatio("abc", "abc")).toBe(0);
    expect(changedRatio("", "")).toBe(0);
    expect(changedRatio("", "abc")).toBe(1);
  });
  it("덧붙임은 덧붙인 비율 · 가운데 한 글자는 1/3 · 접두와 접미가 겹쳐 세지지 않는다", () => {
    expect(changedRatio("abc", "abcdef")).toBeCloseTo(0.5, 9);
    expect(changedRatio("aXc", "aYc")).toBeCloseTo(1 / 3, 9);
    expect(changedRatio("aa", "aaa")).toBeCloseTo(1 / 3, 9);
  });
});

describe("확인 가치 — 원장 evidence에 실제로 있는 것만 읽는다", () => {
  it("authorCorrectionVerify — 겹침 판정 불가·0편 겹침은 문턱 근처(1.2), 절반 미만 1.1, 그 밖 1.0", () => {
    expect(authorCorrectionVerify({ overlap: null })).toBe(1.2);
    expect(authorCorrectionVerify({ overlap: { k: 3, n: 4, undecidable: true } })).toBe(1.2);
    expect(authorCorrectionVerify({ overlap: { k: 0, n: 4, undecidable: false } })).toBe(1.2);
    expect(authorCorrectionVerify({ overlap: { k: 1, n: 4, undecidable: false } })).toBe(1.1);
    expect(authorCorrectionVerify({ overlap: { k: 2, n: 4, undecidable: false } })).toBe(1.0);
    expect(authorCorrectionVerify(null)).toBe(1.2);
  });
  it("institutionVerify — 강등·흡수 해소 사유가 실린 승격은 1.1, 아니면 1.0", () => {
    expect(institutionVerify({ batchId: "b", demoted: ["parent 강등"] })).toBe(1.1);
    expect(institutionVerify({ batchId: "b", demoted: [] })).toBe(1.0);
    expect(institutionVerify(null)).toBe(1.0);
  });
});

describe("concept_merge · concept_rename — method_revisions(applied ∧ 되돌려지지 않음)", () => {
  async function mergeFixture(db: TestDb, over: Partial<typeof methodRevisions.$inferInsert> = {}, toStatus: "active" | "discarded" = "active") {
    const p1 = await paper(db, "P1");
    const p2 = await paper(db, "P2");
    const from = await method(db, "from-x", { status: "merged" });
    const to = await method(db, "to-y", { status: toStatus });
    await db.insert(paperMethods).values([{ paperId: p1.id, methodId: to.id }, { paperId: p2.id, methodId: to.id }]);
    const [rev] = await db.insert(methodRevisions).values({
      methodId: from.id, action: "merge", status: "applied", actor: "llm",
      before: { fromName: "From X", fromSlug: "from-x", toName: "To Y" }, after: { to: to.id, toName: "To Y" },
      evidence: { paperIds: [p1.id], sectionKeys: [], aliasesAdded: ["from-x"] }, createdAt: ago(1),
      ...over,
    }).returning();
    return { p1, p2, from, to, rev };
  }

  it("LLM 병합 = 대상은 살아남은 쪽(to) · 크기 = 이관된 논문 수 · 키 = 종류:대상:이력행", async () => {
    const db = await createTestDb();
    const { p1, p2, to, rev } = await mergeFixture(db);
    const [d] = only(await collect(db), "concept_merge");
    expect(d).toMatchObject({
      key: `concept_merge:${to.id}:${rev.id}`, subjectKind: "method", subjectId: to.id, href: "/concepts/to-y",
      payload: { fromName: "From X", toName: "To Y", papers: 1 }, magnitudeRaw: 1, verify: 1,
      actor: "llm", subjectAlive: true, anchorKey: "residual", occurredAt: rev.createdAt,
    });
    expect(d.paperIds).toEqual([p1.id, p2.id].sort());
  });

  it("사람이 적용한 병합(actor=user)은 실리되 filterDrafts가 뺀다", async () => {
    const db = await createTestDb();
    await mergeFixture(db, { actor: "user" });
    const ds = only(await collect(db), "concept_merge");
    expect(ds).toHaveLength(1);
    expect(ds[0].actor).toBe("user");
    expect(filterDrafts(ds).kept).toEqual([]);
  });

  it("되돌려진 병합·제안·무시·창 밖(28일+)은 나오지 않는다", async () => {
    const db = await createTestDb();
    const { from } = await mergeFixture(db, { status: "proposed" });
    const [revert] = await db.insert(methodRevisions).values({ methodId: from.id, action: "revert", status: "applied", actor: "user" }).returning();
    await db.insert(methodRevisions).values([
      { methodId: from.id, action: "merge", status: "reverted", actor: "llm", after: { to: from.id }, revertedBy: revert.id },
      { methodId: from.id, action: "merge", status: "dismissed", actor: "llm", after: { to: from.id } },
      { methodId: from.id, action: "rename", status: "applied", actor: "llm", before: { name: "A" }, after: { name: "B" }, createdAt: ago(40) },
    ]);
    expect(only(await collect(db), "concept_merge")).toEqual([]);
    expect(only(await collect(db), "concept_rename")).toEqual([]);
  });

  it("병합 도착지가 그 뒤 폐기됐으면 subjectAlive=false(filterDrafts가 뺀다)", async () => {
    const db = await createTestDb();
    await mergeFixture(db, {}, "discarded");
    const [d] = only(await collect(db), "concept_merge");
    expect(d.subjectAlive).toBe(false);
    expect(filterDrafts([d]).dropped).toEqual([{ key: d.key, why: "dead_subject" }]);
  });

  it("LLM 개명 = 옛 이름 → 새 이름 · 크기 = 연결 논문 수", async () => {
    const db = await createTestDb();
    const p1 = await paper(db, "P1");
    const m = await method(db, "flash-attn");
    await db.insert(paperMethods).values({ paperId: p1.id, methodId: m.id });
    const [rev] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "rename", status: "applied", actor: "llm",
      before: { name: "Flash Attn", aliases: [] }, after: { name: "FlashAttention", aliases: ["Flash Attn"] }, evidence: {},
    }).returning();
    const [d] = only(await collect(db), "concept_rename");
    expect(d).toMatchObject({
      key: `concept_rename:${m.id}:${rev.id}`, subjectId: m.id, payload: { fromName: "Flash Attn", toName: "FlashAttention", papers: 1 },
      magnitudeRaw: 1, actor: "llm", subjectAlive: true,
    });
  });
});

describe("concept_new — created_by=auto ∧ 생성 시각 > 첫 논문 적재 + 24시간", () => {
  it("뒤늦게 생긴 자동 개념만 · 일괄 적재(24시간 안)·시드·첫 논문 모름은 빠진다 · 흡수된 개념은 subjectAlive=false", async () => {
    const db = await createTestDb();
    const first = await paper(db, "First Paper", ago(10));
    const late = await method(db, "late", { createdBy: "auto", firstPaperId: first.id, createdAt: ago(2) });
    await db.insert(paperMethods).values({ paperId: first.id, methodId: late.id });
    await method(db, "batch", { createdBy: "auto", firstPaperId: first.id, createdAt: new Date(first.createdAt.getTime() + 3_600_000) });
    await method(db, "seed", { createdBy: "cwc", firstPaperId: first.id, createdAt: ago(2) });
    await method(db, "unknown-origin", { createdBy: "auto", firstPaperId: null, createdAt: ago(2) });
    const gone = await method(db, "gone", { createdBy: "auto", firstPaperId: first.id, createdAt: ago(3), status: "merged" });

    const ds = only(await collect(db), "concept_new");
    expect(ds.map((d) => d.subjectId).sort()).toEqual([late.id, gone.id].sort());
    expect(ds.find((d) => d.subjectId === late.id)).toMatchObject({
      key: `concept_new:${late.id}`, payload: { name: "LATE", papers: 1, firstPaperTitle: "First Paper" },
      magnitudeRaw: 1, actor: "llm", subjectAlive: true, href: "/concepts/late", occurredAt: late.createdAt,
    });
    expect(ds.find((d) => d.subjectId === gone.id)!.subjectAlive).toBe(false);
  });
});

describe("definition_change — update만 · 개념당 하루 1장 · 바뀐 비율 ≥ 0.3", () => {
  const sameDay = (h: number) => { const d = ago(1); d.setHours(h, 0, 0, 0); return d; };

  it("같은 날 갱신 둘은 한 장(그날 첫 before → 마지막 after) · 작은 수정·생성은 빠진다", async () => {
    const db = await createTestDb();
    const m = await method(db, "attention");
    const small = await method(db, "small");
    const created = await method(db, "created");
    const t1 = sameDay(10);
    const t2 = sameDay(11);
    await db.insert(entityRevisions).values([
      { entityKind: "method", entityId: m.id, sectionKey: "definition", action: "update", actor: "llm",
        before: "Attention mixes tokens.", after: "Attention mixes tokens by weights.", createdAt: t1 },
      { entityKind: "method", entityId: m.id, sectionKey: "definition", action: "update", actor: "llm",
        before: "Attention mixes tokens by weights.", after: "A learned soft lookup over all positions of a sequence.", createdAt: t2 },
      { entityKind: "method", entityId: m.id, sectionKey: "history", action: "update", actor: "llm", before: "x", after: "완전히 다른 역사", createdAt: t2 },
      { entityKind: "method", entityId: small.id, sectionKey: "definition", action: "update", actor: "llm",
        before: "Transformers use attention to mix tokens.", after: "Transformers use attention to mix tokens!", createdAt: t1 },
      { entityKind: "method", entityId: created.id, sectionKey: "definition", action: "create", actor: "llm", before: null, after: "새 정의", createdAt: t1 },
    ]);
    const ds = only(await collect(db), "definition_change");
    expect(ds).toHaveLength(1);
    const ratio = changedRatio("Attention mixes tokens.", "A learned soft lookup over all positions of a sequence.");
    expect(ds[0]).toMatchObject({
      key: `definition_change:${m.id}:${localDayKey(t1)}`, subjectKind: "method", subjectId: m.id, href: "/concepts/attention",
      payload: { name: "ATTENTION", ratio: Math.round(ratio * 100) / 100 }, actor: "llm", subjectAlive: true, occurredAt: t2,
    });
    expect(ds[0].magnitudeRaw).toBeCloseTo(ratio, 9);
  });

  it("사람이 그날 정의를 직접 고쳤으면(user_edit) actor=user로 실려 filterDrafts가 뺀다 · 태스크도 같은 규칙", async () => {
    const db = await createTestDb();
    const m = await method(db, "edited");
    const [t] = await db.insert(tasks).values({ name: "Image Classification", slug: "image-classification" }).returning();
    await db.insert(entityRevisions).values([
      { entityKind: "method", entityId: m.id, sectionKey: "definition", action: "user_edit", actor: "user",
        before: "old text here", after: "a completely new definition written by hand", createdAt: sameDay(9) },
      { entityKind: "task", entityId: t.id, sectionKey: "definition", action: "update", actor: "llm",
        before: "Classify images.", after: "Assign one label from a fixed set to a whole picture.", createdAt: sameDay(9) },
    ]);
    const ds = only(await collect(db), "definition_change");
    const byKind = new Map(ds.map((d) => [d.subjectKind, d]));
    expect(byKind.get("method")!.actor).toBe("user");
    expect(byKind.get("task")).toMatchObject({ subjectId: t.id, href: "/tasks/image-classification", actor: "llm", payload: { name: "Image Classification" } });
    expect(filterDrafts(ds).kept.map((d) => d.subjectKind)).toEqual(["task"]);
  });
});

describe("author_corrected — author_identity_revisions action=correct ∧ 되돌려지지 않음", () => {
  it("LLM 교정 = 서재 편수 · 겹침으로 확인 가치 · 사람 교정은 user · 되돌려진 교정·판정 기록(verify)은 빠진다", async () => {
    const db = await createTestDb();
    const ps = [await paper(db, "a1"), await paper(db, "a2"), await paper(db, "a3")];
    const a = await author(db, "ada", ps.map((p) => p.id));
    const b = await author(db, "bob", [ps[0].id]);
    const [rev] = await db.insert(authorIdentityRevisions).values({
      authorId: a.id, action: "correct", verdict: "corrected", actor: "llm", createdAt: ago(1),
      evidence: { candidate: "s2-9", overlap: { k: 0, n: 3, undecidable: false } },
    }).returning();
    const [revertRow] = await db.insert(authorIdentityRevisions).values({ authorId: b.id, action: "revert", actor: "user" }).returning();
    await db.insert(authorIdentityRevisions).values([
      { authorId: b.id, action: "correct", verdict: "corrected", actor: "llm", revertedById: revertRow.id },
      { authorId: b.id, action: "verify", verdict: "confirmed", actor: "llm" },
      { authorId: b.id, action: "correct", verdict: "corrected", actor: "user" },
    ]);
    const ds = only(await collect(db), "author_corrected");
    expect(ds).toHaveLength(2);
    expect(ds.find((d) => d.subjectId === a.id)).toMatchObject({
      key: `author_corrected:${a.id}:${rev.id}`, subjectKind: "author", href: "/authors/ada",
      payload: { name: "ADA", papers: 3 }, magnitudeRaw: 3, verify: 1.2, actor: "llm", subjectAlive: true,
    });
    expect(ds.find((d) => d.subjectId === b.id)!.actor).toBe("user");
  });
});

describe("institution_change — LLM 승격(원문 표기가 들어온 지 하루 뒤) · 재지정", () => {
  async function alias(db: TestDb, raw: string, institutionId: string | null, createdAt: Date) {
    await db.insert(institutionAliases).values({ raw, institutionId, source: "llm", layer: "author_affiliation", createdAt });
  }

  it("뒤늦은 승격만 카드 · 표기가 들어온 날의 승격(처음 채움)은 빠진다 · 흡수된 기관은 subjectAlive=false · 사람 재지정은 user", async () => {
    const db = await createTestDb();
    const p = await paper(db, "inst paper");
    const [lab] = await db.insert(institutions).values({ slug: "alpha-lab", name: "Alpha Lab" }).returning();
    const [beta] = await db.insert(institutions).values({ slug: "beta-univ", name: "Beta Univ" }).returning();
    const [gone] = await db.insert(institutions).values({ slug: "gone", name: "Gone Inc", mergedIntoId: lab.id }).returning();
    await db.insert(paperInstitutions).values({ paperId: p.id, institutionId: lab.id, via: "author_affiliation" });
    await alias(db, "Alpha Lab, London", lab.id, ago(5));
    await alias(db, "Alpha Lab Paris", lab.id, ago(5));
    await alias(db, "Gone Inc.", gone.id, ago(6));
    await alias(db, "B. Univ", beta.id, ago(6));
    const [late] = await db.insert(institutionAliasRevisions).values({
      raw: "Alpha Lab, London", action: "promote", beforeId: null, afterId: lab.id, actor: "llm", createdAt: ago(2),
      evidence: { batchId: "b1", demoted: [] },
    }).returning();
    await db.insert(institutionAliasRevisions).values([
      { raw: "Alpha Lab Paris", action: "promote", afterId: lab.id, actor: "llm", createdAt: new Date(ago(5).getTime() + 3_600_000) }, // 처음 채움
      { raw: "Gone Inc.", action: "promote", afterId: gone.id, actor: "llm", createdAt: ago(3), evidence: { demoted: ["흡수처로 해소"] } },
      { raw: "B. Univ", action: "reassign", beforeId: lab.id, afterId: beta.id, actor: "user", createdAt: ago(1) },
      { raw: "B. Univ", action: "skip", beforeId: null, afterId: null, actor: "llm", createdAt: ago(1) },
    ]);
    const ds = only(await collect(db), "institution_change");
    expect(ds.map((d) => d.subjectId).sort()).toEqual([lab.id, gone.id, beta.id].sort());
    expect(ds.find((d) => d.subjectId === lab.id)).toMatchObject({
      key: `institution_change:${lab.id}:${late.id}`, subjectKind: "institution", href: "/institutions/alpha-lab",
      payload: { name: "Alpha Lab", detail: "승격", papers: 1 }, magnitudeRaw: 1, verify: 1.0, actor: "llm", subjectAlive: true,
    });
    expect(ds.find((d) => d.subjectId === gone.id)).toMatchObject({ subjectAlive: false, verify: 1.1 });
    expect(ds.find((d) => d.subjectId === beta.id)).toMatchObject({ actor: "user", payload: { detail: "재지정: Alpha Lab → Beta Univ" } });
  });

  it("되돌려진 승격은 나오지 않는다", async () => {
    const db = await createTestDb();
    const [lab] = await db.insert(institutions).values({ slug: "alpha-lab", name: "Alpha Lab" }).returning();
    await alias(db, "Alpha", lab.id, ago(5));
    const [revertRow] = await db.insert(institutionAliasRevisions).values({ raw: "Alpha", action: "revert", actor: "user", createdAt: ago(1) }).returning();
    await db.insert(institutionAliasRevisions).values({
      raw: "Alpha", action: "promote", afterId: lab.id, actor: "llm", createdAt: ago(2), revertedById: revertRow.id,
    });
    expect(only(await collect(db), "institution_change")).toEqual([]);
  });
});

describe("결정론", () => {
  it("같은 DB를 두 번 모으면 같은 키 · 같은 재료", async () => {
    const db = await createTestDb();
    const m = await method(db, "m");
    await db.insert(methodRevisions).values({
      methodId: m.id, action: "rename", status: "applied", actor: "llm", before: { name: "A" }, after: { name: "B" }, evidence: {},
    });
    const a = await collect(db);
    const b = await collect(db);
    expect(b).toEqual(a);
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/spotlight/collectors-library.test.ts` · Expected: FAIL(`@/spotlight/collectors/ctx`·`@/spotlight/collectors/library` 모듈 없음)

- [ ] **Step 3: 구현**

`src/spotlight/collectors/ctx.ts`:

```ts
/**
 * 수집기 공용(홈 스포트라이트 스펙 §2·§3) — 수집기 계약(CollectCtx·Collector)과 여러 수집기가 함께 쓰는 헬퍼 한 벌.
 *
 * 왜 여기 모으나: 주 앵커 규칙·되돌아볼 창·링크 논문 읽기·목적지 경로가 수집기마다 사본이면, 같은 개념이 종류에 따라
 * 다른 색 막대를 달고 다른 창으로 잘린다. 다른 층(score·select·store)은 종류를 모르고, 수집기끼리는 이 파일만 공유한다.
 *
 * 수집기는 **판단하지 않고 싣는다**: 사람이 한 변경은 actor "user"로, 목적지가 사라진 대상은 subjectAlive=false로
 * 그대로 내보내고 빼는 것은 filters.ts가 한다(스펙 §2 "순위와 보여도 되는가는 별개"). 수집기가 직접 빼는 것은
 * 원천 표 차원의 사실뿐이다 — 되돌려진 행·제안 상태·일괄 적재(처음 채움)·되돌아볼 창 밖.
 */
import { inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { paperAuthors, paperInstitutions, paperMethods, paperTasks } from "@/db/schema";
import { loadPaperAnchors, type AnchorsView } from "@/anchors/load";
import { dominantAnchorKey, entityAnchorShare } from "@/anchors/distribution";
import { cmpStr } from "@/lib/cmp";
import { FAMILY_HALF_LIFE_DAYS, KIND_META, type KindId } from "@/spotlight/kinds";
import { EXPIRE_FRESHNESS } from "@/spotlight/score";
import { loadVisits } from "@/spotlight/store";
import type { CardDraft } from "@/spotlight/types";

export type CollectCtx = { db: Db; now: Date; anchors: AnchorsView; visits: Map<string, number> };
export type Collector = { kinds: KindId[]; name: string; collect: (ctx: CollectCtx) => Promise<CardDraft[]> };

export const DAY_MS = 86_400_000;

/** 회차 재료 — 앵커 소속(loadPaperAnchors는 요청당 1회 계산 규율 — 수집기마다 다시 부르지 않는다)과 방문 계수기. */
export async function buildCollectCtx(db: Db, now: Date): Promise<CollectCtx> {
  const [anchors, visits] = await Promise.all([loadPaperAnchors(db), loadVisits(db)]);
  return { db, now, anchors, visits };
}

/**
 * 카드의 앵커 키 — 연결 논문들의 주 앵커 중 **잔여를 뺀 최빈값**(동률은 position 낮은 쪽), 전부 잔여면 "residual".
 * 규칙은 앵커 분포 레일·엔티티 지도와 같은 한 벌(anchors/distribution — entityAnchorShare + dominantAnchorKey)이다.
 * 논문 하나짜리 대상(논문 카드)도 같은 식으로 그 논문의 주 앵커가 된다. 연결 논문이 0편이면 근거가 없어 null.
 */
export function anchorKeyOf(anchors: AnchorsView, paperIds: readonly string[]): string | null {
  if (paperIds.length === 0) return null;
  return dominantAnchorKey(entityAnchorShare(paperIds, anchors).share, anchors.anchors);
}

/**
 * 되돌아볼 창의 시작 — 이보다 오래된 일은 신선도가 만료 문턱(EXPIRE_FRESHNESS) 아래라 어차피 카드가 못 된다
 * (반감기 × log2(1/0.02) ≈ 5.64배 — 스펙 §3 "반감기가 지난 지 5.6배"). 원천 표가 단조 증가라(entity_revisions는
 * no_change까지 남긴다) 창 없이 읽으면 회차 비용이 이력 길이에 비례해 는다. 반감기 없는 갈래(발견)는 null.
 */
export function lookbackStart(kind: KindId, now: Date): Date | null {
  const halfLife = FAMILY_HALF_LIFE_DAYS[KIND_META[kind].family];
  if (halfLife == null) return null;
  return new Date(now.getTime() - halfLife * Math.log2(1 / EXPIRE_FRESHNESS) * DAY_MS);
}

/** 로컬 달력 날짜 키 YYYY-MM-DD — 홈 도착 격자(app/home/arrival-grid dayKey)와 같은 규칙. 데몬이 홈 모듈을
 *  import하지 않게 여기 한 줄로 둔다("개념당 하루 1장"의 하루 = 사용자의 달력 하루). */
export function localDayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * 목적지 경로 — app/entity-kind-ui.ts ENTITY_PAGE_HREF와 **같은 문법**이다. 그 표를 import하지 않는 이유: 그 파일은
 * 렌더러(app/lens-markdown — React)를 같이 끌고 와 데몬 프로세스에 화면 모듈이 실린다. `?from=` 복귀 꼬리는
 * 저장하지 않는다 — 카드는 홈과 /spotlight 두 곳에서 열리고, 복귀 좌표는 그리는 쪽이 안다.
 */
export const hrefOf = {
  paper: (id: string) => `/papers/${id}`,
  method: (slug: string) => `/concepts/${slug}`,
  task: (slug: string) => `/tasks/${slug}`,
  author: (slug: string) => `/authors/${slug}`,
  institution: (slug: string) => `/institutions/${slug}`,
} as const;

export type LinkKind = "method" | "task" | "author" | "institution";

/** 대상 id → 연결 논문 id(cmpStr 정렬 — 결정론). 거리·앵커 키의 재료라 질의 한 번으로 묶는다(N+1 금지). */
export async function linkedPaperIds(db: Db, kind: LinkKind, ids: readonly string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const unique = [...new Set(ids)];
  if (unique.length === 0) return out;
  let rows: { id: string; paperId: string }[];
  switch (kind) {
    case "method":
      rows = await db.select({ id: paperMethods.methodId, paperId: paperMethods.paperId }).from(paperMethods)
        .where(inArray(paperMethods.methodId, unique));
      break;
    case "task":
      rows = await db.select({ id: paperTasks.taskId, paperId: paperTasks.paperId }).from(paperTasks)
        .where(inArray(paperTasks.taskId, unique));
      break;
    case "author":
      rows = await db.select({ id: paperAuthors.authorId, paperId: paperAuthors.paperId }).from(paperAuthors)
        .where(inArray(paperAuthors.authorId, unique));
      break;
    case "institution":
      rows = await db.select({ id: paperInstitutions.institutionId, paperId: paperInstitutions.paperId }).from(paperInstitutions)
        .where(inArray(paperInstitutions.institutionId, unique));
      break;
  }
  for (const r of rows) {
    const arr = out.get(r.id) ?? [];
    arr.push(r.paperId);
    out.set(r.id, arr);
  }
  for (const arr of out.values()) arr.sort(cmpStr);
  return out;
}

/** jsonb 칸의 문자열 하나 — 빈 문자열·비문자열은 null. 원장 before/after는 동작마다 형상이 달라 타입을 좁혀 두지 않았다
 *  (schema.ts method_revisions 주석) — 읽는 쪽이 칸마다 확인한다(curate/history.ts str과 같은 판단). */
export function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

/** jsonb 칸의 유한한 수 하나 — 아니면 null(지어내지 않는다). */
export function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** 재료에 싣는 비율은 둘째 자리까지 — 같은 사실이 부동소수 꼬리로 갈려 payload가 회차마다 달라지지 않게. */
export function round2(x: number): number {
  return Math.round(x * 100) / 100;
}
```

`src/spotlight/collectors/library.ts`:

```ts
/**
 * 수집기 — 서재가 바뀜 갈래(홈 스포트라이트 스펙 §3 library 6행). 원천은 큐레이터·검증기·절 보강이 남긴 원장이다:
 *   concept_merge·concept_rename  method_revisions(applied ∧ reverted_by null) — 한 질의, 수집기 하나
 *   concept_new                   methods.created_by='auto' ∧ 생성 시각 > 첫 논문 적재 + 24시간
 *   definition_change             entity_revisions(개념·태스크 definition 절 · update/user_edit) — 대상·하루로 묶어 비율 ≥ 0.3
 *   author_corrected              author_identity_revisions action=correct ∧ reverted_by_id null
 *   institution_change            institution_alias_revisions promote(표기가 들어온 지 하루 뒤)·reassign ∧ reverted_by_id null
 *
 * 일괄 적재 규칙(스펙 §3 "처음 채움은 변화가 아니다"): 09-18~19 일괄 적재로 개념·절·별칭이 한꺼번에 생겼다. 개념은
 * "첫 논문과 함께 생겼나"(+24시간), 정의는 create를 빼고 update만, 기관 승격은 "그 표기가 들어온 날의 첫 결정인가"(+24시간)로
 * 가른다. 개념 병합·개명과 저자 교정은 적재 뒤 큐레이터·검증기가 한 실제 변경이라 시간 문턱을 걸지 않는다.
 *
 * 확인 가치(verify, 1.0~1.2)는 원장 evidence에 **실제로 기록된 것만** 읽는다. 개념 병합 evidence는 옮긴 것의 좌표
 * ({paperIds, sectionKeys, aliasesAdded})뿐이고 개명은 {}라 유사도·확신 재료가 없다 → 1.0 고정(CONCEPT_VERIFY).
 */
import { and, asc, eq, gte, inArray, isNotNull, isNull } from "drizzle-orm";
import {
  authorIdentityRevisions, authors, entityRevisions, institutionAliasRevisions, institutionAliases,
  institutions, methodRevisions, methods, papers, tasks,
} from "@/db/schema";
import type { CardDraft } from "@/spotlight/types";
import {
  DAY_MS, anchorKeyOf, hrefOf, linkedPaperIds, localDayKey, lookbackStart, round2, str, type Collector,
} from "./ctx";

/** 뒤늦게 생긴 개념의 문턱 — 첫 논문 적재 뒤 이만큼 지나서 생긴 자동 개념만(스펙 §3 concept_new). */
export const CONCEPT_NEW_LATE_MS = DAY_MS;
/** 정의가 크게 바뀜의 문턱 — 그날 바뀐 글자 비율(changedRatio)이 이 값 이상(스펙 §3 definition_change "30%"). */
export const DEFINITION_CHANGE_MIN_RATIO = 0.3;
/** 기관 승격의 처음 채움 — 원문 표기가 원장에 들어온 뒤 이 시간 안의 승격은 그 논문 적재의 일부다. */
export const INSTITUTION_FIRST_FILL_MS = DAY_MS;
/** 개념 병합·개명의 확인 가치 — 원장에 유사도·확신이 없어 중립(머리주석). */
export const CONCEPT_VERIFY = 1.0;

const UNKNOWN = "(알 수 없음)"; // curate/history.ts 라벨 폴백과 같은 말

/**
 * 바뀐 글자 비율 = 1 − (공통 접두 + 공통 접미) / 긴 쪽 길이. 0 = 같음, 1 = 전부 바뀜.
 * 편집 거리(O(n·m))가 아니라 이 식인 이유: 하루 수백 행을 회차마다 다시 재는데 정의 절은 수백~천 자다 — 접두·접미는
 * O(n)이고, LLM 갱신의 실제 모양(앞을 살리고 뒤를 고쳐 쓰거나 통째로 다시 쓰기)을 충분히 가른다. 접미는 접두가 먹은
 * 자리를 다시 세지 않는다("aa" → "aaa"가 0이 되지 않게). 코드 포인트 단위(Array.from)로 센다.
 */
export function changedRatio(before: string, after: string): number {
  const a = Array.from(before);
  const b = Array.from(after);
  const longer = Math.max(a.length, b.length);
  if (longer === 0) return 0;
  const limit = Math.min(a.length, b.length);
  let prefix = 0;
  while (prefix < limit && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < limit - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;
  return 1 - (prefix + suffix) / longer;
}

/**
 * 저자 교정의 확인 가치 — V 저자 검증기 evidence.overlap {k, n, undecidable}(verify/author/apply.ts). 교정 통과 조건이
 * "스냅숏 있음 ∧ ¬(절단 ∧ k=0)"이라, k=0으로 통과했거나 판정 불가인 교정은 **안전장치 문턱 근처**다(1.2).
 * 서재 논문의 절반 미만만 겹치면 1.1, 그 밖 1.0. 겹침 재료가 없으면(사용자 setS2 등) 문턱 근처로 본다.
 */
export function authorCorrectionVerify(evidence: unknown): number {
  const o = (evidence as { overlap?: { k?: unknown; n?: unknown; undecidable?: unknown } | null } | null)?.overlap;
  if (o == null || o.undecidable === true || typeof o.k !== "number" || typeof o.n !== "number" || o.n <= 0) return 1.2;
  if (o.k === 0) return 1.2;
  return o.k / o.n < 0.5 ? 1.1 : 1.0;
}

/** 기관 승격의 확인 가치 — evidence.demoted(계층 강등·흡수 해소·묶음 재사용 사유 줄)가 실린 결정은 안전장치가 손댄 것(1.1). */
export function institutionVerify(evidence: unknown): number {
  const notes = (evidence as { demoted?: unknown } | null)?.demoted;
  return Array.isArray(notes) && notes.length > 0 ? 1.1 : 1.0;
}

/** concept_merge·concept_rename — 같은 원장 질의 하나(수집기 하나 = 실패 격리 단위). */
const conceptLedger: Collector = {
  name: "concept_ledger",
  kinds: ["concept_merge", "concept_rename"],
  async collect({ db, now, anchors }) {
    const since = lookbackStart("concept_merge", now)!; // library 갈래는 반감기가 있다(kinds 표)
    const rows = await db.select().from(methodRevisions).where(and(
      inArray(methodRevisions.action, ["merge", "rename"]),
      eq(methodRevisions.status, "applied"), // proposed·dismissed = 판단 대기 블록 몫 · reverted = 되돌려짐
      isNull(methodRevisions.revertedBy),
      gte(methodRevisions.createdAt, since),
    ));
    if (rows.length === 0) return [];
    // 병합의 대상은 **살아남은 쪽(after.to)**이다 — 원장의 method_id(from)는 merged로 리다이렉트되는 페이지라 목적지가 못 된다.
    const subjectOf = (r: (typeof rows)[number]): string | null =>
      r.action === "merge" ? str((r.after as { to?: unknown } | null)?.to) : r.methodId;
    const ids = new Set<string>();
    for (const r of rows) {
      ids.add(r.methodId);
      const s = subjectOf(r);
      if (s != null) ids.add(s);
    }
    const byId = new Map((await db.select({ id: methods.id, name: methods.name, slug: methods.slug, status: methods.status })
      .from(methods).where(inArray(methods.id, [...ids]))).map((m) => [m.id, m]));
    const links = await linkedPaperIds(db, "method", rows.map(subjectOf).filter((s): s is string => s != null));

    const out: CardDraft[] = [];
    for (const r of rows) {
      const subjectId = subjectOf(r);
      if (subjectId == null) continue; // 형상이 깨진 병합 행(after.to 없음) — 목적지를 지어내지 않는다
      const subject = byId.get(subjectId);
      const paperIds = links.get(subjectId) ?? [];
      const before = (r.before ?? {}) as Record<string, unknown>;
      const after = (r.after ?? {}) as Record<string, unknown>;
      const common = {
        subjectKind: "method" as const, subjectId,
        href: hrefOf.method(subject?.slug ?? ""),
        anchorKey: anchorKeyOf(anchors, paperIds),
        occurredAt: r.createdAt, verify: CONCEPT_VERIFY, paperIds,
        actor: r.actor, // 사람이 /status에서 적용한 제안은 같은 행이 actor=user로 바뀐다 — 실어 보내고 filters가 뺀다
        subjectAlive: subject?.status === "active",
      };
      if (r.action === "merge") {
        const moved = (r.evidence as { paperIds?: unknown } | null)?.paperIds;
        const papersMoved = Array.isArray(moved) ? moved.length : 0; // 크기 = 이관된 논문 수(스펙 §3)
        out.push({
          ...common, key: `concept_merge:${subjectId}:${r.id}`, kind: "concept_merge",
          payload: {
            fromName: str(before.fromName) ?? byId.get(r.methodId)?.name ?? UNKNOWN,
            toName: str(after.toName) ?? subject?.name ?? UNKNOWN,
            papers: papersMoved,
          },
          magnitudeRaw: papersMoved,
        });
      } else {
        out.push({
          ...common, key: `concept_rename:${subjectId}:${r.id}`, kind: "concept_rename",
          payload: { fromName: str(before.name) ?? UNKNOWN, toName: str(after.name) ?? subject?.name ?? UNKNOWN, papers: paperIds.length },
          magnitudeRaw: paperIds.length, // 크기 = 연결 논문 수
        });
      }
    }
    return out;
  },
};

/** concept_new — 자동 승인으로 **첫 논문 적재 하루 뒤에** 생긴 개념. 첫 논문을 모르면(first_paper_id null) 가를 수 없어 뺀다. */
const conceptNew: Collector = {
  name: "concept_new",
  kinds: ["concept_new"],
  async collect({ db, now, anchors }) {
    const since = lookbackStart("concept_new", now)!;
    const rows = await db.select({
      id: methods.id, name: methods.name, slug: methods.slug, status: methods.status, createdAt: methods.createdAt,
      paperCreatedAt: papers.createdAt, paperTitle: papers.title,
    }).from(methods)
      .innerJoin(papers, eq(papers.id, methods.firstPaperId)) // null(모름)은 조인에서 빠진다
      .where(and(eq(methods.createdBy, "auto"), gte(methods.createdAt, since)));
    const late = rows.filter((r) => r.createdAt.getTime() > r.paperCreatedAt.getTime() + CONCEPT_NEW_LATE_MS);
    const links = await linkedPaperIds(db, "method", late.map((r) => r.id));
    return late.map((r): CardDraft => {
      const paperIds = links.get(r.id) ?? [];
      return {
        key: `concept_new:${r.id}`, kind: "concept_new", subjectKind: "method", subjectId: r.id,
        payload: { name: r.name, papers: paperIds.length, firstPaperTitle: r.paperTitle },
        href: hrefOf.method(r.slug), anchorKey: anchorKeyOf(anchors, paperIds), occurredAt: r.createdAt,
        magnitudeRaw: paperIds.length, verify: 1.0, paperIds,
        actor: "llm", // created_by=auto = 노트 연결 제안의 자동 승인(LLM 제안)
        subjectAlive: r.status === "active",
      };
    });
  },
};

/**
 * definition_change — 개념·태스크의 definition 절. (대상, 로컬 날짜)로 묶어 그날 첫 행의 before → 마지막 행의 after가
 * 얼마나 바뀌었나를 잰다(하루에 여러 번 고쳐 써도 카드 한 장 — 스펙 §3 "개념당 하루 1장"). create는 처음 채움이라 뺀다.
 * user_edit도 읽는 이유: 그날 사람이 직접 정의를 고쳤다면 그날의 변화는 이미 아는 일이다 — actor "user"로 실어 filters가 뺀다.
 */
const definitionChange: Collector = {
  name: "definition_change",
  kinds: ["definition_change"],
  async collect({ db, now, anchors }) {
    const since = lookbackStart("definition_change", now)!;
    const rows = await db.select({
      id: entityRevisions.id, entityKind: entityRevisions.entityKind, entityId: entityRevisions.entityId,
      action: entityRevisions.action, actor: entityRevisions.actor,
      before: entityRevisions.before, after: entityRevisions.after, createdAt: entityRevisions.createdAt,
    }).from(entityRevisions).where(and(
      inArray(entityRevisions.entityKind, ["method", "task"]),
      eq(entityRevisions.sectionKey, "definition"),
      inArray(entityRevisions.action, ["update", "user_edit"]),
      gte(entityRevisions.createdAt, since),
    )).orderBy(asc(entityRevisions.createdAt), asc(entityRevisions.id)); // 2차 키 id — 같은 시각 두 행의 순서를 고정

    type Row = (typeof rows)[number];
    const groups = new Map<string, Row[]>();
    for (const r of rows) {
      const g = `${r.entityKind}:${r.entityId}:${localDayKey(r.createdAt)}`;
      const arr = groups.get(g) ?? [];
      arr.push(r);
      groups.set(g, arr);
    }
    if (groups.size === 0) return [];

    const methodIds = rows.filter((r) => r.entityKind === "method").map((r) => r.entityId);
    const taskIds = rows.filter((r) => r.entityKind === "task").map((r) => r.entityId);
    const methodById = new Map(methodIds.length === 0 ? [] : (await db.select({ id: methods.id, name: methods.name, slug: methods.slug, status: methods.status })
      .from(methods).where(inArray(methods.id, [...new Set(methodIds)]))).map((m) => [m.id, m]));
    const taskById = new Map(taskIds.length === 0 ? [] : (await db.select({ id: tasks.id, name: tasks.name, slug: tasks.slug })
      .from(tasks).where(inArray(tasks.id, [...new Set(taskIds)]))).map((t) => [t.id, t]));
    const methodLinks = await linkedPaperIds(db, "method", methodIds);
    const taskLinks = await linkedPaperIds(db, "task", taskIds);

    const out: CardDraft[] = [];
    for (const g of groups.values()) {
      const first = g[0];
      const last = g[g.length - 1];
      const ratio = changedRatio(first.before ?? "", last.after ?? "");
      if (ratio < DEFINITION_CHANGE_MIN_RATIO) continue;
      const kind = first.entityKind as "method" | "task"; // 질의가 두 값만 집는다
      const id = first.entityId;
      const ent = kind === "method" ? methodById.get(id) : taskById.get(id);
      const paperIds = (kind === "method" ? methodLinks : taskLinks).get(id) ?? [];
      out.push({
        key: `definition_change:${id}:${localDayKey(first.createdAt)}`, kind: "definition_change",
        subjectKind: kind, subjectId: id,
        payload: { name: ent?.name ?? UNKNOWN, ratio: round2(ratio) },
        href: kind === "method" ? hrefOf.method(ent?.slug ?? "") : hrefOf.task(ent?.slug ?? ""),
        anchorKey: anchorKeyOf(anchors, paperIds), occurredAt: last.createdAt,
        magnitudeRaw: ratio, verify: 1.0, paperIds,
        actor: g.some((r) => r.actor === "user" || r.action === "user_edit") ? "user" : "llm",
        // 개념은 active여야 페이지가 선다(merged는 리다이렉트·discarded는 404). 태스크는 행이 있으면 산다.
        subjectAlive: kind === "method" ? (ent as { status?: string } | undefined)?.status === "active" : ent != null,
      });
    }
    return out;
  },
};

/** author_corrected — V 저자 검증기의 신원 교정(action=correct). 되돌려진 교정은 원 행에 reverted_by_id가 선다. */
const authorCorrected: Collector = {
  name: "author_corrected",
  kinds: ["author_corrected"],
  async collect({ db, now, anchors }) {
    const since = lookbackStart("author_corrected", now)!;
    const rows = await db.select({
      id: authorIdentityRevisions.id, authorId: authorIdentityRevisions.authorId,
      evidence: authorIdentityRevisions.evidence, actor: authorIdentityRevisions.actor, createdAt: authorIdentityRevisions.createdAt,
      name: authors.name, slug: authors.slug,
    }).from(authorIdentityRevisions)
      .innerJoin(authors, eq(authors.id, authorIdentityRevisions.authorId))
      .where(and(
        eq(authorIdentityRevisions.action, "correct"),
        isNull(authorIdentityRevisions.revertedById),
        gte(authorIdentityRevisions.createdAt, since),
      ));
    const links = await linkedPaperIds(db, "author", rows.map((r) => r.authorId));
    return rows.map((r): CardDraft => {
      const paperIds = links.get(r.authorId) ?? [];
      return {
        key: `author_corrected:${r.authorId}:${r.id}`, kind: "author_corrected", subjectKind: "author", subjectId: r.authorId,
        payload: { name: r.name, papers: paperIds.length }, // 이름은 지금 행(교정 뒤 정규화된 이름)
        href: hrefOf.author(r.slug), anchorKey: anchorKeyOf(anchors, paperIds), occurredAt: r.createdAt,
        magnitudeRaw: paperIds.length, // 크기 = 서재 편수
        verify: authorCorrectionVerify(r.evidence), paperIds,
        actor: r.actor, // 사용자 setS2도 action=correct·actor=user를 남긴다
        subjectAlive: true, // 저자 행은 지워지지 않는다(원장 FK cascade — 행이 있으면 저자도 있다)
      };
    });
  },
};

/**
 * institution_change — 별칭 원장의 승격(LLM promote)·재지정(사용자 reassign). 승격은 **원문 표기가 들어온 지 하루 뒤**의
 * 결정만 카드다: 표기는 s2 수확이 논문과 함께 들이고(institution_aliases.created_at) 승격은 곧바로 따라오므로, 그 안의
 * 승격은 논문 적재의 처음 채움이다. skip(기관 아님)·revert는 목적지가 없어 읽지 않는다(after_id null).
 */
const institutionChange: Collector = {
  name: "institution_change",
  kinds: ["institution_change"],
  async collect({ db, now, anchors }) {
    const since = lookbackStart("institution_change", now)!;
    const rows = await db.select({
      id: institutionAliasRevisions.id, action: institutionAliasRevisions.action,
      beforeId: institutionAliasRevisions.beforeId, afterId: institutionAliasRevisions.afterId,
      actor: institutionAliasRevisions.actor, evidence: institutionAliasRevisions.evidence,
      createdAt: institutionAliasRevisions.createdAt, aliasCreatedAt: institutionAliases.createdAt,
    }).from(institutionAliasRevisions)
      .innerJoin(institutionAliases, eq(institutionAliases.raw, institutionAliasRevisions.raw))
      .where(and(
        inArray(institutionAliasRevisions.action, ["promote", "reassign"]),
        isNull(institutionAliasRevisions.revertedById),
        isNotNull(institutionAliasRevisions.afterId),
        gte(institutionAliasRevisions.createdAt, since),
      ));
    const fresh = rows.filter((r) =>
      r.action !== "promote" || r.createdAt.getTime() > r.aliasCreatedAt.getTime() + INSTITUTION_FIRST_FILL_MS);
    if (fresh.length === 0) return [];
    const ids = [...new Set(fresh.flatMap((r) => [r.afterId!, ...(r.beforeId != null ? [r.beforeId] : [])]))];
    const instById = new Map((await db.select({
      id: institutions.id, name: institutions.name, slug: institutions.slug, mergedIntoId: institutions.mergedIntoId,
    }).from(institutions).where(inArray(institutions.id, ids))).map((i) => [i.id, i]));
    const links = await linkedPaperIds(db, "institution", fresh.map((r) => r.afterId!));

    return fresh.map((r): CardDraft => {
      const afterId = r.afterId!; // 질의가 not null만 집는다
      const inst = instById.get(afterId);
      const paperIds = links.get(afterId) ?? [];
      const name = inst?.name ?? UNKNOWN;
      const reassigned = r.beforeId != null && r.beforeId !== afterId;
      return {
        key: `institution_change:${afterId}:${r.id}`, kind: "institution_change", subjectKind: "institution", subjectId: afterId,
        payload: {
          name,
          detail: reassigned ? `재지정: ${instById.get(r.beforeId!)?.name ?? UNKNOWN} → ${name}` : "승격",
          papers: paperIds.length,
        },
        href: hrefOf.institution(inst?.slug ?? ""), anchorKey: anchorKeyOf(anchors, paperIds), occurredAt: r.createdAt,
        magnitudeRaw: paperIds.length, // 크기 = 연결 논문 수
        verify: institutionVerify(r.evidence), paperIds,
        actor: r.actor === "user" ? "user" : r.actor === "llm" ? "llm" : "system", // rule은 생산자 0(schema 주석) — 사람도 LLM도 아니다
        subjectAlive: inst != null && inst.mergedIntoId == null, // 흡수된 기관은 흡수처로 접혀 페이지가 목적지가 못 된다
      };
    });
  },
};

export const LIBRARY_COLLECTORS: Collector[] = [conceptLedger, conceptNew, definitionChange, authorCorrected, institutionChange];
```

`src/spotlight/collectors/index.ts`:

```ts
/**
 * 수집기 목록 한 벌(홈 스포트라이트 스펙 §2) — 잡 회차(run.ts)가 이 순서대로 돈다: 서재가 바뀜 → 바깥 변화 → 서재 안 발견 → 내 기록.
 * 종류를 더하는 일 = kinds.ts 한 줄 + collectors/의 수집기 하나 + 여기 펼치기. 다른 층은 종류를 모른다.
 * 수집기 하나 = 실패 격리의 단위다(run.ts — 던지면 그 수집기의 kinds만 이번 회차에서 빠지고 만료도 건너뛴다).
 */
import type { Collector } from "./ctx";
import { LIBRARY_COLLECTORS } from "./library";

export const COLLECTORS: Collector[] = [...LIBRARY_COLLECTORS];
```

- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/spotlight/collectors-library.test.ts` 그리고 `npx tsc --noEmit` · Expected: PASS · tsc 0 오류(`.next/types` 2줄은 무시)

- [ ] **Step 5: 커밋**

```bash
mkdir -p .superpowers/sdd/plan-home-spotlight
printf '%s\n' \
  'feat(spotlight): 수집기 공용(ctx)·서재가 바뀜 6종·목록 한 벌' \
  '' \
  '수집기 계약(CollectCtx·Collector)과 공용 헬퍼를 ctx.ts 한 벌로 둔다 — 주 앵커 키는 앵커 분포 레일과 같은' \
  'entityAnchorShare+dominantAnchorKey, 되돌아볼 창은 반감기×log2(1/0.02)일, 목적지 경로·링크 논문 읽기.' \
  '서재가 바뀜: 개념 원장(applied ∧ 되돌려지지 않음 — 병합 대상은 살아남은 쪽)·뒤늦게 생긴 개념(첫 논문 +24시간)·' \
  '정의 변경(개념·태스크, 하루 1장, 바뀐 비율 ≥ 0.3)·저자 교정(겹침으로 확인 가치)·기관 승격(표기 유입 +24시간)·재지정.' \
  '수집기는 사람이 한 변경과 목적지 없는 대상을 그대로 싣는다 — 빼는 것은 filters의 몫이다.' \
  '' \
  'Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>' \
  > .superpowers/sdd/plan-home-spotlight/cm-T4.txt
git add src/spotlight/collectors/ctx.ts src/spotlight/collectors/library.ts src/spotlight/collectors/index.ts tests/spotlight/collectors-library.test.ts
git commit -F .superpowers/sdd/plan-home-spotlight/cm-T4.txt
```

---

### Task 5: 수집기 — 바깥 변화(4종) + citation_milestone 방출

스펙 §3 world 4행(citation_surge·citation_milestone·venue_rank·author_profile)을 옮긴다. citation_milestone은 원천이 아직 없으므로 S2 계량 수확(`harvestPaper`)이 피인용 문턱을 넘긴 순간 `paper_events`에 새 kind로 방출하게 한다. `absorbed_duplicate`는 카드가 아니다(질의에서 빠진다).

**Files:**
- Create: `src/spotlight/collectors/world.ts`
- Modify: `src/db/schema.ts`(`paperEvents.kind` enum에 `"citation_milestone"` — text enum이라 DDL·마이그레이션 없음)
- Modify: `src/events/paper-events.ts`(`PaperEventKind` 확장 · `CITATION_MILESTONES` · `crossedMilestone` · `citationMilestoneHighWater`)
- Modify: `src/ingest/harvest.ts`(`harvestPaper` 급증 방출 바로 뒤에 기록 갱신 방출)
- Modify: `src/insights/next-read.ts`(서재 내부 피인용 집계를 `internalCitationCounts`로 빼 공유)
- Modify: `src/app/home/today-feed.tsx`(`BADGE`에 새 kind 한 줄 — `Record<PaperEventKind | "note", string>`이라 없으면 tsc 빨강)
- Modify: `src/spotlight/collectors/index.ts`(`WORLD_COLLECTORS` 펼치기)
- Test: `tests/spotlight/collectors-world.test.ts`, `tests/events/paper-events.test.ts`(추가), `tests/ingest/harvest.test.ts`(추가), `tests/insights/next-read.test.ts`(추가), `tests/home/today-feed.test.tsx`(추가)

**Interfaces:**
- Consumes: T4 `src/spotlight/collectors/ctx.ts`의 `Collector`·`CollectCtx`·`buildCollectCtx`·`anchorKeyOf`·`hrefOf`·`linkedPaperIds`·`lookbackStart`·`num`·`DAY_MS` · T1 `CardDraft`
- Produces:
  ```ts
  // src/events/paper-events.ts
  export type PaperEventKind = "venue_change" | "citation_surge" | "rank_change" | "citation_milestone";
  export const CITATION_MILESTONES: readonly [1_000, 5_000, 10_000, 50_000, 100_000, 500_000, 1_000_000];
  export function crossedMilestone(prev: number | null, next: number | null): number | null;
  export async function citationMilestoneHighWater(db: Db, paperId: string): Promise<number | null>;
  // src/insights/next-read.ts
  export async function internalCitationCounts(db: Db): Promise<Map<string, number>>; // citations.citedId 빈도(T6 unopened_hub도 쓴다)
  // src/spotlight/collectors/world.ts
  export const WORLD_COLLECTORS: Collector[]; // paper_events(surge·milestone·venue_rank) · author_profile
  export function eventLine(eventTitle: string, paperTitle: string | null): string;
  ```

**배경(구현자가 모르는 것):**
- `paper_events`(`src/db/schema.ts:111-124`): `paper_id`(cascade) · `kind` text enum `["venue_change","citation_surge","rank_change","absorbed_duplicate"]` · `title`(완성문 — `"<논문 제목> — <변화>"`) · `detail` jsonb · `created_at` · `acknowledged_at`(흡수 알림 전용). enum은 TS 좁힘뿐이라 값 추가에 DDL이 없다(같은 줄 주석).
- 방출 문구 관례(`title` = `${p.title ?? "논문"} — …`): citation_surge `harvest.ts:62-67`(`detail {from, to}`) · venue_change `ingest/venues.ts:138-143`·`ingest/conferences.ts:143-148` · rank_change `ingest/harvest-cwc.ts:231-236`(`detail {from, to, dataset}`). venue_rank 카드의 `line`은 이 완성문에서 앞의 `"<논문 제목> — "`을 뗀 나머지다(`eventLine`).
- 급증 방출 자리(`src/ingest/harvest.ts:54-68`): `p`는 갱신 **전** 행(`p.citationCount` = 이전 값), `meta.citationCount` = 새 값. 급증은 `isCitationSurge`(첫 관측 prev null 비방출) ∧ `paperOlderThan(p.createdAt, 7)`(신규 업로드의 첫 라벨은 뉴스가 아니다) ∧ 고수위 `citationSurgeHighWater`(과거 도달값 이하 재방출 금지 — 하락 후 복원의 거짓 급증). 기록 갱신도 같은 결로 **고수위**(과거에 낸 가장 큰 문턱)를 둔다. 나이 게이트는 걸지 않는다 — 첫 관측은 `crossedMilestone`이 이미 빼고, 두 번째 관측부터의 문턱 통과는 서재에 들어온 날과 무관한 바깥 사실이다. `fillS2ForFallbackPapers`는 null → 값이라 문턱 통과가 아니다(손대지 않는다).
- `emitPaperEvent`는 절대 throw하지 않는다(수확 경로의 부가물 — `paper-events.ts:25-37`).
- 기존 홈 피드·배너의 새 kind 내성: `loadRecentEvents`(`paper-events.ts:59-76`)·`countRecentEvents`는 kind를 거르지 않는다 → 새 kind도 읽힌다. 소비처 `src/app/home/today-feed.tsx:35-40`의 `BADGE: Record<PaperEventKind | "note", string>`은 런타임 폴백(`BADGE[e.kind] ?? "변경"`, 73줄)이 있지만 타입이 전수라 **한 줄을 더해야 tsc가 통과**한다. `/status`(`src/app/status/page.tsx:102·190-`)는 `e.title`만 그대로 그린다. 둘 다 묶음 2(T12)에서 정리된다.
- 서재 내부 피인용 = `citations.citedId` 빈도(`src/insights/next-read.ts:77-82` — 상태 무관 전 행). 스펙 §3 "서재 내 피인용"의 정의를 새로 만들지 않으려고 이 집계를 함수로 빼 공유한다(초안자 메모 13).
- 저자 프로필(`schema.ts:186-192·246-248`): `profile_snapshot`(authors 잡 수확이 매주 전량 교체 — `fetchedAt` ISO 문자열) · `profile_snapshot_at_refresh`(마지막 LLM 갱신 때의 복사본 = "그 사이 무엇이 달라졌나"의 기준). `diffAuthorSnapshots(base, latest)`(`src/ingest/author-snapshot.ts:49-83`) → `{firstTime, newPapers[], citationDelta, hIndexDelta, paperCountDelta, enteredTop10[]}` — base가 null이면 `firstTime:true`. 서재 문턱은 `AUTHOR_ENTITY_MIN_PAPERS`(= 3, `schema.ts:177`) 상수를 그대로 쓴다. 집계 질의 관례는 `harvest.ts authorProfileTargets`(`.groupBy(...).having(sql\`count(*) >= ${AUTHOR_ENTITY_MIN_PAPERS}\`)`).
- 카드 키: 원천 행이 있는 종류는 `kind:대상:이벤트행id`. author_profile은 원장 행이 없어 **비교 기준 스냅숏의 `fetchedAt`**을 판별자로 둔다 — 기준이 같은 동안(다음 LLM 갱신 전) 같은 카드가 갱신되고, 수확이 매주 와도 카드가 새로 생기지 않는다.
- 기존 테스트 관례: 수확 목은 `tests/ingest/harvest.test.ts`의 `mockDeps()`(META.citationCount = 120000).

- [ ] **Step 1: 실패하는 테스트 작성(방출 쪽)**

`tests/events/paper-events.test.ts` — import 줄을 아래로 바꾸고 파일 끝에 describe 두 개를 더한다:

```ts
import {
  isCitationSurge, paperOlderThan, emitPaperEvent, loadRecentEvents, citationSurgeHighWater,
  crossedMilestone, citationMilestoneHighWater, CITATION_MILESTONES,
} from "@/events/paper-events";
```

```ts
describe("crossedMilestone — 이전 값 < 문턱 ≤ 새 값인 가장 큰 문턱 하나", () => {
  it("문턱 표는 스펙 그대로(1천·5천·1만·5만·10만·50만·100만)", () => {
    expect([...CITATION_MILESTONES]).toEqual([1_000, 5_000, 10_000, 50_000, 100_000, 500_000, 1_000_000]);
  });
  it("경계 — 문턱에 정확히 닿으면 넘긴 것 · 이미 그 문턱이었으면 아니다", () => {
    expect(crossedMilestone(999, 1_000)).toBe(1_000);
    expect(crossedMilestone(1_000, 1_500)).toBeNull();
    expect(crossedMilestone(900, 1_200)).toBe(1_000);
  });
  it("한 번에 여러 문턱을 넘으면 가장 큰 것 하나(카드 한 장)", () => {
    expect(crossedMilestone(4_000, 12_000)).toBe(10_000);
    expect(crossedMilestone(9_000, 120_000)).toBe(100_000);
  });
  it("첫 관측(prev null)·하락·변화 없음·마지막 문턱 너머는 null", () => {
    expect(crossedMilestone(null, 5_000)).toBeNull();
    expect(crossedMilestone(6_000, 4_000)).toBeNull();
    expect(crossedMilestone(6_000, 6_000)).toBeNull();
    expect(crossedMilestone(2_000_000, 3_000_000)).toBeNull();
    expect(crossedMilestone(5_000, null)).toBeNull();
  });
});

describe("citationMilestoneHighWater — 과거에 낸 가장 큰 문턱", () => {
  it("이력이 없으면 null · 있으면 detail.threshold 최댓값(급증 이벤트는 세지 않는다)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "P", status: "ready" });
    expect(await citationMilestoneHighWater(db, A)).toBeNull();
    await emitPaperEvent(db, { paperId: A, kind: "citation_milestone", title: "x", detail: { threshold: 5_000, from: 4_000, to: 5_100 } });
    await emitPaperEvent(db, { paperId: A, kind: "citation_milestone", title: "y", detail: { threshold: 1_000, from: 900, to: 1_100 } });
    await emitPaperEvent(db, { paperId: A, kind: "citation_surge", title: "z", detail: { from: 5_100, to: 90_000 } });
    expect(await citationMilestoneHighWater(db, A)).toBe(5_000);
  });
  it("새 kind도 loadRecentEvents가 그대로 읽는다(홈 피드·/status가 깨지지 않는다)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "P", status: "ready" });
    await emitPaperEvent(db, { paperId: A, kind: "citation_milestone", title: "P — 피인용 1,000 돌파 (900→1,100)", detail: { threshold: 1_000, from: 900, to: 1_100 } });
    const [ev] = await loadRecentEvents(db);
    expect(ev.kind).toBe("citation_milestone");
  });
});
```

`tests/ingest/harvest.test.ts` — import에 `paperEvents`를 더하고(`papers, authors, paperAuthors, paperReferences, paperReception, paperEvents`) 파일 끝에 describe를 더한다:

```ts
describe("harvestPaper — 기록 갱신(citation_milestone) 방출(홈 스포트라이트 §3)", () => {
  const milestones = async (db: Awaited<ReturnType<typeof createTestDb>>) =>
    db.select().from(paperEvents).where(eq(paperEvents.kind, "citation_milestone"));

  it("이전 값 < 문턱 ≤ 새 값인 가장 큰 문턱 하나 · 하락 후 복원으로 같은 문턱을 다시 넘어도 새 소식이 아니다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "M", s2Id: "s2-seed", citationCount: 9_000 }).returning();
    await harvestPaper(db, mockDeps(), p.id); // META.citationCount = 120000 → 1만·5만·10만을 한 번에 넘는다 → 10만 하나
    let evs = await milestones(db);
    expect(evs).toHaveLength(1);
    expect(evs[0].detail).toEqual({ threshold: 100_000, from: 9_000, to: 120_000 });
    expect(evs[0].title.startsWith("M — 피인용 ")).toBe(true);

    await db.update(papers).set({ citationCount: 99_000 }).where(eq(papers.id, p.id)); // S2 수치가 내려갔다가
    await harvestPaper(db, mockDeps(), p.id);                                            // 다시 10만을 넘는다
    evs = await milestones(db);
    expect(evs).toHaveLength(1);
  });

  it("첫 관측(이전 값 null)은 방출하지 않는다 — 일괄 적재의 첫 수확은 문턱 통과가 아니다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "N", s2Id: "s2-seed" }).returning();
    await harvestPaper(db, mockDeps(), p.id);
    expect(await milestones(db)).toEqual([]);
  });
});
```

`tests/insights/next-read.test.ts` — import에 `internalCitationCounts`를 더하고 끝에 describe를 더한다:

```ts
describe("internalCitationCounts — 서재 내부 피인용(citedId 빈도) 한 벌", () => {
  it("인용된 논문만 키로 · 인용한 서재 논문 수", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(papers).values({ title: "A" }).returning();
    const [b] = await db.insert(papers).values({ title: "B" }).returning();
    const [c] = await db.insert(papers).values({ title: "C" }).returning();
    await db.insert(citations).values([
      { citingId: a.id, citedId: c.id, origin: "local", status: "auto" },
      { citingId: b.id, citedId: c.id, origin: "local", status: "auto" },
      { citingId: c.id, citedId: a.id, origin: "s2", status: "auto" },
    ]);
    const m = await internalCitationCounts(db);
    expect(m.get(c.id)).toBe(2);
    expect(m.get(a.id)).toBe(1);
    expect(m.has(b.id)).toBe(false);
  });
});
```

`tests/home/today-feed.test.tsx` — `describe("mergeFeed", …)` 안에 it 하나를 더한다:

```ts
  it("기록 갱신 소식(citation_milestone)은 '기록 갱신' 배지 — 새 kind가 '변경'으로 뭉개지지 않는다", () => {
    const [item] = mergeFeed([{ ...ev("m", "2026-09-20T10:00:00"), kind: "citation_milestone" }], [], FEED_MAX);
    expect(item.badge).toBe("기록 갱신");
  });
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/events/paper-events.test.ts tests/ingest/harvest.test.ts tests/insights/next-read.test.ts tests/home/today-feed.test.tsx` · Expected: FAIL(`crossedMilestone`·`citationMilestoneHighWater`·`CITATION_MILESTONES`·`internalCitationCounts` export 없음, 방출 0건, 배지 "변경")

- [ ] **Step 3: 구현(방출 쪽)**

`src/db/schema.ts` 117줄 — `paperEvents.kind`의 enum과 주석:

```ts
  // 'absorbed_duplicate'는 중복 흡수 알림(여정 §4/D3 — payload {uploadedAt, via}). 'citation_milestone'은 S2 계량 수확이
  // 피인용 문턱(1천·5천·1만…)을 넘긴 순간(홈 스포트라이트 §3 — detail {threshold, from, to}). text enum이라 DDL 없음.
  kind: text("kind", { enum: ["venue_change", "citation_surge", "rank_change", "absorbed_duplicate", "citation_milestone"] }).notNull(),
```

`src/events/paper-events.ts` — 7줄 `PaperEventKind`를 바꾸고, `isCitationSurge` 아래와 `citationSurgeHighWater` 아래에 각각 더한다:

```ts
export type PaperEventKind = "venue_change" | "citation_surge" | "rank_change" | "citation_milestone";
```

```ts
/** 피인용 기록 갱신 문턱(홈 스포트라이트 스펙 §3 citation_milestone) — 오름차순. 카드 크기는 문턱 자릿수다. */
export const CITATION_MILESTONES = [1_000, 5_000, 10_000, 50_000, 100_000, 500_000, 1_000_000] as const;

/** 이전 값 < 문턱 ≤ 새 값인 **가장 큰** 문턱 하나(한 번에 여러 문턱을 넘어도 소식은 하나). 첫 관측(prev null)·하락·변화 없음은 null. */
export function crossedMilestone(prev: number | null, next: number | null): number | null {
  if (prev == null || next == null || next <= prev) return null;
  let hit: number | null = null;
  for (const t of CITATION_MILESTONES) if (prev < t && t <= next) hit = t;
  return hit;
}
```

```ts
/** 기록 갱신 고수위 — 이 논문에 이미 낸 가장 큰 문턱(detail.threshold). S2 수치가 문턱 아래로 내려갔다 복원되면 같은 문턱을
 *  다시 넘는데, 그것은 새 기록이 아니다(급증 고수위와 같은 판단). 이력이 없으면 null. */
export async function citationMilestoneHighWater(db: Db, paperId: string): Promise<number | null> {
  const [row] = await db
    .select({ m: sql<number | null>`max((${paperEvents.detail}->>'threshold')::int)` })
    .from(paperEvents)
    .where(and(eq(paperEvents.paperId, paperId), eq(paperEvents.kind, "citation_milestone")));
  return row?.m ?? null;
}
```

`src/ingest/harvest.ts` — 6줄 import를 바꾸고, 68줄(급증 `if` 블록의 닫는 `}`) 바로 뒤에 더한다:

```ts
import {
  emitPaperEvent, isCitationSurge, paperOlderThan, citationSurgeHighWater, NEWS_MIN_PAPER_AGE_DAYS,
  crossedMilestone, citationMilestoneHighWater,
} from "@/events/paper-events";
```

```ts
  // 기록 갱신 소식(홈 스포트라이트 §3 citation_milestone): 이전 값 < 문턱 ≤ 새 값인 가장 큰 문턱 하나.
  // 나이 게이트를 걸지 않는다 — 첫 관측(prev null)은 crossedMilestone이 이미 빼고, 두 번째 관측부터의 문턱 통과는
  // 서재에 들어온 날과 무관한 바깥 사실이다. 고수위: 이미 낸 문턱 이하는 다시 내지 않는다(하락 후 복원의 거짓 갱신).
  const milestone = crossedMilestone(p.citationCount, meta.citationCount);
  if (milestone != null) {
    const reached = await citationMilestoneHighWater(db, paperId);
    if (reached == null || milestone > reached) {
      await emitPaperEvent(db, {
        paperId,
        kind: "citation_milestone",
        title: `${p.title ?? "논문"} — 피인용 ${milestone.toLocaleString()} 돌파 (${p.citationCount!.toLocaleString()}→${meta.citationCount!.toLocaleString()})`,
        detail: { threshold: milestone, from: p.citationCount, to: meta.citationCount },
      });
    }
  }
```

`src/insights/next-read.ts` — `loadNextReadCandidates` 위에 함수를 더하고, 본문의 두 번째 질의와 집계 루프를 그것으로 바꾼다:

```ts
/** 서재 내부 피인용 수(citations.citedId 빈도 — 서재 안에서 이 논문을 인용한 논문 수). 다음 읽기 점수와 홈 스포트라이트
 *  (인용 급증의 "서재 N편이 인용"·안 연 허브)가 같은 정의를 쓴다 — 두 벌이면 같은 논문의 "서재 내 피인용"이 화면마다 갈린다. */
export async function internalCitationCounts(db: Db): Promise<Map<string, number>> {
  const rows = await db.select({ citedId: citations.citedId }).from(citations);
  const internal = new Map<string, number>();
  for (const c of rows) internal.set(c.citedId, (internal.get(c.citedId) ?? 0) + 1);
  return internal;
}
```

```ts
export async function loadNextReadCandidates(db: Db, limit = 5): Promise<NextReadItem[]> {
  const [paperRows, internal] = await Promise.all([
    db
      .select({
        id: papers.id,
        title: papers.title,
        citationCount: papers.citationCount,
        trendingScore: papers.trendingScore,
      })
      .from(papers)
      .orderBy(desc(papers.createdAt)),
    internalCitationCounts(db),
  ]);

  const inputs: NextReadInput[] = paperRows.map((p) => ({
```
(이하 `inputs` 조립·`rankNextRead` 반환은 그대로 — 지운 것은 `citationRows` 질의와 `// 서재 내부 피인용 카운트` 루프 두 줄뿐이다.)

`src/app/home/today-feed.tsx` 35-40줄 `BADGE`에 한 줄:

```ts
const BADGE: Record<PaperEventKind | "note", string> = {
  venue_change: "출처 변경",
  citation_surge: "인용 급증",
  rank_change: "순위 변동",
  citation_milestone: "기록 갱신",
  note: "정리 노트",
};
```

- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/events/paper-events.test.ts tests/ingest/harvest.test.ts tests/insights/next-read.test.ts tests/home/today-feed.test.tsx` · Expected: PASS

- [ ] **Step 5: 실패하는 테스트 작성(수집기 쪽)**

`tests/spotlight/collectors-world.test.ts`:

```ts
/**
 * 수집기 — 바깥 변화 4종(홈 스포트라이트 스펙 §3 world 4행). paper_events 한 질의가 surge·milestone·venue_rank를 내고,
 * author_profile은 서재 3편 이상 저자의 "마지막 LLM 갱신 이후" 스냅숏 차이다. absorbed_duplicate는 카드가 아니다.
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, citations, paperAuthors, paperEvents, papers, type AuthorProfileSnapshot } from "@/db/schema";
import { DAY_MS, buildCollectCtx } from "@/spotlight/collectors/ctx";
import { WORLD_COLLECTORS, eventLine } from "@/spotlight/collectors/world";
import type { KindId } from "@/spotlight/kinds";
import type { CardDraft } from "@/spotlight/types";

const NOW = new Date();
const ago = (days: number) => new Date(NOW.getTime() - days * DAY_MS);

async function collect(db: TestDb): Promise<CardDraft[]> {
  const ctx = await buildCollectCtx(db, NOW);
  const out: CardDraft[] = [];
  for (const c of WORLD_COLLECTORS) out.push(...(await c.collect(ctx)));
  return out;
}
const only = (ds: CardDraft[], kind: KindId) => ds.filter((d) => d.kind === kind);
async function paper(db: TestDb, title: string) {
  const [p] = await db.insert(papers).values({ title, createdAt: ago(30) }).returning();
  return p;
}

describe("eventLine — 완성문에서 논문 제목을 뗀 변화 부분", () => {
  it("제목 접두를 뗀다 · 제목이 바뀌었거나 null이면 첫 ' — ' 뒤 · 구분자가 없으면 그대로", () => {
    expect(eventLine("Big Paper — ICLR 2025 게재 확인", "Big Paper")).toBe("ICLR 2025 게재 확인");
    expect(eventLine("Old Title — ImageNet #3→#1", "New Title")).toBe("ImageNet #3→#1");
    expect(eventLine("논문 — NeurIPS 2024 라벨 해제(수락 목록 제외)", null)).toBe("NeurIPS 2024 라벨 해제(수락 목록 제외)");
    expect(eventLine("구분자 없음", "x")).toBe("구분자 없음");
  });
});

describe("paper_events — citation_surge · citation_milestone · venue_rank", () => {
  it("세 종류의 재료·크기·키 · absorbed_duplicate와 창 밖(17일+) 소식은 빠진다", async () => {
    const db = await createTestDb();
    const p = await paper(db, "Big Paper");
    const c1 = await paper(db, "citer 1");
    const c2 = await paper(db, "citer 2");
    await db.insert(citations).values([
      { citingId: c1.id, citedId: p.id, origin: "local", status: "auto" },
      { citingId: c2.id, citedId: p.id, origin: "local", status: "auto" },
    ]);
    const [surge] = await db.insert(paperEvents).values({
      paperId: p.id, kind: "citation_surge", title: "Big Paper — 피인용 1,000→1,300 (+300)", detail: { from: 1000, to: 1300 }, createdAt: ago(1),
    }).returning();
    const [ms] = await db.insert(paperEvents).values({
      paperId: p.id, kind: "citation_milestone", title: "Big Paper — 피인용 10,000 돌파 (9,000→12,000)",
      detail: { threshold: 10_000, from: 9_000, to: 12_000 }, createdAt: ago(1),
    }).returning();
    const [venue] = await db.insert(paperEvents).values({
      paperId: p.id, kind: "venue_change", title: "Big Paper — ICLR 2025 게재 확인", createdAt: ago(2),
    }).returning();
    const [rank] = await db.insert(paperEvents).values({
      paperId: p.id, kind: "rank_change", title: "Big Paper — ImageNet #3→#1", detail: { from: 3, to: 1, dataset: "ImageNet" }, createdAt: ago(2),
    }).returning();
    await db.insert(paperEvents).values([
      { paperId: p.id, kind: "absorbed_duplicate", title: "흡수", createdAt: ago(1) },
      { paperId: p.id, kind: "citation_surge", title: "옛 급증", detail: { from: 1, to: 200 }, createdAt: ago(20) },
    ]);

    const ds = await collect(db);
    expect(only(ds, "citation_surge")).toEqual([expect.objectContaining({
      key: `citation_surge:${p.id}:${surge.id}`, subjectKind: "paper", subjectId: p.id, href: `/papers/${p.id}`,
      payload: { title: "Big Paper", from: 1000, to: 1300, citedInLibrary: 2 }, actor: "system", subjectAlive: true,
      occurredAt: surge.createdAt, paperIds: [p.id], anchorKey: "residual",
    })]);
    expect(only(ds, "citation_surge")[0].magnitudeRaw).toBeCloseTo(0.3, 9); // 증가분 ÷ 이전 값
    expect(only(ds, "citation_milestone")).toEqual([expect.objectContaining({
      key: `citation_milestone:${p.id}:${ms.id}`, payload: { title: "Big Paper", threshold: 10_000, to: 12_000 }, magnitudeRaw: 4, // 문턱 자릿수
    })]);
    expect(only(ds, "venue_rank").map((d) => [d.key, (d.payload as { line: string }).line, d.magnitudeRaw]).sort()).toEqual([
      [`venue_rank:${p.id}:${rank.id}`, "ImageNet #3→#1", 1],
      [`venue_rank:${p.id}:${venue.id}`, "ICLR 2025 게재 확인", 1],
    ].sort());
    expect(ds).toHaveLength(4);
  });
});

describe("author_profile — 서재 3편 이상 저자 · 마지막 LLM 갱신 이후 변화", () => {
  const snap = (fetchedAt: string, hIndex: number, top: string[]): AuthorProfileSnapshot => ({
    fetchedAt, hIndex, paperCount: 50, citationCount: 1000, truncated: false,
    topCited: top.map((s2Id) => ({ s2Id, arxivId: null, title: `T-${s2Id}`, year: 2024, venue: null, citationCount: 10 })),
    recent: [],
  });
  const BASE_AT = "2026-09-20T00:00:00.000Z";
  async function author(db: TestDb, slug: string, nPapers: number, base: AuthorProfileSnapshot | null, latest: AuthorProfileSnapshot | null) {
    const [a] = await db.insert(authors).values({ name: slug.toUpperCase(), slug, profileSnapshot: latest, profileSnapshotAtRefresh: base }).returning();
    for (let i = 0; i < nPapers; i++) {
      const p = await paper(db, `${slug}-${i}`);
      await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: 0 });
    }
    return a;
  }

  it("h-index·새 논문·상위 10 진입 — 2편 저자·비교 기준 없음(firstTime)·변화 없음은 빠진다", async () => {
    const db = await createTestDb();
    const latestAt = new Date(NOW.getTime() - DAY_MS).toISOString();
    const base = snap(BASE_AT, 10, ["a", "b"]);
    const latest = snap(latestAt, 12, ["a", "b", "c"]);
    const ada = await author(db, "ada", 3, base, latest);
    await author(db, "two", 2, base, latest);
    await author(db, "fresh", 3, null, latest);
    await author(db, "same", 3, base, snap(latestAt, 10, ["a", "b"]));

    const ds = only(await collect(db), "author_profile");
    expect(ds).toHaveLength(1);
    expect(ds[0]).toMatchObject({
      key: `author_profile:${ada.id}:${BASE_AT}`, subjectKind: "author", subjectId: ada.id, href: "/authors/ada",
      payload: { name: "ADA", hIndexDelta: 2, newPapers: 1, enteredTop10: 1, papers: 3 },
      magnitudeRaw: 3, actor: "system", subjectAlive: true, occurredAt: new Date(latestAt),
    });
    expect(ds[0].paperIds).toHaveLength(3);
  });
});
```

- [ ] **Step 6: 실패 확인** — Run: `npx vitest run tests/spotlight/collectors-world.test.ts` · Expected: FAIL(`@/spotlight/collectors/world` 없음)

- [ ] **Step 7: 구현(수집기 쪽)**

`src/spotlight/collectors/world.ts`:

```ts
/**
 * 수집기 — 바깥 변화 갈래(홈 스포트라이트 스펙 §3 world 4행).
 *   citation_surge · citation_milestone · venue_rank   paper_events(venue_change·rank_change → venue_rank) 한 질의
 *   author_profile                                      서재 3편 이상 저자의 diffAuthorSnapshots(마지막 LLM 갱신 이후)
 * 방출 쪽(수확)이 이미 일괄 적재·첫 관측·하락 후 복원을 거른 소식만 paper_events에 남기므로 여기서 다시 문턱을 걸지 않는다.
 * absorbed_duplicate는 종류가 아니다 — 인박스 흡수 알림이 맡는다(질의에서 빠진다, 스펙 §3).
 * 바깥에서 온 사실이라 actor는 "system", 확인 가치는 중립(1.0)이다.
 */
import { and, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { AUTHOR_ENTITY_MIN_PAPERS, authors, paperAuthors, paperEvents, papers } from "@/db/schema";
import { diffAuthorSnapshots } from "@/ingest/author-snapshot";
import { internalCitationCounts } from "@/insights/next-read";
import type { CardDraft } from "@/spotlight/types";
import { anchorKeyOf, hrefOf, linkedPaperIds, lookbackStart, num, type Collector } from "./ctx";

const SEP = " — "; // 방출 문구 관례 `${title} — ${변화}`(ingest/harvest·venues·conferences·harvest-cwc)

/** 완성문(paper_events.title)에서 앞의 "<논문 제목> — "을 뗀 변화 부분. 방출 뒤 제목이 바뀌었거나 null이었으면("논문 — …")
 *  첫 구분자 뒤를 쓴다. 문장을 다시 짓지 않는다 — 방출 쪽이 이미 완성문을 정했다(schema 주석 "문구 재구성 아님"). */
export function eventLine(eventTitle: string, paperTitle: string | null): string {
  if (paperTitle && eventTitle.startsWith(`${paperTitle}${SEP}`)) return eventTitle.slice(paperTitle.length + SEP.length);
  const i = eventTitle.indexOf(SEP);
  return i >= 0 ? eventTitle.slice(i + SEP.length) : eventTitle;
}

const paperEventsCollector: Collector = {
  name: "paper_events",
  kinds: ["citation_surge", "citation_milestone", "venue_rank"],
  async collect({ db, now, anchors }) {
    const since = lookbackStart("citation_surge", now)!; // world 갈래 셋 다 반감기 3일 — 창이 같다
    const rows = await db.select({
      id: paperEvents.id, paperId: paperEvents.paperId, kind: paperEvents.kind, title: paperEvents.title,
      detail: paperEvents.detail, createdAt: paperEvents.createdAt, paperTitle: papers.title,
    }).from(paperEvents)
      .innerJoin(papers, eq(papers.id, paperEvents.paperId))
      .where(and(
        inArray(paperEvents.kind, ["citation_surge", "citation_milestone", "venue_change", "rank_change"]),
        gte(paperEvents.createdAt, since),
      ));
    if (rows.length === 0) return [];
    // "서재 N편이 인용" — 다음 읽기와 같은 서재 내부 피인용 한 벌(insights/next-read)
    const internal = rows.some((r) => r.kind === "citation_surge") ? await internalCitationCounts(db) : new Map<string, number>();

    const out: CardDraft[] = [];
    for (const r of rows) {
      const title = r.paperTitle ?? "(제목 인식 중)";
      const d = (r.detail ?? {}) as Record<string, unknown>;
      const base = {
        subjectKind: "paper" as const, subjectId: r.paperId, href: hrefOf.paper(r.paperId),
        anchorKey: anchorKeyOf(anchors, [r.paperId]), occurredAt: r.createdAt, verify: 1.0,
        paperIds: [r.paperId], actor: "system" as const, subjectAlive: true, // 논문이 지워지면 소식도 cascade로 사라진다
      };
      if (r.kind === "citation_surge") {
        const from = num(d.from);
        const to = num(d.to);
        if (from == null || to == null) continue; // 재료가 깨진 행 — 숫자를 지어내지 않는다
        out.push({
          ...base, key: `citation_surge:${r.paperId}:${r.id}`, kind: "citation_surge",
          payload: { title, from, to, citedInLibrary: internal.get(r.paperId) ?? 0 },
          // 크기 = 증가분 ÷ 이전 값(스펙 §3). 이전 값 0(Δ≥100 갈래)은 비율이 정의되지 않아 1로 둔다.
          magnitudeRaw: from > 0 ? (to - from) / from : 1,
        });
      } else if (r.kind === "citation_milestone") {
        const threshold = num(d.threshold);
        const to = num(d.to);
        if (threshold == null || threshold <= 0 || to == null) continue;
        out.push({
          ...base, key: `citation_milestone:${r.paperId}:${r.id}`, kind: "citation_milestone",
          payload: { title, threshold, to },
          magnitudeRaw: Math.log10(threshold), // 크기 = 문턱 자릿수
        });
      } else {
        out.push({
          ...base, key: `venue_rank:${r.paperId}:${r.id}`, kind: "venue_rank",
          payload: { title, line: eventLine(r.title, r.paperTitle) },
          magnitudeRaw: 1,
        });
      }
    }
    return out;
  },
};

/**
 * author_profile — profile_snapshot_at_refresh(마지막 LLM 갱신 때의 복사본)와 지금 profile_snapshot의 차이. 비교 기준이 없으면
 * (firstTime — 한 번도 갱신 안 된 저자·교정 직후) 카드가 아니다. 변화 = h-index 증감 ∨ 새 논문 ∨ 상위 10 진입(스펙 §3).
 * 키의 판별자는 **비교 기준의 fetchedAt**이다 — 다음 LLM 갱신 전까지 매주 수확이 와도 같은 카드가 재료만 갱신된다.
 * occurredAt = 지금 스냅숏을 수집한 시각.
 */
const authorProfile: Collector = {
  name: "author_profile",
  kinds: ["author_profile"],
  async collect({ db, now, anchors }) {
    const since = lookbackStart("author_profile", now)!;
    const shelf = await db.select({ authorId: paperAuthors.authorId }).from(paperAuthors)
      .groupBy(paperAuthors.authorId)
      .having(sql`count(*) >= ${AUTHOR_ENTITY_MIN_PAPERS}`); // 저자 엔티티 편입 문턱 그대로(3편)
    if (shelf.length === 0) return [];
    const rows = await db.select({
      id: authors.id, name: authors.name, slug: authors.slug,
      snap: authors.profileSnapshot, base: authors.profileSnapshotAtRefresh,
    }).from(authors).where(and(
      inArray(authors.id, shelf.map((s) => s.authorId)),
      isNotNull(authors.profileSnapshot),
      isNotNull(authors.profileSnapshotAtRefresh),
    ));
    const links = await linkedPaperIds(db, "author", rows.map((r) => r.id));

    const out: CardDraft[] = [];
    for (const r of rows) {
      if (r.snap == null || r.base == null) continue; // 질의가 거르지만 타입을 좁힌다
      const diff = diffAuthorSnapshots(r.base, r.snap);
      if (diff.firstTime) continue;
      const h = diff.hIndexDelta ?? 0;
      if (h === 0 && diff.newPapers.length === 0 && diff.enteredTop10.length === 0) continue;
      const occurredAt = new Date(r.snap.fetchedAt);
      if (Number.isNaN(occurredAt.getTime()) || occurredAt < since) continue;
      const paperIds = links.get(r.id) ?? [];
      out.push({
        key: `author_profile:${r.id}:${r.base.fetchedAt}`, kind: "author_profile", subjectKind: "author", subjectId: r.id,
        payload: {
          name: r.name, hIndexDelta: diff.hIndexDelta, newPapers: diff.newPapers.length,
          enteredTop10: diff.enteredTop10.length, papers: paperIds.length,
        },
        href: hrefOf.author(r.slug), anchorKey: anchorKeyOf(anchors, paperIds), occurredAt,
        // 크기 = h-index 증분 + 새 논문 수(스펙 §3). 상위 10 진입만 있으면 0이 되므로 바닥 1.
        magnitudeRaw: Math.max(1, Math.abs(h) + diff.newPapers.length),
        verify: 1.0, paperIds, actor: "system", subjectAlive: true,
      });
    }
    return out;
  },
};

export const WORLD_COLLECTORS: Collector[] = [paperEventsCollector, authorProfile];
```

`src/spotlight/collectors/index.ts` — import와 목록:

```ts
import type { Collector } from "./ctx";
import { LIBRARY_COLLECTORS } from "./library";
import { WORLD_COLLECTORS } from "./world";

export const COLLECTORS: Collector[] = [...LIBRARY_COLLECTORS, ...WORLD_COLLECTORS];
```

- [ ] **Step 8: 통과 확인** — Run: `npx vitest run tests/spotlight/collectors-world.test.ts tests/spotlight/collectors-library.test.ts tests/events/paper-events.test.ts tests/ingest/harvest.test.ts tests/insights/next-read.test.ts` 다음 `npx vitest run tests/home/today-feed.test.tsx tests/home/banner-data.test.ts` 그리고 `npx tsc --noEmit` · Expected: PASS · tsc 0 오류

- [ ] **Step 9: 커밋**

```bash
printf '%s\n' \
  'feat(spotlight): 바깥 변화 수집기 4종 · 피인용 기록 갱신 소식 방출' \
  '' \
  'S2 계량 수확이 피인용 문턱(1천·5천·1만·5만·10만·50만·100만)을 넘긴 순간 paper_events에 citation_milestone을 낸다 —' \
  '이전 값 < 문턱 ≤ 새 값인 가장 큰 문턱 하나, 첫 관측은 비방출, 이미 낸 문턱 이하는 다시 내지 않는다(하락 후 복원).' \
  'world 수집기: paper_events 한 질의가 인용 급증·기록 갱신·게재처/순위 변동을 내고(absorbed_duplicate 제외),' \
  '저자 프로필은 서재 3편 이상 저자의 마지막 LLM 갱신 이후 차이(h-index·새 논문·상위 10 진입).' \
  '서재 내부 피인용 집계를 internalCitationCounts로 빼 다음 읽기와 같은 정의를 쓴다. 홈 피드 배지에 새 kind 한 줄.' \
  '' \
  'Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>' \
  > .superpowers/sdd/plan-home-spotlight/cm-T5.txt
git add src/spotlight/collectors/world.ts src/spotlight/collectors/index.ts src/db/schema.ts src/events/paper-events.ts \
  src/ingest/harvest.ts src/insights/next-read.ts src/app/home/today-feed.tsx \
  tests/spotlight/collectors-world.test.ts tests/events/paper-events.test.ts tests/ingest/harvest.test.ts \
  tests/insights/next-read.test.ts tests/home/today-feed.test.tsx
git commit -F .superpowers/sdd/plan-home-spotlight/cm-T5.txt
```

---

### Task 6: 수집기 — 서재 안 발견(4종) · 내 기록(2종)

스펙 §3 discovery 4행(gap·unopened_hub·author_move·anchor_bridge)과 mine 2행(why_note·highlight)을 옮긴다. 발견 갈래는 "지금 서재가 이렇다"는 계산이라 **사실이 같으면 키가 같아야** 한다(다시 돌아도 같은 카드 — 노출 기록이 이어진다). 재료는 기존 정의를 재사용한다: `citationGaps`·`internalCitationCounts`(T5)·`institutionMovements`·`loadPaperAnchors`(ctx.anchors)·`entityAnchorShare`.

**Files:**
- Create: `src/spotlight/collectors/discovery.ts`
- Create: `src/spotlight/collectors/mine.ts`
- Modify: `src/spotlight/collectors/index.ts`(`DISCOVERY_COLLECTORS`·`MINE_COLLECTORS` 펼치기)
- Test: `tests/spotlight/collectors-discovery.test.ts`, `tests/spotlight/collectors-mine.test.ts`(끝에 `COLLECTORS` 전수 핀 포함)

**Interfaces:**
- Consumes: T4 ctx(`Collector`·`buildCollectCtx`·`anchorKeyOf`·`hrefOf`·`linkedPaperIds`·`round2`) · T5 `internalCitationCounts(db)` · T1 `visitKey(kind, id)`·`bumpVisit(db, kind, id, now)`(테스트) · T1 `KIND_IDS`·`KIND_META`·`FAMILIES`(전수 핀)
- Produces:
  ```ts
  // src/spotlight/collectors/discovery.ts
  export const DISCOVERY_COLLECTORS: Collector[]; // gap · unopened_hub · author_move · anchor_bridge
  export const DISCOVERY_TOP = 10; export const GAP_MIN_CITERS = 2; export const UNOPENED_HUB_MIN_CITED = 2;
  export const AUTHOR_MOVE_MIN_PAPERS = 2; export const ANCHOR_BRIDGE_MAX_GAP = 0.15; export const ANCHOR_BRIDGE_MIN_PAPERS = 4;
  // src/spotlight/collectors/mine.ts
  export const MINE_COLLECTORS: Collector[]; // why_note · highlight
  // src/spotlight/collectors/index.ts — 완성
  export const COLLECTORS: Collector[]; // [...LIBRARY, ...WORLD, ...DISCOVERY, ...MINE]
  ```

**배경(구현자가 모르는 것):**
- `citationGaps(db, limit = 10): Promise<GapRow[]>`(`src/citations/gaps.ts:20-105`): 코퍼스 밖 참고문헌을 `cited_s2_id ?? cited_arxiv_id`로 묶어 `citers`(인용한 서재 논문 수) 내림차순 → `citedCitationCount` 내림차순으로 자른다. `GapRow = {citedS2Id, citedArxivId, citedTitle, citedYear, citedCitationCount, citedOpenAccessPdfUrl, citers, citerIds}` — 두 id가 다 없는 행은 이미 빠진다. 그래서 gap 키는 이 함수의 묶음 키 그대로 `gap:<s2Id>` 또는 `gap:arxiv:<arxivId>`다(초안자 메모 8). 목적지는 `/gaps`(서재 밖 논문은 상세 페이지가 없다 — `src/app/gaps/page.tsx`).
- `institutionMovements(db, pre?)`(`src/institutions/movement.ts:27-65`) → `InstitutionMove[] = {authorId, authorSlug, authorName, fromId, toId, year, source}` — 저자별 (연도, 기관) 열의 인접 다른 기관 쌍이고, **저자마다 열 순서대로** 나온다(마지막 원소 = 가장 최근 이동, current 꼬리 포함). 소속 표기는 `institution_aliases`로 접힌다(`aliasKey` = trim, 흡수는 흡수처로).
- 앵커(`src/anchors/load.ts`·`assign.ts`): `view.anchors`(position 순 `AnchorStat`)와 `view.assign.anchors`는 **같은 배열**이고 `view.assign.byPaper.get(id)`는 `{anchorId, top, second, sims, margin, residual}` — `top`·`second`는 **앵커 인덱스**(유사도는 `sims[top]`), 2순위가 없으면 null. 벡터 없는 논문은 byPaper에 없다. 소속 문턱 `ANCHOR_THRESHOLD = 0.2`(`src/anchors/vocab.ts`). 개념 분포는 `entityAnchorShare(paperIds, view)`(`src/anchors/distribution.ts` — share = 앵커 있는 논문 기준, `anchored` = 그 편수).
  - "앵커 분포 1·2위 차 ≤ 0.15"를 개념은 share 그대로 잰다. 논문은 분포가 없으므로 **1·2순위 유사도를 둘의 비중으로 바꿔**(sA/(sA+sB) · sB/(sA+sB)) 같은 문턱을 쓰고, 2순위도 소속 문턱(0.2) 이상일 때만 본다 — 두 앵커에 **실제로 걸친** 논문만(초안자 메모 9).
- 방문: `ctx.visits`의 키는 `visitKey(kind, id)`(T1 store — `${kind}:${id}`). 방문 기록(T10)이 아직 없으면 전부 0이다.
- `papers.why_note`(`schema.ts:103-106`, 사람 소유 텍스트 · 지우면 null) · `papers.queue_state` · `highlights(id, paper_id, selected_text, created_at, …)`(`schema.ts:478-492`, 지금 0건).
- 내 기록 갈래는 **사람이 남긴 것**이지만 actor는 `"system"`이다 — filters가 `actor:"user"`를 "이미 아는 변경"으로 빼기 때문이다(그 규칙은 이력 행의 사람 변경 몫이다).
- 발견 갈래의 `occurredAt`은 계산 시각(`ctx.now`, 스펙 §2 표). 반감기가 없어 신선도는 1.0이다.
- 내 기록 갈래의 `occurredAt`은 사실의 시각(메모 = 논문을 담은 날 `papers.created_at`, 하이라이트 = 그 행의 `created_at`)이고 되돌아볼 창을 걸지 않는다 — "안 열었으면 감쇠 없음"·"7일 주기로 회복"은 점수 쪽(T2) 몫이다(초안자 메모 6).
- 장수 상한: 발견 갈래는 서재가 커지면 수백 장이 될 수 있어 종류별 상위 `DISCOVERY_TOP`(10)만 싣는다(크기 내림차순, 동률 키 오름차순 — 결정론). 문턱 값은 스펙에 없는 것이라 이름 붙은 상수로 둔다.
- 테스트 픽스처: anchor_bridge는 3차원 축 벡터로 심는다 — A1·A2 = 축0(alpha), B1·B2 = 축1(beta), C1·C2 = 축2(앵커 없음), X = (1,1,0). 서재 평균 μ = (3,3,2)/7을 빼면 X의 alpha·beta 유사도가 둘 다 ≈ 0.247(≥ 0.2)로 같아 비중 0.5·0.5가 된다(축 2의 논문이 평균을 끌어내리지 않으면 X가 두 앵커 모두와 음수가 된다).

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/spotlight/collectors-discovery.test.ts`:

```ts
/**
 * 수집기 — 서재 안 발견 4종(홈 스포트라이트 스펙 §3 discovery 4행). 발견은 "지금 서재가 이렇다"는 계산이라
 * 사실이 같으면 키가 같아야 한다(다시 돌아도 같은 카드). 재료는 기존 정의 재사용: citationGaps · 서재 내부 피인용 ·
 * institutionMovements · 앵커 소속(loadPaperAnchors)·분포(entityAnchorShare).
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";
import {
  authors, citations, institutionAliases, institutions, methods, paperAuthors, paperMethods, paperReferences, papers,
} from "@/db/schema";
import { buildCollectCtx } from "@/spotlight/collectors/ctx";
import { DISCOVERY_COLLECTORS } from "@/spotlight/collectors/discovery";
import { bumpVisit } from "@/spotlight/store";
import type { KindId } from "@/spotlight/kinds";
import type { CardDraft } from "@/spotlight/types";

const NOW = new Date();

async function collect(db: TestDb): Promise<CardDraft[]> {
  const ctx = await buildCollectCtx(db, NOW);
  const out: CardDraft[] = [];
  for (const c of DISCOVERY_COLLECTORS) out.push(...(await c.collect(ctx)));
  return out;
}
const only = (ds: CardDraft[], kind: KindId) => ds.filter((d) => d.kind === kind);
async function paper(db: TestDb, title: string, over: Partial<typeof papers.$inferInsert> = {}) {
  const [p] = await db.insert(papers).values({ title, ...over }).returning();
  return p;
}

describe("gap — 서재가 많이 인용하는데 없는 논문", () => {
  it("인용한 서재 논문 2편 이상만 · 서재에 있는 논문은 빠진다 · 대상은 external(id 없음) · 키 = gap:<S2 id>", async () => {
    const db = await createTestDb();
    const a = await paper(db, "A", { s2Id: "s2-a" });
    const b = await paper(db, "B", { s2Id: "s2-b" });
    await db.insert(paperReferences).values([
      { paperId: a.id, citedS2Id: "ext-1", citedTitle: "Outside Classic" },
      { paperId: b.id, citedS2Id: "ext-1", citedTitle: "Outside Classic" },
      { paperId: a.id, citedS2Id: "ext-2", citedTitle: "Cited Once" },
      { paperId: a.id, citedS2Id: "s2-b", citedTitle: "B" }, // 서재 보유 — gap 아님
      { paperId: b.id, citedArxivId: "2401.00001", citedTitle: "Arxiv Only" },
      { paperId: a.id, citedArxivId: "2401.00001", citedTitle: "Arxiv Only" },
    ]);
    const ds = only(await collect(db), "gap");
    expect(ds.map((d) => d.key).sort()).toEqual(["gap:arxiv:2401.00001", "gap:ext-1"]);
    expect(ds.find((d) => d.key === "gap:ext-1")).toMatchObject({
      subjectKind: "external", subjectId: null, href: "/gaps", payload: { title: "Outside Classic", citedBy: 2 },
      magnitudeRaw: 2, actor: "system", subjectAlive: true, occurredAt: NOW, verify: 1,
    });
    expect(ds.find((d) => d.key === "gap:ext-1")!.paperIds).toEqual([a.id, b.id].sort());
  });
});

describe("unopened_hub — 서재 내 피인용 상위 ∧ 방문 0회", () => {
  it("서재 2편 이상이 인용한 논문 · 한 번이라도 열었으면 빠진다", async () => {
    const db = await createTestDb();
    const hub = await paper(db, "Hub", { citationCount: 5000 });
    const opened = await paper(db, "Opened");
    const once = await paper(db, "Once");
    const c1 = await paper(db, "c1");
    const c2 = await paper(db, "c2");
    await db.insert(citations).values([
      { citingId: c1.id, citedId: hub.id, origin: "local", status: "auto" },
      { citingId: c2.id, citedId: hub.id, origin: "local", status: "auto" },
      { citingId: c1.id, citedId: opened.id, origin: "local", status: "auto" },
      { citingId: c2.id, citedId: opened.id, origin: "local", status: "auto" },
      { citingId: c1.id, citedId: once.id, origin: "local", status: "auto" },
    ]);
    await bumpVisit(db, "paper", opened.id, NOW);
    const ds = only(await collect(db), "unopened_hub");
    expect(ds).toEqual([expect.objectContaining({
      key: `unopened_hub:${hub.id}`, subjectKind: "paper", subjectId: hub.id, href: `/papers/${hub.id}`,
      payload: { title: "Hub", citedInLibrary: 2, citations: 5000 }, magnitudeRaw: 2, actor: "system", paperIds: [hub.id],
    })]);
  });
});

describe("author_move — 기관을 옮긴 저자(서재 2편 이상)", () => {
  it("가장 최근 이동 하나 · 키에 이동 사실(전·후 기관)이 든다 · 서재 1편 저자는 빠진다", async () => {
    const db = await createTestDb();
    const [alpha] = await db.insert(institutions).values({ slug: "alpha-lab", name: "Alpha Lab" }).returning();
    const [beta] = await db.insert(institutions).values({ slug: "beta-univ", name: "Beta Univ" }).returning();
    await db.insert(institutionAliases).values([
      { raw: "Alpha Lab", institutionId: alpha.id, source: "rule", layer: "author_affiliation" },
      { raw: "Beta Univ", institutionId: beta.id, source: "rule", layer: "author_affiliation" },
    ]);
    const p1 = await paper(db, "p1", { publicationDate: "2020-01-01" });
    const p2 = await paper(db, "p2", { publicationDate: "2023-01-01" });
    const p3 = await paper(db, "p3", { publicationDate: "2021-01-01" });
    const [zed] = await db.insert(authors).values({ name: "Zed", slug: "zed" }).returning();
    const [solo] = await db.insert(authors).values({ name: "Solo", slug: "solo", currentAffiliation: "Beta Univ" }).returning();
    await db.insert(paperAuthors).values([
      { paperId: p1.id, authorId: zed.id, position: 0, affiliation: "Alpha Lab", affiliations: ["Alpha Lab"] },
      { paperId: p2.id, authorId: zed.id, position: 0, affiliation: "Beta Univ", affiliations: ["Beta Univ"] },
      { paperId: p3.id, authorId: solo.id, position: 0, affiliation: "Alpha Lab", affiliations: ["Alpha Lab"] },
    ]);
    const ds = only(await collect(db), "author_move");
    expect(ds).toEqual([expect.objectContaining({
      key: `author_move:${zed.id}:${alpha.id}:${beta.id}`, subjectKind: "author", subjectId: zed.id, href: "/authors/zed",
      payload: { name: "Zed", fromInst: "Alpha Lab", toInst: "Beta Univ", papers: 2 }, magnitudeRaw: 2, actor: "system",
    })]);
  });
});

describe("anchor_bridge — 두 앵커에 걸친 개념·논문(1·2위 차 ≤ 0.15)", () => {
  async function seedBridge(db: TestDb) {
    const ps: Record<string, string> = {};
    for (const t of ["A1", "A2", "B1", "B2", "C1", "C2", "X"]) ps[t] = (await paper(db, t)).id;
    for (const t of ["A1", "A2"]) await seedPaperVector(db, ps[t], axis(0, 3));
    for (const t of ["B1", "B2"]) await seedPaperVector(db, ps[t], axis(1, 3));
    for (const t of ["C1", "C2"]) await seedPaperVector(db, ps[t], axis(2, 3));
    await seedPaperVector(db, ps.X, [1, 1, 0]);
    const alpha = await seedTaskAnchor(db, { slug: "alpha", name: "Alpha", paperIds: [ps.A1, ps.A2] });
    const beta = await seedTaskAnchor(db, { slug: "beta", name: "Beta", paperIds: [ps.B1, ps.B2] });
    return { ps, alpha: alpha.anchorId, beta: beta.anchorId };
  }

  it("개념: 앵커 있는 연결 논문 4편 이상 ∧ 반반 → 카드 · 3편짜리는 빠진다", async () => {
    const db = await createTestDb();
    const { ps, alpha, beta } = await seedBridge(db);
    const [bridge] = await db.insert(methods).values({ name: "Bridge", slug: "bridge" }).returning();
    const [small] = await db.insert(methods).values({ name: "Small", slug: "small" }).returning();
    await db.insert(paperMethods).values([
      ...["A1", "A2", "B1", "B2"].map((t) => ({ paperId: ps[t], methodId: bridge.id })),
      ...["A1", "B1", "C1"].map((t) => ({ paperId: ps[t], methodId: small.id })),
    ]);
    const ds = only(await collect(db), "anchor_bridge").filter((d) => d.subjectKind === "method");
    expect(ds).toEqual([expect.objectContaining({
      key: `anchor_bridge:${bridge.id}:${alpha}:${beta}`, subjectId: bridge.id, href: "/concepts/bridge", anchorKey: alpha,
      payload: { name: "Bridge", subject: "method", anchorA: "Alpha", anchorB: "Beta", shareA: 0.5, shareB: 0.5 },
      magnitudeRaw: 4, actor: "system",
    })]);
  });

  it("논문: 1·2순위가 둘 다 소속 문턱 이상이고 비중 차 ≤ 0.15 → 카드 · 한쪽 앵커에만 붙은 논문은 빠진다", async () => {
    const db = await createTestDb();
    const { ps, alpha, beta } = await seedBridge(db);
    const ds = only(await collect(db), "anchor_bridge").filter((d) => d.subjectKind === "paper");
    expect(ds).toHaveLength(1);
    expect(ds[0]).toMatchObject({
      key: `anchor_bridge:${ps.X}:${alpha}:${beta}`, subjectId: ps.X, href: `/papers/${ps.X}`, anchorKey: alpha,
      payload: { name: "X", subject: "paper", anchorA: "Alpha", anchorB: "Beta", shareA: 0.5, shareB: 0.5 }, magnitudeRaw: 1,
    });
  });

  it("앵커가 둘 미만이면 아무것도 없다", async () => {
    const db = await createTestDb();
    const a = await paper(db, "A");
    await seedPaperVector(db, a.id, axis(0, 2));
    await seedTaskAnchor(db, { slug: "solo", paperIds: [a.id] });
    expect(only(await collect(db), "anchor_bridge")).toEqual([]);
  });
});

describe("발견 갈래 키 — 사실이 같으면 같은 키", () => {
  it("같은 서재를 두 번 계산하면 키 집합이 같다(occurredAt만 계산 시각)", async () => {
    const db = await createTestDb();
    const a = await paper(db, "A", { s2Id: "s2-a" });
    const b = await paper(db, "B", { s2Id: "s2-b" });
    await db.insert(paperReferences).values([
      { paperId: a.id, citedS2Id: "ext-1", citedTitle: "E" },
      { paperId: b.id, citedS2Id: "ext-1", citedTitle: "E" },
    ]);
    await db.insert(citations).values([
      { citingId: a.id, citedId: b.id, origin: "local", status: "auto" },
      { citingId: b.id, citedId: a.id, origin: "local", status: "auto" },
    ]);
    const first = (await collect(db)).map((d) => d.key).sort();
    const second = (await collect(db)).map((d) => d.key).sort();
    expect(second).toEqual(first);
    expect(first.length).toBeGreaterThan(0);
  });
});
```

(마지막 it의 citations는 a↔b 상호 1회씩이라 unopened_hub 문턱(2)에 못 미친다 — 키 집합은 gap 하나다. 그래도 같음을 보는 데 충분하다.)

`tests/spotlight/collectors-mine.test.ts`:

```ts
/**
 * 수집기 — 내 기록 2종(홈 스포트라이트 스펙 §3 mine 2행) + 수집기 목록 전수 핀.
 * 내 기록은 사람이 남긴 것이지만 actor "system"이다 — filters의 actor=user 제거는 "이력 행의 사람 변경"(이미 아는 일) 몫이다.
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { highlights, papers } from "@/db/schema";
import { DAY_MS, buildCollectCtx } from "@/spotlight/collectors/ctx";
import { MINE_COLLECTORS } from "@/spotlight/collectors/mine";
import { COLLECTORS } from "@/spotlight/collectors";
import { filterDrafts } from "@/spotlight/filters";
import { FAMILIES, KIND_IDS, KIND_META, type KindId } from "@/spotlight/kinds";
import { bumpVisit } from "@/spotlight/store";
import type { CardDraft } from "@/spotlight/types";

const NOW = new Date();

async function collect(db: TestDb): Promise<CardDraft[]> {
  const ctx = await buildCollectCtx(db, NOW);
  const out: CardDraft[] = [];
  for (const c of MINE_COLLECTORS) out.push(...(await c.collect(ctx)));
  return out;
}
const only = (ds: CardDraft[], kind: KindId) => ds.filter((d) => d.kind === kind);

describe("why_note — '왜 보나' 메모 ∧ 아직 안 연 논문", () => {
  it("메모 있는 안 연 논문만 · 열었거나 메모가 비었으면 빠진다 · occurredAt = 담은 날 · filters가 빼지 않는다", async () => {
    const db = await createTestDb();
    const addedAt = new Date(NOW.getTime() - 3 * DAY_MS);
    const [p] = await db.insert(papers).values({ title: "Why Paper", whyNote: "  조건부 계산 비교용  ", createdAt: addedAt }).returning();
    const [opened] = await db.insert(papers).values({ title: "Opened", whyNote: "열어 봄" }).returning();
    await db.insert(papers).values([{ title: "Blank", whyNote: "   " }, { title: "None" }]);
    await bumpVisit(db, "paper", opened.id, NOW);
    const ds = only(await collect(db), "why_note");
    expect(ds).toEqual([expect.objectContaining({
      key: `why_note:${p.id}`, subjectKind: "paper", subjectId: p.id, href: `/papers/${p.id}`,
      payload: { title: "Why Paper", note: "조건부 계산 비교용", addedAt: addedAt.toISOString() },
      occurredAt: addedAt, magnitudeRaw: 1, actor: "system", subjectAlive: true, paperIds: [p.id],
    })]);
    expect(filterDrafts(ds).kept).toHaveLength(1);
  });
});

describe("highlight — 하이라이트 회수", () => {
  it("하이라이트 한 줄 = 카드 한 장(키 = highlight:<하이라이트 id>) · 대상은 그 논문", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "HL Paper" }).returning();
    const [h] = await db.insert(highlights).values({
      paperId: p.id, page: 3, position: { page: 3, rects: [], anchorText: "x" }, selectedText: " attention is a soft lookup ",
    }).returning();
    const ds = only(await collect(db), "highlight");
    expect(ds).toEqual([expect.objectContaining({
      key: `highlight:${h.id}`, subjectKind: "paper", subjectId: p.id, href: `/papers/${p.id}`,
      payload: { title: "HL Paper", quote: "attention is a soft lookup" }, occurredAt: h.createdAt, actor: "system",
    })]);
  });
});

describe("COLLECTORS 전수", () => {
  it("16종이 정확히 한 번씩 · 수집기 이름이 겹치지 않는다 · 갈래 순서(서재가 바뀜 → 바깥 변화 → 서재 안 발견 → 내 기록)", () => {
    const kinds = COLLECTORS.flatMap((c) => c.kinds);
    expect([...kinds].sort()).toEqual([...KIND_IDS].sort());
    expect(new Set(kinds).size).toBe(kinds.length);
    expect(new Set(COLLECTORS.map((c) => c.name)).size).toBe(COLLECTORS.length);
    const fams = COLLECTORS.map((c) => FAMILIES.indexOf(KIND_META[c.kinds[0]].family));
    expect(fams).toEqual([...fams].sort((a, b) => a - b));
    for (const c of COLLECTORS) {
      const own = new Set(c.kinds.map((k) => KIND_META[k].family));
      expect(own.size, c.name).toBe(1); // 한 수집기는 한 갈래 안에서만 — 순서 규칙이 수집기 단위로 선다
    }
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/spotlight/collectors-discovery.test.ts tests/spotlight/collectors-mine.test.ts` · Expected: FAIL(`@/spotlight/collectors/discovery`·`mine` 없음)

- [ ] **Step 3: 구현**

`src/spotlight/collectors/discovery.ts`:

```ts
/**
 * 수집기 — 서재 안 발견 갈래(홈 스포트라이트 스펙 §3 discovery 4행). "지금 서재가 이렇다"는 계산이라:
 *   · occurredAt = 계산 시각(ctx.now), 반감기 없음(신선도 1.0) — 놓쳐도 다음 회차가 다시 낸다.
 *   · 키는 **사실이 같으면 같다**: 대상 id(+ 이동·앵커 쌍처럼 사실을 가르는 값). 다시 돌아도 같은 카드라 노출 기록이 이어지고,
 *     사실이 바뀌면(다른 기관으로 또 옮김·다른 앵커 쌍) 새 카드다.
 * 재료는 새로 정의하지 않는다: citationGaps · 서재 내부 피인용(insights/next-read) · institutionMovements · 앵커 소속·분포.
 * 서재가 커지면 종류마다 수백 장이 될 수 있어 상위 DISCOVERY_TOP만 싣는다(드묾 요인은 장수로 나눌 뿐 표를 줄이지 않는다).
 */
import { eq, inArray } from "drizzle-orm";
import { institutions, methods, paperMethods, papers } from "@/db/schema";
import { citationGaps } from "@/citations/gaps";
import { institutionMovements, type InstitutionMove } from "@/institutions/movement";
import { internalCitationCounts } from "@/insights/next-read";
import { entityAnchorShare } from "@/anchors/distribution";
import { ANCHOR_THRESHOLD } from "@/anchors/vocab";
import { cmpStr } from "@/lib/cmp";
import { visitKey } from "@/spotlight/store";
import type { CardDraft } from "@/spotlight/types";
import { anchorKeyOf, hrefOf, linkedPaperIds, round2, type Collector } from "./ctx";

/** 발견 종류마다 싣는 최대 장수(크기 내림차순). */
export const DISCOVERY_TOP = 10;
/** "서재가 많이 인용하는데 없는 논문" — 인용한 서재 논문이 이 수 이상(한 편만 인용한 것은 우연이다). */
export const GAP_MIN_CITERS = 2;
/** "많이 인용되는데 안 연 논문" — 서재 내부 피인용이 이 수 이상. */
export const UNOPENED_HUB_MIN_CITED = 2;
/** 기관을 옮긴 저자 — 서재 편수 문턱(스펙 §3 "서재 2편 이상"). */
export const AUTHOR_MOVE_MIN_PAPERS = 2;
/** 두 앵커에 걸친 것 — 1·2위 비중 차 문턱(스펙 §3 "≤ 0.15"). */
export const ANCHOR_BRIDGE_MAX_GAP = 0.15;
/** 개념 다리의 최소 표본 — 앵커 있는 연결 논문이 이보다 적으면 1:1·2:1이 우연으로 반반이 된다. */
export const ANCHOR_BRIDGE_MIN_PAPERS = 4;

/** 크기 내림차순 → 키 오름차순(cmpStr) 상위 n. */
function topByMagnitude(drafts: CardDraft[], n: number): CardDraft[] {
  return [...drafts].sort((a, b) => b.magnitudeRaw - a.magnitudeRaw || cmpStr(a.key, b.key)).slice(0, n);
}

/** 분포의 1·2위 인덱스 — share 내림차순, 동률은 인덱스(= position) 작은 쪽. 둘이 없으면 null. */
function topTwo(share: readonly number[]): [number, number] | null {
  if (share.length < 2) return null;
  const order = share.map((_, i) => i).sort((a, b) => share[b] - share[a] || a - b);
  return [order[0], order[1]];
}

const gap: Collector = {
  name: "gap",
  kinds: ["gap"],
  async collect({ db, now, anchors }) {
    // citationGaps가 citers 내림차순으로 자른다 — 상위 DISCOVERY_TOP 안에서 문턱을 건다.
    const rows = (await citationGaps(db, DISCOVERY_TOP)).filter((g) => g.citers >= GAP_MIN_CITERS);
    return rows.map((g): CardDraft => ({
      // 키 = citationGaps의 묶음 키 그대로(s2 id, 없으면 arXiv id) — 같은 바깥 논문은 같은 카드다.
      key: `gap:${g.citedS2Id ?? `arxiv:${g.citedArxivId}`}`, kind: "gap",
      subjectKind: "external", subjectId: null, // 서재 밖 논문 — 상세 페이지가 없다
      payload: { title: g.citedTitle ?? "(제목 없음)", citedBy: g.citers },
      href: "/gaps", anchorKey: anchorKeyOf(anchors, g.citerIds), occurredAt: now,
      magnitudeRaw: g.citers, verify: 1.0, paperIds: g.citerIds, actor: "system", subjectAlive: true,
    }));
  },
};

const unopenedHub: Collector = {
  name: "unopened_hub",
  kinds: ["unopened_hub"],
  async collect({ db, now, anchors, visits }) {
    const counts = await internalCitationCounts(db);
    const ids = [...counts]
      .filter(([id, n]) => n >= UNOPENED_HUB_MIN_CITED && (visits.get(visitKey("paper", id)) ?? 0) === 0)
      .map(([id]) => id);
    if (ids.length === 0) return [];
    const rows = await db.select({ id: papers.id, title: papers.title, citationCount: papers.citationCount })
      .from(papers).where(inArray(papers.id, ids));
    return topByMagnitude(rows.map((p): CardDraft => {
      const cited = counts.get(p.id) ?? 0;
      return {
        key: `unopened_hub:${p.id}`, kind: "unopened_hub", subjectKind: "paper", subjectId: p.id,
        payload: { title: p.title ?? "(제목 인식 중)", citedInLibrary: cited, citations: p.citationCount },
        href: hrefOf.paper(p.id), anchorKey: anchorKeyOf(anchors, [p.id]), occurredAt: now,
        magnitudeRaw: cited, verify: 1.0, paperIds: [p.id], actor: "system", subjectAlive: true,
      };
    }), DISCOVERY_TOP);
  },
};

const authorMove: Collector = {
  name: "author_move",
  kinds: ["author_move"],
  async collect({ db, now, anchors }) {
    // 저자마다 열 순서대로 나온다 — 마지막 원소가 가장 최근 이동(현재 소속 꼬리 포함).
    const latest = new Map<string, InstitutionMove>();
    for (const m of await institutionMovements(db)) latest.set(m.authorId, m);
    if (latest.size === 0) return [];
    const links = await linkedPaperIds(db, "author", [...latest.keys()]);
    const keep = [...latest.values()].filter((m) => (links.get(m.authorId)?.length ?? 0) >= AUTHOR_MOVE_MIN_PAPERS);
    if (keep.length === 0) return [];
    const instIds = [...new Set(keep.flatMap((m) => [m.fromId, m.toId]))];
    const names = new Map((await db.select({ id: institutions.id, name: institutions.name })
      .from(institutions).where(inArray(institutions.id, instIds))).map((r) => [r.id, r.name]));
    return topByMagnitude(keep.map((m): CardDraft => {
      const paperIds = links.get(m.authorId) ?? [];
      return {
        // 이동 사실(전·후 기관)까지 키에 — 같은 저자가 또 옮기면 새 소식이다.
        key: `author_move:${m.authorId}:${m.fromId}:${m.toId}`, kind: "author_move", subjectKind: "author", subjectId: m.authorId,
        payload: { name: m.authorName, fromInst: names.get(m.fromId) ?? "(알 수 없음)", toInst: names.get(m.toId) ?? "(알 수 없음)", papers: paperIds.length },
        href: hrefOf.author(m.authorSlug), anchorKey: anchorKeyOf(anchors, paperIds), occurredAt: now,
        magnitudeRaw: paperIds.length, verify: 1.0, paperIds, actor: "system", subjectAlive: true,
      };
    }), DISCOVERY_TOP);
  },
};

/**
 * anchor_bridge — 앵커 분포 1·2위 차 ≤ 0.15.
 *   개념: 링크 논문의 주 앵커 분포(entityAnchorShare — 앵커 있는 논문 기준)를 그대로 잰다. 표본이 작으면 우연이라 문턱을 둔다.
 *   논문: 분포가 없으므로 1·2순위 유사도를 둘의 비중으로 바꿔(sA/(sA+sB)) 같은 문턱을 쓰고, 2순위도 소속 문턱(0.2) 이상일 때만 —
 *         두 앵커 **모두에** 실제로 걸친 논문만 다리다(한쪽만 넘고 다른 쪽이 그 근처인 논문은 범례의 "애매"가 맡는다).
 * 키에 앵커 쌍이 든다 — 앵커를 바꾸면 다른 사실이다.
 */
const anchorBridge: Collector = {
  name: "anchor_bridge",
  kinds: ["anchor_bridge"],
  async collect({ db, now, anchors: view }) {
    const list = view.anchors;
    if (list.length < 2) return [];
    const out: CardDraft[] = [];

    const links = await db.select({ methodId: paperMethods.methodId, paperId: paperMethods.paperId, name: methods.name, slug: methods.slug })
      .from(paperMethods).innerJoin(methods, eq(methods.id, paperMethods.methodId)).where(eq(methods.status, "active"));
    const byMethod = new Map<string, { name: string; slug: string; paperIds: string[] }>();
    for (const l of links) {
      const m = byMethod.get(l.methodId) ?? { name: l.name, slug: l.slug, paperIds: [] };
      m.paperIds.push(l.paperId);
      byMethod.set(l.methodId, m);
    }
    for (const [id, m] of byMethod) {
      const s = entityAnchorShare(m.paperIds, view);
      if (s.anchored < ANCHOR_BRIDGE_MIN_PAPERS) continue;
      const pair = topTwo(s.share);
      if (pair == null) continue;
      const [i, j] = pair;
      if (s.share[j] <= 0 || s.share[i] - s.share[j] > ANCHOR_BRIDGE_MAX_GAP) continue;
      const paperIds = [...new Set(m.paperIds)].sort(cmpStr);
      out.push({
        key: `anchor_bridge:${id}:${list[i].id}:${list[j].id}`, kind: "anchor_bridge", subjectKind: "method", subjectId: id,
        payload: { name: m.name, subject: "method", anchorA: list[i].name, anchorB: list[j].name, shareA: round2(s.share[i]), shareB: round2(s.share[j]) },
        href: hrefOf.method(m.slug), anchorKey: list[i].id, occurredAt: now,
        magnitudeRaw: paperIds.length, verify: 1.0, paperIds, actor: "system", subjectAlive: true,
      });
    }

    const cand: { paperId: string; top: number; second: number; shareA: number; shareB: number }[] = [];
    for (const [paperId, a] of view.assign.byPaper) {
      if (a.residual || a.top == null || a.second == null) continue;
      const sA = a.sims[a.top];
      const sB = a.sims[a.second];
      if (sB < ANCHOR_THRESHOLD) continue;
      const shareA = sA / (sA + sB);
      const shareB = sB / (sA + sB);
      if (shareA - shareB > ANCHOR_BRIDGE_MAX_GAP) continue;
      cand.push({ paperId, top: a.top, second: a.second, shareA, shareB });
    }
    if (cand.length > 0) {
      const titles = new Map((await db.select({ id: papers.id, title: papers.title }).from(papers)
        .where(inArray(papers.id, cand.map((c) => c.paperId)))).map((p) => [p.id, p.title]));
      for (const c of cand) {
        const A = list[c.top];
        const B = list[c.second];
        out.push({
          key: `anchor_bridge:${c.paperId}:${A.id}:${B.id}`, kind: "anchor_bridge", subjectKind: "paper", subjectId: c.paperId,
          payload: { name: titles.get(c.paperId) ?? "(제목 인식 중)", subject: "paper", anchorA: A.name, anchorB: B.name, shareA: round2(c.shareA), shareB: round2(c.shareB) },
          href: hrefOf.paper(c.paperId), anchorKey: A.id, occurredAt: now,
          magnitudeRaw: 1, // 크기 = 연결 논문 수 — 논문은 자기 하나
          verify: 1.0, paperIds: [c.paperId], actor: "system", subjectAlive: true,
        });
      }
    }
    return topByMagnitude(out, DISCOVERY_TOP);
  },
};

export const DISCOVERY_COLLECTORS: Collector[] = [gap, unopenedHub, authorMove, anchorBridge];
```

`src/spotlight/collectors/mine.ts`:

```ts
/**
 * 수집기 — 내 기록 갈래(홈 스포트라이트 스펙 §3 mine 2행). 사람이 남긴 것을 다시 보여 준다:
 *   why_note   papers.why_note ∧ 아직 안 연 논문(방문 0회) — 열면 다음 회차에 나오지 않아 카드가 닫힌다.
 *   highlight  highlights 한 줄 = 한 장.
 * actor는 "system"이다 — filters의 actor=user 제거는 이력 행의 사람 변경("이미 아는 일") 몫이고, 이 갈래는 사람이 **다시 볼**
 * 재료라 빼면 갈래가 통째로 사라진다. occurredAt = 사실의 시각(담은 날·하이라이트 시각) — 되돌아볼 창을 걸지 않는다:
 * "안 열었으면 감쇠 없음"·"7일 주기로 회복"은 점수(신선도·본 횟수) 쪽 규칙이다.
 */
import { eq, isNotNull } from "drizzle-orm";
import { highlights, papers } from "@/db/schema";
import { visitKey } from "@/spotlight/store";
import type { CardDraft } from "@/spotlight/types";
import { anchorKeyOf, hrefOf, type Collector } from "./ctx";

const whyNote: Collector = {
  name: "why_note",
  kinds: ["why_note"],
  async collect({ db, anchors, visits }) {
    const rows = await db.select({ id: papers.id, title: papers.title, note: papers.whyNote, createdAt: papers.createdAt })
      .from(papers).where(isNotNull(papers.whyNote));
    return rows
      .filter((r) => (r.note ?? "").trim() !== "" && (visits.get(visitKey("paper", r.id)) ?? 0) === 0)
      .map((r): CardDraft => ({
        key: `why_note:${r.id}`, kind: "why_note", subjectKind: "paper", subjectId: r.id,
        payload: { title: r.title ?? "(제목 인식 중)", note: r.note!.trim(), addedAt: r.createdAt.toISOString() },
        href: hrefOf.paper(r.id), anchorKey: anchorKeyOf(anchors, [r.id]), occurredAt: r.createdAt,
        magnitudeRaw: 1, verify: 1.0, paperIds: [r.id], actor: "system", subjectAlive: true,
      }));
  },
};

const highlight: Collector = {
  name: "highlight",
  kinds: ["highlight"],
  async collect({ db, anchors }) {
    const rows = await db.select({
      id: highlights.id, paperId: highlights.paperId, text: highlights.selectedText, createdAt: highlights.createdAt, title: papers.title,
    }).from(highlights).innerJoin(papers, eq(papers.id, highlights.paperId));
    return rows
      .filter((r) => r.text.trim() !== "")
      .map((r): CardDraft => ({
        key: `highlight:${r.id}`, kind: "highlight", subjectKind: "paper", subjectId: r.paperId,
        payload: { title: r.title ?? "(제목 인식 중)", quote: r.text.trim() },
        href: hrefOf.paper(r.paperId), anchorKey: anchorKeyOf(anchors, [r.paperId]), occurredAt: r.createdAt,
        magnitudeRaw: 1, verify: 1.0, paperIds: [r.paperId], actor: "system", subjectAlive: true,
      }));
  },
};

export const MINE_COLLECTORS: Collector[] = [whyNote, highlight];
```

`src/spotlight/collectors/index.ts` — import와 목록(완성):

```ts
import type { Collector } from "./ctx";
import { LIBRARY_COLLECTORS } from "./library";
import { WORLD_COLLECTORS } from "./world";
import { DISCOVERY_COLLECTORS } from "./discovery";
import { MINE_COLLECTORS } from "./mine";

export const COLLECTORS: Collector[] = [...LIBRARY_COLLECTORS, ...WORLD_COLLECTORS, ...DISCOVERY_COLLECTORS, ...MINE_COLLECTORS];
```

- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/spotlight/collectors-discovery.test.ts tests/spotlight/collectors-mine.test.ts tests/spotlight/collectors-library.test.ts tests/spotlight/collectors-world.test.ts` 그리고 `npx tsc --noEmit` · Expected: PASS · tsc 0 오류

- [ ] **Step 5: 커밋**

```bash
printf '%s\n' \
  'feat(spotlight): 서재 안 발견 4종·내 기록 2종 수집기 — 목록 16종 완성' \
  '' \
  '발견: 서재가 많이 인용하는데 없는 논문(citationGaps, 2편+)·많이 인용되는데 안 연 논문(서재 내부 피인용 2+ ∧ 방문 0)·' \
  '기관을 옮긴 저자(institutionMovements, 서재 2편+)·두 앵커에 걸친 개념·논문(1·2위 차 ≤ 0.15). 계산 시각이 occurredAt,' \
  '키는 사실이 같으면 같다(이동·앵커 쌍까지). 종류마다 상위 10장.' \
  '내 기록: 안 연 논문의 왜 보나 메모·하이라이트 한 줄 = 한 장(actor system — 사람 변경 제거 규칙과 다른 갈래).' \
  'COLLECTORS 16종 전수·갈래 순서를 테스트로 못박는다.' \
  '' \
  'Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>' \
  > .superpowers/sdd/plan-home-spotlight/cm-T6.txt
git add src/spotlight/collectors/discovery.ts src/spotlight/collectors/mine.ts src/spotlight/collectors/index.ts \
  tests/spotlight/collectors-discovery.test.ts tests/spotlight/collectors-mine.test.ts
git commit -F .superpowers/sdd/plan-home-spotlight/cm-T6.txt
```

---

### Task 7: 잡 `spotlight`(14번째)

스펙 §2 "잡 spotlight". 회차 = collect → filter → score → upsert → expire, 수집기 하나의 실패는 그 수집기의 종류만 건너뛰고(만료 범위에서도 뺀다) counters에 남긴다. `hasWork` = 원천 표 새 행 ∨ 성공 회차 없음 ∨ 24시간. 잡 레지스트리에 수확 그룹·회차 잡·공급자/창 미사용·`cheapBacklog` true로 얹는다.

**Files:**
- Create: `src/spotlight/run.ts`
- Create: `src/jobs/runners/spotlight.ts`
- Modify: `src/jobs/ids.ts`(`JOB_IDS` 끝에 `"spotlight"` · 머리 주석 수)
- Modify: `src/jobs/registry-meta.ts`(`JOB_META.spotlight` · `JOB_ORDER` 끝 · `cheapBacklog` 도크)
- Modify: `src/jobs/registry.ts`(`RUNNERS.spotlight`)
- Modify: `src/jobs/summary.ts`(`SUMMARY_RULES.spotlight` · 주석 수)
- Modify(주석의 잡 수만): `scripts/note-run.ts:3`, `src/jobs/view.ts:405`, `src/app/status/jobs/page.tsx:17`
- Test: `tests/spotlight/run.test.ts`, `tests/jobs/runners/spotlight.test.ts`, `tests/jobs/ids.test.ts`, `tests/jobs/registry-meta.test.ts`, `tests/jobs/registry.test.ts`, `tests/jobs/summary.test.ts`

**Interfaces:**
- Consumes:
  - T4~T6 `COLLECTORS: Collector[]`(`@/spotlight/collectors`) · `buildCollectCtx(db, now): Promise<CollectCtx>` · `type Collector`
  - T2 `filterDrafts(drafts): { kept; dropped }` · `scoreDrafts(drafts, sig): ScoredDraft[]` · `isExpired(kind, occurredAt, now): boolean`
  - T1 `upsertCards(db, drafts, now): Promise<{ inserted; updated }>` · `expireMissing(db, keepKeys, kinds, now): Promise<number>` · `visitKey(kind, id)` · `listCards`·`markSeen`(테스트)
- Produces(골격 Interfaces 그대로):
  ```ts
  // src/spotlight/run.ts
  export type SpotlightRunSummary = { collected: number; kept: number; inserted: number; updated: number; expired: number; failedCollectors: string[] };
  export async function runSpotlight(db: Db, deps: { now: Date; collectors?: Collector[]; onCollectorFailure?: (name: string, e: unknown) => void }): Promise<SpotlightRunSummary>;
  export async function spotlightHasWork(db: Db, now: Date): Promise<boolean>;
  export const SPOTLIGHT_STALE_MS: number; // 24시간
  // src/jobs/runners/spotlight.ts
  export function spotlightCounters(s: SpotlightRunSummary): Record<string, number>;
  export const spotlightRunners: JobRunners; // hasWork + runRound
  ```

**배경(구현자가 모르는 것):**
- 잡 추가 = `JOB_IDS` 1값 + `JOB_META` 1항 + `RUNNERS` 1항 + `SUMMARY_RULES` 1항(전부 `Record<JobId|JobRunName, …>`이라 하나라도 빠지면 tsc 빨강 — `registry.ts:1-9`·`summary.ts:143`). `schema.ts`의 `job_policy.job_id`·`job_runs.job`은 `JOB_IDS`/`JOB_RUN_NAMES`에서 파생한 **text enum**이라 DDL·마이그레이션이 없다(`tests/db/job-runner-schema.test.ts:31`이 `jobPolicy.jobId.enumValues = JOB_IDS`를 핀 — 자동으로 따라온다. 같은 파일 153줄 `R3_ALL_14`는 0051 시점의 고정 목록이라 손대지 않는다).
- **모드는 `batch`다(`periodic`이 아니다).** 스케줄러(`src/jobs/scheduler.ts:105-129`)는 periodic 잡을 `lastOkAt + intervalDays(일, 정수 ≥ 1) ≤ now`로만 통과시킨다 — 그러면 "큐레이션·수확이 끝나면 다음 판정(≤30초)에 돈다"(스펙 §2)가 불가능하다. batch는 `hasWork > 0` ∧ 시간당 링 잔여 > 0이면 돈다. 디스패치는 모드가 아니라 **러너 형상**(runRound 유무)이 가르고(`runners/types.ts:10`·`state.ts:113-117 isRoundJob`), 회차 잡은 회차마다 job_runs 행 하나를 열고 닫는다(`loop.ts:246-252`) — batch + runRound 조합을 데몬·화면(`view.ts`의 `rateResetAtOf`는 "회차 행은 그 회차의 단위 수"를 이미 센다)이 그대로 받는다. 러너는 회차마다 `unitCount: 1`을 내 링(perHour)에 회차 수가 쌓인다.
  - 이 선택이 두 기존 불변식을 바꾼다: `tests/jobs/registry.test.ts` ②"runRound ⇔ periodic"(spotlight 예외)·⑤"cheapBacklog = note·suggest·verify.*(전부 단위 잡)". `registry-meta.test`의 mode별 기본값 형상(periodic이 아니면 perHour만)·`describe.when` 규칙("시간당 상한" 포함, usesWindow false면 "조용한 시간 창 안에서" 금지)은 그대로 지킨다.
  - `summarizeRun`(`summary.ts:186-188`)은 periodic이 아닌 잡에 단위 머리 `"<unit> <unitCount>"`를 붙인다 → spotlight 행은 `"회차 1 · …"`로 시작한다.
- 판정 입력(`state.ts:173-181 worthCounting`·`209-227`): `cheapBacklog: true`면 hasWork를 **캐시 없이 조립마다** 부른다(30초 안전망마다). 그래서 hasWork는 존재 질의 몇 개로 끝나야 한다 — 원천 표 다섯에 `created_at > 기준` `limit 1` 하나씩 + job_runs 한 줄. 웹 상태 표(`view.ts:403-`)도 같은 hasWork를 행마다 부른다.
- 성공 회차 술어는 `status='ok' ∧ finished_at not null`(`src/ops/job-runs.ts:24 isOkRun`). 기준 시각은 그 회차의 **시작**(`started_at`)이다 — 회차가 원천을 읽는 동안 들어온 행(created_at > started_at)을 다음 판정이 잡는다(초안자 메모 2). 데몬의 주기 판정도 성공 회차의 시작 시각을 쓴다(`state.ts runFactsOf lastOkAt`).
- 러너 실패 규율(`runners/curate.ts:41-47`·`runners/harvest.ts:10-14`): 격리한 실패는 **ok + counters**로 닫고 이름·사유는 `lastError`("마지막 실패:" 칸)에, 회차 전체가 실패면 `failed` + `error`. 수집기가 **전부** 실패하면 failed(백오프 대상 — `isRoundJob`이라 `jobBackoffUntil`이 걸린다). runRound는 던지지 않는다.
- counters는 전부 숫자다(`runners/types.ts:66-69`) — `failedCollectors`는 길이로 싣는다. 요약 표는 생산자 타입의 keyof로 묶는다(`summary.ts`의 `Vocab<T>` — `countOf`가 배열을 길이로 세므로 `SpotlightRunSummary`를 그대로 묶을 수 있다).
- 거리 요인 재료(스펙 §3 "거리"): 대상이 앵커 엔티티인가(`ctx.anchors.inputs`의 `kind`·`entityId`) · 방문 수(`ctx.visits.get(visitKey(...))`) · 핀·나중에·메모가 걸린 논문(`papers.queue_state` not null ∨ `papers.why_note` not null) · 하이라이트가 있는 논문(`highlights.paper_id`). 연결 논문(`draft.paperIds`) 중 하나라도 걸리면 참이다.
- 러너 테스트 관례: `tests/jobs/runners/ctx-fixture.ts`의 `mkCtx(db, jobId, over)`(logs 수집) · 모듈 목은 `vi.mock("@/curate/run", …)` 꼴(`tests/jobs/runners/curate.test.ts:12-15`) · `beforeEach(() => vi.clearAllMocks())`.

- [ ] **Step 1: 실패하는 테스트 작성(회차)**

`tests/spotlight/run.test.ts`:

```ts
/**
 * 잡 spotlight 한 회차(홈 스포트라이트 스펙 §2·§8 "잡") — collect → filter → score → upsert → expire.
 * 재실행 멱등(키 중복 없음) · 노출 칸 보존 · 이번에 안 나온 카드 만료 · 수집기 한 종 실패 격리(그 종류는 만료 범위 밖) ·
 * 신선도가 만료 문턱 아래인 일은 카드가 아니다 · hasWork(원천 새 행 ∨ 성공 없음 ∨ 24시간).
 */
import { describe, it, expect, vi } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import {
  authorIdentityRevisions, authors, entityRevisions, institutionAliasRevisions, institutionAliases, jobRuns,
  methodRevisions, methods, paperEvents, papers,
} from "@/db/schema";
import { SPOTLIGHT_STALE_MS, runSpotlight, spotlightHasWork } from "@/spotlight/run";
import { listCards, markSeen } from "@/spotlight/store";
import type { Collector } from "@/spotlight/collectors/ctx";
import type { KindId } from "@/spotlight/kinds";
import type { CardDraft } from "@/spotlight/types";

const NOW = new Date();
const SUBJ = "11111111-1111-4111-8111-111111111111";
const HOUR = 3_600_000;

function draft(key: string, kind: KindId, over: Partial<CardDraft> = {}): CardDraft {
  return {
    key, kind, subjectKind: "paper", subjectId: SUBJ,
    payload: { title: key, quote: "q" }, // 저장·점수는 payload를 읽지 않는다 — 모양만 맞춘다
    href: `/papers/${SUBJ}`, anchorKey: null, occurredAt: NOW, magnitudeRaw: 1, verify: 1,
    paperIds: [], actor: "system", subjectAlive: true, ...over,
  };
}
const fixed = (name: string, kinds: KindId[], drafts: CardDraft[]): Collector => ({ name, kinds, collect: async () => drafts });
const broken = (name: string, kinds: KindId[]): Collector => ({
  name, kinds, collect: async () => { throw new Error(`${name} 고장`); },
});

describe("runSpotlight — 한 회차", () => {
  it("collect → filter → score → upsert — 사람이 한 변경·목적지 없는 대상은 표에 안 들어간다", async () => {
    const db = await createTestDb();
    const s = await runSpotlight(db, {
      now: NOW,
      collectors: [fixed("lib", ["concept_merge"], [
        draft("concept_merge:a:1", "concept_merge"),
        draft("concept_merge:b:2", "concept_merge", { actor: "user" }),
        draft("concept_merge:c:3", "concept_merge", { subjectAlive: false }),
      ])],
    });
    expect(s).toEqual({ collected: 3, kept: 1, inserted: 1, updated: 0, expired: 0, failedCollectors: [] });
    const cards = await listCards(db);
    expect(cards.map((c) => c.key)).toEqual(["concept_merge:a:1"]);
    expect(cards[0]).toMatchObject({ family: "library", status: "active" });
    expect(cards[0].baseScore).toBeGreaterThan(0);
  });

  it("재실행 멱등 — 키 중복 없음 · 노출 칸(seen_count)은 잡이 건드리지 않는다", async () => {
    const db = await createTestDb();
    const cols = [fixed("lib", ["concept_merge"], [draft("concept_merge:a:1", "concept_merge"), draft("concept_merge:b:2", "concept_merge")])];
    await runSpotlight(db, { now: NOW, collectors: cols });
    const [first] = await listCards(db);
    await markSeen(db, [first.id], NOW);
    const s = await runSpotlight(db, { now: NOW, collectors: cols });
    expect(s).toMatchObject({ inserted: 0, updated: 2, expired: 0 });
    const after = await listCards(db);
    expect(after).toHaveLength(2);
    expect(after.find((c) => c.id === first.id)!.seenCount).toBe(1);
  });

  it("이번에 나오지 않은 active 카드는 expired로 닫힌다", async () => {
    const db = await createTestDb();
    await runSpotlight(db, { now: NOW, collectors: [fixed("lib", ["concept_merge"], [draft("concept_merge:a:1", "concept_merge"), draft("concept_merge:b:2", "concept_merge")])] });
    const s = await runSpotlight(db, { now: NOW, collectors: [fixed("lib", ["concept_merge"], [draft("concept_merge:a:1", "concept_merge")])] });
    expect(s.expired).toBe(1);
    expect((await listCards(db)).map((c) => c.key)).toEqual(["concept_merge:a:1"]);
    expect((await listCards(db, { statuses: ["expired"] })).map((c) => c.key)).toEqual(["concept_merge:b:2"]);
  });

  it("수집기 한 종 실패 격리 — 그 수집기만 건너뛰고 이름을 남긴다 · 그 종류의 카드는 만료 범위 밖이라 살아 있다", async () => {
    const db = await createTestDb();
    const A = draft("concept_merge:a:1", "concept_merge");
    const C = draft("citation_surge:c:1", "citation_surge");
    await runSpotlight(db, { now: NOW, collectors: [fixed("lib", ["concept_merge"], [A]), fixed("world", ["citation_surge"], [C])] });
    const onFail = vi.fn();
    const s = await runSpotlight(db, {
      now: NOW, onCollectorFailure: onFail,
      collectors: [fixed("lib", ["concept_merge"], []), broken("world", ["citation_surge"])],
    });
    expect(s.failedCollectors).toEqual(["world"]);
    expect(s.expired).toBe(1); // A만 닫힌다 — 실패한 world의 C는 이번에 판정하지 않았다
    expect((await listCards(db)).map((c) => c.key)).toEqual([C.key]);
    expect(onFail).toHaveBeenCalledWith("world", expect.any(Error));
  });

  it("신선도가 만료 문턱 아래인 일은 카드가 아니다(서재가 바뀜 60일 전)", async () => {
    const db = await createTestDb();
    const s = await runSpotlight(db, {
      now: NOW,
      collectors: [fixed("lib", ["concept_merge"], [draft("concept_merge:old:1", "concept_merge", { occurredAt: new Date(NOW.getTime() - 60 * 24 * HOUR) })])],
    });
    expect(s).toMatchObject({ collected: 1, kept: 0, inserted: 0 });
    expect(await listCards(db)).toEqual([]);
  });

  it("기본 수집기 목록(COLLECTORS 16종)이 빈 서재에서 던지지 않고 0장", async () => {
    const db = await createTestDb();
    expect(await runSpotlight(db, { now: NOW })).toEqual({
      collected: 0, kept: 0, inserted: 0, updated: 0, expired: 0, failedCollectors: [],
    });
  });
});

describe("spotlightHasWork — 원천 새 행 ∨ 성공 회차 없음 ∨ 24시간", () => {
  async function round(db: TestDb, status: "ok" | "failed", startedAt: Date) {
    await db.insert(jobRuns).values({ job: "spotlight", status, startedAt, finishedAt: new Date(startedAt.getTime() + 1000) });
  }

  it("성공 회차가 없으면 돈다 — 실패 회차만 있어도", async () => {
    const db = await createTestDb();
    expect(await spotlightHasWork(db, NOW)).toBe(true);
    await round(db, "failed", new Date(NOW.getTime() - HOUR));
    expect(await spotlightHasWork(db, NOW)).toBe(true);
  });

  it("성공 뒤 새 행이 없으면 쉰다 · 회차 시작 전의 행은 새 행이 아니다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    await db.insert(paperEvents).values({ paperId: p.id, kind: "citation_surge", title: "x", createdAt: new Date(NOW.getTime() - 2 * HOUR) });
    await round(db, "ok", new Date(NOW.getTime() - HOUR));
    expect(await spotlightHasWork(db, NOW)).toBe(false);
  });

  it("24시간이 지나면 새 행 없이도 돈다", async () => {
    const db = await createTestDb();
    await round(db, "ok", new Date(NOW.getTime() - SPOTLIGHT_STALE_MS));
    expect(await spotlightHasWork(db, NOW)).toBe(true);
  });

  const SOURCES: [string, (db: TestDb, at: Date) => Promise<unknown>][] = [
    ["method_revisions", async (db, at) => {
      const [m] = await db.insert(methods).values({ name: "M", slug: "m" }).returning();
      await db.insert(methodRevisions).values({ methodId: m.id, action: "rename", status: "applied", actor: "llm", createdAt: at });
    }],
    ["entity_revisions", async (db, at) => {
      await db.insert(entityRevisions).values({
        entityKind: "method", entityId: SUBJ, sectionKey: "definition", action: "update", actor: "llm", createdAt: at,
      });
    }],
    ["author_identity_revisions", async (db, at) => {
      const [a] = await db.insert(authors).values({ name: "A", slug: "a" }).returning();
      await db.insert(authorIdentityRevisions).values({ authorId: a.id, action: "verify", actor: "llm", createdAt: at });
    }],
    ["institution_alias_revisions", async (db, at) => {
      await db.insert(institutionAliases).values({ raw: "Lab", source: "pending", layer: "paper_org" });
      await db.insert(institutionAliasRevisions).values({ raw: "Lab", action: "skip", actor: "llm", createdAt: at });
    }],
    ["paper_events", async (db, at) => {
      const [p] = await db.insert(papers).values({ title: "P" }).returning();
      await db.insert(paperEvents).values({ paperId: p.id, kind: "venue_change", title: "P — x", createdAt: at });
    }],
  ];
  for (const [name, seed] of SOURCES) {
    it(`원천 ${name}에 성공 회차 시작 뒤 새 행이 생기면 돈다`, async () => {
      const db = await createTestDb();
      await round(db, "ok", new Date(NOW.getTime() - HOUR));
      expect(await spotlightHasWork(db, NOW)).toBe(false);
      await seed(db, new Date(NOW.getTime() - HOUR / 2));
      expect(await spotlightHasWork(db, NOW)).toBe(true);
    });
  }
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/spotlight/run.test.ts` · Expected: FAIL(`@/spotlight/run` 없음)

- [ ] **Step 3: 구현(회차)**

`src/jobs/ids.ts` — 12-16줄(이 회차의 hasWork 질의가 `job_runs.job = 'spotlight'`를 읽으므로 id를 먼저 연다. `JOB_META`·`RUNNERS`·`SUMMARY_RULES`의 `Record` 누락으로 tsc가 Step 7까지 빨갛다 — 커밋은 Step 9 한 번이다):

```ts
/** 현행 잡 14개(스펙 §2 표 순서 — LLM 7 → 수확 7 · judge는 2026-09-24 은퇴 · spotlight는 홈 스포트라이트 후보 회차, 2026-10-02).
 *  화면 순서는 registry-meta의 JOB_ORDER가 따로 정한다. */
export const JOB_IDS = [
  "note", "suggest", "enrich", "verify.benchmark", "verify.author", "verify.institution",
  "curate", "cwc", "github", "conferences", "s2", "authors", "rebuild", "spotlight",
] as const;
```

`src/spotlight/run.ts`:

```ts
/**
 * 잡 spotlight 한 회차(홈 스포트라이트 스펙 §2 "잡 spotlight") — collect → filter → score → store.
 *
 *   collect  종류별 수집기(collectors/index.ts COLLECTORS). 수집기 하나가 던지면 **그 수집기만** 건너뛰고 이름을 남긴다 —
 *            그 수집기의 kinds는 이번 회차에 판정하지 않았으므로 만료 범위에서도 뺀다(curate 임베딩 격리와 같은 규율:
 *            한 갈래의 고장이 다른 갈래 카드를 지우지도, 자기 카드를 거짓 만료시키지도 않는다).
 *   filter   신선도가 만료 문턱(EXPIRE_FRESHNESS) 아래인 일을 먼저 떨군다(스펙 §3 "반감기의 5.6배면 잡이 만료") →
 *            filters.ts(사람이 한 변경·목적지 없는 대상·키 중복).
 *   score    기본 점수(종류·크기·드묾·거리·확인 가치). 거리 재료(앵커 엔티티·방문·핀/나중에/메모·하이라이트)는 여기서 한 번 읽는다.
 *   store    upsert(노출 칸·dismissed는 store가 지킨다) → 이번에 안 나온 active 카드(성공한 수집기의 종류만)를 expired로.
 *
 * 멱등: 같은 원천이면 같은 키 집합이라 두 번 돌려도 행이 늘지 않는다(키 = 종류:대상:판별자 — 수집기 계약).
 * now는 주입이다 — 러너가 new Date()를 넘기고 테스트가 고정한다.
 */
import { and, desc, eq, gt, isNotNull, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  authorIdentityRevisions, entityRevisions, highlights, institutionAliasRevisions, jobRuns, methodRevisions, paperEvents, papers,
} from "@/db/schema";
import { COLLECTORS } from "@/spotlight/collectors";
import { buildCollectCtx, type CollectCtx, type Collector } from "@/spotlight/collectors/ctx";
import { filterDrafts } from "@/spotlight/filters";
import type { KindId } from "@/spotlight/kinds";
import { isExpired, scoreDrafts } from "@/spotlight/score";
import { expireMissing, upsertCards, visitKey } from "@/spotlight/store";
import type { CardDraft } from "@/spotlight/types";

export type SpotlightRunSummary = {
  collected: number; kept: number; inserted: number; updated: number; expired: number; failedCollectors: string[];
};

/** 새 행이 없어도 이만큼 지나면 다시 돈다 — 발견 갈래(서재 재료로 계산)·내 기록(방문·메모)은 원천 표 다섯 밖에서 바뀐다. */
export const SPOTLIGHT_STALE_MS = 24 * 60 * 60_000;

/** 거리 요인 재료(스펙 §3 "거리") — 회차당 한 번 읽고, 카드마다 연결 논문으로 판정한다. */
async function distanceSignals(db: Db, ctx: CollectCtx) {
  const anchorEntities = new Set(ctx.anchors.inputs.map((a) => `${a.kind}:${a.entityId}`));
  const flagged = new Set((await db.select({ id: papers.id }).from(papers)
    .where(or(isNotNull(papers.queueState), isNotNull(papers.whyNote)))).map((r) => r.id));
  const highlighted = new Set((await db.selectDistinct({ id: highlights.paperId }).from(highlights)).map((r) => r.id));
  return (d: CardDraft) => ({
    isAnchorEntity: (d.subjectKind === "method" || d.subjectKind === "task") && d.subjectId != null
      && anchorEntities.has(`${d.subjectKind}:${d.subjectId}`),
    visits: d.subjectId == null ? 0 : ctx.visits.get(visitKey(d.subjectKind, d.subjectId)) ?? 0,
    flaggedPaper: d.paperIds.some((p) => flagged.has(p)),
    hasHighlight: d.paperIds.some((p) => highlighted.has(p)),
  });
}

export async function runSpotlight(
  db: Db,
  deps: { now: Date; collectors?: Collector[]; onCollectorFailure?: (name: string, e: unknown) => void },
): Promise<SpotlightRunSummary> {
  const { now } = deps;
  const collectors = deps.collectors ?? COLLECTORS;
  const ctx = await buildCollectCtx(db, now);

  const drafts: CardDraft[] = [];
  const judged = new Set<KindId>(); // 이번 회차에 실제로 판정한 종류 — 만료 범위
  const failedCollectors: string[] = [];
  for (const c of collectors) {
    try {
      drafts.push(...(await c.collect(ctx)));
      for (const k of c.kinds) judged.add(k);
    } catch (e) {
      failedCollectors.push(c.name);
      deps.onCollectorFailure?.(c.name, e);
    }
  }

  const live = drafts.filter((d) => !isExpired(d.kind, d.occurredAt, now));
  const { kept } = filterDrafts(live);
  const scored = scoreDrafts(kept, await distanceSignals(db, ctx));
  const { inserted, updated } = await upsertCards(db, scored, now);
  const expired = await expireMissing(db, scored.map((d) => d.key), [...judged], now);
  return { collected: drafts.length, kept: kept.length, inserted, updated, expired, failedCollectors };
}

/**
 * 돌 일이 있나 — 성공 회차가 없다 ∨ 마지막 성공 회차 **시작** 뒤 원천 표(§3의 이력·소식 표 다섯)에 새 행이 있다 ∨
 * 그 시작에서 24시간이 지났다. 기준이 끝이 아니라 시작인 이유: 회차가 원천을 읽는 동안 들어온 행(created_at이 시작과 끝
 * 사이)을 끝 기준으로 재면 영영 놓친다. 셈은 표마다 `limit 1` 존재 질의라 싸다 — cheapBacklog 잡이라 데몬이 판정 조립마다
 * (30초 안전망마다) 부르고, 웹 잡 표도 행마다 부른다. 캐시하지 않는다(스펙 §2 "별도 신호 배선 없음").
 */
export async function spotlightHasWork(db: Db, now: Date): Promise<boolean> {
  const [last] = await db.select({ startedAt: jobRuns.startedAt }).from(jobRuns)
    .where(and(eq(jobRuns.job, "spotlight"), eq(jobRuns.status, "ok"), isNotNull(jobRuns.finishedAt))) // isOkRun과 같은 술어
    .orderBy(desc(jobRuns.startedAt))
    .limit(1);
  if (!last) return true;
  const since = last.startedAt;
  if (now.getTime() - since.getTime() >= SPOTLIGHT_STALE_MS) return true;
  const probes = await Promise.all([
    db.select({ id: methodRevisions.id }).from(methodRevisions).where(gt(methodRevisions.createdAt, since)).limit(1),
    db.select({ id: entityRevisions.id }).from(entityRevisions).where(gt(entityRevisions.createdAt, since)).limit(1),
    db.select({ id: authorIdentityRevisions.id }).from(authorIdentityRevisions).where(gt(authorIdentityRevisions.createdAt, since)).limit(1),
    db.select({ id: institutionAliasRevisions.id }).from(institutionAliasRevisions).where(gt(institutionAliasRevisions.createdAt, since)).limit(1),
    db.select({ id: paperEvents.id }).from(paperEvents).where(gt(paperEvents.createdAt, since)).limit(1),
  ]);
  return probes.some((rows) => rows.length > 0);
}
```

- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/spotlight/run.test.ts` · Expected: PASS(vitest는 타입을 보지 않는다 — tsc는 Step 8에서)

- [ ] **Step 5: 실패하는 테스트 작성(잡 배선)**

`tests/jobs/runners/spotlight.test.ts`:

```ts
/**
 * spotlight 잡 러너 — runSpotlight 한 회차가 곧 runRound. 회차의 의미는 tests/spotlight/run.test.ts가 지키므로
 * runSpotlight·spotlightHasWork를 목으로 바꾸고 배선만 본다: hasWork 0/1 · 요약 → 카운터(failedCollectors는 수) ·
 * unitCount 1(링에 회차 수) · 수집기 일부 실패 = ok + lastError · 전부 실패 = failed · 예외 = failed.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { runSpotlight, spotlightHasWork, type SpotlightRunSummary } from "@/spotlight/run";
import { COLLECTORS } from "@/spotlight/collectors";
import { spotlightRunners } from "@/jobs/runners/spotlight";
import { mkCtx } from "./ctx-fixture";

vi.mock("@/spotlight/run", async (orig) => ({
  ...(await orig<typeof import("@/spotlight/run")>()),
  runSpotlight: vi.fn(),
  spotlightHasWork: vi.fn(),
}));

const dummyDb = {};
beforeEach(() => { vi.clearAllMocks(); });

const summary = (over: Partial<SpotlightRunSummary> = {}): SpotlightRunSummary => ({
  collected: 12, kept: 10, inserted: 3, updated: 7, expired: 2, failedCollectors: [], ...over,
});

describe("spotlight 잡", () => {
  it("hasWork — 원천 판정 참이면 1, 거짓이면 0", async () => {
    vi.mocked(spotlightHasWork).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect(await spotlightRunners.hasWork(mkCtx(dummyDb, "spotlight"))).toBe(1);
    expect(await spotlightRunners.hasWork(mkCtx(dummyDb, "spotlight"))).toBe(0);
  });

  it("runRound = runSpotlight 한 회차 — counters·unitCount 1·완료 로그", async () => {
    vi.mocked(runSpotlight).mockResolvedValue(summary());
    const ctx = mkCtx(dummyDb, "spotlight");
    const r = await spotlightRunners.runRound!(ctx);
    expect(r).toEqual({
      status: "ok", unitCount: 1,
      counters: { collected: 12, kept: 10, inserted: 3, updated: 7, expired: 2, failedCollectors: 0 },
    });
    expect(vi.mocked(runSpotlight).mock.calls[0][0]).toBe(dummyDb);
    expect(ctx.logs.some((l) => l.includes("스포트라이트"))).toBe(true);
  });

  it("수집기 일부 실패 = ok(격리) + lastError(이름) · 실패마다 로그 한 줄", async () => {
    vi.mocked(runSpotlight).mockImplementation(async (_db, deps) => {
      deps.onCollectorFailure?.("paper_events", new Error("boom"));
      return summary({ failedCollectors: ["paper_events"] });
    });
    const ctx = mkCtx(dummyDb, "spotlight");
    const r = await spotlightRunners.runRound!(ctx);
    expect(r).toMatchObject({ status: "ok", unitCount: 1, counters: { failedCollectors: 1 }, lastError: "수집기 실패 — paper_events" });
    expect(r.error).toBeUndefined();
    expect(ctx.logs.some((l) => l.includes("paper_events") && l.includes("boom"))).toBe(true);
  });

  it("수집기 전부 실패 = failed(백오프 대상)", async () => {
    vi.mocked(runSpotlight).mockResolvedValue(summary({ collected: 0, kept: 0, inserted: 0, updated: 0, expired: 0, failedCollectors: COLLECTORS.map((c) => c.name) }));
    const r = await spotlightRunners.runRound!(mkCtx(dummyDb, "spotlight"));
    expect(r).toMatchObject({ status: "failed", unitCount: 0 });
    expect(r.error).toMatch(/^수집기 전부 실패 — /);
  });

  it("회차가 던지면 failed + 사유(러너는 던지지 않는다)", async () => {
    vi.mocked(runSpotlight).mockRejectedValue(new Error("db down"));
    const r = await spotlightRunners.runRound!(mkCtx(dummyDb, "spotlight"));
    expect(r).toEqual({ status: "failed", unitCount: 0, counters: {}, error: "db down" });
  });
});
```

`tests/jobs/ids.test.ts` — 20-26줄:

```ts
  it("JOB_IDS 14개 — 계약 순서 그대로, 중복 없음(구 judge는 2026-09-24 은퇴 → LEGACY · spotlight는 2026-10-02 추가)", () => {
    expect([...JOB_IDS]).toEqual([
      "note", "suggest", "enrich", "verify.benchmark", "verify.author", "verify.institution",
      "curate", "cwc", "github", "conferences", "s2", "authors", "rebuild", "spotlight",
    ]);
    expect(new Set(JOB_IDS).size).toBe(JOB_IDS.length);
  });
```

`tests/jobs/registry-meta.test.ts` — 네 표에 한 칸씩:

```ts
  it("그룹·모드 표(스펙 §2)", () => {
    expect(Object.fromEntries(JOB_IDS.map((id) => [id, `${JOB_META[id].group}·${JOB_META[id].mode}`]))).toEqual({
      note: "llm·immediate", suggest: "llm·immediate", enrich: "llm·batch",
      "verify.benchmark": "llm·batch", "verify.author": "llm·batch", "verify.institution": "llm·batch",
      curate: "llm·periodic",
      cwc: "harvest·periodic", github: "harvest·periodic", conferences: "harvest·periodic",
      s2: "harvest·periodic", authors: "harvest·periodic", rebuild: "harvest·periodic",
      // 홈 스포트라이트 — 주기가 아니라 일감(원천 새 행 ∨ 24시간)이 도는 때를 정한다(periodicDue는 일 단위라 ≤30초 반응을 못 한다)
      spotlight: "harvest·batch",
    });
  });
```

```ts
      authors: { enabled: true, intervalDays: 7 }, rebuild: { enabled: true, intervalDays: 7 },
      spotlight: { enabled: true, perHour: 12 },
    });
```

```ts
  it("cheapBacklog(판정 R40) — 웹 표 backlog 계산 대상(즉시·검증 잡 + 존재 질의뿐인 spotlight)만 true, 나머지는 T7이 '—'로 그린다", () => {
    expect(Object.fromEntries(JOB_IDS.map((id) => [id, JOB_META[id].cheapBacklog]))).toEqual({
      note: true, suggest: true, enrich: false,
      "verify.benchmark": true, "verify.author": true, "verify.institution": true,
      curate: false,
      cwc: false, github: false, conferences: false, s2: false, authors: false, rebuild: false,
      spotlight: true,
    });
  });
```

```ts
      cwc: "회차", github: "회차", conferences: "회차", s2: "회차", authors: "회차", rebuild: "회차",
      spotlight: "회차",
    });
```

`tests/jobs/registry.test.ts` — 머리주석 ①②⑤ 줄과 세 it:

```ts
 *   ① 14 id 전수 = JOB_IDS(구 judge는 2026-09-24 은퇴), 메타는 JOB_META 그대로(레지스트리가 메타를 바꾸지 않는다)
 *   ② 실행 입구 짝: runRound가 있으면 회차(주기 잡 — 수확 6·curate — 와 일감 회차 잡 spotlight), 없으면 runOne(즉시·배치) — 데몬 디스패치 규칙
 *   ③ VERIFIER_FACTORIES 이름 ↔ verify.* 잡 1:1(검증기를 꽂고 잡을 빠뜨리면 빨강)
 *   ④ 수확 6잡은 HARVEST_RUNNERS를, spotlight는 spotlightRunners를 그대로 싣는다
 *   ⑤ cheapBacklog 잡(웹 상태 표가 렌더마다 hasWork를 부르는 잡) = note·suggest·verify.*·spotlight — spotlight만 회차 잡이고
 *      그 hasWork는 존재 질의 여섯 줄이다. 비싼 hasWork(enrich 전수 스캔·authors 6표 로드)를 가진 잡이 여기 끼면 빨강.
```

```ts
  it("② runRound가 있으면 회차(periodic · 일감 회차 잡 spotlight), 없으면 runOne(immediate·batch) — 둘 다 있거나 둘 다 없는 잡은 없다", () => {
    for (const id of JOB_IDS) {
      const def = JOB_REGISTRY[id];
      // spotlight는 batch 모드의 회차 잡이다 — 도는 때를 주기가 아니라 일감(hasWork)이 정하고, 한 번 돌면 전 종류를 다시 계산한다.
      const round = def.mode === "periodic" || id === "spotlight";
      expect(typeof def.runRound, id).toBe(round ? "function" : "undefined");
      expect(typeof def.runOne, id).toBe(round ? "undefined" : "function");
    }
  });
```

```ts
  it("④ 수확 6잡은 HARVEST_RUNNERS를, spotlight는 spotlightRunners를 그대로 싣는다", () => {
    const harvest = JOB_IDS.filter((id) => JOB_META[id].group === "harvest" && id !== "spotlight");
    expect([...harvest].sort()).toEqual(Object.keys(HARVEST_RUNNERS).sort());
    for (const id of harvest) {
      const runners = HARVEST_RUNNERS[id as keyof typeof HARVEST_RUNNERS];
      expect(JOB_REGISTRY[id].runRound).toBe(runners.runRound);
      expect(JOB_REGISTRY[id].hasWork).toBe(runners.hasWork);
    }
    expect(JOB_REGISTRY.spotlight.runRound).toBe(spotlightRunners.runRound);
    expect(JOB_REGISTRY.spotlight.hasWork).toBe(spotlightRunners.hasWork);
  });

  it("⑤ cheapBacklog = note·suggest·verify.*·spotlight(R40)", () => {
    const cheap = JOB_IDS.filter((id) => JOB_REGISTRY[id].cheapBacklog);
    expect([...cheap].sort()).toEqual(
      ["note", "suggest", "verify.benchmark", "verify.author", "verify.institution", "spotlight"].sort(),
    );
  });
```
(import에 `import { spotlightRunners } from "@/jobs/runners/spotlight";`를 더한다.)

`tests/jobs/summary.test.ts` — `describe("summarizeRun — 잡별 라벨 표", …)` 안에 it 하나(import에 `import type { SpotlightRunSummary } from "@/spotlight/run";`):

```ts
  it("spotlight: 단위 머리(회차) + 후보·새 카드·갱신·만료·수집기 실패 — 격리한 실패의 이름은 '마지막 실패:'", () => {
    const counters = { collected: 12, kept: 10, inserted: 3, updated: 7, expired: 2, failedCollectors: 0 };
    expect(summarizeRun("spotlight", counters, 1))
      .toBe(`${lead("spotlight", 1)} · 후보 12 · 새 카드 3 · 갱신 7 · 만료 2`);
    expect(summarizeRun("spotlight", { ...counters, failedCollectors: 1, lastError: "수집기 실패 — paper_events" }, 1))
      .toBe(`${lead("spotlight", 1)} · 후보 12 · 새 카드 3 · 갱신 7 · 만료 2 · 수집기 실패 1 · 마지막 실패: 수집기 실패 — paper_events`);
    // 표 키는 생산자 타입(SpotlightRunSummary)에 묶인다 — failedCollectors는 배열이어도 길이로 센다(과거 행 대비)
    const asProduced: SpotlightRunSummary = { collected: 1, kept: 1, inserted: 1, updated: 0, expired: 0, failedCollectors: ["a", "b"] };
    expect(summarizeRun("spotlight", asProduced, 1)).toBe(`${lead("spotlight", 1)} · 후보 1 · 새 카드 1 · 수집기 실패 2`);
  });
```

- [ ] **Step 6: 실패 확인** — Run: `npx vitest run tests/jobs/runners/spotlight.test.ts tests/jobs/ids.test.ts tests/jobs/registry-meta.test.ts tests/jobs/registry.test.ts tests/jobs/summary.test.ts` · Expected: FAIL(`@/jobs/runners/spotlight` 없음 · JOB_META·레지스트리·요약 표에 spotlight 없음)

- [ ] **Step 7: 구현(잡 배선)**

`src/jobs/runners/spotlight.ts`:

```ts
/**
 * spotlight 잡 러너(홈 스포트라이트 스펙 §2 "잡 spotlight") — runSpotlight 한 회차 = runRound. LLM·외부 호출 0.
 *
 * 왜 batch 모드의 회차 잡인가: 도는 때는 주기가 아니라 일감이 정한다 — hasWork(원천 새 행 ∨ 성공 없음 ∨ 24시간)가 참이면
 * 다음 판정(≤30초)에 돈다(periodicDue는 일 단위라 그 반응을 못 한다). 한 번 돌면 전 종류를 다시 계산하는 것이 회차의 뜻이라
 * runRound다. unitCount 1 = 링(perHour)에 회차 하나.
 *
 * 실패 규율(curate 임베딩 격리 · 수확 러너의 "결정적 실패는 counters로만"과 같은 결): 수집기 일부 실패는 **ok**로 닫는다 —
 * 그 수집기의 종류는 회차가 이미 건너뛰고 만료에서도 뺐다. 이름은 lastError(이력 "마지막 실패:")·건마다 로그. partial로 닫으면
 * ok가 아니라 hasWork가 계속 참인 채 같은 고장을 1시간마다 다시 두드린다. 수집기가 **전부** 실패하면 failed(백오프).
 */
import { COLLECTORS } from "@/spotlight/collectors";
import { runSpotlight, spotlightHasWork, type SpotlightRunSummary } from "@/spotlight/run";
import { formatRunError } from "@/ops/job-runs";
import type { JobRunners } from "./types";

/** 요약 → 카운터(전부 숫자 — runners/types.ts 계약). 키는 SpotlightRunSummary 그대로(이력 요약 표 summary.ts가 그 keyof에 묶인다). */
export function spotlightCounters(s: SpotlightRunSummary): Record<string, number> {
  return {
    collected: s.collected, kept: s.kept, inserted: s.inserted, updated: s.updated, expired: s.expired,
    failedCollectors: s.failedCollectors.length,
  };
}

export const spotlightRunners: JobRunners = {
  hasWork: async ({ db }) => ((await spotlightHasWork(db, new Date())) ? 1 : 0),

  async runRound(ctx) {
    try {
      const s = await runSpotlight(ctx.db, {
        now: new Date(),
        onCollectorFailure: (name, e) => ctx.log(`스포트라이트 수집기 건너뜀 — ${name}: ${formatRunError(e)}`),
      });
      const counters = spotlightCounters(s);
      const names = s.failedCollectors.join(", ");
      if (s.failedCollectors.length > 0 && s.failedCollectors.length >= COLLECTORS.length) {
        ctx.log(`실패 스포트라이트: 수집기 전부 실패 — ${names}`);
        return { status: "failed", unitCount: 0, counters, error: `수집기 전부 실패 — ${names}` };
      }
      ctx.log(`스포트라이트 완료 — 후보 ${s.collected}·카드 ${s.kept}·새 ${s.inserted}·갱신 ${s.updated}·만료 ${s.expired}`
        + (names ? `·건너뜀 ${names}` : ""));
      return { status: "ok", unitCount: 1, counters, ...(names ? { lastError: `수집기 실패 — ${names}` } : {}) };
    } catch (e) {
      const error = formatRunError(e);
      ctx.log(`실패 스포트라이트: ${error}`);
      return { status: "failed", unitCount: 0, counters: {}, error };
    }
  },
};
```

`src/jobs/registry-meta.ts`:
- 31-34줄 `cheapBacklog` 도크를 이렇게 바꾼다:

```ts
  /** 웹 표의 backlog 칸이 이 잡의 `hasWork(webCtx)`를 불러도 될 만큼 싼가(판정 R40). 즉시·검증 잡과 spotlight(존재 질의
   *  여섯 줄)만 true — 나머지(enrich·curate·수확)는 전수 스캔·외부 호출이 껴 있어 화면 요청마다 돌리면 비싸다.
   *  false인 잡은 T7이 backlog 칸을 "—"로 그린다. true인 잡은 데몬도 판정마다 캐시 없이 다시 센다(state.ts). */
  cheapBacklog: boolean;
```

- `rebuild` 항목(165-173줄) 뒤, `JOB_META` 닫는 `};` 앞에 더한다:

```ts
  // 출처: src/spotlight/run.ts 머리주석(collect → filter → score → store · 수집기 격리) · spotlightHasWork(원천 다섯 · 24시간) ·
  //       src/jobs/runners/spotlight.ts(batch 모드의 회차 잡 — 일감이 도는 때를 정한다)
  spotlight: {
    id: "spotlight", group: "harvest", mode: "batch", label: "스포트라이트", unit: "회차",
    describe: {
      what: "개념 원장·절 이력·저자와 기관 원장·변경 소식과 서재 재료에서 홈 스포트라이트 후보 카드를 종류별 수집기로 다시 모아, 거르고 기본 점수를 매겨 카드 표에 넣고 이번에 안 나온 카드는 닫는다. LLM·외부 호출은 없다.",
      when: "마지막 성공 회차가 시작된 뒤 원천 표에 새 행이 생겼거나 24시간이 지났을 때, 조용한 시간과 무관하게 시간당 상한까지.",
      why: "홈은 요청마다 무거운 계산을 하지 않고 카드 표만 읽는다. 큐레이션·수확이 끝나면 다음 판정에 바로 돌아 새 소식이 하루를 기다리지 않고, 수집기 하나가 실패해도 그 종류만 건너뛴다.",
    },
    defaults: { enabled: true, perHour: 12 }, usesProvider: false, usesWindow: false, cheapBacklog: true,
  },
```

- `JOB_ORDER`(177-180줄):

```ts
/** 화면 표 순서 — LLM 그룹(호출 흐름 순) → 수확 그룹(구 주간 스텝 순 → 그 산출을 읽는 spotlight). 판정 동률 타이브레이크(T3)도 이 순서. */
export const JOB_ORDER: readonly JobId[] = [
  "note", "suggest", "enrich", "verify.benchmark", "verify.author", "verify.institution", "curate",
  "cwc", "github", "conferences", "s2", "authors", "rebuild", "spotlight",
];
```

`src/jobs/registry.ts` — import 한 줄과 `RUNNERS` 끝:

```ts
import { spotlightRunners } from "./runners/spotlight";
```

```ts
  curate: curateRunners,
  ...HARVEST_RUNNERS,
  spotlight: spotlightRunners,
};
```

`src/jobs/summary.ts`:
- import 블록 끝에 `import type { SpotlightRunSummary } from "@/spotlight/run";`(타입만 — 이 모듈의 순수성 유지).
- `AUTHORS` 표(100줄) 뒤에:

```ts
/** spotlight 회차(홈 스포트라이트 — runners/spotlight.ts counters). kept는 싣지 않는다(후보 − 거름이라 새 카드·갱신이 이미 말한다).
 *  failedCollectors는 counters에서 수(숫자)지만 키를 생산자 타입에 묶는다 — countOf가 배열이 와도 길이로 센다. */
const SPOTLIGHT: Vocab<SpotlightRunSummary> = [
  ["collected", "후보"], ["inserted", "새 카드"], ["updated", "갱신"], ["expired", "만료"], ["failedCollectors", "수집기 실패"],
];
```

- 143줄 주석과 `SUMMARY_RULES`:

```ts
/** job_runs.job 어휘 전부의 요약 규칙(현행 14 + 구 4 — Record라 하나라도 빠지면 tsc 빨강). */
```

```ts
  rebuild: { counters: REBUILD },
  spotlight: { counters: SPOTLIGHT },
  ...LEGACY_RULES,
```

주석의 잡 수(문구만):
- `scripts/note-run.ts:3` → ` * 잡 레지스트리(src/jobs/registry.ts)의 14잡(LLM 7 + 수확 7 — judge는 2026-09-24 은퇴 · spotlight 2026-10-02)을 라운드로빈으로 한 단위씩 돌린다.`
- `src/jobs/view.ts:405` → `  // 잡 14개(judge 은퇴 · spotlight 추가)를 순서대로 — 행마다 인덱스 질의 2개(+ 싼 잡은 hasWork 1개). 병렬로 풀지 않는 것은 웹 풀(max 8)을`
- `src/app/status/jobs/page.tsx:17` → `// 잡 관리(실행 구조 리뉴얼 §6) — 데몬이 돌리는 잡 14개(LLM 7 + 수확 7 · spotlight 포함)를 한 페이지에서 본다·켠다·당긴다.`

- [ ] **Step 8: 통과 확인** — Run(한 번에 대여섯 파일씩, 동시에 두 vitest 금지):
  - `npx vitest run tests/jobs/runners/spotlight.test.ts tests/jobs/ids.test.ts tests/jobs/registry-meta.test.ts tests/jobs/registry.test.ts tests/jobs/summary.test.ts`
  - `npx vitest run tests/spotlight/run.test.ts tests/jobs/view.test.ts tests/jobs/state.test.ts tests/jobs/policy.test.ts`
  - `npx vitest run tests/jobs/scheduler.test.ts tests/jobs/loop.test.ts tests/jobs/loop-db.test.ts tests/api/jobs-routes.test.ts tests/db/job-runner-schema.test.ts`
  - `npx vitest run tests/home/jobs-labels.test.ts tests/home/jobs-table-render.test.tsx tests/home/jobs-form-contract.test.ts tests/home/jobs-history-render.test.tsx`
  - `npx tsc --noEmit`
  · Expected: 전부 PASS(위 기존 잡 테스트는 JOB_IDS·JOB_ORDER를 돌며 일반화돼 있어 spotlight가 저절로 들어간다 — `view.test` "빈 DB"는 batch 잡의 next가 `{ backlog: 0 }`이고, `jobs-routes`의 "레지스트리 hasWork 기본 경로 스모크"는 실제 `spotlightHasWork`가 PGlite 위에서 돈다) · tsc 0 오류

- [ ] **Step 9: 커밋**

```bash
printf '%s\n' \
  'feat(jobs): 14번째 잡 spotlight — 홈 스포트라이트 후보 회차' \
  '' \
  '한 회차 = 수집기 16종 → 만료 문턱·filters → 기본 점수 → upsert → 이번에 안 나온 active 카드 만료.' \
  '수집기 하나가 던지면 그 수집기만 건너뛰고(그 종류는 만료 범위에서도 뺀다) ok + 마지막 실패로 남긴다 — 전부면 failed.' \
  'hasWork = 성공 회차 없음 ∨ 마지막 성공 회차 시작 뒤 원천 표 다섯(개념·절·저자·기관 원장·변경 소식)에 새 행 ∨ 24시간.' \
  '도는 때를 주기가 아니라 일감이 정해 batch 모드의 회차 잡(시간당 12)으로 둔다 — 큐레이션·수확 뒤 다음 판정에 돈다.' \
  '수확 그룹·공급자/창 미사용·cheapBacklog(존재 질의뿐). 요약 표: 후보·새 카드·갱신·만료·수집기 실패.' \
  '' \
  'Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>' \
  > .superpowers/sdd/plan-home-spotlight/cm-T7.txt
git add src/spotlight/run.ts src/jobs/runners/spotlight.ts src/jobs/ids.ts src/jobs/registry-meta.ts src/jobs/registry.ts \
  src/jobs/summary.ts scripts/note-run.ts src/jobs/view.ts src/app/status/jobs/page.tsx \
  tests/spotlight/run.test.ts tests/jobs/runners/spotlight.test.ts tests/jobs/ids.test.ts tests/jobs/registry-meta.test.ts \
  tests/jobs/registry.test.ts tests/jobs/summary.test.ts
git commit -F .superpowers/sdd/plan-home-spotlight/cm-T7.txt
```

---

---

### Task 8: load · API · `/spotlight` 페이지

스펙 §2(load)·§4(덱·목록)·§5 요소 11(목록 행)·§7(`/spotlight`·API)을 옮긴다. 묶음 1의 마지막 태스크다. 앞 태스크들이 만든 카드·조절·방문을 **요청 시점에** 읽어 화면형(`CardView`)으로 바꾸는 로더, 클라이언트가 기록을 남기는 API 다섯, 점수 내역을 사람이 보는 `/spotlight` 페이지를 만든다. 홈은 아직 바꾸지 않는다(Task 11·12).

**Files:**
- Create: `src/spotlight/load.ts`
- Create: `src/app/api/spotlight/shared.ts`(본문 검증·404 본문 한 벌 — 라우트 파일은 Next가 허용한 export만 가질 수 있어 따로 둔다)
- Create: `src/app/api/spotlight/deck/route.ts` · `src/app/api/spotlight/seen/route.ts` · `src/app/api/spotlight/click/route.ts` · `src/app/api/spotlight/feedback/route.ts` · `src/app/api/spotlight/reset/route.ts`
- Create: `src/app/spotlight/page.tsx` · `src/app/spotlight/spotlight-table.tsx`
- Modify: `src/app/home/home-scale.ts`(`LIST_ROW_H = 48` · `LIST_TIME_W = 56` 추가 — **Task 11과 겹침**, 이 태스크가 먼저 넣는다)
- Modify: `src/app/format-time.ts`(`fmtRecent` 추가 — 7일 이내 상대·넘으면 날짜·title용 절대. Task 11 목록·카드도 쓴다)
- Modify: `src/anchors/load.ts`(`MISSING_NAME`에 `export`만 붙인다)
- Modify: `src/app/terms.ts`(`spotlight`·`pending` 두 키) · `src/app/nav-back.ts`(`/spotlight` 허용·라벨) · `src/app/api/palette/route.ts`(⌘K 페이지 항목)
- Test: `tests/spotlight/load.test.ts` · `tests/api/spotlight-routes.test.ts` · `tests/home/spotlight-page-structure.test.tsx` · `tests/home/home-scale.test.ts`(상수 2개 핀 추가) · `tests/home/format-time.test.ts`(`fmtRecent` 추가) · `tests/api/palette-route.test.ts`(⌘K 항목 1건 추가)

**Interfaces:**
- Consumes:
  - `@/spotlight/kinds`(Task 1): `KIND_IDS` · `KIND_META: Record<KindId, KindMeta>`(`label`·`auto`·`family`·`base`) · `FAMILY_GLYPH` · `isKindId` · `SUBJECT_KINDS` · 타입 `KindId`·`SubjectKind`
  - `@/spotlight/types`(Task 1): `Card` · `ScoredCard` · `ScoredDraft` · `CardView` · `CardFactors` · `LiveFactors` · `PayloadOf`
  - `@/spotlight/store`(Task 1): `listCards(db, opts?)` · `getCard(db, id)` · `markSeen(db, ids, now)` · `markClicked(db, id, now)` · `setCardStatus(db, id, status)` · `loadPrefs(db)` · `bumpPref(db, kind, action)` · `clearPref(db, kind)` · `loadVisits(db)` · `visitKey(kind, id)` · `bumpVisit(db, kind, id, now)` · `resetRecords(db)` · `upsertCards(db, drafts, now)`(테스트 시드)
  - `@/spotlight/score`(Task 2): `scoreLive(cards, { now, prefs, visits })`
  - `@/spotlight/text`(Task 2): `cardText(card)` · `cardChars(t)`
  - `@/spotlight/select`(Task 3): `buildDeck(cards, rng, max?)` · `buildFeed(cards, max?)` · `dwellMs(chars)` · `DECK_MAX`
- Produces:
  - `src/spotlight/load.ts`(골격 그대로):
    ```ts
    export async function loadScoredCards(db: Db, now: Date): Promise<ScoredCard[]>;
    export async function toCardViews(db: Db, cards: ScoredCard[], visits: Map<string, number>): Promise<CardView[]>; // 입력 순서·길이 그대로
    export async function loadDeck(db: Db, now: Date, rng: () => number): Promise<CardView[]>;
    export async function loadFeed(db: Db, now: Date): Promise<CardView[]>;
    export async function loadHomeSpotlight(db: Db, now: Date, rng: () => number): Promise<{ deck: CardView[]; feed: CardView[] }>;
    ```
  - API 응답 형상(Task 11 클라이언트가 기댄다):
    - `GET /api/spotlight/deck` → 200 `{ cards: CardView[] }`
    - `POST /api/spotlight/seen { cardIds: string[] }`(uuid 1~50개) → 200 `{ updated: number }`(없는 카드는 세지 않는다 — 404 아님)
    - `POST /api/spotlight/click { cardId }` → 200 `{ ok: true }` · 404 `{ error: "not_found", message: "카드 없음" }`
    - `POST /api/spotlight/feedback { cardId, action: "less"|"more"|"dismiss"|"restore" }` → less·more 200 `{ ok: true, multiplier }` · dismiss·restore 200 `{ ok: true, status }` · 404 같은 본문
    - `POST /api/spotlight/reset {}` → 전부 초기화 · `{ kind }` → 그 종류의 조절만 되돌림(`clearPref`) → 200 `{ ok: true }`
    - 본문 형식 오류는 전부 400 `{ error: 문장 }`
  - `src/app/home/home-scale.ts`: `LIST_ROW_H = 48` · `LIST_TIME_W = 56`
  - `src/app/format-time.ts`: `fmtRecent(d: Date, now: number): { text: string; abs: string }` · `RECENT_REL_MS = 7 * 86_400_000`
  - `src/anchors/load.ts`: `export const MISSING_NAME`
  - `src/app/terms.ts`: `TERM.spotlight = { en: "Spotlight", ko: "서재 소식" }` · `TERM.pending = { en: "Pending", ko: "판단 대기" }`(Task 11·12의 블록 제목이 `tKo("pending")`을 쓴다)
  - `/spotlight` 행 DOM id = 카드 id(uuid) — 홈 카드 `⋯` 메뉴 "왜 이 카드인가"는 `/spotlight#<카드 id>`로 링크한다(그 행이 펼쳐진다).
  - `src/app/spotlight/spotlight-table.tsx`: `SpotlightTable` · `factorLine` · `fmtFactor` · 타입 `SpotlightRow`·`PrefRow`·`HiddenRow`

**배경(구현자가 모르는 것):**
- 경로 id가 아니라 **본문 인자**다. `src/lib/uuid.ts:13 isUuid(v: unknown): v is string`로 거르고 형식 오류는 400이다(같은 파일 머리 주석의 규칙: 경로 id 형식 오류 = 404, 본문 인자 형식 오류 = 400). 형식이 틀린 id를 DB에 넘기면 Postgres uuid 캐스트가 던져 500이 된다.
- 404 본문 계약: `src/app/api-error-text.ts:9 API_ERROR_TEXT = { not_found: "대상을 찾지 못했습니다" }` — `{ error: "not_found", message }`이면 화면 문구는 message다(lineage 라우트의 `{ error: "not_found", message: "논문 없음" }`과 같은 형상).
- 라우트 관례: `export const dynamic = "force-dynamic"`(tests/api/force-dynamic.test.ts가 모든 route.ts를 스캔한다) · 본문은 `await req.json().catch(() => null)` · 모르는 키는 400(`src/app/api/jobs/resume/logic.ts`의 "알 수 없는 필드" 규약) · route.ts에는 Next가 허용한 export(`GET`·`POST`·`dynamic` …)만 둔다 — 검증기는 `shared.ts`(`src/app/api/jobs/shared.ts` 관례).
- 라우트 테스트 관례(`tests/api/jobs-routes.test.ts:17-21`): `vi.hoisted`로 `createTestDb()`를 만들고 `vi.mock("@/db/client", async () => ({ db: await dbPromise }))`로 싱글턴을 바꿔 끼운다. 파일 하나 = DB 하나라 `it`끼리 상태를 나눈다(순서 의존을 문서로 적는다).
- 앵커: `src/anchors/store.ts:23 listAnchors(db): Promise<AnchorRow[]>`(position asc). `AnchorRow = { id, kind: "method"|"task", entityId, position, defVector, defModel, createdAt }`(`src/db/schema.ts:951`). 이름은 행에 없고 엔티티(개념은 **active만** — `methods.status`, 태스크는 `tasks`)에서 읽는다. 대상이 없거나 비활성이면 `src/anchors/load.ts:51 MISSING_NAME`("(삭제된 개념)"·"(삭제된 태스크)") — 범례와 같은 말이어야 하므로 그 상수를 export해 쓴다. 색은 `src/anchors/palette.ts hueForPosition(position)`, 잔여는 `RESIDUAL_ANCHOR = { key: "residual", name: "잔여", hue: RESIDUAL_HUE }`.
  - `loadPaperAnchors`(embeddings 전량 읽기)는 부르지 않는다 — 카드에는 앵커 키가 이미 저장돼 있고 필요한 것은 이름·색뿐이다(≤6행).
- 앵커 픽스처: `tests/helpers/anchors.ts seedTaskAnchor(db, { slug, name?, paperIds })`·`seedMethodAnchor(...)` → `{ taskId|methodId, anchorId }`(position = 삽입 순서).
- 목록 행 모양(스펙 §5 요소 11): 48px 두 줄 · 윗줄 대상(안 가 본 것 `--text` 600 / 가 본 것 `--muted` 400) + 오른쪽 끝 시각(폭 56 고정) · 아랫줄 종류 낱말 + 변화 값 · 왼쪽 3px 앵커 막대(0.6). 프로토타입(`git show prototype/home-spotlight:src/app/home/prototype/proto-feed.tsx`)의 `whenLabel`이 "7일 이내 상대, 넘으면 날짜, title에 절대"를 했다 — 그 규칙을 `format-time.ts`에 `fmtRecent`로 한 벌 둔다(Task 11 목록이 다시 쓴다). 글자 크기는 `home-scale.ts FS[0]`(13)·`FS_BADGE`(11)·`FS[1]`(17)만 쓴다.
- 홈 치수 상수는 `src/app/home/home-scale.ts` 표에만(Global Constraints). 이 태스크는 `/spotlight` 표가 홈 목록과 같은 모양이어야 해서 `LIST_ROW_H`·`LIST_TIME_W`를 **먼저** 넣는다. Task 11은 이 둘을 다시 넣지 않고 쓴다.
- ⌘K 페이지 항목은 `src/app/api/palette/route.ts:161-185` `pages` 배열(라벨 = `t(key)`, 한국어는 keywords로). 테스트는 `tests/api/palette-route.test.ts:108-112`의 `items()` 헬퍼로 `page:/anchors`를 찾는 것과 같은 모양.
- `nav-back.ts`: `ALLOWED_PREFIXES`(15-31행)에 없는 경로는 `withFrom`이 조용히 버린다. `backLabel`의 `KEY` 표(66-83행)에 없으면 "← Back"이 된다.
- `terms.ts`: `TERM`(13-46행). 용어 테스트(`tests/home/terms.test.ts`)는 모든 키의 en·ko가 비어 있지 않은지, 그리고 `src/app`의 화면 코드에 옛 문구(`분야`·`게재처`·`허브 열기` 등)가 없는지 본다 — 새 문구에 그 낱말을 쓰지 않는다.
- 확인 UI 관례: `window.confirm("…할까요? …")` 1회(`src/app/institutions/alias-table.tsx:62`·`src/app/authors/author-identity-controls.tsx:59`). 실패는 throw가 아니라 인라인 문구, 성공은 `router.refresh()`.
- 클라 번들 규율: `"use client"` 파일의 값 import는 순수 모듈뿐(구조 테스트 `valueImports` — `tests/home/concept-proposals-structure.test.tsx:23-34`와 같은 함수).
- 홈 카드 ⋯ 메뉴 "왜 이 카드인가"(스펙 §5 끝)가 `/spotlight#<카드 id>`로 온다 — 행의 DOM id를 카드 id로 두고, 마운트 때 해시와 같은 행을 펼친다.

- [ ] **Step 1: 홈 치수 상수 2개 · `fmtRecent` — 실패하는 테스트 작성**

`tests/home/home-scale.test.ts` — import 줄에 `LIST_ROW_H, LIST_TIME_W`를 더하고, `describe("home-scale — §2 비율 표", …)` 안 맨 끝(마지막 `it` 뒤)에 추가:

```ts
  it("목록 행(스포트라이트 스펙 §5 요소 11) — 48px 두 줄 · 시각 칸 56 고정(정렬 = 훑기)", () => {
    expect(LIST_ROW_H).toBe(48);
    expect(LIST_TIME_W).toBe(56);
    // 두 줄이 본문 13px 행간으로 들어가고(13 × 1.4 × 2 ≈ 36 < 48) 8pt 그리드 위에 선다.
    expect(LIST_ROW_H % 4).toBe(0);
    expect(LIST_TIME_W % 4).toBe(0);
  });
```

`tests/home/format-time.test.ts` — import에 `fmtRecent, RECENT_REL_MS`를 더하고 파일 끝에 추가:

```ts
// 카드·목록 시각(스포트라이트 스펙 §5 요소 5·11) — 7일 이내 상대, 넘으면 날짜, title에는 절대 시각.
describe("fmtRecent — 최근이면 상대, 아니면 날짜", () => {
  const now = Date.parse("2026-10-02T12:00:00Z");
  it("7일 이내(경계 포함)는 fmtWhen과 같은 상대 낱말", () => {
    expect(RECENT_REL_MS).toBe(7 * 86_400_000);
    const d = new Date(now - 2 * 86_400_000);
    expect(fmtRecent(d, now)).toEqual({ text: fmtWhen(d, now), abs: fmtAbs(d) });
    expect(fmtRecent(new Date(now - RECENT_REL_MS), now).text).toBe("7일 전");
  });
  it("7일을 넘으면 MM-DD(fmtDate) — 상대 낱말이 길어지면 비교가 안 된다", () => {
    const d = new Date(now - RECENT_REL_MS - 60_000);
    expect(fmtRecent(d, now)).toEqual({ text: fmtDate(d), abs: fmtAbs(d) });
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/home/home-scale.test.ts tests/home/format-time.test.ts` · Expected: FAIL(`LIST_ROW_H`·`fmtRecent`가 export되지 않음 — undefined)

- [ ] **Step 3: 구현**

`src/app/home/home-scale.ts` — 파일 끝(`GRID_CELL_RADIUS` 뒤)에 추가:

```ts
/**
 * 목록 행 높이(스포트라이트 스펙 §5 요소 11) — 두 줄 행 규격(윗줄 대상 · 아랫줄 종류 낱말 + 변화 값). 홈 "서재 소식"과
 * /spotlight 표가 같은 값을 쓴다(같은 카드를 두 화면이 다른 모양으로 보이지 않게).
 */
export const LIST_ROW_H = 48;
/** 목록 행 오른쪽 끝 시각 칸 폭 — 고정이라 시각이 한 세로줄로 선다(정렬 = 훑기). "12분 전"·"09-26"이 들어가는 폭. */
export const LIST_TIME_W = 56;
```

`src/app/format-time.ts` — 파일 끝에 추가:

```ts
/** 상대 시각을 쓰는 기한 — 넘으면 날짜로 적는다("23일 전"은 날짜보다 읽기 어렵다 — 스포트라이트 스펙 §5 요소 5). */
export const RECENT_REL_MS = 7 * 86_400_000;

/** 카드·목록 시각 한 벌: 7일 이내(경계 포함)면 상대("3일 전"), 넘으면 "MM-DD". abs는 title용 절대 시각("MM-DD HH:mm").
 *  홈 스포트라이트·서재 소식·/spotlight가 같은 함수를 쓴다(표기가 두 벌이면 같은 카드가 화면마다 다르게 읽힌다). */
export function fmtRecent(d: Date, now: number): { text: string; abs: string } {
  return { text: now - d.getTime() <= RECENT_REL_MS ? fmtWhen(d, now) : fmtDate(d), abs: fmtAbs(d) };
}
```

- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/home/home-scale.test.ts tests/home/format-time.test.ts` · Expected: PASS

- [ ] **Step 5: 로더 — 실패하는 테스트 작성**

`tests/spotlight/load.test.ts`:

```ts
/**
 * 스포트라이트 요청 시점 로더(스펙 §2 load · §4 · §5 요소 4·8·11) — PGlite에 카드·조절·방문·앵커를 심고 화면형(CardView)을 읽는다.
 * 점수·선택 규칙 자체는 score·select 테스트 몫이다. 여기서는 ① 로더가 같은 재료(활성 카드·조절·방문)로 그 함수들을 부르나,
 * ② 화면형 조립(앵커 이름·색 · 문장 · 장당 시간 · 가 봤나 · 입력 순서 유지)을 본다.
 * 카드는 수집기 없이 upsertCards로 직접 심는다(baseScore·factors를 손으로 정해 덱 첫 장을 확정하려고).
 */
import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { createTestDb, type TestDb } from "../helpers/db";
import { seedMethodAnchor, seedTaskAnchor } from "../helpers/anchors";
import { anchors } from "@/db/schema";
import { hueForPosition, RESIDUAL_ANCHOR } from "@/anchors/palette";
import { MISSING_NAME } from "@/anchors/load";
import { FAMILY_GLYPH, KIND_META, type KindId } from "@/spotlight/kinds";
import type { Card, PayloadOf, ScoredDraft } from "@/spotlight/types";
import {
  bumpPref, bumpVisit, listCards, loadVisits, markClicked, setCardStatus, upsertCards,
} from "@/spotlight/store";
import { buildDeck, buildFeed, dwellMs, DECK_MAX } from "@/spotlight/select";
import { cardChars, cardText } from "@/spotlight/text";
import { loadDeck, loadFeed, loadHomeSpotlight, loadScoredCards, toCardViews } from "@/spotlight/load";

const NOW = new Date("2026-10-02T09:00:00Z");

let seq = 0;
/** 점수까지 끝난 수집기 출력 한 장 — 기본: 서재 논문 대상 · 지금 일어남 · 요인 전부 1 × 종류 기본값. */
function draft<K extends KindId>(kind: K, payload: PayloadOf[K], over: Partial<ScoredDraft> = {}): ScoredDraft {
  seq += 1;
  const subjectId = over.subjectId === undefined ? randomUUID() : over.subjectId;
  const meta = KIND_META[kind];
  return {
    key: `${kind}:${subjectId ?? "ext"}:${seq}`,
    kind, subjectKind: "paper", subjectId, payload,
    href: subjectId == null ? "/gaps" : `/papers/${subjectId}`,
    anchorKey: null, occurredAt: NOW, magnitudeRaw: 1, verify: 1, paperIds: [], actor: "llm", subjectAlive: true,
    family: meta.family,
    factors: { kind: meta.base, magnitude: 1, rarity: 1, distance: 1, verify: 1 },
    baseScore: meta.base,
    ...over,
  } as ScoredDraft;
}
/** 고정 수열 rng — 같은 수열이면 같은 덱(난수 주입 결정성, 스펙 §4). 호출마다 새로 만들어 처음부터 읽게 한다. */
const RNG = [0.13, 0.71, 0.42, 0.95, 0.07, 0.58];
const rng = () => { let i = 0; return () => RNG[i++ % RNG.length]; };

/** 갈래가 다른 네 장 — 병합(1.0)이 최고점이 되게 심는다(인용 급증 0.9 · 빈틈 0.6×1.15 · 안 연 허브 0.45×1.15). */
async function seedFour(db: TestDb): Promise<Record<"merge" | "surge" | "hub" | "gap", Card>> {
  const d = {
    merge: draft("concept_merge", { fromName: "Self-Attn", toName: "Self-Attention", papers: 5 }, { subjectKind: "method" }),
    surge: draft("citation_surge", { title: "Attention Is All You Need", from: 100, to: 180, citedInLibrary: 3 }),
    hub: draft("unopened_hub", { title: "BERT", citedInLibrary: 12, citations: 90000 }),
    gap: draft("gap", { title: "Outside Paper", citedBy: 4 }, { subjectKind: "external", subjectId: null }),
  };
  await upsertCards(db, Object.values(d), NOW);
  const byKey = new Map((await listCards(db)).map((c) => [c.key, c]));
  return { merge: byKey.get(d.merge.key)!, surge: byKey.get(d.surge.key)!, hub: byKey.get(d.hub.key)!, gap: byKey.get(d.gap.key)! };
}

describe("loadScoredCards", () => {
  it("빈 서재 — 덱·목록·홈 모두 빈 배열(0장이면 홈이 자리를 그리지 않는다 — §4)", async () => {
    const db = await createTestDb();
    expect(await loadScoredCards(db, NOW)).toEqual([]);
    expect(await loadDeck(db, NOW, rng())).toEqual([]);
    expect(await loadFeed(db, NOW)).toEqual([]);
    expect(await loadHomeSpotlight(db, NOW, rng())).toEqual({ deck: [], feed: [] });
  });

  it("활성 카드만 · 내 조절이 요청 시 요인에 실린다(숨긴 카드는 빠진다)", async () => {
    const db = await createTestDb();
    const c = await seedFour(db);
    await setCardStatus(db, c.gap.id, "dismissed");
    await bumpPref(db, "concept_merge", "less");
    const scored = await loadScoredCards(db, NOW);
    expect(scored.map((s) => s.id).sort()).toEqual([c.merge.id, c.surge.id, c.hub.id].sort());
    expect(scored.find((s) => s.id === c.merge.id)!.live.pref).toBe(0.5);
    expect(scored.find((s) => s.id === c.surge.id)!.live.pref).toBe(1);
  });
});

describe("toCardViews — 화면형 조립", () => {
  it("종류 낱말·글리프·자동 · 문장(cardText) · 장당 시간(dwellMs(cardChars)) · ISO 시각 — 입력 순서·길이 그대로", async () => {
    const db = await createTestDb();
    await seedFour(db);
    const scored = (await loadScoredCards(db, NOW)).reverse(); // 순서를 뒤집어 넣어도 그 순서로 나온다
    const views = await toCardViews(db, scored, await loadVisits(db));
    expect(views.map((v) => v.id)).toEqual(scored.map((s) => s.id));
    for (const [i, v] of views.entries()) {
      const s = scored[i];
      const t = cardText(s);
      expect(v).toMatchObject({
        kind: s.kind, family: s.family, kindLabel: KIND_META[s.kind].label, glyph: FAMILY_GLYPH[s.family],
        auto: KIND_META[s.kind].auto, subject: t.subject, payload: t.payload, delta: t.delta, reason: t.reason,
        href: s.href, occurredAt: NOW.toISOString(), dwellMs: dwellMs(cardChars(t)),
      });
    }
  });

  it("앵커 — 앵커 id면 엔티티 이름 + position 색 · residual은 잔여 라벨 · 표에 없는 id·null은 null · 대상 없는 앵커는 자리표시 이름", async () => {
    const db = await createTestDb();
    const task = await seedTaskAnchor(db, { slug: "reasoning", name: "Reasoning", paperIds: [] }); // position 0
    const method = await seedMethodAnchor(db, { slug: "attention", name: "Attention", paperIds: [] }); // position 1
    const [ghost] = await db.insert(anchors).values({ kind: "task", entityId: randomUUID(), position: 2 }).returning();
    const keys = [task.anchorId, method.anchorId, RESIDUAL_ANCHOR.key, randomUUID(), ghost.id, null];
    await upsertCards(db, keys.map((anchorKey) => draft("citation_surge", { title: "T", from: 1, to: 2, citedInLibrary: 0 }, { anchorKey })), NOW);
    const scored = await loadScoredCards(db, NOW);
    const views = await toCardViews(db, scored, new Map());
    const anchorOfKey = (k: string | null) => views[scored.findIndex((s) => s.anchorKey === k)].anchor;
    expect(anchorOfKey(task.anchorId)).toEqual({ name: "Reasoning", hue: hueForPosition(0) });
    expect(anchorOfKey(method.anchorId)).toEqual({ name: "Attention", hue: hueForPosition(1) });
    expect(anchorOfKey(RESIDUAL_ANCHOR.key)).toEqual({ name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue });
    expect(anchorOfKey(keys[3])).toBeNull(); // 잡이 쓴 뒤 앵커가 내려갔다 — 색을 지어내지 않는다
    expect(anchorOfKey(ghost.id)).toEqual({ name: MISSING_NAME.task, hue: hueForPosition(2) });
    expect(anchorOfKey(null)).toBeNull();
  });

  it("가 봤나 — 대상 방문 > 0 또는 카드 클릭. 서재 밖(external)은 방문 대상이 아니다", async () => {
    const db = await createTestDb();
    const c = await seedFour(db);
    await bumpVisit(db, "paper", c.hub.subjectId!, NOW);
    await markClicked(db, c.surge.id, NOW);
    const scored = await loadScoredCards(db, NOW);
    const views = await toCardViews(db, scored, await loadVisits(db));
    const visited = Object.fromEntries(views.map((v) => [v.id, v.visited]));
    expect(visited).toEqual({ [c.merge.id]: false, [c.surge.id]: true, [c.hub.id]: true, [c.gap.id]: false });
  });
});

describe("loadDeck · loadFeed · loadHomeSpotlight", () => {
  it("loadDeck = buildDeck(loadScoredCards, 같은 rng) · 첫 장 = 최고점 · ≤ DECK_MAX", async () => {
    const db = await createTestDb();
    const c = await seedFour(db);
    const deck = await loadDeck(db, NOW, rng());
    expect(deck.map((v) => v.id)).toEqual(buildDeck(await loadScoredCards(db, NOW), rng()).map((s) => s.id));
    expect(deck[0].id).toBe(c.merge.id);
    expect(deck.length).toBeLessThanOrEqual(DECK_MAX);
    expect((await loadDeck(db, NOW, rng())).map((v) => v.id)).toEqual(deck.map((v) => v.id)); // 같은 rng = 같은 덱
  });

  it("loadFeed = buildFeed(loadScoredCards) 순서", async () => {
    const db = await createTestDb();
    await seedFour(db);
    expect((await loadFeed(db, NOW)).map((v) => v.id)).toEqual(buildFeed(await loadScoredCards(db, NOW)).map((s) => s.id));
  });

  it("loadHomeSpotlight — 한 번 읽어 loadDeck·loadFeed와 같은 결과", async () => {
    const db = await createTestDb();
    await seedFour(db);
    await bumpVisit(db, "paper", (await listCards(db)).find((x) => x.kind === "unopened_hub")!.subjectId!, NOW);
    const home = await loadHomeSpotlight(db, NOW, rng());
    expect(home.deck).toEqual(await loadDeck(db, NOW, rng()));
    expect(home.feed).toEqual(await loadFeed(db, NOW));
  });
});
```

- [ ] **Step 6: 실패 확인** — Run: `npx vitest run tests/spotlight/load.test.ts` · Expected: FAIL(`@/spotlight/load` 모듈 없음 · `MISSING_NAME` export 없음)

- [ ] **Step 7: 구현**

`src/anchors/load.ts:51` — `const MISSING_NAME = …`를 `export const MISSING_NAME = …`로 바꾸고 바로 위에 한 줄 주석을 단다:

```ts
/** 대상 없는 앵커 행의 자리표시 이름(R1) — 스포트라이트 카드의 앵커 이름(src/spotlight/load.ts)도 범례와 같은 말을 쓴다. */
export const MISSING_NAME = { method: "(삭제된 개념)", task: "(삭제된 태스크)" } as const;
```

`src/spotlight/load.ts`:

```ts
/**
 * 스포트라이트 요청 시점 로더(스펙 §2 load · §4) — 홈·/spotlight·GET /api/spotlight/deck이 부르는 읽기 입구. 서버 전용(DB).
 *
 * 하는 일: 카드(active)·조절·방문 세 표를 한 번씩 읽어 → 요청 시 요인을 곱하고(score.scoreLive) → 덱(select.buildDeck)·
 * 목록(select.buildFeed)을 고르고 → 화면형(CardView — Date는 ISO, 문장은 조립 끝)으로 바꾼다. 무거운 일(수집·기본 점수)은
 * 잡이 이미 해 두었다 — 웹 요청은 표를 읽고 곱하기만 한다(SP3).
 * 난수는 인자로 받는다(rng) — 라우트는 Math.random을, 테스트는 고정 수열을 넘긴다(덱 결정성).
 *
 * 앵커 이름·색: 카드에는 앵커 키만 저장된다(id | "residual" | null). 이름은 listAnchors(≤6행) + 그 엔티티 이름으로 푼다.
 * loadPaperAnchors(논문 벡터 전량)는 부르지 않는다 — 소속 계산은 잡이 끝냈고 여기서 필요한 것은 이름·색뿐이다.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { methods, tasks } from "@/db/schema";
import { listAnchors } from "@/anchors/store";
import { MISSING_NAME } from "@/anchors/load";
import { hueForPosition, RESIDUAL_ANCHOR } from "@/anchors/palette";
import { FAMILY_GLYPH, KIND_META } from "./kinds";
import { listCards, loadPrefs, loadVisits, visitKey } from "./store";
import { scoreLive } from "./score";
import { buildDeck, buildFeed, dwellMs } from "./select";
import { cardChars, cardText } from "./text";
import type { Card, CardView, ScoredCard } from "./types";

type AnchorLabel = { name: string; hue: string };

/** 세 표를 한 번씩 — 덱과 목록이 같은 스냅샷을 보게 한 자리에서 읽는다(loadHomeSpotlight가 둘을 한 번에 만드는 이유). */
async function readScored(db: Db, now: Date): Promise<{ scored: ScoredCard[]; visits: Map<string, number> }> {
  const [cards, prefs, visits] = await Promise.all([listCards(db), loadPrefs(db), loadVisits(db)]);
  return { scored: scoreLive(cards, { now, prefs, visits }), visits };
}

export async function loadScoredCards(db: Db, now: Date): Promise<ScoredCard[]> {
  return (await readScored(db, now)).scored;
}

/** 앵커 id → 이름·색. 개념은 active만 이름으로 인정한다(범례 loadPaperAnchors와 같은 규칙 — 비활성은 자리표시). */
async function anchorLabels(db: Db): Promise<Map<string, AnchorLabel>> {
  const rows = await listAnchors(db);
  const idsOf = (kind: "method" | "task") => rows.filter((r) => r.kind === kind).map((r) => r.entityId);
  const methodIds = idsOf("method");
  const taskIds = idsOf("task");
  const none = Promise.resolve([] as { id: string; name: string }[]);
  const [methodRows, taskRows] = await Promise.all([
    methodIds.length === 0 ? none
      : db.select({ id: methods.id, name: methods.name }).from(methods).where(and(inArray(methods.id, methodIds), eq(methods.status, "active"))),
    taskIds.length === 0 ? none
      : db.select({ id: tasks.id, name: tasks.name }).from(tasks).where(inArray(tasks.id, taskIds)),
  ]);
  const names = new Map<string, string>([
    ...methodRows.map((r) => [`method:${r.id}`, r.name] as const),
    ...taskRows.map((r) => [`task:${r.id}`, r.name] as const),
  ]);
  return new Map(rows.map((r) => [r.id, { name: names.get(`${r.kind}:${r.entityId}`) ?? MISSING_NAME[r.kind], hue: hueForPosition(r.position) }]));
}

function anchorOf(key: string | null, labels: Map<string, AnchorLabel>): CardView["anchor"] {
  if (key == null) return null;
  if (key === RESIDUAL_ANCHOR.key) return { name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue };
  // 잡이 카드를 쓴 뒤 앵커가 내려갔으면(id가 표에 없다) 색을 지어내지 않는다 — 다음 회차가 키를 다시 쓴다.
  return labels.get(key) ?? null;
}

/** 가 봤나(스펙 §4 목록 "가 본 카드는 흐리게") — 카드를 눌렀거나, 그 대상의 상세 페이지를 연 적이 있다.
 *  external(서재 밖 논문)은 상세 페이지가 없어 방문 기록 대상이 아니다. */
function visitedOf(c: Card, visits: Map<string, number>): boolean {
  if (c.clickedAt != null) return true;
  if (c.subjectKind === "external" || c.subjectId == null) return false;
  return (visits.get(visitKey(c.subjectKind, c.subjectId)) ?? 0) > 0;
}

/** 화면형으로 — 입력 순서·길이를 그대로 지킨다(/spotlight가 점수순으로 넘기고 그 순서로 그린다). */
export async function toCardViews(db: Db, cards: ScoredCard[], visits: Map<string, number>): Promise<CardView[]> {
  if (cards.length === 0) return [];
  // 앵커 id가 하나도 없으면(전부 잔여·없음) 앵커 표를 읽지 않는다.
  const needsLabels = cards.some((c) => c.anchorKey != null && c.anchorKey !== RESIDUAL_ANCHOR.key);
  const labels = needsLabels ? await anchorLabels(db) : new Map<string, AnchorLabel>();
  return cards.map((c) => {
    const t = cardText(c);
    const meta = KIND_META[c.kind];
    return {
      id: c.id, kind: c.kind, family: c.family, kindLabel: meta.label, glyph: FAMILY_GLYPH[c.family], auto: meta.auto,
      subject: t.subject, payload: t.payload, delta: t.delta, reason: t.reason,
      href: c.href, anchor: anchorOf(c.anchorKey, labels),
      occurredAt: c.occurredAt.toISOString(), visited: visitedOf(c, visits), dwellMs: dwellMs(cardChars(t)),
    };
  });
}

export async function loadDeck(db: Db, now: Date, rng: () => number): Promise<CardView[]> {
  const { scored, visits } = await readScored(db, now);
  return toCardViews(db, buildDeck(scored, rng), visits);
}

export async function loadFeed(db: Db, now: Date): Promise<CardView[]> {
  const { scored, visits } = await readScored(db, now);
  return toCardViews(db, buildFeed(scored), visits);
}

/** 홈 한 요청 — 세 표를 한 번 읽어 덱과 목록을 둘 다 만든다. 두 목록의 합집합만 화면형으로 바꾼다(앵커 표도 한 번). */
export async function loadHomeSpotlight(db: Db, now: Date, rng: () => number): Promise<{ deck: CardView[]; feed: CardView[] }> {
  const { scored, visits } = await readScored(db, now);
  const deck = buildDeck(scored, rng);
  const feed = buildFeed(scored);
  const union = [...new Map([...deck, ...feed].map((c) => [c.id, c] as const)).values()];
  const byId = new Map((await toCardViews(db, union, visits)).map((v) => [v.id, v] as const));
  const pick = (cs: ScoredCard[]) => cs.map((c) => byId.get(c.id)!);
  return { deck: pick(deck), feed: pick(feed) };
}
```

- [ ] **Step 8: 통과 확인** — Run: `npx vitest run tests/spotlight/load.test.ts tests/anchors` · Expected: PASS(앵커 테스트는 `MISSING_NAME` export가 아무것도 깨지 않았는지)

- [ ] **Step 9: API 다섯 — 실패하는 테스트 작성**

`tests/api/spotlight-routes.test.ts`:

```ts
/**
 * /api/spotlight/* — 덱 GET + 기록 쓰기 4종(스펙 §4 "노출 기록"·§5 ⋯ 메뉴·§7 API). 본문 형식 오류 = 400 { error: 문장 },
 * 대상 카드 없음 = 404 { error: "not_found", message: "카드 없음" }(오류 계약 감사 B6).
 * 라우트는 @/db/client 싱글턴을 쓰므로 jobs-routes.test.ts와 같은 기법으로 PGlite를 끼운다. 파일 하나 = DB 하나라
 * describe 순서대로 상태가 이어진다(덱 → 노출 → 클릭 → 조절 → 초기화 — 초기화가 마지막이어야 앞의 기록을 지운 것을 본다).
 */
import { describe, it, expect, vi, beforeAll } from "vitest";
import { randomUUID } from "node:crypto";
import { KIND_META, type KindId } from "@/spotlight/kinds";
import type { PayloadOf, ScoredDraft } from "@/spotlight/types";
import { bumpPref, bumpVisit, getCard, listCards, loadPrefs, loadVisits, upsertCards } from "@/spotlight/store";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { GET as getDeck } from "@/app/api/spotlight/deck/route";
import { POST as postSeen } from "@/app/api/spotlight/seen/route";
import { POST as postClick } from "@/app/api/spotlight/click/route";
import { POST as postFeedback } from "@/app/api/spotlight/feedback/route";
import { POST as postReset } from "@/app/api/spotlight/reset/route";

const post = (path: string, body: unknown) =>
  new Request(`http://localhost/api/spotlight/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const MISSING = "123e4567-e89b-12d3-a456-426614174000";
const NOT_FOUND = { error: "not_found", message: "카드 없음" };

function draft<K extends KindId>(kind: K, payload: PayloadOf[K], over: Partial<ScoredDraft> = {}): ScoredDraft {
  const subjectId = randomUUID();
  const meta = KIND_META[kind];
  return {
    key: `${kind}:${subjectId}:t`, kind, subjectKind: "paper", subjectId, payload, href: `/papers/${subjectId}`,
    anchorKey: null, occurredAt: new Date(), magnitudeRaw: 1, verify: 1, paperIds: [], actor: "llm", subjectAlive: true,
    family: meta.family, factors: { kind: meta.base, magnitude: 1, rarity: 1, distance: 1, verify: 1 }, baseScore: meta.base,
    ...over,
  } as ScoredDraft;
}

let mergeId = "";
let hubId = "";
beforeAll(async () => {
  const db = await dbPromise;
  await upsertCards(db, [
    draft("concept_merge", { fromName: "Self-Attn", toName: "Self-Attention", papers: 5 }, { subjectKind: "method" }),
    draft("unopened_hub", { title: "BERT", citedInLibrary: 12, citations: 90000 }),
  ], new Date());
  const cards = await listCards(await dbPromise);
  mergeId = cards.find((c) => c.kind === "concept_merge")!.id;
  hubId = cards.find((c) => c.kind === "unopened_hub")!.id;
});

describe("GET /api/spotlight/deck", () => {
  it("200 { cards: CardView[] } — 첫 장은 최고점(병합 1.0 > 안 연 허브 0.45×1.15)", async () => {
    const res = await getDeck();
    expect(res.status).toBe(200);
    const { cards } = await res.json();
    expect(cards.map((c: { id: string }) => c.id).sort()).toEqual([mergeId, hubId].sort());
    expect(cards[0].id).toBe(mergeId);
    expect(typeof cards[0].dwellMs).toBe("number");
  });
});

describe("POST /api/spotlight/seen { cardIds }", () => {
  it("400 — 깨진 JSON · 비객체 · 배열 아님 · 빈 배열 · 51개 · uuid 아님 · 모르는 키", async () => {
    const many = Array.from({ length: 51 }, () => randomUUID());
    for (const body of ["{", "null", [mergeId], { cardIds: mergeId }, { cardIds: [] }, { cardIds: many }, { cardIds: ["x"] }, { cardIds: [mergeId], extra: 1 }]) {
      const res = await postSeen(post("seen", body));
      expect(res.status).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
  });

  it("200 { updated } — 같은 id 두 번은 한 번 · 없는 카드는 세지 않는다(404 아님 — 덱을 받은 뒤 만료되는 정상 경합)", async () => {
    const db = await dbPromise;
    const res = await postSeen(post("seen", { cardIds: [mergeId, mergeId] }));
    expect([res.status, await res.json()]).toEqual([200, { updated: 1 }]);
    expect((await getCard(db, mergeId))!.seenCount).toBe(1);
    const mixed = await postSeen(post("seen", { cardIds: [hubId, MISSING] }));
    expect(await mixed.json()).toEqual({ updated: 1 });
  });
});

describe("POST /api/spotlight/click { cardId }", () => {
  it("400 — cardId 없음 · uuid 아님 · 모르는 키", async () => {
    for (const body of [{}, { cardId: "nope" }, { cardId: mergeId, x: 1 }]) {
      expect((await postClick(post("click", body))).status).toBe(400);
    }
  });
  it("404 — 없는 카드", async () => {
    const res = await postClick(post("click", { cardId: MISSING }));
    expect([res.status, await res.json()]).toEqual([404, NOT_FOUND]);
  });
  it("200 — clicked_at이 찍힌다", async () => {
    const res = await postClick(post("click", { cardId: hubId }));
    expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
    expect((await getCard(await dbPromise, hubId))!.clickedAt).not.toBeNull();
  });
});

describe("POST /api/spotlight/feedback { cardId, action }", () => {
  it("400 — 어휘 밖 action · uuid 아닌 cardId · 모르는 키", async () => {
    for (const body of [{ cardId: mergeId, action: "hide" }, { cardId: "x", action: "less" }, { cardId: mergeId, action: "less", kind: "gap" }]) {
      expect((await postFeedback(post("feedback", body))).status).toBe(400);
    }
  });
  it("404 — 없는 카드", async () => {
    const res = await postFeedback(post("feedback", { cardId: MISSING, action: "less" }));
    expect([res.status, await res.json()]).toEqual([404, NOT_FOUND]);
  });
  it("less·more — 그 카드의 **종류**에 누적(×0.5 → ×1.5 = 0.75)", async () => {
    const less = await postFeedback(post("feedback", { cardId: mergeId, action: "less" }));
    expect(await less.json()).toEqual({ ok: true, multiplier: 0.5 });
    const more = await postFeedback(post("feedback", { cardId: mergeId, action: "more" }));
    expect(await more.json()).toEqual({ ok: true, multiplier: 0.75 });
    expect((await loadPrefs(await dbPromise)).get("concept_merge")).toBe(0.75);
  });
  it("dismiss → 덱에서 빠진다 · restore → 되살아난다 · 숨기지 않은 카드의 restore는 아무것도 바꾸지 않는다", async () => {
    const db = await dbPromise;
    expect(await (await postFeedback(post("feedback", { cardId: hubId, action: "dismiss" }))).json()).toEqual({ ok: true, status: "dismissed" });
    expect((await (await getDeck()).json()).cards.map((c: { id: string }) => c.id)).toEqual([mergeId]);
    expect(await (await postFeedback(post("feedback", { cardId: hubId, action: "restore" }))).json()).toEqual({ ok: true, status: "active" });
    expect((await getCard(db, hubId))!.status).toBe("active");
    expect(await (await postFeedback(post("feedback", { cardId: mergeId, action: "restore" }))).json()).toEqual({ ok: true, status: "active" });
  });
});

describe("POST /api/spotlight/reset", () => {
  it("400 — 본문 없음(null) · 배열 · 모르는 키 · 어휘 밖 kind", async () => {
    for (const body of ["null", [1], { all: true }, { kind: "nope" }]) {
      expect((await postReset(post("reset", body))).status).toBe(400);
    }
  });
  it("{ kind } — 그 종류의 조절만 되돌린다(다른 종류·노출 기록은 그대로)", async () => {
    const db = await dbPromise;
    await bumpPref(db, "gap", "less");
    const res = await postReset(post("reset", { kind: "concept_merge" }));
    expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
    const prefs = await loadPrefs(db);
    expect(prefs.has("concept_merge")).toBe(false);
    expect(prefs.get("gap")).toBe(0.5);
    expect((await getCard(db, mergeId))!.seenCount).toBe(1);
  });
  it("{} — 노출·클릭·조절·방문 전부 비우고 숨긴 카드를 되살린다", async () => {
    const db = await dbPromise;
    await bumpVisit(db, "paper", randomUUID(), new Date());
    await postFeedback(post("feedback", { cardId: mergeId, action: "dismiss" }));
    const res = await postReset(post("reset", {}));
    expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
    for (const id of [mergeId, hubId]) {
      expect(await getCard(db, id)).toMatchObject({ seenCount: 0, lastSeenAt: null, clickedAt: null, status: "active" });
    }
    expect((await loadPrefs(db)).size).toBe(0);
    expect((await loadVisits(db)).size).toBe(0);
  });
});
```

- [ ] **Step 10: 실패 확인** — Run: `npx vitest run tests/api/spotlight-routes.test.ts` · Expected: FAIL(`@/app/api/spotlight/deck/route` 등 모듈 없음)

- [ ] **Step 11: 구현**

`src/app/api/spotlight/shared.ts`:

```ts
/**
 * /api/spotlight/* 공용 — 본문 검증과 404 본문 한 벌(스펙 §7 API · 오류 계약 감사 B6).
 * 라우트 파일은 Next가 허용한 export(GET·POST·dynamic …)만 가질 수 있어 검증기는 여기 둔다(api/jobs/shared.ts 관례).
 *
 * 규칙: 본문 형식 오류 = 400 `{ error: 문장 }` · 대상 카드 없음 = 404 `{ error: "not_found", message: "카드 없음" }`.
 * 모르는 키는 거부한다(api/jobs/resume/logic.ts 규약) — 조용히 버리면 `{ cardId, action, kind }` 같은 본문이 "종류도 정했다"로
 * 오해된다. 카드 id는 uuid 형식만 받는다 — 형식이 틀린 id를 DB에 넘기면 uuid 캐스트가 던져 500이 된다(src/lib/uuid.ts).
 * 본문 인자라 형식 오류는 404가 아니라 400이다(같은 파일의 규칙).
 */
import { isUuid } from "@/lib/uuid";
import { isKindId, type KindId } from "@/spotlight/kinds";

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** 한 번의 노출 보고에 싣는 카드 수 상한 — 덱 최대(8)의 여러 배라 정상 경로에서는 닿지 않는다. 본문 크기 가드일 뿐이다. */
export const SEEN_BATCH_MAX = 50;
/** 카드 ⋯ 메뉴(스펙 §5 끝)의 동작 + /spotlight의 숨긴 카드 복구. */
export const FEEDBACK_ACTIONS = ["less", "more", "dismiss", "restore"] as const;
export type FeedbackAction = (typeof FEEDBACK_ACTIONS)[number];
/** 대상 카드 없음 — lineage 404(`{ error: "not_found", message: "논문 없음" }`)와 같은 형상. */
export const CARD_NOT_FOUND = { error: "not_found", message: "카드 없음" } as const;

function objectWith(body: unknown, allowed: readonly string[]): Parsed<Record<string, unknown>> {
  if (body == null || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "본문은 JSON 객체여야 합니다" };
  const extra = Object.keys(body).filter((k) => !allowed.includes(k));
  if (extra.length > 0) return { ok: false, error: `알 수 없는 필드: ${extra.join(", ")}` };
  return { ok: true, value: body as Record<string, unknown> };
}

/** { cardIds: uuid[1..50] } → 중복을 뺀 id 목록(같은 카드를 한 보고에 두 번 세지 않는다). */
export function parseSeen(body: unknown): Parsed<string[]> {
  const o = objectWith(body, ["cardIds"]);
  if (!o.ok) return o;
  const ids: unknown = o.value.cardIds;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > SEEN_BATCH_MAX) {
    return { ok: false, error: `cardIds는 1~${SEEN_BATCH_MAX}개의 배열이어야 합니다` };
  }
  if (!ids.every((v) => isUuid(v))) return { ok: false, error: "cardIds에 uuid가 아닌 값이 있습니다" };
  return { ok: true, value: [...new Set(ids as string[])] };
}

export function parseCardId(body: unknown): Parsed<string> {
  const o = objectWith(body, ["cardId"]);
  if (!o.ok) return o;
  return isUuid(o.value.cardId) ? { ok: true, value: o.value.cardId } : { ok: false, error: "cardId는 uuid여야 합니다" };
}

export function parseFeedback(body: unknown): Parsed<{ cardId: string; action: FeedbackAction }> {
  const o = objectWith(body, ["cardId", "action"]);
  if (!o.ok) return o;
  const { cardId, action } = o.value;
  if (!isUuid(cardId)) return { ok: false, error: "cardId는 uuid여야 합니다" };
  if (typeof action !== "string" || !(FEEDBACK_ACTIONS as readonly string[]).includes(action)) {
    return { ok: false, error: `action은 ${FEEDBACK_ACTIONS.join("|")}만 허용됩니다` };
  }
  return { ok: true, value: { cardId, action: action as FeedbackAction } };
}

/** {} = 전부 초기화 · { kind } = 그 종류의 조절만 되돌림. 본문 없음(null)은 400 — 기록을 지우는 요청이라 모양이 맞을 때만 받는다. */
export function parseReset(body: unknown): Parsed<{ kind: KindId | null }> {
  const o = objectWith(body, ["kind"]);
  if (!o.ok) return o;
  const kind = o.value.kind;
  if (kind === undefined) return { ok: true, value: { kind: null } };
  return isKindId(kind) ? { ok: true, value: { kind } } : { ok: false, error: "kind가 스포트라이트 종류가 아닙니다" };
}
```

`src/app/api/spotlight/deck/route.ts`:

```ts
/**
 * GET /api/spotlight/deck — 다음 덱(스펙 §4 "덱을 다 보여 주면 화면이 다음 덱을 요청한다"). 200 { cards: CardView[] }.
 * 난수는 Math.random — 로더(src/spotlight/load.ts)는 rng를 인자로 받는 순수 경계이고, 라우트가 그 끝에서 실제 난수를 넣는다.
 * 본 카드는 본 횟수 할인(score.seenFactor)으로 밀리므로 연달아 불러도 같은 덱이 반복되지 않는다.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { loadDeck } from "@/spotlight/load";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ cards: await loadDeck(db, new Date(), Math.random) });
}
```

`src/app/api/spotlight/seen/route.ts`:

```ts
/**
 * POST /api/spotlight/seen { cardIds } — 노출 기록(스펙 §4 "노출 기록"). 화면이 탭 보임으로 2초 이상 뜬 카드를 모아 보낸다.
 * 없는 카드는 404가 아니라 세지 않는다: 덱을 받은 뒤 잡이 그 카드를 만료·정리하는 것은 정상 경합이고, 묶음 안의 한 장
 * 때문에 나머지 노출을 잃을 이유가 없다. updated = 실제로 센 장수.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { markSeen } from "@/spotlight/store";
import { parseSeen } from "../shared";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const p = parseSeen(await req.json().catch(() => null));
  if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 });
  return NextResponse.json({ updated: await markSeen(db, p.value, new Date()) });
}
```

`src/app/api/spotlight/click/route.ts`:

```ts
/**
 * POST /api/spotlight/click { cardId } — 카드를 눌러 가 봤다(스펙 §3 본 횟수 "눌러서 가 봤으면 ×0.2"). 404 = 없는 카드.
 * 화면은 링크 이동과 함께 보낸다 — 결과를 기다리지 않는다(이동이 기록보다 먼저다).
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { markClicked } from "@/spotlight/store";
import { CARD_NOT_FOUND, parseCardId } from "../shared";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const p = parseCardId(await req.json().catch(() => null));
  if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 });
  if (!(await markClicked(db, p.value, new Date()))) return NextResponse.json(CARD_NOT_FOUND, { status: 404 });
  return NextResponse.json({ ok: true });
}
```

`src/app/api/spotlight/feedback/route.ts`:

```ts
/**
 * POST /api/spotlight/feedback { cardId, action } — 카드 ⋯ 메뉴(스펙 §5 끝) + /spotlight 숨긴 카드 복구.
 *   less·more  — 그 카드의 **종류**에 조절 배수를 누적(store.bumpPref — 0.25~2.0 clamp). 응답 = 새 배수.
 *   dismiss    — 이 카드 그만 보기(status=dismissed — 잡의 upsert·만료가 건드리지 않는다).
 *   restore    — 숨긴 카드만 되살린다. expired 카드를 active로 올리면 잡이 다음 회차에 닫을 때까지 이미 유효하지 않은 일이
 *                덱에 서므로, dismissed가 아니면 아무것도 바꾸지 않고 지금 상태를 돌려준다(두 번 눌러도 같은 결과).
 * 404 = 없는 카드.
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { bumpPref, getCard, setCardStatus } from "@/spotlight/store";
import { CARD_NOT_FOUND, parseFeedback } from "../shared";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const p = parseFeedback(await req.json().catch(() => null));
  if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 });
  const card = await getCard(db, p.value.cardId);
  if (!card) return NextResponse.json(CARD_NOT_FOUND, { status: 404 });
  const { action } = p.value;
  if (action === "less" || action === "more") {
    return NextResponse.json({ ok: true, multiplier: await bumpPref(db, card.kind, action) });
  }
  if (action === "dismiss") {
    await setCardStatus(db, card.id, "dismissed");
    return NextResponse.json({ ok: true, status: "dismissed" });
  }
  if (card.status !== "dismissed") return NextResponse.json({ ok: true, status: card.status });
  await setCardStatus(db, card.id, "active");
  return NextResponse.json({ ok: true, status: "active" });
}
```

`src/app/api/spotlight/reset/route.ts`:

```ts
/**
 * POST /api/spotlight/reset — 기록 초기화(스펙 §7 /spotlight "기록 초기화(노출·방문·조절)").
 *   {}        — 노출 칸 0·null · 조절 비움 · 방문 비움 · 숨긴 카드 되살림(store.resetRecords).
 *   { kind }  — 그 종류의 조절만 되돌린다(/spotlight "종류별 조절 되돌리기" — store.clearPref).
 * 스펙 §7 API 목록이 다섯 개라 "조절 되돌리기"를 새 라우트로 늘리지 않고 초기화의 좁은 형태로 둔다.
 * 본문 없음(null)은 400 — 기록을 지우는 요청이라 모양이 맞을 때만 받는다(화면은 확인 한 번 뒤 {}를 보낸다).
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { clearPref, resetRecords } from "@/spotlight/store";
import { parseReset } from "../shared";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const p = parseReset(await req.json().catch(() => null));
  if (!p.ok) return NextResponse.json({ error: p.error }, { status: 400 });
  if (p.value.kind != null) await clearPref(db, p.value.kind);
  else await resetRecords(db);
  return NextResponse.json({ ok: true });
}
```

- [ ] **Step 12: 통과 확인** — Run: `npx vitest run tests/api/spotlight-routes.test.ts tests/api/force-dynamic.test.ts` · Expected: PASS

- [ ] **Step 13: `/spotlight` 페이지 · 용어 · 백링크 · ⌘K — 실패하는 테스트 작성**

`tests/api/palette-route.test.ts` — 마지막 `it("앵커 공간: …")` 뒤(같은 `describe` 안)에 추가:

```ts
  it("스포트라이트: 점수 내역(/spotlight)이 페이지 항목에 있다", async () => {
    const page = (await items()).find((i) => i.id === "page:/spotlight");
    expect(page).toMatchObject({ type: "page", label: "Spotlight", href: "/spotlight" });
    expect(page?.alias).toContain("서재 소식");
  });
```

`tests/home/spotlight-page-structure.test.tsx`:

```tsx
/**
 * /spotlight — 점수 내역 화면(스펙 §7 · SP13 "가중치를 학습하지 않으니 사람이 보고 조정한다").
 * ① 페이지 구조: 서버 컴포넌트 · force-dynamic · 로더 넷(점수 카드·방문·조절·숨긴 카드) · 제목 terms 한 벌 · 진입점(⌘K·백링크).
 * ② 클라 번들 규율: spotlight-table.tsx의 값 import는 순수 모듈뿐.
 * ③ 렌더: 홈 목록 행과 같은 모양(48px · 시각 칸 56 · 3px 앵커 막대 · 가 본 행 흐림) · 요인 내역 한 줄 · 조절 되돌리기 ·
 *    숨긴 카드 복구 · 기록 초기화 · 빈 상태(막다른 화면 금지 — 잡 관리 링크).
 * (DOM 없는 node 환경 — 펼침·버튼 동작은 렌더 결과와 소스로 본다. 요청은 tests/api/spotlight-routes.test.ts가 본다.)
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { SpotlightTable, factorLine, fmtFactor, type SpotlightRow } from "@/app/spotlight/spotlight-table";
import { backLabel, isInternalFrom, withFrom } from "@/app/nav-back";
import { tFull, tKo } from "@/app/terms";
import { fmtDate } from "@/app/format-time";
import { RESIDUAL_HUE, hueForPosition } from "@/anchors/palette";
import type { CardView } from "@/spotlight/types";

const ROOT = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const wrap = (el: React.ReactElement) => renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);

/** 값 import 지정자 — status-jobs-structure.test.ts와 같은 규칙(import type·전부 type 지정은 제외). */
function valueImports(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/^import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];?/gm)) {
    const clause = m[1].trim();
    if (clause.startsWith("type ")) continue;
    const braces = clause.match(/^\{([\s\S]*)\}$/);
    if (braces && braces[1].split(",").map((s) => s.trim()).filter(Boolean).every((s) => s.startsWith("type "))) continue;
    out.push(m[2]);
  }
  return out;
}

const NOW = Date.parse("2026-10-02T12:00:00Z");
const view = (over: Partial<CardView>): CardView => ({
  id: "11111111-1111-4111-8111-111111111111", kind: "citation_surge", family: "world", kindLabel: "인용 급증", glyph: "↗", auto: false,
  subject: "Attention Is All You Need", payload: "피인용 100 → 180", delta: { text: "+80", tone: "up" }, reason: "서재 3편이 인용",
  href: "/papers/p1", anchor: { name: "Reasoning", hue: hueForPosition(0) },
  occurredAt: new Date(NOW - 2 * 86_400_000).toISOString(), visited: false, dwellMs: 6000,
  ...over,
});
const row = (v: CardView, over: Partial<SpotlightRow> = {}): SpotlightRow => ({
  view: v,
  factors: { kind: 0.9, magnitude: 1.3, rarity: 0.71, distance: 1, verify: 1 },
  live: { freshness: 0.5, seen: 1, pref: 1, novelty: 1 },
  score: 0.4154, feedScore: 0.4154, seenCount: 0,
  ...over,
});

describe("/spotlight 페이지 구조", () => {
  const src = read("src/app/spotlight/page.tsx");
  it("서버 컴포넌트 · force-dynamic · 로더 넷 · 제목은 terms 한 벌 · 표는 SpotlightTable", () => {
    expect(src.trimStart().startsWith('"use client"')).toBe(false);
    expect(src).toContain('export const dynamic = "force-dynamic"');
    expect(src).toContain("loadScoredCards(db, now)");
    expect(src).toContain("loadVisits(db)");
    expect(src).toContain("loadPrefs(db)");
    expect(src).toContain('listCards(db, { statuses: ["dismissed"] })');
    expect(src).toContain("toCardViews(db, ranked, visits)");
    expect(src).toContain('tFull("spotlight")');
    expect(src).toContain("<SpotlightTable");
  });
  it("용어 — Spotlight(서재 소식) · 판단 대기(Task 11·12의 블록 제목)", () => {
    expect(tFull("spotlight")).toBe("Spotlight(서재 소식)");
    expect(tKo("pending")).toBe("판단 대기");
  });
  it("백링크 규약 — /spotlight발 ?from이 살아남고 복귀 라벨은 '← Spotlight'", () => {
    expect(isInternalFrom("/spotlight")).toBe(true);
    expect(withFrom("/papers/p1", "/spotlight")).toBe("/papers/p1?from=%2Fspotlight");
    expect(backLabel("/spotlight")).toBe("← Spotlight");
  });
  it("⌘K 페이지 항목", () => {
    expect(read("src/app/api/palette/route.ts")).toContain('href: "/spotlight"');
  });
});

describe("spotlight-table 클라 번들 규율", () => {
  it('"use client" · 값 import는 순수 모듈뿐', () => {
    const t = read("src/app/spotlight/spotlight-table.tsx");
    expect(t.trimStart().startsWith('"use client"')).toBe(true);
    const allowed = new Set([
      "react", "next/navigation", "next/link", "@/app/api-call", "@/app/format-time", "@/app/nav-back",
      "@/app/home/home-scale", "@/anchors/palette",
    ]);
    expect(valueImports(t).filter((s) => !allowed.has(s))).toEqual([]);
    expect(t).toContain("/api/spotlight/reset");
    expect(t).toContain("/api/spotlight/feedback");
    expect(t).toContain("window.confirm(");
  });
});

describe("factorLine — 요인 내역 한 줄(스펙 §7 예 '종류 0.9 × 크기 1.3 × … = 0.36')", () => {
  it("기본 다섯 × 요청 시 넷 = 최종 점수(소수 둘째 자리 반올림, 뒤 0 없음)", () => {
    expect(factorLine(row(view({})))).toBe(
      "종류 0.9 × 크기 1.3 × 드묾 0.71 × 거리 1 × 확인 가치 1 × 신선도 0.5 × 본 횟수 1 × 내 조절 1 × 안 가본 곳 1 = 0.42",
    );
    expect(fmtFactor(1.15)).toBe("1.15");
    expect(fmtFactor(0.25)).toBe("0.25");
  });
});

describe("SpotlightTable 렌더", () => {
  it("행 — 홈 목록 행 모양(48px · 시각 56 · 3px 앵커 막대) · 링크에 ?from=/spotlight · 행 id = 카드 id · 내역은 접혀 있다", () => {
    const v = view({});
    const html = wrap(<SpotlightTable rows={[row(v)]} prefs={[]} hidden={[]} now={NOW} />);
    expect(html).toContain(`id="${v.id}"`);
    expect(html).toContain("height:48px");
    expect(html).toContain("width:56px");
    expect(html).toContain(`background:${hueForPosition(0)}`);
    expect(html).toContain(`href="${withFrom("/papers/p1", "/spotlight").replace(/&/g, "&amp;")}"`);
    expect(html).toContain("Attention Is All You Need");
    expect(html).toContain("2일 전");
    expect(html).toContain("인용 급증");
    expect(html).toContain("+80");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("확인 가치"); // 펼치기 전에는 내역이 없다
  });
  it("가 본 행은 흐리게(--muted 400) · 앵커 없음은 잔여 회색 막대 · 7일 넘으면 날짜", () => {
    const old = new Date(NOW - 10 * 86_400_000);
    const html = wrap(
      <SpotlightTable rows={[row(view({ visited: true, anchor: null, occurredAt: old.toISOString() }))]} prefs={[]} hidden={[]} now={NOW} />,
    );
    expect(html).toContain("color:var(--muted);font-weight:400");
    expect(html).toContain(`background:${RESIDUAL_HUE}`);
    expect(html).toContain(fmtDate(old));
  });
  it("조절 — 종류 낱말 × 배수 + [되돌리기] · 숨긴 카드 — [복구] · [기록 초기화]", () => {
    const html = wrap(
      <SpotlightTable
        rows={[]}
        prefs={[{ kind: "concept_merge", label: "개념 병합", multiplier: 0.5 }]}
        hidden={[{ id: "h1", kindLabel: "빈틈", subject: "Outside Paper" }]}
        now={NOW}
      />,
    );
    expect(html).toContain("개념 병합");
    expect(html).toContain("×0.5");
    expect(html).toContain(">되돌리기<");
    expect(html).toContain("Outside Paper");
    expect(html).toContain(">복구<");
    expect(html).toContain(">기록 초기화<");
  });
  it("빈 상태 — 카드 0장은 한 줄 + 잡 관리 링크(막다른 화면 금지) · 조절·숨김 0건도 한 줄", () => {
    const html = wrap(<SpotlightTable rows={[]} prefs={[]} hidden={[]} now={NOW} />);
    expect(html).toContain("아직 카드가 없습니다");
    expect(html).toContain(`href="${withFrom("/status/jobs", "/spotlight").replace(/&/g, "&amp;")}"`);
    expect(html).toContain("조절한 종류가 없습니다");
    expect(html).toContain("숨긴 카드가 없습니다");
  });
});
```

- [ ] **Step 14: 실패 확인** — Run: `npx vitest run tests/home/spotlight-page-structure.test.tsx tests/api/palette-route.test.ts` · Expected: FAIL(`@/app/spotlight/spotlight-table` 모듈 없음 · `tFull("spotlight")` 키 없음 · 팔레트 항목 없음)

- [ ] **Step 15: 구현 — 용어 · 백링크 · ⌘K**

`src/app/terms.ts` — `TERM`의 `conceptProposals` 줄(45행) 뒤에 추가:

```ts
  // 스포트라이트(2026-10-02 홈 재설계 §5·§7) — /spotlight h1·백링크(nav-back)·⌘K, 홈 왼쪽 목록 제목("서재 소식").
  spotlight: { en: "Spotlight", ko: "서재 소식" },
  // 홈 오른쪽 "판단 대기" 블록 제목(스펙 §5 요소 12) — 인용 확인·인박스 여정·출처 확정·개념 제안 수.
  pending: { en: "Pending", ko: "판단 대기" },
```

`src/app/nav-back.ts` — `ALLOWED_PREFIXES`의 `"/anchors", …` 줄(30행) 뒤에:

```ts
  "/spotlight", // 스포트라이트 점수 내역 — 행 링크(?from=/spotlight)가 여기 없으면 상세 페이지 백링크가 조용히 탈락한다
```

같은 파일 `backLabel`의 `KEY` 표 `"/anchors": "anchors",` 줄(82행) 뒤에:

```ts
    "/spotlight": "spotlight",
```

`src/app/api/palette/route.ts` — `pages` 배열의 `/anchors` 항목 뒤에:

```ts
    // 스포트라이트 점수 내역(2026-10-02 홈 재설계 §7) — 홈 카드 ⋯ "왜 이 카드인가"·목록 "모두 보기" 말고도 ⌘K에서 바로.
    { label: t("spotlight"), href: "/spotlight", keywords: "spotlight 스포트라이트 서재 소식 카드 점수 내역 조절 숨긴 카드 초기화" },
```

- [ ] **Step 16: 구현 — 표(클라)와 페이지(서버)**

`src/app/spotlight/spotlight-table.tsx`:

```tsx
"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { apiCall, type EntityApiResult } from "@/app/api-call";
import { fmtRecent } from "@/app/format-time";
import { withFrom } from "@/app/nav-back";
import { CHIP_MIN_H, FS, FS_BADGE, GAP, LIST_ROW_H, LIST_TIME_W, RADIUS } from "@/app/home/home-scale";
import { RESIDUAL_HUE } from "@/anchors/palette";
import type { CardFactors, CardView, LiveFactors } from "@/spotlight/types";
import type { KindId } from "@/spotlight/kinds";

/**
 * /spotlight 표(스펙 §7 · SP13) — 전 카드 점수순 + 행 펼침 요인 내역 + 종류별 조절 되돌리기 + 숨긴 카드 복구 + 기록 초기화.
 *
 * 행은 홈 "서재 소식" 목록 행과 같은 모양이다(스펙 §5 요소 11 — 48px 두 줄 · 오른쪽 시각 폭 56 · 왼쪽 3px 앵커 막대 0.6 ·
 * 가 본 것 흐림). 같은 카드를 두 화면이 다르게 그리면 "이게 그 카드인가"를 다시 맞춰야 한다. 치수는 home-scale 표 한 벌.
 * 행 DOM id = 카드 id: 홈 카드 ⋯ "왜 이 카드인가"가 /spotlight#<id>로 오면 그 행을 펼친다(브라우저가 그 자리로 스크롤한다).
 * 쓰기는 전부 apiCall → 성공이면 router.refresh()(서버 컴포넌트가 다시 읽는다), 실패는 인라인 문구(alias-table 관례).
 * 기록 초기화만 확인 한 번(window.confirm — 되돌릴 수 없는 일괄 삭제, author-identity-controls 관례).
 */

export type SpotlightRow = { view: CardView; factors: CardFactors; live: LiveFactors; score: number; feedScore: number; seenCount: number };
export type PrefRow = { kind: KindId; label: string; multiplier: number };
export type HiddenRow = { id: string; kindLabel: string; subject: string };

/** 기본 점수 요인(잡이 계산 — 스펙 §3 "요인" 첫 표)과 요청 시 요인(둘째 표) — 낱말은 스펙 표의 이름 그대로. */
const BASE_FACTORS: readonly (readonly [keyof CardFactors, string])[] = [
  ["kind", "종류"], ["magnitude", "크기"], ["rarity", "드묾"], ["distance", "거리"], ["verify", "확인 가치"],
];
const LIVE_FACTORS: readonly (readonly [keyof LiveFactors, string])[] = [
  ["freshness", "신선도"], ["seen", "본 횟수"], ["pref", "내 조절"], ["novelty", "안 가본 곳"],
];

/** 요인 값 표기 — 소수 둘째 자리 반올림, 뒤 0 없음(스펙 §7 예 "0.9 × 1.3 … = 0.36"). */
export function fmtFactor(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** 요인 내역 한 줄. 우변은 저장·계산된 최종 점수다(반올림한 요인을 다시 곱하지 않는다 — 표기 오차를 점수로 만들지 않게). */
export function factorLine(r: Pick<SpotlightRow, "factors" | "live" | "score">): string {
  const parts = [
    ...BASE_FACTORS.map(([k, label]) => `${label} ${fmtFactor(r.factors[k])}`),
    ...LIVE_FACTORS.map(([k, label]) => `${label} ${fmtFactor(r.live[k])}`),
  ];
  return `${parts.join(" × ")} = ${fmtFactor(r.score)}`;
}

/** 앵커 막대 폭(스펙 §5 요소 4·11 "왼쪽 3px")과 기본 불투명도(지금 떠 있는 행만 1.0 — 이 화면에는 떠 있는 행이 없다). */
const BAR_W = 3;
const BAR_OPACITY = 0.6;

const btn: React.CSSProperties = {
  fontSize: FS_BADGE, minHeight: CHIP_MIN_H, padding: `0 ${GAP.inner}px`, borderRadius: RADIUS,
  border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)", cursor: "pointer", flex: "0 0 auto",
};
const h2: React.CSSProperties = { fontSize: FS[1], margin: `${GAP.block}px 0 ${GAP.inner}px` };
const note: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)", margin: 0 };
const listReset: React.CSSProperties = { margin: 0, padding: 0, listStyle: "none" };

function CardRow(props: { row: SpotlightRow; now: number; open: boolean; onToggle: () => void }) {
  const { row, now, open, onToggle } = props;
  const v = row.view;
  const when = fmtRecent(new Date(v.occurredAt), now);
  const panelId = `factors-${v.id}`;
  return (
    <li id={v.id} style={{ borderBottom: "1px solid var(--border)" }}>
      <div style={{ display: "flex", alignItems: "stretch", height: LIST_ROW_H, boxSizing: "border-box", minWidth: 0 }}>
        <span aria-hidden style={{ width: BAR_W, flex: "0 0 auto", background: v.anchor?.hue ?? RESIDUAL_HUE, opacity: BAR_OPACITY }} />
        <Link
          href={withFrom(v.href, "/spotlight")}
          style={{
            flex: 1, minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "center",
            padding: `0 ${GAP.inner}px`, textDecoration: "none",
          }}
        >
          <span style={{ display: "flex", alignItems: "baseline", gap: GAP.inner, minWidth: 0 }}>
            <span
              title={v.subject}
              style={{
                flex: 1, minWidth: 0, fontSize: FS[0], whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                color: v.visited ? "var(--muted)" : "var(--text)", fontWeight: v.visited ? 400 : 600,
              }}
            >
              {v.subject}
            </span>
            <span
              title={when.abs}
              style={{ width: LIST_TIME_W, flex: "0 0 auto", textAlign: "right", fontSize: FS[0], color: "var(--muted)", fontVariantNumeric: "tabular-nums" }}
            >
              {when.text}
            </span>
          </span>
          <span style={{ fontSize: FS[0], color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {v.glyph} {v.kindLabel} {v.payload}
            {v.delta && <span style={{ color: v.delta.tone === "up" ? "var(--ok)" : "var(--err)" }}> {v.delta.text}</span>}
          </span>
        </Link>
        <span
          title="최종 점수(덱 기준 — 본 횟수 할인 포함)"
          style={{ alignSelf: "center", width: LIST_TIME_W, flex: "0 0 auto", textAlign: "right", fontSize: FS[0], color: "var(--muted)", fontVariantNumeric: "tabular-nums" }}
        >
          {fmtFactor(row.score)}
        </span>
        <button type="button" aria-expanded={open} aria-controls={panelId} onClick={onToggle} style={{ ...btn, alignSelf: "center", marginLeft: GAP.inner }}>
          내역
        </button>
      </div>
      {open && (
        <div id={panelId} style={{ padding: `${GAP.inner}px ${GAP.inner}px ${GAP.inner}px ${BAR_W + GAP.inner}px`, fontSize: FS[0], color: "var(--muted)" }}>
          <div style={{ fontVariantNumeric: "tabular-nums", color: "var(--text)" }}>{factorLine(row)}</div>
          <div>
            목록 점수(본 횟수 제외) {fmtFactor(row.feedScore)} · 노출 {row.seenCount}회
            {v.anchor ? ` · ${v.anchor.name}` : ""}
            {v.reason !== "" ? ` · ${v.reason}` : ""}
          </div>
        </div>
      )}
    </li>
  );
}

export function SpotlightTable(props: { rows: SpotlightRow[]; prefs: PrefRow[]; hidden: HiddenRow[]; now: number }) {
  const { rows, prefs, hidden, now } = props;
  const router = useRouter();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // 홈 카드 ⋯ "왜 이 카드인가"(스펙 §5 끝)는 /spotlight#<카드 id>로 온다 — 그 행을 펼친 채로 보여 준다.
  useEffect(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (id !== "") setOpen(new Set([id]));
  }, []);

  const toggle = (id: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function run(key: string, call: () => Promise<EntityApiResult<unknown>>) {
    if (busy) return;
    setBusy(key);
    setError(null);
    const r = await call();
    setBusy(null);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    router.refresh();
  }

  function resetAll() {
    if (!window.confirm("노출·클릭·방문 기록과 종류별 조절을 모두 지우고 숨긴 카드를 되살릴까요? 되돌릴 수 없습니다.")) return;
    void run("reset", () => apiCall("/api/spotlight/reset", "POST", {}));
  }

  return (
    <>
      <section aria-label="카드">
        {rows.length === 0 ? (
          <p style={note}>
            아직 카드가 없습니다 — 스포트라이트 잡이 서재의 변화와 발견을 모으면 여기에 점수순으로 쌓입니다(
            <Link href={withFrom("/status/jobs", "/spotlight")} style={{ color: "var(--link)" }}>잡 관리</Link>).
          </p>
        ) : (
          <ul style={{ ...listReset, borderTop: "1px solid var(--border)" }}>
            {rows.map((r) => (
              <CardRow key={r.view.id} row={r} now={now} open={open.has(r.view.id)} onToggle={() => toggle(r.view.id)} />
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="sp-prefs">
        <h2 id="sp-prefs" style={h2}>종류별 조절</h2>
        {prefs.length === 0 ? (
          <p style={note}>조절한 종류가 없습니다 — 홈 카드 ⋯ 메뉴의 &quot;덜 보기·더 보기&quot;가 여기에 남습니다.</p>
        ) : (
          <ul style={listReset}>
            {prefs.map((p) => (
              <li key={p.kind} style={{ display: "flex", alignItems: "center", gap: GAP.inner, fontSize: FS[0], minHeight: LIST_ROW_H }}>
                <span style={{ flex: 1 }}>{p.label}</span>
                <span style={{ fontVariantNumeric: "tabular-nums", color: "var(--muted)" }}>×{fmtFactor(p.multiplier)}</span>
                <button
                  type="button"
                  disabled={busy != null}
                  onClick={() => void run(`pref:${p.kind}`, () => apiCall("/api/spotlight/reset", "POST", { kind: p.kind }))}
                  style={btn}
                >
                  되돌리기
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="sp-hidden">
        <h2 id="sp-hidden" style={h2}>숨긴 카드</h2>
        {hidden.length === 0 ? (
          <p style={note}>숨긴 카드가 없습니다 — 홈 카드 ⋯ 메뉴의 &quot;이 카드 그만 보기&quot;가 여기에 남습니다.</p>
        ) : (
          <ul style={listReset}>
            {hidden.map((h) => (
              <li key={h.id} style={{ display: "flex", alignItems: "center", gap: GAP.inner, fontSize: FS[0], minHeight: LIST_ROW_H }}>
                <span style={{ color: "var(--muted)", flex: "0 0 auto" }}>{h.kindLabel}</span>
                <span style={{ flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{h.subject}</span>
                <button
                  type="button"
                  disabled={busy != null}
                  onClick={() => void run(`restore:${h.id}`, () => apiCall("/api/spotlight/feedback", "POST", { cardId: h.id, action: "restore" }))}
                  style={btn}
                >
                  복구
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="sp-reset">
        <h2 id="sp-reset" style={h2}>기록</h2>
        <p style={note}>
          노출·클릭·방문 기록은 본 횟수 할인과 &quot;안 가본 곳&quot;의 재료입니다. 검증용 창에서는 개발자 도구에서
          localStorage의 po:nolog를 1로 두면 기록하지 않습니다.
        </p>
        <button type="button" disabled={busy != null} onClick={resetAll} style={{ ...btn, marginTop: GAP.inner }}>
          기록 초기화
        </button>
      </section>

      {error && <p role="alert" style={{ ...note, color: "var(--err)", marginTop: GAP.inner }}>{error}</p>}
    </>
  );
}
```

`src/app/spotlight/page.tsx`:

```tsx
import Link from "next/link";
import { db } from "@/db/client";
import { loadScoredCards, toCardViews } from "@/spotlight/load";
import { listCards, loadPrefs, loadVisits } from "@/spotlight/store";
import { cardText } from "@/spotlight/text";
import { KIND_IDS, KIND_META } from "@/spotlight/kinds";
import type { ScoredCard } from "@/spotlight/types";
import { cmpStr } from "@/lib/cmp";
import { backLabel, backTarget } from "@/app/nav-back";
import { tFull } from "@/app/terms";
import { FS, GAP } from "@/app/home/home-scale";
import { SpotlightTable, type HiddenRow, type PrefRow, type SpotlightRow } from "./spotlight-table";

// 스포트라이트 점수 내역 /spotlight(2026-10-02 홈 재설계 §7 · SP13) — 가중치를 데이터로 학습하지 않으니 사람이 보고 조정하는 곳.
// 전 카드(active)를 최종 점수(덱 기준 — 본 횟수 할인 포함) 순으로, 홈 목록 행과 같은 모양으로 그리고 행을 펼치면 요인 내역이 나온다.
// 아래에 종류별 조절(되돌리기)·숨긴 카드(복구)·기록 초기화. 진입점: ⌘K · 홈 카드 ⋯ "왜 이 카드인가"(#카드 id) · 홈 목록 "모두 보기".
// force-dynamic: 조절·복구·초기화 뒤 router.refresh()가 이 페이지를 다시 읽는다. loading/error는 루트 관례 그대로.
export const dynamic = "force-dynamic";

/** 점수순 — 최종 점수 내림, 동점은 최근 것(덱 첫 장 규칙과 같은 편), 그다음 id(결정론 — cmpStr). */
function byScore(a: ScoredCard, b: ScoredCard): number {
  return b.score - a.score || b.occurredAt.getTime() - a.occurredAt.getTime() || cmpStr(a.id, b.id);
}

export default async function SpotlightPage(props: { searchParams: Promise<{ from?: string }> }) {
  // ?from= 수신(nav-back 규약) — ⌘K·홈에서 온 곳으로 1단계 복귀, 없으면 홈.
  const back = backTarget((await props.searchParams).from, "/");
  const now = new Date();
  const [scored, visits, prefs, dismissed] = await Promise.all([
    loadScoredCards(db, now),
    loadVisits(db),
    loadPrefs(db),
    listCards(db, { statuses: ["dismissed"] }),
  ]);
  const ranked = [...scored].sort(byScore);
  const views = await toCardViews(db, ranked, visits); // 입력 순서 그대로 — views[i]가 ranked[i]의 화면형
  const rows: SpotlightRow[] = ranked.map((c, i) => ({
    view: views[i], factors: c.factors, live: c.live, score: c.score, feedScore: c.feedScore, seenCount: c.seenCount,
  }));
  // 조절 현황은 종류 표 순서(KIND_IDS — 갈래별로 모인다). 배수 1.0으로 돌아온 행도 기록이 있는 한 보인다(되돌리기로 지운다).
  const prefRows: PrefRow[] = KIND_IDS.filter((k) => prefs.has(k)).map((k) => ({ kind: k, label: KIND_META[k].label, multiplier: prefs.get(k)! }));
  // 숨긴 카드는 최근에 숨긴 것부터 — 화면이 쓰는 칸만 내린다(payload jsonb 전문을 RSC 페이로드에 싣지 않는다).
  const hidden: HiddenRow[] = [...dismissed]
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || cmpStr(a.id, b.id))
    .map((c) => ({ id: c.id, kindLabel: KIND_META[c.kind].label, subject: cardText(c).subject }));

  return (
    <main style={{ maxWidth: 860, margin: "0 auto", padding: "1rem", display: "flex", flexDirection: "column", gap: GAP.inner }}>
      <div>
        <Link href={back} style={{ fontSize: FS[0], color: "var(--link)", textDecoration: "none" }}>{backLabel(back)}</Link>
        <h1 style={{ marginBottom: 4 }}>
          {tFull("spotlight")} <span style={{ color: "var(--muted)" }}>{rows.length}</span>
        </h1>
        <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 0 }}>
          홈 스포트라이트와 서재 소식이 고르는 카드 전부를 점수순으로 봅니다. 점수 = 종류 기본값 × 크기 × 드묾 × 거리 × 확인 가치(잡이
          계산) × 신선도 × 본 횟수 × 내 조절 × 안 가본 곳(지금 계산). [내역]을 누르면 요인이 펼쳐집니다. 가중치는 학습하지 않으니 여기서
          보고 종류별로 조절합니다.
        </p>
      </div>
      <SpotlightTable rows={rows} prefs={prefRows} hidden={hidden} now={now.getTime()} />
    </main>
  );
}
```

- [ ] **Step 17: 통과 확인** — Run: `npx vitest run tests/home/spotlight-page-structure.test.tsx tests/api/palette-route.test.ts tests/home/terms.test.ts tests/home/nav-back.test.ts tests/home/api-call.test.ts` 다음 `npx tsc --noEmit` · Expected: PASS · tsc 오류 0

- [ ] **Step 18: 커밋**

```bash
printf '%s\n' \
  'feat(spotlight): 요청 시점 로더 · 기록 API 5종 · /spotlight 점수 내역' \
  '' \
  'load.ts — 카드·조절·방문을 한 번 읽어 scoreLive → buildDeck/buildFeed → CardView(앵커 이름·색 · 문장 · 장당 시간 · 가 봤나).' \
  '앵커 이름은 listAnchors + 엔티티 이름(대상 없음은 범례와 같은 자리표시 MISSING_NAME), loadPaperAnchors는 부르지 않는다.' \
  'API: GET deck · POST seen(없는 카드는 세지 않음)·click·feedback(less·more = 종류 조절, dismiss·restore)·reset({} 전부 · {kind} 조절만).' \
  '본문 오류 400 · 없는 카드 404 { error: not_found, message: 카드 없음 }.' \
  '/spotlight — 홈 목록 행과 같은 모양(home-scale LIST_ROW_H 48 · LIST_TIME_W 56)으로 전 카드 점수순, 행 펼침 요인 내역,' \
  '종류별 조절 되돌리기 · 숨긴 카드 복구 · 기록 초기화(확인 1회). 시각 표기 fmtRecent(7일 이내 상대) 한 벌.' \
  'terms spotlight·pending · nav-back /spotlight · ⌘K 항목.' \
  '' \
  'Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>' \
  > .superpowers/sdd/plan-home-spotlight/cm-T8.txt
git add src/spotlight/load.ts src/anchors/load.ts \
  src/app/api/spotlight/shared.ts src/app/api/spotlight/deck/route.ts src/app/api/spotlight/seen/route.ts \
  src/app/api/spotlight/click/route.ts src/app/api/spotlight/feedback/route.ts src/app/api/spotlight/reset/route.ts \
  src/app/spotlight/page.tsx src/app/spotlight/spotlight-table.tsx \
  src/app/home/home-scale.ts src/app/format-time.ts src/app/terms.ts src/app/nav-back.ts src/app/api/palette/route.ts \
  tests/spotlight/load.test.ts tests/api/spotlight-routes.test.ts tests/home/spotlight-page-structure.test.tsx \
  tests/home/home-scale.test.ts tests/home/format-time.test.ts tests/api/palette-route.test.ts
git commit -F .superpowers/sdd/plan-home-spotlight/cm-T8.txt
```

---

### Task 9: 경보 로더

스펙 §6을 옮긴다. 홈 맨 위 경보 줄의 재료다. 카드가 아니라 **요청 시점에** 가벼운 질의로 이상을 모으고, 가장 심각한 것 하나 + "외 N건"을 돌려준다. 이상이 없으면 `null`(줄 자체가 없다). 화면(`alert-row.tsx`)은 Task 11이 그린다.

**Files:**
- Create: `src/spotlight/alerts.ts`
- Modify: `src/jobs/status-vocab.ts`(`FAILING_STATUSES` 이사 — 실패 판정 어휘 한 벌) · `src/app/status/jobs/labels.ts`(로컬 `FAILING_STATUSES`를 지우고 status-vocab에서 import)
- Test: `tests/spotlight/alerts.test.ts`

**Interfaces:**
- Consumes:
  - `@/jobs/view`: `daemonLockHeld(db): Promise<boolean>` · `pausedUntilOf(llm: LlmPolicy, provider, now): Date | null`
  - `@/jobs/heartbeat`: `loadHeartbeat(db): Promise<{ startedAt; tickAt } | null>` · `tickStale(lockHeld, tickAt, now): boolean`
  - `@/jobs/policy`: `loadJobPolicyRows(db)`(select만 — INSERT 없음)
  - `@/jobs/registry-meta`: `JOB_META`·`JOB_ORDER`(Task 7 뒤 14잡) · `@/jobs/llm-vocab`: `LLM_PROVIDERS`
  - `@/app/format-time`: `fmtAbs`·`fmtDate`·`fmtSpan`
- Produces(골격 그대로 + 상수 하나):
  ```ts
  export type HomeAlert = { severity: "action" | "info"; label: string; text: string; href: string; more: number };
  export function pickAlert(found: Omit<HomeAlert, "more">[]): HomeAlert | null;
  export async function loadHomeAlert(db: Db, now: Date): Promise<HomeAlert | null>;
  export const ALERT_LABEL: { daemonDown: "데몬 정지"; failing: "실패 중"; ingestFailed: "수집 실패"; info: "참고" };
  ```
  화면은 `● {label} — {text}` + 링크 1개(`href`) + (more > 0이면) "외 {more}건"으로 그린다(Task 11). 색은 severity로 고른다(action `--err` · info `--accent-gold`).
  - `src/jobs/status-vocab.ts`: `export const FAILING_STATUSES: readonly JobRunStatus[]`

**배경(구현자가 모르는 것):**
- 금지(스펙 §6): `loadJobsState`(잡 13~14개를 순서대로 읽고 웹 풀을 오래 잡는다)와 `loadLlmPolicy`(`src/jobs/policy.ts:129` — 행이 없으면 **INSERT**한다)를 부르지 않는다. 홈 요청이 DB에 쓰면 안 된다. `llm_policy`는 `db.select().from(llmPolicy).where(eq(llmPolicy.id, "default"))`로 직접 읽고, 행이 없으면 정지도 없다.
- 데몬 잠금: `src/jobs/view.ts:180 daemonLockHeld` — `pg_locks`에서 advisory 키 7101(`NOTE_RUNNER_LOCK_KEY`)이 granted인지 센다. 테스트는 `tests/jobs/view.test.ts:36`처럼 `select pg_try_advisory_lock(7101)`로 쥔다(PGlite 한 세션이라 같은 연결의 잠금이 보인다).
- 맥박: `src/jobs/heartbeat.ts` `loadHeartbeat`(행 없으면 null) · `markDaemonStart(db, now)`(테스트 시드) · `TICK_STALE_MS = 30초 × 3 = 90초` · `tickStale(held, tickAt, now)`는 잠금이 없으면 false(정지는 지연이 아니다).
- 정지: `src/jobs/view.ts:188 pausedUntilOf(llm, provider, now)` — 지난 시각은 정지가 아니다(null). 테스트 시드는 `pauseProvider(db, provider, until)`(`src/jobs/policy.ts:183` — 이건 쓰기라 테스트에서만).
- 실패 판정: `src/app/status/jobs/labels.ts:208-210`의 `FAILING_STATUSES = ["failed", "aborted"]`와 `failingJobsView`(223행)가 /status/jobs 띠의 "실패 중"이다. 입력이 `loadJobsState`의 잡 행이라 여기서는 못 쓴다. 대신 **같은 어휘**를 공유하도록 상수를 순수 모듈 `src/jobs/status-vocab.ts`(import는 `type JobRunStatus`뿐 — 클라가 읽는 파일)로 옮기고 두 곳이 import한다.
  - "켜진 잡" = `job_policy.enabled`, 행이 없으면 `JOB_META[id].defaults.enabled`(`src/jobs/policy.ts:113 resolveJobPolicy`와 같은 규칙). `loadJobPolicyRows`(`policy.ts:138`)는 select만 한다.
  - "최근 종결 회차" = 잡별 `finished_at is not null`인 행 중 `started_at`이 가장 늦은 것(`view.ts:313` jobRow의 `lastRow`와 같은 정의 — 미완 행은 회차 결과가 아니다). 한 질의: `db.selectDistinctOn([jobRuns.job], …).orderBy(jobRuns.job, desc(jobRuns.startedAt))`(drizzle 0.45 pg — 저장소에서 처음 쓰지만 `node_modules/drizzle-orm/pg-core/db.d.ts`에 있다).
  - "마지막 성공" = 같은 방식으로 `status = 'ok' ∧ finished_at is not null`(`src/ops/job-runs.ts:24 isOkRun`과 같은 술어)인 최신 행의 `started_at`을 `fmtDate`("MM-DD")로.
  - `job_runs.job`에는 은퇴한 이름(weekly·evolution·notes·judge)도 있다 — `inArray(jobRuns.job, 켜진 잡 id)`로 거르면 저절로 빠진다.
  - 알려진 성질: 데몬 재시작이 좌초 행을 aborted로 닫으므로, 도중에 끊긴 잡은 다음 회차가 끝날 때까지 "실패 중"으로 보인다 — /status/jobs 띠와 같은 판정이다(어휘를 공유하는 이유).
- 수집 실패 논문 수: `/status`의 `failedPapers`(`src/ops/status-data.ts:233-254`)는 `ingest_jobs.status='failed'` 행을 논문별로 묶은 것이다(논문 cascade 삭제라 조인 없이 같다). 여기서는 수만 필요하므로 `countDistinct(ingestJobs.paperId)` 한 질의.
- 시각 표기는 `src/app/format-time.ts` 한 벌: `fmtAbs`("MM-DD HH:mm") · `fmtDate`("MM-DD") · `fmtSpan`("4분"). 로컬 시각 기준이고 vitest는 `TZ=UTC`라 테스트는 `new Date(y, m, d, h, mi)` 로컬 생성자로 심는다.
- 경보 문구(스펙 §6 표의 예 그대로):

  | 등급 | label | text | href |
  |---|---|---|---|
  | action | 데몬 정지 | `데몬이 멈춰 있습니다 · 마지막 틱 10-01 21:03`(맥박 없으면 `데몬이 멈춰 있습니다`) | `/status/jobs` |
  | action | 실패 중 | `개념 큐레이션 · 마지막 성공 09-26`(성공 없으면 `· 성공 기록 없음`) — 잡마다 한 건 | `/status/jobs` |
  | action | 수집 실패 | `논문 2편` | `/status` |
  | info | 참고 | `데몬 응답이 늦습니다 · 틱 4분 전` | `/status/jobs` |
  | info | 참고 | `claude 한도 정지 · 14:00 자동 재개`(오늘이 아니면 `10-03 09:00`) | `/status/jobs` |

- `pickAlert` 순서: action 먼저. 같은 action 안은 표 순서(데몬 정지 → 실패 중 → 수집 실패), 같은 낱말끼리·info끼리는 입력 순서(정렬은 안정 정렬 — `Array.prototype.sort`는 ES2019부터 안정). `more` = 나머지 건수.
- 이 태스크는 묶음 2(브랜치 `home-d`)에서 Task 7(잡 `spotlight`) 병합 뒤에 돈다 — `JOB_ORDER`는 14개다. 테스트는 잡 수를 단언하지 않는다.

- [ ] **Step 1: 실패하는 테스트 작성**

`tests/spotlight/alerts.test.ts`:

```ts
/**
 * 홈 경보 줄(스펙 §6 · SP2 "알아야 할 것은 회전시키지 않는다") — 카드가 아니라 요청 시점의 가벼운 질의.
 * ① pickAlert(순수): 등급(action 먼저) · 같은 등급은 §6 표 순서 · "외 N건".
 * ② loadHomeAlert: 표 5행 각각이 서는가 · 정상이면 null · llm_policy를 만들지 않는다(loadLlmPolicy 금지 — 홈 요청은 쓰지 않는다).
 * ③ 실패 판정 어휘는 /status/jobs 띠(failingJobsView)와 한 벌(status-vocab FAILING_STATUSES).
 * 시계는 로컬 생성자로 고정한다 — 표기(fmtAbs·fmtDate)가 로컬 시각이다.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { ingestJobs, jobPolicy, jobRuns, llmPolicy, NOTE_RUNNER_LOCK_KEY, papers } from "@/db/schema";
import { markDaemonStart } from "@/jobs/heartbeat";
import { pauseProvider } from "@/jobs/policy";
import { FAILING_STATUSES } from "@/jobs/status-vocab";
import { ALERT_LABEL, loadHomeAlert, pickAlert, type HomeAlert } from "@/spotlight/alerts";

const NOW = new Date(2026, 9, 2, 10, 0); // 로컬 2026-10-02 10:00
const at = (mo: number, d: number, h: number, mi = 0) => new Date(2026, mo - 1, d, h, mi);
const lock = (db: TestDb) => db.execute(sql`select pg_try_advisory_lock(${sql.raw(String(NOTE_RUNNER_LOCK_KEY))})`);
/** 정상 데몬 — 잠금 + 방금 찍은 맥박. 다른 이상만 보려는 테스트의 바탕. */
async function healthy(db: TestDb) {
  await lock(db);
  await markDaemonStart(db, new Date(NOW.getTime() - 10_000));
}
const a = (severity: HomeAlert["severity"], label: string, text = label): Omit<HomeAlert, "more"> => ({ severity, label, text, href: "/x" });

describe("실패 판정 어휘 한 벌", () => {
  it("FAILING_STATUSES = failed·aborted, /status/jobs 띠(labels.ts)도 이것을 import한다", () => {
    expect([...FAILING_STATUSES]).toEqual(["failed", "aborted"]);
    const labels = fs.readFileSync(path.join(process.cwd(), "src/app/status/jobs/labels.ts"), "utf8");
    expect(labels).toMatch(/import \{[^}]*FAILING_STATUSES[^}]*\} from "@\/jobs\/status-vocab"/);
    expect(labels).not.toContain("const FAILING_STATUSES");
  });
});

describe("pickAlert(순수)", () => {
  it("없으면 null · 한 건이면 more 0", () => {
    expect(pickAlert([])).toBeNull();
    expect(pickAlert([a("info", ALERT_LABEL.info)])).toEqual({ ...a("info", ALERT_LABEL.info), more: 0 });
  });
  it("action이 info보다 먼저 — 입력 순서와 무관", () => {
    const r = pickAlert([a("info", ALERT_LABEL.info), a("action", ALERT_LABEL.ingestFailed)]);
    expect(r).toMatchObject({ severity: "action", label: ALERT_LABEL.ingestFailed, more: 1 });
  });
  it("같은 action은 §6 표 순서(데몬 정지 → 실패 중 → 수집 실패) · 같은 낱말끼리는 입력 순서", () => {
    const found = [
      a("action", ALERT_LABEL.ingestFailed),
      a("action", ALERT_LABEL.failing, "B"),
      a("action", ALERT_LABEL.failing, "A"),
      a("action", ALERT_LABEL.daemonDown),
    ];
    expect(pickAlert(found)).toMatchObject({ label: ALERT_LABEL.daemonDown, more: 3 });
    expect(pickAlert(found.slice(0, 3))).toMatchObject({ label: ALERT_LABEL.failing, text: "B", more: 2 });
  });
  it("info끼리는 입력 순서(틱 지연이 한도 정지보다 앞 — 로더가 표 순서로 넣는다)", () => {
    expect(pickAlert([a("info", ALERT_LABEL.info, "틱"), a("info", ALERT_LABEL.info, "한도")])).toMatchObject({ text: "틱", more: 1 });
  });
});

describe("loadHomeAlert", () => {
  it("빈 DB(데몬 없음) — 데몬 정지 한 건 · 맥박 기록이 없으면 시각을 붙이지 않는다 · llm_policy 행을 만들지 않는다", async () => {
    const db = await createTestDb();
    expect(await loadHomeAlert(db, NOW)).toEqual({
      severity: "action", label: ALERT_LABEL.daemonDown, text: "데몬이 멈춰 있습니다", href: "/status/jobs", more: 0,
    });
    expect(await db.select().from(llmPolicy)).toEqual([]);
  });

  it("정상(잠금 + 새 맥박 + 실패·정지 없음) — null(줄 자체가 없다)", async () => {
    const db = await createTestDb();
    await healthy(db);
    expect(await loadHomeAlert(db, NOW)).toBeNull();
  });

  it("데몬 정지 — 마지막 틱 시각(MM-DD HH:mm)", async () => {
    const db = await createTestDb();
    await markDaemonStart(db, at(10, 1, 21, 3));
    expect(await loadHomeAlert(db, NOW)).toMatchObject({ label: ALERT_LABEL.daemonDown, text: "데몬이 멈춰 있습니다 · 마지막 틱 10-01 21:03" });
  });

  it("틱 지연(잠금은 있는데 맥박이 90초 넘게 멎음) — 참고 · 경과", async () => {
    const db = await createTestDb();
    await lock(db);
    await markDaemonStart(db, new Date(NOW.getTime() - 4 * 60_000));
    expect(await loadHomeAlert(db, NOW)).toEqual({
      severity: "info", label: ALERT_LABEL.info, text: "데몬 응답이 늦습니다 · 틱 4분 전", href: "/status/jobs", more: 0,
    });
  });

  it("실패 중 — 켜진 잡의 최근 **종결** 회차가 failed·aborted · 마지막 성공 날짜 · JOB_ORDER 순 · 꺼진 잡·회복한 잡·blocked는 아니다", async () => {
    const db = await createTestDb();
    await healthy(db);
    await db.insert(jobPolicy).values({ jobId: "github", enabled: false });
    const done = (h: number) => ({ finishedAt: new Date(at(10, 1, h).getTime() + 60_000) });
    await db.insert(jobRuns).values([
      // curate: 09-26 성공 → 10-01 실패 → 지금 도는 열린 행(미완은 회차 결과가 아니다)
      { job: "curate", status: "ok", startedAt: at(9, 26, 10), finishedAt: at(9, 26, 10, 5) },
      { job: "curate", status: "failed", startedAt: at(10, 1, 10), ...done(10) },
      { job: "curate", status: "partial", startedAt: at(10, 2, 9), finishedAt: null },
      // enrich: 성공 기록 없이 좌초
      { job: "enrich", status: "aborted", startedAt: at(10, 1, 8), ...done(8) },
      // github: 실패지만 꺼 둔 잡
      { job: "github", status: "failed", startedAt: at(10, 1, 7), ...done(7) },
      // cwc: 실패 뒤 회복
      { job: "cwc", status: "failed", startedAt: at(9, 30, 7), finishedAt: at(9, 30, 7, 1) },
      { job: "cwc", status: "ok", startedAt: at(10, 1, 6), ...done(6) },
      // s2: 한도(blocked)는 고장이 아니다
      { job: "s2", status: "blocked", startedAt: at(10, 1, 5), ...done(5) },
    ]);
    const r = await loadHomeAlert(db, NOW);
    // JOB_ORDER에서 enrich가 curate보다 앞이다.
    expect(r).toEqual({ severity: "action", label: ALERT_LABEL.failing, text: "절 보강 · 성공 기록 없음", href: "/status/jobs", more: 1 });
    await db.update(jobPolicy).set({ enabled: true }); // github도 켜면 한 건 더
    await db.insert(jobPolicy).values({ jobId: "enrich", enabled: false });
    expect(await loadHomeAlert(db, NOW)).toEqual({
      severity: "action", label: ALERT_LABEL.failing, text: "개념 큐레이션 · 마지막 성공 09-26", href: "/status/jobs", more: 1,
    });
  });

  it("수집 실패 — 실패한 수집 스텝이 있는 논문 수(스텝 여럿이어도 한 편)", async () => {
    const db = await createTestDb();
    await healthy(db);
    const [p1, p2] = await db.insert(papers).values([{ title: "A" }, { title: "B" }]).returning();
    await db.insert(ingestJobs).values([
      { paperId: p1.id, step: "extract", status: "failed" },
      { paperId: p1.id, step: "embed", status: "failed" },
      { paperId: p2.id, step: "fetch_pdf", status: "failed" },
      { paperId: p2.id, step: "metadata", status: "done" },
    ]);
    expect(await loadHomeAlert(db, NOW)).toEqual({
      severity: "action", label: ALERT_LABEL.ingestFailed, text: "논문 2편", href: "/status", more: 0,
    });
  });

  it("공급자 한도 정지 — 오늘이면 시:분, 아니면 날짜까지 · 지난 시각은 정지가 아니다", async () => {
    const db = await createTestDb();
    await healthy(db);
    await pauseProvider(db, "claude", at(10, 2, 14));
    await pauseProvider(db, "codex", at(10, 3, 9));
    expect(await loadHomeAlert(db, NOW)).toEqual({
      severity: "info", label: ALERT_LABEL.info, text: "claude 한도 정지 · 14:00 자동 재개", href: "/status/jobs", more: 1,
    });
    await pauseProvider(db, "claude", at(10, 2, 9)); // 이미 지났다
    expect(await loadHomeAlert(db, NOW)).toMatchObject({ text: "codex 한도 정지 · 10-03 09:00 자동 재개", more: 0 });
  });

  it("여러 건 — 가장 심각한 것 + 외 N건(데몬 정지 > 실패 중 > 정지)", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values({ job: "curate", status: "failed", startedAt: at(10, 1, 10), finishedAt: at(10, 1, 10, 1) });
    await pauseProvider(db, "claude", at(10, 2, 14));
    expect(await loadHomeAlert(db, NOW)).toMatchObject({ label: ALERT_LABEL.daemonDown, more: 2 });
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/spotlight/alerts.test.ts` · Expected: FAIL(`@/spotlight/alerts` 모듈 없음 · `FAILING_STATUSES` export 없음)

- [ ] **Step 3: 구현 — 실패 어휘 이사**

`src/jobs/status-vocab.ts` — 파일 끝(`TONE_COLOR` 뒤)에 추가:

```ts
/** "실패 중"으로 세는 회차 결과 — 실패와 좌초(재시작이 닫은 회차). 연속 실패 셈(job-runs failureStreakOf)과 같은 편
 *  가르기다: blocked는 한도라 고장이 아니고, partial은 다음 틱이 이어 간다. /status/jobs 띠(labels.ts failingJobsView)와
 *  홈 경보 줄(src/spotlight/alerts.ts)이 이 한 벌을 읽는다 — 두 화면이 같은 잡을 다르게 부르지 않게. */
export const FAILING_STATUSES: readonly JobRunStatus[] = ["failed", "aborted"];
```

`src/app/status/jobs/labels.ts` — 208~210행의 주석 두 줄과 `const FAILING_STATUSES: readonly JobRunStatus[] = ["failed", "aborted"];`를 지우고, 23행 import를 바꾼다:

```ts
import { FAILING_STATUSES, IN_PROGRESS_VOCAB, STATUS_VOCAB, TONE_COLOR } from "@/jobs/status-vocab";
```

(`failingJobsView`의 `FAILING_STATUSES.includes(...)`는 그대로 — 이름이 같다. `JobRunStatus` import는 `doneStatusView`·`runStatusView`가 계속 쓴다.)

- [ ] **Step 4: 구현 — 경보 로더**

`src/spotlight/alerts.ts`:

```ts
/**
 * 홈 경보 줄(스펙 §6 · SP2) — 카드가 아니라 요청 시점 로더. 이상이 없으면 null(줄 자체가 없다 — 정상일 때 조용하게).
 * 여러 건이면 가장 심각한 것 하나 + "외 N건"(전역 사항은 한 화면에 1개, 행동 1개).
 *
 * 가벼운 질의만(스펙 §6): loadJobsState는 잡마다 질의 2~3개를 순서대로 돌려 웹 풀을 오래 잡고, loadLlmPolicy는 행이 없으면
 * INSERT한다 — 홈 요청이 DB에 쓰면 안 된다. 그래서 여기서는
 *   · 데몬 = view.daemonLockHeld(pg_locks 한 줄) + heartbeat 한 행(데몬 칸 loadDaemonView와 같은 두 사실, lastWork 질의는 뺀다)
 *   · 실패 중 = 잡별 최근 종결 회차를 DISTINCT ON 한 질의 + (실패한 잡만) 마지막 성공 한 질의
 *   · 수집 실패 = ingest_jobs failed의 논문 수 한 질의
 *   · 한도 정지 = llm_policy 직접 select(행이 없으면 정지도 없다)
 * 판정 술어는 화면들과 한 벌이다: 실패 어휘 status-vocab FAILING_STATUSES(/status/jobs 띠) · 틱 지연 heartbeat.tickStale ·
 * 정지 view.pausedUntilOf(지난 시각은 정지가 아니다) · 켜짐 = 잡 행 enabled, 없으면 메타 기본(policy.resolveJobPolicy와 같은 규칙).
 */
import { and, countDistinct, desc, eq, inArray, isNotNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { ingestJobs, jobRuns, llmPolicy } from "@/db/schema";
import { daemonLockHeld, pausedUntilOf } from "@/jobs/view";
import { loadHeartbeat, tickStale } from "@/jobs/heartbeat";
import { loadJobPolicyRows } from "@/jobs/policy";
import { JOB_META, JOB_ORDER } from "@/jobs/registry-meta";
import { FAILING_STATUSES } from "@/jobs/status-vocab";
import { LLM_PROVIDERS } from "@/jobs/llm-vocab";
import type { JobId } from "@/jobs/ids";
import { fmtAbs, fmtDate, fmtSpan } from "@/app/format-time";

export type HomeAlert = { severity: "action" | "info"; label: string; text: string; href: string; more: number };

/** 등급 낱말(스펙 §5 요소 2 — 색만으로 전달하지 않는다, 낱말 병기). */
export const ALERT_LABEL = { daemonDown: "데몬 정지", failing: "실패 중", ingestFailed: "수집 실패", info: "참고" } as const;

/** 같은 action 안의 순서 = 스펙 §6 표 순서. 표에 없는 낱말은 그 뒤(입력 순서). */
const ACTION_ORDER: readonly string[] = [ALERT_LABEL.daemonDown, ALERT_LABEL.failing, ALERT_LABEL.ingestFailed];
const JOBS_HREF = "/status/jobs";

function rank(a: Omit<HomeAlert, "more">): number {
  if (a.severity !== "action") return ACTION_ORDER.length + 1;
  const i = ACTION_ORDER.indexOf(a.label);
  return i < 0 ? ACTION_ORDER.length : i;
}

/** 순수 — action 먼저, 같은 등급은 표 순서, 같은 자리끼리는 입력 순서(안정 정렬). */
export function pickAlert(found: Omit<HomeAlert, "more">[]): HomeAlert | null {
  if (found.length === 0) return null;
  const [top] = [...found].sort((x, y) => rank(x) - rank(y));
  return { ...top, more: found.length - 1 };
}

/** 켜진 잡 중 최근 종결 회차가 실패·좌초인 것(JOB_ORDER 순) + 그 잡의 마지막 성공 시각. */
async function failingJobs(db: Db): Promise<{ id: JobId; lastOkAt: Date | null }[]> {
  const rows = await loadJobPolicyRows(db); // select만 — 행이 없으면 메타 기본값(INSERT 없음)
  const enabled = JOB_ORDER.filter((id) => rows[id]?.enabled ?? JOB_META[id].defaults.enabled);
  if (enabled.length === 0) return [];
  // 미완 행(finished_at null)은 "도는 중"이지 회차 결과가 아니다 — 잡 표의 "마지막"과 같은 규칙.
  const last = await db
    .selectDistinctOn([jobRuns.job], { job: jobRuns.job, status: jobRuns.status })
    .from(jobRuns)
    .where(and(isNotNull(jobRuns.finishedAt), inArray(jobRuns.job, enabled)))
    .orderBy(jobRuns.job, desc(jobRuns.startedAt));
  const lastStatus = new Map(last.map((r) => [r.job, r.status] as const));
  const failing = enabled.filter((id) => {
    const s = lastStatus.get(id);
    return s != null && FAILING_STATUSES.includes(s);
  });
  if (failing.length === 0) return [];
  // 마지막 성공 = 종결된 ok(ops/job-runs isOkRun과 같은 술어).
  const oks = await db
    .selectDistinctOn([jobRuns.job], { job: jobRuns.job, startedAt: jobRuns.startedAt })
    .from(jobRuns)
    .where(and(eq(jobRuns.status, "ok"), isNotNull(jobRuns.finishedAt), inArray(jobRuns.job, failing)))
    .orderBy(jobRuns.job, desc(jobRuns.startedAt));
  const okAt = new Map(oks.map((r) => [r.job, r.startedAt] as const));
  return failing.map((id) => ({ id, lastOkAt: okAt.get(id) ?? null }));
}

/** 정지 해제 시각 — 오늘이면 "14:00", 아니면 "10-03 09:00"(날짜가 다르면 시:분만으로는 언제인지 모른다). */
function resumeClock(until: Date, now: Date): string {
  const abs = fmtAbs(until);
  return fmtDate(until) === fmtDate(now) ? abs.slice(6) : abs;
}

export async function loadHomeAlert(db: Db, now: Date): Promise<HomeAlert | null> {
  const found: Omit<HomeAlert, "more">[] = [];

  // ① 데몬 — 잠금이 없으면 정지(행동 필요), 잠금은 있는데 맥박이 멎었으면 지연(참고, 아래 ④에서 넣는다 — 표 순서).
  const held = await daemonLockHeld(db);
  const beat = await loadHeartbeat(db);
  if (!held) {
    found.push({
      severity: "action", label: ALERT_LABEL.daemonDown, href: JOBS_HREF,
      text: beat ? `데몬이 멈춰 있습니다 · 마지막 틱 ${fmtAbs(beat.tickAt)}` : "데몬이 멈춰 있습니다",
    });
  }

  // ② 실패 중 — 잡마다 한 건(가장 앞 잡이 줄에 서고 나머지는 "외 N건"으로 센다).
  for (const f of await failingJobs(db)) {
    found.push({
      severity: "action", label: ALERT_LABEL.failing, href: JOBS_HREF,
      text: `${JOB_META[f.id].label} · ${f.lastOkAt ? `마지막 성공 ${fmtDate(f.lastOkAt)}` : "성공 기록 없음"}`,
    });
  }

  // ③ 수집 실패 — /status failedPapers와 같은 모집단(ingest_jobs failed를 논문으로 묶은 수).
  const [{ n }] = await db.select({ n: countDistinct(ingestJobs.paperId) }).from(ingestJobs).where(eq(ingestJobs.status, "failed"));
  if (n > 0) found.push({ severity: "action", label: ALERT_LABEL.ingestFailed, text: `논문 ${n}편`, href: "/status" });

  // ④ 틱 지연(참고).
  if (beat && tickStale(held, beat.tickAt, now)) {
    found.push({
      severity: "info", label: ALERT_LABEL.info, href: JOBS_HREF,
      text: `데몬 응답이 늦습니다 · 틱 ${fmtSpan(now.getTime() - beat.tickAt.getTime())} 전`,
    });
  }

  // ⑤ 공급자 한도 정지(참고) — llm_policy는 읽기만(loadLlmPolicy는 행이 없으면 만든다).
  const [llm] = await db.select().from(llmPolicy).where(eq(llmPolicy.id, "default"));
  if (llm) {
    for (const p of LLM_PROVIDERS) {
      const until = pausedUntilOf(llm, p, now);
      if (until) found.push({ severity: "info", label: ALERT_LABEL.info, href: JOBS_HREF, text: `${p} 한도 정지 · ${resumeClock(until, now)} 자동 재개` });
    }
  }

  return pickAlert(found);
}
```

- [ ] **Step 5: 통과 확인** — Run: `npx vitest run tests/spotlight/alerts.test.ts tests/home/jobs-labels.test.ts tests/home/jobs-status-strip-render.test.tsx tests/home/status-jobs-structure.test.ts tests/jobs/registry-meta.test.ts` 다음 `npx tsc --noEmit` · Expected: PASS · tsc 오류 0(`countDistinct`는 `number`로 매핑된다 — 아니면 `Number(n)`으로 감싼다)

- [ ] **Step 6: 커밋**

```bash
printf '%s\n' \
  'feat(spotlight): 홈 경보 로더 — 데몬 정지·실패 중·수집 실패·틱 지연·한도 정지' \
  '' \
  '카드가 아니라 요청 시점의 가벼운 질의(스펙 §6): pg_locks·heartbeat 한 행·잡별 최근 종결 회차 DISTINCT ON 한 질의·' \
  'ingest_jobs 실패 논문 수·llm_policy 직접 select. loadJobsState·loadLlmPolicy(INSERT)는 부르지 않는다.' \
  'pickAlert(순수) — action 먼저, 같은 등급은 표 순서, 가장 심각한 것 + 외 N건. 정상이면 null(줄 없음).' \
  '실패 판정 어휘 FAILING_STATUSES(failed·aborted)를 status-vocab으로 옮겨 /status/jobs 띠와 한 벌로.' \
  '' \
  'Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>' \
  > .superpowers/sdd/plan-home-spotlight/cm-T9.txt
git add src/spotlight/alerts.ts src/jobs/status-vocab.ts src/app/status/jobs/labels.ts tests/spotlight/alerts.test.ts
git commit -F .superpowers/sdd/plan-home-spotlight/cm-T9.txt
```

---

### Task 10: 방문 기록

스펙 §7 "방문 기록"·SP4를 옮긴다. 상세 페이지를 열어 탭이 보이는 상태로 2초가 지나면 그 대상의 방문 계수를 1 올린다. 이것이 "안 가본 곳" 요인(×1.15)·거리 요인·목록 "가 본 것 흐림"의 재료다.

**Files:**
- Create: `src/app/visit-beacon.tsx`(`"use client"` — `VisitBeacon` 부품 + 순수 타이머 `startVisitBeacon`)
- Create: `src/app/no-log.ts`(`po:nolog` 판정 한 벌 — 순수, Task 11의 노출·클릭 기록도 쓴다)
- Create: `src/app/api/visits/route.ts`
- Modify: `src/app/papers/[id]/page.tsx` · `src/app/concepts/[slug]/page.tsx` · `src/app/tasks/[slug]/page.tsx` · `src/app/authors/[slug]/page.tsx` · `src/app/institutions/[slug]/page.tsx`(5곳 — **벤치마크는 제외**, 초안자 메모 참조)
- Test: `tests/api/visits-route.test.ts` · `tests/home/visit-beacon-structure.test.ts`

**Interfaces:**
- Consumes: `@/spotlight/store` `bumpVisit(db, kind: SubjectKind, id, now)` · `loadVisits(db)` · `visitKey(kind, id)`(Task 1) · `@/spotlight/kinds` `SUBJECT_KINDS`·`SubjectKind`(Task 1) · `@/lib/uuid` `isUuid` · `@/app/api-call` `apiCall`
- Produces:
  - `POST /api/visits { kind, id }` — kind ∈ `paper|method|task|author|institution`, id = uuid → 200 `{ ok: true }` · 그 밖 400 `{ error }`. 대상 존재는 묻지 않는다.
  - `src/app/visit-beacon.tsx`:
    ```ts
    export const VISIT_MIN_VISIBLE_MS = 2000;
    export type BeaconEnv = { isVisible: () => boolean; onVisibilityChange: (cb: () => void) => () => void; noLog: () => boolean; send: () => void };
    export function startVisitBeacon(env: BeaconEnv, ms?: number): () => void; // 돌려주는 함수 = 정리
    export function VisitBeacon(props: { kind: Exclude<SubjectKind, "external">; id: string }): null;
    ```
  - `src/app/no-log.ts`: `NOLOG_KEY = "po:nolog"` · `noLogSet(): boolean`

**배경(구현자가 모르는 것):**
- 테스트 환경은 `node`다(`vitest.config.ts` — jsdom 없음). 그래서 effect를 돌릴 수 없다. 타이머·보임 판정을 **환경을 주입받는 순수 함수** `startVisitBeacon`으로 빼고, `vi.useFakeTimers()`로 돈다. 부품은 그 함수를 `useEffect`에서 실제 `document`·`localStorage`·`apiCall`에 묶기만 한다(`src/app/auto-refresh.tsx`가 `document.visibilityState === "visible"`을 보는 것과 같은 판정).
- 규칙(스펙 §4·§7): 탭이 보이는 상태가 **이어서** 2초 → 1회. 보이기 전에 열렸으면 보일 때부터 센다. 2초 전에 숨으면 타이머를 버리고 다시 보일 때 처음부터 센다(누적하지 않는다 — "보는 중"의 증거가 아니다). 보낸 뒤에는 듣기를 멈춘다(한 방문 1회). 언마운트면 타이머·리스너를 정리한다. `localStorage["po:nolog"] === "1"`이면 아무것도 걸지 않는다(검증용 브라우저 창).
- `localStorage` 접근은 사생활 모드·차단된 저장소에서 던질 수 있다 — try/catch로 감싸고 실패면 "끄지 않음"(false)이다(플래그를 못 읽는 창은 플래그를 세울 수도 없었다).
- 상세 페이지가 엔티티 uuid를 얻는 곳(다섯 곳 모두 `notFound()`·`redirect()` **뒤**에 비콘을 둔다 — 없는 대상·병합되어 넘어가는 개념은 세지 않는다):
  - 논문 `src/app/papers/[id]/page.tsx` — 경로 `id`(46~49행에서 `papers.id = id`로 찾고 없으면 `notFound()`). 화면은 리더 분할 워크스페이스(`<ReaderSplit>`)가 전부이고 루트는 226행의 `<div>`다. 비콘은 아무것도 그리지 않으므로 그 `<div>`의 첫 자식(227행 `{/* W1 후속(#4) … */}` 주석 바로 앞)에 둔다 — 리더 레이아웃에 영향이 없다.
  - 개념 `src/app/concepts/[slug]/page.tsx` — `detail.methodId`(merged는 30~33행에서 redirect, discarded는 notFound). `<main …>`(56행) 바로 다음 줄.
  - 태스크 `src/app/tasks/[slug]/page.tsx` — `detail.taskId`. `<main …>`(57행) 바로 다음 줄.
  - 저자 `src/app/authors/[slug]/page.tsx` — `detail.authorId`. `<main …>`(57행) 바로 다음 줄.
  - 기관 `src/app/institutions/[slug]/page.tsx` — `detail.institutionId`. `<main …>`(75행) 바로 다음 줄.
  - SubjectKind 대응: 논문 `paper` · 개념 `method` · 태스크 `task` · 저자 `author` · 기관 `institution`.
- `/api/visits`는 대상 존재를 확인하지 않는다: 계수기일 뿐이고(행 수 ≤ 대상 수), 비콘은 상세 페이지가 `notFound()`를 통과한 뒤에만 선다. 없는 대상의 계수는 어떤 카드의 `subjectId`와도 맞물리지 않아 무해하다 — 다섯 종류의 존재 질의를 방문마다 붙일 값이 없다.
- 라우트 파일에는 Next 허용 export만 둔다(검증 함수는 export하지 않는 지역 함수로).
- 클라 번들 규율: `visit-beacon.tsx`의 값 import는 `react`·`@/app/api-call`·`@/app/no-log`뿐(`SubjectKind`는 `import type`).

- [ ] **Step 1: 비콘 — 실패하는 테스트 작성**

`tests/home/visit-beacon-structure.test.ts`:

```ts
/**
 * 방문 기록 비콘(스펙 §4 "노출 기록"의 같은 규칙 · §7 "방문 기록" · SP4).
 * ① startVisitBeacon(순수 — 환경 주입): 탭 보임이 이어서 2초면 1회 · 숨으면 처음부터 · 보이기 전엔 세지 않음 · po:nolog · 정리.
 *    (node 환경이라 effect를 돌리지 않는다 — 타이머 판정을 함수로 빼서 가짜 시계로 본다.)
 * ② noLogSet: localStorage 플래그 · 저장소가 던지면 끄지 않음.
 * ③ 구조: "use client" · 값 import는 순수 모듈뿐 · 상세 페이지 5곳이 비콘을 꽂았다(벤치마크는 SubjectKind 밖이라 없다).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { startVisitBeacon, VISIT_MIN_VISIBLE_MS, type BeaconEnv } from "@/app/visit-beacon";
import { NOLOG_KEY, noLogSet } from "@/app/no-log";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** 가짜 탭 — 보임 상태와 visibilitychange 구독자를 손으로 움직인다. */
function fakeTab(opts: { visible?: boolean; noLog?: boolean } = {}) {
  let visible = opts.visible ?? true;
  const listeners = new Set<() => void>();
  const send = vi.fn();
  const env: BeaconEnv = {
    isVisible: () => visible,
    onVisibilityChange: (cb) => {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
    noLog: () => opts.noLog ?? false,
    send,
  };
  const setVisible = (v: boolean) => {
    visible = v;
    for (const cb of [...listeners]) cb();
  };
  return { env, send, setVisible, listeners };
}

describe("startVisitBeacon", () => {
  it("보이는 탭 — 2초 직전엔 안 보내고 2초에 1회, 그 뒤 듣기를 멈춘다(한 방문 1회)", () => {
    vi.useFakeTimers();
    const t = fakeTab();
    startVisitBeacon(t.env);
    expect(VISIT_MIN_VISIBLE_MS).toBe(2000);
    vi.advanceTimersByTime(1999);
    expect(t.send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(t.send).toHaveBeenCalledTimes(1);
    expect(t.listeners.size).toBe(0);
    t.setVisible(false);
    t.setVisible(true);
    vi.advanceTimersByTime(10_000);
    expect(t.send).toHaveBeenCalledTimes(1);
  });

  it("숨은 채 열림 — 보일 때부터 센다", () => {
    vi.useFakeTimers();
    const t = fakeTab({ visible: false });
    startVisitBeacon(t.env);
    vi.advanceTimersByTime(5000);
    expect(t.send).not.toHaveBeenCalled();
    t.setVisible(true);
    vi.advanceTimersByTime(2000);
    expect(t.send).toHaveBeenCalledTimes(1);
  });

  it("2초 전에 숨으면 버리고, 다시 보이면 처음부터 2초(누적하지 않는다)", () => {
    vi.useFakeTimers();
    const t = fakeTab();
    startVisitBeacon(t.env);
    vi.advanceTimersByTime(1500);
    t.setVisible(false);
    vi.advanceTimersByTime(5000);
    t.setVisible(true);
    vi.advanceTimersByTime(1999);
    expect(t.send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(t.send).toHaveBeenCalledTimes(1);
  });

  it("po:nolog — 아무것도 걸지 않는다(검증용 창)", () => {
    vi.useFakeTimers();
    const t = fakeTab({ noLog: true });
    startVisitBeacon(t.env);
    vi.advanceTimersByTime(10_000);
    expect(t.send).not.toHaveBeenCalled();
    expect(t.listeners.size).toBe(0);
  });

  it("정리(언마운트) — 2초 전에 떠나면 보내지 않고 리스너도 남기지 않는다", () => {
    vi.useFakeTimers();
    const t = fakeTab();
    const stop = startVisitBeacon(t.env);
    vi.advanceTimersByTime(1000);
    stop();
    vi.advanceTimersByTime(10_000);
    expect(t.send).not.toHaveBeenCalled();
    expect(t.listeners.size).toBe(0);
  });
});

describe("noLogSet", () => {
  const storage = (getItem: (k: string) => string | null) => vi.stubGlobal("window", { localStorage: { getItem } });
  it("localStorage[po:nolog] === '1'일 때만 true", () => {
    expect(NOLOG_KEY).toBe("po:nolog");
    storage((k) => (k === NOLOG_KEY ? "1" : null));
    expect(noLogSet()).toBe(true);
    storage((k) => (k === NOLOG_KEY ? "0" : null));
    expect(noLogSet()).toBe(false);
  });
  it("저장소가 던지거나 window가 없으면 false(끄지 않음)", () => {
    storage(() => { throw new Error("SecurityError"); });
    expect(noLogSet()).toBe(false);
    vi.unstubAllGlobals();
    expect(noLogSet()).toBe(false);
  });
});

describe("구조", () => {
  const ROOT = process.cwd();
  const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");
  /** 값 import 지정자 — status-jobs-structure.test.ts와 같은 규칙. */
  function valueImports(src: string): string[] {
    const out: string[] = [];
    for (const m of src.matchAll(/^import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];?/gm)) {
      const clause = m[1].trim();
      if (clause.startsWith("type ")) continue;
      const braces = clause.match(/^\{([\s\S]*)\}$/);
      if (braces && braces[1].split(",").map((s) => s.trim()).filter(Boolean).every((s) => s.startsWith("type "))) continue;
      out.push(m[2]);
    }
    return out;
  }

  it('visit-beacon — "use client" · 값 import는 react·api-call·no-log뿐 · /api/visits로 보낸다', () => {
    const src = read("src/app/visit-beacon.tsx");
    expect(src.trimStart().startsWith('"use client"')).toBe(true);
    expect(valueImports(src).filter((s) => !["react", "@/app/api-call", "@/app/no-log"].includes(s))).toEqual([]);
    expect(src).toContain('"/api/visits"');
    expect(src).toContain('document.visibilityState === "visible"');
    expect(valueImports(read("src/app/no-log.ts"))).toEqual([]);
  });

  it.each([
    ["src/app/papers/[id]/page.tsx", '<VisitBeacon kind="paper" id={id} />'],
    ["src/app/concepts/[slug]/page.tsx", '<VisitBeacon kind="method" id={detail.methodId} />'],
    ["src/app/tasks/[slug]/page.tsx", '<VisitBeacon kind="task" id={detail.taskId} />'],
    ["src/app/authors/[slug]/page.tsx", '<VisitBeacon kind="author" id={detail.authorId} />'],
    ["src/app/institutions/[slug]/page.tsx", '<VisitBeacon kind="institution" id={detail.institutionId} />'],
  ])("%s — 비콘을 꽂았다(notFound·redirect 뒤의 렌더 안)", (file, tag) => {
    const src = read(file);
    expect(src).toContain('import { VisitBeacon } from "@/app/visit-beacon";');
    expect(src).toContain(tag);
    expect(src.indexOf(tag)).toBeGreaterThan(src.lastIndexOf("notFound()"));
  });

  it("벤치마크 상세에는 없다 — 스포트라이트 대상 종류(SubjectKind)가 아니다", () => {
    expect(read("src/app/benchmarks/[slug]/page.tsx")).not.toContain("VisitBeacon");
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/home/visit-beacon-structure.test.ts` · Expected: FAIL(`@/app/visit-beacon`·`@/app/no-log` 모듈 없음)

- [ ] **Step 3: 구현 — `no-log` · 비콘**

`src/app/no-log.ts`:

```ts
/**
 * 기록 끄기 플래그 한 벌(스포트라이트 스펙 §4 "노출 기록") — `localStorage["po:nolog"] === "1"`인 창은 노출·클릭·방문을 보내지 않는다.
 * 검증용 브라우저 창(실측·스크린샷)이 본 횟수 할인과 "안 가본 곳"을 더럽히지 않게 하는 손잡이다. 방문 비콘(visit-beacon)과
 * 홈 스포트라이트의 노출·클릭 기록이 같은 판정을 읽는다(키 문자열이 두 벌이면 한쪽만 꺼진다).
 * 순수 모듈 — import 0(클라 번들).
 */
export const NOLOG_KEY = "po:nolog";

/** 저장소가 막힌 창(사생활 모드·차단)에서는 getItem이 던진다 — 그 창은 플래그를 세울 수도 없었으니 "끄지 않음"이다. */
export function noLogSet(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(NOLOG_KEY) === "1";
  } catch {
    return false;
  }
}
```

`src/app/visit-beacon.tsx`:

```tsx
"use client";

/**
 * 방문 비콘(스포트라이트 스펙 §7 "방문 기록" · SP4) — 상세 페이지(논문·개념·태스크·저자·기관)에 꽂는 보이지 않는 부품.
 * 탭이 보이는 상태가 이어서 VISIT_MIN_VISIBLE_MS면 POST /api/visits 1회. 이 계수가 "안 가본 곳"(발견 갈래 ×1.15)·거리 요인·
 * 목록 "가 본 것 흐림"의 재료다 — 개인 신호가 거의 없는 지금 "무엇을 열어 봤나"가 가장 싼 관심 신호다.
 *
 * 규칙: 숨은 채 열리면 보일 때부터 센다. 2초 전에 숨으면 버리고 다시 보일 때 처음부터(누적은 "보는 중"의 증거가 아니다).
 * 보낸 뒤에는 듣기를 멈춘다(한 방문 1회). 언마운트면 정리. po:nolog 창이면 아무것도 걸지 않는다(no-log.ts).
 * 실패는 삼킨다: 계수기 하나 때문에 화면에 오류를 띄울 일이 아니고, 다음 방문이 다시 센다.
 *
 * 타이머 판정은 startVisitBeacon(환경 주입)으로 뺐다 — 테스트 환경(node)이 effect를 돌리지 않아 가짜 시계로 이 함수를 본다.
 * 부품은 그 함수를 실제 document·localStorage·apiCall에 묶기만 한다.
 */
import { useEffect } from "react";
import { apiCall } from "@/app/api-call";
import { noLogSet } from "@/app/no-log";
import type { SubjectKind } from "@/spotlight/kinds";

/** 방문으로 치는 연속 보임 시간 — 스펙 §4 노출 기록과 같은 2초(스치듯 지나간 탭은 방문이 아니다). */
export const VISIT_MIN_VISIBLE_MS = 2000;

export type BeaconEnv = {
  isVisible: () => boolean;
  /** visibilitychange 구독 — 돌려주는 함수가 구독 해제다. */
  onVisibilityChange: (cb: () => void) => () => void;
  noLog: () => boolean;
  send: () => void;
};

/** 돌려주는 함수 = 정리(언마운트). 보낸 뒤·정리 뒤 어느 쪽이 먼저 와도 안전하다(해제는 여러 번 불러도 된다). */
export function startVisitBeacon(env: BeaconEnv, ms: number = VISIT_MIN_VISIBLE_MS): () => void {
  if (env.noLog()) return () => {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  let done = false;
  const disarm = () => {
    if (timer != null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const arm = () => {
    if (done || timer != null || !env.isVisible()) return;
    timer = setTimeout(() => {
      timer = null;
      done = true;
      unsubscribe();
      env.send();
    }, ms);
  };
  const unsubscribe = env.onVisibilityChange(() => (env.isVisible() ? arm() : disarm()));
  arm();
  return () => {
    disarm();
    unsubscribe();
  };
}

export function VisitBeacon(props: { kind: Exclude<SubjectKind, "external">; id: string }): null {
  const { kind, id } = props;
  useEffect(
    () =>
      startVisitBeacon({
        isVisible: () => document.visibilityState === "visible",
        onVisibilityChange: (cb) => {
          document.addEventListener("visibilitychange", cb);
          return () => document.removeEventListener("visibilitychange", cb);
        },
        noLog: noLogSet,
        send: () => {
          void apiCall("/api/visits", "POST", { kind, id });
        },
      }),
    [kind, id],
  );
  return null;
}
```

- [ ] **Step 4: 구현 — 상세 페이지 5곳**

각 파일의 import 묶음 끝에 한 줄을 더한다:

```ts
import { VisitBeacon } from "@/app/visit-beacon";
```

그리고 렌더에 비콘을 꽂는다(다섯 곳 모두 `notFound()`·`redirect()` 판정 뒤의 `return (` 안이다):

`src/app/papers/[id]/page.tsx` — 226행 루트 `<div>` 바로 다음, 227행 주석 앞:

```tsx
    <div>
      {/* 방문 기록(스포트라이트 §7) — 그리는 것이 없어 리더 레이아웃에 영향이 없다. 탭 보임 2초 뒤 1회. */}
      <VisitBeacon kind="paper" id={id} />
      {/* W1 후속(#4): /wiki 봉인으로 소멸한 PDF 수동 첨부 구제 UI의 진입점을 허브로 이설 —
```

`src/app/concepts/[slug]/page.tsx` — 56행 `<main …>` 바로 다음 줄:

```tsx
    <main style={{ maxWidth: 860, margin: "0 auto", padding: "1rem" }}>
      <VisitBeacon kind="method" id={detail.methodId} />
```

`src/app/tasks/[slug]/page.tsx` — 57행 `<main …>` 바로 다음 줄:

```tsx
    <main style={{ maxWidth: 860, margin: "0 auto", padding: "1rem" }}>
      <VisitBeacon kind="task" id={detail.taskId} />
```

`src/app/authors/[slug]/page.tsx` — 57행 `<main …>` 바로 다음 줄:

```tsx
    <main style={{ maxWidth: 860, margin: "0 auto", padding: "1rem" }}>
      <VisitBeacon kind="author" id={detail.authorId} />
```

`src/app/institutions/[slug]/page.tsx` — 75행 `<main …>` 바로 다음 줄:

```tsx
    <main style={{ maxWidth: 860, margin: "0 auto", padding: "1rem" }}>
      <VisitBeacon kind="institution" id={detail.institutionId} />
```

- [ ] **Step 5: 통과 확인** — Run: `npx vitest run tests/home/visit-beacon-structure.test.ts tests/home/api-call.test.ts` · Expected: PASS

- [ ] **Step 6: `/api/visits` — 실패하는 테스트 작성**

`tests/api/visits-route.test.ts`:

```ts
/**
 * POST /api/visits { kind, id } — 방문 계수기(스펙 §7 "방문 기록"). 본문 형식 오류 = 400 { error }, 대상 존재는 묻지 않는다
 * (계수기일 뿐 — 비콘은 notFound를 통과한 상세 페이지에만 선다).
 * 라우트는 @/db/client 싱글턴을 쓰므로 jobs-routes.test.ts와 같은 기법으로 PGlite를 끼운다.
 */
import { describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { loadVisits, visitKey } from "@/spotlight/store";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { POST } from "@/app/api/visits/route";

const post = (body: unknown) =>
  new Request("http://localhost/api/visits", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("POST /api/visits", () => {
  it("400 — 깨진 JSON · 비객체 · 배열 · kind 없음 · external(상세 페이지 없음) · 어휘 밖 · uuid 아님 · 모르는 키", async () => {
    const id = randomUUID();
    for (const body of [
      "{", "null", [1], { id }, { kind: "external", id }, { kind: "benchmark", id }, { kind: "paper", id: "p1" }, { kind: "paper", id, at: 1 },
    ]) {
      const res = await POST(post(body));
      expect(res.status).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
    expect((await loadVisits(await dbPromise)).size).toBe(0);
  });

  it("200 — 다섯 종류 각각 계수 · 같은 대상은 누적", async () => {
    const id = randomUUID();
    for (const kind of ["paper", "method", "task", "author", "institution"] as const) {
      const res = await POST(post({ kind, id }));
      expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
    }
    await POST(post({ kind: "paper", id }));
    const visits = await loadVisits(await dbPromise);
    expect(visits.get(visitKey("paper", id))).toBe(2);
    expect(visits.get(visitKey("institution", id))).toBe(1);
  });
});
```

- [ ] **Step 7: 실패 확인** — Run: `npx vitest run tests/api/visits-route.test.ts` · Expected: FAIL(`@/app/api/visits/route` 모듈 없음)

- [ ] **Step 8: 구현**

`src/app/api/visits/route.ts`:

```ts
/**
 * POST /api/visits { kind, id } — 방문 계수(스포트라이트 스펙 §7 "방문 기록" · SP4). 상세 페이지의 VisitBeacon이 탭 보임 2초 뒤 1회 보낸다.
 * kind = paper·method·task·author·institution(external은 서재 밖 논문이라 상세 페이지가 없다), id = uuid. 그 밖은 400.
 *
 * 대상 존재는 확인하지 않는다: 계수기일 뿐이고(entity_visits 행 수 ≤ 대상 수), 비콘은 상세 페이지가 notFound()를 통과한 뒤에만
 * 선다. 없는 대상의 계수는 어떤 카드의 subjectId와도 맞물리지 않아 무해하다 — 다섯 종류의 존재 질의를 방문마다 붙일 값이 없다.
 * id 형식은 거른다 — 형식이 틀린 id를 DB에 넘기면 uuid 캐스트가 던져 500이 된다(src/lib/uuid.ts, 본문 인자라 400).
 */
import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { bumpVisit } from "@/spotlight/store";
import { SUBJECT_KINDS, type SubjectKind } from "@/spotlight/kinds";
import { isUuid } from "@/lib/uuid";

export const dynamic = "force-dynamic";

/** 방문할 수 있는 종류 — 상세 페이지가 있는 것만. */
const VISIT_KINDS: readonly SubjectKind[] = SUBJECT_KINDS.filter((k) => k !== "external");

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

export async function POST(req: Request) {
  const body: unknown = await req.json().catch(() => null);
  if (body == null || typeof body !== "object" || Array.isArray(body)) return bad("본문은 JSON 객체여야 합니다");
  // 모르는 키는 거부한다(api/jobs/resume 규약) — 조용히 버리면 { kind, id, at } 같은 본문이 "시각도 남겼다"로 오해된다.
  const extra = Object.keys(body).filter((k) => k !== "kind" && k !== "id");
  if (extra.length > 0) return bad(`알 수 없는 필드: ${extra.join(", ")}`);
  const { kind, id } = body as { kind?: unknown; id?: unknown };
  if (typeof kind !== "string" || !(VISIT_KINDS as readonly string[]).includes(kind)) {
    return bad(`kind는 ${VISIT_KINDS.join("|")}만 허용됩니다`);
  }
  if (!isUuid(id)) return bad("id는 uuid여야 합니다");
  await bumpVisit(db, kind as SubjectKind, id, new Date());
  return NextResponse.json({ ok: true });
}
```

- [ ] **Step 9: 통과 확인** — Run: `npx vitest run tests/api/visits-route.test.ts tests/api/force-dynamic.test.ts tests/home/visit-beacon-structure.test.ts` 다음 `npx tsc --noEmit` · Expected: PASS · tsc 오류 0

- [ ] **Step 10: 커밋**

```bash
printf '%s\n' \
  'feat(spotlight): 방문 기록 — VisitBeacon · POST /api/visits' \
  '' \
  '상세 페이지 5곳(논문·개념·태스크·저자·기관)에 보이지 않는 비콘: 탭 보임이 이어서 2초면 1회, 숨으면 처음부터,' \
  '보낸 뒤 듣기 멈춤, 언마운트 정리, po:nolog 창은 걸지 않음. 타이머 판정은 startVisitBeacon(환경 주입)으로 빼 가짜 시계로 핀.' \
  '/api/visits — kind(external 제외)·uuid만 받고 대상 존재는 묻지 않는다(계수기 — notFound 뒤에만 선다).' \
  '벤치마크 상세는 스포트라이트 대상 종류(SubjectKind)가 아니라 제외. po:nolog 판정은 no-log.ts 한 벌.' \
  '' \
  'Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>' \
  > .superpowers/sdd/plan-home-spotlight/cm-T10.txt
git add src/app/visit-beacon.tsx src/app/no-log.ts src/app/api/visits/route.ts \
  "src/app/papers/[id]/page.tsx" "src/app/concepts/[slug]/page.tsx" "src/app/tasks/[slug]/page.tsx" \
  "src/app/authors/[slug]/page.tsx" "src/app/institutions/[slug]/page.tsx" \
  tests/api/visits-route.test.ts tests/home/visit-beacon-structure.test.ts
git commit -F .superpowers/sdd/plan-home-spotlight/cm-T10.txt
```

---

---

### Task 11: 홈 부품

스펙 §4(회전·멈춤·전환·노출 기록)와 §5 요소 표 2~9·11·12를 부품 다섯 개로 세운다. 홈 배치(`home-layout.tsx`·`page.tsx`)는 **이 태스크에서 바꾸지 않는다**(Task 12) — 부품은 정적 렌더 테스트로만 선다. 회전 타이머의 규칙(다음 인덱스·멈춤 조건·노출 1회·숨긴 카드 뒤 자리·덱 끝 교체)은 순수 모듈 `spotlight-rotation.ts`로 떼어 테스트하고, 무대(`spotlight-stage.tsx`)는 시계·가시성·matchMedia·localStorage·API를 **배선만** 한다.

**Files:**
- Create: `src/app/home/spotlight-rotation.ts`(순수 — 회전 규칙 + 카드·목록 공용 표기 규칙)
- Create: `src/app/home/spotlight-card.tsx`("use client" — 요소 3~9)
- Create: `src/app/home/spotlight-list.tsx`("use client" — 요소 11)
- Create: `src/app/home/spotlight-stage.tsx`("use client" — 덱 상태의 주인, 카드 + 목록 한 덩어리)
- Create: `src/app/home/alert-row.tsx`(서버 컴포넌트 — 요소 2)
- Create: `src/app/home/pending-block.tsx`(서버 컴포넌트 — 요소 12)
- Create: `tests/helpers/spotlight-views.ts`(CardView 견본)
- Modify: `src/app/home/home-scale.ts`(시안 D 치수 상수 추가)
- Modify: `src/app/format-time.ts`(`fmtRecent`·`RECENT_MS` 추가)
- Modify: `src/app/globals.css`(스포트라이트 가상 요소·hover 규칙 — 새 변수·숫자 없음)
- Test: `tests/home/home-scale.test.ts`(추가), `tests/home/format-time.test.ts`(추가), `tests/home/spotlight-rotation.test.ts`, `tests/home/alert-row-render.test.tsx`, `tests/home/pending-block-render.test.tsx`, `tests/home/spotlight-card-render.test.tsx`, `tests/home/spotlight-list-render.test.tsx`, `tests/home/spotlight-stage-render.test.tsx`, `tests/home/home-structure.test.ts`

**Interfaces:**
- Consumes:
  - `CardView`(Task 1 `src/spotlight/types.ts`): `{ id; kind; family; kindLabel; glyph; auto; subject; payload; delta: { text; tone: "up" | "down" } | null; reason; href; anchor: { name; hue } | null; occurredAt: string(ISO); visited; dwellMs }` — `import type`만(클라 번들에 DB 모듈이 실리지 않게).
  - `HomeAlert`(Task 9 `src/spotlight/alerts.ts`): `{ severity: "action" | "info"; label; text; href; more }` — `import type`만.
  - `OpsQueueCounts`(기존 `src/ops/status-data.ts:89`): `{ citations; inbox; venue; curate }` — `import type`만. `QUEUE_DECKS`(기존 `src/ops/queue-cycle.ts:9`, 값).
  - API(Task 8): `GET /api/spotlight/deck` → 200 `{ deck: CardView[] }` · `POST /api/spotlight/seen { cardIds: string[] }` · `POST /api/spotlight/click { cardId }` · `POST /api/spotlight/feedback { cardId, action: "less" | "more" | "dismiss" }`. `/spotlight` 페이지의 카드 행에 `id={card.id}`(메뉴 "왜 이 카드인가"가 `/spotlight#<id>`로 간다).
  - 기존 순수 모듈: `withFrom`(`src/app/nav-back.ts:43`), `fmtWhen`·`fmtDate`·`fmtAbs`(`src/app/format-time.ts`), `apiCall`(`src/app/api-call.ts`), `RESIDUAL_HUE`(`src/anchors/palette.ts:17`), `tKo`(`src/app/terms.ts`).
- Produces(Task 12가 기대는 것):
  ```ts
  // src/app/home/spotlight-stage.tsx ("use client")
  export default function SpotlightStage(props: { deck: CardView[]; feed: CardView[] }): JSX.Element | null;
  // src/app/home/spotlight-card.tsx ("use client")
  export type SpotlightCardProps = { card; index; total; now: number | null; playing; live: "off" | "polite"; fade: "in" | "out";
    progressRef?; onTogglePlay; onPrev; onNext; onOpen(cardId); onFeedback(cardId, action); onHoverChange?; onFocusVisibleChange?; initialMenuOpen? };
  export default function SpotlightCard(props: SpotlightCardProps);
  export const WHY_LABEL: "왜 이 카드인가";
  // src/app/home/spotlight-list.tsx ("use client")
  export const LIST_TITLE: "서재 소식";
  export default function SpotlightList(props: { feed: CardView[]; currentId: string | null; now?: number | null; onOpen?: (cardId: string) => void });
  // src/app/home/alert-row.tsx (서버)
  export function alertLinkLabel(href: string): string;
  export default function AlertRow(props: { alert: HomeAlert | null });
  // src/app/home/pending-block.tsx (서버)
  export const PENDING_TITLE: "판단 대기";
  export const PENDING_ROWS: QueueDeck[];
  export default function PendingBlock(props: { counts: OpsQueueCounts });
  // src/app/home/spotlight-rotation.ts (순수)
  export const FADE_IN_MS = 150, FADE_OUT_MS = 75, SEEN_AFTER_MS = 2000, NOLOG_KEY = "po:nolog";
  export type FeedbackAction = "less" | "more" | "dismiss";
  export function stepIndex(index: number, delta: 1 | -1, size: number): { index: number; wrapped: boolean };
  export type PauseState = { playing: boolean; hover: boolean; focusVisible: boolean; hidden: boolean; fading: boolean };
  export function isPaused(s: PauseState): boolean;
  export function startsPlaying(env: { reducedMotion: boolean; twoColumn: boolean; deckSize: number }): boolean;
  export function liveMode(paused: boolean): "off" | "polite";
  export function progressOf(elapsedMs: number, dwellMs: number): number;
  export function takeUnseen(sent: Set<string>, id: string): boolean;
  export function isNoLog(storage: Pick<Storage, "getItem"> | null): boolean;
  export function deckOnWrap<T>(current: T[], fetched: T[] | null): T[];
  export function dropCard<T extends { id: string }>(deck: T[], index: number, id: string): { deck: T[]; index: number };
  export function cardHref(href: string): string;
  export function toneColor(tone: "up" | "down"): string;
  export function timeLabel(occurredAt: string, now: number | null): { text: string; title: string | undefined };
  // src/app/home/home-scale.ts (추가)
  SPOTLIGHT_H 168 · LIST_ROW_H 48 · LIST_TIME_W 56 · PENDING_ROW_H 40 · PENDING_COUNT_W 40 · CTRL 28 · ALERT_H 40 · BAR_W 3 · PROGRESS_H 2
  · TAG_RADIUS 3 · DOT_D 8 · ROW_BAR_ALPHA 0.6 · PROGRESS_ALPHA 0.4
  // src/app/format-time.ts (추가)
  export const RECENT_MS = 7 * 86_400_000; export function fmtRecent(d: Date, now: number): string;
  ```

**배경(구현자가 모르는 것):**
- 홈 치수의 정본은 `src/app/home/home-scale.ts` 한 벌이다. 컴포넌트에 매직 넘버를 두지 않는다 — 이 태스크의 `tests/home/home-structure.test.ts`가 새 부품 다섯 파일의 `fontSize|height|width|minHeight|minWidth|maxWidth|gap|borderRadius|padding|margin|top|bottom|left|right` 값이 1~9로 시작하는 리터럴이면(예 `height: 48`, `width: "100%"`, `borderRadius: "50%"`) 빨개진다. 0·상수·상수 산술(`GAP.inner * 2`)·템플릿(`` `0 ${GAP.inner}px` ``)은 통과. `"100%"`가 필요하면 `flex: 1`이나 `position:absolute + left/top/bottom: 0`으로 대신한다. `letterSpacing: 0.8`·`lineHeight: 1.3`·`opacity`·`zIndex`·`border: "1px solid …"`은 기존 홈 부품과 같은 관례로 허용(검사 대상 키가 아니다).
- 기존 글자 단계: `FS = [13, 17, 23, 31, 41]`, `FS_BADGE = 11`(라벨 — 자간 0.8, `src/app/home/home-scale.ts:18·25`). 간격 `GAP = { inner: 8, block: 24, column: 32 }`. 컨트롤 모서리 `RADIUS = 6`. 2단 분기 `TWO_COL_MIN_W = 960`. 강조 버튼 높이 `BUTTON_H = 40`은 `NextReadBlock`(`src/app/home/next-read-block.tsx:56` "읽기 →", `border: 1px solid var(--link)`)만 쓴다 — 새 부품은 `BUTTON_H`·`solid var(--link)`를 쓰지 않는다(스펙 §5 요소 10 "강조 버튼은 화면에 하나").
- 새 색 금지: CSS 변수(`--bg`·`--surface`·`--border`·`--text`·`--muted`·`--link`·`--ok`·`--err`·`--accent-gold`)와 `src/anchors/palette.ts`의 `RESIDUAL_HUE`(`"#6b7280"`)만. 카드의 앵커 색은 서버가 `CardView.anchor.hue`(= `hueForPosition`)로 준다.
- `src/app/format-time.ts`에는 "7일 이내 상대·넘으면 날짜"를 한 번에 하는 함수가 없다. `fmtWhen(d, now)`(상대 — "방금"/"N분 전"/"N시간 전"/"N일 전", 음수는 "방금") · `fmtDate(d)`("MM-DD") · `fmtAbs(d)`("MM-DD HH:mm")가 있다 → `fmtRecent`를 추가한다. vitest는 `TZ=UTC`(`vitest.config.ts`)라 테스트의 로컬 시각 = UTC.
- 클라 fetch는 `src/app/api-call.ts`의 `apiCall(url, method, body?, opts?)`만(반환은 throw가 아니라 `{ ok, data, status }`). `tests/home/api-call.test.ts`가 `src/app/**/*.tsx`의 모든 줄(주석 포함)에서 `fetch(` 문자열을 찾으면 빨개진다 — 주석에 그 낱말을 쓰지 않는다. 클릭 기록은 링크 이동을 막지 않아야 해서 `navigator.sendBeacon`(fetch가 아니다)을 먼저 쓰고, 없으면 `apiCall`을 기다리지 않고 던진다.
- `withFrom(href, "/")`는 `?from=%2F`를 붙이고 해시를 뒤로 보존한다(`"/spotlight#c1"` → `"/spotlight?from=%2F#c1"`). 홈의 다른 링크(`NextReadBlock`·`TriageChip`)가 모두 이 규약을 쓴다. 바깥 주소(`https://…`)에는 붙이지 않는다(`cardHref`).
- 정적 렌더 테스트 관례: `renderToStaticMarkup` + `AppRouterContext.Provider`(routerStub)로 감싼다(`tests/home/home-status-line-render.test.tsx`·`triage-chip-render.test.tsx`). 이 렌더는 effect를 돌리지 않는다 — 무대의 타이머·마운트 판정은 순수 모듈 테스트가 대신한다. 펼친 상태를 보려면 `initialMenuOpen`처럼 초기값 이음새를 둔다(`TriageChip initialOpen` 관례, `src/app/home/triage-chip.tsx:51`).
- "use client" 번들 규율의 본보기는 `tests/home/status-jobs-structure.test.ts`의 `valueImports`(type-only import는 제외)다. 같은 방식으로 새 클라 부품 셋 + `spotlight-rotation.ts` + `home-scale.ts`를 훑는다.
- 상대 시각("N분 전")을 서버가 그리면 브라우저 하이드레이션 때 분이 바뀌어 불일치가 난다. 그래서 무대는 `now`를 마운트 뒤에 `Date.now()`로 채우고, 그 전엔 시각 칸을 비운다(`timeLabel(…, null)` → `""`). 목록의 시각 칸은 폭 고정(`LIST_TIME_W`)이라 비어도 줄이 밀리지 않는다.
- 접근성 결정(스펙 §4·§5 요소 9): 조작 버튼은 **DOM 맨 앞**(탭 순서 첫 번째 — W3C APG Carousel), 보이는 자리는 메타 줄 오른쪽(절대 위치). 내용 순서는 머리말 → 대상 → 변화 값 → 메타. 화면에 번호 없음(`aria-label="카드 i / n"`만). ⋯ 메뉴는 화살표 키 탐색을 만들지 않으므로 `role="menu"`가 아니라 **펼침 버튼**(`aria-expanded`·`aria-controls`)이다.
- 프로토타입(`git show prototype/home-spotlight:src/app/home/prototype/proto-spotlight.tsx`)은 참고만 한다 — 근거 번호 핀(`Pin`)·`metaWithControls`·`shape`·`order` 분기·픽스처·인라인 `<style>`은 버린다. 조작 버튼을 내용 뒤에 둔 프로토타입 DOM 순서는 스펙 §8("멈춤 버튼이 탭 순서 첫 번째")과 어긋나므로 따르지 않는다.

- [ ] **Step 1: 실패하는 테스트 작성 — home-scale 치수 · fmtRecent**

`tests/home/home-scale.test.ts` — 파일 맨 위 import 블록(8~12행)을 아래로 **교체**하고, 파일 끝(마지막 `});` 뒤)에 describe 하나를 **추가**한다.

```ts
import {
  GOLDEN, SCALE, FS, GAP, BAND_VH, FEED_MAX, TRIAGE_INLINE_MAX,
  DROPZONE_MIN_H, BUTTON_H, CONTENT_MAX_W, COL_MIN_W, GRID_WEEKS, GRID_CELL, GRID_CELL_GAP,
  CHIP_MIN_H, TWO_COL_MIN_W, BANNER_MAX_LINES, RADIUS,
  SPOTLIGHT_H, LIST_ROW_H, LIST_TIME_W, PENDING_ROW_H, PENDING_COUNT_W, CTRL, ALERT_H,
  BAR_W, PROGRESS_H, TAG_RADIUS, DOT_D, ROW_BAR_ALPHA, PROGRESS_ALPHA,
} from "@/app/home/home-scale";
```

```ts
// 2026-10-02 홈 재설계(스포트라이트 모듈) 스펙 §5 — 시안 D의 치수. 값은 스펙 표 그대로, 관계는 Fitts·WCAG·8pt 그리드.
describe("home-scale — 시안 D(2026-10-02 스펙 §5)", () => {
  it("스포트라이트 168 · 목록 행 48(시각 칸 56) · 판단 대기 행 40(수 칸 40) · 조작 28 · 경보 40", () => {
    expect(SPOTLIGHT_H).toBe(168);
    expect(LIST_ROW_H).toBe(48);
    expect(LIST_TIME_W).toBe(56);
    expect(PENDING_ROW_H).toBe(40);
    expect(PENDING_COUNT_W).toBe(40);
    expect(CTRL).toBe(28);
    expect(ALERT_H).toBe(40);
  });

  it("판단 대기 행·경보 줄은 주 버튼과 같은 표적 높이(Fitts) · 조작 버튼은 WCAG 2.5.8의 24px 이상", () => {
    expect(PENDING_ROW_H).toBe(BUTTON_H);
    expect(ALERT_H).toBe(BUTTON_H);
    expect(CTRL).toBeGreaterThanOrEqual(24);
  });

  it("새 배치 치수도 8pt 그리드(4의 배수)", () => {
    for (const v of [SPOTLIGHT_H, LIST_ROW_H, LIST_TIME_W, PENDING_ROW_H, PENDING_COUNT_W, CTRL, ALERT_H]) {
      expect(v % 4).toBe(0);
    }
  });

  it("가는 선과 표 밖 값 — 막대 3 · 진행 2 · 태그 모서리 = RADIUS의 절반 · 점 8 · 막대 불투명도 0.6 > 진행 0.4", () => {
    expect(BAR_W).toBe(3);
    expect(PROGRESS_H).toBe(2);
    expect(TAG_RADIUS).toBe(RADIUS / 2);
    expect(DOT_D).toBe(8);
    expect(ROW_BAR_ALPHA).toBe(0.6);
    expect(PROGRESS_ALPHA).toBe(0.4);
    expect(PROGRESS_ALPHA).toBeLessThan(ROW_BAR_ALPHA);
  });
});
```

`tests/home/format-time.test.ts` — 2행 import를 아래로 **교체**하고, 파일 끝에 describe를 **추가**한다.

```ts
import { fmtAbs, fmtDate, fmtRecent, fmtSpan, fmtWhen, fmtYmd, RECENT_MS } from "@/app/format-time";
```

```ts
// 홈 스포트라이트 머리말·목록 시각(2026-10-02 스펙 §5 요소 5·11) — 가까운 일은 상대, 먼 일은 날짜(Atlassian 날짜 지침).
describe("fmtRecent — 7일 이내 상대 · 넘으면 날짜", () => {
  const now = new Date(2026, 9, 2, 12, 0).getTime();
  it("7일 이내는 fmtWhen 그대로(경계 7일 포함)", () => {
    expect(fmtRecent(new Date(now - 3 * 3_600_000), now)).toBe("3시간 전");
    expect(fmtRecent(new Date(now - RECENT_MS), now)).toBe("7일 전");
    expect(RECENT_MS).toBe(7 * 86_400_000);
  });
  it("7일을 넘으면 MM-DD(fmtDate)", () => {
    expect(fmtRecent(new Date(2026, 8, 22, 9, 0), now)).toBe("09-22");
  });
  it("미래 시각(시계 어긋남)은 '방금'", () => {
    expect(fmtRecent(new Date(now + 60_000), now)).toBe("방금");
  });
});
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/home/home-scale.test.ts tests/home/format-time.test.ts` · Expected: FAIL(`SPOTLIGHT_H` 등 import가 undefined · `fmtRecent is not a function`)

- [ ] **Step 3: 구현 — home-scale 상수 · fmtRecent**

`src/app/home/home-scale.ts` — `BUTTON_PAD_X`(54행) 바로 뒤, `/** 활동 격자 … */`(56행) 앞에 넣는다.

```ts

// ── 시안 D(2026-10-02 "홈 재설계 — 스포트라이트 모듈" 스펙 §5) ───────────────────────────────
/** 스포트라이트 상자 높이 고정(요소 3) — 카드가 바뀌어도 아래(서재 소식 목록)가 움직이지 않게. */
export const SPOTLIGHT_H = 168;
/** 서재 소식 행(요소 11) — 두 줄 행 규격(Material lists two-line 48). */
export const LIST_ROW_H = 48;
/** 목록 행 시각 칸 폭 고정 — 시각이 한 세로줄로 서야 훑힌다("12시간 전"이 13px에 들어가는 폭). */
export const LIST_TIME_W = 56;
/** 판단 대기 행(요소 12) — 주 버튼(BUTTON_H)과 같은 표적 높이. */
export const PENDING_ROW_H = 40;
/** 판단 대기 수 칸 폭(오른쪽 정렬) — 17px 세 자리 수가 들어가는 폭. 수가 정보라 먼저 선다. */
export const PENDING_COUNT_W = 40;
/** 카드 조작 버튼 한 변(요소 9) — WCAG 2.5.8 대상 크기 24 이상. 넷이 메타 줄 오른쪽에 붙는다. */
export const CTRL = 28;
/** 경보 줄 높이(요소 2) — 전폭 한 줄. 주 버튼과 같은 표적 높이. */
export const ALERT_H = 40;
/** 왼쪽 색 막대 굵기 — 스포트라이트·목록 행·경보 줄 공용(요소 2·4·11). 색은 범주 채널이라 굵을 필요가 없다. */
export const BAR_W = 3;
/** 진행 막대 높이(요소 9) — 상자 맨 아래 가장자리 한 줄. 화면에서 움직이는 유일한 것이라 가늘게. */
export const PROGRESS_H = 2;
// 표 밖 값(스펙 표에 없지만 부품이 필요로 하는 것 — 이름과 근거를 여기 둔다):
/** `자동` 태그 모서리 — 11px 태그가 컨트롤(RADIUS 6)만큼 둥글면 알약이 된다. RADIUS의 절반. */
export const TAG_RADIUS = 3;
/** 메타 줄 앵커 점 지름 — 13px 글자의 x-높이 근처(점이 이름보다 앞에 나서지 않게). */
export const DOT_D = 8;
/** 목록 행 앵커 막대 불투명도(요소 11) — 지금 스포트라이트에 떠 있는 행만 1.0. */
export const ROW_BAR_ALPHA = 0.6;
/** 진행 막대 불투명도 — 새 색 없이 --muted를 더 낮춰 막대가 글자보다 앞에 나서지 않게. */
export const PROGRESS_ALPHA = 0.4;
```

`src/app/format-time.ts` — `fmtWhen`(5~13행) 바로 뒤에 넣는다.

```ts

/** fmtRecent의 경계 — 7일. 이 안이면 상대 시각, 넘으면 날짜. */
export const RECENT_MS = 7 * 86_400_000;

/** 가까운 일은 상대("3시간 전"), 먼 일은 날짜("09-22") — 홈 스포트라이트 머리말·서재 소식 목록(2026-10-02 스펙 §5
 *  요소 5·11, Atlassian 날짜 지침). "12일 전"은 세어야 읽히지만 날짜는 바로 읽힌다. 경계 7일은 상대 쪽에 넣는다. */
export function fmtRecent(d: Date, now: number): string {
  return now - d.getTime() <= RECENT_MS ? fmtWhen(d, now) : fmtDate(d);
}
```

- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/home/home-scale.test.ts tests/home/format-time.test.ts` · Expected: PASS

- [ ] **Step 5: 실패하는 테스트 작성 — 회전 규칙(순수)**

`tests/home/spotlight-rotation.test.ts`:

```ts
/**
 * 스포트라이트 회전의 순수 규칙(2026-10-02 스펙 §4) — 무대(spotlight-stage)의 타이머 동작을 렌더 없이 여기서 핀한다.
 *   다음 인덱스와 덱 끝 · 멈춤 조건 · 처음부터 정지 · aria-live · 진행 비율 · 노출 1회 · po:nolog ·
 *   덱 끝 교체(실패하면 지금 덱) · 그만 보기 뒤 가리킬 자리 · 링크·색·시각 표기.
 */
import { describe, it, expect } from "vitest";
import {
  FADE_IN_MS, FADE_OUT_MS, SEEN_AFTER_MS, NOLOG_KEY,
  stepIndex, isPaused, startsPlaying, liveMode, progressOf, takeUnseen, isNoLog,
  deckOnWrap, dropCard, cardHref, toneColor, timeLabel,
} from "@/app/home/spotlight-rotation";

const RUN = { playing: true, hover: false, focusVisible: false, hidden: false, fading: false };
const deck = ["a", "b", "c", "d"].map((id) => ({ id }));
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe("상수 — 스펙 §4", () => {
  it("페이드 들어올 때 150ms · 나갈 때 75ms · 노출 2초 · 검증용 창 키 po:nolog", () => {
    expect(FADE_IN_MS).toBe(150);
    expect(FADE_OUT_MS).toBe(75);
    expect(SEEN_AFTER_MS).toBe(2000);
    expect(NOLOG_KEY).toBe("po:nolog");
  });
});

describe("stepIndex — 다음 인덱스와 덱 끝", () => {
  it("앞으로 가다 마지막 장을 넘으면 첫 장 + wrapped(덱을 다 보여 줬다)", () => {
    expect(stepIndex(0, 1, 4)).toEqual({ index: 1, wrapped: false });
    expect(stepIndex(2, 1, 4)).toEqual({ index: 3, wrapped: false });
    expect(stepIndex(3, 1, 4)).toEqual({ index: 0, wrapped: true });
  });
  it("뒤로 첫 장을 넘으면 마지막 장 — 덱 끝이 아니다(다음 덱을 부르지 않는다)", () => {
    expect(stepIndex(0, -1, 4)).toEqual({ index: 3, wrapped: false });
    expect(stepIndex(2, -1, 4)).toEqual({ index: 1, wrapped: false });
  });
  it("1장·0장은 회전이 없다(스펙 §4 — 후보 1장이면 회전 없음)", () => {
    expect(stepIndex(0, 1, 1)).toEqual({ index: 0, wrapped: false });
    expect(stepIndex(0, -1, 0)).toEqual({ index: 0, wrapped: false });
  });
});

describe("isPaused — 멈춤 조건", () => {
  it("자동 전환 켜짐 + 방해 없음이면 돈다", () => {
    expect(isPaused(RUN)).toBe(false);
  });
  it("꺼짐 · 마우스 올림 · 키보드 포커스 · 탭 숨김 · 페이드 중 — 하나라도 참이면 멈춘다", () => {
    expect(isPaused({ ...RUN, playing: false })).toBe(true);
    expect(isPaused({ ...RUN, hover: true })).toBe(true);
    expect(isPaused({ ...RUN, focusVisible: true })).toBe(true);
    expect(isPaused({ ...RUN, hidden: true })).toBe(true);
    expect(isPaused({ ...RUN, fading: true })).toBe(true);
  });
});

describe("startsPlaying — 처음부터 정지", () => {
  it("2단·움직임 허용·2장 이상이면 돈다", () => {
    expect(startsPlaying({ reducedMotion: false, twoColumn: true, deckSize: 3 })).toBe(true);
  });
  it("prefers-reduced-motion · 단일 열 · 1장 이하는 처음부터 정지(WCAG 2.2.2)", () => {
    expect(startsPlaying({ reducedMotion: true, twoColumn: true, deckSize: 3 })).toBe(false);
    expect(startsPlaying({ reducedMotion: false, twoColumn: false, deckSize: 3 })).toBe(false);
    expect(startsPlaying({ reducedMotion: false, twoColumn: true, deckSize: 1 })).toBe(false);
    expect(startsPlaying({ reducedMotion: false, twoColumn: true, deckSize: 0 })).toBe(false);
  });
});

describe("liveMode · progressOf", () => {
  it("회전 중엔 off, 멈추면 polite(APG Carousel)", () => {
    expect(liveMode(false)).toBe("off");
    expect(liveMode(true)).toBe("polite");
  });
  it("진행 비율은 0~1로 자른다 · 장당 시간이 0 이하면 끝난 것으로 본다", () => {
    expect(progressOf(0, 8000)).toBe(0);
    expect(progressOf(4000, 8000)).toBe(0.5);
    expect(progressOf(9000, 8000)).toBe(1);
    expect(progressOf(-5, 8000)).toBe(0);
    expect(progressOf(10, 0)).toBe(1);
  });
});

describe("takeUnseen — 한 방문에 같은 카드는 한 번만", () => {
  it("처음이면 true(집합에 넣는다), 두 번째부터 false", () => {
    const sent = new Set<string>();
    expect(takeUnseen(sent, "a")).toBe(true);
    expect(takeUnseen(sent, "a")).toBe(false);
    expect(takeUnseen(sent, "b")).toBe(true);
    expect([...sent]).toEqual(["a", "b"]);
  });
});

describe("isNoLog — 검증용 창", () => {
  const store = (v: string | null) => ({ getItem: (k: string) => (k === NOLOG_KEY ? v : null) });
  it('localStorage["po:nolog"]==="1"일 때만 참', () => {
    expect(isNoLog(store("1"))).toBe(true);
    expect(isNoLog(store("0"))).toBe(false);
    expect(isNoLog(store(null))).toBe(false);
  });
  it("저장소가 없거나 읽기가 던지면 '기록함'이 기본", () => {
    expect(isNoLog(null)).toBe(false);
    expect(isNoLog({ getItem: () => { throw new Error("SecurityError"); } })).toBe(false);
  });
});

describe("deckOnWrap — 덱 끝 교체", () => {
  it("받아 둔 덱이 있으면 그것, 없거나 비었으면 지금 덱을 다시 돈다", () => {
    const fetched = [{ id: "x" }];
    expect(deckOnWrap(deck, fetched)).toBe(fetched);
    expect(deckOnWrap(deck, null)).toBe(deck);
    expect(deckOnWrap(deck, [])).toBe(deck);
  });
});

describe("dropCard — 그만 보기 뒤 가리킬 자리", () => {
  it("지금 카드보다 앞 카드가 빠지면 한 칸 당겨 지금 카드를 그대로 가리킨다", () => {
    const r = dropCard(deck, 2, "a");
    expect(ids(r.deck)).toEqual(["b", "c", "d"]);
    expect(r.deck[r.index].id).toBe("c");
  });
  it("지금 카드가 빠지면 같은 자리 = 다음 카드", () => {
    const r = dropCard(deck, 2, "c");
    expect(ids(r.deck)).toEqual(["a", "b", "d"]);
    expect(r.deck[r.index].id).toBe("d");
  });
  it("뒤 카드가 빠지면 자리 그대로 · 마지막 장이 빠지면 첫 장으로", () => {
    expect(dropCard(deck, 2, "d").index).toBe(2);
    const last = dropCard(deck, 3, "d");
    expect(last.deck[last.index].id).toBe("a");
  });
  it("모르는 id는 그대로(같은 배열) · 한 장뿐이면 빈 덱", () => {
    const same = dropCard(deck, 1, "zz");
    expect(same.deck).toBe(deck);
    expect(same.index).toBe(1);
    expect(dropCard([{ id: "a" }], 0, "a")).toEqual({ deck: [], index: 0 });
  });
});

describe("표기 규칙 — 링크 · 증감 색 · 시각", () => {
  it("내부 경로는 홈을 복귀처로 싣고(해시·쿼리 보존), 바깥 주소는 그대로", () => {
    expect(cardHref("/papers/p1")).toBe("/papers/p1?from=%2F");
    expect(cardHref("/concepts/x#def")).toBe("/concepts/x?from=%2F#def");
    expect(cardHref("/a?b=1")).toBe("/a?b=1&from=%2F");
    expect(cardHref("https://www.semanticscholar.org/paper/1")).toBe("https://www.semanticscholar.org/paper/1");
  });
  it("증감 색은 기존 변수(--ok·--err)", () => {
    expect(toneColor("up")).toBe("var(--ok)");
    expect(toneColor("down")).toBe("var(--err)");
  });
  it("시각 — 마운트 전(now null)·깨진 값은 비우고, 아니면 가까우면 상대·멀면 날짜 + title 절대", () => {
    const now = new Date("2026-10-02T12:00:00").getTime();
    expect(timeLabel("2026-10-02T09:00:00.000Z", null)).toEqual({ text: "", title: undefined });
    expect(timeLabel("not-a-date", now)).toEqual({ text: "", title: undefined });
    expect(timeLabel(new Date("2026-10-02T09:00:00").toISOString(), now)).toEqual({ text: "3시간 전", title: "10-02 09:00" });
    expect(timeLabel(new Date("2026-09-22T09:00:00").toISOString(), now).text).toBe("09-22");
  });
});
```

- [ ] **Step 6: 실패 확인** — Run: `npx vitest run tests/home/spotlight-rotation.test.ts` · Expected: FAIL(`Cannot find module '@/app/home/spotlight-rotation'`)

- [ ] **Step 7: 구현 — `src/app/home/spotlight-rotation.ts`**

```ts
/**
 * 스포트라이트 회전의 순수 규칙(2026-10-02 "홈 재설계 — 스포트라이트 모듈" 스펙 §4) — 시계·DOM·저장소·네트워크를 모른다.
 *
 * spotlight-stage.tsx("use client")는 이 함수들을 **배선만** 한다: requestAnimationFrame·visibilitychange·matchMedia·
 * localStorage·API 호출은 거기 있고, "다음은 몇 번째인가 · 지금 멈춰야 하나 · 이 카드를 노출로 셀까 · 숨긴 카드를 빼면
 * 어디를 가리키나"는 여기 있다. 타이머 동작을 렌더 없이 테스트하려고 뗐다(tests/home/spotlight-rotation.test.ts).
 * 카드·목록이 같이 쓰는 작은 표기 규칙(링크·증감 색·시각)도 두 벌이 되지 않게 여기 둔다.
 *
 * import는 순수 모듈(nav-back·format-time)뿐 — "use client" 번들 규율(tests/home/home-structure.test.ts).
 */
import { withFrom } from "@/app/nav-back";
import { fmtAbs, fmtRecent } from "@/app/format-time";

/** 전환 페이드(스펙 §4 "전환" — 들어올 때 150ms · 나갈 때 75ms, Material fade). 밀리는 움직임은 없다. */
export const FADE_IN_MS = 150;
export const FADE_OUT_MS = 75;
/** 노출 = 탭이 보이는 상태로 카드가 2초 이상 떠 있음(스펙 §4 "노출 기록"). 스치듯 넘긴 카드를 "봤다"로 세지 않는다. */
export const SEEN_AFTER_MS = 2000;
/** 검증용 브라우저 창 표지 — 값이 "1"이면 노출·클릭을 보내지 않는다(스펙 §4 — 방문 기록도 같은 키를 본다). */
export const NOLOG_KEY = "po:nolog";

/** ⋯ 메뉴의 조절 셋 — POST /api/spotlight/feedback의 action 중 홈이 보내는 것(restore는 /spotlight 페이지 몫). */
export type FeedbackAction = "less" | "more" | "dismiss";

/** 한 칸 앞/뒤. 앞으로 가다 마지막 장을 넘으면 첫 장 + wrapped(= 덱을 다 보여 줬다 → 다음 덱 차례).
 *  뒤로 도는 것은 덱 끝이 아니다. 1장 이하는 회전이 없다(스펙 §4). */
export function stepIndex(index: number, delta: 1 | -1, size: number): { index: number; wrapped: boolean } {
  if (size <= 1) return { index: 0, wrapped: false };
  const raw = index + delta;
  return { index: ((raw % size) + size) % size, wrapped: delta === 1 && raw >= size };
}

export type PauseState = { playing: boolean; hover: boolean; focusVisible: boolean; hidden: boolean; fading: boolean };

/** 멈춤 조건(스펙 §4 "멈춤") — 자동 전환 꺼짐 · 마우스 올림 · 키보드 포커스(:focus-visible만 — 마우스로 누른 버튼에 남은
 *  포커스가 회전을 붙잡지 않게) · 탭 숨김 · 페이드 중. 하나라도 참이면 시계가 선다(벗어나면 그 자리에서 이어서). */
export function isPaused(s: PauseState): boolean {
  return !s.playing || s.hover || s.focusVisible || s.hidden || s.fading;
}

/** 처음부터 돌릴까 — 줄인 움직임 설정 · 단일 열(TWO_COL_MIN_W 미만) · 1장 이하면 처음부터 정지(WCAG 2.2.2 · NN/g auto-forwarding).
 *  단일 열에서 카드는 읽기·판단 대기 아래에 있어 돌아도 보는 사람이 없다. */
export function startsPlaying(env: { reducedMotion: boolean; twoColumn: boolean; deckSize: number }): boolean {
  return !env.reducedMotion && env.twoColumn && env.deckSize > 1;
}

/** 회전 중엔 읽어 주지 않고(off), 멈추면 바뀐 카드를 읽어 준다(polite) — W3C APG Carousel. */
export function liveMode(paused: boolean): "off" | "polite" {
  return paused ? "polite" : "off";
}

/** 진행 막대 비율 0~1. 장당 시간이 0 이하(잘못된 값)면 끝난 것으로 본다 — 멈춰 선 채 남지 않게. */
export function progressOf(elapsedMs: number, dwellMs: number): number {
  if (dwellMs <= 0) return 1;
  return Math.min(1, Math.max(0, elapsedMs / dwellMs));
}

/** 한 방문에 같은 카드는 한 번만 노출로 센다(스펙 §4) — 처음이면 집합에 넣고 true. 집합은 무대가 방문 동안 쥔다. */
export function takeUnseen(sent: Set<string>, id: string): boolean {
  if (sent.has(id)) return false;
  sent.add(id);
  return true;
}

/** po:nolog 판정. 저장소가 없거나 읽기가 던지면(사생활 모드 일부) "기록함"이 기본이다 — 검증용 창은 명시해야 한다. */
export function isNoLog(storage: Pick<Storage, "getItem"> | null): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(NOLOG_KEY) === "1";
  } catch {
    return false;
  }
}

/** 덱 끝에서 갈아 끼울 덱 — 받아 둔 덱이 없거나(요청 실패) 비었으면 지금 덱을 다시 돈다(스펙 §4).
 *  같은 카드가 다시 와도 괜찮다: 본 카드는 서버의 본 횟수 할인으로 다음 덱에서 밀린다. */
export function deckOnWrap<T>(current: T[], fetched: T[] | null): T[] {
  return fetched && fetched.length > 0 ? fetched : current;
}

/** "그만 보기"로 카드 한 장을 뺀 덱과 다음에 가리킬 자리. 지금 카드가 빠지면 같은 자리(= 다음 카드)를,
 *  앞 카드가 빠지면 한 칸 당겨 지금 카드를 그대로 가리킨다. 마지막 장이 빠지면 첫 장으로 돈다. */
export function dropCard<T extends { id: string }>(deck: T[], index: number, id: string): { deck: T[]; index: number } {
  const at = deck.findIndex((c) => c.id === id);
  if (at < 0) return { deck, index };
  const next = deck.filter((c) => c.id !== id);
  if (next.length === 0) return { deck: next, index: 0 };
  const shifted = at < index ? index - 1 : index;
  return { deck: next, index: shifted % next.length };
}

/** 카드 목적지 — 내부 경로면 홈을 복귀처로 싣는다(nav-back 규약, 홈의 다른 링크와 같다). 바깥 주소는 그대로. */
export function cardHref(href: string): string {
  return href.startsWith("/") ? withFrom(href, "/") : href;
}

/** 증감 색(요소 7) — 부호와 함께 쓴다(색만으로 전달 금지, WCAG 1.4.1). 새 색 없음. */
export function toneColor(tone: "up" | "down"): string {
  return tone === "up" ? "var(--ok)" : "var(--err)";
}

/** 머리말·목록의 시각(요소 5·11): 7일 이내 상대, 넘으면 날짜, title엔 절대 시각.
 *  now가 null(마운트 전)이면 비운다 — 서버와 브라우저의 "N분 전"이 갈라지는 하이드레이션 불일치를 만들지 않는다. */
export function timeLabel(occurredAt: string, now: number | null): { text: string; title: string | undefined } {
  if (now === null) return { text: "", title: undefined };
  const d = new Date(occurredAt);
  if (Number.isNaN(d.getTime())) return { text: "", title: undefined };
  return { text: fmtRecent(d, now), title: fmtAbs(d) };
}
```

- [ ] **Step 8: 통과 확인** — Run: `npx vitest run tests/home/spotlight-rotation.test.ts` · Expected: PASS

- [ ] **Step 9: 실패하는 테스트 작성 — 경보 줄 · 판단 대기**

`tests/home/alert-row-render.test.tsx`:

```tsx
/**
 * 경보 줄(2026-10-02 스펙 §5 요소 2 · §6) — 이상이 있을 때만 맨 위 한 줄.
 *   ① null이면 아무것도 그리지 않는다(정상일 때 조용하게) ② ● + 등급 낱말 + 무슨 일 + 링크 1개(색만으로 말하지 않는다)
 *   ③ 행동 필요 = --err · 참고 = --accent-gold 왼쪽 3px 막대 ④ 여러 건이면 "외 N건" ⑤ 40px 한 줄 · 닫기 없음
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import AlertRow, { alertLinkLabel } from "@/app/home/alert-row";
import type { HomeAlert } from "@/spotlight/alerts";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (alert: HomeAlert | null) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}><AlertRow alert={alert} /></AppRouterContext.Provider>);

const failing: HomeAlert = { severity: "action", label: "실패 중", text: "개념 큐레이션 · 마지막 성공 09-26", href: "/status/jobs", more: 2 };
const info: HomeAlert = { severity: "info", label: "참고", text: "claude 한도 정지 · 14:00 자동 재개", href: "/status/jobs", more: 0 };

describe("AlertRow", () => {
  it("경보가 없으면 아무것도 그리지 않는다", () => {
    expect(render(null)).toBe("");
  });

  it("● + 등급 낱말 + 무슨 일 + 외 N건 + 링크 하나", () => {
    const html = render(failing);
    expect(html).toContain("●");
    expect(html).toContain(">실패 중</strong>");
    expect(html).toContain(" — 개념 큐레이션 · 마지막 성공 09-26");
    expect(html).toContain(" · 외 2건");
    expect(html.match(/<a /g) ?? []).toHaveLength(1);
    expect(html).toMatch(/<a [^>]*href="\/status\/jobs\?from=%2F"[^>]*>잡 관리 →<\/a>/);
    expect(html).not.toContain("<button"); // 닫기 없음 — 해결되면 사라진다
  });

  it("행동 필요는 --err, 참고는 --accent-gold 막대 · 외 0건이면 그 말이 없다", () => {
    expect(render(failing)).toContain("border-left:3px solid var(--err)");
    const html = render(info);
    expect(html).toContain("border-left:3px solid var(--accent-gold)");
    expect(html).not.toContain("외 ");
  });

  it("높이 40 한 줄", () => {
    expect(render(failing)).toContain("height:40px");
  });

  it("링크 낱말은 목적지 이름 — 모르는 경로도 줄은 선다", () => {
    expect(alertLinkLabel("/status/jobs")).toBe("잡 관리 →");
    expect(alertLinkLabel("/status")).toBe("운영 상태 →");
    expect(alertLinkLabel("/status?tab=x")).toBe("운영 상태 →");
    expect(alertLinkLabel("/elsewhere")).toBe("자세히 →");
  });
});
```

`tests/home/pending-block-render.test.tsx`:

```tsx
/**
 * 판단 대기(2026-10-02 스펙 §5 요소 12) — 사람이 판단해야 끝나는 덱의 남은 수.
 *   ① 전부 0이면 블록이 없다 ② 0건 행은 없다 ③ 순서 고정: 인용 확인 · 인박스 여정 · 출처 확정 · 개념 제안
 *   ④ 수는 17px 600 --accent-gold, 폭 40 오른쪽 정렬 · 행 40px ⑤ 이름이 목적지(복귀처 실음)
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import PendingBlock, { PENDING_ROWS, PENDING_TITLE } from "@/app/home/pending-block";
import type { OpsQueueCounts } from "@/ops/status-data";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const counts = (o: Partial<OpsQueueCounts>): OpsQueueCounts => ({ citations: 0, inbox: 0, venue: 0, curate: 0, ...o });
const render = (c: OpsQueueCounts) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}><PendingBlock counts={c} /></AppRouterContext.Provider>);

describe("PendingBlock", () => {
  it("전부 0이면 블록이 없다", () => {
    expect(render(counts({}))).toBe("");
  });

  it("행 순서는 고정 — 값이 큰 순이 아니다(자리 기억)", () => {
    expect(PENDING_ROWS.map((r) => r.key)).toEqual(["citations", "inbox", "venue", "curate"]);
    const html = render(counts({ citations: 1, inbox: 9, venue: 3, curate: 40 }));
    const pos = ["인용 확인", "인박스 여정", "출처 확정", "개념 제안"].map((s) => html.indexOf(s));
    expect(pos.every((p) => p > 0)).toBe(true);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
  });

  it("0건 행은 그리지 않는다", () => {
    const html = render(counts({ inbox: 2 }));
    expect(html).toContain(PENDING_TITLE);
    expect(html).toContain("인박스 여정");
    for (const gone of ["인용 확인", "출처 확정", "개념 제안"]) expect(html).not.toContain(gone);
    expect(html.match(/<a /g) ?? []).toHaveLength(1);
  });

  it("수는 17px 600 금색, 폭 40 오른쪽 정렬 · 행 40px", () => {
    const html = render(counts({ citations: 12 }));
    expect(html).toContain("width:40px");
    expect(html).toContain("text-align:right");
    expect(html).toContain("font-size:17px");
    expect(html).toContain("color:var(--accent-gold)");
    expect(html).toContain(">12</span>");
    expect(html).toContain("height:40px");
  });

  it("이름이 목적지 — 홈을 복귀처로 싣는다", () => {
    const html = render(counts({ citations: 1, inbox: 1, venue: 1, curate: 1 }));
    for (const href of ["/reconcile", "/inbox", "/venues/confirm", "/concepts/proposals"]) {
      expect(html).toContain(`href="${href}?from=%2F"`);
    }
  });
});
```

- [ ] **Step 10: 실패 확인** — Run: `npx vitest run tests/home/alert-row-render.test.tsx tests/home/pending-block-render.test.tsx` · Expected: FAIL(`Cannot find module '@/app/home/alert-row'` · `'@/app/home/pending-block'`)

- [ ] **Step 11: 구현 — `alert-row.tsx` · `pending-block.tsx`**

`src/app/home/alert-row.tsx`:

```tsx
/**
 * 경보 줄(2026-10-02 "홈 재설계 — 스포트라이트 모듈" 스펙 §5 요소 2 · §6) — 운영 이상이 있을 때만 맨 위 전폭 한 줄.
 * 카드가 아니라 고정 자리다(SP2: 알아야 할 것은 회전시키지 않는다). 서버 컴포넌트, 순수 props —
 * 무엇을 경보로 볼지·등급·"외 N건"은 src/spotlight/alerts.ts(loadHomeAlert)가 정하고 이 부품은 값의 뜻을 모른다.
 *
 *   ● + 등급 낱말 + 무슨 일 + 링크 1개. 색만으로 말하지 않는다(WCAG 1.4.1 — 낱말 병기).
 *   닫기 없음: 해결되면 사라진다. 여러 건이면 가장 심각한 것 하나 + "외 N건"(Primer·Carbon — 한 화면에 1개, 행동 1개).
 */
import Link from "next/link";
import type { HomeAlert } from "@/spotlight/alerts";
import { withFrom } from "@/app/nav-back";
import { tKo } from "@/app/terms";
import { ALERT_H, BAR_W, FS, GAP, RADIUS } from "./home-scale";

/** 링크 낱말 = 목적지 이름(정보 향기). 로더가 주는 목적지는 둘(스펙 §6 표) — 모르는 경로가 와도 줄은 선다. */
const LINK_LABEL: Record<string, string> = {
  "/status/jobs": `${tKo("jobs")} →`,
  "/status": `${tKo("status")} →`,
};

export function alertLinkLabel(href: string): string {
  return LINK_LABEL[href.split(/[?#]/)[0]] ?? "자세히 →";
}

export default function AlertRow({ alert }: { alert: HomeAlert | null }) {
  if (!alert) return null; // 정상일 때 조용하게 — 자리도 차지하지 않는다(calm technology)
  const tone = alert.severity === "action" ? "var(--err)" : "var(--accent-gold)";
  const more = alert.more > 0 ? ` · 외 ${alert.more}건` : "";
  return (
    <section
      aria-label="운영 경보"
      data-severity={alert.severity}
      style={{
        height: ALERT_H, boxSizing: "border-box", display: "flex", alignItems: "center", gap: GAP.inner,
        padding: `0 ${GAP.inner * 2}px`, background: "var(--surface)", border: "1px solid var(--border)",
        borderLeft: `${BAR_W}px solid ${tone}`, borderRadius: RADIUS, fontSize: FS[0], minWidth: 0,
      }}
    >
      <span aria-hidden style={{ color: tone, flex: "0 0 auto" }}>●</span>
      {/* 한 줄을 넘으면 말줄임 — 전문은 title에(40px 고정 높이가 깨지지 않게). */}
      <span
        title={`${alert.label} — ${alert.text}${more}`}
        style={{ flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
      >
        <strong style={{ color: tone, fontWeight: 600 }}>{alert.label}</strong>
        <span style={{ color: "var(--text)" }}>{` — ${alert.text}`}</span>
        {more !== "" && <span style={{ color: "var(--muted)" }}>{more}</span>}
      </span>
      <Link href={withFrom(alert.href, "/")} style={{ color: "var(--link)", textDecoration: "none", flex: "0 0 auto" }}>
        {alertLinkLabel(alert.href)}
      </Link>
    </section>
  );
}
```

`src/app/home/pending-block.tsx`:

```tsx
/**
 * 판단 대기(2026-10-02 "홈 재설계 — 스포트라이트 모듈" 스펙 §5 요소 12 · §6) — 사람이 판단해야 끝나는 덱의 남은 수.
 * 카드가 아니라 고정 자리다(SP2). 서버 컴포넌트, 순수 props — 수는 loadOpsQueueCounts 그대로(nav 뱃지·/status와 같은
 * 계산 한 벌, 홈 요청에서 한 번만 부른다).
 *
 *   행 40px: 수(17px 600 --accent-gold, 폭 40 오른쪽 정렬) + 이름 + →. 수가 정보라 먼저, 이름이 목적지(정보 향기).
 *   순서 고정(자리 기억) — 앞 셋은 덱 순환 표(QUEUE_DECKS) 그대로, 넷째 큐레이터 제안은 덱 순환에 없는 덱이라 여기서 잇는다.
 *   0건 행은 없고 전부 0이면 블록도 없다(Material badge — 0이면 숨김). 상태 한 줄의 "대기열 N" 합계를 이 블록이 이름으로 대신한다.
 */
import Link from "next/link";
import type { OpsQueueCounts } from "@/ops/status-data";
import { QUEUE_DECKS, type QueueDeck } from "@/ops/queue-cycle";
import { withFrom } from "@/app/nav-back";
import { tKo } from "@/app/terms";
import { FS, FS_BADGE, GAP, PENDING_COUNT_W, PENDING_ROW_H } from "./home-scale";

export const PENDING_TITLE = "판단 대기";

/** 인용 확인 · 인박스 여정 · 출처 확정(덱 순환과 같은 표) · 개념 제안(→ /concepts/proposals — status-data OpsQueueCounts.curate). */
export const PENDING_ROWS: QueueDeck[] = [
  ...QUEUE_DECKS,
  { key: "curate", href: "/concepts/proposals", label: tKo("conceptProposals") },
];

export default function PendingBlock({ counts }: { counts: OpsQueueCounts }) {
  const rows = PENDING_ROWS.filter((r) => counts[r.key] > 0);
  if (rows.length === 0) return null; // 기다리는 판단이 없으면 자리도 없다
  return (
    <section aria-label={PENDING_TITLE} style={{ display: "flex", flexDirection: "column", gap: GAP.inner, minWidth: 0 }}>
      <span style={{ fontSize: FS_BADGE, letterSpacing: 0.8, color: "var(--muted)" }}>{PENDING_TITLE}</span>
      <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
        {rows.map((r) => (
          <li key={r.key}>
            <Link
              href={withFrom(r.href, "/")}
              className="pending-row"
              style={{
                display: "flex", alignItems: "center", gap: GAP.inner, height: PENDING_ROW_H, boxSizing: "border-box",
                borderBottom: "1px solid var(--border)", textDecoration: "none", paddingRight: GAP.inner,
              }}
            >
              <span
                style={{
                  width: PENDING_COUNT_W, flex: "0 0 auto", textAlign: "right", fontSize: FS[1], fontWeight: 600,
                  fontVariantNumeric: "tabular-nums", color: "var(--accent-gold)",
                }}
              >
                {counts[r.key]}
              </span>
              <span style={{ flex: 1, minWidth: 0, fontSize: FS[0], color: "var(--text)" }}>{r.label}</span>
              <span aria-hidden style={{ fontSize: FS[0], color: "var(--muted)" }}>→</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
```

- [ ] **Step 12: 통과 확인** — Run: `npx vitest run tests/home/alert-row-render.test.tsx tests/home/pending-block-render.test.tsx` · Expected: PASS

- [ ] **Step 13: 실패하는 테스트 작성 — 스포트라이트 카드**

`tests/helpers/spotlight-views.ts`(렌더 테스트 셋이 같이 쓰는 견본):

```ts
/**
 * 홈 스포트라이트 렌더 테스트의 CardView 견본 — 2026-10-02 탐침의 실제 모양(인용 급증 · PPO)을 본떴다.
 * vitest는 TZ=UTC라 로컬 시각 문자열 = UTC다(VIEW_NOW 12:00, occurredAt 09:00 → "3시간 전" · title "10-02 09:00").
 */
import type { CardView } from "@/spotlight/types";

export const VIEW_NOW = new Date("2026-10-02T12:00:00").getTime();

export function cardView(over: Partial<CardView> = {}): CardView {
  return {
    id: "c-surge",
    kind: "citation_surge",
    family: "world",
    kindLabel: "인용 급증",
    glyph: "↗",
    auto: false,
    subject: "Proximal Policy Optimization Algorithms",
    payload: "31,090 → 31,535",
    delta: { text: "+445", tone: "up" },
    reason: "서재 7편이 인용",
    href: "/papers/p-ppo",
    anchor: { name: "Reinforcement Learning", hue: "#5ecb8a" },
    occurredAt: new Date("2026-10-02T09:00:00").toISOString(),
    visited: false,
    dwellMs: 8000,
    ...over,
  };
}
```

`tests/home/spotlight-card-render.test.tsx`:

```tsx
/**
 * 스포트라이트 카드(2026-10-02 스펙 §5 요소 3~9 · §8 "화면") — 정적 렌더로 잡는 계약:
 *   ① DOM 순서: 조작(멈춤/재생 → 이전 → 다음 → ⋯)이 맨 앞(탭 순서 첫 번째), 내용은 머리말 → 대상 → 변화 값 → 메타
 *   ② 카드 전체 = 한 클릭 대상(대상 링크 하나, 별도 CTA 없음) · 화면에 번호 없음(aria-label만)
 *   ③ 슬라이드 접근성: roledescription·라벨·aria-live(회전 중 off/멈추면 polite)·버튼 낱말이 상태를 따른다
 *   ④ 1장이면 회전 조작·진행 막대가 없다(⋯는 남는다)
 *   ⑤ 머리말(글리프·종류 낱말·자동 태그·시각) · 변화 값(23px · 부호+색) · 막대(앵커 색, 없으면 잔여 회색) · 높이 168
 *   ⑥ ⋯ 메뉴 넷 — 조절 셋 + 왜 이 카드인가(/spotlight#카드)
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import SpotlightCard, { WHY_LABEL, type SpotlightCardProps } from "@/app/home/spotlight-card";
import { RESIDUAL_HUE } from "@/anchors/palette";
import { cardView, VIEW_NOW } from "../helpers/spotlight-views";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const noop = () => {};
const base: SpotlightCardProps = {
  card: cardView(), index: 0, total: 5, now: VIEW_NOW, playing: true, live: "off", fade: "in",
  onTogglePlay: noop, onPrev: noop, onNext: noop, onOpen: noop, onFeedback: noop,
};
const render = (p: Partial<SpotlightCardProps> = {}) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <SpotlightCard {...base} {...p} />
    </AppRouterContext.Provider>,
  );

describe("SpotlightCard — 구조 순서", () => {
  it("조작이 DOM 맨 앞(멈춤 → 이전 → 다음 → ⋯), 내용은 머리말 → 대상 → 변화 값 → 메타", () => {
    const html = render();
    const seq = [
      'aria-label="자동 전환 멈춤"', 'aria-label="이전 카드"', 'aria-label="다음 카드"', 'aria-label="카드 메뉴"',
      "인용 급증", 'href="/papers/p-ppo?from=%2F"', "31,090 → 31,535", "Reinforcement Learning · 서재 7편이 인용",
    ];
    const pos = seq.map((s) => html.indexOf(s));
    expect(pos.every((p) => p >= 0)).toBe(true);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
  });

  it("카드 전체가 한 클릭 대상 — 링크는 대상 하나(::after 덮개 클래스), 별도 CTA 없음", () => {
    const html = render();
    expect(html.match(/<a /g) ?? []).toHaveLength(1);
    expect(html).toContain('class="spot-cover"');
  });

  it("화면에 번호가 없다 — '1 / 5'는 aria-label에만", () => {
    const html = render();
    expect(html.split("1 / 5")).toHaveLength(2);
    expect(html).toContain('aria-label="카드 1 / 5"');
  });
});

describe("SpotlightCard — 접근성", () => {
  it("슬라이드 역할 · 회전 중 aria-live off", () => {
    const html = render();
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-roledescription="slide"');
    expect(html).toContain('aria-live="off"');
    expect(html).toContain("⏸");
  });

  it("멈추면 polite · 꺼져 있으면 버튼 낱말이 '시작'으로", () => {
    const html = render({ live: "polite", playing: false });
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('aria-label="자동 전환 시작"');
    expect(html).toContain("▶");
  });

  it("1장이면 회전 조작·진행 막대가 없다 — ⋯는 남고 메타 줄은 버튼 하나만큼만 비운다", () => {
    const html = render({ total: 1 });
    for (const gone of ["자동 전환", "이전 카드", "다음 카드", "data-spotlight-progress"]) expect(html).not.toContain(gone);
    expect(html).toContain('aria-label="카드 메뉴"');
    expect(html).toContain("padding-right:28px");
    expect(render()).toContain("padding-right:112px");
  });
});

describe("SpotlightCard — 머리말 · 변화 값 · 막대", () => {
  it("글리프 + 종류 낱말 + (자동이면) 자동 태그 · 시각은 상대, title은 절대", () => {
    const html = render({ card: cardView({ glyph: "◆", kindLabel: "개념 병합", auto: true }) });
    expect(html).toContain("◆");
    expect(html).toContain("개념 병합");
    expect(html).toContain(">자동</span>");
    expect(html).toContain("3시간 전");
    expect(html).toContain('title="10-02 09:00"');
    expect(render()).not.toContain(">자동</span>");
  });

  it("마운트 전(now null)에는 시각을 비운다", () => {
    expect(render({ now: null })).not.toContain("시간 전");
  });

  it("변화 값은 23px 600 tabular-nums · 증감은 부호 + 색", () => {
    const html = render();
    expect(html).toContain("font-size:23px");
    expect(html).toContain("font-variant-numeric:tabular-nums");
    expect(html).toMatch(/color:var\(--ok\)"> \+445/);
    expect(render({ card: cardView({ delta: { text: "-12", tone: "down" } }) })).toMatch(/color:var\(--err\)"> -12/);
  });

  it("변화 값도 증감도 없으면 그 줄이 없다", () => {
    expect(render({ card: cardView({ payload: "", delta: null }) })).not.toContain("font-size:23px");
  });

  it("왼쪽 3px 막대 = 앵커 색, 없으면 잔여 회색(메타 줄엔 근거 조각만) · 상자 높이 168", () => {
    const html = render();
    expect(html).toContain("border-left:3px solid #5ecb8a");
    expect(html).toContain("height:168px");
    const bare = render({ card: cardView({ anchor: null }) });
    expect(bare).toContain(`border-left:3px solid ${RESIDUAL_HUE}`);
    expect(bare).not.toContain("Reinforcement Learning");
    expect(bare).toContain("서재 7편이 인용");
  });
});

describe("SpotlightCard — ⋯ 메뉴", () => {
  it("닫혀 있으면 항목이 없다", () => {
    const html = render();
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("이 종류 덜 보기");
  });

  it("펼치면 넷 — 덜 보기 · 더 보기 · 그만 보기 · 왜 이 카드인가(/spotlight#카드 id)", () => {
    const html = render({ initialMenuOpen: true });
    expect(html).toContain('aria-expanded="true"');
    const pos = ["이 종류 덜 보기", "이 종류 더 보기", "이 카드 그만 보기", WHY_LABEL].map((s) => html.indexOf(s));
    expect(pos.every((p) => p > 0)).toBe(true);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
    expect(html).toContain('href="/spotlight?from=%2F#c-surge"');
  });
});
```

- [ ] **Step 14: 실패 확인** — Run: `npx vitest run tests/home/spotlight-card-render.test.tsx` · Expected: FAIL(`Cannot find module '@/app/home/spotlight-card'`)

- [ ] **Step 15: 구현 — `spotlight-card.tsx` · globals.css 규칙**

`src/app/home/spotlight-card.tsx`:

```tsx
"use client";

/**
 * 스포트라이트 카드 한 장(2026-10-02 "홈 재설계 — 스포트라이트 모듈" 스펙 §5 요소 3~9) — 표시와 조작 버튼만.
 * 회전·노출 기록·덱 교체는 SpotlightStage가 갖고, 이 부품은 받은 카드 한 장과 콜백을 그린다(정적 렌더 테스트 경계).
 *
 * DOM 순서 = 탭 순서: 조작 버튼(멈춤/재생 → 이전 → 다음 → ⋯)이 **맨 앞**이다 — 움직이는 내용을 키보드로 먼저 멈출 수
 * 있어야 한다(W3C APG Carousel · WCAG 2.2.2). 보이는 자리는 메타 줄 오른쪽(절대 위치)이고, 그 대가로 메타 줄은
 * 버튼 수만큼 오른쪽을 비운다. 내용 순서는 머리말 → 대상 → 변화 값 → 메타(정보 낱말이 먼저 — NN/g First 2 Words).
 *
 *   막대   왼쪽 3px = 대상의 주 앵커 색(없으면 잔여 회색) — 지도·레일·목록과 같은 색이라 뜻을 빌려 온다.
 *   대상   17px 600, 최대 2줄. 이 링크의 ::after가 카드 전체를 덮는다(카드 = 한 클릭 대상, 안에 별도 CTA 없음).
 *   변화 값 23px 600 tabular-nums — 카드에서 가장 크다. "이전 → 이후" + 부호 있는 증감(색 --ok/--err).
 *   번호   화면에 없다(aria-label만) — 덱이 추첨이라 "3 / 8"은 거짓이 된다.
 */
import { useId, useState, type Ref } from "react";
import Link from "next/link";
import type { CardView } from "@/spotlight/types";
import { RESIDUAL_HUE } from "@/anchors/palette";
import { withFrom } from "@/app/nav-back";
import {
  BAR_W, CTRL, DOT_D, FS, FS_BADGE, GAP, PROGRESS_ALPHA, PROGRESS_H, RADIUS, SPOTLIGHT_H, TAG_RADIUS,
} from "./home-scale";
import { FADE_IN_MS, FADE_OUT_MS, cardHref, timeLabel, toneColor, type FeedbackAction } from "./spotlight-rotation";

/** ⋯ 메뉴(스펙 §5 끝) — 조절 셋은 POST /api/spotlight/feedback, 넷째는 점수 내역 페이지로 가는 링크. */
const FEEDBACK_ITEMS: { action: FeedbackAction; label: string }[] = [
  { action: "less", label: "이 종류 덜 보기" },
  { action: "more", label: "이 종류 더 보기" },
  { action: "dismiss", label: "이 카드 그만 보기" },
];
export const WHY_LABEL = "왜 이 카드인가";

export type SpotlightCardProps = {
  card: CardView;
  /** 덱 안 위치(0부터)와 덱 크기 — aria-label에만 싣는다. total ≤ 1이면 회전 조작이 없다. */
  index: number;
  total: number;
  /** 상대 시각의 기준(ms). null = 마운트 전 — 시각 칸을 비운다(하이드레이션 불일치 방지). */
  now: number | null;
  /** 자동 전환이 켜져 있나 — 버튼 낱말·글리프가 따른다. */
  playing: boolean;
  /** 회전 중 "off" · 멈추면 "polite"(APG Carousel). */
  live: "off" | "polite";
  fade: "in" | "out";
  /** 진행 막대의 채움 요소 — 무대가 프레임마다 폭만 바꾼다(렌더하지 않게). */
  progressRef?: Ref<HTMLDivElement>;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  /** 대상 링크 클릭(이동은 막지 않는다 — 기록만). */
  onOpen: (cardId: string) => void;
  onFeedback: (cardId: string, action: FeedbackAction) => void;
  onHoverChange?: (on: boolean) => void;
  onFocusVisibleChange?: (on: boolean) => void;
  /** 메뉴 초기 펼침 — 정적 렌더 테스트가 펼친 마크업을 보기 위한 이음새(TriageChip initialOpen과 같은 관례). */
  initialMenuOpen?: boolean;
};

const ctlStyle = {
  width: CTRL, height: CTRL, padding: 0, border: 0, background: "none", color: "var(--muted)",
  fontSize: FS[0], fontFamily: "inherit", cursor: "pointer", borderRadius: RADIUS,
  display: "inline-flex", alignItems: "center", justifyContent: "center",
} as const;
const menuItemStyle = {
  display: "block", textAlign: "left", padding: `${GAP.inner / 2}px ${GAP.inner}px`, border: 0, background: "none",
  color: "var(--text)", fontSize: FS[0], fontFamily: "inherit", cursor: "pointer", borderRadius: RADIUS,
  textDecoration: "none", whiteSpace: "nowrap",
} as const;
const oneLine = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 } as const;

export default function SpotlightCard(props: SpotlightCardProps) {
  const { card, index, total, now, playing, live, fade } = props;
  const menuId = useId();
  // 메뉴는 "어느 카드의 메뉴인가"로 쥔다 — 카드가 바뀌면 저절로 닫힌다. 카드를 key로 다시 세우면 닫히긴 하지만
  // "다음 카드" 버튼에 있던 키보드 포커스까지 잃는다.
  const [menuFor, setMenuFor] = useState<string | null>(props.initialMenuOpen ? card.id : null);
  const menuOpen = menuFor === card.id;
  const rotating = total > 1;
  const hue = card.anchor?.hue ?? RESIDUAL_HUE;
  const when = timeLabel(card.occurredAt, now);
  const pick = (action: FeedbackAction) => {
    setMenuFor(null);
    props.onFeedback(card.id, action);
  };

  return (
    <section
      role="group"
      aria-roledescription="slide"
      aria-label={`카드 ${index + 1} / ${total}`}
      onMouseEnter={() => props.onHoverChange?.(true)}
      onMouseLeave={() => props.onHoverChange?.(false)}
      // 포커스 멈춤은 키보드 포커스(:focus-visible)만 — 마우스로 ▶를 누른 뒤 버튼에 남은 포커스가 회전을 붙잡지 않게.
      onFocus={(e) => props.onFocusVisibleChange?.(e.target.matches(":focus-visible"))}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) {
          props.onFocusVisibleChange?.(false);
          setMenuFor(null);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          setMenuFor(null);
          return;
        }
        // 좌우 화살표는 카드 안에 포커스가 있을 때만 산다(이 핸들러가 카드에 붙어 있으므로). 메뉴 안에서는 넘기지 않는다.
        if (!rotating || (e.target as HTMLElement).closest("[data-spot-menu]")) return;
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          props.onPrev();
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          props.onNext();
        }
      }}
      style={{
        position: "relative", height: SPOTLIGHT_H, boxSizing: "border-box", padding: GAP.inner * 2, minWidth: 0,
        display: "flex", flexDirection: "column",
        background: "var(--surface)", border: "1px solid var(--border)", borderLeft: `${BAR_W}px solid ${hue}`,
        borderRadius: `0 ${RADIUS}px ${RADIUS}px 0`,
      }}
    >
      {/* 조작 — DOM 맨 앞(탭 순서 첫 번째), 보이는 자리는 메타 줄 오른쪽 끝. z-index가 대상 링크의 ::after 덮개(1)보다 위. */}
      <div style={{ position: "absolute", right: GAP.inner * 2, bottom: GAP.inner * 2, zIndex: 2, display: "flex" }}>
        {rotating && (
          <>
            <button
              type="button" className="spot-ctl" style={ctlStyle} onClick={props.onTogglePlay}
              aria-label={playing ? "자동 전환 멈춤" : "자동 전환 시작"} title={playing ? "자동 전환 멈춤" : "자동 전환 시작"}
            >
              {playing ? "⏸" : "▶"}
            </button>
            <button type="button" className="spot-ctl" style={ctlStyle} onClick={props.onPrev} aria-label="이전 카드" title="이전 카드">
              ‹
            </button>
            <button type="button" className="spot-ctl" style={ctlStyle} onClick={props.onNext} aria-label="다음 카드" title="다음 카드">
              ›
            </button>
          </>
        )}
        {/* 펼침 버튼(aria-expanded) — 화살표 키 탐색을 만들지 않으므로 role="menu"를 쓰지 않는다(Tab으로 항목을 돈다). */}
        <button
          type="button" className="spot-ctl" style={ctlStyle} aria-label="카드 메뉴" title="카드 메뉴"
          aria-expanded={menuOpen} aria-controls={menuOpen ? menuId : undefined}
          onClick={() => setMenuFor(menuOpen ? null : card.id)}
        >
          ⋯
        </button>
        {menuOpen && (
          <div
            id={menuId}
            data-spot-menu=""
            style={{
              position: "absolute", right: 0, bottom: CTRL + GAP.inner / 2, zIndex: 3, display: "flex", flexDirection: "column",
              padding: GAP.inner / 2, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: RADIUS,
            }}
          >
            {FEEDBACK_ITEMS.map((m) => (
              <button key={m.action} type="button" className="spot-menu-item" style={menuItemStyle} onClick={() => pick(m.action)}>
                {m.label}
              </button>
            ))}
            <Link href={withFrom(`/spotlight#${card.id}`, "/")} className="spot-menu-item" style={menuItemStyle}>
              {WHY_LABEL}
            </Link>
          </div>
        )}
      </div>

      {/* 내용 — 페이드는 이 덩어리만(조작 버튼은 깜빡이지 않는다). 간격은 요소 간격의 절반: 168 상자에
          머리말 + 2줄 대상 + 변화 값 + 조작 줄(28)이 들어가는 값(실측은 1440×900에서 코디네이터). */}
      <div
        aria-live={live}
        style={{
          flex: 1, minHeight: 0, minWidth: 0, display: "flex", flexDirection: "column", gap: GAP.inner / 2, overflow: "hidden",
          opacity: fade === "out" ? 0 : 1, transition: `opacity ${fade === "out" ? FADE_OUT_MS : FADE_IN_MS}ms linear`,
        }}
      >
        {/* 머리말(요소 5) — 모양 = 갈래, 낱말 = 종류(라벨 없는 아이콘은 통하지 않는다). 자동화가 한 변경은 고정 표지. */}
        <div style={{ display: "flex", alignItems: "center", gap: GAP.inner, minWidth: 0, color: "var(--muted)" }}>
          <span style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: GAP.inner, fontSize: FS_BADGE, letterSpacing: 0.8 }}>
            <span aria-hidden>{card.glyph}</span>
            <span style={oneLine}>{card.kindLabel}</span>
            {card.auto && (
              <span style={{ border: "1px solid var(--border)", borderRadius: TAG_RADIUS, padding: `0 ${GAP.inner / 2}px` }}>자동</span>
            )}
          </span>
          <span title={when.title} style={{ flex: "0 0 auto", fontSize: FS[0], fontVariantNumeric: "tabular-nums" }}>
            {when.text}
          </span>
        </div>

        {/* 대상(요소 6) — 문구가 목적지를 말한다(정보 향기). */}
        <Link
          href={cardHref(card.href)}
          className="spot-cover"
          title={card.subject}
          onClick={() => props.onOpen(card.id)}
          style={{
            fontSize: FS[1], fontWeight: 600, lineHeight: 1.3, color: "var(--text)", textDecoration: "none",
            display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden",
          }}
        >
          {card.subject}
        </Link>

        {/* 변화 값(요소 7) — 큰 숫자는 비교 대상과 함께("이전 → 이후"). */}
        {(card.payload !== "" || card.delta) && (
          <p
            style={{
              margin: 0, fontSize: FS[2], fontWeight: 600, lineHeight: 1.2, color: "var(--text)",
              fontVariantNumeric: "tabular-nums", ...oneLine,
            }}
          >
            {card.payload}
            {card.delta && <span style={{ color: toneColor(card.delta.tone) }}>{` ${card.delta.text}`}</span>}
          </p>
        )}

        {/* 메타 줄(요소 8) — 막대의 색을 이름으로 다시 말하고, 근거 조각이 "왜 눈여겨볼 만한가"에 답한다.
            조작 버튼과 같은 줄이라 높이를 버튼에 맞추고 오른쪽을 버튼 수만큼 비운다. */}
        <div
          style={{
            marginTop: "auto", minHeight: CTRL, display: "flex", alignItems: "center", gap: GAP.inner,
            fontSize: FS[0], color: "var(--muted)", minWidth: 0, paddingRight: CTRL * (rotating ? 4 : 1),
          }}
        >
          {card.anchor && (
            <span aria-hidden style={{ width: DOT_D, height: DOT_D, borderRadius: DOT_D / 2, background: card.anchor.hue, flex: "0 0 auto" }} />
          )}
          <span style={oneLine}>{card.anchor ? `${card.anchor.name} · ${card.reason}` : card.reason}</span>
        </div>
      </div>

      {/* 진행 막대(요소 9) — 맨 아래 2px. 폭은 무대가 ref로 바꾼다. 1장이면 돌지 않으니 없다. */}
      {rotating && (
        <div aria-hidden style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: PROGRESS_H, overflow: "hidden" }}>
          <div
            ref={props.progressRef}
            data-spotlight-progress=""
            style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: "0%", background: "var(--muted)", opacity: PROGRESS_ALPHA }}
          />
        </div>
      )}
    </section>
  );
}
```

`src/app/globals.css` — 홈 2단 `@media (min-width: 960px) { … }` 블록(147~164행) 바로 뒤, `/* 정리 노트 뷰(H-1b) … */` 앞에 넣는다.

```css

/* 스포트라이트·판단 대기(2026-10-02 홈 재설계 스펙 §5 요소 6·9·11·12) — 인라인 style이 못 쓰는 가상 요소·상태만 둔다.
   치수·색 값은 컴포넌트가 home-scale.ts·기존 CSS 변수에서 받는다(여기 숫자·새 --home-* 변수를 두지 않는다). */
/* 대상 링크의 ::after가 카드 전체를 덮는다 — 카드 전체가 한 클릭 대상(Inclusive Components "Cards").
   카드 상자(position: relative)가 덮개의 기준이고, 조작 버튼 묶음은 z-index 2로 덮개 위에 선다. */
.spot-cover::after {
  content: "";
  position: absolute;
  inset: 0;
  z-index: 1;
}
.spot-ctl:hover {
  color: var(--text);
}
.spot-menu-item:hover {
  background: var(--border);
}
.spot-row:hover,
.pending-row:hover {
  background: var(--surface);
}
```

- [ ] **Step 16: 통과 확인** — Run: `npx vitest run tests/home/spotlight-card-render.test.tsx tests/home/home-css-scale.test.ts` · Expected: PASS(css 대조 테스트는 새 변수가 없으니 그대로 PASS)

- [ ] **Step 17: 실패하는 테스트 작성 — 서재 소식 목록 · 무대**

`tests/home/spotlight-list-render.test.tsx`:

```tsx
/**
 * 서재 소식 목록(2026-10-02 스펙 §5 요소 11 · SP9) — 놓친 카드를 찾는 곳.
 *   ① 비면 아무것도 그리지 않는다 ② 머리: "서재 소식" + 모두 보기 → /spotlight
 *   ③ 행 48px 두 줄: 윗줄 대상 + 시각(폭 56), 아랫줄 종류 낱말 + 변화 값(증감 색)
 *   ④ 지금 떠 있는 행: aria-current · --surface 바탕 · 막대 1.0(나머지 0.6) ⑤ 가 본 대상은 --muted 400
 *   ⑥ 순서는 받은 그대로(서버 buildFeed가 정한다 — 여기서 다시 정렬하지 않는다)
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import SpotlightList, { LIST_TITLE } from "@/app/home/spotlight-list";
import type { CardView } from "@/spotlight/types";
import { cardView, VIEW_NOW } from "../helpers/spotlight-views";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (feed: CardView[], currentId: string | null, now: number | null = VIEW_NOW) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <SpotlightList feed={feed} currentId={currentId} now={now} />
    </AppRouterContext.Provider>,
  );
const feed = [
  cardView({ id: "a", subject: "Alpha", href: "/papers/a" }),
  cardView({ id: "b", subject: "Beta", href: "/papers/b", visited: true, kindLabel: "개념 병합", payload: "TRPO → PPO", delta: null }),
  cardView({ id: "c", subject: "Gamma", href: "/papers/c", delta: { text: "-3", tone: "down" } }),
];
const rows = (html: string) => html.split("<li").slice(1);

describe("SpotlightList", () => {
  it("비면 아무것도 그리지 않는다", () => {
    expect(render([], null)).toBe("");
  });

  it("머리 — 서재 소식 + 모두 보기 → /spotlight(복귀처 홈)", () => {
    const html = render(feed, null);
    expect(html).toContain(LIST_TITLE);
    expect(LIST_TITLE).toBe("서재 소식");
    expect(html).toMatch(/<a [^>]*href="\/spotlight\?from=%2F"[^>]*>모두 보기 →<\/a>/);
  });

  it("받은 순서 그대로 · 행마다 대상 링크 하나(48px)", () => {
    const html = render(feed, null);
    const r = rows(html);
    expect(r).toHaveLength(3);
    expect(["Alpha", "Beta", "Gamma"].map((s) => html.indexOf(s))).toEqual(
      ["Alpha", "Beta", "Gamma"].map((s) => html.indexOf(s)).sort((x, y) => x - y),
    );
    for (const row of r) {
      expect(row.match(/<a /g) ?? []).toHaveLength(1);
      expect(row).toContain("height:48px");
    }
    expect(r[0]).toContain('href="/papers/a?from=%2F"');
  });

  it("지금 떠 있는 행만 aria-current · --surface · 막대 1.0, 나머지는 0.6", () => {
    const r = rows(render(feed, "b"));
    expect(r[1]).toContain('aria-current="true"');
    expect(r[1]).toContain("background:var(--surface)");
    expect(r[1]).toContain("opacity:1");
    expect(r[0]).not.toContain("aria-current");
    expect(r[0]).toContain("opacity:0.6");
  });

  it("가 본 대상은 --muted 400, 안 가 본 대상은 --text 600", () => {
    const r = rows(render(feed, null));
    expect(r[0]).toContain("color:var(--text);font-weight:600");
    expect(r[1]).toContain("color:var(--muted);font-weight:400");
  });

  it("시각 칸은 폭 56 고정 · 아랫줄은 종류 낱말 + 변화 값 + 증감 색", () => {
    const r = rows(render(feed, null));
    expect(r[0]).toContain("width:56px");
    expect(r[0]).toContain("3시간 전");
    expect(r[1]).toContain("개념 병합 TRPO → PPO");
    expect(r[2]).toMatch(/color:var\(--err\)"> -3/);
  });

  it("마운트 전(now null)엔 시각을 비운다", () => {
    expect(render(feed, null, null)).not.toContain("시간 전");
  });
});
```

`tests/home/spotlight-stage-render.test.tsx`:

```tsx
/**
 * 스포트라이트 무대(2026-10-02 스펙 §4) — 서버 렌더(첫 화면) 계약만 본다. 타이머·가시성·기록은 effect라 여기서 돌지 않고,
 * 그 규칙은 tests/home/spotlight-rotation.test.ts가 핀한다.
 *   ① 첫 장 + 서재 소식이 한 덩어리(카드가 먼저) ② 목록은 첫 장의 행을 '지금'으로 ③ 서버 렌더는 회전 중(aria-live off)
 *   ④ 시각은 마운트 전이라 비어 있다 ⑤ 1장이면 회전 조작이 없다 ⑥ 덱·목록이 다 비면 아무것도 없다, 덱만 비면 목록만
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import SpotlightStage from "@/app/home/spotlight-stage";
import type { CardView } from "@/spotlight/types";
import { cardView } from "../helpers/spotlight-views";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (deck: CardView[], feed: CardView[]) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <SpotlightStage deck={deck} feed={feed} />
    </AppRouterContext.Provider>,
  );
const a = cardView({ id: "a", subject: "Alpha", href: "/papers/a" });
const b = cardView({ id: "b", subject: "Beta", href: "/papers/b" });
const c = cardView({ id: "c", subject: "Gamma", href: "/papers/c" });

describe("SpotlightStage — 첫 화면", () => {
  it("첫 장 + 서재 소식 한 덩어리, 카드가 먼저 · 서버 렌더는 회전 중", () => {
    const html = render([a, b, c], [b, a]);
    expect(html).toContain('aria-label="카드 1 / 3"');
    expect(html).toContain('aria-live="off"');
    expect(html).toContain('aria-label="자동 전환 멈춤"');
    expect(html.indexOf('aria-roledescription="slide"')).toBeLessThan(html.indexOf("서재 소식"));
  });

  it("목록은 지금 떠 있는 카드(첫 장)의 행을 표시한다", () => {
    const rows = render([a, b, c], [b, a]).split("<li").slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).not.toContain("aria-current"); // Beta
    expect(rows[1]).toContain('aria-current="true"'); // Alpha = 첫 장
  });

  it("시각은 마운트 뒤에 채운다(하이드레이션 불일치 방지)", () => {
    expect(render([a, b], [a])).not.toContain("시간 전");
  });

  it("1장이면 회전 조작·진행 막대가 없다", () => {
    const html = render([a], [a]);
    expect(html).toContain('aria-label="카드 1 / 1"');
    expect(html).not.toContain("이전 카드");
    expect(html).not.toContain("data-spotlight-progress");
  });

  it("덱·목록이 다 비면 아무것도 없다 · 덱만 비면 목록만", () => {
    expect(render([], [])).toBe("");
    const listOnly = render([], [a]);
    expect(listOnly).toContain("서재 소식");
    expect(listOnly).not.toContain('aria-roledescription="slide"');
  });
});
```

- [ ] **Step 18: 실패 확인** — Run: `npx vitest run tests/home/spotlight-list-render.test.tsx tests/home/spotlight-stage-render.test.tsx` · Expected: FAIL(`Cannot find module '@/app/home/spotlight-list'` · `'@/app/home/spotlight-stage'`)

- [ ] **Step 19: 구현 — `spotlight-list.tsx` · `spotlight-stage.tsx`**

`src/app/home/spotlight-list.tsx`:

```tsx
"use client";

/**
 * 서재 소식 목록(2026-10-02 "홈 재설계 — 스포트라이트 모듈" 스펙 §5 요소 11 · SP9) — 놓친 카드를 찾는 곳.
 * 회전은 항목끼리 보일 기회를 나눠 먹는다(NN/g) — 그 손실을 이 목록이 메운다. 서버가 고른 목록(buildFeed: 기본 점수 ×
 * 신선도 × 내 조절, 본 횟수 할인 없음, 같은 대상 1장, 최대 8행)을 받은 순서 그대로 그린다 — 순서·상한은 서버 몫이다.
 *
 *   행 48px 두 줄: 윗줄 대상 + 오른쪽 끝 시각(폭 고정 — 시각이 한 세로줄로 서야 훑힌다), 아랫줄 종류 낱말 + 변화 값.
 *   왼쪽 3px 앵커 막대(0.6, 지금 스포트라이트에 떠 있는 행은 1.0 + --surface 바탕). 가 본 대상은 --muted 400으로 흐리게.
 * 상태가 없다 — 무대(SpotlightStage)가 currentId·now·onOpen(클릭 기록)을 넘긴다.
 */
import Link from "next/link";
import type { CardView } from "@/spotlight/types";
import { RESIDUAL_HUE } from "@/anchors/palette";
import { withFrom } from "@/app/nav-back";
import { BAR_W, FS, FS_BADGE, GAP, LIST_ROW_H, LIST_TIME_W, ROW_BAR_ALPHA } from "./home-scale";
import { cardHref, timeLabel, toneColor } from "./spotlight-rotation";

export const LIST_TITLE = "서재 소식";

const oneLine = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 } as const;

export default function SpotlightList({
  feed,
  currentId,
  now = null,
  onOpen,
}: {
  feed: CardView[];
  /** 지금 스포트라이트에 떠 있는 카드 — 그 행을 표시한다. */
  currentId: string | null;
  /** 상대 시각의 기준(ms). null = 마운트 전(시각 칸을 비운다). */
  now?: number | null;
  /** 행 클릭 기록(이동은 막지 않는다). */
  onOpen?: (cardId: string) => void;
}) {
  if (feed.length === 0) return null;
  return (
    <section aria-label={LIST_TITLE} style={{ display: "flex", flexDirection: "column", gap: GAP.inner, minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: GAP.inner }}>
        <span style={{ fontSize: FS_BADGE, letterSpacing: 0.8, color: "var(--muted)" }}>{LIST_TITLE}</span>
        <Link href={withFrom("/spotlight", "/")} style={{ fontSize: FS[0], color: "var(--link)", textDecoration: "none" }}>
          모두 보기 →
        </Link>
      </div>
      <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
        {feed.map((c) => {
          const on = c.id === currentId;
          const when = timeLabel(c.occurredAt, now);
          return (
            <li key={c.id}>
              <Link
                href={cardHref(c.href)}
                className="spot-row"
                aria-current={on ? "true" : undefined}
                onClick={() => onOpen?.(c.id)}
                style={{
                  display: "flex", alignItems: "stretch", height: LIST_ROW_H, boxSizing: "border-box",
                  borderBottom: "1px solid var(--border)", textDecoration: "none", minWidth: 0,
                  background: on ? "var(--surface)" : undefined,
                }}
              >
                <span
                  aria-hidden
                  style={{ width: BAR_W, flex: "0 0 auto", background: c.anchor?.hue ?? RESIDUAL_HUE, opacity: on ? 1 : ROW_BAR_ALPHA }}
                />
                <span
                  style={{
                    flex: 1, minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "center",
                    padding: `0 ${GAP.inner}px`,
                  }}
                >
                  <span style={{ display: "flex", alignItems: "baseline", gap: GAP.inner, minWidth: 0 }}>
                    <span
                      title={c.subject}
                      style={{
                        flex: 1, ...oneLine, fontSize: FS[0],
                        color: c.visited ? "var(--muted)" : "var(--text)", fontWeight: c.visited ? 400 : 600,
                      }}
                    >
                      {c.subject}
                    </span>
                    <span
                      title={when.title}
                      style={{
                        width: LIST_TIME_W, flex: "0 0 auto", textAlign: "right", fontSize: FS[0], color: "var(--muted)",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {when.text}
                    </span>
                  </span>
                  <span style={{ ...oneLine, fontSize: FS[0], color: "var(--muted)" }}>
                    {[c.kindLabel, c.payload].filter((s) => s !== "").join(" ")}
                    {c.delta && <span style={{ color: toneColor(c.delta.tone) }}>{` ${c.delta.text}`}</span>}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
```

`src/app/home/spotlight-stage.tsx`:

```tsx
"use client";

/**
 * 스포트라이트 무대(2026-10-02 "홈 재설계 — 스포트라이트 모듈" 스펙 §4·§5) — 덱 상태의 주인. 카드 한 장(SpotlightCard)과
 * 서재 소식 목록(SpotlightList)을 한 덩어리로 그린다: 목록이 "지금 떠 있는 카드"를 표시해야 해서(요소 11) 둘이 같은
 * 상태를 본다(근접 = 한 묶음).
 *
 * 여기 있는 것은 배선뿐이다 — 시계(requestAnimationFrame)·문서 가시성·matchMedia·localStorage·API 호출.
 * "다음은 몇 번째인가 · 지금 멈춰야 하나 · 이 카드를 노출로 셀까"의 규칙은 spotlight-rotation.ts(순수, 테스트 대상)에 있다.
 *
 *   회전   장당 card.dwellMs(서버 dwellMs — 글자 수로 6~12초). 진행 막대는 ref로 폭만 바꾼다(프레임마다 렌더하지 않게).
 *   멈춤   마우스 올림 · 키보드 포커스(:focus-visible) · 탭 숨김 · 페이드 중. 이전·다음으로 넘기면 자동 전환이 꺼지고
 *          재생 버튼으로 다시 켠다. 줄인 움직임 · 단일 열(TWO_COL_MIN_W 미만) · 1장은 처음부터 정지.
 *   덱 끝  마지막 장에 들어서면 다음 덱을 미리 받아 두고(GET /api/spotlight/deck), 한 바퀴 돌아 첫 장으로 갈 때 바꾼다.
 *          못 받았으면 지금 덱을 다시 돈다 — 본 카드는 서버의 본 횟수 할인으로 다음 덱에서 밀린다.
 *   기록   노출 = 탭이 보이는 상태로 2초(한 방문에 카드당 한 번) · 클릭 = 대상 링크·목록 행 · 조절 = ⋯ 메뉴.
 *          localStorage["po:nolog"]==="1"이면 노출·클릭을 보내지 않는다(검증용 창). 조절은 사람이 누른 명시 행동이라 보낸다.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { CardView } from "@/spotlight/types";
import { apiCall } from "@/app/api-call";
import { GAP, TWO_COL_MIN_W } from "./home-scale";
import SpotlightCard from "./spotlight-card";
import SpotlightList from "./spotlight-list";
import {
  FADE_OUT_MS, SEEN_AFTER_MS, deckOnWrap, dropCard, isNoLog, isPaused, liveMode, progressOf, startsPlaying,
  stepIndex, takeUnseen, type FeedbackAction,
} from "./spotlight-rotation";

const DECK_URL = "/api/spotlight/deck";
const SEEN_URL = "/api/spotlight/seen";
const CLICK_URL = "/api/spotlight/click";
const FEEDBACK_URL = "/api/spotlight/feedback";

/** 클릭 기록 — 링크 이동을 막지 않는다. 바깥 주소(전체 페이지 이동)에서도 요청이 살아남게 sendBeacon을 먼저 쓰고,
 *  못 쓰면 apiCall을 기다리지 않고 던진다(같은 출처 앱 내 이동은 페이지가 남아 있어 끝까지 간다). */
function sendClick(cardId: string): void {
  const body = JSON.stringify({ cardId });
  if (
    typeof navigator !== "undefined" &&
    typeof navigator.sendBeacon === "function" &&
    navigator.sendBeacon(CLICK_URL, new Blob([body], { type: "application/json" }))
  ) {
    return;
  }
  void apiCall(CLICK_URL, "POST", { cardId });
}

/** localStorage 접근이 막힌 창(사생활 모드 일부)에서도 무대가 서게 — 못 읽으면 null(→ "기록함"). */
function storageOrNull(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export default function SpotlightStage({ deck: initialDeck, feed: initialFeed }: { deck: CardView[]; feed: CardView[] }) {
  const [deck, setDeck] = useState(initialDeck);
  const [feed, setFeed] = useState(initialFeed);
  const [index, setIndex] = useState(0);
  // 서버 렌더는 "켜짐"으로 그린다(1장이면 꺼짐). 줄인 움직임·단일 열은 마운트 직후 끈다 — 서버는 그 둘을 모른다.
  const [playing, setPlaying] = useState(initialDeck.length > 1);
  const [hover, setHover] = useState(false);
  const [focusVisible, setFocusVisible] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [fade, setFade] = useState<"in" | "out">("in");
  const [reduced, setReduced] = useState(false);
  const [now, setNow] = useState<number | null>(null);

  const elapsedRef = useRef(0);
  const progressRef = useRef<HTMLDivElement>(null);
  const sentRef = useRef(new Set<string>());
  const noLogRef = useRef(false);
  const nextDeckRef = useRef<CardView[] | null>(null);
  const fadeTimerRef = useRef<number | undefined>(undefined);
  const initialSizeRef = useRef(initialDeck.length);

  const size = deck.length;
  const at = Math.min(index, Math.max(0, size - 1));
  const card = size > 0 ? deck[at] : null;
  const cardId = card?.id ?? null;
  const dwell = card?.dwellMs ?? 0;
  const paused = isPaused({ playing, hover, focusVisible, hidden, fading: fade === "out" });

  // 마운트: 환경 판정 + 탭 가시성. 이 효과가 노출 효과보다 먼저 선언돼 있어야 noLogRef가 첫 판정 전에 선다
  // (같은 커밋의 효과는 선언 순서대로 돈다).
  useEffect(() => {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const twoColumn = window.matchMedia(`(min-width: ${TWO_COL_MIN_W}px)`).matches;
    setReduced(reducedMotion);
    if (!startsPlaying({ reducedMotion, twoColumn, deckSize: initialSizeRef.current })) setPlaying(false);
    noLogRef.current = isNoLog(storageOrNull());
    setNow(Date.now());
    const onVisibility = () => setHidden(document.hidden);
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearTimeout(fadeTimerRef.current);
    };
  }, []);

  const resetProgress = () => {
    elapsedRef.current = 0;
    if (progressRef.current) progressRef.current.style.width = "0%";
  };

  /** 한 칸 넘긴다. manual(이전·다음 버튼·화살표)이면 자동 전환을 끈다(스펙 §4 — 재생 버튼으로 다시 켠다). */
  const go = useCallback(
    (delta: 1 | -1, manual: boolean) => {
      if (size < 2) return;
      if (manual) setPlaying(false);
      resetProgress();
      const step = stepIndex(at, delta, size);
      const apply = () => {
        if (step.wrapped) {
          const next = deckOnWrap(deck, nextDeckRef.current);
          nextDeckRef.current = null; // 쓴 덱이든 버린 덱이든 다음 바퀴 끝에서 다시 받는다
          if (next !== deck) setDeck(next);
        }
        setIndex(step.index);
        setNow(Date.now()); // 상대 시각("N분 전")이 오래 띄운 탭에서 낡지 않게 장마다 기준을 새로
        setFade("in");
      };
      // 줄인 움직임이면 페이드 없이 바로 바꾼다 — 화면에서 움직이는 유일한 것마저 끈다.
      if (reduced) {
        apply();
        return;
      }
      setFade("out");
      window.clearTimeout(fadeTimerRef.current);
      fadeTimerRef.current = window.setTimeout(apply, FADE_OUT_MS);
    },
    [at, deck, reduced, size],
  );

  // 시계 — 멈추면 elapsed가 그 자리에 선다(벗어나면 이어서). 페이드가 끝나면 paused가 풀려 새 카드의 시계가 0부터 돈다.
  useEffect(() => {
    if (paused || size < 2) return;
    let raf = 0;
    let last = performance.now();
    const tick = (t: number) => {
      elapsedRef.current += Math.max(0, t - last); // rAF 시각이 시작 시각보다 앞설 수 있다 — 거꾸로 가지 않게
      last = t;
      const p = progressOf(elapsedRef.current, dwell);
      if (progressRef.current) progressRef.current.style.width = `${p * 100}%`;
      if (p >= 1) {
        go(1, false);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [paused, size, dwell, go]);

  // 다음 덱 미리 받기 — 마지막 장에 들어섰을 때 한 번. 실패·빈 덱·형식 오류는 버린다(deckOnWrap이 지금 덱을 다시 돈다).
  useEffect(() => {
    if (size < 2 || at !== size - 1 || nextDeckRef.current) return;
    void apiCall<{ deck?: CardView[] }>(DECK_URL, "GET", undefined, { cache: "no-store" }).then((r) => {
      if (r.ok && Array.isArray(r.data.deck)) nextDeckRef.current = r.data.deck;
    });
  }, [at, size]);

  // 노출 기록 — 탭이 보이는 상태로 2초. 카드가 바뀌거나 탭이 숨으면 타이머를 버린다. 한 방문에 카드당 한 번(takeUnseen).
  useEffect(() => {
    if (cardId === null || hidden || noLogRef.current || sentRef.current.has(cardId)) return;
    const t = window.setTimeout(() => {
      if (takeUnseen(sentRef.current, cardId)) void apiCall(SEEN_URL, "POST", { cardIds: [cardId] });
    }, SEEN_AFTER_MS);
    return () => window.clearTimeout(t);
  }, [cardId, hidden]);

  const onOpen = useCallback((id: string) => {
    if (!noLogRef.current) sendClick(id);
  }, []);

  const onFeedback = useCallback(
    (id: string, action: FeedbackAction) => {
      void apiCall(FEEDBACK_URL, "POST", { cardId: id, action });
      if (action === "dismiss") {
        // 그만 보기 — 이 방문의 덱과 목록에서 바로 뺀다(서버는 dismissed로 닫아 다음 덱에도 없다).
        const next = dropCard(deck, at, id);
        resetProgress();
        setDeck(next.deck);
        setIndex(next.index);
        setFeed((f) => f.filter((c) => c.id !== id));
      } else if (action === "less") {
        go(1, false); // 덜 보기 — 지금 카드를 더 붙잡지 않는다. 자동 전환 상태는 건드리지 않는다
      }
      // 더 보기 — 지금 카드를 그대로 둔다(배수는 다음 덱부터 효력)
    },
    [at, deck, go],
  );

  const togglePlay = useCallback(() => {
    // 재생을 누른 것은 "다시 돌려라"다 — 그 버튼에 남은 키보드 포커스가 곧바로 다시 멈추지 않게 포커스 멈춤을 푼다(APG).
    if (!playing) setFocusVisible(false);
    setPlaying(!playing);
  }, [playing]);

  if (card === null) {
    // 덱이 비었다(처음부터 0장이면 page가 무대를 세우지 않는다 — 여기는 그만 보기로 다 뺀 경우). 목록이 남으면 목록만.
    return feed.length > 0 ? <SpotlightList feed={feed} currentId={null} now={now} onOpen={onOpen} /> : null;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, minWidth: 0 }}>
      <SpotlightCard
        card={card}
        index={at}
        total={size}
        now={now}
        playing={playing && size > 1}
        live={liveMode(paused)}
        fade={fade}
        progressRef={progressRef}
        onTogglePlay={togglePlay}
        onPrev={() => go(-1, true)}
        onNext={() => go(1, true)}
        onOpen={onOpen}
        onFeedback={onFeedback}
        onHoverChange={setHover}
        onFocusVisibleChange={setFocusVisible}
      />
      <SpotlightList feed={feed} currentId={card.id} now={now} onOpen={onOpen} />
    </div>
  );
}
```

- [ ] **Step 20: 통과 확인** — Run: `npx vitest run tests/home/spotlight-list-render.test.tsx tests/home/spotlight-stage-render.test.tsx tests/home/spotlight-card-render.test.tsx tests/home/api-call.test.ts` · Expected: PASS(api-call 스캔 — 새 .tsx에 `fetch(` 문자열이 없다)

- [ ] **Step 21: 규율 핀 작성 — 홈 구조 테스트**

`tests/home/home-structure.test.ts`(Task 12가 페이지 절을 더한다):

```ts
/**
 * 홈 구조 트립와이어(2026-10-02 홈 재설계 — 스포트라이트 모듈 §8 "화면").
 *   ① "use client" 부품(스포트라이트 카드·목록·무대)의 값 import는 순수 모듈뿐 — DB·node 모듈이 브라우저 번들에 실리지 않게
 *      (관례: tests/home/status-jobs-structure.test.ts). spotlight-rotation.ts는 nav-back·format-time만, home-scale.ts는 import 0.
 *   ② 치수는 home-scale 표에서만 — 새 부품 style에 1~9로 시작하는 치수 리터럴이 없다(0·상수·상수 산술·템플릿은 통과).
 *   ③ 강조 버튼은 화면에 하나(스펙 §5 요소 10) — 새 부품은 주 버튼 높이(BUTTON_H)·링크색 테두리를 쓰지 않는다.
 * (한계: `import "x";` 부수효과 import·주석 줄은 보지 않는다.)
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const HOME = path.join(ROOT, "src", "app", "home");
const read = (f: string) => fs.readFileSync(path.join(HOME, f), "utf8");

const CLIENT_PARTS = ["spotlight-stage.tsx", "spotlight-card.tsx", "spotlight-list.tsx"];
const NEW_PARTS = [...CLIENT_PARTS, "alert-row.tsx", "pending-block.tsx"];
const ALLOWED = new Set(["react", "next/link", "@/app/api-call", "@/app/format-time", "@/app/nav-back", "@/anchors/palette"]);
const SIBLINGS = new Set(["./home-scale", "./spotlight-rotation", "./spotlight-card", "./spotlight-list"]);

/** 값 import 지정자 목록 — `import type …`과 `{ type A, type B }`(전부 type)는 제외(번들에서 지워진다). */
function valueImports(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/^import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];?/gm)) {
    const clause = m[1].trim();
    if (clause.startsWith("type ")) continue;
    const braces = clause.match(/^\{([\s\S]*)\}$/);
    if (braces) {
      const specs = braces[1].split(",").map((s) => s.trim()).filter(Boolean);
      if (specs.every((s) => s.startsWith("type "))) continue;
    }
    out.push(m[2]);
  }
  return out;
}

const COMMENT = /^\s*(\/\/|\/\*|\*|\{\/\*)/;
const codeLines = (src: string) => src.split("\n").filter((l) => !COMMENT.test(l));

describe("클라 번들 규율", () => {
  it("스포트라이트 부품 셋은 \"use client\"다", () => {
    for (const f of CLIENT_PARTS) expect({ f, client: read(f).trimStart().startsWith('"use client"') }).toEqual({ f, client: true });
  });

  it("클라 부품의 값 import는 순수 모듈 + 형제뿐", () => {
    const bad: string[] = [];
    for (const f of CLIENT_PARTS) {
      for (const spec of valueImports(read(f))) {
        if (!ALLOWED.has(spec) && !SIBLINGS.has(spec)) bad.push(`${f} → ${spec}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("spotlight-rotation.ts는 nav-back·format-time만, home-scale.ts는 import 0", () => {
    expect(valueImports(read("spotlight-rotation.ts")).sort()).toEqual(["@/app/format-time", "@/app/nav-back"]);
    expect(/^import\s/m.test(read("home-scale.ts"))).toBe(false);
  });
});

describe("치수는 home-scale 표에서만", () => {
  it("새 부품 style에 1~9로 시작하는 치수 리터럴이 없다", () => {
    const re = /\b(fontSize|height|width|minHeight|minWidth|maxWidth|gap|borderRadius|padding|margin|top|bottom|left|right)\s*:\s*["'`]?[1-9]/;
    const hits = NEW_PARTS.flatMap((f) =>
      codeLines(read(f)).flatMap((line) => (re.test(line) ? [`${f}: ${line.trim()}`] : [])),
    );
    expect(hits).toEqual([]);
  });
});

describe("강조 버튼은 하나(스펙 §5 요소 10)", () => {
  it("새 부품은 BUTTON_H·링크색 테두리를 쓰지 않는다 — 홈의 강조 버튼은 NextReadBlock의 '읽기 →'", () => {
    for (const f of NEW_PARTS) {
      const src = read(f);
      expect({ f, buttonH: /\bBUTTON_H\b/.test(src), linkBorder: /solid var\(--link\)/.test(src) })
        .toEqual({ f, buttonH: false, linkBorder: false });
    }
    const nextRead = read("next-read-block.tsx");
    expect(nextRead).toContain("BUTTON_H");
    expect(nextRead).toContain("읽기 →");
  });
});
```

- [ ] **Step 22: 통과 확인** — Run: `npx vitest run tests/home/home-structure.test.ts` · Expected: PASS(규율 핀 — 앞 단계 코드가 이미 규율대로다. 빨개지면 테스트가 아니라 부품을 고친다)

- [ ] **Step 23: 타입 확인 · 홈 테스트 묶음** — Run: `npx tsc --noEmit` · Expected: 오류 0. 이어서 `npx vitest run tests/home/home-scale.test.ts tests/home/format-time.test.ts tests/home/spotlight-rotation.test.ts tests/home/alert-row-render.test.tsx tests/home/pending-block-render.test.tsx` → `npx vitest run tests/home/spotlight-card-render.test.tsx tests/home/spotlight-list-render.test.tsx tests/home/spotlight-stage-render.test.tsx tests/home/home-structure.test.ts tests/home/home-css-scale.test.ts` (차례로 — 동시에 두 vitest 금지) · Expected: PASS

- [ ] **Step 24: 커밋**

```bash
git add src/app/home/spotlight-rotation.ts src/app/home/spotlight-card.tsx src/app/home/spotlight-list.tsx \
  src/app/home/spotlight-stage.tsx src/app/home/alert-row.tsx src/app/home/pending-block.tsx \
  src/app/home/home-scale.ts src/app/format-time.ts src/app/globals.css \
  tests/helpers/spotlight-views.ts tests/home/home-scale.test.ts tests/home/format-time.test.ts \
  tests/home/spotlight-rotation.test.ts tests/home/alert-row-render.test.tsx tests/home/pending-block-render.test.tsx \
  tests/home/spotlight-card-render.test.tsx tests/home/spotlight-list-render.test.tsx tests/home/spotlight-stage-render.test.tsx \
  tests/home/home-structure.test.ts
cat > .git/COMMIT_MSG_T11 <<'EOF'
feat(home): 스포트라이트 홈 부품 — 카드·서재 소식·무대·경보 줄·판단 대기

스펙 2026-10-02 §4·§5 요소 2~9·11·12. 회전·멈춤·노출 1회·덱 끝 교체·그만 보기 뒤
자리는 순수 모듈 spotlight-rotation.ts로 떼어 테스트하고, 무대(spotlight-stage)는
시계·가시성·matchMedia·localStorage·API를 배선만 한다. 조작 버튼은 DOM 맨 앞(탭
순서 첫 번째), 화면 번호 없음, 1장이면 회전 없음, po:nolog면 노출·클릭을 보내지 않는다.
치수는 home-scale 표에 추가(SPOTLIGHT_H·LIST_ROW_H·CTRL 등), 시각 표기는 format-time
fmtRecent 한 벌. 홈 배치는 아직 그대로다(Task 12).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .git/COMMIT_MSG_T11
```

---

### Task 12: 홈 조립 · 옛 블록 삭제

시안 D로 홈을 조립한다(맨 위 전폭 = 경보 줄 → 상태 한 줄 · 왼쪽 = 스포트라이트 + 서재 소식 · 오른쪽 = 읽기 → 판단 대기 → 정리 칩 → 업로드). 스펙 §1이 잰 중복 읽기 둘(논문 전량 2회 · `loadJourneyQueue` 2회)을 한 번씩으로 줄이고, 관측 배너·도착 격자·오늘의 관측 피드·회고 인용을 지우고 은퇴 이름으로 막는다.

**Files:**
- Modify: `src/app/home/home-layout.tsx`(시안 D 슬롯 — 전문 교체)
- Modify: `src/app/home/status-line.tsx`("대기열 N" 제거 — 전문 교체)
- Modify: `src/app/home/home-data.ts`(논문 전량 1회로 상태 줄 수치·제목 맵까지 · 회고 인용 재료 제거 — 전문 교체)
- Modify: `src/journey/queue.ts`(`loadJourneyQueue`를 React `cache()`로 — 요청 단위 dedupe)
- Modify: `src/app/page.tsx`(전문 교체)
- Modify: `src/app/globals.css`(order 클래스 1~5 · 주석)
- Modify: `src/app/home/home-scale.ts`(`FEED_MAX`·`BANNER_MAX_LINES`·`GRID_*` 삭제 · `BAND_VH` 주석)
- Modify: `src/events/paper-events.ts`(`countRecentEvents` 소비처 0이면 삭제 · `loadRecentEvents` 주석)
- Modify: `tests/jobs/retired-names.test.ts`(은퇴 이름·파일 등록)
- Delete: `src/app/home/{observation-banner.tsx,banner-data.ts,today-feed.tsx,revisit-quote.tsx,arrival-grid.ts}` · `tests/home/{observation-banner-render.test.tsx,banner-data.test.ts,today-feed.test.tsx,arrival-grid.test.ts}`
- Test: `tests/home/home-layout-render.test.tsx`(전문 교체), `tests/home/home-status-line-render.test.tsx`(전문 교체), `tests/home/home-data.test.ts`(전문 교체), `tests/home/home-scale.test.ts`(전문 교체), `tests/home/home-css-scale.test.ts`(추가), `tests/home/home-structure.test.ts`(추가)

**Interfaces:**
- Consumes:
  - Task 8 `loadHomeSpotlight(db: Db, now: Date, rng: () => number): Promise<{ deck: CardView[]; feed: CardView[] }>`(`@/spotlight/load`)
  - Task 9 `loadHomeAlert(db: Db, now: Date): Promise<HomeAlert | null>`(`@/spotlight/alerts`)
  - Task 11 `SpotlightStage({ deck, feed })` · `AlertRow({ alert })` · `PendingBlock({ counts })`
  - 기존 `loadOpsQueueCounts(db): Promise<OpsQueueCounts>`(`src/ops/status-data.ts:102`, 이미 React `cache()` — layout의 nav 뱃지 호출과 한 요청에서 한 번)
- Produces:
  ```ts
  // src/app/home/home-layout.tsx
  export type HomeLayoutProps = { alert: ReactNode; status: ReactNode; spotlight: ReactNode | null; read: ReactNode; pending: ReactNode; triage: ReactNode; upload: ReactNode };
  export default function HomeLayout(props: HomeLayoutProps);
  // src/app/home/status-line.tsx
  export function HomeStatusLine(props: { total: number; weekNew: number });
  // src/app/home/home-data.ts
  export type HomePayload = { journey: JourneyQueue; journeyFirstCard: JourneyCardData | null; nextRead: NextReadItem[];
    queue: { pinned: HomeQueueItem[]; later: HomeQueueItem[] }; total: number; weekNew: number;
    titles: Record<string, string>; recentFallback: { id: string; title: string } | null };
  export async function loadHomeData(db: Db, now?: Date): Promise<HomePayload>;
  // src/journey/queue.ts
  export const loadJourneyQueue: (db: Db) => Promise<JourneyQueue>; // React cache() 감쌈 — 시그니처 동일
  ```

**배경(구현자가 모르는 것):**
- 지금 `src/app/page.tsx`(118행)는 `loadHomeData(db)`(안에서 `papers` 전량 select — `home-data.ts:71`) 뒤에 **같은 표를 또 전량** 읽는다(`page.tsx:47-50` — 이어읽기 제목 맵·최근 추가 폴백·상태 줄 total/weekNew). 이것이 §1의 "논문 전량 2회"다 → `loadHomeData`가 이미 읽은 행에서 `titles`·`recentFallback`·`total`·`weekNew`를 만들어 돌려주고 페이지는 `@/db/schema`를 import하지 않는다.
- "`loadJourneyQueue` 2회": `loadHomeData`(`home-data.ts:177`, 정리 칩 재료)와 `loadOpsQueueCounts`(`status-data.ts:106`, 판단 대기·nav 뱃지)가 한 요청에서 각각 부른다. `loadOpsQueueCounts`는 이미 `cache()`라 layout(`src/app/layout.tsx:18`)과 page의 호출은 한 번으로 합쳐지지만 그 안의 여정 큐와 home-data의 여정 큐는 따로 돈다 → `loadJourneyQueue` 자체를 `cache(async function loadJourneyQueue(db) {…})`로 감싼다(`loadOpsQueueCounts`와 같은 규율, 감사 G-3 선례). React 19의 비-RSC 빌드(`node_modules/react/cjs/react.development.js:917`)에서 `cache`는 그냥 함수를 부르는 통과 래퍼라 데몬·vitest에서는 동작이 그대로다(요청 밖에서는 메모하지 않는다). 소비처(`/inbox` page·home-data·status-data)는 반환 객체를 고치지 않는다(읽기만) — 공유해도 안전.
- `HomeLayout`의 단일 열은 `.home-col { display: contents }` + `home-o-N` order 클래스 방식(`globals.css:125-164`)이다. 2단(≥960px)에서는 order를 0으로 되돌려 마크업 순서 = 세로 순서. 빈 블록 래퍼는 `.home-block:empty { display: none }`이 접는다(클라 부품이 SSR에서 null이면 래퍼가 빈다). 이 방식을 그대로 쓴다.
- 슬롯: 스펙 §7은 `alert·status·spotlight·list·read·pending·triage·upload` 여덟을 적지만, 목록이 "지금 떠 있는 카드"를 알아야 해서 Task 11의 `SpotlightStage`가 카드와 목록을 한 덩어리로 그린다 → 슬롯은 `spotlight` 하나(목록 포함)로 일곱. 덱이 0장이면 page가 `spotlight={null}`을 넘기고, HomeLayout은 읽기 블록을 왼쪽 열로 올린다(스펙 §4 "0장이면 스포트라이트·목록 자리를 그리지 않는다" + 대화 결정 "그 자리를 다음 읽기에 내준다"). 단일 열 order는 0장이어도 같다.
- 상태 한 줄의 "대기열 N"(`status-line.tsx:12-17`)은 `/status` 링크이기도 했다(진입로 — audit A96). 지운 뒤 `/status` 진입로는 ⌘K와 경보 줄(이상 시 `/status`·`/status/jobs` 링크)이다. 스펙 §5 요소 1 결정이라 그대로 지운다(ARCHITECTURE 반영은 코디네이터).
- 옛 블록 소비처(읽어서 확인한 것): `ObservationBanner`·`loadBannerData`·`TodayFeed`·`loadFeedItems`·`RevisitQuote`는 `page.tsx`만 쓴다. `arrival-grid.ts`의 `buildArrivalGrid`는 banner-data·observation-banner 테스트만, `dayKey`는 banner-data와 `home-data.ts todaySeed`만 쓴다. `todaySeed`·`hashSeed`·`HomeHighlight`·`highlights` 필드는 회고 인용 1건 고르기에만 쓰인다 → 회고 인용과 함께 지우면 `arrival-grid.ts`는 소비처 0이라 같이 지운다(스펙 §7 "옛 블록과 그 테스트"의 일부로 본다 — 초안자 메모 참조). `home-data.ts`의 하이라이트 읽기는 큐 행 하이라이트 수(`hlCountOf`)에 아직 쓰이므로 논문 id만 투영하도록 줄여 남긴다.
- `src/events/paper-events.ts`: `countRecentEvents`의 소비처는 지금 `banner-data.ts:57` 하나, `loadRecentEvents`는 `today-feed.tsx`와 `/status`(`src/app/status/page.tsx:102`). 배너·피드를 지우면 `countRecentEvents`는 소비처 0, `loadRecentEvents`는 `/status`가 남는다(Task 5가 이 파일을 고쳤을 수 있으니 Step 9에서 grep으로 다시 확인한다).
- 은퇴 이름 트립와이어(`tests/jobs/retired-names.test.ts`)는 `FORBIDDEN` 정규식 한 줄(57~58행 — src·scripts의 **코드 줄**만, 주석 줄은 건너뜀)과 `gone` 파일 목록(121~155행)으로 등록한다. 묶음마다 FORBIDDEN 위에 "누가 왜 더했나" 주석을 단다.
- `HomeStatusLine`·`HomeLayout`의 정적 렌더 테스트 본보기: 기존 `tests/home/home-layout-render.test.tsx`(슬롯 자리에 `<i>SLOT</i>`, `orderOf`로 래퍼 order 확인).
- `FEED_MAX`(5)는 스펙 §5대로 `DECK_MAX`(Task 3 `src/spotlight/select.ts`)가 대신한다 — home-scale에는 다시 두지 않는다.

- [ ] **Step 1: 실패하는 테스트 작성 — 배치 · 상태 한 줄 · order 클래스**

`tests/home/home-layout-render.test.tsx` — 전문 교체:

```tsx
/**
 * 홈 배치(2026-10-02 홈 재설계 스펙 §5 시안 D) — 페이지(page.tsx)는 async 서버 컴포넌트라 정적 렌더로 못 잡는다.
 * 그래서 **배치만** 순수 컴포넌트로 떼어 여기서 핀한다. 잡는 계약:
 *   ① 마크업은 한 벌이다 — 모바일용 두 번째 블록 더미를 만들지 않는다.
 *   ② 맨 위 전폭: 경보 줄 → 상태 한 줄, 그 아래 2단.
 *   ③ 2단 세로 순서 = 마크업 순서: 왼쪽 스포트라이트(+목록) · 오른쪽 읽기 → 판단 대기 → 정리 → 업로드.
 *   ④ 단일 열 순서 = order 클래스: 읽기 1 → 판단 대기 2 → 정리 3 → 스포트라이트 4 → 업로드 5(위가 전부라 행동이 먼저).
 *   ⑤ 덱 0장(spotlight null): 스포트라이트 자리를 그리지 않고 읽기가 왼쪽 열로 올라간다. 단일 열 순서는 그대로.
 * 폭·간격의 실제 값은 globals.css가 갖고(.home-cols), 그 근거는 home-scale 표가 갖는다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import HomeLayout, { type HomeLayoutProps } from "@/app/home/home-layout";

const SLOTS: HomeLayoutProps = {
  alert: <i>ALERT</i>,
  status: <i>STATUS</i>,
  spotlight: <i>SPOT</i>,
  read: <i>READ</i>,
  pending: <i>PENDING</i>,
  triage: <i>TRIAGE</i>,
  upload: <i>UPLOAD</i>,
};
const render = (p: Partial<HomeLayoutProps> = {}) => renderToStaticMarkup(<HomeLayout {...SLOTS} {...p} />);
const html = render();
const at = (h: string, s: string) => h.indexOf(s);
/** 둘째 열의 시작 — 이보다 앞이면 왼쪽 열이다. */
const rightStart = (h: string) => h.indexOf('class="home-col"', h.indexOf('class="home-col"') + 1);
/** 블록 래퍼는 슬롯 바로 앞의 여는 div다. */
const orderOf = (h: string, slot: string) => {
  const before = h.slice(0, at(h, slot));
  return /home-o-(\d)/.exec(before.slice(before.lastIndexOf("<div")))?.[1];
};

describe("HomeLayout — 시안 D", () => {
  it("일곱 슬롯이 한 벌의 마크업으로만 존재한다(중복 없음)", () => {
    for (const slot of ["ALERT", "STATUS", "SPOT", "READ", "PENDING", "TRIAGE", "UPLOAD"]) {
      expect(html.split(slot)).toHaveLength(2);
    }
  });

  it("2단 컨테이너와 두 열", () => {
    expect(html).toContain('class="home-cols"');
    expect(html.match(/class="home-col"/g) ?? []).toHaveLength(2);
  });

  it("맨 위 전폭 — 경보 줄 → 상태 한 줄 → 2단", () => {
    expect(at(html, "ALERT")).toBeLessThan(at(html, "STATUS"));
    expect(at(html, "STATUS")).toBeLessThan(at(html, 'class="home-cols"'));
  });

  it("2단 세로 순서 = 마크업 순서 — 왼쪽 스포트라이트, 오른쪽 읽기 → 판단 대기 → 정리 → 업로드", () => {
    const right = rightStart(html);
    expect(at(html, "SPOT")).toBeLessThan(right);
    for (const s of ["READ", "PENDING", "TRIAGE", "UPLOAD"]) expect(at(html, s)).toBeGreaterThan(right);
    expect(at(html, "READ")).toBeLessThan(at(html, "PENDING"));
    expect(at(html, "PENDING")).toBeLessThan(at(html, "TRIAGE"));
    expect(at(html, "TRIAGE")).toBeLessThan(at(html, "UPLOAD"));
  });

  it("단일 열 순서는 order 클래스 — 읽기 1 · 판단 대기 2 · 정리 3 · 스포트라이트 4 · 업로드 5", () => {
    expect(orderOf(html, "READ")).toBe("1");
    expect(orderOf(html, "PENDING")).toBe("2");
    expect(orderOf(html, "TRIAGE")).toBe("3");
    expect(orderOf(html, "SPOT")).toBe("4");
    expect(orderOf(html, "UPLOAD")).toBe("5");
  });

  it("덱 0장 — 스포트라이트 자리가 없고 읽기가 왼쪽 열로 올라간다(단일 열 순서는 그대로)", () => {
    const h = render({ spotlight: null });
    expect(h).not.toContain("SPOT");
    expect(h.split("READ")).toHaveLength(2);
    const right = rightStart(h);
    expect(at(h, "READ")).toBeLessThan(right);
    for (const s of ["PENDING", "TRIAGE", "UPLOAD"]) expect(at(h, s)).toBeGreaterThan(right);
    expect(orderOf(h, "READ")).toBe("1");
    expect(h.match(/home-o-4/g) ?? []).toHaveLength(0);
  });

  it("빈 슬롯도 자리를 만들지 않는다 — 래퍼는 남되 비면 CSS가 접는다(.home-block:empty)", () => {
    const empty = renderToStaticMarkup(
      <HomeLayout alert={null} status={null} spotlight={null} read={null} pending={null} triage={null} upload={null} />,
    );
    expect(empty).toContain("home-block");
    expect(empty).not.toContain("READ");
  });
});
```

`tests/home/home-status-line-render.test.tsx` — 전문 교체:

```tsx
/** 홈 상태 한 줄(audit A96 · 2026-10-02 홈 재설계 §5 요소 1) — "논문 N편 · 이번 주 +M"만, 13px --muted.
 *  "대기열 N" 합계는 없앴다: 합계는 무엇이 기다리는지 말하지 않는다 — 판단 대기 블록이 이름으로 말한다. */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { HomeStatusLine } from "@/app/home/status-line";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (p: { total: number; weekNew: number }) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}><HomeStatusLine {...p} /></AppRouterContext.Provider>);

describe("HomeStatusLine", () => {
  it("논문 수와 이번 주 추가만 말한다 — 대기열 합계·링크는 없다", () => {
    const html = render({ total: 120, weekNew: 3 });
    expect(html).toContain("논문 120편");
    expect(html).toContain("이번 주 +3");
    expect(html).not.toContain("대기열");
    expect(html).not.toContain("href=");
  });
  it("0인 항목은 생략한다", () => {
    expect(render({ total: 5, weekNew: 0 })).not.toContain("이번 주");
  });
  it("13px --muted — 정상일 때 조용하게", () => {
    const html = render({ total: 5, weekNew: 1 });
    expect(html).toContain("font-size:13px");
    expect(html).toContain("color:var(--muted)");
  });
});
```

`tests/home/home-css-scale.test.ts` — 마지막 `it`(31~36행) 뒤, describe 닫는 `});` 앞에 추가:

```ts

  it("단일 열 order 클래스는 블록 수만큼(1~5) — 2026-10-02 시안 D: 읽기·판단 대기·정리·스포트라이트·업로드", () => {
    const orders = [...css.matchAll(/\.home-o-(\d+)\s*\{\s*order:\s*(\d+);/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(orders).toEqual([[1, 1], [2, 2], [3, 3], [4, 4], [5, 5]]);
  });
```

- [ ] **Step 2: 실패 확인** — Run: `npx vitest run tests/home/home-layout-render.test.tsx tests/home/home-status-line-render.test.tsx tests/home/home-css-scale.test.ts` · Expected: FAIL(옛 HomeLayout은 ALERT·STATUS·SPOT·PENDING 슬롯이 없다 · 상태 줄에 opsQueue 링크 · CSS에 `.home-o-6`)

- [ ] **Step 3: 구현 — `home-layout.tsx` · `status-line.tsx` · globals.css**

`src/app/home/home-layout.tsx` — 전문 교체:

```tsx
/**
 * 홈 배치(2026-10-02 "홈 재설계 — 스포트라이트 모듈" 스펙 §5 시안 D) — 순수 배치. 데이터는 하나도 모른다.
 *
 * page.tsx에서 떼어 낸 이유는 둘이다. ① 페이지는 async 서버 컴포넌트라 정적 렌더로 배치를 잡을 수 없다.
 * ② 배치 규칙 자체가 근거의 산물이라 데이터 로딩과 섞여 있으면 다음 사람이 "여기 왜 이것이 먼저인가"를 읽을 자리가 없다.
 *
 * 마크업은 **한 벌**이다(2026-09-20 비율 설계 §3.4): 단일 열에서는 `.home-col { display: contents }`로 블록이 곧
 * 그리드 항목이 되고, 그때만 order 클래스가 산다(2단에서는 order를 0으로 되돌려 마크업 순서 = 세로 순서).
 * 폭·간격 값은 globals.css가, 그 근거는 home-scale 표가 갖는다.
 *
 * 자리의 근거(SP10):
 *   맨 위 전폭  경보 줄(이상 있을 때만 — 전역 사항은 페이지 맨 위, 한 화면에 1개) → 상태 한 줄
 *   왼쪽 62%   서재가 말하는 것 — 스포트라이트 + 서재 소식(근접 = 한 묶음). F/Z의 첫 고정점에 후킹
 *   오른쪽 38% 내가 하는 것 — 읽기(홈의 유일한 강조 버튼, Z의 둘째 고정점) → 판단 대기 → 정리 칩 → 업로드(가끔 하는 행동)
 *   단일 열     읽기 → 판단 대기 → 정리 칩 → 스포트라이트+목록 → 업로드 — 위가 전부라 행동이 먼저다
 *   덱 0장      스포트라이트 자리를 그리지 않고 왼쪽 열을 읽기에 내준다(§4). 단일 열 순서는 그대로
 */
import type { ReactNode } from "react";
import { GAP } from "./home-scale";

export type HomeLayoutProps = {
  /** 경보 줄 — 이상이 없으면 부품이 null을 그린다. */
  alert: ReactNode;
  status: ReactNode;
  /** 스포트라이트 + 서재 소식 한 덩어리(SpotlightStage). 덱이 0장이면 null — 그때 왼쪽 열은 읽기에 내준다. */
  spotlight: ReactNode | null;
  /** 다음 읽기 + 읽기 큐 — 단일 열에서 한 덩어리로 움직이므로 한 슬롯이다. */
  read: ReactNode;
  pending: ReactNode;
  triage: ReactNode;
  upload: ReactNode;
};

/** 블록 래퍼 — 단일 열 order는 클래스로만 준다(인라인 style로 주면 2단에서도 살아 버린다). */
function Block({ order, children }: { order: number; children: ReactNode }) {
  return <div className={`home-block home-o-${order}`}>{children}</div>;
}

export default function HomeLayout({ alert, status, spotlight, read, pending, triage, upload }: HomeLayoutProps) {
  const hasSpotlight = spotlight != null;
  const readBlock = <Block order={1}>{read}</Block>;
  return (
    <>
      {/* 맨 위 전폭 — 경보 줄과 상태 한 줄은 요소 간격으로 붙는다(둘 다 "지금 서재 상태"의 한 묶음). */}
      <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, minWidth: 0 }}>
        {alert}
        {status}
      </div>
      <div className="home-cols">
        <div className="home-col">{hasSpotlight ? <Block order={4}>{spotlight}</Block> : readBlock}</div>
        <div className="home-col">
          {hasSpotlight && readBlock}
          <Block order={2}>{pending}</Block>
          <Block order={3}>{triage}</Block>
          <Block order={5}>{upload}</Block>
        </div>
      </div>
    </>
  );
}
```

`src/app/home/status-line.tsx` — 전문 교체:

```tsx
// 홈 상태 한 줄(audit A96 · 2026-10-02 홈 재설계 §5 요소 1) — 13px --muted 타이포, 0인 항목은 문구에서 생략.
// "대기열 N" 합계(/status 링크)는 뺐다: 합계는 무엇이 기다리는지 말하지 않는다 — 판단 대기 블록(PendingBlock)이 이름으로
// 말한다. /status 진입로는 ⌘K와 경보 줄(이상이 있을 때 그 자리의 링크)이다. 정상일 때 조용하게(calm technology).
// 페이지(async·DB)에서 떼어 정적 렌더 테스트 경계로 둔다.
import { FS } from "./home-scale";

export function HomeStatusLine({ total, weekNew }: { total: number; weekNew: number }) {
  return (
    <p style={{ margin: 0, fontSize: FS[0], color: "var(--muted)", letterSpacing: 0.2 }}>
      논문 {total}편
      {weekNew > 0 ? ` · 이번 주 +${weekNew}` : ""}
    </p>
  );
}
```

`src/app/globals.css` — 133~145행(`/* 빈 블록은 접는다 …` 주석부터 `.home-o-6 { order: 6; }`까지)을 아래로 교체:

```css
/* 빈 블록은 접는다 — 판단 대기가 0건이거나 다음 읽기가 마운트 전이면 부품이 null을 돌려주는데, 그때 래퍼가
   남아 있으면 간격만 24px 벌어진 유령 자리가 생긴다(빈 껍데기 금지와 같은 판단). */
.home-block:empty {
  display: none;
}
/* 단일 열 순서(2026-10-02 홈 재설계 §5): 읽기 → 판단 대기 → 정리 칩 → 스포트라이트+목록 → 업로드.
   단일 열은 위가 전부라 F 패턴이 성립하지 않는다 — 행동이 먼저다. */
.home-o-1 { order: 1; }
.home-o-2 { order: 2; }
.home-o-3 { order: 3; }
.home-o-4 { order: 4; }
.home-o-5 { order: 5; }
```

같은 파일 149행 주석 한 줄을 교체:

```css
    /* 황금비 62:38 — 주(스포트라이트·서재 소식) : 부(읽기·판단 대기·정리·업로드). */
```

- [ ] **Step 4: 통과 확인** — Run: `npx vitest run tests/home/home-layout-render.test.tsx tests/home/home-status-line-render.test.tsx tests/home/home-css-scale.test.ts` · Expected: PASS(`page.tsx`는 아직 옛 props라 tsc는 Step 8 뒤에 본다)

- [ ] **Step 5: 실패하는 테스트 작성 — 한 번씩 읽기(데이터 · 페이지)**

`tests/home/home-data.test.ts` — 전문 교체(`todaySeed`·`hashSeed` describe는 회고 인용과 함께 은퇴):

```ts
import { describe, it, expect } from "vitest";
import { loadHomeData } from "@/app/home/home-data";
import { createTestDb } from "../helpers/db";
import { papers } from "@/db/schema";

describe("loadHomeData — 오늘의 관측 '정리' 재료(§6.3)", () => {
  it("여정 큐와 첫 논문 카드를 싣는다(구 pendingEntry·인박스 집계는 없다)", async () => {
    const db = await createTestDb();
    // 복구 단계 1편(status needs_review → getJourneyStage 1순위) + 이미 끝난 1편.
    const [broken] = await db
      .insert(papers)
      .values({ title: "Broken Paper", status: "needs_review" })
      .returning();
    await db.insert(papers).values({
      title: "Done Paper",
      status: "ready",
      pdfPath: "/x.pdf",
      triageConfirmedAt: new Date(),
    });

    const data = await loadHomeData(db);

    expect(data.journey.items.map((i) => i.paperId)).toEqual([broken.id]);
    expect(data.journey.remaining).toBe(1);
    expect(data.journeyFirstCard?.stage).toBe("repair");
    expect(data.journeyFirstCard?.paper.id).toBe(broken.id);
    // 대체된 필드는 페이로드에서 사라진다 — 남아 있으면 New 절이 되살아날 여지가 남는다(§6.3 D8).
    expect("pendingEntry" in data).toBe(false);
    expect("inbox" in data).toBe(false);
  });

  it("여정이 비면 첫 카드는 null(홈은 '정리할 것 없음')", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({
      title: "Done Paper",
      status: "ready",
      pdfPath: "/x.pdf",
      triageConfirmedAt: new Date(),
    });

    const data = await loadHomeData(db);
    expect(data.journey.items).toEqual([]);
    expect(data.journey.remaining).toBe(0);
    expect(data.journeyFirstCard).toBeNull();
  });
});

describe("loadHomeData — 상태 줄·이어읽기 재료(2026-10-02 §1: 페이지가 논문 표를 다시 읽지 않는다)", () => {
  it("논문 수·이번 주 추가·제목 맵·최근 추가 폴백을 같은 한 번의 읽기에서 싣는다", async () => {
    const db = await createTestDb();
    const now = new Date("2026-10-02T12:00:00Z");
    const [old] = await db.insert(papers).values({ title: "Old", status: "ready", createdAt: new Date("2026-09-01T00:00:00Z") }).returning();
    const [fresh] = await db.insert(papers).values({ title: null, createdAt: new Date("2026-09-30T00:00:00Z") }).returning();

    const data = await loadHomeData(db, now);

    expect(data.total).toBe(2);
    expect(data.weekNew).toBe(1); // 7일 이내 = fresh 하나
    expect(data.titles).toEqual({ [old.id]: "Old", [fresh.id]: "(제목 인식 중)" });
    expect(data.recentFallback).toEqual({ id: fresh.id, title: "(제목 인식 중)" }); // createdAt 내림 첫 행
  });

  it("빈 서재 — 0편 · 폴백 없음", async () => {
    const db = await createTestDb();
    const data = await loadHomeData(db);
    expect(data.total).toBe(0);
    expect(data.weekNew).toBe(0);
    expect(data.titles).toEqual({});
    expect(data.recentFallback).toBeNull();
  });

  it("회고 인용 재료는 페이로드에 없다(블록과 함께 내렸다 — SP12, '내 기록' 카드가 흡수)", async () => {
    const db = await createTestDb();
    expect("highlights" in (await loadHomeData(db))).toBe(false);
  });
});
```

`tests/home/home-structure.test.ts` — 파일 끝에 describe 추가:

```ts

describe("홈 페이지 — 로더는 한 번씩(2026-10-02 §1 중복 읽기 정리)", () => {
  const page = fs.readFileSync(path.join(ROOT, "src", "app", "page.tsx"), "utf8");
  const code = codeLines(page).join("\n");
  const calls = (name: string) => (code.match(new RegExp(`\\b${name}\\(`, "g")) ?? []).length;

  it("loadHomeData · loadHomeSpotlight · loadHomeAlert · loadOpsQueueCounts를 한 번씩 부른다", () => {
    expect({
      loadHomeData: calls("loadHomeData"),
      loadHomeSpotlight: calls("loadHomeSpotlight"),
      loadHomeAlert: calls("loadHomeAlert"),
      loadOpsQueueCounts: calls("loadOpsQueueCounts"),
    }).toEqual({ loadHomeData: 1, loadHomeSpotlight: 1, loadHomeAlert: 1, loadOpsQueueCounts: 1 });
    // 난수는 요청 시점에 주입한다 — 순수 모듈(select)은 Math.random을 부르지 않는다.
    expect(code).toContain("loadHomeSpotlight(db, now, Math.random)");
  });

  it("논문 표를 직접 읽지 않는다 — 상태 줄 수치·제목 맵은 loadHomeData가 준다", () => {
    expect(code).not.toMatch(/@\/db\/schema|\.from\(papers\)/);
  });

  it("여정 큐는 요청 단위 cache() — home-data와 loadOpsQueueCounts(nav 뱃지 공유)가 한 번을 나눠 쓴다", () => {
    expect(fs.readFileSync(path.join(ROOT, "src", "journey", "queue.ts"), "utf8")).toMatch(
      /export const loadJourneyQueue = cache\(async function loadJourneyQueue\(/,
    );
  });

  it("옛 블록을 import하지 않는다", () => {
    for (const m of ["observation-banner", "banner-data", "today-feed", "revisit-quote", "arrival-grid"]) {
      expect({ m, hit: code.includes(m) }).toEqual({ m, hit: false });
    }
  });
});
```

- [ ] **Step 6: 실패 확인** — Run: `npx vitest run tests/home/home-data.test.ts tests/home/home-structure.test.ts` · Expected: FAIL(`data.total` undefined · `"highlights" in data` true · page.tsx가 `loadBannerData`·`.from(papers)`를 쓴다 · queue.ts에 cache 없음)

- [ ] **Step 7: 구현 — `journey/queue.ts` cache · `home-data.ts` · `page.tsx`**

`src/journey/queue.ts`:
- 10행 import 위에 `import { cache } from "react";`를 넣는다.
- 26행 `export async function loadJourneyQueue(db: Db): Promise<JourneyQueue> {`를 아래 세 줄로 바꾸고, 함수 끝 80행의 `}`를 `});`로 바꾼다(본문 27~79행은 그대로).

```ts
// 2026-10-02 홈 재설계(스펙 §1): 홈 한 요청이 이 큐를 두 번 계산했다 — loadHomeData(정리 칩 재료)와 loadOpsQueueCounts
// (판단 대기·nav 뱃지). React cache()로 요청 단위 dedupe한다(loadOpsQueueCounts와 같은 규율 — 감사 G-3). 요청 밖(데몬·
// 테스트)에서는 cache가 그냥 함수를 부른다. 반환 객체는 같은 요청의 소비처가 나눠 쓰므로 고치지 않는다(읽기 전용).
export const loadJourneyQueue = cache(async function loadJourneyQueue(db: Db): Promise<JourneyQueue> {
```

- 머리 주석 8행 `소비처: …` 끝에 ` 홈 요청에서는 cache()로 한 번.`을 붙인다.

`src/app/home/home-data.ts` — 전문 교체:

```ts
/**
 * 홈 데이터 로더(G-2c → G-3 G 슬림화 → 3라운드 큐 행 메타 강화 → 인박스 여정 §6.3 → 2026-10-02 홈 재설계) —
 *   홈 서버 페이지(page.tsx) 단독 소비. 정리 블록 재료(여정 큐 + 첫 논문 카드) + 읽기 큐(queue) + 다음 읽기 후보 +
 *   상태 한 줄 수치(total·weekNew) + 이어읽기 재료(titles·recentFallback).
 *   2026-10-02(스펙 §1 중복 읽기 정리): 페이지가 논문 전량을 따로 한 번 더 읽던 것을 여기 한 번으로 합쳤다 — 상태 줄 수치와
 *   이어읽기 제목 맵은 큐 정렬과 같은 행에서 나온다. 회고 인용 1건(구 RevisitQuote 재료·일자 시드)은 블록과 함께 내렸다
 *   (SP12 — "내 기록" 카드 종류가 흡수).
 *   (구 pendingEntry(도착 라운지)·inbox.classify 집계는 여정 큐가 흡수했다 — D8: New 절 폐지.
 *    구 pendingEntryList가 살던 src/onboarding/readiness.ts는 소비 0으로 09-25 감사 B1에서 제거.)
 *   이어읽기 선택(localStorage 클라)·배경 별밭(/api/sky)은 별도 소스라 여기 없음.
 */
import { and, desc, eq, count, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, highlights, paperAuthors, authors, venues } from "@/db/schema";
import { venueLabel } from "@/app/display-helpers";
import { orderQueue, type QueueStateValue } from "@/insights/reading-queue";
import { loadNextReadCandidates, type NextReadItem } from "@/insights/next-read";
import { loadJourneyQueue, type JourneyQueue } from "@/journey/queue";
import { loadJourneyCardData, type JourneyCardData } from "@/journey/card-data";

// 읽기 큐(G-2c §4) 행 — Pinned·Later. 진행률은 클라(reading-store)가 결합.
//   G-3 3라운드(홈 큐 체감 개선): 서재 행과 같은 데이터 소스의 메타를 동봉 —
//   1저자·인원수·연도·정본 출처 라벨·하이라이트 수. 조인은 큐 논문만(inArray 투영, 전량 로드 금지).
export type HomeQueueItem = {
  id: string;
  title: string;
  first: string | null;
  authorCount: number;
  year: string | null; // publicationDate YYYY-MM(서재 행과 동형)
  venue: string | null; // venueLabel(정본 약칭+연도+note, 폴백 원문)
  highlights: number;
};
export type HomePayload = {
  // 오늘의 관측 ①정리(§6.3): 여정 큐 전체(흡수 알림·남은 수 포함) + 첫 논문의 카드 데이터 1장.
  //   구 pendingEntry(도착 라운지)·inbox.classify(하단 신호)를 함께 대체한다 — 도착도 분류도
  //   "아직 안 끝난 논문"의 한 단계라 큐 하나로 말한다(D1·D8).
  journey: JourneyQueue;
  journeyFirstCard: JourneyCardData | null;
  // 다음 읽기(E-4 §5) 서버 후보 상위 5 — 클라(Next Read 블록)가 reading-store로 미착수 1편을 고른다.
  nextRead: NextReadItem[];
  // 읽기 큐(G-2c §4): 사람이 고른 Pinned·Later(papers.queueState) — orderQueue 결정적 정렬.
  queue: { pinned: HomeQueueItem[]; later: HomeQueueItem[] };
  /** 상태 한 줄 "논문 N편 · 이번 주 +M" — 전 논문 수와 최근 7일 추가 수. */
  total: number;
  weekNew: number;
  /** 이어읽기용 전 논문 제목 맵(클라가 localStorage paperId를 해석) + 최근 추가 1편 폴백. */
  titles: Record<string, string>;
  recentFallback: { id: string; title: string } | null;
};

const UNTITLED = "(제목 인식 중)";
const WEEK_MS = 7 * 86_400_000;

export async function loadHomeData(db: Db, now: Date = new Date()): Promise<HomePayload> {
  // 논문 전량 한 번(createdAt 내림 = 최근 추가) — 큐 정렬·제목 맵·상태 줄 수치가 모두 이 행에서 나온다.
  const paperRows = await db
    .select({ id: papers.id, title: papers.title, createdAt: papers.createdAt, queueState: papers.queueState })
    .from(papers)
    .orderBy(desc(papers.createdAt));
  const titles: Record<string, string> = {};
  for (const p of paperRows) titles[p.id] = p.title ?? UNTITLED;
  const recentFallback = paperRows[0] ? { id: paperRows[0].id, title: titles[paperRows[0].id] } : null;
  const weekNew = paperRows.filter((p) => now.getTime() - p.createdAt.getTime() <= WEEK_MS).length;

  // 읽기 큐(G-2c §4): queueState 있는 행만 orderQueue로 결정적 정렬.
  const queued = orderQueue(
    paperRows.map((p) => ({
      id: p.id,
      queueState: (p.queueState ?? null) as QueueStateValue,
      createdAtMs: p.createdAt.getTime(),
    })),
  );

  // 큐 행 하이라이트 수 — 논문 id만 투영해 한 번에 접는다(회고 인용이 내려가 본문·색·쪽은 더 읽지 않는다).
  const hlRows = await db.select({ paperId: highlights.paperId }).from(highlights);
  const hlCountOf = new Map<string, number>();
  for (const h of hlRows) hlCountOf.set(h.paperId, (hlCountOf.get(h.paperId) ?? 0) + 1);

  // 큐 행 메타(G-3 3라운드): 서재 행과 같은 소스(1저자·인원수·연도·정본 출처)를 큐 논문만 조인.
  //   전량 로드 금지 — inArray 컬럼 투영(큐는 통상 소수). venues 정본 테이블은 소규모 전량(서재와 동형).
  const queuedIds = [...queued.pinned, ...queued.later].map((r) => r.id);
  const metaOf = new Map<string, Omit<HomeQueueItem, "id" | "title">>();
  if (queuedIds.length > 0) {
    const [metaRows, firstRows, countRows, venueRows] = await Promise.all([
      db
        .select({
          id: papers.id,
          publicationDate: papers.publicationDate,
          venueId: papers.venueId,
          venueYear: papers.venueYear,
          venueNote: papers.venueNote,
          venue: papers.venue,
        })
        .from(papers)
        .where(inArray(papers.id, queuedIds)),
      db
        .select({ paperId: paperAuthors.paperId, name: authors.name })
        .from(paperAuthors)
        .innerJoin(authors, eq(paperAuthors.authorId, authors.id))
        .where(and(eq(paperAuthors.position, 0), inArray(paperAuthors.paperId, queuedIds))),
      db
        .select({ paperId: paperAuthors.paperId, n: count() })
        .from(paperAuthors)
        .where(inArray(paperAuthors.paperId, queuedIds))
        .groupBy(paperAuthors.paperId),
      db.select({ id: venues.id, shortName: venues.shortName }).from(venues),
    ]);
    const firstOf = new Map(firstRows.map((r) => [r.paperId, r.name]));
    const authorCountOf = new Map(countRows.map((r) => [r.paperId, Number(r.n)]));
    const venueShortOf = new Map(venueRows.map((v) => [v.id, v.shortName]));
    for (const m of metaRows) {
      metaOf.set(m.id, {
        first: firstOf.get(m.id) ?? null,
        authorCount: authorCountOf.get(m.id) ?? 0,
        year: m.publicationDate?.slice(0, 7) ?? null,
        venue: venueLabel({
          shortName: m.venueId ? venueShortOf.get(m.venueId) ?? null : null,
          venueYear: m.venueYear,
          venueNote: m.venueNote,
          fallbackVenue: m.venue,
        }),
        highlights: hlCountOf.get(m.id) ?? 0,
      });
    }
  }
  const toQueueItem = (r: { id: string }): HomeQueueItem => ({
    id: r.id,
    title: titles[r.id],
    ...(metaOf.get(r.id) ?? { first: null, authorCount: 0, year: null, venue: null, highlights: 0 }),
  });
  const queue = { pinned: queued.pinned.map(toQueueItem), later: queued.later.map(toQueueItem) };

  // 다음 읽기 후보(무저장 — 요청 시 계산). 클라 필터로 일부가 빠지므로 5편 여유.
  const nextRead = await loadNextReadCandidates(db, 5);

  // 여정 큐(§6.1 로더 재사용 — 규칙 이중 기술 금지). 요청 단위 cache()라 loadOpsQueueCounts와 한 번을 나눠 쓴다.
  //   첫 논문만 카드 데이터를 마저 읽는다: 홈은 한 장만 펼치므로 N편 전부의 카드를 조립할 이유가 없다(나머지는 /inbox가 연다).
  const journey = await loadJourneyQueue(db);
  const firstPaperId = journey.items[0]?.paperId ?? null;
  const journeyFirstCard = firstPaperId ? await loadJourneyCardData(db, firstPaperId) : null;

  return {
    nextRead,
    journey,
    journeyFirstCard,
    queue,
    total: paperRows.length,
    weekNew,
    titles,
    recentFallback,
  };
}
```

`src/app/page.tsx` — 전문 교체:

```tsx
// 홈 — 2026-10-02 "홈 재설계 — 스포트라이트 모듈"(스펙 §5 시안 D).
//   맨 위 전폭  경보 줄(이상이 있을 때만) → 상태 한 줄
//   왼쪽 62%   서재가 말하는 것 — 스포트라이트 카드 + 서재 소식 목록(한 덩어리, SpotlightStage)
//   오른쪽 38% 내가 하는 것 — 다음 읽기(홈의 유일한 강조 버튼) → 읽기 큐 → 판단 대기 → 정리 칩 → 업로드
// 덱이 0장이면 스포트라이트·목록 자리를 그리지 않고 그 자리를 읽기에 내준다(§4).
// 앞 판(2026-09-20 비율 설계)의 관측 배너·도착 격자·오늘의 관측 피드·회고 인용은 내렸다(SP12 — 일괄 적재라 격자가
// 한 덩어리뿐이었고, 피드는 서재 소식 목록이, 회고는 "내 기록" 카드 종류가 대신한다).
//
// 읽기는 요청당 한 번씩(§1 중복 읽기 정리): 논문 전량은 loadHomeData 한 번(상태 줄 수치·이어읽기 제목 맵 포함),
// 여정 큐는 loadJourneyQueue의 요청 단위 cache()로 loadHomeData와 판단 대기 수(nav 뱃지와도 공유)가 한 번을 나눠 쓴다.
// 배치는 HomeLayout(순수)이 갖는다 — 이 파일은 데이터만 모은다.

import { db } from "@/db/client";
import { loadOpsQueueCounts, type OpsQueueCounts } from "@/ops/status-data";
import { loadHomeSpotlight } from "@/spotlight/load";
import { loadHomeAlert } from "@/spotlight/alerts";
import type { CardView } from "@/spotlight/types";
import { loadHomeData } from "./home/home-data";
import HomeLayout from "./home/home-layout";
import { HomeStatusLine } from "./home/status-line";
import AlertRow from "./home/alert-row";
import SpotlightStage from "./home/spotlight-stage";
import PendingBlock from "./home/pending-block";
import ReadingQueue from "./home/reading-queue";
import SkyField from "./home/sky-field";
import UploadDock from "./home/upload-dock";
import TriageChip from "./home/triage-chip";
import NextReadBlock from "./home/next-read-block";
import { CONTENT_MAX_W, GAP } from "./home/home-scale";

export const dynamic = "force-dynamic";

const NO_COUNTS: OpsQueueCounts = { citations: 0, inbox: 0, venue: 0, curate: 0 };
const NO_SPOTLIGHT: { deck: CardView[]; feed: CardView[] } = { deck: [], feed: [] };

/** 곁가지 로더의 실패는 그 자리가 비는 것으로 끝낸다 — 홈 전체를 세우지 않는다. 무음은 금지라 한 줄은 남긴다. */
function emptyOnFail<T>(what: string, empty: T) {
  return (e: unknown): T => {
    console.warn(`[home] ${what} 로드 실패: ${String(e).slice(0, 120)}`);
    return empty;
  };
}

export default async function Home() {
  const now = new Date();
  const home = await loadHomeData(db, now);
  const spotlight = await loadHomeSpotlight(db, now, Math.random).catch(emptyOnFail("스포트라이트", NO_SPOTLIGHT));
  const alert = await loadHomeAlert(db, now).catch(emptyOnFail("경보", null));
  // nav 뱃지(layout)와 같은 호출 — React cache()라 이 요청에서 한 번만 돈다.
  const counts = await loadOpsQueueCounts(db).catch(emptyOnFail("판단 대기", NO_COUNTS));

  // 덱 0장 = 자리 없음(§4) — null을 넘기면 HomeLayout이 왼쪽 열을 읽기에 내준다.
  const stage = spotlight.deck.length > 0 ? <SpotlightStage deck={spotlight.deck} feed={spotlight.feed} /> : null;

  return (
    <>
      {/* 배경 별밭 — fixed full-bleed·클릭 무효·정적. band(33vh)로 물러나 있다: 첫 고정점은 스포트라이트다. */}
      <SkyField band />
      <main
        className="home-scale"
        style={{
          position: "relative",
          zIndex: 1,
          maxWidth: CONTENT_MAX_W,
          margin: "0 auto",
          padding: "1.6rem 1rem 4rem",
          display: "flex",
          flexDirection: "column",
          gap: GAP.block,
        }}
      >
        <HomeLayout
          alert={<AlertRow alert={alert} />}
          status={<HomeStatusLine total={home.total} weekNew={home.weekNew} />}
          spotlight={stage}
          read={
            // 히어로(추천 1편 + 읽기 버튼) 아래 Pinned/Later 한 줄 — "다음에 뭘 읽지?"의 답이
            // 목록보다 앞선다. 단일 열에서 한 덩어리로 움직이므로 한 슬롯이다.
            <div style={{ display: "flex", flexDirection: "column", gap: GAP.block, minWidth: 0 }}>
              <NextReadBlock
                candidates={home.nextRead.map((n) => ({
                  paperId: n.paperId,
                  title: n.title,
                  internalCitations: n.internalCitations,
                  worldCitations: n.worldCitations,
                }))}
              />
              <ReadingQueue
                pinned={home.queue.pinned}
                later={home.queue.later}
                titles={home.titles}
                recentFallback={home.recentFallback}
              />
            </div>
          }
          pending={<PendingBlock counts={counts} />}
          triage={
            <TriageChip
              notices={home.journey.absorbedNotices}
              first={home.journeyFirstCard}
              remaining={home.journey.remaining}
            />
          }
          upload={<UploadDock />}
        />
      </main>
    </>
  );
}
```

- [ ] **Step 8: 통과 확인** — Run: `npx vitest run tests/home/home-data.test.ts tests/home/home-structure.test.ts tests/journey/queue.test.ts tests/ops/status-data.test.ts` · Expected: PASS. 이어서 `npx tsc --noEmit` · Expected: 오류 0(옛 블록 파일은 아직 남아 있지만 그 import·상수가 모두 살아 있어 컴파일된다)

- [ ] **Step 9: 실패하는 테스트 작성 — 은퇴 등록 · 표 정리**

먼저 남은 소비처를 확인한다:

```bash
git grep -n -E "countRecentEvents|loadRecentEvents" -- src scripts tests
```

기대: `countRecentEvents`는 `src/events/paper-events.ts`(정의)와 `src/app/home/banner-data.ts`(곧 삭제)뿐 · `loadRecentEvents`는 정의 · `today-feed.tsx`(곧 삭제) · `src/app/status/page.tsx` · `tests/events/paper-events.test.ts`. **`countRecentEvents`가 src·scripts의 다른 파일(예: Task 5·7이 더한 소비처)에 있으면** 아래 FORBIDDEN에서 `countRecentEvents`를 빼고 Step 11의 `paper-events.ts` 삭제를 건너뛴다(그 함수는 산다).

`tests/home/home-scale.test.ts` — 전문 교체:

```ts
/**
 * Home 비율 표(2026-09-20 스펙 §2 · 2026-10-02 홈 재설계 §5)의 **값 핀**. 여기서 잡는 것은 "숫자가 무엇인가"가 아니라
 * "숫자들 사이의 관계가 근거대로인가"다 — 컴포넌트가 리터럴을 직접 쓰기 시작하면 표와 화면이
 * 조용히 어긋나므로, 표는 이 모듈 하나고 관계는 여기서 계산으로 확인한다.
 *   황금비(열 폭) · 모듈러 스케일 1.333(글자 5단) · 1:3:4(간격) · Fitts(버튼·드롭존) · 시안 D 치수(스포트라이트·목록·판단 대기).
 */
import { describe, it, expect } from "vitest";
import * as scale from "@/app/home/home-scale";
import {
  GOLDEN, SCALE, FS, GAP, BAND_VH, TRIAGE_INLINE_MAX,
  DROPZONE_MIN_H, BUTTON_H, CONTENT_MAX_W, COL_MIN_W, CHIP_MIN_H, TWO_COL_MIN_W, RADIUS,
  SPOTLIGHT_H, LIST_ROW_H, LIST_TIME_W, PENDING_ROW_H, PENDING_COUNT_W, CTRL, ALERT_H,
  BAR_W, PROGRESS_H, TAG_RADIUS, DOT_D, ROW_BAR_ALPHA, PROGRESS_ALPHA,
} from "@/app/home/home-scale";

describe("home-scale — §2 비율 표", () => {
  it("황금비 1.618 · 모듈러 스케일 1.333", () => {
    expect(GOLDEN).toBe(1.618);
    expect(SCALE).toBe(1.333);
  });

  it("글자 5단은 13에서 1.333배씩 올라간 반올림값(13→17→23→31→41)", () => {
    expect(FS).toEqual([13, 17, 23, 31, 41]);
    for (let i = 1; i < FS.length; i++) {
      // 반올림 오차 ±0.6 안 — 스케일을 1.25나 1.5로 바꾸면 여기서 빨개진다.
      expect(Math.abs(FS[i] - FS[i - 1] * SCALE)).toBeLessThan(0.6);
    }
  });

  it("지배 숫자는 본문의 2.5~5배(하나만 크다가 성립하는 구간)", () => {
    const ratio = FS[4] / FS[0];
    expect(ratio).toBeGreaterThanOrEqual(2.5);
    expect(ratio).toBeLessThan(5);
  });

  it("간격은 1:3:4(요소 8 · 블록 24 · 열 32)", () => {
    expect(GAP).toEqual({ inner: 8, block: 24, column: 32 });
    expect(GAP.block / GAP.inner).toBe(3);
    expect(GAP.column / GAP.inner).toBe(4);
  });

  it("별지도 띠는 1/3 높이(구 compact 50vh의 후퇴)", () => {
    expect(BAND_VH).toBe(33);
    expect(Math.abs(BAND_VH - 100 / 3)).toBeLessThan(1);
  });

  it("Hick — 인라인 정리 ≤3편", () => {
    expect(TRIAGE_INLINE_MAX).toBe(3);
  });

  it("Fitts — 드롭존 120px · 주 버튼 40px · 칩 클릭 영역 32px", () => {
    expect(DROPZONE_MIN_H).toBe(120);
    expect(BUTTON_H).toBe(40);
    expect(BUTTON_H).toBeGreaterThanOrEqual(40);
    expect(CHIP_MIN_H).toBe(32);
  });

  it("본문 폭·열 최소폭·2단 분기(8pt 그리드)", () => {
    expect(CONTENT_MAX_W).toBe(1120);
    expect(COL_MIN_W).toBe(300);
    expect(TWO_COL_MIN_W).toBe(960);
  });

  it("모든 치수는 8pt 그리드(4의 배수)", () => {
    for (const v of [GAP.inner, GAP.block, GAP.column, DROPZONE_MIN_H, BUTTON_H, CHIP_MIN_H, CONTENT_MAX_W, TWO_COL_MIN_W]) {
      expect(v % 4).toBe(0);
    }
  });
});

// 2026-10-02 홈 재설계(스포트라이트 모듈) 스펙 §5 — 시안 D의 치수. 값은 스펙 표 그대로, 관계는 Fitts·WCAG·8pt 그리드.
describe("home-scale — 시안 D(2026-10-02 스펙 §5)", () => {
  it("스포트라이트 168 · 목록 행 48(시각 칸 56) · 판단 대기 행 40(수 칸 40) · 조작 28 · 경보 40", () => {
    expect(SPOTLIGHT_H).toBe(168);
    expect(LIST_ROW_H).toBe(48);
    expect(LIST_TIME_W).toBe(56);
    expect(PENDING_ROW_H).toBe(40);
    expect(PENDING_COUNT_W).toBe(40);
    expect(CTRL).toBe(28);
    expect(ALERT_H).toBe(40);
  });

  it("판단 대기 행·경보 줄은 주 버튼과 같은 표적 높이(Fitts) · 조작 버튼은 WCAG 2.5.8의 24px 이상", () => {
    expect(PENDING_ROW_H).toBe(BUTTON_H);
    expect(ALERT_H).toBe(BUTTON_H);
    expect(CTRL).toBeGreaterThanOrEqual(24);
  });

  it("새 배치 치수도 8pt 그리드(4의 배수)", () => {
    for (const v of [SPOTLIGHT_H, LIST_ROW_H, LIST_TIME_W, PENDING_ROW_H, PENDING_COUNT_W, CTRL, ALERT_H]) {
      expect(v % 4).toBe(0);
    }
  });

  it("가는 선과 표 밖 값 — 막대 3 · 진행 2 · 태그 모서리 = RADIUS의 절반 · 점 8 · 막대 불투명도 0.6 > 진행 0.4", () => {
    expect(BAR_W).toBe(3);
    expect(PROGRESS_H).toBe(2);
    expect(TAG_RADIUS).toBe(RADIUS / 2);
    expect(DOT_D).toBe(8);
    expect(ROW_BAR_ALPHA).toBe(0.6);
    expect(PROGRESS_ALPHA).toBe(0.4);
    expect(PROGRESS_ALPHA).toBeLessThan(ROW_BAR_ALPHA);
  });
});

describe("은퇴 상수(2026-10-02 — 배너·도착 격자·오늘의 관측 피드가 홈에서 내려갔다)", () => {
  it("FEED_MAX(→ src/spotlight/select DECK_MAX)·BANNER_MAX_LINES·GRID_*가 표에 없다", () => {
    for (const k of ["FEED_MAX", "BANNER_MAX_LINES", "GRID_WEEKS", "GRID_CELL", "GRID_CELL_GAP", "GRID_CELL_RADIUS"]) {
      expect({ k, present: k in scale }).toEqual({ k, present: false });
    }
  });
});
```

`tests/jobs/retired-names.test.ts`:

① 56행(`// 09-25 감사 B6(이월 2)가 더한 1개 — localeCompare …` 주석의 마지막 줄 `// 환경마다 … 테스트 파일은 범위 밖).`) 바로 뒤, `const FORBIDDEN =` 앞에 주석을 넣는다:

```ts
// 2026-10-02 홈 재설계(스포트라이트) T12가 더한 15개 — 관측 배너(ObservationBanner·loadBannerData)·도착 격자(buildArrivalGrid·
// GRID_WEEKS·GRID_CELL·GRID_CELL_GAP·GRID_CELL_RADIUS·BANNER_MAX_LINES)·오늘의 관측 피드(TodayFeed·loadFeedItems·mergeFeed·
// noteFirstSentence·FEED_MAX — 상한은 src/spotlight/select DECK_MAX)·회고 인용(RevisitQuote)·배너 건수(countRecentEvents —
// kind를 거르지 않아 absorbed_duplicate가 섞이던 셈, 스펙 §1). 자리는 스포트라이트·서재 소식, 회고는 "내 기록" 카드 종류다.
// todaySeed·hashSeed·dayKey는 넣지 않는다 — 다른 모듈이 같은 일반 이름을 정당하게 쓸 수 있다(src/jobs/rate-window.ts dayKey).
```

② 58행 FORBIDDEN 정규식의 `|conceptMembers|localeCompare)\b` 부분을 아래로 바꾼다(나머지는 그대로):

```ts
|conceptMembers|localeCompare|ObservationBanner|loadBannerData|TodayFeed|loadFeedItems|mergeFeed|noteFirstSentence|RevisitQuote|buildArrivalGrid|countRecentEvents|FEED_MAX|BANNER_MAX_LINES|GRID_WEEKS|GRID_CELL|GRID_CELL_GAP|GRID_CELL_RADIUS)\b
```

③ `gone` 목록의 `// 2026-09-24 문서 은퇴 …` 주석(153행) 바로 앞에 넣는다:

```ts
      // 2026-10-02 홈 재설계(스포트라이트) T12 — 관측 배너·도착 격자·오늘의 관측 피드·회고 인용. 자리는 스포트라이트·서재 소식이,
      // 회고 인용은 "내 기록" 카드 종류(src/spotlight/collectors/mine.ts)가 대신한다.
      "src/app/home/observation-banner.tsx", "src/app/home/banner-data.ts", "src/app/home/arrival-grid.ts",
      "src/app/home/today-feed.tsx", "src/app/home/revisit-quote.tsx",
      "tests/home/observation-banner-render.test.tsx", "tests/home/banner-data.test.ts", "tests/home/arrival-grid.test.ts",
      "tests/home/today-feed.test.tsx",
```

- [ ] **Step 10: 실패 확인** — Run: `npx vitest run tests/home/home-scale.test.ts tests/jobs/retired-names.test.ts` · Expected: FAIL(`FEED_MAX`·`GRID_*`가 아직 표에 있다 · 옛 파일이 존재하고 그 코드에 은퇴 이름이 있다)

- [ ] **Step 11: 구현 — 옛 블록 삭제 · 표 정리 · countRecentEvents**

```bash
git rm src/app/home/observation-banner.tsx src/app/home/banner-data.ts src/app/home/today-feed.tsx \
  src/app/home/revisit-quote.tsx src/app/home/arrival-grid.ts \
  tests/home/observation-banner-render.test.tsx tests/home/banner-data.test.ts tests/home/today-feed.test.tsx \
  tests/home/arrival-grid.test.ts
```

`src/app/home/home-scale.ts`:
- 38~39행(`/** 피드 카드 상한 … */` + `export const FEED_MAX = 5;`)과 42~43행(`/** 배너 문장 줄 수 상한(Hick). */` + `export const BANNER_MAX_LINES = 3;`)을 지운다(`TRIAGE_INLINE_MAX`는 남긴다).
- 56~62행(`/** 활동 격자: 26주 × 7일 = 182셀. */`부터 `export const GRID_CELL_RADIUS = 2;`까지)을 지운다.
- 29행 주석을 바꾼다:

```ts
/** 별지도 띠 높이(H5) — 배경으로 후퇴한 1/3. 첫 고정점은 스포트라이트지 별밭이 아니다. */
```

`src/events/paper-events.ts`(Step 9 grep에서 다른 소비처가 없을 때만):
- `countRecentEvents` 함수와 그 위 주석(51~56행 — `/** 최근 이벤트 건수(감사 G-3 …) */`부터 함수 끝 `}`까지)을 지운다.
- 3행 import에서 이제 안 쓰는 `count`를 뺀다: `import { and, desc, gte, eq, sql } from "drizzle-orm";`(Task 5가 이 줄을 바꿨으면 `npx tsc --noEmit`·편집기가 말하는 미사용 이름만 뺀다).
- `tests/` 안에 `countRecentEvents`만 겨냥한 테스트 케이스가 있으면(Task 5가 더했을 수 있다) 그 `it` 하나를 지운다.
- `loadRecentEvents` 위 주석 한 줄을 바꾼다(소비처가 /status로 바뀌었다):

```ts
/** /status 변경 소식 목록용 최근 이벤트(기본 14일·8건). 홈은 2026-10-02부터 스포트라이트(src/spotlight)가 같은 표를 읽는다. */
```

남은 참조 확인:

```bash
git grep -n -E "observation-banner|banner-data|today-feed|revisit-quote|arrival-grid|ObservationBanner|TodayFeed|RevisitQuote|loadBannerData|loadFeedItems|FEED_MAX|GRID_WEEKS|GRID_CELL|BANNER_MAX_LINES" -- src scripts tests
```

기대: `tests/jobs/retired-names.test.ts`(목록·정규식)와 `tests/home/home-scale.test.ts`·`tests/home/home-structure.test.ts`(은퇴 확인 문자열), 그리고 src의 **주석 줄**(page.tsx·home-layout.tsx·globals.css 머리 주석의 역사 서술)만. 코드 줄이 나오면 그 자리를 고친다.

- [ ] **Step 12: 통과 확인** — Run: `npx vitest run tests/home/home-scale.test.ts tests/jobs/retired-names.test.ts tests/events/paper-events.test.ts tests/home/home-structure.test.ts` · Expected: PASS

- [ ] **Step 13: 타입 확인 · 홈 테스트 묶음** — Run: `npx tsc --noEmit` · Expected: 오류 0. 이어서 차례로(동시에 두 vitest 금지):
  - `npx vitest run tests/home/home-layout-render.test.tsx tests/home/home-status-line-render.test.tsx tests/home/home-css-scale.test.ts tests/home/home-data.test.ts tests/home/home-structure.test.ts`
  - `npx vitest run tests/home/spotlight-card-render.test.tsx tests/home/spotlight-list-render.test.tsx tests/home/spotlight-stage-render.test.tsx tests/home/triage-chip-render.test.tsx tests/home/reading-queue-render.test.tsx`
  - `npx vitest run tests/home/api-call.test.ts tests/inbox/journey-queue-render.test.tsx tests/journey/queue.test.ts tests/ops/status-data.test.ts`
  · Expected: PASS(전량 실행·1440×900 실측은 코디네이터)

- [ ] **Step 14: 커밋**

```bash
git add src/app/page.tsx src/app/home/home-layout.tsx src/app/home/status-line.tsx src/app/home/home-data.ts \
  src/app/home/home-scale.ts src/app/globals.css src/journey/queue.ts src/events/paper-events.ts \
  tests/home/home-layout-render.test.tsx tests/home/home-status-line-render.test.tsx tests/home/home-data.test.ts \
  tests/home/home-scale.test.ts tests/home/home-css-scale.test.ts tests/home/home-structure.test.ts \
  tests/jobs/retired-names.test.ts
# (Step 11에서 countRecentEvents 전용 테스트 케이스를 지웠다면 그 파일 경로도 add에 더한다. git rm한 9개는 이미 스테이지됐다.)
cat > .git/COMMIT_MSG_T12 <<'EOF'
feat(home): 시안 D 조립 — 스포트라이트·서재 소식 왼쪽, 읽기·판단 대기 오른쪽

스펙 2026-10-02 §5 배치. 맨 위 전폭 = 경보 줄 → 상태 한 줄("대기열 N" 합계는
판단 대기 블록이 이름으로 대신), 왼쪽 = 스포트라이트 + 서재 소식 한 덩어리, 오른쪽 =
읽기 → 판단 대기 → 정리 칩 → 업로드. 단일 열은 읽기 → 판단 대기 → 정리 →
스포트라이트 → 업로드. 덱 0장이면 스포트라이트 자리를 그리지 않고 읽기가 왼쪽으로.

§1 중복 읽기 정리: 논문 전량은 loadHomeData 한 번(상태 줄 수치·제목 맵 포함),
loadJourneyQueue는 요청 단위 cache()로 home-data·loadOpsQueueCounts가 한 번을 나눈다.

관측 배너·도착 격자·오늘의 관측 피드·회고 인용과 그 테스트를 지우고 은퇴 이름
트립와이어에 등록(FEED_MAX·BANNER_MAX_LINES·GRID_*·countRecentEvents 포함).

Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>
EOF
git commit -F .git/COMMIT_MSG_T12
```

---

---

## 부록: 초안자 메모(참고 — 판정은 위 「코디네이터 판정」)

### Task 1~3
**인터페이스 불일치·추가(코디네이터 판정 필요)**

1. **`score.ts`를 Task 1이 일부 만든다.** 골격의 `store.bumpPref`는 새 배수(0.25~2.0 clamp)를 돌려줘야 하고, 그 범위·곱 상수는 `score.ts`(`PREF_RANGE`·`PREF_LESS`·`PREF_MORE`·`nextPref`)에 있다. 그런데 `score.ts`는 Task 2 산출물이다. 그래서 Task 1 Files에 `score.ts`(조절 부분만)를 더했고, Task 2 Step 3이 그 넷을 글자 그대로 품은 전문으로 바꾼다. 대안은 Task 1·2 순서를 바꾸거나 bumpPref에 숫자를 다시 적는 것인데, 앞의 것은 store 테스트를 미루고 뒤의 것은 "상수 한 벌" 규율을 깬다.
2. **`visitKey`의 정의 위치.** 골격은 `store.ts`가 `visitKey`를 낸다고 했다. 그러나 순수 `score.ts`의 `noveltyFactor`도 같은 키가 필요하고, `store.ts`를 import하면 DB 모듈(drizzle·schema)이 순수 모듈로 딸려 온다. 그래서 `kinds.ts`(import 0)에 정의하고 `store.ts`가 `export { visitKey }`로 재수출한다. 골격의 이름·시그니처·import 경로(`@/spotlight/store`)는 그대로 쓸 수 있다. `kinds.ts`에 export가 하나 늘어난다.
3. **`SubjectKind`에 `benchmark`가 없다 — Task 10과 충돌한다.** 골격 Task 10은 상세 페이지 6곳(논문·개념·태스크·저자·기관·**벤치마크**)에 방문 비콘을 단다. 그런데 `bumpVisit(db, kind: SubjectKind, …)`이고 `SUBJECT_KINDS`에는 `benchmark`가 없다(대신 방문할 수 없는 `external`이 있다). 본문은 골격대로 `entity_visits.entity_kind`의 enum을 `SUBJECT_KINDS`로 두었다. 제안: `SUBJECT_KINDS`에 `"benchmark"`를 더한다(text enum이라 DDL 없음 — 카드 대상으로도 무해하다). 또는 방문 전용 `VISIT_KINDS`를 따로 둔다. 어느 쪽이든 Task 1의 kinds 테스트(`SUBJECT_KINDS` 리터럴 핀)를 함께 고쳐야 한다.
4. **크기 식과 상수(코디네이터 지시대로 확정).** `magnitude = clamp(1 + MAGNITUDE_LOG_SLOPE·log₂((raw+1)/(median+1)), 0.6, 1.6)`, `MAGNITUDE_LOG_SLOPE = 0.5`이고, 그 종류가 1장뿐이면 1.0이다. 스펙은 "중앙값 대비 로그 척도"만 정했다. ⚠ 원값이 **비율**인 종류(`definition_change` ratio 0~1, `citation_surge` 증가분÷이전 ≈ 0.01~0.1)에서는 `+1` 평활 때문에 크기가 거의 1.0에 몰린다. 예: 0.014 대 0.03 → log₂(1.014/1.03) ≈ −0.02. 그대로 두면 이 두 종류의 크기 요인은 사실상 무력하다. 제안: 수집기(Task 4·5)가 비율을 **백분율 점**(×100)으로 넘긴다. 또는 이 두 종류만 평활 없이 비교한다. Task 4·5 초안자·코디네이터의 판정이 필요하다.
5. **이름 붙인 상수 추가.** 스펙 거리 식의 계수 넷(`DISTANCE_W_ANCHOR 0.4`·`DISTANCE_W_VISIT 0.1`·`DISTANCE_W_FLAGGED 0.2`·`DISTANCE_W_HIGHLIGHT 0.1`)을 `score.ts`에 두었다(Global Constraints "수치는 이름 붙은 상수로만"). `text.ts`에는 `QUOTE_MAX_CHARS 60`·`REASON_TITLE_MAX_CHARS 40`을 두었다. 문장 길이 상수라 kinds·score·select의 "스포트라이트 수치" 목록 밖이라고 판단했다. 그 셋으로 옮기라면 select.ts가 적당하다.

**스펙의 모호한 곳과 고른 해석**

6. **`why_note` "7일(담은 날 기준, 안 열었으면 감쇠 없음)" · `highlight` "7일 주기로 회복".** `freshness(kind, occurredAt, now)`는 갈래 반감기(mine 7)만 안다. 한편 why_note의 원천 조건이 "아직 안 연 논문"이라, 문언대로라면 why_note는 늘 감쇠가 없어 반감기가 무의미해진다. 본문은 갈래 반감기를 그대로 적용했다. why_note의 감쇠 기준점과 highlight의 주기 회복은 **수집기(Task 6)가 `occurredAt`을 어떻게 잡느냐**로 표현하는 것으로 남긴다(예: highlight는 마지막 7일 주기 시작 시각). 다르게 원하면 `freshness`에 종류별 예외를 두어야 하는데, 그러면 골격 시그니처는 그대로여도 kinds 표에 칸이 는다.
7. **덱 갈래 상한 = `floor(max/2)`**("절반 초과 금지" → 8장이면 4장까지 허용). 실제 후보가 적어 덱이 8장 미만이어도 상한은 `max` 기준이다. 제약 풀기는 장마다 다시 판정하고 누적으로 푼다(갈래 → 종류). "같은 대상"은 풀지 않는다(코디네이터 지시).
8. **"같은 대상"의 정체.** subjectId가 있으면 `${subjectKind}:${subjectId}`, 없으면(external) 카드 `key`다. 같은 서재 밖 논문을 두 종류가 가리키는 일은 1차 16종에 없다(external은 gap뿐).
9. **발견 갈래 14일 원복**의 기준은 `last_seen_at`과 `clicked_at` 중 늦은 쪽이다. 원복하면 클릭 할인(×0.2)까지 1.0으로 돌아간다. 스펙의 "원복"을 "본 횟수 요인 전체"로 읽었다.
10. **안 가본 곳**: 서재 밖 대상(gap)은 방문할 수 없으므로 늘 ×1.15다. 발견 갈래 안에서 gap이 상대적으로 조금 밀린다.
11. **upsert의 inserted/updated 계산**은 같은 트랜잭션 안의 사전 select(키 존재)로 한다(`xmax` 트릭 대신 — PGlite·PG 공통으로 명료하다). 같은 키가 한 입력에 두 번이면 뒤의 것이 이긴다(PG의 "cannot affect row a second time" 방지).
12. **store 방어**: 형식이 틀린 uuid는 `getCard` null · `markClicked`/`setCardStatus` false · `markSeen` 무시 · `bumpVisit` 무시로 처리한다. 라우트(Task 8·10)의 400/404 판정은 여전히 라우트 몫이다. `listCards`·`getCard`·`loadPrefs`는 은퇴한 종류의 옛 행을 `isKindId`로 거른다(text enum이라 DDL 없이 남는다 — text.ts 조립표에 없다).
13. **`setCardStatus`는 `updated_at`을 건드리지 않는다**(골격 시그니처에 `now`가 없다). `updated_at`은 잡이 쓴 시각으로 남는다. expired 카드를 "active"로 복구하면 다음 회차가 다시 닫는다.
14. **`resetRecords`는 expired를 건드리지 않는다**(기록이 아니라 사실). 골격 문언 "dismissed → active"만 바꾼다.
15. **`base_score`는 스펙대로 `real`(float4)**이다. 0.36 같은 값은 왕복하면 끝자리가 달라질 수 있다(/spotlight의 요인 곱 표시는 jsonb `factors`의 double을 다시 곱하는 편이 정확하다 — Task 8 참고). 테스트는 이진 분수만 쓴다.

**Task 2 문장 견본 — 코디네이터가 정하지 않은 종류에서 내가 고른 문구**

16. 지시받은 다섯(citation_surge·concept_merge·gap·author_move·why_note) 외 11종은 아래처럼 정했다. 전부 text.test.ts에 못박았다.
    - concept_rename → "A → B" / "논문 N편에 연결"(프로토타입 그대로)
    - concept_new → "논문 N편에 연결" / "<첫 논문>에서 처음 나옴"(없으면 "적재 뒤에 새로 생김")
    - definition_change → "정의 42% 바뀜" / "정의 절을 새로 씀"
    - author_corrected → "서재 N편 다시 연결" / "저자 신원을 바로잡음"
    - institution_change → detail 그대로 / "논문 N편에 연결"
    - citation_milestone → "피인용 50,000 돌파" / "지금 50,213회"
    - venue_rank → line 그대로 / "외부 기록 갱신"
    - author_profile → "h-index +2 · 새 논문 3편 · 대표작 진입 1편"(0·null 생략, 다 없으면 "프로필 갱신") / "서재 N편"
    - unopened_hub → "아직 안 열어 봄" / "서재 N편이 인용 · 피인용 M"
    - anchor_bridge → "A 46% · B 41%" / "개념(논문)이 두 앵커에 걸침"
    - highlight → 따옴표 인용 / "내가 밑줄 친 문장"
    - citation_surge의 서재 인용 0편 근거는 "바깥 인용이 급증"이다. 하락 증감은 `toLocaleString` 그대로 "-12"(ASCII 하이픈 — 화면 다른 곳의 `signed` 관례, `src/ingest/author-snapshot.ts:85`).
17. **종류 낱말(KIND_META.label).** 스펙 §3 표 이름 중 머리말(11px)에 긴 둘은 기존 화면 용어로 줄였다: gap = "수집 후보"(⌘K·/status의 /gaps 용어), unopened_hub = "아직 안 연 논문"(프로토타입). anchor_bridge = "두 앵커에 걸침", why_note = "왜 보나 메모"로 다듬었다. Task 8의 `terms.ts` 작업과 겹치면 그쪽 판정을 따른다.
18. `text.ts`는 `fmtDate`(`@/app/format-time` — 순수, 로컬 시각 "MM-DD")를 import한다. "09-19에 담으며 적음"의 날짜는 서버 로컬(KST)이다. 견본 시각은 UTC·KST에서 날짜가 같은 값을 골랐다.

**확인한 사실**
- `tests/db/`에 전체 표 목록을 단언하는 테스트는 없다(갱신 단계 없음).
- `createTestDb`는 `drizzle/*.sql`을 정렬 적용하므로 0059 생성만으로 store 테스트가 새 표를 본다.
- drizzle-orm 0.45의 빈 배열 `inArray`/`notInArray` 동작을 확인했다.

**확인 못 한 것**
- 초안 코드를 실행하지 않았다(공통 지침 — 테스트 실행 금지). 특히 확인하지 못한 둘:
  - `onConflictDoUpdate`의 `set`에서 `case when ${spotlightCards.status} = 'dismissed' …`가 `"spotlight_cards"."status"`로 렌더되어 기존 행을 가리키는지. heartbeat의 `greatest(${daemonHeartbeat.tickAt}, excluded.tick_at)` 전례로 같다고 판단했다.
  - `npm run db:generate` 출력의 정확한 문자열(표 순서·제약 이름). Step 8에 "모양"으로만 적고 멈춤 조건을 붙였다.

### Task 4~7
**인터페이스·골격과 다르게 고른 것(코디네이터 판정 요청)**

1. **잡 모드 = `batch`(periodic 아님).** 스케줄러가 periodic 잡을 `lastOkAt + intervalDays(정수 일)`로만 통과시켜(`scheduler.ts:105-129`), 스펙 §2 "큐레이션·수확이 끝나면 다음 판정(≤30초)에 돈다"·코디네이터의 hasWork 규칙(24시간·새 행)이 periodic에서는 뜻을 잃는다. batch + runRound 조합은 데몬(디스패치는 러너 형상)·화면(`view.ts` 회차 행 unit_count)·백오프(`isRoundJob`)가 이미 받는다. 대가: `tests/jobs/registry.test.ts` ②"runRound ⇔ periodic"에 spotlight 예외, ⑤ cheap 목록에 spotlight(유일한 회차 잡), 요약 머리가 `"회차 1 · …"`. 기본 perHour 12(5분에 한 번 상한)는 내가 정한 값이다 — 스펙에 없다.
2. **hasWork 기준 = 마지막 성공 회차의 `started_at`**(코디네이터 지시는 `finished_at`). 회차가 원천을 읽는 동안 들어온 행을 끝 기준이면 영영 놓친다(다음 새 행·24시간까지). 데몬의 `lastOkAt`도 시작 시각이다. 셈은 `max(created_at)` 대신 표마다 `gt … limit 1` 존재 질의(같은 답, 더 쌈).
3. **수집기 단위 = 종류(또는 같은 질의를 쓰는 종류 묶음)**, 갈래당 하나가 아니다. 실패 격리를 갈래 단위로 하면 질의 하나의 고장이 갈래 6종을 지운다. `COLLECTORS`의 "library · world · discovery · mine 순"은 펼치기 순서로 지키고 테스트(`collectors-mine.test.ts` 전수)가 핀한다. 이름 13개: concept_ledger·concept_new·definition_change·author_corrected·institution_change·paper_events·author_profile·gap·unopened_hub·author_move·anchor_bridge·why_note·highlight.
4. **institution_change의 일괄 적재 규칙**: 스펙 표에 조건이 없어 "승격 시각 ≤ 원문 표기 유입(`institution_aliases.created_at`) + 24시간이면 처음 채움"으로 정했다. 결과적으로 LLM 승격 카드는 **늦게 처리된 표기**(백로그·재시도)만 나온다 — 드물다. 재지정(`reassign`)은 사용자만 쓰므로(LLM 생산자 0) 늘 filters가 뺀다. 즉 이 종류는 사실상 거의 안 뜬다. 대안: "새 기관이 생긴 승격(evidence.decision.action='new')만, 시간 문턱 없이" — 판정 바람.
5. **definition_change는 개념·태스크만**(`SubjectKind`에 benchmark 없음 · 저자/기관의 definition 절은 V 검증기 프로필 글). `user_edit` 행도 읽어 그날 사람이 고쳤으면 그날 카드가 actor "user"로 실려 빠진다("수집기는 싣고 filters가 뺀다" 구조 — 코디네이터는 "update만"이라 했다. create는 확실히 뺀다).
6. **내 기록 갈래의 시각과 감쇠 — T2와 맞춰야 한다.** why_note `occurredAt` = 담은 날(`papers.created_at`), highlight = 하이라이트 시각이고 수집기는 되돌아볼 창을 걸지 않는다. 스펙 "안 열었으면 감쇠 없음"(조건이 "안 연 논문"뿐이라 사실상 감쇠 없음)·"7일 주기로 회복"은 **T2 `freshness`/`isExpired`/`seenFactor`가 이 두 종류를 특별 취급해야** 성립한다. 그러지 않으면 run.ts의 `isExpired` 필터가 담은 지 약 39일(7×5.64) 지난 메모·하이라이트를 지운다. (대안: 수집기가 `occurredAt = now`로 내 감쇠를 피하는 방법 — 그러면 카드 머리말 시각이 "방금"이 되어 거짓말한다. 그래서 고르지 않았다.)
7. **확인 가치(verify)**: 개념 병합·개명 evidence에는 유사도·확신이 **기록돼 있지 않다**(merge `{paperIds, sectionKeys, aliasesAdded}` · rename `{}`) → 1.0 고정. 큐레이터가 이웃 쌍 유사도(`candidates.ts`)를 evidence에 함께 남기게 하면 이 요인이 산다(이월 후보). 저자 교정은 `overlap {k,n,undecidable}`로(판정 불가·k=0 → 1.2, k/n<0.5 → 1.1), 기관 승격은 `evidence.demoted`가 비어 있지 않으면 1.1 — 둘 다 내가 정한 등급이다.
8. **키 규칙의 예외**: concept_new = `concept_new:<methodId>`(이력 행이 없다) · author_profile = `author_profile:<authorId>:<비교 기준 fetchedAt>`(원장 행이 없다 — 기준이 같은 동안 같은 카드) · author_move·anchor_bridge는 `kind:대상id` 뒤에 사실 판별자(전·후 기관, 앵커 쌍)를 붙였다(같은 사실 → 같은 키는 지키고, 사실이 바뀌면 새 카드). gap = `gap:<s2Id>` 또는 `gap:arxiv:<arxivId>` — `citationGaps`의 묶음 키를 그대로 썼고(두 id가 다 없는 행은 그 함수가 이미 버린다) "정규화 제목"은 쓰지 않았다.
9. **스펙에 수가 없는 문턱**(전부 이름 붙은 상수, 수집기 파일 안): `DISCOVERY_TOP 10`(발견 종류별 상한) · `GAP_MIN_CITERS 2` · `UNOPENED_HUB_MIN_CITED 2` · `ANCHOR_BRIDGE_MIN_PAPERS 4` · 논문 다리의 정의(1·2순위 유사도를 sA/(sA+sB) 비중으로 바꿔 0.15를 적용, 2순위도 소속 문턱 0.2 이상). Global Constraints의 "수치는 kinds·score·select에만"은 점수 수치 목록이라 해석했다 — 수집 조건까지 그쪽으로 옮기라면 판정 바람.

**확인한 사실·남은 질문**

10. `href`는 `?from=` 없이 저장한다(카드는 홈·/spotlight 두 곳에서 열린다). T8·T11이 그릴 때 `withFrom(href, …)`으로 감싸야 상세 페이지의 복귀가 산다.
11. 목적지 경로를 `ENTITY_PAGE_HREF`에서 import하지 않고 ctx `hrefOf`에 같은 문법으로 다시 적었다 — `entity-kind-ui.ts`가 `lens-markdown`(React)을 끌고 와 데몬에 화면 모듈이 실리기 때문. 경로 문법 두 벌이 싫으면 `ENTITY_PAGE_HREF`를 순수 모듈로 분리하는 별도 작업이 필요하다.
12. citation_milestone 방출에 나이 게이트(7일)를 걸지 않았다(첫 관측은 prev null로 이미 빠진다). 제목 문구 `"<제목> — 피인용 100,000 돌파 (9,000→120,000)"`는 기존 급증 문구(`toLocaleString()`)를 따랐다 — 화면은 카드 재료(threshold·to)를 쓰고 이 완성문은 기존 피드·/status만 읽는다.
13. 서재 내부 피인용(`internalCitationCounts`)은 next-read와 같은 정의라 **citations 상태 무관 전 행**(rejected·pending 포함)을 센다. 스포트라이트에서 사람이 거절한 인용 쌍까지 세는 것이 맞는지는 기존 정의의 문제라 그대로 뒀다.
14. hasWork 원천 표 다섯 밖(하이라이트·why_note·방문·인용·참고문헌·저자 스냅숏)의 변화는 24시간 경과가 덮는다. author_profile(authors 잡 수확)·gap/unopened_hub(s2 수확)의 반영이 최대 하루 늦는다 — 필요하면 `papers.s2_fetched_at`·`authors.author_fetched_at`을 존재 질의에 더하면 된다.
15. T1 `upsertCards`의 `updated` 셈을 "이미 있던 키를 다시 쓴 수"로 가정했다(run.test 재실행 기대 `updated: 2`). `expireMissing`이 kinds 밖·dismissed를 건드리지 않는다는 골격 계약에 기댄다.
16. T2 `isExpired(kind, occurredAt, now)`가 발견 갈래(반감기 null)에서 false라는 것에 기댄다. ctx의 `lookbackStart`는 T2의 `EXPIRE_FRESHNESS`를 import한다(ctx → score 의존 — score는 순수라 순환 없음).
17. author_profile은 `profile_snapshot_at_refresh`가 있어야 한다 — 한 번도 LLM 갱신(V 저자 검증기 refresh)을 받지 않은 저자, 교정 직후(둘 다 null로 초기화) 저자는 카드가 없다. 스펙 "firstTime이 아니고"를 그대로 따른 결과다.
18. 병합 카드의 크기 = `evidence.paperIds.length`(이관 수) — to가 이미 그 논문들을 갖고 있었으면 0이 된다(`collectMergeEvidence`는 to에 이미 있는 링크를 이관으로 세지 않는다). magnitudeFactor(T2)가 0을 받는 경계를 처리해야 한다.
19. 마이그레이션: 이 묶음은 DDL이 없다(`paper_events.kind`·`job_policy.job_id`·`job_runs.job` 전부 text enum). `npm run db:generate`가 빈 마이그레이션을 내지 않는지만 코디네이터가 확인하면 된다.

### Task 8~10
**골격 밖에 더한 것(이름·형은 골격 Interfaces를 바꾸지 않았다 — 추가만):**
1. **`src/app/api/spotlight/shared.ts`(T8)** — 골격 File Structure에 없다. Next route.ts는 허용된 export(GET·POST·dynamic …)만 가질 수 있어 검증기를 같은 파일에 export할 수 없다(`src/app/api/jobs/shared.ts`·`logic.ts` 관례). 라우트 5개가 같은 검증·404 본문을 쓰므로 한 파일로 모았다.
2. **"종류별 조절 되돌리기" 경로(T8)** — 스펙 §7 API 목록(5개)에 `clearPref`를 부르는 라우트가 없다. 새 라우트를 늘리지 않고 `POST /api/spotlight/reset`이 `{ kind }`를 받으면 그 종류만 `clearPref`, `{}`면 `resetRecords`로 했다. 코디네이터가 별도 라우트를 원하면 `reset`의 `kind` 갈래만 옮기면 된다.
3. **`fmtRecent`(T8, `src/app/format-time.ts`)** — 스펙 §5 요소 5·11의 "7일 이내 상대, 넘으면 날짜, title에 절대"를 한 벌로 뒀다. **Task 11과 겹침**: 홈 카드 머리말·목록 행이 이 함수를 써야 한다(다시 정의하지 않게 Task 11 본문에 알려 주기 바람).
4. **`LIST_ROW_H = 48`·`LIST_TIME_W = 56`(T8, `home-scale.ts`)** — 지시대로 이 태스크가 먼저 넣고 `tests/home/home-scale.test.ts`에 핀을 더했다. **Task 11과 겹침**: Task 11은 이 둘을 다시 추가하지 않는다(나머지 `SPOTLIGHT_H`·`PENDING_ROW_H`·`CTRL`·`DECK_MAX`·`ALERT_H`만). 스펙의 `DECK_MAX 8` 홈 상수는 `select.ts DECK_MAX`와 이름이 같다 — Task 11 초안자가 재수출·중복을 정리해야 한다.
5. **`TERM.spotlight`·`TERM.pending`(T8)** — 키 이름은 내가 골랐다(en "Spotlight"/ko "서재 소식", en "Pending"/ko "판단 대기"). Task 11·12가 목록 제목 `tKo("spotlight")`, 판단 대기 제목 `tKo("pending")`을 써야 한다. "Spotlight(서재 소식)"이 `/spotlight` h1이 된다 — 회전 카드("스포트라이트")와 목록("서재 소식")을 한 화면 이름으로 묶은 해석이다.
6. **`MISSING_NAME` export(T8, `src/anchors/load.ts`)** — 대상 없는 앵커 행의 이름을 범례와 같은 말로 쓰려고 export만 붙였다. `loadPaperAnchors`(embeddings 전량)는 부르지 않는다.
7. **`src/app/no-log.ts`(T10)** — `po:nolog` 판정을 한 벌로. **Task 11의 노출·클릭 기록도 이것을 import해야 한다**(키 문자열 두 벌 방지).
8. **`VISIT_MIN_VISIBLE_MS = 2000`(T10, `visit-beacon.tsx`)** — Global Constraints는 "노출 = 2초 이상"을 `kinds/score/select`의 이름 붙은 상수로만 두라고 하지만 골격 select.ts Interfaces에 그 상수가 없다. 방문 비콘에 지역 상수로 두었다. 제안: Task 3에 `export const SEEN_MIN_MS = 2000`을 넣고 비콘·Task 11 노출 기록이 그것을 import(그러면 `visit-beacon.tsx` 허용 import에 `@/spotlight/select`를 더한다 — 순수 모듈이라 클라 규율 위반 아님).
9. **`FAILING_STATUSES` 이사(T9)** — `src/app/status/jobs/labels.ts`의 비공개 상수를 `src/jobs/status-vocab.ts`(순수, 클라가 읽는 파일)로 옮겨 /status/jobs 띠와 홈 경보가 같은 어휘를 쓴다. T9 Files에 `status-vocab.ts`·`labels.ts` 수정을 더했다.
10. **`ALERT_LABEL`(T9)** — 골격 `pickAlert`는 "같은 등급은 §6 표 순서"인데 입력에 순서 정보가 없어 등급 낱말로 순위를 매긴다. 낱말 상수를 export했다(Task 11 alert-row 테스트가 쓸 수 있다).

**골격 파일명과 다르게 쓴 것:**
- `tests/home/spotlight-page-structure.test.ts` → **`.tsx`**: 표 렌더를 JSX로 검사한다(`concept-proposals-structure.test.tsx`와 같은 이유).

**스펙 해석:**
- 상세 페이지 6곳 중 **벤치마크는 제외**(5곳). `SubjectKind`에 benchmark가 없어 `bumpVisit`의 종류로 쓸 수 없고 어떤 카드도 벤치마크를 대상으로 하지 않는다. 구조 테스트가 "벤치마크에는 없다"를 핀으로 박는다. 스펙 §7 문구("…·벤치마크")와 어긋나므로 코디네이터 판정이 필요하다(스펙 §9 2차 종류 "벤치마크 순위"가 들어오면 SubjectKind와 함께 추가).
- `POST seen`의 없는 카드는 **404가 아니라 세지 않음**(`{ updated }`). 덱을 받은 뒤 잡이 카드를 만료하는 것은 정상 경합이고, 묶음의 한 장 때문에 나머지 노출을 잃지 않게 했다. click·feedback은 지시대로 404다.
- `feedback restore`는 dismissed 카드만 active로 되살린다. expired 카드는 바꾸지 않고 현재 상태를 돌려준다(잡이 닫은 일이 덱에 다시 서지 않게).
- `reset`은 본문 `null`(본문 없음)을 400으로 받는다 — 기록을 지우는 요청이라 모양이 맞을 때만. 화면은 확인 뒤 `{}`를 보낸다.
- `/spotlight` 정렬은 **덱 기준 최종 점수(`score`, 본 횟수 할인 포함)** 내림차순이다. 펼친 내역에 목록 점수(`feedScore`)와 노출 횟수를 함께 적어 두 순위의 차이를 설명한다.
- 경보 "실패 중"은 잡마다 한 건으로 세고(외 N건에 포함) JOB_ORDER 순으로 선다. 데몬 재시작이 좌초 행을 aborted로 닫으므로 끊긴 잡은 다음 회차까지 "실패 중"이다 — /status/jobs 띠의 `failingJobsView`와 같은 판정(어휘 공유의 결과)이다.
- 데몬 정지인데 맥박 기록이 없으면 `"데몬이 멈춰 있습니다"`만(시각을 지어내지 않는다). 성공 기록이 없는 실패 잡은 `"· 성공 기록 없음"`. 한도 정지는 오늘이면 `HH:mm`, 아니면 `MM-DD HH:mm`. 정지 시각이 추정(+1h)인지(`pauseEstimated`)는 경보에 싣지 않았다(스펙 문구 예에 없음 — 질의 하나를 아낀다).

**확인하지 못한 것(앞 태스크 산출물 — 골격 시그니처를 믿었다):**
- `markSeen`의 반환이 "실제로 갱신한 행 수"이고 없는 id는 무시한다는 것, `markClicked`가 없는 카드면 `false`, `resetRecords`가 `last_seen_at`도 null로 만든다는 것(Task 1 store 테스트와 맞물려야 한다).
- `KIND_META.concept_merge.label` 등 낱말은 Task 1이 정한다 — 내 테스트는 낱말을 `KIND_META`에서 읽고, 렌더 테스트 픽스처의 "인용 급증"·"개념 병합"·"빈틈"은 화면형에 직접 넣은 값이라 Task 1 값과 무관하다.
- `scoreLive`가 조절 없는 종류의 `live.pref`를 정확히 1로 둔다는 것, 발견 갈래 방문 0의 `novelty`가 1.15라 load 테스트의 "병합이 최고점"이 성립한다는 것(병합 1.0 vs 빈틈 0.6×1.15=0.69 · 인용 급증 0.9).
- `/spotlight` 페이지는 `loadScoredCards`(내부에서 방문을 읽음)와 `loadVisits`를 따로 불러 `entity_visits`를 한 요청에 두 번 읽는다(대상 수 이하의 작은 표). 골격 Interfaces를 지키느라 그대로 뒀다 — 줄이려면 `load.ts`에 `{ scored, visits }`를 함께 돌려주는 export가 하나 더 필요하다.
- `countDistinct`가 drizzle 0.45 pg에서 `number`로 매핑되는지(Task 9 Step 5에 대비를 적었다), `selectDistinctOn`은 저장소에서 처음 쓴다(`node_modules/drizzle-orm/pg-core/db.d.ts`에 선언 확인).

### Task 11~12
**인터페이스·계약 — 다른 태스크와 맞춰야 하는 것(코디네이터 판정 요청)**

1. **HomeLayout 슬롯 `list` 없음.** 스펙 §7은 슬롯을 `alert·status·spotlight·list·read·pending·triage·upload` 여덟로 적었지만, 골격의 `SpotlightStage({ deck, feed })`가 "지금 카드 id를 목록에 전달"하려면 카드와 목록이 한 클라 상태를 봐야 한다. 그래서 무대가 둘을 함께 그리고 슬롯은 `spotlight` 하나(목록 포함), 모두 일곱 개다. 슬롯을 나누려면 React context가 필요한데, 스펙에 없는 장치라 넣지 않았다.
2. **`GET /api/spotlight/deck`의 응답 형태를 `{ deck: CardView[] }`로 가정했다.** Task 8 초안과 맞춰야 한다. 무대는 `r.data.deck`이 배열이 아니면 그 응답을 버리고 지금 덱을 다시 돈다. 형태가 어긋나도 깨지지는 않지만 덱이 영영 안 바뀐다.
3. **클릭 기록에 `navigator.sendBeacon`을 쓴다.** 본문은 `Blob([JSON], { type: "application/json" })`이고, 없으면 `apiCall`로 보낸다. Task 8의 click 라우트가 `await req.json()`으로 읽으면 둘 다 통한다. sendBeacon은 fetch가 아니어서 Global Constraints "클라 fetch는 apiCall만"과 api-call 스캔 테스트를 어기지 않는다. 다만 규약의 정신에 비춰 판정이 필요하면 apiCall 한 벌로 바꿔도 된다. 그 경우 바깥 주소로 전체 페이지 이동이 일어날 때 기록을 잃을 수 있다.
4. **`/spotlight#<card id>`**: Task 8 `/spotlight` 페이지의 카드 행에 `id={card.id}`가 있어야 메뉴 "왜 이 카드인가"가 그 행으로 간다.
5. **`CardView.href`는 `?from` 없는 원래 경로라고 가정했다.** 홈에서는 `cardHref`가 `withFrom(…, "/")`을 붙인다. Task 8의 `toCardViews`가 이미 from을 붙이면 from이 두 번 붙는다.
6. **`CardView.anchor === null`**: 막대는 `RESIDUAL_HUE`로 칠하고, 메타 줄은 앵커 점과 이름 없이 근거 조각만 보인다. Task 8이 잔여를 `{ name: "잔여", hue: RESIDUAL_HUE }`로 내려주면 "잔여 · 근거"로 보인다. 어느 쪽이든 동작은 하지만 의도는 맞춰 둘 필요가 있다.
7. **terms 키를 쓰지 않았다.** Task 8이 `terms.ts`에 "서재 소식"·"판단 대기"를 더한다는데 키 이름을 몰라서, 홈 부품은 `LIST_TITLE`·`PENDING_TITLE` 리터럴 상수로 적었다. 키가 정해지면 `tKo(키)`로 바꾸는 한 줄 수정이다.
8. **`po:nolog` 판정을 `spotlight-rotation.ts`에 두었다.** `NOLOG_KEY`·`isNoLog`는 순수 함수다. Task 10의 `VisitBeacon`이 이것을 import하면 판정이 한 벌로 끝난다(골격에는 없는 공유). 따로 정의하면 두 벌이 생긴다.
9. **`SpotlightList` props를 넓혔다.** 골격의 `{ feed; currentId }`에 선택 prop `now?`·`onOpen?`을 더했다. 상대 시각의 하이드레이션 불일치와 클릭 기록 때문이다. 기존 이름과 형은 바꾸지 않았다.

**스펙에서 고르거나 더 지운 것**

10. **삭제 범위가 스펙의 4파일보다 넓다.** 회고 인용을 내리면 `home-data.ts`의 `highlights` 필드·`HomeHighlight`·`todaySeed`·`hashSeed`의 소비처가 0이 된다. 이어서 `arrival-grid.ts`(`dayKey`·`buildArrivalGrid`)도 소비처가 0이라 테스트와 함께 지웠다. `countRecentEvents`는 소비처가 0일 때만 지우는 조건부 단계다(Task 5·7이 새로 쓰면 남긴다). 은퇴 정규식에는 일반 이름 `todaySeed`·`hashSeed`·`dayKey`를 넣지 않았다.
11. **`loadJourneyQueue`를 `cache()`로 감쌌다.** `src/journey/queue.ts`는 골격 Task 12의 Files에 없지만, §1의 "loadJourneyQueue 2회"를 실제로 없애는 가장 작은 수정이 이것이다. 감사 G-3의 `loadOpsQueueCounts` 선례를 따랐다. 비-RSC 환경(데몬·vitest)에서 동작이 같다는 것은 `node_modules/react/cjs/react.development.js:917`의 통과 래퍼로 확인했다.
12. **`DECK_MAX`를 home-scale에 두지 않았다.** 스펙 §5는 home-scale에 넣으라고 하지만, 골격은 `src/spotlight/select.ts`에 둔다. 목록은 서버 순서와 상한을 그대로 믿고 다시 자르지 않는다. 클라가 select.ts를 import하지 않아도 된다.
13. **`/status` 진입로가 줄었다.** 상태 한 줄의 "대기열 N"은 /status로 가는 링크이기도 했다(audit A96). 지운 뒤 진입로는 ⌘K와 경보 줄(이상이 있을 때)뿐이다. 스펙 §5 요소 1의 결정이라 따랐다. ARCHITECTURE 반영은 코디네이터가 한다.
14. **⋯ 메뉴의 동작:** "덜 보기"는 다음 카드로 넘기고 자동 전환 상태는 그대로 둔다. "더 보기"는 그 자리에 머문다. "그만 보기"는 이번 방문의 덱과 목록에서 바로 뺀다. 조절에 대한 시각 확인 문구는 스펙에 없어 넣지 않았다. 메뉴는 `role="menu"`가 아니라 펼침 버튼(`aria-expanded`·`aria-controls`)이다. 화살표 키 탐색을 만들지 않아서 menu 역할은 거짓이 된다.
15. **재생 버튼과 키보드 포커스:** 키보드로 재생을 누르면 포커스 멈춤을 푼다(APG: 회전 제어를 눌렀으면 돈다). 마우스로 누르면 스펙대로 hover 동안은 멈춰 있다가 벗어나면 돈다.
16. **page.tsx의 실패 처리:** 스포트라이트·경보·판단 대기 로더가 실패하면 그 자리를 비우고 `console.warn` 한 줄을 남긴다. 0059 마이그레이션 적용 전이나 표가 비었을 때도 홈 전체가 죽지 않게 하려는 것이고, 기존 `loadOpsQueueCounts(...).catch(() => 0)`의 선례를 넓힌 것이다.

**실측이 필요한 것(코디네이터, 1440×900)**

17. **168px 상자에 다 들어가는지 확인해야 한다.** 카드 내용 간격을 `GAP.inner / 2`(4px)로 줄여서 계산했다. 패딩 16×2를 빼면 136px이고, 머리말 ≈18 + 2줄 대상 ≈44 + 변화 값 ≈28 + 조작 줄 28 + 간격 12 ≈ 130px이다. 간격을 8로 두면 넘친다. 프로토타입은 8이었는데, 제목이 한 줄이어서 들어갔을 가능성이 있다.
18. **진행 막대 불투명도 0.4**(`PROGRESS_ALPHA`)는 프로토타입 값을 상수로 옮긴 것이다. 스펙 표 밖이므로 실측 때 눈으로 판정해 주면 된다.
