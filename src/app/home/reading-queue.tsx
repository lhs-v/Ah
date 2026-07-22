"use client";

// 읽기 큐(G-2c §4) — 홈 특징 키(최상단 1열). "다음에 뭘 읽지?"를 한 카드로.
//   3단: 새로 도착(pending_entry — 구 도착 라운지 흡수, ArrivalRows 재사용) /
//        주력(queueState='pinned') / 나중에(queueState='later').
//   이어읽기(구 ContinueCard 흡수): reading-store(localStorage) 최근 1건을 큐 최상단 행으로 —
//   mounted 가드로 하이드레이션 불일치 방지. 각 행 진행률(%)도 클라에서 결합.
//   행 액션: 주력/나중에 토글 = 공용 QueueStateButtons(서재와 같은 PATCH API).

import { useEffect, useState } from "react";
import Link from "next/link";
import { latestReading, loadProgress } from "@/viewer/reading-store";
import { withFrom } from "@/app/nav-back";
import { t } from "@/app/terms";
import QueueStateButtons from "@/app/queue-state-buttons";
import { ArrivalRows } from "./arrival-card";
import type { PendingEntryItem } from "@/onboarding/readiness";
import type { HomeQueueItem } from "./home-data";

type Continue = { paperId: string; title: string; percent: number } | null;

export default function ReadingQueue({
  pendingEntry,
  pinned,
  later,
  titles,
  recentFallback,
}: {
  pendingEntry: PendingEntryItem[];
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

  const empty = pendingEntry.length === 0 && pinned.length === 0 && later.length === 0;

  return (
    <section
      style={{
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: 8,
        padding: "0.8rem 0.9rem",
        display: "flex",
        flexDirection: "column",
        gap: 10,
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        {/* G-3 용어: 섹션명·단 이름=t(영어 Base, terms.ts) — 부가 설명은 한국어 유지. */}
        <strong style={{ fontSize: 14 }}>{t("readingQueue")}</strong>
        <span style={{ fontSize: 12, color: "var(--muted)" }}>다음에 볼 것</span>
        {pendingEntry.length > 0 && (
          <span style={{ marginLeft: "auto", fontSize: 12, color: "var(--accent-gold)" }}>{t("queueNew")} {pendingEntry.length}편</span>
        )}
      </div>

      {/* 이어읽기(구 ContinueCard 흡수): 최근 읽던 1편 + 진행 바. mount 전엔 자리만(하이드레이션 안정). */}
      {mounted && cont && (
        <Link
          href={withFrom(`/papers/${cont.paperId}`, "/")}
          style={{ textDecoration: "none", color: "inherit", display: "flex", flexDirection: "column", gap: 6 }}
        >
          <div style={{ fontSize: 15, fontWeight: 600, lineHeight: 1.35 }}>{cont.title}</div>
          <div style={{ height: 6, borderRadius: 999, background: "var(--border)", overflow: "hidden" }}>
            <div style={{ width: `${cont.percent}%`, height: "100%", background: "var(--link)" }} />
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>{cont.percent}% · 이어읽기 →</div>
        </Link>
      )}

      {/* 새로 도착: pending_entry 체크리스트 행(도착 라운지 흡수 — ArrivalRows 그대로). */}
      {pendingEntry.length > 0 && (
        <div>
          <SectionLabel text={t("queueNew")} />
          <ArrivalRows items={pendingEntry} />
        </div>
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
        <div style={{ fontSize: 13, color: "var(--muted)" }}>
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
  return <div style={{ fontSize: 11, color: "var(--muted)", letterSpacing: 0.3, margin: "2px 0 4px" }}>{text}</div>;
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
    <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6 }}>
      {items.map((it) => (
        // 행 레이아웃: 제목(유동) · [진행 %] · (향후 "정리 노트 있음" 뱃지 자리 — §7 이음매,
        // 액션 왼쪽 flex 0 0 auto 슬롯으로 붙는다. 지금은 미구현) · 큐 액션.
        <li key={it.id} style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <Link
            href={withFrom(`/papers/${it.id}`, "/")}
            title={it.title}
            style={{
              fontSize: 14,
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
          {percentOf[it.id] != null && (
            <span style={{ fontSize: 11, color: "var(--muted)", flex: "0 0 auto" }} title="읽기 진행">
              {percentOf[it.id]}%
            </span>
          )}
          <QueueStateButtons paperId={it.id} state={state} />
        </li>
      ))}
    </ul>
  );
}
