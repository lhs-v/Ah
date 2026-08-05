/**
 * Pass D 프롬프트 크기 상한(순수) — 러너가 한 회차에 LLM에 보여줄 논문 수를 자른다.
 *
 * **자르는 곳이 왜 러너인가.** 프롬프트 빌더(`buildPassDPrompt`)는 받은 것을 다 쓴다 — 그게 맞다.
 * "이번 회차에 무엇을 보여줄지"는 회차 정책이고, 그 정책이 빌더에 숨으면 러너가 못 바꾼다
 * (`collectEnrichExcerpts` 헤더가 같은 이유로 논문 집합 선택을 호출자에게 남겼다).
 *
 * **왜 상한이 필요한가.** 실측(2026-08-05, 실DB): 후보 251종 중 최대 프롬프트 30584자
 * (`task/language-modeling` — 논문 58편·발췌 58건). 그 자체는 문제가 아니다(≈8k 토큰). 문제는
 * 상한이 **없다**는 것이다 — 발췌는 논문 수에 선형이라 한 개념에 300편이 붙으면 15만 자가 된다.
 * 꼬리 위험이라 싼 방어를 미리 넣는다. 기본 상한은 오늘의 최대(58편)보다 크므로 **이 상한은 오늘
 * 한 종도 자르지 않는다**(동작 변경 0, 순수한 상한선).
 *
 * ## 자를 때 기준선도 함께 잘라야 한다 — 이 모듈의 존재 이유
 *
 * `ingestPassD`는 `target.allPaperIds`를 그 회차의 **기준선**(`reviewedPaperIds`)으로 저장하고,
 * 게이트(`enrich-targets.ts`)는 `현재 링크 − 기준선`을 새 논문으로 본다. 그러니 논문을 잘라 놓고
 * 기준선에 전량을 적으면 **LLM이 본 적 없는 논문이 "검토했다"로 남아 영영 다시 안 보인다.**
 *
 * 그래서 이 함수는 세 값을 함께 계산한다:
 *   - `shownPaperIds` — 이번에 발췌를 뽑을 논문(LLM이 실제로 보는 것)
 *   - `target.allPaperIds` — 이번 회차 이후의 기준선 = **이미 검토한 것 ∪ 이번에 보여준 것**
 *   - `target.newPaperIds` — 보여준 새 논문만(이력의 `sourcePaperId`가 안 보여준 논문을 지목하지 않게)
 *
 * ⚠ 기준선이 "이번에 보여준 것"만이 아니라 **합집합**인 것이 수렴의 열쇠다. 게이트의 기준선은
 * 엔티티별 최신 이력 1건이라 **덮어쓰기**다 — 보여준 것만 적으면 지난 회차에 본 논문이 도로
 * "새 논문"이 되어 진동한다(전량 100편·상한 60이면 기준선이 60↔40을 오가며 영원히 후보로 남는다).
 * 합집합이면 기준선이 회차마다 단조 증가하고, 새 논문은 회차당 최소 `max`편씩 줄어 ⌈N/max⌉ 회차에
 * 반드시 수렴한다. 상한에 안 걸리는 보통 회차(전량 ≤ 상한)에서는 합집합 = 전량이라 기존 계약과 같다.
 *
 * ## 상한 × 엔티티 단위 버전 조건 — 잘린 논문의 운명이 두 갈래다
 *
 * 위 수렴 논증은 **새 논문**에 대한 것이다. 이미 검토된 논문이 상한에 밀려 이번 회차에 안 보이는
 * 경우는 다르다: 그 논문은 기준선에 그대로 남아 다음 회차에도 "새 논문"이 아니고, 따라서 **다시
 * 보이지 않는다.** 특히 `PASS_D_VERSION`을 올려 뽑힌 재검토(새 논문 0)에서는 기준선이 전량으로
 * 굳어 그 엔티티가 게이트에서 빠지므로, 잘린 논문은 **새 프롬프트 버전으로는 영영 검토되지 않는다.**
 *
 * 모순은 아니다 — 게이트의 버전 조건은 논문별이 아니라 **엔티티별**이라("이 엔티티를 현행 버전이
 * 봤는가") 그 엔티티는 정의상 검토를 마친 것이고, 그 논문들은 구버전으로 이미 검토됐다. 논문별
 * 버전 추적으로 바꾸려면 이력 스키마가 달라져야 하고 그건 이 상한이 정할 일이 아니다.
 *
 * 다만 **로그가 이 차이를 말해야 한다.** 두 갈래를 한 숫자로 세고 "다음 회차로"라고 찍으면 오지
 * 않을 회차를 운영자가 기다린다. 그래서 반환값의 이월이 `deferredNew`/`deferredSeen` 두 칸이다.
 *
 * 선별 순서는 **새 논문 먼저**다. 이번 회차를 촉발한 것이 그들이고, 코드포인트 앞에서부터 자르면
 * 새 논문이 뒤쪽에 몰린 엔티티는 이번 회차에 새 근거를 한 편도 못 보고 no_change를 답하게 된다.
 * 다만 **보여줄 목록과 기준선의 순서는 코드포인트 정렬 그대로** 둔다(선별 규칙 ≠ 나열 순서) —
 * 프롬프트 순서와 이력 순서가 갈리면 안 된다(`collectEnrichExcerpts` 헤더의 계약).
 */
import type { EnrichTarget } from "@/classify/enrich-targets";

/**
 * 한 회차에 한 엔티티가 보여줄 논문 수의 상한. 80편 ≈ 발췌 32K자 + 절·CWC·지시문 ≈ 35K자(≈9k 토큰).
 * 실측 최대(58편)보다 크게 잡아 오늘의 프롬프트를 바꾸지 않으면서, 코퍼스가 늘 때 선형 증가만 막는다.
 */
export const ENRICH_MAX_PAPERS = 80;

export type CappedEnrichTarget = {
  /**
   * 프롬프트·인입에 넘길 대상.
   *
   * ⚠ **여기서부터 `allPaperIds`의 뜻이 바뀐다.** 게이트가 채운 값은 "현재 링크 전량"이고, 이
   * 함수가 덮어쓴 값은 "이 회차 이후에 기록할 기준선"이다. 소비처가 `ingestPassD`의
   * `reviewedPaperIds` 하나뿐이라 오늘 깨지는 건 없지만, 이 필드를 "링크 전량"으로 읽는 코드를
   * 새로 붙이면 상한이 걸린 회차에서 조용히 틀린다.
   */
  target: EnrichTarget;
  /** 이번 회차에 발췌를 뽑을 논문 = LLM이 실제로 보는 것. 코드포인트 정렬. */
  shownPaperIds: string[];
  /**
   * 상한에 걸려 못 보여준 **새 논문** 수. 기준선에 안 들어가므로 **다음 회차에 다시 온다.**
   * (로그가 "다음 회차로"라고 말해도 되는 유일한 갈래다.)
   */
  deferredNew: number;
  /**
   * 상한에 걸려 못 보여준 **이미 검토된 논문** 수. 안 보여줬어도 기준선에 남으므로 **다시 오지
   * 않는다** — 아래 헤더의 "상한 × 엔티티 단위 버전 조건" 문단이 그 이유다. `deferredNew`와
   * 합치면 로그가 오지 않을 회차를 기다리게 만든다(그래서 두 칸이다).
   */
  deferredSeen: number;
};

export function capEnrichTarget(
  target: EnrichTarget,
  max: number = ENRICH_MAX_PAPERS,
): CappedEnrichTarget {
  const all = target.allPaperIds;
  if (all.length <= max) return { target, shownPaperIds: all, deferredNew: 0, deferredSeen: 0 };

  const isNew = new Set(target.newPaperIds);
  const shown = new Set<string>();
  for (const id of all) { if (shown.size >= max) break; if (isNew.has(id)) shown.add(id); }
  for (const id of all) { if (shown.size >= max) break; if (!isNew.has(id)) shown.add(id); }

  // 정렬은 입력(all)의 순서를 그대로 물려받는다 — filter는 순서를 보존한다.
  const shownPaperIds = all.filter((id) => shown.has(id));
  const baseline = all.filter((id) => shown.has(id) || !isNew.has(id)); // 이미 검토한 것 ∪ 보여준 것

  return {
    target: {
      ...target,
      allPaperIds: baseline,
      newPaperIds: shownPaperIds.filter((id) => isNew.has(id)),
    },
    shownPaperIds,
    // 이월을 두 칸으로 가른다 — 운명이 다르다(위 필드 도크). 새 논문은 기준선 밖이라 다시 오고,
    // 이미 검토된 논문은 기준선 안이라 안 온다. 한 숫자로 세면 로그가 그 차이를 말할 수 없다.
    deferredNew: target.newPaperIds.filter((id) => !shown.has(id)).length,
    deferredSeen: all.filter((id) => !shown.has(id) && !isNew.has(id)).length,
  };
}
