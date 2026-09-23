/**
 * 데몬 채널(note_runner) 신호 어휘 — 파서와 조립기 한 벌(실행 구조 리뉴얼 스펙 §3).
 *
 * 왜 따로 두나: 신호 문자열은 **프로세스 경계를 넘는 계약**이다. 보내는 쪽(ingest 큐의 도착 알림,
 * /api/jobs의 [지금 실행]·[재개])과 듣는 쪽(데몬)이 서로 다른 프로세스라, 한쪽에서 철자를 바꾸면
 * tsc도 테스트도 모른 채 신호가 조용히 버려진다. 그래서 문자열을 만드는 곳(formatSignal)과 읽는 곳
 * (parseSignal)을 한 파일에 두고 왕복 테스트로 묶는다.
 *
 * 어휘 넷:
 *   paper_ready:<uuid>  논문 도착. id는 판정에 쓰지 않는다 — 무엇을 할지는 note 잡의 hasWork가 DB로
 *                       다시 센다(페이로드 id만 믿으면 같은 창에 준비된 다른 논문이 밀린다). 그래도
 *                       형식은 검사한다: 오타 페이로드를 신호로 삼지 않는다.
 *   run:<jobId>         사람의 [지금 실행]. jobId는 JOB_IDS 정본에 있어야 한다 — 은퇴한 잡 이름이
 *                       들어오면 거부한다(구버전 송신자가 조용히 먹히지 않게).
 *   resume:<provider>   공급자 수동 재개. 정지가 공급자별이라 재개도 공급자별이다.
 *   tick                내부 60분 타이머의 깨우기. 채널로 와도 해가 없다(재판정 한 번일 뿐).
 * 그 밖(접두 없는 구 어휘 포함)은 null — 호출부가 로그만 남기고 무시한다. 대소문자·공백을 관대하게
 * 받지 않는 이유도 같다: 송신자는 formatSignal 한 곳이라 다르게 생긴 문자열은 곧 고장 신호다.
 */
import { isJobId, type JobId } from "@/jobs/ids";
import { LLM_PROVIDERS, type LlmProvider } from "@/db/schema";

export type Signal =
  | { kind: "paper_ready"; paperId: string }
  | { kind: "run"; jobId: JobId }
  | { kind: "resume"; provider: LlmProvider }
  | { kind: "tick" };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 잡 id 가드는 T1의 isJobId 한 벌(T7 [id] 라우트 검증과 같은 함수 — 두 벌 방지, 코디네이터 R4).
const isProvider = (v: string): v is LlmProvider => (LLM_PROVIDERS as readonly string[]).includes(v);

/** 접두 뒤 나머지. 접두가 아니면 null(빈 문자열 ≠ null — "접두는 맞고 값이 비었다"를 가른다). */
function after(payload: string, prefix: string): string | null {
  return payload.startsWith(prefix) ? payload.slice(prefix.length) : null;
}

export function parseSignal(payload: string): Signal | null {
  if (payload === "tick") return { kind: "tick" };
  const paperId = after(payload, "paper_ready:");
  if (paperId != null) return UUID_RE.test(paperId) ? { kind: "paper_ready", paperId } : null;
  const jobId = after(payload, "run:");
  if (jobId != null) return isJobId(jobId) ? { kind: "run", jobId } : null;
  const provider = after(payload, "resume:");
  if (provider != null) return isProvider(provider) ? { kind: "resume", provider } : null;
  return null;
}

/** 채널에 싣는 문자열 — 송신자는 전부 이 함수를 거친다(리터럴을 흩지 않는다). */
export function formatSignal(s: Signal): string {
  switch (s.kind) {
    case "paper_ready": return `paper_ready:${s.paperId}`;
    case "run": return `run:${s.jobId}`;
    case "resume": return `resume:${s.provider}`;
    case "tick": return "tick";
  }
}
