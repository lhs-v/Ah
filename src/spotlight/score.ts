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
/** 본 횟수 — 0.5^seen_count, 눌러서 가 봤으면 ×0.2. 발견 갈래는 마지막 노출 14일 뒤 원복(발견은 다시 나올 수 있다).
 *  종류별 원복 주기(KIND_META.seenRecoverDays — highlight 7 · why_note 14)가 이 갈래 기본값보다 앞선다(R4). */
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

/** 신선도 반감기(일) — 종류 예외(KIND_META.halfLifeDays)가 정의돼 있으면 그것(null 포함), 없으면 갈래 값(R4).
 *  `??`를 쓰지 않는 이유: 예외 null(감쇠 없음 — why_note·highlight)이 갈래 값(mine 7일)으로 떨어진다(R27).
 *  null = 감쇠·만료 없음. freshness·isExpired는 이것만 읽는다. */
export function halfLifeOf(kind: KindId): number | null {
  const meta = KIND_META[kind];
  return meta.halfLifeDays !== undefined ? meta.halfLifeDays : FAMILY_HALF_LIFE_DAYS[meta.family];
}

/** 본 횟수 할인이 원복되는 주기(일) — 종류 예외가 있으면 그것, 없으면 발견 갈래 SEEN_RECOVER_DAYS, 그 밖은 null(원복 없음 —
 *  변화 갈래는 시간이 지나면 신선도가 먼저 끝낸다). seenFactor는 이것만 읽는다(R4). */
export function seenRecoverDaysOf(kind: KindId): number | null {
  const meta = KIND_META[kind];
  if (meta.seenRecoverDays !== undefined) return meta.seenRecoverDays;
  return meta.family === "discovery" ? SEEN_RECOVER_DAYS : null;
}

/** 크기 요인. raw = 종류별 원값(스펙 §3 표 "크기" 열 — 수집기가 준다, 비율형은 퍼센트 R5), medianRaw = 그 종류 카드들의 중앙값.
 *  +1 평활: 원값 0(이관 0편·0% 등)에서 log가 −∞로 가지 않게. 숫자가 아닌 입력은 중립 1.0(점수를 지어내지 않는다). */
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
 * 중앙값은 유한한 원값만으로 잰다 — NaN이 정렬 비교를 흐리면 입력 순서마다 다른 중앙값이 나온다. 원값이 유한하지 않은
 * 초안의 크기는 1.0(점수를 지어내지 않는다). 드묾은 원값과 무관하게 그 종류의 장수 전부를 센다.
 * 입력 순서를 지키고, 초안의 칸을 전부 보존한 새 객체를 낸다.
 * 수집기가 낮춘 초안(draft.demote — 0~1, 유한하지 않으면 1)은 그 배수를 기본 점수에 곱하고 factors.demote로 남긴다(10-04).
 * 낮추지 않은 초안의 factors에는 키를 두지 않는다 — 저장 행 모양이 그대로이고, 읽는 쪽은 없으면 1이다.
 */
export function scoreDrafts(
  drafts: CardDraft[],
  sig: (d: CardDraft) => { isAnchorEntity: boolean; visits: number; flaggedPaper: boolean; hasHighlight: boolean },
): ScoredDraft[] {
  const counts = new Map<KindId, number>();
  const finiteRaws = new Map<KindId, number[]>();
  for (const d of drafts) {
    counts.set(d.kind, (counts.get(d.kind) ?? 0) + 1);
    if (!Number.isFinite(d.magnitudeRaw)) continue;
    const list = finiteRaws.get(d.kind) ?? [];
    list.push(d.magnitudeRaw);
    finiteRaws.set(d.kind, list);
  }
  const medians = new Map<KindId, number>([...finiteRaws].map(([k, xs]) => [k, median(xs)]));
  return drafts.map((d): ScoredDraft => {
    const n = counts.get(d.kind) ?? 1;
    const med = medians.get(d.kind);
    const factors: CardFactors = {
      kind: KIND_META[d.kind].base,
      magnitude: n <= 1 || med === undefined || !Number.isFinite(d.magnitudeRaw) ? 1 : magnitudeFactor(d.magnitudeRaw, med),
      rarity: KIND_META[d.kind].rarityExempt ? 1 : rarityFactor(n), // 예외 종류(kinds.ts rarityExempt — 대화 포착)는 수로 깎지 않는다
      distance: distanceFactor(sig(d)),
      verify: clamp(Number.isFinite(d.verify) ? d.verify : 1, 1, VERIFY_MAX),
      ...(d.demote !== undefined ? { demote: clamp(Number.isFinite(d.demote) ? d.demote : 1, 0, 1) } : {}),
    };
    const baseScore = factors.kind * factors.magnitude * factors.rarity * factors.distance * factors.verify * (factors.demote ?? 1);
    return { ...d, family: KIND_META[d.kind].family, factors, baseScore };
  });
}

/** 신선도 — 0.5^(경과일 ÷ 반감기). 반감기 null(발견 갈래·내 기록)은 1.0(시각과 무관 — 날짜가 깨져도 그대로). 미래 시각은
 *  경과 0(시계 어긋남이 1을 넘기지 않게). 경과일이 유한하지 않으면(Invalid Date) 0 — isExpired가 true가 되어 잡이 닫는다
 *  (NaN이 비교를 전부 false로 만들어 영영 만료되지 않는 카드를 남기지 않게). */
export function freshness(kind: KindId, occurredAt: Date, now: Date): number {
  const halfLife = halfLifeOf(kind);
  if (halfLife == null) return 1;
  const elapsed = (now.getTime() - occurredAt.getTime()) / DAY_MS;
  if (!Number.isFinite(elapsed)) return 0;
  return Math.pow(0.5, Math.max(0, elapsed) / halfLife);
}

/** 잡의 만료 판정(스펙 §3 — 신선도 < 0.02). 반감기 null이면 늘 false(수집기가 더 내지 않으면 expireMissing이 닫는다). */
export function isExpired(kind: KindId, occurredAt: Date, now: Date): boolean {
  return freshness(kind, occurredAt, now) < EXPIRE_FRESHNESS;
}

/** 본 횟수 요인 — 노출 할인(LinkedIn impression discounting·Readwise). 원복 주기가 있는 종류(seenRecoverDaysOf)는 마지막
 *  노출(노출·클릭 중 늦은 쪽)이 그 주기를 지나면 1.0으로 원복한다(클릭 할인까지 — 다시 볼 만한 것이 영영 묻히지 않게).
 *  원복은 본 횟수를 0으로 되돌리지 않는다 — 원복 뒤 한 번 노출되면 다시 0.5^(n+1)이 되어 "주기마다 한 번 다시 나온다". */
export function seenFactor(card: Pick<Card, "kind" | "seenCount" | "lastSeenAt" | "clickedAt">, now: Date): number {
  const recover = seenRecoverDaysOf(card.kind);
  if (recover != null) {
    const last = Math.max(card.lastSeenAt?.getTime() ?? -Infinity, card.clickedAt?.getTime() ?? -Infinity);
    if (Number.isFinite(last) && now.getTime() - last >= recover * DAY_MS) return 1;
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
 * 요청 시 점수. score = 기본 × 신선도 × 본 횟수 × 조절 × 안 가본 곳(덱 추첨용 — 목록은 지금 덱 그대로라 따로 매기지 않는다,
 * SP9). 거르지 않는다(active·만료 전만 넘기는 것은 부르는 쪽). 입력 순서 유지.
 */
export function scoreLive(cards: Card[], ctx: { now: Date; prefs: Map<KindId, number>; visits: Map<string, number> }): ScoredCard[] {
  return cards.map((c): ScoredCard => {
    const live: LiveFactors = {
      freshness: freshness(c.kind, c.occurredAt, ctx.now),
      seen: seenFactor(c, ctx.now),
      pref: ctx.prefs.get(c.kind) ?? 1,
      novelty: noveltyFactor(c, ctx.visits),
    };
    return { ...c, live, score: c.baseScore * live.freshness * live.seen * live.pref * live.novelty };
  });
}

/** 다음 배수 — 누적 곱을 범위로 자른다. 바닥·천장에서 같은 방향을 다시 눌러도 그대로다(되돌리기는 반대 방향 또는 clearPref). */
export function nextPref(current: number, action: "less" | "more"): number {
  const cur = Number.isFinite(current) ? current : 1;
  return clamp(cur * (action === "less" ? PREF_LESS : PREF_MORE), PREF_RANGE[0], PREF_RANGE[1]);
}
