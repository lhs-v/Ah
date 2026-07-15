/**
 * 백필: publication_date IS NULL이고 arxiv_id가 신형(YYMM.NNNN)인 논문을
 * arXiv ID에서 연월을 유도해 한 방 UPDATE.
 *
 * 실행: npx tsx --env-file=.env.local scripts/backfill-pubdate.mts
 */
import postgres from "postgres";

const client = postgres(process.env.DATABASE_URL!);

// 1. 대상 수 파악
const countRes = await client`
  SELECT COUNT(*) AS count
  FROM papers
  WHERE publication_date IS NULL
    AND arxiv_id IS NOT NULL
    AND arxiv_id ~ '^[0-9]{4}\\.[0-9]{4,5}$'
`;
const targetCount = Number(countRes[0].count);
console.log(`백필 대상: ${targetCount}편`);

if (targetCount === 0) {
  console.log("백필 대상 없음. 종료.");
  await client.end();
  process.exit(0);
}

// 2. 대상 예시 확인
const examples = await client`
  SELECT title, arxiv_id, publication_date
  FROM papers
  WHERE publication_date IS NULL
    AND arxiv_id IS NOT NULL
    AND arxiv_id ~ '^[0-9]{4}\\.[0-9]{4,5}$'
  LIMIT 10
`;
console.log("대상 예시:", JSON.stringify(examples.map((r) => ({ title: r.title, arxiv_id: r.arxiv_id })), null, 2));

// 3. 한 방 UPDATE — PostgreSQL 정규식으로 YYMM 추출 후 날짜 생성
// arxiv_id 패턴: ^(YY)(MM)\.\d{4,5}$
// substring(arxiv_id from 1 for 2) = YY, substring(arxiv_id from 3 for 2) = MM
const updateRes = await client`
  UPDATE papers
  SET publication_date = (
    '20' || substring(arxiv_id from 1 for 2) || '-'
         || substring(arxiv_id from 3 for 2) || '-01'
  )
  WHERE publication_date IS NULL
    AND arxiv_id IS NOT NULL
    AND arxiv_id ~ '^[0-9]{4}\\.[0-9]{4,5}$'
    AND substring(arxiv_id from 3 for 2)::int BETWEEN 1 AND 12
  RETURNING id, title, arxiv_id, publication_date
`;

console.log(`\n업데이트 완료: ${updateRes.length}편`);
console.log("업데이트 결과 (상위 10):", JSON.stringify(
  updateRes.slice(0, 10).map((r) => ({ title: r.title, arxiv_id: r.arxiv_id, publication_date: r.publication_date })),
  null, 2
));

await client.end();
