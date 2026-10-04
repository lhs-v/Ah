/**
 * 출처 검증 인입(2026-10-04 인박스 스펙 §7 verify.venue 열) — 논문 한 편의 답을 **한 트랜잭션**으로(verifier.ts apply 계약).
 *
 *   ① assigned면 근거 URL을 먼저 실측한다(deps.httpCheck — 벤치마크 검증기 measureLinks와 같은 주입 · 던지지 않는 계약). 네트워크는
 *      트랜잭션 밖에서 끝낸다(행 잠금을 쥔 채 기다리지 않는다). 열리지 않으면 unsure로 강등하고 사유 앞에 그 사실을 적는다.
 *   ② 트랜잭션: 논문 재독 → 가드(사라짐 · 그 사이 출처가 생김(사람·학회 수확·S2 — venue_id not null) · 사람이 LLM 지정을 뒤집음
 *      (overruled)) 중 하나면 아무것도 쓰지 않고 던지지 않는 failed(사람 우선 — 러너는 noteAttempt를 부르지 않는다).
 *   ③ assigned: 기존 출처(목록 id = slug) 또는 새 출처(upsertVenue — 약칭이 기존 출처와 겹치면 기존 행으로 접힌다 · 빈 slug·미게재 예약 키·
 *      arXiv류 약칭은 unsure로 강등) → applyVenue(원천 llm — 우선순위 seed < s2 < llm < conferences < user, 실제 변화면 venue_change
 *      소식). applyVenue가 거부하면(더 강한 원천) 트랜잭션째 되돌리고 failed(새로 만든 출처 행도 남지 않는다).
 *   ④ 모든 답은 papers.venue_checked_at = now · venue_check = { verdict, reason, url?, createdVenue? } · venue_verify_attempts = 0
 *      (답이 났다 — 시도 칸은 "답 없이 끝난 연속 시도"다)에 남긴다.
 * 반환 outcome = 실제로 남긴 답(venueAssigned·venueUnpublished·venueUnsure → vVenueAssigned·vVenueUnpublished·vVenueUnsure).
 * noteVenueAttempt = 러너의 noteAttempt 훅(파싱 실패·종 단위 예외) — 아직 출처가 없는 그 논문의 venue_verify_attempts + 1(단일 문장).
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { papers, venues, type VenueCheck } from "@/db/schema";
import type { Db } from "@/db/client";
import type { VerifyOutcome } from "@/verify/verifier";
import { applyVenue, upsertVenue, venueSlug } from "@/ingest/venues";
import { NONE_SLUG } from "@/insights/venue-constants";
import type { VenueTarget } from "./select";
import type { VenueVerdict } from "./parse";

export type VenueApplyDeps = {
  /** URL 생사 실측 — true = 2xx/3xx. 던지지 않는 계약(src/verify/http-check.ts). */
  httpCheck: (url: string) => Promise<boolean>;
};

export type VenueApplyResult = VerifyOutcome & {
  /** 붙인 출처 표시(약칭 + 연도 + 비고) — assigned 착지만. */
  venueLabel: string | null;
  /** 이번 지정이 출처 행을 새로 만들었는가. */
  createdVenue: boolean;
  /** 강등 사유(근거 URL 실측 실패 · 쓸 수 없는 새 약칭) — 없으면 null. */
  demoted: string | null;
};

const OUTCOME = { assigned: "venueAssigned", unpublished: "venueUnpublished", unsure: "venueUnsure" } as const satisfies
  Record<VenueCheck["verdict"], VerifyOutcome["outcome"]>;

/** 트랜잭션을 되돌리며 빠져나오는 표지(applyVenue 거부 — 새 출처 행까지 되돌린다). */
class GuardLost extends Error {}

function failed(target: VenueTarget, failReason: string): VenueApplyResult {
  return { outcome: "failed", slug: target.paperId, cards: 0, failReason, venueLabel: null, createdVenue: false, demoted: null };
}

export async function noteVenueAttempt(db: Db, target: VenueTarget): Promise<void> {
  await db.update(papers)
    .set({ venueVerifyAttempts: sql`${papers.venueVerifyAttempts} + 1` })
    .where(and(eq(papers.id, target.paperId), isNull(papers.venueId)));
}

export async function applyVenueVerdict(
  db: Db, target: VenueTarget, verdict: VenueVerdict, deps: VenueApplyDeps, now: Date = new Date(),
): Promise<VenueApplyResult> {
  // ① 근거 URL 실측(트랜잭션 밖).
  let demoted: string | null = null;
  if (verdict.verdict === "assigned" && !(await deps.httpCheck(verdict.url))) demoted = "근거 URL이 열리지 않음";

  try {
    return await db.transaction(async (tx): Promise<VenueApplyResult> => {
      const [p] = await tx.select({ venueId: papers.venueId, venueCheck: papers.venueCheck }).from(papers).where(eq(papers.id, target.paperId));
      if (!p) return failed(target, "논문이 사라졌다");
      if (p.venueId != null) return failed(target, "그 사이 출처가 생겼다(사람·학회 수확 우선)");
      if (p.venueCheck?.overruled === true) return failed(target, "사람이 LLM 지정을 되돌린 논문이다(사람 대기)");

      let venueLabel: string | null = null;
      let createdVenue = false;
      if (verdict.verdict === "assigned" && demoted == null) {
        let venueId: string | null = null;
        let shortName = "";
        if (verdict.venue.kind === "existing") {
          const [v] = await tx.select({ id: venues.id, shortName: venues.shortName }).from(venues).where(eq(venues.slug, verdict.venue.id));
          if (v) { venueId = v.id; shortName = v.shortName; } else demoted = "목록의 출처가 사라졌다";
        } else {
          const slug = venueSlug(verdict.venue.shortName);
          if (!slug || slug === NONE_SLUG || slug.startsWith("arxiv")) {
            demoted = "새 출처 약칭을 쓸 수 없다";
          } else {
            const [existing] = await tx.select({ id: venues.id, shortName: venues.shortName }).from(venues).where(eq(venues.slug, slug));
            venueId = await upsertVenue(tx as Db, { slug, shortName: verdict.venue.shortName, fullName: verdict.venue.name, kind: verdict.venue.venueKind });
            createdVenue = existing == null;
            shortName = existing?.shortName ?? verdict.venue.shortName; // 겹치면 기존 행으로 접힌다 — 표시도 기존 약칭
          }
        }
        if (venueId != null) {
          const ok = await applyVenue(tx as Db, target.paperId, { venueId, source: "llm", year: verdict.year, note: verdict.note });
          if (!ok) throw new GuardLost();
          venueLabel = [shortName, verdict.year, verdict.note].filter((x) => x != null && x !== "").join(" ");
        }
      }

      const final: VenueCheck["verdict"] = verdict.verdict === "assigned" && demoted != null ? "unsure" : verdict.verdict;
      const check: VenueCheck = {
        verdict: final,
        reason: demoted != null ? `${demoted} — ${verdict.reason}` : verdict.reason,
        ...(verdict.url != null ? { url: verdict.url } : {}),
        ...(createdVenue ? { createdVenue: true } : {}),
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
