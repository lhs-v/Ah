/**
 * POST /api/institutions/aliases/repromote { raws[] } 본체(기관 스펙 §6 표 4행) — 승격 버킷으로 되돌린다.
 * 쓰임 둘: ① llm이 skip("기관이 아님")으로 판정한 표기를 다시 묻기 ② verify_attempts 3회 소진으로
 * 기아 상태가 된 raw 재시도(§5.6 "버튼이 0으로 리셋"의 별칭판 — 기관 행 쪽 리셋은 refresh API가 한다).
 *
 * **전부 아니면 전무**: 하나라도 없는 raw가 있으면 404 + missing 목록으로 끊고 아무것도 쓰지 않는다.
 * 별칭 표(§8)가 체크박스 묶음으로 보내므로, 부분 성공은 화면이 "어느 것이 적용됐는지" 말할 수 없다.
 *
 * institution_id는 **건드리지 않는다** — 판정이 다시 날 때까지 기존 링크를 끊을 이유가 없고(재구축이
 * aliases를 읽으므로 null로 내리면 그 순간 논문 링크가 사라진다), promote apply가 어차피 덮는다.
 * 그래서 이 API는 **재구축을 부르지 않는다**(D8 — 매핑이 안 바뀐다: §3.4 "원천은 rebuild 하나"의 역).
 * source='manual' 행도 받는다: 사람이 자기 결정을 도로 자동 판정에 맡기는 것은 정당한 의도다.
 * 원장 행도 남기지 않는다 — 귀속이 바뀐 게 아니라 "다시 묻기"다(§3.3 action 어휘에 자리가 없다, D6 정신).
 */
import { inArray } from "drizzle-orm";
import { institutionAliases } from "@/db/schema";
import type { Db } from "@/db/client";

export type RepromoteResult =
  | { ok: true; count: number }
  | { ok: false; status: 400; error: string }
  | { ok: false; status: 404; error: "not_found"; message: string; missing: string[] }; // 404 = { error: "not_found", message }(감사 B6)

export async function repromoteAliases(db: Db, raws: unknown): Promise<RepromoteResult> {
  if (!Array.isArray(raws) || raws.length === 0 || raws.some((r) => typeof r !== "string" || r.trim() === "")) {
    return { ok: false, status: 400, error: "raws는 비어 있지 않은 문자열 배열이어야 합니다" };
  }
  const wanted = [...new Set(raws as string[])];
  return db.transaction(async (tx): Promise<RepromoteResult> => {
    const found = await tx.select({ raw: institutionAliases.raw }).from(institutionAliases)
      .where(inArray(institutionAliases.raw, wanted));
    const have = new Set(found.map((f) => f.raw));
    const missing = wanted.filter((r) => !have.has(r));
    if (missing.length > 0) {
      return { ok: false, status: 404, error: "not_found", message: `없는 별칭이 있습니다: ${missing.join(", ")}`, missing };
    }
    const updated = await tx.update(institutionAliases)
      .set({ source: "pending", verifyAttempts: 0, decidedAt: null })
      .where(inArray(institutionAliases.raw, wanted))
      .returning({ raw: institutionAliases.raw });
    return { ok: true, count: updated.length };
  });
}
