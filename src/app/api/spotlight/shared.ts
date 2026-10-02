/**
 * /api/spotlight/* 공용 — 본문 검증과 404 본문 한 벌(스펙 §7 API · 오류 계약 감사 B6).
 * 라우트 파일은 Next가 허용한 export(GET·POST·dynamic …)만 가질 수 있어 검증기는 여기 둔다(api/jobs/shared.ts 관례).
 *
 * 규칙: 본문 형식 오류 = 400 `{ error: 문장 }` · 대상 카드 없음 = 404 `{ error: "not_found", message: "카드 없음" }`.
 * 모르는 키는 거부한다(api/jobs/resume/logic.ts 규약) — 조용히 버리면 `{ cardId, action, kind }` 같은 본문이 "종류도 정했다"로
 * 오해된다. 카드 id는 uuid 형식만 받는다 — 형식이 틀린 id를 DB에 넘기면 uuid 캐스트가 던져 500이 된다(src/lib/uuid.ts).
 * 본문 인자라 형식 오류는 404가 아니라 400이다(같은 파일의 규칙).
 * 본문은 JSON으로 읽는다(req.json). seen·click은 content-type과 무관하게 받는다(sendBeacon의 JSON Blob과 apiCall 둘 다 통과,
 * 판정 R10). feedback·reset은 `requireJson`으로 application/json만 받는다 — 조절·숨김·기록 삭제를 바꾸는 요청이라, 다른
 * 사이트가 CORS 사전 요청 없이 보낼 수 있는 형식(no-cors 폼·beacon의 text/plain)을 거절한다(화면은 apiCall만 쓴다).
 */
import { isUuid } from "@/lib/uuid";
import { isKindId, type KindId } from "@/spotlight/kinds";

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** 한 번의 노출 보고에 싣는 카드 수 상한 — 덱 최대(8)의 여러 배라 정상 경로에서는 닿지 않는다. 본문 크기 가드일 뿐이다. */
export const SEEN_BATCH_MAX = 50;
/** 카드 ⋯ 메뉴(스펙 §5 끝)의 동작 + /spotlight의 숨긴 카드 복구. */
export const FEEDBACK_ACTIONS = ["less", "more", "dismiss", "restore"] as const;
export type FeedbackAction = (typeof FEEDBACK_ACTIONS)[number];
/** 대상 카드 없음 — lineage 404(`{ error: "not_found", message: "논문 없음" }`)와 같은 형상. */
export const CARD_NOT_FOUND = { error: "not_found", message: "카드 없음" } as const;

/** requireJson인데 content-type이 application/json이 아니었다 — 검증기가 이것을 받으면 400으로 답한다(본문은 읽지 않았다). */
const NOT_JSON: unique symbol = Symbol("not_json");

/** media type이 application/json인가(charset 등 매개변수는 무시, 대소문자 무관). */
function isJsonContentType(req: Request): boolean {
  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  return type === "application/json";
}

/** 깨진 JSON은 null로 — 검증기가 "JSON 객체여야 합니다"(400)로 답한다. requireJson이면 content-type부터 본다(위 머리 주석). */
export async function readBody(req: Request, opts: { requireJson?: boolean } = {}): Promise<unknown> {
  if (opts.requireJson && !isJsonContentType(req)) return NOT_JSON;
  return req.json().catch(() => null);
}

function objectWith(body: unknown, allowed: readonly string[]): Parsed<Record<string, unknown>> {
  if (body === NOT_JSON) return { ok: false, error: "content-type은 application/json이어야 합니다" };
  if (body == null || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "본문은 JSON 객체여야 합니다" };
  const extra = Object.keys(body).filter((k) => !allowed.includes(k));
  if (extra.length > 0) return { ok: false, error: `알 수 없는 필드: ${extra.join(", ")}` };
  return { ok: true, value: body as Record<string, unknown> };
}

/** { cardIds: uuid[1..50] } → 중복을 뺀 id 목록(같은 카드를 한 보고에 두 번 세지 않는다). */
export function parseSeen(body: unknown): Parsed<string[]> {
  const o = objectWith(body, ["cardIds"]);
  if (!o.ok) return o;
  const ids: unknown = o.value.cardIds;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > SEEN_BATCH_MAX) {
    return { ok: false, error: `cardIds는 1~${SEEN_BATCH_MAX}개의 배열이어야 합니다` };
  }
  if (!ids.every((v) => isUuid(v))) return { ok: false, error: "cardIds에 uuid가 아닌 값이 있습니다" };
  return { ok: true, value: [...new Set(ids as string[])] };
}

export function parseCardId(body: unknown): Parsed<string> {
  const o = objectWith(body, ["cardId"]);
  if (!o.ok) return o;
  return isUuid(o.value.cardId) ? { ok: true, value: o.value.cardId } : { ok: false, error: "cardId는 uuid여야 합니다" };
}

export function parseFeedback(body: unknown): Parsed<{ cardId: string; action: FeedbackAction }> {
  const o = objectWith(body, ["cardId", "action"]);
  if (!o.ok) return o;
  const { cardId, action } = o.value;
  if (!isUuid(cardId)) return { ok: false, error: "cardId는 uuid여야 합니다" };
  if (typeof action !== "string" || !(FEEDBACK_ACTIONS as readonly string[]).includes(action)) {
    return { ok: false, error: `action은 ${FEEDBACK_ACTIONS.join("|")}만 허용됩니다` };
  }
  return { ok: true, value: { cardId, action: action as FeedbackAction } };
}

/** {} = 전부 초기화 · { kind } = 그 종류의 조절만 되돌림(R16). 본문 없음(null)은 400 — 기록을 지우는 요청이라 모양이 맞을 때만 받는다. */
export function parseReset(body: unknown): Parsed<{ kind: KindId | null }> {
  const o = objectWith(body, ["kind"]);
  if (!o.ok) return o;
  const kind = o.value.kind;
  if (kind === undefined) return { ok: true, value: { kind: null } };
  return isKindId(kind) ? { ok: true, value: { kind } } : { ok: false, error: "kind가 스포트라이트 종류가 아닙니다" };
}
