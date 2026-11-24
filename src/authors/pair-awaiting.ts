/**
 * "이 두 저자는 같은 사람인가?" 카드의 사람 차례 술어 한 벌(저자 스펙 §17.4) — 인박스 수(src/inbox/counts.ts)와 카드 로더(src/inbox/load-author.ts)가
 * 이 상수를 같이 쓴다. 카드 표(author_merge_candidates — 규칙이 돌 때마다 통째로 다시 쓰는 파생)의 행 중:
 *   두 행 모두 아직 합쳐지지 않았다 ∧ 둘 사이에 서 있는 판단(merged_into·distinct_from)이 없다 ∧ 사람에게 물을 만하다(두 저자를 합쳐 팀 보고서를 뺀
 *   서재 논문 3편 이상 — src/authors/worth-asking.ts · 2026-11-24).
 * 판단을 내리면 그 즉시 술어에서 빠지고(다음 규칙 회차를 기다리지 않는다), 되돌리면 다시 든다(카드 행은 다음 회차까지 그대로다).
 * 잣대에 못 미친 후보는 PAIR_NOT_ASKED(/status 한 줄 — src/ops/status-data.ts)로 센다 — 카드 표에서 지우지 않는다(규칙의 결과 그대로).
 */
import { and, sql } from "drizzle-orm";
import { authorMergeCandidates } from "@/db/schema";
import { NOT_WORTH_ASKING_PAIR, WORTH_ASKING_PAIR } from "./worth-asking";

const c = authorMergeCandidates;

/** 아직 판단이 서지 않은 후보(사람에게 물을지는 아래 두 술어가 가른다). */
const PAIR_UNRESOLVED = and(
  sql`not exists (select 1 from authors x where x.id in (${c.canonicalId}, ${c.absorbedId}) and x.merged_into_id is not null)`,
  sql`not exists (
    select 1 from entity_relations r
    where r.subject_kind = 'author' and r.kind in ('merged_into', 'distinct_from') and r.superseded_by is null
      and ((r.subject_id = ${c.canonicalId} and r.object_author_id = ${c.absorbedId})
        or (r.subject_id = ${c.absorbedId} and r.object_author_id = ${c.canonicalId}))
  )`,
)!;

export const PAIR_AWAITING_USER = and(PAIR_UNRESOLVED, WORTH_ASKING_PAIR)!;
/** 그 반쪽 — 묻지 않고 둔 같은 사람 후보. */
export const PAIR_NOT_ASKED = and(PAIR_UNRESOLVED, NOT_WORTH_ASKING_PAIR)!;
