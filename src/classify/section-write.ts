/**
 * LLM 절 제안의 공용 쓰기 — `entity_sections` upsert + `entity_revisions` 이력을 **한 함수**로.
 * `entity_sections`에 쓰는 경로는 둘뿐이다: 이 파일(LLM — Pass D 인입·저자 검증기)과 section-edit.ts
 * (사용자 — 저장이 곧 잠금).
 *
 * 2026-09 저자 사이클(스펙 §4.5)에서 notes/ingest-enrich.ts의 절 루프를 그대로 옮겼다(바이트 불변 —
 * tests/notes/ingest-enrich.test.ts 전량이 증명). 추출한 이유: author kind는 Pass D 경로가 **없고**
 * (ENRICH_SCHEDULE on_demand — 스펙 §6) 절은 V 저자 검증기가 쓴다. 같은 절 규칙(잠금·create/update/
 * no_change·본문 동일·단일 출구)을 두 벌로 두면 한쪽만 고쳐지는 드리프트가 생기고, 그 규칙의 핵심이
 * 사용자 잠금 존중(결정 8)이라 드리프트는 곧 사용자 본문 파괴다.
 *
 * 호출자마다 다른 것은 **재료 셋(opts)**뿐이다 — 이 함수는 셋의 뜻을 모르고 그대로 싣는다:
 *   - reviewedPaperIds — 이력의 기준선. Pass D = target.baselinePaperIds(게이트 차집합의 피감수 —
 *     ingest-enrich.ts 주석) · 저자 = libraryPaperIds(서재 논문 전량 — 갱신 후보 배너 "새 논문 N편"의 재료).
 *   - version — 절·이력의 passDVersion("그 절을 만든 프롬프트 버전" — Pass D = ENRICH_PROMPT_VERSION · 저자 =
 *     AUTHOR_PROFILE_VERSION. schema.ts 컬럼 주석이 그렇게 넓혀져 있다).
 *   - sourcePaperId — 촉발 논문(Pass D = 새 논문이 정확히 한 편일 때 그 논문 · 저자 = null).
 *
 * 판정 규칙(호출자 불문 하나 — ingest-enrich.ts 헤더의 단일 출구 원칙 그대로):
 *   - 잠긴 절(`lockedAt ≠ null`)은 절도 이력도 건드리지 않는다 — 검토하지 않았으므로 no_change가 **아니다**
 *     (no_change는 "봤고 바꿀 게 없었다"). 전 절 잠김이면 아무것도 남기지 않는다 — 그 수렴은 호출자의
 *     몫이다(Pass D = 게이트의 allSectionsLocked 제외 · 저자 = apply 첫 문장 마커 UPDATE — 스펙 §4.7).
 *   - null(판정 없음)·"no_change"·본문 동일은 **쓰기가 같고**(이력에 no_change 1행) 집계만 가른다
 *     (SectionWriteTally 도크).
 *   - 변경은 upsert(updatedAt 손으로·lockedAt 미탑재) + create/update 이력(before/after/reason).
 *   - 절의 현재 상태는 **넘겨받은 tx로 재독한다** — 호출자가 들고 온 스냅샷(EnrichTarget.sections·저자
 *     프롬프트의 절 본문)을 판정에 쓰지 않는다. 스냅샷과 이 쓰기 사이의 창(분~시간 — Pass D는 논문 루프
 *     전체, 저자는 프롬프트 빌드~claude -p 응답)에서 사용자가 저장(=잠금)하면 스냅샷 판정은 그 잠금을
 *     못 보고 본문을 덮는다 — 절이 스냅샷에 없었다면 이력 before가 null이라 되돌릴 원본조차 없다.
 *     재독이 마지막 방어선이다(계약: tests/notes "저장 경쟁 창" 2건 + tests/classify/section-write 저자판 2건).
 *
 * ⚠ 트랜잭션을 **열지 않는다** — `tx`를 받는다. 원자성의 단위는 호출자의 것이다(ingestEnrich = 절 전부 +
 * 이력 + benchmark 카드 · 저자 apply = 전이 가드 + 정체성 + 절 + links가 한 tx — 스펙 §4.5). 여기서
 * 트랜잭션을 열면 중첩 세이브포인트가 되어 호출자의 나머지 쓰기와 절이 따로 되돌아갈 수 있다.
 * ⚠ 조기 return 없음 — 잠기지 않은 모든 절이 이력 1행을 남긴다(기준선 갱신 = 수렴). **넘겨진 키에 한해
 *   — 키 부재 절은 무접촉**(Partial 계약: 행도 이력도 없다). ingestEnrich는
 *   언제나 그 kind에게 **실제로 물어본 절**만 넘기므로(`PROMPT_SECTION_KEYS[kind]` — ingest-enrich.ts),
 *   그 경로에서는 "모든 절 = `PROMPT_SECTION_KEYS[kind]` 전부"가 그대로 성립한다. 절 어휘 전량
 *   (`SECTION_KEYS`)이 아니다 — 저자·기관은 어휘가 넷이어도 소개 한 절만 묻는다(개념 층 §4 · 2026-12-06 멈춤 — 호출 종류 설계 §4:
 *   '내 서재에서'(usage)는 더 묻지 않는다).
 */
import { entityRevisions, entitySections, SECTION_KEYS } from "@/db/schema";
import type { Db } from "@/db/client";
import { isSectionText, type EnrichSectionOutput } from "@/notes/types";
import { loadEntitySections, type EntityKind, type EntitySectionEntry, type SectionKey } from "./entity-description";
import { nonKoreanSections } from "@/notes/language";

/**
 * 절별 제안. 원소 어휘는 Pass D 파서의 것(notes/types.ts `toEnrichSection` — 제안 {text, reason} ·
 * "no_change" · null = 판정 없음). 저자 검증기 파서(verify/author/parse.ts)도 같은 어휘로 돌려준다 —
 * `EnrichOutput`은 이 타입에 links·hfId를 얹은 교차 타입이라 그대로 넘길 수 있다.
 */
// Partial인 이유(코디네이터 결정): 키가 **없는** 절은 아예 건드리지 않는다(행 없음·집계 없음). null(판정 없음 → no_change 행)과
// 다르다. 지금 이 길을 타는 것은 소개 한 절만 넘기는 저자·기관 프로필이다(처음엔 저자 ambiguous 갈래 §5.1이 usage만 넘기려고 두었다 —
// 2026-12-06 멈춤, 호출 종류 설계 §4). ingestEnrich는 언제나 그 kind가 물은 절을 다 넘기므로 바이트 불변.
export type SectionProposals = Partial<Record<SectionKey, EnrichSectionOutput>>;

/**
 * 절 갈래별 집계. **전부 러너 로그용이고, 존재 이유는 하나다 — 조용히 사라지는 것을 없앤다.**
 *
 * `noChange`와 `unparsed`를 가른 것이 이 타입에서 제일 중요한 결정이다. 둘 다 쓰기는 같지만(이력에
 * `no_change` 1행) 뜻이 정반대다: `noChange`는 LLM이 **판단해서 거절한 것**이고, `unparsed`는 판단이
 * 아예 없는 것이다(무응답·형식 위반·`reason` 없는 제안·저자 파서의 PII 게이트 — 파서가 null로 착지시킨
 * 전부). **합치지 말 것** — Pass D 설계 §9의 지표가 `noChange` 비율로 "LLM이 실제로 거절하는가"를 묻는데,
 * 합친 값은 전면 고장을 "거절 100%"라는 건강한 숫자로 읽는다(그 논증 전문은 커밋 `1c9efc9`).
 *
 * `identical`은 LLM이 제안을 보냈는데 본문이 현재와 글자 그대로 같은 경우다(거절한 것이 아니라 같은 것을
 * 다시 쓴 것이라 "매번 뭐라도 쓴다"의 증거). 쓰기는 `no_change`로 착지한다(아래 판정부).
 *
 * `skippedLocked`는 잠김이 아닌 나머지 여섯 칸과 달리 **이력조차 없다**. 일곱 칸의 합은 **넘겨진 키의
 * 개수**다 — 키 부재 절은 무접촉이라 어느 칸에도 안 센다(Partial 계약). ingestEnrich는 절 보강 세 kind에
 * 대해 `ENRICH_SECTION_KEYS` 전량을 넘기므로 그 경로에서는 합 = `ENRICH_SECTION_KEYS.length`이고, run-enrich.ts `addEnrichResult`의
 * dSectionSumMismatch가 감시하는 정합도 그 경로의 것이다(저자·기관 프로필은 소개 한 절만 넘기므로 그 집계 밖).
 *
 * ⚠ **재시도할지 기준선을 전진시킬지는 여기서 정하지 않는다** — 호출자·러너의 몫이다. 이 함수는 어떤
 * 경로로 끝나든 기준선을 남기고, 그 사실을 이 숫자로 **보이게만** 만든다.
 */
export type SectionWriteTally = {
  created: number;
  updated: number;
  noChange: number;
  /** 처음 쓰는 칸에 쓸 자료를 찾지 못했다는 답(not_found — 2026-12-02). 글은 쓰지 않고 이력에 not_found 한 줄. */
  notFound: number;
  unparsed: number;
  identical: number;
  skippedLocked: number;
};
/** 칸 하나의 갈래 — 검증기 회차 로그 줄의 재료(찾지 못함·버림을 칸 이름과 함께 남긴다 · opts.outcomes로 받는다). */
export type SectionOutcome = "created" | "updated" | "no_change" | "not_found" | "unparsed" | "identical" | "skipped_locked";

/** 비어 있는 열린 칸 — 잠기지 않았고 글이 없다(공백뿐 포함). 프롬프트의 빈 칸 안내(저자·기관 프로필 · 절 보강)와 "빈 칸에 답했나"가 같은 판정을 쓴다. */
export function emptyOpenSectionKeys(entry: EntitySectionEntry | undefined, keys: readonly SectionKey[]): SectionKey[] {
  return keys.filter((k) => entry?.[k]?.lockedAt == null && (entry?.[k]?.text ?? "").trim() === "");
}

/**
 * 빈 칸 중 답하지 않은 칸(2026-12-02 — 사용자 "처음 쓰는 건데 바꿀 것 없음이 이상한데?"): 빈 열린 칸 중 한국어 본문도 not_found도 아닌 칸
 * (no_change · 칸 없음 · 이유 없는 본문 · 한국어가 아닌 글). 판정 한 자리 — 저자·기관 파서(leavesEmptySectionUnanswered → 못 읽은 답 null · 큰 모델로
 * 다시 · 시도 +1)와 절 보강(run-enrich.ts — 큰 모델로 다시 · 그래도 비우면 기록하지 않는다)이 같이 쓴다. 검토 끝으로 남기지 않는다.
 * 아래 저장의 언어 문턱과 같은 검사(notes/language.ts)를 쓴다.
 */
export function unansweredEmptyKeys(sections: SectionProposals, emptyKeys: readonly SectionKey[]): SectionKey[] {
  return emptyKeys.filter((k) => {
    const p = sections[k];
    if (p == null || p === "no_change") return true;
    if (!isSectionText(p)) return false; // not_found — 찾아봤고 없다는 답
    return nonKoreanSections({ [k]: { md: p.text } }).length > 0;
  });
}

/** 빈 칸에 답하지 않은 답인가 — unansweredEmptyKeys가 하나라도 있으면 참(저자·기관 파서가 이때 못 읽은 답으로 돌린다). */
export function leavesEmptySectionUnanswered(sections: SectionProposals, emptyKeys: readonly SectionKey[]): boolean {
  return unansweredEmptyKeys(sections, emptyKeys).length > 0;
}

export async function applySectionProposals(
  tx: Db,
  entity: { kind: EntityKind; id: string },
  proposals: SectionProposals,
  opts: {
    reviewedPaperIds: string[]; version: string; sourcePaperId: string | null;
    /** 넘기면 칸마다 갈래를 채운다(검증기 로그 줄 — 저자·기관 apply). 집계(tally)는 칸 이름을 모른다. */
    outcomes?: Partial<Record<SectionKey, SectionOutcome>>;
  },
): Promise<SectionWriteTally> {
  const tally: SectionWriteTally = {
    created: 0, updated: 0, noChange: 0, notFound: 0, unparsed: 0, identical: 0, skippedLocked: 0,
  };
  const mark = (key: SectionKey, o: SectionOutcome) => { if (opts.outcomes) opts.outcomes[key] = o; };

  // 재독(헤더의 "마지막 방어선"). 판정 기준은 `lockedAt` 하나(근거는 schema.ts 컬럼 주석 — actor가
  // 'user'여도 해제된 절은 열려 있다). 읽기는 로더 하나만 거친다(schema.ts entity_sections 헤더).
  const fresh = (await loadEntitySections(tx, entity.kind, [entity.id])).get(entity.id) ?? {};
  for (const key of SECTION_KEYS) {
    if (!(key in proposals)) continue; // 키 부재 = 이 절은 이번 호출의 대상이 아니다(잠김 집계도 안 한다)
    const cur = fresh[key];
    if (cur?.lockedAt != null) {
      tally.skippedLocked++;
      mark(key, "skipped_locked");
      continue;
    }

    // 언어 문턱(2026-11-26): 한국어가 아닌 제안(일본어·중국어 — 노트와 같은 검사 notes/language.ts)은 판정 없음(null)과 같은 갈래로 —
    //   저장하지 않고 unparsed로 세며 이력은 남는다(단일 출구). codex 보강·저자 프로필에서 실측(벤치마크 소개 5 · 저자 소개 2).
    const raw = proposals[key];
    const proposal = isSectionText(raw) && nonKoreanSections({ [key]: { md: raw.text } }).length > 0 ? null : raw;
    // 세 갈래가 **쓰기는 같고(이력에 no_change 1행) 뜻이 다르다**. 집계에서 가르는 이유는 타입 도크에.
    //   null      → 판정 자체가 없다(무응답·형식 위반·근거 없는 제안·PII 게이트·언어 문턱). 조기 return 금지(헤더).
    //   no_change → LLM이 보고 거절했다.
    //   본문 동일 → 제안은 왔는데 현재 본문과 글자 그대로 같다. **정규화 없이 비교한다**(공백까지 같아야
    //               같다) — 여기서 정규화하면 "무엇이 같은가"가 이 파일에만 있는 숨은 규칙이 된다.
    //   not_found → 처음 쓰는 칸에 쓸 자료를 찾지 못했다(2026-12-02) — 쓰지 않고 이력 not_found(이유와 함께).
    const unparsed = proposal == null;
    const notFound = proposal != null && proposal !== "no_change" && !isSectionText(proposal) ? proposal : null;
    const identical = isSectionText(proposal) && proposal.text === cur?.text;
    const changed = isSectionText(proposal) && !identical;

    if (changed) {
      const values = {
        entityKind: entity.kind,
        entityId: entity.id,
        sectionKey: key,
        // 길이 상한이 없다(컬럼도 text). 프롬프트의 분량 지시만이 유일한 제어다.
        text: proposal.text,
        actor: "llm" as const,
        passDVersion: opts.version,
        // defaultNow()는 insert 전용이라 upsert 경로에서 손으로 넣어야 실제로 갱신된다
        // (ingest-note.ts:49와 같은 함정 — set: values로 재사용되어 update에도 실린다).
        updatedAt: new Date(),
      };
      // `set`에 `lockedAt`이 없는 것이 의도다 — 잠금은 사용자의 것이라 LLM 경로가 만지지 않는다
      // (위 가드가 이미 잠긴 절을 걸러내므로 여기 오는 절은 잠기지 않았지만, 값을 안 싣는 편이 안전하다).
      await tx.insert(entitySections).values(values).onConflictDoUpdate({
        target: [entitySections.entityKind, entitySections.entityId, entitySections.sectionKey],
        set: values,
      });
      if (cur === undefined) tally.created++;
      else tally.updated++;
      mark(key, cur === undefined ? "created" : "updated");
    } else if (notFound != null) {
      tally.notFound++;
      mark(key, "not_found");
    } else {
      // 셋 다 절을 다시 쓰지 않으므로 절의 passDVersion·updatedAt도 갱신되지 않는다 — 그 컬럼은
      // "이 텍스트를 만든 버전"이지 "마지막으로 검토한 버전"이 아니다(schema.ts 컬럼 주석).
      // 검토했다는 사실은 아래 이력에만 남고, 게이트는 그 이력을 본다.
      //
      // 본문이 같은 경우도 여기로 온다 — update로 남기면 `before === after`인 빈 diff 행이 쌓이고,
      // 화면이 그 행을 "이 논문 때문에 갱신"으로 주장한다(Pass D 설계 §6·§11 · 커밋 `1c9efc9`).
      if (unparsed) tally.unparsed++;
      else if (identical) tally.identical++;
      else tally.noChange++;
      mark(key, unparsed ? "unparsed" : identical ? "identical" : "no_change");
    }

    await tx.insert(entityRevisions).values({
      entityKind: entity.kind,
      entityId: entity.id,
      sectionKey: key,
      action: changed ? (cur === undefined ? "create" : "update") : notFound != null ? "not_found" : "no_change",
      // before는 어느 갈래든 남긴다 — no_change 행도 "그때 본문이 무엇이었는지"를 알아야 이력이 읽힌다.
      before: cur?.text ?? null,
      after: changed ? proposal.text : null,
      reason: changed ? proposal.reason : notFound != null ? notFound.notFound : null,
      sourcePaperId: opts.sourcePaperId,
      // 다음 회차의 기준선 — 값의 규칙(무엇을 넘기는가)은 호출자의 것이다(헤더 opts 도크).
      reviewedPaperIds: opts.reviewedPaperIds,
      passDVersion: opts.version,
      actor: "llm",
    });
  }

  return tally;
}
