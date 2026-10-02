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
 * ①은 추첨 전에 후보를 **대상별 최고점 1장**으로 줄여 지킨다. 뽑힌 뒤에 같은 대상을 빼는 방식이면 카드가 여럿인 대상이
 * 장수만큼 더 자주 뽑히고, 최고점이 아닌 장(같은 논문의 덜 중요한 소식)이 그 대상을 대표할 수 있다.
 */
export function buildDeck(cards: ScoredCard[], rng: () => number, max: number = DECK_MAX): ScoredCard[] {
  if (max <= 0 || cards.length === 0) return [];
  const seenSubjects = new Set<string>();
  const pool = [...cards].sort(byScore).filter((c) => {
    const s = subjectOf(c);
    if (seenSubjects.has(s)) return false; // byScore 순이라 먼저 나온 것이 그 대상의 최고점
    seenSubjects.add(s);
    return true;
  });
  const first = pool.shift()!;
  const deck: ScoredCard[] = [first];
  const perFamily = new Map<Family, number>([[first.family, 1]]);
  const familyCap = Math.floor(max / 2);

  while (deck.length < max) {
    if (pool.length === 0) break; // 대상별 1장으로 줄였고 뽑힌 장은 빠지므로 남은 후보는 전부 ①을 지킨다
    const lastKind = deck[deck.length - 1].kind;
    const noRepeat = pool.filter((c) => c.kind !== lastKind);
    const balanced = noRepeat.filter((c) => (perFamily.get(c.family) ?? 0) < familyCap);
    const eligible = balanced.length > 0 ? balanced : noRepeat.length > 0 ? noRepeat : pool;
    const pick = weightedPick(eligible, rng);
    deck.push(pick);
    pool.splice(pool.indexOf(pick), 1);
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
