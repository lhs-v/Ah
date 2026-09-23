/**
 * Pass D 후보 선별(설계 §5 / 스키마 계약은 schema.ts entityRevisions 헤더).
 *
 * 이 파일이 정하는 것은 "이번 회차에 어느 개념·분야·벤치마크를 LLM에 다시 물을 것인가"다. 넓으면
 * softmax(47편)·dropout(43편)처럼 논문이 많이 붙은 개념이 **매 회차** 후보로 올라와 구독을 태우고,
 * 좁으면 새 논문이 들어와도 페이지가 낡은 채 남는다. 그래서 조건이 둘이고 **OR**다:
 *
 *   후보 = (현재 재료 − 마지막 LLM 검토의 reviewedPaperIds ≠ ∅)      ← 새 논문이 붙었다
 *          또는 (마지막 LLM 검토의 passDVersion !== ENRICH_PROMPT_VERSION)   ← 프롬프트가 바뀌었다
 *
 * 여기서 **재료 = 링크 ∧ 노트**다(링크만이 아니다). 발췌가 노트에서만 나오므로 노트 없는 논문을 세면
 * 게이트가 세는 논문과 LLM이 보는 논문이 갈리고, 그 차이가 기준선으로 굳는다 — 근거는 `linkedEntities` 도크.
 *
 * 앞 조건이 시각(timestamp)이 아니라 **집합**인 이유: paper_methods·paper_tasks에는 시각 컬럼이 없다
 * (컬럼은 paper_id·method_id·source뿐이고 PK는 (paper_id, method_id) — schema.ts:429·drizzle/0012).
 * "마지막 검토 이후 새로 붙은 논문"을 시각으로 구할 방법이 없어, 이력에 그 검토가 실제로 본 논문
 * 집합을 남기고 차집합을 낸다.
 *
 * 뒤 조건이 없으면 새 논문이 안 붙는 한 프롬프트를 고쳐도 재검토가 영원히 안 걸린다 —
 * NOTE_PROMPT_VERSION·SUGGEST_PROMPT_VERSION은 올리면 재큐잉되는데 D만 안 되던 구멍이었다.
 *
 * 형제: 논문 노트 쪽 대상 선정은 `notes/select-targets.ts`다. **"limit은 그 회차에 손대는 총수"**라는
 * 예산 규칙을 두 파일이 각자 갖고 있으니(단위가 논문 vs 개념·분야라 합칠 수 없다) 한쪽을 바꿀 땐
 * 다른 쪽도 같이 볼 것 — 조용히 갈리면 회당 `claude -p` 호출 수 예측이 깨진다.
 */
import { and, desc, eq } from "drizzle-orm";
import { entityRevisions, paperNotes, SECTION_KEYS } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENRICH_PROMPT_VERSION } from "@/notes/prompts";
import {
  hasContent, loadEntitySections, type EntityKind, type EntitySectionEntry,
} from "./entity-description";
import {
  ENRICH_SECTION_KEYS, ENTITY_KINDS, ENTITY_KIND_TABLES, isPeriodicKind, type PeriodicKind,
} from "./entity-kind-tables";

export type EnrichTarget = {
  /**
   * Pass D가 **주기 보강하는** kind만(PeriodicKind — entity-kind-tables.ts ENRICH_SCHEDULE 파생). EntityKind가
   * 아닌 이유: author(on_demand)를 Pass D 경로(buildEnrichPrompt·runEnrich·ingestEnrich·collectEnrichExcerpts)에
   * 넘기는 코드가 **tsc에서** 빨개져야 한다(저자 사이클 §6 — 결정 5의 컴파일 강제판).
   */
  kind: PeriodicKind;
  id: string;
  slug: string;
  name: string;
  /**
   * CWC 원천 설명(재수확이 덮어쓰는 층). 이름에 `cwc`를 남긴 건 이 타입이 **두 층을 다 들고** 있기
   * 때문이다 — 우리 층은 `sections.definition?.text`다. 프롬프트(Task 6)가 "CWC는 이렇게 말한다"를
   * 맥락으로 주려면 이 값이 필요하다.
   */
  cwcDescription: string | null;
  /**
   * 표기 변형·병합 흡수 slug(`methods.aliases`). 발췌 수집(Task 5)이 노트 본문에서 개념을 찾을 때
   * name·slug와 함께 쓰는 값이라 매칭률에 직접 걸린다(softmax는 47편 중 19편에서만 이름이 나온다).
   * `tasks`에는 이 컬럼이 **없어** 분야는 항상 빈 배열이다 — 호출자가 kind 분기를 또 쓰지 않도록
   * 여기서 정규화한다(없는 값을 만들어 채우는 게 아니라, "분야엔 별칭 개념이 없다"를 빈 집합으로 표현).
   * `benchmarks`에는 컬럼이 실재해(methods.aliases 동형) 그대로 싣는다.
   */
  aliases: string[];
  /**
   * 이 엔티티의 현재 절(본문·잠금). 게이트가 "전 절 잠김"을 판정하려고 **이미 읽은** 값이라 그냥
   * 넘긴다 — 안 넘기면 러너가 같은 로더를 한 번 더 부른다. 로더의 타입을 그대로 쓰는 이유는 절의
   * 읽기 형태를 두 벌로 만들지 않기 위함이다(Task 6이 필요로 하는 `locked`는 `lockedAt != null`).
   */
  sections: EntitySectionEntry;
  /** 마지막 LLM 검토 이후 붙은 논문. 버전 조건만으로 뽑힌 후보는 **빈 배열**이다(재검토지 신규 유입이 아니다). */
  newPaperIds: string[];
  /**
   * 이 회차가 이력에 reviewedPaperIds로 남길 값 = **다음 회차의 기준선**. 게이트는 현재 링크 전량을
   * 채우고, 상한(capEnrichTarget)이 걸리면 "보여준 새 논문 + 이미 검토된 전부"로 **줄어든다** —
   * 이름이 "전량"(구 allPaperIds)이던 시절에는 상한 이후를 "링크 전량"으로 읽는 새 소비처가 조용히
   * 틀릴 수 있었다(위험 대장 R11 — E-Task 1 개명으로 해소: 이름이 상한 전후 불변인 의미를 말한다).
   */
  baselinePaperIds: string[];
};

/**
 * UTF-16 코드유닛 비교(JS의 `<`가 하는 그것). 입력이 slug·uuid라 코드포인트 순서와 결과가 같다.
 *
 * 이 리포의 다른 정렬 20여 곳은 `localeCompare`를 쓴다 — 그쪽은 **사람이 보는 목록 순서**라 로케일
 * 규칙이 맞는 답이다. 여기만 다른 이유: 이 순서가 화면에 그치지 않고 `reviewed_paper_ids`로
 * **저장돼 다음 회차의 기준선이 된다**. 로케일에 따라 순서가 달라지면 같은 DB가 실행 환경마다 다른
 * 이력을 남기고, 그 차이가 diff·재현에 그대로 새어 나온다.
 */
function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * 빈 페이지 = 화면에 보여줄 것이 하나도 없다: 모든 절에 내용이 없고 CWC 원문(cwcDescription)도 없다.
 *
 * "내용 없음"의 잣대는 hasContent(공백만 = 없음) 하나다 — 이 페이지를 실제로 그리는 두 곳,
 * 화면(entityDescription)과 프롬프트(buildEnrichPrompt의 "(아직 없음)"/"(없음 — CWC에 설명이 없다)"
 * 분기)가 이미 그 잣대를 쓴다. 여기만 다른 판정을 쓰면 화면상 빈 페이지가 정렬에서는 뒤로 밀린다.
 *
 * 경계 판정:
 * - 절이 있는데 본문이 공백뿐 → 빈 페이지다(프롬프트가 그 절을 "아직 없음"으로 보여 준다).
 * - 잠긴 절이라도 본문이 있으면 → 빈 페이지가 아니다. 잠금은 "쓸 수 있는가"지 "보여줄 게 있는가"가
 *   아니다. 전 절 잠김(빈 채로 잠긴 경우 포함)은 candidatesOfKind의 allSectionsLocked가 이미
 *   후보에서 빼므로, 생산 경로로 여기 오는 잠긴 절은 항상 일부 잠김이다.
 * - CWC 원문이 공백뿐 → 없는 것과 같다(화면·프롬프트 둘 다 같은 판정).
 */
function isEmptyPage(t: Pick<EnrichTarget, "sections" | "cwcDescription">): boolean {
  return !SECTION_KEYS.some((key) => hasContent(t.sections[key]?.text)) && !hasContent(t.cwcDescription);
}

/**
 * `pending_first`의 문턱(스펙 §4 "링크가 3편에 도달하면 다음 배치 틱 대상 우선"). 3인 이유: 1~2편은
 * 발췌가 한두 조각이라 LLM이 쓸 수 있는 말이 "이 논문에서 이렇게 쓰였다"까지이고, 3편부터 절이
 * 개념을 설명하기 시작한다(실측: 논문 1편 개념 27종이 대부분 no_change로 끝난다).
 */
export const PENDING_LINK_THRESHOLD = 3;

/**
 * 큐 안의 첫 정렬 키 — 0(절 본문이 하나도 없는 페이지) · 1(쓸 말이 막 생긴 페이지) · 2(기존 주기).
 *
 * 등급 0을 "아직 보강을 못 받은 페이지"라고 읽으면 안 된다: 보강이 여러 회차 돌았어도 매번
 * no_change였으면(재료가 없었다) 절은 그대로 0개이고 등급도 0이다. 그것이 맞는 판정이다 — 이 키가
 * 재는 것은 회차 이력이 아니라 **지금 화면에 보여줄 것이 있는가**이고, 그 페이지는 링크가 붙는 대로
 * 다시 앞에 서야 한다(수렴은 게이트의 기준선이 따로 책임진다 — 이 등급은 자격이 아니라 순서다).
 *
 * 자동 승인(스펙 §2)이 켜지면 절 0개 개념이 **상시로** 태어난다 — 사람의 인박스 승인을 안 거치므로
 * 유입이 끊기지 않는다. 그런 페이지가 기존 첫 키(빈 페이지 우선)에 걸리는 것은 CWC 원문까지 없을
 * 때뿐이고, CWC 원문이 있는 개념(cwc 144종)은 "절은 0개인데 빈 페이지는 아닌" 상태로 새 논문 수
 * 내림차순 맨 뒤에 선다. 등급 0이 그 자리를 메운다(빈 페이지는 등급 0의 부분집합이라 빈 페이지 키가
 * 둘째로 내려가도 기존 결정 2026-08-05은 그대로 산다).
 *
 * 등급 1의 판정은 **두 배열의 차**다: `baselinePaperIds`(현재 링크∧노트) − `newPaperIds`(아직 안 본 것)
 * = 마지막 검토가 실제로 본 편수. 지금은 3편 이상인데 그때는 3편 미만이었다면 "3편에 도달한 뒤 아직
 * 절을 갱신하지 않았다"가 참이다. 시각(timestamp) 없이 판정할 수 있는 것이 이 형태의 값어치다 —
 * paper_methods에 시각 컬럼이 없다는 이 파일 머리주석의 제약과 같은 우회다.
 *
 * 잣대는 `hasContent`(공백뿐 = 없음) 하나로 화면·프롬프트·빈 페이지 판정과 맞춘다. 절 키는
 * `SECTION_KEYS`(저장소에 실재할 수 있는 절 전량)다 — 오늘은 `ENRICH_SECTION_KEYS`와 같은 값이지만,
 * 앞으로 둘이 갈려도 "저장소에 남아 있는 절이 하나라도 있으면 보여줄 것이 있는 페이지"라는 판정이
 * 더 정직하다(묻지 않는 절의 본문도 화면에는 보인다 — 빈 페이지 판정의 잠긴 절 처리와 같은 이유).
 */
export function pendingFirstRank(
  t: Pick<EnrichTarget, "sections" | "newPaperIds" | "baselinePaperIds">,
): 0 | 1 | 2 {
  if (!SECTION_KEYS.some((key) => hasContent(t.sections[key]?.text))) return 0;
  const reviewed = t.baselinePaperIds.length - t.newPaperIds.length;
  return t.baselinePaperIds.length >= PENDING_LINK_THRESHOLD && reviewed < PENDING_LINK_THRESHOLD ? 1 : 2;
}

/**
 * 한 큐 안의 순서: pending_first 등급 → 빈 페이지 먼저 → 새 논문 수 내림차순 → slug → kind 오름차순.
 *
 * 빈 페이지가 첫 키인 이유(2026-08-05 사용자 결정): 인박스에서 새 개념 제안을 승인하면 CWC 원문도
 * 절도 없는 완전 빈 페이지가 태어나 곧장 후보가 되는데, 그런 신생 개념은 논문이 1~2편뿐이라 "새
 * 논문 수 내림차순"만으로는 백로그(대부분 CWC 원문이라도 있다) 맨 뒤에 선다 — 보여줄 것이 하나도
 * 없는 페이지가 보강이 가장 급한데 가장 늦게 온다. 승인은 앞으로도 계속 일어나 빈 페이지가 계속
 * 태어나므로 일회성 백필이 아니라 **상시 규칙**이다.
 *
 * 이 키는 **큐 내부** 정렬에만 들어간다 — stale 큐의 빈 페이지가 fresh 큐를 앞지르면 아래
 * rankEnrichTargets의 교대 구조(버전 백로그 굶기지 않기)가 도로 무너진다.
 *
 * 주기 재보강(스펙 §4 "1주")은 여기가 아니라 enrich 잡(배치 — 시간 창·시간당 상한, src/jobs/runners/enrich.ts)과
 * 게이트의 버전 조건이 담당한다 — 이 등급은 **그 회차 안의 순서**만 바꾼다(대상 자격은 무변).
 */
function ordered(targets: EnrichTarget[]): EnrichTarget[] {
  return [...targets] // sort는 제자리 변형이라 호출자의 배열을 건드리지 않게 복사한다.
    .sort(
      (a, b) =>
        pendingFirstRank(a) - pendingFirstRank(b) ||
        Number(isEmptyPage(b)) - Number(isEmptyPage(a)) ||
        b.newPaperIds.length - a.newPaperIds.length ||
        byCodeUnit(a.slug, b.slug) ||
        byCodeUnit(a.kind, b.kind),
    );
}

/**
 * 순위·절단(순수 함수). **두 큐를 번갈아 뽑는다** — 신선(새 논문이 붙었다) 먼저, 그다음 재검토
 * (버전만 낡았다), 다시 신선… 한쪽이 마르면 다른 쪽이 남은 자리를 전부 채운다.
 *
 * 왜 단순 정렬이 아닌가(이 파일에서 제일 무거운 판단이다). 처음엔 "새 논문 수 내림차순" 한 줄이었다.
 * 그런데 버전 조건으로만 뽑힌 후보는 정의상 `newPaperIds.length === 0`이라 **항상 최하위**가 된다.
 * `ENRICH_PROMPT_VERSION`을 올리면 341종(개념 255 + 분야 86)이 큐에 서는데, 그 회차에 새 논문이 붙은
 * 엔티티가 회차 예산만큼만 있어도 버전 백로그는 **그날 0종 진행**한다. 즉 게이트에 버전 조건을 넣은
 * 이유("프롬프트를 개선하면 재검토를 강제할 수 있어야 한다")를 정렬이 도로 무력화한다.
 *
 * 그래서 두 목적에 각각 자리를 준다. 비율을 상수로 두지 않고 **번갈아**로 표현한 이유는 임의의 숫자를
 * 만들지 않기 위해서다(예산이 홀수면 신선이 하나 더 가져간다 — 사실 관계가 밀린 페이지가 먼저다).
 * 결과: 버전 백로그는 신선 큐가 아무리 길어도 회차당 ⌊limit/2⌋종씩은 확실히 빠지고, 신선 큐가 짧은
 * 보통 회차에는 남은 자리를 전부 가져간다. 백로그를 빨리 태우고 싶으면 `enrichLimitPerRun`을 올린다.
 *
 * 두 큐 각각은 `ordered()`로 완전히 결정론이고, 큐 배정도 `newPaperIds.length`만 보므로 전체가 결정론이다.
 * limit은 회차 예산이라 **세 kind를 합친 뒤** 자른다(kind마다 limit을 따로 주면 회당 호출 수가 배로 뛴다).
 *
 * export인 이유: 이 정책이 이 파일에서 가장 손댈 만한 부분인데, 큐 고갈·홀수 예산·한쪽만 존재 같은
 * 경계를 DB 시드로 만들어 내려면 테스트가 훨씬 길고 둔해진다(형제 `select-targets.ts`의 `rank`는
 * private인데, 그쪽은 규칙이 "pinned 먼저" 한 줄이라 통합 테스트로 충분하다). 이 파일 밖 생산 소비처는 없다.
 */
export function rankEnrichTargets(targets: EnrichTarget[], limit: number): EnrichTarget[] {
  const fresh = ordered(targets.filter((t) => t.newPaperIds.length > 0));
  const stale = ordered(targets.filter((t) => t.newPaperIds.length === 0));
  const out: EnrichTarget[] = [];
  while (out.length < limit && (fresh.length > 0 || stale.length > 0)) {
    const next = fresh.shift();
    if (next !== undefined) out.push(next);
    if (out.length >= limit) break;
    const other = stale.shift();
    if (other !== undefined) out.push(other);
  }
  return out;
}

type LinkedEntity = {
  id: string; slug: string; name: string;
  cwcDescription: string | null; aliases: string[]; paperIds: string[];
};

/** linkedEntities의 산출 — 엔티티 목록 + 논문별 **노트 생성 시각**(기준선 오염 판정의 재료, 아래
 *  candidatesOfKind 도크). createdAt은 어차피 조인 중인 paper_notes의 컬럼이라 추가 비용이 0이다. */
type LinkedOfKind = { entities: LinkedEntity[]; noteCreatedAt: Map<string, Date> };

/**
 * **노트가 있는** 논문이 한 편이라도 붙은 엔티티 전량 + 그 논문 id들. 조인 1회(엔티티마다 조회하지 않는다).
 *
 * innerJoin이라 **재료가 0편인 엔티티는 여기서 자연히 빠진다** — 보강할 재료가 없는데 후보로 올리면
 * LLM에 빈손으로 묻게 된다. 그 "재료"가 링크가 아니라 **노트**인 것이 `paper_notes` 조인의 이유다:
 * 발췌 수집(`enrich-excerpts.ts`의 collectEnrichExcerpts)이 `paper_notes`를 innerJoin해 **노트 있는
 * 논문만** 보므로, 여기서 링크만 세면 게이트가 세는 논문과 LLM이 실제로 보는 논문이 갈린다.
 *
 * 그 차이는 조용하지 않다. 인입(`ingest-enrich.ts`)이 이 `baselinePaperIds`를 그대로
 * `reviewedPaperIds`(= 다음 회차의 기준선)로 적으므로, **LLM이 한 글자도 못 본 논문이 "검토됨"으로
 * 굳어 그 페이지에 영영 반영되지 않는다.** 실제 경로: 인입 체인의 `cwc` 스텝(`ingest/steps.ts` →
 * `harvest-cwc.ts`)이 Pass A보다 **먼저** 새 논문 전량에 링크를 달고, 그 회차 Pass A는
 * `limitPerRun`(기본 10)편만 노트를 만든다 → 나머지는 노트를 얻어도 이미 기준선 안이라 다시 후보가
 * 되지 않는다. 탈출구는 전량을 다시 도는 `ENRICH_PROMPT_VERSION` 상향뿐이다 — 이 상태의 실측 카운터가
 * candidatesOfKind의 기준선 오염(polluted, S-Task A2②)이고 /status가 지표로 노출한다(전에는
 * 로그·카운터 어디에도 신호가 없었다).
 * (덤: 새 논문이 정확히 1편이면 그 이력 행의 `sourcePaperId`가 LLM이 못 본 논문을 가리켰다.)
 * **두 술어를 갈라 놓지 말 것** — 계약: tests "재료의 실체는 링크가 아니라 노트다".
 *
 * 병합된 개념(status='merged')도 mergeMethod가 paper_methods를 to로 재지정하며 from의 링크 행을
 * 지우므로 같은 이유로 빠진다(merge-method.ts:29) — 그래서 status 필터를 따로 걸지 않는다.
 * 병합이 링크를 남기는 쪽으로 바뀌면 여기에 필터가 필요해진다.
 *
 * ⚠ paperId를 **중복 제거하지 않는다**. 그래도 되는 근거는 두 PK다: 링크 PK가 `(paper_id, method_id)`
 * (schema.ts:429·`paper_tasks`도 동형)라 `source`가 PK에 없으므로 한 논문이 같은 개념에 두
 * source(cwc+note)로 붙을 수 없고, `paper_notes`는 `paper_id`가 **단독 PK**라 논문당 노트가 최대 1행이다.
 * 둘이 함께여야 조인이 논문당 최대 1행을 낸다. 어느 쪽 PK든 넓어지는 순간 이 조인이 2행을 내고 그
 * 중복이 baselinePaperIds에 실려 ① 정렬 키인 newPaperIds.length가 부풀고 ② 그 중복 집합이 그대로 다음
 * 회차의 기준선으로 저장된다. PK를 바꾸려면 여기에 중복 제거를 함께 넣을 것
 * (계약: tests "같은 논문·같은 개념 링크는 source가 달라도 두 번 들어갈 수 없다(PK)").
 */
async function linkedEntities(db: Db, kind: EntityKind): Promise<LinkedOfKind> {
  // 발췌(Task 5)의 aliases와 프롬프트(Task 6)의 cwcDescription을 여기서 같이 길어 온다 — 어차피
  // 조인 중인 테이블의 컬럼이라 추가 비용이 0이고, 러너가 엔티티를 다시 조회하지 않아도 된다.
  // noteCreatedAt(paper_notes.createdAt)도 같은 이유로 함께 — 기준선 오염 카운터(A2②)의 재료다.
  //
  // 테이블·컬럼 선택은 kind 디스패치 테이블에서(entity-kind-tables.ts — E-Task 1). 없는 컬럼
  // 두 가지가 kind별 차이의 전부고, 테이블 필드(null)로 표면화돼 있다:
  //   - aliases 없음(task) → 빈 배열로 정규화(EnrichTarget.aliases 도크 — "분야엔 별칭 개념이
  //     없다"를 빈 집합으로 표현).
  //   - cwcDescription 없음(benchmark — description 컬럼 자체가 없다) → null 고정. isEmptyPage가
  //     절 유무만으로 자연 판정하고, 시드 직후 전부 빈 페이지라 빈 페이지 우선이 이들을 앞세우는
  //     것이 **의도된 동작**이다(신생 개념과 동형 — 벤치마크 플랜 Self-Review).
  const d = ENTITY_KIND_TABLES[kind];
  const rows = (
    await db
      .select({
        id: d.entity.id, slug: d.entity.slug, name: d.entity.name,
        paperId: d.link.paperId, noteCreatedAt: paperNotes.createdAt,
        // 없는 컬럼은 select에서 아예 뺀다(NULL 상수를 세우지 않는다) — 기존 kind별 쿼리와 SQL 동형.
        ...(d.cwcDescription !== null ? { cwcDescription: d.cwcDescription } : {}),
        ...(d.aliases !== null ? { aliases: d.aliases } : {}),
      })
      .from(d.link.table)
      .innerJoin(d.entity.table, eq(d.entity.id, d.link.entityId))
      // 재료 = 링크 ∧ 노트(위 도크). 발췌가 보는 술어와 같아야 기준선이 거짓말을 하지 않는다.
      .innerJoin(paperNotes, eq(paperNotes.paperId, d.link.paperId))
  ).map((r) => ({
    id: r.id, slug: r.slug, name: r.name, paperId: r.paperId, noteCreatedAt: r.noteCreatedAt,
    cwcDescription: ("cwcDescription" in r ? r.cwcDescription : null) ?? null,
    aliases: ("aliases" in r ? r.aliases : undefined) ?? ([] as string[]),
  }));

  const out = new Map<string, LinkedEntity>();
  const noteCreatedAt = new Map<string, Date>();
  for (const r of rows) {
    const e = out.get(r.id) ?? {
      id: r.id, slug: r.slug, name: r.name,
      cwcDescription: r.cwcDescription, aliases: r.aliases, paperIds: [],
    };
    e.paperIds.push(r.paperId);
    out.set(r.id, e);
    noteCreatedAt.set(r.paperId, r.noteCreatedAt); // 논문당 노트 1행(단독 PK — 위 도크)이라 마지막 승자 걱정이 없다
  }
  // 논문 id 순서를 확정한다 — baselinePaperIds는 이력에 그대로 저장되고 newPaperIds도 이 순서를 물려받는다.
  for (const e of out.values()) e.paperIds.sort(byCodeUnit);
  return { entities: [...out.values()], noteCreatedAt };
}

type Baseline = { reviewedPaperIds: string[]; passDVersion: string | null; createdAt: Date };

/**
 * 엔티티별 **마지막 LLM 검토** — 절 무관, createdAt 최신 1건.
 *
 * 절이 둘이라 한 회차가 이력 2행을 남기지만 둘 다 같은 회차의 같은 논문 집합·같은 버전이라 최신 1건이면
 * 족하다. `actor='llm'`을 거는 것이 이 함수의 핵심이다: 사용자 편집(actor='user')은 "LLM이 그 논문들을
 * 봤다"는 뜻이 아니므로 기준선이 될 수 없다. 사용자 편집이 LLM 검토보다 **최신일 때** 이 필터가 없으면
 * 그 행(reviewedPaperIds=[])이 기준선이 되어 링크 전량이 새 논문으로 보이고, 그 개념은 사용자가 손댄
 * 뒤부터 영원히 매 회차 후보가 된다.
 *
 * 쿼리 1회 + JS 축약이다(엔티티당 조회 = N+1 금지). 대신 **버리는 payload로 값을 치른다**: 엔티티별
 * 최신 1건만 쓰면서 과거 행 전부의 `reviewedPaperIds`를 끌어온다(논문 47편짜리 개념이면 jsonb 한 행이
 * ≈1.7KB다). 부담의 축은 행 수가 아니라 이 payload이고, 그것이 회차마다 단조 증가한다 — no_change까지
 * 남기는 설계라 행이 줄지 않기 때문이다.
 *
 * ⚠ `entity_revisions_entity_created_idx`(entityKind, entityId, createdAt)는 이 쿼리를 **못 받는다**.
 * 여기는 entityId로 좁히지 않아 쓸 수 있는 선행열이 `entityKind` 하나뿐이다(그 인덱스가 실제로 받는
 * 것은 화면의 절별 이력 조회다). 지금 규모(개념 255 + 분야 86, 엔티티마다 회차당 최대 2행)에서는
 * kind 한 쪽 전량 스캔이 더 싸고 단순해 그대로 둔다.
 *
 * 바꿔야 하는 조건: 이 쿼리가 끌어오는 총 payload가 눈에 띄게 무거워질 때(회차 수 × 엔티티 × 링크 수).
 * 그때는 `DISTINCT ON (entity_id) … ORDER BY entity_id, created_at DESC`로 바꾸고, 그 형태에 맞는
 * (entityKind, actor, entityId, createdAt) 인덱스를 함께 얹어야 한다 — 지금 인덱스로는 부족하다.
 */
async function llmBaselines(db: Db, kind: EntityKind): Promise<Map<string, Baseline>> {
  const rows = await db
    .select({
      entityId: entityRevisions.entityId,
      reviewedPaperIds: entityRevisions.reviewedPaperIds,
      passDVersion: entityRevisions.passDVersion,
      createdAt: entityRevisions.createdAt, // 기준선 "기록 시각" — 오염 판정(노트가 이보다 늦은가)의 축
    })
    .from(entityRevisions)
    .where(and(eq(entityRevisions.entityKind, kind), eq(entityRevisions.actor, "llm")))
    // desc = "마지막 검토"의 실체 — 계약: tests "기준선은 최신 LLM 검토다"(오염 치유·게이트 닫힘을
    // 명시 시각으로 핀한다. run-enrich의 수렴 테스트는 트랜잭션 시각 동률 탓에 이 정렬을 비결정적으로만 잡는다).
    .orderBy(desc(entityRevisions.createdAt));

  const out = new Map<string, Baseline>();
  for (const r of rows) {
    if (!out.has(r.entityId)) out.set(r.entityId, r); // 최신순이므로 처음 만난 행이 마지막 검토다.
  }
  return out;
}

/**
 * 전 절 잠금 = Pass D가 손댈 곳이 없다 → 후보에서 뺀다.
 *
 * 빼지 않으면 무한 재선정이 된다: 잠긴 절만 있는 엔티티는 Pass D가 아무것도 못 써서 이력을 남기지
 * 않고, 이력이 없으면 기준선이 갱신되지 않아 다음 회차에 같은 이유로 또 뽑힌다. 절이 아예 없거나
 * 한 절만 잠긴 경우는 **만들 수 있으므로** 후보로 남는다(잠기지 않은 절 = 빈 절도 쓸 자리다).
 * 판정은 `lockedAt` 하나만 본다 — `actor='user'`가 아니다(entity_sections 컬럼 주석).
 */
function allSectionsLocked(entry: EntitySectionEntry | undefined): boolean {
  if (entry === undefined) return false;
  // 판정 대상은 "절 보강이 쓸 수 있는 절"이다 — 어휘 전량(SECTION_KEYS)으로 재면 묻지도 않는 절이
  // 영원히 안 잠겨 **전 절 잠김이 성립하지 않고**, 그 엔티티는 매 회차 후보로 돌아와 아무것도 못 쓰고
  // 기준선도 못 남기는 무한 재선정이 된다(이 함수가 막으려던 바로 그것이다).
  return ENRICH_SECTION_KEYS.every((key) => entry[key]?.lockedAt != null);
}

type GatedEntity = Omit<EnrichTarget, "sections">;

type KindCandidates = { targets: EnrichTarget[]; polluted: Set<string> };

async function candidatesOfKind(db: Db, kind: PeriodicKind): Promise<KindCandidates> {
  const [{ entities, noteCreatedAt }, baselines] = await Promise.all([
    linkedEntities(db, kind), llmBaselines(db, kind),
  ]);

  const gated: GatedEntity[] = [];
  // 기준선 오염(S-Task A2② — linkedEntities 도크의 "링크 선행·노트 후행" 경로의 유일한 신호):
  // 기준선(reviewedPaperIds) 안에 "검토됨"으로 굳어 있는데 노트 생성(paper_notes.createdAt)이 그
  // 기준선 기록(revision.createdAt)보다 **늦은** 논문 — 그 검토는 노트를 본 적이 없고, 차집합
  // 게이트는 그 논문을 다시 잡지 않는다(탈출구는 ENRICH_PROMPT_VERSION 상향뿐). 판정 축이 createdAt인
  // 이유: 노트 재생성 upsert는 updatedAt만 갱신하고 createdAt은 불변이라(ingest-note.ts set에
  // createdAt 없음) 정상 재생성이 오탐을 내지 않는다. 게이트에서 걸러지는(후보가 아닌) 엔티티도
  // 오염은 품을 수 있으므로 continue **앞**에서 센다 — 계약: tests "게이트는 침묵하는 자리다".
  const polluted = new Set<string>();
  for (const e of entities) {
    const baseline = baselines.get(e.id);
    const seen = new Set(baseline?.reviewedPaperIds ?? []);
    if (baseline !== undefined) {
      for (const p of e.paperIds) {
        // e.paperIds는 링크∧노트라 noteCreatedAt이 반드시 있다 — get이 비면 그건 위 조인이 깨진 것.
        const noteAt = noteCreatedAt.get(p);
        if (seen.has(p) && noteAt !== undefined && noteAt.getTime() > baseline.createdAt.getTime()) {
          polluted.add(p);
        }
      }
    }
    const newPaperIds = e.paperIds.filter((p) => !seen.has(p));
    // 검토 이력이 없으면(첫 보강) 현행 버전이 이 엔티티를 본 적이 없다 — 버전 조건 쪽에서도 참이다.
    // (링크가 1편 이상이라 집합 조건으로도 걸리지만, 그 불변식에 기대지 않고 여기서 명시한다.)
    const staleVersion = baseline === undefined || baseline.passDVersion !== ENRICH_PROMPT_VERSION;
    if (newPaperIds.length === 0 && !staleVersion) continue;
    gated.push({
      kind, id: e.id, slug: e.slug, name: e.name,
      cwcDescription: e.cwcDescription, aliases: e.aliases,
      newPaperIds, baselinePaperIds: e.paperIds,
    });
  }

  // 절 읽기는 loadEntitySections 하나만 거친다(schema.ts entity_sections 헤더의 계약). 배열을 넘겨
  // 후보 전량을 한 번에 — 엔티티마다 잠금을 조회하면 N+1이 된다. 빈 배열 가드는 로더 안에 있다.
  const sections = await loadEntitySections(db, kind, gated.map((g) => g.id));
  const targets = gated
    .filter((g) => !allSectionsLocked(sections.get(g.id)))
    .map((g) => ({ ...g, sections: sections.get(g.id) ?? {} }));
  return { targets, polluted };
}

export type EnrichTargetStats = {
  targets: EnrichTarget[];
  /**
   * 기준선 오염 논문 수(위 candidatesOfKind 도크 — 세 kind 합산·논문 단위 중복 제거: 한 논문이 여러
   * 엔티티의 기준선에 갇혀 있어도 1이다). 0이 정상이고, 0이 아니면 그 노트들은 ENRICH_PROMPT_VERSION을
   * 올리기 전까지 해당 페이지에 반영되지 않는다 — /status가 지표로 노출한다(status-data.ts).
   */
  baselinePolluted: number;
};

/**
 * 보강 대상 + 기준선 오염 실측을 **한 스캔**으로. /status(status-data.ts)가 이걸 쓴다 — 대기 수와
 * 오염 수를 따로 부르면 llmBaselines의 전량 스캔(도크의 payload 경고)이 조회마다 두 번 돈다.
 */
export async function selectEnrichTargetsWithStats(db: Db, limit: number): Promise<EnrichTargetStats> {
  // kind 하드코딩이 아니라 ENTITY_KINDS 순회다(E-Task 1 — 하드코딩 시절에는 새 kind를 여기 빠뜨리면
  // 그 kind가 **영영 미보강**인데 아무 신호가 없었다). 단 **전수가 아니라 주기 kind만**이다(저자 사이클 §6):
  // enum에 kind가 늘면 자동 편입되는 기본 상태가 author(LLM 프로필은 버튼·V 검증기 — 결정 5)에서는 곧 위반이라,
  // ENRICH_SCHEDULE이 kind마다 답하고 여기서 거른다. 이 필터를 지우면 candidatesOfKind(kind: PeriodicKind)가
  // EntityKind를 못 받아 tsc 빨강 + 계약 테스트("author kind는 Pass D 경로가 없다") 빨강.
  // 합류 순서는 배열 순서(method → task → benchmark) — 기존 하드코딩과 동일하고, rankEnrichTargets가
  // 어차피 전체를 다시 정렬하므로 순서 의존은 타이브레이크의 결정론뿐이다.
  const perKind = await Promise.all(ENTITY_KINDS.filter(isPeriodicKind).map((kind) => candidatesOfKind(db, kind)));
  return {
    targets: rankEnrichTargets(perKind.flatMap((k) => k.targets), limit),
    baselinePolluted: new Set(perKind.flatMap((k) => [...k.polluted])).size,
  };
}

/** 이번 회차의 보강 대상. 세 kind를 합쳐 순위를 매기고 limit(회차 예산)으로 자른다(러너 경로 —
 *  오염 수가 필요 없는 소비처의 기존 시그니처 그대로). */
export async function selectEnrichTargets(db: Db, limit: number): Promise<EnrichTarget[]> {
  return (await selectEnrichTargetsWithStats(db, limit)).targets;
}
