/**
 * 앵커 관리 화면의 순수층(앵커 묶음 A6 · 스펙 §3 · 판정 R21) — 엔티티 페이지 토글(T5)과 /graph 범례(T7)가 같은
 * 규칙·문구·API 래퍼를 읽는 한 벌. **서버·클라 공용**이라 DB를 import하지 않는다: 페이지(서버)는 `listAnchors` 행을
 * 받아 `anchorToggleProps`로 상태를 만들고, 클라 버튼은 `anchorToggleView`로 라벨·비활성을 고른다. 이 계산을
 * "use client" 파일에 두지 않는 이유 — 서버 컴포넌트가 부르면 클라 참조가 되어 실행되지 않는다.
 *
 * 경로: POST /api/anchors · DELETE /api/anchors/[id](여기) · GET /api/anchors·PATCH /api/anchors/order(범례 — T7이
 * 이 파일 끝에 더한다. 상태 조회 경로는 `/api/anchors` 하나다 — R10).
 * 상한(ANCHOR_MAX)은 vocab 한 벌만 읽는다. 409 경쟁(다른 탭이 먼저 6개를 채움)이 있어 활성 버튼도 limit를
 * 받을 수 있다 — 문구는 anchorErrorText 한 곳에서 사람 말로 바꾼다.
 */
import { ANCHOR_MAX, type AnchorKind } from "@/anchors/vocab";
import { apiCall, type EntityApiResult } from "@/app/entity-refresh-client";

export type AnchorToggleProps = { kind: AnchorKind; entityId: string; anchorId: string | null; full: boolean };
export type AnchorToggleView = { action: "add" | "remove"; label: string; disabled: boolean; hint: string | null };

export const ANCHOR_FULL_HINT = `앵커 ${ANCHOR_MAX}개 — /graph 범례에서 하나 내리세요`;

/** 서버(페이지)가 부른다 — `listAnchors` 행(구조만 받는다: DB 타입 비의존)에서 이 엔티티의 토글 상태. */
export function anchorToggleProps(
  rows: readonly { id: string; kind: AnchorKind; entityId: string }[],
  kind: AnchorKind,
  entityId: string,
): AnchorToggleProps {
  const mine = rows.find((r) => r.kind === kind && r.entityId === entityId);
  return { kind, entityId, anchorId: mine?.id ?? null, full: rows.length >= ANCHOR_MAX };
}

/** 상태 3: 앵커임 → 내리기 · 앵커 아님·여유 → 올리기 · 앵커 아님·full → 올리기 비활성 + 안내. */
export function anchorToggleView(p: AnchorToggleProps): AnchorToggleView {
  if (p.anchorId != null) return { action: "remove", label: "앵커에서 내리기", disabled: false, hint: null };
  if (p.full) return { action: "add", label: "앵커로 올리기", disabled: true, hint: ANCHOR_FULL_HINT };
  return { action: "add", label: "앵커로 올리기", disabled: false, hint: null };
}

/** API 오류 코드(T3 라우트 본문 `error`) → 화면 문구. 어휘 밖(400 형식 문구·네트워크·HTTP 문구)은 그대로 보인다. */
export function anchorErrorText(code: string): string {
  if (code === "limit") return ANCHOR_FULL_HINT;
  if (code === "duplicate") return "이미 앵커입니다";
  if (code === "not_found") return "대상을 찾지 못했습니다 — 병합·폐기됐거나 이미 내려졌을 수 있습니다";
  return code;
}

/** POST /api/anchors — 201 {row} · 400 · 404 {error:"not_found"} · 409 {error:"limit"|"duplicate"}. */
export function anchorAdd(kind: AnchorKind, entityId: string): Promise<EntityApiResult<{ row: { id: string } }>> {
  return apiCall<{ row: { id: string } }>("/api/anchors", "POST", { kind, entityId });
}

/** DELETE /api/anchors/[id] — 204(빈 본문은 apiCall이 {}로 읽는다) · 404 {error:"not_found"}. */
export function anchorRemove(id: string): Promise<EntityApiResult<Record<string, never>>> {
  return apiCall<Record<string, never>>(`/api/anchors/${id}`, "DELETE");
}
