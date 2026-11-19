/**
 * 출처 검증기 — 선별(2026-10-04 인박스 스펙 §7 verify.venue 열). `Verifier.select` 구현체 — **순수 읽기·결정론**.
 * auto 2버킷은 항상 [](어휘 일치·거절 명부가 없다). verify 버킷 = 기계 차례인 논문(src/ops/venue-confirm.ts loadVenueGap().llmTurn —
 * 술어는 src/ops/venue-awaiting.ts venueLlmTurn 한 벌): ① 출처 미연결 후보 중 아직 안 본 논문 ② 출처가 없는 논문의 첫 확인(전부 한 번)
 * ③ 출처는 있는데 실린 해가 없는 논문 중 그 출처에 대해 아직 답이 없는 논문(2026-11-19) ④ 출처가 없는 논문의 재확인 —
 * VENUE_RECHECK_DAYS일마다(발표 VENUE_RECHECK_MAX_AGE_YEARS년 이내 논문만, "출처 없음"이 VENUE_RECHECK_STOP_STREAK회
 * 연속이면 중단) — 이 순서, 각 갈래 안은 안 본 것 → 오래전에 본 것 → 수집 순 → id. 사람이 LLM 지정을 뒤집은 논문
 * (overruled)·답 없이 3회 끝난 논문은 빠진다. 논문 1편 = 호출 1 = 예산 1(limit은 논문 수).
 * 잡이 꺼져 있는지는 여기서 보지 않는다 — 데몬이 꺼진 잡을 돌리지 않고, 사람 대기 술어가 꺼짐을 따로 반영한다(인용 select와 같은 규율).
 * 대상은 진행 로그 재료(갈래·제목·원문 출처·재확인 여부)를 함께 싣는다(targetNote는 db를 받지 않는다).
 */
import type { Db } from "@/db/client";
import type { VerifierSelection } from "@/verify/verifier";
import { loadVenueGap } from "@/ops/venue-confirm";
import type { VenueGapSection } from "@/ops/venue-awaiting";

export type VenueTarget = {
  paperId: string;
  section: VenueGapSection;
  title: string | null;
  /** 원문 출처 문자열(papers.venue — S2 등이 준 표기, 없으면 빈 문자열). */
  venueText: string;
  /** 전에 LLM이 본 적이 있는가(출처가 없는 논문의 재확인 — VENUE_RECHECK_DAYS일마다). */
  recheck: boolean;
  /** 실린 해 물음(yearless)이면 이어진 출처(물은 그 출처 — 인입 가드·venue_check.yearFor) · 그 밖 갈래는 없음. */
  linked?: { venueId: string; slug: string; shortName: string };
};

export async function selectVenueTargets(db: Db, limit: number, now: Date = new Date()): Promise<VerifierSelection<VenueTarget>> {
  const gap = await loadVenueGap(db, now);
  const verify = gap.llmTurn.slice(0, Math.max(0, limit)).map(({ section, row }): VenueTarget => ({
    paperId: row.id,
    section,
    title: row.title,
    venueText: (row.venue ?? "").trim(),
    recheck: row.venueCheckedAt != null,
    ...(section === "yearless" && row.linked
      ? { linked: { venueId: row.linked.venueId, slug: row.linked.slug, shortName: row.linked.shortName } }
      : {}),
  }));
  return { autoApprove: [], autoReject: [], verify };
}
