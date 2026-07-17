/**
 * citations rebuild 후 3편의 citing 쌍 실측
 * 실행: npx tsx --env-file=.env.local scripts/rebuild-and-check.mts
 */
import postgres from "postgres";

const client = postgres(process.env.DATABASE_URL!);

// 3편의 paper ID 확인
const targets = await client`
  SELECT id, title, arxiv_id, publication_date
  FROM papers
  WHERE arxiv_id IN ('2103.14030', '1810.04805', '2304.15004')
`;
console.log("대상 3편:", JSON.stringify(targets.map((r) => ({ title: r.title, pub: r.publication_date })), null, 2));

// rebuild API 호출
console.log("\nRebuild 중...");
const res = await fetch("http://localhost:3000/api/citations/rebuild", { method: "POST" });
const body = await res.json();
console.log("Rebuild 결과:", JSON.stringify(body, null, 2));

// 3편이 citing으로 참여하는 쌍 확인
const ids = targets.map((r) => r.id);
if (ids.length === 0) {
  console.log("대상 논문 없음");
  await client.end();
  process.exit(0);
}

const pairs = await client`
  SELECT c.citing_id, c.cited_id, c.status, c.tier,
         cp.title AS citing_title, cd.title AS cited_title
  FROM citations c
  JOIN papers cp ON cp.id = c.citing_id
  JOIN papers cd ON cd.id = c.cited_id
  WHERE c.citing_id = ANY(${ids}::uuid[])
  ORDER BY cp.title, cd.title
`;

console.log(`\n3편이 citing으로 만든 쌍: ${pairs.length}건`);
for (const p of pairs) {
  console.log(`  "${p.citing_title}" → "${p.cited_title}" [${p.status}/${p.tier}]`);
}

// 3편이 cited로 참여하는 쌍도 확인
const cited = await client`
  SELECT c.citing_id, c.cited_id, c.status, c.tier,
         cp.title AS citing_title, cd.title AS cited_title
  FROM citations c
  JOIN papers cp ON cp.id = c.citing_id
  JOIN papers cd ON cd.id = c.cited_id
  WHERE c.cited_id = ANY(${ids}::uuid[])
  ORDER BY cp.title, cd.title
`;
console.log(`\n3편이 cited로 참여하는 쌍: ${cited.length}건`);
for (const p of cited) {
  console.log(`  "${p.citing_title}" → "${p.cited_title}" [${p.status}/${p.tier}]`);
}

await client.end();
