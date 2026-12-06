/**
 * 인용 검증기 조립(팩토리 — 2026-10-04 인박스 스펙 §7). 기관 factory.ts 관례: 묶음의 쌍 대조 키 목록을 클로저로 닫아 계약 시그니처 parse(raw)로
 * 어댑트한다. 외부 의존 없음(도구 없음 — allowedTools undefined: 재료가 서재에 다 있다). 계약 적합 핀은 verifier.ts VERIFIER_FACTORIES 등록.
 * resultLogParts: `확인 n·아님 n·못 정함 n·못 읽음 n`을 **항상** 찍고(묶음 결과의 전부), `건너뜀`(사람이 먼저)·`발췌 바뀜`·`폐기`(파서가
 * 버린 항목)는 >0일 때만.
 */
import type { Db } from "@/db/client";
import type { VerifierDeps, VerifierSelection } from "@/verify/verifier";
import { pairCheckKeyOf, selectCitationTargets, type CitationTarget } from "./select";
import { buildCitationPrompt } from "./prompt";
import { parseCitationVerdict, type CitationVerdict } from "./parse";
import { applyCitationVerdict, noteCitationAttempt, type CitationApplyResult } from "./apply";
import { allowedToolsFor } from "@/jobs/call-kinds";

export type CitationVerifier = {
  name: string;
  allowedTools: readonly string[] | undefined;
  select(db: Db, limit: number): Promise<VerifierSelection<CitationTarget>>;
  buildPrompt(db: Db, target: CitationTarget): Promise<string>;
  parse(raw: string): CitationVerdict | null;
  apply(db: Db, target: CitationTarget, verdict: CitationVerdict): Promise<CitationApplyResult>;
  applyAutoApprove(db: Db, target: CitationTarget): Promise<CitationApplyResult>;
  applyAutoReject(db: Db, target: CitationTarget): Promise<CitationApplyResult>;
  targetLabel(target: CitationTarget): string;
  cardCount(target: CitationTarget): number;
  resultLogParts(result: CitationApplyResult): string[];
  targetNote(target: CitationTarget): string;
  noteAttempt(db: Db, target: CitationTarget, cause: "unparsed" | "failed"): Promise<void>;
};

// deps는 계약상 받지만 쓰지 않는다(HTTP 실측·S2 확인이 필요 없는 검증기).
export function createCitationVerifier(_deps: VerifierDeps): CitationVerifier {
  let keys: string[] | null = null;
  return {
    name: "citation",
    allowedTools: allowedToolsFor("citation-verify"), // undefined = 도구 없음 — 종류 선언이 가진다(call-kinds.ts)
    select: (db, limit) => selectCitationTargets(db, limit),
    async buildPrompt(db, target) {
      // 쌍 번호는 묶음 안 자리(P1..Pn) — 프롬프트가 빠뜨린 쌍이 있어도 번호·대조 키는 같다
      keys = target.pairs.map(pairCheckKeyOf);
      return buildCitationPrompt(db, target);
    },
    parse(raw) {
      if (keys == null) return null; // buildPrompt 선행 계약 밖의 호출 — 대조 키를 모르면 쌍을 못 가린다
      return parseCitationVerdict(raw, { keys });
    },
    apply: (db, target, verdict) => applyCitationVerdict(db, target, verdict),
    // auto 2버킷은 select가 항상 []이라 호출되지 않는다 — 오배선은 던져서 failedV로 표면화(기관 동형).
    applyAutoApprove: async (_db, target) => { throw new Error(`인용 검증기에 auto 버킷 없음: ${target.batchId}`); },
    applyAutoReject: async (_db, target) => { throw new Error(`인용 검증기에 auto 버킷 없음: ${target.batchId}`); },
    targetLabel: (t) => t.batchId,
    cardCount: (t) => t.pairs.length,
    targetNote: (t) => `인용 ${t.pairs.length}쌍`,
    noteAttempt: (db, target, cause) => noteCitationAttempt(db, target, cause),
    resultLogParts(r) {
      const parts = [`확인 ${r.same}`, `아님 ${r.different}`, `못 정함 ${r.unsure}`, `못 읽음 ${r.unread}`];
      if (r.skipped > 0) parts.push(`건너뜀 ${r.skipped}`);
      if (r.stale > 0) parts.push(`발췌 바뀜 ${r.stale}`);
      if (r.dropped > 0) parts.push(`폐기 ${r.dropped}`);
      return parts;
    },
  };
}
