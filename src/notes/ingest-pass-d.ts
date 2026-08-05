/**
 * Pass D 인입 — LLM의 절 제안을 `entity_sections`에 쓰고 `entity_revisions`에 남긴다.
 *
 * **이 파일의 규율은 단일 출구다.** 어떤 경로로 끝나든(제안 반영·no_change·파싱 실패·빈 응답) 그 절의
 * 이력 1행에 그 회차의 `reviewedPaperIds`와 `passDVersion`이 남아야 한다. 그 두 값이 게이트
 * (`classify/enrich-targets.ts`)의 **기준선**이고, 기준선이 갱신되지 않으면 그 개념은 다음 회차에 같은
 * 이유로 또 뽑힌다 — 같은 논문으로 매주 다시 묻는 무한 재검토가 되고, 그게 이 설계가 피하려던 바로 그것이다.
 * 그래서 여기엔 **조기 return이 없다**(형제 선례: `ingestPassB`가 정확히 같은 이유로 "제안 0건 조기 return"을
 * 없앴다 — 2ac637f). 파서가 던지지 않는 것도 같은 계약의 반대편이다(`types.ts`의 `parsePassDOutput` 도크).
 *
 * 예외는 **잠긴 절 하나뿐**이다. 잠긴 절은 절도 이력도 건드리지 않는다 — 검토하지 않았으므로 `no_change`가
 * 아니다(`no_change`는 "봤고 바꿀 게 없었다"는 뜻이라 의미가 다르고, 그 거짓 기록이 이력 화면에 남는다).
 * 그러면 그 절은 기준선을 갱신하지 않는데, 절이 하나라도 열려 있으면 그쪽 이력이 기준선을 갱신하므로 수렴한다.
 * **두 절이 다 잠긴 엔티티는 여기서 아무것도 남기지 않고, 그 수렴은 게이트가 책임진다** — 게이트가 전 절
 * 잠김 엔티티를 애초에 후보로 내지 않는다(enrich-targets.ts의 `allSectionsLocked`). 두 곳이 맞물려야
 * 수렴하므로 한쪽만 고치지 말 것(계약: tests "두 절이 다 잠기면 인입은 아무것도 남기지 않는다").
 */
import { entityRevisions, entitySections, SECTION_KEYS } from "@/db/schema";
import type { Db } from "@/db/client";
import type { EnrichTarget } from "@/classify/enrich-targets";
import { parsePassDOutput } from "./types";
import { PASS_D_VERSION } from "./prompts";

/**
 * 절 갈래별 집계. **전부 러너 로그용이고, 존재 이유는 하나다 — 조용히 사라지는 것을 없앤다.**
 *
 * `noChange`와 `unparsed`를 가른 것이 이 타입에서 제일 중요한 결정이다. 둘 다 쓰기는 같지만(이력에
 * `no_change` 1행) 뜻이 정반대다: `noChange`는 LLM이 **판단해서 거절한 것**이고, `unparsed`는 판단이
 * 아예 없는 것이다(무응답·형식 위반·`reason` 없는 제안 — `parsePassDOutput`이 null로 착지시킨 전부).
 * 합쳐 두면 프롬프트 회귀나 모델 교체로 응답이 통째로 깨져도 로그에는 `noChange: 30`만 찍혀 건강한
 * 회차와 구별되지 않는다. 게이트는 정상적으로 침묵하므로(기준선은 갱신된다) **고장을 알아챌 계기가
 * 사라지고** 341종이 조용히 소진된다. 설계 §9의 지표("no_change 비율 — LLM이 실제로 거절하는가")도
 * 합친 값으로는 거꾸로 거짓말을 한다: 전면 고장이 "거절 100%"라는 건강한 숫자로 보인다.
 *
 * ⚠ `unparsed`가 **구별하지 못하는 것**: 무응답·형식 위반·근거 없는 제안이 한 칸에 섞여 있다. 한
 * 엔티티에서 `unparsed`가 절 개수와 같으면 전면 실패(응답이 통째로 JSON이 아니었다), 그보다 작으면
 * 부분 누락(한 절만 형식을 어겼다)이다. 더 잘게 가르려면 파서가 사유를 돌려줘야 하는데, 파서를 지금
 * 형태로 둔 근거가 "던지지 않고 빈손으로 착지"라 그 변경은 따로 판단할 일이다.
 *
 * ⚠ **재시도할지 기준선을 전진시킬지는 여기서 정하지 않는다** — 러너(Task 8)의 몫이다. 인입은 어떤
 * 경로로 끝나든 기준선을 남기고(모듈 헤더의 단일 출구), 그 사실을 이 숫자로 **보이게만** 만든다.
 *
 * `identical`은 LLM이 제안을 보냈는데 본문이 현재와 글자 그대로 같은 경우다(§9 지표에서 `noChange`와
 * 섞이면 안 되는 이유가 같다 — 거절한 것이 아니라 같은 것을 다시 쓴 것이라, 오히려 "매번 뭐라도 쓴다"의
 * 증거다). 쓰기는 `no_change`로 착지한다(아래 판정부).
 */
export type IngestPassDResult = {
  created: number;
  updated: number;
  noChange: number;
  unparsed: number;
  identical: number;
  skippedLocked: number;
};

export async function ingestPassD(db: Db, target: EnrichTarget, raw: string): Promise<IngestPassDResult> {
  const out = parsePassDOutput(raw);
  /**
   * 이 변경을 촉발한 논문. 새 논문이 **정확히 한 편**일 때만 그 논문을 적고, 여럿이면 null이다 —
   * 여럿 중 하나를 고르면 화면의 인라인 출처가 실제로 없었던 인과("이 논문 때문에 바뀌었다")를 만든다.
   * 버전 조건으로만 뽑힌 재검토는 `newPaperIds`가 비어 있어 자연히 null이다(촉발한 논문이 없다).
   */
  const sourcePaperId = target.newPaperIds.length === 1 ? target.newPaperIds[0] : null;
  const result: IngestPassDResult = {
    created: 0, updated: 0, noChange: 0, unparsed: 0, identical: 0, skippedLocked: 0,
  };

  /**
   * 한 엔티티의 절 쓰기와 이력 기록을 원자적으로 묶는다. 이유는 성능이 아니라 **기준선의 정합**이다 —
   * 반쪽 적용의 두 방향이 다 나쁘다(절만 남으면 페이지는 바뀌었는데 게이트가 그 회차를 없던 것으로 보고,
   * 이력만 남으면 기준선은 전진하는데 페이지는 낡은 채다). 둘 다 되돌리면 그 엔티티가 다음 회차 후보로
   * 남아 재시도된다 = 실패의 옳은 처리.
   *
   * 절 단위가 아니라 **엔티티 단위**인 이유: 게이트의 기준선은 절이 아니라 엔티티별 최신 1건이라
   * (enrich-targets.ts의 `llmBaselines`), definition만 커밋되면 그 엔티티는 "검토 완료"로 보이면서
   * usage만 영영 미검토로 굳는다. 두 판단 다 실패 주입 테스트가 지킨다("원자성(엔티티 단위)").
   */
  await db.transaction(async (tx) => {
    for (const key of SECTION_KEYS) {
      /**
       * 현재 절은 게이트가 **이미 읽어 실어 보낸 값**을 쓴다(EnrichTarget.sections) — 여기서 다시 조회하면
       * 러너가 엔티티마다 같은 로더를 두 번 부른다. 판정 기준은 `lockedAt` 하나(근거는 schema.ts 컬럼 주석).
       *
       * ⚠ 대가: 게이트 조회와 이 인입 사이(러너 한 틱)에 사용자가 잠그면 그 잠금은 이 회차에 안 보인다.
       * 그때 결과가 **두 갈래로 갈리고 한쪽에는 안전망이 없다**:
       *   - 그 절이 이미 있었고 잠금만 걸린 경우 → action='update'이고 `before`에 사용자 본문이 남는다(복구 가능).
       *   - 그 창에서 절을 **새로 만들어** 잠근 경우(`cur === undefined`) → action='create'이고 `before`는
       *     null이다. 사용자 본문은 upsert가 덮는데 **이력에 되돌릴 원본이 없다.**
       * 창이 한 틱이라 지금은 감수하지만, "이력이 있으니 괜찮다"는 절반만 참이다. 이 창을 닫으려면 잠금을
       * 여기서(트랜잭션 안에서) 다시 읽어야 한다 — 그때 로더는 그대로 쓸 수 있다(loadEntitySections는
       * 트랜잭션 핸들을 받는다).
       */
      const cur = target.sections[key];
      if (cur?.lockedAt != null) {
        result.skippedLocked++;
        continue;
      }

      const proposal = out[key];
      // 세 갈래가 **쓰기는 같고(이력에 no_change 1행) 뜻이 다르다**. 집계에서 가르는 이유는 타입 도크에.
      //   null      → 판정 자체가 없다(무응답·형식 위반·근거 없는 제안). 여기서 조기 return을 하면
      //               기준선이 안 갱신돼 그 개념이 매 회차 후보로 돌아온다 — 반드시 착지시킨다.
      //   no_change → LLM이 보고 거절했다.
      //   본문 동일 → 제안은 왔는데 현재 본문과 글자 그대로 같다. **정규화 없이 비교한다**(공백까지 같아야
      //               같다) — 여기서 정규화하면 "무엇이 같은가"가 이 파일에만 있는 숨은 규칙이 된다.
      const unparsed = proposal == null;
      const identical = proposal != null && proposal !== "no_change" && proposal.text === cur?.text;
      const changed = proposal != null && proposal !== "no_change" && !identical;

      if (changed) {
        const values = {
          entityKind: target.kind,
          entityId: target.id,
          sectionKey: key,
          // 길이 상한이 없다(컬럼도 text). 프롬프트의 분량 지시만이 유일한 제어라, 모델이 장황해지면
          // 절이 그대로 길어진다 — 설계 §9가 "절 길이 분포"를 실측 지표로 둔 이유다. 지금 상한을 두면
          // 그 실측 전에 임의의 숫자를 만들게 되므로, 사실만 적고 판단은 실측 뒤로 미룬다.
          text: proposal.text,
          actor: "llm" as const,
          passDVersion: PASS_D_VERSION,
          // defaultNow()는 insert 전용이라 upsert 경로에서 손으로 넣어야 실제로 갱신된다
          // (ingest-note.ts:49·policy-store.ts와 같은 함정 — set: values로 재사용되어 update에도 실린다).
          updatedAt: new Date(),
        };
        // `set`에 `lockedAt`이 없는 것이 의도다 — 잠금은 사용자의 것이라 Pass D가 만지지 않는다
        // (위 가드가 이미 잠긴 절을 걸러내므로 여기 오는 절은 잠기지 않았지만, 값을 안 싣는 편이 안전하다).
        await tx.insert(entitySections).values(values).onConflictDoUpdate({
          target: [entitySections.entityKind, entitySections.entityId, entitySections.sectionKey],
          set: values,
        });
        if (cur === undefined) result.created++;
        else result.updated++;
      } else {
        // 셋 다 절을 다시 쓰지 않으므로 절의 passDVersion·updatedAt도 갱신되지 않는다 — 그 컬럼은
        // "이 텍스트를 만든 버전"이지 "마지막으로 검토한 버전"이 아니다(schema.ts 컬럼 주석).
        // 검토했다는 사실은 아래 이력에만 남고, 게이트는 그 이력을 본다.
        //
        // 본문이 같은데도 update로 남기면 `before === after`인 빈 diff 행이 쌓인다. 이력을 커밋처럼
        // 읽는 것이 이 저장소의 설계인데(설계 §6 인라인 출처) 화면은 "마지막 **실제** 변경"을 출처로
        // 뽑으므로(설계 §11), 그 행이 아무것도 안 바뀐 회차를 "gpt-oss 때문에 갱신"으로 주장하게 된다.
        if (unparsed) result.unparsed++;
        else if (identical) result.identical++;
        else result.noChange++;
      }

      await tx.insert(entityRevisions).values({
        entityKind: target.kind,
        entityId: target.id,
        sectionKey: key,
        action: changed ? (cur === undefined ? "create" : "update") : "no_change",
        // before는 어느 갈래든 남긴다 — no_change 행도 "그때 본문이 무엇이었는지"를 알아야 이력이 읽힌다.
        before: cur?.text ?? null,
        after: changed ? proposal.text : null,
        reason: changed ? proposal.reason : null,
        sourcePaperId,
        // 이 회차가 실제로 본 논문 전량 = 다음 회차의 기준선. newPaperIds가 아니라 allPaperIds인 것이
        // 핵심이다 — 차집합의 피감수라 이미 본 논문을 빼면 그 논문들이 영원히 "새 논문"으로 남는다.
        reviewedPaperIds: target.allPaperIds,
        passDVersion: PASS_D_VERSION,
        actor: "llm",
      });
    }
  });

  return result;
}
