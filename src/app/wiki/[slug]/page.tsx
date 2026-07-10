import Link from "next/link";
import { eq } from "drizzle-orm";
import ReactMarkdown from "react-markdown";
import { db } from "@/db/client";
import { wikiPages, wikiLinks, papers } from "@/db/schema";
import { wikiLinksToMarkdown } from "@/wiki/render";
import { AttachPdf } from "./attach-pdf";

export const dynamic = "force-dynamic";

export default async function WikiPage(props: { params: Promise<{ slug: string }> }) {
  const { slug } = await props.params;
  const decoded = decodeURIComponent(slug);
  const [page] = await db.select().from(wikiPages).where(eq(wikiPages.slug, decoded));
  const backlinks = await db
    .select({ fromSlug: wikiLinks.fromSlug, title: wikiPages.title })
    .from(wikiLinks)
    .innerJoin(wikiPages, eq(wikiLinks.fromSlug, wikiPages.slug))
    .where(eq(wikiLinks.toSlug, decoded));

  // 연결된 논문에 PDF가 없으면 지정 업로드 UI를 노출한다 (fetch_pdf 영구 실패 시 수동 구제 통로).
  const attachable =
    page?.type === "paper" && page.paperId
      ? (await db.select().from(papers).where(eq(papers.id, page.paperId)))[0]
      : undefined;
  const showAttach = !!attachable && !attachable.pdfPath;

  return (
    <main style={{ maxWidth: 760, margin: "0 auto", padding: "1rem" }}>
      <Link href="/wiki" style={{ fontSize: 13 }}>← 위키 index</Link>
      {!page ? (
        <>
          <h1>{decoded}</h1>
          <p style={{ color: "#999" }}>아직 없는 페이지입니다. 관련 논문이 ingestion되면 생성될 수 있습니다.</p>
        </>
      ) : (
        <>
          <h1>{page.title}</h1>
          <p style={{ fontSize: 12, color: "#999" }}>
            {page.type} · 수정 {page.history.length}회 · 최근 {page.updatedAt.toISOString().slice(0, 10)}
          </p>
          {showAttach && attachable && <AttachPdf paperId={attachable.id} />}
          <article>
            <ReactMarkdown>{wikiLinksToMarkdown(page.content)}</ReactMarkdown>
          </article>
        </>
      )}
      {backlinks.length > 0 && (
        <section style={{ borderTop: "1px solid #ddd", marginTop: "2rem", paddingTop: "0.5rem" }}>
          <h3 style={{ fontSize: 15 }}>여기를 링크한 페이지</h3>
          <ul>
            {backlinks.map((b) => (
              <li key={b.fromSlug}>
                <Link href={`/wiki/${encodeURIComponent(b.fromSlug)}`}>{b.title}</Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
