/**
 * 데몬 로그 꼬리(2026-10-25 후속 5) — logs/notes-run.log의 마지막 비어 있지 않은 줄 하나. /status/jobs 데몬 칸(view.ts loadDaemonView)과
 * 홈 경보(alerts.ts 데몬 정지)가 "멈춘 데몬이 마지막으로 무슨 말을 했나"를 보이는 재료다 — 맥박이 끊긴 것만으로는 왜 멈췄는지 몰랐다
 * (10-25 16:29 종료 코드 0xC0000409: 화면은 "데몬 정지"뿐이었다).
 *
 * 서버 전용(node:fs) — 클라 컴포넌트는 DaemonView.stop.lastLog 문자열만 본다. 파일 끝 TAIL_BYTES만 읽는다(로그는 최대 5MB까지 자란다 —
 * scripts/run-hidden.vbs 회전). 끝 바이트에서 자른 첫 줄은 UTF-8 글자가 중간에서 잘렸을 수 있지만, 마지막 줄만 쓰므로 그 줄이 4KB보다
 * 길 때만 앞머리가 깨진다(대체 문자는 지운다). 파일이 없으면 null(데몬을 한 번도 숨김 실행으로 띄우지 않은 설치).
 */
import fs from "node:fs/promises";
import path from "node:path";

/** run-hidden.vbs가 데몬 stdout·stderr를 남기는 자리(projectDir\logs\notes-run.log). 웹 서버의 작업 디렉터리 = 프로젝트 루트. */
export const DAEMON_LOG_PATH = path.join(process.cwd(), "logs", "notes-run.log");
/** 끝에서 읽는 양. */
export const TAIL_BYTES = 4096;
/** 화면에 싣는 마지막 줄의 상한(글자). 넘으면 말줄임표. */
export const LOG_LINE_MAX = 120;

/** 파일 끝 TAIL_BYTES에서 마지막 비어 있지 않은 줄(LOG_LINE_MAX자, 넘으면 "…"). 파일이 없거나 비었으면 null. 그 밖의 읽기 실패는 던진다
 *  (호출부가 격리한다 — 화면 한 칸 때문에 데몬 칸 전체를 잃지 않게). */
export async function readDaemonLogTail(file: string = DAEMON_LOG_PATH): Promise<string | null> {
  let h: fs.FileHandle;
  try {
    h = await fs.open(file, "r");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
  try {
    const { size } = await h.stat();
    const len = Math.min(size, TAIL_BYTES);
    if (len === 0) return null;
    const buf = Buffer.alloc(len);
    await h.read(buf, 0, len, size - len);
    const lines = buf.toString("utf8").replace(/�/g, "").split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim();
      if (line !== "") return line.length > LOG_LINE_MAX ? `${line.slice(0, LOG_LINE_MAX - 1)}…` : line;
    }
    return null;
  } finally {
    await h.close();
  }
}
