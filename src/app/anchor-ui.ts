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
import { apiCall, serverCode, type ApiFail, type EntityApiResult } from "@/app/api-call";
import type { AnchorStat, AssignOutput } from "@/anchors/assign";
import type { Proposal } from "@/anchors/proposals";
import type { AnchorReview } from "@/anchors/review";
import type { SkyOrderView } from "@/anchors/sky-order-store";
import { eunneun, gwa, iga } from "@/lib/ko-particle";
import type { PromotionPreview } from "@/anchors/preview";
import type { PaletteItem } from "@/app/api/palette/route";

// from: 이 엔티티 페이지 경로 — full 안내의 /anchors 링크에 ?from=을 싣는다(audit A90). 없으면 싣지 않는다.
export type AnchorToggleProps = { kind: AnchorKind; entityId: string; anchorId: string | null; full: boolean; from?: string };
export type AnchorToggleView = { action: "add" | "remove"; label: string; disabled: boolean; hint: string | null };

export const ANCHOR_FULL_HINT = `앵커 ${ANCHOR_MAX}개 — 앵커 관리에서 하나 내리세요`; // 감사 B5: 옆 링크 "앵커 관리 열기 →"와 같은 말

/** 서버(페이지)가 부른다 — `listAnchors` 행(구조만 받는다: DB 타입 비의존)에서 이 엔티티의 토글 상태. */
export function anchorToggleProps(
  rows: readonly { id: string; kind: AnchorKind; entityId: string }[],
  kind: AnchorKind,
  entityId: string,
  from?: string,
): AnchorToggleProps {
  const mine = rows.find((r) => r.kind === kind && r.entityId === entityId);
  const base = { kind, entityId, anchorId: mine?.id ?? null, full: rows.length >= ANCHOR_MAX };
  return from === undefined ? base : { ...base, from };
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
  if (code === "duplicate" || code === "already_anchor") return "이미 앵커입니다"; // already_anchor = 미리보기 409(/anchors)
  if (code === "not_found") return "대상을 찾지 못했습니다 — 병합·폐기됐거나 이미 내려졌을 수 있습니다";
  if (code === "mismatch") return "앵커 목록이 다른 곳에서 바뀌었습니다 — 새로 읽어 다시 시도하세요";
  return code;
}

/** 실패 결과 → 화면 문구. 날 코드(serverCode)로 고른다 — apiCall의 error는 이미 공용 표(api-error-text)로 풀려
 *  not_found가 범용 문구가 되므로, 앵커 전용 문구를 지키려면 코드를 봐야 한다(감사 B6). 본문 코드가 없으면 error 그대로. */
export function anchorFailText(r: ApiFail): string {
  return anchorErrorText(serverCode(r) ?? r.error);
}

/** POST /api/anchors — 201 {row} · 400 · 404 {error:"not_found"} · 409 {error:"limit"|"duplicate"}. */
export function anchorAdd(kind: AnchorKind, entityId: string): Promise<EntityApiResult<{ row: { id: string } }>> {
  return apiCall<{ row: { id: string } }>("/api/anchors", "POST", { kind, entityId });
}

/** DELETE /api/anchors/[id] — 204(빈 본문은 apiCall이 {}로 읽는다) · 404 {error:"not_found"}. */
export function anchorRemove(id: string): Promise<EntityApiResult<Record<string, never>>> {
  return apiCall<Record<string, never>>(`/api/anchors/${id}`, "DELETE");
}

// ── /graph 범례(T7) 몫 ─────────────────────────────────────────────────────────

/** GET /api/anchors 응답 = 로더 부산물 그대로(A7 — 클라는 계산하지 않는다). 경로는 이것 하나다(R10).
 *  review·sky는 `?detail=1`(앵커 관리 페이지)일 때만 싣는다 — 지도 범례는 작은 조종 칸이라 목록을 받지 않는다(2026-11-18 사용자 "파편화 없이"). */
export type AnchorsState = {
  anchors: AnchorStat[]; overlaps: AssignOutput["overlaps"]; proposals: Proposal[]; residualCount: number; paperCount: number;
  /** 잔여 구성 · 두 앵커 사이 별(review.ts) — 관리 페이지만. */
  review?: AnchorReview;
  /** 하늘의 앵커 순서(지도와 같은 판단 — src/anchors/sky-order-store.ts) — 관리 페이지만. */
  sky?: SkyOrderView;
};

/** GET /api/anchors — cache: "no-store"(범례가 낡은 상태를 보지 않게). 공용 헬퍼가 cache 옵션을 받게 되어(감사 A80)
 *  자체 fetch 사본을 지웠다. detail = 관리 페이지의 점검 목록(review)·하늘 순서(sky)까지. */
export function anchorStateFetch(detail = false): Promise<EntityApiResult<AnchorsState>> {
  return apiCall<AnchorsState>(detail ? "/api/anchors?detail=1" : "/api/anchors", "GET", undefined, { cache: "no-store" });
}

/** PATCH /api/anchors/order — ids는 현재 집합과 정확히 같아야 한다(T3 400 mismatch). 순서 = 색(R2). */
export function anchorReorder(ids: readonly string[]): Promise<EntityApiResult<{ ok: true }>> {
  return apiCall<{ ok: true }>("/api/anchors/order", "PATCH", { ids: [...ids] });
}

/**
 * 범례 변경(POST·DELETE·PATCH) 한 번의 순서. 실패해도 목록을 다시 읽는다 — 실패의 흔한 원인(mismatch·limit·not_found)이
 * "다른 탭이 먼저 바꿈"이라, 낡은 목록을 그대로 두면 다음 시도도 같은 이유로 실패한다. 문구를 먼저 알리고 재조회한다.
 * 재조회 함수는 성공 경로와 같은 것(범례의 reload)을 받는다. 반환 = 변경 성공 여부.
 */
export async function anchorMutate(
  op: () => Promise<EntityApiResult<unknown>>,
  deps: { reload: () => Promise<void>; onError: (msg: string) => void },
): Promise<boolean> {
  const r = await op();
  if (!r.ok) deps.onError(anchorFailText(r));
  await deps.reload();
  return r.ok;
}

/** 순서 한 칸 이동 — 끝 밖·모르는 id는 그대로(범례 버튼은 끝에서 비활성이라 도달하지 않는다). */
export function moveInOrder(ids: readonly string[], id: string, dir: -1 | 1): string[] {
  const out = [...ids];
  const i = out.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= out.length) return out;
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** 거의 같은 앵커 쌍(A9 — 막지 않고 알림 · 문턱 OVERLAP_WARN은 로더가 이미 걸렀다). 지도 범례와 관리 페이지가 같은 말을 쓴다.
 *  옛 "A ↔ B 거의 같은 축(0.90)"은 "축"이 내부 말이라 바꿨다(지도 보기 구조 2026-11-18) — 수(두 앵커 중심의 닮음)는 줄의 title로. */
export function overlapLines(state: Pick<AnchorsState, "anchors" | "overlaps">): string[] {
  const name = new Map(state.anchors.map((a) => [a.id, a.name]));
  return state.overlaps.map((o) => {
    const a = name.get(o.a) ?? "?", b = name.get(o.b) ?? "?";
    return `${a}${gwa(a)} ${b}${eunneun(b)} 거의 같은 주제입니다`;
  });
}

/** 색 순서 — ▲▼ 목록의 머리(지도 앵커 범례 · /anchors). 이 순서가 색을 정하고, 하늘의 자리 순서와는 다르다(자리는 인용으로 정한다). */
export const COLOR_ORDER_HEAD = "색 순서";
export const COLOR_ORDER_HELP = "▲▼로 바꾸면 앵커 색이 바뀝니다. 하늘의 자리는 인용으로 정해 따로 둡니다.";

/** 승격 제안 머리(지도 범례 · /anchors 후보 — 한 문구). 줄 세우기는 proposals.ts(잔여에 든 비율의 아래 한계 순 · 태스크 먼저 · 범용 제외). */
export const PROPOSALS_HEAD = "승격 제안(태스크 먼저 · 잔여에 든 비율 순 · 편수가 적으면 낮춰 셈)";
/** 승격 제안 한 줄의 수 — "잔여 30/30편"(그 개념·태스크가 걸린 논문 중 잔여에 든 논문). */
export const proposalShareText = (p: Pick<Proposal, "residualCount" | "linkedCount">): string => `잔여 ${p.residualCount}/${p.linkedCount}편`;
export const proposalShareTitle = (p: Pick<Proposal, "name" | "residualCount" | "linkedCount">): string =>
  `${p.name}${iga(p.name)} 걸린 논문 ${p.linkedCount}편 중 ${p.residualCount}편이 어느 앵커에도 들지 않았습니다`;

/** 엔티티 페이지 경로. slug가 빈 문자열(대상이 사라진 앵커 — 판정 R1·R12)이면 null: 빈 경로 링크를 만들지 않는다(M21). */
export function anchorEntityHref(kind: AnchorKind, slug: string): string | null {
  if (slug === "") return null;
  return kind === "method" ? `/concepts/${slug}` : `/tasks/${slug}`;
}

/** 대상이 사라진 앵커 행의 표시(로더의 자리표시 이름 대신 — 범례가 [내리기]를 권한다). */
export const ANCHOR_GONE_LABEL: Record<AnchorKind, string> = { method: "[삭제된 개념]", task: "[삭제된 태스크]" };

/**
 * 범례 행 상태 셋. gone = 대상 엔티티가 없거나 비활성(로더가 slug ""로 싣는다 — 링크·순서 없이 [내리기]만) ·
 * empty = 엔티티는 살아 있으나 재료 0(링크 논문 0 ∧ 정의 임베딩 대기 — 다음 큐레이션 회차가 채울 수 있다) · live.
 */
export function legendRowState(a: Pick<AnchorStat, "slug" | "noMaterial">): "gone" | "empty" | "live" {
  if (a.slug === "") return "gone";
  return a.noMaterial ? "empty" : "live";
}

// ── 앵커 관리 페이지(/anchors) 몫 ────────────────────────────────────────────────

/** GET /api/anchors/preview 응답 — 후보 이름·종류·id + 순수 미리보기(@/anchors/preview). */
export type AnchorPreview = PromotionPreview & { name: string; kind: AnchorKind; entityId: string };

/** GET /api/anchors/preview — 200 · 400 {error:"kind"|"entity_id"} · 404 not_found · 409 already_anchor. signal: 늦은 응답 버리기. */
export function anchorPreviewFetch(kind: AnchorKind, entityId: string, signal?: AbortSignal): Promise<EntityApiResult<AnchorPreview>> {
  const qs = new URLSearchParams({ kind, entityId });
  return apiCall<AnchorPreview>(`/api/anchors/preview?${qs}`, "GET", undefined, { cache: "no-store", signal });
}

/** GET /api/palette?q=&scope=anchor — 개념·태스크 후보(entityId 포함 · 이미 앵커 제외). ⌘K 항목 형상 그대로. */
export function anchorCandidateSearch(q: string, signal?: AbortSignal): Promise<EntityApiResult<{ items?: PaletteItem[] }>> {
  return apiCall<{ items?: PaletteItem[] }>(`/api/palette?q=${encodeURIComponent(q)}&scope=anchor`, "GET", undefined, { signal });
}

/** 팔레트 항목 종류 → 앵커 종류(개념 = method). 개념·태스크 밖이면 null. */
export function paletteAnchorKind(type: PaletteItem["type"]): AnchorKind | null {
  return type === "concept" ? "method" : type === "task" ? "task" : null;
}

/** 미리보기 한 줄 — "소속 K편 · 잔여 N → M · 겹침: X 0.83 ⚠". 겹침은 가장 가까운 앵커 하나(⚠ = OVERLAP_WARN 이상). */
export function previewLine(p: Pick<PromotionPreview, "candidateCount" | "residualBefore" | "residualAfter" | "overlaps" | "noMaterial">): string {
  const parts = [p.noMaterial ? "소속 0편(재료 없음)" : `소속 ${p.candidateCount}편`, `잔여 ${p.residualBefore} → ${p.residualAfter}`];
  const top = p.overlaps[0];
  if (top) parts.push(`겹침: ${top.withName} ${top.sim.toFixed(2)}${top.warn ? " ⚠" : ""}`);
  return parts.join(" · ");
}
