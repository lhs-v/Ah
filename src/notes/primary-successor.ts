/**
 * 주 태스크 승계 규칙(2026-09-20 자동 분류 리뷰 1, #2) — 순수 함수.
 *
 * 왜 필요한가: 주 태스크는 자동으로 정해지므로(CWC 첫 태스크 → 노트 연결 제안의 첫 태스크) 그
 * 자동 링크를 사람이 [빼기]로 되돌리면 **primary가 한 행도 없는 논문**이 생긴다. 그 논문은 지도
 * 섹터를 잃고(query2 primaryTaskSlug·⌘K 주 태스크 매칭이 primary 행을 읽는다 — 앵커 소속은 벡터라 무관) 화면 어디에도 "왜 빈칸인가"가
 * 안 나온다. 그래서 빼는 그 트랜잭션 안에서 남은 링크 중 하나가 자리를 잇는다.
 *
 * 순위는 harvest-cwc의 primary 우선순위와 같은 어휘다: **cwc > manual > note_auto**. 수확이 들고 온
 * 정본 태스크가 첫 후보이고, 사람 승인(manual)이 다음, 자동 링크(note_auto)가 마지막이다.
 * (harvest의 manual > cwc는 "재수확이 사람 결정을 덮지 않는다"는 다른 질문에 대한 답이라 순서가
 *  다르다 — 여기는 "아무도 없을 때 누가 대신 서는가"이고, 그 자리엔 정본이 먼저다.)
 *
 * 동순위 tie-break는 **taskId 오름차순**이다. paper_tasks에는 created_at이 없어 "먼저 생긴 행"을
 * 관측할 방법이 없다(컬럼 추가는 마이그레이션 — 이번 범위 밖). 임의의 한 행을 고르는 대신 결정론만
 * 보장한다: 같은 입력이면 어느 드라이버·어느 실행에서도 같은 후보가 선다.
 */
import { cmpStr } from "@/lib/cmp";

/** 링크 한 행 몫의 승계 재료(표 전체가 아니라 판단에 쓰는 두 칸만). */
export type PrimaryCandidate = { taskId: string; source: string };

const SOURCE_RANK: Record<string, number> = { cwc: 0, manual: 1, note_auto: 2 };
/** 모르는 source는 맨 뒤 — 어휘가 늘어도 "아는 것이 먼저"라는 뜻은 유지된다. */
const rankOf = (source: string) => SOURCE_RANK[source] ?? 99;

/** 남은 링크들 중 주 태스크를 이을 하나. 링크가 없으면 null(만들어 주지 않는다). */
export function pickSuccessorPrimary(rows: PrimaryCandidate[]): PrimaryCandidate | null {
  if (rows.length === 0) return null;
  return [...rows].sort((a, b) => rankOf(a.source) - rankOf(b.source) || cmpStr(a.taskId, b.taskId))[0];
}
