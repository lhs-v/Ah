CREATE TABLE "paper_tab_visits" (
	"paper_id" uuid NOT NULL,
	"tab" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"first_visited_at" timestamp NOT NULL,
	"last_visited_at" timestamp NOT NULL,
	CONSTRAINT "paper_tab_visits_paper_id_tab_pk" PRIMARY KEY("paper_id","tab")
);
--> statement-breakpoint
-- 수기 백필(2026-11-26 — 인용 맥락 쓰임 점검 ①): 홈 "남들은 어떻게 쓰나" 카드 키를 행 id에서 문장 해시로(src/spotlight/collectors/reading.ts).
--   옛 키 paper_reception:<논문>:<paper_reception 행 id>는 인용 맥락을 다시 받을 때마다(지우고 새로 넣기 — 새 id) 같은 문장을 새 카드로 만들어 본 기록이
--   0으로 돌아갔다(11-26 실측: 같은 논문·같은 문장 90묶음, 그중 27묶음에 본 기록). 새 키 = paper_reception:<subject_id>:<payload.text의 sha256 앞 8자>
--   — payload.text가 수집기가 해시하는 바로 그 문장이라 수집기 summaryHash와 같은 값이다(다음 회차 upsert가 이 행을 그대로 잇는다).
--   같은 새 키가 여러 장이면 한 장만 남긴다: 숨김(dismissed) > active > expired(같으면 늦게 갱신된 것 → id) — 남는 카드의 재료·목적지·일어난 시각은
--   그 카드의 것이고, 본 횟수는 합 · 마지막 본/누른 시각은 늦은 쪽 · 생긴 시각은 이른 쪽으로 모은다. 문장이 없는 행(없어야 한다)은 건드리지 않는다.
WITH k AS (
  SELECT "id", "status", "updated_at", "seen_count", "last_seen_at", "clicked_at", "created_at",
    'paper_reception:' || "subject_id"::text || ':' || left(encode(sha256(convert_to("payload" ->> 'text', 'UTF8')), 'hex'), 8) AS "new_key"
  FROM "spotlight_cards" WHERE "kind" = 'paper_reception' AND "payload" ->> 'text' IS NOT NULL AND "subject_id" IS NOT NULL
), ranked AS (
  SELECT "id", "new_key", row_number() OVER (
    PARTITION BY "new_key" ORDER BY CASE "status" WHEN 'dismissed' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, "updated_at" DESC, "id"
  ) AS "rn" FROM k
), agg AS (
  SELECT "new_key", sum("seen_count")::int AS "seen_count", max("last_seen_at") AS "last_seen_at", max("clicked_at") AS "clicked_at", min("created_at") AS "created_at"
  FROM k GROUP BY "new_key"
)
UPDATE "spotlight_cards" AS c SET "seen_count" = agg."seen_count", "last_seen_at" = agg."last_seen_at", "clicked_at" = agg."clicked_at", "created_at" = agg."created_at"
FROM ranked JOIN agg ON agg."new_key" = ranked."new_key"
WHERE c."id" = ranked."id" AND ranked."rn" = 1;
--> statement-breakpoint
DELETE FROM "spotlight_cards" AS c USING (
  SELECT "id", row_number() OVER (
    PARTITION BY 'paper_reception:' || "subject_id"::text || ':' || left(encode(sha256(convert_to("payload" ->> 'text', 'UTF8')), 'hex'), 8)
    ORDER BY CASE "status" WHEN 'dismissed' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, "updated_at" DESC, "id"
  ) AS "rn"
  FROM "spotlight_cards" WHERE "kind" = 'paper_reception' AND "payload" ->> 'text' IS NOT NULL AND "subject_id" IS NOT NULL
) AS d
WHERE c."id" = d."id" AND d."rn" > 1;
--> statement-breakpoint
UPDATE "spotlight_cards" SET "key" = 'paper_reception:' || "subject_id"::text || ':' || left(encode(sha256(convert_to("payload" ->> 'text', 'UTF8')), 'hex'), 8)
WHERE "kind" = 'paper_reception' AND "payload" ->> 'text' IS NOT NULL AND "subject_id" IS NOT NULL;
