// 새 개념 자동 승인 3갈래(개념 층 §2.1 · 사용자 결정 K2) — 인입이 낸 isNew 개념을 사람 대기 없이
// 즉시 처리한다. 구 구조는 "인박스 pending 카드 → 사람 승인(approveNoteLink)"이었고 그 대기열이
// 개념 카탈로그의 병목이었다: 승인이 밀리면 개념이 안 생기고, 개념이 없으면 페이지도 그래프도
// 비었다. 이제 전부 자동으로 들이고 **큐레이터가 뒤에서 병합·개명으로 정리**한다(§3).
//
// 승인 골격(approve-suggestion.ts approveNoteLink)을 재사용하지 않는 이유는 계보다: 그쪽은
// **사람의 승인**을 적는 경로라(origin "promoted"·approvedAs 감사) 자동 생성분의
// created_by/first_paper_id/created_reason(§2.2)을 담을 자리가 없고, 인박스 행을 pending에서
// 끌어오는 로더(loadNoteRow)가 앞에 붙어 있어 "행을 만들면서 동시에 처리한다"는 이 경로와
// 방향이 반대다. 대신 **링크 쓰기만은 기술자를 재사용한다**(conceptChannel.insertAutoLink) —
// source/coalesce 규칙이 두 벌이 되면 드리프트한다(note-channels.ts 머리주석의 원칙).
//
// 인박스 행은 사라지지 않는다. status만 갈리고(rejected/approved/pending) reason·quotes·paperId가
// 남아 **계보 원장**이 된다 — 개념 페이지의 "계보" 블록(T9 loadConceptLineage)이 이 행의 최초
// approved 1건에서 근거 인용을 읽고, 재상정 가드(§5d)가 rejected 행을 거절 기억으로 읽는다.
import { and, asc, eq, sql } from "drizzle-orm";
import { classifyInbox, methods } from "@/db/schema";
import type { Db } from "@/db/client";
import { looksLikePaperName } from "@/journey/paper-name";
import { labelFromSlug } from "./label-from-slug";
import { findLinkableEntity, KIND_OF, loadActiveConcepts, NOTE_CHANNEL_BY_INBOX_KIND } from "./note-channels";
import { topSimilarConcept, type ExistingConcept } from "./similar-concepts";

/** fold 대조 어휘 = 인입 dedup 게이트와 **같은 함수**(note-channels.ts가 집 — 그쪽 도크 참조).
 *  여기서 재수출하는 것은 소비처의 입구를 하나로 두기 위해서다(구현은 한 벌). */
export { loadActiveConcepts } from "./note-channels";

/** 규칙 fold 문턱(Jaccard) — 정본은 여기 한 곳(스펙 §2.1). 0.6은 "토큰 다섯 중 셋 겹침"쯤이라
 *  표기 변형(retrieval-augmented-generation-rag)은 접고 일반어 한 토큰 공유(…-learning류)는
 *  안 접는다. 오접기의 비용은 큐레이터의 되돌리기 한 번이고, 안 접기의 비용은 파편 한 행이다. */
export const AUTO_FOLD_MIN_SCORE = 0.6;

/** 3갈래의 결과 + slug 점유 코너. skipped는 스켈레톤 계약에 없던 4번째 변종이다: slug를 비active
 *  (merged·pending) 개념이 점유하면 생성도 fold도 못 하는데, 죽은 포인터를 자동으로 되살리는 것보다
 *  원장 행을 pending으로 남겨 사람에게 넘기는 쪽이 덜 틀리다. */
export type AutoApproveOutcome =
  | { kind: "rejected_paper_name" }
  /** ledgered=false는 **R14 멱등 재현**이다: 이미 있는 approved 원장의 결과를 되읽었을 뿐 새 원장 행도
   *  새 링크도 쓰지 않았다. 호출부(ingestSuggestions)가 deposited("이 논문이 인박스에 남긴 흔적 수")를
   *  세는 근거라, 이 불리언이 없으면 재실행마다 쓰지도 않은 행이 카운터에서 늘어난다. */
  | { kind: "folded"; methodId: string; score: number; ledgered: boolean }
  | { kind: "created"; methodId: string }
  | { kind: "skipped"; why: "slug_taken" };

export type AutoApproveInput = {
  paperId: string;
  /** looksLikePaperName의 대조 대상 — 제목이 없는 논문(null)에서는 ① 갈래가 서지 않는다(술어가 false). */
  paperTitle: string | null;
  slug: string;
  reason: string;
  quotes: string[];
  /** fold 대조 어휘(active 개념 스냅숏) — 호출부가 1회 싣고 같은 배치에서 재사용한다. */
  existing: ExistingConcept[];
};

// 개념 채널 기술자 — 링크 쓰기(insertAutoLink)·활성 조회(findLinkableEntity)를 빌려 쓴다.
// 이 모듈이 note-channels를 import하므로 반대 방향 import는 두지 않는다(순환) — 인입 루프의
// 분기는 기술자의 **불리언 필드**(autoApproveNew)가 맡는다.
const conceptChannel = NOTE_CHANNEL_BY_INBOX_KIND[KIND_OF.concept];

/**
 * isNew 개념 제안 1건을 3갈래로 착지시킨다(원장 행 삽입·링크·개념 생성 포함).
 * 호출 전제(ingestSuggestions가 지킨다): 파서 상한·dedup 강등을 통과했고, 이 논문에 아직 안 붙은
 * slug이며, 재상정 가드(rejected/pending 기억)에 걸리지 않았다.
 */
export async function autoApproveConcept(db: Db, input: AutoApproveInput): Promise<AutoApproveOutcome> {
  const { paperId, paperTitle, slug, reason, quotes } = input;
  // 원장 payload의 뼈대는 구 pending 카드와 **같은 형상**이다(ingest-note.ts 적립부) — 소비처
  // (backfill-link-quotes·거절 피드·계보 로더)가 status와 무관하게 같은 키를 읽는다.
  const base = { paperId, slug, reason, quotes, isNew: true };
  // []가 아니라 null로 착지 — []를 저장하면 coalesce(기존, 새 값)가 non-null로 보고 이후 재충전을 막는다.
  const linkQuotes = quotes.length > 0 ? quotes : null;

  // ① 논문 고유 이름은 개념이 아니다(§2.1·paper-name.ts 머리주석). 링크도 생성도 하지 않고
  //    거절 원장만 남긴다 — 이 행이 곧 다음 회차의 재상정 가드 기억이다.
  if (looksLikePaperName(slug, paperTitle)) {
    await db.insert(classifyInbox).values({
      kind: KIND_OF.concept, status: "rejected", payload: { ...base, rejectReason: "paper_name" },
    });
    return { kind: "rejected_paper_name" };
  }

  // 코디네이터 판정 R14 — fold 멱등. 재상정 가드(seen, ingest-note.ts)는 pending·rejected만 보고,
  // fold는 **접힌 대상의 slug**로 링크가 가 linkedEntitySlugs도 원 제안 slug를 못 잡는다 — 생성·거절
  // 갈래는 각각 링크·rejected 기억이 막는데 fold만 못 막아 SUGGEST_PROMPT_VERSION 재실행마다 같은
  // fold 원장 행이 새로 쌓인다. 여기서 "이 논문 + 이 제안 slug"의 approved 원장(foldedInto 있는 것)을
  // 먼저 찾아, 있으면 그 결과를 새 원장 행·새 링크 없이 재현한다.
  const [priorApproved] = await db
    .select({ payload: classifyInbox.payload })
    .from(classifyInbox)
    .where(and(
      eq(classifyInbox.kind, KIND_OF.concept),
      eq(classifyInbox.status, "approved"),
      sql`${classifyInbox.payload}->>'paperId' = ${paperId}`,
      sql`${classifyInbox.payload}->>'slug' = ${slug}`,
    ))
    // **최초** 원장 1행만 본다(재현할 사실은 "처음 어디로 접혔는가"다). 정렬 없는 limit은 행 순서가
    // 플래너 마음이라 같은 입력이 회차마다 다른 답을 낼 수 있다 — 결정론이 이 가드의 전부다.
    .orderBy(asc(classifyInbox.createdAt))
    .limit(1);
  const priorFold = (priorApproved?.payload as { foldedInto?: { slug: string; name: string; score: number } } | undefined)?.foldedInto;
  if (priorFold) {
    const target = await findLinkableEntity(db, conceptChannel, priorFold.slug);
    if (target) return { kind: "folded", methodId: target.id, score: priorFold.score, ledgered: false };
    // 대상이 그 사이 사라졌으면(merged 등) 원장을 재현할 수 없다 — 아래 최신 판정으로 흘려보낸다.
  }

  // ② 규칙 fold — dedup 게이트(토큰집합 동일·prefix·alias)가 보수적이라 일부러 놓친 표기 변형을
  //    여기서 한 번 더 접는다. 구조는 E-1의 "사람에게 후보 제시"와 같은 채점(similar-concepts)이고,
  //    달라진 것은 **사람 대신 문턱이 판단한다**는 점뿐이다(K2 — 오접기는 큐레이터가 되돌린다).
  const top = topSimilarConcept(slug, input.existing);
  if (top && top.score >= AUTO_FOLD_MIN_SCORE) {
    // existing은 스냅숏이라 그 사이 병합·폐기됐을 수 있다 — active 재확인은 승인 경로와 같은 가드.
    const target = await findLinkableEntity(db, conceptChannel, top.slug);
    if (target) {
      await conceptChannel.insertAutoLink(db, { paperId, entityId: target.id, quotes: linkQuotes });
      await db.insert(classifyInbox).values({
        kind: KIND_OF.concept, status: "approved",
        payload: {
          ...base,
          foldedInto: { slug: target.slug, name: target.name, score: top.score },
          approvedAs: { slug: target.slug, name: target.name },
        },
      });
      return { kind: "folded", methodId: target.id, score: top.score, ledgered: true };
    }
    // 대상이 사라졌으면 fold를 포기하고 ③으로 내려간다(원 제안 slug로 새로 만든다).
  }

  // ③ 생성 + 링크 + 승인 원장. insertEntity(기술자)를 안 쓰는 이유는 어휘다: 그쪽은 사람 승인의
  //    origin "promoted"라 계보 컬럼을 담지 못한다(머리주석).
  //    세 쓰기(개념·링크·원장)를 **한 트랜잭션**에 둔다(mergeMethod와 같은 규율): 중간에 끊기면
  //    "링크 없는 고아 개념"이나 "원장 없는 개념"이 남는데, 전자는 개념 페이지가 논문 0편으로 뜨고
  //    후자는 계보 블록(T9)이 근거 인용을 못 찾는다. 둘 다 다음 회차가 자동으로 못 고친다 —
  //    재상정 가드·링크 존재 대조가 "이미 처리됨"으로 읽어 재시도가 오지 않기 때문이다.
  return await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(methods)
      .values({
        cwcId: null, name: labelFromSlug(slug), slug,
        origin: "auto", status: "active",
        createdBy: "auto", firstPaperId: paperId, createdReason: reason,
      })
      .onConflictDoNothing()
      .returning({ id: methods.id, slug: methods.slug, name: methods.name });
    // 충돌 재조회(멱등) — 같은 논문이 두 러너에서 겹쳐 인입되는 레이스면 active 행이 잡힌다.
    const entity = created ?? (await findLinkableEntity(tx, conceptChannel, slug));
    if (!entity) {
      // slug를 비active 행(merged·pending)이 점유 — 자동으로 되살리면 dead pointer를 부활시키는
      // 셈이라 원장만 pending으로 남기고 사람에게 넘긴다(다음 회차는 재상정 가드가 막는다).
      // 쓰기가 이 한 줄뿐이라 같은 트랜잭션 안이어도 반쪽이 없다(롤백하지 않는다 — 이 행이 결과다).
      await tx.insert(classifyInbox).values({ kind: KIND_OF.concept, status: "pending", payload: base });
      return { kind: "skipped", why: "slug_taken" } satisfies AutoApproveOutcome;
    }
    await conceptChannel.insertAutoLink(tx, { paperId, entityId: entity.id, quotes: linkQuotes });
    await tx.insert(classifyInbox).values({
      kind: KIND_OF.concept, status: "approved",
      payload: { ...base, approvedAs: { slug: entity.slug, name: entity.name } },
    });
    return { kind: "created", methodId: entity.id } satisfies AutoApproveOutcome;
  });
}
