// note 제안 승인(H-2a §5e) — task_link·concept_link·benchmark_link를 기존 매핑 테이블에 착지.
// area_suggest는 §5e에 따라 개별 승인 대상 아님(제외). approveUnclassifiedPaper 패턴 동형
// (실존 검증 → 삽입 → inbox approved).
//
// ⚠ 개념 층 §2.1(2026-09-20) 뒤로 **개념 채널의 isNew 카드는 더 이상 생산되지 않는다** — 인입이
// 그 자리에서 자동 승인한다(src/notes/auto-approve.ts). 이 골격의 isNew 생성 갈래(origin
// "promoted"·dedup 재통과)는 벤치마크 채널과 **과거에 적립된 개념 카드**를 위해 남는다. 자동
// 생성분의 계보 컬럼(created_by·first_paper_id·created_reason)은 여기서 채우지 않는다: 이 경로는
// "사람이 승인했다"는 사실을 적는 자리라 자동 생성의 출처를 적으면 두 사실이 한 행에서 섞인다.
//
// E-Task 2: 구 approveNoteTaskLink/ConceptLink/BenchmarkLink 3벌(벤치마크판 주석이 "완전 동형" 자인)을
// 공통 골격 approveNoteLink 1벌 + 채널 기술자(note-channels.ts)로 통합. 골격은 실존 검증 → dedup
// 재통과 → 신규 생성/기존 링크 → quotes coalesce → approvedAs 기록이고, 채널별 차이(활성 필터·dedup
// 규칙·origin·source·isPrimary)는 전부 기술자 필드다 — 채널 +1이면 이 파일은 코드 무변.
import { eq } from "drizzle-orm";
import { classifyInbox } from "@/db/schema";
import type { Db } from "@/db/client";
import { labelFromSlug } from "./label-from-slug";
import { findLinkableEntity, type NoteChannel } from "./note-channels";

type ApproveResult = { ok: true } | { ok: false; error: string };
// quotes는 optional — 링크 quotes Task 1 이전에 적립된 구형 카드에는 키 자체가 없다(null 착지).
type NotePayload = { paperId: string; slug: string; isNew?: boolean; quotes?: string[] };

/** payload quotes → 링크 컬럼 값. 빈 배열·부재 모두 null — []를 저장하면 coalesce(기존, 새 값)가
 *  non-null로 보고 이후 재충전(Pass B 재실행·재승인)을 막는다(ingest-note.ts 자동 적용과 같은 규칙). */
function quotesOf(payload: NotePayload): string[] | null {
  return Array.isArray(payload.quotes) && payload.quotes.length > 0 ? payload.quotes : null;
}

type LoadedNoteRow = { error: string } | { payload: NotePayload };

async function loadNoteRow(db: Db, inboxId: string, kind: NoteChannel["inboxKind"]): Promise<LoadedNoteRow> {
  const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
  if (!row) return { error: "인박스 행 없음" };
  if (row.status !== "pending") return { error: "이미 처리된 행" };
  if (row.kind !== kind) return { error: "kind 불일치" };
  return { payload: row.payload as NotePayload };
}

// E-1: 승인 시점 override — dedup(concept-dedup)이 일부러 놓치는 "의미 유사"를 사람이 승인 시점에
// 교정하는 자리(3단 방어의 빈 칸). slug override는 그 slug로 조회/생성(원 제안 slug 대신) — 조회되면
// 기존 연결(원 제안이 isNew=true였어도 신규 생성 안 함이 교정의 핵심). name override는 신규 생성 시
// 표시명(labelFromSlug 기본값 대체). override는 우회로가 아니다 — 아래 골격의 기존 가드
// (statusCol='active' 확인·isNew=false 실존 검증·merged dead-pointer 차단·slug unique 제약)를
// override 유무와 무관하게 동일하게 통과해야 한다(override는 "어떤 slug로 그 가드를 태울지"만 바꾼다).
type ApproveOverride = { slug?: string; name?: string };

/**
 * 채널 공통 승인 골격 — 어느 채널이냐는 기술자가 전부 답한다(note-channels.ts).
 *
 * 실존 검증: findLinkableEntity(statusCol 있으면 active만 — merged 개념/벤치마크는 죽은 포인터라
 * 승인 링크 대상에서 제외·D 가드). override.slug도 이 필터를 통과해야 링크된다 — merged slug로
 * override해도 여기선 안 잡히고, 아래 생성 갈래도 slug unique 제약(merged 행이 이미 점유)에 막혀
 * 실패한다(override가 merged 가드의 우회로가 되지 않음).
 *
 * dedup 재통과: 승인 시에도 게이트를 태운다(B — pending 대기 중 다른 엔티티가 먼저 승인/수확/시드돼
 * 접힘 관계가 생겼을 수 있음. §6b: 승인이 파편화를 만들지 않게). override.slug도 동일하게 태운다.
 * 게이트 없는 채널(task — 기술자 dedup: null)은 이 단계가 없다(구 approveNoteTaskLink 그대로).
 */
export async function approveNoteLink(db: Db, channel: NoteChannel, inboxId: string, override?: ApproveOverride): Promise<ApproveResult> {
  const loaded = await loadNoteRow(db, inboxId, channel.inboxKind);
  if ("error" in loaded) return { ok: false, error: loaded.error };
  const { paperId, isNew } = loaded.payload;
  const slug = override?.slug ?? loaded.payload.slug;

  let entity = await findLinkableEntity(db, channel, slug);
  if (!entity) {
    if (!isNew) return { ok: false, error: channel.notFoundError };

    // 승인 시점 dedup 재통과(위 도크) — false-new면 새로 만들지 않고 그 기존 엔티티에 링크.
    const resolved = channel.dedup ? (await channel.dedup(db, [{ slug, reason: "", quotes: [], isNew: true }]))[0] : null;
    if (resolved && resolved.isNew === false) {
      entity = await findLinkableEntity(db, channel, resolved.slug);
      if (!entity) return { ok: false, error: channel.createFailedError };
    } else {
      // 신규 생성(§5e 승격 — origin·status·cwcId 어휘는 기술자 insertEntity에 표면화).
      // C-2③: name은 slug 그대로가 아니라 사람이 읽는 표시명(labelFromSlug) — 칩·정렬 품질.
      // override.name이 있으면 그것으로 대체(정경 명칭 교정 — 신규 생성 시에만 의미 있음).
      const inserted = await channel.insertEntity(db, { slug, name: override?.name ?? labelFromSlug(slug) });
      // 동시 승인 레이스 또는 slug가 이미 non-active(merged 등) 상태로 존재 → returning이 비고,
      // 재조회(같은 활성 필터)도 못 찾으면 실패(merged 위로 덮어쓰지 않음 — dead pointer를
      // override로 되살리지 않는다). 레이스 쪽은 slug 재조회가 잡아 멱등.
      entity = inserted ?? (await findLinkableEntity(db, channel, slug));
      if (!entity) return { ok: false, error: channel.createFailedError };
    }
  }

  // quotes(링크 quotes Task 1)는 coalesce upsert(기술자 insertApprovedLink) — 기존 링크(note_auto 등)의
  // 빈 자리만 카드 payload로 채우고, 이미 있는 quotes는 안 덮는다. source·isPrimary 취급은 채널 차이라
  // 기술자에 있다(task만 manual 승격·primary 계산 — §6b: 승인이 기존 primary 배치를 흔들지 않음).
  await channel.insertApprovedLink(db, { paperId, entityId: entity.id, quotes: quotesOf(loaded.payload) });

  // approvedAs(E-1): 실제로 연결/생성된 최종 slug·name을 감사 기록(다음 배치의 "교정 사례" 학습 재료).
  await db.update(classifyInbox)
    .set({ status: "approved", payload: { ...(loaded.payload as object), approvedAs: { slug: entity.slug, name: entity.name } } })
    .where(eq(classifyInbox.id, inboxId));
  return { ok: true };
}

type RejectResult = { ok: true } | { ok: false; status: number; error: string };

/** 인박스 행 거절(모든 kind 공통) + §5d 선택적 사유를 payload.rejectReason에 병합(다음 배치 거절 피드용). */
export async function rejectSuggestion(db: Db, inboxId: string, reason?: string): Promise<RejectResult> {
  const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
  if (!row) return { ok: false, status: 404, error: "인박스 행 없음" };
  if (row.status !== "pending") return { ok: false, status: 409, error: "이미 처리된 행" };
  const trimmed = typeof reason === "string" ? reason.trim().slice(0, 300) : "";
  const payload = trimmed ? { ...(row.payload as object), rejectReason: trimmed } : row.payload;
  await db.update(classifyInbox).set({ status: "rejected", payload }).where(eq(classifyInbox.id, inboxId));
  return { ok: true };
}
