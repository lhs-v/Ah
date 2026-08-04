-- 우리 층을 컬럼에서 절 테이블로 이관하고 컬럼을 제거한다(2026-08-05).
-- 이관(INSERT)과 제거(DROP)는 **반드시 같은 파일**이어야 한다 — 파일이 나뉘면 그 사이에
-- "컬럼은 비었는데 절은 아직 안 채워진" 창이 열리고, 그 창에서 배포가 멈추면 값이 사라진다.
--
-- 실행 시점 실측(psql, 이 마이그레이션 작성 직전): methods 255행·tasks 86행 중
-- curated_description이 NULL 아닌 행 **0**. 그래도 조건부로 넣는 이유는 배포 직전에 값이
-- 생겨도 잃지 않기 위해서다(0행이면 INSERT가 0건 삽입하고 조용히 지나간다).
--
-- ON CONFLICT DO NOTHING인 이유: 같은 엔티티에 definition 절이 이미 있으면 **절이 이긴다**.
-- 절 테이블은 08-05부터 유일한 현행 저장소이고 컬럼은 아무도 읽지 않는 잔재라, 컬럼 값으로
-- 절을 덮으면 최신 글을 옛 글로 되돌리게 된다. (DO NOTHING이 없으면 PK 충돌로 마이그레이션이
-- 통째로 중단된다.)
INSERT INTO "entity_sections" ("entity_kind","entity_id","section_key","text","actor")
SELECT 'method', "id", 'definition', "curated_description", 'llm'
FROM "methods" WHERE "curated_description" IS NOT NULL AND btrim("curated_description") <> ''
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "entity_sections" ("entity_kind","entity_id","section_key","text","actor")
SELECT 'task', "id", 'definition', "curated_description", 'llm'
FROM "tasks" WHERE "curated_description" IS NOT NULL AND btrim("curated_description") <> ''
ON CONFLICT DO NOTHING;--> statement-breakpoint
ALTER TABLE "methods" DROP COLUMN "curated_description";--> statement-breakpoint
ALTER TABLE "tasks" DROP COLUMN "curated_description";
