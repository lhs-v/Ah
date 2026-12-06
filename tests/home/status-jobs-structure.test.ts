/**
 * /status/jobs 구조 트립와이어(실행 구조 리뉴얼 §6 · T9).
 *
 * ① 클라 번들 규율(§6 끝): "use client" 파일과 그들이 import하는 labels.ts의 **값** import는 순수 모듈
 *    (registry-meta·status-vocab·ids·llm-vocab·policy-bounds·format-time·graph/panel-style)과 react·next 클라 API, 그리고 같은 규율
 *    안의 형제 파일뿐이다(수정 라운드 1 — 선택지 PROVIDER_VOCAB·경계 POLICY_BOUNDS를 클라가 직접 읽는다).
 *    `import type`/전부 `type` 지정인 import는 번들에서 지워지므로 통과. 위반하면 drizzle(@/db/*)이 브라우저
 *    번들에 실린다(구 note-policy.tsx가 옵션을 손으로 적어야 했던 이유). T2의 registry-meta·status-vocab도
 *    ids 밖 값 import가 없어야 이 규율이 끝까지 선다 — 그 둘도 같이 본다.
 * ② /status 축소(§6 끝): 정책 카드·수동 실행·제안 카드가 빠지고 "잡 관리 →" 링크가 선다. 구 CLI `--stage`
 *    안내도 없다(T10 트립와이어 선행).
 * ③ 제안 카드 이사: 옛 경로 파일 없음(2차 이사 /concepts/proposals 전용 화면 → 2026-10-04 인박스 개념 제안 흐름 — 진입점은
 *    tests/home/concept-proposals-structure.test.tsx).
 * ④ 잡 관리 page.tsx는 서버 컴포넌트(로더 직접 호출)다.
 * (한계: `import "x";` 부수효과 import는 보지 않는다 — 이 폴더에는 없다.)
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const DIR = path.join(ROOT, "src", "app", "status", "jobs");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

const ALLOWED = new Set([
  "react", "next/navigation", "next/link",
  "@/jobs/registry-meta", "@/jobs/status-vocab", "@/jobs/ids", "@/jobs/llm-vocab", "@/jobs/policy-bounds",
  "@/app/format-time",
  "@/app/graph/panel-style", // 순수 스타일 상수(type import만 — 감사 B4 A78: 세그먼트 활성색 SEG_ON_BG 한 벌)
  "@/app/nav-back", // 순수 ?from 규약(terms만 import — 감사 B5 A97: 제안 카드 개념명 링크)
  "@/app/api-call", // 순수 fetch 헬퍼(import 0 — 감사 B6: .tsx 직접 fetch를 apiCall 한 벌로)
  "@/app/home/home-scale", // 순수 치수 표(import 0 — 10-07 통일 3묶음: 표 행 TABLE_ROW_H·간격 GAP·칩 표적 CHIP_MIN_H)
  "@/app/run-job-button", // [지금 실행] 부품 한 벌(2026-10-21 — /recommend [새로 뽑기]와 공유). 그 값 import도 이 목록 안뿐이다(아래 it)
]);

/** 값 import 지정자 목록 — `import type …`과 `{ type A, type B }`(전부 type)는 제외. */
function valueImports(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/^import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];?/gm)) {
    const clause = m[1].trim();
    if (clause.startsWith("type ")) continue;
    const braces = clause.match(/^\{([\s\S]*)\}$/);
    if (braces) {
      const specs = braces[1].split(",").map((s) => s.trim()).filter(Boolean);
      if (specs.every((s) => s.startsWith("type "))) continue;
    }
    out.push(m[2]);
  }
  return out;
}

const files = fs.readdirSync(DIR).filter((f) => /\.tsx?$/.test(f));
const isClient = (f: string) => fs.readFileSync(path.join(DIR, f), "utf8").trimStart().startsWith('"use client"');
const CHECKED = new Set([...files.filter(isClient), "labels.ts"]);

describe("클라 번들 규율", () => {
  it("검사 대상이 실제로 있다(클라 4 + labels — 제안 카드는 인박스 개념 제안 흐름으로, 주기 새로고침은 공용 @/app/auto-refresh로 이사)", () => {
    for (const f of ["status-strip.tsx", "llm-policy-card.tsx", "job-row.tsx", "history-table.tsx", "labels.ts"]) {
      expect(CHECKED.has(f)).toBe(true);
    }
    expect(CHECKED.has("page.tsx")).toBe(false);
  });

  it("클라 파일·labels.ts의 값 import는 허용 목록 + 같은 규율 안의 형제뿐", () => {
    const bad: string[] = [];
    for (const f of CHECKED) {
      for (const spec of valueImports(fs.readFileSync(path.join(DIR, f), "utf8"))) {
        if (ALLOWED.has(spec)) continue;
        if (spec.startsWith("./")) {
          const base = spec.slice(2);
          if (CHECKED.has(`${base}.ts`) || CHECKED.has(`${base}.tsx`)) continue;
        }
        bad.push(`${f} → ${spec}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("공유 부품 run-job-button의 값 import도 허용 목록 안이다(목록에 올린 부품이 규율을 넓히지 않게)", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src", "app", "run-job-button.tsx"), "utf8");
    expect(valueImports(src).filter((s) => !ALLOWED.has(s))).toEqual([]);
  });

  it("registry-meta·status-vocab(T2)은 ids 밖 값 import가 없다 · llm-vocab·policy-bounds는 import 0", () => {
    for (const p of ["src/jobs/llm-vocab.ts", "src/jobs/policy-bounds.ts"]) {
      expect({ p, imports: /^import\s/m.test(read(p)) }).toEqual({ p, imports: false });
    }
    for (const p of ["src/jobs/registry-meta.ts", "src/jobs/status-vocab.ts"]) {
      const specs = valueImports(read(p)).filter((s) => s !== "./ids" && s !== "@/jobs/ids");
      expect({ p, specs }).toEqual({ p, specs: [] });
    }
  });
});

describe("/status 축소", () => {
  const src = read("src/app/status/page.tsx");
  it("정책 카드·수동 실행·제안 카드가 없다", () => {
    for (const gone of ["NotePolicy", "RunControls", "CurateProposals", "노트 배치 정책", "수동 실행", "RUNNER_GUARD_DAYS"]) {
      expect({ gone, hit: src.includes(gone) }).toEqual({ gone, hit: false });
    }
  });
  it("'잡 관리 →' 링크가 선다", () => {
    expect(src).toContain('href="/status/jobs"');
    expect(src).toContain("잡 관리 →");
  });
  it("구 CLI 안내(--stage)가 없다", () => {
    expect(src).not.toContain("--stage");
  });
});

describe("큐레이터 제안 카드 이사", () => {
  // 2026-10-04 인박스 — 제안 카드는 인박스 개념 제안 흐름(src/app/inbox/concept-card.tsx)으로, 구 전용 화면은 redirect.
  // [지금 큐레이션]은 잡 표 curate 행 [지금 실행]이 맡는다(인박스에 두지 않는다).
  it("옛 경로 파일이 없다(/status · /concepts/proposals)", () => {
    expect(fs.existsSync(path.join(ROOT, "src/app/status/curate-proposals.tsx"))).toBe(false);
    expect(fs.existsSync(path.join(ROOT, "src/app/concepts/proposals/curate-proposals.tsx"))).toBe(false);
  });
});

describe("잡 관리 page.tsx", () => {
  it("서버 컴포넌트 — 로더를 직접 부른다", () => {
    const src = read("src/app/status/jobs/page.tsx");
    expect(src.trimStart().startsWith('"use client"')).toBe(false);
    expect(src).toContain("loadJobsState(db");
    // 30초 새로고침 — 공용 부품(@/app/auto-refresh). 옛 jobs 전용 자리 파일은 없다.
    expect(src).toContain('import AutoRefresh from "@/app/auto-refresh"');
    expect(src).toContain("<AutoRefresh everyMs={JOBS_REFRESH_MS} />");
    expect(fs.existsSync(path.join(DIR, "auto-refresh.tsx"))).toBe(false);
  });
});

describe("호출 종류 시안(?kinds= · ?model=) — 새 부품이 규칙을 지킨다", () => {
  const SERVER_PARTS = ["variant-bar.tsx", "kind-rows.tsx"];
  it("variant-bar · kind-rows는 서버 부품이다 — 지시어 · 훅 없음(클라 번들 검사 대상이 아니다)", () => {
    for (const f of SERVER_PARTS) {
      const src = read(`src/app/status/jobs/${f}`);
      expect({ f, client: src.trimStart().startsWith('"use client"') }).toEqual({ f, client: false });
      expect({ f, hook: /\buse(State|Effect|Ref|Id|Router|Memo|Callback)\b/.test(src) }).toEqual({ f, hook: false });
      expect(CHECKED.has(f)).toBe(false);
    }
  });
  it("클라 job-row는 서버 부품을 import하지 않는다 — 종류 표는 슬롯(props)으로 받는다", () => {
    const src = read("src/app/status/jobs/job-row.tsx");
    for (const spec of ["./kind-rows", "./variant-bar", "@/jobs/call-kinds"]) expect({ spec, hit: src.includes(`"${spec}"`) }).toEqual({ spec, hit: false });
    expect(src).toContain("kindsSlot");
  });
  it("새 부품은 색을 CSS 변수로, 치수를 home-scale에서 가져온다(16진 색 · 소수 rem 없음)", () => {
    for (const f of SERVER_PARTS) {
      const src = read(`src/app/status/jobs/${f}`);
      expect({ f, hex: /#[0-9a-fA-F]{3,8}\b/.test(src) }).toEqual({ f, hex: false });
      expect({ f, rem: /\d\.\d+rem/.test(src) }).toEqual({ f, rem: false });
      expect(src).toContain("@/app/home/home-scale");
      expect({ f, localeCompare: src.includes("localeCompare") }).toEqual({ f, localeCompare: false });
    }
  });
  it("page.tsx — searchParams의 kinds · model을 읽고 시안 막대를 그리며, table 변형일 때만 '호출 종류' 절을 둔다", () => {
    const src = read("src/app/status/jobs/page.tsx");
    expect(src).toMatch(/searchParams: Promise<\{ kinds\?: string; model\?: string \}>/);
    expect(src).toContain("kindsVariantOf(");
    expect(src).toContain("modelVariantOf(");
    expect(src).toContain("<VariantBar");
    expect(src).toMatch(/kinds === "table"/);
    expect(src).toContain("호출 종류");
    expect(src).toContain("<AutoRefresh everyMs={JOBS_REFRESH_MS} />"); // router.refresh()는 지금 주소(검색 칸 포함)를 그대로 다시 읽는다
  });
  it("labels.ts — 시안 어휘(KINDS_VARIANTS · MODEL_VARIANTS)와 protoHref가 한 자리", () => {
    const src = read("src/app/status/jobs/labels.ts");
    for (const decl of ["export const KINDS_VARIANTS", "export const MODEL_VARIANTS", "export function kindsVariantOf", "export function modelVariantOf", "export function protoHref"]) {
      expect(src).toContain(decl);
    }
  });
});
