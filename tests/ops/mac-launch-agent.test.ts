/**
 * macOS LaunchAgent 등록(scripts/mac/launch-agent.sh 한 벌 — install-web.sh·install-daemon.sh)이 쓸 plist를 `--print`로 본다.
 * `--print`는 launchctl·파일을 건드리지 않는다(launch-agent.sh agent_main).
 * 2026-12-03 사용자 "1번은 옵션을 주면 될 거 같고": 새 설치 리허설에서 웹이 모든 네트워크 인터페이스에 열려 같은 Wi-Fi에서 서재가
 * 보였다(`TCP *:3100`). 기본은 그대로 두고, AH_WEB_HOST로 이 컴퓨터에만 열 수 있게 한다(run-web.sh가 `next start -H`로 넘긴다).
 * 127.0.0.1에만 연 서버에도 `http://localhost` 주소는 그대로 닿는다(2026-12-03 실측 — curl·Node fetch 200, 같은 망 주소는 닿지 않음).
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = process.cwd();
function print(script: string, env: Record<string, string>) {
  const r = spawnSync("sh", [path.join(ROOT, "scripts/mac", script), "--print"], {
    // 사람이 부르는 셸과 같은 UTF-8 로케일로 돈다 — macOS /bin/sh(bash 3.2)는 이 로케일에서 `$VAR` 바로 뒤의 한글 바이트를 변수 이름에 붙여 읽는다
    // (2026-12-03 `$HOST에서만` → "HOST…: unbound variable"). C 로케일로만 돌리면 이 실패를 못 본다.
    env: { NODE_ENV: "test", PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: process.env.HOME ?? "/tmp", LANG: "ko_KR.UTF-8", ...env },
    encoding: "utf8",
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
/** plist의 ProgramArguments 배열 — <string> 값 그대로. */
function programArgs(plist: string): string[] {
  const block = plist.match(/<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/)?.[1] ?? "";
  return [...block.matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1]);
}

describe("install-web.sh --print — 웹 LaunchAgent", () => {
  it("기본은 포트만 넘긴다(next start 기본 — 모든 인터페이스) · 라벨 local.ah.web", () => {
    const r = print("install-web.sh", {});
    expect(r.code).toBe(0);
    expect(r.out).toContain("<key>Label</key><string>local.ah.web</string>");
    expect(programArgs(r.out)).toEqual(["/bin/sh", path.join(ROOT, "scripts/mac/run-web.sh"), "3000"]);
  });

  it("AH_WEB_HOST를 주면 그 주소를 run-web.sh에 넘긴다(이 컴퓨터에만 열기) · 포트·라벨도 바꿀 수 있다", () => {
    const r = print("install-web.sh", { AH_WEB_HOST: "127.0.0.1", AH_WEB_PORT: "3100", AH_WEB_LABEL: "local.ah.test-web" });
    expect(r.code).toBe(0);
    expect(r.out).toContain("<string>local.ah.test-web</string>");
    expect(programArgs(r.out)).toEqual(["/bin/sh", path.join(ROOT, "scripts/mac/run-web.sh"), "3100", "127.0.0.1"]);
  });

  it("주소·포트가 아닌 값은 거절한다(plist를 깨거나 셰임 인자가 갈라지지 않게)", () => {
    const bad: Record<string, string>[] = [{ AH_WEB_HOST: "127.0.0.1 <x>" }, { AH_WEB_HOST: "a&b" }, { AH_WEB_PORT: "30 00" }, { AH_WEB_PORT: "abc" }];
    for (const env of bad) {
      const r = print("install-web.sh", env);
      expect(r.code, JSON.stringify(env)).not.toBe(0);
      expect(r.out).toBe("");
    }
  });
});

describe("install-daemon.sh --print — 데몬 LaunchAgent는 그대로", () => {
  it("셰임 인자가 없다(리팩터링 전 plist와 같은 모양) · 기본 라벨", () => {
    const r = print("install-daemon.sh", {});
    expect(r.code).toBe(0);
    expect(r.out).toContain("<key>Label</key><string>com.lhs.ah.notes-runner</string>");
    expect(programArgs(r.out)).toEqual(["/bin/sh", path.join(ROOT, "scripts/mac/run-daemon.sh")]);
  });
});

// 셰임은 npm을 exec하므로 임시 폴더에 셰임·env.sh만 옮기고, env.sh가 PATH 맨 앞에 두는 AH_NODE_BIN 자리에 받은 인자를 적는 가짜 npm을 둔다.
// HOME도 임시 폴더라 실제 claude 토큰 파일(~/.claude-token)을 읽지 않는다. 출력은 셰임 계약대로 logs/web.log에 남는다.
describe("run-web.sh — next start에 포트·듣는 주소를 넘긴다", () => {
  function runShim(args: string[]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ah-run-web-"));
    try {
      fs.mkdirSync(path.join(dir, "scripts/mac"), { recursive: true });
      for (const f of ["run-web.sh", "env.sh"]) fs.copyFileSync(path.join(ROOT, "scripts/mac", f), path.join(dir, "scripts/mac", f));
      fs.writeFileSync(path.join(dir, ".env.local"), "");
      fs.mkdirSync(path.join(dir, ".next"));
      fs.writeFileSync(path.join(dir, ".next/BUILD_ID"), "test");
      const bin = path.join(dir, "bin");
      fs.mkdirSync(bin);
      fs.writeFileSync(path.join(bin, "npm"), '#!/bin/sh\necho "npm $*"\n', { mode: 0o755 });
      const r = spawnSync("sh", [path.join(dir, "scripts/mac/run-web.sh"), ...args], {
        env: { NODE_ENV: "test", PATH: "/usr/bin:/bin", HOME: dir, LANG: "ko_KR.UTF-8", AH_NODE_BIN: bin }, encoding: "utf8",
      });
      return { code: r.status, log: fs.readFileSync(path.join(dir, "logs/web.log"), "utf8").trim() };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  it("주소를 주면 -H로 넘긴다(이 컴퓨터에만 열기)", () => {
    expect(runShim(["3100", "127.0.0.1"])).toEqual({ code: 0, log: "npm run start -- -p 3100 -H 127.0.0.1" });
  });

  it("주소가 없으면 -H 없이(모든 인터페이스) · 포트 기본 3000", () => {
    expect(runShim([])).toEqual({ code: 0, log: "npm run start -- -p 3000" });
  });
});
