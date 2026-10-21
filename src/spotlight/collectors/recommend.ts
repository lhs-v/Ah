/**
 * 수집기 — 이번 주 추천(weekly_pick, 2026-10-21 추천 스펙 §4 · 2묶음 C). 서재 안 발견 갈래의 끝(discovery.ts DISCOVERY_COLLECTORS).
 * 옛 수집 후보(gap — 서재 2편 이상이 인용하는 밖 논문 상위 10)를 대신한다: 인용 겹침은 추천의 원천 하나(빈틈)일 뿐이라 따로 카드를 내지 않고,
 * 추천 묶음 하나가 카드 한 장이 된다.
 *
 * 원천은 최신 추천 묶음(src/recommend/store.ts loadLatestBatch) 하나 — 홈 읽기 블록 "밖에서 이번 주"가 보이는 바로 그 묶음이다. 그 묶음에
 * 아직 처리 안 한 편(action null)이 있으면 한 장, 다 처리하면(또는 묶음이 없으면) 내지 않는다 → expireMissing이 닫는다. 키 = weekly_pick:<묶음 id>
 * (새 묶음 = 새 카드). 재료는 편 수·자리와 중심 종류별 수·남은 편 수·첫 편 제목·트리거(문장은 text.ts). 대상은 external(상세 페이지 없음 — 목적지 /recommend).
 * occurredAt = 묶음이 생긴 시각(반감기 없음 — kinds.ts) · 크기 = 남은 편 수(남은 일이 많을수록 크다) · actor "system" · 확인 가치 중립.
 */
import { loadLatestBatch, type PickRow } from "@/recommend/store";
import type { CardDraft, PayloadOf } from "@/spotlight/types";
import type { Collector } from "./ctx";

/** 확인 가치 — 추천은 측정값이 고른 것이라 검증 재료가 따로 없다(중립). */
const WEEKLY_PICK_VERIFY = 1.0;
const UNTITLED = "(제목 없음)";

/** 묶음의 행 → 카드 재료(순수 — 테스트가 직접 본다). 활용 자리는 이긴 중심의 종류로, 특수 자리(다른 방법·흐름)는 자리로 센다. */
export function weeklyPickPayload(rows: readonly Pick<PickRow, "slot" | "components" | "action" | "title" | "position">[], trigger: string): PayloadOf["weekly_pick"] {
  const p: PayloadOf["weekly_pick"] = {
    picks: rows.length, anchor: 0, topic: 0, recent: 0, behavior: 0, none: 0, otherMethod: 0, momentum: 0,
    open: rows.filter((r) => r.action == null).length,
    firstTitle: [...rows].sort((a, b) => a.position - b.position)[0]?.title || UNTITLED, trigger,
  };
  for (const r of rows) {
    if (r.slot === "other_method") p.otherMethod++;
    else if (r.slot === "momentum") p.momentum++;
    else {
      const k = r.components.centroidKind;
      if (k === "anchor_task" || k === "anchor_concept") p.anchor++;
      else if (k === "topic") p.topic++;
      else if (k === "recent") p.recent++;
      else if (k === "behavior") p.behavior++;
      else p.none++;
    }
  }
  return p;
}

export const weeklyPick: Collector = {
  name: "weekly_pick",
  kinds: ["weekly_pick"],
  async collect({ db }) {
    const latest = await loadLatestBatch(db);
    if (!latest || latest.rows.length === 0) return [];
    const payload = weeklyPickPayload(latest.rows, latest.batch.trigger);
    if (payload.open === 0) return []; // 다 처리했다 — 카드가 할 일을 했다
    const draft: CardDraft<"weekly_pick"> = {
      key: `weekly_pick:${latest.batch.id}`, kind: "weekly_pick", subjectKind: "external", subjectId: null, payload,
      href: "/recommend", anchorKey: null, occurredAt: latest.batch.createdAt, magnitudeRaw: payload.open,
      verify: WEEKLY_PICK_VERIFY, paperIds: [], actor: "system", subjectAlive: true,
    };
    return [draft];
  },
};
