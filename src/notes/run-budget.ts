/**
 * 러너 CLI 플래그 읽기 한 자리 — `--name <value>` 규약(순수).
 *
 * **플래그 이름을 src에서 읽는 이유**: 러너 본체(`scripts/note-run.ts`)는 import하면 main()이 돌아 테스트가
 * 못 부르므로, 읽기 규약이 거기 인라인이면 값 누락·위치 처리가 테스트 밖에 산다. 공급자 선택(`--provider` —
 * llm-provider.ts)이 이 함수를 쓴다(데몬의 `--once`·`--job`은 src/jobs/loop.ts parseRunnerArgs가 따로 읽는다).
 *
 * 역사: 이 파일은 회차 예산 3종(논문·개념·검증)을 실행 단계별로 해석하던 예산 해석기의 집이었다. 실행 구조
 * 리뉴얼(Task 10)에서 예산이 잡별 **시간당 상한**(job_policy.per_hour)으로 바뀌고 단계 CLI가 `--job <id>`로 은퇴해
 * 해석기는 사라졌다 — 파일 이름은 import 경로 안정(llm-provider.ts)을 위해 남긴다.
 */

/** argv에서 `--name <value>`를 읽는다(값이 없으면 null). */
export function readFlag(argv: readonly string[], name: string): string | null {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
}
