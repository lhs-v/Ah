ALTER TABLE "paper_notes" ADD COLUMN "pass_b_version" text;--> statement-breakpoint
-- 무손 백필(수기 추가 — drizzle 생성분은 위 ALTER 한 줄뿐).
-- 기존 노트는 Pass A/B가 하나의 PROMPT_VERSION으로 **함께** 돌아 만들어졌다. 그러니 "이 노트를 처리한
-- B 버전"은 그 노트의 prompt_version과 같다(하드코딩 대신 열을 복사하는 이유 — 낡은 A 버전 노트는
-- 낡은 B 버전으로 정직하게 남는다). 백필하지 않으면 전 행이 NULL이라 다음 틱에 Pass B가 전편
-- 재실행된다(구독 소모 + 인박스 중복 제안). 이 백필이 있어야 컬럼 도입이 동작상 무손이 된다.
-- 같은 파일에 두는 이유는 원자성 — drizzle-kit migrate는 파일 단위로 트랜잭션을 걸어, 컬럼이
-- NULL로 노출된 상태에서 러너 틱이 끼어드는 창이 생기지 않는다(별도 파일이면 그 창이 열린다).
UPDATE "paper_notes" SET "pass_b_version" = "prompt_version" WHERE "pass_b_version" IS NULL;