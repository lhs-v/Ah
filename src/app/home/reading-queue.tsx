"use client";

// 읽기 큐(G-2c §4 → G-3 G 장면형 → 인박스 여정 §6.3) — 홈 '읽기' 블록의 본체.
//   2단: Pinned(queueState='pinned') / Later(queueState='later').
//   New(pending_entry) 절은 폐지 — 도착은 여정 큐(정리 블록)가 통째로 가진다(D8). 구 ArrivalRows
//   (지도 입장 체크리스트)도 함께 사라졌다: 지도 입장은 이제 분류 확인이 겸한다(§3.3).
//   G-3 G(박스 폐지): 카드 껍데기(배경·테두리) 없이 타이포 위계만 — 섹션명 FS_BADGE 대문자 muted,
//   행 FS[0](옛 15 — 홈 목록 행과 같은 본문 단, 4묶음), 이어읽기 제목 한 줄만 FS[1]. 행 hover에만 옅은 배경(.rq-row) — 배경 별밭 위에 텍스트가 직접 놓인다.
//   이어읽기(구 ContinueCard 흡수): reading-store(localStorage) 최근 1건을 큐 최상단 행으로 —
//   mounted 가드로 하이드레이션 불일치 방지. 각 행 진행률(%)도 클라에서 결합.
//   행 액션: Pinned/Later 토글 = 공용 QueueStateButtons(서재와 같은 PATCH API).

import { useEffect, useState } from "react";
import Link from "next/link";
import { latestReading, loadProgress } from "@/viewer/reading-store";
import { withFrom } from "@/app/nav-back";
import { t } from "@/app/terms";
import { PaperMetaLine } from "@/app/ui";
import QueueStateButtons from "@/app/queue-state-buttons";
import type { HomeQueueItem } from "./home-data";
import { FS, FS_BADGE } from "@/app/home/home-scale";

type Continue = { paperId: string; title: string; percent: number } | null;

export default function ReadingQueue({
  pinned,
  later,
  titles,
  recentFallback,
}: {
  pinned: HomeQueueItem[];
  later: HomeQueueItem[];
  titles: Record<string, string>;
  recentFallback: { id: string; title: string } | null;
}) {
  const [mounted, setMounted] = useState(false);
  const [cont, setCont] = useState<Continue>(null);
  // 행 진행률(%): mount 후 reading-store 1회 조회(paperId → percent). 미착수는 맵에 없음.
  const [percentOf, setPercentOf] = useState<Record<string, number>>({});

  useEffect(() => {
    setMounted(true);
    const r = latestReading();
    if (r && titles[r.paperId]) {
      setCont({ paperId: r.paperId, title: titles[r.paperId], percent: Math.round(r.ratio * 100) });
    }
    const map: Record<string, number> = {};
    for (const it of [...pinned, ...later]) {
      const p = loadProgress(it.id);
      if (p) map[it.id] = Math.round(p.ratio * 100);
    }
    setPercentOf(map);
  }, [titles, pinned, later]);

  const empty = pinned.length === 0 && later.length === 0;

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* 행 hover 배경(옅게) — 인라인 style로는 :hover가 안 되므로 지역 클래스 1개. */}
      <style>{`.rq-row:hover { background: rgba(255,255,255,0.045); }`}</style>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        {/* G-3 용어: 섹션명·단 이름=t(영어 Base, terms.ts) — 안내문은 한국어 유지. */}
        <span style={{ fontSize: FS_BADGE, textTransform: "uppercase", letterSpacing: 0.8, color: "var(--muted)" }}>
          {t("readingQueue")}
        </span>
      </div>

      {/* 이어읽기(구 ContinueCard 흡수): 최근 읽던 1편 + 진행 바. mount 전엔 자리만(하이드레이션 안정). */}
      {mounted && cont && (
        <Link
          href={withFrom(`/papers/${cont.paperId}`, "/")}
          className="rq-row"
          style={{ textDecoration: "none", color: "inherit", display: "flex", flexDirection: "column", gap: 6, padding: "5px 8px", margin: "0 -8px", borderRadius: 6 }}
        >
          <div style={{ fontSize: FS[1], fontWeight: 600, lineHeight: 1.35 }}>{cont.title}</div>
          <div style={{ height: 6, borderRadius: 999, background: "var(--border)", overflow: "hidden" }}>
            <div style={{ width: `${cont.percent}%`, height: "100%", background: "var(--link)" }} />
          </div>
          <div style={{ fontSize: FS[0], color: "var(--muted)" }}>{cont.percent}% · 이어읽기 →</div>
        </Link>
      )}

      {/* Pinned(주력) / Later(나중에) — queueState 사람 판단 행. */}
      {pinned.length > 0 && (
        <div>
          <SectionLabel text={t("queuePinned")} />
          <QueueRows items={pinned} state="pinned" percentOf={mounted ? percentOf : {}} />
        </div>
      )}
      {later.length > 0 && (
        <div>
          <SectionLabel text={t("queueLater")} />
          <QueueRows items={later} state="later" percentOf={mounted ? percentOf : {}} />
        </div>
      )}

      {mounted && !cont && empty && (
        <div style={{ fontSize: FS[0], color: "var(--muted)" }}>
          아직 큐가 비어 있습니다 —{" "}
          <Link href="/library" style={{ color: "var(--link)" }}>서재에서 [{t("queuePinned")}]·[{t("queueLater")}]로 담아 보세요</Link>
          {recentFallback && (
            <>
              {" "}· 또는{" "}
              <Link href={withFrom(`/papers/${recentFallback.id}`, "/")} style={{ color: "var(--link)" }}>
                최근 추가 1편 시작하기 →
              </Link>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function SectionLabel({ text }: { text: string }) {
  // G-3 G 타이포 위계: 섹션명 11px 대문자 muted(박스 없는 리스트의 유일한 구획 신호).
  return (
    <div style={{ fontSize: FS_BADGE, textTransform: "uppercase", letterSpacing: 0.8, color: "var(--muted)", margin: "2px 0 4px" }}>
      {text}
    </div>
  );
}

function QueueRows({
  items,
  state,
  percentOf,
}: {
  items: HomeQueueItem[];
  state: "pinned" | "later";
  percentOf: Record<string, number>;
}) {
  return (
    <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 2 }}>
      {items.map((it) => {
        const pct = percentOf[it.id];
        const hasMeta = it.first != null || it.year != null || it.venue != null;
        const hasSecondLine = hasMeta || it.highlights > 0 || pct != null;
        return (
          // 행 레이아웃(G-3 3라운드 — 제목만으론 판단 불가 지적): 2줄 —
          //   1줄: 제목(유동) · (향후 "정리 노트 있음" 뱃지 자리 — §7 이음매, 액션 왼쪽
          //        flex 0 0 auto 슬롯. 지금은 미구현) · 큐 액션.
          //   2줄: [1저자 외 N명 · 연도 · 출처](서재 행과 같은 PaperMetaLine) · ✎하이라이트 N · 진행 %.
          // G-3 G: 행 FS[0] + hover에만 옅은 배경(.rq-row) — 박스 없는 리스트의 행 어포던스.
          <li key={it.id} className="rq-row" style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0, padding: "5px 8px", margin: "0 -8px", borderRadius: 6 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
              <Link
                href={withFrom(`/papers/${it.id}`, "/")}
                title={it.title}
                style={{
                  fontSize: FS[0],
                  fontWeight: state === "pinned" ? 600 : 400,
                  color: "var(--text)",
                  textDecoration: "none",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  flex: 1,
                  minWidth: 0,
                }}
              >
                {it.title}
              </Link>
              <QueueStateButtons paperId={it.id} state={state} />
            </div>
            {hasSecondLine && (
              <div style={{ display: "flex", alignItems: "baseline", gap: 6, minWidth: 0 }}>
                <span style={{ flex: 1, minWidth: 0, overflow: "hidden" }}>
                  <PaperMetaLine first={it.first} authorCount={it.authorCount} year={it.year} venue={it.venue} org={null} />
                </span>
                {it.highlights > 0 && (
                  <span style={{ fontSize: FS_BADGE, color: "var(--muted)", flex: "0 0 auto" }} title={`하이라이트 ${it.highlights}개`}>
                    ✎{it.highlights}
                  </span>
                )}
                {pct != null && (
                  <span style={{ fontSize: FS_BADGE, color: "var(--muted)", flex: "0 0 auto" }} title="읽기 진행">
                    {pct}%
                  </span>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
