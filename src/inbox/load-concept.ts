/**
 * 개념 제안 흐름의 카드 데이터(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 concept 행).
 *
 * 집합: listProposals(src/curate/proposals.ts) 그대로 — 대기 수(loadInboxCounts.concept)와 같은 함수·같은 여과(묵은 제안 제외).
 * 순서도 그대로(최신순). 카드 근거 = 동작 · **무엇에서 → 무엇으로**(before → after) · 사유 · guard · 영향 논문 수 · 개념 페이지.
 *   after 해석(원장 jsonb는 방어적으로 읽는다 — R8):
 *     merge   흡수처(after.to — readAfterTo, 적용과 같은 키)의 **지금** 이름·slug. 제안 행의 toName은 적립 시점 이름이라 그 사이
 *             개명됐으면 거짓이다(proposals.ts 머리주석) — 개념 행을 다시 읽는다(toName은 읽지 않는다).
 *     rename  after.name(trim). 없거나 비면 null(적용은 409 RENAME_NAME_MISSING — 카드가 그렇게 적는다).
 *     split   after.into 조각(parseSplitInto — 적용이 만들 조각과 같은 함수) + 조각마다 옮겨질 논문 수(적용 순서대로 — 앞 조각이
 *             가져간 논문은 뒤 조각에서 세지 않는다 · 그 개념에 지금 연결된
 *             paperIds만 — 적용의 update 이동이 0행인 것은 세지 않는다).
 *     discard 개념에서 뺀다(링크 전량 삭제).
 *   영향 논문 수 = 그 개념의 paper_methods 수. merge는 옮겨질 수 = 흡수처에 이미 있는 논문을 뺀 것(collectMergeEvidence와 같은
 *   규칙 — 적용이 evidence.paperIds에 적을 수).
 * 질의는 묶어서 두 방(제안 목록과 별도로 개념 행 · 링크) — 제안마다 따로 읽지 않는다. after jsonb 전문은 싣지 않는다
 * (화면이 쓰는 칸만 — 분리 제안의 after는 길 수 있다).
 */
import { inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { methods, paperMethods } from "@/db/schema";
import { listProposals, parseSplitInto, readAfterTo, type ProposalAction, type ProposalGuard } from "@/curate/proposals";
import { ENTITY_HREF } from "@/lib/entity-href";
import { isUuid } from "@/lib/uuid";

export type ConceptAfter =
  | { kind: "merge"; toName: string | null; toHref: string | null }
  | { kind: "rename"; name: string | null }
  | { kind: "split"; parts: { name: string; paperCount: number }[] }
  | { kind: "discard" };

export type ConceptItem = {
  revisionId: string;
  methodId: string;
  methodName: string;
  /** 개념 페이지(제안 대상). */
  pageHref: string;
  action: ProposalAction;
  reason: string | null;
  guard: ProposalGuard | null;
  after: ConceptAfter;
  /** 그 개념에 지금 연결된 논문 수. */
  paperCount: number;
  /** merge만 — 흡수처로 옮겨질 논문 수(흡수처에 이미 있는 논문 제외). 그 밖은 null. */
  movedCount: number | null;
};

/**
 * 분리 조각마다 옮겨 갈 논문 수 — 적용(applyProposal split)과 같은 순서·같은 결과로 센다: 조각을 차례로 돌며 원 개념의 링크를
 * update로 옮기므로, 앞 조각이 가져간 논문은 뒤 조각에서 0행이다(claimed). 원 개념에 지금 없는 논문도 0행이다(own).
 */
function splitParts(after: unknown, own: ReadonlySet<string>): { name: string; paperCount: number }[] {
  const claimed = new Set<string>();
  return parseSplitInto(after).map((p) => {
    let n = 0;
    for (const id of p.paperIds) {
      if (!own.has(id) || claimed.has(id)) continue;
      claimed.add(id);
      n += 1;
    }
    return { name: p.name, paperCount: n };
  });
}

export async function loadConceptDeck(db: Db): Promise<ConceptItem[]> {
  const rows = await listProposals(db);
  if (rows.length === 0) return [];

  const toIds = Array.from(new Set(
    rows.filter((r) => r.action === "merge").map((r) => readAfterTo(r.after)).filter((v): v is string => v != null && isUuid(v)),
  ));
  const toRows = toIds.length === 0 ? [] : await db
    .select({ id: methods.id, name: methods.name, slug: methods.slug })
    .from(methods)
    .where(inArray(methods.id, toIds));
  const toOf = new Map(toRows.map((m) => [m.id, m] as const));

  // 링크 — 제안 대상 개념 + 흡수처, 한 방.
  const linkIds = Array.from(new Set([...rows.map((r) => r.methodId), ...toIds]));
  const links = await db
    .select({ methodId: paperMethods.methodId, paperId: paperMethods.paperId })
    .from(paperMethods)
    .where(inArray(paperMethods.methodId, linkIds));
  const papersOf = new Map<string, Set<string>>();
  for (const l of links) {
    const s = papersOf.get(l.methodId) ?? new Set<string>();
    s.add(l.paperId);
    papersOf.set(l.methodId, s);
  }
  const papers = (id: string) => papersOf.get(id) ?? new Set<string>();

  return rows.map((r): ConceptItem => {
    const own = papers(r.methodId);
    let after: ConceptAfter;
    let movedCount: number | null = null;
    if (r.action === "merge") {
      const to = readAfterTo(r.after);
      // listProposals가 흡수처가 살아 있는 병합만 싣으므로 행은 있다 — 없으면(경쟁 창) 이름 없이(카드가 그렇게 적는다).
      const row = to != null ? toOf.get(to) : undefined;
      after = {
        kind: "merge",
        toName: row?.name ?? null,
        toHref: row ? ENTITY_HREF.method(encodeURIComponent(row.slug)) : null,
      };
      const toPapers = to != null ? papers(to) : new Set<string>();
      movedCount = [...own].filter((p) => !toPapers.has(p)).length;
    } else if (r.action === "rename") {
      const name = (r.after as { name?: unknown } | null)?.name;
      after = { kind: "rename", name: typeof name === "string" && name.trim() !== "" ? name.trim() : null };
    } else if (r.action === "split") {
      after = {
        kind: "split",
        parts: splitParts(r.after, own),
      };
    } else {
      after = { kind: "discard" };
    }
    return {
      revisionId: r.revisionId, methodId: r.methodId, methodName: r.methodName,
      pageHref: ENTITY_HREF.method(encodeURIComponent(r.methodSlug)),
      action: r.action, reason: r.reason, guard: r.guard, after, paperCount: own.size, movedCount,
    };
  });
}
