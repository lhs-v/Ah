/**
 * 스포트라이트 요청 시점 로더(스펙 §2 load · §4) — 홈·/spotlight·GET /api/spotlight/deck이 부르는 읽기 입구. 서버 전용(DB).
 *
 * 하는 일: 카드(active)·조절·방문 세 표를 한 번씩 읽어 → 방문으로 풀린 카드를 빼고(R47) → 요청 시 요인을 곱하고
 * (score.scoreLive) → 화면형(CardView — Date는 ISO, 문장은 조립 끝)을 만들고 → 덱(select.buildDeck)·목록(select.buildFeed)을
 * 고른다. 무거운 일(수집·기본 점수)은 잡이 이미 해 두었다 — 웹 요청은 표를 읽고 곱하기만 한다(SP3).
 * 난수는 인자로 받는다(rng) — 라우트·홈은 Math.random을, 테스트는 고정 수열을 넘긴다(덱 결정성).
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
import { FAMILY_GLYPH, KIND_META, type KindId } from "./kinds";
import { listCards, loadPrefs, loadVisits, visitKey } from "./store";
import { scoreLive } from "./score";
import { buildDeck, buildFeed, dwellMs } from "./select";
import { cardChars, cardText } from "./text";
import type { Card, CardView, ScoredCard } from "./types";

type AnchorLabel = { name: string; hue: string };

/**
 * 방문하면 할 말이 없어지는 종류(R47). "서재의 중심 논문"(방문 기록 없음)과 "왜 보나 메모"(다시 떠올려 보라)는 대상을 열면
 * 그 일을 마친 것이다. 잡이 다음 회차에 닫기 전에도(시간당 상한 사이) 요청 시점에 빼서 "방문 기록 없음" 카드가 이미 연
 * 논문 위에 남지 않게 한다. 행은 지우지 않는다 — 정본은 잡의 회차다.
 */
const RESOLVED_BY_VISIT: ReadonlySet<KindId> = new Set<KindId>(["unopened_hub", "why_note"]);

function visitsOf(c: Pick<Card, "subjectKind" | "subjectId">, visits: Map<string, number>): number {
  if (c.subjectKind === "external" || c.subjectId == null) return 0; // 서재 밖은 상세 페이지가 없어 방문 대상이 아니다
  return visits.get(visitKey(c.subjectKind, c.subjectId)) ?? 0;
}

/** 세 표를 한 번씩 — 덱과 목록이 같은 스냅샷을 보게 한 자리에서 읽는다(loadHomeSpotlight가 둘을 한 번에 만드는 이유). */
async function readScored(db: Db, now: Date): Promise<{ scored: ScoredCard[]; visits: Map<string, number> }> {
  const [cards, prefs, visits] = await Promise.all([listCards(db), loadPrefs(db), loadVisits(db)]);
  const live = cards.filter((c) => !(RESOLVED_BY_VISIT.has(c.kind) && visitsOf(c, visits) > 0));
  return { scored: scoreLive(live, { now, prefs, visits }), visits };
}

/** 활성 카드 전부(방문으로 풀린 것 제외 — R47)에 요청 시 요인을 곱한 것. 순서는 listCards 그대로(기본 점수 → 키). */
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

/** 앵커 키 → 화면 앵커. 잔여·없음은 null(R37) — 화면이 막대를 잔여 회색으로 칠하고 "잔여" 낱말은 띄우지 않는다. */
function anchorOf(key: string | null, labels: Map<string, AnchorLabel>): CardView["anchor"] {
  if (key == null || key === RESIDUAL_ANCHOR.key) return null;
  // 잡이 카드를 쓴 뒤 앵커가 내려갔으면(id가 표에 없다) 색을 지어내지 않는다 — 다음 회차가 키를 다시 쓴다.
  return labels.get(key) ?? null;
}

/** 가 봤나(스펙 §4 목록 "가 본 카드는 흐리게") — 카드를 눌렀거나, 그 대상의 상세 페이지를 연 적이 있다. */
function visitedOf(c: Card, visits: Map<string, number>): boolean {
  return c.clickedAt != null || visitsOf(c, visits) > 0;
}

/**
 * 화면형으로 — 입력 순서를 지킨다(/spotlight가 점수순으로 넘기고 그 순서로 그린다). 문장 조립이 던지는 카드(깨진 재료 —
 * 수집기 버그·은퇴한 재료 모양)는 그 장만 빼고 서버 로그 한 줄을 남긴다(R44 — 한 장이 홈의 스포트라이트 전체를 비우지 않게).
 * 그래서 길이는 입력보다 짧을 수 있다. 짝은 위치가 아니라 id로 맞춘다.
 */
export async function toCardViews(db: Db, cards: ScoredCard[], visits: Map<string, number>): Promise<CardView[]> {
  if (cards.length === 0) return [];
  // 앵커 id가 하나도 없으면(전부 잔여·없음) 앵커 표를 읽지 않는다.
  const needsLabels = cards.some((c) => c.anchorKey != null && c.anchorKey !== RESIDUAL_ANCHOR.key);
  const labels = needsLabels ? await anchorLabels(db) : new Map<string, AnchorLabel>();
  const out: CardView[] = [];
  for (const c of cards) {
    let t: ReturnType<typeof cardText>;
    try {
      t = cardText(c);
    } catch (e) {
      console.warn(`[spotlight] 카드 문장 조립 실패 — 건너뜀 ${c.kind} ${c.id}: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    const meta = KIND_META[c.kind];
    out.push({
      id: c.id, kind: c.kind, family: c.family, kindLabel: meta.label, glyph: FAMILY_GLYPH[c.family], auto: meta.auto,
      subject: t.subject, payload: t.payload, delta: t.delta, reason: t.reason,
      href: c.href, anchor: anchorOf(c.anchorKey, labels),
      occurredAt: c.occurredAt.toISOString(), visited: visitedOf(c, visits), dwellMs: dwellMs(cardChars(t)),
    });
  }
  return out;
}

/**
 * 그릴 수 있는 카드만 골라 선택에 넘긴다 — 화면형을 **먼저** 만들고(깨진 장은 여기서 빠진다) 그 카드들로 덱·목록을 고른다.
 * 거꾸로(고른 뒤 화면형)면 깨진 장이 최고점일 때 덱 첫 장이 추첨된 장으로 바뀌고 덱·목록이 한 장씩 모자란다.
 * 문장 조립은 순수 계산이라 활성 카드 전부(수백 장)에 해도 싸다. 앵커 표도 한 번만 읽는다.
 */
async function readRenderable(db: Db, now: Date): Promise<{ scored: ScoredCard[]; byId: Map<string, CardView> }> {
  const { scored, visits } = await readScored(db, now);
  const byId = new Map((await toCardViews(db, scored, visits)).map((v) => [v.id, v] as const));
  return { scored: scored.filter((c) => byId.has(c.id)), byId };
}

const viewsOf = (cards: ScoredCard[], byId: Map<string, CardView>): CardView[] => cards.map((c) => byId.get(c.id)!);

export async function loadDeck(db: Db, now: Date, rng: () => number): Promise<CardView[]> {
  const { scored, byId } = await readRenderable(db, now);
  return viewsOf(buildDeck(scored, rng), byId);
}

export async function loadFeed(db: Db, now: Date): Promise<CardView[]> {
  const { scored, byId } = await readRenderable(db, now);
  return viewsOf(buildFeed(scored), byId);
}

/** 홈 한 요청 — 세 표를 한 번 읽어 덱과 목록을 둘 다 만든다(같은 스냅샷 — 목록의 "지금 떠 있는 행" 표시가 덱과 어긋나지 않게). */
export async function loadHomeSpotlight(db: Db, now: Date, rng: () => number): Promise<{ deck: CardView[]; feed: CardView[] }> {
  const { scored, byId } = await readRenderable(db, now);
  return { deck: viewsOf(buildDeck(scored, rng), byId), feed: viewsOf(buildFeed(scored), byId) };
}
