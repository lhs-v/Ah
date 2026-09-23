/**
 * 단위 억제 기억 — 잡마다 한 벌(설계 §3 "단위 실패 → 그 단위 억제").
 *
 * 왜 필요한가: 한 단위씩 도는 러너는 선별이 결정론이라, 결정적으로 실패하는 top-1이 매 판정마다 다시
 * 뽑힌다(구 run-verify의 R2 논증 — "예산을 1씩 쪼개면 실패한 top-1이 매 호출 다시 뽑힌다"). 그래서
 * 실패한 단위를 지수 백오프로 잠시 빼 둔다. 규칙·만료는 notes/failure-cooldown.ts(순수) 그대로다.
 *
 * 왜 모듈 상태인가: JobCtx(데몬이 조립)에 칸을 늘리지 않고, 데몬 프로세스 한 벌의 "예의"로 둔다 — 재시작하면
 * 한 번 더 해 보는 것이 맞다(failure-cooldown 헤더와 같은 판단). 잡마다 따로 두는 이유는 키 공간이 달라서다
 * (note·suggest = 논문 id · enrich = `kind:id` · verify = `name/label`) — 같은 논문이 note에서 실패해도
 * suggest 큐의 그 논문은 굶기지 않는다.
 * 비우는 자리(데몬): `run:<id>` 수동 신호 → clearUnitCooldowns(id) · `resume:<provider>` → clearUnitCooldowns().
 * 한도(blocked)는 여기 오지 않는다 — 대상 탓이 아니라 공급자의 벽이다.
 */
import { NOTE_RUNNER_FAIL_COOLDOWN_MS } from "@/db/schema";
import { createFailureCooldown, type FailureCooldown } from "@/notes/failure-cooldown";
import type { JobId } from "@/jobs/ids";

const books = new Map<JobId, FailureCooldown>();

export function unitCooldown(job: JobId): FailureCooldown {
  let book = books.get(job);
  if (book === undefined) {
    book = createFailureCooldown(NOTE_RUNNER_FAIL_COOLDOWN_MS);
    books.set(job, book);
  }
  return book;
}

/** job을 주면 그 잡만, 없으면 전부 — 실패 횟수도 0으로(사람이 "지금 다시"라고 했다). */
export function clearUnitCooldowns(job?: JobId): void {
  if (job === undefined) {
    for (const book of books.values()) book.clear();
    return;
  }
  books.get(job)?.clear();
}
