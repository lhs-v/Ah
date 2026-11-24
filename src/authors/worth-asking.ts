/**
 * "사람에게 물을 만한 저자인가" — 잣대 한 벌(2026-11-24 사용자 "진행해줘" · 저자 스펙 §16.7 · 인박스 스펙 §2 author 행).
 *
 * 인박스 저자 흐름의 사람 차례 술어 셋(신원 AMBIGUOUS_AWAITING_USER · 지금 소속 AFFILIATION_AWAITING_USER · 같은 사람 PAIR_AWAITING_USER)만 이 잣대를 쓴다.
 * 검증기 선별(src/verify/author/select.ts)은 그대로다 — 기계는 서재 3편 이상 저자를 다 보고, 사람에게는 볼 만한 것만 묻는다.
 *
 * 잣대: 팀 보고서를 뺀 서재 논문이 WORTH_ASKING_MIN_PAPERS편 이상(같은 사람 후보는 두 저자를 합쳐서).
 *   팀 보고서 = 저자가 TEAM_REPORT_MIN_AUTHORS명 이상인 논문(DeepSeek-R1·V3 196–317명 · Gemini 1,342명 · Kimi · Gemma 기술 보고서). 한 조직의 보고서
 *   여러 편이 저자를 검증 문턱(3편)에 올리지만, 그런 저자는 S2 프로필이 갈라져 검증기가 맞추지 못하고 사람이 봐도 판단할 재료가 없다(11-24 실DB 감사:
 *   신원 모호 87명 중 83명 · 같은 사람 후보 129건 중 84건이 팀 보고서에만 나온다). 사람 관리를 늘리지 않는다는 앞선 결정(서재 3편 미만 저자는 사람이
 *   확인할 가치가 없다)을 팀 보고서까지 넓힌 것이다.
 *   문턱 3은 저자 엔티티 편입 문턱(AUTHOR_ENTITY_MIN_PAPERS)과 같은 수다 — 둘째 3을 두지 않는다.
 * 묻지 않은 일은 지워지지 않는다: 저자 페이지는 그대로("확인 전" 등)이고, /status 대기열 아래 한 줄이 종류마다 수를 보인다(src/ops/status-data.ts
 * authorNotAsked — 같은 술어의 반쪽 *_NOT_ASKED).
 *
 * 저자 수는 그 논문 저자 목록의 자리(paper_authors.position — S2 목록 번호 그대로, 같은 사람이 두 번 적혀 빠진 자리는 빈 번호로 남는다)로 센다:
 * TEAM_REPORT_MIN_AUTHORS번째 자리(0부터 세면 TEAM_REPORT_MIN_AUTHORS − 1)나 그 뒤에 누가 있으면 팀 보고서다. 행을 세는 것과 11-24 실DB 419편에서
 * 답이 같고, 논문마다 행을 모아 세는 것보다 질의가 절반 값이다(잣대 부질의만 6.3 → 3.5ms) — layout이 매 요청 인박스 수(src/inbox/counts.ts)를 부르므로
 * 싸야 한다. 실측 11-24(읽기 전용 · 같은 세션에서 옛 술어와 번갈아 11회 중앙값): 저자 수 질의 2.2 → 2.2ms(잣대가 먼저 걸러 상관 부질의를 덜 돈다) ·
 * 같은 사람 수 질의 2.7 → 1.7ms(NOT EXISTS 둘을 덜 돈다).
 * 부질의는 바깥 행을 보지 않는다(비상관) — Postgres가 질의마다 한 번 계산해 해시 집합으로 쓴다(신원·소속 OR도 같은 집합 하나를 나눠 쓴다).
 */
import { sql, type SQL } from "drizzle-orm";
import { AUTHOR_ENTITY_MIN_PAPERS, authorMergeCandidates, authors } from "@/db/schema";

/** 팀 보고서 — 저자가 이만큼 이상인 논문. 사람에게 물을 저자를 셀 때 이 논문은 세지 않는다. */
export const TEAM_REPORT_MIN_AUTHORS = 30;
/** 사람에게 물을 만한 저자의 서재 논문 수(팀 보고서 제외) — 저자 엔티티 편입 문턱과 같은 수. */
export const WORTH_ASKING_MIN_PAPERS = AUTHOR_ENTITY_MIN_PAPERS;

/** 팀 보고서 논문 id(비상관 — 저자 목록이 TEAM_REPORT_MIN_AUTHORS번째 자리까지 가는 논문). */
const TEAM_REPORT_PAPERS = sql`(select distinct wt.paper_id from paper_authors wt where wt.position >= ${TEAM_REPORT_MIN_AUTHORS - 1})`;

/** 팀 보고서를 뺀 서재 논문이 문턱 이상인 저자 id(비상관 — 질의마다 한 번 계산하는 해시 집합). */
const WORTH_ASKING_AUTHOR_IDS = sql`(
  select wa.author_id from paper_authors wa
  where wa.paper_id not in ${TEAM_REPORT_PAPERS}
  group by wa.author_id having count(*) >= ${WORTH_ASKING_MIN_PAPERS}
)`;

/** 사람에게 물을 만한 저자(authors 행 술어) · 그 반쪽(묻지 않고 둔 저자 — /status 한 줄의 재료). */
export const WORTH_ASKING_AUTHOR: SQL = sql`${authors.id} in ${WORTH_ASKING_AUTHOR_IDS}`;
export const NOT_WORTH_ASKING_AUTHOR: SQL = sql`${authors.id} not in ${WORTH_ASKING_AUTHOR_IDS}`;

/** 두 저자를 합쳐 팀 보고서를 뺀 서재 논문이 문턱 이상인 같은 사람 후보(author_merge_candidates id — 비상관). 두 쪽을 한 열로 펴 저자 행과 잇고
 *  후보마다 센다(같은 논문의 두 저자인 쌍은 후보가 아니라 합은 두 쪽 편수의 합이다 — 저자 스펙 §17.4). */
const WORTH_ASKING_PAIR_IDS = sql`(
  select ws.id from (
    select wc.id, wc.canonical_id as author_id from author_merge_candidates wc
    union all select wc.id, wc.absorbed_id from author_merge_candidates wc
  ) ws
  join paper_authors wa on wa.author_id = ws.author_id
  where wa.paper_id not in ${TEAM_REPORT_PAPERS}
  group by ws.id having count(*) >= ${WORTH_ASKING_MIN_PAPERS}
)`;

/** 사람에게 물을 만한 같은 사람 후보(author_merge_candidates 행 술어) · 그 반쪽. */
export const WORTH_ASKING_PAIR: SQL = sql`${authorMergeCandidates.id} in ${WORTH_ASKING_PAIR_IDS}`;
export const NOT_WORTH_ASKING_PAIR: SQL = sql`${authorMergeCandidates.id} not in ${WORTH_ASKING_PAIR_IDS}`;

/** 묻지 않고 둔 저자 일의 수(종류마다 — src/ops/status-data.ts authorNotAsked). */
export type NotAskedCounts = { identity: number; affiliation: number; pair: number };

/** /status 대기열 아래 한 줄(용어집 — 기관 스펙 §17.1). 다 0이면 null(줄을 세우지 않는다 — 묻지 않고 둔 것이 없다). 문턱 수는 위 상수에서. */
export function notAskedLine(n: NotAskedCounts): string | null {
  if (n.identity + n.affiliation + n.pair === 0) return null;
  return `사람에게 묻지 않고 둔 것 — 저자 ${TEAM_REPORT_MIN_AUTHORS}명 이상인 논문(팀 보고서)을 빼면 서재 논문이 ${WORTH_ASKING_MIN_PAPERS}편이 안 되는 저자(두 저자는 합쳐서): `
    + `신원 확인 ${n.identity}명 · 지금 소속 확인 ${n.affiliation}명 · 같은 사람인지 확인 ${n.pair}건`;
}
