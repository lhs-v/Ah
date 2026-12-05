/**
 * 기관 계열(모기업 + 산하) 한 규칙(기관 스펙 §3.1 D3 · §15.6) — "상위로 접기"가 서는 자리는 전부 이 모듈 하나를 읽는다:
 * 한 줄 표시(display.ts — 지도·서재·팔레트 보조 줄·논문 머리) · 사람 보기 접기(entity-map) · 이동 접기(movement.ts fold "family") ·
 * /institutions 이동 그래프 "상위로 접기" · 기관 목록·팔레트·기관 페이지의 계열 편수 · 스포트라이트 "기관을 옮긴 저자" · 논문 허브 기관 칩.
 * 왜 한 곳인가: 접기가 여섯 군데에 따로 적혀 셈이 갈렸다(11-16 감사) — 같은 Google이 기관 페이지·목록·팔레트에선 직접 링크 16편,
 * 사람 보기에선 계열 distinct 50편, /institutions 이동 그래프 접기에선 자식 편수를 더해 59편(두 자식에 걸린 논문을 두 번 셌다).
 *   - 계열 맨 위(topOf): 흡수(merged_into) 사슬 끝 → 상위(parent_id)가 있으면 그 상위(역시 흡수처로 해소). 깊이 ≤ 2(§3.5)라 보통 한
 *     단계다 — 상위가 나중에 다른 기관의 산하로 흡수돼 불변식이 어긋나도 같은 계열이 둘로 갈리지 않게 맨 위까지 오르고, 순환은 멈춘다.
 *     흡수 해소는 재구축과 같은 resolveMerged(rebuild.ts) 한 벌이다.
 *   - 구성원(membersOf): 맨 위가 같은 **흡수되지 않은** 기관 — 맨 위 먼저, 나머지는 slug(코드유닛) 순. 흡수된 기관은 재구축이 링크를
 *     흡수처로 옮기므로 구성원이 아니다. 산하(childrenOf) = 맨 위일 때의 구성원에서 자기를 뺀 것.
 *   - 계열 편수(familyPaperCounts): 구성원 링크의 **distinct 논문** — 한 논문이 두 자식에 걸려도 1편. 직접 편수 = 그 기관 자신의 링크.
 *     산하가 없는 기관은 두 수가 같다. 화면은 산하가 있는 기관(isParent)만 "계열 전체 N편 · 직접 M편"으로 보이고 잎은 그대로다.
 *   - 이름(nameOf): 계열 맨 위 이름 — 한 줄 표시가 짧아야 해서 Google DeepMind → Google · Qwen Team → Alibaba(실제 표기는 논문 칩).
 * 순수(DB 0) — 기관 전량 맵(rebuild.ts loadInstitutionsById)을 받는다. 같은 맵이면 한 번만 계산한다(WeakMap — 한 요청 안에서 여러 자리가
 * 같은 맵을 넘긴다. 맵은 읽은 뒤 고치지 않는다는 것이 InstitutionPreload의 약속이다).
 */
import { inArray } from "drizzle-orm";
import { paperInstitutions } from "@/db/schema";
import type { Db } from "@/db/client";
import { cmpStr } from "@/lib/cmp";
import { loadInstitutionsById, resolveMerged, type InstitutionRow } from "./rebuild";

export type InstitutionFamily = {
  /** 계열 맨 위 id. 모르는 id는 자기 자신. */
  topOf(id: string): string;
  /** id가 속한 계열의 구성원(맨 위 먼저 → slug 순 · 흡수 기관 제외). 모르는 id면 [id]. */
  membersOf(id: string): string[];
  /** id가 계열 맨 위일 때의 산하(구성원 − 자기, slug 순). 맨 위가 아니면 []. */
  childrenOf(id: string): string[];
  /** 산하를 둔 계열 맨 위인가 — "계열 전체 · 직접" 두 수를 보이는 기관. */
  isParent(id: string): boolean;
  /** 계열 맨 위 이름(한 줄 표시). 모르는 id면 null. */
  nameOf(id: string): string | null;
};

const memo = new WeakMap<ReadonlyMap<string, InstitutionRow>, InstitutionFamily>();

export function institutionFamily(insts: ReadonlyMap<string, InstitutionRow>): InstitutionFamily {
  const hit = memo.get(insts);
  if (hit) return hit;
  const mergedInto = new Map([...insts.values()].map((i) => [i.id, i.mergedIntoId] as const));
  const tops = new Map<string, string>();
  const topOf = (id: string): string => {
    const cached = tops.get(id);
    if (cached != null) return cached;
    let cur = resolveMerged(id, mergedInto);
    const seen = new Set<string>([cur]);
    for (;;) {
      const parent = insts.get(cur)?.parentId;
      if (parent == null || !insts.has(parent)) break;
      const next = resolveMerged(parent, mergedInto);
      if (seen.has(next)) break; // 순환 — 가드(hierarchy-guards)가 막지만 무한 루프는 여기서 끊는다
      seen.add(next);
      cur = next;
    }
    tops.set(id, cur);
    return cur;
  };
  const membersByTop = new Map<string, InstitutionRow[]>();
  for (const i of insts.values()) {
    if (i.mergedIntoId != null) continue;
    const top = topOf(i.id);
    const list = membersByTop.get(top) ?? [];
    list.push(i);
    membersByTop.set(top, list);
  }
  const members = new Map<string, string[]>();
  for (const [top, list] of membersByTop) {
    members.set(top, list.sort((a, b) => Number(b.id === top) - Number(a.id === top) || cmpStr(a.slug, b.slug) || cmpStr(a.id, b.id)).map((i) => i.id));
  }
  const family: InstitutionFamily = {
    topOf,
    membersOf: (id) => members.get(topOf(id)) ?? [id],
    childrenOf: (id) => (topOf(id) === id ? (members.get(id) ?? []).filter((m) => m !== id) : []),
    isParent: (id) => topOf(id) === id && (members.get(id)?.length ?? 0) > 1,
    nameOf: (id) => insts.get(topOf(id))?.name ?? insts.get(id)?.name ?? null,
  };
  memo.set(insts, family);
  return family;
}

/** 기관 전량을 읽어 계열을 세운다 — 같은 요청에서 이미 읽은 맵(InstitutionPreload.insts)이 있으면 넘긴다. */
export async function loadInstitutionFamily(db: Db, insts?: Map<string, InstitutionRow>): Promise<InstitutionFamily> {
  return institutionFamily(insts ?? (await loadInstitutionsById(db)));
}

/**
 * 기관의 서재 논문을 이루는 구성원 — 산하를 둔 계열 맨 위면 계열 구성원 전부, 그 밖(잎·산하 기관)은 자기 하나. 페이지 머리 기본 범위(계열)와
 * 같은 묶음이다. "기관의 서재 논문"은 이 하나로 센다(2026-12-02 — 사용자 "파편화는 어떻게 할 건데"): 기관 상세·검증기 선별(첫 프로필 문턱)·
 * 프로필 프롬프트 재료·스냅샷(관리 칸 "달라진 것")·해마다 영역·홈 소식 카드. 전엔 이 중 페이지만 계열이고
 * 나머지는 직접 링크라, 글이 있는 91곳 중 11곳에서 글과 페이지가 다른 묶음을 봤다(Google 글 재료 16편 / 페이지 53편).
 * 직접 편수는 이름을 붙여 보이는 자리(산하 기관 블록·팔레트 "계열 전체 N편 · 직접 M편")에만 남는다.
 * (2026-12-06 멈춤 — 호출 종류 설계 §4: 이 묶음을 읽던 "내 서재에서" 글 재료·다시 쓰기 판단·"언제 기준" 줄은 걷었다.)
 */
export function libraryMembersOf(family: InstitutionFamily, id: string): string[] {
  return family.isParent(id) ? family.membersOf(id) : [id];
}

/** 기관마다 서재 논문 id(distinct · 코드유닛 순) — libraryMembersOf의 링크 합. 링크가 없는 기관은 맵에 없다(호출자가 []로 읽는다). */
export async function loadInstitutionLibraryPaperIds(db: Db, ids: readonly string[], insts?: Map<string, InstitutionRow>): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (ids.length === 0) return out;
  const family = await loadInstitutionFamily(db, insts);
  const membersOf = new Map(ids.map((id) => [id, libraryMembersOf(family, id)] as const));
  const all = [...new Set([...membersOf.values()].flat())];
  const rows = await db.select({ institutionId: paperInstitutions.institutionId, paperId: paperInstitutions.paperId })
    .from(paperInstitutions).where(inArray(paperInstitutions.institutionId, all));
  const byInst = new Map<string, string[]>();
  for (const r of rows) byInst.set(r.institutionId, [...(byInst.get(r.institutionId) ?? []), r.paperId]);
  for (const [id, members] of membersOf) {
    const set = new Set(members.flatMap((m) => byInst.get(m) ?? []));
    if (set.size > 0) out.set(id, [...set].sort(cmpStr));
  }
  return out;
}

export type PaperLink = { paperId: string; institutionId: string };

/**
 * 링크(paper_institutions 행)의 두 투영 — direct: 기관 id → 그 기관 링크 논문 · family: 계열 맨 위 id → 구성원 링크 논문(distinct).
 * family 맵에는 계열 맨 위만 키로 선다(산하가 없는 맨 위는 direct와 같은 집합).
 */
export function familyPaperSets(
  family: InstitutionFamily, links: Iterable<PaperLink>,
): { direct: Map<string, Set<string>>; family: Map<string, Set<string>> } {
  const direct = new Map<string, Set<string>>();
  const byTop = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, k: string, v: string) => {
    let s = m.get(k);
    if (!s) { s = new Set(); m.set(k, s); }
    s.add(v);
  };
  for (const l of links) {
    add(direct, l.institutionId, l.paperId);
    add(byTop, family.topOf(l.institutionId), l.paperId);
  }
  return { direct, family: byTop };
}

/** 편수 두 벌 — direct = 그 기관 링크 논문 수 · family = 산하를 둔 맨 위면 계열 distinct 편수, 아니면 direct와 같다. */
export type FamilyPaperCount = { direct: number; family: number };

/** 링크가 하나라도 있는 기관(직접이든 계열이든)마다 두 수. 없는 기관은 맵에 없다 — 호출자가 0으로 읽는다. */
export function familyPaperCounts(family: InstitutionFamily, links: Iterable<PaperLink>): Map<string, FamilyPaperCount> {
  const sets = familyPaperSets(family, links);
  const out = new Map<string, FamilyPaperCount>();
  for (const id of new Set([...sets.direct.keys(), ...sets.family.keys()])) {
    const direct = sets.direct.get(id)?.size ?? 0;
    out.set(id, { direct, family: family.isParent(id) ? sets.family.get(id)?.size ?? 0 : direct });
  }
  return out;
}
