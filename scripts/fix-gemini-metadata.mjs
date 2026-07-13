// Gemini(arXiv 2312.11805) 메타데이터 일회성 수동 해소 (2026-07-13).
// 배경: S2에 이 레코드가 404라 metadata 스텝의 S2 매칭이 영구 실패(needs_review 정지).
// arXiv API(공식·무인증)에서 제목·초록·저자·출판일을 받아 결정론으로 채우고 파이프라인을 재개한다.
import fs from "node:fs";
import postgres from "postgres";

const PAPER_ID = "808db7e4-0b3d-4675-b6dd-07e4c3c6c201";
const ARXIV_ID = "2312.11805";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^"|"$/g, "")]),
);
const sql = postgres(env.DATABASE_URL, { max: 1 });

const xml = await (await fetch(`https://export.arxiv.org/api/query?id_list=${ARXIV_ID}`)).text();
const entry = xml.split("<entry>")[1]?.split("</entry>")[0];
if (!entry) throw new Error("arXiv entry 없음");
const pick = (tag) => entry.split(`<${tag}>`)[1]?.split(`</${tag}>`)[0]?.replace(/\s+/g, " ").trim() ?? null;
const title = pick("title");
const abstract = pick("summary");
const published = pick("published")?.slice(0, 10) ?? null; // YYYY-MM-DD
const authorNames = [...entry.matchAll(/<name>([^<]+)<\/name>/g)].map((m) => m[1].trim()).filter(Boolean);
if (!title || !abstract || authorNames.length === 0) throw new Error("arXiv 파싱 실패");
console.log("arXiv:", title, "|", published, "| 저자", authorNames.length, "명 | 초록", abstract.length, "자");

await sql.begin(async (tx) => {
  await tx`update papers set title=${title}, abstract=${abstract}, publication_date=${published}, status='ready' where id=${PAPER_ID}`;
  for (const [i, name] of authorNames.entries()) {
    const [a] = await tx`insert into authors (name) values (${name}) on conflict (name) do update set name=excluded.name returning id`;
    await tx`insert into paper_authors (paper_id, author_id, position) values (${PAPER_ID}, ${a.id}, ${i}) on conflict do nothing`;
  }
  // 내가 앞서 넣은 metadata 재시도 잡 제거 — 실행되면 S2 404로 다시 needs_review로 되돌린다
  await tx`delete from ingest_jobs where paper_id=${PAPER_ID} and step='metadata' and status='pending'`;
  // 남은 파이프라인 재개(embed→reception(s2 없음 스킵)→references(스킵)→graph→wiki(동결 no-op))
  await tx`insert into ingest_jobs (paper_id, step) values (${PAPER_ID}, 'embed')`;
});
const [p] = await sql`select status, length(abstract) la, publication_date from papers where id=${PAPER_ID}`;
const [n] = await sql`select count(*) n from paper_authors where paper_id=${PAPER_ID}`;
console.log("DB 반영:", p.status, "| 초록", p.la, "자 |", p.publication_date, "| 저자행", n.n);
await sql.end();
