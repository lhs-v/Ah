/**
 * 절 보강(enrich) 인입 — LLM의 절 제안을 `entity_sections`에 쓰고 `entity_revisions`에 남긴다.
 *
 * **이 파일의 규율은 단일 출구다.** 어떤 경로로 끝나든(제안 반영·no_change·파싱 실패·빈 응답) 그 절의
 * 이력 1행에 그 회차의 `reviewedPaperIds`와 `passDVersion`이 남아야 한다. 그 두 값이 게이트
 * (`classify/enrich-targets.ts`)의 **기준선**이고, 기준선이 갱신되지 않으면 그 개념은 다음 회차에 같은
 * 이유로 또 뽑힌다 — 같은 논문으로 매주 다시 묻는 무한 재검토가 되고, 그게 이 설계가 피하려던 바로 그것이다.
 * 그래서 여기엔 **조기 return이 없다**(형제 선례: `ingestSuggestions`가 정확히 같은 이유로 "제안 0건 조기 return"을
 * 없앴다 — 2ac637f). 파서가 던지지 않는 것도 같은 계약의 반대편이다(`types.ts`의 `parseEnrichOutput` 도크).
 *
 * 이 출구 **앞**에서 돌려보내는 답이 하나 있다(2026-12-02): 처음 쓰는 칸(빈 열린 절)에 본문도 not_found도 없는 답은 run-enrich.ts가 인입을 부르지
 * 않는다(RunEnrichResult — 빈 칸을 비운 답은 못 읽은 답이라 검토 끝으로 남기지 않는다 · 러너가 그 종을 잠시 건너뛰고 다시 묻는다).
 *
 * 예외는 **잠긴 절 하나뿐**이다. 잠긴 절은 절도 이력도 건드리지 않는다 — 검토하지 않았으므로 `no_change`가
 * 아니다(`no_change`는 "봤고 바꿀 게 없었다"는 뜻이라 의미가 다르고, 그 거짓 기록이 이력 화면에 남는다).
 * 그러면 그 절은 기준선을 갱신하지 않는데, 절이 하나라도 열려 있으면 그쪽 이력이 기준선을 갱신하므로 수렴한다.
 * **전 절이 잠긴 엔티티는 여기서 아무것도 남기지 않고, 그 수렴은 게이트가 책임진다** — 게이트가 전 절
 * 잠김 엔티티를 애초에 후보로 내지 않는다(enrich-targets.ts의 `allSectionsLocked`). 두 곳이 맞물려야
 * 수렴하므로 한쪽만 고치지 말 것(계약: tests "전 절이 잠기면 인입은 아무것도 남기지 않는다").
 *
 * 절 루프의 본체(재독·잠긴 절 스킵·4갈래 판정·upsert·이력)는 2026-09 저자 사이클에서
 * `classify/section-write.ts`의 `applySectionProposals`로 추출됐다(스펙 §4.5 — V 저자 검증기가 같은 함수를
 * 부른다). 이 파일에 남은 것은 Pass D의 재료 셋(기준선 baselinePaperIds·ENRICH_PROMPT_VERSION·촉발 논문)과
 * benchmark 카드다 — 위 두 문단의 규율(단일 출구·잠긴 절 예외)은 그 함수의 헤더에 같은 문장으로 산다.
 *
 * ⚠ benchmark의 links·hfId(Task 5)는 이 예외의 **바깥**이다 — 절이 아니라 benchmarks 행의 정체성
 * 카드라 잠금의 대상이 아니고(설계 §3 — 잠금은 entity_sections의 것), 전 절 잠김의 퇴화 입력에서도
 * (정상 경로엔 없다 — 게이트가 제외) links·hfId 인입은 실행된다. 위 "아무것도 남기지 않는다"는
 * **절·이력에 대한 말**이다(그 계약 테스트의 시드도 method다).
 */
import { and, eq, isNull, ne } from "drizzle-orm";
import { benchmarks } from "@/db/schema";
import type { Db } from "@/db/client";
import type { EnrichTarget } from "@/classify/enrich-targets";
import { applySectionProposals, unansweredEmptyKeys, type SectionProposals, type SectionWriteTally } from "@/classify/section-write";
import { PROMPT_SECTION_KEYS } from "@/classify/entity-kind-tables";
import type { EntityKind, SectionKey } from "@/classify/entity-description";
import { isSectionText, parseEnrichOutput, type EnrichOutput } from "./types";
import { ENRICH_PROMPT_VERSION } from "./prompts";
import { nonKoreanSections } from "./language";

/** 읽을 수 있는 답인가 — 칸 하나라도 읽혔다(links·hfId·물어본 절). 못 읽은 답(JSON 고장 — 파서가 전 칸 null로 착지)은 false.
 *  hfId 확인 표지(ingestEnrich)와 큰 모델로 다시(enrichAnswerProblem)가 같은 정의를 쓴다. */
export function enrichOutputReadable(out: EnrichOutput, kind: EntityKind): boolean {
  return out.links != null || out.hfId != null || PROMPT_SECTION_KEYS[kind].some((k) => out[k] != null);
}

/** 인입이 넘기는 절 제안 — 그 kind에게 **실제로 물어본 절**만(아래 ingestEnrich 도크 · 빈 칸 판정 enrichUnanswered도 같은 표). */
export function enrichProposals(out: EnrichOutput, kind: EntityKind): SectionProposals {
  return Object.fromEntries(PROMPT_SECTION_KEYS[kind].map((k) => [k, out[k]]));
}

/** 빈 칸 중 답하지 않은 칸(2026-12-02 — section-write.ts unansweredEmptyKeys 한 자리). emptyKeys = 프롬프트를 만들 때 비어 있던 열린 칸. */
export function enrichUnanswered(raw: string, kind: EntityKind, emptyKeys: readonly SectionKey[]): SectionKey[] {
  return emptyKeys.length === 0 ? [] : unansweredEmptyKeys(enrichProposals(parseEnrichOutput(raw, kind), kind), emptyKeys);
}

/** 큰 모델로 다시 물을 답의 사유(2026-11-26 — run-enrich.ts) — 못 읽은 답 · 한국어가 아닌 절(절 쓰기의 언어 문턱과 같은 검사 notes/language.ts) ·
 *  빈 칸을 비운 답(2026-12-02 — 처음 쓰는 칸에 본문도 not_found도 없다). 없으면 null. 글이 다 찬 개념의 못 읽은 답은 인입이 빈손·unparsed로
 *  착지시키므로(단일 출구), 다시 묻지 않으면 새 논문이 들기 전엔 그 절을 다시 보지 않는다. */
export function enrichAnswerProblem(raw: string, kind: EntityKind, emptyKeys: readonly SectionKey[] = []): string | null {
  const out = parseEnrichOutput(raw, kind);
  if (!enrichOutputReadable(out, kind)) return "못 읽은 답";
  const texts = PROMPT_SECTION_KEYS[kind].flatMap((k) => {
    const s = out[k];
    return isSectionText(s) ? [[k, { md: s.text }] as const] : [];
  });
  const foreign = nonKoreanSections(Object.fromEntries(texts));
  if (foreign.length > 0) return `한국어가 아닌 절: ${foreign.join(", ")}`;
  const left = enrichUnanswered(raw, kind, emptyKeys);
  return left.length > 0 ? `빈 칸을 비운 답: ${left.join(", ")}` : null;
}

/**
 * 인입 결과 = 절 일곱 칸(`SectionWriteTally` — classify/section-write.ts. 일곱 칸의 뜻·"합치지 말 것"
 * 규율은 그 타입 도크) + benchmark 카드 결과. 교차 타입인 이유: 러너 집계(run-enrich.ts `addEnrichResult`)와
 * job_runs.summary 키가 일곱 칸 이름에 묶여 있어, 절 쓰기가 공용 함수로 나가도 이 형상은 바이트 불변이어야
 * 한다 — 이름을 두 벌로 두면 한쪽만 바뀐다.
 */
export type IngestEnrichResult = SectionWriteTally & {
  /**
   * benchmark 전용 links·hfId 인입 결과(Task 5) — benchmark가 아니면 null(runEnrich는 links·hfId를 **묻지 않은** 벤치마크
   * 회차도 null로 돌려준다 — run-enrich.ts benchmarkNeedsLinkSearch). 절 일곱 칸(단위: 절)과
   * 합산되지 않고 `EnrichTally`에도 안 올라간다(job_runs.summary의 키 집합은 계약이라 가볍게 못 늘린다
   * — NoteRunSummary satisfies) — 소비처는 러너 로그 한 줄(`enrichDoneLine`)이다.
   * `hfIdConflict` = 다른 벤치마크가 이미 그 hfId를 갖고 있어 **그 필드만 포기**했다(아래 판정부의
   * 근거 주석). 참이면 hfIdFilled는 항상 false다.
   */
  benchmark: null | { linksFilled: boolean; hfIdFilled: boolean; hfIdConflict: boolean };
};

/**
 * `opts.linkSearched`(10-05) = 이 회차가 벤치마크에게 links·hfId 웹 검색을 **시켰는가**(run-enrich.ts benchmarkNeedsLinkSearch).
 * 참이고 답을 읽었으면 `benchmarks.hf_checked_at`을 찍는다 — hfId를 채웠든, 답에 없었든, 충돌로 포기했든 "찾아봤다"는 같은 사실이다.
 * 기본 false: 묻지 않은 회차의 출력으로 "찾아봤다"를 적지 않는다.
 */
export async function ingestEnrich(
  db: Db, target: EnrichTarget, raw: string, opts: { linkSearched?: boolean; now?: Date } = {},
): Promise<IngestEnrichResult> {
  const out = parseEnrichOutput(raw, target.kind);
  /**
   * 이 변경을 촉발한 논문. 새 논문이 **정확히 한 편**일 때만 그 논문을 적고, 여럿이면 null이다 —
   * 여럿 중 하나를 고르면 화면의 인라인 출처가 실제로 없었던 인과("이 논문 때문에 바뀌었다")를 만든다.
   * 버전 조건으로만 뽑힌 재검토는 `newPaperIds`가 비어 있어 자연히 null이다(촉발한 논문이 없다).
   */
  const sourcePaperId = target.newPaperIds.length === 1 ? target.newPaperIds[0] : null;
  const result: IngestEnrichResult = {
    created: 0, updated: 0, noChange: 0, notFound: 0, unparsed: 0, identical: 0, skippedLocked: 0, benchmark: null,
  };

  /**
   * 한 엔티티의 절 쓰기와 이력 기록을 원자적으로 묶는다. 이유는 성능이 아니라 **기준선의 정합**이다 —
   * 반쪽 적용의 두 방향이 다 나쁘다(절만 남으면 페이지는 바뀌었는데 게이트가 그 회차를 없던 것으로 보고,
   * 이력만 남으면 기준선은 전진하는데 페이지는 낡은 채다). 둘 다 되돌리면 그 엔티티가 다음 회차 후보로
   * 남아 재시도된다 = 실패의 옳은 처리.
   * applySectionProposals는 트랜잭션을 열지 않고 이 tx를 받는다 — 원자성의 단위가 여기(엔티티) 것임을 그 시그니처가 말한다.
   *
   * 절 단위가 아니라 **엔티티 단위**인 이유: 게이트의 기준선은 절이 아니라 엔티티별 최신 1건이라
   * (enrich-targets.ts의 `llmBaselines`), definition만 커밋되면 그 엔티티는 "검토 완료"로 보이면서
   * usage만 영영 미검토로 굳는다. 두 판단 다 실패 주입 테스트가 지킨다("원자성(엔티티 단위)").
   */
  await db.transaction(async (tx) => {
    // 절 루프는 공용 applySectionProposals(classify/section-write.ts)다 — 잠긴 절 스킵·create/update/
    // no_change·본문 동일·**트랜잭션 안 재독**이 전부 거기 산다(둘째 호출자 = V 저자 검증기, 저자 스펙
    // §4.5). 여기 남는 것은 Pass D만의 재료 셋이다:
    //   reviewedPaperIds = baselinePaperIds — newPaperIds가 아닌 것이 핵심이다. 차집합의 피감수라 이미 본
    //                      논문을 빼면 그 논문들이 영원히 "새 논문"으로 남는다. 상한 회차에는 게이트의 링크
    //                      전량이 아니라 capEnrichTarget이 줄인 값이다(CappedEnrichTarget 도크).
    //   version          = ENRICH_PROMPT_VERSION(이 절을 만든 프롬프트 버전 — 게이트의 버전 조건이 이 값으로 수렴).
    //   sourcePaperId    = 위 규칙(정확히 한 편일 때만).
    // 일곱 칸은 그대로 result에 싣는다 — IngestEnrichResult = SectionWriteTally & {benchmark}라 키가 같다.
    // 파서는 절 어휘 전량을 읽지만(types.ts는 클라 번들 규율로 kind 표를 못 든다), 인입이 넘기는 것은
    // **그 kind에게 실제로 물어본 절**뿐이다. SectionProposals가 Partial인 것이 이 자리를 위해 있다 —
    // 키가 없는 절은 행도 이력도 남기지 않는다(section-write.ts의 Partial 계약). 묻지 않은 절을 넘기면
    // 매 회차 no_change 이력이 쌓이고 일곱 칸의 합이 깨진다.
    const proposals = enrichProposals(out, target.kind);
    Object.assign(result, await applySectionProposals(tx, { kind: target.kind, id: target.id }, proposals, {
      reviewedPaperIds: target.baselinePaperIds,
      version: ENRICH_PROMPT_VERSION,
      sourcePaperId,
    }));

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
      // "hfId를 찾아봤다" 표지 — 검색을 시킨 회차가 **읽을 수 있는 답**을 냈을 때만 찍는다. 못 읽은 답(JSON 고장 — 파서가 전 칸
      // null로 착지시킨다)은 찾아봤는지 알 수 없어 찍지 않는다: 찍으면 고장 한 번이 재확인 간격만큼 검색을 막는다.
      if (opts.linkSearched && enrichOutputReadable(out, target.kind)) {
        await tx.update(benchmarks).set({ hfCheckedAt: opts.now ?? new Date() }).where(eq(benchmarks.id, target.id));
      }
      result.benchmark = bm;
    }
  });

  return result;
}
