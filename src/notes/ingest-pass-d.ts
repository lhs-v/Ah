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
 *
 * ⚠ benchmark의 links·hfId(Task 5)는 이 예외의 **바깥**이다 — 절이 아니라 benchmarks 행의 정체성
 * 카드라 잠금의 대상이 아니고(설계 §3 — 잠금은 entity_sections의 것), 전 절 잠김의 퇴화 입력에서도
 * (정상 경로엔 없다 — 게이트가 제외) links·hfId 인입은 실행된다. 위 "아무것도 남기지 않는다"는
 * **절·이력에 대한 말**이다(그 계약 테스트의 시드도 method다).
 */
import { and, eq, isNull, ne } from "drizzle-orm";
import { benchmarks, entityRevisions, entitySections, SECTION_KEYS } from "@/db/schema";
import type { Db } from "@/db/client";
import type { EnrichTarget } from "@/classify/enrich-targets";
import { loadEntitySections } from "@/classify/entity-description";
import { parsePassDOutput } from "./types";
import { PASS_D_VERSION } from "./prompts";

/**
 * 절 갈래별 집계. **전부 러너 로그용이고, 존재 이유는 하나다 — 조용히 사라지는 것을 없앤다.**
 *
 * `noChange`와 `unparsed`를 가른 것이 이 타입에서 제일 중요한 결정이다. 둘 다 쓰기는 같지만(이력에
 * `no_change` 1행) 뜻이 정반대다: `noChange`는 LLM이 **판단해서 거절한 것**이고, `unparsed`는 판단이
 * 아예 없는 것이다(무응답·형식 위반·`reason` 없는 제안 — `parsePassDOutput`이 null로 착지시킨 전부).
 * **합치지 말 것** — 설계 §9의 지표가 `noChange` 비율로 "LLM이 실제로 거절하는가"를 묻는데, 합친 값은
 * 전면 고장을 "거절 100%"라는 건강한 숫자로 읽는다(그 논증 전문은 커밋 `1c9efc9`).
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
  /**
   * benchmark 전용 links·hfId 인입 결과(Task 5) — benchmark가 아니면 null. 위 여섯 칸(단위: 절)과
   * 합산되지 않고 `PassDTally`에도 안 올라간다(job_runs.summary의 키 집합은 계약이라 가볍게 못 늘린다
   * — NoteRunSummary satisfies) — 소비처는 러너 로그 한 줄(`passDDoneLine`)이다.
   * `hfIdConflict` = 다른 벤치마크가 이미 그 hfId를 갖고 있어 **그 필드만 포기**했다(아래 판정부의
   * 근거 주석). 참이면 hfIdFilled는 항상 false다.
   */
  benchmark: null | { linksFilled: boolean; hfIdFilled: boolean; hfIdConflict: boolean };
};

export async function ingestPassD(db: Db, target: EnrichTarget, raw: string): Promise<IngestPassDResult> {
  const out = parsePassDOutput(raw, target.kind);
  /**
   * 이 변경을 촉발한 논문. 새 논문이 **정확히 한 편**일 때만 그 논문을 적고, 여럿이면 null이다 —
   * 여럿 중 하나를 고르면 화면의 인라인 출처가 실제로 없었던 인과("이 논문 때문에 바뀌었다")를 만든다.
   * 버전 조건으로만 뽑힌 재검토는 `newPaperIds`가 비어 있어 자연히 null이다(촉발한 논문이 없다).
   */
  const sourcePaperId = target.newPaperIds.length === 1 ? target.newPaperIds[0] : null;
  const result: IngestPassDResult = {
    created: 0, updated: 0, noChange: 0, unparsed: 0, identical: 0, skippedLocked: 0, benchmark: null,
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
    /**
     * 절의 현재 상태는 **트랜잭션 안에서 재독한다** — 게이트가 실어 보낸 스냅샷(target.sections)을
     * 판정에 쓰면 안 된다. 그 스냅샷은 논문 루프가 시작되기 전에 통째로 만들어지므로
     * (scripts/note-run.ts:169) 이 인입까지의 창이 **분~시간**이고(both 회차의 A/B 논문 루프
     * 전체 + 앞선 D 종들, 실측 종당 57초), 편집 UI(app/section-editor.tsx — 저장이 곧 잠금)가
     * 생긴 뒤로는 그 창에서 사용자가 실제로 쓴다. 스냅샷으로 판정하면 그 잠금이 안 보여 사용자
     * 본문을 덮는데, 절이 스냅샷에 없었다면 action='create'·before null이라 **이력에 되돌릴
     * 원본조차 없다** — 재독이 마지막 방어선이다(계약: tests "저장 경쟁 창" 2건). 러너가
     * 엔티티당 로더를 한 번 더 부르는 비용(왕복 1회)이 이 방어의 값이다.
     *
     * target.sections는 프롬프트 빌드(prompts.ts:244-248)에만 남는다 — 프롬프트는 어차피 회차
     * 시작 시점에 만들어진 과거의 것이라 스냅샷이어도 되고, 잠금의 **집행**은 전부 여기 재독
     * 값이다. 판정 기준은 `lockedAt` 하나(근거는 schema.ts 컬럼 주석).
     */
    const fresh = (await loadEntitySections(tx, target.kind, [target.id])).get(target.id) ?? {};
    for (const key of SECTION_KEYS) {
      const cur = fresh[key];
      if (cur?.lockedAt != null) {
        result.skippedLocked++;
        continue;
      }

      const proposal = out[key];
      // 세 갈래가 **쓰기는 같고(이력에 no_change 1행) 뜻이 다르다**. 집계에서 가르는 이유는 타입 도크에.
      //   null      → 판정 자체가 없다(무응답·형식 위반·근거 없는 제안). 조기 return 금지(모듈 헤더).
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
          // 길이 상한이 없다(컬럼도 text). 프롬프트의 분량 지시만이 유일한 제어다.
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
        // 본문이 같은 경우도 여기로 온다 — update로 남기면 `before === after`인 빈 diff 행이 쌓이고,
        // 화면이 그 행을 "이 논문 때문에 갱신"으로 주장한다(설계 §6·§11 · 커밋 `1c9efc9`).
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
        // 다음 회차의 기준선. newPaperIds가 아니라 baselinePaperIds인 것이 핵심이다 — 차집합의
        // 피감수라 이미 본 논문을 빼면 그 논문들이 영원히 "새 논문"으로 남는다. 상한 회차에는
        // 게이트의 링크 전량이 아니라 capEnrichTarget이 줄인 값이다(CappedEnrichTarget 도크).
        reviewedPaperIds: target.baselinePaperIds,
        passDVersion: PASS_D_VERSION,
        actor: "llm",
      });
    }

    // ── benchmark 전용: links·hfId 인입(벤치마크 엔티티 Task 5) ─────────────────────────────
    // 절 판정과 **독립**이다 — 절이 전부 no_change·unparsed여도 웹에서 확인해 온 링크는 여기서
    // 인입된다(links는 절이 아니라 benchmarks 행의 정체성 카드다). 같은 트랜잭션에 두는 이유는
    // 절·이력과 같다(반쪽 적용 방지): 이력이 실패해 회차가 되돌아가면 links도 함께 되돌아가,
    // "기준선은 옛것인데 links만 새것"인 상태가 안 남는다.
    if (target.kind === "benchmark") {
      const bm = { linksFilled: false, hfIdFilled: false, hfIdConflict: false };
      // **비어 있을 때만** 채운다(WHERE isNull) — 사람 확인을 거친 값을 나중 LLM 출력이 덮지 않는다
      // (§5 인입 규칙). 형제 경로(링크 quotes)의 coalesce upsert와 같은 의미인데, 여기는 insert 충돌이
      // 아니라 **기존 행 UPDATE**라 isNull 가드가 그 자리다 — returning이 "실제로 채웠는가"까지 공짜로
      // 답해 준다(coalesce는 못 한다).
      //
      // 빈 배열은 저장하지 않는다(null 유지). []를 저장하면 이 가드가 그 행을 영구히 "채워짐"으로 보아
      // 이후 회차의 탐색 성공이 인입되지 못한다(링크 quotes의 [] 금지와 같은 함정 — approve-suggestion.ts
      // quotesOf 주석). 재탐색 기회는 게이트가 준다(새 논문·버전 상향 재선정).
      if (out.links != null && out.links.length > 0) {
        const filled = await tx.update(benchmarks)
          .set({ links: out.links })
          .where(and(eq(benchmarks.id, target.id), isNull(benchmarks.links)))
          .returning({ id: benchmarks.id });
        bm.linksFilled = filled.length > 0;
      }
      if (out.hfId != null) {
        // hfId는 unique다(schema — 정경 식별자 앵커). 다른 벤치마크가 선점한 id를 그대로 쓰면 여기서
        // 죽는데, 죽으면 **트랜잭션 전체(절·기준선)가 되돌아가** 이 벤치마크가 매 회차 같은 충돌로
        // 재시도되는 무한 루프가 된다 — 그래서 사전 확인으로 **그 필드만 포기**하고 집계에 남긴다
        // (links·절·이력은 산다). 확인과 쓰기 사이의 경쟁 창은 러너가 단일 실행이라(note-run의 동시
        // 실행 가드) 실질 0이고, 뚫려도 그 회차만 실패하고 다음 회차엔 사전 확인이 잡는다(수렴).
        const dupe = await tx.select({ id: benchmarks.id }).from(benchmarks)
          .where(and(eq(benchmarks.hfId, out.hfId), ne(benchmarks.id, target.id)))
          .limit(1);
        if (dupe.length > 0) {
          bm.hfIdConflict = true;
        } else {
          const filled = await tx.update(benchmarks)
            .set({ hfId: out.hfId })
            .where(and(eq(benchmarks.id, target.id), isNull(benchmarks.hfId)))
            .returning({ id: benchmarks.id });
          bm.hfIdFilled = filled.length > 0;
        }
      }
      result.benchmark = bm;
    }
  });

  return result;
}
