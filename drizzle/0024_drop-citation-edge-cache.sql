-- 07-18 단일 원천화: edges의 citation 파생 캐시 폐지 — 지도·계보가 citations를 직접 읽는다.
-- 잔존 캐시 행 정리(이중 링크 방지). enum 값 'citation'은 무해하게 남긴다(값 제거는 고위험 무익).
DELETE FROM "edges" WHERE "type" = 'citation';
