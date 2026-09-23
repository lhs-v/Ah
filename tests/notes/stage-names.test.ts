/**
 * 단계 이름 트립와이어(인박스 여정 사이클 T7 · 스펙 §9·§11) — note·suggest·enrich·verify로 정리한 이름이
 * 되돌아오지 않게 소스 전역을 훑는다. 정규식 한 줄이 "구 이름을 다시 쓰면 빨강"을 계약으로 만든다.
 *
 * 범위 밖(의식적):
 *   · passDVersion / pass_d_version — 컬럼 rename이 없어 TS 심볼을 유지한다(대소문자 구분이라 안 잡힌다).
 *   · V(verify) 심볼 emptyPassVTally·passVTargetLine — 폴더가 이미 verify/다(구 회차 루프 심볼은 최종 리뷰 M3에서
 *     은퇴 — 되살아남은 tests/jobs/retired-names.test.ts가 막는다).
 *   · job_runs.summary의 jsonb 키 doneA·doneB·doneD·doneV·failedD — 과거 회차 요약이 그 키로 DB에 남아 있다.
 *   · docs/ARCHITECTURE.md 본문의 "Pass X" 표기 — §5 배너의 구/신 대응표가 독해를 잇는다(T10 소유).
 *   · src/classify·src/verify의 서술형 주석 "Pass A/B/D" — 사용자 노출이 아니다(공백이 있어 안 잡힌다).
 *   · 2026-09-20 개념 층 K6로 폐지된 정리 단계 파일들 — 이름 정리가 아니라 **삭제** 계약이라
 *     아래 `gone` 목록에만 싣는다(FORBIDDEN 정규식은 건드리지 않는다).
 * 자기 파일은 제외한다(여기엔 금지어가 본문으로 들어 있다).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOTS = ["src", "scripts", "tests"];
const EXTS = new Set([".ts", ".tsx", ".mts", ".mjs"]);
const SELF = path.join("tests", "notes", "stage-names.test.ts");

// 최종 확정 개명 표의 **구 이름 열 전량**을 한 정규식에 담는다(T8·T9가 구 이름으로 되돌아가면 여기서 빨강).
// `--stage`로 갔던 CLI 인자도 같은 줄에(`--stage` 자신도 실행 구조 리뉴얼에서 `--job`으로 은퇴 — tests/jobs/retired-names.test.ts) — `--pass\b`는 단어 경계가 'pass' 끝에 걸린다(앞의 `-`에는
// \b를 걸 수 없다: `-`는 단어 문자가 아니라 `\b--pass`가 아예 매칭되지 않는다).
// 대소문자를 구분하므로 `passDVersion`(범위 밖 1)은 잡히지 않는다 — `passD…` 갈래를 StartLine/
// AllowedTools/DoneLine 셋으로만 좁혀 둔 것도 같은 이유다. V 심볼(`emptyPassVTally`·`passVTargetLine`)과
// jsonb 키(`doneA`·`doneB`·`doneD`)는 애초에 목록에 없다(유지 대상).
const FORBIDDEN =
  /\b(ingestPassA|ingestPassB|ingestPassD|parsePassAOutput|parsePassBOutput|parsePassDOutput|toPassDSection|buildPassAPrompt|buildPassBPrompt|buildPassDPrompt|selectPassATargets|selectPassBTargets|loadPassBInput|runPassA|runPassB|runPassD|emptyPassDTally|addPassDResult|addPassDFailure|passDStartLine|passDAllowedTools|passDDoneLine|PassAOutput|PassBOutput|PassBInput|PassDDeps|PassDTally|PassDOutput|PassDSectionProposal|PassDSectionOutput|PassDBenchmarkLink|IngestPassBResult|IngestPassDResult|PASS_A_VERSION|PASS_B_VERSION|PASS_D_[A-Z_]+|PASS_MODES|PassMode|parsePassMode|passBVersion)\b|--pass\b/g;

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (EXTS.has(path.extname(e.name))) out.push(p);
  }
  return out;
}

describe("단계 이름 정리 트립와이어", () => {
  it("src·scripts·tests에 구 단계 이름이 0건", () => {
    const root = process.cwd();
    const files = ROOTS.flatMap((r) => walk(path.join(root, r))).map((p) => path.relative(root, p));
    const hits: string[] = [];
    for (const rel of files) {
      if (rel === SELF) continue;
      const text = fs.readFileSync(path.join(root, rel), "utf8");
      text.split("\n").forEach((line, i) => {
        for (const m of line.matchAll(FORBIDDEN)) hits.push(`${rel}:${i + 1}: ${m[0]}`);
      });
    }
    expect(hits).toEqual([]);
  });

  // 파일 이동도 되돌아오지 않게(git mv 4 + 테스트 6)
  it("구 파일명이 되살아나지 않는다", () => {
    const gone = [
      "src/notes/ingest-pass-d.ts", "src/notes/run-pass-d.ts",
      "src/notes/pass-b-input.ts", "src/notes/pass-mode.ts",
      "tests/notes/ingest-pass-d.test.ts", "tests/notes/run-pass-d.test.ts",
      "tests/notes/pass-b-input.test.ts", "tests/notes/pass-mode.test.ts",
      "tests/notes/pass-d-parse.test.ts", "tests/notes/pass-b-parse.test.ts",
      // 개념 층 K6 — 정리(suggest) 단계 폐지(2026-09-20). 카드·본문 조립·묶음 API·탭이 한꺼번에 나갔다.
      "src/app/journey/suggest-card.tsx", "src/app/journey/suggest-body.ts",
      "src/app/api/classify/batch/route.ts", "src/app/papers/[id]/paper-suggestions-tab.tsx",
      "src/notes/suggestion-batch.ts", "src/notes/attach-similar-concepts.ts",
      "tests/api/classify-batch.test.ts", "tests/home/paper-suggestions-tab-render.test.tsx",
    ];
    expect(gone.filter((f) => fs.existsSync(path.join(process.cwd(), f)))).toEqual([]);
  });
});
