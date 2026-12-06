/**
 * 기관 검증기 조립(팩토리 — 기관 스펙 §5.1). author/factory.ts 관례: ctx(mode·promote면 묶음 raw)를 클로저로 닫아 계약 시그니처
 * parse(raw)로 어댑트하고, 외부 의존(httpCheck)은 여기서 닫는다. 계약 적합 핀은 verifier.ts VERIFIER_FACTORIES 등록(대입 — 메서드
 * 이변성). 저자 **뒤**(셋째)에 꽂힌다 — 목록 순서 = 예산 우선(§5.1: benchmark → author → institution).
 * resultLogParts(D18 — 스펙 §5.5 문언 보강): promote는 스펙 3칸 `기존 n·신규 n·기관 아님 n`을 **항상** 찍고, 확장 관측 `강등·재질문·누락·폐기·흡수 해소·같은 이름`은
 * 각각 >0일 때만 잇는다(벤치마크 droppedLinks·저자 관례 — 깨끗한 회차의 로그 바이트를 바꾸지 않는다). profile은 `<mode>` + links/죽은 링크/잠김/changes >0만.
 */
import type { Db } from "@/db/client";
import type { VerifierDeps, VerifierSelection } from "@/verify/verifier";
import { selectInstitutionTargets, type InstitutionTarget } from "./select";
import { buildInstitutionPrompt } from "./prompt";
import { parseInstitutionVerdict, type InstitutionVerdict, type ParseInstitutionVerdictCtx } from "./parse";
import { applyInstitutionVerdict, noteInstitutionAttempt, type InstitutionApplyResult } from "./apply";
import { emptyProfileKeys } from "@/verify/empty-keys";
import { sectionOutcomeParts } from "@/verify/section-log";
import type { CallKindId } from "@/jobs/call-kind-ids";

export type InstitutionVerifier = {
  name: string;
  kindOf(target: InstitutionTarget): CallKindId;
  select(db: Db, limit: number): Promise<VerifierSelection<InstitutionTarget>>;
  buildPrompt(db: Db, target: InstitutionTarget): Promise<string>;
  parse(raw: string): InstitutionVerdict | null;
  apply(db: Db, target: InstitutionTarget, verdict: InstitutionVerdict): Promise<InstitutionApplyResult>;
  applyAutoApprove(db: Db, target: InstitutionTarget): Promise<InstitutionApplyResult>;
  applyAutoReject(db: Db, target: InstitutionTarget): Promise<InstitutionApplyResult>;
  targetLabel(target: InstitutionTarget): string;
  cardCount(target: InstitutionTarget): number;
  resultLogParts(result: InstitutionApplyResult): string[];
  targetNote(target: InstitutionTarget): string;
  noteAttempt(db: Db, target: InstitutionTarget, cause: "unparsed" | "failed"): Promise<void>;
};

const labelOf = (t: InstitutionTarget): string => (t.mode === "promote" ? t.batchId : t.slug);

export function createInstitutionVerifier(deps: VerifierDeps): InstitutionVerifier {
  let ctx: ParseInstitutionVerdictCtx | null = null;
  return {
    name: "institution",
    // 승격 묶음(소속 표기 20개)과 프로필(소개 한 절)은 따로 — 모델·폴백은 종류마다 정한다. 도구(둘 다 웹 검색 — 승격은 기관 실재·상위 관계 확인용 §5.1)는 종류 선언이 가진다(call-kinds.ts).
    kindOf: (target) => (target.mode === "promote" ? "institution-promote" : "institution-profile"),
    select: (db, limit) => selectInstitutionTargets(db, limit),
    async buildPrompt(db, target) {
      ctx = target.mode === "promote" ? { mode: "promote", raws: target.raws }
        : { mode: target.mode, emptyKeys: await emptyProfileKeys(db, "institution", target.institutionId) }; // 빈 칸 — 파서가 답을 읽는 기준(프롬프트와 같은 판정)
      return buildInstitutionPrompt(db, target);
    },
    parse(raw) {
      if (ctx == null) return null; // buildPrompt 선행 계약 밖의 호출 — mode를 모르면 판독 불가
      return parseInstitutionVerdict(raw, ctx);
    },
    apply: (db, target, verdict) => applyInstitutionVerdict(db, target, verdict, { httpCheck: deps.httpCheck }),
    // auto 2버킷은 select가 항상 []이라 호출되지 않는다 — 오배선은 던져서 failedV로 표면화(저자 동형).
    applyAutoApprove: async (_db, target) => { throw new Error(`기관 검증기에 auto 버킷 없음: ${labelOf(target)}`); },
    applyAutoReject: async (_db, target) => { throw new Error(`기관 검증기에 auto 버킷 없음: ${labelOf(target)}`); },
    targetLabel: labelOf,
    cardCount: (t) => (t.mode === "promote" ? t.raws.length : t.libraryPaperCount), // 도크 "대상의 단위 수" — 묶음은 표기 수, 프로필은 서재 논문 수
    targetNote: (t) => (t.mode === "promote" ? `promote · 표기 ${t.raws.length}건` : `${t.mode} · 서재 ${t.libraryPaperCount}편`),
    noteAttempt: (db, target, cause) => noteInstitutionAttempt(db, target, cause),
    resultLogParts(r) {
      if (r.mode === "promote") {
        const parts = [`기존 ${r.existing}`, `신규 ${r.created}`, `기관 아님 ${r.skipped}`]; // §5.5 3칸 고정
        if (r.demoted > 0) parts.push(`강등 ${r.demoted}`); // 이하 확장 5칸은 >0일 때만(D18)
        if (r.requeued > 0) parts.push(`재질문 ${r.requeued}`);
        if (r.omitted > 0) parts.push(`누락 ${r.omitted}`);
        if (r.dropped > 0) parts.push(`폐기 ${r.dropped}`);
        if (r.mergedResolved > 0) parts.push(`흡수 해소 ${r.mergedResolved}`);
        if (r.sameName > 0) parts.push(`같은 이름 ${r.sameName}`); // new 제안을 같은 이름의 기존 기관으로 접음(apply.ts 같은 이름 가드)
        return parts;
      }
      const parts: string[] = [r.mode];
      if (r.links > 0) parts.push(`links ${r.links}`);
      if (r.droppedLinks > 0) parts.push(`죽은 링크 ${r.droppedLinks} 버림`);
      if (r.skippedLocked > 0) parts.push(`잠김 ${r.skippedLocked}`);
      if (r.changes > 0) parts.push(`changes ${r.changes}`);
      return [...parts, ...sectionOutcomeParts("institution", r.sections)];
    },
  };
}
