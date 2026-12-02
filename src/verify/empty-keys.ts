/**
 * 저자·기관 프로필 회차의 빈 칸(2026-12-02 — 사용자 "처음 쓰는 건데 바꿀 것 없음이 이상한데?"): 그 엔티티의 지금 절에서 프롬프트가 묻는 칸 중
 * 잠기지 않았고 글이 없는 칸. 프롬프트(빈 칸 안내 · 출력 꼴)와 파서(빈 칸을 비워 둔 답은 빈손)가 같은 판정을 쓴다 — 판정 자체는
 * section-write.ts emptyOpenSectionKeys 한 자리, 여기는 두 팩토리가 같은 읽기를 하게 묶은 것이다.
 */
import type { Db } from "@/db/client";
import { PROMPT_SECTION_KEYS } from "@/classify/entity-kind-tables";
import { loadEntitySections, type SectionKey } from "@/classify/entity-description";
import { emptyOpenSectionKeys } from "@/classify/section-write";

export async function emptyProfileKeys(db: Db, kind: "author" | "institution", id: string): Promise<SectionKey[]> {
  return emptyOpenSectionKeys((await loadEntitySections(db, kind, [id])).get(id), PROMPT_SECTION_KEYS[kind]);
}
