/**
 * S2 관문의 프로세스 사이 몫(2026-11-25 사용자 "S2 429 — 파편화되지 않게 개선"). S2 키 한도는 "초당 1회, 모든 엔드포인트 합산"인데 같은 키를
 * 웹 서버(인입 워커)·잡 데몬(수확 잡)·스크립트가 함께 쓴다. 프로세스마다 따로 1초를 지키면 둘이 겹칠 때 합이 한도를 넘는다(11-25 199편 인입 날
 * 웹 쪽 429 153건). 모든 S2 요청이 지나는 한 곳(semantic-scholar.ts s2Serial)이 이 잠금을 쥐고 보내고, 응답 뒤 간격만큼 더 쥐었다가 놓는다 —
 * 어느 프로세스가 보내든 다음 요청은 그 간격 뒤에 나간다.
 *
 * 잠금 = 세션 advisory lock(키 S2_GATE_LOCK_KEY · 7101 잡 데몬 · 7102 PDF 다시 받기)을 **전용 연결**(reserve)에서 — 풀 연결에 걸면 그 연결이 반환되는
 * 순간 조용히 풀린다(scripts/note-run.ts와 같은 이유). 연결은 이 관문만 쓰는 작은 풀(max 1)이고 5초 쉬면 닫는다(스크립트가 끝에서 붙잡히지 않게).
 * DB가 없거나(테스트 · DATABASE_URL 없음) 잠금을 못 잡으면 null — S2 요청은 프로세스 안 줄만으로 간다(DB 고장이 S2 요청을 막지 않는다).
 * 기다림 상한 lock_timeout 2분 — 잠금을 쥔 프로세스가 멈춰도 영원히 서지 않는다(넘으면 null로 간다). 프로세스가 죽으면 세션과 함께 잠금도 풀린다.
 */
import postgres from "postgres";
import { PG_CONNECTION } from "@/db/pg-options";

export const S2_GATE_LOCK_KEY = 7103;
const LOCK_WAIT = "120s";

export type S2GateLease = { release: () => Promise<void> };

// Next dev HMR이 모듈을 다시 평가해도 연결이 늘지 않게 globalThis에 둔다(src/db/client.ts와 같은 이유).
const g = globalThis as unknown as { __s2GateSql?: ReturnType<typeof postgres> };
function gateSql(): ReturnType<typeof postgres> {
  g.__s2GateSql ??= postgres(process.env.DATABASE_URL!, { max: 1, idle_timeout: 5, connection: PG_CONNECTION, onnotice: () => {} });
  return g.__s2GateSql;
}

let warned = false;

/** 프로세스 사이 S2 잠금을 쥔다(앞 프로세스가 놓을 때까지 기다린다). 못 쥐면 null — 프로세스 안 줄만으로 간다. */
export async function acquireS2Gate(): Promise<S2GateLease | null> {
  if (process.env.VITEST || !process.env.DATABASE_URL) return null;
  let held: Awaited<ReturnType<ReturnType<typeof postgres>["reserve"]>> | null = null;
  try {
    held = await gateSql().reserve();
    await held`select set_config('lock_timeout', ${LOCK_WAIT}, false)`;
    await held`select pg_advisory_lock(${S2_GATE_LOCK_KEY})`;
  } catch (e) {
    held?.release();
    if (!warned) {
      warned = true;
      console.warn(`[s2-gate] 프로세스 사이 S2 관문을 못 잡았다 — 이 프로세스 안 줄만으로 간다: ${String(e).slice(0, 160)}`);
    }
    return null;
  }
  const lease = held;
  return {
    release: async () => {
      try {
        await lease`select pg_advisory_unlock(${S2_GATE_LOCK_KEY})`;
      } catch {
        // 연결이 끊겼으면 세션과 함께 잠금도 이미 풀렸다
      } finally {
        lease.release();
      }
    },
  };
}
