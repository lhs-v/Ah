/**
 * 스포트라이트 세 표(spotlight_cards · spotlight_prefs · entity_visits)와 논문 탭 열람 계수기(paper_tab_visits — 0080, 방문 기록의 탭 단위 짝)의
 * **유일한 읽기·쓰기 입구**(스펙 §2) — 서버 전용(DB). "use client" 파일은 import하지 않는다. 다른 파일이 이 표들을 직접 select/update하면 아래
 * 불변식을 우회한다.
 *
 * 불변식:
 * ① 잡의 upsert(upsertCards)는 **노출 칸(seen_count·last_seen_at·clicked_at)을 건드리지 않는다**. 회차마다 카드를 다시 계산해
 *    덮어쓰므로 이 칸을 set에 넣으면 본 횟수 할인(score.ts seenFactor)이 매 회차 0으로 돌아간다.
 * ② 사용자가 "그만 보기"한 카드(dismissed)는 잡이 되살리지 않는다(upsert·expireMissing 둘 다). 되살리는 길은 사용자의 복구
 *    (setCardStatus "active")와 기록 초기화(resetRecords)뿐이다. 다만 숨김은 사실이 살아 있는 동안만 뜻이 있어, 회차에
 *    더 나오지 않고 저장된 시각이 만료 문턱을 넘긴 숨긴 사건은 잡이 expired로 닫는다(run.ts → expireCards) — 몇 달 지난
 *    숨긴 카드가 /spotlight에 쌓이고 초기화 때 지난 소식으로 되살아나지 않게. "이번 회차에 없음"만으로는 닫지 않는다:
 *    닫았다가 같은 키가 다시 나오면 ③이 active로 되살려 숨김이 풀린다.
 * ③ expired는 "이번 회차에 나오지 않았다"일 뿐이다. 같은 키가 다시 나오면 active로 되살린다(키 = 같은 일 — 노출 기록이 이어진다).
 * 형식이 틀린 id(uuid 아님)는 DB에 묻지 않는다 — uuid 캐스트가 던져 500이 된다(@/lib/uuid 도크). 라우트도 따로 거른다(400/404).
 */
import { and, asc, desc, eq, inArray, lt, notInArray, sql } from "drizzle-orm";
import { entityVisits, paperTabVisits, spotlightCards, spotlightPrefs } from "@/db/schema";
import type { Db } from "@/db/client";
import { isUuid } from "@/lib/uuid";
import type { PaperTab } from "@/papers/tabs";
import { KIND_IDS, isKindId, visitKey, type CardStatus, type KindId, type SubjectKind } from "./kinds";
import { nextPref, PREF_LESS, PREF_MORE, PREF_RANGE } from "./score";
import type { Card, ScoredDraft } from "./types";

// 방문 키는 순수 kinds.ts에 한 벌 — 소비자가 store에서 찾을 수 있게 같은 이름으로 내보낸다.
export { visitKey };

/**
 * upsert 한 문장에 싣는 카드 수. 카드 한 장에 값 14개 + 문장에 1개(갱신 시각)라 1,000장 = 값 14,001개다.
 * 드라이버(postgres.js)는 한 문장의 값이 65,534개 이상이면 막는다(Postgres 통신 규약의 값 개수 칸이 16비트) — 2026-11-27 카드가
 * 4,681장을 넘자 회차가 통째로 실패했다(마지막 성공 4,678장). 한도에 맞춘 4,680장이 아니라 넉넉히 둔다: 칸이 늘어도 깨지지 않게
 * (Knex batchInsert·SQLAlchemy insertmanyvalues의 기본 1,000행과 같다).
 */
export const UPSERT_CHUNK = 1000;

/**
 * 잡 회차의 카드 upsert(키 기준). 반환은 이번에 새로 생긴 행 수와 이미 있던 행 수다(잡 요약 counters).
 * 갱신하는 칸 = 재료·요인·시각(kind·family·subject·payload·href·anchor_key·occurred_at·factors·base_score·updated_at).
 * occurred_at은 재료(payload)가 같고 expired가 아니면 기존 값을 둔다(같은 일의 시각은 처음 것 — 아래 set 주석).
 * status는 dismissed면 그대로, 그 밖(active·expired)은 active(불변식 ②·③).
 * UPSERT_CHUNK장씩 나눠 넣되 한 트랜잭션이다 — 읽는 쪽(홈·/spotlight)은 다 끝난 상태만 보고, 한 문장이라도 실패하면 전부 되돌린다.
 */
export async function upsertCards(db: Db, drafts: ScoredDraft[], now: Date): Promise<{ inserted: number; updated: number }> {
  // 같은 키가 한 INSERT 안에 두 번 있으면 PG가 "ON CONFLICT DO UPDATE command cannot affect row a second time"으로 던진다.
  // filters.ts가 이미 거르지만 입구에서 한 번 더 — 뒤의 것이 이긴다. 키가 하나씩이라 나눈 문장끼리도 같은 행에 닿지 않는다.
  const byKey = new Map<string, ScoredDraft>();
  for (const d of drafts) byKey.set(d.key, d);
  const rows = [...byKey.values()];
  if (rows.length === 0) return { inserted: 0, updated: 0 };
  return db.transaction(async (tx): Promise<{ inserted: number; updated: number }> => {
    let updated = 0;
    for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
      const part = rows.slice(i, i + UPSERT_CHUNK);
      updated += await upsertChunk(tx, part, now);
    }
    return { inserted: rows.length - updated, updated };
  });
}

/** upsertCards의 한 문장(UPSERT_CHUNK장 이하) — 이미 있던 행 수를 돌려준다. */
async function upsertChunk(tx: Pick<Db, "select" | "insert">, rows: ScoredDraft[], now: Date): Promise<number> {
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
      // 재료가 같으면 일어난 시각은 **처음 것**이다(리뷰 I1). author_profile은 키가 비교 기준 시각으로 고정인데 수집기가 내는
      // occurredAt(최신 스냅숏 수집 시각)은 매주 앞으로 온다 — 그대로 덮으면 한 번의 변화가 신선도 1로 영영 새 소식이 된다.
      // 재료가 바뀌면 새 일이라 새 시각. expired였던 키가 다시 나오는 것도 "다시 일어난 일"이라 새 시각(아래 status와 같은 판단).
      // 발견 갈래(occurredAt = 회차 시각)도 이 규칙으로 "처음 계산된 시각"에 머문다 — 반감기가 없어 점수에는 영향이 없고,
      // 화면의 시각이 "이 사실이 처음 보인 때"가 되니 오히려 맞다. payload는 jsonb라 = 는 키 순서와 무관한 값 동등이다.
      occurredAt: sql`case when ${spotlightCards.status} <> 'expired' and ${spotlightCards.payload} = excluded.payload then ${spotlightCards.occurredAt} else excluded.occurred_at end`,
      factors: sql`excluded.factors`,
      baseScore: sql`excluded.base_score`,
      status: sql`case when ${spotlightCards.status} = 'dismissed' then 'dismissed' else 'active' end`,
      updatedAt: now,
    },
  });
  return existing.length;
}

/**
 * 이번 회차에 나오지 않은 카드를 닫는다 — kinds에 속한 active 중 keepKeys에 없는 것 → expired.
 * kinds는 "이번 회차에 실제로 돈 종류"다. 수집기가 실패한 종류는 부르는 쪽(run.ts)이 빼고 넘긴다. 그 종류의 카드가 실패
 * 한 번에 전부 사라지지 않게 하려는 것이다(curate 임베딩 격리와 같은 규율). expired·dismissed는 건드리지 않는다
 * (숨긴 카드를 닫는 것은 expireCards — 불변식 ②).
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

/**
 * 등록된 종류(KIND_IDS) 밖의 active 카드를 닫는다 — 은퇴한 종류의 옛 행(kind는 text enum이라 DDL 없이 남는다 — 10-07 2차에 뺀
 * bench_contrast 102장이 실례). expireMissing은 "이번 회차에 판정한 종류"만 닫으므로 아무 수집기도 선언하지 않는 종류는 영영 active로
 * 남는다(listCards가 isKindId로 거르니 보이진 않지만 표에 쌓이고 purgeExpired에도 닿지 않는다). 회차 끝에 한 번 부른다(run.ts).
 * 반환 = 닫은 행 수. dismissed는 건드리지 않는다 — 닫아도 되살아날 키가 없지만, 숨긴 기록은 사용자 것이라 잡이 지우지 않는다(불변식 ②).
 */
export async function expireUnknownKinds(db: Db, now: Date): Promise<number> {
  const rows = await db.update(spotlightCards).set({ status: "expired", updatedAt: now })
    .where(and(eq(spotlightCards.status, "active"), notInArray(spotlightCards.kind, [...KIND_IDS])))
    .returning({ id: spotlightCards.id });
  return rows.length;
}

/**
 * 오래 닫혀 있던 카드를 지운다 — status = expired ∧ updated_at < before. 반환 = 지운 행 수.
 * expired는 "이번 회차에 나오지 않았다"라 같은 키가 곧 다시 나오면 노출 기록을 이어 되살린다(불변식 ③). 그 창을 넘긴 행은
 * 표만 키운다(발견 갈래 상위 N의 경계·매일 새 키를 내는 종류). updated_at = 닫힌 시각(expireMissing이 쓴다 — 닫힌 뒤엔
 * upsert도 노출 기록도 그 행의 updated_at을 바꾸지 않는다: 되살아나면 active가 된다).
 */
/**
 * 재료가 사라진 카드를 키로 닫는다(잡 밖 — 출처 지정 해제가 그 지정의 게재 확인 소식을 지울 때, src/ingest/venues.ts · LLM 인용 판정을
 * 되돌릴 때 그날의 citation_verified 카드, src/citations/decide.ts).
 * 다음 잡 회차(expireMissing)를 기다리면 사실이 아닌 카드가 그때까지(최대 하루) 남는다. active·dismissed 둘 다 닫는다 —
 * 재료가 없어진 키는 다시 나오지 않으므로 불변식 ③(되살림)이 걸리지 않고, 숨김을 남겨 두면 기록 초기화가 거짓 소식을 되살린다.
 * 반환 = 닫은 행 수. 트랜잭션 안에서 부를 수 있게 Db를 받는다(호출부가 tx를 넘긴다).
 * `opts.activeOnly` — 재료가 **줄었을 뿐** 같은 키가 다음 회차에 다시 나오는 경우(인용 판정 되돌리기가 그날 카드를 닫을 때 — 남은 판정이
 * 있다): active만 닫는다. 숨긴 카드까지 닫으면 다음 회차의 되살림(③)이 숨김을 풀어 버린다(②).
 */
export async function expireByKeys(db: Db, keys: string[], now: Date, opts: { activeOnly?: boolean } = {}): Promise<number> {
  if (keys.length === 0) return 0;
  const rows = await db.update(spotlightCards).set({ status: "expired", updatedAt: now })
    .where(and(inArray(spotlightCards.key, keys), inArray(spotlightCards.status, opts.activeOnly ? ["active"] : ["active", "dismissed"])))
    .returning({ id: spotlightCards.id });
  return rows.length;
}

/** 지정한 숨긴 카드를 expired로 닫는다(잡 — 만료 문턱을 넘긴 숨긴 사건). 반환 = 닫은 행 수. active는 건드리지 않는다. */
export async function expireCards(db: Db, ids: string[], now: Date): Promise<number> {
  if (ids.length === 0) return 0;
  const rows = await db.update(spotlightCards).set({ status: "expired", updatedAt: now })
    .where(and(inArray(spotlightCards.id, ids), eq(spotlightCards.status, "dismissed")))
    .returning({ id: spotlightCards.id });
  return rows.length;
}

export async function purgeExpired(db: Db, before: Date): Promise<number> {
  const rows = await db.delete(spotlightCards)
    .where(and(eq(spotlightCards.status, "expired"), lt(spotlightCards.updatedAt, before)))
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
  // 되살리기는 숨긴 카드에만(판정 R16) — expired를 active로 올리면 원천 사실이 사라진 카드가 홈에 다시 뜬다.
  // 숨기기는 active에만: 이미 닫힌 카드를 dismissed로 바꾸면 expireMissing이 영영 못 닫는다.
  const from = status === "active" ? "dismissed" : "active";
  const rows = await db.update(spotlightCards).set({ status })
    .where(and(eq(spotlightCards.id, id), eq(spotlightCards.status, from))).returning({ id: spotlightCards.id });
  return rows.length > 0;
}

/** 종류별 조절 배수. 행이 없는 종류는 Map에 없다(부르는 쪽이 1.0으로 읽는다 — SP5). */
export async function loadPrefs(db: Db): Promise<Map<KindId, number>> {
  const rows = await db.select({ kind: spotlightPrefs.kind, multiplier: spotlightPrefs.multiplier }).from(spotlightPrefs);
  return new Map<KindId, number>(rows.filter((r) => isKindId(r.kind)).map((r) => [r.kind, r.multiplier]));
}

/**
 * 덜 보기·더 보기 한 번. 반환 = 새 배수(PREF_RANGE로 자른 값 — 저장된 그대로).
 * **한 문장 upsert**: 읽기 → 계산 → 쓰기로 나누면 두 요청(⋯ 메뉴 연타·두 탭)이 같은 옛 값을 읽어 한쪽 갱신을 잃는다.
 * 곱하기·자르기를 SQL 안에서 행 잠금 아래 한다. 첫 삽입 값은 nextPref(1, action)(행 없음 = 1.0 — SP5), 갱신 식은 nextPref와
 * 같은 식(현재 × PREF_LESS|PREF_MORE를 PREF_RANGE로 clamp)이고 숫자는 score.ts 상수에서 온다(SQL에 다시 적지 않는다).
 * float8로 곱한다 — JS 배정밀도 곱과 같은 값이 real 칸에 저장된다.
 */
export async function bumpPref(db: Db, kind: KindId, action: "less" | "more"): Promise<number> {
  const factor = action === "less" ? PREF_LESS : PREF_MORE;
  const [lo, hi] = PREF_RANGE;
  const [row] = await db.insert(spotlightPrefs).values({ kind, multiplier: nextPref(1, action) })
    .onConflictDoUpdate({
      target: spotlightPrefs.kind,
      set: {
        multiplier: sql`least(greatest(${spotlightPrefs.multiplier}::float8 * ${factor}::float8, ${lo}::float8), ${hi}::float8)`,
        updatedAt: sql`now()`,
      },
    })
    .returning({ m: spotlightPrefs.multiplier });
  return row.m;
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

/** 논문 탭 열람 1회(2026-11-26 — 논문 탭 바의 VisitBeacon tab, 그 탭이 2초 이상 보였을 때). bumpVisit과 같은 규칙 — 첫 시각은 그대로, 마지막 시각은
 *  앞으로만. 상세 방문(entity_visits)은 건드리지 않는다(페이지 방문은 페이지의 비콘이 따로 센다). */
export async function bumpPaperTabVisit(db: Db, paperId: string, tab: PaperTab, now: Date): Promise<void> {
  if (!isUuid(paperId)) return;
  await db.insert(paperTabVisits)
    .values({ paperId, tab, count: 1, firstVisitedAt: now, lastVisitedAt: now })
    .onConflictDoUpdate({
      target: [paperTabVisits.paperId, paperTabVisits.tab],
      set: {
        count: sql`${paperTabVisits.count} + 1`,
        lastVisitedAt: sql`greatest(${paperTabVisits.lastVisitedAt}, excluded.last_visited_at)`,
      },
    });
}

/** 논문 탭 열람 전량(논문×탭 한 행 — 행 수는 논문 수 × 탭 다섯을 넘지 않는다). 아직 화면이 읽지 않는다 — 쓰임을 잴 때의 입구. */
export async function loadPaperTabVisits(db: Db) {
  return db.select().from(paperTabVisits);
}

/** 방문 수 — 키 = visitKey(kind, id). 행 수는 대상 수를 넘지 않는다(1인 사용 — 표 주석). */
export async function loadVisits(db: Db): Promise<Map<string, number>> {
  const rows = await db.select().from(entityVisits);
  return new Map<string, number>(rows.map((r) => [visitKey(r.entityKind, r.entityId), r.count]));
}

/**
 * 기록 초기화(/spotlight [기록 초기화] — 스펙 §7 "노출·방문·조절"): 노출 칸 0·null, 숨긴 카드 복구(dismissed → active),
 * 조절·방문(상세 방문 · 논문 탭 열람) 비움. expired는 "사실이 지났다"라 기록이 아니므로 그대로 둔다. 한 트랜잭션 — 반쯤 지워진 상태를 남기지 않는다.
 */
export async function resetRecords(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(spotlightCards).set({ seenCount: 0, lastSeenAt: null, clickedAt: null });
    await tx.update(spotlightCards).set({ status: "active" }).where(eq(spotlightCards.status, "dismissed"));
    await tx.delete(spotlightPrefs);
    await tx.delete(entityVisits);
    await tx.delete(paperTabVisits);
  });
}
