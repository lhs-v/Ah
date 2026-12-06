/**
 * codex 설정 폴더(CODEX_HOME)의 위치 — 한 자리. 호출 명령 조립(llm-provider.ts)과 모델 목록 읽기(jobs/model-watch.ts)가 같은 계산을 쓴다.
 *
 * 호출자 환경에 CODEX_HOME이 이미 있으면 그대로 존중하고(사용자 설정 위치), 없으면 홈 밑 `.codex`다.
 * 구분자는 그 OS의 것으로 잇는다 — 역슬래시로 고정하면 POSIX에서 `/Users/x\.codex`라는 **한 이름**이 되어
 * codex가 엉뚱한 새 폴더를 홈으로 삼고 로그인을 못 찾는다(2026-11-11 Mac 이관). 홈 경로가 하나도 없으면(예약 작업 계정·컨테이너)
 * undefined — 문자열 조립이 "undefined\.codex"를 만들면 안 된다.
 */
export function codexHome(env: Record<string, string | undefined>, platform: string = process.platform): string | undefined {
  const isWin = platform === "win32";
  const homeBase = isWin ? (env.USERPROFILE ?? env.HOME) : (env.HOME ?? env.USERPROFILE);
  return env.CODEX_HOME ?? (homeBase ? `${homeBase}${isWin ? "\\" : "/"}.codex` : undefined);
}
