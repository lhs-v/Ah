// 변경 소식(Events) 절 — paper_events(외부가 논문에 대해 알려온 것: 피인용 급증·문턱·게재)의 /status 미리보기. 줄은 드릴다운 /status/events와
// 같은 부품(change-log.tsx EventRows)이고, 재료(묶기·문구·시각)는 change-groups.ts가 만든다(2026-11-26 — 옛 EventLine·EventsTable은 서버가 줄마다
// 요소를 그려 드릴다운 이동이 끝나지 않는 일이 있었다 · change-groups.ts 머리주석).

import type { EventGroup } from "./change-groups";
import { EventRows } from "./change-log";
import { EVENTS_DAYS, SectionHead } from "./entity-feed";

/** /status의 변경 소식 절 — 최근 PREVIEW_ROWS줄(같은 논문·같은 소식은 한 줄) + "모두 보기 N →" /status/events. 0건이면 제목 + "없음". */
export function EventsSection(props: { groups: EventGroup[]; total: number }) {
  const { groups, total } = props;
  return (
    <section>
      <SectionHead
        title="변경 소식 (Events)"
        about={`최근 ${EVENTS_DAYS}일 동안 외부가 논문에 대해 알려온 것(피인용 급증·문턱·게재) — 중복 흡수 알림은 인박스 몫이라 뺀다.`}
        more={{ href: "/status/events", n: total }}
      />
      <EventRows groups={groups} />
    </section>
  );
}
