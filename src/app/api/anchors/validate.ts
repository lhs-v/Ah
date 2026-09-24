/** 앵커 API 본문 검증. db/client를 import하지 않는 순수 파일이다(reconcile/validate.ts 관례 — 테스트가 연결을 열지 않게).
 *  uuid 형식은 DB에 묻기 전에 끊는다. 형식 밖 문자열을 uuid 컬럼에 넣으면 PG가 500을 던진다(entity-sections/logic.ts와
 *  같은 판단이고 정규식도 같다). */
import { ANCHOR_KINDS, ANCHOR_MAX, type AnchorKind } from "@/anchors/vocab";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}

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
