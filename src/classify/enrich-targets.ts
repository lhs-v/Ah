/**
 * Pass D 후보 선별(설계 §5 / 스키마 계약은 schema.ts entityRevisions 헤더).
 *
 * 이 파일이 정하는 것은 "이번 회차에 어느 개념·분야를 LLM에 다시 물을 것인가"다. 넓으면
 * softmax(47편)·dropout(43편)처럼 논문이 많이 붙은 개념이 **매 회차** 후보로 올라와 구독을 태우고,
 * 좁으면 새 논문이 들어와도 페이지가 낡은 채 남는다. 그래서 조건이 둘이고 **OR**다:
 *
 *   후보 = (현재 링크 − 마지막 LLM 검토의 reviewedPaperIds ≠ ∅)      ← 새 논문이 붙었다
 *          또는 (마지막 LLM 검토의 passDVersion !== PASS_D_VERSION)   ← 프롬프트가 바뀌었다
 *
 * 앞 조건이 시각(timestamp)이 아니라 **집합**인 이유: paper_methods·paper_tasks에는 시각 컬럼이 없다
 * (컬럼은 paper_id·method_id·source뿐이고 PK는 (paper_id, method_id) — schema.ts:429·drizzle/0012).
 * "마지막 검토 이후 새로 붙은 논문"을 시각으로 구할 방법이 없어, 이력에 그 검토가 실제로 본 논문
 * 집합을 남기고 차집합을 낸다.
 *
 * 뒤 조건이 없으면 새 논문이 안 붙는 한 프롬프트를 고쳐도 재검토가 영원히 안 걸린다 —
 * PASS_A_VERSION·PASS_B_VERSION은 올리면 재큐잉되는데 D만 안 되던 구멍이었다.
 */
import { and, desc, eq } from "drizzle-orm";
import { entityRevisions, methods, paperMethods, paperTasks, tasks } from "@/db/schema";
import type { Db } from "@/db/client";
import { PASS_D_VERSION } from "@/notes/prompts";
import {
  loadEntitySections, SECTION_KEYS, type EntityKind, type EntitySectionEntry,
} from "./entity-description";

export type EnrichTarget = {
  kind: EntityKind;
  id: string;
  slug: string;
  name: string;
  /** 마지막 LLM 검토 이후 붙은 논문. 버전 조건만으로 뽑힌 후보는 **빈 배열**이다(재검토지 신규 유입이 아니다). */
  newPaperIds: string[];
  /** 현재 링크 전량 — 인입(Task 7)이 이력에 reviewedPaperIds로 남길 값. 이게 다음 회차의 기준선이 된다. */
  allPaperIds: string[];
};

/** 문자열 코드포인트 비교. localeCompare는 실행 환경 로케일에 따라 순서가 바뀌어 "결정론"이 깨진다. */
function byCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * 순위·절단(순수 함수). **새 논문 수 내림차순 → slug 오름차순 → kind 오름차순.**
 *
 * 동수 tie-break가 두 단계인 이유: 개념(methods)과 분야(tasks)는 slug 유일성을 각자 따로 가지므로
 * 같은 slug(예: `transformer`)가 양쪽에 있을 수 있다. slug까지 같으면 kind로 갈라야 순서가 확정된다.
 * limit은 회차 예산이라 두 kind를 합친 뒤 자른다(kind마다 limit을 따로 주면 회당 호출 수가 배로 뛴다).
 */
export function rankEnrichTargets(targets: EnrichTarget[], limit: number): EnrichTarget[] {
  return [...targets] // sort는 제자리 변형이라 호출자의 배열을 건드리지 않게 복사한다.
    .sort(
      (a, b) =>
        b.newPaperIds.length - a.newPaperIds.length ||
        byCodePoint(a.slug, b.slug) ||
        byCodePoint(a.kind, b.kind),
    )
    .slice(0, limit);
}

type LinkedEntity = { id: string; slug: string; name: string; paperIds: string[] };

/**
 * 논문이 한 편이라도 붙은 엔티티 전량 + 그 논문 id들. 조인 1회(엔티티마다 조회하지 않는다).
 *
 * innerJoin이라 **링크 0편인 고아 개념은 여기서 자연히 빠진다** — 보강할 재료가 없는데 후보로 올리면
 * LLM에 빈손으로 묻게 된다. 병합된 개념(status='merged')도 mergeMethod가 paper_methods를 to로
 * 재지정하며 from의 링크 행을 지우므로 같은 이유로 빠진다(merge-method.ts:29) — 그래서 status 필터를
 * 따로 걸지 않는다. 병합이 링크를 남기는 쪽으로 바뀌면 여기에 필터가 필요해진다.
 *
 * ⚠ paperId를 **중복 제거하지 않는다**. 그래도 되는 근거는 링크 PK가 `(paper_id, method_id)`라는 사실
 * 하나다(schema.ts:429·`paper_tasks`도 동형) — `source`가 PK에 없으므로 한 논문이 같은 개념에 두
 * source(cwc+note)로 붙을 수 없고, 조인이 논문당 최대 1행을 낸다. PK에 `source`를 넣는 순간 이 조인이
 * 2행을 내고 그 중복이 allPaperIds에 실려 ① 정렬 키인 newPaperIds.length가 부풀고 ② 그 중복 집합이
 * 그대로 다음 회차의 기준선으로 저장된다. PK를 바꾸려면 여기에 중복 제거를 함께 넣을 것
 * (계약: tests "같은 논문·같은 개념 링크는 source가 달라도 두 번 들어갈 수 없다(PK)").
 */
async function linkedEntities(db: Db, kind: EntityKind): Promise<LinkedEntity[]> {
  const rows =
    kind === "method"
      ? await db
          .select({ id: methods.id, slug: methods.slug, name: methods.name, paperId: paperMethods.paperId })
          .from(paperMethods)
          .innerJoin(methods, eq(methods.id, paperMethods.methodId))
      : await db
          .select({ id: tasks.id, slug: tasks.slug, name: tasks.name, paperId: paperTasks.paperId })
          .from(paperTasks)
          .innerJoin(tasks, eq(tasks.id, paperTasks.taskId));

  const out = new Map<string, LinkedEntity>();
  for (const r of rows) {
    const e = out.get(r.id) ?? { id: r.id, slug: r.slug, name: r.name, paperIds: [] };
    e.paperIds.push(r.paperId);
    out.set(r.id, e);
  }
  // 논문 id 순서를 확정한다 — allPaperIds는 이력에 그대로 저장되고 newPaperIds도 이 순서를 물려받는다.
  for (const e of out.values()) e.paperIds.sort(byCodePoint);
  return [...out.values()];
}

type Baseline = { reviewedPaperIds: string[]; passDVersion: string | null };

/**
 * 엔티티별 **마지막 LLM 검토** — 절 무관, createdAt 최신 1건.
 *
 * 절이 둘이라 한 회차가 이력 2행을 남기지만 둘 다 같은 회차의 같은 논문 집합·같은 버전이라 최신 1건이면
 * 족하다. `actor='llm'`을 거는 것이 이 함수의 핵심이다: 사용자 편집(actor='user')은 "LLM이 그 논문들을
 * 봤다"는 뜻이 아니므로 기준선이 될 수 없다. 사용자 편집이 LLM 검토보다 **최신일 때** 이 필터가 없으면
 * 그 행(reviewedPaperIds=[])이 기준선이 되어 링크 전량이 새 논문으로 보이고, 그 개념은 사용자가 손댄
 * 뒤부터 영원히 매 회차 후보가 된다.
 *
 * 쿼리 1회 + JS 축약이다(엔티티당 조회 = N+1 금지). 이 테이블은 no_change까지 남겨 단조 증가하므로
 * 언젠가는 `DISTINCT ON (entity_id)`로 바꿔야 할 수 있다 — 지금 규모(개념 255 + 분야 86, 회차당 최대
 * 2행씩)에서는 kind 한 쪽 전량 스캔이 더 싸고 단순하다.
 */
async function llmBaselines(db: Db, kind: EntityKind): Promise<Map<string, Baseline>> {
  const rows = await db
    .select({
      entityId: entityRevisions.entityId,
      reviewedPaperIds: entityRevisions.reviewedPaperIds,
      passDVersion: entityRevisions.passDVersion,
    })
    .from(entityRevisions)
    .where(and(eq(entityRevisions.entityKind, kind), eq(entityRevisions.actor, "llm")))
    .orderBy(desc(entityRevisions.createdAt));

  const out = new Map<string, Baseline>();
  for (const r of rows) {
    if (!out.has(r.entityId)) out.set(r.entityId, r); // 최신순이므로 처음 만난 행이 마지막 검토다.
  }
  return out;
}

/**
 * 전 절 잠금 = Pass D가 손댈 곳이 없다 → 후보에서 뺀다.
 *
 * 빼지 않으면 무한 재선정이 된다: 잠긴 절만 있는 엔티티는 Pass D가 아무것도 못 써서 이력을 남기지
 * 않고, 이력이 없으면 기준선이 갱신되지 않아 다음 회차에 같은 이유로 또 뽑힌다. 절이 아예 없거나
 * 한 절만 잠긴 경우는 **만들 수 있으므로** 후보로 남는다(잠기지 않은 절 = 빈 절도 쓸 자리다).
 * 판정은 `lockedAt` 하나만 본다 — `actor='user'`가 아니다(entity_sections 컬럼 주석).
 */
function allSectionsLocked(entry: EntitySectionEntry | undefined): boolean {
  if (entry === undefined) return false;
  return SECTION_KEYS.every((key) => entry[key]?.lockedAt != null);
}

async function candidatesOfKind(db: Db, kind: EntityKind): Promise<EnrichTarget[]> {
  const [linked, baselines] = await Promise.all([linkedEntities(db, kind), llmBaselines(db, kind)]);

  const gated: EnrichTarget[] = [];
  for (const e of linked) {
    const baseline = baselines.get(e.id);
    const seen = new Set(baseline?.reviewedPaperIds ?? []);
    const newPaperIds = e.paperIds.filter((p) => !seen.has(p));
    // 검토 이력이 없으면(첫 보강) 현행 버전이 이 엔티티를 본 적이 없다 — 버전 조건 쪽에서도 참이다.
    // (링크가 1편 이상이라 집합 조건으로도 걸리지만, 그 불변식에 기대지 않고 여기서 명시한다.)
    const staleVersion = baseline === undefined || baseline.passDVersion !== PASS_D_VERSION;
    if (newPaperIds.length === 0 && !staleVersion) continue;
    gated.push({ kind, id: e.id, slug: e.slug, name: e.name, newPaperIds, allPaperIds: e.paperIds });
  }
  if (gated.length === 0) return [];

  // 절 읽기는 loadEntitySections 하나만 거친다(schema.ts entity_sections 헤더의 계약). 배열을 넘겨
  // 후보 전량을 한 번에 — 엔티티마다 잠금을 조회하면 N+1이 된다.
  const sections = await loadEntitySections(db, kind, gated.map((g) => g.id));
  return gated.filter((g) => !allSectionsLocked(sections.get(g.id)));
}

/** 이번 회차의 보강 대상. 두 kind를 합쳐 순위를 매기고 limit(회차 예산)으로 자른다. */
export async function selectEnrichTargets(db: Db, limit: number): Promise<EnrichTarget[]> {
  const [methodTargets, taskTargets] = await Promise.all([
    candidatesOfKind(db, "method"),
    candidatesOfKind(db, "task"),
  ]);
  return rankEnrichTargets([...methodTargets, ...taskTargets], limit);
}
