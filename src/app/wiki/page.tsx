import Link from "next/link";
import { asc, desc } from "drizzle-orm";
import { db } from "@/db/client";
import { wikiPages, activityLog } from "@/db/schema";

export const dynamic = "force-dynamic";

const TYPE_LABEL: Record<string, string> = { paper: "논문", concept: "개념", entity: "엔티티" };

export default async function WikiIndex() {
  // 목록에는 본문(content)이 필요 없다 — 페이지가 커져도 index 로드는 가볍게
  const pages = await db
    .select({ id: wikiPages.id, slug: wikiPages.slug, title: wikiPages.title, type: wikiPages.type })
    .from(wikiPages)
    .orderBy(asc(wikiPages.slug));
  const logs = await db.select().from(activityLog).orderBy(desc(activityLog.createdAt)).limit(20);

  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: "1rem" }}>
      <div style={{ fontSize: 13 }}>
        <a href="/">← 라이브러리</a>
        <a href="/graph" style={{ marginLeft: 12 }}>그래프 →</a>
        <a href="/timeline" style={{ marginLeft: 12 }}>타임라인 →</a>
      </div>
      <h1>위키</h1>
      {pages.length === 0 && <p>아직 위키 페이지가 없습니다. 논문 ingestion이 완료되면 자동으로 생깁니다.</p>}
      {(["concept", "entity", "paper"] as const).map((type) => {
        const group = pages.filter((p) => p.type === type);
        if (group.length === 0) return null;
        return (
          <section key={type}>
            <h2 style={{ fontSize: 18 }}>{TYPE_LABEL[type]} ({group.length})</h2>
            <ul>
              {group.map((p) => (
                <li key={p.id}>
                  <Link href={`/wiki/${encodeURIComponent(p.slug)}`}>{p.title}</Link>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <section>
        <h2 style={{ fontSize: 18 }}>최근 활동</h2>
        <ul style={{ fontSize: 13, color: "#555" }}>
          {logs.map((l) => (
            <li key={l.id}>
              {l.createdAt.toISOString().slice(0, 16).replace("T", " ")} — {l.detail}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
