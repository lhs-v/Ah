/**
 * 출처 검증 인입(2026-10-04 인박스 스펙 §7 verify.venue 열) — 논문 한 편의 답을 **한 트랜잭션**으로(verifier.ts apply 계약).
 *
 *   ① assigned면 근거 URL을 먼저 실측한다(deps.httpCheck — 벤치마크 검증기 measureLinks와 같은 주입 · 던지지 않는 계약). 네트워크는
 *      트랜잭션 밖에서 끝낸다(행 잠금을 쥔 채 기다리지 않는다).
 *   ② 트랜잭션: 논문 재독 → 가드(사라짐 · 그 사이 출처가 생김(사람·학회 수확·S2 — venue_id not null) · 사람이 LLM 지정을 뒤집음
 *      (overruled)) 중 하나면 아무것도 쓰지 않고 던지지 않는 failed(사람 우선 — 러너는 noteAttempt를 부르지 않는다).
 *   ③ assigned의 판독(읽기만 — 아래 둘이면 URL을 기다리지 않고 그 답으로 남긴다):
 *        · 고른 출처(기존 목록의 것이든 새 이름이든 — slug·약칭·정식 이름)가 출처가 아닌 곳(parse.ts isNonVenueSource — 프리프린트 저장소
 *          arXiv·CoRR·OpenReview·SSRN·bioRxiv … · 코드 저장소·논문 색인·SNS·블로그)이면 **게재처 없음(unpublished)** — 거기에만 있다 = 아직
 *          실리지 않았다(사유 nonVenueReason — `"<이름>"는 출처가 아니다(저장소·색인·SNS)`).
 *          DBLP는 arXiv 전용 논문을 "CoRR abs/…"로 적어 모델이 CoRR를 출처로 낼 수 있다.
 *        · 목록의 출처가 사라짐 · 게재 연도가 논문 연도(publicationDate)보다 VENUE_YEAR_EARLY_GAP년 이상 이름 → "못 정함"으로 강등.
 *   ④ 근거 URL이 열리지 않았다 → **답이 아니라 재시도**(일시적 네트워크·봇 차단 403일 수 있다): 판정 못 한 시도 + 1, outcome venueRetry
 *      (성공 착지 + retryLater — 러너가 단위를 ok로 남기고 그 논문만 잠시 억제한다. 실패 착지였을 때는 학술 사이트의 흔한 봇 403이 홈
 *      "실패 중" 경보를 켰다). 상한(VENUE_LLM_MAX_ATTEMPTS)에 닿으면 "못 정함" 답으로 남긴다 — 사유 "근거 URL 확인 실패: <url>",
 *      URL은 venue_check.url에 보존(사람이 카드에서 눌러 본다).
 *   ⑤ assigned: 기존 출처(목록 id = slug) 또는 새 출처 → applyVenue(원천 llm — 우선순위 seed < s2 < llm < conferences < user, 실제 변화면
 *      venue_change 소식). 새 출처는 오접기·중복을 막는다:
 *        · 새 약칭·정식 이름이 기존 출처의 약칭·정식 이름과 대소문자 무시로 같으면 그 출처로 접는다(새로 만들지 않는다).
 *        · 아니면 upsertVenue(slug — 약칭 정규화가 기존과 겹치면 접힌다) — **patchExisting: false**: 접히는 기존 행의 정식 이름·종류를
 *          고치지 않는다(사람이 지정을 취소해도 그 변경은 되돌려지지 않는다).
 *        · 빈 slug·미게재 예약 키는 "못 정함"으로 강등.
 *      applyVenue가 거부하면(더 강한 원천) 트랜잭션째 되돌리고 failed(새로 만든 출처 행도 남지 않는다).
 *   ⑥ 모든 답은 papers.venue_checked_at = now · venue_check = { verdict, reason, url?, createdVenue?, venueText(판정 때 원문),
 *      unpublishedStreak?(unpublished 답만 — 직전도 unpublished면 +1, 아니면 1 · 재확인 중단 판정 재료 — venue-awaiting venueRecheckStop) } ·
 *      venue_verify_attempts = 0(답이 났다)에 남긴다.
 * 반환 outcome = 실제로 남긴 답(venueAssigned·venueUnpublished·venueUnsure → vVenueAssigned·vVenueUnpublished·vVenueUnsure) 또는
 * 답을 미룸(venueRetry → vVenueRetry "다시 볼 것").
 * noteVenueAttempt = 러너의 noteAttempt 훅. **cause "unparsed"(LLM이 답했는데 못 읽음)만** 판정 못 한 시도 + 1 — cause "failed"(호출 자체의
 * 실패 — 공급자 오류·OAuth 만료 등 · buildPrompt/apply 예외)는 논문 탓이 아니라 시도를 태우지 않는다(인용 noteCitationAttempt와 같은 규칙 —
 * 러너의 단위 억제가 재시도 빈도를 묶는다). 상한에 닿으면: 출처가 없는 논문은 "못 정함(답을 읽지 못함)" 답으로 남겨 90일 재확인 고리에
 * 머물게 하고(발표 3년 이내인 동안 — venue-awaiting venueRecheckStop), 미연결 후보는 시도 3회 그대로 사람 대기(인박스 카드 "LLM이 판정하지 못했다(시도 3회)").
 *
 * 실린 해 물음(yearless — 출처는 있는데 실린 해가 없는 논문, 2026-11-19 · target.linked)은 applyYearVerdict가 받는다 — 같은 부품(근거 URL 실측 ·
 * 재시도 · 같은 이름 접기 · applyVenue 원천 llm)에 다른 것은 셋: ② 가드 = 그 사이 출처가 바뀌었거나 실린 해가 생겼거나 더 강한 원천이 쥠(사람·
 * 학회 수확) · ③ **unpublished는 남기지 않는다** — LLM이 출처 없음을 답하거나 출처가 아닌 곳을 고르면 "알려진 출처와 어긋남" 못 정함(사유 앞에
 * 그 사실), 실린 해 없는 지정도 못 정함("실린 해를 확인하지 못했다" — 같은 출처를 다시 묻는 고리를 막는다) · ⑥ venue_check에 yearFor(물은 출처 id —
 * 같은 출처는 다시 묻지 않는다) · 지정이면 prior(쓰기 전 원천·비고 — LLM 지정 취소가 그 상태로 되돌린다) · 해만 채웠으면 yearOnly(출처·비고 그대로 —
 * 인박스 "실린 해를 채움", 소식 없음 — venues.ts isYearOnlyFill과 한 판정). 같은 출처를 다시 쓸 때 비고는 LLM이 확인한 것이 없으면 그대로 둔다.
 * 상한에 닿은 시도(답 못 읽음·근거 URL 실패)는 못 정함 + yearFor로 남겨 사람 대기(인박스 출처 확정 카드 — 그 출처를 미리 고른 채 실린 해만).
 */
import { and, asc, eq, isNull, or, sql, type SQL } from "drizzle-orm";
import { papers, venues, type VenueCheck } from "@/db/schema";
import type { Db } from "@/db/client";
import type { VerifyOutcome } from "@/verify/verifier";
import { countsAsAttempt } from "@/verify/attempt";
import { applyVenue, isYearOnlyFill, upsertVenue, venueSlug } from "@/ingest/venues";
import { NONE_SLUG } from "@/insights/venue-constants";
import { isYearlessVenueTarget, VENUE_LLM_MAX_ATTEMPTS, venueTextOf, venueUnpublishedStreak } from "@/ops/venue-awaiting";
import { yearOf } from "@/lib/year";
import type { VenueTarget } from "./select";
import { isNonVenueSource, type VenueVerdict } from "./parse";
import { gwa } from "@/lib/ko-particle";

export type VenueApplyDeps = {
  /** URL 생사 실측 — true = 2xx/3xx. 던지지 않는 계약(src/verify/http-check.ts). */
  httpCheck: (url: string) => Promise<boolean>;
};

export type VenueApplyResult = VerifyOutcome & {
  /** 붙인 출처 표시(약칭 + 연도 + 비고) — assigned 착지만. */
  venueLabel: string | null;
  /** 이번 지정이 출처 행을 새로 만들었는가. */
  createdVenue: boolean;
  /** 강등 사유(근거 URL 확인 실패가 상한에 닿음 · 쓸 수 없는 새 약칭 · 목록의 출처가 사라짐 · 게재 연도가 이름 · 저장소·색인·SNS는 출처가 아님) — 없으면 null. */
  demoted: string | null;
  /** 답을 미룬 까닭(근거 URL이 아직 안 열림 · 시도 n/상한) — venueRetry 착지만. */
  retry?: string;
  /** 실린 해 물음에서 출처·비고는 그대로 두고 해만 채웠다(진행 로그 "실린 해만"). */
  yearOnly?: boolean;
};

const OUTCOME = { assigned: "venueAssigned", unpublished: "venueUnpublished", unsure: "venueUnsure" } as const satisfies
  Record<VenueCheck["verdict"], VerifyOutcome["outcome"]>;

/** 게재 연도가 논문 연도(publicationDate — 대개 arXiv 게시)보다 이만큼 이상 이르면 못 정함 — 같은 제목의 옛 글·다른 판을 본 것일 수 있다.
 *  1년은 흔하다(학회 회차가 해를 넘기거나 게재 뒤 arXiv에 올린다). */
export const VENUE_YEAR_EARLY_GAP = 2;

/** 출처가 아닌 곳을 고른 지정의 사유(답은 unpublished). */
export const nonVenueReason = (name: string): string => `"${name}"는 출처가 아니다(저장소·색인·SNS)`;

/** 상한에 닿은 출처가 없는 논문의 답(답을 못 읽음 — 90일 뒤 다시 본다). */
export const VENUE_UNREAD_REASON = "답을 읽지 못함";
/** 근거 URL 확인 실패가 상한에 닿았을 때의 사유. */
export const venueUrlFailReason = (url: string): string => `근거 URL 확인 실패: ${url}`;
/** 실린 해 물음에서 해 없는 지정의 사유(답은 못 정함 — 같은 출처를 다시 묻지 않는다). */
export const VENUE_YEAR_UNKNOWN_REASON = "실린 해를 확인하지 못했다";
/** 실린 해 물음에서 LLM이 출처 없음을 답했거나 출처가 아닌 곳을 골랐을 때의 사유 머리(답은 못 정함 — 이 갈래는 출처 없음을 남기지 않는다). */
export const venueContradictionReason = (shortName: string): string => `알려진 출처 ${shortName}${gwa(shortName)} 어긋남(실린 기록을 찾지 못함)`;

/** 트랜잭션을 되돌리며 빠져나오는 표지(applyVenue 거부 — 새 출처 행까지 되돌린다). */
class GuardLost extends Error {}

function failed(target: VenueTarget, failReason: string): VenueApplyResult {
  return { outcome: "failed", slug: target.paperId, cards: 0, failReason, venueLabel: null, createdVenue: false, demoted: null };
}

/** 아직 그 물음의 대상인가(시도 쓰기의 가드) — 미연결·출처 없음: 출처가 아직 없다 · 실린 해 물음: 같은 출처이고 해가 아직 없다. */
function stillAsked(target: VenueTarget): SQL {
  return target.linked
    ? and(eq(papers.id, target.paperId), eq(papers.venueId, target.linked.venueId), isNull(papers.venueYear))!
    : and(eq(papers.id, target.paperId), isNull(papers.venueId))!;
}

/**
 * 판정 못 한 시도 + 1(아직 그 물음의 대상인 논문만 — stillAsked · 단일 문장 UPDATE … RETURNING). 상한에 닿았고 limitAnswer가 있으면 그 답을
 * 남기고 시도를 0으로(확인 시각 = now). 반환: 남긴 시도 수(논문이 없거나 대상이 아니게 됐으면 null) · 답을 남겼는가.
 */
async function bumpAttempt(
  db: Db, target: VenueTarget, limitAnswer: Omit<VenueCheck, "venueText"> | null, now: Date,
): Promise<{ attempts: number; answered: boolean } | null> {
  const [r] = await db.update(papers)
    .set({ venueVerifyAttempts: sql`${papers.venueVerifyAttempts} + 1` })
    .where(stillAsked(target))
    .returning({ attempts: papers.venueVerifyAttempts, venue: papers.venue });
  if (!r) return null;
  if (limitAnswer == null || r.attempts < VENUE_LLM_MAX_ATTEMPTS) return { attempts: r.attempts, answered: false };
  await db.update(papers)
    .set({ venueCheckedAt: now, venueVerifyAttempts: 0, venueCheck: { ...limitAnswer, venueText: venueTextOf(r.venue) } })
    .where(eq(papers.id, target.paperId));
  return { attempts: r.attempts, answered: true };
}

export async function noteVenueAttempt(
  db: Db, target: VenueTarget, cause: "unparsed" | "failed", now: Date = new Date(),
): Promise<void> {
  if (!countsAsAttempt(cause)) return; // 호출 실패는 시도를 태우지 않는다(머리 주석 · 규칙 한 벌 — verify/attempt.ts)
  // 상한의 답: 출처가 없는 논문은 못 정함(90일 재확인 고리) · 실린 해 물음은 못 정함 + 물은 출처(사람 대기 — 같은 출처를 다시 묻지 않는다) ·
  // 미연결 후보는 답 없이 시도 3회 그대로(사람 대기 — "LLM이 판정하지 못했다(시도 3회)").
  const limitAnswer = target.section === "unpublished" ? { verdict: "unsure" as const, reason: VENUE_UNREAD_REASON }
    : target.linked ? { verdict: "unsure" as const, reason: VENUE_UNREAD_REASON, yearFor: target.linked.venueId }
    : null;
  await bumpAttempt(db, target, limitAnswer, now);
}

/** 새 약칭·정식 이름이 기존 출처의 약칭·정식 이름과 대소문자 무시로 같은 출처(slug 순 첫째) — 있으면 그리로 접는다. */
async function sameNamedVenue(db: Db, names: readonly string[]): Promise<{ id: string; shortName: string } | null> {
  const lowered = [...new Set(names.map((n) => n.trim().toLowerCase()).filter((n) => n !== ""))];
  if (lowered.length === 0) return null;
  const [hit] = await db.select({ id: venues.id, shortName: venues.shortName }).from(venues)
    .where(or(...lowered.flatMap((n) => [sql`lower(${venues.shortName}) = ${n}`, sql`lower(${venues.fullName}) = ${n}`])))
    .orderBy(asc(venues.slug)).limit(1);
  return hit ?? null;
}

export async function applyVenueVerdict(
  db: Db, target: VenueTarget, verdict: VenueVerdict, deps: VenueApplyDeps, now: Date = new Date(),
): Promise<VenueApplyResult> {
  if (target.linked) return applyYearVerdict(db, target, target.linked, verdict, deps, now);
  // ① 근거 URL 실측(트랜잭션 밖).
  const urlDead = verdict.verdict === "assigned" && !(await deps.httpCheck(verdict.url));

  try {
    return await db.transaction(async (tx): Promise<VenueApplyResult> => {
      const [p] = await tx.select({ venueId: papers.venueId, venueCheck: papers.venueCheck, venue: papers.venue, pub: papers.publicationDate })
        .from(papers).where(eq(papers.id, target.paperId));
      if (!p) return failed(target, "논문이 사라졌다");
      if (p.venueId != null) return failed(target, "그 사이 출처가 생겼다(사람·학회 수확 우선)");
      if (p.venueCheck?.overruled === true) return failed(target, "사람이 LLM 지정을 되돌린 논문이다(사람 대기)");

      // ③ 지정의 판독(읽기만) — 출처가 아닌 곳(저장소·색인·SNS — 게재처 없음으로)·목록의 출처가 사라짐·게재 연도가 논문보다 이름(못 정함으로).
      let demoted: string | null = null;
      let nonVenue: string | null = null;
      let existing: { id: string; shortName: string } | null = null;
      if (verdict.verdict === "assigned") {
        if (verdict.venue.kind === "existing") {
          const [v] = await tx.select({ id: venues.id, slug: venues.slug, shortName: venues.shortName, fullName: venues.fullName })
            .from(venues).where(eq(venues.slug, verdict.venue.id));
          if (!v) demoted = "목록의 출처가 사라졌다";
          else if ([v.slug, v.shortName, v.fullName].some(isNonVenueSource)) nonVenue = v.shortName;
          else existing = { id: v.id, shortName: v.shortName };
        } else if ([verdict.venue.shortName, verdict.venue.name, venueSlug(verdict.venue.shortName)].some(isNonVenueSource)) {
          nonVenue = verdict.venue.shortName;
        }
        const paperYear = yearOf(p.pub);
        if (demoted == null && nonVenue == null && verdict.year != null && paperYear != null
          && paperYear - verdict.year >= VENUE_YEAR_EARLY_GAP) {
          demoted = `게재 연도 ${verdict.year}가 논문 연도 ${paperYear}보다 이르다`;
        }
      }

      // ④ 근거 URL 확인 실패 — 재시도(상한이면 못 정함 답). 위에서 이미 답이 갈린 지정(출처가 아닌 곳·강등)은 URL을 기다리지 않는다.
      if (urlDead && verdict.verdict === "assigned" && demoted == null && nonVenue == null) {
        const reason = venueUrlFailReason(verdict.url);
        const b = await bumpAttempt(tx as Db, target, { verdict: "unsure", reason, url: verdict.url }, now);
        if (b?.answered) {
          return { outcome: "venueUnsure", slug: target.paperId, cards: 1, venueLabel: null, createdVenue: false, demoted: reason };
        }
        return {
          outcome: "venueRetry", slug: target.paperId, cards: 0, retryLater: true,
          venueLabel: null, createdVenue: false, demoted: null,
          retry: `${reason}(시도 ${b?.attempts ?? "?"}/${VENUE_LLM_MAX_ATTEMPTS}) — 다음 회차에 다시`,
        };
      }

      let venueLabel: string | null = null;
      let createdVenue = false;
      if (verdict.verdict === "assigned" && demoted == null && nonVenue == null) {
        let venueId: string | null = null;
        let shortName = "";
        if (existing) {
          venueId = existing.id; shortName = existing.shortName;
        } else if (verdict.venue.kind === "new") {
          const same = await sameNamedVenue(tx as Db, [verdict.venue.shortName, verdict.venue.name]);
          const slug = venueSlug(verdict.venue.shortName);
          if (same) {
            venueId = same.id; shortName = same.shortName; // 이름이 같은 기존 출처로 접는다(이름이 같으니 출처가 아닌 곳이 아니다 — 위에서 걸렀다)
          } else if (!slug || slug === NONE_SLUG) {
            demoted = "새 출처 약칭을 쓸 수 없다";
          } else {
            const [slugRow] = await tx.select({ id: venues.id, shortName: venues.shortName }).from(venues).where(eq(venues.slug, slug));
            venueId = await upsertVenue(
              tx as Db,
              { slug, shortName: verdict.venue.shortName, fullName: verdict.venue.name, kind: verdict.venue.venueKind },
              { patchExisting: false },
            );
            createdVenue = slugRow == null;
            shortName = slugRow?.shortName ?? verdict.venue.shortName; // 겹치면 기존 행으로 접힌다 — 표시도 기존 약칭
          }
        }
        if (venueId != null) {
          const ok = await applyVenue(tx as Db, target.paperId, { venueId, source: "llm", year: verdict.year, note: verdict.note });
          if (!ok) throw new GuardLost();
          venueLabel = [shortName, verdict.year, verdict.note].filter((x) => x != null && x !== "").join(" ");
        }
      }

      // 출처가 아닌 곳에만 있다 = 게재처 없음(unpublished) · 강등 = 못 정함(unsure). 둘 다 사유 앞에 까닭을 붙인다.
      if (nonVenue != null) demoted = nonVenueReason(nonVenue);
      const final: VenueCheck["verdict"] = verdict.verdict !== "assigned" ? verdict.verdict
        : nonVenue != null ? "unpublished" : demoted != null ? "unsure" : "assigned";
      const check: VenueCheck = {
        verdict: final,
        reason: demoted != null ? `${demoted} — ${verdict.reason}` : verdict.reason,
        ...(verdict.url != null ? { url: verdict.url } : {}),
        ...(createdVenue ? { createdVenue: true } : {}),
        venueText: venueTextOf(p.venue),
        // 연속 "출처 없음" 횟수 — 직전 기록도 unpublished면 +1(옛 기록은 1로 읽는다), 아니면 1. 다른 답은 싣지 않는다(끊긴다).
        ...(final === "unpublished" ? { unpublishedStreak: venueUnpublishedStreak(p.venueCheck) + 1 } : {}),
      };
      await tx.update(papers)
        .set({ venueCheckedAt: now, venueCheck: check, venueVerifyAttempts: 0 })
        .where(eq(papers.id, target.paperId));
      return {
        outcome: OUTCOME[final], slug: target.paperId, cards: 1, // 논문 1편(진행 로그 "카드 1장" — 대상 단위)
        venueLabel, createdVenue, demoted,
      };
    });
  } catch (e) {
    if (e instanceof GuardLost) return failed(target, "더 강한 원천이 출처를 쥐고 있다(사람·학회 수확 우선)");
    throw e;
  }
}

/** 실린 해 물음의 인입(머리 주석 "실린 해 물음") — applyVenueVerdict와 같은 순서(① 실측 → ② 가드 → ③ 판독 → ④ 재시도 → ⑤ 적용 → ⑥ 기록). */
async function applyYearVerdict(
  db: Db, target: VenueTarget, linked: NonNullable<VenueTarget["linked"]>, verdict: VenueVerdict, deps: VenueApplyDeps, now: Date,
): Promise<VenueApplyResult> {
  // ① 근거 URL 실측(트랜잭션 밖).
  const urlDead = verdict.verdict === "assigned" && !(await deps.httpCheck(verdict.url));
  try {
    return await db.transaction(async (tx): Promise<VenueApplyResult> => {
      const [p] = await tx.select({
        venueId: papers.venueId, venueYear: papers.venueYear, venueSource: papers.venueSource, venueNote: papers.venueNote,
        venueCheck: papers.venueCheck, venue: papers.venue, pub: papers.publicationDate,
      }).from(papers).where(eq(papers.id, target.paperId));
      if (!p) return failed(target, "논문이 사라졌다");
      if (p.venueId !== linked.venueId || !isYearlessVenueTarget(p.venueId, p.venueYear, p.venueSource)) {
        return failed(target, "그 사이 출처나 실린 해가 바뀌었다(사람·학회 수확·S2 우선)");
      }
      if (p.venueCheck?.overruled === true) return failed(target, "사람이 LLM 지정을 되돌린 논문이다(사람 대기)");

      // ③ 판독 — 이 갈래는 출처 없음을 남기지 않는다: 출처가 아닌 곳·출처 없음 답은 "알려진 출처와 어긋남", 해 없는 지정은 "해를 확인하지 못했다".
      let demoted: string | null = null;
      let existing: { id: string; shortName: string } | null = null;
      if (verdict.verdict === "unpublished") {
        demoted = venueContradictionReason(linked.shortName);
      } else if (verdict.verdict === "assigned") {
        if (verdict.venue.kind === "existing") {
          const [v] = await tx.select({ id: venues.id, slug: venues.slug, shortName: venues.shortName, fullName: venues.fullName })
            .from(venues).where(eq(venues.slug, verdict.venue.id));
          if (!v) demoted = "목록의 출처가 사라졌다";
          else if ([v.slug, v.shortName, v.fullName].some(isNonVenueSource)) demoted = `${venueContradictionReason(linked.shortName)} · ${nonVenueReason(v.shortName)}`;
          else existing = { id: v.id, shortName: v.shortName };
        } else if ([verdict.venue.shortName, verdict.venue.name, venueSlug(verdict.venue.shortName)].some(isNonVenueSource)) {
          demoted = `${venueContradictionReason(linked.shortName)} · ${nonVenueReason(verdict.venue.shortName)}`;
        }
        if (demoted == null && verdict.year == null) demoted = VENUE_YEAR_UNKNOWN_REASON;
        const paperYear = yearOf(p.pub);
        if (demoted == null && verdict.year != null && paperYear != null && paperYear - verdict.year >= VENUE_YEAR_EARLY_GAP) {
          demoted = `게재 연도 ${verdict.year}가 논문 연도 ${paperYear}보다 이르다`;
        }
      }

      // ④ 근거 URL 확인 실패 — 재시도(상한이면 못 정함 + 물은 출처). 이미 답이 갈린 지정(강등)은 URL을 기다리지 않는다.
      if (urlDead && verdict.verdict === "assigned" && demoted == null) {
        const reason = venueUrlFailReason(verdict.url);
        const b = await bumpAttempt(tx as Db, target, { verdict: "unsure", reason, url: verdict.url, yearFor: linked.venueId }, now);
        if (b?.answered) {
          return { outcome: "venueUnsure", slug: target.paperId, cards: 1, venueLabel: null, createdVenue: false, demoted: reason };
        }
        return {
          outcome: "venueRetry", slug: target.paperId, cards: 0, retryLater: true,
          venueLabel: null, createdVenue: false, demoted: null,
          retry: `${reason}(시도 ${b?.attempts ?? "?"}/${VENUE_LLM_MAX_ATTEMPTS}) — 다음 회차에 다시`,
        };
      }

      // ⑤ 적용 — 같은 출처면 해(+ 확인된 비고)만, 다른 출처면 바로잡는다(새 출처는 같은 이름 접기 → upsertVenue patchExisting false).
      let venueLabel: string | null = null;
      let createdVenue = false;
      let yearOnly = false;
      if (verdict.verdict === "assigned" && demoted == null) {
        let venueId: string | null = existing?.id ?? null;
        let shortName = existing?.shortName ?? "";
        if (!existing && verdict.venue.kind === "new") {
          const same = await sameNamedVenue(tx as Db, [verdict.venue.shortName, verdict.venue.name]);
          const slug = venueSlug(verdict.venue.shortName);
          if (same) {
            venueId = same.id; shortName = same.shortName;
          } else if (!slug || slug === NONE_SLUG) {
            demoted = "새 출처 약칭을 쓸 수 없다";
          } else {
            const [slugRow] = await tx.select({ id: venues.id, shortName: venues.shortName }).from(venues).where(eq(venues.slug, slug));
            venueId = await upsertVenue(
              tx as Db,
              { slug, shortName: verdict.venue.shortName, fullName: verdict.venue.name, kind: verdict.venue.venueKind },
              { patchExisting: false },
            );
            createdVenue = slugRow == null;
            shortName = slugRow?.shortName ?? verdict.venue.shortName;
          }
        }
        if (venueId != null) {
          const note = venueId === p.venueId ? (verdict.note ?? p.venueNote) : verdict.note; // 같은 출처 — 물음은 해다, 비고는 확인된 것만 바꾼다
          const ok = await applyVenue(tx as Db, target.paperId, { venueId, source: "llm", year: verdict.year, note });
          if (!ok) throw new GuardLost();
          yearOnly = isYearOnlyFill(
            { venueId: p.venueId, venueYear: p.venueYear, venueNote: p.venueNote },
            { venueId, venueYear: verdict.year, venueNote: note },
          );
          venueLabel = [shortName, verdict.year, note].filter((x) => x != null && x !== "").join(" ");
        }
      }

      // ⑥ 기록 — 답은 assigned 또는 unsure(출처 없음은 남기지 않는다) · yearFor · 지정이면 prior(+ yearOnly).
      const final: "assigned" | "unsure" = verdict.verdict === "assigned" && demoted == null ? "assigned" : "unsure";
      const check: VenueCheck = {
        verdict: final,
        reason: demoted != null ? `${demoted} — ${verdict.reason}` : verdict.reason,
        ...(verdict.url != null ? { url: verdict.url } : {}),
        ...(createdVenue ? { createdVenue: true } : {}),
        venueText: venueTextOf(p.venue),
        yearFor: linked.venueId,
        ...(final === "assigned" ? { prior: { source: p.venueSource, note: p.venueNote }, ...(yearOnly ? { yearOnly: true } : {}) } : {}),
      };
      await tx.update(papers)
        .set({ venueCheckedAt: now, venueCheck: check, venueVerifyAttempts: 0 })
        .where(eq(papers.id, target.paperId));
      return {
        outcome: OUTCOME[final], slug: target.paperId, cards: 1,
        venueLabel, createdVenue, demoted, ...(yearOnly ? { yearOnly: true } : {}),
      };
    });
  } catch (e) {
    if (e instanceof GuardLost) return failed(target, "더 강한 원천이 출처를 쥐고 있다(사람·학회 수확 우선)");
    throw e;
  }
}
