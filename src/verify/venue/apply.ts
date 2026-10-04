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
 */
import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import { papers, venues, type VenueCheck } from "@/db/schema";
import type { Db } from "@/db/client";
import type { VerifyOutcome } from "@/verify/verifier";
import { countsAsAttempt } from "@/verify/attempt";
import { applyVenue, upsertVenue, venueSlug } from "@/ingest/venues";
import { NONE_SLUG } from "@/insights/venue-constants";
import { VENUE_LLM_MAX_ATTEMPTS, venueTextOf, venueUnpublishedStreak } from "@/ops/venue-awaiting";
import { yearOf } from "@/lib/year";
import type { VenueTarget } from "./select";
import { isNonVenueSource, type VenueVerdict } from "./parse";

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

/** 트랜잭션을 되돌리며 빠져나오는 표지(applyVenue 거부 — 새 출처 행까지 되돌린다). */
class GuardLost extends Error {}

function failed(target: VenueTarget, failReason: string): VenueApplyResult {
  return { outcome: "failed", slug: target.paperId, cards: 0, failReason, venueLabel: null, createdVenue: false, demoted: null };
}

/**
 * 판정 못 한 시도 + 1(아직 출처가 없는 논문만 — 단일 문장 UPDATE … RETURNING). 상한에 닿았고 limitAnswer가 있으면 그 답을 남기고 시도를
 * 0으로(확인 시각 = now). 반환: 남긴 시도 수(논문이 없거나 출처가 생겼으면 null) · 답을 남겼는가.
 */
async function bumpAttempt(
  db: Db, paperId: string, limitAnswer: Omit<VenueCheck, "venueText"> | null, now: Date,
): Promise<{ attempts: number; answered: boolean } | null> {
  const [r] = await db.update(papers)
    .set({ venueVerifyAttempts: sql`${papers.venueVerifyAttempts} + 1` })
    .where(and(eq(papers.id, paperId), isNull(papers.venueId)))
    .returning({ attempts: papers.venueVerifyAttempts, venue: papers.venue });
  if (!r) return null;
  if (limitAnswer == null || r.attempts < VENUE_LLM_MAX_ATTEMPTS) return { attempts: r.attempts, answered: false };
  await db.update(papers)
    .set({ venueCheckedAt: now, venueVerifyAttempts: 0, venueCheck: { ...limitAnswer, venueText: venueTextOf(r.venue) } })
    .where(eq(papers.id, paperId));
  return { attempts: r.attempts, answered: true };
}

export async function noteVenueAttempt(
  db: Db, target: VenueTarget, cause: "unparsed" | "failed", now: Date = new Date(),
): Promise<void> {
  if (!countsAsAttempt(cause)) return; // 호출 실패는 시도를 태우지 않는다(머리 주석 · 규칙 한 벌 — verify/attempt.ts)
  const limitAnswer = target.section === "unpublished" ? { verdict: "unsure" as const, reason: VENUE_UNREAD_REASON } : null;
  await bumpAttempt(db, target.paperId, limitAnswer, now);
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
        const b = await bumpAttempt(tx as Db, target.paperId, { verdict: "unsure", reason, url: verdict.url }, now);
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
