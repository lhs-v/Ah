/**
 * Pass D 프런트 Task 3 — /api/entity-sections POST 본문 순수 검증(notes/policy logic 동형).
 * route.ts는 얇은 HTTP 어댑터만 — 검증은 여기 순수 함수.
 *
 * kind 화이트리스트가 이 검증에서 제일 중요하다: entity_sections는 다형(FK 없음)이라 참조 무결성이
 * DB가 아니라 애플리케이션의 kind 필터에 있다(schema.ts 헤더) — 여기가 그 필터의 입구다.
 */
import { SECTION_KEYS } from "@/db/schema";
import type { EntityKind, SectionKey } from "@/classify/entity-description";
import { ENTITY_KINDS } from "@/classify/entity-kind-tables";

export type SectionCommand =
  | { action: "save"; kind: EntityKind; id: string; sectionKey: SectionKey; text: string }
  | { action: "unlock"; kind: EntityKind; id: string; sectionKey: SectionKey };

export type ValidateSectionPostResult = { ok: true; cmd: SectionCommand } | { ok: false; error: string };

/**
 * 본문 길이 상한. 절 컬럼은 text라 DB 상한이 없고(ingest-enrich.ts의 upsert values 주석 —
 * LLM 쪽 제어는 프롬프트의 분량 지시뿐), 사용자 입력만 여기서 막는다 — 실수로 파일을 통째로
 * 붙여넣는 사고의 안전망이지 정밀한 편집 규칙이 아니다.
 */
export const MAX_SECTION_TEXT = 20000;

/** uuid 형식(버전 무관 8-4-4-4-12 hex). DB에 물어보기 전에 형식 오류를 400으로 끊는 용도다. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateSectionPost(body: unknown): ValidateSectionPostResult {
  if (body == null || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "잘못된 요청 본문" };
  }
  const b = body as Record<string, unknown>;

  // 화이트리스트는 EntityKind 전수 배열에서 파생한다(sectionKey의 SECTION_KEYS 검증과 같은 문법 —
  // E-Task 1: 리터럴 3연 비교였던 자리. enum에 kind가 늘면 자동 수용되고 오류 문구도 같이 자란다).
  const rawKind = b.kind;
  if (typeof rawKind !== "string" || !(ENTITY_KINDS as readonly string[]).includes(rawKind)) {
    return { ok: false, error: `kind는 ${ENTITY_KINDS.join("|")}만 허용됩니다` };
  }
  const kind = rawKind as EntityKind;

  const id = b.id;
  if (typeof id !== "string" || !UUID_RE.test(id)) {
    return { ok: false, error: "id는 uuid 형식이어야 합니다" };
  }

  const sectionKey = b.sectionKey;
  if (typeof sectionKey !== "string" || !(SECTION_KEYS as readonly string[]).includes(sectionKey)) {
    return { ok: false, error: `sectionKey는 ${SECTION_KEYS.join("|")}만 허용됩니다` };
  }
  const key = sectionKey as SectionKey;

  if (b.action === "unlock") {
    return { ok: true, cmd: { action: "unlock", kind, id, sectionKey: key } };
  }
  if (b.action !== "save") {
    return { ok: false, error: "action은 save|unlock만 허용됩니다" };
  }

  const text = b.text;
  if (typeof text !== "string" || text.trim() === "") {
    // 저장 계층(saveUserSection)과 같은 잣대 — 빈 본문 저장은 "지우기"라는 다른 행위다.
    return { ok: false, error: "text는 공백이 아닌 본문이어야 합니다" };
  }
  if (text.length > MAX_SECTION_TEXT) {
    return { ok: false, error: `text는 ${MAX_SECTION_TEXT}자 이하여야 합니다` };
  }

  return { ok: true, cmd: { action: "save", kind, id, sectionKey: key, text } };
}
