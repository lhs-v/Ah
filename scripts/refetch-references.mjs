// S2 references 전량 재수집 — intents[]·isInfluential 백필 (스펙 §2.4·§2.8). 1.1s 페이싱(키 1rps).
// 사용: node scripts/refetch-references.mjs
import fs from "node:fs";
import postgres from "postgres";

const env = Object.fromEntries(
  fs.readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^"|"$/g, "")]),
);
const sql = postgres(env.DATABASE_URL, { max: 1 });
const KEY = env.S2_API_KEY ?? "";

const rows = await sql`select id, s2_id from papers where s2_id is not null`;
let ok = 0, empty = 0, fail = 0;
for (const p of rows) {
  try {
    const res = await fetch(
      `https://api.semanticscholar.org/graph/v1/paper/${p.s2_id}/references?fields=intents,isInfluential,citedPaper.paperId,citedPaper.externalIds,citedPaper.title,citedPaper.year,citedPaper.authors,citedPaper.citationCount,citedPaper.openAccessPdf&limit=1000`,
      { headers: KEY ? { "x-api-key": KEY } : {} },
    );
    if (!res.ok) throw new Error(`S2 ${res.status}`);
    const data = (await res.json())?.data ?? [];
    const items = data
      .filter((r) => r?.citedPaper?.paperId || r?.citedPaper?.externalIds?.ArXiv)
      .map((r) => ({
        paper_id: p.id,
        cited_s2_id: r.citedPaper?.paperId ?? null,
        cited_arxiv_id: r.citedPaper?.externalIds?.ArXiv ?? null,
        intent: r.intents?.[0] ?? null,
        intents: Array.isArray(r.intents) ? r.intents : [],
        is_influential: !!r.isInfluential,
        // §2.3 실체 필드
        cited_title: r.citedPaper?.title ?? null,
        cited_year: typeof r.citedPaper?.year === "number" ? r.citedPaper.year : null,
        // 상위 3인 이름 배열 — sql.json 필수(intents와 동일 규칙, 이중 인코딩 방지)
        cited_authors: (r.citedPaper?.authors ?? []).map((a) => a?.name).filter(Boolean).slice(0, 3),
        cited_citation_count: r.citedPaper?.citationCount ?? null,
        cited_open_access_pdf_url: r.citedPaper?.openAccessPdf?.url ?? null,
        cited_doi: r.citedPaper?.externalIds?.DOI ?? null,
      }));
    await sql.begin(async (tx) => {
      await tx`delete from paper_references where paper_id = ${p.id}`;
      for (const it of items) {
        // sql.json 필수 — JS 문자열을 jsonb 파라미터로 넘기면 postgres-js가 문자열 자체를 JSON 직렬화해
        // 이중 인코딩("[\"methodology\"]")이 된다 (2026-07-14 실측 사고: 5,464행 문자열 저장 → UPDATE로 수리).
        await tx`insert into paper_references (paper_id, cited_s2_id, cited_arxiv_id, intent, intents, is_influential,
                   cited_title, cited_year, cited_authors, cited_citation_count, cited_open_access_pdf_url, cited_doi)
                 values (${it.paper_id}, ${it.cited_s2_id}, ${it.cited_arxiv_id}, ${it.intent}, ${sql.json(it.intents)}, ${it.is_influential},
                   ${it.cited_title}, ${it.cited_year}, ${sql.json(it.cited_authors)}, ${it.cited_citation_count}, ${it.cited_open_access_pdf_url}, ${it.cited_doi})`;
      }
    });
    items.length === 0 ? empty++ : ok++;
  } catch (e) {
    fail++;
    console.error(p.id, String(e));
  }
  await new Promise((r) => setTimeout(r, 1100));
}
console.log(`재수집: 데이터 ${ok} · 빈 응답 ${empty}(S2 커버리지 공백 — 예상 ~10) · 실패 ${fail}`);
await sql.end();
