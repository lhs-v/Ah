/** 앵커 API 본문 검증. db/client를 import하지 않는 순수 파일이다(reconcile/validate.ts 관례 — 테스트가 연결을 열지 않게).
 *  uuid 형식은 DB에 묻기 전에 끊는다. 형식 밖 문자열을 uuid 컬럼에 넣으면 PG가 500을 던진다(isUuid 한 벌 — @/lib/uuid). */
import { ANCHOR_KINDS, ANCHOR_MAX, type AnchorKind } from "@/anchors/vocab";
import { isUuid } from "@/lib/uuid";


const asRecord = (b: unknown) => (b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : null);

export function parseAnchorPost(body: unknown): { kind: AnchorKind; entityId: string } | null {
  const b = asRecord(body);
  if (!b || !(ANCHOR_KINDS as readonly unknown[]).includes(b.kind) || !isUuid(b.entityId)) return null;
  return { kind: b.kind as AnchorKind, entityId: b.entityId };
}

/** 순서 PATCH 본문. 여기서는 형식만 본다(uuid·중복 없음·최대 ANCHOR_MAX). "현재 집합과 같은가"는 저장소(reorderAnchors)가 DB와 대조한다. */
export function parseAnchorOrder(body: unknown): string[] | null {
  const ids = asRecord(body)?.ids;
  if (!Array.isArray(ids) || ids.length > ANCHOR_MAX || !ids.every(isUuid) || new Set(ids).size !== ids.length) return null;
  return ids as string[];
}

/** 미리보기 질의(GET /api/anchors/preview?kind=&entityId=) — 틀린 인자 이름을 그대로 돌려준다(400 {error:"kind"|"entity_id"}). kind를 먼저 본다. */
export function parseAnchorPreviewQuery(sp: URLSearchParams): { kind: AnchorKind; entityId: string } | { error: "kind" | "entity_id" } {
  const kind = sp.get("kind");
  const entityId = sp.get("entityId");
  if (!(ANCHOR_KINDS as readonly unknown[]).includes(kind)) return { error: "kind" };
  if (!isUuid(entityId)) return { error: "entity_id" };
  return { kind: kind as AnchorKind, entityId };
}
