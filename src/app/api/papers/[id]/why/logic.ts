/**
 * PATCH /api/papers/[id]/why 본체(브리프 §5c) — 논문 페이지 헤더의 "왜 보는가" 인라인 편집.
 *
 * PATCH인 이유: 이 요청은 논문의 **한 필드**만 고친다(폐지된 구 /triage는 확인 시각·지도 입장을
 * 겸했다 — 그 겸업이 "왜 보는가"를 분류 카드에 묶어 두던 것이다). null은 오류가 아니라 **지움**이다 — 사람이 적었던 이유를 거두는 것도 편집이다.
 * 정규화(앞뒤 trim·WHY_NOTE_MAX 2000자·빈 문자열→null — 가운데 줄바꿈 보존)는 corpus/why-note.ts 한 벌이라 업로드 경로와 규칙이 같다.
 */
import { eq } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { normalizeWhyNote, setWhyNote } from "@/corpus/why-note";
import { isUuid } from "@/lib/uuid";
// uuid 관문은 저자 모듈의 것을 그대로 쓴다 — 형식이 아닌 문자열이 그대로 쿼리로 내려가면
// Postgres가 던져 **500**이 된다(M-3: 사용자의 잘못을 서버 고장으로 보고하는 셈).

export type WhyNoteResult =
  | { ok: true; whyNote: string | null }
  | { ok: false; status: 400 | 404; error: string; message?: string }; // 404 = { error: "not_found", message }(감사 B6)

export async function updateWhyNote(db: Db, paperId: string, body: unknown): Promise<WhyNoteResult> {
  if (!isUuid(paperId)) return { ok: false, status: 404, error: "not_found", message: "논문 없음" };
  const raw = (body as { whyNote?: unknown } | null)?.whyNote;
  // 키가 아예 없는 요청은 "지움"이 아니라 **잘못 만든 요청**이다 — null은 명시해야 지운다.
  if (raw === undefined) return { ok: false, status: 400, error: "whyNote가 필요합니다" };
  if (raw !== null && typeof raw !== "string") {
    return { ok: false, status: 400, error: "whyNote는 문자열이거나 null이어야 합니다" };
  }

  const [paper] = await db.select({ id: papers.id }).from(papers).where(eq(papers.id, paperId));
  if (!paper) return { ok: false, status: 404, error: "not_found", message: "논문 없음" };

  const whyNote = normalizeWhyNote(raw);
  await setWhyNote(db, paperId, whyNote);
  // 저장된 값을 그대로 돌려준다 — 화면이 절단·trim 결과를 추측하지 않게(클라의 상한 계산과
  // 서버의 계산이 갈리면 사람은 자기가 적은 것과 다른 줄을 보게 된다).
  return { ok: true, whyNote };
}
