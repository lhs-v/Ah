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
//   rename applied/proposed before={name, aliases} · after={name, aliases} · evidence {} / {guard}
//   split proposed          after={into:[{name, paperIds}]}
//   discard proposed        after={}            ← 무엇을 하려는지는 action이, 왜는 reason이 든다
// `after.mergedIntoId`는 쓰지 않는다(R8 금지 키 — T9 라벨은 `after.toName`을 읽는다). `fromSlug`는
// 되돌리기가 사라진 페이지를 되살릴 좌표라 이름과 함께 남긴다.
//
// skipped.why 어휘 4개: "round_duplicate" · "missing" · "rename_noop" · `merge_failed:<error>`.
import { and, asc, eq } from "drizzle-orm";
import { entitySections, methodRevisions, methods, paperMethods } from "@/db/schema";
import type { Db } from "@/db/client";
import { mergeMethod } from "@/notes/merge-method";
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
 * `mergeMethod`가 하고(`"to가 병합된 dead target"`), 이 함수는 호출부가 이미 존재를 확인한 두 id의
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

  // ── merge ────────────────────────────────────────────────────────────────
  for (const m of d.merge) {
    if (duplicate(m.from)) continue;
    const from = await load(m.from);
    const to = await load(m.to);
    if (!from || !to) { report.skipped.push({ id: m.from, why: "missing" }); continue; }

    const guard = (await userTouched(db, m.from))
      ? "user_touched"
      : from.origin === "cwc" && to.origin === "cwc"
        ? "cwc_pair"
        : null;
    if (guard) {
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
      await tx.insert(methodRevisions).values({
        methodId: m.from, action: "merge", status: "applied", actor: "llm",
        before: { fromName: from.name, fromSlug: from.slug, toName: to.name },
        after: { to: to.id, toName: to.name },
        reason: m.reason, evidence,
      });
      return { ok: true as const };
    });
    if (!outcome.ok) { report.skipped.push({ id: m.from, why: `merge_failed:${outcome.error}` }); continue; }
    report.merged++;
  }

  // ── rename ───────────────────────────────────────────────────────────────
  for (const r of d.rename) {
    if (duplicate(r.id)) continue;
    const m = await load(r.id);
    if (!m) { report.skipped.push({ id: r.id, why: "missing" }); continue; }
    if (m.name === r.name) { report.skipped.push({ id: r.id, why: "rename_noop" }); continue; }

    const oldAliases = m.aliases ?? [];
    // 옛 이름을 별칭으로 보존(딥링크·재제안 차단 — mergeMethod의 alias 흡수와 같은 목적). LLM이 새
    // 이름을 aliases에 되풀이해도 자기 자신의 별칭은 만들지 않는다.
    const nextAliases = Array.from(new Set(
      [...oldAliases, m.name, ...r.aliases].filter((a) => a !== "" && a !== r.name),
    ));

    if (await userTouched(db, r.id)) {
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
  for (const s of d.split) {
    if (duplicate(s.id)) continue;
    const m = await load(s.id);
    if (!m) { report.skipped.push({ id: s.id, why: "missing" }); continue; }
    await db.insert(methodRevisions).values({
      methodId: s.id, action: "split", status: "proposed", actor: "llm",
      before: { name: m.name }, after: { into: s.into }, reason: s.reason,
    });
    report.proposed++;
  }

  for (const x of d.discard) {
    if (duplicate(x.id)) continue;
    const m = await load(x.id);
    if (!m) { report.skipped.push({ id: x.id, why: "missing" }); continue; }
    await db.insert(methodRevisions).values({
      methodId: x.id, action: "discard", status: "proposed", actor: "llm",
      // R8: discard의 after는 **빈 객체**다 — 하려는 일은 action이(폐기), 왜는 reason이 든다.
      // `{ status: "discarded" }`를 적으면 같은 사실이 두 자리(action·after)에 적히고, T6이
      // after를 읽어야 하는지 아닌지가 갈린다(applyProposal discard는 after를 읽지 않는다).
      before: { name: m.name, status: m.status }, after: {}, reason: x.reason,
    });
    report.proposed++;
  }

  return report;
}
