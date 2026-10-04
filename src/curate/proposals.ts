/**
 * 큐레이터 제안의 목록·적용·무시·무시 되돌리기(개념 층 스펙 §3.2·§5 표 2행 · 코디네이터 판정 R1 · 2026-10-04 인박스 §2 concept 행).
 *
 * 제안은 두 갈래로 들어온다: ① 손실이 커서 애초에 자동으로 하지 않는 **split·discard**(K3) ② 안전장치
 * (사용자 흔적·cwc 쌍 — §3.2)가 **강등한 merge·rename**. 목록은 둘을 가르지 않고 `status='proposed'` 전부를
 * 싣는다. 적용도 가르지 않는다 — **가드를 다시 걸지 않는다**: 안전장치가 물은 것은 "자동으로 해도 되나"였고,
 * /status 카드에서 사람이 [적용]을 누른 것이 그 질문의 답이다.
 *
 * 목록의 `guard`(R15)는 T5가 강등 행 `evidence.guard`에 적은 값("user_touched"|"cwc_pair")이다 — /status 카드가
 * "왜 자동이 아니었나"를 그 값으로 말한다. 어휘 밖·형상 어긋남은 null(엉뚱한 문구를 쓰지 않는다).
 *
 * 적용의 쓰기:
 *   · merge → `mergeMethod(db, methodId, after.to)`(기존 프리미티브 그대로). **호출 전에** evidence를 만든다 —
 *     계산 자체는 T5가 export한 `collectMergeEvidence`(`./apply`)를 부른다(**R11: 계산은 한 벌, 사본 금지** —
 *     자동 적용과 사람 적용이 서로 다른 경계를 쓰면 되돌리기가 조용히 갈린다). 결과를 applied 행의
 *     `evidence`(paperIds·sectionKeys·aliasesAdded)에 적어야 되돌리기(src/curate/revert.ts)가 그대로 열린다.
 *     호출 뒤에는 from이 비어 무엇이 옮겨졌는지 알 수 없다. 그 함수는 null을 내지 않으므로 **to 부재·이미 병합된
 *     to 판정은 이쪽**이 먼저 한다(409).
 *   · rename → after.name을 적용하고 별칭은 **T5의 `renameAliases` 한 벌**로 계산한다(m2 — 현재 aliases ∪
 *     현재 이름 ∪ after.aliases − 새 이름). after.aliases를 그대로 박으면 적립 뒤 사람이 붙인 별칭과 옛 이름이
 *     사라진다(자동 경로는 처음부터 이 규칙이었다 — 두 경로가 같은 개명에서 다른 결과를 내면 안 된다).
 *   · split → after.into 각각을 **새 개념**으로(origin 'auto' · created_by 'user' — 사람이 누른 결과다 ·
 *     created_reason에 원장 id). paper_methods는 **update 이동**이라 source·quotes가 따라온다. 원 개념은
 *     링크가 0이면 status 'discarded'(카탈로그에서 내린다 — merged가 아니다: 흡수처가 없다).
 *   · discard → 링크 전량 삭제 + status 'discarded'.
 *   · 앵커(앵커 묶음 A10): merge는 병합 성공 직후 `moveAnchorEntity`로 앵커 행을 to로 옮기고 before에 `anchorMark`
 *     표지(apply.ts 한 벌) · discard와 링크 0이 된 split은 `dropAnchorEntity`로 행을 내리고 before에 `anchor: true`
 *     (되돌리기 불가 — 기록만).
 *   · 넷 다 원장 행을 `status='applied' · actor='user'`로 굳히고 `before`를 **적용 시점의 실제 값**으로
 *     덮어쓴다(제안 적립 시점의 before는 그 사이 사람이 고쳤으면 거짓이다 — 되돌리기가 그 거짓을 복원하면 안 된다).
 *     actor가 user가 되는 것은 부작용이 아니라 계약이다 — 안전장치 `userTouched`(§3.2)가 이 행을 사람 흔적으로
 *     읽어야 다음 회차 큐레이터가 이 개념을 자동 대상에서 뺀다.
 * 새 개념 slug는 **지역 함수**다 — 이 리포의 slugify는 모듈마다 자기 규칙의 지역 함수고(harvest-cwc.ts:124 도크,
 * wiki/slug.ts 머리주석이 재사용을 금한다), 충돌 사다리(base → base-2 → base-3)는 institutions/slug.ts 동형이다.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { methodRevisions, methods, paperMethods } from "@/db/schema";
import type { Db } from "@/db/client";
import { mergeMethod } from "@/notes/merge-method";
import { anchorMark, collectMergeEvidence, renameAliases } from "./apply"; // R11·m2·A10 — 계산은 apply.ts 한 벌, 여기선 부르기만 한다
import { dropAnchorEntity, moveAnchorEntity } from "@/anchors/store";
import { isUuid } from "@/lib/uuid";
import { pickFreeConceptSlug } from "@/notes/reserved-concept-slugs";

export type ProposalAction = "merge" | "rename" | "split" | "discard";
/** 왜 자동이 아니었나(R15) — T5가 강등 행 evidence.guard에 적는다. split·discard는 애초에 자동이 아니라 null. */
export type ProposalGuard = "user_touched" | "cwc_pair";

export type ProposalRow = {
  revisionId: string; methodId: string; methodName: string; methodSlug: string; // slug: 카드의 개념명 링크(audit A97)
  action: ProposalAction; reason: string | null; after: unknown;
  guard: ProposalGuard | null; createdAt: Date;
};
export type ProposalResult = { ok: true } | { ok: false; error: string; status: 404 | 409 };

export const PROPOSAL_NOT_FOUND = "해당 제안이 없습니다";
export const NOT_PROPOSED_ERROR = "제안 상태인 행만 적용·무시할 수 있습니다";
export const UNSUPPORTED_PROPOSAL_ERROR = "되돌리기 행은 적용 대상이 아닙니다";
export const MERGE_TARGET_INVALID = "병합 대상이 없거나 병합할 수 없는 개념입니다";
export const RENAME_NAME_MISSING = "적용할 이름이 없는 제안입니다";
export const EMPTY_SPLIT_ERROR = "분리 내용이 비어 있어 적용할 수 없습니다";

/** 강등 사유(R15) — evidence.guard가 어휘 안일 때만 싣는다. 배열·문자열·없는 키는 전부 null(카드가 엉뚱한 문구를 쓰지 않게). */
const PROPOSAL_GUARDS: readonly ProposalGuard[] = ["user_touched", "cwc_pair"];
function readGuard(evidence: unknown): ProposalGuard | null {
  if (evidence == null || typeof evidence !== "object" || Array.isArray(evidence)) return null;
  const g = (evidence as { guard?: unknown }).guard;
  return PROPOSAL_GUARDS.includes(g as ProposalGuard) ? (g as ProposalGuard) : null;
}

/** 원장 merge 행의 `after.to`(R8 정본 키) — 없거나 문자열이 아니면 null. `after.mergedIntoId`는 금지 키라 보지 않는다.
 *  인박스 개념 카드 로더(src/inbox/load-concept.ts)가 "무엇으로"를 풀 때 같은 함수를 쓴다(적용과 표시가 같은 키를 읽는다). */
export const readAfterTo = (after: unknown): string | null => {
  const to = (after as { to?: unknown } | null)?.to;
  return typeof to === "string" && to !== "" ? to : null;
};

/**
 * /status 제안 카드의 유일한 조회. **묵은 제안은 싣지 않는다**: 대상 개념이 그 사이 병합·폐기됐거나
 * (merge 제안이면) 흡수처 개념이 병합·폐기됐으면 [적용]은 어차피 409로 떨어지고 [무시]밖에 할 수 없다 —
 * 누를 수 없는 카드를 세우면 사람이 매 회차 같은 쓰레기를 치워야 한다. 큐레이터가 다음 회차에 최신 판단으로
 * 다시 낸다(T5 `already_proposed`가 보는 것은 `proposed`·`dismissed` 행이라, 화면에서 걸러진 묵은 카드도
 * 행 자체는 남아 재적립을 막는다 — 여과는 **표시** 층의 판단이다).
 */
export async function listProposals(db: Db): Promise<ProposalRow[]> {
  const rows = await db
    .select({
      revisionId: methodRevisions.id, methodId: methodRevisions.methodId, methodName: methods.name, methodSlug: methods.slug,
      action: methodRevisions.action, reason: methodRevisions.reason,
      after: methodRevisions.after, evidence: methodRevisions.evidence, createdAt: methodRevisions.createdAt,
    })
    .from(methodRevisions)
    .innerJoin(methods, eq(methods.id, methodRevisions.methodId))
    .where(and(eq(methodRevisions.status, "proposed"), eq(methods.status, "active")))
    .orderBy(desc(methodRevisions.createdAt));

  // merge 제안의 흡수처(after.to)도 살아 있어야 한다. jsonb를 SQL에서 `::uuid`로 캐스팅해 조인하지 않는
  // 이유는 원장 독해 규율이다(R8 — T6은 jsonb를 방어적으로 읽는다): 옛 초안이 남긴 uuid 아닌 `to` 한 개가
  // 질의 전체를 터뜨려 /status가 통째로 죽는다. 두 번째 조회 한 번으로 상태를 받아 JS에서 거른다.
  const toIds = Array.from(new Set(
    rows.filter((r) => r.action === "merge")
      .map((r) => readAfterTo(r.after))
      .filter((v): v is string => v != null && isUuid(v)),
  ));
  const aliveTo = new Set(
    toIds.length === 0 ? [] : (await db.select({ id: methods.id }).from(methods)
      .where(and(inArray(methods.id, toIds), eq(methods.status, "active")))).map((m) => m.id),
  );
  const targetAlive = (r: (typeof rows)[number]): boolean => {
    if (r.action !== "merge") return true;
    const to = readAfterTo(r.after);
    return to != null && aliveTo.has(to);
  };

  // 'revert'는 proposed로 적립되지 않는다(되돌리기는 즉시 applied) — 어휘를 좁히는 캐스트 한 줄로 끝낸다.
  // evidence는 ProposalRow에 그대로 싣지 않는다: 화면이 쓰는 것은 guard 한 칸이고, 나머지(paperIds…)는 카드의 몫이 아니다.
  return rows.filter(targetAlive).map(({ evidence, ...r }) => ({
    ...r, action: r.action as ProposalAction, guard: readGuard(evidence),
  }));
}

/**
 * 제안 행 하나를 잠그고 상태를 확인한다 — 적용·무시가 같은 술어를 쓴다(화면과 서버가 같은 말을 한다).
 * `for("update")`가 술어의 절반이다: 카드의 [적용]을 두 번 누르면 두 트랜잭션이 같은 행을 읽는데, 잠그지
 * 않으면 둘 다 'proposed'를 보고 둘 다 적용한다(분리는 자식 개념이 두 벌 생기고 병합은 두 번째가 mergeMethod의
 * "from이 active가 아님(status=merged)"으로 떨어진다). 잠그면 둘째는 첫째의 커밋을 기다렸다가 'applied'를 읽고 409로 착지한다.
 */
async function loadProposal(tx: Db, revisionId: string) {
  const [row] = await tx.select().from(methodRevisions).where(eq(methodRevisions.id, revisionId)).limit(1).for("update");
  return row ?? null;
}

/** 개념 slug 규칙 — 지역 함수(머리주석). 규칙은 harvest-cwc.ts benchmarkSlug 동형(소문자·비영숫자→대시·양끝 정리). */
function methodSlugBase(name: string): string {
  const base = name.normalize("NFC").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return base === "" ? "concept" : base;
}

/** 충돌 사다리 base → base-2 → base-3 … — 사다리는 개념 slug 한 벌(pickFreeConceptSlug — 예약어 proposals 등도 점유로 본다).
 *  점유 집합은 호출자가 넘긴다. */
function pickMethodSlug(name: string, taken: ReadonlySet<string>): string {
  return pickFreeConceptSlug(methodSlugBase(name), taken);
}

/** split 제안의 after(T5 소유 형상) — 이름이 빈 조각·paperIds 아닌 값은 버린다.
 *  인박스 개념 카드 로더가 조각 목록을 그릴 때 같은 함수를 쓴다(적용이 만들 조각과 카드가 보여 주는 조각이 같다). */
export function parseSplitInto(after: unknown): { name: string; paperIds: string[] }[] {
  const into = (after as { into?: unknown } | null)?.into;
  if (!Array.isArray(into)) return [];
  const out: { name: string; paperIds: string[] }[] = [];
  for (const raw of into) {
    const part = raw as { name?: unknown; paperIds?: unknown };
    if (typeof part?.name !== "string" || part.name.trim() === "") continue;
    const paperIds = Array.isArray(part.paperIds) ? part.paperIds.filter((x): x is string => typeof x === "string") : [];
    out.push({ name: part.name.trim(), paperIds });
  }
  return out;
}

export async function applyProposal(db: Db, revisionId: string): Promise<ProposalResult> {
  if (!isUuid(revisionId)) return { ok: false, status: 404, error: PROPOSAL_NOT_FOUND };
  return db.transaction(async (tx): Promise<ProposalResult> => {
    const row = await loadProposal(tx, revisionId);
    if (!row) return { ok: false, status: 404, error: PROPOSAL_NOT_FOUND };
    if (row.status !== "proposed") return { ok: false, status: 409, error: NOT_PROPOSED_ERROR };
    // 안전장치(§3.2)를 **다시 걸지 않는다**(R1) — 그 질문의 답이 사람의 [적용] 클릭이다. 'revert'만 대상 밖.
    if (row.action === "revert") return { ok: false, status: 409, error: UNSUPPORTED_PROPOSAL_ERROR };

    const [target] = await tx.select().from(methods).where(eq(methods.id, row.methodId)).limit(1);
    if (!target) return { ok: false, status: 404, error: PROPOSAL_NOT_FOUND }; // cascade라 정상 경로엔 없다

    if (row.action === "merge") {
      const to = readAfterTo(row.after);
      if (to == null || to === row.methodId) {
        return { ok: false, status: 409, error: MERGE_TARGET_INVALID };
      }
      // collectMergeEvidence(T5)는 null을 내지 않는다 — 대상이 쓸 수 있는 개념인지는 여기서 먼저 가른다(D-T6-10).
      // 양쪽 다 **active**여야 한다(최종 리뷰 M1 — mergeMethod의 같은 가드와 한 쌍): 구 코드는 to의
      // `merged`만 봐서 `discarded` to로 병합이 통과했고, from(= 이 제안의 대상)이 그 사이 폐기·병합됐는지는
      // 아예 안 봤다. mergeMethod가 뒤에서 어차피 막지만 여기서 먼저 가르는 이유는 어휘다 — 화면은
      // 409 MERGE_TARGET_INVALID 한 문장을 읽는다(프리미티브의 내부 문구가 아니라).
      if (target.status !== "active") return { ok: false, status: 409, error: MERGE_TARGET_INVALID };
      const [toRow] = await tx.select().from(methods).where(eq(methods.id, to)).limit(1);
      if (!toRow || toRow.status !== "active") return { ok: false, status: 409, error: MERGE_TARGET_INVALID };
      // **호출 전에** — 뒤에는 from이 비어 무엇이 옮겨졌는지 알 수 없다. 계산은 T5의 한 벌을 그대로 쓴다(R11).
      const evidence = await collectMergeEvidence(tx, row.methodId, to);
      // 트랜잭션 안에서 부르면 savepoint다(기관 rebuild 선례) — mergeMethod는 자기 transaction을 연다.
      const merged = await mergeMethod(tx, row.methodId, to);
      if (!merged.ok) return { ok: false, status: 409, error: MERGE_TARGET_INVALID };
      const anchorMove = await moveAnchorEntity(tx, "method", row.methodId, to); // 병합 성공 직후(apply.ts와 같은 순서 규칙 — R20)
      // R8 형상 + D-T6-9(값은 적용 시점의 실제 값). after의 toName도 여기서 굳힌다 — 제안 행의 toName은
      // 적립 시점의 이름이라 그 사이 개명됐으면 거짓이고, T9 라벨이 그것을 읽는다.
      await tx.update(methodRevisions)
        .set({
          status: "applied", actor: "user",
          before: { fromName: target.name, fromSlug: target.slug, toName: toRow.name, ...anchorMark(anchorMove) },
          after: { to, toName: toRow.name },
          evidence,
        })
        .where(eq(methodRevisions.id, row.id));
      return { ok: true };
    }

    // merge 밖 세 갈래의 before — rename은 R8 형상 {name, aliases}, split·discard는 R8이 정한 형상이 없어
    // {name, aliases, status}를 남긴다(되돌리기 대상이 아니라 읽는 곳도 없다). 값은 전부 **적용 시점**의 것이다.
    const before = row.action === "rename"
      ? { name: target.name, aliases: target.aliases ?? [] }
      : { name: target.name, aliases: target.aliases ?? [], status: target.status };

    let droppedAnchor = false; // discard·링크 0 split이 앵커를 내렸는가 → before.anchor 표지
    if (row.action === "rename") {
      const after = (row.after ?? {}) as { name?: unknown; aliases?: unknown };
      if (typeof after.name !== "string" || after.name.trim() === "") {
        return { ok: false, status: 409, error: RENAME_NAME_MISSING };
      }
      const proposed = Array.isArray(after.aliases) ? after.aliases.filter((a): a is string => typeof a === "string") : [];
      // 별칭 계산은 자동 경로와 **같은 한 벌**이다(m2 — T5의 renameAliases). 구 코드는 after.aliases를
      // 그대로 박아, 적립 뒤 사람이 붙인 별칭과 **옛 이름**이 통째로 사라졌다(딥링크가 죽고 다음 회차가
      // 같은 개명을 다시 제안한다). 값은 `before`와 같은 **적용 시점**의 실물에서 읽는다.
      const name = after.name.trim();
      const aliases = renameAliases(target, { name, aliases: proposed });
      await tx.update(methods).set({ name, aliases }).where(eq(methods.id, row.methodId));
    } else if (row.action === "split") {
      const into = parseSplitInto(row.after);
      if (into.length === 0) return { ok: false, status: 409, error: EMPTY_SPLIT_ERROR };

      // slug 점유는 트랜잭션 시작 시점의 전량 + 이번에 만든 것(사다리가 자기들끼리도 충돌하지 않게).
      const taken = new Set((await tx.select({ slug: methods.slug }).from(methods)).map((m) => m.slug));
      for (const part of into) {
        const slug = pickMethodSlug(part.name, taken);
        taken.add(slug);
        const [created] = await tx.insert(methods).values({
          name: part.name, slug, origin: "auto", status: "active", aliases: [],
          createdBy: "user", createdReason: `분리 제안 적용 #${row.id}`,
          // firstPaperId는 null — paperIds의 순서는 LLM이 준 순서라 "처음 나온 논문"이 아니다(없던 인과 금지).
        }).returning({ id: methods.id });
        // 도달 불가 — insert…returning이 0행을 낼 수 없다. `ok:false`로 돌아가면 호출자는 409를 받는데
        // 트랜잭션은 커밋돼 앞 조각의 자식 개념·링크 이동이 남는다("거절했다고 말하면서 반쯤 쪼갠" 상태).
        // throw만이 그 쓰기를 물린다.
        if (!created) throw new Error("분리 자식 개념 insert가 0행을 돌려줬다");

        for (const paperId of part.paperIds) {
          // update 이동 — source·quotes가 따라온다. 원 개념에 그 링크가 없으면 0행(건너뜀).
          await tx.update(paperMethods).set({ methodId: created.id }).where(and(
            eq(paperMethods.paperId, paperId), eq(paperMethods.methodId, row.methodId),
          ));
        }
      }
      const left = await tx.select({ paperId: paperMethods.paperId }).from(paperMethods)
        .where(eq(paperMethods.methodId, row.methodId));
      if (left.length === 0) {
        // 흡수처가 없으니 merged가 아니라 discarded다(§3.2 — 카탈로그에서 내린다).
        await tx.update(methods).set({ status: "discarded" }).where(eq(methods.id, row.methodId));
        droppedAnchor = await dropAnchorEntity(tx, "method", row.methodId); // discarded 개념은 앵커일 수 없다
      }
    } else {
      await tx.delete(paperMethods).where(eq(paperMethods.methodId, row.methodId));
      await tx.update(methods).set({ status: "discarded" }).where(eq(methods.id, row.methodId));
      droppedAnchor = await dropAnchorEntity(tx, "method", row.methodId);
    }

    // actor='user'는 계약이다 — userTouched(§3.2)가 이 행을 사람 흔적으로 읽는다(머리주석).
    await tx.update(methodRevisions)
      .set({ status: "applied", actor: "user", before: droppedAnchor ? { ...before, anchor: true } : before })
      .where(eq(methodRevisions.id, row.id));
    return { ok: true };
  });
}

export async function dismissProposal(db: Db, revisionId: string): Promise<ProposalResult> {
  if (!isUuid(revisionId)) return { ok: false, status: 404, error: PROPOSAL_NOT_FOUND };
  return db.transaction(async (tx): Promise<ProposalResult> => {
    const row = await loadProposal(tx, revisionId);
    if (!row) return { ok: false, status: 404, error: PROPOSAL_NOT_FOUND };
    if (row.status !== "proposed") return { ok: false, status: 409, error: NOT_PROPOSED_ERROR };
    // action을 가리지 않는다 — 강등된 merge·rename 제안도 치울 수 있어야 /status가 비워진다(머리주석).
    await tx.update(methodRevisions).set({ status: "dismissed" }).where(eq(methodRevisions.id, row.id));
    return { ok: true };
  });
}

export const NOT_DISMISSED_ERROR = "무시한 제안만 되돌릴 수 있습니다";
export const CONCEPT_NOT_ACTIVE_ERROR = "그 사이 개념이 병합·폐기돼 제안을 되살릴 수 없습니다";
export const MERGE_TARGET_GONE_ERROR = "그 사이 병합 대상 개념이 병합·폐기돼 제안을 되살릴 수 없습니다";

/**
 * 무시 되돌리기(2026-10-04 인박스 스펙 §2 concept 행 "무시 → 되돌림(신설)") — dismissed → proposed. 인박스 최근 결정의
 * [되돌리기]가 부른다. 가드 셋: dismissed가 아니면 409(무시하지 않은 행·이미 되살린 행·적용된 행), 그 사이 대상 개념이
 * active가 아니게 됐으면 409, 병합 제안의 흡수처(after.to)가 active가 아니면 409(어느 쪽이든 되살려도 listProposals가 걸러
 * 카드가 서지 않고 [적용]은 어차피 409다 — 거짓 성공·유령 제안을 내지 않는다).
 * 적용·무시와 같은 잠금 술어(loadProposal — FOR UPDATE)를 쓴다.
 */
export async function undismissProposal(db: Db, revisionId: string): Promise<ProposalResult> {
  if (!isUuid(revisionId)) return { ok: false, status: 404, error: PROPOSAL_NOT_FOUND };
  return db.transaction(async (tx): Promise<ProposalResult> => {
    const row = await loadProposal(tx, revisionId);
    if (!row) return { ok: false, status: 404, error: PROPOSAL_NOT_FOUND };
    if (row.status !== "dismissed") return { ok: false, status: 409, error: NOT_DISMISSED_ERROR };
    const [target] = await tx.select({ status: methods.status }).from(methods).where(eq(methods.id, row.methodId)).limit(1);
    if (!target || target.status !== "active") return { ok: false, status: 409, error: CONCEPT_NOT_ACTIVE_ERROR };
    // 병합 제안은 흡수처도 살아 있어야 한다 — listProposals의 targetAlive와 같은 술어(되살려도 목록이 걸러 카드가 서지 않는
    // 유령 제안을 만들지 않는다).
    if (row.action === "merge") {
      const to = readAfterTo(row.after);
      const [toRow] = to != null && isUuid(to)
        ? await tx.select({ status: methods.status }).from(methods).where(eq(methods.id, to)).limit(1)
        : [];
      if (!toRow || toRow.status !== "active") return { ok: false, status: 409, error: MERGE_TARGET_GONE_ERROR };
    }
    await tx.update(methodRevisions).set({ status: "proposed" }).where(eq(methodRevisions.id, row.id));
    return { ok: true };
  });
}
