/**
 * 최종 리뷰 I-2 — 세션 시간대 고정의 값 핀 + **전수성 트립와이어**.
 *
 * 이 스키마의 시각 컬럼은 전부 `timestamp`(tz 없음)이고 기본값이 defaultNow()라, 값의 뜻이 그
 * INSERT를 실행한 세션의 시간대에 달려 있다. 서비스가 Asia/Seoul이면 DB가 적는 것은 서울 벽시계인데
 * JS의 `new Date()`는 UTC 리터럴로 캐스팅돼 같은 컬럼에 9시간 어긋난 두 값이 섞인다(09-20 실측:
 * ingest_jobs.run_after가 9시간 미래로 보여 워커 큐가 통째로 멈췄다).
 *
 * 값 핀만으로는 부족하다 — 고장은 "옵션이 틀렸다"가 아니라 **"한 호출부가 빠졌다"**로 온다. 그래서
 * `postgres(` 호출을 소스에서 직접 세고, 그 줄이 PG_CONNECTION을 쓰는지 본다(새 스크립트가 늘면
 * 여기서 먼저 빨개진다). 파일 목록을 하드코딩하지 않는 이유가 그것이다.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PG_CONNECTION } from "@/db/pg-options";

describe("PG_CONNECTION", () => {
  it("세션 시간대는 UTC 한 값이다(여기 말고 다른 곳에 리터럴을 적지 않는다)", () => {
    expect(PG_CONNECTION).toEqual({ timezone: "UTC" });
  });
});

/** src·scripts의 모든 .ts/.tsx를 훑어 `postgres(` 호출이 있는 파일을 모은다. */
function sourcesWithPostgresCall(): Array<{ file: string; text: string }> {
  const roots = ["src", "scripts"].map((d) => path.join(process.cwd(), d));
  const out: Array<{ file: string; text: string }> = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!/\.tsx?$/.test(e.name)) continue;
      const text = fs.readFileSync(p, "utf8");
      // 선언(`import postgres from`)이 아니라 **호출**만 — `postgres(url, …)` 꼴.
      // 앞 글자를 배제하는 이유: `\b`만 쓰면 `drizzle-orm/node-postgres`의 타입 import까지 걸린다.
      if (/(?:^|[^\w.$\-/])postgres\s*\(/m.test(text)) out.push({ file: path.relative(process.cwd(), p), text });
    }
  };
  for (const r of roots) walk(r);
  return out;
}

describe("postgres() 호출부 전수성(트립와이어)", () => {
  const files = sourcesWithPostgresCall();

  it("호출부가 실제로 있다(정규식이 조용히 0건이 되면 이 트립와이어가 무의미해진다)", () => {
    // 09-25 감사 B1이 일회성 백필 스크립트 둘(backfill-link-quotes·backfill-pending-concepts)을 지워 호출 파일 6 → 4,
    // 하한도 5 → 4로 내렸다.
    expect(files.length).toBeGreaterThanOrEqual(4);
  });

  it("모든 호출부가 PG_CONNECTION을 쓴다 — 한 자리라도 빠지면 그 프로세스의 시각만 어긋난다", () => {
    const missing = files.filter((f) => !f.text.includes("PG_CONNECTION")).map((f) => f.file);
    expect(missing).toEqual([]);
  });

  it("`connection:`을 직접 쓰는 자리는 PG_CONNECTION을 펼쳐 합친다(통째 치환이면 tz가 날아간다)", () => {
    const bad: string[] = [];
    for (const f of files) {
      for (const line of f.text.split(/\r?\n/)) {
        if (!/connection:\s*\{/.test(line)) continue;
        if (!/PG_CONNECTION/.test(line)) bad.push(`${f.file}: ${line.trim()}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
