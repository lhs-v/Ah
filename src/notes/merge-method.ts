// 개념 병합 primitive(H-3a·§5f #2) — from 개념을 to로 병합. paper_methods 재지정(포인터만·논문 행 무접촉)
// + from의 slug/name/aliases를 to.aliases로 흡수(딥링크·재제안 차단) + from status=merged
// + **절·이력 이관**(S-Task A1 · 위험 대장 R1 — 08-05 Minor 5의 "Pass D가 붙기 시작하면" 조건이
// 참이 된 뒤에도 이관이 없어, 병합마다 절(사용자 잠금 절 포함)·이력이 죽은 from 행에 남아
// 화면(loadEntitySections는 살아 있는 엔티티 id로만 조회)에서 소실되던 활성 결함의 수리).
// 절 충돌 정책: to에 같은 sectionKey 절이 있으면 **to 유지**(이 리포의 "사람 값 불가침·비어 있을
// 때만 채움" 정신 — to의 절은 to의 큐레이션이다. from 절은 버리되 그 절을 만든 이력은 이관해
// 흔적을 보존한다), 없으면 from 절 이동(lockedAt·actor·본문·updatedAt 그대로 — 이동은 편집이
// 아니다). 이력(entity_revisions)은 절의 승패와 무관하게 **전량** entityId 재지정(인과 보존 —
// LLM 기준선(reviewedPaperIds)·사용자 편집 흔적이 to의 이력으로 이어진다).
//
// ⚠ to 우선은 **방향 없는 규칙**이다 — from이 사용자 잠금 절이고 to가 LLM 비잠금 절인 코너에서도
// to가 이겨 사용자 큐레이션이 절에서는 사라진다(의도된 트레이드오프: 절별 actor·잠금 비교로 규칙을
// 쪼개면 "어느 쪽 절이 남는가"를 병합 전에 예측할 수 없게 되고, from은 어차피 죽는 쪽이라 to의
// 현재 상태가 곧 살아남는 페이지의 상태다). 버려진 from 사용자 절은 이관된 이력(user_edit 행의
// after)에서만 발굴 복구할 수 있다 — **병합 전 from의 잠긴 절 확인은 사람 몫**이다(트리거 UI 층).
// 계약: tests "from의 사용자 잠금 절도 to의 LLM 비잠금 절에 진다".
//
// ⚠ 이력 그림자(수용한 비용): 충돌로 절이 폐기된 from의 이관 이력이 to의 이력보다 **최신**이면,
// entity-history.ts의 절 provenance(최신 비-no_change 행)와 잠긴 절 갱신 후보 기준선(절별 최신
// LLM 행)에서 from발 행이 이긴다 — 화면 출처가 현재 절 텍스트를 만들지 않은 행으로 오귀속되고,
// from 기준선의 reviewedPaperIds가 후보를 가릴 수 있다. 이력을 버리거나(소실) 시각을 조작하는
// (인과 날조) 대안보다 이 그림자를 수용하는 쪽이 덜 틀리다 — 병합은 드문 사람 행위고 다음 실제
// 변경 회차가 그림자를 자연 청산한다. entity-history.ts 해당 계산부에 상호 참조를 남겼다.
// 트리거(큐레이터 merge 판정 src/curate/apply · 사람 적용 src/curate/proposals)는 별도 — 여긴 원자 기계만.
// 앵커 행 이전(anchors.entity_id — 앵커 묶음 A10)도 트리거 층이 병합 성공 직후 같은 트랜잭션에서 한다:
// 원장 표지가 이전 결과를 알아야 하기 때문이다(apply.ts anchorMark). 이 파일은 앵커를 모른다.
import { and, asc, eq, inArray } from "drizzle-orm";
import { entityRevisions, entitySections, methods, paperMethods } from "@/db/schema";
import type { Db } from "@/db/client";

type MergeResult = { ok: true } | { ok: false; error: string };

export async function mergeMethod(db: Db, fromId: string, toId: string): Promise<MergeResult> {
  if (fromId === toId) return { ok: false, error: "from==to" };
  // 크래시 반쪽 방지 — 쓰기 전부를 원자적으로(유령 활성 개념 창 제거). **가드도 이 안에 있다**
  // (최종 리뷰 M8): 구 코드는 트랜잭션 **밖**에서 상태를 읽어, 그 사이 다른 요청이 같은 개념을
  // 병합·폐기하면 이미 죽은 개념을 from·to로 삼아 쓰기가 그대로 나갔다(카드 더블클릭·데몬과 웹의
  // 동시 진입). `for update`로 두 행을 잠그고 상태를 다시 보면 둘째 요청은 첫째의 커밋을 기다렸다가
  // 갱신된 status를 읽고 거절된다. 두 id를 **한 문장에서 id 순으로** 잠그는 것은 교착 방지다 —
  // A→B와 B→A가 동시에 들어와도 잠금 순서가 같다(각각 따로 select하면 서로의 행을 기다린다).
  return await db.transaction(async (tx): Promise<MergeResult> => {
    const locked = await tx.select().from(methods)
      .where(inArray(methods.id, [fromId, toId])).orderBy(asc(methods.id)).for("update");
    const from = locked.find((m) => m.id === fromId);
    const to = locked.find((m) => m.id === toId);
    if (!from || !to) return { ok: false, error: "개념 없음" };
    // 양쪽 다 **active일 때만** 병합한다(최종 리뷰 M1) — 구 가드는 merged만 막아 `discarded` 개념이
    // 병합의 from·to로 통과했다: 폐기된 개념을 to로 삼으면 링크·절이 카탈로그에서 내린 페이지로
    // 빨려 들어가 화면 어디에도 안 남고(discarded는 목록·페이지 밖), from이 discarded면 이미 사람이
    // 내린 개념을 되살려 merged로 바꿔 `mergedIntoId` 리다이렉트를 세운다(폐기 결정의 조용한 번복).
    // 문구에 status를 실어 apply.ts의 `merge_failed:<error>`가 어느 상태에서 막혔는지 말하게 한다.
    // (여기서 돌아가도 쓴 것이 없어 커밋할 것도 없다 — 거절은 무쓰기다.)
    if (from.status !== "active") return { ok: false, error: `from이 active가 아님(status=${from.status})` };
    if (to.status !== "active") return { ok: false, error: `to가 active가 아님(status=${to.status})` };

    // paper_methods 재지정: from을 가리키는 링크를 to로. to에 이미 있으면 onConflictDoNothing 후 from행 삭제.
    const fromLinks = await tx.select().from(paperMethods).where(eq(paperMethods.methodId, fromId));
    for (const l of fromLinks) {
      // 열 전량 이관(코디네이터 판정 R2) — 구 코드는 source만 실어 quotes를 흘렸다. paper_methods의
      // 컬럼은 (paper_id, method_id, source, quotes)뿐이라 from 행을 통째로 옮기면 된다: 컬럼이 늘면
      // 여기도 늘려야 한다(계약: tests "링크 재지정은 quotes를 보존한다"). 충돌 시 to의 행을 그대로
      // 두는 것은 절 이관의 "to 우선"과 같은 규칙이다(to의 링크는 to의 큐레이션이다).
      await tx.insert(paperMethods)
        .values({ paperId: l.paperId, methodId: toId, source: l.source, quotes: l.quotes })
        .onConflictDoNothing();
    }
    await tx.delete(paperMethods).where(eq(paperMethods.methodId, fromId));

    // 절 이관(머리주석의 충돌 정책). entity_sections는 다형(FK 없음 — schema.ts 헤더)이라 모든
    // 조건에 entityKind='method'를 건다 — 같은 uuid를 쓰는 task/benchmark의 절을 끌어오면 안 된다
    // (계약: tests "다형 테이블이라 kind를 건다"). PK가 (kind, entityId, sectionKey)라 이동은
    // update로 충분하고, 충돌 절은 to를 남기고 from 행을 지운다(합치지도 덮지도 않는다).
    const fromSections = await tx.select({ sectionKey: entitySections.sectionKey }).from(entitySections)
      .where(and(eq(entitySections.entityKind, "method"), eq(entitySections.entityId, fromId)));
    const toKeys = new Set(
      (await tx.select({ sectionKey: entitySections.sectionKey }).from(entitySections)
        .where(and(eq(entitySections.entityKind, "method"), eq(entitySections.entityId, toId))))
        .map((s) => s.sectionKey),
    );
    for (const s of fromSections) {
      const where = and(
        eq(entitySections.entityKind, "method"), eq(entitySections.entityId, fromId),
        eq(entitySections.sectionKey, s.sectionKey),
      );
      if (toKeys.has(s.sectionKey)) {
        await tx.delete(entitySections).where(where); // to 우선 — from 절은 버린다(이력은 아래서 전량 이관)
      } else {
        // entityId만 바꾼다 — updatedAt·lockedAt·actor·passDVersion 전부 보존(이동은 편집이 아니다).
        await tx.update(entitySections).set({ entityId: toId }).where(where);
      }
    }

    // 이력 이관 — 전량 entityId 재지정(인과 보존). 절이 충돌로 버려져도 그 절의 생성·편집 흔적은
    // to의 이력으로 남는다. 다음 회차 Pass D 게이트(llmBaselines)는 to의 이력에서 "마지막 LLM 검토"를
    // 읽게 되고, from의 기준선이 to의 기준선보다 최신이면 그쪽이 이긴다 — 어느 쪽이든 실제로 있었던
    // 검토라 거짓 기준선이 아니다(없던 인과를 만들지 않는 것이 이 이관의 전부다).
    await tx.update(entityRevisions).set({ entityId: toId })
      .where(and(eq(entityRevisions.entityKind, "method"), eq(entityRevisions.entityId, fromId)));

    // alias 흡수: from.slug·name·from.aliases를 to.aliases에 합집합(중복 제거).
    const merged = Array.from(new Set([...(to.aliases ?? []), from.slug, from.name, ...(from.aliases ?? [])].filter(Boolean)));
    await tx.update(methods).set({ aliases: merged }).where(eq(methods.id, toId));
    // mergedIntoId는 status=merged와 **한 쌍**이다(개념 층 §2.2): 병합된 페이지의 redirect 목적지이자
    // 되돌리기(T6)의 좌표. 같은 UPDATE에 두어 "merged인데 목적지가 없는" 반쪽 상태를 만들지 않는다.
    await tx.update(methods).set({ status: "merged", mergedIntoId: toId }).where(eq(methods.id, fromId));
    return { ok: true };
  });
}
