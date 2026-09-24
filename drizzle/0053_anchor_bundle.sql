CREATE TABLE "anchors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"def_vector" jsonb,
	"def_model" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "anchors_kind_entity_uq" ON "anchors" USING btree ("kind","entity_id");
--> statement-breakpoint
-- cleanup(0053) classify_inbox 구 kind 5값 행 삭제(스펙 §2). 이 kind들의 생산은 인박스 여정(§6.1)과 2026-09-20 결정으로
--   이미 끊겼고, 승인 요청은 /api/classify가 400으로 거절해 왔다. 남은 행은 화면 어디에도 안 나오는 고아다(실측 2026-09-24:
--   unclassified_paper rejected 25행). note_area_suggest 거절 행은 노트 프롬프트 거절 피드에서도 빠진다(area 제안
--   자체가 폐지 — 스펙 §2). TS enum을 3값으로 좁히는 일과 my_areas·task_area_map DROP은 소비처가 걷힌 뒤 T9의 0054가 한다(R7).
DELETE FROM "classify_inbox" WHERE "kind" IN ('unmapped_task', 'unclassified_paper', 'split_proposal', 'merge_proposal', 'note_area_suggest');
