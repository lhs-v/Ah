// 큐레이터 적용(개념 층 스펙 §3.2·§3.3) — 판정(CurateDecision) → DB 변경 + method_revisions 원장.
//
// 자동/제안의 갈림은 스펙 K3 하나다: **되돌릴 수 있는 것만 자동으로 한다.** merge·rename은 원장의
// before/evidence로 완전 복구되므로 바로 적용하고, split·discard는 손실이 커서(새 개념 생성·링크
// 재배분·링크 삭제) 언제나 status='proposed'로만 적는다 — 적용은 사람이 /status에서 누른다(T6).
//
// 강등된 제안 행은 **T6이 그대로 집어 적용한다**(skeleton T6 R1 — applyProposal merge는
// `mergeMethod(methodId, after.to)`, rename은 after.name·after.aliases를 쓴다). 그래서 강등 행의
// after는 "그때 하려던 것"을 재계산 없이 실행할 수 있는 완전한 값이어야 한다 — proposed와 applied가
// 같은 before/after 모양을 쓰는 이유가 이것이다(강등은 지연이지 다른 동작이 아니다).
//
// 강등 조건(자동 → 제안):
//   · userTouched(from|대상) — 사람 손길(guards.ts 3조건)
//   · merge인데 from·to가 **둘 다 origin='cwc'** — CWC 어휘 보존. cwc는 우리가 만든 이름이 아니라
//     외부 카탈로그의 어휘라, LLM이 둘을 같다고 본다고 해서 한쪽을 지우면 재수확이 그것을 되살리고
//     병합이 회차마다 되풀이된다(어휘의 주인이 우리가 아니다).
//
// ⚠ **강등 판정을 거치는 동작은 merge의 from과 rename뿐이다** — split·discard는 K3로 **언제나** 제안이라
// 물어볼 것이 없고(자동 경로가 없는 동작에 게이트를 달면 "게이트가 참이면 달라지는 게 있다"는 거짓
// 신호가 원장에 남는다), 그래서 그 두 갈래는 `userTouched`를 부르지도 않고 `evidence`에 `guard`를
// 싣지도 않는다(`evidence: {}`). merge에서 보는 것도 **사라지는 쪽(from)뿐**이다: to는 이 병합으로
// 아무것도 잃지 않고(링크·절·별칭을 받기만 한다) 사람이 쓴 절은 to 우선 규칙으로 그대로 남는다 —
// to를 게이트에 넣으면 "잘 큐레이션된 정본에는 파편을 못 붙인다"가 되어 수확이 통째로 막힌다.
//
// 한 회차에 **병합 체인은 세우지 않는다**(A→B 뒤의 B→C). 체인의 뒤쪽은 방금 정본이 된 개념을 다시
// 죽이는 것이라, 앞 병합의 되돌리기가 "B는 살아 있다"를 전제로 만들어 둔 증거와 어긋난다(B를 되살려도
// 그 B는 이미 C로 옮겨간 뒤다). 직전 회차에 to였던 id가 뒤 항목의 from으로 나오면 `round_duplicate`로
// 버리고 다음 회차에 다시 묻는다. A→B·C→B(여러 파편을 한 정본으로)는 **무영향**이다 — 막는 것은
// "이번에 to였던 것이 다시 from이 되는 것"뿐이다.
//
// 같은 제안을 **쌓지 않는다**: proposed 행을 넣기 전에 같은 (methodId, action, merge면 after.to ·
// rename이면 after.name)의 `status IN ('proposed','dismissed')` 행이 이미 있으면 `already_proposed`로
// 건너뛴다. 큐레이터는 주기 잡으로 계속 도는데 강등 조건(사람 손길·cwc 쌍)은 사람이 치우기 전까지 바뀌지
// 않아, 이것이 없으면 /status 제안 카드가 회차마다 같은 내용으로 한 장씩 늘어난다(T6 listProposals가
// 읽는 것이 바로 그 행들이다). **dismissed까지 보는 것이 최종 리뷰 m3**다: [무시]는 "이 제안은 하지
// 마라"는 사람의 답인데 proposed만 보면 다음 회차가 같은 제안을 그대로 다시 내, 사람이 치워도 치워도
// 돌아온다(무시는 영구 억제 — 마음이 바뀌면 사람이 직접 병합·개명한다).
//
// 회차 규칙: 같은 개념 id가 두 동작에 걸리면 **첫 동작만**(스펙 §3.2). 파서도 같은 규칙을 걸지만
// 여기서 다시 거는 이유는, 이 함수가 파서를 거치지 않은 결정(테스트·T6 재적용 경로)도 받기 때문이다.
// 대상 id는 merge의 **from**이다(to는 세지 않는다 — A→B와 C→B처럼 여러 파편을 한 정본으로 모으는
// 것이 큐레이션의 가장 흔한 모양이라, to를 세면 그 정상 경로가 통째로 막힌다).
//
// evidence는 **mergeMethod 호출 전에** 모은다 — 링크·절이 옮겨진 뒤에는 from이 비어 있어 되돌리기가
// 복원할 좌표(이관한 paper_id·실제로 옮겨진 절 키·추가된 별칭)를 영영 만들 수 없다. 그 계산은
// `collectMergeEvidence` **하나**이고(R11) 여기서도 그것을 부른다 — T6 `applyProposal`(사람이 누른
// 제안 적용)이 같은 함수를 import한다. 자동 경로와 제안 경로가 서로 다른 사본을 쓰면 되돌리기가
// 어느 경로로 병합됐느냐에 따라 다르게 동작한다.
//
// 증거 수집 + 병합 + 원장을 **한 트랜잭션**으로 묶는다 — 원장 없는 병합은 되돌릴 수 없는 병합이다.
// `mergeMethod`가 자기 트랜잭션을 여는 중첩이 되지만, 드리즐이 그것을 savepoint로 내려 준다(PGlite
// 실측 확인).
//
// 원장 jsonb 형상은 **skeleton 판정 R8이 정본**이다(이 모듈은 그 형상을 쓰는 쪽이다):
//   merge applied/proposed  before={fromName, fromSlug, toName} · after={to, toName}
//     └ applied면 앵커 표지가 붙을 수 있다: anchor(from이 앵커였다) · anchorTo(to도 앵커라 from 행이 빠졌다).
//       앵커가 아니었으면 키 자체가 없다(구 형상과 동일). 되돌리기(revert.ts ⑤)가 이 둘로 갈래를 고른다.
//   rename applied/proposed before={name, aliases} · after={name, aliases} · evidence {} / {guard}
//   split proposed          after={into:[{name, paperIds}]}
//   discard proposed        after={}            ← 무엇을 하려는지는 action이, 왜는 reason이 든다
// `after.mergedIntoId`는 쓰지 않는다(R8 금지 키 — T9 라벨은 `after.toName`을 읽는다). `fromSlug`는
// 되돌리기가 사라진 페이지를 되살릴 좌표라 이름과 함께 남긴다.
//
// **적용 시점 active 가드**(묶음 분리 사이클): rename·split·discard는 대상이 지금 active일 때만
// 손댄다(`not_active`). 회차가 묶음마다 호출 하나로 갈리면서 생긴 자리다 — 앞 호출(쌍)이 병합해 죽인
// 개념이 뒤 호출의 카드에 그대로 남아 있을 수 있고, 그 카드로 온 결정은 이미 없는 개념에 대한 것이다.
// merge는 `mergeMethod`가 이미 from·to의 상태를 보고 거절하므로(merge_failed) 여기서 다시 보지 않는다.
//
// skipped.why 어휘 6개: "round_duplicate" · "missing" · "not_active" · "rename_noop" ·
// "already_proposed" · `merge_failed:<error>`.
import { and, asc, eq, inArray } from "drizzle-orm";
import { entitySections, methodRevisions, methods, paperMethods } from "@/db/schema";
import type { Db } from "@/db/client";
import { mergeMethod } from "@/notes/merge-method";
import { moveAnchorEntity } from "@/anchors/store";
import { userTouched } from "./guards";
import type { CurateDecision } from "./parse";

export type CurateApplyReport = {
  merged: number;
  renamed: number;
  proposed: number;
  skipped: { id: string; why: string }[];
};

export type MergeEvidence = { paperIds: string[]; sectionKeys: string[]; aliasesAdded: string[] };

/**
 * mergeMethod가 **실제로 옮길** 것만 골라 원장 evidence를 만든다(R11 — 리포에 이 계산은 한 벌이다.
 * 여기 export된 것을 자동 경로(아래 applyCurateDecision)와 제안 적용 경로(T6 `applyProposal`)가
 * 함께 쓴다. 사본을 두면 "무엇이 옮겨졌는가"의 정의가 경로마다 갈리고, 되돌리기는 그 정의를 그대로
 * 역재생하므로 곧 복구 결과가 갈린다).
 *
 * 반드시 `mergeMethod` **호출 전에** 부른다 — 호출 뒤에는 from이 비어 무엇이 옮겨졌는지 알 수 없다.
 * 규칙은 merge-method.ts 본문과 대칭이다(넓게 실으면 되돌릴 때 to의 원래 자산이 from으로 끌려간다):
 *   · 링크: to가 이미 그 논문을 갖고 있으면 from 행은 **버려진다**(onConflictDoNothing 뒤 삭제) — 이관이 아니다.
 *   · 절: to에 같은 키가 있으면 from 절이 버려진다(to 우선) — 실제로 옮겨지는 키만 싣는다.
 *   · 별칭: to가 이미 갖던 이름은 "추가"가 아니다.
 * 정렬을 거는 것은 원장 비교(테스트·화면 diff)를 안정시키기 위함이다.
 *
 * 첫 인자는 `Db`지만 드리즐 **트랜잭션 핸들(`tx`)도 그대로 받는다**(`PgTransaction`이 `PgDatabase`의
 * 하위형 — `src/db/client.ts`). to가 없거나 이미 merged인지는 여기서 판정하지 않는다: 그 거절은
 * `mergeMethod`가 하고(`"to가 active가 아님(status=…)"`), 이 함수는 호출부가 이미 존재를 확인한 두 id의
 * 차집합만 센다(행이 없으면 빈 증거 — 어차피 뒤이은 mergeMethod가 거절해 원장이 남지 않는다).
 */
export async function collectMergeEvidence(db: Db, fromId: string, toId: string): Promise<MergeEvidence> {
  const [from] = await db.select().from(methods).where(eq(methods.id, fromId));
  const [to] = await db.select().from(methods).where(eq(methods.id, toId));
  if (!from || !to) return { paperIds: [], sectionKeys: [], aliasesAdded: [] };

  const toLinks = new Set((await db.select({ paperId: paperMethods.paperId }).from(paperMethods)
    .where(eq(paperMethods.methodId, toId))).map((l) => l.paperId));
  const paperIds = (await db.select({ paperId: paperMethods.paperId }).from(paperMethods)
    .where(eq(paperMethods.methodId, fromId)).orderBy(asc(paperMethods.paperId)))
    .map((l) => l.paperId).filter((id) => !toLinks.has(id));

  // 다형 표라 entityKind='method'를 반드시 건다(merge-method.ts의 같은 계약 — 같은 uuid를 쓰는
  // task/benchmark의 절을 끌어오면 안 된다).
  const sectionKeysOf = async (id: string): Promise<string[]> =>
    (await db.select({ key: entitySections.sectionKey }).from(entitySections)
      .where(and(eq(entitySections.entityKind, "method"), eq(entitySections.entityId, id)))
      .orderBy(asc(entitySections.sectionKey))).map((s) => s.key);
  const toKeys = new Set(await sectionKeysOf(toId));
  const sectionKeys = (await sectionKeysOf(fromId)).filter((k) => !toKeys.has(k));

  const had = new Set(to.aliases ?? []);
  const aliasesAdded = Array.from(new Set(
    [from.slug, from.name, ...(from.aliases ?? [])].filter((a) => a !== "" && !had.has(a)),
  ));

  return { paperIds, sectionKeys, aliasesAdded };
}

/**
 * 개명 뒤의 aliases — **계산은 한 벌**이다(최종 리뷰 m2 · collectMergeEvidence와 같은 규율).
 * 자동 경로(아래 rename 갈래)와 제안 적용 경로(T6 `applyProposal`)가 이 함수를 함께 쓴다: 구 코드의
 * 제안 경로는 `after.aliases`를 **그대로** 개념에 박아, 그 사이 사람이 붙인 별칭과 **옛 이름**이 통째로
 * 사라졌다(옛 이름이 별칭에 남아야 딥링크가 살고 다음 회차가 같은 개명을 다시 제안하지 않는다).
 *
 * 규칙: `current.aliases ∪ {current.name} ∪ next.aliases − {next.name}`(빈 문자열 제거·중복 제거,
 * 순서는 첫 등장 순). 자기 자신의 별칭은 만들지 않는다 — LLM이 새 이름을 aliases에 되풀이해도 그렇다.
 */
export function renameAliases(
  current: { name: string; aliases: string[] | null },
  next: { name: string; aliases: string[] },
): string[] {
  return Array.from(new Set(
    [...(current.aliases ?? []), current.name, ...next.aliases].filter((a) => a !== "" && a !== next.name),
  ));
}

/**
 * 병합이 앵커에 한 일(`moveAnchorEntity` 결과) → 원장 before 표지(앵커 묶음 A10). **계산은 한 벌**이다 —
 * 자동 경로(아래)와 사람 적용 경로(proposals.ts `applyProposal`)가 함께 쓴다(R11 규율: 사본이 갈리면 되돌리기가
 * 병합 경로마다 달라진다). 앵커가 아니었으면 빈 객체라 before가 구 R8 형상 그대로다.
 */
export function anchorMark(move: "moved" | "dropped" | "none"): { anchor?: true; anchorTo?: true } {
  if (move === "moved") return { anchor: true };
  if (move === "dropped") return { anchor: true, anchorTo: true };
  return {};
}

export async function applyCurateDecision(db: Db, d: CurateDecision): Promise<CurateApplyReport> {
  const report: CurateApplyReport = { merged: 0, renamed: 0, proposed: 0, skipped: [] };
  const acted = new Set<string>();
  /** 이번 회차에 이미 한 동작이 걸린 개념인가(첫 동작만 — 스펙 §3.2). */
  const duplicate = (id: string): boolean => {
    if (!acted.has(id)) { acted.add(id); return false; }
    report.skipped.push({ id, why: "round_duplicate" });
    return true;
  };
  const load = async (id: string) => (await db.select().from(methods).where(eq(methods.id, id)))[0] ?? null;
  /** 이번 회차에 **병합 대상(to)이 된** 개념. 뒤 항목의 from이 여기 있으면 체인이라 버린다(머리주석). */
  const mergedTargets = new Set<string>();

  /**
   * 같은 제안이 이미 /status에서 사람을 기다리고 있는가(머리주석 "같은 제안을 쌓지 않는다").
   * 동일성의 키는 (methodId, action) + `same`이 보는 after의 한 조각이다 — merge는 `after.to`,
   * rename은 `after.name`. split·discard는 구별자가 없다: 같은 개념에 대기 중인 같은 action 제안이
   * 하나라도 있으면 새로 쌓지 않는다(한 개념의 분해·폐기 제안이 여러 장 떠 있어 봐야 사람이 고를 수
   * 있는 것은 어차피 하나다). 대조 상태는 `proposed`(대기)와 `dismissed`(사람이 무시함) 둘이다 — m3.
   */
  const alreadyProposed = async (
    methodId: string,
    action: "merge" | "rename" | "split" | "discard",
    same: (after: Record<string, unknown>) => boolean,
  ): Promise<boolean> => {
    const rows = await db.select({ after: methodRevisions.after }).from(methodRevisions)
      .where(and(
        eq(methodRevisions.methodId, methodId),
        eq(methodRevisions.action, action),
        // 대기 중인 제안(proposed)뿐 아니라 **사람이 무시한 제안(dismissed)도** 억제한다(최종 리뷰 m3).
        // [무시]는 "이 제안은 하지 마라"는 답인데, 구 코드는 proposed만 봐서 다음 회차가 같은 제안을
        // 그대로 다시 냈다 — 강등 조건(사람 손길·cwc 쌍)은 사람이 치우기 전까지 안 바뀌므로 카드가
        // 치워도 치워도 돌아온다. 무시는 영구 억제고, 마음이 바뀌면 사람이 직접 병합·개명하면 된다.
        inArray(methodRevisions.status, ["proposed", "dismissed"]),
      ));
    return rows.some((r) => same((r.after ?? {}) as Record<string, unknown>));
  };

  // ── merge ────────────────────────────────────────────────────────────────
  for (const m of d.merge) {
    if (duplicate(m.from)) continue;
    // 체인 차단 — 방금 정본이 된 개념(to)을 같은 회차에 다시 죽이지 않는다(머리주석).
    if (mergedTargets.has(m.from)) { report.skipped.push({ id: m.from, why: "round_duplicate" }); continue; }
    const from = await load(m.from);
    const to = await load(m.to);
    // skipped의 id는 **언제나 from**이다 — 없는 쪽이 to여도 그렇다. 이 회차가 손대려던 개념이 from이고,
    // 원장·화면이 동작의 대상으로 세는 것도 from이다(methodRevisions.methodId와 같은 축).
    if (!from || !to) { report.skipped.push({ id: m.from, why: "missing" }); continue; }

    // 게이트는 사라지는 쪽(from)만 본다 — to는 받기만 하므로 잃을 것이 없다(머리주석).
    const guard = (await userTouched(db, m.from))
      ? "user_touched"
      : from.origin === "cwc" && to.origin === "cwc"
        ? "cwc_pair"
        : null;
    if (guard) {
      if (await alreadyProposed(m.from, "merge", (a) => a.to === to.id)) {
        report.skipped.push({ id: m.from, why: "already_proposed" });
        continue;
      }
      await db.insert(methodRevisions).values({
        methodId: m.from, action: "merge", status: "proposed", actor: "llm",
        // R8 — 강등 행도 applied와 **같은 모양**이라 T6이 재계산 없이 그대로 적용한다.
        before: { fromName: from.name, fromSlug: from.slug, toName: to.name },
        after: { to: to.id, toName: to.name },
        reason: m.reason, evidence: { guard },
      });
      report.proposed++;
      continue;
    }

    // 증거 수집 + 병합 + 원장을 한 트랜잭션으로 — 원장 없는 병합은 되돌릴 수 없는 병합이다.
    // (mergeMethod는 자기 트랜잭션을 여는데, 중첩은 savepoint로 내려간다.)
    const outcome = await db.transaction(async (tx) => {
      // R11 — 증거 계산은 이 모듈의 collectMergeEvidence 한 벌이다(T6도 같은 함수를 부른다).
      // 트랜잭션 핸들을 그대로 넘긴다: 병합 직전 상태를 같은 스냅샷에서 읽어야 한다.
      const evidence = await collectMergeEvidence(tx, m.from, m.to);
      const res = await mergeMethod(tx, m.from, m.to);
      if (!res.ok) return { ok: false as const, error: res.error };
      // 앵커 이전(A10 · R20)은 병합 **성공 직후**다 — 위 실패 갈래는 throw가 아니라 return이라 트랜잭션이 커밋된다.
      // 앞에 두면 merge_failed 회차에 병합 없이 앵커만 to로 옮겨진다.
      const anchorMove = await moveAnchorEntity(tx, "method", m.from, m.to);
      await tx.insert(methodRevisions).values({
        methodId: m.from, action: "merge", status: "applied", actor: "llm",
        before: { fromName: from.name, fromSlug: from.slug, toName: to.name, ...anchorMark(anchorMove) },
        after: { to: to.id, toName: to.name },
        reason: m.reason, evidence,
      });
      return { ok: true as const };
    });
    if (!outcome.ok) { report.skipped.push({ id: m.from, why: `merge_failed:${outcome.error}` }); continue; }
    mergedTargets.add(m.to);
    report.merged++;
  }

  // ── rename ───────────────────────────────────────────────────────────────
  for (const r of d.rename) {
    if (duplicate(r.id)) continue;
    const m = await load(r.id);
    if (!m) { report.skipped.push({ id: r.id, why: "missing" }); continue; }
    // 죽은 개념의 개명은 아무 데도 보이지 않는다(merged는 리다이렉트·discarded는 404) — 머리주석의 가드.
    if (m.status !== "active") { report.skipped.push({ id: r.id, why: "not_active" }); continue; }
    if (m.name === r.name) { report.skipped.push({ id: r.id, why: "rename_noop" }); continue; }

    const oldAliases = m.aliases ?? [];
    // 옛 이름을 별칭으로 보존(딥링크·재제안 차단 — mergeMethod의 alias 흡수와 같은 목적). 계산은
    // `renameAliases` 한 벌이다(m2) — T6의 제안 적용도 같은 함수를 부른다.
    const nextAliases = renameAliases(m, { name: r.name, aliases: r.aliases });

    if (await userTouched(db, r.id)) {
      if (await alreadyProposed(r.id, "rename", (a) => a.name === r.name)) {
        report.skipped.push({ id: r.id, why: "already_proposed" });
        continue;
      }
      await db.insert(methodRevisions).values({
        methodId: r.id, action: "rename", status: "proposed", actor: "llm",
        before: { name: m.name, aliases: oldAliases }, after: { name: r.name, aliases: nextAliases },
        reason: r.reason, evidence: { guard: "user_touched" },
      });
      report.proposed++;
      continue;
    }

    await db.transaction(async (tx) => {
      await tx.update(methods).set({ name: r.name, aliases: nextAliases }).where(eq(methods.id, r.id));
      await tx.insert(methodRevisions).values({
        methodId: r.id, action: "rename", status: "applied", actor: "llm",
        before: { name: m.name, aliases: oldAliases }, after: { name: r.name, aliases: nextAliases },
        reason: r.reason, evidence: {}, // R8 — applied의 evidence는 빈 객체(강등 행만 {guard}를 싣는다)
      });
    });
    report.renamed++;
  }

  // ── split·discard — 언제나 제안(K3). before는 현재 상태, after는 LLM 제안 그대로(T6가 읽는다). ──
  // 이 두 갈래는 자동 경로가 없어 **강등 판정(userTouched)을 아예 거치지 않는다** — 그래서 evidence는
  // 빈 객체다(강등이 아닌 제안에 `guard`를 실으면 "사람 손길 때문에 제안이 됐다"는 거짓이 남는다).
  for (const s of d.split) {
    if (duplicate(s.id)) continue;
    const m = await load(s.id);
    if (!m) { report.skipped.push({ id: s.id, why: "missing" }); continue; }
    if (m.status !== "active") { report.skipped.push({ id: s.id, why: "not_active" }); continue; }
    // split·discard는 구별자가 없어 개념 단위로 억제된다 — 사람이 한 장을 [무시]하면 그 개념의 분리·폐기
    // 제안은 (내용이 달라도) 다시 나오지 않는다. merge·rename(after.to/after.name)보다 넓은 것은 의도다:
    // 두 동작은 사람이 손실을 감수하고 결정하는 자리라 같은 질문을 되풀이하지 않는다(최종 물결 재리뷰 #3).
    if (await alreadyProposed(s.id, "split", () => true)) {
      report.skipped.push({ id: s.id, why: "already_proposed" });
      continue;
    }
    await db.insert(methodRevisions).values({
      methodId: s.id, action: "split", status: "proposed", actor: "llm",
      before: { name: m.name }, after: { into: s.into }, reason: s.reason, evidence: {},
    });
    report.proposed++;
  }

  for (const x of d.discard) {
    if (duplicate(x.id)) continue;
    const m = await load(x.id);
    if (!m) { report.skipped.push({ id: x.id, why: "missing" }); continue; }
    // 이미 merged·discarded인 개념을 또 폐기 제안해도 사람이 누를 것이 없다(T6 applyProposal이 거절한다).
    if (m.status !== "active") { report.skipped.push({ id: x.id, why: "not_active" }); continue; }
    if (await alreadyProposed(x.id, "discard", () => true)) {
      report.skipped.push({ id: x.id, why: "already_proposed" });
      continue;
    }
    await db.insert(methodRevisions).values({
      methodId: x.id, action: "discard", status: "proposed", actor: "llm",
      // R8: discard의 after는 **빈 객체**다 — 하려는 일은 action이(폐기), 왜는 reason이 든다.
      // `{ status: "discarded" }`를 적으면 같은 사실이 두 자리(action·after)에 적히고, T6이
      // after를 읽어야 하는지 아닌지가 갈린다(applyProposal discard는 after를 읽지 않는다).
      before: { name: m.name, status: m.status }, after: {}, reason: x.reason, evidence: {},
    });
    report.proposed++;
  }

  return report;
}
