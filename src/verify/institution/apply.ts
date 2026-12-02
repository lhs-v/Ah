/**
 * 기관 검증기 — 인입 apply(기관 스펙 §5.5·§5.6). 모든 쓰기를 **한 트랜잭션**, 첫 문장은 **전이 가드 UPDATE**(benchmark/apply.ts:69-82
 * "전이 먼저·사람 우선" · 저자 apply.ts:122-136 계승): 0행이면 아무것도 쓰지 않고 failed 착지(noteAttempt 안 부름 — 사람이 이긴 것은 실패가 아니다).
 *
 * promote: 가드 `UPDATE institution_aliases SET source='llm', decided_at=now() WHERE raw IN (판정 있는 raw) AND source='pending'` —
 *   재지정(manual)·되돌리기·repromote API와 러너가 어느 순서로 겹쳐도 뒤 쓰기가 실패한다. 판정이 **없는** raw(LLM이 빠뜨림)는 가드에 안 싣고
 *   pending 유지 + attempts+1(omitted — 무한 재질문은 attempts 상한이 끊는다). 항목별: existing → 기존 slug의 id(미지 slug면 그 raw만
 *   pending 복귀 + attempts+1 — "기관 아님"이 아니라 "다시 묻는다": requeued. 그 id가 이미 흡수된 기관이면 resolveMerged로 **흡수처 끝**까지
 *   접어 그 id를 쓴다: mergedResolved — 사용자 API PATCH의 409 MERGED_TARGET_ERROR와 같은 판단을 러너는 거부 대신 해소로 낸다) ·
 *   new → **같은 이름 가드 먼저**(기관 스펙 §5.5 — 2026-11-16): 제안 이름의 비교 키(same-name.ts institutionNameKey — 대소문자·구두점·발음 구별
 *   기호·머리 "The"·꼬리 법인 접미)가 기존 기관(흡수되지 않은 행 먼저, 없으면 흡수된 같은 이름 행의 흡수처 끝)과 같으면 만들지 않고 그 기관으로
 *   접는다 — existing으로 세고(sameName), 원장 reason·evidence.demoted에 한 줄 + evidence.sameName. 같은 묶음 앞 항목이 막 만든 기관이면
 *   "같은 묶음의 신규 기관 재사용"(옛 slug 바탕 비교를 같은 키로 넓혔다 — 스포트라이트가 이 문구를 정리로 읽는다). 왜: 승격 프롬프트 목록이 잘려
 *   (옛 상한 200) LLM이 목록 밖 기존 기관과 같은 이름을 새로 만든 일이 11-15~16에 33번 있었다(same-name.ts 머리주석).
 *   가드를 지나면 relations.ts createInstitution(행 INSERT + 상위·흡수를 entity_relations source llm 관계로 — 캐시 parent_id·merged_into_id는 그
 *   모듈이 세운다, 기관 스펙 §16 · slug는 pickInstitutionSlug —
 *   충돌 -N · parent·mergedInto는 **기존 slug만**, 미지 slug는 여기서 null(unknown), 깊이·순환·체인
 *   위반은 resolveHierarchy(src/institutions/hierarchy-guards — T5 API와 한 벌, D2)가 null 강등 → 사유 문구는 demotionLabel 한 벌로
 *   원장 reason에 잇는다) · skip → institution_id null. 항목마다 원장 행(action promote|skip · actor llm · evidence
 *   {batchId, decision, demoted}). 끝에 rebuildPaperInstitutions(tx)(파생 전량 재구축 — §3.4). outcome `promoted`(단위 = 묶음 1).
 * initial/refresh: 저자 apply 동형 — 트랜잭션 앞에 결정론 스냅샷(computeInstitutionSnapshot)·links HTTP 실측·서재 논문 id → 가드
 *   (initial: `profile_checked_at is null` / refresh: `profile_refresh_requested_at is not null` — 둘 다 `merged_into_id is null`)가
 *   마커와 snapshot·snapshot_at_refresh(← 지금 스냅샷)·attempts 0을 한 문장으로 세운다 → applySectionProposals(kind institution,
 *   refresh는 reason에 diff+changes 접두) → links는 생존분만(0건이면 기존값 유지 — [] 저장 금지) → outcome `profiled`(vProfiled 공용).
 *   **profile_snapshot·profile_snapshot_at_refresh의 유일한 생산자는 이 가드 UPDATE다(D13 — T3 재구축은 스냅샷을 쓰지 않는다). 둘 다
 *   apply 시점의 감사값이다 — "마지막 갱신 이후 달라진 것"은 화면(T6 page)·프롬프트(buildProfilePrompt) 모두 computeInstitutionSnapshot을
 *   라이브로 불러 snapshot_at_refresh와 diff한다(D19). 저장값끼리 비교하면 영구 공백.**
 */
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { institutionAliasRevisions, institutionAliases, institutions, type InstitutionLink } from "@/db/schema";
import type { Db } from "@/db/client";
import { applySectionProposals, type SectionProposals } from "@/classify/section-write";
import { isSectionText } from "@/notes/types";
import type { SectionOutcomes } from "@/verify/section-log";
import { loadLibraryPaperIds } from "@/classify/review-baseline";
import { demotionLabel, resolveHierarchy, type HierarchyNode } from "@/institutions/hierarchy-guards";
import { rebuildPaperInstitutions, resolveMerged } from "@/institutions/rebuild";
import { createInstitution } from "@/institutions/relations";
import { sameNameIndex } from "@/institutions/same-name";
import { pickInstitutionSlug } from "@/institutions/slug";
import { computeInstitutionSnapshot, diffInstitutionSnapshots, formatInstitutionDiff } from "@/institutions/snapshot";
import type { VerifyOutcome } from "@/verify/verifier";
import { countsAsAttempt, type AttemptCause } from "@/verify/attempt";
import type { InstitutionVerdict, LibraryVerdict, ProfileVerdict, PromoteVerdict } from "./parse";
import { INSTITUTION_PROFILE_VERSION } from "./prompt";
import type { InstitutionTarget, ProfileTarget, PromoteTarget } from "./select";

export type InstitutionApplyDeps = {
  /** URL 생사 실측 — 던지지 않는 계약(VerifierDeps.httpCheck). */
  httpCheck: (url: string) => Promise<boolean>;
};

export type InstitutionApplyResult = VerifyOutcome & {
  mode: InstitutionVerdict["mode"];
  /** promote 집계 — resultLogParts `기존 n·신규 n·기관 아님 n`(+강등·재질문·누락·폐기·흡수 해소·같은 이름은 >0일 때만).
   *  sameName = new 제안을 같은 이름의 기존 기관으로 접은 수(existing에도 든다 — 같은 묶음 안 재사용은 세지 않는다). */
  existing: number; created: number; skipped: number; demoted: number; requeued: number; omitted: number; dropped: number; mergedResolved: number; sameName: number;
  /** profile 집계(저자 동형). */
  links: number; droppedLinks: number; skippedLocked: number; changes: number;
  /** 칸마다 저장 갈래(profile·library — 로그 줄 "소개 찾지 못함"·"버림" 재료 · verify/section-log.ts). */
  sections?: SectionOutcomes;
};

const ZERO = { existing: 0, created: 0, skipped: 0, demoted: 0, requeued: 0, omitted: 0, dropped: 0, mergedResolved: 0, sameName: 0, links: 0, droppedLinks: 0, skippedLocked: 0, changes: 0 };

/** 같은 묶음 앞 항목이 막 만든 기관을 다시 고를 때의 메모 — 리터럴 그대로(스포트라이트 collectors/library.ts INSTITUTION_REUSE_NOTE가 정리로 읽는다). */
const BATCH_REUSE_NOTE = "같은 묶음의 신규 기관 재사용";

export async function noteInstitutionAttempt(db: Db, target: InstitutionTarget, cause: AttemptCause): Promise<void> {
  // 호출 실패(공급자 오류·로그인 만료·apply 예외)는 표기·기관 탓이 아니라 시도를 태우지 않는다 — 못 읽은 답만 센다(규칙 한 벌 —
  // verify/attempt.ts). 안 그러면 promote 묶음은 호출 실패 한 번에 표기 20개가 한꺼번에 +1 된다.
  if (!countsAsAttempt(cause)) return;
  // 롤백된 트랜잭션 밖 단일 문장(§5.6) — promote는 묶음 raw 중 **아직 pending인 행만**(§3.2 "attempts는 pending에만 의미" —
  // 호출 창에서 사람이 manual로 재지정했거나 다른 회차가 이미 결정한 행은 세지 않는다: 되돌리기로 pending에 복귀했을 때
  // 부풀린 값이 T6 "3회 실패" 배지를 오표시하지 않게. applyPromote의 omitted UPDATE와 같은 필터), profile은 기관 행.
  // 세 버킷 술어 < 3이 기아를 끝낸다.
  if (target.mode === "promote") {
    await db.update(institutionAliases).set({ verifyAttempts: sql`${institutionAliases.verifyAttempts} + 1` })
      .where(and(inArray(institutionAliases.raw, target.raws), eq(institutionAliases.source, "pending")));
  } else {
    await db.update(institutions).set({ verifyAttempts: sql`${institutions.verifyAttempts} + 1` }).where(eq(institutions.id, target.institutionId));
  }
}

/** 저장 전 HTTP 실측 — 실패 항목만 버린다(저자 apply.ts measureLinks 동형·순서 보존). */
async function measureLinks(links: readonly InstitutionLink[], httpCheck: InstitutionApplyDeps["httpCheck"]): Promise<{ alive: InstitutionLink[]; dropped: number }> {
  const alive: InstitutionLink[] = [];
  let dropped = 0;
  for (const l of links) (await httpCheck(l.url)) ? alive.push(l) : dropped++;
  return { alive, dropped };
}

export async function applyInstitutionVerdict(db: Db, target: InstitutionTarget, verdict: InstitutionVerdict, deps: InstitutionApplyDeps): Promise<InstitutionApplyResult> {
  if (target.mode === "promote") {
    if (verdict.mode !== "promote") return { ...ZERO, outcome: "failed", slug: target.batchId, cards: 0, mode: verdict.mode, failReason: "판정 mode 불일치(promote 대상에 profile 판정)" };
    return applyPromote(db, target, verdict);
  }
  if (verdict.mode === "promote") return { ...ZERO, outcome: "failed", slug: target.slug, cards: 0, mode: "promote", failReason: "판정 mode 불일치(profile 대상에 promote 판정)" };
  if ((target.mode === "library") !== (verdict.mode === "library")) {
    return { ...ZERO, outcome: "failed", slug: target.slug, cards: 0, mode: verdict.mode, failReason: "판정 mode 불일치(내 서재에서 대상·판정 어긋남)" };
  }
  if (verdict.mode === "library") return applyLibrary(db, target, verdict);
  return applyProfile(db, target, verdict, deps);
}

/**
 * 내 서재에서만(select 버킷 4 — 2026-11-27 · 저자 apply library 갈래 동형): usage 한 절 · 이력 reviewedPaperIds = 지금 서재(다음 선별의 기준선 —
 * no_change도 남는다). 소개·링크·스냅샷·갱신 요청은 건드리지 않는다. 선별 뒤 흡수됐으면 0행 → failed 무쓰기(사람 우선).
 */
async function applyLibrary(db: Db, target: ProfileTarget, verdict: LibraryVerdict): Promise<InstitutionApplyResult> {
  const outcomes: SectionOutcomes = {};
  const base = { ...ZERO, slug: target.slug, mode: verdict.mode, sections: outcomes };
  const paperIds = (await loadLibraryPaperIds(db, "institution", [target.institutionId])).get(target.institutionId) ?? [];
  return db.transaction(async (tx): Promise<InstitutionApplyResult> => {
    const guarded = await tx.update(institutions).set({ verifyAttempts: 0 })
      .where(and(eq(institutions.id, target.institutionId), isNotNull(institutions.profileCheckedAt), isNull(institutions.mergedIntoId))).returning({ id: institutions.id });
    if (guarded.length === 0) return { ...base, outcome: "failed", cards: 0, failReason: "사람 우선(흡수 설정과 경쟁) — 전이 가드 0행" };
    const tally = await applySectionProposals(tx, { kind: "institution", id: target.institutionId }, { usage: verdict.sections.usage },
      { reviewedPaperIds: paperIds, version: INSTITUTION_PROFILE_VERSION, sourcePaperId: null, outcomes });
    return { ...base, outcome: "profiled", cards: target.libraryPaperCount, skippedLocked: tally.skippedLocked };
  });
}

async function applyPromote(db: Db, target: PromoteTarget, verdict: PromoteVerdict): Promise<InstitutionApplyResult> {
  const base = { ...ZERO, slug: target.batchId, mode: "promote" as const, dropped: verdict.dropped };
  const byRaw = new Map(verdict.decisions.map((d) => [d.raw, d]));
  const decided = target.raws.filter((r) => byRaw.has(r)); // 묶음 순서(raw asc) 유지 — 처리 순서·slug 배정이 결정론
  const omitted = target.raws.filter((r) => !byRaw.has(r));

  return db.transaction(async (tx): Promise<InstitutionApplyResult> => {
    // ── 첫 문장: 전이 가드 UPDATE(사람 우선) — 판정 있는 raw·pending만.
    const guarded = decided.length === 0 ? [] : await tx.update(institutionAliases)
      .set({ source: "llm", decidedAt: new Date() })
      .where(and(inArray(institutionAliases.raw, decided), eq(institutionAliases.source, "pending")))
      .returning({ raw: institutionAliases.raw, beforeId: institutionAliases.institutionId });
    if (guarded.length === 0) return { ...base, outcome: "failed", cards: 0, failReason: "사람 우선(재지정·되돌리기와 경쟁) — 전이 가드 0행" };
    if (omitted.length > 0) {
      await tx.update(institutionAliases).set({ verifyAttempts: sql`${institutionAliases.verifyAttempts} + 1` })
        .where(and(inArray(institutionAliases.raw, omitted), eq(institutionAliases.source, "pending")));
    }

    // 기존 기관 한 번 읽기 — slug→id·계층 노드·점유 slug·같은 이름 색인. 같은 묶음 안 신규 행은 여기에 이어 붙인다(뒤 항목이 앞 신규를 parent로
    // 못 쓰는 것은 의도: 프롬프트가 "기존 slug만"이라 했고, 새 slug는 LLM이 모른다 — 같은 이름 색인은 잇는다: 뒤 항목의 같은 이름 new가 재사용한다).
    const rows = await tx.select({ id: institutions.id, slug: institutions.slug, name: institutions.name, parentId: institutions.parentId, mergedIntoId: institutions.mergedIntoId }).from(institutions);
    const nodes = new Map<string, HierarchyNode>(rows.map((r) => [r.id, { parentId: r.parentId, mergedIntoId: r.mergedIntoId }]));
    const idBySlug = new Map(rows.map((r) => [r.slug, r.id]));
    const taken = new Set(rows.map((r) => r.slug));
    // 흡수 해소 재료(T7 최종 리뷰 이월) — resolveMerged의 계약대로 id → merged_into_id 한 겹 맵. 신규 INSERT도 여기 잇는다.
    const mergedInto = new Map<string, string | null>(rows.map((r) => [r.id, r.mergedIntoId]));
    const slugById = new Map(rows.map((r) => [r.id, r.slug]));
    const sameName = sameNameIndex(rows);
    const createdHere = new Set<string>();
    const beforeOf = new Map(guarded.map((g) => [g.raw, g.beforeId]));

    let existing = 0, created = 0, skipped = 0, demoted = 0, requeued = 0, mergedResolved = 0, sameNamed = 0;
    for (const raw of decided) {
      if (!beforeOf.has(raw)) continue; // 가드에서 빠진 raw(사람이 먼저) — 판정 무시
      const d = byRaw.get(raw)!;
      const notes: string[] = [];
      let afterId: string | null = null;
      let action: "promote" | "skip" = "promote";
      let sameNameOf: { slug: string; name: string } | null = null;

      if (d.action === "existing") {
        const id = idBySlug.get(d.slug!);
        if (id == null) {
          // 미지 slug — "기관 아님"이라 단정할 근거가 없다: pending 복귀 + attempts+1(다음 묶음이 다시 묻는다). 원장 행 없음.
          await tx.update(institutionAliases).set({ source: "pending", decidedAt: null, verifyAttempts: sql`${institutionAliases.verifyAttempts} + 1` }).where(eq(institutionAliases.raw, raw));
          requeued++;
          continue;
        }
        // 흡수 해소(T7 최종 리뷰 이월) — LLM이 고른 기존 기관이 이미 다른 기관에 흡수됐으면 **흡수처 끝**으로 접는다.
        // 접지 않으면 aliases·원장이 죽은 행을 가리킨다: 재구축(loadAliasMap)은 어차피 resolveMerged로 접으므로
        // paper_institutions는 멀쩡한데 별칭 표·원장만 흡수된 기관을 주장하는 어긋남이 남고, 같은 경우를 사용자 API
        // PATCH는 409 MERGED_TARGET_ERROR로 막고 있어 두 경로가 비대칭이 된다. 사유는 원장 reason에 한 줄로 남긴다.
        const resolved = resolveMerged(id, mergedInto);
        if (resolved !== id) {
          notes.push(`${d.slug}는 ${slugById.get(resolved) ?? resolved}에 흡수 — 흡수처로 해소`);
          mergedResolved++;
        }
        afterId = resolved; existing++;
      } else if (d.action === "new") {
        // 같은 이름 가드(머리주석) — 기존 기관이든 같은 묶음 앞 항목이 만든 기관이든 같은 비교 키면 새로 만들지 않는다.
        const hit = sameName.find(d.name!);
        if (hit != null && createdHere.has(hit.id)) {
          afterId = hit.id; existing++; notes.push(BATCH_REUSE_NOTE);
        } else if (hit != null) {
          afterId = hit.id; existing++; sameNamed++;
          sameNameOf = { slug: hit.slug, name: hit.name };
          notes.push(`새 기관 제안 "${d.name}" — 같은 이름의 기존 기관 ${hit.slug}로 접음${hit.via ? `(같은 이름 ${hit.via.slug}는 ${hit.slug}에 흡수)` : ""}`);
        } else {
          // slug → id 해소. 미지 slug는 가드에 닿기 전에 null(unknown — LLM이 목록 밖 slug를 지어낸 것) · 문구는 demotionLabel 한 벌.
          const names = { parentId: d.parent, mergedIntoId: d.mergedInto };
          if (d.parent != null && !idBySlug.has(d.parent)) notes.push(demotionLabel({ field: "parent", reason: "unknown" }, names));
          if (d.mergedInto != null && !idBySlug.has(d.mergedInto)) notes.push(demotionLabel({ field: "mergedInto", reason: "unknown" }, names));
          const h = resolveHierarchy(nodes, null, {
            parentId: d.parent != null ? idBySlug.get(d.parent) ?? null : null,
            mergedIntoId: d.mergedInto != null ? idBySlug.get(d.mergedInto) ?? null : null,
          });
          notes.push(...h.demoted.map((x) => demotionLabel(x, names))); // depth·cycle — 가드가 id로 판정, 문구는 LLM이 준 slug로
          const slug = pickInstitutionSlug(d.name!, taken);
          // 상위·흡수는 날짜 있는 관계로 적고 캐시가 선다(기관 스펙 §16 — relations.ts 한 모듈). 시작일은 모른다(null).
          const ins = await createInstitution(tx, {
            slug, name: d.name!, parentId: h.parentId, mergedIntoId: h.mergedIntoId, source: "llm",
            evidence: { batchId: target.batchId, raw, reason: d.reason },
          });
          taken.add(slug); idBySlug.set(slug, ins.id); nodes.set(ins.id, { parentId: h.parentId, mergedIntoId: h.mergedIntoId });
          mergedInto.set(ins.id, h.mergedIntoId); slugById.set(ins.id, slug); // 뒤 항목의 existing 판정이 이 행을 골라도 해소된다
          sameName.add({ id: ins.id, slug, name: d.name!, mergedIntoId: h.mergedIntoId }); createdHere.add(ins.id); // 뒤 항목의 같은 이름 new가 재사용한다
          afterId = ins.id; created++;
          if (notes.length > 0) demoted++;
        }
      } else {
        action = "skip"; skipped++;
      }
      await tx.update(institutionAliases).set({ institutionId: afterId }).where(eq(institutionAliases.raw, raw));
      await tx.insert(institutionAliasRevisions).values({
        raw, action, beforeId: beforeOf.get(raw) ?? null, afterId, actor: "llm",
        reason: [d.reason, ...notes].join(" · "),
        evidence: { batchId: target.batchId, decision: d, demoted: notes, ...(sameNameOf ? { sameName: sameNameOf } : {}) },
      });
    }
    await rebuildPaperInstitutions(tx); // 파생 전량 재구축(§3.4 — 별칭이 바뀌는 모든 경로가 같은 트랜잭션에서)
    return { ...base, outcome: "promoted", cards: existing + created + skipped, existing, created, skipped, demoted, requeued, mergedResolved, sameName: sameNamed, omitted: omitted.length };
  });
}

async function applyProfile(db: Db, target: ProfileTarget, verdict: ProfileVerdict, deps: InstitutionApplyDeps): Promise<InstitutionApplyResult> {
  const outcomes: SectionOutcomes = {};
  const base = { ...ZERO, slug: target.slug, mode: verdict.mode, sections: outcomes };
  const failed = (failReason: string): InstitutionApplyResult => ({ ...base, outcome: "failed", cards: 0, failReason });

  // ── 트랜잭션 앞: 읽기(가드 앞 상태 — diff 기준)·결정론 스냅샷·네트워크(실측).
  const [pre] = await db.select().from(institutions).where(eq(institutions.id, target.institutionId)).limit(1);
  if (!pre) return failed("기관 행 없음");
  const snap = await computeInstitutionSnapshot(db, pre.id);
  const diffPrefix = verdict.mode === "refresh" ? formatInstitutionDiff(diffInstitutionSnapshots(pre.profileSnapshotAtRefresh, snap)) : "";
  let alive: InstitutionLink[] = [];
  let dropped = 0;
  if (verdict.links != null && verdict.links.length > 0) ({ alive, dropped } = await measureLinks(verdict.links, deps.httpCheck));
  // 기준선 = 지금 서재(기관 링크) — library 선별·페이지 "언제 기준" 줄과 같은 재료(review-baseline).
  const paperIds = (await loadLibraryPaperIds(db, "institution", [pre.id])).get(pre.id) ?? [];

  return db.transaction(async (tx): Promise<InstitutionApplyResult> => {
    // ── 첫 문장: 전이 가드 UPDATE — 마커·attempts·스냅샷 2열을 한 문장으로.
    const guarded = verdict.mode === "initial"
      ? await tx.update(institutions).set({ profileCheckedAt: new Date(), verifyAttempts: 0, profileSnapshot: snap, profileSnapshotAtRefresh: snap })
          .where(and(eq(institutions.id, pre.id), isNull(institutions.profileCheckedAt), isNull(institutions.mergedIntoId))).returning({ id: institutions.id })
      : await tx.update(institutions).set({ profileRefreshRequestedAt: null, verifyAttempts: 0, profileSnapshot: snap, profileSnapshotAtRefresh: snap })
          .where(and(eq(institutions.id, pre.id), isNotNull(institutions.profileCheckedAt), isNotNull(institutions.profileRefreshRequestedAt), isNull(institutions.mergedIntoId))).returning({ id: institutions.id });
    if (guarded.length === 0) return failed("사람 우선(요청 취소·흡수 설정과 경쟁) — 전이 가드 0행");

    const prefix = [diffPrefix, ...verdict.changes].filter((s) => s !== "").join(" · ");
    const proposals = prefix === "" ? verdict.sections : Object.fromEntries(Object.entries(verdict.sections).map(([k, p]) =>
      [k, isSectionText(p) ? { ...p, reason: `${prefix} · ${p.reason}` } : p])) as SectionProposals;
    const tally = await applySectionProposals(tx, { kind: "institution", id: pre.id }, proposals,
      { reviewedPaperIds: paperIds, version: INSTITUTION_PROFILE_VERSION, sourcePaperId: null, outcomes });
    if (alive.length > 0) await tx.update(institutions).set({ links: alive }).where(eq(institutions.id, pre.id)); // 생존 0건이면 기존값 유지([] 저장 금지)
    return { ...base, outcome: "profiled", cards: target.libraryPaperCount, links: alive.length, droppedLinks: dropped, skippedLocked: tally.skippedLocked, changes: verdict.changes.length };
  });
}
