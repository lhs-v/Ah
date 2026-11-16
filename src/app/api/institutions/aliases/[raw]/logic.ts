/**
 * PATCH /api/institutions/aliases/[raw] 본체(기관 스펙 §6 표 2행) — 사람이 별칭의 귀속을 정한다.
 * LLM 승격(§5.5 promote)의 수동 탈출구이자 교정 경로다.
 *
 * body는 **화이트리스트 두 형태 중 정확히 하나**: { institutionId }(기존 기관 — uuid, 또는 **null = "기관 아님"**:
 * 2026-10-04 인박스 alias 흐름의 사람 판정. 원장 action 'skip'·actor 'user', ①②를 건너뛴다) |
 * { newInstitution: { name, parentSlug? } }(새 기관). 둘 다 싣거나 둘 다 없으면 400 —
 * identity/route.ts의 `action은 setS2·confirm만 허용됩니다`와 같은 규율(어휘 밖은 DB에 묻기 전에 끊는다).
 *
 * 한 트랜잭션(스펙 §6 "재구축 — 한 트랜잭션"):
 *   ① institutions **전량 1회 읽기** → 계층 노드 맵(id → parent/merged) · 점유 slug 집합 · slug→id.
 *      T4 apply(src/verify/institution/apply.ts Step 15)가 같은 세 자료를 같은 방식으로 만든다 —
 *      **slug 문법도 계층 판정도 한 원천**이다(D1·D2). 두 경로가 제 나름의 slug를 만들면 같은 이름이
 *      `meta-2`와 `meta-3`로 갈라진다.
 *   ② (새 기관이면) `resolveHierarchy(nodes, null, { parentId, mergedIntoId: null })` →
 *      **강등이 하나라도 있으면 409**(사람 입력은 강등하지 않고 거부한다 — apply는 llm 판정이라 강등이 맞고,
 *      여기선 사용자가 고른 상위가 조용히 사라지면 안 된다). 새 행은 자식이 없고 selfId도 없어 자기참조·순환은
 *      구조적으로 불가능하고, parentSlug는 ①의 idBySlug로 이미 존재를 확인했으므로 남는 사유는 **깊이**뿐이다
 *      → 문구는 DEPTH_EXCEEDED_ERROR 하나로 족하다. 이어서 `pickInstitutionSlug(name, taken)` → INSERT.
 *   ③ institution_aliases UPDATE — institution_id · source='manual' · decided_at=now · verify_attempts=0
 *      (manual은 규칙 재적용·LLM이 덮지 않는다 §3.2. attempts 0은 이 행이 repromote로 되돌아올 때
 *       깨끗한 0에서 시작하게 한다 — 승격 버킷 술어는 source='pending'이라 지금은 무해하다)
 *   ④ institution_alias_revisions INSERT — action 'reassign' · actor 'user' · before_id/after_id
 *      (되돌리기의 단위는 **행**이다 — 컬럼 이전값 하나는 2회 이상 재지정의 이력을 잃는다, 저자 §3.2 근거).
 *      evidence = { prev: 직전 source·verify_attempts·decided_at(aliasPrevState), created?: 새 기관 } — 되돌리기가 prev로
 *      별칭 상태를 통째로 복원하고(인박스에서 판단한 "포기된" 표기는 인박스 대기로 돌아간다), created가 있으면 빈 새 기관을 지운다.
 *   ⑤ rebuildPaperInstitutions(tx) — 파생 테이블의 원천은 이 함수 하나다(§3.4 "증분 갱신 없음").
 *      rebuild는 스스로 transaction을 열지만(D5) 여기선 savepoint로 접힌다.
 *
 * 가드 셋 더: 흡수된 기관으로는 재지정 불가(409 — 재구축이 흡수처로 접으므로 별칭만 죽은 행을 가리킨다) ·
 * **흡수된 기관을 상위로 고를 수도 없다**(409 — resolveHierarchy는 mergedInto 체인만 보고 "부모가 흡수됐는지"는
 * 보지 않는다(T4 리뷰 이월). 그런 부모를 허용하면 새 기관의 표시 이름·그래프가 죽은 행을 가리킨다:
 * 계열 접기(family.ts)는 흡수 사슬을 풀지만, 새 기관의 상위 칸이 죽은 행을 가리키는 것 자체를 막는다) ·
 * **같은 이름의 기관이 이미 있으면 새로 만들지 않는다**(409 SAME_NAME — 기관 스펙 §6, 2026-11-16 · 비교 키는 승격 apply의 같은 이름 가드와
 * 한 벌 same-name.ts: 대소문자·구두점·발음 구별 기호·머리 "The"·꼬리 법인 접미). 문구에 그 기관의 이름·slug를 싣는다(오류 본문은 errorBody
 * 계약 { error, message? }라 칸을 더 싣지 않는다 — 사람이 그 기관을 골라 다시 보낸다). 왜 그 기관으로 바꿔 주지 않고 409인가: 이 API의 관례가
 * "사람 입력은 강등·해소하지 않고 거부한다"이다 — 깊이 초과·흡수된 대상도 러너(LLM)는 강등·흡수처 해소로 내지만 여기선 409로 사람에게 되묻는다.
 * 조용히 다른 기관에 붙이면 사람이 고른 상위(parentSlug)도 함께 사라진다.
 *
 * 같은 기관으로의 재지정은 **오류가 아니다** — "llm 판정을 manual로 고정"이 정당한 사용자 의도다
 * (before==after 원장 행이 남고, 되돌리기는 그 행을 그대로 되감는다).
 */
import { eq } from "drizzle-orm";
import { institutionAliases, institutionAliasRevisions, institutions } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_NOT_FOUND } from "@/classify/entity-kind-tables";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import { pickInstitutionSlug } from "@/institutions/slug";
import { resolveHierarchy, type HierarchyNode } from "@/institutions/hierarchy-guards";
import { aliasPrevState, loadAliasForUpdate, ALIAS_NOT_FOUND } from "../../institution-api";
import { isUuid } from "@/lib/uuid";
import { createInstitution } from "@/institutions/relations";
import { sameNameIndex, type SameNameHit } from "@/institutions/same-name";

/** institutionId: null = "기관 아님"(사람 판정 — 2026-10-04 인박스 alias 흐름의 3번 행동). */
export type ReassignBody = { institutionId: string | null } | { newInstitution: { name: string; parentSlug?: string | null } };
export type ReassignResult =
  | { ok: true; raw: string; institutionId: string | null; slug: string | null; revisionId: string; links: number }
  | { ok: false; status: 400 | 404 | 409; error: string; message?: string }; // 404 = { error: "not_found", message }(감사 B6)

export const MERGED_TARGET_ERROR = "흡수된 기관으로는 재지정할 수 없습니다 — 흡수처 기관을 고르세요";
export const MERGED_PARENT_ERROR = "흡수된 기관은 상위 기관으로 지정할 수 없습니다 — 흡수처 기관을 고르세요";
export const DEPTH_EXCEEDED_ERROR = "상위 기관 깊이 초과 — 최대 2단계입니다";
/** 같은 이름 409 문구의 머리 — 뒤에 그 기관의 이름·slug가 붙는다(sameNameError). */
export const SAME_NAME_ERROR_PREFIX = "같은 이름의 기관이 이미 있습니다";
export const sameNameError = (hit: SameNameHit): string =>
  `${SAME_NAME_ERROR_PREFIX}: ${hit.name} (${hit.slug})${hit.via ? ` — 같은 이름의 ${hit.via.slug}는 이 기관에 흡수됨` : ""} — 새로 만들지 말고 그 기관을 고르세요`;
const BODY_SHAPE_ERROR = "body는 { institutionId }(uuid 또는 null — 기관 아님) 또는 { newInstitution: { name, parentSlug? } } 하나여야 합니다";

/** 화이트리스트 — 정확히 한 형태. 형식 오류는 DB·트랜잭션 앞에서 끊는다. institutionId는 uuid 또는 **명시적 null**
 *  ("기관 아님" — 키가 없거나 undefined는 형식 오류: 빠뜨린 값이 조용히 "기관 아님"이 되면 안 된다). */
type ParsedBody = { notInstitution: true } | { institutionId: string } | { newInstitution: { name: string; parentSlug: string | null } };
function readBody(body: unknown): ParsedBody | null {
  if (typeof body !== "object" || body == null) return null;
  const b = body as { institutionId?: unknown; newInstitution?: unknown };
  const hasId = "institutionId" in b, hasNew = "newInstitution" in b;
  if (hasId === hasNew) return null;                       // 둘 다 또는 둘 다 아님
  if (hasId) return b.institutionId === null ? { notInstitution: true } : isUuid(b.institutionId) ? { institutionId: b.institutionId } : null;
  const n = b.newInstitution as { name?: unknown; parentSlug?: unknown } | null;
  if (typeof n !== "object" || n == null) return null;
  if (typeof n.name !== "string" || n.name.trim() === "") return null;
  if (n.parentSlug != null && typeof n.parentSlug !== "string") return null;
  return { newInstitution: { name: n.name.trim(), parentSlug: (n.parentSlug as string | null | undefined) ?? null } };
}

export async function reassignAlias(db: Db, raw: unknown, body: unknown): Promise<ReassignResult> {
  if (typeof raw !== "string" || raw.trim() === "") {
    return { ok: false, status: 400, error: "raw는 비어 있지 않은 문자열이어야 합니다" };
  }
  const parsed = readBody(body);
  if (parsed == null) return { ok: false, status: 400, error: BODY_SHAPE_ERROR };

  return db.transaction(async (tx): Promise<ReassignResult> => {
    const alias = await loadAliasForUpdate(tx, raw); // FOR UPDATE — 러너 가드 UPDATE와의 경쟁 창을 닫는다(before_id 정합)
    if (alias == null) return { ok: false, status: 404, error: "not_found", message: ALIAS_NOT_FOUND };

    // "기관 아님"(institutionId: null) — 기관을 고르지 않으니 ①②가 없다. 별칭·원장·재구축은 재지정과 같은 꼴이고,
    // 원장 action은 LLM의 "기관 아님"과 같은 'skip'(어휘 §3.3 — skip → institution_id null)에 actor 'user'.
    // manual이라 승격 버킷·인박스 대기에 다시 들지 않는다. 되돌리기(revert)는 skip 행도 되감는다(before_id 복원).
    if ("notInstitution" in parsed) {
      await tx.update(institutionAliases)
        .set({ institutionId: null, source: "manual", decidedAt: new Date(), verifyAttempts: 0 })
        .where(eq(institutionAliases.raw, raw));
      const [rev] = await tx.insert(institutionAliasRevisions).values({
        raw, action: "skip", beforeId: alias.institutionId, afterId: null, reason: "사용자 판정: 기관 아님", actor: "user",
        evidence: { prev: aliasPrevState(alias) },
      }).returning({ id: institutionAliasRevisions.id });
      const { links } = await rebuildPaperInstitutions(tx);
      return { ok: true, raw, institutionId: null, slug: null, revisionId: rev.id, links };
    }

    // ① 기관 전량 1회 읽기 — 대상 조회·계층 노드·점유 slug·같은 이름 색인을 한 스냅샷에서 뽑는다(T4 apply와 같은 조립).
    const rows = await tx
      .select({ id: institutions.id, slug: institutions.slug, name: institutions.name, parentId: institutions.parentId, mergedIntoId: institutions.mergedIntoId })
      .from(institutions);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const idBySlug = new Map(rows.map((r) => [r.slug, r.id]));
    const nodes = new Map<string, HierarchyNode>(rows.map((r) => [r.id, { parentId: r.parentId, mergedIntoId: r.mergedIntoId }]));
    const taken = new Set(rows.map((r) => r.slug));

    let target: { id: string; slug: string };
    if ("institutionId" in parsed) {
      const row = byId.get(parsed.institutionId);
      if (row == null) return { ok: false, status: 404, error: "not_found", message: ENTITY_NOT_FOUND.institution };
      if (row.mergedIntoId != null) return { ok: false, status: 409, error: MERGED_TARGET_ERROR };
      target = { id: row.id, slug: row.slug };
    } else {
      // ② 새 기관 — 같은 이름의 기관이 이미 있으면 409(머리주석), parentSlug는 **기존 slug만**(§3.1), 깊이는 resolveHierarchy 한 벌이 판정(D2).
      const { name, parentSlug } = parsed.newInstitution;
      const twin = sameNameIndex(rows).find(name);
      if (twin != null) return { ok: false, status: 409, error: sameNameError(twin) };
      let parentId: string | null = null;
      if (parentSlug != null && parentSlug !== "") {
        const found = idBySlug.get(parentSlug);
        if (found == null) return { ok: false, status: 404, error: "not_found", message: `상위 기관 slug를 찾을 수 없습니다: ${parentSlug}` };
        // 가드가 안 보는 자리(T4 리뷰 이월) — 흡수된 기관은 상위가 될 수 없다.
        if (byId.get(found)?.mergedIntoId != null) return { ok: false, status: 409, error: MERGED_PARENT_ERROR };
        parentId = found;
      }
      const h = resolveHierarchy(nodes, null, { parentId, mergedIntoId: null });
      if (h.demoted.length > 0) return { ok: false, status: 409, error: DEPTH_EXCEEDED_ERROR };
      const slug = pickInstitutionSlug(name, taken);
      // 상위·흡수처는 관계 표(entity_relations)에 사용자 관계로 남기고 parent_id·merged_into_id 캐시는 그 모듈이 채운다(기관 스펙 §16).
      const ins = await createInstitution(tx, {
        slug, name, parentId: h.parentId, mergedIntoId: h.mergedIntoId, source: "user", evidence: { raw, reason: "사용자 재지정" },
      });
      target = { id: ins.id, slug };
    }

    // ③ 별칭 — manual로 못 박는다.
    await tx.update(institutionAliases)
      .set({ institutionId: target.id, source: "manual", decidedAt: new Date(), verifyAttempts: 0 })
      .where(eq(institutionAliases.raw, raw));

    // ④ 원장 — 되돌리기의 단위.
    const [rev] = await tx.insert(institutionAliasRevisions).values({
      raw, action: "reassign", beforeId: alias.institutionId, afterId: target.id,
      reason: "사용자 재지정", actor: "user",
      evidence: {
        prev: aliasPrevState(alias),
        ...("newInstitution" in parsed ? { created: { slug: target.slug, name: parsed.newInstitution.name } } : {}),
      },
    }).returning({ id: institutionAliasRevisions.id });

    // ⑤ 파생 전량 재구축.
    const { links } = await rebuildPaperInstitutions(tx);
    return { ok: true, raw, institutionId: target.id, slug: target.slug, revisionId: rev.id, links };
  });
}
