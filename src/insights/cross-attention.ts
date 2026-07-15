/**
 * 주목 교차 (E-4 §5, 인사이트 1) — "내 밑줄 vs 세상의 밑줄".
 *
 * 내 highlights.text ↔ 같은 논문의 세상 문장(paperReception.text ∪ citation_mentions.sentence)을
 * 텍스트 근접으로 매칭한다. 확정 계약:
 *   정규화(소문자·공백 축약·구두점 제거) 후 문자 3-gram 자카드 ≥ 0.35, 또는 정규화 부분 문자열 포함.
 *
 * 가드레일(§6.5 ④·①): 결과 캐시는 attention_cross 1테이블만(리더 토글이 매 렌더 수천 쌍을 계산하기엔
 * 무거워 예외 허용 — 사유는 플랜 확정 계약). 원문은 저장하지 않고 refId(reception.id·mention의 ord)로
 * 참조만 한다. crossAttention 자체는 순수 함수(DB 무관·TDD).
 */

/** 매칭 임계 — 문자 3-gram 자카드가 이 값 이상이면 근접(확정 계약). */
export const CROSS_JACCARD_THRESHOLD = 0.35;
/** 3-gram의 n. */
const GRAM_N = 3;
/** 부분 문자열 포함 매칭의 최소 정규화 길이 — 너무 짧으면(일반 어구) 오탐이라 강등. */
const MIN_SUBSTRING_LEN = 12;

/**
 * 정규화: 소문자 → 구두점/기호 제거(공백은 보존) → 공백 축약(연속 공백 1칸·양끝 트림).
 * 문자 3-gram이 어절 경계를 인지하도록 공백을 남긴다(structure.ts normalizeFingerprint는 공백까지
 * 제거해 부분열 포함 전용 — 여기선 3-gram 자카드가 1급이라 공백 유지가 맞다).
 */
export function normalizeCross(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ") // 구두점·기호 → 공백(어절 분리 유지)
    .replace(/\s+/g, " ")
    .trim();
}

/** mention 참조 키 — 논문 스코프에선 citingId가 고정이라 (citedId:ord)로 유일. */
export function mentionRefId(citedId: string, ord: number): string {
  return `${citedId}:${ord}`;
}

/** 정규화 문자열의 문자 3-gram 집합(공백 포함). 길이<3이면 문자열 전체 1개. */
export function charGrams(norm: string, n: number = GRAM_N): Set<string> {
  const grams = new Set<string>();
  if (norm.length === 0) return grams;
  if (norm.length < n) {
    grams.add(norm);
    return grams;
  }
  for (let i = 0; i + n <= norm.length; i++) grams.add(norm.slice(i, i + n));
  return grams;
}

/** 두 집합의 자카드 유사도 |A∩B| / |A∪B|. 둘 다 비면 0. */
export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const g of a) if (b.has(g)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

/** 세상 문장 1건 — refId는 참조 키(원문 재저장 금지). source로 reception/mention 구분. */
export type WorldSentence = {
  source: "reception" | "mention";
  refId: string; // reception.id 또는 mention의 합성 키(citedId:ord 등 — 호출부가 결정)
  text: string;
  origin?: string | null; // 출처 라벨(citingTitle 등) — 캐시엔 안 들어가고 팝오버 표시용
};

/** 내 하이라이트 1건 — id·text만 필요(순수 함수 입력 최소화). */
export type HighlightText = { id: string; text: string };

/** 교차 매칭 1건 — 캐시 행(attention_cross)의 논리 표현. score는 자카드(부분열 포함은 1.0). */
export type CrossMatch = {
  highlightId: string;
  source: "reception" | "mention";
  refId: string;
  score: number;
};

/**
 * 확정 계약 매칭: 각 하이라이트 × 각 세상 문장에 대해 (3-gram 자카드 ≥ 0.35) 또는 (정규화 부분열 포함)이면
 * 교차. 부분열 포함은 강한 신호이므로 score=1(자카드보다 우선). 정규화 결과가 비면 스킵.
 * 순수 — DB·시간 무관, 입력 순서에 안정(하이라이트→세상 순 이터레이션).
 */
export function crossAttention(
  highlights: HighlightText[],
  worldSentences: WorldSentence[],
): CrossMatch[] {
  // 세상 문장 정규화·그램을 1회 전산(하이라이트마다 재계산 방지).
  const world = worldSentences.map((w) => {
    const norm = normalizeCross(w.text);
    return { w, norm, grams: charGrams(norm) };
  });
  const out: CrossMatch[] = [];
  for (const h of highlights) {
    const hNorm = normalizeCross(h.text);
    if (hNorm.length === 0) continue;
    const hGrams = charGrams(hNorm);
    for (const { w, norm, grams } of world) {
      if (norm.length === 0) continue;
      // 부분 문자열 포함(양방향) — 짧은 어구 오탐 방지 위해 최소 길이 이상일 때만.
      const shorter = hNorm.length <= norm.length ? hNorm : norm;
      const longer = hNorm.length <= norm.length ? norm : hNorm;
      if (shorter.length >= MIN_SUBSTRING_LEN && longer.includes(shorter)) {
        out.push({ highlightId: h.id, source: w.source, refId: w.refId, score: 1 });
        continue;
      }
      const score = jaccard(hGrams, grams);
      if (score >= CROSS_JACCARD_THRESHOLD) {
        out.push({ highlightId: h.id, source: w.source, refId: w.refId, score });
      }
    }
  }
  return out;
}

// ── DB 층 (lazy 재계산·조회) — 순수 함수 crossAttention 위의 얇은 배선 ────────────
// 가드레일: 여기만 attention_cross를 읽고 쓴다. 원문(reception.text·mention.sentence)은 참조로만.

import { eq, desc } from "drizzle-orm";
import type { Db } from "@/db/client";
import { highlights, paperReception, citationMentions, attentionCross } from "@/db/schema";

/** 한 논문의 세상 문장 모음(reception ∪ mention) — refId는 참조 키. origin은 팝오버 표시용. */
export async function loadWorldSentences(db: Db, paperId: string): Promise<WorldSentence[]> {
  const [receptionRows, mentionRows] = await Promise.all([
    db
      .select({ id: paperReception.id, text: paperReception.text, citingTitle: paperReception.citingTitle })
      .from(paperReception)
      .where(eq(paperReception.paperId, paperId)),
    db
      .select({
        citedId: citationMentions.citedId,
        ord: citationMentions.ord,
        sentence: citationMentions.sentence,
        section: citationMentions.section,
      })
      .from(citationMentions)
      .where(eq(citationMentions.citingId, paperId)),
  ]);
  const out: WorldSentence[] = [];
  for (const r of receptionRows) {
    out.push({ source: "reception", refId: r.id, text: r.text, origin: r.citingTitle });
  }
  for (const m of mentionRows) {
    out.push({ source: "mention", refId: mentionRefId(m.citedId, m.ord), text: m.sentence, origin: m.section });
  }
  return out;
}

/**
 * lazy 재계산(허브 로드 시 호출). 최신 highlight createdAt > 캐시 max createdAt이거나 캐시된 hlCount
 * 가 현재와 다르면(추가·삭제 감지) 전량 교체한다. highlights 없으면 캐시만 비우고 종료.
 * 반환: 실제 교차 매칭 수(sentinel 행 제외, 0이어도 정상 — 임계 보수).
 *
 * 무매치 sentinel 행(§I1): 매칭이 0일 때도 sentinel 행 1개(source='sentinel', refId='none', score=0)를
 * 저장해 신선도 판정(cacheRows.length>0)에 참여시킨다. 다음 호출에서 hlCount·hlMax 비교가 통과하면
 * 재계산 없이 스킵. crossHitsByHighlight·crossCount 집계에서 sentinel 행은 제외된다.
 *
 * loader: 테스트 목 주입용 선택 파라미터(기본: loadWorldSentences).
 *
 * 주의(highlights엔 updatedAt 없음): selectedText는 생성 후 불변(텍스트 편집은 삭제+재생성 경로).
 * 따라서 매칭 입력 변화는 "추가·삭제"뿐이라 createdAt + 집합 비교로 충분하다.
 */
export async function ensureCrossFor(
  db: Db,
  paperId: string,
  loader: (db: Db, paperId: string) => Promise<WorldSentence[]> = loadWorldSentences,
): Promise<number> {
  return db.transaction(async (tx) => {
    const hlRows = await tx
      .select({ id: highlights.id, text: highlights.selectedText, createdAt: highlights.createdAt })
      .from(highlights)
      .where(eq(highlights.paperId, paperId));

    const cacheRows = await tx
      .select({ hlCount: attentionCross.hlCount, createdAt: attentionCross.createdAt, source: attentionCross.source })
      .from(attentionCross)
      .where(eq(attentionCross.paperId, paperId));

    // 하이라이트가 없으면 잔여 캐시 정리 후 종료(참조 대상 소멸).
    if (hlRows.length === 0) {
      if (cacheRows.length > 0) await tx.delete(attentionCross).where(eq(attentionCross.paperId, paperId));
      return 0;
    }

    // 신선도 판정: 캐시 비었으면 최초 계산. 아니면 (1) 저장된 hlCount == 현재 하이라이트 수(add·delete를
    //  타임스탬프 동률과 무관하게 포착) AND (2) 최신 highlight createdAt <= 캐시 max createdAt(내용 갱신 방어).
    //  sentinel 행 덕분에 무매치 논문도 cacheRows.length>0을 유지해 2회차부터 스킵된다.
    const hlCount = hlRows.length;
    const hlMax = hlRows.reduce((m, h) => Math.max(m, +h.createdAt), 0);
    const cacheMax = cacheRows.reduce((m, c) => Math.max(m, +c.createdAt), 0);
    const storedCount = cacheRows[0]?.hlCount ?? -1;
    const fresh = cacheRows.length > 0 && storedCount === hlCount && hlMax <= cacheMax;
    if (fresh) {
      // 신선: 실제 매칭 수 반환(sentinel 제외)
      return cacheRows.filter((r) => r.source !== "sentinel").length;
    }

    // 재계산 — 세상 문장 로드 → 순수 매칭 → 전량 교체(멱등). hlCount를 각 행에 스탬프(신선도 키).
    const world = await loader(tx as Db, paperId);
    const matches = crossAttention(
      hlRows.map((h) => ({ id: h.id, text: h.text })),
      world,
    );
    await tx.delete(attentionCross).where(eq(attentionCross.paperId, paperId));
    if (matches.length > 0) {
      await tx
        .insert(attentionCross)
        .values(
          matches.map((m) => ({
            paperId,
            highlightId: m.highlightId,
            source: m.source,
            refId: m.refId,
            score: m.score,
            hlCount,
          })),
        )
        .onConflictDoNothing();
    } else {
      // 무매치 sentinel: hlCount·신선도를 보존하기 위해 sentinel 행 1개 삽입.
      // highlightId=첫 번째 하이라이트(FK 충족), source='sentinel', refId='none', score=0.
      await tx
        .insert(attentionCross)
        .values({
          paperId,
          highlightId: hlRows[0].id,
          source: "sentinel" as "reception" | "mention" | "sentinel",
          refId: "none",
          score: 0,
          hlCount,
        })
        .onConflictDoNothing();
    }
    return matches.length; // sentinel은 교차 매칭 수에 포함 안 됨
  });
}

/** 허브 하이라이트 탭용 — highlightId → 교차 세상 문장(점수 내림). 원문은 참조로 다시 조인해 붙인다. */
export type CrossHit = { source: "reception" | "mention"; text: string; origin: string | null; score: number };

export async function crossHitsByHighlight(db: Db, paperId: string): Promise<Map<string, CrossHit[]>> {
  const rows = await db
    .select()
    .from(attentionCross)
    .where(eq(attentionCross.paperId, paperId))
    .orderBy(desc(attentionCross.score));
  // sentinel 행 제외(무매치 신선도 마커 — 집계에 포함 안 됨)
  const realRows = rows.filter((r) => r.source !== "sentinel");
  if (realRows.length === 0) return new Map();

  // 참조 해소를 위해 세상 문장을 refId로 색인(원문은 여기서만 결합 — 캐시엔 텍스트 미저장).
  const world = await loadWorldSentences(db, paperId);
  const byRef = new Map(world.map((w) => [`${w.source}:${w.refId}`, w]));

  const map = new Map<string, CrossHit[]>();
  for (const r of realRows) {
    const w = byRef.get(`${r.source}:${r.refId}`);
    if (!w) continue; // 참조가 사라졌으면(원문 재수확 등) 조용히 생략 — 다음 ensureCross가 정리
    const arr = map.get(r.highlightId) ?? [];
    arr.push({ source: r.source as "reception" | "mention", text: w.text, origin: w.origin ?? null, score: r.score });
    map.set(r.highlightId, arr);
  }
  return map;
}

/** 세상의 밑줄 토글용 — 이 논문의 reception 문장 텍스트 목록(본문 fuzzy 국소화 대상). */
export async function receptionTexts(db: Db, paperId: string): Promise<string[]> {
  const rows = await db
    .select({ text: paperReception.text })
    .from(paperReception)
    .where(eq(paperReception.paperId, paperId));
  return rows.map((r) => r.text).filter((t) => t.trim().length > 0);
}
