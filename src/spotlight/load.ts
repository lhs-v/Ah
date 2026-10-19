/**
 * 스포트라이트 요청 시점 로더(스펙 §2 load · §4) — 홈·/spotlight·GET /api/spotlight/deck이 부르는 읽기 입구. 서버 전용(DB).
 *
 * 하는 일: 카드(active)·조절·방문 세 표를 한 번씩(순차로) 읽어 → 만료 문턱 아래인 카드·방문으로 풀린 카드를 빼고(R47) →
 * 요청 시 요인을 곱하고
 * (score.scoreLive) → 화면형(CardView — Date는 ISO, 문장은 조립 끝)을 만들고 → 덱(select.buildDeck)을 고른다. 홈은 **두 덱**(10-07 시안 C —
 * 스펙 §4): 카드 자리가 도는 **읽을 거리 덱**(reading 갈래만, READING_DECK_MAX, 종류 균형)과 서재 소식 목록이 되는 **변화 덱**(그 밖 네 갈래,
 * DECK_MAX, 갈래 균형). 목록은 변화 덱을 따로 고르지 않고 그 덱 자체다(SP9). 미리 받기(GET /api/spotlight/deck)는 읽을 거리 덱만 — 목록은
 * 회전하지 않으니 다음 덱이 필요 없다. 무거운 일(수집·기본 점수)은 잡이 이미 해 두었다 — 웹 요청은 표를 읽고 곱하기만 한다(SP3).
 * 난수는 인자로 받는다(rng) — 라우트·홈은 Math.random을, 테스트는 고정 수열을 넘긴다(덱 결정성).
 *
 * 앵커 이름·색: 카드에는 앵커 키만 저장된다(id | "residual" | null). 이름은 listAnchorSlots(≤6행 — 정의 임베딩 없이 자리
 * 칸만) + 그 엔티티 이름으로 푼다. loadPaperAnchors(논문 벡터 전량)·listAnchors(def_vector 포함)는 부르지 않는다 — 소속
 * 계산은 잡이 끝냈고 여기서 필요한 것은 이름·색뿐이다.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { methods, tasks } from "@/db/schema";
import { listAnchorSlots } from "@/anchors/store";
import { MISSING_NAME } from "@/anchors/load";
import { hueForPosition, RESIDUAL_ANCHOR } from "@/anchors/palette";
import { FAMILY_GLYPH, KIND_META, type KindId } from "./kinds";
import { listCards, loadPrefs, loadVisits, visitKey } from "./store";
import { isExpired, scoreLive } from "./score";
import { READING_DECK_MAX, buildDeck, dwellMs } from "./select";
import { cardChars, cardText, type CardText } from "./text";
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

/** 점수 카드와 그 계산에 쓴 조절·방문(같은 스냅숏). */
export type ScoredContext = { scored: ScoredCard[]; prefs: Map<KindId, number>; visits: Map<string, number> };

/**
 * 세 표(카드 active · 조절 · 방문)를 한 번씩 읽어 활성 카드 전부에 요청 시 요인을 곱한다. 빼는 것 둘:
 *   · 지금 시각으로 만료된 카드(score.isExpired — 잡의 만료와 같은 판정). 만료는 잡의 회차가 정본이지만, 데몬이 멈추거나
 *     회차 사이(시간당 상한)에 문턱을 넘은 카드가 "지난 사실"로 홈에 뜨지 않게 요청 시점에도 거른다. 행은 그대로 둔다.
 *   · 방문으로 풀린 카드(R47).
 * 순서는 listCards 그대로(기본 점수 → 키). 조절·방문도 함께 돌려준다 — 화면형(visited)·/spotlight(조절 현황·기록 수)가
 * 같은 표를 다시 읽지 않고 점수와 같은 스냅숏을 보게(덱과 목록이 어긋나지 않는 것과 같은 이유).
 * 세 읽기는 순차다 — 웹 풀(max 8)에서 한 요청이 연결을 셋씩 잡지 않게(jobs/view.ts "병렬로 풀지 않는다"와 같은 관례).
 */
export async function loadScoredWithContext(db: Db, now: Date): Promise<ScoredContext> {
  const cards = await listCards(db);
  const prefs = await loadPrefs(db);
  const visits = await loadVisits(db);
  const live = cards.filter((c) => !isExpired(c.kind, c.occurredAt, now) && !(RESOLVED_BY_VISIT.has(c.kind) && visitsOf(c, visits) > 0));
  return { scored: scoreLive(live, { now, prefs, visits }), prefs, visits };
}

/**
 * 기록 초기화(store.resetRecords)가 지우는 양 — 노출 합계·눌러 본 카드 수·방문한 대상 수. cards는 **전 상태**(active·expired·
 * dismissed — 초기화가 모든 행의 노출 칸을 비운다)를 넘긴다. 활성만 세면 만료·방문으로 빠진 카드의 기록이 "0"으로 보이는데
 * 초기화는 그것도 지운다.
 */
export function recordCountsOf(
  cards: Pick<Card, "seenCount" | "clickedAt">[], visits: Map<string, number>,
): { seen: number; clicked: number; visited: number } {
  return {
    seen: cards.reduce((s, c) => s + c.seenCount, 0),
    clicked: cards.filter((c) => c.clickedAt != null).length,
    visited: visits.size,
  };
}

/** 점수 카드만 — loadScoredWithContext의 얇은 감싸개. */
export async function loadScoredCards(db: Db, now: Date): Promise<ScoredCard[]> {
  return (await loadScoredWithContext(db, now)).scored;
}

/** 앵커 id → 이름·색. 개념은 active만 이름으로 인정한다(범례 loadPaperAnchors와 같은 규칙 — 비활성은 자리표시). */
async function anchorLabels(db: Db): Promise<Map<string, AnchorLabel>> {
  const rows = await listAnchorSlots(db);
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

const isStr = (x: unknown): x is string => typeof x === "string";

/** 본문 칸의 모양(CardView.bodyStyle) — 읽을 거리 갈래는 md 원문(markdown), 그중 남들은 어떻게 쓰나만 인용 블록(quote). 변화 네 갈래는
 *  숫자 한 줄(figure). 종류를 아는 곳은 여기 한 줄 — 카드 부품은 이 값만 본다(10-07 2차). */
function bodyStyleOf(c: Pick<Card, "kind" | "family">): CardView["bodyStyle"] {
  if (c.family !== "reading") return "figure";
  return c.kind === "paper_reception" ? "quote" : "markdown";
}

/** 카드 행동(CardView.action — 목록 행 끝 버튼 하나). 종류를 아는 곳은 여기 한 줄(bodyStyleOf와 같은 규율 — 목록 부품은 이 값만 본다).
 *  지금은 대화 포착 카드의 [되돌리기] 하나: 원장 최신 행의 주소(POST /api/capture/<원장 id>/undo — 그 논문의 원장 전부 되돌림 +
 *  map_status shelved + 이 카드 닫기, src/capture/actions.ts). 재료에 원장 id가 없으면(깨진 행) 버튼을 내지 않는다. */
function actionOf(c: Pick<Card, "kind" | "payload">): CardView["action"] {
  if (c.kind !== "captured_from_chat") return undefined;
  const id = (c.payload as { captureId?: unknown }).captureId;
  return typeof id === "string" && id !== "" ? { label: "되돌리기", post: `/api/capture/${encodeURIComponent(id)}/undo` } : undefined;
}

/** 문장이 화면에 그릴 모양인가 — 대상은 비지 않은 문자열, 변화 값·근거 조각은 문자열(근거는 빈 문자열 허용 — R40),
 *  증감은 null 또는 { 문자열, up|down }. 저장 행의 payload는 jsonb라 형이 지켜 주지 않는다(빠진 칸은 undefined로 통과한다). */
function textProblem(t: CardText): string | null {
  if (!isStr(t.subject) || t.subject === "") return "대상 문장 없음";
  if (!isStr(t.payload)) return "변화 값 문장 없음";
  if (!isStr(t.reason)) return "근거 조각 없음";
  if (t.delta != null && !(isStr(t.delta.text) && (t.delta.tone === "up" || t.delta.tone === "down"))) return "증감 모양 틀림";
  if (t.attribution !== undefined && !isStr(t.attribution)) return "서명 줄 모양 틀림";
  return null;
}

function failText(c: Pick<Card, "kind"> & { id?: string }, why: string): null {
  console.warn(`[spotlight] 카드 문장 조립 실패 — 건너뜀 ${c.kind} ${c.id ?? ""}: ${why}`);
  return null;
}

/**
 * 그릴 수 있는 문장, 아니면 null(R44 — 서버 로그 한 줄). 문장 조립이 던지는 것(숫자 칸이 빠짐)과 조용히 통과하는 것(문자열
 * 칸이 빠져 subject가 undefined — 뒤의 cardChars·정렬이 던진다) 둘 다 여기서 깨진 장으로 판정한다.
 * toCardViews와 /spotlight의 숨긴 카드 줄이 같은 판정을 쓴다(되살려도 그려지지 않을 카드를 복구 목록에 세우지 않게).
 */
export function renderableText(c: Pick<Card, "kind" | "payload"> & { id?: string }): CardText | null {
  let t: CardText;
  try {
    t = cardText(c);
  } catch (e) {
    return failText(c, e instanceof Error ? e.message : String(e));
  }
  const why = textProblem(t);
  return why == null ? t : failText(c, why);
}

/**
 * 화면형으로 — 입력 순서를 지킨다(/spotlight가 점수순으로 넘기고 그 순서로 그린다). 그릴 수 없는 카드(깨진 재료 — 수집기
 * 버그·은퇴한 재료 모양)는 그 장만 빼고 서버 로그 한 줄을 남긴다(R44 — 한 장이 홈의 스포트라이트 전체를 비우지 않게).
 * 문장 판정(renderableText)만이 아니라 한 장의 뷰 조립 전체(장당 시간·앵커·시각)를 격리한다 — 판정을 빠져나간 모양
 * (Invalid Date 등)도 그 장에서 멈춘다. 그래서 길이는 입력보다 짧을 수 있다. 짝은 위치가 아니라 id로 맞춘다.
 */
export async function toCardViews(db: Db, cards: ScoredCard[], visits: Map<string, number>): Promise<CardView[]> {
  if (cards.length === 0) return [];
  // 앵커 id가 하나도 없으면(전부 잔여·없음) 앵커 표를 읽지 않는다.
  const needsLabels = cards.some((c) => c.anchorKey != null && c.anchorKey !== RESIDUAL_ANCHOR.key);
  const labels = needsLabels ? await anchorLabels(db) : new Map<string, AnchorLabel>();
  const out: CardView[] = [];
  for (const c of cards) {
    try {
      const t = renderableText(c);
      if (t == null) continue;
      const meta = KIND_META[c.kind];
      const action = actionOf(c);
      out.push({
        id: c.id, kind: c.kind, family: c.family, kindLabel: meta.label, glyph: FAMILY_GLYPH[c.family], auto: meta.auto,
        subject: t.subject, payload: t.payload, delta: t.delta, reason: t.reason,
        bodyStyle: bodyStyleOf(c), attribution: t.attribution ?? "", context: t.context ?? "",
        href: c.href, anchor: anchorOf(c.anchorKey, labels),
        occurredAt: c.occurredAt.toISOString(), visited: visitedOf(c, visits), dwellMs: dwellMs(cardChars(t)),
        // 점수 재료 — 홈 카드 도움말이 /spotlight와 같은 글자판(factor-text)으로 점수를 말한다.
        factors: c.factors, baseScore: c.baseScore, live: c.live, score: c.score,
        ...(action ? { action } : {}),
      });
    } catch (e) {
      failText(c, e instanceof Error ? e.message : String(e));
    }
  }
  return out;
}

/**
 * 그릴 수 있는 카드만 골라 선택에 넘긴다 — 화면형을 **먼저** 만들고(깨진 장은 여기서 빠진다) 그 카드들로 덱을 고른다.
 * 거꾸로(고른 뒤 화면형)면 깨진 장이 최고점일 때 덱 첫 장이 추첨된 장으로 바뀌고 덱이 한 장 모자란다.
 * 문장 조립은 순수 계산이라 활성 카드 전부(수백 장)에 해도 싸다. 앵커 표도 한 번만 읽는다.
 */
async function readRenderable(db: Db, now: Date): Promise<{ scored: ScoredCard[]; byId: Map<string, CardView> }> {
  const { scored, visits } = await loadScoredWithContext(db, now);
  const byId = new Map((await toCardViews(db, scored, visits)).map((v) => [v.id, v] as const));
  return { scored: scored.filter((c) => byId.has(c.id)), byId };
}

const viewsOf = (cards: ScoredCard[], byId: Map<string, CardView>): CardView[] => cards.map((c) => byId.get(c.id)!);

const isReading = (c: Pick<ScoredCard, "family">): boolean => c.family === "reading";

/** 읽을 거리 덱 — 카드 자리가 도는 덱(GET /api/spotlight/deck의 미리 받기도 이것). reading 갈래만, READING_DECK_MAX, 종류 균형. */
export async function loadDeck(db: Db, now: Date, rng: () => number): Promise<CardView[]> {
  const { scored, byId } = await readRenderable(db, now);
  return viewsOf(buildDeck(scored.filter(isReading), rng, READING_DECK_MAX, "kind"), byId);
}

/**
 * 홈 한 요청 — 두 덱(스펙 §4): deck = 읽을 거리(카드가 돈다) · news = 변화(네 갈래, 서재 소식 목록 — 규칙·DECK_MAX 그대로). 한 번 읽은 카드로
 * 둘 다 고른다. rng는 읽을 거리 덱이 먼저 쓴다 — loadDeck과 같은 수열이면 같은 읽을 거리 덱(미리 받은 덱과 첫 화면이 같은 규칙).
 */
export async function loadHomeSpotlight(db: Db, now: Date, rng: () => number): Promise<{ deck: CardView[]; news: CardView[] }> {
  const { scored, byId } = await readRenderable(db, now);
  const deck = viewsOf(buildDeck(scored.filter(isReading), rng, READING_DECK_MAX, "kind"), byId);
  const news = viewsOf(buildDeck(scored.filter((c) => !isReading(c)), rng), byId);
  return { deck, news };
}
