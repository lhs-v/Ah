"use client";

// /inbox = 여정 큐(스펙 §6.1) — "아직 안 끝난 논문 목록" + 한 편 모드.
// 처리하면 행이 다음 단계로 바뀌거나 사라진다: 클라 낙관 제거 + router.refresh()(서버 재조회)로
// 두 벌을 맞춘다. 카드 데이터는 서버가 **한 편분만** 실어 준다(journey-view.ts 도크).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { backLabel, backLinkRedundant, backTarget, withFrom } from "@/app/nav-back";
import { NAV_TAB_HREFS } from "@/app/nav-tabs";
import { tFull } from "@/app/terms";
import OpsNextQueue from "@/app/ops-next-queue";
import JourneyCard from "@/app/journey/journey-card";
import { useJourneyKeys } from "@/app/journey/journey-keys";
import { STAGE_LABEL } from "@/app/journey/card-style";
import type { JourneyQueue } from "@/journey/queue";
import type { JourneyCardData } from "@/journey/card-data";
import { nextFocusAfterDone, reconcileDoneIds, type JourneyView } from "./journey-view";
import { fmtYmd } from "@/app/format-time";

const day = (d: Date) => fmtYmd(new Date(d)); // 로컬 날짜(감사 A72 — UTC 자르기는 KST 새벽 행을 전날로 보였다)

export default function JourneyQueueClient({
  view, queue, card,
}: { view: JourneyView; queue: JourneyQueue; card: JourneyCardData | null }) {
  const router = useRouter();
  // ?from= 규약(W2-1) — 마운트 후 window 1회 시딩(useSearchParams Suspense 경계 회피, 구 인박스와 동일).
  const [back, setBack] = useState("/");
  useEffect(() => {
    setBack(backTarget(new URLSearchParams(window.location.search).get("from"), "/"));
  }, []);
  // 인박스 내부 이동(?paper·?mode·?expand·목록으로)에도 받은 from을 이어 붙인다(audit A92 — 전엔 한 번 움직이면 복귀처를 잃었다).
  // back이 폴백("/")이면 싣지 않는다. 시딩 전(SSR·첫 렌더)엔 "/"라 서버·클라 첫 결과가 같다.
  const keep = useCallback((href: string) => (back === "/" ? href : withFrom(href, back)), [back]);
  // 낙관 제거 — 방금 처리한 논문은 서버 재조회 전에도 줄에서 빠진다.
  const [doneIds, setDoneIds] = useState<string[]>([]);
  const items = useMemo(() => queue.items.filter((i) => !doneIds.includes(i.paperId)), [queue.items, doneIds]);
  const focusIndex = view.mode === "focus" ? view.index : -1;
  // 한 편 모드에서 방금 끝낸 논문이 서 있던 자리 — 서버 재조회분이 도착하면 그 자리로 이어 간다.
  const pendingFocusRef = useRef<number | null>(null);
  const onDone = (paperId: string) => {
    setDoneIds((xs) => (xs.includes(paperId) ? xs : [...xs, paperId]));
    if (view.mode === "focus") pendingFocusRef.current = focusIndex;
    router.refresh();
  };

  // 서버 재조회분(새 queue.items)이 도착한 순간에만 돈다 — router.refresh()는 클라 상태를 보존하므로
  // 화해를 여기서 하지 않으면 ① 전진한 논문이 doneIds에 갇혀 목록에서 영구히 사라지고(뱃지와 갈린다)
  // ② 한 편 모드가 논문을 끝낼 때마다 index -1로 끊긴다(연속 처리 불가). 둘 다 §6.1 위반.
  useEffect(() => {
    setDoneIds((xs) => (xs.length === 0 ? xs : reconcileDoneIds(xs, queue.items)));
    const lastIndex = pendingFocusRef.current;
    if (lastIndex === null) return;
    pendingFocusRef.current = null;
    const nextId = nextFocusAfterDone(queue.items, lastIndex);
    // replace: 처리한 편은 뒤로가기 이력에 남기지 않는다(돌아가도 이미 끝난 카드다).
    router.replace(keep(nextId ? `/inbox?paper=${encodeURIComponent(nextId)}` : "/inbox"));
  }, [queue.items, router, keep]); // keep은 마운트 시딩 때 한 번 바뀐다 — 그때는 pendingFocusRef가 비어 곧바로 끝난다
  const go = useCallback((delta: number) => {
    if (focusIndex < 0) return;
    const next = queue.items[focusIndex + delta];
    if (next) router.push(keep(`/inbox?paper=${encodeURIComponent(next.paperId)}`));
  }, [focusIndex, queue.items, router, keep]);
  // Enter = 지금 보고 있는 카드의 기본 버튼(§6.1). 기본 행동은 단계마다 다르므로(재해소·맞음·확인)
  // 화면이 그것을 흉내 내지 않는다 — 카드가 자기 첫 버튼에 붙여 준 ref를 눌러 준다.
  // 버튼이 없는 카드(본문 없는 복구 카드)에서는 ref가 비어 있어 Enter가 아무 일도 하지 않는다.
  const primaryActionRef = useRef<HTMLButtonElement | null>(null);
  // 핸들러 객체를 useMemo로 고정한다(M-7). useJourneyKeys의 effect 의존성이 이 객체라, 매 렌더
  // 새 리터럴을 주면 keydown 리스너가 렌더마다 떼였다 붙는다 — 타이핑 중(“왜 보는가” 한 줄 등)
  // 상태 갱신이 잦은 화면이라 그 비용이 그대로 드러나고, 떼고 붙는 사이에 눌린 키가 샐 수 있다.
  const keyHandlers = useMemo(() => ({
    onNext: () => { if (view.mode === "focus") go(1); },
    onPrev: () => { if (view.mode === "focus") go(-1); },
    onConfirm: () => { if (view.mode === "focus") primaryActionRef.current?.click(); },
    onExit: () => { if (view.mode === "focus") router.push(keep("/inbox")); },
  }), [view.mode, go, router, keep]);
  useJourneyKeys(keyHandlers);

  const ackNotice = async (paperId: string, eventId: string) => {
    await fetch(`/api/papers/${paperId}/events/ack`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ eventId }),
    }).catch(() => null);
    router.refresh();
  };

  return (
    <main style={{ maxWidth: 820, margin: "0 auto", padding: "1rem" }}>
      {!backLinkRedundant(back, NAV_TAB_HREFS) && (
        <p style={{ fontSize: 13, marginTop: 0 }}>
          <Link href={back} style={{ color: "var(--link)" }}>{backLabel(back)}</Link>
        </p>
      )}
      <h1 style={{ marginTop: 0, marginBottom: 4 }}>{tFull("inbox")}</h1>

      {queue.absorbedNotices.map((n) => (
        <p key={n.eventId} style={{ fontSize: 12, color: "var(--muted)", margin: "6px 0" }}>
          같은 논문이 이미 있어 흡수했습니다 — {n.title ?? "(제목 없음)"}({day(n.uploadedAt)} 업로드){" "}
          <button type="button" onClick={() => ackNotice(n.paperId, n.eventId)}
            style={{ fontSize: 11, color: "var(--link)", background: "none", border: "none", cursor: "pointer" }}>
            닫기
          </button>
        </p>
      ))}

      {view.mode === "focus" ? (
        <>
          <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0 }}>
            {focusIndex >= 0 && `${focusIndex + 1} / ${queue.items.length} · `}
            키: j 다음 · k 이전 · Enter 확인 · Esc 목록으로{" "}
            <Link href={keep("/inbox")} style={{ color: "var(--link)" }}>목록으로</Link>
          </p>
          {card && card.stage !== "done" ? (
            <JourneyCard data={card} variant="focus" from="/inbox" onDone={onDone} primaryActionRef={primaryActionRef} />
          ) : (
            <p style={{ color: "var(--muted)" }}>이 논문은 정리가 끝났습니다.</p>
          )}
          {focusIndex >= 0 && queue.items[focusIndex + 1] && (
            <p style={{ fontSize: 12 }}>
              <Link href={keep(`/inbox?paper=${encodeURIComponent(queue.items[focusIndex + 1].paperId)}`)} style={{ color: "var(--link)" }}>
                다음 편 →
              </Link>
            </p>
          )}
        </>
      ) : (
        <>
          <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0 }}>
            {items.length > 0 ? (
              <>
                남은 {items.length}편 ·{" "}
                <Link href={keep("/inbox?mode=focus")} style={{ color: "var(--link)" }}>차례로 처리 →</Link>
              </>
            ) : (
              <>
                정리할 것이 없습니다 — 도착한 논문이 모두 제자리를 찾았습니다. <OpsNextQueue currentHref="/inbox" />
              </>
            )}
          </p>
          {items.map((it) => (
            <section key={it.paperId} style={{ borderTop: "1px solid var(--border)", padding: "8px 0" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: 11, color: "var(--accent-gold)", fontWeight: 600 }}>{STAGE_LABEL[it.stage]}</span>
                <Link href={withFrom(`/papers/${it.paperId}`, "/inbox")}
                  style={{ fontSize: 14, color: "var(--link)", textDecoration: "none", flex: "1 1 200px", minWidth: 0 }}>
                  {it.title ?? "(제목 없음)"}
                </Link>
                <span style={{ fontSize: 11, color: "var(--muted)" }}>{day(it.createdAt)}</span>
                {view.expandedPaperId !== it.paperId && (
                  <Link href={keep(`/inbox?expand=${encodeURIComponent(it.paperId)}`)} style={{ fontSize: 11, color: "var(--link)" }}>
                    펼치기
                  </Link>
                )}
              </div>
              {view.expandedPaperId === it.paperId && card && card.paper.id === it.paperId && (
                <JourneyCard data={card} variant="inline" from="/inbox" onDone={onDone} />
              )}
            </section>
          ))}
          {queue.awaitingNotes.length > 0 && (
            <div style={{ marginTop: 18, paddingTop: 8, borderTop: "1px solid var(--border)", color: "var(--muted)" }}>
              <div style={{ fontSize: 12, fontWeight: 700 }}>노트 대기 {queue.awaitingNotes.length}</div>
              <p style={{ fontSize: 11, margin: "2px 0 0" }}>정리 노트가 나오면 개념·벤치마크 연결이 자동으로 붙습니다(남은 수에는 세지 않습니다).</p>
              <ul style={{ fontSize: 12, margin: "4px 0 0", paddingLeft: 16 }}>
                {queue.awaitingNotes.map((a) => (
                  <li key={a.paperId}>{a.title ?? "(제목 없음)"}</li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </main>
  );
}
