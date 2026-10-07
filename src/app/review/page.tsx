import Link from "next/link";
import { db } from "@/db/client";
import { backLabel, backTarget, withFrom } from "@/app/nav-back";
import { NAV_TAB_HREFS } from "@/app/nav-tabs";
import { ACTION, tFull } from "@/app/terms";
import { loadReviewFeed } from "@/review/review-data";
import { fmtYmd } from "@/app/format-time";
// 깊이 읽기 화면(2026-10-07 통일 2묶음): 틀 864(1묶음이 올린 1120은 훑어 고르기 폭 — 회수는 인용문을 읽는 화면이라 읽기 틀)·
// 인용문·메모·해설 글 열 640·인용 본문 15/1.7. 카드(li)는 틀 전폭, 그 안의 글만 글 열.
import { FS, FS_BADGE, FS_READ, PAGE_PAD, READ_FRAME_W, READ_LINE_H, READ_MEASURE_W } from "@/app/home/home-scale";

export const dynamic = "force-dynamic";

const COLOR: Record<string, string> = {
  yellow: "#ffe14d",
  green: "#8ff08a",
  pink: "#ff9ecf",
  blue: "#8fc4ff",
};

function currentPath(paperId: string | null): string {
  return paperId ? `/review?paper=${encodeURIComponent(paperId)}` : "/review";
}

export default async function ReviewPage(props: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const searchParams = props.searchParams ? await props.searchParams : {};
  const paperId = typeof searchParams.paper === "string" ? searchParams.paper : null;
  const from = backTarget(searchParams.from, "/");
  const items = await loadReviewFeed(db, { paperId, limit: 48 });
  const selfPath = currentPath(paperId);

  return (
    <main style={{ maxWidth: READ_FRAME_W, margin: "0 auto", padding: PAGE_PAD }}>
      {!NAV_TAB_HREFS.includes(from) && (
        <p style={{ marginTop: 0, fontSize: FS[0] }}>
          <Link href={from} style={{ color: "var(--link)" }}>{backLabel(from)}</Link>
        </p>
      )}
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <h1 style={{ margin: 0 }}>{tFull("review")}</h1>
          <p style={{ margin: "4px 0 0", fontSize: FS[0], color: "var(--muted)" }}>
            남겨둔 하이라이트와 메모를 다시 보고, 필요하면 원문으로 돌아갑니다.
          </p>
        </div>
        {/* 필터 해제 — ?from은 **원 발신처**를 그대로 물려준다(/inbox 해제 링크와 같은 규약).
            selfPath를 넘기면 해제 후 복귀가 자기 자신으로 접혀 발신처를 잃는다. */}
        {paperId && <Link href={withFrom("/review", from)} style={{ color: "var(--link)", fontSize: FS[0] }}>전체 기억 보기 →</Link>}
      </div>

      {items.length === 0 ? (
        <p style={{ marginTop: 28, color: "var(--muted)" }}>
          아직 회수할 하이라이트가 없습니다. 원문에서 문장을 드래그해 하이라이트를 남겨 보세요.
        </p>
      ) : (
        <ol style={{ listStyle: "none", margin: "24px 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 12 }}>
          {items.map((item) => (
            <li key={item.id} style={{ borderLeft: `3px solid ${COLOR[item.color] ?? COLOR.yellow}`, background: "var(--surface)", borderRadius: 6, padding: "12px 14px" }}>
              <blockquote style={{ margin: 0, maxWidth: READ_MEASURE_W, fontSize: FS_READ, lineHeight: READ_LINE_H, color: "var(--text)" }}>
                “{item.selectedText}”
              </blockquote>
              <div style={{ display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap", marginTop: 8, fontSize: FS[0] }}>
                <Link href={withFrom(`/papers/${item.paperId}#hl-${item.id}`, selfPath)} style={{ color: "var(--link)", textDecoration: "none" }}>
                  {item.paperTitle} · p.{item.page} · {ACTION.openPaper}
                </Link>
                <span style={{ color: "var(--muted)" }}>{fmtYmd(item.createdAt)}</span>
              </div>
              {item.comment && (
                <div style={{ marginTop: 10, maxWidth: READ_MEASURE_W, padding: "8px 10px", borderRadius: 5, background: "rgba(0,0,0,.14)", color: "var(--text)", fontSize: FS[0], lineHeight: 1.55 }}>
                  <span style={{ color: "var(--muted)", fontSize: FS_BADGE, marginRight: 6 }}>내 메모</span>{item.comment}
                </div>
              )}
              {item.answers.length > 0 && (
                <div style={{ marginTop: 10, maxWidth: READ_MEASURE_W, display: "flex", flexDirection: "column", gap: 8 }}>
                  {item.answers.map((answer) => (
                    <div key={answer.id} style={{ padding: "8px 10px", borderRadius: 5, background: "rgba(93,192,168,.08)", fontSize: FS[0], lineHeight: 1.55 }}>
                      <div style={{ color: "var(--muted)", fontSize: FS_BADGE, marginBottom: 3 }}>
                        {answer.question === "[해설]" ? "AI 해설" : "AI 질문"} · {answer.provider}/{answer.model}
                      </div>
                      <div style={{ whiteSpace: "pre-wrap" }}>{answer.answer}</div>
                    </div>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </main>
  );
}
