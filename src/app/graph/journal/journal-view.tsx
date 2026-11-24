/**
 * 관측 일지 한 화면(머리 · 읽는 법 · 수 줄 · 범례 · 두루마리) — 데이터는 page.tsx가 읽어 넘긴다(렌더 테스트가 이 컴포넌트를 바로 그린다).
 * 서버 렌더만(클라 JS 없음).
 */
import Link from "next/link";
import type { Journal } from "@/journal/sessions";
import { backLabel } from "@/app/nav-back";
import { tFull } from "@/app/terms";
import { CONTENT_MAX_W, FS, FS_BADGE, GAP, PAGE_PAD } from "@/app/home/home-scale";
import JournalScroll from "./journal-scroll";
import { JOURNAL_CSS, Legend, MAP_LINE, READING_LINE } from "./journal-ui";

/** 수 줄 — "세션 N · 별 N · 다시 본 별 N · 아직 못 찾은 별 N(· 서재 밖 논문 N편)". 다시 본 별은 서로 다른 논문 수, 재관측 횟수는 title.
 *  서재 밖 논문(arXiv에 없는 논문 — 2026-11-24)은 못 찾은 별에 세지 않고 따로 적는다(있을 때만). */
export function countLine(j: Journal): { text: string; title: string } {
  const t = j.totals;
  return {
    text: `세션 ${j.sessions.length} · 별 ${t.stars} · 다시 본 별 ${t.revisitedStars} · 아직 못 찾은 별 ${t.unresolved}${t.outside > 0 ? ` · 서재 밖 논문 ${t.outside}편` : ""}`,
    title: `별 = 서재 논문(처음 들어온 세션에 한 번) · 다시 본 별 = 다른 질문이 다시 가리킨 논문(재관측 ${t.revisits}회) · 못 찾은 별 = 포착했지만 논문을 얻지 못한 ref`
      + " · 서재 밖 논문 = 대화에서 다뤘지만 arXiv에 없는 논문(Semantic Scholar 확인 — 서재는 arXiv 논문만 들인다)",
  };
}

export default function JournalView({ journal, open, back }: { journal: Journal; open: string | null; back: string }) {
  const counts = countLine(journal);
  return (
    <main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD, display: "flex", flexDirection: "column", gap: GAP.inner }}>
      <style>{JOURNAL_CSS}</style>
      <div>
        <Link href={back} style={{ fontSize: FS[0], color: "var(--link)", textDecoration: "none" }}>{backLabel(back)}</Link>
        <h1 style={{ marginBottom: GAP.inner }}>{tFull("journal")}</h1>
        <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>{READING_LINE}</p>
        <p className="jr-map-note" style={{ fontSize: FS_BADGE, color: "var(--muted)", margin: `${GAP.inner / 2}px 0 0` }}>{MAP_LINE}</p>
        <p className="jr-counts" title={counts.title} style={{ fontSize: FS_BADGE, color: "var(--muted)", margin: `${GAP.inner / 2}px 0 0` }}>{counts.text}</p>
      </div>
      <Legend journal={journal} />
      <JournalScroll journal={journal} open={open} />
    </main>
  );
}
