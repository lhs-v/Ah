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
--
-- actor='llm'인 이유(추정이라 근거를 남긴다): curated_description에 **값을 쓰는 코드 경로는
-- 존재한 적이 없다** — 컬럼은 0036에서 생겨 읽는 쪽만 붙었다 떨어졌고 실측은 내내 0행이었다.
-- 그래서 이 INSERT가 실제로 옮길 행이 생긴다면 그건 사람이 psql로 직접 넣은 것일 텐데, 그
-- provenance를 여기서 가릴 방법이 없다. 둘 중 덜 위험한 쪽을 고른 것이다: actor는 화면이
-- "내가 수정"/"LLM 생성"을 표시하는 값이라(schema.ts entity_sections.actor), 'user'로 넣으면
-- 사용자가 **자기가 쓰지 않은 글을 자기 것으로 오인**한다. 'llm'이면 최악이 "내가 쓴 글이 LLM
-- 생성으로 표시됨"이고, 그건 눈에 띄고 고칠 수 있다.
-- ⚠ 'user'가 더 안전해 보이는 직관에 주의: Pass D 게이트는 actor가 아니라 **locked_at 하나**다
-- (schema.ts 같은 블록). 이 INSERT는 locked_at을 채우지 않으므로 어느 값을 넣든 Pass D가 덮을
-- 수 있다 — 'user'는 보호를 주지 않으면서 오인만 만든다.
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
