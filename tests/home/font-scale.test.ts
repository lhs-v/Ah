/**
 * 레이아웃 통일 4묶음(2026-10-07 — 목적 기반 레이아웃 표 2판 "글자 리터럴은 4묶음") 트립와이어.
 * 일관성 = "같은 일 = 같은 값"(닐슨 휴리스틱 4). 화면 글자 크기는 home-scale 표의 단만 쓴다:
 *   FS_BADGE 11(배지·섹션 라벨·캡션) · FS[0] 13(본문·표 셀·보조 문구) · FS_READ 15(깊이 읽기 글 열 문단만) ·
 *   FS[1] 17(제목·강조) · FS[2] 23(수치·큰 제목) · FS[3] 31·FS[4] 41(지배 숫자).
 * 그래서 src/app 아래 소스에 `fontSize: 12` 같은 숫자 리터럴이 **한 곳도** 없어야 한다 — 숫자를 적는 순간 표를 떠난다.
 * 같은 묶음에서 끝낸 폭·여백 잔여도 함께 핀: `"1rem"`(→ PAGE_PAD·GAP.block) · `maxWidth: 760`(→ READ_MEASURE_W).
 * 캔버스 그리기 문자열(`ctx.font = "11px …"`)은 화면 글자가 아니라 그림이라 범위 밖 — 여기서 세지 않는다.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const APP = path.join(process.cwd(), "src", "app");
// 지도 순수 모듈(src/graph — 2026-10-23 지도 UX 정식: 연출 수치는 fx-scale, 글자는 표의 단만)도 같은 규약으로 훑는다.
const GRAPH = path.join(process.cwd(), "src", "graph");

/** src/app 아래 .tsx·.ts 전부(재귀). */
function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return /\.(tsx|ts)$/.test(e.name) ? [p] : [];
  });
}
const FILES = [...walk(APP), ...walk(GRAPH)];

/** 주석을 걷어낸 코드 줄 — `//` 뒤와 `*`·`/*`·`{/*`로 시작하는 줄은 세지 않는다(주석에 적힌 옛 값 "옛 760"은 근거지 코드가 아니다). */
function codeLines(text: string): { line: number; code: string }[] {
  return text.split("\n").flatMap((raw, i) => {
    const t = raw.trim();
    if (t === "" || t.startsWith("*") || t.startsWith("/*") || t.startsWith("{/*")) return [];
    const cut = raw.indexOf("//");
    const code = cut >= 0 ? raw.slice(0, cut) : raw;
    return code.trim() === "" ? [] : [{ line: i + 1, code }];
  });
}

/** 파일·행 → `상대경로:행: 코드`. */
function hits(re: RegExp): string[] {
  return FILES.flatMap((f) =>
    codeLines(fs.readFileSync(f, "utf8"))
      .filter(({ code }) => re.test(code))
      .map(({ line, code }) => `${path.relative(process.cwd(), f).replace(/\\/g, "/")}:${line}: ${code.trim()}`),
  );
}

/**
 * 끝까지 못 접은 곳(파일:행 접두 + 이유). 비어 있어야 정상 — 새로 넣으려면 이유를 적고 스펙 §2 표에 먼저 올린다.
 * 형식: { at: "src/app/…/x.tsx:123", why: "…" }
 */
const ALLOWED: { at: string; why: string }[] = [];
const allowed = (hit: string) => ALLOWED.some((a) => hit.startsWith(`${a.at}:`));

describe("글자 크기는 home-scale 표의 단만(4묶음)", () => {
  it("src/app 소스에 fontSize 숫자 리터럴이 0곳 — style 객체(`fontSize: 12`)", () => {
    expect(hits(/\bfontSize\s*:\s*\d/).filter((h) => !allowed(h))).toEqual([]);
  });
  it("SVG 속성(`fontSize={10}`)도 0곳", () => {
    expect(hits(/\bfontSize=\{?\s*["']?\d/).filter((h) => !allowed(h))).toEqual([]);
  });
  it("허용 목록은 비어 있다(접기 끝)", () => {
    expect(ALLOWED).toEqual([]);
  });
});

describe("폭·여백 잔여(4묶음에서 끝냄)", () => {
  it('"1rem" 리터럴 0곳 — 페이지 여백은 PAGE_PAD, 블록 사이는 GAP.block', () => {
    expect(hits(/"1rem"/)).toEqual([]);
  });
  it("maxWidth: 760 0곳 — 읽기 글 열은 READ_MEASURE_W 640", () => {
    expect(hits(/\bmaxWidth\s*:\s*760\b/)).toEqual([]);
  });
});
