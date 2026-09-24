-- retire(0054) 내 Area 층 은퇴(앵커 묶음 R7). 소비처는 T8까지 전부 앵커 로더(src/anchors/load.ts)로 옮겨졌다 — 소속은
--   anchors 표 + 읽기 시 계산이라 이 두 표의 값은 이전하지 않는다(파생 사본 금지). 자식(task_area_map → my_areas FK) 먼저,
--   CASCADE 없이: 예상 밖 의존이 생겼으면 조용히 끌려 지워지지 말고 적용이 실패해야 한다.
DROP TABLE "task_area_map";--> statement-breakpoint
DROP TABLE "my_areas";