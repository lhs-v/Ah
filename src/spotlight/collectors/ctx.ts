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
import { internalCitationCounts } from "@/insights/next-read";
import type { KindId } from "@/spotlight/kinds";
import { EXPIRE_FRESHNESS, halfLifeOf } from "@/spotlight/score";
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
 * 서재 내부 피인용(insights/next-read internalCitationCounts) — **회차(ctx)당 한 번** 질의한다. paper_events(급증·출처/순위
 * 변동의 근거)·unopened_hub·anchor_bridge 세 수집기가 같은 집계를 쓰는데, 각자 부르면 citations 전 행 스캔이 한 회차에 세 번이다.
 * 메모는 ctx 객체를 키로 한 WeakMap — CollectCtx 형을 바꾸지 않고, 회차가 끝나 ctx가 버려지면 같이 사라진다(다음 회차는 새로 센다).
 * 그래서 회차를 도는 쪽은 수집기 전부에 **같은 ctx 객체**를 넘긴다(`{ ...ctx }` 사본을 넘기면 메모가 수집기마다 갈린다).
 * 질의가 실패하면 메모를 지운다: 거절된 약속을 쥐고 있으면 일시 실패 하나가 그 회차의 나머지 수집기까지 다 실패시킨다.
 * 돌려준 Map은 수집기들이 나눠 쓰므로 읽기 전용으로 다룬다.
 */
const internalCitesMemo = new WeakMap<CollectCtx, Promise<Map<string, number>>>();
export function internalCites(ctx: CollectCtx): Promise<Map<string, number>> {
  const hit = internalCitesMemo.get(ctx);
  if (hit) return hit;
  const p = internalCitationCounts(ctx.db);
  internalCitesMemo.set(ctx, p);
  p.catch(() => {
    if (internalCitesMemo.get(ctx) === p) internalCitesMemo.delete(ctx);
  });
  return p;
}

/**
 * 카드의 앵커 키 — 연결 논문들의 주 앵커 중 **잔여를 뺀 최빈값**(동률은 position 낮은 쪽), 전부 잔여면 "residual".
 * 규칙은 앵커 분포 레일·엔티티 지도와 같은 한 벌(anchors/distribution — entityAnchorShare + dominantAnchorKey)이다.
 * 논문 하나짜리 대상(논문 카드)도 같은 식으로 그 논문의 주 앵커가 된다. 연결 논문이 0편이면 근거가 없어 null.
 * 입력의 중복 id는 여기서 한 번 걷는다 — 링크 표를 여러 개 합친 수집기가 같은 논문을 두 번 넘겨도 한 표다(지금은
 * anchorShareBy도 걷지만, 카드 색이 그 내부 구현에 기대지 않게 계약을 이 입구에 둔다).
 */
export function anchorKeyOf(anchors: AnchorsView, paperIds: readonly string[]): string | null {
  const unique = [...new Set(paperIds)];
  if (unique.length === 0) return null;
  return dominantAnchorKey(entityAnchorShare(unique, anchors).share, anchors.anchors);
}

/**
 * 되돌아볼 창의 시작 — 이보다 오래된 일은 신선도가 만료 문턱(EXPIRE_FRESHNESS) 아래라 어차피 카드가 못 된다
 * (반감기 × log2(1/0.02) ≈ 5.64배 — 스펙 §3 "반감기가 지난 지 5.6배"). 원천 표가 단조 증가라(entity_revisions는
 * no_change까지 남긴다) 창 없이 읽으면 회차 비용이 이력 길이에 비례해 는다.
 * 반감기는 score.ts halfLifeOf 한 벌을 읽는다(R27 — 종류 예외가 갈래 값보다 앞선다). null(발견 갈래·why_note·highlight
 * — 감쇠 없음)이면 창도 없다: 호출자는 null을 "시각 조건 없음"으로 다룬다.
 */
export function lookbackStart(kind: KindId, now: Date): Date | null {
  const halfLife = halfLifeOf(kind);
  if (halfLife == null) return null;
  return new Date(now.getTime() - halfLife * Math.log2(1 / EXPIRE_FRESHNESS) * DAY_MS);
}

/** 여러 종류를 한 질의로 읽는 수집기의 창 — 종류별 lookbackStart 중 **가장 이른** 값(어느 종류의 카드도 잘리지 않게).
 *  하나라도 창이 없으면(null) 창 없음. 지금은 같은 갈래끼리 묶여 값이 같지만, 종류별 반감기 예외(R4)가 생겨도 짧은 쪽
 *  창으로 긴 쪽 카드를 자르지 않는다. */
export function lookbackStartOf(kinds: readonly KindId[], now: Date): Date | null {
  let earliest: Date | null = null;
  for (const k of kinds) {
    const s = lookbackStart(k, now);
    if (s == null) return null;
    if (earliest == null || s < earliest) earliest = s;
  }
  return earliest;
}

/** 로컬 달력 날짜 키 YYYY-MM-DD(옛 홈 도착 격자의 dayKey와 같은 규칙 — 격자는 2026-10-02에 내려갔다). 데몬이 홈 모듈을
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
