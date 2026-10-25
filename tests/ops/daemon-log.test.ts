/**
 * 데몬 로그 꼬리(2026-10-25 후속 5 — src/ops/daemon-log.ts) — logs/notes-run.log 끝 4KB에서 마지막 비어 있지 않은 줄 하나(120자).
 * 10-25 16:29 데몬이 0xC0000409로 죽었을 때 화면은 "데몬 정지"뿐이었다 — 멈춘 데몬이 마지막으로 한 말을 띠가 보인다. 임시 파일로 본다.
 */
import { describe, it, expect, afterAll } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readDaemonLogTail, LOG_LINE_MAX, TAIL_BYTES } from "@/ops/daemon-log";

const dirP = fs.mkdtemp(path.join(os.tmpdir(), "daemon-log-"));
afterAll(async () => { await fs.rm(await dirP, { recursive: true, force: true }); });
const file = async (name: string, body: string | Buffer) => {
  const p = path.join(await dirP, name);
  await fs.writeFile(p, body);
  return p;
};

describe("readDaemonLogTail", () => {
  it("파일이 없으면 null · 비었거나 공백 줄뿐이면 null", async () => {
    expect(await readDaemonLogTail(path.join(await dirP, "없음.log"))).toBeNull();
    expect(await readDaemonLogTail(await file("empty.log", ""))).toBeNull();
    expect(await readDaemonLogTail(await file("blank.log", "\r\n  \r\n\r\n"))).toBeNull();
  });

  it("마지막 비어 있지 않은 줄 — CRLF·끝 빈 줄을 건너뛰고 앞뒤 공백을 걷는다", async () => {
    const p = await file("crlf.log", "[note-run a] 데몬 시작\r\n[note-run b] 신호 tick  \r\n\r\n");
    expect(await readDaemonLogTail(p)).toBe("[note-run b] 신호 tick");
  });

  it("끝 4KB만 읽는다 — 큰 파일의 마지막 줄 · 120자 넘으면 말줄임", async () => {
    const big = `${"앞 줄\n".repeat(5000)}[note-run z] 데몬 종료 — 코드 1 · 사유 ${"y".repeat(300)}\n`;
    expect(Buffer.byteLength(big)).toBeGreaterThan(TAIL_BYTES * 4);
    const got = await readDaemonLogTail(await file("big.log", big));
    expect(got).toHaveLength(LOG_LINE_MAX);
    expect(got!.startsWith("[note-run z] 데몬 종료 — 코드 1 · 사유 y")).toBe(true);
    expect(got!.endsWith("…")).toBe(true);
  });

  it("4KB 경계가 한글 글자 중간을 잘라도 마지막 줄은 온전하다", async () => {
    // 경계에 3바이트 글자가 걸리게 앞을 채운다 — 첫 조각의 깨진 글자는 마지막 줄이 아니므로 무관하다.
    const tail = "[note-run q] 마지막 줄 한글";
    const pad = "가".repeat(Math.ceil(TAIL_BYTES / 3) + 1);
    expect(await readDaemonLogTail(await file("utf8.log", `${pad}\n${tail}`))).toBe(tail);
  });
});
