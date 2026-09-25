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
import postgres from "postgres";
import { PG_CONNECTION, withPgConnectionUrl } from "@/db/pg-options";

describe("PG_CONNECTION", () => {
  it("세션 시간대는 UTC 한 값이다(여기 말고 다른 곳에 리터럴을 적지 않는다)", () => {
    expect(PG_CONNECTION).toEqual({ timezone: "UTC" });
  });
});

describe("withPgConnectionUrl(audit A25 — URL만 받는 접속부: drizzle-kit)", () => {
  // postgres.js는 URL 쿼리 중 자기 옵션이 아닌 키를 세션 시작 파라미터로 보낸다 — connection: PG_CONNECTION과 같은 효과.
  // 인스턴스 생성만으로는 접속하지 않는다(첫 질의 때 연결) — 파싱된 options만 본다.
  it("쿼리 없는 URL·있는 URL 모두 세션 tz가 UTC로 파싱된다", () => {
    for (const url of ["postgres://u:p@localhost:5432/db", "postgres://u:p@localhost:5432/db?sslmode=disable"]) {
      const sql = postgres(withPgConnectionUrl(url), { max: 1 });
      expect(sql.options.connection).toMatchObject(PG_CONNECTION);
      expect(sql.options.database).toBe("db");
    }
  });
});

const ROOT_CONFIG = /\.config\.(?:[cm]?[jt]s)$/;
const SOURCE_EXT = /\.(?:tsx?|[cm][jt]s)$/;

/** 루트 설정 파일(drizzle.config.ts 등) — src·scripts 밖이지만 DB에 붙는 프로세스(drizzle-kit)의 접속부다. */
function rootConfigFiles(): Array<{ file: string; text: string }> {
  return fs.readdirSync(process.cwd(), { withFileTypes: true })
    .filter((e) => e.isFile() && ROOT_CONFIG.test(e.name))
    .map((e) => ({ file: e.name, text: fs.readFileSync(path.join(process.cwd(), e.name), "utf8") }));
}

/** src·scripts의 모든 .ts/.tsx/.mts/.mjs/.cts/.cjs와 루트 설정 파일을 훑어 `postgres(` 호출이 있는 파일을 모은다. */
function sourcesWithPostgresCall(): Array<{ file: string; text: string }> {
  const roots = ["src", "scripts"].map((d) => path.join(process.cwd(), d));
  const out: Array<{ file: string; text: string }> = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!SOURCE_EXT.test(e.name)) continue;
      const text = fs.readFileSync(p, "utf8");
      // 선언(`import postgres from`)이 아니라 **호출**만 — `postgres(url, …)` 꼴.
      // 앞 글자를 배제하는 이유: `\b`만 쓰면 `drizzle-orm/node-postgres`의 타입 import까지 걸린다.
      if (/(?:^|[^\w.$\-/])postgres\s*\(/m.test(text)) out.push({ file: path.relative(process.cwd(), p), text });
    }
  };
  for (const r of roots) walk(r);
  for (const f of rootConfigFiles()) if (/(?:^|[^\w.$\-/])postgres\s*\(/m.test(f.text)) out.push(f);
  return out;
}

describe("루트 설정 파일의 DB 접속부(audit A25)", () => {
  it("DATABASE_URL을 읽는 설정 파일은 PG_CONNECTION 파생 URL(withPgConnectionUrl)을 쓴다 — drizzle-kit 세션도 UTC", () => {
    const readers = rootConfigFiles().filter((f) => f.text.includes("DATABASE_URL"));
    expect(readers.map((f) => f.file)).toContain("drizzle.config.ts"); // 스캔이 조용히 0건이 되지 않게
    expect(readers.filter((f) => !f.text.includes("withPgConnectionUrl")).map((f) => f.file)).toEqual([]);
  });
});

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
