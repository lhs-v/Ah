// 2차 행(G-2c §4 홈 미니멀 재구성) — 1차 화면(읽기 큐+오늘의 하늘)을 넓히지 않는 접이식 강등면.
//   수납: 다음 읽기(자동 추천)·오늘의 회고(날짜 시드 1건)·내 Area 그리드·출처 이동·변경 소식·
//   수집 후보 Top3·최근 추가·인박스 잔량. 삭제가 아니라 강등 — 데이터 파이프는 전부 유지.
// native <details>로 접이식(JS 불필요) — 기본 접힘. 데이터는 서버가 홈 로더로 1방 로드해 전달.

import Link from "next/link";
import { CollectButton } from "../collect-button";
import type { HomeGap, HomeRecent, HomeHighlight, HomeArea } from "./home-data";
import type { NextReadItem } from "./next-read-card";
import type { VenueShift } from "@/insights/venue-shift";
import type { RecentEvent } from "@/events/paper-events";
import NextReadCard from "./next-read-card";
import RevisitBlock from "./revisit-card";
import AreaGrid from "./area-grid";
import VenueShiftCard from "./venue-shift-card";
import NewsCard from "./news-card";
import { withFrom } from "@/app/nav-back";

export default function SecondaryRow({
  gaps,
  recent,
  inbox,
  highlights,
  areas,
  nextRead,
  venueShift,
  slugOf,
  events,
}: {
  gaps: HomeGap[];
  recent: HomeRecent[];
  inbox: { classify: number; citations: number };
  highlights: HomeHighlight[];
  areas: HomeArea[];
  nextRead: NextReadItem[];
  venueShift: VenueShift;
  slugOf: Record<string, string>;
  events: RecentEvent[];
}) {
  const inboxTotal = inbox.classify + inbox.citations;
  return (
    <details
      style={{
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: 8,
        padding: "0.6rem 0.9rem",
      }}
    >
      <summary style={{ cursor: "pointer", fontSize: 13, color: "var(--muted)", listStyle: "revert" }}>
        더 보기 — 추천·회고·분야·출처·소식·정리
        {inboxTotal > 0 && <span style={{ color: "var(--accent-gold)" }}> · 인박스 {inboxTotal}</span>}
      </summary>
      {/* ① 다음 읽기(자동 추천 — 클라 미착수 필터) + 오늘의 회고(날짜 시드 1건) */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: 16,
          marginTop: 12,
        }}
      >
        <NextReadCard candidates={nextRead} />
        <RevisitBlock highlights={highlights} />
      </div>
      {/* ② 내 Area 그리드 · 출처 이동 · 변경 소식(기존 카드 그대로 — 강등 배치만) */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: 16,
          marginTop: 12,
        }}
      >
        <AreaGrid areas={areas} />
        <VenueShiftCard data={venueShift} slugOf={slugOf} />
        <NewsCard events={events} />
      </div>
      {/* ③ 더하고 정리하기(기존 2차 행동) */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: 16,
          marginTop: 12,
        }}
      >
        {/* 수집 후보 Top3(gaps) */}
        <div>
          <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 6 }}>수집 후보(빈틈) Top3</div>
          {gaps.length === 0 ? (
            <div style={{ fontSize: 12, color: "var(--muted)" }}>아직 없습니다</div>
          ) : (
            <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6 }}>
              {gaps.map((g, i) => (
                <li key={g.arxivId ?? i} style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                  <span
                    style={{
                      fontSize: 12,
                      color: "var(--text)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      flex: 1,
                      minWidth: 0,
                    }}
                    title={g.title ?? g.arxivId ?? ""}
                  >
                    {g.title ?? g.arxivId ?? "(제목 없음)"}
                  </span>
                  <span style={{ fontSize: 11, color: "var(--muted)", flex: "0 0 auto" }}>{g.citers}</span>
                  {g.arxivId && <CollectButton input={{ arxivId: g.arxivId, title: g.title }} />}
                </li>
              ))}
            </ul>
          )}
          <Link href={withFrom("/gaps", "/")} style={{ fontSize: 12, color: "var(--link)", display: "inline-block", marginTop: 6 }}>
            전체 빈틈 →
          </Link>
        </div>

        {/* 최근 추가 3 */}
        <div>
          <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 6 }}>최근 추가</div>
          {recent.length === 0 ? (
            <div style={{ fontSize: 12, color: "var(--muted)" }}>아직 없습니다</div>
          ) : (
            <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6 }}>
              {recent.map((p) => (
                <li key={p.id} style={{ minWidth: 0 }}>
                  <Link
                    href={withFrom(`/papers/${p.id}`, "/")}
                    style={{
                      fontSize: 12,
                      color: "var(--text)",
                      textDecoration: "none",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      display: "block",
                    }}
                    title={p.title}
                  >
                    {p.title}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Link href="/library" style={{ fontSize: 12, color: "var(--link)", display: "inline-block", marginTop: 6 }}>
            서재 →
          </Link>
        </div>

        {/* 인박스 잔량 */}
        <div>
          <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 6 }}>인박스 잔량</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ fontSize: 12, color: "var(--text)" }}>
              <Link href={withFrom("/inbox", "/")} style={{ color: "inherit", textDecoration: "none" }}>
                분류 대기 <span style={{ color: "var(--accent-gold)", fontWeight: 600 }}>{inbox.classify}</span> →
              </Link>
            </div>
            <div style={{ fontSize: 12, color: "var(--text)" }}>
              <Link href={withFrom("/reconcile", "/")} style={{ color: "inherit", textDecoration: "none" }}>
                인용 확인 <span style={{ color: "var(--accent-gold)", fontWeight: 600 }}>{inbox.citations}</span> →
              </Link>
            </div>
            <div style={{ fontSize: 12 }}>
              <Link href="/status" style={{ color: "var(--link)", textDecoration: "none" }}>
                운영 상태 →
              </Link>
            </div>
          </div>
        </div>
      </div>
    </details>
  );
}
