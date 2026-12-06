/**
 * 출처 검증기 조립(팩토리 — 2026-10-04 인박스 스펙 §7 verify.venue). 벤치마크 factory.ts 관례: buildPrompt가 프롬프트에 실은 기존
 * 출처 id(slug) 목록을 클로저로 기억해 parse가 화이트리스트로 쓰고(어휘 드리프트 방지), 외부 의존(httpCheck — 근거 URL 실측)도
 * 여기서 닫는다. 도구 = 웹 검색(게재처는 서재 밖의 사실이다 — 호출 종류 venue-place·venue-year의 도구 선언이 가진다). 계약 적합 핀은 verifier.ts VERIFIER_FACTORIES 등록.
 * resultLogParts: 붙인 출처(약칭 연도 비고) · "실린 해만"(실린 해 물음에서 해만 채움) · "새 출처" · 강등 사유 · 답을 미룬 까닭(근거 URL 재시도) — 있을 때만.
 */
import type { Db } from "@/db/client";
import type { VerifierSelection } from "@/verify/verifier";
import { selectVenueTargets, type VenueTarget } from "./select";
import { buildVenuePrompt } from "./prompt";
import { parseVenueVerdict, type VenueVerdict } from "./parse";
import { applyVenueVerdict, noteVenueAttempt, type VenueApplyDeps, type VenueApplyResult } from "./apply";
import type { CallKindId } from "@/jobs/call-kind-ids";

export type VenueVerifier = {
  name: string;
  kindOf(target: VenueTarget): CallKindId;
  select(db: Db, limit: number): Promise<VerifierSelection<VenueTarget>>;
  buildPrompt(db: Db, target: VenueTarget): Promise<string>;
  parse(raw: string): VenueVerdict | null;
  apply(db: Db, target: VenueTarget, verdict: VenueVerdict): Promise<VenueApplyResult>;
  applyAutoApprove(db: Db, target: VenueTarget): Promise<VenueApplyResult>;
  applyAutoReject(db: Db, target: VenueTarget): Promise<VenueApplyResult>;
  targetLabel(target: VenueTarget): string;
  cardCount(target: VenueTarget): number;
  resultLogParts(result: VenueApplyResult): string[];
  targetNote(target: VenueTarget): string;
  noteAttempt(db: Db, target: VenueTarget, cause: "unparsed" | "failed"): Promise<void>;
};

const short = (t: string, n = 40) => (t.length > n ? `${t.slice(0, n)}…` : t);

export function createVenueVerifier(deps: VenueApplyDeps): VenueVerifier {
  let venueIds: string[] | null = null;
  return {
    name: "venue",
    // 실린 해만 묻는 논문(출처는 이미 이어졌다)은 따로 — 모델·폴백은 종류마다 정한다. 도구(게재처 확인은 웹의 사실 — 둘 다 웹 검색)는 종류 선언이 가진다(call-kinds.ts).
    kindOf: (target) => (target.section === "yearless" ? "venue-year" : "venue-place"),
    select: (db, limit) => selectVenueTargets(db, limit),
    async buildPrompt(db, target) {
      const built = await buildVenuePrompt(db, target);
      venueIds = built.venueIds;
      return built.prompt;
    },
    parse(raw) {
      if (venueIds == null) return null; // buildPrompt 선행 계약 밖의 호출 — 화이트리스트가 없으니 빈손
      return parseVenueVerdict(raw, { venueIds });
    },
    apply: (db, target, verdict) => applyVenueVerdict(db, target, verdict, deps),
    // auto 2버킷은 select가 항상 []이라 호출되지 않는다 — 오배선은 던져서 failedV로 표면화(인용·기관 동형).
    applyAutoApprove: async (_db, target) => { throw new Error(`출처 검증기에 auto 버킷 없음: ${target.paperId}`); },
    applyAutoReject: async (_db, target) => { throw new Error(`출처 검증기에 auto 버킷 없음: ${target.paperId}`); },
    targetLabel: (t) => t.paperId,
    cardCount: () => 1,
    targetNote: (t) => {
      const title = `"${short(t.title ?? "(제목 없음)")}"`;
      if (t.section === "unlinked") return `출처 미연결 후보 ${title} · 원문 "${short(t.venueText)}"`;
      if (t.section === "yearless") return `실린 해 없는 논문 ${title} · 출처 ${t.linked?.shortName ?? "?"}`;
      return `출처가 없는 논문 ${title} · ${t.recheck ? "재확인" : "첫 확인"}`;
    },
    noteAttempt: (db, target, cause) => noteVenueAttempt(db, target, cause),
    resultLogParts(r) {
      const parts: string[] = [];
      if (r.venueLabel) parts.push(r.venueLabel);
      if (r.yearOnly) parts.push("실린 해만");
      if (r.createdVenue) parts.push("새 출처");
      if (r.demoted) parts.push(`강등: ${r.demoted}`);
      if (r.retry) parts.push(r.retry);
      return parts;
    },
  };
}
