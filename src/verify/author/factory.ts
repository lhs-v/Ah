/**
 * 저자 검증기 조립(팩토리 — 스펙 §4.1). benchmark/factory.ts 관례: ctx(mode·현 S2 id)를 클로저로 닫아 계약
 * 시그니처 parse(raw)로 어댑트하고, 외부 의존(httpCheck·s2AuthorExists)은 여기서 닫는다. 계약 적합 핀은
 * verifier.ts VERIFIER_FACTORIES 등록(대입 — 메서드 이변성). 벤치마크 **뒤**에 꽂힌다(목록 순서 = 예산 우선).
 */
import type { Db } from "@/db/client";
import type { VerifierDeps, VerifierSelection } from "@/verify/verifier";
import { fetchPageText } from "@/verify/http-check";
import { selectAuthorTargets, type AuthorTarget } from "./select";
import { buildAffiliationPrompt, buildAuthorPrompt, buildLibraryPrompt } from "./prompt";
import { parseAuthorVerdict, type AuthorVerdict, type ParseAuthorVerdictCtx } from "./parse";
import { applyAuthorVerdict, noteAuthorAttempt, type AuthorApplyResult } from "./apply";
import { emptyProfileKeys } from "@/verify/empty-keys";
import { sectionOutcomeParts } from "@/verify/section-log";

export type AuthorVerifier = {
  name: string;
  allowedTools: readonly string[] | undefined;
  select(db: Db, limit: number): Promise<VerifierSelection<AuthorTarget>>;
  buildPrompt(db: Db, target: AuthorTarget): Promise<string>;
  parse(raw: string): AuthorVerdict | null;
  apply(db: Db, target: AuthorTarget, verdict: AuthorVerdict): Promise<AuthorApplyResult>;
  applyAutoApprove(db: Db, target: AuthorTarget): Promise<AuthorApplyResult>;
  applyAutoReject(db: Db, target: AuthorTarget): Promise<AuthorApplyResult>;
  targetLabel(target: AuthorTarget): string;
  cardCount(target: AuthorTarget): number;
  resultLogParts(result: AuthorApplyResult): string[];
  targetNote(target: AuthorTarget): string;
  noteAttempt(db: Db, target: AuthorTarget, cause: "unparsed" | "failed"): Promise<void>;
  escalate(verdict: AuthorVerdict): boolean;
};

export function createAuthorVerifier(deps: VerifierDeps): AuthorVerifier {
  let ctx: ParseAuthorVerdictCtx | null = null;
  // s2AuthorExists 미주입은 조립 오류다 — 조용한 강등(false 폴백)이 아니라 mismatch 후보 갈래에서만 던져
  // 그 대상이 failedV로 표면화되게 한다. 러너 경로에서는 **도달 불가**(T3 closeVerifierDeps가 항상 기본값을
  // 닫아 넘긴다) — 팩토리를 직접 조립하는 테스트만 이 갈래를 본다. 주입된 함수가 던지면(S2 429/5xx —
  // s2Get은 던진다) 그대로 통과시켜 종 단위 실패(failedV · 시도 수는 안 태운다 — verify/attempt.ts)로 재시도에 맡긴다.
  const s2AuthorExists = deps.s2AuthorExists ?? (async () => { throw new Error("VerifierDeps.s2AuthorExists 미주입"); });
  return {
    name: "author",
    allowedTools: ["WebSearch"],
    select: (db, limit) => selectAuthorTargets(db, limit),
    async buildPrompt(db, target) {
      ctx = {
        mode: target.mode, currentS2AuthorId: target.s2AuthorId,
        // 빈 칸 — 파서가 답을 읽는 기준(프롬프트와 같은 판정 · 2026-12-02). 프로필을 쓰는 두 회차만.
        ...(target.mode === "initial" || target.mode === "refresh" ? { emptyKeys: await emptyProfileKeys(db, "author", target.authorId) } : {}),
        ...(target.mode === "library" ? { mustRewrite: (target.ruleProblems?.length ?? 0) > 0 } : {}), // 규율을 어긴 글은 본문만 받는다
      };
      // affiliation = 지금 소속만 묻는 짧은 회차(저자 스펙 §16.6) · library = 내 서재에서만(select 버킷 5 — 2026-11-27). 같은 잡·같은 시간당 상한 · 같은 apply 길.
      return target.mode === "affiliation" ? buildAffiliationPrompt(db, target)
        : target.mode === "library" ? buildLibraryPrompt(db, target)
        : buildAuthorPrompt(db, target);
    },
    parse(raw) {
      if (ctx == null) return null; // buildPrompt 선행 계약 밖의 호출 — mode를 모르면 판독 불가
      return parseAuthorVerdict(raw, ctx);
    },
    // fetchPage — 현 소속 출처 페이지 받기(저자 스펙 §16). 러너는 closeVerifierDeps가 늘 닫아 넘긴다 · 팩토리를 직접 조립하는 자리는 실전 기본값.
    apply: (db, target, verdict) => applyAuthorVerdict(db, target, verdict, { httpCheck: deps.httpCheck, s2AuthorExists, fetchPage: deps.fetchPage ?? fetchPageText }),
    // auto 2버킷은 select가 항상 []이라 호출되지 않는다 — 오배선은 던져서 failedV로 표면화(벤치마크 autoApprove 동형).
    applyAutoApprove: async (_db, target) => { throw new Error(`저자 검증기에 auto 버킷 없음: ${target.slug}`); },
    applyAutoReject: async (_db, target) => { throw new Error(`저자 검증기에 auto 버킷 없음: ${target.slug}`); },
    targetLabel: (target) => target.slug,
    cardCount: (target) => target.libraryPaperCount, // 도크 "대상의 단위 수(카드/논문)" — 저자는 서재 논문 수
    targetNote: (target) => `${target.mode} · 서재 ${target.libraryPaperCount}편 · 스냅샷 ${target.snapshotPresent ? "있음" : "없음"}`,
    noteAttempt: (db, target, cause) => noteAuthorAttempt(db, target, cause),
    // 큰 모델로 다시(2026-11-26 — reports/llm-policy 시험에서 두 모델이 갈린 곳): 첫 검증에서 신원이 "같은 사람"이 아닌 답(다른 사람·애매).
    escalate: (v) => v.mode === "initial" && v.identity.verdict !== "confirmed",
    resultLogParts(r) {
      const parts: string[] = [r.mode];
      if (r.identity != null) parts.push(`정체성 ${r.identity}`);
      if (r.links > 0) parts.push(`links ${r.links}`);
      if (r.droppedLinks > 0) parts.push(`죽은 링크 ${r.droppedLinks} 버림`);
      if (r.skippedLocked > 0) parts.push(`잠김 ${r.skippedLocked}`);
      if (r.changes > 0) parts.push(`changes ${r.changes}`);
      // 현 소속(저자 스펙 §16) — 출처 확인해 적음 · 같은 값이 출처와 함께 서 있음 · 사람 차례(인박스) + 사유 · 거둔 출처 없는 옛 값 수.
      if (r.affiliation === "sourced") parts.push("소속 출처 확인");
      else if (r.affiliation === "kept") parts.push(`소속 그대로(${r.affiliationReason ?? ""})`);
      else if (r.affiliation === "awaiting") parts.push(`소속 사람 확인 대기(${r.affiliationReason ?? ""})`);
      if (r.retractedAffiliations > 0) parts.push(`출처 없는 소속 ${r.retractedAffiliations} 거둠`);
      return [...parts, ...sectionOutcomeParts("author", r.sections)];
    },
  };
}
