import Link from "next/link";
import { db } from "@/db/client";
import { loadScoredWithContext, recordCountsOf, renderableText, toCardViews } from "@/spotlight/load";
import { listCards } from "@/spotlight/store";
import { CARD_STATUSES, FAMILY_GLYPH, KIND_IDS, KIND_META } from "@/spotlight/kinds";
import type { Card, ScoredCard } from "@/spotlight/types";
import { cmpStr } from "@/lib/cmp";
import { backLabel, backTarget } from "@/app/nav-back";
import { tFull } from "@/app/terms";
import { CONTENT_MAX_W, FS, GAP } from "@/app/home/home-scale";
import { SpotlightTable, type HiddenRow, type PrefRow, type SpotlightRow } from "./spotlight-table";

// 스포트라이트 점수 내역 /spotlight(2026-10-02 홈 재설계 §7 · SP13) — 가중치를 데이터로 학습하지 않으니 사람이 보고 조정하는 곳.
// 전 카드(active — 방문으로 풀린 것 제외, R47)를 최종 점수(덱 기준 — 본 횟수 할인 포함) 순으로, 홈 목록 행과 같은 모양으로
// 그리고 행을 펼치면 요인 내역이 나온다. 아래에 종류별 조절(되돌리기)·숨긴 카드(복구)·기록(초기화).
// 진입점: ⌘K · 홈 카드 ⋯ "왜 이 카드인가"(#카드 id) · 홈 목록 "모두 보기".
// force-dynamic: 조절·복구·초기화 뒤 router.refresh()가 이 페이지를 다시 읽는다. loading/error는 루트 관례 그대로.
export const dynamic = "force-dynamic";

/** 점수순 — 최종 점수 내림, 동점은 최근 것(덱 첫 장 규칙과 같은 편), 그다음 id(결정론 — cmpStr). */
function byScore(a: ScoredCard, b: ScoredCard): number {
  return b.score - a.score || b.occurredAt.getTime() - a.occurredAt.getTime() || cmpStr(a.id, b.id);
}

/** 숨긴 카드 한 줄의 재료. 그릴 수 없는 카드(깨진 재료 — 던지든 문자열 칸이 빠졌든)는 덱·목록과 같은 판정(renderableText)으로
 *  뺀다(R44) — 되살려도 그려지지 않는다. 대상이 문자열로 보장돼야 아래 이름순 정렬(cmpStr)도 던지지 않는다. */
function hiddenRowOf(c: Card): (HiddenRow & { order: number }) | null {
  const t = renderableText(c);
  if (t == null) return null;
  const meta = KIND_META[c.kind];
  return { id: c.id, kindLabel: meta.label, glyph: FAMILY_GLYPH[meta.family], subject: t.subject, order: KIND_IDS.indexOf(c.kind) };
}

export default async function SpotlightPage(props: { searchParams: Promise<{ from?: string }> }) {
  // ?from= 수신(nav-back 규약) — ⌘K·홈에서 온 곳으로 1단계 복귀, 없으면 홈.
  const back = backTarget((await props.searchParams).from, "/");
  const now = new Date();
  // 점수 카드·조절·방문은 한 스냅숏(loadScoredWithContext)으로. 전 상태 카드는 숨긴 카드 목록과 기록 수(초기화가 지우는 범위)용.
  const [{ scored, visits, prefs }, everyCard] = await Promise.all([
    loadScoredWithContext(db, now),
    listCards(db, { statuses: [...CARD_STATUSES] }),
  ]);
  const dismissed = everyCard.filter((c) => c.status === "dismissed");
  const ranked = [...scored].sort(byScore);
  // 화면형은 입력 순서를 지키되 깨진 장을 뺄 수 있다(R44) — 짝은 위치가 아니라 id로 맞춘다.
  const views = new Map((await toCardViews(db, ranked, visits)).map((v) => [v.id, v] as const));
  const rows: SpotlightRow[] = ranked.flatMap((c) => {
    const view = views.get(c.id);
    return view
      ? [{ view, factors: c.factors, baseScore: c.baseScore, live: c.live, score: c.score, feedScore: c.feedScore, seenCount: c.seenCount }]
      : [];
  });
  // 조절 현황은 종류 표 순서(KIND_IDS — 갈래별로 모인다). 배수 1.0으로 돌아온 행도 기록이 있는 한 보인다(되돌리기로 지운다).
  const prefRows: PrefRow[] = KIND_IDS.filter((k) => prefs.has(k)).map((k) => ({
    kind: k, label: KIND_META[k].label, glyph: FAMILY_GLYPH[KIND_META[k].family], multiplier: prefs.get(k)!,
    cards: scored.filter((c) => c.kind === k).length,
  }));
  // 숨긴 카드는 종류(표 순서) → 대상 이름순(코드유닛, R36). updated_at은 잡이 회차마다 덮어써 "최근에 숨긴 순서"를 말하지 못한다.
  // 화면이 쓰는 칸만 내린다(payload jsonb 전문을 RSC 페이로드에 싣지 않는다).
  const hidden: HiddenRow[] = dismissed
    .flatMap((c) => hiddenRowOf(c) ?? [])
    .sort((a, b) => a.order - b.order || cmpStr(a.subject, b.subject) || cmpStr(a.id, b.id))
    .map(({ id, kindLabel, glyph, subject }) => ({ id, kindLabel, glyph, subject }));
  // 초기화가 지우는 기록의 양 — 초기화(resetRecords)가 비우는 범위 그대로 전 카드(만료·방문으로 빠진 카드 포함)를 센다.
  const records = recordCountsOf(everyCard, visits);

  return (
    <main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: "1rem", display: "flex", flexDirection: "column", gap: GAP.inner }}>
      <div>
        <Link href={back} style={{ fontSize: FS[0], color: "var(--link)", textDecoration: "none" }}>{backLabel(back)}</Link>
        <h1 style={{ marginBottom: GAP.inner }}>
          {tFull("spotlight")} <span style={{ color: "var(--muted)" }}>{rows.length}</span>
        </h1>
        {/* 카드가 0장이면 설명할 행도 누를 점수도 없다 — 머리 문단을 빼고 표의 빈 상태 한 줄(잡 관리 링크)만 남긴다. */}
        {rows.length > 0 && (
          <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>
            홈 스포트라이트와 서재 소식이 고르는 카드 전부를 지금 점수순으로 봅니다. 점수 = 잡이 매긴 기본 점수(종류 · 크기 · 드묾 ·
            거리 · 확인) × 지금 곱하는 요인(신선도 · 본 횟수 · 내 조절 · 안 가본 곳). 행 오른쪽 점수를 누르면 요인이 펼쳐지고, 그
            자리에서 종류별로 덜 보기·더 보기를 정합니다 — 가중치는 학습하지 않으니 여기서 보고 조정합니다.
          </p>
        )}
      </div>
      <SpotlightTable rows={rows} prefs={prefRows} hidden={hidden} records={records} now={now.getTime()} />
    </main>
  );
}
